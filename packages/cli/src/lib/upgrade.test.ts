import {describe, expect, test} from 'bun:test'
import {
    requireEligibleSource,
    requireUpgradeRecipe,
    upgradeCargoItems,
    upgradeIssues,
    validateUpgradeInputs,
} from './upgrade'
import {ValidationError} from './validate'

const ROUSTABOUT = 10210
const PROSPECTOR_T1 = 10211
const WAREHOUSE_T2 = 11202

function input(itemId: number, quantity: number, stackId = 1n) {
    return {itemId, stackId, quantity, modules: []}
}

describe('requireUpgradeRecipe', () => {
    test('returns the recipe for an upgrade target', () => {
        const recipe = requireUpgradeRecipe(PROSPECTOR_T1)
        expect(recipe.sourceSubclasses).toContain(ROUSTABOUT)
    })

    test('a fresh-build entity points at craft and deploy', () => {
        expect(() => requireUpgradeRecipe(WAREHOUSE_T2)).toThrow(ValidationError)
        try {
            requireUpgradeRecipe(WAREHOUSE_T2)
        } catch (e) {
            const err = e as ValidationError
            expect(err.message).toContain('Warehouse')
            expect(err.message).toContain('not an upgrade')
            expect(String(err.suggestion)).toContain('deploy')
        }
    })
})

describe('requireEligibleSource', () => {
    test('accepts a target whose item is a source subclass', () => {
        expect(() =>
            requireEligibleSource(requireUpgradeRecipe(PROSPECTOR_T1), ROUSTABOUT)
        ).not.toThrow()
    })

    test('names the upgrades the target does have', () => {
        try {
            requireEligibleSource(requireUpgradeRecipe(12202), ROUSTABOUT)
            throw new Error('expected a ValidationError')
        } catch (e) {
            const err = e as ValidationError
            expect(err).toBeInstanceOf(ValidationError)
            expect(String(err.suggestion)).toContain(String(PROSPECTOR_T1))
        }
    })
})

describe('validateUpgradeInputs', () => {
    const recipe = requireUpgradeRecipe(PROSPECTOR_T1)
    const [plasma, plate] = recipe.inputs.filter(
        (i) => !(recipe.sourceSubclasses ?? []).includes(i.itemId)
    )

    test('accepts exact quantities for every non-hull slot, split across stacks', () => {
        expect(() =>
            validateUpgradeInputs(recipe, [
                input(plasma.itemId, plasma.quantity - 1, 1n),
                input(plasma.itemId, 1, 2n),
                input(plate.itemId, plate.quantity),
            ])
        ).not.toThrow()
    })

    test('rejects a short slot with the required count', () => {
        expect(() =>
            validateUpgradeInputs(recipe, [
                input(plasma.itemId, plasma.quantity - 1),
                input(plate.itemId, plate.quantity),
            ])
        ).toThrow(`needs ${plasma.quantity}`)
    })

    test('rejects an item the recipe does not take', () => {
        expect(() =>
            validateUpgradeInputs(recipe, [
                input(plasma.itemId, plasma.quantity),
                input(plate.itemId, plate.quantity),
                input(301, 5),
            ])
        ).toThrow('does not take')
    })

    test('rejects the hull itself as an input', () => {
        expect(() =>
            validateUpgradeInputs(recipe, [
                input(plasma.itemId, plasma.quantity),
                input(plate.itemId, plate.quantity),
                input(ROUSTABOUT, 1),
            ])
        ).toThrow('does not take')
    })
})

describe('upgradeCargoItems', () => {
    test('carries each stack id and its modules', () => {
        const modules = [{type: 1, installed: null}] as never
        const [item] = upgradeCargoItems([{itemId: 10003, stackId: 77n, quantity: 4, modules}])
        expect(Number(item.item_id)).toBe(10003)
        expect(item.stats.toString()).toBe('77')
        expect(Number(item.quantity)).toBe(4)
        expect(item.modules).toHaveLength(1)
    })
})

describe('upgradeIssues', () => {
    const ok = {
        builderId: 1n,
        targetId: 2n,
        builderAt: {x: 0n, y: 0n},
        targetAt: {x: 0n, y: 0n},
        hasBuilder: true,
        generatorCapacity: 1000,
        energy: 800,
        energyCost: 500,
        targetIdle: true,
    }

    test('a ready builder has no issues', () => {
        expect(upgradeIssues(ok)).toEqual([])
    })

    test('lists every blocker with a next step', () => {
        const issues = upgradeIssues({
            ...ok,
            hasBuilder: false,
            targetAt: {x: 3n, y: -1n},
            targetIdle: false,
            energy: 100,
        })
        expect(issues.join('\n')).toContain('Builder module')
        expect(issues.join('\n')).toContain('(3, -1)')
        expect(issues.join('\n')).toContain('idle')
        expect(issues.join('\n')).toContain('--recharge')
    })

    test('energy above generator capacity cannot be fixed by recharging', () => {
        const issues = upgradeIssues({...ok, energyCost: 1500})
        expect(issues.join('\n')).toContain('capacity')
        expect(issues.join('\n')).not.toContain('--recharge')
    })

    test('builder and target must differ', () => {
        expect(upgradeIssues({...ok, targetId: 1n}).join('\n')).toContain('itself')
    })
})
