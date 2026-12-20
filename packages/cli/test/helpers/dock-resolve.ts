import {strict as assert} from 'node:assert'
import {mock} from 'bun:test'
import {ServerContract, ServerTypes, TaskType} from '@shipload/sdk'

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
let dropOffSeconds = 3600
let lastActions: string[] = []
const STARTED = new Date(Date.now() - 2 * 3600_000)
function info(
    id: number,
    type: string,
    tasks: Record<string, unknown>[] = [],
    holds: Record<string, unknown>[] = []
) {
    return ServerTypes.entity_info.from({
        projected_at: 0,
        id,
        owner: type === 'ship' ? 'alice' : 'eon.shipload',
        type,
        entity_name: '',
        coordinates: {x: 0, y: 0},
        cargomass: 0,
        cargo: [],
        modules: [],
        item_id: 0,
        lanes: tasks.length
            ? [{lane_key: 1, schedule: {started: STARTED.toISOString().slice(0, 23), tasks}}]
            : [],
        gatherer_lanes: [],
        crafter_lanes: [],
        builder_lanes: [],
        loader_lanes: [],
        holds,
    })
}
function infoFor(id: bigint) {
    if (id === 2n) return info(2, 'builddock')
    if (id === 42n)
        return info(
            42,
            'ship',
            [],
            [
                {
                    id: 2,
                    kind: 2,
                    counterpart: {entity_type: 'depot', entity_id: 3},
                    until: STARTED.toISOString().slice(0, 23),
                    incoming_mass: 0,
                },
            ]
        )
    if (id === 3n)
        return info(3, 'depot', [
            {
                type: TaskType.CIVIC_DEPOSIT,
                duration: dropOffSeconds,
                cancelable: 2,
                cargo: [{item_id: 401, stats: 7, modules: [], quantity: 300}],
                couplings: [{counterpart: {entity_type: 'ship', entity_id: 42}, hold: 2, kind: 1}],
                subject: {entity_type: 'builddock', entity_id: 2},
            },
        ])
    throw new Error(`unexpected fetch of ${id}`)
}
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
    getEntityInfo: async (id: bigint) => infoFor(BigInt(id)),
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
                return {name: 'resolve', id, account: 'eon.shipload'}
            },
        },
    }),
}))
mock.module('../../src/lib/session', () => ({
    ...session,
    transact: async (args: {
        action?: {name: string; id: bigint}
        actions?: {name: string; id: bigint}[]
    }) => {
        const list = args.actions ?? [args.action!]
        lastActions = list.map((a) => `${a.name}:${a.id}`)
        assert.equal(list[list.length - 1].name, 'resolve')
        assert.equal(String(list[list.length - 1].id), '42')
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
assert.equal(sent, 2)
assert.deepEqual(lastActions, ['resolve:3', 'resolve:42'])
dropOffSeconds = 4 * 3600
await runResolve({entityType: 'ship', entityId: 42n}, {})
assert.equal(sent, 2)
assert.match(error, /Construction Dock 2 job 123: inputs not delivered yet/)
assert.match(error, /drop-off lands on depot 3 at \d{4}-\d\d-\d\d \d\d:\d\d:\d\d UTC/)
assert.match(error, /then shiploadcli ship 42 resolve/)
assert.doesNotMatch(error, /resolveall/)
hasHold = false
await runResolve({entityType: 'ship', entityId: 42n}, {})
assert.equal(sent, 2)
assert.match(error, /No completed tasks/)
hasHold = true
completed = 1
const beforeReads = jobReads
expectedCount = 1n
failJobRead = true
await runResolve({entityType: 'ship', entityId: 42n}, {count: 1n})
assert.equal(sent, 3)
assert.equal(jobReads, beforeReads)
expectedCount = undefined
await runResolve({entityType: 'ship', entityId: 42n}, {})
assert.equal(sent, 4)
assert.equal(jobReads, beforeReads)
completed = 0
await runResolve({entityType: 'ship', entityId: 42n}, {})
assert.equal(sent, 4)
assert.match(error, /No completed tasks/)
