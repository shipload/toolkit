import {expect, spyOn, test} from 'bun:test'
import {CIVIC_WORKSHOP, HoldKind, ServerTypes, TaskType} from '@shipload/sdk'
import {build} from '../src/cli'
import {server} from '../src/lib/client'
import * as client from '../src/lib/client'
import {resetRegistryForTesting} from '../src/lib/entity-scope'
import {resetCoordRegistryForTesting} from '../src/lib/coord-scope'

function ship(id: string, cargo: object[], modules: object[] = []) {
    return ServerTypes.entity_info.from({
        projected_at: 0,
        type: 'ship',
        id,
        owner: 'alice',
        entity_name: 'Test',
        coordinates: {x: 0, y: 0, z: 0},
        item_id: 10210,
        cargomass: 12,
        cargo,
        modules,
        capacity: 1000,
        gatherer_lanes: [],
        crafter_lanes: [],
        builder_lanes: [],
        loader_lanes: [],
        holds: [],
        lanes: [],
    })
}

test('ships attention returns cargo and slot reasons with exact ids', async () => {
    const rows = [
        ship('9007199254740993', [
            {item_id: 101, stats: '9007199254740995', quantity: 4, modules: []},
        ]),
    ]
    const read = spyOn(server, 'readonly').mockResolvedValue(rows as never)
    const sdk = spyOn(client, 'getShipload').mockResolvedValue({
        influence: {getBuildings: async () => []},
    } as never)
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
        resetRegistryForTesting()
        resetCoordRegistryForTesting()
        await build().parseAsync(['ships', 'alice', '--attention', '--json'], {from: 'user'})
        const result = JSON.parse(String(log.mock.calls[0][0]))
        expect(result[0].id).toBe('9007199254740993')
        expect(result[0].cargo[0]).toEqual({
            item_id: '101',
            stack: '9007199254740995',
            quantity: '4',
        })
        expect(result[0].reasons[0].label).toBe('Idle with cargo')
        expect(read).toHaveBeenCalledTimes(1)
    } finally {
        read.mockRestore()
        sdk.mockRestore()
        log.mockRestore()
        resetRegistryForTesting()
        resetCoordRegistryForTesting()
    }
})

test('ships attention reads a Dock once and requires deposited completed jobs', async () => {
    const ships = [ship('11', []), ship('12', [])]
    for (const row of ships)
        row.holds = [
            ServerTypes.hold.from({
                id: 1,
                kind: HoldKind.UPGRADE,
                counterpart: {entity_type: 'builddock', entity_id: 4},
                until: 0,
                incoming_mass: 0,
            }),
        ]
    const jobs = [
        {
            id: '101',
            target: '11',
            owner: 'alice',
            deposited: true,
            completes_at: {toDate: () => new Date(0)},
        },
        {
            id: '102',
            target: '12',
            owner: 'alice',
            deposited: false,
            completes_at: {toDate: () => new Date(0)},
        },
    ]
    const read = spyOn(server, 'readonly').mockImplementation((async (name: string) =>
        name === 'getentities' ? ships : {jobs}) as never)
    const sdk = spyOn(client, 'getShipload').mockResolvedValue({
        influence: {getBuildings: async () => []},
    } as never)
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
        resetRegistryForTesting()
        resetCoordRegistryForTesting()
        await build().parseAsync(['ships', 'alice', '--attention', '--json'], {from: 'user'})
        const rows = JSON.parse(String(log.mock.calls[0][0]))
        expect(
            rows[0].reasons.some((reason: {code: string}) => reason.code === 'dock_build_ready')
        ).toBe(true)
        expect(rows).toHaveLength(1)
        expect(read).toHaveBeenCalledTimes(2)
    } finally {
        read.mockRestore()
        sdk.mockRestore()
        log.mockRestore()
        resetRegistryForTesting()
        resetCoordRegistryForTesting()
    }
})

