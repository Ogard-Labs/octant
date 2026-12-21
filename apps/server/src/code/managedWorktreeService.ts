import type { ChildWorktreeSnapshotData } from "@octant/contracts";
import type { CodeWorktreeIgnoredFilesPolicy } from "@octant/contracts/code";
import { branchNameTaken } from "@octant/domain/code-worktree-naming";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import type {
  BindingRevisionId,
  CodeCheckoutId,
  CodeRepositoryId,
  CodeThreadId,
  ManagedRootGrantId,
  ProjectId,
  ProjectAction,
  WindowId,
} from "@octant/contracts";
import {
  ManagedRootGrantError,
  type ManagedRootGrant,
  type ManagedRootParent,
  type ManagedRootGrantStore,
} from "./managedRootGrantStore";
import {
  isImportedReceipt,
  type CreateManagedWorktreeReceiptInput,
  type ManagedWorktreeReceipt,
  type ManagedWorktreeReceiptLookup,
  type ManagedWorktreeReceiptState,
  type ManagedWorktreeSourceProvenance,
} from "./managedWorktreeReceiptStore";
import { forReceipt } from "./boundedGit";
import { recognizedManagedWorktreeCheckoutId } from "./managedCodeThreadCreation";
import { managedWorktreeHostScope } from "./managedWorktreeHostScope";
import type { DependencyCloneInput } from "./worktreeDependencyClones";
import type { RepositoryIdentityObservation } from "./repositoryIdentity";

export type ManagedWorktreeRefObservation =
  | Readonly<{ status: "resolved"; oid: string }>
  | Readonly<{ status: "missing" | "ambiguous" | "failed" }>;

export interface ManagedWorktreeRepositoryPort {
  observe(
    root: string,
    signal: AbortSignal,
    scope?: "selected-root",
  ): Promise<RepositoryIdentityObservation>;
}

export interface ManagedWorktreeFileSystemPort {
  observeParent(
    path: string,
    signal: AbortSignal,
  ): Promise<
    | Readonly<{ status: "available"; parent: ManagedRootParent }>
    | Readonly<{ status: "unavailable" | "failed" }>
  >;
  /**
   * Ensures a host-configured custom worktree parent directory exists when its
   * mount/parent is available. Refuses unmounted external drives and invalid
   * targets (roots, symlinks, files) as `"unavailable"`.
   */
  ensureParentDirectory?(
    path: string,
    signal: AbortSignal,
  ): Promise<Readonly<{ status: "ready" | "unavailable" | "failed" }>>;
  pathExists(path: string, signal: AbortSignal): Promise<boolean>;
}

export interface ManagedWorktreeGitPort {
  resolveRef(
    repositoryRoot: string,
    refIntent: string,
    signal: AbortSignal,
  ): Promise<ManagedWorktreeRefObservation>;
  branchExists(repositoryRoot: string, branchIntent: string, signal: AbortSignal): Promise<boolean>;
  fetchRemote(
    repositoryRoot: string,
    remoteName: string,
    branchName: string,
    signal: AbortSignal,
  ): Promise<
    | Readonly<{ status: "fetched"; remoteHead: string }>
    | Readonly<{ status: "failed" | "interrupted" }>
  >;
  /**
   * Every name a new branch must not collide with, by the rule the composer
   * previews with: local branches, remote branches without the remote's name,
   * and tags. A port without it, or a read that failed or was cut short
   * (`truncated`), leaves only the exact local-branch check.
   */
  listBranchNames?(
    repositoryRoot: string,
    signal: AbortSignal,
  ): Promise<
    | Readonly<{ status: "observed"; names: ReadonlyArray<string>; truncated: boolean }>
    | Readonly<{ status: "failed" }>
  >;
  addWorktree(
    input: Readonly<{
      personalMove?: true;
      repositoryRoot: string;
      targetPath: string;
      branchIntent: string;
      startPoint: string;
    }>,
    signal: AbortSignal,
  ): Promise<Readonly<{ status: "created" | "rejected" }>>;
  isDirty(
    targetPath: string,
    signal: AbortSignal,
  ): Promise<
    | Readonly<{ status: "observed"; dirty: boolean }>
    | Readonly<{ status: "unavailable" | "failed" }>
  >;
  removeWorktree(
    input: Readonly<{
      repositoryRoot: string;
      targetPath: string;
      /** Discards uncommitted changes (`git worktree remove --force`); only a discarding cleanup sets it. */
      force?: boolean;
      /**
       * Also removes a worktree Git has locked (`--force --force`). Only the
       * discard of this host's own interrupted `git worktree add`, whose lock
       * reason is `initializing`, sets it, and only after the folder was proven
       * to hold nothing but the recorded commit's files.
       */
      overrideLock?: true;
    }>,
    signal: AbortSignal,
  ): Promise<Readonly<{ status: "removed" | "rejected" }>>;
  /**
   * Whether the worktree's commit is safe somewhere else: on a remote-tracking
   * branch (pushed) or on a local branch other than its own (merged). Only a
   * removal on archive or merged reclaim asks; a port without it delivers
   * nothing, so that removal is refused.
   */
  isDelivered?(
    input: Readonly<{
      targetPath: string;
      branch: string;
      /**
       * The commit the branch started from. With it, a branch that never moved
       * past it has no work of its own, so it is not delivered.
       */
      startPoint?: string;
    }>,
    signal: AbortSignal,
  ): Promise<Readonly<{ status: "observed"; delivered: boolean }> | Readonly<{ status: "failed" }>>;
  /**
   * Whether the worktree has zero commits beyond `startPoint`. Used by
   * unchanged-worktree cleanup and squash/rebase PR-merge verification.
   */
  isUnchanged?(
    input: Readonly<{ targetPath: string; startPoint: string }>,
    signal: AbortSignal,
  ): Promise<Readonly<{ status: "observed"; unchanged: boolean }> | Readonly<{ status: "failed" }>>;
  /**
   * Whether `commit` is equal to or an ancestor of `descendant` in `targetPath`.
   * Used to prove a worktree's HEAD is included in a squash/rebase-merged pull
   * request's recorded head commit without relying on mutable timestamps.
   */
  isCommitIncludedIn?(
    input: Readonly<{ targetPath: string; commit: string; descendant: string }>,
    signal: AbortSignal,
  ): Promise<Readonly<{ status: "observed"; included: boolean }> | Readonly<{ status: "failed" }>>;
  /**
   * Deletes one local branch by its exact name (`git branch -D`). Only a
   * discarding cleanup calls it; a port without it cannot discard.
   */
  deleteBranch?(
    input: Readonly<{ repositoryRoot: string; branch: string }>,
    signal: AbortSignal,
  ): Promise<Readonly<{ status: "deleted" | "rejected" }>>;
  /**
   * Whether the worktree holds anything a person could not get back from the
   * branch: untracked or ignored files. A port without it cannot tell, so a
   * restorable cleanup that needs it is refused.
   */
  hasUnrecoverableFiles?(
    targetPath: string,
    signal: AbortSignal,
  ): Promise<
    | Readonly<{ status: "observed"; found: boolean }>
    | Readonly<{ status: "unavailable" | "failed" }>
  >;
  /**
   * What makes a restorable cleanup unsafe even when status shows nothing:
   * files Git was told to ignore changes to, a sparse checkout, a submodule, or
   * an operation under way. A port without it cannot tell, so the cleanup is
   * refused.
   */
  findCleanupHazard?(
    targetPath: string,
    signal: AbortSignal,
  ): Promise<
    | Readonly<{ status: "observed"; hazard?: "hidden-edits" | "unsupported" }>
    | Readonly<{ status: "unavailable" | "failed" }>
  >;
  /** What a removal that stopped part way left behind; see `findCleanupHazard` for a port without it. */
  readRemovalDamage?(
    targetPath: string,
    signal: AbortSignal,
  ): Promise<
    | Readonly<{ status: "observed"; missingTrackedFiles: number; otherChanges: number }>
    | Readonly<{ status: "unavailable" | "failed" }>
  >;
  /**
   * Writes the `.git` file back into a folder a removal took it from, pointing
   * at the worktree's own admin directory in the repository, so Git lists the
   * folder as the worktree it was and its other contents show as ordinary
   * changes. It creates the file and nothing else; it rejects a folder that
   * has one, a link, or an admin directory it cannot name exactly.
   */
  relinkWorktree?(
    input: Readonly<{ commonDirectory: string; targetPath: string }>,
    signal: AbortSignal,
  ): Promise<Readonly<{ status: "linked" | "rejected" }>>;
  /**
   * Puts back the tracked files a removal that stopped part way took, from the
   * folder's own index, without replacing any file that exists. It deletes and
   * overwrites nothing.
   */
  restoreMissingFiles?(
    targetPath: string,
    signal: AbortSignal,
  ): Promise<
    Readonly<{ status: "observed"; files: number }> | Readonly<{ status: "unavailable" | "failed" }>
  >;
  /**
   * Whether every file in a folder is exactly the recorded commit's file at the
   * same path, so nothing in it can be a person's work. Reads the folder and the
   * commit's tree and runs nothing the repository configured; a folder with a
   * file the commit lacks or holds differently, or a shape it cannot compare
   * (a submodule, an unreadable file), does not match.
   */
  readFolderAgainstCommit?(
    input: Readonly<{ repositoryRoot: string; targetPath: string; head: string }>,
    signal: AbortSignal,
  ): Promise<
    | Readonly<{ status: "observed"; matches: boolean }>
    | Readonly<{ status: "unavailable" | "failed" }>
  >;
  /**
   * Whether a worktree Git says it just added is whole: its own index exists,
   * no `index.lock` is left, and status against its commit is clean. A restore
   * killed during the add can leave a folder Git lists without any of these.
   */
  inspectRestoredFolder?(
    targetPath: string,
    signal: AbortSignal,
  ): Promise<
    | Readonly<{ status: "observed"; whole: boolean }>
    | Readonly<{ status: "unavailable" | "failed" }>
  >;
  /** The commit one local branch points at, or none when it does not exist. */
  resolveBranchHead?(
    input: Readonly<{ repositoryRoot: string; branch: string }>,
    signal: AbortSignal,
  ): Promise<Readonly<{ status: "observed"; head?: string }> | Readonly<{ status: "failed" }>>;
  /** Checks out an existing local branch in a new worktree folder (`git worktree add <path> <branch>`). */
  restoreWorktree?(
    input: Readonly<{ repositoryRoot: string; targetPath: string; branch: string }>,
    signal: AbortSignal,
  ): Promise<Readonly<{ status: "created" | "rejected" }>>;
  /**
   * Lists initialized submodules inside a worktree so non-erase removals never
   * force-remove them and always name the submodule in their refusal.
   */
  listInitializedSubmodules?(
    targetPath: string,
    signal: AbortSignal,
  ): Promise<
    | Readonly<{ status: "observed"; submodules: ReadonlyArray<string> }>
    | Readonly<{ status: "failed" }>
  >;
  /**
   * Initializes committed submodules inside a ready worktree (non-recursive,
   * hooks disabled, file transport disabled).
   */
  initializeSubmodules?(
    targetPath: string,
    signal: AbortSignal,
  ): Promise<
    Readonly<{ status: "none" | "ready" }> | Readonly<{ status: "failed"; message: string }>
  >;
  /**
   * Drop the checkpoint anchors of a checkout that is gone. The anchors live in
   * the repository's shared ref store, not in the worktree, so removing the
   * worktree does not take them with it.
   */
  removeCheckpointRefs(
    input: Readonly<{ repositoryRoot: string; checkoutId: string }>,
    signal: AbortSignal,
  ): Promise<void>;
}

