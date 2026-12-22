import { decodeWindowReceipt, type Projectable, schedule, ServerTypes } from "@shipload/sdk";
import { type ABI, Bytes, PermissionLevel, PrivateKey, type PublicKey } from "@wharfkit/antelope";
import {
	Action,
	type AnyAction,
	Session,
	type TransactArgs,
	type TransactOptions,
} from "@wharfkit/session";
import { WalletPluginPrivateKey } from "@wharfkit/wallet-plugin-privatekey";
import { chain, client, platform, server } from "./client";
import { buildSigningLink } from "./auth/signing-link";
import { withChainAbi } from "./auth/chain-abi";
import { hasKeyFile, keyFilePath, readKeyFile } from "./auth/keyfile";
import { linkLabel, tradingLinks } from "./auth/trading";
import { unicoveTransactionUrl } from "./unicove";
import { resourceProviderPlugin, withJsonContentType } from "./resources";
import { ConfigError, loadConfig, type PlayerConfig } from "./config";
import { extractChainError, printError } from "./errors";
import {
	formatCancelResults,
	formatDuration,
	formatResolveAllResults,
	formatResolveResults,
	formatWindowReceipt,
} from "./format";
import { getEntitySnapshot } from "./snapshot";
import { decodeTaskHolders, memoizeTaskHolder } from "./task-receipts";
import type { ProposeOptions } from "./msig/options";
import { proposeTransaction } from "./msig/propose";

let cachedActor: string | null = null;
let cachedPublicKey: PublicKey | null = null;
const cachedSessionsByPermission = new Map<string, Session>();

function resolveSigningKey(config: PlayerConfig): PrivateKey {
	if (config.privateKey) return PrivateKey.from(config.privateKey);
	if (hasKeyFile(config.actor)) return readKeyFile(config.actor);
	throw new ConfigError(
		`No private_key in ${config.source} and no key file at ${keyFilePath(config.actor)}; run \`shiploadcli auth create\`.`,
	);
}

function sessionForPermission(permission: string): Session {
	let session = cachedSessionsByPermission.get(permission);
	if (session) return session;
	const config = loadConfig();
	const key = resolveSigningKey(config);
	if (!cachedActor) {
		cachedActor = config.actor;
		cachedPublicKey = key.toPublic();
	}
	const provider = resourceProviderPlugin(chain.id.toString(), config.resourcesUrl);
	session = new Session(
		{
			chain,
			actor: config.actor,
			permission,
			walletPlugin: new WalletPluginPrivateKey(String(key)),
		},
		{ fetch: withJsonContentType(fetch), transactPlugins: [provider] },
	);
	cachedSessionsByPermission.set(permission, session);
	return session;
}

export function getSession(): Session {
	return sessionForPermission(loadConfig().permission);
}

export function getAccountName(): string {
	getSession();
	return cachedActor as string;
}

export function getPublicKey(): PublicKey {
	getSession();
	return cachedPublicKey as PublicKey;
}

const TASK_RESULT_ACTIONS = [
	"travel",
	"grouptravel",
	"contribute",
	"load",
	"unload",
	"recharge",
	"gather",
	"craft",
	"blend",
	"warp",
	"wrap",
	"addmodule",
	"swapmodule",
	"depotstore",
    "arminstall",
    "armremove",
	"rmmodule",
	"claimcraft",
	"upgrade",
];
const DEPLOY_ACTIONS = ["deploy"];
const CLAIM_ACTIONS = ["claimplot"];
const RESOLVE_ACTIONS = ["resolve", "sbresolve"];
const RESOLVEALL_ACTIONS = ["resolveall"];
const CANCEL_ACTIONS = ["cancel"];

function getActions(args: TransactArgs): (Action | AnyAction)[] {
	if (args.action) return [args.action];
	if (args.actions) return args.actions;
	return [];
}

function getActionName(action: Action | AnyAction): string {
	if (action instanceof Action) {
		return action.name.toString();
	}
	return String(action.name);
}

function getActionAccount(action: Action | AnyAction): string {
	if (action instanceof Action) {
		return action.account.toString();
	}
	return String(action.account);
}

function withAuthorization(action: Action | AnyAction, authorization: PermissionLevel[]): Action | AnyAction {
	const data = action.data as { hexString?: string } | undefined;
	if (typeof data?.hexString === "string") {
		return Action.from({
			account: String(action.account),
			name: String(action.name),
			authorization,
			data: Bytes.from(data.hexString),
		});
	}
	return { ...action, authorization };
}

function isFullKeyPermission(permission: string): boolean {
	return permission === "active" || permission === "owner";
}

type SigningDecision =
	| { kind: "direct" }
	| { kind: "restricted"; actions: (Action | AnyAction)[] }
	| { kind: "link" };

