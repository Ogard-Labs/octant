import { ThreadRoute } from "./threadRoute";
import { Schema } from "effect";
import { GuidString, NonNegativeInt, PositiveInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { DeviceId, StableHostId } from "./remoteAccess";
import { UtcTimestamp } from "./events";
import { ConnectAddress } from "./octantConnect";
import { ThreadTurnProgressFields } from "./threadLiveTurn";

const encoder = new TextEncoder();
const boundedText = (maximumBytes: number) =>
  Schema.String.check(
    Schema.makeFilter((value) => encoder.encode(value).byteLength <= maximumBytes),
  );
const boundedNonEmptyText = (maximumBytes: number) =>
  Schema.Trimmed.check(
    Schema.isNonEmpty(),
    Schema.makeFilter((value) => encoder.encode(value).byteLength <= maximumBytes),
  );
const nonNegativeInt = NonNegativeInt;
const unpaddedBase64Url = (minimum: number, maximum: number) =>
  Schema.String.check(
    Schema.isPattern(/^[A-Za-z0-9_-]+$/),
    Schema.isMinLength(minimum),
    Schema.isMaxLength(maximum),
  );

/** Opaque platform push token (APNs hex or FCM registration token); never logged by Octant hosts. */
export const RemotePushToken = boundedNonEmptyText(4_096);
export type RemotePushToken = typeof RemotePushToken.Type;

/**
 * A phone's X25519 public key for one computer's notifications, raw and
 * unpadded base64url. The computer seals an alert's words to it when a
 * notification service, which could read them, sends for it.
 */
export const RemotePushTextKey = unpaddedBase64Url(43, 43);
export type RemotePushTextKey = typeof RemotePushTextKey.Type;

export const RemotePushPlatform = Schema.Literals(["ios", "android"]);
export type RemotePushPlatform = typeof RemotePushPlatform.Type;

/**
 * What one phone wants to hear about, per kind, and whether its lock screen may
 * show thread names (thread titles, project names, and automation names). A
 * device sets only its own; names stay off unless the person turns them on.
 */
export const RemotePushPreferencesV1 = Schema.Struct({
  approvalNeeded: Schema.Boolean,
  waiting: Schema.Boolean,
  failure: Schema.Boolean,
  completion: Schema.Boolean,
  threadTitles: Schema.Boolean,
  /**
   * Whether the phone hears that a new device joined the hub or paired with a
   * host. On unless the phone turned it off: a phone from before the setting
   * sends none and is told (maintainer decision, 2026-11-19).
   */
  newDevices: Schema.optional(Schema.Boolean),
});
export type RemotePushPreferencesV1 = typeof RemotePushPreferencesV1.Type;

/**
 * Direct-push token registration (v2). The phone sends its platform token
 * directly over its authenticated session. An older phone sending v1 (without
 * `version: 2`, or with `notificationPublicKey`) is refused 400 by the strict
 * schema.
 */
export const RemotePushTokenRegistrationV2 = Schema.Struct({
  version: Schema.Literal(2),
  platform: RemotePushPlatform,
  token: RemotePushToken,
  preferences: RemotePushPreferencesV1,
  /** Sent only to a computer whose status says it takes one: an older one refuses the field. */
  textKey: Schema.optional(RemotePushTextKey),
});
export type RemotePushTokenRegistrationV2 = typeof RemotePushTokenRegistrationV2.Type;

export const RemotePushTokenClearV1 = Schema.Struct({});
export type RemotePushTokenClearV1 = typeof RemotePushTokenClearV1.Type;

export const RemotePushTokenReceiptV1 = Schema.Struct({
  result: Schema.Literals(["registered", "already-registered", "cleared", "already-cleared"]),
  occurredAt: UtcTimestamp,
});
export type RemotePushTokenReceiptV1 = typeof RemotePushTokenReceiptV1.Type;

const LocalTime = Schema.String.check(Schema.isPattern(/^(?:[01]\d|2[0-3]):[0-5]\d$/));

/** Only the host resolves a view ID to its current mode and Projects. */
export const RemotePushViewProfile = Schema.Struct({
  completions: Schema.Literals(["immediate", "grouped", "off"]),
  quietHours: Schema.optional(
    Schema.Struct({
      start: LocalTime,
      end: LocalTime,
      immediateDecisions: Schema.Boolean,
    }).check(Schema.makeFilter(({ start, end }) => start !== end)),
  ),
});
export type RemotePushViewProfile = typeof RemotePushViewProfile.Type;

export const RemotePushViewProfiles = Schema.Array(
  Schema.Struct({ filterId: GuidString, profile: RemotePushViewProfile }),
).check(
  Schema.makeFilter(
    (entries) => new Set(entries.map((entry) => entry.filterId)).size === entries.length,
  ),
);
export type RemotePushViewProfiles = typeof RemotePushViewProfiles.Type;

export const RemotePushViewProfilesUpdate = Schema.Struct({
  expectedUpdatedAt: UtcTimestamp,
  viewProfiles: RemotePushViewProfiles,
});
export const decodeRemotePushViewProfilesUpdate = Schema.decodeUnknownSync(
  RemotePushViewProfilesUpdate,
  STRICT_DECODE_OPTIONS,
);

export const TaskFollowCondition = Schema.Union([
  Schema.Struct({ kind: Schema.Literals(["completion", "failure", "input", "merge-ready"]) }),
  Schema.Struct({ kind: Schema.Literal("elapsed"), minutes: PositiveInt }),
]);
export type TaskFollowCondition = typeof TaskFollowCondition.Type;

export const RemotePushTaskFollows = Schema.Array(
  Schema.Struct({ threadId: GuidString, condition: TaskFollowCondition }),
).check(
  Schema.makeFilter(
    (entries) => new Set(entries.map(({ threadId }) => threadId)).size === entries.length,
  ),
);
export type RemotePushTaskFollows = typeof RemotePushTaskFollows.Type;

export const decodeRemotePushTaskFollowUpdate = Schema.decodeUnknownSync(
  Schema.Struct({
    expectedUpdatedAt: UtcTimestamp,
    taskFollow: Schema.Struct({
      threadId: GuidString,
      condition: Schema.NullOr(TaskFollowCondition),
    }),
  }),
  STRICT_DECODE_OPTIONS,
);

// A phone can still stop following while the computer's sender is off.
const taskFollows = Schema.optional(
  Schema.NullOr(
    Schema.Struct({
      updatedAt: UtcTimestamp,
      entries: RemotePushTaskFollows,
    }),
  ),
);

/** Why a host cannot deliver push notifications right now. */
export const RemotePushUnavailableReason = Schema.Literals([
  "off",
  "no-credentials",
  /** It sends through a notification service, which did not answer. */
  "service-unreachable",
]);
export type RemotePushUnavailableReason = typeof RemotePushUnavailableReason.Type;

/**
 * Honest push-delivery availability answered by `GET /api/remote/auth/push-token`.
 * A host that is switched off, or has no way to send, reports unavailable and
 * never picks another way by itself.
 */
export const RemotePushStatusV1 = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("available"),
    taskFollows,
    // Absent on older hosts or restricted sessions. Null until this phone registers.
    viewProfiles: Schema.optional(
      Schema.NullOr(
        Schema.Struct({
          updatedAt: UtcTimestamp,
          profiles: RemotePushViewProfiles,
        }),
      ),
    ),
    /**
     * When the host sends directly, which platforms hold a stored credential.
     * Absent when a spoke delegates delivery to its hub (whose credentials live
     * on the hub).
     */
    platforms: Schema.optional(
      Schema.Struct({
        ios: Schema.Boolean,
        android: Schema.Boolean,
      }),
    ),
    /**
     * False where this host sends the phone alerts and follows no live status
     * for it, so the phone neither registers for it nor shows it as on. Absent
     * from an older host and wherever live status is followed.
     */
    liveStatus: Schema.optional(Schema.Boolean),
    /** Whether a registration may carry a `textKey`. Absent from an older host. */
    takesTextKey: Schema.optional(Schema.Boolean),
    /**
     * The address of the notification service this host sends through, so the
     * phone can say who carries its notifications. Absent when the host or its
     * hub sends with its own keys.
     */
    service: Schema.optional(ConnectAddress),
  }),
  Schema.Struct({
    status: Schema.Literal("unavailable"),
    taskFollows,
    reason: RemotePushUnavailableReason,
  }),
]);
export type RemotePushStatusV1 = typeof RemotePushStatusV1.Type;

