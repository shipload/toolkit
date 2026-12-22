import {type ItemStarRating, Market, tryGetItem} from '@shipload/sdk'
import Table from 'cli-table3'
import {type Command, InvalidArgumentError, Option} from 'commander'
import {parseUint32} from '../../lib/args'
import {formatDateTimeUTC, formatItem, jsonStringify} from '../../lib/format'
import {formatItemStats} from '../../lib/item-stats'
import {marketContext} from '../../lib/market'
import {registerTrade} from './trade'

const API_PAGE_MAX = 100

function parseLimit(value: string): number {
    const n = parseUint32(value)
    if (n < 1 || n > API_PAGE_MAX) {
        throw new InvalidArgumentError(`must be between 1 and ${API_PAGE_MAX}`)
    }
    return n
}

function plainTable(head: string[], colAligns: ('left' | 'right')[]) {
    return new Table({
        head,
        colAligns,
        chars: {
            top: '',
            'top-mid': '',
            'top-left': '',
            'top-right': '',
            bottom: '',
            'bottom-mid': '',
            'bottom-left': '',
            'bottom-right': '',
            left: '  ',
            'left-mid': '',
            mid: '',
            'mid-mid': '',
            right: '',
            'right-mid': '',
            middle: '  ',
        },
        style: {head: [], border: [], 'padding-left': 0, 'padding-right': 0},
    })
}

function tableText(table: ReturnType<typeof plainTable>): string {
    return table
        .toString()
        .split('\n')
        .map((l) => l.trimEnd())
        .join('\n')
}

function when(ms: number | null | undefined): string {
    return ms ? formatDateTimeUTC(new Date(ms)) : ''
}

export function itemLabel(item: Market.ListingItem): string {
    return item.itemId !== null ? formatItem(item.itemId) : item.name || `asset ${item.assetId}`
}

function starsText(stars: ItemStarRating | null): string {
    return stars ? `★${stars.rating}/${stars.max}` : ''
}

function moduleLabel(module: Market.ListingModule): string {
    const name = tryGetItem(module.itemId)?.name ?? `Item ${module.itemId}`
    const stars = starsText(Market.moduleStars(module))
    return stars ? `${name} ${stars}` : name
}

export function ratedItemLabel(item: Market.ListingItem): string {
    const stars = starsText(Market.listingItemStars(item))
    if (!Market.isWrappedEntity(item))
        return stars ? `${itemLabel(item)} ${stars}` : itemLabel(item)
    return [
        itemLabel(item),
        ...(stars ? [`hull ${stars}`] : []),
        ...item.modules.map(moduleLabel),
    ].join(' · ')
}

function starsJson(stars: ItemStarRating | null) {
    return {stars: stars?.rating ?? null, max_stars: stars?.max ?? null}
}

function statsLabel(item: Market.ListingItem): string {
    return item.itemId !== null ? formatItemStats(item.itemId, item.stats) : ''
}

function quantityOf(listing: Market.Listing): number {
    return listing.items.reduce((sum, item) => sum + item.quantity, 0)
}

interface ItemScope {
    itemId?: number
    templateIds?: number[]
}

async function scopeFor(
    ctx: ReturnType<typeof marketContext>,
    itemId: number | undefined
): Promise<ItemScope | null> {
    if (itemId === undefined) return {}
    const templateId = await ctx.templateIdFor(itemId)
    return templateId === null ? null : {itemId, templateIds: [templateId]}
}

function noTemplate(itemId: number): string {
    return `${formatItem(itemId)} has no wrapped-asset template, so it cannot be traded.`
}

export function listingJson(listing: Market.Listing) {
    const quantity = quantityOf(listing)
    return {
        kind: listing.kind,
        id: listing.id,
        state: listing.state,
        seller: listing.seller,
        buyer: listing.buyer,
        price: Market.priceString(listing.price),
        unit_price: Market.unitPriceString(listing.price, quantity),
        token_contract: listing.price.contract,
        quantity,
        bids: listing.bids.map((b) => ({
            account: b.account,
            price: Market.priceString({...listing.price, units: b.units}),
            at: new Date(b.at).toISOString(),
        })),
        ends_at: listing.endsAt ? new Date(listing.endsAt).toISOString() : null,
        created_at: new Date(listing.createdAt).toISOString(),
        updated_at: new Date(listing.updatedAt).toISOString(),
        items: listing.items.map((item) => ({
            asset_id: item.assetId,
            item_id: item.itemId,
            name: item.name,
            quantity: item.quantity,
            stats: item.stats.toString(),
            ...starsJson(Market.listingItemStars(item)),
            modules: item.modules.map((module) => ({
                slot: module.slot,
                item_id: module.itemId,
                name: tryGetItem(module.itemId)?.name ?? null,
                stats: module.stats.toString(),
                ...starsJson(Market.moduleStars(module)),
            })),
        })),
    }
}

