import type {Action, UInt64Type} from '@wharfkit/antelope'
import {ServerContract} from '../contracts'
import {getItem} from '../data/catalog'
import {getRecipe, type Recipe} from '../data/recipes-runtime'
import {computeCraftedOutputStats, type RecipeSlotInput} from '../derivation/crafting'
import {CIVIC_BUNDLE_ENTRY_CAP} from '../influence/constants'
import {calc_rechargetime} from '../travel/travel'
import {type JobWindow, type PlacedJob, WorkshopCalendar} from '../scheduling/jobs'
import {calc_craft_duration, calc_craft_energy, calcClusterIntake} from './crafting'

export const CRAFT_CHAIN_BATCH_CAP = 8
export const CRAFT_PLAN_BATCH_CAP = 64
export const CRAFT_PLAN_STACK_CAP = 256

export interface CraftChainStack {
    itemId: number
    stats: bigint
    quantity: number
    sourceId?: bigint
    entityId?: bigint
    crafted?: boolean
    /** The index of the booking's batch that crafts this stack. */
    batch?: number
    arriving?: boolean
}

export interface CraftChainCrafter {
    entityId: bigint
    speed: number
    drain: number
}

export interface CraftChainWorkshopPlacement {
    /** Each socket's crafter, null where no fabricator is installed. */
    sockets: ({speed: number; drain: number} | null)[]
    jobs: readonly JobWindow[]
    /** When the booking ship's queue frees for this booking's first task. */
    start: Date
    now: Date
    /** The Workshop's own drop-off for one job's inputs. */
    dropoffSeconds(inputMass: number): number
}

export type CraftChainBooking =
    | {kind: 'craft'; crafter: CraftChainCrafter; target?: bigint; slot?: number}
    | {kind: 'clustercraft'; crafter: CraftChainCrafter; target?: bigint; slot?: number}
    | {
          kind: 'craftjob'
          shipId: bigint
          workshopId: bigint
          workshopCrafter: {speed: number; drain: number}
          shipCrafter?: CraftChainCrafter
          shuttledBy?: bigint
          placement?: CraftChainWorkshopPlacement
      }

export interface CraftChainActionBuilder {
    recharge(entityId: UInt64Type): Action
    craft(
        entityId: UInt64Type,
        recipeId: number,
        quantity: number,
        inputs: ServerContract.ActionParams.Type.cargo_item[],
        target?: UInt64Type,
        slot?: number
    ): Action
    clustercraft(
        entityId: UInt64Type,
        recipeId: number,
        quantity: number,
        sources: ServerContract.ActionParams.Type.cluster_source[],
        target?: UInt64Type,
        slot?: number
    ): Action
    craftjob(
        shipId: UInt64Type,
        workshopId: UInt64Type,
        recipeId: number,
        quantity: number,
        sources: ServerContract.ActionParams.Type.cluster_source[],
        shuttledBy?: UInt64Type
    ): Action
    craftplan(entityId: UInt64Type, batches: ServerContract.ActionParams.Type.craft_batch[]): Action
}

export interface CraftChainComponentPicks {
    recipeId: number
    path: number[]
    stacks: CraftChainStack[]
}

export interface CraftChainRequest {
    recipeId: number
    quantity: number
    booking: CraftChainBooking
    energy: number
    generator: {capacity: number; recharge: number}
    inputs: CraftChainStack[]
    stock?: CraftChainStack[]
    componentPicks?: CraftChainComponentPicks[]
    rechargeBefore?: boolean | null
    rechargeAfter?: boolean
    hold?: {capacity: number; mass: number}
    batchCap?: number
    stackCap?: number
}

export type CraftChainAction = 'craftplan' | 'craft' | 'clustercraft' | 'craftjob'

export interface CraftChainJobWindow {
    socket: number
    arrivesAt: Date
    startsAt: Date
    completesAt: Date
    bumped?: number
}

export interface CraftChainBatch {
    recipeId: number
    quantity: number
    level: number
    path: number[]
    action: CraftChainAction
    entityId: bigint
    inputs: CraftChainStack[]
    inputMass: number
    energyBefore: number
    energyCost: number
    duration: number
    outputStats?: bigint
    window?: CraftChainJobWindow
}

export type CraftChainStep =
    | {kind: 'craft'; batch: CraftChainBatch}
    | {kind: 'recharge'; entityId: bigint; energyBefore: number; duration: number}

export type CraftChainCapBound = 'batches' | 'stacks'

export type CraftChainLimit =
    | {reason: 'cap'; bound: CraftChainCapBound; cap: number}
    | {reason: 'queue'}
    | {reason: 'hold'; recipeId: number; level: number; arriving: boolean; room?: number}

export interface CraftChainPlan {
    ok: true
    requested: number
    booked: number
    capped: boolean
    limit?: CraftChainLimit
    steps: CraftChainStep[]
    batches: CraftChainBatch[]
    actions: Action[]
    batchCount: number
    rechargeCount: number
    duration: number
    endingEnergy: number
    rechargeBefore: boolean
    rechargeBeforeRequired: boolean
    rechargeAfter: boolean
}

