import {
    findNearbyPlanets,
    formatDistance,
    getItem,
    getCarriedItemStatSlots,
    PRECISION,
} from '@shipload/sdk'
import {Checksum256, Name} from '@wharfkit/antelope'
import {InvalidArgumentError} from 'commander'
import type {Command} from 'commander'
import {parseEntityRefList, parseInt64, parseUint32} from '../../lib/args'
import {getGameSeed, getShipload} from '../../lib/client'
import {printError} from '../../lib/errors'
import {estimateGather, estimateGroupTravel, estimateTravel} from '../../lib/estimate'
import {renderIssues} from '../../lib/feasibility'
import {planRoute, sdkSystemGraph, type Coord, type RoutePlan} from '@shipload/sdk'
import * as scan from '@shipload/sdk/scan'
import {
    buildHypotheticalSnapshot,
    computeGroupPerLegReach,
    computePerLegReach,
    renderRoutePlan,
    routePlanToJson,
    type LegEstimate,
    type RouteMeta,
    type TripStops,
} from '../../lib/route-render'
import {projectRemainingSnapshotAt} from '../../lib/projection'
import {transact} from '../../lib/session'
import {type EntitySnapshot, getEntitySnapshot} from '../../lib/snapshot'
import {buildTripActions, type GatherSpec, parseGatherSpec} from '../../lib/trip'
import {preflightGather} from '../action/gather'
import {
    CandidateMismatchError,
    ConfirmationLimitError,
    createFindConfirmation,
    findServices,
    scanForResource,
    type ConfirmationBudget,
    type FindHit,
} from '../tools/find'
import {parseResourceSelector, type ResourceSelector} from '../../lib/resource-selector'
import {reachDepth} from '../../lib/reach'
import {ValidationError} from '../../lib/validate'

interface RouteOptions {
    corridor?: string
    maxLegs?: string
    queue?: boolean
    json?: boolean
    gather?: GatherSpec | {selector: ResourceSelector; quantity: number}
    within?: number
    return?: boolean
}

export const routeServices = {
    gameSeed: getGameSeed,
    snapshot: getEntitySnapshot,
    refreshState: async () => {
        await (await getShipload()).getState(true)
    },
    preflight: preflightGather,
    travel: estimateTravel,
    gather: estimateGather,
    shipload: getShipload,
    send: transact,
}

function parseRouteGather(
    input: string
): GatherSpec | {selector: ResourceSelector; quantity: number} {
    try {
        return parseGatherSpec(input)
    } catch (error) {
        const parts = input.split(':')
        if (parts.length === 2 && Number.isFinite(Number(parts[0]))) throw error
    }
    const separator = input.lastIndexOf(':')
    if (separator < 0)
        throw new InvalidArgumentError(`expected <selector>:<quantity> (got "${input}")`)
    const quantity = parseUint32(input.slice(separator + 1))
    if (quantity === 0) throw new InvalidArgumentError('quantity must be at least 1')
    return {selector: parseResourceSelector(input.slice(0, separator)), quantity}
}

class NoDepositError extends ValidationError {
    constructor(
        message: string,
        readonly epoch: number
    ) {
        super(message)
    }
}

interface SelectedDeposit {
    hit: FindHit
    selector: ResourceSelector
    epoch: number
}

