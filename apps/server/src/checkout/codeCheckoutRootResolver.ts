import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  decodeCodeRepositoryId,
  type CodeCheckoutId,
  type CodeCheckoutIdentity,
  type CodeRepositoryId,
  type ThreadWithCheckout,
  type Project,
} from "@octant/contracts";
import { folderContainsPath, projectExtraFolderRoots } from "@octant/domain";
import { createHash } from "node:crypto";
import type { ExternalLinkedWorktreeBinding } from "./externalLinkedWorktreeStore";
import type { ManagedWorktreeReceipt } from "./managedWorktreeReceiptStore";
import { readyWorktreeSet, type LoadedManagedWorktreeSet } from "./managedWorktreeSetReceiptStore";
import {
  deriveExistingWorktreeCheckoutId,
  type ObservedGitWorktree,
  type RepositoryIdentityObservation,
} from "./repositoryIdentity";

/**
 * Identity of a folder that stands in for a repository. There is no Git
 * common directory to digest, so the repository id digests the canonical
 * root instead, and the checkout id follows the same derivation the existing
 * worktree uses so both are reproducible from the Project binding alone.
 */
export function plainFolderCheckoutIdentity(input: {
  readonly projectId: string;
  readonly bindingRevisionId: string;
  readonly canonicalRoot: string;
}): { readonly repositoryId: CodeRepositoryId; readonly checkoutId: CodeCheckoutId } {
  const repositoryId = decodeCodeRepositoryId(
    `repo_${createHash("sha256")
      .update("octant.plain-folder-repository.v1\0")
      .update(input.canonicalRoot)
      .digest("hex")}`,
  );
  return {
    repositoryId,
    checkoutId: deriveExistingWorktreeCheckoutId({ ...input, repositoryId }),
  };
}

/**
 * Whether `checkoutId` is the deterministic checkout id for the checkout Project's
 * own main folder (`canonicalRoot`) under the thread's binding revision and
 * repository. Any `existing-worktree` checkout whose id does not match is NOT
 * the Project's main folder and must never fall back to it.
 */
export function isProjectMainExistingWorktree(input: {
  readonly projectId: string;
  readonly bindingRevisionId: string;
  readonly repositoryId: string;
  readonly checkoutId: string;
  readonly canonicalRoot: string;
}): boolean {
  const expected = deriveExistingWorktreeCheckoutId({
    projectId: input.projectId,
    bindingRevisionId: input.bindingRevisionId,
    repositoryId: input.repositoryId,
    canonicalRoot: input.canonicalRoot,
  });
  return String(input.checkoutId) === String(expected);
}

/**
 * Whether a thread's `existing-worktree` checkout refers to a user-created
 * linked Git worktree outside the Project's own main folder.
 */
export function isExternalLinkedWorktreeCheckout(input: {
  readonly thread: Pick<
    ThreadWithCheckout,
    "projectId" | "bindingRevisionId" | "repositoryId" | "checkoutId"
  >;
  readonly checkout: CodeCheckoutIdentity | undefined;
  readonly project: Project | undefined;
  readonly loadExternalLinkedWorktreeSync?: (
    checkoutId: string,
  ) => ExternalLinkedWorktreeBinding | undefined;
}): boolean {
  const { thread, checkout, project } = input;
  if (checkout?.kind !== "existing-worktree") return false;
  if (input.loadExternalLinkedWorktreeSync?.(String(checkout.id)) !== undefined) {
    return true;
  }
  if (project?.type !== THREAD_ROUTE.checkout) return false;
  const revision = project.bindingHistory.at(-1);
  if (revision === undefined || String(revision.revisionId) !== String(thread.bindingRevisionId)) {
    return false;
  }
  return !isProjectMainExistingWorktree({
    projectId: String(thread.projectId),
    bindingRevisionId: String(thread.bindingRevisionId),
    repositoryId: String(thread.repositoryId),
    checkoutId: String(checkout.id),
    canonicalRoot: project.binding.canonicalRoot,
  });
}

/**
 * A branch checkout is identified by its branch; HEAD advancing through
 * ordinary commits keeps it the same checkout. A detached checkout has no
 * name, so its OID is its identity and must match exactly.
 */
