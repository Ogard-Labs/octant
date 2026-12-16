import { randomUUID } from "node:crypto";
import {
  chmod,
  constants,
  copyFile,
  lstat,
  mkdir,
  readdir,
  readFile,
  readlink,
  realpath,
  rm,
  rmdir,
  statfs,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type {
  DataFolderChoice,
  DataFolderMoveStart,
  DataFolderRefusal,
  DataFolderState,
} from "@octant/contracts/desktop-bridge";
import {
  readStoredDataLocation,
  writeStoredDataLocation,
  type StoredDataLocation,
} from "@octant/host-runtime/data-location";
import { desktopDataDirectoriesOverlap } from "@octant/host-runtime/desktop-identity";
import { decodeOwnerReceipt } from "@octant/host-runtime/owner-receipt";
import { platformDataDirectory } from "@octant/host-runtime/paths";

/**
 * Moving Octant's data folder to a folder the person picks in Settings
 * (docs/design/host-lifecycle.md#data-folder-location). Settings only records
 * the destination; the copy runs on the next launch, before the host or any
 * window opens the data, and the stored location changes only once every file
 * is copied and checked. The old folder stays until the person moves it to the
 * Trash.
 */

/** Written first into a destination; only a folder that carries it is ever emptied. */
export const DATA_FOLDER_MOVE_MARKER = ".octant-data-move.json";
/**
 * The folder made inside a picked folder that already holds files. Not
 * "Octant": `~/Octant` is the host's default folder for Work and Code without
 * a Project, so picking the home folder would put those inside the data.
 */
const DESTINATION_NAME = "Octant Data";
/** Room kept free beyond the copy: the host goes on writing once it opens there. */
const FREE_SPACE_MARGIN_BYTES = 1024 ** 3;
/** Finder's folder view file, which an empty folder picked in Finder may carry. */
const IGNORED_IN_EMPTY = new Set([".DS_Store"]);
/**
 * Chromium's process-singleton links for the window storage that shares the
 * data folder. They name the process that last held the folder and are remade
 * at the next start, so a move leaves them behind.
 */
const SKIPPED_AT_TOP = new Set([
  DATA_FOLDER_MOVE_MARKER,
  "SingletonLock",
  "SingletonSocket",
  "SingletonCookie",
]);
/**
 * The receipt of the host that last ran on the old folder. It names that
 * folder's host id and control socket, which derive from the folder's path, so
 * a host on the new folder cannot verify it and refuses every start: on
 * 2026-12-16 a move whose old host was ended mid-quit left Octant unable to
 * open on the new folder ("socket-less owner receipt without verifiable
 * identity"). The move has already checked that no host owns the old folder.
 */
const OWNER_RECEIPT = join("run", "owner.json");
const OWNER_EXIT_WAIT_MS = 15_000;
const OWNER_EXIT_POLL_MS = 250;
const PARALLEL_FILE_COPIES = 8;

type DestinationCheck =
  | { readonly kind: "ready"; readonly destination: string; readonly makesFolder: boolean }
  | {
      readonly kind: "refused";
      readonly reason: DataFolderRefusal;
      readonly destination?: string;
    };

function errorCode(error: unknown): unknown {
  return (error as { readonly code?: unknown }).code;
}

async function entriesOf(folder: string): Promise<ReadonlyArray<string>> {
  return (await readdir(folder)).filter((name) => !IGNORED_IN_EMPTY.has(name));
}

/**
 * Where data picked into `picked` would go: the folder itself when it is
 * empty, otherwise an `Octant Data` folder inside it. The top of a disk always
 * gets that folder: on Linux the empty folder a disk mounts on stays when the
 * disk is gone, and a start there would find it instead of a missing folder.
 * Refuses a picked folder that is not a real folder reached without links.
 */
export async function resolveDataFolderDestination(picked: string): Promise<DestinationCheck> {
  const folder = resolve(picked);
  try {
    const metadata = await lstat(folder);
    if (metadata.isSymbolicLink()) return { kind: "refused", reason: "symbolic-link" };
    if (!metadata.isDirectory()) return { kind: "refused", reason: "unavailable" };
    if ((await realpath(folder)) !== folder) return { kind: "refused", reason: "symbolic-link" };
    const parent = dirname(folder);
    const diskTop = parent === folder || (await lstat(parent)).dev !== metadata.dev;
    const empty = !diskTop && (await entriesOf(folder)).length === 0;
    const destination = empty ? folder : join(folder, DESTINATION_NAME);
    return { kind: "ready", destination, makesFolder: !empty };
  } catch {
    return { kind: "refused", reason: "unavailable" };
  }
}

/**
 * Whether `destination` can take the data now: it is outside the current
 * folder (and does not hold it), it is missing, empty or an earlier move's
 * leftover, its parent is a real folder the person owns, and its disk keeps a
 * folder private (owner-only permissions), which the host requires of every
 * data folder.
 */
export async function checkDataFolderDestination(input: {
  readonly destination: string;
  readonly current: string;
  readonly uid: number;
}): Promise<DestinationCheck> {
  const destination = resolve(input.destination);
  const refused = (reason: DataFolderRefusal): DestinationCheck => ({
    kind: "refused",
    reason,
    destination,
  });
  const current = await realpath(input.current).catch(() => resolve(input.current));
  if (desktopDataDirectoriesOverlap(destination, current)) return refused("inside-current");
  const parent = dirname(destination);
  let makesFolder = false;
  let probeIn = destination;
  try {
    const parentMetadata = await lstat(parent);
    if (parentMetadata.isSymbolicLink() || (await realpath(parent)) !== parent)
      return refused("symbolic-link");
    if (!parentMetadata.isDirectory()) return refused("unavailable");
  } catch {
    return refused("unavailable");
  }
  try {
    const metadata = await lstat(destination);
    if (metadata.isSymbolicLink()) return refused("symbolic-link");
    if (!metadata.isDirectory()) return refused("not-empty");
    if (metadata.uid !== input.uid) return refused("not-yours");
    const entries = await entriesOf(destination);
    if (entries.length > 0 && !entries.includes(DATA_FOLDER_MOVE_MARKER))
      return refused("not-empty");
  } catch (error) {
    if (errorCode(error) !== "ENOENT") return refused("unavailable");
    makesFolder = true;
    probeIn = parent;
  }
  const probe = await probePrivateFolder(probeIn, input.uid);
  return probe === undefined ? { kind: "ready", destination, makesFolder } : refused(probe);
}

/**
 * Makes a folder where the data would go and checks that its disk keeps the
 * permissions set on it. A disk without Unix permissions (exFAT, FAT, many
 * network shares) reports another owner or mode, or reports every folder as
 * owner-only whatever it is set to: a FAT32 disk on macOS 27 read a new folder
 * back as 0700 and ignored chmod, so a probe that set and read only 0700
 * accepted it. Setting a second mode and reading both back tells them apart.
 */
async function probePrivateFolder(
  folder: string,
  uid: number,
): Promise<DataFolderRefusal | undefined> {
  const probe = join(folder, `.octant-probe-${randomUUID()}`);
  try {
    await mkdir(probe, { mode: 0o700 });
  } catch {
    return "unavailable";
  }
  try {
    if ((await lstat(probe)).uid !== uid) return "not-yours";
    for (const mode of [0o750, 0o700]) {
      await chmod(probe, mode);
      if (((await lstat(probe)).mode & 0o777) !== mode) return "no-permissions";
    }
    return undefined;
  } catch {
    return "unavailable";
  } finally {
    await rmdir(probe).catch(() => undefined);
  }
}

/** The bytes the folder's regular files hold, not following links. */
export async function measureDataFolder(folder: string): Promise<number> {
  let total = 0;
  const visit = async (path: string): Promise<void> => {
    const metadata = await lstat(path);
    if (metadata.isFile()) total += metadata.size;
    if (!metadata.isDirectory()) return;
    for (const name of await readdir(path)) await visit(join(path, name));
  };
  await visit(folder);
  return total;
}

async function freeBytes(folder: string): Promise<number> {
  const facts = await statfs(folder);
  return Math.max(0, Math.floor(facts.bavail * facts.bsize));
}

class MoveCancelled extends Error {}

class CopyMismatch extends Error {
  constructor(readonly path: string) {
    super("A copied file differs in size from its original.");
  }
}

function limitConcurrency(limit: number) {
  let active = 0;
  const waiting: Array<() => void> = [];
  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (active >= limit) await new Promise<void>((resume) => waiting.push(resume));
    active += 1;
    try {
      return await task();
    } finally {
      active -= 1;
      waiting.shift()?.();
    }
  };
}

