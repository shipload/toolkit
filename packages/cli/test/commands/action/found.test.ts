import {describe, expect, test} from 'bun:test'
import {LocationType, ServerTypes, Shipload, TaskType} from '@shipload/sdk'
import {Chains} from '@wharfkit/common'
import {TimePoint, UInt64} from '@wharfkit/antelope'
import {buildAction, foundActions, validateFound} from '../../../src/commands/action/found'

const ship = {
    id: 1n,
    owner: 'alice',
    coordinates: {x: 3n, y: 4n},
    cargo: [],
    lanes: [],
    cargomass: 0n,
} as any
const location = {x: 3n, y: 4n}
describe('found preflight', () => {
    test('checks ownership', () =>
        expect(() => validateFound(ship, 'bob', location, LocationType.PLANET, false)).toThrow(
            'alice'
        ))
    test('checks location', () =>
        expect(() =>
            validateFound(ship, 'alice', {x: 9n, y: 4n}, LocationType.PLANET, false)
        ).toThrow('3, 4'))
    test('checks planet', () =>
        expect(() => validateFound(ship, 'alice', location, LocationType.EMPTY, false)).toThrow(
            'planet'
        ))
    test('checks founded', () =>
        expect(() => validateFound(ship, 'alice', location, LocationType.PLANET, true)).toThrow(
            'already founded'
        ))
    test('accepts a valid ship', () =>
        expect(() =>
            validateFound(ship, 'alice', location, LocationType.PLANET, false)
        ).not.toThrow())
})

test('builds the found action with player, ship and location', () => {
    const calls: unknown[] = []
    const sl = {
        actions: {
            found: (...args: unknown[]) => {
                calls.push(args)
                return 'action'
            },
        },
    } as any
    expect(buildAction(sl, 'alice', 1n, location)).toBe('action' as any)
    expect(calls).toEqual([['alice', 1n, location]])
})

test('founding uses stored coordinates and resolves completed travel first', () => {
    const target = {x: 3n, y: 4n}
    const current = {
        ...ship,
        coordinates: target,
        lanes: [
            {
                lane_key: UInt64.from(0),
                schedule: {
                    started: TimePoint.fromMilliseconds(Date.UTC(2020, 0, 1)),
                    tasks: [
                        ServerTypes.task.from({
                            type: TaskType.TRAVEL,
                            duration: 5,
                            cancelable: 0,
                            cargo: [],
                            couplings: [],
                            coordinates: target,
                        }),
                    ],
                },
            },
        ],
    }
    const sl = new Shipload(Chains.Jungle4)
    const action = buildAction(sl, 'alice', 1n, target)
    const actions = foundActions(current, {x: 0n, y: 0n}, target, action, sl)
    expect(actions.map((a) => String(a.name))).toEqual(['resolve', 'found'])
})

test('refuses founding at a queued destination before travel lands', () => {
    const target = {x: 3n, y: 4n}
    const current = {...ship, coordinates: {x: 0n, y: 0n}}
    const sl = new Shipload(Chains.Jungle4)
    expect(() =>
        foundActions(current, current.coordinates, target, buildAction(sl, 'alice', 1n, target), sl)
    ).toThrow('0, 0')
})
