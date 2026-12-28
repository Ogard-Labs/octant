/**
 * Pure checks for comparing runs, bringing one result home and reviewing
 * several branches together. The host supplies all Git observations.
 */

import type { ThreadId } from "@octant/contracts/thread-id";
import type {
  CodeCheckoutId,
  CodeCheckoutIdentity,
  CodeDigest,
  ThreadWithCheckout,
  WorktreeReceiptId,
} from "@octant/contracts/checkout-threads";
import type { CodeBranchPreview } from "@octant/contracts/code-branch-preview";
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

const runRefusals = {
  uncommitted: "run-uncommitted",
  empty: "nothing-to-merge",
  conflicts: "conflicts",
  unknown: "mergeability-unknown",
} as const satisfies Record<string, RunMergeRefusal>;

type RunReadiness = keyof typeof runRefusals | "ready";

/** Only the run's own facts are available to the read-only comparison. */
function runReadiness(outcome: RunMergeFacts["outcome"]): RunReadiness {
  if (outcome.uncommittedPaths.length > 0) return "uncommitted";
  if (outcome.ahead === 0 || outcome.mergeability === "nothing-to-merge") return "empty";
  return outcome.mergeability === "clean" ? "ready" : outcome.mergeability;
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
  const state = runReadiness(facts.outcome);
  return state === "ready"
    ? { decision: "allow" }
    : { decision: "refuse", reason: runRefusals[state] };
}

export interface ParallelRunAttempt {
  readonly threadId: string;
  readonly label: string;
  readonly outcome?: CodeRunOutcome;
}

export interface ParallelRunComparisonEntry {
  readonly threadId: string;
  readonly label: string;
  readonly state: "no-outcome" | RunReadiness;
  readonly commits: number;
  /** Distinct paths, including files edited again after a commit only once. */
  readonly changedPaths: number;
  readonly files: ReadonlyArray<{
    readonly path: string;
    readonly kind: "committed" | "uncommitted" | "both";
  }>;
  /** Paths this attempt changed that at least one sibling changed too. */
  readonly overlappingPaths: ReadonlyArray<string>;
}

export interface ParallelRunComparison {
  readonly entries: ReadonlyArray<ParallelRunComparisonEntry>;
  /** Shared paths alone do not establish a Git conflict. */
  readonly contestedPaths: ReadonlyArray<string>;
}

