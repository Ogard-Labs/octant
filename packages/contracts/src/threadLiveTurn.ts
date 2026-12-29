import { Schema } from "effect";
import { GlobalSequence, UtcTimestamp } from "./events";
import { NonNegativeInt } from "./schemaPrimitives";
import { MAX_THREAD_TASKS_PER_TURN } from "./threadTasks";

/** Longest tool label a navigation row carries; the host truncates before this. */
export const MAX_LIVE_STEP_TOOL_LENGTH = 80;
/** Longest redacted argument a navigation row carries. */
export const MAX_LIVE_STEP_ARGUMENT_LENGTH = 160;
/** Longest host-derived coordinator progress line a sidebar, mobile or Navigator row carries. */
export const MAX_COORDINATOR_PROGRESS_LENGTH = 160;

/**
 * What kind of host-derived state produced a coordinator's progress line.
 * Higher-precedence live states (blocked, failed) always retire older summaries.
 */
export const CoordinatorProgressKind = Schema.Literals([
  "blocked",
  "failed",
  "working",
  "waiting",
  "changed",
]);
export type CoordinatorProgressKind = typeof CoordinatorProgressKind.Type;

/**
 * A concise, timestamped, host-derived explanation of what a coordinator
 * changed, what is happening next, or what is blocked. Derived exclusively
 * from existing turns and host facts with no model calls; never placed in a
 * coordinator's trusted roster and never authoritative over live host state.
 */
export const CoordinatorProgressLine = Schema.Struct({
  text: Schema.Trimmed.check(
    Schema.isNonEmpty(),
    Schema.isMaxLength(MAX_COORDINATOR_PROGRESS_LENGTH),
  ),
  /**
   * Viewer-safe generic count/activity wording with worker titles and live
   * tool arguments omitted, used whenever worker titles are hidden or display
   * masking is active.
   */
  genericText: Schema.optional(
    Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(MAX_COORDINATOR_PROGRESS_LENGTH)),
  ),
  updatedAt: UtcTimestamp,
  kind: CoordinatorProgressKind,
});
export type CoordinatorProgressLine = typeof CoordinatorProgressLine.Type;

export const CoordinatorProgressFields = {
  coordinatorProgress: Schema.optional(CoordinatorProgressLine),
  /**
   * True when a coordinator's latest completed turn was a routine background
   * worker exchange with no failure or pending decision, so clients do not
   * create an unread dot, badge, sound or push for that exchange alone.
   */
  routineBackgroundOnly: Schema.optional(Schema.Literal(true)),
  /**
   * Journal position of the latest non-routine activity on a coordinator thread
   * when `routineBackgroundOnly` is true, so a later routine worker exchange
   * never suppresses an earlier unread reply. Absent when every turn so far was
   * routine or when `routineBackgroundOnly` is not set.
   */
  notableLastSequence: Schema.optional(GlobalSequence),
} as const;

/**
 * What a running thread is doing right now, as far as the host can say without
 * exposing content. `tool` is the latest tool activity: its name and, when the
 * provider reported one, a single redacted, truncated line of its argument (a
 * command, a checkout-relative path). `waiting` is the turn parked on the
 * person. Neither ever carries file contents, a secret, or an absolute path.
 */
export const ThreadLiveStep = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("tool"),
    tool: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(MAX_LIVE_STEP_TOOL_LENGTH)),
    argument: Schema.optional(
      Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(MAX_LIVE_STEP_ARGUMENT_LENGTH)),
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal("waiting"),
    reason: Schema.Literals(["approval", "user-input"]),
  }),
]);
export type ThreadLiveStep = typeof ThreadLiveStep.Type;

/** Completed provider tasks, or successful tool steps when no plan has been reported. */
export const ThreadTurnProgress = Schema.Struct({
  completed: NonNegativeInt,
  total: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_THREAD_TASKS_PER_TURN })),
  ),
}).check(
  Schema.makeFilter(({ completed, total }) =>
    total === undefined ? completed > 0 : completed <= total,
  ),
);
export type ThreadTurnProgress = typeof ThreadTurnProgress.Type;

/** Only time and counts can travel on to the phone's live status. */
export const ThreadTurnProgressFields = {
  turnStartedAt: Schema.optional(UtcTimestamp),
  turnProgress: Schema.optional(ThreadTurnProgress),
} as const;

/**
 * The live-turn facts a Chat, Work, or Code navigation row may carry while its
 * turn is running. All are optional and absent together outside a live turn:
 * the host holds them in memory for the turn's lifetime, so an older host, a
 * restarted host, and an idle thread all read as "nothing to say".
 *
 * `turnStartedAt` is when the latest turn began. `liveStep` is its latest step.
 */
export const ThreadLiveTurnFields = {
  ...ThreadTurnProgressFields,
  liveStep: Schema.optional(ThreadLiveStep),
} as const;
