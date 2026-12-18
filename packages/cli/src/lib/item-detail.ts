import {
	computeBaseCapacity,
	itemFamilyKey,
	eligibleUpgrades,
	formatMass,
	formatTier,
	getEntityItems,
	getEntityLayout,
	getRecipe,
	isStructureHull,
	moduleSlotTypeToCode,
	slotAcceptsModule,
	tryGetItem,
} from "@shipload/sdk";
import { slotTypeLabel } from "./entity-header";
import { moduleDisplay } from "./figures";
import { kvTable } from "./format";

export interface ItemRef {
	item_id: number;
	name: string;
}

export interface ItemSlot {
	index: number;
	accepts: string;
	max_tier: number;
	output_pct: number;
}

export interface ItemDetail {
	id: number;
	name: string;
	type: string;
	tier: number;
	mass: number;
	cargo_capacity?: number;
	description: string;
	slots?: ItemSlot[];
	upgrades_into?: ItemRef[];
	upgraded_from?: ItemRef[];
	runs_in?: { output_pct: number; hulls: ItemRef[] }[];
}

function ref(itemId: number): ItemRef {
	return { item_id: itemId, name: moduleDisplay(itemId) };
}

function runsIn(moduleId: number): ItemDetail["runs_in"] {
	const byPct = new Map<number, ItemRef[]>();
	for (const hull of getEntityItems()) {
		const slots = getEntityLayout(hull.id)?.slots ?? [];
		const onStructure = isStructureHull(hull.id);
		const fits = slots.filter((s) => slotAcceptsModule(s, moduleId, onStructure));
		if (fits.length === 0) continue;
		const best = Math.max(...fits.map((s) => s.outputPct));
		byPct.set(best, [...(byPct.get(best) ?? []), ref(hull.id)]);
	}
	return [...byPct.entries()]
		.sort(([a], [b]) => b - a)
		.map(([output_pct, hulls]) => ({ output_pct, hulls }));
}

export function itemDetail(itemId: number): ItemDetail {
	const item = tryGetItem(itemId);
	if (!item) throw new Error(`No item with id ${itemId}. \`items\` lists every item id.`);
	const detail: ItemDetail = {
		id: item.id,
		name: moduleDisplay(item.id),
		type: item.type,
		tier: item.tier,
		mass: item.mass,
		description: item.description,
	};
	if (["container", "warehouse"].includes(itemFamilyKey(item.id) ?? "")) {
		detail.cargo_capacity = computeBaseCapacity(item.id, {});
	}
	const layout = getEntityLayout(item.id);
	if (item.type === "entity" && layout) {
		detail.slots = layout.slots.map((s, index) => ({
			index,
			accepts: slotTypeLabel(moduleSlotTypeToCode(s.type)),
			max_tier: s.maxTier,
			output_pct: s.outputPct,
		}));
		detail.upgrades_into = eligibleUpgrades(item.id).map((r) => ref(r.outputItemId));
		detail.upgraded_from = (getRecipe(item.id)?.sourceSubclasses ?? []).map(ref);
	}
	if (item.type === "module") detail.runs_in = runsIn(item.id);
	return detail;
}

function refList(refs: ItemRef[]): string {
	return refs.map((r) => `${r.name} ${r.item_id}`).join(", ");
}

export function renderItemDetail(d: ItemDetail): string {
	const lines = [
		`${d.name} · item ${d.id} · ${d.type} · ${formatTier(d.tier)} · ${d.type === "entity" ? "hull mass " : ""}${formatMass(d.mass)}`,
		`  ${d.description}`,
	];
	if (d.cargo_capacity != null) lines.push(`  Cargo capacity (base): ${formatMass(d.cargo_capacity)}`);
	if (d.slots && d.slots.length > 0) {
		lines.push("", "  Slots:");
		lines.push(
			kvTable(
				d.slots.map((s): [string, string] => [
					`#${s.index}`,
					`${s.accepts.padEnd(10)}  up to ${formatTier(s.max_tier)}  at ${s.output_pct}%`,
				]),
				{ indent: "    " },
			),
		);
	}
	if (d.upgrades_into && d.upgrades_into.length > 0) {
		lines.push("", `  Upgrades into: ${refList(d.upgrades_into)}`);
	}
	if (d.upgraded_from && d.upgraded_from.length > 0) {
		lines.push("", `  Upgraded from: ${refList(d.upgraded_from)}`);
	}
	if (d.upgrades_into?.length || d.upgraded_from?.length) {
		lines.push("  `recipe <item-id>` lists an upgrade's inputs; `upgrade` or `buildjob` builds it.");
	}
	if (d.runs_in && d.runs_in.length > 0) {
		lines.push("", "  Runs in:");
		lines.push(
			kvTable(
				d.runs_in.map((g): [string, string] => [`${g.output_pct}%:`, refList(g.hulls)]),
				{ indent: "    " },
			),
		);
	}
	return lines.join("\n");
}
