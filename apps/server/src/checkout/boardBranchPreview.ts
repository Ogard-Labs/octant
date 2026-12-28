import { createHash } from "node:crypto";
import type {
  CodeCheckoutId,
  CodeCheckoutIdentity,
  ThreadWithCheckout,
  WindowId,
  WorktreeReceiptId,
  ThreadId,
} from "@octant/contracts";
import type {
  CodeBranchPreview,
  CodeBranchPreviewQuery,
} from "@octant/contracts/code-branch-preview";
import {
  preflightBranchIntegration,
  reviewBranchIntegrationOrder,
  type BranchIntegrationPreflight,
  type BranchIntegrationRecheck,
  type BranchIntegrationSourceObservation,
} from "@octant/domain";
import type { CodeFileRootResolution } from "./checkoutThreadService";
import type { GitConflictResolution, GitObservationPort } from "./gitObservationPort";

type Root = Pick<CodeFileRootResolution, "rootPath" | "rootIdentity" | "current">;

export interface BoardBranchAccess {
  readonly windowId: WindowId;
  readonly signal: AbortSignal;
  readonly current: () => boolean;
  readonly canAccessProject: () => boolean;
  readonly listed: () => Promise<ReadonlyArray<ThreadWithCheckout>>;
  readonly currentThread: (thread: ThreadWithCheckout) => boolean;
  readonly checkout: (thread: ThreadWithCheckout) => CodeCheckoutIdentity | undefined;
  readonly resolve: (
    thread: ThreadWithCheckout,
    checkout: CodeCheckoutIdentity,
  ) => Promise<Root | undefined>;
  readonly git: Pick<GitObservationPort, "observeIntegrationSource" | "previewBranchOrder">;
}

function refused(message: string, step?: number): Extract<CodeBranchPreview, { kind: "refused" }> {
  return { kind: "refused", message, ...(step === undefined ? {} : { step }) };
}

const unavailable = "This selection is no longer available. Choose the branches again.";
/** Said of one source, whose thread the dialog names before it. */
const sourceUnavailable =
  "This branch is no longer available to combine. Its thread is busy or settled, or its checkout changed.";

function reviewRefusal({
  message,
  step,
}: Extract<BranchIntegrationPreflight, { kind: "refused" }>) {
  return { kind: "refused" as const, message, ...(step === undefined ? {} : { step }) };
}

// The opaque revision holds two non-authorizing checksums. Check the selection
// before asking Git to simulate it, then check the exact result of that simulation.
function checksum(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 32);
}

export function boardBranchEntry(
  projectId: ThreadWithCheckout["projectId"],
  source: CodeBranchPreviewQuery["sources"][number],
  thread: ThreadWithCheckout | undefined,
  access: BoardBranchAccess,
) {
  if (
    !thread ||
    thread.projectId !== projectId ||
    thread.checkoutId !== source.checkoutId ||
    thread.lifecycle !== "active" ||
    thread.completedAt ||
    thread.markedDoneAt ||
    thread.snooze ||
    thread.linkedCheckouts ||
    thread.coordinator ||
    !access.currentThread(thread)
  )
    return undefined;
  const checkout = access.checkout(thread);
  if (
    !checkout ||
    checkout.id !== thread.checkoutId ||
    checkout.repositoryId !== thread.repositoryId ||
    checkout.availability !== "available" ||
    checkout.kind === "plain-folder" ||
    checkout.kind === "remote-root" ||
    checkout.head.kind !== "branch" ||
    checkout.head.name !== source.branch
  )
    return undefined;
  return { thread, checkout, branch: source.branch };
}

export type BoardBranchEntry = NonNullable<ReturnType<typeof boardBranchEntry>>;

/** An idle thread ID can survive a change to its checkout, scope or delivery target. */
export function boardBranchStillListed(
  { thread, checkout, branch }: BoardBranchEntry,
  listed: ReadonlyMap<ThreadId, ThreadWithCheckout>,
  access: BoardBranchAccess,
) {
  const source = { threadId: thread.id, checkoutId: checkout.id, branch };
  const live = boardBranchEntry(thread.projectId, source, listed.get(thread.id), access)?.thread;
  return (
    live?.version === thread.version &&
    live.executionPolicy === thread.executionPolicy &&
    live.bindingRevisionId === thread.bindingRevisionId &&
    live.repositoryId === thread.repositoryId &&
    live.deliveryTarget.proposedBaseBranch === thread.deliveryTarget.proposedBaseBranch
  );
}

