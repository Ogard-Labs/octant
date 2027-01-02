import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  NEEDS_YOU_PRESENTATION,
  THREAD_STATUS_PRESENTATION,
} from "@octant/theme/status-presentation";
import { useMemo } from "react";
import { useMinuteNow } from "../../../polling/useMinuteTick";
import { threadRowShortAge } from "../../../projects/threadRowShortAge";
import { threadRowActivity } from "../../../shell/navigationModel";
import type { BoardEntry } from "../../../threadBoard/readThreadBoard";
import { homeRowProject } from "../../homeListModel";
import { threadListId, workingNowListRow } from "../../homeListRows";
import { continueListRow, continueState } from "../../useStartListRows";
import { useActiveAgentRuns } from "../../useActiveAgentRuns";
import { buildWorkingNowRows, type WorkingNowRow, type WorkingNowThread } from "../../workingNow";
import { LOADING, readyReading, type HomeRow, type HomeWidgetReading } from "../reading";
import { homeRowOf, ofBoard } from "./rows";
import type { HomeReadSources, PinnedThreadEntry, WorkingThreadsReadSource } from "./sources";

/**
 * Threads that are running, then agent runs whose thread is resting, from the
 * rows and runs the window already holds: full on Home's first frame.
 */
export function useWorkingThreadsReading(sources: HomeReadSources): HomeWidgetReading {
  const { board, workingNow: source } = sources;
  const now = useMinuteNow(sources.now);
  const rows = useWorkingNowRows(source);
  return useMemo(
    () =>
      readyReading(
        rows.map((row) => ({
          ...homeRowOf(workingNowListRow(row, now, () => source.onOpenRow(row))),
          ...(row.stepOfBoard === true ? ofBoard(board) : {}),
        })),
      ),
    [board, now, rows, source],
  );
}

/** The threads and agent runs in progress, newest first. */
function useWorkingNowRows(source: WorkingThreadsReadSource): ReadonlyArray<WorkingNowRow> {
  const runs = useActiveAgentRuns(source.agentRunClient, source.runRevision);
  const { threads, modes, projectNames, providers, boardFacts, host } = source;
  return useMemo(
    () =>
      buildWorkingNowRows({
        threads,
        modes,
        projectNames,
        providers,
        boardFacts,
        runs,
        ...(host === undefined ? {} : { host }),
      }),
    [boardFacts, host, modes, projectNames, providers, runs, threads],
  );
}

/**
 * The threads that are on Home already, running (Working) or waiting on the
 * person (Needs you), judged by the status the window's thread rows carry.
 */
export function busyThreadIds(threads: ReadonlyArray<WorkingNowThread>): ReadonlySet<string> {
  return new Set(
    threads.flatMap(({ mode, thread }) => {
      const activity = threadRowActivity(thread);
      return activity === "working" || activity === "attention" || thread.awaitingKind !== undefined
        ? [threadListId(thread.threadId, mode)]
        : [];
    }),
  );
}

/** The row id of a thread the board lists: the one its window row has. */
export function boardEntryRowId(entry: BoardEntry): string {
  return threadListId(
    String(entry.card.threadId),
    "binding" in entry.card ? THREAD_ROUTE.folder : THREAD_ROUTE.checkout,
  );
}

/** When each listed thread last moved, which is the age, and so the place, its sidebar row shows. */
export function listedThreadTimes(
  threads: ReadonlyArray<WorkingNowThread>,
): ReadonlyMap<string, string> {
  return new Map(
    threads.flatMap(({ mode, thread }) =>
      thread.updatedAt === undefined
        ? []
        : [[threadListId(thread.threadId, mode), thread.updatedAt] as const],
    ),
  );
}

/** Code's threads to pick back up; the other modes list every thread the window holds. */
const RECENT_CHECKOUT_THREADS = 6;

/**
 * The threads to pick back up, by activity, each with where it stands: Code's
 * latest from the host's board, and the window's other threads with their
 * state from the same board. A running thread or one waiting on the person is
 * already on Home.
 */
