import { randomUUID } from "node:crypto";
import { basename, dirname, join } from "node:path";
import type { ConfinedFileRevision } from "../confinedPathOpen";
import { readConfinedWorkFile } from "./workConfinedRead";
import { openConfinedCreateParent, type WorkConfinedCreateParent } from "./workConfinedWrite";
import type {
  WorkFileIdentity,
  WorkFileStat,
  WorkFilesystemPort,
  WorkOpenDirectory,
} from "./workFilesystemPort";

interface SaveSource {
  readonly path: string;
  readonly identity: WorkFileIdentity & { readonly changedAt?: bigint };
  readonly bytes: Uint8Array;
}

type OfficeChange =
  | {
      readonly kind: "create";
      readonly parent: WorkConfinedCreateParent;
      readonly bytes: Uint8Array;
      /** An export or conversion must still have its reviewed Office source. */
      readonly source?: SaveSource;
    }
  | { readonly kind: "replace"; readonly source: SaveSource; readonly bytes: Uint8Array }
  | {
      readonly kind: "rename";
      readonly source: SaveSource;
      readonly parent: WorkConfinedCreateParent;
    };

interface SaveInput {
  readonly filesystem: WorkFilesystemPort;
  readonly path: string;
  readonly change: OfficeChange;
  readonly isCurrent: (() => boolean) | undefined;
  /** Recheck asynchronous checkout ownership after staging, before publication. */
  readonly authorizePublication?: () => Promise<boolean>;
  readonly signal: AbortSignal | undefined;
  readonly saved?: (file: Revision) => void;
  readonly restored?: (file: WorkFileIdentity) => void;
}

type Revision = WorkFileStat & ConfinedFileRevision;

function sameFile(a: WorkFileIdentity, b: WorkFileIdentity): boolean {
  return a.device === b.device && a.inode === b.inode;
}

/** Bind the physical root too. A binding revision alone cannot detect a directory swap. */
export function officeRootCurrent(filesystem: WorkFilesystemPort, path: string) {
  const identity = () => {
    try {
      const value = filesystem.currentDirectoryIdentity?.(path);
      return value?.canonicalPath === path ? value : undefined;
    } catch {
      return undefined;
    }
  };
  const original = identity();
  return () => {
    const current = identity();
    return original !== undefined && current !== undefined && sameFile(original, current);
  };
}

async function verified(
  filesystem: WorkFilesystemPort,
  source: SaveSource,
  links: 1 | 2 = 1,
): Promise<Revision | undefined> {
  const stat = await filesystem.stat(source.path).catch(() => undefined);
  if (
    !stat?.isFile ||
    stat.links !== links ||
    stat.changedAt === undefined ||
    !sameFile(stat, source.identity) ||
    (source.identity.changedAt !== undefined && source.identity.changedAt !== stat.changedAt)
  )
    return undefined;
  const bytes = await readConfinedWorkFile({
    filesystem,
    canonicalPath: source.path,
    expected: stat,
    unchangedSince: stat.changedAt,
    maximumBytes: source.bytes.length,
  });
  if (bytes === undefined || Buffer.compare(bytes, source.bytes) !== 0) return undefined;
  // Reading through the proved descriptor cannot tell us if the name
  // moved while the read was in progress.
  const named = await filesystem.stat(source.path).catch(() => undefined);
  if (
    !named ||
    !sameFile(named, stat) ||
    named.changedAt !== stat.changedAt ||
    named.links !== links
  )
    return undefined;
  return { ...stat, changedAt: stat.changedAt };
}

async function writable(filesystem: WorkFilesystemPort, path: string, source: Revision) {
  // A rename only requires directory permission. Also require write access to
  // the reviewed file, without using that descriptor to truncate it.
  if (
    source.mode === undefined ||
    source.mode > 0o777 ||
    source.uid === undefined ||
    source.gid === undefined
  )
    return false;
  const file = await filesystem.openWriteFile(path, { exclusiveCreate: false });
  try {
    const stat = await file.stat();
    return stat.isFile && sameFile(stat, source) && stat.changedAt === source.changedAt;
  } finally {
    await file.close();
  }
}

interface Destination {
  readonly directory: string;
  readonly root: WorkFileIdentity;
  readonly current: () => boolean;
  readonly authorized: () => boolean;
}

/**
 * Keep the same directory and published revision through journal append.
 * Compensation is a new guarded operation, never an unconditional undo by name.
 */
