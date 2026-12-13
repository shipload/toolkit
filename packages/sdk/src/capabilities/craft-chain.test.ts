import {describe, expect, test} from 'bun:test'
import type {Action} from '@wharfkit/antelope'
import {
    ITEM_BEAM,
    ITEM_CERAMIC,
    ITEM_CERAMIC_T2,
    ITEM_ENGINE_T1,
    ITEM_ENGINE_T2,
    ITEM_ENGINE_T3,
    ITEM_GAS_T1,
    ITEM_GAS_T2,
    ITEM_GAS_T3,
    ITEM_GATHERER_T1,
    ITEM_LOADER_T1,
    ITEM_LOADER_T2,
    ITEM_ORE_T1,
    ITEM_PLASMA_CELL,
    ITEM_PLASMA_CELL_T2,
    ITEM_PLASMA_CELL_T3,
    ITEM_REACTOR,
    ITEM_REGOLITH_T2,
} from '../data/item-ids'
import type {ServerContract} from '../contracts'
import {computeCraftedOutputStats, encodeStats} from '../derivation/crafting'
import {JOB_QUEUE_CAP, type JobWindow} from '../scheduling/jobs'
import {
    type CraftChainActionBuilder,
    type CraftChainPlan,
    type CraftChainRequest,
    type CraftChainResult,
    type CraftChainStack,
    type CraftChainWorkshopPlacement,
    craftableFromStock,
    planCraftChain,
} from './craft-chain'

interface Call {
    name: string
    args: unknown[]
}

function recorder(): {builder: CraftChainActionBuilder; calls: Call[]} {
    const calls: Call[] = []
    const record =
        (name: string) =>
        (...args: unknown[]) => {
            calls.push({name, args})
            return {name} as unknown as Action
        }
    return {
        calls,
        builder: {
            recharge: record('recharge'),
            craft: record('craft'),
            clustercraft: record('clustercraft'),
            craftjob: record('craftjob'),
            craftplan: record('craftplan'),
        },
    }
}

const SHIP = 7n
const GAS_STATS = BigInt(encodeStats([400, 500, 600]).toString())

function gas(quantity: number, extra: Partial<CraftChainStack> = {}): CraftChainStack {
    return {itemId: ITEM_GAS_T1, stats: GAS_STATS, quantity, ...extra}
}

function cellRequest(overrides: Partial<CraftChainRequest> = {}): CraftChainRequest {
    return {
        recipeId: ITEM_PLASMA_CELL,
        quantity: 50,
        booking: {kind: 'craft', crafter: {entityId: SHIP, speed: 1000, drain: 1500}},
        energy: 10_000,
        generator: {capacity: 10_000, recharge: 10},
        inputs: [gas(100_000)],
        ...overrides,
    }
}

function ok(result: CraftChainResult): CraftChainPlan {
    if (!result.ok) throw new Error(`refused: ${result.reason} ${result.message}`)
    return result
}

function planned(call: Call): ServerContract.Types.craft_batch[] {
    expect(call.name).toBe('craftplan')
    return call.args[1] as ServerContract.Types.craft_batch[]
}

function sourceIds(batch: ServerContract.Types.craft_batch): string[] {
    return batch.sources.map((s) => s.source_id.toString())
}

function kinds(plan: CraftChainPlan): string[] {
    return plan.steps.map((s) => (s.kind === 'recharge' ? 'R' : `C${s.batch.quantity}`))
}

describe('planCraftChain rule 1: one charge covers it', () => {
    test('books one craftplan action and no recharge', () => {
        const {builder, calls} = recorder()
        const plan = ok(planCraftChain(cellRequest(), builder))
        expect(kinds(plan)).toEqual(['C50'])
        expect(calls.map((c) => c.name)).toEqual(['craftplan'])
        expect(planned(calls[0]).map((b) => b.recharge)).toEqual([false])
        expect(plan.rechargeBeforeRequired).toBe(false)
        expect(plan.endingEnergy).toBe(10_000 - 5001)
    })

    test('adds only the recharges the player turned on', () => {
        const {builder, calls} = recorder()
        const plan = ok(
            planCraftChain(
                cellRequest({rechargeBefore: true, rechargeAfter: true, energy: 9_000}),
                builder
            )
        )
        expect(kinds(plan)).toEqual(['R', 'C50', 'R'])
        expect(calls.map((c) => c.name)).toEqual(['recharge', 'craftplan', 'recharge'])
        expect(planned(calls[1]).map((b) => b.recharge)).toEqual([false])
        expect(plan.endingEnergy).toBe(10_000)
    })

    test('locks recharge before on when one charge covers it but current energy does not', () => {
        const {builder, calls} = recorder()
        const plan = ok(
            planCraftChain(cellRequest({energy: 2_000, rechargeBefore: false}), builder)
        )
        expect(kinds(plan)).toEqual(['R', 'C50'])
        expect(calls.map((c) => c.name)).toEqual(['craftplan'])
        expect(planned(calls[0]).map((b) => b.recharge)).toEqual([true])
        expect(plan.rechargeBeforeRequired).toBe(true)
        expect(plan.rechargeBefore).toBe(true)
    })
})

