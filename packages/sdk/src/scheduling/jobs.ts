import type {NameType} from '@wharfkit/antelope'
import {textRecord} from '../text/registry'
import type {ServerContract} from '../contracts'
import {isCivicEntity} from '../influence/civic'
import {HoldKind, TaskType} from '../types'
import {orderedTasks, type OrderedTask, type ScheduleData} from './schedule'

type CargoItem = ServerContract.Types.cargo_item

export interface JobWindow {
    id: number
    socket: number
    owner: string
    startsAt: Date
    completesAt: Date
    /** Contract-recorded completion of the input Drop-off. */
    arrivesAt?: Date
    recipeId: number
    quantity: number
    /** False while the job's inputs are still in transit to the building. */
    deposited: boolean
    /** Packed stat roll of the job's output, when the source carried the job's cargo. */
    outputStats?: bigint
    /** Ship that booked the job; lets a caller find its Drop-off on that ship's schedule. */
    shipId?: number
    /** Inputs the Drop-off carries; matched against the task cargo to find the right Drop-off. */
    inputs?: CargoItem[]
}

export interface JobLaneEntry {
    kind: 'idle' | 'job'
    startsAt: Date
    completesAt: Date
    job?: JobWindow
}

export interface JobLane {
    socket: number
    entries: JobLaneEntry[]
}

export const JOB_QUEUE_CAP = 50
export const CIVIC_SETTLE_LIMIT = 16

function activeOn(jobs: JobWindow[], socket: number, now: Date): JobWindow[] {
    return jobs
        .filter((j) => j.socket === socket && j.completesAt > now)
        .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
}

export function jobsToLanes(jobs: JobWindow[], socketCount: number, now: Date): JobLane[] {
    const lanes: JobLane[] = []
    for (let socket = 0; socket < socketCount; socket++) {
        const entries: JobLaneEntry[] = []
        let cursor: Date | null = null
        for (const j of activeOn(jobs, socket, now)) {
            if (cursor && j.startsAt > cursor) {
                entries.push({kind: 'idle', startsAt: cursor, completesAt: j.startsAt})
            }
            entries.push({kind: 'job', startsAt: j.startsAt, completesAt: j.completesAt, job: j})
            cursor = j.completesAt
        }
        lanes.push({socket, entries})
    }
    return lanes
}

export function socketTail(jobs: JobWindow[], socket: number, now: Date): Date {
    const active = activeOn(jobs, socket, now)
    const last = active[active.length - 1]
    return last && last.completesAt > now ? last.completesAt : now
}

export interface FabricatorPick {
    slot: number
    startsAt: Date
    completesAt: Date
    /** Job the chain drops to admit this booking when every open socket is at the cap. */
    bumped?: number
}

function firstFitStart(active: JobWindow[], earliest: Date, durationMs: number): Date {
    let startsAt = earliest
    for (const job of active) {
        if (job.completesAt <= startsAt) continue
        if (job.startsAt.getTime() - startsAt.getTime() >= durationMs) break
        startsAt = job.completesAt
    }
    return startsAt
}

function bumpTarget(
    jobs: JobWindow[],
    sockets: Array<{open: boolean}>,
    arrival: Date,
    now: Date
): {slot: number; job: JobWindow; arrivesAt: Date} | null {
    let found: {slot: number; job: JobWindow; arrivesAt: Date} | null = null
    for (let slot = 0; slot < sockets.length; slot++) {
        if (!sockets[slot].open) continue
        for (const job of activeOn(jobs, slot, now)) {
            const arrivesAt = job.arrivesAt
            if (job.deposited || !arrivesAt) continue
            if (arrivesAt <= arrival || arrivesAt <= now) continue
            const later =
                !found ||
                arrivesAt > found.arrivesAt ||
                (arrivesAt.getTime() === found.arrivesAt.getTime() && job.id > found.job.id)
            if (later) found = {slot, job, arrivesAt}
        }
    }
    return found
}

// Display-only estimate of the window a booking would receive; the contract picks the socket.
export function pickFabricator(
    jobs: JobWindow[],
    sockets: Array<{open: boolean}>,
    durationBySocketMinutes: number[],
    arrival: Date,
    now: Date = arrival
): FabricatorPick | null {
    let best: FabricatorPick | null = null
    for (let slot = 0; slot < sockets.length; slot++) {
        if (!sockets[slot].open) continue
        const active = activeOn(jobs, slot, now)
        if (active.length >= JOB_QUEUE_CAP) continue
        const durationMs = durationBySocketMinutes[slot] * 60_000
        const startsAt = firstFitStart(active, arrival, durationMs)
        const completesAt = new Date(startsAt.getTime() + durationMs)
        if (!best || completesAt < best.completesAt) {
            best = {slot, startsAt, completesAt}
        }
    }
    if (best) return best

    const target = bumpTarget(jobs, sockets, arrival, now)
    if (!target) return null
    const durationMs = durationBySocketMinutes[target.slot] * 60_000
    const without = activeOn(jobs, target.slot, now).filter((j) => j.id !== target.job.id)
    const startsAt = firstFitStart(without, arrival, durationMs)
    return {
        slot: target.slot,
        startsAt,
        completesAt: new Date(startsAt.getTime() + durationMs),
        bumped: target.job.id,
    }
}

