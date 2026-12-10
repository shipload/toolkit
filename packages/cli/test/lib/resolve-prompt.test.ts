import {expect, test} from 'bun:test'
import {landedDeposits, ServerTypes} from '@shipload/sdk'
import {Name, UInt8, UInt16, UInt32, UInt64} from '@wharfkit/antelope'
import {
    bundleDepositResolve,
    bundleWithIdleResolve,
    bundleWithSenderResolve,
    type LandedDepositContext,
    landedDepositContext,
    withLandedCargo,
} from '../../src/lib/resolve-prompt'
import {getLocalShipload} from '../helpers/shipload'

const NOW = new Date('2026-12-08T15:00:00.000Z')
const PAST = '2026-12-08T14:00:00.000'
const ORE = {item_id: 401, stats: 7, modules: [], quantity: 6000}

function entity(
    id: number,
    type: string,
    tasks: Record<string, unknown>[] = [],
    holds: Record<string, unknown>[] = []
) {
    return ServerTypes.entity_info.from({
        projected_at: 0,
        id: UInt64.from(id),
        owner: Name.from(type === 'depot' ? 'eon.shipload' : 'agent.gm'),
        type: Name.from(type),
        entity_name: '',
        coordinates: {x: 0, y: 0},
        cargomass: UInt32.from(0),
        cargo: [],
        modules: [],
        item_id: UInt16.from(0),
        lanes: tasks.length
            ? [{lane_key: UInt8.from(1), schedule: {started: PAST, tasks}}]
            : [],
        gatherer_lanes: [],
        crafter_lanes: [],
        builder_lanes: [],
        loader_lanes: [],
        holds,
    })
}

function fetcher(...infos: ServerTypes.entity_info[]) {
    return async (id: bigint) => {
        const found = infos.find((e) => String(e.id) === String(id))
        if (!found) throw new Error(`unexpected fetch of ${id}`)
        return found
    }
}

function deposit(subject: number) {
    return {
        type: 21,
        duration: 60,
        cancelable: 2,
        coordinates: null,
        cargo: [ORE],
        couplings: [],
        subject: {entity_type: 'depot', entity_id: subject},
        entitygroup: null,
        energy_cost: null,
    }
}

function context(senders: ServerTypes.entity_info[]): LandedDepositContext {
    const site = entity(3, 'depot')
    return {site, senders, carriers: [], landed: landedDeposits(site, senders, NOW), now: NOW}
}

test('bundleWithIdleResolve returns just the action when autoResolve is off', async () => {
    const sl = getLocalShipload()
    const action = sl.actions.warp(1n, {x: 0n, y: 0n})
    const actions = await bundleWithIdleResolve(1n, action, false)
    expect(actions).toHaveLength(1)
    expect(actions[0]).toBe(action)
})

test('withLandedCargo adds landed cargo to a matching stored stack and appends a new one', () => {
    const stored = [
        ServerTypes.cargo_item.from({...ORE, quantity: 500}),
        ServerTypes.cargo_item.from({item_id: 501, stats: 9, modules: [], quantity: 10}),
    ]
    const landed = [
        {resolveId: UInt64.from(6), cargo: [ServerTypes.cargo_item.from(ORE)]},
        {resolveId: UInt64.from(49), cargo: [ServerTypes.cargo_item.from({...ORE, stats: 8})]},
    ]
    const merged = withLandedCargo(stored, landed)
    expect(merged.map((c) => `${c.item_id}:${c.stats}:${c.quantity}`)).toEqual([
        '401:7:6500',
        '501:9:10',
        '401:8:6000',
    ])
    expect(Number(stored[0].quantity)).toBe(500)
})

test('bundleDepositResolve resolves and names each landed sender ahead of the take', () => {
    const sl = getLocalShipload()
    const take = sl.actions.depottake(113n, 3n, [ServerTypes.cargo_item.from(ORE)])
    const ctx = context([entity(6, 'ship', [deposit(3)]), entity(49, 'ship', [deposit(3)]), entity(7, 'ship')])

    const {actions, resolved} = bundleDepositResolve(ctx, take, sl.actions)

    expect(resolved).toEqual(['ship 6', 'ship 49'])
    expect(actions.map((a) => String(a.name))).toEqual(['resolve', 'resolve', 'depottake'])
})

test('bundleDepositResolve leaves the take alone when nothing has landed', () => {
    const sl = getLocalShipload()
    const take = sl.actions.depottake(113n, 3n, [ServerTypes.cargo_item.from(ORE)])

    const {actions, resolved} = bundleDepositResolve(context([entity(7, 'ship')]), take, sl.actions)

    expect(resolved).toEqual([])
    expect(actions).toEqual([take])
})

test('a claim whose drop-off landed on the booking ship resolves that ship first', async () => {
    const sl = getLocalShipload()
    const claim = sl.actions.claimcraft(42n, 113n)
    const workshop = entity(1, 'depot')
    const booking = entity(104, 'ship', [deposit(1)])

    const ctx = await landedDepositContext(1n, [104n], fetcher(workshop, booking), NOW)
    const {actions, resolved} = bundleDepositResolve(ctx, claim, sl.actions)

    expect(resolved).toEqual(['ship 104'])
    expect(actions.map((a) => String(a.name))).toEqual(['resolve', 'claimcraft'])
})

test('a load from a giver whose incoming cargo landed resolves the sender first', async () => {
    const sl = getLocalShipload()
    const load = sl.actions.load(113n, 50n, [ServerTypes.cargo_item.from(ORE)])
    const hold = {
        id: 1,
        kind: 1,
        counterpart: {entity_type: 'ship', entity_id: 6},
        until: PAST,
        incoming_mass: 0,
    }
    const giver = entity(50, 'warehouse', [], [hold])
    const sender = entity(6, 'ship', [{...deposit(50), type: 4}])

    const {actions, resolved} = await bundleWithSenderResolve(
        50n,
        load,
        sl.actions,
        fetcher(giver, sender),
        NOW
    )

    expect(resolved).toEqual(['ship 6'])
    expect(actions.map((a) => String(a.name))).toEqual(['resolve', 'load'])
})
