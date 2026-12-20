import {
    bundleSelectorActions,
    accumulateCargoSelections,
    assertCraftInputs,
    assertCraftPlanInputs,
    type CargoSelection,
    renderSelectedInputs,
    resolveCargoSelections,
} from '../../lib/cargo-selectors'
import {
    cargoKey,
    ServerTypes,
    CRAFT_CHAIN_BATCH_CAP,
    CRAFT_PLAN_BATCH_CAP,
    calc_craft_duration,
    getItem,
    getRecipe,
    type IncomingSource,
    planCraftChain,
    type Shipload,
} from '@shipload/sdk'
import type {Action} from '@wharfkit/antelope'
import {Command} from 'commander'
import {
    ALL_ENTITY_TYPES,
    type EntityTypeName,
    parseUint16,
    parseUint32,
    parseUint64,
} from '../../lib/args'
import {decideUseRecharge} from '../../lib/auto-recharge'
import {
    type ProjectedCargoStack,
    projectCargoFromSnapshot,
    unreservedCargo,
} from '../../lib/cargo-projection'
import {formatCargoRef, safeItemName} from '../../lib/cargo-table'
import {type ResolvedCargoInput, toCargoItem} from '../../lib/cargo-resolve'
import {getShipload, server} from '../../lib/client'
import {
    craftChainBooked,
    craftChainRefusal,
    isSingleBatch,
    renderCraftChain,
    shipCraftChainFromSnapshot,
} from '../../lib/craft-chain'
import {assertEntityType, type EntityContext, type EntitySubcommand} from '../../lib/entity-scope'
import {assertNotBoth, withValidation} from '../../lib/errors'
import {buildIncomingSources, estimateCraft, pickCrafterLane} from '../../lib/estimate'
import {renderIssues} from '../../lib/feasibility'
import {formatDateTimeUTC} from '../../lib/format'
import {renderEstimate} from '../../lib/render-estimate'
import {getAccountName, transact} from '../../lib/session'
import {
    depotDependencies,
    parseCraftStorageSource,
    prepareDepotSource,
    prepareWarehouseSource,
    renderTakeEstimate,
    storageWorkWindow,
    takeQuoteWindow,
    warehouseEstimateMessage,
} from '../../lib/storage-source'
import {getEntitySnapshot} from '../../lib/snapshot'
import {ValidationError} from '../../lib/validate'
import {
    AUTO_RESOLVE_OPTION,
    maybeAwaitAndPrint,
    TRACK_OPTION,
    WAIT_OPTION,
    type WaitableOptions,
} from '../../lib/wait'
import {buildAction as buildRechargeAction} from './recharge'

export interface CraftOpts {
    entityType: EntityTypeName
    entityId: bigint
    recipeId: number
    quantity: number
    inputs: ResolvedCargoInput[]
    target?: bigint
}

export async function buildAction(opts: CraftOpts, shipload?: Shipload): Promise<Action> {
    const sl = shipload ?? (await getShipload())
    const cargoInputs = opts.inputs.map(toCargoItem)
    return sl.actions.craft(opts.entityId, opts.recipeId, opts.quantity, cargoInputs, opts.target)
}

type CraftCliOptions = WaitableOptions & {
    estimate?: boolean
    force?: boolean
    recharge?: boolean
    autoRecharge?: boolean
    target?: bigint
    from?: string
}

export function craftActions(take: Action[], craft: Action, recharge?: Action): Action[] {
    return [...take, ...(recharge ? [recharge] : []), craft]
}

export function assertStorageSingleBatch(
    fromStorage: boolean,
    single: boolean,
    kind: 'depot' | 'warehouse' = 'depot'
): void {
    if (fromStorage && !single) {
        throw new ValidationError(
            kind === 'warehouse'
                ? '--from supports one craft action; lower the quantity or load the inputs first'
                : '--from supports one craft action; lower the quantity or take the inputs first with depottake'
        )
    }
}

