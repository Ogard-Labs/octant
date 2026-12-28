import type { MobileInboxMode, MobileInboxRow } from "@octant/client-runtime";

export type ThreadRoleFilter = "coordinators" | "all";
// Saved views from earlier hosts retain their original scope.
type ThreadRouteFilter = MobileInboxMode | ThreadRoleFilter;

interface SavedThreadScope {
  readonly hostId: string;
  readonly mode: ThreadRouteFilter;
  readonly projectIds: ReadonlyArray<string>;
}

export interface MobileThreadFilter {
  readonly saved?: SavedThreadScope | undefined;
  readonly mode: ThreadRouteFilter;
  readonly hostId: string | "all";
  /** A Project belongs to the computer that holds it. */
  readonly project: { readonly hostId: string; readonly projectId: string } | "all";
}

export const NO_THREAD_FILTER: MobileThreadFilter = { mode: "all", hostId: "all", project: "all" };

function matchesMode(row: MobileInboxRow, mode: ThreadRouteFilter): boolean {
  return mode === "all" || (mode === "coordinators" ? row.coordinator === true : row.mode === mode);
}

/** A saved view keeps its own scope even when the list's temporary filters change. */
export function matchesSavedThread(row: MobileInboxRow, saved: SavedThreadScope): boolean {
  return (
    row.hostId === saved.hostId &&
    matchesMode(row, saved.mode) &&
    (saved.projectIds.length === 0 ||
      (row.projectId !== undefined && saved.projectIds.includes(row.projectId)))
  );
}

export function filterThreads(
  rows: ReadonlyArray<MobileInboxRow>,
  filter: MobileThreadFilter,
): ReadonlyArray<MobileInboxRow> {
  const { mode, hostId, project, saved } = filter;
  return rows.filter(
    (row) =>
      matchesMode(row, mode) &&
      (hostId === "all" || row.hostId === hostId) &&
      (saved === undefined || matchesSavedThread(row, saved)) &&
      (project === "all" || (row.hostId === project.hostId && row.projectId === project.projectId)),
  );
}
