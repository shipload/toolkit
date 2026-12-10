import {
    CATEGORY_LABELS,
    type DemandRow,
    formatMass,
    formatTier,
    getAllRecipes,
    getComponentDemand,
    getItem,
    getItemStatSlots,
    getRecipe,
    getRecipeConsumers,
    getResourceDemand,
    getStatDefinitions,
    ITEM_SHIP_T1_PACKED,
    type RecipeConsumer,
    type ResourceCategory,
    type ResourceDemand,
    typeLabel,
    upgradeLadder,
} from '@shipload/sdk'
import Table from 'cli-table3'
import type {Command} from 'commander'
import {parseUint32} from '../../lib/args'
import {server} from '../../lib/client'
import {formatOutput} from '../../lib/format'
import {renderUpgradeLadder} from '../../lib/upgrade-ladder'

interface WireRecipeInput {
    item_id: number
    quantity: number
}

interface StatSlot {
    sources: {input_index: number; input_stat_index: number}[]
}

interface Recipe {
    output_item_id: number
    output_mass: number
    inputs: WireRecipeInput[]
    stat_slots: StatSlot[]
    blend_weights: number[]
    output_item?: {id: number; mass: number}
    input_items?: {id: number; mass: number}[]
}

function inputUnitMass(i: WireRecipeInput): number | undefined {
    const itemId = Number(i.item_id)
    try {
        return getItem(itemId).mass
    } catch {
        return undefined
    }
}

function itemName(itemId: number): string {
    try {
        const item = getItem(itemId)
        return `${item.name} ${formatTier(item.tier)}`
    } catch {
        return `Item ${itemId}`
    }
}

function outputTypeLabel(itemId: number): string {
    try {
        const item = getItem(itemId)
        if (item.type === 'module' && item.moduleType) {
            const sub = item.moduleType.charAt(0).toUpperCase() + item.moduleType.slice(1)
            return `${sub} module`
        }
        return typeLabel(item.type)
    } catch {
        return ''
    }
}

// Resolve the stat label produced at slot.sources[k] for a recipe whose inputs
// match `inputs`. Recurses through component/module inputs by following their
// own recipes until it bottoms out at a resource input, where stat indices map
// to that resource's ResourceCategory stat definitions.
function resolveSourceStatLabel(
    inputs: WireRecipeInput[],
    inputIndex: number,
    statIndex: number
): string {
    const input = inputs[inputIndex]
    if (!input) return `stat ${statIndex}`
    const itemId = Number(input.item_id)
    let category: ResourceCategory | undefined
    try {
        const item = getItem(itemId)
        if (item.type === 'resource') category = item.category
    } catch {
        return `stat ${statIndex}`
    }
    if (category) {
        const def = getStatDefinitions(category)[statIndex]
        return def?.label ?? `stat ${statIndex}`
    }
    const sub = getRecipe(itemId)
    if (!sub) return `stat ${statIndex}`
    const slot = sub.statSlots[statIndex]
    if (!slot || slot.sources.length === 0) return `stat ${statIndex}`
    const subInputs: WireRecipeInput[] = sub.inputs.map((si) => ({
        item_id: si.itemId,
        quantity: si.quantity,
    }))
    const src = slot.sources[0]
    return resolveSourceStatLabel(subInputs, src.inputIndex, src.statIndex)
}

function borderlessTable(head: string[], aligns: ('left' | 'right')[]): Table.Table {
    return new Table({
        head,
        colAligns: aligns,
        chars: {
            top: '',
            'top-mid': '',
            'top-left': '',
            'top-right': '',
            bottom: '',
            'bottom-mid': '',
            'bottom-left': '',
            'bottom-right': '',
            left: '  ',
            'left-mid': '',
            mid: '',
            'mid-mid': '',
            right: '',
            'right-mid': '',
            middle: '  ',
        },
        style: {head: [], border: [], 'padding-left': 0, 'padding-right': 0},
    })
}

