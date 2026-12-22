import { execFile } from "node:child_process";
import {
  closeSync,
  openSync,
  readlinkSync,
  lstatSync,
  unlinkSync,
  type BigIntStats,
} from "node:fs";
import { constants, link, open, readlink, rename, unlink, type FileHandle } from "node:fs/promises";

const darwinNoFollowAny = 0x20000000;

/**
 * Opens a path a confinement sequence already canonicalized, so that the open
 * handle provably reached the object at that path and not one beyond a link.
 *
 * Every confined Code and Work read resolves a path several times: `realpath`
 * for containment, `stat` for identity, then `open`. Each resolves the
 * ancestors afresh, and `O_NOFOLLOW` guards only the final component. An agent
 * that can write the root can flip an ancestor directory between a real
 * directory and a link to a host folder, so `realpath` sees the root while the
 * `stat` and the `open` both reach the host file and the device/inode equality
 * passes. A rename loop won that race in roughly one attempt in fifty to one
 * in a hundred against every Code and Work read and listing surface. Only the
 * open itself can say which path it took:
 *
 * - Linux names the handle's location at `/proc/self/fd/N`; it must equal the
 *   canonical path.
 * - macOS cannot name it from Node or Bun, but `O_NOFOLLOW_ANY` (fcntl.h,
 *   macOS 11+, so every Apple Silicon host) makes the kernel refuse a link in
 *   any component during the open itself. A canonical path holds no links, so
 *   the object opened is the one at that path.
 * - Elsewhere there is no such guarantee and the open refuses.
 *
 * A refusal is thrown, as a failed open already is; every caller maps a failed
 * open to its own surface's refusal.
 */
export async function openConfinedPath(
  canonicalPath: string,
  flags: number,
  mode?: number,
): Promise<FileHandle> {
  if (process.platform === "darwin") {
    // O_NOFOLLOW_ANY subsumes O_NOFOLLOW, and macOS refuses the pair with
    // EINVAL, so it replaces the final-component flag rather than adding to it.
    return await open(canonicalPath, flags | darwinNoFollowAny, mode);
  }
  if (process.platform !== "linux") {
    throw new Error("this platform cannot prove where an open handle landed");
  }
  const handle = await open(canonicalPath, flags | constants.O_NOFOLLOW, mode);
  let location: string;
  try {
    location = await readlink(`/proc/self/fd/${handle.fd}`);
  } catch (error) {
    await handle.close().catch(() => undefined);
    throw error;
  }
  if (location !== canonicalPath) {
    await handle.close().catch(() => undefined);
    throw new Error("the opened object is not at the confined path");
  }
  return handle;
}

/**
 * `openConfinedPath` for a caller that has to stay synchronous: the Git launch
 * preparation that decides which out-of-root metadata a confined Git child may
 * reach is built synchronously by every Git port. Returns a descriptor the
 * caller must close.
 */
export function openConfinedPathSync(canonicalPath: string, flags: number): number {
  if (process.platform === "darwin") return openSync(canonicalPath, flags | darwinNoFollowAny);
  if (process.platform !== "linux") {
    throw new Error("this platform cannot prove where an open handle landed");
  }
  const descriptor = openSync(canonicalPath, flags | constants.O_NOFOLLOW);
  let location: string;
  try {
    location = readlinkSync(`/proc/self/fd/${descriptor}`);
  } catch (error) {
    closeSync(descriptor);
    throw error;
  }
  if (location !== canonicalPath) {
    closeSync(descriptor);
    throw new Error("the opened object is not at the confined path");
  }
  return descriptor;
}

/**
 * The metadata of the object at a canonical path, read from a proved open.
 *
 * A path `stat` resolves the ancestors afresh just as an open does, so a swap
 * after `realpath` let it report a host object's kind and size; listings carry
 * that size to the renderer without ever opening the file. Reading it from the
 * handle `openConfinedPath` proved keeps the identity and every reported fact
 * on the object at the canonical path. O_NONBLOCK keeps a FIFO from holding the
 * open; an entry the host cannot open at all is refused like any failed open.
 */
