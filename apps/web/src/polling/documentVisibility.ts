/**
 * Hidden windows should not spend a request cycle keeping a background list
 * hot. The packaged host keeps the renderer alive while the document is
 * hidden (another space, another app), and those ticks compete with the next
 * interaction once the person comes back.
 */
export function documentIsVisible(): boolean {
  return typeof document === "undefined" || document.visibilityState !== "hidden";
}

/** Pause recovery work without waking hidden renderers on a polling timer. */
export function waitUntilDocumentVisible(signal: AbortSignal): Promise<void> {
  if (signal.aborted || documentIsVisible() || typeof document === "undefined") {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const done = () => {
      document.removeEventListener("visibilitychange", visible);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const visible = () => {
      if (documentIsVisible()) done();
    };
    document.addEventListener("visibilitychange", visible);
    signal.addEventListener("abort", done, { once: true });
  });
}

export interface VisibleIntervalOptions {
  /**
   * Run the tick as soon as the interval is scheduled, not only after the
   * first delay. Chat's sidebar uses this so the first unread mark does not
   * wait a full refresh period after bootstrap.
   */
  readonly runImmediately?: boolean;
  /** Called when the document transitions to hidden and the interval pauses. */
  readonly onHidden?: () => void;
}

/**
 * Call `tick` on an interval only while the document is visible. Becoming
 * hidden clears the timer; becoming visible starts it again and ticks once
 * so a list that sat still is current before the person acts on it.
 */
export function scheduleVisibleInterval(
  tick: () => void,
  intervalMs: number | undefined,
  options: VisibleIntervalOptions = {},
): () => void {
  let timer: ReturnType<typeof setInterval> | undefined;
  const schedule = () => {
    if (timer !== undefined) clearInterval(timer);
    timer =
      intervalMs !== undefined && documentIsVisible() ? setInterval(tick, intervalMs) : undefined;
  };
  const onVisibilityChange = () => {
    schedule();
    if (documentIsVisible()) tick();
    else options.onHidden?.();
  };
  schedule();
  if (options.runImmediately === true && documentIsVisible()) tick();
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onVisibilityChange);
  }
  return () => {
    if (timer !== undefined) clearInterval(timer);
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", onVisibilityChange);
    }
  };
}

/**
 * Call `callback` once after `delayMs` while the document is visible. Becoming
 * hidden cancels the pending timeout so hidden windows do not wake on idle
 * polls; becoming visible again after sitting hidden calls `callback` once so
 * the reader catches up without waiting another full delay.
 */
export function scheduleVisibleTimeout(callback: () => void, delayMs: number): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let done = false;
  const finish = () => {
    if (done || !documentIsVisible()) return;
    done = true;
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", onVisibilityChange);
    }
    callback();
  };
  const onVisibilityChange = () => {
    if (done) return;
    if (!documentIsVisible()) {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      return;
    }
    if (timer === undefined) finish();
  };
  if (documentIsVisible()) {
    timer = setTimeout(() => {
      timer = undefined;
      finish();
    }, delayMs);
  }
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onVisibilityChange);
  }
  return () => {
    done = true;
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", onVisibilityChange);
    }
  };
}
