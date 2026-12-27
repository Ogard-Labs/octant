import { chmodSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  decodeStableHostId,
  decodeUtcTimestamp,
  REMOTE_PUSH_PLACEHOLDER_ALERT,
} from "@octant/contracts";
import {
  buildPushAlert,
  buildLiveStatusPushMessage,
} from "@octant/domain/push-notification-policy";
import { createHubPushDeliveryTransport } from "../hub/hubPushTransport";
import { PushSenderService } from "./pushSenderService";

const deviceId = "33333333-3333-4333-8333-333333333333";
const other = "44444444-4444-4444-8444-444444444444";
const destination = { deviceId, platform: "ios", token: "synthetic" } as const;
const base = {
  hostId: decodeStableHostId("11111111-1111-4111-8111-111111111111"),
  occurredAt: decodeUtcTimestamp("2026-11-29T12:00:00.000Z"),
  computerLabel: "Private computer",
  sequence: 1,
  collapseId: "q2HnS1wZcV0k3fA8uYt7Rg",
  heldSecrets: { status: "ready", values: [] },
} as const;
const message = buildPushAlert({
  ...base,
  source: "thread",
  kind: "approval-needed",
  threadId: "private-thread",
  threadTitle: "Private thread",
  mode: "code",
  threadTitles: true,
});
const test = buildPushAlert({ ...base, source: "test" });
const pilot = { mode: "pilot", deviceIds: [deviceId] };
const genericCopy = { title: "Octant", body: "Open Octant to see the update." };
const roots: string[] = [];
afterEach(() => {
  for (const path of roots.splice(0)) rmSync(path, { recursive: true, force: true });
});
function setup(policy?: unknown, showLabels = false, permissions = 0o600) {
  const dataDirectory = mkdtempSync(join(tmpdir(), "octant-audience-"));
  roots.push(dataDirectory);
  mkdirSync(join(dataDirectory, "remote"));
  if (policy !== undefined)
    writeFileSync(join(dataDirectory, "remote", "push-pilot-required"), "", { mode: 0o600 });
  if (policy !== undefined)
    writeFileSync(join(dataDirectory, "remote", "push-audience.json"), JSON.stringify(policy), {
      mode: permissions,
    });
  if (permissions !== 0o600)
    chmodSync(join(dataDirectory, "remote", "push-audience.json"), permissions);
  const service = new PushSenderService({ dataDirectory, credentials: undefined });
  const send = vi.fn(async () => ({ kind: "delivered" }) as const);
  const hand = vi.fn(async () => ({ status: "unreachable" }) as const);
  const transport = createHubPushDeliveryTransport({
    audience: service.audience,
    showLabels: () => showLabels,
    direct: { providerDelivery: () => "available", send },
    handoff: () => ({ granted: () => true, hand }),
  });
  return { service, transport, send, hand, dataDirectory };
}
describe("host phone audience", () => {
  it.each([undefined, "bad-json", '{"mode":"on"}'])(
    "blocks a lost or replaced pilot policy on restart (%s)",
    async (replacement) => {
      const { service, dataDirectory } = setup(pilot);
      service.setEnabled(true, { kind: "local-window" });
      const path = join(dataDirectory, "remote", "push-audience.json");
      if (replacement === undefined) rmSync(path);
      else writeFileSync(path, replacement);
      const restarted = new PushSenderService({ dataDirectory, credentials: undefined });
      expect(restarted.audience).toEqual({ mode: "invalid", pilotRequired: true });
      expect(restarted.enabled()).toBe(false);
      expect(restarted.allowsForwarding()).toBe(false);
      expect(await restarted.pushStatusForPhone(true, deviceId)).toEqual({
        status: "unavailable",
        reason: "off",
      });
    },
  );
  it("requires a valid marker for pilot and permits explicit off for rollback", () => {
    const { dataDirectory } = setup(pilot);
    const path = join(dataDirectory, "remote", "push-pilot-required");
    const reload = () => new PushSenderService({ dataDirectory, credentials: undefined }).audience;
    writeFileSync(path, "invalid");
    expect(reload().mode).toBe("invalid");
    rmSync(path);
    expect(reload()).toEqual({ mode: "invalid", pilotRequired: false });
    expect(setup({ mode: "off" }).service.audience).toEqual({ mode: "off", pilotRequired: true });
    expect(setup().service.audience).toEqual({ mode: "on", pilotRequired: false });
  });
  it.each([
    { mode: "off" },
    { mode: "pilot", deviceIds: [] },
    { mode: "pilot", deviceIds: [deviceId, deviceId] },
    { mode: "pilot", deviceIds: [deviceId, "*"] },
    { mode: "pilot", deviceIds: [deviceId], extra: true },
    { mode: "unknown" },
  ])(
    "suppresses direct and delegated delivery for a stopped or invalid audience %j",
    async (policy) => {
      const { transport, send, hand } = setup(policy);
      expect(transport.providerDelivery()).toBe("unavailable");
      expect(await transport.send({ destination, message })).toMatchObject({
        kind: "failed",
        retryable: false,
      });
      expect(send).not.toHaveBeenCalled();
      expect(hand).not.toHaveBeenCalled();
    },
  );
  it.skipIf(process.platform === "win32")("rejects a policy readable by another user", () => {
    expect(setup(pilot, false, 0o644).service.audience.mode).toBe("invalid");
  });
  it("limits alerts and tests to the selected pairing and removes names and thread routes", async () => {
    const { transport, send, hand, service } = setup(pilot, true);
    for (const alert of [message, test]) {
      expect(
        await transport.send({ destination: { ...destination, deviceId: other }, message: alert }),
      ).toMatchObject({ kind: "failed", retryable: false });
      expect(await transport.send({ destination, message: alert })).toEqual({ kind: "delivered" });
    }
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        message: { type: "alert", alert: expect.objectContaining(genericCopy) },
      }),
    );
    expect(JSON.stringify(send.mock.calls)).not.toMatch(/Private|private-thread|threadId|"mode"/);
    expect(hand).not.toHaveBeenCalled();
    expect(service.enabled()).toBe(false);
    expect(await service.pushStatusForPhone(true, deviceId)).toEqual({
      status: "unavailable",
      reason: "off",
    });
    service.setEnabled(true, { kind: "local-window" });
    expect(service.enabled()).toBe(true);
    expect(service.allowsForwarding()).toBe(false);
    expect(await service.pushStatusForPhone(true, other)).toEqual({
      status: "unavailable",
      reason: "off",
    });
    expect(await service.pushStatusForPhone(true, deviceId)).toEqual({
      status: "unavailable",
      reason: "no-credentials",
    });
    expect(await service.pushStatusForPhone(true)).toEqual({
      status: "unavailable",
      reason: "off",
    });
  });
  it("keeps the safety placeholder when the host could not check its secrets", async () => {
    const fallback = buildPushAlert({
      ...base,
      source: "thread",
      kind: "approval-needed",
      threadId: "private-thread",
      mode: "code",
      threadTitles: true,
      heldSecrets: { status: "unavailable" },
    });
    for (const policy of [pilot, undefined]) {
      const { transport, send } = setup(policy);
      await transport.send({ destination, message: fallback });
      expect(send).toHaveBeenCalledWith(
        expect.objectContaining({
          message: { type: "alert", alert: expect.objectContaining(REMOTE_PUSH_PLACEHOLDER_ALERT) },
        }),
      );
      if (policy) expect(JSON.stringify(send.mock.calls)).not.toContain("private-thread");
    }
  });
  it("restricts Android on the same host even with forwarding granted", async () => {
    const { transport, send, hand } = setup(pilot, true);
    const android = { ...destination, platform: "android" } as const;
    await transport.send({ destination: { ...android, deviceId: other }, message: test });
    await transport.send({ destination: android, message });
    expect(send).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledWith({
      destination: android,
      message: { type: "alert", alert: expect.objectContaining(genericCopy) },
    });
    expect(hand).not.toHaveBeenCalled();
  });
  it("also denies live activity and revoked delivery on the selected pairing", async () => {
    const { transport, send, hand } = setup(pilot);
    const live = buildLiveStatusPushMessage({
      ...base,
      event: "update",
      staleAt: base.occurredAt,
      counts: { needsYou: 0, failed: 0, working: 0, done: 0 },
      rows: [],
      threadTitles: false,
    });
    await transport.send({ destination, message: live });
    await transport.send({ destination, message, current: () => false });
    expect(send).not.toHaveBeenCalled();
    expect(hand).not.toHaveBeenCalled();
  });
  it("sends no live status to a service chosen after it was written", async () => {
    const { service } = setup();
    let passesService = false;
    const send = vi.fn(async () => ({ kind: "delivered" }) as const);
    const transport = createHubPushDeliveryTransport({
      audience: service.audience,
      direct: {
        providerDelivery: () => "available",
        send,
        liveStatusPassesService: () => passesService,
      },
      handoff: () => ({
        granted: () => true,
        // The person chooses a service while the hub is being asked.
        hand: async () => {
          passesService = true;
          return { status: "unreachable" };
        },
      }),
    });
    const written = buildLiveStatusPushMessage({
      ...base,
      event: "update",
      staleAt: base.occurredAt,
      counts: { needsYou: 0, failed: 0, working: 1, done: 0 },
      rows: [],
      threadTitles: false,
    });
    expect(await transport.send({ destination, message: written })).toMatchObject({
      kind: "failed",
      retryable: true,
    });
    expect(send).not.toHaveBeenCalled();
    // The next one is written for the service, and reaches it.
    expect(await transport.send({ destination, message: written })).toEqual({ kind: "delivered" });
  });
  it("keeps Live Activity channels this host's own: closed to a pilot, never handed to a hub, and always taken back", async () => {
    const channel = {
      id: "Y2hhbm5lbA==",
      environment: "production",
      bundleId: "app.octant.mobile",
    } as const;
    const live = (event: "start" | "update" | "end") =>
      buildLiveStatusPushMessage({
        ...base,
        event,
        staleAt: base.occurredAt,
        counts: { needsYou: 0, failed: 0, working: 1, done: 0 },
        rows: [],
        threadTitles: false,
      });
    const channelsFor = (policy?: unknown) => {
      const { service, hand, dataDirectory } = setup(policy);
      const direct = {
        available: vi.fn(() => true),
        stopped: vi.fn(() => false),
        follows: vi.fn(() => true),
        create: vi.fn(async () => ({ kind: "created", channel }) as const),
        remove: vi.fn(async () => true),
        end: vi.fn(async () => ({ kind: "delivered" }) as const),
        start: vi.fn(async () => ({ kind: "delivered" }) as const),
        broadcast: vi.fn(async () => ({ kind: "delivered" }) as const),
      };
      const transport = createHubPushDeliveryTransport({
        audience: service.audience,
        direct: {
          providerDelivery: () => "available",
          send: async () => ({ kind: "delivered" }),
          liveActivityChannels: direct,
        },
        // The hub grant ticks Push, so an alert would be handed over.
        handoff: () => ({ granted: () => true, hand }),
      });
      return { channels: transport.liveActivityChannels, direct, hand, dataDirectory };
    };

    // A closed audience makes, starts and updates nothing. What an open one
    // left on a phone is still taken back: the card is ended, the channel deleted.
    const closed = { kind: "failed", retryable: false, category: "provider-unavailable" };
    for (const policy of [pilot, { mode: "off" }]) {
      const shut = channelsFor(policy);
      if (shut.channels === undefined) throw new Error("a closed audience still takes back");
      expect(shut.channels.available()).toBe(false);
      expect(shut.channels.stopped()).toBe(true);
      expect(await shut.channels.create()).toEqual(closed);
      expect(await shut.channels.start({ destination, channel, message: live("start") })).toEqual(
        closed,
      );
      expect(await shut.channels.broadcast({ channel, message: live("update") })).toEqual(closed);
      expect(shut.direct.create).not.toHaveBeenCalled();
      expect(shut.direct.start).not.toHaveBeenCalled();
      expect(shut.direct.broadcast).not.toHaveBeenCalled();
      const end = live("end");
      expect(await shut.channels.end({ channel, message: end })).toEqual({ kind: "delivered" });
      expect(shut.direct.end).toHaveBeenCalledExactlyOnceWith({ channel, message: end });
      expect(await shut.channels.remove(channel)).toBe(true);
      expect(shut.direct.remove).toHaveBeenCalledExactlyOnceWith(channel);
      expect(shut.hand).not.toHaveBeenCalled();
    }
    const without = createHubPushDeliveryTransport({
      audience: setup().service.audience,
      direct: { providerDelivery: () => "available", send: async () => ({ kind: "delivered" }) },
      handoff: () => undefined,
    });
    expect(without.liveActivityChannels).toBeUndefined();

    const { channels, direct, hand } = channelsFor();
    if (channels === undefined) throw new Error("an open audience offers channels");
    expect(channels.available()).toBe(true);
    expect(channels.stopped()).toBe(false);
    // The host's own switch still stops it under an open audience.
    direct.stopped.mockReturnValueOnce(true);
    expect(channels.stopped()).toBe(true);
    expect(await channels.create()).toEqual({ kind: "created", channel });
    expect(await channels.start({ destination, channel, message: live("start") })).toEqual({
      kind: "delivered",
    });
    expect(await channels.broadcast({ channel, message: live("update") })).toEqual({
      kind: "delivered",
    });
    expect(await channels.end({ channel, message: live("end") })).toEqual({ kind: "delivered" });
    expect(await channels.remove(channel)).toBe(true);
    expect(direct.start).toHaveBeenCalledOnce();
    expect(direct.broadcast).toHaveBeenCalledOnce();
    expect(direct.end).toHaveBeenCalledOnce();
    expect(hand).not.toHaveBeenCalled();

    // Consent withdrawn while the host waited is the last word before a send.
    const withdrawn = {
      kind: "failed",
      retryable: false,
      category: "destination-without-standing",
    };
    expect(
      await channels.start({ destination, channel, message: live("start"), current: () => false }),
    ).toEqual(withdrawn);
    expect(
      await channels.broadcast({ channel, message: live("update"), current: () => false }),
    ).toEqual(withdrawn);
    expect(direct.start).toHaveBeenCalledOnce();
    expect(direct.broadcast).toHaveBeenCalledOnce();
  });
  it("preserves ordinary delegation and direct fallback when no pilot is configured", async () => {
    const { transport, send, hand } = setup();
    expect(await transport.send({ destination, message })).toEqual({ kind: "delivered" });
    expect(hand).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledOnce();
    const generic = expect.objectContaining({
      message: { type: "alert", alert: expect.objectContaining(genericCopy) },
    });
    expect(send).toHaveBeenCalledWith(generic);
    expect(hand).toHaveBeenCalledWith(generic, undefined);
    const consented = setup(undefined, true);
    await consented.transport.send({ destination, message });
    expect(consented.send).toHaveBeenCalledWith({ destination, message });
  });
  it("keeps a lost handoff reply unconfirmed when the approval has since settled", async () => {
    const { transport, send, hand } = setup();
    let pending = true;
    hand.mockImplementationOnce(async () => {
      pending = false;
      return { status: "unreachable" };
    });
    expect(
      await transport.send({ destination, message, pendingRequest: true, current: () => pending }),
    ).toEqual({ kind: "failed", retryable: false, category: "delivery-unconfirmed" });
    expect(send).not.toHaveBeenCalled();
  });
});
