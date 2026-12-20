import {
    bundleSelectorActions,
    accumulateCargoSelections,
    assertCraftInputs,
    assertCraftPlanInputs,
    type CargoSelection,
    renderSelectedInputs,
    resolveCargoSelections,
} from '../../lib/cargo-selectors'
import {
    CRAFT_CHAIN_BATCH_CAP,
    type CraftChainPlan,
    type JobWindow,
    planCraftChain,
    type ServerTypes,
    type Shipload,
    type ShuttleOption,
    type ShuttleOptions,
    type ShuttleReason,
    socketTail,
} from '@shipload/sdk'
import type {Action} from '@wharfkit/antelope'
import {Command} from 'commander'
import {
    ALL_ENTITY_TYPES,
    type EntityTypeName,
    parseUint16,
    parseUint32,
    parseUint64,
    parseUint64List,
} from '../../lib/args'
import {projectCargoFromSnapshot, unreservedCargo} from '../../lib/cargo-projection'
import {type ResolvedCargoInput, toCargoItem} from '../../lib/cargo-resolve'
import {getShipload} from '../../lib/client'
import {
    craftjobChainBooked,
    craftjobChainRefusal,
    craftjobChainRequest,
    isSingleJob,
    renderCraftjobChain,
} from '../../lib/craftjob-chain'
import {assertEntityType, type EntityContext, type EntitySubcommand} from '../../lib/entity-scope'
import {assertNotBoth, withValidation} from '../../lib/errors'
import {formatDateTimeUTC, formatEnergyAmount, formatItem, formatTimeUTC} from '../../lib/format'
import {loadJobs} from '../query/workshop'
import {projectRemainingSnapshotAt, travelDepartureAt} from '../../lib/projection'
import {getAccountName, transact} from '../../lib/session'
import {
    depotDependencies,
    parseJobStorageSource,
    resolveDepotSource,
    assertJobDepositsResolved,
} from '../../lib/storage-source'
import {bundleDepositResolve} from '../../lib/resolve-prompt'
import {resolveShuttleCandidatePool, type EntityRowFetcher} from '../../lib/shuttle-candidates'
import {formatShuttleReason} from '../../lib/shuttle-reason'
import {
    type EntitySnapshot,
    entityInfoToSnapshot,
    getEntityInfo,
    getEntityRow,
    getEntitySnapshot,
} from '../../lib/snapshot'
import {ValidationError} from '../../lib/validate'
import {maybeAwaitAndPrint, TRACK_OPTION, WAIT_OPTION, type WaitableOptions} from '../../lib/wait'
import {validateRecipeSlotTotals} from './craft'
import {buildAction as buildRechargeAction} from './recharge'

export function parseShuttledBy(s: string): 'auto' | bigint {
    if (s === 'auto') return 'auto'
    return parseUint64(s)
}

export interface CraftjobOpts {
    entityType: EntityTypeName
    entityId: bigint
    workshopId: bigint
    recipeId: number
    quantity: number
    inputs: ResolvedCargoInput[]
    shuttledBy?: bigint
    sourceId?: bigint
}

export async function buildAction(opts: CraftjobOpts, shipload?: Shipload): Promise<Action> {
    const sl = shipload ?? (await getShipload())
    const cargoInputs = opts.inputs.map(toCargoItem)
    return sl.actions.craftjob(
        opts.entityId,
        opts.workshopId,
        opts.recipeId,
        opts.quantity,
        [{source_id: opts.sourceId ?? opts.entityId, items: cargoInputs}],
        opts.shuttledBy
    )
}

export function findBookedJob(
    jobs: JobWindow[],
    shipId: bigint,
    recipeId: number,
    quantity: number
): JobWindow | undefined {
    return jobs
        .filter(
            (j) =>
                j.shipId !== undefined &&
                BigInt(j.shipId) === shipId &&
                j.recipeId === recipeId &&
                j.quantity === quantity
        )
        .reduce<JobWindow | undefined>((a, b) => (a && a.id > b.id ? a : b), undefined)
}

