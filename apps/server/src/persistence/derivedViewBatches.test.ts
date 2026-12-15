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
  failure: () => "none" | "bug" | "storage" = () => "none",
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
  let version = journal.headSequence();
  const append = () => {
    version += 1;
    return journal.append({
      aggregate: { aggregateType: "fixture", aggregateId: ids.aggregate },
      expectedVersion: version - 1,
      events: [
        {
          eventId: `00000000-0000-4000-8000-${String(1_000 + version).padStart(12, "0")}`,
          eventName: "fixture.recorded",
          eventVersion: 1,
          correlationId: ids.correlation,
          actor: { kind: "system", actorId: ids.actor },
          occurredAt: now,
          payload: { value: "saved" },
        },
      ],
    });
  };
  return { journal, projections, append };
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
