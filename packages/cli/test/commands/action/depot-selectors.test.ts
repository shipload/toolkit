import {describe, expect, test} from 'bun:test'
import {encodeStats} from '@shipload/sdk'
import {
    allDepotRefs,
    chunkDepotInputs,
    resolveAllDepotCargo,
    resolveDepotInputs,
    limitToAvailable,
    mergeDepotCargo,
    assertDepotChunkShuttle,
} from '../../../src/commands/action/depot-cargo'

const expandDepotInputs = (inputs: string[], cargo: any[]) =>
    resolveDepotInputs(inputs, cargo).map((row) => `${row.itemId}:${row.stackId}:${row.quantity}`)

const stack = (item: number, qty: number, stats: bigint) =>
    ({item_id: item, quantity: qty, stats, modules: []}) as any

describe('Depot cargo selectors', () => {
    const cargo = [stack(101, 4, 9n), stack(101, 7, 3n), stack(101, 7, 2n), stack(102, 100, 1n)]
    test('takes largest stacks first, breaking ties by stack id', () => {
        expect(expandDepotInputs(['101:any:12'], cargo)).toEqual(['101:2:7', '101:3:5'])
    })
    test('takes all of the named item', () => {
        expect(expandDepotInputs(['101:any:all'], cargo)).toEqual(['101:2:7', '101:3:7', '101:9:4'])
    })
    test('reports the available amount on shortfall', () => {
        expect(() => expandDepotInputs(['101:any:19'], cargo)).toThrow(/18/)
        expect(() => expandDepotInputs(['999:any:1'], cargo)).toThrow(/0/)
    })
    test('best sorts by decoded stat, quantity, then stack id', () => {
        const low = encodeStats([200, 0, 0])
        const high1 = encodeStats([500, 1, 0])
        const high2 = encodeStats([500, 2, 0])
        const rows = [stack(101, 20, low), stack(101, 4, high2), stack(101, 4, high1)]
        expect(expandDepotInputs(['101:best(str):6'], rows)).toEqual([
            `101:${high1}:4`,
            `101:${high2}:2`,
        ])
        expect(expandDepotInputs(['101:best(Strength):9'], rows)).toEqual([
            `101:${high1}:4`,
            `101:${high2}:4`,
            `101:${low}:1`,
        ])
    })
    test('rejects an unknown stat with valid names', () => {
        expect(() => expandDepotInputs(['101:best(madeup):1'], cargo)).toThrow(/STR/i)
    })
    test('passes ordinary refs through', () => {
        expect(expandDepotInputs(['101:9:2'], cargo)).toEqual(['101:9:2'])
    })
})

describe('bulk Depot storage', () => {
    test('selects projected stacks except named items', () => {
        const rows = [stack(101, 3, 8n), stack(102, 4, 9n), stack(101, 5, 10n)]
        expect(allDepotRefs(rows, [102])).toEqual(['101:8:3', '101:10:5'])
    })
    test('preserves distinct stacks that share item and stats', () => {
        const rows = [
            {...stack(101, 1, 8n), entity_id: 11n},
            {...stack(101, 1, 8n), entity_id: 12n},
        ]
        expect(resolveAllDepotCargo(rows, []).map((entry) => entry.entityId)).toEqual([11n, 12n])
    })
    test('splits 33 stacks into actions of at most 32', () => {
        expect(
            chunkDepotInputs(Array.from({length: 33}, (_, i) => i)).map((c) => c.length)
        ).toEqual([32, 1])
        expect(
            chunkDepotInputs(Array.from({length: 32}, (_, i) => i)).map((c) => c.length)
        ).toEqual([32])
    })
})

test('selectors preserve the identity of colliding rows', () => {
    const rows = [
        {...stack(101, 1, 8n), entity_id: 11n},
        {...stack(101, 1, 8n), entity_id: 12n},
    ]
    expect(resolveDepotInputs(['101:any:all'], rows).map((row) => row.entityId)).toEqual([11n, 12n])
})

test('bulk storage limits projected stacks to quantities available now', () => {
    const rows = [stack(101, 8, 1n), stack(101, 4, 2n)]
    const result = limitToAvailable(rows, [stack(101, 3, 1n)])
    expect(result.available.map((row) => Number(row.quantity))).toEqual([3])
    expect(result.skipped.map((row) => [String(row.stats), Number(row.quantity)])).toEqual([
        ['1', 5],
        ['2', 4],
    ])
})

test('landed cargo merges only the same full identity', () => {
    const rows = [stack(101, 2, 8n), stack(101, 3, 8n), {...stack(101, 1, 8n), entity_id: 7n}]
    expect(
        mergeDepotCargo(rows).map((row) => [Number(row.quantity), row.entity_id?.toString()])
    ).toEqual([
        [5, undefined],
        [1, '7'],
    ])
})

test('auto shuttle selection refuses multiple chunks', () => {
    expect(() => assertDepotChunkShuttle(2, 'auto')).toThrow(/explicit/)
    expect(() => assertDepotChunkShuttle(1, 'auto')).not.toThrow()
    expect(() => assertDepotChunkShuttle(2, 3n)).not.toThrow()
})
