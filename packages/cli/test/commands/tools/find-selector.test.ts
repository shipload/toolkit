import {expect, test} from 'bun:test'
import {build} from '../../../src/cli'
import {resetRegistryForTesting} from '../../../src/lib/entity-scope'
import {resetCoordRegistryForTesting} from '../../../src/lib/coord-scope'

async function run(args: string[]) {
    resetRegistryForTesting()
    resetCoordRegistryForTesting()
    return build()
        .exitOverride()
        .parseAsync(['tools', 'find', ...args], {from: 'user'})
}

test('find rejects a stat outside the selected resource category before reading the chain', async () => {
    await expect(run(['gas', '--best', 'STR', '--entity', 'ship:1'])).rejects.toThrow(
        /VOL.*REA.*THM/
    )
})

test('find ranks every reachable deposit by the selected stat and reports confirmed reserves', async () => {
    const {spyOn} = await import('bun:test')
    const {findServices} = await import('../../../src/commands/tools/find')
    const realCanReach = findServices.canReach
    const mocks = [
        spyOn(findServices, 'snapshot').mockResolvedValue({
            coordinates: {x: 0n, y: 0n},
            lanes: [],
            holds: [],
            cargo: [],
            cargomass: 0n,
            generator: {capacity: 100n, recharge: 1n},
            engines: {drain: 1n, thrust: 1n},
            gatherer_lanes: [{depth: 1000}],
        } as never),
        spyOn(findServices, 'state').mockResolvedValue({
            epoch: 19,
            seed: '0'.repeat(63) + '2',
        } as never),
        spyOn(findServices, 'gameSeed').mockResolvedValue(
            (await import('@wharfkit/antelope')).Checksum256.from('0'.repeat(63) + '1')
        ),
        spyOn(findServices, 'canReach').mockReturnValue(true),
        spyOn(findServices, 'confirm').mockImplementation(
            async (hit) =>
                ({
                    itemId: hit.itemId,
                    reserve: hit.reserve,
                    stats: hit.stats,
                }) as never
        ),
    ]
    let output = ''
    mocks.push(
        spyOn(console, 'log').mockImplementation((value) => {
            output = String(value)
        })
    )
    try {
        const seeds: string[] = []
        await run([
            'gas',
            '--entity',
            'ship:1',
            '--best',
            'vol',
            '--within',
            '6',
            '--json',
            ...seeds,
        ])
        const best = JSON.parse(output)
        await run(['gas', '--entity', 'ship:1', '--within', '6', '--json', ...seeds])
        const near = JSON.parse(output)
        expect(best.hits[0].distance).toBeGreaterThan(near.hits[0].distance)
        expect(best.hits[0].ranked_stat.value).toBeGreaterThan(near.hits[0].stats.stat1)
        expect(best.epoch).toBe(19)
        expect(best.hits.length).toBeGreaterThan(1)
        expect(best.hits[0].ranked_stat.name).toBe('VOL')
        expect(best.hits[0].ranked_stat.value).toBeGreaterThanOrEqual(
            best.hits[1].ranked_stat.value
        )
        expect(best.hits[0].reserve_basis).toBe('chain-confirmed remaining')
        expect(best.hits.every((h: {distance: number}) => h.distance <= 6)).toBe(true)
        expect(best.hits[0].item_name).toBeTruthy()
        await run(['GAS:best(Volatility)', '--entity', 'ship:1', '--within', '6', '--json'])
        expect(JSON.parse(output).hits[0]).toEqual(best.hits[0])
        await run([
            'gas',
            '--entity',
            'ship:1',
            '--within',
            '6',
            '--json',
            '--epoch-seed',
            '0'.repeat(63) + '2',
        ])
        expect(JSON.parse(output).hits[0].reserve_basis).toBe('derived initial')
        expect(JSON.parse(output).epoch).toBeNull()
        await run([
            'gas',
            '--entity',
            'ship:1',
            '--best',
            'VOL',
            '--within',
            '30',
            '--max-results',
            '10000',
            '--json',
        ])
        const ranked = JSON.parse(output).hits as {
            x: number
            y: number
            stratum_index: number
            distance: number
            ranked_stat: {value: number}
        }[]
        const ties = ranked.filter(
            (h, i) => i > 0 && ranked[i - 1].ranked_stat.value === h.ranked_stat.value
        )
        expect(ties.length).toBeGreaterThan(0)
        for (let i = 1; i < ranked.length; i++) {
            const a = ranked[i - 1]
            const b = ranked[i]
            if (a.ranked_stat.value !== b.ranked_stat.value) continue
            expect(
                a.distance - b.distance ||
                    a.x - b.x ||
                    a.y - b.y ||
                    a.stratum_index - b.stratum_index
            ).toBeLessThanOrEqual(0)
        }
        ;(findServices.snapshot as any).mockResolvedValue({
            coordinates: {x: 0n, y: 0n},
            lanes: [],
            holds: [],
            cargo: [],
            cargomass: 0n,
            generator: {capacity: 100n, recharge: 1n},
            engines: {drain: 1n, thrust: 1n},
            gatherer_lanes: [{depth: 600}],
        })
        await run(['gas', '--entity', 'ship:1', '--within', '6', '--json'])
        const shallowHits = JSON.parse(output).hits
        expect(shallowHits.length).toBeGreaterThan(0)
        expect(shallowHits.every((h: {stratum_index: number}) => h.stratum_index <= 600)).toBe(true)
        ;(findServices.snapshot as any).mockResolvedValue({
            coordinates: {x: 0n, y: 0n},
            lanes: [],
            holds: [],
            cargo: [],
            cargomass: 0n,
            generator: {capacity: 100n, recharge: 1n},
            engines: {drain: 1n, thrust: 1n},
            gatherer_lanes: [{depth: 1000}],
        })
        ;(findServices.canReach as any).mockImplementation(realCanReach)
        ;(findServices.snapshot as any).mockResolvedValue({
            coordinates: {x: 0n, y: 0n},
            lanes: [],
            holds: [],
            cargo: [],
            cargomass: 0n,
            generator: {capacity: 1n, recharge: 1n},
            engines: {drain: 100n, thrust: 1n},
            gatherer_lanes: [{depth: 1000}],
        })
        await run(['gas', '--entity', 'ship:1', '--within', '6', '--json'])
        expect(JSON.parse(output).hits).toEqual([])
        ;(findServices.snapshot as any).mockResolvedValue({
            coordinates: {x: 0n, y: 0n},
            lanes: [],
            holds: [],
            cargo: [],
            cargomass: 0n,
            generator: {capacity: 100n, recharge: 1n},
            engines: {drain: 1n, thrust: 1n},
            gatherer_lanes: [{depth: 1000}],
        })
        ;(findServices.canReach as any).mockImplementation(
            (_seed: unknown, _origin: unknown, dest: {x: number; y: number}) =>
                dest.x !== -1 || dest.y !== -3
        )
        ;(findServices.confirm as any).mockImplementation(
            async (hit: {coord: {x: number; y: number}; itemId: number; reserve: number}) => ({
                itemId: hit.itemId,
                reserve: hit.coord.x === 3 && hit.coord.y === 0 ? 0 : hit.reserve,
                stats: (hit as any).stats,
            })
        )
        await run(['gas', '--entity', 'ship:1', '--within', '6', '--json'])
        const filtered = JSON.parse(output).hits
        expect(filtered.length).toBeGreaterThan(0)
        expect(
            filtered.every(
                (h: {x: number; y: number}) =>
                    (h.x !== -1 || h.y !== -3) && (h.x !== 3 || h.y !== 0)
            )
        ).toBe(true)
    } finally {
        for (const mock of mocks) mock.mockRestore()
    }
})

