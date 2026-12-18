import {
	formatMass,
	payloadPercent,
	formatTonnesRate,
	gatherDrainPerMinute,
	HoldKind,
	MODULE_ANY,
	MODULE_AUX,
	MODULE_BATTERY,
	MODULE_BUILDER,
	MODULE_CRAFTER,
	MODULE_ENGINE,
	MODULE_GATHERER,
	MODULE_GENERATOR,
	MODULE_HAULER,
	MODULE_LAUNCHER,
	MODULE_LOADER,
	MODULE_STORAGE,
	MODULE_WARP,
	type ProjectedEntity,
	type BuildJob,
	referenceYieldPerMinute,
	schedule,
	type ServerTypes,
	TaskType,
} from "@shipload/sdk";
import {
	type CargoColumn,
	formatCargoTable,
	safeItemName,
	sortCargoForDisplay,
} from "./cargo-table";
import {
	diffStacks,
	type ProjectedCargoStack,
	projectCargoFromSnapshot,
	snapshotToStacks,
	stackKey,
} from "./cargo-projection";
import {
	formatCoordinatePair,
	formatDuration,
	formatEntityRefShort,
	formatTimeUTC,
	formatResolveHint,
	formatTaskShort,
	kvTable,
} from "./format";
import {
	entitySheetSection,
	formatEnergyAmount,
	formatModuleRaw,
	formatRechargePerMinute,
	moduleDisplay,
	RAW_STATS_NOTE,
	slotOutputPct,
} from "./figures";
import { loaderInstallation } from "./loader-slot";
import { laneLabel } from "./lane-presentation";
import { projectedEnergyNow, projectRemainingSnapshotAt } from "./projection";
import { entityInfoToSnapshot } from "./snapshot";
import { renderUpgradeHints, slotUpgrades } from "./upgrade-hints";

export interface HeaderContext {
	projected?: Partial<ProjectedEntity>;
	projectionLabel?: "live" | "projected" | "when done";
	now?: Date;
	suppressWhenDone?: boolean;
	counterparts?: ReadonlyMap<string, ServerTypes.entity_info>;
	dockJobs?: ReadonlyMap<string, BuildJob>;
	raw?: boolean;
}

export function counterpartKey(type: string, id: string | bigint): string {
	return `${type}:${id}`;
}

function entityIdentityLine(entity: ServerTypes.entity_info): string {
	const trimmedName = entity.entity_name?.trim() ?? "";
	const namePart = trimmedName ? ` "${trimmedName}"` : "";
	return `${entity.type} ${entity.id}${namePart} owned by ${entity.owner}`;
}

function entityStatusRows(
	entity: ServerTypes.entity_info,
	ctx: HeaderContext = {},
): [string, string][] {
	const now = ctx.now ?? new Date();
	const rows: [string, string][] = [];
	const idle = schedule.isEntityIdle(entity, now);
	const statusStr = idle ? "idle" : "busy";
	rows.push(["Status:", `${statusStr}  ·  ${formatCoordinatePair(entity.coordinates)}`]);
	for (const ot of schedule.orderedTasks(entity)) {
		if (!schedule.laneTaskInProgressOf(entity, ot.laneKey, ot.taskIndex, now)) continue;
		const remaining = formatDuration(
			Math.max(
				0,
				Math.floor(
					schedule.laneTaskRemainingOf(entity, ot.laneKey, ot.taskIndex, now),
				),
			),
		);
		const label = `Task (${laneLabel(entity, ot.laneKey)}):`;
		rows.push([label, `${formatTaskShort(ot.task)}  ·  ${remaining} remaining`]);
	}
	return rows;
}

function entityEnergyValue(
	entity: ServerTypes.entity_info,
	ctx: HeaderContext,
): string | null {
	if (!entity.generator) return null;
	const capacity = Number(entity.generator.capacity);
	const recharge = Number(entity.generator.recharge);
	const stored = Number(entity.energy ?? 0);
	const format = (proj: number | null, label?: string): string =>
		ctx.raw
			? rawEnergyValue(stored, proj, capacity, recharge, label)
			: energyFigureValue(stored, proj, capacity, recharge, label);

	const explicitProjection = ctx.projected?.energy;
	if (explicitProjection != null) {
		const proj = Number(explicitProjection.toString());
		if (proj !== stored) return format(proj, ctx.projectionLabel ?? "projected");
		return format(null);
	}

	const live = projectedEnergyNow(entity, ctx.now ?? new Date());
	if (live !== stored) return format(live, "live");

	return format(null);
}

