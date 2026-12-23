import { Schema } from "effect";

/**
 * The share of a model's context window at which a rule the person set
 * compacts a thread. Below half, a compaction would cost more than it frees;
 * above 95 the next reply may not fit before the runtime runs out of room.
 */
export const MIN_AUTO_COMPACT_WINDOW_PERCENT = 50;
export const MAX_AUTO_COMPACT_WINDOW_PERCENT = 95;
export const AutoCompactWindowPercent = Schema.Int.check(
  Schema.isBetween({
    minimum: MIN_AUTO_COMPACT_WINDOW_PERCENT,
    maximum: MAX_AUTO_COMPACT_WINDOW_PERCENT,
  }),
);
export type AutoCompactWindowPercent = typeof AutoCompactWindowPercent.Type;

export const MIN_AUTO_COMPACT_IDLE_MINUTES = 5;
export const MAX_AUTO_COMPACT_IDLE_MINUTES = 1_440;
export const AutoCompactIdleMinutes = Schema.Int.check(
  Schema.isBetween({
    minimum: MIN_AUTO_COMPACT_IDLE_MINUTES,
    maximum: MAX_AUTO_COMPACT_IDLE_MINUTES,
  }),
);
export type AutoCompactIdleMinutes = typeof AutoCompactIdleMinutes.Type;

export const MIN_AUTO_COMPACT_LIMIT_PERCENT = 50;
export const MAX_AUTO_COMPACT_LIMIT_PERCENT = 99;
export const AutoCompactLimitPercent = Schema.Int.check(
  Schema.isBetween({
    minimum: MIN_AUTO_COMPACT_LIMIT_PERCENT,
    maximum: MAX_AUTO_COMPACT_LIMIT_PERCENT,
  }),
);
export type AutoCompactLimitPercent = typeof AutoCompactLimitPercent.Type;

/**
 * What happens to a Claude Code thread once its prompt cache has probably
 * expired. `when-you-return` offers to compact it before the person's next
 * message; `before-cache-expiry` compacts it just before the estimated
 * deadline, whether or not the person comes back; `never` does neither.
 */
export const ClaudeQuietCompaction = Schema.Literals([
  "when-you-return",
  "before-cache-expiry",
  "never",
]);
export type ClaudeQuietCompaction = typeof ClaudeQuietCompaction.Type;
