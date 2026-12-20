import {
    bundleSelectorActions,
    accumulateCargoSelections,
    assertCraftInputs,
    type CargoSelection,
    renderSelectedInputs,
    resolveCargoSelections,
} from '../../lib/cargo-selectors'
import type {ServerTypes, Shipload, ShuttleOptions} from '@shipload/sdk'
import type {Action} from '@wharfkit/antelope'
import {Command} from 'commander'
import {
    ALL_ENTITY_TYPES,
    type EntityTypeName,
    parseUint16,
    parseUint64,
    parseUint64List,
} from '../../lib/args'
import {projectCargoFromSnapshot, unreservedCargo} from '../../lib/cargo-projection'
import type {ResolvedCargoInput} from '../../lib/cargo-resolve'
import {safeItemName} from '../../lib/cargo-table'
import {getShipload, server} from '../../lib/client'
import {assertEntityType, type EntityContext, type EntitySubcommand} from '../../lib/entity-scope'
import {assertNotBoth, withValidation} from '../../lib/errors'
import {formatDateTimeUTC, kvTable} from '../../lib/format'
import {getAccountName, transact} from '../../lib/session'
import {
    depotDependencies,
    parseJobStorageSource,
    resolveDepotSource,
    assertJobDepositsResolved,
} from '../../lib/storage-source'
import {bundleDepositResolve} from '../../lib/resolve-prompt'
import {resolveShuttleCandidatePool} from '../../lib/shuttle-candidates'
import {formatShuttleReason} from '../../lib/shuttle-reason'
import {entityInfoToSnapshot, getEntityInfo, getEntityRow} from '../../lib/snapshot'
import {
    requireEligibleSource,
    requireUpgradeRecipe,
    upgradeCargoItems,
    validateUpgradeInputs,
} from '../../lib/upgrade'
import {ValidationError} from '../../lib/validate'
import {maybeAwaitAndPrint, TRACK_OPTION, WAIT_OPTION, type WaitableOptions} from '../../lib/wait'
import {parseShuttledBy} from './craftjob'

export interface BuildjobOpts {
    entityType: EntityTypeName
    entityId: bigint
    dockId: bigint
    targetItemId: number
    inputs: ResolvedCargoInput[]
    shuttledBy?: bigint
    sourceId?: bigint
}

export async function buildAction(opts: BuildjobOpts, shipload?: Shipload): Promise<Action> {
    const sl = shipload ?? (await getShipload())
    return sl.actions.buildjob(
        opts.entityId,
        opts.dockId,
        opts.targetItemId,
        [{source_id: opts.sourceId ?? opts.entityId, items: upgradeCargoItems(opts.inputs)}],
        opts.shuttledBy
    )
}

type BuildjobCliOptions = WaitableOptions & {
    estimate?: boolean
    shuttledBy?: bigint | 'auto'
    candidates?: bigint[]
    from?: string
}

export function renderBuildOptions(
    dockId: bigint,
    targetItemId: number,
    result: ShuttleOptions
): string {
    const header = `Build options for ${safeItemName(targetItemId)} (${targetItemId}) at Construction Dock ${dockId}`
    if (result.blocked)
        return [header, '', `Blocked: ${formatShuttleReason(result.blocked)}`].join('\n')
    if (result.options.length === 0)
        return [header, '', 'No shuttle can carry this booking.'].join('\n')
    const rows: [string, string][] = result.options.map((o) => {
        const by = o.shuttledBy
            ? `${o.mode} ${o.hostId} (shuttled by ${o.shuttledBy})`
            : `${o.mode} ${o.hostId}`
        const tag = result.auto === o ? '  [auto]' : ''
        const detail = o.blocked
            ? formatShuttleReason(o.blocked)
            : o.window
              ? `builds ${formatDateTimeUTC(o.window.startsAt)} to ${formatDateTimeUTC(o.window.completesAt)}`
              : o.finish
                ? `finish ${formatDateTimeUTC(o.finish)}`
                : 'finish unknown'
        return [by + tag, detail]
    })
    return [header, '', kvTable(rows)].join('\n')
}

