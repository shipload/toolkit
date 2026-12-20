import {cargoKey, schedule, ServerTypes, taskCargoEffect} from '@shipload/sdk'
import {toBigIntOrUndefined} from './cargo-build'
import {projectRemainingSnapshotAt} from './projection'
import type {EntitySnapshot} from './snapshot'

export interface ProjectedCargoStack {
    item_id: bigint
    stats: bigint
    quantity: bigint
    modules: unknown[]
    entity_id?: bigint
}

interface ModuleEntryLike {
    type: {toString(): string}
    installed?: {item_id: {toString(): string}; stats: {toString(): string}}
}

function moduleSignature(modules: readonly unknown[]): string {
    const parts: string[] = []
    for (const m of modules) {
        const me = m as ModuleEntryLike
        const t = me.type.toString()
        if (me.installed) {
            parts.push(`${t}:${me.installed.item_id.toString()}:${me.installed.stats.toString()}`)
        } else {
            parts.push(`${t}:`)
        }
    }
    return parts.join('|')
}

function modulesEqual(a: readonly unknown[], b: readonly unknown[]): boolean {
    if (a.length !== b.length) return false
    return moduleSignature(a) === moduleSignature(b)
}

function sameKind(
    stack: ProjectedCargoStack,
    itemId: bigint,
    stats: bigint,
    modules: readonly unknown[]
): boolean {
    if (stack.item_id !== itemId) return false
    if (stack.stats !== stats) return false
    return modulesEqual(stack.modules, modules)
}

export type StackDeltaKind = 'add' | 'remove' | 'new'

export interface StackDelta {
    kind: StackDeltaKind
    quantity: bigint
}

export type StackKey = string

export function stackKey(itemId: bigint, stats: bigint, modules: readonly unknown[]): StackKey {
    return `${itemId.toString()}#${stats.toString()}#${moduleSignature(modules)}`
}

export function diffStacks(
    current: readonly ProjectedCargoStack[],
    projected: readonly ProjectedCargoStack[]
): Map<StackKey, StackDelta> {
    const out = new Map<StackKey, StackDelta>()
    const seen = new Set<StackKey>()
    for (const p of projected) {
        const key = stackKey(p.item_id, p.stats, p.modules)
        seen.add(key)
        const match = current.find((c) => sameKind(c, p.item_id, p.stats, p.modules))
        if (!match) {
            out.set(key, {kind: 'new', quantity: p.quantity})
            continue
        }
        if (p.quantity > match.quantity) {
            out.set(key, {kind: 'add', quantity: p.quantity - match.quantity})
        } else if (p.quantity < match.quantity) {
            out.set(key, {kind: 'remove', quantity: match.quantity - p.quantity})
        }
    }
    for (const c of current) {
        const key = stackKey(c.item_id, c.stats, c.modules)
        if (seen.has(key)) continue
        out.set(key, {kind: 'remove', quantity: c.quantity})
    }
    return out
}

export function snapshotToStacks(snap: EntitySnapshot): ProjectedCargoStack[] {
    return snap.cargo.map((c) => ({
        item_id: c.item_id,
        stats: c.stats ?? 0n,
        quantity: c.quantity,
        modules: (c.modules ?? []) as unknown[],
        entity_id: c.entity_id,
    }))
}

export function projectCargoFromSnapshot(
    snap: EntitySnapshot,
    now: Date = new Date()
): ProjectedCargoStack[] {
    return projectRemainingSnapshotAt(snap, now).cargo.map((s) => ({
        item_id: BigInt(s.item_id.toString()),
        stats: BigInt(s.stats.toString()),
        quantity: BigInt(s.quantity.toString()),
        modules: s.modules as unknown[],
        entity_id: toBigIntOrUndefined(s.entity_id),
    }))
}

export function unreservedCargo(
    snap: EntitySnapshot
): import('@shipload/sdk').ServerTypes.cargo_item[] {
    const rows = new Map<
        string,
        {item: import('@shipload/sdk').ServerTypes.cargo_item; quantity: bigint}
    >()
    for (const raw of snap.cargo) {
        const item = ServerTypes.cargo_item.from(raw)
        const key = cargoKey(item)
        const quantity = BigInt(item.quantity.toString())
        const previous = rows.get(key)
        if (previous) previous.quantity += quantity
        else rows.set(key, {item, quantity})
    }
    for (const {task} of schedule.unappliedTasks({
        lanes: snap.lanes ?? [],
        projected_at: snap.projected_at,
    })) {
        for (const item of taskCargoEffect(task).removed) {
            const row = rows.get(cargoKey(item))
            if (row) {
                const quantity = BigInt(item.quantity.toString())
                row.quantity = row.quantity > quantity ? row.quantity - quantity : 0n
            }
        }
    }
    return [...rows.values()]
        .filter((row) => row.quantity > 0n)
        .map((row) => ServerTypes.cargo_item.from({...row.item, quantity: row.quantity}))
}
