import {
    cargoRef,
    cargoKey,
    CIVIC_BUNDLE_ENTRY_CAP,
    projectedCargoStacksAt,
    decodeStat,
    getCarriedItemStatSlots,
    type LandedDeposit,
    ServerTypes,
    type Shipload,
} from '@shipload/sdk'
import type {Action} from '@wharfkit/antelope'
import {Command} from 'commander'
import {parseCargoInput, parseUint64, parseUint64List} from '../../lib/args'
import {projectCargoFromSnapshot} from '../../lib/cargo-projection'
import {toBigIntOrUndefined} from '../../lib/cargo-build'
import {type ResolvedCargoInput, resolveCargoInputs} from '../../lib/cargo-resolve'
import {getShipload} from '../../lib/client'
import type {EntityContext, EntitySubcommand} from '../../lib/entity-scope'
import {withValidation} from '../../lib/errors'
import {getAccountName, transact} from '../../lib/session'
import {resolveShuttleCandidatePool} from '../../lib/shuttle-candidates'
import {depotAllowanceRefusal} from '../../lib/depot-storage'
import {bundleDepositResolve, landedDepositContext} from '../../lib/resolve-prompt'
import {formatShuttleReason} from '../../lib/shuttle-reason'
import {getEntityRow, getEntitySnapshot} from '../../lib/snapshot'
import {ValidationError} from '../../lib/validate'
import {maybeAwaitAndPrint, TRACK_OPTION, WAIT_OPTION, type WaitableOptions} from '../../lib/wait'
import {assertCandidatesNeedAuto, parseShuttledBy} from './craftjob'

type Direction = 'store' | 'take'

interface DepotCargoCliOptions extends WaitableOptions {
    shuttledBy?: bigint | 'auto'
    candidates?: bigint[]
    all?: boolean
    except?: string
}

export interface DepotCargoOpts {
    shipId: bigint
    depotId: bigint
    inputs: ResolvedCargoInput[]
    shuttledBy?: bigint
}

export function toCargoItems(inputs: ResolvedCargoInput[]): ServerTypes.cargo_item[] {
    return inputs.map((i) =>
        ServerTypes.cargo_item.from({
            ...cargoRef({
                item_id: i.itemId,
                stats: i.stackId,
                modules: i.modules,
                entity_id: i.entityId,
            }),
            quantity: i.quantity,
        })
    )
}

export function lockerAsCargo(rows: ServerTypes.depot_stack[]): ServerTypes.cargo_item[] {
    return rows.map(
        (r) =>
            ({
                item_id: r.item_id,
                quantity: r.quantity,
                stats: r.stats,
                modules: r.modules,
                entity_id: r.sequence_id,
            }) as unknown as ServerTypes.cargo_item
    )
}

export async function buildAction(
    direction: Direction,
    opts: DepotCargoOpts,
    shipload?: Shipload
): Promise<Action> {
    const sl = shipload ?? (await getShipload())
    const items = toCargoItems(opts.inputs)
    return direction === 'store'
        ? sl.actions.depotstore(opts.shipId, opts.depotId, items, opts.shuttledBy)
        : sl.actions.depottake(opts.shipId, opts.depotId, items, opts.shuttledBy)
}

export function allDepotRefs(cargo: ServerTypes.cargo_item[], excluded: number[]): string[] {
    const except = new Set(excluded)
    return cargo
        .filter((row) => !except.has(Number(row.item_id)))
        .map((row) => `${row.item_id}:${row.stats}:${row.quantity}`)
}

export function resolveAllDepotCargo(
    cargo: ServerTypes.cargo_item[],
    excluded: number[]
): ResolvedCargoInput[] {
    return cargo
        .filter((row) => !excluded.includes(Number(row.item_id)))
        .map((row) => ({
            itemId: Number(row.item_id),
            stackId: BigInt(row.stats.toString()),
            quantity: Number(row.quantity),
            modules: row.modules,
            entityId: toBigIntOrUndefined(row.entity_id),
        }))
}