export interface ManagedWorktreeAuthorityPort {
  /**
   * Whether this host has any record of a Code thread under this id: it exists,
   * its history is journaled, or it was purged. Throws when that cannot be read.
   * A port without it cannot resume a half-finished creation rollback.
   */
  threadOnRecord?(threadId: string): boolean | Promise<boolean>;
  observeCleanupEligibility(
    input: Readonly<{
      repositoryId: string;
      threadId: string;
      checkoutId: string;
    }>,
    signal: AbortSignal,
  ): Promise<
    | Readonly<{
        status: "eligible";
        active: boolean;
        delivered: boolean;
        checkoutId: CodeCheckoutId;
        repositoryId: CodeRepositoryId;
      }>
    | Readonly<{ status: "unavailable" }>
  >;
}

export interface ManagedWorktreeReceiptPort {
  create(input: CreateManagedWorktreeReceiptInput): Promise<ManagedWorktreeReceipt>;
  load(receiptId: string): Promise<ManagedWorktreeReceipt | undefined>;
  findActive(input: ManagedWorktreeReceiptLookup): Promise<ManagedWorktreeReceipt | undefined>;
  transition(
    receiptId: string,
    state: ManagedWorktreeReceiptState,
  ): Promise<ManagedWorktreeReceipt>;
}

/**
 * What a discarding cleanup may remove: a throwaway worktree of a Benchmarks
 * Code cell and the one local branch that cell made. Both names are fixed by
 * the run and the cell, so nothing else can match.
 */
export const BENCHMARK_DISCARD_BRANCH = /^benchmark\/[a-f0-9]{8}\/[a-f0-9]{12}$/;

export type ManagedWorktreeRefusalReason =
  | "active-thread"
  | "branch-collision"
  | "cleanup-running"
  | "restore-running"
  | "files-missing"
  | "partial-folder"
  | "confirmation-required"
  | "dirty"
  | "git-refused"
  | "invalid-grant"
  | "invalid-intent"
  | "inventory-ambiguous"
  | "location-unavailable"
  | "mismatched"
  | "path-collision"
  | "ref-ambiguous"
  | "ref-unavailable"
  | "repository-mismatch"
  | "remote-unavailable"
  | "undelivered"
  | "not-reclaimed"
  | "restore-mismatch"
  | "unowned"
  | "imported-from-octant"
  | "initialized-submodule"
  | "unrecoverable-files"
  | "unsupported-checkout"
  | "worktree-set-unsupported"
  | "unverified"
  | "working";

type ManagedWorktreeRefusal = Readonly<{
  status: "refused";
  reason: ManagedWorktreeRefusalReason;
  /** Named initialized submodules when `reason === "initialized-submodule"`. */
  submodules?: ReadonlyArray<string>;
}>;

type ManagedWorktreeDeferred = Readonly<{
  status: "waiting" | "interrupted";
  receipt?: ManagedWorktreeReceipt;
}>;

export interface ManagedWorktreeCreationInput {
  readonly personalMove?: true;
  /** A delegated child has no Code thread binding. Its receipt gates execution. */
  readonly child?: true;
  readonly seed?: ChildWorktreeSnapshotData;
  readonly authenticatedWindowId: WindowId;
  readonly projectId: ProjectId;
  readonly bindingRevisionId: BindingRevisionId;
  readonly repositoryId: CodeRepositoryId;
  readonly repositoryRoot: string;
  readonly threadId: CodeThreadId;
  readonly checkoutId: CodeCheckoutId;
  readonly branchIntent: string;
  readonly startPoint: string;
  readonly startFromOrigin?: boolean;
  readonly remoteName?: string;
  /**
   * Authoritative source provenance from the prepare phase. The commit phase
   * must not reinterpret or refetch these; it threads them through unchanged so
   * the receipt/replay provenance matches the selected source, not the delivery
   * branch.
   */
  readonly sourceBranch: string;
  readonly sourceMode: "origin" | "local";
  readonly fetchedAt?: string;
}

export interface ManagedWorktreeCreationPlan {
  readonly status: "planned";
  readonly repositoryId: CodeRepositoryId;
  readonly targetPath: string;
  readonly parent: ManagedRootParent;
  readonly branchIntent: string;
  readonly startPoint: string;
  readonly grant: ManagedRootGrant;
}

export type ManagedWorktreePlanResult =
  | ManagedWorktreeCreationPlan
  | ManagedWorktreeRefusal
  | Readonly<{ status: "waiting" | "interrupted" | "unavailable" }>;

export type ManagedWorktreeCreateResult =
  | Readonly<{
      status: "ready";
      targetPath: string;
      receipt: ManagedWorktreeReceipt;
      cloneDependencies?: () => Promise<void>;
    }>
  | ManagedWorktreeRefusal
  | ManagedWorktreeDeferred;

export type ManagedWorktreeCleanupResult =
  | Readonly<{ status: "removed"; receipt: ManagedWorktreeReceipt }>
  | ManagedWorktreeRefusal
  | ManagedWorktreeDeferred;

export type ManagedWorktreeSourcePreviewFailureReason =
  | "remote-unavailable"
  | "fetch-rejected"
  | "cancelled"
  | "ambiguous-ref"
  | "ref-unavailable"
  | "unavailable";

