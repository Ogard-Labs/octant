import { branchNameTaken } from "@octant/domain/code-worktree-naming";
import { mkdir, rmdir } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import type {
  BindingRevisionId,
  CodeCheckoutId,
  CodeRepositoryId,
  CodeThreadId,
  ManagedRootGrantId,
  ProjectAction,
  ProjectId,
  WindowId,
} from "@octant/contracts";
import type { CodeWorktreeIgnoredFilesPolicy } from "@octant/contracts/code";
import { forReceipt } from "./boundedGit";
import {
  ManagedRootGrantError,
  type ManagedRootGrant,
  type ManagedRootGrantStore,
  type ManagedRootParent,
} from "./managedRootGrantStore";
import type { ManagedWorktreeSourceProvenance } from "./managedWorktreeReceiptStore";
import {
  branchRef,
  expandWorktreeLocation,
  hasAmbiguousInventory,
  type ManagedWorktreeAuthorityPort,
  type ManagedWorktreeFileSystemPort,
  type ManagedWorktreeGitPort,
  type ManagedWorktreeRefusalReason,
  type ManagedWorktreeRepositoryPort,
  type ManagedWorktreeServiceOptions,
  touchedSinceCreation,
  type ManagedWorktreeRollbackOptions,
  type ManagedWorktreeRollbackResult,
  type PullRequestMergedPredicate,
} from "./managedWorktreeService";
import {
  deriveSetMemberRelativePaths,
  managedWorktreeSetLayoutRoot,
  recognizedManagedWorktreeSetLayoutRoot,
  type ManagedWorktreeSetMemberReceipt,
  type ManagedWorktreeSetReceipt,
  type ManagedWorktreeSetReceiptStore,
} from "./managedWorktreeSetReceiptStore";
import type { RepositoryIdentityObservation } from "./repositoryIdentity";

export interface ManagedWorktreeSetMemberInput {
  readonly repositoryId: CodeRepositoryId;
  readonly repositoryRoot: string;
  readonly checkoutId: CodeCheckoutId;
  readonly label: string;
  readonly startPoint: string;
  readonly sourceBranch: string;
  readonly sourceMode: "origin" | "local";
  readonly remoteName?: string;
  readonly fetchedAt?: string;
}

export interface ManagedWorktreeSetCreationInput {
  readonly authenticatedWindowId: WindowId;
  readonly projectId: ProjectId;
  readonly projectMainRoot: string;
  readonly bindingRevisionId: BindingRevisionId;
  readonly threadId: CodeThreadId;
  readonly branchIntent: string;
  readonly members: ReadonlyArray<ManagedWorktreeSetMemberInput>;
}

export interface ManagedWorktreeSetPlannedMember {
  readonly repositoryId: CodeRepositoryId;
  readonly repositoryRoot: string;
  readonly checkoutId: CodeCheckoutId;
  readonly relativePath: string;
  readonly targetPath: string;
  readonly grant: ManagedRootGrant;
}

export type ManagedWorktreeSetRefusal = Readonly<{
  status: "refused";
  reason: ManagedWorktreeRefusalReason;
  submodules?: ReadonlyArray<string>;
}>;

export type ManagedWorktreeSetPlanResult =
  | Readonly<{
      status: "planned";
      layoutRoot: string;
      parent: ManagedRootParent;
      branchIntent: string;
      members: ReadonlyArray<ManagedWorktreeSetPlannedMember>;
    }>
  | ManagedWorktreeSetRefusal
  | Readonly<{ status: "waiting" | "interrupted" | "unavailable" }>;

export type ManagedWorktreeSetCreateResult =
  | Readonly<{
      status: "ready";
      set: ManagedWorktreeSetReceipt;
      members: ReadonlyArray<ManagedWorktreeSetMemberReceipt>;
    }>
  | ManagedWorktreeSetRefusal
  | Readonly<{ status: "waiting" | "interrupted"; setId?: string }>;

export type ManagedWorktreeSetCleanupResult =
  | Readonly<{
      status: "removed";
      set: ManagedWorktreeSetReceipt;
      members: ReadonlyArray<ManagedWorktreeSetMemberReceipt>;
    }>
  | ManagedWorktreeSetRefusal
  | Readonly<{ status: "waiting" | "interrupted"; set?: ManagedWorktreeSetReceipt }>;