export type CraftChainRefusalReason =
    | 'recipe'
    | 'quantity'
    | 'inputs'
    | 'capacity'
    | 'cap'
    | 'queue'
    | 'hold'
    | 'tree'
    | 'picks'

/** What one unit's whole tree needs when it passes one booking, and the largest component that books alone. */
export interface CraftChainTree {
    batches: number
    stacks: number
    batchCap: number
    stackCap: number
    craftFirst?: {itemId: number; quantity: number}
}

export interface CraftChainRefusal {
    ok: false
    reason: CraftChainRefusalReason
    message: string
    missing?: {itemId: number; quantity: number}[]
    recipeId?: number
    level?: number
    path?: number[]
    arriving?: boolean
    room?: number
    bound?: CraftChainCapBound
    cap?: number
    tree?: CraftChainTree
}

export type CraftChainResult = CraftChainPlan | CraftChainRefusal

interface NodeBooking {
    action: CraftChainAction
    entityId: bigint
    speed: number
    drain: number
    outputToHold: boolean
    cluster: boolean
}

interface SlotQueue {
    perUnit: number
    stacks: CraftChainStack[]
}

interface Take {
    stacks: CraftChainStack[][]
    entries: number
    mass: number
}

interface RefusalDetail {
    missing?: {itemId: number; quantity: number}[]
    recipeId?: number
    level?: number
    path?: number[]
    arriving?: boolean
    bound?: CraftChainCapBound
    cap?: number
}

class Refusal extends Error {
    constructor(
        readonly reason: CraftChainRefusalReason,
        message: string,
        readonly detail: RefusalDetail = {}
    ) {
        super(message)
    }
}

interface Ctx {
    req: CraftChainRequest
    payer: bigint
    holdEntity: bigint
    componentBooking?: NodeBooking
    cap: number
    stackCap: number
    stacks: number
    capacity: number
    energy: number
    holdMass: number
    arrived: number
    holdNets: number[]
    pool: CraftChainStack[]
    componentPicks: Map<string, CraftChainStack[]>
    calendar?: WorkshopCalendar
    steps: CraftChainStep[]
    batches: CraftChainBatch[]
}

function itemMass(itemId: number): number {
    return getItem(itemId).mass
}

function slotAccepts(recipe: Recipe, slotIndex: number, itemId: number): boolean {
    const slotItem = recipe.inputs[slotIndex].itemId
    const donors = recipe.sourceSubclasses ?? []
    if (donors.includes(slotItem)) return donors.includes(itemId)
    return itemId === slotItem
}

function drawFrom(
    from: CraftChainStack[],
    accepts: (itemId: number) => boolean,
    need: number,
    into: CraftChainStack[]
): number {
    let got = 0
    for (const stack of from) {
        if (got >= need) break
        if (stack.quantity <= 0 || !accepts(stack.itemId)) continue
        const n = Math.min(stack.quantity, need - got)
        into.push({...stack, quantity: n})
        stack.quantity -= n
        got += n
    }
    return got
}

function take(queues: SlotQueue[], units: number): Take {
    const stacks: CraftChainStack[][] = []
    let entries = 0
    let mass = 0
    for (const q of queues) {
        let need = q.perUnit * units
        const slot: CraftChainStack[] = []
        for (const s of q.stacks) {
            if (need <= 0) break
            if (s.quantity <= 0) continue
            const n = Math.min(s.quantity, need)
            slot.push({...s, quantity: n})
            need -= n
            entries += 1
            mass += itemMass(s.itemId) * n
        }
        stacks.push(slot)
    }
    return {stacks, entries, mass}
}

function commit(queues: SlotQueue[], t: Take): void {
    queues.forEach((q, i) => {
        let k = 0
        for (const taken of t.stacks[i]) {
            while (q.stacks[k].quantity <= 0) k++
            q.stacks[k].quantity -= taken.quantity
        }
    })
}

function cloneQueues(queues: SlotQueue[]): SlotQueue[] {
    return queues.map((q) => ({perUnit: q.perUnit, stacks: q.stacks.map((s) => ({...s}))}))
}

function maxUnits(queues: SlotQueue[], drain: number, energy: number, limit: number): number {
    const fits = (k: number) => {
        const t = take(queues, k)
        return (
            t.entries <= CIVIC_BUNDLE_ENTRY_CAP &&
            Number(calc_craft_energy(drain, t.mass)) <= energy
        )
    }
    let lo = 0
    let hi = limit
    while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2)
        if (fits(mid)) lo = mid
        else hi = mid - 1
    }
    return lo
}

function fullChargeBatches(
    queues: SlotQueue[],
    drain: number,
    capacity: number,
    units: number
): number {
    const work = cloneQueues(queues)
    let remaining = units
    let count = 0
    while (remaining > 0) {
        const k = maxUnits(work, drain, capacity, remaining)
        if (k === 0) return Number.POSITIVE_INFINITY
        commit(work, take(work, k))
        remaining -= k
        count += 1
    }
    return count
}

