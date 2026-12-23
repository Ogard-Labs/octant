import { createHash } from "node:crypto";
import type { CodeCheckoutIdentity, CodeThread, WindowId } from "@octant/contracts";
import type {
  CodeBranchPreview,
  CodeBranchPreviewQuery,
} from "@octant/contracts/code-branch-preview";
import {
  preflightBranchIntegration,
  type BranchIntegrationSourceObservation,
} from "@octant/domain";
import type { CodeFileRootResolution } from "./codeService";
import type { GitObservationPort } from "./gitObservationPort";

type Root = Pick<CodeFileRootResolution, "rootPath" | "rootIdentity" | "current">;

export interface BoardBranchAccess {
  readonly windowId: WindowId;
  readonly signal: AbortSignal;
  readonly current: () => boolean;
  readonly canAccessProject: () => boolean;
  readonly listed: () => Promise<ReadonlyArray<CodeThread>>;
  readonly currentThread: (thread: CodeThread) => boolean;
  readonly checkout: (thread: CodeThread) => CodeCheckoutIdentity | undefined;
  readonly resolve: (
    thread: CodeThread,
    checkout: CodeCheckoutIdentity,
  ) => Promise<Root | undefined>;
  readonly git: Pick<GitObservationPort, "observeIntegrationSource" | "previewBranchOrder">;
}

function refused(message: string, step?: number): Extract<CodeBranchPreview, { kind: "refused" }> {
  return step === undefined
    ? { kind: "refused", message }
    : { kind: "refused", step, message: `Source ${step} — ${message}` };
}

const unavailable =
  "This selection is no longer available. Refresh the Board and select the branches again.";

export function boardBranchEntry(
  projectId: CodeThread["projectId"],
  source: CodeBranchPreviewQuery["sources"][number],
  thread: CodeThread | undefined,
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

export function boardBranchCurrent(
  { thread, checkout }: { readonly thread: CodeThread; readonly checkout: CodeCheckoutIdentity },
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
  const { projectId, baseBranch, sources, acceptanceCriteria } = query;
  const { git, signal } = access;
  if (!access.current() || signal.aborted) return refused(unavailable);
  if (!access.canAccessProject())
    return refused(
      "Open this Project in a pane in this window, then return to the Board to preview its branches.",
    );
  const listed = new Map((await access.listed()).map((thread) => [thread.id, thread]));
  if (!access.current() || !access.canAccessProject() || signal.aborted)
    return refused(unavailable);
  const entries: Array<{
    readonly thread: CodeThread;
    readonly checkout: CodeCheckoutIdentity;
    readonly branch: string;
  }> = [];
  for (const [index, source] of sources.entries()) {
    const entry = boardBranchEntry(projectId, source, listed.get(source.threadId), access);
    if (!entry) return refused(unavailable, index + 1);
    const { thread } = entry;
    const first = entries[0]?.thread;
    if (
      first &&
      (first.bindingRevisionId !== thread.bindingRevisionId ||
        first.repositoryId !== thread.repositoryId)
    ) {
      return refused("Choose branches in one repository and Project binding.", index + 1);
    }
    if (
      source.branch === baseBranch ||
      entries.some(
        (entry) => entry.branch === source.branch || entry.checkout.id === source.checkoutId,
      )
    ) {
      return refused(
        "Choose distinct source branches and worktrees, separate from the base.",
        index + 1,
      );
    }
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
    roots.every((root) => root.current?.() !== false) &&
    entries.every((entry) => boardBranchCurrent(entry, access));
  for (const { thread, checkout } of entries) {
    if (!current()) return refused(unavailable);
    const root = await access.resolve(thread, checkout);
    if (
      !root ||
      roots.some(
        (other) =>
          other.rootPath === root.rootPath ||
          (other.rootIdentity.device === root.rootIdentity.device &&
            other.rootIdentity.inode === root.rootIdentity.inode),
      )
    )
      return refused(unavailable, roots.length + 1);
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
      if (!observed)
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
  if (review.kind === "refused")
    return {
      kind: "refused",
      message: review.message,
      ...(review.step === undefined ? {} : { step: review.step }),
    };
  // A checksum identifies a snapshot within this caller's scope. It grants no rights.
  const revision = createHash("sha256")
    .update(
      JSON.stringify([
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
          checkout.kind === "managed-worktree" ? checkout.ownershipReceiptId : null,
        ]),
      ]),
    )
    .digest("hex");
  if (query.expectedRevision !== undefined && query.expectedRevision !== revision) {
    return refused(
      "The reviewed selection or a commit changed. Preview the current branches again.",
    );
  }
  const ordered = await git.previewBranchOrder(
    root.rootPath,
    review.base.commit,
    review.sources.map((source) => source.commit),
    signal,
  );
  if (!current()) return refused(unavailable);
  if (!ordered) return refused("Git could not verify the branch order and shared history.");
  const latest = await observe();
  if (latest.kind !== "observed") return latest;
  const checked = preflightBranchIntegration(review, latest);
  if (checked.kind === "refused")
    return {
      kind: "refused",
      message: checked.message,
      ...(checked.step === undefined ? {} : { step: checked.step }),
    };
  const stillListed = new Set((await access.listed()).map((thread) => thread.id));
  if (!current() || checked.sources.some((source) => !stillListed.has(source.threadId)))
    return refused(unavailable);
  if (ordered.kind === "conflict")
    return refused("This branch conflicts with the base or an earlier source.", ordered.step);
  if (ordered.steps.length !== checked.sources.length) return refused(unavailable);
  return {
    kind: "preview",
    revision,
    ...scope,
    base: checked.base,
    acceptanceCriteria,
    sources: checked.sources.flatMap((source, index) => {
      const step = ordered.steps[index];
      return step ? [{ ...source, ...step }] : [];
    }),
  };
}
