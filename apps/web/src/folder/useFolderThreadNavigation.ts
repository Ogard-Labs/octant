import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type {
  CoordinatorProgressLine,
  ThreadLiveStep,
  ThreadTurnProgress,
  ThreadUsageLimited,
  WorkStatusDatedItem,
  ThreadWithFolderGrant,
  FolderThreadBootstrap,
  FolderThreadNavigation,
  ThreadId,
} from "@octant/contracts";
import type { FolderThreadClient } from "@octant/client-runtime/folder-thread-client";
import { lastTurnTimes, threadActivityTime } from "@octant/domain/thread-completion-policy";
import { readableActivitySequence } from "@octant/domain/thread-read-policy";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRetainedRecord } from "../polling/useRetainedRecord";
import { samePollingData } from "../polling/samePollingData";
import type { ThreadNavigationItem } from "../shell/navigationModel";
import type { ThreadReadSync } from "../threads/threadReadSync";
import { useThreadListRefresh } from "../threads/useThreadListRefresh";
import { useThreadReadState } from "../threads/useThreadReadState";
import type { FolderThreadReadCursorStore } from "./folderThreadReadCursors";

export type FolderThreadNavigationStatus = "loading" | "ready" | "unavailable";

/**
 * When each folder thread's last turn moved, by thread id. A navigation read and
 * a bootstrap both carry it on their runtime rows; an older host lists none.
 */
export function workLastTurnTimes(
  read:
    | {
        readonly runtime: ReadonlyArray<{
          readonly threadId: string;
          readonly lastTurnAt?: string | undefined;
        }>;
      }
    | undefined,
): ReadonlyMap<string, string> {
  return lastTurnTimes<string>(read?.runtime ?? []);
}

