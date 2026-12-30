/** Live work and unanswered requests take priority over historical marks. */
export type ThreadBoardStatus = "ready" | "in-progress" | "waiting" | "done";

/**
 * Why the policy placed the thread in that status. Waiting keeps a specific
 * reason so a grouped list and a compact column can both show what is owed.
 */
export type ThreadBoardReason =
  | "delivery-satisfied"
  | "executing"
  | "awaiting-input"
  | "decision-pending"
  | "interrupted"
  | "recovering"
  | "delivery-waiting"
  | "idle-unmet-delivery";

export interface ThreadBoardDerivation {
  readonly status: ThreadBoardStatus;
  readonly reason: ThreadBoardReason;
  /** Set when the thread waits for agents it started, whatever the reason says. */
  readonly waitingForAgents?: true | undefined;
}

/**
 * What a person sees a thread as. The status is the wire value a host derives;
 * its Waiting holds three different things (an ask, a turn that ended, and a
 * wait on something else), so every view reads the group.
 */
export type ThreadBoardGroup = "needs-you" | "working" | "finished" | "waiting" | "paused" | "done";

/**
 * The one order every view of threads by state uses, most pressing first: what
 * the person has to answer, what runs, what is finished and waits to be looked
 * at, what waits on something else, what stopped or has not run yet, and what
 * carries an old Done mark. Clients show that last group only when it has cards.
 */
export const THREAD_BOARD_GROUP_ORDER = [
  "needs-you",
  "working",
  "finished",
  "waiting",
  "paused",
  "done",
] as const satisfies ReadonlyArray<ThreadBoardGroup>;

/** The groups without an old Done mark, in the same order. */
export const THREAD_BOARD_OPEN_GROUP_ORDER = [
  "needs-you",
  "working",
  "finished",
  "waiting",
  "paused",
] as const satisfies ReadonlyArray<ThreadBoardGroup>;

/**
 * The statuses a host holds a group's threads under. A query names statuses,
 * so a view that asks for one group asks for these and keeps the group's own.
 */
export const THREAD_BOARD_GROUP_STATUSES: Readonly<
  Record<ThreadBoardGroup, ReadonlyArray<ThreadBoardStatus>>
> = {
  "needs-you": ["waiting"],
  working: ["in-progress"],
  finished: ["waiting"],
  waiting: ["waiting"],
  // An interrupted turn is held under Waiting; it is as paused as an idle one.
  paused: ["ready", "waiting"],
  done: ["done"],
};

/**
 * Authoritative runtime signals used to derive a board status. All four wait
 * inputs are server-resolved projections; unread and follow-up are excluded
 * because they are independent of runtime status.
 */
export interface ThreadBoardStatusInput {
  /**
   * `done` for an older thread with a manual completion mark, `waiting` once
   * the latest turn ran to its end. Neither says that the work is complete.
   */
  readonly deliverySatisfaction: "pending" | "waiting" | "done";
  /** A provider turn, tool, or subagent is actively executing. */
  readonly executing: boolean;
  /** Runtime work is waiting for a decision, approval, or input. */
  readonly awaitingInput: boolean;
  /** The latest provider turn was interrupted and nothing later superseded it. */
  readonly interrupted: boolean;
  /**
   * The thread's metadata projection is recovering (a missing Project
   * projection or an operation-journal rebuild).
   */
  readonly recovering: boolean;
  /**
   * The thread's latest finished turn closed by asking the person to decide
   * something, and nothing has answered or set it aside since. Absent means
   * no decision is open.
   */
  readonly decisionPending?: boolean;
  /**
   * No turn runs, but an agent the thread started still works or will start by
   * itself. Absent means none does.
   */
  readonly agentsWorking?: boolean;
}

/**
 * Current work and requests for input take precedence over legacy Done marks.
 */
export function deriveThreadBoardStatus(input: ThreadBoardStatusInput): ThreadBoardDerivation {
  if (input.executing) {
    return { status: "in-progress", reason: "executing" };
  }
  if (input.recovering) {
    return { status: "waiting", reason: "recovering" };
  }
  if (input.awaitingInput) {
    return { status: "waiting", reason: "awaiting-input" };
  }
  if (input.decisionPending === true) {
    return { status: "waiting", reason: "decision-pending" };
  }
  if (input.interrupted) {
    return { status: "waiting", reason: "interrupted" };
  }
  // The turn ended, the work did not: its agents have not come back yet.
  if (input.agentsWorking === true) {
    return { status: "waiting", reason: "delivery-waiting", waitingForAgents: true };
  }
  if (input.deliverySatisfaction === "done") {
    return { status: "done", reason: "delivery-satisfied" };
  }
  if (input.deliverySatisfaction === "waiting") {
    return { status: "waiting", reason: "delivery-waiting" };
  }
  return { status: "ready", reason: "idle-unmet-delivery" };
}

/** The group a derivation belongs to, from the reason the host gave for it. */
export function threadBoardGroup(derivation: ThreadBoardDerivation): ThreadBoardGroup {
  if (derivation.waitingForAgents === true) return "waiting";
  switch (derivation.reason) {
    case "delivery-satisfied":
      return "done";
    case "executing":
      return "working";
    case "awaiting-input":
    case "decision-pending":
      return "needs-you";
    case "delivery-waiting":
      return "finished";
    case "recovering":
      return "waiting";
    case "interrupted":
    case "idle-unmet-delivery":
      return "paused";
  }
}

export function threadBoardGroupRank(derivation: ThreadBoardDerivation): number {
  return THREAD_BOARD_GROUP_ORDER.indexOf(threadBoardGroup(derivation));
}

export interface ThreadBoardProjectSortItem extends ThreadBoardDerivation {
  readonly lastMeaningfulActivityAtMs: number | null;
}

/**
 * Compare two cards for the Project grouping: by the group order (Needs you
 * first, Done last), then by most recent meaningful activity within the same
 * group. Cards with no recorded activity sort last.
 */
export function compareThreadBoardProjectOrder(
  a: ThreadBoardProjectSortItem,
  b: ThreadBoardProjectSortItem,
): number {
  const rank = threadBoardGroupRank(a) - threadBoardGroupRank(b);
  if (rank !== 0) return rank;
  return compareRecencyDescending(a.lastMeaningfulActivityAtMs, b.lastMeaningfulActivityAtMs);
}

/**
 * Compare two cards for a state column: purely by most recent meaningful
 * activity (descending). Cards with no recorded activity sort last.
 */
export function compareThreadBoardActivityDescending(
  a: { readonly lastMeaningfulActivityAtMs: number | null },
  b: { readonly lastMeaningfulActivityAtMs: number | null },
): number {
  return compareRecencyDescending(a.lastMeaningfulActivityAtMs, b.lastMeaningfulActivityAtMs);
}

function compareRecencyDescending(a: number | null, b: number | null): number {
  const aValue = a ?? Number.NEGATIVE_INFINITY;
  const bValue = b ?? Number.NEGATIVE_INFINITY;
  if (aValue === bValue) return 0;
  return bValue - aValue;
}
