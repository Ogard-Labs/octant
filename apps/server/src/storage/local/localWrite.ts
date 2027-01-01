import { createHash, randomUUID } from "node:crypto";
import { lstatSync, type BigIntStats } from "node:fs";
import { constants, type FileHandle } from "node:fs/promises";
import { join } from "node:path";
import { MAX_GENERATED_IMAGE_BYTES } from "@octant/contracts";
import { MAX_VIDEO_CLIP_BYTES } from "@octant/contracts/video-generation";
import {
  openConfinedPath,
  publishConfinedFile,
  removeConfinedFileRevision,
} from "../../confinedPathOpen";
import { liveWorkFilesystem } from "../../folder/workFilesystemPort";
import {
  check,
  current,
  descend,
  guarded,
  inspect,
  LocalStorageError,
  requireAccess,
  requireCurrent,
  sameFile,
  segments,
  requireVisible,
  visible,
  type Allowed,
  type LocalRoot,
  type LocalRevision,
} from "./localAccess";

interface MediaStream {
  readonly body: ReadableStream<Uint8Array>;
  readonly size: number;
  readonly sha256: string;
}

interface WriteHooks {
  readonly onStaged?: ((identity: string) => Promise<void>) | undefined;
  readonly onDispatch?: (() => void) | undefined;
  readonly mayVerify?: Allowed;
}

function fileRevision(info: BigIntStats) {
  return { device: String(info.dev), inode: String(info.ino), changedAt: info.ctimeNs };
}

async function stage(file: FileHandle, contents: Uint8Array | MediaStream, allowed: Allowed) {
  const reader = contents instanceof Uint8Array ? undefined : contents.body.getReader();
  const size = contents instanceof Uint8Array ? contents.length : contents.size;
  const digest =
    contents instanceof Uint8Array
      ? createHash("sha256").update(contents).digest("hex")
      : contents.sha256;
  let offset = 0;
  try {
    while (offset < size) {
      requireAccess(allowed);
      const bytes =
        contents instanceof Uint8Array ? contents.subarray(offset) : (await reader?.read())?.value;
      check(bytes && bytes.length > 0 && bytes.length <= size - offset);
      let start = 0;
      while (start < bytes.length) {
        requireAccess(allowed);
        const result = await file.write(bytes, start, bytes.length - start, offset);
        check(result.bytesWritten > 0);
        start += result.bytesWritten;
        offset += result.bytesWritten;
      }
    }
    if (reader) check((await reader.read()).done);
    await file.sync();
    return digest;
  } finally {
    await reader?.cancel().catch(() => undefined);
    reader?.releaseLock();
  }
}

async function requireWritable(path: string, original: BigIntStats) {
  check((original.mode & 0o7000n) === 0n);
  const writable = await openConfinedPath(path, constants.O_WRONLY | constants.O_NONBLOCK);
  try {
    check(sameFile(original, await writable.stat({ bigint: true })));
  } finally {
    await writable.close();
  }
}