function recharge(ctx: Ctx): void {
    const duration = Number(calc_rechargetime(ctx.capacity, ctx.energy, ctx.req.generator.recharge))
    ctx.steps.push({kind: 'recharge', entityId: ctx.payer, energyBefore: ctx.energy, duration})
    ctx.energy = ctx.capacity
}

function slotInputsFor(recipe: Recipe, stacks: CraftChainStack[][]): RecipeSlotInput[] {
    return recipe.inputs.map((input, i) => {
        const item = getItem(input.itemId)
        return {
            itemId: input.itemId,
            category: item.type === 'resource' ? item.category : undefined,
            stacks: stacks[i].map((s) => ({quantity: s.quantity, stats: s.stats})),
        }
    })
}

function predictStats(recipe: Recipe, stacks: CraftChainStack[][]): bigint | undefined {
    try {
        return BigInt(
            computeCraftedOutputStats(recipe.outputItemId, slotInputsFor(recipe, stacks)).toString()
        )
    } catch {
        return undefined
    }
}

function isOwn(s: CraftChainStack, entityId: bigint): boolean {
    return s.sourceId === undefined || s.sourceId === entityId
}

function isEscrowed(booking: NodeBooking, s: CraftChainStack): boolean {
    return booking.cluster && !s.arriving && !isOwn(s, booking.entityId)
}

function batchAction(booking: NodeBooking, t: Take): CraftChainAction {
    if (booking.action !== 'clustercraft') return booking.action
    return t.stacks.flat().every((s) => isOwn(s, booking.entityId)) ? 'craft' : 'clustercraft'
}

function nodeDuration(booking: NodeBooking, action: CraftChainAction, t: Take): number {
    const base = Number(calc_craft_duration(booking.speed, t.mass))
    if (action !== 'clustercraft' && action !== 'craftplan') return base
    let sourced = 0
    for (const slot of t.stacks)
        for (const s of slot) if (isEscrowed(booking, s)) sourced += itemMass(s.itemId) * s.quantity
    return base + calcClusterIntake(sourced)
}

function ownInputMass(ctx: Ctx, t: Take): number {
    let mass = 0
    for (const slot of t.stacks)
        for (const s of slot)
            if (s.arriving || s.sourceId === undefined || s.sourceId === ctx.holdEntity)
                mass += itemMass(s.itemId) * s.quantity
    return mass
}

function arrivingMass(t: Take): number {
    let mass = 0
    for (const slot of t.stacks)
        for (const s of slot) if (s.arriving) mass += itemMass(s.itemId) * s.quantity
    return mass
}

function holdRefusal(recipeId: number, level: number, arriving = false): Refusal {
    return new Refusal(
        'hold',
        arriving
            ? `the crafter's hold cannot take the inputs moved aboard for recipe ${recipeId}`
            : `the crafter's hold cannot take the output of recipe ${recipeId}`,
        {recipeId, level, arriving}
    )
}

// Arriving inputs land before the first batch, so the hold must hold all of them on top of every later rise.
function checkHold(ctx: Ctx): void {
    const hold = ctx.req.hold
    if (!hold || ctx.arrived <= 0) return
    let mass = hold.mass + ctx.arrived
    const first = ctx.batches[0]
    if (first && mass > hold.capacity) throw holdRefusal(first.recipeId, first.level, true)
    ctx.batches.forEach((batch, i) => {
        mass += ctx.holdNets[i]
        if (ctx.holdNets[i] > 0 && mass > hold.capacity)
            throw holdRefusal(batch.recipeId, batch.level)
    })
}

function holdRise(ctx: Ctx): number {
    let mass = 0
    let peak = 0
    for (const net of ctx.holdNets) {
        mass += net
        peak = Math.max(peak, mass)
    }
    return ctx.arrived + peak
}

interface PlacedBatch {
    units: number
    t: Take
    socket: {speed: number; drain: number}
    placed: PlacedJob
}

function placementOf(ctx: Ctx): CraftChainWorkshopPlacement | undefined {
    const booking = ctx.req.booking
    return booking.kind === 'craftjob' ? booking.placement : undefined
}

// The booking ship's clock: a drop-off ends at its job's arrival, every other step runs back to back.
function shipCursor(ctx: Ctx, start: Date): number {
    let at = start.getTime()
    for (const step of ctx.steps) {
        if (step.kind === 'recharge') at += step.duration * 1000
        else if (step.batch.window) at = step.batch.window.arrivesAt.getTime()
        else at += step.batch.duration * 1000
    }
    return at
}

function socketMinutes(p: CraftChainWorkshopPlacement, mass: number): number[] {
    return p.sockets.map((s) => (s ? Number(calc_craft_duration(s.speed, mass)) / 60 : 0))
}

