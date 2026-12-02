import type { WindowsSqliteStores } from "@octant/host-runtime";
import { win32 } from "node:path";
import { copyFileSync, existsSync, renameSync, rmSync, statSync } from "node:fs";
import {
  BackupVerificationFailed,
  PathOutsideDataDirectory,
  StoreBackupFailed,
  StoreRestoreFailed,
} from "./dataLifecycleErrors";
import { isPathWithinDirectory } from "./storePath";
import { openAdmittedSqlite, openSqlite, type SqliteConnection } from "./sqlitePort";

// File-level backup and restore for the disposable SQLite store. A backup is a
// single self-contained SQLite file produced by `VACUUM INTO`, so it carries no
// WAL sidecars and can be verified and swapped in atomically. Every path is
// confined to the resolved data directory before any filesystem write.

export interface StoreBackupReceipt {
  readonly migrationVersion: number;
  readonly journalHead: number;
  readonly byteLength: number;
}

export interface OpenBackupConnection {
  (path: string): SqliteConnection;
}

export interface BackupCommonInput {
  readonly windowsFiles?: WindowsSqliteStores;
  readonly dataDirectory: string;
  readonly openConnection?: OpenBackupConnection;
}

/**
 * Writes a verified, self-contained snapshot of the live store to `backupPath`.
 * The snapshot is produced with `VACUUM INTO` against the open connection, then
 * reopened and verified before the receipt is returned. A pre-existing file at
 * `backupPath` is removed first so the operation is repeatable.
 */
export function createStoreBackup(
  input: BackupCommonInput & {
    readonly connection: SqliteConnection;
    readonly backupPath: string;
  },
): StoreBackupReceipt {
  if (!isPathWithinDirectory(input.dataDirectory, input.backupPath)) {
    throw new PathOutsideDataDirectory({ purpose: "backup" });
  }

  assertNativeFile(input, input.backupPath);
  const temporaryPath = temporaryBackupPath(input.backupPath, input.windowsFiles);
  assertNativeFile(input, temporaryPath);
  removeQuietly(temporaryPath, input.windowsFiles);
  try {
    input.connection.exec(`VACUUM main INTO '${escapeSqlPath(temporaryPath)}'`);
  } catch {
    removeQuietly(temporaryPath, input.windowsFiles);
    throw new StoreBackupFailed({ operation: "create" });
  }

  let verification: { readonly migrationVersion: number; readonly journalHead: number };
  try {
    verification = verifyStoreBackup({
      dataDirectory: input.dataDirectory,
      backupPath: temporaryPath,
      ...(input.openConnection === undefined ? {} : { openConnection: input.openConnection }),
      ...(input.windowsFiles === undefined ? {} : { windowsFiles: input.windowsFiles }),
    });
  } catch (error) {
    removeBackupTempSidecars(temporaryPath, input.windowsFiles);
    removeQuietly(temporaryPath, input.windowsFiles);
    throw error;
  }

  try {
    assertNativeFile(input, temporaryPath);
    renameSync(temporaryPath, input.backupPath);
    assertNativeFile(input, input.backupPath);
    removeBackupTempSidecars(temporaryPath, input.windowsFiles);
  } catch {
    removeBackupTempSidecars(temporaryPath, input.windowsFiles);
    removeQuietly(temporaryPath, input.windowsFiles);
    throw new StoreBackupFailed({ operation: "create" });
  }

  return {
    migrationVersion: verification.migrationVersion,
    journalHead: verification.journalHead,
    byteLength: byteLength(input.backupPath),
  };
}

/**
 * Opens the backup file and confirms it is a usable Octant store: it passes
 * SQLite `integrity_check`, exposes a readable migration history, and carries an
 * event journal. Returns the recovered version/head or throws a redacted
 * verification failure.
 */