export function officeSave(input: SaveInput) {
  const { filesystem, path, change, signal, isCurrent } = input;
  const directory = dirname(path);
  const current = () => isCurrent?.() !== false;
  const permitted = () => !signal?.aborted && current();
  let committed: { readonly destination: Destination; readonly file: Revision } | undefined;

  return {
    signal,
    isCurrent,
    persist: async (): Promise<boolean | "stale" | "uncertain"> => {
      if (!filesystem.publishFile || !filesystem.removeRevision || !permitted()) return false;
      let parent: WorkOpenDirectory | undefined;
      try {
        parent =
          change.kind === "replace"
            ? await filesystem.openDirectory(directory)
            : await openConfinedCreateParent(filesystem, change.parent, permitted);
        if (parent === undefined) return false;
        const root = await parent.stat();
        if (!root.isDirectory || !permitted()) return false;
        const destination = { directory, root, current: permitted, authorized: current };
        const result = await install(
          filesystem,
          destination,
          parent,
          path,
          change,
          input.authorizePublication,
        );
        if (typeof result !== "object") return result;
        committed = { destination: { ...destination, current }, file: result };
        input.saved?.(result);
        return true;
      } catch {
        return false;
      } finally {
        await parent?.close().catch(() => undefined);
      }
    },
    compensate: async (): Promise<boolean> => {
      if (committed === undefined || !current()) return false;
      const { destination, file } = committed;
      const source = {
        path,
        identity: file,
        bytes: change.kind === "rename" ? change.source.bytes : change.bytes,
      };
      if ((await verified(filesystem, source)) === undefined) return false;
      if (change.kind === "create") {
        if (!filesystem.removeRevision) return false;
        await filesystem.removeRevision({
          ...destination,
          name: basename(path),
          expected: file,
          links: 1,
        });
        return true;
      }
      if (change.kind === "rename" && path === change.source.path) return true;
      const parent = await filesystem.openDirectory(directory);
      try {
        if (!sameFile(await parent.stat(), destination.root) || !current()) return false;
        const undo =
          change.kind === "rename"
            ? { ...change, source }
            : { ...change, source, bytes: change.source.bytes };
        const restored = await install(filesystem, destination, parent, change.source.path, undo);
        if (typeof restored !== "object") return false;
        input.restored?.(restored);
        return true;
      } finally {
        await parent.close().catch(() => undefined);
      }
    },
  };
}

async function install(
  filesystem: WorkFilesystemPort,
  destination: Destination,
  parent: WorkOpenDirectory,
  path: string,
  change: OfficeChange,
  authorizePublication?: () => Promise<boolean>,
): Promise<Revision | false | "stale" | "uncertain"> {
  const { directory, current } = destination;
  const { publishFile, removeRevision } = filesystem;
  if (!publishFile || !removeRevision) return false;
  const source = change.source;
  const before = source === undefined ? undefined : await verified(filesystem, source);
  if (source && (source.identity.changedAt === undefined || !before)) return "stale";
  if (!current()) return false;
  if (change.kind === "rename" && before) {
    if (dirname(change.source.path) !== directory) return false;
    if (change.source.path === path) return before;
  }
  if (change.kind === "replace" && (!before || !(await writable(filesystem, path, before))))
    return false;
  const name =
    change.kind === "rename" ? basename(change.source.path) : `.octant-office-${randomUUID()}.tmp`;
  const stagedPath = join(directory, name);
  const bytes = change.kind === "rename" ? change.source.bytes : change.bytes;
  let owned: WorkFileIdentity | undefined;
  let published = false;
  try {
    let staged = before;
    if (change.kind !== "rename") {
      if (!current()) return false;
      const file = await parent.openWriteFile(name, {
        exclusiveCreate: true,
        createMode: change.kind === "replace" ? (before?.mode ?? 0o600) : 0o600,
      });
      try {
        owned = await file.stat();
        if (!file.sync || !current()) return false;
        await file.write(bytes);
        await file.sync();
        const sealed = await file.stat();
        if (sealed.changedAt === undefined || !sameFile(owned, sealed)) return false;
        staged = await verified(filesystem, { path: stagedPath, identity: sealed, bytes });
      } finally {
        await file.close();
      }
      if (
        !staged ||
        (change.kind === "replace" &&
          before &&
          (before.mode === undefined ||
            before.mode !== staged.mode ||
            before.uid !== staged.uid ||
            before.gid !== staged.gid))
      )
        return false;
    }
    if (!staged || !current()) return false;
    if (source && !(await verified(filesystem, source))) return "stale";
    if (authorizePublication && (!current() || !(await authorizePublication()) || !current()))
      return false;
    try {
      await publishFile({
        ...destination,
        from: name,
        to: basename(path),
        staged,
        ...(change.kind === "replace" && before ? { expected: before } : {}),
      });
    } catch {
      // The OS may have installed the file before reporting an error.
      const target = await filesystem.stat(path).catch(() => undefined);
      if (target && sameFile(target, staged)) return "uncertain";
      return source && !(await verified(filesystem, source)) ? "stale" : false;
    }
    published = true;
    // The exclusive link changes ctime. Verify both names before removing
    // the temporary name (or the former name of a renamed file).
    const installed = { path, identity: { device: staged.device, inode: staged.inode }, bytes };
    if (change.kind !== "replace") {
      const linked = await verified(filesystem, installed, 2);
      if (!linked) return "uncertain";
      // Once linked, finish the move even if the request is cancelled.
      // The journal boundary can then undo one complete, verified move.
      await removeRevision({
        ...destination,
        current: destination.authorized,
        name,
        expected: linked,
        links: 2,
      });
    }
    return (await verified(filesystem, installed)) ?? "uncertain";
  } catch {
    return published ? "uncertain" : false;
  } finally {
    if (!published && owned) {
      const stat = await filesystem.stat(stagedPath).catch(() => undefined);
      if (stat?.changedAt !== undefined && stat.links === 1 && sameFile(stat, owned)) {
        await removeRevision({
          ...destination,
          name,
          expected: { ...stat, changedAt: stat.changedAt },
          links: 1,
          // Only the private, exclusively created staging file is eligible
          // for cleanup after cancellation. The directory must still match.
          current: () => {
            const held = filesystem.currentDirectoryIdentity?.(directory);
            return held?.canonicalPath === directory && sameFile(held, destination.root);
          },
        }).catch(() => undefined);
      }
    }
  }
}
