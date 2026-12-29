import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type { ThreadId } from "@octant/contracts";
import type { CoordinatorWorkspaceGraphSnapshot } from "@octant/contracts/coordinator-delegation-graph";
import { useCallback, useEffect, useRef, useState } from "react";

const GRAPH_POLL_MS = 4_000;

export interface CoordinatorWorkspaceGraphState {
  readonly supported: boolean;
  readonly loading: boolean;
  readonly snapshot?: CoordinatorWorkspaceGraphSnapshot;
  readonly stale: boolean;
  readonly error?: string;
  readonly refresh: () => void;
}

/**
 * Read-only subscription to the coordinator's live dependency graph, spend,
 * automatic-start records, and first-turn fallback reviews. Opening, moving,
 * or refreshing this hook performs only GET reads and starts no work.
 */
export function useCoordinatorWorkspaceGraph(input: {
  readonly client: Pick<CheckoutThreadClient, "readCoordinatorGraph"> | undefined;
  readonly coordinatorThreadId: ThreadId | undefined;
  readonly enabled: boolean;
  readonly pollMs?: number;
  readonly revision?: number;
}): CoordinatorWorkspaceGraphState {
  const { client, coordinatorThreadId, enabled, pollMs = GRAPH_POLL_MS, revision = 0 } = input;
  const reader = client?.readCoordinatorGraph;
  const supported = reader !== undefined && coordinatorThreadId !== undefined;
  const [state, setState] = useState<{
    readonly forId?: string;
    readonly loading: boolean;
    readonly snapshot?: CoordinatorWorkspaceGraphSnapshot;
    readonly stale: boolean;
    readonly error?: string;
  }>({ loading: false, stale: false });
  const [refreshTick, setRefreshTick] = useState(0);
  const requestCounter = useRef(0);

  const refresh = useCallback(() => {
    setRefreshTick((current) => current + 1);
  }, []);

  useEffect(() => {
    if (!enabled || !supported || reader === undefined || coordinatorThreadId === undefined) {
      return undefined;
    }
    const threadKey = String(coordinatorThreadId);
    let disposed = false;
    let activeController: AbortController | undefined;

    const load = async (initial: boolean) => {
      activeController?.abort();
      const controller = new AbortController();
      activeController = controller;
      const sequence = ++requestCounter.current;
      if (initial) {
        setState((current) => ({
          ...(current.forId === threadKey ? current : { stale: false }),
          forId: threadKey,
          loading: current.forId !== threadKey || current.snapshot === undefined,
        }));
      }
      try {
        const next = await reader(coordinatorThreadId, controller.signal);
        if (disposed || sequence !== requestCounter.current) return;
        setState({
          forId: threadKey,
          loading: false,
          snapshot: next,
          stale: false,
        });
      } catch (caught) {
        if (disposed || controller.signal.aborted || sequence !== requestCounter.current) return;
        const message =
          caught instanceof Error && caught.message.length > 0
            ? caught.message
            : "Could not refresh live worker status from this computer.";
        setState((current) => ({
          ...(current.forId === threadKey && current.snapshot !== undefined
            ? { snapshot: current.snapshot }
            : {}),
          forId: threadKey,
          loading: false,
          stale: true,
          error: message,
        }));
      }
    };

    void load(true);
    const interval =
      pollMs > 0
        ? window.setInterval(() => {
            void load(false);
          }, pollMs)
        : undefined;
    return () => {
      disposed = true;
      activeController?.abort();
      if (interval !== undefined) window.clearInterval(interval);
    };
  }, [enabled, supported, reader, coordinatorThreadId, pollMs, refreshTick, revision]);

  if (!supported) {
    return { supported: false, loading: false, stale: false, refresh };
  }
  const sameThread = state.forId === String(coordinatorThreadId);
  return {
    supported: true,
    loading: sameThread ? state.loading : enabled,
    ...(sameThread && state.snapshot !== undefined ? { snapshot: state.snapshot } : {}),
    stale: sameThread ? state.stale : false,
    ...(sameThread && state.error !== undefined ? { error: state.error } : {}),
    refresh,
  };
}