/**
 * The journal records that a device's push registration was added, changed,
 * or cleared, and never the token: the token lives only in the host's
 * owner-only registration file.
 */
export const REMOTE_PUSH_REGISTRATION_EVENT_NAMES = {
  recorded: "remote.push-registration-recorded@1",
  cleared: "remote.push-registration-cleared@1",
} as const;

export const RemotePushRegistrationRecordedV1 = Schema.Struct({
  hostId: StableHostId,
  deviceId: DeviceId,
  platform: RemotePushPlatform,
  change: Schema.Literals(["added", "changed"]),
  recordedAt: UtcTimestamp,
});
export type RemotePushRegistrationRecordedV1 = typeof RemotePushRegistrationRecordedV1.Type;

/**
 * Why a registration went: the phone cleared it, the owner stopped it from the
 * desktop, its session signed out, the
 * device lost its standing (revoked by the host or by itself, abandoned
 * mid-pairing, expired, or found without an active device record at startup),
 * or the delivery path refused the destination as gone (including legacy v1
 * registrations cleared on upgrade).
 */
export const RemotePushRegistrationClearReason = Schema.Literals([
  "device-cleared",
  "owner-stopped",
  "signed-out",
  "self-revoked",
  "device-revoked",
  "pairing-abandoned",
  "credential-expired",
  "device-without-standing",
  "destination-gone",
]);
export type RemotePushRegistrationClearReason = typeof RemotePushRegistrationClearReason.Type;

