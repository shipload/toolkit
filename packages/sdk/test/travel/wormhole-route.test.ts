import {describe, expect, test} from 'bun:test'
import {Checksum256} from '@wharfkit/antelope'
import {
    sdkSystemGraph,
    type Coord,
    type RouteLegCost,
    type SystemGraph,
} from '../../src/travel/route-planner'
import {
    type ChartedWormhole,
    chartedWormholeChain,
    estimateTrip,
    planWormholeRoute,
    simulateJumpRoute,
    TWO_JUMP_CANDIDATES,
    twoJumpChains,
    wormholeTrips,
} from '../../src/travel/wormhole-route'
import {isValidWormholePair} from '../../src/derivation/wormhole'
import type {RouteMoverInput} from '../../src/travel/route-simulator'
import * as scan from '../../src/scan'

const LIVE_SEED = Checksum256.from(
    'cfb2190a3cd3895eced93eebd1383ab76ebcd4b61a064f8c456fb9c79fde7384'
)
const HOME: Coord = {x: 0, y: 0}
const ENTRANCE: Coord = {x: -167, y: -349}
const EXIT: Coord = {x: -552854, y: -984036}
const FAR_ROW: Coord = {x: -552851, y: -983951}
const REACH = 6.2
const RECHARGE = 1000

const legCost: RouteLegCost = ({distance, isDestination}) =>
    distance + (isDestination ? 0 : RECHARGE)

const ship: RouteMoverInput = {
    ref: {entityType: 'ship', entityId: 1},
    hasMovement: true,
    engines: {thrust: 800, drain: 1000},
    generator: {capacity: 6200, recharge: 50},
    mass: 5000,
    energy: 6200,
    priorMobilityEnd: 0,
    narrowBarrierEnd: 0,
}

describe('wormholeTrips', () => {
    test('finds the home mouth whose far end lies beside the far row', () => {
        const [trip] = wormholeTrips(LIVE_SEED, HOME, FAR_ROW, REACH, 128)
        expect(trip.entrance).toEqual(ENTRANCE)
        expect(trip.exit).toEqual(EXIT)
        expect(trip.legs).toBe(77)
        expect(isValidWormholePair(LIVE_SEED, ENTRANCE.x, ENTRANCE.y, EXIT.x, EXIT.y)).toBe(true)
    })

    test('rejects a pair whose legs exceed the cap', () => {
        expect(wormholeTrips(LIVE_SEED, HOME, FAR_ROW, REACH, 76)).toEqual([])
        expect(wormholeTrips(LIVE_SEED, HOME, FAR_ROW, REACH, 77)).toHaveLength(1)
    })

    test('a target under 50,000 ly has no trip', () => {
        expect(wormholeTrips(LIVE_SEED, HOME, {x: 30000, y: 30000}, REACH, 64)).toEqual([])
    })
})