describe('planCraftChain rule 2: recharges between batches only when needed', () => {
    test('recharges between full batches', () => {
        const {builder, calls} = recorder()
        const plan = ok(planCraftChain(cellRequest({quantity: 250}), builder))
        expect(kinds(plan)).toEqual(['C99', 'R', 'C99', 'R', 'C52'])
        expect(calls.map((c) => c.name)).toEqual(['craftplan'])
        expect(planned(calls[0]).map((b) => b.recharge)).toEqual([false, true, true])
        for (const b of plan.batches) expect(b.energyBefore).toBeGreaterThanOrEqual(b.energyCost)
        expect(plan.rechargeCount).toBe(2)
    })

    test('runs the next batch without a recharge when its projected energy covers it', () => {
        const inputs = Array.from({length: 40}, (_, i) => gas(10, {stats: GAS_STATS + BigInt(i)}))
        const plan = ok(planCraftChain(cellRequest({quantity: 40, inputs}), recorder().builder))
        expect(kinds(plan)).toEqual(['C32', 'C8'])
    })
})

describe('planCraftChain rule 3: the fewest batches', () => {
    test('every batch but the last spends a full charge', () => {
        const plan = ok(planCraftChain(cellRequest({quantity: 400}), recorder().builder))
        const units = plan.batches.map((b) => b.quantity)
        expect(units).toEqual([99, 99, 99, 99, 4])
        for (const b of plan.batches.slice(0, -1))
            expect(b.energyCost + 100).toBeGreaterThan(10_000)
    })

    test('uses the current charge first when that costs no extra batch', () => {
        const plan = ok(
            planCraftChain(cellRequest({quantity: 120, energy: 5_000}), recorder().builder)
        )
        expect(kinds(plan)).toEqual(['C49', 'R', 'C71'])
        expect(plan.rechargeBeforeRequired).toBe(false)
    })

    test('requires recharge before when the current charge would add a batch', () => {
        const plan = ok(
            planCraftChain(cellRequest({quantity: 150, energy: 5_000}), recorder().builder)
        )
        expect(kinds(plan)).toEqual(['R', 'C99', 'R', 'C51'])
        expect(plan.rechargeBeforeRequired).toBe(true)
    })

    test('splits input stacks so each batch consumes only its share', () => {
        const {builder, calls} = recorder()
        const plan = ok(
            planCraftChain(
                cellRequest({quantity: 150, inputs: [gas(1_000), gas(1_000, {stats: 1n})]}),
                builder
            )
        )
        const consumed = plan.batches.map((b) => b.inputs.reduce((sum, s) => sum + s.quantity, 0))
        expect(consumed).toEqual(plan.batches.map((b) => b.quantity * 10))
        const batches = planned(calls[0])
        expect(batches[0].quantity.toNumber()).toBe(99)
        expect(batches[1].inputs.map((i) => i.quantity.toNumber())).toEqual([10, 500])
    })
})

describe('planCraftChain rule 4: contract limits', () => {
    test('keeps every action within 32 input stacks', () => {
        const inputs = Array.from({length: 70}, (_, i) => gas(10, {stats: BigInt(i)}))
        const plan = ok(planCraftChain(cellRequest({quantity: 70, inputs}), recorder().builder))
        for (const b of plan.batches) expect(b.inputs.length).toBeLessThanOrEqual(32)
    })

    test('refuses a unit that costs more than a full charge', () => {
        const result = planCraftChain(
            cellRequest({generator: {capacity: 900, recharge: 10}, energy: 900}),
            recorder().builder
        )
        expect(result.ok).toBe(false)
        if (!result.ok) {
            expect(result.reason).toBe('capacity')
            expect(result.recipeId).toBe(ITEM_PLASMA_CELL)
            expect(result.level).toBe(0)
        }
    })

    test('refuses when the hold cannot take the output', () => {
        const result = planCraftChain(
            cellRequest({
                hold: {capacity: 1_000, mass: 1_000},
                inputs: [gas(500, {sourceId: 99n})],
            }),
            recorder().builder
        )
        expect(result.ok).toBe(false)
    })
})

