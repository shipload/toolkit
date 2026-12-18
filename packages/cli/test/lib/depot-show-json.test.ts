import {expect, test} from 'bun:test'
import {encodeStats} from '@shipload/sdk'
import {entityShowJson, fetchDepotStorageForJson} from '../../src/commands/query/entity'

test('Depot JSON includes stable storage fields and decoded stats', () => {
    const packed = encodeStats([500, 200, 100])
    const info = {id: 3, owner: 'alice', holds: []} as never
    const storage = {rows: [{item_id: 101, stats: packed, quantity: 7}]} as never
    const json = JSON.parse(entityShowJson(info, new Map(), storage))
    expect(json.id).toBe(3)
    expect(json.storage).toEqual([{
        item_id: 101, stack_id: String(packed), quantity: 7, stats: String(packed),
        decoded_stats: {STR: 500, TOL: 200, DEN: 100},
    }])
})

test('public Depot JSON skips storage lookup without a configured actor', async () => {
    let reads = 0
    const result = await fetchDepotStorageForJson(3n, undefined, async () => { reads++; throw new Error('unexpected') })
    expect(result).toBeUndefined()
    expect(reads).toBe(0)
})

test('Depot JSON reads storage using the configured actor', async () => {
    const view = {rows: []} as never
    expect(await fetchDepotStorageForJson(3n, 'alice', async (id, actor) => {
        expect([id, actor]).toEqual([3n, 'alice'])
        return view
    })).toBe(view)
})
