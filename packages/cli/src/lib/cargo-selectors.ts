import {cargoKey, cargoModulesKey, decodeStat, getItem, ServerTypes} from '@shipload/sdk'
import {parseCargoInput, parseCargoRef} from './args'
import {toBigIntOrUndefined} from './cargo-build'
import {type ResolvedCargoInput, resolveCargoInputs} from './cargo-resolve'
import {findStatSlot} from './resource-selector'
import {ValidationError} from './validate'
import type {Action} from '@wharfkit/antelope'
import type {ActionsManager} from '@shipload/sdk'
import {bundleWithSenderResolve} from './resolve-prompt'

export async function bundleSelectorActions(inputs: CargoSelection[], id: bigint, actions: Action[], manager: ActionsManager): Promise<Action[]> {
    if (!inputs.some((input) => typeof input === 'string') || !actions.length) return actions
    const bundle = await bundleWithSenderResolve(id, actions[0], manager)
    return [...bundle.actions, ...actions.slice(1)]
}

export const selectorPattern = /^(\d+):(any|best\(([^():]+)\)):(\d+|all)$/

export function resolveCargoSelectors(
    inputs: string[],
    cargo: ServerTypes.cargo_item[],
    source: string,
    mode: 'split' | 'single' = 'split',
    options: {consolidate?: boolean; emptyDonors?: boolean; literalCargo?: ServerTypes.cargo_item[]} = {}
): ResolvedCargoInput[] {
    const pool = new Map<string, {row: ServerTypes.cargo_item; remaining: number}>()
    for (const row of cargo) {
        const key = cargoKey(ServerTypes.cargo_item.from(row))
        const entry = pool.get(key)
        if (entry) entry.remaining += Number(row.quantity)
        else pool.set(key, {row, remaining: Number(row.quantity)})
    }
    const literalCargo = options.literalCargo ?? cargo
    const literalPool = new Map<string, number>()
    for (const row of literalCargo) {
        const key = cargoKey(ServerTypes.cargo_item.from(row))
        literalPool.set(key, (literalPool.get(key) ?? 0) + Number(row.quantity))
    }
    if (inputs.every((input) => !selectorPattern.test(input)))
        resolveCargoInputs(inputs.map(parseCargoInput), cargo)
    const allocated: ResolvedCargoInput[][] = inputs.map(() => [])
    const ordered = inputs
        .map((input, index) => ({input, index}))
        .sort(
            (a, b) => Number(selectorPattern.test(a.input)) - Number(selectorPattern.test(b.input))
        )
    for (const {input, index} of ordered) {
        const result = allocated[index]
        const match = selectorPattern.exec(input)
        if (!match || (match[2] !== 'any' && match[4] === 'all')) {
            const parsed = parseCargoInput(input)
            const [literal] = resolveCargoInputs([parsed], literalCargo)
            const key = cargoKey(ServerTypes.cargo_item.from({item_id: literal.itemId, stats: literal.stackId, quantity: literal.quantity, modules: literal.modules, entity_id: literal.entityId}))
            const available = literalPool.get(key) ?? 0
            const entry = pool.get(key)
            if (available < parsed.quantity)
                throw new ValidationError(
                    `${source}: item ${parsed.itemId}, ${available} available, requested ${parsed.quantity}.`
                )
            literalPool.set(key, available - parsed.quantity)
            if (entry) entry.remaining = Math.max(0, entry.remaining - parsed.quantity)
            result.push(literal)
            continue
        }
        const itemId = Number(match[1])
        let statIndex: number | undefined
        if (match[2] !== 'any') {
            const {slot, slots} = findStatSlot(itemId, match[3])
            if (!slot)
                throw new ValidationError(
                    `${source}: unknown stat ${match[3]} for item ${itemId}. Valid stats: ${slots.map((entry) => entry.abbreviation).join(', ') || 'none'}.`
                )
            statIndex = slot.index
        }
        const eligible = [...pool.values()].filter(
            ({row, remaining}) => Number(row.item_id) === itemId && remaining > 0
        )
        const donor = options.emptyDonors && getItem(itemId).type === 'entity'
        const stacks = donor
            ? eligible.filter(({row}) => !row.modules.some((module) => module.installed))
            : eligible
        if (donor && eligible.length && !stacks.length)
            throw new ValidationError(
                `${source}: item ${itemId} has installed modules; remove them before using it as a donor.`
            )
        stacks.sort((a, b) => {
            if (statIndex !== undefined) {
                const stat =
                    decodeStat(BigInt(b.row.stats.toString()), statIndex) -
                    decodeStat(BigInt(a.row.stats.toString()), statIndex)
                if (stat) return stat
            }
            const quantity = b.remaining - a.remaining
            if (quantity) return quantity
            const left = BigInt(a.row.stats.toString())
            const right = BigInt(b.row.stats.toString())
            return left < right ? -1 : left > right ? 1 : 0
        })
        const available = stacks.reduce((sum, entry) => sum + entry.remaining, 0)
        const requested = match[4] === 'all' ? available : Number(match[4])
        if (!Number.isSafeInteger(requested) || requested <= 0) {
            if (requested === 0 && available === 0)
                throw new ValidationError(`${source}: item ${itemId}, 0 available.`)
            throw new ValidationError('cargo qty must be a positive integer')
        }
        if (requested > available && mode !== 'single')
            throw new ValidationError(
                `${source}: item ${itemId}, ${available} available, requested ${requested}.`
            )
        const candidates =
            mode === 'single'
                ? stacks.filter((entry) => entry.remaining >= requested).slice(0, 1)
                : stacks
        if (!candidates.length) {
            const largest = stacks.reduce<(typeof stacks)[number] | undefined>(
                (best, entry) => (!best || entry.remaining > best.remaining ? entry : best),
                undefined
            )
            throw new ValidationError(
                `${source}: item ${itemId}, requested ${requested} from one stack; ${largest ? `largest stack ${largest.row.stats} has ${largest.remaining}` : '0 available'}${stacks.length ? `; candidate stacks: ${stacks.map(({row, remaining}) => `${row.stats}:${remaining}`).join(', ')}` : ''}.`
            )
        }
        let remaining = requested
        for (const entry of candidates) {
            const quantity = Math.min(remaining, entry.remaining)
            if (!quantity) break
            entry.remaining -= quantity
            remaining -= quantity
            result.push({
                itemId,
                stackId: BigInt(entry.row.stats.toString()),
                quantity,
                modules: entry.row.modules,
                entityId: toBigIntOrUndefined(entry.row.entity_id),
            })
        }
    }
    const result = allocated.flat()
    if (options.consolidate === false) return result
    const merged = new Map<string, ResolvedCargoInput>()
    for (const item of result) {
        const key = cargoKey(
            ServerTypes.cargo_item.from({
                item_id: item.itemId,
                stats: item.stackId,
                quantity: item.quantity,
                modules: item.modules,
                entity_id: item.entityId,
            })
        )
        const previous = merged.get(key)
        if (previous) previous.quantity += item.quantity
        else merged.set(key, {...item})
    }
    return [...merged.values()]
}