function tierFor(
	config: PlayerConfig,
	trading: Set<string> | undefined,
	action: Action | AnyAction,
): string | undefined {
	const account = getActionAccount(action);
	const name = getActionName(action);
	if (account === config.platformContract && name === "contribute") return undefined;
	if (trading?.has(`${account}::${name}`)) return config.tradingPermission;
	if (account === config.gameContract) return config.permission;
	if (account === config.platformContract && name !== "wrapcargo" && name !== "wrapentity") return config.platformPermission;
	return undefined;
}

/** Signs each action under the tier linked to its (contract, action), or hands the whole transaction to a signing link. */
export function decideSigning(config: PlayerConfig, actions: (Action | AnyAction)[]): SigningDecision {
	if (isFullKeyPermission(config.permission)) return { kind: "direct" };
	const trading = config.tradingPermission ? new Set(tradingLinks(config).map(linkLabel)) : undefined;
	const routed: (Action | AnyAction)[] = [];
	for (const action of actions) {
		const permission = tierFor(config, trading, action);
		if (!permission) return { kind: "link" };
		routed.push(withAuthorization(action, [PermissionLevel.from(`${config.actor}@${permission}`)]));
	}
	return { kind: "restricted", actions: routed };
}

function abiLookup(account: string): ABI | undefined {
	if (account === server.account.toString()) return server.abi;
	if (account === platform.account.toString()) return platform.abi;
	return undefined;
}

async function formatTaskAddition(
	entityType: string,
	entityId: bigint,
	addedCount: number,
	snapshots: Map<string, unknown>,
	getHolder: (id: bigint) => ReturnType<typeof getEntitySnapshot>,
): Promise<string> {
	const taskWord = addedCount === 1 ? "task" : "tasks";
	try {
		const snap = await getHolder(entityId);
		snapshots.set(String(entityId), snap);
		const projectable = snap as unknown as Projectable;
		const totalTasks = schedule.orderedTasks(projectable).length;
		const totalWord = totalTasks === 1 ? "task" : "tasks";
		const remaining = schedule.scheduleRemaining(projectable, new Date());
		const tail = remaining > 0 ? ` · ends in ${formatDuration(remaining)}` : "";
		return `${entityType} ${entityId}: queued ${addedCount} ${taskWord} (${totalTasks} ${totalWord} in queue${tail})`;
	} catch {
		return `${entityType} ${entityId}: queued ${addedCount} ${taskWord}`;
	}
}

async function formatActionResult(
	actionName: string,
	returnData: unknown,
	snapshots: Map<string, unknown>,
	getHolder: (id: bigint) => ReturnType<typeof getEntitySnapshot>,
): Promise<string | null> {
	if (TASK_RESULT_ACTIONS.includes(actionName)) {
		const holders = decodeTaskHolders(returnData);
		const lines = await Promise.all(
			holders.map((holder) =>
				formatTaskAddition(holder.type, holder.id, holder.count, snapshots, getHolder),
			),
		);
		return lines.length > 0 ? lines.join("\n") : null;
	}
	if (DEPLOY_ACTIONS.includes(actionName)) {
		const results = ServerTypes.task_results.from(returnData);
		const lines = results.entities.map(
			(e) => `Deployed ${e.entity_type.toString()} ${e.entity_id.toString()}.`,
		);
		return lines.length > 0 ? lines.join("\n") : null;
	}
	if (CLAIM_ACTIONS.includes(actionName)) {
		const results = ServerTypes.task_results.from(returnData);
		const lines = results.entities.map(
			(e) => `Claimed ${e.entity_type.toString()} ${e.entity_id.toString()}.`,
		);
		return lines.length > 0 ? lines.join("\n") : null;
	}
	if (RESOLVE_ACTIONS.includes(actionName)) {
		const results = ServerTypes.resolve_results.from(returnData);
		return formatResolveResults(results);
	}
	if (RESOLVEALL_ACTIONS.includes(actionName)) {
		const results = ServerTypes.resolveall_results.from(returnData);
		return formatResolveAllResults(results);
	}
	if (CANCEL_ACTIONS.includes(actionName)) {
		const results = ServerTypes.cancel_results.from(returnData);
		return formatCancelResults(results);
	}
	if (actionName === "sbspawn") {
		return `Spawned entity ${String(returnData)}.`;
	}
	if (actionName === "craftjob" || actionName === "buildjob") {
		return formatWindowReceipt(decodeWindowReceipt(returnData), new Date());
	}
	return null;
}

export interface TransactResult {
	status: "submitted" | "refused" | "handed-off";
	txid: string;
	snapshots: Map<string, unknown>;
	signingLink?: { url: string; summary: string[] };
	traces?: unknown[];
}

