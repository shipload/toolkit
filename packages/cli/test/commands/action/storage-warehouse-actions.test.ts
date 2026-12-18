import {afterEach, beforeEach, expect, spyOn, test} from 'bun:test'
import {buildAction as craft, craftActions, SUBCOMMAND} from '../../../src/commands/action/craft'
import {buildWarehouseLoads, warehouseEstimateMessage} from '../../../src/lib/storage-source'
import {toCargoItem} from '../../../src/lib/cargo-resolve'
import {buildAction as depotTake, toCargoItems} from '../../../src/commands/action/depot-cargo'

let guard: ReturnType<typeof spyOn>
beforeEach(() => {
    guard = spyOn(globalThis, 'fetch').mockImplementation(() => {
        throw new Error('Unexpected network access')
    })
})
afterEach(() => {
    expect(guard).not.toHaveBeenCalled()
    guard.mockRestore()
})

test('a locked warehouse does not receive a fabricated transfer window', () => {
    const warehouse = {holds: [{kind: 'full-lock'}]}
    expect(warehouseEstimateMessage(warehouse as never)).toBe(
        'Craft starts after the warehouse load completes.'
    )
})

test('Depot take precedes craft with full payloads', async () => {
    const calls: unknown[][] = []
    const sl = {
        actions: {
            depottake: (...args: unknown[]) => {
                calls.push(args)
                return {name: 'depottake'}
            },
            craft: (...args: unknown[]) => {
                calls.push(args)
                return {name: 'craft'}
            },
        },
    }
    const inputs = [{itemId: 301, stackId: 12n, quantity: 4, modules: []}]
    const take = await depotTake('take', {shipId: 1n, depotId: 3n, inputs}, sl as never)
    const action = await craft(
        {entityType: 'ship', entityId: 1n, recipeId: 10003, quantity: 1, inputs},
        sl as never
    )
    expect(craftActions([take], action).map((a) => String(a.name))).toEqual(['depottake', 'craft'])
    expect(calls).toEqual([
        [1n, 3n, toCargoItems(inputs), undefined],
        [1n, 10003, 1, inputs.map(toCargoItem), undefined],
    ])
})

test('warehouse loads precede the craft action', async () => {
    const calls: unknown[][] = []
    const sl = {
        actions: {
            load: (...args: unknown[]) => {
                calls.push(args)
                return {name: 'load'}
            },
            craft: (...args: unknown[]) => {
                calls.push(args)
                return {name: 'craft'}
            },
        },
    }
    const inputs = [{itemId: 301, stackId: 12n, quantity: 4, modules: [], entityId: 77n}]
    const loads = await buildWarehouseLoads(1n, 2n, inputs, sl as never)
    const action = await craft(
        {entityType: 'ship', entityId: 1n, recipeId: 10003, quantity: 1, inputs},
        sl as never
    )
    expect(craftActions(loads, action).map((a) => String(a.name))).toEqual(['load', 'craft'])
    expect(calls).toEqual([
        [1n, 2n, inputs.map(toCargoItem)],
        [1n, 10003, 1, inputs.map(toCargoItem), undefined],
    ])
    expect(SUBCOMMAND.build({entityType: 'ship', entityId: 1n}).helpInformation()).toContain(
        '--from'
    )
})