export async function statConfinedPath(canonicalPath: string): Promise<BigIntStats> {
  const handle = await openConfinedPath(canonicalPath, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    return await handle.stat({ bigint: true });
  } finally {
    await handle.close().catch(() => undefined);
  }
}

/**
 * The path `opendir` should enumerate so it lists the directory `handle` holds.
 *
 * Node cannot enumerate from a descriptor, and `opendir(path)` resolves the path
 * once more. On Linux `/proc/self/fd/N` resolves to the held object itself, so
 * the names come from the directory the handle proved. macOS has no such path
 * (`/dev/fd/N` names a duplicated descriptor whose behaviour as a directory is
 * unverified), so there the enumeration still resolves the canonical path, and
 * every name a caller acts on must be re-resolved through confinement.
 */
export function confinedEnumerationPath(handle: FileHandle, canonicalPath: string): string {
  return process.platform === "linux" ? `/proc/self/fd/${handle.fd}` : canonicalPath;
}

/**
 * Removes one name from a directory a confinement sequence canonicalized, so
 * the entry removed is the one in the directory at that path even when an
 * ancestor is swapped for a link to a host folder while the removal runs.
 *
 * A path `unlink` resolves the ancestors afresh, exactly as a path open does,
 * so it follows such a swap and deletes the host file of the same name. The
 * removal must instead be relative to a directory proved to sit at the
 * canonical path:
 *
 * - Linux opens the directory through `openConfinedPath` and unlinks the name
 *   under `/proc/self/fd/N`, which resolves to the held directory itself.
 * - macOS has no descriptor-relative unlink reachable from Node or Bun
 *   (`/dev/fd/N/name` fails), so a child process does it from its working
 *   directory: `/bin/pwd -P` reports where that directory really is, it must
 *   equal the canonical path, and `rm` then removes the name relative to it.
 *   A swap after that check moves the directory the child already holds, so
 *   the name removed is still inside the root.
 * - Elsewhere there is no such guarantee and the removal refuses.
 *
 * Unlinking never follows the final name, so a link planted there is removed
 * rather than its target. A refusal or failure is thrown.
 */
export async function removeConfinedEntry(canonicalDirectory: string, name: string): Promise<void> {
  if (!isEntryName(name)) {
    throw new Error("a confined removal names one entry of its directory");
  }
  if (process.platform === "darwin") {
    await new Promise<void>((resolve, reject) => {
      execFile(
        "/bin/sh",
        [
          "-c",
          '[ "$(/bin/pwd -P)" = "$1" ] && exec /bin/rm -f -- "$2"',
          "octant-confined-remove",
          canonicalDirectory,
          name,
        ],
        { cwd: canonicalDirectory, env: {} },
        (error) => (error === null ? resolve() : reject(error)),
      );
    });
    return;
  }
  if (process.platform !== "linux") {
    throw new Error("this platform cannot prove where a removal lands");
  }
  const directory = await openConfinedPath(
    canonicalDirectory,
    constants.O_RDONLY | constants.O_DIRECTORY,
  );
  try {
    await unlink(`/proc/self/fd/${directory.fd}/${name}`);
  } finally {
    await directory.close().catch(() => undefined);
  }
}

/**
 * Renames one entry of a directory a confinement sequence canonicalized to
 * another name in that same directory, with the same proof as
 * `removeConfinedEntry`: a path `rename` resolves the ancestors afresh, so an
 * ancestor swapped for a link to a host folder moved the host file of that
 * name instead.
 *
 * - Linux renames both names under `/proc/self/fd/N` of the proved directory.
 * - macOS runs `mv` from a child whose working directory `/bin/pwd -P` proves
 *   is the canonical directory. `-h` keeps a link planted at the new name from
 *   being followed into the folder it points to. `mv` reads an existing
 *   directory at the new name as "move into it", which `rename(2)` never does,
 *   so that case refuses before `mv` runs (see `DARWIN_CONFINED_RENAME_SCRIPT`).
 * - Elsewhere the rename refuses.
 *
 * Neither name's final link is followed: the entry itself is renamed, and an
 * entry already at the new name is replaced. A refusal or failure is thrown.
 */
