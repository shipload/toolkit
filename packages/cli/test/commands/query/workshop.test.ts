import {describe, expect, test} from 'bun:test'
import {Command} from 'commander'
import {formatOutput} from '../../../src/lib/format'
import {HoldKind, ServerContract, TaskType, type JobWindow, type ShuttleOption} from '@shipload/sdk'
import {
    register,
    renderShuttleOptions,
    renderWorkshopShow,
    resolveCancelRoute,
    resolveHostedLeg,
    toJobWindow,
    workshopCancelBlockMessage,
    workshopShowForCaller,
} from '../../../src/commands/query/workshop'

const at = (s: string) => new Date(s)
const win = (over: Partial<JobWindow>): JobWindow => ({
    id: 1,
    socket: 0,
    owner: 'eggmaple.gm',
    startsAt: at('2026-09-15T14:00:00Z'),
    completesAt: at('2026-09-15T15:10:00Z'),
    recipeId: 10001,
    quantity: 1,
    deposited: true,
    ...over,
})

test('toJobWindow preserves arrival and complete input identity for cancellation matching', () => {
    const cargo = [
        {
            item_id: 101,
            stats: '413333752',
            modules: [{type: 1, installed: {item_id: 301, stats: '9'}}],
            quantity: 10,
            entity_id: '77',
        },
    ]
    const number = (value: number) => ({toNumber: () => value})
    const date = (value: string) => ({toDate: () => at(value)})
    const job = toJobWindow({
        id: number(2),
        socket: number(0),
        owner: {toString: () => 'eggmaple.gm'},
        starts_at: date('2026-09-15T14:00:00Z'),
        completes_at: date('2026-09-15T15:00:00Z'),
        arrives_at: date('2026-09-15T13:45:00Z'),
        recipe_id: number(10001),
        quantity: number(1),
        deposited: false,
        ship_id: number(5),
        cargo,
    } as never)
    expect(job.arrivesAt).toEqual(at('2026-09-15T13:45:00Z'))
    expect(job.inputs).toEqual(cargo as never)
})

test('renderWorkshopShow prints one block per Fabricator with its windows in schedule order', () => {
    const now = at('2026-09-15T13:00:00Z')
    const jobs = [
        win({
            id: 2,
            socket: 1,
            startsAt: at('2026-09-15T14:00:00Z'),
            completesAt: at('2026-09-15T15:10:00Z'),
        }),
        win({
            id: 1,
            socket: 1,
            owner: 'other.gm',
            startsAt: at('2026-09-15T13:00:00Z'),
            completesAt: at('2026-09-15T14:00:00Z'),
        }),
    ]
    const out = renderWorkshopShow({workshopId: 1001n, socketCount: 2, jobs}, now)
    const lines = out.split('\n')
    expect(lines[0]).toBe('Workshop 1001')
    expect(lines).toContain('Fabricator 1 · Open now')
    expect(lines).toContain('Fabricator 2 · Booked until 15:10:00 UTC')
    const idx = lines.indexOf('Fabricator 2 · Booked until 15:10:00 UTC')
    expect(lines[idx + 1]).toMatch(/^ {2}job\s+start\s+done\s+owner\s+state\s+output$/)
    expect(lines[idx + 2]).toMatch(/^ {2}1\s+13:00:00 UTC\s+14:00:00 UTC\s+other\.gm\s+Crafting/)
    expect(lines[idx + 3]).toMatch(/^ {2}2\s+14:00:00 UTC\s+15:10:00 UTC\s+eggmaple\.gm\s+Queued/)
})

test('renderWorkshopShow names the cancel command and the rule it follows', () => {
    const out = renderWorkshopShow(
        {workshopId: 1001n, socketCount: 1, jobs: [win({})]},
        at('2026-09-15T13:00:00Z')
    )
    expect(out).toContain('until the Fabricator starts on it')
    expect(out).toContain('shiploadcli workshop 1001 cancel <job>')
})

test('renderWorkshopShow reads an undeposited window as Dropping off', () => {
    const out = renderWorkshopShow(
        {workshopId: 1001n, socketCount: 1, jobs: [win({deposited: false})]},
        at('2026-09-15T13:00:00Z')
    )
    expect(out).toMatch(/eggmaple\.gm\s+Dropping off/)
})

