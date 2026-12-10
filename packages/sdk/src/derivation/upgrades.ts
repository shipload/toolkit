import recipes from '../data/recipes.json'
import type {Recipe} from '../data/recipes-runtime'

const bySource = new Map<number, Recipe[]>()
for (const r of recipes as Recipe[]) {
    for (const source of r.sourceSubclasses ?? []) {
        const list = bySource.get(source) ?? []
        list.push(r)
        bySource.set(source, list)
    }
}

const byOutput = new Map<number, Recipe>()
for (const r of recipes as Recipe[]) byOutput.set(r.outputItemId, r)

export function eligibleUpgrades(entityItemId: number): Recipe[] {
    return bySource.get(entityItemId) ?? []
}

export interface UpgradeLadderNode {
    itemId: number
    next: UpgradeLadderNode[]
}

export interface UpgradeLadder {
    itemId: number
    upgrades: UpgradeLadderNode[]
    sources: UpgradeLadderNode[]
}

function walk(
    itemId: number,
    step: (id: number) => number[],
    path: ReadonlySet<number>
): UpgradeLadderNode[] {
    const nodes: UpgradeLadderNode[] = []
    for (const id of step(itemId)) {
        if (path.has(id)) continue
        nodes.push({itemId: id, next: walk(id, step, new Set(path).add(id))})
    }
    return nodes
}

const upgradesOf = (id: number) => eligibleUpgrades(id).map((r) => r.outputItemId)
const sourcesOf = (id: number) => byOutput.get(id)?.sourceSubclasses ?? []

export function upgradeLadder(itemId: number): UpgradeLadder {
    const root = new Set([itemId])
    return {
        itemId,
        upgrades: walk(itemId, upgradesOf, root),
        sources: walk(itemId, sourcesOf, root),
    }
}