/** A folder, or a file or link, the copy made in the destination. */
export interface MadeEntry {
  readonly path: string;
  readonly kind: "folder" | "entry";
}

/**
 * Removes what a move made, and nothing else: its files and links, then its
 * folders deepest first. A folder that still holds something the person put
 * there stays. A folder kept read-only like its original (installed extension
 * packages are 0500) is made writable before its entries go.
 */
async function removeMade(made: ReadonlyArray<MadeEntry>): Promise<void> {
  const folders = made.filter((entry) => entry.kind === "folder").map((entry) => entry.path);
  for (const folder of folders) {
    const metadata = await lstat(folder).catch(() => undefined);
    if (metadata?.isDirectory() === true && (metadata.mode & 0o700) !== 0o700)
      await chmod(folder, (metadata.mode & 0o7777) | 0o700);
  }
  for (const entry of made) if (entry.kind === "entry") await rm(entry.path, { force: true });
  // A folder's path is longer than its parent's, so longest goes first.
  for (const folder of [...folders].sort((left, right) => right.length - left.length)) {
    try {
      await rmdir(folder);
    } catch (error) {
      const code = errorCode(error);
      if (code !== "ENOENT" && code !== "ENOTEMPTY" && code !== "EEXIST") throw error;
    }
  }
}

