import type { SqliteConnection } from "./sqlitePort";

/**
 * Who uses a stored Code text. `checkout_evidence_content_store` keeps each
 * text once, whoever stored it, and its rows name no thread. The journal says
 * which records use a row, and `checkout_evidence_thread_store` which threads a
 * text was sent for, since a typed answer, or a message reworded or refused
 * before its turn, is named by no event. In the journal every event that refers to one does so under
 * the key `contentId`, or `evidenceContentId` for runtime work. A new field
 * that refers to stored Code text has to use one of these two keys, or a purge
 * leaves its text behind or takes text that is still in use.
 *
 * The match is on the key and not on any id in the payload, because records a
 * purge keeps, such as the context ledger, can mention a content id as part of
 * a longer name. Payloads are written with `JSON.stringify`, so the same words
 * inside a person's text carry escaped quotes and never match.
 */
const EVIDENCE_REFERENCE = /"(?:contentId|evidenceContentId)"\s*:\s*"([^"\\]+)"/g;
/** In both keys, and cheap for SQLite to look for. */
const EVIDENCE_KEY_ENDING = `ontentId"`;
const SCAN_PAGE_ROWS = 1_000;

export function evidenceIdsNamedIn(payloadJson: string): ReadonlyArray<string> {
  return [...payloadJson.matchAll(EVIDENCE_REFERENCE)].flatMap(([, id]) =>
    id === undefined ? [] : [id],
  );
}

/**
 * The stored Code texts a thread uses: those its aggregates' events name and
 * those sent for it. Read before either is deleted.
 */
export function collectEvidenceOfThread(
  connection: SqliteConnection,
  threadId: string,
  aggregates: ReadonlyArray<{ readonly aggregateType: string; readonly aggregateId: string }>,
): ReadonlySet<string> {
  const events = connection.prepare(
    `SELECT payload_json FROM event_journal
     WHERE stream = ? AND aggregate_id = ? AND instr(payload_json, ?) > 0`,
  );
  const stored = connection.prepare(
    `SELECT 1 FROM checkout_evidence_content_store WHERE content_id = ?`,
  );
  const sent = connection
    .prepare(`SELECT content_id FROM checkout_evidence_thread_store WHERE thread_id = ?`)
    .all(threadId) as ReadonlyArray<{ readonly content_id: string }>;
  const named = new Set(sent.map((row) => row.content_id));
  for (const aggregate of aggregates) {
    const rows = events.all(
      aggregate.aggregateType,
      aggregate.aggregateId,
      EVIDENCE_KEY_ENDING,
    ) as ReadonlyArray<{ readonly payload_json: string }>;
    for (const row of rows) {
      for (const id of evidenceIdsNamedIn(row.payload_json)) {
        if (!named.has(id) && stored.get(id) !== undefined) named.add(id);
      }
    }
  }
  return named;
}

/**
 * Deletes those of the given texts that no event in the journal names any more
 * and that were sent for no other thread: one sent a moment ago is named only
 * once its turn starts. A text another thread also uses stays until that thread
 * is purged too. Returns how many it deleted.
 */
export function deleteEvidenceNoThreadUses(
  connection: SqliteConnection,
  candidates: ReadonlySet<string>,
): number {
  const unnamed = new Set(candidates);
  const page = connection.prepare(
    `SELECT global_sequence, payload_json FROM event_journal
     WHERE global_sequence > ? AND instr(payload_json, ?) > 0
     ORDER BY global_sequence LIMIT ?`,
  );
  for (let after = 0; unnamed.size > 0;) {
    const rows = page.all(after, EVIDENCE_KEY_ENDING, SCAN_PAGE_ROWS) as ReadonlyArray<{
      readonly global_sequence: number;
      readonly payload_json: string;
    }>;
    for (const row of rows) {
      for (const id of evidenceIdsNamedIn(row.payload_json)) unnamed.delete(id);
    }
    const last = rows.at(-1);
    if (last === undefined || rows.length < SCAN_PAGE_ROWS) break;
    after = last.global_sequence;
  }
  const remove = connection.prepare(
    `DELETE FROM checkout_evidence_content_store
     WHERE content_id = ? AND NOT EXISTS (
       SELECT 1 FROM checkout_evidence_thread_store AS sent
       WHERE sent.content_id = checkout_evidence_content_store.content_id
     )`,
  );
  let removed = 0;
  for (const id of unnamed) removed += remove.run(id).changes;
  return removed;
}
