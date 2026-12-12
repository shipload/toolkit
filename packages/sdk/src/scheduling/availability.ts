import {Name} from '@wharfkit/antelope'
import type {ServerContract} from '../contracts'
import {cargoIdentityKey} from '../capabilities/storage'
import {HoldKind, TaskType} from '../types'
import * as schedule from './schedule'
import {taskCargoRule} from './task-effects'

type Task = ServerContract.Types.task
type Coupling = ServerContract.Types.coupling
type CargoItem = ServerContract.Types.cargo_item
type ModuleEntry = ServerContract.Types.module_entry

export interface CargoEffect {
    added: CargoItem[]
    removed: CargoItem[]
}

export interface AvailabilityInput extends schedule.ScheduleData {
    cargo: CargoItem[]
}

export interface CargoInput {
    itemId: number
    stats: bigint
    modules?: ModuleEntry[]
    quantity: number
}

export interface IncomingSource {
    holdId: string
    until: Date
    items: CargoItem[]
}

const INCOMING_COUPLING_KINDS = new Set<number>([HoldKind.PUSH, HoldKind.GATHER, HoldKind.FLIGHT])

// Mirrors is_incoming_hold_kind: PUSH/GATHER/FLIGHT couplings deliver to the counterpart.
export function isIncomingCouplingKind(kind: number): boolean {
    return INCOMING_COUPLING_KINDS.has(kind)
}

// Mirrors has_source_hold: a HOLD_SOURCE coupling marks an escrowed clustercraft.
export function hasSourceCoupling(task: Task): boolean {
    return task.couplings.some((c) => c.kind.toNumber() === HoldKind.SOURCE)
}

// Mirrors has_incoming_coupling: any PUSH/GATHER/FLIGHT coupling delivers output to a counterpart.
export function hasIncomingCoupling(task: Task): boolean {
    return task.couplings.some((c) => isIncomingCouplingKind(c.kind.toNumber()))
}

// Mirrors craft_escrowed_count: a task without the count predates the split, where a HOLD_SOURCE coupling escrowed every input.
export function craftEscrowedCount(task: Task): number {
    const inputs = Math.max(0, task.cargo.length - 1)
    if (task.target_item_id !== undefined && task.target_item_id !== null) {
        return Math.min(Number(task.target_item_id), inputs)
    }
    return hasSourceCoupling(task) ? inputs : 0
}

export function craftEscrowedInputs(task: Task): CargoItem[] {
    return task.cargo.slice(0, craftEscrowedCount(task))
}

export function craftCompletionInputs(task: Task): CargoItem[] {
    if (task.cargo.length === 0) return []
    return task.cargo.slice(craftEscrowedCount(task), -1)
}

export function craftOwnOutput(task: Task): boolean {
    return task.cargo.length > 0 && !hasIncomingCoupling(task)
}

// Mirrors calc_counterpart_delivery: incoming-kind couplings only; a coupled CRAFT yields its output slot.
export function calcCounterpartDelivery(task: Task, coupling: Coupling): CargoItem[] {
    if (!isIncomingCouplingKind(coupling.kind.toNumber())) return []
    if (task.type.toNumber() === TaskType.CRAFT) {
        return task.cargo.length === 0 ? [] : [task.cargo[task.cargo.length - 1]]
    }
    return task.cargo
}

export interface IncomingHoldEntity extends schedule.ScheduleData {
    id: {toString(): string}
    holds?: ServerContract.Types.hold[]
}

// Mirrors incoming_sources: each incoming hold resolved through the counterpart task that will fill it.
export function incomingSources(
    entity: IncomingHoldEntity,
    findCounterpart: (entityId: string) => schedule.ScheduleData | undefined,
    excludedHoldIds: readonly string[] = []
): IncomingSource[] {
    const out: IncomingSource[] = []
    const excluded = new Set(excludedHoldIds.map((id) => String(id)))
    const selfId = entity.id.toString()
    for (const hold of entity.holds ?? []) {
        if (!isIncomingCouplingKind(hold.kind.toNumber())) continue
        const holdId = hold.id.toString()
        if (excluded.has(holdId)) continue
        const counterpart = findCounterpart(hold.counterpart.entity_id.toString())
        if (!counterpart) continue
        let matched = false
        for (const lane of counterpart.lanes ?? []) {
            if (matched) break
            for (const task of lane.schedule.tasks) {
                if (matched) break
                for (const coupling of task.couplings) {
                    if (coupling.hold.toString() !== holdId) continue
                    if (coupling.counterpart.entity_id.toString() !== selfId) continue
                    const items = calcCounterpartDelivery(task, coupling)
                    if (items.length > 0) {
                        out.push({holdId, until: hold.until.toDate(), items})
                    }
                    matched = true
                    break
                }
            }
        }
    }
    return out
}

// Mirrors for_each_task_cargo's hosted_civic_leg guard: a hosted Drop-off/Pickup moves E's cargo, not the host's.
export function isHostedCivicLeg(task: Task): boolean {
    const type = task.type.toNumber()
    return (
        (type === TaskType.CIVIC_DEPOSIT || type === TaskType.CIVIC_WITHDRAW) &&
        task.couplings.length > 0
    )
}

