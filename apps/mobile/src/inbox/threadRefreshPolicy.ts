export const MOBILE_FOLDERLESS_IDLE_REFRESH_INITIAL_DELAY_MS = 750;
export const MOBILE_FOLDERLESS_IDLE_REFRESH_MAX_DELAY_MS = 10_000;

export function nextMobileFolderlessIdleRefreshDelay(input: {
  readonly currentDelayMs: number;
  readonly receivedFrame: boolean;
}): number {
  if (input.receivedFrame) return MOBILE_FOLDERLESS_IDLE_REFRESH_INITIAL_DELAY_MS;
  return Math.min(
    Math.max(MOBILE_FOLDERLESS_IDLE_REFRESH_INITIAL_DELAY_MS, input.currentDelayMs) * 2,
    MOBILE_FOLDERLESS_IDLE_REFRESH_MAX_DELAY_MS,
  );
}

export function enteredMobileForeground(previous: string | null, next: string): boolean {
  return previous !== "active" && next === "active";
}

/** Failures in a row before a thread screen says it is reconnecting. */
export const RECONNECTING_AFTER_FAILURES = 2;

/** What one live re-read of a folder or checkout thread found. */
export type LiveRefreshOutcome = "changed" | "unchanged" | "failed";

export interface LiveRefreshPace {
  readonly delayMs: number;
  /** Failed reads in a row. */
  readonly failures: number;
  readonly reconnecting: boolean;
}

export const INITIAL_LIVE_REFRESH_PACE: LiveRefreshPace = {
  delayMs: MOBILE_FOLDERLESS_IDLE_REFRESH_INITIAL_DELAY_MS,
  failures: 0,
  reconnecting: false,
};

/** A loop that takes over from one that has already failed as often as the screen says so. */
export const RECONNECTING_LIVE_REFRESH_PACE: LiveRefreshPace = {
  delayMs: MOBILE_FOLDERLESS_IDLE_REFRESH_INITIAL_DELAY_MS,
  failures: RECONNECTING_AFTER_FAILURES,
  reconnecting: true,
};

/** Only the fallback window has this faster cadence. Empty stream retries,
 * approvals, idle pages and failures retain their own request budgets. */
export interface TranscriptReadPace extends LiveRefreshPace {
  readonly lastChangeAt?: number;
}

export function nextTranscriptReadPace(
  current: TranscriptReadPace,
  outcome: LiveRefreshOutcome,
  writing: boolean,
  now: number,
): TranscriptReadPace {
  if (!writing || outcome === "failed") return nextLiveRefreshPace(current, outcome);
  if (outcome === "changed") {
    return { ...INITIAL_LIVE_REFRESH_PACE, delayMs: 250, lastChangeAt: now };
  }
  // One good response ends network backoff even if the text has not moved.
  if (current.failures > 0) return INITIAL_LIVE_REFRESH_PACE;
  if (current.lastChangeAt !== undefined && now - current.lastChangeAt < 15_000) {
    return { ...current, delayMs: Math.min(current.delayMs * 2, 2_000) };
  }
  return nextLiveRefreshPace(current, outcome);
}

/**
 * How soon a live folder or checkout thread is read again. A fixed 750 ms read sent
 * up to 80 failing requests a minute from a phone on a train and showed stale
 * text with no notice. A read that changed the thread brings the short cadence
 * back; one that found nothing new, or failed, doubles the wait up to the
 * ceiling; a second failure in a row says the screen is reconnecting.
 */
export function nextLiveRefreshPace(
  current: LiveRefreshPace,
  outcome: LiveRefreshOutcome,
): LiveRefreshPace {
  const failures = outcome === "failed" ? current.failures + 1 : 0;
  return {
    delayMs: nextMobileFolderlessIdleRefreshDelay({
      currentDelayMs: current.delayMs,
      receivedFrame: outcome === "changed",
    }),
    failures,
    reconnecting: failures >= RECONNECTING_AFTER_FAILURES,
  };
}
