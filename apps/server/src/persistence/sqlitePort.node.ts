import type { WindowsSqliteStoreAdmission } from "@octant/host-runtime";
import { chmodSync } from "node:fs";
import Database from "better-sqlite3";
import type { ReadOnlySqliteConnection, SqliteConnection, SqliteStatement } from "./sqlitePort.ts";

export function openNodeSqlite(
  path: string,
  admission?: Extract<WindowsSqliteStoreAdmission, { readonly status: "ready" }>,
): SqliteConnection {
  const database = new Database(path);

  try {
    if (admission !== undefined) {
      if (admission.databasePath !== path || admission.initialize(database).status !== "ready")
        throw new Error("The SQLite native admission was refused.");
    } else if (path !== ":memory:") {
      chmodSync(path, 0o600);
    }
    database.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      -- NORMAL in WAL mode keeps every commit across a process crash and syncs only at checkpoints, so an OS crash or power loss may drop commits since the last checkpoint (see docs/design/journal-and-replay.md#persistence). FULL fsynced each append and stalled the control plane on macOS.
      PRAGMA synchronous = NORMAL;
      PRAGMA journal_size_limit = 67108864;
      PRAGMA mmap_size = 268435456;
      PRAGMA cache_size = -64000;
      PRAGMA temp_store = MEMORY;
    `);
  } catch (error) {
    database.close();
    throw error;
  }

  let closed = false;
  return {
    exec: (sql) => database.exec(sql),
    prepare: (sql) => database.prepare(sql) as unknown as SqliteStatement,
    pragma: (source, options) => database.pragma(source, options),
    transaction: (body) => database.transaction(body),
    close: () => {
      if (closed) return;
      try {
        database.exec("PRAGMA optimize;");
      } catch {
        // Best-effort planner statistics update; never block shutdown.
      }
      database.close();
      closed = true;
      admission?.close();
    },
  };
}

export function openNodeSqliteReadOnly(path: string): ReadOnlySqliteConnection {
  const database = new Database(path, { readonly: true, fileMustExist: true });
  database.exec("PRAGMA busy_timeout = 5000; PRAGMA temp_store = MEMORY;");
  return {
    all: (sql) => database.prepare(sql).all(),
    exec: (sql) => database.exec(sql),
    close: () => database.close(),
  };
}
