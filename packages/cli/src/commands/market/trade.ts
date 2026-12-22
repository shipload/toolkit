import {Market} from '@shipload/sdk'
import type {Action} from '@wharfkit/antelope'
import {type Command, InvalidArgumentError, Option} from 'commander'
import {parseUint32} from '../../lib/args'
import {atomicAssetsContractName, getShipload} from '../../lib/client'
import {formatDateTimeUTC, jsonStringify} from '../../lib/format'
import {marketContext} from '../../lib/market'
import {getAccountName, signingHandoffLines, type TransactResult, transact} from '../../lib/session'
import {fetchNftRows} from '../query/nft'
import {itemLabel, listingJson} from './index'

export interface TradeDeps {
    account(): string
    api(): Pick<Market.MarketApi, 'listing' | 'listings'>
    tokens(): Promise<Market.MarketToken[]>
    deposit(account: string, token: Market.MarketToken): Promise<bigint>
    wallet(account: string, token: Market.MarketToken): Promise<bigint>
    minimumBidIncrease(): Promise<number>
    marketFees(): Promise<Market.MarketFees>
    transact(actions: Action[], description: string): Promise<TransactResult>
    now(): number
    ownedAsset(account: string, assetId: string): Promise<Market.ListingItem | null>
    actionOptions(): Market.MarketActionOptions
}

export const liveDeps: TradeDeps = {
    account: getAccountName,
    api: () => marketContext().api,
    async tokens() {
        const sl = await getShipload()
        return (await sl.balances.getMarketTokens()).map((t) => ({
            contract: String(t.tokenContract),
            symbol: t.symbol.code.toString(),
            precision: t.symbol.precision,
        }))
    },
    async deposit(account, token) {
        const sl = await getShipload()
        const rows = await sl.balances.getMarketDeposits(account)
        const row = rows.find(
            (r) =>
                String(r.tokenContract) === token.contract &&
                r.balance.symbol.code.toString() === token.symbol
        )
        return row ? BigInt(row.balance.units.toString()) : 0n
    },
    async wallet(account, token) {
        const sl = await getShipload()
        const held = await sl.balances.getWalletBalance(account, token.contract, token.symbol)
        return held ? BigInt(held.balance.units.toString()) : 0n
    },
    async minimumBidIncrease() {
        const sl = await getShipload()
        return sl.balances.getMinimumBidIncrease()
    },
    async marketFees() {
        const sl = await getShipload()
        return sl.balances.getMarketFees()
    },
    transact: (actions, description) => transact({actions}, {description, quiet: true}),
    now: () => Date.now(),
    async ownedAsset(account, assetId) {
        const row = (await fetchNftRows(account)).find((r) => String(r.asset_id) === assetId)
        if (!row) return null
        return {
            assetId,
            itemId: row.item_id,
            name: '',
            quantity: row.quantity,
            stats: row.stats,
            schema: row.schema_name,
            templateId: row.template_id,
            modules: [],
        }
    },
    actionOptions: () => ({assets: atomicAssetsContractName}),
}

class TradeError extends Error {}

function amount(token: Market.MarketToken, units: bigint): string {
    return Market.priceString({...token, units})
}

function lots(listing: Market.Listing): string {
    return listing.items
        .map((item) => `${item.quantity} × ${itemLabel(item)} (asset ${item.assetId})`)
        .join(', ')
}

interface Outcome {
    lines: string[]
    json: Record<string, unknown>
}

async function holdings(deps: TradeDeps, account: string, token: Market.MarketToken) {
    const [deposit, wallet] = await Promise.all([
        deps.deposit(account, token),
        deps.wallet(account, token),
    ])
    return {deposit, wallet}
}

async function settle(
    deps: TradeDeps,
    actions: Action[],
    description: string,
    shortfall: {token: Market.MarketToken; units: bigint} | null,
    json: boolean,
    failOnHandoff = false
): Promise<TransactResult | null> {
    const result = await deps.transact(actions, description)
    if (result.status === 'submitted') return result
    if (result.status === 'handed-off' && result.signingLink) {
        const short = shortfall && shortfall.units > 0n ? shortfall : null
        if (json) {
            console.log(
                jsonStringify({
                    status: 'handed-off',
                    shortfall: short ? amount(short.token, short.units) : null,
                    signing_link: result.signingLink.url,
                    actions: result.signingLink.summary,
                })
            )
        } else {
            if (short) {
                console.error(
                    `Error: the market deposit is ${amount(short.token, short.units)} short, and this key cannot move tokens without the trading tier (\`shiploadcli auth link trading\`).`
                )
            }
            const lines = signingHandoffLines(
                description,
                result.signingLink.url,
                result.signingLink.summary
            )
            for (const line of lines) console.log(line)
        }
        if (short || failOnHandoff) process.exitCode = 1
    }
    return null
}

