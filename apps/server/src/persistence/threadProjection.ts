import { keptRowsOf } from "./keptRows";
import { immutableProjection } from "./immutableProjection";
import {
  decodePersistedThreadWithCheckout,
  FolderThreadCreated,
  FolderThreadUpdated,
  FolderThreadCompletionConfirmed,
  type AggregateVersion,
  type UsageResumeThreadState,
  type EventEnvelope,
  type ThreadRoute,
  type Thread,
  type ThreadId,
  decodeThread,
} from "@octant/contracts";
import { threadRoute } from "@octant/domain/thread-policy";
import { Schema } from "effect";
import type { Projection } from "./projection";
import type { SqliteConnection } from "./sqlitePort";
import {
  THREAD_STREAM_BY_ROUTE,
  threadRouteForStream,
  UNIQUE_THREAD_SOURCE_SQL,
} from "./threadIdentity";
import { decodeUsageResumeRow, readUsageResumeState } from "./usageResumeProjection";

const THREAD_SCHEMA_VERSION = 1;

/** The snapshot comes from a validated event. The original stream remains
 * part of its key for old databases containing two occurrences of one ID. */
export function projectThread(
  connection: SqliteConnection,
  thread: Thread,
  event: Pick<
    EventEnvelope,
    "aggregateType" | "aggregateId" | "aggregateVersion" | "globalSequence"
  >,
): void {
  if (
    THREAD_STREAM_BY_ROUTE[threadRoute(thread)] !== event.aggregateType ||
    String(thread.id) !== String(event.aggregateId) ||
    thread.version !== event.aggregateVersion
  )
    throw new Error("Thread projection event envelope is inconsistent");
  connection
    .prepare(`
    INSERT INTO thread_projection (
      thread_id, stream, project_id, checkout_id, lifecycle, schema_version,
      thread_json, aggregate_version, updated_at, last_sequence
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (thread_id, stream) DO UPDATE SET
      project_id = excluded.project_id,
      checkout_id = excluded.checkout_id,
      lifecycle = excluded.lifecycle,
      schema_version = excluded.schema_version,
      thread_json = excluded.thread_json,
      aggregate_version = excluded.aggregate_version,
      updated_at = excluded.updated_at,
      last_sequence = excluded.last_sequence
    WHERE excluded.aggregate_version > thread_projection.aggregate_version
       OR (excluded.stream = 'thread.text'
           AND excluded.aggregate_version = thread_projection.aggregate_version
           AND excluded.last_sequence >= thread_projection.last_sequence)
  `)
    .run(
      thread.id,
      event.aggregateType,
      thread.projectId ?? null,
      thread.checkoutId ?? null,
      thread.lifecycle,
      THREAD_SCHEMA_VERSION,
      JSON.stringify(thread),
      event.aggregateVersion,
      thread.updatedAt,
      event.globalSequence,
    );
}

const STRICT_DECODE_OPTIONS = { onExcessProperty: "error" } as const;
const created = Schema.decodeUnknownSync(FolderThreadCreated, STRICT_DECODE_OPTIONS);
const updated = Schema.decodeUnknownSync(FolderThreadUpdated, STRICT_DECODE_OPTIONS);
const completed = Schema.decodeUnknownSync(FolderThreadCompletionConfirmed, STRICT_DECODE_OPTIONS);

/** Folder events used to have only a process-local listener. Give their
 * journal stream a checkpoint so existing stores catch up on first open. */
export class FolderThreadEvents implements Projection {
  readonly name = "thread-folder-snapshots";
  readonly dependencies = ["aggregate-heads"];
  readonly aggregateTypes = ["thread.folder"];

  reset(connection: SqliteConnection): void {
    connection.exec("DELETE FROM thread_projection WHERE stream = 'thread.folder'");
  }
  apply(connection: SqliteConnection, event: EventEnvelope): void {
    if (event.aggregateType !== "thread.folder" || event.eventVersion !== 1) return;
    switch (event.eventName) {
      case "thread.created@1":
        return projectThread(connection, created(event.payload).thread, event);
      case "thread.updated@1":
        return projectThread(connection, updated(event.payload).thread, event);
      case "thread.completion-confirmed@1":
        return projectThread(connection, completed(event.payload).thread, event);
    }
  }
}

export interface ThreadRow {
  readonly thread_id: string;
  readonly stream: string;
  readonly project_id: string | null;
  readonly checkout_id: string | null;
  readonly lifecycle: string;
  readonly schema_version: number;
  readonly thread_json: string;
  readonly aggregate_version: number;
  readonly updated_at: string;
}

export interface ListedThreadRow extends ThreadRow {
  readonly ur_resume_json: string | null;
  readonly ur_status: string | null;
  readonly ur_detail: string | null;
}

/** The stamp includes the stream. A scoped read of a legacy collision can
 * never reuse a cached record from its namesake. */
export function decodeThreadRow(connection: SqliteConnection, row: ThreadRow): Thread {
  return keptRowsOf(connection).threads.decode(
    row.thread_id,
    {
      schemaVersion: row.schema_version,
      aggregateVersion: row.aggregate_version,
      columns: [row.stream, row.project_id, row.checkout_id, row.lifecycle, row.updated_at],
      text: row.thread_json,
    },
    () => immutableProjection(decodeRecord(row)),
  );
}

