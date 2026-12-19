import {describe, expect, test} from 'bun:test'
import {ServerTypes, Shipload} from '@shipload/sdk'
import {Chains} from '@wharfkit/common'
import {Action} from '@wharfkit/antelope'
import {
    buildActions,
    validateBundle,
    validateStorage,
    validateWorld,
} from '../../../src/commands/action/contribute'

const cargo = [ServerTypes.cargo_item.from({item_id: 101, stats: 0, quantity: 10, modules: []})]
const item = {itemId: 101, stackId: 0n, quantity: 2}
describe('contribution bundle', () => {
    test('accepts resources held by the ship', () =>
        expect(validateBundle([item], cargo)).toHaveLength(1))
    test('refuses empty bundles', () => expect(() => validateBundle([], cargo)).toThrow())
    test('refuses missing and excessive cargo', () =>
        expect(() => validateBundle([{...item, quantity: 11}], cargo)).toThrow())
    test('refuses a module', () =>
        expect(() => validateBundle([{itemId: 10100, stackId: 0n, quantity: 1}], cargo)).toThrow())
    test('refuses zero quantity', () =>
        expect(() => validateBundle([{...item, quantity: 0}], cargo)).toThrow())
    test('refuses installed modules', () =>
        expect(() =>
            validateBundle(
                [item],
                [
                    ServerTypes.cargo_item.from({
                        item_id: 101,
                        stats: 0,
                        quantity: 10,
                        modules: [{type: 'storage'}],
                    }),
                ]
            )
        ).toThrow())
    test('refuses entity references', () =>
        expect(() =>
            validateBundle(
                [item],
                [
                    ServerTypes.cargo_item.from({
                        item_id: 101,
                        stats: 0,
                        quantity: 10,
                        modules: [],
                        entity_id: 5,
                    }),
                ]
            )
        ).toThrow())
    test('builds the naturalize and paired contribute actions in order', () => {
        const action = (account: string, name: string) =>
            Action.from({account, name, authorization: [], data: ''})
        const sl = {
            actions: {
                naturalize: () => action('game', 'naturalize'),
                contribute: () => [action('platform', 'contribute'), action('game', 'contribute')],
            },
        } as any
        const actions = buildActions(sl, 'alice', 1n, {x: 1n, y: 2n}, [])
        expect(actions.map((a) => `${a.account}::${a.name}`)).toEqual([
            'game::naturalize',
            'platform::contribute',
            'game::contribute',
        ])
        expect(actions.map((a) => a.authorization.map(String))).toEqual([
            ['alice@active'],
            ['alice@active'],
            ['alice@active'],
        ])
    })
})

test('refuses an unfounded world', () => {
    expect(() => validateWorld(false, {x: 1n, y: 2n})).toThrow('not founded')
})

test('builds authorized actions with the SDK', () => {
    const sl = new Shipload(Chains.Jungle4)
    const actions = buildActions(sl, 'alice', 1n, {x: 1n, y: 2n}, [cargo[0]])
    expect(actions.map((a) => String(a.name))).toEqual(['naturalize', 'contribute', 'contribute'])
    expect(actions.map((a) => String(a.account))).toEqual([
        'eon.shipload',
        'nex.shipload',
        'eon.shipload',
    ])
    expect(actions.map((a) => a.authorization.map(String))).toEqual([
        ['alice@active'],
        ['alice@active'],
        ['alice@active'],
    ])
})

test('uses owner authorization for an owner-key session', () => {
    const sl = new Shipload(Chains.Jungle4)
    const actions = buildActions(sl, 'alice', 1n, {x: 1n, y: 2n}, [cargo[0]], 'owner')
    expect(actions.map((a) => a.authorization.map(String))).toEqual([
        ['alice@owner'],
        ['alice@owner'],
        ['alice@owner'],
    ])
})

test('rejects a settling world and zero capacity', () => {
    expect(() => validateWorld(true, {x: 1n, y: 2n}, true)).toThrow('settling')
    expect(() => validateStorage(0n, 1n)).toThrow('storage')
})

test('reports wanted and held quantities for a missing stack', () => {
    expect(() => validateBundle([{itemId: 101, stackId: 27n, quantity: 4}], [])).toThrow(
        /101:27.*4.*0/
    )
})