function rawEnergyValue(
	stored: number,
	proj: number | null,
	capacity: number,
	recharge: number,
	label?: string,
): string {
	if (proj === null) return `${stored}/${capacity} (recharge: ${recharge}/s)`;
	return `${stored} → ${proj}/${capacity} (${label}, recharge: ${recharge}/s)`;
}

function energyFigureValue(
	stored: number,
	proj: number | null,
	capacity: number,
	recharge: number,
	label?: string,
): string {
	const cap = `${formatEnergyAmount(capacity)} energy`;
	const rate = `+${formatRechargePerMinute(recharge)}`;
	if (proj === null) return `${formatEnergyAmount(stored)} / ${cap} (${rate})`;
	return `${formatEnergyAmount(stored)} → ${formatEnergyAmount(proj)} / ${cap} (${label}, ${rate})`;
}

export function slotTypeLabel(t: number): string {
	switch (t) {
		case MODULE_ANY:
			return "Any";
		case MODULE_ENGINE:
			return "Movement";
		case MODULE_GENERATOR:
			return "Energy";
		case MODULE_GATHERER:
			return "Gathering";
		case MODULE_LOADER:
			return "Shuttling";
		case MODULE_WARP:
			return "Warp";
		case MODULE_CRAFTER:
			return "Crafting";
		case MODULE_LAUNCHER:
			return "Launch";
		case MODULE_STORAGE:
			return "Storage";
		case MODULE_HAULER:
			return "Towing";
		case MODULE_BUILDER:
			return "Building";
		case MODULE_BATTERY:
			return "Battery";
		case MODULE_AUX:
			return "Energy or Movement";
		default:
			return `?${t}`;
	}
}

function entityItemId(entity: ServerTypes.entity_info): number {
	return Number(entity.item_id ?? 0);
}

function buildModuleRows(
	entity: ServerTypes.entity_info,
	ctx: HeaderContext,
): [string, string][] {
	const slots = entity.modules ?? [];
	if (slots.length === 0) return [];
	return slots.map((m, idx): [string, string] => {
		const slotType = Number(m.type);
		const label = `#${idx} (${slotTypeLabel(slotType)}):`;
		if (!m.installed) return [label, "(empty)"];
		const itemId = Number(m.installed.item_id);
		const stats = BigInt(m.installed.stats.toString());
		const outputPct = slotOutputPct(entityItemId(entity), idx);
		const name = moduleDisplay(itemId);
		const pct = outputPct === 100 ? "" : ` at ${outputPct}%`;
		if (!ctx.raw) return [label, `${name}${pct}`];
		const statLine = formatModuleRaw(itemId, stats, outputPct);
		return [label, statLine ? `${name}${pct} — ${statLine}` : `${name}${pct}`];
	});
}

function entitySpecsRows(
	entity: ServerTypes.entity_info,
	ctx: HeaderContext = {},
): [string, string][] {
	const rows: [string, string][] = [];
	const hull: string[] = [];
	const hullItem = entityItemId(entity);
	if (hullItem) hull.push(moduleDisplay(hullItem));
	if (ctx.raw) {
		if (entity.hullmass != null) hull.push(`hullmass ${entity.hullmass}`);
		if (entity.capacity != null) hull.push(`capacity ${entity.capacity}`);
	} else if (entity.hullmass) {
		hull.push(formatMass(Number(entity.hullmass)));
	}
	if (hull.length > 0) rows.push(["Hull:", hull.join(" · ")]);
	if (["ship", "warehouse"].includes(String(entity.type))) {
		const lanes = entity.loader_lanes ?? [];
		const payloads = lanes.map((lane) => `${Math.round(payloadPercent(Number(lane.payload)))}% payload`).join(", ");
		rows.push(["Loaders:", lanes.length > 0 ? `${lanes.length} Shuttle Bay${lanes.length === 1 ? "" : "s"} (${payloads})` : `none (${loaderInstallation(hullItem)})`]);
	}
	const energyValue = entityEnergyValue(entity, ctx);
	if (energyValue) rows.push(["Energy:", energyValue]);
	return rows;
}

function entityModulesSection(
	entity: ServerTypes.entity_info,
	ctx: HeaderContext,
): string | null {
	const rows = buildModuleRows(entity, ctx);
	if (rows.length === 0) return null;
	return ["  Modules:", kvTable(rows, { indent: "    " })].join("\n");
}

