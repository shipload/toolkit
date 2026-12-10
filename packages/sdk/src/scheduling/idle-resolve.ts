import type {Action, UInt64} from '@wharfkit/antelope'
import type {ServerContract} from '../contracts'
import {civicSettleRounds} from '../influence/civic-shuttle'
import {isCivicEntity} from '../influence/civic'
import type {ActionsManager} from '../managers/actions'
import {TaskType} from '../types'
import {hasResolvable, orderedTasks, type ScheduleData} from './schedule'

type EntityInfo = ServerContract.Types.entity_info

export type CounterpartLookup = (entityId: UInt64) => EntityInfo | undefined

export type IdleResolveTarget = ScheduleData & {id: UInt64}

// A hold's driving task lives on its counterpart, so a hold resolves the counterpart, never the blocker.
export function composeIdleResolve(
    blocker: IdleResolveTarget,
    action: Action,
    actions: ActionsManager,
    now: Date,
    lookupCounterpart?: CounterpartLookup
): Action[] {
    const resolves: Action[] = []
    const seen = new Set<string>()

    const add = (id: UInt64, rounds = 1) => {
        const key = id.toString()
        if (seen.has(key)) return
        seen.add(key)
        for (let i = 0; i < rounds; i++) resolves.push(actions.resolve(id))
    }

    if (hasResolvable(blocker, now)) {
        add(blocker.id)
    }

    // Without a lookup we cannot confirm the counterpart has a completed task, so skip it.
    if (lookupCounterpart) {
        for (const hold of blocker.holds ?? []) {
            const counterpartId = hold.counterpart.entity_id
            const counterpart = lookupCounterpart(counterpartId)
            if (!counterpart || !hasResolvable(counterpart, now)) continue
            const rounds = civicSettleRounds(counterpart, now, [blocker.id])
            // only a civic entity's resolve stops at CIVIC_SETTLE_LIMIT; it belongs to the account every action names
            const civic =
                rounds > 1 && isCivicEntity(counterpart, actions.resolve(counterpartId).account)
            add(counterpartId, civic ? rounds : 1)
        }
    }

    return [...resolves, action]
}

type CargoItem = ServerContract.Types.cargo_item

export interface LandedDeposit {
    resolveId: UInt64
    cargo: CargoItem[]
}

// A landed deposit credits the site only once the entity holding its task resolves: the sender, the site's bay, or a carrier.
export function landedDeposits(
    site: IdleResolveTarget,
    senders: IdleResolveTarget[],
    now: Date,
    carriers: IdleResolveTarget[] = []
): LandedDeposit[] {
    const siteId = String(site.id)
    const senderIds = new Set(senders.map((s) => String(s.id)))
    const out: LandedDeposit[] = []
    const seen = new Set<string>()
    for (const holder of [site, ...senders, ...carriers]) {
        const key = String(holder.id)
        if (seen.has(key)) continue
        seen.add(key)
        const ownLane = senderIds.has(key)
        for (const entry of orderedTasks(holder)) {
            const t = entry.task
            if (entry.completesAt.getTime() > now.getTime()) continue
            if (t.type.toNumber() !== TaskType.CIVIC_DEPOSIT) continue
            if (String(t.subject?.entity_id) !== siteId) continue
            const forSender =
                ownLane || t.couplings.some((c) => senderIds.has(String(c.counterpart.entity_id)))
            if (forSender) out.push({resolveId: holder.id, cargo: t.cargo})
        }
    }
    return out
}

export function composeDepositResolve(
    site: EntityInfo,
    senders: IdleResolveTarget[],
    action: Action,
    actions: ActionsManager,
    now: Date,
    carriers: EntityInfo[] = []
): Action[] {
    const hosts = new Map([site, ...carriers].map((h) => [String(h.id), h]))
    const senderIds = senders.map((s) => s.id)
    const resolves: Action[] = []
    const seen = new Set<string>()
    for (const deposit of landedDeposits(site, senders, now, carriers)) {
        const key = String(deposit.resolveId)
        if (seen.has(key)) continue
        seen.add(key)
        const host = hosts.get(key)
        const civic = host !== undefined && isCivicEntity(host, actions.resolve(host.id).account)
        const rounds = civic ? civicSettleRounds(host, now, senderIds) : 1
        for (let i = 0; i < rounds; i++) resolves.push(actions.resolve(deposit.resolveId))
    }
    return [...resolves, action]
}