async function selectDeposit(
    selector: ResourceSelector,
    quantity: number,
    origin: Coord,
    depth: number,
    reach: number,
    seed: Checksum256,
    radius: number,
    options: RouteOptions,
    budget: ConfirmationBudget,
    target?: Coord
): Promise<SelectedDeposit> {
    const state = await findServices.state()
    if (!state) throw new Error('Server state row not found on chain')
    await routeServices.refreshState()
    const candidates = scanForResource({
        resourceId: selector.itemIds[0],
        selector,
        origin: target ?? origin,
        depth,
        radius: target ? 0 : Math.ceil(radius),
        within: target ? undefined : radius,
        maxResults: Number.MAX_SAFE_INTEGER,
        gameSeed: seed,
        epochSeed: Checksum256.from(state.seed),
    })
    const confirm = createFindConfirmation(budget)
    for (const hit of candidates) {
        if (target) hit.distance = Math.hypot(target.x - origin.x, target.y - origin.y)
        if (hit.distance > radius) continue
        if (
            (origin.x !== hit.coord.x || origin.y !== hit.coord.y) &&
            !planRoute({
                origin,
                dest: hit.coord,
                perLegReach: reach,
                graph: sdkSystemGraph(seed, scan),
                corridorSlack: options.corridor ? Number(options.corridor) : undefined,
                maxLegs: options.maxLegs ? Number(options.maxLegs) : undefined,
            }).ok
        )
            continue
        let confirmed: Awaited<ReturnType<typeof confirm>>
        try {
            confirmed = await confirm(hit)
        } catch (err) {
            if (err instanceof ConfirmationLimitError)
                throw new NoDepositError(
                    `Search for ${selector.label} stopped after ${budget.limit} confirmation reads.`,
                    Number(state.epoch)
                )
            throw err
        }
        if (confirmed && confirmed.reserve >= quantity)
            return {hit: {...hit, reserve: confirmed.reserve}, selector, epoch: Number(state.epoch)}
    }
    throw new NoDepositError(
        target
            ? `No feasible deposit for ${selector.label} at (${target.x}, ${target.y})${Number.isFinite(radius) ? ` within ${radius} light-years` : ''}.`
            : `No feasible deposit for ${selector.label} within ${radius} light-years.`,
        Number(state.epoch)
    )
}

function selectionJson(selected: SelectedDeposit) {
    const {hit, selector, epoch} = selected
    return {
        item_id: hit.itemId,
        item_name: hit.itemName,
        x: hit.coord.x,
        y: hit.coord.y,
        stratum_index: hit.stratumIndex,
        distance: hit.distance,
        distance_unit: 'light-years',
        epoch,
        stats: Object.fromEntries(
            getCarriedItemStatSlots(hit.itemId).map((slot) => [
                slot.abbreviation,
                [hit.stats.stat1, hit.stats.stat2, hit.stats.stat3][slot.index],
            ])
        ),
        ranked_stat: selector.stat
            ? {
                  name: selector.stat.abbreviation,
                  value: [hit.stats.stat1, hit.stats.stat2, hit.stats.stat3][selector.stat.index],
              }
            : null,
    }
}

function nearestSystemHint(seed: Awaited<ReturnType<typeof getGameSeed>>, dest: Coord): string {
    for (const radius of [10, 25, 50]) {
        const hits = findNearbyPlanets(seed, {x: dest.x, y: dest.y}, radius * PRECISION)
        if (hits.length > 0) {
            const sorted = hits
                .map((d) => ({
                    x: Number(d.destination.x),
                    y: Number(d.destination.y),
                    dist: Number(d.distance) / PRECISION,
                }))
                .sort((a, b) => a.dist - b.dist)
            const n = sorted[0]
            return `nearest system is (${n.x},${n.y}), ${formatDistance(n.dist)} away`
        }
    }
    return `no system found within ${formatDistance(50)}`
}

function planOrExit(
    seed: Awaited<ReturnType<typeof getGameSeed>>,
    from: Coord,
    to: Coord,
    perLegReach: number,
    options: RouteOptions
): RoutePlan {
    const plan = planRoute({
        origin: from,
        dest: to,
        perLegReach,
        graph: sdkSystemGraph(seed, scan),
        corridorSlack: options.corridor ? Number(options.corridor) : undefined,
        maxLegs: options.maxLegs ? Number(options.maxLegs) : undefined,
    })
    if (plan.ok) return plan
    if (plan.reason === 'empty-destination') {
        console.error(`No system at (${to.x},${to.y}); ${nearestSystemHint(seed, to)}.`)
    } else if (plan.reason === 'no-path') {
        const f = plan.furthest
        console.error(
            `No feasible route within the search band. Furthest reachable toward (${to.x},${to.y}): ${f ? `(${f.x},${f.y})` : 'origin'}. Try --corridor <wider> or a closer destination.`
        )
    } else {
        console.error('Route would exceed --max-legs. Raise the cap or pick a closer destination.')
    }
    process.exit(1)
}

