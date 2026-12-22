import {tryGetItem} from '../data/catalog'
import {type ItemStarRating, starRatingForItem} from '../derivation/item-stars'
import type {Listing, ListingItem} from './types'

function rate(itemId: number | null, stats: bigint): ItemStarRating | null {
    if (itemId === null || !tryGetItem(itemId)) return null
    return starRatingForItem(itemId, stats) ?? null
}

export function isWrappedEntity(item: ListingItem): boolean {
    return item.itemId !== null && tryGetItem(item.itemId)?.type === 'entity'
}

export function listingItemStars(item: ListingItem): ItemStarRating | null {
    return rate(item.itemId, item.stats)
}

export function moduleStars(module: {itemId: number; stats: bigint}): ItemStarRating | null {
    return rate(module.itemId, module.stats)
}

export function meetsMinStars(listing: Listing, min: number): boolean {
    return (
        listing.items.length > 0 &&
        listing.items.every((item) => (listingItemStars(item)?.rating ?? -1) >= min)
    )
}
