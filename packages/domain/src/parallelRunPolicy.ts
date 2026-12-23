/**
 * Pure checks for comparing runs, bringing one result home and reviewing
 * several branches together. The host supplies all Git observations.
 */

import type { CodeCheckoutId, CodeThread, CodeThreadId } from "@octant/contracts/code";
import type { CodeOperationResult, CodeRunOutcome } from "@octant/contracts/code-operations";

export type RunMergeRefusal =
  | "base-unavailable"
  | "base-not-on-branch"
  | "base-dirty"
  | "run-uncommitted"
  | "nothing-to-merge"
  | "conflicts"
  | "mergeability-unknown"
  | "head-moved";

export type RunMergeDecision =
  | { readonly decision: "allow" }
  | { readonly decision: "refuse"; readonly reason: RunMergeRefusal };

export interface RunMergeFacts {
  readonly outcome: Pick<CodeRunOutcome, "ahead" | "mergeability" | "head" | "uncommittedPaths">;
  /** The base checkout as the host found it, immediately before merging. */
  readonly base:
    | { readonly status: "unavailable" }
    | {
        readonly status: "observed";
        readonly branch: string | undefined;
        readonly clean: boolean;
      };
  readonly baseBranch: string;
  /** The head the caller confirmed against, so a run that moved is refused. */
  readonly confirmedHead: string;
}

/**
 * Whether this run may be merged, right now, into the checkout the person
 * works in.
 *
 * Every refusal names a state the user can fix, and the strictest ones come
 * first: a merge into a dirty or differently-placed checkout is how work gets
 * lost, and no approval makes that safe. Uncommitted work inside the run itself
 * refuses too — merging a branch silently leaves it behind, and finding that
 * out afterwards is worse than being told now.
 */
export function decideRunMerge(facts: RunMergeFacts): RunMergeDecision {
  if (facts.base.status !== "observed") return { decision: "refuse", reason: "base-unavailable" };
  if (facts.base.branch !== facts.baseBranch) {
    return { decision: "refuse", reason: "base-not-on-branch" };
  }
  if (!facts.base.clean) return { decision: "refuse", reason: "base-dirty" };
  if (facts.outcome.head !== facts.confirmedHead) {
    return { decision: "refuse", reason: "head-moved" };
  }
  if (facts.outcome.uncommittedPaths.length > 0) {
    return { decision: "refuse", reason: "run-uncommitted" };
  }
  if (facts.outcome.ahead === 0 || facts.outcome.mergeability === "nothing-to-merge") {
    return { decision: "refuse", reason: "nothing-to-merge" };
  }
  if (facts.outcome.mergeability === "conflicts") {
    return { decision: "refuse", reason: "conflicts" };
  }
  if (facts.outcome.mergeability === "unknown") {
    return { decision: "refuse", reason: "mergeability-unknown" };
  }
  return { decision: "allow" };
}

export interface ParallelRunAttempt {
  readonly threadId: string;
  readonly label: string;
  readonly outcome?: CodeRunOutcome;
}

export interface ParallelRunComparisonEntry {
  readonly threadId: string;
  readonly label: string;
  readonly state: "no-outcome" | "empty" | "conflicts" | "ready";
  readonly commits: number;
  readonly changedPaths: number;
  /** Paths this attempt changed that at least one sibling changed too. */
  readonly overlappingPaths: ReadonlyArray<string>;
}

export interface ParallelRunComparison {
  readonly entries: ReadonlyArray<ParallelRunComparisonEntry>;
  /** Paths more than one attempt touched, which is where taking two would collide. */
  readonly contestedPaths: ReadonlyArray<string>;
}

/**
 * Compare the attempts on one task.
 *
 * The comparison is deliberately factual: how much each attempt changed, and
 * where they overlap. It ranks nothing and recommends nothing — which attempt
 * is better is a judgement about the work, not about its size, and pretending
 * otherwise would make the smallest diff look like the best answer.
 */
