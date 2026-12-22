import {expect, test} from 'bun:test'
import {encodeStats, Market, starRatingForItem} from '../src'

const token = {token_contract: 'core.vaulta', token_symbol: 'A', token_precision: 4}

function asset(id: string, itemId: number, quantity: number, stats = '42') {
    return {
        asset_id: id,
        name: `Item ${itemId}`,
        data: {item_id: itemId, quantity, stats},
        template: {template_id: '392'},
        schema: {schema_name: 'v1.ore'},
    }
}

function sale(id: string, itemId: number, quantity: number, amount: string, state = 1, at = 1000) {
    return {
        sale_id: id,
        seller: 'alice',
        buyer: state === 3 ? 'bob' : null,
        state,
        assets: [asset(`10${id}`, itemId, quantity)],
        price: {...token, amount},
        created_at_time: String(at),
        updated_at_time: String(at),
    }
}

function auction(id: string, itemId: number, quantity: number, bid: string | null) {
    return {
        auction_id: id,
        seller: 'carol',
        state: 1,
        end_time: '99999',
        assets: [asset(`20${id}`, itemId, quantity)],
        price: {...token, amount: bid ?? '1'},
        bids: bid ? [{account: 'dave', amount: bid, created_at_time: '500', txid: 'ab'}] : [],
        created_at_time: '100',
    }
}

function fakeFetch(pages: Record<string, unknown>) {
    const urls: string[] = []
    const impl = (async (input: string) => {
        urls.push(input)
        const path = new URL(input).pathname
        const data = pages[path]
        if (data === undefined) return new Response('', {status: 404})
        return new Response(JSON.stringify({success: true, data}))
    }) as unknown as typeof fetch
    return {impl, urls}
}

test('listingsUrl filters to the collection, open states and templates', () => {
    const url = new URL(
        Market.listingsUrl('https://api.test', 'shipload', {
            kind: 'sale',
            templateIds: [392, 213],
            sort: 'price-low',
            limit: 5,
        })
    )
    expect(url.pathname).toBe('/atomicmarket/v2/sales')
    expect(url.searchParams.get('collection_name')).toBe('shipload')
    expect(url.searchParams.get('state')).toBe('0,1')
    expect(url.searchParams.get('template_id')).toBe('392,213')
    expect(url.searchParams.get('sort')).toBe('price')
    expect(url.searchParams.get('order')).toBe('asc')
    expect(url.searchParams.get('limit')).toBe('5')
})

test('MarketApi normalizes sales and auctions and drops abandoned assets', async () => {
    const {impl} = fakeFetch({
        '/atomicmarket/v2/sales': [sale('5', 401, 10, '50000'), sale('1', 401, 10, '50000')],
        '/atomicmarket/v1/auctions': [auction('7', 401, 4, '20000')],
    })
    const api = new Market.MarketApi({
        apiUrl: 'https://api.test/',
        collection: 'shipload',
        fetch: impl,
        minAssetId: async () => 104n,
    })
    const sales = await api.listings({kind: 'sale'})
    expect(sales.map((l) => l.id)).toEqual(['5'])
    expect(sales[0].items[0]).toMatchObject({itemId: 401, quantity: 10, stats: 42n})
    expect(sales[0].price).toMatchObject({symbol: 'A', precision: 4, units: 50000n})
    const auctions = await api.listings({kind: 'auction'})
    expect(auctions[0].bids[0]).toMatchObject({account: 'dave', units: 20000n})
    expect(await api.listing('sale', '9')).toBeNull()
})

test('unitPriceString keeps extra digits for cheap stacks', () => {
    const price = {contract: 'core.vaulta', symbol: 'A', precision: 4, units: 100000n}
    expect(Market.priceString(price)).toBe('10.0000 A')
    expect(Market.unitPriceString(price, 1)).toBe('10.0000 A')
    expect(Market.unitPriceString(price, 9945)).toBe('0.00100553 A')
    expect(Market.unitPriceString({...price, units: 50000n}, 4)).toBe('1.2500 A')
})

test('summarizeMarket compares per unit and counts volume since the window', () => {
    const open = [
        Market.saleToListing(sale('1', 401, 10, '50000')),
        Market.saleToListing(sale('2', 401, 2, '20000')),
        Market.auctionToListing(auction('3', 401, 4, '30000')),
        Market.auctionToListing(auction('4', 401, 1, '10000')),
        Market.auctionToListing(auction('5', 401, 1, null)),
    ]
    const sold = [
        Market.saleToListing(sale('6', 401, 5, '40000', 3, 2000)),
        Market.saleToListing(sale('7', 401, 5, '30000', 3, 3000)),
        Market.saleToListing(sale('8', 401, 5, '10000', 3, 500)),
        Market.saleToListing(sale('9', 401, 5, '10000', 2, 4000)),
    ]
    const [row] = Market.summarizeMarket({open, sold, since: 1000})
    expect(row.itemId).toBe(401)
    expect(row.openSales).toBe(2)
    expect(row.openAuctions).toBe(3)
    expect(row.bestAsk?.listingId).toBe('1')
    expect(row.highestBid?.listingId).toBe('4')
    expect(row.lastSale?.listingId).toBe('7')
    expect(row.volume).toEqual({trades: 2, quantity: 10, units: 70000n})
})

