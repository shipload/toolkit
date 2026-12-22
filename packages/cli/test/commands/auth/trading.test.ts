import {afterAll, afterEach, beforeAll, expect, spyOn, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {type Action, API, PrivateKey} from '@wharfkit/antelope'
import {Session} from '@wharfkit/session'
import {build} from '../../../src/cli'
import {EOSIO_AUTH_ABI} from '../../../src/lib/auth/actions'
import {writeKeyFile} from '../../../src/lib/auth/keyfile'
import * as signingLink from '../../../src/lib/auth/signing-link'
import * as clientModule from '../../../src/lib/client'
import {resetCoordRegistryForTesting} from '../../../src/lib/coord-scope'
import {resetRegistryForTesting} from '../../../src/lib/entity-scope'

const ACTOR = 'agent.gm'
let dir: string
let configPath: string
let pubkey: string
const saved = {
    PLAYER_CONFIG: process.env.PLAYER_CONFIG,
    XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME,
}
const spies: {mockRestore(): void}[] = []

beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'shipload-trading-'))
    process.env.XDG_CONFIG_HOME = dir
    const key = PrivateKey.generate('K1')
    writeKeyFile(ACTOR, key)
    pubkey = String(key.toPublic())
    configPath = join(dir, 'config.ini')
    process.env.PLAYER_CONFIG = configPath
})

