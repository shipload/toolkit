import {describe, expect, test} from 'bun:test'
import {
    CRAFT_CHAIN_BATCH_CAP,
    type CraftChainPlan,
    planCraftChain,
    type ServerTypes,
} from '@shipload/sdk'
import {
    craftjobChainBooked,
    craftjobChainRefusal,
    craftjobChainRequest,
    isSingleJob,
    renderCraftjobChain,
    workshopSockets,
} from '../../src/lib/craftjob-chain'
import {assertChainCarrier} from '../../src/commands/action/craftjob'
import {getLocalShipload} from '../helpers/shipload'

const SHIP = 7n
const WORKSHOP = 30n
const WORKSHOP_ITEM = 10208
const PLASMA_CELL = 10003
const GAS = 301
const NOW = new Date('2026-12-12T12:00:00Z')

function lane(slot: number, drain = 3000): ServerTypes.crafter_lane {
    return {slot_index: slot, speed: 1000, drain, output_pct: 100} as unknown as ServerTypes.crafter_lane
}

function ship(capacity = 10_000): ServerTypes.entity_info {
    return {
        id: SHIP,
        type: 'ship',
        item_id: 0,
        coordinates: {x: 0, y: 0, z: 0},
        generator: {capacity, recharge: 10},
        loader_lanes: [],
        crafter_lanes: [],
    } as unknown as ServerTypes.entity_info
}

function workshop(lanes = [0, 1, 2, 3, 4].map((s) => lane(s))): ServerTypes.entity_info {
    return {
        id: WORKSHOP,
        type: 'workshop',
        item_id: WORKSHOP_ITEM,
        coordinates: {x: 0, y: 0, z: 0},
        loader_lanes: [],
        crafter_lanes: lanes,
    } as unknown as ServerTypes.entity_info
}

function plan(quantity: number, over: {capacity?: number; energy?: number} = {}) {
    const capacity = over.capacity ?? 10_000
    const req = craftjobChainRequest({
        ship: ship(capacity),
        workshop: workshop(),
        jobs: [],
        recipeId: PLASMA_CELL,
        quantity,
        inputs: [{itemId: GAS, stackId: 413333752n, quantity: quantity * 10, modules: []}],
        energy: over.energy ?? capacity,
        start: NOW,
        now: NOW,
        rechargeBefore: null,
    })
    return planCraftChain(req, getLocalShipload().actions)
}

function ok(result: ReturnType<typeof plan>): CraftChainPlan {
    if (!result.ok) throw new Error(`refused: ${result.reason} ${result.message}`)
    return result
}

function actionNames(p: CraftChainPlan): string[] {
    return p.actions.map((a) => String(a.name))
}

describe('workshopSockets', () => {
    test('numbers every crafter slot and leaves an empty one in place', () => {
        const sockets = workshopSockets(WORKSHOP_ITEM, [lane(0), lane(2, 1500)])
        expect(sockets).toEqual([
            {speed: 1000, drain: 3000},
            null,
            {speed: 1000, drain: 1500},
            null,
            null,
        ])
    })
})

describe('craftjob chain booking', () => {
    test('a quantity larger than one charge books jobs with a recharge between them', () => {
        const p = ok(plan(60))
        expect(isSingleJob(p)).toBe(false)
        expect(p.booked).toBe(60)
        expect(p.capped).toBe(false)
        expect(actionNames(p)).toEqual(['craftjob', 'recharge', 'craftjob'])
        expect(p.batches.reduce((sum, b) => sum + b.quantity, 0)).toBe(60)
        expect(craftjobChainBooked(p, PLASMA_CELL)).toBe(
            'Booked Plasma Cell (T1) (id:10003) ×60 as 2 jobs and 1 recharge.'
        )
    })

    test('a quantity past the batch cap books up to the cap and says how much it booked', () => {
        const p = ok(plan(600))
        expect(p.capped).toBe(true)
        expect(p.batchCount).toBe(CRAFT_CHAIN_BATCH_CAP)
        expect(p.booked).toBeLessThan(600)
        expect(actionNames(p).filter((n) => n === 'craftjob')).toHaveLength(CRAFT_CHAIN_BATCH_CAP)
        const booked = craftjobChainBooked(p, PLASMA_CELL)
        expect(booked).toContain(`Books ${p.booked} of 600: one booking holds 8 jobs.`)
        expect(booked).toContain(`Book the other ${600 - p.booked} in a second booking.`)
    })

    test('one charge keeps the single booking path', () => {
        expect(isSingleJob(ok(plan(10)))).toBe(true)
    })

    test('the estimate lists each job and recharge, when it is done, and the ending energy', () => {
        const p = ok(plan(60))
        const text = renderCraftjobChain({
            plan: p,
            workshopId: WORKSHOP,
            recipeId: PLASMA_CELL,
            capacity: 10_000,
            now: NOW,
        })
        const lines = text.split('\n')
        expect(lines[0]).toBe(
            'Estimate (craft chain): craftjob Plasma Cell (T1) (id:10003) ×60 at Workshop 30, 2 jobs and 1 recharge'
        )
        expect(lines[1]).toStartWith('  Job 1:        ×')
        expect(lines[2]).toStartWith('  Recharge:     ')
        expect(lines[3]).toStartWith('  Job 2:        ×')
        expect(lines[4]).toStartWith('  Done:         ')
        expect(lines[5]).toStartWith("  Energy after: ")
        expect(lines[5]).toContain("of the ship's")
    })
})

describe('craftjob chain refusals', () => {
    test('one unit past a full charge names the charge', () => {
        const result = plan(1, {capacity: 10})
        expect(result.ok).toBe(false)
        if (result.ok) return
        expect(craftjobChainRefusal(result, PLASMA_CELL, WORKSHOP, 10).message).toContain(
            "costs more energy than the ship's full charge"
        )
    })

    test('a Workshop without a Fabricator refuses before planning', () => {
        expect(() =>
            craftjobChainRequest({
                ship: ship(),
                workshop: workshop([]),
                jobs: [],
                recipeId: PLASMA_CELL,
                quantity: 1,
                inputs: [],
                energy: 0,
                start: NOW,
                now: NOW,
                rechargeBefore: null,
            })
        ).toThrow('has no Fabricator installed')
    })

    test('a chain of jobs refuses a named shuttle', () => {
        const p = ok(plan(60))
        expect(() => assertChainCarrier(p, {shuttledBy: 5n})).toThrow(
            "a chain of jobs rides the Workshop's own drop-off"
        )
        expect(() => assertChainCarrier(p, {})).not.toThrow()
    })
})
