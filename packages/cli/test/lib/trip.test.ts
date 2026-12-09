import {describe, expect, test} from 'bun:test'
import {buildTripActions, parseGatherSpec, type TripActionBuilder} from '../../src/lib/trip'

function recordingBuilder() {
    const calls: unknown[][] = []
    const builder: TripActionBuilder = {
        travelplan: (...args) => {
            calls.push(['travelplan', ...args])
            return {name: 'travelplan'} as never
        },
        gatherplan: (...args) => {
            calls.push(['gatherplan', ...args])
            return {name: 'gatherplan'} as never
        },
    }
    return {builder, calls}
}

const ship = {entityType: 'ship', entityId: 108n}

describe('parseGatherSpec', () => {
    test('reads stratum and quantity', () => {
        expect(parseGatherSpec('1159:600')).toEqual({stratum: 1159, quantity: 600})
    })

    test('rejects a spec without a quantity', () => {
        expect(() => parseGatherSpec('1159')).toThrow('<stratum>:<quantity>')
    })

    test('rejects a zero quantity', () => {
        expect(() => parseGatherSpec('1159:0')).toThrow()
    })

    test('rejects a stratum past the uint16 range', () => {
        expect(() => parseGatherSpec('70000:10')).toThrow()
    })
})

describe('buildTripActions', () => {
    test('outbound, gather and return go out in that order', () => {
        const {builder, calls} = recordingBuilder()
        const actions = buildTripActions(builder, {
            ship,
            outbound: [{x: -1, y: -4}],
            gather: {stratum: 1159, quantity: 600},
            inbound: [{x: 0, y: 0}],
        })
        expect(actions.map((a) => (a as unknown as {name: string}).name)).toEqual([
            'travelplan',
            'gatherplan',
            'travelplan',
        ])
        expect(calls[0]).toEqual([
            'travelplan',
            [{entityType: 'ship', entityId: 108n}],
            [{x: -1, y: -4}],
            true,
        ])
        expect(calls[1]).toEqual(['gatherplan', 108n, 108n, 1159, 600, true])
        expect(calls[2]).toEqual([
            'travelplan',
            [{entityType: 'ship', entityId: 108n}],
            [{x: 0, y: 0}],
            true,
        ])
    })

    test('skips empty legs', () => {
        const {builder} = recordingBuilder()
        const actions = buildTripActions(builder, {
            ship,
            outbound: [],
            gather: {stratum: 3, quantity: 10},
            inbound: [],
        })
        expect(actions.map((a) => (a as unknown as {name: string}).name)).toEqual(['gatherplan'])
    })

    test('a plain route is one travelplan', () => {
        const {builder} = recordingBuilder()
        const actions = buildTripActions(builder, {ship, outbound: [{x: 2, y: 2}]})
        expect(actions).toHaveLength(1)
    })
})
