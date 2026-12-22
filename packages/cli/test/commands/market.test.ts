import {afterEach, expect, spyOn, test} from 'bun:test'
import {Market} from '@shipload/sdk'
import {build} from '../../src/cli'
import * as config from '../../src/lib/config'
import * as market from '../../src/lib/market'
import {resetRegistryForTesting} from '../../src/lib/entity-scope'
import {resetCoordRegistryForTesting} from '../../src/lib/coord-scope'

const token = {token_contract: 'core.vaulta', token_symbol: 'A', token_precision: 4}
const now = Date.now()

function wireSale(id: string, quantity: number, amount: string, state: number, at: number) {
    return {
        sale_id: id,
        seller: 'alice',
        buyer: state === 3 ? 'bob' : null,
        state,
        assets: [
            {
                asset_id: `5${id}`,
                name: 'Crude Regolith (T1)',
                data: {item_id: 401, quantity, stats: '0'},
                template: {template_id: '213'},
            },
        ],
        price: {...token, amount},
        created_at_time: String(at),
        updated_at_time: String(at),
    }
}

const open = [wireSale('1', 100, '50000', 1, now), wireSale('2', 10, '20000', 1, now)].map(
    Market.saleToListing
)
const auctions = [
    Market.auctionToListing({
        auction_id: '3',
        seller: 'carol',
        state: 1,
        end_time: String(now + 3_600_000),
        assets: open[0].items.map(() => ({
            asset_id: '53',
            data: {item_id: 401, quantity: 50},
            template: {template_id: '213'},
        })),
        price: {...token, amount: '30000'},
        bids: [{account: 'dave', amount: '30000', created_at_time: String(now), txid: 'aa'}],
        created_at_time: String(now),
    }),
]
const sold = [
    wireSale('4', 20, '40000', 3, now - 1000),
    wireSale('5', 20, '10000', 3, now - 2000),
].map(Market.saleToListing)

const queries: Market.ListingQuery[] = []
const spies: {mockRestore(): void}[] = []

function program() {
    resetRegistryForTesting()
    resetCoordRegistryForTesting()
    return build()
}

function stub(templateId: number | null = 213) {
    spies.push(spyOn(config, 'assertPlayerConfigExists').mockImplementation(() => {}))
    spies.push(
        spyOn(market, 'marketContext').mockReturnValue({
            api: {
                async listings(query) {
                    queries.push(query)
                    if (query.states === 'sold') return query.kind === 'sale' ? sold : []
                    return query.kind === 'sale' ? open : auctions
                },
            },
            templateIdFor: async () => templateId,
        })
    )
    const logs: string[] = []
    spies.push(
        spyOn(console, 'log').mockImplementation((...parts) => {
            logs.push(parts.join(' '))
        })
    )
    return logs
}

afterEach(() => {
    while (spies.length) spies.pop()?.mockRestore()
    queries.length = 0
})

test('market listings filters by the item template and prints price per unit', async () => {
    const logs = stub()
    await program().parseAsync(['market', 'listings', '--item', '401'], {from: 'user'})
    expect(queries.map((q) => [q.kind, q.templateIds, q.sort])).toEqual([
        ['sale', [213], 'price-low'],
        ['auction', [213], 'price-low'],
    ])
    const out = logs.join('\n')
    expect(out).toContain('Open listings (3)')
    expect(out).toContain('5.0000 A')
    expect(out).toContain('0.0500 A')
    expect(out).toContain('1 bid, ends')
})

test('market listings --json carries unit prices and string stats', async () => {
    const logs = stub()
    await program().parseAsync(['market', 'listings', '--kind', 'sale', '--json'], {from: 'user'})
    const body = JSON.parse(logs.at(-1) ?? '')
    expect(queries).toHaveLength(1)
    expect(body.listings[0]).toMatchObject({
        kind: 'sale',
        id: '1',
        price: '5.0000 A',
        unit_price: '0.0500 A',
        quantity: 100,
        items: [{item_id: 401, stats: '0'}],
    })
})

test('market history lists completed sales newest first', async () => {
    const logs = stub()
    await program().parseAsync(['market', 'history', '--json'], {from: 'user'})
    expect(queries.every((q) => q.states === 'sold' && q.sort === 'settled')).toBe(true)
    const body = JSON.parse(logs.at(-1) ?? '')
    expect(body.sales.map((s: {id: string}) => s.id)).toEqual(['4', '5'])
})

test('market summary reports best ask, highest bid, last sale and volume', async () => {
    const logs = stub()
    await program().parseAsync(['market', 'summary', '--item', '401', '--json'], {from: 'user'})
    const [row] = JSON.parse(logs.at(-1) ?? '').items
    expect(row).toMatchObject({
        item_id: 401,
        open_sales: 2,
        open_auctions: 1,
        best_ask: {listing_id: '1', unit_price: '0.0500 A'},
        highest_bid: {listing_id: '3', unit_price: '0.0600 A'},
        last_sale: {listing_id: '4', unit_price: '0.2000 A'},
        volume: {trades: 2, quantity: 40, value: '5.0000 A'},
    })
})

test('market commands explain an item that has no template', async () => {
    const logs = stub(null)
    await program().parseAsync(['market', 'summary', '--item', '401'], {from: 'user'})
    expect(queries).toHaveLength(0)
    expect(logs.at(-1)).toContain('has no wrapped-asset template')
})