function print(json: boolean, outcome: Outcome) {
    console.log(json ? jsonStringify(outcome.json) : outcome.lines.join('\n'))
}

async function fetchListing(
    deps: TradeDeps,
    kind: Market.ListingKind,
    id: string
): Promise<Market.Listing> {
    const listing = await deps.api().listing(kind, id)
    if (!listing) throw new TradeError(`No ${kind} ${id} on the market.`)
    return listing
}

async function walletCovers(
    deps: TradeDeps,
    account: string,
    token: Market.MarketToken,
    shortfall: bigint
) {
    if (shortfall === 0n) return
    const wallet = await deps.wallet(account, token)
    if (wallet < shortfall) {
        throw new TradeError(
            `The market deposit is ${amount(token, shortfall)} short and the wallet holds ${amount(token, wallet)}.`
        )
    }
}

export async function buy(deps: TradeDeps, saleId: string, json: boolean) {
    const account = deps.account()
    const sale = await fetchListing(deps, 'sale', saleId)
    if (sale.state !== 'listed')
        throw new TradeError(`Sale ${saleId} is ${sale.state}, not listed.`)
    if (sale.seller === account) {
        throw new TradeError(
            `Sale ${saleId} is yours; cancel it with \`shiploadcli market cancel\`.`
        )
    }
    const token = sale.price
    const deposit = await deps.deposit(account, token)
    const shortfall = Market.depositShortfall(token.units, deposit)
    await walletCovers(deps, account, token, shortfall)
    const description = `Buy sale ${sale.id}: ${lots(sale)} for ${Market.priceString(token)} from ${sale.seller}`
    const result = await settle(
        deps,
        Market.purchaseActions(account, sale, deposit),
        description,
        {token, units: shortfall},
        json
    )
    if (!result) return
    const left = await holdings(deps, account, token)
    const assets = sale.items.map((item) => item.assetId)
    print(json, {
        lines: [
            `Bought sale ${sale.id}: ${lots(sale)} for ${Market.priceString(token)} from ${sale.seller}${shortfall > 0n ? `, topping up the deposit by ${amount(token, shortfall)}` : ''}. tx ${result.txid}`,
            ...assets.map(
                (id) =>
                    `Asset ${id} is yours. Unwrap it into a ship or warehouse at the Wrap Nexus: shiploadcli nft unwrap ${id} <host-id>`
            ),
            `Market deposit ${amount(token, left.deposit)}, wallet ${amount(token, left.wallet)}.`,
        ],
        json: {
            status: 'submitted',
            tx: result.txid,
            sale: listingJson(sale),
            deposit_topup: amount(token, shortfall),
            assets,
            unwrap: assets.map((id) => `shiploadcli nft unwrap ${id} <host-id>`),
            deposit: amount(token, left.deposit),
            wallet: amount(token, left.wallet),
        },
    })
}