export async function validateRecipeSlotTotals(
    recipeId: number,
    quantity: number,
    resolved: ResolvedCargoInput[],
    planning = false
): Promise<void> {
    const recipeRes = (await server.readonly('getrecipe', {
        output_item_id: recipeId,
    })) as unknown as {
        recipes: {inputs: {item_id: number; quantity: number}[]; source_subclasses?: number[]}[]
    }
    const catalog = getRecipe(recipeId)
    const recipe =
        recipeRes.recipes?.[0] ??
        (planning && catalog
            ? {
                  inputs: catalog.inputs.map((input) => ({
                      item_id: input.itemId,
                      quantity: input.quantity,
                  })),
                  source_subclasses: catalog.sourceSubclasses,
              }
            : undefined)
    if (!recipe) return
    const donors = (recipe.source_subclasses ?? catalog?.sourceSubclasses ?? []).map(Number)
    const slots = recipe.inputs.map((slot) => ({
        itemId: Number(slot.item_id),
        quantity: Number(slot.quantity),
        stacks: [] as ResolvedCargoInput[],
    }))
    for (const input of resolved) {
        const slot = slots.find((entry) =>
            donors.includes(entry.itemId)
                ? donors.includes(input.itemId)
                : entry.itemId === input.itemId
        )
        if (!slot)
            throw new ValidationError(
                `Recipe ${recipeId} does not accept input ${input.itemId}:${input.stackId}.`
            )
        slot.stacks.push(input)
    }
    let occupiedSlots = 0
    const boundaries = new Map<bigint, number>()
    for (const slot of slots) {
        if (slot.itemId === 0) continue
        const provided = slot.stacks.reduce((sum, input) => sum + input.quantity, 0)
        const required = slot.quantity * quantity
        if (provided !== required) {
            throw new ValidationError(
                `recipe input slot for item ${slot.itemId} needs ${required} units (${slot.quantity} × ${quantity}), got ${provided}`
            )
        }
        if (slot.quantity > 0) {
            occupiedSlots++
            const perUnit = BigInt(slot.quantity)
            let offset = 0n
            for (const input of slot.stacks.slice(0, -1)) {
                offset += BigInt(input.quantity)
                if (offset % perUnit === 0n) continue
                const unit = offset / perUnit
                boundaries.set(unit, (boundaries.get(unit) ?? 0) + 1)
            }
        }
    }
    if (
        planning &&
        (occupiedSlots > 32 || [...boundaries.values()].some((count) => occupiedSlots + count > 32))
    )
        throw new ValidationError(
            `The 32 input entry limit is too small for one batch of recipe ${recipeId}.`
        )
}

function mergeIncomingCargo(
    stacks: ProjectedCargoStack[],
    incoming: IncomingSource[]
): ProjectedCargoStack[] {
    const merged = stacks.map((stack) => ({...stack}))
    for (const source of incoming) {
        for (const item of source.items) {
            const incomingItem = ServerTypes.cargo_item.from(item)
            const key = cargoKey(incomingItem)
            const index = merged.findIndex(
                (stack) => cargoKey(ServerTypes.cargo_item.from(stack)) === key
            )
            const quantity = BigInt(item.quantity.toString())
            if (index < 0) {
                merged.push({
                    item_id: BigInt(item.item_id.toString()),
                    stats: BigInt(item.stats.toString()),
                    quantity,
                    modules: item.modules ?? [],
                    entity_id:
                        item.entity_id == null ? undefined : BigInt(item.entity_id.toString()),
                })
            } else {
                merged[index] = {...merged[index], quantity: merged[index].quantity + quantity}
            }
        }
    }
    return merged
}

