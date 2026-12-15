import type { MobileInboxMode, MobileInboxRow } from "@octant/client-runtime";

export interface MobileThreadFilter {
  readonly saved?:
    | { readonly hostId: string; readonly projectIds: ReadonlyArray<string> }
    | undefined;
  readonly mode: MobileInboxMode | "coordinators" | "all";
  readonly hostId: string | "all";
  /** A Project belongs to the computer that holds it. */
  readonly project: { readonly hostId: string; readonly projectId: string } | "all";
}

export const NO_THREAD_FILTER: MobileThreadFilter = { mode: "all", hostId: "all", project: "all" };

export function filterThreads(
  rows: ReadonlyArray<MobileInboxRow>,
  filter: MobileThreadFilter,
): ReadonlyArray<MobileInboxRow> {
  const { mode, hostId, project, saved } = filter;
  return rows.filter(
    (row) =>
      (mode === "all" ||
        (mode === "coordinators" ? row.coordinator === true : row.mode === mode)) &&
      (hostId === "all" || row.hostId === hostId) &&
      (saved === undefined ||
        (row.hostId === saved.hostId &&
          (saved.projectIds.length === 0 ||
            (row.projectId !== undefined && saved.projectIds.includes(row.projectId))))) &&
      (project === "all" || (row.hostId === project.hostId && row.projectId === project.projectId)),
  );
}