describe('planWormholeRoute', () => {
    const graph = sdkSystemGraph(LIVE_SEED, scan)

    test('a target near the far mouth of a home mouth routes through the jump', () => {
        const result = planWormholeRoute({
            seed: LIVE_SEED,
            origin: HOME,
            dest: FAR_ROW,
            perLegReach: REACH,
            graph,
            maxLegs: 128,
            legCost,
        })
        expect(result.ok).toBe(true)
        if (!result.ok) return
        expect(result.jumps[0]?.entrance).toEqual(ENTRANCE)
        expect(result.jumps[0]?.exit).toEqual(EXIT)
        expect(result.legs).toBeGreaterThanOrEqual(77)
        expect(result.legs).toBe(110)
        expect(result.waypoints[result.jumps[0].legsBefore - 1]).toEqual(ENTRANCE)
        expect(result.waypoints.at(-1)).toEqual(FAR_ROW)
    })

    test('energy carries across the jump: the leg into the entrance pays its recharge', () => {
        const result = planWormholeRoute({
            seed: LIVE_SEED,
            origin: HOME,
            dest: FAR_ROW,
            perLegReach: REACH,
            graph,
            maxLegs: 128,
            legCost,
        })
        if (!result.ok || result.jumps.length !== 1) throw new Error('expected a jump route')
        expect(result.seconds).toBeCloseTo(
            result.totalDistance + RECHARGE * (result.legs - 1) + result.jumps[0].seconds,
            6
        )
    })

    test('a 5 ly ship widens the search to reach the entrance', () => {
        const result = planWormholeRoute({
            seed: LIVE_SEED,
            origin: HOME,
            dest: FAR_ROW,
            perLegReach: 5,
            graph,
            maxLegs: 160,
            horizonLegs: 451,
            legCost,
        })
        expect(result.ok).toBe(true)
        if (!result.ok) return
        expect(result.jumps[0]?.exit).toEqual(EXIT)
        expect(result.jumps[0]?.legsBefore).toBe(120)
        expect(result.legs).toBe(145)
    })

    test('under the cap the far row has no route', () => {
        const result = planWormholeRoute({
            seed: LIVE_SEED,
            origin: HOME,
            dest: FAR_ROW,
            perLegReach: REACH,
            graph,
            maxLegs: 64,
            legCost,
        })
        expect(result).toEqual({ok: false, reason: 'max-legs'})
    })

    test('the node budget reaches the plain search and both sides of a jump', () => {
        const args = {seed: LIVE_SEED, origin: HOME, perLegReach: REACH, graph, legCost}
        expect(planWormholeRoute({...args, dest: ENTRANCE, maxLegs: 128, nodeBudget: 1}).ok).toBe(
            false
        )
        expect(planWormholeRoute({...args, dest: FAR_ROW, maxLegs: 128, nodeBudget: 1}).ok).toBe(
            false
        )
    })

    test('a target under 50,000 ly never jumps', () => {
        const result = planWormholeRoute({
            seed: LIVE_SEED,
            origin: HOME,
            dest: ENTRANCE,
            perLegReach: REACH,
            graph,
            maxLegs: 128,
            legCost,
        })
        expect(result.ok).toBe(true)
        if (!result.ok) return
        expect(result.jumps).toEqual([])
    })
})

describe('routes past one horizon and through two jumps', () => {
    const graph = sdkSystemGraph(LIVE_SEED, scan)
    const hops = (from: Coord, waypoints: readonly Coord[]): number[] =>
        waypoints.map((to, i) => {
            const prev = i === 0 ? from : waypoints[i - 1]
            return Math.hypot(to.x - prev.x, to.y - prev.y)
        })

    test('a plain trip past one horizon routes in pieces', () => {
        const result = planWormholeRoute({
            seed: LIVE_SEED,
            origin: HOME,
            dest: ENTRANCE,
            perLegReach: REACH,
            graph,
            maxLegs: 600,
            horizonLegs: 40,
            legCost,
        })
        if (!result.ok) throw new Error(`expected a route, got ${result.reason}`)
        expect(result.jumps).toEqual([])
        expect(result.legs).toBeGreaterThan(40)
        expect(result.waypoints.at(-1)).toEqual(ENTRANCE)
        expect(Math.max(...hops(HOME, result.waypoints))).toBeLessThanOrEqual(REACH)
    })

    const STRANDED: Coord = {x: 691639, y: -803571}
    const HUB: Coord = {x: 332, y: 2}
    const FAST = 43.21

    test('a ship two jumps from its hub routes home through both', () => {
        const result = planWormholeRoute({
            seed: LIVE_SEED,
            origin: STRANDED,
            dest: HUB,
            perLegReach: FAST,
            graph,
            maxLegs: 400,
            horizonLegs: 79,
            legCost,
        })
        if (!result.ok) throw new Error(`expected a route, got ${result.reason}`)
        expect(result.jumps.map((j) => [j.entrance, j.exit])).toEqual([
            [
                {x: 691619, y: -803629},
                {x: 1144725, y: -969410},
            ],
            [
                {x: 1144843, y: -969055},
                {x: 349, y: -118},
            ],
        ])
        expect(result.legs).toBe(14)
        expect(result.waypoints[result.jumps[0].legsBefore - 1]).toEqual(result.jumps[0].entrance)
        expect(result.waypoints[result.jumps[1].legsBefore - 1]).toEqual(result.jumps[1].entrance)
        expect(result.waypoints.at(-1)).toEqual(HUB)
        const sim = simulateJumpRoute([ship], result.waypoints, result.jumps, STRANDED, true)
        expect(sim.jumps.map((j) => j.legsBefore)).toEqual(result.jumps.map((j) => j.legsBefore))
        expect(sim.jumps[1].startsAt).toBeGreaterThan(sim.jumps[0].startsAt + sim.jumps[0].seconds)
    })

    test('a hub nothing can reach is unreachable after three two-jump candidates', () => {
        const near = (c: Coord): boolean => Math.hypot(c.x - HUB.x, c.y - HUB.y) < 400
        const asked: string[] = []
        const walled: SystemGraph = {
            hasSystem: (c) => {
                asked.push(`${c.x},${c.y}`)
                return graph.hasSystem(c)
            },
            nearby: (c, r) => graph.nearby(c, r).filter((n) => !near(n.coord)),
        }
        const params = {
            seed: LIVE_SEED,
            origin: STRANDED,
            dest: HUB,
            perLegReach: FAST,
            graph: walled,
            maxLegs: 400,
            horizonLegs: 200,
            nodeBudget: 300,
            legCost,
        }
        const chains = twoJumpChains(LIVE_SEED, STRANDED, HUB, FAST, 200 * FAST, 400)
        expect(chains.length).toBeGreaterThan(TWO_JUMP_CANDIDATES)
        expect(planWormholeRoute(params).ok).toBe(false)

        const tried = new Set(
            chains
                .slice(0, TWO_JUMP_CANDIDATES)
                .flatMap((c) => c.jumps.map((j) => `${j.entrance.x},${j.entrance.y}`))
        )
        const untried = chains
            .slice(TWO_JUMP_CANDIDATES)
            .flatMap((c) => c.jumps.map((j) => `${j.entrance.x},${j.entrance.y}`))
            .filter((k) => !tried.has(k))
        expect(untried.length).toBeGreaterThan(0)
        expect(asked.filter((k) => untried.includes(k))).toEqual([])
    }, 10_000)
})