/**
 * Copies the folder's contents into `to`, keeping each entry's permissions
 * and each file's times, recreating links as links and leaving out sockets,
 * other special files and the owner receipt a stopped host does not need.
 * Every copied file is read back for its size. A cancel stops before the next
 * file starts.
 */
export async function copyDataFolderContents(input: {
  readonly from: string;
  readonly to: string;
  /** The entries of `from` to copy, read before the copy starts. */
  readonly names: ReadonlyArray<string>;
  readonly cancelled: () => boolean;
  readonly onCopied: (bytes: number) => void;
  /** Each folder, file or link the copy makes, as soon as it exists. */
  readonly onMade: (made: MadeEntry) => void;
}): Promise<void> {
  const limit = limitConcurrency(PARALLEL_FILE_COPIES);
  // Every create is exclusive. One that finds its name taken made nothing and
  // is not reported, so cleanup leaves what someone else put there; any other
  // failure may have left part of a file, which is reported.
  const make = async (
    target: string,
    kind: MadeEntry["kind"],
    create: () => Promise<void>,
  ): Promise<void> => {
    try {
      await create();
    } catch (error) {
      if (errorCode(error) !== "EEXIST") input.onMade({ path: target, kind });
      throw error;
    }
    input.onMade({ path: target, kind });
  };
  const copyEntry = async (source: string, target: string): Promise<void> => {
    if (input.cancelled()) throw new MoveCancelled();
    if (source === join(input.from, OWNER_RECEIPT)) return;
    const metadata = await lstat(source);
    if (metadata.isDirectory()) {
      // Owner-writable while its contents arrive; its own mode comes after.
      await make(target, "folder", () => mkdir(target, { mode: 0o700 }).then(() => undefined));
      await copyChildren(source, target);
      await chmod(target, metadata.mode & 0o7777);
      return;
    }
    if (metadata.isSymbolicLink()) {
      const link = await readlink(source);
      await make(target, "entry", () => symlink(link, target));
      return;
    }
    if (!metadata.isFile()) return;
    await limit(async () => {
      if (input.cancelled()) throw new MoveCancelled();
      // A clone where the disk can make one; otherwise a full copy.
      await make(target, "entry", () =>
        copyFile(source, target, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE),
      );
      await chmod(target, metadata.mode & 0o7777);
      await utimes(target, metadata.atime, metadata.mtime);
      if ((await lstat(target)).size !== metadata.size) throw new CopyMismatch(source);
      input.onCopied(metadata.size);
    });
  };
  const copyNamed = async (
    source: string,
    target: string,
    names: ReadonlyArray<string>,
  ): Promise<void> => {
    const results = await Promise.allSettled(
      names.map((name) => copyEntry(join(source, name), join(target, name))),
    );
    const failure = results.find((result) => result.status === "rejected");
    if (failure !== undefined) throw (failure as PromiseRejectedResult).reason;
  };
  const copyChildren = async (source: string, target: string): Promise<void> =>
    copyNamed(source, target, await readdir(source));
  await copyNamed(input.from, input.to, input.names);
}

