import {Command} from 'commander'
import {
    decodeStat,
    getCarriedItemStatSlots,
    HoldKind,
    Shipload,
    type BuildJob,
    type ServerTypes,
} from '@shipload/sdk'
import {ALL_ENTITY_TYPES, type EntityTypeName} from '../../lib/args'
import {chain, client, getShipload, platform, server} from '../../lib/client'
import {renderDepotStorage} from '../../lib/depot-storage'
import {counterpartKey, renderEntityFull} from '../../lib/entity-header'
import type {EntityContext, EntitySubcommand} from '../../lib/entity-scope'
import {formatOutput} from '../../lib/format'
import {getAccountName} from '../../lib/session'
import {loadConfiguredActor} from '../../lib/config'

export function render(
    info: unknown,
    opts: {
        current?: boolean
        raw?: boolean
        counterparts?: ReadonlyMap<string, any>
        dockJobs?: ReadonlyMap<string, BuildJob>
    } = {}
): string {
    // biome-ignore lint/suspicious/noExplicitAny: readonly response is loosely typed
    return renderEntityFull(info as any, {
        suppressWhenDone: Boolean(opts.current),
        counterparts: opts.counterparts,
        dockJobs: opts.dockJobs,
        raw: Boolean(opts.raw),
    })
}

export async function fetchDockJobs(
    info: ServerTypes.entity_info,
    getJobs: (id: bigint) => Promise<BuildJob[]>
): Promise<Map<string, BuildJob>> {
    const jobs = new Map<string, BuildJob>()
    const ids = new Set<string>()
    for (const hold of info.holds ?? []) {
        if (
            Number(hold.kind) !== HoldKind.UPGRADE ||
            String(hold.counterpart.entity_type) !== 'builddock'
        )
            continue
        ids.add(String(hold.counterpart.entity_id))
    }
    await Promise.all(
        [...ids].map(async (id) => {
            try {
                const job = (await getJobs(BigInt(id))).find(
                    (j) => String(j.targetId) === String(info.id) && j.owner === String(info.owner)
                )
                if (job) jobs.set(id, job)
            } catch {}
        })
    )
    return jobs
}

export function entityShowJson(
    info: ServerTypes.entity_info,
    jobs: ReadonlyMap<string, BuildJob>,
    storage?: ServerTypes.depot_view
): string {
    const data = JSON.parse(formatOutput(info, {json: true}, () => ''))
    for (const hold of data.holds ?? []) {
        if (
            Number(hold.kind) !== HoldKind.UPGRADE ||
            String(hold.counterpart.entity_type) !== 'builddock'
        )
            continue
        const job = jobs.get(String(hold.counterpart.entity_id))
        if (job)
            hold.dock_upgrade = {
                job_id: job.id,
                starts_at: job.startsAt.toISOString(),
                completes_at: job.completesAt.toISOString(),
                deposited: job.deposited,
            }
    }
    if (storage) {
        data.storage = storage.rows.map((row) => {
            const itemId = Number(row.item_id)
            const stats = BigInt(row.stats.toString())
            let slots: ReturnType<typeof getCarriedItemStatSlots> = []
            try {
                slots = getCarriedItemStatSlots(itemId)
            } catch {}
            return {
                item_id: itemId,
                stack_id: String(stats),
                quantity: Number(row.quantity),
                stats: String(stats),
                decoded_stats: Object.fromEntries(
                    slots.map((slot) => [slot.abbreviation, decodeStat(stats, slot.index)])
                ),
            }
        })
    }
    return JSON.stringify(data, null, 2)
}

export async function fetchHoldCounterparts(
    info: ServerTypes.entity_info,
    getEntity: (id: bigint) => Promise<ServerTypes.entity_info>
): Promise<Map<string, ServerTypes.entity_info>> {
    const out = new Map<string, ServerTypes.entity_info>()
    const refs = new Map<string, {type: string; id: bigint}>()
    for (const hold of info?.holds ?? []) {
        if (Number(hold.kind) !== HoldKind.PULL && Number(hold.kind) !== HoldKind.PUSH) continue
        const type = String(hold.counterpart.entity_type)
        const id = BigInt(String(hold.counterpart.entity_id))
        refs.set(counterpartKey(type, id), {type, id})
    }
    await Promise.all(
        [...refs].map(async ([key, ref]) => {
            try {
                out.set(key, await getEntity(ref.id))
            } catch {
                // counterpart unreadable — the hold still renders with its raw ref
            }
        })
    )
    return out
}

export async function fetchShowHolds(
    info: ServerTypes.entity_info,
    json: boolean,
    getJobs: (id: bigint) => Promise<BuildJob[]>,
    getEntity: (id: bigint) => Promise<ServerTypes.entity_info>
) {
    const [dockJobs, counterparts] = await Promise.all([
        fetchDockJobs(info, getJobs),
        json ? Promise.resolve(undefined) : fetchHoldCounterparts(info, getEntity),
    ])
    return {dockJobs, counterparts}
}

export async function fetchDepotStorageForJson(
    id: bigint,
    actor: string | undefined,
    fetch: (id: bigint, actor: string) => Promise<ServerTypes.depot_view>
): Promise<ServerTypes.depot_view | undefined> {
    return actor ? fetch(id, actor) : undefined
}

export async function runShow(
    ctx: EntityContext,
    options: {json?: boolean; current?: boolean; raw?: boolean}
): Promise<void> {
    const data = await server.readonly('getentity', {
        entity_id: ctx.entityId,
    })
    const shipload = new Shipload(chain, {
        client,
        serverContract: server,
        platformContract: platform,
    })
    const {dockJobs, counterparts} = await fetchShowHolds(
        data as unknown as ServerTypes.entity_info,
        Boolean(options.json),
        (id) => shipload.jobs.getBuildJobs(id),
        async (id) =>
            (await server.readonly('getentity', {
                entity_id: id,
            })) as unknown as ServerTypes.entity_info
    )
    const storage =
        ctx.entityType === 'depot'
            ? options.json
                ? await fetchDepotStorageForJson(
                      ctx.entityId,
                      loadConfiguredActor(),
                      async (id, actor) => (await getShipload()).entities.getDepot(id, actor)
                  )
                : await fetchOwnDepotView(ctx.entityId)
            : undefined
    console.log(
        options.json
            ? entityShowJson(data as unknown as ServerTypes.entity_info, dockJobs, storage)
            : render(data, {current: options.current, raw: options.raw, counterparts, dockJobs})
    )
    if (ctx.entityType === 'depot' && !options.json) {
        console.log(`\n${renderDepotStorage(ctx.entityId, storage)}`)
    }
}

async function fetchOwnDepotView(depotId: bigint) {
    try {
        const sl = await getShipload()
        return await sl.entities.getDepot(depotId, getAccountName())
    } catch {
        return undefined
    }
}

export async function defaultShow(type: EntityTypeName, id: bigint): Promise<void> {
    await runShow({entityType: type, entityId: id}, {json: false})
}

export const SUBCOMMAND: EntitySubcommand = {
    name: 'show',
    description: 'Show full entity state (use --json for raw JSON)',
    appliesTo: ALL_ENTITY_TYPES,
    build: (ctx) =>
        new Command('show')
            .description('Show full entity state')
            .option('--json', 'emit JSON instead of formatted text')
            .addHelpText('after', '\nExample: shiploadcli depot 3 show --json\n')
            .option('--current', 'show on-chain state without applying the pending task queue')
            .option('--raw', 'show hull and module stats as the contract stores them')
            .action(async (opts: {json?: boolean; current?: boolean; raw?: boolean}) => {
                await runShow(ctx, opts)
            }),
}