export const RemotePushRegistrationClearedV1 = Schema.Struct({
  hostId: StableHostId,
  deviceId: DeviceId,
  reason: RemotePushRegistrationClearReason,
  clearedAt: UtcTimestamp,
});
export type RemotePushRegistrationClearedV1 = typeof RemotePushRegistrationClearedV1.Type;

export const RemotePushNotificationKind = Schema.Literals([
  "completion",
  "waiting",
  "failure",
  "approval-needed",
]);
export type RemotePushNotificationKind = typeof RemotePushNotificationKind.Type;

export const RemotePushNotificationMode = ThreadRoute;
export type RemotePushNotificationMode = typeof RemotePushNotificationMode.Type;

export const RemotePushMoveWaitingKind = Schema.Literal("move-waiting");
export type RemotePushMoveWaitingKind = typeof RemotePushMoveWaitingKind.Type;

export const RemotePushDeviceJoinedKind = Schema.Literal("device-joined");
export type RemotePushDeviceJoinedKind = typeof RemotePushDeviceJoinedKind.Type;

export const RemotePushAlertKind = Schema.Literals([
  "completion",
  "waiting",
  "failure",
  "approval-needed",
  "move-waiting",
  "device-joined",
  // Only an alert carries it. The Inbox receipts' `RemotePushNotificationKind`
  // stays as it was, so an older phone still decodes its deliveries list.
  "test",
  // The one alert that stands for completions the rate budget held back.
  "held-summary",
]);
export type RemotePushAlertKind = typeof RemotePushAlertKind.Type;

export const RemotePushUrgency = Schema.Literals(["high", "normal"]);
export type RemotePushUrgency = typeof RemotePushUrgency.Type;

/**
 * Generic fallback alert sent when the host-side secret check cannot run
 * (for example, when the credential store is locked or unreadable), and shown
 * by the phone when an incoming payload fails validation or belongs to a
 * removed computer.
 */
export const REMOTE_PUSH_PLACEHOLDER_ALERT = {
  title: "Octant",
  body: "A paired computer has an update",
} as const;

/**
 * Direct-push alert payload (v2). Every free-text field is built and checked
 * against credential patterns and held host secrets before leaving the host.
 * Carries only fixed status words, checked short labels, routing IDs, and
 * transport metadata: never transcript text, prompts, tool inputs, paths,
 * diffs, error messages, alertIds, or automation/run IDs.
 */
export const PushAlertV2 = Schema.Struct({
  version: Schema.Literal(2),
  kind: RemotePushAlertKind,
  hostId: StableHostId,
  threadId: Schema.optional(boundedNonEmptyText(64)),
  mode: Schema.optional(RemotePushNotificationMode),
  title: boundedNonEmptyText(80),
  body: boundedText(120),
  collapseId: unpaddedBase64Url(22, 22),
  urgency: RemotePushUrgency,
  sequence: nonNegativeInt,
  occurredAt: UtcTimestamp,
});
export type PushAlertV2 = typeof PushAlertV2.Type;

/** Fixed status word for one row of live agent status. */
export const LiveStatusRowState = Schema.Literals([
  "needs-input",
  "approval-needed",
  "failed",
  "working",
  "done",
]);
export type LiveStatusRowState = typeof LiveStatusRowState.Type;