export function buildFolderThreadNavigation(
  threads: ReadonlyArray<ThreadWithFolderGrant>,
  runtime: ReadonlyArray<{
    readonly threadId: ThreadId;
    readonly executing: boolean;
    readonly awaitingInput?: boolean | undefined;
    readonly awaitingKind?: "approval" | "user-input" | undefined;
    readonly askEndsOnArchive?: true | undefined;
    readonly followUpDue?: WorkStatusDatedItem | undefined;
    readonly turnStartedAt?: string | undefined;
    readonly liveStep?: ThreadLiveStep | undefined;
    readonly turnProgress?: ThreadTurnProgress | undefined;
    readonly limited?: ThreadUsageLimited | undefined;
    readonly latestTurnFailed?: true | undefined;
    readonly stoppedTurnId?: string | undefined;
    readonly waitingSince?: string | undefined;
    readonly runningSubagentCount?: number | undefined;
    readonly runningTerminalCount?: number | undefined;
    readonly coordinatorProgress?: CoordinatorProgressLine | undefined;
    readonly routineBackgroundOnly?: true | undefined;
    readonly notableLastSequence?: number | undefined;
    readonly lastSequence?: number | undefined;
    readonly lastTurnAt?: string | undefined;
  }> = [],
  coordinatorThreadIds: ReadonlyArray<ThreadId> = [],
  /**
   * Whether this device has read the thread through that position. A row the
   * host gave no position (an older host) is never asked, so it never reads
   * unread.
   */
  unreadAt?: (threadId: string, lastSequence: number) => boolean,
  projectConversationIds: ReadonlyArray<ThreadId> = [],
): ReadonlyArray<ThreadNavigationItem> {
  const runtimeByThread = new Map(runtime.map((entry) => [String(entry.threadId), entry] as const));
  const coordinatorSet = new Set(coordinatorThreadIds.map(String));
  const projectConversationSet = new Set(projectConversationIds.map(String));
  const activeThreads = threads.filter(
    (thread) => thread.lifecycle !== "archived" && thread.lifecycle !== "deleted",
  );
  const titleByThread = new Map(
    activeThreads.map(
      (thread) =>
        [
          String(thread.id),
          projectConversationSet.has(String(thread.id)) ? "Project conversation" : thread.title,
        ] as const,
    ),
  );
  const activeWorkerOwners = new Set(
    activeThreads
      .filter(
        (thread) =>
          thread.coordinatorThreadId !== undefined &&
          (thread.coordinatorMode ?? THREAD_ROUTE.folder) === THREAD_ROUTE.folder,
      )
      .map((thread) => String(thread.coordinatorThreadId)),
  );
  return activeThreads.map((thread) => {
    const live = runtimeByThread.get(String(thread.id));
    const coordinatorId =
      thread.coordinatorThreadId === undefined ? undefined : String(thread.coordinatorThreadId);
    const coordinatorMode =
      coordinatorId === undefined ? undefined : (thread.coordinatorMode ?? THREAD_ROUTE.folder);
    const coordinatorTitle =
      coordinatorId === undefined || coordinatorMode !== THREAD_ROUTE.folder
        ? undefined
        : titleByThread.get(coordinatorId);
    const isProjectConversation =
      coordinatorId === undefined && projectConversationSet.has(String(thread.id));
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
      ...(unreadAt === undefined || live?.lastSequence === undefined
        ? {}
        : {
            unread: unreadAt(
              String(thread.id),
              readableActivitySequence({
                lastSequence: live.lastSequence,
                routineBackgroundOnly: live.routineBackgroundOnly,
                notableLastSequence: live.notableLastSequence,
              }) ?? 0,
            ),
          }),
      ...(live?.awaitingKind === undefined ? {} : { awaitingKind: live.awaitingKind }),
      ...(live?.askEndsOnArchive === true ? { askEndsOnArchive: true as const } : {}),
      ...(live?.followUpDue === undefined ? {} : { followUpDue: live.followUpDue }),
      ...(live?.turnStartedAt === undefined ? {} : { turnStartedAt: live.turnStartedAt }),
      ...(live?.liveStep === undefined ? {} : { liveStep: live.liveStep }),
      ...(live?.turnProgress === undefined ? {} : { turnProgress: live.turnProgress }),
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
      ...(live?.coordinatorProgress === undefined
        ? {}
        : { coordinatorProgress: live.coordinatorProgress }),
      projectId: String(thread.projectId),
      providerInstanceId: String(thread.providerInstanceId),
      modelId: String(thread.modelId),
      createdAt: thread.createdAt,
      // The row is ordered and aged by when the thread last moved, which a
      // pin, a rename or a snooze leaves alone. A turn leaves the thread's
      // record where it was, so the host lists its last turn apart.
      updatedAt: threadActivityTime<string>({
        updatedAt: thread.updatedAt,
        quietUpdate: thread.quietUpdate,
        lastTurnAt: live?.lastTurnAt,
      }),
      ...(thread.completedAt === undefined ? {} : { completedAt: thread.completedAt }),
      ...(thread.completionConfirmed === true ? { workDone: true } : {}),
      ...(thread.snooze === undefined ? {} : { snooze: thread.snooze }),
      ...(thread.pinned === true ? { pinned: true } : {}),
      ...(thread.restartContinuationOff === true ? { restartContinuationOff: true } : {}),
      ...(thread.autoSettle === "never" ? { autoSettle: "never" as const } : {}),
      ...(thread.messageWake === true ? { messageWake: true } : {}),
      ...(coordinatorId === undefined &&
      (coordinatorSet.has(String(thread.id)) || projectConversationSet.has(String(thread.id)))
        ? { coordinator: true }
        : {}),
      ...(isProjectConversation
        ? {
            projectConversation: true as const,
            projectConversationUsed:
              (live?.lastSequence ?? 0) > 0 ||
              live?.lastTurnAt !== undefined ||
              live?.executing === true ||
              live?.awaitingInput === true ||
              live?.coordinatorProgress !== undefined ||
              thread.pinned === true ||
              activeWorkerOwners.has(String(thread.id)),
          }
        : {}),
      ...(coordinatorId === undefined
        ? {}
        : {
            coordinatorThreadId: coordinatorId,
            ...(coordinatorMode === undefined ? {} : { coordinatorMode }),
          }),
      ...(coordinatorTitle === undefined ? {} : { coordinatorTitle }),
      ...(thread.coordinatorWakeOff === true ? { coordinatorWakeOff: true } : {}),
    };
  });
}