test('renderWorkshopShow reads a bay-hosted undeposited window as Booked, not Dropping off', () => {
    const now = at('2026-09-15T13:00:00Z')
    const job = win({id: 3, deposited: false})
    const out = renderWorkshopShow(
        {
            workshopId: 1001n,
            socketCount: 1,
            jobs: [job],
            hostedOptions: {
                '3': {
                    hosted: {hostId: 900, laneKey: 1, taskIndex: 0, civic: true},
                    hostedTask: {
                        laneKey: 1,
                        taskIndex: 0,
                        startsAt: at('2026-09-15T13:30:00Z'),
                        completesAt: at('2026-09-15T13:45:00Z'),
                        task: {} as never,
                    },
                },
            },
        },
        now
    )
    expect(out).toMatch(/eggmaple\.gm\s+Booked/)
})

test('renderWorkshopShow omits ended windows', () => {
    const now = at('2026-09-15T16:00:00Z')
    const jobs = [win({})]
    const out = renderWorkshopShow({workshopId: 1001n, socketCount: 1, jobs}, now)
    expect(out).toContain('Fabricator 1 · Open now')
    expect(out).not.toContain('eggmaple.gm')
})

test('renderWorkshopShow says when no Fabricator is installed', () => {
    const out = renderWorkshopShow(
        {workshopId: 1001n, socketCount: 0, jobs: []},
        at('2026-09-15T16:00:00Z')
    )
    expect(out).toContain('No Fabricator installed.')
})

test('legacy output-only jobs explain that cancellation is unavailable while preserving claim', () => {
    expect(workshopCancelBlockMessage(win({inputs: []}))).toContain(
        'will finish normally, and its output can still be claimed'
    )
    expect(workshopCancelBlockMessage(win({inputs: undefined}))).toBeNull()
    expect(workshopCancelBlockMessage(win({inputs: [{item_id: 101}] as never}))).toBeNull()
    expect(workshopCancelBlockMessage(win({inputs: [], quantity: 0}))).toBeNull()
    expect(workshopCancelBlockMessage(win({inputs: [], deposited: false}))).toBeNull()
})

describe('renderShuttleOptions', () => {
    const option = (over: Partial<ShuttleOption>): ShuttleOption => ({
        mode: 'bays',
        hostId: '900',
        laneKey: 0,
        duration: 600,
        resolved: true,
        start: at('2026-09-15T13:00:00Z'),
        finish: at('2026-09-15T13:10:00Z'),
        bays: 1,
        ...over,
    })

    test('prints the finish time for each option and marks the auto pick', () => {
        const own = option({shuttledBy: '5', mode: 'own', hostId: '5'})
        const bays = option({shuttledBy: '900', mode: 'bays', hostId: '900'})
        const out = renderShuttleOptions({
            workshopId: 1001n,
            shipId: 5n,
            recipeId: 10001,
            quantity: 1,
            result: {options: [own, bays], auto: own},
        })
        expect(out).toContain('own 5 (shuttled by 5)  [auto]')
        expect(out).toContain('bays 900 (shuttled by 900)')
        expect(out).toContain('finish 2026-09-15 13:10:00 UTC')
        expect(out).not.toMatch(/1970/)
    })

    test('prints the reason, never a zero epoch, for a blocked option', () => {
        const blockedOption = option({
            shuttledBy: '900',
            resolved: false,
            start: undefined,
            finish: undefined,
            blocked: {code: 'bays-booked', reason: "the building's shuttle bays are fully booked"},
        })
        const out = renderShuttleOptions({
            workshopId: 1001n,
            shipId: 5n,
            recipeId: 10001,
            quantity: 1,
            result: {options: [blockedOption]},
        })
        expect(out).toContain("The building's shuttle bays are fully booked")
        expect(out).toContain('bays 900 (shuttled by 900)')
        expect(out).not.toMatch(/1970/)
        expect(out).not.toContain('[auto]')
    })

    test('prints the booking-level block instead of a per-option table', () => {
        const out = renderShuttleOptions({
            workshopId: 1001n,
            shipId: 5n,
            recipeId: 10001,
            quantity: 1,
            result: {
                options: [],
                blocked: {code: 'not-equipped', reason: 'workshop has no fabricator installed'},
            },
        })
        expect(out).toContain('Blocked: The Workshop has no Fabricator installed.')
    })
})