function trimEnds(s: string): string {
    return s
        .split('\n')
        .map((l) => l.trimEnd())
        .join('\n')
}

export function renderList(recipes: Recipe[]): string {
    const lines = [`Recipes (${recipes.length}):`]
    for (const r of recipes) {
        const inputs = r.inputs
            .map((i) => `${i.quantity}× ${itemName(Number(i.item_id))}`)
            .join(' + ')
        const output = itemName(r.output_item_id)
        lines.push(`  [${r.output_item_id}] ${output} ← ${inputs}`)
    }
    return lines.join('\n')
}

export function renderDetail(r: Recipe): string {
    const sections: string[] = []

    const outId = Number(r.output_item_id)
    const outType = outputTypeLabel(outId)
    const headerBits = [`Output: ${itemName(outId)}`]
    if (outType) headerBits.push(outType)
    headerBits.push(`mass ${formatMass(Number(r.output_mass))}`)
    sections.push(headerBits.join(' · '))

    const inputsTable = borderlessTable(
        ['Idx', 'Qty', 'Input', 'ID', 'Each', 'Total'],
        ['right', 'right', 'left', 'right', 'right', 'right']
    )
    let totalInputMass = 0
    for (let i = 0; i < r.inputs.length; i++) {
        const inp = r.inputs[i]
        const qty = Number(inp.quantity)
        const each = inputUnitMass(inp)
        const totalForRow = each !== undefined ? each * qty : undefined
        if (totalForRow !== undefined) totalInputMass += totalForRow
        const id = Number(inp.item_id)
        inputsTable.push([
            String(i),
            String(qty),
            itemName(id),
            String(id),
            each !== undefined ? formatMass(each) : '—',
            totalForRow !== undefined ? formatMass(totalForRow) : '—',
        ])
    }
    const inputsHeader =
        totalInputMass > 0
            ? `Inputs (${r.inputs.length}, ${formatMass(totalInputMass)} total):`
            : `Inputs (${r.inputs.length}):`
    sections.push([inputsHeader, trimEnds(inputsTable.toString())].join('\n'))

    const blendWeights = Array.isArray(r.blend_weights) ? r.blend_weights : []
    const blended = blendWeights.length > 0 || r.stat_slots.some((s) => s.sources.length > 1)
    const outputSlots = getItemStatSlots(outId)

    const slotHead = blended
        ? ['Idx', 'Output stat', 'Source input', 'Source stat', 'Weight']
        : ['Idx', 'Output stat', 'Source input', 'Source stat']
    const slotAligns: ('left' | 'right')[] = blended
        ? ['right', 'left', 'left', 'left', 'right']
        : ['right', 'left', 'left', 'left']
    const slotsTable = borderlessTable(slotHead, slotAligns)
    for (let i = 0; i < r.stat_slots.length; i++) {
        const slot = r.stat_slots[i]
        if (slot.sources.length === 0) {
            const row = [String(i), '—', '—', '—']
            if (blended) row.push('—')
            slotsTable.push(row)
            continue
        }
        const outputLabel =
            outputSlots.find((s) => s.index === i)?.label ??
            resolveSourceStatLabel(
                r.inputs,
                slot.sources[0].input_index,
                slot.sources[0].input_stat_index
            )
        const sources = slot.sources
        for (let s = 0; s < sources.length; s++) {
            const src = sources[s]
            const inp = r.inputs[src.input_index]
            const sourceInput = inp
                ? `[${src.input_index}] ${itemName(Number(inp.item_id))}`
                : `[${src.input_index}]`
            const sourceStat = resolveSourceStatLabel(
                r.inputs,
                src.input_index,
                src.input_stat_index
            )
            const row: string[] = [
                s === 0 ? String(i) : '',
                s === 0 ? outputLabel : '',
                sourceInput,
                sourceStat,
            ]
            if (blended) {
                const weight = blendWeights[src.input_index] ?? (sources.length > 1 ? 1 : undefined)
                row.push(weight !== undefined ? String(weight) : '—')
            }
            slotsTable.push(row)
        }
    }
    const slotsBlock = [`Stat slots (${r.stat_slots.length}):`, trimEnds(slotsTable.toString())]
    sections.push(slotsBlock.join('\n'))

    return sections.join('\n\n')
}

