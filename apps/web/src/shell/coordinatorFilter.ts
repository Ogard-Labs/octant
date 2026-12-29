import type { CoordinatorWorkerListingByProject } from "@octant/contracts";

// Keep the window's existing list preferences across reloads. They affect only
// sidebar rows, never which kind of draft New thread starts, rail pins, active
// panes, Needs you, or Inbox.
const COORDINATOR_FILTER_KEY = "octant.shell.orchestrator-view.v1";
const PROJECT_CONVERSATIONS_KEY = "octant.shell.show-project-conversations.v1";
const NAMED_COORDINATORS_KEY = "octant.shell.show-named-coordinators.v1";

/**
 * Independent sidebar visibility choices for permanent Project conversations
 * and named coordinators (both single-Project and multi-Project assignments).
 */
export interface SidebarCoordinatorVisibility {
  readonly projectConversations: boolean;
  readonly namedCoordinators: boolean;
}

export const DEFAULT_SIDEBAR_COORDINATOR_VISIBILITY: SidebarCoordinatorVisibility = {
  projectConversations: true,
  namedCoordinators: true,
};

export function readCoordinatorFilter(storage: Pick<Storage, "getItem"> | undefined): boolean {
  try {
    return storage?.getItem(COORDINATOR_FILTER_KEY) === "1";
  } catch {
    return false;
  }
}

export function writeCoordinatorFilter(
  on: boolean,
  storage: Pick<Storage, "setItem" | "removeItem"> | undefined,
): void {
  try {
    if (on) storage?.setItem(COORDINATOR_FILTER_KEY, "1");
    else storage?.removeItem(COORDINATOR_FILTER_KEY);
  } catch {
    // A window without storage reopens with the full list.
  }
}

export function readSidebarCoordinatorVisibility(
  storage: Pick<Storage, "getItem"> | undefined,
): SidebarCoordinatorVisibility {
  try {
    return {
      projectConversations: storage?.getItem(PROJECT_CONVERSATIONS_KEY) !== "0",
      namedCoordinators: storage?.getItem(NAMED_COORDINATORS_KEY) !== "0",
    };
  } catch {
    return DEFAULT_SIDEBAR_COORDINATOR_VISIBILITY;
  }
}

export function writeSidebarCoordinatorVisibility(
  visibility: SidebarCoordinatorVisibility,
  storage: Pick<Storage, "setItem" | "removeItem"> | undefined,
): void {
  try {
    if (visibility.projectConversations) storage?.removeItem(PROJECT_CONVERSATIONS_KEY);
    else storage?.setItem(PROJECT_CONVERSATIONS_KEY, "0");
    if (visibility.namedCoordinators) storage?.removeItem(NAMED_COORDINATORS_KEY);
    else storage?.setItem(NAMED_COORDINATORS_KEY, "0");
  } catch {
    // A window without storage reopens with default visibility.
  }
}

/**
 * Reconciles changes between Only coordinators and the independent parent
 * visibility toggles. Enabling Only coordinators while both parent toggles are
 * off restores both to shown so the filter does not silently conflict into a
 * dead state; toggling either parent choice individually stays independent.
 */
export function reconcileCoordinatorFilterChange(
  current: {
    readonly onlyCoordinators: boolean;
    readonly visibility: SidebarCoordinatorVisibility;
  },
  change:
    | { readonly kind: "only-coordinators"; readonly active: boolean }
    | { readonly kind: "project-conversations"; readonly shown: boolean }
    | { readonly kind: "named-coordinators"; readonly shown: boolean }
    | { readonly kind: "reset" },
): {
  readonly onlyCoordinators: boolean;
  readonly visibility: SidebarCoordinatorVisibility;
} {
  switch (change.kind) {
    case "reset":
      return {
        onlyCoordinators: false,
        visibility: DEFAULT_SIDEBAR_COORDINATOR_VISIBILITY,
      };
    case "only-coordinators":
      if (
        change.active &&
        !current.visibility.projectConversations &&
        !current.visibility.namedCoordinators
      ) {
        return {
          onlyCoordinators: true,
          visibility: DEFAULT_SIDEBAR_COORDINATOR_VISIBILITY,
        };
      }
      return { ...current, onlyCoordinators: change.active };
    case "project-conversations":
      return {
        ...current,
        visibility: { ...current.visibility, projectConversations: change.shown },
      };
    case "named-coordinators":
      return {
        ...current,
        visibility: { ...current.visibility, namedCoordinators: change.shown },
      };
  }
}

export function coordinatorFilterHasNonDefaultVisibility(
  filter: CoordinatorFilter | undefined,
): boolean {
  if (filter === undefined) return false;
  return (
    filter.active ||
    filter.showProjectConversations === false ||
    filter.showNamedCoordinators === false
  );
}

export interface CoordinatorFilter {
  readonly active: boolean;
  readonly onChange: (active: boolean) => void;
  readonly showProjectConversations?: boolean | undefined;
  readonly onShowProjectConversationsChange?: ((shown: boolean) => void) | undefined;
  readonly showNamedCoordinators?: boolean | undefined;
  readonly onShowNamedCoordinatorsChange?: ((shown: boolean) => void) | undefined;
  /**
   * Inline shortcut reflecting Settings -> Orchestration -> Coordinators ->
   * Show workers (sidebar listing only; never changes the board choice).
   */
  readonly showWorkersInSidebar?: boolean | undefined;
  readonly onShowWorkersInSidebarChange?: ((shown: boolean) => void) | undefined;
  /** Per-Project sidebar worker listing overrides; takes precedence over `showWorkersInSidebar`. */
  readonly workerListingByProject?: CoordinatorWorkerListingByProject | undefined;
  /** Resets Only coordinators and both independent parent visibility toggles. */
  readonly onReset?: (() => void) | undefined;
}