export const LiveStatusRowV1 = Schema.Struct({
  threadId: boundedNonEmptyText(64),
  mode: RemotePushNotificationMode,
  status: LiveStatusRowState,
  ...ThreadTurnProgressFields,
  title: Schema.optional(boundedNonEmptyText(80)),
  projectName: Schema.optional(boundedNonEmptyText(60)),
  updatedAt: UtcTimestamp,
});
export type LiveStatusRowV1 = typeof LiveStatusRowV1.Type;

export const LiveStatusCountsV1 = Schema.Struct({
  needsYou: nonNegativeInt,
  failed: nonNegativeInt,
  working: nonNegativeInt,
  done: nonNegativeInt,
});
export type LiveStatusCountsV1 = typeof LiveStatusCountsV1.Type;

export const LiveStatusEventV1 = Schema.Literals(["start", "update", "end"]);
export type LiveStatusEventV1 = typeof LiveStatusEventV1.Type;

/**
 * Live Activity / Android Live Update payload (v1): at most five rows ordered
 * needs-you, failed, working, done, plus aggregate counts and staleness time.
 * Every free-text field passes the host secret check; thread titles and project
 * names appear only when "Show thread names" is enabled.
 */
export const LiveStatusV1 = Schema.Struct({
  version: Schema.Literal(1),
  hostId: StableHostId,
  computerName: boundedNonEmptyText(80),
  event: LiveStatusEventV1,
  counts: LiveStatusCountsV1,
  rows: Schema.Array(LiveStatusRowV1).check(Schema.isMaxLength(5)),
  sequence: nonNegativeInt,
  occurredAt: UtcTimestamp,
  staleAt: UtcTimestamp,
  urgency: RemotePushUrgency,
});
export type LiveStatusV1 = typeof LiveStatusV1.Type;

/**
 * The one wire union every push transport carries: either an alert notification
 * or a live-status update. Host code obtains a branded instance only from the
 * domain push builder after the host-side secret check has run.
 */
export const PushMessageV2 = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("alert"),
    alert: PushAlertV2,
  }),
  Schema.Struct({
    type: Schema.Literal("live-status"),
    liveStatus: LiveStatusV1,
  }),
]);
export type PushMessageV2 = typeof PushMessageV2.Type;

/**
 * Journal event recorded whenever a person changes this host's push sender
 * switch, how it sends, its Apple environment, or its stored platform
 * credentials. Never records any credential value or service address.
 */
export const HOST_PUSH_SENDER_EVENT_NAMES = {
  changed: "host.push-sender-changed@1",
} as const;

export const HostPushSenderChangeKind = Schema.Literals([
  "switch-changed",
  "route-changed",
  "environment-changed",
  "credential-changed",
  "credential-removed",
]);
export type HostPushSenderChangeKind = typeof HostPushSenderChangeKind.Type;

export const HostPushSenderChangedV1 = Schema.Struct({
  change: HostPushSenderChangeKind,
  platform: Schema.optional(RemotePushPlatform),
  recordedAt: UtcTimestamp,
});
export type HostPushSenderChangedV1 = typeof HostPushSenderChangedV1.Type;

/**
 * One receipt per notification to one device. The journal holds what was
 * tried and how it ended, never the notification text or token.
 */
export const REMOTE_PUSH_DELIVERY_EVENT_NAMES = {
  recorded: "remote.push-delivery-recorded@1",
} as const;

/**
 * Why a platform did not take a notification, as a closed word. It is read
 * from the status and the one reason word Apple or Google answers with, never
 * stored as their text. A receipt's `failureCategory` slug may carry one.
 */
export const RemotePushFailureReason = Schema.Literals([
  "apns-wrong-environment",
  "apns-wrong-topic",
  "apns-key-refused",
  "apns-key-unreadable",
  "fcm-token-refused",
  "fcm-sender-mismatch",
  "fcm-auth-refused",
  "platform-throttled",
  "platform-unreachable",
  "platform-failed",
]);
export type RemotePushFailureReason = typeof RemotePushFailureReason.Type;

export const RemotePushDeliveryOutcome = Schema.Literals([
  "delivered",
  "failed",
  "rate-limited",
  "destination-gone",
]);
export type RemotePushDeliveryOutcome = typeof RemotePushDeliveryOutcome.Type;