export function chunkDepotInputs<T>(inputs: T[]): T[][] {
    const chunks: T[][] = []
    for (let i = 0; i < inputs.length; i += CIVIC_BUNDLE_ENTRY_CAP)
        chunks.push(inputs.slice(i, i + CIVIC_BUNDLE_ENTRY_CAP))
    return chunks
}

export function assertDepotChunkShuttle(count: number, shuttle: bigint | 'auto' | undefined): void {
    if (count > 1 && shuttle === 'auto')
        throw new ValidationError(
            'Multiple actions require an explicit --shuttled-by value or the default Depot shuttle.'
        )
}

function parseExclusions(value: string | undefined): number[] {
    if (value === undefined) return []
    return value.split(',').map((id) => {
        if (!/^\d+$/.test(id) || !Number.isSafeInteger(Number(id)))
            throw new ValidationError('--except must contain comma-separated item ids.')
        return Number(id)
    })
}

const selectorPattern = /^(\d+):(any|best\(([^():]+)\)):(\d+|all)$/

export function resolveDepotInputs(
    inputs: string[],
    cargo: ServerTypes.cargo_item[]
): ResolvedCargoInput[] {
    const used = new Map<string, number>()
    const resolved = inputs.flatMap((input): ResolvedCargoInput[] => {
        const match = selectorPattern.exec(input)
        if (!match) return resolveCargoInputs([parseCargoInput(input)], cargo)
        const itemId = Number(match[1])
        if (match[2] !== 'any' && match[4] === 'all')
            return resolveCargoInputs([parseCargoInput(input)], cargo)
        let statIndex: number | undefined
        if (match[2] !== 'any') {
            let slots: ReturnType<typeof getCarriedItemStatSlots> = []
            try {
                slots = getCarriedItemStatSlots(itemId)
            } catch {}
            const name = match[3].toLowerCase()
            const slot = slots.find((entry) =>
                [entry.key, entry.label, entry.abbreviation].some(
                    (value) => value.toLowerCase() === name
                )
            )
            if (!slot)
                throw new ValidationError(
                    `Unknown stat ${match[3]} for item ${itemId}. Valid stats: ${slots.map((entry) => entry.abbreviation).join(', ') || 'none'}.`
                )
            statIndex = slot.index
        }
        const stacks = cargo
            .filter((row) => Number(row.item_id) === itemId)
            .sort((a, b) => {
                if (statIndex !== undefined) {
                    const stat =
                        decodeStat(BigInt(b.stats.toString()), statIndex) -
                        decodeStat(BigInt(a.stats.toString()), statIndex)
                    if (stat) return stat
                }
                const quantity = Number(b.quantity) - Number(a.quantity)
                if (quantity) return quantity
                const left = BigInt(a.stats.toString())
                const right = BigInt(b.stats.toString())
                return left < right ? -1 : left > right ? 1 : 0
            })
        const available = stacks.reduce((sum, row) => sum + Number(row.quantity), 0)
        const requested = match[4] === 'all' ? available : Number(match[4])
        if (!Number.isSafeInteger(requested) || requested <= 0) {
            if (requested === 0 && available === 0)
                throw new ValidationError(`Item ${itemId}: 0 available.`)
            throw new ValidationError('cargo qty must be a positive integer')
        }
        if (requested > available)
            throw new ValidationError(
                `Item ${itemId}: ${available} available, requested ${requested}.`
            )
        let remaining = requested
        return stacks.flatMap((row) => {
            const quantity = Math.min(remaining, Number(row.quantity))
            remaining -= quantity
            return quantity
                ? [
                      {
                          itemId,
                          stackId: BigInt(row.stats.toString()),
                          quantity,
                          modules: row.modules,
                          entityId: toBigIntOrUndefined(row.entity_id),
                      },
                  ]
                : []
        })
    })
    for (const input of resolved) {
        const row = toCargoItems([input])[0]
        const key = cargoKey(row)
        if (used.has(key))
            throw new ValidationError(`Cargo input ${input.itemId}:${input.stackId} listed twice.`)
        const quantity = input.quantity
        const available = cargo
            .filter((entry) => cargoKey(ServerTypes.cargo_item.from(entry)) === key)
            .reduce((sum, entry) => sum + Number(entry.quantity), 0)
        if (quantity > available)
            throw new ValidationError(
                `Cargo input ${input.itemId}:${input.stackId} exceeds the available quantity ${available}.`
            )
        used.set(key, quantity)
    }
    return resolved
}

