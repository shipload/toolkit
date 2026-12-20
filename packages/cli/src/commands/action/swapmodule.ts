import {unreservedCargo} from '../../lib/cargo-projection'
import {bundleWithSenderResolve} from '../../lib/resolve-prompt'
import {
    type CargoRefSelection,
    parseCargoRefSelection,
    resolveSingleCargoRef,
} from '../../lib/cargo-selectors'
import {
    cargoRef,
    getEntityLayout,
    getItem,
    schedule,
    ServerTypes,
    type Shipload,
} from '@shipload/sdk'
import {Command} from 'commander'
import {parseUint8, parseUint64, type ParsedCargoRef} from '../../lib/args'
import {getShipload} from '../../lib/client'
import {depotAllowanceRefusal} from '../../lib/depot-storage'
import {assertEntityType, type EntityContext, type EntitySubcommand} from '../../lib/entity-scope'
import {extractChainError, withValidation} from '../../lib/errors'
import {moduleDisplay} from '../../lib/figures'
import {getAccountName, transact} from '../../lib/session'
import {getEntityInfo, getEntitySnapshot, type EntitySnapshot} from '../../lib/snapshot'
import {ValidationError} from '../../lib/validate'
import {validateModuleSlot} from './addmodule'

export function preflightSwap(
    ship: EntitySnapshot,
    actor: string,
    slot: number,
    ref: ParsedCargoRef
): ServerTypes.cargo_item {
    if (ship.type !== 'ship') throw new ValidationError(`Entity ${ship.id} is not a ship.`)
    if (ship.owner !== actor) throw new ValidationError(`Ship ${ship.id} is not owned by ${actor}.`)
    if (
        !ship.is_idle ||
        ship.lanes?.some((lane) => lane.schedule.tasks.length > 0) ||
        ship.holds?.length
    )
        throw new ValidationError(`Ship ${ship.id} must be idle before swapping a module.`)
    const layout = ship.item_id === undefined ? undefined : getEntityLayout(ship.item_id)
    if (!layout)
        throw new ValidationError(
            `Unknown slot layout for ship ${ship.id} (hull ${ship.item_id ?? 'unknown'}).`
        )
    if (!layout.slots[slot])
        throw new ValidationError(`Slot ${slot} does not exist on ship ${ship.id}.`)
    const removed = ship.modules?.[slot]?.installed
    if (!removed)
        throw new ValidationError(`Slot ${slot} on ship ${ship.id} is empty; use addmodule.`)
    const stack = ship.cargo.find(
        (c) =>
            Number(c.item_id) === ref.itemId &&
            BigInt(c.stats ?? 0) === ref.stackId &&
            BigInt(c.quantity) > 0n &&
            !c.modules?.length
    )
    if (!stack)
        throw new ValidationError(
            `Module stack ${ref.itemId}:${ref.stackId} is missing from ship ${ship.id} cargo.`
        )
    let item: ReturnType<typeof getItem>
    try {
        item = getItem(ref.itemId)
    } catch {
        throw new ValidationError(`Unknown item ${ref.itemId} in ship ${ship.id} cargo.`)
    }
    if (item.type !== 'module')
        throw new ValidationError(`Item ${ref.itemId} in ship ${ship.id} cargo is not a module.`)
    try {
        validateModuleSlot(ship.item_id as number, slot, ref.itemId)
    } catch (error) {
        if (error instanceof ValidationError)
            throw new ValidationError(
                `Ship ${ship.id} slot ${slot}: ${error.message}`,
                error.suggestion
            )
        throw error
    }
    return ServerTypes.cargo_item.from({
        item_id: removed.item_id,
        stats: removed.stats,
        quantity: 1,
        modules: [],
    })
}

export function preflightDepot(
    id: bigint,
    depot: ServerTypes.entity_info,
    ship: EntitySnapshot
): void {
    if (String(depot.type) !== 'depot') throw new ValidationError(`Entity ${id} is not a Depot.`)
    if (
        BigInt(depot.coordinates.x.toString()) !== ship.coordinates.x ||
        BigInt(depot.coordinates.y.toString()) !== ship.coordinates.y
    )
        throw new ValidationError(`Depot ${id} is not at ship ${ship.id}'s location.`)
}

export function preflightStash(
    id: bigint,
    view: ServerTypes.depot_view,
    removed: ServerTypes.cargo_item
): void {
    const refusal = depotAllowanceRefusal(view, [removed])
    if (refusal) throw new ValidationError(`Depot ${id}: ${refusal}`)
}

export function buildActions(
    id: bigint,
    slot: number,
    ref: ParsedCargoRef,
    removed: ServerTypes.cargo_item,
    depot: bigint | undefined,
    sl: Shipload
) {
    const actions = [
        sl.actions.swapmodule(
            id,
            slot,
            cargoRef({item_id: ref.itemId, stats: ref.stackId, modules: []})
        ),
    ]
    if (depot !== undefined) actions.push(sl.actions.depotstore(id, depot, [removed]))
    return actions
}

function parseStash(value: string): bigint {
    const match = /^depot:(\d+)$/.exec(value)
    if (!match) throw new ValidationError('--stash accepts depot:<id>.')
    return parseUint64(match[1])
}