afterAll(() => {
    for (const [name, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[name]
        else process.env[name] = value
    }
    rmSync(dir, {recursive: true, force: true})
})

afterEach(() => {
    while (spies.length) spies.pop()?.mockRestore()
})

function writeConfig(lines: string[]) {
    writeFileSync(
        configPath,
        [`actor = ${ACTOR}`, 'server_permission = shipload', ...lines, ''].join('\n')
    )
}

function permission(name: string, links: {account: string; action?: string}[], parent = 'active') {
    return {
        perm_name: name,
        parent,
        required_auth: {threshold: 1, keys: [{key: pubkey, weight: 1}], accounts: [], waits: []},
        linked_actions: links,
    }
}

function account(perms: ReturnType<typeof permission>[]): API.v1.AccountObject {
    return API.v1.AccountObject.from({
        account_name: ACTOR,
        head_block_num: 1,
        head_block_time: '2026-01-01T00:00:00',
        privileged: false,
        last_code_update: '1970-01-01T00:00:00',
        created: '2026-01-01T00:00:00',
        ram_quota: 0,
        net_weight: 0,
        cpu_weight: 0,
        net_limit: {used: 0, available: 0, max: 0},
        cpu_limit: {used: 0, available: 0, max: 0},
        ram_usage: 0,
        permissions: [
            {
                perm_name: 'active',
                parent: 'owner',
                required_auth: {threshold: 1, keys: [], accounts: [], waits: []},
            },
            ...perms,
        ],
        total_resources: null,
        self_delegated_bandwidth: null,
        refund_request: null,
        voter_info: null,
    })
}

const ALL_TRADING = [
    ...[
        'announcesale',
        'announceauct',
        'assertsale',
        'purchasesale',
        'assertauct',
        'auctionbid',
        'cancelsale',
        'cancelauct',
        'auctclaimbuy',
        'auctclaimsel',
        'withdraw',
    ].map((action) => ({account: 'atomicmarket', action})),
    ...['setlastpayer', 'createoffer', 'transfer'].map((action) => ({
        account: 'atomicassets',
        action,
    })),
    {account: 'eosio.token', action: 'transfer'},
    {account: 'core.vaulta', action: 'transfer'},
    {account: 'nex.shipload', action: 'wrapcargo'},
    {account: 'nex.shipload', action: 'wrapentity'},
]

function capture(chainAccount: API.v1.AccountObject) {
    spies.push(spyOn(clientModule.client.v1.chain, 'get_account').mockResolvedValue(chainAccount))
    const handoff = spyOn(signingLink, 'buildSigningLink').mockResolvedValue({
        url: 'https://example.test/sign',
        summary: [],
    })
    spies.push(handoff)
    const logs: string[] = []
    spies.push(
        spyOn(console, 'log').mockImplementation((...parts) => {
            logs.push(parts.join(' '))
        })
    )
    return {logs, signed: () => (handoff.mock.calls[0]?.[1] ?? []) as Action[]}
}

function decoded(action: Action) {
    return action.decodeData(EOSIO_AUTH_ABI) as unknown as Record<string, unknown>
}

function run(args: string[]) {
    resetRegistryForTesting()
    resetCoordRegistryForTesting()
    return build().parseAsync(args, {from: 'user'})
}

test('auth link trading creates shipload.mkt under active, links every named action and writes config', async () => {
    writeConfig([])
    const {logs, signed} = capture(account([permission('shipload', [{account: 'eon.shipload'}])]))
    await run(['auth', 'link', 'trading'])
    const actions = signed()
    expect(String(actions[0].name)).toBe('updateauth')
    expect(String(decoded(actions[0]).permission)).toBe('shipload.mkt')
    expect(String(decoded(actions[0]).parent)).toBe('active')
    const links = actions.slice(1).map((a) => {
        const data = decoded(a)
        return `${data.code}::${data.type}->${data.requirement}`
    })
    expect(links).toEqual(ALL_TRADING.map((l) => `${l.account}::${l.action}->shipload.mkt`))
    expect(actions.every((a) => a.authorization.map(String).join() === `${ACTOR}@active`)).toBe(
        true
    )
    const out = logs.join('\n')
    expect(out).toContain('can spend every token on agent.gm')
    expect(out).toContain('dedicated account')
    expect(readFileSync(configPath, 'utf8')).toContain('trading_permission = shipload.mkt')
})

test('auth link trading links only what is missing when the tier is half set up', async () => {
    writeConfig([])
    const {signed} = capture(account([permission('shipload.mkt', ALL_TRADING.slice(0, 16))]))
    await run(['auth', 'link', 'trading'])
    expect(signed().map((a) => String(decoded(a).type))).toEqual(['wrapcargo', 'wrapentity'])
})

test('auth status names the trading links that are missing', async () => {
    writeConfig(['trading_permission = shipload.mkt'])
    const {logs} = capture(account([permission('shipload.mkt', ALL_TRADING.slice(2))]))
    await run(['auth', 'status'])
    const out = logs.join('\n')
    expect(out).toContain('shipload.mkt: exists, parent active')
    expect(out).toContain('shipload.mkt: holds our local signing key')
    expect(out).toContain(
        'shipload.mkt: 2 of 18 trading actions not linked: atomicmarket::announcesale, atomicmarket::announceauct'
    )
})

test('auth revoke trading unlinks each action, deletes shipload.mkt and keeps the play tiers', async () => {
    writeConfig(['platform_permission = shipload.nex', 'trading_permission = shipload.mkt'])
    const {signed} = capture(
        account([
            permission('shipload', [{account: 'eon.shipload'}]),
            permission('shipload.mkt', ALL_TRADING),
        ])
    )
    await run(['auth', 'revoke', 'trading'])
    const actions = signed()
    expect(actions.slice(0, -1).every((a) => String(a.name) === 'unlinkauth')).toBe(true)
    expect(actions).toHaveLength(19)
    expect(String(actions.at(-1)?.name)).toBe('deleteauth')
    expect(String(decoded(actions.at(-1) as Action).permission)).toBe('shipload.mkt')
    const config = readFileSync(configPath, 'utf8')
    expect(config).not.toContain('trading_permission')
    expect(config).toContain('platform_permission = shipload.nex')
})

test('bare auth revoke removes the trading, game and platform tiers', async () => {
    writeConfig(['platform_permission = shipload.nex', 'trading_permission = shipload.mkt'])
    const {signed} = capture(
        account([
            permission('shipload', [{account: 'eon.shipload'}]),
            permission('shipload.nex', [{account: 'nex.shipload'}]),
            permission('shipload.mkt', ALL_TRADING),
        ])
    )
    await run(['auth', 'revoke'])
    const deleted = signed()
        .filter((a) => String(a.name) === 'deleteauth')
        .map((a) => String(decoded(a).permission))
    expect(deleted).toEqual(['shipload.mkt', 'shipload', 'shipload.nex'])
    const config = readFileSync(configPath, 'utf8')
    expect(config).not.toContain('trading_permission')
    expect(config).not.toContain('platform_permission')
})

test('nft unwrap signs without the wallet on a key with the trading tier', async () => {
    writeConfig(['trading_permission = shipload.mkt'])
    const {signed} = capture(account([]))
    const sent: Action[][] = []
    spies.push(
        spyOn(Session.prototype, 'transact').mockImplementation(async (args) => {
            sent.push((args as {actions: Action[]}).actions)
            return {response: {transaction_id: 'abc', processed: {action_traces: []}}} as never
        })
    )
    await run(['nft', 'unwrap', '1099511700123', '6'])
    expect(signed()).toHaveLength(0)
    expect(
        sent[0].map((a) => `${a.account}::${a.name} ${a.authorization.map(String).join()}`)
    ).toEqual([
        'atomicassets::transfer agent.gm@shipload.mkt',
        'eon.shipload::placecargo agent.gm@shipload',
    ])
})

test('nft unwrap falls back to a signing link without the trading tier', async () => {
    writeConfig([])
    const {signed} = capture(account([]))
    await run(['nft', 'unwrap', '1099511700123', '6'])
    expect(signed().map((a) => a.authorization.map(String).join())).toEqual([
        'agent.gm@active',
        'agent.gm@active',
    ])
})