export interface PlacedJob extends FabricatorPick {
    arrivesAt: Date
}

// Display-only mirror of a transaction's craftjob sequence: each placed window joins the calendar before the next.
export class WorkshopCalendar {
    private jobs: JobWindow[]
    private nextId = -1

    constructor(
        jobs: readonly JobWindow[],
        private readonly sockets: Array<{open: boolean}>,
        private readonly now: Date
    ) {
        this.jobs = [...jobs]
    }

    peek(durationBySocketMinutes: number[], arrival: Date): PlacedJob | null {
        const pick = pickFabricator(
            this.jobs,
            this.sockets,
            durationBySocketMinutes,
            arrival,
            this.now
        )
        return pick ? {...pick, arrivesAt: arrival} : null
    }

    commit(placed: PlacedJob): void {
        if (placed.bumped !== undefined) this.jobs = this.jobs.filter((j) => j.id !== placed.bumped)
        this.jobs.push({
            id: this.nextId--,
            socket: placed.slot,
            owner: '',
            startsAt: placed.startsAt,
            completesAt: placed.completesAt,
            arrivesAt: placed.arrivesAt,
            recipeId: 0,
            quantity: 0,
            deposited: false,
        })
    }

    place(durationBySocketMinutes: number[], arrival: Date): PlacedJob | null {
        const placed = this.peek(durationBySocketMinutes, arrival)
        if (placed) this.commit(placed)
        return placed
    }
}

export interface WorkshopJobStep {
    /** Booking-ship time between the previous drop-off landing and this drop-off starting, such as a recharge. */
    gapSeconds: number
    dropoffSeconds: number
    durationBySocketMinutes: number[]
}

/** One window per job in booking order; stops at the first job that finds no socket and nothing to bump. */
export function placeWorkshopJobs(
    jobs: readonly JobWindow[],
    sockets: Array<{open: boolean}>,
    steps: readonly WorkshopJobStep[],
    start: Date,
    now: Date = start
): PlacedJob[] {
    const calendar = new WorkshopCalendar(jobs, sockets, now)
    const placed: PlacedJob[] = []
    let cursor = start.getTime()
    for (const step of steps) {
        cursor += (step.gapSeconds + step.dropoffSeconds) * 1000
        const job = calendar.place(step.durationBySocketMinutes, new Date(cursor))
        if (!job) break
        placed.push(job)
    }
    return placed
}

export function workshopAvailability(
    jobs: JobWindow[],
    socketCount: number,
    now: Date
): {open: number; nextOpeningAt: Date | null} {
    let open = 0
    let nextOpeningAt: Date | null = null
    for (let socket = 0; socket < socketCount; socket++) {
        const tail = socketTail(jobs, socket, now)
        if (tail <= now) {
            open++
        } else if (!nextOpeningAt || tail < nextOpeningAt) {
            nextOpeningAt = tail
        }
    }
    return {open, nextOpeningAt: open > 0 ? null : nextOpeningAt}
}

export type JobStatus = 'booked' | 'dropping' | 'queued' | 'crafting' | 'ready' | 'pickingup'

export interface JobStatusInput {
    startsAt: Date
    completesAt: Date
    /** Contract-recorded completion of the input Drop-off. */
    arrivesAt?: Date
    deposited?: boolean
    quantity?: number
    building?: number
    inputs?: readonly CargoItem[]
}

function modulesEqual(a: CargoItem['modules'], b: CargoItem['modules']): boolean {
    const length = Math.max(a?.length ?? 0, b?.length ?? 0)
    for (let i = 0; i < length; i++) {
        const installed = a?.[i]?.installed
        const other = b?.[i]?.installed
        if (Boolean(installed) !== Boolean(other)) return false
        if (
            installed &&
            other &&
            (String(installed.item_id) !== String(other.item_id) ||
                String(installed.stats) !== String(other.stats))
        ) {
            return false
        }
    }
    return true
}

function cargoEquals(a: readonly CargoItem[], b: readonly CargoItem[]): boolean {
    if (a.length !== b.length) return false
    return a.every((x, i) => {
        const y = b[i]
        if (
            String(x.item_id) !== String(y.item_id) ||
            String(x.stats) !== String(y.stats) ||
            String(x.quantity) !== String(y.quantity) ||
            String(x.entity_id ?? 0) !== String(y.entity_id ?? 0) ||
            !modulesEqual(x.modules, y.modules)
        ) {
            return false
        }
        return true
    })
}