// Every name is relative to the same proved parent, including publication
// and cleanup. A large clip needs the same checks as an Office save without
// copying the entire clip into memory for every verification.
async function install(
  parent: LocalRoot,
  name: string,
  contents: Uint8Array | MediaStream,
  expected: LocalRevision | undefined,
  allowed: Allowed,
  hooks: WriteHooks,
) {
  requireCurrent(parent, allowed);
  const path = join(parent.path, name);
  const placeholder = join(parent.path, `.${name}.icloud`);
  const vacant = () =>
    !lstatSync(placeholder, { throwIfNoEntry: false }) &&
    (expected !== undefined || !lstatSync(path, { throwIfNoEntry: false }));
  check(vacant());
  const previous = expected
    ? (await inspect(parent, name, allowed, MAX_VIDEO_CLIP_BYTES, { expected })).stat
    : undefined;
  if (previous) await requireWritable(path, previous);

  const temp = `.octant-storage-${randomUUID()}.tmp`;
  const stagingPath = join(parent.path, temp);
  const root = fileRevision(lstatSync(parent.path, { bigint: true }));
  const authorized = () => allowed() && current(parent);
  let staged: { readonly device: string; readonly inode: string } | undefined;
  let published = false;
  let removed = false;

  try {
    const held = await liveWorkFilesystem.openDirectory(parent.path);
    try {
      const actual = await held.stat();
      check(actual.device === root.device && actual.inode === root.inode);
      requireCurrent(parent, allowed);
      const empty = await held.openWriteFile(temp, {
        exclusiveCreate: true,
        createMode: 0o600,
      });
      try {
        staged = await empty.stat();
      } finally {
        await empty.close();
      }
    } finally {
      await held.close();
    }
    requireCurrent(parent, allowed);
    const handle = await openConfinedPath(stagingPath, constants.O_WRONLY | constants.O_NONBLOCK);
    let digest: string;
    try {
      const info = await handle.stat({ bigint: true });
      check(
        info.isFile() &&
          info.nlink === 1n &&
          String(info.dev) === staged.device &&
          String(info.ino) === staged.inode,
      );
      digest = await stage(handle, contents, authorized);
      // Creation is subject to umask. Apply the original mode only to the
      // verified, completed staging file, with the same owner and group.
      if (previous) {
        requireAccess(authorized);
        check(info.uid === previous.uid && info.gid === previous.gid);
        await handle.chmod(Number(previous.mode & 0o777n));
        await handle.sync();
      }
    } finally {
      await handle.close();
    }
    const verified = await inspect(parent, temp, allowed, MAX_VIDEO_CLIP_BYTES);
    const sealed = verified.stat;
    check(
      verified.digest === digest &&
        String(sealed.dev) === staged.device &&
        String(sealed.ino) === staged.inode,
    );
    if (previous) {
      check(
        previous.mode === sealed.mode && previous.uid === sealed.uid && previous.gid === sealed.gid,
      );
      await hooks.onStaged?.(verified.revision.identity);
      await inspect(parent, name, allowed, MAX_VIDEO_CLIP_BYTES, { expected });
    }
    requireCurrent(parent, allowed);
    check(vacant());
    hooks.onDispatch?.();
    try {
      await publishConfinedFile({
        directory: parent.path,
        root,
        from: temp,
        to: name,
        staged: fileRevision(sealed),
        ...(previous ? { expected: fileRevision(previous) } : {}),
        current: () => authorized() && vacant() && visible(path),
      });
      published = true;
    } catch {
      const installed = lstatSync(path, { bigint: true, throwIfNoEntry: false });
      if (installed?.dev === sealed.dev && installed.ino === sealed.ino) published = true;
      requireAccess(allowed);
      throw new LocalStorageError("conflict");
    }
    // Artifact rules govern publication. Once published, only the pinned
    // destination is needed to verify the bytes already on disk.
    const mayVerify = hooks.mayVerify ?? allowed;
    if (!previous) {
      const result = await inspect(parent, name, mayVerify, MAX_VIDEO_CLIP_BYTES, { links: 2 });
      check(
        result.digest === digest &&
          result.stat.dev === sealed.dev &&
          result.stat.ino === sealed.ino,
      );
      await removeConfinedFileRevision({
        directory: parent.path,
        root,
        name: temp,
        expected: fileRevision(result.stat),
        links: 2,
        current: () => current(parent),
      });
      removed = true;
    }
    const saved = await inspect(parent, name, mayVerify, MAX_VIDEO_CLIP_BYTES);
    check(
      saved.digest === digest && saved.stat.dev === sealed.dev && saved.stat.ino === sealed.ino,
    );
    requireCurrent(parent, mayVerify);
    return saved.revision;
  } catch (error) {
    if (published) throw new LocalStorageError("unconfirmed");
    throw error;
  } finally {
    // Cancellation can land between the exclusive link and its verification.
    // Remove only our proved staging name so the final file stays readable.
    if (staged && !removed && (!published || !previous) && current(parent)) {
      const links = published ? 2 : 1;
      const info = lstatSync(stagingPath, { bigint: true, throwIfNoEntry: false });
      if (
        info?.isFile() &&
        info.nlink === BigInt(links) &&
        String(info.dev) === staged.device &&
        String(info.ino) === staged.inode
      ) {
        await removeConfinedFileRevision({
          directory: parent.path,
          root,
          name: temp,
          expected: fileRevision(info),
          links,
          current: () => current(parent),
        }).catch(() => undefined);
      }
    }
  }
}

const writers = new Set<string>();

/** No previous receipt means exclusive creation, never upsert. */
export function writeLocal(
  root: LocalRoot,
  path: string,
  contents: Uint8Array | MediaStream,
  expected: LocalRevision | undefined,
  allowed: Allowed,
  hooks: WriteHooks = {},
): Promise<LocalRevision> {
  return guarded(async () => {
    const size = contents instanceof Uint8Array ? contents.length : contents.size;
    if (
      !Number.isSafeInteger(size) ||
      size < 0 ||
      size > (contents instanceof Uint8Array ? MAX_GENERATED_IMAGE_BYTES : MAX_VIDEO_CLIP_BYTES)
    ) {
      throw new LocalStorageError("too-large");
    }
    const parts = segments(path);
    const name = parts.pop();
    check(name);
    const absolute = join(root.path, ...parts, name);
    requireVisible(absolute);
    const parent = await descend(root, parts, allowed, !expected);
    const key = parent.identity + "/" + name.normalize("NFC").toLowerCase();
    check(!writers.has(key));
    writers.add(key);
    try {
      return await install(parent, name, contents, expected, () => allowed() && current(root), {
        ...hooks,
        mayVerify: () => (hooks.mayVerify ?? allowed)() && current(root),
      });
    } finally {
      writers.delete(key);
    }
  });
}
