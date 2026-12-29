import type { MobileInboxRow, MobileRowPullRequests } from "@octant/client-runtime";
import { shortAge } from "@octant/domain/short-age";
import { hasTurnStop, threadLimitHolds } from "@octant/domain/sidebar-thread-status-policy";
import {
  INDEFINITE_SNOOZE_UNTIL,
  settledCauseText,
  snoozeWakeLabel,
} from "@octant/domain/thread-completion-policy";
import { CHECK_PRESENTATION, PULL_REQUEST_PRESENTATION } from "@octant/theme/status-presentation";
import type { ThemeColors } from "../../design-system/tokens";
import {
  pullRequestStateInk,
  forgeStatusInk,
  type ForgeStatusTone,
} from "../ui/statusPresentation";
import { MOBILE_COPY } from "../copy";
import { mobileThreadShelf, mobileThreadWoke } from "./threadShelf";
import { t, tSense, tShared, tSpan, withinSentence } from "../language/translate";

/**
 * A checkout thread whose own lifecycle the host records as `waiting` or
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
  "woke",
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
  /** The column holds the time until the thread wakes, which is no age. */
  readonly wakes?: true;
}

/** An age as short as a row has room for, on the desktop's scale. */
export function compactAge(at: string, now: Date): string {
  return tSpan(ageFigure(at, now));
}

/** The age before it is put in words: "9m", "now", or nothing. */
function ageFigure(at: string, now: Date): string {
  return shortAge(at, now.getTime()) ?? "";
}

const SPOKEN_UNITS: ReadonlyMap<string, (count: number) => string> = new Map([
  ["m", (count) => (count === 1 ? t`${count} minute` : t`${count} minutes`)],
  ["h", (count) => (count === 1 ? t`${count} hour` : t`${count} hours`)],
  ["d", (count) => (count === 1 ? t`${count} day` : t`${count} days`)],
  ["w", (count) => (count === 1 ? t`${count} week` : t`${count} weeks`)],
  ["y", (count) => (count === 1 ? t`${count} year` : t`${count} years`)],
]);

/** "9m" read aloud: "9 minutes". Absent under a minute, which has no figure. */
function spokenSpan(short: string): string | undefined {
  const count = Number.parseInt(short, 10);
  const unit = SPOKEN_UNITS.get(short.slice(-1));
  if (Number.isNaN(count) || unit === undefined) return undefined;
  return unit(count);
}

/** "2 days ago", or "just now" under a minute; nothing where the age is hidden. */
function spokenAgo(short: string): string {
  if (short === "") return "";
  const span = spokenSpan(short);
  return span === undefined ? t("just now") : t`${span} ago`;
}

/** A state that has lasted a while, with how long in words once there is a minute to say. */
function lasting(word: string, age: string): string {
  const span = spokenSpan(age);
  return span === undefined ? word : `${word}, ${span}`;
}

/**
 * The line a settled thread's screen carries: when it settled and why. The
 * row itself stays slim, so the cause is read here, as in the desktop notice.
 */
export function settledThreadNoticeText(row: MobileInboxRow, now: Date): string | undefined {
  if (row.completedAt === undefined) return undefined;
  const settled = ageFigure(row.completedAt, now);
  return [
    // Under a minute reads "just now", as the desktop's notice does.
    settled === "" || settled === "now" ? t("Settled just now") : t`Settled ${tSpan(settled)} ago`,
    tShared(settledCauseText(row.settledBy)),
  ]
    .filter((part) => part !== undefined)
    .join(" · ");
}

/** The state a thread contributes to active lists, Inbox and live status. */
export function activeThreadState(row: MobileInboxRow, now: Date): ThreadRowKind | undefined {
  if (row.status === "archived" || mobileThreadShelf(row, now) !== "active") return undefined;
  return stateInPlay(row, now, false, false).kind;
}

export function threadRowState(row: MobileInboxRow, now: Date, showAge = true): ThreadRowState {
  const state = readRowState(row, now, showAge);
  const age = tSpan(state.age);
  return { ...state, age, word: state.word === state.age ? age : state.word };
}

