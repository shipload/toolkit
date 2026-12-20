import {
    bundleSelectorActions,
    accumulateCargoSelections,
    assertCraftInputs,
    type CargoSelection,
    renderSelectedInputs,
    resolveCargoSelections,
} from '../../lib/cargo-selectors'
import {
    calc_build_duration,
    calc_build_energy,
    calc_rechargetime,
    workerLaneKey,
    type ServerTypes,
    type Shipload,
} from '@shipload/sdk'
import type {Action} from '@wharfkit/antelope'
import {Command} from 'commander'
import {ALL_ENTITY_TYPES, type EntityTypeName, parseUint16, parseUint64} from '../../lib/args'
import {projectCargoFromSnapshot, unreservedCargo} from '../../lib/cargo-projection'
import type {ResolvedCargoInput} from '../../lib/cargo-resolve'
import {safeItemName} from '../../lib/cargo-table'
import {getShipload, server} from '../../lib/client'
import {assertEntityType, type EntityContext, type EntitySubcommand} from '../../lib/entity-scope'
import {assertNotBoth, withValidation} from '../../lib/errors'
import {formatDateTimeUTC, formatDuration, formatEnergyAmount} from '../../lib/format'
import {projectRemainingSnapshotAt} from '../../lib/projection'
import {getAccountName, transact} from '../../lib/session'
import {
    depotDependencies,
    parseStorageSource,
    prepareDepotSource,
    renderTakeEstimate,
    storageWorkWindow,
    takeQuoteWindow,
} from '../../lib/storage-source'
import {toCargoItem} from '../../lib/cargo-resolve'
import {ValidationError} from '../../lib/validate'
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
    from?: string
}

