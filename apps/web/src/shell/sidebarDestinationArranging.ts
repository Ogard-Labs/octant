import type {
  SidebarDestinationCustomization,
  SidebarDestinationId,
} from "@octant/contracts/shell";
import {
  SIDEBAR_DESTINATIONS,
  sidebarDestinationAlwaysShown,
  sidebarDestinationOrder,
  type SidebarDestinationPlacementVisibility,
} from "./navigationModel";

/*
 * What Settings › Sidebar changes about the destinations. Only that page loads
 * it; the sidebar itself reads the result (`layoutSidebarDestinations`).
 */

/**
 * Whether Settings offers a destination for arranging. Plugins has no place on
 * the rail or in its menus any more: it only opened a Settings page, which the
 * command palette still does. Its id stays in the list so a customization
 * stored before then keeps its order; listed in Settings, its row changed
 * nothing in the sidebar.
 */
export function sidebarDestinationArrangeable(id: SidebarDestinationId): boolean {
  return id !== "plugins";
}

/**
 * The places a destination may be put in. Only the workspace destinations have
 * a menu to wait in, and Inbox stays where its count can be seen.
 */
export function sidebarDestinationZones(
  id: SidebarDestinationId,
): ReadonlyArray<SidebarDestinationPlacementVisibility> {
  if (sidebarDestinationAlwaysShown(id)) return ["shown"];
  return hasMenu(id) ? ["shown", "menu", "hidden"] : ["shown", "hidden"];
}

function hasMenu(id: SidebarDestinationId): boolean {
  return SIDEBAR_DESTINATIONS.find((destination) => destination.id === id)?.placement === "menu";
}

/**
 * Records only deviations from the untouched shell: a primary destination is
 * shown until hidden, and a workspace destination is in the menu until
 * promoted. Returning to the default removes the stored entry entirely, and
 * an always-shown destination keeps no entry at all.
 */
export function setSidebarDestinationVisibility(
  customization: SidebarDestinationCustomization,
  id: SidebarDestinationId,
  visibility: SidebarDestinationPlacementVisibility,
): SidebarDestinationCustomization {
  const rest = customization.visibility.filter(
    (entry) => entry.id !== id && !sidebarDestinationAlwaysShown(entry.id),
  );
  if (
    visibility === "menu" ||
    visibility === (hasMenu(id) ? "menu" : "shown") ||
    sidebarDestinationAlwaysShown(id)
  ) {
    return { ...customization, visibility: rest };
  }
  return { ...customization, visibility: [...rest, { id, visibility }] };
}

/**
 * Puts a destination in another's place, before it when moving up and after it
 * when moving down, and persists the whole order, so the move stays put even as
 * destinations gain defaults.
 */
export function moveSidebarDestination(
  customization: SidebarDestinationCustomization,
  id: SidebarDestinationId,
  targetId: SidebarDestinationId,
): SidebarDestinationCustomization {
  const order = sidebarDestinationOrder(customization).map((destination) => destination.id);
  const target = order.indexOf(targetId);
  if (target === -1 || !order.includes(id) || id === targetId) return customization;
  const moved = order.filter((each) => each !== id);
  moved.splice(target, 0, id);
  return {
    order: trimCanonicalSuffix(moved),
    visibility: customization.visibility.filter(
      (entry) => !sidebarDestinationAlwaysShown(entry.id),
    ),
  };
}

/**
 * A trailing stretch already in canonical order says nothing the shell does
 * not know, so it is left unstored: the record keeps only the prefix that
 * actually carries the person's arrangement.
 */
function trimCanonicalSuffix(order: ReadonlyArray<SidebarDestinationId>): SidebarDestinationId[] {
  const trimmed = [...order];
  while (
    trimmed.length > 0 &&
    trimmed[trimmed.length - 1] === SIDEBAR_DESTINATIONS[trimmed.length - 1]?.id
  ) {
    trimmed.pop();
  }
  return trimmed;
}
