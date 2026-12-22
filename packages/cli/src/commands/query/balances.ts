import type {Shipload} from '@shipload/sdk'
import {Asset, type Name} from '@wharfkit/antelope'
import type {Command} from 'commander'
import {getShipload} from '../../lib/client'
import {formatOutput} from '../../lib/format'
import {getAccountName} from '../../lib/session'

interface TokenRow {
    token_contract: string
    balance: string
}

export interface AccountBalances {
    account: string
    wallet: TokenRow[]
    market_deposit: TokenRow[]
    game: TokenRow[]
    ready_to_collect: {balance: string | null; worlds: number; command: string}
}

interface TokenId {
    tokenContract: Name
    symbol: Asset.Symbol
}

function row(tokenContract: Name, balance: Asset): TokenRow {
    return {token_contract: String(tokenContract), balance: String(balance)}
}

function sameToken(a: TokenId, b: TokenId): boolean {
    return a.tokenContract.equals(b.tokenContract) && a.symbol.equals(b.symbol)
}

export async function loadBalances(sl: Shipload, account: string): Promise<AccountBalances> {
    const [depositConfig, marketTokens, deposits, game, shares] = await Promise.all([
        sl.balances.getDepositConfig(),
        sl.balances.getMarketTokens(),
        sl.balances.getMarketDeposits(account),
        sl.balances.getPlatformBalances(account),
        sl.shares.getShares(account),
    ])

    const walletTokens: TokenId[] = [...marketTokens]
    if (depositConfig && !walletTokens.some((t) => sameToken(t, depositConfig))) {
        walletTokens.push(depositConfig)
    }
    const wallet = await Promise.all(
        walletTokens.map(async (token) => {
            const held = await sl.balances.getWalletBalance(
                account,
                token.tokenContract,
                token.symbol.code
            )
            return row(token.tokenContract, held?.balance ?? Asset.fromUnits(0, token.symbol))
        })
    )

    const gameRows = game.map((g) => row(g.tokenContract, g.balance))
    if (depositConfig && !game.some((g) => g.tokenContract.equals(depositConfig.tokenContract))) {
        gameRows.unshift(row(depositConfig.tokenContract, Asset.fromUnits(0, depositConfig.symbol)))
    }

    const ready = shares.shares.filter((s) => s.ready > 0n)
    const readyTotal = ready.reduce((sum, s) => sum + s.ready, 0n)

    return {
        account,
        wallet,
        market_deposit: deposits.map((d) => row(d.tokenContract, d.balance)),
        game: gameRows,
        ready_to_collect: {
            balance: depositConfig
                ? String(Asset.fromUnits(readyTotal, depositConfig.symbol))
                : null,
            worlds: ready.length,
            command: 'shiploadcli collect',
        },
    }
}

function lines(rows: TokenRow[], withContract: boolean): string[] {
    if (rows.length === 0) return ['  none']
    const width = Math.max(...rows.map((r) => r.balance.length))
    return rows.map((r) =>
        withContract
            ? `  ${r.balance.padStart(width)}  ${r.token_contract}`
            : `  ${r.balance.padStart(width)}`
    )
}

export function render(b: AccountBalances): string {
    const ready = b.ready_to_collect
    const readyLine =
        ready.worlds > 0
            ? `  ${ready.balance} from ${ready.worlds} world${ready.worlds === 1 ? '' : 's'}; run ${ready.command}`
            : '  none'
    return [
        `Balances for ${b.account}`,
        '',
        'Wallet',
        ...lines(b.wallet, true),
        'AtomicMarket deposit (pays purchases and bids)',
        ...lines(b.market_deposit, true),
        'Game balance (pays the Crate when wrapping)',
        ...lines(b.game, true),
        'SCRAP ready to collect',
        readyLine,
    ].join('\n')
}

export function register(program: Command): void {
    program
        .command('balances')
        .description(
            'Show token balances: wallet, AtomicMarket deposit, game balance and SCRAP ready to collect'
        )
        .argument('[account]', 'account name (defaults to self)')
        .option('--json', 'emit JSON instead of formatted text')
        .action(async (account: string | undefined, opts: {json?: boolean}) => {
            const target = account ?? getAccountName()
            const data = await loadBalances(await getShipload(), target)
            console.log(formatOutput(data, {json: Boolean(opts.json)}, render))
        })
}
