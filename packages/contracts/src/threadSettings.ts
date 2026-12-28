import { Schema } from "effect";

export const MIN_COMPLETED_THREAD_ARCHIVE_DAYS = 1;
export const MAX_COMPLETED_THREAD_ARCHIVE_DAYS = 365;
export const CompletedThreadArchiveAfterDays = Schema.Int.check(
  Schema.isBetween({
    minimum: MIN_COMPLETED_THREAD_ARCHIVE_DAYS,
    maximum: MAX_COMPLETED_THREAD_ARCHIVE_DAYS,
  }),
);
export type CompletedThreadArchiveAfterDays = typeof CompletedThreadArchiveAfterDays.Type;
export const DEFAULT_COMPLETED_THREAD_ARCHIVE_AFTER_DAYS: CompletedThreadArchiveAfterDays = 7;

/**
 * Which events settle a thread on their own, under the master switch
 * `putAwayThreadsWhenDone`. Every field is optional: a store saved before the
 * rules existed has none, and an absent rule takes the default in
 * `effectiveThreadSettleRules`, except that historical report preferences are inert.
 */
export const ThreadSettleRules = Schema.Struct({
  whenMarkedDone: Schema.optional(Schema.Boolean),
  whenFinishedReport: Schema.optional(Schema.Boolean),
  whenPullRequestMerges: Schema.optional(Schema.Boolean),
  whenPullRequestClosesUnmerged: Schema.optional(Schema.Boolean),
  /** A hold on automatic settles while a delivering pull request is open. */
  keepWithOpenPullRequest: Schema.optional(Schema.Boolean),
  /**
   * Settle a quiet text, folder or checkout thread after this many days without a
   * turn or message. Absent means off, so a store saved before the rule never
   * settles a thread for being quiet.
   */
  afterInactiveDays: Schema.optional(Schema.Literals([1, 3, 7, 14, 30])),
});
export type ThreadSettleRules = typeof ThreadSettleRules.Type;

/**
 * How long a turn may go without a provider event before the host cuts it
 * off. The floor keeps a slow first token or a long silent tool-call write
 * from ending a healthy turn; the ceiling is one working day.
 */
export const MIN_STALLED_TURN_LIMIT_MINUTES = 5;
export const MAX_STALLED_TURN_LIMIT_MINUTES = 480;
export const StalledTurnLimitMinutes = Schema.Int.check(
  Schema.isBetween({
    minimum: MIN_STALLED_TURN_LIMIT_MINUTES,
    maximum: MAX_STALLED_TURN_LIMIT_MINUTES,
  }),
);
export type StalledTurnLimitMinutes = typeof StalledTurnLimitMinutes.Type;
export const DEFAULT_STALLED_TURN_LIMIT_MINUTES: StalledTurnLimitMinutes = 30;

/**
 * The longest one provider tool call may pause the stalled-turn clock. A
 * runtime that reports a start and never the finish would otherwise hold its
 * turn open until the person stops it. The floor matches the stalled-turn
 * limit's; the ceiling is one day, past which Off is the honest choice.
 */
export const MIN_PROVIDER_TOOL_CALL_PAUSE_LIMIT_MINUTES = 5;
export const MAX_PROVIDER_TOOL_CALL_PAUSE_LIMIT_MINUTES = 1440;
export const ProviderToolCallPauseLimitMinutes = Schema.Int.check(
  Schema.isBetween({
    minimum: MIN_PROVIDER_TOOL_CALL_PAUSE_LIMIT_MINUTES,
    maximum: MAX_PROVIDER_TOOL_CALL_PAUSE_LIMIT_MINUTES,
  }),
);
export type ProviderToolCallPauseLimitMinutes = typeof ProviderToolCallPauseLimitMinutes.Type;
export const DEFAULT_PROVIDER_TOOL_CALL_PAUSE_LIMIT_MINUTES: ProviderToolCallPauseLimitMinutes = 120;

/**
 * How long a provider session may run only background work (a dev server, a
 * watch) after its turn, with no turn in the thread, before the host stops it
 * and its tasks. The floor matches the stalled-turn limit's; the ceiling is
 * one day.
 */
export const MIN_BACKGROUND_SESSION_IDLE_LIMIT_MINUTES = 5;
export const MAX_BACKGROUND_SESSION_IDLE_LIMIT_MINUTES = 1440;
export const BackgroundSessionIdleLimitMinutes = Schema.Int.check(
  Schema.isBetween({
    minimum: MIN_BACKGROUND_SESSION_IDLE_LIMIT_MINUTES,
    maximum: MAX_BACKGROUND_SESSION_IDLE_LIMIT_MINUTES,
  }),
);
export type BackgroundSessionIdleLimitMinutes = typeof BackgroundSessionIdleLimitMinutes.Type;
export const DEFAULT_BACKGROUND_SESSION_IDLE_LIMIT_MINUTES: BackgroundSessionIdleLimitMinutes = 120;