describe('bay-hosted craft drop-offs (no network: fetchRow is injected)', () => {
    const laneStarted = at('2026-09-15T13:00:00Z')
    const legDuration = 900

    function fixture() {
        const job: JobWindow = win({
            id: 42,
            deposited: false,
            shipId: 5,
            arrivesAt: new Date(laneStarted.getTime() + legDuration * 1000),
            inputs: [{item_id: 101, quantity: 10, stats: 0, modules: []}] as never,
        })
        const shipRow = ServerContract.Types.entity_row.from({
            id: 5,
            owner: 'alice.gm',
            kind: 'ship',
            item_id: 1,
            name: 'Test Ship',
            stats: 0,
            coordinates: {x: 0, y: 0},
            cargomass: 0,
            modules: [],
            lanes: [],
            holds: [
                {
                    id: 1,
                    kind: HoldKind.PULL,
                    counterpart: {entity_id: 900, entity_type: 'depot'},
                    until: 0,
                    incoming_mass: 0,
                },
            ],
        } as never)
        const depositTask = ServerContract.Types.task.from({
            type: TaskType.CIVIC_DEPOSIT,
            duration: legDuration,
            cancelable: 2,
            cargo: [{item_id: 101, quantity: 10, stats: 0, modules: []}],
            couplings: [
                {counterpart: {entity_id: 5, entity_type: 'ship'}, hold: 1, kind: HoldKind.PULL},
            ],
        } as never)
        const hostRow = ServerContract.Types.entity_row.from({
            id: 900,
            owner: 'eon.shipload',
            kind: 'depot',
            item_id: 2,
            name: 'Depot',
            stats: 0,
            coordinates: {x: 0, y: 0},
            cargomass: 0,
            modules: [],
            lanes: [{lane_key: 1, schedule: {started: laneStarted, tasks: [depositTask]}}],
            holds: [],
        } as never)
        const fetchRow = async (id: bigint | number) => {
            if (BigInt(id) === 900n) return hostRow
            if (BigInt(id) === 5n) return shipRow
            throw new Error(`unexpected fetchRow(${id})`)
        }
        return {job, shipRow, hostRow, fetchRow}
    }

    test('resolveHostedLeg finds the bay leg through the ship PULL hold, with no network', async () => {
        const {job, shipRow, fetchRow} = fixture()
        const options = await resolveHostedLeg(job, shipRow, fetchRow)
        expect(options?.hosted?.hostId).toBe(900)
        expect(options?.hosted?.laneKey).toBe(1)
        expect(options?.hosted?.civic).toBe(true)
        expect(options?.hostLaneLength).toBe(1)
        expect(options?.hostedTask?.completesAt).toEqual(job.arrivesAt)
    })

    test('resolveHostedLeg finds nothing for a ship with no PULL hold', async () => {
        const {job, fetchRow} = fixture()
        const shipRowNoHold = ServerContract.Types.entity_row.from({
            id: 5,
            owner: 'alice.gm',
            kind: 'ship',
            item_id: 1,
            name: 'Test Ship',
            stats: 0,
            coordinates: {x: 0, y: 0},
            cargomass: 0,
            modules: [],
            lanes: [],
            holds: [],
        } as never)
        expect(await resolveHostedLeg(job, shipRowNoHold, fetchRow)).toBeUndefined()
    })

    test('resolveCancelRoute emits the civic cancel route for a bay-hosted drop-off', async () => {
        const {job, fetchRow} = fixture()
        const route = await resolveCancelRoute(1001n, job, laneStarted, fetchRow)
        expect(route).toEqual({kind: 'civic', buildingId: 900, laneKey: 1, fromId: 5})
    })

    test('resolveHostedLeg reads the civic owner from its explicit argument, not a hardcoded contract name', async () => {
        const {job, shipRow, fetchRow} = fixture()
        const asDeployedOwner = await resolveHostedLeg(job, shipRow, fetchRow, 'eon.shipload')
        expect(asDeployedOwner?.hosted?.civic).toBe(true)
        const asOtherOwner = await resolveHostedLeg(job, shipRow, fetchRow, 'someoneelse.gm')
        expect(asOtherOwner?.hosted?.civic).toBe(false)
    })

    test('renderWorkshopShow reads the same bay-hosted job as Booked using resolveHostedLeg output', async () => {
        const {job, shipRow, fetchRow} = fixture()
        const options = await resolveHostedLeg(job, shipRow, fetchRow)
        const beforeLegStarts = new Date(laneStarted.getTime() - 5 * 60_000)
        const out = renderWorkshopShow(
            {
                workshopId: 1001n,
                socketCount: 1,
                jobs: [job],
                hostedOptions: {[String(job.id)]: options!},
            },
            beforeLegStarts
        )
        expect(out).toMatch(/eggmaple\.gm\s+Booked/)
    })
})

