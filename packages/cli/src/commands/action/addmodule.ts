import {
    cargoRef,
    getItem,
    getEntityLayout,
    isStructureHull,
    moduleAccepts,
    moduleSlotTypeToCode,
    getModuleCapabilityType,
    slotAcceptsModule,
    type Item,
    resolveItem,
    schedule,
    type ServerTypes,
    type Shipload,
} from '@shipload/sdk'
import type {Action} from '@wharfkit/antelope'
import {Command, Option} from 'commander'
import {
    ALL_ENTITY_TYPES,
    type EntityTypeName,
    parseCargoRef,
    type ParsedCargoRef,
    parseUint8,
} from '../../lib/args'
import {parseModulesJson, validateTargetTriple} from '../../lib/cargo-build'
import {projectCargoFromSnapshot} from '../../lib/cargo-projection'
import {pickModulesOverride, resolveCargoInputs} from '../../lib/cargo-resolve'
import {formatCargoRef} from '../../lib/cargo-table'
import {getShipload} from '../../lib/client'
import type {EntityContext, EntitySubcommand} from '../../lib/entity-scope'
import {withValidation} from '../../lib/errors'
import {slotTypeLabel} from '../../lib/entity-header'
import {moduleDisplay} from '../../lib/figures'
import {bundleWithIdleResolve} from '../../lib/resolve-prompt'
import {transact} from '../../lib/session'
import {type EntitySnapshot, getEntitySnapshot} from '../../lib/snapshot'
import {ValidationError} from '../../lib/validate'

export interface AddModuleOpts {
    entityType: EntityTypeName
    entityId: bigint
    moduleIndex: number
    moduleItemId: bigint
    moduleStats: bigint
    moduleModules?: ServerTypes.module_entry[]
    targetItemId?: bigint
    targetStats?: bigint
    targetModules?: ServerTypes.module_entry[]
    targetEntityId?: bigint
}

function findCargoEntry(cargo: EntitySnapshot['cargo'], itemId: number, stats: bigint): unknown {
    return (cargo ?? []).find(
        (c) =>
            Number((c.item_id as {toString(): string}).toString()) === itemId &&
            BigInt((c.stats ?? 0n).toString()) === stats
    )
}

export function preflightAgainstSnapshot(snap: EntitySnapshot, opts: AddModuleOpts): void {
    const moduleItemId = Number(opts.moduleItemId)
    const moduleStats = opts.moduleStats
    if (!findCargoEntry(snap.cargo, moduleItemId, moduleStats)) {
        throw new ValidationError(
            `No cargo with item ${moduleItemId} stats ${moduleStats} on ${opts.entityType} ${opts.entityId}.`,
            'Run `<entity> <id> inventory` to see available cargo.'
        )
    }
    let item: Item
    try {
        item = getItem(moduleItemId)
    } catch {
        throw new ValidationError(`Unknown item id ${moduleItemId}.`)
    }
    if (item.type !== 'module') {
        throw new ValidationError(
            `Item ${moduleItemId} is not a module ("${resolveItem(moduleItemId).name}").`,
            'Pass an item id whose type is MODULE.'
        )
    }
    if (opts.targetItemId !== undefined) {
        const targetItemId = Number(opts.targetItemId)
        const targetStats = opts.targetStats!
        if (!findCargoEntry(snap.cargo, targetItemId, targetStats)) {
            throw new ValidationError(
                `No target cargo with item ${targetItemId} stats ${targetStats} on ${opts.entityType} ${opts.entityId}.`
            )
        }
    }
    const hullId = opts.targetItemId === undefined ? snap.item_id : Number(opts.targetItemId)
    if (hullId !== undefined) validateModuleSlot(hullId, opts.moduleIndex, moduleItemId)
}

export function validateModuleSlot(
    hullId: number,
    moduleIndex: number,
    moduleItemId: number
): void {
    const item = getItem(moduleItemId)
    const slot = hullId === undefined ? undefined : getEntityLayout(hullId)?.slots[moduleIndex]
    if (
        hullId !== undefined &&
        slot &&
        !slotAcceptsModule(slot, moduleItemId, isStructureHull(hullId))
    ) {
        const moduleName = moduleDisplay(moduleItemId)
        const hullName = moduleDisplay(hullId)
        const slotName = slotTypeLabel(moduleSlotTypeToCode(slot.type))
        const detail = `slot ${moduleIndex} (${slotName}) on ${hullName} takes up to T${slot.maxTier}`
        const acceptsType = moduleAccepts(
            moduleSlotTypeToCode(slot.type),
            getModuleCapabilityType(moduleItemId),
            isStructureHull(hullId)
        )
        throw new ValidationError(
            acceptsType
                ? `${moduleName} needs a slot that takes T${item.tier}; ${detail}.`
                : `${moduleName} cannot go in slot ${moduleIndex} (${slotName}) on ${hullName}; that slot takes up to T${slot.maxTier}.`,
            `The slot must accept the module's type, and the module's tier must be at or below the slot's tier limit. Run \`shiploadcli items ${moduleItemId}\` to see compatible hulls and \`shiploadcli items ${hullId}\` to see its slots.`
        )
    }
}

