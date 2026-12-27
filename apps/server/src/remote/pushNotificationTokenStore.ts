// The host's push registrations (v2).
//
// A paired device that turns notifications on registers its platform push token
// (APNs hex or FCM registration token) and its preferences directly with the
// host over its authenticated session. The token is a send right to that phone,
// so the host keeps it in one place only: an owner-only file under the data
// directory's `remote/` folder (`0600`), beside the listener's identity key and
// the device inventory, outside the journal and every export. The collapse key
// the host makes for the destination lives beside it. No route answers with
// either and nothing logs them. The journal records that a device's
// registration was added, changed, or cleared, with the device and why, never
// the token.
//
// Upgrade & version skew:
// - Legacy v1 registrations on disk (those carrying `notificationPublicKey`
//   without `version: 2`) are cleared on load and journaled as
//   `destination-gone`, so old phones turn push on again once updated.
// - A file that cannot be read back (for example after a host downgrade) holds
//   no registrations.
// - A registration survives a restart and goes when the device clears it, signs
//   out, loses its standing, or is refused by APNs/FCM as `destination-gone`.

import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { Schema } from "effect";
import {
  ConnectAddress,
  HubDirectPushEnvironment,
  REMOTE_PUSH_REGISTRATION_EVENT_NAMES,
  RemotePushPlatform,
  RemotePushPreferencesV1,
  RemotePushTextKey,
  RemotePushViewProfiles,
  RemotePushTaskFollows,
  type TaskFollowCondition,
  decodeRemotePushRegistrationClearedV1,
  decodeRemotePushRegistrationRecordedV1,
  type RemotePushRegistrationClearReason,
  type RemotePushTokenReceiptV1,
} from "@octant/contracts";
import {
  liveActivityChannelKey,
  type LiveActivityChannelRef,
} from "../automation/pushDeliveryTransport";
import type { Journal } from "../persistence/journal";
import { writeOwnerOnly } from "./selfMadeListenerCertificate";
import {
  HUB_ACT_WITHDRAWN_REASON,
  HUB_OWNER_STANDING_ENDED_REASON,
} from "../remoteCredentialLifecycleService";

/** The registration file's path under the data directory; data removal names it too. */
export const PUSH_REGISTRATIONS_FILE = join("remote", "push-registrations.json");

/** Each device's registrations are one journal aggregate, keyed by the device id. */
export const PUSH_REGISTRATION_AGGREGATE = "remote-push-registration";

export interface PushTokenRecord {
  readonly version: 2;
  readonly hostId: string;
  readonly deviceId: string;
  readonly platform: RemotePushPlatform;
  readonly token: string;
  readonly preferences: RemotePushPreferencesV1;
  /** The phone's public key an alert's words are sealed to when a notification service sends it. */
  readonly textKey?: RemotePushTextKey | undefined;
  readonly viewProfiles?: RemotePushViewProfiles | undefined;
  readonly taskFollows?: RemotePushTaskFollows | undefined;
  /** The host's own key for this destination's collapse ids, base64url. */
  readonly collapseKey: string;
  readonly updatedAt: string;
}

/**
 * What one phone's Live Activity follows: the Apple broadcast channel this
 * host made, or the card it started through a notification service. Either is a
 * send right to that card, so it is kept like a token: in the owner-only file,
 * never answered to a phone, never journaled or logged. The environment and
 * bundle, or the service's address, say where it can be ended.
 */
export type LiveStatusBroadcastChannel = LiveActivityChannelRef;

/**
 * Per-computer Live Activity (iOS) / ongoing live-status (Android) token
 * registration, stored beside alert push tokens in owner-only
 * `remote/push-registrations.json` (`0600`) and deleted on revoke or sign-out.
 *
 * The last three fields are the host's own notes. The phone never sends them
 * and a new registration from the phone keeps them.
 */
export interface LiveStatusTokenRecord {
  readonly version: 1;
  readonly hostId: string;
  readonly deviceId: string;
  readonly platform: RemotePushPlatform;
  readonly activityToken?: string;
  readonly pushToStartToken?: string;
  readonly channelId?: string;
  readonly threadTitles?: boolean;
  /** The phone was told this host starts its activity, so the host keeps doing so. */
  readonly startsByPush?: boolean;
  readonly broadcastChannel?: LiveStatusBroadcastChannel;
  /** When this host started the phone's activity by push; absent while none is live. */
  readonly remoteActivityStartedAt?: string;
  readonly updatedAt: string;
}

/**
 * A channel this host let go of, kept until its card has ended and Apple has
 * deleted it. It carries what ending that card takes: the computer id the card
 * was started under, and when, which says how long the card can still be on a
 * phone.
 */