export async function runCraft(
    ctx: EntityContext,
    recipeId: number,
    quantity: number,
    inputs: CargoSelection[],
    options: CraftCliOptions
): Promise<void> {
    assertNotBoth(options, ['estimate', 'wait'], ['estimate', 'track'])
    await withValidation(async () => {
        const source = options.from ? parseCraftStorageSource(options.from) : undefined
        if (source && ctx.entityType !== 'ship')
            throw new ValidationError(`--from ${source.kind} requires a ship.`)
        const snap = await getEntitySnapshot(ctx.entityId)
        if (inputs.some((input) => typeof input === 'string'))
            assertEntityType(snap.type, ctx.entityType, ctx.entityId)
        const rawEntity = (await server.readonly('getentity', {
            entity_id: ctx.entityId,
        })) as unknown as ServerTypes.entity_info
        const incoming = await buildIncomingSources(ctx.entityId, rawEntity.holds ?? [])
        if (source && snap.owner !== String(getAccountName())) {
            throw new ValidationError(
                `You must own the ship to take cargo from ${source.kind === 'depot' ? 'a Depot' : 'a Warehouse'}.`
            )
        }
        const sl = source ? await getShipload() : undefined
        const storage =
            source && sl
                ? source.kind === 'depot'
                    ? await prepareDepotSource(
                          source.id,
                          ctx.entityId,
                          snap.coordinates,
                          inputs,
                          depotDependencies(sl),
                          {emptyDonors: true}
                      )
                    : await prepareWarehouseSource(
                          source.id,
                          ctx.entityId,
                          snap.coordinates,
                          inputs,
                          sl,
                          {emptyDonors: true}
                      )
                : undefined
        const resolved =
            storage?.inputs ??
            resolveCargoSelections(
                inputs,
                inputs.some((input) => typeof input === 'string')
                    ? unreservedCargo(snap)
                    : (mergeIncomingCargo(
                          projectCargoFromSnapshot(snap),
                          incoming
                      ) as unknown as ServerTypes.cargo_item[]),
                `${ctx.entityType} ${ctx.entityId}`,
                {
                    emptyDonors: true,
                    literalCargo: mergeIncomingCargo(
                        projectCargoFromSnapshot(snap),
                        incoming
                    ) as unknown as ServerTypes.cargo_item[],
                }
            )
        assertCraftInputs(resolved, quantity, false)
        await validateRecipeSlotTotals(recipeId, quantity, resolved, Boolean(options.autoRecharge))
        if (!options.autoRecharge || source?.kind === 'depot') assertCraftInputs(resolved, quantity)
        if (options.estimate && inputs.some((input) => typeof input === 'string'))
            console.log(renderSelectedInputs(resolved))
        const takeOptions =
            storage && source?.kind === 'depot' && options.estimate
                ? await (await getShipload()).shuttle.take({
                      shipId: ctx.entityId,
                      depotId: source.id,
                      items: resolved.map(toCargoItem),
                      candidates: [],
                  })
                : undefined
        const quote = takeOptions ? takeQuoteWindow(takeOptions) : undefined
        if (quote?.blocked) {
            console.log(quote.blocked)
            return
        }
        if (takeOptions && !quote?.finish) {
            console.log(renderTakeEstimate(takeOptions))
            return
        }
        const estimateIncoming = storage
            ? [
                  ...incoming,
                  {
                      holdId: 'storage',
                      until: quote?.finish ?? new Date(),
                      items: resolved.map(toCargoItem),
                  },
              ]
            : incoming
        const craftErrorHint = (): string => {
            const recipe = getRecipe(recipeId)
            const outputLabel = recipe
                ? `${safeItemName(recipe.outputItemId)} (recipe ${recipeId})`
                : `recipe ${recipeId}`
            const inputSummary = resolved
                .map((r) => `${r.quantity}× ${formatCargoRef(r.itemId, r.stackId)}`)
                .join(', ')
            return `tried to craft ${quantity}× ${outputLabel} using ${inputSummary}`
        }
        let rechargeRequested = Boolean(options.recharge)
        if (options.autoRecharge) {
            const req = shipCraftChainFromSnapshot(snap, {
                entityId: ctx.entityId,
                recipeId,
                quantity,
                inputs: resolved,
                target: options.target,
                incoming,
                recharge: rechargeRequested,
                now: new Date(),
            })
            if (storage) req.hold = undefined
            const plan = planCraftChain(req, (await getShipload()).actions)
            if (!plan.ok) throw craftChainRefusal(plan, recipeId, req.generator.capacity)
            assertCraftPlanInputs(plan.batches)
            const single = isSingleBatch(plan) && resolved.length <= 32
            assertStorageSingleBatch(Boolean(storage), single, source?.kind)
            if (!single) {
                if (options.estimate) {
                    console.log(
                        renderCraftChain({plan, recipeId, capacity: req.generator.capacity})
                    )
                    return
                }
                const result = await transact(
                    {
                        actions: await bundleSelectorActions(
                            inputs,
                            ctx.entityId,
                            plan.actions,
                            (await getShipload()).actions
                        ),
                    },
                    {
                        description: `Booking craft chain for recipe ${recipeId} x${plan.booked}`,
                        errorHint: craftErrorHint,
                    }
                )
                if (result.txid) console.log(craftChainBooked(plan, recipeId))
                await maybeAwaitAndPrint(ctx.entityId, options, result)
                return
            }
            rechargeRequested = plan.rechargeBefore
        }
        const est = await estimateCraft({
            entityId: ctx.entityId,
            recipeId,
            quantity,
            inputs: resolved,
            snapshot: snap,
            recharge: rechargeRequested,
            incoming: estimateIncoming,
        })
        if (options.estimate) {
            if (takeOptions) console.log(renderTakeEstimate(takeOptions))
            console.log(renderEstimate(est))
            if (quote?.finish) {
                const lane = pickCrafterLane(snap)
                if (lane && Number(lane.speed) > 0) {
                    const mass = resolved.reduce(
                        (sum, input) => sum + getItem(input.itemId).mass * input.quantity,
                        0
                    )
                    const duration = calc_craft_duration(Number(lane.speed), mass).toNumber()
                    const window = storageWorkWindow(
                        rawEntity,
                        'crafter',
                        new Date(),
                        quote.finish,
                        duration,
                        rechargeRequested ? Math.max(0, est.duration_s - duration) : undefined
                    )
                    console.log(
                        `Craft: ${formatDateTimeUTC(window.start)} to ${formatDateTimeUTC(window.finish)}`
                    )
                }
            } else if (source?.kind === 'warehouse' && storage && 'warehouse' in storage) {
                console.log(warehouseEstimateMessage(storage.warehouse as ServerTypes.entity_info))
            }
            return
        }
        const useRecharge = await decideUseRecharge({
            rechargeRequested,
            autoRecharge: Boolean(options.autoRecharge),
            baseEstimate: est,
            reestimateWithRecharge: () =>
                estimateCraft({
                    entityId: ctx.entityId,
                    recipeId,
                    quantity,
                    inputs: resolved,
                    snapshot: snap,
                    recharge: true,
                    incoming: estimateIncoming,
                }),
        })
        if (!useRecharge && !est.feasibility.ok) {
            console.error(renderIssues(est.feasibility.issues))
            if (!options.force) process.exit(1)
        }
        const action = await buildAction({
            entityType: ctx.entityType,
            entityId: ctx.entityId,
            recipeId,
            quantity,
            inputs: resolved,
            target: options.target,
        })
        const rechargeAction = useRecharge
            ? await buildRechargeAction({entityType: ctx.entityType, entityId: ctx.entityId})
            : undefined
        const submission =
            storage || rechargeAction
                ? {actions: craftActions(storage?.actions ?? [], action, rechargeAction)}
                : {action}
        const result = await transact(
            !storage && inputs.some((input) => typeof input === 'string')
                ? {
                      actions: await bundleSelectorActions(
                          inputs,
                          ctx.entityId,
                          submission.actions ?? [action],
                          (await getShipload()).actions
                      ),
                  }
                : submission,
            {
                description: useRecharge
                    ? `Recharge + craft recipe ${recipeId} x${quantity}`
                    : `Crafting recipe ${recipeId} x${quantity}`,
                errorHint: craftErrorHint,
            }
        )
        await maybeAwaitAndPrint(ctx.entityId, options, result)
    })
}

