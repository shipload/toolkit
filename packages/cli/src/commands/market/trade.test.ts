import {afterEach, beforeEach, expect, test} from 'bun:test'
import type {Market} from '@shipload/sdk'
import type {Action} from '@wharfkit/antelope'
import {Command} from 'commander'
import type {TransactResult} from '../../lib/session'
import {registerTrade, type TradeDeps} from './trade'

const A = {contract: 'core.vaulta', symbol: 'A', precision: 4}
const EOS = {contract: 'eosio.token', symbol: 'EOS', precision: 4}

function listing(over: Partial<Market.Listing> = {}): Market.Listing {
    return {
        kind: 'sale',
        id: '77',
        seller: 'alice',
        buyer: null,
        state: 'listed',
        price: {...A, units: 40000n},
        items: [
            {
                assetId: '1099511700123',
                itemId: null,
                name: 'Iron',
                quantity: 5,
                stats: 0n,
                schema: 'v1.ore',
                templateId: 1,
                modules: [],
            },
        ],
        endsAt: null,
        bids: [],
        claimedBySeller: false,
        claimedByBuyer: false,
        createdAt: 0,
        updatedAt: 0,
        collectionFee: 0,
        sellerIsContract: false,
        ...over,
    }
}

interface Fake {
    deps: TradeDeps
    sent: string[][]
    deposits: Map<string, bigint>
    queries: Market.ListingQuery[]
}

function fake(opts: {
    listings?: Market.Listing[]
    deposit?: bigint
    wallet?: bigint
    status?: TransactResult['status']
}): Fake {
    const deposits = new Map<string, bigint>([['A', opts.deposit ?? 0n]])
    const sent: string[][] = []
    const queries: Market.ListingQuery[] = []
    const listings = opts.listings ?? []
    const deps: TradeDeps = {
        account: () => 'bob',
        api: () => ({
            listing: async (kind, id) =>
                listings.find((l) => l.kind === kind && l.id === id) ?? null,
            listings: async (query) => {
                queries.push(query)
                return listings.filter((l) => l.kind === query.kind)
            },
        }),
        tokens: async () => [A, EOS],
        deposit: async (_account, token) => deposits.get(token.symbol) ?? 0n,
        wallet: async () => opts.wallet ?? 1000000n,
        minimumBidIncrease: async () => 0.1,
        marketFees: async () => ({maker: 0.01, taker: 0.01}),
        transact: async (actions: Action[]) => {
            sent.push(actions.map((a) => `${a.account}::${a.name}`))
            const status = opts.status ?? 'submitted'
            if (status === 'handed-off') {
                return {
                    status,
                    txid: '',
                    snapshots: new Map(),
                    signingLink: {url: 'https://sign.test/esr', summary: ['summary']},
                }
            }
            return {status, txid: 'abc123', snapshots: new Map()}
        },
        now: () => 1000,
        ownedAsset: async () => null,
        actionOptions: () => ({}),
    }
    return {deps, sent, deposits, queries}
}

let out: string[]
let err: string[]
const log = console.log
const error = console.error

beforeEach(() => {
    out = []
    err = []
    console.log = (...args: unknown[]) => out.push(args.join(' '))
    console.error = (...args: unknown[]) => err.push(args.join(' '))
    process.exitCode = 0
})

afterEach(() => {
    console.log = log
    console.error = error
    process.exitCode = 0
})

async function cli(f: Fake, ...argv: string[]) {
    const market = new Command('market').exitOverride()
    registerTrade(market, f.deps)
    await market.parseAsync(argv, {from: 'user'})
}

test('buy with a covered deposit sends only the purchase', async () => {
    const f = fake({listings: [listing()], deposit: 50000n})
    await cli(f, 'buy', '77')
    expect(f.sent).toEqual([['atomicmarket::assertsale', 'atomicmarket::purchasesale']])
    expect(out[0]).toContain('Bought sale 77')
    expect(out[0]).toContain('tx abc123')
    expect(out.join('\n')).toContain('shiploadcli nft unwrap 1099511700123 <host-id>')
})

