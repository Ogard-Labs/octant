import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  decodeCodeRelativePath,
  type CodeCheckoutIdentity,
  type CodeFileId,
  type CodeRelativePath,
  type ThreadWithCheckout,
  type Project,
  type WindowId,
} from "@octant/contracts";
import {
  classifyFileMentionExtraFolderPath,
  folderContainsPath,
  projectExtraFolderRoots,
  resolveWorktreeSetExtraFolders,
} from "@octant/domain";
import type { CodeFileRootResolution } from "./checkoutThreadService";
import {
  readyWorktreeSet,
  type ManagedWorktreeSetReceiptStore,
} from "./managedWorktreeSetReceiptStore";

function projectCoversPath(
  project: Extract<Project, { type: typeof THREAD_ROUTE.checkout }>,
  targetPath: string,
): boolean {
  const grantedRoots = [project.binding.canonicalRoot, ...projectExtraFolderRoots(project)];
  return grantedRoots.some((root) => folderContainsPath(root, targetPath));
}

/**
 * Resolves the effective extra bound roots for a checkout thread.
 *
 * - For ordinary (single-repo or current-checkout) threads: returns the
 *   Project's extra folders unchanged.
 * - For a multi-repository worktree-set thread: returns ONLY linked member
 *   worktrees whose original repository is STILL covered by the Project's
 *   current binding or extra folders (so revoking an extra folder revokes
 *   provider turn and file access to that member's linked worktree too),
 *   in place of their original repository folders, plus any unlinked extra
 *   folders, and NEVER includes the shared thread folder or any original
 *   repository checkout.
 * - If the thread owns a worktree set that is not fully `ready` (any member
 *   not `ready`), or whose primary repository is no longer covered by the
 *   Project, returns `[]` so no extra root is exposed.
 */
export async function resolveCheckoutThreadExtraFolders(input: {
  readonly thread: ThreadWithCheckout;
  readonly project: Project | undefined;
  readonly setReceipts?: Pick<ManagedWorktreeSetReceiptStore, "loadSetForThread">;
  /** Optional observer recording each resolved member worktree's original repository path. */
  readonly onResolvedMemberWorktree?: (
    worktreePath: string,
    originalRepositoryPath: string,
  ) => void;
}): Promise<ReadonlyArray<string>> {
  const { thread, project, setReceipts, onResolvedMemberWorktree } = input;
  if (project === undefined || project.type !== THREAD_ROUTE.checkout) return [];
  const projectExtras = projectExtraFolderRoots(project);
  if (setReceipts === undefined) return projectExtras;
  const loaded = await setReceipts.loadSetForThread(String(thread.id)).catch(() => undefined);
  if (loaded === undefined) return projectExtras;
  const ready = readyWorktreeSet(loaded);
  if (ready === undefined) return [];
  if (!projectCoversPath(project, ready.primary.canonicalRepositoryPath)) return [];
  const coveredLinked = ready.linked.filter((member) =>
    projectCoversPath(project, member.canonicalRepositoryPath),
  );
  if (onResolvedMemberWorktree !== undefined) {
    for (const member of coveredLinked) {
      onResolvedMemberWorktree(member.canonicalWorktreePath, member.canonicalRepositoryPath);
    }
  }
  return resolveWorktreeSetExtraFolders({
    primaryWorktreePath: ready.primary.canonicalWorktreePath,
    linkedWorktreePaths: coveredLinked.map((member) => member.canonicalWorktreePath),
    chosenOriginalRepositoryPaths: ready.members.map((member) => member.canonicalRepositoryPath),
    projectExtraFolders: projectExtras,
  });
}

/**
 * Creates a paired async resolver + synchronous liveness predicate for
 * `withProjectExtraFolders`, so removing an extra folder revokes both future
 * resolutions and already-resolved file handles immediately.
 */
export function createCheckoutThreadExtraFolderResolver(input: {
  readonly readProject: (projectId: ThreadWithCheckout["projectId"]) => Project | undefined;
  readonly setReceipts?: Pick<ManagedWorktreeSetReceiptStore, "loadSetForThread">;
}): {
  readonly resolve: (thread: ThreadWithCheckout) => Promise<ReadonlyArray<string>>;
  readonly isCurrent: (thread: ThreadWithCheckout, folder: string) => boolean;
} {
  const memberOriginalByWorktree = new Map<string, string>();
  return {
    resolve: (thread) =>
      resolveCheckoutThreadExtraFolders({
        thread,
        project: input.readProject(thread.projectId),
        ...(input.setReceipts === undefined ? {} : { setReceipts: input.setReceipts }),
        onResolvedMemberWorktree: (worktreePath, originalRepositoryPath) => {
          memberOriginalByWorktree.set(worktreePath, originalRepositoryPath);
        },
      }),
    isCurrent: (thread, folder) => {
      const project = input.readProject(thread.projectId);
      if (
        project === undefined ||
        project.type !== THREAD_ROUTE.checkout ||
        project.lifecycle !== "active"
      ) {
        return false;
      }
      const memberOriginal = memberOriginalByWorktree.get(folder);
      if (memberOriginal !== undefined) {
        return projectCoversPath(project, memberOriginal);
      }
      return projectExtraFolderRoots(project).includes(folder);
    },
  };
}

/**
 * Where a file named in a checkout Project lives. A file in an extra folder is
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
    thread: ThreadWithCheckout,
    checkout: CodeCheckoutIdentity,
    relativePath: CodeRelativePath,
  ) => CodeFileRootResolution | undefined | Promise<CodeFileRootResolution | undefined>;
  readonly extraFolders: (
    thread: ThreadWithCheckout,
  ) => ReadonlyArray<string> | Promise<ReadonlyArray<string>>;
  /**
   * Synchronous liveness predicate for a resolved extra folder. When omitted
   * and `extraFolders` returns a synchronous array, re-checks membership in
   * `extraFolders(thread)`; when `extraFolders` is async, falls back to
   * `main.current?.() !== false` unless supplied.
   */
  readonly isExtraFolderCurrent?: (thread: ThreadWithCheckout, folder: string) => boolean;
  readonly probePath: CodeRelativePath;
  readonly fileId: (threadId: string, checkoutId: string, path: string) => CodeFileId;
  readonly statIdentity: (
    path: string,
  ) => Promise<{ readonly device: string; readonly inode: string }>;
}) {
  return async (
    scopeId: WindowId,
    thread: ThreadWithCheckout,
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
