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
    ids: ["browser", "terminal", "files", "review", "pull-requests", "side-chat", "navigator"],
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

export function groupDockTools<T extends { readonly id: RightUtilityDockSurfaceId }>(
  surfaces: ReadonlyArray<T>,
): ReadonlyArray<{
  readonly label: string;
  readonly columns: DockToolColumns;
  readonly surfaces: ReadonlyArray<T>;
}> {
  const byId = new Map<RightUtilityDockSurfaceId, ReadonlyArray<T>>();
  for (const surface of surfaces) {
    byId.set(surface.id, [...(byId.get(surface.id) ?? []), surface]);
  }
  const grouped = new Set<RightUtilityDockSurfaceId>(TOOL_GROUPS.flatMap((group) => group.ids));
  const extra = surfaces.filter((surface) => !grouped.has(surface.id));
  return TOOL_GROUPS.map((group) => ({
    label: group.label,
    columns: group.columns,
    surfaces: [
      ...group.ids.flatMap((id) => byId.get(id) ?? []),
      ...(group.label === "More tools" ? extra : []),
    ],
  })).filter((group) => group.surfaces.length > 0);
}
