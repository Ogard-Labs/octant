import { lstat, readdir, readFile, realpath, rm } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import type { ThreadRoute, ThreadPurgeKeptFile } from "@octant/contracts";
import { createArtifactMirrorFilePort } from "../canvas/artifactMirrorFilePort";
import { keepImportedWorktreeRecord } from "../checkout/importedWorktreeRecords";
import { THREAD_INDEX_DIRECTORY } from "../checkout/managedWorktreeReceiptStore";
import {
  recognizedManagedWorktreeSetRoots,
  WORKTREE_SET_RECEIPTS_DIRECTORY,
} from "../checkout/managedWorktreeSetReceiptStore";
import { gitLinkedWorktreeMetadataPaths } from "../process/gitSeatbeltLaunch";
import type { SqliteConnection } from "./sqlitePort";
import { listThreadFileAnchors } from "./threadPurge";
import { removeRuntimeScratchFolder } from "../providers/providerRuntimeScratch";

/**
 * File and side-store half of a confirmed thread purge.
 *
 * Journal erasure is `erasePurgedThread`. This runs first, while receipts
 * still name the files, and is the same function the host wires.
 */
export interface ThreadArtifactPurgeInput {
  readonly connection: SqliteConnection;
  readonly dataDirectory: string;
  readonly mode: ThreadRoute;
  readonly threadId: string;
  /**
   * The directories the managed-worktree service keeps one repository's
   * managed worktrees under (on Nightly's own host, also the one it used
   * before it had its own). A receipt that names a path outside them is not a
   * worktree this sweep may delete.
   */
  readonly managedWorktreeRootPaths: (
    repositoryRoot: string,
    repositoryId: string,
    customWorktreeRoot?: string,
  ) => ReadonlyArray<string>;
  /**
   * Directories holding multi-repository worktree-set folders for one Code
   * Project. Defaults to `recognizedManagedWorktreeSetRoots`.
   */
  readonly managedWorktreeSetRootPaths?: (
    projectMainRoot: string,
    projectId: string,
    customWorktreeRoot?: string,
  ) => ReadonlyArray<string>;
  /**
   * Runs the purge while it holds each of the thread's worktree receipts, with
   * no cleanup or restore of one in flight, so a restore cannot recreate a
   * folder and branch for a thread the purge is erasing. The turns are taken
   * before anything is deleted: one that is not granted throws, and the thread
   * is left whole for the purge to be tried again. Absent runs it at once.
   */
  readonly whileReceiptIdle?: (receiptId: string, run: () => Promise<void>) => Promise<void>;
  /** Runs once the receipts are held, before the first deletion. */
  readonly beforeRemoval?: () => Promise<void>;
  readonly purgeFolderlessAttachments: (threadId: string) => Promise<void>;
  readonly purgeFolderAttachments: (threadId: string) => Promise<void>;
  readonly purgeCheckoutAttachments: (threadId: string) => Promise<void>;
  /** Removes attached files copied to an SSH server for a server-Project thread, or journals a retry if unreachable. */
  readonly purgeServerAttachments?: (input: {
    readonly mode: ThreadRoute;
    readonly threadId: string;
  }) => Promise<void>;
  readonly purgeGeneratedImages: (threadId: string) => Promise<void>;
  /** Stops the thread's video jobs and removes its clips; owed provider removals stay on their jobs. */
  readonly purgeGeneratedVideos?: (threadId: string) => Promise<void>;
  readonly purgeBrowserCaptures: (threadId: string) => Promise<void>;
  readonly purgeAgentMessages: (threadId: string) => Promise<void>;
}

/**
 * A mirrored file the purge did not delete: its folder now opens through a
 * link, or its removal was refused or failed. Whether it is still on disk is
 * decided later by `mirroredFilesStillThere`, once every removal has run.
 */
export interface MirrorFileCandidate {
  readonly folder: string;
  readonly path: string;
}