export type ManagedWorktreeSourcePreview =
  | Readonly<{
      status: "origin";
      remoteName: string;
      branch: string;
      resolvedHead: string;
      fetchedAt: string;
    }>
  | Readonly<{ status: "local"; branch: string; resolvedHead: string; remoteName?: string }>
  | Readonly<{
      status: "failed";
      reason: ManagedWorktreeSourcePreviewFailureReason;
    }>;

export interface ManagedWorktreePreviewInput {
  readonly repositoryId: CodeRepositoryId;
  readonly repositoryRoot: string;
  readonly refIntent: string;
  readonly startFromOrigin: boolean;
  readonly remoteName?: string;
}

export interface ManagedWorktreeRollbackOptions {
  /**
   * Refuses when the folder moved off the branch or commit creation left it
   * on, or holds anything a forced removal would lose. The host-start pass sets
   * it: after a database reset or an older restore, a live thread reads as
   * never made, and only the folder itself shows that someone worked in it.
   */
  readonly onlyUntouched?: true;
}

export type ManagedWorktreeRollbackResult =
  | Readonly<{ status: "removed" }>
  | Readonly<{ status: "waiting" | "interrupted" }>
  | Readonly<{ status: "refused" }>;

/**
 * Checks whether a thread's own linked pull request is already merged on the
 * forge (handling squash/rebase merges whose original commit SHA is absent from
 * the default branch's ancestry) by comparing the worktree's commit identity
 * against the merged pull request's recorded head SHA.
 */
export type PullRequestMergedPredicate = (
  input: Readonly<{
    threadId: string;
    branch: string;
    head: string;
    isCommitIncludedIn?: (commit: string, descendant: string) => Promise<boolean>;
  }>,
) => Promise<boolean> | boolean;

export interface ManagedWorktreeServiceOptions {
  readonly cloneDependencies?: (input: DependencyCloneInput) => Promise<unknown>;
  readonly setupRecipe?: (projectId: ProjectId) => ProjectAction | undefined;
  readonly grants: ManagedRootGrantStore;
  readonly receipts: ManagedWorktreeReceiptPort;
  readonly repository: ManagedWorktreeRepositoryPort;
  readonly filesystem: ManagedWorktreeFileSystemPort;
  readonly git: ManagedWorktreeGitPort;
  readonly authority: ManagedWorktreeAuthorityPort;
  /** Optional forge-cached check for squash/rebase-merged pull requests. */
  readonly isPullRequestMerged?: PullRequestMergedPredicate;
  /** Optional host-configured base folder where new worktrees are created for a Project. */
  readonly worktreeBaseDirectory?: (projectId: ProjectId) => string | undefined;
  readonly homeDirectory?: () => string;
  readonly now?: () => number;
}

/** Keep unbound checkouts untouched so recovery can still protect every ignored file. */
export function deferredDependencyClone(
  clone: ManagedWorktreeServiceOptions["cloneDependencies"],
  projectId: ProjectId,
  receipts: readonly Pick<
    ManagedWorktreeReceipt,
    "receiptId" | "canonicalRepositoryPath" | "canonicalWorktreePath"
  >[],
  signal: AbortSignal,
): Readonly<{ cloneDependencies?: () => Promise<void> }> {
  if (clone === undefined) return {};
  return {
    cloneDependencies: async () => {
      for (const receipt of receipts) {
        try {
          await clone({
            receiptId: receipt.receiptId,
            projectId,
            projectFolder: receipt.canonicalRepositoryPath,
            worktreeRoot: receipt.canonicalWorktreePath,
            signal,
          });
        } catch {
          // Each clone is optional, including the other members of a set.
        }
      }
    },
  };
}

interface FreshCreationState {
  readonly repositoryRoot: string;
  readonly targetPath: string;
  readonly customWorktreeRoot?: string;
  readonly parent: ManagedRootParent;
  readonly expectedHead: string;
  readonly source: ManagedWorktreeSourceProvenance;
}

type FreshCreationResult =
  | Readonly<{ status: "available"; state: FreshCreationState }>
  | ManagedWorktreeRefusal
  | Readonly<{ status: "waiting" | "interrupted" }>;

/**
 * Coordinates durable intent with injected filesystem and Git capabilities.
 *
 * Fresh checks narrow the mutation window, while Git remains responsible for
 * rejecting a branch or path race at mutation time. This is intentionally not
 * presented as a compare-and-swap across the filesystem, refs, and receipts.
 */
export class ManagedWorktreeService {
  readonly #grants: ManagedRootGrantStore;
  readonly #receipts: ManagedWorktreeReceiptPort;
  readonly #repository: ManagedWorktreeRepositoryPort;
  readonly #filesystem: ManagedWorktreeFileSystemPort;
  readonly #git: ManagedWorktreeGitPort;
  readonly #authority: ManagedWorktreeAuthorityPort;
  readonly #now: () => number;
  readonly #cloneDependencies: ManagedWorktreeServiceOptions["cloneDependencies"];
  readonly #setupRecipe: ManagedWorktreeServiceOptions["setupRecipe"];
  readonly #isPullRequestMerged: PullRequestMergedPredicate | undefined;
  readonly #worktreeBaseDirectory: ManagedWorktreeServiceOptions["worktreeBaseDirectory"];
  readonly #homeDirectory: () => string;

  constructor(options: ManagedWorktreeServiceOptions) {
    this.#cloneDependencies = options.cloneDependencies;
    this.#setupRecipe = options.setupRecipe;
    this.#grants = options.grants;
    this.#receipts = options.receipts;
    this.#repository = options.repository;
    this.#filesystem = options.filesystem;
    this.#git = options.git;
    this.#authority = options.authority;
    this.#isPullRequestMerged = options.isPullRequestMerged;
    this.#worktreeBaseDirectory = options.worktreeBaseDirectory;
    this.#homeDirectory = options.homeDirectory ?? homedir;
    this.#now = options.now ?? Date.now;
  }