export function verifyStoreBackup(input: BackupCommonInput & { readonly backupPath: string }): {
  readonly migrationVersion: number;
  readonly journalHead: number;
} {
  if (!isPathWithinDirectory(input.dataDirectory, input.backupPath)) {
    throw new PathOutsideDataDirectory({ purpose: "restore" });
  }
  if (!existsSync(input.backupPath)) {
    throw new BackupVerificationFailed({ reason: "unreadable" });
  }

  assertNativeFile(input, input.backupPath);
  const open =
    input.windowsFiles === undefined
      ? (input.openConnection ?? openSqlite)
      : (path: string) => {
          const label = /^octant\.sqlite3\.backup-([a-z0-9][a-z0-9-]{0,31})$/.exec(
            win32.basename(path),
          )?.[1];
          if (label === undefined) throw new BackupVerificationFailed({ reason: "unreadable" });
          const admission = input.windowsFiles?.backup(label);
          if (admission?.status !== "ready" || admission.databasePath !== path) {
            if (admission?.status === "ready") admission.close();
            throw new BackupVerificationFailed({ reason: "unreadable" });
          }
          return openAdmittedSqlite(admission);
        };
  let connection: SqliteConnection | undefined;
  try {
    connection = open(input.backupPath);
    if (connection.pragma("integrity_check", { simple: true }) !== "ok") {
      throw new BackupVerificationFailed({ reason: "integrity-check-failed" });
    }
    if (!hasTable(connection, "event_journal")) {
      // A first-launch baseline has no journal yet: either an empty database or
      // just the (empty) migration-history table created before the very first
      // migration. Any other shape (unrelated tables, applied migration rows
      // without a journal) is not a recoverable Octant snapshot.
      const onlyBaselineTables = userTables(connection).every(
        (name) => name === "schema_migrations",
      );
      const appliedMigrationCount = hasTable(connection, "schema_migrations")
        ? numberValue(connection.prepare("SELECT count(*) AS value FROM schema_migrations").get())
        : 0;
      if (onlyBaselineTables && appliedMigrationCount === 0) {
        return { migrationVersion: 0, journalHead: 0 };
      }
      throw new BackupVerificationFailed({ reason: "not-an-octant-store" });
    }
    return {
      migrationVersion: numberValue(
        connection
          .prepare("SELECT coalesce(max(version), 0) AS value FROM schema_migrations")
          .get(),
      ),
      journalHead: numberValue(
        connection
          .prepare("SELECT coalesce(max(global_sequence), 0) AS value FROM event_journal")
          .get(),
      ),
    };
  } catch (error) {
    if (error instanceof BackupVerificationFailed) throw error;
    throw new BackupVerificationFailed({ reason: "unreadable" });
  } finally {
    connection?.close();
  }
}

/**
 * Replaces the live store at `databasePath` with a verified backup. The caller
 * MUST have closed every connection to `databasePath` first. The backup is
 * verified before any destructive filesystem write, then swapped in through a
 * temporary file and atomic rename so an interrupted restore never leaves a
 * half-written store. Stale WAL/SHM sidecars of the replaced store are removed.
 */
