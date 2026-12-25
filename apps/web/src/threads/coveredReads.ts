import type { ReadCursorStore } from "./readCursorStore";

/**
 * Keeps a thread unread while a page covers it.
 *
 * Home, Settings and the other pages leave the panes behind them mounted, so a
 * thread under one goes on taking in its replies. Nobody has looked at those:
 * the marks they make wait here until the page closes, and are dropped when it
 * closes on another thread.
 */
export interface CoveredReads {
  /** The same store, whose transcript reads wait while a page covers the panes. */
  readonly over: <ThreadId>(store: ReadCursorStore<ThreadId>) => ReadCursorStore<ThreadId>;
  /** The threads open in the panes, and whether a page covers them. */
  readonly show: (open: ReadonlyArray<string>, covered: boolean) => void;
}

export function createCoveredReads(): CoveredReads {
  const waiting = new Map<string, () => void>();
  const behind = new Set<string>();
  let covered = false;
  return {
    over: (store) => ({
      ...store,
      markDeferred: (threadId, sequence) => {
        // Positions only move forward, so the newest one stands for them all.
        if (covered) waiting.set(String(threadId), () => store.markDeferred(threadId, sequence));
        else store.markDeferred(threadId, sequence);
      },
    }),
    show: (open, nowCovered) => {
      covered = nowCovered;
      if (nowCovered) {
        for (const threadId of open) behind.add(threadId);
        return;
      }
      // A Side Chat is on screen without a pane of its own, so only a thread
      // that had one and lost it was never seen.
      for (const [key, read] of waiting) {
        // A coordinator's reports are read in its own pane.
        const threadId = key.replace(/^project-reports:/, "");
        if (open.includes(threadId) || !behind.has(threadId)) read();
      }
      waiting.clear();
      behind.clear();
    },
  };
}
