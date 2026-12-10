import {
	eligibleUpgrades,
	getEntityLayout,
	isStructureHull,
	reslotModules,
	type ServerTypes,
} from "@shipload/sdk";
import { moduleDisplay, slotOutputPct } from "./figures";
import { kvTable } from "./format";

export interface SlotRaise {
	slot: number;
	module: string;
	from_pct: number;
	to_slot: number;
	to_pct: number;
}

export interface SlotUpgrade {
	item_id: number;
	name: string;
	slots: SlotRaise[];
}

export interface UpgradeHintSource {
	item_id?: { toNumber(): number } | number | null;
	modules?: ServerTypes.module_entry[];
}

export function slotUpgrades(entity: UpgradeHintSource): SlotUpgrade[] {
	const hull = Number(entity.item_id ?? 0);
	if (!hull) return [];
	const installed = (entity.modules ?? []).map((m, slotIndex) =>
		m.installed ? { itemId: Number(m.installed.item_id), slotIndex } : null,
	);
	const out: SlotUpgrade[] = [];
	for (const recipe of eligibleUpgrades(hull)) {
		const target = getEntityLayout(recipe.outputItemId)?.slots;
		if (!target) continue;
		const fit = reslotModules(installed, target, isStructureHull(recipe.outputItemId));
		if (fit.displaced.length > 0) continue;
		const slots: SlotRaise[] = [];
		fit.slots.forEach((m, toSlot) => {
			if (!m) return;
			const from = slotOutputPct(hull, m.slotIndex);
			const to = target[toSlot].outputPct;
			if (to <= from) return;
			slots.push({
				slot: m.slotIndex,
				module: moduleDisplay(m.itemId),
				from_pct: from,
				to_slot: toSlot,
				to_pct: to,
			});
		});
		if (slots.length === 0) continue;
		slots.sort((a, b) => b.to_pct - b.from_pct - (a.to_pct - a.from_pct) || a.slot - b.slot);
		out.push({ item_id: recipe.outputItemId, name: moduleDisplay(recipe.outputItemId), slots });
	}
	return out;
}

export function renderUpgradeHints(ups: SlotUpgrade[]): string | null {
	if (ups.length === 0) return null;
	const rows: [string, string][] = ups.map((u) => [
		`${u.name} ${u.item_id}:`,
		u.slots.map((s) => `#${s.slot} ${s.module} ${s.from_pct}% → ${s.to_pct}%`).join(" · "),
	]);
	return [
		"  Upgrades that raise slot output:",
		kvTable(rows, { indent: "    " }),
		"    `recipe <item-id>` lists the inputs; `upgrade` or `buildjob` builds it. The entity keeps its id.",
	].join("\n");
}