export function observedCheckoutHeadMatches(
  observed: { readonly detached: boolean; readonly head: string; readonly branch?: string },
  expected: CodeCheckoutIdentity["head"],
): boolean {
  if (expected.kind === "none") return false;
  return expected.kind === "detached"
    ? observed.detached && observed.head === expected.oid
    : !observed.detached && observed.branch === `refs/heads/${expected.name}`;
}

export type ResolvedCodeCheckoutRoot =
  | Readonly<{
      kind: "project-main";
      rootPath: string;
      observedRepositoryRoot: string;
    }>
  | Readonly<{
      kind: "external-linked-worktree";
      rootPath: string;
      observedRepositoryRoot: string;
      mainRepositoryRoot: string;
      binding: ExternalLinkedWorktreeBinding;
    }>
  | Readonly<{
      kind: "managed-worktree";
      rootPath: string;
      observedRepositoryRoot: string;
      owningExtraFolder?: string;
    }>
  | Readonly<{
      kind: "plain-folder";
      rootPath: string;
    }>;

export interface ResolveCodeCheckoutRootInput {
  readonly thread: Pick<
    ThreadWithCheckout,
    "id" | "projectId" | "bindingRevisionId" | "repositoryId" | "checkoutId"
  >;
  readonly checkout: CodeCheckoutIdentity | undefined;
  readonly project: Project | undefined;
  readonly loadManagedReceipt?: (
    receiptId: string,
  ) => Promise<
    | Pick<
        ManagedWorktreeReceipt,
        | "receiptId"
        | "state"
        | "threadId"
        | "checkoutId"
        | "repositoryId"
        | "canonicalRepositoryPath"
        | "canonicalWorktreePath"
      >
    | undefined
  >;
  readonly loadManagedSetForThread?: (
    threadId: string,
  ) => Promise<LoadedManagedWorktreeSet | undefined>;
  readonly loadExternalLinkedWorktree?: (
    checkoutId: string,
  ) => Promise<ExternalLinkedWorktreeBinding | undefined>;
  /**
   * Live repository observer (`git worktree list --porcelain -z`). When
   * supplied and not skipped by the caller, verifies that an external linked
   * worktree is still present, unlocked, non-prunable, and belongs to the
   * Project's repository. Any failure fails closed (`undefined`).
   */
  readonly observeRepository?: (
    repositoryRoot: string,
    signal: AbortSignal,
  ) => Promise<RepositoryIdentityObservation>;
  readonly signal?: AbortSignal;
  /**
   * When true, skips calling `observeRepository` for an external linked
   * worktree because the caller performs the repository observation itself
   * immediately afterward.
   */
  readonly skipRepositoryObservation?: boolean;
  /**
   * When true (with `observeRepository`), also requires the observed worktree's
   * HEAD to match `checkout.head`.
   */
  readonly requireHeadMatch?: boolean;
}

function projectCoversRepository(
  project: Extract<Project, { readonly type: typeof THREAD_ROUTE.checkout }>,
  repoPath: string,
): { readonly covered: boolean; readonly owningExtraFolder?: string } {
  const repositoryRoot = project.binding.canonicalRoot;
  if (repoPath === repositoryRoot || folderContainsPath(repositoryRoot, repoPath)) {
    return { covered: true };
  }
  const extra = projectExtraFolderRoots(project).find(
    (folder) => folder === repoPath || folderContainsPath(folder, repoPath),
  );
  return extra === undefined ? { covered: false } : { covered: true, owningExtraFolder: extra };
}

function bindingMatchesThreadCheckout(
  binding: ExternalLinkedWorktreeBinding,
  thread: ResolveCodeCheckoutRootInput["thread"],
  checkout: CodeCheckoutIdentity,
  repositoryRoot: string,
): boolean {
  if (
    String(binding.checkoutId) !== String(checkout.id) ||
    String(binding.projectId) !== String(thread.projectId) ||
    String(binding.bindingRevisionId) !== String(thread.bindingRevisionId) ||
    String(binding.repositoryId) !== String(thread.repositoryId) ||
    String(binding.repositoryId) !== String(checkout.repositoryId) ||
    binding.canonicalRepositoryPath !== repositoryRoot ||
    binding.canonicalWorktreePath === repositoryRoot
  ) {
    return false;
  }
  const derived = deriveExistingWorktreeCheckoutId({
    projectId: String(thread.projectId),
    bindingRevisionId: String(thread.bindingRevisionId),
    repositoryId: String(thread.repositoryId),
    canonicalRoot: binding.canonicalWorktreePath,
  });
  return String(derived) === String(checkout.id);
}

