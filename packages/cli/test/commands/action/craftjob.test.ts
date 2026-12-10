import {describe, expect, test} from 'bun:test'
import {Name} from '@wharfkit/antelope'
import {
    ServerContract,
    type JobWindow,
    type ServerTypes,
    type ShuttleOption,
    type ShuttleReason,
} from '@shipload/sdk'
import {
    assertCandidatesNeedAuto,
    buildAction,
    type CraftRouteRequest,
    craftRouteRefusal,
    findBookedJob,
    loadCraftRoute,
    parseShuttledBy,
    pickCraftRoute,
    renderCraftjobEstimate,
    splitHint,
    SUBCOMMAND,
} from '../../../src/commands/action/craftjob'
import {getLocalShipload} from '../../helpers/shipload'

function routeRequest(over: Partial<CraftRouteRequest> = {}): CraftRouteRequest {
    return {
        workshopId: 1001n,
        recipeId: 10001,
        quantity: 1,
        inputs: [{itemId: 101, quantity: 10, stackId: 413333752n, modules: []}],
        candidates: [],
        ...over,
    }
}

function option(over: Partial<ShuttleOption> = {}): ShuttleOption {
    return {
        mode: 'internal',
        hostId: '112',
        laneKey: 0,
        duration: 808,
        resolved: true,
        bays: 0,
        finish: new Date('2026-12-10T03:50:04Z'),
        window: {
            startsAt: new Date('2026-12-12T22:39:27Z'),
            completesAt: new Date('2026-12-13T06:03:54Z'),
        },
        energyCost: 897_001,
        ...over,
    }
}

const SHORT: ShuttleReason = {
    code: 'ship-energy',
    reason: 'Craft requires more energy than entity has.',
    have: 656_368,
    need: 897_001,
}

test('craftjob builds action with ship, workshop and inputs, no socket', async () => {
    const action = await buildAction(
        {
            entityType: 'ship',
            entityId: 1003n,
            workshopId: 1001n,
            recipeId: 10001,
            quantity: 1,
            inputs: [{itemId: 101, quantity: 10, stackId: 413333752n}],
        },
        getLocalShipload()
    )
    expect(action.name.toString()).toBe('craftjob')
    expect(action.account.toString()).toBe('eon.shipload')
    const decoded = action.decodeData(getLocalShipload().server.abi) as Record<string, unknown>
    expect(Object.keys(decoded)).toEqual([
        'ship_id',
        'workshop_id',
        'recipe_id',
        'quantity',
        'sources',
        'shuttled_by',
    ])
    const sources = decoded.sources as {source_id: unknown}[]
    expect(sources.map((src) => String(src.source_id))).toEqual(['1003'])
})

test('craftjob buildAction forwards --shuttled-by as the last SDK action argument', async () => {
    const action = await buildAction(
        {
            entityType: 'ship',
            entityId: 1003n,
            workshopId: 1001n,
            recipeId: 10001,
            quantity: 1,
            inputs: [{itemId: 101, quantity: 10, stackId: 413333752n}],
            shuttledBy: 15n,
        },
        getLocalShipload()
    )
    const decoded = action.decodeData(getLocalShipload().server.abi) as Record<string, unknown>
    expect(String(decoded.shuttled_by)).toBe('15')
})

test('craftjob SUBCOMMAND accepts --shuttled-by', () => {
    const cmd = SUBCOMMAND.build({entityType: 'ship', entityId: 1n})
    const longs = cmd.options.map((o) => o.long)
    expect(longs).toContain('--shuttled-by')
})

test('craftjob buildAction accepts multi-stack inputs', async () => {
    const action = await buildAction(
        {
            entityType: 'ship',
            entityId: 1n,
            workshopId: 1001n,
            recipeId: 10003,
            quantity: 5,
            inputs: [
                {itemId: 301, quantity: 11, stackId: 1000n},
                {itemId: 301, quantity: 39, stackId: 2000n},
            ],
        },
        getLocalShipload()
    )
    expect(action.name.toString()).toBe('craftjob')
})

test('craftjob SUBCOMMAND takes workshop, recipe, quantity and inputs', () => {
    const cmd = SUBCOMMAND.build({entityType: 'ship', entityId: 1n})
    expect(cmd.name()).toBe('craftjob')
    expect(cmd.registeredArguments.map((a) => a.name())).toEqual([
        'workshop-id',
        'recipe-id',
        'quantity',
        'input',
    ])
    const longs = cmd.options.map((o) => o.long)
    expect(longs).toContain('--wait')
    expect(longs).toContain('--track')
})