export function useRecentThreadsReading(sources: HomeReadSources): HomeWidgetReading {
  const { board, recentWork: source } = sources;
  const now = useMinuteNow(sources.now);
  return useMemo((): HomeWidgetReading => {
    const busy = busyThreadIds(source.threads);
    const listedAt = listedThreadTimes(source.threads);
    const entries = new Map(board.entries.map((entry) => [boardEntryRowId(entry), entry]));
    const boardRow = (entry: BoardEntry): HomeRow => ({
      ...homeRowOf(
        continueListRow({
          card: entry.card,
          state: continueState(entry.card),
          project: homeRowProject(String(entry.card.projectId), source.projectNames),
          now,
          onOpen: () => board.onOpenEntry(entry),
          at: listedAt.get(boardEntryRowId(entry)),
        }),
      ),
      ...ofBoard(board),
    });
    const rows = source.threads.flatMap((listed): ReadonlyArray<HomeRow> => {
      const { mode, thread } = listed;
      const id = threadListId(thread.threadId, mode);
      if (mode === THREAD_ROUTE.checkout || thread.shelf !== undefined || busy.has(id)) return [];
      const entry = entries.get(id);
      if (entry !== undefined) return [boardRow(entry)];
      const project = homeRowProject(thread.projectId, source.projectNames);
      return [
        {
          id,
          glyph: "thread",
          tone: "neutral",
          label: "Thread",
          title: thread.title,
          project,
          meta: [project?.name ?? "", threadRowShortAge(thread.updatedAt, now) ?? ""],
          ...(thread.updatedAt === undefined ? {} : { at: thread.updatedAt }),
          onOpen: () => source.onOpenThread(listed),
        },
      ];
    });
    const code = board.entries.filter(
      (entry) =>
        !("binding" in entry.card) && !entry.executing && !busy.has(boardEntryRowId(entry)),
    );
    rows.push(...code.slice(0, RECENT_CHECKOUT_THREADS).map(boardRow));
    if (rows.length === 0 && board.status !== "ready") {
      return board.status === "loading"
        ? LOADING
        : { status: "failed", sentence: "Octant could not read your recent threads." };
    }
    return {
      status: "ready",
      uncounted: true,
      rows: rows.toSorted((left, right) => (right.at ?? "").localeCompare(left.at ?? "")),
    };
  }, [board, now, source]);
}

function pinnedThreadState(entry: PinnedThreadEntry): {
  readonly glyph: HomeRow["glyph"];
  readonly tone: HomeRow["tone"];
  readonly label: string;
} {
  if (entry.awaitingInput === true || entry.awaitingKind !== undefined) {
    return NEEDS_YOU_PRESENTATION;
  }
  if (entry.executing === true) return THREAD_STATUS_PRESENTATION.working;
  if (entry.markedDone === true || entry.completedAt !== undefined) {
    return THREAD_STATUS_PRESENTATION.done;
  }
  return { glyph: "thread", tone: "neutral", label: "Pinned thread" };
}

/**
 * The active threads the person pinned, of every mode, read directly from
 * window memory so Home lists the same pinned threads whichever mode is in
 * front.
 */
export function usePinnedThreadsReading(sources: HomeReadSources): HomeWidgetReading {
  const { board, pinnedThreads: source } = sources;
  const now = useMinuteNow(sources.now);
  return useMemo(() => {
    // A thread the board has read is drawn as Recent work draws it, with where
    // it stands as the chip at its end, so one thread does not read as Paused
    // in one section and as a bare title in the next.
    const entries = new Map(board.entries.map((entry) => [boardEntryRowId(entry), entry]));
    const pinned = source.threads
      .filter(
        (entry) =>
          entry.pinned === true &&
          entry.lifecycle !== "archived" &&
          entry.projectConversation !== true,
      )
      .toSorted(
        (left, right) =>
          (right.updatedAt ?? "").localeCompare(left.updatedAt ?? "") ||
          left.title.localeCompare(right.title),
      );
    return {
      status: "ready",
      uncounted: true,
      rows: pinned.map((entry): HomeRow => {
        const read = entries.get(threadListId(entry.threadId, entry.mode ?? THREAD_ROUTE.checkout));
        if (read !== undefined) {
          const { card } = read;
          // The age stays the thread's own last change, as the sidebar's row
          // reads it; only the state and the facts come from the board.
          return {
            ...homeRowOf(
              continueListRow({
                card,
                state: continueState(card),
                project: homeRowProject(String(card.projectId), source.projectNames),
                now,
                onOpen: () => board.onOpenEntry(read),
                at: entry.updatedAt,
              }),
            ),
            ...ofBoard(board),
            id: `pinned:${entry.mode ?? THREAD_ROUTE.checkout}:${entry.threadId}`,
            wholeAge: true,
          };
        }
        const state = pinnedThreadState(entry);
        const project = homeRowProject(entry.projectId, source.projectNames);
        return {
          id: `pinned:${entry.mode ?? THREAD_ROUTE.checkout}:${entry.threadId}`,
          glyph: state.glyph,
          tone: state.tone,
          label: state.label,
          title: entry.title,
          project,
          meta: [
            project?.name ?? "",
            entry.branch ?? "",
            threadRowShortAge(entry.updatedAt, now) ?? "",
          ],
          ...(entry.updatedAt === undefined ? {} : { at: entry.updatedAt }),
          onOpen: () => source.onOpenThread(entry.threadId, entry.mode ?? THREAD_ROUTE.checkout),
        };
      }),
    };
  }, [board, now, source]);
}
