import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  REMOTE_PUSH_DELIVERY_EVENT_NAMES,
  REMOTE_PUSH_SUMMARY_DELIVERY_EVENT_NAMES,
  REMOTE_PUSH_TEST_DELIVERY_EVENT_NAMES,
  decodeChatThreadId,
  decodeRemotePushDeliveryRecordedV1,
  decodeRemotePushSummaryDeliveryRecordedV1,
  decodeRemotePushTestDeliveryRecordedV1,
  decodeStableHostId,
  decodeThreadRetentionThreadId,
  decodeUtcTimestamp,
} from "@octant/contracts";
import { Journal } from "./journal";
import { MIGRATIONS, applyMigrations } from "./migrations";
import { createPhase1RuntimeRegistries } from "./runtimeRegistry";
import { openSqlite } from "./sqlitePort";
import { catchUpProjection, rebuildProjection } from "./projection";
import {
  PushDeliveryRecentProjection,
  readLastPushDeliveryPerDevice,
  readRecentPushDeliveries,
} from "./pushDeliveryRecentProjection";
import { erasePurgedThread } from "./threadPurge";
import { PUSH_DELIVERY_AGGREGATE } from "../remote/threadNotificationDeliveryService";

function setupDb() {
  const dir = mkdtempSync(join(tmpdir(), "octant-push-delivery-recent-"));
  const connection = openSqlite(join(dir, "store.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => "2026-11-28T00:00:00.000Z");
  const registries = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: registries.events,
    projections: registries.projections,
    clock: () => "2026-11-28T12:00:00.000Z",
  });
  const projection = new PushDeliveryRecentProjection();
  return {
    connection,
    journal,
    projection,
    close: () => {
      connection.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

function appendDelivery(
  journal: Journal,
  input: {
    readonly hostId: string;
    readonly deviceId: string;
    readonly threadId: string;
    readonly kind: "completion" | "waiting" | "failure" | "approval-needed";
    readonly taskUpdate?: "elapsed";
    readonly outcome: "delivered" | "failed" | "rate-limited" | "destination-gone";
    readonly recordedAt: string;
    readonly failureCategory?: string;
  },
) {
  const id = randomUUID();
  journal.append({
    aggregate: { aggregateType: PUSH_DELIVERY_AGGREGATE, aggregateId: id },
    expectedVersion: 0,
    events: [
      {
        eventId: id,
        eventName: REMOTE_PUSH_DELIVERY_EVENT_NAMES.recorded,
        eventVersion: 1,
        correlationId: id,
        actor: { kind: "system", actorId: "00000000-0000-4000-8000-000000000002" },
        occurredAt: input.recordedAt,
        payload: decodeRemotePushDeliveryRecordedV1({
          hostId: decodeStableHostId(input.hostId),
          deviceId: input.deviceId,
          threadId: input.threadId,
          kind: input.kind,
          ...(input.taskUpdate ? { taskUpdate: input.taskUpdate } : {}),
          outcome: input.outcome,
          ...(input.failureCategory === undefined
            ? {}
            : { failureCategory: input.failureCategory }),
          recordedAt: decodeUtcTimestamp(input.recordedAt),
        }),
      },
    ],
  });
}

/** A receipt that names no thread: a test notification, or the held-back summary. */
function appendUnthreadedDelivery(
  journal: Journal,
  input: {
    readonly receipt: "test" | "summary";
    readonly hostId: string;
    readonly deviceId: string;
    readonly outcome: "delivered" | "failed" | "rate-limited" | "destination-gone";
    readonly recordedAt: string;
    readonly failureCategory?: string;
  },
) {
  const id = randomUUID();
  const common = {
    hostId: decodeStableHostId(input.hostId),
    deviceId: input.deviceId,
    outcome: input.outcome,
    ...(input.failureCategory === undefined ? {} : { failureCategory: input.failureCategory }),
    recordedAt: decodeUtcTimestamp(input.recordedAt),
  };
  journal.append({
    aggregate: { aggregateType: PUSH_DELIVERY_AGGREGATE, aggregateId: id },
    expectedVersion: 0,
    events: [
      {
        eventId: id,
        eventName:
          input.receipt === "test"
            ? REMOTE_PUSH_TEST_DELIVERY_EVENT_NAMES.recorded
            : REMOTE_PUSH_SUMMARY_DELIVERY_EVENT_NAMES.recorded,
        eventVersion: 1,
        correlationId: id,
        actor: { kind: "system", actorId: "00000000-0000-4000-8000-000000000002" },
        occurredAt: input.recordedAt,
        payload:
          input.receipt === "test"
            ? decodeRemotePushTestDeliveryRecordedV1(common)
            : decodeRemotePushSummaryDeliveryRecordedV1({ ...common, heldCount: 3 }),
      },
    ],
  });
}

describe("PushDeliveryRecentProjection", () => {
  const hostId = "11111111-1111-4111-8111-111111111111";
  const deviceA = "22222222-2222-4222-8222-222222222222";
  const deviceB = "33333333-3333-4333-8333-333333333333";

  it("returns only the asking device's own records newest first, bounded to 7 days and 100 entries, excluding destination-gone", () => {
    const { connection, journal, projection, close } = setupDb();
    try {
      const now = "2026-11-28T12:00:00.000Z";
      // Older than 7 days -> excluded.
      appendDelivery(journal, {
        hostId,
        deviceId: deviceA,
        threadId: "thread-too-old",
        kind: "completion",
        outcome: "delivered",
        recordedAt: "2026-11-20T11:59:59.000Z",
      });
      // destination-gone -> excluded.
      appendDelivery(journal, {
        hostId,
        deviceId: deviceA,
        threadId: "thread-gone",
        kind: "failure",
        outcome: "destination-gone",
        recordedAt: "2026-11-28T11:59:00.000Z",
      });
      // Another device's delivery -> excluded from deviceA's read.
      appendDelivery(journal, {
        hostId,
        deviceId: deviceB,
        threadId: "thread-device-b",
        kind: "approval-needed",
        outcome: "delivered",
        recordedAt: "2026-11-28T11:58:00.000Z",
      });
      // 105 recent deliveries for deviceA -> capped at newest 100.
      const baseMs = Date.parse("2026-11-28T08:00:00.000Z");
      for (let i = 0; i < 105; i += 1) {
        appendDelivery(journal, {
          hostId,
          deviceId: deviceA,
          threadId: `thread-${String(i).padStart(3, "0")}`,
          kind: i % 2 === 0 ? "completion" : "waiting",
          ...(i === 104 ? { taskUpdate: "elapsed" as const } : {}),
          outcome: i % 5 === 0 ? "rate-limited" : "delivered",
          recordedAt: new Date(baseMs + i * 1_000).toISOString(),
        });
      }

      catchUpProjection({ connection, journal, projection, clock: () => now });
      const resultA = readRecentPushDeliveries(connection, { hostId, deviceId: deviceA, now });
      expect(resultA).toHaveLength(100);
      expect(resultA[0]?.threadId).toBe("thread-104");
      expect(resultA[0]?.taskUpdate).toBe("elapsed");
      expect(resultA[99]?.threadId).toBe("thread-005");
      expect(resultA.some((item) => item.threadId === "thread-device-b")).toBe(false);
      expect(resultA.some((item) => item.threadId === "thread-too-old")).toBe(false);
      expect(resultA.some((item) => item.threadId === "thread-gone")).toBe(false);

      // Device B sees only its own record.
      const resultB = readRecentPushDeliveries(connection, { hostId, deviceId: deviceB, now });
      expect(resultB).toHaveLength(1);
      expect(resultB[0]?.threadId).toBe("thread-device-b");

      // Rebuilding the projection reproduces the exact same results.
      rebuildProjection({ connection, journal, projection, clock: () => now });
      expect(readRecentPushDeliveries(connection, { hostId, deviceId: deviceA, now })).toEqual(
        resultA,
      );
    } finally {
      close();
    }
  });

  it("keeps each device's last result and why it failed through a projection rebuild", () => {
    const { connection, journal, projection, close } = setupDb();
    try {
      const now = "2026-11-28T12:00:00.000Z";
      appendDelivery(journal, {
        hostId,
        deviceId: deviceA,
        threadId: "thread-1",
        kind: "completion",
        outcome: "delivered",
        recordedAt: "2026-11-28T11:00:00.000Z",
      });
      appendDelivery(journal, {
        hostId,
        deviceId: deviceA,
        threadId: "thread-2",
        kind: "completion",
        outcome: "failed",
        failureCategory: "apns-wrong-environment",
        recordedAt: "2026-11-28T11:30:00.000Z",
      });
      appendDelivery(journal, {
        hostId,
        deviceId: deviceB,
        threadId: "thread-3",
        kind: "waiting",
        outcome: "delivered",
        recordedAt: "2026-11-28T11:15:00.000Z",
      });
      catchUpProjection({ connection, journal, projection, clock: () => now });
      const expected = [
        {
          deviceId: deviceA,
          outcome: "failed",
          failureCategory: "apns-wrong-environment",
          recordedAt: "2026-11-28T11:30:00.000Z",
        },
        { deviceId: deviceB, outcome: "delivered", recordedAt: "2026-11-28T11:15:00.000Z" },
      ];
      expect(readLastPushDeliveryPerDevice(connection, { hostId })).toEqual(expected);
      rebuildProjection({ connection, journal, projection, clock: () => now });
      expect(readLastPushDeliveryPerDevice(connection, { hostId })).toEqual(expected);
    } finally {
      close();
    }
  });

  it("counts a test notification and the held-back summary as a device's last result, and keeps both out of the phone's Inbox", () => {
    const { connection, journal, projection, close } = setupDb();
    try {
      const now = "2026-11-28T12:00:00.000Z";
      const deviceC = "44444444-4444-4444-8444-444444444444";
      appendDelivery(journal, {
        hostId,
        deviceId: deviceA,
        threadId: "thread-1",
        kind: "completion",
        outcome: "delivered",
        recordedAt: "2026-11-28T11:00:00.000Z",
      });
      appendUnthreadedDelivery(journal, {
        receipt: "test",
        hostId,
        deviceId: deviceA,
        outcome: "failed",
        failureCategory: "fcm-sender-mismatch",
        recordedAt: "2026-11-28T11:30:00.000Z",
      });
      // A newly registered phone whose only notification so far is a test.
      appendUnthreadedDelivery(journal, {
        receipt: "test",
        hostId,
        deviceId: deviceB,
        outcome: "delivered",
        recordedAt: "2026-11-28T11:10:00.000Z",
      });
      appendDelivery(journal, {
        hostId,
        deviceId: deviceC,
        threadId: "thread-2",
        kind: "failure",
        outcome: "delivered",
        recordedAt: "2026-11-28T11:20:00.000Z",
      });
      appendUnthreadedDelivery(journal, {
        receipt: "summary",
        hostId,
        deviceId: deviceC,
        outcome: "rate-limited",
        recordedAt: "2026-11-28T11:40:00.000Z",
      });
      catchUpProjection({ connection, journal, projection, clock: () => now });
      const expected = [
        {
          deviceId: deviceA,
          outcome: "failed",
          failureCategory: "fcm-sender-mismatch",
          recordedAt: "2026-11-28T11:30:00.000Z",
        },
        { deviceId: deviceB, outcome: "delivered", recordedAt: "2026-11-28T11:10:00.000Z" },
        { deviceId: deviceC, outcome: "rate-limited", recordedAt: "2026-11-28T11:40:00.000Z" },
      ];
      expect(readLastPushDeliveryPerDevice(connection, { hostId })).toEqual(expected);
      expect(
        readRecentPushDeliveries(connection, { hostId, deviceId: deviceA, now }).map(
          (item) => item.threadId,
        ),
      ).toEqual(["thread-1"]);
      expect(readRecentPushDeliveries(connection, { hostId, deviceId: deviceB, now })).toEqual([]);
      rebuildProjection({ connection, journal, projection, clock: () => now });
      expect(readLastPushDeliveryPerDevice(connection, { hostId })).toEqual(expected);
    } finally {
      close();
    }
  });

  it("removes a purged thread's delivery records from both the projection and rebuildable journal history", () => {
    const { connection, journal, projection, close } = setupDb();
    try {
      const purgedThreadId = decodeChatThreadId("44444444-4444-4444-8444-444444444444");
      const keptThreadId = decodeChatThreadId("55555555-5555-4555-8555-555555555555");
      const now = "2026-11-28T12:00:00.000Z";

      appendDelivery(journal, {
        hostId,
        deviceId: deviceA,
        threadId: String(purgedThreadId),
        kind: "approval-needed",
        outcome: "delivered",
        recordedAt: "2026-11-28T11:30:00.000Z",
      });
      appendDelivery(journal, {
        hostId,
        deviceId: deviceA,
        threadId: String(keptThreadId),
        kind: "completion",
        outcome: "delivered",
        recordedAt: "2026-11-28T11:45:00.000Z",
      });

      catchUpProjection({ connection, journal, projection, clock: () => now });
      expect(readRecentPushDeliveries(connection, { hostId, deviceId: deviceA, now })).toHaveLength(
        2,
      );

      erasePurgedThread({
        connection,
        mode: "chat",
        threadId: decodeThreadRetentionThreadId(String(purgedThreadId)),
      });

      const afterPurge = readRecentPushDeliveries(connection, { hostId, deviceId: deviceA, now });
      expect(afterPurge).toHaveLength(1);
      expect(afterPurge[0]?.threadId).toBe(String(keptThreadId));

      // Rebuilding the projection after purge must not resurrect the erased thread's receipt.
      rebuildProjection({ connection, journal, projection, clock: () => now });
      const afterRebuild = readRecentPushDeliveries(connection, { hostId, deviceId: deviceA, now });
      expect(afterRebuild).toHaveLength(1);
      expect(afterRebuild[0]?.threadId).toBe(String(keptThreadId));
    } finally {
      close();
    }
  });
});
