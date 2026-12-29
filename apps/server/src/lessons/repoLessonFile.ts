import { constants } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { RepoLessonFileName } from "@octant/contracts";
import { openConfinedPath, publishConfinedFile, statConfinedPath } from "../confinedPathOpen";
import { isProtectedSecretPath } from "../process/secretGuard";
import { readConfinedWorkFile } from "../folder/workConfinedRead";
import { writeConfinedWorkFile } from "../folder/workConfinedWrite";
import { liveWorkFilesystem, type WorkFileIdentity } from "../folder/workFilesystemPort";

const MAX_BYTES = 256 * 1024;
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const encoder = new TextEncoder();

export interface RepoLessonFileRoot {
  readonly path: string;
  readonly identity: WorkFileIdentity;
  readonly current: () => boolean;
}

interface ExistingBrief {
  readonly identity: WorkFileIdentity;
  readonly changedAt: bigint;
  readonly mode: number;
  readonly uid: number;
  readonly gid: number;
  readonly text: string;
}

export interface RepoLessonFile {
  readonly name: RepoLessonFileName;
  readonly brief?: ExistingBrief;
}

function sameIdentity(left: WorkFileIdentity, right: WorkFileIdentity): boolean {
  return left.device === right.device && left.inode === right.inode;
}

function physicalRootCurrent(root: RepoLessonFileRoot): boolean {
  try {
    const current = liveWorkFilesystem.currentDirectoryIdentity?.(root.path);
    return (
      current !== undefined &&
      current.canonicalPath === root.path &&
      sameIdentity(current, root.identity)
    );
  } catch {
    return false;
  }
}

function rootCurrent(root: RepoLessonFileRoot): boolean {
  return physicalRootCurrent(root) && root.current();
}

async function readBrief(root: RepoLessonFileRoot, name: string) {
  const path = join(root.path, name);
  if (isProtectedSecretPath(path)) return { kind: "refused" } as const;
  try {
    const metadata = await liveWorkFilesystem.lstat(path);
    if (!metadata.isFile || metadata.isSymbolicLink || metadata.changedAt === undefined) {
      return { kind: "refused" } as const;
    }
    const stat = await statConfinedPath(path);
    const identity = { device: String(stat.dev), inode: String(stat.ino) };
    if (!sameIdentity(metadata, identity) || stat.nlink !== 1n) return { kind: "refused" } as const;
    const bytes = await readConfinedWorkFile({
      filesystem: liveWorkFilesystem,
      canonicalPath: path,
      expected: identity,
      maximumBytes: MAX_BYTES,
      unchangedSince: stat.ctimeNs,
    });
    if (bytes === undefined) return { kind: "refused" } as const;
    const brief = {
      identity,
      changedAt: stat.ctimeNs,
      mode: Number(stat.mode & 0o777n),
      uid: Number(stat.uid),
      gid: Number(stat.gid),
      text: decoder.decode(bytes),
    } satisfies ExistingBrief;
    return { kind: "found", brief } as const;
  } catch (error) {
    return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT"
      ? ({ kind: "missing" } as const)
      : ({ kind: "refused" } as const);
  }
}

/** Only absence permits falling through to the next filename. */
export async function readRepoLessonFile(
  root: RepoLessonFileRoot,
): Promise<RepoLessonFile | undefined> {
  if (!rootCurrent(root)) return undefined;
  for (const name of ["AGENTS.md", "CLAUDE.md"] as const) {
    const result = await readBrief(root, name);
    if (!rootCurrent(root) || result.kind === "refused") return undefined;
    if (result.kind === "found") return { name, brief: result.brief };
  }
  return { name: "AGENTS.md" };
}

