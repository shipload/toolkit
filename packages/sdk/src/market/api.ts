import {auctionToListing, saleToListing, type WireAuction, type WireSale} from './normalize'
import type {Listing, ListingKind} from './types'

export type ListingSort = 'newest' | 'ending' | 'price-low' | 'price-high' | 'settled'

export type ListingStateFilter = 'open' | 'history' | 'sold'

export interface ListingQuery {
    kind: ListingKind
    sellers?: readonly string[]
    excludeSellers?: readonly string[]
    bidder?: string
    buyer?: string
    assetId?: string
    templateIds?: readonly number[]
    sort?: ListingSort
    states?: ListingStateFilter
    page?: number
    limit?: number
}

export type MarketFetch = (url: string) => Promise<Response>

export interface MarketApiOptions {
    apiUrl: string
    collection: string
    minAssetId?: () => Promise<bigint>
    fetch?: MarketFetch
}

const DEFAULT_API_URLS: Record<string, string> = {
    '73e4385a2708e6d7048834fbc1079f2fabb17b3c125b146af438971e90716c4d':
        'https://jungle4.api.atomicassets.io',
    aca376f206b8fc25a6ed44dbdc66547c36c6c33e3a119ffbeaef943642f0e906:
        'https://eos.api.atomicassets.io',
    '1064487b3cd1a897ce03ae5b6a865651747e2e152090f99c1d19d44e01aea5a4':
        'https://wax.api.atomicassets.io',
}

export function marketApiUrlFor(chainId: string, configured?: string | null): string | null {
    const override = configured?.trim()
    if (override) return override.replace(/\/+$/, '')
    return DEFAULT_API_URLS[chainId] ?? null
}

const STATES: Record<ListingStateFilter, number[]> = {
    open: [0, 1],
    history: [2, 3],
    sold: [3],
}

function orderFor(kind: ListingKind, sort: ListingSort): {sort: string; order: string} {
    switch (sort) {
        case 'ending':
            return kind === 'auction'
                ? {sort: 'ending', order: 'asc'}
                : {sort: 'created', order: 'desc'}
        case 'price-low':
            return {sort: 'price', order: 'asc'}
        case 'price-high':
            return {sort: 'price', order: 'desc'}
        case 'settled':
            return {sort: 'updated', order: 'desc'}
        default:
            return {sort: 'created', order: 'desc'}
    }
}

export function dropAbandoned(listings: Listing[], minAssetId: bigint): Listing[] {
    if (minAssetId === 0n) return listings
    return listings.filter((listing) =>
        listing.items.every((item) => BigInt(item.assetId) >= minAssetId)
    )
}

export function listingsUrl(apiUrl: string, collection: string, query: ListingQuery): string {
    const params = new URLSearchParams()
    const list = (key: string, values: readonly (string | number)[] | undefined) => {
        if (values && values.length > 0) params.set(key, values.join(','))
    }
    params.set('collection_name', collection)
    list('state', STATES[query.states ?? 'open'])
    list('seller', query.sellers)
    list('seller_blacklist', query.excludeSellers)
    list('template_id', query.templateIds)
    if (query.buyer) params.set('buyer', query.buyer)
    if (query.assetId) params.set('asset_id', query.assetId)
    if (query.kind === 'auction' && query.bidder) params.set('bidder', query.bidder)
    const order = orderFor(query.kind, query.sort ?? 'newest')
    params.set('sort', query.kind === 'sale' && order.sort === 'ending' ? 'created' : order.sort)
    params.set('order', order.order)
    params.set('page', String(query.page ?? 1))
    params.set('limit', String(query.limit ?? 40))
    const path = query.kind === 'sale' ? 'atomicmarket/v2/sales' : 'atomicmarket/v1/auctions'
    return `${apiUrl}/${path}?${params.toString()}`
}

export class MarketApiError extends Error {}

export class MarketApi {
    readonly #apiUrl: string
    readonly #collection: string
    readonly #minAssetId: () => Promise<bigint>
    readonly #fetch: MarketFetch

    constructor(options: MarketApiOptions) {
        this.#apiUrl = options.apiUrl.replace(/\/+$/, '')
        this.#collection = options.collection
        this.#minAssetId = options.minAssetId ?? (async () => 0n)
        this.#fetch = options.fetch ?? ((url) => fetch(url))
    }

    async #get<T>(url: string): Promise<T | null> {
        const response = await this.#fetch(url)
        if (response.status === 404) return null
        if (!response.ok) {
            throw new MarketApiError(`Market API ${response.status} for ${url}`)
        }
        const body = (await response.json()) as {success?: boolean; data?: T; message?: string}
        if (body.success === false) {
            throw new MarketApiError(body.message ?? `Market API refused ${url}`)
        }
        return body.data ?? null
    }

    async listings(query: ListingQuery): Promise<Listing[]> {
        const url = listingsUrl(this.#apiUrl, this.#collection, query)
        const rows = (await this.#get<unknown[]>(url)) ?? []
        const listings =
            query.kind === 'sale'
                ? (rows as WireSale[]).map(saleToListing)
                : (rows as WireAuction[]).map(auctionToListing)
        return dropAbandoned(listings, await this.#minAssetId())
    }

    async listing(kind: ListingKind, id: string): Promise<Listing | null> {
        const path = kind === 'sale' ? 'sales' : 'auctions'
        const row = await this.#get<unknown>(
            `${this.#apiUrl}/atomicmarket/v1/${path}/${encodeURIComponent(id)}`
        )
        if (!row) return null
        return kind === 'sale'
            ? saleToListing(row as WireSale)
            : auctionToListing(row as WireAuction)
    }
}
