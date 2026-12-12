import {
    CRAFT_PLAN_BATCH_CAP,
    CRAFT_PLAN_STACK_CAP,
    type CraftChainLimit,
    type CraftChainPlan,
    type CraftChainRefusal,
    type CraftChainRequest,
    formatMass,
    getItem,
    type IncomingSource,
} from '@shipload/sdk'
import type {ResolvedCargoInput} from './cargo-resolve'
import {pickCrafterLane} from './estimate'
import {formatDuration, formatEnergyAmount, formatItem} from './format'
import {projectedCargoMass, projectRemainingSnapshotAt} from './projection'
import type {EntitySnapshot} from './snapshot'
import {ValidationError} from './validate'

export const chainLabel = (text: string): string => `  ${`${text}:`.padEnd(14)}`

export function rechargeWord(n: number): string {
    return n === 1 ? '1 recharge' : `${n} recharges`
}

function batchWord(n: number): string {
    return n === 1 ? '1 batch' : `${n} batches`
}

export function isSingleBatch(plan: CraftChainPlan): boolean {
    return plan.batchCount === 1 && !plan.capped
}

export function incomingMass(incoming: readonly IncomingSource[]): number {
    let mass = 0
    for (const src of incoming) {
        for (const item of src.items) {
            mass += getItem(Number(item.item_id.toString())).mass * Number(item.quantity.toString())
        }
    }
    return mass
}

export interface ShipCraftChainArgs {
    entityId: bigint
    crafter: {speed: number; drain: number}
    generator: {capacity: number; recharge: number}
    energy: number
    recipeId: number
    quantity: number
    inputs: readonly ResolvedCargoInput[]
    target?: bigint
    hold?: {capacity: number; mass: number}
    rechargeBefore: boolean | null
}

export function shipCraftChainRequest(args: ShipCraftChainArgs): CraftChainRequest {
    if (args.generator.capacity <= 0) {
        throw new ValidationError('This entity has no Generator to pay for a craft.')
    }
    if (args.crafter.speed <= 0) {
        throw new ValidationError('This entity has no Crafter installed.')
    }
    return {
        recipeId: args.recipeId,
        quantity: args.quantity,
        booking: {
            kind: 'craft',
            crafter: {entityId: args.entityId, ...args.crafter},
            ...(args.target !== undefined ? {target: args.target} : {}),
        },
        energy: args.energy,
        generator: args.generator,
        inputs: args.inputs.map((input) => ({
            itemId: input.itemId,
            stats: input.stackId,
            quantity: input.quantity,
            ...(input.entityId !== undefined ? {entityId: input.entityId} : {}),
        })),
        rechargeBefore: args.rechargeBefore,
        ...(args.hold ? {hold: args.hold} : {}),
    }
}

export interface ShipCraftChainLoad {
    entityId: bigint
    recipeId: number
    quantity: number
    inputs: readonly ResolvedCargoInput[]
    target?: bigint
    incoming: readonly IncomingSource[]
    recharge: boolean
    now: Date
}

export function shipCraftChainFromSnapshot(
    snap: EntitySnapshot,
    load: ShipCraftChainLoad
): CraftChainRequest {
    const lane = pickCrafterLane(snap)
    const capacity = Number(snap.capacity ?? 0n)
    return shipCraftChainRequest({
        entityId: load.entityId,
        crafter: {
            speed: Number(lane?.speed?.toString() ?? 0),
            drain: Number(lane?.drain?.toString() ?? 0),
        },
        generator: {
            capacity: Number(snap.generator?.capacity ?? 0n),
            recharge: Number(snap.generator?.recharge ?? 0n),
        },
        energy: Number(projectRemainingSnapshotAt(snap, load.now).energy.toString()),
        recipeId: load.recipeId,
        quantity: load.quantity,
        inputs: load.inputs,
        target: load.target,
        hold:
            capacity > 0
                ? {
                      capacity,
                      mass:
                          Number(projectedCargoMass(snap, load.now)) + incomingMass(load.incoming),
                  }
                : undefined,
        rechargeBefore: load.recharge ? true : null,
    })
}

export function craftChainRefusal(
    refusal: CraftChainRefusal,
    recipeId: number,
    capacity: number
): ValidationError {
    switch (refusal.reason) {
        case 'capacity':
            return new ValidationError(
                `One ${formatItem(recipeId)} costs more energy than a full charge of ${formatEnergyAmount(capacity)}.`
            )
        case 'hold':
            return new ValidationError(
                refusal.room === undefined
                    ? `One ${formatItem(recipeId)} does not fit in the hold.`
                    : `The hold needs ${formatMass(refusal.room)} free for this craft.`,
                'send the output to a co-located entity with --target, or book a smaller quantity'
            )
        default:
            return new ValidationError(refusal.message)
    }
}

function limitWords(limit: CraftChainLimit | undefined, requested: number): string {
    if (limit?.reason === 'cap') {
        return limit.bound === 'stacks'
            ? `one booking holds ${CRAFT_PLAN_STACK_CAP} input stacks`
            : `one booking holds ${CRAFT_PLAN_BATCH_CAP} batches`
    }
    if (limit?.reason === 'hold') {
        return limit.room === undefined
            ? 'the hold has no room for more'
            : `the hold has no room for more, and all ${requested} need ${formatMass(limit.room)} free`
    }
    return 'the rest does not fit this booking'
}

export function craftChainCounts(plan: CraftChainPlan): string {
    return `${batchWord(plan.batchCount)} and ${rechargeWord(plan.rechargeCount)}`
}

export function craftChainCapNote(plan: CraftChainPlan): string | undefined {
    if (!plan.capped) return undefined
    const rest = plan.requested - plan.booked
    const next =
        plan.limit?.reason === 'hold'
            ? 'Send the output elsewhere with --target to book more.'
            : `Book the other ${rest} in a second booking.`
    return `Books ${plan.booked} of ${plan.requested}: ${limitWords(plan.limit, plan.requested)}. ${next}`
}

export function renderCraftChain(view: {
    plan: CraftChainPlan
    recipeId: number
    capacity: number
}): string {
    const {plan} = view
    const lines = [
        `Estimate (craft chain): craft ${formatItem(view.recipeId)} ×${plan.booked}, ${craftChainCounts(plan)}`,
    ]
    const cap = craftChainCapNote(plan)
    if (cap) lines.push(`  ${cap}`)
    let batch = 0
    for (const step of plan.steps) {
        if (step.kind === 'recharge') {
            lines.push(
                `${chainLabel('Recharge')}${formatDuration(step.duration)} from ${formatEnergyAmount(step.energyBefore, 'floor')} energy`
            )
            continue
        }
        batch += 1
        const b = step.batch
        lines.push(
            `${chainLabel(`Batch ${batch}`)}×${b.quantity}, ${formatDuration(b.duration)}, ${formatEnergyAmount(b.energyCost, 'ceil')} energy`
        )
    }
    lines.push(`${chainLabel('Duration')}${formatDuration(plan.duration)}`)
    lines.push(
        `${chainLabel('Energy after')}${formatEnergyAmount(plan.endingEnergy, 'floor')} of ${formatEnergyAmount(view.capacity)} capacity`
    )
    return lines.join('\n')
}

export function craftChainBooked(plan: CraftChainPlan, recipeId: number): string {
    const lines = [`Booked ${formatItem(recipeId)} ×${plan.booked} as ${craftChainCounts(plan)}.`]
    const cap = craftChainCapNote(plan)
    if (cap) lines.push(cap)
    return lines.join('\n')
}
