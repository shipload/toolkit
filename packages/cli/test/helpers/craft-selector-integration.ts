import {strict as assert} from 'node:assert'
import {mock} from 'bun:test'
import {encodeStats, ServerTypes, TaskType} from '@shipload/sdk'

const [commandName, source, variant] = process.argv.slice(2)
globalThis.fetch = (() => {
    throw new Error('Unexpected network access')
}) as typeof fetch
const client = await import('../../src/lib/client')
const snapshot = await import('../../src/lib/snapshot')
const cargoProjection = await import('../../src/lib/cargo-projection')
const projection = await import('../../src/lib/projection')
const session = await import('../../src/lib/session')
const estimate = await import('../../src/lib/estimate')
const resolve = await import('../../src/lib/resolve-prompt')
const upgrade = await import('../../src/lib/upgrade')
const wait = await import('../../src/lib/wait')
const candidates = await import('../../src/lib/shuttle-candidates')
const low = encodeStats([200, 0, 0])
const high = encodeStats([500, 0, 0])
const itemId = variant.startsWith('donor')
    ? 10210
    : variant === 'player' || variant === 'mixed-incoming' || variant === 'depot-auto-cap'
      ? 10006
      : 101
const rows =
    variant === 'donor-literal' || variant === 'donor-literal-only'
        ? [
              {item_id: 10003, stats: 1n, quantity: 300, modules: []},
              {item_id: 10006, stats: 2n, quantity: 300, modules: []},
              {
                  item_id: 10210,
                  stats: 42n,
                  quantity: 1,
                  modules: [{type: 1, installed: {item_id: 10100, stats: 8n}}],
                  entity_id: 99n,
              },
          ]
        : variant.startsWith('donor')
          ? [
                {item_id: itemId, stats: low, quantity: 1, modules: [], entity_id: 77n},
                {item_id: itemId, stats: high, quantity: 1, modules: [], entity_id: 78n},
            ]
          : variant === 'depot-auto-cap'
            ? Array.from({length: 34}, (_, index) => ({
                  item_id: itemId,
                  stats: BigInt(index + 1),
                  quantity: index < 2 ? 40 : 35,
                  modules: [],
              }))
            : variant === 'cap' || variant === 'cap-estimate'
              ? Array.from({length: 33}, (_, index) => ({
                    item_id: itemId,
                    stats: BigInt(index + 1),
                    quantity: 1,
                    modules: [],
                }))
              : [
                    {
                        item_id: itemId,
                        stats: low,
                        quantity: variant === 'player' ? 400 : 5,
                        modules: [],
                    },
                    {
                        item_id: itemId,
                        stats: high,
                        quantity: variant === 'player' ? 300 : 3,
                        modules: [],
                    },
                ]
if (variant === 'pool') rows[1].quantity = 0
if (variant === 'completed') rows[0].quantity = 5
if (variant === 'mixed-incoming') {
    Object.assign(rows[0], {stats: 20n, quantity: 300})
    rows[1].quantity = 0
}
if (variant === 'donor-equipped' || variant === 'donor-none') {
    Object.assign(rows[0], {modules: [{type: 1, installed: {item_id: 10100, stats: 8n}}]})
    if (variant === 'donor-none')
        Object.assign(rows[1], {modules: [{type: 1, installed: {item_id: 10100, stats: 8n}}]})
}
const fakeSnapshot = {
    type: variant === 'wrong-actor' ? 'warehouse' : 'ship',
    owner: 'alice',
    coordinates: {x: 0n, y: 0n},
    cargo: rows,
    holds: [],
    lanes:
        variant === 'future' || variant === 'completed'
            ? [
                  ServerTypes.lane.from({
                      lane_key: 0,
                      schedule: {
                          started: '2026-01-01T00:00:00.000',
                          tasks: [
                              {
                                  type: TaskType.LOAD,
                                  duration: variant === 'completed' ? 300 : 9999999,
                                  cancelable: 0,
                                  cargo: [
                                      {
                                          item_id: itemId,
                                          stats: variant === 'completed' ? low : 77,
                                          quantity: variant === 'completed' ? 3 : 99,
                                          modules: [],
                                      },
                                  ],
                                  couplings: [],
                              },
                          ],
                      },
                  }),
              ]
            : [],
    modules: [],
    builder_lanes: [],
    generator: {capacity: 10000n, recharge: 1n},
}
const fakeEntity = {
    id: 1n,
    type: variant === 'wrong-actor' ? 'warehouse' : 'ship',
    item_id: 10210,
    holds: [],
    lanes: [],
    modules: [],
}
const built: {name: string; args: unknown[]}[] = []
let submitted: {action?: (typeof built)[number]; actions?: typeof built} | undefined
const action =
    (name: string) =>
    (...args: unknown[]) => {
        const entry = {name, args}
        built.push(entry)
        return entry
    }
