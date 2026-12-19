import {
    compareResourceHits,
    parseResourceSelector,
    type ResourceSelector,
} from '../../lib/resource-selector'
import {
    deriveLocationSize,
    deriveLocationStatic,
    deriveResourceStats,
    deriveStratum,
    encodeStats,
    getItem,
    type ServerTypes,
    computePerLegReach,
    planRoute,
    sdkSystemGraph,
    type LocationType,
    type ResourceStats,
} from '@shipload/sdk'
import Table from 'cli-table3'
import * as scanModule from '@shipload/sdk/scan'
import {Checksum256} from '@wharfkit/antelope'
import {type Command, InvalidArgumentError} from 'commander'
import {type EntityRef, parseEntityRef, parseUint32} from '../../lib/args'
import {getGameSeed, server} from '../../lib/client'
import {getEntitySnapshot} from '../../lib/snapshot'
import {projectedCoords} from '../../lib/projection'
import {reachDepth} from '../../lib/reach'
import {EXIT} from '../../lib/errors'
import {jsonStringify} from '../../lib/format'
import {formatItemStats} from '../../lib/item-stats'
import {isReachable} from '../../lib/reach'
import {getAccountName} from '../../lib/session'
import {ValidationError} from '../../lib/validate'
import type {Coord} from './scan'

export interface FindHit {
    coord: Coord
    stratumIndex: number
    itemId: number
    itemName: string
    reserve: number
    richness: number
    distance: number
    seed: bigint
    stats: ResourceStats
    quality: number
    reserveBasis?: string
}

export function chebyshevDistance(a: Coord, b: Coord): number {
    return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y))
}

/**
 * Enumerate cells in a filled square of radius R around `center`, sorted by
 * Chebyshev distance from `center` ascending. Ties broken by (dx, dy) to keep
 * the order deterministic.
 */
export function enumerateSpiral(R: number, center: Coord = {x: 0, y: 0}): Coord[] {
    const out: Coord[] = []
    for (let dx = -R; dx <= R; dx++) {
        for (let dy = -R; dy <= R; dy++) {
            out.push({x: center.x + dx, y: center.y + dy})
        }
    }
    out.sort((a, b) => {
        const da = Math.max(Math.abs(a.x - center.x), Math.abs(a.y - center.y))
        const db = Math.max(Math.abs(b.x - center.x), Math.abs(b.y - center.y))
        if (da !== db) return da - db
        const ax = a.x - center.x
        const bx = b.x - center.x
        if (ax !== bx) return ax - bx
        return a.y - center.y - (b.y - center.y)
    })
    return out
}

interface FindOptions {
    resourceId: number
    origin: Coord
    depth: number | undefined
    radius: number
    maxResults: number
    gameSeed: Checksum256
    epochSeed: Checksum256
    selector?: ResourceSelector
    within?: number
}

export function scanForResource(options: FindOptions): FindHit[] {
    const {resourceId, origin, depth, radius, maxResults, gameSeed, epochSeed} = options
    const cells = enumerateSpiral(radius, origin)
    const hits: FindHit[] = []

    for (const coord of cells) {
        const loc = deriveLocationStatic(gameSeed, coord)
        const locType = loc.type.toNumber() as LocationType
        if (locType === 0) continue
        const size = deriveLocationSize(loc)
        if (size === 0) continue
        const subtype = loc.subtype.toNumber()
        const limit = depth === undefined ? size : Math.min(size, depth)

        for (let i = 1; i <= limit; i++) {
            const s = deriveStratum(epochSeed, coord, i, locType, subtype, size)
            if (s.reserve === 0) continue
            if (
                options.selector
                    ? !options.selector.itemIds.includes(s.itemId)
                    : s.itemId !== resourceId
            )
                continue
            if (depth !== undefined && !isReachable(i, depth)) continue

            const itemName = (() => {
                try {
                    return getItem(s.itemId).name
                } catch {
                    return `#${s.itemId}`
                }
            })()

            const stats = deriveResourceStats(s.seed)
            const quality = Math.round((stats.stat1 + stats.stat2 + stats.stat3) / 3)

            hits.push({
                coord,
                stratumIndex: i,
                itemId: s.itemId,
                itemName,
                reserve: s.reserve,
                richness: s.richness,
                distance: options.selector
                    ? Math.hypot(origin.x - coord.x, origin.y - coord.y)
                    : chebyshevDistance(origin, coord),
                seed: s.seed,
                stats,
                quality,
            })
        }
        if (!options.selector && hits.length >= maxResults) break
    }

    const filtered =
        options.within === undefined
            ? hits
            : hits.filter((h) => h.distance <= (options.within ?? Infinity))
    if (options.selector) filtered.sort((a, b) => compareResourceHits(a, b, options.selector!))
    else
        filtered.sort(
            (a, b) =>
                a.distance - b.distance || a.stratumIndex - b.stratumIndex || b.reserve - a.reserve
        )

    return filtered.slice(0, maxResults)
}

