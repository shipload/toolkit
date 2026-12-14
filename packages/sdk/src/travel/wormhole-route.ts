import type {Checksum256Type} from '@wharfkit/antelope'
import {isValidWormholePair, regionOf, WH, wormholeAtRegionEndpoint} from '../derivation/wormhole'
import {calc_transit_duration} from './travel'
import type {
    Coord,
    RouteFailure,
    RouteHeuristicCost,
    RouteLegCost,
    RoutePlan,
    RouteResult,
    SystemGraph,
} from './route-planner'
import {contractRouteHeuristic, planRouteInPieces} from './route-build'
import {simulateRoute} from './route-simulator'
import type {RouteMoverInput, RouteSim} from './route-simulator'

export interface RouteJump {
    entrance: Coord
    exit: Coord
    seconds: number
    legsBefore: number
}

export interface WormholeRoutePlan extends RoutePlan {
    seconds: number
    jumps: RouteJump[]
}

export type WormholeRouteResult = WormholeRoutePlan | RouteFailure

export interface WormholeTrip {
    entrance: Coord
    exit: Coord
    seconds: number
    legs: number
    distance: number
}

const dist = (a: Coord, b: Coord): number => Math.hypot(a.x - b.x, a.y - b.y)
const sameCoord = (a: Coord, b: Coord): boolean => a.x === b.x && a.y === b.y
const legsOver = (distance: number, perLegReach: number): number =>
    distance === 0 ? 0 : Math.ceil(distance / perLegReach)

interface Mouth {
    mouth: Coord
    partner: Coord
}

interface MouthWalk {
    seed: string
    center: Coord
    radius: number
    mouths: Mouth[]
}

const MOUTH_WALKS_KEPT = 4
const mouthWalks: MouthWalk[] = []

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v))

function walkMouths(seed: Checksum256Type, center: Coord, radius: number): Mouth[] {
    const min = regionOf(center.x - radius, center.y - radius)
    const max = regionOf(center.x + radius, center.y + radius)
    const out: Mouth[] = []
    for (let rx = min.rx; rx <= max.rx; rx++) {
        const x0 = rx * WH.RSIZE
        const dx = clamp(center.x, x0, x0 + WH.RSIZE - 1) - center.x
        for (let ry = min.ry; ry <= max.ry; ry++) {
            const y0 = ry * WH.RSIZE
            const dy = clamp(center.y, y0, y0 + WH.RSIZE - 1) - center.y
            if (Math.hypot(dx, dy) > radius) continue
            const w = wormholeAtRegionEndpoint(seed, rx, ry)
            if (w && dist(center, w.from) <= radius) out.push({mouth: w.from, partner: w.to})
        }
    }
    return out
}

// A walk hashes every region in the circle and outgrows the region cache, so recent walks are kept and reused.
function mouthsNear(seed: Checksum256Type, center: Coord, radius: number): Mouth[] {
    const key = `${seed}`
    const hit = mouthWalks.find(
        (w) => w.seed === key && sameCoord(w.center, center) && w.radius >= radius
    )
    if (hit) {
        return hit.radius === radius
            ? hit.mouths
            : hit.mouths.filter((m) => dist(center, m.mouth) <= radius)
    }
    const mouths = walkMouths(seed, center, radius)
    mouthWalks.unshift({seed: key, center: {...center}, radius, mouths})
    if (mouthWalks.length > MOUTH_WALKS_KEPT) mouthWalks.length = MOUTH_WALKS_KEPT
    return mouths
}

// A pair within budget has one side within half of it, so each end is searched to half the radius.
export function wormholeTrips(
    seed: Checksum256Type,
    origin: Coord,
    dest: Coord,
    perLegReach: number,
    maxLegs: number
): WormholeTrip[] {
    if (!(perLegReach > 0) || maxLegs < 0) return []
    const budget = maxLegs * perLegReach
    if (dist(origin, dest) + budget < WH.MIN_REACH) return []

    const seen = new Set<string>()
    const trips: WormholeTrip[] = []
    const consider = (entrance: Coord, exit: Coord): void => {
        const key = `${entrance.x},${entrance.y}>${exit.x},${exit.y}`
        if (seen.has(key)) return
        seen.add(key)
        const before = dist(origin, entrance)
        const after = dist(exit, dest)
        const legs = legsOver(before, perLegReach) + legsOver(after, perLegReach)
        if (legs > maxLegs) return
        trips.push({
            entrance,
            exit,
            seconds: calc_transit_duration(entrance.x, entrance.y, exit.x, exit.y).toNumber(),
            legs,
            distance: before + after,
        })
    }
    for (const {mouth, partner} of mouthsNear(seed, dest, budget / 2)) consider(partner, mouth)
    for (const {mouth, partner} of mouthsNear(seed, origin, budget / 2)) consider(mouth, partner)
    return trips.sort((a, b) => a.distance - b.distance || a.legs - b.legs)
}

