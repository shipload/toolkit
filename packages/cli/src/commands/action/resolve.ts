import {
    type ActionsManager,
    HoldKind,
    type BuildJob,
    schedule,
    type Shipload,
    TaskType,
} from '@shipload/sdk'
import type {Action} from '@wharfkit/antelope'
import {Command} from 'commander'
import {ALL_ENTITY_TYPES, type EntityTypeName, parseUint64} from '../../lib/args'
import {getShipload} from '../../lib/client'
import type {EntityContext, EntitySubcommand} from '../../lib/entity-scope'
import {formatDateTimeUTC} from '../../lib/format'
import {
    bundleDepositResolve,
    type LandedDepositContext,
    landedDepositContext,
} from '../../lib/resolve-prompt'
import {transact} from '../../lib/session'
import {safeItemName} from '../../lib/cargo-table'
import {completedCount, getEntitySnapshot, type EntitySnapshot} from '../../lib/snapshot'

export async function dockUpgradeDecision(
    snap: Pick<EntitySnapshot, 'id' | 'owner' | 'holds'>,
    now: Date,
    getJobs: (dock: bigint) => Promise<BuildJob[]>
): Promise<BuildJob | undefined> {
    for (const hold of snap.holds ?? []) {
        if (
            Number(hold.kind) !== HoldKind.UPGRADE ||
            String(hold.counterpart.entity_type) !== 'builddock' ||
            hold.until.toDate() > now
        )
            continue
        const jobs = await getJobs(BigInt(String(hold.counterpart.entity_id)))
        const job = jobs.find((j) => BigInt(j.targetId) === snap.id && j.owner === snap.owner)
        if (job && job.completesAt <= now) return job
    }
    return undefined
}

export interface DockDeliveryPlan {
    actions: Action[]
    resolved: string[]
    pending?: {carrier: string; landsAt: Date}
}

export function dockDeliveryPlan(
    delivery: LandedDepositContext,
    shipId: bigint,
    action: Action,
    actions: ActionsManager
): DockDeliveryPlan {
    const bundle = bundleDepositResolve(delivery, action, actions)
    if (bundle.resolved.length) return bundle
    const site = String(delivery.site.id)
    const ship = String(shipId)
    let pending: DockDeliveryPlan['pending']
    for (const holder of [...delivery.senders, ...delivery.carriers]) {
        const own = String(holder.id) === ship
        for (const entry of schedule.orderedTasks(holder)) {
            const t = entry.task
            if (entry.completesAt <= delivery.now) continue
            if (t.type.toNumber() !== TaskType.CIVIC_DEPOSIT) continue
            if (String(t.subject?.entity_id) !== site) continue
            if (!own && !t.couplings.some((c) => String(c.counterpart.entity_id) === ship)) continue
            if (!pending || entry.completesAt < pending.landsAt)
                pending = {
                    carrier: `${String(holder.type)} ${String(holder.id)}`,
                    landsAt: entry.completesAt,
                }
        }
    }
    return {...bundle, pending}
}

export interface ResolveOpts {
    entityType: EntityTypeName
    entityId: bigint
    count?: bigint
}

export async function buildAction(opts: ResolveOpts, shipload?: Shipload): Promise<Action> {
    const sl = shipload ?? (await getShipload())
    return sl.actions.resolve(opts.entityId, opts.count)
}

export async function runResolve(ctx: EntityContext, opts: {count?: bigint}): Promise<void> {
    const snap = await getEntitySnapshot(ctx.entityId)
    const completed = completedCount(snap)
    let upgrade: BuildJob | undefined
    if (completed === 0 && opts.count === undefined) {
        try {
            upgrade = await dockUpgradeDecision(snap, new Date(), async (dock) =>
                (await getShipload()).jobs.getBuildJobs(dock)
            )
        } catch {}
    }
    if (completed === 0 && !upgrade) {
        console.error(`No completed tasks to resolve for ${ctx.entityType}:${ctx.entityId}`)
        return
    }
    const action = await buildAction({
        entityType: ctx.entityType,
        entityId: ctx.entityId,
        count: opts.count,
    })
    let actions = [action]
    let resolving = ''
    if (upgrade && !upgrade.deposited) {
        const sl = await getShipload()
        const delivery = await landedDepositContext(BigInt(upgrade.building), [ctx.entityId])
        const plan = dockDeliveryPlan(delivery, ctx.entityId, action, sl.actions)
        if (!plan.resolved.length) {
            const where = plan.pending
                ? `the drop-off lands on ${plan.pending.carrier} at ${formatDateTimeUTC(plan.pending.landsAt)}`
                : 'no drop-off to the dock was found for this ship'
            console.error(
                `Construction Dock ${upgrade.building} job ${upgrade.id}: inputs not delivered yet; ${where}\nTry: shiploadcli ${ctx.entityType} ${ctx.entityId} show, then shiploadcli ${ctx.entityType} ${ctx.entityId} resolve once it lands`
            )
            return
        }
        actions = plan.actions
        resolving = ` (first resolving ${plan.resolved.join(', ')} so the upgrade's inputs land)`
    }
    await transact(
        {actions},
        {
            description: `Resolving ${ctx.entityType} ${ctx.entityId}${resolving}`,
            resolveUpgrade:
                upgrade && snap.item_id !== upgrade.targetItemId
                    ? {
                          entityId: ctx.entityId,
                          itemId: upgrade.targetItemId,
                          name: safeItemName(upgrade.targetItemId),
                      }
                    : undefined,
        }
    )
}

export const SUBCOMMAND: EntitySubcommand = {
    name: 'resolve',
    description: 'Resolve completed tasks for the entity',
    appliesTo: ALL_ENTITY_TYPES,
    build: (ctx) =>
        new Command('resolve')
            .description('Resolve completed tasks for the entity')
            .addHelpText(
                'before',
                "Requires completed tasks, or a Construction Dock upgrade past its done time. When the upgrade's inputs are not delivered yet, the drop-off's carrier is resolved first in the same transaction, once the drop-off has landed.\n"
            )
            .option(
                '--count <n>',
                'number of tasks to resolve (default: all completed; a Depot settles at most 16)',
                parseUint64
            )
            .action(async (opts: {count?: bigint}) => {
                await runResolve(ctx, opts)
            }),
}