export async function bid(deps: TradeDeps, auctionId: string, text: string, json: boolean) {
    const account = deps.account()
    const [auction, tokens, increase] = await Promise.all([
        fetchListing(deps, 'auction', auctionId),
        deps.tokens(),
        deps.minimumBidIncrease(),
    ])
    const offer = priceOf(text, tokens)
    const token = auction.price
    if (offer.symbol !== token.symbol || offer.contract !== token.contract) {
        throw new TradeError(
            `Auction ${auctionId} takes ${token.symbol}; give the amount as ${text.split(/\s+/)[0]} ${token.symbol}.`
        )
    }
    if (auction.state !== 'listed' || (auction.endsAt !== null && auction.endsAt <= deps.now())) {
        throw new TradeError(`Auction ${auctionId} has ended.`)
    }
    if (auction.seller === account) throw new TradeError(`Auction ${auctionId} is yours.`)
    const floor = Market.minimumBid(auction, increase)
    if (offer.units < floor) {
        throw new TradeError(
            `The lowest bid auction ${auctionId} accepts is ${amount(token, floor)}; ${amount(token, offer.units)} is below it.`
        )
    }
    const deposit = await deps.deposit(account, token)
    const shortfall = Market.depositShortfall(offer.units, deposit)
    await walletCovers(deps, account, token, shortfall)
    const ends = auction.endsAt ? formatDateTimeUTC(new Date(auction.endsAt)) : 'unknown'
    const description = `Bid ${amount(token, offer.units)} on auction ${auction.id}: ${lots(auction)}`
    const result = await settle(
        deps,
        Market.bidActions(account, auction, offer.units, deposit),
        description,
        {token, units: shortfall},
        json
    )
    if (!result) return
    const left = await holdings(deps, account, token)
    print(json, {
        lines: [
            `Bid ${amount(token, offer.units)} on auction ${auction.id}: ${lots(auction)}${shortfall > 0n ? `, topping up the deposit by ${amount(token, shortfall)}` : ''}. tx ${result.txid}`,
            `You lead. The auction ends ${ends}; a higher bid returns yours to the market deposit. Claim the items after it ends: shiploadcli market claim ${auction.id}`,
            `Market deposit ${amount(token, left.deposit)}, wallet ${amount(token, left.wallet)}.`,
        ],
        json: {
            status: 'submitted',
            tx: result.txid,
            auction: listingJson(auction),
            bid: amount(token, offer.units),
            leading: true,
            deposit_topup: amount(token, shortfall),
            ends_at: auction.endsAt ? new Date(auction.endsAt).toISOString() : null,
            deposit: amount(token, left.deposit),
            wallet: amount(token, left.wallet),
        },
    })
}

async function claimable(deps: TradeDeps, account: string): Promise<Market.Listing[]> {
    const api = deps.api()
    const queries: Market.ListingQuery[] = [
        {kind: 'auction', states: 'sold', buyer: account, limit: 100},
        {kind: 'auction', states: 'sold', sellers: [account], limit: 100},
        {kind: 'auction', states: 'open', bidder: account, limit: 100},
        {kind: 'auction', states: 'open', sellers: [account], limit: 100},
    ]
    const pages = await Promise.all(queries.map((q) => api.listings(q)))
    const byId = new Map<string, Market.Listing>()
    for (const listing of pages.flat()) byId.set(listing.id, listing)
    const now = deps.now()
    return [...byId.values()].filter((l) => Market.pendingClaim(l, account, now) !== null)
}

export async function claim(deps: TradeDeps, auctionId: string | undefined, json: boolean) {
    const account = deps.account()
    const now = deps.now()
    let auctions: Market.Listing[]
    if (auctionId) {
        const auction = await fetchListing(deps, 'auction', auctionId)
        if (!Market.pendingClaim(auction, account, now)) {
            throw new TradeError(
                `Auction ${auctionId} owes ${account} nothing to claim: it is running, had no bids, was claimed already, or ${account} neither won nor sold it.`
            )
        }
        auctions = [auction]
    } else {
        auctions = await claimable(deps, account)
        if (auctions.length === 0) {
            print(json, {
                lines: ['No ended auctions to claim.'],
                json: {status: 'none', claims: []},
            })
            return
        }
    }
    const claims = auctions.map((auction) => ({
        auction,
        side: Market.pendingClaim(auction, account, now) as Market.ClaimSide,
    }))
    const describe = (c: (typeof claims)[number]) =>
        c.side === 'buyer'
            ? `auction ${c.auction.id}: ${lots(c.auction)}`
            : `auction ${c.auction.id}: ${Market.priceString(c.auction.price)} from ${Market.leadingBidder(c.auction)}`
    const description = `Claim ${claims.map(describe).join('; ')}`
    const result = await settle(
        deps,
        claims.map((c) => Market.claimAction(account, c.auction.id, c.side)),
        description,
        null,
        json
    )
    if (!result) return
    const won = claims.filter((c) => c.side === 'buyer')
    const sold = claims.filter((c) => c.side === 'seller')
    const assets = won.flatMap((c) => c.auction.items.map((item) => item.assetId))
    print(json, {
        lines: [
            `Claimed ${claims.length} auction${claims.length === 1 ? '' : 's'}. tx ${result.txid}`,
            ...won.map((c) => `Won ${describe(c)}`),
            ...sold.map(
                (c) =>
                    `Sold ${describe(c)}; the proceeds, less fees, are in the market deposit (shiploadcli market withdraw)`
            ),
            ...assets.map((id) => `Unwrap: shiploadcli nft unwrap ${id} <host-id>`),
        ],
        json: {
            status: 'submitted',
            tx: result.txid,
            claims: claims.map((c) => ({side: c.side, auction: listingJson(c.auction)})),
            assets,
        },
    })
}