function entityCargoSection(
	entity: ServerTypes.entity_info,
	ctx: HeaderContext = {},
): string | null {
	const cargo = entity.cargo ?? [];
	const currentMass = Number(entity.cargomass ?? 0);
	const projectedMass = ctx.projected?.cargoMass;

	if (entity.capacity != null) {
		const cap = Number(entity.capacity);
		const projMass =
			projectedMass != null ? Number(projectedMass.toString()) : null;
		const budget =
			projMass != null && projMass !== currentMass
				? `${formatMass(currentMass)} → ${formatMass(projMass)} / ${formatMass(cap)} (${ctx.projectionLabel ?? "projected"})`
				: `${formatMass(currentMass)} / ${formatMass(cap)}`;
		const cargoHeader = `  Cargo: ${budget}`;
		return cargo.length > 0
			? [cargoHeader, formatCargoTable(cargo, { indent: "  ", raw: ctx.raw })].join("\n")
			: cargoHeader;
	}
	if (cargo.length > 0) return formatCargoTable(cargo, { indent: "  ", raw: ctx.raw });
	return null;
}

function whenDoneBlock(
	entity: ServerTypes.entity_info,
	now: Date,
	raw = false,
): string | null {
	if (!schedule.hasSchedule(entity)) return null;
	let projection: ProjectedEntity;
	try {
		projection = projectRemainingSnapshotAt(entity, now);
	} catch {
		return null;
	}

	const currentX = Number(entity.coordinates.x.toString());
	const currentY = Number(entity.coordinates.y.toString());
	const projX = Number(projection.location.x.toString());
	const projY = Number(projection.location.y.toString());
	const positionChanged = projX !== currentX || projY !== currentY;

	const currentEnergy = Number(entity.energy ?? 0);
	const projEnergy = Number(projection.energy.toString());
	const energyChanged = projEnergy !== currentEnergy;

	const currentCargoMass = Number(entity.cargomass ?? 0);
	const projCargoMass = Number(projection.cargoMass.toString());
	const cargoChanged = projCargoMass !== currentCargoMass;

	if (!positionChanged && !energyChanged && !cargoChanged) return null;

	const remaining = schedule.scheduleRemaining(entity, now);
	const header =
		remaining > 0 ? `When done (${formatDuration(remaining)}):` : "When done:";

	const rows: [string, string][] = [];
	if (positionChanged) rows.push(["Position:", `(${projX}, ${projY})`]);
	const energyText = (milli: number) => (raw ? String(milli) : formatEnergyAmount(milli));
	if (energyChanged && entity.generator) {
		const cap = Number(entity.generator.capacity);
		rows.push([
			"Energy:",
			raw
				? `${projEnergy}/${cap}`
				: `${energyText(projEnergy)} / ${energyText(cap)} energy`,
		]);
	} else if (energyChanged) {
		rows.push(["Energy:", raw ? String(projEnergy) : `${energyText(projEnergy)} energy`]);
	}
	if (cargoChanged && entity.capacity != null) {
		rows.push([
			"Cargo:",
			`${formatMass(currentCargoMass)} → ${formatMass(projCargoMass)} / ${formatMass(Number(entity.capacity))}`,
		]);
	} else if (cargoChanged) {
		rows.push(["Cargo:", `${formatMass(currentCargoMass)} → ${formatMass(projCargoMass)}`]);
	}

	const parts = [`  ${header}`, kvTable(rows, { indent: "    " })];

	if (cargoChanged) {
		const cargoSnap = entityInfoToSnapshot(entity);
		const current = snapshotToStacks(cargoSnap);
		const projected = projectCargoFromSnapshot(cargoSnap, now);
		const deltas = diffStacks(current, projected);
		const stackLines = formatStackDeltaLines(current, projected, deltas);
		if (stackLines.length > 0) parts.push(stackLines.join("\n"));
	}

	return parts.join("\n");
}

