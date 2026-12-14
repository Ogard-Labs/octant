import { createHash } from "node:crypto";
import { lstat, mkdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";

/**
 * Where an agent's Browser holds the files a page downloaded, before the
 * person says whether the thread's workspace may have one. Each host has its
 * own folder, named for its data directory, and each Browser of a host its own
 * folder inside that: every host of one user shares the temporary folder, so
 * one host or Browser starting never clears another's held files.
 */
export type BrowserDownloadHoldKind = "headless" | "desktop";

const HOLD_KINDS: ReadonlyArray<BrowserDownloadHoldKind> = ["headless", "desktop"];

function holdOwner(): string {
  return typeof process.getuid === "function" ? String(process.getuid()) : "user";
}

/** The folder every host of this user shares. */
function holdParent(temporaryFolder: string): string {
  return join(temporaryFolder, `octant-browser-downloads-${holdOwner()}`);
}

/**
 * One host's folder, named for its data directory as its control socket is.
 * Computed here rather than read from the host runtime paths, which Windows
 * does not have.
 */
function holdHostFolder(dataDirectory: string, temporaryFolder: string): string {
  const identity = createHash("sha256")
    .update("octant.host-runtime.browser-downloads.v1\0")
    .update(holdOwner())
    .update("\0")
    .update(dataDirectory)
    .digest("hex")
    .slice(0, 20);
  return join(holdParent(temporaryFolder), identity);
}

export function browserDownloadHoldRoot(
  kind: BrowserDownloadHoldKind,
  dataDirectory: string,
  temporaryFolder: string = tmpdir(),
): string {
  return join(holdHostFolder(dataDirectory, temporaryFolder), kind);
}

/** Make a folder that holds held files, or refuse one that is not ours. */
async function preparePrivateFolder(folder: string): Promise<void> {
  // Checked before anything under it is removed: a link or a folder someone
  // else made in the shared temporary folder is not ours, and removing a child
  // through it would delete somewhere else.
  const existing = await lstat(folder).catch(() => undefined);
  if (existing !== undefined && (existing.isSymbolicLink() || !existing.isDirectory())) {
    await rm(folder, { recursive: true, force: true });
  }
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const stats = await lstat(folder);
  if (
    !stats.isDirectory() ||
    stats.isSymbolicLink() ||
    (typeof process.getuid === "function" && stats.uid !== process.getuid())
  ) {
    throw new Error("The Browser's download folder is not private to this user.");
  }
}

/**
 * Empty and recreate a hold folder, private to this user. Called when a host
 * starts, so a file held by an earlier run, whose page and question are gone,
 * is never left behind.
 */
export async function prepareBrowserDownloadHoldRoot(
  kind: BrowserDownloadHoldKind,
  dataDirectory: string,
  temporaryFolder: string = tmpdir(),
): Promise<string> {
  const root = browserDownloadHoldRoot(kind, dataDirectory, temporaryFolder);
  const parent = holdParent(temporaryFolder);
  await preparePrivateFolder(parent);
  // Earlier releases held every host's files directly in the shared folder.
  // Nothing reads those folders now, so a file one of them still held when it
  // quit would stay in the temporary folder after an update. Removed only once
  // the shared folder has proved to be this user's own.
  await Promise.all(
    HOLD_KINDS.map((legacy) => rm(join(parent, legacy), { recursive: true, force: true })),
  );
  await preparePrivateFolder(holdHostFolder(dataDirectory, temporaryFolder));
  await rm(root, { recursive: true, force: true });
  await mkdir(root, { mode: 0o700 });
  return realpath(root);
}

/**
 * Whether a path lies inside one of this host's hold folders. The check is on
 * the resolved path, so a server asked to read a held file refuses anything a
 * runtime names outside them, another host's files included.
 */
export async function isInsideBrowserDownloadHold(
  path: string,
  dataDirectory: string,
  temporaryFolder: string = tmpdir(),
): Promise<boolean> {
  let canonical: string;
  try {
    canonical = await realpath(resolve(path));
  } catch {
    return false;
  }
  for (const kind of HOLD_KINDS) {
    let root: string;
    try {
      root = await realpath(browserDownloadHoldRoot(kind, dataDirectory, temporaryFolder));
    } catch {
      continue;
    }
    if (canonical.startsWith(`${root}${sep}`)) return true;
  }
  return false;
}
