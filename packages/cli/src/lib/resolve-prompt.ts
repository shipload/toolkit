import {
	type ActionsManager,
	composeDepositResolve,
	composeIdleResolve,
	type LandedDeposit,
	landedDeposits,
	type ServerTypes,
} from "@shipload/sdk";
import { type Action, UInt32, UInt64 } from "@wharfkit/antelope";
import type { EntityRef } from "./args";
import { getShipload, server } from "./client";
import { getAccountName, transact } from "./session";
import {
	type EntitySnapshot,
	completedTaskCount,
	getEntityInfo,
	getEntityInfos,
	getEntitySnapshot,
} from "./snapshot";

export async function ensureNoPendingResolve(
	entityId: bigint | number,
	completedCount: number,
	autoResolve: boolean,
	opts: { quiet?: boolean } = {},
): Promise<void> {
	if (completedCount === 0) return;
	if (!autoResolve) return;
	const shipload = await getShipload();
	const action = shipload.actions.resolve(BigInt(entityId.toString()));
	await transact(
		{ action },
		opts.quiet
			? {}
			: { description: `Auto-resolved completed tasks on entity ${entityId}` },
	);
}

export async function bundleWithIdleResolve(
	entityId: bigint | number,
	action: Action,
	autoResolve: boolean,
	snap?: EntitySnapshot,
): Promise<Action[]> {
	if (!autoResolve) return [action];
	const s = snap ?? (await getEntitySnapshot(entityId));
	const sl = await getShipload();
	return composeIdleResolve(
		{ id: UInt64.from(s.id), lanes: s.lanes },
		action,
		sl.actions,
		new Date(),
	);
}

export interface LandedDepositContext {
	site: ServerTypes.entity_info;
	senders: ServerTypes.entity_info[];
	carriers: ServerTypes.entity_info[];
	landed: LandedDeposit[];
	now: Date;
}

type EntityInfoFetcher = (id: bigint) => Promise<ServerTypes.entity_info>;

export async function landedDepositContext(
	siteId: bigint,
	senderIds?: bigint[],
	fetchInfo: EntityInfoFetcher = getEntityInfo,
	now: Date = new Date(),
): Promise<LandedDepositContext> {
	const [site, senders] = await Promise.all([
		fetchInfo(siteId),
		senderIds
			? Promise.all(senderIds.map((id) => fetchInfo(id)))
			: getEntityInfos(getAccountName()),
	]);
	const known = new Set([site, ...senders].map((e) => String(e.id)));
	const carrierIds = [
		...new Set(
			senders.flatMap((s) => (s.holds ?? []).map((h) => String(h.counterpart.entity_id))),
		),
	].filter((id) => !known.has(id));
	const carriers = await Promise.all(carrierIds.map((id) => fetchInfo(BigInt(id))));
	return {
		site,
		senders,
		carriers,
		landed: landedDeposits(site, senders, now, carriers),
		now,
	};
}

export function withLandedCargo(
	cargo: ServerTypes.cargo_item[],
	landed: LandedDeposit[],
): ServerTypes.cargo_item[] {
	const out = cargo.map((c) => ({ ...c }) as ServerTypes.cargo_item);
	for (const item of landed.flatMap((d) => d.cargo)) {
		const same = out.find(
			(c) => String(c.item_id) === String(item.item_id) && String(c.stats) === String(item.stats),
		);
		if (same) {
			same.quantity = UInt32.from(Number(same.quantity) + Number(item.quantity));
		} else {
			out.push(item);
		}
	}
	return out;
}

export function bundleDepositResolve(
	ctx: LandedDepositContext,
	action: Action,
	actions: ActionsManager,
): { actions: Action[]; resolved: string[] } {
	const bundled = composeDepositResolve(
		ctx.site,
		ctx.senders,
		action,
		actions,
		ctx.now,
		ctx.carriers,
	);
	const kinds = new Map(
		[ctx.site, ...ctx.senders, ...ctx.carriers].map((e) => [String(e.id), String(e.type)]),
	);
	const ids = [...new Set(ctx.landed.map((d) => String(d.resolveId)))];
	return { actions: bundled, resolved: ids.map((id) => `${kinds.get(id) ?? "entity"} ${id}`) };
}

export async function bundleWithSenderResolve(
	giverId: bigint,
	action: Action,
	actions: ActionsManager,
	fetchInfo: EntityInfoFetcher = getEntityInfo,
	now: Date = new Date(),
): Promise<{ actions: Action[]; resolved: string[] }> {
	const giver = await fetchInfo(giverId);
	const ids = [...new Set((giver.holds ?? []).map((h) => String(h.counterpart.entity_id)))];
	const infos = new Map(
		await Promise.all(ids.map(async (id) => [id, await fetchInfo(BigInt(id))] as const)),
	);
	infos.set(String(giver.id), giver);
	const bundled = composeIdleResolve(giver, action, actions, now, (id) =>
		infos.get(String(id)),
	);
	const resolvedIds = [
		...new Set(
			bundled
				.filter((a) => String(a.name) === "resolve")
				.map((a) => String((a.decodeData(server.abi) as { id: unknown }).id)),
		),
	];
	return {
		actions: bundled,
		resolved: resolvedIds.map((id) => `${String(infos.get(id)?.type ?? "entity")} ${id}`),
	};
}

export async function resolveGroupCompleted(entities: EntityRef[]): Promise<void> {
	if (entities.length === 0) return;
	const snaps = await Promise.all(
		entities.map((e) => getEntitySnapshot(e.entityId)),
	);
	const toResolve = entities.filter((_, i) => completedTaskCount(snaps[i]) > 0);
	if (toResolve.length === 0) return;
	const shipload = await getShipload();
	const actions = toResolve.map((e) => shipload.actions.resolve(e.entityId));
	await transact(
		{ actions },
		{ description: `Auto-resolved ${actions.length} entit${actions.length === 1 ? "y" : "ies"}` },
	);
}
