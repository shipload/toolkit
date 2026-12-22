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
}

function fake(opts: {
    listings?: Market.Listing[]
    deposit?: bigint
    wallet?: bigint
    status?: TransactResult['status']
}): Fake {
    const deposits = new Map<string, bigint>([['A', opts.deposit ?? 0n]])
    const sent: string[][] = []
    const listings = opts.listings ?? []
    const deps: TradeDeps = {
        account: () => 'bob',
        api: () => ({
            listing: async (kind, id) =>
                listings.find((l) => l.kind === kind && l.id === id) ?? null,
            listings: async (query) => listings.filter((l) => l.kind === query.kind),
        }),
        tokens: async () => [A, EOS],
        deposit: async (_account, token) => deposits.get(token.symbol) ?? 0n,
        wallet: async () => opts.wallet ?? 1000000n,
        minimumBidIncrease: async () => 0.1,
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
    }
    return {deps, sent, deposits}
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
