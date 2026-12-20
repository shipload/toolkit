import {strict as assert} from 'node:assert'
import {mock} from 'bun:test'
import {ServerTypes, TaskType} from '@shipload/sdk'

let networkAttempts = 0
globalThis.fetch = (() => {
    networkAttempts++
    throw new Error('Unexpected network access')
}) as typeof fetch
const client = await import('../../src/lib/client')
const session = await import('../../src/lib/session')
const snapshot = await import('../../src/lib/snapshot')
const projection = await import('../../src/lib/cargo-projection')
const resolve = await import('../../src/lib/resolve-prompt')
const wait = await import('../../src/lib/wait')
const storage = await import('../../src/lib/depot-storage')
const mode = process.argv[2]
const built: {kind: string; items: any[]}[] = []
let submitted: any[] = []
let locker = [
    {item_id: 101, stats: 9n, quantity: 4, modules: []},
    {item_id: 101, stats: 2n, quantity: 7, modules: []},
]
const cargo = Array.from({length: 34}, (_, i) => ({
    item_id: i === 33 ? 102 : 101,
    stats: BigInt(i + 1),
    quantity: 1,
    modules: [],
}))
if (mode === 'collision')
    locker = [
        {
            item_id: 101,
            stats: 9n,
            quantity: 1,
            modules: [{type: 1, installed: {item_id: 1, stats: 20n}}],
            sequence_id: 11n,
        },
        {
            item_id: 101,
            stats: 9n,
            quantity: 1,
            modules: [{type: 1, installed: {item_id: 1, stats: 30n}}],
            sequence_id: 12n,
        },
    ] as typeof locker
if (mode === 'short') locker = [{item_id: 101, stats: 9n, quantity: 3, modules: []}]
if (mode === 'reorder')
    locker = [
        {item_id: 101, stats: 10n, quantity: 5, modules: []},
        {item_id: 101, stats: 20n, quantity: 5, modules: []},
    ]
if (mode === 'ties')
    locker = [
        {item_id: 101, stats: 20n, quantity: 5, modules: []},
        {item_id: 101, stats: 10n, quantity: 5, modules: []},
    ]
if (mode === 'duplicate') locker = [{item_id: 101, stats: 9n, quantity: 8, modules: []}]
if (mode === 'pool') locker = [{item_id: 101, stats: 9007199254740993n, quantity: 8, modules: []}]
if (mode === 'landed') locker = [{item_id: 101, stats: 9n, quantity: 2, modules: []}]
if (mode === 'take-many')
    locker = Array.from({length: 33}, (_, i) => ({
        item_id: 101,
        stats: BigInt(i + 1),
        quantity: 1,
        modules: [],
    }))
const landed =
    mode === 'landed'
        ? [
              {
                  cargo: [
                      {item_id: 101, stats: 9n, quantity: 3, modules: []},
                      {item_id: 101, stats: 9n, quantity: 1, modules: [], entity_id: 12n},
                  ],
              },
          ]
        : []
