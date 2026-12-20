import {strict as assert} from 'node:assert'
import {mock} from 'bun:test'
import {encodeStats, ServerTypes, TaskType} from '@shipload/sdk'
import {Command} from 'commander'
import {TimePoint} from '@wharfkit/antelope'
import {getLocalShipload} from './shipload'

const [command, variant] = process.argv.slice(2)
const client = await import('../../src/lib/client')
const snapshot = await import('../../src/lib/snapshot')
const projection = await import('../../src/lib/cargo-projection')
const session = await import('../../src/lib/session')
const wait = await import('../../src/lib/wait')
const candidates = await import('../../src/lib/shuttle-candidates')
const low = encodeStats([200, 0, 0])
const high = encodeStats([500, 0, 0])
const rows = [
    {item_id: 101n, stats: low, quantity: 8n, modules: [], entity_id: 9007199254740993n},
    {
        item_id: 101n,
        stats: high,
        quantity: 4n,
        modules: [{type: 1, installed: {item_id: 10100, stats: 8n}}],
        entity_id: 9007199254740994n,
    },
]
if (variant === 'projected') {
    rows[0] = {...rows[0], quantity: 12n}
    rows[1] = {...rows[1], quantity: 5n, modules: []}
}
if (variant === 'reserved')
    rows[1] = {...rows[1], quantity: 5n, modules: [], entity_id: 9007199254740994n}
if (variant === 'entity-zero') rows[0] = {...rows[0], entity_id: undefined as never}
if (variant === 'completed') {
    rows[0] = {...rows[0], quantity: 5n}
    rows[1] = {...rows[1], quantity: 1n}
}
if (variant === 'workshop-completed') rows[0] = {...rows[0], quantity: 5n}
if (variant === 'credit-before-debit' || variant === 'credit-capped') {
    Object.assign(rows[0], {
        item_id: 301n,
        stats: 42n,
        quantity: 10n,
        entity_id: undefined,
        modules: [],
    })
    rows[1].quantity = 0n
}
const lanes =
    variant === 'credit-before-debit' || variant === 'credit-capped'
        ? [
              ServerTypes.lane.from({
                  lane_key: 0,
                  schedule: {
                      started: '2030-01-01T00:00:00.000',
                      tasks: [
                          {
                              type: TaskType.LOAD,
                              duration: 300,
                              cancelable: 0,
                              cargo: [{...rows[0], quantity: 10}],
                              couplings: [],
                          },
                          {
                              type: TaskType.UNLOAD,
                              duration: 300,
                              cancelable: 0,
                              cargo: [{...rows[0], quantity: 10}],
                              couplings: [],
                          },
                      ],
                  },
              }),
          ]
        : variant === 'completed' || variant === 'workshop-completed'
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
                                cargo: [{...rows[0], quantity: 3}],
                                couplings: [],
                            },
                        ],
                    },
                }),
            ]
          : variant === 'projected'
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
                                  cargo: [{...rows[0], quantity: 4}],
                                  couplings: [],
                              },
                              {
                                  type: TaskType.UNLOAD,
                                  duration: 300,
                                  cancelable: 0,
                                  cargo: [{...rows[0], quantity: 10}],
                                  couplings: [],
                              },
                          ],
                      },
                  }),
              ]
            : variant === 'reserved'
              ? [
                    ServerTypes.lane.from({
                        lane_key: 0,
                        schedule: {
                            started: '2026-01-01T00:00:00.000',
                            tasks: [
                                {
                                    type: TaskType.UNLOAD,
                                    duration: 300,
                                    cancelable: 0,
                                    cargo: [{...rows[0], quantity: 6}],
                                    couplings: [],
                                },
                            ],
                        },
                    }),
                ]
              : []
