import {strict as assert} from 'node:assert'
import {mock} from 'bun:test'
import {TimePoint, UInt8} from '@wharfkit/antelope'
import {getLocalShipload} from './shipload'
import {HoldKind, ServerTypes, TaskType} from '@shipload/sdk'

const [command, variant] = process.argv.slice(2)
const client = await import('../../src/lib/client')
const session = await import('../../src/lib/session')
const snapshot = await import('../../src/lib/snapshot')
const projection = await import('../../src/lib/cargo-projection')
const resolve = await import('../../src/lib/resolve-prompt')
const wait = await import('../../src/lib/wait')
const config = await import('../../src/lib/config')
const found = await import('../../src/commands/action/found')
const rows = [
    {item_id: 101, stats: 9007199254740993n, quantity: 5, modules: []},
    {item_id: 101, stats: 2n, quantity: 3, modules: []},
]
if (variant === 'reservation-after-output') {
    Object.assign(rows[0], {item_id: 301, stats: 10n, quantity: 40})
    rows[1].quantity = 0
}
if (variant === 'filter') {
    Object.assign(rows[0], {item_id: 10210, stats: 42n, quantity: 1, modules: [], entity_id: 7n})
    Object.assign(rows[1], {
        item_id: 10210,
        stats: 42n,
        quantity: 1,
        modules: [{type: 1, installed: {item_id: 10100, stats: 8n}}],
        entity_id: 8n,
    })
}
if (variant === 'pool') rows[1].quantity = 0
if (variant === 'embedded') Object.assign(rows[0], {entity_id: 77n})
if (variant === 'completed') {
    Object.assign(rows[0], {item_id: 301, stats: 10n, quantity: 5})
    Object.assign(rows[1], {item_id: 301, stats: 20n, quantity: 1})
}
const holds =
    variant === 'unknown' || variant === 'literal-unknown' || variant === 'mixed-unknown'
        ? [{id: 1n, kind: UInt8.from(HoldKind.PUSH), counterpart: {entity_id: 50n}}]
        : []
const snap = {
    type: variant === 'wrong-type' || variant === 'reservation-after-output' ? 'ship' : 'warehouse',
    id: 1n,
    owner: 'alice',
    capacity: 100n,
    coordinates: {x: 0n, y: 0n},
    holds,
    projected_at: variant === 'completed' ? TimePoint.from('2026-01-01T00:05:00.000') : undefined,
    lanes:
        variant === 'completed'
            ? [
                  ServerTypes.lane.from({
                      lane_key: 0,
                      schedule: {
                          started: '2026-01-01T00:00:00.000',
                          tasks: [
                              {
                                  type: TaskType.LOAD,
                                  duration: 300,
                                  cancelable: 0,
                                  cargo: [{item_id: 301, stats: 10, quantity: 3, modules: []}],
                                  couplings: [],
                              },
                          ],
                      },
                  }),
              ]
            : variant === 'known-future' || variant === 'known-future-literal'
              ? [
                    ServerTypes.lane.from({
                        lane_key: 0,
                        schedule: {
                            started: '2030-01-01T00:00:00.000',
                            tasks: [
                                {
                                    type: TaskType.GATHER,
                                    duration: 9999999,
                                    cancelable: 0,
                                    cargo: [{item_id: 101, stats: 77, quantity: 10, modules: []}],
                                    couplings: [],
                                },
                            ],
                        },
                    }),
                ]
              : variant === 'reservation-after-output'
                ? [
                      ServerTypes.lane.from({
                          lane_key: 0,
                          schedule: {
                              started: '2030-01-01T00:00:00.000',
                              tasks: [
                                  {
                                      type: TaskType.LOAD,
                                      duration: 10000000,
                                      cancelable: 0,
                                      cargo: [{item_id: 301, stats: 10, quantity: 32, modules: []}],
                                      couplings: [],
                                  },
                                  {
                                      type: TaskType.CRAFT,
                                      duration: 10000000,
                                      cancelable: 0,
                                      cargo: [
                                          {item_id: 301, stats: 10, quantity: 32, modules: []},
                                          {item_id: 10003, stats: 0, quantity: 1, modules: []},
                                      ],
                                      couplings: [],
                                  },
                              ],
                          },
                      }),
                  ]
                : variant === 'future'
                  ? [
                        ServerTypes.lane.from({
                            lane_key: 0,
                            schedule: {
                                started: '2030-01-01T00:00:00.000',
                                tasks: [
                                    {
                                        type: TaskType.LOAD,
                                        duration: 9999999,
                                        cancelable: 0,
                                        cargo: [
                                            {item_id: 101, stats: 77, quantity: 20, modules: []},
                                        ],
                                        couplings: [],
                                    },
                                ],
                            },
                        }),
                    ]
                  : [],
    cargo: variant === 'known-future' || variant === 'known-future-literal' ? [] : rows,
}
const calls: bigint[] = []
let submitted: any
const sl = getLocalShipload()
const fake = {
    actions: sl.actions,
    influence: {isFounded: async () => true, getCharter: async () => ({settling: false})},
}
mock.module('../../src/lib/client', () => ({...client, getShipload: async () => fake}))
mock.module('../../src/lib/session', () => ({
    ...session,
    getAccountName: () => 'alice',
    transact: async (tx: any) => {
        submitted = tx
        return {status: 'handed-off'}
    },
}))
mock.module('../../src/lib/snapshot', () => ({
    ...snapshot,
    getEntitySnapshot: async (id: bigint) => {
        calls.push(id)
        return {
            ...snap,
            type: id === 1n ? (variant === 'wrong-actor' ? 'warehouse' : 'ship') : snap.type,
        }
    },
    getEntityRow: async () => {
        throw new Error('unavailable')
    },
}))
mock.module('../../src/lib/cargo-projection', () => ({
    ...projection,
    projectCargoFromSnapshot: () =>
        variant === 'known-mixed'
            ? [rows[0], {item_id: 101, stats: 77n, quantity: 10, modules: []}]
            : variant === 'known-future' || variant === 'known-future-literal'
              ? [{item_id: 101, stats: 77n, quantity: 10, modules: []}]
              : variant === 'future'
                ? [...rows, {item_id: 101, stats: 77n, quantity: 20, modules: []}]
                : rows,
}))
mock.module('../../src/lib/resolve-prompt', () => ({
    ...resolve,
    bundleWithSenderResolve: async (_id: unknown, a: unknown) => ({
        actions: variant === 'completed' ? [sl.actions.resolve(1n), a] : [a],
        resolved: [],
    }),
}))
mock.module('../../src/lib/wait', () => ({...wait, maybeAwaitAndPrint: async () => {}}))
mock.module('../../src/lib/config', () => ({...config, loadConfig: () => ({permission: 'active'})}))
mock.module('../../src/commands/action/found', () => ({...found, validateShip: () => {}}))
console.log = () => {}
const module = await import(`../../src/commands/action/${command}`)
const ref =
    variant === 'completed'
        ? '301:any:6'
        : variant === 'reservation-after-output'
          ? '301:any:16'
          : variant === 'known-future'
            ? '101:any:10'
            : variant === 'known-future-literal'
              ? '101:77:10'
              : variant === 'filter'
                ? '10210:any:1'
                : variant === 'unknown'
                  ? '101:any:9'
                  : variant === 'literal-unknown'
                    ? '101:9007199254740993:9'
                    : variant === 'single'
                      ? '101:any:2'
                      : '101:any:6'
