import {
    CIVIC_WORKSHOP,
    schedule,
    ServerTypes,
    shuttleCandidates,
    type OwnedJob,
    type Shipload,
} from '@shipload/sdk'
import type {Action} from '@wharfkit/antelope'
import {Command} from 'commander'
import {ALL_ENTITY_TYPES, parseUint64, parseUint64List} from '../../lib/args'
import {getShipload, server} from '../../lib/client'
import type {EntityContext, EntitySubcommand} from '../../lib/entity-scope'
import {withValidation} from '../../lib/errors'
import {
    runClaimcraftJobs,
    type ClaimJob,
    type ClaimJobLoader,
    type ClaimJobSelection,
    type ClaimRunResult,
} from '../../lib/claimcraft-run'
export {classifyClaimError} from '../../lib/claimcraft-run'
import {formatDateTimeUTC, formatDuration, formatItem, jsonStringify} from '../../lib/format'
import {bundleDepositResolve, landedDepositContext} from '../../lib/resolve-prompt'
import {getAccountName, getSession, transact, type TransactResult} from '../../lib/session'
import type {EntityRowFetcher} from '../../lib/shuttle-candidates'
import {getEntityRow, getEntitySnapshot} from '../../lib/snapshot'
import {ValidationError} from '../../lib/validate'
import {maybeAwaitAndPrint, TRACK_OPTION, WAIT_OPTION, type WaitableOptions} from '../../lib/wait'
import {readyJobsForCaller} from '../query/workshop'
import {parseShuttledBy} from './craftjob'

export interface ClaimcraftOpts {
    entityId: bigint
    jobId: bigint
    shuttledBy?: bigint
}

export async function buildAction(opts: ClaimcraftOpts, shipload?: Shipload): Promise<Action> {
    const sl = shipload ?? (await getShipload())
    return sl.actions.claimcraft(opts.jobId, opts.entityId, opts.shuttledBy)
}

export interface ClaimcraftCliOptions extends WaitableOptions {
    shuttledBy?: bigint | 'auto'
    candidates?: bigint[]
    all?: boolean
    workshop?: bigint
    json?: boolean
}