test('buy with a short deposit tops it up in the same transaction', async () => {
    const f = fake({listings: [listing()], deposit: 10000n})
    await cli(f, 'buy', '77', '--json')
    expect(f.sent[0][0]).toBe('core.vaulta::transfer')
    const json = JSON.parse(out.join('\n'))
    expect(json.tx).toBe('abc123')
    expect(json.deposit_topup).toBe('3.0000 A')
    expect(json.sale.id).toBe('77')
})

test('a short buy without the trading tier fails with the shortfall and a signing link', async () => {
    const f = fake({listings: [listing()], deposit: 10000n, status: 'handed-off'})
    await cli(f, 'buy', '77')
    expect(err[0]).toContain('3.0000 A short')
    expect(out).toContain('https://sign.test/esr')
    expect(process.exitCode).toBe(1)
})

test('buy stops before signing when the wallet cannot cover the shortfall', async () => {
    const f = fake({listings: [listing()], deposit: 0n, wallet: 100n})
    await cli(f, 'buy', '77')
    expect(f.sent).toEqual([])
    expect(err[0]).toContain('4.0000 A short')
    expect(process.exitCode).toBe(1)
})

test('bid below the minimum stops before signing and states the minimum', async () => {
    const auction = listing({
        kind: 'auction',
        id: '12',
        endsAt: 5000,
        bids: [{account: 'dave', units: 40000n, at: 1, txid: ''}],
    })
    const f = fake({listings: [auction], deposit: 100000n})
    await cli(f, 'bid', '12', '4.2')
    expect(f.sent).toEqual([])
    expect(err[0]).toContain('4.4000 A')
    expect(process.exitCode).toBe(1)
})

test('bid at the minimum signs and reports the lead', async () => {
    const auction = listing({kind: 'auction', id: '12', endsAt: 5000})
    const f = fake({listings: [auction], deposit: 0n})
    await cli(f, 'bid', '12', '4 A')
    expect(f.sent).toEqual([
        ['core.vaulta::transfer', 'atomicmarket::assertauct', 'atomicmarket::auctionbid'],
    ])
    expect(out.join('\n')).toContain('You lead')
})

test('bid in the wrong token names the auction token', async () => {
    const auction = listing({kind: 'auction', id: '12', endsAt: 5000, price: {...EOS, units: 1n}})
    const f = fake({listings: [auction]})
    await cli(f, 'bid', '12', '4')
    expect(err[0]).toContain('takes EOS')
})

test('claim without an id claims every ended auction owed to the account', async () => {
    const won = listing({
        kind: 'auction',
        id: '1',
        state: 'sold',
        endsAt: 500,
        bids: [{account: 'bob', units: 1n, at: 1, txid: ''}],
    })
    const sold = listing({
        kind: 'auction',
        id: '2',
        seller: 'bob',
        state: 'sold',
        endsAt: 500,
        bids: [{account: 'dave', units: 1n, at: 1, txid: ''}],
    })
    const running = listing({kind: 'auction', id: '3', endsAt: 5000})
    const f = fake({listings: [won, sold, running]})
    await cli(f, 'claim')
    expect(f.sent).toEqual([['atomicmarket::auctclaimbuy', 'atomicmarket::auctclaimsel']])
    expect(out[0]).toContain('Claimed 2 auctions')
})

test('withdraw without an amount empties every nonzero deposit', async () => {
    const f = fake({deposit: 25000n})
    await cli(f, 'withdraw')
    expect(f.sent).toEqual([['atomicmarket::withdraw']])
    expect(out[0]).toContain('Withdrew 2.5000 A')
})

test('withdraw more than the deposit stops before signing', async () => {
    const f = fake({deposit: 25000n})
    await cli(f, 'withdraw', '3')
    expect(f.sent).toEqual([])
    expect(err[0]).toContain('holds 2.5000 A')
})

const iron: Market.ListingItem = {
    assetId: '1099511700999',
    itemId: null,
    name: 'Iron',
    quantity: 5,
    stats: 0n,
    schema: 'v1.ore',
    templateId: 1,
    modules: [],
}

