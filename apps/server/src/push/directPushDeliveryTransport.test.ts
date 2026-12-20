// Verifies the host's own Live Activity channel transport: it sends only while
// phone notifications are on, takes a send right back even when they are off,
// and reads the sender's answers as the closed results the delivery service
// acts on.

import { describe, expect, it, vi } from "vitest";
import { decodeStableHostId, decodeUtcTimestamp } from "@octant/contracts";
import { buildLiveStatusPushMessage } from "@octant/domain/push-notification-policy";
import { createDirectPushDeliveryTransport } from "./directPushDeliveryTransport";
import type {
  DirectPushSender,
  LiveActivityChannelCreateResult,
  LiveActivityChannelRemoveOutcome,
  LiveActivityChannelSendResult,
} from "./directPushSenders";

const channel = {
  id: "Y2hhbm5lbA==",
  environment: "production",
  bundleId: "app.octant.mobile",
} as const;
const destination = {
  deviceId: "33333333-3333-4333-8333-333333333333",
  platform: "ios",
  token: "a".repeat(64),
} as const;
const occurredAt = decodeUtcTimestamp("2026-12-20T08:00:00.000Z");

function message(event: "start" | "update" | "end") {
  return buildLiveStatusPushMessage({
    event,
    hostId: decodeStableHostId("11111111-1111-4111-8111-111111111111"),
    computerLabel: "Studio Mac",
    sequence: 1,
    occurredAt,
    staleAt: occurredAt,
    counts: { needsYou: 0, failed: 0, working: 1, done: 0 },
    rows: [],
    threadTitles: false,
    heldSecrets: { status: "ready", values: [] },
  });
}

function setup(
  answers: {
    readonly create?: LiveActivityChannelCreateResult;
    readonly remove?: LiveActivityChannelRemoveOutcome;
    readonly sent?: LiveActivityChannelSendResult;
  } = {},
) {
  const switches = { enabled: true, apple: true };
  const sender = {
    send: vi.fn(async () => "accepted" as const),
    sendDetailed: vi.fn(async () => ({ outcome: "accepted" }) as const),
    liveActivityChannels: {
      create: vi.fn(async () => answers.create ?? ({ outcome: "created", channel } as const)),
      remove: vi.fn(async () => answers.remove ?? ("removed" as const)),
      start: vi.fn(async () => answers.sent ?? ({ outcome: "accepted" } as const)),
      broadcast: vi.fn(async () => answers.sent ?? ({ outcome: "accepted" } as const)),
    },
  } satisfies DirectPushSender;
  const transport = createDirectPushDeliveryTransport({
    pushSender: {
      enabled: () => switches.enabled,
      hasAnyCredentialSync: () => true,
      hasCredentialSync: (platform) => platform === "ios" && switches.apple,
    },
    sender,
  });
  const channels = transport.liveActivityChannels;
  if (channels === undefined) throw new Error("the direct transport offers channels");
  return { switches, sender, channels };
}

const off = { kind: "failed", retryable: false, category: "provider-unavailable" };

