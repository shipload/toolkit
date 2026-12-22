import {Market} from '@shipload/sdk'
import type {Action} from '@wharfkit/antelope'
import type {Command} from 'commander'
import {getShipload} from '../../lib/client'
import {formatDateTimeUTC, jsonStringify} from '../../lib/format'
import {marketContext} from '../../lib/market'
import {getAccountName, signingHandoffLines, type TransactResult, transact} from '../../lib/session'
import {itemLabel, listingJson} from './index'

export interface TradeDeps {
    account(): string
    api(): Pick<Market.MarketApi, 'listing' | 'listings'>
    tokens(): Promise<Market.MarketToken[]>
    deposit(account: string, token: Market.MarketToken): Promise<bigint>
    wallet(account: string, token: Market.MarketToken): Promise<bigint>
    minimumBidIncrease(): Promise<number>
    transact(actions: Action[], description: string): Promise<TransactResult>
    now(): number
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
    transact: (actions, description) => transact({actions}, {description, quiet: true}),
    now: () => Date.now(),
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
    json: boolean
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
        if (short) process.exitCode = 1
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
