import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AggregateHeadsProjection } from "./aggregateHeadsProjection";
import { EventRegistry } from "./eventRegistry";
import { flushDerivedViews, Journal } from "./journal";
import { applyMigrations, MIGRATIONS } from "./migrations";
import { catchUpProjection, type Projection, ProjectionRegistry } from "./projection";
import { databaseStatus, rebuildAll } from "./recovery";
import { openSqlite, type SqliteConnection } from "./sqlitePort";

const directories: Array<string> = [];
const now = "2026-12-15T10:00:00.000Z";
const ids = {
  aggregate: "00000000-0000-4000-8000-000000000201",
  actor: "00000000-0000-4000-8000-000000000202",
  correlation: "00000000-0000-4000-8000-000000000203",
  other: "00000000-0000-4000-8000-000000000204",
} as const;

afterEach(() => {
  vi.useRealTimers();
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function openStore(directory = newDirectory()) {
  const connection = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => now);
  connection.exec(`
    CREATE TABLE IF NOT EXISTS fixture_batched_a (global_sequence INTEGER PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS fixture_batched_b (global_sequence INTEGER PRIMARY KEY);
  `);
  return { directory, connection };
}

function newDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), "octant-derived-batches-"));
  directories.push(directory);
  return directory;
}

/** A batched view that writes one row per event, and fails while `failure` says so. */
function batchedView(
  table: "fixture_batched_a" | "fixture_batched_b",
  failure: () => "none" | "bug" | "storage" | "busy" = () => "none",
): Projection {
  return {
    name: table.replaceAll("_", "-"),
    dependencies: ["aggregate-heads"],
    derived: true,
    batched: true,
    aggregateTypes: ["fixture"],
    reset: (database) => database.exec(`DELETE FROM ${table}`),
    apply: (database, event) => {
      database
        .prepare(`INSERT INTO ${table} (global_sequence) VALUES (?)`)
        .run(event.globalSequence);
      const failing = failure();
      if (failing === "bug") throw new Error("derived view bug");
      if (failing === "storage") {
        throw Object.assign(new Error("disk I/O error"), { code: "SQLITE_IOERR" });
      }
      if (failing === "busy") {
        throw Object.assign(new Error("database is locked"), { code: "SQLITE_BUSY" });
      }
    },
  };
}

function journalFor(connection: SqliteConnection, views: ReadonlyArray<Projection>) {
  const projections = new ProjectionRegistry().register(new AggregateHeadsProjection());
  for (const view of views) projections.register(view);
  const journal = new Journal({
    connection,
    projections,
    registry: new EventRegistry().register(
      "fixture.recorded",
      1,
      Schema.Struct({ value: Schema.String }),
    ),
    clock: () => now,
  });
  const versionOf = connection.prepare(
    "SELECT coalesce(max(aggregate_version), 0) AS version FROM event_journal WHERE aggregate_id = ?",
  );
  let eventIndex = journal.headSequence();
  /** One append of `events` events to the batched views' aggregate, or to one they skip. */
  const appendTo = (aggregateType: "fixture" | "other", events = 1) => {
    const aggregateId = aggregateType === "fixture" ? ids.aggregate : ids.other;
    // Read from the store, so an append a rolled-back transaction took back is not counted.
    const { version } = versionOf.get(aggregateId) as { readonly version: number };
    return journal.append({
      aggregate: { aggregateType, aggregateId },
      expectedVersion: version,
      events: Array.from({ length: events }, () => {
        eventIndex += 1;
        return {
          eventId: `00000000-0000-4000-8000-${String(1_000_000 + eventIndex).padStart(12, "0")}`,
          eventName: "fixture.recorded",
          eventVersion: 1,
          correlationId: ids.correlation,
          actor: { kind: "system" as const, actorId: ids.actor },
          occurredAt: now,
          payload: { value: "saved" },
        };
      }),
    });
  };
  const append = () => appendTo("fixture");
  return { journal, projections, append, appendTo };
}