type SwapOptions = {stash?: bigint; estimate?: boolean; json?: boolean}

type SwapDependencies = {
    getShip: typeof getEntitySnapshot
    getDepot: typeof getEntityInfo
    getShipload: typeof getShipload
    account: typeof getAccountName
    transact: typeof transact
}

async function lookup<T>(kind: 'Ship' | 'Depot', id: bigint, fetch: () => Promise<T>): Promise<T> {
    try {
        return await fetch()
    } catch (error) {
        if (extractChainError(error) === 'entity not found')
            throw new ValidationError(`${kind} ${id} not found.`)
        throw error
    }
}

export async function runSwapCore(
    ctx: EntityContext,
    slot: number,
    selection: CargoRefSelection,
    options: SwapOptions,
    deps: SwapDependencies
): Promise<void> {
    const ship = await lookup('Ship', ctx.entityId, () => deps.getShip(ctx.entityId))
    if (typeof selection === 'string') assertEntityType(ship.type, ctx.entityType, ctx.entityId)
    const ref =
        typeof selection === 'string'
            ? resolveSingleCargoRef(selection, unreservedCargo(ship), `ship ${ctx.entityId}`)
            : selection
    const actor = deps.account()
    const taskCount = ship.lanes?.reduce((sum, lane) => sum + lane.schedule.tasks.length, 0) ?? 0
    const completed =
        typeof selection === 'string' &&
        !ship.holds?.length &&
        taskCount > 0 &&
        schedule.resolveOrder(ship, new Date()).length === taskCount
    const removed = preflightSwap(
        completed ? {...ship, is_idle: true, lanes: []} : ship,
        actor,
        slot,
        ref
    )
    const sl = await deps.getShipload()
    if (options.stash !== undefined) {
        const depot = await lookup('Depot', options.stash, () =>
            deps.getDepot(options.stash as bigint)
        )
        preflightDepot(options.stash, depot, ship)
        const view = await sl.entities.getDepot(options.stash, actor)
        preflightStash(options.stash, view, removed)
    }
    const removedName = moduleDisplay(Number(removed.item_id))
    const installedName = moduleDisplay(ref.itemId)
    const details = {
        ship: String(ctx.entityId),
        slot,
        removed: removedName,
        installed: installedName,
        depot: options.stash?.toString(),
    }
    const description =
        `Swapped ${removedName} for ${installedName} in slot ${slot} on ship ${ctx.entityId}.` +
        (options.stash !== undefined
            ? ` ${removedName} is being stored at Depot ${options.stash}; resolve the completed shuttle task to finish storage.`
            : '')
    if (options.estimate) {
        console.log(
            options.json
                ? JSON.stringify(details)
                : `Would swap ${removedName} for ${installedName} in slot ${slot} on ship ${ctx.entityId}.` +
                      (options.stash !== undefined
                          ? ` ${removedName} would be stored at Depot ${options.stash} after the shuttle task completes and is resolved.`
                          : '')
        )
        return
    }
    let actions = buildActions(ctx.entityId, slot, ref, removed, options.stash, sl)
    if (typeof selection === 'string') {
        const bundle = await bundleWithSenderResolve(ctx.entityId, actions[0], sl.actions)
        actions = [...bundle.actions, ...actions.slice(1)]
    }
    if (!options.json) {
        await deps.transact({actions}, {description})
        return
    }
    const output: string[] = []
    const originalLog = console.log
    let result: Awaited<ReturnType<typeof transact>>
    try {
        console.log = (...args: unknown[]) => {
            output.push(args.map(String).join(' '))
        }
        result = await deps.transact({actions}, {description})
    } finally {
        console.log = originalLog
    }
    console.log(JSON.stringify({...details, status: result.status, txid: result.txid, output}))
}

async function runSwap(
    ctx: EntityContext,
    slot: number,
    ref: CargoRefSelection,
    options: SwapOptions
) {
    await withValidation(() =>
        runSwapCore(ctx, slot, ref, options, {
            getShip: getEntitySnapshot,
            getDepot: getEntityInfo,
            getShipload,
            account: getAccountName,
            transact,
        })
    )
}

export const SUBCOMMAND: EntitySubcommand = {
    name: 'swapmodule',
    description: 'Replace an installed module with one from cargo',
    appliesTo: ['ship'],
    build: (ctx) =>
        new Command('swapmodule')
            .description('Replace an installed module with one from cargo')
            .addHelpText('after', '\nExample: shiploadcli ship 1 swapmodule 1 10100:any\n')
            .argument('<slot>', 'module slot index (0-indexed)', parseUint8)
            .argument('<item:stack>', 'module cargo item and stack id', parseCargoRefSelection)
            .option('--stash <depot:N>', 'store the removed module at a Depot', parseStash)
            .option('--estimate', 'preview the swap without submitting')
            .option('--json', 'print the result as JSON')
            .action(
                (
                    slot: number,
                    ref: CargoRefSelection,
                    options: {stash?: bigint; estimate?: boolean; json?: boolean}
                ) => runSwap(ctx, slot, ref, options)
            ),
}