describe('planCraftChain hold limits', () => {
    test('books what the hold takes and names the output step and the room the ask needs', () => {
        const plan = ok(
            planCraftChain(
                cellRequest({
                    hold: {capacity: 1_000, mass: 0},
                    inputs: [gas(500, {sourceId: 99n})],
                }),
                recorder().builder
            )
        )
        expect(plan.booked).toBe(25)
        expect(plan.limit).toEqual({
            reason: 'hold',
            recipeId: ITEM_PLASMA_CELL,
            level: 0,
            arriving: false,
            room: 2_000,
        })
    })

    test('counts arriving inputs against the hold before the first batch', () => {
        const plan = ok(
            planCraftChain(
                cellRequest({
                    hold: {capacity: 3_000, mass: 0},
                    inputs: [gas(100_000, {arriving: true})],
                }),
                recorder().builder
            )
        )
        expect(plan.booked).toBe(30)
        expect(plan.limit).toEqual({
            reason: 'hold',
            recipeId: ITEM_PLASMA_CELL,
            level: 0,
            arriving: true,
            room: 5_000,
        })
    })

    test('names a component step whose output overflows the hold', () => {
        const plan = ok(
            planCraftChain(
                {
                    recipeId: ITEM_ENGINE_T1,
                    quantity: 3,
                    booking: {kind: 'craft', crafter: {entityId: SHIP, speed: 1000, drain: 30}},
                    energy: 5_000,
                    generator: {capacity: 5_000, recharge: 10},
                    inputs: [],
                    stock: [gas(18_000, {sourceId: 99n})],
                    hold: {capacity: 30_000, mass: 0},
                },
                recorder().builder
            )
        )
        expect(plan.booked).toBe(1)
        expect(plan.limit).toEqual({
            reason: 'hold',
            recipeId: ITEM_PLASMA_CELL,
            level: 1,
            arriving: false,
            room: 72_000,
        })
    })

    test('gives the room on a refusal when nothing fits', () => {
        const result = planCraftChain(
            cellRequest({
                hold: {capacity: 1_000, mass: 1_000},
                inputs: [gas(500, {sourceId: 99n})],
            }),
            recorder().builder
        )
        expect(result.ok).toBe(false)
        if (!result.ok) {
            expect(result.reason).toBe('hold')
            expect(result.room).toBe(2_000)
        }
    })
})

describe('planCraftChain rule 5: the booking limits', () => {
    test('books up to 64 batches in one craftplan and reports how much it booked', () => {
        const {builder, calls} = recorder()
        const plan = ok(planCraftChain(cellRequest({quantity: 8_000}), builder))
        expect(plan.batchCount).toBe(64)
        expect(plan.booked).toBe(64 * 99)
        expect(plan.capped).toBe(true)
        expect(plan.limit).toEqual({reason: 'cap', bound: 'batches', cap: 64})
        expect(calls.map((c) => c.name)).toEqual(['craftplan'])
        expect(planned(calls[0])).toHaveLength(64)
    })

    test('books up to 256 input stacks and names the stack limit', () => {
        const inputs = Array.from({length: 300}, (_, i) => gas(10, {stats: BigInt(i)}))
        const {builder, calls} = recorder()
        const plan = ok(planCraftChain(cellRequest({quantity: 300, inputs}), builder))
        expect(plan.booked).toBe(256)
        expect(plan.limit).toEqual({reason: 'cap', bound: 'stacks', cap: 256})
        const batches = planned(calls[0])
        const stacks = batches.reduce(
            (sum, b) =>
                sum +
                b.inputs.length +
                b.draws.length +
                b.sources.reduce((n, s) => n + s.items.length, 0),
            0
        )
        expect(stacks).toBe(256)
        for (const b of batches) expect(b.inputs.length).toBeLessThanOrEqual(32)
    })

    test('books up to 8 batches when each batch is its own craft action', () => {
        const {builder, calls} = recorder()
        const crafter = {entityId: SHIP, speed: 1000, drain: 1500}
        const plan = ok(
            planCraftChain(
                cellRequest({quantity: 8_000, booking: {kind: 'craft', crafter, target: 99n}}),
                builder
            )
        )
        expect(plan.batchCount).toBe(8)
        expect(plan.booked).toBe(8 * 99)
        expect(plan.limit).toEqual({reason: 'cap', bound: 'batches', cap: 8})
        expect(calls.filter((c) => c.name === 'craft')).toHaveLength(8)
        expect(calls.some((c) => c.name === 'craftplan')).toBe(false)
    })

    test('reports missing inputs without booking anything', () => {
        const result = planCraftChain(cellRequest({inputs: [gas(20)]}), recorder().builder)
        expect(result.ok).toBe(false)
        if (!result.ok) {
            expect(result.reason).toBe('inputs')
            expect(result.missing).toEqual([{itemId: ITEM_GAS_T1, quantity: 480}])
        }
    })
})

