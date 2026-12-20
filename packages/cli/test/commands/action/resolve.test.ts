import {expect, test} from 'bun:test'
import {ServerTypes} from '@shipload/sdk'
import {Name, UInt8, UInt16, UInt32, UInt64} from '@wharfkit/antelope'
import {buildAction, dockDeliveryPlan} from '../../../src/commands/action/resolve'
import {server} from '../../../src/lib/client'
import {landedDepositContext} from '../../../src/lib/resolve-prompt'
import {getLocalShipload} from '../../helpers/shipload'

const NOW = new Date('2026-12-19T20:47:00.000Z')
const STARTED = '2026-12-19T16:00:00.000'

function info(
    id: number,
    type: string,
    tasks: Record<string, unknown>[] = [],
    holds: Record<string, unknown>[] = []
) {
    return ServerTypes.entity_info.from({
        projected_at: 0,
        id: UInt64.from(id),
        owner: Name.from(type === 'ship' ? 'agent.gm' : 'eon.shipload'),
        type: Name.from(type),
        entity_name: '',
        coordinates: {x: 0, y: 0},
        cargomass: UInt32.from(0),
        cargo: [],
        modules: [],
        item_id: UInt16.from(0),
        lanes: tasks.length ? [{lane_key: UInt8.from(1), schedule: {started: STARTED, tasks}}] : [],
        gatherer_lanes: [],
        crafter_lanes: [],
        builder_lanes: [],
        loader_lanes: [],
        holds,
    })
}

function dropOff(durationSec: number, sender: number) {
    return {
        type: 21,
        duration: durationSec,
        cancelable: 2,
        coordinates: null,
        cargo: [{item_id: 401, stats: 7, modules: [], quantity: 300}],
        couplings: [{counterpart: {entity_type: 'ship', entity_id: sender}, hold: 2, kind: 1}],
        subject: {entity_type: 'builddock', entity_id: 2},
        entitygroup: null,
        energy_cost: null,
    }
}

const SHIP_HOLDS = [
    {
        id: 1,
        kind: 6,
        counterpart: {entity_type: 'builddock', entity_id: 2},
        until: '2026-12-19T20:26:00',
        incoming_mass: 0,
    },
    {
        id: 2,
        kind: 2,
        counterpart: {entity_type: 'depot', entity_id: 3},
        until: '2026-12-19T17:00:00',
        incoming_mass: 0,
    },
]

function fetcher(...infos: ServerTypes.entity_info[]) {
    return async (id: bigint) => {
        const found = infos.find((e) => String(e.id) === String(id))
        if (!found) throw new Error(`unexpected fetch of ${id}`)
        return found
    }
}

test('an upgrade whose drop-off landed on a public Depot resolves the Depot before the ship', async () => {
    const sl = getLocalShipload()
    const delivery = await landedDepositContext(
        2n,
        [6n],
        fetcher(
            info(2, 'builddock'),
            info(6, 'ship', [], SHIP_HOLDS),
            info(3, 'depot', [dropOff(3600, 6)])
        ),
        NOW
    )
    const plan = dockDeliveryPlan(delivery, 6n, sl.actions.resolve(6n), sl.actions)
    expect(plan.resolved).toEqual(['depot 3'])
    expect(
        plan.actions.map((a) => `${a.name}:${(a.decodeData(server.abi) as {id: unknown}).id}`)
    ).toEqual(['resolve:3', 'resolve:6'])
})

test('an upgrade whose drop-off is still in flight names the carrier and when it lands', async () => {
    const sl = getLocalShipload()
    const delivery = await landedDepositContext(
        2n,
        [6n],
        fetcher(
            info(2, 'builddock'),
            info(6, 'ship', [], SHIP_HOLDS),
            info(3, 'depot', [dropOff(6 * 3600, 6)])
        ),
        NOW
    )
    const plan = dockDeliveryPlan(delivery, 6n, sl.actions.resolve(6n), sl.actions)
    expect(plan.resolved).toEqual([])
    expect(plan.pending).toEqual({
        carrier: 'depot 3',
        landsAt: new Date('2026-12-19T22:00:00.000Z'),
    })
})

test('resolve builds action for ship', async () => {
    const action = await buildAction({entityType: 'ship', entityId: 42n}, getLocalShipload())
    expect(action.name.toString()).toBe('resolve')
})

test('due dock upgrades can resolve without completed tasks when inputs are delivered', async () => {
    const {dockUpgradeDecision} = await import('../../../src/commands/action/resolve')
    const now = new Date('2026-01-01T12:00:00Z')
    const hold = {
        kind: 6,
        counterpart: {entity_type: 'builddock', entity_id: 2},
        until: {toDate: () => now},
    }
    const job = {targetId: 42, owner: 'alice', deposited: true, completesAt: now}
    expect(
        await dockUpgradeDecision(
            {id: 42n, owner: 'alice', holds: [hold]} as never,
            now,
            async () => [job] as never
        )
    ).toEqual(job)
    expect(
        await dockUpgradeDecision(
            {id: 42n, owner: 'alice', holds: []} as never,
            now,
            async () => []
        )
    ).toBeUndefined()
    expect(
        await dockUpgradeDecision(
            {id: 42n, owner: 'alice', holds: [hold]} as never,
            now,
            async () => [{...job, deposited: false}] as never
        )
    ).toEqual({...job, deposited: false})
})

test('command sends a due dock resolve without completed tasks', async () => {
    const {join} = await import('node:path')
    const proc = Bun.spawn(['bun', join(import.meta.dir, '../../helpers/dock-resolve.ts')], {
        stdout: 'pipe',
        stderr: 'pipe',
    })
    const stderr = await new Response(proc.stderr).text()
    expect({exit: await proc.exited, stderr}).toEqual({exit: 0, stderr: ''})
})

test('resolve receipt reports the applied hull', async () => {
    const {join} = await import('node:path')
    const proc = Bun.spawn(['bun', join(import.meta.dir, '../../helpers/dock-receipt.ts')], {
        stdout: 'pipe',
        stderr: 'pipe',
    })
    const stderr = await new Response(proc.stderr).text()
    expect({exit: await proc.exited, stderr}).toEqual({exit: 0, stderr: ''})
})

test('resolve help describes the dock upgrade prerequisites', async () => {
    const {SUBCOMMAND} = await import('../../../src/commands/action/resolve')
    let output = ''
    const command = SUBCOMMAND.build({entityType: 'ship', entityId: 42n})
    command.configureOutput({
        writeOut: (text) => {
            output += text
        },
    })
    command.outputHelp()
    expect(output).toContain('drop-off')
    expect(output).toContain('done time')
})
