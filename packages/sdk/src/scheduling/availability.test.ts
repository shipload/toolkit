import {describe, expect, test} from 'bun:test'
import {moduleSlotTypeToCode} from '../capabilities/modules'
import {ITEM_ORE_T1, ITEM_PROSPECTOR_T1A_PACKED} from '../data/item-ids'
import {getEntityLayout} from '../data/recipes-runtime'
import {HoldKind, ServerContract, TaskType} from '../index-module'
import {
    availableForItem,
    calcCounterpartDelivery,
    cargoReadyAt,
    craftCompletionInputs,
    craftEscrowedCount,
    craftEscrowedInputs,
    type CargoInput,
    hasIncomingCoupling,
    hasSourceCoupling,
    incomingSources,
    type IncomingSource,
    isDepotContribution,
    projectedCargoAvailableAt,
    taskCargoEffect,
} from './availability'

const T0 = '2026-06-19T00:00:00'
const EPOCH = new Date(0)

function cargoItem(itemId: number, stats: number, quantity: number) {
    return ServerContract.Types.cargo_item.from({item_id: itemId, stats, modules: [], quantity})
}

function task(over: {type?: number; duration?: number; cargo?: ReturnType<typeof cargoItem>[]}) {
    return ServerContract.Types.task.from({
        type: over.type ?? TaskType.LOAD,
        duration: over.duration ?? 60,
        cancelable: 0,
        cargo: over.cargo ?? [],
        couplings: [],
    })
}

function coupling(kind: number) {
    return ServerContract.Types.coupling.from({
        counterpart: {entity_type: 'ship', entity_id: 2},
        hold: 1,
        kind,
    })
}

function craftTask(
    cargo: ReturnType<typeof cargoItem>[],
    couplings: ReturnType<typeof coupling>[],
    escrowed?: number
) {
    return ServerContract.Types.task.from({
        type: TaskType.CRAFT,
        duration: 60,
        cancelable: 0,
        cargo,
        couplings,
        ...(escrowed !== undefined ? {target_item_id: escrowed} : {}),
    })
}

function entity(
    cargo: ReturnType<typeof cargoItem>[],
    tasks: ReturnType<typeof task>[] = [],
    startedISO = T0
) {
    return ServerContract.Types.entity_info.from({
        projected_at: 0,
        type: 'ship',
        id: 1,
        owner: 'player.gm',
        entity_name: 'Ship 1',
        coordinates: {x: 0, y: 0, z: 0},
        item_id: 1,
        cargomass: 0,
        cargo: cargo.map((c) => ({
            item_id: c.item_id,
            stats: c.stats,
            modules: c.modules,
            quantity: c.quantity,
            id: 0,
        })),
        modules: [],
        lanes: [{lane_key: 0, schedule: {started: startedISO, tasks}}],
        gatherer_lanes: [],
        crafter_lanes: [],
        builder_lanes: [],
        loader_lanes: [],
        holds: [],
    })
}

describe('cargoReadyAt', () => {
    test('on-hand covers demand → epoch', () => {
        const e = entity([cargoItem(7, 0, 10)])
        const demand: CargoInput[] = [{itemId: 7, stats: 0n, quantity: 5}]
        expect(cargoReadyAt(e, demand)).toEqual(EPOCH)
    })

    test('own-lane LOAD covers demand → its completion', () => {
        const loadCompletesAt = new Date('2026-06-19T00:01:00.000Z')
        const e = entity(
            [],
            [task({type: TaskType.LOAD, duration: 60, cargo: [cargoItem(7, 0, 10)]})]
        )
        const demand: CargoInput[] = [{itemId: 7, stats: 0n, quantity: 5}]
        expect(cargoReadyAt(e, demand)).toEqual(loadCompletesAt)
    })

    test('incoming source covers demand → its until', () => {
        const until = new Date('2026-06-19T00:00:30.000Z')
        const e = entity([])
        const incoming: IncomingSource[] = [{holdId: '1', until, items: [cargoItem(7, 0, 10)]}]
        const demand: CargoInput[] = [{itemId: 7, stats: 0n, quantity: 5}]
        expect(cargoReadyAt(e, demand, incoming)).toEqual(until)
    })

    test('on-hand covers demand; unrelated same-item different-stats inflow does not delay readiness', () => {
        const laterCompletesAt = new Date('2026-06-19T00:01:00.000Z')
        const e = entity(
            [cargoItem(7, 0, 10)],
            [task({type: TaskType.LOAD, duration: 60, cargo: [cargoItem(7, 99, 10)]})]
        )
        const demand: CargoInput[] = [{itemId: 7, stats: 0n, quantity: 5}]
        const result = cargoReadyAt(e, demand)
        expect(result).toEqual(EPOCH)
        expect(result).not.toEqual(laterCompletesAt)
    })
})