test('Workshop jobs are filtered by owner and shared at each location', async () => {
    const ships = [ship('11', []), ship('12', []), ship('13', [])]
    ships[2].coordinates = ServerTypes.coordinates.from({x: 5, y: 0, z: 0})
    const lookup = async (coords: {x: bigint}) =>
        String(coords.x) === '0' ? [{building: CIVIC_WORKSHOP, entityId: 8n}] : []
    const calls: string[] = []
    const sdk = spyOn(client, 'getShipload').mockResolvedValue({
        influence: {
            getBuildings: async (coords: {x: bigint}) => {
                calls.push(String(coords.x))
                return lookup(coords)
            },
        },
    } as never)
    const jobs = [
        {id: '9007199254740995', owner: 'alice', completes_at: {toDate: () => new Date(0)}},
        {id: '2', owner: 'bob', completes_at: {toDate: () => new Date(0)}},
        {id: '3', owner: 'alice', completes_at: {toDate: () => new Date('2999-01-01')}},
    ]
    const read = spyOn(server, 'readonly').mockImplementation((async (name: string) =>
        name === 'getentities' ? ships : {jobs}) as never)
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
        resetRegistryForTesting()
        resetCoordRegistryForTesting()
        await build().parseAsync(['ships', 'alice.', '--attention', '--json'], {from: 'user'})
        const rows = JSON.parse(String(log.mock.calls[0][0]))
        for (const row of rows.slice(0, 2)) {
            expect(
                row.reasons.find((reason: {code: string}) => reason.code === 'workshop_jobs_ready')
                    .job_ids
            ).toEqual(['9007199254740995'])
        }
        expect(
            rows[2].reasons.some((reason: {code: string}) => reason.code === 'workshop_jobs_ready')
        ).toBe(false)
        expect(calls).toEqual(['0', '5'])
        expect(read).toHaveBeenCalledTimes(2)
    } finally {
        read.mockRestore()
        sdk.mockRestore()
        log.mockRestore()
        resetRegistryForTesting()
        resetCoordRegistryForTesting()
    }
})

test('empty slots are listed separately and read errors propagate', async () => {
    const row = ship('14', [], [{type: 1}, {type: 1}])
    const read = spyOn(server, 'readonly').mockResolvedValue([row] as never)
    const sdk = spyOn(client, 'getShipload').mockResolvedValue({
        influence: {getBuildings: async () => []},
    } as never)
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
        resetRegistryForTesting()
        resetCoordRegistryForTesting()
        await build().parseAsync(['ships', 'alice', '--attention', '--json'], {from: 'user'})
        const rows = JSON.parse(String(log.mock.calls[0][0]))
        expect(rows[0].reasons.map((reason: {label: string}) => reason.label)).toEqual([
            'Idle and empty',
            'Empty module slot 0',
            'Empty module slot 1',
        ])
        expect(rows[0].reasons[1].hint).toContain('addmodule 0 <module-item-id>:<stack-id>')
        resetRegistryForTesting()
        resetCoordRegistryForTesting()
        const error = new Error('read failed')
        read.mockRejectedValue(error as never)
        await expect(
            build().parseAsync(['ships', 'alice', '--attention'], {from: 'user'})
        ).rejects.toBe(error)
    } finally {
        read.mockRestore()
        sdk.mockRestore()
        log.mockRestore()
        resetRegistryForTesting()
        resetCoordRegistryForTesting()
    }
})

test('completed tasks appear as a resolve reason', async () => {
    const row = ship('15', [])
    row.lanes = [
        ServerTypes.lane.from({
            lane_key: 0,
            schedule: {
                started: '2020-01-01T00:00:00.000',
                tasks: [
                    {type: TaskType.GATHER, duration: 1, cancelable: 0, cargo: [], couplings: []},
                ],
            },
        }),
    ]
    const read = spyOn(server, 'readonly').mockResolvedValue([row] as never)
    const sdk = spyOn(client, 'getShipload').mockResolvedValue({
        influence: {getBuildings: async () => []},
    } as never)
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
        resetRegistryForTesting()
        resetCoordRegistryForTesting()
        await build().parseAsync(['ships', 'alice', '--attention', '--json'], {from: 'user'})
        const rows = JSON.parse(String(log.mock.calls[0][0]))
        expect(
            rows[0].reasons.some(
                (reason: {label: string}) => reason.label === 'Tasks ready to resolve'
            )
        ).toBe(true)
    } finally {
        read.mockRestore()
        sdk.mockRestore()
        log.mockRestore()
        resetRegistryForTesting()
        resetCoordRegistryForTesting()
    }
})

