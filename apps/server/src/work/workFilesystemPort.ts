import {
  constants,
  realpath as nodeRealpath,
  lstat,
  open,
  opendir,
  readlink,
  readFile,
  writeFile,
  mkdir,
  type FileHandle,
} from "node:fs/promises";
import { lstatSync, realpathSync, type Dir } from "node:fs";
import { basename, dirname } from "node:path";
import {
  confinedEnumerationPath,
  openConfinedPath,
  removeConfinedEntry,
  publishConfinedFile,
  removeConfinedFileRevision,
  renameConfinedEntry,
  statConfinedPath,
} from "../confinedPathOpen";

/**
 * Filesystem metadata for a Work-confined path. The port exposes only the
 * fields the resolution and mutation services need; raw device/inode data
 * never reaches the renderer through this surface.
 *
 * Device and inode are the host identity of the object the confinement sequence
 * resolved. They exist so a later read can prove it is reading *that* object
 * rather than whatever now answers to the same name.
 */
export interface WorkFileStat {
  readonly isDirectory: boolean;
  readonly isFile: boolean;
  readonly isSymbolicLink: boolean;
  readonly size: number;
  readonly changedAt?: bigint;
  readonly links?: number;
  readonly mode?: number;
  readonly uid?: number;
  readonly gid?: number;
  readonly device: string;
  readonly inode: string;
}

/** The host identity of one filesystem object, as resolved confinement saw it. */
export interface WorkFileIdentity {
  readonly device: string;
  readonly inode: string;
}

/**
 * Facts an opened file reports about itself, read from the open handle rather
 * than from the name it was opened under.
 */
export interface WorkOpenFileStat {
  readonly isFile: boolean;
  readonly size: number;
  readonly changedAt?: bigint;
  readonly device: string;
  readonly inode: string;
}

/**
 * One open file, held so that every later fact and byte comes from this handle.
 *
 * A handle is bound to the object that was open at the moment it was created,
 * so replacing the name it was opened under cannot change what it reports or
 * what it reads. That is the whole point: the path is resolved once.
 */
export interface WorkOpenFile {
  stat(): Promise<WorkOpenFileStat>;
  /** At most `maximumBytes` bytes, so a file that grows cannot exceed a bound. */
  read(maximumBytes: number): Promise<Uint8Array>;
  close(): Promise<void>;
}

/**
 * One open file opened for a confined write, held so every later fact and
 * byte goes to this handle.
 *
 * A handle is bound to the object that was open at the moment it was created,
 * so replacing the name it was opened under cannot redirect the write.
 */
export interface WorkOpenWriteFile {
  stat(): Promise<WorkOpenFileStat>;
  write(bytes: Uint8Array): Promise<void>;
  sync?(): Promise<void>;
  close(): Promise<void>;
}

export interface WorkWriteOpenOptions {
  readonly exclusiveCreate: boolean;
  /** Permission bits for a created file, before the process umask; 0o600 when absent. */
  readonly createMode?: number;
}

/**
 * One open directory, held so child creates stay bound to this object.
 *
 * `O_NOFOLLOW` on a path-based create only refuses a symlinked final name. A
 * parent swapped for an escaping symlink after resolveForCreate would still be
 * followed. Child opens go through this handle so that swap cannot redirect
 * the write.
 */
export interface WorkOpenDirectory {
  stat(): Promise<{
    readonly isDirectory: boolean;
    readonly device: string;
    readonly inode: string;
  }>;
  /**
   * At most `maximumEntries` names, taken from where the last read stopped.
   *
   * Bounded because a directory has no size to check first: a host directory
   * raced in, or a folder holding a million files, must cost the caller its
   * budget rather than the whole listing. The enumeration is bound to the
   * object open when it started, so replacing the name it was opened under
   * cannot change which entries it yields.
   */
  read(maximumEntries: number): Promise<ReadonlyArray<{ readonly name: string }>>;
  openDirectory(name: string): Promise<WorkOpenDirectory>;
  mkdir(name: string): Promise<void>;
  openWriteFile(name: string, options: WorkWriteOpenOptions): Promise<WorkOpenWriteFile>;
  close(): Promise<void>;
}

