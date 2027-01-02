import { THREAD_PROTOCOL, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { THREAD_RETENTION_EVENT_NAMES } from "@octant/contracts/thread-retention";
import { THREAD_STREAM_BY_ROUTE } from "@octant/contracts/thread-route";
import { collectEvidenceOfThread, deleteEvidenceNoThreadUses } from "./checkoutEvidenceReferences";
import { forgetKeptRows } from "./keptRows";
import type { SqliteConnection } from "./sqlitePort";
import { THREAD_RETENTION_AGGREGATE } from "./threadRetentionProjection";
import { eraseAggregates } from "./unrecordedSessionSweep";

export type PurgeLeftoverSweepReport =
  | { readonly status: "not-pending" }
  | {
      readonly status: "swept";
      readonly recordsRemoved: number;
      readonly textsRemoved: number;
    };

interface LeftoverRecord {
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly threadId: string;
}

const PENDING_SWEEP = "purge-leftovers";

/**
 * The records a purge once left behind: each names its thread only inside
 * itself, at `path`. `rows` is the projection that shows it, by the column that
 * holds the record's own id.
 */
const LEFT_BEHIND: ReadonlyArray<{
  readonly stream: string;
  readonly path: string;
  readonly rows?: { readonly table: string; readonly id: string };
}> = [
  {
    stream: "code-review-finding",
    path: "$.finding.threadId",
    rows: { table: "checkout_review_projection", id: "finding_id" },
  },
  {
    stream: "product-feedback-note",
    path: "$.note.threadId",
    rows: { table: "product_feedback_projection", id: "note_id" },
  },
  {
    stream: THREAD_PROTOCOL.checkoutRuntime,
    path: "$.work.threadId",
    rows: { table: "checkout_runtime_projection", id: "runtime_work_id" },
  },
  { stream: "thread-goal", path: "$.goal.threadId" },
  { stream: "goal-loop", path: "$.loop.threadId" },
  { stream: "thread-plan", path: "$.plan.threadId" },
  { stream: "work-request", path: "$.request.threadId" },
  {
    // A thread's to-dos are one record under the thread's own id.
    stream: "thread-work-list",
    path: "$.workItem.threadId",
    rows: { table: "thread_work_item_projection", id: "thread_id" },
  },
];
const UUID_TEXT = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const LEDGER_PAGE_ROWS = 1_000;

/**
 * One-time erasure of what earlier purges left of the threads they purged.
 *
 * A purge once missed the records that name their thread only inside
 * themselves (review comments, feedback notes, runtime work, a goal and its
 * loop, a plan, requests and to-dos) and every text Code keeps outside the
 * journal. This gives those threads what a purge does today, with the same
 * rule for a text: it goes only when no other record names it and it was sent
 * for no other thread.
 *
 * Doubt keeps the data. A tombstone alone does not prove a thread is gone: a
 * purge records it before it erases, so one cut off in between, and an id
 * whose thread is still here, are left alone. A record that also names a
 * thread that was not purged stays. A text goes only when something ties it to
 * the purged thread: a record above, or the context ledger a purge keeps for
 * accounting, which names the messages a compaction counted. Other old text is
 * for `sweepUnnamedCheckoutText`. It runs before any service starts, so no purge or
 * client is at work, and before any rebuild of the projections, which
 * cannot replay a purged thread's to-dos. So it reads who was purged from the
 * journal, and not from the projection a rebuild may be about to repair.
 */
export function sweepPurgeLeftovers(connection: SqliteConnection): PurgeLeftoverSweepReport {
  const pending = connection
    .prepare(`SELECT 1 AS pending FROM pending_session_sweep WHERE sweep = ?`)
    .get(PENDING_SWEEP);
  if (pending === undefined) return { status: "not-pending" };
  connection.pragma("foreign_keys = OFF");
  try {
    // One transaction, so the queued sweep is cleared only with its erasure.
    return connection.transaction((): PurgeLeftoverSweepReport => {
      const purged = purgedThreads(connection);
      const records = recordsLeftBehind(
        connection,
        purged.map((thread) => thread.threadId),
      );
      const texts = new Set<string>();
      for (const { threadId, checkout } of purged) {
        const own = records.filter((record) => record.threadId === threadId);
        for (const id of collectEvidenceOfThread(connection, threadId, own)) texts.add(id);
        if (checkout) for (const id of textsInLedger(connection, threadId)) texts.add(id);
      }
      for (const { stream, rows } of LEFT_BEHIND) {
        if (rows === undefined) continue;
        const remove = connection.prepare(`DELETE FROM ${rows.table} WHERE ${rows.id} = ?`);
        for (const record of records)
          if (record.aggregateType === stream) remove.run(record.aggregateId);
      }
      if (records.length > 0) eraseAggregates(connection, records);
      // After the records are gone, so only what another thread still uses stays.
      const textsRemoved = texts.size === 0 ? 0 : deleteEvidenceNoThreadUses(connection, texts);
      connection.prepare(`DELETE FROM pending_session_sweep WHERE sweep = ?`).run(PENDING_SWEEP);
      return { status: "swept", recordsRemoved: records.length, textsRemoved };
    })();
  } finally {
    connection.pragma("foreign_keys = ON");
    forgetKeptRows(connection);
  }
}

/** The purged threads nothing of which is left but what a cleanup erases. */
export function purgedThreads(
  connection: SqliteConnection,
): ReadonlyArray<{ readonly threadId: string; readonly checkout: boolean }> {
  const rows = connection
    .prepare(
      `SELECT purged.thread_id, max(purged.mode = ?) AS checkout
       FROM (
         SELECT json_extract(payload_json, '$.threadId') AS thread_id,
                json_extract(payload_json, '$.mode') AS mode
         FROM event_journal WHERE stream = ? AND event_name = ?
       ) AS purged
       WHERE NOT EXISTS (
           SELECT 1 FROM event_journal
           WHERE stream IN (SELECT value FROM json_each(?)) AND aggregate_id = purged.thread_id
         )
         AND NOT EXISTS (
           SELECT 1 FROM thread_projection WHERE thread_id = purged.thread_id
         )
       GROUP BY purged.thread_id ORDER BY purged.thread_id`,
    )
    .all(
      THREAD_ROUTE.checkout,
      THREAD_RETENTION_AGGREGATE,
      THREAD_RETENTION_EVENT_NAMES.threadPurged,
      JSON.stringify(Object.values(THREAD_STREAM_BY_ROUTE)),
    ) as ReadonlyArray<{ readonly thread_id: string; readonly checkout: number }>;
  return rows.map((row) => ({ threadId: row.thread_id, checkout: row.checkout === 1 }));
}

/**
 * The records that name one of the given threads and no thread that is not
 * among them. A goal loop names its thread in its first event alone, so a
 * record is judged by all its events.
 */
function recordsLeftBehind(
  connection: SqliteConnection,
  threadIds: ReadonlyArray<string>,
): ReadonlyArray<LeftoverRecord> {
  if (threadIds.length === 0) return [];
  const threads = JSON.stringify(threadIds);
  const named = connection.prepare(
    `SELECT aggregate_id, min(thread_id) AS thread_id FROM (
       SELECT aggregate_id, json_extract(payload_json, ?) AS thread_id
       FROM event_journal WHERE stream = ? AND aggregate_version > 0
     )
     GROUP BY aggregate_id
     HAVING count(thread_id) > 0
       AND sum(
         thread_id IS NOT NULL AND thread_id NOT IN (SELECT value FROM json_each(?))
       ) = 0`,
  );
  return LEFT_BEHIND.flatMap(({ stream, path }) =>
    (
      named.all(path, stream, threads) as ReadonlyArray<{
        readonly aggregate_id: string;
        readonly thread_id: string;
      }>
    ).map((row) => ({
      aggregateType: stream,
      aggregateId: row.aggregate_id,
      threadId: row.thread_id,
    })),
  );
}

/** The stored Code texts a purged thread's own context ledger still names, each inside a longer id. */
function textsInLedger(connection: SqliteConnection, threadId: string): ReadonlySet<string> {
  const page = connection.prepare(
    `SELECT global_sequence, payload_json FROM event_journal
     WHERE stream = 'context-ledger' AND aggregate_id = ? AND global_sequence > ?
     ORDER BY global_sequence LIMIT ?`,
  );
  const stored = connection.prepare(
    `SELECT 1 FROM checkout_evidence_content_store WHERE content_id = ?`,
  );
  const named = new Set<string>();
  const looked = new Set<string>();
  for (let after = 0; ;) {
    const rows = page.all(threadId, after, LEDGER_PAGE_ROWS) as ReadonlyArray<{
      readonly global_sequence: number;
      readonly payload_json: string;
    }>;
    for (const row of rows) {
      after = row.global_sequence;
      for (const [id] of row.payload_json.matchAll(UUID_TEXT)) {
        if (looked.has(id)) continue;
        looked.add(id);
        if (stored.get(id) !== undefined) named.add(id);
      }
    }
    if (rows.length < LEDGER_PAGE_ROWS) return named;
  }
}
