import { createContext, useContext, useState } from "react";
import type { SidebarListScope, SidebarThreadArrangement } from "./activityViewModel";

/** The Snoozed and Settled shelves and the archived Projects, by the ids their folds are kept under. */
export const SNOOZED_GROUP_ID = "snoozed";
export const SETTLED_GROUP_ID = "completed";
export const ARCHIVED_PROJECTS_GROUP_ID = "archived-projects";
/** The archived threads, while the person shows them. */
export const ARCHIVED_THREADS_GROUP_ID = "archived-threads";
/** The threads filed in no Project, in the Project tree. */
export const UNFILED_GROUP_ID = "unfiled";
/** Named coordinators spanning multiple Projects, above the Projects tree. */
export const ACROSS_PROJECTS_GROUP_ID = "across-projects";
/** The drafts above the list, folded the same way whatever the list's arrangement. */
export const SAVED_DRAFTS_GROUP_ID = "saved-drafts";

/** Another computer's threads, under the list. */
export function computerGroupId(hostId: string): string {
  return `computer:${hostId}`;
}

/** The groups of work that is put away start folded; every other group starts open. */
const STARTS_FOLDED: ReadonlySet<string> = new Set([
  SNOOZED_GROUP_ID,
  SETTLED_GROUP_ID,
  ARCHIVED_PROJECTS_GROUP_ID,
]);

const FOLDS_STORAGE_KEY = "octant.sidebar.folds.v1";
/** The window's own list of folded groups, which folds were kept in before they outlived it. */
const EARLIER_FOLDS_STORAGE_KEY = "octant.sidebar.folded-status-groups.v1";
/** The newest choices win; a Project deleted long ago does not keep a place for ever. */
const FOLDS_KEPT = 300;
const LONGEST_ID = 200;

interface FoldStorage {
  readonly localStorage?: Storage;
  readonly sessionStorage?: Storage;
}

function parseIds(stored: string | null | undefined): ReadonlySet<string> | undefined {
  if (stored === null || stored === undefined) return undefined;
  try {
    const value: unknown = JSON.parse(stored);
    if (!Array.isArray(value)) return new Set();
    return new Set(
      value
        .filter((id): id is string => typeof id === "string" && id.length <= LONGEST_ID)
        .slice(-FOLDS_KEPT),
    );
  } catch {
    return new Set();
  }
}

/**
 * The groups a person has folded or unfolded in one arrangement of one list, on
 * this device: the ids that stand the other way from how their group starts. A
 * value nobody can read is no choice, so every group stands as it starts.
 */
export function readSidebarFolds(
  mode: SidebarListScope,
  arrangement: SidebarThreadArrangement,
  storage: FoldStorage = globalThis,
): ReadonlySet<string> {
  try {
    const kept = parseIds(storage.localStorage?.getItem(foldsKey(mode, arrangement)));
    if (kept !== undefined) return kept;
    if (arrangement === "projects") return new Set();
    const earlier = parseIds(
      storage.sessionStorage?.getItem(`${EARLIER_FOLDS_STORAGE_KEY}.${mode}`),
    );
    if (earlier === undefined) return new Set();
    writeSidebarFolds(mode, arrangement, earlier, storage);
    return earlier;
  } catch {
    return new Set();
  }
}

export function writeSidebarFolds(
  mode: SidebarListScope,
  arrangement: SidebarThreadArrangement,
  moved: ReadonlySet<string>,
  storage: FoldStorage = globalThis,
): void {
  try {
    storage.localStorage?.setItem(
      foldsKey(mode, arrangement),
      JSON.stringify([...moved].slice(-FOLDS_KEPT)),
    );
  } catch {
    // Presentation persistence is best-effort; the current window still folds.
  }
}

function foldsKey(mode: SidebarListScope, arrangement: SidebarThreadArrangement): string {
  return `${FOLDS_STORAGE_KEY}.${mode}.${arrangement}`;
}

function withFold(
  moved: ReadonlySet<string>,
  ids: ReadonlyArray<string>,
  folded: boolean,
): ReadonlySet<string> {
  const next = new Set(moved);
  for (const id of ids) {
    next.delete(id);
    if (folded !== STARTS_FOLDED.has(id)) next.add(id);
  }
  return next;
}

export interface SidebarFolds {
  readonly folded: (id: string) => boolean;
  readonly setFolded: (ids: ReadonlyArray<string>, folded: boolean) => void;
}

/**
 * Which groups of the list are folded. While a filter is on, every group it
 * holds a match in is open and what a person folds lasts only as long as the
 * filter, so neither the filter nor a fold under it changes what is kept.
 */
export function useSidebarFolds(
  mode: SidebarListScope,
  arrangement: SidebarThreadArrangement,
  filter?: string,
): SidebarFolds {
  const view = JSON.stringify([mode, arrangement, filter]);
  const start = () => {
    const kept = readSidebarFolds(mode, arrangement);
    // A filter never reaches the put-away groups, so they stay as they were.
    return {
      view,
      moved: filter === undefined ? kept : new Set([...kept].filter((id) => STARTS_FOLDED.has(id))),
    };
  };
  const [held, setHeld] = useState(start);
  let current = held;
  if (held.view !== view) {
    current = start();
    setHeld(current);
  }
  const { moved } = current;
  return {
    folded: (id) => STARTS_FOLDED.has(id) !== moved.has(id),
    setFolded: (ids, folded) => {
      setHeld((latest) => ({
        view,
        moved: withFold(latest.view === view ? latest.moved : moved, ids, folded),
      }));
      if (filter !== undefined) return;
      // Read again first: another window of this device may have folded others since.
      writeSidebarFolds(
        mode,
        arrangement,
        withFold(readSidebarFolds(mode, arrangement), ids, folded),
      );
    },
  };
}

/** The list's folds, for the groups drawn inside it and under it. */
export const SidebarFoldsContext = createContext<SidebarFolds | undefined>(undefined);

/** The folds of the list this group stands with, or its own where it stands alone. */
export function useListFolds(): SidebarFolds {
  const own = useSidebarFolds("all", "projects");
  return useContext(SidebarFoldsContext) ?? own;
}
