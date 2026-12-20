import {strict as assert} from 'node:assert'
import {mock} from 'bun:test'
import {getRecipe} from '@shipload/sdk'
import {getLocalShipload} from './shipload'

const [command, scenario] = process.argv.slice(2)
const client = await import('../../src/lib/client')
const snapshot = await import('../../src/lib/snapshot')
const cargoProjection = await import('../../src/lib/cargo-projection')
const projection = await import('../../src/lib/projection')
const estimate = await import('../../src/lib/estimate')
const session = await import('../../src/lib/session')
const wait = await import('../../src/lib/wait')
const workshop = await import('../../src/commands/query/workshop')
const recipeId =
    scenario.startsWith('unmatched') || scenario === 'energy'
        ? 10003
        : scenario === 'later-unit'
          ? 10101
          : 11214
const recipe = getRecipe(recipeId)
assert.ok(recipe)
const rows =
    scenario === 'energy'
        ? [{item_id: 301n, stats: 1n, quantity: 10n, modules: []}]
        : scenario === 'later-unit'
          ? [
                {item_id: 10006n, stats: 999n, quantity: 600n, modules: []},
                ...Array.from({length: 40}, (_, i) => ({
                    item_id: 10006n,
                    stats: BigInt(i + 1),
                    quantity: 15n,
                    modules: [],
                })),
            ]
          : scenario.startsWith('unmatched')
            ? [
                  ...Array.from({length: 32}, (_, i) => ({
                      item_id: 301n,
                      stats: BigInt(i + 1),
                      quantity: scenario === 'unmatched-exact' ? 10n : 1n,
                      modules: [],
                  })),
                  {item_id: 101n, stats: 5n, quantity: 1n, modules: []},
              ]
            : [
                  ...(scenario === 'unsplittable'
                      ? Array.from({length: 35}, (_, i) => ({
                            item_id: 11003n,
                            stats: BigInt(i + 1),
                            quantity: 10n,
                            modules: [],
                        }))
                      : [{item_id: 11003n, stats: 1n, quantity: 350n, modules: []}]),
                  {item_id: 11006n, stats: 1n, quantity: 350n, modules: []},
                  {
                      item_id: scenario === 'alternate' ? 11221n : 11212n,
                      stats: 42n,
                      quantity: 1n,
                      modules: [],
                  },
              ]
const snap = {
    id: 7n,
    type: 'ship',
    owner: 'alice',
    coordinates: {x: 0n, y: 0n},
    cargo: rows,
    lanes: [],
    holds: [],
    modules: [],
    generator: {capacity: scenario === 'energy' ? 1n : 1000000000n, recharge: 10n},
}
const ship = {
    id: 7n,
    type: 'ship',
    item_id: 10210,
    owner: 'alice',
    coordinates: {x: 0, y: 0, z: 0},
    holds: [],
    lanes: [],
    modules: [],
    generator: {capacity: scenario === 'energy' ? 1 : 1000000000, recharge: 10},
    loader_lanes: [],
    crafter_lanes: [],
}
const site = {
    id: 30n,
    type: 'workshop',
    item_id: 10208,
    coordinates: {x: 0, y: 0, z: 0},
    loader_lanes: [],
    crafter_lanes: [0, 1, 2, 3, 4].map((slot) => ({
        slot_index: slot,
        speed: 1000,
        drain: 1,
        output_pct: 100,
    })),
}
const sl = getLocalShipload()
let submitted: any
mock.module('../../src/lib/client', () => ({
    ...client,
    getShipload: async () => ({actions: sl.actions, shuttle: {craft: async () => ({options: []})}}),
    server: {
        readonly: async (name: string) =>
            name === 'getrecipe'
                ? {
                      recipes: [
                          {
                              inputs: recipe.inputs.map((entry) => ({
                                  item_id: entry.itemId,
                                  quantity: entry.quantity,
                              })),
                              source_subclasses: recipe.sourceSubclasses ?? [],
                          },
                      ],
                  }
                : ship,
    },
}))
mock.module('../../src/lib/snapshot', () => ({
    ...snapshot,
    getEntitySnapshot: async () => snap,
    getEntityInfo: async (id: bigint) => (id === 30n ? site : ship),
    entityInfoToSnapshot: () => snap,
}))
mock.module('../../src/lib/cargo-projection', () => ({
    ...cargoProjection,
    projectCargoFromSnapshot: () => rows,
}))
mock.module('../../src/lib/projection', () => ({
    ...projection,
    projectRemainingSnapshotAt: () => ({energy: scenario === 'energy' ? 1 : 1000000000}),
    travelDepartureAt: () => new Date(),
}))
mock.module('../../src/lib/estimate', () => ({
    ...estimate,
    buildIncomingSources: async () => [],
    pickCrafterLane: () => ({speed: 1000, drain: 1}),
    estimateCraft: async () => ({
        duration_s: 1,
        energy_cost: 0,
        cargo_delta: {},
        feasibility: {ok: true, issues: []},
        with_recharge: false,
    }),
}))
mock.module('../../src/lib/session', () => ({
    ...session,
    getAccountName: () => 'alice',
    transact: async (arg: unknown) => {
        submitted = arg
        return {status: 'handed-off'}
    },
}))
mock.module('../../src/commands/query/workshop', () => ({...workshop, loadJobs: async () => []}))
mock.module('../../src/lib/wait', () => ({...wait, maybeAwaitAndPrint: async () => {}}))
console.log = () => {}
const mod = await import(`../../src/commands/action/${command}`)
const amount = scenario === 'unmatched-exact' ? '32' : scenario === 'later-unit' ? '2' : '1'
const prefix = command === 'craft' ? [String(recipeId), amount] : ['30', String(recipeId), amount]
const refs =
    scenario === 'energy'
        ? ['301:any:10']
        : scenario === 'later-unit'
          ? ['10006:any:1200']
          : scenario.startsWith('unmatched')
            ? [...rows.slice(0, 32).map((row) => `301:${row.stats}:${row.quantity}`), '101:5:1']
            : scenario === 'unsplittable'
              ? ['11003:any:350', '11006:any:350', '11212:any:1']
              : ['11003:any:350', '11006:any:350', '11221:any:1']
await mod.SUBCOMMAND.build({entityType: 'ship', entityId: 7n}).parseAsync(
    [...prefix, ...refs, ...(scenario === 'alternate' ? [] : ['--auto-recharge'])],
    {from: 'user'}
)
assert.ok(submitted)
const action = submitted.action ?? submitted.actions?.[0]
const data = action.decodeData(sl.server.abi)
const items = command === 'craft' ? data.inputs : data.sources[0].items
assert.ok(items.some((item: any) => Number(item.item_id) === 11221))