  async planCreation(
    input: ManagedWorktreeCreationInput,
    signal: AbortSignal,
  ): Promise<ManagedWorktreePlanResult> {
    const fresh = await this.#observeCreationContext(input, signal);
    if (fresh.status !== "available") return fresh;
    let grant: ManagedRootGrant;
    try {
      grant = this.#grants.issue({
        windowId: input.authenticatedWindowId,
        projectId: input.projectId,
        bindingRevisionId: input.bindingRevisionId,
        repositoryId: input.repositoryId,
        parent: fresh.state.parent,
        targetPath: fresh.state.targetPath,
        now: this.#now(),
      });
    } catch (error) {
      if (error instanceof ManagedRootGrantError && error.category === "unavailable") {
        return { status: "unavailable" };
      }
      return { status: "interrupted" };
    }
    return {
      status: "planned",
      repositoryId: input.repositoryId,
      targetPath: fresh.state.targetPath,
      parent: fresh.state.parent,
      branchIntent: input.branchIntent,
      startPoint: input.startPoint,
      grant,
    };
  }

  // A previous activation may already own the target path and branch. A
  // normal plan must refuse collisions, so reconcile the receipt first.
  async resumePersonalMove(input: ManagedWorktreeCreationInput, signal: AbortSignal) {
    const prior = await this.#resumeCreation(input, signal);
    if (
      prior?.status === "ready" &&
      (prior.receipt.expectedHead !== input.startPoint ||
        prior.receipt.source?.branch !== input.sourceBranch ||
        prior.receipt.source.mode !== "local")
    )
      return { status: "refused", reason: "inventory-ambiguous" } as const;
    return prior;
  }

  async create(
    input: ManagedWorktreeCreationInput & Readonly<{ grantId: ManagedRootGrantId }>,
    signal: AbortSignal,
  ): Promise<ManagedWorktreeCreateResult> {
    const resumed = await this.#resumeCreation(input, signal);
    if (resumed !== undefined) return resumed;

    const fresh = await this.#observeCreationContext(input, signal);
    if (fresh.status !== "available") return fresh;

    try {
      this.#grants.consume({
        grantId: input.grantId,
        authenticatedWindowId: input.authenticatedWindowId,
        projectId: input.projectId,
        bindingRevisionId: input.bindingRevisionId,
        repositoryId: input.repositoryId,
        parent: fresh.state.parent,
        targetPath: fresh.state.targetPath,
        now: this.#now(),
      });
    } catch (error) {
      if (error instanceof ManagedRootGrantError) {
        return { status: "refused", reason: "invalid-grant" };
      }
      return { status: "interrupted" };
    }

    let receipt: ManagedWorktreeReceipt;
    const setupRecipe = this.#setupRecipe?.(input.projectId);
    try {
      receipt = await this.#receipts.create({
        repositoryId: input.repositoryId,
        threadId: input.threadId,
        checkoutId: input.checkoutId,
        canonicalRepositoryPath: fresh.state.repositoryRoot,
        canonicalWorktreePath: fresh.state.targetPath,
        ...(fresh.state.customWorktreeRoot === undefined
          ? {}
          : { customWorktreeRoot: fresh.state.customWorktreeRoot }),
        branchIntent: input.branchIntent,
        refIntent: `refs/heads/${input.branchIntent}`,
        expectedHead: input.startPoint,
        source: fresh.state.source,
        ...(setupRecipe === undefined ? {} : { setupRecipe }),
        ...(input.seed === undefined ? {} : { seed: input.seed }),
      });
    } catch {
      return { status: "interrupted" };
    }

    try {
      const added = await forReceipt(receipt.receiptId, () =>
        this.#git.addWorktree(
          {
            ...(input.personalMove ? { personalMove: true } : {}),
            repositoryRoot: fresh.state.repositoryRoot,
            targetPath: fresh.state.targetPath,
            branchIntent: input.branchIntent,
            startPoint: input.startPoint,
          },
          signal,
        ),
      );
      if (added.status !== "created") return { status: "waiting", receipt };
    } catch {
      return { status: "interrupted", receipt };
    }

    const confirmation = await this.#confirmCreatedWorktree(input, fresh.state, signal);
    if (confirmation !== "ready") return { status: confirmation, receipt };

    return this.#finishCreation(input, receipt, signal);
  }

  /**
   * Resolves the exact object ID a new managed worktree would start from,
   * without issuing a grant, writing a receipt, or creating a worktree. Origin
   * mode fetches the selected remote first (updating only remote-tracking refs,
   * never the user's checkout or local branch refs); local mode resolves the
   * selected ref. Every ambiguous or failed outcome fails closed with a typed
   * reason and no silent local fallback.
   */
  async previewSource(
    input: ManagedWorktreePreviewInput,
    signal: AbortSignal,
  ): Promise<ManagedWorktreeSourcePreview> {
    if (!validIntent(input.refIntent, 512)) {
      return { status: "failed", reason: "ref-unavailable" };
    }

    let observation: RepositoryIdentityObservation;
    try {
      observation = await this.#repository.observe(input.repositoryRoot, signal);
    } catch {
      return { status: "failed", reason: "unavailable" };
    }
    if (
      observation.status !== "available" ||
      observation.repositoryId !== input.repositoryId ||
      observation.repositoryRoot !== input.repositoryRoot
    ) {
      return { status: "failed", reason: "unavailable" };
    }

    if (input.startFromOrigin) {
      const sourceBranch = branchFromRefIntent(input.refIntent);
      if (input.remoteName === undefined || sourceBranch === undefined) {
        return { status: "failed", reason: "remote-unavailable" };
      }
      let fetchResult: Awaited<ReturnType<ManagedWorktreeGitPort["fetchRemote"]>>;
      try {
        fetchResult = await this.#git.fetchRemote(
          observation.repositoryRoot,
          input.remoteName,
          sourceBranch,
          signal,
        );
      } catch {
        return { status: "failed", reason: "fetch-rejected" };
      }
      if (fetchResult.status === "interrupted") return { status: "failed", reason: "cancelled" };
      if (fetchResult.status !== "fetched") return { status: "failed", reason: "fetch-rejected" };
      return {
        status: "origin",
        remoteName: input.remoteName,
        branch: sourceBranch,
        resolvedHead: fetchResult.remoteHead,
        fetchedAt: new Date(this.#now()).toISOString(),
      };
    }

    let resolved: ManagedWorktreeRefObservation;
    try {
      resolved = await this.#git.resolveRef(observation.repositoryRoot, input.refIntent, signal);
    } catch {
      return { status: "failed", reason: "unavailable" };
    }
    if (resolved.status !== "resolved") {
      if (resolved.status === "missing") return { status: "failed", reason: "ref-unavailable" };
      if (resolved.status === "ambiguous") return { status: "failed", reason: "ambiguous-ref" };
      return { status: "failed", reason: "unavailable" };
    }
    return input.remoteName === undefined
      ? { status: "local", branch: input.refIntent, resolvedHead: resolved.oid }
      : {
          status: "local",
          branch: input.refIntent,
          resolvedHead: resolved.oid,
          remoteName: input.remoteName,
        };
  }

  /**
   * Rolls back a managed worktree whose creation never completed binding to a
   * Code thread (for example a journal failure or cancellation after the
   * worktree became ready). It removes the just-created worktree and marks the
   * receipt removed, without the thread-based cleanup authority check, because
   * no thread owns this worktree yet, forcing past any changes in it. A removal
   * that cannot complete leaves the receipt in cleanup-pending, and a later call
   * resumes it only when no Code thread was ever recorded under its id: an
   * archive cleanup leaves the same state, and purging its thread would
   * otherwise make that thread's work look like a leftover.
   */
  async rollbackCreation(
    receiptId: string,
    signal: AbortSignal,
    options: ManagedWorktreeRollbackOptions = {},
  ): Promise<ManagedWorktreeRollbackResult> {
    let receipt: ManagedWorktreeReceipt | undefined;
    try {
      receipt = await this.#receipts.load(receiptId);
    } catch {
      return { status: "interrupted" };
    }
    if (receipt === undefined || isImportedReceipt(receipt)) return { status: "refused" };
    if (receipt.state === "removed") return { status: "removed" };
    const resumed = receipt.state === "cleanup-pending";
    if (resumed) {
      if (receipt.reclaim !== undefined || this.#authority.threadOnRecord === undefined) {
        return { status: "refused" };
      }
      try {
        if (await this.#authority.threadOnRecord(receipt.threadId)) return { status: "refused" };
      } catch {
        return { status: "interrupted" };
      }
    } else if (receipt.state !== "creating" && receipt.state !== "ready") {
      return { status: "refused" };
    }

    let observation: RepositoryIdentityObservation;
    try {
      observation = await this.#repository.observe(receipt.canonicalRepositoryPath, signal);
    } catch {
      return { status: "interrupted" };
    }
    if (
      observation.status !== "available" ||
      observation.repositoryId !== receipt.repositoryId ||
      observation.repositoryRoot !== receipt.canonicalRepositoryPath
    ) {
      return { status: "waiting" };
    }
    const target = observation.worktrees.find(
      (worktree) =>
        worktree.status === "present" && worktree.canonicalPath === receipt?.canonicalWorktreePath,
    );
    if (
      (options.onlyUntouched || resumed) &&
      target !== undefined &&
      (await touchedSinceCreation(this.#git, target, receipt, signal))
    ) {
      return { status: "refused" };
    }
    // Git drops its record of a worktree even when it could not delete the
    // folder, so an unlisted folder that is still there was not removed.
    if (resumed && target === undefined) {
      try {
        if (await this.#filesystem.pathExists(receipt.canonicalWorktreePath, signal)) {
          return { status: "waiting" };
        }
      } catch {
        return { status: "interrupted" };
      }
    }

    try {
      receipt = await this.#receipts.transition(receiptId, "cleanup-pending");
    } catch {
      return { status: "interrupted" };
    }
    if (target !== undefined) {
      let removed: Awaited<ReturnType<ManagedWorktreeGitPort["removeWorktree"]>>;
      try {
        const targetPath = receipt.canonicalWorktreePath;
        // No thread ever owned this worktree, so what it holds is only what
        // creation put there (a move's copied changes, which its source still
        // has). Git refuses to remove those unforced, which would strand the
        // branch and fail the retry on it.
        removed = await forReceipt(receiptId, () =>
          this.#git.removeWorktree(
            { repositoryRoot: observation.repositoryRoot, targetPath, force: true },
            signal,
          ),
        );
      } catch {
        return { status: "interrupted" };
      }
      if (removed.status !== "removed") return { status: "waiting" };
      await this.#releaseCheckpoints(observation.repositoryRoot, receipt.checkoutId, signal);
    }
    await this.#deleteCreatedBranch(receipt, observation, signal);
    try {
      await this.#receipts.transition(receiptId, "removed");
    } catch {
      return { status: "interrupted" };
    }
    return { status: "removed" };
  }

  /**
   * Retire the checkpoint anchors of a checkout that has just been removed.
   *
   * Best effort, and deliberately after the removal rather than before it: a
   * removal that gets refused leaves the checkout alive, and its checkpoints
   * have to stay restorable. Anchors that survive this cost disk in a
   * repository the user still has; failing an otherwise complete cleanup over
   * them would leave a worktree the user asked to be rid of.
   */
  async #releaseCheckpoints(
    repositoryRoot: string,
    checkoutId: string,
    signal: AbortSignal,
  ): Promise<void> {
    try {
      await this.#git.removeCheckpointRefs({ repositoryRoot, checkoutId }, signal);
    } catch {
      // Nothing the caller can act on: the checkout is already gone.
    }
  }

  async #finishCreation(
    input: ManagedWorktreeCreationInput,
    receipt: ManagedWorktreeReceipt,
    signal: AbortSignal,
  ): Promise<ManagedWorktreeCreateResult> {
    const deferred = deferredDependencyClone(
      input.personalMove ? undefined : this.#cloneDependencies,
      input.projectId,
      [receipt],
      signal,
    );
    if (input.child) await deferred.cloneDependencies?.();
    try {
      const ready = await this.#receipts.transition(receipt.receiptId, "ready");
      return {
        status: "ready",
        targetPath: ready.canonicalWorktreePath,
        receipt: ready,
        ...(input.child ? {} : deferred),
      };
    } catch {
      return { status: "interrupted", receipt };
    }
  }

  async #resumeCreation(
    input: ManagedWorktreeCreationInput,
    signal: AbortSignal,
  ): Promise<ManagedWorktreeCreateResult | undefined> {
    let customWorktreeRoot: string | undefined;
    const configured = this.#worktreeBaseDirectory?.(input.projectId);
    if (configured !== undefined) {
      const expanded = expandWorktreeLocation(configured, this.#homeDirectory());
      if (expanded !== undefined) {
        const observed = await this.#filesystem
          .observeParent(expanded, signal)
          .catch(() => undefined);
        if (observed?.status === "available") {
          customWorktreeRoot = observed.parent.canonicalPath;
        }
      }
    }
    const baseLookup = {
      repositoryId: input.repositoryId,
      threadId: input.threadId,
      checkoutId: input.checkoutId,
      canonicalRepositoryPath: input.repositoryRoot,
      branchIntent: input.branchIntent,
      refIntent: `refs/heads/${input.branchIntent}`,
    };
    const canonicalWorktreePath = managedTargetPath(
      input.repositoryRoot,
      input.repositoryId,
      input.threadId,
      customWorktreeRoot,
    );
    let receipt: ManagedWorktreeReceipt | undefined;
    try {
      receipt = await this.#receipts.findActive({
        ...baseLookup,
        canonicalWorktreePath,
      });
      if (receipt === undefined && this.#worktreeBaseDirectory !== undefined) {
        receipt = await this.#receipts.findActive(baseLookup);
      }
    } catch {
      return { status: "interrupted" };
    }
    if (receipt === undefined) return undefined;
    if (
      !recognizedManagedTargetPath(
        input.repositoryRoot,
        input.repositoryId,
        input.threadId,
        receipt.canonicalWorktreePath,
        receipt.customWorktreeRoot,
      )
    ) {
      return { status: "refused", reason: "inventory-ambiguous" };
    }
    if (receipt.state !== "creating" && receipt.state !== "ready") {
      return { status: "refused", reason: "inventory-ambiguous" };
    }
    const activeReceipt = receipt;

    let observation: RepositoryIdentityObservation;
    try {
      observation = await this.#repository.observe(input.repositoryRoot, signal);
    } catch {
      return { status: "interrupted", receipt };
    }
    if (
      observation.status !== "available" ||
      observation.repositoryId !== activeReceipt.repositoryId ||
      observation.repositoryRoot !== activeReceipt.canonicalRepositoryPath ||
      hasAmbiguousInventory(observation)
    ) {
      return { status: "waiting", receipt };
    }
    const targets = observation.worktrees.filter(
      (worktree) =>
        worktree.status === "present" &&
        worktree.canonicalPath === activeReceipt.canonicalWorktreePath,
    );
    if (targets.length !== 1) return { status: "waiting", receipt };
    const target = targets[0]!;
    if (
      target.detached ||
      target.locked !== undefined ||
      target.prunable !== undefined ||
      target.branch !== branchRef(activeReceipt.currentBranch ?? activeReceipt.branchIntent) ||
      target.head !== (activeReceipt.currentHead ?? activeReceipt.expectedHead)
    ) {
      return { status: "waiting", receipt };
    }
    if (receipt.state === "ready") {
      return { status: "ready", targetPath: receipt.canonicalWorktreePath, receipt };
    }
    return this.#finishCreation(input, receipt, signal);
  }

  /**
   * Removes one owned worktree once its thread is archived. `discardChanges`
   * is the only way past uncommitted changes, and it is narrow on purpose: it
   * names the exact `benchmark/<run>/<cell>` branch, and the receipt must be
   * the one made for that branch, on the checkout identity derived from its
   * own thread. Any other worktree, or any branch outside that shape, is
   * refused before anything is touched. It also deletes that one branch, and
   * never one another worktree has checked out.
   */
  async cleanup(
    input: Readonly<{
      receiptId: string;
      confirmedByLocalUser: boolean;
      /**
       * The host removes the worktree because its thread was just archived,
       * with no person confirming. It stands in for that confirmation only
       * when the work is delivered (pushed or merged) as well as clean, and
       * never discards anything.
       */
      onArchive?: true;
      /** How archive cleanup handles ignored files (`.env`, `node_modules`). Absent is `"keep"`. */
      ignoredFiles?: CodeWorktreeIgnoredFilesPolicy | undefined;
      discardChanges?: Readonly<{ branch: string }>;
    }>,
    signal: AbortSignal,
  ): Promise<ManagedWorktreeCleanupResult> {
    if (!input.confirmedByLocalUser && input.onArchive !== true) {
      return { status: "refused", reason: "confirmation-required" };
    }
    if (input.onArchive === true && input.discardChanges !== undefined) {
      return { status: "refused", reason: "mismatched" };
    }
    const discard = input.discardChanges?.branch;
    if (
      input.discardChanges !== undefined &&
      (discard === undefined ||
        !BENCHMARK_DISCARD_BRANCH.test(discard) ||
        this.#git.deleteBranch === undefined)
    ) {
      return { status: "refused", reason: "mismatched" };
    }

    let receipt: ManagedWorktreeReceipt | undefined;
    try {
      receipt = await this.#receipts.load(input.receiptId);
    } catch {
      return { status: "interrupted" };
    }
    if (receipt === undefined) return { status: "refused", reason: "unowned" };
    if (isImportedReceipt(receipt)) return { status: "refused", reason: "imported-from-octant" };
    // A restorable cleanup keeps what a restore needs; finishing it as a
    // removal here would throw that away, so only the reclaim path touches it.
    if (
      receipt.reclaim !== undefined ||
      receipt.state === "reclaimed" ||
      receipt.state === "restoring"
    ) {
      return { status: "refused", reason: "mismatched" };
    }
    if (
      discard !== undefined &&
      (receipt.branchIntent !== discard ||
        !recognizedManagedWorktreeCheckoutId(
          { repositoryId: receipt.repositoryId, threadId: receipt.threadId },
          receipt.checkoutId,
        ))
    ) {
      return { status: "refused", reason: "mismatched" };
    }
    if (receipt.state === "removed") {
      if (discard === undefined) return { status: "removed", receipt };
      // The worktree is gone but its branch may remain (a delete that failed
      // before the receipt was closed elsewhere): the same guarded delete.
      let current: RepositoryIdentityObservation;
      try {
        current = await this.#repository.observe(receipt.canonicalRepositoryPath, signal);
      } catch {
        return { status: "interrupted", receipt };
      }
      if (
        current.status !== "available" ||
        current.repositoryId !== receipt.repositoryId ||
        current.repositoryRoot !== receipt.canonicalRepositoryPath
      ) {
        return { status: "waiting", receipt };
      }
      const deleted = await this.#deleteDiscardBranch(receipt, current, discard, signal);
      return deleted ?? { status: "removed", receipt };
    }

    const authority = await this.#observeCleanupAuthority(receipt, signal);
    if (authority !== undefined) return authority;

    let observation: RepositoryIdentityObservation;
    try {
      observation = await this.#repository.observe(receipt.canonicalRepositoryPath, signal);
    } catch {
      return { status: "interrupted", receipt };
    }
    if (observation.status === "failed") return { status: "waiting", receipt };
    if (
      observation.status !== "available" ||
      observation.repositoryId !== receipt.repositoryId ||
      observation.repositoryRoot !== receipt.canonicalRepositoryPath
    ) {
      return { status: "refused", reason: "mismatched" };
    }
    if (hasAmbiguousInventory(observation)) {
      return { status: "refused", reason: "inventory-ambiguous" };
    }

    if (
      !recognizedManagedTargetPath(
        observation.repositoryRoot,
        receipt.repositoryId,
        receipt.threadId,
        receipt.canonicalWorktreePath,
        receipt.customWorktreeRoot,
      )
    ) {
      return { status: "refused", reason: "mismatched" };
    }

    const canonicalWorktreePath = receipt.canonicalWorktreePath;
    const targets = observation.worktrees.filter(
      (worktree) =>
        worktree.status === "present" && worktree.canonicalPath === canonicalWorktreePath,
    );
    if (targets.length === 0) {
      if (receipt.state !== "cleanup-pending") {
        return { status: "refused", reason: "mismatched" };
      }
      try {
        if (await this.#filesystem.pathExists(receipt.canonicalWorktreePath, signal)) {
          return { status: "waiting", receipt };
        }
      } catch {
        return { status: "interrupted", receipt };
      }
      return this.#finishDiscardedReceipt(receipt, observation, discard, signal);
    }
    if (targets.length !== 1) {
      return { status: "refused", reason: "inventory-ambiguous" };
    }
    const target = targets[0]!;
    if (target.detached || target.locked !== undefined || target.prunable !== undefined) {
      return { status: "refused", reason: "inventory-ambiguous" };
    }
    // A clean reclamation accepts the verified current branch — `branchIntent`,
    // or the branch a host-authorized switch landed on. A discarding cleanup
    // deletes `branchIntent` itself, so it may only run while this worktree
    // still holds that exact branch: a switch elsewhere refuses even when the
    // switch was the host's own and another worktree now holds the original.
    const expectedBranch =
      discard === undefined ? (receipt.currentBranch ?? receipt.branchIntent) : discard;
    if (target.branch !== branchRef(expectedBranch)) {
      return { status: "refused", reason: "mismatched" };
    }
    // The branch is deleted only when this worktree is the one holding it.
    if (
      discard !== undefined &&
      observation.worktrees.filter(
        (worktree) => worktree.status === "present" && worktree.branch === branchRef(discard),
      ).length !== 1
    ) {
      return { status: "refused", reason: "inventory-ambiguous" };
    }

    // A worktree with an initialized submodule is never force-removed; every
    // non-erase removal refuses and names the submodule so unpushed submodule
    // commits survive.
    if (this.#git.listInitializedSubmodules !== undefined) {
      let submodulesReading: Awaited<
        ReturnType<NonNullable<ManagedWorktreeGitPort["listInitializedSubmodules"]>>
      >;
      try {
        submodulesReading = await this.#git.listInitializedSubmodules(
          receipt.canonicalWorktreePath,
          signal,
        );
      } catch {
        return { status: "interrupted", receipt };
      }
      if (submodulesReading.status !== "observed") return { status: "waiting", receipt };
      if (submodulesReading.submodules.length > 0) {
        return {
          status: "refused",
          reason: "initialized-submodule",
          submodules: submodulesReading.submodules,
        };
      }
    }

    if (discard === undefined) {
      let dirty: Awaited<ReturnType<ManagedWorktreeGitPort["isDirty"]>>;
      try {
        dirty = await this.#git.isDirty(receipt.canonicalWorktreePath, signal);
      } catch {
        return { status: "interrupted", receipt };
      }
      if (dirty.status !== "observed") return { status: "waiting", receipt };
      if (dirty.dirty) return { status: "refused", reason: "dirty" };
    }
    if (input.onArchive === true) {
      // Honor the person's ignored-files policy on archive cleanup just as
      // automatic sweep cleanup does: `"keep"` (default) preserves worktrees
      // that contain ignored files such as `.env`.
      if (input.ignoredFiles !== "remove" && this.#git.hasUnrecoverableFiles !== undefined) {
        let extra: Awaited<
          ReturnType<NonNullable<ManagedWorktreeGitPort["hasUnrecoverableFiles"]>>
        >;
        try {
          extra = await this.#git.hasUnrecoverableFiles(receipt.canonicalWorktreePath, signal);
        } catch {
          return { status: "interrupted", receipt };
        }
        if (extra.status !== "observed") return { status: "waiting", receipt };
        if (extra.found) return { status: "refused", reason: "unrecoverable-files" };
      }
      const archiveBranch = receipt.currentBranch ?? receipt.branchIntent;
      let delivered: Awaited<ReturnType<NonNullable<ManagedWorktreeGitPort["isDelivered"]>>>;
      try {
        delivered = (await this.#git.isDelivered?.(
          {
            targetPath: receipt.canonicalWorktreePath,
            branch: archiveBranch,
          },
          signal,
        )) ?? { status: "observed", delivered: false };
      } catch {
        return { status: "interrupted", receipt };
      }
      if (delivered.status !== "observed") return { status: "waiting", receipt };
      let isDelivered = delivered.delivered;
      if (!isDelivered && this.#isPullRequestMerged !== undefined) {
        const targetPath = receipt.canonicalWorktreePath;
        isDelivered = await this.#isPullRequestMerged({
          threadId: receipt.threadId,
          branch: archiveBranch,
          head: target.head,
          ...(this.#git.isCommitIncludedIn === undefined
            ? {}
            : {
                isCommitIncludedIn: async (commit: string, descendant: string) => {
                  const included = await this.#git.isCommitIncludedIn?.(
                    { targetPath, commit, descendant },
                    signal,
                  );
                  return included?.status === "observed" && included.included;
                },
              }),
        });
      }
      if (!isDelivered) return { status: "refused", reason: "undelivered" };
    }

    try {
      receipt = await this.#receipts.transition(receipt.receiptId, "cleanup-pending");
    } catch {
      return { status: "interrupted", receipt };
    }
    try {
      const removed = await this.#git.removeWorktree(
        {
          repositoryRoot: observation.repositoryRoot,
          targetPath: receipt.canonicalWorktreePath,
          ...(discard === undefined ? {} : { force: true }),
        },
        signal,
      );
      if (removed.status !== "removed") return { status: "waiting", receipt };
    } catch {
      return { status: "interrupted", receipt };
    }
    await this.#releaseCheckpoints(observation.repositoryRoot, receipt.checkoutId, signal);

    let confirmation: RepositoryIdentityObservation;
    try {
      confirmation = await this.#repository.observe(observation.repositoryRoot, signal);
    } catch {
      return { status: "interrupted", receipt };
    }
    if (
      confirmation.status !== "available" ||
      confirmation.repositoryId !== receipt.repositoryId ||
      confirmation.repositoryRoot !== receipt.canonicalRepositoryPath ||
      hasAmbiguousInventory(confirmation) ||
      confirmation.worktrees.some(
        (worktree) =>
          worktree.status === "present" && worktree.canonicalPath === receipt.canonicalWorktreePath,
      )
    ) {
      return { status: "waiting", receipt };
    }
    try {
      if (await this.#filesystem.pathExists(receipt.canonicalWorktreePath, signal)) {
        return { status: "waiting", receipt };
      }
    } catch {
      return { status: "interrupted", receipt };
    }
    return this.#finishDiscardedReceipt(receipt, confirmation, discard, signal);
  }

  /**
   * Finishes a cleanup. A discarding one first deletes its one local branch,
   * which is already known to be the cell's and checked out nowhere else; a
   * branch Git still refuses to delete leaves the receipt pending so a retry
   * finds it.
   */
  async #finishDiscardedReceipt(
    receipt: ManagedWorktreeReceipt,
    observation: RepositoryIdentityObservation,
    discard: string | undefined,
    signal: AbortSignal,
  ): Promise<ManagedWorktreeCleanupResult> {
    if (discard !== undefined) {
      const refused = await this.#deleteDiscardBranch(receipt, observation, discard, signal);
      if (refused !== undefined) return refused;
    }
    return this.#finishRemovedReceipt(receipt);
  }

  /**
   * Deletes the discard branch when this repository still has it and no
   * worktree holds it. Undefined means it is gone or was deleted.
   */
  /**
   * Deletes the branch a rolled-back creation made, so a retry under the same
   * derived name is not refused as a collision for good. Only while the branch
   * still points at the commit the creation started it on (nothing was
   * committed there) and no other worktree holds it; best effort, since a
   * branch left behind costs a name, not work.
   */
  async #deleteCreatedBranch(
    receipt: ManagedWorktreeReceipt,
    observation: Extract<RepositoryIdentityObservation, { status: "available" }>,
    signal: AbortSignal,
  ): Promise<void> {
    const branch = receipt.branchIntent;
    if (
      observation.worktrees.some(
        (worktree) =>
          worktree.status === "present" &&
          worktree.canonicalPath !== receipt.canonicalWorktreePath &&
          worktree.branch === branchRef(branch),
      )
    ) {
      return;
    }
    try {
      if (!(await this.#git.branchExists(receipt.canonicalRepositoryPath, branch, signal))) return;
      const tip = await this.#git.resolveRef(
        receipt.canonicalRepositoryPath,
        branchRef(branch),
        signal,
      );
      if (tip.status !== "resolved" || tip.oid !== receipt.expectedHead) return;
      await this.#git.deleteBranch?.(
        { repositoryRoot: receipt.canonicalRepositoryPath, branch },
        signal,
      );
    } catch {
      // The branch stays; the next creation under its name is refused, not lost.
    }
  }

  async #deleteDiscardBranch(
    receipt: ManagedWorktreeReceipt,
    observation: RepositoryIdentityObservation,
    branch: string,
    signal: AbortSignal,
  ): Promise<ManagedWorktreeCleanupResult | undefined> {
    if (
      observation.status !== "available" ||
      observation.worktrees.some(
        (worktree) => worktree.status === "present" && worktree.branch === branchRef(branch),
      )
    ) {
      return { status: "waiting", receipt };
    }
    try {
      if (await this.#git.branchExists(receipt.canonicalRepositoryPath, branch, signal)) {
        const deleted = await this.#git.deleteBranch?.(
          { repositoryRoot: receipt.canonicalRepositoryPath, branch },
          signal,
        );
        if (deleted?.status !== "deleted") return { status: "waiting", receipt };
      }
    } catch {
      return { status: "interrupted", receipt };
    }
    return undefined;
  }

  /**
   * Validates the repository, parent, target path, and delivery branch without
   * refetching or re-resolving the source. The authoritative `startPoint` (and
   * source provenance) come from the prepare phase; commit must not reinterpret
   * them. This narrows the mutation window to repository/path/branch collision
   * checks only.
   */
  async #observeCreationContext(
    input: ManagedWorktreeCreationInput,
    signal: AbortSignal,
  ): Promise<FreshCreationResult> {
    if (!validIntent(input.branchIntent, 255) || !validOid(input.startPoint)) {
      return { status: "refused", reason: "invalid-intent" };
    }

    let observation: RepositoryIdentityObservation;
    try {
      observation = await this.#repository.observe(input.repositoryRoot, signal);
    } catch {
      return { status: "interrupted" };
    }
    if (observation.status === "failed") return { status: "waiting" };
    if (
      observation.status !== "available" ||
      observation.repositoryId !== input.repositoryId ||
      observation.repositoryRoot !== input.repositoryRoot
    ) {
      return { status: "refused", reason: "repository-mismatch" };
    }
    if (hasAmbiguousInventory(observation)) {
      return { status: "refused", reason: "inventory-ambiguous" };
    }

    const configuredLocation = this.#worktreeBaseDirectory?.(input.projectId);
    let customWorktreeRoot: string | undefined;
    let parentPath: string;
    if (configuredLocation !== undefined) {
      const expanded = expandWorktreeLocation(configuredLocation, this.#homeDirectory());
      if (expanded === undefined || isFilesystemRoot(expanded)) {
        return { status: "refused", reason: "location-unavailable" };
      }
      parentPath = expanded;
    } else {
      parentPath = dirname(observation.repositoryRoot);
    }
    if (configuredLocation !== undefined && this.#filesystem.ensureParentDirectory !== undefined) {
      let ensured: Awaited<
        ReturnType<NonNullable<ManagedWorktreeFileSystemPort["ensureParentDirectory"]>>
      >;
      try {
        ensured = await this.#filesystem.ensureParentDirectory(parentPath, signal);
      } catch {
        return { status: "interrupted" };
      }
      if (ensured.status === "failed") return { status: "waiting" };
      if (ensured.status === "unavailable") {
        return { status: "refused", reason: "location-unavailable" };
      }
    }
    let parentObservation: Awaited<ReturnType<ManagedWorktreeFileSystemPort["observeParent"]>>;
    try {
      parentObservation = await this.#filesystem.observeParent(parentPath, signal);
    } catch {
      return { status: "interrupted" };
    }
    if (parentObservation.status === "failed") return { status: "waiting" };
    if (configuredLocation !== undefined) {
      if (
        parentObservation.status !== "available" ||
        isFilesystemRoot(parentObservation.parent.canonicalPath) ||
        isInsidePath(parentObservation.parent.canonicalPath, observation.repositoryRoot)
      ) {
        return { status: "refused", reason: "location-unavailable" };
      }
      customWorktreeRoot = parentObservation.parent.canonicalPath;
    } else if (
      parentObservation.status !== "available" ||
      parentObservation.parent.canonicalPath !== parentPath
    ) {
      return { status: "refused", reason: "repository-mismatch" };
    }
    const targetPath = managedTargetPath(
      observation.repositoryRoot,
      input.repositoryId,
      input.threadId,
      customWorktreeRoot,
    );
    if (
      observation.worktrees.some(
        (worktree) =>
          (worktree.status === "present" && worktree.canonicalPath === targetPath) ||
          worktree.reportedPath === targetPath,
      )
    ) {
      return { status: "refused", reason: "path-collision" };
    }

    try {
      if (await this.#filesystem.pathExists(targetPath, signal)) {
        return { status: "refused", reason: "path-collision" };
      }
      if (await this.#git.branchExists(observation.repositoryRoot, input.branchIntent, signal)) {
        return { status: "refused", reason: "branch-collision" };
      }
      // The name the composer previewed was checked against more than the local
      // branches (remote branches, tags, one above or below it, any case); the
      // host holds the creation to the same rule instead of choosing another name.
      const names = await this.#git.listBranchNames?.(observation.repositoryRoot, signal);
      if (
        names?.status === "observed" &&
        !names.truncated &&
        branchNameTaken(input.branchIntent, names.names)
      ) {
        return { status: "refused", reason: "branch-collision" };
      }
    } catch {
      return { status: "interrupted" };
    }

    // The source provenance is authoritative from prepare; commit does not
    // refetch or reinterpret. The caller threads the exact resolved OID,
    // source mode/branch/remote/fetchedAt through ManagedWorktreeCreationInput.
    // The delivery branch (branchIntent) is distinct from the source branch.
    const source: ManagedWorktreeSourceProvenance =
      input.sourceMode === "origin"
        ? {
            mode: "origin",
            branch: input.sourceBranch,
            ...(input.remoteName === undefined ? {} : { remoteName: input.remoteName }),
            resolvedHead: input.startPoint,
            ...(input.fetchedAt === undefined ? {} : { fetchedAt: input.fetchedAt }),
          }
        : {
            mode: "local",
            branch: input.sourceBranch,
            resolvedHead: input.startPoint,
            ...(input.remoteName === undefined ? {} : { remoteName: input.remoteName }),
          };

    return {
      status: "available",
      state: {
        repositoryRoot: observation.repositoryRoot,
        targetPath,
        ...(customWorktreeRoot === undefined ? {} : { customWorktreeRoot }),
        parent: parentObservation.parent,
        expectedHead: input.startPoint,
        source,
      },
    };
  }

  async #confirmCreatedWorktree(
    input: ManagedWorktreeCreationInput,
    expected: FreshCreationState,
    signal: AbortSignal,
  ): Promise<"ready" | "waiting" | "interrupted"> {
    let observation: RepositoryIdentityObservation;
    try {
      observation = await this.#repository.observe(expected.repositoryRoot, signal);
    } catch {
      return "interrupted";
    }
    if (
      observation.status !== "available" ||
      observation.repositoryId !== input.repositoryId ||
      observation.repositoryRoot !== expected.repositoryRoot
    ) {
      return "waiting";
    }
    const targets = observation.worktrees.filter(
      (worktree) => worktree.status === "present" && worktree.canonicalPath === expected.targetPath,
    );
    if (targets.length !== 1) return "waiting";
    const target = targets[0]!;
    return !target.detached &&
      target.locked === undefined &&
      target.prunable === undefined &&
      target.branch === branchRef(input.branchIntent) &&
      target.head === expected.expectedHead
      ? "ready"
      : "waiting";
  }

  async #observeCleanupAuthority(
    receipt: ManagedWorktreeReceipt,
    signal: AbortSignal,
  ): Promise<ManagedWorktreeCleanupResult | undefined> {
    let authority: Awaited<ReturnType<ManagedWorktreeAuthorityPort["observeCleanupEligibility"]>>;
    try {
      authority = await this.#authority.observeCleanupEligibility(
        {
          repositoryId: receipt.repositoryId,
          threadId: receipt.threadId,
          checkoutId: receipt.checkoutId,
        },
        signal,
      );
    } catch {
      return { status: "interrupted", receipt };
    }
    if (authority.status !== "eligible") return { status: "waiting", receipt };
    if (
      authority.repositoryId !== receipt.repositoryId ||
      authority.checkoutId !== receipt.checkoutId
    ) {
      return { status: "refused", reason: "mismatched" };
    }
    if (authority.active) return { status: "refused", reason: "active-thread" };
    if (!authority.delivered) return { status: "refused", reason: "undelivered" };
    return undefined;
  }

  async #finishRemovedReceipt(
    receipt: ManagedWorktreeReceipt,
  ): Promise<ManagedWorktreeCleanupResult> {
    try {
      const removed = await this.#receipts.transition(receipt.receiptId, "removed");
      return { status: "removed", receipt: removed };
    } catch {
      return { status: "interrupted", receipt };
    }
  }
}