export type CargoSelection = import('./cargo-resolve').ParsedCargoInput | string

export function accumulateCargoSelections(
    value: string,
    previous: CargoSelection[] = []
): CargoSelection[] {
    const match = selectorPattern.exec(value)
    if (!match || (match[2] !== 'any' && match[4] === 'all'))
        return [...previous, parseCargoInput(value)]
    if (match[4] !== 'all' && (!Number.isSafeInteger(Number(match[4])) || Number(match[4]) <= 0))
        throw new ValidationError('cargo qty must be a positive integer')
    return [...previous, value]
}

export function resolveCargoSelections(
    inputs: CargoSelection[],
    cargo: ServerTypes.cargo_item[],
    source: string,
    options: {emptyDonors?: boolean; literalCargo?: ServerTypes.cargo_item[]} = {}
): ResolvedCargoInput[] {
    if (inputs.every((input) => typeof input !== 'string'))
        return resolveCargoInputs(inputs as import('./cargo-resolve').ParsedCargoInput[], cargo)
    return resolveCargoSelectors(
        inputs.map((input) =>
            typeof input === 'string' ? input : `${input.itemId}:${input.stackId}:${input.quantity}`
        ),
        cargo,
        source,
        'split',
        options
    )
}

export function assertCraftInputs(
    inputs: ResolvedCargoInput[],
    quantity?: number,
    checkCap = true
): void {
    if (checkCap && inputs.length > 32)
        throw new ValidationError('Craft and build actions accept at most 32 input entries.')
    if (quantity === undefined) return
    const donors = inputs.filter((input) => getItem(input.itemId).type === 'entity')
    if (donors.some((input) => input.modules.some((module) => module.installed)))
        throw new ValidationError(
            'The entity donor has installed modules; remove them before crafting.'
        )
    if (donors.length > 1) throw new ValidationError('Craft accepts at most one entity donor.')
    if (donors.length && quantity !== 1)
        throw new ValidationError('Craft quantity must be 1 when using an entity donor.')
}

export function renderSelectedInputs(inputs: ResolvedCargoInput[]): string {
    return `Inputs: ${inputs.map((input) => `${input.itemId}:${input.stackId}:${input.quantity}`).join(' ')}`
}

export type CargoRefSelection = import('./args').ParsedCargoRef | string

export function parseCargoRefSelection(value: string): CargoRefSelection {
    if (/^\d+:(any|best\([^():]+\))$/.test(value)) return value
    return parseCargoRef(value)
}

export function resolveSingleCargoRef(
    ref: CargoRefSelection,
    cargo: ServerTypes.cargo_item[],
    source: string
): ResolvedCargoInput {
    if (typeof ref === 'string')
        return resolveCargoSelectors([`${ref}:1`], cargo, source, 'single')[0]
    return resolveCargoInputs([{...ref, quantity: 1}], cargo)[0]
}

export function filterCargoModules(
    cargo: ServerTypes.cargo_item[],
    modules: ServerTypes.module_entry[] | undefined
): ServerTypes.cargo_item[] {
    if (modules === undefined) return cargo
    const key = cargoModulesKey(modules)
    return cargo.filter((row) => cargoModulesKey(row.modules) === key)
}

export function assertCraftPlanInputs(batches: readonly {inputs: readonly unknown[]}[]): void {
    if (batches.some((batch) => batch.inputs.length > 32))
        throw new ValidationError('Craft and build actions accept at most 32 input entries.')
}
