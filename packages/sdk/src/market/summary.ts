import type {ItemStarRating} from '../derivation/item-stars'
import {isWrappedEntity, listingItemStars} from './stars'
import type {Listing, MarketToken, Price} from './types'

const UNIT_EXTRA_DIGITS = 4

export function priceString(price: Price): string {
    return `${decimal(price.units, price.precision)} ${price.symbol}`
}

export function unitPriceString(price: Price, quantity: number): string {
    const q = BigInt(Math.max(1, Math.trunc(quantity)))
    const scale = 10n ** BigInt(UNIT_EXTRA_DIGITS)
    const scaled = (price.units * scale + q / 2n) / q
    const full = decimal(scaled, price.precision + UNIT_EXTRA_DIGITS)
    const [whole, frac = ''] = full.split('.')
    let trimmed = frac
    while (trimmed.length > price.precision && trimmed.endsWith('0')) trimmed = trimmed.slice(0, -1)
    return `${trimmed ? `${whole}.${trimmed}` : whole} ${price.symbol}`
}

function decimal(units: bigint, precision: number): string {
    const negative = units < 0n
    const digits = (negative ? -units : units).toString().padStart(precision + 1, '0')
    const whole = precision > 0 ? digits.slice(0, -precision) : digits
    const frac = precision > 0 ? `.${digits.slice(-precision)}` : ''
    return `${negative ? '-' : ''}${whole}${frac}`
}

export interface PricePoint {
    listingId: string
    price: Price
    quantity: number
    at: number
}

export interface ItemMarketSummary {
    itemId: number
    name: string
    stars: ItemStarRating | null
    entity: boolean
    token: MarketToken
    openSales: number
    openAuctions: number
    bestAsk: PricePoint | null
    highestBid: PricePoint | null
    lastSale: PricePoint | null
    volume: {trades: number; quantity: number; units: bigint}
}

export function cheaperPerUnit(a: PricePoint, b: PricePoint): boolean {
    return a.price.units * BigInt(b.quantity) < b.price.units * BigInt(a.quantity)
}

function tokenKey(token: MarketToken): string {
    return `${token.contract}:${token.symbol}`
}

function single(listing: Listing) {
    return listing.items.length === 1 && listing.items[0].itemId !== null ? listing.items[0] : null
}

export interface SummaryInput {
    open: readonly Listing[]
    sold: readonly Listing[]
    since: number
}

export function summarizeMarket(input: SummaryInput): ItemMarketSummary[] {
    const rows = new Map<string, ItemMarketSummary>()
    const row = (listing: Listing): ItemMarketSummary | null => {
        const item = single(listing)
        if (!item || item.itemId === null) return null
        const entity = isWrappedEntity(item)
        const stars = entity ? null : listingItemStars(item)
        const key = `${item.itemId}|${stars?.rating ?? ''}|${tokenKey(listing.price)}`
        let entry = rows.get(key)
        if (!entry) {
            entry = {
                itemId: item.itemId,
                name: item.name,
                stars,
                entity,
                token: {
                    contract: listing.price.contract,
                    symbol: listing.price.symbol,
                    precision: listing.price.precision,
                },
                openSales: 0,
                openAuctions: 0,
                bestAsk: null,
                highestBid: null,
                lastSale: null,
                volume: {trades: 0, quantity: 0, units: 0n},
            }
            rows.set(key, entry)
        }
        return entry
    }

    for (const listing of input.open) {
        const entry = row(listing)
        if (!entry) continue
        const quantity = listing.items[0].quantity
        if (listing.kind === 'sale') {
            entry.openSales++
            if (entry.entity) continue
            const point = {
                listingId: listing.id,
                price: listing.price,
                quantity,
                at: listing.createdAt,
            }
            if (!entry.bestAsk || cheaperPerUnit(point, entry.bestAsk)) entry.bestAsk = point
            continue
        }
        entry.openAuctions++
        const bid = listing.bids[0]
        if (!bid || entry.entity) continue
        const point = {
            listingId: listing.id,
            price: {...listing.price, units: bid.units},
            quantity,
            at: bid.at,
        }
        if (!entry.highestBid || cheaperPerUnit(entry.highestBid, point)) entry.highestBid = point
    }

    for (const listing of input.sold) {
        if (listing.state !== 'sold') continue
        const entry = row(listing)
        if (!entry || entry.entity) continue
        const quantity = listing.items[0].quantity
        const point = {listingId: listing.id, price: listing.price, quantity, at: listing.updatedAt}
        if (!entry.lastSale || point.at > entry.lastSale.at) entry.lastSale = point
        if (point.at >= input.since) {
            entry.volume.trades++
            entry.volume.quantity += quantity
            entry.volume.units += listing.price.units
        }
    }

    return [...rows.values()].sort(
        (a, b) =>
            a.itemId - b.itemId ||
            (b.stars?.rating ?? -1) - (a.stars?.rating ?? -1) ||
            a.token.symbol.localeCompare(b.token.symbol)
    )
}
