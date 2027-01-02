import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { THREAD_RETENTION_EVENT_NAMES } from "@octant/contracts/thread-retention";
import { purgedThreads } from "./purgeLeftoverSweep";
import type { SqliteConnection } from "./sqlitePort";
import { THREAD_RETENTION_AGGREGATE } from "./threadRetentionProjection";

export type UnnamedCheckoutTextSweepReport =
  | { readonly status: "not-pending" }
  | { readonly status: "swept"; readonly textsRemoved: number };

const PENDING_SWEEP = "unnamed-checkout-text";
const UUID_TEXT = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const UUID_EXACT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SCAN_PAGE_ROWS = 1_000;

/** What a host keeps beside the journal that could mention a checkout text. */
const KEPT_OUTSIDE_THE_JOURNAL: ReadonlyArray<{ readonly table: string; readonly text: string }> = [
  { table: "agent_run_content_store", text: "body_text" },
  { table: "thread_background_task_store", text: "tasks_json" },
];

/**
 * One-time erasure of the old checkout text that no record mentions.
 *
 * Purges once erased a thread's records and left its stored text, so most of
 * what they left is text nothing names and nothing in Octant can open. Nothing
 * ties such a text to its thread either, so a little of it may belong to a
 * thread that is still here: an answer typed before the host kept which thread
 * a text was sent for.
 *
 * Doubt keeps the data. A text goes only when it was stored before the last
 * purge of a checkout thread, was sent for no thread the host kept, and its id is
 * mentioned in no event, agent run result or background task list, which are the
 * places that can name one. That is wider than what a purge looks at, which is
 * the keys a record refers to a text by: any mention there keeps it, and only
 * the context ledger of a purged thread does not count, because it names the
 * messages it counted and opens none. A host that purged
 * no checkout thread loses nothing. It runs before any service starts, so no text
 * can be waiting for the event that will name it.
 */
export function sweepUnnamedCheckoutText(
  connection: SqliteConnection,
): UnnamedCheckoutTextSweepReport {
  const pending = connection
    .prepare(`SELECT 1 AS pending FROM pending_session_sweep WHERE sweep = ?`)
    .get(PENDING_SWEEP);
  if (pending === undefined) return { status: "not-pending" };
  // One transaction, so the queued sweep is cleared only with its erasure.
  return connection.transaction((): UnnamedCheckoutTextSweepReport => {
    const unnamed = textsSentForNoThread(connection);
    if (unnamed.size > 0) keepMentioned(connection, unnamed);
    const remove = connection.prepare(
      `DELETE FROM checkout_evidence_content_store WHERE content_id = ?`,
    );
    for (const id of unnamed) remove.run(id);
    connection.prepare(`DELETE FROM pending_session_sweep WHERE sweep = ?`).run(PENDING_SWEEP);
    return { status: "swept", textsRemoved: unnamed.size };
  })();
}

/** The texts from before the last purge of a checkout thread that were sent for no thread. */
function textsSentForNoThread(connection: SqliteConnection): Set<string> {
  const rows = connection
    .prepare(
      `SELECT content_id FROM checkout_evidence_content_store AS stored
       WHERE created_at < (
           SELECT max(occurred_at) FROM event_journal
           WHERE stream = ? AND event_name = ? AND json_extract(payload_json, '$.mode') = ?
         )
         AND NOT EXISTS (
           SELECT 1 FROM checkout_evidence_thread_store AS sent
           WHERE sent.content_id = stored.content_id
         )`,
    )
    .all(
      THREAD_RETENTION_AGGREGATE,
      THREAD_RETENTION_EVENT_NAMES.threadPurged,
      THREAD_ROUTE.checkout,
    ) as ReadonlyArray<{ readonly content_id: string }>;
  // An id the text match below could miss is never called unmentioned.
  return new Set(rows.map((row) => row.content_id).filter((id) => UUID_EXACT.test(id)));
}

/** Takes out of `texts` every one that something kept mentions. */
function keepMentioned(connection: SqliteConnection, texts: Set<string>): void {
  const keep = (text: string) => {
    for (const [id] of text.matchAll(UUID_TEXT)) texts.delete(id.toLowerCase());
  };
  const purged = new Set(purgedThreads(connection).map((thread) => thread.threadId));
  const events = connection.prepare(
    `SELECT global_sequence, stream, aggregate_id, payload_json FROM event_journal
     WHERE global_sequence > ? ORDER BY global_sequence LIMIT ?`,
  );
  for (let after = 0; texts.size > 0;) {
    const page = events.all(after, SCAN_PAGE_ROWS) as ReadonlyArray<{
      readonly global_sequence: number;
      readonly stream: string;
      readonly aggregate_id: string;
      readonly payload_json: string;
    }>;
    for (const row of page) {
      after = row.global_sequence;
      if (row.stream === "context-ledger" && purged.has(row.aggregate_id)) continue;
      keep(row.payload_json);
    }
    if (page.length < SCAN_PAGE_ROWS) break;
  }
  for (const { table, text } of KEPT_OUTSIDE_THE_JOURNAL) {
    const records = connection.prepare(
      `SELECT rowid AS row_id, ${text} AS kept FROM ${table}
       WHERE rowid > ? ORDER BY rowid LIMIT ?`,
    );
    for (let after = 0; texts.size > 0;) {
      const page = records.all(after, SCAN_PAGE_ROWS) as ReadonlyArray<{
        readonly row_id: number;
        readonly kept: string;
      }>;
      for (const row of page) {
        after = row.row_id;
        keep(row.kept);
      }
      if (page.length < SCAN_PAGE_ROWS) break;
    }
  }
}
