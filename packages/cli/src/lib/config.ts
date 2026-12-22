import { existsSync, readFileSync } from "node:fs";
import { homedir, platform } from "node:os";
import { join, resolve } from "node:path";
import { parse as parseIni } from "ini";
import { ALL_ENTITY_TYPES, type EntityTypeName } from "./args";

export class ConfigError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "ConfigError";
	}
}

export type TrackSortMode = "type+id" | "status" | "eta" | "name";
export type TrackTypeFilter = "all" | EntityTypeName;
export type TrackStatusFilter = "all" | "busy" | "resolvable" | "idle";

export const DEFAULT_JUNGLE4_INDEXER_URL = "https://jungle4.shiploadgame.com";

export interface TrackConfig {
	defaultSort: TrackSortMode;
	defaultTypeFilter: TrackTypeFilter;
	defaultStatusFilter: TrackStatusFilter;
}

export interface PlayerConfig {
	privateKey?: string;
	actor: string;
	permission: string;
	platformPermission?: string;
	tradingPermission?: string;
	/** Absolute path of the config file this was loaded from. */
	source: string;
	/** Whether to auto-resolve completed tasks after waiting. Defaults to false. */
	autoResolve: boolean;
	indexerUrl: string;
	chainUrl?: string;
	historyUrl?: string;
	webappUrl?: string;
	resourcesUrl?: string;
	gameContract: string;
	platformContract: string;
	atomicAssetsContract: string;
	fundContract: string;
	collection: string;
	track: TrackConfig;
}

export interface OracleConfig {
	/** oracle_id and sub-permission name. */
	handle: string;
	/** Key registered under <actor>@<permission>. */
	privateKey: string;
	/** Account to sign as; defaults to the game contract. */
	actor: string;
	/** Permission to sign with; defaults to the handle. */
	permission: string;
	/** Absolute path to the reveal-secret sqlite store. */
	storePath: string;
	/** Absolute path of the config file this was loaded from. */
	source: string;
}

export interface LoadConfigOptions {
	/** Override the platform user config dir (used by tests). */
	userConfigDir?: string;
	/** Override cwd (used by tests). */
	cwd?: string;
}

/**
 * Returns the platform-standard user config directory for the `shipload` app.
 * - Windows: %APPDATA%\shipload
 * - macOS/Linux: $XDG_CONFIG_HOME/shipload OR ~/.config/shipload
 */
export function getUserConfigDir(): string {
	if (platform() === "win32") {
		const appData = process.env.APPDATA;
		if (appData) return join(appData, "shipload");
		return join(homedir(), "AppData", "Roaming", "shipload");
	}
	const xdg = process.env.XDG_CONFIG_HOME;
	if (xdg) return join(xdg, "shipload");
	return join(homedir(), ".config", "shipload");
}

export interface ParsedSection {
	privateKey?: string;
	actor?: string;
	permission?: string;
	serverPermission?: string;
	platformPermission?: string;
	tradingPermission?: string;
	autoResolve?: boolean;
	indexerUrl?: string;
	chainUrl?: string;
	historyUrl?: string;
	webappUrl?: string;
	resourcesUrl?: string;
	gameContract?: string;
	platformContract?: string;
	atomicAssets?: string;
	fundContract?: string;
	collection?: string;
	trackDefaultSort?: string;
	trackDefaultTypeFilter?: string;
	trackDefaultStatusFilter?: string;
	oracleHandle?: string;
	oraclePrivateKey?: string;
	oracleActor?: string;
	oraclePermission?: string;
	oracleStorePath?: string;
}

function parseBool(v: unknown): boolean | undefined {
	if (v === undefined || v === null) return undefined;
	if (typeof v === "boolean") return v;
	const s = String(v).trim().toLowerCase();
	if (s === "true" || s === "yes" || s === "1") return true;
	if (s === "false" || s === "no" || s === "0") return false;
	return undefined;
}

