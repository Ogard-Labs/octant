import {
  decodeCodeCheckoutHead,
  decodeCodeRepositoryId,
  type CodeCheckoutHead,
  type CodeRepositoryId,
} from "@octant/contracts";
import { folderContainsPath } from "@octant/domain";
import { managedWorktreesFolderName } from "@octant/host-runtime";
import { lstat } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { sameHostPath } from "./hostPaths";
import { importedWorktreeKey } from "./importedWorktreeRecords";
import { managedWorktreeHostScope } from "./managedWorktreeHostScope";
import {
  recognizedManagedWorktreeRoots,
  type ManagedWorktreeRepositoryPort,
} from "./managedWorktreeService";
import type { ObservedGitWorktree } from "./repositoryIdentity";

/** Upper bound on user-created linked worktrees scanned for one Project. */
export const MAX_DISCOVERED_EXTERNAL_LINKED_WORKTREES = 64;

export interface DiscoveredExternalLinkedWorktree {
  readonly canonicalPath: string;
  /** Branch name (without `refs/heads/`) or `Detached at <short-oid>`. */
  readonly worktreeBranch: string;
  readonly head: CodeCheckoutHead;
  readonly repositoryId: CodeRepositoryId;
}

export type ExternalLinkedWorktreeDiscoveryResult =
  | Readonly<{
      status: "available";
      repositoryId: CodeRepositoryId;
      repositoryRoot: string;
      worktrees: ReadonlyArray<DiscoveredExternalLinkedWorktree>;
    }>
  | Readonly<{ status: "unavailable" }>;

export interface ExternalLinkedWorktreeDiscoveryInput {
  readonly projectRoot: string;
  readonly expectedRepositoryId?: string;
  readonly repository: ManagedWorktreeRepositoryPort;
  /** Paths owned by Octant (managed worktrees, worktree sets, imported Octant worktrees). */
  readonly ownedWorktreePaths?: () => Promise<ReadonlySet<string>>;
  /** Keys of Octant worktrees remembered after purge on Nightly. */
  readonly octantWorktreeKeys?: () => Promise<ReadonlySet<string>>;
  /** Any configured custom managed-worktree base folders (global and per-Project). */
  readonly customWorktreeRoots?: () => ReadonlyArray<string>;
  /** Override for tests; production uses `process.platform`. */
  readonly platform?: NodeJS.Platform;
}

function isFilesystemRoot(path: string): boolean {
  return dirname(path) === path;
}

function managedBaseDirectories(
  repositoryRoot: string,
  repositoryId: string,
  customWorktreeRoots: ReadonlyArray<string>,
): ReadonlyArray<string> {
  const bases = new Set<string>([dirname(repositoryRoot)]);
  for (const custom of customWorktreeRoots) {
    if (isAbsolute(custom) && !isFilesystemRoot(resolve(custom))) {
      bases.add(resolve(custom));
    }
  }
  const folderNames = new Set<string>([
    ...managedWorktreeHostScope().recognized.map((entry) => entry.folderName),
    managedWorktreesFolderName("octant"),
    managedWorktreesFolderName("octant-nightly-test-data"),
  ]);
  const roots = new Set<string>(recognizedManagedWorktreeRoots(repositoryRoot, repositoryId));
  for (const base of bases) {
    for (const folderName of folderNames) {
      // Covers single-repo managed worktrees (`<folder>/<repoId>/...`),
      // delegated child runs (`<folder>/<repoId>/<childId>`), and multi-repo
      // worktree sets (`<folder>/sets/...`).
      roots.add(join(base, folderName));
    }
  }
  return [...roots];
}