/** Returns the mirrored files it did not delete, for `mirroredFilesStillThere`. */
export async function purgeThreadArtifacts(
  input: ThreadArtifactPurgeInput,
): Promise<ReadonlyArray<MirrorFileCandidate>> {
  const kept: MirrorFileCandidate[] = [];
  const receipts = await readWorktreeReceipts(input);
  const setEntries = await readWorktreeSetReceipts(input);
  const idle = input.whileReceiptIdle ?? ((_receiptId, run) => run());
  // Always lock every receipt (single-repo and set members) in the same sorted
  // order, so two purges or an archive cleanup and a purge cannot deadlock.
  const holdIds = [
    ...new Set([
      ...receipts
        .filter((receipt) => receipt.threadId === input.threadId && receipt.deletable)
        .map((receipt) => receipt.receiptId),
      ...setEntries.members
        .filter((member) => member.threadId === input.threadId && member.deletable)
        .map((member) => member.receiptId),
    ]),
  ].sort();
  const hold = (index: number): Promise<void> => {
    const receiptId = holdIds[index];
    return receiptId === undefined
      ? purgeHeld(input, receipts, setEntries, (file) => kept.push(file))
      : idle(receiptId, () => hold(index + 1));
  };
  await hold(0);
  return kept;
}

async function purgeHeld(
  input: ThreadArtifactPurgeInput,
  receipts: ReadonlyArray<StoredWorktreeReceipt>,
  setEntries: StoredWorktreeSetReceipts,
  keep: (file: MirrorFileCandidate) => void,
): Promise<void> {
  await input.beforeRemoval?.();
  const anchors = listThreadFileAnchors(input.connection, input.mode, input.threadId);
  await removeMirrorFiles(input.connection, anchors.canvasIds, keep);
  await input.purgeFolderlessAttachments(input.threadId);
  await input.purgeFolderAttachments(input.threadId);
  await input.purgeCheckoutAttachments(input.threadId);
  await input.purgeServerAttachments?.({ mode: input.mode, threadId: input.threadId });
  await input.purgeGeneratedImages(input.threadId);
  await input.purgeGeneratedVideos?.(input.threadId);
  await input.purgeBrowserCaptures(input.threadId);
  await input.purgeAgentMessages(input.threadId);
  await removeMatchingReceipts(
    join(input.dataDirectory, "agent-run-workspace-receipts"),
    (parsed) => parsed.parentThreadId === input.threadId,
  );
  for (const runId of anchors.runIds) {
    await removeDirectory(
      join(input.dataDirectory, "agent-run-scratch", runId),
      input.dataDirectory,
    );
  }
  // The thread's runtime scratch holds what its commands printed. A scratch
  // root that is a link is left alone, never followed.
  await removeRuntimeScratchFolder(input.dataDirectory, input.threadId);
  await removeOwnedWorktrees(input, receipts);
  await removeOwnedWorktreeSets(input, setEntries);
  // Each receipt store indexes its receipts in a folder named for the thread;
  // left behind, the erased thread's id would outlive it as a folder name.
  for (const store of ["managed-worktree-receipts", WORKTREE_SET_RECEIPTS_DIRECTORY]) {
    const storeRoot = join(input.dataDirectory, store, THREAD_INDEX_DIRECTORY);
    const folder = join(storeRoot, input.threadId);
    if (relative(storeRoot, folder) === input.threadId) {
      await removeDirectory(folder, input.dataDirectory);
    }
  }
}

/**
 * Deletes the files each Canvas mirrored, as its journaled receipts name them.
 *
 * A destination root is a Code checkout, Work folder, or folder the person
 * picked, and an agent can rename folders inside it. A path removal followed a
 * mirrored folder swapped for a link to a host folder and deleted the host
 * files with the mirrored names, so every removal goes through the mirror's
 * own port: the name is unlinked from its folder only once that folder is
 * proved to sit inside the root.
 *
 * Removal is best-effort, as the mirror's stale-file removal is. A refused or
 * failed removal leaves that one file and the purge goes on; otherwise an
 * agent that planted a link could make its thread impossible to purge.
 *
 * A folder destination that exists but no longer resolves to the real path
 * its receipt stored now opens through a link, and nothing in it is touched.
 * Receipts written before folders were stored by their real path can name
 * such a folder. `keep` is told each file the purge did not delete there,
 * and each removal that was refused or failed, so the purge can name what
 * may still be on disk. It only collects: whether a file is there is checked
 * after every removal of the purge has run.
 */