function parseIniFile(path: string): ParsedSection {
	const contents = readFileSync(path, "utf8");
	const parsed = parseIni(contents) as Record<string, unknown>;
	const section = (parsed.default ?? parsed) as Record<string, unknown>;
	const indexer = (parsed.indexer ?? {}) as Record<string, unknown>;
	const chain = (parsed.chain ?? {}) as Record<string, unknown>;
	const history = (parsed.history ?? {}) as Record<string, unknown>;
	const webapp = (parsed.webapp ?? {}) as Record<string, unknown>;
	const resources = (parsed.resources ?? {}) as Record<string, unknown>;
	const contracts = (parsed.contracts ?? {}) as Record<string, unknown>;
	const track = (parsed.track ?? {}) as Record<string, unknown>;
	const oracle = (parsed.oracle ?? {}) as Record<string, unknown>;
	return {
		privateKey: section.private_key as string | undefined,
		actor: section.actor as string | undefined,
		permission: section.permission as string | undefined,
		serverPermission: section.server_permission as string | undefined,
		platformPermission: section.platform_permission as string | undefined,
		tradingPermission: section.trading_permission as string | undefined,
		autoResolve: parseBool(section.auto_resolve),
		indexerUrl: indexer.url as string | undefined,
		chainUrl: chain.url as string | undefined,
		historyUrl: history.url as string | undefined,
		webappUrl: webapp.url as string | undefined,
		resourcesUrl: resources.url as string | undefined,
		gameContract: contracts.game as string | undefined,
		platformContract: contracts.platform as string | undefined,
		atomicAssets: contracts.atomicassets as string | undefined,
		fundContract: contracts.fund as string | undefined,
		collection: contracts.collection as string | undefined,
		trackDefaultSort: track.default_sort as string | undefined,
		trackDefaultTypeFilter: track.default_type_filter as string | undefined,
		trackDefaultStatusFilter: track.default_status_filter as string | undefined,
		oracleHandle: oracle.handle as string | undefined,
		oraclePrivateKey: oracle.private_key as string | undefined,
		oracleActor: oracle.actor as string | undefined,
		oraclePermission: oracle.permission as string | undefined,
		oracleStorePath: oracle.store_path as string | undefined,
	};
}

/** Throws when $PLAYER_CONFIG names a missing file; returns its resolved path, or null when unset. */
export function assertPlayerConfigExists(): string | null {
	const explicitPath = process.env.PLAYER_CONFIG ? resolve(process.env.PLAYER_CONFIG) : null;
	if (explicitPath && !existsSync(explicitPath)) {
		throw new ConfigError(
			`$PLAYER_CONFIG is set to ${explicitPath}, but that file does not exist.`,
		);
	}
	return explicitPath;
}

export function findConfigFile(options: LoadConfigOptions = {}): {
	fileData: ParsedSection;
	source: string;
	userConfigDir: string;
} {
	const cwd = options.cwd ?? process.cwd();
	const userConfigDir = options.userConfigDir ?? getUserConfigDir();
	const cwdPath = resolve(cwd, "config.ini");
	const userPath = join(userConfigDir, "config.ini");
	const explicitPath = assertPlayerConfigExists();

	const candidates: string[] = [];
	if (explicitPath) candidates.push(explicitPath);
	candidates.push(cwdPath);
	candidates.push(userPath);

	for (const candidate of candidates) {
		if (existsSync(candidate)) {
			return {fileData: parseIniFile(candidate), source: candidate, userConfigDir};
		}
	}

	throw new ConfigError(
		[
			"No config.ini found. Searched:",
			explicitPath ? `  - $PLAYER_CONFIG=${explicitPath}` : "  - $PLAYER_CONFIG (not set)",
			`  - ${cwdPath}`,
			`  - ${userPath}`,
			"",
			"Run `shiploadcli init` to create one at the user config directory.",
		].join("\n"),
	);
}

export function loadConfiguredActor(options: LoadConfigOptions = {}): string | undefined {
	try {
		return findConfigFile(options).fileData.actor || undefined;
	} catch (err) {
		if (err instanceof ConfigError) return undefined;
		throw err;
	}
}

export function loadConfig(options: LoadConfigOptions = {}): PlayerConfig {
	const {fileData, source} = findConfigFile(options);

	if (!fileData.actor) {
		throw new ConfigError(
			`Missing 'actor' in ${source}. Run \`shiploadcli init --force\` to regenerate, or edit the file directly.`,
		);
	}

	const track: TrackConfig = {
		defaultSort: parseTrackSort(fileData.trackDefaultSort, source),
		defaultTypeFilter: parseTrackTypeFilter(fileData.trackDefaultTypeFilter, source),
		defaultStatusFilter: parseTrackStatusFilter(fileData.trackDefaultStatusFilter, source),
	};

	return {
		privateKey: fileData.privateKey,
		actor: fileData.actor,
		permission: fileData.serverPermission ?? fileData.permission ?? "active",
		platformPermission: fileData.platformPermission,
		tradingPermission: fileData.tradingPermission,
		autoResolve: fileData.autoResolve ?? false,
		indexerUrl: fileData.indexerUrl ?? DEFAULT_JUNGLE4_INDEXER_URL,
		chainUrl: fileData.chainUrl,
		historyUrl: fileData.historyUrl,
		webappUrl: fileData.webappUrl,
		resourcesUrl: fileData.resourcesUrl,
		...contractFields(fileData),
		track,
		source,
	};
}

export type ContractConfig = Pick<
	PlayerConfig,
	| "chainUrl"
	| "gameContract"
	| "platformContract"
	| "atomicAssetsContract"
	| "fundContract"
	| "collection"
	| "source"
>;

function contractFields(fileData: ParsedSection): Omit<ContractConfig, "chainUrl" | "source"> {
	return {
		gameContract: fileData.gameContract ?? "eon.shipload",
		platformContract: fileData.platformContract ?? "nex.shipload",
		atomicAssetsContract: fileData.atomicAssets ?? "atomicassets",
		fundContract: fileData.fundContract ?? "fnd.shipload",
		collection: fileData.collection ?? "shipload",
	};
}