export interface ManagedWorktreeSetServiceOptions {
  readonly cloneDependencies?: ManagedWorktreeServiceOptions["cloneDependencies"];
  readonly setupRecipe?: (projectId: ProjectId) => ProjectAction | undefined;
  readonly grants: ManagedRootGrantStore;
  readonly setReceipts: ManagedWorktreeSetReceiptStore;
  readonly repository: ManagedWorktreeRepositoryPort;
  readonly filesystem: ManagedWorktreeFileSystemPort;
  readonly git: ManagedWorktreeGitPort;
  readonly authority: ManagedWorktreeAuthorityPort;
  /** Optional forge-cached check for squash/rebase-merged pull requests. */
  readonly isPullRequestMerged?: PullRequestMergedPredicate;
  /** Optional host-configured base folder where new worktree sets are created for a Project. */
  readonly worktreeBaseDirectory?: (projectId: ProjectId) => string | undefined;
  readonly homeDirectory?: () => string;
  readonly now?: () => number;
  readonly clock?: () => string;
  /** Optional override for tests; production creates `layoutRoot` with `mkdir`. */
  readonly makeLayoutRoot?: (layoutRoot: string) => Promise<void>;
  /** Optional override for tests; production removes an empty `layoutRoot` with `rmdir`. */
  readonly removeEmptyLayoutRoot?: (layoutRoot: string) => Promise<void>;
}

interface FreshMemberContext {
  readonly member: ManagedWorktreeSetMemberInput;
  readonly relativePath: string;
  readonly targetPath: string;
  readonly source: ManagedWorktreeSourceProvenance;
}

interface FreshSetContext {
  readonly layoutRoot: string;
  readonly customWorktreeRoot?: string;
  readonly parent: ManagedRootParent;
  readonly members: ReadonlyArray<FreshMemberContext>;
}

type FreshSetContextResult =
  | Readonly<{ status: "available"; context: FreshSetContext }>
  | ManagedWorktreeSetRefusal
  | Readonly<{ status: "waiting" | "interrupted" }>;

/**
 * Coordinates multi-repository managed worktree sets:
 * - Layout (a): one shared thread folder holding each chosen repository's
 *   linked worktree on the same branch name so relative references (`../lib`)
 *   work; the shared folder itself is NEVER bound as a write root.
 * - Checks branch collisions across EVERY chosen repository first before
 *   issuing grants or creating any worktree.
 * - One confirmation issues one managed-root grant per repository.
 * - Rolls back already-created members in reverse order if any member fails.
 * - Initializes submodules non-recursively with hooks & `file` transport off
 *   ONLY after every member is `ready`; a submodule init failure leaves the
 *   thread usable and records the error for on-demand retry.
 * - Archive / Remove cleanup is all-or-nothing across the set and refuses any
 *   member with an initialized submodule while naming it.
 */
export class ManagedWorktreeSetService {
  readonly #grants: ManagedRootGrantStore;
  readonly #setReceipts: ManagedWorktreeSetReceiptStore;
  readonly #repository: ManagedWorktreeRepositoryPort;
  readonly #filesystem: ManagedWorktreeFileSystemPort;
  readonly #git: ManagedWorktreeGitPort;
  readonly #authority: ManagedWorktreeAuthorityPort;
  readonly #isPullRequestMerged: PullRequestMergedPredicate | undefined;
  readonly #worktreeBaseDirectory: ((projectId: ProjectId) => string | undefined) | undefined;
  readonly #homeDirectory: () => string;
  readonly #now: () => number;
  readonly #cloneDependencies: ManagedWorktreeSetServiceOptions["cloneDependencies"];
  readonly #setupRecipe: ManagedWorktreeSetServiceOptions["setupRecipe"];
  readonly #makeLayoutRoot: (layoutRoot: string) => Promise<void>;
  readonly #removeEmptyLayoutRoot: (layoutRoot: string) => Promise<void>;

  constructor(options: ManagedWorktreeSetServiceOptions) {
    this.#grants = options.grants;
    this.#setReceipts = options.setReceipts;
    this.#repository = options.repository;
    this.#filesystem = options.filesystem;
    this.#git = options.git;
    this.#authority = options.authority;
    this.#isPullRequestMerged = options.isPullRequestMerged;
    this.#worktreeBaseDirectory = options.worktreeBaseDirectory;
    this.#homeDirectory = options.homeDirectory ?? homedir;
    this.#now = options.now ?? Date.now;
    this.#cloneDependencies = options.cloneDependencies;
    this.#setupRecipe = options.setupRecipe;
    this.#makeLayoutRoot =
      options.makeLayoutRoot ??
      (async (layoutRoot) => {
        await mkdir(layoutRoot, { recursive: true });
      });
    this.#removeEmptyLayoutRoot =
      options.removeEmptyLayoutRoot ??
      (async (layoutRoot) => {
        await rmdir(layoutRoot).catch(() => undefined);
      });
  }