/**
 * Testable filesystem port for Work resolution and mutation. The live
 * implementation delegates to `node:fs/promises`; tests supply an in-memory
 * implementation so confinement, symlink, moved-root, and cancellation paths
 * exercise the real resolution logic without touching the host filesystem.
 *
 * `openFile` is the only way a confined Work read may obtain bytes: it
 * refuses to follow a symlinked final component, and the handle it returns
 * answers every later question about the object, so a path swapped after
 * confinement resolved it is an error rather than an escape. `readFile` remains
 * for reads that are not confinement decisions and must not be used to fetch
 * bytes a containment check has already approved — see `readConfinedWorkFile`.
 *
 * `openWriteFile` is the only way a confined Work write may emit bytes. A
 * path-based `writeFile` follows a final symlink the way the host's does and
 * must not be used after a containment proof — see `writeConfinedWorkFile`.
 */
export interface WorkFilesystemPort {
  /** A port without guarded publication and removal cannot save Office files. */
  readonly publishFile?: typeof publishConfinedFile;
  readonly removeRevision?: typeof removeConfinedFileRevision;
  /** Native host facts for an already-resolved directory at a final synchronous admission fence. */
  currentDirectoryIdentity?(
    path: string,
  ): (WorkFileIdentity & { readonly canonicalPath: string }) | undefined;
  realpath(path: string): Promise<string>;
  lstat(path: string): Promise<WorkFileStat>;
  stat(path: string): Promise<WorkFileStat>;
  readlink(path: string): Promise<string>;
  openFile(path: string): Promise<WorkOpenFile>;
  openWriteFile(path: string, options: WorkWriteOpenOptions): Promise<WorkOpenWriteFile>;
  openDirectory(path: string): Promise<WorkOpenDirectory>;
  readFile(path: string): Promise<Uint8Array>;
  writeFile(path: string, bytes: Uint8Array): Promise<void>;
  mkdir(path: string, options: { readonly recursive: true }): Promise<void>;
  /** Removes the entry at a canonical path, relative to its proved directory. */
  unlink(path: string): Promise<void>;
  /** Renames an entry at a canonical path to another name in the same proved directory. */
  rename(from: string, to: string): Promise<void>;
}

type LiveStat = Awaited<ReturnType<typeof statConfinedPath>>;

// Identity is read as bigint so a large inode keeps every digit; the comparison
// that uses it is an equality check on the decimal text.
const toStat = (info: LiveStat): WorkFileStat => ({
  isDirectory: info.isDirectory(),
  isFile: info.isFile(),
  isSymbolicLink: info.isSymbolicLink(),
  size: Number(info.size),
  changedAt: info.ctimeNs,
  links: Number(info.nlink),
  mode: Number(info.mode & 0o7777n),
  uid: Number(info.uid),
  gid: Number(info.gid),
  device: String(info.dev),
  inode: String(info.ino),
});