describe('an empty module layout and [] are one stack for availability and readiness', () => {
    const hull = ITEM_PROSPECTOR_T1A_PACKED
    const hullStats = 777
    const completesAt = new Date('2026-06-19T00:01:00.000Z')
    const later = new Date('2026-06-19T01:00:00.000Z')

    function emptyLayout() {
        const layout = getEntityLayout(hull)
        if (!layout || layout.slots.length === 0) throw new Error('hull has no module layout')
        return layout.slots.map((slot) => ({
            type: moduleSlotTypeToCode(slot.type),
            installed: null,
        }))
    }

    function hullItem(modules: unknown[], quantity: number) {
        return ServerContract.Types.cargo_item.from({
            item_id: hull,
            stats: hullStats,
            modules,
            quantity,
        })
    }

    test('a pending UNLOAD with modules [] reserves the sized-empty-layout row', () => {
        const e = entity(
            [hullItem(emptyLayout(), 1)],
            [task({type: TaskType.UNLOAD, cargo: [hullItem([], 1)]})]
        )
        expect(availableForItem(projectedCargoAvailableAt(e, later), hull)).toBe(0n)
    })

    test('a pending CRAFT consuming modules [] reduces the sized-empty-layout stack', () => {
        const e = entity(
            [hullItem(emptyLayout(), 2)],
            [
                task({
                    type: TaskType.CRAFT,
                    cargo: [hullItem([], 1), cargoItem(ITEM_ORE_T1, 0, 1)],
                }),
            ]
        )
        expect(availableForItem(projectedCargoAvailableAt(e, later), hull)).toBe(1n)
    })

    test('a demand naming [] is ready when the craft producing an empty-layout stack completes', () => {
        const e = entity(
            [],
            [
                task({
                    type: TaskType.CRAFT,
                    cargo: [cargoItem(ITEM_ORE_T1, 0, 1), hullItem(emptyLayout(), 1)],
                }),
            ]
        )
        const demand: CargoInput[] = [{itemId: hull, stats: BigInt(hullStats), quantity: 1}]
        expect(cargoReadyAt(e, demand)).toEqual(completesAt)
    })
})

describe('calcCounterpartDelivery', () => {
    test('coupled CRAFT task returns output cargo only', () => {
        const output = cargoItem(9, 0, 1)
        const t = task({
            type: TaskType.CRAFT,
            cargo: [cargoItem(7, 0, 2), cargoItem(8, 0, 1), output],
        })
        const result = calcCounterpartDelivery(t, coupling(HoldKind.PUSH))
        expect(result.length).toBe(1)
        expect(result[0].item_id.toNumber()).toBe(9)
    })

    test('CRAFT task with empty cargo returns []', () => {
        const t = task({type: TaskType.CRAFT, cargo: []})
        expect(calcCounterpartDelivery(t, coupling(HoldKind.PUSH))).toEqual([])
    })

    test('coupled UNLOAD task returns whole cargo', () => {
        const t = task({type: TaskType.UNLOAD, cargo: [cargoItem(7, 0, 2), cargoItem(8, 0, 1)]})
        const result = calcCounterpartDelivery(t, coupling(HoldKind.GATHER))
        expect(result.length).toBe(2)
    })

    test('non-incoming coupling kind returns []', () => {
        const t = task({type: TaskType.UNLOAD, cargo: [cargoItem(7, 0, 2)]})
        expect(calcCounterpartDelivery(t, coupling(HoldKind.PULL))).toEqual([])
    })
})

describe('projectedCargoAvailableAt — incoming', () => {
    const until = new Date('2026-06-19T00:00:30.000Z')

    function incomingFor(qty: number): IncomingSource[] {
        return [{holdId: '1', until, items: [cargoItem(7, 0, qty)]}]
    }

    test('credits an incoming source after its until', () => {
        const e = entity([])
        const avail = projectedCargoAvailableAt(e, new Date(until.getTime() + 1), incomingFor(10))
        expect(avail.get('7:0')).toBe(10n)
    })

    test('credits an incoming source at exactly its until', () => {
        const e = entity([])
        const avail = projectedCargoAvailableAt(e, until, incomingFor(10))
        expect(avail.get('7:0')).toBe(10n)
    })

    test('does not credit an incoming source before its until', () => {
        const e = entity([])
        const avail = projectedCargoAvailableAt(e, new Date(until.getTime() - 1), incomingFor(10))
        expect(avail.get('7:0') ?? 0n).toBe(0n)
    })
})

