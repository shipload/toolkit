import {strict as assert} from 'node:assert'
import {mock, spyOn} from 'bun:test'
import {Action, PrivateKey} from '@wharfkit/antelope'
import {Session} from '@wharfkit/session'
import {ServerContract} from '@shipload/sdk'

let networkAttempts = 0
globalThis.fetch = (() => {
    networkAttempts++
    throw new Error('Unexpected network access in cargo move test')
}) as typeof fetch

const outcome = process.argv[2]
const blend = process.argv[4] === 'blend'
const all = process.argv[5] === 'all'
const packed = process.argv[5] === 'packed'
const selector = process.argv[5] === 'selector' || process.argv[5] === 'best' || all || packed
const best = process.argv[5] === 'best'
const moduleFilter = process.argv[6] === 'modules'
const unloading = process.argv[7] === 'unload'
const client = await import('../../src/lib/client')
const config = await import('../../src/lib/config')
const snapshot = await import('../../src/lib/snapshot')
const resolve = await import('../../src/lib/resolve-prompt')
const signing = await import('../../src/lib/auth/signing-link')
const projection = await import('../../src/lib/cargo-projection')
const active = {
    actor: 'alice',
    permission: outcome === 'handed-off' ? 'limited' : 'active',
    privateKey: String(PrivateKey.generate('K1')),
    source: 'test',
    autoResolve: false,
    indexerUrl: '',
    gameContract: 'eon.shipload',
    platformContract: 'nex.shipload',
    atomicAssetsContract: 'atomicassets',
    fundContract: 'fnd.shipload',
    collection: 'shipload',
    track: {defaultSort: 'type+id', defaultTypeFilter: 'all', defaultStatusFilter: 'all'},
}
const action = Action.from({
    account: outcome === 'handed-off' ? 'atomicassets' : 'eon.shipload',
    name: 'load',
    authorization: [],
    data: '',
})
const entity = ServerContract.Types.entity_info.from({
    projected_at: 0,
    type: 'ship',
    id: 1,
    owner: 'alice',
    entity_name: '',
    coordinates: {x: 0, y: 0, z: 0},
    item_id: 10210,
    cargomass: 0,
    cargo: all
        ? [{item_id: 301, stats: 10, quantity: 5, modules: []}]
        : packed
          ? [
                {
                    item_id: 10210,
                    stats: 10,
                    quantity: 1,
                    modules: [{type: 1, installed: {item_id: 10100, stats: 8}}],
                    entity_id: 7,
                },
            ]
          : selector
            ? [
                  {item_id: 101, stats: 10, quantity: 5, modules: []},
                  {item_id: 101, stats: 20, quantity: 5, modules: []},
              ]
            : [],
    modules: [],
    gatherer_lanes: [],
    crafter_lanes: [],
    builder_lanes: [],
    loader_lanes: [],
    holds: [],
    lanes: [
        {
            lane_key: 0,
            schedule: {
                started: new Date().toISOString().slice(0, 23),
                tasks: [{type: 5, duration: 300, cancelable: 0, cargo: [], couplings: []}],
            },
        },
    ],
})
let fetches = 0
let resolves = 0
mock.module('../../src/lib/config', () => ({...config, loadConfig: () => active}))
mock.module('../../src/lib/client', () => ({
    ...client,
    getShipload: async () => ({
        entities: {
            getDepot: async () => ({rows: [{item_id: 301, stats: 10, quantity: 100, modules: []}]}),
        },
        actions: {
            load: () => action,
            unload: () => action,
            blend: () => action,
            resolve: () => {
                resolves++
                return action
            },
        },
    }),
}))
mock.module('../../src/lib/snapshot', () => ({
    ...snapshot,
    getEntityInfo: async () => {
        throw new Error('lookup failed')
    },
    getEntitySnapshot: async (id: bigint) => {
        fetches++
        return {...entity, type: id === 2n && outcome === 'depot-refused' ? 'depot' : 'ship'}
    },
}))
mock.module('../../src/lib/cargo-projection', () => ({
    ...projection,
    projectCargoFromSnapshot: () => [{item_id: 301n, stats: 1000n, quantity: 10n, modules: []}],
}))
mock.module('../../src/lib/resolve-prompt', () => ({
    ...resolve,
    bundleWithSenderResolve: async (_id: unknown, a: unknown) => ({actions: [a], resolved: []}),
    ensureNoPendingResolve: async () => {
        resolves++
    },
}))
mock.module('../../src/lib/auth/signing-link', () => ({
    ...signing,
    buildSigningLink: async () => ({url: 'https://example.com/sign', summary: []}),
}))
spyOn(Session.prototype, 'transact').mockImplementation(async () => {
    if (outcome === 'refused' || outcome === 'depot-refused') {
        const message =
            outcome === 'refused'
                ? 'active entity must have loaders'
                : 'entities must have the same owner'
        throw {
            response: {
                json: {
                    error: {
                        code: 3050003,
                        name: 'eosio_assert_message_exception',
                        what: 'assertion failure',
                        details: [{message: `assertion failure with message: ${message}`}],
                    },
                },
            },
        }
    }
    return {response: {transaction_id: 'abc', processed: {action_traces: []}}} as never
})
const logs: string[] = []
console.log = (...args: unknown[]) => {
    logs.push(args.join(' '))
}
console.error = (...args: unknown[]) => {
    logs.push(args.join(' '))
}
if (blend) {
    const {SUBCOMMAND} = await import('../../src/commands/action/blend')
    await SUBCOMMAND.build({entityType: 'ship', entityId: 1n}).parseAsync(
        ['301:1000:1', '--wait'],
        {from: 'user'}
    )
    assert.equal(
        logs.some((line) => line.includes('blend is instantaneous')),
        outcome === 'submitted'
    )
    assert.equal(fetches, 1)
} else {
    const {SUBCOMMAND} = await import(
        unloading ? '../../src/commands/action/unload' : '../../src/commands/action/load'
    )
    await SUBCOMMAND.build({entityType: 'ship', entityId: 1n}).parseAsync(
        [
            outcome === 'depot-refused' ? 'depot' : 'ship',
            '2',
            all
                ? '301:any:all'
                : packed
                  ? '10210:any:1'
                  : best
                    ? '101:best(STR):8'
                    : selector
                      ? '101:any:8'
                      : '5:0:1',
            ...(process.argv[3] ? [process.argv[3]] : []),
            ...(moduleFilter ? ['--modules', '[]'] : []),
        ],
        {from: 'user'}
    )
    assert.equal(
        logs.some((line) => line.includes('completes in')),
        outcome === 'submitted'
    )
    assert.equal(fetches, (outcome === 'submitted' ? 1 : 0) + (selector ? 2 : 0))
}
if (outcome === 'refused' && !blend)
    assert.equal(logs.join(' ').split('Install a Shuttle Bay in a compatible slot').length - 1, 1)
