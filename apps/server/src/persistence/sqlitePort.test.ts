import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertSqliteConformance } from "./sqlitePort.conformance";
import { instrumentSqlite } from "./slowStatementLog";
import {
  PLANNER_ANALYSIS_LIMIT,
  refreshPlannerStatistics,
  startPlannerStatisticsRefresh,
} from "./plannerStatistics";
import {
  cacheStatements,
  openSqlite,
  openAdmittedSqlite,
  runtimeSqliteKind,
  type SqliteConnection,
  type SqliteStatement,
} from "./sqlitePort";

describe("openSqlite", () => {
  it("selects Node SQLite in Electron Node mode without evaluating a Bun global", () => {
    expect(runtimeSqliteKind({ electron: "43.1.0", node: "24.0.0" })).toBe("node");
    expect(runtimeSqliteKind({ bun: "1.3.14" })).toBe("bun");
  });

  it("satisfies the shared SQLite connection contract", () => {
    assertSqliteConformance(openSqlite);
  });

  it("opens an in-memory database with busy_timeout configured and without touching the filesystem", () => {
    const connection = openSqlite(":memory:");
    try {
      expect(connection.pragma("busy_timeout", { simple: true })).toBe(5_000);
      connection.exec("CREATE TABLE probe(id INTEGER PRIMARY KEY)");
      connection.prepare("INSERT INTO probe(id) VALUES (?)").run(1);
      expect(connection.prepare("SELECT id FROM probe").get()).toEqual({ id: 1 });
    } finally {
      connection.close();
    }
  });
});

describe("cacheStatements", () => {
  function countingConnection() {
    const prepared: Array<string> = [];
    const statement: SqliteStatement = {
      run: () => ({ changes: 0, lastInsertRowid: 0 }),
      get: () => undefined,
      all: () => [],
    };
    const connection: SqliteConnection = {
      exec: () => undefined,
      prepare: (sql) => {
        prepared.push(sql);
        return statement;
      },
      pragma: () => undefined,
      transaction: (body) => body,
      close: () => undefined,
    };
    return { connection, prepared };
  }

  it("compiles a statement once however many times its SQL is prepared", () => {
    const { connection, prepared } = countingConnection();
    const cached = cacheStatements(connection);
    const first = cached.prepare("SELECT 1");
    const second = cached.prepare("SELECT 1");
    cached.prepare("SELECT 2");
    expect(first).toBe(second);
    expect(prepared).toEqual(["SELECT 1", "SELECT 2"]);
  });

  it("drops the statement used longest ago once the cap is reached", () => {
    const { connection, prepared } = countingConnection();
    const cached = cacheStatements(connection, 2);
    cached.prepare("SELECT 1");
    cached.prepare("SELECT 2");
    cached.prepare("SELECT 1");
    cached.prepare("SELECT 3");
    cached.prepare("SELECT 1");
    cached.prepare("SELECT 2");
    expect(prepared).toEqual(["SELECT 1", "SELECT 2", "SELECT 3", "SELECT 2"]);
  });
});

