import {describe, expect, test} from 'bun:test'
import {CRAFT_PLAN_BATCH_CAP, type CraftChainPlan, planCraftChain} from '@shipload/sdk'
import {
    craftChainBooked,
    craftChainRefusal,
    isSingleBatch,
    renderCraftChain,
    shipCraftChainRequest,
} from '../../src/lib/craft-chain'
import {getLocalShipload} from '../helpers/shipload'

const SHIP = 7n
const WAREHOUSE = 9n
const PLASMA_CELL = 10003
const GAS = 301
const GAS_STACK = 413333752n

function plan(
    quantity: number,
    over: {
        capacity?: number
        energy?: number
        target?: bigint
        hold?: {capacity: number; mass: number}
    } = {}
) {
    const capacity = over.capacity ?? 10_000
    const req = shipCraftChainRequest({
        entityId: SHIP,
        crafter: {speed: 1000, drain: 3000},
        generator: {capacity, recharge: 10},
        energy: over.energy ?? capacity,
        recipeId: PLASMA_CELL,
        quantity,
        inputs: [{itemId: GAS, stackId: GAS_STACK, quantity: quantity * 10, modules: []}],
        target: over.target,
        hold: over.hold,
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

describe('ship craft chain booking', () => {
    test('a quantity larger than one charge books batches in one craftplan action', () => {
        const p = ok(plan(60))
        expect(isSingleBatch(p)).toBe(false)
        expect(p.booked).toBe(60)
        expect(p.batchCount).toBe(2)
        expect(p.rechargeCount).toBe(1)
        expect(actionNames(p)).toEqual(['craftplan'])
        expect(craftChainBooked(p, PLASMA_CELL)).toBe(
            'Booked Plasma Cell (T1) (id:10003) ×60 as 2 batches and 1 recharge.'
        )
    })

    test('--target books each batch as its own craft action with recharges between them', () => {
        const p = ok(plan(60, {target: WAREHOUSE}))
        expect(actionNames(p)).toEqual(['craft', 'recharge', 'craft'])
    })

    test('one charge keeps the single craft path', () => {
        expect(isSingleBatch(ok(plan(10)))).toBe(true)
    })

    test('a quantity past the batch cap books up to the cap and says how much it booked', () => {
        const p = ok(plan(4000))
        expect(p.capped).toBe(true)
        expect(p.batchCount).toBe(CRAFT_PLAN_BATCH_CAP)
        expect(p.booked).toBeLessThan(4000)
        const booked = craftChainBooked(p, PLASMA_CELL)
        expect(booked).toContain(`Books ${p.booked} of 4000: one booking holds 64 batches.`)
        expect(booked).toContain(`Book the other ${4000 - p.booked} in a second booking.`)
    })

    test('--target caps a chain of separate craft actions at 8 batches and names that cap', () => {
        const p = ok(plan(4000, {target: WAREHOUSE}))
        expect(p.batchCount).toBe(8)
        expect(craftChainBooked(p, PLASMA_CELL)).toContain(
            `Books ${p.booked} of 4000: one booking holds 8 batches.`
        )
    })

    test('a hold limit points at --target for the rest', () => {
        const p: CraftChainPlan = {
            ...ok(plan(60)),
            booked: 30,
            capped: true,
            limit: {reason: 'hold', recipeId: PLASMA_CELL, level: 0, arriving: false, room: 2_400},
        }
        expect(craftChainBooked(p, PLASMA_CELL)).toContain(
            'Books 30 of 60: the hold has no room for more, and all 60 need 240 t free. Send the output elsewhere with --target to book more.'
        )
    })

    test('the estimate lists each batch and recharge, the duration and the ending energy', () => {
        const p = ok(plan(60))
        const lines = renderCraftChain({plan: p, recipeId: PLASMA_CELL, capacity: 10_000}).split(
            '\n'
        )
        expect(lines[0]).toBe(
            'Estimate (craft chain): craft Plasma Cell (T1) (id:10003) ×60, 2 batches and 1 recharge'
        )
        expect(lines[1]).toStartWith('  Batch 1:      ×')
        expect(lines[2]).toStartWith('  Recharge:     ')
        expect(lines[3]).toStartWith('  Batch 2:      ×')
        expect(lines[4]).toStartWith('  Duration:     ')
        expect(lines[5]).toStartWith('  Energy after: ')
        expect(lines[5]).toEndWith('of 10 capacity')
    })
})

describe('ship craft chain refusals', () => {
    test('one unit past a full charge names the charge', () => {
        const result = plan(1, {capacity: 10})
        expect(result.ok).toBe(false)
        if (result.ok) return
        expect(craftChainRefusal(result, PLASMA_CELL, 10).message).toContain(
            'costs more energy than a full charge'
        )
    })

    test('an entity without a Crafter refuses before planning', () => {
        expect(() =>
            shipCraftChainRequest({
                entityId: SHIP,
                crafter: {speed: 0, drain: 0},
                generator: {capacity: 10_000, recharge: 10},
                energy: 10_000,
                recipeId: PLASMA_CELL,
                quantity: 1,
                inputs: [],
                rechargeBefore: null,
            })
        ).toThrow('has no Crafter installed')
    })
})