/** Outcomes returned by the Inbox recent-notifications read (excludes `destination-gone`). */
export const RemotePushDeliveryRecentOutcome = Schema.Literals([
  "delivered",
  "failed",
  "rate-limited",
]);
export type RemotePushDeliveryRecentOutcome = typeof RemotePushDeliveryRecentOutcome.Type;

const TaskUpdate = Schema.Literals(["checks-failed", "tests-failed", "merge-ready", "elapsed"]);
export type TaskUpdate = typeof TaskUpdate.Type;

/**
 * One recent notification receipt for the asking device, read by the phone's
 * Inbox (`GET /api/remote/auth/push-deliveries`). Never carries display text,
 * tokens, or keys: the phone resolves the thread title from its own session.
 */
export const RemotePushDeliveryItemV1 = Schema.Struct({
  threadId: boundedNonEmptyText(64),
  kind: RemotePushNotificationKind,
  taskUpdate: Schema.optional(TaskUpdate),
  outcome: RemotePushDeliveryRecentOutcome,
  recordedAt: UtcTimestamp,
});
export type RemotePushDeliveryItemV1 = typeof RemotePushDeliveryItemV1.Type;

export const RemotePushDeliveryListV1 = Schema.Struct({
  hostId: StableHostId,
  deliveries: Schema.Array(RemotePushDeliveryItemV1).check(Schema.isMaxLength(100)),
});
export type RemotePushDeliveryListV1 = typeof RemotePushDeliveryListV1.Type;

/**
 * Per-computer Live Activity (iOS) / ongoing notification (Android) token
 * registration (`PUT /api/remote/auth/live-status-token`). Host and device IDs
 * come strictly from the authenticated principal.
 *
 * `activityToken` addresses an activity the phone already started.
 * `pushToStartToken` lets the host start one while the app is closed; a phone
 * sends it only where it can also follow a broadcast channel, because that is
 * the one way a push-started activity is updated and ended without the app.
 */
export const RemoteLiveStatusTokenRegistrationV1 = Schema.Struct({
  version: Schema.Literal(1),
  platform: RemotePushPlatform,
  activityToken: Schema.optional(RemotePushToken),
  pushToStartToken: Schema.optional(RemotePushToken),
  channelId: Schema.optional(boundedNonEmptyText(256)),
  /** Per-computer "Show thread names" flag (off unless explicitly enabled). */
  threadTitles: Schema.optional(Schema.Boolean),
}).check(
  Schema.makeFilter(
    (value) =>
      value.activityToken !== undefined ||
      value.pushToStartToken !== undefined ||
      value.channelId !== undefined,
  ),
);
export type RemoteLiveStatusTokenRegistrationV1 = typeof RemoteLiveStatusTokenRegistrationV1.Type;

export const RemoteLiveStatusTokenClearV1 = Schema.Struct({});
export type RemoteLiveStatusTokenClearV1 = typeof RemoteLiveStatusTokenClearV1.Type;

/**
 * What the host can do for this phone's live status, answered with a
 * registration so the phone knows who starts the activity:
 * - `starts`: the host starts it by push, follows it, and ends it. The phone
 *   starts none of its own for this computer.
 * - `updates`: the host updates an activity the phone starts while Octant is open.
 * - `none`: the host cannot send to this platform now.
 */
export const RemoteLiveStatusDelivery = Schema.Literals(["starts", "updates", "none"]);
export type RemoteLiveStatusDelivery = typeof RemoteLiveStatusDelivery.Type;

export const RemoteLiveStatusTokenReceiptV1 = Schema.Struct({
  result: Schema.Literals(["registered", "already-registered", "cleared", "already-cleared"]),
  occurredAt: UtcTimestamp,
  /** Absent from an older host and from a clear. */
  delivery: Schema.optional(RemoteLiveStatusDelivery),
});
export type RemoteLiveStatusTokenReceiptV1 = typeof RemoteLiveStatusTokenReceiptV1.Type;

export const RemotePushDeliveryRecordedV1 = Schema.Struct({
  hostId: StableHostId,
  deviceId: DeviceId,
  threadId: boundedNonEmptyText(64),
  kind: RemotePushNotificationKind,
  taskUpdate: Schema.optional(TaskUpdate),
  outcome: RemotePushDeliveryOutcome,
  /** A bounded slug such as `provider-unavailable`; never a provider's message. */
  failureCategory: Schema.optional(Schema.String.check(Schema.isPattern(/^[a-z0-9-]{1,64}$/))),
  recordedAt: UtcTimestamp,
});
export type RemotePushDeliveryRecordedV1 = typeof RemotePushDeliveryRecordedV1.Type;

