import { createHash } from "node:crypto";
import { closeSync, lstatSync, openSync } from "node:fs";
import { mkdir, realpath } from "node:fs/promises";
import { dirname, join } from "node:path";

type LockScope = "installation" | "policy";
export class HostUpdateLockError extends Error {
  override readonly name = "HostUpdateLockError";
  readonly scope: LockScope;
  readonly code: "operation-busy" | "lock-unavailable";

  constructor(scope: LockScope, code: "operation-busy" | "lock-unavailable") {
    super(
      code === "operation-busy"
        ? scope === "policy"
          ? "Octant is saving the update policy or cleaning up releases. Retry when it finishes."
          : "Another Octant install, update, rollback or cleanup is in progress. Retry when it finishes."
        : `Octant could not safely lock the update ${scope}. Check its location and ownership.`,
    );
    this.scope = scope;
    this.code = code;
  }
}

const held = Symbol("install operation");
export interface InstallOperation {
  readonly [held]: true;
  readonly installRoot: string;
  readonly rootIdentity: string;
}

/** Keep a reviewed or locked installation bound to its original plain directory. */
export function installDirectoryIdentity(path: string): string | undefined {
  try {
    const entry = lstatSync(path, { bigint: true });
    return entry.isDirectory() ? `${entry.dev}:${entry.ino}:${entry.birthtimeNs}` : undefined;
  } catch {
    return undefined;
  }
}

function checkLockFile(scope: LockScope, path: string, existingOnly: boolean): void {
  // Create once. Never open and close a second ordinary descriptor on a held
  // file, which can release this process's POSIX advisory locks.
  if (!existingOnly) {
    try {
      closeSync(openSync(path, "wx", 0o600));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
  const entry = lstatSync(path);
  if (
    !entry.isFile() ||
    entry.nlink !== 1 ||
    entry.size !== 0 ||
    (process.platform !== "win32" &&
      (entry.uid !== process.getuid?.() || (entry.mode & 0o077) !== 0))
  ) {
    throw new HostUpdateLockError(scope, "lock-unavailable");
  }
  // An empty lock never has a database journal or WAL. Do not open a
  // pre-existing sidecar, even if it is a broken symlink.
  for (const suffix of ["-journal", "-wal", "-shm"]) {
    if (lstatSync(path + suffix, { throwIfNoEntry: false })) {
      throw new HostUpdateLockError(scope, "lock-unavailable");
    }
  }
}

async function lockPath(scope: LockScope, target: string): Promise<string> {
  if (scope === "policy") {
    const directory = dirname(target);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    return join(await realpath(directory), ".host-update-policy.lock");
  }
  const root = target;
  const key = process.platform === "linux" ? root : root.normalize("NFC").toLowerCase();
  return join(
    dirname(root),
    `.octant-install-${createHash("sha256").update(key).digest("hex")}.lock`,
  );
}

async function acquireLock(scope: LockScope, target: string, existingOnly: boolean) {
  try {
    // Both supported runtimes provide DatabaseSync. No app database is opened.
    const { DatabaseSync } = await import("node:sqlite");
    // Resolve once. A caller's alias may point elsewhere before the operation ends.
    const canonical = scope === "installation" ? await realpath(target) : target;
    const path = await lockPath(scope, canonical);
    checkLockFile(scope, path, existingOnly);
    const lock = new DatabaseSync(path);
    try {
      lock.exec("PRAGMA busy_timeout=0; PRAGMA journal_mode=MEMORY; BEGIN EXCLUSIVE");
      return { lock, canonical };
    } catch (error) {
      lock.close();
      throw error;
    }
  } catch (error) {
    const sqlite = error as { readonly code?: string; readonly errcode?: number };
    const busy = sqlite.code === "SQLITE_BUSY" || sqlite.errcode === 5;
    throw new HostUpdateLockError(scope, busy ? "operation-busy" : "lock-unavailable");
  }
}

async function withLock<T>(
  scope: LockScope,
  target: string,
  run: (canonical: string) => Promise<T>,
  existingOnly = false,
): Promise<T> {
  const { lock, canonical } = await acquireLock(scope, target, existingOnly);
  try {
    return await run(canonical);
  } finally {
    lock.close();
  }
}

/** Policy writers never take the installation lock. Cleanup always takes it first. */
export function withHostUpdatePolicyLock<T>(policyPath: string, run: () => Promise<T>): Promise<T> {
  return withLock("policy", policyPath, run);
}

/**
 * The host maintenance owner must release before service startup. Keep a
 * separate OS lock through startup, health, recovery and retention. SQLite
 * only locks an empty sibling file, never the store. No schema, data or
 * journal is created. Never unlink the file or steal a lock by age.
 */
export async function withInstallOperation<T>(
  installRoot: string,
  run: (operation: InstallOperation) => Promise<T>,
  options?: { readonly existingOnly: boolean },
): Promise<T> {
  return withLock(
    "installation",
    installRoot,
    (canonical) => {
      const rootIdentity = installDirectoryIdentity(canonical);
      if (!rootIdentity) throw new HostUpdateLockError("installation", "lock-unavailable");
      return run({ [held]: true, installRoot: canonical, rootIdentity });
    },
    options?.existingOnly,
  );
}
