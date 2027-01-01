import { createHash } from "node:crypto";
import { lstatSync, realpathSync, type BigIntStats } from "node:fs";
import { constants, lstat } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { storageCopyName } from "@octant/domain/storage";
import { openConfinedPath, statConfinedPath } from "../../confinedPathOpen";
import { liveWorkFilesystem } from "../../folder/workFilesystemPort";
import { isProtectedSecretPath, secretGuardConfiguration } from "../../process/secretGuard";
import { DATALESS_FLAG, readPlatformFileFlags } from "../../replica/syncedFolderReplicaStore";

export interface LocalRoot {
  readonly path: string;
  readonly identity: string;
}
export interface LocalRevision {
  readonly identity: string;
  readonly parent: string;
  readonly revision: string;
}
export interface LocalFile extends LocalRevision {
  readonly bytes: Uint8Array;
}
export type Allowed = () => boolean;
type Failure = "conflict" | "denied" | "unavailable" | "too-large" | "unconfirmed";
export class LocalStorageError extends Error {
  constructor(readonly code: Failure) {
    super(code);
  }
}

export async function guarded<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof LocalStorageError) throw error;
    // Native errors may include absolute paths.
    throw new LocalStorageError("unavailable");
  }
}

export function requireAccess(allowed: Allowed) {
  if (!allowed()) throw new LocalStorageError("denied");
}

export function check(matches: unknown): asserts matches {
  if (!matches) throw new LocalStorageError("conflict");
}

export function identity(info: BigIntStats) {
  return createHash("sha256").update(`${info.dev}:${info.ino}:${info.birthtimeNs}`).digest("hex");
}

export function usableName(name: string) {
  return storageCopyName(name) && name.isWellFormed() && Buffer.byteLength(name) <= 255;
}

export function segments(path: string) {
  const parts = path.split("/");
  if (parts.length > 64 || !parts.every(usableName)) throw new LocalStorageError("denied");
  return parts;
}

export async function localOnly(path: string) {
  if (((await readPlatformFileFlags(path)) & DATALESS_FLAG) !== 0)
    throw new LocalStorageError("unavailable");
}

export function current(root: LocalRoot) {
  try {
    const info = lstatSync(root.path, { bigint: true });
    return (
      info.isDirectory() &&
      identity(info) === root.identity &&
      realpathSync.native(root.path) === root.path
    );
  } catch {
    return false;
  }
}

export function visible(path: string) {
  const { dataDirectory, runtimeDirectory } = secretGuardConfiguration();
  return (
    ![dataDirectory, runtimeDirectory].some((base) => {
      if (!base) return false;
      const child = relative(base, path);
      return !isAbsolute(child) && child !== ".." && !child.startsWith(".." + sep);
    }) && !isProtectedSecretPath(path)
  );
}

export function requireVisible(path: string) {
  if (!visible(path)) throw new LocalStorageError("denied");
}

export function requireCurrent(root: LocalRoot, allowed: Allowed) {
  requireAccess(allowed);
  check(current(root));
}

export async function pin(path: string): Promise<LocalRoot> {
  if (!isAbsolute(path) || resolve(path) !== path) throw new LocalStorageError("denied");
  requireVisible(path);
  const info = await lstat(path, { bigint: true });
  check(info.isDirectory() && info.ino > 0n);
  const root = { path, identity: identity(info) };
  check(current(root));
  await localOnly(path);
  check(identity(await statConfinedPath(path)) === root.identity && current(root));
  requireVisible(path);
  return root;
}

/** A directory is pinned before entering it. Creation goes through the held parent. */
export async function descend(
  root: LocalRoot,
  parts: readonly string[],
  allowed: Allowed,
  create = false,
) {
  requireCurrent(root, allowed);
  await localOnly(root.path);
  requireVisible(root.path);
  const device = lstatSync(root.path, { bigint: true }).dev;
  let parent = root;
  for (const name of parts) {
    requireCurrent(root, allowed);
    requireCurrent(parent, allowed);
    const path = join(parent.path, name);
    requireVisible(path);
    if (create && !lstatSync(path, { throwIfNoEntry: false })) {
      check(!lstatSync(join(parent.path, `.${name}.icloud`), { throwIfNoEntry: false }));
      const held = await liveWorkFilesystem.openDirectory(parent.path);
      try {
        const info = await held.stat();
        const named = lstatSync(parent.path, { bigint: true });
        check(info.device === String(named.dev) && info.inode === String(named.ino));
        requireCurrent(root, allowed);
        requireCurrent(parent, allowed);
        requireVisible(path);
        // Another delivery can win creation of the same reviewed prefix.
        // Still pin the real child below before a single file is written.
        try {
          await held.mkdir(name);
        } catch (error) {
          if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
        }
      } finally {
        await held.close();
      }
    }
    requireCurrent(parent, allowed);
    const child = await pin(path);
    check(lstatSync(path, { bigint: true }).dev === device);
    requireCurrent(parent, allowed);
    parent = child;
  }
  requireCurrent(root, allowed);
  requireCurrent(parent, allowed);
  return parent;
}

export function sameFile(a: BigIntStats, b: BigIntStats, links = 1) {
  return (
    b.isFile() &&
    b.nlink === BigInt(links) &&
    b.dev === a.dev &&
    b.ino === a.ino &&
    b.ctimeNs === a.ctimeNs
  );
}

export async function inspect(
  parent: LocalRoot,
  name: string,
  allowed: Allowed,
  maxBytes: number,
  options: {
    readonly expected?: LocalRevision | undefined;
    readonly contents?: boolean;
    readonly links?: 1 | 2;
  } = {},
) {
  requireCurrent(parent, allowed);
  const path = join(parent.path, name);
  requireVisible(path);
  const before = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  check(
    before && before.isFile() && before.nlink === BigInt(options.links ?? 1) && before.ino > 0n,
  );
  check(before.dev === lstatSync(dirname(path), { bigint: true }).dev);
  if (before.size > BigInt(maxBytes)) throw new LocalStorageError("too-large");
  const item = identity(before);
  const expected = options.expected;
  if (expected) check(item === expected.identity && parent.identity === expected.parent);
  await localOnly(path);
  requireCurrent(parent, allowed);
  const handle = await openConfinedPath(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const unchanged = (info: BigIntStats) => sameFile(before, info, options.links);
    check(unchanged(await handle.stat({ bigint: true })));
    const size = Number(before.size);
    const bytes = Buffer.alloc(options.contents ? size : Math.min(size, 256 * 1024));
    const hash = createHash("sha256");
    for (let offset = 0; offset < size;) {
      requireAccess(allowed);
      const start = options.contents ? offset : 0;
      const length = Math.min(bytes.length, size - offset);
      const { bytesRead } = await handle.read(bytes, start, length, offset);
      check(bytesRead > 0);
      hash.update(bytes.subarray(start, start + bytesRead));
      offset += bytesRead;
    }
    check(unchanged(await handle.stat({ bigint: true })));
    check(unchanged(lstatSync(path, { bigint: true })));
    requireCurrent(parent, allowed);
    requireVisible(path);
    const digest = hash.digest("hex");
    const revision = createHash("sha256")
      .update(`${parent.identity}:${item}:${before.ctimeNs}:${digest}`)
      .digest("hex");
    if (expected) check(revision === expected.revision);
    return {
      revision: { identity: item, parent: parent.identity, revision },
      stat: before,
      digest,
      bytes,
    };
  } finally {
    await handle.close();
  }
}