export async function removeMirrorFiles(
  connection: SqliteConnection,
  canvasIds: ReadonlyArray<string>,
  keep?: (file: MirrorFileCandidate) => void,
): Promise<void> {
  const files = createArtifactMirrorFilePort();
  const remove = (root: string, path: string) =>
    files.remove(`${root}/${path}`, root).catch(() => keep?.({ folder: root, path }));
  for (const canvasId of canvasIds) {
    const rows = connection
      .prepare(
        `SELECT payload_json FROM event_journal
         WHERE stream = 'artifact-mirror'
           AND (aggregate_id = ?
             OR json_extract(payload_json, '$.canvasId') = ?
             OR json_extract(payload_json, '$.receipt.canvasId') = ?)`,
      )
      .all(canvasId, canvasId, canvasId) as ReadonlyArray<{ readonly payload_json: string }>;
    const roots: string[] = [];
    const movedFolders: string[] = [];
    const reimported: string[] = [];
    for (const row of rows) {
      const payload = parseRecord(row.payload_json);
      if (payload === undefined) continue;
      if (typeof payload.path === "string") reimported.push(payload.path);
      const receipt = isRecord(payload.receipt) ? payload.receipt : payload;
      const root = await receiptRoot(connection, receipt, files.resolveRoot);
      if (root === undefined) continue;
      if (root.kind === "moved") {
        movedFolders.push(root.folder);
        for (const path of stringList(receipt.paths)) keep?.({ folder: root.folder, path });
        continue;
      }
      roots.push(root.root);
      for (const path of stringList(receipt.paths)) await remove(root.root, path);
    }
    // A re-import records the bundle's absolute path and not its root, so it
    // is removed only from under a root this Canvas's receipts name.
    for (const path of reimported) {
      const root = roots.find((candidate) => path.startsWith(`${candidate}/`));
      if (root !== undefined) {
        await remove(root, path.slice(root.length + 1));
        continue;
      }
      const folder = movedFolders.find((candidate) => path.startsWith(`${candidate}/`));
      if (folder !== undefined) keep?.({ folder, path: path.slice(folder.length + 1) });
    }
  }
}

/** How long naming what a purge left may take in all. */
const KEPT_FILES_CHECK_DEADLINE_MS = 2_000;

/**
 * The candidates still on disk behind a link, each once, named by the first
 * spelling a receipt gave it.
 *
 * Runs after every removal of a purge and after its worktree receipts are
 * released, so a file a later receipt or a worktree removal deleted is not
 * named, and a slow look holds no lock. Looking only reads.
 *
 * - A path that is not plain names (`..`, `.`, an empty name) is not named:
 *   removal refuses it, and joining it would read outside the folder.
 * - A file is named only when a link lies on the way to it, which is what
 *   kept the purge from deleting it. A removal that failed for another
 *   reason, such as a permission, is not named as behind a link.
 * - Two links to one folder are one folder, so a file is counted once by its
 *   real location.
 * - A link to a stalled network or automount path could hang a look until
 *   the mount gave up, so the whole check stops after about two seconds; a
 *   candidate not checked by then is named as possibly still there.
 */