describe('planCraftChain multi-level chains', () => {
    const engineBase = {
        recipeId: ITEM_ENGINE_T1,
        quantity: 1,
        energy: 5_000,
        generator: {capacity: 5_000, recharge: 10},
        inputs: [],
    }

    test('crafts the missing components on a ship, then the module from them', () => {
        const {builder, calls} = recorder()
        const plan = ok(
            planCraftChain(
                {
                    ...engineBase,
                    booking: {kind: 'craft', crafter: {entityId: SHIP, speed: 1000, drain: 30}},
                    stock: [gas(6_000)],
                },
                builder
            )
        )
        expect(plan.batches.map((b) => [b.recipeId, b.level, b.quantity])).toEqual([
            [ITEM_PLASMA_CELL, 1, 600],
            [ITEM_ENGINE_T1, 0, 1],
        ])
        const expected = BigInt(
            computeCraftedOutputStats(ITEM_PLASMA_CELL, [
                {
                    itemId: ITEM_GAS_T1,
                    category: 'gas',
                    stacks: [{quantity: 6_000, stats: GAS_STATS}],
                },
            ]).toString()
        )
        expect(plan.batches[0].outputStats).toBe(expected)
        expect(plan.batches[1].inputs).toEqual([
            {
                itemId: ITEM_PLASMA_CELL,
                stats: expected,
                quantity: 600,
                sourceId: SHIP,
                crafted: true,
                batch: 0,
            },
        ])
        expect(calls.map((c) => c.name)).toEqual(['craftplan'])
        const [cells, engine] = planned(calls[0])
        expect(cells.draws).toEqual([])
        expect(engine.inputs).toEqual([])
        expect(engine.draws.map((d) => [d.batch.toNumber(), d.quantity.toNumber()])).toEqual([
            [0, 600],
        ])
    })

    test('credits held components before crafting the rest', () => {
        const plan = ok(
            planCraftChain(
                {
                    ...engineBase,
                    booking: {kind: 'craft', crafter: {entityId: SHIP, speed: 1000, drain: 30}},
                    inputs: [{itemId: ITEM_PLASMA_CELL, stats: 5n, quantity: 400}],
                    stock: [gas(6_000)],
                },
                recorder().builder
            )
        )
        expect(plan.batches.map((b) => [b.recipeId, b.quantity])).toEqual([
            [ITEM_PLASMA_CELL, 200],
            [ITEM_ENGINE_T1, 1],
        ])
    })

    test('on a Factory, escrows the Warehouse stacks and crafts the module from the batch before it', () => {
        const {builder, calls} = recorder()
        const factory = 20n
        const warehouse = 21n
        ok(
            planCraftChain(
                {
                    ...engineBase,
                    booking: {
                        kind: 'clustercraft',
                        crafter: {entityId: factory, speed: 1000, drain: 30},
                    },
                    stock: [gas(6_000, {sourceId: warehouse})],
                },
                builder
            )
        )
        expect(calls.map((c) => c.name)).toEqual(['craftplan'])
        expect(calls[0].args[0]).toBe(factory)
        const [cells, engine] = planned(calls[0])
        expect(sourceIds(cells)).toEqual([String(warehouse)])
        expect(cells.inputs).toEqual([])
        expect(sourceIds(engine)).toEqual([])
        expect(engine.draws.map((d) => d.batch.toNumber())).toEqual([0])
    })

    test('on a Factory, books a tree with Warehouse sources as one action, mixing fresh and escrowed inputs', () => {
        const {builder, calls} = recorder()
        const factory = 20n
        const warehouse = 21n
        const plan = ok(
            planCraftChain(
                {
                    ...engineBase,
                    recipeId: ITEM_ENGINE_T2,
                    booking: {
                        kind: 'clustercraft',
                        crafter: {entityId: factory, speed: 1000, drain: 30},
                    },
                    stock: [
                        {
                            itemId: ITEM_GAS_T2,
                            stats: GAS_STATS,
                            quantity: 7_200,
                            sourceId: warehouse,
                        },
                        {itemId: ITEM_ENGINE_T1, stats: 9n, quantity: 1, sourceId: warehouse},
                    ],
                },
                builder
            )
        )
        expect(plan.batches.map((b) => [b.recipeId, b.level, b.action])).toEqual([
            [ITEM_PLASMA_CELL_T2, 1, 'craftplan'],
            [ITEM_ENGINE_T2, 0, 'craftplan'],
        ])
        expect(plan.booked).toBe(1)
        expect(calls.map((c) => c.name)).toEqual(['craftplan'])
        const [cells, engine] = planned(calls[0])
        expect(sourceIds(cells)).toEqual([String(warehouse)])
        expect(sourceIds(engine)).toEqual([String(warehouse)])
        expect(engine.sources[0].items.map((i) => i.item_id.toNumber())).toEqual([ITEM_ENGINE_T1])
        expect(engine.draws.map((d) => [d.batch.toNumber(), d.quantity.toNumber()])).toEqual([
            [0, 600],
        ])
    })

    test('on a Factory, lists its own held stacks as inputs, never as a source', () => {
        const {builder, calls} = recorder()
        ok(
            planCraftChain(
                {
                    ...engineBase,
                    recipeId: ITEM_ENGINE_T2,
                    booking: {
                        kind: 'clustercraft',
                        crafter: {entityId: 20n, speed: 1000, drain: 30},
                    },
                    stock: [
                        {itemId: ITEM_GAS_T2, stats: GAS_STATS, quantity: 7_200, sourceId: 21n},
                        {itemId: ITEM_ENGINE_T1, stats: 9n, quantity: 1, sourceId: 20n},
                    ],
                },
                builder
            )
        )
        const engine = planned(calls[0])[1]
        expect(sourceIds(engine)).toEqual([])
        expect(engine.inputs.map((i) => i.item_id.toNumber())).toEqual([ITEM_ENGINE_T1])
    })

    test('an output sent to another entity books its components in craftplan and the last step as a craft', () => {
        const {builder, calls} = recorder()
        const plan = ok(
            planCraftChain(
                {
                    ...engineBase,
                    booking: {
                        kind: 'craft',
                        crafter: {entityId: SHIP, speed: 1000, drain: 30},
                        target: 99n,
                    },
                    stock: [gas(6_000)],
                },
                builder
            )
        )
        expect(plan.batches.map((b) => b.action)).toEqual(['craftplan', 'craft'])
        expect(calls.map((c) => c.name)).toEqual(['craftplan', 'craft'])
        expect(calls[1].args[4]).toBe(99n)
        const cells = (calls[1].args[3] as ServerContract.Types.cargo_item[])[0]
        expect(BigInt(cells.stats.toString())).toBe(plan.batches[0].outputStats as bigint)
    })

    test('at a Workshop, the ship crafts the components and the job crafts the module', () => {
        const {builder, calls} = recorder()
        ok(
            planCraftChain(
                {
                    ...engineBase,
                    booking: {
                        kind: 'craftjob',
                        shipId: SHIP,
                        workshopId: 30n,
                        workshopCrafter: {speed: 1000, drain: 30},
                        shipCrafter: {entityId: SHIP, speed: 1000, drain: 30},
                    },
                    stock: [gas(6_000)],
                },
                builder
            )
        )
        expect(calls.map((c) => c.name)).toEqual(['craft', 'craftjob'])
    })

    test('at a Workshop without a ship crafter, books only a level whose inputs exist', () => {
        const result = planCraftChain(
            {
                ...engineBase,
                booking: {
                    kind: 'craftjob',
                    shipId: SHIP,
                    workshopId: 30n,
                    workshopCrafter: {speed: 1000, drain: 30},
                },
                stock: [gas(6_000)],
            },
            recorder().builder
        )
        expect(result.ok).toBe(false)
        if (!result.ok) expect(result.missing).toEqual([{itemId: ITEM_PLASMA_CELL, quantity: 600}])
    })
})