test('Workshop text limits displayed job ids while JSON retains them', async () => {
    const jobs = ['101', '102', '103', '104', '105'].map((id) => ({
        id,
        owner: 'alice',
        completes_at: {toDate: () => new Date(0)},
    }))
    const read = spyOn(server, 'readonly').mockImplementation((async (name: string) =>
        name === 'getentities' ? [ship('11', [])] : {jobs}) as never)
    const sdk = spyOn(client, 'getShipload').mockResolvedValue({
        influence: {getBuildings: async () => [{building: CIVIC_WORKSHOP, entityId: 8n}]},
    } as never)
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
        resetRegistryForTesting()
        resetCoordRegistryForTesting()
        await build().parseAsync(['ships', 'alice', '--attention'], {from: 'user'})
        expect(String(log.mock.calls[0][0])).toContain(
            '5 Workshop jobs ready to claim (101, 102, 103, +2 more). Run shiploadcli ship 11 claimcraft --all'
        )
        resetRegistryForTesting()
        resetCoordRegistryForTesting()
        await build().parseAsync(['ships', 'alice', '--attention', '--json'], {from: 'user'})
        const rows = JSON.parse(String(log.mock.calls[1][0]))
        expect(
            rows[0].reasons.find((reason: {code: string}) => reason.code === 'workshop_jobs_ready')
                .job_ids
        ).toEqual(['101', '102', '103', '104', '105'])
    } finally {
        read.mockRestore()
        sdk.mockRestore()
        log.mockRestore()
        resetRegistryForTesting()
        resetCoordRegistryForTesting()
    }
})

test('attention rejects incompatible list options', async () => {
    resetRegistryForTesting()
    resetCoordRegistryForTesting()
    const program = build()
    const command = program.commands.find((entry) => entry.name() === 'ships')
    command?.exitOverride()
    command?.configureOutput({writeErr: () => {}})
    try {
        await expect(
            program.parseAsync(['ships', 'alice', '--attention', '--all'], {from: 'user'})
        ).rejects.toThrow()
    } finally {
        resetRegistryForTesting()
        resetCoordRegistryForTesting()
    }
})

for (const failingRead of ['getbuildjobs', 'getcraftjobs'] as const) {
    test(`attention propagates ${failingRead} failures after the fleet read`, async () => {
        const row = ship('11', [])
        if (failingRead === 'getbuildjobs')
            row.holds = [
                ServerTypes.hold.from({
                    id: 1,
                    kind: HoldKind.UPGRADE,
                    counterpart: {entity_type: 'builddock', entity_id: 4},
                    until: 0,
                    incoming_mass: 0,
                }),
            ]
        const error = new Error(`${failingRead} failed`)
        const read = spyOn(server, 'readonly').mockImplementation((async (name: string) => {
            if (name === 'getentities') return [row]
            if (name === failingRead) throw error
            throw new Error(`unexpected read ${name}`)
        }) as never)
        const sdk = spyOn(client, 'getShipload').mockResolvedValue({
            influence: {getBuildings: async () => [{building: CIVIC_WORKSHOP, entityId: 8n}]},
        } as never)
        try {
            resetRegistryForTesting()
            resetCoordRegistryForTesting()
            await expect(
                build().parseAsync(['ships', 'alice', '--attention'], {from: 'user'})
            ).rejects.toBe(error)
            expect(read).toHaveBeenCalledTimes(2)
        } finally {
            read.mockRestore()
            sdk.mockRestore()
            resetRegistryForTesting()
            resetCoordRegistryForTesting()
        }
    })
}
