import {
    calc_build_duration,
    calc_build_energy,
    type ServerTypes,
    type Shipload,
} from '@shipload/sdk'
import type {Action} from '@wharfkit/antelope'
import {Command} from 'commander'
import {
    accumulateCargoInputs,
    ALL_ENTITY_TYPES,
    type EntityTypeName,
    parseUint16,
    parseUint64,
} from '../../lib/args'
import {projectCargoFromSnapshot} from '../../lib/cargo-projection'
import {
    type ParsedCargoInput,
    type ResolvedCargoInput,
    resolveCargoInputs,
} from '../../lib/cargo-resolve'
import {safeItemName} from '../../lib/cargo-table'
import {getShipload, server} from '../../lib/client'
import type {EntityContext, EntitySubcommand} from '../../lib/entity-scope'
import {assertNotBoth, withValidation} from '../../lib/errors'
import {formatDuration, formatEnergyAmount} from '../../lib/format'
import {projectRemainingSnapshotAt} from '../../lib/projection'
import {transact} from '../../lib/session'
import {entityInfoToSnapshot} from '../../lib/snapshot'
import {
    requireEligibleSource,
    requireUpgradeRecipe,
    upgradeCargoItems,
    upgradeInputMass,
    upgradeIssues,
    validateUpgradeInputs,
} from '../../lib/upgrade'
import {
    AUTO_RESOLVE_OPTION,
    maybeAwaitAndPrint,
    TRACK_OPTION,
    WAIT_OPTION,
    type WaitableOptions,
} from '../../lib/wait'
import {buildAction as buildRechargeAction} from './recharge'

export interface UpgradeOpts {
    entityType: EntityTypeName
    entityId: bigint
    targetId: bigint
    targetItemId: number
    inputs: ResolvedCargoInput[]
}

export async function buildAction(opts: UpgradeOpts, shipload?: Shipload): Promise<Action> {
    const sl = shipload ?? (await getShipload())
    return sl.actions.upgrade(
        opts.entityId,
        opts.targetId,
        opts.targetItemId,
        upgradeCargoItems(opts.inputs)
    )
}

type UpgradeCliOptions = WaitableOptions & {
    estimate?: boolean
    force?: boolean
    recharge?: boolean
}

async function fetchEntity(id: bigint): Promise<ServerTypes.entity_info> {
    return (await server.readonly('getentity', {
        entity_id: id,
    })) as unknown as ServerTypes.entity_info
}

