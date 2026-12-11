import type { WindowsSqliteStoreAdmission } from "@octant/host-runtime";
import { Database } from "bun:sqlite";
import { chmodSync } from "node:fs";
import type { ReadOnlySqliteConnection, SqliteConnection, SqliteStatement } from "./sqlitePort.ts";

export function openBunSqlite(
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
    database.close(true);
    throw error;
  }

  let closed = false;
  return {
    exec: (sql) => database.exec(sql),
    prepare: (sql) => {
      const statement = database.prepare(sql) as unknown as SqliteStatement;
      return {
        run: (...parameters) => statement.run(...parameters),
        get: (...parameters) => {
          const row = statement.get(...parameters);
          return row === null ? undefined : row;
        },
        all: (...parameters) => statement.all(...parameters),
      };
    },
    pragma: (source, options) => {
      const rows = database.query<Record<string, unknown>, []>(`PRAGMA ${source}`).all();
      if (options?.simple) {
        const firstRow = rows[0];
        return firstRow === undefined ? undefined : Object.values(firstRow)[0];
      }
      return rows;
    },
    transaction: (body) => database.transaction(body),
    close: () => {
      if (closed) return;
      try {
        database.exec("PRAGMA optimize;");
      } catch {
        // Best-effort planner statistics update; never block shutdown.
      }
      database.close(true);
      closed = true;
      admission?.close();
    },
  };
}

export function openBunSqliteReadOnly(path: string): ReadOnlySqliteConnection {
  const database = new Database(path, { readonly: true });
  database.exec("PRAGMA busy_timeout = 5000; PRAGMA temp_store = MEMORY;");
  return {
    all: (sql) => database.query(sql).all(),
    exec: (sql) => database.exec(sql),
    close: () => database.close(true),
  };
}