/** The connection, with every committed outermost transaction reported to `committed`. */
function observeCommits(connection: SqliteConnection, committed: () => void): SqliteConnection {
  let depth = 0;
  return {
    ...connection,
    transaction: (body) => {
      const run = connection.transaction(body);
      return () => {
        depth += 1;
        try {
          const result = run();
          if (depth === 1) committed();
          return result;
        } finally {
          depth -= 1;
        }
      };
    },
  };
}

function sequences(connection: SqliteConnection, table: string): ReadonlyArray<number> {
  return (
    connection.prepare(`SELECT global_sequence FROM ${table} ORDER BY 1`).all() as ReadonlyArray<{
      readonly global_sequence: number;
    }>
  ).map((row) => row.global_sequence);
}

function count(connection: SqliteConnection, table: string): number {
  return (connection.prepare(`SELECT count(*) AS count FROM ${table}`).get() as { count: number })
    .count;
}

function checkpointOf(connection: SqliteConnection, name: string): number {
  const row = connection
    .prepare("SELECT last_sequence FROM projection_checkpoints WHERE projection_name = ?")
    .get(name) as { readonly last_sequence: number } | undefined;
  return row?.last_sequence ?? 0;
}

describe("derived views applied in batches", () => {
  it("pending search text is applied within one flush window, and an append flushes work older than 200 ms", () => {
    vi.useFakeTimers();
    const { connection } = openStore();
    const { append } = journalFor(connection, [batchedView("fixture_batched_a")]);

    append();
    // Committed, but the view waits for its batch.
    expect(count(connection, "event_journal")).toBe(1);
    expect(count(connection, "fixture_batched_a")).toBe(0);
    expect(checkpointOf(connection, "aggregate-heads")).toBe(1);
    vi.advanceTimersByTime(99);
    expect(count(connection, "fixture_batched_a")).toBe(0);
    vi.advanceTimersByTime(1);
    expect(count(connection, "fixture_batched_a")).toBe(1);
    expect(checkpointOf(connection, "fixture-batched-a")).toBe(1);

    // A stalled loop fires no timer; the next append flushes once its oldest
    // pending event is 200 ms old.
    append();
    vi.setSystemTime(Date.now() + 250);
    append();
    expect(count(connection, "fixture_batched_a")).toBe(3);
    expect(checkpointOf(connection, "fixture-batched-a")).toBe(3);
    connection.close();
  });

  it("a crash before a flush replays the pending derived views at start", () => {
    vi.useFakeTimers();
    const first = openStore();
    const before = journalFor(first.connection, [batchedView("fixture_batched_a")]);
    before.append();
    before.append();
    // The process dies here: no timer fires and nothing flushes.
    first.connection.close();

    const { connection } = openStore(first.directory);
    const view = batchedView("fixture_batched_a");
    const { journal, projections } = journalFor(connection, [view]);
    const pending = databaseStatus({ connection, journal, projections });
    expect(pending.state).toBe("current");
    expect(pending.pendingDerivedViews).toEqual(["fixture-batched-a"]);
    expect(pending.heldDerivedViews).toBeUndefined();

    catchUpProjection({ connection, journal, projection: view, clock: () => now });
    expect(count(connection, "fixture_batched_a")).toBe(2);
    expect(
      databaseStatus({ connection, journal, projections }).pendingDerivedViews,
    ).toBeUndefined();
    connection.close();
  });

  it("a held derived view still holds", () => {
    vi.useFakeTimers();
    const { connection } = openStore();
    let failure: "none" | "bug" = "bug";
    const { journal, projections, append } = journalFor(connection, [
      batchedView("fixture_batched_a", () => failure),
      batchedView("fixture_batched_b"),
    ]);

    append();
    journal.flushDerivedViews();
    expect(
      connection.prepare("SELECT projection_name, global_sequence FROM event_quarantine").all(),
    ).toEqual([{ projection_name: "fixture-batched-a", global_sequence: 1 }]);
    expect(count(connection, "fixture_batched_b")).toBe(1);

    // Held: later appends commit, later flushes skip it even once it would
    // succeed, and its checkpoint stays where its lag shows.
    failure = "none";
    append();
    journal.flushDerivedViews();
    expect(count(connection, "event_journal")).toBe(2);
    expect(count(connection, "fixture_batched_a")).toBe(0);
    expect(count(connection, "fixture_batched_b")).toBe(2);
    expect(checkpointOf(connection, "fixture-batched-a")).toBe(0);
    const held = databaseStatus({ connection, journal, projections });
    expect(held.heldDerivedViews).toEqual(["fixture-batched-a"]);
    expect(held.pendingDerivedViews).toBeUndefined();

    rebuildAll({ connection, journal, projections, clock: () => now });
    expect(count(connection, "fixture_batched_a")).toBe(2);
    expect(databaseStatus({ connection, journal, projections }).heldDerivedViews).toBeUndefined();
    connection.close();
  });

  it("a flush that hits a storage failure leaves checkpoints in place, and a search then refuses", () => {
    vi.useFakeTimers();
    const { connection } = openStore();
    let failure: "none" | "storage" = "storage";
    const { journal, append } = journalFor(connection, [
      batchedView("fixture_batched_a", () => failure),
    ]);

    append();
    expect(() => flushDerivedViews(connection)).toThrow();
    expect(count(connection, "fixture_batched_a")).toBe(0);
    expect(checkpointOf(connection, "fixture-batched-a")).toBe(0);
    expect(count(connection, "event_quarantine")).toBe(0);
    expect(journal.derivedViewLag()).toMatchObject({ pendingEvents: 1, consecutiveFailures: 1 });

    // The retry after the first backoff step applies it once storage is back.
    failure = "none";
    vi.advanceTimersByTime(100);
    expect(count(connection, "fixture_batched_a")).toBe(1);
    expect(checkpointOf(connection, "fixture-batched-a")).toBe(1);
    expect(journal.derivedViewLag()).toMatchObject({ pendingEvents: 0, consecutiveFailures: 0 });
    expect(() => flushDerivedViews(connection)).not.toThrow();
    connection.close();
  });

  it("a view that keeps failing its flush is held after the retry limit, and the other views keep flushing", () => {
    vi.useFakeTimers();
    const { connection } = openStore();
    const { journal, projections, append } = journalFor(connection, [
      batchedView("fixture_batched_a", () => "storage"),
      batchedView("fixture_batched_b"),
    ]);

    append();
    // The flush at 0.1 s and its retries 0.1 s, 0.5 s, 2 s, 10 s and 30 s
    // later all fail, within 60 s of the first failure: both views wait.
    vi.advanceTimersByTime(42_700);
    expect(count(connection, "fixture_batched_b")).toBe(0);
    expect(journal.derivedViewLag().consecutiveFailures).toBe(6);

    // Five failures over at least 60 s hold the failing view alone.
    vi.advanceTimersByTime(30_000);
    expect(count(connection, "fixture_batched_b")).toBe(1);
    expect(checkpointOf(connection, "fixture-batched-b")).toBe(1);
    expect(checkpointOf(connection, "fixture-batched-a")).toBe(0);
    expect(databaseStatus({ connection, journal, projections }).heldDerivedViews).toEqual([
      "fixture-batched-a",
    ]);
    expect(() => flushDerivedViews(connection)).not.toThrow();
    append();
    journal.flushDerivedViews();
    expect(count(connection, "fixture_batched_b")).toBe(2);
    connection.close();
  });

  it("a timer flush applies one bounded chunk per transaction and yields before the next, while a read applies them all", () => {
    vi.useFakeTimers();
    const { connection: store } = openStore();
    const applied: Array<number> = [];
    const connection = observeCommits(store, () => applied.push(count(store, "fixture_batched_a")));
    const { appendTo } = journalFor(connection, [batchedView("fixture_batched_a")]);

    appendTo("fixture", 100);
    applied.length = 0;
    vi.advanceTimersToNextTimer();
    expect(applied).toEqual([32]);
    expect(checkpointOf(store, "fixture-batched-a")).toBe(32);
    // The next chunk waits for the event loop to turn.
    vi.advanceTimersToNextTimer();
    expect(applied).toEqual([32, 64]);

    appendTo("fixture", 40);
    applied.length = 0;
    flushDerivedViews(connection);
    expect(applied).toEqual([96, 128, 140]);
    expect(checkpointOf(store, "fixture-batched-a")).toBe(140);
    connection.close();
  });

  it("an overdue flush after a stalled loop runs alone: the flush window's timer starts no second chunked flush beside it", () => {
    vi.useFakeTimers();
    const { connection: store } = openStore();
    const applied: Array<number> = [];
    const connection = observeCommits(store, () => applied.push(count(store, "fixture_batched_a")));
    const { journal, appendTo } = journalFor(connection, [batchedView("fixture_batched_a")]);

    appendTo("fixture", 100);
    // The loop stalls past the flush window, so its timer has not fired, and
    // the next append finds the backlog overdue.
    vi.setSystemTime(Date.now() + 250);
    appendTo("fixture");
    expect(count(store, "fixture_batched_a")).toBe(32);
    // Only the next chunk waits; the window's timer, due on the next turn of
    // a real loop, ran a second chunk beside it on every turn.
    expect(vi.getTimerCount()).toBe(1);
    applied.length = 0;
    vi.runAllTimers();
    expect(applied).toEqual([64, 96, 101]);
    expect(journal.derivedViewLag().pendingEvents).toBe(0);
    connection.close();
  });

  it("a turn end with a backlog applies one bounded chunk per transaction and yields before the next", () => {
    vi.useFakeTimers();
    const { connection: store } = openStore();
    const applied: Array<number> = [];
    const connection = observeCommits(store, () => applied.push(count(store, "fixture_batched_a")));
    const { journal, appendTo } = journalFor(connection, [batchedView("fixture_batched_a")]);

    appendTo("fixture", 100);
    applied.length = 0;
    journal.flushDerivedViewsSoon();
    expect(applied).toEqual([32]);
    // The next chunk waits for the event loop to turn, and no timer is left behind.
    vi.advanceTimersToNextTimer();
    expect(applied).toEqual([32, 64]);
    vi.runAllTimers();
    expect(applied).toEqual([32, 64, 96, 100]);
    expect(checkpointOf(store, "fixture-batched-a")).toBe(100);
    connection.close();
  });

  it("a queue past its cap replays only the batched views' events, a bounded chunk per transaction, and host health reports the whole lag", () => {
    vi.useFakeTimers();
    const { connection: store } = openStore();
    const chunks: Array<number> = [];
    let applied = 0;
    const connection = observeCommits(store, () => {
      const now = count(store, "fixture_batched_a");
      if (now !== applied) chunks.push(now - applied);
      applied = now;
    });
    const { journal, appendTo } = journalFor(connection, [batchedView("fixture_batched_a")]);

    for (let round = 0; round < 10; round += 1) {
      appendTo("fixture", 1_000);
      appendTo("other", 500);
    }
    appendTo("fixture");
    appendTo("other", 10);
    // Past the 10,000-event cap the queue is dropped; the lag is still counted whole.
    expect(journal.derivedViewLag().pendingEvents).toBe(15_011);

    flushDerivedViews(connection);
    expect(count(store, "fixture_batched_a")).toBe(10_001);
    expect(checkpointOf(store, "fixture-batched-a")).toBe(15_011);
    expect(chunks).toHaveLength(Math.ceil(10_001 / 32));
    expect(Math.max(...chunks)).toBe(32);
    expect(journal.derivedViewLag().pendingEvents).toBe(0);
    connection.close();
  });

  it("a gap replay reads a bounded stretch of the journal per transaction, however few of its events the views apply", () => {
    vi.useFakeTimers();
    const { connection: store } = openStore();
    const stretches: Array<number> = [];
    let reached = 0;
    const connection = observeCommits(store, () => {
      const checkpoint = checkpointOf(store, "fixture-batched-a");
      if (checkpoint !== reached) stretches.push(checkpoint - reached);
      reached = checkpoint;
    });
    const { appendTo } = journalFor(connection, [batchedView("fixture_batched_a")]);

    for (let round = 0; round < 10; round += 1) appendTo("fixture", 1_000);
    appendTo("fixture");
    for (let round = 0; round < 20; round += 1) appendTo("other", 1_000);
    appendTo("fixture");
    stretches.length = 0;

    flushDerivedViews(connection);
    expect(count(store, "fixture_batched_a")).toBe(10_002);
    expect(checkpointOf(store, "fixture-batched-a")).toBe(30_002);
    expect(Math.max(...stretches)).toBeLessThanOrEqual(4_096);
    connection.close();
  });

  it("an outer rollback loses no queued event, and a read inside a transaction sees the journal it has seen", () => {
    vi.useFakeTimers();
    const { connection } = openStore();
    const { journal, append } = journalFor(connection, [batchedView("fixture_batched_a")]);

    append();
    expect(() =>
      connection.transaction(() => {
        flushDerivedViews(connection);
        expect(sequences(connection, "fixture_batched_a")).toEqual([1]);
        throw new Error("outer work failed");
      })(),
    ).toThrow("outer work failed");
    expect(sequences(connection, "fixture_batched_a")).toEqual([]);
    expect(checkpointOf(connection, "fixture-batched-a")).toBe(0);
    append();
    flushDerivedViews(connection);
    expect(sequences(connection, "fixture_batched_a")).toEqual([1, 2]);

    // An append inside an outer transaction finds its batch overdue, and the
    // outer transaction then rolls back.
    append();
    vi.setSystemTime(Date.now() + 250);
    expect(() =>
      connection.transaction(() => {
        append();
        throw new Error("outer work failed");
      })(),
    ).toThrow("outer work failed");
    append();
    flushDerivedViews(connection);
    expect(sequences(connection, "fixture_batched_a")).toEqual([1, 2, 3, 4]);

    journal.transaction(() => {
      append();
      flushDerivedViews(connection);
      expect(sequences(connection, "fixture_batched_a")).toEqual([1, 2, 3, 4, 5]);
    });
    flushDerivedViews(connection);
    expect(sequences(connection, "fixture_batched_a")).toEqual([1, 2, 3, 4, 5]);
    expect(checkpointOf(connection, "fixture-batched-a")).toBe(5);
    connection.close();
  });

  it("a queued event that a rollback took back is never applied in place of the event that reuses its sequence", () => {
    vi.useFakeTimers();
    const { connection } = openStore();
    const { append, appendTo } = journalFor(connection, [batchedView("fixture_batched_a")]);

    append();
    flushDerivedViews(connection);
    expect(() =>
      connection.transaction(() => {
        append();
        throw new Error("outer work failed");
      })(),
    ).toThrow("outer work failed");
    // The next event takes the rolled-back event's sequence; the views skip it.
    appendTo("other");
    flushDerivedViews(connection);
    expect(sequences(connection, "fixture_batched_a")).toEqual([1]);
    expect(checkpointOf(connection, "fixture-batched-a")).toBe(2);
    connection.close();
  });

  it("after a flush, an event an outer rollback took back is no longer pending and no flush keeps running for it", () => {
    vi.useFakeTimers();
    const { connection } = openStore();
    const { journal, append } = journalFor(connection, [batchedView("fixture_batched_a")]);

    append();
    flushDerivedViews(connection);
    expect(() =>
      connection.transaction(() => {
        append();
        throw new Error("outer work failed");
      })(),
    ).toThrow("outer work failed");
    flushDerivedViews(connection);
    vi.advanceTimersByTime(1_000);
    expect(journal.derivedViewLag()).toMatchObject({ pendingEvents: 0, oldestPendingMs: 0 });
    expect(vi.getTimerCount()).toBe(0);
    expect(sequences(connection, "fixture_batched_a")).toEqual([1]);
    connection.close();
  });

  it("a committed event queued behind one an outer rollback took back at a higher sequence is still applied", () => {
    vi.useFakeTimers();
    const { connection } = openStore();
    const { append, appendTo } = journalFor(connection, [batchedView("fixture_batched_a")]);

    append();
    flushDerivedViews(connection);
    expect(() =>
      connection.transaction(() => {
        appendTo("other");
        append();
        throw new Error("outer work failed");
      })(),
    ).toThrow("outer work failed");
    // Sequence 2 is given back and taken again, behind the queued sequence 3.
    append();
    flushDerivedViews(connection);
    expect(sequences(connection, "fixture_batched_a")).toEqual([1, 2]);
    appendTo("other");
    append();
    flushDerivedViews(connection);
    expect(sequences(connection, "fixture_batched_a")).toEqual([1, 2, 4]);
    connection.close();
  });

  it("a read from a committed listener during a unit of several appends drops none of the unit's events", () => {
    vi.useFakeTimers();
    const { connection } = openStore();
    const { journal, append, appendTo } = journalFor(connection, [
      batchedView("fixture_batched_a"),
    ]);
    // A search read on publish, as a committed listener could make.
    journal.subscribeCommitted(() => flushDerivedViews(connection));

    journal.transaction(() => {
      append();
      append();
    });
    // An append nothing waits for moves the batched checkpoints with it.
    appendTo("other");
    flushDerivedViews(connection);
    expect(sequences(connection, "fixture_batched_a")).toEqual([1, 2]);
    expect(checkpointOf(connection, "fixture-batched-a")).toBe(3);
    connection.close();
  });

  it("a flush that fails outside any view is retried on the backoff", () => {
    vi.useFakeTimers();
    const { connection: store } = openStore();
    let refusing = true;
    const connection: SqliteConnection = {
      ...store,
      exec: (sql) => {
        if (refusing && sql.startsWith("SAVEPOINT octant_batched_view")) {
          throw new Error("statement refused");
        }
        store.exec(sql);
      },
    };
    const { journal, append } = journalFor(connection, [batchedView("fixture_batched_a")]);

    append();
    vi.advanceTimersByTime(100);
    expect(count(store, "fixture_batched_a")).toBe(0);
    expect(journal.derivedViewLag().consecutiveFailures).toBe(1);
    refusing = false;
    vi.advanceTimersByTime(100);
    expect(count(store, "fixture_batched_a")).toBe(1);
    expect(journal.derivedViewLag().consecutiveFailures).toBe(0);
    connection.close();
  });

  it("lock contention is retried and never holds a view", () => {
    vi.useFakeTimers();
    const { connection } = openStore();
    let failure: "none" | "busy" = "busy";
    const { journal, projections, append } = journalFor(connection, [
      batchedView("fixture_batched_a", () => failure),
      batchedView("fixture_batched_b"),
    ]);

    append();
    // Eight attempts over more than a minute, all refused by a lock.
    vi.advanceTimersByTime(102_700);
    expect(journal.derivedViewLag().consecutiveFailures).toBe(8);
    expect(count(connection, "event_quarantine")).toBe(0);
    expect(databaseStatus({ connection, journal, projections }).heldDerivedViews).toBeUndefined();

    failure = "none";
    vi.advanceTimersByTime(30_000);
    expect(count(connection, "fixture_batched_a")).toBe(1);
    expect(count(connection, "fixture_batched_b")).toBe(1);
    connection.close();
  });

  it("refuses a batched view that is not derived or keeps state in memory, and a projection that depends on one", () => {
    const base = { dependencies: [], reset: () => undefined, apply: () => undefined };
    const batched: Projection = { ...base, name: "fixture-batched", derived: true, batched: true };
    expect(() =>
      new ProjectionRegistry().register({ ...base, name: "not-derived", batched: true }),
    ).toThrow();
    expect(() =>
      new ProjectionRegistry().register({ ...batched, holdsStateInMemory: true }),
    ).toThrow();
    expect(() =>
      new ProjectionRegistry()
        .register(batched)
        .register({ ...base, name: "inline-derived", derived: true, dependencies: [batched.name] }),
    ).toThrow();
  });
});