describe('planCraftChain whole trees', () => {
    const factory = 20n
    const warehouse = 21n

    function t3Request(stock: CraftChainStack[], overrides: Partial<CraftChainRequest> = {}) {
        return {
            recipeId: ITEM_ENGINE_T3,
            quantity: 1,
            booking: {kind: 'craft', crafter: {entityId: SHIP, speed: 1000, drain: 30}},
            energy: 50_000,
            generator: {capacity: 50_000, recharge: 10},
            inputs: [],
            stock,
            ...overrides,
        } satisfies CraftChainRequest
    }

    function raw(itemId: number, quantity: number, extra: Partial<CraftChainStack> = {}) {
        return {itemId, stats: GAS_STATS, quantity, ...extra}
    }

    function rawSplit(itemId: number, total: number, stacks: number, extra = {}) {
        return Array.from({length: stacks}, (_, i) =>
            raw(itemId, total / stacks, {stats: GAS_STATS + BigInt(i), ...extra})
        )
    }

    test('books a T3 module from raw as one craftplan action', () => {
        const {builder, calls} = recorder()
        const plan = ok(
            planCraftChain(
                t3Request([
                    raw(ITEM_GAS_T3, 8_400),
                    raw(ITEM_GAS_T2, 7_200),
                    raw(ITEM_GAS_T1, 6_000),
                ]),
                builder
            )
        )
        expect(plan.batches.map((b) => [b.recipeId, b.path])).toEqual([
            [ITEM_PLASMA_CELL_T3, [0]],
            [ITEM_PLASMA_CELL_T2, [1, 0]],
            [ITEM_PLASMA_CELL, [1, 1, 0]],
            [ITEM_ENGINE_T1, [1, 1]],
            [ITEM_ENGINE_T2, [1]],
            [ITEM_ENGINE_T3, []],
        ])
        expect(calls.map((c) => c.name)).toEqual(['craftplan'])
        const draws = planned(calls[0]).map((b) =>
            b.draws.map((d) => [d.batch.toNumber(), d.quantity.toNumber()])
        )
        expect(draws).toEqual([
            [],
            [],
            [],
            [[2, 600]],
            [
                [1, 600],
                [3, 1],
            ],
            [
                [0, 600],
                [4, 1],
            ],
        ])
        for (const b of planned(calls[0])) expect(b.sources).toEqual([])
    })

    test("a component slot's short picks are crafted, not refused", () => {
        const plan = ok(
            planCraftChain(
                t3Request(
                    [raw(ITEM_GAS_T3, 16_800), raw(ITEM_GAS_T2, 14_400), raw(ITEM_GAS_T1, 12_000)],
                    {
                        quantity: 2,
                        componentPicks: [
                            {
                                recipeId: ITEM_ENGINE_T2,
                                path: [1],
                                stacks: [{itemId: ITEM_ENGINE_T1, stats: 0n, quantity: 1}],
                            },
                        ],
                    }
                ),
                recorder().builder
            )
        )
        const engines = plan.batches.filter((b) => b.recipeId === ITEM_ENGINE_T1)
        expect(engines.map((b) => [b.path, b.quantity])).toEqual([[[1, 1], 1]])
    })

    test('books a Factory T3 tree drawing a Warehouse as one action', () => {
        const {builder, calls} = recorder()
        ok(
            planCraftChain(
                t3Request(
                    [
                        raw(ITEM_GAS_T3, 8_400, {sourceId: warehouse}),
                        raw(ITEM_GAS_T2, 7_200, {sourceId: warehouse}),
                        raw(ITEM_GAS_T1, 6_000, {sourceId: factory}),
                    ],
                    {
                        booking: {
                            kind: 'clustercraft',
                            crafter: {entityId: factory, speed: 1000, drain: 30},
                        },
                    }
                ),
                builder
            )
        )
        expect(calls.map((c) => c.name)).toEqual(['craftplan'])
        const batches = planned(calls[0])
        expect(batches.map(sourceIds)).toEqual([
            [String(warehouse)],
            [String(warehouse)],
            [],
            [],
            [],
            [],
        ])
        expect(batches[2].inputs.map((i) => i.item_id.toNumber())).toEqual([ITEM_GAS_T1])
    })

    test('refuses one unit whose tree passes a booking, naming its size and the component to craft first', () => {
        const result = planCraftChain(
            t3Request([
                ...rawSplit(ITEM_GAS_T3, 8_400, 840),
                ...rawSplit(ITEM_GAS_T2, 7_200, 72),
                ...rawSplit(ITEM_GAS_T1, 6_000, 60),
            ]),
            recorder().builder
        )
        expect(result.ok).toBe(false)
        if (result.ok) return
        expect(result.reason).toBe('tree')
        expect(result.tree).toEqual({
            batches: 36,
            stacks: 1_030,
            batchCap: 64,
            stackCap: 256,
            craftFirst: {itemId: ITEM_ENGINE_T2, quantity: 1},
        })
    })

    test('a tree past a booking with no component that books alone names none', () => {
        const result = planCraftChain(
            cellRequest({quantity: 1, inputs: rawSplit(ITEM_GAS_T1, 10, 10)}),
            recorder().builder
        )
        expect(result.ok).toBe(true)
        const engine = planCraftChain(
            {
                recipeId: ITEM_ENGINE_T1,
                quantity: 1,
                booking: {kind: 'craft', crafter: {entityId: SHIP, speed: 1000, drain: 30}},
                energy: 50_000,
                generator: {capacity: 50_000, recharge: 10},
                inputs: [],
                stock: rawSplit(ITEM_GAS_T1, 6_000, 600),
            },
            recorder().builder
        )
        expect(engine.ok).toBe(false)
        if (!engine.ok) {
            expect(engine.reason).toBe('tree')
            expect(engine.tree?.craftFirst).toBeUndefined()
        }
    })
})