const messages: string[] = []
console.log = (...args: unknown[]) => {
    messages.push(args.join(' '))
}
const fake = {
    entities: {getDepot: async () => ({rows: locker})},
    actions: {
        depottake: (_ship: unknown, _depot: unknown, items: any[]) => {
            const action = {kind: 'take', items}
            built.push(action)
            return action
        },
        depotstore: (_ship: unknown, _depot: unknown, items: any[]) => {
            const action = {kind: 'store', items}
            built.push(action)
            return action
        },
    },
}
mock.module('../../src/lib/client', () => ({
    ...client,
    getShipload: async () => {
        if (mode === 'invalid') throw new Error('source read before validation')
        return fake
    },
}))
mock.module('../../src/lib/session', () => ({
    ...session,
    getAccountName: () => 'alice',
    transact: async ({actions}: {actions: any[]}) => {
        submitted = actions
        return {status: 'handed-off'}
    },
}))
mock.module('../../src/lib/snapshot', () => ({
    ...snapshot,
    getEntityInfo: async () => ({type: mode === 'store-wrong' ? 'ship' : 'depot'}),
    getEntitySnapshot: async () => ({
        type: mode === 'store-wrong-actor' ? 'warehouse' : 'ship',
        cargo:
            mode === 'store-mixed'
                ? [{item_id: 101, stats: 20n, quantity: 5, modules: []}]
                : mode === 'store-short'
                  ? [{item_id: 301, stats: 10n, quantity: 10, modules: []}]
                  : mode === 'skipped'
                    ? cargo.slice(0, 2)
                    : cargo,
        lanes:
            mode === 'store-completed'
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
                                      cargo: [cargo[0]],
                                      couplings: [],
                                  },
                              ],
                          },
                      }),
                  ]
                : [],
        holds: [],
    }),
}))
mock.module('../../src/lib/cargo-projection', () => ({
    ...projection,
    projectCargoFromSnapshot: () =>
        mode === 'store-mixed'
            ? [
                  {item_id: 101, stats: 10n, quantity: 5, modules: []},
                  {item_id: 101, stats: 20n, quantity: 5, modules: []},
              ]
            : cargo,
}))
mock.module('../../src/lib/resolve-prompt', () => ({
    ...resolve,
    landedDepositContext: async () => ({
        landed,
        site: {type: mode === 'take-wrong' ? 'ship' : 'depot'},
    }),
    withLandedCargo: (rows: unknown) => rows,
    bundleDepositResolve: (_ctx: unknown, action: unknown) => ({
        actions: mode === 'landed' ? [{kind: 'resolve'}, action] : [action],
        resolved: mode === 'landed' ? ['ship 2'] : [],
    }),
    bundleWithSenderResolve: async (_id: unknown, action: unknown) => ({
        actions: mode === 'store-completed' ? [{kind: 'resolve'}, action] : [action],
        resolved: [],
    }),
}))
mock.module('../../src/lib/wait', () => ({...wait, maybeAwaitAndPrint: async () => {}}))
mock.module('../../src/lib/depot-storage', () => ({
    ...storage,
    depotAllowanceRefusal: () => undefined,
}))
const {STORE_SUBCOMMAND, TAKE_SUBCOMMAND} = await import('../../src/commands/action/depot-cargo')
const taking = [
    'take',
    'collision',
    'landed',
    'take-many',
    'invalid',
    'pool',
    'short',
    'unknown',
    'reorder',
    'duplicate',
    'take-wrong',
    'ties',
].includes(mode)
const command = (taking ? TAKE_SUBCOMMAND : STORE_SUBCOMMAND).build({
    entityType: 'ship',
    entityId: mode === 'store-short' ? 7n : 1n,
})
await command.parseAsync(
    taking
        ? mode === 'ties'
            ? ['3', '101:any:8']
            : mode === 'duplicate'
              ? ['3', '101:9:2', '101:9:3']
              : mode === 'reorder'
                ? ['3', '101:any:5', '101:10:5']
                : mode === 'unknown'
                  ? ['3', '101:best(madeup):1']
                  : mode === 'short'
                    ? ['3', '101:any:2', '101:any:2']
                    : mode === 'pool'
                      ? ['3', '101:any:2', '101:9007199254740993:3', '101:any:3']
                      : [
                            '3',
                            mode === 'invalid'
                                ? '101:bad:3'
                                : mode === 'take'
                                  ? '101:any:9'
                                  : '101:any:all',
                        ]
        : mode === 'store-mixed'
          ? ['3', '101:10:5', '101:any:5']
          : mode === 'store-completed' || mode === 'store-wrong' || mode === 'store-wrong-actor'
            ? ['3', '101:any:2']
            : mode === 'store-short'
              ? ['3', '301:any:20']
              : [
                    '3',
                    '--all',
                    '--except',
                    '102',
                    ...(mode === 'auto' ? ['--shuttled-by', 'auto'] : []),
                ],
    {from: 'user'}
)
assert.equal(networkAttempts, 0)
if (mode === 'ties')
    assert.deepEqual(
        submitted[0].items.map((item: any) => [String(item.stats), Number(item.quantity)]),
        [
            ['10', 5],
            ['20', 3],
        ]
    )
if (mode === 'take')
    assert.deepEqual(
        built[0].items.map((row) => [String(row.stats), Number(row.quantity)]),
        [
            ['2', 7],
            ['9', 2],
        ]
    )
if (mode === 'pool')
    assert.deepEqual(
        built[0].items.map((row) => [String(row.stats), Number(row.quantity)]),
        [['9007199254740993', 8]]
    )
if (mode === 'reorder')
    assert.deepEqual(
        built[0].items.map((row) => [String(row.stats), Number(row.quantity)]),
        [
            ['20', 5],
            ['10', 5],
        ]
    )
if (mode === 'collision')
    assert.deepEqual(
        built[0].items.map((row) => String(row.entity_id)),
        ['11', '12']
    )
if (mode === 'collision')
    assert.deepEqual(
        built[0].items.map((row) => String(row.modules[0].installed.stats)),
        ['20', '30']
    )
if (mode === 'landed') {
    assert.equal(submitted[0].kind, 'resolve')
    assert.deepEqual(
        built[0].items.map((row) => [Number(row.quantity), row.entity_id?.toString()]),
        [
            [5, undefined],
            [1, '12'],
        ]
    )
}
if (mode === 'take-many' || mode === 'store')
    assert.deepEqual(
        built.map((action) => action.items.length),
        [32, 1]
    )
if (mode === 'skipped') {
    assert.equal(built[0].items.length, 2)
    assert.ok(messages.some((message) => message.includes('Skipped cargo not available now:')))
}
if (mode === 'store-completed') assert.equal(submitted[0].kind, 'resolve')
if (mode === 'store-mixed')
    assert.deepEqual(
        built[0].items.map((item) => [String(item.stats), Number(item.quantity)]),
        [
            ['10', 5],
            ['20', 5],
        ]
    )
assert.equal(
    submitted.length,
    built.length + (mode === 'landed' || mode === 'store-completed' ? 1 : 0)
)