export const liveWorkFilesystem: WorkFilesystemPort = {
  publishFile: publishConfinedFile,
  removeRevision: removeConfinedFileRevision,
  currentDirectoryIdentity: (path) => {
    const info = lstatSync(path, { bigint: true });
    if (info.isSymbolicLink() || !info.isDirectory()) return undefined;
    return {
      canonicalPath: realpathSync.native(path),
      device: info.dev.toString(10),
      inode: info.ino.toString(10),
    };
  },
  realpath: nodeRealpath,
  lstat: async (path) => toStat(await lstat(path, { bigint: true })),
  // Only ever called on a canonical path, and the identity it reports is what
  // every later open is compared against, so it comes from a proved open too.
  stat: async (path) => toStat(await statConfinedPath(path)),
  readlink,
  openFile: async (path) => {
    // The caller must still have run the containment sequence; the open then
    // proves it landed on the path that sequence resolved, so an ancestor
    // swapped for a link in between is refused. O_NONBLOCK keeps a FIFO swapped
    // in after that sequence from holding the open until a writer appears; the
    // caller's isFile check on the handle then refuses it.
    const handle = await openConfinedPath(path, constants.O_RDONLY | constants.O_NONBLOCK);
    return {
      stat: async () => {
        const info = await handle.stat({ bigint: true });
        return {
          isFile: info.isFile(),
          size: Number(info.size),
          changedAt: info.ctimeNs,
          device: String(info.dev),
          inode: String(info.ino),
        };
      },
      read: async (maximumBytes) => {
        const buffer = Buffer.alloc(Math.max(0, maximumBytes));
        let filled = 0;
        while (filled < buffer.byteLength) {
          const { bytesRead } = await handle.read(
            buffer,
            filled,
            buffer.byteLength - filled,
            filled,
          );
          if (bytesRead === 0) break;
          filled += bytesRead;
        }
        return new Uint8Array(buffer.subarray(0, filled));
      },
      close: () => handle.close(),
    };
  },
  // A write's parent directory and an overwritten file are reached by the same
  // repeated path resolution as a read, so they take the same proved open.
  openWriteFile: async (path, options) =>
    liveWriteFile(await openConfinedPath(path, writeFlags(options), createMode(options))),
  openDirectory: async (path) =>
    liveDirectory(await openConfinedPath(path, constants.O_RDONLY | constants.O_DIRECTORY), path),
  readFile: async (path) => await readFile(path),
  writeFile: async (path, bytes) => {
    await writeFile(path, bytes);
  },
  mkdir: async (path, options) => {
    await mkdir(path, options);
  },
  // A delete or rename runs on the canonical path a resolution returned, after
  // authority was decided. A path `unlink` or `rename` resolves the ancestors
  // again and followed an ancestor swapped for a link to a host folder in that
  // window, so both act through the proved directory instead.
  unlink: async (path) => {
    await removeConfinedEntry(dirname(path), basename(path));
  },
  rename: async (from, to) => {
    if (dirname(from) !== dirname(to)) {
      throw new Error("a confined rename keeps the entry in its directory");
    }
    await renameConfinedEntry(dirname(from), basename(from), basename(to));
  },
};

function confinedEntryName(name: string): string {
  if (
    name.length === 0 ||
    name === "." ||
    name === ".." ||
    name.includes("/") ||
    name.includes("\0")
  ) {
    throw new Error(`invalid directory entry ${name}`);
  }
  return name;
}

// macOS has no fd-relative path surface: /dev/fd/N names the duplicated
// descriptor itself, so appending a child (`/dev/fd/N/name`) fails ENOENT
// (observed on Darwin: openDirectory, mkdir, and exclusive create all refuse).
// Children are opened by the directory's tracked canonical path instead, with
// O_NOFOLLOW_ANY (fcntl.h, macOS 11+) refusing a symlink in any component
// atomically in-kernel. Resolution hands this port canonical paths, so the
// flag only fires on a component swapped in after the containment proof — the
// escape the Linux fd-relative walk refuses by construction. The two walks
// diverge only on a raced parent rename: the Linux write keeps landing on the
// held object, while macOS refuses and the caller reports the write as
// refused.
const darwinNoFollowAny = 0x20000000;

// O_NOFOLLOW_ANY subsumes O_NOFOLLOW, and macOS refuses the pair with EINVAL
// (observed), so the darwin child guard replaces the final-component flag
// rather than adding to it.
const childNoFollow = process.platform === "linux" ? constants.O_NOFOLLOW : darwinNoFollowAny;

function childOpenPath(handle: FileHandle, directoryPath: string, name: string): string {
  const entry = confinedEntryName(name);
  if (process.platform === "linux") return `/proc/self/fd/${handle.fd}/${entry}`;
  return `${directoryPath}/${entry}`;
}

