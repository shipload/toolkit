import {
    composeIdleResolve,
    getLocationType,
    getLocationTypeName,
    LocationType,
    type Shipload,
} from '@shipload/sdk'
import {type Action, UInt64} from '@wharfkit/antelope'
import {Command} from 'commander'
import {parseInt64} from '../../lib/args'
import {getGameSeed, getShipload} from '../../lib/client'
import type {EntityContext, EntitySubcommand} from '../../lib/entity-scope'
import {withValidation} from '../../lib/errors'
import {jsonStringify} from '../../lib/format'
import {projectedCoords} from '../../lib/projection'
import {getAccountName, transact} from '../../lib/session'
import {getEntityRow, getEntitySnapshot, type EntitySnapshot} from '../../lib/snapshot'
import {ValidationError} from '../../lib/validate'

export function validateShip(
    snap: EntitySnapshot,
    player: string,
    location: {x: bigint; y: bigint}
) {
    if (snap.owner !== player)
        throw new ValidationError(`Ship ${snap.id} is owned by ${snap.owner}, not ${player}.`)
    const coords = projectedCoords(snap)
    if (coords.x !== location.x || coords.y !== location.y)
        throw new ValidationError(
            `Ship ${snap.id} is at (${coords.x}, ${coords.y}), not (${location.x}, ${location.y}).`
        )
}

export function validateFound(
    snap: EntitySnapshot,
    player: string,
    location: {x: bigint; y: bigint},
    type: LocationType,
    founded: boolean
) {
    if (snap.owner !== player)
        throw new ValidationError(`Ship ${snap.id} is owned by ${snap.owner}, not ${player}.`)
    if (snap.coordinates.x !== location.x || snap.coordinates.y !== location.y)
        throw new ValidationError(
            `Ship ${snap.id} is at (${snap.coordinates.x}, ${snap.coordinates.y}), not (${location.x}, ${location.y}).`
        )
    if (type !== LocationType.PLANET)
        throw new ValidationError(
            `Location (${location.x}, ${location.y}) is ${getLocationTypeName(type)}, not a planet.`
        )
    if (founded)
        throw new ValidationError(`Location (${location.x}, ${location.y}) is already founded.`)
}

export function buildAction(
    sl: Shipload,
    player: string,
    id: bigint,
    location: {x: bigint; y: bigint}
) {
    return sl.actions.found(player, id, location)
}

export function foundActions(
    snap: EntitySnapshot,
    stored: {x: bigint; y: bigint},
    location: {x: bigint; y: bigint},
    action: Action,
    sl: Shipload
): Action[] {
    if (stored.x === location.x && stored.y === location.y) return [action]
    if (snap.coordinates.x !== location.x || snap.coordinates.y !== location.y)
        throw new ValidationError(
            `Ship ${snap.id} is at (${stored.x}, ${stored.y}), not (${location.x}, ${location.y}).`
        )
    const actions = composeIdleResolve(
        {id: UInt64.from(snap.id), lanes: snap.lanes, holds: snap.holds},
        action,
        sl.actions,
        new Date()
    )
    if (actions.length === 1)
        throw new ValidationError(
            `Resolve ship ${snap.id} first with shiploadcli ship ${snap.id} resolve.`
        )
    return actions
}

export async function submitAction(
    args: Parameters<typeof transact>[0],
    description: string,
    json: boolean
) {
    if (!json) return transact(args, {description})
    const output: string[] = []
    const original = console.log
    let result: Awaited<ReturnType<typeof transact>>
    try {
        console.log = (...parts: unknown[]) => {
            output.push(parts.map(String).join(' '))
        }
        result = await transact(args, {description})
    } finally {
        console.log = original
    }
    console.log(jsonStringify({status: result.status, txid: result.txid, output}))
    return result
}

export const SUBCOMMAND: EntitySubcommand = {
    name: 'found',
    description: 'Found a planet',
    appliesTo: ['ship'],
    build: (ctx: EntityContext) =>
        new Command('found')
            .description('Found an unclaimed planet with this ship')
            .argument('<x>', 'planet x coordinate', parseInt64)
            .argument('<y>', 'planet y coordinate', parseInt64)
            .option('--estimate', 'show the action without submitting')
            .option('--json', 'emit JSON')
            .action(async (x: bigint, y: bigint, opts: {estimate?: boolean; json?: boolean}) =>
                withValidation(async () => {
                    const location = {x, y}
                    const player = getAccountName()
                    const [snap, row, seed, sl] = await Promise.all([
                        getEntitySnapshot(ctx.entityId),
                        getEntityRow(ctx.entityId),
                        getGameSeed(),
                        getShipload(),
                    ])
                    validateFound(
                        snap,
                        player,
                        location,
                        getLocationType(seed, location),
                        await sl.influence.isFounded(location)
                    )
                    const action = buildAction(sl, player, ctx.entityId, location)
                    const stored = {
                        x: BigInt(row.coordinates.x.toString()),
                        y: BigInt(row.coordinates.y.toString()),
                    }
                    const actions = foundActions(snap, stored, location, action, sl)
                    if (opts.estimate) {
                        console.log(
                            opts.json
                                ? jsonStringify({actions})
                                : `Actions: ${actions.map((a) => `${a.account}::${a.name}`).join(', ')}`
                        )
                        return
                    }
                    await submitAction(
                        {actions},
                        `Founding planet (${x}, ${y}) with ship ${ctx.entityId}`,
                        Boolean(opts.json)
                    )
                })
            ),
}
