import type {Listing, Price} from './types'

export type TradeSide = 'sold' | 'bought'

export interface MarketFees {
    maker: number
    taker: number
}

export interface TradeFees {
    maker: bigint
    taker: bigint
    collection: bigint
}

export interface Trade {
    side: TradeSide
    listing: Listing
    counterparty: string
    at: number
    price: Price
    fees: TradeFees
    proceeds: bigint
}

// atomicmarket truncates each cut: (uint64_t)(fee * amount)
function cut(units: bigint, fee: number): bigint {
    if (!(fee > 0)) return 0n
    return BigInt(Math.floor(Number(units) * fee))
}

export function feesFor(price: Price, fees: MarketFees, collectionFee: number): TradeFees {
    return {
        maker: cut(price.units, fees.maker),
        taker: cut(price.units, fees.taker),
        collection: cut(price.units, collectionFee),
    }
}

export function tradesOf(account: string, listings: Listing[], fees: MarketFees): Trade[] {
    const seen = new Set<string>()
    const trades: Trade[] = []
    for (const listing of listings) {
        if (listing.state !== 'sold' || !listing.buyer) continue
        const side: TradeSide | null =
            listing.seller === account ? 'sold' : listing.buyer === account ? 'bought' : null
        if (!side) continue
        const key = `${listing.kind} ${listing.id}`
        if (seen.has(key)) continue
        seen.add(key)
        const taken = feesFor(listing.price, fees, listing.collectionFee)
        trades.push({
            side,
            listing,
            counterparty: side === 'sold' ? listing.buyer : listing.seller,
            at: listing.updatedAt,
            price: listing.price,
            fees: taken,
            proceeds: listing.price.units - taken.maker - taken.taker - taken.collection,
        })
    }
    return trades.sort((a, b) => b.at - a.at)
}