export async function withdraw(deps: TradeDeps, text: string | undefined, json: boolean) {
    const account = deps.account()
    const tokens = await deps.tokens()
    const held = await Promise.all(
        tokens.map(async (token) => ({...token, units: await deps.deposit(account, token)}))
    )
    let amounts: Market.Price[]
    if (text) {
        const want = priceOf(text, tokens)
        const have = held.find((h) => h.contract === want.contract && h.symbol === want.symbol)
        if (!have || have.units < want.units) {
            throw new TradeError(
                `The market deposit holds ${amount(want, have?.units ?? 0n)}; it cannot pay out ${Market.priceString(want)}.`
            )
        }
        amounts = [want]
    } else {
        amounts = held.filter((h) => h.units > 0n)
        if (amounts.length === 0) {
            print(json, {
                lines: ['The market deposit is empty.'],
                json: {status: 'none', withdrawn: []},
            })
            return
        }
    }
    const text_ = amounts.map((a) => Market.priceString(a)).join(', ')
    const result = await settle(
        deps,
        amounts.map((a) => Market.withdrawAction(account, a)),
        `Withdraw ${text_} from the market deposit`,
        null,
        json
    )
    if (!result) return
    const left = await Promise.all(amounts.map((a) => holdings(deps, account, a)))
    print(json, {
        lines: [
            `Withdrew ${text_} from the market deposit to ${account}. tx ${result.txid}`,
            ...amounts.map(
                (a, i) =>
                    `Market deposit ${amount(a, left[i].deposit)}, wallet ${amount(a, left[i].wallet)}.`
            ),
        ],
        json: {
            status: 'submitted',
            tx: result.txid,
            withdrawn: amounts.map((a) => Market.priceString(a)),
            balances: amounts.map((a, i) => ({
                token: `${a.symbol}@${a.contract}`,
                deposit: amount(a, left[i].deposit),
                wallet: amount(a, left[i].wallet),
            })),
        },
    })
}

async function heldAsset(deps: TradeDeps, account: string, assetId: string) {
    const item = await deps.ownedAsset(account, assetId)
    if (!item) {
        throw new TradeError(
            `${account} holds no wrapped Shipload item with asset id ${assetId}; \`shiploadcli nft\` lists the ones it holds.`
        )
    }
    return item
}

async function openListingsOf(
    deps: TradeDeps,
    seller: string,
    assetId: string
): Promise<Market.Listing[]> {
    const pages = await Promise.all(
        (['sale', 'auction'] as const).map((kind) =>
            deps.api().listings({kind, sellers: [seller], assetId, states: 'open', limit: 100})
        )
    )
    return pages
        .flat()
        .filter(
            (l) =>
                l.seller === seller &&
                (l.state === 'waiting' || l.state === 'listed') &&
                l.items.some((item) => item.assetId === assetId)
        )
}

async function notListed(deps: TradeDeps, account: string, assetId: string) {
    const [open] = await openListingsOf(deps, account, assetId)
    if (open) {
        throw new TradeError(
            `Asset ${assetId} is already in ${open.kind} ${open.id}; cancel it first: shiploadcli market cancel ${assetId}`
        )
    }
}

function newListing(
    kind: Market.ListingKind,
    id: string | null,
    seller: string,
    item: Market.ListingItem,
    price: Market.Price,
    now: number,
    endsAt: number | null
): Market.Listing {
    return {
        kind,
        id: id ?? '',
        seller,
        buyer: null,
        state: 'listed',
        price,
        items: [item],
        endsAt,
        bids: [],
        claimedBySeller: false,
        claimedByBuyer: false,
        createdAt: now,
        updatedAt: now,
        collectionFee: 0,
        sellerIsContract: false,
    }
}

function lot(item: Market.ListingItem): string {
    return `${item.quantity} × ${itemLabel(item)} (asset ${item.assetId})`
}

function idText(kind: Market.ListingKind, id: string | null): string {
    return id
        ? `${kind} ${id}`
        : `a ${kind} (its id shows in \`shiploadcli market mine\` once the market API catches up)`
}