function readRowState(row: MobileInboxRow, now: Date, showAge: boolean): ThreadRowState {
  if (row.snooze !== undefined && mobileThreadShelf(row, now) === "snoozed") {
    return asleep(stateInPlay(row, now, false, true), row.snooze.until, now);
  }
  if (row.completedAt !== undefined) {
    const settled = showAge ? ageFigure(row.completedAt, now) : "";
    const cause = tShared(settledCauseText(row.settledBy));
    return {
      kind: "settled",
      word: settled,
      spoken: [t`Settled ${spokenAgo(settled)}`.trimEnd(), cause].filter(Boolean).join(", "),
      age: settled,
    };
  }
  return stateInPlay(row, now, showAge, false);
}

/**
 * A snoozed row's time says when the thread comes back, never when it last
 * moved: beside a clock, or the clock alone where nothing wakes it. It stays
 * where ages are hidden, since it is the one fact the shelf is read for.
 */
function asleep(held: ThreadRowState, until: string, now: Date): ThreadRowState {
  const wake = until === INDEFINITE_SNOOZE_UNTIL ? "" : snoozeWakeLabel(until, now.toISOString());
  const span = spokenSpan(wake);
  const rests = span === undefined ? MOBILE_COPY.rowSnoozedIndefinitely : t`Wakes in ${span}`;
  return {
    kind: held.kind,
    word: held.kind === "idle" ? rests : held.word,
    spoken: held.spoken === "" ? rests : `${held.spoken}, ${rests}`,
    age: wake,
    wakes: true,
  };
}

/** `resting`: the thread is put away, so a limit or a failure it has is not what it says. */
function stateInPlay(
  row: MobileInboxRow,
  now: Date,
  showAge: boolean,
  resting: boolean,
): ThreadRowState {
  const age = showAge ? ageFigure(row.freshness, now) : "";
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
  if (row.waitingAsk !== undefined) return said("asking", tShared(row.waitingAsk.label));
  if (row.live === "needs-input") return said("asking", t("Needs you"));
  if (row.reviewState === "changes-requested")
    return said("changes-requested", t("Changes requested"));
  if (row.live === "working") {
    // From the turn's own start: each update of the turn moves the thread, and
    // counting from there kept falling back to nothing.
    const ran = showAge ? ageFigure(row.turnStartedAt ?? row.freshness, now) : "";
    return {
      kind: "working",
      word: MOBILE_COPY.working,
      spoken: lasting(MOBILE_COPY.working, ran),
      age: ran,
    };
  }
  // Ranked as the desktop's sidebar ranks them: Limited below Working, Snooze
  // ended and Finished below Failed, and Waiting last, since a watch or wake-up
  // stays on after it wakes the thread.
  const limited = resting ? undefined : limitedState(row, now, age);
  if (limited !== undefined) return limited;
  // Only the host's own fact: it stays until a later turn replaces it.
  if (!resting && row.latestTurnFailed === true)
    return {
      kind: "failed",
      word: MOBILE_COPY.rowFailed,
      spoken: MOBILE_COPY.rowFailedSpoken,
      age,
    };
  // A thread whose own lifecycle needs the person keeps saying that instead.
  const needsPerson = lifecycleNeedsPerson(row.status);
  if (!needsPerson && mobileThreadWoke(row, now)) return said("woke", MOBILE_COPY.rowSnoozeEnded);
  // The read mark survives a stopped turn and the expiry of its countdown.
  if (
    !resting &&
    row.unread === true &&
    !row.restored &&
    row.status !== "archived" &&
    !needsPerson &&
    row.waitingForCoordinator !== true &&
    row.routineBackgroundOnly !== true &&
    !hasTurnStop(row)
  )
    return said("finished", t("Finished"));
  if (row.reviewState === "pending") return said("in-review", t("In review"));
  if (row.reviewState === "approved") return said("approved", t("Approved"));
  if (needsPerson) return said("asking", t("Needs you"));
  if (row.waitingSince !== undefined) {
    const waited = showAge ? ageFigure(row.waitingSince, now) : "";
    return {
      kind: "waiting",
      word: MOBILE_COPY.rowWaiting,
      spoken: lasting(MOBILE_COPY.rowWaiting, waited),
      age: waited === "" ? age : waited,
    };
  }
  return { kind: "idle", word: age, spoken: spokenAgo(age), age };
}

