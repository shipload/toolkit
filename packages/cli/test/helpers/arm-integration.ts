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
    type: scenario === 'selector-wrong-actor' ? 'warehouse' : 'ship',
    id: 1,
    item_id: 10210,
    coordinates: {x: 1, y: 2, z: 50},
    cargo: scenario.startsWith('selector')
        ? [
              {
                  item_id: 10105,
                  stats: 9007199254740993n,
                  quantity: scenario === 'selector-same' ? 2 : 1,
                  modules: [],
              },
              ...(scenario === 'selector-two' || scenario === 'selector-reserved'
                  ? [{item_id: 10105, stats: 42, quantity: 1, modules: []}]
                  : []),
          ]
        : [{item_id: 10103, stats: 42, quantity: 1, modules: []}],
    modules: [{type: 0, installed: {item_id: 10110, stats: 0}}],
    builder_lanes: [{slot_index: 0, speed: 1, drain: 0, output_pct: 100}],
    lanes: [
        lane(0, [
            task(TaskType.TRAVEL, 3600, {x: 4, y: 5}),
            ...(scenario === 'selector-reserved'
                ? [
                      {
                          ...task(TaskType.UNLOAD, 300),
                          cargo: [{item_id: 10105, stats: 42, quantity: 1, modules: []}],
                      },
                  ]
                : []),
        ]),
        ...(scenario === 'estimate-move' ? [] : [lane(255, [task(TaskType.RECHARGE, 7200)])]),
        ...(scenario === 'selector-completed'
            ? [
                  {
                      lane_key: 3,
                      schedule: {
                          started: '2026-01-01T00:00:00.000',
                          tasks: [
                              {
                                  ...task(TaskType.LOAD, 300),
                                  cargo: [
                                      {
                                          item_id: 10105,
                                          stats: 9007199254740993n,
                                          quantity: 1,
                                          modules: [],
                                      },
                                  ],
                              },
                          ],
                      },
                  },
              ]
            : []),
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
const resolve = await import('../../src/lib/resolve-prompt')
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
mock.module('../../src/lib/resolve-prompt', () => ({
    ...resolve,
    bundleWithSenderResolve: async (_id: unknown, action: unknown) => ({
        actions:
            scenario === 'selector-completed'
                ? [getLocalShipload().actions.resolve(1n), action]
                : [action],
        resolved: [],
    }),
}))
mock.module('../../src/lib/session', () => ({
    ...session,
    transact: async ({action, actions}: {action: any; actions: any[]}) => {
        calls++
        if (scenario === 'selector-completed') assert.equal(String(actions[0].name), 'resolve')
        action = action ?? actions.at(-1)
        assert.equal(action.name.toString(), 'arminstall')
        const data = action.decodeData(getLocalShipload().server.abi)
        assert.equal(String(data.ship_id), '1')
        assert.equal(String(data.structure_id), '2')
        assert.equal(
            Number(data.modules[0].module_ref.item_id),
            scenario.startsWith('selector') ? 10105 : 10103
        )
        if (scenario === 'selector-two')
            assert.deepEqual(
                data.modules.map((entry: any) => String(entry.module_ref.stats)),
                ['42', '9007199254740993']
            )
        if (scenario === 'selector-best')
            assert.equal(String(data.modules[0].module_ref.stats), '9007199254740993')
        if (scenario === 'selector-reserved')
            assert.equal(String(data.modules[0].module_ref.stats), '9007199254740993')
        if (scenario === 'selector-same')
            assert.deepEqual(
                data.modules.map((entry: any) => String(entry.module_ref.stats)),
                ['9007199254740993', '9007199254740993']
            )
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
            ...(scenario === 'selector-best'
                ? ['1:10105:best(STR)']
                : scenario === 'selector-reserved' ||
                    scenario === 'selector-completed' ||
                    scenario === 'selector-wrong-actor'
                  ? ['1:10105:any']
                  : scenario === 'selector-equals'
                    ? ['1=10105:any']
                    : scenario.startsWith('selector')
                      ? ['1:10105:any', '2:10105:any']
                      : [scenario === 'estimate-remove' ? '0' : '0:10103:42']),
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