export interface RetiredLiveStatusChannel {
  readonly channel: LiveStatusBroadcastChannel;
  readonly hostId: string;
  /** Absent when no card was on the channel as it was let go. */
  readonly cardStartedAt?: string;
}

/**
 * The most retired channels kept; beyond it the oldest is let go. A channel
 * that had a card waits out that card's hours, so the list holds every card
 * of the last eight hours and has to be longer than any day's work makes it.
 */
const RETIRED_CHANNEL_LIMIT = 256;

export interface PushNotificationTokenStore {
  /** Called only for an authenticated device, with its id from the principal. */
  readonly register: (input: {
    readonly hostId: string;
    readonly deviceId: string;
    readonly platform: RemotePushPlatform;
    readonly token: string;
    readonly preferences: RemotePushPreferencesV1;
    /** Absent for a phone whose app sends none; one it sent before is then dropped. */
    readonly textKey?: RemotePushTextKey | undefined;
    readonly viewProfiles?: RemotePushViewProfiles;
    readonly now: string;
  }) => Pick<RemotePushTokenReceiptV1, "result">;
  readonly setTaskFollow: (
    device: { readonly hostId: string; readonly deviceId: string },
    threadId: string,
    condition: TaskFollowCondition | null,
    now: string,
    actor?: "device" | "host",
  ) => Pick<RemotePushTokenReceiptV1, "result">;
  readonly clear: (input: {
    readonly hostId: string;
    readonly deviceId: string;
    readonly reason: RemotePushRegistrationClearReason;
    readonly now: string;
  }) => Pick<RemotePushTokenReceiptV1, "result">;
  /** Clears every registration whose device no longer stands. Returns how many went. */
  readonly clearWithoutStanding: (input: {
    readonly hasStanding: (hostId: string, deviceId: string) => boolean;
    readonly now: string;
  }) => number;
  readonly get: (input: {
    readonly hostId: string;
    readonly deviceId: string;
  }) => PushTokenRecord | undefined;
  readonly listDeviceIdsForHost: (hostId: string) => ReadonlyArray<string>;
  /**
   * Host-internal destination listing for delivery. Every registration in this
   * data directory belongs to this host, under the listener host id the phone
   * paired with. Callers must never serialize tokens onto notification
   * payloads, receipts, or client responses.
   */
  readonly listDestinations: () => ReadonlyArray<PushTokenRecord>;
  /** Registers or updates a device's Live Activity / live-status token. */
  readonly registerLiveStatus: (input: {
    readonly hostId: string;
    readonly deviceId: string;
    readonly platform: RemotePushPlatform;
    readonly activityToken?: string;
    readonly pushToStartToken?: string;
    readonly channelId?: string;
    readonly threadTitles?: boolean;
    readonly now: string;
  }) => Pick<RemotePushTokenReceiptV1, "result">;
  /** Removes a device's Live Activity / live-status token without touching alert push. */
  readonly clearLiveStatus: (input: {
    readonly hostId: string;
    readonly deviceId: string;
  }) => Pick<RemotePushTokenReceiptV1, "result">;
  readonly getLiveStatus: (input: {
    readonly hostId: string;
    readonly deviceId: string;
  }) => LiveStatusTokenRecord | undefined;
  readonly listLiveStatusDestinations: () => ReadonlyArray<LiveStatusTokenRecord>;
  /**
   * Changes the host's own notes on a device's live status, or drops a token
   * the platform refused. The phone's other choices stay as it registered
   * them. Answers the record as it now is, or undefined when the device has
   * no registration. A channel that is replaced or forgotten is retired.
   */
  readonly noteLiveStatus: (input: {
    readonly hostId: string;
    readonly deviceId: string;
    readonly startsByPush?: boolean;
    readonly broadcastChannel?: LiveStatusBroadcastChannel | null;
    readonly remoteActivityStartedAt?: string | null;
    readonly dropActivityToken?: true;
    readonly dropPushToStartToken?: true;
  }) => LiveStatusTokenRecord | undefined;
  /**
   * Channels whose card or registration went away, kept until Apple confirms
   * each is deleted: a channel holds the card's last state for hours after
   * its phone is revoked.
   */
  readonly listRetiredLiveStatusChannels: () => ReadonlyArray<RetiredLiveStatusChannel>;
  /**
   * Retires a channel no registration holds, or adds when its card started to
   * one already retired without it. For a channel or a card that came to be
   * while its registration went: written down here, neither is left at Apple
   * with nothing to take it back. A channel a registration still holds is
   * left to that registration.
   */
  readonly retireLiveStatusChannel: (input: RetiredLiveStatusChannel) => void;
  readonly forgetRetiredLiveStatusChannel: (channel: LiveStatusBroadcastChannel) => void;
  /**
   * Tells the listener each time a channel is retired, whichever call let it
   * go, so no way of dropping a registration leaves its card to be found
   * later. The listener is called while the store is still writing: it
   * schedules its work and reads the store afterwards. Answers the unsubscribe.
   */
  readonly onLiveStatusChannelRetired: (listener: () => void) => () => void;
}

