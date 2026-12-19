import {describe, expect, test} from 'bun:test'
import {LocationType} from '@shipload/sdk'
import {civicView} from '../../../src/commands/query/civic'

const charter = {epoch: 12, settling: false, buildable: false, queue: [], built: []} as any

describe('civic progress', () => {
    test('shows an unfounded location', () => {
        expect(civicView(false, charter, [], undefined)).toMatchObject({
            founded: false,
            epoch: 12,
            queue: [],
            share: null,
        })
    })
    test('shows an empty queue and zero standing total', () => {
        expect(
            civicView(true, charter, [], {citizenshipActive: 0n, locationActive: 0n} as any)
        ).toMatchObject({founded: true, queue: [], share: 0})
    })
    test('shows settling and head progress', () => {
        const view = civicView(
            true,
            {...charter, settling: true, queue: [{nodeId: 10001, cost: 100n, progress: 25n}]},
            [],
            undefined
        )
        expect(view.queue[0]).toMatchObject({progress: 25, state: 'settling'})
    })
})

test('uses standing at this world rather than across all worlds', () => {
    expect(
        civicView(true, charter, [], {
            standingActive: 80n,
            citizenshipActive: 25n,
            locationActive: 100n,
        } as any).share
    ).toBe(25)
})

test('includes the location type and planet requirement', () => {
    const view = civicView(false, charter, [], undefined, LocationType.ASTEROID)
    expect(view.locationType).toBe('Asteroid')
    expect(view.foundingRequirement).toBe('Founding needs a planet.')
})
