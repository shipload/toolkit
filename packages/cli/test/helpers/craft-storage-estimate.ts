import {strict as assert} from 'node:assert'
import {mock} from 'bun:test'

globalThis.fetch = (() => {
    throw new Error('Unexpected network access')
}) as typeof fetch
const client = await import('../../src/lib/client')
const snapshot = await import('../../src/lib/snapshot')
const session = await import('../../src/lib/session')
const estimate = await import('../../src/lib/estimate')
const storage = await import('../../src/lib/storage-source')
const mode = process.argv[2]
let estimates = 0
const resolved = [{itemId: 301, stackId: 12n, quantity: 4, modules: []}]
const entity = {holds: [], lanes: [], modules: [{installed: {item_id: 10104}}]}
const snap = {owner: 'alice', coordinates: {x: 0n, y: 0n}}
const fakeSl = {
    shuttle: {
        take: async () =>
            mode === 'depot-ok'
                ? {
                      options: [
                          {
                              start: new Date('2026-01-01T00:00:00Z'),
                              finish: new Date('2026-01-01T00:01:00Z'),
                          },
                      ],
                  }
                : {options: [], blocked: {reason: 'Depot bays are booked'}},
    },
}
mock.module('../../src/lib/client', () => ({
    ...client,
    server: {readonly: async (method: string) => (method === 'getrecipe' ? {recipes: []} : entity)},
    getShipload: async () => fakeSl,
}))
mock.module('../../src/lib/snapshot', () => ({...snapshot, getEntitySnapshot: async () => snap}))
mock.module('../../src/lib/session', () => ({...session, getAccountName: () => 'alice'}))
mock.module('../../src/lib/estimate', () => ({
    ...estimate,
    buildIncomingSources: async () => [],
    pickCrafterLane: () => ({speed: 100}),
    estimateCraft: async () => {
        estimates++
        return {
            duration_s: 10,
            energy_cost: 0,
            cargo_delta: {},
            feasibility: {ok: true, issues: []},
            with_recharge: false,
        }
    },
}))
mock.module('../../src/lib/storage-source', () => ({
    ...storage,
    depotDependencies: () => ({}),
    prepareDepotSource: async () => ({inputs: resolved, actions: []}),
    prepareWarehouseSource: async () => ({
        inputs: resolved,
        actions: [],
        warehouse: {holds: [{kind: 'full-lock'}]},
    }),
}))
const lines: string[] = []
console.log = (...args: unknown[]) => {
    lines.push(args.join(' '))
}
const {SUBCOMMAND} = await import('../../src/commands/action/craft')
await SUBCOMMAND.build({entityType: 'ship', entityId: 1n}).parseAsync(
    [
        '10003',
        '1',
        '301:12:4',
        '--from',
        mode.startsWith('depot') ? 'depot:3' : 'warehouse:3',
        '--estimate',
    ],
    {from: 'user'}
)
if (mode === 'depot') {
    assert.equal(estimates, 0)
    assert.match(lines.join('\n'), /Take blocked: Depot bays are booked/)
} else if (mode === 'depot-ok') {
    assert.equal(estimates, 1)
    assert.match(lines.join('\n'), /Craft: .* to /)
    assert.match(lines.join('\n'), /Take: .* to /)
} else {
    assert.equal(estimates, 1)
    assert.match(lines.join('\n'), /Craft starts after the warehouse load completes\./)
    assert.doesNotMatch(lines.join('\n'), /Take: /)
}