// The contract charges the placed socket's drain, so a job sized for one socket may land on another; settle on a size whose socket it fits.
function sizeJob(
    ctx: Ctx,
    p: CraftChainWorkshopPlacement,
    calendar: WorkshopCalendar,
    queues: SlotQueue[],
    remaining: number,
    guess: number
): PlacedBatch | null {
    let drain = guess
    let fitted: PlacedBatch | null = null
    const tried = new Set<number>()
    while (!tried.has(drain)) {
        tried.add(drain)
        const units = maxUnits(queues, drain, ctx.energy, remaining)
        if (units === 0) break
        const t = take(queues, units)
        const arrival = new Date(shipCursor(ctx, p.start) + p.dropoffSeconds(t.mass) * 1000)
        const placed = calendar.peek(socketMinutes(p, t.mass), arrival)
        if (!placed) throw new Refusal('queue', `the Workshop's queue has no room for another job`)
        const socket = p.sockets[placed.slot]
        if (!socket) break
        if (socket.drain <= drain) fitted = {units, t, socket, placed}
        if (socket.drain === drain) break
        drain = socket.drain
    }
    return fitted
}

function picksKey(recipeId: number, path: readonly number[]): string {
    return `${recipeId}:${path.join('.')}`
}

function planNode(
    ctx: Ctx,
    recipeId: number,
    quantity: number,
    picks: CraftChainStack[],
    path: number[],
    booking: NodeBooking,
    ancestors: readonly number[] = []
): CraftChainStack[] {
    const level = path.length
    const recipe = getRecipe(recipeId)
    if (!recipe) throw new Refusal('recipe', `no recipe for item ${recipeId}`)
    const lineage = [...ancestors, recipeId]

    const missing: {itemId: number; quantity: number}[] = []
    const queues: SlotQueue[] = recipe.inputs.map((input, i) => {
        const accepts = (itemId: number) => slotAccepts(recipe, i, itemId)
        const need = input.quantity * quantity
        const stacks: CraftChainStack[] = []
        const donorSlot = (recipe.sourceSubclasses ?? []).includes(input.itemId)
        const component = ctx.componentBooking
        const craftable =
            !donorSlot &&
            !!component &&
            !lineage.includes(input.itemId) &&
            !!getRecipe(input.itemId)
        const exact = level > 0 && !craftable && picks.some((s) => accepts(s.itemId))
        let got = drawFrom(picks, accepts, need, stacks)
        if (exact && got < need) {
            const slotPath = [...path, i]
            throw new Refusal(
                'picks',
                `the picks for recipe ${recipeId} at slot ${slotPath.join('.')} are ${need - got} short`,
                {
                    recipeId,
                    level,
                    path: slotPath,
                    missing: [{itemId: input.itemId, quantity: need - got}],
                }
            )
        }
        if (!exact) got += drawFrom(ctx.pool, accepts, need - got, stacks)
        const short = need - got
        if (short > 0) {
            if (craftable && component) {
                const childPath = [...path, i]
                const childPicks = ctx.componentPicks.get(picksKey(input.itemId, childPath)) ?? []
                stacks.push(
                    ...planNode(ctx, input.itemId, short, childPicks, childPath, component, lineage)
                )
            } else {
                missing.push({itemId: input.itemId, quantity: short})
            }
        }
        return {perUnit: input.quantity, stacks}
    })
    if (missing.length > 0) {
        throw new Refusal('inputs', `recipe ${recipeId} is short of inputs`, {missing})
    }

    const produced: CraftChainStack[] = []
    let remaining = quantity
    while (remaining > 0) {
        const full = maxUnits(queues, booking.drain, ctx.capacity, remaining)
        if (full === 0) {
            throw new Refusal(
                'capacity',
                `one unit of recipe ${recipeId} costs more energy than a full charge or exceeds ${CIVIC_BUNDLE_ENTRY_CAP} input stacks`,
                {recipeId, level}
            )
        }
        const now = maxUnits(queues, booking.drain, ctx.energy, remaining)
        let useNow = now === remaining
        if (!useNow && now > 0) {
            const after = cloneQueues(queues)
            commit(after, take(after, now))
            useNow =
                1 + fullChargeBatches(after, booking.drain, ctx.capacity, remaining - now) <=
                fullChargeBatches(queues, booking.drain, ctx.capacity, remaining)
        }
        if (!useNow) recharge(ctx)
        let units = useNow ? now : maxUnits(queues, booking.drain, ctx.energy, remaining)

        const p = level === 0 && booking.action === 'craftjob' ? placementOf(ctx) : undefined
        let job: PlacedBatch | null = null
        if (p && ctx.calendar) {
            job = sizeJob(ctx, p, ctx.calendar, queues, remaining, booking.drain)
            if (!job && ctx.energy < ctx.capacity) {
                recharge(ctx)
                job = sizeJob(ctx, p, ctx.calendar, queues, remaining, booking.drain)
            }
            if (!job) {
                throw new Refusal(
                    'capacity',
                    `one unit of recipe ${recipeId} costs more energy than a full charge on the socket it lands on`,
                    {recipeId, level}
                )
            }
            units = job.units
        }

        const t = job ? job.t : take(queues, units)
        const action = batchAction(booking, t)

        if (ctx.batches.length >= ctx.cap) {
            throw new Refusal('cap', `the booking needs more than ${ctx.cap} batches`, {
                bound: 'batches',
                cap: ctx.cap,
            })
        }
        if (ctx.stacks + t.entries > ctx.stackCap) {
            throw new Refusal('cap', `the booking needs more than ${ctx.stackCap} input stacks`, {
                bound: 'stacks',
                cap: ctx.stackCap,
            })
        }
        ctx.stacks += t.entries
        const energyCost = Number(calc_craft_energy(job ? job.socket.drain : booking.drain, t.mass))
        const outputMass = booking.outputToHold ? recipe.outputMass * units : 0
        const net = outputMass - ownInputMass(ctx, t)
        ctx.arrived += arrivingMass(t)
        if (ctx.req.hold && net > 0 && ctx.holdMass + ctx.arrived + net > ctx.req.hold.capacity) {
            throw holdRefusal(recipeId, level)
        }
        ctx.holdMass += net
        ctx.holdNets.push(net)
        commit(queues, t)
        if (job) ctx.calendar?.commit(job.placed)

        const outputStats = predictStats(recipe, t.stacks)
        const batch: CraftChainBatch = {
            recipeId,
            quantity: units,
            level,
            path: [...path],
            action,
            entityId: booking.entityId,
            inputs: t.stacks.flat(),
            inputMass: t.mass,
            energyBefore: ctx.energy,
            energyCost,
            duration: job
                ? Number(calc_craft_duration(job.socket.speed, t.mass))
                : nodeDuration(booking, action, t),
            outputStats,
        }
        if (job) {
            const {slot, arrivesAt, startsAt, completesAt, bumped} = job.placed
            batch.window = {
                socket: slot,
                arrivesAt,
                startsAt,
                completesAt,
                ...(bumped !== undefined ? {bumped} : {}),
            }
        }
        ctx.batches.push(batch)
        ctx.steps.push({kind: 'craft', batch})
        ctx.energy -= energyCost
        remaining -= units

        if (level > 0) {
            if (outputStats === undefined) {
                throw new Refusal('recipe', `cannot predict the stats of crafted item ${recipeId}`)
            }
            produced.push({
                itemId: recipeId,
                stats: outputStats,
                quantity: units,
                sourceId: booking.entityId,
                crafted: true,
                ...(action === 'craftplan' ? {batch: ctx.batches.length - 1} : {}),
            })
        }
    }
    return produced
}

