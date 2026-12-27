import { useEffect, useRef, useState } from "react";
import type { WorkingNowThread } from "../home/workingNow";
import type {
  MenuBarNavigatorStatus,
  MenuBarOpenThread,
  MenuBarRecentThread,
  MenuBarTask,
  OctantHostBridge,
} from "./hostBridge";

/**
 * Keeps the desktop menu bar told which thread this window shows, so a thread
 * that finished stops reading as done once the person opens it, and opens the
 * thread a menu-bar row names. The roster itself comes from the host, not from
 * this window: the menu bar has to work with every window closed.
 */
export function useMenuBarThread(options: {
  readonly bridge:
    | Pick<OctantHostBridge, "setMenuBarOpenThread" | "subscribeMenuBarTask">
    | undefined;
  /** The window can open a thread it is asked for. */
  readonly ready: boolean;
  readonly open: MenuBarOpenThread | undefined;
  readonly navigatorStatus?: MenuBarNavigatorStatus | undefined;
  readonly loading: Readonly<Record<MenuBarOpenThread["mode"], boolean>>;
  readonly recents?: {
    readonly focused: boolean;
    readonly threads: ReadonlyArray<WorkingNowThread>;
    readonly projectNames: ReadonlyMap<string, string>;
  };
  readonly onSelect: (target: MenuBarTask) => void;
}): void {
  const { bridge, ready, navigatorStatus } = options;
  const mode = options.open?.mode;
  const threadId = options.open?.threadId;
  const visits = useRef<ReadonlyArray<MenuBarOpenThread>>([]);
  const lastReport = useRef<string | undefined>(undefined);
  const { focused, threads, projectNames } = options.recents ?? {};
  const [pending, setPending] = useState<MenuBarTask>();
  // Declared first so the listener exists before the first report: the shell
  // treats that report as this window being ready for a row it was asked to open.
  useEffect(() => {
    const unsubscribe = bridge?.subscribeMenuBarTask?.(setPending);
    return () => {
      unsubscribe?.();
      lastReport.current = undefined;
      void bridge?.setMenuBarOpenThread?.(null).catch(() => undefined);
    };
  }, [bridge]);
  useEffect(() => {
    // A launch or reconnect can make the window ready before the list that
    // supplies the thread's Project. Other destinations need no thread list.
    if (!ready || pending === undefined) return;
    if ("mode" in pending && options.loading[pending.mode]) return;
    setPending(undefined);
    options.onSelect(pending);
  }, [ready, pending, options.loading, options.onSelect]);
  useEffect(() => {
    if (!ready || bridge?.setMenuBarOpenThread === undefined) {
      lastReport.current = undefined;
      return;
    }
    const thread = mode === undefined || threadId === undefined ? null : { mode, threadId };
    if (focused && thread !== null) {
      visits.current = [
        thread,
        ...visits.current.filter((prior) => prior.mode !== mode || prior.threadId !== threadId),
      ].slice(0, 2);
    }
    const recent =
      threads && projectNames ? menuBarRecents(visits.current, threads, projectNames) : undefined;
    // Navigation can refresh on every streaming turn. Send only changes, including focus handoffs.
    const signature = JSON.stringify([thread, recent, focused, navigatorStatus]);
    if (lastReport.current === signature) return;
    lastReport.current = signature;
    const report =
      navigatorStatus !== undefined
        ? bridge.setMenuBarOpenThread(thread, recent, navigatorStatus)
        : recent === undefined
          ? bridge.setMenuBarOpenThread(thread)
          : bridge.setMenuBarOpenThread(thread, recent);
    void report.catch(() => {
      if (lastReport.current === signature) lastReport.current = undefined;
    });
  }, [bridge, ready, mode, threadId, focused, threads, projectNames, navigatorStatus]);
}

/** Prefer actual visits. Fill empty places on a fresh launch from the same
 * local activity times as the palette. Never keep titles from an old list. */
function menuBarRecents(
  visits: ReadonlyArray<MenuBarOpenThread>,
  threads: ReadonlyArray<WorkingNowThread>,
  projectNames: ReadonlyMap<string, string>,
): ReadonlyArray<MenuBarRecentThread> {
  const result: Array<{ row: WorkingNowThread; rank: number }> = [];
  for (const row of threads) {
    const { mode, thread } = row;
    if (
      thread.shelf !== undefined ||
      (thread.projectId !== undefined && !projectNames.has(thread.projectId))
    )
      continue;
    const visit = visits.findIndex(
      (target) => target.mode === mode && target.threadId === thread.threadId,
    );
    const rank = visit >= 0 ? Number.MAX_SAFE_INTEGER - visit : Date.parse(thread.updatedAt ?? "");
    if (!Number.isFinite(rank) || (result.length === 2 && rank <= (result[1]?.rank ?? 0))) continue;
    result.push({ row, rank });
    result.sort((a, b) => b.rank - a.rank);
    if (result.length > 2) result.pop();
  }
  return result.map(({ row: { mode, thread } }) => {
    const projectName =
      thread.projectId === undefined ? undefined : projectNames.get(thread.projectId)?.trim();
    return {
      mode,
      threadId: thread.threadId,
      title: thread.title.trim().slice(0, 200) || "Untitled",
      ...(projectName ? { projectName: projectName.slice(0, 200) } : {}),
    };
  });
}