export function arrivesOnResolve(snap: EntitySnapshot, opts: AddModuleOpts, now: Date): boolean {
    const refs = [{itemId: opts.moduleItemId, stats: opts.moduleStats}]
    if (opts.targetItemId !== undefined && opts.targetStats !== undefined) {
        refs.push({itemId: opts.targetItemId, stats: opts.targetStats})
    }
    return schedule
        .resolveOrder(snap, now)
        .some(({task}) =>
            task.cargo.some((c) =>
                refs.some(
                    (r) =>
                        BigInt(c.item_id.toString()) === r.itemId &&
                        BigInt(c.stats.toString()) === r.stats
                )
            )
        )
}

export async function buildAction(opts: AddModuleOpts, shipload?: Shipload): Promise<Action> {
    const sl = shipload ?? (await getShipload())
    const moduleRef = cargoRef({
        item_id: Number(opts.moduleItemId),
        stats: opts.moduleStats,
        modules: opts.moduleModules ?? [],
    })
    const targetRef =
        opts.targetItemId !== undefined
            ? cargoRef({
                  item_id: Number(opts.targetItemId),
                  stats: opts.targetStats!,
                  modules: opts.targetModules ?? [],
                  entity_id: opts.targetEntityId,
              })
            : null
    return sl.actions.addmodule(opts.entityId, opts.moduleIndex, moduleRef, targetRef)
}

interface AddModuleCliOptions {
    modules?: string
    target?: ParsedCargoRef
    targetModules?: string
    autoResolve?: boolean
}

export async function runAddModule(
    ctx: EntityContext,
    moduleIndex: number,
    moduleRef: ParsedCargoRef,
    options: AddModuleCliOptions
): Promise<void> {
    const addOpts: AddModuleOpts = {
        entityType: ctx.entityType,
        entityId: ctx.entityId,
        moduleIndex,
        moduleItemId: BigInt(moduleRef.itemId),
        moduleStats: moduleRef.stackId,
        moduleModules: parseModulesJson(options.modules),
        targetItemId: options.target !== undefined ? BigInt(options.target.itemId) : undefined,
        targetStats: options.target?.stackId,
    }
    const actions = await withValidation(async () => {
        validateTargetTriple({
            targetItemId: addOpts.targetItemId,
            targetStats: addOpts.targetStats,
            targetModules: options.targetModules,
        })
        const snap = await getEntitySnapshot(ctx.entityId)
        preflightAgainstSnapshot(snap, addOpts)
        if (options.target !== undefined) {
            const [resolved] = resolveCargoInputs(
                [{itemId: options.target.itemId, stackId: options.target.stackId, quantity: 1}],
                projectCargoFromSnapshot(snap) as unknown as ServerTypes.cargo_item[]
            )
            addOpts.targetModules = pickModulesOverride(options.targetModules, resolved.modules)
            addOpts.targetEntityId = resolved.entityId
        }
        const action = await buildAction(addOpts)
        const autoResolve =
            Boolean(options.autoResolve) || arrivesOnResolve(snap, addOpts, new Date())
        return bundleWithIdleResolve(ctx.entityId, action, autoResolve, snap)
    })
    await transact(
        {actions},
        {
            description: `Adding module item ${moduleRef.itemId} stats ${moduleRef.stackId} to ${ctx.entityType}:${ctx.entityId} slot ${moduleIndex}`,
            errorHint: () => {
                const base = `tried to install ${formatCargoRef(moduleRef.itemId, moduleRef.stackId)} at slot ${moduleIndex} on ${ctx.entityType}:${ctx.entityId}`
                if (options.target !== undefined) {
                    return `${base} → packed into ${formatCargoRef(options.target.itemId, options.target.stackId)}`
                }
                return base
            },
        }
    )
}

export const SUBCOMMAND: EntitySubcommand = {
    name: 'addmodule',
    description: 'Attach a module cargo to the entity',
    appliesTo: ALL_ENTITY_TYPES,
    build: (ctx) =>
        new Command('addmodule')
            .description('Attach a module cargo to the entity')
            .addHelpText(
                'before',
                'Requires: entity idle; module cargo present in cargo. ' +
                    'A module that arrives with a finished, unresolved claim is resolved in the same transaction. ' +
                    'Module slots are 0-indexed; run `<entity-type> <id>` to see the slot map. ' +
                    'Identify the module by <item-id>:<stack-id>; pass --modules if the module itself is a packed entity.\n' +
                    'For structures, a ship with an Assembly Arm can use arminstall.\n' +
                    'Default behavior installs onto the live entity. Pass --target <item-id>:<stack-id> to install onto a packed-entity cargo instead.\n'
            )
            .argument('<module-index>', 'module slot index (0-indexed)', parseUint8)
            .argument('<module>', '<item-id>:<stack-id> — module cargo to install.', parseCargoRef)
            .addOption(
                new Option(
                    '--modules <json>',
                    "modules vector for the module's own cargo entry (JSON array, default [])"
                )
            )
            .addOption(
                new Option(
                    '--target <item-id>:<stack-id>',
                    'target packed-cargo to install into'
                ).argParser(parseCargoRef)
            )
            .addOption(
                new Option(
                    '--target-modules <json>',
                    'target packed-cargo modules vector (JSON array, default [])'
                )
            )
            .option('--auto-resolve', 'resolve completed tasks on the target entity before acting')
            .action(
                async (
                    moduleIndex: number,
                    moduleRef: ParsedCargoRef,
                    opts: AddModuleCliOptions
                ) => {
                    await runAddModule(ctx, moduleIndex, moduleRef, opts)
                }
            ),
}
