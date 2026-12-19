import {expect, spyOn, test} from 'bun:test'
import {Checksum256} from '@wharfkit/antelope'
import {build} from '../../../src/cli'
import {resetRegistryForTesting} from '../../../src/lib/entity-scope'
import {resetCoordRegistryForTesting} from '../../../src/lib/coord-scope'
import {routeServices} from '../../../src/commands/route'
import {findServices} from '../../../src/commands/tools/find'

const seed = Checksum256.from(`${'0'.repeat(63)}1`)
const epochSeed = Checksum256.from(`${'0'.repeat(63)}2`)

async function command(args: string[]) {
    resetRegistryForTesting()
    resetCoordRegistryForTesting()
    const program = build().exitOverride()
    await program.parseAsync(['route', ...args], {from: 'user'})
}

function fixture() {
    const output: string[] = []
    const actions = {
        travelplan: (...args: unknown[]) => ({name: 'travelplan', args}),
        gatherplan: (...args: unknown[]) => ({name: 'gatherplan', args}),
    }
    const state = spyOn(findServices, 'state').mockResolvedValue({
        epoch: 19,
        seed: epochSeed,
    } as never)
    const confirmation = spyOn(findServices, 'confirm').mockImplementation(
        async (hit) => ({itemId: hit.itemId, reserve: hit.reserve, stats: hit.stats}) as never
    )
    const preflight = spyOn(routeServices, 'preflight').mockResolvedValue(undefined)
    const send = spyOn(routeServices, 'send').mockResolvedValue({} as never)
    const mocks = [
        spyOn(routeServices, 'gameSeed').mockResolvedValue(seed),
        spyOn(routeServices, 'snapshot').mockResolvedValue({
            coordinates: {x: 0n, y: 0n},
            lanes: [],
            holds: [],
            cargo: [],
            cargomass: 0n,
            generator: {capacity: 100n, recharge: 1n},
            engines: {drain: 1n, thrust: 1n},
            gatherer_lanes: [{depth: 1000}],
        } as never),
        spyOn(routeServices, 'refreshState').mockResolvedValue(undefined),
        preflight,
        send,
        spyOn(routeServices, 'shipload').mockResolvedValue({actions} as never),
        spyOn(routeServices, 'travel').mockResolvedValue({energy_cost: 1, duration_s: 1} as never),
        spyOn(routeServices, 'gather').mockResolvedValue({
            feasibility: {ok: true},
            cargo_delta: {},
            duration_s: 1,
        } as never),
        state,
        spyOn(findServices, 'canReach').mockReturnValue(true),
        confirmation,
        spyOn(console, 'log').mockImplementation((value) => {
            output.push(String(value))
        }),
    ]
    return {
        output,
        preflight,
        send,
        state,
        confirmation,
        cleanup: () =>
            mocks.forEach((m) => {
                m.mockRestore()
            }),
    }
}

test('selector route previews a ranked deposit and preflights the selected stratum', async () => {
    const f = fixture()
    try {
        await command(['ship:1', '--gather', 'gas:best(VOL):1', '--within', '6', '--json'])
        const result = JSON.parse(f.output[0])
        expect(result.selection).toMatchObject({
            item_id: 301,
            item_name: 'Gas',
            stratum_index: 541,
            epoch: 19,
            ranked_stat: {name: 'VOL', value: 357},
        })
        expect(result.dest).toEqual({x: -1, y: -3})
        expect(f.preflight.mock.calls[0][0].stratum).toBe(541)
    } finally {
        f.cleanup()
    }
})

test('selector route queues travel and gather actions for the chosen deposit', async () => {
    const f = fixture()
    try {
        await command(['ship:1', '--gather', 'gas:best(VOL):1', '--within', '6', '--queue'])
        const sent = f.send.mock.calls[0][0].actions as unknown as {name: string; args: unknown[]}[]
        expect(sent.map((a) => a.name)).toEqual(['travelplan', 'gatherplan'])
        expect(sent[1].args.slice(2, 4)).toEqual([541, 1])
    } finally {
        f.cleanup()
    }
})

