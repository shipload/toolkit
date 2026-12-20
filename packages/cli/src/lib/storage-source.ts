import {
    placedStart,
    schedule,
    TaskType,
    workerLaneKey,
    type ServerTypes,
    type Shipload,
    type ShuttleOptions,
} from '@shipload/sdk'
import type {Action} from '@wharfkit/antelope'
import {buildAction, lockerAsCargo, mergeDepotCargo} from '../commands/action/depot-cargo'
import {parseUint64} from './args'
import {type CargoSelection, resolveCargoSelections} from './cargo-selectors'
import {type ResolvedCargoInput, toCargoItem} from './cargo-resolve'
import {
    bundleDepositResolve,
    type LandedDepositContext,
    landedDepositContext,
} from './resolve-prompt'
import {getAccountName} from './session'
import {ValidationError} from './validate'
import {getEntityInfo, entityInfoToSnapshot} from './snapshot'
import {projectCargoFromSnapshot, unreservedCargo} from './cargo-projection'
import {bundleWithSenderResolve} from './resolve-prompt'
import {formatDateTimeUTC} from './format'

export function renderTakeEstimate(options: ShuttleOptions): string {
    const option = options.options.find((o) => o.shuttledBy === undefined)
    const blocker = options.blocked ?? option?.blocked
    if (blocker) return `Take blocked: ${blocker.reason}`
    if (option?.start && option.finish)
        return `Take: ${formatDateTimeUTC(option.start)} to ${formatDateTimeUTC(option.finish)}`
    return 'Take window unavailable from the Depot.'
}

export function takeQuoteWindow(options: ShuttleOptions): {blocked?: string; finish?: Date} {
    const option = options.options.find((o) => o.shuttledBy === undefined)
    const blocker = options.blocked ?? option?.blocked
    if (blocker) return {blocked: `Take blocked: ${blocker.reason}`}
    return {finish: option?.finish}
}

export function warehouseEstimateMessage(_warehouse: ServerTypes.entity_info): string {
    return 'Craft starts after the warehouse load completes.'
}

export function storageWorkWindow(
    entity: ServerTypes.entity_info,
    kind: 'crafter' | 'builder' | 'loader',
    now: Date,
    ready: Date,
    duration: number,
    rechargeSeconds?: number
): {start: Date; finish: Date} {
    if (rechargeSeconds !== undefined) {
        const recharge = placedStart(entity, TaskType.RECHARGE, schedule.LANE_BARRIER, now, ready)
        ready = new Date(recharge.getTime() + rechargeSeconds * 1000)
    }
    const lane = workerLaneKey(entity.modules, kind, entity.lanes)
    const task =
        kind === 'crafter' ? TaskType.CRAFT : kind === 'builder' ? TaskType.UPGRADE : TaskType.LOAD
    const start = placedStart(entity, task, lane, now, ready)
    return {start, finish: new Date(start.getTime() + duration * 1000)}
}

export function parseStorageSource(value: string): {kind: 'depot'; id: bigint} {
    const match = /^depot:(\d+)$/.exec(value)
    if (!match) throw new ValidationError('--from accepts depot:<id>.')
    return {kind: 'depot', id: parseUint64(match[1])}
}

export function parseJobStorageSource(value: string): {kind: 'depot'; id: bigint} {
    if (value.startsWith('warehouse:'))
        throw new ValidationError('Workshop and build jobs can draw from a Depot, not a Warehouse.')
    return parseStorageSource(value)
}

export function parseCraftStorageSource(value: string): {kind: 'depot' | 'warehouse'; id: bigint} {
    const match = /^(depot|warehouse):(\d+)$/.exec(value)
    if (!match) throw new ValidationError('--from accepts depot:<id> or warehouse:<id>.')
    return {kind: match[1] as 'depot' | 'warehouse', id: parseUint64(match[2])}
}

export async function buildWarehouseLoads(
    shipId: bigint,
    warehouseId: bigint,
    inputs: ResolvedCargoInput[],
    sl: Shipload
): Promise<Action[]> {
    return [sl.actions.load(shipId, warehouseId, inputs.map(toCargoItem))]
}

export function assertJobDepositsResolved(depotId: bigint, context: LandedDepositContext): void {
    if (context.landed.length)
        throw new ValidationError(`Please resolve Depot ${depotId} first, then book the job.`)
}

