/**
 * Follow-up suggestions: the next tasks a reply offers to start, on any
 * provider in any mode.
 *
 * The model ends a reply with one fenced block in the language below; the
 * host reads it, journals the set on the thread, and every surface offers the
 * suggestions as chips. A suggestion creates nothing by itself: a person
 * previews exactly what it would create and confirms, and the thread lands
 * through the mode's ordinary creation command. The suggestion shapes are the
 * ones the native harness introduced, so a harness session and a plain thread
 * describe the same suggestion the same way.
 */

import { Schema } from "effect";
import { GuidString, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { ThreadRoute } from "./threadRoute";
import {
  MAX_NATIVE_HARNESS_FOLLOW_UPS,
  NativeHarnessFollowUpCreation,
  NativeHarnessFollowUpDelivery,
  NativeHarnessFollowUpId,
  NativeHarnessFollowUpSet,
  NativeHarnessTurnId,
} from "./nativeHarness";
import { ProjectId } from "./projects";
import { ProviderInstanceId, ProviderModelId } from "./providers";

/** The fence language a reply's suggestions arrive in; a reply without it suggests nothing. */
export const FOLLOW_UP_BLOCK_LANGUAGE = "octant-follow-ups";

/** How long a reply's predicted next message may be: one line a person would type. */
export const MAX_FOLLOW_UP_NEXT_MESSAGE_LENGTH = 280;

/**
 * The message the person is most likely to send next, in their own words, as
 * the reply's model predicted it. The empty composer shows it and Tab takes
 * it; it is never sent on the person's behalf and creates nothing.
 */
export const FollowUpNextMessage = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(MAX_FOLLOW_UP_NEXT_MESSAGE_LENGTH),
);
export type FollowUpNextMessage = typeof FollowUpNextMessage.Type;

/** The model that suggested a set; a new thread from it starts on the same model. */
export const FollowUpSuggestedBy = Schema.Struct({
  providerInstanceId: ProviderInstanceId,
  modelId: ProviderModelId,
});
export type FollowUpSuggestedBy = typeof FollowUpSuggestedBy.Type;

/**
 * The latest reply's suggestions on one thread. A later reply without a block
 * replaces them with an empty set, so an old offer never outlives the turn
 * that made it. The predicted next message is spent as soon as the person
 * sends anything, so it is absent while the next turn runs.
 */
export const ThreadFollowUpSuggestions = Schema.Struct({
  threadId: GuidString,
  mode: ThreadRoute,
  projectId: Schema.optional(ProjectId),
  suggestedBy: FollowUpSuggestedBy,
  followUps: NativeHarnessFollowUpSet,
  nextMessage: Schema.optional(FollowUpNextMessage),
  nextMessageAlternatives: Schema.optional(
    Schema.Array(FollowUpNextMessage).check(Schema.isMaxLength(2)),
  ),
  activatedFollowUpIds: Schema.Array(NativeHarnessFollowUpId).check(
    Schema.isMaxLength(MAX_NATIVE_HARNESS_FOLLOW_UPS),
  ),
  /** Individual suggestions the person skipped in this set. */
  dismissedFollowUpIds: Schema.optional(
    Schema.Array(NativeHarnessFollowUpId).check(Schema.isMaxLength(MAX_NATIVE_HARNESS_FOLLOW_UPS)),
  ),
  /** The person dismissed this whole set; a later reply's set shows again. */
  dismissed: Schema.optional(Schema.Boolean),
});
export type ThreadFollowUpSuggestions = typeof ThreadFollowUpSuggestions.Type;

export const ThreadFollowUpsSuggested = Schema.Struct({
  threadId: GuidString,
  mode: ThreadRoute,
  projectId: Schema.optional(ProjectId),
  suggestedBy: FollowUpSuggestedBy,
  followUps: NativeHarnessFollowUpSet,
  nextMessage: Schema.optional(FollowUpNextMessage),
  nextMessageAlternatives: Schema.optional(
    Schema.Array(FollowUpNextMessage).check(Schema.isMaxLength(2)),
  ),
});
export type ThreadFollowUpsSuggested = typeof ThreadFollowUpsSuggested.Type;