describe('planCraftChain per-component picks', () => {
    const LOW = BigInt(encodeStats([100, 100, 100]).toString())
    const HIGH = BigInt(encodeStats([900, 900, 900]).toString())

    function regolith(quantity: number, stats: bigint): CraftChainStack {
        return {itemId: ITEM_REGOLITH_T2, stats, quantity}
    }

    function bayRequest(overrides: Partial<CraftChainRequest> = {}): CraftChainRequest {
        return {
            recipeId: ITEM_LOADER_T2,
            quantity: 1,
            booking: {kind: 'craft', crafter: {entityId: SHIP, speed: 1000, drain: 1}},
            energy: 100_000,
            generator: {capacity: 100_000, recharge: 10},
            inputs: [{itemId: ITEM_LOADER_T1, stats: 0n, quantity: 1}],
            stock: [regolith(7_200, LOW), regolith(7_200, HIGH)],
            ...overrides,
        }
    }

    function stats(plan: CraftChainPlan, recipeId: number): bigint {
        const predicted = plan.batches.find((b) => b.recipeId === recipeId)?.outputStats
        if (predicted === undefined) throw new Error(`no predicted stats for ${recipeId}`)
        return predicted
    }

    test('a component without picks draws raw stacks from the pool in order', () => {
        const plan = ok(planCraftChain(bayRequest(), recorder().builder))
        expect(plan.batches.map((b) => [b.recipeId, b.level, b.quantity])).toEqual([
            [ITEM_CERAMIC_T2, 1, 600],
            [ITEM_LOADER_T2, 0, 1],
        ])
        expect(plan.batches[0].inputs).toEqual([regolith(7_200, LOW)])
    })

    test('a component with picks draws from them first and its stats follow them', () => {
        const unpicked = ok(planCraftChain(bayRequest(), recorder().builder))
        const picked = ok(
            planCraftChain(
                bayRequest({
                    stock: [regolith(7_200, LOW)],
                    componentPicks: [
                        {recipeId: ITEM_CERAMIC_T2, path: [0], stacks: [regolith(7_200, HIGH)]},
                    ],
                }),
                recorder().builder
            )
        )
        expect(picked.batches[0].inputs).toEqual([regolith(7_200, HIGH)])
        expect(stats(picked, ITEM_CERAMIC_T2)).not.toBe(stats(unpicked, ITEM_CERAMIC_T2))
        expect(stats(picked, ITEM_LOADER_T2)).not.toBe(stats(unpicked, ITEM_LOADER_T2))
        expect(picked.batches[1].inputs).toContainEqual({
            itemId: ITEM_CERAMIC_T2,
            stats: stats(picked, ITEM_CERAMIC_T2),
            quantity: 600,
            sourceId: SHIP,
            crafted: true,
            batch: 0,
        })
    })

    test('each batch names the slot path of the craft it runs', () => {
        const plan = ok(planCraftChain(bayRequest(), recorder().builder))
        expect(plan.batches.map((b) => [b.recipeId, b.path])).toEqual([
            [ITEM_CERAMIC_T2, [0]],
            [ITEM_LOADER_T2, []],
        ])
    })

    test('a component whose raw picks fall short refuses with the shortfall', () => {
        const result = planCraftChain(
            bayRequest({
                stock: [regolith(7_200, LOW)],
                componentPicks: [
                    {recipeId: ITEM_CERAMIC_T2, path: [0], stacks: [regolith(1_200, HIGH)]},
                ],
            }),
            recorder().builder
        )
        expect(result.ok).toBe(false)
        if (result.ok) return
        expect(result.reason).toBe('picks')
        expect(result.recipeId).toBe(ITEM_CERAMIC_T2)
        expect(result.level).toBe(1)
        expect(result.path).toEqual([0, 0])
        expect(result.missing).toEqual([{itemId: ITEM_REGOLITH_T2, quantity: 6_000}])
    })

    test('a component whose raw picks cover the slot exactly books without drawing stock', () => {
        const plan = ok(
            planCraftChain(
                bayRequest({
                    stock: [regolith(7_200, LOW)],
                    componentPicks: [
                        {
                            recipeId: ITEM_CERAMIC_T2,
                            path: [0],
                            stacks: [regolith(1_200, HIGH), regolith(6_000, LOW)],
                        },
                    ],
                }),
                recorder().builder
            )
        )
        expect(plan.batches[0].inputs).toEqual([regolith(1_200, HIGH), regolith(6_000, LOW)])
    })

    test('picks for another position or recipe leave the plan as before', () => {
        const before = ok(planCraftChain(bayRequest(), recorder().builder))
        const after = ok(
            planCraftChain(
                bayRequest({
                    componentPicks: [
                        {recipeId: ITEM_CERAMIC_T2, path: [1], stacks: [regolith(7_200, HIGH)]},
                        {recipeId: ITEM_CERAMIC, path: [0], stacks: [regolith(7_200, HIGH)]},
                    ],
                }),
                recorder().builder
            )
        )
        expect(after.batches).toEqual(before.batches)
    })
})

