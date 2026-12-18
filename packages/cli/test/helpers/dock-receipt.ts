import {strict as assert} from 'node:assert'
import {mock} from 'bun:test'
import {Action} from '@wharfkit/antelope'

globalThis.fetch = (() => {
    throw new Error('Unexpected network access')
}) as typeof fetch
const snapshot = await import('../../src/lib/snapshot')
mock.module('../../src/lib/snapshot', () => ({
    ...snapshot,
    getEntitySnapshot: async () => ({item_id: 10211}),
}))
const {performTransact} = await import('../../src/lib/session')
const action = Action.from({account: 'eon.shipload', name: 'resolve', authorization: [], data: ''})
const logs: string[] = []
console.log = (...args: unknown[]) => {
    logs.push(args.join(' '))
}
await performTransact(
    {
        transact: async () => ({
            response: {
                transaction_id: '123',
                processed: {
                    action_traces: [
                        {
                            return_value_data: {
                                entity_id: 42,
                                entity_type: 'ship',
                                resolved_count: 0,
                            },
                        },
                    ],
                },
            },
        }),
    },
    {action},
    {resolveUpgrade: {entityId: 42n, itemId: 10211, name: 'Prospector'}}
)
assert(logs.includes('Applied new hull: Prospector'))
assert(!logs.includes('No tasks resolved'))
