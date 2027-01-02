import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import {
  COORDINATOR_SCOPE_ORIGIN_AGGREGATE_TYPE,
  createCoordinatorScopeOrigins,
} from "./coordinatorScopeOrigins";

const THREAD = "20000000-0000-4000-8000-000000000001";
const device = { deviceId: "10000000-0000-4000-8000-0000000000d1" };
const other = { deviceId: "10000000-0000-4000-8000-0000000000d2" };
const run = { subject: "playbook-run", id: "run" } as const;

let directory: string;
let connection: SqliteConnection;
const open = () => {
  const runtime = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: runtime.events,
    projections: runtime.projections,
    clock: () => new Date().toISOString(),
  });
  return createCoordinatorScopeOrigins({ journal, connection });
};
const count = () =>
  (
    connection
      .prepare(`SELECT count(*) AS n FROM event_journal WHERE aggregate_type = ?`)
      .get(COORDINATOR_SCOPE_ORIGIN_AGGREGATE_TYPE) as { readonly n: number }
  ).n;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "octant-scope-origins-"));
  connection = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => "2026-12-30T12:00:00.000Z");
});
afterEach(() => {
  connection.close();
  rmSync(directory, { recursive: true, force: true });
});

describe("where a coordinator's work came from, on record", () => {
  it("keeps each work's own origin through a restart", () => {
    const origins = open();
    origins.record(THREAD, run, {});
    origins.record(THREAD, { ...run, id: "second" }, device);
    origins.record(THREAD, { subject: "settled", id: "run" }, undefined);
    const again = open();
    expect(again.read(THREAD, run)).toEqual({});
    expect(again.read(THREAD, { ...run, id: "second" })).toEqual(device);
    expect(again.read(THREAD, { subject: "settled", id: "run" })).toBeUndefined();
    expect(again.read(device.deviceId, run)).toBeUndefined();
  });

  it("only ever lowers what it holds, and writes nothing that changes nothing", () => {
    const origins = open();
    origins.record(THREAD, run, {});
    origins.lower(THREAD, run, {});
    expect(count()).toBe(1);
    origins.lower(THREAD, run, device);
    expect(origins.read(THREAD, run)).toEqual(device);
    origins.lower(THREAD, run, {});
    expect(origins.read(THREAD, run)).toEqual(device);
    origins.lower(THREAD, run, other);
    expect(origins.read(THREAD, run)).toBeUndefined();
    origins.lower(THREAD, run, {});
    expect(origins.read(THREAD, run)).toBeUndefined();
    expect(count()).toBe(3);
  });

  it("lowers nothing recorded from what the caller says it holds, and else from nothing", () => {
    const origins = open();
    origins.lower(THREAD, run, {});
    expect(origins.read(THREAD, run)).toBeUndefined();
    origins.lower(THREAD, { ...run, id: "asked" }, undefined, {});
    expect(origins.recorded(THREAD, { ...run, id: "asked" })).toEqual({ origin: undefined });
  });

  it("holds nothing where a record cannot be read", () => {
    const reading = createCoordinatorScopeOrigins({
      journal: {
        append: () => undefined as never,
        replayAggregate: ({ afterVersion }: { readonly afterVersion: number }) =>
          afterVersion === 0
            ? [
                { aggregateVersion: 1, payload: { ...run, origin: {} } },
                { aggregateVersion: 2, payload: { subject: "unknown" } },
              ]
            : [],
      } as never,
      connection,
    });
    expect(reading.read(THREAD, run)).toBeUndefined();
  });
});