export async function sell(deps: TradeDeps, assetId: string, text: string, json: boolean) {
    const account = deps.account()
    const [tokens, item] = await Promise.all([deps.tokens(), heldAsset(deps, account, assetId)])
    const price = priceOf(text, tokens)
    await notListed(deps, account, assetId)
    const opts = deps.actionOptions()
    const result = await settle(
        deps,
        Market.saleActions(account, [assetId], price, opts),
        `Sell ${lot(item)} for ${Market.priceString(price)}`,
        null,
        json,
        true
    )
    if (!result) return
    const id = Market.newListingId(result.traces, 'sale', opts)
    const sale = newListing('sale', id, account, item, price, deps.now(), null)
    print(json, {
        lines: [
            `Listed ${idText('sale', id)}: ${lot(item)} for ${Market.priceString(price)}. tx ${result.txid}`,
            `The item stays in your wallet until a buyer pays; the price, less fees, lands in the market deposit (shiploadcli market withdraw).`,
            `Cancel: shiploadcli market cancel ${assetId}. Track it: shiploadcli market mine`,
        ],
        json: {status: 'submitted', tx: result.txid, sale: {...listingJson(sale), id}},
    })
}

export async function auction(
    deps: TradeDeps,
    assetId: string,
    text: string,
    durationText: string | undefined,
    json: boolean
) {
    const account = deps.account()
    const seconds = durationText ? durationOf(durationText) : Market.DEFAULT_AUCTION_SECONDS
    const [tokens, item] = await Promise.all([deps.tokens(), heldAsset(deps, account, assetId)])
    const price = priceOf(text, tokens)
    await notListed(deps, account, assetId)
    const opts = deps.actionOptions()
    const result = await settle(
        deps,
        Market.auctionActions(account, [assetId], price, seconds, opts),
        `Auction ${lot(item)}, starting bid ${Market.priceString(price)}, for ${durationText ?? '7d'}`,
        null,
        json,
        true
    )
    if (!result) return
    const now = deps.now()
    const endsAt = now + seconds * 1000
    const id = Market.newListingId(result.traces, 'auction', opts)
    const listing = newListing('auction', id, account, item, price, now, endsAt)
    const claim = id ? `shiploadcli market claim ${id}` : 'shiploadcli market claim'
    print(json, {
        lines: [
            `Listed ${idText('auction', id)}: ${lot(item)}, starting bid ${Market.priceString(price)}, ends ${formatDateTimeUTC(new Date(endsAt))}. tx ${result.txid}`,
            `The market holds the item until the auction ends. Before the first bid, cancel: shiploadcli market cancel ${assetId}`,
            `After it ends with a bid, collect the proceeds: ${claim}. Track it: shiploadcli market mine`,
        ],
        json: {status: 'submitted', tx: result.txid, auction: {...listingJson(listing), id}},
    })
}

export async function cancel(deps: TradeDeps, assetId: string, json: boolean) {
    const account = deps.account()
    const [listing] = await openListingsOf(deps, account, assetId)
    if (!listing) {
        throw new TradeError(`No open sale or auction by ${account} holds asset ${assetId}.`)
    }
    if (Market.cancelBlock(listing) === 'bids') {
        const ends = listing.endsAt ? formatDateTimeUTC(new Date(listing.endsAt)) : 'unknown'
        throw new TradeError(
            `Auction ${listing.id} has bids, so it cannot be cancelled. It ends ${ends}; then collect the proceeds: shiploadcli market claim ${listing.id}`
        )
    }
    const result = await settle(
        deps,
        [Market.cancelAction(account, listing, deps.actionOptions())],
        `Cancel ${listing.kind} ${listing.id}: ${lots(listing)}`,
        null,
        json,
        true
    )
    if (!result) return
    print(json, {
        lines: [
            `Cancelled ${listing.kind} ${listing.id}: ${lots(listing)}. tx ${result.txid}`,
            `Asset ${assetId} is in ${account}'s wallet. List it again or unwrap it at the Wrap Nexus: shiploadcli nft unwrap ${assetId} <host-id>`,
        ],
        json: {status: 'submitted', tx: result.txid, cancelled: listingJson(listing)},
    })
}

interface Mine {
    listed: Market.Listing[]
    bidding: Market.Listing[]
    claims: {listing: Market.Listing; side: Market.ClaimSide}[]
}