/** Whether a host still owns `folder`, from the receipt it keeps while it runs. */
export async function dataFolderOwnerAlive(folder: string): Promise<boolean> {
  let pid: number;
  try {
    pid = decodeOwnerReceipt(await readFile(join(folder, OWNER_RECEIPT), "utf8")).pid;
  } catch {
    return false;
  }
  return processAlive(pid);
}

function processAlive(pid: number): boolean {
  // Zero and negative ids name process groups, which always "exist".
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return errorCode(error) === "EPERM";
  }
}

/**
 * Takes the destination for this move by writing the marker into it before
 * anything else, and says whether it did. A folder this move makes is new; a
 * folder that already exists must still hold nothing, or only an earlier
 * move's marker and partial copy, which is emptied here. The launch holds
 * Octant's single-instance lock, so no other move runs beside it.
 */
async function claimDestination(to: string, makesFolder: boolean): Promise<boolean> {
  const marker = join(to, DATA_FOLDER_MOVE_MARKER);
  if (makesFolder) {
    try {
      await mkdir(to, { mode: 0o700 });
    } catch (error) {
      if (errorCode(error) === "EEXIST") return false;
      throw error;
    }
    try {
      await writeFile(marker, "{}\n", { mode: 0o600, flag: "wx" });
    } catch (error) {
      await rmdir(to).catch(() => undefined);
      throw error;
    }
    return true;
  }
  try {
    await writeFile(marker, "{}\n", { mode: 0o600, flag: "wx" });
  } catch (error) {
    // An earlier move's leftover: it carries the marker, so the caller empties it.
    if (errorCode(error) !== "EEXIST") throw error;
    return true;
  }
  if ((await entriesOf(to)).some((name) => name !== DATA_FOLDER_MOVE_MARKER)) {
    await rm(marker, { force: true });
    return false;
  }
  return true;
}

/**
 * Removes everything in a claimed destination but its marker: an earlier
 * move's leftover, or the Finder file an empty folder may hold.
 */
async function emptyCopy(to: string): Promise<void> {
  for (const name of await readdir(to))
    if (name !== DATA_FOLDER_MOVE_MARKER) await removeCopied(join(to, name));
}

/**
 * Removes a copied entry. The copy keeps each folder's permissions, and a
 * folder without owner write permission (installed extension packages are
 * 0500) refuses to let its entries go, so each folder is made writable first.
 */
