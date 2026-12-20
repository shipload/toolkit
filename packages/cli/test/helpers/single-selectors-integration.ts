import {strict as assert} from 'node:assert'
import {mock} from 'bun:test'
import {ServerTypes, TaskType} from '@shipload/sdk'
import {getLocalShipload} from './shipload'

const command = process.argv[2]
const help = process.argv[3] === 'help'
const filtering = process.argv[3] === 'filter'
const mode = process.argv[3]
const moduleFilter = mode === 'module-filter'
const moduleSkip = mode === 'module-skip'
const moduleLiteral = mode === 'module-literal'
const moduleOverride = mode === 'module-override'
const moduleOnlyBad = mode === 'module-only-bad'
const moduleJson =
    command === 'rmmodule'
        ? '[{"type":0},{"type":1,"installed":{"item_id":10100,"stats":8}}]'
        : '[{"type":1,"installed":{"item_id":10100,"stats":8}}]'
const snapshot = await import('../../src/lib/snapshot')
const client = await import('../../src/lib/client')
const projection = await import('../../src/lib/cargo-projection')
const resolve = await import('../../src/lib/resolve-prompt')
const session = await import('../../src/lib/session')
const rows = [
    {item_id: 10100n, stats: 9007199254740993n, quantity: 1n, modules: []},
    {item_id: 10210n, stats: 43n, quantity: 1n, modules: [], entity_id: 9007199254740995n},
]
if (command === 'rmmodule' && mode !== 'eligible-target')
    rows[1].modules = [{type: 0}, {type: 1, installed: {item_id: 10100, stats: 7n}}] as never[]
if (mode === 'no-eligible') rows[1].modules = []
if (mode === 'eligible-target') {
    const occupied = [{type: 0}, {type: 1, installed: {item_id: 10100, stats: 8n}}]
    const empty = [{type: 0}, {type: 1}]
    rows[1].modules = (command === 'rmmodule' ? occupied : empty) as never[]
    rows.push({
        item_id: 10210n,
        stats: 42n,
        quantity: 1n,
        modules: (command === 'rmmodule' ? empty : occupied) as never[],
        entity_id: 9n,
    })
}
if (filtering)
    rows.push({
        item_id: 10210n,
        stats: 43n,
        quantity: 1n,
        modules: (command === 'rmmodule'
            ? [{type: 0}, {type: 1, installed: {item_id: 10100, stats: 8n}}]
            : [{type: 1, installed: {item_id: 10100, stats: 8n}}]) as never[],
        entity_id: 9007199254740996n,
    })
if (moduleFilter || moduleSkip || moduleLiteral || moduleOnlyBad)
    rows.push({
        item_id: 10100n,
        stats: 1n,
        quantity: 5n,
        modules: [{type: 1, installed: {item_id: 10100, stats: 8n}}] as never[],
        entity_id: 9007199254740997n,
    } as never)
if (moduleOnlyBad) rows[0].quantity = 0n
const ship = {
    type: mode === 'wrong-actor' ? 'warehouse' : 'ship',
    id: 1n,
    owner: 'alice',
    item_id: 10210,
    is_idle: mode !== 'not-idle',
    coordinates: {x: 0n, y: 0n},
    cargo: rows,
    modules: [undefined, {installed: {item_id: 10100, stats: 7n}}],
    lanes:
        mode === 'completed'
            ? [
                  ServerTypes.lane.from({
                      lane_key: 0,
                      schedule: {
                          started: '2026-01-01T00:00:00.000',
                          tasks: [
                              {
                                  type: TaskType.LOAD,
                                  duration: 300,
                                  cancelable: 0,
                                  cargo: [rows[0]],
                                  couplings: [],
                              },
                          ],
                      },
                  }),
              ]
            : [],
    holds: [],
}
const sl = getLocalShipload()
let submitted: any
mock.module('../../src/lib/snapshot', () => ({...snapshot, getEntitySnapshot: async () => ship}))
mock.module('../../src/lib/client', () => ({...client, getShipload: async () => sl}))
mock.module('../../src/lib/cargo-projection', () => ({
    ...projection,
    projectCargoFromSnapshot: () => rows,
}))
mock.module('../../src/lib/resolve-prompt', () => ({
    ...resolve,
    bundleWithIdleResolve: async (_id: unknown, action: unknown) => [action],
    bundleWithSenderResolve: async (_id: unknown, action: unknown) => ({
        actions: mode === 'completed' ? [sl.actions.resolve(1n), action] : [action],
        resolved: [],
    }),
}))
mock.module('../../src/lib/session', () => ({
    ...session,
    getAccountName: () => 'alice',
    transact: async (arg: any) => {
        submitted = arg
        return {status: 'handed-off'}
    },
}))
console.log = () => {}
const mod = await import(`../../src/commands/action/${command}`)
if (help)
    await mod.SUBCOMMAND.build({entityType: 'ship', entityId: 1n}).parseAsync(['--help'], {
        from: 'user',
    })
const args =
    command === 'deploy'
        ? ['10210:any:1']
        : command === 'addmodule'
          ? [
                mode === 'incompatible' ? '0' : '1',
                moduleLiteral ? '10100:1' : moduleOverride ? '10100:9007199254740993' : '10100:any',
                '--target',
                '10210:any',
            ]
          : command === 'rmmodule'
            ? ['1', '--target', '10210:any']
            : ['1', '10100:any']
if (moduleFilter) args.push('--modules', '[]')
if (moduleOverride) args.push('--modules', moduleJson)
if (filtering) args.push(command === 'deploy' ? '--modules' : '--target-modules', moduleJson)
try {
    await mod.SUBCOMMAND.build({entityType: 'ship', entityId: 1n}).parseAsync(args, {from: 'user'})
} catch (error) {
    if (mode === 'incompatible' || mode === 'no-eligible') assert.equal(submitted, undefined)
    throw error
}
const action = submitted?.action ?? submitted?.actions?.[0]
if (mode === 'completed') assert.equal(String(submitted?.actions?.[0].name), 'resolve')
const selectedAction = mode === 'completed' ? submitted?.actions?.at(-1) : action
assert.ok(selectedAction)
const data = selectedAction.decodeData(sl.server.abi)
if (command === 'deploy') {
    assert.equal(String(data.ref.stats), '43')
    assert.equal(String(data.ref.entity_id), filtering ? '9007199254740996' : '9007199254740995')
    if (filtering) assert.equal(String(data.ref.modules[0].installed.stats), '8')
} else if (command === 'addmodule') {
    assert.equal(String(data.module_ref.stats), '9007199254740993')
    assert.equal(data.module_ref.modules.length, 0)
    assert.equal(
        String(data.target_ref.entity_id),
        filtering ? '9007199254740996' : '9007199254740995'
    )
} else if (command === 'rmmodule') {
    assert.equal(
        String(data.target_ref.entity_id),
        filtering ? '9007199254740996' : '9007199254740995'
    )
} else {
    assert.equal(String(data.module_ref.stats), '9007199254740993')
}