function formatStackDeltaLines(
	current: readonly ProjectedCargoStack[],
	projected: readonly ProjectedCargoStack[],
	deltas: ReturnType<typeof diffStacks>,
): string[] {
	const indent = "      ";
	type Entry = {
		item_id: bigint;
		stats: bigint;
		isNew: boolean;
		text: string;
	};
	const entries: Entry[] = [];
	for (const [key, delta] of deltas) {
		const projEntry = projected.find(
			(p) => stackKey(p.item_id, p.stats, p.modules) === key,
		);
		const curEntry = current.find(
			(c) => stackKey(c.item_id, c.stats, c.modules) === key,
		);
		const ref = projEntry ?? curEntry;
		if (!ref) continue;
		const itemId = ref.item_id;
		const stats = ref.stats;
		const name = safeItemName(Number(itemId));
		const stackLabel = `${name} stack ${stats.toString()}`;
		let prefix: string;
		let body: string;
		if (delta.kind === "new") {
			prefix = "+";
			body = `(new) +${(projEntry?.quantity ?? delta.quantity).toString()}`;
		} else if (delta.kind === "add") {
			prefix = "+";
			const cur = curEntry?.quantity ?? 0n;
			const proj = projEntry?.quantity ?? 0n;
			body = `${cur.toString()} → ${proj.toString()}`;
		} else {
			prefix = "-";
			const cur = curEntry?.quantity ?? 0n;
			const proj = projEntry?.quantity ?? 0n;
			body = `${cur.toString()} → ${proj.toString()}`;
		}
		entries.push({
			item_id: itemId,
			stats,
			isNew: delta.kind === "new",
			text: `${indent}${prefix} ${stackLabel}:  ${body}`,
		});
	}
	entries.sort((a, b) => {
		if (a.item_id !== b.item_id) return a.item_id < b.item_id ? -1 : 1;
		if (a.stats !== b.stats) return a.stats < b.stats ? -1 : 1;
		if (a.isNew !== b.isNew) return a.isNew ? 1 : -1;
		return 0;
	});
	return entries.map((e) => e.text);
}

function describeHoldKind(kind: number): { label: string; preposition: string } {
	switch (kind) {
		case HoldKind.PUSH:
			return { label: "Incoming transfer", preposition: "from" };
		case HoldKind.PULL:
			return { label: "Outgoing transfer", preposition: "to" };
		case HoldKind.GATHER:
			return { label: "Gather incoming", preposition: "from" };
		case HoldKind.BUILD:
			return { label: "Under construction", preposition: "by" };
		default:
			return { label: "Reserved", preposition: "with" };
	}
}

// A three-party shuttle's hold names the carrier, not the other endpoint.
function resolveShuttleEndpoint(
	entity: ServerTypes.entity_info,
	hold: ServerTypes.entity_info["holds"][number],
	ctx: HeaderContext,
): { endpoint: ServerTypes.entity_ref; carrier: ServerTypes.entity_ref } | null {
	const kind = Number(hold.kind);
	if (kind !== HoldKind.PULL && kind !== HoldKind.PUSH) return null;
	const carrierRef = hold.counterpart;
	const carrier = ctx.counterparts?.get(
		counterpartKey(String(carrierRef.entity_type), String(carrierRef.entity_id)),
	);
	if (!carrier) return null;
	const holdId = String(hold.id);
	for (const { schedule: sched } of schedule.getLanes(carrier)) {
		for (const task of sched.tasks) {
			const couplings = task.couplings ?? [];
			if (!couplings.some((c) => String(c.hold) === holdId)) continue;
			if (Number(task.type) !== TaskType.SHUTTLE) return null;
			const opposite = kind === HoldKind.PULL ? HoldKind.PUSH : HoldKind.PULL;
			const other = couplings.find(
				(c) =>
					Number(c.kind) === opposite &&
					!(
						String(c.counterpart.entity_type) === String(entity.type) &&
						String(c.counterpart.entity_id) === String(entity.id)
					),
			);
			return other ? { endpoint: other.counterpart, carrier: carrierRef } : null;
		}
	}
	return null;
}

