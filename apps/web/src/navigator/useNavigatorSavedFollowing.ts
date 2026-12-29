import type { NavigatorAssistantClient } from "@octant/client-runtime";
import type {
  NavigatorSavedFollowingState,
  NavigatorSavedSelectionId,
  NavigatorSavedTarget,
} from "@octant/contracts";
import { navigatorSavedSelectionId } from "@octant/domain";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { samePollingData } from "../polling/samePollingData";
import { useThreadActivityRevision } from "../polling/ThreadActivityRevisions";
import { useVisibleRefresh } from "../polling/useVisibleRefresh";

const SAVED_FOLLOWING_POLL_MS = 5_000;

export type NavigatorSavedFollowingClient = Pick<
  NavigatorAssistantClient,
  | "readSavedFollowing"
  | "listSavedFollowingCandidates"
  | "saveFollowing"
  | "removeSavedFollowing"
  | "clearSavedFollowing"
  | "requestFollowingBriefing"
  | "dismissFollowingBriefing"
>;

export interface NavigatorSavedFollowingController {
  readonly supported: boolean;
  readonly state: NavigatorSavedFollowingState;
  readonly loading: boolean;
  readonly busy: boolean;
  readonly error: string | undefined;
  readonly isSaved: (target: NavigatorSavedTarget) => boolean;
  readonly follow: (target: NavigatorSavedTarget) => Promise<boolean>;
  readonly unfollow: (selectionId: NavigatorSavedSelectionId) => Promise<boolean>;
  readonly toggle: (target: NavigatorSavedTarget) => Promise<boolean>;
  readonly clearSaved: () => Promise<boolean>;
  readonly requestBriefing: () => Promise<boolean>;
  readonly dismissBriefing: () => Promise<boolean>;
  readonly refresh: () => Promise<void>;
}

const EMPTY_STATE: NavigatorSavedFollowingState = {
  kind: "navigator-saved-following-state",
  entries: [],
  uniqueDecisionCount: 0,
  briefing: null,
};

/**
 * Shared context so source menus (thread rows, pane headers, coordinators, and
 * Project menus) and Navigator's own Following surface stay in lockstep on
 * explicit saved selections without duplicating host reads.
 */
export const NavigatorSavedFollowingContext = createContext<
  NavigatorSavedFollowingController | undefined
>(undefined);

export function useNavigatorSavedFollowingContext(): NavigatorSavedFollowingController | undefined {
  return useContext(NavigatorSavedFollowingContext);
}

/**
 * Authoritative client state for Navigator's explicit Saved selections and
 * on-demand briefings.
 *
 * Re-reads live state on mount, visibility change, tool-approval feed updates,
 * and external workspace/Project access revisions so access revocation scrubs
 * open views and cached briefings immediately. Never calls `requestBriefing`
 * automatically.
 */