export interface UseFolderThreadNavigationOptions {
  readonly navigationRefreshMs?: number;
  readonly changeRevision?: number;
  /** Where this device records what it has read; absent leaves Work without read state. */
  readonly readCursorStore?: FolderThreadReadCursorStore;
  /** Where the host's read state is observed; absent, this device's own cursors decide. */
  readonly readSync?: ThreadReadSync;
  /** The folder thread in view, which counts as read as its position moves. */
  readonly watchedThreadId?: string | undefined;
}

export function useFolderThreadNavigation(
  client: Pick<FolderThreadClient, "bootstrap" | "navigation">,
  options: UseFolderThreadNavigationOptions = {},
) {
  const navigationRefreshMs = options.navigationRefreshMs ?? 1_000;
  const [bootstrap, setBootstrap] = useState<FolderThreadBootstrap | FolderThreadNavigation>();
  const [status, setStatus] = useState<FolderThreadNavigationStatus>("loading");
  const [errorMessage, setErrorMessage] = useState<string>();
  const mounted = useRef(true);
  const bootstrapped = useRef(false);
  const clientRef = useRef(client);
  clientRef.current = client;

  const listRefresh = useThreadListRefresh({
    enabled: bootstrap !== undefined,
    // Compared by the navigation reader function so inline wrapper objects do
    // not restart timers while real client replacements abort and invalidate.
    client: client.navigation,
    intervalMs: navigationRefreshMs,
    changeRevision: options.changeRevision,
    invalidateOnHide: true,
    read: () => clientRef.current.navigation(),
    onSuccess: (next, { token }) => {
      if (!mounted.current || !listRefresh.accept(token, { requireLatest: true })) return;
      setBootstrap((current) =>
        current !== undefined && samePollingData(current, next) ? current : next,
      );
    },
  });

  const refresh = useCallback(async () => {
    const token = listRefresh.nextToken();
    if (!bootstrapped.current) setStatus("loading");
    setErrorMessage(undefined);
    try {
      const next = await clientRef.current.bootstrap();
      if (!mounted.current || !listRefresh.accept(token, { requireLatest: true })) return false;
      bootstrapped.current = true;
      setBootstrap(next);
      setStatus("ready");
      return true;
    } catch (error) {
      if (!mounted.current || !listRefresh.accept(token, { requireLatest: true })) return false;
      setStatus("unavailable");
      setErrorMessage(
        error instanceof Error && error.message.trim() !== ""
          ? error.message
          : "Some threads are unavailable.",
      );
      return false;
    }
  }, [listRefresh]);

  useEffect(() => {
    mounted.current = true;
    void refresh();
    return () => {
      mounted.current = false;
      listRefresh.commitExternal();
    };
  }, [listRefresh, refresh]);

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

  const readStore = options.readCursorStore;
  // Each thread's last turn position as the host reports it. A navigation
  // read carries it on the runtime rows; the first bootstrap also lists it.
  const positions = useMemo(() => {
    const byThread = new Map<string, number>();
    const activity = bootstrap !== undefined && "activity" in bootstrap ? bootstrap.activity : [];
    for (const entry of activity ?? []) byThread.set(String(entry.threadId), entry.lastSequence);
    for (const row of bootstrap?.runtime ?? []) {
      if (row.lastSequence !== undefined) byThread.set(String(row.threadId), row.lastSequence);
    }
    return byThread;
  }, [bootstrap]);
  // How far the host says its person has read each thread, from the activity
  // entries and the runtime rows, which carry it.
  const hostReadRows = useMemo(() => {
    const rows = [
      ...(bootstrap !== undefined && "activity" in bootstrap ? (bootstrap.activity ?? []) : []),
      ...(bootstrap?.runtime ?? []),
    ];
    return rows.map((row) => ({
      threadId: String(row.threadId),
      readThrough: row.readThrough,
      markedUnread: row.markedUnread,
    }));
  }, [bootstrap]);
  const readState = useThreadReadState({
    mode: THREAD_ROUTE.folder,
    readCursorStore: readStore,
    readSync: options.readSync,
    hostRows: hostReadRows,
    hasObservedRows: positions.size > 0,
  });
  // A first look at this host starts with nothing to review, not its whole
  // past. The store ignores this once the host has a baseline. A host that
  // listed its activity and had none starts at zero, so its first turn after
  // this look reads as unread instead of becoming the baseline.
  const listedActivity =
    bootstrap !== undefined && "activity" in bootstrap && bootstrap.activity !== undefined;
  useEffect(() => {
    if (readStore === undefined) return;
    if (positions.size > 0) readStore.seedBaseline(Math.max(...positions.values()));
    else if (listedActivity) readStore.seedBaseline(0);
  }, [listedActivity, positions, readStore]);
  const watchedThreadId = options.watchedThreadId;
  const watchedPosition =
    watchedThreadId === undefined ? undefined : positions.get(watchedThreadId);
  // The thread in view is read as its turns land, as in Chat and Code.
  useEffect(() => {
    if (readStore === undefined || watchedThreadId === undefined || watchedPosition === undefined) {
      return;
    }
    readStore.markDeferred(watchedThreadId, watchedPosition);
  }, [readStore, watchedPosition, watchedThreadId]);
  const unreadAt = readStore === undefined ? undefined : readState.isUnread;
  const navigation = useMemo(
    () =>
      buildFolderThreadNavigation(
        bootstrap?.threads ?? [],
        (bootstrap?.runtime ?? []).map((row) => {
          // A bootstrap may list a position only in its activity.
          const position = row.lastSequence ?? positions.get(String(row.threadId));
          return position === undefined ? row : { ...row, lastSequence: position };
        }),
        bootstrap?.coordinatorThreadIds ?? [],
        unreadAt,
        bootstrap?.projectConversationIds ?? [],
      ),
    [bootstrap, positions, unreadAt],
  );

  // The threads as the list holds them, and this window's own command answers
  // that have not rendered yet. A chained row command (Undo's reopen, then
  // pin) is sent before the answer to the one before it has rendered, so it
  // reads the thread here: the rendered list alone would hand it the version
  // from before that answer, and the host would refuse it as stale.
  const listedThreads = useRef<ReadonlyArray<ThreadWithFolderGrant>>([]);
  listedThreads.current = bootstrap?.threads ?? [];
  const answeredThreads = useRef(new Map<string, ThreadWithFolderGrant>());
  const threadNow = useCallback((threadId: string): ThreadWithFolderGrant | undefined => {
    const listed = listedThreads.current.find((candidate) => String(candidate.id) === threadId);
    const answered = answeredThreads.current.get(threadId);
    if (answered === undefined) return listed;
    if (listed !== undefined && answered.version > listed.version) return answered;
    // The list caught up, or no longer holds the thread: the caller then asks
    // the host, which may have moved it since.
    answeredThreads.current.delete(threadId);
    return listed;
  }, []);

  // A restored thread is not in the list, which holds no archived thread, so
  // its answer lists it again; any other answer only replaces a listed row.
  const applyThread = useCallback((thread: ThreadWithFolderGrant) => {
    answeredThreads.current.set(String(thread.id), thread);
    setBootstrap((current) => {
      if (current === undefined) return current;
      const index = current.threads.findIndex((candidate) => candidate.id === thread.id);
      if (index === -1) {
        return thread.lifecycle === "active"
          ? { ...current, threads: [...current.threads, thread] }
          : current;
      }
      const threads = current.threads.slice();
      threads[index] = thread;
      return { ...current, threads };
    });
  }, []);

  // The row menu's and the Review page's Mark as read: the user's own gesture,
  // so the freshest position this window holds is what they declare seen.
  const markThreadRead = useCallback(
    (threadId: string) => {
      readStore?.mark(threadId, positions.get(threadId) ?? 0);
    },
    [positions, readStore],
  );
  const markThreadUnread = useCallback(
    (threadId: string) => {
      readStore?.unmark(threadId);
    },
    [readStore],
  );

  // One identity while nothing in it moved; see useRetainedRecord.
  return useRetainedRecord({
    applyThread,
    bootstrap,
    errorMessage,
    markThreadRead,
    markThreadUnread,
    navigation,
    refresh,
    status,
    threadNow,
  });
}
