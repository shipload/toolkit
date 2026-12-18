import {strict as assert} from 'node:assert'
import {mock} from 'bun:test'
import {ServerContract, TaskType} from '@shipload/sdk'

globalThis.fetch = (() => {
    throw new Error('Unexpected network access')
}) as typeof fetch
const snapshot = await import('../../src/lib/snapshot')
const client = await import('../../src/lib/client')
const session = await import('../../src/lib/session')
const now = new Date(Date.now() - 1000)
let sent = 0
let hasHold = true
let completed = 0
let jobReads = 0
let failJobRead = false
let expectedCount: bigint | undefined
const job = {
    id: 123,
    building: 2,
    targetId: 42,
    owner: 'alice',
    deposited: true,
    completesAt: now,
    targetItemId: 10211,
}
mock.module('../../src/lib/snapshot', () => ({
    ...snapshot,
    getEntitySnapshot: async () => ({
        id: 42n,
        owner: 'alice',
        lanes: completed
            ? [
                  ServerContract.Types.lane.from({
                      lane_key: 0,
                      schedule: {
                          started: new Date(Date.now() - 120_000).toISOString().slice(0, 23),
                          tasks: [
                              {
                                  type: TaskType.CIVIC_DEPOSIT,
                                  duration: 60,
                                  cancelable: 0,
                                  cargo: [],
                                  couplings: [],
                                  subject: {entity_type: 'builddock', entity_id: 2},
                              },
                          ],
                      },
                  }),
              ]
            : [],
        holds: hasHold
            ? [
                  {
                      kind: 6,
                      counterpart: {entity_type: 'builddock', entity_id: 2},
                      until: {toDate: () => now},
                  },
              ]
            : [],
    }),
}))
mock.module('../../src/lib/client', () => ({
    ...client,
    getShipload: async () => ({
        jobs: {
            getBuildJobs: async () => {
                jobReads++
                if (failJobRead) throw new Error('lookup failed')
                return [job]
            },
        },
        actions: {
            resolve: (id: bigint, count?: bigint) => {
                assert.equal(count, expectedCount)
                return {name: 'resolve', id}
            },
        },
    }),
}))
mock.module('../../src/lib/session', () => ({
    ...session,
    transact: async ({action}: {action: {name: string; id: bigint}}) => {
        assert.equal(action.name, 'resolve')
        assert.equal(action.id, 42n)
        sent++
        return {status: 'submitted'}
    },
}))
const {runResolve} = await import('../../src/commands/action/resolve')
await runResolve({entityType: 'ship', entityId: 42n}, {})
assert.equal(sent, 1)
let error = ''
console.error = (...args: unknown[]) => {
    error = args.join(' ')
}
job.deposited = false
await runResolve({entityType: 'ship', entityId: 42n}, {})
assert.equal(sent, 1)
assert.match(error, /Construction Dock 2 job 123: inputs not delivered yet/)
assert.match(error, /shiploadcli resolveall, then shiploadcli ship 42 resolve/)
hasHold = false
await runResolve({entityType: 'ship', entityId: 42n}, {})
assert.equal(sent, 1)
assert.match(error, /No completed tasks/)
hasHold = true
completed = 1
const beforeReads = jobReads
expectedCount = 1n
failJobRead = true
await runResolve({entityType: 'ship', entityId: 42n}, {count: 1n})
assert.equal(sent, 2)
assert.equal(jobReads, beforeReads)
expectedCount = undefined
await runResolve({entityType: 'ship', entityId: 42n}, {})
assert.equal(sent, 3)
assert.equal(jobReads, beforeReads)
completed = 0
await runResolve({entityType: 'ship', entityId: 42n}, {})
assert.equal(sent, 3)
assert.match(error, /No completed tasks/)