/**
 * One receipt per new-device notification to one device, keyed by the alert
 * it told of. It names neither the new device nor its address: those live in
 * the alert, never in the journal.
 */
export const REMOTE_PUSH_DEVICE_JOINED_DELIVERY_EVENT_NAMES = {
  recorded: "remote.push-device-joined-delivery-recorded@1",
} as const;

export const RemotePushDeviceJoinedDeliveryRecordedV1 = Schema.Struct({
  hostId: StableHostId,
  deviceId: DeviceId,
  alertId: GuidString,
  outcome: RemotePushDeliveryOutcome,
  failureCategory: Schema.optional(Schema.String.check(Schema.isPattern(/^[a-z0-9-]{1,64}$/))),
  recordedAt: UtcTimestamp,
});
export type RemotePushDeviceJoinedDeliveryRecordedV1 =
  typeof RemotePushDeviceJoinedDeliveryRecordedV1.Type;

/**
 * One receipt per test notification to one device. It has no thread, so it is
 * its own event and stays out of the phone's Inbox deliveries read.
 */
export const REMOTE_PUSH_TEST_DELIVERY_EVENT_NAMES = {
  recorded: "remote.push-test-delivery-recorded@1",
} as const;

export const RemotePushTestDeliveryRecordedV1 = Schema.Struct({
  hostId: StableHostId,
  deviceId: DeviceId,
  outcome: RemotePushDeliveryOutcome,
  failureCategory: Schema.optional(Schema.String.check(Schema.isPattern(/^[a-z0-9-]{1,64}$/))),
  recordedAt: UtcTimestamp,
});
export type RemotePushTestDeliveryRecordedV1 = typeof RemotePushTestDeliveryRecordedV1.Type;

/**
 * One receipt for the "More threads finished" summary sent to a device after
 * its completions and failures went over their budget. It names no thread: it
 * carries how many were held back, and stays out of the phone's Inbox read.
 */
export const REMOTE_PUSH_SUMMARY_DELIVERY_EVENT_NAMES = {
  recorded: "remote.push-summary-delivery-recorded@1",
} as const;

export const RemotePushSummaryDeliveryRecordedV1 = Schema.Struct({
  hostId: StableHostId,
  deviceId: DeviceId,
  heldCount: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000_000 })),
  outcome: RemotePushDeliveryOutcome,
  failureCategory: Schema.optional(Schema.String.check(Schema.isPattern(/^[a-z0-9-]{1,64}$/))),
  recordedAt: UtcTimestamp,
});
export type RemotePushSummaryDeliveryRecordedV1 = typeof RemotePushSummaryDeliveryRecordedV1.Type;

/** What a test notification answers, to the phone that asked or to the desktop window. */
export const RemotePushTestResultV1 = Schema.Struct({
  outcome: Schema.Literals(["delivered", "failed", "rate-limited", "destination-gone"]),
  /** A closed `RemotePushFailureReason`, or another host slug such as `provider-unavailable`. */
  failureCategory: Schema.optional(Schema.String.check(Schema.isPattern(/^[a-z0-9-]{1,64}$/))),
});
export type RemotePushTestResultV1 = typeof RemotePushTestResultV1.Type;
/** Lenient on purpose: a reader of a newer host's answer ignores fields it does not know. */
export const decodeRemotePushTestResultV1 = Schema.decodeUnknownSync(RemotePushTestResultV1);

/** A desktop window's request about one receiving device: stop it, or send it a test. */
export const HostPushDeviceRequestV1 = Schema.Struct({ deviceId: DeviceId });
export type HostPushDeviceRequestV1 = typeof HostPushDeviceRequestV1.Type;

/**
 * One device that receives notifications from this computer, with how its
 * last one ended. Read only by a local window (`GET /api/desktop/push-sender/deliveries`):
 * a paired device never lists the others.
 */
