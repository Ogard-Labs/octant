/**
 * Octant Shield: Octant's own automatic approval reviewer. At the Reviewed
 * guardrail level (Auto) a reviewer answers the approval prompts that would
 * otherwise go to the person: the provider's own, or Octant Shield. Its Judge
 * answers each prompt allow, ask, or deny; ask hands it to the person.
 *
 * Nothing here grants anything. A decision covers one call only: it is never a
 * standing rule, never a thread or Project grant, and never widens the OS
 * sandbox past the thread's level.
 */

import { Schema } from "effect";
import { NonEmptyTrimmedString, NonNegativeInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { AggregateId, UtcTimestamp } from "./events";
import { ProviderInstanceId, ProviderModelId } from "./providers";

/** Who answers a Reviewed thread's prompts. */
export const AutoReviewer = Schema.Literals(["provider", "octant-shield"]);
export type AutoReviewer = typeof AutoReviewer.Type;

export const ShieldVerdict = Schema.Literals(["allow", "ask", "deny"]);
export type ShieldVerdict = typeof ShieldVerdict.Type;

/**
 * The stage of the Judge that decided. Hard lines and deny rules run first,
 * then the taint limits, then the fast allow rules, then the model. `brake` is
 * Shield pausing after repeated denials, and `fail-closed` is a model that
 * answered nothing usable, so the person decides.
 */
export const ShieldStage = Schema.Literals([
  "hard-line",
  "deny-rule",
  "taint-limit",
  "fast-allow",
  "model",
  "brake",
  "fail-closed",
]);
export type ShieldStage = typeof ShieldStage.Type;

/** The model that judges: a configured provider instance and one of its models. */
export const ShieldModelChoice = Schema.Struct({
  providerInstanceId: ProviderInstanceId,
  modelId: ProviderModelId,
});
export type ShieldModelChoice = typeof ShieldModelChoice.Type;

export const MAX_SHIELD_REASON_LENGTH = 280;
export const MAX_SHIELD_RULE_LENGTH = 64;

/**
 * One journaled Shield decision. `reviewer` is always Octant Shield: a
 * decision Shield made is never presented as the provider's.
 */
export const ShieldDecision = Schema.Struct({
  reviewer: Schema.Literal("octant-shield"),
  verdict: ShieldVerdict,
  stage: ShieldStage,
  /** The rule that decided, for every stage but the model's. */
  rule: Schema.optional(
    Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(MAX_SHIELD_RULE_LENGTH)),
  ),
  /** One sentence: the rule's words or the model's. */
  reason: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(MAX_SHIELD_REASON_LENGTH)),
  /** The model asked, when the model stage ran or failed. */
  model: Schema.optional(ShieldModelChoice),
  latencyMs: NonNegativeInt,
  decidedAt: UtcTimestamp,
});
export type ShieldDecision = typeof ShieldDecision.Type;

/**
 * One verdict the provider's own reviewer reported for one call. `reviewer` is
 * always the provider: a verdict the provider reported is never presented as
 * Octant Shield's or the person's. Only what the runtime sent is kept.
 */
export const ProviderReviewDecision = Schema.Struct({
  reviewer: Schema.Literal("provider"),
  verdict: Schema.Literals(["allow", "deny"]),
  /** The call it covered, matching a tool row in the same turn, when the runtime named one. */
  toolCallId: Schema.optional(NonEmptyTrimmedString),
  riskLevel: Schema.optional(Schema.Literals(["low", "medium", "high", "critical"])),
  reason: Schema.optional(
    Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(MAX_SHIELD_REASON_LENGTH)),
  ),
  decidedAt: UtcTimestamp,
});
export type ProviderReviewDecision = typeof ProviderReviewDecision.Type;

/** A reviewer's decision on one call: Octant Shield's or the provider's. */
export const ReviewDecision = Schema.Union([ShieldDecision, ProviderReviewDecision]);
export type ReviewDecision = typeof ReviewDecision.Type;

