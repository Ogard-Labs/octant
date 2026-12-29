import { useCallback, useEffect, useMemo, useRef } from "react";
import { documentIsVisible, scheduleVisibleInterval } from "../polling/documentVisibility";

export type ThreadListRefreshTrigger = "initial" | "interval" | "notice" | "resume";

export interface ThreadListRefreshOptions<TResult> {
  /** Whether passive thread-list refreshes are active. */
  readonly enabled: boolean;
  /**
   * Active client or reader identity. Replacing it aborts the active lifetime
   * and invalidates any in-flight reads from the previous client.
   */
  readonly client: object | ((...args: never[]) => unknown);
  /**
   * Periodic visible refresh interval in milliseconds. Values `<= 0` disable
   * timers and operate in feed-only mode (notices + visibility resume).
   */
  readonly intervalMs: number;
  /** Monotonic change-feed revision; bumping it requests a coalesced refresh. */
  readonly changeRevision?: number | undefined;
  /** Run an immediate refresh when enabled with `intervalMs > 0`. */
  readonly runImmediately?: boolean | undefined;
  /**
   * Run one initial refresh when enabled in feed-only mode (`intervalMs <= 0`)
   * and `changeRevision` is not already positive.
   */
  readonly runInitialWhenFeedOnly?: boolean | undefined;
  /** Invalidate an in-flight passive read if the document hides before it settles. */
  readonly invalidateOnHide?: boolean | undefined;
  /** Optional external generation sampled before each passive read starts. */
  readonly sampleGeneration?: (() => number) | undefined;
  /** Execute one navigation read against the active client. */
  readonly read: (signal: AbortSignal) => Promise<TResult>;
  /** Apply a non-stale successful passive read. */
  readonly onSuccess: (
    result: TResult,
    meta: {
      readonly token: number;
      readonly trigger: ThreadListRefreshTrigger;
      readonly startGeneration: number | undefined;
    },
  ) => void;
  /** Optional failure callback for background reads; last usable rows stay intact. */
  readonly onError?: ((error: unknown) => void) | undefined;
}

export interface ThreadListRefreshController {
  /** Request a coalesced passive refresh (at most one follow-up while reading). */
  readonly request: (trigger?: ThreadListRefreshTrigger) => void;
  /** Reserve a newer ordering token for an explicit read or bootstrap. */
  readonly nextToken: () => number;
  /** Commit an authoritative bootstrap or replacement, rejecting older reads. */
  readonly commitExternal: () => number;
  /**
   * Accept `token` only if no newer read or external commit has already landed.
   * When `requireLatest` is true, any newer in-flight token also rejects `token`.
   */
  readonly accept: (token: number, options?: { readonly requireLatest?: boolean }) => boolean;
}

/**
 * Shared passive thread-list refresh lifecycle across Chat, Work and Code.
 *
 * Coalesces bursts of notices or ticks during an in-flight read into at most
 * one follow-up read, pauses periodic polling while the document is hidden,
 * catches up on visibility resume, and rejects stale answers after a newer
 * refresh, client replacement or disposal.
 */