export function mergeDepotCargo(rows: ServerTypes.cargo_item[]): ServerTypes.cargo_item[] {
    const merged = new Map<string, ServerTypes.cargo_item>()
    for (const row of rows) {
        const item = ServerTypes.cargo_item.from(row)
        const key = cargoKey(item)
        const previous = merged.get(key)
        merged.set(
            key,
            previous
                ? ServerTypes.cargo_item.from({
                      ...previous,
                      quantity: Number(previous.quantity) + Number(item.quantity),
                  })
                : item
        )
    }
    return [...merged.values()]
}

export function limitToAvailable(
    projected: ServerTypes.cargo_item[],
    available: ServerTypes.cargo_item[]
) {
    const amounts = new Map(
        available.map((row) => [cargoKey(ServerTypes.cargo_item.from(row)), Number(row.quantity)])
    )
    const selected: ServerTypes.cargo_item[] = []
    const skipped: ServerTypes.cargo_item[] = []
    for (const row of projected) {
        const key = cargoKey(ServerTypes.cargo_item.from(row))
        const quantity = Number(row.quantity)
        const take = Math.min(quantity, amounts.get(key) ?? 0)
        amounts.set(key, (amounts.get(key) ?? 0) - take)
        if (take) selected.push(ServerTypes.cargo_item.from({...row, quantity: take}))
        if (quantity > take)
            skipped.push(ServerTypes.cargo_item.from({...row, quantity: quantity - take}))
    }
    return {available: selected, skipped}
}

async function resolveSource(
    sl: Shipload,
    direction: Direction,
    ctx: EntityContext,
    depotId: bigint,
    inputs: string[],
    landed: LandedDeposit[] = [],
    excluded?: number[]
): Promise<ResolvedCargoInput[]> {
    if (direction === 'store') {
        const snap = await getEntitySnapshot(ctx.entityId)
        const cargo = projectCargoFromSnapshot(snap) as unknown as ServerTypes.cargo_item[]
        let selected = cargo
        if (excluded) {
            const now = new Date()
            const present = [
                ...projectedCargoStacksAt(
                    {
                        cargo: snap.cargo.map((row) => ServerTypes.cargo_item.from(row)),
                        lanes: snap.lanes,
                        holds: snap.holds,
                    },
                    now
                ).values(),
            ]
                .filter((row) => row.quantity > 0n)
                .map((row) => ServerTypes.cargo_item.from({...row.item, quantity: row.quantity}))
            const result = limitToAvailable(
                cargo.filter((row) => !excluded.includes(Number(row.item_id))),
                present
            )
            selected = result.available
            if (result.skipped.length)
                console.log(
                    `Skipped cargo not available now: ${result.skipped.map((row) => `${row.item_id}:${row.stats}:${row.quantity}`).join(', ')}`
                )
        }
        const refs = excluded ? allDepotRefs(selected, []) : inputs
        if (!refs.length) throw new ValidationError('No cargo stacks selected to store.')
        return excluded ? resolveAllDepotCargo(selected, []) : resolveDepotInputs(refs, cargo)
    }
    const locker = await sl.entities.getDepot(depotId, getAccountName())
    const stored = mergeDepotCargo([
        ...lockerAsCargo(locker.rows),
        ...landed.flatMap((deposit) => deposit.cargo),
    ])
    const hint = `list what you have stored with \`shiploadcli depot ${depotId}\``
    if (stored.length === 0 && !inputs.some((input) => /^\d+:(any|best\([^)]+\)):/.test(input))) {
        throw new ValidationError(`You have nothing stored at Depot ${depotId}.`, hint)
    }
    try {
        return resolveDepotInputs(inputs, stored)
    } catch (e) {
        if (e instanceof ValidationError) {
            throw new ValidationError(`Your storage at Depot ${depotId}: ${e.message}`, hint)
        }
        throw e
    }
}