/** Contract accounts and chain URL without the player fields; null when no config.ini exists. */
export function loadContractConfig(options: LoadConfigOptions = {}): ContractConfig | null {
	let found: ReturnType<typeof findConfigFile>;
	try {
		found = findConfigFile(options);
	} catch (err) {
		if (err instanceof ConfigError) return null;
		throw err;
	}
	return {
		chainUrl: found.fileData.chainUrl,
		...contractFields(found.fileData),
		source: found.source,
	};
}

export function getIndexerUrl(): string {
	const cfg = loadConfig();
	return cfg.indexerUrl;
}

export function getChainUrl(): string {
	const cfg = loadConfig();
	if (!cfg.chainUrl) {
		throw new ConfigError(
			[
				"Missing [chain] url in config.ini.",
				"",
				`Add to ${cfg.source}:`,
				"",
				"  [chain]",
				"  url = https://jungle4.greymass.com",
				"",
				"This is required for `shiploadcli debug entity`, `debug code`, and `debug setcodes` (cross-check).",
			].join("\n"),
		);
	}
	return cfg.chainUrl;
}

const SORT_VALUES: TrackSortMode[] = ["type+id", "status", "eta", "name"];
const TYPE_VALUES: TrackTypeFilter[] = ["all", ...ALL_ENTITY_TYPES];
const STATUS_VALUES: TrackStatusFilter[] = ["all", "busy", "resolvable", "idle"];

function parseTrackSort(v: string | undefined, source: string): TrackSortMode {
	if (v === undefined) return "type+id";
	if ((SORT_VALUES as string[]).includes(v)) return v as TrackSortMode;
	throw new ConfigError(
		`Invalid [track] default_sort=${v} in ${source}; must be one of ${SORT_VALUES.join(", ")}`,
	);
}

function parseTrackTypeFilter(v: string | undefined, source: string): TrackTypeFilter {
	if (v === undefined) return "all";
	if ((TYPE_VALUES as string[]).includes(v)) return v as TrackTypeFilter;
	throw new ConfigError(
		`Invalid [track] default_type_filter=${v} in ${source}; must be one of ${TYPE_VALUES.join(", ")}`,
	);
}

function parseTrackStatusFilter(v: string | undefined, source: string): TrackStatusFilter {
	if (v === undefined) return "all";
	if ((STATUS_VALUES as string[]).includes(v)) return v as TrackStatusFilter;
	throw new ConfigError(
		`Invalid [track] default_status_filter=${v} in ${source}; must be one of ${STATUS_VALUES.join(", ")}`,
	);
}

export function getHistoryUrl(): string {
	const cfg = loadConfig();
	if (!cfg.historyUrl) {
		throw new ConfigError(
			[
				"Missing [history] url in config.ini.",
				"",
				`Add to ${cfg.source}:`,
				"",
				"  [history]",
				"  url = https://history.example.test",
				"",
				"This must point at a Roborovski-compatible action-history API and is required for `shiploadcli debug actions`, `debug setcodes`, and `debug trace`.",
			].join("\n"),
		);
	}
	return cfg.historyUrl;
}

const HANDLE_RE = /^[a-z1-5][.a-z1-5]{0,11}$/;

function validateHandle(handle: string, source: string): string {
	if (!HANDLE_RE.test(handle)) {
		throw new ConfigError(
			`Invalid [oracle] handle=${handle} in ${source}; must be a valid Antelope name (a-z, 1-5, dots, <=12 chars, no underscores).`,
		);
	}
	return handle;
}

export function assertOracleHandle(handle: string): void {
	if (!HANDLE_RE.test(handle)) {
		throw new ConfigError(
			`Invalid oracle handle '${handle}'; must be a valid Antelope name (a-z, 1-5, dots, <=12 chars, no underscores).`,
		);
	}
}

export function hasOracleConfig(options: LoadConfigOptions = {}): boolean {
	try {
		const {fileData} = findConfigFile(options);
		return fileData.oracleHandle !== undefined;
	} catch {
		return false;
	}
}

export function loadOracleConfig(options: LoadConfigOptions = {}): OracleConfig {
	const {fileData, source, userConfigDir} = findConfigFile(options);
	if (!fileData.oracleHandle) {
		throw new ConfigError(
			`Missing 'handle' in the [oracle] section of ${source}. Add it to run the oracle beacon.`,
		);
	}
	if (!fileData.oraclePrivateKey) {
		throw new ConfigError(`Missing 'private_key' in the [oracle] section of ${source}.`);
	}
	const handle = validateHandle(fileData.oracleHandle, source);
	const storePath =
		fileData.oracleStorePath ?? join(userConfigDir, "oracle", `${handle}.sqlite`);
	return {
		handle,
		privateKey: fileData.oraclePrivateKey,
		actor: fileData.oracleActor ?? fileData.gameContract ?? "eon.shipload",
		permission: fileData.oraclePermission ?? handle,
		storePath,
		source,
	};
}
