import type {API, Action, PermissionLevel, PublicKeyType} from "@wharfkit/antelope";
import {buildDeleteAuth, buildLinkAuth, buildUnlinkAuth, buildUpdateAuth} from "./actions";
import {authorityHasKey, mergeKeyIntoAuthority} from "./authority";

export const TRADING_PERMISSION = "shipload.mkt";
export const MARKET_CONTRACT = "atomicmarket";

const MARKET_ACTIONS = [
	"announcesale",
	"announceauct",
	"assertsale",
	"purchasesale",
	"assertauct",
	"auctionbid",
	"cancelsale",
	"cancelauct",
	"auctclaimbuy",
	"auctclaimsel",
	"withdraw",
];

export interface NamedLink {
	code: string;
	action: string;
}

export function tradingLinks(contracts: {atomicAssetsContract: string; platformContract: string}): NamedLink[] {
	return [
		...MARKET_ACTIONS.map((action) => ({code: MARKET_CONTRACT, action})),
		...["setlastpayer", "createoffer", "transfer"].map((action) => ({code: contracts.atomicAssetsContract, action})),
		{code: "eosio.token", action: "transfer"},
		{code: "core.vaulta", action: "transfer"},
		{code: contracts.platformContract, action: "wrapcargo"},
		{code: contracts.platformContract, action: "wrapentity"},
	];
}

export function linkLabel(link: NamedLink): string {
	return `${link.code}::${link.action}`;
}

export function tradingWarning(actor: string): string[] {
	return [
		`Once signed, the key this CLI holds can spend every token on ${actor} and can wrap and send away idle, empty ships docked at a nexus.`,
		"Trade from a dedicated account that holds only the tokens and items you mean to trade.",
	];
}

export function tradingOffer(actor: string): string[] {
	return [
		"The trading tier is off. To let this key wrap, sell, buy and bid on the market as well, run `shiploadcli auth link trading` and sign its link.",
		`That key can then spend every token on ${actor}, so opt in from a dedicated account that holds only what you mean to trade.`,
	];
}

function findPermission(account: API.v1.AccountObject | undefined, name: string) {
	return account?.permissions.find((p: API.v1.AccountPermission) => String(p.perm_name) === name);
}

function linkedTo(perm: API.v1.AccountPermission | undefined, link: NamedLink): boolean {
	return (
		perm?.linked_actions?.some(
			(l: API.v1.AccountLinkedAction) =>
				String(l.account) === link.code && String(l.action ?? "") === link.action,
		) ?? false
	);
}

export interface TradingPlan {
	actions: Action[];
	messages: string[];
}

export function planTradingTier(args: {
	actor: string;
	pubkey: PublicKeyType;
	account: API.v1.AccountObject | undefined;
	authorization: PermissionLevel[];
	links: NamedLink[];
}): TradingPlan {
	const messages: string[] = [];
	const actions: Action[] = [];
	const existing = findPermission(args.account, TRADING_PERMISSION);
	if (existing && String(existing.parent) !== "active") {
		throw new Error(
			`Permission '${TRADING_PERMISSION}' sits under '${existing.parent}', not 'active'. Run \`shiploadcli auth revoke trading\`, sign it, then run this again.`,
		);
	}
	const {authority, changed} = mergeKeyIntoAuthority(existing?.required_auth, args.pubkey);
	if (changed) {
		actions.push(
			buildUpdateAuth(
				{account: args.actor, permission: TRADING_PERMISSION, parent: "active", auth: authority},
				args.authorization,
			),
		);
	} else {
		messages.push(`Permission '${TRADING_PERMISSION}' already holds this key; no updateauth needed.`);
	}
	const missing = args.links.filter((link) => !linkedTo(existing, link));
	for (const link of missing) {
		actions.push(
			buildLinkAuth(
				{account: args.actor, code: link.code, type: link.action, requirement: TRADING_PERMISSION},
				args.authorization,
			),
		);
	}
	if (missing.length === 0) messages.push(`Every trading action is already linked to '${TRADING_PERMISSION}'.`);
	return {actions, messages};
}

export function reportTradingTier(
	account: API.v1.AccountObject,
	ourKey: string | undefined,
	links: NamedLink[],
): string[] {
	const perm = findPermission(account, TRADING_PERMISSION);
	if (!perm) return [`${TRADING_PERMISSION}: missing (trading not set up; run \`shiploadcli auth link trading\`)`];
	const lines = [`${TRADING_PERMISSION}: exists, parent ${perm.parent}`];
	if (ourKey) {
		const holds = authorityHasKey(perm.required_auth, ourKey);
		lines.push(`${TRADING_PERMISSION}: ${holds ? "holds" : "does not hold"} our local signing key`);
	} else {
		lines.push(`${TRADING_PERMISSION}: no local signing key to check against`);
	}
	if (perm.linked_actions === undefined) {
		lines.push(`${TRADING_PERMISSION}: links could not be verified (nodeos did not report linked_actions)`);
		return lines;
	}
	const missing = links.filter((link) => !linkedTo(perm, link));
	if (missing.length === 0) {
		lines.push(`${TRADING_PERMISSION}: all ${links.length} trading actions linked`);
	} else {
		lines.push(`${TRADING_PERMISSION}: ${missing.length} of ${links.length} trading actions not linked: ${missing.map(linkLabel).join(", ")}`);
	}
	return lines;
}

export function planTradingRevoke(
	account: API.v1.AccountObject,
	actor: string,
	authorization: PermissionLevel[],
	links: NamedLink[],
): TradingPlan {
	const perm = findPermission(account, TRADING_PERMISSION);
	if (!perm) {
		return {actions: [], messages: [`Permission '${TRADING_PERMISSION}' does not exist; nothing to revoke.`]};
	}
	const linked = perm.linked_actions === undefined ? links : links.filter((link) => linkedTo(perm, link));
	return {
		actions: [
			...linked.map((link) => buildUnlinkAuth({account: actor, code: link.code, type: link.action}, authorization)),
			buildDeleteAuth({account: actor, permission: TRADING_PERMISSION}, authorization),
		],
		messages: [],
	};
}
