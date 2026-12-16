import type { MobileInboxRow, MobileRowPullRequests } from "@octant/client-runtime";
import { settledCauseText } from "@octant/domain/thread-completion-policy";
import { PULL_REQUEST_PRESENTATION } from "@octant/theme/status-presentation";
import { MOBILE_COPY } from "../copy";
/**
 * A Code thread whose own lifecycle the host records as `waiting` or
 * `interrupted` needs the person, as the desktop's sidebar counts it
 * (`attention`). These are the host's lifecycle values, matched whole: the
 * text of a status is never searched for words like "fail" or "error".
 */
export function lifecycleNeedsPerson(status: string): boolean {
  return status === "waiting" || status === "interrupted";
}

/**
 * What a row says about its thread. A wait on the person (`input`, `asking`)
 * is kept apart from a requested change, a review and a message still to
 * send: all four once shared one kind and its amber.
 */
export const THREAD_ROW_KINDS = [
  "input",
  "asking",
  "changes-requested",
  "failed",
  "limited",
  "finished",
  "in-review",
  "approved",
  "working",
  "waiting",
  "sending",
  "idle",
  "settled",
] as const;
export type ThreadRowKind = (typeof THREAD_ROW_KINDS)[number];

export interface ThreadRowState {
  readonly kind: ThreadRowKind;
  /** What the row shows: the state in words, or a quiet thread's age. */
  readonly word: string;
  /** What a screen reader hears, where the word alone would not say it. */
  readonly spoken: string;
  /** How long since the thread last moved, or was settled, for the row's time column. */
  readonly age: string;
}

/** An age as short as a row has room for. */
export function compactAge(at: string, now: Date): string {
  const time = Date.parse(at);
  if (Number.isNaN(time)) return "";
  return compactSeconds(Math.max(0, Math.round((now.getTime() - time) / 1_000)));
}

