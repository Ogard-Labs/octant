import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  MAX_WORK_FILE_LISTING_DEPTH,
  MAX_WORK_FILE_LISTING_ENTRIES,
} from "@octant/contracts/work-file-listing";
import { createHash } from "node:crypto";
import { watch, type FSWatcher } from "node:fs";
import { liveWorkFilesystem } from "./workFilesystemPort";
import {
  joinWorkPath,
  readContainedWorkDirectoryNames,
  resolveContainedWorkPath,
} from "./workPathConfinement";

/** A live subscription to one directory tree. Closing it is always safe twice. */
export interface WorkFileWatchSubscription {
  close(): void;
}

/**
 * The filesystem observations the folder turn observer needs, behind a port so
 * the observer can be tested without a real tree and without waiting on the
 * kernel.
 *
 * `relativePath` is whatever the host named, or `undefined` when the host
 * reported a change it could not name. The observer treats an unnamed change as
 * "something under here changed" rather than guessing a path.
 */
export interface WorkFileWatchPort {
  /** A watcher alone cannot prove that a quiet turn changed nothing. */
  snapshot?(roots: readonly string[], signal: AbortSignal): Promise<string | undefined>;
  watch(
    canonicalRoot: string,
    onChange: (relativePath: string | undefined) => void,
    onFailure: () => void,
  ): WorkFileWatchSubscription;
}

/**
 * Git's own checkpoint covers its index and worktree. Also compare ignored
 * files and the contents of nested checkouts, including their metadata.
 * Only each checkout's own .git directory or worktree pointer is exempt.
 */
export async function codeCheckoutMetadata(
  roots: readonly string[],
  signal: AbortSignal,
): Promise<string | undefined> {
  if (roots.length === 0) return;
  try {
    return await snapshot(roots, signal, THREAD_ROUTE.checkout);
  } catch {
    return undefined;
  }
}

/**
 * fs.watch has no delivery barrier. Compare metadata on both sides of an
 * opted-in run, including hidden names, without reading or retaining file
 * contents. A partial walk can never confirm an empty observation.
 */
async function snapshot(
  roots: readonly string[],
  signal: AbortSignal,
  scope: FolderBoundRoute = THREAD_ROUTE.folder,
): Promise<string | undefined> {
  const deadline = AbortSignal.timeout(2_000);
  const hash = createHash("sha256");
  const queue = roots.map((root) => ({ root, path: root, depth: 0 }));
  if (queue.length > MAX_WORK_FILE_LISTING_ENTRIES) return;
  for (const { root, path, depth } of queue) {
    if (signal.aborted || deadline.aborted) return;
    if (scope === THREAD_ROUTE.checkout && (await liveWorkFilesystem.lstat(path)).isSymbolicLink)
      return;
    const entry = await resolveContainedWorkPath(liveWorkFilesystem, root, path);
    if (!entry || entry.canonical !== path || entry.stat.changedAt === undefined) return;
    const { stat } = entry;
    if (!stat.isDirectory && (!stat.isFile || depth === 0)) return;
    hash.update(JSON.stringify([path, stat.device, stat.inode, stat.size, String(stat.changedAt)]));
    if (!stat.isDirectory) continue;
    const remaining = MAX_WORK_FILE_LISTING_ENTRIES - queue.length;
    const names = await readContainedWorkDirectoryNames(
      liveWorkFilesystem,
      path,
      stat,
      remaining + 1,
    );
    if (
      !names ||
      names.length > remaining ||
      (depth >= MAX_WORK_FILE_LISTING_DEPTH && names.length)
    )
      return;
    for (const name of names) {
      if (!name || name === "." || name === ".." || name.includes("/") || name.includes("\uFFFD"))
        return;
      const child = joinWorkPath(path, name);
      if (scope === THREAD_ROUTE.checkout && depth === 0 && name === ".git") {
        const admin = await liveWorkFilesystem.lstat(child);
        if (!admin.isDirectory && !admin.isFile) return;
        continue;
      }
      queue.push({ root, path: child, depth: depth + 1 });
    }
  }
  return signal.aborted || deadline.aborted ? undefined : hash.digest("hex");
}

/**
 * Recursive `node:fs` watching of one canonical directory.
 *
 * Recursion is the platform's, not a walk of our own: macOS backs it with
 * FSEvents, so a large folder costs one subscription rather than one watcher
 * per directory. Names arrive relative to the watched root and are passed
 * through untrusted — the observer, not the port, decides which of them may be
 * recorded against a turn.
 */
export const liveWorkFileWatchPort: WorkFileWatchPort = {
  snapshot,
  watch(canonicalRoot, onChange, onFailure) {
    let watcher: FSWatcher;
    try {
      watcher = watch(canonicalRoot, { recursive: true, persistent: false });
    } catch {
      onFailure();
      return { close: () => undefined };
    }
    watcher.on("change", (_event, filename) => {
      onChange(typeof filename === "string" ? filename : undefined);
    });
    watcher.on("error", () => {
      onFailure();
    });
    watcher.on("close", () => {
      onFailure();
    });
    let closed = false;
    return {
      close: () => {
        if (closed) return;
        closed = true;
        watcher.removeAllListeners();
        try {
          watcher.close();
        } catch {
          // A watcher the host already tore down needs no second close.
        }
      },
    };
  },
};
