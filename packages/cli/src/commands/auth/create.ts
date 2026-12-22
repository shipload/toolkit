import {type API, PermissionLevel, type PublicKeyType} from '@wharfkit/antelope'
import {Command} from 'commander'
import {chain, client} from '../../lib/client'
import {ConfigError, findConfigFile} from '../../lib/config'
import {writeConfigKeys} from '../../lib/config-write'
import {buildSigningLink} from '../../lib/auth/signing-link'
import {loadOrCreateKey} from '../../lib/auth/keyfile'
import {EOSIO_AUTH_ABI} from '../../lib/auth/actions'
import {planPermissionLink} from '../../lib/auth/plan'
import {
    planTradingTier,
    TRADING_PERMISSION,
    tradingLinks,
    tradingOffer,
    tradingWarning,
} from '../../lib/auth/trading'
import {type ActionNamesLookup, gamePermission} from '../sandbox/guard'

async function tryGetAccount(actor: string): Promise<API.v1.AccountObject | undefined> {
    try {
        return await client.v1.chain.get_account(actor)
    } catch {
        return undefined
    }
}

function abiLookup(account: string) {
    return account === 'eosio' ? EOSIO_AUTH_ABI : undefined
}

export async function planGameTier(args: {
    actor: string
    contract: string
    pubkey: PublicKeyType
    account: API.v1.AccountObject | undefined
    authorization: PermissionLevel[]
    lookup?: ActionNamesLookup
}) {
    const permission = await gamePermission(args.contract, args.lookup)
    const plan = planPermissionLink({...args, permission, parent: 'active'})
    const configUpdates: Record<string, string> = {server_permission: permission}
    return {permission, plan, configUpdates}
}

export async function planFirstSetup(args: {
    actor: string
    contracts: {gameContract: string; platformContract: string; atomicAssetsContract: string}
    pubkey: PublicKeyType
    account: API.v1.AccountObject | undefined
    authorization: PermissionLevel[]
    trading: boolean
    lookup?: ActionNamesLookup
}) {
    const game = await planGameTier({...args, contract: args.contracts.gameContract})
    const actions = [game.plan.updateAuth, game.plan.linkAuth].filter((a) => a !== undefined)
    const messages = [...game.plan.messages]
    const configUpdates = {...game.configUpdates}
    if (args.trading) {
        const trading = planTradingTier({...args, links: tradingLinks(args.contracts)})
        actions.push(...trading.actions)
        messages.push(...trading.messages)
        configUpdates.trading_permission = TRADING_PERMISSION
    }
    return {permission: game.permission, actions, messages, configUpdates}
}

export function register(parent: Command): void {
    const cmd = new Command('create')
        .description('Generate a restricted signing key linked to the game contract')
        .addHelpText(
            'before',
            'Precondition: config.ini has an `actor` set (run `shiploadcli init` first if not).\n' +
                'A player who puts their own full-permission key in config can skip this.\n'
        )
        .argument('[actor]', 'account to create the key for, if config.ini does not have one yet')
        .option(
            '--trading',
            'also opt in the trading tier in the same signing link; see `auth link trading`'
        )
        .addHelpText(
            'after',
            '\nExamples:\n  shiploadcli auth create\n  shiploadcli auth create --trading\n'
        )
        .action(async (actorArg: string | undefined, opts: {trading?: boolean}) => {
            const {fileData, source} = findConfigFile()
            const actor = actorArg ?? fileData.actor
            if (!actor) {
                throw new ConfigError(
                    `No actor to create a key for. Pass one as an argument, or set 'actor' in ${source}.`
                )
            }
            const contracts = {
                gameContract: fileData.gameContract ?? 'eon.shipload',
                platformContract: fileData.platformContract ?? 'nex.shipload',
                atomicAssetsContract: fileData.atomicAssets ?? 'atomicassets',
            }
            const trading = Boolean(opts.trading)

            const {key, path, reused} = loadOrCreateKey(actor)
            const pubkey = key.toPublic()
            console.log(
                reused
                    ? `Reusing the existing signing key at ${path}.`
                    : `Generated a new signing key at ${path} (mode 0600).`
            )
            console.log(`Public key: ${pubkey}`)
            console.log()

            const account = await tryGetAccount(actor)
            const authorization = [PermissionLevel.from(`${actor}@active`)]
            const {permission, actions, messages, configUpdates} = await planFirstSetup({
                actor,
                contracts,
                pubkey,
                account,
                authorization,
                trading,
            })
            for (const message of messages) console.log(message)

            if (actions.length > 0) {
                const {url, summary} = await buildSigningLink(
                    chain.id.toString(),
                    actions,
                    abiLookup,
                    {gameContract: contracts.gameContract, override: fileData.webappUrl}
                )
                console.log()
                if (trading) {
                    for (const line of tradingWarning(actor)) console.log(line)
                    console.log()
                }
                console.log('Sign this with your wallet to finish setup:')
                console.log()
                console.log(url)
                console.log()
                for (const line of summary) console.log(line)
            }

            if (!fileData.actor) configUpdates.actor = actor
            writeConfigKeys(source, configUpdates)
            console.log()
            console.log(`Wrote server_permission = ${permission} to ${source}.`)
            if (trading) {
                console.log(`Wrote trading_permission = ${TRADING_PERMISSION} to ${source}.`)
            } else if (!fileData.tradingPermission) {
                console.log()
                for (const line of tradingOffer(actor)) console.log(line)
            }
        })
    parent.addCommand(cmd)
}