export interface PushNotificationTokenStoreOptions {
  readonly dataDirectory: string;
  readonly journal: Pick<Journal, "append" | "aggregateVersions">;
  readonly uuid: () => string;
  /** The host's own actor, for clears the host makes rather than the device. */
  readonly hostActorId: string;
  readonly clock?: () => string;
}

/**
 * Whether a credential change clears the device's registration, and as what.
 * A rotated key and a listener that stops (including for a restart) keep it;
 * a sign-out clears it, and every loss of standing clears it. A reason this
 * does not name clears it as a revoke, so a new way to lose standing cannot
 * leave a phone receiving notifications.
 */
export function pushRegistrationClearReasonFor(
  credentialReasonCode: string,
): RemotePushRegistrationClearReason | undefined {
  switch (credentialReasonCode) {
    case "credential-rotated":
    case "credentials-rotated-all":
    case "listener-disabled":
    case HUB_ACT_WITHDRAWN_REASON:
    case HUB_OWNER_STANDING_ENDED_REASON:
      return undefined;
    case "signed-out":
    case "self-revoked":
    case "pairing-abandoned":
    case "credential-expired":
      return credentialReasonCode;
    default:
      return "device-revoked";
  }
}

/**
 * Whether a registered device may be sent a notification now: its paired
 * record under the same host id is active and its credential has not passed
 * its expiry. Asked for every notification, not only when the listener starts,
 * so a revoke or expiry stops delivery even before its clear lands.
 */
export function pushDestinationStands(
  devices: ReadonlyArray<{
    readonly host_id: string;
    readonly device_id: string;
    readonly state: string;
    readonly expires_at: string;
  }>,
  destination: { readonly hostId: string; readonly deviceId: string; readonly now: string },
): boolean {
  const now = Date.parse(destination.now);
  return devices.some(
    (device) =>
      device.host_id === destination.hostId &&
      device.device_id === destination.deviceId &&
      device.state === "active" &&
      Date.parse(device.expires_at) > now,
  );
}

const StoredRegistrationV2 = Schema.Struct({
  version: Schema.Literal(2),
  hostId: Schema.Trimmed.check(Schema.isNonEmpty()),
  deviceId: Schema.Trimmed.check(Schema.isNonEmpty()),
  platform: RemotePushPlatform,
  token: Schema.NonEmptyString,
  preferences: RemotePushPreferencesV1,
  textKey: Schema.optional(RemotePushTextKey),
  viewProfiles: Schema.optional(RemotePushViewProfiles),
  taskFollows: Schema.optional(RemotePushTaskFollows),
  collapseKey: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{43}$/)),
  updatedAt: Schema.Trimmed.check(Schema.isNonEmpty()),
});

const StoredBroadcastChannel = Schema.Union([
  Schema.Struct({
    id: Schema.NonEmptyString,
    environment: HubDirectPushEnvironment,
    bundleId: Schema.NonEmptyString,
  }),
  Schema.Struct({ id: Schema.NonEmptyString, service: ConnectAddress }),
]);

const StoredRetiredChannel = Schema.Struct({
  channel: StoredBroadcastChannel,
  hostId: Schema.Trimmed.check(Schema.isNonEmpty()),
  cardStartedAt: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty())),
});

const StoredLiveStatusRegistrationV1 = Schema.Struct({
  version: Schema.Literal(1),
  hostId: Schema.Trimmed.check(Schema.isNonEmpty()),
  deviceId: Schema.Trimmed.check(Schema.isNonEmpty()),
  platform: RemotePushPlatform,
  activityToken: Schema.optional(Schema.NonEmptyString),
  pushToStartToken: Schema.optional(Schema.NonEmptyString),
  channelId: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty())),
  threadTitles: Schema.optional(Schema.Boolean),
  startsByPush: Schema.optional(Schema.Boolean),
  broadcastChannel: Schema.optional(StoredBroadcastChannel),
  remoteActivityStartedAt: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty())),
  updatedAt: Schema.Trimmed.check(Schema.isNonEmpty()),
});