test('numeric route retains its explicit coordinates and stratum', async () => {
    const f = fixture()
    try {
        await command(['-1', '-3', 'ship:1', '--gather', '541:1', '--json'])
        const result = JSON.parse(f.output[0])
        expect(result.dest).toEqual({x: -1, y: -3})
        expect(result.gather.stratum).toBe(541)
        expect(result.selection).toBeUndefined()
    } finally {
        f.cleanup()
    }
})

test('selector route names the selector and radius when no deposit is feasible', async () => {
    const f = fixture()
    try {
        await expect(command(['ship:1', '--gather', 'gas:any:1', '--within', '0'])).rejects.toThrow(
            'No feasible deposit for gas:any within 0 light-years.'
        )
    } finally {
        f.cleanup()
    }
})

test('a rollover before submission selects and preflights again before sending', async () => {
    const f = fixture()
    const nextSeed = Checksum256.from(`${'0'.repeat(63)}3`)
    f.state
        .mockResolvedValueOnce({epoch: 19, seed: epochSeed} as never)
        .mockResolvedValueOnce({epoch: 19, seed: epochSeed} as never)
        .mockResolvedValueOnce({epoch: 20, seed: nextSeed} as never)
        .mockResolvedValue({epoch: 20, seed: nextSeed} as never)
    try {
        await command(['ship:1', '--gather', 'gas:best(VOL):1', '--within', '6', '--queue'])
        expect(f.preflight).toHaveBeenCalledTimes(2)
        expect(f.preflight.mock.calls[1][0].stratum).not.toBe(f.preflight.mock.calls[0][0].stratum)
        const sent = f.send.mock.calls[0][0].actions as unknown as {name: string; args: unknown[]}[]
        expect(sent[1].args[2]).toBe(f.preflight.mock.calls[1][0].stratum)
        expect(f.output.join(' ')).toContain('epoch 20')
    } finally {
        f.cleanup()
    }
})

test('selector route with JSON queues the reported trip', async () => {
    const f = fixture()
    try {
        await command([
            'ship:1',
            '--gather',
            'gas:best(VOL):1',
            '--within',
            '6',
            '--queue',
            '--json',
        ])
        const result = JSON.parse(f.output[0])
        const sent = f.send.mock.calls[0][0].actions as unknown as {args: unknown[]}[]
        expect(sent[1].args[2]).toBe(result.selection.stratum_index)
    } finally {
        f.cleanup()
    }
})

test('a second rollover refuses to send a stale trip', async () => {
    const f = fixture()
    const nextSeed = Checksum256.from(`${'0'.repeat(63)}3`)
    f.state
        .mockResolvedValueOnce({epoch: 19, seed: epochSeed} as never)
        .mockResolvedValueOnce({epoch: 19, seed: epochSeed} as never)
        .mockResolvedValueOnce({epoch: 20, seed: nextSeed} as never)
        .mockResolvedValueOnce({epoch: 20, seed: nextSeed} as never)
        .mockResolvedValueOnce({epoch: 20, seed: nextSeed} as never)
        .mockResolvedValueOnce({epoch: 21, seed: epochSeed} as never)
    try {
        await expect(
            command(['ship:1', '--gather', 'gas:any:1', '--within', '6', '--queue'])
        ).rejects.toThrow('Epoch changed again')
        expect(f.send).not.toHaveBeenCalled()
    } finally {
        f.cleanup()
    }
})

test('an unranked selector reports the selected resource stats', async () => {
    const f = fixture()
    try {
        await command(['ship:1', '--gather', 'gas:any:1', '--within', '6', '--json'])
        const selection = JSON.parse(f.output[0]).selection
        expect(selection.stats).toHaveProperty('VOL')
        expect(selection.stats).toHaveProperty('REA')
        expect(selection.stats).toHaveProperty('THM')
    } finally {
        f.cleanup()
    }
})

