import {expect, test} from 'bun:test'
import {ServerContract} from '@shipload/sdk'
import {renderUpgradeHints, slotUpgrades} from '../../src/lib/upgrade-hints'

function fitted(modules: [number, number, number][]): ServerContract.Types.module_entry[] {
    return modules.map(([type, itemId, stats]) =>
        ServerContract.Types.module_entry.from({type, installed: {item_id: itemId, stats}})
    )
}

const GATHERER_MODULES = fitted([
    [2, 10101, 158065],
    [1, 10100, 218325],
    [0, 10102, 223565013],
])

test('a gatherer Roustabout is pointed at the Prospector alone, biggest raise first', () => {
    const ups = slotUpgrades({item_id: 10210, modules: GATHERER_MODULES})
    expect(ups.map((u) => u.item_id)).toEqual([10211])
    expect(ups[0].name).toBe('Prospector (T1)')
    expect(ups[0].slots[0]).toEqual({
        slot: 2,
        module: 'Limpet Bay (T1)',
        from_pct: 60,
        to_slot: 2,
        to_pct: 100,
    })
    expect(ups[0].slots.map((s) => s.slot)).toEqual([2, 0, 1])
})

test('a Prospector is pointed at the next tier when it raises a slot', () => {
    const ups = slotUpgrades({item_id: 10211, modules: GATHERER_MODULES})
    expect(ups.map((u) => u.item_id)).toEqual([11212])
    expect(ups[0].slots.map((s) => [s.slot, s.from_pct, s.to_pct])).toEqual([
        [0, 85, 90],
        [1, 85, 90],
    ])
})

test('an entity with no hull item or no upgrades gets no hint', () => {
    expect(slotUpgrades({item_id: 0, modules: GATHERER_MODULES})).toEqual([])
    expect(slotUpgrades({item_id: 10219, modules: []})).toEqual([])
})

test('the hint names each hull, the raised slots and how to build it', () => {
    const out = renderUpgradeHints(slotUpgrades({item_id: 10210, modules: GATHERER_MODULES}))
    expect(out).toContain('Upgrades that raise slot output:')
    expect(out).toContain('Prospector (T1) 10211:')
    expect(out).toContain('#2 Limpet Bay (T1) 60% → 100%')
    expect(out).toContain('`recipe <item-id>`')
    expect(renderUpgradeHints([])).toBeNull()
})