export function selectClaimJobs<T extends ClaimJobSelection>(
    jobs: T[],
    player: string,
    now: Date,
    coords: {x: bigint; y: bigint},
    workshop?: bigint
): T[] {
    return readyJobsForCaller(jobs, player, now)
        .filter(
            (job) =>
                job.coords.x === coords.x &&
                job.coords.y === coords.y &&
                (workshop === undefined || job.workshopId === workshop)
        )
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

export async function loadClaimJobs(
    shipId: bigint,
    player: string,
    workshop: bigint | undefined,
    deps: ClaimJobLoader,
    now = new Date()
): Promise<ClaimJob[]> {
    const {coordinates} = await deps.snapshot(shipId)
    const ids = workshop === undefined ? await deps.workshops(coordinates) : [workshop]
    if (ids.length === 0)
        throw new ValidationError(`No Workshop at ship ${shipId}'s location; pass --workshop`)
    const rows = (await Promise.all(ids.map((id) => deps.jobs(id)))).flat()
    const jobs = rows.map(
        (row): ClaimJob => ({
            id: BigInt(String(row.id)),
            workshopId: BigInt(String(row.building)),
            shipId: BigInt(String(row.ship_id)),
            owner: String(row.owner),
            coords: {x: BigInt(String(row.coords.x)), y: BigInt(String(row.coords.y))},
            completesAt: row.completes_at.toDate(),
            deposited: Boolean(row.deposited),
            recipeId: Number(row.recipe_id),
            quantity: Number(row.quantity),
        })
    )
    return selectClaimJobs(jobs, player, now, coordinates, workshop)
}

export function claimJobLoader(sl: Shipload): ClaimJobLoader {
    return {
        snapshot: getEntitySnapshot,
        workshops: async (coords) =>
            (await sl.influence.getBuildings(coords))
                .filter((building) => building.building === CIVIC_WORKSHOP)
                .map((building) => building.entityId),
        jobs: async (id) =>
            ServerTypes.craftjobs_result.from(
                (await server.readonly('getcraftjobs', {
                    building_id: id,
                })) as ServerTypes.craftjobs_result
            ).jobs,
    }
}

type DepositBundler = (
    job: ClaimJob,
    action: Action
) => Promise<{actions: Action[]; resolved: string[]}>

export const claimAllServices = {
    shipload: getShipload,
    account: getAccountName,
    loader: claimJobLoader,
    deposit: (async (job, action) => {
        const sl = await getShipload()
        return bundleDepositResolve(
            await landedDepositContext(job.workshopId, [job.shipId]),
            action,
            sl.actions
        )
    }) as DepositBundler,
    send: async (actions: Action[]): Promise<{txid: string; returns: unknown[]}> => {
        const result = await getSession().transact({actions}, {awaitIrreversible: true})
        if (!result.response?.transaction_id) throw new Error('transaction response missing')
        return {
            txid: String(result.response.transaction_id),
            returns: result.returns
                .filter((value) => String(value.action) === 'claimcraft')
                .map((value) => value.data),
        }
    },
    holderRemaining: async (id: bigint): Promise<number> => {
        const snap = await getEntitySnapshot(id)
        return schedule.scheduleRemaining(snap, new Date())
    },
    wait: maybeAwaitAndPrint,
}

export function renderClaimSummary(result: ClaimRunResult): string {
    const lines: string[] = []
    if (
        !result.claimed.length &&
        !result.skipped.length &&
        !result.remaining.length &&
        !result.unconfirmed.length &&
        !result.gone.length &&
        !result.alreadyRemoved.length
    )
        lines.push('No ready craft jobs at this location.')
    for (const tx of result.transactions) {
        for (const job of tx.jobs) {
            const holders = job.holders.length
                ? job.holders
                      .map((holder) => {
                          const end =
                              holder.queueSeconds === undefined
                                  ? 'queue end unavailable'
                                  : `queue ends in ${formatDuration(holder.queueSeconds)}`
                          return `${holder.type} ${holder.id} ${end}`
                      })
                      .join(', ')
                : 'landing time unavailable'
            lines.push(
                `Job ${job.id}: ${job.quantity ? formatItem(job.recipeId) : 'returned components'}, pickup queued, ${holders}`
            )
        }
    }
    for (const id of result.alreadyRemoved) lines.push(`Job ${id}: already claimed or removed`)
    for (const {id, reason} of result.skipped) lines.push(`Job ${id}: skipped, ${reason}`)
    if (result.error) lines.push(`Stopped: ${result.error}`)
    if (result.unconfirmed.length)
        lines.push(`Unconfirmed, check workshop show: ${result.unconfirmed.join(', ')}`)
    if (result.remaining.length) lines.push(`Remaining jobs: ${result.remaining.join(', ')}`)
    if (result.gone.length) lines.push(`No longer available: ${result.gone.join(', ')}`)
    lines.push(
        `Claimed ${result.claimed.length}, skipped ${result.skipped.length}, already claimed or removed ${result.alreadyRemoved.length}, gone ${result.gone.length}, unconfirmed ${result.unconfirmed.length}, remaining ${result.remaining.length}.`
    )
    return lines.join('\n')
}

async function runClaimAll(ctx: EntityContext, options: ClaimcraftCliOptions): Promise<void> {
    if (ctx.entityType !== 'ship') throw new ValidationError('--all requires a ship')
    const sl = await claimAllServices.shipload()
    const player = claimAllServices.account()
    const loader = claimAllServices.loader(sl)
    const jobs = await loadClaimJobs(ctx.entityId, player, options.workshop, loader)
    const {result, lastTxid} = await runClaimcraftJobs(jobs, ctx.entityId, player, loader, {
        build: (job) =>
            buildAction(
                {
                    entityId: ctx.entityId,
                    jobId: job.id,
                    shuttledBy: options.shuttledBy === 'auto' ? undefined : options.shuttledBy,
                },
                sl
            ),
        deposit: claimAllServices.deposit,
        send: claimAllServices.send,
        holderRemaining: claimAllServices.holderRemaining,
    })
    if (options.json)
        console.log(
            jsonStringify({
                ...result,
                transactions: result.transactions.map((tx) => ({
                    jobs: tx.jobs.map((job) => ({
                        id: job.id,
                        item: job.quantity ? formatItem(job.recipeId) : 'returned components',
                        holders: job.holders,
                    })),
                })),
                totals: {
                    claimed: result.claimed.length,
                    skipped: result.skipped.length,
                    alreadyRemoved: result.alreadyRemoved.length,
                    gone: result.gone.length,
                    unconfirmed: result.unconfirmed.length,
                    remaining: result.remaining.length,
                },
            })
        )
    else console.log(renderClaimSummary(result))
    if (result.error) process.exitCode = 2
    if (result.claimed.length && (options.wait || options.track)) {
        const submitted: TransactResult = {
            status: 'submitted',
            txid: lastTxid,
            snapshots: new Map(),
        }
        if (options.json) {
            const originalLog = console.log
            try {
                console.log = (...args: unknown[]) => console.error(...args)
                await claimAllServices.wait(ctx.entityId, options, submitted)
            } finally {
                console.log = originalLog
            }
        } else await claimAllServices.wait(ctx.entityId, options, submitted)
    }
    if (result.error) process.exitCode = 2
}

export function validateClaimOptions(
    jobId: bigint | undefined,
    options: ClaimcraftCliOptions
): void {
    if (jobId !== undefined && options.all)
        throw new ValidationError('cannot combine a job id with --all')
    if (options.workshop !== undefined && !options.all)
        throw new ValidationError('--workshop requires --all')
    if (options.all && options.shuttledBy === 'auto')
        throw new ValidationError('--shuttled-by auto cannot be used with --all')
    if (jobId === undefined && !options.all) throw new ValidationError('Provide a job id or --all')
}

export async function findOwnedJob(sl: Shipload, jobId: bigint, player: string): Promise<OwnedJob> {
    const job = await sl.jobs.getOwnedJob(player, jobId)
    if (!job) {
        throw new ValidationError(
            `craft job ${jobId} is not one of ${player}'s jobs.`,
            "list a Workshop's jobs with: shiploadcli workshop <id> show"
        )
    }
    return job
}

export function assertClaimable(job: OwnedJob, now: Date): void {
    if (job.completesAt.getTime() <= now.getTime()) return
    const lead = Math.ceil((job.completesAt.getTime() - now.getTime()) / 1000)
    throw new ValidationError(
        `craft job ${job.id} finishes at ${formatDateTimeUTC(job.completesAt)}, in ${formatDuration(lead)}.`,
        'claim it once that time has passed.'
    )
}

export async function resolveAutoClaimShuttledBy(
    sl: Shipload,
    ctx: EntityContext,
    job: OwnedJob,
    candidateIds: bigint[],
    player: string,
    fetchRow: EntityRowFetcher = getEntityRow
): Promise<bigint | undefined> {
    const [buildingRow, owned, civicOwner] = await Promise.all([
        fetchRow(job.building),
        sl.entities.getEntities(player),
        sl.influence.getCivicOwner(),
    ])
    const ownRows = await Promise.all(owned.map((e) => fetchRow(BigInt(e.id.toString()))))
    const candidateRows = await Promise.all(candidateIds.map((id) => fetchRow(id)))
    const candidates = shuttleCandidates(
        {building: buildingRow, shipId: ctx.entityId, player},
        [...ownRows, ...candidateRows],
        civicOwner.toString()
    )
    const shuttleOptions = await sl.shuttle.claim({
        jobId: job.id,
        shipId: ctx.entityId,
        candidates: candidates.map((id) => BigInt(id)),
    })
    if (!shuttleOptions.auto) {
        throw new ValidationError(
            shuttleOptions.blocked?.reason ?? 'no shuttle can carry this claim.',
            "add a Depot id with --candidates, or drop --shuttled-by to use the building's own shuttle"
        )
    }
    return shuttleOptions.auto.shuttledBy !== undefined
        ? BigInt(shuttleOptions.auto.shuttledBy)
        : undefined
}

export async function runClaimcraft(
    ctx: EntityContext,
    jobId: bigint,
    options: ClaimcraftCliOptions
): Promise<void> {
    await withValidation(async () => {
        const sl = await getShipload()
        const player = getAccountName()
        const job = await findOwnedJob(sl, jobId, player)
        assertClaimable(job, new Date())
        const shuttledBy =
            options.shuttledBy === 'auto'
                ? await resolveAutoClaimShuttledBy(sl, ctx, job, options.candidates ?? [], player)
                : options.shuttledBy
        const action = await buildAction({entityId: ctx.entityId, jobId, shuttledBy}, sl)
        const bundle = job.deposited
            ? {actions: [action], resolved: []}
            : bundleDepositResolve(
                  await landedDepositContext(BigInt(job.building), [BigInt(job.shipId)]),
                  action,
                  sl.actions
              )
        if (!job.deposited && bundle.resolved.length === 0) {
            throw new ValidationError(
                `craft job ${jobId}'s materials have not reached Workshop ${job.building} yet; ship ${job.shipId} booked the drop-off.`,
                `check its progress with \`shiploadcli ship ${job.shipId} show\`, then claim again once the drop-off lands.`
            )
        }
        const resolving = bundle.resolved.length
            ? ` (first resolving ${bundle.resolved.join(', ')} so the job's materials land)`
            : ''
        const result = await transact(
            {actions: bundle.actions},
            {description: `Claiming craft job ${jobId} from Workshop ${job.building}${resolving}`}
        )
        await maybeAwaitAndPrint(ctx.entityId, options, result)
    })
}

export const SUBCOMMAND: EntitySubcommand = {
    name: 'claimcraft',
    description: 'Collect the output of a finished Workshop craft job into cargo',
    appliesTo: ALL_ENTITY_TYPES,
    build: (ctx) =>
        new Command('claimcraft')
            .description('Collect the output of a finished Workshop craft job into cargo')
            .addHelpText(
                'before',
                'Requires: you own the job, the Fabricator has finished it, and this entity is ' +
                    'co-located with the Workshop and has cargo storage. Any entity you own can claim, ' +
                    'not only the one that booked the job. Claiming queues a pickup; the output ' +
                    'lands in cargo when that task resolves.\n'
            )
            .addHelpText(
                'after',
                `
Examples:
  # Claim job 42 into ship 1003
  shiploadcli ship 1003 claimcraft 42

  # Claim all finished jobs at the ship's location
  shiploadcli ship 1003 claimcraft --all

  # Claim job 42 and let the chain pick the fastest shuttle
  shiploadcli ship 1003 claimcraft 42 --shuttled-by auto --wait

The job id is in the craftjob receipt and in \`shiploadcli workshop N show\`.`
            )
            .argument('[job-id]', 'craft job id from the craftjob receipt', parseUint64)
            .option('--all', 'claim all ready jobs at the ship location')
            .option('--workshop <id>', 'restrict --all to a Workshop', parseUint64)
            .option(
                '--shuttled-by <id|auto>',
                'what shuttles the output: an entity id, a Depot id for its public bays, or auto ' +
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
            .option('--json', 'emit JSON instead of formatted text')
            .action(async (jobId: bigint | undefined, rawOpts: ClaimcraftCliOptions) => {
                validateClaimOptions(jobId, rawOpts)
                if (rawOpts.all) await runClaimAll(ctx, rawOpts)
                else if (jobId !== undefined && rawOpts.json) {
                    const output: string[] = []
                    const originalLog = console.log
                    try {
                        console.log = (...args: unknown[]) =>
                            output.push(args.map(String).join(' '))
                        await runClaimcraft(ctx, jobId, rawOpts)
                    } finally {
                        console.log = originalLog
                    }
                    console.log(jsonStringify({jobId, output}))
                } else if (jobId !== undefined) await runClaimcraft(ctx, jobId, rawOpts)
            }),
}