export async function runUpgrade(
    ctx: EntityContext,
    targetId: bigint,
    targetItemId: number,
    inputs: ParsedCargoInput[],
    options: UpgradeCliOptions
): Promise<void> {
    assertNotBoth(options, ['estimate', 'wait'], ['estimate', 'track'])
    await withValidation(async () => {
        const recipe = requireUpgradeRecipe(targetItemId)
        const [builderInfo, targetInfo] = await Promise.all([
            fetchEntity(ctx.entityId),
            fetchEntity(targetId),
        ])
        const sourceItemId = Number(targetInfo.item_id.toString())
        requireEligibleSource(recipe, sourceItemId)

        const now = new Date()
        const builder = entityInfoToSnapshot(builderInfo, now)
        const target = entityInfoToSnapshot(targetInfo, now)
        const resolved = resolveCargoInputs(
            inputs,
            projectCargoFromSnapshot(builder) as unknown as ServerTypes.cargo_item[]
        )
        validateUpgradeInputs(recipe, resolved)

        const lane = builder.builder_lanes[0]
        const mass = upgradeInputMass(resolved)
        const duration = lane ? calc_build_duration(Number(lane.speed), mass).toNumber() : 0
        const energyCost = lane ? calc_build_energy(Number(lane.drain), mass).toNumber() : 0
        const capacity = builder.generator ? Number(builder.generator.capacity) : undefined
        const energy = Number(projectRemainingSnapshotAt(builder, now).energy.toString())
        const issues = upgradeIssues({
            builderId: ctx.entityId,
            targetId,
            builderAt: builder.coordinates,
            targetAt: target.coordinates,
            hasBuilder: lane !== undefined,
            generatorCapacity: capacity,
            energy: options.recharge && capacity !== undefined ? capacity : energy,
            energyCost,
            targetIdle: (targetInfo.lanes ?? []).every((l) => l.schedule.tasks.length === 0),
        })

        const summary = [
            `Upgrade ${target.entity_name || `entity ${targetId}`} from ${safeItemName(sourceItemId)} to ${safeItemName(targetItemId)}, built by ${builder.entity_name || `entity ${ctx.entityId}`}`,
            `  Duration: ${formatDuration(duration)}`,
            `  Energy:   ${formatEnergyAmount(energyCost)} (has ${formatEnergyAmount(energy)}${capacity !== undefined ? ` of ${formatEnergyAmount(capacity)}` : ''})`,
        ].join('\n')

        if (options.estimate) {
            console.log(summary)
            console.log(
                issues.length > 0
                    ? `\nBlocked:\n${issues.map((i) => `  - ${i}`).join('\n')}`
                    : '\nReady to submit.'
            )
            return
        }
        if (issues.length > 0) {
            console.error(issues.map((i) => `  - ${i}`).join('\n'))
            if (!options.force) process.exit(1)
        }

        const action = await buildAction({
            entityType: ctx.entityType,
            entityId: ctx.entityId,
            targetId,
            targetItemId,
            inputs: resolved,
        })
        const description = `Upgrading entity ${targetId} to ${safeItemName(targetItemId)} (${targetItemId}) with builder ${ctx.entityId}`
        const result = options.recharge
            ? await transact(
                  {
                      actions: [
                          await buildRechargeAction({
                              entityType: ctx.entityType,
                              entityId: ctx.entityId,
                          }),
                          action,
                      ],
                  },
                  {description: `Recharge + ${description.toLowerCase()}`}
              )
            : await transact({action}, {description})
        await maybeAwaitAndPrint(ctx.entityId, options, result)
    })
}

export const SUBCOMMAND: EntitySubcommand = {
    name: 'upgrade',
    description: 'Upgrade a co-located entity into a new hull with this entity’s Builder module',
    appliesTo: ALL_ENTITY_TYPES,
    build: (ctx) =>
        new Command('upgrade')
            .description(
                'Upgrade a co-located entity into a new hull with this entity’s Builder module'
            )
            .addHelpText(
                'before',
                'Requires: this entity has a Builder module and a Generator with enough energy, holds the ' +
                    'recipe inputs in cargo, and is at the same location as the target. The target must ' +
                    'have no queued or unresolved tasks, and its cargo must fit the new hull. The target ' +
                    'keeps its id; its hull, stats and module slots change when the build completes. With ' +
                    'no Builder module, book the upgrade at a Construction Dock with `buildjob`.\n'
            )
            .addHelpText(
                'after',
                `
Examples:
  # Preview turning Roustabout 6 into a Prospector T1 (10211), built by ship 50
  shiploadcli ship 50 upgrade 6 10211 10003:214202522:300 10006:413333752:300 --estimate

  # Submit, recharging the builder first
  shiploadcli ship 50 upgrade 6 10211 10003:214202522:300 10006:413333752:300 --recharge

\`shiploadcli recipe <target-item-id>\` lists the inputs; the hull being upgraded is the target, not an input.
Stack ids come from \`shiploadcli ship N cargo\`.`
            )
            .argument('<target-id>', 'entity id of the entity to upgrade', parseUint64)
            .argument('<target-item-id>', 'item id of the hull to upgrade into', parseUint16)
            .argument(
                '<input...>',
                '<item-id>:<stack-id>:<qty> — units to pull from a cargo stack of this entity. Repeat once per stack drawn.',
                accumulateCargoInputs
            )
            .option('--estimate', 'print duration, energy and blockers without submitting')
            .option('--recharge', 'recharge the builder to full energy before building')
            .option('--force', 'submit despite failed checks (advanced)')
            .addOption(WAIT_OPTION)
            .addOption(TRACK_OPTION)
            .addOption(AUTO_RESOLVE_OPTION)
            .action(
                async (
                    targetId: bigint,
                    targetItemId: number,
                    inputs: ParsedCargoInput[],
                    opts: UpgradeCliOptions
                ) => {
                    await runUpgrade(ctx, targetId, targetItemId, inputs, opts)
                }
            ),
}