function matchesJob(t: OrderedTask, job: JobStatusInput): boolean {
    const subject = t.task.subject
    if (job.building !== undefined && Number(subject?.entity_id) !== job.building) return false
    if (job.inputs !== undefined && !cargoEquals(t.task.cargo, job.inputs)) return false
    return true
}

export function jobDropoffTask(
    job: JobStatusInput,
    tasks: readonly OrderedTask[] | undefined
): OrderedTask | undefined {
    const matches = tasks?.filter(
        (t) =>
            Number(t.task.type) === TaskType.CIVIC_DEPOSIT &&
            matchesJob(t, job) &&
            (job.arrivesAt === undefined || t.completesAt.getTime() === job.arrivesAt.getTime())
    )
    return matches?.length === 1 ? matches[0] : undefined
}

export interface HostedLeg {
    hostId: number
    laneKey: number
    taskIndex: number
    civic: boolean
}

export interface JobRouteOptions {
    hosted?: HostedLeg
    hostedTask?: OrderedTask
    hostLaneLength?: number
}

// Without the ship's schedule an undeposited row reads as Dropping off: the transfer usually starts at once.
export function jobStatus(
    job: JobStatusInput,
    now: Date,
    tasks?: readonly OrderedTask[],
    options?: JobRouteOptions
): JobStatus {
    if (job.deposited === false) {
        if (options?.hosted) {
            const start = options.hostedTask?.startsAt
            return start && now < start ? 'booked' : 'dropping'
        }
        const dropoff = jobDropoffTask(job, tasks)
        return dropoff && now < dropoff.startsAt ? 'booked' : 'dropping'
    }
    if (job.quantity === 0) return 'ready'
    if (now < job.startsAt) return 'queued'
    if (now < job.completesAt) return 'crafting'
    return 'ready'
}

export function jobCancellable(status: JobStatus): boolean {
    return status === 'booked' || status === 'dropping' || status === 'queued'
}

export type JobCancellationBlockReason = 'legacy-inputs-unavailable' | 'ambiguous-dropoff'

/** A migrated output-only job has no retained inputs that modern cancellation could return. */
export function jobCancellationBlockReason(
    job: JobStatusInput,
    tasks?: readonly OrderedTask[]
): JobCancellationBlockReason | null {
    if (
        job.deposited === true &&
        (job.quantity ?? 0) > 0 &&
        job.inputs !== undefined &&
        job.inputs.length === 0
    ) {
        return 'legacy-inputs-unavailable'
    }
    if (job.deposited === false && job.arrivesAt !== undefined && tasks) {
        const matches = tasks.filter(
            (task) =>
                Number(task.task.type) === TaskType.CIVIC_DEPOSIT &&
                matchesJob(task, job) &&
                task.completesAt.getTime() === job.arrivesAt?.getTime()
        )
        if (matches.length > 1) return 'ambiguous-dropoff'
    }
    return null
}

export type JobCancelRoute =
    | {kind: 'dropoff'; shipId: number; laneKey: number; count: number}
    | {kind: 'craft'; jobId: number}
    | {kind: 'build'; jobId: number}
    | {kind: 'civic'; buildingId: number; laneKey: number; fromId: number}

// The ship's cancel pops from the lane tail, so the count reaches from the Drop-off through every task queued behind it.
function cancelRoute(
    job: JobStatusInput & {id: number; shipId?: number},
    queued: 'craft' | 'build',
    now: Date,
    tasks?: readonly OrderedTask[],
    options?: JobRouteOptions
): JobCancelRoute | null {
    if (!jobCancellable(jobStatus(job, now, tasks, options))) return null
    if (queued === 'craft' && jobCancellationBlockReason(job, tasks)) return null
    if (job.deposited !== false) return {kind: queued, jobId: job.id}
    if (job.shipId === undefined) return null
    if (options?.hosted) {
        const {hostId, laneKey, taskIndex, civic} = options.hosted
        const laneLength = options.hostLaneLength ?? taskIndex + 1
        if (civic) {
            const isTail = taskIndex === laneLength - 1
            const notCompleted = options.hostedTask ? options.hostedTask.completesAt > now : false
            if (!isTail || !notCompleted) return null
            return {kind: 'civic', buildingId: hostId, laneKey, fromId: job.shipId}
        }
        return {
            kind: 'dropoff',
            shipId: hostId,
            laneKey,
            count: laneLength - taskIndex,
        }
    }
    if (!tasks) return null
    const dropoff = jobDropoffTask(job, tasks)
    if (!dropoff || dropoff.completesAt <= now) return null
    const laneLength = tasks.filter((t) => t.laneKey === dropoff.laneKey).length
    return {
        kind: 'dropoff',
        shipId: job.shipId,
        laneKey: dropoff.laneKey,
        count: laneLength - dropoff.taskIndex,
    }
}

