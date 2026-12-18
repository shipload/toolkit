import type {ServerTypes} from '@shipload/sdk'
import type {Action} from '@wharfkit/antelope'
import {extractChainError} from './errors'
import {resolveTaskReceipts} from './task-receipts'

export interface ClaimJobSelection {
    id: bigint
    owner: string
    completesAt: Date
    workshopId: bigint
    coords: {x: bigint; y: bigint}
}

export interface ClaimJob extends ClaimJobSelection {
    shipId: bigint
    deposited: boolean
    recipeId: number
    quantity: number
}

export interface ClaimJobLoader {
    snapshot: (id: bigint) => Promise<{coordinates: {x: bigint; y: bigint}}>
    workshops: (coords: {x: bigint; y: bigint}) => Promise<bigint[]>
    jobs: (id: bigint) => Promise<ServerTypes.craftjob_row[]>
}

export interface ClaimRunDeps {
    build: (job: ClaimJob) => Promise<Action>
    deposit: (job: ClaimJob, action: Action) => Promise<{actions: Action[]; resolved: string[]}>
    send: (actions: Action[]) => Promise<{txid: string; returns: unknown[]}>
    holderRemaining: (id: bigint) => Promise<number>
}

export const CLAIM_TRANSACTION_SIZE = 10

type Rejection = 'contract' | 'resource' | 'other'

export function classifyClaimError(error: unknown): Rejection {
    const message = error instanceof Error ? error.message : extractChainError(error)
    if (
        /(?:\b(?:3080002|3080004|3080005|3080006)\b|(?:tx_|block_)?(?:cpu|net)_usage_exceeded|(?:cpu|net) (?:usage |time |limit )?(?:limit |has been )?exceeded|(?:cpu|net) limit|deadline exceeded|transaction too large)/i.test(
            message
        )
    )
        return 'resource'
    if (
        /(?:assertion failure with message:|eosio_assert(?:_message)?(?:_exception)?|assertion failed:)/i.test(
            message
        )
    )
        return 'contract'
    return 'other'
}

function refusalReason(error: unknown): string {
    return extractChainError(error).replace(
        /^(?:Error:\s*)*(?:assertion failure with message:\s*|eosio_assert(?:_message)?(?:_exception)?(?::| assertion failure:?)\s*|assertion failed:\s*)/i,
        ''
    )
}

export interface ClaimRunResult {
    claimed: bigint[]
    skipped: {id: bigint; reason: string}[]
    remaining: bigint[]
    unconfirmed: bigint[]
    gone: bigint[]
    alreadyRemoved: bigint[]
    transactions: {
        jobs: {
            id: bigint
            recipeId: number
            quantity: number
            holders: {id: bigint; type: string; queueSeconds?: number}[]
        }[]
    }[]
    error?: string
}

