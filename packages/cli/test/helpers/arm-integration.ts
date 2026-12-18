import {strict as assert} from 'node:assert'
import {mock} from 'bun:test'
import {ServerTypes, TaskType} from '@shipload/sdk'
import {getLocalShipload} from './shipload'

globalThis.fetch = (() => {
    throw new Error('Unexpected network access')
}) as typeof fetch
const scenario = process.argv[2]
const now = Date.now()
const task = (type: number, duration: number, coordinates?: {x: number; y: number}) => ({
    type,
    duration,
    cancelable: 0,
    cargo: [],
    couplings: [],
    coordinates,
})
const lane = (key: number, tasks: ReturnType<typeof task>[]) => ({
    lane_key: key,
    schedule: {started: new Date(now).toISOString().slice(0, 23), tasks},
})
const base = {
    owner: 'alice',
    entity_name: '',
    cargomass: 0,
    cargo: [],
    gatherer_lanes: [],
    crafter_lanes: [],
    builder_lanes: [],
    loader_lanes: [],
    holds: [],
    lanes: [],
    projected_at: new Date(now).toISOString().slice(0, 23),
}
const ship = ServerTypes.entity_info.from({
    ...base,
    type: 'ship',
    id: 1,
    item_id: 10210,
    coordinates: {x: 1, y: 2, z: 50},
    cargo: [{item_id: 10103, stats: 42, quantity: 1, modules: []}],
    modules: [{type: 0, installed: {item_id: 10110, stats: 0}}],
    builder_lanes: [{slot_index: 0, speed: 1, drain: 0, output_pct: 100}],
    lanes: [
        lane(0, [task(TaskType.TRAVEL, 3600, {x: 4, y: 5})]),
        ...(scenario === 'estimate-move' ? [] : [lane(255, [task(TaskType.RECHARGE, 7200)])]),
    ],
})
const structure = ServerTypes.entity_info.from({
    ...base,
    type: 'warehouse',
    id: 2,
    item_id: 11202,
    coordinates: {x: 4, y: 5},
    modules: [
        {
            type: 0,
            ...(scenario === 'estimate-remove' ? {installed: {item_id: 10103, stats: 42}} : {}),
        },
        {type: 0},
        {type: 0},
        {type: 0},
        {type: 0},
    ],
})
const snapshot = await import('../../src/lib/snapshot')
const config = await import('../../src/lib/config')
const client = await import('../../src/lib/client')
const session = await import('../../src/lib/session')
let calls = 0
mock.module('../../src/lib/snapshot', () => ({
    ...snapshot,
    getEntityInfo: async (id: bigint) => (id === 1n ? ship : structure),
}))
mock.module('../../src/lib/config', () => ({...config, loadConfiguredActor: () => 'alice'}))
mock.module('../../src/lib/client', () => ({
    ...client,
    getShipload: async () => getLocalShipload(),
}))
mock.module('../../src/lib/session', () => ({
    ...session,
    transact: async ({action}: {action: any}) => {
        calls++
        assert.equal(action.name.toString(), 'arminstall')
        const data = action.decodeData(getLocalShipload().server.abi)
        assert.equal(String(data.ship_id), '1')
        assert.equal(String(data.structure_id), '2')
        assert.equal(Number(data.modules[0].module_ref.item_id), 10103)
        return {
            status:
                scenario === 'handed-off'
                    ? 'handed-off'
                    : scenario === 'refused'
                      ? 'refused'
                      : 'submitted',
        }
    },
}))
const {INSTALL, REMOVE} = await import('../../src/commands/action/arm')
const output: string[] = []
console.log = (...args) => {
    output.push(args.join(' '))
}
await (scenario === 'estimate-remove' ? REMOVE : INSTALL)
    .build({entityType: 'ship', entityId: 1n})
    .parseAsync(
        [
            '2',
            scenario === 'estimate-remove' ? '0' : '0:10103:42',
            ...(scenario.startsWith('estimate') ? ['--estimate'] : []),
        ],
        {from: 'user'}
    )
if (scenario.startsWith('estimate')) {
    assert.equal(calls, 0)
    assert.match(
        output.join(' '),
        scenario === 'estimate-move' ? /starts in (59m|1h)/ : /starts in (1h 59m|2h)/
    )
    assert.doesNotMatch(output.join(' '), /NaN/)
} else {
    assert.equal(calls, 1)
    assert.equal(
        output.some((line) => line.includes('Estimated task window')),
        scenario !== 'handed-off' && scenario !== 'refused'
    )
}