function pathSeconds(
    from: Coord,
    waypoints: readonly Coord[],
    legCost: RouteLegCost,
    endsAtDestination: boolean
): number {
    let total = 0
    let prev = from
    for (let i = 0; i < waypoints.length; i++) {
        const to = waypoints[i]
        const cost = legCost({
            from: prev,
            to,
            distance: dist(prev, to),
            isDestination: endsAtDestination && i === waypoints.length - 1,
        })
        if (cost === null || !Number.isFinite(cost)) return Number.POSITIVE_INFINITY
        total += cost
        prev = to
    }
    return total
}

function pathDistance(from: Coord, waypoints: readonly Coord[]): number {
    let total = 0
    let prev = from
    for (const to of waypoints) {
        total += dist(prev, to)
        prev = to
    }
    return total
}

export interface WormholeChain {
    jumps: {entrance: Coord; exit: Coord; seconds: number}[]
    legs: number
    distance: number
}

// Two jumps: a mouth near the origin, a mouth near the destination's partner, the walk between their far ends within radius.
export function twoJumpChains(
    seed: Checksum256Type,
    origin: Coord,
    dest: Coord,
    perLegReach: number,
    radius: number,
    maxLegs: number
): WormholeChain[] {
    if (!(perLegReach > 0) || !(radius > 0)) return []
    const forward = mouthsNear(seed, origin, radius)
    const backward = mouthsNear(seed, dest, radius)
    const chains: WormholeChain[] = []
    for (const first of forward) {
        const beforeLegs = legsOver(dist(origin, first.mouth), perLegReach)
        for (const second of backward) {
            if (sameCoord(first.mouth, second.partner) || sameCoord(first.partner, second.partner))
                continue
            const middle = dist(first.partner, second.partner)
            if (middle > radius) continue
            const legs =
                beforeLegs +
                legsOver(middle, perLegReach) +
                legsOver(dist(second.mouth, dest), perLegReach)
            if (legs > maxLegs) continue
            chains.push({
                jumps: [
                    {
                        entrance: first.mouth,
                        exit: first.partner,
                        seconds: transitSeconds(first.mouth, first.partner),
                    },
                    {
                        entrance: second.partner,
                        exit: second.mouth,
                        seconds: transitSeconds(second.partner, second.mouth),
                    },
                ],
                legs,
                distance: dist(origin, first.mouth) + middle + dist(second.mouth, dest),
            })
        }
    }
    return chains.sort((a, b) => a.distance - b.distance || a.legs - b.legs)
}

const transitSeconds = (entrance: Coord, exit: Coord): number =>
    calc_transit_duration(entrance.x, entrance.y, exit.x, exit.y).toNumber()

export const TWO_JUMP_CANDIDATES = 3

export interface ChartedWormhole {
    a: Coord
    b: Coord
}

export interface ChartedChainParams {
    seed: Checksum256Type
    origin: Coord
    dest: Coord
    charted: readonly ChartedWormhole[]
    radius: number
    heuristicCost?: RouteHeuristicCost
}

interface ChartNode {
    coord: Coord
    jumps: number[]
    opener: boolean
    closer: boolean
}