export async function runBuildjob(
    ctx: EntityContext,
    dockId: bigint,
    targetItemId: number,
    inputs: CargoSelection[],
    options: BuildjobCliOptions
): Promise<void> {
    assertNotBoth(options, ['estimate', 'wait'], ['estimate', 'track'])
    await withValidation(async () => {
        const source = options.from ? parseJobStorageSource(options.from) : undefined
        if (
            (options.candidates?.length ?? 0) > 0 &&
            options.shuttledBy !== 'auto' &&
            !options.estimate
        ) {
            throw new ValidationError(
                '--candidates needs --shuttled-by auto or --estimate.',
                'add --shuttled-by auto, or drop --candidates'
            )
        }
        const recipe = requireUpgradeRecipe(targetItemId)
        const info = (await server.readonly('getentity', {
            entity_id: ctx.entityId,
        })) as unknown as ServerTypes.entity_info
        requireEligibleSource(recipe, Number(info.item_id.toString()))
        const snap = entityInfoToSnapshot(info)
        if (inputs.some((input) => typeof input === 'string'))
            assertEntityType(snap.type, ctx.entityType, ctx.entityId)
        if (inputs.some((input) => typeof input === 'string'))
            assertEntityType((await getEntityInfo(dockId)).type, 'builddock', dockId)
        if (source && snap.owner !== getAccountName())
            throw new ValidationError('You must own the ship to use Depot storage.')
        const sl = await getShipload()
        const storage = source
            ? await resolveDepotSource(source.id, snap.coordinates, inputs, depotDependencies(sl))
            : undefined
        if (source && storage) assertJobDepositsResolved(source.id, storage.context)
        const resolved =
            storage?.inputs ??
            resolveCargoSelections(
                inputs,
                inputs.some((input) => typeof input === 'string')
                    ? unreservedCargo(snap)
                    : (projectCargoFromSnapshot(
                          entityInfoToSnapshot(info)
                      ) as unknown as ServerTypes.cargo_item[]),
                `${ctx.entityType} ${ctx.entityId}`,
                {
                    literalCargo: projectCargoFromSnapshot(
                        snap
                    ) as unknown as ServerTypes.cargo_item[],
                }
            )
        assertCraftInputs(resolved)
        if (options.estimate && inputs.some((input) => typeof input === 'string'))
            console.log(renderSelectedInputs(resolved))
        validateUpgradeInputs(recipe, resolved)

        const needsOptions = options.estimate || options.shuttledBy === 'auto'
        const result = needsOptions
            ? await sl.shuttle.build({
                  targetId: ctx.entityId,
                  dockId,
                  targetItemId,
                  sources: [
                      {source_id: source?.id ?? ctx.entityId, items: upgradeCargoItems(resolved)},
                  ],
                  candidates: await resolveShuttleCandidatePool(
                      sl,
                      dockId,
                      ctx.entityId,
                      options.candidates ?? [],
                      getAccountName(),
                      getEntityRow
                  ),
              })
            : undefined

        if (options.estimate && result) {
            console.log(renderBuildOptions(dockId, targetItemId, result))
            return
        }

        let shuttledBy: bigint | undefined
        if (options.shuttledBy === 'auto') {
            if (!result?.auto) {
                throw new ValidationError(
                    result?.blocked
                        ? formatShuttleReason(result.blocked)
                        : 'No shuttle can carry this booking.',
                    "add a Depot id with --candidates, or drop --shuttled-by to use the dock's own shuttle"
                )
            }
            shuttledBy =
                result.auto.shuttledBy !== undefined ? BigInt(result.auto.shuttledBy) : undefined
        } else {
            shuttledBy = options.shuttledBy
        }

        const action = await buildAction(
            {
                entityType: ctx.entityType,
                entityId: ctx.entityId,
                dockId,
                targetItemId,
                inputs: resolved,
                shuttledBy,
                sourceId: source?.id,
            },
            sl
        )
        const booked = await transact(
            storage
                ? {actions: bundleDepositResolve(storage.context, action, sl.actions).actions}
                : inputs.some((input) => typeof input === 'string')
                  ? {
                        actions: await bundleSelectorActions(
                            inputs,
                            ctx.entityId,
                            [action],
                            sl.actions
                        ),
                    }
                  : {action},
            {
                description: `Booking upgrade of entity ${ctx.entityId} to ${safeItemName(targetItemId)} (${targetItemId}) at Construction Dock ${dockId}`,
            }
        )
        if (booked.status === 'submitted')
            console.log(
                `After the done time, once the inputs are delivered, shiploadcli ${ctx.entityType} ${ctx.entityId} resolve applies the new hull.`
            )
        await maybeAwaitAndPrint(ctx.entityId, options, booked)
    })
}