describe('clustercraft projection parity', () => {
    const inputs = [cargoItem(1001, 0, 10), cargoItem(1002, 0, 5)]
    const output = cargoItem(2001, 0, 1)

    test('own-hold craft: inputs removed, output added', () => {
        const eff = taskCargoEffect(craftTask([...inputs, output], []))
        expect(eff.removed.length).toBe(2)
        expect(eff.added).toEqual([output])
    })

    test('clustercraft to a target: no crafter debit, no crafter credit', () => {
        const t = craftTask(
            [...inputs, output],
            [coupling(HoldKind.SOURCE), coupling(HoldKind.GATHER)]
        )
        expect(hasSourceCoupling(t)).toBe(true)
        expect(hasIncomingCoupling(t)).toBe(true)
        const eff = taskCargoEffect(t)
        expect(eff.removed).toEqual([])
        expect(eff.added).toEqual([])
    })

    test('clustercraft with target omitted: output falls back to crafter, still no input debit', () => {
        const t = craftTask([...inputs, output], [coupling(HoldKind.SOURCE)])
        expect(hasIncomingCoupling(t)).toBe(false)
        const eff = taskCargoEffect(t)
        expect(eff.removed).toEqual([])
        expect(eff.added).toEqual([output])
    })
})

describe('craft task inputs split by origin', () => {
    const escrowed = cargoItem(1001, 0, 10)
    const own = cargoItem(1002, 0, 5)
    const output = cargoItem(2001, 0, 1)

    test('a mixed batch escrows its leading count and consumes the rest at completion', () => {
        const t = craftTask([escrowed, own, output], [coupling(HoldKind.SOURCE)], 1)
        expect(craftEscrowedCount(t)).toBe(1)
        expect(craftEscrowedInputs(t)).toEqual([escrowed])
        expect(craftCompletionInputs(t)).toEqual([own])
        const eff = taskCargoEffect(t)
        expect(eff.removed).toEqual([own])
        expect(eff.added).toEqual([output])
    })

    test('a clustercraft of only its own stacks carries no count and consumes them at completion', () => {
        const t = craftTask([escrowed, own, output], [])
        expect(craftEscrowedCount(t)).toBe(0)
        expect(taskCargoEffect(t).removed).toEqual([escrowed, own])
    })

    test('a task booked before the split with a source coupling escrows every input', () => {
        const t = craftTask([escrowed, own, output], [coupling(HoldKind.SOURCE)])
        expect(craftEscrowedInputs(t)).toEqual([escrowed, own])
        expect(craftCompletionInputs(t)).toEqual([])
    })

    test('a count past the inputs is held to them', () => {
        const t = craftTask([escrowed, output], [coupling(HoldKind.SOURCE)], 4)
        expect(craftEscrowedCount(t)).toBe(1)
    })
})

function simpleTask(type: number) {
    return ServerContract.Types.task.from({
        type,
        duration: 60,
        cancelable: 0,
        cargo: [cargoItem(401, 0, 100)],
        couplings: [],
    })
}

describe('taskCargoEffect task coverage', () => {
    test('Arm removal adds cargo and Arm installation has no completion cargo effect', () => {
        expect(taskCargoEffect(simpleTask(TaskType.ARM_REMOVE)).added).toHaveLength(1)
        expect(taskCargoEffect(simpleTask(TaskType.ARM_INSTALL))).toEqual({added: [], removed: []})
    })
    test('a contribute removes its cargo', () => {
        const effect = taskCargoEffect(simpleTask(TaskType.CONTRIBUTE))
        expect(effect.removed).toHaveLength(1)
        expect(effect.added).toHaveLength(0)
    })

    test('a depot store removes its cargo', () => {
        const effect = taskCargoEffect(simpleTask(TaskType.CIVIC_DEPOSIT))
        expect(effect.removed).toHaveLength(1)
        expect(effect.added).toHaveLength(0)
    })

    test('a depot take adds its cargo', () => {
        const effect = taskCargoEffect(simpleTask(TaskType.CIVIC_WITHDRAW))
        expect(effect.added).toHaveLength(1)
        expect(effect.removed).toHaveLength(0)
    })
})