const args =
    command === 'contribute'
        ? variant === 'known-mixed'
            ? ['0', '0', '101:77:10', '101:any:5']
            : variant === 'pool'
              ? ['0', '0', '101:any:2', '101:9007199254740993:2', '101:any:1']
              : variant === 'order'
                ? ['0', '0', '101:any:3', '101:9007199254740993:5']
                : variant === 'mixed-unknown'
                  ? ['0', '0', '101:9007199254740993:9', '101:any:4']
                  : ['0', '0', ref]
        : command === 'blend'
          ? variant === 'known-mixed'
              ? ['101:77:10', '101:any:5']
              : [ref]
          : [
                variant === 'reservation-after-output' ? 'ship' : 'warehouse',
                '2',
                ref,
                ...(variant === 'filter'
                    ? ['--modules', '[{"type":1,"installed":{"item_id":10100,"stats":8}}]']
                    : []),
            ]
await module.SUBCOMMAND.build({entityType: 'ship', entityId: 1n}).parseAsync(args, {from: 'user'})
assert.ok(submitted)
if (variant === 'completed') assert.equal(String(submitted.actions?.[0].name), 'resolve')
const action =
    command === 'contribute' || variant === 'completed'
        ? submitted.actions.at(-1)
        : (submitted.action ?? submitted.actions[0])
const data = action.decodeData(sl.server.abi)
const selected =
    command === 'contribute' ? data.bundle : command === 'blend' ? data.inputs : data.items
if (variant === 'filter') {
    assert.equal(String(selected[0].entity_id), '8')
    assert.equal(String(selected[0].modules[0].installed.stats), '8')
} else
    assert.deepEqual(
        selected.map((item) => [String(item.stats), Number(item.quantity)]),
        variant === 'reservation-after-output'
            ? [['10', 16]]
            : variant === 'completed'
              ? [
                    ['10', 5],
                    ['20', 1],
                ]
              : variant === 'known-mixed'
                ? [
                      ['77', 10],
                      ['9007199254740993', 5],
                  ]
                : variant === 'known-future-literal'
                  ? [['77', 10]]
                  : variant === 'pool'
                    ? [['9007199254740993', 5]]
                    : variant === 'order'
                      ? [
                            ['2', 3],
                            ['9007199254740993', 5],
                        ]
                      : variant === 'literal-unknown'
                        ? [['9007199254740993', 9]]
                        : [
                              ['9007199254740993', 5],
                              ['2', 1],
                          ]
    )
if (command === 'load') assert.deepEqual(calls, [2n, 1n])
if (command === 'unload') assert.deepEqual(calls, [2n, 1n])