export function splitHint(
    jobs: JobWindow[],
    socketCount: number,
    booked: JobWindow,
    workshopId: bigint,
    now: Date
): string | undefined {
    if (booked.quantity <= 1) return undefined
    const half = new Date((booked.startsAt.getTime() + booked.completesAt.getTime()) / 2)
    const others = jobs.filter((j) => j.id !== booked.id)
    const open: string[] = []
    for (let socket = 0; socket < socketCount; socket++) {
        if (socket === booked.socket) continue
        const tail = socketTail(others, socket, now)
        if (tail >= half) continue
        const when = tail <= now ? 'open now' : `open from ${formatTimeUTC(tail)}`
        open.push(`Fabricator ${socket + 1} (${when})`)
    }
    if (open.length === 0) return undefined
    const names =
        open.length === 1 ? open[0] : `${open.slice(0, -1).join(', ')} and ${open[open.length - 1]}`
    return (
        `${names} can take part of this job. ` +
        'Each booking runs on one Fabricator, and separate bookings run side by side. ' +
        `To split it, cancel with \`shiploadcli workshop ${workshopId} cancel ${booked.id}\` and book smaller quantities.`
    )
}

async function printSplitHint(
    shipId: bigint,
    workshopId: bigint,
    recipeId: number,
    quantity: number
): Promise<void> {
    if (quantity <= 1) return
    try {
        const [jobs, workshop] = await Promise.all([
            loadJobs(workshopId),
            getEntitySnapshot(workshopId),
        ])
        const booked = findBookedJob(jobs, shipId, recipeId, quantity)
        if (!booked) return
        const hint = splitHint(jobs, workshop.crafter_lanes.length, booked, workshopId, new Date())
        if (hint) console.log(hint)
    } catch {
        return
    }
}

export type CraftjobCliOptions = WaitableOptions & {
    shuttledBy?: bigint | 'auto'
    candidates?: bigint[]
    estimate?: boolean
    recharge?: boolean
    autoRecharge?: boolean
    from?: string
}

export interface CraftRouteRequest {
    workshopId: bigint
    recipeId: number
    quantity: number
    inputs: ResolvedCargoInput[]
    shuttledBy?: bigint | 'auto'
    candidates?: bigint[]
    recharge?: boolean
    sourceId?: bigint
}

export interface CraftRoute {
    shuttledBy?: bigint
    option?: ShuttleOption
    blocked?: ShuttleReason
}

export function pickCraftRoute(
    result: Pick<ShuttleOptions, 'options' | 'auto'>,
    shuttledBy: bigint | 'auto' | undefined
): ShuttleOption | undefined {
    if (shuttledBy === 'auto') return result.auto
    const want = shuttledBy?.toString()
    return result.options.find((o) => o.shuttledBy === want)
}

export async function loadCraftRoute(
    sl: Shipload,
    ctx: EntityContext,
    req: CraftRouteRequest,
    player: string,
    fetchRow: EntityRowFetcher = getEntityRow
): Promise<CraftRoute> {
    const candidates =
        req.shuttledBy === 'auto'
            ? await resolveShuttleCandidatePool(
                  sl,
                  req.workshopId,
                  ctx.entityId,
                  req.candidates ?? [],
                  player,
                  fetchRow
              )
            : req.shuttledBy !== undefined
              ? [req.shuttledBy]
              : []
    const result = await sl.shuttle.craft({
        shipId: ctx.entityId,
        workshopId: req.workshopId,
        recipeId: req.recipeId,
        quantity: req.quantity,
        sources: [{source_id: req.sourceId ?? ctx.entityId, items: req.inputs.map(toCargoItem)}],
        candidates,
        recharge: req.recharge,
    })
    const option = pickCraftRoute(result, req.shuttledBy)
    if (req.shuttledBy === 'auto') {
        if (!option) {
            throw new ValidationError(
                result.blocked
                    ? formatShuttleReason(result.blocked)
                    : 'No shuttle can carry this booking.',
                "add a Depot id with --candidates, or drop --shuttled-by to use the building's own shuttle"
            )
        }
        return {
            shuttledBy: option.shuttledBy !== undefined ? BigInt(option.shuttledBy) : undefined,
            option,
        }
    }
    return {
        shuttledBy: req.shuttledBy,
        option,
        blocked: result.blocked ?? option?.blocked,
    }
}