describe('routes through charted wormholes', () => {
    const graph = sdkSystemGraph(LIVE_SEED, scan)
    const FAST = 43.21
    const FIRST = {a: {x: -2935, y: -2}, b: {x: -229112, y: -733215}}
    const SECOND = {a: {x: -229315, y: -733160}, b: {x: -298592, y: -1166908}}
    const THIRD = {a: {x: -298792, y: -1167012}, b: {x: -405062, y: -871044}}
    const FAR: Coord = {x: -405121, y: -871046}
    const START: Coord = {x: -3154, y: -6}
    const params = (charted: ChartedWormhole[]) => ({
        seed: LIVE_SEED,
        origin: START,
        dest: FAR,
        perLegReach: FAST,
        graph,
        maxLegs: 400,
        horizonLegs: 79,
        legCost,
        charted,
    })
    const pairs = (result: ReturnType<typeof planWormholeRoute>) =>
        result.ok ? result.jumps.map((j) => [j.entrance, j.exit]) : result.reason

    test('a chain of three charted jumps routes through all three', () => {
        const result = planWormholeRoute(params([FIRST, SECOND, THIRD]))
        expect(pairs(result)).toEqual([
            [FIRST.a, FIRST.b],
            [SECOND.a, SECOND.b],
            [THIRD.a, THIRD.b],
        ])
        if (!result.ok) return
        for (const jump of result.jumps) {
            expect(result.waypoints[jump.legsBefore - 1]).toEqual(jump.entrance)
        }
        expect(result.waypoints.at(-1)).toEqual(FAR)
        expect(result.legs).toBe(19)
    })

    test('a charted chain opens with an uncharted jump near the start', () => {
        const result = planWormholeRoute(params([SECOND, THIRD]))
        expect(pairs(result)).toEqual([
            [FIRST.a, FIRST.b],
            [SECOND.a, SECOND.b],
            [THIRD.a, THIRD.b],
        ])
    })

    test('charted pairs are used in either direction', () => {
        const reversed = [FIRST, SECOND, THIRD].map(({a, b}) => ({a: b, b: a}))
        expect(pairs(planWormholeRoute(params(reversed)))).toEqual(
            pairs(planWormholeRoute(params([FIRST, SECOND, THIRD])))
        )
    })

    test('a pair the seed does not derive is ignored', () => {
        const forged = {a: {x: -2935, y: -2}, b: {x: -405062, y: -871044}}
        expect(
            chartedWormholeChain({
                seed: LIVE_SEED,
                origin: START,
                dest: FAR,
                charted: [forged],
                radius: 79 * FAST,
            })
        ).toBeNull()
    })

    test('an empty chart gives the built result', () => {
        const STRANDED: Coord = {x: 691639, y: -803571}
        const HUB: Coord = {x: 332, y: 2}
        const base = {
            seed: LIVE_SEED,
            origin: STRANDED,
            dest: HUB,
            perLegReach: FAST,
            graph,
            maxLegs: 400,
            horizonLegs: 79,
            legCost,
        }
        expect(planWormholeRoute({...base, charted: []})).toEqual(planWormholeRoute(base))
    })
})

