import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { THREAD_PROTOCOL } from "@octant/contracts/thread-protocol";
import { decodeThreadId } from "@octant/contracts";
import { THREAD_RETENTION_EVENT_NAMES } from "@octant/contracts/thread-retention";
import { afterEach, describe, expect, it } from "vitest";
import { CodeEvidenceStore } from "../checkout/codeEvidenceStore";
import { applyMigrations, MIGRATIONS } from "./migrations";
import { sweepPurgeLeftovers } from "./purgeLeftoverSweep";
import { openSqlite, type SqliteConnection } from "./sqlitePort";
import {
  THREAD_RETENTION_AGGREGATE,
  THREAD_RETENTION_AGGREGATE_ID,
} from "./threadRetentionProjection";

const directories: Array<string> = [];
const now = "2026-10-26T12:00:00.000Z";
const actorId = "c7320000-0000-4000-8000-0000000000a1";

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("purge leftover sweep", () => {
  it("erases the records and text earlier purges left, and nothing of a thread that is still here", () => {
    const { connection, evidence } = openStore();
    const gone = randomUUID();
    purge(connection, gone);
    const left = plantThread(connection, evidence, gone);
    const here = randomUUID();
    const kept = plantThread(connection, evidence, here);
    connection
      .prepare(
        `INSERT INTO projection_checkpoints (projection_name, last_sequence, updated_at)
         VALUES ('fixture', ?, ?)`,
      )
      .run(head(connection), now);
    // What holds the store's head belongs to the purged thread too.
    const last = plant(connection, "thread-goal", { goal: { threadId: gone, text: "last" } });
    connection.prepare(`UPDATE projection_checkpoints SET last_sequence = ?`).run(head(connection));

    expect(sweepPurgeLeftovers(connection)).toEqual({
      status: "swept",
      recordsRemoved: left.records.length + 1,
      textsRemoved: left.texts.length,
    });

    for (const id of [...left.records, last]) {
      expect(eventsOf(connection, id)).toBe(0);
      expect(headsOf(connection, id)).toBe(0);
    }
    for (const id of left.texts) expect(textStored(connection, id)).toBe(false);
    expect(rowsOf(connection, gone)).toEqual([0, 0, 0, 0]);

    for (const id of kept.records) expect(eventsOf(connection, id)).toBeGreaterThan(0);
    for (const id of kept.texts) expect(textStored(connection, id)).toBe(true);
    expect(rowsOf(connection, here)).toEqual([1, 1, 1, 1]);
    // A projection caught up with the journal stays caught up.
    expect(connection.prepare(`SELECT last_sequence FROM projection_checkpoints`).get()).toEqual({
      last_sequence: head(connection),
    });
    expect(connection.pragma("foreign_keys")).toEqual([{ foreign_keys: 1 }]);
  });

  it("keeps what another thread still uses, and a record that also names one", () => {
    const { connection, evidence } = openStore();
    const gone = randomUUID();
    const here = randomUUID();
    purge(connection, gone);
    const named = evidence.put("both threads hold this reply").contentId;
    const typed = evidence.put("yes").contentId;
    evidence.put("yes", { sentFor: decodeThreadId(here) });
    ledger(connection, gone, [named, typed]);
    insertEvent(connection, THREAD_PROTOCOL.checkoutOperation, randomUUID(), {
      threadId: here,
      event: { kind: "reply", content: { contentId: named } },
    });
    const moved = plant(connection, "product-feedback-note", { note: { threadId: gone } });
    insertEvent(connection, "product-feedback-note", moved, { note: { threadId: here } }, 2);
    connection
      .prepare(
        `INSERT INTO product_feedback_projection
         VALUES (?, ?, 'pending', '{}', 2, ?)`,
      )
      .run(moved, gone, head(connection));

    expect(sweepPurgeLeftovers(connection)).toEqual({
      status: "swept",
      recordsRemoved: 0,
      textsRemoved: 0,
    });
    expect(textStored(connection, named)).toBe(true);
    expect(textStored(connection, typed)).toBe(true);
    expect(eventsOf(connection, moved)).toBe(2);
    expect(rowsOf(connection, gone)).toEqual([0, 1, 0, 0]);
  });

  it("keeps a Code text nothing ties to a purged thread", () => {
    const { connection, evidence } = openStore();
    purge(connection, randomUUID());
    const unnamed = evidence.put("an old typed answer no record names").contentId;
    sweepPurgeLeftovers(connection);
    expect(textStored(connection, unnamed)).toBe(true);
  });

  it.each([
    {
      name: "a purge cut off before it erased left the thread's own events",
      still: (connection: SqliteConnection, threadId: string) =>
        insertEvent(connection, "thread.checkout", threadId, { kind: "thread-created" }),
    },
    {
      name: "the thread is still listed",
      still: (connection: SqliteConnection, threadId: string) =>
        connection
          .prepare(
            `INSERT INTO thread_projection (
               thread_id, stream, lifecycle, schema_version, thread_json, aggregate_version,
               updated_at, last_sequence
             ) VALUES (?, 'thread.text', 'active', 1, '{}', 1, ?, 1)`,
          )
          .run(threadId, now),
    },
  ])("leaves a thread alone when $name", ({ still }) => {
    const { connection, evidence } = openStore();
    const threadId = randomUUID();
    purge(connection, threadId);
    const planted = plantThread(connection, evidence, threadId);
    still(connection, threadId);

    expect(sweepPurgeLeftovers(connection)).toEqual({
      status: "swept",
      recordsRemoved: 0,
      textsRemoved: 0,
    });
    for (const id of planted.records) expect(eventsOf(connection, id)).toBeGreaterThan(0);
    for (const id of planted.texts) expect(textStored(connection, id)).toBe(true);
  });

  it("runs once, and a sweep that fails leaves everything for the next start", () => {
    const { connection, evidence } = openStore();
    const gone = randomUUID();
    purge(connection, gone);
    const left = plantThread(connection, evidence, gone);
    connection.exec(
      `CREATE TRIGGER refuse_text_erase BEFORE DELETE ON checkout_evidence_content_store
       BEGIN SELECT RAISE(ABORT, 'refused'); END`,
    );
    expect(() => sweepPurgeLeftovers(connection)).toThrow("refused");
    for (const id of left.records) expect(eventsOf(connection, id)).toBeGreaterThan(0);
    expect(rowsOf(connection, gone)).toEqual([1, 1, 1, 1]);

    connection.exec(`DROP TRIGGER refuse_text_erase`);
    expect(sweepPurgeLeftovers(connection)).toMatchObject({
      recordsRemoved: left.records.length,
      textsRemoved: left.texts.length,
    });

    const later = randomUUID();
    purge(connection, later);
    const after = plant(connection, "thread-goal", { goal: { threadId: later } });
    expect(sweepPurgeLeftovers(connection)).toEqual({ status: "not-pending" });
    expect(eventsOf(connection, after)).toBe(1);
  });

  it("has nothing to do in a store that purged no thread", () => {
    const { connection, evidence } = openStore();
    const planted = plantThread(connection, evidence, randomUUID());
    expect(sweepPurgeLeftovers(connection)).toEqual({
      status: "swept",
      recordsRemoved: 0,
      textsRemoved: 0,
    });
    for (const id of planted.records) expect(eventsOf(connection, id)).toBeGreaterThan(0);
  });
});

