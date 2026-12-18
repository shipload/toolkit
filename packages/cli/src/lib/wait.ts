import { Option } from "commander";
import { type Projectable, type ServerTypes, schedule } from "@shipload/sdk";
import { loadConfig } from "./config";
import { renderEntityFull } from "./entity-header";
import { formatDuration } from "./format";
import { makeProgressRenderer } from "./progress";
import { ensureNoPendingResolve } from "./resolve-prompt";
import type { TransactResult } from "./session";
import { type EntitySnapshot, getEntitySnapshot, completedCount } from "./snapshot";
import {
	DEFAULT_FETCH_INTERVAL_MS,
	DEFAULT_RENDER_INTERVAL_MS,
	streamEntitySnapshot,
} from "./snapshot-stream";

export const WAIT_OPTION = new Option(
	"--wait",
	"block until the entity becomes idle (every queued task completes), auto-resolve completed tasks, then print post-state (use --no-auto-resolve to skip resolve)",
);

export const TRACK_OPTION = new Option(
	"--track",
	"wait with live progress display until the entity becomes idle (every queued task completes), auto-resolve completed tasks, then print post-state (implies --wait; use --no-auto-resolve to skip resolve)",
);

export const AUTO_RESOLVE_OPTION = new Option(
	"--auto-resolve",
	"resolve completed tasks when done (default: on with --wait/--track; pass --no-auto-resolve to disable)",
);

export const TIMEOUT_OPTION = new Option("--timeout <s>", "timeout in seconds").argParser(
	(v) => Number(v) * 1000,
);

export type WaitableOptions = {
	wait?: boolean;
	track?: boolean;
	autoResolve?: boolean;
};

export function nextInterval(s: { remaining_s: number; attempt: number }): number {
	if (s.remaining_s <= 2) return 1000;
	if (s.remaining_s < 120) return 2000;
	return 10_000;
}

export type FetchSnapshotFn = (
	entityId: bigint | number,
) => Promise<EntitySnapshot>;

export type ResolveFn = (
	entityId: bigint | number,
	completedCount: number,
	autoResolve: boolean,
) => Promise<void>;

export interface WaitTick {
	snap: EntitySnapshot;
	elapsed_s: number;
	remaining_s: number;
	total_s: number;
	attempt: number;
	sinceLastFetch_s: number;
	fetchInterval_s: number;
}

export interface WaitOpts {
	entityId: bigint | number;
	timeoutMs?: number;
	renderIntervalMs?: number;
	fetchIntervalMs?: number;
	sleep?: (ms: number) => Promise<void>;
	fetchSnapshot?: FetchSnapshotFn;
	resolveFn?: ResolveFn;
	onTick?: (tick: WaitTick) => void;
	autoResolve?: boolean;
	initialSnapshot?: EntitySnapshot;
	watch?: boolean;
}

function loadAutoResolveDefault(): boolean {
	try {
		return loadConfig().autoResolve;
	} catch {
		return false;
	}
}

export async function maybeAwaitAndPrint(
	entityId: bigint | number,
	options: WaitableOptions,
	result?: TransactResult,
): Promise<void> {
	if (result && result.status !== "submitted") return;
	if (!options.wait && !options.track) {
		await printResolveHint(entityId, result);
		return;
	}
	const initialSnapshot = result?.snapshots.get(String(entityId)) as
		| EntitySnapshot
		| undefined;
	await awaitAndPrint(entityId, {
		progress: !!options.track,
		initialSnapshot,
		autoResolve: options.autoResolve ?? true,
	});
}

async function printResolveHint(
	entityId: bigint | number,
	result?: TransactResult,
): Promise<void> {
	try {
		const snap =
			(result?.snapshots.get(String(entityId)) as EntitySnapshot | undefined) ??
			(await getEntitySnapshot(entityId));
		const projectable = snap as unknown as Projectable;
		if (schedule.orderedTasks(projectable).length === 0) return;
		const remaining = schedule.scheduleRemaining(projectable, new Date());
		const cmd = `shiploadcli ${snap.type} ${entityId} resolve`;
		const head =
			remaining > 0
				? `completes in ${formatDuration(remaining)} · run \`${cmd}\` when it finishes`
				: `ready to resolve · run \`${cmd}\` now`;
		console.log(
			`  → ${head}, or re-run with --wait to auto-resolve`,
		);
	} catch {
		// hint is advisory only
	}
}

export async function awaitAndPrint(
	entityId: bigint | number,
	opts?: Omit<WaitOpts, "entityId"> & { progress?: boolean },
): Promise<void> {
	const { progress, ...waitOpts } = opts ?? {};
	const renderer = progress ? makeProgressRenderer() : null;
	let snap: EntitySnapshot;
	try {
		snap = await waitForEntityIdle({
			entityId,
			...waitOpts,
			autoResolve: waitOpts.autoResolve ?? loadAutoResolveDefault(),
			onTick: renderer?.tick ?? waitOpts.onTick,
		});
	} finally {
		renderer?.done();
	}
	if (waitOpts.watch) return;
	console.log(renderEntityFull(snap as unknown as ServerTypes.entity_info));
}

export async function waitForEntityIdle(opts: WaitOpts): Promise<EntitySnapshot> {
	const renderInterval = opts.renderIntervalMs ?? DEFAULT_RENDER_INTERVAL_MS;
	const fetchInterval = opts.fetchIntervalMs ?? DEFAULT_FETCH_INTERVAL_MS;
	const fetchSnapshot: FetchSnapshotFn = opts.fetchSnapshot ?? getEntitySnapshot;
	const resolveFn: ResolveFn = opts.resolveFn ?? ensureNoPendingResolve;
	const watch = !!opts.watch;
	const deadline = opts.timeoutMs ?? null;

	const maybeAutoResolve = async (s: EntitySnapshot): Promise<EntitySnapshot> => {
		const completed = completedCount(s);
		if (completed > 0 && opts.autoResolve) {
			await resolveFn(opts.entityId, completed, true);
			return await fetchSnapshot(opts.entityId);
		}
		return s;
	};

	let modelNow = 0;
	let lastSnap: EntitySnapshot | undefined;

	for await (const tick of streamEntitySnapshot({
		entityId: opts.entityId,
		initialSnapshot: opts.initialSnapshot,
		fetchSnapshot: opts.fetchSnapshot,
		sleep: opts.sleep,
		renderIntervalMs: renderInterval,
		fetchIntervalMs: fetchInterval,
	})) {
		opts.onTick?.(tick);
		lastSnap = tick.snap;

		if (deadline !== null && modelNow >= deadline) {
			const kind = lastSnap?.type ?? "entity";
			throw new Error(`Timed out waiting for ${kind} ${opts.entityId}`);
		}
		modelNow += renderInterval;

		if (tick.snap.is_idle) {
			const resolved = await maybeAutoResolve(tick.snap);
			if (!watch) return resolved;
			lastSnap = resolved;
		}
	}
	return lastSnap as EntitySnapshot;
}
