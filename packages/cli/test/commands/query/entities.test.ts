import {expect, test} from 'bun:test'
import {schedule, ServerContract, TaskType} from '@shipload/sdk'
import {renderFull, renderSummaries, summarizeSnapshot} from '../../../src/commands/query/entities'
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