export async function renameConfinedEntry(
  canonicalDirectory: string,
  from: string,
  to: string,
): Promise<void> {
  if (!isEntryName(from) || !isEntryName(to)) {
    throw new Error("a confined rename names entries of its directory");
  }
  if (process.platform === "darwin") {
    await new Promise<void>((resolve, reject) => {
      execFile(
        "/bin/sh",
        [
          "-c",
          DARWIN_CONFINED_RENAME_SCRIPT,
          "octant-confined-rename",
          canonicalDirectory,
          from,
          to,
        ],
        { cwd: canonicalDirectory, env: {} },
        (error) => (error === null ? resolve() : reject(error)),
      );
    });
    return;
  }
  if (process.platform !== "linux") {
    throw new Error("this platform cannot prove where a rename lands");
  }
  const directory = await openConfinedPath(
    canonicalDirectory,
    constants.O_RDONLY | constants.O_DIRECTORY,
  );
  try {
    await rename(`/proc/self/fd/${directory.fd}/${from}`, `/proc/self/fd/${directory.fd}/${to}`);
  } finally {
    await directory.close().catch(() => undefined);
  }
}

/**
 * The macOS confined rename, run by `/bin/sh` with the canonical directory, the
 * old name and the new name as `$1`..`$3` and the working directory set to the
 * canonical directory.
 *
 * Without the directory check, renaming `report.md` to an existing sibling
 * folder `archive` moved the file to `archive/report.md` (overwriting a file of
 * that name, because of `-f`), and the caller's rollback then renamed the whole
 * folder. A directory created at the new name between the check and `mv` can
 * still be moved into, but only inside this proved directory, so the race
 * cannot reach outside the confinement.
 */
export const DARWIN_CONFINED_RENAME_SCRIPT =
  '[ "$(/bin/pwd -P)" = "$1" ] || exit 1; ' +
  'if [ -d "$3" ] && [ ! -L "$3" ]; then exit 21; fi; ' +
  'exec /bin/mv -f -h -- "$2" "$3"';

function isEntryName(name: string): boolean {
  return !(
    name === "" ||
    name === "." ||
    name === ".." ||
    name.includes("/") ||
    name.includes("\0")
  );
}

interface EntryIdentity {
  readonly device: string;
  readonly inode: string;
}

export interface ConfinedFileRevision extends EntryIdentity {
  readonly changedAt: bigint;
}

function matchesEntry(stat: BigIntStats, identity: EntryIdentity): boolean {
  return String(stat.dev) === identity.device && String(stat.ino) === identity.inode;
}

function matchesRevision(path: string, revision: ConfinedFileRevision, links = 1): boolean {
  const stat = lstatSync(path, { bigint: true });
  return (
    stat.isFile() &&
    stat.nlink === BigInt(links) &&
    matchesEntry(stat, revision) &&
    stat.ctimeNs === revision.changedAt
  );
}

function revisionSignature(file: ConfinedFileRevision, links = 1): string {
  const seconds = file.changedAt / 1_000_000_000n;
  const nanos = String(file.changedAt % 1_000_000_000n).padStart(9, "0");
  return `${file.device}:${file.inode}:${seconds}.${nanos}:${links}`;
}