export async function mirroredFilesStillThere(
  candidates: ReadonlyArray<MirrorFileCandidate>,
): Promise<ReadonlyArray<ThreadPurgeKeptFile>> {
  const deadline = Date.now() + KEPT_FILES_CHECK_DEADLINE_MS;
  const late = Symbol("late");
  const beforeDeadline = async <T>(look: Promise<T>): Promise<T | typeof late> => {
    const left = deadline - Date.now();
    if (left <= 0) return late;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        look,
        new Promise<typeof late>((resolveLate) => {
          timer = setTimeout(() => resolveLate(late), left);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  };
  // Each spelled folder's real path, or `null` when it no longer resolves.
  const realFolders = new Map<string, string | null>();
  const seen = new Set<string>();
  const kept: ThreadPurgeKeptFile[] = [];
  let pastDeadline = false;
  for (const { folder, path } of candidates) {
    const names = path.split("/");
    const name = names.at(-1);
    if (!isAbsolute(folder) || name === undefined || !names.every(isPlainName)) continue;
    const spelled = join(folder, ...names.slice(0, -1));
    let realFolder = realFolders.get(spelled);
    if (realFolder === undefined && !pastDeadline) {
      const resolved = await beforeDeadline(realpath(spelled).catch(() => null));
      if (resolved === late) pastDeadline = true;
      else realFolders.set(spelled, (realFolder = resolved));
    }
    // Gone, or reached without a link: nothing here was kept from the purge.
    if (realFolder === null || realFolder === spelled) continue;
    const key = JSON.stringify([realFolder ?? spelled, name]);
    if (seen.has(key)) continue;
    seen.add(key);
    const there = pastDeadline
      ? late
      : await beforeDeadline(
          lstat(join(spelled, name)).then(
            () => true,
            () => false,
          ),
        );
    if (there === late) pastDeadline = true;
    if (there === false) continue;
    kept.push({ folder, path, reason: "mirror-folder-through-link" });
  }
  return kept;
}

function isPlainName(name: string): boolean {
  return name !== "" && name !== "." && name !== "..";
}

/**
 * The canonical root a receipt's paths are relative to. A repository
 * receipt's paths already begin with its destination folder, so its root is
 * the Project's checkout itself.
 *
 * A folder destination can sit inside a checkout, where an agent can swap the
 * root itself for a link to a host folder; resolving it afresh followed that
 * link and deleted the host files with the mirrored names. Its root is used
 * only while it still resolves to exactly the path the receipt stored; a
 * folder that still exists but resolves elsewhere is `moved`, and nothing in
 * it is removed. A folder that no longer exists holds nothing to remove.
 */
async function receiptRoot(
  connection: SqliteConnection,
  receipt: Record<string, unknown>,
  resolveRoot: (absolutePath: string) => Promise<string | undefined>,
): Promise<
  | { readonly kind: "root"; readonly root: string }
  | { readonly kind: "moved"; readonly folder: string }
  | undefined
> {
  const destination = isRecord(receipt.destination) ? receipt.destination : undefined;
  if (destination === undefined) return undefined;
  if (destination.kind === "global-folder" && typeof destination.canonicalRoot === "string") {
    const stored = destination.canonicalRoot;
    const resolved = await resolveRoot(stored);
    if (resolved === undefined) return undefined;
    return resolved === stored ? { kind: "root", root: stored } : { kind: "moved", folder: stored };
  }
  if (destination.kind !== "project-repository") return undefined;
  const checkout = projectCheckoutRoot(connection, receipt.projectId);
  const root = checkout === undefined ? undefined : await resolveRoot(checkout);
  return root === undefined ? undefined : { kind: "root", root };
}

function projectCheckoutRoot(connection: SqliteConnection, projectId: unknown): string | undefined {
  if (typeof projectId !== "string" || projectId.length === 0) return undefined;
  const row = connection
    .prepare(`SELECT project_json FROM project_projection WHERE project_id = ?`)
    .get(projectId) as { readonly project_json: string } | undefined;
  if (row === undefined) return undefined;
  const project = parseRecord(row.project_json);
  const binding = project !== undefined && isRecord(project.binding) ? project.binding : undefined;
  return binding !== undefined && typeof binding.canonicalRoot === "string"
    ? binding.canonicalRoot
    : undefined;
}

interface StoredWorktreeReceipt {
  readonly file: string;
  readonly receiptId: string;
  readonly threadId?: string;
  readonly path?: string;
  /** A receipt the sweep cannot trust to name a managed worktree blocks it. */
  readonly deletable: boolean;
  /** The folder is Octant's checkout, imported with Octant's data: never removed here. */
  readonly importedFromOctant: boolean;
}

async function readWorktreeReceipts(
  input: ThreadArtifactPurgeInput,
): Promise<ReadonlyArray<StoredWorktreeReceipt>> {
  const directory = join(input.dataDirectory, "managed-worktree-receipts");
  const receipts: Array<StoredWorktreeReceipt> = [];
  for (const name of await readNames(directory)) {
    if (!name.endsWith(".json")) continue;
    const file = join(directory, name);
    const parsed = parseRecord(await readFile(file, "utf8").catch(() => ""));
    receipts.push({
      file,
      receiptId: name.slice(0, -".json".length),
      ...worktreeReceiptEvidence(parsed, input),
      importedFromOctant: parsed?.importedFrom === "octant",
    });
  }
  return receipts;
}

/** Runs with the thread's receipts held; see `whileReceiptIdle`. */
async function removeOwnedWorktrees(
  input: ThreadArtifactPurgeInput,
  receipts: ReadonlyArray<StoredWorktreeReceipt>,
): Promise<void> {
  const kept = new Set<string>();
  for (const receipt of receipts) {
    if (receipt.path !== undefined && receipt.threadId !== input.threadId) kept.add(receipt.path);
  }
  const blocked = receipts.some((receipt) => !receipt.deletable);
  for (const receipt of receipts) {
    if (receipt.threadId !== input.threadId || !receipt.deletable) continue;
    // Octant's checkout outlives the receipt that named it here.
    if (receipt.importedFromOctant && receipt.path !== undefined) {
      await keepImportedWorktreeRecord(input.dataDirectory, receipt.path);
    }
    await rm(receipt.file, { force: true });
    if (
      !blocked &&
      !receipt.importedFromOctant &&
      receipt.path !== undefined &&
      !kept.has(receipt.path)
    ) {
      // Confirmed erase deletes everything, including initialized submodule
      // commits stored inside `.git/worktrees/<id>/modules/<name>`.
      await removeVerifiedWorktreeAdminDir(receipt.path, input.dataDirectory);
      await removeDirectory(receipt.path, input.dataDirectory);
    }
  }
}

interface StoredWorktreeSetEntry {
  readonly file: string;
  readonly setId: string;
  readonly threadId?: string;
  readonly layoutRoot?: string;
  readonly deletable: boolean;
}

interface StoredWorktreeSetMemberEntry {
  readonly file: string;
  readonly receiptId: string;
  readonly setId?: string;
  readonly threadId?: string;
  readonly path?: string;
  readonly deletable: boolean;
}

interface StoredWorktreeSetReceipts {
  readonly sets: ReadonlyArray<StoredWorktreeSetEntry>;
  readonly members: ReadonlyArray<StoredWorktreeSetMemberEntry>;
  readonly blocked: boolean;
}

async function readWorktreeSetReceipts(
  input: ThreadArtifactPurgeInput,
): Promise<StoredWorktreeSetReceipts> {
  const directory = join(input.dataDirectory, WORKTREE_SET_RECEIPTS_DIRECTORY);
  const setRootsOf = input.managedWorktreeSetRootPaths ?? recognizedManagedWorktreeSetRoots;
  const sets: StoredWorktreeSetEntry[] = [];
  const members: StoredWorktreeSetMemberEntry[] = [];
  let blocked = false;
  const parsedFiles: Array<{
    readonly name: string;
    readonly file: string;
    readonly parsed: Record<string, unknown> | undefined;
  }> = [];

  for (const name of await readNames(directory)) {
    if (!name.endsWith(".json")) continue;
    const file = join(directory, name);
    const parsed = parseRecord(await readFile(file, "utf8").catch(() => ""));
    parsedFiles.push({ name, file, parsed });
  }

  const validLayoutBySetId = new Map<string, string>();
  for (const entry of parsedFiles) {
    if (entry.parsed === undefined) {
      blocked = true;
      continue;
    }
    if (entry.parsed.kind === "worktree-set") {
      const setId = typeof entry.parsed.setId === "string" ? entry.parsed.setId : "";
      const threadId =
        typeof entry.parsed.threadId === "string" && entry.parsed.threadId.length > 0
          ? entry.parsed.threadId
          : undefined;
      const projectId =
        typeof entry.parsed.projectId === "string" && entry.parsed.projectId.length > 0
          ? entry.parsed.projectId
          : undefined;
      const projectMainRoot =
        typeof entry.parsed.projectMainRoot === "string" && isAbsolute(entry.parsed.projectMainRoot)
          ? entry.parsed.projectMainRoot
          : undefined;
      const layoutRoot =
        typeof entry.parsed.layoutRoot === "string" && isAbsolute(entry.parsed.layoutRoot)
          ? entry.parsed.layoutRoot
          : undefined;
      const customWorktreeRoot =
        typeof entry.parsed.customWorktreeRoot === "string" &&
        entry.parsed.customWorktreeRoot.length > 0
          ? entry.parsed.customWorktreeRoot
          : undefined;
      const target = layoutRoot === undefined ? undefined : resolve(layoutRoot);
      const inside =
        target !== undefined &&
        projectMainRoot !== undefined &&
        projectId !== undefined &&
        target !== resolve(input.dataDirectory) &&
        setRootsOf(projectMainRoot, projectId, customWorktreeRoot).some((root) => {
          const within = relative(resolve(root), target);
          return within.length > 0 && !within.startsWith("..") && !isAbsolute(within);
        });
      const deletable = Boolean(setId && threadId && inside);
      if (deletable && layoutRoot !== undefined) {
        validLayoutBySetId.set(setId, layoutRoot);
      } else {
        blocked = true;
      }
      sets.push({
        file: entry.file,
        setId,
        ...(threadId === undefined ? {} : { threadId }),
        ...(deletable && layoutRoot !== undefined ? { layoutRoot } : {}),
        deletable,
      });
    }
  }

  for (const entry of parsedFiles) {
    if (entry.parsed === undefined || entry.parsed.kind === "worktree-set") continue;
    if (entry.parsed.kind !== "worktree-set-member") {
      blocked = true;
      continue;
    }
    const receiptId =
      typeof entry.parsed.receiptId === "string" && entry.parsed.receiptId.length > 0
        ? entry.parsed.receiptId
        : entry.name.slice(0, -".json".length);
    const setId = typeof entry.parsed.setId === "string" ? entry.parsed.setId : undefined;
    const threadId =
      typeof entry.parsed.threadId === "string" && entry.parsed.threadId.length > 0
        ? entry.parsed.threadId
        : undefined;
    const path =
      typeof entry.parsed.canonicalWorktreePath === "string" &&
      isAbsolute(entry.parsed.canonicalWorktreePath)
        ? entry.parsed.canonicalWorktreePath
        : undefined;
    const layoutRoot = setId === undefined ? undefined : validLayoutBySetId.get(setId);
    const insideLayout =
      path !== undefined &&
      layoutRoot !== undefined &&
      (() => {
        const within = relative(resolve(layoutRoot), resolve(path));
        return within.length > 0 && !within.startsWith("..") && !isAbsolute(within);
      })();
    const deletable = Boolean(threadId && setId && insideLayout);
    if (!deletable) blocked = true;
    members.push({
      file: entry.file,
      receiptId,
      ...(setId === undefined ? {} : { setId }),
      ...(threadId === undefined ? {} : { threadId }),
      ...(deletable && path !== undefined ? { path } : {}),
      deletable,
    });
  }

  return { sets, members, blocked };
}

async function removeOwnedWorktreeSets(
  input: ThreadArtifactPurgeInput,
  entries: StoredWorktreeSetReceipts,
): Promise<void> {
  const keptMemberPaths = new Set<string>();
  const keptLayoutRoots = new Set<string>();
  for (const member of entries.members) {
    if (member.path !== undefined && member.threadId !== input.threadId) {
      keptMemberPaths.add(member.path);
    }
  }
  for (const set of entries.sets) {
    if (set.layoutRoot !== undefined && set.threadId !== input.threadId) {
      keptLayoutRoots.add(set.layoutRoot);
    }
  }
  for (const member of entries.members) {
    if (member.threadId !== input.threadId || !member.deletable) continue;
    await rm(member.file, { force: true });
    if (!entries.blocked && member.path !== undefined && !keptMemberPaths.has(member.path)) {
      await removeVerifiedWorktreeAdminDir(member.path, input.dataDirectory);
      await removeDirectory(member.path, input.dataDirectory);
    }
  }
  for (const set of entries.sets) {
    if (set.threadId !== input.threadId || !set.deletable) continue;
    await rm(set.file, { force: true });
    if (!entries.blocked && set.layoutRoot !== undefined && !keptLayoutRoots.has(set.layoutRoot)) {
      await removeDirectory(set.layoutRoot, input.dataDirectory);
    }
  }
}

/**
 * Removes the reciprocally-verified linked-worktree admin directory
 * (`.git/worktrees/<id>`, which also holds `.git/worktrees/<id>/modules/<name>`
 * for initialized submodules) on confirmed thread erase. Never removes the
 * parent repository's common `.git` directory.
 */
async function removeVerifiedWorktreeAdminDir(
  worktreePath: string,
  dataDirectory: string,
): Promise<void> {
  const metadata = gitLinkedWorktreeMetadataPaths(worktreePath);
  const gitdir = metadata.readPaths[0];
  const commonDir = metadata.readPaths[1];
  if (gitdir === undefined || commonDir === undefined) return;
  const rel = relative(resolve(commonDir, "worktrees"), resolve(gitdir));
  if (rel.length === 0 || rel.startsWith("..") || isAbsolute(rel)) return;
  await removeDirectory(gitdir, dataDirectory);
}

/**
 * Whether a receipt names a managed worktree this sweep may delete.
 *
 * A receipt that cannot be parsed, or whose recorded worktree is not inside
 * the directory the service keeps its repository's managed worktrees under,
 * is not evidence this sweep may act on. Its file stays, so a leftover
 * directory is visible instead of silently orphaned, and the sweep leaves
 * every owned worktree in place rather than deleting the ones it happens to
 * recognise.
 */
function worktreeReceiptEvidence(
  parsed: Record<string, unknown> | undefined,
  input: ThreadArtifactPurgeInput,
): { readonly threadId?: string; readonly path?: string; readonly deletable: boolean } {
  if (parsed === undefined) return { deletable: false };
  const threadId =
    typeof parsed.threadId === "string" && parsed.threadId.length > 0 ? parsed.threadId : undefined;
  const path =
    typeof parsed.canonicalWorktreePath === "string" && parsed.canonicalWorktreePath.length > 0
      ? parsed.canonicalWorktreePath
      : undefined;
  const repositoryRoot =
    typeof parsed.canonicalRepositoryPath === "string" && parsed.canonicalRepositoryPath.length > 0
      ? parsed.canonicalRepositoryPath
      : undefined;
  const repositoryId =
    typeof parsed.repositoryId === "string" && parsed.repositoryId.length > 0
      ? parsed.repositoryId
      : undefined;
  if (
    threadId === undefined ||
    path === undefined ||
    repositoryRoot === undefined ||
    repositoryId === undefined ||
    !isAbsolute(repositoryRoot) ||
    !isAbsolute(path)
  ) {
    return { ...(threadId === undefined ? {} : { threadId }), deletable: false };
  }
  const customWorktreeRoot =
    typeof parsed.customWorktreeRoot === "string" && parsed.customWorktreeRoot.length > 0
      ? parsed.customWorktreeRoot
      : undefined;
  const target = resolve(path);
  const inside = input
    .managedWorktreeRootPaths(repositoryRoot, repositoryId, customWorktreeRoot)
    .some((root) => {
      const within = relative(resolve(root), target);
      return within.length > 0 && !within.startsWith("..") && !isAbsolute(within);
    });
  if (!inside || target === resolve(input.dataDirectory)) {
    return { threadId, deletable: false };
  }
  return { threadId, path, deletable: true };
}

async function removeMatchingReceipts(
  directory: string,
  matches: (parsed: Record<string, unknown>) => boolean,
): Promise<void> {
  for (const name of await readNames(directory)) {
    if (!name.endsWith(".json")) continue;
    const file = join(directory, name);
    const parsed = parseRecord(await readFile(file, "utf8").catch(() => ""));
    if (parsed !== undefined && matches(parsed)) await rm(file, { force: true });
  }
}

async function removeDirectory(path: string, dataDirectory: string): Promise<void> {
  const resolved = resolve(path);
  if (!isAbsolute(path) || resolved === resolve(resolved, "..")) return;
  if (resolved === resolve(dataDirectory)) return;
  await rm(resolved, { recursive: true, force: true });
}

async function readNames(directory: string): Promise<ReadonlyArray<string>> {
  try {
    return await readdir(directory);
  } catch {
    return [];
  }
}

function stringList(value: unknown): ReadonlyArray<string> {
  if (!Array.isArray(value)) return [];
  const paths: string[] = [];
  for (const entry of value) {
    if (typeof entry === "string") paths.push(entry);
  }
  return paths;
}

function parseRecord(text: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(text);
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