function runFiles(outcome: CodeRunOutcome | undefined): ParallelRunComparisonEntry["files"] {
  const committed = new Set(outcome?.changedPaths);
  const uncommitted = new Set(outcome?.uncommittedPaths);
  return [...new Set([...committed, ...uncommitted])].sort().map((path) => ({
    path,
    kind: !committed.has(path) ? "uncommitted" : uncommitted.has(path) ? "both" : "committed",
  }));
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
  const runs = attempts.map((attempt) => ({ ...attempt, files: runFiles(attempt.outcome) }));
  const counts = new Map<string, number>();
  for (const run of runs) {
    for (const { path } of run.files) {
      counts.set(path, (counts.get(path) ?? 0) + 1);
    }
  }
  const contested = [...counts.entries()]
    .filter(([, count]) => count > 1)
    .map(([path]) => path)
    .sort();
  const contestedSet = new Set(contested);

  return {
    entries: runs.map(({ threadId, label, outcome, files }) => ({
      threadId,
      label,
      state: outcome === undefined ? "no-outcome" : runReadiness(outcome),
      commits: outcome?.ahead ?? 0,
      changedPaths: files.length,
      files,
      overlappingPaths: files.map((file) => file.path).filter((path) => contestedSet.has(path)),
    })),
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

type IntegrationScope = Pick<
  ThreadWithCheckout,
  "projectId" | "bindingRevisionId" | "repositoryId"
>;

interface BranchPin {
  /** Exact local branch name without the refs/heads/ prefix. */
  readonly branch: string;
  readonly commit: string;
}

interface IntegrationSource extends BranchPin {
  readonly threadId: ThreadId;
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
  "duplicate-source": "Choose distinct threads, branches and worktrees, separate from the base.",
  "invalid-order": "Git could not verify this source in the reviewed order.",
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
  /**
   * One-based position in the reviewed order for a source failure. The message
   * leaves the position out: whoever shows it names the thread instead.
   */
  readonly step?: number;
};

export type BranchIntegrationPreflight =
  | ({ readonly kind: "ready" } & BranchIntegrationReview)
  | BranchIntegrationRefusal;

function refuse(reason: keyof typeof integrationRefusals, step?: number): BranchIntegrationRefusal {
  const message = integrationRefusals[reason];
  return { kind: "refused", reason, message, ...(step === undefined ? {} : { step }) };
}

function sameScope(reviewed: IntegrationScope, current: IntegrationScope): boolean {
  return (
    reviewed.projectId === current.projectId &&
    reviewed.bindingRevisionId === current.bindingRevisionId &&
    reviewed.repositoryId === current.repositoryId
  );
}

function validObject(oid: unknown, width?: number): boolean {
  return (
    typeof oid === "string" &&
    (width === undefined || oid.length === width) &&
    /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(oid) &&
    !/^0+$/.test(oid)
  );
}

function validPin({ branch, commit }: BranchPin): boolean {
  // Match existing Code Git observations. Generated worktree names have narrower limits.
  return (
    typeof branch === "string" &&
    branch !== "HEAD" &&
    !branch.startsWith("refs/") &&
    /^[A-Za-z0-9][A-Za-z0-9._/-]{0,254}$/.test(branch) &&
    !branch.includes("..") &&
    !branch.endsWith(".") &&
    branch
      .split("/")
      .every((part) => part !== "" && !part.startsWith(".") && !part.endsWith(".lock")) &&
    validObject(commit)
  );
}

function sourcePinRefusal(base: BranchPin, source: BranchPin) {
  if (!validPin(source) || source.commit.length !== base.commit.length) return "invalid-source";
  if (source.branch === base.branch) return "duplicate-source";
  return undefined;
}

/** Shared by an explicit ordered review and the Board's idle conflict check. */
export function branchIntegrationSourceRefusal(
  base: BranchPin,
  source: BranchPin,
  worktree: BranchIntegrationSourceObservation["worktree"],
) {
  if (!validPin(base)) return "invalid-base";
  const invalid = sourcePinRefusal(base, source);
  if (invalid) return invalid;
  return worktreeRefusal(source, worktree);
}

function worktreeRefusal(
  source: BranchPin,
  worktree: BranchIntegrationSourceObservation["worktree"],
) {
  if (worktree === undefined) return "worktree-unavailable";
  const { head, status } = worktree;
  if (head.kind !== "branch" || head.name !== source.branch || head.oid !== source.commit)
    return "worktree-moved";
  if (status.length !== 0) return "source-dirty";
  return undefined;
}

function selectionRefusal({ base, acceptanceCriteria, sources }: BranchIntegrationReview) {
  if (sources.length < 2 || sources.length > 6) return refuse("source-count");
  if (!acceptanceCriteria.trim()) return refuse("missing-criteria");
  if (!validPin(base)) return refuse("invalid-base");
  for (const [index, source] of sources.entries()) {
    if (!source) return refuse("source-unavailable", index + 1);
    const invalid = sourcePinRefusal(base, source);
    if (invalid) return refuse(invalid, index + 1);
    if (
      sources
        .slice(0, index)
        .some(
          (prior) =>
            prior.threadId === source.threadId ||
            prior.branch === source.branch ||
            prior.checkoutId === source.checkoutId,
        )
    )
      return refuse("duplicate-source", index + 1);
  }
  return undefined;
}

/** A ready selection has clean, current pins. Git must still simulate the whole order. */
export function preflightBranchIntegration(
  reviewed: BranchIntegrationReview,
  current: BranchIntegrationFacts,
): BranchIntegrationPreflight {
  const { projectId, bindingRevisionId, repositoryId, base, acceptanceCriteria, sources } =
    reviewed;
  const invalid = selectionRefusal(reviewed);
  if (invalid) return invalid;
  if (!sameScope(reviewed, current)) return refuse("scope-changed");
  if (
    current.acceptanceCriteria !== acceptanceCriteria ||
    current.sources.length !== sources.length
  ) {
    return refuse("selection-changed");
  }
  if (current.base === undefined) return refuse("base-unavailable");
  if (base.branch !== current.base.branch || base.commit !== current.base.commit) {
    return refuse("base-moved");
  }

  const ordered: IntegrationSource[] = [];
  for (const [index, source] of sources.entries()) {
    const step = index + 1;
    const { branch, commit, threadId, checkoutId } = source;
    const live = current.sources[index];
    if (live === undefined) return refuse("source-unavailable", step);
    if (!sameScope(reviewed, live)) return refuse("scope-changed", step);
    if (threadId !== live.threadId || checkoutId !== live.checkoutId || branch !== live.branch) {
      return refuse("selection-changed", step);
    }
    if (commit !== live.commit) return refuse("source-moved", step);
    const refusal = worktreeRefusal(source, live.worktree);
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

type OrderedSources = Extract<CodeBranchPreview, { kind: "preview" }>["sources"];

/** Git reports all selected ancestors, even those selected after their descendants. */
function orderRefusal(base: BranchPin, sources: OrderedSources) {
  const inBase = new Set([base.commit]);
  const included = new Set<string>();
  const commitAt = (step: number) => sources[step - 1]?.commit;
  for (const [index, source] of sources.entries()) {
    const { commit, state, dependsOn } = source;
    const invalid = refuse("invalid-order", index + 1);
    if ((included.has(commit) || inBase.has(commit)) && state !== "included") return invalid;
    // An included commit that no earlier step brought in was already in the base.
    // Git excludes it and its ancestors from the selected dependencies.
    if (state === "included" && !included.has(commit)) {
      if (dependsOn.length) return invalid;
      inBase.add(commit);
      continue;
    }
    // Branches at the same commit must name the same ancestors, each exactly once.
    const ancestors = new Set(dependsOn.map(commitAt));
    if (ancestors.size !== dependsOn.length) return invalid;
    const missingAncestor = (step: number) => !ancestors.has(commitAt(step));
    const prior = sources.slice(0, index).find((pin) => pin.commit === commit)?.dependsOn;
    if (prior && (prior.length !== ancestors.size || prior.some(missingAncestor))) return invalid;
    for (const step of dependsOn) {
      const ancestor = sources[step - 1];
      if (
        !ancestor ||
        ancestor.commit === commit ||
        inBase.has(ancestor.commit) ||
        (step > index + 1 && ancestor.state !== "included") ||
        // Transitive ancestry also rules out cycles, since a commit cannot depend on itself.
        ancestor.dependsOn.some(missingAncestor)
      )
        return invalid;
      included.add(ancestor.commit);
    }
    included.add(commit);
  }
  return undefined;
}

export type BranchIntegrationStep = Pick<OrderedSources[number], "commit" | "dependsOn"> &
  ({ readonly state: "included" } | { readonly state: "clean"; readonly tree: string });

type ReviewedTree =
  | {
      readonly kind: "simulated";
      /** The previous result, or undefined when starting at the pinned base. */
      readonly previousTree: string | undefined;
      readonly tree: string;
    }
  | {
      readonly kind: "resolution";
      readonly revision: CodeDigest;
      readonly tree: string;
      readonly parent: string;
      readonly attempt: number;
    };

/** The public preview alone cannot establish the expected result of a merge. */
export type BranchIntegrationRecheck =
  | Extract<CodeBranchPreview, { kind: "refused" }>
  | {
      readonly kind: "checked";
      readonly preview: Extract<CodeBranchPreview, { kind: "preview" }>;
      readonly trees: ReadonlyMap<ThreadId, ReviewedTree>;
      /** Every source, including ancestors. Only existing worktrees have no managed receipt. */
      readonly sourceReceipts: ReadonlyMap<CodeCheckoutId, WorktreeReceiptId | null>;
    };

/** Match each simulated step to its pin. The temporary trees stay on the host. */
export function reviewBranchIntegrationOrder(
  selection: Extract<BranchIntegrationPreflight, { kind: "ready" }>,
  steps: ReadonlyArray<BranchIntegrationStep>,
) {
  if (steps.length !== selection.sources.length) return refuse("invalid-order");
  const sources: Array<OrderedSources[number]> = [];
  const trees = new Map<ThreadId, ReviewedTree>();
  let previousTree: string | undefined;
  for (const [index, source] of selection.sources.entries()) {
    const step = steps[index];
    if (
      !step ||
      step.commit !== source.commit ||
      !Array.isArray(step.dependsOn) ||
      (step.state === "clean"
        ? !step.tree || !validObject(step.tree, selection.base.commit.length)
        : step.state !== "included" || "tree" in step)
    )
      return refuse("invalid-order", index + 1);
    sources.push({ ...source, state: step.state, dependsOn: step.dependsOn });
    if (step.state === "clean") {
      trees.set(source.threadId, { kind: "simulated", previousTree, tree: step.tree });
      previousTree = step.tree;
    }
  }
  return orderRefusal(selection.base, sources) ?? { kind: "checked" as const, sources, trees };
}

type IntegrationObservation = {
  readonly threadId: ThreadId;
} & (
  | { readonly kind: "included" | "conflict" | "uncertain" }
  | {
      readonly kind: "merged";
      readonly commit: string;
      readonly parents: ReadonlyArray<string>;
      readonly tree: string;
      readonly attempt: number;
      readonly check:
        | undefined
        | {
            readonly attempt: number;
            readonly commit: string;
            readonly revision: CodeDigest;
            readonly result: "passed" | "failed" | "interrupted";
          };
    }
);

/** In-memory evidence for rehearsing recovery. No run, dispatch or persistence contract. */
export interface BranchIntegrationProgress {
  readonly revision: CodeDigest;
  readonly destination: {
    readonly checkoutId: CodeCheckoutId;
    readonly receiptId: WorktreeReceiptId;
    readonly branch: string;
  };
  readonly checkout: CodeCheckoutIdentity | undefined;
  readonly clean: boolean;
  readonly control: "active" | "paused" | "cancelled";
  readonly steps: ReadonlyArray<IntegrationObservation>;
}

/** Retained by the host for the original review, independently of recovered progress. */
type ExpectedDestination = IntegrationScope &
  BranchIntegrationProgress["destination"] & { readonly revision: CodeDigest };

export type BranchIntegrationAssessment =
  | { readonly kind: "refused"; readonly reason: "selection" | "destination" }
  | { readonly kind: "refused"; readonly reason: "evidence"; readonly step: number }
  | { readonly kind: "held"; readonly reason: "paused" | "cancelled" }
  | {
      readonly kind: "held";
      readonly reason: "conflict" | "uncertain" | "failed" | "interrupted" | "unchecked";
      readonly step: number;
      readonly head: string;
    }
  | { readonly kind: "remaining"; readonly step: number; readonly head: string }
  | { readonly kind: "verified" | "unchanged"; readonly head: string };

function validSourceReceipts({
  preview,
  sourceReceipts,
}: Extract<BranchIntegrationRecheck, { kind: "checked" }>) {
  if (sourceReceipts?.size !== preview.sources.length) return false;
  const seen = new Set<WorktreeReceiptId>();
  for (const { checkoutId } of preview.sources) {
    const receipt = sourceReceipts.get(checkoutId);
    if (receipt === null) continue;
    if (!receipt || seen.has(receipt)) return false;
    seen.add(receipt);
  }
  return true;
}

/** A resolution can invalidate later simulations even when all source pins still match. */
function validTreeChain({
  preview,
  trees,
}: Extract<BranchIntegrationRecheck, { kind: "checked" }>) {
  if (trees?.size !== preview.sources.filter((source) => source.state === "clean").length)
    return false;
  let previousTree: string | undefined;
  let seenResolution = false;
  for (const source of preview.sources) {
    const result = trees.get(source.threadId);
    if (source.state === "included") {
      if (result) return false;
      continue;
    }
    if (
      !result ||
      (result.kind !== "simulated" && result.kind !== "resolution") ||
      !validObject(result.tree, preview.base.commit.length)
    )
      return false;
    if (result.kind === "simulated" && result.previousTree !== previousTree) return false;
    if (result.kind === "resolution") {
      if (
        seenResolution ||
        result.revision !== preview.revision ||
        !Number.isSafeInteger(result.attempt) ||
        result.attempt < 1
      )
        return false;
      seenResolution = true;
    }
    previousTree = result.tree;
  }
  return true;
}

/**
 * Reconstruct a contiguous prefix from a fresh host Board recheck and observed
 * results. A missing reply is uncertain, never a reason to repeat the operation.
 * No result grants permission to act.
 */
export function assessBranchIntegrationProgress(
  recheck: BranchIntegrationRecheck,
  progress: BranchIntegrationProgress,
  expectedDestination: ExpectedDestination | undefined,
): BranchIntegrationAssessment {
  if (recheck.kind !== "checked") return { kind: "refused", reason: "selection" };
  const { preview: current, trees, sourceReceipts } = recheck;
  const { revision, destination, checkout, control, steps } = progress;
  if (
    current.revision !== revision ||
    selectionRefusal(current) ||
    !validSourceReceipts(recheck) ||
    orderRefusal(current.base, current.sources) ||
    !validTreeChain(recheck)
  ) {
    return { kind: "refused", reason: "selection" };
  }
  if (control !== "active") return { kind: "held", reason: control };
  const { base, sources } = current;
  if (
    !expectedDestination ||
    expectedDestination.revision !== current.revision ||
    !sameScope(expectedDestination, current) ||
    !destination?.checkoutId ||
    !destination.receiptId ||
    destination.checkoutId !== expectedDestination.checkoutId ||
    destination.receiptId !== expectedDestination.receiptId ||
    destination.branch !== expectedDestination.branch ||
    checkout?.kind !== "managed-worktree" ||
    checkout.availability !== "available" ||
    checkout.id !== destination.checkoutId ||
    checkout.ownershipReceiptId !== destination.receiptId ||
    checkout.repositoryId !== current.repositoryId ||
    checkout.head?.kind !== "branch" ||
    checkout.head.name !== destination.branch ||
    !validPin({ branch: destination.branch, commit: checkout.head.oid }) ||
    destination.branch === base.branch ||
    sources.some(
      (source) =>
        source.checkoutId === checkout.id ||
        source.branch === destination.branch ||
        sourceReceipts.get(source.checkoutId) === destination.receiptId,
    )
  ) {
    return { kind: "refused", reason: "destination" };
  }

  let head = base.commit;
  const seen = new Set([head, ...sources.map((source) => source.commit)]);
  for (const [index, observation] of steps.entries()) {
    const step = index + 1;
    const invalid = { kind: "refused", reason: "evidence", step } as const;
    const source = sources[index];
    if (!source || source.threadId !== observation?.threadId) return invalid;
    if (source.state === "included") {
      // Skipping a separate merge here could also skip its interrupted check.
      if (
        observation.kind !== "included" ||
        "commit" in observation ||
        "parents" in observation ||
        "tree" in observation ||
        "attempt" in observation ||
        "check" in observation
      )
        return invalid;
      continue;
    }
    if (observation.kind !== "merged") {
      if (observation.kind !== "conflict" && observation.kind !== "uncertain") return invalid;
      if (step !== steps.length || checkout.head.oid !== head) return invalid;
      return { kind: "held", reason: observation.kind, step, head };
    }
    const { parents, commit, tree, check, attempt } = observation;
    const expected = trees.get(source.threadId);
    if (
      !Array.isArray(parents) ||
      parents.length !== 2 ||
      parents[0] !== head ||
      parents[1] !== source.commit ||
      seen.has(commit) ||
      !validObject(commit, base.commit.length) ||
      !expected ||
      tree !== expected.tree ||
      (expected.kind === "resolution" &&
        (expected.parent !== head || expected.attempt !== attempt)) ||
      !Number.isSafeInteger(attempt) ||
      attempt < 1 ||
      (check &&
        (check.attempt !== attempt || check.commit !== commit || check.revision !== revision))
    )
      return invalid;
    head = commit;
    seen.add(head);
    if (check?.result !== "passed") {
      if (step !== steps.length || checkout.head.oid !== head) return invalid;
      return { kind: "held", reason: check?.result ?? "unchecked", step, head };
    }
  }
  if (!progress.clean || checkout.head.oid !== head) {
    return { kind: "refused", reason: "destination" };
  }
  if (steps.length < sources.length) {
    // After a restart only the first outstanding merge has a known parent.
    // An included source leaves that parent unchanged.
    let parent: string | undefined = head;
    for (const source of sources.slice(steps.length)) {
      if (source.state === "included") continue;
      const expected = trees.get(source.threadId);
      if (expected?.kind === "resolution" && (!parent || expected.parent !== parent))
        return { kind: "refused", reason: "selection" };
      parent = undefined;
    }
    return { kind: "remaining", step: steps.length + 1, head };
  }
  return { kind: head === base.commit ? "unchanged" : "verified", head };
}