const snap = {
    type: variant === 'wrong-type' || variant === 'wrong-actor' ? 'warehouse' : 'ship',
    cargo: rows,
    lanes,
    projected_at:
        variant === 'projected' || variant === 'completed' || variant === 'workshop-completed'
            ? TimePoint.from('2026-01-01T00:05:00.000')
            : undefined,
}
let submitted: any
let preview: any
let source: bigint | undefined
const fake = {
    actions: {
        resolve: getLocalShipload().actions.resolve.bind(getLocalShipload().actions),
        wrap: async (_owner: unknown, _ship: unknown, _nexus: unknown, stack: unknown) => [
            {name: 'wrap', stack},
        ],
    },
    shuttle: {
        craft: async (req: unknown) => {
            preview = req
            return {options: []}
        },
    },
}
mock.module('../../src/lib/client', () => ({
    ...client,
    server: {
        ...client.server,
        table: () => ({
            all: async () =>
                rows.map((row, index) => ({
                    id: (9007199254740997n << 36n) | (BigInt(row.item_id) << 20n) | BigInt(index),
                    stats: row.stats,
                    quantity: variant === 'workshop-completed' && index === 0 ? 2n : row.quantity,
                    modules: row.modules,
                    sequence_id: row.entity_id,
                })),
        }),
    },
    getShipload: async () => fake,
}))
mock.module('../../src/lib/snapshot', () => ({
    ...snapshot,
    getEntitySnapshot: async (id: bigint) => {
        if (command === 'workshop' && id === 3n)
            return {...snap, type: variant === 'wrong-target' ? 'ship' : 'workshop'}
        source = id
        return snap
    },
    getEntityInfo: async (id: bigint) => ({
        ...snap,
        id,
        type: id === 3n ? (variant === 'wrong-nexus' ? 'warehouse' : 'nexus') : 'ship',
        holds: [],
    }),
}))
mock.module('../../src/lib/cargo-projection', () => ({
    ...projection,
    projectCargoFromSnapshot: () => rows,
}))
mock.module('../../src/lib/session', () => ({
    ...session,
    getAccountName: () => 'alice',
    transact: async (arg: unknown) => {
        submitted = arg
        return {status: 'handed-off'}
    },
}))
mock.module('../../src/lib/wait', () => ({...wait, maybeAwaitAndPrint: async () => {}}))
mock.module('../../src/lib/shuttle-candidates', () => ({
    ...candidates,
    resolveShuttleCandidatePool: async () => [],
}))
console.log = () => {}
if (command === 'wrap') {
    const {SUBCOMMAND} = await import('../../src/commands/action/wrap')
    const qty =
        variant === 'credit-capped'
            ? '11'
            : variant === 'credit-before-debit'
              ? '10'
              : variant === 'short' || variant === 'best-short'
                ? '9'
                : variant === 'reserved' || variant === 'projected' || variant === 'completed'
                  ? '5'
                  : variant === 'entity' || variant === 'modules' || variant === 'best'
                    ? '3'
                    : '6'
    const ref =
        variant === 'credit-before-debit' || variant === 'credit-capped'
            ? '301:any'
            : variant === 'best' || variant === 'best-needs' || variant === 'best-short'
              ? '101:best(STR)'
              : '101:any'
    const option =
        variant === 'entity-zero'
            ? ['--entity-id', '0']
            : variant === 'entity'
              ? ['--entity-id', '9007199254740994']
              : variant === 'modules'
                ? ['--modules', '[{"type":1,"installed":{"item_id":10100,"stats":8}}]']
                : []
    try {
        await SUBCOMMAND.build({entityType: 'ship', entityId: 1n}).parseAsync(
            ['alice', '3', ref, qty, ...option],
            {from: 'user'}
        )
    } catch (error) {
        if (variant === 'wrong-nexus') assert.equal(submitted, undefined)
        throw error
    }
    if (variant === 'completed') {
        assert.equal(String(submitted.actions[0].name), 'resolve')
        assert.equal(String(submitted.actions[0].decodeData(getLocalShipload().server.abi).id), '1')
    }
    const selected = submitted.actions.find((action: any) => String(action.name) === 'wrap').stack
    assert.equal(
        String(selected.stats),
        String(
            variant === 'credit-before-debit'
                ? 42n
                : variant === 'best' ||
                    variant === 'entity' ||
                    variant === 'modules' ||
                    variant === 'reserved' ||
                    variant === 'projected'
                  ? high
                  : low
        )
    )
    assert.equal(
        String(selected.entity_id),
        variant === 'entity-zero' || variant === 'credit-before-debit'
            ? 'undefined'
            : variant === 'best' ||
                variant === 'entity' ||
                variant === 'modules' ||
                variant === 'reserved' ||
                variant === 'projected'
              ? '9007199254740994'
              : '9007199254740993'
    )
    assert.equal(Number(selected.quantity), Number(qty))
} else {
    const {register} = await import('../../src/commands/query/workshop')
    const program = new Command()
    register(program)
    await program.parseAsync(
        [
            'workshop',
            '3',
            'shuttle-options',
            '--ship',
            '9007199254740997',
            '--recipe',
            '10003',
            '--quantity',
            '1',
            variant === 'workshop-completed' ? '101:any:5' : '101:any:10',
        ],
        {from: 'user'}
    )
    assert.equal(source, 9007199254740997n)
    assert.equal(preview.sources[0].source_id, 9007199254740997n)
    assert.deepEqual(
        preview.sources[0].items.map((item: any) => [
            String(item.stats),
            Number(item.quantity),
            String(item.entity_id),
        ]),
        variant === 'workshop-completed'
            ? [
                  [String(high), 4, '9007199254740994'],
                  [String(low), 1, '9007199254740993'],
              ]
            : [
                  [String(low), 8, '9007199254740993'],
                  [String(high), 2, '9007199254740994'],
              ]
    )
}
