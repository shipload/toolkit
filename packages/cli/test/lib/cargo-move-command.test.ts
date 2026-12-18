import {describe, expect, test} from 'bun:test'
import {cargoMoveErrorHint} from '../../src/lib/cargo-move-command'

const input = {itemId: 5, stackId: 7n, quantity: 100}
const ship99 = {entityType: 'ship' as const, entityId: 99n}

describe('cargoMoveErrorHint', () => {
    for (const refusal of ['active entity must have loaders', 'entity has no matching worker module']) {
        test(`load refused with "${refusal}" names the reverse unload and the Depot route`, () => {
            const hint = cargoMoveErrorHint('load', ship99, 'ship', 102n, input, refusal)
            expect(hint).toBe(
                'ship 99 has no loaders. Install a Shuttle Bay in a compatible slot. If ship 102 has loaders, run `shiploadcli ship 102 unload ship 99 5:7:100`. ' +
                    'Otherwise move the cargo through a Depot at this location: ' +
                    '`shiploadcli ship 102 depotstore <depot-id> 5:7:100`, then `shiploadcli ship 99 depottake <depot-id> 5:7:100`.'
            )
        })
    }

    test('unload refused for missing loaders stores from this entity and takes into the other', () => {
        const hint = cargoMoveErrorHint(
            'unload',
            ship99,
            'ship',
            102n,
            input,
            'active entity must have loaders'
        )
        expect(hint).toBe(
            'ship 99 has no loaders. Install a Shuttle Bay in a compatible slot. If ship 102 has loaders, run `shiploadcli ship 102 load ship 99 5:7:100`. ' +
                'Otherwise move the cargo through a Depot at this location: ' +
                '`shiploadcli ship 99 depotstore <depot-id> 5:7:100`, then `shiploadcli ship 102 depottake <depot-id> 5:7:100`.'
        )
    })

    test('unload to a depot keeps the public-storage hint', () => {
        const hint = cargoMoveErrorHint(
            'unload',
            ship99,
            'depot',
            3n,
            input,
            'entities must have the same owner'
        )
        expect(hint).toBe('Depots are public storage: use `shiploadcli ship 99 depotstore 3 5:7:100`')
    })

    test('an unrelated refusal has no hint', () => {
        expect(cargoMoveErrorHint('load', ship99, 'ship', 102n, input, 'something else')).toBeUndefined()
    })
})

test('loader refusal names the hull slot', () => {
    expect(cargoMoveErrorHint('load', ship99, 'ship', 102n, input, 'active entity must have loaders', 11202)).toContain('install a Shuttle Bay in slot 0')
})
