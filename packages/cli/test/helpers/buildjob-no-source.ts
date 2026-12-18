import {strict as assert} from 'node:assert'
import {mock} from 'bun:test'

globalThis.fetch = (() => {
    throw new Error('Unexpected network access')
}) as typeof fetch
const client = await import('../../src/lib/client')
const snapshot = await import('../../src/lib/snapshot')
const projection = await import('../../src/lib/cargo-projection')
const session = await import('../../src/lib/session')
const upgrade = await import('../../src/lib/upgrade')
const candidates = await import('../../src/lib/shuttle-candidates')
const wait = await import('../../src/lib/wait')
const calls: {quote?: {sources: {source_id: bigint}[]}; action?: unknown[]; transaction?: unknown} =
    {}
const action = {name: 'buildjob'}
mock.module('../../src/lib/client', () => ({
    ...client,
    server: {readonly: async () => ({item_id: 10210})},
    getShipload: async () => ({
        shuttle: {
            build: async (req: {sources: {source_id: bigint}[]}) => {
                calls.quote = req
                return {auto: {shuttledBy: '9'}, options: []}
            },
        },
        actions: {
            buildjob: (...args: unknown[]) => {
                calls.action = args
                return action
            },
        },
    }),
}))
mock.module('../../src/lib/snapshot', () => ({
    ...snapshot,
    entityInfoToSnapshot: () => ({owner: 'alice', coordinates: {x: 0n, y: 0n}}),
}))
mock.module('../../src/lib/cargo-projection', () => ({
    ...projection,
    projectCargoFromSnapshot: () => [{item_id: 301, stats: 12, quantity: 4, modules: []}],
}))
mock.module('../../src/lib/upgrade', () => ({
    ...upgrade,
    requireUpgradeRecipe: () => ({}),
    requireEligibleSource: () => {},
    validateUpgradeInputs: () => {},
}))
mock.module('../../src/lib/session', () => ({
    ...session,
    getAccountName: () => 'alice',
    transact: async (arg: unknown) => {
        calls.transaction = arg
        return {}
    },
}))
mock.module('../../src/lib/shuttle-candidates', () => ({
    ...candidates,
    resolveShuttleCandidatePool: async () => [],
}))
mock.module('../../src/lib/wait', () => ({...wait, maybeAwaitAndPrint: async () => {}}))
const {SUBCOMMAND} = await import('../../src/commands/action/buildjob')
await SUBCOMMAND.build({entityType: 'ship', entityId: 1n}).parseAsync(
    ['2', '10211', '301:12:4', '--shuttled-by', 'auto'],
    {from: 'user'}
)
assert.equal(calls.quote?.sources[0].source_id, 1n)
assert.deepEqual(
    (calls.action?.[3] as {source_id: bigint}[]).map((s) => s.source_id),
    [1n]
)
assert.equal(calls.action?.[4], 9n)
assert.deepEqual(calls.transaction, {action})