// craftplan has no target or crafter slot, so an output sent elsewhere books its last step as its own action.
function mainBooking(booking: CraftChainBooking): NodeBooking {
    if (booking.kind === 'craftjob') {
        return {
            action: 'craftjob',
            entityId: booking.shipId,
            speed: booking.workshopCrafter.speed,
            drain: booking.workshopCrafter.drain,
            outputToHold: false,
            cluster: false,
        }
    }
    const outputToHold = booking.target === undefined || booking.target === booking.crafter.entityId
    return {
        action: outputToHold && booking.slot === undefined ? 'craftplan' : booking.kind,
        entityId: booking.crafter.entityId,
        speed: booking.crafter.speed,
        drain: booking.crafter.drain,
        outputToHold,
        cluster: booking.kind === 'clustercraft',
    }
}

function componentBooking(booking: CraftChainBooking): NodeBooking | undefined {
    if (booking.kind === 'craftjob') {
        const ship = booking.shipCrafter
        if (!ship) return undefined
        return {
            action: 'craft',
            entityId: ship.entityId,
            speed: ship.speed,
            drain: ship.drain,
            outputToHold: true,
            cluster: false,
        }
    }
    return {
        ...mainBooking({...booking, target: undefined, slot: undefined}),
        outputToHold: true,
    }
}

function payerOf(booking: CraftChainBooking): bigint {
    return booking.kind === 'craftjob' ? booking.shipId : booking.crafter.entityId
}

function cloneStacks(stacks: readonly CraftChainStack[] | undefined): CraftChainStack[] {
    return (stacks ?? []).map((s) => ({...s}))
}

interface Run {
    steps: CraftChainStep[]
    batches: CraftChainBatch[]
    energy: number
    holdRise: number
}

function usesCraftplan(booking: CraftChainBooking): boolean {
    return mainBooking(booking).action === 'craftplan'
}

function capsOf(req: CraftChainRequest): {batchCap: number; stackCap: number} {
    const planned = usesCraftplan(req.booking)
    return {
        batchCap: req.batchCap ?? (planned ? CRAFT_PLAN_BATCH_CAP : CRAFT_CHAIN_BATCH_CAP),
        stackCap: req.stackCap ?? (planned ? CRAFT_PLAN_STACK_CAP : Number.MAX_SAFE_INTEGER),
    }
}