function seller(opts: Parameters<typeof fake>[0] & {traces?: unknown[]; owned?: boolean} = {}) {
    const f = fake(opts)
    f.deps.account = () => 'bob'
    f.deps.ownedAsset = async (_account, assetId) =>
        opts.owned === false || assetId !== iron.assetId ? null : iron
    const send = f.deps.transact
    f.deps.transact = async (actions, description) => {
        const result = await send(actions, description)
        return {...result, traces: opts.traces}
    }
    return f
}

test('sell lists the asset and reads the sale id from the log trace', async () => {
    const traces = [{act: {account: 'atomicmarket', name: 'lognewsale', data: {sale_id: 812}}}]
    const f = seller({traces})
    await cli(f, 'sell', iron.assetId, '4')
    expect(f.sent).toEqual([['atomicmarket::announcesale', 'atomicassets::createoffer']])
    expect(out[0]).toContain('Listed sale 812')
    expect(out[0]).toContain('4.0000 A')
    expect(out.join('\n')).toContain(`shiploadcli market cancel ${iron.assetId}`)
})

test('sell --json carries the listing fields and tx', async () => {
    const traces = [{act: {account: 'atomicmarket', name: 'lognewsale', data: {sale_id: 812}}}]
    const f = seller({traces})
    await cli(f, 'sell', iron.assetId, '4.0000 EOS', '--json')
    const json = JSON.parse(out.join('\n'))
    expect(json.tx).toBe('abc123')
    expect(json.sale.id).toBe('812')
    expect(json.sale.price).toBe('4.0000 EOS')
    expect(json.sale.items[0].asset_id).toBe(iron.assetId)
})

test('sell an asset the account does not hold stops before signing', async () => {
    const f = seller({owned: false})
    await cli(f, 'sell', iron.assetId, '4')
    expect(f.sent).toEqual([])
    expect(err[0]).toContain('shiploadcli nft')
    expect(process.exitCode).toBe(1)
})

test('sell an asset already listed names the listing', async () => {
    const f = seller({listings: [listing({seller: 'bob', items: [iron]})]})
    await cli(f, 'sell', iron.assetId, '4')
    expect(f.sent).toEqual([])
    expect(err[0]).toContain('already in sale 77')
})

test('sell without the trading tier exits non-zero with one signing link', async () => {
    const f = seller({status: 'handed-off'})
    await cli(f, 'sell', iron.assetId, '4')
    expect(out).toContain('https://sign.test/esr')
    expect(process.exitCode).toBe(1)
})

test('auction transfers the asset and checks the duration before signing', async () => {
    const traces = [{act: {account: 'atomicmarket', name: 'lognewauct', data: {auction_id: 9}}}]
    const f = seller({traces})
    await cli(f, 'auction', iron.assetId, '2', '--duration', '12h')
    expect(f.sent).toEqual([['atomicmarket::announceauct', 'atomicassets::transfer']])
    expect(out[0]).toContain('Listed auction 9')
    expect(out.join('\n')).toContain('shiploadcli market claim 9')

    const g = seller({})
    await cli(g, 'auction', iron.assetId, '2', '--duration', '45d')
    expect(g.sent).toEqual([])
    expect(err.join('\n')).toContain('2 minutes to 30 days')
})

test('cancel finds the open sale holding the asset', async () => {
    const f = seller({listings: [listing({seller: 'bob', items: [iron]})]})
    await cli(f, 'cancel', iron.assetId)
    expect(f.sent).toEqual([['atomicmarket::cancelsale']])
    expect(out[0]).toContain('Cancelled sale 77')
})

test('cancel an auction with bids points at claim instead', async () => {
    const auction = listing({
        kind: 'auction',
        id: '12',
        seller: 'bob',
        endsAt: 5000,
        items: [iron],
        bids: [{account: 'dave', units: 40000n, at: 1, txid: ''}],
    })
    const f = seller({listings: [auction]})
    await cli(f, 'cancel', iron.assetId)
    expect(f.sent).toEqual([])
    expect(err[0]).toContain('shiploadcli market claim 12')
})