export function renderFindResult(
    hits: FindHit[],
    resourceId: number,
    origin: Coord,
    entityLabel: string,
    depth: number | undefined,
    radius: number,
    selection?: {selector: ResourceSelector; epoch: number | null; reserveBasis: string}
): string {
    const resourceLabel = (() => {
        try {
            return getItem(resourceId).name
        } catch {
            return `#${resourceId}`
        }
    })()
    const displayLabel =
        selection && selection.selector.itemIds.length > 1
            ? selection.selector.label
            : resourceLabel
    const reachWord = depth === undefined ? '' : 'reachable '
    const header = `${selection?.selector.stat ? 'Best' : 'Nearest'} ${reachWord}${displayLabel} for ${entityLabel} (${hits.length}):`
    const scope =
        depth === undefined
            ? `radius ${radius}, all depths: ${skippedDepthReason(entityLabel)}`
            : `gatherer depth ${depth}, radius ${radius}`
    const preamble = selection
        ? `  origin ${formatCoord(origin)}, ${scope}; distance in light-years; ${selection.epoch === null ? 'epoch seed override' : `epoch ${selection.epoch}`}${selection.selector.stat ? `; ranked by ${selection.selector.stat.abbreviation}` : ''}\n  reserve basis: ${selection.reserveBasis}`
        : `  origin ${formatCoord(origin)}, ${scope}\n  reserves are as of epoch start; gathering this epoch may have drawn them down`

    if (hits.length === 0) {
        return [header, preamble, '', `  (no ${reachWord}strata found within radius)`].join('\n')
    }

    const table = new Table({
        head: ['Idx', 'Coord', 'Item', 'Reserve', 'Rich', 'Stats', 'Q', 'Dist'],
        chars: {
            top: '',
            'top-mid': '',
            'top-left': '',
            'top-right': '',
            bottom: '',
            'bottom-mid': '',
            'bottom-left': '',
            'bottom-right': '',
            left: '  ',
            'left-mid': '',
            mid: '',
            'mid-mid': '',
            right: '',
            'right-mid': '',
            middle: '  ',
        },
        style: {
            head: [],
            border: [],
            'padding-left': 0,
            'padding-right': 0,
        },
    })

    for (const hit of hits) {
        const packed = encodeStats([hit.stats.stat1, hit.stats.stat2, hit.stats.stat3])
        const statsLabel = formatItemStats(hit.itemId, packed)
        table.push([
            String(hit.stratumIndex),
            formatCoord(hit.coord),
            hit.itemName,
            String(hit.reserve),
            String(hit.richness),
            statsLabel,
            String(hit.quality),
            selection ? hit.distance.toFixed(2) : String(hit.distance),
        ])
    }

    const tableStr = table
        .toString()
        .split('\n')
        .map((line) => line.trimEnd())
        .join('\n')

    return [header, preamble, '', tableStr].join('\n')
}

function skippedDepthReason(entityLabel: string): string {
    return `${entityLabel} has no gatherer module, so the depth filter is skipped`
}

function formatCoord(c: Coord): string {
    return `(${c.x}, ${c.y})`
}

interface DefaultReachEntityResult {
    entityRef: EntityRef
}