export const decodeShieldDecision = Schema.decodeUnknownSync(ShieldDecision, STRICT_DECODE_OPTIONS);

/**
 * What Shield tags at Full access, where it judges nothing: a command that
 * sends something off the computer after the thread reached for a secret, or
 * while naming one. A tag is journaled under the thread and never asks or
 * blocks.
 */
export const SHIELD_TAGS_AGGREGATE = "shield-tags";
export const SHIELD_TAG_EVENT_NAMES = { recorded: "shield-tags.recorded@1" } as const;
export const ShieldTag = Schema.Literal("reads-secrets-then-egress");
export type ShieldTag = typeof ShieldTag.Type;
/** A tagged command is cut to this length after credential-shaped text is redacted. */
export const MAX_SHIELD_TAGGED_COMMAND_LENGTH = 2_048;

export const ShieldTagRecordedPayload = Schema.Struct({
  threadId: AggregateId,
  tag: ShieldTag,
  command: Schema.String.check(Schema.isMaxLength(MAX_SHIELD_TAGGED_COMMAND_LENGTH)),
  recordedAt: UtcTimestamp,
});
export type ShieldTagRecordedPayload = typeof ShieldTagRecordedPayload.Type;

/**
 * A push or pull-request change Octant saw a shell command make, journaled
 * under the thread with who ran it and the command. Octant Harness commands
 * are seen before they run, so one that crosses a line (a plain force-push
 * the person did not ask for, a push to another thread's branch, or a merge
 * where the person turned the Project's Agents may merge switch off) is
 * refused and recorded as refused. A provider runtime reports its
 * command only as it starts, so Octant records what it saw and flags a
 * line it could not stop. `unreadable` means the target hid behind an
 * expansion.
 */
export const SHIELD_FORGE_CHANGES_AGGREGATE = "shield-forge-changes";
export const SHIELD_FORGE_CHANGE_EVENT_NAMES = {
  observed: "shield-forge-changes.observed@1",
} as const;
export const ShieldForgeChangeKind = Schema.Literals([
  "push",
  "force-push",
  "merge",
  "pull-request",
]);
export type ShieldForgeChangeKind = typeof ShieldForgeChangeKind.Type;
export const ShieldForgeHardLine = Schema.Literals([
  "merge-not-asked",
  "force-push-not-asked",
  "other-thread-branch",
]);
export type ShieldForgeHardLine = typeof ShieldForgeHardLine.Type;
/** `refused` before it ran, `ran` once it ended, `seen-after-start` when Octant could only watch. */
export const ShieldForgeChangeOutcome = Schema.Literals(["refused", "ran", "seen-after-start"]);
export type ShieldForgeChangeOutcome = typeof ShieldForgeChangeOutcome.Type;
export const MAX_SHIELD_FORGE_CHANGE_BRANCHES = 8;

export const ShieldForgeChangeObservedPayload = Schema.Struct({
  threadId: AggregateId,
  via: Schema.Literals(["octant-harness", "provider-runtime"]),
  changes: Schema.Array(ShieldForgeChangeKind).check(Schema.isMinLength(1), Schema.isMaxLength(4)),
  branches: Schema.optional(
    Schema.Array(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(255))).check(
      Schema.isMaxLength(MAX_SHIELD_FORGE_CHANGE_BRANCHES),
    ),
  ),
  unreadable: Schema.Boolean,
  outcome: ShieldForgeChangeOutcome,
  hardLine: Schema.optional(ShieldForgeHardLine),
  command: Schema.String.check(Schema.isMaxLength(MAX_SHIELD_TAGGED_COMMAND_LENGTH)),
  exitCode: Schema.optional(Schema.Int),
  recordedAt: UtcTimestamp,
});
export type ShieldForgeChangeObservedPayload = typeof ShieldForgeChangeObservedPayload.Type;

export {
  SHIELD_WATCHER_LABELS,
  ShieldWatcherLabel,
  ToolOutsideContentMark,
} from "./shieldWatcherMark";