export function craftRouteRefusal(
    blocked: ShuttleReason,
    ctx: EntityContext,
    capacity: number,
    recharge: boolean
): ValidationError {
    if (blocked.code === 'ship-energy' && blocked.need !== undefined) {
        const need = formatEnergyAmount(blocked.need, 'ceil')
        const cap = formatEnergyAmount(capacity)
        if (blocked.need > capacity) {
            return new ValidationError(
                `This job needs ${need} energy, more than the ship's ${cap} capacity.`,
                'book a smaller quantity'
            )
        }
        if (blocked.have !== undefined) {
            return new ValidationError(
                `This job needs ${need} energy; the ship will have ${formatEnergyAmount(blocked.have, 'floor')} of its ${cap} capacity.`,
                recharge
                    ? undefined
                    : `pass --recharge to recharge first in the same transaction, or run \`shiploadcli ${ctx.entityType} ${ctx.entityId} recharge\``
            )
        }
    }
    return new ValidationError(formatShuttleReason(blocked))
}

export function renderCraftjobEstimate(view: {
    workshopId: bigint
    recipeId: number
    quantity: number
    option?: ShuttleOption
    capacity: number
    recharge: boolean
    refusal?: ValidationError
}): string {
    const prefix = view.recharge ? 'Estimate (with recharge):' : 'Estimate:'
    const lines = [
        `${prefix} craftjob ${formatItem(view.recipeId)} ×${view.quantity} at Workshop ${view.workshopId}`,
    ]
    const o = view.option
    if (o?.window) {
        lines.push(
            `  Fabricator:  ${formatDateTimeUTC(o.window.startsAt)} → ${formatDateTimeUTC(o.window.completesAt)}`
        )
    }
    if (o?.finish) lines.push(`  Drop-off:    lands ${formatDateTimeUTC(o.finish)}`)
    if (o?.energyCost !== undefined) {
        lines.push(
            `  Energy:      ${formatEnergyAmount(o.energyCost, 'ceil')} from the ship, of its ${formatEnergyAmount(view.capacity)} capacity`
        )
    }
    if (view.refusal) {
        lines.push(`Blocked: ${view.refusal.message}`)
        if (view.refusal.suggestion) lines.push(`Try: ${view.refusal.suggestion}`)
    }
    return lines.join('\n')
}

export interface CraftjobChainLoad {
    ship: ServerTypes.entity_info
    snap: EntitySnapshot
    workshopId: bigint
    recipeId: number
    quantity: number
    inputs: ResolvedCargoInput[]
    recharge: boolean
    now: Date
}

export async function loadCraftjobChain(
    sl: Shipload,
    load: CraftjobChainLoad
): Promise<CraftChainPlan> {
    const [workshop, jobs] = await Promise.all([
        getEntityInfo(load.workshopId),
        loadJobs(load.workshopId),
    ])
    const req = craftjobChainRequest({
        ship: load.ship,
        workshop,
        jobs,
        recipeId: load.recipeId,
        quantity: load.quantity,
        inputs: load.inputs,
        energy: Number(projectRemainingSnapshotAt(load.snap, load.now).energy.toString()),
        start: travelDepartureAt(load.snap, load.now, true),
        now: load.now,
        rechargeBefore: load.recharge ? true : null,
    })
    const result = planCraftChain(req, sl.actions)
    if (!result.ok) {
        throw craftjobChainRefusal(result, load.recipeId, load.workshopId, req.generator.capacity)
    }
    return result
}

export function assertChainCarrier(plan: CraftChainPlan, options: CraftjobCliOptions): void {
    if (options.shuttledBy === undefined) return
    throw new ValidationError(
        `This booking runs as ${plan.batchCount} jobs, and a chain of jobs rides the Workshop's own drop-off.`,
        'drop --shuttled-by, or book a quantity one charge covers'
    )
}

export function assertCandidatesNeedAuto(options: CraftjobCliOptions): void {
    if ((options.candidates?.length ?? 0) > 0 && options.shuttledBy !== 'auto') {
        throw new ValidationError(
            '--candidates needs --shuttled-by auto.',
            'add --shuttled-by auto, or drop --candidates'
        )
    }
}