describe('estimateTrip', () => {
    test('the far row estimates as one jump in 77 legs', () => {
        const estimate = estimateTrip({
            seed: LIVE_SEED,
            origin: HOME,
            dest: FAR_ROW,
            perLegReach: REACH,
            movers: [ship],
            maxLegs: 451,
        })
        expect(estimate.legs).toBe(77)
        expect(estimate.jump?.exit).toEqual(EXIT)
        expect(estimate.seconds).toBeGreaterThan(estimate.jump!.seconds)
    })

    test('a near target estimates on the straight line', () => {
        const estimate = estimateTrip({
            seed: LIVE_SEED,
            origin: HOME,
            dest: ENTRANCE,
            perLegReach: REACH,
            movers: [ship],
            maxLegs: 451,
        })
        expect(estimate.jump).toBeUndefined()
        expect(estimate.legs).toBe(Math.ceil(Math.hypot(ENTRANCE.x, ENTRANCE.y) / REACH))
    })
})

describe('simulateJumpRoute', () => {
    const jumpSeconds = 7200
    const nearEntrance: Coord = {x: ENTRANCE.x + 4, y: ENTRANCE.y}
    const pastExit: Coord = {x: EXIT.x + 3, y: EXIT.y}

    test('the legs after the jump start at the exit and the total adds the transit', () => {
        const sim = simulateJumpRoute(
            [ship],
            [ENTRANCE, pastExit],
            [{entrance: ENTRANCE, exit: EXIT, seconds: jumpSeconds, legsBefore: 1}],
            nearEntrance,
            true
        )
        expect(sim.reachable).toBe(true)
        expect(sim.legs.map((l) => l.from)).toEqual([nearEntrance, EXIT])
        expect(sim.jumps[0].startsAt).toBe(sim.legs[0].flightSeconds + sim.legs[0].rechargeSeconds)
        expect(sim.totalSeconds).toBe(
            sim.jumps[0].startsAt +
                jumpSeconds +
                sim.legs[1].rechargeSeconds +
                sim.legs[1].flightSeconds
        )
    })

    test('energy spent before the jump is still spent after it', () => {
        const sim = simulateJumpRoute(
            [ship],
            [ENTRANCE, pastExit],
            [{entrance: ENTRANCE, exit: EXIT, seconds: jumpSeconds, legsBefore: 1}],
            nearEntrance,
            true
        )
        expect(sim.legs[0].rechargeBefore).toBe(false)
        expect(sim.legs[1].rechargeBefore).toBe(true)
    })

    test('a jump from where the ship stands waits for its queued travel', () => {
        const sim = simulateJumpRoute(
            [{...ship, priorMobilityEnd: 500}],
            [pastExit],
            [{entrance: ENTRANCE, exit: EXIT, seconds: jumpSeconds, legsBefore: 0}],
            ENTRANCE,
            true
        )
        expect(sim.jumps[0].startsAt).toBe(500)
        expect(sim.legs[0].rechargeBefore).toBe(false)
        expect(sim.totalSeconds).toBe(500 + jumpSeconds + sim.legs[0].flightSeconds)
    })
})
