import {getCarriedItemStatSlots, getItem, getResources, type ResourceCategory} from '@shipload/sdk'
import {InvalidArgumentError} from 'commander'
import {parseUint32} from './args'

export function findStatSlot(itemId: number, name: string) {
    let slots: ReturnType<typeof getCarriedItemStatSlots> = []
    try {
        slots = getCarriedItemStatSlots(itemId)
    } catch {}
    const slot = slots.find((entry) =>
        [entry.key, entry.label, entry.abbreviation].some(
            (value) => value.toLowerCase() === name.toLowerCase()
        )
    )
    return {slot, slots}
}

export interface ResourceSelector {
    label: string
    itemIds: number[]
    stat?: NonNullable<ReturnType<typeof findStatSlot>['slot']>
}

export function parseResourceSelector(input: string, best?: string): ResourceSelector {
    const match = /^([^:]*)(?::(any|best\(([^():]+)\)))?$/i.exec(input)
    if (!match) throw new InvalidArgumentError(`Invalid resource selector "${input}".`)
    const category = match[1].toLowerCase()
    let items: ReturnType<typeof getResources>
    let numericId: number | undefined
    try {
        numericId = parseUint32(category)
    } catch {}
    if (numericId !== undefined) {
        try {
            const item = getItem(numericId)
            items = item.type === 'resource' ? [item] : []
        } catch {
            items = []
        }
    } else {
        const categories: ResourceCategory[] = ['gas', 'ore', 'crystal', 'regolith', 'biomass']
        items = categories.includes(category as ResourceCategory)
            ? getResources({category: category as ResourceCategory})
            : []
    }
    if (!items.length && numericId === undefined)
        throw new InvalidArgumentError(`Unknown resource or category "${match[1]}".`)
    if (best && match[2])
        throw new InvalidArgumentError('Use either a selector modifier or --best, not both.')
    const statName = best ?? match[3]
    let stat: ResourceSelector['stat']
    if (statName) {
        const result = findStatSlot(items[0]?.id ?? numericId ?? 0, statName)
        if (!result.slot)
            throw new InvalidArgumentError(
                `Unknown stat ${statName} for ${match[1]}. Valid stats: ${result.slots.map((entry) => entry.abbreviation).join(', ') || 'none'}.`
            )
        stat = result.slot
    }
    return {
        label: input,
        itemIds: numericId === undefined ? items.map((item) => item.id) : [numericId],
        stat,
    }
}

export function compareResourceHits(
    left: {
        coord: {x: number; y: number}
        stratumIndex: number
        distance: number
        stats: {stat1: number; stat2: number; stat3: number}
    },
    right: {
        coord: {x: number; y: number}
        stratumIndex: number
        distance: number
        stats: {stat1: number; stat2: number; stat3: number}
    },
    selector: ResourceSelector
): number {
    if (selector.stat) {
        const key = `stat${selector.stat.index + 1}` as 'stat1' | 'stat2' | 'stat3'
        const difference = right.stats[key] - left.stats[key]
        if (difference) return difference
    }
    return (
        left.distance - right.distance ||
        left.coord.x - right.coord.x ||
        left.coord.y - right.coord.y ||
        left.stratumIndex - right.stratumIndex
    )
}
