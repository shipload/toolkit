import {unreservedCargo} from '../../lib/cargo-projection'
import {bundleWithSenderResolve} from '../../lib/resolve-prompt'
import {parseCargoRefSelection, resolveCargoSelectors} from '../../lib/cargo-selectors'
import {
    cargoRef,
    calc_arm_duration,
    getEntityClass,
    getEntityLayout,
    getItem,
    isStructureHull,
    placedStart,
    TaskType,
    workerLaneKey,
    ServerTypes,
    type Shipload,
} from '@shipload/sdk'
import {Command} from 'commander'
import {parseCargoRef, parseUint8, parseUint64, type ParsedCargoRef} from '../../lib/args'
import {getShipload} from '../../lib/client'
import {loadConfiguredActor} from '../../lib/config'
import {assertEntityType, type EntityContext, type EntitySubcommand} from '../../lib/entity-scope'
import {withValidation} from '../../lib/errors'
import {formatDuration} from '../../lib/format'
import {projectedCoords} from '../../lib/projection'
import {transact} from '../../lib/session'
import {entityInfoToSnapshot, getEntityInfo, type EntitySnapshot} from '../../lib/snapshot'
import {ValidationError} from '../../lib/validate'
import {validateModuleSlot} from './addmodule'

export type InstallEntry = ParsedCargoRef & {slot: number}

export function parseInstallEntry(value: string): InstallEntry {
    const parts = value.split(':')
    if (parts.length !== 3 || !/^\d+$/.test(parts[0]))
        throw new ValidationError('Use <slot>:<item-id>:<stack-id>.')
    return {slot: parseUint8(parts[0]), ...parseCargoRef(parts.slice(1).join(':'))}
}

export async function buildArmInstall(
    shipId: bigint,
    structureId: bigint,
    entries: InstallEntry[],
    shipload?: Shipload
) {
    const sl = shipload ?? (await getShipload())
    return sl.actions.arminstall(
        shipId,
        structureId,
        entries.map((e) => ({
            module_index: e.slot,
            module_ref: cargoRef({item_id: e.itemId, stats: e.stackId, modules: []}),
        }))
    )
}

export async function buildArmRemove(
    shipId: bigint,
    structureId: bigint,
    slots: number[],
    shipload?: Shipload
) {
    const sl = shipload ?? (await getShipload())
    return sl.actions.armremove(shipId, structureId, slots)
}

export function preflightArm(
    ship: EntitySnapshot,
    structure: EntitySnapshot,
    actor: string,
    slots: number[],
    entries?: InstallEntry[]
): void {
    if (!ship.builder) throw new ValidationError('Ship must have an Assembly Arm.')
    if (ship.owner !== actor || structure.owner !== actor)
        throw new ValidationError('Ship and structure must be owned by your account.')
    if (structure.item_id === undefined || !isStructureHull(structure.item_id))
        throw new ValidationError('Target must be a structure.')
    if (structure.lanes.some((lane) => lane.schedule.tasks.length > 0) || structure.holds?.length)
        throw new ValidationError(
            'Structure has tasks or holds. Resolve the structure before using its slots.'
        )
    const shipLocation = ship.lanes.some((lane) => lane.schedule.tasks.length > 0)
        ? projectedCoords(ship)
        : ship.coordinates
    if (shipLocation.x !== structure.coordinates.x || shipLocation.y !== structure.coordinates.y)
        throw new ValidationError('Structure must be at the ship’s location.')
    if (!slots.length) throw new ValidationError('Select at least one module slot.')
    if (new Set(slots).size !== slots.length)
        throw new ValidationError('Select each slot only once.')
    const layout = getEntityLayout(structure.item_id)
    for (const [i, slot] of slots.entries()) {
        if (!layout?.slots[slot] || !structure.modules?.[slot])
            throw new ValidationError(`Slot ${slot} does not exist.`)
        const installed = structure.modules[slot].installed
        if (!entries) {
            if (!installed) throw new ValidationError(`Slot ${slot} is empty.`)
            continue
        }
        if (installed) throw new ValidationError(`Slot ${slot} already holds a module.`)
        const entry = entries[i]
        let item: ReturnType<typeof getItem>
        try {
            item = getItem(entry.itemId)
        } catch {
            throw new ValidationError(`Unknown item id ${entry.itemId}.`)
        }
        if (item.type !== 'module')
            throw new ValidationError(`Item ${entry.itemId} is not a module.`)
        const required = entries
            .slice(0, i + 1)
            .filter((e) => e.itemId === entry.itemId && e.stackId === entry.stackId).length
        const stack = ship.cargo.find(
            (c) =>
                Number(c.item_id) === entry.itemId &&
                BigInt(c.stats ?? 0) === entry.stackId &&
                !c.modules?.length
        )
        if (!stack || BigInt(stack.quantity) < BigInt(required))
            throw new ValidationError(
                `Module stack ${entry.itemId}:${entry.stackId} is missing from the ship's hold.`
            )
        validateModuleSlot(structure.item_id, slot, entry.itemId)
    }
}

