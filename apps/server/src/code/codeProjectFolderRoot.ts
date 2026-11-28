import {
  decodeCodeRelativePath,
  type CodeCheckoutIdentity,
  type CodeFileId,
  type CodeRelativePath,
  type CodeThread,
  type Project,
  type WindowId,
} from "@octant/contracts";
import {
  classifyFileMentionExtraFolderPath,
  projectExtraFolderRoots,
  resolveWorktreeSetExtraFolders,
} from "@octant/domain";
import type { CodeFileRootResolution } from "./codeService";
import {
  readyWorktreeSet,
  type ManagedWorktreeSetReceiptStore,
} from "./managedWorktreeSetReceiptStore";

/**
 * Resolves the effective extra bound roots for a Code thread.
 *
 * - For ordinary (single-repo or current-checkout) threads: returns the
 *   Project's extra folders unchanged.
 * - For a multi-repository worktree-set thread: returns the linked member
 *   worktree paths INSTEAD OF their original repository folders, plus any
 *   unlinked extra folders, and NEVER includes the shared thread folder or any
 *   original repository checkout.
 * - If the thread owns a worktree set that is not fully `ready` (any member
 *   not `ready`), returns `[]` so no extra root is ever exposed for a half-made
 *   or cleaning-up set.
 */
export async function resolveCodeThreadExtraFolders(input: {
  readonly thread: CodeThread;
  readonly project: Project | undefined;
  readonly setReceipts?: Pick<ManagedWorktreeSetReceiptStore, "loadSetForThread">;
}): Promise<ReadonlyArray<string>> {
  const { thread, project, setReceipts } = input;
  if (project === undefined || project.type !== "code") return [];
  const projectExtras = projectExtraFolderRoots(project);
  if (setReceipts === undefined) return projectExtras;
  const loaded = await setReceipts.loadSetForThread(String(thread.id)).catch(() => undefined);
  if (loaded === undefined) return projectExtras;
  const ready = readyWorktreeSet(loaded);
  if (ready === undefined) return [];
  return resolveWorktreeSetExtraFolders({
    primaryWorktreePath: ready.primary.canonicalWorktreePath,
    linkedWorktreePaths: ready.linked.map((member) => member.canonicalWorktreePath),
    chosenOriginalRepositoryPaths: ready.members.map((member) => member.canonicalRepositoryPath),
    projectExtraFolders: projectExtras,
  });
}

/**
 * Where a file named in a Code Project lives. A file in an extra folder is
 * named by absolute path; the resolution then carries the folder as its root
 * and the path inside it, so every service that joins a root and a path keeps
 * working on a plain folder with no checkout.
 */
export type CodeFolderRootResolution = CodeFileRootResolution;

/** The path inside the folder to join to `resolution.rootPath`. */
export function pathInResolvedRoot(
  resolution: CodeFolderRootResolution,
  named: CodeRelativePath,
): CodeRelativePath {
  return resolution.relativePath ?? named;
}

/**
 * The subdirectory of the resolved root a listing starts in: none for an extra
 * folder named itself, the path inside the folder for one of its directories,
 * and the name as given for the checkout.
 */
export function directoryInResolvedRoot(
  resolution: CodeFolderRootResolution,
  named: CodeRelativePath,
): CodeRelativePath | undefined {
  return resolution.folderRoot === true ? undefined : pathInResolvedRoot(resolution, named);
}

/**
 * Wrap a checkout's root authority so an absolute path inside one of the
 * Project's extra folders resolves to that folder. The checkout is still
 * resolved first, so a window, thread or checkout the main authority refuses
 * reaches no extra folder, and an absolute path outside every extra folder
 * stays refused.
 */
export function withProjectExtraFolders(options: {
  readonly resolve: (
    scopeId: WindowId,
    thread: CodeThread,
    checkout: CodeCheckoutIdentity,
    relativePath: CodeRelativePath,
  ) => CodeFileRootResolution | undefined | Promise<CodeFileRootResolution | undefined>;
  readonly extraFolders: (
    thread: CodeThread,
  ) => ReadonlyArray<string> | Promise<ReadonlyArray<string>>;
  /**
   * Synchronous liveness predicate for a resolved extra folder. When omitted
   * and `extraFolders` returns a synchronous array, re-checks membership in
   * `extraFolders(thread)`; when `extraFolders` is async, falls back to
   * `main.current?.() !== false` unless supplied.
   */
  readonly isExtraFolderCurrent?: (thread: CodeThread, folder: string) => boolean;
  readonly probePath: CodeRelativePath;
  readonly fileId: (threadId: string, checkoutId: string, path: string) => CodeFileId;
  readonly statIdentity: (
    path: string,
  ) => Promise<{ readonly device: string; readonly inode: string }>;
}) {
  return async (
    scopeId: WindowId,
    thread: CodeThread,
    checkout: CodeCheckoutIdentity,
    named: CodeRelativePath,
  ): Promise<CodeFolderRootResolution | undefined> => {
    if (!String(named).startsWith("/")) {
      return options.resolve(scopeId, thread, checkout, named);
    }
    const extraFolders = await options.extraFolders(thread);
    // The folder itself, which the explorer lists as a root of its own.
    const whole = extraFolders.find((folder) => trimTrailingSlashes(folder) === String(named));
    const placed =
      whole === undefined
        ? classifyFileMentionExtraFolderPath(String(named), extraFolders)
        : ({ kind: "in-folder", folder: whole, path: "" } as const);
    if (placed.kind !== "in-folder") return undefined;
    const main = await options.resolve(scopeId, thread, checkout, options.probePath);
    if (main === undefined) return undefined;
    let rootIdentity;
    try {
      rootIdentity = await options.statIdentity(placed.folder);
    } catch {
      return undefined;
    }
    return {
      fileId: options.fileId(thread.id, checkout.id, String(named)),
      rootPath: placed.folder,
      rootIdentity,
      current: () => {
        if (main.current?.() === false) return false;
        if (options.isExtraFolderCurrent !== undefined) {
          return options.isExtraFolderCurrent(thread, placed.folder);
        }
        const live = options.extraFolders(thread);
        return Array.isArray(live) ? live.includes(placed.folder) : true;
      },
      ...(whole === undefined
        ? { relativePath: decodeCodeRelativePath(placed.path) }
        : { folderRoot: true as const }),
    };
  };
}

function trimTrailingSlashes(folder: string): string {
  let base = folder;
  while (base.length > 1 && base.endsWith("/")) base = base.slice(0, -1);
  return base;
}
