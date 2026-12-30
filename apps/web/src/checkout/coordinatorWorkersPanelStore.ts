import { useCallback, useSyncExternalStore } from "react";

export type CoordinatorWorkersPanelView = "list" | "graph";

export type CoordinatorConversationTargetInput =
  | { readonly kind: "plan" }
  | { readonly kind: "proposal"; readonly proposalId?: string }
  | { readonly kind: "fallback"; readonly fallbackId: string };

export type CoordinatorConversationTarget = CoordinatorConversationTargetInput & {
  readonly nonce: number;
};

export interface CoordinatorWorkersPanelState {
  readonly open: boolean;
  readonly view: CoordinatorWorkersPanelView;
  readonly fullPane: boolean;
  readonly selectedNodeId?: string;
  readonly navigationTarget?: CoordinatorConversationTarget;
}

const DEFAULT_STATE: CoordinatorWorkersPanelState = {
  open: false,
  view: "list",
  fullPane: false,
};

/**
 * Per-coordinator view state for the Workers panel in this window: whether it
 * is open, whether List or Graph is shown, whether Graph fills the pane, and
 * which assignment node is selected. Kept outside the panel component so
 * leaving to inspect a worker or returning to the conversation preserves the
 * selected node without ever writing to the host.
 */
const states = new Map<string, CoordinatorWorkersPanelState>();
const listeners = new Set<() => void>();
let snapshot: ReadonlyMap<string, CoordinatorWorkersPanelState> = new Map();
let navigationNonce = 0;

function emit(): void {
  snapshot = new Map(states);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function stateFor(
  map: ReadonlyMap<string, CoordinatorWorkersPanelState>,
  coordinatorThreadId: string,
): CoordinatorWorkersPanelState {
  return map.get(coordinatorThreadId) ?? DEFAULT_STATE;
}

function updateState(
  coordinatorThreadId: string,
  updater: (current: CoordinatorWorkersPanelState) => CoordinatorWorkersPanelState,
): void {
  const current = stateFor(states, coordinatorThreadId);
  const next = updater(current);
  if (
    next.open === current.open &&
    next.view === current.view &&
    next.fullPane === current.fullPane &&
    next.selectedNodeId === current.selectedNodeId &&
    next.navigationTarget === current.navigationTarget
  ) {
    return;
  }
  states.set(coordinatorThreadId, next);
  emit();
}

/** Backwards-compatible open/close hook used by the header toggle and panel slot. */
export function useCoordinatorWorkersPanel(
  coordinatorThreadId: string,
): readonly [boolean, (next: boolean) => void] {
  const current = useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => snapshot,
  );
  const open = stateFor(current, coordinatorThreadId).open;
  const set = useCallback(
    (next: boolean) => {
      updateState(coordinatorThreadId, (entry) => ({
        ...entry,
        open: next,
        // Closing the panel leaves full-pane overlay off so reopening starts cleanly,
        // while keeping view and selectedNodeId intact.
        fullPane: next ? entry.fullPane : false,
      }));
    },
    [coordinatorThreadId],
  );
  return [open, set];
}

export interface CoordinatorWorkersPanelControls {
  readonly state: CoordinatorWorkersPanelState;
  readonly setOpen: (next: boolean) => void;
  readonly setView: (next: CoordinatorWorkersPanelView) => void;
  readonly setFullPane: (next: boolean) => void;
  readonly selectNode: (nodeId: string | undefined) => void;
  readonly navigateToTarget: (target: CoordinatorConversationTargetInput) => void;
  readonly clearNavigationTarget: () => void;
}

/** Full session view-state controls for Workers (List / Graph / full-pane / selection). */
export function useCoordinatorWorkersPanelState(
  coordinatorThreadId: string,
): CoordinatorWorkersPanelControls {
  const current = useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => snapshot,
  );
  const state = stateFor(current, coordinatorThreadId);
  const setOpen = useCallback(
    (next: boolean) => {
      updateState(coordinatorThreadId, (entry) => ({
        ...entry,
        open: next,
        fullPane: next ? entry.fullPane : false,
      }));
    },
    [coordinatorThreadId],
  );
  const setView = useCallback(
    (next: CoordinatorWorkersPanelView) => {
      updateState(coordinatorThreadId, (entry) => ({
        ...entry,
        view: next,
        ...(next === "list" ? { fullPane: false } : {}),
      }));
    },
    [coordinatorThreadId],
  );
  const setFullPane = useCallback(
    (next: boolean) => {
      updateState(coordinatorThreadId, (entry) => ({
        ...entry,
        open: next ? true : entry.open,
        view: next ? "graph" : entry.view,
        fullPane: next,
      }));
    },
    [coordinatorThreadId],
  );
  const selectNode = useCallback(
    (nodeId: string | undefined) => {
      updateState(coordinatorThreadId, (entry) => {
        if (nodeId === undefined) {
          const { selectedNodeId: _removed, ...rest } = entry;
          return rest;
        }
        return { ...entry, selectedNodeId: nodeId };
      });
    },
    [coordinatorThreadId],
  );
  const navigateToTarget = useCallback(
    (target: CoordinatorConversationTargetInput) => {
      const nonce = ++navigationNonce;
      updateState(coordinatorThreadId, (entry) => ({
        ...entry,
        open: false,
        fullPane: false,
        navigationTarget: { ...target, nonce },
      }));
    },
    [coordinatorThreadId],
  );
  const clearNavigationTarget = useCallback(() => {
    updateState(coordinatorThreadId, (entry) => {
      if (entry.navigationTarget === undefined) return entry;
      const { navigationTarget: _removed, ...rest } = entry;
      return rest;
    });
  }, [coordinatorThreadId]);
  return {
    state,
    setOpen,
    setView,
    setFullPane,
    selectNode,
    navigateToTarget,
    clearNavigationTarget,
  };
}

/** Subscribes conversation-side surfaces (Delegation preview / fallback review) to graph navigation intents. */
export function useCoordinatorConversationNavigation(coordinatorThreadId: string): {
  readonly target?: CoordinatorConversationTarget;
  readonly clear: () => void;
} {
  const current = useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => snapshot,
  );
  const target = stateFor(current, coordinatorThreadId).navigationTarget;
  const clear = useCallback(() => {
    updateState(coordinatorThreadId, (entry) => {
      if (entry.navigationTarget === undefined) return entry;
      const { navigationTarget: _removed, ...rest } = entry;
      return rest;
    });
  }, [coordinatorThreadId]);
  return { ...(target === undefined ? {} : { target }), clear };
}

/** Reset helper for tests so per-session panel state does not leak across cases. */
export function resetCoordinatorWorkersPanelStore(): void {
  navigationNonce = 0;
  if (states.size === 0) return;
  states.clear();
  emit();
}
