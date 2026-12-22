import {Action, type ABIDef, Asset, type NameType, PermissionLevel} from '@wharfkit/antelope'
import {abi as tokenAbi} from '../contracts/token'
import {ATOMICASSETS_ABI, ATOMICASSETS_ACCOUNT} from '../nft/atomicassets'
import type {Listing, ListingKind, MarketToken, Price} from './types'

export const MARKET_ACCOUNT = 'atomicmarket'

const field = (name: string, type: string) => ({name, type})

const MARKET_ABI: ABIDef = {
    version: 'eosio::abi/1.2',
    types: [],
    structs: [
        {
            name: 'announcesale',
            base: '',
            fields: [
                field('seller', 'name'),
                field('asset_ids', 'uint64[]'),
                field('listing_price', 'asset'),
                field('settlement_symbol', 'symbol'),
                field('maker_marketplace', 'name'),
            ],
        },
        {
            name: 'announceauct',
            base: '',
            fields: [
                field('seller', 'name'),
                field('asset_ids', 'uint64[]'),
                field('starting_bid', 'asset'),
                field('duration', 'uint32'),
                field('maker_marketplace', 'name'),
            ],
        },
        {name: 'cancelsale', base: '', fields: [field('sale_id', 'uint64')]},
        {name: 'cancelauct', base: '', fields: [field('auction_id', 'uint64')]},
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
        'announcesale',
        'announceauct',
        'cancelsale',
        'cancelauct',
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
    assets?: string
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

function assetsAction(
    opts: MarketActionOptions,
    actor: NameType,
    name: string,
    data: Record<string, unknown>
): Action {
    return Action.from(
        {
            account: opts.assets ?? ATOMICASSETS_ACCOUNT,
            name,
            authorization: auth(actor),
            data,
        },
        ATOMICASSETS_ABI
    )
}

export function saleActions(
    seller: NameType,
    assetIds: readonly string[],
    price: Price,
    opts: MarketActionOptions = {}
): Action[] {
    const listing = toAsset(price, price.units)
    return [
        marketAction(opts, seller, 'announcesale', {
            seller,
            asset_ids: [...assetIds],
            listing_price: listing,
            settlement_symbol: listing.symbol,
            maker_marketplace: opts.marketplace ?? '',
        }),
        assetsAction(opts, seller, 'createoffer', {
            sender: seller,
            recipient: opts.market ?? MARKET_ACCOUNT,
            sender_asset_ids: [...assetIds],
            recipient_asset_ids: [],
            memo: 'sale',
        }),
    ]
}

export function auctionActions(
    seller: NameType,
    assetIds: readonly string[],
    startingBid: Price,
    durationSeconds: number,
    opts: MarketActionOptions = {}
): Action[] {
    return [
        marketAction(opts, seller, 'announceauct', {
            seller,
            asset_ids: [...assetIds],
            starting_bid: toAsset(startingBid, startingBid.units),
            duration: durationSeconds,
            maker_marketplace: opts.marketplace ?? '',
        }),
        assetsAction(opts, seller, 'transfer', {
            from: seller,
            to: opts.market ?? MARKET_ACCOUNT,
            asset_ids: [...assetIds],
            memo: 'auction',
        }),
    ]
}

export function cancelAction(
    seller: NameType,
    listing: Pick<Listing, 'kind' | 'id'>,
    opts: MarketActionOptions = {}
): Action {
    return listing.kind === 'sale'
        ? marketAction(opts, seller, 'cancelsale', {sale_id: listing.id})
        : marketAction(opts, seller, 'cancelauct', {auction_id: listing.id})
}

export type CancelBlock = 'bids' | 'closed'

export function cancelBlock(listing: Listing): CancelBlock | null {
    if (listing.state !== 'waiting' && listing.state !== 'listed') return 'closed'
    if (listing.kind === 'auction' && listing.bids.length > 0) return 'bids'
    return null
}

export const MIN_AUCTION_SECONDS = 120
export const MAX_AUCTION_SECONDS = 30 * 86_400
export const DEFAULT_AUCTION_SECONDS = 7 * 86_400

const DURATION_UNITS: Record<string, number> = {m: 60, h: 3600, d: 86_400}

export function parseDuration(text: string): number {
    const match = text.trim().match(/^(\d+)\s*([mhd])$/)
    if (!match) throw new Error(`"${text}" is not a duration; use 90m, 12h or 3d`)
    const seconds = Number(match[1]) * DURATION_UNITS[match[2]]
    if (seconds < MIN_AUCTION_SECONDS || seconds > MAX_AUCTION_SECONDS) {
        throw new Error(`An auction runs from 2 minutes to 30 days; ${text} is outside that`)
    }
    return seconds
}

interface TraceLike {
    act?: {account?: unknown; name?: unknown; data?: unknown}
    inline_traces?: TraceLike[]
}

function firstUint64(data: unknown, key: string): string | null {
    if (data && typeof data === 'object' && key in data) {
        return String((data as Record<string, unknown>)[key])
    }
    if (typeof data === 'string' && /^[0-9a-f]{16}/i.test(data)) {
        let value = 0n
        for (let i = 7; i >= 0; i--) {
            value = (value << 8n) | BigInt(Number.parseInt(data.slice(i * 2, i * 2 + 2), 16))
        }
        return value.toString()
    }
    return null
}

export function newListingId(
    traces: readonly unknown[] | undefined,
    kind: ListingKind,
    opts: MarketActionOptions = {}
): string | null {
    const market = opts.market ?? MARKET_ACCOUNT
    const name = kind === 'sale' ? 'lognewsale' : 'lognewauct'
    const key = kind === 'sale' ? 'sale_id' : 'auction_id'
    const stack = [...((traces ?? []) as TraceLike[])]
    while (stack.length > 0) {
        const trace = stack.shift() as TraceLike
        if (String(trace.act?.account) === market && String(trace.act?.name) === name) {
            const id = firstUint64(trace.act?.data, key)
            if (id !== null) return id
        }
        if (trace.inline_traces) stack.push(...trace.inline_traces)
    }
    return null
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