/**
 * Finds the live observed worktree entry matching `rootPath` inside a Git
 * repository observation. Fails closed if missing, prunable, or locked.
 */
export function findObservedPresentWorktree(
  observation: RepositoryIdentityObservation,
  expected: {
    readonly repositoryId: string;
    readonly observedRepositoryRoot: string;
    readonly rootPath: string;
    readonly requiredSiblingRoot?: string;
    readonly head?: CodeCheckoutIdentity["head"];
  },
): Extract<ObservedGitWorktree, { readonly status: "present" }> | undefined {
  if (
    observation.status !== "available" ||
    observation.repositoryId !== expected.repositoryId ||
    observation.repositoryRoot !== expected.observedRepositoryRoot
  ) {
    return undefined;
  }
  if (
    expected.requiredSiblingRoot !== undefined &&
    !observation.worktrees.some(
      (candidate) =>
        candidate.status === "present" && candidate.canonicalPath === expected.requiredSiblingRoot,
    )
  ) {
    return undefined;
  }
  const observed =
    observation.worktrees.find(
      (candidate): candidate is Extract<ObservedGitWorktree, { readonly status: "present" }> =>
        candidate.status === "present" && candidate.canonicalPath === expected.rootPath,
    ) ??
    (observation.checkout.canonicalPath === expected.rootPath ? observation.checkout : undefined);
  if (observed === undefined || observed.locked !== undefined || observed.prunable !== undefined) {
    return undefined;
  }
  if (expected.head !== undefined && !observedCheckoutHeadMatches(observed, expected.head)) {
    return undefined;
  }
  return observed;
}

/**
 * Single shared fail-closed checkout-root resolver for every Code surface on
 * the host.
 *
 * - `remote-root`: always `undefined` (never a local folder).
 * - `plain-folder`: resolves to `project.binding.canonicalRoot` only when the
 *   derived plain-folder checkout and repository ids match.
 * - `managed-worktree`: resolves only via a `ready` managed-worktree receipt or
 *   fully `ready` worktree set matching this thread, checkout, and Project.
 * - `existing-worktree`: resolves to `project.binding.canonicalRoot` ONLY when
 *   `checkout.id` matches `deriveExistingWorktreeCheckoutId` for the Project's
 *   main folder. Any other `existing-worktree` resolves ONLY via a valid
 *   non-managed `ExternalLinkedWorktreeBinding` (verified live against
 *   `git worktree list --porcelain -z` when `observeRepository` is provided)
 *   and NEVER falls back to `project.binding.canonicalRoot`.
 */