export async function prepareWarehouseSource(
    warehouseId: bigint,
    shipId: bigint,
    coordinates: {x: bigint; y: bigint},
    inputs: CargoSelection[],
    sl: Shipload,
    options: {emptyDonors?: boolean} = {}
): Promise<{inputs: ResolvedCargoInput[]; actions: Action[]; warehouse: ServerTypes.entity_info}> {
    const info = await getEntityInfo(warehouseId)
    const warehouse = entityInfoToSnapshot(info)
    if (warehouse.type !== 'warehouse')
        throw new ValidationError(`Entity ${warehouseId} is not a Warehouse.`)
    if (warehouse.owner !== getAccountName())
        throw new ValidationError(`You must own Warehouse ${warehouseId}.`)
    if (warehouse.coordinates.x !== coordinates.x || warehouse.coordinates.y !== coordinates.y)
        throw new ValidationError(`Warehouse ${warehouseId} is not at the ship's location.`)
    let resolved: ResolvedCargoInput[]
    try {
        resolved = resolveCargoSelections(
            inputs,
            inputs.some((input) => typeof input === 'string')
                ? unreservedCargo(warehouse)
                : (projectCargoFromSnapshot(warehouse) as unknown as ServerTypes.cargo_item[]),
            `Warehouse ${warehouseId}`,
            {...options, literalCargo: projectCargoFromSnapshot(warehouse) as unknown as ServerTypes.cargo_item[]}
        )
    } catch (error) {
        if (error instanceof ValidationError)
            throw new ValidationError(
                `Your cargo at Warehouse ${warehouseId}: ${error.message.replace(/\s*—\s*/g, ': ')}`
            )
        throw error
    }
    const actions = await buildWarehouseLoads(shipId, warehouseId, resolved, sl)
    const bundle = await bundleWithSenderResolve(warehouseId, actions[0], sl.actions)
    return {inputs: resolved, actions: [...bundle.actions, ...actions.slice(1)], warehouse: info}
}

interface DepotDependencies {
    landed(id: bigint): Promise<LandedDepositContext>
    locker(id: bigint): Promise<ServerTypes.cargo_item[]>
    buildTake(shipId: bigint, depotId: bigint, inputs: ResolvedCargoInput[]): Promise<Action>
    bundle(context: LandedDepositContext, action: Action): Action[]
}

export function depotDependencies(sl: Shipload): DepotDependencies {
    return {
        landed: landedDepositContext,
        locker: async (id) =>
            lockerAsCargo((await sl.entities.getDepot(id, getAccountName())).rows),
        buildTake: (shipId, depotId, inputs) => buildAction('take', {shipId, depotId, inputs}, sl),
        bundle: (context, action) => bundleDepositResolve(context, action, sl.actions).actions,
    }
}

export async function prepareDepotSource(
    depotId: bigint,
    shipId: bigint,
    coordinates: {x: bigint; y: bigint},
    inputs: CargoSelection[],
    deps: DepotDependencies,
    options: {emptyDonors?: boolean} = {}
): Promise<{inputs: ResolvedCargoInput[]; actions: Action[]}> {
    const {inputs: resolved, context} = await resolveDepotSource(
        depotId,
        coordinates,
        inputs,
        deps,
        options
    )
    const action = await deps.buildTake(shipId, depotId, resolved)
    return {inputs: resolved, actions: deps.bundle(context, action)}
}

export async function resolveDepotSource(
    depotId: bigint,
    coordinates: {x: bigint; y: bigint},
    inputs: CargoSelection[],
    deps: DepotDependencies,
    options: {emptyDonors?: boolean} = {}
): Promise<{inputs: ResolvedCargoInput[]; context: LandedDepositContext}> {
    const context = await deps.landed(depotId)
    const site = context.site
    if (String(site.type) !== 'depot')
        throw new ValidationError(`Entity ${depotId} is not a Depot.`)
    if (
        BigInt(site.coordinates.x.toString()) !== coordinates.x ||
        BigInt(site.coordinates.y.toString()) !== coordinates.y
    ) {
        throw new ValidationError(`Depot ${depotId} is not at the ship's location.`)
    }
    const cargo = mergeDepotCargo([
        ...(await deps.locker(depotId)),
        ...context.landed.flatMap((deposit) => deposit.cargo),
    ])
    let resolved: ResolvedCargoInput[]
    try {
        resolved = resolveCargoSelections(inputs, cargo, `Depot ${depotId}`, options)
    } catch (error) {
        if (error instanceof ValidationError)
            throw new ValidationError(
                `Your storage at Depot ${depotId}: ${error.message.replace(/\s*—\s*/g, ': ')}`
            )
        throw error
    }
    return {inputs: resolved, context}
}
