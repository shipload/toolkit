import type {Coord} from '@shipload/sdk'
import type {Action} from '@wharfkit/antelope'
import {InvalidArgumentError} from 'commander'
import {parseUint16, parseUint32} from './args'

export interface GatherSpec {
    stratum: number
    quantity: number
}

export interface TripActionBuilder {
    travelplan(
        entities: {entityType: string; entityId: bigint}[],
        waypoints: Coord[],
        recharge: boolean
    ): Action
    gatherplan(
        sourceId: bigint,
        destinationId: bigint,
        stratum: number,
        quantity: number,
        recharge: boolean
    ): Action
}

export interface TripPlan {
    ship: {entityType: string; entityId: bigint}
    outbound: Coord[]
    gather?: GatherSpec
    inbound?: Coord[]
}

export function parseGatherSpec(s: string): GatherSpec {
    const parts = s.split(':')
    if (parts.length !== 2) {
        throw new InvalidArgumentError(`expected <stratum>:<quantity> (got "${s}")`)
    }
    const stratum = parseUint16(parts[0])
    const quantity = parseUint32(parts[1])
    if (quantity === 0) throw new InvalidArgumentError('quantity must be at least 1')
    return {stratum, quantity}
}

export function buildTripActions(builder: TripActionBuilder, plan: TripPlan): Action[] {
    const actions: Action[] = []
    const refs = [plan.ship]
    if (plan.outbound.length > 0) actions.push(builder.travelplan(refs, plan.outbound, true))
    if (plan.gather) {
        const id = plan.ship.entityId
        actions.push(builder.gatherplan(id, id, plan.gather.stratum, plan.gather.quantity, true))
    }
    if (plan.inbound && plan.inbound.length > 0) {
        actions.push(builder.travelplan(refs, plan.inbound, true))
    }
    return actions
}
