import type {
  ThreadBoardPullRequestChecksSummary,
  ThreadBoardPullRequestReviewSummary,
  ThreadBoardPullRequestState,
} from "@octant/contracts";
import type { SidebarThreadStatus } from "@octant/contracts/sidebar-thread-status";

/**
 * One table of how a state looks and reads, for every client. Each surface
 * used to pick its own colour, glyph and word, so the same thread read amber
 * in one place and blue in another, and "checks running" was amber on Home
 * while it was blue in the sidebar. Pure data: a client maps the tone to its
 * own ink through `STATUS_TONE_ROLE` and the glyph name to its own icon.
 *
 * The groups a list of threads is cut into and the states of a run are in
 * `workPresentation.ts`, which reads this file and which only the pages that
 * list work load.
 */

/**
 * - `held`: waits until the person acts (an ask, an approval, a question, a
 *   reached limit). The only amber.
 * - `progress`: work under way. One fixed blue.
 * - `positive`: open, passed, approved, added, ready or done.
 * - `negative`: closed, failed, changes requested, removed, cannot run.
 * - `neutral`: everything else, including a wait on something that is not
 *   the person.
 */
export const STATUS_TONES = ["held", "progress", "positive", "negative", "neutral"] as const;
export type StatusTone = (typeof STATUS_TONES)[number];

/** The theme role whose ink a tone is drawn in. */
export type StatusToneRole =
  | "warning-text"
  | "palette-blue"
  | "success-text"
  | "danger-text"
  | "text-muted";

export const STATUS_TONE_ROLE: Readonly<Record<StatusTone, StatusToneRole>> = {
  held: "warning-text",
  progress: "palette-blue",
  positive: "success-text",
  negative: "danger-text",
  neutral: "text-muted",
};

/** Semantic glyph names; each client maps a name to its own icon. */
export const STATUS_GLYPHS = [
  "spinner",
  "shield",
  "question",
  "alert",
  "clock",
  "clock-fading",
  "check",
  "check-circle",
  "cross",
  "x-circle",
  "pause",
  "dot",
  "pull-request",
  "pull-request-draft",
  "pull-request-merged",
  "pull-request-closed",
  "pull-request-queued",
  "plus",
  "minus",
  "arrow-right",
] as const;
export type StatusGlyph = (typeof STATUS_GLYPHS)[number];

export interface StatusPresentation {
  readonly tone: StatusTone;
  readonly glyph: StatusGlyph;
  /** The word a surface shows for the state. */
  readonly label: string;
}

/**
 * A thread's state as the sidebar resolves it, and `done` for a settled thread
 * or one with an old Done mark. `unread` is a turn that ended and nobody has
 * looked at: it is Finished.
 */
export type ThreadPresentationState = SidebarThreadStatus | "done";

export const THREAD_STATUS_PRESENTATION = {
  working: { tone: "progress", glyph: "spinner", label: "Working" },
  // An older host does not say what it asks, and it only ever asked for
  // approval; `NEEDS_YOU_PRESENTATION` has the glyph of either kind.
  attention: { tone: "held", glyph: "shield", label: "Needs you" },
  limited: { tone: "held", glyph: "alert", label: "Limited" },
  failed: { tone: "negative", glyph: "x-circle", label: "Failed" },
  // Waiting on a watch, not on the person.
  waiting: { tone: "neutral", glyph: "clock-fading", label: "Waiting" },
  woke: { tone: "neutral", glyph: "clock", label: "Snooze ended" },
  unread: { tone: "positive", glyph: "check-circle", label: "Finished" },
  done: { tone: "positive", glyph: "check-circle", label: "Settled" },
} as const satisfies Readonly<Record<ThreadPresentationState, StatusPresentation>>;

/** What a thread waiting on the person asks for. */
export type AskPresentationState = "approval" | "user-input";

/**
 * The kind of request, for an item that already stands under Needs you (a row
 * in that group, a decision in a list of decisions). A thread, a turn or a run
 * on its own says `NEEDS_YOU_PRESENTATION`.
 */
export const ASK_PRESENTATION = {
  approval: { tone: "held", glyph: "shield", label: "Permission" },
  "user-input": { tone: "held", glyph: "question", label: "Input" },
} as const satisfies Readonly<Record<AskPresentationState, StatusPresentation>>;

/** The state of whatever waits on the person: one word, with the glyph of what it asks. */
export const NEEDS_YOU_PRESENTATION = {
  approval: { ...ASK_PRESENTATION.approval, label: "Needs you" },
  "user-input": { ...ASK_PRESENTATION["user-input"], label: "Needs you" },
} as const satisfies Readonly<Record<AskPresentationState, StatusPresentation>>;

/**
 * A pull request's own state, and `queued` for an open one that sits in the
 * host's merge queue: nothing waits on the person, and it is not merged yet.
 */
export type PullRequestPresentationState = ThreadBoardPullRequestState | "queued";

export const PULL_REQUEST_PRESENTATION = {
  open: { tone: "positive", glyph: "pull-request", label: "Open" },
  draft: { tone: "neutral", glyph: "pull-request-draft", label: "Draft" },
  queued: { tone: "progress", glyph: "pull-request-queued", label: "Queued" },
  merged: { tone: "positive", glyph: "pull-request-merged", label: "Merged" },
  closed: { tone: "negative", glyph: "pull-request-closed", label: "Closed" },
  unknown: { tone: "neutral", glyph: "pull-request", label: "Pull request" },
} as const satisfies Readonly<Record<PullRequestPresentationState, StatusPresentation>>;

export const CHECK_PRESENTATION = {
  passing: { tone: "positive", glyph: "check", label: "Passed" },
  failing: { tone: "negative", glyph: "cross", label: "Failing" },
  pending: { tone: "progress", glyph: "clock", label: "Running" },
  unknown: { tone: "neutral", glyph: "dot", label: "No checks" },
} as const satisfies Readonly<Record<ThreadBoardPullRequestChecksSummary, StatusPresentation>>;

/** A review as the host summarizes it, and `draft`, which outranks any decision. */
export type ReviewPresentationState = ThreadBoardPullRequestReviewSummary | "draft";

export const REVIEW_PRESENTATION = {
  approved: { tone: "positive", glyph: "check", label: "Approved" },
  "changes-requested": { tone: "negative", glyph: "cross", label: "Changes requested" },
  pending: { tone: "neutral", glyph: "dot", label: "In review" },
  none: { tone: "neutral", glyph: "dot", label: "No review" },
  unknown: { tone: "neutral", glyph: "dot", label: "In review" },
  draft: { tone: "neutral", glyph: "pull-request-draft", label: "Draft" },
} as const satisfies Readonly<Record<ReviewPresentationState, StatusPresentation>>;

/** How a file changed in a diff. */
export type DiffMarkState = "added" | "removed" | "modified" | "renamed";

export const DIFF_MARK_PRESENTATION = {
  added: { tone: "positive", glyph: "plus", label: "Added" },
  removed: { tone: "negative", glyph: "minus", label: "Removed" },
  modified: { tone: "neutral", glyph: "dot", label: "Modified" },
  renamed: { tone: "neutral", glyph: "arrow-right", label: "Renamed" },
} as const satisfies Readonly<Record<DiffMarkState, StatusPresentation>>;