const fakeSl = {
    entities: {getDepot: async () => ({rows})},
    actions: {
        craft: action('craft'),
        craftjob: action('craftjob'),
        upgrade: action('upgrade'),
        buildjob: action('buildjob'),
        depottake: action('depottake'),
        load: action('load'),
    },
    shuttle: {
        craft: async () => ({options: []}),
        build: async () => ({options: []}),
        take: async () =>
            variant === 'cap-estimate' || variant === 'depot-auto-cap'
                ? {blocked: {reason: 'quote blocker'}, options: []}
                : {options: [{start: new Date(), finish: new Date()}]},
    },
}
mock.module('../../src/lib/client', () => ({
    ...client,
    server: {
        readonly: async (method: string) =>
            method === 'getrecipe'
                ? {
                      recipes:
                          variant === 'player' ||
                          variant === 'mixed-incoming' ||
                          variant === 'depot-auto-cap'
                              ? [{inputs: [{item_id: 10006, quantity: 600}]}]
                              : [],
                  }
                : fakeEntity,
    },
    getShipload: async () => fakeSl,
}))
mock.module('../../src/lib/snapshot', () => ({
    ...snapshot,
    getEntitySnapshot: async () => fakeSnapshot,
    getEntityInfo: async (id: bigint) => ({
        ...fakeEntity,
        id,
        type:
            id === 2n && source === 'warehouse'
                ? 'warehouse'
                : id === 2n && commandName === 'craftjob' && variant !== 'wrong-target'
                  ? 'workshop'
                  : id === 2n && commandName === 'buildjob' && variant !== 'wrong-target'
                    ? 'builddock'
                    : fakeEntity.type,
    }),
    entityInfoToSnapshot: (info: typeof fakeEntity) => ({...fakeSnapshot, type: info.type}),
}))
mock.module('../../src/lib/cargo-projection', () => ({
    ...cargoProjection,
    projectCargoFromSnapshot: () =>
        variant === 'mixed-incoming'
            ? [...rows, {item_id: 10006, stats: 10n, quantity: 300, modules: []}]
            : variant === 'future'
              ? [...rows, {item_id: itemId, stats: 77n, quantity: 99, modules: []}]
              : rows,
}))
mock.module('../../src/lib/projection', () => ({
    ...projection,
    projectRemainingSnapshotAt: () => ({energy: 10000}),
}))
mock.module('../../src/lib/session', () => ({
    ...session,
    getAccountName: () => 'alice',
    transact: async (arg: typeof submitted) => {
        submitted = arg
        return {}
    },
}))
mock.module('../../src/lib/estimate', () => ({
    ...estimate,
    buildIncomingSources: async () => [],
    estimateCraft: async () => ({
        duration_s: 10,
        energy_cost: 0,
        cargo_delta: {},
        feasibility: {ok: true, issues: []},
        with_recharge: false,
    }),
}))
mock.module('../../src/lib/resolve-prompt', () => ({
    ...resolve,
    landedDepositContext: async () => ({
        site: {type: 'depot', coordinates: {x: 0n, y: 0n}},
        landed: [],
    }),
    bundleDepositResolve: (_ctx: unknown, entry: unknown) => ({actions: [entry], resolved: []}),
    bundleWithSenderResolve: async (_id: unknown, entry: unknown) => ({
        actions: variant === 'completed' ? [{name: 'resolve', args: []}, entry] : [entry],
        resolved: [],
    }),
}))
mock.module('../../src/lib/upgrade', () => ({
    ...upgrade,
    requireUpgradeRecipe: () => ({}),
    requireEligibleSource: () => {},
    validateUpgradeInputs: () => {},
    upgradeInputMass: () => 4,
    upgradeIssues: () => [],
}))
mock.module('../../src/lib/shuttle-candidates', () => ({
    ...candidates,
    resolveShuttleCandidatePool: async () => [],
}))
mock.module('../../src/lib/wait', () => ({...wait, maybeAwaitAndPrint: async () => {}}))
const lines: string[] = []
console.log = (...args: unknown[]) => {
    lines.push(args.join(' '))
}
const module = await import(`../../src/commands/action/${commandName}`)
const prefix =
    commandName === 'craft'
        ? [
              variant === 'player' || variant === 'mixed-incoming' || variant === 'depot-auto-cap'
                  ? '10101'
                  : '10003',
              variant === 'donor-quantity' || variant === 'depot-auto-cap' ? '2' : '1',
          ]
        : commandName === 'craftjob'
          ? [
                '2',
                variant === 'mixed-incoming' || variant === 'depot-auto-cap' ? '10101' : '10003',
                variant === 'donor-quantity' || variant === 'depot-auto-cap' ? '2' : '1',
            ]
          : ['2', '10211']