test('numeric find accepts hexadecimal ids and does not require an engine', async () => {
    const {spyOn} = await import('bun:test')
    const {findServices} = await import('../../../src/commands/tools/find')
    let output = ''
    const seed1 = `${'0'.repeat(63)}1`
    const seed2 = `${'0'.repeat(63)}2`
    const mocks = [
        spyOn(findServices, 'snapshot').mockResolvedValue({
            coordinates: {x: 0n, y: 0n},
            lanes: [],
            holds: [],
            cargo: [],
            cargomass: 0n,
            gatherer_lanes: [],
        } as never),
        spyOn(console, 'log').mockImplementation((value) => {
            output = String(value)
        }),
    ]
    try {
        await run([
            '0x12d',
            '--entity',
            'warehouse:1',
            '--radius',
            '6',
            '--max-results',
            '2',
            '--json',
            '--game-seed',
            seed1,
            '--epoch-seed',
            seed2,
        ])
        const result = JSON.parse(output)
        expect(Object.keys(result)).toEqual([
            'resource_id',
            'entity',
            'origin',
            'depth',
            'depth_filter_skipped',
            'radius',
            'hits',
        ])
        expect(result).toEqual({
            resource_id: 301,
            entity: 'warehouse:1',
            origin: {x: 0, y: 0},
            depth: null,
            depth_filter_skipped:
                'warehouse:1 has no gatherer module, so the depth filter is skipped',
            radius: 6,
            hits: [
                {
                    x: -1,
                    y: -3,
                    stratum_index: 541,
                    item_id: 301,
                    reserve: 795180,
                    richness: 526,
                    distance: 3,
                    stats: {stat1: 357, stat2: 603, stat3: 156},
                    quality: 372,
                    seed: '5853185531063546255',
                },
                {
                    x: -1,
                    y: -3,
                    stratum_index: 892,
                    item_id: 301,
                    reserve: 135380,
                    richness: 330,
                    distance: 3,
                    stats: {stat1: 226, stat2: 217, stat3: 240},
                    quality: 228,
                    seed: '7036420917930876695',
                },
            ],
        })
        ;(findServices.snapshot as any).mockResolvedValue({
            coordinates: {x: 0n, y: 0n},
            lanes: [],
            holds: [],
            cargo: [],
            cargomass: 0n,
            gatherer_lanes: [{depth: 1000}],
            generator: {capacity: 100n},
            engines: {drain: 1n},
        })
        await run([
            '301',
            '--entity',
            'ship:1',
            '--radius',
            '6',
            '--max-results',
            '2',
            '--json',
            '--game-seed',
            seed1,
            '--epoch-seed',
            seed2,
        ])
        expect(JSON.parse(output)).toEqual({
            resource_id: 301,
            entity: 'ship:1',
            origin: {x: 0, y: 0},
            depth: 1000,
            radius: 6,
            hits: result.hits,
        })
        await run([
            '301',
            '--entity',
            'ship:1',
            '--radius',
            '6',
            '--max-results',
            '2',
            '--game-seed',
            seed1,
            '--epoch-seed',
            seed2,
        ])
        expect(output).toBe(
            [
                'Nearest reachable Gas for ship:1 (2):',
                '  origin (0, 0), gatherer depth 1000, radius 6',
                '  reserves are as of epoch start; gathering this epoch may have drawn them down',
                '',
                '  Idx  Coord     Item  Reserve  Rich  Stats                        Q    Dist',
                '  541  (-1, -3)  Gas   795180   526   VOL 357 / REA 603 / THM 156  372  3',
                '  892  (-1, -3)  Gas   135380   330   VOL 226 / REA 217 / THM 240  228  3',
            ].join('\n')
        )
        expect(result.resource_id).toBe(301)
        expect(result.entity).toBe('warehouse:1')
        expect(result.hits.length).toBeGreaterThan(0)
        expect(Object.keys(result.hits[0])).toEqual([
            'x',
            'y',
            'stratum_index',
            'item_id',
            'reserve',
            'richness',
            'distance',
            'stats',
            'quality',
            'seed',
        ])
    } finally {
        for (const mock of mocks) mock.mockRestore()
    }
})