/** Only remove the name while it still denotes the file we installed or linked. */
export async function removeConfinedFileRevision(input: {
  readonly directory: string;
  readonly root: EntryIdentity;
  readonly name: string;
  readonly expected: ConfinedFileRevision;
  readonly links: 1 | 2;
  readonly current: () => boolean;
}): Promise<void> {
  const { directory, root, name, expected, links, current } = input;
  if (!isEntryName(name)) throw new Error("Invalid confined entry.");
  if (process.platform === "darwin") {
    if (!current()) throw new Error("The confined directory is unavailable.");
    await new Promise<void>((resolve, reject) =>
      execFile(
        "/bin/sh",
        [
          "-c",
          '[ "$(/bin/pwd -P)" = "$1" ] && ' +
            '[ "$(/usr/bin/stat -f "%d:%i" .)" = "$2" ] && ' +
            '[ "$(/usr/bin/stat -f "%d:%i:%Fc:%l" -- "$3")" = "$4" ] || exit 1; ' +
            'exec /bin/rm -- "$3"',
          "octant-confined-remove-revision",
          directory,
          `${root.device}:${root.inode}`,
          name,
          revisionSignature(expected, links),
        ],
        { cwd: directory, env: {} },
        (error) => (error === null ? resolve() : reject(error)),
      ),
    );
    return;
  }
  const held = await openConfinedPath(directory, constants.O_RDONLY | constants.O_DIRECTORY);
  try {
    const path = `/proc/self/fd/${held.fd}/${name}`;
    if (
      !matchesEntry(await held.stat({ bigint: true }), root) ||
      !current() ||
      !matchesRevision(path, expected, links)
    )
      throw new Error("The file to remove changed.");
    unlinkSync(path);
  } finally {
    await held.close().catch(() => undefined);
  }
}

/**
 * Publish a staged file within a proved directory. The last check runs beside
 * the directory-relative operation. A create uses a hard link's exclusive
 * install, so an entry that appears during the check cannot be overwritten.
 * A replacement is atomic to readers; external writers can still race between
 * the final comparison and the kernel rename.
 */
export async function publishConfinedFile(input: {
  readonly directory: string;
  readonly root: EntryIdentity;
  readonly from: string;
  readonly to: string;
  readonly staged: ConfinedFileRevision;
  readonly expected?: ConfinedFileRevision;
  readonly current: () => boolean;
}): Promise<void> {
  const { directory, root, from, to, staged, expected, current } = input;
  if (!isEntryName(from) || !isEntryName(to)) throw new Error("Invalid confined entry.");
  if (process.platform === "darwin") {
    if (!current()) throw new Error("The confined directory is unavailable.");
    await new Promise<void>((resolve, reject) =>
      execFile(
        "/bin/sh",
        [
          "-c",
          '[ "$(/bin/pwd -P)" = "$1" ] && ' +
            '[ "$(/usr/bin/stat -f "%d:%i" .)" = "$2" ] && ' +
            '[ "$(/usr/bin/stat -f "%d:%i:%Fc:%l" -- "$3")" = "$4" ] || exit 1; ' +
            'if [ -z "$6" ]; then exec /bin/link "$3" "$5"; fi; ' +
            '[ "$(/usr/bin/stat -f "%d:%i:%Fc:%l" -- "$5")" = "$6" ] || exit 1; ' +
            'exec /bin/mv -f -h -- "$3" "$5"',
          "octant-confined-publish",
          directory,
          `${root.device}:${root.inode}`,
          from,
          revisionSignature(staged),
          to,
          expected === undefined ? "" : revisionSignature(expected),
        ],
        { cwd: directory, env: {} },
        (error) => (error === null ? resolve() : reject(error)),
      ),
    );
    return;
  }
  if (process.platform !== "linux") throw new Error("Cannot prove the confined directory.");
  const held = await openConfinedPath(directory, constants.O_RDONLY | constants.O_DIRECTORY);
  try {
    const source = `/proc/self/fd/${held.fd}/${from}`;
    const destination = `/proc/self/fd/${held.fd}/${to}`;
    if (
      !matchesEntry(await held.stat({ bigint: true }), root) ||
      !current() ||
      !matchesRevision(source, staged)
    )
      throw new Error("The staged file changed.");
    if (expected === undefined) await link(source, destination);
    else {
      if (!matchesRevision(destination, expected)) throw new Error("The reviewed file changed.");
      await rename(source, destination);
    }
  } finally {
    await held.close().catch(() => undefined);
  }
}