describe('incomingSources', () => {
    const RECEIVER = 1
    const SENDER = 2

    function receiver(holds: {id: number; kind: number; from: number; until: string}[]) {
        const e = entity([])
        return ServerContract.Types.entity_info.from({
            projected_at: 0,
            ...JSON.parse(JSON.stringify(e)),
            id: RECEIVER,
            holds: holds.map((h) => ({
                id: h.id,
                kind: h.kind,
                counterpart: {entity_type: 'ship', entity_id: h.from},
                until: h.until,
                incoming_mass: 100,
            })),
        })
    }

    function sender(tasks: ReturnType<typeof craftTask>[]) {
        const e = entity([], [])
        return ServerContract.Types.entity_info.from({
            projected_at: 0,
            ...JSON.parse(JSON.stringify(e)),
            id: SENDER,
            lanes: [{lane_key: 0, schedule: {started: T0, tasks}}],
        })
    }

    function coupledTo(hold: number, entityId: number, kind: number) {
        return ServerContract.Types.coupling.from({
            counterpart: {entity_type: 'ship', entity_id: entityId},
            hold,
            kind,
        })
    }

    test('a coupled craft output resolves to the receiving hold', () => {
        const to = receiver([{id: 1, kind: HoldKind.GATHER, from: SENDER, until: T0}])
        const from = sender([
            craftTask(
                [cargoItem(7, 0, 4), cargoItem(9, 0, 1)],
                [coupledTo(1, RECEIVER, HoldKind.GATHER)]
            ),
        ])
        const sources = incomingSources(to, () => from)
        expect(sources).toHaveLength(1)
        // A craft delivers its output slot alone, never its inputs.
        expect(sources[0].items).toHaveLength(1)
        expect(sources[0].items[0].item_id.toNumber()).toBe(9)
        expect(sources[0].holdId).toBe('1')
    })

    test('a hold whose counterpart is unknown yields nothing', () => {
        const to = receiver([{id: 1, kind: HoldKind.GATHER, from: SENDER, until: T0}])
        expect(incomingSources(to, () => undefined)).toHaveLength(0)
    })

    test('an excluded hold is skipped', () => {
        const to = receiver([{id: 1, kind: HoldKind.GATHER, from: SENDER, until: T0}])
        const from = sender([
            craftTask([cargoItem(9, 0, 1)], [coupledTo(1, RECEIVER, HoldKind.GATHER)]),
        ])
        expect(incomingSources(to, () => from, ['1'])).toHaveLength(0)
    })

    test('a coupling naming another hold does not fill this one', () => {
        const to = receiver([{id: 1, kind: HoldKind.GATHER, from: SENDER, until: T0}])
        const from = sender([
            craftTask([cargoItem(9, 0, 1)], [coupledTo(2, RECEIVER, HoldKind.GATHER)]),
        ])
        expect(incomingSources(to, () => from)).toHaveLength(0)
    })

    test('an outgoing hold kind is not an incoming source', () => {
        const to = receiver([{id: 1, kind: HoldKind.PULL, from: SENDER, until: T0}])
        const from = sender([
            craftTask([cargoItem(9, 0, 1)], [coupledTo(1, RECEIVER, HoldKind.GATHER)]),
        ])
        expect(incomingSources(to, () => from)).toHaveLength(0)
    })
})

describe('a Depot contribution', () => {
    function contribution(subjectType: string) {
        return ServerContract.Types.task.from({
            type: TaskType.CONTRIBUTE,
            duration: 60,
            cancelable: 0,
            cargo: [cargoItem(ITEM_ORE_T1, 0, 5)],
            couplings: [],
            subject: {entity_type: subjectType, entity_id: 5},
        })
    }

    test('names the player in its subject and moves no cargo on the Depot', () => {
        const fromDepot = contribution('bob')
        expect(isDepotContribution(fromDepot)).toBe(true)
        expect(taskCargoEffect(fromDepot)).toEqual({added: [], removed: []})
    })

    test('a contribution from a hold keeps the pin tag and removes its bundle', () => {
        const fromHold = contribution('infpin')
        expect(isDepotContribution(fromHold)).toBe(false)
        expect(taskCargoEffect(fromHold).removed).toHaveLength(1)
    })
})
