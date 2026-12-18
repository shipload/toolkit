import {describe, expect, test} from 'bun:test'
import {ServerTypes} from '@shipload/sdk'
import {
    buildActions,
    preflightDepot,
    preflightSwap,
    preflightStash,
    runSwapCore,
} from '../../../src/commands/action/swapmodule'
import type {EntitySnapshot} from '../../../src/lib/snapshot'
import {getLocalShipload} from '../../helpers/shipload'

const ship = () =>
    ({
        type: 'ship',
        id: 119n,
        owner: 'alice',
        item_id: 10210,
        is_idle: true,
        coordinates: {x: 1n, y: 2n},
        cargo: [{item_id: 10100n, stats: 42n, quantity: 1n, modules: []}],
        modules: [undefined, {installed: {item_id: 10101, stats: 7}}],
    }) as unknown as EntitySnapshot
const ref = {itemId: 10100, stackId: 42n}
const depot = () =>
    ({type: 'depot', coordinates: {x: 1, y: 2}}) as unknown as ServerTypes.entity_info
const view = (cap: number) =>
    ServerTypes.depot_view.from({player_cap: cap, stored_mass: 0, reserved_mass: 0, rows: []})

describe('swapmodule preflight', () => {
    test('checks ownership and idleness', () => {
        expect(() => preflightSwap({...ship(), owner: 'bob'}, 'alice', 1, ref)).toThrow(
            /ship 119.*alice/i
        )
        expect(() => preflightSwap({...ship(), is_idle: false}, 'alice', 1, ref)).toThrow(
            /ship 119.*idle/i
        )
        expect(() =>
            preflightSwap({...ship(), lanes: [{schedule: {tasks: [{}]}}] as never}, 'alice', 1, ref)
        ).toThrow(/ship 119.*idle/i)
    })
    test('checks layout, range, and occupancy', () => {
        expect(() => preflightSwap({...ship(), item_id: undefined}, 'alice', 1, ref)).toThrow(
            /layout.*ship 119/i
        )
        expect(() => preflightSwap(ship(), 'alice', 99, ref)).toThrow(/slot 99.*ship 119/i)
        expect(() => preflightSwap({...ship(), modules: []}, 'alice', 1, ref)).toThrow(
            /slot 1.*addmodule/i
        )
    })
    test('checks cargo and module type', () => {
        expect(() => preflightSwap({...ship(), cargo: []}, 'alice', 1, ref)).toThrow(
            /10100:42.*ship 119/i
        )
        expect(() =>
            preflightSwap(
                {...ship(), cargo: [{item_id: 101n, stats: 0n, quantity: 1n}]},
                'alice',
                1,
                {itemId: 101, stackId: 0n}
            )
        ).toThrow(/101.*module/i)
    })
    test('checks slot type and tier', () => {
        expect(() =>
            preflightSwap(
                {...ship(), cargo: [{item_id: 10101n, stats: 0n, quantity: 1n}]},
                'alice',
                1,
                {itemId: 10101, stackId: 0n}
            )
        ).toThrow(
            'Ship 119 slot 1: Power Core (T1) cannot go in slot 1 (Movement) on Roustabout (T1); that slot takes up to T1.'
        )
        expect(() =>
            preflightSwap(
                {...ship(), cargo: [{item_id: 11100n, stats: 0n, quantity: 1n}]},
                'alice',
                1,
                {itemId: 11100, stackId: 0n}
            )
        ).toThrow(
            'Ship 119 slot 1: Engine (T2) needs a slot that takes T2; slot 1 (Movement) on Roustabout (T1) takes up to T1.'
        )
    })
    test('checks depot type, location, and allowance', () => {
        const removed = preflightSwap(ship(), 'alice', 1, ref)
        expect(() =>
            preflightDepot(
                3n,
                {...depot(), type: 'ship'} as unknown as ServerTypes.entity_info,
                ship()
            )
        ).toThrow(/3.*Depot/i)
        expect(() =>
            preflightDepot(
                3n,
                {...depot(), coordinates: {x: 9, y: 2}} as unknown as ServerTypes.entity_info,
                ship()
            )
        ).toThrow(/Depot 3.*location/i)
        expect(() => preflightStash(3n, view(0), removed)).toThrow(/Depot 3/i)
    })
    test('builds swap alone or followed by depotstore', () => {
        const removed = preflightSwap(ship(), 'alice', 1, ref)
        const sl = getLocalShipload()
        expect(
            buildActions(119n, 1, ref, removed, undefined, sl).map((a) => String(a.name))
        ).toEqual(['swapmodule'])
        expect(buildActions(119n, 1, ref, removed, 3n, sl).map((a) => String(a.name))).toEqual([
            'swapmodule',
            'depotstore',
        ])
    })
})