/**
 * Picks a default entity to scope reach calculations against when the user
 * doesn't pass --entity. Reach is only meaningful for entities that move,
 * which today means ships — so this returns the caller's first ship.
 */
async function findDefaultReachEntity(): Promise<DefaultReachEntityResult | null> {
    const result = (await server.readonly('getentities', {
        owner: getAccountName(),
    })) as unknown
    const rows: {type?: string; id?: bigint | number | {toString(): string}}[] = Array.isArray(
        result
    )
        ? (result as {type?: string; id?: bigint | number | {toString(): string}}[])
        : (((result as {entities?: unknown}).entities as {
              type?: string
              id?: bigint | number | {toString(): string}
          }[]) ?? [])
    const ship = rows.find((r) => String(r.type) === 'ship')
    if (!ship || ship.id === undefined) return null
    return {
        entityRef: {entityType: 'ship', entityId: BigInt(ship.id.toString())},
    }
}

export const findServices = {
    snapshot: getEntitySnapshot,
    gameSeed: getGameSeed,
    state: () => server.table('state').get(),
    canReach: (gameSeed: Checksum256, origin: Coord, dest: Coord, reach: number): boolean =>
        (origin.x === dest.x && origin.y === dest.y) ||
        planRoute({origin, dest, perLegReach: reach, graph: sdkSystemGraph(gameSeed, scanModule)})
            .ok,
    confirm: async (hit: FindHit) => {
        const data = (await server.readonly('getstratum', {
            x: hit.coord.x,
            y: hit.coord.y,
            stratum: hit.stratumIndex,
        })) as ServerTypes.stratum_data
        return data?.stratum && data.stats
            ? {
                  itemId: Number(data.stratum.item_id),
                  reserve: Number(data.stratum.reserve),
                  stats: {
                      stat1: Number(data.stats.stat1),
                      stat2: Number(data.stats.stat2),
                      stat3: Number(data.stats.stat3),
                  },
              }
            : undefined
    },
}

export class CandidateMismatchError extends Error {}
export class ConfirmationLimitError extends Error {}
export interface ConfirmationBudget {
    used: number
    limit: number
}

export function createFindConfirmation(budget: ConfirmationBudget = {used: 0, limit: Infinity}) {
    const confirmed = new Map<string, Awaited<ReturnType<typeof findServices.confirm>>>()
    return async (hit: FindHit) => {
        const locationKey = `${hit.coord.x},${hit.coord.y}`
        const key = `${locationKey},${hit.stratumIndex}`
        if (confirmed.has(key)) return confirmed.get(key)
        if (budget.used >= budget.limit) throw new ConfirmationLimitError()
        budget.used++
        const value = await findServices.confirm(hit)
        if (
            !value ||
            value.itemId !== hit.itemId ||
            !value.stats ||
            value.stats.stat1 !== hit.stats.stat1 ||
            value.stats.stat2 !== hit.stats.stat2 ||
            value.stats.stat3 !== hit.stats.stat3
        )
            throw new CandidateMismatchError()
        confirmed.set(key, value)
        return value
    }
}