// Dijkstra over the start, the destination, every charted mouth, and uncharted mouths within radius of either end.
export function chartedWormholeChain(params: ChartedChainParams): WormholeChain['jumps'] | null {
    const {seed, origin, dest, radius, heuristicCost} = params
    const charted = params.charted.filter((w) =>
        isValidWormholePair(seed, w.a.x, w.a.y, w.b.x, w.b.y)
    )
    if (charted.length === 0) return null

    const nodes: ChartNode[] = []
    const index = new Map<string, number>()
    const node = (coord: Coord): number => {
        const key = `${coord.x},${coord.y}`
        let i = index.get(key)
        if (i === undefined) {
            i = nodes.length
            index.set(key, i)
            nodes.push({coord, jumps: [], opener: false, closer: false})
        }
        return i
    }
    const link = (from: number, to: number): void => {
        if (from !== to && !nodes[from].jumps.includes(to)) nodes[from].jumps.push(to)
    }
    const ORIGIN = node(origin)
    const DEST = node(dest)
    const targets = new Set<number>([DEST])
    for (const {a, b} of charted) {
        const ia = node(a)
        const ib = node(b)
        link(ia, ib)
        link(ib, ia)
        targets.add(ia)
        targets.add(ib)
    }
    if (radius > 0) {
        for (const {mouth, partner} of mouthsNear(seed, origin, radius)) {
            const i = node(mouth)
            nodes[i].opener = true
            link(i, node(partner))
        }
        for (const {mouth, partner} of mouthsNear(seed, dest, radius)) {
            const far = node(partner)
            const near = node(mouth)
            nodes[near].closer = true
            link(far, near)
            targets.add(far)
        }
    }

    const flight = (from: Coord, to: Coord): number => heuristicCost?.(from, to) ?? dist(from, to)
    const jumpCost = (from: Coord, to: Coord): number =>
        heuristicCost ? transitSeconds(from, to) : 0
    const best = new Array<number>(nodes.length).fill(Number.POSITIVE_INFINITY)
    const via = new Array<number>(nodes.length).fill(-1)
    const jumped = new Array<boolean>(nodes.length).fill(false)
    const done = new Array<boolean>(nodes.length).fill(false)
    best[ORIGIN] = 0
    const relax = (u: number, v: number, cost: number, isJump: boolean): void => {
        if (done[v] || best[u] + cost >= best[v]) return
        best[v] = best[u] + cost
        via[v] = u
        jumped[v] = isJump
    }
    for (;;) {
        let u = -1
        for (let i = 0; i < nodes.length; i++) {
            if (!done[i] && Number.isFinite(best[i]) && (u < 0 || best[i] < best[u])) u = i
        }
        if (u < 0 || u === DEST) break
        done[u] = true
        const here = nodes[u]
        for (const v of here.jumps) relax(u, v, jumpCost(here.coord, nodes[v].coord), true)
        if (here.closer && !targets.has(u)) {
            relax(u, DEST, flight(here.coord, dest), false)
            continue
        }
        for (const v of targets) relax(u, v, flight(here.coord, nodes[v].coord), false)
        if (u === ORIGIN) {
            for (let v = 0; v < nodes.length; v++) {
                if (nodes[v].opener) relax(u, v, flight(origin, nodes[v].coord), false)
            }
        }
    }
    if (!Number.isFinite(best[DEST])) return null

    const jumps: WormholeChain['jumps'] = []
    for (let v = DEST; via[v] >= 0; v = via[v]) {
        if (!jumped[v]) continue
        const entrance = nodes[via[v]].coord
        const exit = nodes[v].coord
        jumps.unshift({entrance, exit, seconds: transitSeconds(entrance, exit)})
    }
    return jumps
}

export interface PlanWormholeRouteParams {
    seed: Checksum256Type
    origin: Coord
    dest: Coord
    perLegReach: number
    graph: SystemGraph
    maxLegs: number
    horizonLegs?: number
    maxJumps?: number
    nodeBudget?: number
    legCost: RouteLegCost
    heuristicCost?: RouteHeuristicCost
    charted?: readonly ChartedWormhole[]
}

function planSegment(
    params: PlanWormholeRouteParams,
    from: Coord,
    to: Coord,
    maxLegs: number,
    legCost: RouteLegCost
): RouteResult {
    const {perLegReach, graph, nodeBudget, heuristicCost} = params
    const horizonLegs = params.horizonLegs ?? params.maxLegs
    return planRouteInPieces({
        origin: from,
        dest: to,
        perLegReach,
        graph,
        maxLegs,
        pieceDistance: (horizonLegs * perLegReach) / 4,
        nodeBudget,
        legCost,
        heuristicCost,
    })
}