async function mineListings(deps: TradeDeps, who: string): Promise<Mine> {
    const api = deps.api()
    const queries: Market.ListingQuery[] = [
        {kind: 'sale', states: 'open', sellers: [who], limit: 100},
        {kind: 'auction', states: 'open', sellers: [who], limit: 100},
        {kind: 'auction', states: 'open', bidder: who, limit: 100},
        {kind: 'auction', states: 'sold', sellers: [who], limit: 100},
        {kind: 'auction', states: 'sold', buyer: who, limit: 100},
    ]
    const pages = await Promise.all(queries.map((q) => api.listings(q)))
    const byKey = new Map<string, Market.Listing>()
    for (const l of pages.flat()) byKey.set(`${l.kind} ${l.id}`, l)
    const now = deps.now()
    const mine: Mine = {listed: [], bidding: [], claims: []}
    for (const l of byKey.values()) {
        const side = Market.pendingClaim(l, who, now)
        if (side) mine.claims.push({listing: l, side})
        else if (l.seller === who && !l.claimedBySeller && Market.cancelBlock(l) !== 'closed')
            mine.listed.push(l)
        else if (
            l.kind === 'auction' &&
            l.state === 'listed' &&
            (l.endsAt === null || l.endsAt > now) &&
            l.bids.some((b) => b.account === who)
        )
            mine.bidding.push(l)
    }
    return mine
}

function assetIds(listing: Market.Listing): string {
    return listing.items.map((item) => item.assetId).join(',')
}

function topBid(listing: Market.Listing): string {
    const top = listing.bids[0]
    return amount(listing.price, top ? top.units : listing.price.units)
}

function listedLine(l: Market.Listing, now: number): string {
    const ends = l.endsAt ? formatDateTimeUTC(new Date(l.endsAt)) : ''
    const status =
        l.kind === 'sale'
            ? `for ${Market.priceString(l.price)}`
            : l.endsAt !== null && l.endsAt <= now
              ? 'ended without a bid'
              : l.bids.length > 0
                ? `top bid ${topBid(l)}, ${l.bids.length} bid${l.bids.length === 1 ? '' : 's'}, ends ${ends}`
                : `starting bid ${Market.priceString(l.price)}, no bids, ends ${ends}`
    const next =
        l.kind === 'auction' && l.bids.length > 0
            ? `claim after it ends: shiploadcli market claim ${l.id}`
            : `cancel: shiploadcli market cancel ${assetIds(l)}`
    return `  ${l.kind} ${l.id}  ${lots(l)}  ${status}  ${next}`
}

export async function mine(deps: TradeDeps, accountArg: string | undefined, json: boolean) {
    const who = accountArg ?? deps.account()
    const now = deps.now()
    const {listed, bidding, claims} = await mineListings(deps, who)
    const leading = (l: Market.Listing) => Market.leadingBidder(l) === who
    if (json) {
        print(true, {
            lines: [],
            json: {
                account: who,
                listed: listed.map(listingJson),
                bidding: bidding.map((l) => ({...listingJson(l), leading: leading(l)})),
                claim: claims.map((c) => ({...listingJson(c.listing), side: c.side})),
            },
        })
        return
    }
    const lines: string[] = []
    lines.push(listed.length ? `Listed (${listed.length}):` : 'Listed: none')
    for (const l of listed) lines.push(listedLine(l, now))
    lines.push(bidding.length ? `Bidding (${bidding.length}):` : 'Bidding: none')
    for (const l of bidding) {
        const ends = l.endsAt ? formatDateTimeUTC(new Date(l.endsAt)) : 'unknown'
        const state = leading(l)
            ? `leading at ${topBid(l)}`
            : `outbid, top bid ${topBid(l)}; bid again: shiploadcli market bid ${l.id} <amount>`
        lines.push(`  auction ${l.id}  ${lots(l)}  ${state}, ends ${ends}`)
    }
    lines.push(claims.length ? `Waiting to claim (${claims.length}):` : 'Waiting to claim: none')
    for (const c of claims) {
        const what =
            c.side === 'buyer'
                ? `won ${lots(c.listing)}`
                : `sold ${lots(c.listing)} for ${topBid(c.listing)}`
        lines.push(
            `  auction ${c.listing.id}  ${what}  claim: shiploadcli market claim ${c.listing.id}`
        )
    }
    console.log(lines.join('\n'))
}

