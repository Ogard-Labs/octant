import { decodeUtcTimestamp } from "@octant/contracts/events";
import type { HostControlStatus } from "@octant/contracts/host-control";
import type { WindowsSqliteStores } from "@octant/host-runtime";
import { dirname, join, win32 } from "node:path";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import {
  BackupVerificationFailed,
  PathOutsideDataDirectory,
  StoreBackupFailed,
  StoreRestoreFailed,
} from "./dataLifecycleErrors";
import { isPathWithinDirectory } from "./storePath";
import { readBackupFacts, type BackupFacts } from "./backupFacts";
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

/**
 * How much of the store a verification proves. A manual backup, an import and a
 * restore prove everything (`integrity_check`). A transient pre-migration
 * snapshot only has to undo an interrupted migration, and a clone copies the
 * pages as they are, so it is checked structurally (`quick_check`): that does
 * not compare indexes with their tables, which `VACUUM INTO` would have rebuilt.
 */
export type BackupCheck = "full" | "quick";

export interface BackupCommonInput {
  readonly windowsFiles?: WindowsSqliteStores;
  readonly dataDirectory: string;
  readonly openConnection?: OpenBackupConnection;
  readonly check?: BackupCheck;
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
    /** `clone-when-possible` is for the transient pre-migration snapshot only. */
    readonly method?: "vacuum-into" | "clone-when-possible";
    readonly cloneFile?: (from: string, to: string) => void;
  },
): StoreBackupReceipt {
  if (!isPathWithinDirectory(input.dataDirectory, input.backupPath)) {
    throw new PathOutsideDataDirectory({ purpose: "backup" });
  }

  assertNativeFile(input, input.backupPath);
  const temporaryPath = temporaryBackupPath(input.backupPath, input.windowsFiles);
  assertNativeFile(input, temporaryPath);
  removeQuietly(temporaryPath, input.windowsFiles);
  const cloned =
    input.method === "clone-when-possible" &&
    input.windowsFiles === undefined &&
    tryCloneStore(input.connection, temporaryPath, input.cloneFile ?? cloneFileOnWrite);
  if (!cloned) {
    try {
      input.connection.exec(`VACUUM main INTO '${escapeSqlPath(temporaryPath)}'`);
    } catch {
      removeQuietly(temporaryPath, input.windowsFiles);
      throw new StoreBackupFailed({ operation: "create" });
    }
  }

  let verification: { readonly migrationVersion: number; readonly journalHead: number };
  try {
    verification = verifyStoreBackup({
      dataDirectory: input.dataDirectory,
      backupPath: temporaryPath,
      check: cloned ? "quick" : "full",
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
    return judgeBackupFacts(readBackupFacts(connection, input.check ?? "full"));
  } catch (error) {
    if (error instanceof BackupVerificationFailed) throw error;
    throw new BackupVerificationFailed({ reason: "unreadable" });
  } finally {
    connection?.close();
  }
}

/**
 * Whether a snapshot is a usable Octant store: it passed the integrity check,
 * and it carries an event journal with its migration history, or is a
 * first-launch baseline with no migration applied yet. Returns its version and journal head, or throws a
 * redacted verification failure.
 */
export function judgeBackupFacts(facts: BackupFacts): {
  readonly migrationVersion: number;
  readonly journalHead: number;
} {
  if (facts.integrity !== "ok") {
    throw new BackupVerificationFailed({ reason: "integrity-check-failed" });
  }
  if (!facts.tables.includes("event_journal")) {
    // A first-launch baseline has no journal yet: either an empty database or
    // just the (empty) migration-history table created before the very first
    // migration. Any other shape (unrelated tables, applied migration rows
    // without a journal) is not a recoverable Octant snapshot.
    const onlyBaselineTables = facts.tables.every((name) => name === "schema_migrations");
    if (onlyBaselineTables && facts.appliedMigrationCount === 0) {
      return { migrationVersion: 0, journalHead: 0 };
    }
    throw new BackupVerificationFailed({ reason: "not-an-octant-store" });
  }
  // A journal without its migration history cannot say which schema it holds.
  // Restored, the next start would run the first migration over its tables and
  // fail.
  if (!facts.tables.includes("schema_migrations")) {
    throw new BackupVerificationFailed({ reason: "unreadable" });
  }
  return { migrationVersion: facts.migrationVersion, journalHead: facts.journalHead };
}

/**
 * Work the store worker runs on its own connection for a backup.
 * `unavailable`: no worker answered, so the host takes the backup itself.
 */
export interface BackupWorker {
  readonly vacuumInto: (path: string) => Promise<"done" | "failed" | "unavailable">;
  readonly inspectBackup: (path: string) => Promise<BackupFacts | "failed" | "unavailable">;
}

/**
 * `createStoreBackup` with its `VACUUM INTO` and verification run on the store
 * worker's connection, so the host thread only awaits them: on the host they
 * held every client for 2.3–3.1 s on a 206 MB store. Not for Windows, which
 * runs no worker, and always the full check, as a manual backup takes.
 * Returns `unavailable`, having removed what it wrote, when the worker is gone.
 */
export async function createStoreBackupOnWorker(input: {
  readonly dataDirectory: string;
  readonly backupPath: string;
  readonly worker: BackupWorker;
}): Promise<StoreBackupReceipt | "unavailable"> {
  if (!isPathWithinDirectory(input.dataDirectory, input.backupPath)) {
    throw new PathOutsideDataDirectory({ purpose: "backup" });
  }
  const temporaryPath = temporaryBackupPath(input.backupPath, undefined);
  removeQuietly(temporaryPath, undefined);
  const written = await input.worker.vacuumInto(temporaryPath);
  if (written !== "done") {
    removeQuietly(temporaryPath, undefined);
    if (written === "unavailable") return "unavailable";
    throw new StoreBackupFailed({ operation: "create" });
  }
  let verification: { readonly migrationVersion: number; readonly journalHead: number };
  try {
    const facts = await input.worker.inspectBackup(temporaryPath);
    if (facts === "unavailable") {
      removeBackupTempSidecars(temporaryPath, undefined);
      removeQuietly(temporaryPath, undefined);
      return "unavailable";
    }
    if (facts === "failed") throw new BackupVerificationFailed({ reason: "unreadable" });
    verification = judgeBackupFacts(facts);
  } catch (error) {
    removeBackupTempSidecars(temporaryPath, undefined);
    removeQuietly(temporaryPath, undefined);
    throw error;
  }
  try {
    renameSync(temporaryPath, input.backupPath);
    removeBackupTempSidecars(temporaryPath, undefined);
  } catch {
    removeBackupTempSidecars(temporaryPath, undefined);
    removeQuietly(temporaryPath, undefined);
    throw new StoreBackupFailed({ operation: "create" });
  }
  return {
    migrationVersion: verification.migrationVersion,
    journalHead: verification.journalHead,
    byteLength: byteLength(input.backupPath),
  };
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

/**
 * A copy-on-write clone of the main file takes about constant time on APFS,
 * where `VACUUM INTO` plus a full integrity check grew with the store. Only
 * macOS qualifies; every other platform, a volume without cloning and a store
 * whose WAL cannot be folded in fall back to `VACUUM INTO`.
 */
function tryCloneStore(
  connection: SqliteConnection,
  temporaryPath: string,
  cloneFile: (from: string, to: string) => void,
): boolean {
  if (process.platform !== "darwin") return false;
  try {
    // The host is the only writer at startup, so truncating the WAL leaves the
    // main file holding every committed row. A busy checkpoint means a reader
    // pins frames in the WAL and the main file alone would miss them.
    const checkpoint = connection.pragma("wal_checkpoint(TRUNCATE)") as ReadonlyArray<{
      readonly busy: number;
    }>;
    if (checkpoint[0]?.busy !== 0) return false;
    const mainPath = connection.pragma("database_list") as ReadonlyArray<{
      readonly name: string;
      readonly file: string;
    }>;
    const main = mainPath.find((entry) => entry.name === "main")?.file;
    if (main === undefined || main === "") return false;
    cloneFile(main, temporaryPath);
    return true;
  } catch {
    removeQuietly(temporaryPath);
    return false;
  }
}

// `cp -c` calls clonefile(2) but, on a volume that cannot clone (HFS+, exFAT,
// SMB), quietly falls back to copyfile(2): a full byte copy that keeps index
// damage and would be checked only by quick_check. `df -T apfs` lists a path
// only when it sits on APFS, so a volume that cannot clone is refused here and
// the caller takes `VACUUM INTO` instead. Node's copyFileSync with
// COPYFILE_FICLONE_FORCE answers ENOSYS on macOS (observed on Node 24), so the
// system tools are the portable route.
function cloneFileOnWrite(from: string, to: string): void {
  for (const path of [from, dirname(to)]) {
    execFileSync("/bin/df", ["-T", "apfs", path], { stdio: "ignore" });
  }
  execFileSync("/bin/cp", ["-c", from, to], { stdio: "ignore" });
}

export function backupPathFor(databasePath: string, label: string): string {
  return `${databasePath}.backup-${label}`;
}

// A reader that did not close leaves `-wal` and `-shm` beside a backup.
const BACKUP_FILE =
  /^octant\.sqlite3\.backup-(?!tmp2?-|pre-migration$)[a-z0-9][a-z0-9-]*(?<!-(wal|shm))$/;

/**
 * When the newest finished backup in the data directory was written and how
 * large it is, or undefined when there is none. A snapshot still being written
 * and the transient pre-migration one are not backups a person can go back to.
 * The path stays here: what is said about it crosses to clients.
 */
export function newestStoreBackup(dataDirectory: string): HostControlStatus["lastBackup"] {
  const newest = newestBackupFile(dataDirectory);
  return newest === undefined
    ? undefined
    : {
        at: decodeUtcTimestamp(new Date(newest.time).toISOString()),
        byteLength: newest.byteLength,
      };
}

/**
 * The backup a restore puts back: the newest finished one, whichever name it
 * was given, which is the one Settings and the status speak of.
 */
export function newestStoreBackupPath(dataDirectory: string): string | undefined {
  return newestBackupFile(dataDirectory)?.path;
}

function newestBackupFile(
  dataDirectory: string,
): { readonly path: string; readonly time: number; readonly byteLength: number } | undefined {
  let newest:
    | { readonly path: string; readonly time: number; readonly byteLength: number }
    | undefined;
  try {
    for (const name of readdirSync(dataDirectory)) {
      if (!BACKUP_FILE.test(name)) continue;
      const file = statSync(join(dataDirectory, name), { throwIfNoEntry: false });
      if (file?.isFile() !== true) continue;
      if (newest === undefined || file.mtimeMs > newest.time) {
        newest = { path: join(dataDirectory, name), time: file.mtimeMs, byteLength: file.size };
      }
    }
  } catch {
    return undefined;
  }
  return newest;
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