/** The person sent a message after the reply, so its predicted next message is spent. */
export const ThreadFollowUpNextMessageSpent = Schema.Struct({
  turnId: NativeHarnessTurnId,
});
export type ThreadFollowUpNextMessageSpent = typeof ThreadFollowUpNextMessageSpent.Type;

export const ThreadFollowUpActivated = Schema.Struct({
  suggestionId: NativeHarnessFollowUpId,
  created: NativeHarnessFollowUpCreation,
  sent: Schema.optional(Schema.Boolean),
  delivery: Schema.optional(NativeHarnessFollowUpDelivery),
});
export type ThreadFollowUpActivated = typeof ThreadFollowUpActivated.Type;

/**
 * Records the settled delivery outcome of an already-journaled activation
 * once its turn dispatch finishes (or definitely did not send).
 */
export const ThreadFollowUpActivationUpdated = Schema.Struct({
  suggestionId: NativeHarnessFollowUpId,
  sent: Schema.optional(Schema.Boolean),
  delivery: Schema.optional(NativeHarnessFollowUpDelivery),
});
export type ThreadFollowUpActivationUpdated = typeof ThreadFollowUpActivationUpdated.Type;

/**
 * Releases a durable unconfirmed same-thread claim after the host definitely
 * refused to deliver the prompt, so the suggestion stays open.
 */
export const ThreadFollowUpActivationReleased = Schema.Struct({
  suggestionId: NativeHarnessFollowUpId,
});
export type ThreadFollowUpActivationReleased = typeof ThreadFollowUpActivationReleased.Type;

/**
 * The person dismissed the set a reply offered — or skipped one suggestion in
 * it when `suggestionId` is named — anchored by its turn so a late click never
 * dismisses a newer reply's set.
 */
export const DismissThreadFollowUps = Schema.Struct({
  turnId: NativeHarnessTurnId,
  suggestionId: Schema.optional(NativeHarnessFollowUpId),
});
export type DismissThreadFollowUps = typeof DismissThreadFollowUps.Type;

export const ThreadFollowUpsDismissed = DismissThreadFollowUps;
export type ThreadFollowUpsDismissed = typeof ThreadFollowUpsDismissed.Type;

export const FollowUpDismissalResult = Schema.Struct({
  dismissed: Schema.Literal(true),
});
export type FollowUpDismissalResult = typeof FollowUpDismissalResult.Type;

/** How many follow-up links one lineage answer carries, newest first: a sidebar's worth. */
export const MAX_FOLLOW_UP_LINEAGE_LINKS = 500;

/** A thread a started follow-up created, and the thread whose reply suggested it. */
export const FollowUpThreadLink = Schema.Struct({
  threadId: GuidString,
  parentThreadId: GuidString,
});
export type FollowUpThreadLink = typeof FollowUpThreadLink.Type;

/** The follow-up links a window may read: which thread started which. */
export const FollowUpThreadLineage = Schema.Struct({
  links: Schema.Array(FollowUpThreadLink).check(Schema.isMaxLength(MAX_FOLLOW_UP_LINEAGE_LINKS)),
});
export type FollowUpThreadLineage = typeof FollowUpThreadLineage.Type;

export const THREAD_FOLLOW_UP_SUGGESTIONS_AGGREGATE_TYPE = "thread-follow-up-suggestions";
export const THREAD_FOLLOW_UP_SUGGESTION_EVENT_NAMES = {
  suggested: "thread-follow-ups-suggested@1",
  activated: "thread-follow-up-activated@1",
  activationUpdated: "thread-follow-up-activation-updated@1",
  activationReleased: "thread-follow-up-activation-released@1",
  nextMessageSpent: "thread-follow-up-next-message-spent@1",
  dismissed: "thread-follow-ups-dismissed@1",
} as const;

export const decodeThreadFollowUpSuggestions = Schema.decodeUnknownSync(
  ThreadFollowUpSuggestions,
  STRICT_DECODE_OPTIONS,
);
export const decodeDismissThreadFollowUps = Schema.decodeUnknownSync(
  DismissThreadFollowUps,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadFollowUpsSuggested = Schema.decodeUnknownSync(
  ThreadFollowUpsSuggested,
  STRICT_DECODE_OPTIONS,
);
