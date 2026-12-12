import {
    CRAFT_CHAIN_BATCH_CAP,
    type CraftChainLimit,
    type CraftChainPlan,
    type CraftChainRefusal,
    type CraftChainRequest,
    type CraftChainWorkshopPlacement,
    getEntityClass,
    getEntityLayout,
    internal_shuttle_duration,
    type JobWindow,
    type ServerTypes,
    type TransferEntity,
} from '@shipload/sdk'
import type {ResolvedCargoInput} from './cargo-resolve'
import {formatDateTimeUTC, formatDuration, formatEnergyAmount, formatItem} from './format'
import {ValidationError} from './validate'

type Socket = {speed: number; drain: number} | null

const num = (v: unknown): number => Number(String(v ?? 0))

// Sockets count every crafter slot of the layout, empty ones included, as the contract's calendar numbers them.
export function workshopSockets(
    itemId: number,
    lanes: readonly ServerTypes.crafter_lane[]
): Socket[] {
    const slots = getEntityLayout(itemId)?.slots ?? []
    const sockets: Socket[] = []
    slots.forEach((slot, i) => {
        if (slot.type !== 'crafter') return
        const lane = lanes.find((l) => num(l.slot_index) === i)
        sockets.push(lane ? {speed: num(lane.speed), drain: num(lane.drain)} : null)
    })
    return sockets
}

function transferEntity(info: ServerTypes.entity_info): TransferEntity {
    return {
        location: {z: num(info.coordinates.z)},
        entityClass: getEntityClass(String(info.type)),
        loaderLanes: info.loader_lanes ?? [],
    }
}

export interface CraftjobChainArgs {
    ship: ServerTypes.entity_info
    workshop: ServerTypes.entity_info
    jobs: readonly JobWindow[]
    recipeId: number
    quantity: number
    inputs: readonly ResolvedCargoInput[]
    energy: number
    start: Date
    now: Date
    rechargeBefore: boolean | null
}

export function craftjobChainRequest(args: CraftjobChainArgs): CraftChainRequest {
    const generator = args.ship.generator
    if (!generator || num(generator.capacity) <= 0) {
        throw new ValidationError('This ship has no Generator to pay for a craft job.')
    }
    const sockets = workshopSockets(num(args.workshop.item_id), args.workshop.crafter_lanes ?? [])
    const first = sockets.find((s) => s !== null)
    if (!first) {
        throw new ValidationError(`Workshop ${args.workshop.id} has no Fabricator installed.`)
    }
    const shipId = BigInt(String(args.ship.id))
    const building = transferEntity(args.workshop)
    const ship = transferEntity(args.ship)
    const placement: CraftChainWorkshopPlacement = {
        sockets,
        jobs: args.jobs,
        start: args.start,
        now: args.now,
        dropoffSeconds: (mass) => internal_shuttle_duration(building, ship, mass),
    }
    return {
        recipeId: args.recipeId,
        quantity: args.quantity,
        booking: {
            kind: 'craftjob',
            shipId,
            workshopId: BigInt(String(args.workshop.id)),
            workshopCrafter: first,
            placement,
        },
        energy: args.energy,
        generator: {capacity: num(generator.capacity), recharge: num(generator.recharge)},
        inputs: args.inputs.map((input) => ({
            itemId: input.itemId,
            stats: input.stackId,
            quantity: input.quantity,
            sourceId: shipId,
            ...(input.entityId !== undefined ? {entityId: input.entityId} : {}),
        })),
        rechargeBefore: args.rechargeBefore,
    }
}

export function craftjobChainRefusal(
    refusal: CraftChainRefusal,
    recipeId: number,
    workshopId: bigint,
    capacity: number
): ValidationError {
    switch (refusal.reason) {
        case 'capacity':
            return new ValidationError(
                `One ${formatItem(recipeId)} costs more energy than the ship's full charge of ${formatEnergyAmount(capacity)}.`
            )
        case 'queue':
            return new ValidationError(
                `Workshop ${workshopId}'s queue has no room for another job.`,
                `see its calendar with \`shiploadcli workshop ${workshopId} show\``
            )
        case 'cap':
            return new ValidationError(
                `One ${formatItem(recipeId)} needs more than ${CRAFT_CHAIN_BATCH_CAP} jobs.`
            )
        default:
            return new ValidationError(refusal.message)
    }
}

