import { ASK_PRESENTATION, THREAD_STATUS_PRESENTATION } from "@octant/theme/status-presentation";
import { useMemo } from "react";
import { useMinuteNow } from "../../../polling/useMinuteTick";
import { threadRowShortAge } from "../../../projects/threadRowShortAge";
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
    threads.flatMap(({ mode, thread }) => {
      const activity = threadRowActivity(thread);
      return activity === "working" || activity === "attention" || thread.awaitingKind !== undefined
        ? [threadListId(thread.threadId, mode)]
        : [];
    }),
  );
}

/**
 * Merge the host's delivery cards and the other visible conversations by
 * activity. A running thread or one waiting on the person is already on Home.
 */
export function useRecentThreadsReading(sources: HomeBoardSources): HomeWidgetReading {
  const source = sources.recentWork;
  const now = useMinuteNow(sources.now);
  return useMemo(() => {
    const busy = busyThreadIds(source.threads);
    const { continueCards } = source;
    // A Code thread's age, and so its place, is the one its sidebar row shows.
    const listedAt = new Map(
      source.threads.flatMap(({ mode, thread }) =>
        mode === "code" && thread.updatedAt !== undefined
          ? [[thread.threadId, thread.updatedAt] as const]
          : [],
      ),
    );
    const rows = source.threads
      .filter(
        ({ mode, thread }) =>
          (continueCards === undefined || mode !== "code") &&
          thread.shelf === undefined &&
          !busy.has(threadListId(thread.threadId, mode)),
      )
      .map((entry): HomeBoardRow => {
        const { thread } = entry;
        const project =
          thread.projectId === undefined ? undefined : source.projectNames.get(thread.projectId);
        return {
          id: threadListId(thread.threadId, entry.mode),
          glyph: "thread",
          tone: "neutral",
          label: "Thread",
          title: thread.title,
          meta: [project ?? "", threadRowShortAge(thread.updatedAt, now) ?? ""],
          ...(thread.updatedAt === undefined ? {} : { at: thread.updatedAt }),
          onOpen: () => source.onOpenThread(entry),
        };
      });
    if (continueCards?.kind === "ready") {
      for (const card of continueCards.cards) {
        if (card.executing || busy.has(threadListId(String(card.threadId)))) continue;
        rows.push(
          boardRowOf(
            continueListRow({
              card,
              badge: continueBadge(card),
              projectName: source.projectNames.get(String(card.projectId)),
              now,
              onOpen: () => source.onOpenCard(card),
              at: listedAt.get(String(card.threadId)),
            }),
          ),
        );
      }
    } else if (rows.length === 0 && continueCards !== undefined) {
      return continueCards.kind === "loading"
        ? LOADING
        : { status: "failed", sentence: "Octant could not read your recent threads." };
    }
    return {
      status: "ready",
      uncounted: true,
      rows: rows.toSorted((left, right) => (right.at ?? "").localeCompare(left.at ?? "")),
    };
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
    return {
      status: "ready",
      uncounted: true,
      rows: pinned.map((entry): HomeBoardRow => {
        const card = entry.mode === undefined ? boardCards.get(entry.threadId) : undefined;
        if (card !== undefined) {
          // The age stays the thread's own last change, as the sidebar's row
          // reads it; only the state and the facts come from the board.
          return {
            ...boardRowOf(
              continueListRow({
                card,
                badge: continueBadge(card),
                projectName: source.projectNames.get(String(card.projectId)),
                now,
                onOpen: () => onOpenCard(card),
                at: entry.updatedAt,
              }),
            ),
            id: `pinned:${entry.mode ?? "code"}:${entry.threadId}`,
            wholeAge: true,
          };
        }
        const state = pinnedThreadState(entry);
        return {
          id: `pinned:${entry.mode ?? "code"}:${entry.threadId}`,
          glyph: state.glyph,
          tone: state.tone,
          label: state.label,
          title: entry.title,
          meta: [
            (entry.projectId === undefined
              ? undefined
              : source.projectNames.get(entry.projectId)) ?? "",
            entry.branch ?? "",
            threadRowShortAge(entry.updatedAt, now) ?? "",
          ],
          ...(entry.updatedAt === undefined ? {} : { at: entry.updatedAt }),
          onOpen: () => source.onOpenThread(entry.threadId, entry.mode ?? "code"),
        };
      }),
    };
  }, [continueCards, now, onOpenCard, source]);
}
