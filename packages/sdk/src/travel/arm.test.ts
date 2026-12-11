import {expect, test} from 'bun:test'
import {ServerContract} from '../contracts'
import {EntityClass} from '../data/kind-registry'
import {calc_arm_duration} from './travel'

test('Arm duration sums the local transfer duration of each module', () => {
    const module = (item_id: number) =>
        ServerContract.Types.cargo_item.from({
            item_id,
            stats: 796,
            quantity: 1,
            modules: [],
        })
    expect(calc_arm_duration(0, EntityClass.PlanetaryStructure, [module(10101)])).toBe(391)
    expect(calc_arm_duration(0, EntityClass.PlanetaryStructure, [module(11104)])).toBe(495)
    expect(
        calc_arm_duration(0, EntityClass.PlanetaryStructure, [
            module(11101),
            module(11101),
            module(11104),
        ])
    ).toBe(1485)
})