export async function runClaimcraftJobs(
    jobs: ClaimJob[], shipId: bigint, player: string, loader: ClaimJobLoader, deps: ClaimRunDeps
): Promise<{result: ClaimRunResult; lastTxid: string}> {
    const byId = new Map(jobs.map((job) => [job.id, job]))
    const pending = new Set(jobs.map((job) => job.id))
    const workshopIds = [...new Set(jobs.map((job) => job.workshopId))]
    const result: ClaimRunResult = {
        claimed: [],
        skipped: [],
        remaining: [],
        unconfirmed: [],
        gone: [],
        alreadyRemoved: [],
        transactions: [],
    }
    const queue: bigint[][] = []
    for (let i = 0; i < jobs.length; i += CLAIM_TRANSACTION_SIZE)
        queue.push(jobs.slice(i, i + CLAIM_TRANSACTION_SIZE).map((job) => job.id))
    const refresh = async () => {
        const snap = await loader.snapshot(shipId)
        const rows = (await Promise.all(workshopIds.map((id) => loader.jobs(id)))).flat()
        if (
            jobs.some(
                (job) => job.coords.x !== snap.coordinates.x || job.coords.y !== snap.coordinates.y
            )
        )
            throw new Error(`ship ${shipId} has left the Workshop`)
        const current = new Map(rows.map((row) => [BigInt(String(row.id)), row]))
        for (const id of pending) {
            const row = current.get(id)
            const job = byId.get(id)
            if (!row) {
                pending.delete(id)
                result.gone.push(id)
                continue
            }
            if (job) {
                if (
                    String(row.owner) !== player ||
                    row.completes_at.toDate().getTime() !== job.completesAt.getTime() ||
                    Number(row.recipe_id) !== job.recipeId ||
                    BigInt(String(row.ship_id)) !== job.shipId ||
                    Number(row.quantity) !== job.quantity ||
                    BigInt(String(row.coords.x)) !== snap.coordinates.x ||
                    BigInt(String(row.coords.y)) !== snap.coordinates.y
                ) {
                    pending.delete(id)
                    result.gone.push(id)
                    continue
                }
                job.deposited = Boolean(row.deposited)
            }
        }
        return snap
    }
    let lastTxid = ''
    while (queue.length) {
        try {
            await refresh()
        } catch (error) {
            result.error = extractChainError(error)
            break
        }
        const ids = (queue.shift() ?? []).filter((id) => pending.has(id))
        const claims: Action[] = []
        const resolves = new Map<string, Action[]>()
        const sendIds: bigint[] = []
        try {
            for (const id of ids) {
                const job = byId.get(id) as ClaimJob
                const action = await deps.build(job)
                if (!job.deposited) {
                    const bundle = await deps.deposit(job, action)
                    if (!bundle.resolved.length) {
                        result.skipped.push({
                            id,
                            reason: `craft job ${id}'s materials have not reached Workshop ${job.workshopId} yet; ship ${job.shipId} booked the drop-off.`,
                        })
                        pending.delete(id)
                        continue
                    }
                    const grouped = new Map<string, Action[]>()
                    for (const resolve of bundle.actions.slice(0, -1)) {
                        const key = `${resolve.account}:${resolve.name}:${resolve.data}`
                        grouped.set(key, [...(grouped.get(key) ?? []), resolve])
                    }
                    for (const [key, actions] of grouped)
                        if (actions.length > (resolves.get(key)?.length ?? 0))
                            resolves.set(key, actions)
                }
                sendIds.push(id)
                claims.push(action)
            }
        } catch (error) {
            result.error = extractChainError(error)
            break
        }
        if (!sendIds.length) continue
        let receipt: Awaited<ReturnType<ClaimRunDeps['send']>>
        try {
            receipt = await deps.send([
                ...Array.from(resolves.values()).flat(),
                ...claims,
            ])
        } catch (error) {
            const kind = classifyClaimError(error)
            if (kind !== 'other') {
                try {
                    await refresh()
                } catch (refreshError) {
                    result.error = extractChainError(refreshError)
                    break
                }
            }
            if (sendIds.length > 1 && kind !== 'other') {
                const mid = Math.floor(sendIds.length / 2)
                queue.unshift(sendIds.slice(0, mid), sendIds.slice(mid))
                continue
            }
            if (kind === 'contract') {
                if (refusalReason(error) === 'craft job not found') {
                    pending.delete(sendIds[0])
                    result.gone = result.gone.filter((id) => id !== sendIds[0])
                    result.alreadyRemoved.push(sendIds[0])
                } else if (pending.has(sendIds[0])) {
                    result.skipped.push({id: sendIds[0], reason: refusalReason(error)})
                    pending.delete(sendIds[0])
                }
                continue
            }
            if (kind === 'other')
                for (const id of sendIds) {
                    pending.delete(id)
                    result.unconfirmed.push(id)
                }
            result.error = extractChainError(error)
            break
        }
        lastTxid = receipt.txid
        for (const id of sendIds) {
            pending.delete(id)
            result.claimed.push(id)
        }
        const transaction: ClaimRunResult['transactions'][number] = {
            jobs: sendIds.map((id) => {
                const job = byId.get(id) as ClaimJob
                return {
                    id,
                    recipeId: job.recipeId,
                    quantity: job.quantity,
                    holders: [],
                }
            }),
        }
        if (receipt.returns.length === sendIds.length) {
            const holders = await resolveTaskReceipts(receipt.returns, deps.holderRemaining)
            for (let i = 0; i < holders.length; i++) transaction.jobs[i].holders = holders[i]
        }
        result.transactions.push(transaction)
        try {
            await refresh()
        } catch (error) {
            result.error = extractChainError(error)
            break
        }
    }
    result.remaining = [...pending]
    return {result, lastTxid}
}
