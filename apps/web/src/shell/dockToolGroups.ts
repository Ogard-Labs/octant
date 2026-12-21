import type { RightUtilityDockSurfaceId } from "./rightUtilityDockModel";

/**
 * `columns` is how the overview lays the group's tiles out: the thread's own
 * tools are the ones most often reached for and get two wide tiles a row, the
 * rest fit as many narrow tiles as the dock is wide.
 */
type DockToolColumns = "two" | "fit";

const TOOL_GROUPS: ReadonlyArray<{
  readonly label: string;
  readonly columns: DockToolColumns;
  readonly ids: ReadonlyArray<RightUtilityDockSurfaceId>;
}> = [
  // The one grouping both the empty side panel's list and Add tool use: the
  // common tools (and Navigator) first, then More tools and Devices. The two
  // grouped the same tools differently until 2026-12-18.
  {
    label: "Core tools",
    columns: "two",
    ids: [
      "browser",
      "terminal",
      "files",
      "review",
      "decisions",
      "pull-requests",
      "side-chat",
      "navigator",
    ],
  },
  {
    label: "More tools",
    columns: "fit",
    ids: [
      "environment",
      "tasks",
      "agents",
      "artifacts",
      "tests",
      "debug",
      "vitals",
      "plan",
      "delivery",
      "document",
    ],
  },
  { label: "Devices", columns: "fit", ids: ["ios-simulator", "android-emulator", "desktop"] },
];

/**
 * Groups the tools for Add tool and the empty panel's list. `stripOrder` is
 * the side panel's tabs, first to last: those tools lead the first group in
 * the strip's own order, so the menu and the strip read as one list, and the
 * rest keep their groups.
 */
export function groupDockTools<T extends { readonly id: RightUtilityDockSurfaceId }>(
  surfaces: ReadonlyArray<T>,
  stripOrder: ReadonlyArray<RightUtilityDockSurfaceId> = [],
): ReadonlyArray<{
  readonly label: string;
  readonly columns: DockToolColumns;
  readonly surfaces: ReadonlyArray<T>;
}> {
  const byId = new Map<RightUtilityDockSurfaceId, ReadonlyArray<T>>();
  for (const surface of surfaces) {
    byId.set(surface.id, [...(byId.get(surface.id) ?? []), surface]);
  }
  const inStrip = [...new Set(stripOrder)].filter((id) => byId.has(id));
  const onStrip = new Set(inStrip);
  const grouped = new Set<RightUtilityDockSurfaceId>(TOOL_GROUPS.flatMap((group) => group.ids));
  const extra = surfaces.filter((surface) => !grouped.has(surface.id) && !onStrip.has(surface.id));
  return TOOL_GROUPS.map((group, index) => ({
    label: group.label,
    columns: group.columns,
    surfaces: [
      ...(index === 0 ? inStrip.flatMap((id) => byId.get(id) ?? []) : []),
      ...group.ids.filter((id) => !onStrip.has(id)).flatMap((id) => byId.get(id) ?? []),
      ...(group.label === "More tools" ? extra : []),
    ],
  })).filter((group) => group.surfaces.length > 0);
}