function run(req: CraftChainRequest, quantity: number, rechargeFirst: boolean): Run {
    const payer = payerOf(req.booking)
    const placement = req.booking.kind === 'craftjob' ? req.booking.placement : undefined
    const {batchCap, stackCap} = capsOf(req)
    const ctx: Ctx = {
        req,
        payer,
        holdEntity: payer,
        componentBooking: componentBooking(req.booking),
        cap: batchCap,
        stackCap,
        stacks: 0,
        capacity: req.generator.capacity,
        energy: Math.min(req.energy, req.generator.capacity),
        holdMass: req.hold?.mass ?? 0,
        arrived: 0,
        holdNets: [],
        pool: cloneStacks(req.stock),
        componentPicks: new Map(
            (req.componentPicks ?? []).map((p) => [
                picksKey(p.recipeId, p.path),
                cloneStacks(p.stacks),
            ])
        ),
        calendar: placement
            ? new WorkshopCalendar(
                  placement.jobs,
                  placement.sockets.map((s) => ({open: s !== null})),
                  placement.now
              )
            : undefined,
        steps: [],
        batches: [],
    }
    if (rechargeFirst) recharge(ctx)
    planNode(ctx, req.recipeId, quantity, cloneStacks(req.inputs), [], mainBooking(req.booking))
    if (req.rechargeAfter) recharge(ctx)
    checkHold(ctx)
    return {
        steps: ctx.steps,
        batches: ctx.batches,
        energy: ctx.energy,
        holdRise: holdRise(ctx),
    }
}

function refusalOf(err: unknown): CraftChainRefusal {
    if (err instanceof Refusal) {
        const refusal: CraftChainRefusal = {ok: false, reason: err.reason, message: err.message}
        const {missing, recipeId, level, path, arriving, bound, cap} = err.detail
        if (missing) refusal.missing = missing
        if (recipeId !== undefined) refusal.recipeId = recipeId
        if (level !== undefined) refusal.level = level
        if (path) refusal.path = path
        if (err.reason === 'hold') refusal.arriving = arriving ?? false
        if (bound) refusal.bound = bound
        if (cap !== undefined) refusal.cap = cap
        return refusal
    }
    throw err
}

function cargoItem(stack: CraftChainStack): ServerContract.ActionParams.Type.cargo_item {
    return ServerContract.Types.cargo_item.from({
        item_id: stack.itemId,
        stats: stack.stats,
        quantity: stack.quantity,
        modules: [],
        entity_id: stack.entityId,
    })
}

function clusterSources(
    stacks: CraftChainStack[],
    defaultSource: bigint
): ServerContract.ActionParams.Type.cluster_source[] {
    const bySource = new Map<bigint, CraftChainStack[]>()
    for (const s of stacks) {
        const id = s.sourceId ?? defaultSource
        const list = bySource.get(id) ?? []
        list.push(s)
        bySource.set(id, list)
    }
    return [...bySource].map(([sourceId, items]) =>
        ServerContract.Types.cluster_source.from({
            source_id: sourceId,
            items: items.map(cargoItem),
        })
    )
}

function planBatch(
    b: CraftChainBatch,
    recharge: boolean,
    cluster: boolean
): ServerContract.ActionParams.Type.craft_batch {
    const inputs: ServerContract.ActionParams.Type.cargo_item[] = []
    const sourced: CraftChainStack[] = []
    const draws: ServerContract.ActionParams.Type.craft_draw[] = []
    for (const s of b.inputs) {
        if (s.crafted && s.batch !== undefined) draws.push({batch: s.batch, quantity: s.quantity})
        else if (cluster && !s.arriving && !isOwn(s, b.entityId)) sourced.push(s)
        else inputs.push(cargoItem(s))
    }
    return ServerContract.Types.craft_batch.from({
        recipe_id: b.recipeId,
        quantity: b.quantity,
        inputs,
        sources: clusterSources(sourced, b.entityId),
        draws,
        recharge,
    })
}

// craftplan carries a recharge as its batch's flag, which the contract accepts only when energy is short of the batch.
function rechargeFeeds(
    step: CraftChainStep | undefined,
    next: CraftChainStep | undefined
): boolean {
    return (
        step?.kind === 'recharge' &&
        next?.kind === 'craft' &&
        next.batch.action === 'craftplan' &&
        step.energyBefore < next.batch.energyCost
    )
}

function buildActions(
    req: CraftChainRequest,
    steps: CraftChainStep[],
    builder: CraftChainActionBuilder
): Action[] {
    const booking = req.booking
    const cluster = booking.kind === 'clustercraft'
    let lastPlanned = -1
    steps.forEach((s, i) => {
        if (s.kind === 'craft' && s.batch.action === 'craftplan') lastPlanned = i
    })
    const planned: ServerContract.ActionParams.Type.craft_batch[] = []
    const actions: Action[] = []
    steps.forEach((step, i) => {
        if (step.kind === 'recharge') {
            if (rechargeFeeds(step, steps[i + 1])) return
            if (planned.length > 0 && i < lastPlanned) {
                throw new Error(
                    'a craftplan batch cannot follow a recharge its energy does not need'
                )
            }
            actions.push(builder.recharge(step.entityId))
            return
        }
        const b = step.batch
        if (b.action === 'craftplan') {
            planned.push(planBatch(b, rechargeFeeds(steps[i - 1], step), cluster))
            if (i === lastPlanned) actions.push(builder.craftplan(b.entityId, planned))
            return
        }
        actions.push(bookingAction(booking, b, builder))
    })
    return actions
}