test('parseShuttledBy reads "auto" and falls back to a plain entity id', () => {
    expect(parseShuttledBy('auto')).toBe('auto')
    expect(parseShuttledBy('7')).toBe(7n)
})

test('resolveAutoShuttledBy asks the SDK for shuttle options and returns the auto pick', async () => {
    const sl = getLocalShipload()
    const rows = new Map<string, ServerTypes.entity_row>()
    const fetchRow = async (id: bigint | number) => {
        const row = rows.get(String(id))
        if (!row) throw new Error(`unexpected fetchRow(${id})`)
        return row
    }
    sl.entities.getEntities = (async () => []) as typeof sl.entities.getEntities
    sl.influence.getCivicOwner = (async () =>
        Name.from('eon.shipload')) as typeof sl.influence.getCivicOwner
    let craftReq: unknown
    sl.shuttle.craft = (async (req: unknown) => {
        craftReq = req
        return {
            options: [],
            auto: {shuttledBy: '900', mode: 'bays', hostId: '900', laneKey: 0, duration: 10},
        }
    }) as typeof sl.shuttle.craft
    rows.set('1001', {
        id: 1001,
        owner: 'eon.shipload',
        kind: 'workshop',
        item_id: 1,
        coordinates: {x: 0, y: 0},
    } as never)
    const route = await loadCraftRoute(
        sl,
        {entityType: 'ship', entityId: 1003n},
        routeRequest({shuttledBy: 'auto'}),
        'eggmaple.gm',
        fetchRow
    )
    expect(route.shuttledBy).toBe(900n)
    expect(craftReq).toMatchObject({shipId: 1003n, workshopId: 1001n, recipeId: 10001, quantity: 1})
})

test('resolveAutoShuttledBy explains it when nothing can shuttle the booking', async () => {
    const sl = getLocalShipload()
    const fetchRow = async () =>
        ({
            id: 1001,
            owner: 'eon.shipload',
            kind: 'workshop',
            item_id: 1,
            coordinates: {x: 0, y: 0},
        }) as never
    sl.entities.getEntities = (async () => []) as typeof sl.entities.getEntities
    sl.influence.getCivicOwner = (async () =>
        Name.from('eon.shipload')) as typeof sl.influence.getCivicOwner
    sl.shuttle.craft = (async () => ({
        options: [],
        blocked: {code: 'not-equipped', reason: 'workshop has no fabricator installed'},
    })) as typeof sl.shuttle.craft
    await expect(
        loadCraftRoute(
            sl,
            {entityType: 'ship', entityId: 1003n},
            routeRequest({shuttledBy: 'auto'}),
            'eggmaple.gm',
            fetchRow
        )
    ).rejects.toThrow('The Workshop has no Fabricator installed.')
})

test('assertCandidatesNeedAuto accepts --candidates with --shuttled-by auto', () => {
    expect(() => assertCandidatesNeedAuto({shuttledBy: 'auto', candidates: [900n]})).not.toThrow()
})

test('assertCandidatesNeedAuto accepts no --candidates regardless of --shuttled-by', () => {
    expect(() => assertCandidatesNeedAuto({shuttledBy: 15n})).not.toThrow()
    expect(() => assertCandidatesNeedAuto({})).not.toThrow()
})

test('assertCandidatesNeedAuto rejects --candidates without --shuttled-by auto', () => {
    expect(() => assertCandidatesNeedAuto({candidates: [900n]})).toThrow(
        '--candidates needs --shuttled-by auto.'
    )
    expect(() => assertCandidatesNeedAuto({shuttledBy: 15n, candidates: [900n]})).toThrow(
        '--candidates needs --shuttled-by auto.'
    )
})