function listingRows(listing: Market.Listing): string[][] {
    return listing.items.map((item, index) => {
        if (index > 0)
            return ['', '', '', ratedItemLabel(item), String(item.quantity), statsLabel(item), '']
        const price =
            listing.kind === 'auction' && listing.bids[0]
                ? {...listing.price, units: listing.bids[0].units}
                : listing.price
        const extra =
            listing.kind === 'auction'
                ? `${listing.bids.length} bid${listing.bids.length === 1 ? '' : 's'}, ends ${when(listing.endsAt)}`
                : ''
        return [
            `${listing.kind} ${listing.id}`,
            Market.priceString(price),
            Market.unitPriceString(price, quantityOf(listing)),
            ratedItemLabel(item),
            String(item.quantity),
            statsLabel(item),
            extra || listing.seller,
        ]
    })
}

export function renderListings(listings: Market.Listing[]): string {
    if (listings.length === 0) return 'No open listings.'
    const table = plainTable(
        ['Listing', 'Price', 'Per unit', 'Item', 'Qty', 'Stats', 'Seller / auction'],
        ['left', 'right', 'right', 'left', 'right', 'left', 'left']
    )
    for (const listing of listings) for (const row of listingRows(listing)) table.push(row)
    return [`Open listings (${listings.length}):`, tableText(table)].join('\n')
}

export function renderHistory(listings: Market.Listing[]): string {
    if (listings.length === 0) return 'No recent sales.'
    const table = plainTable(
        ['Sold', 'Price', 'Per unit', 'Item', 'Qty', 'Stats', 'Listing'],
        ['left', 'right', 'right', 'left', 'right', 'left', 'left']
    )
    for (const listing of listings) {
        const item = listing.items[0]
        table.push([
            when(listing.updatedAt),
            Market.priceString(listing.price),
            Market.unitPriceString(listing.price, quantityOf(listing)),
            item ? ratedItemLabel(item) : '',
            String(quantityOf(listing)),
            item ? statsLabel(item) : '',
            `${listing.kind} ${listing.id}`,
        ])
    }
    return [`Recent sales (${listings.length}):`, tableText(table)].join('\n')
}

function pointText(point: Market.PricePoint | null): string {
    return point ? Market.unitPriceString(point.price, point.quantity) : '—'
}

function pointJson(point: Market.PricePoint | null) {
    if (!point) return null
    return {
        listing_id: point.listingId,
        unit_price: Market.unitPriceString(point.price, point.quantity),
        price: Market.priceString(point.price),
        quantity: point.quantity,
        at: new Date(point.at).toISOString(),
    }
}

function summaryJson(row: Market.ItemMarketSummary) {
    return {
        item_id: row.itemId,
        name: row.name,
        ...starsJson(row.stars),
        entity: row.entity,
        token: `${row.token.symbol}@${row.token.contract}`,
        open_sales: row.openSales,
        open_auctions: row.openAuctions,
        best_ask: pointJson(row.bestAsk),
        highest_bid: pointJson(row.highestBid),
        last_sale: pointJson(row.lastSale),
        volume: {
            trades: row.volume.trades,
            quantity: row.volume.quantity,
            value: Market.priceString({...row.token, units: row.volume.units}),
        },
    }
}

export function renderSummary(rows: Market.ItemMarketSummary[], days: number): string {
    if (rows.length === 0) return 'No open listings or recent sales.'
    const table = plainTable(
        ['Item', 'Best ask', 'Highest bid', 'Last sale', `Sold ${days}d`, 'Open'],
        ['left', 'right', 'right', 'right', 'right', 'right']
    )
    for (const row of rows) {
        const stars = starsText(row.stars)
        table.push([
            stars ? `${formatItem(row.itemId)} ${stars}` : formatItem(row.itemId),
            pointText(row.bestAsk),
            pointText(row.highestBid),
            pointText(row.lastSale),
            row.volume.trades > 0
                ? `${row.volume.quantity} for ${Market.priceString({...row.token, units: row.volume.units})}`
                : '—',
            `${row.openSales} sale, ${row.openAuctions} auction`,
        ])
    }
    const lines = ['Market summary, prices per unit:', tableText(table)]
    if (rows.some((row) => row.entity))
        lines.push(
            'Ships and structures carry their own modules, so they have no shared price; see market listings.'
        )
    return lines.join('\n')
}

type Kind = 'sale' | 'auction' | 'all'

async function openListings(
    ctx: ReturnType<typeof marketContext>,
    scope: ItemScope,
    opts: {kind: Kind; seller?: string; sort: Market.ListingSort; limit: number}
): Promise<Market.Listing[]> {
    const kinds: Market.ListingKind[] = opts.kind === 'all' ? ['sale', 'auction'] : [opts.kind]
    const pages = await Promise.all(
        kinds.map((kind) =>
            ctx.api.listings({
                kind,
                templateIds: scope.templateIds,
                sellers: opts.seller ? [opts.seller] : undefined,
                sort: opts.sort,
                limit: opts.limit,
            })
        )
    )
    return pages.flat()
}