export function useThreadListRefresh<TResult>(
  options: ThreadListRefreshOptions<TResult>,
): ThreadListRefreshController {
  const {
    enabled,
    client,
    intervalMs,
    changeRevision,
    runImmediately = false,
    runInitialWhenFeedOnly = false,
    invalidateOnHide = false,
  } = options;

  const issuedRef = useRef(0);
  const appliedRef = useRef(0);
  const readRef = useRef(options.read);
  readRef.current = options.read;
  const onSuccessRef = useRef(options.onSuccess);
  onSuccessRef.current = options.onSuccess;
  const onErrorRef = useRef(options.onError);
  onErrorRef.current = options.onError;
  const sampleGenerationRef = useRef(options.sampleGeneration);
  sampleGenerationRef.current = options.sampleGeneration;
  const changeRevisionRef = useRef(changeRevision);
  changeRevisionRef.current = changeRevision;
  const requestImplRef = useRef<((trigger: ThreadListRefreshTrigger) => void) | undefined>(
    undefined,
  );
  const notifyRevisionRef = useRef<((revision: number) => void) | undefined>(undefined);
  // Carry unfulfilled demand across effect replacement (StrictMode double-mount,
  // intervalMs changes to 0, etc.) for the same client so aborted reads never drop work.
  const pendingDemandRef = useRef<
    | {
        readonly client: object | ((...args: never[]) => unknown);
        readonly trigger: ThreadListRefreshTrigger;
      }
    | undefined
  >(undefined);
  // Highest positive changeRevision for the current client whose read actually
  // succeeded and applied while visible.
  const lastConsumedRevisionRef = useRef<{
    readonly client: object | ((...args: never[]) => unknown);
    readonly value: number | undefined;
  }>({ client, value: undefined });

  const nextToken = useCallback((): number => {
    issuedRef.current += 1;
    return issuedRef.current;
  }, []);

  const commitExternal = useCallback((): number => {
    issuedRef.current += 1;
    appliedRef.current = issuedRef.current;
    return appliedRef.current;
  }, []);

  const accept = useCallback(
    (token: number, acceptOptions?: { readonly requireLatest?: boolean }): boolean => {
      if (token <= appliedRef.current) return false;
      if (acceptOptions?.requireLatest === true && token !== issuedRef.current) return false;
      appliedRef.current = token;
      return true;
    },
    [],
  );

  const request = useCallback((trigger: ThreadListRefreshTrigger = "notice") => {
    requestImplRef.current?.(trigger);
  }, []);

  useEffect(() => {
    if (!enabled) {
      pendingDemandRef.current = undefined;
      lastConsumedRevisionRef.current = { client, value: undefined };
      return undefined;
    }
    const lifetime = new AbortController();
    let inFlight = false;
    let activeTrigger: ThreadListRefreshTrigger | undefined;
    let pending = false;
    let pendingTrigger: ThreadListRefreshTrigger = "notice";
    let hidden = !documentIsVisible();
    let coveredRevision: number | undefined =
      lastConsumedRevisionRef.current.client === client
        ? lastConsumedRevisionRef.current.value
        : undefined;

    const consumedForClient = (): number | undefined =>
      lastConsumedRevisionRef.current.client === client
        ? lastConsumedRevisionRef.current.value
        : undefined;

    const drain = async (): Promise<void> => {
      if (inFlight || lifetime.signal.aborted || !documentIsVisible()) return;
      inFlight = true;
      try {
        while (pending && !lifetime.signal.aborted && documentIsVisible()) {
          pending = false;
          const trigger = pendingTrigger;
          pendingTrigger = "notice";
          activeTrigger = trigger;
          const readRevision = changeRevisionRef.current;
          const token = ++issuedRef.current;
          const startGeneration = sampleGenerationRef.current?.();
          try {
            const result = await readRef.current(lifetime.signal);
            if (lifetime.signal.aborted) return;
            if (!documentIsVisible()) {
              // Preserve a catch-up refresh so feed-only mode drains on resume
              // instead of silently dropping the discarded hidden response.
              coveredRevision = consumedForClient();
              pending = true;
              pendingTrigger = "resume";
              return;
            }
            const invalidated = token <= appliedRef.current;
            onSuccessRef.current(result, { token, trigger, startGeneration });
            if (!invalidated && readRevision !== undefined && readRevision > 0) {
              const previous = consumedForClient() ?? 0;
              const nextConsumed = Math.max(previous, readRevision);
              lastConsumedRevisionRef.current = { client, value: nextConsumed };
              coveredRevision = Math.max(coveredRevision ?? 0, nextConsumed);
            }
          } catch (error) {
            if (lifetime.signal.aborted) return;
            if (!documentIsVisible()) {
              // Requeue demand when an in-flight read rejects while hidden so
              // feed-only mode retries once visibility is restored.
              coveredRevision = consumedForClient();
              pending = true;
              pendingTrigger = "resume";
              return;
            }
            if (token <= appliedRef.current) continue;
            onErrorRef.current?.(error);
          } finally {
            activeTrigger = undefined;
          }
        }
      } finally {
        inFlight = false;
        activeTrigger = undefined;
      }
    };

    const enqueue = (trigger: ThreadListRefreshTrigger) => {
      if (lifetime.signal.aborted) return;
      // Preserve interval/resume triggers so callers that perform extra work on
      // timer or resume ticks do not lose that signal to a concurrent notice.
      if (!pending || trigger === "interval" || trigger === "resume") {
        pendingTrigger = trigger;
      }
      const currentRevision = changeRevisionRef.current;
      if (currentRevision !== undefined && currentRevision > 0) {
        coveredRevision = Math.max(coveredRevision ?? 0, currentRevision);
      }
      pending = true;
      void drain();
    };
    const notifyRevision = (revision: number) => {
      if (lifetime.signal.aborted) return;
      if (coveredRevision !== undefined && coveredRevision >= revision) return;
      enqueue("notice");
    };
    requestImplRef.current = enqueue;
    notifyRevisionRef.current = notifyRevision;

    let stopTimer: (() => void) | undefined;
    const onFeedVisibility = () => {
      if (!documentIsVisible()) {
        hidden = true;
        if (invalidateOnHide) {
          issuedRef.current += 1;
          appliedRef.current = issuedRef.current;
          if (inFlight) {
            coveredRevision = consumedForClient();
            pending = true;
            pendingTrigger = "resume";
          }
        }
        return;
      }
      const resumed = hidden;
      hidden = false;
      if (pending) {
        if (resumed) pendingTrigger = "resume";
        void drain();
      }
    };

    const carried = pendingDemandRef.current;
    pendingDemandRef.current = undefined;
    const carriedForClient =
      carried !== undefined && carried.client === client ? carried : undefined;

    if (intervalMs > 0) {
      stopTimer = scheduleVisibleInterval(
        () => {
          const trigger: ThreadListRefreshTrigger = hidden ? "resume" : "interval";
          hidden = false;
          enqueue(trigger);
        },
        Math.max(10, intervalMs),
        {
          runImmediately,
          onHidden: () => {
            hidden = true;
            if (invalidateOnHide) {
              issuedRef.current += 1;
              appliedRef.current = issuedRef.current;
            }
          },
        },
      );
      if (!inFlight && !pending) {
        if (carriedForClient !== undefined) {
          enqueue(carriedForClient.trigger);
        } else {
          const currentRevision = changeRevisionRef.current;
          if (
            currentRevision !== undefined &&
            currentRevision > 0 &&
            (coveredRevision === undefined || coveredRevision < currentRevision)
          ) {
            enqueue("notice");
          }
        }
      }
    } else {
      if (typeof document !== "undefined") {
        document.addEventListener("visibilitychange", onFeedVisibility);
      }
      if (carriedForClient !== undefined) {
        enqueue(carriedForClient.trigger);
      } else if (
        runInitialWhenFeedOnly &&
        (changeRevisionRef.current === undefined || changeRevisionRef.current <= 0)
      ) {
        enqueue("initial");
      } else {
        const currentRevision = changeRevisionRef.current;
        if (
          currentRevision !== undefined &&
          currentRevision > 0 &&
          (coveredRevision === undefined || coveredRevision < currentRevision)
        ) {
          enqueue("notice");
        }
      }
    }

    return () => {
      if (inFlight || pending) {
        const carriedTrigger: ThreadListRefreshTrigger =
          pending && (pendingTrigger === "interval" || pendingTrigger === "resume")
            ? pendingTrigger
            : (activeTrigger ?? pendingTrigger);
        pendingDemandRef.current = { client, trigger: carriedTrigger };
      }
      lifetime.abort();
      pending = false;
      issuedRef.current += 1;
      appliedRef.current = issuedRef.current;
      if (requestImplRef.current === enqueue) requestImplRef.current = undefined;
      if (notifyRevisionRef.current === notifyRevision) notifyRevisionRef.current = undefined;
      stopTimer?.();
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onFeedVisibility);
      }
    };
  }, [client, enabled, intervalMs, invalidateOnHide, runImmediately, runInitialWhenFeedOnly]);

  const lastObservedRevision = useRef<{
    readonly client: object | ((...args: never[]) => unknown);
    readonly enabled: boolean;
    readonly value: number | undefined;
  }>({ client, enabled: false, value: undefined });

  useEffect(() => {
    const previous = lastObservedRevision.current;
    lastObservedRevision.current = { client, enabled, value: changeRevision };
    if (!enabled || changeRevision === undefined || changeRevision <= 0) return;
    const alreadyObserved =
      previous.client === client &&
      previous.enabled === enabled &&
      previous.value === changeRevision;
    const alreadyConsumed =
      lastConsumedRevisionRef.current.client === client &&
      lastConsumedRevisionRef.current.value !== undefined &&
      lastConsumedRevisionRef.current.value >= changeRevision;
    if (alreadyObserved && alreadyConsumed) {
      return;
    }
    notifyRevisionRef.current?.(changeRevision);
  }, [client, enabled, changeRevision]);

  return useMemo(
    () => ({ request, nextToken, commitExternal, accept }),
    [request, nextToken, commitExternal, accept],
  );
}