test('cancel takes back an ended auction with no bids', async () => {
    const auction = listing({kind: 'auction', id: '12', seller: 'bob', endsAt: 500, items: [iron]})
    const f = seller({listings: [auction]})
    await cli(f, 'cancel', iron.assetId)
    expect(f.sent).toEqual([['atomicmarket::cancelauct']])
})

test('mine groups listed, bidding and waiting to claim', async () => {
    const mySale = listing({seller: 'bob', items: [iron]})
    const leading = listing({
        kind: 'auction',
        id: '20',
        endsAt: 5000,
        bids: [{account: 'bob', units: 50000n, at: 1, txid: ''}],
    })
    const outbid = listing({
        kind: 'auction',
        id: '21',
        endsAt: 5000,
        bids: [
            {account: 'dave', units: 60000n, at: 2, txid: ''},
            {account: 'bob', units: 50000n, at: 1, txid: ''},
        ],
    })
    const won = listing({
        kind: 'auction',
        id: '22',
        state: 'sold',
        endsAt: 500,
        bids: [{account: 'bob', units: 1n, at: 1, txid: ''}],
    })
    const f = seller({listings: [mySale, leading, outbid, won]})
    await cli(f, 'mine', '--json')
    const json = JSON.parse(out.join('\n'))
    expect(json.listed.map((l: {id: string}) => l.id)).toEqual(['77'])
    expect(json.bidding.map((l: {id: string; leading: boolean}) => [l.id, l.leading])).toEqual([
        ['20', true],
        ['21', false],
    ])
    expect(json.claim.map((l: {id: string; side: string}) => [l.id, l.side])).toEqual([
        ['22', 'buyer'],
    ])
})

test('ledger lists sales with fees and purchases, won auctions included, newest first', async () => {
    const sold = listing({
        id: '30',
        seller: 'bob',
        buyer: 'carol',
        state: 'sold',
        price: {...A, units: 100000n},
        collectionFee: 0.05,
        updatedAt: 2000,
    })
    const won = listing({
        kind: 'auction',
        id: '31',
        buyer: 'bob',
        state: 'sold',
        endsAt: 500,
        price: {...A, units: 50000n},
        bids: [{account: 'bob', units: 50000n, at: 1, txid: ''}],
        updatedAt: 3000,
    })
    const open = listing({id: '32', seller: 'bob'})
    const f = fake({listings: [sold, won, open]})
    await cli(f, 'ledger', '--json')
    const json = JSON.parse(out.join('\n'))
    expect(json.account).toBe('bob')
    expect(json.trades.map((t: {side: string; id: string}) => [t.side, t.id])).toEqual([
        ['bought', '31'],
        ['sold', '30'],
    ])
    expect(json.trades[0]).toMatchObject({counterparty: 'alice', net: '5.0000 A', unclaimed: true})
    expect(json.trades[1]).toMatchObject({
        counterparty: 'carol',
        price: '10.0000 A',
        fees: {
            maker_marketplace: '0.1000 A',
            taker_marketplace: '0.1000 A',
            collection: '0.5000 A',
        },
        net: '9.3000 A',
        unclaimed: false,
    })
    expect(f.queries.every((q) => q.states === 'sold')).toBe(true)
    expect(f.queries.filter((q) => q.buyer === 'bob')).toHaveLength(2)
    expect(f.sent).toEqual([])
})

test('ledger text names the claim still owed and totals per token', async () => {
    const won = listing({
        kind: 'auction',
        id: '31',
        buyer: 'bob',
        state: 'sold',
        endsAt: 500,
        bids: [{account: 'bob', units: 40000n, at: 1, txid: ''}],
    })
    await cli(fake({listings: [won]}), 'ledger')
    const text = out.join('\n')
    expect(text).toContain('bought  auction 31')
    expect(text).toContain('claim: shiploadcli market claim 31')
    expect(text).toContain('0.0000 A received, 4.0000 A paid')
})

test('ledger without trades says so', async () => {
    await cli(fake({}), 'ledger', 'dave')
    expect(out.join('\n')).toBe('No completed market trades for dave.')
})