test('a selector route requires a ship', async () => {
    const f = fixture()
    try {
        await expect(
            command(['warehouse:1', '--gather', 'gas:any:1', '--within', '6'])
        ).rejects.toThrow('requires one ship')
    } finally {
        f.cleanup()
    }
})

test('selection skips a deposit with insufficient confirmed reserve', async () => {
    const f = fixture()
    try {
        f.confirmation.mockImplementation(async (hit) => ({
            itemId: hit.itemId,
            reserve: hit.stratumIndex === 541 ? 0 : hit.reserve,
            stats: hit.stats,
        }))
        await command(['ship:1', '--gather', 'gas:best(VOL):1', '--within', '6', '--json'])
        expect(JSON.parse(f.output[0]).selection.stratum_index).toBe(892)
    } finally {
        f.cleanup()
    }
})

test('an explicit destination limits selector results to that location', async () => {
    const f = fixture()
    try {
        await command([
            '3',
            '0',
            'ship:1',
            '--gather',
            'gas:best(VOL):1',
            '--within',
            '6',
            '--json',
        ])
        const result = JSON.parse(f.output[0])
        expect(result.dest).toEqual({x: 3, y: 0})
        expect(result.selection.stratum_index).toBe(781)
        await expect(
            command(['0', '0', 'ship:1', '--gather', 'gas:any:1', '--within', '6'])
        ).rejects.toThrow(/gas:any.*\(0, 0\)/)
    } finally {
        f.cleanup()
    }
})

test('numeric route accepts hexadecimal stratum ids', async () => {
    const f = fixture()
    try {
        await command(['-1', '-3', 'ship:1', '--gather', '0x1f0:0x2', '--json'])
        expect(JSON.parse(f.output[0]).gather).toMatchObject({stratum: 496, quantity: 2})
    } finally {
        f.cleanup()
    }
})

test('a rollover before preflight reselects without reading the old stratum', async () => {
    const f = fixture()
    const nextSeed = Checksum256.from(`${'0'.repeat(63)}3`)
    f.state
        .mockResolvedValueOnce({epoch: 19, seed: epochSeed} as never)
        .mockResolvedValueOnce({epoch: 20, seed: nextSeed} as never)
        .mockResolvedValue({epoch: 20, seed: nextSeed} as never)
    f.preflight.mockImplementation(async (opts) => {
        if (opts.stratum === 541) throw new Error('old stratum empty')
    })
    try {
        await command(['ship:1', '--gather', 'gas:best(VOL):1', '--within', '6', '--queue'])
        expect(f.preflight).toHaveBeenCalledTimes(1)
        expect(f.preflight.mock.calls[0][0].stratum).not.toBe(541)
        expect(f.send).toHaveBeenCalledTimes(1)
    } finally {
        f.cleanup()
    }
})

test('an explicit location chooses the next stratum when the best is depleted', async () => {
    const f = fixture()
    try {
        f.confirmation.mockImplementation(async (hit) => ({
            itemId: hit.itemId,
            reserve: hit.stratumIndex === 541 ? 0 : hit.reserve,
            stats: hit.stats,
        }))
        await command([
            '-1',
            '-3',
            'ship:1',
            '--gather',
            'gas:best(VOL):1',
            '--within',
            '6',
            '--json',
        ])
        expect(JSON.parse(f.output[0]).selection.stratum_index).toBe(892)
        expect(f.confirmation).toHaveBeenCalledTimes(2)
    } finally {
        f.cleanup()
    }
})

test('an explicit selector queues travel to the requested coordinates', async () => {
    const f = fixture()
    try {
        await command([
            '3',
            '0',
            'ship:1',
            '--gather',
            'gas:best(VOL):1',
            '--within',
            '6',
            '--queue',
        ])
        const actions = f.send.mock.calls[0][0].actions as unknown as {
            name: string
            args: unknown[]
        }[]
        expect(actions[0].args[1]).toEqual([{x: 3, y: 0}])
        expect(actions[1].args[2]).toBe(781)
    } finally {
        f.cleanup()
    }
})

