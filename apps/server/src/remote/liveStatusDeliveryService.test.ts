import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { decodeStableHostId, type LiveStatusRowState, type UtcTimestamp } from "@octant/contracts";
import {
  LIVE_STATUS_LIMITS,
  type CheckedPushMessageV2,
} from "@octant/domain/push-notification-policy";
import type { PushDeliveryTransport } from "../automation/pushDeliveryTransport";
import {
  LiveStatusDeliveryService,
  type LiveStatusHostSnapshot,
} from "./liveStatusDeliveryService";
import { createPushNotificationTokenStore } from "./pushNotificationTokenStore";

const hostId = decodeStableHostId("11111111-1111-4111-8111-111111111111");
const deviceId = "22222222-2222-4222-8222-222222222222";

function makeStore() {
  const dir = mkdtempSync(join(tmpdir(), "octant-live-status-test-"));
  const store = createPushNotificationTokenStore({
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
  return {
    store,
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
            eventName: "code.operation-event-recorded@1",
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
