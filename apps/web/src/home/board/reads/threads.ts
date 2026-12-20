import { ASK_PRESENTATION, THREAD_STATUS_PRESENTATION } from "@octant/theme/status-presentation";
import { useMemo } from "react";
import { compactRelativeTimeLabel } from "../../../lib/relativeTime";
import { useMinuteNow } from "../../../polling/useMinuteTick";
import { threadRowActivity } from "../../../shell/navigationModel";
import { threadListId, workingNowListRow } from "../../homeListRows";
import { continueBadge, continueListRow } from "../../useStartListRows";
import { useActiveAgentRuns } from "../../useActiveAgentRuns";
import { buildWorkingNowRows, type WorkingNowRow, type WorkingNowThread } from "../../workingNow";
import { LOADING, readyReading, type HomeBoardRow, type HomeWidgetReading } from "../reading";
import { boardRowOf } from "./rows";
import type { HomeBoardSources, PinnedThreadEntry, WorkingThreadsReadSource } from "./sources";

/**
 * Threads that are running, then agent runs whose thread is resting, from the
 * rows and runs the window already holds: full on the board's first frame.
 */
export function useWorkingThreadsReading(sources: HomeBoardSources): HomeWidgetReading {
  const source = sources.workingNow;
  const now = useMinuteNow(sources.now);
  const rows = useWorkingNowRows(source);
  return useMemo(
    () =>
      readyReading(
        rows.map((row) => boardRowOf(workingNowListRow(row, now, () => source.onOpenRow(row)))),
      ),
    [now, rows, source],
  );
}

/**
 * Whether a thread is somewhere else on Home already: running (Working now)
 * or waiting on the person (Needs you). Recent work leaves those out, judged
 * by the status the window's thread rows carry.
 */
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

function busyThreadIds(threads: ReadonlyArray<WorkingNowThread>): ReadonlySet<string> {
  return new Set(
    threads.flatMap(({ thread }) => {
      const activity = threadRowActivity(thread);
      return activity === "working" || activity === "attention" || thread.awaitingKind !== undefined
        ? [thread.threadId]
        : [];
    }),
  );
}

/**
 * The threads to pick back up: Code's from its board, with where each stands;
 * elsewhere the latest of the threads the window lists, newest first. Threads
 * that are running or waiting on the person are left out: they are on Home
 * already.
 */
export function useRecentThreadsReading(sources: HomeBoardSources): HomeWidgetReading {
  const source = sources.recentWork;
  const now = useMinuteNow(sources.now);
  return useMemo(() => {
    const busy = busyThreadIds(source.threads);
    const { continueCards } = source;
    if (continueCards !== undefined) {
      if (continueCards.kind === "loading") return LOADING;
      // Code's board falls back to idle when its first read fails.
      if (continueCards.kind === "idle") {
        return { status: "failed", sentence: "Octant could not read your Code threads." };
      }
      return readyReading(
        continueCards.cards
          .filter((card) => !card.executing && !busy.has(String(card.threadId)))
          .map((card) =>
            boardRowOf(
              continueListRow({
                card,
                badge: continueBadge(card),
                projectName: source.projectNames.get(String(card.projectId)),
                now,
                onOpen: () => source.onOpenCard(card),
              }),
            ),
          ),
      );
    }
    const rows = source.threads
      .filter(({ thread }) => thread.shelf === undefined && !busy.has(thread.threadId))
      .toSorted((left, right) =>
        (right.thread.updatedAt ?? "").localeCompare(left.thread.updatedAt ?? ""),
      )
      .map((entry): HomeBoardRow => {
        const { thread } = entry;
        const project =
          thread.projectId === undefined ? undefined : source.projectNames.get(thread.projectId);
        return {
          id: threadListId(thread.threadId),
          glyph: "thread",
          tone: "neutral",
          label: "Thread",
          title: thread.title,
          meta: [
            project ?? "",
            thread.updatedAt === undefined ? "" : compactRelativeTimeLabel(thread.updatedAt, now),
          ],
          ...(thread.updatedAt === undefined ? {} : { at: thread.updatedAt }),
          onOpen: () => source.onOpenThread(entry),
        };
      });
    return readyReading(rows);
  }, [now, source]);
}

function pinnedThreadState(entry: PinnedThreadEntry): {
  readonly glyph: HomeBoardRow["glyph"];
  readonly tone: HomeBoardRow["tone"];
  readonly label: string;
} {
  if (entry.awaitingInput === true || entry.awaitingKind !== undefined) {
    const question = entry.awaitingKind === "user-input";
    const ask = ASK_PRESENTATION[question ? "user-input" : "approval"];
    // A pinned row shows no state word, so the glyph's name is the only
    // statement of the wait: it says it in full rather than in the
    // sidebar's one word beside its visible word.
    return {
      tone: ask.tone,
      glyph: ask.glyph,
      label: question ? "Waiting for your answer" : "Waiting for approval",
    };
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
export function usePinnedThreadsReading(sources: HomeBoardSources): HomeWidgetReading {
  const source = sources.pinnedThreads;
  const { continueCards, onOpenCard } = sources.recentWork;
  const now = useMinuteNow(sources.now);
  return useMemo(() => {
    // A Code thread the board has read is drawn as Recent work draws it, with
    // where it stands as the chip at its end, so one thread does not read as
    // Waiting in one tile and as a bare title in the next.
    const boardCards = new Map(
      continueCards?.kind === "ready"
        ? [...continueCards.cards, ...continueCards.running].map(
            (card) => [String(card.threadId), card] as const,
          )
        : [],
    );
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
    return readyReading(
      pinned.map((entry): HomeBoardRow => {
        const age =
          entry.updatedAt === undefined ? "" : compactRelativeTimeLabel(entry.updatedAt, now);
        const card = entry.mode === undefined ? boardCards.get(entry.threadId) : undefined;
        if (card !== undefined) {
          const row = boardRowOf(
            continueListRow({
              card,
              badge: continueBadge(card),
              projectName: source.projectNames.get(String(card.projectId)),
              now,
              onOpen: () => onOpenCard(card),
            }),
          );
          // The age stays the thread's own last change, as the sidebar's row
          // reads it; only the state and the facts come from the board.
          const { at: _boardAt, ...rest } = row;
          return {
            ...rest,
            id: `pinned:${entry.threadId}`,
            meta: [...row.meta.slice(0, 2), age],
            wholeAge: true,
            ...(entry.updatedAt === undefined ? {} : { at: entry.updatedAt }),
          };
        }
        const state = pinnedThreadState(entry);
        return {
          id: `pinned:${entry.threadId}`,
          glyph: state.glyph,
          tone: state.tone,
          label: state.label,
          title: entry.title,
          meta: [
            (entry.projectId === undefined
              ? undefined
              : source.projectNames.get(entry.projectId)) ?? "",
            entry.branch ?? "",
            age,
          ],
          ...(entry.updatedAt === undefined ? {} : { at: entry.updatedAt }),
          onOpen: () => source.onOpenThread(entry.threadId, entry.mode ?? "code"),
        };
      }),
    );
  }, [continueCards, now, onOpenCard, source]);
}