async function removeCopied(path: string): Promise<void> {
  const unlock = async (entry: string): Promise<void> => {
    const metadata = await lstat(entry);
    if (!metadata.isDirectory()) return;
    if ((metadata.mode & 0o700) !== 0o700) await chmod(entry, (metadata.mode & 0o7777) | 0o700);
    for (const name of await readdir(entry)) await unlock(join(entry, name));
  };
  try {
    await unlock(path);
  } catch (error) {
    if (errorCode(error) !== "ENOENT") throw error;
  }
  await rm(path, { recursive: true, force: true });
}

/** The move chosen in Settings and not yet made, if any. */
export function pendingDataFolderMove(
  home: string,
  env: Readonly<Record<string, string | undefined>>,
): string | undefined {
  // A folder named for this process is a developer's own; Settings moves none.
  if (env.OCTANT_DATA_DIR !== undefined) return undefined;
  const stored = readStoredDataLocation(home);
  return stored.status === "stored" ? stored.location.moveTo : undefined;
}

/** `keptCopy` names a partial copy Octant could not remove. */
export type DataFolderMoveOutcome =
  | { readonly kind: "moved"; readonly from: string; readonly to: string }
  | { readonly kind: "cancelled"; readonly from: string; readonly keptCopy?: string }
  | {
      readonly kind: "refused";
      readonly from: string;
      readonly to: string;
      readonly reason: DataFolderRefusal | "host-running";
      readonly keptCopy?: string;
    }
  | {
      readonly kind: "failed";
      readonly from: string;
      readonly to: string;
      readonly path?: string;
      readonly keptCopy?: string;
    };

/**
 * Makes the move chosen in Settings. Runs before the host starts; nothing in
 * the old folder changes. On anything but success the partial copy is removed
 * and the pending move is forgotten, so the next launch opens the old folder
 * as before.
 */
export async function runDataFolderMove(input: {
  readonly home: string;
  readonly platform: "darwin" | "linux";
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly uid: number;
  readonly cancelled: () => boolean;
  readonly onProgress: (progress: {
    readonly copiedBytes: number;
    readonly totalBytes: number;
  }) => void;
  readonly ownerAlive?: (folder: string) => Promise<boolean>;
  readonly wait?: (ms: number) => Promise<void>;
}): Promise<DataFolderMoveOutcome> {
  const stored = readStoredDataLocation(input.home);
  const location: StoredDataLocation = stored.status === "stored" ? stored.location : {};
  const to = location.moveTo;
  const from =
    location.dataDirectory ?? platformDataDirectory(input.home, input.platform, input.env);
  const forget = () => writeStoredDataLocation(input.home, { ...location, moveTo: undefined });
  if (to === undefined) return { kind: "cancelled", from };
  const refuse = async (
    reason: DataFolderRefusal | "host-running",
  ): Promise<DataFolderMoveOutcome> => {
    await forget();
    return { kind: "refused", from, to, reason };
  };

  const check = await checkDataFolderDestination({
    destination: to,
    current: from,
    uid: input.uid,
  });
  if (check.kind === "refused") return refuse(check.reason);
  const ownerAlive = input.ownerAlive ?? dataFolderOwnerAlive;
  const wait = input.wait ?? ((ms) => new Promise<void>((done) => setTimeout(done, ms)));
  // The Octant that asked for the move has quit; its host may still be on its way out.
  for (let waited = 0; await ownerAlive(from); waited += OWNER_EXIT_POLL_MS) {
    if (waited >= OWNER_EXIT_WAIT_MS) return refuse("host-running");
    await wait(OWNER_EXIT_POLL_MS);
  }
  let totalBytes: number;
  try {
    totalBytes = await measureDataFolder(from);
    const available = await freeBytes(check.makesFolder ? dirname(to) : to);
    if (available < totalBytes + FREE_SPACE_MARGIN_BYTES) return refuse("no-space");
  } catch {
    return refuse("unavailable");
  }

  let claimed = false;
  // Whether an earlier move's leftover in the claimed destination is gone.
  let cleared = false;
  const made: MadeEntry[] = [];
  let outcome: Exclude<DataFolderMoveOutcome, { readonly kind: "moved" }>;
  try {
    claimed = await claimDestination(to, check.makesFolder);
    if (!claimed) return refuse("not-empty");
    await emptyCopy(to);
    cleared = true;
    let copiedBytes = 0;
    input.onProgress({ copiedBytes, totalBytes });
    await copyDataFolderContents({
      from,
      to,
      names: (await readdir(from)).filter((name) => !SKIPPED_AT_TOP.has(name)),
      cancelled: input.cancelled,
      onCopied: (bytes) => {
        copiedBytes += bytes;
        input.onProgress({ copiedBytes, totalBytes });
      },
      onMade: (entry) => made.push(entry),
    });
    // Cancel holds until the switch: copies already running finish first.
    if (input.cancelled()) throw new MoveCancelled();
    // A host that started on the old folder during the copy wrote what the
    // copy may not hold.
    if (await ownerAlive(from)) {
      outcome = { kind: "refused", from, to, reason: "host-running" };
    } else {
      await chmod(to, 0o700);
      await rm(join(to, DATA_FOLDER_MOVE_MARKER));
      await writeStoredDataLocation(input.home, {
        dataDirectory: to,
        previousDataDirectory: from,
      });
      return { kind: "moved", from, to };
    }
  } catch (error) {
    outcome =
      error instanceof MoveCancelled
        ? { kind: "cancelled", from }
        : {
            kind: "failed",
            from,
            to,
            ...(error instanceof CopyMismatch ? { path: error.path } : {}),
          };
  }
  // Only a claimed destination is cleaned, and only of what this move made
  // there: a file the person saved into it meanwhile stays, even under a name
  // the copy also wanted. A folder this move made goes once it is empty.
  let removed = true;
  if (claimed) {
    try {
      if (!cleared) await emptyCopy(to);
      await removeMade(made);
      await rm(join(to, DATA_FOLDER_MOVE_MARKER), { force: true });
      if (check.makesFolder) await rmdir(to).catch(() => undefined);
    } catch {
      removed = false;
    }
  }
  await forget().catch(() => undefined);
  return removed ? outcome : { ...outcome, keptCopy: to };
}