function bookingAction(
    booking: CraftChainBooking,
    b: CraftChainBatch,
    builder: CraftChainActionBuilder
): Action {
    if (b.action === 'craftjob' && booking.kind === 'craftjob') {
        return builder.craftjob(
            booking.shipId,
            booking.workshopId,
            b.recipeId,
            b.quantity,
            clusterSources(b.inputs, booking.shipId),
            booking.shuttledBy
        )
    }
    const target = b.level === 0 && booking.kind !== 'craftjob' ? booking.target : undefined
    const slot = booking.kind !== 'craftjob' ? booking.slot : undefined
    if (b.action === 'clustercraft') {
        return builder.clustercraft(
            b.entityId,
            b.recipeId,
            b.quantity,
            clusterSources(b.inputs, b.entityId),
            target,
            slot
        )
    }
    return builder.craft(b.entityId, b.recipeId, b.quantity, b.inputs.map(cargoItem), target, slot)
}

function attempt(
    req: CraftChainRequest,
    quantity: number,
    rechargeFirst: boolean
): Run | CraftChainRefusal {
    try {
        return run(req, quantity, rechargeFirst)
    } catch (err) {
        return refusalOf(err)
    }
}

function largestBookable(
    req: CraftChainRequest,
    rechargeFirst: boolean
): {quantity: number; run: Run} | CraftChainRefusal {
    const first = attempt(req, req.quantity, rechargeFirst)
    if (!('ok' in first)) return {quantity: req.quantity, run: first}
    if (first.reason !== 'cap' && first.reason !== 'queue' && first.reason !== 'hold') return first
    let lo = 0
    let best: Run | undefined
    let hi = req.quantity - 1
    while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2)
        const r = attempt(req, mid, rechargeFirst)
        if ('ok' in r) hi = mid - 1
        else {
            lo = mid
            best = r
        }
    }
    if (lo === 0 || !best) return first
    return {quantity: lo, run: best}
}

function unbounded(req: CraftChainRequest): CraftChainRequest {
    return {
        ...req,
        hold: undefined,
        batchCap: Number.MAX_SAFE_INTEGER,
        stackCap: Number.MAX_SAFE_INTEGER,
    }
}

// The room a hold needs for the whole ask, with the hold and the booking limits lifted.
function holdRoom(req: CraftChainRequest, rechargeFirst: boolean): number | undefined {
    const free = attempt(unbounded(req), req.quantity, rechargeFirst)
    return 'ok' in free ? undefined : free.holdRise
}

function stackCount(batches: readonly CraftChainBatch[]): number {
    return batches.reduce((sum, b) => sum + b.inputs.length, 0)
}

function startsWith(path: readonly number[], prefix: readonly number[]): boolean {
    return prefix.every((slot, i) => path[i] === slot)
}

// The component whose own subtree books alone and removes the most batches from the tree.
function craftFirst(
    batches: readonly CraftChainBatch[],
    batchCap: number,
    stackCap: number
): {itemId: number; quantity: number} | undefined {
    let best: {itemId: number; quantity: number; size: number; level: number} | undefined
    const seen = new Set<string>()
    for (const node of batches) {
        const key = node.path.join('.')
        if (node.level === 0 || seen.has(key)) continue
        seen.add(key)
        const subtree = batches.filter((b) => startsWith(b.path, node.path))
        if (subtree.length > batchCap || stackCount(subtree) > stackCap) continue
        const quantity = batches
            .filter((b) => b.path.join('.') === key)
            .reduce((sum, b) => sum + b.quantity, 0)
        const better =
            !best ||
            subtree.length > best.size ||
            (subtree.length === best.size && node.level < best.level)
        if (better) {
            best = {itemId: node.recipeId, quantity, size: subtree.length, level: node.level}
        }
    }
    return best && {itemId: best.itemId, quantity: best.quantity}
}

function treeRefusal(req: CraftChainRequest, rechargeFirst: boolean): CraftChainRefusal | null {
    if (req.booking.kind === 'craftjob') return null
    const one = attempt(unbounded(req), 1, rechargeFirst)
    if (!('steps' in one)) return null
    const {batchCap, stackCap} = capsOf(req)
    const batches = one.batches.length
    const stacks = stackCount(one.batches)
    if (batches <= batchCap && stacks <= stackCap) return null
    const first = craftFirst(one.batches, batchCap, stackCap)
    return {
        ok: false,
        reason: 'tree',
        message:
            stackCap === Number.MAX_SAFE_INTEGER
                ? `one unit needs ${batches} batches; a booking holds ${batchCap}`
                : `one unit needs ${batches} batches and ${stacks} input stacks; a booking holds ${batchCap} batches and ${stackCap} stacks`,
        tree: {batches, stacks, batchCap, stackCap, ...(first ? {craftFirst: first} : {})},
    }
}

function limitOf(
    req: CraftChainRequest,
    booked: number,
    rechargeFirst: boolean
): CraftChainLimit | undefined {
    const next = attempt(req, booked + 1, rechargeFirst)
    if (!('ok' in next)) return undefined
    if (next.reason === 'cap') {
        const bound = next.bound ?? 'batches'
        const caps = capsOf(req)
        return {reason: 'cap', bound, cap: bound === 'stacks' ? caps.stackCap : caps.batchCap}
    }
    if (next.reason === 'queue') return {reason: 'queue'}
    if (next.reason !== 'hold' || next.recipeId === undefined) return undefined
    const limit: CraftChainLimit = {
        reason: 'hold',
        recipeId: next.recipeId,
        level: next.level ?? 0,
        arriving: next.arriving ?? false,
    }
    const room = holdRoom(req, rechargeFirst)
    if (room !== undefined) limit.room = room
    return limit
}