export function registerSubcommand(tools: Command): void {
    tools
        .command('find')
        .description('Find nearest reachable strata of a given resource')
        .addHelpText(
            'before',
            'Derives deposits from the epoch seed and checks remaining reserves on chain.\n'
        )
        .argument(
            '<selector>',
            'resource item id or category, optionally followed by :any or :best(stat)',
            parseResourceSelector
        )
        .option('--entity <ref>', 'scope reachability to this entity (e.g. ship:1)', parseEntityRef)
        .option(
            '--radius <n>',
            'scan radius in cells (default 30)',
            (v) => {
                const n = Number(v)
                if (!Number.isInteger(n) || n < 0) {
                    throw new InvalidArgumentError(
                        `radius must be a non-negative integer (got "${v}")`
                    )
                }
                return n
            },
            30
        )
        .option(
            '--max-results <n>',
            'return up to N reachable matches (default 10)',
            (v) => {
                const n = Number(v)
                if (!Number.isInteger(n) || n <= 0) {
                    throw new InvalidArgumentError(
                        `max-results must be a positive integer (got "${v}")`
                    )
                }
                return n
            },
            10
        )
        .option('--best <stat>', 'rank by a resource stat')
        .option('--within <ly>', 'limit distance in light-years', (v) => {
            const n = Number(v)
            if (!Number.isFinite(n) || n < 0)
                throw new InvalidArgumentError('within must be a non-negative number')
            return n
        })
        .option('--json', 'emit JSON')
        .option(
            '--game-seed <hex>',
            'override chain-fetched game seed and show derived initial reserves'
        )
        .option(
            '--epoch-seed <hex>',
            'override chain-fetched epoch seed and show derived initial reserves'
        )
        .action(
            async (
                selector: ResourceSelector,
                opts: {
                    entity?: EntityRef
                    radius: number
                    maxResults: number
                    json?: boolean
                    gameSeed?: string
                    epochSeed?: string
                    best?: string
                    within?: number
                }
            ) => {
                selector = parseResourceSelector(selector.label, opts.best)
                const resourceId = selector.itemIds[0]
                let entityRef: EntityRef
                if (opts.entity) {
                    entityRef = opts.entity
                } else {
                    const fallback = await findDefaultReachEntity()
                    if (!fallback) {
                        console.error(
                            `Error: ${getAccountName()} has no ships; pass --entity <type>:<id> explicitly.`
                        )
                        process.exit(EXIT.USER_ERROR)
                    }
                    entityRef = fallback.entityRef
                }

                const snapshot = await findServices.snapshot(entityRef.entityId)
                const coords = projectedCoords(snapshot)
                const origin: Coord = {x: Number(coords.x), y: Number(coords.y)}
                const depth = snapshot.gatherer_lanes.length
                    ? reachDepth(snapshot.gatherer_lanes)
                    : undefined
                let legacy = false
                try {
                    parseUint32(selector.label)
                    legacy = opts.best === undefined && opts.within === undefined
                } catch {}
                if (legacy) {
                    const gameSeed = opts.gameSeed
                        ? Checksum256.from(opts.gameSeed)
                        : await findServices.gameSeed()
                    const state = opts.epochSeed ? undefined : await findServices.state()
                    if (!opts.epochSeed && !state)
                        throw new Error('Server state row not found on chain')
                    const epochSeed = opts.epochSeed
                        ? Checksum256.from(opts.epochSeed)
                        : Checksum256.from(state!.seed)
                    const hits = scanForResource({
                        resourceId,
                        origin,
                        depth,
                        radius: opts.radius,
                        maxResults: opts.maxResults,
                        gameSeed,
                        epochSeed,
                    })
                    const entityLabel = `${entityRef.entityType}:${entityRef.entityId}`
                    if (opts.json) {
                        console.log(
                            jsonStringify({
                                resource_id: resourceId,
                                entity: entityLabel,
                                origin,
                                depth: depth ?? null,
                                ...(depth === undefined
                                    ? {depth_filter_skipped: skippedDepthReason(entityLabel)}
                                    : {}),
                                radius: opts.radius,
                                hits: hits.map((h) => ({
                                    x: h.coord.x,
                                    y: h.coord.y,
                                    stratum_index: h.stratumIndex,
                                    item_id: h.itemId,
                                    reserve: h.reserve,
                                    richness: h.richness,
                                    distance: h.distance,
                                    stats: {
                                        stat1: h.stats.stat1,
                                        stat2: h.stats.stat2,
                                        stat3: h.stats.stat3,
                                    },
                                    quality: h.quality,
                                    seed: h.seed.toString(),
                                })),
                            })
                        )
                    } else
                        console.log(
                            renderFindResult(
                                hits,
                                resourceId,
                                origin,
                                entityLabel,
                                depth,
                                opts.radius
                            )
                        )
                    return
                }
                const perLegReach = computePerLegReach(snapshot)
                let state = await findServices.state()
                if (!state) throw new Error('Server state row not found on chain')
                const gameSeed = opts.gameSeed
                    ? Checksum256.from(opts.gameSeed)
                    : await findServices.gameSeed()
                const derivedOnly = Boolean(opts.gameSeed || opts.epochSeed)
                const budget: ConfirmationBudget = {used: 0, limit: opts.maxResults * 3}
                let hits: FindHit[] = []
                let limited = false
                for (let attempt = 0; ; attempt++) {
                    const candidates = scanForResource({
                        resourceId,
                        selector,
                        origin,
                        depth,
                        radius: opts.within === undefined ? opts.radius : Math.ceil(opts.within),
                        within: opts.within,
                        maxResults: Number.MAX_SAFE_INTEGER,
                        gameSeed,
                        epochSeed: Checksum256.from(opts.epochSeed ?? state.seed),
                    })
                    hits = []
                    const confirm = createFindConfirmation(budget)
                    try {
                        for (const hit of candidates) {
                            if (!findServices.canReach(gameSeed, origin, hit.coord, perLegReach))
                                continue
                            const confirmed = derivedOnly
                                ? {itemId: hit.itemId, reserve: hit.reserve}
                                : await confirm(hit)
                            if (!confirmed || confirmed.reserve <= 0) continue
                            hits.push({
                                ...hit,
                                reserve: confirmed.reserve,
                                reserveBasis: derivedOnly
                                    ? 'derived initial'
                                    : 'chain-confirmed remaining',
                            })
                            if (hits.length >= opts.maxResults) break
                        }
                        break
                    } catch (err) {
                        if (err instanceof ConfirmationLimitError) {
                            limited = true
                            break
                        }
                        if (!(err instanceof CandidateMismatchError)) throw err
                        if (attempt > 0)
                            throw new ValidationError(
                                'Deposit changed again during confirmation. Try the search again.'
                            )
                        state = await findServices.state()
                        if (!state) throw new Error('Server state row not found on chain')
                    }
                }
                let numericResourceId: number | null = null
                try {
                    numericResourceId = parseUint32(selector.label.split(':')[0])
                } catch {}

                const entityLabel = `${entityRef.entityType}:${entityRef.entityId}`

                if (opts.json) {
                    const payload = {
                        resource_id: numericResourceId,
                        selector: selector.label,
                        entity: entityLabel,
                        origin,
                        depth: depth ?? null,
                        ...(depth === undefined
                            ? {depth_filter_skipped: skippedDepthReason(entityLabel)}
                            : {}),
                        radius: opts.radius,
                        within: opts.within ?? null,
                        distance_unit: 'light-years',
                        epoch: opts.epochSeed ? null : Number(state.epoch),
                        confirmation_limit_reached: limited,
                        hits: hits.map((h) => ({
                            x: h.coord.x,
                            y: h.coord.y,
                            stratum_index: h.stratumIndex,
                            item_id: h.itemId,
                            item_name: h.itemName,
                            ranked_stat: selector.stat
                                ? {
                                      name: selector.stat.abbreviation,
                                      value: [h.stats.stat1, h.stats.stat2, h.stats.stat3][
                                          selector.stat.index
                                      ],
                                  }
                                : null,
                            reserve_basis: h.reserveBasis,
                            reserve: h.reserve,
                            richness: h.richness,
                            distance: h.distance,
                            stats: {
                                stat1: h.stats.stat1,
                                stat2: h.stats.stat2,
                                stat3: h.stats.stat3,
                            },
                            quality: h.quality,
                            seed: h.seed.toString(),
                        })),
                    }
                    console.log(jsonStringify(payload))
                } else {
                    const result = renderFindResult(
                        hits,
                        resourceId,
                        origin,
                        entityLabel,
                        depth,
                        opts.within ?? opts.radius,
                        {
                            selector,
                            epoch: opts.epochSeed ? null : Number(state.epoch),
                            reserveBasis: derivedOnly
                                ? 'derived initial'
                                : 'chain-confirmed remaining',
                        }
                    )
                    console.log(
                        limited
                            ? `Search stopped after ${budget.limit} confirmation reads.\n${result}`
                            : result
                    )
                }
            }
        )
}