/**
 * Settings › Data & storage › Data folder, owned by the main process. The
 * window asks for a folder picker, a move and a removal; it never names a
 * folder. The folder a move goes to is the last one the picker accepted.
 */
export function createDataFolderControl(options: {
  readonly home: string;
  readonly platform: "darwin" | "linux";
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly uid: number;
  /** The data folder this launch's host opened. */
  readonly current: string;
  readonly trashItem: (path: string) => Promise<void>;
  /** The folder a service set up with `octant server install` names, if any. */
  readonly serviceDataFolder: () => Promise<string | undefined>;
  /** Starts a quit that relaunches once it is certain. */
  readonly requestRelaunch: () => void;
}) {
  let chosen: string | undefined;
  // Such a service would go on starting on the old folder after the move.
  const namedByService = async (): Promise<boolean> => {
    const named = await options.serviceDataFolder().catch(() => undefined);
    return named !== undefined && desktopDataDirectoriesOverlap(named, options.current);
  };
  const location = (): StoredDataLocation => {
    const stored = readStoredDataLocation(options.home);
    return stored.status === "stored" ? stored.location : {};
  };
  const presentFolder = async (path: string | undefined): Promise<string | undefined> => {
    if (path === undefined || desktopDataDirectoriesOverlap(path, options.current))
      return undefined;
    try {
      return (await lstat(path)).isDirectory() ? path : undefined;
    } catch {
      return undefined;
    }
  };
  const state = async (removal?: "trashed" | "failed" | "in-use"): Promise<DataFolderState> => {
    if (options.env.OCTANT_DATA_DIR !== undefined)
      return { status: "named-by-environment", current: options.current };
    const stored = location();
    const usual = platformDataDirectory(options.home, options.platform, options.env);
    const previous = await presentFolder(stored.previousDataDirectory);
    return {
      status: "available",
      current: options.current,
      usual:
        resolve(usual) === resolve(options.current) ||
        (await realpath(usual).catch(() => usual)) === options.current,
      ...(stored.moveTo === undefined ? {} : { moveTo: stored.moveTo }),
      ...(previous === undefined ? {} : { previous }),
      ...(removal === undefined ? {} : { removal }),
    };
  };
  return {
    state: () => state(),
    /** Checks a folder the person picked; `undefined` is a dismissed picker. */
    choose: async (picked: string | undefined): Promise<DataFolderChoice> => {
      chosen = undefined;
      if (picked === undefined) return { kind: "cancelled" };
      if (options.env.OCTANT_DATA_DIR !== undefined)
        return { kind: "refused", reason: "unavailable" };
      if (await namedByService()) return { kind: "refused", reason: "named-by-service" };
      const resolved = await resolveDataFolderDestination(picked);
      if (resolved.kind === "refused") return resolved;
      const check = await checkDataFolderDestination({
        destination: resolved.destination,
        current: options.current,
        uid: options.uid,
      });
      if (check.kind === "refused") return check;
      let bytes: number;
      let available: number;
      try {
        bytes = await measureDataFolder(options.current);
        available = await freeBytes(
          check.makesFolder ? dirname(check.destination) : check.destination,
        );
      } catch {
        return { kind: "refused", reason: "unavailable", destination: check.destination };
      }
      if (available < bytes + FREE_SPACE_MARGIN_BYTES)
        return { kind: "refused", reason: "no-space", destination: check.destination };
      chosen = check.destination;
      return { kind: "ready", destination: check.destination, bytes, freeBytes: available };
    },
    /** Records the move (the last accepted folder, or the one already pending) and relaunches. */
    move: async (): Promise<DataFolderMoveStart> => {
      if (options.env.OCTANT_DATA_DIR !== undefined)
        return { kind: "refused", reason: "unavailable" };
      const stored = location();
      const destination = chosen ?? stored.moveTo;
      if (destination === undefined) return { kind: "refused", reason: "unavailable" };
      if (await namedByService()) return { kind: "refused", reason: "named-by-service" };
      const check = await checkDataFolderDestination({
        destination,
        current: options.current,
        uid: options.uid,
      });
      if (check.kind === "refused") return { kind: "refused", reason: check.reason };
      await writeStoredDataLocation(options.home, { ...stored, moveTo: destination });
      chosen = undefined;
      options.requestRelaunch();
      return { kind: "relaunching" };
    },
    /** Forgets a move that has not been made yet. */
    cancelMove: async (): Promise<DataFolderState> => {
      chosen = undefined;
      const stored = location();
      if (stored.moveTo !== undefined)
        await writeStoredDataLocation(options.home, { ...stored, moveTo: undefined });
      return state();
    },
    /**
     * Moves the folder the last move copied from to the Trash: only that
     * recorded folder, never the one in use or one a host still owns.
     */
    trashPrevious: async (): Promise<DataFolderState> => {
      const stored = location();
      const previous = stored.previousDataDirectory;
      if (previous === undefined) return state();
      if (desktopDataDirectoriesOverlap(previous, options.current)) return state("in-use");
      let metadata;
      try {
        metadata = await lstat(previous);
      } catch {
        await writeStoredDataLocation(options.home, {
          ...stored,
          previousDataDirectory: undefined,
        });
        return state();
      }
      if (!metadata.isDirectory() || (await realpath(previous).catch(() => "")) !== previous)
        return state("failed");
      if (await dataFolderOwnerAlive(previous)) return state("in-use");
      try {
        await options.trashItem(previous);
      } catch {
        return state("failed");
      }
      await writeStoredDataLocation(options.home, { ...stored, previousDataDirectory: undefined });
      return state("trashed");
    },
  };
}
