import {
    getItem,
    HoldKind,
    incomingSources,
    projectedCargoStacksAt,
    ServerTypes,
    type Shipload,
} from '@shipload/sdk'
import {Action, PermissionLevel} from '@wharfkit/antelope'
import {Command} from 'commander'
import {parseCargoInput, parseInt64} from '../../lib/args'
import {type ParsedCargoInput, resolveCargoInputs, toCargoItem} from '../../lib/cargo-resolve'
import {projectCargoFromSnapshot} from '../../lib/cargo-projection'
import {getShipload} from '../../lib/client'
import {loadConfig} from '../../lib/config'
import type {EntityContext, EntitySubcommand} from '../../lib/entity-scope'
import {withValidation} from '../../lib/errors'
import {jsonStringify} from '../../lib/format'
import {getAccountName} from '../../lib/session'
import {getEntityRow, getEntitySnapshot, type EntitySnapshot} from '../../lib/snapshot'
import {ValidationError} from '../../lib/validate'
import {submitAction, validateShip} from './found'

export function validateBundle(
    inputs: ParsedCargoInput[],
    cargo: ServerTypes.cargo_item[],
    unknownIncoming = false
) {
    const available = [...cargo]
    if (!inputs.length) throw new ValidationError('Give at least one item to contribute.')
    for (const input of inputs) {
        if (!Number.isSafeInteger(input.quantity) || input.quantity <= 0)
            throw new ValidationError(`Item ${input.itemId} quantity must be positive.`)
        const type = getItem(input.itemId).type
        if (type !== 'resource' && type !== 'component')
            throw new ValidationError(
                `Item ${input.itemId} is ${type}; contribute resources or components.`
            )
    }
    for (const input of inputs) {
        const stack = available.find(
            (row) =>
                Number(row.item_id) === input.itemId &&
                BigInt(row.stats.toString()) === input.stackId
        )
        const held = stack ? BigInt(stack.quantity.toString()) : 0n
        if (BigInt(input.quantity) > held) {
            const message = `Stack ${input.itemId}:${input.stackId}: wanted ${input.quantity}, held ${held} after queued tasks.`
            if (!unknownIncoming) throw new ValidationError(message)
            console.error(
                `Warning: ${message} An incoming delivery could not be checked; the contract will verify availability.`
            )
            const replacement = ServerTypes.cargo_item.from({
                item_id: input.itemId,
                stats: input.stackId,
                quantity: input.quantity,
                modules: stack?.modules ?? [],
                entity_id: stack?.entity_id,
            })
            if (stack) available[available.indexOf(stack)] = replacement
            else available.push(replacement)
        }
    }
    const resolved = resolveCargoInputs(inputs, available)
    for (const item of resolved) {
        if (item.modules.length || item.entityId !== undefined)
            throw new ValidationError(`Item ${item.itemId} has modules or an entity reference.`)
    }
    return resolved.map(toCargoItem)
}

export async function projectContributionCargo(snap: EntitySnapshot) {
    const cargo = projectCargoFromSnapshot(snap).map((item) => ServerTypes.cargo_item.from(item))
    const holds = (snap.holds ?? []).filter((h) =>
        [HoldKind.PUSH, HoldKind.GATHER, HoldKind.FLIGHT].includes(Number(h.kind))
    )
    if (!holds.length) return {cargo, unknownIncoming: false}
    const ids = [...new Set(holds.map((h) => String(h.counterpart.entity_id)))]
    const entries = await Promise.all(
        ids.map(async (id) => {
            try {
                return [id, await getEntityRow(BigInt(id))] as const
            } catch {
                return [id, undefined] as const
            }
        })
    )
    const counterparts = new Map(entries)
    const sources = incomingSources({id: snap.id, holds}, (id) => counterparts.get(id))
    const found = new Set(sources.map((source) => source.holdId))
    const unknownIncoming = holds.some((hold) => !found.has(String(hold.id)))
    const projected = projectedCargoStacksAt(
        {cargo, lanes: []},
        new Date(8640000000000000),
        sources
    )
    return {
        cargo: [...projected.values()]
            .filter((row) => row.quantity > 0n)
            .map(({item, quantity}) => ServerTypes.cargo_item.from({...item, quantity})),
        unknownIncoming,
    }
}

export function validateWorld(
    founded: boolean,
    location: {x: bigint; y: bigint},
    settling = false
) {
    if (!founded)
        throw new ValidationError(`Location (${location.x}, ${location.y}) is not founded.`)
    if (settling)
        throw new ValidationError(
            `The charter at (${location.x}, ${location.y}) is settling. Try again after settlement.`
        )
}

export function validateStorage(capacity: bigint | undefined, shipId: bigint) {
    if (capacity === undefined || capacity <= 0n)
        throw new ValidationError(`Ship ${shipId} has no cargo storage capacity.`)
}

export function buildActions(
    sl: Shipload,
    player: string,
    id: bigint,
    location: {x: bigint; y: bigint},
    bundle: ServerTypes.cargo_item[],
    permission = 'active'
) {
    const auth = [PermissionLevel.from(`${player}@${permission === 'owner' ? 'owner' : 'active'}`)]
    return [
        sl.actions.naturalize(player, location),
        ...sl.actions.contribute(player, id, location, bundle),
    ].map((action) => Action.from({...action, authorization: auth}))
}

export const SUBCOMMAND: EntitySubcommand = {
    name: 'contribute',
    description: 'Contribute cargo to a founded world',
    appliesTo: ['ship'],
    build: (ctx: EntityContext) =>
        new Command('contribute')
            .description('Contribute resources or components to a founded world')
            .argument('<x>', 'world x coordinate', parseInt64)
            .argument('<y>', 'world y coordinate', parseInt64)
            .argument('<item:stack:qty...>', 'cargo to contribute')
            .option('--estimate', 'show the actions without submitting')
            .option('--json', 'emit JSON')
            .action(
                async (
                    x: bigint,
                    y: bigint,
                    refs: string[],
                    opts: {estimate?: boolean; json?: boolean}
                ) =>
                    withValidation(async () => {
                        const location = {x, y}
                        const player = getAccountName()
                        const [snap, sl] = await Promise.all([
                            getEntitySnapshot(ctx.entityId),
                            getShipload(),
                        ])
                        validateShip(snap, player, location)
                        validateWorld(await sl.influence.isFounded(location), location)
                        validateWorld(
                            true,
                            location,
                            (await sl.influence.getCharter(location)).settling
                        )
                        validateStorage(snap.capacity, ctx.entityId)
                        const {cargo, unknownIncoming} = await projectContributionCargo(snap)
                        const bundle = validateBundle(
                            refs.map(parseCargoInput),
                            cargo,
                            unknownIncoming
                        )
                        const actions = buildActions(
                            sl,
                            player,
                            ctx.entityId,
                            location,
                            bundle,
                            loadConfig().permission
                        )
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
                            `Contribute ${refs.join(', ')} at (${x}, ${y})`,
                            Boolean(opts.json)
                        )
                    })
            ),
}