test('a depleted first confirmation permits the next stratum at the same location', async () => {
    const f = fixture()
    try {
        f.confirmation.mockImplementation(
            async (hit) =>
                ({
                    itemId: hit.itemId,
                    reserve: hit.stratumIndex === 541 ? 0 : hit.reserve,
                    stats: hit.stats,
                }) as never
        )
        await command([
            '-1',
            '-3',
            'ship:1',
            '--gather',
            'gas:best(VOL):1',
            '--within',
            '6',
            '--json',
        ])
        expect(JSON.parse(f.output[0]).selection.stratum_index).toBe(892)
        expect(f.confirmation).toHaveBeenCalledTimes(2)
    } finally {
        f.cleanup()
    }
})

test('an epoch rollover during confirmation reselects the deposit', async () => {
    const f = fixture()
    const nextSeed = Checksum256.from(`${'0'.repeat(63)}3`)
    f.state
        .mockResolvedValueOnce({epoch: 19, seed: epochSeed} as never)
        .mockResolvedValue({epoch: 20, seed: nextSeed} as never)
    f.confirmation.mockImplementationOnce(
        async () => ({itemId: 0, reserve: 0, stats: {stat1: 0, stat2: 0, stat3: 0}}) as never
    )
    try {
        await command(['ship:1', '--gather', 'gas:best(VOL):1', '--within', '6', '--queue'])
        expect(f.output.join(' ')).toContain('epoch 20')
        expect(f.preflight).toHaveBeenCalledTimes(1)
        expect(f.send).toHaveBeenCalledTimes(1)
    } finally {
        f.cleanup()
    }
})

test('an empty preflight during rollover retries against the new epoch', async () => {
    const f = fixture()
    const {ValidationError} = await import('../../../src/lib/validate')
    const nextSeed = Checksum256.from(`${'0'.repeat(63)}3`)
    f.state
        .mockResolvedValueOnce({epoch: 19, seed: epochSeed} as never)
        .mockResolvedValueOnce({epoch: 19, seed: epochSeed} as never)
        .mockResolvedValue({epoch: 20, seed: nextSeed} as never)
    f.preflight.mockRejectedValueOnce(
        new ValidationError('Stratum 541 has no resource at (-1, -3).')
    )
    try {
        await command(['ship:1', '--gather', 'gas:best(VOL):1', '--within', '6', '--queue'])
        expect(f.preflight).toHaveBeenCalledTimes(2)
        expect(f.output.join(' ')).toContain('epoch 20')
        expect(f.send).toHaveBeenCalledTimes(1)
    } finally {
        f.cleanup()
    }
})

test('no deposit during an epoch change triggers reselection', async () => {
    const f = fixture()
    const nextSeed = Checksum256.from(`${'0'.repeat(63)}3`)
    f.state
        .mockResolvedValueOnce({epoch: 19, seed: epochSeed} as never)
        .mockResolvedValue({epoch: 20, seed: nextSeed} as never)
    f.confirmation.mockImplementation(async (hit) => ({
        itemId: hit.itemId,
        reserve: hit.stratumIndex === 781 ? 0 : hit.reserve,
        stats: hit.stats,
    }))
    try {
        await command([
            '3',
            '0',
            'ship:1',
            '--gather',
            'gas:best(VOL):1',
            '--within',
            '6',
            '--queue',
        ])
        expect(f.output.join(' ')).toContain('epoch 20')
        expect(f.send).toHaveBeenCalledTimes(1)
    } finally {
        f.cleanup()
    }
})

test('a route reports when its confirmation read limit stops the search', async () => {
    const f = fixture()
    f.confirmation.mockImplementation(async (hit) => ({
        itemId: hit.itemId,
        reserve: 0,
        stats: hit.stats,
    }))
    try {
        await expect(
            command(['ship:1', '--gather', 'gas:best(VOL):1', '--within', '6', '--queue'])
        ).rejects.toThrow('stopped after 3 confirmation reads')
        expect(f.confirmation).toHaveBeenCalledTimes(3)
        expect(f.send).not.toHaveBeenCalled()
    } finally {
        f.cleanup()
    }
})