export function jobCancelRoute(
    job: JobStatusInput & {id: number; shipId?: number},
    now: Date,
    tasks?: readonly OrderedTask[],
    options?: JobRouteOptions
): JobCancelRoute | null {
    return cancelRoute(job, 'craft', now, tasks, options)
}

// A Build Job's Drop-off rides on the upgrade target itself, so the target plays the ship's part.
export function buildJobCancelRoute(
    job: JobStatusInput & {id: number; targetId?: number},
    now: Date,
    tasks?: readonly OrderedTask[],
    options?: JobRouteOptions
): JobCancelRoute | null {
    return cancelRoute({...job, shipId: job.targetId}, 'build', now, tasks, options)
}

export interface HostedDropoffEntity extends ScheduleData {
    owner?: NameType
}

// The source entity's HOLD_PULL names the carrier; the carrier's schedule carries the Drop-off task.
export function hostedDropoff(
    source: ScheduleData,
    lookup: (id: string) => HostedDropoffEntity | undefined,
    job: JobStatusInput,
    civicOwner?: NameType
): (HostedLeg & {task: OrderedTask}) | undefined {
    for (const hold of source.holds ?? []) {
        if (hold.kind.toNumber() !== HoldKind.PULL) continue
        const host = lookup(hold.counterpart.entity_id.toString())
        if (!host) continue
        for (const entry of orderedTasks(host)) {
            if (Number(entry.task.type) !== TaskType.CIVIC_DEPOSIT) continue
            if (!entry.task.couplings.some((c) => c.hold.equals(hold.id))) continue
            if (!matchesJob(entry, job)) continue
            if (
                job.arrivesAt !== undefined &&
                entry.completesAt.getTime() !== job.arrivesAt.getTime()
            )
                continue
            return {
                hostId: Number(hold.counterpart.entity_id),
                laneKey: entry.laneKey,
                taskIndex: entry.taskIndex,
                civic:
                    civicOwner !== undefined &&
                    host.owner !== undefined &&
                    isCivicEntity({owner: host.owner}, civicOwner),
                task: entry,
            }
        }
    }
    return undefined
}

export interface PickupInFlight {
    building: number
    cargo: CargoItem[]
    startsAt: Date
    completesAt: Date
}

export function pickupsInFlight(tasks: OrderedTask[], building?: number): PickupInFlight[] {
    return tasks
        .filter(
            (t) =>
                Number(t.task.type) === TaskType.CIVIC_WITHDRAW &&
                (building === undefined || Number(t.task.subject?.entity_id) === building)
        )
        .map((t) => ({
            building: Number(t.task.subject?.entity_id),
            cargo: [...t.task.cargo],
            startsAt: t.startsAt,
            completesAt: t.completesAt,
        }))
}

const JOB_STATUS_LABELS: Record<JobStatus, string> = textRecord(
    {
        booked: 'Booked',
        dropping: 'Dropping off',
        queued: 'Queued',
        crafting: 'Crafting',
        ready: 'Ready for Pickup',
        pickingup: 'Picking up',
    },
    (status) => `job.status.${status}`
)

export function jobStatusLabel(status: JobStatus): string {
    return JOB_STATUS_LABELS[status]
}

// A row written before the deposited flag existed reads as undefined; those jobs were all deposited.
export function jobDeposited(value: unknown): boolean {
    if (value === undefined || value === null) return true
    return Boolean(value)
}

// A deposited row's cargo is its inputs plus the output tail; an undeposited row carries inputs only.
export function splitJobCargo<T>(
    cargo: readonly T[],
    deposited: boolean,
    quantity: number
): {output: T | null; inputs: T[]} {
    if (cargo.length === 0) return {output: null, inputs: []}
    if (deposited && quantity > 0)
        return {output: cargo[cargo.length - 1], inputs: cargo.slice(0, -1)}
    return {output: null, inputs: [...cargo]}
}

export interface BuildJob {
    id: number
    building: number
    socket: number
    targetId: number
    owner: string
    coords: {x: number; y: number}
    startsAt: Date
    completesAt: Date
    arrivesAt: Date
    targetItemId: number
    status: JobStatus
    deposited: boolean
    inputs: CargoItem[]
}

export interface OwnedJob {
    id: number
    building: number
    socket: number
    shipId: number
    coords: {x: number; y: number}
    startsAt: Date
    completesAt: Date
    arrivesAt: Date
    recipeId: number
    quantity: number
    status: JobStatus
    deposited: boolean
    output: CargoItem | null
    inputs: CargoItem[]
    /** Packed stat roll of `output`, so every job shape answers this the same way. */
    outputStats?: bigint
}