function planChain(
    params: PlanWormholeRouteParams,
    jumps: WormholeChain['jumps']
): WormholeRoutePlan | null {
    const {origin, dest, maxLegs, legCost} = params
    // The ship arrives at each entrance mid-trip, so that leg pays its recharge like any other stop.
    const enRoute: RouteLegCost = (leg) => legCost({...leg, isDestination: false})
    const waypoints: Coord[] = []
    const routeJumps: RouteJump[] = []
    let from = origin
    let seconds = 0
    let totalDistance = 0
    const stops = [...jumps.map((j) => ({to: j.entrance, jump: j})), {to: dest, jump: null}]
    for (const {to, jump} of stops) {
        const cost = jump ? enRoute : legCost
        if (!sameCoord(from, to)) {
            const plan = planSegment(params, from, to, maxLegs - waypoints.length, cost)
            if (!plan.ok) return null
            waypoints.push(...plan.waypoints)
            seconds += pathSeconds(from, plan.waypoints, cost, !jump)
            totalDistance += pathDistance(from, plan.waypoints)
        }
        if (!jump) break
        routeJumps.push({
            entrance: jump.entrance,
            exit: jump.exit,
            seconds: jump.seconds,
            legsBefore: waypoints.length,
        })
        seconds += jump.seconds
        from = jump.exit
    }
    return {ok: true, waypoints, legs: waypoints.length, totalDistance, seconds, jumps: routeJumps}
}

function estimateSeconds(params: PlanWormholeRouteParams, jumps: WormholeChain['jumps']): number {
    const walk = (from: Coord, to: Coord): number =>
        params.heuristicCost?.(from, to) ?? dist(from, to)
    let from = params.origin
    let total = 0
    for (const jump of jumps) {
        total += walk(from, jump.entrance) + (params.heuristicCost ? jump.seconds : 0)
        from = jump.exit
    }
    return total + walk(from, params.dest)
}

// Plain, one-jump and the nearest two-jump candidates are planned in order of estimated time; the first that routes wins.
export function planWormholeRoute(params: PlanWormholeRouteParams): WormholeRouteResult {
    const {seed, origin, dest, perLegReach, graph, maxLegs, legCost} = params
    const maxJumps = params.maxJumps ?? 2
    if (!graph.hasSystem(dest)) return {ok: false, reason: 'empty-destination'}

    const horizonRadius = (params.horizonLegs ?? maxLegs) * perLegReach
    if (maxJumps >= 2 && perLegReach > 0) {
        const widest = Math.max(horizonRadius, (maxLegs * perLegReach) / 2)
        mouthsNear(seed, origin, widest)
        mouthsNear(seed, dest, widest)
    }

    const candidates: WormholeChain['jumps'][] = []
    if (legsOver(dist(origin, dest), perLegReach) <= maxLegs) candidates.push([])
    if (maxJumps >= 1) {
        for (const trip of wormholeTrips(seed, origin, dest, perLegReach, maxLegs)) {
            candidates.push([{entrance: trip.entrance, exit: trip.exit, seconds: trip.seconds}])
        }
    }
    if (maxJumps >= 2) {
        const chains = twoJumpChains(seed, origin, dest, perLegReach, horizonRadius, maxLegs)
        for (const chain of chains.slice(0, TWO_JUMP_CANDIDATES)) candidates.push(chain.jumps)
    }
    if (maxJumps >= 1 && params.charted?.length) {
        const chain = chartedWormholeChain({
            seed,
            origin,
            dest,
            charted: params.charted,
            radius: horizonRadius,
            heuristicCost: params.heuristicCost,
        })
        if (chain && chain.length > 0) candidates.push(chain)
    }
    const ranked = candidates
        .map((jumps) => ({jumps, estimate: estimateSeconds(params, jumps)}))
        .sort((a, b) => a.estimate - b.estimate || a.jumps.length - b.jumps.length)

    let failure: WormholeRouteResult = {ok: false, reason: 'max-legs'}
    for (const {jumps} of ranked) {
        if (jumps.length > 0) {
            const jumped = planChain(params, jumps)
            if (jumped) return jumped
            continue
        }
        const result = planSegment(params, origin, dest, maxLegs, legCost)
        if (!result.ok) {
            failure = result
            continue
        }
        const seconds = pathSeconds(origin, result.waypoints, legCost, true)
        return {...result, seconds, jumps: []}
    }
    return failure
}

export interface TripEstimate {
    legs: number
    seconds: number
    jump?: RouteJump
}