  async planCreation(
    input: ManagedWorktreeSetCreationInput,
    signal: AbortSignal,
  ): Promise<ManagedWorktreeSetPlanResult> {
    const fresh = await this.#observeCreationContext(input, signal);
    if (fresh.status !== "available") return fresh;

    const plannedMembers: ManagedWorktreeSetPlannedMember[] = [];
    const now = this.#now();
    try {
      for (const entry of fresh.context.members) {
        const grant = this.#grants.issue({
          windowId: input.authenticatedWindowId,
          projectId: input.projectId,
          bindingRevisionId: input.bindingRevisionId,
          repositoryId: entry.member.repositoryId,
          parent: fresh.context.parent,
          targetPath: entry.targetPath,
          now,
        });
        plannedMembers.push({
          repositoryId: entry.member.repositoryId,
          repositoryRoot: entry.member.repositoryRoot,
          checkoutId: entry.member.checkoutId,
          relativePath: entry.relativePath,
          targetPath: entry.targetPath,
          grant,
        });
      }
    } catch (error) {
      if (error instanceof ManagedRootGrantError && error.category === "unavailable") {
        return { status: "unavailable" };
      }
      return { status: "interrupted" };
    }

    return {
      status: "planned",
      layoutRoot: fresh.context.layoutRoot,
      parent: fresh.context.parent,
      branchIntent: input.branchIntent,
      members: plannedMembers,
    };
  }

  async create(
    input: ManagedWorktreeSetCreationInput &
      Readonly<{ grantIdsByRepositoryId: ReadonlyMap<string, ManagedRootGrantId> }>,
    signal: AbortSignal,
  ): Promise<ManagedWorktreeSetCreateResult> {
    const fresh = await this.#observeCreationContext(input, signal);
    if (fresh.status !== "available") return fresh;

    const now = this.#now();
    // Validate that every member has a grant before consuming any grant.
    for (const entry of fresh.context.members) {
      if (!input.grantIdsByRepositoryId.has(String(entry.member.repositoryId))) {
        return { status: "refused", reason: "invalid-grant" };
      }
    }
    try {
      for (const entry of fresh.context.members) {
        const grantId = input.grantIdsByRepositoryId.get(String(entry.member.repositoryId));
        if (grantId === undefined) return { status: "refused", reason: "invalid-grant" };
        this.#grants.consume({
          grantId,
          authenticatedWindowId: input.authenticatedWindowId,
          projectId: input.projectId,
          bindingRevisionId: input.bindingRevisionId,
          repositoryId: entry.member.repositoryId,
          parent: fresh.context.parent,
          targetPath: entry.targetPath,
          now,
        });
      }
    } catch (error) {
      if (error instanceof ManagedRootGrantError) {
        return { status: "refused", reason: "invalid-grant" };
      }
      return { status: "interrupted" };
    }

    const setId = this.#setReceipts.allocateId();
    const memberIds = fresh.context.members.map(() => this.#setReceipts.allocateId());
    const setupRecipe = this.#setupRecipe?.(input.projectId);

    let setReceipt: ManagedWorktreeSetReceipt;
    try {
      setReceipt = await this.#setReceipts.createSet({
        setId,
        threadId: String(input.threadId),
        projectId: String(input.projectId),
        projectMainRoot: input.projectMainRoot,
        layoutRoot: fresh.context.layoutRoot,
        ...(fresh.context.customWorktreeRoot === undefined
          ? {}
          : { customWorktreeRoot: fresh.context.customWorktreeRoot }),
        memberReceiptIds: memberIds,
      });
    } catch {
      return { status: "interrupted" };
    }

    try {
      await this.#makeLayoutRoot(fresh.context.layoutRoot);
    } catch {
      await this.#setReceipts.transitionSet(setId, "cleanup-pending").catch(() => undefined);
      await this.#setReceipts.transitionSet(setId, "removed").catch(() => undefined);
      return { status: "interrupted", setId };
    }

    const readyMembers: ManagedWorktreeSetMemberReceipt[] = [];
    for (let index = 0; index < fresh.context.members.length; index += 1) {
      const entry = fresh.context.members[index];
      const receiptId = memberIds[index];
      if (entry === undefined || receiptId === undefined) continue;
      let memberReceipt: ManagedWorktreeSetMemberReceipt;
      try {
        memberReceipt = await this.#setReceipts.createMember({
          setId,
          receiptId,
          relativePath: entry.relativePath,
          label: entry.member.label,
          repositoryId: String(entry.member.repositoryId),
          threadId: String(input.threadId),
          checkoutId: String(entry.member.checkoutId),
          canonicalRepositoryPath: entry.member.repositoryRoot,
          canonicalWorktreePath: entry.targetPath,
          branchIntent: input.branchIntent,
          refIntent: branchRef(input.branchIntent),
          expectedHead: entry.member.startPoint,
          source: entry.source,
          ...(setupRecipe === undefined ? {} : { setupRecipe }),
        });
      } catch {
        await this.rollbackCreation(setId, new AbortController().signal).catch(() => undefined);
        return { status: "interrupted", setId };
      }

      try {
        const added = await forReceipt(receiptId, () =>
          this.#git.addWorktree(
            {
              repositoryRoot: entry.member.repositoryRoot,
              targetPath: entry.targetPath,
              branchIntent: input.branchIntent,
              startPoint: entry.member.startPoint,
            },
            signal,
          ),
        );
        if (added.status !== "created") {
          await this.rollbackCreation(setId, new AbortController().signal).catch(() => undefined);
          return { status: "waiting", setId };
        }
      } catch {
        await this.rollbackCreation(setId, new AbortController().signal).catch(() => undefined);
        return { status: "interrupted", setId };
      }

      const confirmed = await this.#confirmCreatedMember(
        entry.member,
        entry.targetPath,
        input.branchIntent,
        signal,
      );
      if (confirmed !== "ready") {
        await this.rollbackCreation(setId, new AbortController().signal).catch(() => undefined);
        return { status: confirmed, setId };
      }

      try {
        await this.#cloneDependencies?.({
          receiptId,
          projectId: input.projectId,
          projectFolder: entry.member.repositoryRoot,
          worktreeRoot: entry.targetPath,
          signal,
        });
      } catch {
        // A failed dependency clone leaves this member and the set usable.
      }
      try {
        memberReceipt = await this.#setReceipts.transitionMember(receiptId, "ready");
      } catch {
        await this.rollbackCreation(setId, new AbortController().signal).catch(() => undefined);
        return { status: "interrupted", setId };
      }
      readyMembers.push(memberReceipt);
    }

    try {
      setReceipt = await this.#setReceipts.transitionSet(setId, "ready");
    } catch {
      await this.rollbackCreation(setId, new AbortController().signal).catch(() => undefined);
      return { status: "interrupted", setId };
    }

    // Slice 4: Once every member is `ready`, initialize submodules inside
    // parent worktrees (non-recursive, hooks and `file` transport off). A
    // failure leaves the thread usable and records the error for Try again.
    const finalMembers: ManagedWorktreeSetMemberReceipt[] = [];
    for (const member of readyMembers) {
      if (this.#git.initializeSubmodules === undefined) {
        finalMembers.push(member);
        continue;
      }
      let outcome: Awaited<ReturnType<NonNullable<ManagedWorktreeGitPort["initializeSubmodules"]>>>;
      try {
        outcome = await this.#git.initializeSubmodules(member.canonicalWorktreePath, signal);
      } catch {
        outcome = { status: "failed", message: "Submodule initialization failed." };
      }
      try {
        const updated = await this.#setReceipts.recordMemberSubmoduleStatus(
          member.receiptId,
          outcome.status === "failed"
            ? { state: "failed", message: outcome.message }
            : { state: outcome.status },
        );
        finalMembers.push(updated);
      } catch {
        finalMembers.push(member);
      }
    }

    return { status: "ready", set: setReceipt, members: finalMembers };
  }

  /**
   * Rolls back an unbound worktree set by removing already-created members in
   * reverse order, deleting any newly created branches still sitting at
   * `expectedHead`, removing the empty shared thread folder, and marking the
   * receipts `removed`.
   */
  async rollbackCreation(
    setId: string,
    signal: AbortSignal,
    options: ManagedWorktreeRollbackOptions = {},
  ): Promise<ManagedWorktreeRollbackResult> {
    let loaded;
    try {
      loaded = await this.#setReceipts.loadSetWithMembers(setId);
    } catch {
      return { status: "interrupted" };
    }
    if (loaded === undefined) return { status: "refused" };
    const { set, members } = loaded;
    if (set.state === "removed") return { status: "removed" };
    if (set.state !== "creating" && set.state !== "ready" && set.state !== "cleanup-pending") {
      return { status: "refused" };
    }
    // Every member is checked before any is removed.
    if (options.onlyUntouched) {
      for (const member of members) {
        if (member.state === "removed") continue;
        let observation: RepositoryIdentityObservation;
        try {
          observation = await this.#repository.observe(member.canonicalRepositoryPath, signal);
        } catch {
          return { status: "interrupted" };
        }
        if (observation.status !== "available") return { status: "waiting" };
        const target = observation.worktrees.find(
          (worktree) =>
            worktree.status === "present" &&
            worktree.canonicalPath === member.canonicalWorktreePath,
        );
        if (
          target !== undefined &&
          (await touchedSinceCreation(this.#git, target, member, signal))
        ) {
          return { status: "refused" };
        }
      }
    }
    try {
      await this.#setReceipts.transitionSet(setId, "cleanup-pending");
    } catch {
      return { status: "interrupted" };
    }

    // Roll back in reverse creation order.
    let allRemoved = true;
    for (let index = members.length - 1; index >= 0; index -= 1) {
      const member = members[index];
      if (member === undefined || member.state === "removed") continue;
      const memberOutcome = await this.#rollbackMember(member, signal);
      if (memberOutcome !== "removed") {
        allRemoved = false;
      }
    }

    if (!allRemoved) return { status: "waiting" };
    await this.#removeEmptyLayoutRoot(set.layoutRoot);
    try {
      await this.#setReceipts.transitionSet(setId, "removed");
    } catch {
      return { status: "interrupted" };
    }
    return { status: "removed" };
  }

  /**
   * All-or-nothing removal across a worktree set (for archive and Settings ›
   * Worktrees › Remove). Checks every member's eligibility, cleanliness,
   * initialized submodules, and delivery (on archive) BEFORE touching any
   * member. Never force-removes an initialized submodule.
   */
  async cleanupSet(
    input: Readonly<{
      setId: string;
      confirmedByLocalUser: boolean;
      onArchive?: true;
      /** How archive cleanup handles ignored files (`.env`, `node_modules`). Absent is `"keep"`. */
      ignoredFiles?: CodeWorktreeIgnoredFilesPolicy | undefined;
    }>,
    signal: AbortSignal,
  ): Promise<ManagedWorktreeSetCleanupResult> {
    if (!input.confirmedByLocalUser && input.onArchive !== true) {
      return { status: "refused", reason: "confirmation-required" };
    }
    let loaded;
    try {
      loaded = await this.#setReceipts.loadSetWithMembers(input.setId);
    } catch {
      return { status: "interrupted" };
    }
    if (loaded === undefined) return { status: "refused", reason: "unowned" };
    const { set, members } = loaded;
    if (set.state === "removed") return { status: "removed", set, members };
    if (members.length !== set.memberReceiptIds.length) {
      return { status: "refused", reason: "mismatched" };
    }
    if (
      !recognizedManagedWorktreeSetLayoutRoot(
        set.projectMainRoot,
        set.projectId,
        set.threadId,
        set.layoutRoot,
        set.customWorktreeRoot,
      )
    ) {
      return { status: "refused", reason: "mismatched" };
    }

    interface CheckedMember {
      readonly member: ManagedWorktreeSetMemberReceipt;
      readonly observation: Extract<RepositoryIdentityObservation, { status: "available" }>;
      readonly present: boolean;
    }

    const checked: CheckedMember[] = [];

    // Phase 1: Validate EVERY member before modifying ANY member.
    for (const member of members) {
      if (member.state === "removed") continue;
      if (member.canonicalWorktreePath !== join(set.layoutRoot, member.relativePath)) {
        return { status: "refused", reason: "mismatched" };
      }

      let authority: Awaited<ReturnType<ManagedWorktreeAuthorityPort["observeCleanupEligibility"]>>;
      try {
        authority = await this.#authority.observeCleanupEligibility(
          {
            repositoryId: member.repositoryId,
            threadId: member.threadId,
            checkoutId: member.checkoutId,
          },
          signal,
        );
      } catch {
        return { status: "interrupted", set };
      }
      if (authority.status !== "eligible") return { status: "waiting", set };
      if (
        authority.repositoryId !== member.repositoryId ||
        authority.checkoutId !== member.checkoutId
      ) {
        return { status: "refused", reason: "mismatched" };
      }
      if (authority.active) return { status: "refused", reason: "active-thread" };
      if (!authority.delivered) return { status: "refused", reason: "undelivered" };

      let observation: RepositoryIdentityObservation;
      try {
        observation = await this.#repository.observe(member.canonicalRepositoryPath, signal);
      } catch {
        return { status: "interrupted", set };
      }
      if (observation.status === "failed") return { status: "waiting", set };
      if (
        observation.status !== "available" ||
        observation.repositoryId !== member.repositoryId ||
        observation.repositoryRoot !== member.canonicalRepositoryPath
      ) {
        return { status: "refused", reason: "mismatched" };
      }
      if (hasAmbiguousInventory(observation)) {
        return { status: "refused", reason: "inventory-ambiguous" };
      }

      const targets = observation.worktrees.filter(
        (worktree) =>
          worktree.status === "present" && worktree.canonicalPath === member.canonicalWorktreePath,
      );
      if (targets.length === 0) {
        if (member.state !== "cleanup-pending" && set.state !== "cleanup-pending") {
          return { status: "refused", reason: "mismatched" };
        }
        try {
          if (await this.#filesystem.pathExists(member.canonicalWorktreePath, signal)) {
            return { status: "waiting", set };
          }
        } catch {
          return { status: "interrupted", set };
        }
        checked.push({ member, observation, present: false });
        continue;
      }
      const target = targets[0];
      if (targets.length !== 1 || target === undefined) {
        return { status: "refused", reason: "inventory-ambiguous" };
      }
      if (target.detached || target.locked !== undefined || target.prunable !== undefined) {
        return { status: "refused", reason: "inventory-ambiguous" };
      }
      const expectedBranch = member.currentBranch ?? member.branchIntent;
      if (target.branch !== branchRef(expectedBranch)) {
        return { status: "refused", reason: "mismatched" };
      }

      // Check initialized submodules BEFORE dirtiness/delivery/removal: never
      // force-remove a worktree with an initialized submodule, and always name
      // the submodule even when an unpushed submodule commit marks the parent
      // gitlink modified.
      if (this.#git.listInitializedSubmodules !== undefined) {
        let subReading: Awaited<
          ReturnType<NonNullable<ManagedWorktreeGitPort["listInitializedSubmodules"]>>
        >;
        try {
          subReading = await this.#git.listInitializedSubmodules(
            member.canonicalWorktreePath,
            signal,
          );
        } catch {
          return { status: "interrupted", set };
        }
        if (subReading.status !== "observed") return { status: "waiting", set };
        if (subReading.submodules.length > 0) {
          return {
            status: "refused",
            reason: "initialized-submodule",
            submodules: subReading.submodules.map((sub) => `${member.relativePath}/${sub}`),
          };
        }
      }

      let dirty: Awaited<ReturnType<ManagedWorktreeGitPort["isDirty"]>>;
      try {
        dirty = await this.#git.isDirty(member.canonicalWorktreePath, signal);
      } catch {
        return { status: "interrupted", set };
      }
      if (dirty.status !== "observed") return { status: "waiting", set };
      if (dirty.dirty) return { status: "refused", reason: "dirty" };

      if (input.onArchive === true) {
        // Honor the person's ignored-files policy on archive cleanup just as
        // single-worktree archive cleanup does: `"keep"` (default) preserves
        // worktrees that contain ignored files such as `.env`.
        if (input.ignoredFiles !== "remove" && this.#git.hasUnrecoverableFiles !== undefined) {
          let extra: Awaited<
            ReturnType<NonNullable<ManagedWorktreeGitPort["hasUnrecoverableFiles"]>>
          >;
          try {
            extra = await this.#git.hasUnrecoverableFiles(member.canonicalWorktreePath, signal);
          } catch {
            return { status: "interrupted", set };
          }
          if (extra.status !== "observed") return { status: "waiting", set };
          if (extra.found) return { status: "refused", reason: "unrecoverable-files" };
        }
        let delivered: Awaited<ReturnType<NonNullable<ManagedWorktreeGitPort["isDelivered"]>>>;
        try {
          delivered = (await this.#git.isDelivered?.(
            {
              targetPath: member.canonicalWorktreePath,
              branch: expectedBranch,
            },
            signal,
          )) ?? { status: "observed", delivered: false };
        } catch {
          return { status: "interrupted", set };
        }
        if (delivered.status !== "observed") return { status: "waiting", set };
        let isDelivered = delivered.delivered;
        if (!isDelivered && this.#isPullRequestMerged !== undefined) {
          const targetPath = member.canonicalWorktreePath;
          isDelivered = await this.#isPullRequestMerged({
            threadId: member.threadId,
            branch: expectedBranch,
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

      checked.push({ member, observation, present: true });
    }

    // Phase 2: All checks passed — transition to cleanup-pending and remove.
    let currentSet = set;
    try {
      currentSet = await this.#setReceipts.transitionSet(set.setId, "cleanup-pending");
    } catch {
      return { status: "interrupted", set };
    }

    const finalMembers = new Map<string, ManagedWorktreeSetMemberReceipt>(
      members.map((member) => [member.receiptId, member]),
    );
    for (const item of checked) {
      let currentMember = item.member;
      try {
        currentMember = await this.#setReceipts.transitionMember(
          currentMember.receiptId,
          "cleanup-pending",
        );
      } catch {
        return { status: "interrupted", set: currentSet };
      }
      if (item.present) {
        try {
          const removed = await this.#git.removeWorktree(
            {
              repositoryRoot: item.observation.repositoryRoot,
              targetPath: currentMember.canonicalWorktreePath,
            },
            signal,
          );
          if (removed.status !== "removed") return { status: "waiting", set: currentSet };
        } catch {
          return { status: "interrupted", set: currentSet };
        }
        try {
          await this.#git.removeCheckpointRefs(
            {
              repositoryRoot: item.observation.repositoryRoot,
              checkoutId: currentMember.checkoutId,
            },
            signal,
          );
        } catch {
          // Best effort after removal.
        }
        let confirmation: RepositoryIdentityObservation;
        try {
          confirmation = await this.#repository.observe(item.observation.repositoryRoot, signal);
        } catch {
          return { status: "interrupted", set: currentSet };
        }
        if (
          confirmation.status !== "available" ||
          confirmation.repositoryId !== currentMember.repositoryId ||
          confirmation.repositoryRoot !== currentMember.canonicalRepositoryPath ||
          hasAmbiguousInventory(confirmation) ||
          confirmation.worktrees.some(
            (worktree) =>
              worktree.status === "present" &&
              worktree.canonicalPath === currentMember.canonicalWorktreePath,
          )
        ) {
          return { status: "waiting", set: currentSet };
        }
        try {
          if (await this.#filesystem.pathExists(currentMember.canonicalWorktreePath, signal)) {
            return { status: "waiting", set: currentSet };
          }
        } catch {
          return { status: "interrupted", set: currentSet };
        }
      }
      try {
        currentMember = await this.#setReceipts.transitionMember(
          currentMember.receiptId,
          "removed",
        );
        finalMembers.set(currentMember.receiptId, currentMember);
      } catch {
        return { status: "interrupted", set: currentSet };
      }
    }

    await this.#removeEmptyLayoutRoot(currentSet.layoutRoot);
    try {
      currentSet = await this.#setReceipts.transitionSet(currentSet.setId, "removed");
    } catch {
      return { status: "interrupted", set: currentSet };
    }
    return {
      status: "removed",
      set: currentSet,
      members: currentSet.memberReceiptIds
        .map((id) => finalMembers.get(id))
        .filter((member): member is ManagedWorktreeSetMemberReceipt => member !== undefined),
    };
  }

  async #rollbackMember(
    member: ManagedWorktreeSetMemberReceipt,
    signal: AbortSignal,
  ): Promise<"removed" | "waiting" | "interrupted"> {
    let observation: RepositoryIdentityObservation;
    try {
      observation = await this.#repository.observe(member.canonicalRepositoryPath, signal);
    } catch {
      return "interrupted";
    }
    if (
      observation.status !== "available" ||
      observation.repositoryId !== member.repositoryId ||
      observation.repositoryRoot !== member.canonicalRepositoryPath
    ) {
      return "waiting";
    }
    const present = observation.worktrees.some(
      (worktree) =>
        worktree.status === "present" && worktree.canonicalPath === member.canonicalWorktreePath,
    );
    // As for one worktree: unlisted but still on disk was not removed.
    if (!present && member.state === "cleanup-pending") {
      try {
        if (await this.#filesystem.pathExists(member.canonicalWorktreePath, signal)) {
          return "waiting";
        }
      } catch {
        return "interrupted";
      }
    }
    try {
      await this.#setReceipts.transitionMember(member.receiptId, "cleanup-pending");
    } catch {
      return "interrupted";
    }
    if (present) {
      try {
        const removed = await forReceipt(member.receiptId, () =>
          this.#git.removeWorktree(
            {
              repositoryRoot: observation.repositoryRoot,
              targetPath: member.canonicalWorktreePath,
              force: true,
            },
            signal,
          ),
        );
        if (removed.status !== "removed") return "waiting";
      } catch {
        return "interrupted";
      }
      try {
        await this.#git.removeCheckpointRefs(
          { repositoryRoot: observation.repositoryRoot, checkoutId: member.checkoutId },
          signal,
        );
      } catch {
        // Best effort.
      }
    }
    await this.#deleteCreatedBranch(member, observation, signal);
    try {
      await this.#setReceipts.transitionMember(member.receiptId, "removed");
    } catch {
      return "interrupted";
    }
    return "removed";
  }

  async #deleteCreatedBranch(
    member: ManagedWorktreeSetMemberReceipt,
    observation: Extract<RepositoryIdentityObservation, { status: "available" }>,
    signal: AbortSignal,
  ): Promise<void> {
    const branch = member.branchIntent;
    if (
      observation.worktrees.some(
        (worktree) =>
          worktree.status === "present" &&
          worktree.canonicalPath !== member.canonicalWorktreePath &&
          worktree.branch === branchRef(branch),
      )
    ) {
      return;
    }
    try {
      if (!(await this.#git.branchExists(member.canonicalRepositoryPath, branch, signal))) return;
      const tip = await this.#git.resolveRef(
        member.canonicalRepositoryPath,
        branchRef(branch),
        signal,
      );
      if (tip.status !== "resolved" || tip.oid !== member.expectedHead) return;
      await this.#git.deleteBranch?.(
        { repositoryRoot: member.canonicalRepositoryPath, branch },
        signal,
      );
    } catch {
      // Best effort; branch stays rather than risking loss.
    }
  }

  async #confirmCreatedMember(
    member: ManagedWorktreeSetMemberInput,
    targetPath: string,
    branchIntent: string,
    signal: AbortSignal,
  ): Promise<"ready" | "waiting" | "interrupted"> {
    let observation: RepositoryIdentityObservation;
    try {
      observation = await this.#repository.observe(member.repositoryRoot, signal);
    } catch {
      return "interrupted";
    }
    if (
      observation.status !== "available" ||
      observation.repositoryId !== member.repositoryId ||
      observation.repositoryRoot !== member.repositoryRoot
    ) {
      return "waiting";
    }
    const targets = observation.worktrees.filter(
      (worktree) => worktree.status === "present" && worktree.canonicalPath === targetPath,
    );
    const target = targets[0];
    if (targets.length !== 1 || target === undefined) return "waiting";
    return !target.detached &&
      target.locked === undefined &&
      target.prunable === undefined &&
      target.branch === branchRef(branchIntent) &&
      target.head === member.startPoint
      ? "ready"
      : "waiting";
  }

  async #observeCreationContext(
    input: ManagedWorktreeSetCreationInput,
    signal: AbortSignal,
  ): Promise<FreshSetContextResult> {
    if (
      !validIntent(input.branchIntent, 255) ||
      input.members.length === 0 ||
      input.members.length > 16
    ) {
      return { status: "refused", reason: "invalid-intent" };
    }
    const seenRepositories = new Set<string>();
    for (const member of input.members) {
      if (!validOid(member.startPoint) || seenRepositories.has(String(member.repositoryId))) {
        return { status: "refused", reason: "invalid-intent" };
      }
      seenRepositories.add(String(member.repositoryId));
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
      parentPath = dirname(input.projectMainRoot);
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
    if (parentObservation.status !== "available") {
      return {
        status: "refused",
        reason: configuredLocation !== undefined ? "location-unavailable" : "repository-mismatch",
      };
    }
    if (configuredLocation !== undefined) {
      const canonicalRoot = parentObservation.parent.canonicalPath;
      if (
        isFilesystemRoot(canonicalRoot) ||
        isInsidePath(canonicalRoot, input.projectMainRoot) ||
        input.members.some((member) => isInsidePath(canonicalRoot, member.repositoryRoot))
      ) {
        return { status: "refused", reason: "location-unavailable" };
      }
      customWorktreeRoot = canonicalRoot;
    } else if (parentObservation.parent.canonicalPath !== parentPath) {
      return { status: "refused", reason: "repository-mismatch" };
    }

    const layoutRoot = managedWorktreeSetLayoutRoot(
      input.projectMainRoot,
      String(input.projectId),
      String(input.threadId),
      customWorktreeRoot,
    );
    try {
      if (await this.#filesystem.pathExists(layoutRoot, signal)) {
        return { status: "refused", reason: "path-collision" };
      }
    } catch {
      return { status: "interrupted" };
    }

    const relativePaths = deriveSetMemberRelativePaths(
      input.members.map((member) => ({ canonicalRoot: member.repositoryRoot })),
    );
    const observedMembers: Array<{
      readonly member: ManagedWorktreeSetMemberInput;
      readonly relativePath: string;
      readonly targetPath: string;
      readonly observation: Extract<RepositoryIdentityObservation, { status: "available" }>;
    }> = [];

    // Observe every repository and check path collisions across all members.
    for (let index = 0; index < input.members.length; index += 1) {
      const member = input.members[index];
      const relativePath = relativePaths[index];
      if (member === undefined || relativePath === undefined) {
        return { status: "refused", reason: "invalid-intent" };
      }
      const targetPath = join(layoutRoot, relativePath);

      let observation: RepositoryIdentityObservation;
      try {
        observation = await this.#repository.observe(member.repositoryRoot, signal);
      } catch {
        return { status: "interrupted" };
      }
      if (observation.status === "failed") return { status: "waiting" };
      if (
        observation.status !== "available" ||
        observation.repositoryId !== member.repositoryId ||
        observation.repositoryRoot !== member.repositoryRoot
      ) {
        return { status: "refused", reason: "repository-mismatch" };
      }
      if (hasAmbiguousInventory(observation)) {
        return { status: "refused", reason: "inventory-ambiguous" };
      }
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
      } catch {
        return { status: "interrupted" };
      }
      observedMembers.push({ member, relativePath, targetPath, observation });
    }

    // Check branch collision across EVERY chosen repository FIRST before
    // issuing any grant or creating any worktree.
    for (const entry of observedMembers) {
      try {
        if (
          await this.#git.branchExists(entry.observation.repositoryRoot, input.branchIntent, signal)
        ) {
          return { status: "refused", reason: "branch-collision" };
        }
        const names = await this.#git.listBranchNames?.(entry.observation.repositoryRoot, signal);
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
    }

    const members: FreshMemberContext[] = observedMembers.map((entry) => ({
      member: entry.member,
      relativePath: entry.relativePath,
      targetPath: entry.targetPath,
      source:
        entry.member.sourceMode === "origin"
          ? {
              mode: "origin",
              branch: entry.member.sourceBranch,
              ...(entry.member.remoteName === undefined
                ? {}
                : { remoteName: entry.member.remoteName }),
              resolvedHead: entry.member.startPoint,
              ...(entry.member.fetchedAt === undefined
                ? {}
                : { fetchedAt: entry.member.fetchedAt }),
            }
          : {
              mode: "local",
              branch: entry.member.sourceBranch,
              resolvedHead: entry.member.startPoint,
              ...(entry.member.remoteName === undefined
                ? {}
                : { remoteName: entry.member.remoteName }),
            },
    }));

    return {
      status: "available",
      context: {
        layoutRoot,
        ...(customWorktreeRoot === undefined ? {} : { customWorktreeRoot }),
        parent: parentObservation.parent,
        members,
      },
    };
  }
}

function isFilesystemRoot(path: string): boolean {
  const resolved = resolve(path);
  return resolved === dirname(resolved);
}

function isInsidePath(candidate: string, ancestor: string): boolean {
  const rel = relative(resolve(ancestor), resolve(candidate));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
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