describe("admitted SQLite connections", () => {
  it("releases the native admission after the actual connection closes", () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-admitted-sqlite-"));
    const events: string[] = [];
    try {
      const connection = openAdmittedSqlite({
        status: "ready",
        databasePath: join(directory, "octant.sqlite3"),
        initialize: () => {
          events.push("initialized");
          return { status: "ready" };
        },
        close: () => {
          events.push("released");
          return { status: "closed" };
        },
      });
      connection.exec("CREATE TABLE proof(value TEXT)");
      expect(events).toEqual(["initialized"]);
      connection.close();
      connection.close();
      expect(events).toEqual(["initialized", "released"]);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("releases the admission when validation of the actual database handle refuses", () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-admitted-sqlite-"));
    let released = 0;
    try {
      expect(() =>
        openAdmittedSqlite({
          status: "ready",
          databasePath: join(directory, "octant.sqlite3"),
          initialize: () => ({ status: "refused" }),
          close: () => {
            released++;
            return { status: "closed" };
          },
        }),
      ).toThrow(/admission/i);
      expect(released).toBe(1);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

describe("planner statistics", () => {
  function seededConnection(): SqliteConnection {
    const connection = openSqlite(":memory:");
    connection.exec(`
      CREATE TABLE thread(id INTEGER PRIMARY KEY, lifecycle TEXT NOT NULL, updated_at INTEGER NOT NULL);
      CREATE INDEX thread_lifecycle_idx ON thread(lifecycle, updated_at DESC);
      CREATE INDEX thread_updated_idx ON thread(updated_at);
    `);
    const insert = connection.prepare("INSERT INTO thread(lifecycle, updated_at) VALUES (?, ?)");
    connection.transaction(() => {
      for (let row = 0; row < 2_000; row += 1)
        insert.run(row % 10 === 0 ? "archived" : "active", row);
    })();
    return connection;
  }

  // sqlite_stat1 exists only once a pass has gathered something.
  const statisticsRows = (connection: SqliteConnection) =>
    connection.prepare("SELECT name FROM sqlite_schema WHERE name = 'sqlite_stat1'").get() ===
    undefined
      ? []
      : connection.prepare("SELECT idx FROM sqlite_stat1 WHERE tbl = 'thread' ORDER BY idx").all();

  it("gathers statistics for every index when a store opens, without changing any read's answer", () => {
    const connection = seededConnection();
    try {
      const read = () =>
        connection
          .prepare(
            "SELECT id FROM thread WHERE lifecycle = 'active' ORDER BY updated_at DESC LIMIT 5",
          )
          .all();
      const before = read();
      refreshPlannerStatistics(connection, { initial: true });
      expect(statisticsRows(connection)).toEqual([
        { idx: "thread_lifecycle_idx" },
        { idx: "thread_updated_idx" },
      ]);
      expect(read()).toEqual(before);
    } finally {
      connection.close();
    }
  });

  it("bounds each pass by the analysis limit and reports its duration to the slow-statement log", () => {
    const lines: Array<string> = [];
    const connection = instrumentSqlite(seededConnection(), {
      thresholdMs: 0,
      log: (line) => lines.push(line),
    });
    try {
      refreshPlannerStatistics(connection, { initial: false });
      expect(PLANNER_ANALYSIS_LIMIT).toBe(400);
      expect(connection.pragma("analysis_limit", { simple: true })).toBe(400);
      expect(lines.some((line) => /\[slow-statement\] \d+ ms.*PRAGMA optimize/.test(line))).toBe(
        true,
      );
    } finally {
      connection.close();
    }
  });

  it("runs on the SQLite this host bundles, which must understand the open-time optimize mask", () => {
    const connection = openSqlite(":memory:");
    try {
      const row = connection.prepare("SELECT sqlite_version() AS version").get() as {
        readonly version: string;
      };
      const [major = 0, minor = 0] = row.version.split(".").map(Number);
      expect(major * 1_000 + minor).toBeGreaterThanOrEqual(3_046);
    } finally {
      connection.close();
    }
  });

  it("refreshes every six hours while no turn streams and waits while one does", () => {
    const connection = seededConnection();
    const timers: Array<{ readonly tick: () => void; readonly delayMs: number }> = [];
    let busy = true;
    try {
      const stop = startPlannerStatisticsRefresh({
        connection,
        busy: () => busy,
        setTimer: (tick, delayMs) => {
          timers.push({ tick, delayMs });
          return { unref: () => undefined };
        },
        clearTimer: () => undefined,
      });
      expect(timers.at(-1)?.delayMs).toBe(6 * 60 * 60 * 1_000);
      timers.at(-1)?.tick();
      expect(statisticsRows(connection)).toEqual([]);
      expect(timers.at(-1)?.delayMs).toBe(10 * 60 * 1_000);
      busy = false;
      timers.at(-1)?.tick();
      expect(statisticsRows(connection).length).toBeGreaterThan(0);
      expect(timers.at(-1)?.delayMs).toBe(6 * 60 * 60 * 1_000);
      stop();
      const armed = timers.length;
      timers.at(-1)?.tick();
      expect(timers.length).toBe(armed);
    } finally {
      connection.close();
    }
  });
});