function straightWaypoints(from: Coord, to: Coord, legs: number): Coord[] {
    const out: Coord[] = []
    for (let i = 1; i <= legs; i++) {
        out.push({
            x: from.x + ((to.x - from.x) * i) / legs,
            y: from.y + ((to.y - from.y) * i) / legs,
        })
    }
    return out
}

function carriedMovers(
    movers: readonly RouteMoverInput[],
    sim: RouteSim,
    elapsed: number
): RouteMoverInput[] {
    return movers.map((m) => {
        let energy = m.energy
        const key = String(m.ref.entityId)
        for (const leg of sim.legs) {
            if (leg.rechargeBefore && m.generator) energy = m.generator.capacity
            energy = Math.max(0, energy - (leg.energyCostByMover[key] ?? 0))
        }
        return {
            ...m,
            energy,
            priorMobilityEnd: 0,
            narrowBarrierEnd: 0,
            allLanesEnd: Math.max(0, (m.allLanesEnd ?? 0) - elapsed),
            cargoEffects: m.cargoEffects?.map((e) => ({...e, atSeconds: e.atSeconds - elapsed})),
        }
    })
}

export interface JumpSim {
    legsBefore: number
    startsAt: number
    seconds: number
}

export interface JumpRouteSim {
    legs: RouteSim['legs']
    jumps: JumpSim[]
    totalSeconds: number
    reachable: boolean
}

export function simulateJumpRoute(
    movers: readonly RouteMoverInput[],
    waypoints: readonly Coord[],
    jumps: readonly RouteJump[],
    origin: Coord,
    recharge: boolean
): JumpRouteSim {
    const legs: RouteSim['legs'] = []
    const sims: JumpSim[] = []
    let current: readonly RouteMoverInput[] = movers
    let from = origin
    let legsDone = 0
    let at = 0
    let reachable = true
    for (const jump of jumps) {
        const before = simulateRoute(
            [...current],
            waypoints.slice(legsDone, jump.legsBefore),
            from,
            recharge
        )
        const barrier = current.reduce(
            (mx, m) => Math.max(mx, m.priorMobilityEnd, m.narrowBarrierEnd),
            0
        )
        const wait = jump.legsBefore > legsDone ? before.totalSeconds : barrier
        sims.push({legsBefore: jump.legsBefore, startsAt: at + wait, seconds: jump.seconds})
        legs.push(...before.legs)
        reachable &&= before.reachable
        current = carriedMovers(current, before, wait + jump.seconds)
        at += wait + jump.seconds
        from = jump.exit
        legsDone = jump.legsBefore
    }
    const after = simulateRoute([...current], waypoints.slice(legsDone), from, recharge)
    legs.push(...after.legs)
    return {
        legs,
        jumps: sims,
        totalSeconds: at + after.totalSeconds,
        reachable: reachable && after.reachable,
    }
}

export interface EstimateTripParams {
    seed: Checksum256Type | null
    origin: Coord
    dest: Coord
    perLegReach: number
    movers: readonly RouteMoverInput[]
    maxLegs: number
}

// Straight-line legs on each side; the faster of the direct line and the best one-jump trip within maxLegs.
export function estimateTrip(params: EstimateTripParams): TripEstimate {
    const {seed, origin, dest, perLegReach, movers, maxLegs} = params
    const legs = legsOver(dist(origin, dest), perLegReach)
    if (legs === 0) return {legs: 0, seconds: 0}

    let jumped: TripEstimate | null = null
    const [trip] = seed ? wormholeTrips(seed, origin, dest, perLegReach, maxLegs) : []
    if (trip) {
        const legsBefore = legsOver(dist(origin, trip.entrance), perLegReach)
        const jump = {entrance: trip.entrance, exit: trip.exit, seconds: trip.seconds, legsBefore}
        const sim = simulateJumpRoute(
            movers,
            [
                ...straightWaypoints(origin, trip.entrance, legsBefore),
                ...straightWaypoints(trip.exit, dest, trip.legs - legsBefore),
            ],
            [jump],
            origin,
            true
        )
        jumped = {legs: trip.legs, seconds: sim.totalSeconds, jump}
        if (contractRouteHeuristic(movers)(origin, dest) >= jumped.seconds) return jumped
    }

    const seconds = simulateRoute(
        [...movers],
        straightWaypoints(origin, dest, legs),
        origin,
        true
    ).totalSeconds
    return jumped && jumped.seconds < seconds ? jumped : {legs, seconds}
}
