import {describe, expect, test} from 'bun:test'
import {Name, UInt8, UInt16, UInt32, UInt64} from '@wharfkit/antelope'
import {Chains} from '@wharfkit/common'
import {Shipload} from '../src'
import {ServerContract} from '../src/contracts'
import {HoldKind, TaskType} from '../src/types'
import {
    composeDepositResolve,
    composeIdleResolve,
    landedDeposits,
} from '../src/scheduling/idle-resolve'

const sl = new Shipload(Chains.Jungle4)

const NOW = new Date('2026-06-16T12:00:00.000Z')
const PAST = new Date('2026-06-16T11:00:00.000Z')

function task(type: TaskType, duration: number) {
    return {
        type,
        duration,
        cancelable: 2,
        coordinates: null,
        cargo: [],
        couplings: [],
        entitygroup: null,
        energy_cost: null,
    }
}

// A single mobility lane started in the past; one task of `duration` seconds.
function lane(durationSec: number, started: Date) {
    return ServerContract.Types.lane.from({
        lane_key: UInt8.from(0),
        schedule: {
            started: started.toISOString().slice(0, -1),
            tasks: [task(TaskType.LOAD, durationSec)],
        },
    })
}

function holdOn(counterpartId: number, kind: HoldKind = HoldKind.PULL) {
    return ServerContract.Types.hold.from({
        id: UInt64.from(1),
        kind: UInt8.from(kind),
        counterpart: ServerContract.Types.entity_ref.from({
            entity_type: Name.from('warehouse'),
            entity_id: UInt64.from(counterpartId),
        }),
        until: NOW.toISOString().slice(0, -1),
        incoming_mass: UInt32.from(0),
    })
}

function entity(
    id: number,
    opts: {
        lanes?: ServerContract.Types.lane[]
        holds?: ServerContract.Types.hold[]
        owner?: string
    } = {}
): ServerContract.Types.entity_info {
    return ServerContract.Types.entity_info.from({
        projected_at: 0,
        id: UInt64.from(id),
        owner: Name.from(opts.owner ?? 'alice'),
        type: Name.from('warehouse'),
        entity_name: '',
        coordinates: ServerContract.Types.coordinates.from({x: 0, y: 0}),
        cargomass: UInt32.from(0),
        cargo: [],
        modules: [],
        item_id: UInt16.from(0),
        lanes: opts.lanes ?? [],
        gatherer_lanes: [],
        crafter_lanes: [],
        builder_lanes: [],
        loader_lanes: [],
        holds: opts.holds ?? [],
    })
}

const ACTION = sl.actions.warp(99, {x: 1, y: 2})

// A Depot bay of 60s shuttles, started in the past, delivering to each receiver in turn.
function bayLane(receivers: number[]) {
    const coupling = (id: number, kind: HoldKind) => ({
        counterpart: {entity_type: 'warehouse', entity_id: id},
        hold: 1,
        kind,
    })
    return ServerContract.Types.lane.from({
        lane_key: UInt8.from(1),
        schedule: {
            started: PAST.toISOString().slice(0, -1),
            tasks: receivers.map((id) => ({
                ...task(TaskType.SHUTTLE, 60),
                couplings: [coupling(90, HoldKind.PULL), coupling(id, HoldKind.PUSH)],
            })),
        },
    })
}

function resolvedIds(actions: ReturnType<typeof composeIdleResolve>): string[] {
    return actions
        .filter((a) => String(a.name) === 'resolve')
        .map((a) => String(a.decodeData(ServerContract.abi).id))
}