export function upgradeActions(take: Action[], upgrade: Action, recharge?: Action): Action[] {
    return [...take, ...(recharge ? [recharge] : []), upgrade]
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
    inputs: CargoSelection[],
    options: UpgradeCliOptions
): Promise<void> {
    assertNotBoth(options, ['estimate', 'wait'], ['estimate', 'track'])
    await withValidation(async () => {
        const source = options.from ? parseStorageSource(options.from) : undefined
        if (source && ctx.entityType !== 'ship')
            throw new ValidationError('--from depot requires a ship.')
        const recipe = requireUpgradeRecipe(targetItemId)
        const [builderInfo, targetInfo] = await Promise.all([
            fetchEntity(ctx.entityId),
            fetchEntity(targetId),
        ])
        const sourceItemId = Number(targetInfo.item_id.toString())
        requireEligibleSource(recipe, sourceItemId)

        const now = new Date()
        const builder = entityInfoToSnapshot(builderInfo, now)
        if (inputs.some((input) => typeof input === 'string'))
            assertEntityType(builder.type, ctx.entityType, ctx.entityId)
        const target = entityInfoToSnapshot(targetInfo, now)
        if (source && builder.owner !== getAccountName())
            throw new ValidationError('You must own the ship to take cargo from a Depot.')
        const sl = source ? await getShipload() : undefined
        const storage =
            source && sl
                ? await prepareDepotSource(
                      source.id,
                      ctx.entityId,
                      builder.coordinates,
                      inputs,
                      depotDependencies(sl)
                  )
                : undefined
        const resolved =
            storage?.inputs ??
            resolveCargoSelections(
                inputs,
                inputs.some((input) => typeof input === 'string')
                    ? unreservedCargo(builder)
                    : (projectCargoFromSnapshot(builder) as unknown as ServerTypes.cargo_item[]),
                `${ctx.entityType} ${ctx.entityId}`,
                {
                    literalCargo: projectCargoFromSnapshot(
                        builder
                    ) as unknown as ServerTypes.cargo_item[],
                }
            )
        assertCraftInputs(resolved)
        if (options.estimate && inputs.some((input) => typeof input === 'string'))
            console.log(renderSelectedInputs(resolved))
        validateUpgradeInputs(recipe, resolved)

        const laneKey =
            storage && builder.builder_lanes.length && builder.modules?.length
                ? workerLaneKey(builder.modules, 'builder', builder.lanes)
                : undefined
        const lane =
            builder.builder_lanes.find((l) => Number(l.slot_index) + 1 === laneKey) ??
            builder.builder_lanes[0]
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
            if (storage && source && sl) {
                const takeOptions = await sl.shuttle.take({
                    shipId: ctx.entityId,
                    depotId: source.id,
                    items: resolved.map(toCargoItem),
                    candidates: [],
                })
                const quote = takeQuoteWindow(takeOptions)
                console.log(renderTakeEstimate(takeOptions))
                if (quote.blocked || !quote.finish) return
                if (lane) {
                    const rechargeSeconds =
                        options.recharge && builder.generator
                            ? calc_rechargetime(
                                  Number(builder.generator.capacity),
                                  energy,
                                  Number(builder.generator.recharge)
                              ).toNumber()
                            : undefined
                    const window = storageWorkWindow(
                        builderInfo,
                        'builder',
                        now,
                        quote.finish,
                        duration,
                        rechargeSeconds
                    )
                    console.log(
                        `Upgrade: ${formatDateTimeUTC(window.start)} to ${formatDateTimeUTC(window.finish)}`
                    )
                }
            }
            console.log(summary)
            if (issues.length > 0)
                console.log(`\nBlocked:\n${issues.map((i) => `  - ${i}`).join('\n')}`)
            else console.log('\nReady to submit.')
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
        const recharge = options.recharge
            ? await buildRechargeAction({entityType: ctx.entityType, entityId: ctx.entityId})
            : undefined
        const submission =
            storage || recharge
                ? {actions: upgradeActions(storage?.actions ?? [], action, recharge)}
                : {action}
        const result = await transact(
            !storage && inputs.some((input) => typeof input === 'string')
                ? {
                      actions: await bundleSelectorActions(
                          inputs,
                          ctx.entityId,
                          submission.actions ?? [action],
                          (await getShipload()).actions
                      ),
                  }
                : submission,
            {description: recharge ? `Recharge + ${description.toLowerCase()}` : description}
        )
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
                'Requires: this entity has a Builder module and a Generator with enough energy, has the ' +
                    'recipe inputs in cargo or the selected Depot, and is at the same location as the target. The target must ' +
                    'have no queued or unresolved tasks, and its cargo must fit the new hull. The target ' +
                    'keeps its id; its hull, stats and module slots change when the build completes. With ' +
                    'no Builder module, book the upgrade at a Construction Dock with `buildjob`. ' +
                    'After the done time, once the inputs are delivered, shiploadcli ship <N> resolve applies the new hull.\n'
            )
            .addHelpText(
                'after',
                `
Examples:
  # Select the largest available stacks
  shiploadcli ship 1 upgrade 2 10211 10003:any:300 10006:any:300

  # Preview turning Roustabout 6 into a Prospector T1 (10211), built by ship 50
  shiploadcli ship 50 upgrade 6 10211 10003:214202522:300 10006:413333752:300 --estimate

  # Take the inputs from Depot 3
  shiploadcli ship 50 upgrade 6 10211 10003:214202522:300 10006:413333752:300 --from depot:3

  # Submit, recharging the builder first
  shiploadcli ship 50 upgrade 6 10211 10003:214202522:300 10006:413333752:300 --recharge

\`shiploadcli recipe <target-item-id>\` lists the inputs; the hull being upgraded is the target, not an input.
Stack ids come from \`shiploadcli ship N cargo\`.`
            )
            .argument('<target-id>', 'entity id of the entity to upgrade', parseUint64)
            .argument('<target-item-id>', 'item id of the hull to upgrade into', parseUint16)
            .argument(
                '<input...>',
                '<item-id>:<stack-id|any|best(STAT)>:<qty|all>: select cargo from the hold or --from Depot; all applies to any.',
                accumulateCargoSelections
            )
            .option('--estimate', 'print duration, energy and blockers without submitting')
            .option('--from <depot:id>', 'take every input from your storage at a co-located Depot')
            .option('--recharge', 'recharge the builder to full energy before building')
            .option('--force', 'submit despite failed checks (advanced)')
            .addOption(WAIT_OPTION)
            .addOption(TRACK_OPTION)
            .addOption(AUTO_RESOLVE_OPTION)
            .action(
                async (
                    targetId: bigint,
                    targetItemId: number,
                    inputs: CargoSelection[],
                    opts: UpgradeCliOptions
                ) => {
                    await runUpgrade(ctx, targetId, targetItemId, inputs, opts)
                }
            ),
}