export const SUBCOMMAND: EntitySubcommand = {
    name: 'buildjob',
    description: 'Book an upgrade of this entity at a Construction Dock',
    appliesTo: ALL_ENTITY_TYPES,
    build: (ctx) =>
        new Command('buildjob')
            .description('Book an upgrade of this entity at a Construction Dock')
            .addHelpText(
                'before',
                'Requires: this entity is the one being upgraded, is at the same location as the ' +
                    'Construction Dock, with recipe inputs in cargo or the selected Depot. The dock assigns the time ' +
                    'window at booking; the receipt states when the build starts and when it is done. ' +
                    'The entity keeps its id. After the done time, once the inputs are delivered, ' +
                    'shiploadcli ship <N> resolve applies the new hull. Find docks with `shiploadcli builddocks --all`.\n'
            )
            .addHelpText(
                'after',
                `
Examples:
  # Select the largest available stacks
  shiploadcli ship 6 buildjob 2 10211 10003:any:300 10006:any:300

  # Preview booking Roustabout 6 into a Prospector T1 (10211) at Construction Dock 2
  shiploadcli ship 6 buildjob 2 10211 10003:214202522:300 10006:413333752:300 --estimate

  # Draw the inputs from Depot 3
  shiploadcli ship 6 buildjob 2 10211 10003:214202522:300 10006:413333752:300 --from depot:3

  # Book it, letting the CLI pick the fastest shuttle
  shiploadcli ship 6 buildjob 2 10211 10003:214202522:300 10006:413333752:300 --shuttled-by auto

\`shiploadcli recipe <target-item-id>\` lists the inputs; the hull being upgraded is this entity, not an input.
Stack ids come from \`shiploadcli ship N cargo\`.`
            )
            .argument('<dock-id>', 'entity id of the Construction Dock', parseUint64)
            .argument('<target-item-id>', 'item id of the hull to upgrade into', parseUint16)
            .argument(
                '<input...>',
                '<item-id>:<stack-id|any|best(STAT)>:<qty|all>: select cargo from the hold or --from Depot; all applies to any.',
                accumulateCargoSelections
            )
            .option('--estimate', 'print the build window and shuttle options without submitting')
            .option('--from <depot:id>', 'draw every input from your storage at a co-located Depot')
            .option(
                '--shuttled-by <id|auto>',
                'what shuttles the cargo: an entity id, a Depot id for its public bays, or auto ' +
                    "for the fastest; omitted uses the dock's own shuttle",
                parseShuttledBy
            )
            .option(
                '--candidates <ids>',
                'Depot ids to consider for --shuttled-by auto or --estimate, comma separated. The CLI does not look up nearby Depots on its own.',
                parseUint64List
            )
            .addOption(WAIT_OPTION)
            .addOption(TRACK_OPTION)
            .action(
                async (
                    dockId: bigint,
                    targetItemId: number,
                    inputs: CargoSelection[],
                    opts: BuildjobCliOptions
                ) => {
                    await runBuildjob(ctx, dockId, targetItemId, inputs, opts)
                }
            ),
}
