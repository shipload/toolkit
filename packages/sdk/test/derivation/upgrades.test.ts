import {expect, test} from 'bun:test'
import {
    eligibleUpgrades,
    type UpgradeLadderNode,
    upgradeLadder,
} from '../../src/derivation/upgrades'
import {
    ITEM_ROUSTABOUT_T1A_PACKED,
    ITEM_PROSPECTOR_T1A_PACKED,
    ITEM_TENDER_T1A_PACKED,
    ITEM_TUG_T1A_PACKED,
    ITEM_TUG_T2A_PACKED,
    ITEM_PORTER_T1A_PACKED,
    ITEM_SMITH_T1A_PACKED,
    ITEM_PROSPECTOR_T2A_PACKED,
    ITEM_PROSPECTOR_T2B_PACKED,
    ITEM_DREDGER_T2A_PACKED,
    ITEM_DREDGER_T3A_PACKED,
    ITEM_TENDER_T3A_PACKED,
    ITEM_STEWARD_T2A_PACKED,
    ITEM_WRANGLER_T2A_PACKED,
    ITEM_ARTISAN_T2A_PACKED,
    ITEM_OUTFITTER_T2A_PACKED,
    ITEM_PORTER_T2A_PACKED,
    ITEM_PORTER_T2B_PACKED,
    ITEM_TENDER_T2A_PACKED,
    ITEM_TENDER_T2B_PACKED,
    ITEM_WRIGHT_T1A_PACKED,
    ITEM_WAREHOUSE_T2_PACKED,
    ITEM_WAREHOUSE_T3_PACKED,
    ITEM_DEPOT_T1_PACKED,
} from '../../src/data/item-ids'

test('eligibleUpgrades returns the immediate branches of a Roustabout T1', () => {
    const targets = eligibleUpgrades(ITEM_ROUSTABOUT_T1A_PACKED)
        .map((r) => r.outputItemId)
        .sort()
    expect(targets).toEqual(
        [
            ITEM_PROSPECTOR_T1A_PACKED,
            ITEM_TENDER_T1A_PACKED,
            ITEM_WRIGHT_T1A_PACKED,
            ITEM_TUG_T1A_PACKED,
            ITEM_PORTER_T1A_PACKED,
            ITEM_SMITH_T1A_PACKED,
        ].sort()
    )
})

test('eligibleUpgrades returns the immediate branches of a Prospector T1', () => {
    const targets = eligibleUpgrades(ITEM_PROSPECTOR_T1A_PACKED)
        .map((r) => r.outputItemId)
        .sort()
    expect(targets).toEqual([ITEM_PROSPECTOR_T2A_PACKED].sort())
})

test('eligibleUpgrades returns the tier entry of a Tender T1', () => {
    const targets = eligibleUpgrades(ITEM_TENDER_T1A_PACKED).map((r) => r.outputItemId)
    expect(targets).toEqual([ITEM_TENDER_T2A_PACKED])
})

test('eligibleUpgrades lists every mutation a Porter T2 donates to', () => {
    const targets = eligibleUpgrades(ITEM_PORTER_T2A_PACKED)
        .map((r) => r.outputItemId)
        .sort()
    expect(targets).toEqual(
        [
            ITEM_PORTER_T2B_PACKED,
            ITEM_DREDGER_T2A_PACKED,
            ITEM_STEWARD_T2A_PACKED,
            ITEM_ARTISAN_T2A_PACKED,
            ITEM_OUTFITTER_T2A_PACKED,
        ].sort()
    )
})

test('a convergent mutation is one recipe reached from each donor', () => {
    const fromTender = eligibleUpgrades(ITEM_TENDER_T2A_PACKED).find(
        (r) => r.outputItemId === ITEM_WRANGLER_T2A_PACKED
    )
    const fromTug = eligibleUpgrades(ITEM_TUG_T2A_PACKED).find(
        (r) => r.outputItemId === ITEM_WRANGLER_T2A_PACKED
    )
    expect(fromTender).toBeDefined()
    expect(fromTender).toBe(fromTug!)
})

test('eligibleUpgrades takes a T2 Second-step hull to its own T3 tier entry only', () => {
    expect(eligibleUpgrades(ITEM_TENDER_T2B_PACKED).map((r) => r.outputItemId)).toEqual([
        ITEM_TENDER_T3A_PACKED,
    ])
    expect(eligibleUpgrades(ITEM_DREDGER_T2A_PACKED).map((r) => r.outputItemId)).toEqual([
        ITEM_DREDGER_T3A_PACKED,
    ])
})

test('eligibleUpgrades is empty for an item with no upgrade edges', () => {
    expect(eligibleUpgrades(ITEM_TENDER_T3A_PACKED)).toEqual([])
})

const ids = (nodes: UpgradeLadderNode[]) => nodes.map((n) => n.itemId).sort()

test('upgradeLadder walks every reachable upgrade from a Roustabout', () => {
    const ladder = upgradeLadder(ITEM_ROUSTABOUT_T1A_PACKED)
    expect(ladder.itemId).toBe(ITEM_ROUSTABOUT_T1A_PACKED)
    expect(ladder.sources).toEqual([])
    expect(ids(ladder.upgrades)).toEqual(
        eligibleUpgrades(ITEM_ROUSTABOUT_T1A_PACKED)
            .map((r) => r.outputItemId)
            .sort()
    )
    const prospector = ladder.upgrades.find((n) => n.itemId === ITEM_PROSPECTOR_T1A_PACKED)
    const t2 = prospector?.next.find((n) => n.itemId === ITEM_PROSPECTOR_T2A_PACKED)
    expect(ids(t2?.next ?? [])).toContain(ITEM_DREDGER_T2A_PACKED)
})

test('upgradeLadder walks back to the hulls an item comes from', () => {
    const ladder = upgradeLadder(ITEM_DREDGER_T2A_PACKED)
    const [parent] = ladder.sources
    expect(parent.itemId).toBe(ITEM_PROSPECTOR_T2A_PACKED)
    expect(parent.next[0].itemId).toBe(ITEM_PROSPECTOR_T1A_PACKED)
    expect(parent.next[0].next[0].itemId).toBe(ITEM_ROUSTABOUT_T1A_PACKED)
})

test('upgradeLadder follows a structure line', () => {
    const ladder = upgradeLadder(ITEM_WAREHOUSE_T2_PACKED)
    expect(ids(ladder.upgrades)).toEqual([ITEM_WAREHOUSE_T3_PACKED])
    expect(ladder.upgrades[0].next).toEqual([])
})

test('upgradeLadder is empty for an item with no upgrades', () => {
    expect(upgradeLadder(ITEM_DEPOT_T1_PACKED)).toEqual({
        itemId: ITEM_DEPOT_T1_PACKED,
        upgrades: [],
        sources: [],
    })
})