describe('craftableFromStock', () => {
    test('counts held components first, then crafts the rest', () => {
        const stock = new Map([
            [ITEM_PLASMA_CELL, 400],
            [ITEM_GAS_T1, 6_000],
        ])
        expect(craftableFromStock(ITEM_ENGINE_T1, stock)).toEqual({
            quantity: 1,
            crafts: [{itemId: ITEM_PLASMA_CELL, quantity: 200}],
        })
        stock.set(ITEM_GAS_T1, 8_000)
        expect(craftableFromStock(ITEM_ENGINE_T1, stock)).toEqual({
            quantity: 2,
            crafts: [{itemId: ITEM_PLASMA_CELL, quantity: 800}],
        })
    })

    test('crafts nothing when the hold covers the recipe', () => {
        const stock = new Map([[ITEM_PLASMA_CELL, 1_300]])
        expect(craftableFromStock(ITEM_ENGINE_T1, stock)).toEqual({quantity: 2, crafts: []})
    })

    test('stops at the limit and names only the crafts that quantity needs', () => {
        const stock = new Map([
            [ITEM_PLASMA_CELL, 400],
            [ITEM_GAS_T1, 8_000],
        ])
        expect(craftableFromStock(ITEM_ENGINE_T1, stock, 1)).toEqual({
            quantity: 1,
            crafts: [{itemId: ITEM_PLASMA_CELL, quantity: 200}],
        })
    })

    test('names components before the components they are crafted from', () => {
        const stock = new Map([
            [ITEM_PLASMA_CELL_T2, 600],
            [ITEM_GAS_T1, 6_000],
        ])
        expect(craftableFromStock(ITEM_ENGINE_T2, stock)).toEqual({
            quantity: 1,
            crafts: [
                {itemId: ITEM_ENGINE_T1, quantity: 1},
                {itemId: ITEM_PLASMA_CELL, quantity: 600},
            ],
        })
    })

    test('crafts a module from raw at any depth', () => {
        const stock = new Map([
            [ITEM_GAS_T3, 8_400],
            [ITEM_GAS_T2, 7_200],
            [ITEM_GAS_T1, 6_000],
        ])
        expect(craftableFromStock(ITEM_ENGINE_T3, stock)).toEqual({
            quantity: 1,
            crafts: [
                {itemId: ITEM_PLASMA_CELL_T3, quantity: 600},
                {itemId: ITEM_ENGINE_T2, quantity: 1},
                {itemId: ITEM_PLASMA_CELL_T2, quantity: 600},
                {itemId: ITEM_ENGINE_T1, quantity: 1},
                {itemId: ITEM_PLASMA_CELL, quantity: 600},
            ],
        })
    })

    test('sibling components draw on one stock, bound by the scarcer raw', () => {
        const stock = new Map([
            [ITEM_ORE_T1, 9_000],
            [ITEM_GAS_T1, 6_000],
        ])
        expect(craftableFromStock(ITEM_GATHERER_T1, stock)).toEqual({
            quantity: 2,
            crafts: [
                {itemId: ITEM_BEAM, quantity: 600},
                {itemId: ITEM_REACTOR, quantity: 600},
            ],
        })
    })

    test('credits held components at each slot before crafting the shortfall', () => {
        const stock = new Map([
            [ITEM_BEAM, 450],
            [ITEM_ORE_T1, 1_500],
            [ITEM_REACTOR, 600],
        ])
        expect(craftableFromStock(ITEM_GATHERER_T1, stock)).toEqual({
            quantity: 2,
            crafts: [{itemId: ITEM_BEAM, quantity: 150}],
        })
    })

    test('a recipe the stock cannot start counts zero', () => {
        expect(craftableFromStock(ITEM_ENGINE_T1, new Map([[ITEM_ORE_T1, 99_999]]))).toEqual({
            quantity: 0,
            crafts: [],
        })
    })

    test('agrees with planCraftChain on what the stock covers', () => {
        const stock = [{itemId: ITEM_PLASMA_CELL, stats: GAS_STATS, quantity: 400}, gas(8_000)]
        const counted = craftableFromStock(
            ITEM_ENGINE_T1,
            new Map(stock.map((s) => [s.itemId, s.quantity]))
        )
        const request = (quantity: number): CraftChainRequest => ({
            recipeId: ITEM_ENGINE_T1,
            quantity,
            booking: {kind: 'craft', crafter: {entityId: SHIP, speed: 1000, drain: 1}},
            energy: 10_000_000,
            generator: {capacity: 10_000_000, recharge: 10},
            inputs: [],
            stock,
        })
        expect(ok(planCraftChain(request(counted.quantity), recorder().builder)).booked).toBe(
            counted.quantity
        )
        const over = planCraftChain(request(counted.quantity + 1), recorder().builder)
        expect(over.ok ? over.booked : 0).toBeLessThanOrEqual(counted.quantity)
    })
})