export function restoreStoreBackup(
  input: BackupCommonInput & {
    readonly databasePath: string;
    readonly backupPath: string;
  },
): StoreBackupReceipt {
  if (
    !isPathWithinDirectory(input.dataDirectory, input.databasePath) ||
    !isPathWithinDirectory(input.dataDirectory, input.backupPath)
  ) {
    throw new PathOutsideDataDirectory({ purpose: "restore" });
  }

  let verification: { readonly migrationVersion: number; readonly journalHead: number };
  try {
    verification = verifyStoreBackup({
      dataDirectory: input.dataDirectory,
      backupPath: input.backupPath,
      ...(input.openConnection === undefined ? {} : { openConnection: input.openConnection }),
      ...(input.windowsFiles === undefined ? {} : { windowsFiles: input.windowsFiles }),
    });
  } catch (error) {
    if (error instanceof BackupVerificationFailed || error instanceof PathOutsideDataDirectory) {
      throw error;
    }
    throw new StoreRestoreFailed({ stage: "verify-backup" });
  }

  const temporaryPath = `${input.databasePath}.restore-${process.pid}.tmp`;
  try {
    assertNativeFile(input, input.databasePath);
    assertNativeFile(input, temporaryPath);
    removeQuietly(temporaryPath, input.windowsFiles);
    copyFileSync(input.backupPath, temporaryPath);
    assertNativeFile(input, temporaryPath);
    // Unlink stale WAL/SHM sidecars before swapping the restored main file in,
    // so an interrupted restore or concurrent reader can never replay old WAL
    // frames onto the restored store.
    if (input.windowsFiles !== undefined) {
      // Native inspection covers this exact main file and all three sidecars.
      // Only the trusted owner can mutate its held private profile here.
      rmSync(`${input.databasePath}-wal`, { force: true });
      rmSync(`${input.databasePath}-shm`, { force: true });
    } else {
      removeQuietly(`${input.databasePath}-wal`);
      removeQuietly(`${input.databasePath}-shm`);
    }
    renameSync(temporaryPath, input.databasePath);
    assertNativeFile(input, input.databasePath);
  } catch {
    removeQuietly(temporaryPath, input.windowsFiles);
    throw new StoreRestoreFailed({ stage: "swap-store" });
  }

  return {
    migrationVersion: verification.migrationVersion,
    journalHead: verification.journalHead,
    byteLength: byteLength(input.databasePath),
  };
}

export function backupPathFor(databasePath: string, label: string): string {
  return `${databasePath}.backup-${label}`;
}

function hasTable(connection: SqliteConnection, name: string): boolean {
  return (
    connection
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get(name) !== undefined
  );
}

function userTables(connection: SqliteConnection): ReadonlyArray<string> {
  return (
    connection
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .all() as ReadonlyArray<{ readonly name: string }>
  ).map((row) => row.name);
}

function numberValue(row: unknown): number {
  return (row as { readonly value: number }).value;
}

function byteLength(path: string): number {
  try {
    return statSync(path).size;
  } catch {
    return 0;
  }
}

function assertNativeFile(input: BackupCommonInput, path: string): void {
  if (process.platform === "win32" && input.windowsFiles === undefined)
    throw new StoreBackupFailed({ operation: "create" });
  if (input.windowsFiles?.inspect(path).status === "refused")
    throw new StoreBackupFailed({ operation: "create" });
}

function removeQuietly(path: string, files?: WindowsSqliteStores): void {
  try {
    if (
      (process.platform === "win32" && files === undefined) ||
      files?.inspect(path).status === "refused"
    )
      return;
    rmSync(path, { force: true });
  } catch {
    // best effort; a missing file is the desired post-state
  }
}

function temporaryBackupPath(backupPath: string, windowsFiles?: WindowsSqliteStores): string {
  if (windowsFiles !== undefined) {
    const pidTag = process.pid.toString(36);
    const candidate = win32.join(win32.dirname(backupPath), `octant.sqlite3.backup-tmp-${pidTag}`);
    return candidate === backupPath
      ? win32.join(win32.dirname(backupPath), `octant.sqlite3.backup-tmp2-${pidTag}`)
      : candidate;
  }
  return `${backupPath}.tmp-${process.pid}`;
}

function removeBackupTempSidecars(temporaryPath: string, windowsFiles?: WindowsSqliteStores): void {
  if (windowsFiles !== undefined) {
    rmSync(`${temporaryPath}-wal`, { force: true });
    rmSync(`${temporaryPath}-shm`, { force: true });
  } else {
    removeQuietly(`${temporaryPath}-wal`);
    removeQuietly(`${temporaryPath}-shm`);
  }
}

function escapeSqlPath(path: string): string {
  return path.replace(/'/g, "''");
}
