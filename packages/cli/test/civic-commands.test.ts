import {expect, spyOn, test} from 'bun:test'
import {
    getLocationType,
    HoldKind,
    LocationType,
    PlatformContract,
    ServerContract,
    ServerTypes,
    Shipload,
    TaskType,
} from '@shipload/sdk'
import {Checksum256, PrivateKey, TimePoint, UInt64} from '@wharfkit/antelope'
import {Session} from '@wharfkit/session'
import {Chains} from '@wharfkit/common'
import {build} from '../src/cli'
import * as client from '../src/lib/client'
import * as config from '../src/lib/config'
import * as sessions from '../src/lib/session'
import * as snapshots from '../src/lib/snapshot'
import * as link from '../src/lib/auth/signing-link'
import {resetRegistryForTesting} from '../src/lib/entity-scope'
import {resetCoordRegistryForTesting} from '../src/lib/coord-scope'

const id = 9007199254740993n
const stack = 9007199254740995n
const seed = Checksum256.from('00'.repeat(32))
let x = 0n
while (getLocationType(seed, {x, y: 0n}) !== LocationType.PLANET) x++
const location = {x, y: 0n}
const cargo = ServerTypes.cargo_item.from({item_id: 101, stats: stack, quantity: 10, modules: []})
const started = new Date(Date.now() + 60000).toISOString().slice(0, 23)
const entity = ServerTypes.entity_info.from({
    projected_at: 0,
    type: 'ship',
    id,
    owner: 'alice',
    entity_name: '',
    coordinates: {...location, z: 0},
    item_id: 10210,
    cargomass: 0,
    cargo: [],
    modules: [],
    capacity: 1000,
    gatherer_lanes: [],
    crafter_lanes: [],
    builder_lanes: [],
    loader_lanes: [],
    holds: [],
    lanes: [
        {
            lane_key: 0,
            schedule: {
                started,
                tasks: [
                    {
                        type: TaskType.GATHER,
                        duration: 60,
                        cancelable: 0,
                        cargo: [cargo],
                        couplings: [],
                    },
                ],
            },
        },
    ],
})
const snapshot = snapshots.entityInfoToSnapshot(entity)
const sl = new Shipload(Chains.Jungle4)

function program() {
    resetRegistryForTesting()
    resetCoordRegistryForTesting()
    return build()
}

