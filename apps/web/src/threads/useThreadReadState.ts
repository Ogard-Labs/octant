import type { ThreadRoute } from "@octant/contracts/thread-route";
import type { ThreadReadState } from "@octant/domain/thread-read-policy";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { readThrough, type ReadCursorStore } from "./readCursorStore";
import { hostReadStates, readStateOf, type ThreadReadSync } from "./threadReadSync";

export interface HostReadRow {
  readonly threadId: string;
  readonly readThrough?: number | undefined;
  readonly markedUnread?: true | undefined;
}

type CursorStorePort = Pick<
  ReadCursorStore<never>,
  "subscribe" | "getSnapshot" | "getBaseline" | "getMarkedUnread" | "hostMarkedUnread"
>;

export interface ThreadReadStateOptions {
  readonly mode: ThreadRoute;
  readonly readCursorStore: CursorStorePort | undefined;
  readonly readSync?: ThreadReadSync | undefined;
  /**
   * Complete-list modes (Work, Code) pass the current list's read-state rows
   * directly. Partial-list modes (Chat) omit this and call `mergeHostRows`.
   */
  readonly hostRows?: ReadonlyArray<HostReadRow> | undefined;
  /**
   * Whether the complete list currently holds at least one activity/position
   * entry so an empty page never tells `readSync` that the host lacks shared
   * read state. Defaults to `(hostRows?.length ?? 0) > 0`.
   */
  readonly hasObservedRows?: boolean | undefined;
  /** Identity key (e.g. client) that clears merged partial host marks when replaced. */
  readonly resetKey?: unknown;
}

export interface ThreadReadStateResult {
  readonly readCursors: ReadonlyMap<string, number>;
  readonly readBaseline: number;
  readonly markedUnread: ReadonlySet<string>;
  readonly hostRead: ReadonlyMap<string, ThreadReadState>;
  readonly stateOf: (threadId: string) => {
    readonly readSequence: number;
    readonly markedUnread: boolean;
  };
  readonly isUnread: (threadId: string, lastSequence: number) => boolean;
  readonly mergeHostRows: (rows: ReadonlyArray<HostReadRow>) => void;
}

const NO_CURSORS: ReadonlyMap<string, number> = new Map();
const NO_MARKED: ReadonlySet<string> = new Set();
const subscribeNothing = () => () => undefined;
const emptyCursors = () => NO_CURSORS;
const zeroBaseline = () => 0;
const emptyMarked = () => NO_MARKED;

/**
 * Shared read-cursor subscription and host read-state reconciliation across
 * Chat, Work and Code.
 *
 * Keeps mode-scoped pending marks and reads isolated per mode even when two
 * modes share identical thread IDs, preserves complete-list vs partial-list
 * host mark merging, and never lets an empty page erase host read state or
 * accidentally acknowledge a thread.
 */
export function useThreadReadState(options: ThreadReadStateOptions): ThreadReadStateResult {
  const { mode, readCursorStore, readSync, hostRows, hasObservedRows, resetKey } = options;

  const readCursors = useSyncExternalStore(
    readCursorStore?.subscribe ?? subscribeNothing,
    readCursorStore?.getSnapshot ?? emptyCursors,
    readCursorStore?.getSnapshot ?? emptyCursors,
  );
  const readBaseline = useSyncExternalStore(
    readCursorStore?.subscribe ?? subscribeNothing,
    readCursorStore?.getBaseline ?? zeroBaseline,
    readCursorStore?.getBaseline ?? zeroBaseline,
  );
  const markedUnread = useSyncExternalStore(
    readCursorStore?.subscribe ?? subscribeNothing,
    readCursorStore?.getMarkedUnread ?? emptyMarked,
    readCursorStore?.getMarkedUnread ?? emptyMarked,
  );

  const [mergedHostRead, setMergedHostRead] = useState<ReadonlyMap<string, ThreadReadState>>(
    () => new Map(),
  );
  useEffect(() => {
    setMergedHostRead((current) => (current.size === 0 ? current : new Map()));
  }, [resetKey]);

  const completeHostRead = useMemo(
    () => (hostRows === undefined ? undefined : hostReadStates(hostRows)),
    [hostRows],
  );
  const hostRead = completeHostRead ?? mergedHostRead;

  const observed = hasObservedRows ?? (hostRows !== undefined && hostRows.length > 0);
  useEffect(() => {
    if (completeHostRead === undefined || readSync === undefined || !observed) return;
    readSync.observe(completeHostRead.size > 0);
  }, [completeHostRead, observed, readSync]);

  useEffect(() => {
    if (completeHostRead === undefined || readCursorStore === undefined) return;
    for (const [threadId, state] of completeHostRead) {
      if (state.markedUnread) readCursorStore.hostMarkedUnread(threadId);
    }
  }, [completeHostRead, readCursorStore]);

  const mergeHostRows = useCallback(
    (rows: ReadonlyArray<HostReadRow>) => {
      // An empty partial page carries no evidence about shared read state or
      // previously observed marks.
      if (rows.length === 0) return;
      readSync?.observe(rows.some((row) => row.readThrough !== undefined));
      const reported = hostReadStates(rows);
      if (readCursorStore !== undefined) {
        for (const [threadId, state] of reported) {
          if (state.markedUnread) readCursorStore.hostMarkedUnread(threadId);
        }
      }
      setMergedHostRead((current) =>
        reported.size === 0 && current.size === 0 ? current : new Map([...current, ...reported]),
      );
    },
    [readCursorStore, readSync],
  );

  // A read or a Mark unread this window sent stands in for the host's answer
  // for a few seconds. When that time runs out the rows are weighed again, or a
  // read on a phone meanwhile would leave the row reading unread here.
  const [bridgesEnded, setBridgesEnded] = useState(0);
  useEffect(() => readSync?.subscribe(() => setBridgesEnded((count) => count + 1)), [readSync]);

  const stateOf = useCallback(
    (threadId: string) =>
      readStateOf({
        threadId,
        localReadThrough: readThrough(readBaseline, readCursors, threadId),
        localMarkedUnread: markedUnread.has(threadId),
        host: hostRead,
        pendingMarkedUnread: readSync?.pendingMarkedUnread(mode, threadId) === true,
        readSinceHostMark: readSync?.readSinceHostMark(mode, threadId) === true,
      }),
    // `bridgesEnded` is read through `readSync`, whose answers change with time.
    [bridgesEnded, hostRead, markedUnread, mode, readBaseline, readCursors, readSync],
  );

  const isUnread = useCallback(
    (threadId: string, lastSequence: number) => {
      const state = stateOf(threadId);
      return state.markedUnread || lastSequence > state.readSequence;
    },
    [stateOf],
  );

  return useMemo(
    () => ({
      readCursors,
      readBaseline,
      markedUnread,
      hostRead,
      stateOf,
      isUnread,
      mergeHostRows,
    }),
    [readCursors, readBaseline, markedUnread, hostRead, stateOf, isUnread, mergeHostRows],
  );
}
