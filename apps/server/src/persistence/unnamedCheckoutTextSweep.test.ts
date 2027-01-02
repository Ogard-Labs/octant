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
import { openSqlite, type SqliteConnection } from "./sqlitePort";
import {
  THREAD_RETENTION_AGGREGATE,
  THREAD_RETENTION_AGGREGATE_ID,
} from "./threadRetentionProjection";
import { sweepUnnamedCheckoutText } from "./unnamedCheckoutTextSweep";

const directories: Array<string> = [];
const before = "2026-10-26T11:00:00.000Z";
const purgedAt = "2026-10-26T12:00:00.000Z";
const after = "2026-10-26T13:00:00.000Z";

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("unnamed checkout text sweep", () => {
  it("erases the old text no record mentions, and keeps what one names or was sent for a thread", () => {
    const store = openStore();
    purge(store.connection, randomUUID());
    const unnamed = [store.put("an old reply"), store.put("an old diff")];
    const named = store.put("a reply a thread still shows");
    insertEvent(store.connection, THREAD_PROTOCOL.checkoutOperation, randomUUID(), {
      event: { kind: "reply", content: { contentId: named } },
    });
    const sent = store.put("yes", { sentFor: decodeThreadId(randomUUID()) });

    expect(sweepUnnamedCheckoutText(store.connection)).toEqual({
      status: "swept",
      textsRemoved: 2,
    });
    for (const id of unnamed) expect(store.has(id)).toBe(false);
    expect(store.has(named)).toBe(true);
    expect(store.has(sent)).toBe(true);
  });

  it.each([
    {
      where: "an event under any other key",
      mention: (connection: SqliteConnection, id: string) =>
        insertEvent(connection, "product-feedback-note", randomUUID(), { note: { later: id } }),
    },
    {
      where: "an event that writes the id in capitals",
      mention: (connection: SqliteConnection, id: string) =>
        insertEvent(connection, "thread-goal", randomUUID(), { goal: { text: id.toUpperCase() } }),
    },
    {
      where: "the context ledger of a thread that is still here",
      mention: (connection: SqliteConnection, id: string) => ledger(connection, randomUUID(), id),
    },
    {
      where: "the ledger of a thread whose purge was cut off",
      mention: (connection: SqliteConnection, id: string) => {
        const threadId = randomUUID();
        purge(connection, threadId);
        insertEvent(connection, "thread.checkout", threadId, { kind: "thread-created" });
        ledger(connection, threadId, id);
      },
    },
    {
      where: "a helper's own record",
      mention: (connection: SqliteConnection, id: string) =>
        connection
          .prepare(
            `INSERT INTO agent_run_content_store
               (content_id, run_id, subject_type, subject_id, content_kind, body_text, created_at)
             VALUES (?, 'run', 'thread.checkout', 'thread', 'result', ?, ?)`,
          )
          .run(randomUUID(), JSON.stringify({ resultFrom: id }), before),
    },
    {
      where: "a background task the host kept",
      mention: (connection: SqliteConnection, id: string) =>
        connection
          .prepare(`INSERT INTO thread_background_task_store VALUES ('code', 'thread', ?, ?, 0)`)
          .run(JSON.stringify([{ output: id }]), before),
    },
  ])("keeps a text mentioned in $where", ({ mention }) => {
    const store = openStore();
    purge(store.connection, randomUUID());
    const mentioned = store.put("in doubt");
    mention(store.connection, mentioned);
    expect(sweepUnnamedCheckoutText(store.connection)).toEqual({
      status: "swept",
      textsRemoved: 0,
    });
    expect(store.has(mentioned)).toBe(true);
  });

  it("does not take a purged thread's context ledger for a record that opens the text", () => {
    const store = openStore();
    const gone = randomUUID();
    purge(store.connection, gone);
    const counted = store.put("a message the ledger counted");
    ledger(store.connection, gone, counted);
    expect(sweepUnnamedCheckoutText(store.connection)).toEqual({
      status: "swept",
      textsRemoved: 1,
    });
    expect(store.has(counted)).toBe(false);
  });

  it("keeps a text whose id the search for mentions could miss", () => {
    const store = openStore();
    purge(store.connection, randomUUID());
    for (const id of [randomUUID().toUpperCase(), "evidence-1"]) {
      store.connection
        .prepare(`INSERT INTO checkout_evidence_content_store VALUES (?, 'in doubt', ?, 8, ?)`)
        .run(id, "a".repeat(64), before);
      expect(store.has(id)).toBe(true);
    }
    const unnamed = store.put("named nowhere");
    expect(sweepUnnamedCheckoutText(store.connection)).toEqual({
      status: "swept",
      textsRemoved: 1,
    });
    expect(store.has(unnamed)).toBe(false);
  });

  it("finds a mention on a later page of a long journal", () => {
    const store = openStore();
    purge(store.connection, randomUUID());
    const mentioned = store.put("named far down");
    const unnamed = store.put("named nowhere");
    store.connection.transaction(() => {
      for (let index = 0; index < 1_001; index += 1)
        insertEvent(store.connection, "thread-goal", randomUUID(), { goal: {} });
      insertEvent(store.connection, "thread-goal", randomUUID(), { goal: { text: mentioned } });
    })();
    expect(sweepUnnamedCheckoutText(store.connection)).toEqual({
      status: "swept",
      textsRemoved: 1,
    });
    expect(store.has(mentioned)).toBe(true);
    expect(store.has(unnamed)).toBe(false);
  });

  it("keeps text from after the last purge of a checkout thread, and all of it where none was purged", () => {
    const purged = openStore();
    purge(purged.connection, randomUUID());
    const newer = purged.put("typed after the purge", undefined, after);
    expect(sweepUnnamedCheckoutText(purged.connection)).toEqual({
      status: "swept",
      textsRemoved: 0,
    });
    expect(purged.has(newer)).toBe(true);

    for (const mode of [undefined, "chat", "work"] as const) {
      const store = openStore();
      if (mode !== undefined) purge(store.connection, randomUUID(), mode);
      const typed = store.put("an answer in a thread still here");
      expect(sweepUnnamedCheckoutText(store.connection)).toEqual({
        status: "swept",
        textsRemoved: 0,
      });
      expect(store.has(typed)).toBe(true);
    }
  });

  it("runs once, and a sweep that fails leaves everything for the next start", () => {
    const store = openStore();
    purge(store.connection, randomUUID());
    const first = store.put("first");
    const second = store.put("second");
    store.connection.exec(
      `CREATE TRIGGER refuse_second BEFORE DELETE ON checkout_evidence_content_store
       WHEN old.body_text = 'second' BEGIN SELECT RAISE(ABORT, 'refused'); END`,
    );
    expect(() => sweepUnnamedCheckoutText(store.connection)).toThrow("refused");
    expect(store.has(first)).toBe(true);
    store.connection.exec(`DROP TRIGGER refuse_second`);
    expect(sweepUnnamedCheckoutText(store.connection)).toEqual({
      status: "swept",
      textsRemoved: 2,
    });
    expect(store.has(second)).toBe(false);

    const later = store.put("left unnamed afterwards");
    expect(sweepUnnamedCheckoutText(store.connection)).toEqual({ status: "not-pending" });
    expect(store.has(later)).toBe(true);
  });
});

