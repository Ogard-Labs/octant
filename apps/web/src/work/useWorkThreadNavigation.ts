import type {
  ThreadLiveStep,
  ThreadUsageLimited,
  WorkStatusDatedItem,
  WorkThread,
  WorkThreadBootstrap,
  WorkThreadNavigation,
} from "@octant/contracts";
import type { WorkThreadClient } from "@octant/client-runtime/work-thread-client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRetainedRecord } from "../polling/useRetainedRecord";
import { documentIsVisible, scheduleVisibleInterval } from "../polling/documentVisibility";
import { samePollingData } from "../polling/samePollingData";
import type { ChatThreadNavigationItem } from "../shell/navigationModel";

export type WorkThreadNavigationStatus = "loading" | "ready" | "unavailable";

export function buildWorkThreadNavigation(
  threads: ReadonlyArray<WorkThread>,
  runtime: ReadonlyArray<{
    readonly threadId: WorkThread["id"];
    readonly executing: boolean;
    readonly awaitingInput?: boolean | undefined;
    readonly awaitingKind?: "approval" | "user-input" | undefined;
    readonly followUpDue?: WorkStatusDatedItem | undefined;
    readonly turnStartedAt?: string | undefined;
    readonly liveStep?: ThreadLiveStep | undefined;
    readonly limited?: ThreadUsageLimited | undefined;
    readonly latestTurnFailed?: true | undefined;
    readonly stoppedTurnId?: string | undefined;
    readonly waitingSince?: string | undefined;
    readonly runningSubagentCount?: number | undefined;
    readonly runningTerminalCount?: number | undefined;
  }> = [],
  coordinatorThreadIds: ReadonlyArray<WorkThread["id"]> = [],
): ReadonlyArray<ChatThreadNavigationItem> {
  const runtimeByThread = new Map(runtime.map((entry) => [String(entry.threadId), entry] as const));
  const coordinatorSet = new Set(coordinatorThreadIds.map(String));
  const titleByThread = new Map(
    threads.map((thread) => [String(thread.id), thread.title] as const),
  );
  return threads
    .filter((thread) => thread.lifecycle !== "archived" && thread.lifecycle !== "deleted")
    .map((thread) => {
      const live = runtimeByThread.get(String(thread.id));
      const coordinatorId =
        thread.coordinatorThreadId === undefined ? undefined : String(thread.coordinatorThreadId);
      const coordinatorTitle =
        coordinatorId === undefined ? undefined : titleByThread.get(coordinatorId);
      return {
        // A held turn is still executing while its approval or question waits
        // on the person, so attention outranks executing here.
        ...(live?.awaitingInput === true
          ? { activity: "attention" as const }
          : live?.executing === true
            ? { activity: "working" as const }
            : {}),
        threadId: String(thread.id),
        title: thread.title,
        ...(live?.awaitingKind === undefined ? {} : { awaitingKind: live.awaitingKind }),
        ...(live?.followUpDue === undefined ? {} : { followUpDue: live.followUpDue }),
        ...(live?.turnStartedAt === undefined ? {} : { turnStartedAt: live.turnStartedAt }),
        ...(live?.liveStep === undefined ? {} : { liveStep: live.liveStep }),
        ...(live?.limited === undefined ? {} : { limited: live.limited }),
        ...(live?.latestTurnFailed === true ? { latestTurnFailed: true as const } : {}),
        ...(live?.stoppedTurnId === undefined ? {} : { stopId: String(live.stoppedTurnId) }),
        ...(live?.waitingSince === undefined ? {} : { waitingSince: live.waitingSince }),
        ...(live?.runningSubagentCount !== undefined && live.runningSubagentCount > 0
          ? { runningSubagentCount: live.runningSubagentCount }
          : {}),
        ...(live?.runningTerminalCount !== undefined && live.runningTerminalCount > 0
          ? { runningTerminalCount: live.runningTerminalCount }
          : {}),
        projectId: String(thread.projectId),
        providerInstanceId: String(thread.providerInstanceId),
        modelId: String(thread.modelId),
        createdAt: thread.createdAt,
        updatedAt: thread.updatedAt,
        ...(thread.completedAt === undefined ? {} : { completedAt: thread.completedAt }),
        ...(thread.completionConfirmed === true ? { workDone: true } : {}),
        ...(thread.snooze === undefined ? {} : { snooze: thread.snooze }),
        ...(thread.restartContinuationOff === true ? { restartContinuationOff: true } : {}),
        ...(thread.autoSettle === "never" ? { autoSettle: "never" as const } : {}),
        ...(thread.messageWake === true ? { messageWake: true } : {}),
        ...(coordinatorId === undefined && coordinatorSet.has(String(thread.id))
          ? { coordinator: true }
          : {}),
        ...(coordinatorId === undefined ? {} : { coordinatorThreadId: coordinatorId }),
        ...(coordinatorTitle === undefined ? {} : { coordinatorTitle }),
        ...(thread.coordinatorWakeOff === true ? { coordinatorWakeOff: true } : {}),
      };
    });
}