function worktreeHeadAndLabel(
  entry: Extract<ObservedGitWorktree, { readonly status: "present" }>,
): { readonly head: CodeCheckoutHead; readonly worktreeBranch: string } | undefined {
  if (entry.detached) {
    return {
      head: decodeCodeCheckoutHead({ kind: "detached", oid: entry.head }),
      worktreeBranch: `Detached at ${entry.head.slice(0, 12)}`,
    };
  }
  if (entry.branch?.startsWith("refs/heads/") !== true) return undefined;
  const branchName = entry.branch.slice("refs/heads/".length);
  if (branchName.length === 0) return undefined;
  return {
    head: decodeCodeCheckoutHead({ kind: "branch", name: branchName, oid: entry.head }),
    worktreeBranch: branchName.slice(0, 256),
  };
}

/**
 * Discovers user-created linked Git worktrees of a checkout Project's repository
 * strictly via `git worktree list --porcelain -z` (through `repository.observe`),
 * excluding the Project's own main folder, prunable/missing/locked entries,
 * and every Octant-owned managed worktree (single-repo, worktree sets, child
 * agent runs, custom roots, and worktrees imported from Octant).
 */
export async function discoverExternalLinkedWorktrees(
  input: ExternalLinkedWorktreeDiscoveryInput,
  signal: AbortSignal,
): Promise<ExternalLinkedWorktreeDiscoveryResult> {
  const platform = input.platform ?? process.platform;
  let observation;
  try {
    observation = await input.repository.observe(input.projectRoot, signal);
  } catch {
    return { status: "unavailable" };
  }
  if (
    observation.status !== "available" ||
    !sameHostPath(observation.repositoryRoot, input.projectRoot, platform) ||
    (input.expectedRepositoryId !== undefined &&
      observation.repositoryId !== input.expectedRepositoryId)
  ) {
    return { status: "unavailable" };
  }

  const repositoryId = decodeCodeRepositoryId(observation.repositoryId);
  const [ownedPaths, octantKeys] = await Promise.all([
    input.ownedWorktreePaths?.().catch(() => new Set<string>()) ??
      Promise.resolve(new Set<string>()),
    input.octantWorktreeKeys?.().catch(() => new Set<string>()) ??
      Promise.resolve(new Set<string>()),
  ]);
  const ownedList = [...ownedPaths];
  const managedDirs = managedBaseDirectories(
    observation.repositoryRoot,
    observation.repositoryId,
    input.customWorktreeRoots?.() ?? [],
  );

  const discovered: DiscoveredExternalLinkedWorktree[] = [];
  for (const entry of observation.worktrees) {
    if (entry.status !== "present") continue;
    if (entry.prunable !== undefined || entry.locked !== undefined) continue;
    if (sameHostPath(entry.canonicalPath, observation.repositoryRoot, platform)) continue;
    if (
      ownedList.some((owned) => sameHostPath(owned, entry.canonicalPath, platform)) ||
      octantKeys.has(importedWorktreeKey(entry.canonicalPath, platform)) ||
      managedDirs.some((managedDir) => folderContainsPath(managedDir, entry.canonicalPath))
    ) {
      continue;
    }
    // A linked Git worktree always carries a regular `.git` file pointing back
    // to the common repository; a directory (for example, an unrelated repo
    // initialized at an unpruned path) or missing entry is not a valid linked
    // worktree.
    const dotGit = await lstat(join(entry.canonicalPath, ".git")).catch(() => undefined);
    if (dotGit === undefined || !dotGit.isFile()) continue;
    const parsed = worktreeHeadAndLabel(entry);
    if (parsed === undefined) continue;
    discovered.push({
      canonicalPath: entry.canonicalPath,
      worktreeBranch: parsed.worktreeBranch,
      head: parsed.head,
      repositoryId,
    });
  }

  discovered.sort((left, right) =>
    left.canonicalPath < right.canonicalPath
      ? -1
      : left.canonicalPath > right.canonicalPath
        ? 1
        : 0,
  );

  return {
    status: "available",
    repositoryId,
    repositoryRoot: observation.repositoryRoot,
    worktrees: discovered.slice(0, MAX_DISCOVERED_EXTERNAL_LINKED_WORKTREES),
  };
}
