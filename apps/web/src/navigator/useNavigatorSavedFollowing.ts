import type { NavigatorAssistantClient } from "@octant/client-runtime";
import {
  LOCAL_HOST_ID,
  decodeProjectId,
  decodeThreadId,
  type NavigatorSavedFollowingState,
  type NavigatorSavedOpenTarget,
  type NavigatorSavedSelectionId,
  type NavigatorSavedTarget,
  type ProjectId,
} from "@octant/contracts";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { navigatorSavedSelectionId } from "@octant/domain";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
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
  | "resolveSavedFollowingOpen"
>;

export interface NavigatorSavedFollowingController {
  readonly supported: boolean;
  readonly state: NavigatorSavedFollowingState;
  readonly loading: boolean;
  readonly busy: boolean;
  readonly error: string | undefined;
  /**
   * Monotonic counter bumped on every 401/403 authorization failure, client
   * change, disable, or sibling auth-failure notification so Browse and Recent
   * immediately abort in-flight reads and drop cached titles even without an
   * `accessRevision` change.
   */
  readonly authInvalidationEpoch?: number;
  /**
   * Broadcast a 401/403 authorization failure discovered by Browse or Recent so
   * Saved clears its cache, invalidates in-flight reads/briefings, and bumps
   * `authInvalidationEpoch`.
   */
  readonly notifyAuthFailure?: (message?: string) => void;
  /**
   * Synchronously observe shared authorization invalidations so sibling
   * surfaces can abort in-flight requests and advance their epochs before any
   * queued microtask can restore revoked content.
   */
  readonly subscribeAuthInvalidation?: (listener: () => void) => () => void;
  readonly isSaved: (target: NavigatorSavedTarget) => boolean;
  readonly follow: (target: NavigatorSavedTarget) => Promise<boolean>;
  readonly unfollow: (selectionId: NavigatorSavedSelectionId) => Promise<boolean>;
  readonly toggle: (target: NavigatorSavedTarget) => Promise<boolean>;
  readonly clearSaved: () => Promise<boolean>;
  readonly requestBriefing: () => Promise<boolean>;
  readonly dismissBriefing: () => Promise<boolean>;
  /**
   * Perform an explicit live server access recheck before navigating to a saved
   * selection or briefing decision. Returns the authorized open target or
   * `undefined` when access was revoked/unreachable (scrubbing local state
   * immediately).
   */
  readonly resolveOpen?: (
    target: NavigatorSavedOpenTarget,
    decisionId?: string,
  ) => Promise<NavigatorSavedOpenTarget | undefined>;
  readonly refresh: () => Promise<void>;
}

const EMPTY_STATE: NavigatorSavedFollowingState = {
  kind: "navigator-saved-following-state",
  entries: [],
  uniqueDecisionCount: 0,
  briefing: null,
};

/** True when a Navigator client error represents a 401/403 authorization failure. */
export function isNavigatorAuthFailure(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("status" in error)) return false;
  const status = (error as { readonly status?: unknown }).status;
  return status === 401 || status === 403;
}

