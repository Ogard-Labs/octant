import type { PersonalMoveResult, ReceivedMoves } from "@octant/contracts/thread-move-requests";
import { createElement, lazy, Suspense, useCallback, useMemo, useState } from "react";
import { useVisibleRefresh } from "../../../polling/useVisibleRefresh";
import { threadListId } from "../../homeListRows";
import { LOADING, readyReading, type HomeBoardRow, type HomeWidgetReading } from "../reading";
import type { HomeBoardSources, HomeSharedReads } from "./sources";

const ContinueCheckpoint = lazy(() => import("./ContinueCheckpoint"));
const ContinueHandover = lazy(() => import("./ContinueHandover"));
type Notices = Extract<PersonalMoveResult, { status: "handovers" }>["items"];

export function useHandoversReading(
  sources: HomeBoardSources,
  shared: HomeSharedReads,
): HomeWidgetReading {
  const { handovers: read, recentWork, gitHandovers } = sources;
  const [loaded, setLoaded] = useState<{
    readonly source: typeof read;
    readonly items: ReceivedMoves | undefined;
    readonly notices: Notices;
    readonly checkpoints: Extract<PersonalMoveResult, { status: "checkpoints" }>["items"];
  }>();
  const refresh = useCallback(
    async (signal: AbortSignal) => {
      if (!read) return;
      const [items, incoming, checkpoints] = await Promise.all([
        read(signal).catch(() => undefined),
        gitHandovers?.send({ kind: "list-handovers" }, signal).catch(() => undefined),
        gitHandovers?.send({ kind: "list-checkpoints" }, signal).catch(() => undefined),
      ]);
      if (!signal.aborted)
        setLoaded({
          source: read,
          items,
          checkpoints: checkpoints?.status === "checkpoints" ? checkpoints.items : [],
          notices: incoming?.status === "handovers" ? incoming.items : [],
        });
    },
    [read, gitHandovers],
  );
  useVisibleRefresh(refresh, shared.generation, 60_000);

  return useMemo(() => {
    if (!read) return { status: "unavailable", sentence: "Handovers continue in the desktop app." };
    if (loaded?.source !== read) return LOADING;
    if (!loaded.items)
      return { status: "failed", sentence: "Octant could not check received threads." };
    // The receipt is only an id. Use the same visible local rows and open actions as Recent work.
    const visible = new Map(
      recentWork.threads.map((entry) => [threadListId(entry.thread.threadId, entry.mode), entry]),
    );
    const rows: HomeBoardRow[] = [];
    if (gitHandovers)
      for (const item of loaded.checkpoints) {
        rows.push({
          id: "move-checkpoint:" + item.moveId,
          glyph: "handover",
          tone: "neutral",
          label: item.mode === "code" ? "Code checkpoint" : "Work checkpoint",
          title: item.title,
          meta: ["From " + item.from, new Date(item.takenAt).toLocaleDateString()],
          controls: createElement(
            Suspense,
            { fallback: null },
            createElement(ContinueCheckpoint, {
              item,
              source: gitHandovers,
              done: () =>
                setLoaded((previous) =>
                  previous?.source === read
                    ? {
                        ...previous,
                        checkpoints: previous.checkpoints.filter(
                          (row) => row.moveId !== item.moveId,
                        ),
                      }
                    : previous,
                ),
            }),
          ),
        });
      }
    if (gitHandovers)
      for (const notice of loaded.notices) {
        rows.push({
          id: "git-handover:" + notice.handoverId,
          glyph: "handover",
          tone: "neutral",
          label: "Git handover",
          title: notice.repository,
          meta: ["From " + notice.from, notice.branch],
          controls: createElement(
            Suspense,
            { fallback: null },
            createElement(ContinueHandover, {
              notice,
              source: gitHandovers,
              done: (id: string) => {
                setLoaded((previous) =>
                  previous?.source === read
                    ? {
                        ...previous,
                        notices: previous.notices.filter((n) => n.handoverId !== notice.handoverId),
                      }
                    : previous,
                );
                gitHandovers.open(id);
              },
            }),
          ),
        });
      }
    for (const { mode, threadId, from } of loaded.items) {
      const entry = visible.get(threadListId(threadId, mode));
      if (
        !entry ||
        entry.thread.shelf ||
        entry.thread.completedAt ||
        entry.thread.markedDone ||
        entry.thread.workDone ||
        entry.thread.snooze
      )
        continue;
      rows.push({
        id: `handover:${mode}:${threadId}`,
        glyph: "handover",
        tone: "neutral",
        label: "Handover",
        title: entry.thread.title,
        meta: ["From " + from],
        onOpen: () => recentWork.onOpenThread(entry),
      });
    }
    return readyReading(rows);
  }, [loaded, read, recentWork, gitHandovers]);
}