async function tradesFor(deps: TradeDeps, who: string, limit: number): Promise<Market.Trade[]> {
    const api = deps.api()
    const queries: Market.ListingQuery[] = (['sale', 'auction'] as const).flatMap((kind) => [
        {kind, states: 'sold', sellers: [who], sort: 'settled', limit},
        {kind, states: 'sold', buyer: who, sort: 'settled', limit},
    ])
    const [pages, fees] = await Promise.all([
        Promise.all(queries.map((q) => api.listings(q))),
        deps.marketFees(),
    ])
    return Market.tradesOf(who, pages.flat(), fees).slice(0, limit)
}

function feeTotal(t: Market.Trade): bigint {
    return t.fees.maker + t.fees.taker + t.fees.collection
}

function tradeJson(t: Market.Trade, unclaimed: boolean) {
    const money = (units: bigint) => amount(t.price, units)
    return {
        side: t.side,
        kind: t.listing.kind,
        id: t.listing.id,
        at: new Date(t.at).toISOString(),
        counterparty: t.counterparty,
        price: money(t.price.units),
        token_contract: t.price.contract,
        fees: {
            maker_marketplace: money(t.fees.maker),
            taker_marketplace: money(t.fees.taker),
            collection: money(t.fees.collection),
        },
        net: money(t.side === 'sold' ? t.proceeds : t.price.units),
        unclaimed,
        items: t.listing.items.map((item) => ({
            asset_id: item.assetId,
            item_id: item.itemId,
            name: item.name,
            quantity: item.quantity,
            stats: item.stats.toString(),
        })),
    }
}

function tradeLine(t: Market.Trade, unclaimed: boolean): string {
    const at = formatDateTimeUTC(new Date(t.at))
    const money = (units: bigint) => amount(t.price, units)
    const terms =
        t.side === 'sold'
            ? `for ${money(t.price.units)}, fees ${money(feeTotal(t))}, received ${money(t.proceeds)}, bought by ${t.counterparty}`
            : `for ${money(t.price.units)} from ${t.counterparty}`
    const claim = unclaimed ? `  claim: shiploadcli market claim ${t.listing.id}` : ''
    return `  ${at}  ${t.side}  ${t.listing.kind} ${t.listing.id}  ${lots(t.listing)}  ${terms}${claim}`
}

function totals(trades: Market.Trade[]): string[] {
    const sums = new Map<string, {token: Market.MarketToken; received: bigint; paid: bigint}>()
    for (const t of trades) {
        const key = `${t.price.symbol}@${t.price.contract}`
        const sum = sums.get(key) ?? {token: t.price, received: 0n, paid: 0n}
        if (t.side === 'sold') sum.received += t.proceeds
        else sum.paid += t.price.units
        sums.set(key, sum)
    }
    return [...sums.values()].map(
        (s) => `  ${amount(s.token, s.received)} received, ${amount(s.token, s.paid)} paid`
    )
}

export async function ledger(
    deps: TradeDeps,
    accountArg: string | undefined,
    limit: number,
    json: boolean
) {
    const who = accountArg ?? deps.account()
    const now = deps.now()
    const trades = await tradesFor(deps, who, limit)
    const unclaimed = (t: Market.Trade) =>
        Market.pendingClaim(t.listing, who, now) === (t.side === 'sold' ? 'seller' : 'buyer')
    if (json) {
        print(true, {
            lines: [],
            json: {account: who, trades: trades.map((t) => tradeJson(t, unclaimed(t)))},
        })
        return
    }
    if (trades.length === 0) {
        console.log(`No completed market trades for ${who}.`)
        return
    }
    const lines = [`Market trades for ${who} (${trades.length}), newest first:`]
    for (const t of trades) lines.push(tradeLine(t, unclaimed(t)))
    lines.push('Totals:', ...totals(trades))
    console.log(lines.join('\n'))
}

function parseLedgerLimit(value: string): number {
    const n = parseUint32(value)
    if (n < 1 || n > 100) throw new InvalidArgumentError('must be between 1 and 100')
    return n
}

function durationOf(text: string): number {
    try {
        return Market.parseDuration(text)
    } catch (err) {
        throw new TradeError((err as Error).message)
    }
}

function run(task: () => Promise<void>) {
    return task().catch((err) => {
        if (!(err instanceof TradeError)) throw err
        console.error(`Error: ${err.message}`)
        process.exitCode = 1
    })
}