export async function runCraftjob(
    ctx: EntityContext,
    workshopId: bigint,
    recipeId: number,
    quantity: number,
    inputs: CargoSelection[],
    options: CraftjobCliOptions
): Promise<void> {
    assertNotBoth(options, ['estimate', 'wait'], ['estimate', 'track'])
    await withValidation(async () => {
        const source = options.from ? parseJobStorageSource(options.from) : undefined
        assertCandidatesNeedAuto(options)
        const sl = await getShipload()
        const ship = await getEntityInfo(ctx.entityId)
        const snap = entityInfoToSnapshot(ship)
        if (inputs.some((input) => typeof input === 'string'))
            assertEntityType(snap.type, ctx.entityType, ctx.entityId)
        if (inputs.some((input) => typeof input === 'string'))
            assertEntityType((await getEntityInfo(workshopId)).type, 'workshop', workshopId)
        if (source && snap.owner !== getAccountName())
            throw new ValidationError('You must own the ship to use Depot storage.')
        const storage = source
            ? await resolveDepotSource(source.id, snap.coordinates, inputs, depotDependencies(sl), {
                  emptyDonors: true,
              })
            : undefined
        if (source && storage) assertJobDepositsResolved(source.id, storage.context)
        const resolved =
            storage?.inputs ??
            resolveCargoSelections(
                inputs,
                inputs.some((input) => typeof input === 'string')
                    ? unreservedCargo(snap)
                    : (projectCargoFromSnapshot(snap) as unknown as ServerTypes.cargo_item[]),
                `${ctx.entityType} ${ctx.entityId}`,
                {
                    emptyDonors: true,
                    literalCargo: projectCargoFromSnapshot(
                        snap
                    ) as unknown as ServerTypes.cargo_item[],
                }
            )
        assertCraftInputs(resolved, quantity, false)
        if (options.estimate && inputs.some((input) => typeof input === 'string'))
            console.log(renderSelectedInputs(resolved))
        await validateRecipeSlotTotals(recipeId, quantity, resolved, Boolean(options.autoRecharge))
        if (!options.autoRecharge || source?.kind === 'depot') assertCraftInputs(resolved, quantity)
        let recharge = Boolean(options.recharge)
        const capacity = Number(snap.generator?.capacity ?? 0n)
        if (options.autoRecharge) {
            const now = new Date()
            const plan = await loadCraftjobChain(sl, {
                ship,
                snap,
                workshopId,
                recipeId,
                quantity,
                inputs: resolved,
                recharge,
                now,
            })
            assertCraftPlanInputs(plan.batches)
            if (!isSingleJob(plan) || resolved.length > 32) {
                if (source)
                    throw new ValidationError(
                        '--from supports one craft action; lower the quantity or take the inputs first with depottake'
                    )
                assertChainCarrier(plan, options)
                if (options.estimate) {
                    console.log(renderCraftjobChain({plan, workshopId, recipeId, capacity, now}))
                    return
                }
                const result = await transact(
                    {
                        actions: await bundleSelectorActions(
                            inputs,
                            ctx.entityId,
                            plan.actions,
                            sl.actions
                        ),
                    },
                    {
                        description: `Booking craft chain for recipe ${recipeId} x${plan.booked} at workshop ${workshopId}`,
                    }
                )
                if (result.txid) console.log(craftjobChainBooked(plan, recipeId))
                await maybeAwaitAndPrint(ctx.entityId, options, result)
                return
            }
            recharge = plan.rechargeBefore
        }
        const route = await loadCraftRoute(
            sl,
            ctx,
            {
                workshopId,
                recipeId,
                quantity,
                inputs: resolved,
                shuttledBy: options.shuttledBy,
                candidates: options.candidates,
                recharge,
                sourceId: source?.id,
            },
            getAccountName()
        )
        const refusal = route.blocked
            ? craftRouteRefusal(route.blocked, ctx, capacity, recharge)
            : undefined
        if (options.estimate) {
            console.log(
                renderCraftjobEstimate({
                    workshopId,
                    recipeId,
                    quantity,
                    option: route.option,
                    capacity,
                    recharge,
                    refusal,
                })
            )
            return
        }
        if (refusal) throw refusal
        const shuttledBy = route.shuttledBy
        const action = await buildAction(
            {
                entityType: ctx.entityType,
                entityId: ctx.entityId,
                workshopId,
                recipeId,
                quantity,
                inputs: resolved,
                shuttledBy,
                sourceId: source?.id,
            },
            sl
        )
        const description = `Booking craft job for recipe ${recipeId} x${quantity} at workshop ${workshopId}`
        let actions = storage
            ? bundleDepositResolve(storage.context, action, sl.actions).actions
            : [action]
        if (!storage)
            actions = await bundleSelectorActions(inputs, ctx.entityId, actions, sl.actions)
        const result = recharge
            ? await transact(
                  {
                      actions: [
                          await buildRechargeAction({
                              entityType: ctx.entityType,
                              entityId: ctx.entityId,
                          }),
                          ...actions,
                      ],
                  },
                  {description: `Recharge + ${description.toLowerCase()}`}
              )
            : await transact(
                  storage || inputs.some((input) => typeof input === 'string')
                      ? {actions}
                      : {action},
                  {description}
              )
        if (result.txid) await printSplitHint(ctx.entityId, workshopId, recipeId, quantity)
        await maybeAwaitAndPrint(ctx.entityId, options, result)
    })
}

