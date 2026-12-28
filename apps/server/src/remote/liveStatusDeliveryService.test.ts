import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  HOST_PUSH_SENDER_EVENT_NAMES,
  decodeStableHostId,
  type LiveStatusRowState,
  type UtcTimestamp,
} from "@octant/contracts";
import {
  LIVE_STATUS_LIMITS,
  type CheckedPushMessageV2,
} from "@octant/domain/push-notification-policy";
import type {
  LiveActivityChannelRef,
  LiveActivityChannelSendResult,
  LiveActivityChannelTransport,
  PushDeliverySendResult,
  PushDeliveryTransport,
} from "../automation/pushDeliveryTransport";
import {
  LiveStatusDeliveryService,
  type LiveStatusHostSnapshot,
} from "./liveStatusDeliveryService";
import {
  createPushNotificationTokenStore,
  PUSH_REGISTRATIONS_FILE,
  type PushNotificationTokenStore,
} from "./pushNotificationTokenStore";

const hostId = decodeStableHostId("11111111-1111-4111-8111-111111111111");
const deviceId = "22222222-2222-4222-8222-222222222222";

function openStore(dir: string) {
  return createPushNotificationTokenStore({
    dataDirectory: dir,
    journal: {
      append: (_entry, hooks) => {
        hooks?.beforeEvents?.({} as never);
        return { globalSequences: [1], aggregateVersion: 1 } as never;
      },
      aggregateVersions: () => [],
    },
    uuid: () => "00000000-0000-4000-8000-000000000001",
    hostActorId: "host-actor",
  });
}