function priceOf(text: string, tokens: Market.MarketToken[]): Market.Price {
    try {
        return Market.parsePrice(text, tokens)
    } catch (err) {
        throw new TradeError((err as Error).message)
    }
}

export function registerTrade(market: Command, deps: TradeDeps = liveDeps): void {
    market
        .command('sell')
        .description('List one wrapped item for sale at a fixed price for the whole asset')
        .argument('<asset-id>', 'wrapped item asset id from `shiploadcli nft`')
        .argument(
            '<price>',
            'price for the whole asset: 4, 4 A or 4.0000 EOS (a bare number means A)'
        )
        .option('--json', 'emit JSON instead of formatted text')
        .action((assetId: string, price: string, opts: {json?: boolean}) =>
            run(() => sell(deps, assetId, price, Boolean(opts.json)))
        )

    market
        .command('auction')
        .description('Auction one wrapped item; the market holds it until the auction ends')
        .argument('<asset-id>', 'wrapped item asset id from `shiploadcli nft`')
        .argument('<starting-bid>', 'starting bid: 4, 4 A or 4.0000 EOS (a bare number means A)')
        .option(
            '--duration <d>',
            'how long it runs: 90m, 12h or 3d, from 2 minutes to 30 days',
            '7d'
        )
        .option('--json', 'emit JSON instead of formatted text')
        .action((assetId: string, price: string, opts: {duration?: string; json?: boolean}) =>
            run(() => auction(deps, assetId, price, opts.duration, Boolean(opts.json)))
        )

    market
        .command('cancel')
        .description('Cancel the open sale or unbid auction holding an asset')
        .argument('<asset-id>', 'asset id of the listed item')
        .option('--json', 'emit JSON instead of formatted text')
        .action((assetId: string, opts: {json?: boolean}) =>
            run(() => cancel(deps, assetId, Boolean(opts.json)))
        )

    market
        .command('mine')
        .description('Your listings, auctions you bid on, and ended auctions waiting to be claimed')
        .argument('[account]', 'whose market activity to show; defaults to the signing account')
        .option('--json', 'emit JSON instead of formatted text')
        .action((account: string | undefined, opts: {json?: boolean}) =>
            run(() => mine(deps, account, Boolean(opts.json)))
        )

    market
        .command('ledger')
        .description(
            'Completed sales and purchases, won auctions included, with price, fees, counterparty and time'
        )
        .argument('[account]', 'whose trades to show; defaults to the signing account')
        .addOption(
            new Option('--limit <n>', 'most recent trades to show (1-100)')
                .argParser(parseLedgerLimit)
                .default(20)
        )
        .option('--json', 'emit JSON instead of formatted text')
        .action((account: string | undefined, opts: {limit: number; json?: boolean}) =>
            run(() => ledger(deps, account, opts.limit, Boolean(opts.json)))
        )

    market
        .command('buy')
        .description('Buy a sale, topping up the market deposit in the same transaction when short')
        .argument('<sale-id>', 'sale id from `market listings`')
        .option('--json', 'emit JSON instead of formatted text')
        .action((saleId: string, opts: {json?: boolean}) =>
            run(() => buy(deps, saleId, Boolean(opts.json)))
        )

    market
        .command('bid')
        .description(
            'Bid on an auction, topping up the market deposit in the same transaction when short'
        )
        .argument('<auction-id>', 'auction id from `market listings`')
        .argument('<amount>', 'bid: 4, 4 A or 4.0000 EOS (a bare number means A)')
        .option('--json', 'emit JSON instead of formatted text')
        .action((auctionId: string, text: string, opts: {json?: boolean}) =>
            run(() => bid(deps, auctionId, text, Boolean(opts.json)))
        )

    market
        .command('claim')
        .description('Claim ended auctions: items you won, proceeds of items you sold')
        .argument('[auction-id]', 'one auction; without it, every ended auction owed to you')
        .option('--json', 'emit JSON instead of formatted text')
        .action((auctionId: string | undefined, opts: {json?: boolean}) =>
            run(() => claim(deps, auctionId, Boolean(opts.json)))
        )

    market
        .command('withdraw')
        .description('Move tokens from the market deposit to the wallet')
        .argument('[amount]', '4, 4 A or 4.0000 EOS; without it, the whole deposit')
        .option('--json', 'emit JSON instead of formatted text')
        .action((text: string | undefined, opts: {json?: boolean}) =>
            run(() => withdraw(deps, text, Boolean(opts.json)))
        )
}
