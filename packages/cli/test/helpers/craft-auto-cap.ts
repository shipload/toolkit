import {strict as assert} from 'node:assert'
import {mock} from 'bun:test'
import {getLocalShipload} from './shipload'
import {getRecipe} from '@shipload/sdk'

const [command, kind, amount, mode] = process.argv.slice(2)
const client = await import('../../src/lib/client')
const snapshot = await import('../../src/lib/snapshot')
const projection = await import('../../src/lib/projection')
const cargoProjection = await import('../../src/lib/cargo-projection')
const estimate = await import('../../src/lib/estimate')
const session = await import('../../src/lib/session')
const workshop = await import('../../src/commands/query/workshop')
const wait = await import('../../src/lib/wait')
const recipe = getRecipe(10003)
assert.ok(recipe)
const recipeInput = recipe.inputs.find((input) => input.itemId === 301)
assert.ok(recipeInput)
const perCraft = recipeInput.quantity
const perStack = Number(amount)
const rowCount = mode === 'small-excess' ? 1 : 64
const rows = Array.from({length: rowCount}, (_, i) => ({
    item_id: 301n,
    stats: BigInt(i + 1),
    quantity: BigInt(perStack),
    modules: [],
}))
const snap = {
    id: 7n,
    type: 'ship',
    owner: 'alice',
    coordinates: {x: 0n, y: 0n},
    cargo: rows,
    lanes: [],
    holds: [],
    modules: [],
    generator: {capacity: 10000n, recharge: 10n},
}
const ship = {
    id: 7n,
    type: 'ship',
    item_id: 10210,
    owner: 'alice',
    coordinates: {x: 0, y: 0, z: 0},
    generator: {capacity: 10000, recharge: 10},
    loader_lanes: [],
    crafter_lanes: [],
    lanes: [],
    holds: [],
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
        drain: 3000,
        output_pct: 100,
    })),
}
const sl = getLocalShipload()
const planned: any[] = []
const actions = new Proxy(sl.actions, {
    get(target, key) {
        const value = Reflect.get(target, key, target)
        if (key === 'craftplan' || key === 'craftjob')
            return (...args: unknown[]) => {
                const result = value.apply(target, args)
                planned.push(result)
                return result
            }
        return typeof value === 'function' ? value.bind(target) : value
    },
})
let submitted: any
mock.module('../../src/lib/client', () => ({
    ...client,
    getShipload: async () => ({...sl, actions}),
    server: {
        readonly: async (name: string) =>
            name === 'getrecipe'
                ? {recipes: [{inputs: [{item_id: 301, quantity: perCraft}]}]}
                : ship,
    },
}))
mock.module('../../src/lib/snapshot', () => ({
    ...snapshot,
    getEntitySnapshot: async () => snap,
    getEntityInfo: async (id: bigint) => (id === 30n ? site : ship),
    entityInfoToSnapshot: () => snap,
}))
mock.module('../../src/lib/projection', () => ({
    ...projection,
    projectRemainingSnapshotAt: () => ({energy: 10000}),
    travelDepartureAt: () => new Date(),
}))
mock.module('../../src/lib/cargo-projection', () => ({
    ...cargoProjection,
    projectCargoFromSnapshot: () => rows,
}))
mock.module('../../src/lib/estimate', () => ({
    ...estimate,
    buildIncomingSources: async () => [],
    pickCrafterLane: () => ({speed: 1000, drain: 3000}),
    estimateCraft: async () => {
        throw new Error('single action path used')
    },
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
const lines: string[] = []
console.log = (...args: unknown[]) => {
    lines.push(args.join(' '))
}
const module = await import(`../../src/commands/action/${command}`)
const prefix =
    command === 'craft'
        ? ['10003', mode === 'small-excess' ? '1' : '64']
        : ['30', '10003', mode === 'small-excess' ? '1' : '64']
const refs =
    kind === 'selector'
        ? [`301:any:${rowCount * perStack}`]
        : rows.map((r) => `301:${r.stats}:${r.quantity}`)
const options = [
    ...(mode === 'without' ? [] : ['--auto-recharge']),
    ...(mode === 'submit' ? [] : ['--estimate']),
]
await module.SUBCOMMAND.build({entityType: 'ship', entityId: 7n}).parseAsync(
    [...prefix, ...refs, ...options],
    {from: 'user'}
)
assert.ok(planned.length > 0, 'planner did not build actions')
let consumed = 0
for (const action of planned) {
    const data = action.decodeData(sl.server.abi)
    if (String(action.name) === 'craftplan') {
        for (const batch of data.batches) {
            assert.ok(batch.inputs.length <= 32)
            consumed += batch.inputs.reduce(
                (total: number, item: any) => total + Number(item.quantity),
                0
            )
        }
    } else {
        for (const source of data.sources) {
            assert.ok(source.items.length <= 32)
            consumed += source.items.reduce(
                (total: number, item: any) => total + Number(item.quantity),
                0
            )
        }
    }
}
assert.equal(consumed, perCraft * 64)
if (mode === 'submit') {
    assert.ok(submitted)
    const actual = submitted.actions ?? [submitted.action]
    for (const action of planned)
        assert.ok(
            actual.some(
                (entry: any) =>
                    String(entry.name) === String(action.name) &&
                    String(entry.data) === String(action.data)
            )
        )
} else assert.ok(lines.some((line) => line.includes('Estimate (craft chain)')))