describe('planCraftChain Workshop placement', () => {
    const now = new Date('2026-07-11T12:00:00Z')
    const day = new Date(now.getTime() + 86_400_000)
    const busy = (id: number, socket: number): JobWindow => ({
        id,
        socket,
        owner: 'alice',
        startsAt: now,
        completesAt: day,
        recipeId: 1,
        quantity: 1,
        deposited: true,
    })

    function workshopRequest(
        sockets: CraftChainWorkshopPlacement['sockets'],
        jobs: JobWindow[],
        quantity = 50
    ): CraftChainRequest {
        const first = sockets.find((s) => s !== null) ?? {speed: 1000, drain: 1500}
        return cellRequest({
            quantity,
            booking: {
                kind: 'craftjob',
                shipId: SHIP,
                workshopId: 30n,
                workshopCrafter: first,
                placement: {sockets, jobs, start: now, now, dropoffSeconds: () => 60},
            },
        })
    }

    test('a job predicted onto a higher-drain socket is sized to fit one charge there', () => {
        const plan = ok(
            planCraftChain(
                workshopRequest(
                    [
                        {speed: 1000, drain: 1500},
                        {speed: 1000, drain: 3000},
                    ],
                    [busy(1, 0)]
                ),
                recorder().builder
            )
        )
        const first = plan.batches[0]
        expect(first.window?.socket).toBe(1)
        expect(first.quantity).toBe(49)
        expect(first.energyCost).toBeLessThanOrEqual(first.energyBefore)
        expect(plan.batches.map((b) => b.window?.socket)).toEqual([1, 1])
    })

    test('each job arrives after the previous drop-off and the recharge between them', () => {
        const plan = ok(
            planCraftChain(
                workshopRequest([{speed: 1000, drain: 3000}], [], 60),
                recorder().builder
            )
        )
        expect(kinds(plan)).toEqual(['C49', 'R', 'C11'])
        const recharge = plan.steps[1]
        if (recharge.kind !== 'recharge') throw new Error('expected a recharge')
        const [a, b] = plan.batches
        expect(a.window?.arrivesAt).toEqual(new Date(now.getTime() + 60_000))
        expect(b.window?.arrivesAt.getTime()).toBe(
            (a.window?.arrivesAt.getTime() ?? 0) + recharge.duration * 1000 + 60_000
        )
        expect(b.window?.startsAt).toEqual(b.window?.arrivesAt)
    })

    test('a queue with room for one job books one and names the queue', () => {
        const jobs = Array.from({length: JOB_QUEUE_CAP - 1}, (_, i) => busy(i + 1, 0))
        const plan = ok(
            planCraftChain(
                workshopRequest([{speed: 1000, drain: 3000}], jobs, 60),
                recorder().builder
            )
        )
        expect(plan.booked).toBe(49)
        expect(plan.capped).toBe(true)
        expect(plan.limit).toEqual({reason: 'queue'})
    })

    test('a full queue with nothing to bump refuses', () => {
        const jobs = Array.from({length: JOB_QUEUE_CAP}, (_, i) => busy(i + 1, 0))
        const result = planCraftChain(
            workshopRequest([{speed: 1000, drain: 1500}], jobs),
            recorder().builder
        )
        expect(result.ok).toBe(false)
        if (!result.ok) expect(result.reason).toBe('queue')
    })
})
