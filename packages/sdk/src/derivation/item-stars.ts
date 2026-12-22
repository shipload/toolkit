import {getItem} from '../data/catalog'
import {decodeStat, getCarriedItemStatSlots} from './crafting'
import {findStatDefinition, getStatDefinitions} from './stats'
import {MAX_STARS_PER_STAT, starsForStat} from './stars'

export interface ItemStarRating {
    rating: number
    max: number
}

function carriedStatValues(itemId: number, stats: bigint): number[] {
    const item = getItem(itemId)
    if (item.type === 'resource') {
        if (!item.category) return []
        return getStatDefinitions(item.category).map((_, index) => decodeStat(stats, index))
    }
    return getCarriedItemStatSlots(itemId)
        .filter((slot) => findStatDefinition(slot.key))
        .map((slot) => decodeStat(stats, slot.index))
}

export function starRatingForItem(itemId: number, stats: bigint): ItemStarRating | undefined {
    const values = carriedStatValues(itemId, stats)
    if (values.length === 0) return undefined
    return {
        rating: values.reduce((n, value) => n + starsForStat(value), 0),
        max: values.length * MAX_STARS_PER_STAT,
    }
}