export interface SessionLike {
	transact: (
		args: TransactArgs,
		options?: TransactOptions & { description?: string },
	) => Promise<{
		response?: {
			transaction_id?: string;
			processed?: { action_traces?: { return_value_data?: unknown }[] };
		};
	}>;
}

export async function performTransact(
	sessionLike: SessionLike,
	args: TransactArgs,
	options?: TransactOptions & { description?: string; quiet?: boolean; resolveUpgrade?: {entityId: bigint; itemId: number; name: string} },
): Promise<TransactResult> {
	const snapshots = new Map<string, unknown>();
	const getHolder = memoizeTaskHolder(getEntitySnapshot);
	const {resolveUpgrade, quiet, ...sessionOptions} = options ?? {};
	const result = await sessionLike.transact(args, { awaitIrreversible: true, ...sessionOptions });
	const txid = result.response?.transaction_id;
	const traces = result.response?.processed?.action_traces;
	if (quiet) return { status: "submitted", txid: String(txid), snapshots, traces };

	if (options?.description) {
		console.log(options.description);
		if (options.description.includes("\n")) {
			console.log();
		}
	}

	const actions = getActions(args);
	const actionTraces = traces || [];

	for (let i = 0; i < actions.length; i++) {
		const actionName = getActionName(actions[i]);
		const trace = actionTraces[i];
		const returnData = trace?.return_value_data;

		if (returnData) {
			let formatted = await formatActionResult(actionName, returnData, snapshots, getHolder);
			if (actionName === "resolve" && resolveUpgrade) {
				try {
					const entity = await getEntitySnapshot(resolveUpgrade.entityId);
					if (entity.item_id === resolveUpgrade.itemId) {
						const applied = `Applied new hull: ${resolveUpgrade.name}`;
						formatted = formatted === "No tasks resolved" ? applied : `${formatted}\n${applied}`;
					}
				} catch {}
			}
			if (formatted) {
				console.log(formatted);
			}
		}
	}

	if (actions.some((action) => getActionName(action) === "craftjob")) {
		console.log("Collect output after the job finishes: shiploadcli ship <id> claimcraft <job>");
	}
	console.log();
	const url = unicoveTransactionUrl(chain.id.toString(), String(txid));
	if (url) console.log(url);
	return { status: "submitted", txid: String(txid), snapshots, traces };
}

export function signingHandoffLines(description: string | undefined, url: string, summary: string[]): string[] {
	return [
		...(description ? [description] : []),
		"",
		"This needs a signature this CLI's restricted key cannot provide. It takes effect once you sign it with your wallet:",
		"",
		url,
		"",
		...summary,
	];
}

export async function transact(
	args: TransactArgs,
	options?: TransactOptions & {
		description?: string;
		errorHint?: (msg: string) => string | undefined | Promise<string | undefined>;
		propose?: ProposeOptions | null;
		quiet?: boolean;
		resolveUpgrade?: {entityId: bigint; itemId: number; name: string};
	},
): Promise<TransactResult> {
	try {
		if (options?.propose) {
			if (options.description) console.log(options.description);
			const result = await proposeTransaction(getSession(), args, options.propose);
			return { status: "submitted", txid: result.txid, snapshots: new Map() };
		}
		const config = loadConfig();
		const actions = getActions(args);
		const decision = actions.length > 0 ? decideSigning(config, actions) : { kind: "direct" as const };
		if (decision.kind === "link") {
			const authorization = [PermissionLevel.from(`${config.actor}@active`)];
			const linked = actions.map((action) => withAuthorization(action, authorization));
			const { url, summary } = await buildSigningLink(
				chain.id.toString(),
				linked,
				withChainAbi(abiLookup),
				{ gameContract: config.gameContract, override: config.webappUrl },
			);
			if (!options?.quiet) {
				for (const line of signingHandoffLines(options?.description, url, summary)) console.log(line);
			}
			return { status: "handed-off", txid: "", snapshots: new Map(), signingLink: { url, summary } };
		}
		if (decision.kind === "restricted") {
			return await performTransact(getSession(), { ...args, action: undefined, actions: decision.actions }, options);
		}
		return await performTransact(getSession(), args, options);
	} catch (err) {
		const exitCode = printError(err);
		if (options?.errorHint) {
			const hint = await options.errorHint(extractChainError(err));
			if (hint) console.error(`Context: ${hint}`);
		}
		process.exitCode = exitCode;
		return { status: "refused", txid: "", snapshots: new Map() };
	}
}

export async function transactStrict(
	args: TransactArgs,
	options?: TransactOptions & { description?: string },
): Promise<TransactResult> {
	try {
		return await performTransact(getSession(), args, options);
	} catch (err) {
		throw new Error(extractChainError(err));
	}
}

export { chain, client };