const CONTRIBUTE_PIN_TAG = Name.from('infpin')

// Mirrors depot_contribution: the subject names the player, and the bundle left the Depot's stock at booking.
export function isDepotContribution(task: Task): boolean {
    return (
        task.type.toNumber() === TaskType.CONTRIBUTE &&
        !!task.subject &&
        !task.subject.entity_type.equals(CONTRIBUTE_PIN_TAG)
    )
}

export function taskCargoEffect(task: Task): CargoEffect {
    if (isHostedCivicLeg(task) || isDepotContribution(task)) return {added: [], removed: []}
    switch (taskCargoRule(task.type.toNumber())) {
        case 'all-in':
        case 'undeploy':
            return {added: task.cargo, removed: []}
        case 'all-out':
            return {added: [], removed: task.cargo}
        case 'gather':
            return task.couplings.length > 0
                ? {added: [], removed: []}
                : {added: task.cargo, removed: []}
        case 'craft': {
            if (task.cargo.length === 0) return {added: [], removed: []}
            return {
                added: craftOwnOutput(task) ? [task.cargo[task.cargo.length - 1]] : [],
                removed: craftCompletionInputs(task),
            }
        }
        default:
            return {added: [], removed: []}
    }
}

export function cargoKey(item: CargoItem): string {
    return cargoIdentityKey(
        item.item_id.toNumber(),
        item.stats,
        item.modules ?? [],
        item.entity_id?.toString() ?? ''
    )
}

export function cargoInputKey(input: CargoInput): string {
    return cargoIdentityKey(input.itemId, input.stats, input.modules ?? [])
}

function cargoQuantity(item: CargoItem): bigint {
    return BigInt(item.quantity.toString())
}

export interface CargoStackAt {
    item: CargoItem
    quantity: bigint
}

export function projectedCargoStacksAt(
    entity: AvailabilityInput,
    at: Date,
    incoming: readonly IncomingSource[] = []
): Map<string, CargoStackAt> {
    const stacks = new Map<string, CargoStackAt>()
    const credit = (item: CargoItem) => {
        const key = cargoKey(item)
        const stack = stacks.get(key)
        if (stack) stack.quantity += cargoQuantity(item)
        else stacks.set(key, {item, quantity: cargoQuantity(item)})
    }

    for (const item of entity.cargo) credit(item)

    // Every scheduled task reserves inputs against the unsettled cargo base, even already-elapsed ones.
    const tasks = schedule.orderedTasks(entity)

    for (const ordered of tasks) {
        if (ordered.completesAt.getTime() > at.getTime()) continue
        for (const item of taskCargoEffect(ordered.task).added) credit(item)
    }

    for (const src of incoming) {
        if (src.until.getTime() > at.getTime()) continue
        for (const item of src.items) credit(item)
    }

    for (const ordered of tasks) {
        for (const item of taskCargoEffect(ordered.task).removed) {
            const key = cargoKey(item)
            const stack = stacks.get(key) ?? {item, quantity: 0n}
            const quantity = cargoQuantity(item)
            stack.quantity = stack.quantity > quantity ? stack.quantity - quantity : 0n
            stacks.set(key, stack)
        }
    }

    return stacks
}

export function projectedCargoAvailableAt(
    entity: AvailabilityInput,
    at: Date,
    incoming: readonly IncomingSource[] = []
): Map<string, bigint> {
    const avail = new Map<string, bigint>()
    for (const [key, stack] of projectedCargoStacksAt(entity, at, incoming)) {
        avail.set(key, stack.quantity)
    }
    return avail
}

// Earliest-sufficient candidate (epoch, own-lane producer completions, incoming untils); else the latest candidate.
export function cargoReadyAt(
    entity: AvailabilityInput,
    inputs: readonly CargoInput[],
    incoming: readonly IncomingSource[] = []
): Date {
    const demand = new Map<string, bigint>()
    for (const input of inputs) {
        const key = cargoInputKey(input)
        demand.set(key, (demand.get(key) ?? 0n) + BigInt(input.quantity))
    }

    const candidates: number[] = [0]
    for (const ordered of schedule.orderedTasks(entity)) {
        for (const item of taskCargoEffect(ordered.task).added) {
            if (demand.has(cargoKey(item))) {
                candidates.push(ordered.completesAt.getTime())
                break
            }
        }
    }
    for (const src of incoming) {
        if (src.items.some((item) => demand.has(cargoKey(item)))) {
            candidates.push(src.until.getTime())
        }
    }
    candidates.sort((a, b) => a - b)

    for (const candidateMs of candidates) {
        const available = projectedCargoAvailableAt(entity, new Date(candidateMs), incoming)
        let sufficient = true
        for (const [key, quantity] of demand) {
            if ((available.get(key) ?? 0n) < quantity) {
                sufficient = false
                break
            }
        }
        if (sufficient) return new Date(candidateMs)
    }
    return new Date(candidates[candidates.length - 1])
}

export function availableForItem(avail: Map<string, bigint>, itemId: number): bigint {
    const prefix = `${itemId}:`
    let total = 0n
    for (const [key, quantity] of avail) {
        if (key.startsWith(prefix)) total += quantity
    }
    return total
}
