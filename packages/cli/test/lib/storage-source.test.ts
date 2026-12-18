import {describe, expect, spyOn, test} from 'bun:test'
import {prepareDepotSource, parseStorageSource} from '../../src/lib/storage-source'
import {assertStorageSingleBatch, craftActions, SUBCOMMAND} from '../../src/commands/action/craft'

const input = [{itemId: 301, stackId: 12n, quantity: 4}]
const cargo = [{item_id: 301, stats: 12, quantity: 10, modules: []}]
const entity = (x: number) => ({type: 'depot', coordinates: {x, y: 0}})

function dependencies(x = 0, rows = cargo) {
    const take = {name: 'depottake'}
    return {
        landed: async () => ({site: entity(x), landed: []}),
        locker: async () => rows,
        buildTake: async () => take,
        bundle: () => [take],
    }
}

describe('storage source', () => {
    test('parses depot references', () => {
        expect(parseStorageSource('depot:3')).toEqual({kind: 'depot', id: 3n})
        expect(() => parseStorageSource('warehouse:3')).toThrow('depot')
    })

    test('prepares a take before the craft action', async () => {
        const fetch = spyOn(globalThis, 'fetch').mockImplementation(() => { throw new Error('Unexpected network access') })
        try {
            const result = await prepareDepotSource(3n, 1n, {x: 0n, y: 0n}, input, dependencies() as never)
            expect(result.inputs[0].quantity).toBe(4)
            expect(craftActions(result.actions, {name: 'craft'} as never).map((a) => String(a.name))).toEqual(['depottake', 'craft'])
            expect(fetch).not.toHaveBeenCalled()
        } finally {
            fetch.mockRestore()
        }
    })

    test('craft help documents the source', () => {
        expect(SUBCOMMAND.build({entityType: 'ship', entityId: 1n}).helpInformation()).toContain('--from')
    })

    test('refuses a multi-batch storage plan', () => {
        expect(() => assertStorageSingleBatch(true, false)).toThrow('--from supports one craft action')
        expect(() => assertStorageSingleBatch(true, true)).not.toThrow()
        expect(() => assertStorageSingleBatch(true, false, 'warehouse')).toThrow('load the inputs first')
    })

    test('places recharge between the take and craft', () => {
        const actions = craftActions([{name: 'depottake'}] as never, {name: 'craft'} as never, {name: 'recharge'} as never)
        expect(actions.map((a) => String(a.name))).toEqual(['depottake', 'recharge', 'craft'])
    })

    test('refuses a depot at another location', async () => {
        await expect(prepareDepotSource(3n, 1n, {x: 0n, y: 0n}, input, dependencies(1) as never)).rejects.toThrow('location')
    })

    test('refuses a missing stack', async () => {
        await expect(prepareDepotSource(3n, 1n, {x: 0n, y: 0n}, input, dependencies(0, []) as never)).rejects.toThrow('storage')
    })
})