function openStore() {
  const directory = mkdtempSync(join(tmpdir(), "octant-text-sweep-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => before);
  let clock = before;
  const evidence = new CodeEvidenceStore({ connection, clock: () => clock });
  return {
    connection,
    put: (
      text: string,
      metadata?: Parameters<CodeEvidenceStore["put"]>[1],
      storedAt = before,
    ): string => {
      clock = storedAt;
      return String(evidence.put(text, metadata).contentId);
    },
    has: (contentId: string): boolean =>
      connection
        .prepare(`SELECT 1 FROM checkout_evidence_content_store WHERE content_id = ?`)
        .get(contentId) !== undefined,
  };
}

/** What a purge records. The thread's own events are gone. */
function purge(
  connection: SqliteConnection,
  threadId: string,
  mode: "chat" | "work" | "code" = "code",
): void {
  const { version } = connection
    .prepare(
      `SELECT coalesce(max(aggregate_version), 0) AS version FROM event_journal
       WHERE aggregate_id = ?`,
    )
    .get(THREAD_RETENTION_AGGREGATE_ID) as { readonly version: number };
  insertEvent(
    connection,
    THREAD_RETENTION_AGGREGATE,
    THREAD_RETENTION_AGGREGATE_ID,
    { kind: "thread-purged", mode, threadId, purgedAt },
    version + 1,
    THREAD_RETENTION_EVENT_NAMES.threadPurged,
  );
}

function ledger(connection: SqliteConnection, threadId: string, contentId: string): void {
  insertEvent(connection, "context-ledger", threadId, {
    sources: [{ kind: "message", referenceId: `${randomUUID()}:assistant:${contentId}` }],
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
      randomUUID(),
      purgedAt,
      JSON.stringify(payload),
    );
}