export function useNavigatorSavedFollowing(
  client: NavigatorSavedFollowingClient | undefined,
  options?: {
    readonly enabled?: boolean;
    /** Bumped when Projects or workspace access change, triggering an immediate recheck. */
    readonly accessRevision?: unknown;
  },
): NavigatorSavedFollowingController {
  const enabled = options?.enabled !== false;
  const supported = client?.readSavedFollowing !== undefined;
  const [state, setState] = useState<NavigatorSavedFollowingState>(EMPTY_STATE);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const toolApprovalsRevision = useThreadActivityRevision("toolApprovals");
  const accessRevision = options?.accessRevision;
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    setState(EMPTY_STATE);
    setError(undefined);
  }, [client]);

  const applyState = useCallback((next: NavigatorSavedFollowingState) => {
    setState((current) => (samePollingData(current, next) ? current : next));
  }, []);

  const read = useCallback(
    async (signal?: AbortSignal) => {
      if (!enabled || client?.readSavedFollowing === undefined) return;
      try {
        const next = await client.readSavedFollowing(signal);
        if (!mounted.current || signal?.aborted === true) return;
        applyState(next);
      } catch {
        // Keep last state on transient read failures; next refresh rechecks.
      }
    },
    [applyState, client, enabled],
  );

  useVisibleRefresh(
    enabled && supported ? read : undefined,
    toolApprovalsRevision,
    SAVED_FOLLOWING_POLL_MS,
  );

  // Immediately recheck whenever accessRevision changes even if polling cadence hasn't ticked.
  useEffect(() => {
    if (!enabled || !supported) return;
    const abort = new AbortController();
    void read(abort.signal);
    return () => abort.abort();
  }, [accessRevision, enabled, read, supported]);

  const savedIds = useMemo(
    () => new Set(state.entries.map((entry) => String(entry.selectionId))),
    [state.entries],
  );

  const isSaved = useCallback(
    (target: NavigatorSavedTarget): boolean => {
      const id = navigatorSavedSelectionId(target);
      return savedIds.has(String(id));
    },
    [savedIds],
  );

  const runMutation = useCallback(
    async (fn: () => Promise<NavigatorSavedFollowingState>, fallbackMessage: string) => {
      setBusy(true);
      setError(undefined);
      try {
        const next = await fn();
        if (mounted.current) applyState(next);
        return true;
      } catch (caught) {
        if (mounted.current) {
          setError(
            caught instanceof Error && caught.message.trim().length > 0
              ? caught.message
              : fallbackMessage,
          );
        }
        return false;
      } finally {
        if (mounted.current) setBusy(false);
      }
    },
    [applyState],
  );

  const follow = useCallback(
    async (target: NavigatorSavedTarget): Promise<boolean> => {
      const save = client?.saveFollowing;
      if (save === undefined) return false;
      return await runMutation(() => save(target), "Could not follow this selection.");
    },
    [client, runMutation],
  );

  const unfollow = useCallback(
    async (selectionId: NavigatorSavedSelectionId): Promise<boolean> => {
      const remove = client?.removeSavedFollowing;
      if (remove === undefined) return false;
      return await runMutation(() => remove(selectionId), "Could not unfollow this selection.");
    },
    [client, runMutation],
  );

  const toggle = useCallback(
    async (target: NavigatorSavedTarget): Promise<boolean> => {
      const selectionId = navigatorSavedSelectionId(target);
      if (savedIds.has(String(selectionId))) {
        return await unfollow(selectionId);
      }
      return await follow(target);
    },
    [follow, savedIds, unfollow],
  );

  const clearSaved = useCallback(async (): Promise<boolean> => {
    const clear = client?.clearSavedFollowing;
    if (clear === undefined) return false;
    return await runMutation(() => clear(), "Could not clear saved selections.");
  }, [client, runMutation]);

  const requestBriefing = useCallback(async (): Promise<boolean> => {
    const request = client?.requestFollowingBriefing;
    if (request === undefined) return false;
    return await runMutation(() => request(), "Could not generate a briefing. Try again.");
  }, [client, runMutation]);

  const dismissBriefing = useCallback(async (): Promise<boolean> => {
    const dismiss = client?.dismissFollowingBriefing;
    if (dismiss === undefined) return false;
    return await runMutation(() => dismiss(), "Could not dismiss the briefing.");
  }, [client, runMutation]);

  const refresh = useCallback(async (): Promise<void> => {
    setLoading(true);
    try {
      await read();
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, [read]);

  return useMemo(
    () => ({
      supported,
      state,
      loading,
      busy,
      error,
      isSaved,
      follow,
      unfollow,
      toggle,
      clearSaved,
      requestBriefing,
      dismissBriefing,
      refresh,
    }),
    [
      busy,
      clearSaved,
      dismissBriefing,
      error,
      follow,
      isSaved,
      loading,
      refresh,
      requestBriefing,
      state,
      supported,
      toggle,
      unfollow,
    ],
  );
}