async function resolveAutoShuttledBy(
    sl: Shipload,
    direction: Direction,
    ctx: EntityContext,
    depotId: bigint,
    items: ServerTypes.cargo_item[],
    candidateIds: bigint[]
): Promise<bigint | undefined> {
    const candidates = await resolveShuttleCandidatePool(
        sl,
        depotId,
        ctx.entityId,
        candidateIds,
        getAccountName(),
        getEntityRow
    )
    const req = {shipId: ctx.entityId, depotId, items, candidates}
    const options = direction === 'store' ? await sl.shuttle.store(req) : await sl.shuttle.take(req)
    if (!options.auto) {
        throw new ValidationError(
            options.blocked
                ? formatShuttleReason(options.blocked)
                : 'No shuttle can carry this bundle.',
            "add a Depot id with --candidates, or drop --shuttled-by to use the Depot's own shuttle"
        )
    }
    return options.auto.shuttledBy !== undefined ? BigInt(options.auto.shuttledBy) : undefined
}

export async function runDepotCargo(
    direction: Direction,
    ctx: EntityContext,
    depotId: bigint,
    inputs: string[],
    options: DepotCargoCliOptions
): Promise<void> {
    await withValidation(async () => {
        assertCandidatesNeedAuto(options)
        if (options.all && inputs.length)
            throw new ValidationError('--all cannot be combined with cargo inputs.')
        if (options.except !== undefined && !options.all)
            throw new ValidationError('--except requires --all.')
        if (!options.all && !inputs.length)
            throw new ValidationError('Provide cargo inputs or use --all.')
        const excluded = options.all ? parseExclusions(options.except) : undefined
        for (const input of inputs) {
            const match = selectorPattern.exec(input)
            if (!match || (match[2] !== 'any' && match[4] === 'all')) parseCargoInput(input)
            else if (
                match[4] !== 'all' &&
                (!Number.isSafeInteger(Number(match[4])) || Number(match[4]) <= 0)
            )
                throw new ValidationError('cargo qty must be a positive integer')
        }
        const sl = await getShipload()
        const landed = direction === 'take' ? await landedDepositContext(depotId) : undefined
        const resolved = await resolveSource(
            sl,
            direction,
            ctx,
            depotId,
            inputs,
            landed?.landed,
            excluded
        )
        if (direction === 'store') {
            const refusal = depotAllowanceRefusal(
                await sl.entities.getDepot(depotId, getAccountName()),
                toCargoItems(resolved)
            )
            if (refusal) {
                throw new ValidationError(
                    refusal,
                    `see your allowance with \`shiploadcli depot ${depotId}\`, and take stored cargo back with depottake to free room`
                )
            }
        }
        const chunks = chunkDepotInputs(resolved)
        assertDepotChunkShuttle(chunks.length, options.shuttledBy)
        const actions: Action[] = []
        for (const chunk of chunks) {
            const shuttledBy =
                options.shuttledBy === 'auto'
                    ? await resolveAutoShuttledBy(
                          sl,
                          direction,
                          ctx,
                          depotId,
                          toCargoItems(chunk),
                          options.candidates ?? []
                      )
                    : options.shuttledBy
            actions.push(
                await buildAction(
                    direction,
                    {shipId: ctx.entityId, depotId, inputs: chunk, shuttledBy},
                    sl
                )
            )
        }
        const count = resolved.reduce((n, i) => n + i.quantity, 0)
        const bundle = landed
            ? bundleDepositResolve(landed, actions[0], sl.actions)
            : {actions, resolved: []}
        if (landed) bundle.actions.push(...actions.slice(1))
        const resolving = bundle.resolved.length
            ? ` (first resolving ${bundle.resolved.join(', ')} so its stored cargo lands)`
            : ''
        const result = await transact(
            {actions: bundle.actions},
            {
                description:
                    direction === 'store'
                        ? `Storing ${count} items from ${ctx.entityType}:${ctx.entityId} at depot ${depotId}`
                        : `Taking ${count} items from depot ${depotId} into ${ctx.entityType}:${ctx.entityId}${resolving}`,
            }
        )
        await maybeAwaitAndPrint(ctx.entityId, options, result)
    })
}