export const SUBCOMMAND: EntitySubcommand = {
    name: 'craftjob',
    description: 'Book a craft job at a Workshop',
    appliesTo: ALL_ENTITY_TYPES,
    build: (ctx) =>
        new Command('craftjob')
            .description('Book a craft job at a Workshop')
            .addHelpText(
                'before',
                'Requires: this entity is co-located with the Workshop, has a Generator with enough ' +
                    'energy, and has recipe inputs in cargo or the selected Depot. The ship pays the energy at the ' +
                    "Workshop Fabricator's drain; `--estimate` shows the cost against the ship's capacity. " +
                    'The Workshop assigns the Fabricator ' +
                    'and the time window at booking; the receipt states when the job starts and when ' +
                    'it is done. Each booking runs on one Fabricator for a time that grows with its ' +
                    'quantity, and separate bookings run side by side, so splitting a large quantity ' +
                    'finishes sooner when other Fabricators are open. Claim the output later with ' +
                    '`claimcraft <job>`, using the job id from the receipt.\n'
            )
            .addHelpText(
                'after',
                `
Examples:
  # Select the largest available stacks
  shiploadcli ship 1 craftjob 1001 10003 1 301:any:10

  # Book 1× Plate T1 (10 Ore) at Workshop 1001
  shiploadcli ship 1003 craftjob 1001 10001 1 101:413333752:10

  # Draw the inputs from Depot 3
  shiploadcli ship 1003 craftjob 1001 10001 1 101:413333752:10 --from depot:3

  # Book 5× Plasma Cell T1 drawing Gas from two stacks (32 × 5 = 160 total)
  shiploadcli ship 1 craftjob 1001 10003 5 301:214202522:11 301:888888888:149

  # Book 120× Plasma Cell T1, more than one energy reserve can supply, as jobs with recharges between them
  shiploadcli ship 1 craftjob 1001 10003 120 301:214202522:1200 --auto-recharge --estimate

See the Workshop's calendar with \`shiploadcli workshop N show\` and stack ids with \`shiploadcli ship N cargo\`.`
            )
            .argument('<workshop-id>', 'entity id of the Workshop', parseUint64)
            .argument('<recipe-id>', 'output item id from the recipe command', parseUint16)
            .argument('<quantity>', 'number of times to run the recipe', parseUint32)
            .argument(
                '<input...>',
                '<item-id>:<stack-id|any|best(STAT)>:<qty|all>: select cargo from the hold or --from Depot; all applies to any.',
                accumulateCargoSelections
            )
            .option(
                '--shuttled-by <id|auto>',
                'what shuttles the cargo: an entity id, a Depot id for its public bays, or auto ' +
                    "for the fastest; omitted uses the building's own shuttle",
                parseShuttledBy
            )
            .option(
                '--candidates <ids>',
                'Depot ids to consider for auto shuttling, comma separated. The CLI does not look up nearby Depots on its own.',
                parseUint64List
            )
            .option(
                '--estimate',
                'print the Fabricator window and the energy the ship pays, against its capacity, without submitting'
            )
            .option('--from <depot:id>', 'draw every input from your storage at a co-located Depot')
            .option('--recharge', 'recharge to full energy before booking, in the same transaction')
            .option(
                '--auto-recharge',
                'recharge first only when the ship needs it, and book a quantity larger than one energy reserve can supply ' +
                    `as a chain of jobs with recharges between them (up to ${CRAFT_CHAIN_BATCH_CAP} jobs; the receipt says how many it booked)`
            )
            .addOption(WAIT_OPTION)
            .addOption(TRACK_OPTION)
            .action(
                async (
                    workshopId: bigint,
                    recipeId: number,
                    quantity: number,
                    inputs: CargoSelection[],
                    rawOpts: CraftjobCliOptions
                ) => {
                    await runCraftjob(ctx, workshopId, recipeId, quantity, inputs, rawOpts)
                }
            ),
}