export function compareParallelRuns(
  attempts: ReadonlyArray<ParallelRunAttempt>,
): ParallelRunComparison {
  const counts = new Map<string, number>();
  for (const attempt of attempts) {
    for (const path of new Set(attempt.outcome?.changedPaths ?? [])) {
      counts.set(String(path), (counts.get(String(path)) ?? 0) + 1);
    }
  }
  const contested = [...counts.entries()]
    .filter(([, count]) => count > 1)
    .map(([path]) => path)
    .sort();
  const contestedSet = new Set(contested);

  return {
    entries: attempts.map((attempt) => {
      const outcome = attempt.outcome;
      const changed = (outcome?.changedPaths ?? []).map(String);
      return {
        threadId: attempt.threadId,
        label: attempt.label,
        state:
          outcome === undefined
            ? "no-outcome"
            : outcome.mergeability === "conflicts"
              ? "conflicts"
              : outcome.ahead === 0
                ? "empty"
                : "ready",
        commits: outcome?.ahead ?? 0,
        changedPaths: changed.length,
        overlappingPaths: changed.filter((path) => contestedSet.has(path)).sort(),
      };
    }),
    contestedPaths: contested,
  };
}

/** What the user is told when a merge is refused, in the words of the state. */
export function runMergeRefusalText(reason: RunMergeRefusal): string {
  switch (reason) {
    case "base-unavailable":
      return "The Project's checkout could not be read.";
    case "base-not-on-branch":
      return "The Project's checkout is on another branch. Switch to the base branch first.";
    case "base-dirty":
      return "The Project's checkout has uncommitted changes. Commit or stash them first.";
    case "run-uncommitted":
      return "This run has uncommitted changes. A merge would leave them behind.";
    case "nothing-to-merge":
      return "This run added no commits to bring home.";
    case "conflicts":
      return "This run conflicts with the base branch. Resolve it in the run first.";
    case "mergeability-unknown":
      return "Git could not say whether this merges cleanly, so it was not attempted.";
    case "head-moved":
      return "This run moved since it was reviewed. Review it again.";
  }
}

type IntegrationScope = Pick<CodeThread, "projectId" | "bindingRevisionId" | "repositoryId">;

interface BranchPin {
  /** Exact local branch name without the refs/heads/ prefix. */
  readonly branch: string;
  readonly commit: string;
}

interface IntegrationSource extends BranchPin {
  readonly threadId: CodeThreadId;
  readonly checkoutId: CodeCheckoutId;
}

export interface BranchIntegrationReview extends IntegrationScope {
  readonly base: BranchPin;
  readonly acceptanceCriteria: string;
  readonly sources: ReadonlyArray<IntegrationSource>;
}

type GitObservation = Extract<CodeOperationResult, { kind: "git-observed" }>;

/** Supply the resolved ref separately from HEAD. If status omits untracked files or
 * the checkout cannot be read, supply undefined for the worktree. */
export interface BranchIntegrationSourceObservation extends IntegrationSource, IntegrationScope {
  readonly worktree: Pick<GitObservation, "head" | "status"> | undefined;
}

export interface BranchIntegrationFacts extends IntegrationScope {
  readonly base: BranchPin | undefined;
  readonly acceptanceCriteria: string;
  /** Current selection order. Keep an empty slot for a source that could not be resolved. */
  readonly sources: ReadonlyArray<BranchIntegrationSourceObservation | undefined>;
}

const integrationRefusals = {
  "source-count": "Choose between two and six source branches.",
  "missing-criteria": "Describe how to verify the combined result.",
  "scope-changed": "Review the base and all sources in the same Project binding and repository.",
  "selection-changed": "The selection, order or acceptance criteria changed. Review them again.",
  "invalid-base": "Choose a named base branch and review its full commit ID.",
  "base-unavailable": "The base branch could not be resolved.",
  "base-moved": "The base branch or its commit changed. Review the base again.",
  "invalid-source": "Choose a named source branch and review its full commit ID.",
  "duplicate-source": "Select each branch and worktree only once.",
  "source-unavailable": "The source branch could not be resolved.",
  "source-moved": "The source branch moved. Review its new commit.",
  "worktree-unavailable": "The source worktree or its status could not be read.",
  "worktree-moved": "The source worktree is no longer on the reviewed branch and commit.",
  "source-dirty": "The source has uncommitted changes. Check staged, unstaged and untracked files.",
};