export const HostPushReceivingDeviceV1 = Schema.Struct({
  deviceId: DeviceId,
  label: Schema.String.check(Schema.isMaxLength(120)),
  platform: RemotePushPlatform,
  lastOutcome: Schema.optional(RemotePushDeliveryRecentOutcome),
  lastFailureCategory: Schema.optional(Schema.String.check(Schema.isPattern(/^[a-z0-9-]{1,64}$/))),
  lastAt: Schema.optional(UtcTimestamp),
});
export type HostPushReceivingDeviceV1 = typeof HostPushReceivingDeviceV1.Type;

export const HostPushReceivingDevicesV1 = Schema.Struct({
  devices: Schema.Array(HostPushReceivingDeviceV1).check(Schema.isMaxLength(100)),
});
export type HostPushReceivingDevicesV1 = typeof HostPushReceivingDevicesV1.Type;

export const decodeHostPushReceivingDevicesV1 = Schema.decodeUnknownSync(
  HostPushReceivingDevicesV1,
  STRICT_DECODE_OPTIONS,
);
export const decodeHostPushDeviceRequestV1 = Schema.decodeUnknownSync(
  HostPushDeviceRequestV1,
  STRICT_DECODE_OPTIONS,
);
export const decodeRemotePushSummaryDeliveryRecordedV1 = Schema.decodeUnknownSync(
  RemotePushSummaryDeliveryRecordedV1,
  STRICT_DECODE_OPTIONS,
);
export const decodeRemotePushTestDeliveryRecordedV1 = Schema.decodeUnknownSync(
  RemotePushTestDeliveryRecordedV1,
  STRICT_DECODE_OPTIONS,
);
export const decodeRemotePushTokenRegistrationV2 = Schema.decodeUnknownSync(
  RemotePushTokenRegistrationV2,
  STRICT_DECODE_OPTIONS,
);
export const decodeRemotePushTokenClearV1 = Schema.decodeUnknownSync(
  RemotePushTokenClearV1,
  STRICT_DECODE_OPTIONS,
);
export const decodeRemotePushTokenReceiptV1 = Schema.decodeUnknownSync(
  RemotePushTokenReceiptV1,
  STRICT_DECODE_OPTIONS,
);
export const decodeRemotePushStatusV1 = Schema.decodeUnknownSync(
  RemotePushStatusV1,
  STRICT_DECODE_OPTIONS,
);
export const decodeRemotePushRegistrationRecordedV1 = Schema.decodeUnknownSync(
  RemotePushRegistrationRecordedV1,
  STRICT_DECODE_OPTIONS,
);
export const decodeRemotePushRegistrationClearedV1 = Schema.decodeUnknownSync(
  RemotePushRegistrationClearedV1,
  STRICT_DECODE_OPTIONS,
);
export const decodePushAlertV2 = Schema.decodeUnknownSync(PushAlertV2, STRICT_DECODE_OPTIONS);
export const decodeLiveStatusV1 = Schema.decodeUnknownSync(LiveStatusV1, STRICT_DECODE_OPTIONS);
export const decodePushMessageV2 = Schema.decodeUnknownSync(PushMessageV2, STRICT_DECODE_OPTIONS);
export const decodeHostPushSenderChangedV1 = Schema.decodeUnknownSync(
  HostPushSenderChangedV1,
  STRICT_DECODE_OPTIONS,
);
export const decodeRemotePushDeviceJoinedDeliveryRecordedV1 = Schema.decodeUnknownSync(
  RemotePushDeviceJoinedDeliveryRecordedV1,
  STRICT_DECODE_OPTIONS,
);
export const decodeRemotePushDeliveryRecordedV1 = Schema.decodeUnknownSync(
  RemotePushDeliveryRecordedV1,
  STRICT_DECODE_OPTIONS,
);
export const decodeRemotePushDeliveryListV1 = Schema.decodeUnknownSync(
  RemotePushDeliveryListV1,
  STRICT_DECODE_OPTIONS,
);
export const decodeRemoteLiveStatusTokenRegistrationV1 = Schema.decodeUnknownSync(
  RemoteLiveStatusTokenRegistrationV1,
  STRICT_DECODE_OPTIONS,
);
export const decodeRemoteLiveStatusTokenClearV1 = Schema.decodeUnknownSync(
  RemoteLiveStatusTokenClearV1,
  STRICT_DECODE_OPTIONS,
);
export const decodeRemoteLiveStatusTokenReceiptV1 = Schema.decodeUnknownSync(
  RemoteLiveStatusTokenReceiptV1,
  STRICT_DECODE_OPTIONS,
);

// Re-export DeviceId usage for registration stores (host-scoped).
export type { DeviceId };