function entityHoldsSection(
	entity: ServerTypes.entity_info,
	ctx: HeaderContext = {},
): string | null {
	const holds = entity.holds ?? [];
	if (holds.length === 0) return null;
	const now = Date.now();
	const rows: [string, string][] = holds.map((h) => {
		const dockId = String(h.counterpart.entity_id);
		const job = Number(h.kind) === HoldKind.UPGRADE && String(h.counterpart.entity_type) === "builddock" ? ctx.dockJobs?.get(dockId) : undefined;
		if (job) {
			const start = formatTimeUTC(job.startsAt).replace(" UTC", "");
			const done = formatTimeUTC(job.completesAt);
			const next = job.deposited ? `After ${done}: shiploadcli ${entity.type} ${entity.id} resolve` : `Try: shiploadcli resolveall, then shiploadcli ${entity.type} ${entity.id} resolve after ${done} and delivery`;
			return [`Upgrading at Construction Dock ${dockId}:`, `job ${job.id}, ${start} to ${done}, inputs ${job.deposited ? "delivered" : "not delivered yet"}\n  ${next}`];
		}
		const { label, preposition } = describeHoldKind(Number(h.kind));
		const shuttle = resolveShuttleEndpoint(entity, h, ctx);
		const parts = [
			`${preposition} ${formatEntityRefShort(shuttle ? shuttle.endpoint : h.counterpart)}`,
		];
		if (shuttle) parts.push(`via ${formatEntityRefShort(shuttle.carrier)}`);
		const mass = Number(h.incoming_mass);
		if (mass > 0) parts.push(formatMass(mass));
		const eta = Math.max(0, Math.round((h.until.toDate().getTime() - now) / 1000));
		if (eta > 0) parts.push(`ETA ${formatDuration(eta)}`);
		return [`${label}:`, parts.join(" · ")];
	});
	const table = kvTable(rows);
	const hasOutgoing = holds.some((h) => Number(h.kind) === HoldKind.PULL);
	if (!hasOutgoing) return table;
	const note =
		"  Outgoing transfer cargo is already debited; it rides in the receiver's incoming task until resolve.";
	return [table, note].join("\n");
}

function entityScheduleSection(
	entity: ServerTypes.entity_info,
	ctx: HeaderContext = {},
): string | null {
	const sections: string[] = [];
	const now = ctx.now ?? new Date();

	const pending = schedule
		.orderedTasks(entity)
		.filter(
			(ot) =>
				!schedule.laneTaskCompleteOf(entity, ot.laneKey, ot.taskIndex, now) &&
				!schedule.laneTaskInProgressOf(entity, ot.laneKey, ot.taskIndex, now),
		)
		.map((ot) => {
			const eta = Math.max(0, Math.ceil((ot.completesAt.getTime() - now.getTime()) / 1000));
			return `${formatTaskShort(ot.task)} (completes in ${formatDuration(eta)})`;
		});
	if (pending.length > 0) {
		sections.push(kvTable([["Pending:", pending.join(", ")]]));
	}

	const callerHasWhenDone =
		ctx.projectionLabel === "when done" && ctx.projected != null;
	if (!callerHasWhenDone && !ctx.suppressWhenDone) {
		const block = whenDoneBlock(entity, now, ctx.raw);
		if (block) sections.push(block);
	}

	const entityType = String(entity.type);
	const entityId = BigInt(entity.id.toString());
	const completed = schedule.resolveOrder(entity, now).length;
	if (completed > 0) {
		sections.push(formatResolveHint(entityType, entityId, completed));
	}

	return sections.length > 0 ? sections.join("\n\n") : null;
}

export function renderEntityFull(
	entity: ServerTypes.entity_info,
	ctx: HeaderContext = {},
): string {
	const sections: string[] = [];
	sections.push(
		[entityIdentityLine(entity), kvTable(entityStatusRows(entity, ctx))].join("\n"),
	);

	const specs = entitySpecsRows(entity, ctx);
	if (specs.length > 0) sections.push(kvTable(specs));

	const modulesSection = entityModulesSection(entity, ctx);
	if (modulesSection) sections.push(modulesSection);

	if (ctx.raw) {
		if (modulesSection || specs.length > 0) sections.push(RAW_STATS_NOTE);
	} else {
		const sheetSection = entitySheetSection(entity);
		if (sheetSection) sections.push(sheetSection);
	}

	const upgradeSection = renderUpgradeHints(slotUpgrades(entity));
	if (upgradeSection) sections.push(upgradeSection);

	const cargoSection = entityCargoSection(entity, ctx);
	if (cargoSection) sections.push(cargoSection);

	const scheduleSection = entityScheduleSection(entity, ctx);
	if (scheduleSection) sections.push(scheduleSection);

	const holdsSection = entityHoldsSection(entity, ctx);
	if (holdsSection) sections.push(holdsSection);

	return sections.join("\n\n");
}

export function renderEntityHeader(
	entity: ServerTypes.entity_info,
	ctx: HeaderContext = {},
): string {
	return [
		entityIdentityLine(entity),
		kvTable(entityStatusRows(entity, ctx)),
	].join("\n");
}

export interface InventoryViewOptions {
	current?: boolean;
	columns?: CargoColumn[];
	raw?: boolean;
}

export interface InventoryViewResult {
	text: string;
	projectionApplied: boolean;
	tasksConsidered: number;
}

const INVENTORY_DEFAULT_COLUMNS: CargoColumn[] = [
	"item",
	"itemId",
	"stack",
	"qty",
	"each",
	"mass",
	"stats",
];