assert.equal(resolves, 0)
assert.equal(networkAttempts, 0)
assert.ok(
    outcome === 'refused'
        ? logs.some((line) => line.includes('active entity must have loaders'))
        : outcome === 'handed-off'
          ? logs.some((line) => line.includes('https://example.com/sign'))
          : true
)
process.exitCode = 0

if (selector && !best && !all && !packed) assert.ok(logs.some((line) => line.includes('101:any:8')))
if (best)
    assert.ok(
        logs.some((line) =>
            line.includes(moduleFilter ? "'101:best(STR):8' --modules '[]'" : "'101:best(STR):8'")
        )
    )

if (moduleFilter && !best && outcome !== 'depot-refused') {
    assert.ok(logs.some((line) => line.includes("'101:any:8' --modules '[]'")))
    assert.ok(logs.every((line) => !line.includes('depotstore')))
}

if (outcome === 'depot-refused') assert.ok(logs.some((line) => line.includes('verify its modules')))

if (outcome === 'depot-refused' && unloading)
    assert.ok(logs.some((line) => line.includes('on ship 1')))

if (outcome === 'refused' && !selector && !blend)
    assert.ok(logs.some((line) => line.includes('ship 1 5:0:1`')))

if (outcome === 'refused' || outcome === 'depot-refused')
    assert.ok(logs.some((line) => line.includes('[chain]')))
if (all) {
    const hint = logs.find((line) => line.includes('depotstore')) ?? ''
    const commands = [...hint.matchAll(/`([^`]+)`/g)]
        .map((match) => match[1])
        .filter((entry) => entry.includes('depotstore') || entry.includes('depottake'))
    assert.equal(commands.length, 2)
    for (const command of commands) {
        assert.match(command, /301:10:5/)
        assert.doesNotMatch(command, /301:any|105/)
    }
}

if (selector && !all && !packed && !moduleFilter) {
    const hint = logs.find((line) => line.includes('depotstore')) ?? ''
    const commands = [...hint.matchAll(/`([^`]+)`/g)]
        .map((match) => match[1])
        .filter((entry) => entry.includes('depotstore') || entry.includes('depottake'))
    assert.equal(commands.length, 2)
    const expected = best ? '101:20:5 101:10:3' : '101:10:5 101:20:3'
    for (const command of commands) assert.ok(command.includes(expected))
}
if (packed) assert.ok(logs.every((line) => !line.includes('`shiploadcli ship 1 depotstore')))