const StoredRegistrationsV2 = Schema.Struct({
  registrations: Schema.Array(StoredRegistrationV2),
  liveStatusRegistrations: Schema.optional(Schema.Array(StoredLiveStatusRegistrationV1)),
  retiredLiveStatusChannels: Schema.optional(Schema.Array(StoredRetiredChannel)),
});
const decodeStoredRegistrationsV2 = Schema.decodeUnknownSync(
  Schema.fromJsonString(StoredRegistrationsV2),
  { onExcessProperty: "error" },
);

/** Legacy v1 shape on disk before direct push: cleared on load as `destination-gone`. */
const LegacyStoredRegistrationV1 = Schema.Struct({
  hostId: Schema.Trimmed.check(Schema.isNonEmpty()),
  deviceId: Schema.Trimmed.check(Schema.isNonEmpty()),
  platform: RemotePushPlatform,
  token: Schema.NonEmptyString,
  notificationPublicKey: Schema.Trimmed.check(Schema.isNonEmpty()),
  preferences: RemotePushPreferencesV1,
  collapseKey: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{43}$/)),
  updatedAt: Schema.Trimmed.check(Schema.isNonEmpty()),
});

const LegacyStoredRegistrationsV1 = Schema.Struct({
  version: Schema.optional(Schema.Literal(1)),
  registrations: Schema.Array(LegacyStoredRegistrationV1),
});
const decodeLegacyStoredRegistrationsV1 = Schema.decodeUnknownSync(
  Schema.fromJsonString(LegacyStoredRegistrationsV1),
  { onExcessProperty: "error" },
);

function keyOf(hostId: string, deviceId: string): string {
  return `${hostId}\0${deviceId}`;
}

function samePreferences(left: RemotePushPreferencesV1, right: RemotePushPreferencesV1): boolean {
  return (
    left.approvalNeeded === right.approvalNeeded &&
    left.waiting === right.waiting &&
    left.failure === right.failure &&
    left.completion === right.completion &&
    left.threadTitles === right.threadTitles &&
    (left.newDevices ?? true) === (right.newDevices ?? true)
  );
}

