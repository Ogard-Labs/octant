import {
  REMOTE_PUSH_DELIVERY_EVENT_NAMES,
  REMOTE_PUSH_SUMMARY_DELIVERY_EVENT_NAMES,
  REMOTE_PUSH_TEST_DELIVERY_EVENT_NAMES,
  decodeRemotePushDeliveryRecordedV1,
  decodeRemotePushSummaryDeliveryRecordedV1,
  decodeRemotePushTestDeliveryRecordedV1,
  type EventEnvelope,
  type RemotePushDeliveryItemV1,
  type UtcTimestamp,
} from "@octant/contracts";
import type { Projection } from "./projection";
import type { SqliteConnection } from "./sqlitePort";

const DEFAULT_WINDOW_DAYS = 7;
const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 100;
const DAY_MS = 86_400_000;

/**
 * Rebuildable projection of recent push-delivery receipts (`remote.push-delivery-recorded@1`)
 * indexed by `{host_id, device_id}` so each paired phone's Inbox can read its
 * own recent notifications without scanning the journal. Excludes
 * `destination-gone` receipts and carries a `thread_id` column so purging a
 * thread automatically removes its delivery records too. A test notification
 * and the held-back summary name no thread, so they stay out of that table;
 * each device's newest one is kept apart for the desktop's last result.
 */
export class PushDeliveryRecentProjection implements Projection {
  readonly name = "push-delivery-recent";
  readonly dependencies: ReadonlyArray<string> = ["aggregate-heads"];

  reset(connection: SqliteConnection): void {
    connection.exec(
      `DELETE FROM push_delivery_recent; DELETE FROM push_delivery_last_without_thread;`,
    );
  }

  apply(connection: SqliteConnection, event: EventEnvelope): void {
    if (event.eventVersion !== 1) return;
    if (
      event.eventName === REMOTE_PUSH_TEST_DELIVERY_EVENT_NAMES.recorded ||
      event.eventName === REMOTE_PUSH_SUMMARY_DELIVERY_EVENT_NAMES.recorded
    ) {
      const recorded =
        event.eventName === REMOTE_PUSH_TEST_DELIVERY_EVENT_NAMES.recorded
          ? decodeRemotePushTestDeliveryRecordedV1(event.payload)
          : decodeRemotePushSummaryDeliveryRecordedV1(event.payload);
      if (recorded.outcome === "destination-gone") return;
      connection
        .prepare(
          `INSERT OR REPLACE INTO push_delivery_last_without_thread (
             host_id, device_id, outcome, failure_category, recorded_at, last_sequence
           ) VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(
          String(recorded.hostId),
          String(recorded.deviceId),
          recorded.outcome,
          recorded.failureCategory ?? null,
          String(recorded.recordedAt),
          event.globalSequence,
        );
      return;
    }
    if (event.eventName !== REMOTE_PUSH_DELIVERY_EVENT_NAMES.recorded) return;
    const recorded = decodeRemotePushDeliveryRecordedV1(event.payload);
    if (recorded.outcome === "destination-gone") return;
    connection
      .prepare(
        `INSERT OR REPLACE INTO push_delivery_recent (
           event_id, host_id, device_id, thread_id, kind, outcome, failure_category,
           recorded_at, last_sequence
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        String(event.eventId),
        String(recorded.hostId),
        String(recorded.deviceId),
        recorded.threadId,
        recorded.kind,
        recorded.outcome,
        recorded.failureCategory ?? null,
        String(recorded.recordedAt),
        event.globalSequence,
      );
  }
}

/**
 * Reads one device's own recent push delivery receipts, newest first, bounded
 * to the last 7 days and at most 100 entries. Callers must pass hostId and
 * deviceId strictly from the authenticated principal.
 */
export function readRecentPushDeliveries(
  connection: SqliteConnection,
  input: {
    readonly hostId: string;
    readonly deviceId: string;
    readonly now: string;
    readonly windowDays?: number;
    readonly limit?: number;
  },
): ReadonlyArray<RemotePushDeliveryItemV1> {
  const windowDays = input.windowDays ?? DEFAULT_WINDOW_DAYS;
  const limit = Math.max(1, Math.min(input.limit ?? DEFAULT_LIMIT, MAX_LIMIT));
  const nowMs = Date.parse(input.now);
  const cutoff = Number.isFinite(nowMs)
    ? new Date(nowMs - windowDays * DAY_MS).toISOString()
    : input.now;
  const rows = connection
    .prepare(
      `SELECT thread_id, kind, outcome, recorded_at,
              json_extract(receipt.payload_json, '$.taskUpdate') AS task_update
       FROM push_delivery_recent AS delivery
       LEFT JOIN event_journal AS receipt ON receipt.event_id = delivery.event_id
       WHERE delivery.host_id = ? AND delivery.device_id = ? AND delivery.recorded_at >= ?
       ORDER BY recorded_at DESC, last_sequence DESC
       LIMIT ?`,
    )
    .all(input.hostId, input.deviceId, cutoff, limit) as ReadonlyArray<{
    readonly thread_id: string;
    readonly kind: RemotePushDeliveryItemV1["kind"];
    readonly task_update: RemotePushDeliveryItemV1["taskUpdate"] | null;
    readonly outcome: RemotePushDeliveryItemV1["outcome"];
    readonly recorded_at: string;
  }>;
  return rows.map((row) => ({
    threadId: row.thread_id,
    kind: row.kind,
    ...(row.task_update ? { taskUpdate: row.task_update } : {}),
    outcome: row.outcome,
    recordedAt: row.recorded_at as UtcTimestamp,
  }));
}

export interface LastPushDeliveryOfDevice {
  readonly deviceId: string;
  readonly outcome: RemotePushDeliveryItemV1["outcome"];
  readonly failureCategory?: string;
  readonly recordedAt: string;
}

/**
 * Each device's newest receipt on this host, for the desktop's list of
 * receiving devices, counting a test notification and the held-back summary.
 * Only a local window may read it: unlike the phone's own read, it spans every
 * device.
 */
export function readLastPushDeliveryPerDevice(
  connection: SqliteConnection,
  input: { readonly hostId: string },
): ReadonlyArray<LastPushDeliveryOfDevice> {
  const rows = connection
    .prepare(
      `WITH receipts AS (
         SELECT device_id, outcome, failure_category, recorded_at, last_sequence
         FROM push_delivery_recent WHERE host_id = ?
         UNION ALL
         SELECT device_id, outcome, failure_category, recorded_at, last_sequence
         FROM push_delivery_last_without_thread WHERE host_id = ?
       )
       SELECT device_id, outcome, failure_category, recorded_at
       FROM receipts AS recent
       WHERE NOT EXISTS (
         SELECT 1 FROM receipts AS newer
         WHERE newer.device_id = recent.device_id
           AND (newer.recorded_at > recent.recorded_at
             OR (newer.recorded_at = recent.recorded_at AND newer.last_sequence > recent.last_sequence))
       )
       ORDER BY device_id`,
    )
    .all(input.hostId, input.hostId) as ReadonlyArray<{
    readonly device_id: string;
    readonly outcome: RemotePushDeliveryItemV1["outcome"];
    readonly failure_category: string | null;
    readonly recorded_at: string;
  }>;
  return rows.map((row) => ({
    deviceId: row.device_id,
    outcome: row.outcome,
    ...(row.failure_category === null ? {} : { failureCategory: row.failure_category }),
    recordedAt: row.recorded_at,
  }));
}
