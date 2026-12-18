import {strict as assert} from 'node:assert'
import {mock} from 'bun:test'

globalThis.fetch = (() => {
    throw new Error('Unexpected network access')
}) as typeof fetch
const client = await import('../../src/lib/client')
const snapshot = await import('../../src/lib/snapshot')
const session = await import('../../src/lib/session')
const storage = await import('../../src/lib/storage-source')
const upgrade = await import('../../src/lib/upgrade')
const projection = await import('../../src/lib/projection')
const mode = process.argv[2]
const resolved = [{itemId: 301, stackId: 12n, quantity: 4, modules: []}]
const builder = {
    type: 'ship',
    item_id: 1,
    holds: [],
    lanes: [],
    modules: [{installed: {item_id: 10110}}],
}
const snap = {
    owner: 'alice',
    entity_name: '',
    coordinates: {x: 0n, y: 0n},
    builder_lanes: [{slot_index: 0, speed: 100, drain: 1}],
    modules: builder.modules,
    lanes: [],
    generator: {capacity: 10000n, recharge: 1n},
}
const fakeSl = {
    shuttle: {
        take: async () =>
            mode === 'blocked'
                ? {options: [], blocked: {reason: 'Depot bays are booked'}}
                : {
                      options: [
                          {
                              start: new Date('2026-01-01T00:00:00Z'),
                              finish: new Date('2026-01-01T00:01:00Z'),
                          },
                      ],
                  },
    },
}
mock.module('../../src/lib/client', () => ({
    ...client,
    server: {readonly: async () => builder},
    getShipload: async () => fakeSl,
}))
mock.module('../../src/lib/snapshot', () => ({...snapshot, entityInfoToSnapshot: () => snap}))
mock.module('../../src/lib/session', () => ({...session, getAccountName: () => 'alice'}))
mock.module('../../src/lib/storage-source', () => ({
    ...storage,
    depotDependencies: () => ({}),
    prepareDepotSource: async () => ({inputs: resolved, actions: []}),
}))
mock.module('../../src/lib/upgrade', () => ({
    ...upgrade,
    requireUpgradeRecipe: () => ({}),
    requireEligibleSource: () => {},
    validateUpgradeInputs: () => {},
    upgradeInputMass: () => 4,
    upgradeIssues: () => [],
}))
mock.module('../../src/lib/projection', () => ({
    ...projection,
    projectRemainingSnapshotAt: () => ({energy: 10000}),
}))
const lines: string[] = []
console.log = (...args: unknown[]) => {
    lines.push(args.join(' '))
}
const {SUBCOMMAND} = await import('../../src/commands/action/upgrade')
await SUBCOMMAND.build({entityType: 'ship', entityId: 1n}).parseAsync(
    ['2', '10211', '301:12:4', '--from', 'depot:3', '--estimate'],
    {from: 'user'}
)
if (mode === 'blocked') {
    assert.match(lines.join('\n'), /Take blocked: Depot bays are booked/)
    assert.doesNotMatch(lines.join('\n'), /Duration:/)
} else {
    assert.match(lines.join('\n'), /Take: .* to /)
    assert.match(lines.join('\n'), /Upgrade: .* to /)
}
