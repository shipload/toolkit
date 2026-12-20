import {cargoItem, type ServerTypes, type Shipload} from '@shipload/sdk'
import type {Action} from '@wharfkit/antelope'
import {Command, Option} from 'commander'
import {
    ALL_ENTITY_TYPES,
    type EntityTypeName,
    parseCargoInput,
    parseEntityType,
    parseUint64,
} from './args'
import {filterCargoModules, resolveCargoSelectors, selectorPattern} from './cargo-selectors'
import {unreservedCargo} from './cargo-projection'
import {toCargoItem} from './cargo-resolve'
import {withValidation} from './errors'
import {ValidationError} from './validate'
import {parseModulesJson} from './cargo-build'
import type {ParsedCargoInput, ResolvedCargoInput} from './cargo-resolve'
import {formatCargoRef} from './cargo-table'
import {loaderInstallation} from './loader-slot'
import {getEntityInfo, getEntitySnapshot} from './snapshot'
import {getShipload} from './client'
import {assertEntityType, type EntityContext, type EntitySubcommand} from './entity-scope'
import {bundleWithSenderResolve} from './resolve-prompt'
import {transact} from './session'
import {maybeAwaitAndPrint, TRACK_OPTION, WAIT_OPTION} from './wait'

export interface CargoMoveOpts {
    entityId: bigint
    otherId: bigint
    itemId: bigint
    stackId: bigint
    quantity: bigint
    modules?: ServerTypes.module_entry[]
}

interface CargoMoveCliOptions {
    wait?: boolean
    track?: boolean
    modules?: string
}

export interface CargoMoveSpec {
    name: 'load' | 'unload'
    summary: string
    requires: string
    counterpartTypeArg: [name: string, description: string]
    counterpartIdArg: [name: string, description: string]
    cargoArgHint: string
    example: string
    act(
        sl: Shipload,
        entityId: bigint,
        otherId: bigint,
        items: ReturnType<typeof cargoItem>[]
    ): Action
    describe(
        input: ParsedCargoInput,
        ctx: EntityContext,
        otherType: EntityTypeName,
        otherId: bigint
    ): string
}

export async function buildCargoMoveAction(
    spec: CargoMoveSpec,
    opts: CargoMoveOpts,
    shipload?: Shipload
): Promise<Action> {
    const sl = shipload ?? (await getShipload())
    const item = cargoItem(
        {
            item_id: Number(opts.itemId),
            stats: opts.stackId,
            modules: opts.modules ?? [],
        },
        opts.quantity
    )
    return spec.act(sl, opts.entityId, opts.otherId, [item])
}

async function runCargoMove(
    spec: CargoMoveSpec,
    ctx: EntityContext,
    otherType: EntityTypeName,
    otherId: bigint,
    input: ParsedCargoInput | string,
    options: CargoMoveCliOptions
): Promise<void> {
    const giverId = spec.name === 'load' ? otherId : ctx.entityId
    let resolvedInput: ParsedCargoInput
    let resolvedInputs: ResolvedCargoInput[] | undefined
    let action: Action
    if (typeof input === 'string') {
        const counterpart = await getEntitySnapshot(otherId)
        if (String(counterpart.type) !== otherType)
            throw new ValidationError(`Entity ${otherId} is not a ${otherType[0].toUpperCase()}${otherType.slice(1)}.`)
        const snap = spec.name === 'load' ? counterpart : await getEntitySnapshot(giverId)
        const actor = spec.name === 'load' ? await getEntitySnapshot(ctx.entityId) : snap
        assertEntityType(actor.type, ctx.entityType, ctx.entityId)
        const modules =
            options.modules === undefined ? undefined : parseModulesJson(options.modules)
        const resolved = resolveCargoSelectors(
            [input],
            filterCargoModules(unreservedCargo(snap), modules),
            `${spec.name === 'load' ? otherType : ctx.entityType} ${giverId}`
        )
        resolvedInputs = resolved
        const sl = await getShipload()
        const items = resolved.map(toCargoItem)
        action = spec.act(sl, ctx.entityId, otherId, items)
        resolvedInput = {
            ...resolved[0],
            quantity: resolved.reduce((sum, entry) => sum + entry.quantity, 0),
        }
    } else {
        resolvedInput = input
        action = await buildCargoMoveAction(spec, {
            entityId: ctx.entityId,
            otherId,
            itemId: BigInt(input.itemId),
            stackId: input.stackId,
            quantity: BigInt(input.quantity),
            modules: parseModulesJson(options.modules),
        })
    }

    const bundle = await bundleWithSenderResolve(giverId, action, (await getShipload()).actions)
    const resolving = bundle.resolved.length
        ? ` (first resolving ${bundle.resolved.join(', ')} so landed cargo is usable)`
        : ''
    const result = await transact(
        {actions: bundle.actions},
        {
            description: `${spec.describe(resolvedInput, ctx, otherType, otherId)}${resolving}`,
            errorHint: async (msg) => {
                const hint = cargoMoveErrorHint(
                    spec.name,
                    ctx,
                    otherType,
                    otherId,
                    resolvedInput,
                    msg,
                    undefined,
                    typeof input === 'string' ? input : undefined,
                    typeof input === 'string' ? options.modules : undefined,
                    resolvedInputs
                )
                if (!hint || (!msg.includes('loader') && !msg.includes('matching worker module')))
                    return hint
                try {
                    const entity = await getEntityInfo(ctx.entityId)
                    const base = cargoMoveErrorHint(
                        spec.name,
                        ctx,
                        otherType,
                        otherId,
                        resolvedInput,
                        msg,
                        Number(entity.item_id ?? 0),
                        typeof input === 'string' ? input : undefined,
                        typeof input === 'string' ? options.modules : undefined,
                        resolvedInputs
                    )
                    return ctx.entityType === 'ship' && entity.builder_lanes?.length
                        ? `${base} For structures, use arminstall with the Assembly Arm.`
                        : base
                } catch {
                    return hint
                }
            },
        }
    )
    await maybeAwaitAndPrint(ctx.entityId, options, result)
}