test('resolveAutoShuttledBy builds its candidate pool from one getEntities call, not a fetchRow per owned ship', async () => {
    const sl = getLocalShipload()
    const rows = new Map<string, ServerTypes.entity_row>()
    let fetchRowCalls = 0
    const fetchRow = async (id: bigint | number) => {
        fetchRowCalls++
        const row = rows.get(String(id))
        if (!row) throw new Error(`unexpected fetchRow(${id})`)
        return row
    }
    rows.set('1001', {
        id: 1001,
        owner: 'eon.shipload',
        kind: 'workshop',
        item_id: 1,
        coordinates: {x: 0, y: 0},
    } as never)
    const owned = [
        ServerContract.Types.entity_info.from({
            id: 5001,
            owner: 'eggmaple.gm',
            type: 'ship',
            entity_name: 'Owned Ship',
            coordinates: {x: 0, y: 0},
            item_id: 1,
            cargomass: 0,
            cargo: [],
            modules: [{installed: {item_id: 10103, stats: 0}, type: 0}],
            gatherer_lanes: [],
            crafter_lanes: [],
            builder_lanes: [],
            loader_lanes: [],
            lanes: [],
            holds: [],
            projected_at: 0,
        } as never),
    ]
    sl.entities.getEntities = (async () => owned) as typeof sl.entities.getEntities
    sl.influence.getCivicOwner = (async () =>
        Name.from('eon.shipload')) as typeof sl.influence.getCivicOwner
    let craftReq: unknown
    sl.shuttle.craft = (async (req: unknown) => {
        craftReq = req
        return {options: [], auto: undefined, blocked: {code: 'unknown', reason: 'no match'}}
    }) as typeof sl.shuttle.craft
    await loadCraftRoute(
        sl,
        {entityType: 'ship', entityId: 1003n},
        routeRequest({shuttledBy: 'auto'}),
        'eggmaple.gm',
        fetchRow
    ).catch(() => {})
    expect(fetchRowCalls).toBe(1)
    expect(craftReq).toMatchObject({shipId: 1003n, workshopId: 1001n})
})

test('craftjob buildAction forwards a packed input stack modules and entity id', async () => {
    const action = await buildAction(
        {
            entityType: 'ship',
            entityId: 1003n,
            workshopId: 1001n,
            recipeId: 10001,
            quantity: 1,
            inputs: [
                {
                    itemId: 10210,
                    quantity: 1,
                    stackId: 234424927073709n,
                    modules: [{type: 1}, {type: 2}] as never,
                    entityId: 77n,
                },
            ],
        },
        getLocalShipload()
    )
    const decoded = action.decodeData(getLocalShipload().server.abi) as {
        sources: {items: ServerTypes.cargo_item[]}[]
    }
    const [item] = decoded.sources[0].items
    expect(item.modules.map((m) => Number(m.type))).toEqual([1, 2])
    expect(String(item.entity_id)).toBe('77')
})

const jobAt = (over: Partial<JobWindow>): JobWindow => ({
    id: 1,
    socket: 0,
    owner: 'agent.gm',
    startsAt: new Date('2026-12-09T10:00:00Z'),
    completesAt: new Date('2026-12-09T11:00:00Z'),
    recipeId: 10003,
    quantity: 1,
    deposited: false,
    shipId: 97,
    ...over,
})

describe('splitHint', () => {
    const now = new Date('2026-12-09T10:00:00Z')
    const booked = jobAt({
        id: 9,
        socket: 0,
        quantity: 600,
        startsAt: new Date('2026-12-09T10:00:00Z'),
        completesAt: new Date('2026-12-09T18:00:00Z'),
    })

    test('names Fabricators that open before the booked job is half done', () => {
        const jobs = [
            booked,
            jobAt({id: 5, socket: 1, completesAt: new Date('2026-12-09T09:00:00Z')}),
            jobAt({id: 6, socket: 2, completesAt: new Date('2026-12-09T12:30:00Z')}),
            jobAt({id: 7, socket: 3, completesAt: new Date('2026-12-09T15:00:00Z')}),
        ]
        expect(splitHint(jobs, 4, booked, 1n, now)).toBe(
            'Fabricator 2 (open now) and Fabricator 3 (open from 12:30:00 UTC) can take part of this job. ' +
                'Each booking runs on one Fabricator, and separate bookings run side by side. ' +
                'To split it, cancel with `shiploadcli workshop 1 cancel 9` and book smaller quantities.'
        )
    })

    test('stays silent when every other Fabricator is busy past the halfway point', () => {
        const jobs = [
            booked,
            jobAt({id: 7, socket: 1, completesAt: new Date('2026-12-09T15:00:00Z')}),
        ]
        expect(splitHint(jobs, 2, booked, 1n, now)).toBeUndefined()
    })

    test('stays silent for a single-unit booking', () => {
        const single = {...booked, quantity: 1}
        expect(splitHint([single], 4, single, 1n, now)).toBeUndefined()
    })
})

test('findBookedJob picks the newest matching job of the booking ship', () => {
    const jobs = [
        jobAt({id: 3, shipId: 97, quantity: 600}),
        jobAt({id: 8, shipId: 97, quantity: 600}),
        jobAt({id: 9, shipId: 98, quantity: 600}),
        jobAt({id: 10, shipId: 97, quantity: 150}),
    ]
    expect(findBookedJob(jobs, 97n, 10003, 600)?.id).toBe(8)
})