type BranchIntegrationRefusal = {
  readonly kind: "refused";
  readonly reason: keyof typeof integrationRefusals;
  readonly message: string;
  /** One-based position in the reviewed order for a source failure. */
  readonly step?: number;
};

export type BranchIntegrationPreflight =
  | ({ readonly kind: "ready" } & BranchIntegrationReview)
  | BranchIntegrationRefusal;

function refuse(reason: keyof typeof integrationRefusals, step?: number): BranchIntegrationRefusal {
  const message = integrationRefusals[reason];
  return step === undefined
    ? { kind: "refused", reason, message }
    : { kind: "refused", reason, step, message: `Source ${step} — ${message}` };
}

function sameScope(reviewed: IntegrationScope, current: IntegrationScope): boolean {
  return (
    reviewed.projectId === current.projectId &&
    reviewed.bindingRevisionId === current.bindingRevisionId &&
    reviewed.repositoryId === current.repositoryId
  );
}

function validPin({ branch, commit }: BranchPin): boolean {
  // Match existing Code Git observations. Generated worktree names have narrower limits.
  return (
    branch !== "HEAD" &&
    !branch.startsWith("refs/") &&
    /^[A-Za-z0-9][A-Za-z0-9._/-]{0,254}$/.test(branch) &&
    !branch.includes("..") &&
    !branch.endsWith(".") &&
    branch
      .split("/")
      .every((part) => part !== "" && !part.startsWith(".") && !part.endsWith(".lock")) &&
    /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit) &&
    !/^0+$/.test(commit)
  );
}

/** Shared by an explicit ordered review and the Board's idle conflict check. */
export function branchIntegrationSourceRefusal(
  base: BranchPin,
  source: BranchPin,
  worktree: BranchIntegrationSourceObservation["worktree"],
) {
  if (!validPin(base)) return "invalid-base";
  if (!validPin(source) || source.commit.length !== base.commit.length) return "invalid-source";
  if (worktree === undefined) return "worktree-unavailable";
  const { head, status } = worktree;
  if (head.kind !== "branch" || head.name !== source.branch || head.oid !== source.commit)
    return "worktree-moved";
  if (status.length !== 0) return "source-dirty";
  return undefined;
}

/** Check fresh host facts against the review. A ready snapshot grants no authority to act. */
export function preflightBranchIntegration(
  reviewed: BranchIntegrationReview,
  current: BranchIntegrationFacts,
): BranchIntegrationPreflight {
  const { projectId, bindingRevisionId, repositoryId, base, acceptanceCriteria, sources } =
    reviewed;
  if (sources.length < 2 || sources.length > 6) return refuse("source-count");
  if (!acceptanceCriteria.trim()) return refuse("missing-criteria");
  if (!sameScope(reviewed, current)) return refuse("scope-changed");
  if (
    current.acceptanceCriteria !== acceptanceCriteria ||
    current.sources.length !== sources.length
  ) {
    return refuse("selection-changed");
  }
  if (!validPin(base)) return refuse("invalid-base");
  if (current.base === undefined) return refuse("base-unavailable");
  if (base.branch !== current.base.branch || base.commit !== current.base.commit) {
    return refuse("base-moved");
  }

  const ordered: IntegrationSource[] = [];
  for (const [index, source] of sources.entries()) {
    const step = index + 1;
    const { branch, commit, threadId, checkoutId } = source;
    if (ordered.some((prior) => prior.branch === branch || prior.checkoutId === checkoutId)) {
      return refuse("duplicate-source", step);
    }
    const live = current.sources[index];
    if (live === undefined) return refuse("source-unavailable", step);
    if (!sameScope(reviewed, live)) return refuse("scope-changed", step);
    if (threadId !== live.threadId || checkoutId !== live.checkoutId || branch !== live.branch) {
      return refuse("selection-changed", step);
    }
    if (commit !== live.commit) return refuse("source-moved", step);
    const refusal = branchIntegrationSourceRefusal(base, source, live.worktree);
    if (refusal) return refuse(refusal, step);
    ordered.push({ branch, commit, threadId, checkoutId });
  }
  return {
    kind: "ready",
    projectId,
    bindingRevisionId,
    repositoryId,
    base: { branch: base.branch, commit: base.commit },
    acceptanceCriteria,
    sources: ordered,
  };
}
