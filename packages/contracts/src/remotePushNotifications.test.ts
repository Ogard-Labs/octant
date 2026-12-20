import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  decodeHostPushSenderChangedV1,
  decodeLiveStatusV1,
  decodePushAlertV2,
  decodePushMessageV2,
  decodeRemotePushDeliveryRecordedV1,
  decodeRemoteLiveStatusTokenReceiptV1,
  decodeRemoteLiveStatusTokenRegistrationV1,
  decodeRemotePushDeviceJoinedDeliveryRecordedV1,
  decodeRemotePushSummaryDeliveryRecordedV1,
  decodeRemotePushTestDeliveryRecordedV1,
  RemotePushAlertKind,
  RemotePushNotificationKind,
  RemotePushFailureReason,
  decodeRemotePushRegistrationClearedV1,
  decodeRemotePushRegistrationRecordedV1,
  decodeRemotePushStatusV1,
  decodeRemotePushTaskFollowUpdate,
  decodeRemotePushViewProfilesUpdate,
  decodeRemotePushTokenReceiptV1,
  decodeRemotePushTokenRegistrationV2,
  RemoteLiveStatusTokenReceiptV1,
} from "./remotePushNotifications";
import { decodeHostAnswer } from "./hostAnswer";

const hostId = "11111111-1111-4111-8111-111111111111";
const preferences = {
  approvalNeeded: true,
  waiting: true,
  failure: true,
  completion: true,
  threadTitles: false,
};

