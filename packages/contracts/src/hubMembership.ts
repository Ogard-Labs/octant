import { Schema } from "effect";
import { NonNegativeInt, PositiveInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { AuditActingPrincipal } from "./auditEvents";
import { HubGrantItem, HubMemberId } from "./hubAndSpokes";
import { HubPushReason } from "./hubPush";
import { RemotePushPlatform } from "./remotePushNotifications";
import { HubOfferId, HubOfferKind, HubProvisionMode, HubProvisionReason } from "./hubProvision";
import { HubSignInKind, HubSignInOutcome, HubSignInReason } from "./hubSignIn";
import { ProviderExecutionPolicy } from "./providers";
import { FolderThreadAccess } from "./folderThreads";

const bounded = (maxLength: number) =>
  Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(maxLength));

/**
 * The audit words of the time computers formed groups, and of what outlived it
 * (public entrance, webhooks, visitor links, relay, setup offers, sign-in
 * requests, sending). A journal still holds the group ones, so none is removed;
 * nothing writes them any more except the end of a group.
 */
export const HUB_MEMBERSHIP_CHANGED = "hub-and-spokes.membership-changed@1" as const;

export const HubMembershipChange = Schema.Literals([
  "hub-role-enabled",
  "hub-role-disabled",
  "member-added",
  "member-removed",
  "member-left",
  "joined-hub",
  "left-hub",
  "hub-grant-changed",
  "roster-accepted",
  "guest-admitted",
  "guest-dropped",
  "owner-added",
  "owner-removed",
  "owner-unlock-required-on",
  "owner-unlock-required-off",
  "owner-window-accepted",
  "new-member-alerted",
  "new-member-confirmed",
  "new-member-removed",
  "alert-dismissed",
  "confirm-new-members-changed",
  "join-code-minted",
  "standby-order-changed",
  "stand-in-started",
  "stand-in-ended",
  "stand-in-merged",
  "stand-in-refused",
  "hub-promoted",
  "new-hub-accepted",
  "wake-switch-changed",
  "hub-act-changed",
  "hub-read-threads-changed",
  "peer-read-threads-changed",
  "wake-times-reported",
  "wake-times-merged",
  "wake-times-dropped",
  "wake-nudge-sent",
  "wake-nudge-refused",
  "wake-unreachable",
  "push-switch-changed",
  "push-forwarded",
  "push-refused",
  "direct-push-switch-changed",
  "public-entrance-switch-changed",
  "public-funnel-changed",
  "public-standby-serve-changed",
  "public-fronts-changed",
  "public-address-changed",
  "webhook-endpoint-created",
  "webhook-endpoint-removed",
  "webhook-endpoint-secret-set",
  "webhook-endpoints-received",
  "webhook-deliveries-expired",
  "webhook-deliveries-handed-back",
  "webhook-deliveries-dropped",
  "visitor-switch-changed",
  "visitor-link-shared",
  "visitor-link-stopped",
  "visitor-link-bound",
  "visitor-grants-received",
  "relay-switch-changed",
  "relay-device-changed",
  "relay-devices-received",
  "direct-push-environment-changed",
  "direct-push-credential-changed",
  "provision-switch-changed",
  "provision-offered",
  "provision-withdrawn",
  "provision-offer-refused",
  "provision-proposed",
  "provision-applied",
  "provision-dismissed",
  "provision-refused",
  "sign-in-asked",
  "sign-in-ask-refused",
  "sign-in-requested",
  "sign-in-refused",
  "sign-in-accepted",
  "sign-in-declined",
  "sign-in-ended",
  "sign-in-outcome-received",
  "owner-session-opened",
  "owner-posture-changed",
  "owner-thread-wake-changed",
  "owner-merge-unlocked",
  "paired-merge-unlock-on",
  "paired-merge-unlock-off",
  "owner-approval-answer-unlock-on",
  "owner-approval-answer-unlock-off",
  "credential-ticket-issued",
  "credential-copy-sent",
  "credential-copy-received",
  "credential-copy-refused",
]);
export type HubMembershipChange = typeof HubMembershipChange.Type;

/** Historical membership audit changes kept for journal replay only. */
const RetiredHubMembershipChange = Schema.Literals([
  "accept-moved-threads-changed",
  "visitor-comment-received",
  "visitor-comment-sent",
  "visitor-comment-dismissed",
]);

