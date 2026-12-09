import {type JobWindow, type ServerTypes, type Shipload, socketTail} from '@shipload/sdk'
import type {Action} from '@wharfkit/antelope'
import {Command} from 'commander'
import {
    accumulateCargoInputs,
    ALL_ENTITY_TYPES,
    type EntityTypeName,
    parseUint16,
    parseUint32,
    parseUint64,
    parseUint64List,
} from '../../lib/args'
import {projectCargoFromSnapshot} from '../../lib/cargo-projection'
import {
    type ParsedCargoInput,
    type ResolvedCargoInput,
    resolveCargoInputs,
    toCargoItem,
} from '../../lib/cargo-resolve'
import {getShipload} from '../../lib/client'
import type {EntityContext, EntitySubcommand} from '../../lib/entity-scope'
import {withValidation} from '../../lib/errors'
import {formatTimeUTC} from '../../lib/format'
import {loadJobs} from '../query/workshop'
import {getAccountName, transact} from '../../lib/session'
import {resolveShuttleCandidatePool, type EntityRowFetcher} from '../../lib/shuttle-candidates'
import {formatShuttleReason} from '../../lib/shuttle-reason'
import {getEntityRow, getEntitySnapshot} from '../../lib/snapshot'
import {ValidationError} from '../../lib/validate'
import {maybeAwaitAndPrint, TRACK_OPTION, WAIT_OPTION, type WaitableOptions} from '../../lib/wait'
import {validateRecipeSlotTotals} from './craft'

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
}

export async function buildAction(opts: CraftjobOpts, shipload?: Shipload): Promise<Action> {
    const sl = shipload ?? (await getShipload())
    const cargoInputs = opts.inputs.map(toCargoItem)
    return sl.actions.craftjob(
        opts.entityId,
        opts.workshopId,
        opts.recipeId,
        opts.quantity,
        [{source_id: opts.entityId, items: cargoInputs}],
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

export interface CraftjobCliOptions extends WaitableOptions {
    shuttledBy?: bigint | 'auto'
    candidates?: bigint[]
}

export async function resolveAutoShuttledBy(
    sl: Shipload,
    ctx: EntityContext,
    workshopId: bigint,
    recipeId: number,
    quantity: number,
    resolved: ResolvedCargoInput[],
    candidateIds: bigint[],
    player: string,
    fetchRow: EntityRowFetcher = getEntityRow
): Promise<bigint | undefined> {
    const cargoInputs = resolved.map(toCargoItem)
    const candidates = await resolveShuttleCandidatePool(
        sl,
        workshopId,
        ctx.entityId,
        candidateIds,
        player,
        fetchRow
    )
    const shuttleOptions = await sl.shuttle.craft({
        shipId: ctx.entityId,
        workshopId,
        recipeId,
        quantity,
        sources: [{source_id: ctx.entityId, items: cargoInputs}],
        candidates,
    })
    if (!shuttleOptions.auto) {
        throw new ValidationError(
            shuttleOptions.blocked
                ? formatShuttleReason(shuttleOptions.blocked)
                : 'No shuttle can carry this booking.',
            "add a Depot id with --candidates, or drop --shuttled-by to use the building's own shuttle"
        )
    }
    return shuttleOptions.auto.shuttledBy !== undefined
        ? BigInt(shuttleOptions.auto.shuttledBy)
        : undefined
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
    inputs: ParsedCargoInput[],
    options: CraftjobCliOptions
): Promise<void> {
    await withValidation(async () => {
        assertCandidatesNeedAuto(options)
        const sl = await getShipload()
        const snap = await getEntitySnapshot(ctx.entityId)
        const resolved = resolveCargoInputs(
            inputs,
            projectCargoFromSnapshot(snap) as unknown as ServerTypes.cargo_item[]
        )
        await validateRecipeSlotTotals(recipeId, quantity, resolved)
        const shuttledBy =
            options.shuttledBy === 'auto'
                ? await resolveAutoShuttledBy(
                      sl,
                      ctx,
                      workshopId,
                      recipeId,
                      quantity,
                      resolved,
                      options.candidates ?? [],
                      getAccountName()
                  )
                : options.shuttledBy
        const action = await buildAction(
            {
                entityType: ctx.entityType,
                entityId: ctx.entityId,
                workshopId,
                recipeId,
                quantity,
                inputs: resolved,
                shuttledBy,
            },
            sl
        )
        const result = await transact(
            {action},
            {
                description: `Booking craft job for recipe ${recipeId} x${quantity} at workshop ${workshopId}`,
            }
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
                    'energy, and holds all recipe inputs in cargo. The Workshop assigns the Fabricator ' +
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
  # Book 1× Plate T1 (10 Ore) at Workshop 1001
  shiploadcli ship 1003 craftjob 1001 10001 1 101:413333752:10

  # Book 5× Plasma Cell T1 drawing Gas from two stacks (32 × 5 = 160 total)
  shiploadcli ship 1 craftjob 1001 10003 5 301:214202522:11 301:888888888:149

See the Workshop's calendar with \`shiploadcli workshop N show\` and stack ids with \`shiploadcli ship N cargo\`.`
            )
            .argument('<workshop-id>', 'entity id of the Workshop', parseUint64)
            .argument('<recipe-id>', 'output item id from the recipe command', parseUint16)
            .argument('<quantity>', 'number of times to run the recipe', parseUint32)
            .argument(
                '<input...>',
                '<item-id>:<stack-id>:<qty> — total units to pull from a specific cargo stack. Repeat once per stack drawn.',
                accumulateCargoInputs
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
            .addOption(WAIT_OPTION)
            .addOption(TRACK_OPTION)
            .action(
                async (
                    workshopId: bigint,
                    recipeId: number,
                    quantity: number,
                    inputs: ParsedCargoInput[],
                    rawOpts: WaitableOptions & {shuttledBy?: 'auto' | bigint; candidates?: bigint[]}
                ) => {
                    await runCraftjob(ctx, workshopId, recipeId, quantity, inputs, rawOpts)
                }
            ),
}
