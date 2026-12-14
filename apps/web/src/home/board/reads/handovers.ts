import type { ReceivedMoves } from "@octant/contracts/thread-move-requests";
import { useCallback, useMemo, useState } from "react";
import { useVisibleRefresh } from "../../../polling/useVisibleRefresh";
import { LOADING, readyReading, type HomeBoardRow, type HomeWidgetReading } from "../reading";
import type { HomeBoardSources, HomeSharedReads } from "./sources";

export function useHandoversReading(
  sources: HomeBoardSources,
  shared: HomeSharedReads,
): HomeWidgetReading {
  const { handovers: read, recentWork } = sources;
  const [loaded, setLoaded] = useState<{
    readonly source: typeof read;
    readonly items: ReceivedMoves | undefined;
  }>();
  const refresh = useCallback(
    async (signal: AbortSignal) => {
      if (!read) return;
      const items = await read(signal).catch(() => undefined);
      if (!signal.aborted) setLoaded({ source: read, items });
    },
    [read],
  );
  useVisibleRefresh(refresh, shared.generation, 60_000);

  return useMemo(() => {
    if (!read) return { status: "unavailable", sentence: "Handovers continue in the desktop app." };
    if (loaded?.source !== read) return LOADING;
    if (!loaded.items)
      return { status: "failed", sentence: "Octant could not check received threads." };
    // The receipt is only an id. Use the same visible local rows and open actions as Recent work.
    const visible = new Map(recentWork.threads.map((entry) => [entry.thread.threadId, entry]));
    const rows: HomeBoardRow[] = [];
    for (const { mode, threadId, from } of loaded.items) {
      const entry = visible.get(threadId);
      if (
        !entry ||
        entry.mode !== mode ||
        entry.thread.shelf ||
        entry.thread.completedAt ||
        entry.thread.markedDone ||
        entry.thread.workDone ||
        entry.thread.snooze
      )
        continue;
      rows.push({
        id: "handover:" + threadId,
        glyph: "handover",
        tone: "neutral",
        label: "Handover",
        title: entry.thread.title,
        meta: ["From " + from, mode === "code" ? "Code" : mode === "work" ? "Work" : "Chat"],
        onOpen: () => recentWork.onOpenThread(entry),
      });
    }
    return readyReading(rows);
  }, [loaded, read, recentWork]);
}
