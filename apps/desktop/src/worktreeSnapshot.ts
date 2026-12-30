import { createHash } from "node:crypto";
import { constants, watch, type BigIntStats, type FSWatcher } from "node:fs";
import { open, readlink, realpath, type FileHandle } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import {
  MAX_MANIFEST_BYTES,
  readWorktreeManifest,
  WORKTREE_MANIFEST,
} from "./worktreeSnapshotManifest";

interface WorktreeAsset {
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly contentType: string;
}

export interface WorktreeSnapshot {
  readonly generation: string;
  readonly asset: (relativePath: string) => WorktreeAsset | undefined;
}

export interface WorktreeBuild {
  readonly directory: string;
  readonly name: string;
  readonly isCurrent: () => Promise<boolean>;
  readonly load: () => Promise<WorktreeSnapshot>;
  readonly watch: (onBuild: (next: WorktreeSnapshot) => void, onLost: () => void) => () => void;
  readonly close: () => Promise<void>;
}

interface PinnedPath {
  readonly path: string;
  readonly handle: FileHandle;
  readonly stat: BigIntStats;
}

function refused(): Error {
  return new Error("Nightly could not verify the worktree build. Check the folder and rebuild it.");
}

// macOS refuses the combination with O_NOFOLLOW. O_NOFOLLOW_ANY alone
// guards all components (sys/fcntl.h) and Node does not expose openat.
// Linux can instead anchor each component in a held directory descriptor.
const DARWIN_NOFOLLOW_ANY = 0x20000000;

async function openEntry(
  parent: PinnedPath | undefined,
  name: string,
  directory: boolean,
): Promise<PinnedPath> {
  const path = parent ? join(parent.path, name) : name;
  const linux = process.platform === "linux";
  const source = linux && parent ? `/proc/self/fd/${parent.handle.fd}/${name}` : path;
  const flags =
    constants.O_RDONLY |
    constants.O_NONBLOCK |
    (directory ? constants.O_DIRECTORY : 0) |
    (linux ? constants.O_NOFOLLOW : DARWIN_NOFOLLOW_ANY);
  const handle = await open(source, flags);
  try {
    const stat = await handle.stat({ bigint: true });
    if (
      Number(stat.uid) !== process.getuid?.() ||
      (stat.mode & 0o002n) !== 0n ||
      (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1n) ||
      (linux && !parent && (await readlink(`/proc/self/fd/${handle.fd}`)) !== path)
    )
      throw refused();
    return { path, handle, stat };
  } catch (error) {
    await handle.close();
    throw error;
  }
}

function sameFile(left: BigIntStats, right: BigIntStats): boolean {
  return left.dev === right.dev && left.ino === right.ino;
}

function unchanged(left: BigIntStats, right: BigIntStats): boolean {
  return (
    sameFile(left, right) &&
    left.ctimeNs === right.ctimeNs &&
    left.mtimeNs === right.mtimeNs &&
    left.size === right.size
  );
}

async function pinDirectories(parentPath: string) {
  const parent = await openEntry(undefined, parentPath, true);
  try {
    const dist = await openEntry(parent, "dist", true);
    return {
      parent,
      dist,
      async close() {
        await Promise.all([dist.handle.close(), parent.handle.close()]);
      },
    };
  } catch (error) {
    await parent.handle.close();
    throw error;
  }
}

async function readBytes(file: PinnedPath, limit: number): Promise<Uint8Array<ArrayBuffer>> {
  const size = Number(file.stat.size);
  if (size === 0 || size > limit) throw refused();
  const bytes = new Uint8Array(size);
  for (let offset = 0; offset < size;) {
    const { bytesRead } = await file.handle.read(bytes, offset, size - offset, offset);
    if (bytesRead === 0) throw refused();
    offset += bytesRead;
  }
  if (!unchanged(file.stat, await file.handle.stat({ bigint: true }))) throw refused();
  return bytes;
}

// Every component came from the validated manifest. Keep its parent open for
// the next hop. Read a bounded length even if the file grows after fstat.
async function readEntry(
  parent: PinnedPath,
  parts: readonly string[],
  limit: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const [name, ...rest] = parts;
  if (!name) throw refused();
  const file = await openEntry(parent, name, rest.length !== 0);
  try {
    if (rest.length > 0) return await readEntry(file, rest, limit);
    return await readBytes(file, limit);
  } finally {
    await file.handle.close();
  }
}