function statFlowLabel(flow: RecipeConsumer['statFlows'][number]): string {
    const role =
        flow.capability && flow.attribute
            ? `${flow.capability}.${flow.attribute}`
            : `slot ${flow.slotIndex} (dormant)`
    return flow.sourceStatLabel ? `${role} ← ${flow.sourceStatLabel}` : role
}

export function renderWhereUsed(componentId: number, consumers: RecipeConsumer[]): string {
    const name = itemName(componentId)
    if (consumers.length === 0) return `${name} is not consumed by any recipe.`
    const table = borderlessTable(
        ['Qty', 'Consumer', 'ID', 'Role'],
        ['right', 'left', 'right', 'left']
    )
    for (const c of consumers) {
        const role =
            c.statFlows.length === 0
                ? 'sink (mass only)'
                : c.statFlows.map(statFlowLabel).join(', ')
        table.push([String(c.quantity), itemName(c.outputItemId), String(c.outputItemId), role])
    }
    const statSourced = consumers.filter((c) => c.statFlows.length > 0).length
    const header = `Consumers of ${name} (${consumers.length}; ${statSourced} stat-source, ${consumers.length - statSourced} sink-only):`
    return [header, trimEnds(table.toString())].join('\n')
}

export function renderDemand(rows: DemandRow[]): string {
    const table = borderlessTable(
        ['Uses', 'Component', 'ID', 'StatSrc', 'Sink', 'Consumed by'],
        ['right', 'left', 'right', 'right', 'right', 'left']
    )
    for (const r of rows) {
        const consumers = r.consumers.map((id) => itemName(id)).join(', ')
        table.push([
            String(r.consumerCount),
            itemName(r.itemId),
            String(r.itemId),
            String(r.statSourceCount),
            String(r.sinkOnlyCount),
            consumers,
        ])
    }
    return [`Component demand (${rows.length} items, ascending):`, trimEnds(table.toString())].join(
        '\n'
    )
}

export function renderResourceDemand(label: string, demand: ResourceDemand): string {
    const entries = (Object.entries(demand) as [ResourceCategory, number][])
        .filter(([, t]) => t > 0)
        .sort((a, b) => b[1] - a[1])
    const total = entries.reduce((sum, [, t]) => sum + t, 0)
    const table = borderlessTable(['Resource', 'Tonnes', '%'], ['left', 'right', 'right'])
    for (const [cat, t] of entries) {
        const pct = total > 0 ? Math.round((t / total) * 1000) / 10 : 0
        table.push([CATEGORY_LABELS[cat], String(t), `${pct}%`])
    }
    return [`${label} — raw-resource demand (${total} t total):`, trimEnds(table.toString())].join(
        '\n'
    )
}

function referenceLoadout(): number[] {
    const modules = getAllRecipes()
        .map((r) => r.outputItemId)
        .filter((outId) => {
            try {
                return getItem(outId).type === 'module'
            } catch {
                return false
            }
        })
    return [ITEM_SHIP_T1_PACKED, ...modules]
}

function aggregateResourceDemand(itemIds: number[]): ResourceDemand {
    const out: ResourceDemand = {}
    for (const id of itemIds) {
        for (const [cat, t] of Object.entries(getResourceDemand(id)) as [
            ResourceCategory,
            number,
        ][]) {
            out[cat] = (out[cat] ?? 0) + t
        }
    }
    return out
}

export async function fetchAllRecipes(
    readonly_: (action: string, params: object) => Promise<unknown> = async (action, params) =>
        server.readonly(action as 'getrecipes', params as {lower_bound: number; limit: number})
): Promise<Recipe[]> {
    const PAGE = 50
    const all: Recipe[] = []
    let lowerBound = 0
    while (true) {
        const res = (await readonly_('getrecipes', {
            lower_bound: lowerBound,
            limit: PAGE,
        })) as unknown as {recipes: Recipe[]}
        const page = res.recipes ?? []
        all.push(...page)
        if (page.length < PAGE) break
        lowerBound = Number(page[page.length - 1].output_item_id) + 1
    }
    return all
}