const selection = `${itemId}:${variant === 'best' ? 'best(STR)' : 'any'}:${variant === 'depot-auto-cap' ? '1200' : variant === 'all' ? 'all' : variant === 'cap' || variant === 'cap-estimate' ? '33' : variant === 'donor-multiple' ? '2' : variant === 'donor-quantity' || variant === 'donor-equipped' || variant === 'donor-none' ? '1' : variant === 'player' ? '600' : variant === 'best' ? '2' : '6'}`
const args = [
    ...prefix,
    ...(variant === 'mixed-incoming'
        ? ['10006:10:300', '10006:any:300']
        : variant === 'donor-literal'
          ? ['10003:any:300', '10006:any:300', '10210:42:1']
          : variant === 'donor-literal-only'
            ? ['10003:1:300', '10006:2:300', '10210:42:1']
            : variant === 'pool'
              ? [`${itemId}:any:2`, `${itemId}:${low}:2`, `${itemId}:any:1`]
              : [variant === 'literal-estimate' ? `${itemId}:${low}:5` : selection]),
    ...(source === 'hold' ? [] : ['--from', `${source}:${source === 'warehouse' ? '2' : '3'}`]),
    ...(['estimate', 'literal-estimate', 'cap-estimate', 'depot-auto-cap'].includes(variant)
        ? ['--estimate']
        : []),
    ...(variant === 'depot-auto-cap' ? ['--auto-recharge'] : []),
]
await module.SUBCOMMAND.build({entityType: 'ship', entityId: 115n}).parseAsync(args, {from: 'user'})
if (variant === 'cap') throw new Error('cap did not refuse before transact')
if (variant === 'literal-estimate') {
    assert.ok(lines.every((line) => !line.startsWith('Inputs:')))
} else if (variant === 'estimate') {
    assert.ok(lines.includes(`Inputs: 101:${low}:5 101:${high}:1`))
} else {
    assert.ok(submitted, 'transaction was not submitted')
    const actions = submitted.actions ?? [submitted.action]
    if (variant === 'completed') assert.equal(actions[0]?.name, 'resolve')
    const chosen = actions.find((entry) => entry?.name === commandName)
    assert.ok(chosen, 'submitted action was not found')
    if (variant === 'player') {
        const take = actions.find((entry) => entry?.name === 'depottake')
        assert.ok(take)
        assert.equal(take.args[1], 3n)
        assert.deepEqual(
            (take.args[2] as any[]).map((item) => [String(item.stats), Number(item.quantity)]),
            [
                [String(low), 400],
                [String(high), 200],
            ]
        )
    }
    const payload = chosen.args[commandName === 'craftjob' ? 4 : 3] as any
    const items =
        commandName === 'craftjob' || commandName === 'buildjob' ? payload[0].items : payload
    assert.deepEqual(
        items.map((entry: any) => [String(entry.stats), Number(entry.quantity)]),
        variant === 'mixed-incoming'
            ? [
                  ['10', 300],
                  ['20', 300],
              ]
            : variant === 'pool'
              ? [[String(low), 5]]
              : variant === 'donor-equipped'
                ? [[String(high), 1]]
                : variant === 'best'
                  ? [[String(high), 2]]
                  : variant === 'all'
                    ? [
                          [String(low), 5],
                          [String(high), 3],
                      ]
                    : variant === 'player'
                      ? [
                            [String(low), 400],
                            [String(high), 200],
                        ]
                      : [
                            [String(low), 5],
                            [String(high), 1],
                        ]
    )
}
