import {Action, type ABIDef, Asset, type NameType, PermissionLevel} from '@wharfkit/antelope'
import {abi as tokenAbi} from '../contracts/token'
import type {Listing, MarketToken, Price} from './types'

export const MARKET_ACCOUNT = 'atomicmarket'

const field = (name: string, type: string) => ({name, type})

const MARKET_ABI: ABIDef = {
    version: 'eosio::abi/1.2',
    types: [],
    structs: [
        {
            name: 'assertsale',
            base: '',
            fields: [
                field('sale_id', 'uint64'),
                field('asset_ids_to_assert', 'uint64[]'),
                field('listing_price_to_assert', 'asset'),
                field('settlement_symbol_to_assert', 'symbol'),
            ],
        },
        {
            name: 'purchasesale',
            base: '',
            fields: [
                field('buyer', 'name'),
                field('sale_id', 'uint64'),
                field('intended_delphi_median', 'uint64'),
                field('taker_marketplace', 'name'),
            ],
        },
        {
            name: 'assertauct',
            base: '',
            fields: [field('auction_id', 'uint64'), field('asset_ids_to_assert', 'uint64[]')],
        },
        {
            name: 'auctionbid',
            base: '',
            fields: [
                field('bidder', 'name'),
                field('auction_id', 'uint64'),
                field('bid', 'asset'),
                field('taker_marketplace', 'name'),
            ],
        },
        {name: 'auctclaimbuy', base: '', fields: [field('auction_id', 'uint64')]},
        {name: 'auctclaimsel', base: '', fields: [field('auction_id', 'uint64')]},
        {
            name: 'withdraw',
            base: '',
            fields: [field('owner', 'name'), field('token_to_withdraw', 'asset')],
        },
    ],
    actions: [
        'assertsale',
        'purchasesale',
        'assertauct',
        'auctionbid',
        'auctclaimbuy',
        'auctclaimsel',
        'withdraw',
    ].map((name) => ({name, type: name, ricardian_contract: ''})),
    tables: [],
    ricardian_clauses: [],
}

export interface MarketActionOptions {
    market?: string
    marketplace?: string
}

export function toAsset(token: MarketToken, units: bigint): Asset {
    return Asset.fromUnits(units.toString(), `${token.precision},${token.symbol}`)
}

function auth(actor: NameType): PermissionLevel[] {
    return [PermissionLevel.from({actor, permission: 'active'})]
}

function marketAction(
    opts: MarketActionOptions,
    actor: NameType,
    name: string,
    data: Record<string, unknown>
): Action {
    return Action.from(
        {account: opts.market ?? MARKET_ACCOUNT, name, authorization: auth(actor), data},
        MARKET_ABI
    )
}

export function depositShortfall(needed: bigint, deposit: bigint): bigint {
    return needed > deposit ? needed - deposit : 0n
}

export function depositTopUp(
    owner: NameType,
    token: MarketToken,
    units: bigint,
    opts: MarketActionOptions = {}
): Action[] {
    if (units <= 0n) return []
    return [
        Action.from(
            {
                account: token.contract,
                name: 'transfer',
                authorization: auth(owner),
                data: {
                    from: owner,
                    to: opts.market ?? MARKET_ACCOUNT,
                    quantity: toAsset(token, units),
                    memo: 'deposit',
                },
            },
            tokenAbi
        ),
    ]
}

export function purchaseActions(
    buyer: NameType,
    sale: Listing,
    deposit: bigint,
    opts: MarketActionOptions = {}
): Action[] {
    const price = toAsset(sale.price, sale.price.units)
    return [
        ...depositTopUp(buyer, sale.price, depositShortfall(sale.price.units, deposit), opts),
        marketAction(opts, buyer, 'assertsale', {
            sale_id: sale.id,
            asset_ids_to_assert: sale.items.map((item) => item.assetId),
            listing_price_to_assert: price,
            settlement_symbol_to_assert: price.symbol,
        }),
        marketAction(opts, buyer, 'purchasesale', {
            buyer,
            sale_id: sale.id,
            intended_delphi_median: 0,
            taker_marketplace: opts.marketplace ?? '',
        }),
    ]
}

export function bidActions(
    bidder: NameType,
    auction: Listing,
    units: bigint,
    deposit: bigint,
    opts: MarketActionOptions = {}
): Action[] {
    return [
        ...depositTopUp(bidder, auction.price, depositShortfall(units, deposit), opts),
        marketAction(opts, bidder, 'assertauct', {
            auction_id: auction.id,
            asset_ids_to_assert: auction.items.map((item) => item.assetId),
        }),
        marketAction(opts, bidder, 'auctionbid', {
            bidder,
            auction_id: auction.id,
            bid: toAsset(auction.price, units),
            taker_marketplace: opts.marketplace ?? '',
        }),
    ]
}

export type ClaimSide = 'buyer' | 'seller'

export function claimAction(
    actor: NameType,
    auctionId: string,
    side: ClaimSide,
    opts: MarketActionOptions = {}
): Action {
    return marketAction(opts, actor, side === 'buyer' ? 'auctclaimbuy' : 'auctclaimsel', {
        auction_id: auctionId,
    })
}

export function withdrawAction(
    owner: NameType,
    amount: Price,
    opts: MarketActionOptions = {}
): Action {
    return marketAction(opts, owner, 'withdraw', {
        owner,
        token_to_withdraw: toAsset(amount, amount.units),
    })
}

export function minimumBid(auction: Listing, minimumBidIncrease: number): bigint {
    if (auction.bids.length === 0) return auction.price.units
    const next = BigInt(Math.ceil(Number(auction.price.units) * (1 + minimumBidIncrease)))
    return next > auction.price.units ? next : auction.price.units + 1n
}

export function leadingBidder(auction: Listing): string | null {
    return auction.bids[0]?.account ?? auction.buyer ?? null
}

export function pendingClaim(auction: Listing, account: string, now: number): ClaimSide | null {
    if (auction.kind !== 'auction') return null
    if (auction.state !== 'listed' && auction.state !== 'sold') return null
    if (auction.endsAt === null || auction.endsAt > now) return null
    const winner = leadingBidder(auction)
    if (!winner) return null
    if (winner === account && !auction.claimedByBuyer) return 'buyer'
    if (auction.seller === account && !auction.claimedBySeller) return 'seller'
    return null
}

export function parsePrice(text: string, tokens: readonly MarketToken[], fallback = 'A'): Price {
    const match = text.trim().match(/^(\d+(?:\.\d+)?)(?:\s+([A-Z]{1,7}))?$/)
    if (!match) throw new Error(`"${text}" is not an amount; use 4, 4 A or 4.0000 EOS`)
    const [, number, symbolText] = match
    const symbol = symbolText ?? fallback
    const token = tokens.find((t) => t.symbol === symbol)
    if (!token) {
        const known = tokens.map((t) => t.symbol).join(', ')
        throw new Error(`The market does not trade ${symbol}; it takes ${known}`)
    }
    const [whole, frac = ''] = number.split('.')
    if (frac.length > token.precision) {
        throw new Error(`${symbol} has ${token.precision} decimals; "${number}" has ${frac.length}`)
    }
    const units = BigInt(whole + frac.padEnd(token.precision, '0'))
    if (units <= 0n) throw new Error('The amount must be above zero')
    return {...token, units}
}
