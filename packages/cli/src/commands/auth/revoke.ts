import {type API, PermissionLevel, type Action} from '@wharfkit/antelope'
import {Command} from 'commander'
import {chain, client} from '../../lib/client'
import {loadConfig} from '../../lib/config'
import {ValidationError} from '../../lib/validate'
import {writeConfigKeys} from '../../lib/config-write'
import {
    buildDeleteAuth,
    buildUnlinkAuth,
    buildUpdateAuth,
    EOSIO_AUTH_ABI,
} from '../../lib/auth/actions'
import {isAuthorityEmpty, removeKeyFromAuthority} from '../../lib/auth/authority'
import {hasKeyFile, readKeyFile} from '../../lib/auth/keyfile'
import {buildSigningLink} from '../../lib/auth/signing-link'
import {planTradingRevoke, tradingLinks} from '../../lib/auth/trading'
import {type ActionNamesLookup, gamePermission} from '../sandbox/guard'

function abiLookup(account: string) {
    return account === 'eosio' ? EOSIO_AUTH_ABI : undefined
}

export async function planGameTierRevoke(
    account: API.v1.AccountObject,
    actor: string,
    contract: string,
    ourKey: string,
    authorization: PermissionLevel[],
    lookup?: ActionNamesLookup
): Promise<{actions: Action[]; messages: string[]}> {
    const messages: string[] = []
    const permission = await gamePermission(contract, lookup)
    const perm = account.permissions.find(
        (p: API.v1.AccountPermission) => String(p.perm_name) === permission
    )
    if (!perm) {
        messages.push(`Permission '${permission}' does not exist; nothing to revoke.`)
        return {actions: [], messages}
    }
    const reduced = removeKeyFromAuthority(perm.required_auth, ourKey)
    if (reduced.keys.length === perm.required_auth.keys.length) {
        messages.push(`Our key is not in '${permission}'; nothing to remove.`)
        return {actions: [], messages}
    }
    if (isAuthorityEmpty(reduced)) {
        return {
            actions: [
                buildUnlinkAuth({account: actor, code: contract, type: ''}, authorization),
                buildDeleteAuth({account: actor, permission}, authorization),
            ],
            messages,
        }
    }
    return {
        actions: [
            buildUpdateAuth(
                {account: actor, permission, parent: perm.parent, auth: reduced},
                authorization
            ),
        ],
        messages,
    }
}

function planPlatformTierRevoke(
    account: API.v1.AccountObject,
    actor: string,
    contract: string,
    authorization: PermissionLevel[]
): {actions: Action[]; messages: string[]} {
    const messages: string[] = []
    const perm = account.permissions.find(
        (p: API.v1.AccountPermission) => String(p.perm_name) === 'shipload.nex'
    )
    if (!perm) {
        messages.push("Permission 'shipload.nex' does not exist; nothing to revoke.")
        return {actions: [], messages}
    }
    return {
        actions: [
            buildUnlinkAuth({account: actor, code: contract, type: ''}, authorization),
            buildDeleteAuth({account: actor, permission: 'shipload.nex'}, authorization),
        ],
        messages,
    }
}

export function register(parent: Command): void {
    const cmd = new Command('revoke')
        .description(
            "Remove this CLI's restricted permissions, keeping the local key file; name `trading` to remove only that tier"
        )
        .addHelpText('before', 'Precondition: `shiploadcli auth create` has run at least once.\n')
        .addHelpText(
            'after',
            '\nExamples:\n  shiploadcli auth revoke          (game, platform and trading)\n  shiploadcli auth revoke trading  (trading only; play keeps working)\n'
        )
        .argument('[tier]', 'trading, to remove only the trading tier')
        .action(async (tier: string | undefined) => {
            if (tier !== undefined && tier !== 'trading') {
                throw new ValidationError(
                    `Unknown tier '${tier}'.`,
                    'shiploadcli auth revoke trading, or shiploadcli auth revoke for every tier'
                )
            }
            const tradingOnly = tier === 'trading'
            const config = loadConfig()
            const account = await client.v1.chain.get_account(config.actor)
            const authorization = [PermissionLevel.from(`${config.actor}@active`)]

            const plans = [
                planTradingRevoke(account, config.actor, authorization, tradingLinks(config)),
            ]
            if (!tradingOnly) {
                if (hasKeyFile(config.actor)) {
                    const ourKey = String(readKeyFile(config.actor).toPublic())
                    plans.push(
                        await planGameTierRevoke(
                            account,
                            config.actor,
                            config.gameContract,
                            ourKey,
                            authorization
                        )
                    )
                } else {
                    console.log(
                        `No local signing key for ${config.actor}; the game tier is left as it is.`
                    )
                }
                plans.push(
                    planPlatformTierRevoke(
                        account,
                        config.actor,
                        config.platformContract,
                        authorization
                    )
                )
            }
            for (const plan of plans) for (const message of plan.messages) console.log(message)

            const actions = plans.flatMap((plan) => plan.actions)
            if (actions.length > 0) {
                const {url, summary} = await buildSigningLink(
                    chain.id.toString(),
                    actions,
                    abiLookup,
                    {gameContract: config.gameContract, override: config.webappUrl}
                )
                console.log()
                console.log('Sign this with your wallet to finish revoking:')
                console.log()
                console.log(url)
                console.log()
                for (const line of summary) console.log(line)
            }

            const cleared = tradingOnly
                ? ['trading_permission']
                : ['trading_permission', 'platform_permission']
            writeConfigKeys(
                config.source,
                Object.fromEntries(cleared.map((key) => [key, undefined]))
            )
            console.log()
            console.log(
                `Cleared ${cleared.join(' and ')} from ${config.source}. The local key file was kept.`
            )
        })
    parent.addCommand(cmd)
}
