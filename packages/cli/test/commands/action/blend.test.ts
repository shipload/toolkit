import {expect, test} from 'bun:test'
import {buildAction} from '../../../src/commands/action/blend'
import {getLocalShipload} from '../../helpers/shipload'

test('blend builds action with inputs', async () => {
    const action = await buildAction(
        {
            entityType: 'ship',
            entityId: 1n,
            inputs: [{itemId: 5, quantity: 100, stackId: 0n}],
        },
        getLocalShipload()
    )
    expect(action.name.toString()).toBe('blend')
})

test('blend buildAction forwards input stack modules and entity id', async () => {
    const action = await buildAction(
        {
            entityType: 'ship',
            entityId: 1n,
            inputs: [
                {
                    itemId: 301,
                    quantity: 5,
                    stackId: 9n,
                    modules: [{type: 3}] as never,
                    entityId: 41n,
                },
            ],
        },
        getLocalShipload()
    )
    const decoded = action.decodeData(getLocalShipload().server.abi) as {
        inputs: {modules: {type: unknown}[]; entity_id?: unknown}[]
    }
    expect(decoded.inputs[0].modules.map((m) => Number(m.type))).toEqual([3])
    expect(String(decoded.inputs[0].entity_id)).toBe('41')
})

test('blend buildAction accepts multi-stack inputs', async () => {
    const action = await buildAction(
        {
            entityType: 'ship',
            entityId: 1n,
            inputs: [
                {itemId: 301, quantity: 11, stackId: 1000n},
                {itemId: 301, quantity: 21, stackId: 2000n},
            ],
        },
        getLocalShipload()
    )
    expect(action.name.toString()).toBe('blend')
})
