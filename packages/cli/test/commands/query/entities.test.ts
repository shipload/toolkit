import {expect, test} from 'bun:test'
import {schedule, ServerContract, TaskType} from '@shipload/sdk'
import {
    capabilityRow,
    renderCapabilities,
    renderFull,
    renderSummaries,
    summarizeSnapshot,
} from '../../../src/commands/query/entities'
import type {EntitySnapshot} from '../../../src/lib/snapshot'

const NOW = new Date('2026-12-10T12:00:00.000Z')

function shipSnap(lanes: EntitySnapshot['lanes']): EntitySnapshot {
    return {
        type: 'ship',
        id: 6n,
        owner: 'alice',
        entity_name: 'Hauler',
        coordinates: {x: 2n, y: -1n},
        cargomass: 1_500_000n,
        capacity: 4_000_000n,
        cargo: [],
        is_idle: lanes.length === 0,
        lanes,
    } as unknown as EntitySnapshot
}

function lane(startedIso: string, durations: number[]): ServerContract.Types.lane {
    return ServerContract.Types.lane.from({
        lane_key: schedule.LANE_MOBILITY,
        schedule: {
            started: startedIso.slice(0, 23),
            tasks: durations.map((duration) => ({
                type: TaskType.TRAVEL,
                duration,
                cancelable: 0,
                cargo: [],
                couplings: [],
            })),
        },
    })
}

test('summarizeSnapshot carries location, cargo and when the queue finishes', () => {
    const started = new Date(NOW.getTime() - 600_000).toISOString()
    const row = summarizeSnapshot(shipSnap([lane(started, [300, 3600, 1800])]), NOW)
    expect(row.id).toBe(6)
    expect(row.coordinates).toEqual({x: 2, y: -1})
    expect(row.cargomass).toBe(1_500_000)
    expect(row.capacity).toBe(4_000_000)
    expect(row.resolved_count).toBe(1)
    expect(row.pending_count).toBe(1)
    expect(row.idle_at).toBe('2026-12-10T13:25:00.000Z')
})

test('summarizeSnapshot leaves idle_at null with nothing queued', () => {
    expect(summarizeSnapshot(shipSnap([]), NOW).idle_at).toBeNull()
})

test('entities summary shows location, cargo and the queue finish time', () => {
    const started = new Date(NOW.getTime() - 600_000).toISOString()
    const out = renderSummaries(
        'alice',
        [summarizeSnapshot(shipSnap([lane(started, [300, 3600, 1800])]), NOW)],
        NOW
    )
    expect(out).toContain('LOCATION')
    expect(out).toContain('CARGO')
    expect(out).toContain('IDLE AT')
    expect(out).toContain('(2, -1)')
    expect(out).toContain('13:25:00 UTC (in 1h 25m)')
})

test('entities summary renders type, id, name, status for each row', () => {
    const out = renderSummaries('alice', [
        {type: 'ship', id: 1n, entity_name: 'Voyager', is_idle: true},
        {type: 'warehouse', id: 9n, entity_name: 'Depot Alpha', is_idle: false},
    ] as any)
    expect(out).toContain('alice')
    expect(out).toContain('ship')
    expect(out).toContain('warehouse')
    expect(out).toContain('Voyager')
    expect(out).toContain('Depot Alpha')
    expect(out).toContain('idle')
    expect(out).toContain('busy')
})

test('entities full renders formatEntity output per row', () => {
    const out = renderFull('alice', [
        {
            id: 1,
            entity_name: 'Voyager',
            owner: 'alice',
            type: 'ship',
            is_idle: true,
            coordinates: {x: 0, y: 0},
            cargo: [],
            pending_tasks: [],
            current_task_remaining: 0,
        } as any,
    ])
    expect(out).toContain('Voyager')
    expect(out).toContain('alice')
})

function roustabout(id: number): ServerContract.Types.entity_info {
    return {
        type: 'ship',
        id,
        owner: 'alice',
        entity_name: `Ship (${id})`,
        item_id: 10210,
        coordinates: {x: -4, y: 2},
        hullmass: 57392,
        capacity: 73262,
        cargomass: 44640,
        cargo: [],
        modules: [
            [2, 10101, 158065],
            [1, 10100, 218325],
            [0, 10102, 223565013],
        ].map(([type, itemId, stats]) =>
            ServerContract.Types.module_entry.from({type, installed: {item_id: itemId, stats}})
        ),
        lanes: [],
    } as unknown as ServerContract.Types.entity_info
}

test('entities full shows slot output and the capability sheet for each row', () => {
    const out = renderFull('alice', [roustabout(6)])
    expect(out).toContain('Limpet Bay (T1) at 60%')
    expect(out).toContain('Gathering:')
    expect(out).toContain('16.9 t/min')
})

test('capabilityRow names the hull and each slot with its output', () => {
    const row = capabilityRow(roustabout(6))
    expect(row.hull).toEqual({item_id: 10210, name: 'Roustabout (T1)'})
    expect(row.slots[2]).toMatchObject({
        index: 2,
        accepts: 'Any',
        item_id: 10102,
        module: 'Limpet Bay (T1)',
        output_pct: 60,
    })
    expect(row.figures.gathering.yield.text).toBe('16.9 t/min')
    expect(row.figures.gathering.depth.text).toBe('1,565 km')
    expect(row.figures.movement.speed.text).toBe('34 ly/hr')
})

test('capabilities table puts one ship per row with hull, work and modules', () => {
    const out = renderCapabilities('alice', [
        capabilityRow(roustabout(6)),
        capabilityRow(roustabout(7)),
    ])
    expect(out).toContain('Capabilities for alice (2):')
    expect(out).toContain('HULL')
    expect(out).toContain('Roustabout (T1)')
    expect(out).toContain('gathering 16.9 t/min to 1,565 km')
    expect(out).toContain('Limpet Bay (T1) 60%')
    expect(out).toContain('34 ly/hr')
    expect(out).toContain('7,326 t')
    expect(out.split('\n').filter((l) => l.includes('Roustabout')).length).toBe(2)
})

test('capabilities name the upgrade that raises a slot', () => {
    const row = capabilityRow(roustabout(6))
    expect(row.upgrades.map((u) => u.item_id)).toEqual([10211])
    const out = renderCapabilities('alice', [row])
    expect(out).toContain('UPGRADE')
    expect(out).toContain('Prospector (T1) 10211 (#2 60% → 100%)')
})