// One uncapped job keeps the single booking path, which checks it on chain and honours --shuttled-by.
export function isSingleJob(plan: CraftChainPlan): boolean {
    return plan.batchCount === 1 && !plan.capped
}

function limitWords(limit: CraftChainLimit | undefined): string {
    if (limit?.reason === 'cap') return `one booking holds ${CRAFT_CHAIN_BATCH_CAP} jobs`
    if (limit?.reason === 'queue') return "the Workshop's queue has no room for another job"
    return 'the rest does not fit this booking'
}

function jobWord(n: number): string {
    return n === 1 ? '1 job' : `${n} jobs`
}

function rechargeWord(n: number): string {
    return n === 1 ? '1 recharge' : `${n} recharges`
}

export function craftjobChainCounts(plan: CraftChainPlan): string {
    return `${jobWord(plan.batchCount)} and ${rechargeWord(plan.rechargeCount)}`
}

export function craftjobChainCapNote(plan: CraftChainPlan): string | undefined {
    if (!plan.capped) return undefined
    return `Books ${plan.booked} of ${plan.requested}: ${limitWords(plan.limit)}. Book the other ${plan.requested - plan.booked} in a second booking.`
}

const label = (text: string): string => `  ${`${text}:`.padEnd(14)}`

function finishesAt(plan: CraftChainPlan, now: Date): Date {
    let last: Date | undefined
    for (const b of plan.batches) {
        if (b.window && (!last || b.window.completesAt > last)) last = b.window.completesAt
    }
    return last ?? new Date(now.getTime() + plan.duration * 1000)
}

export function renderCraftjobChain(view: {
    plan: CraftChainPlan
    workshopId: bigint
    recipeId: number
    capacity: number
    now: Date
}): string {
    const {plan, now} = view
    const lines = [
        `Estimate (craft chain): craftjob ${formatItem(view.recipeId)} ×${plan.booked} at Workshop ${view.workshopId}, ${craftjobChainCounts(plan)}`,
    ]
    const cap = craftjobChainCapNote(plan)
    if (cap) lines.push(`  ${cap}`)
    let job = 0
    for (const step of plan.steps) {
        if (step.kind === 'recharge') {
            lines.push(
                `${label('Recharge')}${formatDuration(step.duration)} from ${formatEnergyAmount(step.energyBefore, 'floor')} energy`
            )
            continue
        }
        job += 1
        const b = step.batch
        const at = b.window
            ? `Fabricator ${b.window.socket + 1}, ${formatDateTimeUTC(b.window.startsAt)} → ${formatDateTimeUTC(b.window.completesAt)}`
            : formatDuration(b.duration)
        lines.push(
            `${label(`Job ${job}`)}×${b.quantity}, ${at}, ${formatEnergyAmount(b.energyCost, 'ceil')} energy`
        )
    }
    const done = finishesAt(plan, now)
    const seconds = Math.max(0, Math.round((done.getTime() - now.getTime()) / 1000))
    lines.push(`${label('Done')}${formatDateTimeUTC(done)} (in ${formatDuration(seconds)})`)
    lines.push(
        `${label('Energy after')}${formatEnergyAmount(plan.endingEnergy, 'floor')} of the ship's ${formatEnergyAmount(view.capacity)} capacity`
    )
    return lines.join('\n')
}

export function craftjobChainBooked(plan: CraftChainPlan, recipeId: number): string {
    const lines = [
        `Booked ${formatItem(recipeId)} ×${plan.booked} as ${craftjobChainCounts(plan)}.`,
    ]
    const cap = craftjobChainCapNote(plan)
    if (cap) lines.push(cap)
    return lines.join('\n')
}
