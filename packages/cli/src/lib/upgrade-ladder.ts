import type { UpgradeLadder, UpgradeLadderNode } from "@shipload/sdk";
import { moduleDisplay } from "./figures";

function label(itemId: number): string {
	return `${moduleDisplay(itemId)} ${itemId}`;
}

function treeLines(nodes: UpgradeLadderNode[], depth: number): string[] {
	return nodes.flatMap((n) => [
		`${"  ".repeat(depth + 2)}${label(n.itemId)}`,
		...treeLines(n.next, depth + 1),
	]);
}

export function renderUpgradeLadder(ladder: UpgradeLadder): string {
	if (ladder.upgrades.length === 0 && ladder.sources.length === 0) {
		return `${label(ladder.itemId)} has no upgrades and comes from none.`;
	}
	const lines = [`Upgrade ladder for ${label(ladder.itemId)}:`];
	if (ladder.sources.length > 0) {
		lines.push("", "  Comes from:", ...treeLines(ladder.sources, 0));
	}
	if (ladder.upgrades.length > 0) {
		lines.push("", "  Upgrades into:", ...treeLines(ladder.upgrades, 0));
	}
	lines.push(
		"",
		"  Each indent is one upgrade further from the hull at the top. `recipe <item-id>` lists a step's inputs; `upgrade` or `buildjob` builds it.",
	);
	return lines.join("\n");
}