/**
 * Why a wake nudge came to nothing. The journal keeps this word and never a
 * routine's id, name, Project, or schedule.
 */
export const HubWakeReason = Schema.Literals([
  "unknown-routine",
  "too-early",
  "time-mismatch",
  "wake-not-granted",
  "standby-not-granted",
  "hub-reachable",
  "answer-refused",
]);
export type HubWakeReason = typeof HubWakeReason.Type;

/**
 * Why a computer once followed a new hub without a person; only old rows hold it.
 */
export const HubFollowReason = Schema.Literal("standby-granted-hub-silent");
export type HubFollowReason = typeof HubFollowReason.Type;

/**
 * What the journal keeps of a membership change: who petitioned, what changed,
 * and which member and roster sequence it concerned. Keys, pins, and codes
 * stay out.
 */
export const HubMembershipChangedPayload = Schema.Struct({
  change: HubMembershipChange,
  actingPrincipal: AuditActingPrincipal,
  memberId: Schema.optional(HubMemberId),
  /** The members a change names together, such as the standby order in its order. */
  memberIds: Schema.optional(Schema.Array(HubMemberId).check(Schema.isMaxLength(256))),
  sequence: Schema.optional(PositiveInt),
  items: Schema.optional(Schema.Array(HubGrantItem)),
  /** For a wake change: how many routine times a report or a merge carried. */
  wakeCount: Schema.optional(NonNegativeInt),
  /** For a wake change: why a nudge came to nothing. */
  wakeReason: Schema.optional(HubWakeReason),
  /** For a new hub accepted without a person: why. */
  followReason: Schema.optional(HubFollowReason),
  /** For a webhook change: how many endpoints or deliveries it concerned, never a payload or a secret. */
  webhookCount: Schema.optional(NonNegativeInt),
  /** For a webhook secret an agent set: the thread whose turn asked, and whether the person confirmed it on a card. */
  webhookSecretAskedIn: Schema.optional(
    Schema.Struct({ threadId: bounded(128), confirmedOnCard: Schema.Boolean }),
  ),
  /** For a push forward or refusal: the size of the delivery request in bytes, never its content. */
  pushBytes: Schema.optional(NonNegativeInt),
  /** For a push refusal: why. */
  pushReason: Schema.optional(HubPushReason),
  /** For a direct-sending credential change: which phone platform it concerned, never the credential. */
  pushPlatform: Schema.optional(RemotePushPlatform),
  /** For a provisioning change: the offer, its kind, whether a person or the standing choice applied it, and why one came to nothing. */
  offerId: Schema.optional(HubOfferId),
  provisionKind: Schema.optional(HubOfferKind),
  provisionMode: Schema.optional(HubProvisionMode),
  provisionReason: Schema.optional(HubProvisionReason),
  /** For a hub-started sign-in: the request, the kind of account, the outcome word, and why one was refused. Never a token, code, address, or account name. */
  signInRequestId: Schema.optional(bounded(64)),
  signInKind: Schema.optional(HubSignInKind),
  signInOutcome: Schema.optional(HubSignInOutcome),
  signInReason: Schema.optional(HubSignInReason),
  /**
   * For an owner posture change: the posture the owner device set. For a
   * sign-in copy: the name of the sign-in, never its value, and why one was
   * refused.
   */
  posture: Schema.optional(Schema.Union([ProviderExecutionPolicy, FolderThreadAccess])),
  credentialName: Schema.optional(bounded(128)),
  credentialReason: Schema.optional(bounded(64)),
});
export type HubMembershipChangedPayload = typeof HubMembershipChangedPayload.Type;
export const decodeHubMembershipChangedPayload = Schema.decodeUnknownSync(
  HubMembershipChangedPayload,
  STRICT_DECODE_OPTIONS,
);

/**
 * Replay-only membership audit schema accepting historical change kinds retired
 * in the one-person linked-machine simplification while live writes use
 * {@link HubMembershipChangedPayload}.
 */
export const PersistedHubMembershipChangedPayload = Schema.Struct({
  ...HubMembershipChangedPayload.fields,
  change: Schema.Union([HubMembershipChange, RetiredHubMembershipChange]),
});