async function soldListings(
    ctx: ReturnType<typeof marketContext>,
    scope: ItemScope,
    limit: number
): Promise<Market.Listing[]> {
    const pages = await Promise.all(
        (['sale', 'auction'] as const).map((kind) =>
            ctx.api.listings({
                kind,
                templateIds: scope.templateIds,
                states: 'sold',
                sort: 'settled',
                limit,
            })
        )
    )
    return pages
        .flat()
        .filter((l) => l.state === 'sold')
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, limit)
}

function emit(json: boolean | undefined, data: unknown, pretty: () => string) {
    console.log(json ? jsonStringify(data) : pretty())
}

function itemOption() {
    return new Option('--item <id>', 'only this item id').argParser(parseUint32)
}

function minStarsOption() {
    return new Option(
        '--min-stars <n>',
        'only items rated at least this many stars (hull stars for ships and structures)'
    ).argParser(parseUint32)
}

export function withMinStars(
    listings: Market.Listing[],
    min: number | undefined
): Market.Listing[] {
    return min === undefined ? listings : listings.filter((l) => Market.meetsMinStars(l, min))
}

function limitOption(fallback: number) {
    return new Option('--limit <n>', `rows to fetch per listing kind (1-${API_PAGE_MAX})`)
        .argParser(parseLimit)
        .default(fallback)
}

export function register(program: Command): void {
    const market = program
        .command('market')
        .description(
            'Trade on the AtomicMarket: listings, recent sales, per-item prices, selling, auctions, buying, bidding, claims and withdrawals'
        )

    market
        .command('listings')
        .description(
            'Open sales and auctions, with price, per-unit price, quantity, stars and stats; ships list each installed module'
        )
        .addOption(itemOption())
        .addOption(
            new Option('--kind <kind>', 'sale, auction or all')
                .choices(['sale', 'auction', 'all'])
                .default('all')
        )
        .option('--seller <account>', 'only listings by this seller')
        .addOption(
            new Option('--sort <order>', 'listing order')
                .choices(['newest', 'price-low', 'price-high', 'ending'])
                .default('price-low')
        )
        .addOption(minStarsOption())
        .addOption(limitOption(40))
        .option('--json', 'emit JSON instead of formatted text')
        .action(
            async (opts: {
                item?: number
                kind: Kind
                seller?: string
                sort: Market.ListingSort
                limit: number
                minStars?: number
                json?: boolean
            }) => {
                const ctx = marketContext()
                const scope = await scopeFor(ctx, opts.item)
                if (!scope)
                    return emit(opts.json, {listings: []}, () => noTemplate(Number(opts.item)))
                const listings = withMinStars(await openListings(ctx, scope, opts), opts.minStars)
                emit(opts.json, {listings: listings.map(listingJson)}, () =>
                    renderListings(listings)
                )
            }
        )

    market
        .command('history')
        .description('Recent completed sales and auctions, newest first')
        .addOption(itemOption())
        .addOption(limitOption(20))
        .option('--json', 'emit JSON instead of formatted text')
        .action(async (opts: {item?: number; limit: number; json?: boolean}) => {
            const ctx = marketContext()
            const scope = await scopeFor(ctx, opts.item)
            if (!scope) return emit(opts.json, {sales: []}, () => noTemplate(Number(opts.item)))
            const sold = await soldListings(ctx, scope, opts.limit)
            emit(opts.json, {sales: sold.map(listingJson)}, () => renderHistory(sold))
        })

    market
        .command('summary')
        .description(
            'Per item and star rating: best ask, highest bid, last sale and recent volume, priced per unit'
        )
        .addOption(itemOption())
        .addOption(
            new Option('--days <n>', 'volume window in days').argParser(parseUint32).default(7)
        )
        .addOption(minStarsOption())
        .option('--json', 'emit JSON instead of formatted text')
        .action(async (opts: {item?: number; days: number; minStars?: number; json?: boolean}) => {
            const ctx = marketContext()
            const scope = await scopeFor(ctx, opts.item)
            if (!scope) return emit(opts.json, {items: []}, () => noTemplate(Number(opts.item)))
            const [open, sold] = await Promise.all([
                openListings(ctx, scope, {kind: 'all', sort: 'price-low', limit: API_PAGE_MAX}),
                soldListings(ctx, scope, API_PAGE_MAX),
            ])
            const rows = Market.summarizeMarket({
                open: withMinStars(open, opts.minStars),
                sold: withMinStars(sold, opts.minStars),
                since: Date.now() - opts.days * 86_400_000,
            })
            emit(opts.json, {days: opts.days, items: rows.map(summaryJson)}, () =>
                renderSummary(rows, opts.days)
            )
        })

    registerTrade(market)
}