test('find checks each stratum on chain in rank order', async () => {
    const {spyOn} = await import('bun:test')
    const {Checksum256} = await import('@wharfkit/antelope')
    const {findServices} = await import('../../../src/commands/tools/find')
    const {server} = await import('../../../src/lib/client')
    const calls: {action: string; x: number; y: number; stratum?: number}[] = []
    let output = ''
    const mocks = [
        spyOn(findServices, 'snapshot').mockResolvedValue({
            coordinates: {x: 0n, y: 0n},
            lanes: [],
            holds: [],
            cargo: [],
            cargomass: 0n,
            generator: {capacity: 100n},
            engines: {drain: 1n},
            gatherer_lanes: [{depth: 1000}],
        } as never),
        spyOn(findServices, 'state').mockResolvedValue({
            epoch: 19,
            seed: `${'0'.repeat(63)}2`,
        } as never),
        spyOn(findServices, 'gameSeed').mockResolvedValue(Checksum256.from(`${'0'.repeat(63)}1`)),
        spyOn(findServices, 'canReach').mockReturnValue(true),
        spyOn(server, 'readonly').mockImplementation(async (action, args) => {
            const coord = args as {x: number; y: number; stratum?: number}
            calls.push({action: String(action), ...coord})
            if (String(action) === 'getreserves') return [] as never
            return {
                stratum: {item_id: 301, reserve: coord.stratum === 541 ? 0 : 42},
                stats:
                    coord.stratum === 541
                        ? {stat1: 357, stat2: 603, stat3: 156}
                        : {stat1: 226, stat2: 217, stat3: 240},
            } as never
        }),
        spyOn(console, 'log').mockImplementation((value) => {
            output = String(value)
        }),
    ]
    try {
        await run([
            'gas',
            '--entity',
            'ship:1',
            '--best',
            'VOL',
            '--within',
            '6',
            '--max-results',
            '1',
            '--json',
        ])
        expect(JSON.parse(output).hits[0]).toMatchObject({
            x: -1,
            y: -3,
            stratum_index: 892,
            reserve: 42,
        })
        expect(
            calls.filter((call) => call.action === 'getstratum').map((call) => call.stratum)
        ).toEqual([541, 892])
    } finally {
        for (const mock of mocks) mock.mockRestore()
    }
})