export function createPushNotificationTokenStore(
  options: PushNotificationTokenStoreOptions,
): PushNotificationTokenStore {
  const directory = join(options.dataDirectory, "remote");
  const path = join(options.dataDirectory, PUSH_REGISTRATIONS_FILE);
  const clock = options.clock ?? (() => new Date().toISOString());

  /**
   * The retired list a write leaves: every channel a dropped or changed live
   * record held joins it, with the card that was on it, so no path that lets a
   * registration go can leave its channel standing at Apple unrecorded.
   */
  const retiredAfter = (
    nextLive: ReadonlyMap<string, LiveStatusTokenRecord>,
  ): ReadonlyArray<RetiredLiveStatusChannel> => {
    const kept = new Set<string>();
    for (const record of nextLive.values()) {
      if (record.broadcastChannel !== undefined)
        kept.add(liveActivityChannelKey(record.broadcastChannel));
    }
    const retired = retiredChannels.filter(
      (entry) => !kept.has(liveActivityChannelKey(entry.channel)),
    );
    const listed = new Set(retired.map((entry) => liveActivityChannelKey(entry.channel)));
    for (const record of liveStatusRecords.values()) {
      const channel = record.broadcastChannel;
      if (channel === undefined) continue;
      const key = liveActivityChannelKey(channel);
      if (kept.has(key) || listed.has(key)) continue;
      listed.add(key);
      retired.push({
        channel,
        hostId: record.hostId,
        ...(record.remoteActivityStartedAt === undefined
          ? {}
          : { cardStartedAt: record.remoteActivityStartedAt }),
      });
    }
    return retired.slice(-RETIRED_CHANNEL_LIMIT);
  };

  const retiredListeners = new Set<() => void>();

  const write = (
    next: ReadonlyMap<string, PushTokenRecord>,
    nextLive: ReadonlyMap<string, LiveStatusTokenRecord> = liveStatusRecords,
    nextRetired: ReadonlyArray<RetiredLiveStatusChannel> = retiredAfter(nextLive),
  ): void => {
    if (next.size === 0 && nextLive.size === 0 && nextRetired.length === 0) {
      rmSync(path, { force: true });
      retiredChannels = [];
      return;
    }
    const known = new Set(retiredChannels.map((entry) => liveActivityChannelKey(entry.channel)));
    const grew = nextRetired.some((entry) => !known.has(liveActivityChannelKey(entry.channel)));
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    // The host identity key creates the folder first, with the process
    // umask's mode; narrow it to the owner.
    chmodSync(directory, 0o700);
    // A plain write would reuse a staging file a crashed write left behind,
    // keeping its looser mode while the token lands in it, and would follow a
    // link there to another file. This one creates the staging file anew.
    const serialized = {
      registrations: [...next.values()],
      ...(nextLive.size === 0 ? {} : { liveStatusRegistrations: [...nextLive.values()] }),
      ...(nextRetired.length === 0 ? {} : { retiredLiveStatusChannels: nextRetired }),
    };
    writeOwnerOnly(path, JSON.stringify(serialized));
    retiredChannels = [...nextRetired];
    if (!grew) return;
    for (const listener of retiredListeners) {
      try {
        listener();
      } catch {
        // A listener's failure never undoes or blocks the write it follows.
      }
    }
  };

  const append = (input: {
    readonly deviceId: string;
    readonly eventName: string;
    readonly payload: unknown;
    readonly actor: unknown;
    readonly occurredAt: string;
    readonly beforeEvents?: () => void;
  }): void => {
    const head = options.journal
      .aggregateVersions(PUSH_REGISTRATION_AGGREGATE)
      .find((aggregate) => aggregate.aggregateId === input.deviceId);
    const id = options.uuid();
    options.journal.append(
      {
        aggregate: { aggregateType: PUSH_REGISTRATION_AGGREGATE, aggregateId: input.deviceId },
        expectedVersion: head?.aggregateVersion ?? 0,
        events: [
          {
            eventId: id,
            eventName: input.eventName,
            eventVersion: 1,
            correlationId: id,
            actor: input.actor,
            occurredAt: input.occurredAt,
            payload: input.payload,
          },
        ],
      },
      input.beforeEvents === undefined ? undefined : { beforeEvents: input.beforeEvents },
    );
  };

  const hostActor = { kind: "system", actorId: options.hostActorId } as const;

  const loaded = load(path);
  const records = loaded.records;
  const liveStatusRecords = loaded.liveStatusRecords;
  let retiredChannels: Array<RetiredLiveStatusChannel> = [...loaded.retiredChannels];
  if (loaded.legacyV1.length > 0) {
    // Clear legacy v1 registrations as `destination-gone` on upgrade so old
    // gateway capabilities are never kept or attempted.
    write(records, liveStatusRecords);
    const now = clock();
    for (const legacy of loaded.legacyV1) {
      try {
        const payload = decodeRemotePushRegistrationClearedV1({
          hostId: legacy.hostId,
          deviceId: legacy.deviceId,
          reason: "destination-gone",
          clearedAt: now,
        });
        append({
          deviceId: legacy.deviceId,
          eventName: REMOTE_PUSH_REGISTRATION_EVENT_NAMES.cleared,
          payload,
          actor: hostActor,
          occurredAt: now,
        });
      } catch {
        // Legacy file is already removed; an unjournaled clear never leaves a stale token behind.
      }
    }
  }

  /**
   * Removes first and journals after: a failed append still leaves the token
   * gone, which is the side a revoke must fail on. The failure is thrown so
   * the caller reports it.
   */
  const remove = (
    record: PushTokenRecord,
    reason: RemotePushRegistrationClearReason,
    now: string,
  ): void => {
    const payload = decodeRemotePushRegistrationClearedV1({
      hostId: record.hostId,
      deviceId: record.deviceId,
      reason,
      clearedAt: now,
    });
    const key = keyOf(record.hostId, record.deviceId);
    const next = new Map(records);
    next.delete(key);
    const nextLive = new Map(liveStatusRecords);
    nextLive.delete(key);
    write(next, nextLive);
    records.delete(key);
    liveStatusRecords.delete(key);
    append({
      deviceId: record.deviceId,
      eventName: REMOTE_PUSH_REGISTRATION_EVENT_NAMES.cleared,
      payload,
      actor:
        reason === "device-cleared"
          ? { kind: "remote-device", actorId: record.deviceId, deviceId: record.deviceId }
          : hostActor,
      occurredAt: now,
    });
  };

  const save = (record: PushTokenRecord, actor: "device" | "host") => {
    const key = keyOf(record.hostId, record.deviceId);
    const payload = decodeRemotePushRegistrationRecordedV1({
      hostId: record.hostId,
      deviceId: record.deviceId,
      platform: record.platform,
      change: !records.has(key) ? "added" : "changed",
      recordedAt: record.updatedAt,
    });
    const next = new Map(records);
    next.set(key, record);
    // The file is written inside the journal's transaction, so a write that
    // fails journals nothing. If the append fails after the write, the file
    // goes back to what it held: no token is kept that the journal does not
    // record.
    try {
      append({
        deviceId: record.deviceId,
        eventName: REMOTE_PUSH_REGISTRATION_EVENT_NAMES.recorded,
        payload,
        actor:
          actor === "host"
            ? hostActor
            : { kind: "remote-device", actorId: record.deviceId, deviceId: record.deviceId },
        occurredAt: record.updatedAt,
        beforeEvents: () => write(next, liveStatusRecords),
      });
    } catch (error) {
      write(records, liveStatusRecords);
      throw error;
    }
    records.set(key, record);
    return { result: "registered" as const };
  };

  // Preference edits use the registration timestamp as a revision, including
  // when a match and another edit land in the same millisecond.
  const revision = (now: string, existing: PushTokenRecord | undefined) =>
    existing && Date.parse(existing.updatedAt) >= Date.parse(now)
      ? new Date(Date.parse(existing.updatedAt) + 1).toISOString()
      : now;

  return {
    register(input) {
      const key = keyOf(input.hostId, input.deviceId);
      const existing = records.get(key);
      // Token rotation and older phones replace the per-kind switches only.
      const viewProfiles = input.viewProfiles ?? existing?.viewProfiles;
      if (
        existing !== undefined &&
        existing.token === input.token &&
        existing.platform === input.platform &&
        existing.textKey === input.textKey &&
        samePreferences(existing.preferences, input.preferences) &&
        (viewProfiles === existing.viewProfiles ||
          JSON.stringify(viewProfiles ?? []) === JSON.stringify(existing.viewProfiles ?? []))
      ) {
        return { result: "already-registered" as const };
      }
      const record: PushTokenRecord = {
        version: 2,
        hostId: input.hostId,
        deviceId: input.deviceId,
        platform: input.platform,
        token: input.token,
        preferences: input.preferences,
        ...(input.textKey === undefined ? {} : { textKey: input.textKey }),
        ...(viewProfiles?.length ? { viewProfiles } : {}),
        // A changed registration keeps its collapse key, so a notification
        // still replaces the one it updates on the phone.
        collapseKey: existing?.collapseKey ?? randomBytes(32).toString("base64url"),
        taskFollows: existing?.taskFollows,
        updatedAt: revision(input.now, existing),
      };
      return save(record, "device");
    },
    setTaskFollow(device, threadId, condition, now, actor = "device") {
      const existing = records.get(keyOf(device.hostId, device.deviceId));
      if (!existing) return { result: "already-cleared" };
      const entries = existing.taskFollows ?? [];
      const next = entries.filter((entry) => entry.threadId !== threadId);
      if (condition) next.push({ threadId, condition });
      else if (next.length === entries.length) return { result: "already-registered" };
      return save(
        {
          ...existing,
          taskFollows: next.length ? next : undefined,
          updatedAt: revision(now, existing),
        },
        actor,
      );
    },
    clear(input) {
      const key = keyOf(input.hostId, input.deviceId);
      const existing = records.get(key);
      if (existing !== undefined) {
        remove(existing, input.reason, input.now);
        return { result: "cleared" as const };
      }
      if (liveStatusRecords.has(key)) {
        const nextLive = new Map(liveStatusRecords);
        nextLive.delete(key);
        write(records, nextLive);
        liveStatusRecords.delete(key);
        return { result: "cleared" as const };
      }
      return { result: "already-cleared" as const };
    },
    clearWithoutStanding(input) {
      const stale = [...records.values()].filter(
        (record) => !input.hasStanding(record.hostId, record.deviceId),
      );
      for (const record of stale) remove(record, "device-without-standing", input.now);
      const staleLive = [...liveStatusRecords.values()].filter(
        (record) => !input.hasStanding(record.hostId, record.deviceId),
      );
      if (staleLive.length > 0) {
        const nextLive = new Map(liveStatusRecords);
        for (const record of staleLive) nextLive.delete(keyOf(record.hostId, record.deviceId));
        write(records, nextLive);
        for (const record of staleLive) {
          liveStatusRecords.delete(keyOf(record.hostId, record.deviceId));
        }
      }
      return stale.length + staleLive.length;
    },
    get(input) {
      return records.get(keyOf(input.hostId, input.deviceId));
    },
    listDeviceIdsForHost(hostId) {
      return [...records.values()]
        .filter((record) => record.hostId === hostId)
        .map((record) => record.deviceId);
    },
    listDestinations() {
      return [...records.values()];
    },
    registerLiveStatus(input) {
      const key = keyOf(input.hostId, input.deviceId);
      const existing = liveStatusRecords.get(key);
      const record: LiveStatusTokenRecord = {
        version: 1,
        hostId: input.hostId,
        deviceId: input.deviceId,
        platform: input.platform,
        ...(input.activityToken === undefined ? {} : { activityToken: input.activityToken }),
        ...(input.pushToStartToken === undefined
          ? {}
          : { pushToStartToken: input.pushToStartToken }),
        ...(input.channelId === undefined ? {} : { channelId: input.channelId }),
        ...(input.threadTitles === undefined ? {} : { threadTitles: input.threadTitles }),
        // The host's own notes outlive a new registration from the same phone.
        ...(existing === undefined || existing.platform !== input.platform
          ? {}
          : hostNotesOf(existing)),
        updatedAt: input.now,
      };
      if (
        existing !== undefined &&
        existing.platform === record.platform &&
        existing.activityToken === record.activityToken &&
        existing.pushToStartToken === record.pushToStartToken &&
        existing.channelId === record.channelId &&
        existing.threadTitles === record.threadTitles
      ) {
        return { result: "already-registered" as const };
      }
      const nextLive = new Map(liveStatusRecords);
      nextLive.set(key, record);
      write(records, nextLive);
      liveStatusRecords.set(key, record);
      return { result: "registered" as const };
    },
    clearLiveStatus(input) {
      const key = keyOf(input.hostId, input.deviceId);
      if (!liveStatusRecords.has(key)) return { result: "already-cleared" as const };
      const nextLive = new Map(liveStatusRecords);
      nextLive.delete(key);
      write(records, nextLive);
      liveStatusRecords.delete(key);
      return { result: "cleared" as const };
    },
    getLiveStatus(input) {
      return liveStatusRecords.get(keyOf(input.hostId, input.deviceId));
    },
    listLiveStatusDestinations() {
      return [...liveStatusRecords.values()];
    },
    noteLiveStatus(input) {
      const key = keyOf(input.hostId, input.deviceId);
      const existing = liveStatusRecords.get(key);
      if (existing === undefined) return undefined;
      const startsByPush = input.startsByPush ?? existing.startsByPush;
      const broadcastChannel =
        input.broadcastChannel === undefined
          ? existing.broadcastChannel
          : (input.broadcastChannel ?? undefined);
      const remoteActivityStartedAt =
        input.remoteActivityStartedAt === undefined
          ? existing.remoteActivityStartedAt
          : (input.remoteActivityStartedAt ?? undefined);
      const activityToken = input.dropActivityToken === true ? undefined : existing.activityToken;
      const pushToStartToken =
        input.dropPushToStartToken === true ? undefined : existing.pushToStartToken;
      if (
        startsByPush === existing.startsByPush &&
        sameChannel(broadcastChannel, existing.broadcastChannel) &&
        remoteActivityStartedAt === existing.remoteActivityStartedAt &&
        activityToken === existing.activityToken &&
        pushToStartToken === existing.pushToStartToken
      ) {
        return existing;
      }
      const record: LiveStatusTokenRecord = {
        version: 1,
        hostId: existing.hostId,
        deviceId: existing.deviceId,
        platform: existing.platform,
        ...(activityToken === undefined ? {} : { activityToken }),
        ...(pushToStartToken === undefined ? {} : { pushToStartToken }),
        ...(existing.channelId === undefined ? {} : { channelId: existing.channelId }),
        ...(existing.threadTitles === undefined ? {} : { threadTitles: existing.threadTitles }),
        ...(startsByPush === undefined ? {} : { startsByPush }),
        ...(broadcastChannel === undefined ? {} : { broadcastChannel }),
        ...(remoteActivityStartedAt === undefined ? {} : { remoteActivityStartedAt }),
        updatedAt: existing.updatedAt,
      };
      const nextLive = new Map(liveStatusRecords);
      nextLive.set(key, record);
      write(records, nextLive);
      liveStatusRecords.set(key, record);
      return record;
    },
    listRetiredLiveStatusChannels() {
      return [...retiredChannels];
    },
    retireLiveStatusChannel(input) {
      const key = liveActivityChannelKey(input.channel);
      for (const record of liveStatusRecords.values()) {
        if (
          record.broadcastChannel !== undefined &&
          liveActivityChannelKey(record.broadcastChannel) === key
        )
          return;
      }
      const listed = retiredChannels.find((entry) => liveActivityChannelKey(entry.channel) === key);
      if (listed === undefined) {
        const entry: RetiredLiveStatusChannel = {
          channel: input.channel,
          hostId: input.hostId,
          ...(input.cardStartedAt === undefined ? {} : { cardStartedAt: input.cardStartedAt }),
        };
        write(
          records,
          liveStatusRecords,
          [...retiredChannels, entry].slice(-RETIRED_CHANNEL_LIMIT),
        );
        return;
      }
      // What is on record of a card stands; only a missing start time is added.
      if (listed.cardStartedAt !== undefined || input.cardStartedAt === undefined) return;
      const stamped: RetiredLiveStatusChannel = { ...listed, cardStartedAt: input.cardStartedAt };
      write(
        records,
        liveStatusRecords,
        retiredChannels.map((entry) => (entry === listed ? stamped : entry)),
      );
    },
    forgetRetiredLiveStatusChannel(channel) {
      const key = liveActivityChannelKey(channel);
      const remaining = retiredChannels.filter(
        (entry) => liveActivityChannelKey(entry.channel) !== key,
      );
      if (remaining.length === retiredChannels.length) return;
      write(records, liveStatusRecords, remaining);
    },
    onLiveStatusChannelRetired(listener) {
      retiredListeners.add(listener);
      return () => {
        retiredListeners.delete(listener);
      };
    },
  };
}