export function boardBranchCurrent(
  {
    thread,
    checkout,
  }: { readonly thread: ThreadWithCheckout; readonly checkout: CodeCheckoutIdentity },
  access: BoardBranchAccess,
) {
  if (!access.currentThread(thread)) return false;
  const live = access.checkout(thread);
  return (
    live?.id === checkout.id &&
    live.kind === checkout.kind &&
    live.repositoryId === checkout.repositoryId &&
    live.availability === "available" &&
    live.head.kind === "branch" &&
    checkout.head.kind === "branch" &&
    live.head.name === checkout.head.name &&
    live.head.oid === checkout.head.oid &&
    (live.kind !== "managed-worktree" ||
      (checkout.kind === "managed-worktree" &&
        live.ownershipReceiptId === checkout.ownershipReceiptId))
  );
}

/** Board cards supply choices only. Check access to the whole set before probing any checkout. */
export async function previewBoardBranches(
  query: CodeBranchPreviewQuery,
  access: BoardBranchAccess,
): Promise<CodeBranchPreview> {
  const result = await reviewBoardBranches(query, access);
  return result.kind === "checked" ? result.preview : result;
}

/** An offline review choice. Neither the Board query nor merge evidence supplies it. */
interface ResolutionReview {
  readonly threadId: ThreadId;
  readonly parent: string;
  readonly attempt: number;
  readonly favor: GitConflictResolution["favor"];
}