export async function resolveCodeCheckoutRoot(
  input: ResolveCodeCheckoutRootInput,
): Promise<ResolvedCodeCheckoutRoot | undefined> {
  const { thread, checkout, project } = input;
  if (
    checkout === undefined ||
    project?.type !== THREAD_ROUTE.checkout ||
    project.lifecycle !== "active"
  ) {
    return undefined;
  }
  const revision = project.bindingHistory.at(-1);
  if (
    revision === undefined ||
    String(revision.revisionId) !== String(thread.bindingRevisionId) ||
    (revision.currentBinding !== undefined &&
      revision.currentBinding.canonicalRoot !== project.binding.canonicalRoot)
  ) {
    return undefined;
  }
  if (thread.checkoutId !== undefined && String(checkout.id) !== String(thread.checkoutId)) {
    return undefined;
  }
  const repositoryRoot = project.binding.canonicalRoot;

  if (checkout.kind === "remote-root") {
    return undefined;
  }

  if (checkout.kind === "plain-folder") {
    const plain = plainFolderCheckoutIdentity({
      projectId: String(thread.projectId),
      bindingRevisionId: String(thread.bindingRevisionId),
      canonicalRoot: repositoryRoot,
    });
    if (
      String(checkout.id) !== String(plain.checkoutId) ||
      String(checkout.repositoryId) !== String(plain.repositoryId) ||
      String(thread.repositoryId) !== String(plain.repositoryId)
    ) {
      return undefined;
    }
    return { kind: "plain-folder", rootPath: repositoryRoot };
  }

  if (String(checkout.repositoryId) !== String(thread.repositoryId)) {
    return undefined;
  }

  if (checkout.kind === "existing-worktree") {
    if (
      isProjectMainExistingWorktree({
        projectId: String(thread.projectId),
        bindingRevisionId: String(thread.bindingRevisionId),
        repositoryId: String(thread.repositoryId),
        checkoutId: String(checkout.id),
        canonicalRoot: repositoryRoot,
      })
    ) {
      return {
        kind: "project-main",
        rootPath: repositoryRoot,
        observedRepositoryRoot: repositoryRoot,
      };
    }
    // Non-main existing-worktree: resolve strictly via its non-managed external
    // linked-worktree binding and NEVER fall back to `repositoryRoot`.
    const binding = await input
      .loadExternalLinkedWorktree?.(String(checkout.id))
      .catch(() => undefined);
    if (
      binding === undefined ||
      !bindingMatchesThreadCheckout(binding, thread, checkout, repositoryRoot)
    ) {
      return undefined;
    }
    if (input.observeRepository !== undefined && input.skipRepositoryObservation !== true) {
      const isAborted = () => input.signal?.aborted === true;
      if (isAborted()) return undefined;
      let observation: RepositoryIdentityObservation;
      try {
        // Observe the linked worktree itself rather than only `repositoryRoot`:
        // if the user deleted the worktree without `git worktree prune` and
        // initialized an unrelated Git repository at the same path, observing
        // `repositoryRoot` alone still lists the stale path as present, whereas
        // observing the linked worktree verifies its own `.git` common dir
        // matches `checkout.repositoryId` AND that `repositoryRoot` still
        // appears in the same repository's worktree inventory.
        observation = await input.observeRepository(
          binding.canonicalWorktreePath,
          input.signal ?? new AbortController().signal,
        );
      } catch {
        return undefined;
      }
      if (isAborted()) return undefined;
      const present = findObservedPresentWorktree(observation, {
        repositoryId: String(checkout.repositoryId),
        observedRepositoryRoot: binding.canonicalWorktreePath,
        rootPath: binding.canonicalWorktreePath,
        requiredSiblingRoot: repositoryRoot,
        ...(input.requireHeadMatch === true ? { head: checkout.head } : {}),
      });
      if (present === undefined) return undefined;
    }
    return {
      kind: "external-linked-worktree",
      rootPath: binding.canonicalWorktreePath,
      observedRepositoryRoot: binding.canonicalWorktreePath,
      mainRepositoryRoot: repositoryRoot,
      binding,
    };
  }

  // `managed-worktree`
  if (input.loadManagedReceipt === undefined && input.loadManagedSetForThread === undefined) {
    return undefined;
  }
  const receipt = await input
    .loadManagedReceipt?.(String(checkout.ownershipReceiptId))
    .catch(() => undefined);
  if (receipt !== undefined) {
    if (
      receipt.state !== "ready" ||
      String(receipt.receiptId) !== String(checkout.ownershipReceiptId) ||
      String(receipt.threadId) !== String(thread.id) ||
      String(receipt.checkoutId) !== String(checkout.id) ||
      String(receipt.repositoryId) !== String(thread.repositoryId) ||
      String(receipt.repositoryId) !== String(checkout.repositoryId) ||
      receipt.canonicalRepositoryPath !== repositoryRoot
    ) {
      return undefined;
    }
    return {
      kind: "managed-worktree",
      rootPath: receipt.canonicalWorktreePath,
      observedRepositoryRoot: repositoryRoot,
    };
  }
  if (input.loadManagedSetForThread === undefined) return undefined;
  const loadedSet = await input.loadManagedSetForThread(String(thread.id)).catch(() => undefined);
  const readySet = readyWorktreeSet(loadedSet);
  if (
    readySet === undefined ||
    String(readySet.primary.receiptId) !== String(checkout.ownershipReceiptId) ||
    String(readySet.primary.threadId) !== String(thread.id) ||
    String(readySet.primary.checkoutId) !== String(checkout.id) ||
    String(readySet.primary.repositoryId) !== String(thread.repositoryId) ||
    String(readySet.primary.repositoryId) !== String(checkout.repositoryId)
  ) {
    return undefined;
  }
  const coverage = projectCoversRepository(project, readySet.primary.canonicalRepositoryPath);
  if (!coverage.covered) return undefined;
  return {
    kind: "managed-worktree",
    rootPath: readySet.primary.canonicalWorktreePath,
    observedRepositoryRoot: readySet.primary.canonicalRepositoryPath,
    ...(coverage.owningExtraFolder === undefined
      ? {}
      : { owningExtraFolder: coverage.owningExtraFolder }),
  };
}