/** Build a stable Saved target for a thread or permanent Project conversation from UI metadata. */
export function buildNavigatorSavedTarget(input: {
  readonly mode: ThreadRoute;
  readonly threadId?: string | undefined;
  readonly projectId?: string | undefined;
  readonly projectConversation?: boolean | undefined;
}): NavigatorSavedTarget | undefined {
  try {
    if (
      input.projectConversation === true &&
      input.projectId !== undefined &&
      (input.mode === "code" || input.mode === "work")
    ) {
      return {
        kind: "project-conversation",
        hostId: LOCAL_HOST_ID,
        mode: input.mode,
        projectId: decodeProjectId(input.projectId),
      };
    }
    if (input.threadId === undefined) return undefined;
    const projectId: ProjectId | null =
      input.projectId === undefined ? null : decodeProjectId(input.projectId);
    return {
      kind: "thread",
      hostId: LOCAL_HOST_ID,
      mode: input.mode,
      projectId,
      threadId: decodeThreadId(input.threadId),
    };
  } catch {
    return undefined;
  }
}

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
 * open views and cached briefings immediately. Guards all reads, mutations,
 * and briefings with monotonic request epochs and client identity checks so
 * late in-flight responses can never resurrect revoked items, and clears
 * sensitive state immediately on 401/403 authorization failures. Never calls
 * `requestBriefing` automatically.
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
  const [authInvalidationEpoch, setAuthInvalidationEpoch] = useState(0);
  const toolApprovalsRevision = useThreadActivityRevision("toolApprovals");
  const accessRevision = options?.accessRevision;
  const mounted = useRef(true);
  const epochRef = useRef(0);
  const authInvalidationEpochRef = useRef(0);
  const authInvalidationListenersRef = useRef<Set<() => void>>(new Set());
  const clientRef = useRef(client);
  const enabledRef = useRef(enabled);
  const accessRevisionRef = useRef(accessRevision);
  const busyCountRef = useRef(0);
  const prevAccessRevisionRef = useRef(accessRevision);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const broadcastAuthInvalidation = useCallback(() => {
    epochRef.current += 1;
    authInvalidationEpochRef.current += 1;
    setAuthInvalidationEpoch(authInvalidationEpochRef.current);
    for (const listener of authInvalidationListenersRef.current) {
      listener();
    }
  }, []);

  const notifyAuthFailure = useCallback(
    (message?: string) => {
      if (!mounted.current) return;
      broadcastAuthInvalidation();
      setState(EMPTY_STATE);
      setError(
        message !== undefined && message.trim().length > 0
          ? message
          : "Navigator is not authorized for this window.",
      );
    },
    [broadcastAuthInvalidation],
  );

  const subscribeAuthInvalidation = useCallback((listener: () => void) => {
    authInvalidationListenersRef.current.add(listener);
    return () => {
      authInvalidationListenersRef.current.delete(listener);
    };
  }, []);

  // Invalidate any in-flight read or Report back synchronously on commit
  // whenever client identity, enabled state, or accessRevision changes.
  useLayoutEffect(() => {
    const clientChanged = clientRef.current !== client;
    const disabledNow = enabledRef.current !== enabled && !enabled;
    const accessChanged = accessRevisionRef.current !== accessRevision;
    if (clientChanged || enabledRef.current !== enabled || accessChanged || !enabled) {
      clientRef.current = client;
      enabledRef.current = enabled;
      accessRevisionRef.current = accessRevision;
      if (clientChanged || disabledNow) {
        broadcastAuthInvalidation();
      } else {
        epochRef.current += 1;
      }
    }
  }, [accessRevision, broadcastAuthInvalidation, client, enabled]);

  useEffect(() => {
    setState(EMPTY_STATE);
    setError(undefined);
  }, [client, enabled]);

  const applyState = useCallback((next: NavigatorSavedFollowingState) => {
    setState((current) => (samePollingData(current, next) ? current : next));
  }, []);

  const read = useCallback(
    async (signal?: AbortSignal) => {
      const readSaved = client?.readSavedFollowing;
      if (!enabled || client === undefined || readSaved === undefined) return;
      const requestClient = client;
      const requestAccessRevision = accessRevisionRef.current;
      const requestEpoch = ++epochRef.current;
      try {
        const next = await readSaved(signal);
        if (
          !mounted.current ||
          signal?.aborted === true ||
          clientRef.current !== requestClient ||
          accessRevisionRef.current !== requestAccessRevision ||
          requestEpoch !== epochRef.current
        ) {
          return;
        }
        applyState(next);
      } catch (caught) {
        if (
          !mounted.current ||
          signal?.aborted === true ||
          clientRef.current !== requestClient ||
          accessRevisionRef.current !== requestAccessRevision
        ) {
          return;
        }
        if (isNavigatorAuthFailure(caught)) {
          broadcastAuthInvalidation();
          setState(EMPTY_STATE);
          setError(
            caught instanceof Error && caught.message.trim().length > 0
              ? caught.message
              : "Navigator is not authorized for this window.",
          );
        }
      }
    },
    [applyState, broadcastAuthInvalidation, client, enabled],
  );

  useVisibleRefresh(
    enabled && supported ? read : undefined,
    toolApprovalsRevision,
    SAVED_FOLLOWING_POLL_MS,
  );

  // Immediately recheck whenever accessRevision changes even if polling cadence hasn't ticked.
  useEffect(() => {
    if (prevAccessRevisionRef.current === accessRevision) return;
    prevAccessRevisionRef.current = accessRevision;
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
    async (
      requestClient: NavigatorSavedFollowingClient | undefined,
      fn: () => Promise<NavigatorSavedFollowingState>,
      fallbackMessage: string,
    ) => {
      if (requestClient === undefined) return false;
      const requestAccessRevision = accessRevisionRef.current;
      const requestEpoch = ++epochRef.current;
      busyCountRef.current += 1;
      setBusy(true);
      setError(undefined);
      try {
        const next = await fn();
        if (
          !mounted.current ||
          clientRef.current !== requestClient ||
          accessRevisionRef.current !== requestAccessRevision ||
          requestEpoch !== epochRef.current
        ) {
          return false;
        }
        applyState(next);
        return true;
      } catch (caught) {
        if (
          !mounted.current ||
          clientRef.current !== requestClient ||
          accessRevisionRef.current !== requestAccessRevision
        ) {
          return false;
        }
        if (isNavigatorAuthFailure(caught)) {
          broadcastAuthInvalidation();
          setState(EMPTY_STATE);
          setError(
            caught instanceof Error && caught.message.trim().length > 0
              ? caught.message
              : fallbackMessage,
          );
          return false;
        }
        if (requestEpoch !== epochRef.current) {
          return false;
        }
        setError(
          caught instanceof Error && caught.message.trim().length > 0
            ? caught.message
            : fallbackMessage,
        );
        return false;
      } finally {
        busyCountRef.current = Math.max(0, busyCountRef.current - 1);
        if (mounted.current && busyCountRef.current === 0) setBusy(false);
      }
    },
    [applyState, broadcastAuthInvalidation],
  );

  const follow = useCallback(
    async (target: NavigatorSavedTarget): Promise<boolean> => {
      const save = client?.saveFollowing;
      if (save === undefined) return false;
      return await runMutation(client, () => save(target), "Could not follow this selection.");
    },
    [client, runMutation],
  );

  const unfollow = useCallback(
    async (selectionId: NavigatorSavedSelectionId): Promise<boolean> => {
      const remove = client?.removeSavedFollowing;
      if (remove === undefined) return false;
      return await runMutation(
        client,
        () => remove(selectionId),
        "Could not unfollow this selection.",
      );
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
    return await runMutation(client, () => clear(), "Could not clear saved selections.");
  }, [client, runMutation]);

  const requestBriefing = useCallback(async (): Promise<boolean> => {
    const request = client?.requestFollowingBriefing;
    if (request === undefined) return false;
    return await runMutation(client, () => request(), "Could not generate a briefing. Try again.");
  }, [client, runMutation]);

  const dismissBriefing = useCallback(async (): Promise<boolean> => {
    const dismiss = client?.dismissFollowingBriefing;
    if (dismiss === undefined) return false;
    return await runMutation(client, () => dismiss(), "Could not dismiss the briefing.");
  }, [client, runMutation]);

  const resolveOpen = useCallback(
    async (
      target: NavigatorSavedOpenTarget,
      decisionId?: string,
    ): Promise<NavigatorSavedOpenTarget | undefined> => {
      const resolve = client?.resolveSavedFollowingOpen;
      if (resolve === undefined) return target;
      const requestClient = client;
      const requestAccessRevision = accessRevisionRef.current;
      const requestEpoch = ++epochRef.current;
      busyCountRef.current += 1;
      setBusy(true);
      setError(undefined);
      try {
        const result = await resolve({
          target,
          ...(decisionId === undefined ? {} : { decisionId }),
        });
        if (
          !mounted.current ||
          clientRef.current !== requestClient ||
          accessRevisionRef.current !== requestAccessRevision ||
          requestEpoch !== epochRef.current
        ) {
          return undefined;
        }
        if (result.kind === "navigator-saved-open-authorized") {
          return result.openTarget;
        }
        applyState(result.stateSnapshot);
        setError(result.reason);
        return undefined;
      } catch (caught) {
        if (
          !mounted.current ||
          clientRef.current !== requestClient ||
          accessRevisionRef.current !== requestAccessRevision
        ) {
          return undefined;
        }
        if (isNavigatorAuthFailure(caught)) {
          broadcastAuthInvalidation();
          setState(EMPTY_STATE);
          setError(
            caught instanceof Error && caught.message.trim().length > 0
              ? caught.message
              : "Could not verify access to open this selection.",
          );
          return undefined;
        }
        if (requestEpoch !== epochRef.current) {
          return undefined;
        }
        setError(
          caught instanceof Error && caught.message.trim().length > 0
            ? caught.message
            : "Could not verify access to open this selection.",
        );
        return undefined;
      } finally {
        busyCountRef.current = Math.max(0, busyCountRef.current - 1);
        if (mounted.current && busyCountRef.current === 0) setBusy(false);
      }
    },
    [applyState, broadcastAuthInvalidation, client],
  );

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
      authInvalidationEpoch,
      notifyAuthFailure,
      subscribeAuthInvalidation,
      isSaved,
      follow,
      unfollow,
      toggle,
      clearSaved,
      requestBriefing,
      dismissBriefing,
      resolveOpen,
      refresh,
    }),
    [
      authInvalidationEpoch,
      busy,
      clearSaved,
      dismissBriefing,
      error,
      follow,
      isSaved,
      loading,
      notifyAuthFailure,
      refresh,
      requestBriefing,
      resolveOpen,
      state,
      subscribeAuthInvalidation,
      supported,
      toggle,
      unfollow,
    ],
  );
}
