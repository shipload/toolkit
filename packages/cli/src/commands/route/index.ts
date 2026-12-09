import {findNearbyPlanets, formatDistance, getItem, PRECISION} from '@shipload/sdk'
import {Name} from '@wharfkit/antelope'
import type {Command} from 'commander'
import {parseEntityRefList, parseInt64} from '../../lib/args'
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

interface RouteOptions {
    corridor?: string
    maxLegs?: string
    queue?: boolean
    json?: boolean
    gather?: GatherSpec
    return?: boolean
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
        const est = await estimateTravel({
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
            '\nWith --gather, the outbound legs, the gather and any --return legs go out in one transaction: if the chain refuses the gather, nothing is queued.'
        )
        .argument('<x>', 'destination x', parseInt64)
        .argument('<y>', 'destination y', parseInt64)
        .argument('<entities...>', 'entity refs (type:id); the first is the lead')
        .option('--corridor <ly>', 'widen the search band, in light-years, when no path is found')
        .option('--max-legs <n>', 'refuse plans longer than this (default 12)')
        .option(
            '--gather <stratum:quantity>',
            'gather into the ship at the destination (one ship only)',
            parseGatherSpec
        )
        .option('--return', 'fly back to the starting point after the gather (one ship only)')
        .option('--queue', 'submit the whole plan on-chain')
        .option('--json', 'emit the plan as JSON')
        .action(async (x: bigint, y: bigint, entityArgs: string[], options: RouteOptions) => {
            const entities = parseEntityRefList(entityArgs.join(','))
            const lead = entities[0]
            const isGroup = entities.length > 1
            const isTrip = Boolean(options.gather || options.return)
            const entityLabels = entities.map((e) => `${e.entityType}:${e.entityId}`)
            const dest: Coord = {x: Number(x), y: Number(y)}

            if (isTrip && isGroup) {
                console.error('--gather and --return take one ship; drop the other entities.')
                process.exit(1)
            }

            const [seed, snapshots] = await Promise.all([
                getGameSeed(),
                Promise.all(entities.map((e) => getEntitySnapshot(e.entityId))),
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

            if (options.gather) {
                const {stratum, quantity} = options.gather
                const ship = {entityType: lead.entityType, entityId: lead.entityId}
                try {
                    await preflightGather(
                        {source: ship, destination: ship, stratum, quantity, recharge: true},
                        {x: BigInt(dest.x), y: BigInt(dest.y)}
                    )
                } catch (err) {
                    process.exit(printError(err))
                }
                const est = await estimateGather({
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

            if (options.json) {
                console.log(JSON.stringify(routePlanToJson(meta, legs, stops), null, 2))
                return
            }

            console.log(renderRoutePlan(meta, legs, commands, stops))
            if (options.queue) {
                const sl = await getShipload()
                if (isTrip) {
                    const actions = buildTripActions(sl.actions, {
                        ship: {entityType: lead.entityType, entityId: lead.entityId},
                        outbound: plan.waypoints,
                        gather: options.gather,
                        inbound: returnPlan?.waypoints,
                    })
                    await transact(
                        {actions},
                        {
                            description: `Trip ${meta.label} → (${dest.x},${dest.y}) — ${actions.length} actions`,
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
                await transact(
                    {actions: [action]},
                    {description: `Route ${meta.label} → (${dest.x},${dest.y}) — ${plan.legs} legs`}
                )
            }
        })
}