test('find confirms both ranked strata at one location', async () => {
    const {spyOn} = await import('bun:test')
    const {Checksum256} = await import('@wharfkit/antelope')
    const {findServices} = await import('../../../src/commands/tools/find')
    let output = ''
    const mocks = [
        spyOn(findServices, 'snapshot').mockResolvedValue({
            coordinates: {x: 0n, y: 0n},
            lanes: [],
            holds: [],
            cargo: [],
            cargomass: 0n,
            generator: {capacity: 100n},
            engines: {drain: 1n},
            gatherer_lanes: [{depth: 1000}],
        } as never),
        spyOn(findServices, 'state').mockResolvedValue({
            epoch: 19,
            seed: `${'0'.repeat(63)}2`,
        } as never),
        spyOn(findServices, 'gameSeed').mockResolvedValue(Checksum256.from(`${'0'.repeat(63)}1`)),
        spyOn(findServices, 'canReach').mockReturnValue(true),
        spyOn(findServices, 'confirm').mockImplementation(
            async (hit) => ({itemId: hit.itemId, reserve: hit.reserve, stats: hit.stats}) as never
        ),
        spyOn(console, 'log').mockImplementation((value) => {
            output = String(value)
        }),
    ]
    try {
        await run([
            'gas',
            '--entity',
            'ship:1',
            '--best',
            'VOL',
            '--within',
            '6',
            '--max-results',
            '2',
            '--json',
        ])
        expect(
            JSON.parse(output).hits.map((h: {stratum_index: number}) => h.stratum_index)
        ).toEqual([541, 892])
    } finally {
        mocks.forEach((m) => {
            m.mockRestore()
        })
    }
})

