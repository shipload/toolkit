import {expect, test} from 'bun:test'
import {upgradeLadder} from '@shipload/sdk'
import {renderUpgradeLadder} from '../../src/lib/upgrade-ladder'

test('the ladder prints upgrades indented by step', () => {
    const out = renderUpgradeLadder(upgradeLadder(10211))
    expect(out).toContain('Upgrade ladder for Prospector (T1) 10211:')
    expect(out).toContain('Comes from:\n    Roustabout (T1) 10210')
    expect(out).toMatch(/Upgrades into:\n {4}Prospector \(T2\) 11212\n {6}\S/)
    expect(out).toContain('      Dredger (T2) 11214')
    expect(out).toContain('`recipe <item-id>`')
})

test('a structure prints its own line', () => {
    const out = renderUpgradeLadder(upgradeLadder(11202))
    expect(out).toContain('Upgrades into:\n    Warehouse (T3) 12202')
    expect(out).not.toContain('Comes from:')
})

test('an item with no upgrades says so', () => {
    expect(renderUpgradeLadder(upgradeLadder(10219))).toContain(
        'Depot (T1) 10219 has no upgrades and comes from none.'
    )
})