describe("the host's own Live Activity channel transport", () => {
  it("is available only with phone notifications on and an Apple key held", () => {
    const { switches, channels } = setup();
    expect(channels.available()).toBe(true);
    expect(channels.stopped()).toBe(false);
    // A key that is not at hand is no decision to stop.
    switches.apple = false;
    expect(channels.available()).toBe(false);
    expect(channels.stopped()).toBe(false);
    switches.apple = true;
    switches.enabled = false;
    expect(channels.available()).toBe(false);
    expect(channels.stopped()).toBe(true);
  });

  it("starts the phone's activity with its push-to-start token and follows it on the channel", async () => {
    const { sender, channels } = setup();
    expect(await channels.create()).toEqual({ kind: "created", channel });
    const start = message("start");
    expect(await channels.start({ destination, channel, message: start })).toEqual({
      kind: "delivered",
    });
    expect(sender.liveActivityChannels.start).toHaveBeenCalledWith({
      token: destination.token,
      channel,
      message: start,
    });
    const update = message("update");
    expect(await channels.broadcast({ channel, message: update })).toEqual({ kind: "delivered" });
    expect(sender.liveActivityChannels.broadcast).toHaveBeenCalledWith({
      channel,
      message: update,
    });
    expect(await channels.remove(channel)).toBe(true);
  });

  it("makes and sends nothing with phone notifications off, and still ends a card and deletes its channel", async () => {
    const { switches, sender, channels } = setup();
    switches.enabled = false;
    expect(await channels.create()).toEqual(off);
    expect(await channels.start({ destination, channel, message: message("start") })).toEqual(off);
    expect(await channels.broadcast({ channel, message: message("update") })).toEqual(off);
    expect(await channels.broadcast({ channel, message: message("end") })).toEqual(off);
    expect(sender.liveActivityChannels.create).not.toHaveBeenCalled();
    expect(sender.liveActivityChannels.start).not.toHaveBeenCalled();
    expect(sender.liveActivityChannels.broadcast).not.toHaveBeenCalled();

    // Taking a card back is no sending: the end goes out, and nothing else can ride on it.
    const end = message("end");
    expect(await channels.end({ channel, message: end })).toEqual({ kind: "delivered" });
    expect(sender.liveActivityChannels.broadcast).toHaveBeenCalledExactlyOnceWith({
      channel,
      message: end,
    });
    const refused = { kind: "failed", retryable: false, category: "not-an-end" };
    expect(await channels.end({ channel, message: message("update") })).toEqual(refused);
    expect(await channels.end({ channel, message: message("start") })).toEqual(refused);
    expect(sender.liveActivityChannels.broadcast).toHaveBeenCalledOnce();
    expect(await channels.remove(channel)).toBe(true);
    expect(sender.liveActivityChannels.remove).toHaveBeenCalledWith(channel);
  });

  it("reads the sender's answer to an end as it reads an update's", async () => {
    const ended = async (answer: LiveActivityChannelSendResult) =>
      setup({ sent: answer }).channels.end({ channel, message: message("end") });
    expect(await ended({ outcome: "channel-gone" })).toEqual({ kind: "channel-gone" });
    // With no Apple key held the card cannot be ended, and the host tries again later.
    expect(await ended({ outcome: "unavailable" })).toEqual(off);
    expect(await ended({ outcome: "failed", reason: "platform-unreachable" })).toEqual({
      kind: "failed",
      retryable: true,
      category: "platform-unreachable",
    });
  });

  it("reads each answer of the sender as the result the host acts on", async () => {
    const sent = async (answer: LiveActivityChannelSendResult) => {
      const { channels } = setup({ sent: answer });
      const started = await channels.start({ destination, channel, message: message("start") });
      expect(await channels.broadcast({ channel, message: message("update") })).toEqual(started);
      return started;
    };
    expect(await sent({ outcome: "channel-gone" })).toEqual({ kind: "channel-gone" });
    expect(await sent({ outcome: "destination-gone" })).toEqual({ kind: "destination-gone" });
    expect(await sent({ outcome: "unavailable" })).toEqual(off);
    expect(await sent({ outcome: "failed", reason: "apns-broadcast-not-enabled" })).toEqual({
      kind: "failed",
      retryable: true,
      category: "apns-broadcast-not-enabled",
    });

    const made = async (answer: LiveActivityChannelCreateResult) =>
      setup({ create: answer }).channels.create();
    expect(await made({ outcome: "unavailable" })).toEqual(off);
    // A missing capability or a refused key is not cured by asking again.
    for (const reason of [
      "apns-broadcast-not-enabled",
      "apns-channel-limit",
      "apns-key-refused",
    ] as const) {
      expect(await made({ outcome: "failed", reason })).toEqual({
        kind: "failed",
        retryable: false,
        category: reason,
      });
    }
    for (const reason of ["platform-unreachable", "platform-throttled"] as const) {
      expect(await made({ outcome: "failed", reason })).toEqual({
        kind: "failed",
        retryable: true,
        category: reason,
      });
    }

    expect(await setup({ remove: "failed" }).channels.remove(channel)).toBe(false);
    expect(await setup({ remove: "unavailable" }).channels.remove(channel)).toBe(false);
  });
});