describe('composeIdleResolve', () => {
    test('own completed-but-unresolved lane task resolves the blocker itself', () => {
        // started 1h ago, 60s task → long done by NOW.
        const blocker = entity(5, {lanes: [lane(60, PAST)]})
        const result = composeIdleResolve(blocker, ACTION, sl.actions, NOW)

        expect(result.length).toBe(2)
        expect(String(result[0].account)).toBe('eon.shipload')
        expect(String(result[0].name)).toBe('resolve')
        expect(resolvedIds(result)).toEqual(['5'])
        expect(result[result.length - 1]).toBe(ACTION)
    })

    test('giver of a pull resolves the COUNTERPART, not the blocker', () => {
        const blocker = entity(5, {holds: [holdOn(7)]})
        const counterpart = entity(7, {lanes: [lane(60, PAST)]})
        const lookup = (cid: UInt64) => (cid.equals(UInt64.from(7)) ? counterpart : undefined)
        const result = composeIdleResolve(blocker, ACTION, sl.actions, NOW, lookup)

        expect(resolvedIds(result)).toEqual(['7'])
        expect(resolvedIds(result)).not.toContain('5')
        expect(result[result.length - 1]).toBe(ACTION)
    })

    test('own resolvable task plus a hold on a different counterpart emits both, deduped, action last', () => {
        const blocker = entity(5, {lanes: [lane(60, PAST)], holds: [holdOn(7)]})
        const counterpart = entity(7, {lanes: [lane(60, PAST)]})
        const lookup = (cid: UInt64) => (cid.equals(UInt64.from(7)) ? counterpart : undefined)
        const result = composeIdleResolve(blocker, ACTION, sl.actions, NOW, lookup)

        expect(result.length).toBe(3)
        expect(resolvedIds(result).sort()).toEqual(['5', '7'])
        expect(result[result.length - 1]).toBe(ACTION)
    })

    test('lookupCounterpart gates: an in-flight counterpart is not resolved', () => {
        const blocker = entity(5, {holds: [holdOn(7)]})
        // counterpart 7 task started 1h ago but lasts 2h → still running.
        const counterpart = entity(7, {lanes: [lane(7200, PAST)]})
        const lookup = (cid: UInt64) => (cid.equals(UInt64.from(7)) ? counterpart : undefined)

        const result = composeIdleResolve(blocker, ACTION, sl.actions, NOW, lookup)

        expect(resolvedIds(result)).toEqual([])
        expect(result.length).toBe(1)
        expect(result[0]).toBe(ACTION)
    })

    test('lookupCounterpart gates: a done counterpart is resolved', () => {
        const blocker = entity(5, {holds: [holdOn(7)]})
        const counterpart = entity(7, {lanes: [lane(60, PAST)]})
        const lookup = (cid: UInt64) => (cid.equals(UInt64.from(7)) ? counterpart : undefined)

        const result = composeIdleResolve(blocker, ACTION, sl.actions, NOW, lookup)

        expect(resolvedIds(result)).toEqual(['7'])
    })

    test('without lookupCounterpart, a hold counterpart is not resolved (it may be in-flight)', () => {
        const blocker = entity(5, {holds: [holdOn(7)]})
        const result = composeIdleResolve(blocker, ACTION, sl.actions, NOW)

        expect(resolvedIds(result)).toEqual([])
        expect(result.length).toBe(1)
        expect(result[0]).toBe(ACTION)
    })

    test('dedup: blocker self-resolvable AND a hold whose counterpart IS the blocker → single resolve', () => {
        const blocker = entity(5, {lanes: [lane(60, PAST)], holds: [holdOn(5)]})
        const lookup = (cid: UInt64) => (cid.equals(UInt64.from(5)) ? blocker : undefined)
        const result = composeIdleResolve(blocker, ACTION, sl.actions, NOW, lookup)

        expect(resolvedIds(result)).toEqual(['5'])
        expect(result.length).toBe(2)
    })

    test('a Depot counterpart resolves once per 16 tasks ahead of the blocker', () => {
        const blocker = entity(5, {holds: [holdOn(7)]})
        const receivers = [...Array.from({length: 19}, (_, i) => 100 + i), 5]
        const depot = entity(7, {lanes: [bayLane(receivers)], owner: 'eon.shipload'})
        const lookup = (cid: UInt64) => (cid.equals(UInt64.from(7)) ? depot : undefined)

        expect(resolvedIds(composeIdleResolve(blocker, ACTION, sl.actions, NOW, lookup))).toEqual([
            '7',
            '7',
        ])
    })

    test('a player-owned counterpart resolves once, since its resolve settles everything', () => {
        const blocker = entity(5, {holds: [holdOn(7)]})
        const receivers = [...Array.from({length: 19}, (_, i) => 100 + i), 5]
        const counterpart = entity(7, {lanes: [bayLane(receivers)]})
        const lookup = (cid: UInt64) => (cid.equals(UInt64.from(7)) ? counterpart : undefined)

        expect(resolvedIds(composeIdleResolve(blocker, ACTION, sl.actions, NOW, lookup))).toEqual([
            '7',
        ])
    })
})