export function cargoMoveErrorHint(
    name: CargoMoveSpec['name'],
    ctx: EntityContext,
    otherType: EntityTypeName,
    otherId: bigint,
    input: ParsedCargoInput,
    msg: string,
    hullItemId?: number,
    originalSelector?: string,
    modulesFilter?: string,
    resolvedInputs?: ResolvedCargoInput[]
): string | undefined {
    const cargo = originalSelector ?? `${input.itemId}:${input.stackId}:${input.quantity}`
    const shellCargo = originalSelector === undefined ? cargo : `'${cargo.replace(/'/g, "'\\''")}'`
    const filter =
        modulesFilter === undefined ? '' : ` --modules '${modulesFilter.replace(/'/g, "'\\''")}'`
    const self = `${ctx.entityType} ${ctx.entityId}`
    const other = `${otherType} ${otherId}`
    if (otherType === 'depot' && msg.includes('entities must have the same owner')) {
        if (filter || (originalSelector !== undefined && (!resolvedInputs?.length || resolvedInputs.some((entry) => entry.modules.length || (entry.entityId !== undefined && entry.entityId !== 0n)))))
            return `Depots are public storage: inspect the cargo matching ${cargo} ${name === 'unload' ? `on ${self}` : `at Depot ${otherId}`} and verify its modules before using depotstore or depottake.`
        const cmd = name === 'unload' ? 'depotstore' : 'depottake'
        return `Depots are public storage: use \`shiploadcli ${self} ${cmd} ${otherId} ${shellCargo}\``
    }
    if (
        msg.includes('active entity must have loaders') ||
        msg.includes('entity has no matching worker module')
    ) {
        const reverse = name === 'load' ? 'unload' : 'load'
        const [from, to] = name === 'load' ? [other, self] : [self, other]
        const retry = `${self} has no loaders. ${hullItemId == null ? 'Install a Shuttle Bay in a compatible slot' : loaderInstallation(hullItemId)}. If ${other} has loaders, run \`shiploadcli ${other} ${reverse} ${self} ${shellCargo}${filter}\`.`
        if (filter) return retry
        let depotCargo = shellCargo
        if (originalSelector !== undefined) {
            if (
                !resolvedInputs?.length ||
                resolvedInputs.some(
                    (entry) =>
                        entry.modules.length ||
                        (entry.entityId !== undefined && entry.entityId !== 0n)
                )
            )
                return retry
            depotCargo = resolvedInputs
                .map((entry) => `${entry.itemId}:${entry.stackId}:${entry.quantity}`)
                .join(' ')
        }
        return (
            retry +
            ' Otherwise move the cargo through a Depot at this location: ' +
            `\`shiploadcli ${from} depotstore <depot-id> ${depotCargo}\`, then \`shiploadcli ${to} depottake <depot-id> ${depotCargo}\`.`
        )
    }
    if (
        msg.includes('missing cargo') ||
        msg.includes('insufficient cargo') ||
        msg.includes('Invalid cargo specified') ||
        msg.includes('cargo capacity would be exceeded')
    ) {
        return `tried to ${name} ${input.quantity}× ${formatCargoRef(Number(input.itemId), input.stackId)}`
    }
    return undefined
}

export function cargoMoveSubcommand(spec: CargoMoveSpec): EntitySubcommand {
    return {
        name: spec.name,
        description: spec.summary,
        appliesTo: ALL_ENTITY_TYPES,
        build: (ctx) =>
            new Command(spec.name)
                .description(spec.summary)
                .addHelpText(
                    'before',
                    `${spec.requires}\nCargo is identified by <item-id>:<stack-id>:<qty>: packed-entity stacks may also need --modules.\n`
                )
                .addHelpText('after', spec.example)
                .argument(spec.counterpartTypeArg[0], spec.counterpartTypeArg[1], parseEntityType)
                .argument(spec.counterpartIdArg[0], spec.counterpartIdArg[1], parseUint64)
                .argument('<input>', spec.cargoArgHint, (value: string) =>
                    selectorPattern.test(value) ? value : parseCargoInput(value)
                )
                .addOption(
                    new Option(
                        '--modules <json>',
                        'modules vector for packed entities (JSON array, default [])'
                    )
                )
                .addOption(WAIT_OPTION)
                .addOption(TRACK_OPTION)
                .action(
                    async (
                        otherType: EntityTypeName,
                        otherId: bigint,
                        input: ParsedCargoInput | string,
                        opts: CargoMoveCliOptions
                    ) => {
                        await withValidation(() =>
                            runCargoMove(spec, ctx, otherType, otherId, input, opts)
                        )
                    }
                ),
    }
}
