import { getEntityLayout, getItems, isStructureHull, itemFamilyKey, slotAcceptsModule } from "@shipload/sdk";

export function loaderInstallation(itemId: number): string {
    const loader = getItems().find((item) => item.type === "module" && itemFamilyKey(item.id) === "loader");
    const layout = getEntityLayout(itemId);
    if (!loader || !layout) return "check the hull's slots for a Shuttle Bay";
    const index = layout.slots.findIndex((slot) => slotAcceptsModule(slot, loader.id, isStructureHull(itemId)));
    return index < 0 ? "this hull has no slot for one" : `install a Shuttle Bay in slot ${index} to load or unload`;
}
