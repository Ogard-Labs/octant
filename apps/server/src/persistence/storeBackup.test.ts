import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { BackupVerificationFailed, PathOutsideDataDirectory } from "./dataLifecycleErrors";
import { applyMigrations, MIGRATIONS } from "./migrations";
import { openSqlite, type SqliteConnection } from "./sqlitePort";
import {
  backupPathFor,
  createStoreBackup,
  newestStoreBackup,
  newestStoreBackupPath,
  restoreStoreBackup,
  verifyStoreBackup,
} from "./storeBackup";

const directories: Array<string> = [];
const now = "2026-07-13T10:00:00.000Z";

function temporaryStore(): { readonly directory: string; readonly databasePath: string } {
  const directory = mkdtempSync(join(tmpdir(), "octant-store-backup-"));
  directories.push(directory);
  return { directory, databasePath: join(directory, "octant.sqlite3") };
}

function seedEvent(connection: SqliteConnection, marker: string): void {
  connection
    .prepare(`
      INSERT INTO event_journal (
        event_id, stream, aggregate_id, aggregate_version,
        event_name, event_version, correlation_id, causation_id,
        actor_kind, actor_id, occurred_at, payload_json
      ) VALUES (?, 'fixture', ?, 1, 'fixture.recorded', 1, ?, NULL, 'system', ?, ?, ?)
    `)
    .run(
      `11111111-1111-4111-8111-${marker.padStart(12, "0")}`,
      `22222222-2222-4222-8222-${marker.padStart(12, "0")}`,
      "33333333-3333-4333-8333-333333333333",
      "44444444-4444-4444-8444-444444444444",
      now,
      JSON.stringify({ value: marker }),
    );
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("newestStoreBackup", () => {
  function file(directory: string, name: string, bytes: number, at: string): void {
    const path = join(directory, name);
    writeFileSync(path, "x".repeat(bytes));
    utimesSync(path, new Date(at), new Date(at));
  }

  it("says when the newest finished backup was written and how large it is, and nothing else", () => {
    const { directory } = temporaryStore();
    file(directory, "octant.sqlite3.backup-manual", 12, "2026-07-01T10:00:00.000Z");
    file(directory, "octant.sqlite3.backup-before-move", 34, "2026-07-10T10:00:00.000Z");
    file(directory, "octant.sqlite3.backup-tmp-4321", 56, "2026-07-11T10:00:00.000Z");
    file(directory, "octant.sqlite3.backup-tmp2-4321", 56, "2026-07-11T10:00:00.000Z");
    file(directory, "octant.sqlite3.backup-pre-migration", 78, "2026-07-12T10:00:00.000Z");
    file(directory, "octant.sqlite3.backup-manual-wal", 0, "2026-07-12T11:00:00.000Z");
    file(directory, "octant.sqlite3.backup-manual-shm", 91, "2026-07-12T11:00:00.000Z");
    file(directory, "octant.sqlite3.backup-pre-migration-wal", 0, "2026-07-12T11:00:00.000Z");
    file(directory, "octant.sqlite3", 90, now);
    file(directory, "notes.backup-manual", 90, now);
    mkdirSync(join(directory, "octant.sqlite3.backup-folder"));

    expect(newestStoreBackup(directory)).toEqual({
      at: "2026-07-10T10:00:00.000Z",
      byteLength: 34,
    });
    // A restore puts back that same one, not the last that had no name.
    expect(newestStoreBackupPath(directory)).toBe(
      join(directory, "octant.sqlite3.backup-before-move"),
    );
  });

  it("has nothing to say when there is no backup or no folder to read", () => {
    const { directory } = temporaryStore();
    expect(newestStoreBackup(directory)).toBeUndefined();
    expect(newestStoreBackupPath(directory)).toBeUndefined();
    expect(newestStoreBackup(join(directory, "missing"))).toBeUndefined();
  });
});

describe("createStoreBackup", () => {
  function recordingOpener(checks: Array<string>) {
    return (path: string): SqliteConnection => {
      const connection = openSqlite(path);
      return {
        ...connection,
        pragma: (source, options) => {
          checks.push(source);
          return connection.pragma(source, options);
        },
        close: () => connection.close(),
      };
    };
  }

  it("runs the full integrity check on a manual backup", () => {
    const { directory, databasePath } = temporaryStore();
    const connection = openSqlite(databasePath);
    applyMigrations(connection, MIGRATIONS, () => now);
    seedEvent(connection, "1");
    const checks: Array<string> = [];

    createStoreBackup({
      connection,
      dataDirectory: directory,
      backupPath: backupPathFor(databasePath, "manual"),
      openConnection: recordingOpener(checks),
    });
    connection.close();

    expect(checks).toContain("integrity_check");
    expect(checks).not.toContain("quick_check");
  });

  it.runIf(process.platform === "darwin")(
    "clones the store with its committed rows and verifies the clone with the quick check",
    () => {
      const { directory, databasePath } = temporaryStore();
      const connection = openSqlite(databasePath);
      applyMigrations(connection, MIGRATIONS, () => now);
      seedEvent(connection, "1");
      seedEvent(connection, "2");
      const checks: Array<string> = [];
      const backupPath = backupPathFor(databasePath, "pre-migration");

      const receipt = createStoreBackup({
        connection,
        dataDirectory: directory,
        backupPath,
        method: "clone-when-possible",
        openConnection: recordingOpener(checks),
      });

      expect(receipt.journalHead).toBe(2);
      expect(checks).toContain("quick_check");
      expect(checks).not.toContain("integrity_check");
      connection.close();
      const restored = restoreStoreBackup({
        dataDirectory: directory,
        databasePath,
        backupPath,
      });
      expect(restored.journalHead).toBe(2);
    },
  );

  it("falls back to a full copy that still verifies when the volume cannot clone", () => {
    const { directory, databasePath } = temporaryStore();
    const connection = openSqlite(databasePath);
    applyMigrations(connection, MIGRATIONS, () => now);
    seedEvent(connection, "1");
    const checks: Array<string> = [];

    const receipt = createStoreBackup({
      connection,
      dataDirectory: directory,
      backupPath: backupPathFor(databasePath, "pre-migration"),
      method: "clone-when-possible",
      cloneFile: () => {
        throw new Error("clone unsupported");
      },
      openConnection: recordingOpener(checks),
    });
    connection.close();

    expect(receipt.journalHead).toBe(1);
    expect(checks).toContain("integrity_check");
  });

  it("writes a verified, self-contained snapshot without WAL sidecars", () => {
    const { directory, databasePath } = temporaryStore();
    const connection = openSqlite(databasePath);
    applyMigrations(connection, MIGRATIONS, () => now);
    seedEvent(connection, "1");

    const backupPath = backupPathFor(databasePath, "pre-migration");
    const receipt = createStoreBackup({
      connection,
      dataDirectory: directory,
      backupPath,
    });
    connection.close();

    expect(receipt.migrationVersion).toBe(MIGRATIONS.at(-1)!.version);
    expect(receipt.journalHead).toBe(1);
    expect(receipt.byteLength).toBeGreaterThan(0);
    expect(existsSync(backupPath)).toBe(true);
    expect(existsSync(`${backupPath}-wal`)).toBe(false);
    expect(existsSync(`${backupPath}-shm`)).toBe(false);
  });

  it("overwrites a stale backup file so the operation is repeatable", () => {
    const { directory, databasePath } = temporaryStore();
    const connection = openSqlite(databasePath);
    applyMigrations(connection, MIGRATIONS, () => now);
    const backupPath = backupPathFor(databasePath, "pre-migration");
    writeFileSync(backupPath, "stale-not-a-database");

    expect(() =>
      createStoreBackup({ connection, dataDirectory: directory, backupPath }),
    ).not.toThrow();
    connection.close();
    expect(verifyStoreBackup({ dataDirectory: directory, backupPath }).migrationVersion).toBe(
      MIGRATIONS.at(-1)!.version,
    );
  });

  it("refuses to write a backup outside the data directory", () => {
    const { directory, databasePath } = temporaryStore();
    const connection = openSqlite(databasePath);
    applyMigrations(connection, MIGRATIONS, () => now);

    expect(() =>
      createStoreBackup({
        connection,
        dataDirectory: directory,
        backupPath: join(tmpdir(), "escape.sqlite3"),
      }),
    ).toThrow(PathOutsideDataDirectory);
    connection.close();
  });

  it("preserves an existing verified backup when creating a replacement fails", () => {
    const { directory, databasePath } = temporaryStore();
    const connection = openSqlite(databasePath);
    applyMigrations(connection, MIGRATIONS, () => now);
    seedEvent(connection, "1");
    const backupPath = backupPathFor(databasePath, "pre-migration");
    const original = createStoreBackup({ connection, dataDirectory: directory, backupPath });
    connection.close();

    // Closing the connection makes VACUUM fail; the temp-file-then-rename flow
    // must leave the earlier valid backup intact.
    expect(() => createStoreBackup({ connection, dataDirectory: directory, backupPath })).toThrow();
    const preserved = verifyStoreBackup({ dataDirectory: directory, backupPath });
    expect(preserved.journalHead).toBe(original.journalHead);
    expect(preserved.migrationVersion).toBe(original.migrationVersion);
  });
});

describe("verifyStoreBackup", () => {
  it("rejects a file that is not an Octant store", () => {
    const { directory } = temporaryStore();
    const backupPath = join(directory, "octant.sqlite3.backup-broken");
    const scratch = openSqlite(backupPath);
    scratch.exec("CREATE TABLE unrelated (id INTEGER) STRICT;");
    scratch.close();

    expect(() => verifyStoreBackup({ dataDirectory: directory, backupPath })).toThrow(
      BackupVerificationFailed,
    );
  });

  it("rejects a missing backup as unreadable", () => {
    const { directory } = temporaryStore();
    let observed: unknown;
    try {
      verifyStoreBackup({
        dataDirectory: directory,
        backupPath: join(directory, "absent.backup"),
      });
    } catch (error) {
      observed = error;
    }
    expect(observed).toMatchObject({ _tag: "BackupVerificationFailed", reason: "unreadable" });
  });
});

describe("restoreStoreBackup", () => {
  it("restores the exact pre-backup journal and removes stale WAL sidecars", () => {
    const { directory, databasePath } = temporaryStore();
    const connection = openSqlite(databasePath);
    applyMigrations(connection, MIGRATIONS, () => now);
    seedEvent(connection, "1");
    const backupPath = backupPathFor(databasePath, "pre-migration");
    createStoreBackup({ connection, dataDirectory: directory, backupPath });

    // Diverge the live store after the backup, then close it before restore.
    seedEvent(connection, "2");
    expect(
      (connection.prepare("SELECT count(*) AS c FROM event_journal").get() as { c: number }).c,
    ).toBe(2);
    connection.close();

    const receipt = restoreStoreBackup({ dataDirectory: directory, databasePath, backupPath });
    expect(receipt.journalHead).toBe(1);
    expect(existsSync(`${databasePath}-wal`)).toBe(false);

    const reopened = openSqlite(databasePath);
    expect(
      (reopened.prepare("SELECT count(*) AS c FROM event_journal").get() as { c: number }).c,
    ).toBe(1);
    expect(reopened.pragma("integrity_check", { simple: true })).toBe("ok");
    reopened.close();
  });

  it("refuses to restore from a backup outside the data directory", () => {
    const { directory, databasePath } = temporaryStore();
    const connection = openSqlite(databasePath);
    applyMigrations(connection, MIGRATIONS, () => now);
    connection.close();

    expect(() =>
      restoreStoreBackup({
        dataDirectory: directory,
        databasePath,
        backupPath: join(tmpdir(), "escape.sqlite3"),
      }),
    ).toThrow(PathOutsideDataDirectory);
  });

  it("refuses a backup that holds a journal but no migration history, and keeps the live store", () => {
    const { directory, databasePath } = temporaryStore();
    const connection = openSqlite(databasePath);
    applyMigrations(connection, MIGRATIONS, () => now);
    seedEvent(connection, "1");
    const backupPath = backupPathFor(databasePath, "no-history");
    createStoreBackup({ connection, dataDirectory: directory, backupPath });
    seedEvent(connection, "2");
    connection.close();
    // Restored, such a store would have the next start run the first migration
    // over tables that already exist, and fail.
    const snapshot = openSqlite(backupPath);
    snapshot.exec("DROP TABLE schema_migrations;");
    snapshot.close();

    let observed: unknown;
    try {
      restoreStoreBackup({ dataDirectory: directory, databasePath, backupPath });
    } catch (error) {
      observed = error;
    }
    expect(observed).toMatchObject({ _tag: "BackupVerificationFailed", reason: "unreadable" });
    const reopened = openSqlite(databasePath);
    expect(
      (reopened.prepare("SELECT count(*) AS c FROM event_journal").get() as { c: number }).c,
    ).toBe(2);
    reopened.close();
  });

  it("leaves the live store untouched when the backup fails verification", () => {
    const { directory, databasePath } = temporaryStore();
    const connection = openSqlite(databasePath);
    applyMigrations(connection, MIGRATIONS, () => now);
    seedEvent(connection, "1");
    connection.close();
    const backupPath = join(directory, "octant.sqlite3.backup-corrupt");
    writeFileSync(backupPath, "corrupt");

    expect(() =>
      restoreStoreBackup({ dataDirectory: directory, databasePath, backupPath }),
    ).toThrow(BackupVerificationFailed);

    const reopened = openSqlite(databasePath);
    expect(
      (reopened.prepare("SELECT count(*) AS c FROM event_journal").get() as { c: number }).c,
    ).toBe(1);
    reopened.close();
  });
});
