/**
 * Shared Work and Code thread-board policy. Status is always derived from
 * authoritative runtime, recovery, and delivery-target evidence, and cards are
 * never dragged between columns. The one status a person sets is Done on a
 * Work thread: marking it Done satisfies its delivery target upstream.
 *
 * Unread and follow-up are deliberately excluded: they are independent of
 * runtime status. Unread is a client overlay; follow-up is a durable obligation
 * that may sit on a Done card.
 */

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
}

/**
 * What a person sees a thread as. The status is the wire value a host derives;
 * its Waiting holds three different things (an ask, a finished turn nobody has
 * confirmed, and a wait on something else), so every view reads the group.
 */
export type ThreadBoardGroup = "needs-you" | "working" | "finished" | "waiting" | "paused" | "done";

/**
 * The one order every view of threads by state uses, most pressing first: what
 * the person has to answer, what runs, what is finished and waits to be looked
 * at, what waits on something else, what stopped before it was finished, and
 * what is done.
 */
export const THREAD_BOARD_GROUP_ORDER = [
  "needs-you",
  "working",
  "finished",
  "waiting",
  "paused",
  "done",
] as const satisfies ReadonlyArray<ThreadBoardGroup>;

/** The groups of work that is not Done, in the same order. */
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
   * Server-authoritative delivery-target satisfaction. For Code, ambiguous or
   * stale evidence has already been collapsed to `waiting` upstream, so this is
   * only `done` when the confirmed target is objectively satisfied. For Work it
   * is `done` once a person marked the thread Done, and `waiting` while a turn
   * that ran to its end waits on that mark. A completed model turn is never
   * enough on its own.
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
}

/**
 * Derive board status from authoritative evidence. Precedence is Done → In
 * Progress → Waiting → Ready. Waiting picks the most specific reason that still
 * applies: recovering, then awaiting input, then an open decision, then an
 * interrupted turn, then a waiting delivery target. A live provider request
 * outranks a decision because it holds an open turn; a decision never moves a
 * thread out of Done.
 */
export function deriveThreadBoardStatus(input: ThreadBoardStatusInput): ThreadBoardDerivation {
  if (input.deliverySatisfaction === "done") {
    return { status: "done", reason: "delivery-satisfied" };
  }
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
  if (input.deliverySatisfaction === "waiting") {
    return { status: "waiting", reason: "delivery-waiting" };
  }
  return { status: "ready", reason: "idle-unmet-delivery" };
}

/** The group a derivation belongs to, from the reason the host gave for it. */
export function threadBoardGroup(derivation: ThreadBoardDerivation): ThreadBoardGroup {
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