export function renderInventoryView(
	entity: ServerTypes.entity_info,
	opts: InventoryViewOptions = {},
): InventoryViewResult {
	const header = renderEntityHeader(entity);
	const columns = opts.columns ?? INVENTORY_DEFAULT_COLUMNS;

	const now = new Date();
	const unappliedCount = schedule.unappliedTasks(entity).length;
	const shouldProject = opts.current !== true && unappliedCount > 0;
	const tasksConsidered = shouldProject ? unappliedCount : 0;

	let cargoArr: unknown[];
	let deltas: ReturnType<typeof diffStacks> | undefined;
	let projectionApplied = false;
	let projectedMass: number | undefined;

	if (shouldProject) {
		const snap = entityInfoToSnapshot(entity);
		const current = snapshotToStacks(snap);
		const projected = projectCargoFromSnapshot(snap, now);
		const computedDeltas = diffStacks(current, projected);
		const projectedKeys = new Set(projected.map((p) => stackKey(p.item_id, p.stats, p.modules)));
		const emptied = current
			.filter((c) => !projectedKeys.has(stackKey(c.item_id, c.stats, c.modules)))
			.map((c) => ({ ...c, quantity: 0n }));

		cargoArr = [...projected, ...emptied];
		deltas = computedDeltas;
		projectionApplied = computedDeltas.size > 0;
		projectedMass = Number(projectRemainingSnapshotAt(entity, now).cargoMass.toString());
	} else {
		cargoArr = (entity.cargo ?? []) as unknown[];
	}

	if (cargoArr.length === 0) {
		return {
			text: `${header}\n  (empty)`,
			projectionApplied: false,
			tasksConsidered: 0,
		};
	}

	const sorted = sortCargoForDisplay(cargoArr as Parameters<typeof sortCargoForDisplay>[0]);
	const table = formatCargoTable(sorted, { columns, deltas, raw: opts.raw });
	const hold = holdLine(entity, projectedMass);
	return {
		text: [header, table, ...(hold ? [hold] : [])].join("\n"),
		projectionApplied,
		tasksConsidered,
	};
}

function holdLine(entity: ServerTypes.entity_info, projectedMass: number | undefined): string | null {
	if (entity.capacity == null) return null;
	const cap = Number(entity.capacity);
	const mass = Number(entity.cargomass ?? 0);
	if (projectedMass !== undefined && projectedMass !== mass) {
		return `  Hold: ${formatMass(mass)} → ${formatMass(projectedMass)} of ${formatMass(cap)}, ${formatMass(Math.max(0, cap - projectedMass))} free after the queue`;
	}
	return `  Hold: ${formatMass(mass)} of ${formatMass(cap)}, ${formatMass(Math.max(0, cap - mass))} free`;
}

export interface GatherHeaderOpts {
	entityType: string;
	entityId: bigint;
	entityName?: string;
	coords: { x: bigint; y: bigint };
	caps: { yield: number; depth: number; drain: number };
	energy: number;
	energyCapacity: number;
	cargoFree: number;
	cargoCapacity: number;
	quantity: number;
	locationContext: string;
	projected: boolean;
}

export function renderEntityForGather(opts: GatherHeaderOpts): string {
	const trimmedName = opts.entityName?.trim() ?? "";
	const namePart = trimmedName ? ` "${trimmedName}"` : "";
	const projSuffix = opts.projected ? " (projected)" : "";
	const title = `${opts.entityType} ${opts.entityId}${namePart} — gatherable at (${opts.coords.x}, ${opts.coords.y})${projSuffix}   [${opts.locationContext}]`;

	const c = opts.caps;
	const gathering = [
		`Yield ${formatTonnesRate(referenceYieldPerMinute(c.yield), 1)}`,
		`Depth ${c.depth.toLocaleString("en-US")} km`,
		`Drain ${gatherDrainPerMinute(c.drain).toFixed(1)} energy/min`,
	].join(" · ");
	const energyBudget = `${formatEnergyAmount(opts.energy)} / ${formatEnergyAmount(opts.energyCapacity)} energy${projSuffix}`;
	const cargoBudget = `${formatMass(opts.cargoFree)} / ${formatMass(opts.cargoCapacity)} free${projSuffix}`;

	return [
		title,
		`  Gathering:  ${gathering}`,
		`  Energy:     ${energyBudget}       Cargo:    ${cargoBudget}`,
		`  Quantity:   ${opts.quantity}`,
	].join("\n");
}