function sameChannel(
  left: LiveStatusBroadcastChannel | undefined,
  right: LiveStatusBroadcastChannel | undefined,
): boolean {
  if (left === undefined || right === undefined) return left === right;
  return liveActivityChannelKey(left) === liveActivityChannelKey(right);
}

/** The fields of a live record that are the host's own, as a spread. */
function hostNotesOf(
  record: LiveStatusTokenRecord,
): Pick<LiveStatusTokenRecord, "startsByPush" | "broadcastChannel" | "remoteActivityStartedAt"> {
  return {
    ...(record.startsByPush === undefined ? {} : { startsByPush: record.startsByPush }),
    ...(record.broadcastChannel === undefined ? {} : { broadcastChannel: record.broadcastChannel }),
    ...(record.remoteActivityStartedAt === undefined
      ? {}
      : { remoteActivityStartedAt: record.remoteActivityStartedAt }),
  };
}

/**
 * A file that is missing or cannot be read back holds no registrations: the
 * host delivers nothing until each phone registers again, and the next write
 * replaces the file. A legacy v1 file returns its records under `legacyV1` so
 * startup clears and journals them as `destination-gone`.
 */
function load(path: string): {
  readonly records: Map<string, PushTokenRecord>;
  readonly liveStatusRecords: Map<string, LiveStatusTokenRecord>;
  readonly retiredChannels: ReadonlyArray<RetiredLiveStatusChannel>;
  readonly legacyV1: ReadonlyArray<{ readonly hostId: string; readonly deviceId: string }>;
} {
  const records = new Map<string, PushTokenRecord>();
  const liveStatusRecords = new Map<string, LiveStatusTokenRecord>();
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return { records, liveStatusRecords, retiredChannels: [], legacyV1: [] };
  }
  try {
    const decoded = decodeStoredRegistrationsV2(text);
    for (const record of decoded.registrations) {
      records.set(keyOf(record.hostId, record.deviceId), record);
    }
    for (const record of decoded.liveStatusRegistrations ?? []) {
      const normalized: LiveStatusTokenRecord = {
        version: 1,
        hostId: record.hostId,
        deviceId: record.deviceId,
        platform: record.platform,
        ...(record.activityToken === undefined ? {} : { activityToken: record.activityToken }),
        ...(record.pushToStartToken === undefined
          ? {}
          : { pushToStartToken: record.pushToStartToken }),
        ...(record.channelId === undefined ? {} : { channelId: record.channelId }),
        ...(record.threadTitles === undefined ? {} : { threadTitles: record.threadTitles }),
        ...(record.startsByPush === undefined ? {} : { startsByPush: record.startsByPush }),
        ...(record.broadcastChannel === undefined
          ? {}
          : { broadcastChannel: record.broadcastChannel }),
        ...(record.remoteActivityStartedAt === undefined
          ? {}
          : { remoteActivityStartedAt: record.remoteActivityStartedAt }),
        updatedAt: record.updatedAt,
      };
      liveStatusRecords.set(keyOf(normalized.hostId, normalized.deviceId), normalized);
    }
    return {
      records,
      liveStatusRecords,
      retiredChannels: (decoded.retiredLiveStatusChannels ?? []).map((entry) => ({
        channel: entry.channel,
        hostId: entry.hostId,
        ...(entry.cardStartedAt === undefined ? {} : { cardStartedAt: entry.cardStartedAt }),
      })),
      legacyV1: [],
    };
  } catch {
    // Fall through to detect legacy v1 registrations.
  }
  try {
    const legacy = decodeLegacyStoredRegistrationsV1(text).registrations.map((entry) => ({
      hostId: entry.hostId,
      deviceId: entry.deviceId,
    }));
    return { records, liveStatusRecords, retiredChannels: [], legacyV1: legacy };
  } catch {
    records.clear();
    liveStatusRecords.clear();
    return { records, liveStatusRecords, retiredChannels: [], legacyV1: [] };
  }
}
