import {
    bundleSelectorActions,
    filterCargoModules,
    resolveCargoSelectors,
    selectorPattern,
} from '../../lib/cargo-selectors'
import {
    cargoRef,
    type ClusterSlotType,
    EntityClass,
    getEntityClass,
    getLocationType,
    getLocationTypeName,
    getPackedEntityType,
    isLocationBuildable,
    type ServerTypes,
    type Shipload,
} from '@shipload/sdk'
import type {Action} from '@wharfkit/antelope'
import {Command, Option} from 'commander'
import {ALL_ENTITY_TYPES, type EntityTypeName, parseCargoInput} from '../../lib/args'
import {parseModulesJson} from '../../lib/cargo-build'
import {projectCargoFromSnapshot, unreservedCargo} from '../../lib/cargo-projection'
import {
    type ParsedCargoInput,
    pickModulesOverride,
    resolveCargoInputs,
} from '../../lib/cargo-resolve'
import {getGameSeed, getShipload} from '../../lib/client'
import {assertEntityType, type EntityContext, type EntitySubcommand} from '../../lib/entity-scope'
import {withValidation} from '../../lib/errors'
import {projectedCoords} from '../../lib/projection'
import {transact} from '../../lib/session'
import {getEntitySnapshot} from '../../lib/snapshot'
import {ValidationError} from '../../lib/validate'
import {type DeployCell, parseCellOption, resolveDeploySlot} from './deploy-slot'

export interface DeployOpts {
    entityType: EntityTypeName
    entityId: bigint
    packedItemId: number
    stackId: bigint
    modules?: ServerTypes.module_entry[]
    targetEntityId?: bigint
    slot?: ClusterSlotType
}

export async function buildAction(opts: DeployOpts, shipload?: Shipload): Promise<Action> {
    const sl = shipload ?? (await getShipload())
    return sl.actions.deploy(
        opts.entityId,
        cargoRef({
            item_id: opts.packedItemId,
            stats: opts.stackId,
            modules: opts.modules ?? [],
            entity_id: opts.targetEntityId,
        }),
        opts.slot
    )
}

interface DeployCliOptions extends Record<string, unknown> {
    modules?: string
    cell?: DeployCell
}

export async function runDeploy(
    ctx: EntityContext,
    input: ParsedCargoInput | string,
    options: DeployCliOptions
): Promise<void> {
    await withValidation(async () => {
        if (typeof input !== 'string' && input.quantity !== 1)
            throw new ValidationError(
                `deploy expects qty=1 in <input> (packed entities are unique); got ${input.quantity}`
            )
        const snap = await getEntitySnapshot(ctx.entityId)
        if (typeof input === 'string') assertEntityType(snap.type, ctx.entityType, ctx.entityId)
        const cargo =
            typeof input === 'string'
                ? unreservedCargo(snap)
                : (projectCargoFromSnapshot(snap) as unknown as ServerTypes.cargo_item[])
        const selected =
            typeof input === 'string'
                ? resolveCargoSelectors(
                      [input],
                      filterCargoModules(
                          cargo,
                          options.modules === undefined
                              ? undefined
                              : parseModulesJson(options.modules)
                      ),
                      `${ctx.entityType} ${ctx.entityId}`,
                      'single'
                  )[0]
                : undefined
        const parsed = selected ?? (input as ParsedCargoInput)
        if (parsed.quantity !== 1) {
            throw new ValidationError(
                `deploy expects qty=1 in <input> (packed entities are unique); got ${parsed.quantity}`
            )
        }
        const packedEntityType = getPackedEntityType(parsed.itemId)
        if (
            packedEntityType !== null &&
            getEntityClass(packedEntityType) === EntityClass.OrbitalStructure
        ) {
            const coords = projectedCoords(snap)
            const gameSeed = await getGameSeed()
            if (!isLocationBuildable(gameSeed, coords)) {
                const locType = getLocationType(gameSeed, coords)
                const locLabel = getLocationTypeName(locType)
                throw new ValidationError(
                    `Cannot deploy ${packedEntityType} at (${coords.x}, ${coords.y}): location is ${locLabel}. Structures can only be deployed at an asteroid, nebula, or ice field; travel to one first.`
                )
            }
        }
        const resolved = selected ?? resolveCargoInputs([parsed], cargo)[0]
        const slot = resolveDeploySlot(parsed.itemId, options.cell)
        const action = await buildAction({
            entityType: ctx.entityType,
            entityId: ctx.entityId,
            packedItemId: parsed.itemId,
            stackId: resolved.stackId,
            modules: selected
                ? resolved.modules
                : pickModulesOverride(options.modules, resolved.modules),
            targetEntityId: resolved.entityId,
            slot,
        })
        const submission =
            typeof input === 'string'
                ? {
                      actions: await bundleSelectorActions(
                          [input],
                          ctx.entityId,
                          [action],
                          (await getShipload()).actions
                      ),
                  }
                : {action}
        await transact(submission, {
            description: `Deploying from ${ctx.entityType}:${ctx.entityId}`,
        })
    })
}

export const SUBCOMMAND: EntitySubcommand = {
    name: 'deploy',
    description: 'Deploy an entity from a packed cargo item',
    appliesTo: ALL_ENTITY_TYPES,
    build: (ctx) =>
        new Command('deploy')
            .description('Deploy an entity from a packed cargo item')
            .addHelpText(
                'before',
                'Requires: packed entity in cargo; deploy location valid.\n' +
                    'For a selector, --modules filters cargo by modules; for a literal, --modules overrides the cargo modules.\n'
            )
            .addHelpText(
                'after',
                `
Example:
  # Deploy a packed entity (qty is always 1)
  shiploadcli ship 1 deploy 10210:888888888:1
  shiploadcli ship 1 deploy 10210:any:1

Use \`shiploadcli ship N cargo\` to find item-ids and stack-ids.`
            )
            .argument(
                '<input>',
                '<packed-item-id>:<stack-id>:1 — packed entity to deploy from cargo.',
                (value: string) => (selectorPattern.test(value) ? value : parseCargoInput(value))
            )
            .addOption(
                new Option(
                    '--modules <json>',
                    'selector: filter cargo by modules; literal: override the modules vector (JSON array)'
                )
            )
            .option(
                '--cell <hub-id:gx:gy>',
                'deploy a structure into this hub cell (e.g. 5:-1:0)',
                parseCellOption
            )
            .action(async (input: ParsedCargoInput | string, opts: DeployCliOptions) => {
                await runDeploy(ctx, input, opts)
            }),
}