const DEPOT = 3
const ORE = {item_id: 401, stats: 7, modules: [], quantity: 6000}

function depositLane(durationSec: number, opts: {subject?: number; counterpart?: number} = {}) {
    return ServerContract.Types.lane.from({
        lane_key: UInt8.from(1),
        schedule: {
            started: PAST.toISOString().slice(0, -1),
            tasks: [
                {
                    ...task(TaskType.CIVIC_DEPOSIT, durationSec),
                    cargo: [ORE],
                    subject:
                        opts.subject === undefined
                            ? null
                            : {entity_type: 'depot', entity_id: opts.subject},
                    couplings:
                        opts.counterpart === undefined
                            ? []
                            : [
                                  {
                                      counterpart: {
                                          entity_type: 'ship',
                                          entity_id: opts.counterpart,
                                      },
                                      hold: 1,
                                      kind: HoldKind.PULL,
                                  },
                              ],
                },
            ],
        },
    })
}

describe('landedDeposits', () => {
    test("a deposit landed on the sender's own lane resolves the sender", () => {
        const depot = entity(DEPOT, {owner: 'eon.shipload'})
        const ship = entity(6, {lanes: [depositLane(60, {subject: DEPOT})]})

        const landed = landedDeposits(depot, [ship], NOW)

        expect(landed.map((d) => String(d.resolveId))).toEqual(['6'])
        expect(Number(landed[0].cargo[0].quantity)).toBe(6000)
    })

    test("a deposit landed on the Depot's bay resolves the Depot", () => {
        const depot = entity(DEPOT, {
            owner: 'eon.shipload',
            lanes: [depositLane(60, {subject: DEPOT, counterpart: 6})],
        })
        const ship = entity(6)

        expect(landedDeposits(depot, [ship], NOW).map((d) => String(d.resolveId))).toEqual(['3'])
    })

    test('a deposit still in flight, into another site, or from another sender is not landed', () => {
        const depot = entity(DEPOT, {
            owner: 'eon.shipload',
            lanes: [depositLane(60, {subject: DEPOT, counterpart: 49})],
        })
        const inFlight = entity(6, {lanes: [depositLane(7200, {subject: DEPOT})]})
        const elsewhere = entity(7, {lanes: [depositLane(60, {subject: 99})]})

        expect(landedDeposits(depot, [inFlight, elsewhere], NOW)).toEqual([])
    })

    test("a deposit carried by another entity's bay resolves that carrier", () => {
        const workshop = entity(1, {owner: 'eon.shipload'})
        const carrier = entity(DEPOT, {
            owner: 'eon.shipload',
            lanes: [depositLane(60, {subject: 1, counterpart: 6})],
        })
        const ship = entity(6)

        expect(
            landedDeposits(workshop, [ship], NOW, [carrier]).map((d) => String(d.resolveId))
        ).toEqual(['3'])
    })
})

describe('composeDepositResolve', () => {
    test('resolves each landed sender once, ahead of the action', () => {
        const depot = entity(DEPOT, {
            owner: 'eon.shipload',
            lanes: [depositLane(60, {subject: DEPOT, counterpart: 6})],
        })
        const ship6 = entity(6, {lanes: [depositLane(60, {subject: DEPOT})]})
        const ship49 = entity(49, {lanes: [depositLane(60, {subject: DEPOT})]})

        const result = composeDepositResolve(depot, [ship6, ship49], ACTION, sl.actions, NOW)

        expect(resolvedIds(result)).toEqual(['3', '6', '49'])
        expect(result[result.length - 1]).toBe(ACTION)
    })

    test('nothing landed leaves the action alone', () => {
        const depot = entity(DEPOT, {owner: 'eon.shipload'})
        const ship = entity(6, {lanes: [depositLane(7200, {subject: DEPOT})]})

        expect(composeDepositResolve(depot, [ship], ACTION, sl.actions, NOW)).toEqual([ACTION])
    })
})