function openStore() {
  const directory = mkdtempSync(join(tmpdir(), "octant-purge-sweep-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => now);
  return { connection, evidence: new CodeEvidenceStore({ connection }) };
}

/** What a purge records, in the journal alone: its projection may be waiting for a rebuild. */
function purge(connection: SqliteConnection, threadId: string): void {
  insertEvent(
    connection,
    THREAD_RETENTION_AGGREGATE,
    THREAD_RETENTION_AGGREGATE_ID,
    { kind: "thread-purged", mode: "code", threadId, purgedAt: now },
    eventsOf(connection, THREAD_RETENTION_AGGREGATE_ID) + 1,
    THREAD_RETENTION_EVENT_NAMES.threadPurged,
  );
}

/** Every record an earlier purge left of a thread, with its rows and its stored text. */
function plantThread(connection: SqliteConnection, evidence: CodeEvidenceStore, threadId: string) {
  const text = (place: string) => evidence.put(`${threadId} ${place}`);
  const diff = text("reviewed diff");
  const crop = text("feedback crop");
  const output = text("test output");
  const reply = text("reply");
  const own = { threadId, text: "private" };
  const finding = plant(connection, "code-review-finding", {
    finding: { ...own, anchor: { diff } },
  });
  const note = plant(connection, "product-feedback-note", { note: { ...own, crop } });
  const work = plant(connection, THREAD_PROTOCOL.checkoutRuntime, {
    work: { ...own, evidenceContentId: output.contentId },
  });
  const loop = plant(connection, "goal-loop", { loop: own });
  // Only a loop's first event names its thread.
  insertEvent(connection, "goal-loop", loop, { loopId: loop, progress: "private" }, 2);
  insertEvent(connection, "thread-work-list", threadId, { workItem: own });
  recordHead(connection, threadId);
  // The purge keeps the ledger, which names the messages it counted.
  ledger(connection, threadId, [reply.contentId]);
  const last = head(connection);
  connection
    .prepare(
      `INSERT INTO checkout_review_projection VALUES (?, ?, 'c', 'f', 'note', 'open', 1, '{}', 1, ?, ?)`,
    )
    .run(finding, threadId, now, last);
  connection
    .prepare(`INSERT INTO product_feedback_projection VALUES (?, ?, 'pending', '{}', 1, ?)`)
    .run(note, threadId, last);
  connection
    .prepare(
      `INSERT INTO checkout_runtime_projection (
         runtime_work_id, thread_id, work_kind, state, schema_version, work_json,
         aggregate_version, updated_at, last_sequence
       ) VALUES (?, ?, 'test', 'completed', 1, '{}', 1, ?, ?)`,
    )
    .run(work, threadId, now, last);
  connection.pragma("foreign_keys = OFF");
  connection
    .prepare(`INSERT INTO thread_work_item_projection VALUES (?, 'item', 1, '{}', 1, ?)`)
    .run(threadId, last);
  connection.pragma("foreign_keys = ON");
  return {
    records: [
      finding,
      note,
      work,
      loop,
      plant(connection, "thread-goal", { goal: own }),
      plant(connection, "thread-plan", { plan: own }),
      plant(connection, "work-request", { request: own }),
      threadId,
    ],
    texts: [diff, crop, output, reply].map((stored) => stored.contentId),
  };
}

function plant(connection: SqliteConnection, stream: string, payload: unknown): string {
  const id = randomUUID();
  insertEvent(connection, stream, id, payload);
  recordHead(connection, id);
  return id;
}

function ledger(connection: SqliteConnection, threadId: string, contentIds: ReadonlyArray<string>) {
  insertEvent(connection, "context-ledger", threadId, {
    sources: contentIds.map((id) => ({
      kind: "message",
      referenceId: `${randomUUID()}:assistant:${id}`,
    })),
  });
}

function insertEvent(
  connection: SqliteConnection,
  stream: string,
  aggregateId: string,
  payload: unknown,
  version = 1,
  eventName = "fixture.planted@1",
): void {
  connection
    .prepare(
      `INSERT INTO event_journal (
        event_id, stream, aggregate_id, aggregate_version, event_name, event_version,
        correlation_id, actor_kind, actor_id, occurred_at, payload_json, host_id
      ) VALUES (?, ?, ?, ?, ?, 1, ?, 'system', ?, ?, ?, 'local')`,
    )
    .run(
      randomUUID(),
      stream,
      aggregateId,
      version,
      eventName,
      randomUUID(),
      actorId,
      now,
      JSON.stringify(payload),
    );
}

function recordHead(connection: SqliteConnection, aggregateId: string): void {
  connection
    .prepare(
      `INSERT INTO aggregate_heads (stream, aggregate_id, aggregate_version, last_sequence)
       SELECT stream, aggregate_id, max(aggregate_version), max(global_sequence)
       FROM event_journal WHERE aggregate_id = ? GROUP BY stream, aggregate_id`,
    )
    .run(aggregateId);
}

const count = (connection: SqliteConnection, sql: string, ...values: ReadonlyArray<unknown>) =>
  (connection.prepare(sql).get(...values) as { readonly total: number }).total;

const head = (connection: SqliteConnection) =>
  count(connection, `SELECT max(global_sequence) AS total FROM event_journal`);

/** Events of a record; the ledger a purge keeps is not one of them. */
const eventsOf = (connection: SqliteConnection, aggregateId: string) =>
  count(
    connection,
    `SELECT count(*) AS total FROM event_journal
     WHERE aggregate_id = ? AND stream NOT IN ('context-ledger', 'thread.checkout')`,
    aggregateId,
  );

const headsOf = (connection: SqliteConnection, aggregateId: string) =>
  count(
    connection,
    `SELECT count(*) AS total FROM aggregate_heads WHERE aggregate_id = ?`,
    aggregateId,
  );

const textStored = (connection: SqliteConnection, contentId: string) =>
  count(
    connection,
    `SELECT count(*) AS total FROM checkout_evidence_content_store WHERE content_id = ?`,
    contentId,
  ) === 1;

const rowsOf = (connection: SqliteConnection, threadId: string) =>
  [
    "checkout_review_projection",
    "product_feedback_projection",
    "checkout_runtime_projection",
    "thread_work_item_projection",
  ].map((table) =>
    count(connection, `SELECT count(*) AS total FROM ${table} WHERE thread_id = ?`, threadId),
  );