/**
 * Synchronous path resolver for synchronous host surfaces (language-server
 * folder taint checks, Apple restart receipt reconciliation). Resolves an
 * `existing-worktree` to `project.binding.canonicalRoot` ONLY when its id
 * matches the main folder's derived checkout id, and otherwise resolves ONLY
 * through a validated `ExternalLinkedWorktreeBinding`. Fails closed (`undefined`)
 * on any mismatch and never falls back to `project.binding.canonicalRoot`.
 */
export function resolveCodeCheckoutRootPathSync(input: {
  readonly thread: Pick<
    ThreadWithCheckout,
    "id" | "projectId" | "bindingRevisionId" | "repositoryId" | "checkoutId"
  >;
  readonly checkout: CodeCheckoutIdentity | undefined;
  readonly project: Project | undefined;
  readonly resolveManagedWorktreePathSync?: (
    repositoryRoot: string,
    repositoryId: string,
    threadId: string,
    checkoutId: string,
  ) => string | undefined;
  readonly loadExternalLinkedWorktreeSync?: (
    checkoutId: string,
  ) => ExternalLinkedWorktreeBinding | undefined;
}): string | undefined {
  const { thread, checkout, project } = input;
  if (
    checkout === undefined ||
    project?.type !== THREAD_ROUTE.checkout ||
    project.lifecycle !== "active"
  ) {
    return undefined;
  }
  const revision = project.bindingHistory.at(-1);
  if (
    revision === undefined ||
    String(revision.revisionId) !== String(thread.bindingRevisionId) ||
    (revision.currentBinding !== undefined &&
      revision.currentBinding.canonicalRoot !== project.binding.canonicalRoot)
  ) {
    return undefined;
  }
  if (thread.checkoutId !== undefined && String(checkout.id) !== String(thread.checkoutId))
    return undefined;
  const repositoryRoot = project.binding.canonicalRoot;
  if (checkout.kind === "remote-root") return undefined;
  if (checkout.kind === "plain-folder") {
    const plain = plainFolderCheckoutIdentity({
      projectId: String(thread.projectId),
      bindingRevisionId: String(thread.bindingRevisionId),
      canonicalRoot: repositoryRoot,
    });
    return String(checkout.id) === String(plain.checkoutId) &&
      String(checkout.repositoryId) === String(plain.repositoryId) &&
      String(thread.repositoryId) === String(plain.repositoryId)
      ? repositoryRoot
      : undefined;
  }
  if (String(checkout.repositoryId) !== String(thread.repositoryId)) return undefined;
  if (checkout.kind === "managed-worktree") {
    return input.resolveManagedWorktreePathSync?.(
      repositoryRoot,
      String(thread.repositoryId),
      String(thread.id),
      String(checkout.id),
    );
  }
  if (
    isProjectMainExistingWorktree({
      projectId: String(thread.projectId),
      bindingRevisionId: String(thread.bindingRevisionId),
      repositoryId: String(thread.repositoryId),
      checkoutId: String(checkout.id),
      canonicalRoot: repositoryRoot,
    })
  ) {
    return repositoryRoot;
  }
  const binding = input.loadExternalLinkedWorktreeSync?.(String(checkout.id));
  if (
    binding === undefined ||
    !bindingMatchesThreadCheckout(binding, thread, checkout, repositoryRoot)
  ) {
    return undefined;
  }
  return binding.canonicalWorktreePath;
}
