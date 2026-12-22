import {describe, expect, test} from 'bun:test'
import {Market} from '../src'
import {abi as tokenAbi} from '../src/contracts/token'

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
                itemId: 101,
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

function names(actions: {account: unknown; name: unknown}[]) {
    return actions.map((a) => `${a.account}::${a.name}`)
}

describe('purchaseActions', () => {
    test('a covered deposit buys without a transfer', () => {
        const actions = Market.purchaseActions('bob', listing(), 50000n)
        expect(names(actions)).toEqual(['atomicmarket::assertsale', 'atomicmarket::purchasesale'])
    })

    test('a short deposit tops up the shortfall first, on the price token', () => {
        const actions = Market.purchaseActions('bob', listing(), 15000n)
        expect(names(actions)).toEqual([
            'core.vaulta::transfer',
            'atomicmarket::assertsale',
            'atomicmarket::purchasesale',
        ])
        const transfer = actions[0].decodeData(tokenAbi) as {
            to: {toString(): string}
            quantity: {toString(): string}
            memo: string
        }
        expect(String(transfer.to)).toBe('atomicmarket')
        expect(String(transfer.quantity)).toBe('2.5000 A')
        expect(transfer.memo).toBe('deposit')
    })
})

describe('bidActions', () => {
    test('tops up only the gap between the bid and the deposit', () => {
        const auction = listing({kind: 'auction', price: {...EOS, units: 10000n}})
        const actions = Market.bidActions('bob', auction, 30000n, 10000n)
        expect(names(actions)).toEqual([
            'eosio.token::transfer',
            'atomicmarket::assertauct',
            'atomicmarket::auctionbid',
        ])
    })
})

describe('minimumBid', () => {
    test('a first bid may equal the starting price', () => {
        expect(Market.minimumBid(listing({kind: 'auction'}), 0.1)).toBe(40000n)
    })

    test('a later bid clears the current one by the increase', () => {
        const bids = [{account: 'dave', units: 40000n, at: 1, txid: ''}]
        expect(Market.minimumBid(listing({kind: 'auction', bids}), 0.1)).toBe(44000n)
    })
})

describe('pendingClaim', () => {
    const ended = listing({
        kind: 'auction',
        state: 'sold',
        endsAt: 100,
        bids: [{account: 'bob', units: 40000n, at: 1, txid: ''}],
    })

    test('the winner claims items and the seller claims proceeds', () => {
        expect(Market.pendingClaim(ended, 'bob', 200)).toBe('buyer')
        expect(Market.pendingClaim(ended, 'alice', 200)).toBe('seller')
        expect(Market.pendingClaim(ended, 'carol', 200)).toBeNull()
    })

    test('a running or claimed auction owes nothing', () => {
        expect(Market.pendingClaim(ended, 'bob', 50)).toBeNull()
        expect(Market.pendingClaim({...ended, claimedByBuyer: true}, 'bob', 200)).toBeNull()
    })
})

describe('parsePrice', () => {
    const tokens = [A, EOS]

    test('a bare number means A', () => {
        expect(Market.parsePrice('4', tokens)).toEqual({...A, units: 40000n})
    })

    test('a symbol picks the token', () => {
        expect(Market.parsePrice('4.5 EOS', tokens)).toEqual({...EOS, units: 45000n})
        expect(Market.parsePrice('4.0000 A', tokens).units).toBe(40000n)
    })

    test('rejects unknown symbols, extra decimals and zero', () => {
        expect(() => Market.parsePrice('4 WAX', tokens)).toThrow('does not trade WAX')
        expect(() => Market.parsePrice('4.00001', tokens)).toThrow('4 decimals')
        expect(() => Market.parsePrice('0', tokens)).toThrow('above zero')
        expect(() => Market.parsePrice('four', tokens)).toThrow('not an amount')
    })
})
