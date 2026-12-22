import type {
    Listing,
    ListingBid,
    ListingItem,
    ListingKind,
    ListingModule,
    ListingState,
    MarketToken,
    Price,
} from './types'

type Scalar = string | number | boolean | bigint | {toString(): string} | null | undefined

export interface WireToken {
    token_contract: Scalar
    token_symbol: Scalar
    token_precision: Scalar
    amount?: Scalar
}

export interface WireAsset {
    asset_id: Scalar
    name?: Scalar
    data?: Record<string, unknown> | null
    immutable_data?: Record<string, unknown> | null
    template?: {template_id: Scalar; immutable_data?: Record<string, unknown> | null} | null
    schema?: {schema_name: Scalar} | null
}

export interface WireBid {
    account: Scalar
    amount: Scalar
    created_at_time: Scalar
    txid: Scalar
}

interface WireListingBase {
    seller: Scalar
    buyer?: Scalar
    state: Scalar
    assets: readonly WireAsset[]
    price: WireToken
    created_at_time: Scalar
    updated_at_time?: Scalar
    collection?: {market_fee?: Scalar} | null
    current_collection_fee?: Scalar
    is_seller_contract?: Scalar
}

export interface WireSale extends WireListingBase {
    sale_id: Scalar
}

export interface WireAuction extends WireListingBase {
    auction_id: Scalar
    end_time: Scalar
    bids?: readonly WireBid[] | null
    claimed_by_seller?: Scalar
    claimed_by_buyer?: Scalar
}

const STATES: readonly ListingState[] = ['waiting', 'listed', 'cancelled', 'sold', 'invalid']

function text(value: Scalar): string {
    if (value === null || value === undefined) return ''
    return String(value)
}

function num(value: Scalar, fallback = 0): number {
    const n = Number(text(value))
    return Number.isFinite(n) ? n : fallback
}

function bigintOf(value: unknown): bigint {
    try {
        return BigInt(text(value as Scalar) || '0')
    } catch {
        return 0n
    }
}

function bool(value: Scalar): boolean {
    return value === true || text(value) === 'true' || text(value) === '1'
}

export function toToken(row: WireToken): MarketToken {
    return {
        contract: text(row.token_contract),
        symbol: text(row.token_symbol),
        precision: num(row.token_precision),
    }
}

export function toPrice(row: WireToken): Price {
    return {...toToken(row), units: bigintOf(row.amount)}
}

function field(asset: WireAsset, key: string): unknown {
    return asset.data?.[key] ?? asset.immutable_data?.[key] ?? asset.template?.immutable_data?.[key]
}

function list(value: unknown): unknown[] {
    return Array.isArray(value) ? value : []
}

function modulesOf(asset: WireAsset): ListingModule[] {
    const items = list(field(asset, 'module_items'))
    const stats = list(field(asset, 'module_stats'))
    return items.flatMap((item, slot) => {
        const itemId = num(item as Scalar)
        return itemId > 0 ? [{slot, itemId, stats: bigintOf(stats[slot])}] : []
    })
}

export function toListingItem(asset: WireAsset): ListingItem {
    const itemId = field(asset, 'item_id')
    const templateId = asset.template ? num(asset.template.template_id, NaN) : NaN
    return {
        assetId: text(asset.asset_id),
        itemId: itemId === undefined || itemId === null ? null : num(itemId as Scalar, NaN) || null,
        name: text(asset.name) || text(field(asset, 'name') as Scalar),
        quantity: num(field(asset, 'quantity') as Scalar, 1) || 1,
        stats: bigintOf(field(asset, 'stats')),
        schema: text(asset.schema?.schema_name),
        templateId: Number.isFinite(templateId) ? templateId : null,
        modules: modulesOf(asset),
    }
}

function toBid(row: WireBid): ListingBid {
    return {
        account: text(row.account),
        units: bigintOf(row.amount),
        at: num(row.created_at_time),
        txid: text(row.txid),
    }
}

function stateOf(value: Scalar): ListingState {
    return STATES[num(value, 4)] ?? 'invalid'
}

function collectionFee(row: WireListingBase): number {
    if (row.current_collection_fee !== undefined && row.current_collection_fee !== null) {
        return num(row.current_collection_fee)
    }
    return num(row.collection?.market_fee)
}

function base(kind: ListingKind, id: Scalar, row: WireListingBase) {
    return {
        kind,
        id: text(id),
        seller: text(row.seller),
        buyer: text(row.buyer) || null,
        state: stateOf(row.state),
        price: toPrice(row.price),
        items: row.assets.map(toListingItem),
        createdAt: num(row.created_at_time),
        updatedAt: num(row.updated_at_time, num(row.created_at_time)) || num(row.created_at_time),
        collectionFee: collectionFee(row),
        sellerIsContract: bool(row.is_seller_contract),
    }
}

export function saleToListing(row: WireSale): Listing {
    return {
        ...base('sale', row.sale_id, row),
        endsAt: null,
        bids: [],
        claimedBySeller: false,
        claimedByBuyer: false,
    }
}

export function auctionToListing(row: WireAuction): Listing {
    const bids = (row.bids ?? []).map(toBid).sort((a, b) => b.at - a.at)
    return {
        ...base('auction', row.auction_id, row),
        endsAt: num(row.end_time),
        bids,
        claimedBySeller: bool(row.claimed_by_seller),
        claimedByBuyer: bool(row.claimed_by_buyer),
    }
}