async function estimateLegs(
    entityId: bigint,
    base: EntitySnapshot,
    from: Coord,
    waypoints: Coord[],
    startEnergy: bigint,
    firstIndex: number
): Promise<{legs: LegEstimate[]; endEnergy: bigint}> {
    const capacity = base.generator?.capacity ?? 0n
    let runningEnergy = startEnergy
    const legs: LegEstimate[] = []
    for (let i = 0; i < waypoints.length; i++) {
        const legFrom = i === 0 ? from : waypoints[i - 1]
        const to = waypoints[i]
        const hypo = buildHypotheticalSnapshot(base, legFrom, runningEnergy)
        const est = await routeServices.travel({
            entityId,
            target: {x: to.x, y: to.y},
            recharge: true,
            snapshot: hypo,
        })
        legs.push({
            index: firstIndex + i,
            from: legFrom,
            to,
            distance:
                est.travel?.distance !== undefined
                    ? est.travel.distance / PRECISION
                    : Math.hypot(to.x - legFrom.x, to.y - legFrom.y),
            energyUsed: est.travel?.energyCost ?? est.energy_cost,
            energyCap: Number(capacity),
            travelSeconds: est.travel?.flightDuration_s ?? est.duration_s,
            rechargeSeconds: est.travel?.rechargeDuration_s ?? 0,
        })
        runningEnergy =
            est.travel?.endEnergy !== undefined
                ? BigInt(Math.max(0, Math.round(est.travel.endEnergy)))
                : capacity
    }
    return {legs, endEnergy: runningEnergy}
}

