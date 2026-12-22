export type ListingKind = 'sale' | 'auction'

export type ListingState = 'waiting' | 'listed' | 'cancelled' | 'sold' | 'invalid'

export interface MarketToken {
    contract: string
    symbol: string
    precision: number
}

export interface Price extends MarketToken {
    units: bigint
}

export interface ListingModule {
    slot: number
    itemId: number
    stats: bigint
}

export interface ListingItem {
    assetId: string
    itemId: number | null
    name: string
    quantity: number
    stats: bigint
    schema: string
    templateId: number | null
    modules: ListingModule[]
}

export interface ListingBid {
    account: string
    units: bigint
    at: number
    txid: string
}

export interface Listing {
    kind: ListingKind
    id: string
    seller: string
    buyer: string | null
    state: ListingState
    price: Price
    items: ListingItem[]
    endsAt: number | null
    bids: ListingBid[]
    claimedBySeller: boolean
    claimedByBuyer: boolean
    createdAt: number
    updatedAt: number
    collectionFee: number
    sellerIsContract: boolean
}