const SPECS: Record<
    Direction,
    {name: string; summary: string; requires: string; inputHelp: string; example: string}
> = {
    store: {
        name: 'depotstore',
        summary: 'Store cargo at a public Depot',
        requires:
            'Depots are public storage. Any player can store cargo at any Depot, and each player has a private allowance there ' +
            'up to the Depot capacity, shown by `shiploadcli depot N`. Only you can take back what you store.\n' +
            "Requires: this entity holds the cargo and is at the Depot's location. A shuttle carries the cargo: the Depot's " +
            'own bays by default, or the entity named by --shuttled-by.\n',
        inputHelp:
            '<item-id>:<stack-id>:<qty>: cargo to store from this entity. Repeat once per stack.',
        example: `
Examples:
  # Store Ore (item 101) from ship 6 at Depot 3
  shiploadcli ship 6 depotstore 3 101:any:10
  shiploadcli ship 6 depotstore 3 101:any:all
  shiploadcli ship 6 depotstore 3 '101:best(STR):10'

  # Store the hold except item 101
  shiploadcli ship 6 depotstore 3 --all --except 101

  # Let the CLI pick the fastest shuttle
  shiploadcli ship 6 depotstore 3 101:413333752:10 --shuttled-by auto

See stack ids with \`shiploadcli ship N cargo\` and your stored cargo with \`shiploadcli depot N\`.`,
    },
    take: {
        name: 'depottake',
        summary: 'Take your stored cargo back from a public Depot',
        requires:
            'Takes cargo you stored earlier with `depotstore` back into this entity.\n' +
            "Requires: this entity is at the Depot's location and has room for the cargo. A shuttle carries the cargo: the " +
            "Depot's own bays by default, or the entity named by --shuttled-by.\n",
        inputHelp: '<item-id>:<stack-id>:<qty>: stored cargo to take. Repeat once per stack.',
        example: `
Example:
  # Take Ore (item 101) from Depot 3 into ship 6
  shiploadcli ship 6 depottake 3 101:any:10
  shiploadcli ship 6 depottake 3 101:any:all
  shiploadcli ship 6 depottake 3 '101:best(STR):10'

See your stored cargo and its stack ids with \`shiploadcli depot N\`.`,
    },
}

function depotCargoSubcommand(direction: Direction): EntitySubcommand {
    const spec = SPECS[direction]
    return {
        name: spec.name,
        description: spec.summary,
        appliesTo: ['ship'],
        build: (ctx) => {
            const command = new Command(spec.name)
                .description(spec.summary)
                .addHelpText('before', spec.requires)
                .addHelpText('after', spec.example)
                .argument('<depot-id>', 'entity id of the Depot', parseUint64)
                .argument('[input...]', spec.inputHelp)
                .option(
                    '--shuttled-by <id|auto>',
                    'what shuttles the cargo: an entity id, a Depot id for its public bays, or auto ' +
                        "for the fastest; omitted uses the Depot's own shuttle",
                    parseShuttledBy
                )
                .option(
                    '--candidates <ids>',
                    'Depot ids to consider for auto shuttling, comma separated.',
                    parseUint64List
                )
                .addOption(WAIT_OPTION)
                .addOption(TRACK_OPTION)
                .action(async (depotId: bigint, inputs: string[], opts: DepotCargoCliOptions) => {
                    await runDepotCargo(direction, ctx, depotId, inputs ?? [], opts)
                })
            if (direction === 'store')
                command
                    .option('--all', 'store every stack in the hold')
                    .option('--except <items>', 'item ids to exclude from --all, comma separated')
            return command
        },
    }
}

export const STORE_SUBCOMMAND = depotCargoSubcommand('store')
export const TAKE_SUBCOMMAND = depotCargoSubcommand('take')