export async function writeRepoLessonFile(
  root: RepoLessonFileRoot,
  reviewed: RepoLessonFile,
  text: string,
): Promise<"written" | "stale" | "refused"> {
  const stillReviewed = async () => {
    const current = await readRepoLessonFile(root);
    if (current?.name !== reviewed.name) return false;
    const before = reviewed.brief;
    const now = current.brief;
    if (before === undefined || now === undefined) return before === now;
    return (
      sameIdentity(before.identity, now.identity) &&
      before.changedAt === now.changedAt &&
      before.text === now.text
    );
  };

  if (!(await stillReviewed())) return "stale";
  const destination = join(root.path, reviewed.name);
  if (isProtectedSecretPath(destination)) return "refused";
  const before = reviewed.brief;
  if (before !== undefined) {
    // Rename checks the parent directory's permission. Require the normal
    // write permission on the reviewed file before staging its replacement.
    const writable = await openConfinedPath(
      destination,
      constants.O_WRONLY | constants.O_NONBLOCK,
    ).catch(() => undefined);
    if (writable === undefined) return (await stillReviewed()) ? "refused" : "stale";
    try {
      const stat = await writable.stat({ bigint: true }).catch(() => undefined);
      if (
        stat === undefined ||
        !stat.isFile() ||
        stat.nlink !== 1n ||
        !sameIdentity(before.identity, { device: String(stat.dev), inode: String(stat.ino) }) ||
        stat.ctimeNs !== before.changedAt
      )
        return "stale";
    } finally {
      await writable.close().catch(() => undefined);
    }
  }
  const bytes = encoder.encode(text);
  if (bytes.byteLength > MAX_BYTES) return "refused";
  const filesystem = liveWorkFilesystem;
  const temporary = `.octant-lesson-${randomUUID()}.tmp`;
  const stagedPath = join(root.path, temporary);
  const staged = await writeConfinedWorkFile({
    filesystem,
    canonicalPath: stagedPath,
    allowCreate: true,
    parent: { absolutePath: root.path, identity: root.identity, remaining: [temporary] },
    bytes,
    current: () => rootCurrent(root),
  });
  try {
    if (!staged) return "refused";
    const source = await readBrief(root, temporary);
    if (source.kind !== "found" || source.brief.text !== text || !rootCurrent(root))
      return "refused";
    const stagedRevision = await sealStagedFile(stagedPath, source.brief, before);
    if (stagedRevision === undefined) return "refused";
    const sealedBytes = await readConfinedWorkFile({
      filesystem,
      canonicalPath: stagedPath,
      expected: stagedRevision,
      maximumBytes: MAX_BYTES,
      unchangedSince: stagedRevision.changedAt,
    });
    if (sealedBytes === undefined || !Buffer.from(bytes).equals(sealedBytes)) return "refused";
    if (!(await stillReviewed())) return "stale";
    await publishConfinedFile({
      directory: root.path,
      root: root.identity,
      from: temporary,
      to: reviewed.name,
      staged: stagedRevision,
      ...(before === undefined
        ? {}
        : { expected: { ...before.identity, changedAt: before.changedAt } }),
      current: () => rootCurrent(root) && !isProtectedSecretPath(join(root.path, reviewed.name)),
    });
    return "written";
  } catch {
    return (await stillReviewed()) ? "refused" : "stale";
  } finally {
    if (staged && physicalRootCurrent(root))
      await filesystem.unlink(stagedPath).catch(() => undefined);
  }
}

async function sealStagedFile(
  path: string,
  staged: ExistingBrief,
  replace: ExistingBrief | undefined,
) {
  const file = await openConfinedPath(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const info = await file.stat({ bigint: true });
    const identity = { device: String(info.dev), inode: String(info.ino) };
    if (
      !info.isFile() ||
      info.nlink !== 1n ||
      !sameIdentity(identity, staged.identity) ||
      info.ctimeNs !== staged.changedAt
    )
      return undefined;
    if (replace !== undefined) {
      const changeOwner = replace.uid !== staged.uid || replace.gid !== staged.gid;
      if (changeOwner) await file.chown(replace.uid, replace.gid);
      if (changeOwner || replace.mode !== staged.mode) await file.chmod(replace.mode);
    }
    await file.sync();
    return { ...identity, changedAt: (await file.stat({ bigint: true })).ctimeNs };
  } finally {
    await file.close();
  }
}