export function register(program: Command): void {
    program
        .command('recipe')
        .description('List all recipes, or show one by output item id')
        .addHelpText(
            'before',
            'The bracketed number [ID] in the list is the recipe id — pass it as <recipe-id> in the craft command.\n'
        )
        .argument('[id]', 'output item id (omit to list all)', parseUint32)
        .option('--tier <n>', 'filter list by output tier', parseUint32)
        .option('--where-used', 'reverse view: list every recipe that consumes <id>')
        .option(
            '--tree',
            'upgrade ladder for hull or structure <id>: every upgrade it leads to, and what it comes from'
        )
        .option('--demand', 'component-demand tally across all recipes (ascending by usage)')
        .option(
            '--resource-demand',
            'raw-resource (Ore/Crystal/Gas/Regolith/Biomass) tonnage for <id>, or a reference loadout'
        )
        .option('--json', 'emit JSON instead of formatted text')
        .action(
            async (
                id: number | undefined,
                opts: {
                    tier?: number
                    whereUsed?: boolean
                    tree?: boolean
                    demand?: boolean
                    resourceDemand?: boolean
                    json?: boolean
                }
            ) => {
                if (opts.demand) {
                    const rows = getComponentDemand()
                    console.log(formatOutput(rows, {json: Boolean(opts.json)}, renderDemand))
                    return
                }
                if (opts.resourceDemand) {
                    if (id !== undefined) {
                        const demand = getResourceDemand(id)
                        console.log(
                            formatOutput(demand, {json: Boolean(opts.json)}, (d) =>
                                renderResourceDemand(itemName(id), d)
                            )
                        )
                        return
                    }
                    const loadout = referenceLoadout()
                    const demand = aggregateResourceDemand(loadout)
                    const label = `Reference loadout (Ship T1 + ${loadout.length - 1} modules)`
                    console.log(
                        formatOutput(demand, {json: Boolean(opts.json)}, (d) =>
                            renderResourceDemand(label, d)
                        )
                    )
                    return
                }
                if (opts.tree) {
                    if (id === undefined) {
                        console.error('--tree requires an item id')
                        process.exitCode = 1
                        return
                    }
                    console.log(
                        formatOutput(
                            upgradeLadder(id),
                            {json: Boolean(opts.json)},
                            renderUpgradeLadder
                        )
                    )
                    return
                }
                if (opts.whereUsed) {
                    if (id === undefined) {
                        console.error('--where-used requires an item id')
                        process.exitCode = 1
                        return
                    }
                    const consumers = getRecipeConsumers(id)
                    console.log(
                        formatOutput(consumers, {json: Boolean(opts.json)}, (c) =>
                            renderWhereUsed(id, c)
                        )
                    )
                    return
                }
                await runForward(id, opts)
            }
        )
}

async function runForward(
    id: number | undefined,
    opts: {tier?: number; json?: boolean}
): Promise<void> {
    if (id === undefined) {
        let recipes = await fetchAllRecipes()
        if (opts.tier !== undefined) {
            recipes = recipes.filter((r) => {
                try {
                    return getItem(r.output_item_id).tier === opts.tier
                } catch {
                    return false
                }
            })
        }
        console.log(formatOutput(recipes, {json: Boolean(opts.json)}, renderList))
        return
    }
    const res = (await server.readonly('getrecipe', {
        output_item_id: id,
    })) as unknown as {recipes: Recipe[]}
    const recipe = res.recipes?.[0]
    if (!recipe) {
        console.error(`No recipe with output item id ${id}`)
        process.exitCode = 1
        return
    }
    console.log(formatOutput(recipe, {json: Boolean(opts.json)}, renderDetail))
}
