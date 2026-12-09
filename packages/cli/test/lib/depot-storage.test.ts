import {describe, expect, test} from 'bun:test'
import {calcCargoItemMass, ServerTypes} from '@shipload/sdk'
import {depotAllowanceRefusal, renderDepotStorage} from '../../src/lib/depot-storage'

function view(stored: number, reserved: number, cap: number): ServerTypes.depot_view {
    return ServerTypes.depot_view.from({
        player_cap: cap,
        stored_mass: stored,
        reserved_mass: reserved,
        rows: [],
    })
}

const ORE = ServerTypes.cargo_item.from({item_id: 101, quantity: 6000, stats: 0, modules: []})

describe('renderDepotStorage', () => {
    test('names the allowance with used, cap, and free mass', () => {
        const out = renderDepotStorage(3n, view(796_480, 0, 1_300_400))
        expect(out).toContain('Your allowance: 79648 t used of 130040 t, 50392 t free')
    })

    test('counts stores on the way against the free mass', () => {
        const out = renderDepotStorage(3n, view(796_480, 100_000, 1_300_400))
        expect(out).toContain(
            'Your allowance: 79648 t used of 130040 t, 10000 t on the way, 40392 t free'
        )
    })
})

describe('depotAllowanceRefusal', () => {
    test('passes a bundle that fits the free mass', () => {
        expect(depotAllowanceRefusal(view(0, 0, 1_300_400), [ORE])).toBeUndefined()
    })

    test('refuses a bundle past the allowance with stored, adding, and limit', () => {
        const need = Number(calcCargoItemMass(ORE))
        const cap = 1_300_400
        const have = cap - need + 10
        const out = depotAllowanceRefusal(view(have - 10, 10, cap), [ORE])
        expect(out).toBe(
            `You have ${have / 10} t stored at this depot; adding ${need / 10} t would pass the 130040 t limit for one account.`
        )
    })
})