describe("remotePushNotifications", () => {
  it("takes one scoped condition or an explicit cancellation, never a token or device", () => {
    const update = (condition: unknown) => ({
      expectedUpdatedAt: "2026-11-28T12:00:00.000Z",
      taskFollow: { threadId: hostId, condition },
    });
    for (const condition of [null, { kind: "input" }, { kind: "elapsed", minutes: 15 }]) {
      expect(decodeRemotePushTaskFollowUpdate(update(condition))).toEqual(update(condition));
    }
    for (const condition of [
      { kind: "all" },
      { kind: "elapsed", minutes: 0 },
      { kind: "elapsed", minutes: 1.5 },
      { kind: "completion", token: "token" },
    ]) {
      expect(() => decodeRemotePushTaskFollowUpdate(update(condition))).toThrow();
    }
    expect(() => decodeRemotePushTaskFollowUpdate({ ...update(null), deviceId: hostId })).toThrow();
  });

  it("accepts v2 token registrations and rejects legacy v1 registrations with notificationPublicKey", () => {
    expect(
      decodeRemotePushTokenRegistrationV2({
        version: 2,
        platform: "ios",
        token: "opaque-provider-token",
        preferences,
      }),
    ).toMatchObject({ version: 2, platform: "ios" });

    expect(
      decodeRemotePushTokenRegistrationV2({
        version: 2,
        platform: "android",
        token: "opaque-provider-token",
        preferences: { ...preferences, newDevices: false, threadTitles: true },
      }).preferences,
    ).toMatchObject({ newDevices: false, threadTitles: true });

    expect(() =>
      decodeRemotePushTokenRegistrationV2({
        platform: "ios",
        token: "opaque-provider-token",
        notificationPublicKey: "MJaD3ARvNKlDGKOdP1uw2ORQnq9V7CJeVRT9Xg09h3E",
        preferences,
      }),
    ).toThrow();

    expect(
      decodeRemotePushTokenReceiptV1({
        result: "registered",
        occurredAt: "2026-11-28T12:00:00.000Z",
      }),
    ).toMatchObject({ result: "registered" });
  });

  it("accepts overnight quiet hours and refuses ambiguous or invalid view preferences", () => {
    const entry = {
      filterId: hostId,
      profile: {
        completions: "grouped",
        quietHours: { start: "22:00", end: "07:30", immediateDecisions: true },
      },
    };
    const change = { expectedUpdatedAt: "2026-11-28T12:00:00.000Z", viewProfiles: [entry] };
    expect(decodeRemotePushViewProfilesUpdate(change)).toEqual(change);
    for (const start of ["24:00", "07:30", "09:60"]) {
      const profile = { ...entry.profile, quietHours: { ...entry.profile.quietHours, start } };
      expect(() =>
        decodeRemotePushViewProfilesUpdate({ ...change, viewProfiles: [{ ...entry, profile }] }),
      ).toThrow();
    }
    expect(() =>
      decodeRemotePushViewProfilesUpdate({ ...change, viewProfiles: [entry, entry] }),
    ).toThrow();
    expect(() => decodeRemotePushViewProfilesUpdate({ ...change, deviceId: hostId })).toThrow();
  });

  it("decodes honest host push availability status", () => {
    expect(
      decodeRemotePushStatusV1({
        status: "available",
        platforms: { ios: true, android: false },
      }),
    ).toEqual({ status: "available", platforms: { ios: true, android: false } });
    expect(decodeRemotePushStatusV1({ status: "unavailable", reason: "off" })).toEqual({
      status: "unavailable",
      reason: "off",
    });
    expect(decodeRemotePushStatusV1({ status: "unavailable", reason: "no-credentials" })).toEqual({
      status: "unavailable",
      reason: "no-credentials",
    });
    expect(() => decodeRemotePushStatusV1({ status: "unavailable", reason: "other" })).toThrow();

    // A host that sends a phone its alerts and follows no live status for it says so.
    const alertsOnly = { status: "available", platforms: { ios: true, android: true } };
    expect(decodeRemotePushStatusV1({ ...alertsOnly, liveStatus: false })).toEqual({
      ...alertsOnly,
      liveStatus: false,
    });
    expect(decodeRemotePushStatusV1(alertsOnly)).not.toHaveProperty("liveStatus");
    expect(() => decodeRemotePushStatusV1({ ...alertsOnly, liveStatus: "no" })).toThrow();
    // It is a word about a host that can send, never about one that cannot.
    expect(() =>
      decodeRemotePushStatusV1({ status: "unavailable", reason: "off", liveStatus: false }),
    ).toThrow();
  });

  it("decodes direct v2 alerts and rejects forbidden fields such as prompts, alertId, or privateAddress", () => {
    const alert = {
      version: 2 as const,
      kind: "waiting" as const,
      hostId,
      threadId: "00000000-0000-4000-8000-000000000001",
      mode: "code" as const,
      title: "Waiting for you",
      body: "On Studio Mac",
      collapseId: "q2HnS1wZcV0k3fA8uYt7Rg",
      urgency: "high" as const,
      sequence: 1,
      occurredAt: "2026-11-28T12:00:00.000Z",
    };
    expect(decodePushAlertV2(alert)).toEqual(alert);
    expect(decodePushMessageV2({ type: "alert", alert })).toEqual({ type: "alert", alert });
    for (const forbidden of [
      { prompt: "secret prompt" },
      { alertId: "44444444-4444-4444-8444-444444444444" },
      { automationId: "aa000000-0000-4000-8000-000000000001" },
      { automationRunId: "aa000000-0000-4000-8000-000000000010" },
      { privateAddress: "192.168.1.20" },
    ]) {
      expect(() => decodePushAlertV2({ ...alert, ...forbidden })).toThrow();
    }
  });

  it("decodes live-status v1 payloads with at most five rows", () => {
    const row = {
      threadId: "00000000-0000-4000-8000-000000000001",
      mode: "code" as const,
      status: "working" as const,
      updatedAt: "2026-11-28T12:00:00.000Z",
    };
    const liveStatus = {
      version: 1 as const,
      hostId,
      computerName: "Studio Mac",
      event: "update" as const,
      counts: { needsYou: 1, failed: 0, working: 2, done: 1 },
      rows: [row],
      sequence: 3,
      occurredAt: "2026-11-28T12:00:00.000Z",
      staleAt: "2026-11-28T12:30:00.000Z",
      urgency: "normal" as const,
    };
    expect(decodeLiveStatusV1(liveStatus)).toEqual(liveStatus);
    expect(decodePushMessageV2({ type: "live-status", liveStatus })).toEqual({
      type: "live-status",
      liveStatus,
    });
    expect(() =>
      decodeLiveStatusV1({ ...liveStatus, rows: [row, row, row, row, row, row] }),
    ).toThrow();
  });

  it("registers live status by any one address and refuses a registration with none", () => {
    const token = "a".repeat(64);
    for (const address of [
      { activityToken: token },
      { pushToStartToken: token },
      { channelId: "octant-live-status" },
      { activityToken: token, pushToStartToken: token, threadTitles: true },
    ]) {
      const registration = { version: 1 as const, platform: "ios" as const, ...address };
      expect(decodeRemoteLiveStatusTokenRegistrationV1(registration)).toEqual(registration);
    }
    expect(() =>
      decodeRemoteLiveStatusTokenRegistrationV1({ version: 1, platform: "ios" }),
    ).toThrow();
    expect(() =>
      decodeRemoteLiveStatusTokenRegistrationV1({
        version: 1,
        platform: "ios",
        threadTitles: true,
      }),
    ).toThrow();
    // The channel is the computer's to make. A phone cannot name one to follow.
    expect(() =>
      decodeRemoteLiveStatusTokenRegistrationV1({
        version: 1,
        platform: "ios",
        pushToStartToken: token,
        broadcastChannel: "c2hhcmVkLWNoYW5uZWw=",
      }),
    ).toThrow();
  });

  it("answers a live-status registration with who starts the activity", () => {
    const receipt = { result: "registered" as const, occurredAt: "2026-12-20T08:00:00.000Z" };
    for (const delivery of ["starts", "updates", "none"] as const) {
      expect(decodeRemoteLiveStatusTokenReceiptV1({ ...receipt, delivery })).toEqual({
        ...receipt,
        delivery,
      });
    }
    // An older computer and a clear say nothing about it.
    expect(decodeRemoteLiveStatusTokenReceiptV1(receipt)).toEqual(receipt);
    expect(
      decodeRemoteLiveStatusTokenReceiptV1({ ...receipt, result: "cleared" }).delivery,
    ).toBeUndefined();
    expect(() =>
      decodeRemoteLiveStatusTokenReceiptV1({ ...receipt, delivery: "pushes" }),
    ).toThrow();
    // A phone reads the answer leniently, so a later computer's extra field
    // does not cost it the answer, while an unknown word still refuses.
    const read = decodeHostAnswer(RemoteLiveStatusTokenReceiptV1);
    expect(read({ ...receipt, delivery: "starts", channels: 1 })).toEqual({
      ...receipt,
      delivery: "starts",
    });
    expect(() => read({ ...receipt, delivery: "pushes" })).toThrow();
  });

  it("journals registration, delivery, and push-sender changes without tokens or credentials", () => {
    const deviceId = "22222222-2222-4222-8222-222222222222";
    const recorded = {
      hostId,
      deviceId,
      platform: "android",
      change: "added",
      recordedAt: "2026-10-26T12:00:00.000Z",
    };
    expect(decodeRemotePushRegistrationRecordedV1(recorded)).toEqual(recorded);
    expect(() =>
      decodeRemotePushRegistrationRecordedV1({ ...recorded, token: "opaque-provider-token" }),
    ).toThrow();

    const cleared = {
      hostId,
      deviceId,
      reason: "pairing-abandoned",
      clearedAt: "2026-10-26T12:00:00.000Z",
    };
    expect(decodeRemotePushRegistrationClearedV1(cleared)).toEqual(cleared);

    const delivery = {
      hostId,
      deviceId,
      threadId: "00000000-0000-4000-8000-000000000001",
      kind: "approval-needed",
      outcome: "failed",
      failureCategory: "provider-unavailable",
      recordedAt: "2026-10-26T12:00:00.000Z",
    };
    expect(decodeRemotePushDeliveryRecordedV1(delivery)).toEqual(delivery);
    expect(() =>
      decodeRemotePushDeliveryRecordedV1({ ...delivery, title: "Approval needed" }),
    ).toThrow();

    expect(
      decodeRemotePushDeviceJoinedDeliveryRecordedV1({
        hostId,
        deviceId,
        alertId: "33333333-3333-4333-8333-333333333333",
        outcome: "delivered",
        recordedAt: "2026-11-20T08:00:00.000Z",
      }).outcome,
    ).toBe("delivered");

    // A test notification has no thread, so its receipt is its own event.
    expect(
      decodeRemotePushTestDeliveryRecordedV1({
        hostId,
        deviceId,
        outcome: "failed",
        failureCategory: "apns-wrong-environment",
        recordedAt: "2026-12-13T08:00:00.000Z",
      }).failureCategory,
    ).toBe("apns-wrong-environment");
    expect(() =>
      decodeRemotePushTestDeliveryRecordedV1({
        hostId,
        deviceId,
        threadId: "t",
        outcome: "delivered",
        recordedAt: "2026-12-13T08:00:00.000Z",
      }),
    ).toThrow();

    const senderChanged = {
      change: "credential-changed",
      platform: "ios",
      recordedAt: "2026-11-28T12:00:00.000Z",
    };
    expect(decodeHostPushSenderChangedV1(senderChanged)).toEqual(senderChanged);
    expect(() =>
      decodeHostPushSenderChangedV1({
        ...senderChanged,
        privateKey: "-----BEGIN PRIVATE KEY-----",
      }),
    ).toThrow();
  });
});

describe("an older phone's reads stay decodable", () => {
  it("adds the test alert word without widening what the Inbox deliveries read decodes", () => {
    const decodesAlert = Schema.is(RemotePushAlertKind);
    const decodesInboxKind = Schema.is(RemotePushNotificationKind);
    expect(decodesAlert("test")).toBe(true);
    expect(decodesInboxKind("test")).toBe(false);
    // The held-completions summary is an alert and its receipt its own event,
    // so the Inbox kinds an older phone decodes do not grow.
    expect(decodesAlert("held-summary")).toBe(true);
    expect(decodesInboxKind("held-summary")).toBe(false);
    expect(
      decodeRemotePushSummaryDeliveryRecordedV1({
        hostId,
        deviceId: "22222222-2222-4222-8222-222222222222",
        heldCount: 3,
        outcome: "delivered",
        recordedAt: "2026-11-28T12:00:00.000Z",
      }),
    ).toMatchObject({ heldCount: 3 });
    expect(Schema.is(RemotePushFailureReason)("apns-wrong-environment")).toBe(true);
    expect(Schema.is(RemotePushFailureReason)("Apple said BadDeviceToken")).toBe(false);
  });
});