describe('craftRouteRefusal', () => {
    const ctx = {entityType: 'ship' as const, entityId: 112n}

    test('names the energy the job needs, what the ship will have, and its capacity', () => {
        const err = craftRouteRefusal(SHORT, ctx, 1_171_000, false)
        expect(err.message).toBe(
            'This job needs 898 energy; the ship will have 656 of its 1,171 capacity.'
        )
        expect(err.suggestion).toContain('--recharge')
        expect(err.suggestion).toContain('shiploadcli ship 112 recharge')
    })

    test('asks for a smaller quantity when the job needs more than a full charge', () => {
        const err = craftRouteRefusal({...SHORT, need: 1_400_000}, ctx, 1_171_000, true)
        expect(err.message).toBe(
            "This job needs 1,400 energy, more than the ship's 1,171 capacity."
        )
        expect(err.suggestion).toBe('book a smaller quantity')
    })

    test('passes any other rejection through in plain words', () => {
        const err = craftRouteRefusal(
            {code: 'queue-full', reason: 'fabricator queue is full'},
            ctx,
            1_171_000,
            false
        )
        expect(err.message).toBe('The Fabricator queue is full.')
    })
})

describe('pickCraftRoute', () => {
    const own = option()
    const bays = option({mode: 'bays', hostId: '15', shuttledBy: '15'})
    const result = {options: [bays, own], auto: bays}

    test("picks the building's own shuttle when --shuttled-by is omitted", () => {
        expect(pickCraftRoute(result, undefined)).toBe(own)
    })

    test('picks the named shuttle', () => {
        expect(pickCraftRoute(result, 15n)).toBe(bays)
    })

    test('picks the auto option for --shuttled-by auto', () => {
        expect(pickCraftRoute(result, 'auto')).toBe(bays)
    })
})

test('loadCraftRoute asks for the default route alone and passes --recharge through', async () => {
    const sl = getLocalShipload()
    let craftReq: {candidates?: unknown[]; recharge?: boolean} | undefined
    sl.shuttle.craft = (async (req: typeof craftReq) => {
        craftReq = req
        return {options: [option({blocked: SHORT})]}
    }) as unknown as typeof sl.shuttle.craft
    const route = await loadCraftRoute(
        sl,
        {entityType: 'ship', entityId: 112n},
        routeRequest({recharge: true}),
        'agent.gm',
        async () => {
            throw new Error('the default route needs no candidate rows')
        }
    )
    expect(craftReq?.candidates).toEqual([])
    expect(craftReq?.recharge).toBe(true)
    expect(route.shuttledBy).toBeUndefined()
    expect(route.blocked).toBe(SHORT)
})

describe('renderCraftjobEstimate', () => {
    const base = {workshopId: 1n, recipeId: 10001, quantity: 600, capacity: 1_171_000}

    test('prints the Fabricator window, drop-off and energy against capacity', () => {
        const out = renderCraftjobEstimate({...base, option: option(), recharge: false})
        expect(out).toContain('Estimate: craftjob')
        expect(out).toContain('×600 at Workshop 1')
        expect(out).toContain('Fabricator:  2026-12-12 22:39:27 UTC → 2026-12-13 06:03:54 UTC')
        expect(out).toContain('Drop-off:    lands 2026-12-10 03:50:04 UTC')
        expect(out).toContain('Energy:      898 from the ship, of its 1,171 capacity')
    })

    test('marks a recharge and appends a refusal with what to do next', () => {
        const out = renderCraftjobEstimate({
            ...base,
            option: option({blocked: SHORT}),
            recharge: true,
            refusal: craftRouteRefusal(
                SHORT,
                {entityType: 'ship', entityId: 112n},
                1_171_000,
                false
            ),
        })
        expect(out).toContain('Estimate (with recharge): craftjob')
        expect(out).toContain('Blocked: This job needs 898 energy; the ship will have 656')
        expect(out).toContain('Try: pass --recharge')
    })
})

test('craftjob SUBCOMMAND takes --estimate and --recharge', () => {
    const cmd = SUBCOMMAND.build({entityType: 'ship', entityId: 1n})
    const longs = cmd.options.map((o) => o.long)
    expect(longs).toContain('--estimate')
    expect(longs).toContain('--recharge')
})
