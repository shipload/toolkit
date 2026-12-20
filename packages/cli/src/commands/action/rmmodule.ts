import {
    type CargoRefSelection,
    filterCargoModules,
    parseCargoRefSelection,
    resolveSingleCargoRef,
} from '../../lib/cargo-selectors'
import {cargoRef, getItem, type ServerTypes, type Shipload} from '@shipload/sdk'
import type {Action} from '@wharfkit/antelope'
import {Command, Option} from 'commander'
import {ALL_ENTITY_TYPES, type EntityTypeName, parseUint8} from '../../lib/args'
import {parseModulesJson, validateTargetTriple} from '../../lib/cargo-build'
import {projectCargoFromSnapshot, unreservedCargo} from '../../lib/cargo-projection'
import {pickModulesOverride} from '../../lib/cargo-resolve'
import {formatCargoRef} from '../../lib/cargo-table'
import {getShipload} from '../../lib/client'
import {assertEntityType, type EntityContext, type EntitySubcommand} from '../../lib/entity-scope'
import {withValidation} from '../../lib/errors'
import {bundleWithIdleResolve, bundleWithSenderResolve} from '../../lib/resolve-prompt'
import {transact} from '../../lib/session'
import {type EntitySnapshot, getEntitySnapshot} from '../../lib/snapshot'

export interface RmModuleOpts {
    entityType: EntityTypeName
    entityId: bigint
    moduleIndex: number
    targetItemId?: bigint
    targetStats?: bigint
    targetModules?: ServerTypes.module_entry[]
    targetEntityId?: bigint
}

export async function buildAction(opts: RmModuleOpts, shipload?: Shipload): Promise<Action> {
    const sl = shipload ?? (await getShipload())
    const targetRef =
        opts.targetItemId !== undefined
            ? cargoRef({
                  item_id: Number(opts.targetItemId),
                  stats: opts.targetStats!,
                  modules: opts.targetModules ?? [],
                  entity_id: opts.targetEntityId,
              })
            : null
    return sl.actions.rmmodule(opts.entityId, opts.moduleIndex, targetRef)
}

interface RmModuleCliOptions {
    target?: CargoRefSelection
    targetModules?: string
    autoResolve?: boolean
}

export async function runRmModule(
    ctx: EntityContext,
    moduleIndex: number,
    options: RmModuleCliOptions
): Promise<void> {
    let targetItemId: bigint | undefined
    let targetStats: bigint | undefined
    const actions = await withValidation(async () => {
        let targetModules: ServerTypes.module_entry[] | undefined
        let targetEntityId: bigint | undefined
        let snap: EntitySnapshot | undefined
        if (options.target !== undefined) {
            snap = await getEntitySnapshot(ctx.entityId)
            if (typeof options.target === 'string')
                assertEntityType(snap.type, ctx.entityType, ctx.entityId)
            const resolved = resolveSingleCargoRef(
                options.target,
                typeof options.target === 'string'
                    ? filterCargoModules(
                          unreservedCargo(snap).filter((row) => {
                              try {
                                  return (
                                      getItem(Number(row.item_id)).type === 'entity' &&
                                      Boolean(row.modules[moduleIndex]?.installed)
                                  )
                              } catch {
                                  return false
                              }
                          }),
                          options.targetModules === undefined
                              ? undefined
                              : parseModulesJson(options.targetModules)
                      )
                    : (projectCargoFromSnapshot(snap) as unknown as ServerTypes.cargo_item[]),
                `${ctx.entityType} ${ctx.entityId}`
            )
            targetItemId = BigInt(resolved.itemId)
            targetStats = resolved.stackId
            targetModules =
                typeof options.target === 'string'
                    ? resolved.modules
                    : pickModulesOverride(options.targetModules, resolved.modules)
            targetEntityId = resolved.entityId
        }
        validateTargetTriple({targetItemId, targetStats, targetModules: options.targetModules})
        const action = await buildAction({
            entityType: ctx.entityType,
            entityId: ctx.entityId,
            moduleIndex,
            targetItemId,
            targetStats,
            targetModules,
            targetEntityId,
        })
        if (typeof options.target === 'string')
            return (
                await bundleWithSenderResolve(ctx.entityId, action, (await getShipload()).actions)
            ).actions
        return bundleWithIdleResolve(ctx.entityId, action, Boolean(options.autoResolve), snap)
    })
    await transact(
        {actions},
        {
            description:
                `Removing module from ${ctx.entityType}:${ctx.entityId} slot ${moduleIndex}` +
                (targetItemId !== undefined
                    ? ` (packed in cargo item ${targetItemId} stats ${targetStats})`
                    : ''),
            errorHint: () => {
                const base = `tried to remove module from slot ${moduleIndex} on ${ctx.entityType}:${ctx.entityId}`
                if (targetItemId !== undefined && targetStats !== undefined) {
                    return `${base} → packed cargo: ${formatCargoRef(Number(targetItemId), targetStats)}`
                }
                return base
            },
        }
    )
}

export const SUBCOMMAND: EntitySubcommand = {
    name: 'rmmodule',
    description: 'Remove a module from the entity',
    appliesTo: ALL_ENTITY_TYPES,
    build: (ctx) =>
        new Command('rmmodule')
            .description('Remove a module from the entity')
            .addHelpText(
                'before',
                'Requires: entity idle; module slot occupied. ' +
                    'Module slots are 0-indexed; run `<entity-type> <id>` to see the slot map. ' +
                    'Default removes from the live entity. Pass --target <item-id>:<stack-id> to remove from a packed-entity cargo instead.\n'
            )
            .addHelpText('after', '\nExample: shiploadcli ship 1 rmmodule 0 --target 10210:any\n')
            .argument('<module-index>', 'module slot index (0-indexed)', parseUint8)
            .addOption(
                new Option(
                    '--target <item-id>:<stack-id>',
                    'target packed-cargo to remove from'
                ).argParser(parseCargoRefSelection)
            )
            .addOption(
                new Option(
                    '--target-modules <json>',
                    'target packed-cargo modules vector (JSON array, default [])'
                )
            )
            .option('--auto-resolve', 'resolve completed tasks on the target entity before acting')
            .action(async (moduleIndex: number, opts: RmModuleCliOptions) => {
                await runRmModule(ctx, moduleIndex, opts)
            }),
}
