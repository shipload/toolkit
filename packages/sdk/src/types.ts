import {
    type Int64Type,
    type UInt16,
    type UInt16Type,
    type UInt32,
    type UInt32Type,
    UInt64,
    type UInt64Type,
} from '@wharfkit/antelope'
import {ServerContract} from './contracts'
import {COORD_MAX, COORD_MIN} from './coordinates/constants'
import {compose, defineText, textRecord} from './text/registry'

export const PRECISION = 10000
export const MASS_UNITS_PER_TONNE = 10
export const MASS_STAT_SCALE = 100
export const CRAFT_ENERGY_DIVISOR = 1500

export const PLANETARY_STRUCTURE_Z = 0

export const CONTAINER_Z = 300

export const TRAVEL_MAX_DURATION = 86400

export const BASE_HAUL_PENALTY_MILLI = 300
export const HAULER_EFFICIENCY_DENOM = 10000

export const MIN_ORBITAL_ALTITUDE = 800
export const MAX_ORBITAL_ALTITUDE = 3000

export const MIN_TRANSFER_DISTANCE_PLANETARY_STRUCTURE = 100
export const MIN_TRANSFER_DISTANCE_ORBITAL_VESSEL = 200

export interface ClusterSlotType {
    hub: UInt64Type
    gx: number
    gy: number
}

export interface ShipLike {
    coordinates: ServerContract.Types.coordinates
    item_id?: UInt16Type
    hullmass?: UInt32
    energy?: UInt32
    engines?: ServerContract.Types.movement_stats
    generator?: ServerContract.Types.energy_stats
    loader_lanes?: ServerContract.Types.loader_lane[]
    hauler?: ServerContract.Types.hauler_stats
    capacity?: UInt32
    holds?: ServerContract.Types.hold[]
}

export interface CargoMassInfo {
    item_id: UInt16Type
    quantity: UInt32Type
}

export enum TaskType {
    IDLE = 0,
    TRAVEL = 1,
    RECHARGE = 2,
    LOAD = 3,
    UNLOAD = 4,
    GATHER = 5,
    WARP = 6,
    CRAFT = 7,
    TRANSIT = 9,
    UNWRAP = 10,
    UNDEPLOY = 11,
    LAUNCH = 12,
    DEMOLISH = 13,
    BUILDPLOT = 15,
    CHARGE = 16,
    UPGRADE = 17,
    SHUTTLE = 18,
    REFIT = 19,
    CONTRIBUTE = 20,
    /** @deprecated Renamed to CIVIC_DEPOSIT. */
    DEPOT_STORE = 21,
    /** @deprecated Renamed to CIVIC_WITHDRAW. */
    DEPOT_TAKE = 22,
    CIVIC_DEPOSIT = 21,
    CIVIC_WITHDRAW = 22,
    CIVIC_DRAW = 23,
    ARM_INSTALL = 24,
    ARM_REMOVE = 25,
}

export enum RefitOp {
    ADD = 0,
    REMOVE = 1,
    SWAP = 2,
}

export enum HoldKind {
    PULL = 1,
    PUSH = 2,
    GATHER = 3,
    BUILD = 4,
    FLIGHT = 5,
    UPGRADE = 6,
    SOURCE = 7,
    ARM = 8,
}

export enum LocationType {
    EMPTY = 0,
    PLANET = 1,
    ASTEROID = 2,
    NEBULA = 3,
    ICE_FIELD = 4,
}

export enum TaskCancelable {
    NEVER = 0,
    BEFORE_START = 1,
    ALWAYS = 2,
}

export type CoordinatesType =
    | Coordinates
    | ServerContract.Types.coordinates
    | {x: Int64Type; y: Int64Type; z?: UInt16Type}

export class Coordinates extends ServerContract.Types.coordinates {
    static from(value: CoordinatesType): Coordinates {
        return super.from(value) as Coordinates
    }

    equals(other: CoordinatesType): boolean {
        const coords = Coordinates.from(other)
        return this.x.equals(coords.x) && this.y.equals(coords.y)
    }

    toLocationId(): UInt64 {
        return coordsToLocationId(this)
    }
}

export function coordsToLocationId(coords: CoordinatesType): UInt64 {
    const c = Coordinates.from(coords)
    const x = BigInt(c.x.toString())
    const y = BigInt(c.y.toString())
    if (
        x < BigInt(COORD_MIN) ||
        x > BigInt(COORD_MAX) ||
        y < BigInt(COORD_MIN) ||
        y > BigInt(COORD_MAX)
    ) {
        throw new Error('coordinate out of int32 bounds')
    }
    const offset = BigInt(2147483648)
    const id = ((x + offset) << BigInt(32)) | (y + offset)
    return UInt64.from(id)
}

export function locationIdToCoords(id: UInt64Type): {x: number; y: number} {
    const value = BigInt(UInt64.from(id).toString())
    const offset = BigInt(2147483648)
    return {
        x: Number((value >> BigInt(32)) - offset),
        y: Number((value & BigInt('0xffffffff')) - offset),
    }
}

export interface Distance {
    origin: ServerContract.ActionParams.Type.coordinates
    destination: ServerContract.ActionParams.Type.coordinates
    distance: UInt16
}

export type ItemType = 'resource' | 'component' | 'module' | 'entity'
export type ResourceCategory = 'ore' | 'crystal' | 'gas' | 'regolith' | 'biomass'
export type ModuleType =
    | 'any'
    | 'engine'
    | 'generator'
    | 'gatherer'
    | 'loader'
    | 'warp'
    | 'crafter'
    | 'builder'
    | 'launcher'
    | 'storage'
    | 'hauler'
    | 'battery'
    | 'catcher'
    | 'aux'

export const RESOURCE_TIER_ADJECTIVES: Record<number, string> = textRecord(
    {
        1: 'Crude',
        2: 'Dense',
        3: 'Pure',
        4: 'Prime',
        5: 'Pristine',
        6: 'Radiant',
        7: 'Exotic',
        8: 'Mythic',
        9: 'Cosmic',
        10: 'Ascendant',
    },
    (tier) => `tier.resource.${tier}`
)

export const COMPONENT_TIER_PREFIXES: Record<number, string> = {}
export const MODULE_TIER_PREFIXES: Record<number, string> = {}

export const CATEGORY_LABELS: Record<ResourceCategory, string> = textRecord(
    {
        ore: 'Ore',
        crystal: 'Crystal',
        gas: 'Gas',
        regolith: 'Regolith',
        biomass: 'Biomass',
    },
    (category) => `category.${category}`
)

defineText({
    'compose.tier-suffix': '{name} (T{tier})',
    'compose.tier-tag': 'T{tier}',
    'compose.resource-name': '{tier} {category}',
    'category.resource': 'Resource',
})

export interface Item {
    id: number
    family: string
    name: string
    description: string
    color: string
    mass: number
    type: ItemType
    tier: number
    category?: ResourceCategory
    moduleType?: ModuleType
}

export function formatTier(tier: number): string {
    return compose('compose.tier-tag', {tier: String(tier)})
}

export function tierAdjective(tier: number): string {
    return RESOURCE_TIER_ADJECTIVES[tier] ?? formatTier(tier)
}