export function register(program: Command): void {
    program
        .command('route')
        .description('Plan an energy-feasible multi-leg travel route for one or more entities')
        .addHelpText(
            'before',
            '\nExamples:\n  route -52 -37 ship:14\n  route -52 -37 ship:14 container:2 --queue\n  route -1 -4 ship:108 --gather 1159:600 --return --queue\n'
        )
        .addHelpText(
            'after',
            '\nWith --gather, the outbound legs, the gather and any --return legs go out in one transaction: if the chain refuses the gather, nothing is queued. An epoch rollover between submission and acceptance can change the selected deposit.'
        )
        .argument(
            '[args...]',
            'destination x y and entity refs, or entity ref for a resource selector'
        )
        .option('--corridor <ly>', 'widen the search band, in light-years, when no path is found')
        .option('--max-legs <n>', 'refuse plans longer than this (default 12)')
        .option(
            '--gather <stratum-or-selector:quantity>',
            'gather into the ship at the destination (one ship only)',
            parseRouteGather
        )
        .option('--within <ly>', 'search radius in light-years (default 30)', (v) => {
            const n = Number(v)
            if (!Number.isFinite(n) || n < 0)
                throw new InvalidArgumentError('within must be a non-negative number')
            return n
        })
        .option('--return', 'fly back to the starting point after the gather (one ship only)')
        .option('--queue', 'submit the whole plan on-chain')
        .option('--json', 'emit the plan as JSON')
        .action(async (args: string[], options: RouteOptions) => {
            const initialArgs = [...args]
            const budget: ConfirmationBudget = {used: 0, limit: 3}
            const execute = async (args: string[], attempt: number): Promise<void> => {
                const selectorGather =
                    options.gather && 'selector' in options.gather ? options.gather : undefined
                let explicitDest: Coord | undefined
                if (args.length >= 2 && /^-?\d+$/.test(args[0]) && /^-?\d+$/.test(args[1])) {
                    explicitDest = {x: Number(parseInt64(args[0])), y: Number(parseInt64(args[1]))}
                    args = args.slice(2)
                }
                if (!selectorGather && !explicitDest)
                    throw new ValidationError('Destination x and y are required for this route.')
                if (!args.length)
                    throw new ValidationError('Provide an entity reference such as ship:1.')
                const entities = parseEntityRefList(args.join(','))
                const lead = entities[0]
                if (selectorGather && (entities.length !== 1 || lead.entityType !== 'ship'))
                    throw new ValidationError('A resource selector requires one ship.')
                const isGroup = entities.length > 1
                const isTrip = Boolean(options.gather || options.return)
                const entityLabels = entities.map((e) => `${e.entityType}:${e.entityId}`)

                if (isTrip && isGroup) {
                    console.error('--gather and --return take one ship; drop the other entities.')
                    process.exit(1)
                }

                const [seed, snapshots] = await Promise.all([
                    routeServices.gameSeed(),
                    Promise.all(entities.map((e) => routeServices.snapshot(e.entityId))),
                ])
                const leadSnapshot = snapshots[0]
                const afterQueue = projectRemainingSnapshotAt(leadSnapshot, new Date())
                const origin: Coord = {
                    x: Number(afterQueue.location.x.toString()),
                    y: Number(afterQueue.location.y.toString()),
                }

                let perLegReach: number
                try {
                    perLegReach = isGroup
                        ? computeGroupPerLegReach(snapshots)
                        : computePerLegReach(leadSnapshot)
                } catch (e) {
                    console.error((e as Error).message)
                    process.exit(1)
                }
                if (perLegReach <= 0) {
                    console.error(
                        isGroup
                            ? 'no entity in the group can travel (per-leg reach is zero)'
                            : 'this entity cannot travel (per-leg reach is zero)'
                    )
                    process.exit(1)
                }

                let selected: SelectedDeposit | undefined
                let gather: GatherSpec | undefined =
                    options.gather && 'stratum' in options.gather ? options.gather : undefined
                if (selectorGather) {
                    const depth = reachDepth(leadSnapshot.gatherer_lanes ?? [])
                    try {
                        selected = await selectDeposit(
                            selectorGather.selector,
                            selectorGather.quantity,
                            origin,
                            depth,
                            perLegReach,
                            seed,
                            options.within ?? (explicitDest ? Infinity : 30),
                            options,
                            budget,
                            explicitDest
                        )
                    } catch (err) {
                        if (
                            !(err instanceof CandidateMismatchError) &&
                            !(err instanceof NoDepositError)
                        )
                            throw err
                        const state = await findServices.state()
                        if (!state) throw new Error('Server state row not found on chain')
                        const changed =
                            err instanceof CandidateMismatchError ||
                            Number(state.epoch) !== err.epoch
                        if (!changed) throw err
                        if (attempt > 0)
                            throw new ValidationError(
                                'Epoch changed again while selecting a deposit. Try the route again.'
                            )
                        return execute([...initialArgs], attempt + 1)
                    }
                    gather = {stratum: selected.hit.stratumIndex, quantity: selectorGather.quantity}
                }
                const dest = selected?.hit.coord ?? explicitDest
                if (!dest)
                    throw new ValidationError('Destination x and y are required for this route.')
                const atOrigin = origin.x === dest.x && origin.y === dest.y
                const plan: RoutePlan =
                    isTrip && atOrigin
                        ? {ok: true, waypoints: [], legs: 0, totalDistance: 0}
                        : planOrExit(seed, origin, dest, perLegReach, options)

                if (isGroup) {
                    const firstTarget = plan.waypoints[0]
                    const groupCheck = await estimateGroupTravel({
                        entities: entities.map((e) => ({entityId: e.entityId})),
                        target: {x: firstTarget.x, y: firstTarget.y},
                        recharge: true,
                    })
                    if (!groupCheck.feasibility.ok) {
                        console.error('Group cannot make the first leg:')
                        console.error(renderIssues(groupCheck.feasibility.issues))
                        console.error(
                            'Adjust the group (fewer participants, more thrust, or more energy) and try again.'
                        )
                        process.exit(1)
                    }
                }

                const capacity = leadSnapshot.generator?.capacity ?? 0n
                const outbound = await estimateLegs(
                    lead.entityId,
                    leadSnapshot,
                    origin,
                    plan.waypoints,
                    BigInt(afterQueue.energy?.toString() ?? capacity.toString()),
                    1
                )
                const legs = outbound.legs
                let runningEnergy = outbound.endEnergy
                let cargoMassAfter = leadSnapshot.cargomass
                const stops: TripStops = {}

                if (gather) {
                    if (selected) {
                        const state = await findServices.state()
                        if (!state) throw new Error('Server state row not found on chain')
                        if (Number(state.epoch) !== selected.epoch) {
                            if (attempt > 0)
                                throw new ValidationError(
                                    'Epoch changed again while selecting a deposit. Try the route again.'
                                )
                            return execute([...initialArgs], attempt + 1)
                        }
                    }
                    const {stratum, quantity} = gather
                    const ship = {entityType: lead.entityType, entityId: lead.entityId}
                    try {
                        await routeServices.preflight(
                            {source: ship, destination: ship, stratum, quantity, recharge: true},
                            {x: BigInt(dest.x), y: BigInt(dest.y)}
                        )
                    } catch (err) {
                        if (
                            selected &&
                            err instanceof ValidationError &&
                            /Stratum .* (?:not present|has no resource)/.test(err.message)
                        ) {
                            const state = await findServices.state()
                            if (!state) throw new Error('Server state row not found on chain')
                            if (Number(state.epoch) !== selected.epoch) {
                                if (attempt > 0)
                                    throw new ValidationError(
                                        'Epoch changed again while selecting a deposit. Try the route again.'
                                    )
                                return execute([...initialArgs], attempt + 1)
                            }
                        }
                        process.exit(printError(err))
                    }
                    const est = await routeServices.gather({
                        entityId: lead.entityId,
                        stratum,
                        quantity,
                        snapshot: buildHypotheticalSnapshot(leadSnapshot, dest, runningEnergy),
                        recharge: true,
                    })
                    if (!est.feasibility.ok) {
                        console.error(`Gather at (${dest.x},${dest.y}) would fail:`)
                        console.error(renderIssues(est.feasibility.issues))
                        process.exit(1)
                    }
                    if (est.gather)
                        runningEnergy = BigInt(Math.max(0, Math.round(est.gather.endEnergy)))
                    for (const [itemId, qty] of Object.entries(est.cargo_delta)) {
                        cargoMassAfter += BigInt(getItem(Number(itemId)).mass * qty)
                    }
                    stops.gather = {stratum, quantity, at: dest, seconds: est.duration_s}
                }

                let returnPlan: RoutePlan | undefined
                if (options.return && !atOrigin) {
                    returnPlan = planOrExit(seed, dest, origin, perLegReach, options)
                    const laden = {...leadSnapshot, cargomass: cargoMassAfter}
                    const inbound = await estimateLegs(
                        lead.entityId,
                        laden,
                        dest,
                        returnPlan.waypoints,
                        runningEnergy,
                        legs.length + 1
                    )
                    stops.returnFrom = legs.length + 1
                    legs.push(...inbound.legs)
                }

                const commands = isTrip
                    ? []
                    : plan.waypoints.map((w) =>
                          isGroup
                              ? `shiploadcli grouptravel ${entityLabels.join(',')} ${w.x} ${w.y} --recharge`
                              : `shiploadcli ship ${lead.entityId} travel ${w.x} ${w.y} --recharge`
                      )

                const meta: RouteMeta = {
                    label: entityLabels.join(' + '),
                    origin,
                    dest,
                    legs: legs.length,
                    totalDistance: plan.totalDistance + (returnPlan?.totalDistance ?? 0),
                    group: isGroup,
                    approxPricing: isGroup,
                }

                if (options.json && !(selected && options.queue)) {
                    console.log(
                        JSON.stringify(
                            {
                                ...routePlanToJson(meta, legs, stops),
                                ...(selected ? {selection: selectionJson(selected)} : {}),
                            },
                            null,
                            2
                        )
                    )
                    return
                }

                if (selected && options.queue) {
                    const sl = await routeServices.shipload()
                    const actions = buildTripActions(sl.actions, {
                        ship: {entityType: lead.entityType, entityId: lead.entityId},
                        outbound: plan.waypoints,
                        gather,
                        inbound: returnPlan?.waypoints,
                    })
                    const state = await findServices.state()
                    if (!state) throw new Error('Server state row not found on chain')
                    if (Number(state.epoch) !== selected.epoch) {
                        if (attempt > 0)
                            throw new ValidationError(
                                'Epoch changed again while selecting a deposit. Try the route again.'
                            )
                        return execute([...initialArgs], attempt + 1)
                    }
                    const detail = selectionJson(selected)
                    if (options.json) {
                        console.log(
                            JSON.stringify(
                                {...routePlanToJson(meta, legs, stops), selection: detail},
                                null,
                                2
                            )
                        )
                    } else {
                        console.log(
                            `Selected ${detail.item_name}${
                                detail.ranked_stat
                                    ? `, ${detail.ranked_stat.name} ${detail.ranked_stat.value}`
                                    : `, ${Object.entries(detail.stats)
                                          .map(([name, value]) => `${name} ${value}`)
                                          .join(' / ')}`
                            }, at (${detail.x}, ${detail.y}), stratum ${detail.stratum_index}, ${detail.distance.toFixed(2)} light-years, epoch ${detail.epoch}.`
                        )
                        console.log(renderRoutePlan(meta, legs, commands, stops))
                    }
                    await routeServices.send(
                        {actions},
                        {
                            description: `Trip ${meta.label} → (${dest.x},${dest.y}), ${actions.length} actions`,
                        }
                    )
                    return
                }

                if (selected) {
                    const detail = selectionJson(selected)
                    console.log(
                        `Selected ${detail.item_name}${
                            detail.ranked_stat
                                ? `, ${detail.ranked_stat.name} ${detail.ranked_stat.value}`
                                : `, ${Object.entries(detail.stats)
                                      .map(([name, value]) => `${name} ${value}`)
                                      .join(' / ')}`
                        }, at (${detail.x}, ${detail.y}), stratum ${detail.stratum_index}, ${detail.distance.toFixed(2)} light-years, epoch ${detail.epoch}.`
                    )
                }
                console.log(renderRoutePlan(meta, legs, commands, stops))
                if (options.queue) {
                    const sl = await routeServices.shipload()
                    if (isTrip) {
                        const actions = buildTripActions(sl.actions, {
                            ship: {entityType: lead.entityType, entityId: lead.entityId},
                            outbound: plan.waypoints,
                            gather,
                            inbound: returnPlan?.waypoints,
                        })
                        await routeServices.send(
                            {actions},
                            {
                                description: `Trip ${meta.label} → (${dest.x},${dest.y}), ${actions.length} actions`,
                            }
                        )
                        return
                    }
                    const refs = entities.map((e) => ({
                        entityType: Name.from(e.entityType),
                        entityId: e.entityId,
                    }))
                    const waypoints = plan.waypoints.map((w) => ({x: w.x, y: w.y}))
                    const action = sl.actions.travelplan(refs, waypoints, true)
                    await routeServices.send(
                        {actions: [action]},
                        {
                            description: `Route ${meta.label} → (${dest.x},${dest.y}), ${plan.legs} legs`,
                        }
                    )
                }
            }
            await execute(initialArgs, 0)
        })
}
