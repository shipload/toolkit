import {eligibleUpgrades, getItem, getRecipe, type Recipe, ServerTypes} from '@shipload/sdk'
import type {ResolvedCargoInput} from './cargo-resolve'
import {safeItemName} from './cargo-table'
import {formatEnergyAmount} from './format'
import {ValidationError} from './validate'

function label(itemId: number): string {
    return `${safeItemName(itemId)} (${itemId})`
}

export function requireUpgradeRecipe(targetItemId: number): Recipe {
    const recipe = getRecipe(targetItemId)
    if (!recipe) {
        throw new ValidationError(
            `No recipe makes item ${targetItemId}.`,
            'list recipes with `shiploadcli recipe`'
        )
    }
    if (!recipe.sourceSubclasses?.length) {
        throw new ValidationError(
            `${label(targetItemId)} is not an upgrade: its recipe starts from components, not from an existing entity.`,
            `craft it with \`craft\` or \`craftjob\`, then \`deploy\` it; see \`shiploadcli recipe ${targetItemId}\``
        )
    }
    return recipe
}

export function requireEligibleSource(recipe: Recipe, sourceItemId: number): void {
    const sources = recipe.sourceSubclasses ?? []
    if (sources.includes(sourceItemId)) return
    const options = eligibleUpgrades(sourceItemId).map((r) => label(r.outputItemId))
    throw new ValidationError(
        `${label(recipe.outputItemId)} upgrades from ${sources.map(label).join(' or ')}, and the target is a ${label(sourceItemId)}.`,
        options.length > 0
            ? `a ${safeItemName(sourceItemId)} upgrades to ${options.join(', ')}`
            : `a ${safeItemName(sourceItemId)} has no upgrades`
    )
}

export function validateUpgradeInputs(recipe: Recipe, resolved: ResolvedCargoInput[]): void {
    const sources = recipe.sourceSubclasses ?? []
    const slots = recipe.inputs.filter((i) => !sources.includes(i.itemId))
    for (const r of resolved) {
        if (!slots.some((s) => s.itemId === r.itemId)) {
            throw new ValidationError(
                `${label(recipe.outputItemId)} does not take ${label(r.itemId)}.`,
                `it takes ${slots.map((s) => `${s.quantity} ${label(s.itemId)}`).join(' and ')}; the hull being upgraded is not listed as an input`
            )
        }
    }
    for (const slot of slots) {
        const provided = resolved
            .filter((r) => r.itemId === slot.itemId)
            .reduce((sum, r) => sum + r.quantity, 0)
        if (provided !== slot.quantity) {
            throw new ValidationError(
                `${label(recipe.outputItemId)} needs ${slot.quantity} ${label(slot.itemId)}, got ${provided}.`
            )
        }
    }
}

export function upgradeCargoItems(resolved: ResolvedCargoInput[]): ServerTypes.cargo_item[] {
    return resolved.map((i) =>
        ServerTypes.cargo_item.from({
            item_id: i.itemId,
            quantity: i.quantity,
            stats: i.stackId,
            modules: i.modules ?? [],
        })
    )
}

export function upgradeInputMass(resolved: ResolvedCargoInput[]): number {
    return resolved.reduce((sum, r) => sum + Number(getItem(r.itemId).mass) * r.quantity, 0)
}

export interface UpgradeReadiness {
    builderId: bigint
    targetId: bigint
    builderAt: {x: bigint; y: bigint}
    targetAt: {x: bigint; y: bigint}
    hasBuilder: boolean
    generatorCapacity?: number
    energy: number
    energyCost: number
    targetIdle: boolean
}

export function upgradeIssues(r: UpgradeReadiness): string[] {
    const issues: string[] = []
    if (r.builderId === r.targetId) {
        issues.push('An entity cannot upgrade itself: run this from a different ship with a Builder module.')
    }
    if (!r.hasBuilder) {
        issues.push(
            `Entity ${r.builderId} has no Builder module. Install one with \`addmodule\`, or book the upgrade at a Construction Dock with \`buildjob\`.`
        )
    }
    if (r.generatorCapacity === undefined) {
        issues.push(`Entity ${r.builderId} has no Generator to power the build.`)
    }
    if (r.builderAt.x !== r.targetAt.x || r.builderAt.y !== r.targetAt.y) {
        issues.push(
            `The builder is at (${r.builderAt.x}, ${r.builderAt.y}) and the target is at (${r.targetAt.x}, ${r.targetAt.y}); travel one to the other first.`
        )
    }
    if (!r.targetIdle) {
        issues.push(
            `Entity ${r.targetId} has tasks queued; the target must be idle. Wait for it and \`resolve\` it first.`
        )
    }
    if (r.generatorCapacity !== undefined && r.energyCost > r.generatorCapacity) {
        issues.push(
            `The build needs ${formatEnergyAmount(r.energyCost)} energy, above the builder's capacity of ${formatEnergyAmount(r.generatorCapacity)}.`
        )
    } else if (r.generatorCapacity !== undefined && r.energyCost > r.energy) {
        issues.push(
            `The build needs ${formatEnergyAmount(r.energyCost)} energy and the builder has ${formatEnergyAmount(r.energy)}; add --recharge.`
        )
    }
    return issues
}
