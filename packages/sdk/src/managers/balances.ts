import {Asset, Name, type NameType} from '@wharfkit/antelope'
import {BaseManager} from './base'
import type {PlatformContract} from '../contracts'

export interface DepositConfig {
    tokenContract: Name
    symbol: Asset.Symbol
}

export interface DepositConfigInput {
    tokenContract: NameType
    symbol: Asset.SymbolType
}

export interface PlatformBalance {
    owner: Name
    tokenContract: Name
    balance: Asset
}

export interface TokenBalance {
    account: Name
    tokenContract: Name
    balance: Asset
}

export interface MarketToken {
    tokenContract: Name
    symbol: Asset.Symbol
}

export interface MarketDeposit {
    owner: Name
    tokenContract: Name
    balance: Asset
}

export const DEFAULT_MARKET_ACCOUNT = 'atomicmarket'

export class BalancesManager extends BaseManager {
    private depositConfig?: DepositConfig | null

    // A caller holding the config already, from the indexer or its own cache, seeds it here so no balance read reaches the chain for it.
    setDepositConfig(config: DepositConfigInput | null): void {
        this.depositConfig = config
            ? {
                  tokenContract: Name.from(config.tokenContract),
                  symbol: Asset.Symbol.from(config.symbol),
              }
            : null
    }

    async getDepositConfig(reload = false): Promise<DepositConfig | null> {
        if (!reload && this.depositConfig !== undefined) {
            return this.depositConfig
        }
        const row = (await this.platform.table('depositcfg').get()) as
            | PlatformContract.Types.depositcfg_row
            | undefined
        this.depositConfig = row
            ? {tokenContract: row.token_contract, symbol: row.token_symbol}
            : null
        return this.depositConfig
    }

    private async resolveTokenContract(tokenContract?: NameType): Promise<Name | null> {
        if (tokenContract) return Name.from(tokenContract)
        const config = await this.getDepositConfig()
        return config ? config.tokenContract : null
    }

    async getPlatformBalances(owner: NameType): Promise<PlatformBalance[]> {
        const account = Name.from(owner)
        const rows = (await this.platform
            .table('balance', account)
            .all()) as PlatformContract.Types.balance_row[]
        return rows.map((row) => ({
            owner: account,
            tokenContract: row.token_contract,
            balance: row.balance,
        }))
    }

    // Null means no balance row at all: deposits abort until `open`. A zero row is a valid state.
    async getPlatformBalance(
        owner: NameType,
        tokenContract?: NameType
    ): Promise<PlatformBalance | null> {
        const contract = await this.resolveTokenContract(tokenContract)
        if (!contract) return null
        const account = Name.from(owner)
        const row = (await this.platform.table('balance', account).get(contract)) as
            | PlatformContract.Types.balance_row
            | undefined
        if (!row) return null
        return {owner: account, tokenContract: row.token_contract, balance: row.balance}
    }

    async getWalletBalance(
        account: NameType,
        tokenContract?: NameType,
        symbolCode?: Asset.SymbolCodeType
    ): Promise<TokenBalance | null> {
        const contract = await this.resolveTokenContract(tokenContract)
        if (!contract) return null
        let code = symbolCode ? Asset.SymbolCode.from(symbolCode) : undefined
        if (!code) {
            const config = await this.getDepositConfig()
            code = config?.symbol.code
        }
        const holder = Name.from(account)
        const balances = await this.client.v1.chain.get_currency_balance(
            contract,
            holder,
            code ? String(code) : undefined
        )
        const balance = balances.find((asset) => !code || asset.symbol.code.equals(code))
        if (!balance) return null
        return {account: holder, tokenContract: contract, balance}
    }

    private async marketConfig(market: NameType) {
        const account = Name.from(market)
        const {rows} = await this.client.v1.chain.get_table_rows({
            code: account,
            table: 'config',
            scope: account,
            limit: 1,
            json: true,
        })
        return rows[0] as
            | {
                  supported_tokens?: {token_contract: string; token_symbol: string}[]
                  minimum_bid_increase?: number | string
                  maker_market_fee?: number | string
                  taker_market_fee?: number | string
              }
            | undefined
    }

    async getMinimumBidIncrease(market: NameType = DEFAULT_MARKET_ACCOUNT): Promise<number> {
        const config = await this.marketConfig(market)
        return Number(config?.minimum_bid_increase ?? 0)
    }

    async getMarketFees(
        market: NameType = DEFAULT_MARKET_ACCOUNT
    ): Promise<{maker: number; taker: number}> {
        const config = await this.marketConfig(market)
        return {
            maker: Number(config?.maker_market_fee ?? 0),
            taker: Number(config?.taker_market_fee ?? 0),
        }
    }

    async getMarketTokens(market: NameType = DEFAULT_MARKET_ACCOUNT): Promise<MarketToken[]> {
        const tokens = (await this.marketConfig(market))?.supported_tokens ?? []
        return tokens.map((token) => ({
            tokenContract: Name.from(token.token_contract),
            symbol: Asset.Symbol.from(token.token_symbol),
        }))
    }

    // Every supported token gets a row; a token the owner never deposited reads zero.
    async getMarketDeposits(
        owner: NameType,
        market: NameType = DEFAULT_MARKET_ACCOUNT
    ): Promise<MarketDeposit[]> {
        const account = Name.from(market)
        const holder = Name.from(owner)
        const [tokens, {rows}] = await Promise.all([
            this.getMarketTokens(account),
            this.client.v1.chain.get_table_rows({
                code: account,
                table: 'balances',
                scope: account,
                lower_bound: holder,
                upper_bound: holder,
                limit: 1,
                json: true,
            }),
        ])
        const held: Asset[] = (rows[0]?.quantities ?? []).map((q: string) => Asset.from(q))
        return tokens.map((token) => ({
            owner: holder,
            tokenContract: token.tokenContract,
            balance:
                held.find((asset) => asset.symbol.equals(token.symbol)) ??
                Asset.fromUnits(0, token.symbol),
        }))
    }
}