function validIntent(value: string, maximumLength: number): boolean {
  return (
    value.length > 0 &&
    value.length <= maximumLength &&
    value.trim() === value &&
    !value.includes("\0")
  );
}

function validOid(value: string): boolean {
  return /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value);
}

export function expandWorktreeLocation(
  location: string,
  homeDirectory: string = homedir(),
): string | undefined {
  const trimmed = location.trim();
  if (
    trimmed.length === 0 ||
    trimmed.includes("\0") ||
    /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(trimmed)
  ) {
    return undefined;
  }
  if (trimmed === "~") return resolve(homeDirectory);
  if (trimmed.startsWith("~/")) return resolve(join(homeDirectory, trimmed.slice(2)));
  if (!isAbsolute(trimmed)) return undefined;
  return resolve(trimmed);
}

function isFilesystemRoot(path: string): boolean {
  const resolved = resolve(path);
  return resolved === dirname(resolved);
}

export function isInsidePath(candidate: string, ancestor: string): boolean {
  const rel = relative(resolve(ancestor), resolve(candidate));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

export function managedTargetPath(
  repositoryRoot: string,
  repositoryId: string,
  threadId: string,
  customWorktreeRoot?: string,
): string {
  return join(managedWorktreeRoot(repositoryRoot, repositoryId, customWorktreeRoot), threadId);
}

/**
 * The directory the service keeps one repository's managed worktrees under,
 * in this host's own folder (see `managedWorktreeHostScope`).
 */
export function managedWorktreeRoot(
  repositoryRoot: string,
  repositoryId: string,
  customWorktreeRoot?: string,
): string {
  const base = customWorktreeRoot ?? dirname(repositoryRoot);
  return join(base, managedWorktreeHostScope().folderName, repositoryId);
}

/**
 * Every directory one repository's managed worktrees of this host may sit
 * under: its own folder, and on Nightly's own host the folder it used before
 * it had one (see `managedWorktreeHostScope`). When a receipt recorded a custom
 * worktree root configured on this host, those roots are included too so
 * existing worktrees remain recognized after settings change.
 */
export function recognizedManagedWorktreeRoots(
  repositoryRoot: string,
  repositoryId: string,
  customWorktreeRoot?: string,
): ReadonlyArray<string> {
  const bases = [dirname(repositoryRoot)];
  if (
    customWorktreeRoot !== undefined &&
    isAbsolute(customWorktreeRoot) &&
    !isFilesystemRoot(customWorktreeRoot)
  ) {
    const resolved = resolve(customWorktreeRoot);
    if (!bases.includes(resolved)) bases.push(resolved);
  }
  return bases.flatMap((base) =>
    managedWorktreeHostScope().recognized.map((names) =>
      join(base, names.folderName, repositoryId),
    ),
  );
}

/** Whether a receipt's folder is one this host derives, or derived, for the thread. */
export function recognizedManagedTargetPath(
  repositoryRoot: string,
  repositoryId: string,
  threadId: string,
  path: string,
  customWorktreeRoot?: string,
): boolean {
  return recognizedManagedWorktreeRoots(repositoryRoot, repositoryId, customWorktreeRoot).some(
    (root) => join(root, threadId) === path,
  );
}

/**
 * Recognizes a verified child workspace path whether it lives in the default
 * sibling worktree folder or in a host-configured custom worktree location
 * outside `repositoryRoot`. Receipt verification still binds to the receipt's
 * own recorded `customWorktreeRoot`; this helper only identifies which derived
 * child thread id a verified workspace path belongs to.
 */
export function recognizedManagedChildWorkspacePath(
  repositoryRoot: string,
  repositoryId: string,
  threadId: string,
  path: string,
): boolean {
  if (recognizedManagedTargetPath(repositoryRoot, repositoryId, threadId, path)) {
    return true;
  }
  if (!isAbsolute(path) || basename(path) !== threadId) return false;
  const repoDir = dirname(path);
  if (basename(repoDir) !== repositoryId) return false;
  const hostDir = dirname(repoDir);
  if (
    !managedWorktreeHostScope().recognized.some((names) => names.folderName === basename(hostDir))
  ) {
    return false;
  }
  const customRoot = dirname(hostDir);
  if (isFilesystemRoot(customRoot) || isInsidePath(customRoot, repositoryRoot)) {
    return false;
  }
  return recognizedManagedTargetPath(repositoryRoot, repositoryId, threadId, path, customRoot);
}

export function branchRef(branchIntent: string): string {
  return `refs/heads/${branchIntent}`;
}

function branchFromRefIntent(refIntent: string): string | undefined {
  const match = /^refs\/heads\/(.+)$/.exec(refIntent);
  return match?.[1];
}

export function hasAmbiguousInventory(
  observation: Extract<RepositoryIdentityObservation, { status: "available" }>,
): boolean {
  return observation.worktrees.some(
    (worktree) => worktree.locked !== undefined || worktree.prunable !== undefined,
  );
}

/**
 * Whether forcing a created folder away could lose something: it left its
 * branch or commit, or holds a change, an untracked or ignored file, an edit
 * Git was told to overlook, or an initialized submodule. A read that does not
 * finish counts as touched.
 */
export async function touchedSinceCreation(
  git: ManagedWorktreeGitPort,
  worktree: Extract<RepositoryIdentityObservation, { status: "available" }>["worktrees"][number],
  receipt: Readonly<{
    branchIntent: string;
    expectedHead: string;
    canonicalWorktreePath: string;
  }>,
  signal: AbortSignal,
): Promise<boolean> {
  if (
    worktree.status !== "present" ||
    worktree.detached ||
    worktree.branch !== branchRef(receipt.branchIntent) ||
    worktree.head !== receipt.expectedHead
  ) {
    return true;
  }
  const path = receipt.canonicalWorktreePath;
  try {
    const status = await git.isDirty(path, signal);
    if (status.status !== "observed" || status.dirty) return true;
    const files = await git.hasUnrecoverableFiles?.(path, signal);
    if (files?.status !== "observed" || files.found) return true;
    const hazard = await git.findCleanupHazard?.(path, signal);
    if (hazard?.status !== "observed" || hazard.hazard !== undefined) return true;
    const submodules = await git.listInitializedSubmodules?.(path, signal);
    return submodules?.status !== "observed" || submodules.submodules.length > 0;
  } catch {
    return true;
  }
}