/**
 * A saved thread as the host reads it. Threads saved while one could spread its
 * turns over several models still carry that pool. Nothing routes by it, so it
 * is left behind here and such a thread answers on its own model.
 */
export function storedThreadRecord(threadJson: string): unknown {
  const { multiModelPool: _retiredPool, ...record } = JSON.parse(threadJson) as Readonly<
    Record<string, unknown>
  >;
  return record;
}

function decodeRecord(row: ThreadRow): Thread {
  if (row.schema_version !== THREAD_SCHEMA_VERSION)
    throw new Error("unsupported thread projection schema version");
  // Pre-outcome checkout snapshots had no delivery outcome. The versioned
  // decoder supplies the old default before the record enters the host.
  const value = storedThreadRecord(row.thread_json);
  const thread =
    row.checkout_id === null ? decodeThread(value) : decodePersistedThreadWithCheckout(value);
  if (
    thread.id !== row.thread_id ||
    thread.version !== row.aggregate_version ||
    (thread.projectId ?? null) !== row.project_id ||
    (thread.checkoutId ?? null) !== row.checkout_id ||
    thread.lifecycle !== row.lifecycle ||
    thread.updatedAt !== row.updated_at ||
    threadRoute(thread) !== threadRouteForStream(row.stream)
  )
    throw new Error("Inconsistent thread projection");
  return thread;
}

const SNAPSHOT_COLUMNS = `t.*, r.resume_json AS ur_resume_json, r.status AS ur_status, r.detail AS ur_detail`;
const SNAPSHOT_SOURCE = `thread_projection t
  LEFT JOIN usage_resume_projection r
    ON r.stream = t.stream AND r.aggregate_id = t.thread_id`;

/** An ID without a legacy namespace may resolve only to one journal stream.
 * Even a stream whose projection is missing must prevent a mistaken match. */
export function readThread(connection: SqliteConnection, id: ThreadId): Thread | undefined {
  const row = connection
    .prepare(`
    SELECT ${SNAPSHOT_COLUMNS}, h.aggregate_version AS head_version
    FROM ${SNAPSHOT_SOURCE}
    LEFT JOIN aggregate_heads h
      ON h.stream = t.stream AND h.aggregate_id = t.thread_id
    WHERE t.thread_id = ? AND ${UNIQUE_THREAD_SOURCE_SQL}
  `)
    .get(id) as (ListedThreadRow & { readonly head_version: AggregateVersion | null }) | undefined;
  if (row === undefined) return undefined;
  const thread = listedThread(connection, row);
  // Turns and attachments can advance the stream between full snapshots.
  // Commands must compare against the live head, after validating the snapshot
  // against its own version. A replay never rewrites the stored snapshot here.
  return row.stream === "thread.text" && row.head_version !== null
    ? { ...thread, version: row.head_version }
    : thread;
}

/** A scoped snapshot addresses a particular old event stream. Replay and
 * versioned adapters need the version written with the snapshot itself. */
export function readThreadSnapshot(
  connection: SqliteConnection,
  id: string,
  route: ThreadRoute,
  options?: { readonly storedOnly: boolean },
): Thread | undefined {
  const row = connection
    .prepare(`
      SELECT ${SNAPSHOT_COLUMNS} FROM ${SNAPSHOT_SOURCE}
      WHERE t.thread_id = ? AND t.stream = ?
    `)
    .get(id, THREAD_STREAM_BY_ROUTE[route]) as ListedThreadRow | undefined;
  if (row === undefined) return undefined;
  return options?.storedOnly ? decodeThreadRow(connection, row) : listedThread(connection, row);
}

export function listedThread(connection: SqliteConnection, row: ListedThreadRow): Thread {
  return withResume(
    decodeThreadRow(connection, row),
    decodeUsageResumeRow({
      resume_json: row.ur_resume_json,
      status: row.ur_status,
      detail: row.ur_detail,
    }),
  );
}

export function threadWithUsageResume(
  connection: SqliteConnection,
  stream: string,
  thread: Thread,
): Thread {
  return withResume(thread, readUsageResumeState(connection, stream, thread.id));
}

function withResume(thread: Thread, usageResume: UsageResumeThreadState | undefined): Thread {
  if (usageResume === undefined && thread.usageResume === undefined) return thread;
  const { usageResume: _embedded, ...rest } = thread;
  return immutableProjection(usageResume === undefined ? rest : { ...rest, usageResume });
}

export function listThreadSnapshots(
  connection: SqliteConnection,
  routes: ThreadRoute | ReadonlyArray<ThreadRoute>,
): ReadonlyArray<Thread> {
  const streams = (typeof routes === "string" ? [routes] : routes).map(
    (route) => THREAD_STREAM_BY_ROUTE[route],
  );
  if (streams.length === 0) return [];
  const rows = connection
    .prepare(`
    SELECT ${SNAPSHOT_COLUMNS} FROM ${SNAPSHOT_SOURCE}
    WHERE t.stream IN (${streams.map(() => "?").join(", ")})
      AND t.lifecycle != 'deleted'
    ORDER BY t.updated_at DESC, t.thread_id ASC
  `)
    .all(...streams) as ReadonlyArray<ListedThreadRow>;
  return rows.map((row) => listedThread(connection, row));
}
