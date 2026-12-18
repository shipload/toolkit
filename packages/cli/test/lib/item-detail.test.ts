import {expect, test} from 'bun:test'
import {itemDetail, renderItemDetail} from '../../src/lib/item-detail'

test('a hull lists its slots and the hulls it upgrades into', () => {
    const d = itemDetail(10210)
    expect(d.name).toBe('Roustabout (T1)')
    expect(d.description).toBe('A hull whose open slot takes any module.')
    expect(d.slots?.[2]).toEqual({index: 2, accepts: 'Any', max_tier: 1, output_pct: 60})
    expect(d.upgrades_into?.map((u) => u.item_id)).toEqual([10211, 10212, 10213, 10214, 10215, 10218])
    expect(d.upgraded_from).toEqual([])

    const out = renderItemDetail(d)
    expect(out).toContain('Roustabout (T1) · item 10210')
    expect(out).toContain('A hull whose open slot takes any module.')
    expect(out).toMatch(/#2\s+Any\s+up to T1\s+at 60%/)
    expect(out).toContain('Upgrades into:')
    expect(out).toContain('Prospector (T1)')
    expect(out).toContain('10218')
})

test('an upgraded hull names the hull it comes from', () => {
    const d = itemDetail(10211)
    expect(d.upgraded_from?.map((u) => u.item_id)).toEqual([10210])
    expect(renderItemDetail(d)).toContain('Upgraded from:')
})

test('a structure lists its slots and its next tier', () => {
    const d = itemDetail(11202)
    expect(d.type).toBe('entity')
    expect(d.slots?.length).toBeGreaterThan(0)
    expect(d.upgrades_into?.map((u) => u.item_id)).toEqual([12202])
})

test('a module lists the hulls that run it, best output first', () => {
    const d = itemDetail(10102)
    expect(d.slots).toBeUndefined()
    const pcts = d.runs_in?.map((g) => g.output_pct) ?? []
    expect(pcts).toEqual([...pcts].sort((a, b) => b - a))
    const groupOf = (id: number) =>
        d.runs_in?.find((g) => g.hulls.some((h) => h.item_id === id))?.output_pct
    expect(groupOf(11203)).toBe(200)
    expect(groupOf(10211)).toBe(100)
    expect(groupOf(10210)).toBe(60)

    const out = renderItemDetail(d)
    expect(out).toContain('Runs in:')
    expect(out).toMatch(/100%:.*Prospector \(T1\)/)
})

test('a resource shows its description alone', () => {
    const d = itemDetail(101)
    expect(d.slots).toBeUndefined()
    expect(d.runs_in).toBeUndefined()
    expect(renderItemDetail(d)).toContain(d.description)
})

test('an unknown id is refused by name', () => {
    expect(() => itemDetail(65000)).toThrow('No item with id 65000')
})

test('storage hull detail includes base cargo capacity', () => {
    expect(renderItemDetail(itemDetail(10200))).toContain('hull mass 1900 t')
    expect(renderItemDetail(itemDetail(10200))).toContain('Cargo capacity (base):')
    expect(renderItemDetail(itemDetail(11202))).toContain('Cargo capacity (base):')
})