test('registered civic, found and contribute commands use the SDK and hand off restricted signatures', async () => {
    const spies = [
        spyOn(config, 'assertPlayerConfigExists').mockImplementation(() => {}),
        spyOn(config, 'loadConfiguredActor').mockReturnValue(undefined),
        spyOn(config, 'loadConfig').mockReturnValue({
            actor: 'alice',
            permission: 'owner',
            privateKey: String(PrivateKey.generate('K1')),
            gameContract: 'eon.shipload',
            platformContract: 'nex.shipload',
        } as never),
        spyOn(sessions, 'getAccountName').mockReturnValue('alice'),
        spyOn(client, 'getShipload').mockResolvedValue(sl),
        spyOn(client, 'getGameSeed').mockResolvedValue(seed),
        spyOn(snapshots, 'getEntitySnapshot').mockResolvedValue(snapshot),
        spyOn(snapshots, 'getEntityRow').mockResolvedValue({coordinates: location} as never),
        spyOn(sl.influence, 'isFounded').mockResolvedValue(false),
        spyOn(sl.influence, 'getCharter').mockResolvedValue({
            epoch: 12,
            settling: false,
            buildable: false,
            queue: [],
            built: [],
        } as never),
        spyOn(sl.influence, 'getBuildings').mockResolvedValue([]),
    ]
    const logs: string[] = []
    const log = spyOn(console, 'log').mockImplementation((...parts) => {
        logs.push(parts.join(' '))
    })
    const submit = spyOn(Session.prototype, 'transact').mockImplementation((async (args: {
        actions?: {name: unknown; account: unknown}[]
    }) => ({
        response: {
            transaction_id: 'test',
            processed: {
                action_traces: (args.actions ?? []).map((action) => ({
                    return_value_data:
                        String(action.name) === 'contribute' &&
                        String(action.account) === 'eon.shipload'
                            ? {
                                  entities: [
                                      {
                                          entity_id: String(id),
                                          entity_type: 'ship',
                                          task_count: 1,
                                          schedule_started: '2026-01-01T00:00:00.000',
                                      },
                                  ],
                              }
                            : undefined,
                })),
            },
        },
    })) as never)
    try {
        await program().parseAsync(['location', String(x), '0', 'civic', '--json'], {from: 'user'})
        expect(JSON.parse(logs.at(-1) ?? '')).toMatchObject({
            founded: false,
            locationType: 'Planet',
            epoch: 12,
        })
        let nonPlanet = 0n
        while (getLocationType(seed, {x: nonPlanet, y: 0n}) === LocationType.PLANET) nonPlanet++
        await program().parseAsync(['location', String(nonPlanet), '0', 'civic', '--json'], {
            from: 'user',
        })
        expect(JSON.parse(logs.at(-1) ?? '').foundingRequirement).toBe('Founding needs a planet.')
        await program().parseAsync(['ship', String(id), 'found', String(x), '0'], {from: 'user'})
        const found = submit.mock.calls.at(-1)?.[0].actions?.[0]
        expect(String(found?.name)).toBe('found')
        expect(String(found?.decodeData(ServerContract.abi).entity_id)).toBe(String(id))
        const landed = {
            ...snapshot,
            lanes: [
                {
                    lane_key: UInt64.from(0),
                    schedule: {
                        started: TimePoint.fromMilliseconds(Date.UTC(2020, 0, 1)),
                        tasks: [
                            ServerTypes.task.from({
                                type: TaskType.TRAVEL,
                                duration: 2,
                                cancelable: 0,
                                coordinates: location,
                                cargo: [],
                                couplings: [],
                            }),
                        ],
                    },
                },
            ],
        } as never
        spies[6].mockResolvedValue(landed)
        spies[7].mockResolvedValue({coordinates: {x: x + 1n, y: 0n}} as never)
        await program().parseAsync(['ship', String(id), 'found', String(x), '0'], {from: 'user'})
        expect(submit.mock.calls.at(-1)?.[0].actions?.map((a) => String(a.name))).toEqual([
            'resolve',
            'found',
        ])
        await program().parseAsync(['ship', String(id), 'found', String(x), '0', '--estimate'], {
            from: 'user',
        })
        expect(logs.at(-1)).toContain('eon.shipload::resolve, eon.shipload::found')
        spies[6].mockResolvedValue(snapshot)
        spies[7].mockResolvedValue({coordinates: location} as never)
        spies[8].mockResolvedValue(true)
        await program().parseAsync(
            ['ship', String(id), 'contribute', String(x), '0', `101:${stack}:4`],
            {from: 'user'}
        )
        const hold = ServerTypes.hold.from({
            id: 7,
            kind: HoldKind.PUSH,
            counterpart: {entity_type: 'ship', entity_id: 5},
            until: started,
            incoming_mass: 100,
        })
        const incoming = {...snapshot, cargo: [], lanes: [], holds: [hold]}
        const sender = {
            lanes: [
                ServerTypes.lane.from({
                    lane_key: 0,
                    schedule: {
                        started,
                        tasks: [
                            {
                                type: TaskType.UNLOAD,
                                duration: 60,
                                cancelable: 0,
                                cargo: [cargo],
                                couplings: [
                                    {
                                        kind: HoldKind.PUSH,
                                        hold: 7,
                                        counterpart: {entity_type: 'ship', entity_id: id},
                                    },
                                ],
                            },
                        ],
                    },
                }),
            ],
        }
        spies[6].mockResolvedValue(incoming)
        spies[7].mockImplementation(async (entityId) =>
            entityId === 5n ? (sender as never) : ({coordinates: location} as never)
        )
        await program().parseAsync(
            ['ship', String(id), 'contribute', String(x), '0', `101:${stack}:4`],
            {from: 'user'}
        )
        const incomingActions = submit.mock.calls.at(-1)?.[0].actions ?? []
        expect(String(incomingActions[2].decodeData(ServerContract.abi).bundle[0].stats)).toBe(
            String(stack)
        )
        const warnings: string[] = []
        const warn = spyOn(console, 'error').mockImplementation((...parts) => {
            warnings.push(parts.join(' '))
        })
        try {
            spies[7].mockRejectedValue(new Error('counterpart unavailable'))
            await program().parseAsync(
                ['ship', String(id), 'contribute', String(x), '0', `101:${stack}:4`],
                {from: 'user'}
            )
            expect(warnings.join(' ')).toContain(`Stack 101:${stack}: wanted 4, held 0`)
            expect(submit.mock.calls.at(-1)?.[0].actions?.map((a) => String(a.name))).toEqual([
                'naturalize',
                'contribute',
                'contribute',
            ])
        } finally {
            warn.mockRestore()
        }
        spies[6].mockResolvedValue(snapshot)
        spies[7].mockResolvedValue({coordinates: location} as never)
        const actions = submit.mock.calls.at(-1)?.[0].actions ?? []
        expect(logs.join('\n')).toContain(`ship ${id}: queued 1 task`)
        expect(actions.map((a) => String(a.name))).toEqual([
            'naturalize',
            'contribute',
            'contribute',
        ])
        expect(actions.map((a) => a.authorization.map(String))).toEqual([
            ['alice@owner'],
            ['alice@owner'],
            ['alice@owner'],
        ])
        const platform = actions[1].decodeData(PlatformContract.abi)
        const server = actions[2].decodeData(ServerContract.abi)
        for (const payload of [platform, server]) {
            expect(String(payload.entity_id)).toBe(String(id))
            expect(String(payload.x)).toBe(String(x))
            expect(String(payload.bundle[0].stats)).toBe(String(stack))
            expect(Number(payload.bundle[0].item_id)).toBe(101)
            expect(Number(payload.bundle[0].quantity)).toBe(4)
        }
        expect(String(platform.game)).toBe('eon.shipload')
        expect(String(platform.player)).toBe('alice')
        expect(String(server.player)).toBe('alice')
        expect(String(platform.y)).toBe('0')
        expect(String(server.y)).toBe('0')
        expect(platform.bundle).toHaveLength(1)
        expect(server.bundle).toHaveLength(1)
        const naturalize = actions[0].decodeData(ServerContract.abi)
        expect(String(naturalize.player)).toBe('alice')
        expect(String(naturalize.x)).toBe(String(x))
        expect(String(naturalize.y)).toBe('0')
        const exit = spyOn(process, 'exit').mockImplementation(() => {
            throw new Error('exit')
        })
        const errors: string[] = []
        const error = spyOn(console, 'error').mockImplementation((...parts) => {
            errors.push(parts.join(' '))
        })
        try {
            spies[9].mockResolvedValue({epoch: 12, settling: true, queue: [], built: []} as never)
            await expect(
                program().parseAsync(
                    ['ship', String(id), 'contribute', String(x), '0', `101:${stack}:4`],
                    {from: 'user'}
                )
            ).rejects.toThrow('exit')
            expect(errors.join(' ')).toContain('settling')
            spies[9].mockResolvedValue({epoch: 12, settling: false, queue: [], built: []} as never)
            spies[6].mockResolvedValue({...snapshot, capacity: 0n})
            await expect(
                program().parseAsync(
                    ['ship', String(id), 'contribute', String(x), '0', `101:${stack}:4`],
                    {from: 'user'}
                )
            ).rejects.toThrow('exit')
            expect(errors.join(' ')).toContain('no cargo storage capacity')
            spies[6].mockResolvedValue(snapshot)
            await expect(
                program().parseAsync(
                    ['ship', String(id), 'contribute', String(x), '0', `101:${stack}:11`],
                    {from: 'user'}
                )
            ).rejects.toThrow('exit')
            expect(errors.join(' ')).toContain(`wanted 11, held 10`)
        } finally {
            exit.mockRestore()
            error.mockRestore()
        }
        spies[2].mockReturnValue({
            actor: 'alice',
            permission: 'shipload',
            platformPermission: 'shipload',
            gameContract: 'eon.shipload',
            platformContract: 'nex.shipload',
            atomicAssetsContract: 'atomicassets',
        } as never)
        const handoff = spyOn(link, 'buildSigningLink').mockResolvedValue({
            url: 'https://example.test/sign',
            summary: [],
        })
        try {
            await program().parseAsync(
                ['ship', String(id), 'contribute', String(x), '0', `101:${stack}:4`],
                {from: 'user'}
            )
            expect(handoff).toHaveBeenCalledTimes(1)
            expect(logs.join('\n')).toContain('https://example.test/sign')
            const linked = handoff.mock.calls[0][1]
            expect(linked.map((a) => a.authorization.map(String))).toEqual([
                ['alice@active'],
                ['alice@active'],
                ['alice@active'],
            ])
        } finally {
            handoff.mockRestore()
        }
    } finally {
        submit.mockRestore()
        log.mockRestore()
        for (const spy of spies) spy.mockRestore()
        resetRegistryForTesting()
        resetCoordRegistryForTesting()
    }
})