test('workshop help spells out the cancel usage and the shuttle-options flags', () => {
    const program = new Command()
    register(program)
    const help = program.commands.find((c) => c.name() === 'workshop')!.helpInformation()
    expect(help).toContain('workshop <id> cancel <job>')
    expect(help).not.toContain('[rest...]')
    expect(help).toContain('a recharge action precedes the booking')
    expect(help).toContain('entity ids (ships or Depots)')
})

test('workshop view includes only the caller’s finished jobs and counts', () => {
    const now = at('2026-09-15T15:00:00Z')
    const jobs = [
        win({id: 10, completesAt: now, quantity: 3}),
        win({id: 11, completesAt: now, owner: 'other.gm'}),
        win({id: 12, completesAt: now, deposited: false}),
        win({
            id: 13,
            startsAt: at('2026-09-15T16:00:00Z'),
            completesAt: at('2026-09-15T17:00:00Z'),
        }),
        win({
            id: 14,
            startsAt: at('2026-09-15T14:00:00Z'),
            completesAt: at('2026-09-15T16:00:00Z'),
        }),
    ]
    const view = workshopShowForCaller(
        {workshopId: 1001n, socketCount: 1, jobs},
        'eggmaple.gm',
        now
    )
    expect(view.counts).toEqual({queued: 1, crafting: 1, readyToClaim: 2})
    expect(view.readyToClaim.map((job) => job.id)).toEqual([10, 12])
    expect(view.jobs.map((job) => job.id)).toEqual([13, 14])
    const out = renderWorkshopShow(view, now)
    expect(out).toContain('Your jobs: 1 queued, 1 crafting, 2 ready to claim')
    expect(out.match(/shiploadcli ship <id> claimcraft <job>/g)).toHaveLength(1)
    expect(out).toContain('Ready to claim')
    expect(out).toMatch(/10\s+.*3\s+.*2026/)
    expect(out).toMatch(/12\s+.*output not deposited/i)
    expect(JSON.parse(formatOutput(view, {json: true}, () => ''))).toMatchObject({
        jobs: [{id: 13}, {id: 14}],
        counts: {readyToClaim: 2},
        readyToClaim: [{id: 10}, {id: 12}],
    })
})

test('toJobWindow preserves deposited output cargo', () => {
    const number = (value: number) => ({toNumber: () => value})
    const date = () => ({toDate: () => at('2026-09-15T15:00:00Z')})
    const output = {item_id: 10001, quantity: 3, stats: '1'}
    const job = toJobWindow({
        id: number(2),
        socket: number(0),
        owner: 'eggmaple.gm',
        starts_at: date(),
        completes_at: date(),
        arrives_at: date(),
        recipe_id: number(10001),
        quantity: number(3),
        deposited: true,
        ship_id: number(5),
        cargo: [output],
    } as never)
    expect(job.output).toEqual(output as never)
})

test('anonymous workshop view contains only the public active schedule', () => {
    const now = at('2026-09-15T15:00:00Z')
    const view = workshopShowForCaller(
        {
            workshopId: 1n,
            socketCount: 1,
            jobs: [
                win({id: 7, completesAt: now}),
                win({id: 8, completesAt: at('2026-09-15T16:00:00Z')}),
            ],
        },
        undefined,
        now
    )
    const out = renderWorkshopShow(view, now)
    expect(out).toContain('eggmaple.gm')
    expect(out).not.toContain('Your jobs:')
    expect(out).not.toContain('Ready to claim')
    expect(out).not.toContain('claimcraft')
    expect(view.jobs.map((job) => job.id)).toEqual([8])
    expect(view.readyToClaim).toEqual([])
})

test('canceled finished jobs describe the return of their inputs', () => {
    const now = at('2026-09-15T15:00:00Z')
    const canceled = win({id: 20, quantity: 0, completesAt: now, inputs: [{item_id: 101}] as never})
    const view = workshopShowForCaller(
        {workshopId: 1n, socketCount: 1, jobs: [canceled]},
        'eggmaple.gm',
        now
    )
    const out = renderWorkshopShow(view, now)
    expect(out).toMatch(/20\s+.*Cancelled.*inputs returned on claim/)
    expect(out).not.toContain('Output not deposited')
    expect(view.counts.readyToClaim).toBe(1)
})
