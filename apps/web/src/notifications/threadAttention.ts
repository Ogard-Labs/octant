import type { ThreadRoute } from "@octant/contracts/thread-route";
/** One-shot announcements are independent of the standing Inbox count. */
export type ThreadAttentionReason =
  | "turn-finished"
  | "approval-required"
  | "question-asked"
  | "follow-up-due";

export interface ThreadAttentionSignal {
  readonly threadId: string;
  readonly reason: ThreadAttentionReason;
  readonly title: string;
  readonly detail?: string;
  /** Which surface can open the thread; a thread id alone names no mode. */
  readonly source: ThreadRoute;
  readonly projectId?: string;
}

/** A signal that asks something of the person, which a finished turn does not. */
export type AskingThreadSignal = ThreadAttentionSignal & {
  readonly reason: Exclude<ThreadAttentionReason, "turn-finished">;
};

/**
 * A turn that stopped without finishing: it failed, or a provider usage limit
 * holds it. A stop is announced in place of "Turn finished" but is its own
 * type, so the Inbox, the badge and the jump, which read signals, never list
 * it.
 */
export type ThreadStopReason = "turn-failed" | "usage-limited";

export interface ThreadStopSignal {
  readonly threadId: string;
  readonly reason: ThreadStopReason;
  readonly title: string;
  /** A limit's reset, in words; a failure has none. */
  readonly detail?: string;
  readonly source: ThreadRoute;
  readonly projectId?: string;
  /**
   * Which stop this is (the folderless attempt, or the folder or checkout turn), when the
   * host names it. A newer stop on the same thread is a new event even when no
   * read saw the thread running in between, and this client announces each
   * one once, not on every window load.
   */
  readonly stopId?: string;
}

/** Anything an evaluation can announce. */
export type ThreadAnnouncement = ThreadAttentionSignal | ThreadStopSignal;

export interface ThreadAttentionInput {
  /** Every signal currently outstanding, across modes. */
  readonly signals: ReadonlyArray<ThreadAttentionSignal>;
  /**
   * Every current stop. Each is announced once, never counts toward the
   * badge, and silences its thread's "Turn finished": one event, one banner.
   */
  readonly stops?: ReadonlyArray<ThreadStopSignal>;
  /** Mode and thread together identify what this window is showing. */
  readonly watchedThreadKey?: string;
  readonly windowFocused: boolean;
}

export interface ThreadAttentionOutcome {
  /** Signals and stops raised since the previous evaluation and still unwatched. */
  readonly announce: ReadonlyArray<ThreadAnnouncement>;
  /** Opaque carry-over for the next evaluation. */
  readonly raised: ReadonlySet<string>;
}

export const EMPTY_THREAD_ATTENTION: ReadonlySet<string> = new Set<string>();

/**
 * The Inbox, its count and the dock badge hold what needs the person. A
 * finished turn is announced once and listed under Finished, so it never
 * counts here.
 */
export function needsThePerson(signal: ThreadAttentionSignal): signal is AskingThreadSignal {
  return signal.reason !== "turn-finished";
}

/** Different modes can assign the same thread id. */
export function inboxThreadKey(
  thread:
    | { readonly mode: string; readonly threadId: string }
    | Pick<ThreadAnnouncement, "source" | "threadId">,
) {
  return `${"mode" in thread ? thread.mode : thread.source}:${thread.threadId}`;
}

export function signalKey(signal: ThreadAnnouncement): string {
  const key = `${inboxThreadKey(signal)}:${signal.reason}`;
  return "stopId" in signal && signal.stopId !== undefined ? `${key}:${signal.stopId}` : key;
}

/**
 * A signal on the thread the user is actively watching is answered by the UI
 * itself, so it neither banners nor badges.
 */
function isWatched(signal: ThreadAnnouncement, input: ThreadAttentionInput): boolean {
  return input.windowFocused && inboxThreadKey(signal) === input.watchedThreadKey;
}

export function evaluateThreadAttention(
  input: ThreadAttentionInput,
  raised: ReadonlySet<string> = EMPTY_THREAD_ATTENTION,
): ThreadAttentionOutcome {
  const announce: ThreadAnnouncement[] = [];
  const nextRaised = new Set<string>();
  // A stop replaces Finished. Remember it through the next read too,
  // so a limit expiring on a still-unread row never announces a finish.
  for (const stop of input.stops ?? []) {
    nextRaised.add(`${inboxThreadKey(stop)}:turn-finished`);
  }
  const consider = (item: ThreadAnnouncement) => {
    const key = signalKey(item);
    if (nextRaised.has(key)) return;
    nextRaised.add(key);
    if (!isWatched(item, input) && !raised.has(key)) announce.push(item);
  };
  for (const signal of input.signals) consider(signal);
  for (const stop of input.stops ?? []) consider(stop);
  return { announce, raised: nextRaised };
}