/** Keep verified trees and ownership evidence on the host, outside the Board response. */
export async function reviewBoardBranches(
  query: CodeBranchPreviewQuery,
  access: BoardBranchAccess,
  choice?: ResolutionReview,
): Promise<BranchIntegrationRecheck> {
  const { projectId, baseBranch, sources, acceptanceCriteria } = query;
  const resolution = choice && { ...choice };
  const { git, signal } = access;
  if (!access.current() || signal.aborted) return refused(unavailable);
  if (!access.canAccessProject())
    return refused(
      "Open this Project in a pane in this window, then return to the Board to preview its branches.",
    );
  const listed = new Map((await access.listed()).map((thread) => [thread.id, thread]));
  if (!access.current() || !access.canAccessProject() || signal.aborted)
    return refused(unavailable);
  const entries: BoardBranchEntry[] = [];
  const sourceReceipts = new Map<CodeCheckoutId, WorktreeReceiptId | null>();
  for (const [index, source] of sources.entries()) {
    const entry = boardBranchEntry(projectId, source, listed.get(source.threadId), access);
    if (!entry) return refused(sourceUnavailable, index + 1);
    const { thread, checkout } = entry;
    const first = entries[0]?.thread;
    if (
      first &&
      (first.bindingRevisionId !== thread.bindingRevisionId ||
        first.repositoryId !== thread.repositoryId)
    ) {
      return refused("Choose branches in one repository and Project binding.", index + 1);
    }
    const receipt = checkout.kind === "managed-worktree" ? checkout.ownershipReceiptId : null;
    if (
      source.branch === baseBranch ||
      sourceReceipts.has(checkout.id) ||
      (checkout.kind === "managed-worktree" &&
        (!receipt || [...sourceReceipts.values()].includes(receipt))) ||
      entries.some((prior) => prior.branch === source.branch)
    ) {
      return refused(
        "Choose distinct source branches and worktrees, separate from the base.",
        index + 1,
      );
    }
    sourceReceipts.set(checkout.id, receipt);
    entries.push(entry);
  }
  const first = entries[0]?.thread;
  if (!first || entries.length < 2 || entries.length > 6)
    return refused("Choose two to six branches.");
  const scope = {
    projectId,
    repositoryId: first.repositoryId,
    bindingRevisionId: first.bindingRevisionId,
  };
  const roots: Root[] = [];
  const current = () =>
    !signal.aborted &&
    access.current() &&
    access.canAccessProject() &&
    roots.every((root) => root.current?.() === true) &&
    entries.every((entry) => boardBranchCurrent(entry, access));
  for (const { thread, checkout } of entries) {
    if (!current()) return refused(unavailable);
    const root = await access.resolve(thread, checkout);
    if (
      !root?.current ||
      roots.some(
        (other) =>
          other.rootPath === root.rootPath ||
          (other.rootIdentity.device === root.rootIdentity.device &&
            other.rootIdentity.inode === root.rootIdentity.inode),
      )
    )
      return refused(sourceUnavailable, roots.length + 1);
    roots.push(root);
  }

  let commonDirectory: string | undefined;
  async function observe() {
    const observations: BranchIntegrationSourceObservation[] = [];
    let base: string | undefined;
    for (const [index, { thread, checkout, branch }] of entries.entries()) {
      const root = roots[index];
      if (!root || !current()) return refused(unavailable);
      const observed = await git.observeIntegrationSource(
        root.rootPath,
        baseBranch,
        branch,
        signal,
      );
      if (!current()) return refused(unavailable);
      if (!observed?.commonDirectory)
        return refused("Git could not verify this worktree and its status.", index + 1);
      if (!observed.base) return refused("The local base branch could not be resolved.");
      if (!observed.commit) return refused("The source branch could not be resolved.", index + 1);
      base ??= observed.base;
      commonDirectory ??= observed.commonDirectory;
      if (observed.commonDirectory !== commonDirectory || base !== observed.base)
        return refused("The repository or base changed. Review the branches again.", index + 1);
      observations.push({
        ...scope,
        threadId: thread.id,
        checkoutId: checkout.id,
        branch,
        commit: observed.commit,
        worktree: observed.worktree,
      });
    }
    if (!base) return refused(unavailable);
    return {
      kind: "observed" as const,
      ...scope,
      base: { branch: baseBranch, commit: base },
      sources: observations,
      acceptanceCriteria,
    };
  }

  const facts = await observe();
  const root = roots[0];
  if (facts.kind !== "observed") return facts;
  if (!root || !current()) return refused(unavailable);
  const review = preflightBranchIntegration(facts, facts);
  if (review.kind === "refused") return reviewRefusal(review);
  const resolutionStep =
    review.sources.findIndex((source) => source.threadId === resolution?.threadId) + 1;
  if (
    resolution &&
    (!resolutionStep ||
      (resolution.favor !== "ours" && resolution.favor !== "theirs") ||
      !Number.isSafeInteger(resolution.attempt) ||
      resolution.attempt < 1 ||
      typeof resolution.parent !== "string" ||
      resolution.parent.length !== review.base.commit.length ||
      !/^[a-f0-9]+$/.test(resolution.parent) ||
      /^0+$/.test(resolution.parent))
  )
    return refused("Review the conflict and its parent again.");
  const selection = checksum([
    access.windowId,
    review,
    commonDirectory,
    entries.map(({ thread, checkout }, index) => [
      thread.version,
      thread.executionPolicy,
      roots[index]?.rootPath,
      roots[index]?.rootIdentity.device,
      roots[index]?.rootIdentity.inode,
      checkout.kind,
      sourceReceipts.get(checkout.id),
    ]),
    ...(resolution
      ? [[resolutionStep, resolution.parent, resolution.attempt, resolution.favor]]
      : []),
  ]);
  if (query.expectedRevision !== undefined && !query.expectedRevision.startsWith(selection)) {
    return refused(
      "The reviewed selection or a commit changed. Preview the current branches again.",
    );
  }
  const ordered = await git.previewBranchOrder(
    root.rootPath,
    review.base.commit,
    review.sources.map((source) => source.commit),
    signal,
    ...(resolution ? [{ step: resolutionStep, favor: resolution.favor }] : []),
  );
  if (!current()) return refused(unavailable);
  if (!ordered || (ordered.kind === "conflict" && !review.sources[ordered.step - 1]))
    return refused("Git could not verify the branch order and shared history.");
  const latest = await observe();
  if (latest.kind !== "observed") return latest;
  const checked = preflightBranchIntegration(review, latest);
  if (checked.kind === "refused") return reviewRefusal(checked);
  const stillListed = new Map((await access.listed()).map((thread) => [thread.id, thread]));
  if (!current()) return refused(unavailable);
  for (const [index, entry] of entries.entries()) {
    if (!boardBranchStillListed(entry, stillListed, access))
      return refused(sourceUnavailable, index + 1);
  }
  if (ordered.kind === "conflict")
    return refused(
      "This branch conflicts with the base branch or with one before it in the order.",
      ordered.step,
    );
  if (
    resolution
      ? ordered.kind !== "resolved" ||
        ordered.resolution?.step !== resolutionStep ||
        ordered.resolution.favor !== resolution.favor
      : ordered.kind !== "checked"
  )
    return refused("Git could not confirm the reviewed conflict.");
  const plan = reviewBranchIntegrationOrder(checked, ordered.steps);
  if (plan.kind === "refused") return reviewRefusal(plan);
  const revision =
    selection +
    checksum([
      selection,
      ordered.steps.map((step) => [
        step.commit,
        step.state,
        step.dependsOn,
        step.state === "clean" ? step.tree : null,
      ]),
    ]);
  if (query.expectedRevision !== undefined && query.expectedRevision !== revision)
    return refused("The simulated branch order changed. Preview the current branches again.");
  const trees = new Map(plan.trees);
  if (resolution) {
    const result = trees.get(resolution.threadId);
    if (!result) return refused("Git could not verify the resolved tree.", resolutionStep);
    trees.set(resolution.threadId, {
      kind: "resolution",
      revision,
      tree: result.tree,
      parent: resolution.parent,
      attempt: resolution.attempt,
    });
  }
  return {
    kind: "checked",
    trees,
    sourceReceipts,
    preview: {
      kind: "preview",
      revision,
      ...scope,
      base: checked.base,
      acceptanceCriteria,
      sources: plan.sources,
    },
  };
}