describe('swapmodule command', () => {
    const ctx = {entityType: 'ship', entityId: 119n} as const
    function setup() {
        const sl = getLocalShipload()
        const calls: Parameters<typeof import('../../../src/lib/session').transact>[0][] = []
        const deps = {
            getShip: async () => ship(),
            getDepot: async () => depot(),
            getShipload: async () =>
                ({
                    actions: sl.actions,
                    entities: {getDepot: async () => view(100000000)},
                }) as unknown as typeof sl,
            account: () => 'alice',
            transact: async (
                args: Parameters<typeof import('../../../src/lib/session').transact>[0]
            ) => {
                calls.push(args)
                return {status: 'submitted' as const, txid: 'abc', snapshots: new Map()}
            },
        }
        return {deps, calls}
    }
    test('names missing ship and depot without masking other errors', async () => {
        const {deps} = setup()
        await expect(
            runSwapCore(
                {...ctx, entityId: 999n},
                1,
                ref,
                {},
                {
                    ...deps,
                    getShip: async () => {
                        throw new Error('entity not found')
                    },
                }
            )
        ).rejects.toThrow('Ship 999 not found.')
        await expect(
            runSwapCore(
                ctx,
                1,
                ref,
                {stash: 999n},
                {
                    ...deps,
                    getDepot: async () => {
                        throw new Error('entity not found')
                    },
                }
            )
        ).rejects.toThrow('Depot 999 not found.')
        await expect(
            runSwapCore(
                ctx,
                1,
                ref,
                {},
                {
                    ...deps,
                    getShip: async () => {
                        throw new Error('network failed')
                    },
                }
            )
        ).rejects.toThrow('network failed')
    })
    test('submits the incoming and removed stacks in one transaction', async () => {
        const {deps, calls} = setup()
        await runSwapCore(ctx, 1, ref, {stash: 3n}, deps)
        expect(calls).toHaveLength(1)
        const actions = calls[0].actions as import('@wharfkit/antelope').Action[]
        expect(actions.map((a) => String(a.name))).toEqual(['swapmodule', 'depotstore'])
        const swap = actions[0].decodeData(ServerTypes.swapmodule)
        const store = actions[1].decodeData(ServerTypes.depotstore)
        expect(Number(swap.module_index)).toBe(1)
        expect(Number(swap.module_ref.item_id)).toBe(10100)
        expect(String(swap.module_ref.stats)).toBe('42')
        expect(String(store.ship_id)).toBe('119')
        expect(String(store.depot_id)).toBe('3')
        expect(store.items).toHaveLength(1)
        expect(Number(store.items[0].item_id)).toBe(10101)
        expect(String(store.items[0].stats)).toBe('7')
        expect(Number(store.items[0].quantity)).toBe(1)
    })
    test('preflight failure builds and submits no action', async () => {
        const {deps, calls} = setup()
        let built = false
        await expect(
            runSwapCore(
                ctx,
                1,
                ref,
                {},
                {
                    ...deps,
                    getShip: async () => ({...ship(), cargo: []}),
                    getShipload: async () => {
                        built = true
                        return getLocalShipload()
                    },
                }
            )
        ).rejects.toThrow(/missing/)
        expect(built).toBe(false)
        expect(calls).toHaveLength(0)
    })
    test('prints submitted JSON', async () => {
        const {deps} = setup()
        const lines: string[] = []
        const original = console.log
        try {
            console.log = (...args: unknown[]) => lines.push(args.map(String).join(' '))
            await runSwapCore(ctx, 1, ref, {json: true}, deps)
        } finally {
            console.log = original
        }
        expect(JSON.parse(lines[0])).toMatchObject({status: 'submitted', txid: 'abc', ship: '119'})
    })
})
