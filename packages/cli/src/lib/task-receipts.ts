import {ServerTypes} from '@shipload/sdk'

export interface TaskHolder {
    id: bigint
    type: string
    count: number
}

export function decodeTaskHolders(data: unknown): TaskHolder[] {
    return ServerTypes.task_results.from(data as ServerTypes.task_results).entities.map((entity) => ({
        id: BigInt(String(entity.entity_id)),
        type: String(entity.entity_type),
        count: Number(entity.task_count),
    }))
}

export function memoizeTaskHolder<T>(fetch: (id: bigint) => Promise<T>): (id: bigint) => Promise<T> {
    const cache = new Map<bigint, Promise<T>>()
    return (id) => {
        let value = cache.get(id)
        if (!value) {
            value = fetch(id)
            cache.set(id, value)
        }
        return value
    }
}

export async function resolveTaskReceipts(
    returns: unknown[],
    holderRemaining: (id: bigint) => Promise<number>
): Promise<{id: bigint; type: string; queueSeconds?: number}[][]> {
    const getRemaining = memoizeTaskHolder(holderRemaining)
    return Promise.all(returns.map(async (data) => {
        try {
            return await Promise.all(decodeTaskHolders(data).map(async (holder) => {
                let queueSeconds: number | undefined
                try { queueSeconds = await getRemaining(holder.id) } catch {}
                return {id: holder.id, type: holder.type, queueSeconds}
            }))
        } catch { return [] }
    }))
}