function liveDirectory(handle: FileHandle, directoryPath: string): WorkOpenDirectory {
  // Opened on the first read rather than with the handle: most directory
  // handles are opened to prove identity or to reach a child and never
  // enumerate, and an unread stream still holds a descriptor.
  let stream: Dir | undefined;
  return {
    stat: async () => {
      const info = await handle.stat({ bigint: true });
      return {
        isDirectory: info.isDirectory(),
        device: String(info.dev),
        inode: String(info.ino),
      };
    },
    read: async (maximumEntries) => {
      // On Linux this enumerates the held directory itself. On macOS `opendir`
      // resolves the path again, a second resolution the held handle cannot
      // make atomic, so every name a caller acts on is re-resolved through
      // confinement.
      stream ??= await opendir(confinedEnumerationPath(handle, directoryPath));
      const names: { readonly name: string }[] = [];
      while (names.length < maximumEntries) {
        const entry = await stream.read();
        if (entry === null) break;
        names.push({ name: entry.name });
      }
      return names;
    },
    openDirectory: async (name) =>
      liveDirectory(
        await open(
          childOpenPath(handle, directoryPath, name),
          constants.O_RDONLY | constants.O_DIRECTORY | childNoFollow,
        ),
        `${directoryPath}/${confinedEntryName(name)}`,
      ),
    mkdir: async (name) => {
      const path = childOpenPath(handle, directoryPath, name);
      if (process.platform === "linux") {
        await mkdir(path);
        return;
      }
      // mkdir(2) accepts no O_NOFOLLOW_ANY and the runtime exposes no mkdirat,
      // so a symlink swapped over the tracked path could route this create
      // outside the proven parent — a mutation confinement must not emit even
      // when empty. Refuse while the path no longer names the held object.
      // There is deliberately no rmdir cleanup on failure: a path-based
      // deletion follows a swapped component the same way and would hand the
      // race an unconfined delete, which is strictly worse than the one empty
      // directory a lost check-to-mkdir race can leave. Nothing can ever be
      // written through that race, because every byte-carrying open stays
      // guarded.
      const named = await lstat(directoryPath, { bigint: true });
      const held = await handle.stat({ bigint: true });
      if (!named.isDirectory() || named.dev !== held.dev || named.ino !== held.ino) {
        throw new Error(`directory entry ${name} cannot be created under a moved parent`);
      }
      await mkdir(path);
      const created = await open(path, constants.O_RDONLY | constants.O_DIRECTORY | childNoFollow);
      await created.close();
    },
    openWriteFile: async (name, options) =>
      liveWriteFile(
        await open(
          childOpenPath(handle, directoryPath, name),
          writeFlags(options) | childNoFollow,
          createMode(options),
        ),
      ),
    close: async () => {
      await stream?.close().catch(() => undefined);
      await handle.close();
    },
  };
}

/** Work artifacts are created private to the person; a caller may ask for another mode. */
function createMode(options: WorkWriteOpenOptions): number {
  return options.createMode ?? 0o600;
}

/** Open flags for a confined write, without the link guard its opener adds. */
function writeFlags(options: WorkWriteOpenOptions): number {
  // An overwrite opens an existing name, so a FIFO swapped in after the
  // containment check would hold a blocking open until a reader appeared.
  // O_NONBLOCK refuses it with ENXIO instead; with a reader present the open
  // succeeds and the caller's isFile check on the handle refuses it.
  return options.exclusiveCreate
    ? constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL
    : constants.O_WRONLY | constants.O_NONBLOCK;
}

function liveWriteFile(handle: FileHandle): WorkOpenWriteFile {
  return {
    stat: async () => toStat(await handle.stat({ bigint: true })),
    sync: () => handle.sync(),
    write: async (bytes) => {
      await handle.truncate(0);
      const buffer = Buffer.from(bytes);
      let offset = 0;
      while (offset < buffer.byteLength) {
        const { bytesWritten } = await handle.write(
          buffer,
          offset,
          buffer.byteLength - offset,
          offset,
        );
        if (bytesWritten === 0) throw new Error("short write");
        offset += bytesWritten;
      }
    },
    close: () => handle.close(),
  };
}