function compactSeconds(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3_600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3_600)}h`;
  return `${Math.floor(seconds / 86_400)}d`;
}

/** A running turn says so in words; how long it has run is spoken. */
function working(age: string): ThreadRowState {
  return {
    kind: "working",
    word: MOBILE_COPY.working,
    spoken: age === "" ? MOBILE_COPY.working : `${MOBILE_COPY.working}, ${age}`,
    age,
  };
}

/**
 * The line a settled thread's screen carries: when it settled and why. The
 * row itself stays slim, so the cause is read here, as in the desktop notice.
 */
export function settledThreadNoticeText(row: MobileInboxRow, now: Date): string | undefined {
  if (row.completedAt === undefined) return undefined;
  const settled = compactAge(row.completedAt, now);
  return [
    // Under a minute reads "just now", as the desktop's notice does.
    settled === "" || /^\d+s$/.test(settled) ? "Settled just now" : `Settled ${settled} ago`,
    settledCauseText(row.settledBy),
  ]
    .filter((part) => part !== undefined)
    .join(" · ");
}

export function threadRowState(row: MobileInboxRow, now: Date, showAge = true): ThreadRowState {
  if (row.completedAt !== undefined) {
    const settled = showAge ? compactAge(row.completedAt, now) : "";
    const cause = settledCauseText(row.settledBy);
    return {
      kind: "settled",
      word: settled,
      spoken: [settled ? `Settled ${settled} ago` : "Settled", cause].filter(Boolean).join(", "),
      age: settled,
    };
  }
  const age = showAge ? compactAge(row.freshness, now) : "";
  const said = (kind: ThreadRowKind, word: string): ThreadRowState => ({
    kind,
    word,
    spoken: word,
    age,
  });
  // A question, the thread's own or a subagent's, says Input; every other ask
  // (an approval, a decision, a proposal) keeps its own word.
  if (row.waitingAsk?.question === true) {
    return {
      kind: "input",
      word: MOBILE_COPY.rowWaitingInput,
      spoken: MOBILE_COPY.rowWaitingInputSpoken,
      age,
    };
  }
  if (row.waitingAsk !== undefined) return said("asking", row.waitingAsk.label);
  if (row.live === "needs-input") return said("asking", "Needs you");
  if (row.reviewState === "changes-requested")
    return said("changes-requested", "Changes requested");
  if (row.live === "working") return working(age);
  // Ranked as the desktop's sidebar ranks them: Limited below Working, Ready
  // (here Finished) below Limited, and Waiting last, since a watch or wake-up
  // stays on after it wakes the thread.
  const limited = limitedState(row, now, age);
  if (limited !== undefined) return limited;
  // Only the host's own fact: it stays until a later turn replaces it.
  if (row.latestTurnFailed === true)
    return {
      kind: "failed",
      word: MOBILE_COPY.rowFailed,
      spoken: MOBILE_COPY.rowFailedSpoken,
      age,
    };
  if (row.unread === true) return said("finished", "Finished");
  if (row.reviewState === "pending") return said("in-review", "In review");
  if (row.reviewState === "approved") return said("approved", "Approved");
  if (lifecycleNeedsPerson(row.status)) return said("asking", "Needs you");
  if (row.waitingSince !== undefined) {
    const waited = showAge ? compactAge(row.waitingSince, now) : "";
    return {
      kind: "waiting",
      word: MOBILE_COPY.rowWaiting,
      spoken: waited === "" ? MOBILE_COPY.rowWaiting : `${MOBILE_COPY.rowWaiting}, ${waited}`,
      age: waited === "" ? age : waited,
    };
  }
  return { kind: "idle", word: age, spoken: age === "" ? "" : `${age} ago`, age };
}

/**
 * A provider usage limit holds the latest turn. It names the time until the
 * reset while the provider's declared reset is still ahead, and drops the
 * word once that reset has passed on this clock; a stop with no reset, a
 * billing one, stays until the host says otherwise.
 */
function limitedState(row: MobileInboxRow, now: Date, age: string): ThreadRowState | undefined {
  if (row.limited === undefined) return undefined;
  const { resetsAt } = row.limited;
  if (resetsAt === undefined) {
    return { kind: "limited", word: MOBILE_COPY.rowLimited, spoken: MOBILE_COPY.rowLimited, age };
  }
  const resets = Date.parse(resetsAt);
  if (Number.isNaN(resets) || resets <= now.getTime()) return undefined;
  const until = compactSeconds(Math.round((resets - now.getTime()) / 1_000));
  return {
    kind: "limited",
    word: MOBILE_COPY.rowLimited,
    spoken: `${MOBILE_COPY.rowLimited}, resets in ${until}`,
    age: until,
  };
}

/** Two letters that stand for a Project beside its threads. */
export function projectMonogram(name: string): string {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 0);
  const [first, second] = words;
  if (first === undefined) return "";
  return (
    second === undefined ? first.slice(0, 2) : `${first.charAt(0)}${second.charAt(0)}`
  ).toUpperCase();
}

/**
 * The words beside a row's pull-request glyph. The phone's icons have no
 * draft and no closed pull request, so both drew the open one's glyph and
 * only their colour said which; the chip says it in a word. A merged one has
 * the merge glyph, and several pull requests share no one state.
 */
export function pullRequestChip(pullRequests: MobileRowPullRequests): string {
  if (pullRequests.count !== 1) return `+${pullRequests.count}`;
  const { state } = pullRequests;
  return state === "draft" || state === "closed"
    ? `${pullRequests.number} ${PULL_REQUEST_PRESENTATION[state].label.toLowerCase()}`
    : String(pullRequests.number);
}

/** The same mark read aloud: the row's label once gave the number and never the state. */
export function pullRequestSpoken(pullRequests: MobileRowPullRequests): string {
  if (pullRequests.count !== 1) return `${pullRequests.count} pull requests`;
  const { state } = pullRequests;
  return state === "unknown"
    ? `Pull request ${pullRequests.number}`
    : `Pull request ${pullRequests.number}, ${PULL_REQUEST_PRESENTATION[state].label.toLowerCase()}`;
}

/**
 * The thread's pull request in a few words for its bar: "#12 checks failing",
 * "#12 ready to merge", "#12 merged". What blocks it leads; a thread with
 * more than one names how many more.
 */
export function threadPullRequestStatus(pullRequests: MobileRowPullRequests): string {
  const number = `#${pullRequests.number}`;
  const more = pullRequests.count > 1 ? ` +${pullRequests.count - 1}` : "";
  const words =
    pullRequests.state === "merged"
      ? "merged"
      : pullRequests.state === "closed"
        ? "closed"
        : pullRequests.state === "draft"
          ? "draft"
          : pullRequests.checks === "failing"
            ? "checks failing"
            : pullRequests.mergeability === "conflicting"
              ? "has conflicts"
              : pullRequests.merging !== undefined
                ? "merging"
                : pullRequests.readyToMerge === true
                  ? "ready to merge"
                  : pullRequests.checks === "pending"
                    ? "checks running"
                    : "open";
  return `${number} ${words}${more}`;
}