/**
 * A provider usage limit holds the latest turn. It names the time until the
 * reset while the provider's declared reset is still ahead, and drops the
 * word once that reset has passed on this clock; a stop with no reset, a
 * billing one, stays until the host says otherwise.
 */
function limitedState(row: MobileInboxRow, now: Date, age: string): ThreadRowState | undefined {
  if (!threadLimitHolds(row, now.getTime())) return undefined;
  const resetsAt = row.limited?.resetsAt;
  if (resetsAt === undefined) {
    return { kind: "limited", word: MOBILE_COPY.rowLimited, spoken: MOBILE_COPY.rowLimited, age };
  }
  // Counted as a wake time is, so it never reads "now" while time remains.
  const until = snoozeWakeLabel(resetsAt, now.toISOString());
  return {
    kind: "limited",
    word: MOBILE_COPY.rowLimited,
    spoken: t`${MOBILE_COPY.rowLimited}, resets in ${spokenSpan(until) ?? tSpan(until)}`,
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
    ? `${pullRequests.number} ${withinSentence(tShared(PULL_REQUEST_PRESENTATION[state].label))}`
    : String(pullRequests.number);
}

/** The same mark read aloud: the row's label once gave the number and never the state. */
export function pullRequestSpoken(pullRequests: MobileRowPullRequests): string {
  if (pullRequests.count !== 1) return t`${pullRequests.count} pull requests`;
  const { state } = pullRequests;
  return state === "unknown"
    ? t`Pull request ${pullRequests.number}`
    : t`Pull request ${pullRequests.number}, ${withinSentence(state === "open" ? tSense("Open", "state") : tShared(PULL_REQUEST_PRESENTATION[state].label))}`;
}

/**
 * The thread's pull request in a few words for its bar: "#12 checks failing",
 * "#12 ready to merge", "#12 merged". What blocks it leads; a thread with
 * more than one names how many more.
 */
export function threadPullRequestStatus(pullRequests: MobileRowPullRequests): string {
  const more = pullRequests.count > 1 ? ` +${pullRequests.count - 1}` : "";
  return `#${pullRequests.number} ${pullRequestStanding(pullRequests).label}${more}`;
}

/** The reference keeps its lifecycle colour even when a failed check or
 * merge in progress gives the adjacent words a different colour. */
export function threadPullRequestMarks(pull: MobileRowPullRequests, colors: ThemeColors) {
  const reference = pullRequestStateInk(pull.state, colors);
  const standing = pullRequestStanding(pull);
  return [
    { text: `#${pull.number}`, color: reference },
    {
      text: standing.label,
      color: standing.tone === undefined ? reference : forgeStatusInk(standing.tone, colors),
    },
  ];
}

function pullRequestStanding(pull: MobileRowPullRequests): {
  readonly label: string;
  readonly tone?: ForgeStatusTone;
} {
  const { state } = pull;
  if (state === "merged" || state === "closed" || state === "draft")
    return { label: withinSentence(tShared(PULL_REQUEST_PRESENTATION[state].label)) };
  if (pull.checks === "failing")
    return { label: t("checks failing"), tone: CHECK_PRESENTATION.failing.tone };
  if (pull.mergeability === "conflicting") return { label: t("has conflicts"), tone: "negative" };
  if (pull.merging !== undefined)
    return { label: t("merging"), tone: pull.merging === "queued" ? "queued" : "progress" };
  if (pull.readyToMerge === true) return { label: t("ready to merge"), tone: "positive" };
  if (pull.checks === "pending")
    return { label: t("checks running"), tone: CHECK_PRESENTATION.pending.tone };
  return {
    label:
      state === "unknown" ? withinSentence(t("Unknown")) : withinSentence(tSense("Open", "state")),
  };
}