export interface CraftableFromStock {
    quantity: number
    crafts: {itemId: number; quantity: number}[]
}

interface TreeSize {
    batches: number
    stacks: number
}

// Counts at least one batch per craft and one stack per held item or crafted component it takes.
function drawStock(
    recipe: Recipe,
    quantity: number,
    stock: Map<number, number>,
    lineage: readonly number[],
    crafts: Map<number, number> | null,
    size: TreeSize | null = null
): boolean {
    const donors = recipe.sourceSubclasses ?? []
    if (size) size.batches += 1
    for (const input of recipe.inputs) {
        const donorSlot = donors.includes(input.itemId)
        let short = input.quantity * quantity
        for (const itemId of donorSlot ? donors : [input.itemId]) {
            const held = stock.get(itemId) ?? 0
            const n = Math.min(held, short)
            stock.set(itemId, held - n)
            short -= n
            if (size && n > 0) size.stacks += 1
            if (short === 0) break
        }
        if (short === 0) continue
        const component =
            !donorSlot && !lineage.includes(input.itemId) ? getRecipe(input.itemId) : undefined
        if (!component) return false
        if (size) size.stacks += 1
        crafts?.set(input.itemId, (crafts.get(input.itemId) ?? 0) + short)
        const next = [...lineage, input.itemId]
        if (!drawStock(component, short, stock, next, crafts, size)) return false
    }
    return true
}

export function craftableFromStock(
    recipeId: number,
    stock: ReadonlyMap<number, number>,
    limit = Number.MAX_SAFE_INTEGER
): CraftableFromStock {
    const recipe = getRecipe(recipeId)
    if (!recipe || recipe.inputs.length === 0) return {quantity: 0, crafts: []}
    const one: TreeSize = {batches: 0, stacks: 0}
    if (!drawStock(recipe, 1, new Map(stock), [recipeId], null, one)) {
        return {quantity: 0, crafts: []}
    }
    if (one.batches > CRAFT_PLAN_BATCH_CAP || one.stacks > CRAFT_PLAN_STACK_CAP) {
        return {quantity: 0, crafts: []}
    }
    const fits = (n: number) => drawStock(recipe, n, new Map(stock), [recipeId], null)
    let lo = 0
    let hi = 0
    for (const held of stock.values()) hi += Math.max(0, held)
    hi = Math.min(hi, Math.max(0, Math.floor(limit)))
    while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2)
        if (fits(mid)) lo = mid
        else hi = mid - 1
    }
    const crafts = new Map<number, number>()
    if (lo > 0) drawStock(recipe, lo, new Map(stock), [recipeId], crafts)
    return {quantity: lo, crafts: [...crafts].map(([itemId, quantity]) => ({itemId, quantity}))}
}

export function planCraftChain(
    req: CraftChainRequest,
    builder: CraftChainActionBuilder
): CraftChainResult {
    if (!Number.isInteger(req.quantity) || req.quantity <= 0) {
        return {ok: false, reason: 'quantity', message: 'quantity must be a positive whole number'}
    }
    if (!getRecipe(req.recipeId)) {
        return {ok: false, reason: 'recipe', message: `no recipe for item ${req.recipeId}`}
    }

    const natural = largestBookable(req, false)
    if ('ok' in natural) {
        if (natural.reason === 'hold') {
            const room = holdRoom(req, false)
            if (room !== undefined) return {...natural, room}
        }
        if (natural.reason === 'cap') return treeRefusal(req, false) ?? natural
        return natural
    }
    const rechargeBeforeRequired = natural.run.steps[0]?.kind === 'recharge'

    let chosen = natural
    if (req.rechargeBefore === true && !rechargeBeforeRequired) {
        const forced = largestBookable(req, true)
        if ('ok' in forced)
            return forced.reason === 'cap' ? (treeRefusal(req, true) ?? forced) : forced
        chosen = forced
    }

    const {steps, batches, energy} = chosen.run
    const capped = chosen.quantity < req.quantity
    const rechargeFirst = chosen !== natural
    const limit = capped ? limitOf(req, chosen.quantity, rechargeFirst) : undefined
    return {
        ok: true,
        requested: req.quantity,
        booked: chosen.quantity,
        capped,
        ...(limit ? {limit} : {}),
        steps,
        batches,
        actions: buildActions(req, steps, builder),
        batchCount: batches.length,
        rechargeCount: steps.filter((s) => s.kind === 'recharge').length,
        duration: steps.reduce(
            (sum, s) => sum + (s.kind === 'recharge' ? s.duration : s.batch.duration),
            0
        ),
        endingEnergy: energy,
        rechargeBefore: req.rechargeBefore === true || rechargeBeforeRequired,
        rechargeBeforeRequired,
        rechargeAfter: req.rechargeAfter === true,
    }
}