export const SUBCOMMAND: EntitySubcommand = {
    name: 'craft',
    description: 'Craft items from a recipe',
    appliesTo: ALL_ENTITY_TYPES,
    build: (ctx) =>
        new Command('craft')
            .description('Craft items from a recipe')
            .addHelpText(
                'before',
                'Requires: ship is idle; inputs are in cargo or the selected storage; Crafter module in a ship slot.\n'
            )
            .addHelpText(
                'after',
                `
Examples:
  # Select the largest available stacks
  shiploadcli ship 1 craft 10003 1 301:any:10

  # Craft 1× Plasma Cell T1 (recipe needs 32 Gas T1)
  shiploadcli ship 1 craft 10003 1 301:214202522:32

  # Craft 5× Plasma Cell T1 (32 × 5 = 160 Gas total from one stack)
  shiploadcli ship 1 craft 10003 5 301:214202522:160

  # Take the inputs from Depot 3 and craft in one transaction
  shiploadcli ship 1 craft 10003 5 301:214202522:160 --from depot:3

  # Load the inputs from Warehouse 2
  shiploadcli ship 1 craft 10003 5 301:214202522:160 --from warehouse:2

  # Same recipe, drawing from two Gas stacks (11 + 149 = 160)
  shiploadcli ship 1 craft 10003 5 301:214202522:11 301:888888888:149

  # Cross-craft: ship 1 crafts, output lands in co-located warehouse 2
  shiploadcli ship 1 craft 10003 1 301:214202522:32 --target 2

  # Craft 120× Plasma Cell T1, more than one energy reserve can supply, as batches with recharges between them
  shiploadcli ship 1 craft 10003 120 301:214202522:1200 --auto-recharge --estimate

Use \`shiploadcli ship N cargo\` to find item-ids and stack-ids.`
            )
            .argument('<recipe-id>', 'output item id from the recipe command', parseUint16)
            .argument('<quantity>', 'number of times to run the recipe', parseUint32)
            .argument(
                '<input...>',
                '<item-id>:<stack-id|any|best(STAT)>:<qty|all>: select cargo from the hold or --from storage; all applies to any.',
                accumulateCargoSelections
            )
            .option('--estimate', 'print duration/energy/cargo estimate without submitting')
            .option(
                '--from <source>',
                'take every input from a co-located depot:<id> or warehouse:<id>'
            )
            .option(
                '--target <entity-id>',
                'cross-craft: deposit the output into a co-located entity you own instead of this one',
                parseUint64
            )
            .addOption(WAIT_OPTION)
            .addOption(TRACK_OPTION)
            .addOption(AUTO_RESOLVE_OPTION)
            .option('--force', 'submit despite failed feasibility checks (advanced)')
            .option('--recharge', 'recharge to full energy before crafting')
            .option(
                '--auto-recharge',
                'recharge first only when energy is short, and book a quantity larger than one energy reserve can supply ' +
                    `as batches with recharges between them (up to ${CRAFT_PLAN_BATCH_CAP} batches, or ${CRAFT_CHAIN_BATCH_CAP} with --target; the receipt says how many it booked)`
            )
            .action(
                async (
                    recipeId: number,
                    quantity: number,
                    inputs: CargoSelection[],
                    opts: CraftCliOptions
                ) => {
                    await runCraft(ctx, recipeId, quantity, inputs, opts)
                }
            ),
}
