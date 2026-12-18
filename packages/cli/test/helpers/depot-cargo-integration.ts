import {strict as assert} from 'node:assert'
import {mock} from 'bun:test'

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
    getEntitySnapshot: async () => ({
        cargo: mode === 'skipped' ? cargo.slice(0, 2) : cargo,
        lanes: [],
        holds: [],
    }),
}))
mock.module('../../src/lib/cargo-projection', () => ({
    ...projection,
    projectCargoFromSnapshot: () => cargo,
}))
mock.module('../../src/lib/resolve-prompt', () => ({
    ...resolve,
    landedDepositContext: async () => ({landed}),
    withLandedCargo: (rows: unknown) => rows,
    bundleDepositResolve: (_ctx: unknown, action: unknown) => ({
        actions: mode === 'landed' ? [{kind: 'resolve'}, action] : [action],
        resolved: mode === 'landed' ? ['ship 2'] : [],
    }),
}))
mock.module('../../src/lib/wait', () => ({...wait, maybeAwaitAndPrint: async () => {}}))
mock.module('../../src/lib/depot-storage', () => ({
    ...storage,
    depotAllowanceRefusal: () => undefined,
}))
const {STORE_SUBCOMMAND, TAKE_SUBCOMMAND} = await import('../../src/commands/action/depot-cargo')
const taking = ['take', 'collision', 'landed', 'take-many', 'invalid'].includes(mode)
const command = (taking ? TAKE_SUBCOMMAND : STORE_SUBCOMMAND).build({
    entityType: 'ship',
    entityId: 1n,
})
await command.parseAsync(
    taking
        ? ['3', mode === 'invalid' ? '101:bad:3' : mode === 'take' ? '101:any:9' : '101:any:all']
        : ['3', '--all', '--except', '102', ...(mode === 'auto' ? ['--shuttled-by', 'auto'] : [])],
    {from: 'user'}
)
assert.equal(networkAttempts, 0)
if (mode === 'take')
    assert.deepEqual(
        built[0].items.map((row) => [String(row.stats), Number(row.quantity)]),
        [
            ['2', 7],
            ['9', 2],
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
assert.equal(submitted.length, built.length + (mode === 'landed' ? 1 : 0))