test('marketApiUrlFor knows Jungle 4 and honours an override', () => {
    expect(
        Market.marketApiUrlFor('73e4385a2708e6d7048834fbc1079f2fabb17b3c125b146af438971e90716c4d')
    ).toBe('https://jungle4.api.atomicassets.io')
    expect(Market.marketApiUrlFor('ff', 'https://x.test//')).toBe('https://x.test')
    expect(Market.marketApiUrlFor('ff')).toBeNull()
})

test('tradesOf keeps the account side of sold listings with truncated fees, newest first', () => {
    const sold = Market.saleToListing({
        ...sale('5', 7, 2, '10005', 3, 2000),
        current_collection_fee: 0.05,
    })
    const bought = Market.auctionToListing({
        ...auction('6', 7, 1, '30000'),
        state: 3,
        buyer: 'alice',
        updated_at_time: '3000',
    })
    const open = Market.saleToListing(sale('8', 7, 1, '100', 1, 4000))
    const other = Market.saleToListing({...sale('9', 7, 1, '100', 3, 5000), seller: 'zed'})
    const trades = Market.tradesOf('alice', [sold, bought, open, other, sold], {
        maker: 0.01,
        taker: 0.01,
    })
    expect(trades.map((t) => [t.side, t.listing.id, t.counterparty])).toEqual([
        ['bought', '6', 'carol'],
        ['sold', '5', 'bob'],
    ])
    expect(trades[1].fees).toEqual({maker: 100n, taker: 100n, collection: 500n})
    expect(trades[1].proceeds).toBe(9305n)
})

const ORE = 101
const PROSPECTOR = 10211
const ENGINE = 10100
const POWER_CORE = 10101

function statsSale(id: string, itemId: number, stats: bigint, amount: string, state = 1) {
    const row = sale(id, itemId, 1, amount, state, 2000)
    row.assets = [asset(`10${id}`, itemId, 1, stats.toString())]
    return Market.saleToListing(row)
}

test('starRatingForItem gives one star per full 250 in each carried stat', () => {
    expect(starRatingForItem(ORE, encodeStats([250, 500, 0]))).toEqual({rating: 3, max: 9})
    expect(starRatingForItem(PROSPECTOR, encodeStats([999, 999, 999, 999, 999]))).toEqual({
        rating: 15,
        max: 15,
    })
    expect(starRatingForItem(ENGINE, encodeStats([750, 0]))).toEqual({rating: 3, max: 6})
    expect(starRatingForItem(10201, 0n)).toBeUndefined()
})

test('toListingItem keeps the installed modules of a wrapped entity', () => {
    const item = Market.toListingItem({
        asset_id: '1',
        data: {
            item_id: PROSPECTOR,
            stats: '0',
            module_items: [ENGINE, 0, POWER_CORE],
            module_stats: [encodeStats([750, 0]).toString(), '0', '5'],
        },
    })
    expect(item.modules).toEqual([
        {slot: 0, itemId: ENGINE, stats: encodeStats([750, 0])},
        {slot: 2, itemId: POWER_CORE, stats: 5n},
    ])
    expect(Market.isWrappedEntity(item)).toBe(true)
    expect(Market.moduleStars(item.modules[0])).toEqual({rating: 3, max: 6})
    expect(Market.toListingItem(asset('2', ORE, 1)).modules).toEqual([])
})

test('summarizeMarket keys rows by star rating and keeps entities out of prices', () => {
    const one = encodeStats([250, 0, 0])
    const three = encodeStats([750, 0, 0])
    const open = [
        statsSale('1', ORE, one, '10000'),
        statsSale('2', ORE, three, '50000'),
        statsSale('3', ORE, one, '8000'),
        statsSale('4', PROSPECTOR, 0n, '900000'),
    ]
    const sold = [
        statsSale('5', PROSPECTOR, 0n, '800000', 3),
        statsSale('6', ORE, three, '40000', 3),
    ]
    const rows = Market.summarizeMarket({open, sold, since: 0})
    expect(rows.map((r) => [r.itemId, r.stars?.rating ?? null])).toEqual([
        [ORE, 3],
        [ORE, 1],
        [PROSPECTOR, null],
    ])
    expect(rows[0].lastSale?.listingId).toBe('6')
    expect(rows[1].bestAsk?.listingId).toBe('3')
    expect(rows[1].openSales).toBe(2)
    const ship = rows[2]
    expect(ship.entity).toBe(true)
    expect(ship.openSales).toBe(1)
    expect(ship.bestAsk).toBeNull()
    expect(ship.lastSale).toBeNull()
    expect(ship.volume.trades).toBe(0)
})

test('meetsMinStars reads hull stars and leaves out unrated items', () => {
    const hull = encodeStats([999, 999, 999, 999, 0])
    expect(Market.meetsMinStars(statsSale('1', PROSPECTOR, hull, '1'), 12)).toBe(true)
    expect(Market.meetsMinStars(statsSale('2', PROSPECTOR, hull, '1'), 13)).toBe(false)
    expect(Market.meetsMinStars(statsSale('3', 10201, 0n, '1'), 0)).toBe(false)
    expect(Market.meetsMinStars(statsSale('4', ORE, encodeStats([500, 0, 0]), '1'), 2)).toBe(true)
})
