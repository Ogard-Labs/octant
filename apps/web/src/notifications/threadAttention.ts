/**
 * Which threads are waiting on the user, and what changed since the last look.
 *
 * The renderer already knows every attention signal it renders in the sidebar;
 * this model turns that into the two native surfaces the desktop shell owns —
 * a one-shot banner per newly raised signal, and a standing dock badge count
 * of the threads that need the person.
 */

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
  readonly source: "chat" | "code" | "work";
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
  readonly source: "chat" | "code" | "work";
  readonly projectId?: string;
  /**
   * Which stop this is (the Chat attempt, or the Work or Code turn), when the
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
  /**
   * Threads with a subagent waiting on the person. They count toward the
   * badge like a signal on that thread, once, and are never announced: the
   * subagent's own request is what the Inbox lists.
   */
  readonly waitingThreadIds?: ReadonlyArray<string>;
  /** The thread the user is looking at, when the window has focus. */
  readonly watchedThreadId?: string;
  readonly windowFocused: boolean;
}

export interface ThreadAttentionOutcome {
  readonly badgeCount: number;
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

export function signalKey(signal: ThreadAnnouncement): string {
  const key = `${signal.threadId}:${signal.reason}`;
  return "stopId" in signal && signal.stopId !== undefined ? `${key}:${signal.stopId}` : key;
}

/**
 * A signal on the thread the user is actively watching is answered by the UI
 * itself, so it neither banners nor badges.
 */
function isWatched(signal: ThreadAnnouncement, input: ThreadAttentionInput): boolean {
  return input.windowFocused && signal.threadId === input.watchedThreadId;
}

export function evaluateThreadAttention(
  input: ThreadAttentionInput,
  raised: ReadonlySet<string> = EMPTY_THREAD_ATTENTION,
): ThreadAttentionOutcome {
  const announce: ThreadAnnouncement[] = [];
  const nextRaised = new Set<string>();
  const badgedThreads = new Set<string>();
  const stoppedThreads = new Set<string>();
  for (const stop of input.stops ?? []) {
    if (!isWatched(stop, input)) stoppedThreads.add(stop.threadId);
  }
  for (const signal of input.signals) {
    const key = signalKey(signal);
    if (nextRaised.has(key)) continue;
    nextRaised.add(key);
    if (isWatched(signal, input)) continue;
    if (needsThePerson(signal)) badgedThreads.add(signal.threadId);
    // The stop says how the turn ended; a "Turn finished" beside it would be
    // a second banner for the same event. It stays raised, so it does not
    // arrive late once the stop clears.
    if (signal.reason === "turn-finished" && stoppedThreads.has(signal.threadId)) continue;
    if (!raised.has(key)) announce.push(signal);
  }
  for (const stop of input.stops ?? []) {
    const key = signalKey(stop);
    if (nextRaised.has(key)) continue;
    nextRaised.add(key);
    if (isWatched(stop, input)) continue;
    if (!raised.has(key)) announce.push(stop);
  }
  for (const threadId of input.waitingThreadIds ?? []) {
    if (!(input.windowFocused && threadId === input.watchedThreadId)) badgedThreads.add(threadId);
  }
  return { announce, badgeCount: badgedThreads.size, raised: nextRaised };
}
