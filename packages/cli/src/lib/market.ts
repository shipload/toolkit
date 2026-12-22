import {Market} from '@shipload/sdk'
import {chain, collectionName, getShipload} from './client'
import {appFetch} from './fetch-trace'

export interface MarketContext {
    api: Pick<Market.MarketApi, 'listings' | 'listing'>
    templateIdFor(itemId: number): Promise<number | null>
}

export function marketContext(): MarketContext {
    const apiUrl = Market.marketApiUrlFor(String(chain.id))
    if (!apiUrl) throw new Error(`No market API is known for chain ${chain.id}.`)
    let minAssetId: Promise<bigint> | null = null
    const api = new Market.MarketApi({
        apiUrl,
        collection: collectionName,
        fetch: appFetch,
        minAssetId: () => {
            minAssetId ??= getShipload()
                .then((sl) => sl.nft.getWrapConfig())
                .then((config) => config?.minAssetId ?? 0n)
                .catch(() => 0n)
            return minAssetId
        },
    })
    return {
        api,
        async templateIdFor(itemId: number) {
            const sl = await getShipload()
            const config = await sl.nft.getNftConfigForItem(itemId)
            return config && config.templateId > 0 ? config.templateId : null
        },
    }
}
