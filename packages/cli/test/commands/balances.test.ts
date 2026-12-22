import {afterEach, expect, spyOn, test} from 'bun:test'
import type {Shipload} from '@shipload/sdk'
import {Asset, Name} from '@wharfkit/antelope'
import {build} from '../../src/cli'
import * as client from '../../src/lib/client'
import * as config from '../../src/lib/config'
import {resetRegistryForTesting} from '../../src/lib/entity-scope'
import {resetCoordRegistryForTesting} from '../../src/lib/coord-scope'

const EOS = {tokenContract: Name.from('eosio.token'), symbol: Asset.Symbol.from('4,EOS')}
const A = {tokenContract: Name.from('core.vaulta'), symbol: Asset.Symbol.from('4,A')}
const SCRAP = {tokenContract: Name.from('scrap.gm'), symbol: Asset.Symbol.from('0,SCRAP')}

const spies: {mockRestore(): void}[] = []
const walletReads: string[] = []

function stub(opts: {game?: string[]; ready?: bigint[]} = {}) {
    const wallet: Record<string, string> = {
        'eosio.token': '8.0000 EOS',
        'core.vaulta': '980.0000 A',
    }
    const shipload = {
        balances: {
            getDepositConfig: async () => SCRAP,
            getMarketTokens: async () => [EOS, A],
            getMarketDeposits: async (owner: string) => [
                {
                    owner: Name.from(owner),
                    tokenContract: EOS.tokenContract,
                    balance: Asset.from('0.0000 EOS'),
                },
                {
                    owner: Name.from(owner),
                    tokenContract: A.tokenContract,
                    balance: Asset.from('1.5000 A'),
                },
            ],
            getPlatformBalances: async (owner: string) =>
                (opts.game ?? []).map((balance) => ({
                    owner: Name.from(owner),
                    tokenContract: SCRAP.tokenContract,
                    balance: Asset.from(balance),
                })),
            getWalletBalance: async (account: string, contract: Name) => {
                walletReads.push(`${account}@${contract}`)
                const held = wallet[String(contract)]
                return held
                    ? {
                          account: Name.from(account),
                          tokenContract: contract,
                          balance: Asset.from(held),
                      }
                    : null
            },
        },
        shares: {
            getShares: async () => ({
                epoch: 1,
                shares: (opts.ready ?? []).map((ready, i) => ({x: i, y: i, ready})),
            }),
        },
    } as unknown as Shipload
    spies.push(spyOn(config, 'assertPlayerConfigExists').mockImplementation(() => {}))
    spies.push(spyOn(client, 'getShipload').mockResolvedValue(shipload))
    const logs: string[] = []
    spies.push(
        spyOn(console, 'log').mockImplementation((...parts) => {
            logs.push(parts.join(' '))
        })
    )
    return logs
}

function program() {
    resetRegistryForTesting()
    resetCoordRegistryForTesting()
    return build()
}

afterEach(() => {
    while (spies.length) spies.pop()?.mockRestore()
    walletReads.length = 0
})

test('balances --json reports wallet, market deposit, game balance and SCRAP ready', async () => {
    const logs = stub({game: ['90 SCRAP'], ready: [12n, 0n, 3n]})
    await program().parseAsync(['balances', 'agent.gm', '--json'], {from: 'user'})
    const body = JSON.parse(logs.at(-1) ?? '')
    expect(body).toEqual({
        account: 'agent.gm',
        wallet: [
            {token_contract: 'eosio.token', balance: '8.0000 EOS'},
            {token_contract: 'core.vaulta', balance: '980.0000 A'},
            {token_contract: 'scrap.gm', balance: '0 SCRAP'},
        ],
        market_deposit: [
            {token_contract: 'eosio.token', balance: '0.0000 EOS'},
            {token_contract: 'core.vaulta', balance: '1.5000 A'},
        ],
        game: [{token_contract: 'scrap.gm', balance: '90 SCRAP'}],
        ready_to_collect: {balance: '15 SCRAP', worlds: 2, command: 'shiploadcli collect'},
    })
    expect(walletReads).toEqual([
        'agent.gm@eosio.token',
        'agent.gm@core.vaulta',
        'agent.gm@scrap.gm',
    ])
})

test('balances prints each section and reads zero for an unopened game balance', async () => {
    const logs = stub()
    await program().parseAsync(['balances', 'agent.gm'], {from: 'user'})
    const out = logs.join('\n')
    expect(out).toContain('Balances for agent.gm')
    expect(out).toContain('980.0000 A  core.vaulta')
    expect(out).toContain('AtomicMarket deposit')
    expect(out).toContain('Game balance (pays the Crate when wrapping)\n  0 SCRAP  scrap.gm')
    expect(out).toContain('SCRAP ready to collect\n  none')
})
