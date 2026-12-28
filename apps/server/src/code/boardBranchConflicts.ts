import { join, win32 } from "node:path";
import { decodeCodeRelativePath, type CodeRelativePath } from "@octant/contracts/checkout-threads";
import type {
  CodeBranchConflictQuery,
  CodeBranchConflicts,
} from "@octant/contracts/code-branch-preview";
import { branchIntegrationSourceRefusal } from "@octant/domain";
import { isProtectedSecretPath } from "../process/secretGuard";
import {
  boardBranchCurrent,
  boardBranchEntry,
  boardBranchStillListed,
  type BoardBranchAccess,
  type BoardBranchEntry as Entry,
} from "./boardBranchPreview";
import type { CodeFileRootResolution } from "./checkoutThreadService";
import type { GitObservationPort } from "./gitObservationPort";

type Root = Pick<CodeFileRootResolution, "rootPath" | "rootIdentity" | "current">;
export interface BoardConflictAccess extends BoardBranchAccess {
  readonly resolve: (
    ...args: Parameters<BoardBranchAccess["resolve"]>
  ) => Promise<Root | undefined>;
  readonly git: BoardBranchAccess["git"] & Pick<GitObservationPort, "branchChangePaths">;
}

function sameTarget(a: Entry, b: Entry) {
  return (
    a.thread.repositoryId === b.thread.repositoryId &&
    a.thread.bindingRevisionId === b.thread.bindingRevisionId &&
    a.thread.deliveryTarget.proposedBaseBranch === b.thread.deliveryTarget.proposedBaseBranch
  );
}

function conflictPaths(names: ReadonlyArray<string>, a: Candidate, b: Candidate) {
  const paths = new Set<CodeRelativePath>();
  for (const name of names) {
    // Only Git's conflicted entries that both sources changed. Never relay
    // diagnostic text, synthetic rename paths or arbitrary checkout paths.
    if (
      !a.paths.has(name) ||
      !b.paths.has(name) ||
      win32.isAbsolute(name) ||
      /[\p{Cc}\p{Cf}]/u.test(name)
    )
      continue;
    try {
      const path = decodeCodeRelativePath(name);
      if (![a, b].some(({ root }) => isProtectedSecretPath(join(root.rootPath, path))))
        paths.add(path);
    } catch {
      continue;
    }
    if (paths.size === 5) break;
  }
  return [...paths];
}

interface Candidate extends Entry {
  readonly root: Root;
  readonly paths: ReadonlySet<string>;
  readonly base: string;
  readonly commonDirectory: string;
  readonly commit: string;
}

/** One local repository and base per pass. The ordinary Board read never gains Git authority. */
export async function boardBranchConflicts(
  query: CodeBranchConflictQuery,
  access: BoardConflictAccess,
): Promise<CodeBranchConflicts> {
  const { git, signal } = access;
  const admitted = () => !signal.aborted && access.current() && access.canAccessProject();
  if (!admitted() || query.sources.length < 2 || query.sources.length > 6) return [];
  const listed = new Map((await access.listed()).map((thread) => [thread.id, thread]));
  if (!admitted()) return [];
  const choices: Entry[] = [];
  for (const source of query.sources) {
    const entry = boardBranchEntry(query.projectId, source, listed.get(source.threadId), access);
    if (
      !entry ||
      source.branch === entry.thread.deliveryTarget.proposedBaseBranch ||
      choices.some(
        (prior) => prior.checkout.id === source.checkoutId || prior.branch === source.branch,
      )
    )
      continue;
    choices.push(entry);
  }
  const first = choices.find((a) => choices.some((b) => a !== b && sameTarget(a, b)));
  if (!first) return [];
  const entries = choices.filter((entry) => sameTarget(first, entry));
  const baseBranch = first.thread.deliveryTarget.proposedBaseBranch;
  const roots: Root[] = [];
  const current = () =>
    admitted() &&
    roots.every((root) => root.current?.() === true) &&
    entries.every((entry) => boardBranchCurrent(entry, access));

  const observe = async (entry: Entry, root: Root) => {
    const observed = await git.observeIntegrationSource(
      root.rootPath,
      baseBranch,
      entry.branch,
      signal,
    );
    if (!observed?.base || !observed.commit || !observed.commonDirectory) return undefined;
    const { base, commit, commonDirectory } = observed;
    if (
      branchIntegrationSourceRefusal(
        { branch: baseBranch, commit: base },
        { branch: entry.branch, commit },
        observed.worktree,
      )
    )
      return undefined;
    return { base, commit, commonDirectory };
  };
  const candidates: Candidate[] = [];
  for (const entry of entries) {
    if (!current()) return [];
    const root = await access.resolve(entry.thread, entry.checkout);
    if (
      !root?.current ||
      roots.some(
        (other) =>
          root.rootPath === other.rootPath ||
          (root.rootIdentity.device === other.rootIdentity.device &&
            root.rootIdentity.inode === other.rootIdentity.inode),
      )
    )
      continue;
    roots.push(root);
    if (!current()) return [];
    const observed = await observe(entry, root);
    if (!current()) return [];
    if (!observed) continue;
    const { base, commit, commonDirectory } = observed;
    const prior = candidates[0];
    if (prior && (prior.base !== base || prior.commonDirectory !== commonDirectory)) return [];
    const paths = await git.branchChangePaths(root.rootPath, base, commit, signal);
    if (paths?.length)
      candidates.push({ ...entry, root, base, commit, commonDirectory, paths: new Set(paths) });
  }

  const warnings: Array<CodeBranchConflicts[number]> = [];
  const recheck = new Set<Candidate>();
  let remaining = 3;
  for (const [index, a] of candidates.entries()) {
    for (const b of candidates.slice(index + 1)) {
      if (!remaining || a.commit === b.commit || ![...a.paths].some((path) => b.paths.has(path)))
        continue;
      if (!current()) return [];
      remaining--;
      const answer = await git.previewBranchOrder(
        a.root.rootPath,
        a.base,
        [a.commit, b.commit],
        signal,
        "pair",
      );
      if (!current()) return [];
      if (answer?.kind !== "conflict" || answer.step !== 2 || !answer.paths) continue;
      recheck.add(a);
      recheck.add(b);
      warnings.push({
        baseBranch,
        threads: [a.thread.id, b.thread.id],
        paths: conflictPaths(answer.paths, a, b),
      });
    }
  }
  if (warnings.length === 0) return [];
  for (const entry of recheck) {
    if (!current()) return [];
    const observed = await observe(entry, entry.root);
    if (
      !observed ||
      observed.commonDirectory !== entry.commonDirectory ||
      observed.base !== entry.base ||
      observed.commit !== entry.commit
    )
      return [];
  }
  if (!current()) return [];
  const idle = new Map((await access.listed()).map((thread) => [thread.id, thread]));
  if (!current() || [...recheck].some((entry) => !boardBranchStillListed(entry, idle, access)))
    return [];
  return warnings;
}