async function runArm(
    ctx: EntityContext,
    structureId: bigint,
    values: string[],
    options: {estimate?: boolean},
    install: boolean
) {
    await withValidation(async () => {
        const selections = install
            ? values.map((value) => {
                  const match = /^(\d+):(.+)$/.exec(value)
                  if (!match) throw new ValidationError('Use <slot>:<item-id>:<stack-id>.')
                  return {slot: parseUint8(match[1]), ref: parseCargoRefSelection(match[2])}
              })
            : undefined
        const slots = selections ? selections.map((entry) => entry.slot) : values.map(parseUint8)
        const [shipInfo, structureInfo] = await Promise.all([
            getEntityInfo(ctx.entityId),
            getEntityInfo(structureId),
        ])
        const ship = entityInfoToSnapshot(shipInfo)
        if (selections?.some((entry) => typeof entry.ref === 'string'))
            assertEntityType(ship.type, ctx.entityType, ctx.entityId)
        const structure = entityInfoToSnapshot(structureInfo)
        const entries = selections?.some((entry) => typeof entry.ref === 'string')
            ? resolveCargoSelectors(
                  selections.map(({ref}) =>
                      typeof ref === 'string' ? `${ref}:1` : `${ref.itemId}:${ref.stackId}:1`
                  ),
                  unreservedCargo(ship).filter(
                      (row) => !row.modules?.length && row.entity_id == null
                  ),
                  `ship ${ctx.entityId}`,
                  'single',
                  {consolidate: false}
              ).map((entry, index) => ({
                  slot: slots[index],
                  itemId: entry.itemId,
                  stackId: entry.stackId,
              }))
            : selections?.map(({slot, ref}) => ({slot, ...(ref as ParsedCargoRef)}))
        preflightArm(ship, structure, loadConfiguredActor() ?? '', slots, entries)
        const cargo = slots.map((slot, i) => {
            const mod = entries
                ? {item_id: entries[i].itemId, stats: entries[i].stackId}
                : structure.modules![slot].installed!
            return ServerTypes.cargo_item.from({...mod, quantity: 1, modules: []})
        })
        const duration = calc_arm_duration(
            Number(structureInfo.coordinates.z ?? 0),
            getEntityClass(structure.type as never),
            cargo
        )
        const now = new Date()
        const lane = workerLaneKey(shipInfo.modules, 'builder', shipInfo.lanes)
        const start = placedStart(
            shipInfo,
            install ? TaskType.ARM_INSTALL : TaskType.ARM_REMOVE,
            lane,
            now
        )
        const wait = Math.max(0, Math.ceil((start.getTime() - now.getTime()) / 1000))
        if (options.estimate) {
            console.log(
                `Task starts in ${formatDuration(wait)} and ends in ${formatDuration(wait + duration)} (duration ${formatDuration(duration)}).`
            )
            return
        }
        const action = entries
            ? await buildArmInstall(ctx.entityId, structureId, entries)
            : await buildArmRemove(ctx.entityId, structureId, slots)
        const submission = selections?.some((entry) => typeof entry.ref === 'string')
            ? {
                  actions: (
                      await bundleWithSenderResolve(
                          ctx.entityId,
                          action,
                          (
                              await getShipload()
                          ).actions
                      )
                  ).actions,
              }
            : {action}
        const result = await transact(submission, {
            description: `${install ? 'Install' : 'Remove'} modules on structure ${structureId}`,
        })
        if (result.status === 'submitted')
            console.log(
                `Estimated task window: starts in ${formatDuration(wait)}, ends in ${formatDuration(wait + duration)}.`
            )
    })
}

function subcommand(install: boolean): EntitySubcommand {
    const name = install ? 'arminstall' : 'armremove'
    const example = install
        ? "shiploadcli ship 1 arminstall 2 0:10103:42\n  shiploadcli ship 1 arminstall 2 0:10103:any\n  shiploadcli ship 1 arminstall 2 '0:10103:best(COH)'"
        : 'shiploadcli ship 1 armremove 2 0'
    return {
        name,
        description: `${install ? 'Install' : 'Remove'} structure modules with an Assembly Arm`,
        appliesTo: ['ship'],
        build: (ctx) =>
            new Command(name)
                .description(
                    `${install ? 'Install' : 'Remove'} structure modules with an Assembly Arm`
                )
                .argument('<structure-id>', 'structure id', parseUint64)
                .argument(
                    install ? '<slot:item:stack...>' : '<slot...>',
                    install ? '<slot>:<item-id>:<stack-id|any|best(STAT)>' : 'module slots'
                )
                .option('--estimate', 'print the task window without submitting')
                .addHelpText('after', `\nExample: ${example}\n`)
                .action((id: bigint, values: string[], opts: {estimate?: boolean}) =>
                    runArm(ctx, id, values, opts, install)
                ),
    }
}
export const INSTALL = subcommand(true)
export const REMOVE = subcommand(false)