export interface UseWorkThreadNavigationOptions {
  readonly navigationRefreshMs?: number;
  readonly changeRevision?: number;
}

export function useWorkThreadNavigation(
  client: Pick<WorkThreadClient, "bootstrap" | "navigation">,
  options: UseWorkThreadNavigationOptions = {},
) {
  const navigationRefreshMs = options.navigationRefreshMs ?? 1_000;
  const [bootstrap, setBootstrap] = useState<WorkThreadBootstrap | WorkThreadNavigation>();
  const [status, setStatus] = useState<WorkThreadNavigationStatus>("loading");
  const [errorMessage, setErrorMessage] = useState<string>();
  const mounted = useRef(true);
  const bootstrapped = useRef(false);
  const requestGeneration = useRef(0);
  const clientRef = useRef(client);
  clientRef.current = client;
  const refresh = useCallback(async () => {
    const request = ++requestGeneration.current;
    if (!bootstrapped.current) setStatus("loading");
    setErrorMessage(undefined);
    try {
      const next = await clientRef.current.bootstrap();
      if (!mounted.current || request !== requestGeneration.current) return false;
      bootstrapped.current = true;
      setBootstrap(next);
      setStatus("ready");
      return true;
    } catch (error) {
      if (!mounted.current || request !== requestGeneration.current) return false;
      setStatus("unavailable");
      setErrorMessage(
        error instanceof Error && error.message.trim() !== ""
          ? error.message
          : "Work threads are unavailable.",
      );
      return false;
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void refresh();
    return () => {
      mounted.current = false;
      requestGeneration.current += 1;
    };
  }, [refresh]);

  // A host restart replaces the window's credential and the shell rebuilds its
  // clients with it. The first read may already have been refused with the old
  // one, which left the list on "unauthorized" until a person pressed Retry, so
  // the replacement client reads again by itself.
  // Compared by its read, not by the object: callers may hand in a fresh
  // wrapper on every render. Once a read has succeeded the timer below reads
  // through the new client on its own, so only a list that never loaded needs
  // the nudge.
  const readWith = useRef(client.bootstrap);
  useEffect(() => {
    if (readWith.current === client.bootstrap) return;
    readWith.current = client.bootstrap;
    if (!bootstrapped.current) void refresh();
  }, [client.bootstrap, refresh]);

  // Only the thread in view streams, so the list is re-read from projections
  // on a timer to keep titles, lifecycle, and executing state current for
  // threads nobody is watching. Full bootstrap validates Project roots and
  // must not run in this background path.
  useEffect(() => {
    if (bootstrap === undefined || navigationRefreshMs <= 0) return;
    let cancelled = false;
    let inFlight = false;
    const refreshNavigation = async () => {
      if (!documentIsVisible() || inFlight) return;
      inFlight = true;
      const request = ++requestGeneration.current;
      try {
        const next = await clientRef.current.navigation();
        if (
          cancelled ||
          !mounted.current ||
          !documentIsVisible() ||
          request !== requestGeneration.current
        ) {
          return;
        }
        setBootstrap((current) =>
          current !== undefined && samePollingData(current, next) ? current : next,
        );
      } catch {
        // A refresh that fails leaves the last list on screen.
      } finally {
        inFlight = false;
      }
    };
    const stop = scheduleVisibleInterval(
      () => void refreshNavigation(),
      Math.max(10, navigationRefreshMs),
    );
    const invalidateHiddenRequest = () => {
      if (!documentIsVisible()) requestGeneration.current += 1;
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", invalidateHiddenRequest);
    }
    return () => {
      cancelled = true;
      requestGeneration.current += 1;
      stop();
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", invalidateHiddenRequest);
      }
    };
  }, [bootstrap !== undefined, navigationRefreshMs]);

  useEffect(() => {
    if (
      options.changeRevision === undefined ||
      options.changeRevision <= 0 ||
      !bootstrapped.current
    )
      return;
    let cancelled = false;
    const request = ++requestGeneration.current;
    void clientRef.current
      .navigation()
      .then((next) => {
        if (!cancelled && mounted.current && request === requestGeneration.current) {
          setBootstrap((current) =>
            current !== undefined && samePollingData(current, next) ? current : next,
          );
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      if (request === requestGeneration.current) requestGeneration.current += 1;
    };
  }, [options.changeRevision]);

  const navigation = useMemo(
    () =>
      buildWorkThreadNavigation(
        bootstrap?.threads ?? [],
        bootstrap?.runtime ?? [],
        bootstrap?.coordinatorThreadIds ?? [],
      ),
    [bootstrap],
  );

  const applyThread = useCallback((thread: WorkThread) => {
    setBootstrap((current) => {
      if (current === undefined) return current;
      const index = current.threads.findIndex((candidate) => candidate.id === thread.id);
      if (index === -1) return current;
      const threads = current.threads.slice();
      threads[index] = thread;
      return { ...current, threads };
    });
  }, []);

  // One identity while nothing in it moved; see useRetainedRecord.
  return useRetainedRecord({ applyThread, bootstrap, errorMessage, navigation, refresh, status });
}
