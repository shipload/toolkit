import {expect, test} from 'bun:test'
import {encodeStats, Market} from '@shipload/sdk'
import {listingJson, renderListings, renderSummary, withMinStars} from './index'

const ORE = 101
const PROSPECTOR = 10211
const ENGINE = 10100
const POWER_CORE = 10101

function sale(id: string, data: Record<string, unknown>, amount = '10000', state = 1) {
    return Market.saleToListing({
        sale_id: id,
        seller: 'alice',
        state,
        assets: [{asset_id: `9${id}`, data: {quantity: 1, ...data}}],
        price: {token_contract: 'core.vaulta', token_symbol: 'A', token_precision: 4, amount},
        created_at_time: '1000',
        updated_at_time: '1000',
    })
}

const ore = sale('1', {item_id: ORE, stats: encodeStats([500, 250, 0]).toString()})
const ship = sale('2', {
    item_id: PROSPECTOR,
    stats: encodeStats([999, 999, 999, 999, 250]).toString(),
    module_items: [POWER_CORE, ENGINE, 0],
    module_stats: [encodeStats([750, 0]).toString(), encodeStats([250, 500]).toString(), '0'],
})

test('listings print star ratings and each installed module on a ship', () => {
    const text = renderListings([ore, ship])
    expect(text).toContain('★3/9')
    expect(text).toContain('hull ★13/15 · Power Core ★3/6 · Engine ★3/6')
})

test('listing JSON carries rating, maximum and the module list', () => {
    const [item] = listingJson(ship).items
    expect(item.stars).toBe(13)
    expect(item.max_stars).toBe(15)
    expect(item.modules.map((m) => [m.slot, m.item_id, m.stars, m.max_stars])).toEqual([
        [0, POWER_CORE, 3, 6],
        [1, ENGINE, 3, 6],
    ])
})

test('--min-stars keeps items and hulls at or above the rating', () => {
    expect(withMinStars([ore, ship], 4).map((l) => l.id)).toEqual(['2'])
    expect(withMinStars([ore, ship], 3).map((l) => l.id)).toEqual(['1', '2'])
    expect(withMinStars([ore, ship], undefined)).toHaveLength(2)
})

test('summary labels rows by stars and leaves ship prices out', () => {
    const rows = Market.summarizeMarket({open: [ore, ship], sold: [], since: 0})
    const text = renderSummary(rows, 7)
    expect(text).toContain('★3/9')
    expect(text).toContain('no shared price')
    expect(rows.find((r) => r.entity)?.bestAsk).toBeNull()
})