function digest(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

type PinnedDirectories = Awaited<ReturnType<typeof pinDirectories>>;
interface VerifiedBuild {
  readonly stamp: BigIntStats;
  readonly snapshot: WorktreeSnapshot;
}

class PinnedBuild implements WorktreeBuild {
  readonly #pins: PinnedDirectories;
  readonly directory: string;
  readonly name: string;
  #closed = false;
  #lost = false;
  #stop: (() => void) | undefined;
  #pending = Promise.resolve();
  #verified: BigIntStats | undefined;

  constructor(pins: PinnedDirectories) {
    this.#pins = pins;
    this.directory = pins.dist.path;
    this.name = basename(
      pins.parent.path.endsWith("/apps/web")
        ? resolve(pins.parent.path, "../..")
        : pins.parent.path,
    );
  }

  // Never reuse a directory fd after close, including during a watcher check.
  #run<T>(check: () => Promise<T>): Promise<T> {
    const result = this.#pending.then(check);
    this.#pending = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  async isCurrent(): Promise<boolean> {
    if (this.#closed || this.#lost) return false;
    const { parent, dist } = this.#pins;
    try {
      const current = await pinDirectories(parent.path);
      try {
        this.#lost ||=
          !sameFile(parent.stat, current.parent.stat) || !sameFile(dist.stat, current.dist.stat);
      } finally {
        await current.close();
      }
    } catch {
      this.#lost = true;
    }
    return !this.#closed && !this.#lost;
  }

  async #readSnapshot(onlyNew: boolean): Promise<VerifiedBuild | undefined> {
    if (!(await this.isCurrent())) throw refused();
    const { parent, dist } = this.#pins;
    const before = await parent.handle.stat({ bigint: true });
    const output = await dist.handle.stat({ bigint: true });
    const manifest = await openEntry(dist, WORKTREE_MANIFEST, false);
    let bytes: Uint8Array<ArrayBuffer>;
    try {
      // Idle windows check just the pinned directories and manifest metadata.
      // An explicit load always verifies the full build again.
      if (onlyNew && this.#verified && unchanged(this.#verified, manifest.stat)) return undefined;
      bytes = await readBytes(manifest, MAX_MANIFEST_BYTES);
    } finally {
      await manifest.handle.close();
    }
    const generation = digest(bytes);
    const { assets } = readWorktreeManifest(bytes);
    const map = new Map<string, WorktreeAsset>();
    for (const { relativePath, byteLength, sha256, contentType } of assets) {
      if (this.#closed) throw refused();
      const data = await readEntry(dist, relativePath.split("/"), byteLength);
      if (data.length !== byteLength || digest(data) !== sha256) throw refused();
      map.set(relativePath, { bytes: data, contentType });
    }
    // A rebuild or directory swap during ingestion invalidates the whole
    // candidate, even if some files happened to have the same names.
    if (
      digest(await readEntry(dist, [WORKTREE_MANIFEST], MAX_MANIFEST_BYTES)) !== generation ||
      !unchanged(before, await parent.handle.stat({ bigint: true })) ||
      !unchanged(output, await dist.handle.stat({ bigint: true })) ||
      !(await this.isCurrent())
    )
      throw refused();
    return {
      stamp: manifest.stat,
      snapshot: {
        generation,
        asset(path) {
          const asset = map.get(path);
          return asset && { contentType: asset.contentType, bytes: asset.bytes.slice() };
        },
      },
    };
  }

  load(): Promise<WorktreeSnapshot> {
    return this.#run(async () => {
      const result = await this.#readSnapshot(false);
      if (!result) throw refused();
      this.#verified = result.stamp;
      return result.snapshot;
    });
  }

  watch(onBuild: (next: WorktreeSnapshot) => void, onLost: () => void): () => void {
    if (this.#closed) throw refused();
    this.#stop?.();
    let stopped = false;
    let checking = false;
    let watcher: FSWatcher | undefined;
    const stop = () => {
      stopped = true;
      watcher?.close();
      clearInterval(timer);
      if (this.#stop === stop) this.#stop = undefined;
    };
    const check = () => {
      if (checking || stopped) return;
      checking = true;
      void this.#run(async () => {
        if (stopped) return;
        try {
          const next = await this.#readSnapshot(true);
          if (!stopped && next) {
            this.#verified = next.stamp;
            onBuild(next.snapshot);
          }
        } catch {
          // An incomplete rebuild must not disrupt the active snapshot.
          const current = await this.isCurrent();
          if (!stopped && !current) {
            stop();
            onLost();
          }
        } finally {
          checking = false;
        }
      });
    };
    // The OS may keep a watch attached to a deleted directory. Recheck both
    // identities periodically, and catch changes made during confirmation.
    const timer = setInterval(check, 1500);
    timer.unref();
    try {
      watcher = watch(this.directory, { persistent: false }, (_event, name) => {
        if (!name || name === WORKTREE_MANIFEST) check();
      });
      watcher.on("error", () => watcher?.close());
    } catch {
      // The periodic check also covers missing fs.watch support.
    }
    this.#stop = stop;
    check();
    return stop;
  }

  async close(): Promise<void> {
    this.#closed = true;
    this.#stop?.();
    await this.#pending;
    await this.#pins.close();
  }
}

export async function openWorktreeBuild(directory: string): Promise<WorktreeBuild> {
  // The path appears verbatim in the native confirmation. Electron also
  // treats paths within .asar files as virtual rather than ordinary files.
  const unsafe = /[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]|\.asar(?:\/|$)/iu;
  if (
    (process.platform !== "darwin" && process.platform !== "linux") ||
    !isAbsolute(directory) ||
    unsafe.test(directory)
  )
    throw refused();
  const selected = resolve(directory);
  // Resolve system aliases above the selected source (e.g. /tmp on macOS),
  // never a link within the selected tree, its output, or the output's parent.
  const parentPath =
    basename(selected) === "dist"
      ? join(await realpath(dirname(dirname(selected))), basename(dirname(selected)))
      : join(await realpath(dirname(selected)), basename(selected), "apps/web");
  if (unsafe.test(parentPath)) throw refused();
  const pins = await pinDirectories(parentPath);
  try {
    const build = new PinnedBuild(pins);
    readWorktreeManifest(await readEntry(pins.dist, [WORKTREE_MANIFEST], MAX_MANIFEST_BYTES));
    if (!(await build.isCurrent())) throw refused();
    return build;
  } catch (error) {
    await pins.close();
    throw error;
  }
}
