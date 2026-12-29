import { Schema } from "effect";
import { UtcTimestamp } from "./events";
import { ProviderInstanceId } from "./providers";

/**
 * What the host did after a handoff that carried "and continue there": it
 * sent the stopped message once on the new account (`continued`), or it did
 * not and says why (`not-continued`). Recorded once per stop, never retried.
 */
export const ThreadUsageLimitContinuation = Schema.Struct({
  kind: Schema.Literals(["continued", "not-continued"]),
  at: UtcTimestamp,
  /** Why the thread did not continue; present on `not-continued` only. */
  detail: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(512))),
});
export type ThreadUsageLimitContinuation = typeof ThreadUsageLimitContinuation.Type;

/**
 * What the host did the last time a turn on this thread stopped on its
 * account's usage limit while the opt-in was on. `handed-off` names both
 * accounts so the thread can say where the conversation went and why;
 * `stopped` names the account it would have gone to and the reason it did
 * not, so the person sees the stop instead of a silent nothing.
 *
 * `stopId` is the limited turn (folderless attempt, folder turn, Code operation): the
 * host acts at most once per stop, so a replayed or re-read stop never moves
 * the thread a second time.
 */
export const ThreadUsageLimitHandoffOutcome = Schema.Struct({
  kind: Schema.Literals(["handed-off", "stopped"]),
  stopId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)),
  fromProviderInstanceId: ProviderInstanceId,
  toProviderInstanceId: ProviderInstanceId,
  at: UtcTimestamp,
  /** Why the handoff did not happen; present on `stopped` only. */
  detail: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(512))),
  /** Present only after a `handed-off` outcome whose opt-in asked to continue there. */
  continuation: Schema.optional(ThreadUsageLimitContinuation),
});
export type ThreadUsageLimitHandoffOutcome = typeof ThreadUsageLimitHandoffOutcome.Type;

/**
 * The person's per-thread opt-in: when this thread's account hits its usage
 * limit, hand the conversation off to the one account they named, by the
 * same disclosed handoff a person's own move makes. Absent means the thread
 * waits on its account's limit, as every thread does by default.
 */
export const ThreadUsageLimitHandoff = Schema.Struct({
  providerInstanceId: ProviderInstanceId,
  /**
   * "And continue there": after a handoff the host sends the stopped message
   * once on the named account. Only the person sets it; absent means a
   * handoff starts no turn.
   */
  continuesTurn: Schema.optional(Schema.Literal(true)),
  last: Schema.optional(ThreadUsageLimitHandoffOutcome),
});
export type ThreadUsageLimitHandoff = typeof ThreadUsageLimitHandoff.Type;
