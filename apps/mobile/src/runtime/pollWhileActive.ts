/** Whether the app is in front, and word when that changes. */
export interface AppActivity {
  readonly isActive: () => boolean;
  /** Calls `listener` on every change; the returned function stops it. */
  readonly onChange: (listener: (active: boolean) => void) => () => void;
}

/** A stream that tells when what a poll reads may have moved. */
export interface PollFollow {
  /** Whether the stream is open now, so a move there is told. */
  readonly isOpen: () => boolean;
  /** How long a poll goes without reading while the stream is open and quiet. */
  readonly quietMs: number;
  /** Calls `listener` when what the poll reads may have moved; the returned function stops it. */
  readonly subscribe: (listener: () => void) => () => void;
}

/** A notice sooner than this after a run waits for the next tick, so a burst costs one read a tick. */
const NOTICE_SPACING_MS = 2_000;

/**
 * Runs `run` every `intervalMs` while the app is in front, and once at once
 * when it comes back to the front. A phone in a pocket does not need a
 * refresh, so ticks while the app is in the background do nothing. The
 * returned function stops both the timer and the listener.
 *
 * With `follow`, a tick reads nothing while the stream is open, until
 * `quietMs` has gone by since the last run or the last read failed. A notice
 * runs at once, or at the next tick when the last run was under two seconds
 * ago. The tick itself keeps its pace, so a stream that drops needs no word
 * here: the next tick runs as it would without one.
 */
export function pollWhileActive(input: {
  /**
   * `owed` says the answer may have moved since a read that is still running
   * began, so another read must follow that one.
   */
  readonly run: (owed: boolean) => void;
  readonly intervalMs: number;
  readonly activity: AppActivity;
  readonly follow?: PollFollow | undefined;
  /** Whether the last read failed; a followed poll then keeps the pace of `intervalMs`. */
  readonly failing?: () => boolean;
}): () => void {
  const { activity, follow } = input;
  // The caller reads as it starts, so the first run counts from now.
  let ranAt = Date.now();
  let noticed = false;
  const run = (owed: boolean) => {
    ranAt = Date.now();
    noticed = false;
    input.run(owed);
  };
  // A clock set back reads as long enough, so it never holds a read.
  const ranWithin = (ms: number) => {
    const since = Date.now() - ranAt;
    return since >= 0 && since < ms;
  };
  const timer = setInterval(() => {
    if (!activity.isActive()) return;
    if (
      !noticed &&
      follow?.isOpen() === true &&
      input.failing?.() !== true &&
      ranWithin(follow.quietMs)
    )
      return;
    run(noticed);
  }, input.intervalMs);
  const stopListening = activity.onChange((active) => {
    if (active) run(follow !== undefined);
  });
  const stopFollowing = follow?.subscribe(() => {
    // In the background the return to the front reads anyway.
    if (!activity.isActive()) return;
    if (ranWithin(Math.min(NOTICE_SPACING_MS, input.intervalMs))) noticed = true;
    else run(true);
  });
  return () => {
    clearInterval(timer);
    stopListening();
    stopFollowing?.();
  };
}