async function finderFixture() {
    const {spyOn} = await import('bun:test')
    const {Checksum256} = await import('@wharfkit/antelope')
    const {findServices} = await import('../../../src/commands/tools/find')
    let output = ''
    const state = spyOn(findServices, 'state').mockResolvedValue({
        epoch: 19,
        seed: `${'0'.repeat(63)}2`,
    } as never)
    const confirm = spyOn(findServices, 'confirm').mockImplementation(async (hit) => ({
        itemId: hit.itemId,
        reserve: hit.reserve,
        stats: hit.stats,
    }))
    const mocks = [
        state,
        confirm,
        spyOn(findServices, 'snapshot').mockResolvedValue({
            coordinates: {x: 0n, y: 0n},
            lanes: [],
            holds: [],
            cargo: [],
            cargomass: 0n,
            generator: {capacity: 100n},
            engines: {drain: 1n},
            gatherer_lanes: [{depth: 1000}],
        } as never),
        spyOn(findServices, 'gameSeed').mockResolvedValue(Checksum256.from(`${'0'.repeat(63)}1`)),
        spyOn(findServices, 'canReach').mockReturnValue(true),
        spyOn(console, 'log').mockImplementation((value) => {
            output = String(value)
        }),
    ]
    return {
        state,
        confirm,
        output: () => output,
        cleanup: () => {
            for (const mock of mocks) mock.mockRestore()
        },
    }
}

test('numeric selectors retain their numeric id with new options', async () => {
    const f = await finderFixture()
    try {
        await run(['+301', '--entity', 'ship:1', '--best', 'VOL', '--within', '6', '--json'])
        expect(JSON.parse(f.output()).resource_id).toBe(301)
    } finally {
        f.cleanup()
    }
})

test('find stops after three confirmation reads per requested hit and reports the bound', async () => {
    const f = await finderFixture()
    f.confirm.mockImplementation(async (hit) => ({
        itemId: hit.itemId,
        reserve: 0,
        stats: hit.stats,
    }))
    try {
        await run([
            'gas',
            '--entity',
            'ship:1',
            '--best',
            'VOL',
            '--within',
            '6',
            '--max-results',
            '1',
            '--json',
        ])
        expect(f.confirm).toHaveBeenCalledTimes(3)
        expect(JSON.parse(f.output())).toMatchObject({confirmation_limit_reached: true, hits: []})
        f.confirm.mockClear()
        await run([
            'gas',
            '--entity',
            'ship:1',
            '--best',
            'VOL',
            '--within',
            '6',
            '--max-results',
            '1',
        ])
        expect(f.output()).toContain('Search stopped after 3 confirmation reads.')
        expect(f.confirm).toHaveBeenCalledTimes(3)
    } finally {
        f.cleanup()
    }
})

for (const mismatch of ['item', 'stat1', 'stat2', 'stat3'] as const) {
    test(`find retries after a chain ${mismatch} mismatch`, async () => {
        const f = await finderFixture()
        f.state
            .mockResolvedValueOnce({epoch: 19, seed: `${'0'.repeat(63)}2`} as never)
            .mockResolvedValue({epoch: 20, seed: `${'0'.repeat(63)}3`} as never)
        f.confirm.mockImplementationOnce(async (hit) => ({
            itemId: mismatch === 'item' ? 0 : hit.itemId,
            reserve: hit.reserve,
            stats: {
                ...hit.stats,
                ...(mismatch === 'item' ? {} : {[mismatch]: hit.stats[mismatch] + 1}),
            },
        }))
        try {
            await run([
                'gas',
                '--entity',
                'ship:1',
                '--best',
                'VOL',
                '--within',
                '6',
                '--max-results',
                '1',
                '--json',
            ])
            expect(JSON.parse(f.output()).epoch).toBe(20)
            expect(f.state).toHaveBeenCalledTimes(2)
            expect(f.confirm.mock.calls.length).toBeGreaterThan(1)
        } finally {
            f.cleanup()
        }
    })
}

test('find refuses a second chain mismatch without exceeding its read budget', async () => {
    const f = await finderFixture()
    f.confirm.mockImplementation(async (hit) => ({
        itemId: 0,
        reserve: hit.reserve,
        stats: hit.stats,
    }))
    try {
        await expect(
            run([
                'gas',
                '--entity',
                'ship:1',
                '--best',
                'VOL',
                '--within',
                '6',
                '--max-results',
                '1',
                '--json',
            ])
        ).rejects.toThrow('Deposit changed again')
        expect(f.confirm).toHaveBeenCalledTimes(2)
    } finally {
        f.cleanup()
    }
})
