/**
 * How often a growing reply is drawn again, at the most. Each change lays the
 * whole reply out anew, and a fast model writes many times faster than a
 * person can see the difference.
 */
export const REPLY_SHOW_INTERVAL_MS = 100;

export interface ReplyPace {
  /** Show soon: at once when the last time lies far enough back, else when it does. */
  readonly soon: () => void;
  /** Show at once, with whatever waited. */
  readonly now: () => void;
  /** Drop what waits. */
  readonly stop: () => void;
}

/**
 * Paces how a reply is drawn while it is written. The caller gathers what
 * arrives and `show` draws all of it, so a backlog is one change on the screen
 * and nothing that waits can be drawn out of order.
 */
export function paceReply(show: () => void): ReplyPace {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let shownAt: number | undefined;
  const stop = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  const now = () => {
    stop();
    shownAt = Date.now();
    show();
  };
  return {
    now,
    stop,
    soon: () => {
      if (timer !== undefined) return;
      const since = shownAt === undefined ? REPLY_SHOW_INTERVAL_MS : Date.now() - shownAt;
      // A clock set back meanwhile must not hold the words longer than the interval.
      const left = Math.min(REPLY_SHOW_INTERVAL_MS, REPLY_SHOW_INTERVAL_MS - since);
      if (left <= 0) now();
      else timer = setTimeout(now, left);
    },
  };
}