function makeStore() {
  const dir = mkdtempSync(join(tmpdir(), "octant-live-status-test-"));
  return {
    store: openStore(dir),
    /** The file the store keeps, for a test that sets up what a host finds in it. */
    file: join(dir, PUSH_REGISTRATIONS_FILE),
    /** The same file read again, as a restarted host reads it. */
    reopen: () => openStore(dir),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

function makeRow(
  threadId: string,
  status: LiveStatusRowState,
  extra?: { readonly title?: string; readonly projectName?: string },
) {
  return {
    threadId,
    mode: "code" as const,
    status,
    ...(extra?.title === undefined ? {} : { title: extra.title }),
    ...(extra?.projectName === undefined ? {} : { projectName: extra.projectName }),
    updatedAt: "2026-11-28T12:00:00.000Z" as UtcTimestamp,
  };
}

describe("LiveStatusDeliveryService", () => {
  it("withdraws a delayed live update after the phone replaces its activity token", async () => {
    const { store, cleanup } = makeStore();
    const register = (activityToken: string) =>
      store.registerLiveStatus({
        hostId,
        deviceId,
        platform: "ios",
        activityToken,
        threadTitles: true,
        now: "2026-11-28T12:00:00.000Z",
      });
    register("1122334455667788");
    const admission: Array<boolean | undefined> = [];
    const service = new LiveStatusDeliveryService({
      registrations: store,
      transport: {
        providerDelivery: () => "available",
        send: async ({ current }) => {
          admission.push(current?.());
          register("9988776655443322");
          admission.push(current?.());
          return { kind: "destination-gone" };
        },
      },
      hasStanding: () => true,
      readSnapshot: () => ({
        counts: { needsYou: 1, failed: 0, working: 0, done: 0 },
        rows: [makeRow("active", "approval-needed")],
      }),
      computerLabel: () => "Laptop",
      readHeldSecrets: async () => ({ status: "ready", values: [] }),
      now: Date.now,
    });
    try {
      service.refreshAll();
      await service.flush();
      expect(admission).toEqual([true, false]);
      expect(store.getLiveStatus({ hostId, deviceId })?.activityToken).toBe("9988776655443322");
    } finally {
      service.stop();
      cleanup();
    }
  });

  it("drops planted active and remembered secrets from live-status payloads and fails closed when keyring is unreadable", async () => {
    const { store, cleanup } = makeStore();
    try {
      const sent: Array<{
        readonly platform: string;
        readonly token: string;
        readonly message: CheckedPushMessageV2;
      }> = [];
      const transport: PushDeliveryTransport = {
        providerDelivery: () => "available",
        send: async ({ destination, message }) => {
          sent.push({ platform: destination.platform, token: destination.token, message });
          return { kind: "delivered" };
        },
      };

      const activeSecret = "super-secret-live-token-998877";
      const rememberedSecret = "remembered-pasted-password-443322";
      let heldSecrets:
        | { readonly status: "ready"; readonly values: ReadonlyArray<string> }
        | { readonly status: "unavailable" } = {
        status: "ready",
        values: [activeSecret, rememberedSecret],
      };

      let nowMs = Date.parse("2026-11-28T12:00:00.000Z");
      store.registerLiveStatus({
        hostId,
        deviceId,
        platform: "ios",
        activityToken: "aabbccdd11223344",
        threadTitles: true,
        now: new Date(nowMs).toISOString(),
      });

      const snapshot: LiveStatusHostSnapshot = {
        counts: { needsYou: 1, failed: 0, working: 1, done: 0 },
        rows: [
          makeRow("t-1", "approval-needed", {
            title: `Deploy ${activeSecret}`,
            projectName: `Proj ${rememberedSecret}`,
          }),
          makeRow("t-2", "working", {
            title: "Safe build title",
            projectName: "Octant",
          }),
        ],
      };

      const service = new LiveStatusDeliveryService({
        registrations: store,
        transport,
        hasStanding: () => true,
        readSnapshot: () => snapshot,
        computerLabel: () => `Studio ${activeSecret}`,
        readHeldSecrets: async () => heldSecrets,
        now: () => nowMs,
      });

      service.refreshAll();
      await service.flush();

      expect(sent).toHaveLength(1);
      const first = sent[0]!.message;
      expect(first.type).toBe("live-status");
      if (first.type !== "live-status") throw new Error("expected live-status");
      const serialized = JSON.stringify(first);
      expect(serialized).not.toContain(activeSecret);
      expect(serialized).not.toContain(rememberedSecret);
      expect(first.liveStatus.computerName).toBe("your paired computer");
      expect(first.liveStatus.rows[0]?.title).toBeUndefined();
      expect(first.liveStatus.rows[0]?.projectName).toBeUndefined();
      expect(first.liveStatus.rows[1]?.title).toBe("Safe build title");
      expect(first.liveStatus.rows[1]?.projectName).toBe("Octant");

      // Unreadable keyring fails closed: generic computer name, all titles/projects omitted.
      heldSecrets = { status: "unavailable" };
      nowMs += 60_000;
      service.refreshDevice({ hostId, deviceId, forceRedraw: true });
      await service.flush();

      expect(sent).toHaveLength(2);
      const second = sent[1]!.message;
      if (second.type !== "live-status") throw new Error("expected live-status");
      expect(second.liveStatus.computerName).toBe("your paired computer");
      expect(
        second.liveStatus.rows.every(
          (row) => row.title === undefined && row.projectName === undefined,
        ),
      ).toBe(true);
      service.stop();
    } finally {
      cleanup();
    }
  });

  it("enforces identical-state skip, priority-10 hourly cap (12/hr), priority-5 30s spacing, 8m working refresh, 7h45m end, and revoke end", async () => {
    const { store, cleanup } = makeStore();
    try {
      const sent: Array<CheckedPushMessageV2> = [];
      const transport: PushDeliveryTransport = {
        providerDelivery: () => "available",
        send: async ({ message }) => {
          sent.push(message);
          return { kind: "delivered" };
        },
      };

      let nowMs = Date.parse("2026-11-28T12:00:00.000Z");
      let snapshot: LiveStatusHostSnapshot = {
        counts: { needsYou: 0, failed: 0, working: 1, done: 0 },
        rows: [makeRow("t-work", "working", { title: "Work 1" })],
      };

      store.registerLiveStatus({
        hostId,
        deviceId,
        platform: "ios",
        activityToken: "1122334455667788",
        threadTitles: false,
        now: new Date(nowMs).toISOString(),
      });

      const service = new LiveStatusDeliveryService({
        registrations: store,
        transport,
        hasStanding: () => true,
        readSnapshot: () => snapshot,
        computerLabel: () => "Studio Mac",
        readHeldSecrets: async () => ({ status: "ready", values: [] }),
        now: () => nowMs,
      });

      // 1. Initial working update sends at normal priority, with titles omitted (threadTitles: false).
      service.refreshAll();
      await service.flush();
      expect(sent).toHaveLength(1);
      expect(sent[0]?.type === "live-status" && sent[0].liveStatus.urgency).toBe("normal");
      expect(sent[0]?.type === "live-status" && sent[0].liveStatus.rows[0]?.title).toBeUndefined();

      // 2. Identical state 10s later is skipped.
      nowMs += 10_000;
      service.refreshAll();
      await service.flush();
      expect(sent).toHaveLength(1);

      // 3. Different working state 10s later (only 20s since last send) is deferred by 30s normal spacing.
      nowMs += 10_000;
      snapshot = {
        counts: { needsYou: 0, failed: 0, working: 2, done: 0 },
        rows: [makeRow("t-work", "working"), makeRow("t-work-2", "working")],
      };
      service.refreshAll();
      await service.flush();
      expect(sent).toHaveLength(1);

      // 4. Urgent state (approval-needed) sends at priority 10 immediately (even within 30s).
      nowMs += 1_000;
      for (let i = 0; i < 12; i += 1) {
        snapshot = {
          counts: { needsYou: i + 1, failed: 0, working: 0, done: 0 },
          rows: [makeRow(`t-urgent-${i}`, "approval-needed")],
        };
        nowMs += 1_000;
        service.refreshAll();
        await service.flush();
      }
      // 1 initial + 12 urgent priority-10 sends = 13.
      expect(sent).toHaveLength(13);
      expect(
        sent.slice(1).every((m) => m.type === "live-status" && m.liveStatus.urgency === "high"),
      ).toBe(true);

      // 13th urgent update inside the same hour is capped (deferred inside 30s, then sent at normal priority).
      snapshot = {
        counts: { needsYou: 99, failed: 0, working: 0, done: 0 },
        rows: [makeRow("t-urgent-13", "approval-needed")],
      };
      nowMs += 1_000;
      service.refreshAll();
      await service.flush();
      expect(sent).toHaveLength(13);

      nowMs += LIVE_STATUS_LIMITS.normalMinIntervalMs;
      service.refreshAll();
      await service.flush();
      expect(sent).toHaveLength(14);
      expect(sent[13]?.type === "live-status" && sent[13].liveStatus.urgency).toBe("normal");

      // 5. Working refresh at 8 minutes refreshes identical working state so stale deadline resets.
      nowMs += LIVE_STATUS_LIMITS.normalMinIntervalMs;
      snapshot = {
        counts: { needsYou: 0, failed: 0, working: 1, done: 0 },
        rows: [makeRow("t-long", "working")],
      };
      service.refreshAll();
      await service.flush();
      expect(sent).toHaveLength(15);

      nowMs += LIVE_STATUS_LIMITS.workingRefreshAfterMs;
      service.refreshAll();
      await service.flush();
      expect(sent).toHaveLength(16);

      // 6. Revoke ends the Live Activity best-effort and clearing deletes every token.
      service.endDeviceBestEffort({ hostId, deviceId });
      await vi.waitFor(() => expect(sent).toHaveLength(17));
      const endMsg = sent[16];
      expect(endMsg?.type === "live-status" && endMsg.liveStatus.event).toBe("end");

      store.clear({
        hostId,
        deviceId,
        reason: "device-revoked",
        now: new Date(nowMs).toISOString(),
      });
      expect(store.getLiveStatus({ hostId, deviceId })).toBeUndefined();
      expect(store.listLiveStatusDestinations()).toHaveLength(0);

      // 7. Activity exceeding 7h 45m sends `end`.
      store.registerLiveStatus({
        hostId,
        deviceId,
        platform: "ios",
        activityToken: "9988776655443322",
        now: new Date(nowMs).toISOString(),
      });
      service.refreshAll();
      await service.flush();
      expect(sent).toHaveLength(18);
      nowMs += LIVE_STATUS_LIMITS.maxActivityDurationMs;
      service.refreshAll();
      await service.flush();
      expect(sent).toHaveLength(19);
      expect(sent[18]?.type === "live-status" && sent[18].liveStatus.event).toBe("end");

      service.stop();
    } finally {
      cleanup();
    }
  });

  it("anchors the 8-minute working refresh to the last delivery so skipped updates at minute 7 still refresh at minute 8", async () => {
    vi.useFakeTimers();
    const { store, cleanup } = makeStore();
    try {
      const sent: Array<CheckedPushMessageV2> = [];
      const transport: PushDeliveryTransport = {
        providerDelivery: () => "available",
        send: async ({ message }) => {
          sent.push(message);
          return { kind: "delivered" };
        },
      };

      const startMs = Date.parse("2026-11-28T12:00:00.000Z");
      vi.setSystemTime(startMs);
      const snapshot: LiveStatusHostSnapshot = {
        counts: { needsYou: 0, failed: 0, working: 1, done: 0 },
        rows: [makeRow("t-anchor", "working")],
      };

      store.registerLiveStatus({
        hostId,
        deviceId,
        platform: "ios",
        activityToken: "abcdef0123456789",
        threadTitles: false,
        now: new Date(startMs).toISOString(),
      });

      const service = new LiveStatusDeliveryService({
        registrations: store,
        transport,
        hasStanding: () => true,
        readSnapshot: () => snapshot,
        computerLabel: () => "Studio Mac",
        readHeldSecrets: async () => ({ status: "ready", values: [] }),
        now: () => Date.now(),
      });

      // t = 0m: initial working delivery sends and schedules the 8-minute refresh.
      service.refreshAll();
      await service.flush();
      expect(sent).toHaveLength(1);

      // t = 7m: an unchanged journal event is skipped and must preserve the 8-minute deadline.
      await vi.advanceTimersByTimeAsync(7 * 60_000);
      service.refreshAll();
      await service.flush();
      expect(sent).toHaveLength(1);

      // t = 8m (only 1 minute later, before the 10-minute stale deadline): the anchored timer fires!
      await vi.advanceTimersByTimeAsync(60_000);
      await service.flush();
      expect(sent).toHaveLength(2);

      service.stop();
    } finally {
      vi.useRealTimers();
      cleanup();
    }
  });

  it("coalesces bursts of refreshAll calls and ignores non-state code operation delta events", async () => {
    const { store, cleanup } = makeStore();
    try {
      let reads = 0;
      const transport: PushDeliveryTransport = {
        providerDelivery: () => "available",
        send: async () => ({ kind: "delivered" }),
      };

      store.registerLiveStatus({
        hostId,
        deviceId,
        platform: "ios",
        activityToken: "abcdef0123456789",
        threadTitles: false,
        now: "2026-11-28T12:00:00.000Z",
      });

      const service = new LiveStatusDeliveryService({
        registrations: store,
        transport,
        hasStanding: () => true,
        readSnapshot: () => {
          reads += 1;
          return {
            counts: { needsYou: 0, failed: 0, working: 1, done: 0 },
            rows: [makeRow("t-burst", "working")],
          };
        },
        computerLabel: () => "Studio Mac",
        readHeldSecrets: async () => ({ status: "ready", values: [] }),
        now: () => Date.parse("2026-11-28T12:00:00.000Z"),
      });

      service.onCommittedAppend({
        events: [
          {
            eventName: "thread.checkout.operation-event-recorded@1",
            payload: { event: { kind: "assistant-delta" } },
          },
        ],
      });
      await service.flush();
      expect(reads).toBe(0);

      for (let i = 0; i < 50; i += 1) service.refreshAll();
      await service.flush();
      expect(reads).toBe(1);
      service.stop();
    } finally {
      cleanup();
    }
  });
});

describe("a Live Activity the computer starts by push", () => {
  const startToken = "c".repeat(64);
  const activityToken = "a".repeat(64);
  const device = { hostId, deviceId };
  const startMs = Date.parse("2026-12-20T08:00:00.000Z");
  const counts = (needsYou: number, working: number, done = 0, failed = 0) => ({
    needsYou,
    failed,
    working,
    done,
  });
  const nothing: LiveStatusHostSnapshot = { counts: counts(0, 0), rows: [] };
  const working = (threads = 1): LiveStatusHostSnapshot => ({
    counts: counts(0, threads),
    rows: Array.from({ length: threads }, (_, index) => makeRow(`t-work-${index}`, "working")),
  });
  const waiting: LiveStatusHostSnapshot = {
    counts: counts(1, 0),
    rows: [makeRow("t-wait", "needs-input")],
  };
  const finished: LiveStatusHostSnapshot = {
    counts: counts(0, 0, 1),
    rows: [makeRow("t-work-0", "done")],
  };
  const failedRun: LiveStatusHostSnapshot = {
    counts: counts(0, 0, 0, 1),
    rows: [makeRow("t-work-0", "failed")],
  };
  const channelNamed = (number: number): LiveActivityChannelRef => ({
    id: `channel-${number}`,
    environment: "production",
    bundleId: "app.octant.mobile",
  });
  const eventOf = (message: CheckedPushMessageV2) =>
    message.type === "live-status" ? message.liveStatus.event : "alert";

  /**
   * A host with an Apple key, whose calls to Apple are written down in order.
   * With `clock` the host reads that clock, so a test's fake timers move it.
   */
  function setup(options: { readonly channels?: boolean; readonly clock?: () => number } = {}) {
    const files = makeStore();
    const calls: Array<string> = [];
    const messages: Array<CheckedPushMessageV2> = [];
    const errors: Array<string> = [];
    const world = {
      nowMs: startMs,
      snapshot: nothing,
      available: true,
      /** Phone notifications switched off, or an audience that is closed. */
      stopped: false,
      /** What the transport says of sending at all; a host with no key says unavailable. */
      provider: "available" as "available" | "unavailable",
      standing: true,
      /** Whether the way out is a notification service, which learns what it carries. */
      throughService: false,
      removable: true,
      end: undefined as undefined | (() => LiveActivityChannelSendResult),
      create: undefined as
        | undefined
        | (() => Awaited<ReturnType<LiveActivityChannelTransport["create"]>>),
      start: undefined as undefined | (() => LiveActivityChannelSendResult),
      broadcast: undefined as undefined | (() => LiveActivityChannelSendResult),
      send: undefined as undefined | (() => PushDeliverySendResult),
    };
    const nowMs = () => options.clock?.() ?? world.nowMs;
    let made = 0;
    const liveActivityChannels: LiveActivityChannelTransport = {
      available: () => world.available && !world.stopped,
      stopped: () => world.stopped,
      follows: () => true,
      create: async () => {
        calls.push("create");
        if (world.create !== undefined) return world.create();
        made += 1;
        return { kind: "created", channel: channelNamed(made) };
      },
      remove: async (channel) => {
        calls.push(`remove ${channel.id}`);
        return world.removable;
      },
      end: async ({ channel, message }) => {
        calls.push(`end ${channel.id}`);
        messages.push(message);
        return world.end?.() ?? { kind: "delivered" };
      },
      start: async ({ destination, channel, message }) => {
        calls.push(`start ${channel.id} ${eventOf(message)} to ${destination.token}`);
        messages.push(message);
        return world.start?.() ?? { kind: "delivered" };
      },
      broadcast: async ({ channel, message }) => {
        calls.push(`broadcast ${channel.id} ${eventOf(message)}`);
        messages.push(message);
        return world.broadcast?.() ?? { kind: "delivered" };
      },
    };
    const transport: PushDeliveryTransport = {
      liveStatusPassesService: () => world.throughService,
      providerDelivery: () => (world.stopped ? "unavailable" : world.provider),
      send: async ({ destination, message }) => {
        calls.push(`send ${eventOf(message)} to ${destination.token}`);
        messages.push(message);
        return world.send?.() ?? { kind: "delivered" };
      },
      ...(options.channels === false ? {} : { liveActivityChannels }),
    };
    const serve = (registrations: PushNotificationTokenStore) =>
      new LiveStatusDeliveryService({
        registrations,
        transport,
        hasStanding: () => world.standing,
        readSnapshot: () => world.snapshot,
        computerLabel: () => "Studio Mac",
        readHeldSecrets: async () => ({ status: "ready", values: [] }),
        now: nowMs,
        onError: (message) => errors.push(message),
      });
    const services = [serve(files.store)];
    /** Runs everything queued, including the refresh a delivery asks for after itself. */
    const settle = async (service = services[0]!) => {
      for (let round = 0; round < 6; round += 1) await service.flush();
    };
    return {
      store: files.store,
      file: files.file,
      reopen: files.reopen,
      service: services[0]!,
      serve: (registrations: PushNotificationTokenStore) => {
        const next = serve(registrations);
        services.push(next);
        return next;
      },
      world,
      calls,
      messages,
      errors,
      settle,
      /** The phone registers and the host settles who starts its card, as the route does. */
      register: async (
        tokens: { readonly activityToken?: string; readonly pushToStartToken?: string } = {
          pushToStartToken: startToken,
        },
      ) => {
        files.store.registerLiveStatus({
          ...device,
          platform: "ios",
          ...tokens,
          now: new Date(nowMs()).toISOString(),
        });
        const starts = await services[0]!.prepareStartByPush(device);
        services[0]!.refreshDevice(device);
        await settle();
        return starts;
      },
      /** A thread event on the computer after `afterMs` more have passed. */
      change: async (snapshot: LiveStatusHostSnapshot, afterMs = 0, service = services[0]!) => {
        world.nowMs += afterMs;
        world.snapshot = snapshot;
        service.refreshAll();
        await settle(service);
      },
      /** The person turns notifications on for this computer on the phone. */
      turnOn: async () => {
        files.store.register({
          ...device,
          platform: "ios",
          token: "f".repeat(64),
          preferences: {
            approvalNeeded: true,
            waiting: true,
            completion: true,
            failure: true,
            threadTitles: false,
          },
          now: new Date(nowMs()).toISOString(),
        });
        services[0]!.refreshDevice({ ...device, forceRedraw: true });
        await settle();
      },
      record: () => files.store.getLiveStatus(device),
      retired: () => files.store.listRetiredLiveStatusChannels(),
      nowMs,
      close: () => {
        for (const service of services) service.stop();
        files.cleanup();
      },
    };
  }

  const start = (channel = 1, token = startToken) => `start channel-${channel} start to ${token}`;
  const update = (channel = 1) => `broadcast channel-${channel} update`;
  const end = (channel = 1) => `end channel-${channel}`;
  const iso = (ms: number) => new Date(ms).toISOString();
  /**
   * How long after its start was sent a card can be on a phone: Apple holds the
   * start until its state is out of date, and iOS ends a Live Activity itself
   * eight hours after it started.
   */
  const cardReachMs = LIVE_STATUS_LIMITS.staleAfterMs + 8 * 60 * 60_000;
  /**
   * How long after its start was sent a card can still appear on a phone: the
   * ten minutes Apple holds the start, and a moment to follow the channel.
   */
  const startReachMs = LIVE_STATUS_LIMITS.staleAfterMs + 60_000;
  const retiredChannel = (number: number, cardStartedAtMs?: number) => ({
    channel: channelNamed(number),
    hostId: String(hostId),
    ...(cardStartedAtMs === undefined ? {} : { cardStartedAt: iso(cardStartedAtMs) }),
  });

  it("starts the card with Octant closed, follows it on its channel and ends it once work has rested", async () => {
    const host = setup();
    try {
      expect(await host.register()).toBe(true);
      expect(host.calls).toEqual(["create"]);
      expect(host.record()).toMatchObject({
        startsByPush: true,
        broadcastChannel: channelNamed(1),
      });

      // Nothing is running, so no card. A finished or failed run alone starts none.
      await host.change(nothing);
      await host.change(finished);
      await host.change(failedRun);
      expect(host.calls).toEqual(["create"]);

      await host.change(working(1));
      expect(host.calls).toEqual(["create", start()]);
      const first = host.messages.at(-1);
      expect(first?.type === "live-status" && first.liveStatus).toMatchObject({
        event: "start",
        computerName: "Studio Mac",
        counts: counts(0, 1),
      });
      expect(host.record()?.remoteActivityStartedAt).toBe(new Date(startMs).toISOString());

      // The state it started with is not sent again; a new one goes to the channel.
      await host.change(working(1), 5_000);
      expect(host.calls).toHaveLength(2);
      await host.change(working(2), 30_000);
      expect(host.calls.at(-1)).toBe(update());
      await host.change(waiting, 1_000);
      expect(host.calls.at(-1)).toBe(update());
      const urgent = host.messages.at(-1);
      expect(urgent?.type === "live-status" && urgent.liveStatus.urgency).toBe("high");

      // The work is done: the card says so, and goes after 15 quiet minutes.
      await host.change(finished, 60_000);
      expect(host.calls.at(-1)).toBe(update());
      await host.change(finished, LIVE_STATUS_LIMITS.idleEndAfterMs - 1);
      expect(host.calls.at(-1)).toBe(update());
      await host.change(finished, 1);
      expect(host.calls.at(-1)).toBe(end());
      expect(host.record()?.remoteActivityStartedAt).toBeUndefined();
      // The channel went with its card. It is kept, not deleted, while that
      // card could still be on a phone that was out of reach.
      expect(host.record()?.broadcastChannel).toBeUndefined();
      expect(host.retired()).toEqual([retiredChannel(1, startMs)]);

      // The next work gets the next card, on a channel of its own, so the end
      // Apple keeps for the last card cannot reach it.
      await host.change(finished, 60_000);
      expect(host.calls.at(-1)).toBe(end());
      await host.change(working(1));
      expect(host.calls.slice(-2)).toEqual(["create", start(2)]);
      expect(host.record()?.broadcastChannel).toEqual(channelNamed(2));
      // Only the start goes to the phone's token; nothing else was sent to one.
      expect(host.calls.filter((call) => call.startsWith("send"))).toEqual([]);
      expect(host.calls.filter((call) => call.startsWith("remove"))).toEqual([]);
      expect(host.errors).toEqual([]);
    } finally {
      host.close();
    }
  });

  it("ends an idle card on its own clock and keeps a standing wait from going out of date", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(startMs);
    const host = setup({ clock: Date.now });
    try {
      await host.register();
      await host.change(waiting);
      expect(host.calls).toEqual(["create", start()]);

      // Nothing changes on the computer. The wait is refreshed before its
      // ten-minute deadline, quietly.
      await vi.advanceTimersByTimeAsync(LIVE_STATUS_LIMITS.workingRefreshAfterMs);
      await host.settle();
      expect(host.calls).toEqual(["create", start(), update()]);
      const refresh = host.messages.at(-1);
      expect(refresh?.type === "live-status" && refresh.liveStatus.urgency).toBe("normal");

      // The person answers; nothing is left. With no further event the card
      // is ended 15 minutes later.
      await host.change(nothing);
      expect(host.calls.at(-1)).toBe(update());
      await vi.advanceTimersByTimeAsync(LIVE_STATUS_LIMITS.idleEndAfterMs - 1_000);
      await host.settle();
      expect(host.calls.at(-1)).toBe(update());
      await vi.advanceTimersByTimeAsync(1_000);
      await host.settle();
      expect(host.calls.at(-1)).toBe(end());
      expect(host.calls).toHaveLength(5);

      // Work that returns inside the quiet time keeps the one card.
      await host.change(working(1));
      await vi.advanceTimersByTimeAsync(60_000);
      await host.change(finished);
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      await host.change(working(2));
      await vi.advanceTimersByTimeAsync(LIVE_STATUS_LIMITS.idleEndAfterMs);
      await host.settle();
      expect(host.calls.slice(5)).toEqual(["create", start(2), update(2), update(2), update(2)]);
    } finally {
      host.close();
      vi.useRealTimers();
    }
  });

  it("says it starts the card only where it can", async () => {
    const cannot = async (
      arrange: (host: ReturnType<typeof setup>) => void,
      tokens?: { readonly activityToken?: string; readonly pushToStartToken?: string },
      options?: { readonly channels?: boolean },
    ) => {
      const host = setup(options);
      try {
        arrange(host);
        const starts = await host.register(tokens);
        await host.change(working(1));
        return { starts, calls: host.calls, errors: host.errors, record: host.record() };
      } finally {
        host.close();
      }
    };

    // A phone that sent no push-to-start token starts its own card.
    const own = await cannot((host) => (host.world.snapshot = working(1)), { activityToken });
    expect(own.starts).toBe(false);
    expect(own.calls).toEqual([`send update to ${activityToken}`]);

    // A transport with no channels, or no Apple key to make one with.
    expect((await cannot(() => undefined, undefined, { channels: false })).starts).toBe(false);
    const keyless = await cannot((host) => (host.world.available = false));
    expect([keyless.starts, keyless.calls]).toEqual([false, []]);

    // Apple refuses the channel: the reason word is reported, and the phone is told the truth.
    const refused = await cannot(
      (host) =>
        (host.world.create = () => ({
          kind: "failed",
          retryable: false,
          category: "apns-broadcast-not-enabled",
        })),
    );
    expect(refused.starts).toBe(false);
    expect(refused.calls).toEqual(["create"]);
    expect(refused.errors).toEqual([
      "Live Activities cannot start by push yet (apns-broadcast-not-enabled).",
    ]);
    expect(refused.record?.startsByPush).toBeUndefined();
    expect(refused.record?.broadcastChannel).toBeUndefined();

    // A device with no standing is promised nothing.
    const revoked = await cannot((host) => (host.world.standing = false));
    expect([revoked.starts, revoked.calls]).toEqual([false, []]);

    const host = setup();
    try {
      expect(await host.service.prepareStartByPush(device)).toBe(false);
      host.store.registerLiveStatus({
        ...device,
        platform: "android",
        channelId: "octant-live-status",
        now: new Date(startMs).toISOString(),
      });
      expect(await host.service.prepareStartByPush(device)).toBe(false);
      expect(host.calls).toEqual([]);
    } finally {
      host.close();
    }
  });

  it("tells a notification service nothing of a phone before its person turned notifications on", async () => {
    const host = setup();
    try {
      host.world.throughService = true;
      // The phone follows live status by itself, and nobody was asked yet.
      expect(await host.register()).toBe(false);
      await host.change(working(1));
      await host.change(waiting, 60_000);
      // Its own card, on its screen while Octant is open, is not followed either.
      expect(await host.register({ activityToken, pushToStartToken: startToken })).toBe(false);
      await host.change(working(2), 60_000);
      host.service.endPhoneStartedActivity({ ...device, token: activityToken });
      host.service.endDeviceBestEffort(device);
      await host.settle();
      expect(host.calls).toEqual([]);
      expect(host.service.waitsForPerson(device)).toBe(true);

      // Once they are on, the phone registers again and the card starts.
      await host.turnOn();
      expect(host.service.waitsForPerson(device)).toBe(false);
      expect(await host.register()).toBe(true);
      expect(host.calls.at(-1)).toBe(start(1));
    } finally {
      host.close();
    }
  });

  it("takes back a card it started itself when the way out becomes a service nobody let it use", async () => {
    const host = setup();
    try {
      expect(await host.register()).toBe(true);
      await host.change(working(1));
      expect(host.calls).toEqual(["create", start()]);

      host.world.throughService = true;
      await host.change(working(2), 60_000);
      expect(host.calls.slice(2)).toEqual([end()]);
      await host.change(working(3), 60_000);
      expect(host.calls.slice(2).filter((call) => call !== end())).toEqual([]);
      expect(host.record()?.remoteActivityStartedAt).toBeUndefined();
    } finally {
      host.close();
    }
  });

  it("stops starting the card once it no longer can, and ends the one it started", async () => {
    const host = setup();
    try {
      await host.register();
      await host.change(working(1));
      expect(host.calls).toEqual(["create", start()]);

      // The Apple key is gone. The phone asks again and is told the host
      // does not start its card now; the one it started is ended at once.
      host.world.available = false;
      expect(await host.service.prepareStartByPush(device)).toBe(false);
      await host.settle();
      expect(host.record()?.startsByPush).toBe(false);
      expect(host.calls).toEqual(["create", start(), end()]);
      expect(host.record()?.remoteActivityStartedAt).toBeUndefined();
      expect(host.record()?.broadcastChannel).toBeUndefined();
      await host.change(working(2), 60_000);
      await host.change(working(3), 60_000);
      expect(host.calls).toHaveLength(3);

      // The key returns: the work at hand gets its card, on a new channel.
      host.world.available = true;
      expect(await host.service.prepareStartByPush(device)).toBe(true);
      await host.settle();
      expect(host.calls.slice(3)).toEqual(["create", start(2)]);
      // Asking again changes nothing.
      expect(await host.service.prepareStartByPush(device)).toBe(true);
      await host.settle();
      expect(host.calls).toHaveLength(5);
    } finally {
      host.close();
    }
  });

  it("starts the next card when the work outlasts one, and picks a card up after a restart", async () => {
    const host = setup();
    try {
      await host.register();
      await host.change(working(1));
      const startedAt = host.record()?.remoteActivityStartedAt;
      expect(startedAt).toBe(new Date(startMs).toISOString());

      // The host restarts with the card still on the phone.
      host.service.stop();
      const restarted = host.serve(host.reopen());
      await host.change(working(2), 5 * 60_000, restarted);
      expect(host.calls).toEqual(["create", start(), update()]);

      // Its 7 hours 45 minutes count from the start it remembers.
      await host.change(
        working(3),
        LIVE_STATUS_LIMITS.maxActivityDurationMs - 5 * 60_000 - 1,
        restarted,
      );
      expect(host.calls.at(-1)).toBe(update());
      await host.change(working(3), 1, restarted);
      expect(host.calls.slice(-3)).toEqual([end(), "create", start(2)]);
      const reopened = host.reopen().getLiveStatus(device);
      expect(reopened?.remoteActivityStartedAt).toBe(new Date(host.nowMs()).toISOString());
      expect(reopened?.remoteActivityStartedAt).not.toBe(startedAt);
      restarted.stop();
    } finally {
      host.close();
    }
  });

  it("makes a new channel and card when Apple no longer knows the channel", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(startMs);
    const host = setup({ clock: Date.now });
    try {
      await host.register();
      await host.change(working(1));
      host.world.broadcast = () => ({ kind: "channel-gone" });
      host.world.end = () => ({ kind: "channel-gone" });
      await vi.advanceTimersByTimeAsync(30_000);
      await host.change(working(2));
      // The card that followed it cannot be reached; both are forgotten. The
      // card's end is still offered, and the channel Apple reports gone is
      // deleted in the same round.
      expect(host.calls).toEqual(["create", start(), update(), end(), "remove channel-1"]);
      expect(host.record()?.broadcastChannel).toBeUndefined();
      expect(host.record()?.remoteActivityStartedAt).toBeUndefined();
      expect(host.store.listRetiredLiveStatusChannels()).toEqual([]);

      // The new card waits for the start limit: one a minute.
      host.world.broadcast = undefined;
      host.world.end = undefined;
      await vi.advanceTimersByTimeAsync(29_000);
      await host.settle();
      expect(host.calls).toHaveLength(5);
      await vi.advanceTimersByTimeAsync(1_000);
      await host.settle();
      expect(host.calls.slice(5)).toEqual(["create", start(2)]);
      expect(host.record()).toMatchObject({
        broadcastChannel: channelNamed(2),
        remoteActivityStartedAt: new Date(startMs + 60_000).toISOString(),
      });
    } finally {
      host.close();
      vi.useRealTimers();
    }
  });

  it("still ends a card whose channel takes no more updates, where the channel was made", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(startMs);
    const host = setup({ clock: Date.now });
    const onFirst = () => host.calls.filter((call) => / channel-1( |$)/.test(call));
    try {
      await host.register();
      await host.change(working(1));
      // The channel takes no more updates, as when Development build changed
      // under it, while Apple still takes the card's end where it was made.
      host.world.broadcast = () => ({ kind: "channel-gone" });
      await vi.advanceTimersByTimeAsync(30_000);
      await host.change(working(2));
      expect(host.calls).toEqual(["create", start(), update(), end()]);
      expect(host.record()?.broadcastChannel).toBeUndefined();
      expect(host.retired()).toEqual([retiredChannel(1, startMs)]);

      // The next card starts on a channel of its own once the start limit allows.
      host.world.broadcast = undefined;
      await vi.advanceTimersByTimeAsync(30_000);
      await host.settle();
      expect(host.calls.slice(4)).toEqual(["create", start(2)]);

      // The first card's end goes once more when its start can no longer be on
      // its way, and its channel is kept while that card can be on a phone.
      await vi.advanceTimersByTimeAsync(startReachMs - 60_000);
      await host.settle();
      expect(onFirst()).toEqual([start(), update(), end(), end()]);
      expect(host.retired()).toEqual([retiredChannel(1, startMs)]);
    } finally {
      host.close();
      vi.useRealTimers();
    }
  });

  it("tries a refused start again inside the start limits and gives up a spent start token", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(startMs);
    const host = setup({ clock: Date.now });
    try {
      await host.register();
      host.world.start = () => ({ kind: "failed", retryable: true, category: "platform-failed" });
      await host.change(working(1));
      const starts = () => host.calls.filter((call) => call.startsWith("start")).length;
      expect(starts()).toBe(1);
      expect(host.record()?.remoteActivityStartedAt).toBeUndefined();

      // One a minute, six an hour, however often the computer's state changes.
      for (let second = 0; second < 59; second += 1) {
        await vi.advanceTimersByTimeAsync(1_000);
        await host.change(working(1 + (second % 2)));
      }
      expect(starts()).toBe(1);
      await vi.advanceTimersByTimeAsync(1_000);
      await host.settle();
      expect(starts()).toBe(2);
      await vi.advanceTimersByTimeAsync(58 * 60_000);
      await host.settle();
      expect(starts()).toBe(6);
      await vi.advanceTimersByTimeAsync(60_000);
      await host.settle();
      expect(starts()).toBe(7);

      // Apple says the push-to-start token is spent: the host stops, until
      // the phone sends a new one.
      host.world.start = () => ({ kind: "destination-gone" });
      await vi.advanceTimersByTimeAsync(60 * 60_000);
      await host.settle();
      const spent = starts();
      expect(host.record()?.pushToStartToken).toBeUndefined();
      expect(host.record()?.startsByPush).toBe(false);
      await vi.advanceTimersByTimeAsync(60 * 60_000);
      await host.change(working(2));
      expect(starts()).toBe(spent);

      host.world.start = undefined;
      const fresh = "d".repeat(64);
      expect(await host.register({ pushToStartToken: fresh })).toBe(true);
      expect(host.calls.at(-1)).toBe(start(1, fresh));
      expect(host.calls.filter((call) => call === "create")).toHaveLength(1);
    } finally {
      host.close();
      vi.useRealTimers();
    }
  });

  it("follows a card the phone started itself, and starts the next one by push", async () => {
    const host = setup();
    try {
      // The phone reports its own card and a push-to-start token.
      host.world.snapshot = working(1);
      expect(await host.register({ activityToken, pushToStartToken: startToken })).toBe(true);
      expect(host.calls).toEqual(["create", `send update to ${activityToken}`]);

      // Idle: its own card is ended at its token, which dies with it.
      await host.change(finished, 60_000);
      await host.change(finished, LIVE_STATUS_LIMITS.idleEndAfterMs);
      expect(host.calls.slice(2)).toEqual([
        `send update to ${activityToken}`,
        `send end to ${activityToken}`,
      ]);
      expect(host.record()?.activityToken).toBeUndefined();
      expect(host.record()?.pushToStartToken).toBe(startToken);

      await host.change(working(1), 60_000);
      expect(host.calls.slice(4)).toEqual([start()]);
    } finally {
      host.close();
    }
  });

  it("leaves a card the person swiped away dismissed until the work has rested", async () => {
    const host = setup();
    try {
      host.world.snapshot = working(1);
      await host.register({ activityToken, pushToStartToken: startToken });
      // Apple answers that the phone's own card is gone.
      host.world.send = () => ({ kind: "destination-gone" });
      await host.change(working(2), 60_000);
      expect(host.calls).toEqual([
        "create",
        `send update to ${activityToken}`,
        `send update to ${activityToken}`,
      ]);
      expect(host.record()?.activityToken).toBeUndefined();
      expect(host.record()?.pushToStartToken).toBe(startToken);

      // The same work goes on: no card comes back.
      await host.change(working(3), 60_000);
      await host.change(waiting, 60_000);
      expect(host.calls).toHaveLength(3);

      // It rests, and the next work starts a card again.
      await host.change(finished, 60_000);
      await host.change(working(1), 60_000);
      expect(host.calls.slice(3)).toEqual([start()]);
    } finally {
      host.close();
    }
  });

  it("ends its own card when the phone reports one of its own, so one card shows", async () => {
    const host = setup();
    try {
      await host.register();
      await host.change(working(1));
      expect(host.calls).toEqual(["create", start()]);

      await host.register({ activityToken, pushToStartToken: startToken });
      expect(host.calls.slice(2)).toEqual([end(), `send update to ${activityToken}`]);
      expect(host.record()?.remoteActivityStartedAt).toBeUndefined();

      // A card the phone stops reporting is ended at its token, as the route asks.
      host.service.endPhoneStartedActivity({ ...device, token: activityToken });
      await host.settle();
      expect(host.calls.at(-1)).toBe(`send end to ${activityToken}`);
      host.world.standing = false;
      host.service.endPhoneStartedActivity({ ...device, token: activityToken });
      await host.settle();
      expect(host.calls).toHaveLength(5);
    } finally {
      host.close();
    }
  });

  it("ends the card when the phone is revoked, and deletes its channel once the card can be on no phone", async () => {
    const host = setup();
    try {
      await host.register();
      await host.change(working(1));

      // The revocation drops every token. The channel that retires ends the card.
      host.service.endDeviceBestEffort(device);
      host.store.clear({ ...device, reason: "device-revoked", now: iso(startMs) });
      await host.settle();
      expect(host.calls.slice(2)).toEqual([end()]);
      expect(host.record()).toBeUndefined();
      const last = host.messages.at(-1);
      expect(last?.type === "live-status" && last.liveStatus).toMatchObject({
        event: "end",
        hostId,
        rows: [],
        counts: counts(0, 0),
      });
      expect(host.retired()).toEqual([retiredChannel(1, startMs)]);

      // The card was ended as soon as it had started. Apple may still be
      // holding its start for a phone out of reach, and a card that starts
      // after its end never hears it, so the end goes out once more when the
      // start can arrive no longer.
      await host.change(working(2), startReachMs - 1);
      expect(host.calls).toHaveLength(3);
      await host.change(working(2), 1);
      expect(host.calls.slice(3)).toEqual([end()]);

      // Apple keeps the end for a phone that was out of reach, so the channel
      // stays for as long as the card can be on one, and is ended no more.
      await host.change(working(2), cardReachMs - startReachMs - 1);
      expect(host.calls).toHaveLength(4);
      host.world.removable = false;
      await host.change(working(2), 1);
      expect(host.calls.slice(4)).toEqual(["remove channel-1"]);

      // Apple did not confirm the deletion: the channel stays owed, and is
      // asked for again no sooner than ten minutes on.
      expect(host.retired()).toHaveLength(1);
      host.world.removable = true;
      await host.change(working(2), 9 * 60_000);
      expect(host.calls).toHaveLength(5);
      await host.change(working(2), 60_000);
      expect(host.calls.slice(5)).toEqual(["remove channel-1"]);
      expect(host.retired()).toEqual([]);
    } finally {
      host.close();
    }
  });

  it("sends an end once when the card's start can no longer be on its way", async () => {
    const host = setup();
    try {
      await host.register();
      await host.change(working(1));
      // Eleven minutes on, the start has arrived or Apple has let it go.
      await host.change(working(1), startReachMs);
      host.store.clearLiveStatus(device);
      await host.settle();
      const ends = () => host.calls.filter((call) => call === end()).length;
      expect(ends()).toBe(1);
      await host.change(nothing, cardReachMs - startReachMs - 1);
      expect(ends()).toBe(1);
      await host.change(nothing, 1);
      expect(host.calls.at(-1)).toBe("remove channel-1");
      expect(host.retired()).toEqual([]);
    } finally {
      host.close();
    }
  });

  it("ends the card whichever way its registration goes, before the channel can be deleted", async () => {
    const preferences = {
      approvalNeeded: true,
      waiting: true,
      failure: true,
      completion: true,
      threadTitles: false,
    };
    const dropped = async (drop: (host: ReturnType<typeof setup>) => void) => {
      const host = setup();
      try {
        host.store.register({
          ...device,
          platform: "ios",
          token: "b".repeat(64),
          preferences,
          now: iso(startMs),
        });
        await host.register();
        await host.change(working(1));
        expect(host.calls).toEqual(["create", start()]);
        // A refresh is already waiting when the registration goes.
        host.service.refreshAll();
        drop(host);
        await host.settle();
        return { calls: host.calls.slice(2), record: host.record(), retired: host.retired() };
      } finally {
        host.close();
      }
    };
    const ended = { calls: [end()], record: undefined, retired: [retiredChannel(1, startMs)] };

    // The owner stops this phone's notifications, or Apple or Google refuse its alert token.
    expect(
      await dropped((host) =>
        host.store.clear({ ...device, reason: "owner-stopped", now: iso(startMs) }),
      ),
    ).toEqual(ended);
    // A device found without standing as the host starts.
    expect(
      await dropped((host) =>
        host.store.clearWithoutStanding({ hasStanding: () => false, now: iso(startMs) }),
      ),
    ).toEqual(ended);
    // The person turns live status off on the phone.
    expect(await dropped((host) => host.store.clearLiveStatus(device))).toEqual(ended);
  });

  it("asks again on its own clock when Apple takes neither the end nor the deletion", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(startMs);
    const host = setup({ clock: Date.now });
    try {
      await host.register();
      await host.change(working(1));
      host.world.end = () => ({
        kind: "failed",
        retryable: true,
        category: "platform-unreachable",
      });
      host.store.clear({ ...device, reason: "device-revoked", now: iso(startMs) });
      await host.settle();
      expect(host.calls.slice(2)).toEqual([end()]);

      // Nothing happens on the computer. The end is tried again ten minutes on.
      await vi.advanceTimersByTimeAsync(10 * 60_000 - 1);
      await host.settle();
      expect(host.calls).toHaveLength(3);
      host.world.end = undefined;
      await vi.advanceTimersByTimeAsync(1);
      await host.settle();
      expect(host.calls.slice(3)).toEqual([end()]);

      // Apple took it while the card's start could still arrive, so it goes
      // out once more when that time is over.
      await vi.advanceTimersByTimeAsync(startReachMs - 10 * 60_000 - 1);
      await host.settle();
      expect(host.calls).toHaveLength(4);
      await vi.advanceTimersByTimeAsync(1);
      await host.settle();
      expect(host.calls.slice(4)).toEqual([end()]);

      // After that it is not sent again; the channel goes when the card's hours are up.
      host.world.removable = false;
      await vi.advanceTimersByTimeAsync(cardReachMs - startReachMs - 1);
      await host.settle();
      expect(host.calls).toHaveLength(5);
      await vi.advanceTimersByTimeAsync(1);
      await host.settle();
      expect(host.calls.slice(5)).toEqual(["remove channel-1"]);
      host.world.removable = true;
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      await host.settle();
      expect(host.calls.slice(6)).toEqual(["remove channel-1"]);
      expect(host.retired()).toEqual([]);

      // With nothing left to take back, no clock is kept running.
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      host.close();
      vi.useRealTimers();
    }
  });

  it("gives up an end only when the card's hours are up, and deletes a channel that had no card at once", async () => {
    const host = setup();
    try {
      // A channel made for a phone that never got a card is deleted as its registration goes.
      await host.register();
      host.store.clearLiveStatus(device);
      await host.settle();
      expect(host.calls).toEqual(["create", "remove channel-1"]);
      expect(host.retired()).toEqual([]);

      await host.register();
      await host.change(working(1), 60_000);
      const cardStartedAtMs = host.nowMs();
      expect(host.calls.slice(2)).toEqual(["create", start(2)]);
      host.world.end = () => ({
        kind: "failed",
        retryable: true,
        category: "platform-unreachable",
      });
      host.store.clearLiveStatus(device);
      await host.settle();
      expect(host.calls.slice(4)).toEqual([end(2)]);
      expect(host.retired()).toEqual([retiredChannel(2, cardStartedAtMs)]);

      // Apple never takes the end. Once no card can be left, only the channel is owed.
      await host.change(nothing, cardReachMs);
      expect(host.calls.slice(5)).toEqual(["remove channel-2"]);
      expect(host.retired()).toEqual([]);
    } finally {
      host.close();
    }
  });

  it("ends a card and deletes its channel after a restart, from what the file holds", async () => {
    const host = setup();
    try {
      await host.register();
      await host.change(working(1));
      host.world.end = () => ({
        kind: "failed",
        retryable: true,
        category: "platform-unreachable",
      });
      host.store.clear({ ...device, reason: "device-revoked", now: iso(startMs) });
      await host.settle();
      expect(host.calls.slice(2)).toEqual([end()]);

      // The host restarts with the end still owed.
      host.service.stop();
      host.world.end = undefined;
      const restarted = host.serve(host.reopen());
      await host.change(nothing, 60_000, restarted);
      expect(host.calls.slice(3)).toEqual([end()]);
      const sent = host.messages.at(-1);
      expect(sent?.type === "live-status" && sent.liveStatus).toMatchObject({
        event: "end",
        hostId,
      });
      await host.change(nothing, cardReachMs, restarted);
      expect(host.calls.slice(4)).toEqual(["remove channel-1"]);
      expect(host.reopen().listRetiredLiveStatusChannels()).toEqual([]);
      restarted.stop();
    } finally {
      host.close();
    }
  });

  it("takes its card back when it is told to stop sending, and keeps it while only its key is away", async () => {
    const host = setup();
    try {
      await host.register();
      await host.change(working(1));
      expect(host.calls).toEqual(["create", start()]);

      // The key is not at hand, which is no decision: the card stays on record.
      host.world.available = false;
      host.world.provider = "unavailable";
      await host.change(working(2), 60_000);
      expect(host.calls).toHaveLength(2);
      expect(host.record()?.remoteActivityStartedAt).toBe(iso(startMs));
      host.world.available = true;
      host.world.provider = "available";
      await host.change(working(3), 60_000);
      expect(host.calls.slice(2)).toEqual([update()]);

      // Phone notifications are switched off: nothing would move the card, so it is ended.
      host.world.stopped = true;
      await host.change(working(4), 60_000);
      expect(host.calls.slice(3)).toEqual([end()]);
      expect(host.record()?.remoteActivityStartedAt).toBeUndefined();
      expect(host.retired()).toEqual([retiredChannel(1, startMs)]);
      // Nothing more is made, started or sent while stopped.
      await host.change(waiting, 60_000);
      host.service.refreshDevice(device);
      await host.settle();
      expect(host.calls).toHaveLength(4);

      // Switched on again, the work at hand gets a new card.
      host.world.stopped = false;
      await host.change(working(1), 60_000);
      expect(host.calls.slice(4)).toEqual(["create", start(2)]);
    } finally {
      host.close();
    }
  });

  it("takes back a card it started earlier when it restarts told to stop sending", async () => {
    const host = setup();
    try {
      await host.register();
      await host.change(working(1));
      host.service.stop();

      // The host comes back with a closed audience. The first refresh ends the card.
      host.world.stopped = true;
      const restarted = host.serve(host.reopen());
      await host.change(working(1), 60_000, restarted);
      expect(host.calls.slice(2)).toEqual([end()]);
      const reopened = host.reopen();
      expect(reopened.getLiveStatus(device)?.remoteActivityStartedAt).toBeUndefined();
      expect(reopened.listRetiredLiveStatusChannels()).toEqual([retiredChannel(1, startMs)]);

      restarted.stop();
    } finally {
      host.close();
    }
  });

  it("asks again for a channel Apple did not give when a card was due", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(startMs);
    const host = setup({ clock: Date.now });
    try {
      await host.register();
      await host.change(working(1));
      await vi.advanceTimersByTimeAsync(60_000);
      await host.change(finished);
      await vi.advanceTimersByTimeAsync(LIVE_STATUS_LIMITS.idleEndAfterMs);
      await host.settle();
      expect(host.calls.at(-1)).toBe(end());
      const before = host.calls.length;

      // The next card needs a new channel, and Apple cannot be reached.
      host.world.create = () => ({
        kind: "failed",
        retryable: true,
        category: "platform-unreachable",
      });
      await host.change(working(1));
      expect(host.calls.slice(before)).toEqual(["create"]);
      host.world.create = undefined;
      await vi.advanceTimersByTimeAsync(LIVE_STATUS_LIMITS.startMinIntervalMs - 1);
      await host.settle();
      expect(host.calls.slice(before)).toEqual(["create"]);
      await vi.advanceTimersByTimeAsync(1);
      await host.settle();
      expect(host.calls.slice(before)).toEqual(["create", "create", start(2)]);
    } finally {
      host.close();
      vi.useRealTimers();
    }
  });

  it("ends a card that started while the phone was being revoked", async () => {
    const host = setup();
    try {
      await host.register();
      host.world.start = () => {
        // The device loses its standing while Apple takes the start.
        host.world.standing = false;
        return { kind: "delivered" };
      };
      await host.change(working(1));
      expect(host.calls).toEqual(["create", start(), end()]);
      expect(host.record()?.remoteActivityStartedAt).toBeUndefined();
      // Its channel carried a card, so it is not used for another, and it is
      // written down with when that card started.
      expect(host.record()?.broadcastChannel).toBeUndefined();
      expect(host.retired()).toEqual([retiredChannel(1, startMs)]);
      // That end left a moment after the start, before the phone can have
      // followed the channel. It is sent again once the card must be there.
      await host.change(working(1), startReachMs - 1);
      expect(host.calls).toHaveLength(3);
      await host.change(working(1), 1);
      expect(host.calls.slice(3)).toEqual([end()]);
      await host.change(working(1), cardReachMs - startReachMs - 1);
      expect(host.calls).toHaveLength(4);
      await host.change(working(1), 1);
      expect(host.calls.slice(4)).toEqual(["remove channel-1"]);
    } finally {
      host.close();
    }
  });

  it("still owes the end of a card that started as its registration went, also after a restart", async () => {
    const host = setup();
    try {
      await host.register();
      host.world.start = () => {
        // The phone turns live status off while Apple takes the start.
        host.store.clearLiveStatus(device);
        return { kind: "delivered" };
      };
      host.world.end = () => ({
        kind: "failed",
        retryable: true,
        category: "platform-unreachable",
      });
      await host.change(working(1));
      // Apple did not take the end. The card is on record with its channel, so
      // the channel is not deleted from under it.
      expect(host.calls).toEqual(["create", start(), end()]);
      expect(host.record()).toBeUndefined();
      expect(host.retired()).toEqual([retiredChannel(1, startMs)]);
      await host.change(nothing, 10 * 60_000 - 1);
      expect(host.calls).toHaveLength(3);

      // A restarted host finds the card in the file, ends it, and keeps the
      // channel for as long as the card can be on a phone.
      host.service.stop();
      host.world.end = undefined;
      const restarted = host.serve(host.reopen());
      await host.change(nothing, 1, restarted);
      expect(host.calls.slice(3)).toEqual([end()]);
      // Ten minutes in, the start could still arrive: the end goes out once more.
      await host.change(nothing, startReachMs - 10 * 60_000, restarted);
      expect(host.calls.slice(4)).toEqual([end()]);
      await host.change(nothing, cardReachMs - startReachMs - 1, restarted);
      expect(host.calls).toHaveLength(5);
      await host.change(nothing, 1, restarted);
      expect(host.calls.slice(5)).toEqual(["remove channel-1"]);
      expect(host.reopen().listRetiredLiveStatusChannels()).toEqual([]);
      restarted.stop();
    } finally {
      host.close();
    }
  });

  it("deletes a channel made as its registration went, however often that takes", async () => {
    const host = setup();
    try {
      host.store.registerLiveStatus({
        ...device,
        platform: "ios",
        pushToStartToken: startToken,
        now: iso(startMs),
      });
      host.world.create = () => {
        // The phone turns live status off while Apple makes the channel.
        host.store.clearLiveStatus(device);
        return { kind: "created", channel: channelNamed(9) };
      };
      host.world.removable = false;
      expect(await host.service.prepareStartByPush(device)).toBe(false);
      await host.settle();
      // Nothing holds the channel and Apple did not take its deletion: it stays owed.
      expect(host.calls).toEqual(["create", "remove channel-9"]);
      expect(host.retired()).toEqual([retiredChannel(9)]);

      host.world.removable = true;
      await host.change(nothing, 10 * 60_000 - 1);
      expect(host.calls).toHaveLength(2);
      await host.change(nothing, 1);
      expect(host.calls.slice(2)).toEqual(["remove channel-9"]);
      expect(host.retired()).toEqual([]);
    } finally {
      host.close();
    }
  });

  it("treats a start Apple never answered as a card that may be there", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(startMs);
    const host = setup({ clock: Date.now });
    const unanswered = (): LiveActivityChannelSendResult => ({
      kind: "failed",
      retryable: true,
      category: "platform-unreachable",
    });
    try {
      await host.register();
      host.world.start = unanswered;
      await host.change(working(1));
      // No answer is not a refusal. The channel is ended like one that carried
      // a card, and is used for no other.
      expect(host.calls).toEqual(["create", start(), end()]);
      expect(host.record()?.broadcastChannel).toBeUndefined();
      expect(host.record()?.remoteActivityStartedAt).toBeUndefined();
      expect(host.retired()).toEqual([retiredChannel(1, startMs)]);

      // The next try, a minute on, starts the card on a channel of its own.
      host.world.start = undefined;
      await vi.advanceTimersByTimeAsync(LIVE_STATUS_LIMITS.startMinIntervalMs);
      await host.settle();
      expect(host.calls.slice(3)).toEqual(["create", start(2)]);
      expect(host.record()).toMatchObject({
        broadcastChannel: channelNamed(2),
        remoteActivityStartedAt: iso(startMs + LIVE_STATUS_LIMITS.startMinIntervalMs),
      });

      // The first card may have started after its end left, so that goes out
      // once more when its start can arrive no longer.
      const ends = () => host.calls.filter((call) => call === end()).length;
      await vi.advanceTimersByTimeAsync(startReachMs - LIVE_STATUS_LIMITS.startMinIntervalMs - 1);
      await host.settle();
      expect(ends()).toBe(1);
      await vi.advanceTimersByTimeAsync(1);
      await host.settle();
      expect(ends()).toBe(2);
    } finally {
      host.close();
      vi.useRealTimers();
    }
  });

  it("ends a card whose start was never answered as its registration went", async () => {
    const host = setup();
    try {
      await host.register();
      host.world.start = () => {
        // The phone turns live status off while the start is on its way.
        host.store.clearLiveStatus(device);
        return { kind: "failed", retryable: true, category: "platform-unreachable" };
      };
      await host.change(working(1));
      expect(host.calls).toEqual(["create", start(), end()]);
      expect(host.record()).toBeUndefined();
      expect(host.retired()).toEqual([retiredChannel(1, startMs)]);
      // Nothing is left to start a card for.
      await host.change(working(2), LIVE_STATUS_LIMITS.startMinIntervalMs);
      expect(host.calls).toHaveLength(3);
    } finally {
      host.close();
    }
  });

  it("takes its cards back the moment phone notifications are switched off", async () => {
    const host = setup();
    try {
      await host.register();
      await host.change(working(1));
      expect(host.calls).toEqual(["create", start()]);

      // No thread moves. The switch itself is what the host hears.
      host.world.stopped = true;
      host.service.onCommittedAppend({
        events: [{ eventName: HOST_PUSH_SENDER_EVENT_NAMES.changed }],
      });
      await host.settle();
      expect(host.calls.slice(2)).toEqual([end()]);
      expect(host.retired()).toEqual([retiredChannel(1, startMs)]);
    } finally {
      host.close();
    }
  });

  it("asks an Apple that cannot be reached for one thing at a time", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(startMs);
    const host = setup({ clock: Date.now });
    try {
      // Two channels that never had a card are owed their deletion.
      host.store.retireLiveStatusChannel({ channel: channelNamed(7), hostId: String(hostId) });
      host.store.retireLiveStatusChannel({ channel: channelNamed(8), hostId: String(hostId) });
      host.world.removable = false;
      await host.settle();
      // One refusal ends the pass, so nothing else the host has to send waits
      // behind every channel in turn. The next is asked for a minute on,
      // whatever happens on the computer or to another channel meanwhile.
      expect(host.calls).toEqual(["remove channel-7"]);
      host.service.refreshAll();
      host.store.retireLiveStatusChannel({ channel: channelNamed(6), hostId: String(hostId) });
      await host.settle();
      expect(host.calls).toHaveLength(1);
      host.store.forgetRetiredLiveStatusChannel(channelNamed(6));
      await vi.advanceTimersByTimeAsync(60_000 - 1);
      await host.settle();
      expect(host.calls).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      await host.settle();
      expect(host.calls.slice(1)).toEqual(["remove channel-8"]);

      // Each is asked for again ten minutes after Apple refused it.
      host.world.removable = true;
      await vi.advanceTimersByTimeAsync(9 * 60_000);
      await host.settle();
      expect(host.calls.slice(2)).toEqual(["remove channel-7"]);
      await vi.advanceTimersByTimeAsync(60_000);
      await host.settle();
      expect(host.calls.slice(3)).toEqual(["remove channel-8"]);
      expect(host.retired()).toEqual([]);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      host.close();
      vi.useRealTimers();
    }
  });

  it("takes channels Apple keeps refusing in turn, so none let go after them waits for good", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(startMs);
    const host = setup({ clock: Date.now });
    try {
      // Ten channels Apple will not delete, asked for one a minute, and one let
      // go after them, as a host finds them in its file when it starts.
      host.service.stop();
      host.store.retireLiveStatusChannel({ channel: channelNamed(1), hostId: String(hostId) });
      const saved = JSON.parse(readFileSync(host.file, "utf8")) as {
        retiredLiveStatusChannels: Array<{ readonly channel: LiveActivityChannelRef }>;
      };
      const [first] = saved.retiredLiveStatusChannels;
      saved.retiredLiveStatusChannels = Array.from({ length: 11 }, (_, index) => ({
        ...first!,
        channel: channelNamed(index + 1),
      }));
      writeFileSync(host.file, JSON.stringify(saved));
      host.world.removable = false;
      const restarted = host.serve(host.reopen());
      restarted.refreshAll();
      await host.settle(restarted);
      for (let minute = 1; minute <= 10; minute += 1) {
        await vi.advanceTimersByTimeAsync(60_000);
        await host.settle(restarted);
      }
      // The eleventh has its turn before the first, refused ten minutes ago,
      // comes round again.
      expect(host.calls).toEqual(
        Array.from({ length: 11 }, (_, index) => `remove channel-${index + 1}`),
      );
      await vi.advanceTimersByTimeAsync(60_000);
      await host.settle(restarted);
      expect(host.calls.slice(11)).toEqual(["remove channel-1"]);
    } finally {
      host.close();
      vi.useRealTimers();
    }
  });

  it("posts Android's ongoing notification only for running or waiting work and ends it once that has rested", async () => {
    const host = setup();
    const fcm = "fcm-registration-token";
    try {
      host.store.register({
        ...device,
        platform: "android",
        token: fcm,
        preferences: {
          approvalNeeded: true,
          waiting: true,
          failure: true,
          completion: true,
          threadTitles: false,
        },
        now: new Date(startMs).toISOString(),
      });
      host.store.registerLiveStatus({
        ...device,
        platform: "android",
        channelId: "octant-live-status",
        now: new Date(startMs).toISOString(),
      });
      expect(await host.service.prepareStartByPush(device)).toBe(false);

      await host.change(finished);
      expect(host.calls).toEqual([]);
      await host.change(working(1));
      expect(host.calls).toEqual([`send update to ${fcm}`]);
      expect(host.record()?.remoteActivityStartedAt).toBe(new Date(startMs).toISOString());

      await host.change(finished, 60_000);
      await host.change(finished, LIVE_STATUS_LIMITS.idleEndAfterMs);
      expect(host.calls.slice(1)).toEqual([`send update to ${fcm}`, `send end to ${fcm}`]);
      expect(host.record()?.remoteActivityStartedAt).toBeUndefined();
      expect(host.record()?.channelId).toBe("octant-live-status");

      await host.change(working(1), 60_000);
      expect(host.calls.slice(3)).toEqual([`send update to ${fcm}`]);
    } finally {
      host.close();
    }
  });
});
