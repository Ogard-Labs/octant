import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { decodeCodeCheckoutId, decodeCodeRepositoryId, type Project } from "@octant/contracts";
import { projectExtraFolderRoots } from "@octant/domain";
import type {
  CodeForkFiles,
  ManagedCheckoutThreadCleanupOutcome,
  ManagedCheckoutThreadCommitOutcome,
  ManagedCheckoutThreadCreationInput,
  ManagedCheckoutThreadCreationPort,
  ManagedCheckoutThreadPrepareOutcome,
  ManagedCheckoutThreadPreparation,
} from "./checkoutThreadService";
import type { ManagedWorktreeReceiptStore } from "./managedWorktreeReceiptStore";
import type {
  ManagedWorktreeRepositoryPort,
  ManagedWorktreeRollbackResult,
  ManagedWorktreeService,
} from "./managedWorktreeService";
import type { ManagedWorktreeSetReceiptStore } from "./managedWorktreeSetReceiptStore";
import type { ManagedWorktreeSetService } from "./managedWorktreeSetService";
import { managedWorktreeHostScope } from "./managedWorktreeHostScope";
import { discoverProjectRepositories } from "./projectRepositoryDiscovery";

export interface ManagedCheckoutThreadCreationDeps {
  readonly readProject: (
    projectId: ManagedCheckoutThreadCreationInput["projectId"],
  ) => Project | undefined;
  readonly service: ManagedWorktreeService;
  readonly setService?: ManagedWorktreeSetService;
  readonly repository: ManagedWorktreeRepositoryPort;
  readonly clock: () => string;
  readonly homeDirectory?: () => string;
  readonly runDependencyClone?: (receiptId: string, clone: () => Promise<void>) => Promise<void>;
  /**
   * Lays a fork's files over the fresh worktree. Absent where the host cannot
   * write Git trees, in which case a fork refuses rather than starting from
   * its last commit and silently losing the work it was forked to continue.
   */
  readonly applySourceFiles?: (
    input: Readonly<{ worktreeRoot: string; files: CodeForkFiles }>,
    signal: AbortSignal,
  ) => Promise<"applied" | "failed">;
}

/** Derived under this host's own label (see `managedWorktreeHostScope`). */
export function deriveManagedWorktreeCheckoutId(input: {
  readonly repositoryId: string;
  readonly threadId: string;
}) {
  return checkoutIdUnder(managedWorktreeHostScope().checkoutLabel, input);
}

/**
 * Whether a managed worktree's checkout id is one this host derives for the
 * thread, or derived before it had names of its own.
 */
export function recognizedManagedWorktreeCheckoutId(
  input: { readonly repositoryId: string; readonly threadId: string },
  checkoutId: string,
): boolean {
  return managedWorktreeHostScope().recognized.some(
    (names) => String(checkoutIdUnder(names.checkoutLabel, input)) === checkoutId,
  );
}

/**
 * The folder of a thread's managed worktree, from what its checkout id says
 * it was made under, without reading its receipt: a worktree Nightly's own
 * host made before it had a folder of its own is in the folder it used then.
 */
export function managedThreadFolder(
  repositoryRoot: string,
  repositoryId: string,
  threadId: string,
  checkoutId: string,
): string {
  const scope = managedWorktreeHostScope();
  const names =
    scope.recognized.find(
      (candidate) =>
        String(checkoutIdUnder(candidate.checkoutLabel, { repositoryId, threadId })) === checkoutId,
    ) ?? scope;
  return join(dirname(repositoryRoot), names.folderName, repositoryId, threadId);
}

function checkoutIdUnder(
  label: string,
  input: { readonly repositoryId: string; readonly threadId: string },
) {
  const digest = createHash("sha256")
    .update(`${label}\0`)
    .update(input.repositoryId)
    .update("\0")
    .update(input.threadId)
    .digest("hex")
    .slice(0, 32);
  return decodeCodeCheckoutId(
    `${digest.slice(0, 8)}-${digest.slice(8, 12)}-4${digest.slice(13, 16)}-8${digest.slice(17, 20)}-${digest.slice(20)}`,
  );
}

function resolveCodeProject(
  deps: ManagedCheckoutThreadCreationDeps,
  input: ManagedCheckoutThreadCreationInput,
): Extract<Project, { readonly type: typeof THREAD_ROUTE.checkout }> | undefined {
  const project = deps.readProject(input.projectId);
  if (project?.type !== THREAD_ROUTE.checkout) return undefined;
  const revision = project.bindingHistory.at(-1);
  if (revision === undefined || revision.revisionId !== input.bindingRevisionId) return undefined;
  return project;
}

function resolveBindingRoot(
  deps: ManagedCheckoutThreadCreationDeps,
  input: ManagedCheckoutThreadCreationInput,
): string | undefined {
  return resolveCodeProject(deps, input)?.binding.canonicalRoot;
}

/**
 * Authorized managed-worktree checkout thread creation reachable through the common
 * Code command path (window capability), not the desktop-only bridge.
 *
 * The port is deliberately two-phase so the command handler can run every
 * decidable authorization before any mutation:
 * - `prepare` resolves the exact source object ID (fetching remote-tracking refs
 *   only) and derives the managed checkout context, without creating a grant,
 *   receipt, or worktree.
 * - `commit` plans the grant, creates the worktree on the confirmed delivery
 *   branch from the resolved source, and confirms the exact HEAD. Dependency
 *   cloning waits for the caller to journal the binding.
 * - `cleanup` rolls back a created-but-unbound worktree.
 *
 * The user's existing checkout, index, working tree, and local branch refs are
 * never mutated.
 */
export function createManagedCheckoutThreadCreationPort(
  deps: ManagedCheckoutThreadCreationDeps,
): ManagedCheckoutThreadCreationPort {
  const afterBinding = (
    receiptId: string,
    clone: (() => Promise<void>) | undefined,
  ): Readonly<{ cloneDependencies?: () => Promise<void> }> => {
    if (clone === undefined) return {};
    const run = deps.runDependencyClone;
    return { cloneDependencies: run === undefined ? clone : () => run(receiptId, clone) };
  };

  const previewOne = async (
    input: {
      readonly repositoryId: ReturnType<typeof decodeCodeRepositoryId>;
      readonly repositoryRoot: string;
      readonly sourceBranch: string;
      readonly fallbackBranch?: string;
      readonly sourceRevision?: string;
      readonly startFromOrigin: boolean;
      readonly remoteName?: string;
    },
    signal: AbortSignal,
  ) => {
    const refIntent = input.sourceRevision ?? `refs/heads/${input.sourceBranch}`;
    const startFromOrigin = input.sourceRevision === undefined && input.startFromOrigin;
    let preview = await deps.service.previewSource(
      {
        repositoryId: input.repositoryId,
        repositoryRoot: input.repositoryRoot,
        refIntent,
        startFromOrigin,
        ...(input.remoteName === undefined ? {} : { remoteName: input.remoteName }),
      },
      signal,
    );
    let resolvedSourceBranch = input.sourceRevision ?? input.sourceBranch;
    if (
      preview.status === "failed" &&
      preview.reason === "ref-unavailable" &&
      input.fallbackBranch !== undefined &&
      input.fallbackBranch !== input.sourceBranch &&
      input.sourceRevision === undefined &&
      !startFromOrigin
    ) {
      preview = await deps.service.previewSource(
        {
          repositoryId: input.repositoryId,
          repositoryRoot: input.repositoryRoot,
          refIntent: `refs/heads/${input.fallbackBranch}`,
          startFromOrigin: false,
        },
        signal,
      );
      resolvedSourceBranch = input.fallbackBranch;
    }
    return { preview, resolvedSourceBranch };
  };

  return {
    prepare: async (
      input: ManagedCheckoutThreadCreationInput,
      signal: AbortSignal,
    ): Promise<ManagedCheckoutThreadPrepareOutcome> => {
      const project = resolveCodeProject(deps, input);
      if (project === undefined) return { status: "refused", reason: "repository-mismatch" };
      const repositoryRoot = project.binding.canonicalRoot;

      if (input.repositories !== undefined && input.repositories.length > 0) {
        if (input.sourceFiles !== undefined || input.sourceRevision !== undefined) {
          return { status: "refused", reason: "invalid-intent" };
        }
        const discovered = await discoverProjectRepositories(
          {
            projectId: input.projectId,
            bindingRevisionId: input.bindingRevisionId,
            mainRoot: repositoryRoot,
            extraFolders: projectExtraFolderRoots(project),
            homeDirectory: deps.homeDirectory?.() ?? homedir(),
            strict: false,
          },
          { repository: deps.repository },
          signal,
        );
        const byId = new Map(
          discovered.repositories.map((repo) => [String(repo.repositoryId), repo] as const),
        );
        const selectedRepos = [];
        for (const selection of input.repositories) {
          const matched = byId.get(String(selection.repositoryId));
          if (matched === undefined) {
            return { status: "refused", reason: "repository-mismatch" };
          }
          selectedRepos.push({ selection, repo: matched });
        }
        // Single-repository Project selecting only its own main folder keeps
        // the exact single-repository path and receipt.
        const isSingleMainRepo =
          selectedRepos.length === 1 && selectedRepos[0]?.repo.canonicalRoot === repositoryRoot;
        if (!isSingleMainRepo) {
          if (deps.setService === undefined) {
            return { status: "refused", reason: "unavailable" };
          }
          const resolvedMembers = [];
          for (const { selection, repo } of selectedRepos) {
            const fallbackBranch = repo.head.kind === "branch" ? String(repo.head.name) : undefined;
            const explicitBranch = selection.sourceBranch;
            const { preview, resolvedSourceBranch } = await previewOne(
              {
                repositoryId: repo.repositoryId,
                repositoryRoot: repo.canonicalRoot,
                sourceBranch: explicitBranch ?? input.sourceBranch,
                ...(explicitBranch === undefined && fallbackBranch !== undefined
                  ? { fallbackBranch }
                  : {}),
                startFromOrigin: selection.startFromOrigin ?? input.startFromOrigin,
                ...((selection.remoteName ?? input.remoteName) === undefined
                  ? {}
                  : { remoteName: selection.remoteName ?? input.remoteName }),
              },
              signal,
            );
            if (preview.status === "failed") {
              if (preview.reason === "cancelled") return { status: "interrupted" };
              if (preview.reason === "unavailable" || preview.reason === "fetch-rejected") {
                return { status: "refused", reason: "fetch-rejected" };
              }
              return {
                status: "refused",
                reason: preview.reason === "ambiguous-ref" ? "ref-ambiguous" : preview.reason,
              };
            }
            resolvedMembers.push({
              repositoryId: repo.repositoryId,
              checkoutId: deriveManagedWorktreeCheckoutId({
                repositoryId: String(repo.repositoryId),
                threadId: String(input.threadId),
              }),
              repositoryRoot: repo.canonicalRoot,
              label: repo.name,
              resolvedHead: preview.resolvedHead,
              mode: preview.status,
              sourceBranch: resolvedSourceBranch,
              ...(preview.remoteName === undefined ? {} : { remoteName: preview.remoteName }),
              ...(preview.status === "origin" ? { fetchedAt: preview.fetchedAt } : {}),
            });
          }
          const [primary, ...linked] = resolvedMembers;
          if (primary === undefined) return { status: "refused", reason: "repository-mismatch" };
          const preparation: ManagedCheckoutThreadPreparation = {
            repositoryId: primary.repositoryId,
            checkoutId: primary.checkoutId,
            branchIntent: input.branchIntent,
            resolvedHead: primary.resolvedHead,
            mode: primary.mode,
            sourceBranch: primary.sourceBranch,
            ...(primary.remoteName === undefined ? {} : { remoteName: primary.remoteName }),
            ...(primary.fetchedAt === undefined ? {} : { fetchedAt: primary.fetchedAt }),
            worktreeSet: {
              projectMainRoot: repositoryRoot,
              primaryRepositoryRoot: primary.repositoryRoot,
              primaryLabel: primary.label,
              linkedMembers: linked,
            },
          };
          return { status: "prepared", preparation };
        }
      }

      let observation;
      try {
        observation = await deps.repository.observe(repositoryRoot, signal);
      } catch {
        return { status: "waiting" };
      }
      if (observation.status !== "available" || observation.repositoryRoot !== repositoryRoot) {
        return { status: "waiting" };
      }
      const repositoryId = decodeCodeRepositoryId(observation.repositoryId);
      // A revision source names an object that is already in the repository, so
      // it resolves the object itself and never fetches: the point of returning
      // to a recorded revision is that the branch it came from has moved on.
      const refIntent = input.sourceRevision ?? `refs/heads/${input.sourceBranch}`;
      const startFromOrigin = input.sourceRevision === undefined && input.startFromOrigin;
      const preview = await deps.service.previewSource(
        {
          repositoryId,
          repositoryRoot,
          refIntent,
          startFromOrigin,
          ...(input.remoteName === undefined ? {} : { remoteName: input.remoteName }),
        },
        signal,
      );
      if (preview.status === "failed") {
        if (preview.reason === "cancelled") return { status: "interrupted" };
        if (preview.reason === "unavailable" || preview.reason === "fetch-rejected") {
          return { status: "refused", reason: "fetch-rejected" };
        }
        return {
          status: "refused",
          reason: preview.reason === "ambiguous-ref" ? "ref-ambiguous" : preview.reason,
        };
      }
      const preparation: ManagedCheckoutThreadPreparation = {
        repositoryId,
        checkoutId: deriveManagedWorktreeCheckoutId({
          repositoryId: String(repositoryId),
          threadId: String(input.threadId),
        }),
        branchIntent: input.branchIntent,
        resolvedHead: preview.resolvedHead,
        mode: preview.status,
        sourceBranch: input.sourceRevision ?? input.sourceBranch,
        ...(preview.remoteName === undefined ? {} : { remoteName: preview.remoteName }),
        ...(preview.status === "origin" ? { fetchedAt: preview.fetchedAt } : {}),
      };
      return { status: "prepared", preparation };
    },

    commit: async (
      input: ManagedCheckoutThreadCreationInput,
      preparation: ManagedCheckoutThreadPreparation,
      signal: AbortSignal,
    ): Promise<ManagedCheckoutThreadCommitOutcome> => {
      const repositoryRoot = resolveBindingRoot(deps, input);
      if (repositoryRoot === undefined) return { status: "refused", reason: "repository-mismatch" };

      if (preparation.worktreeSet !== undefined) {
        if (deps.setService === undefined) return { status: "refused", reason: "unavailable" };
        const setMembers = [
          {
            repositoryId: preparation.repositoryId,
            repositoryRoot: preparation.worktreeSet.primaryRepositoryRoot,
            checkoutId: preparation.checkoutId,
            label: preparation.worktreeSet.primaryLabel,
            startPoint: preparation.resolvedHead,
            sourceBranch: preparation.sourceBranch,
            sourceMode: preparation.mode,
            ...(preparation.remoteName === undefined ? {} : { remoteName: preparation.remoteName }),
            ...(preparation.fetchedAt === undefined ? {} : { fetchedAt: preparation.fetchedAt }),
          },
          ...preparation.worktreeSet.linkedMembers.map((member) => ({
            repositoryId: member.repositoryId,
            repositoryRoot: member.repositoryRoot,
            checkoutId: member.checkoutId,
            label: member.label,
            startPoint: member.resolvedHead,
            sourceBranch: member.sourceBranch,
            sourceMode: member.mode,
            ...(member.remoteName === undefined ? {} : { remoteName: member.remoteName }),
            ...(member.fetchedAt === undefined ? {} : { fetchedAt: member.fetchedAt }),
          })),
        ];
        const setInput = {
          authenticatedWindowId: input.authenticatedWindowId,
          projectId: input.projectId,
          projectMainRoot: preparation.worktreeSet.projectMainRoot,
          bindingRevisionId: input.bindingRevisionId,
          threadId: input.threadId,
          branchIntent: preparation.branchIntent,
          members: setMembers,
        };
        const plan = await deps.setService.planCreation(setInput, signal);
        if (plan.status !== "planned") {
          return plan.status === "refused"
            ? { status: "refused", reason: plan.reason }
            : { status: plan.status === "unavailable" ? "waiting" : plan.status };
        }
        const grantIdsByRepositoryId = new Map(
          plan.members.map(
            (member) => [String(member.repositoryId), member.grant.grantId] as const,
          ),
        );
        const created = await deps.setService.create(
          { ...setInput, grantIdsByRepositoryId },
          signal,
        );
        if (created.status !== "ready") {
          if ("setId" in created && created.setId !== undefined) {
            await deps.setService
              .rollbackCreation(created.setId, new AbortController().signal)
              .catch(() => undefined);
          }
          return created.status === "refused"
            ? { status: "refused", reason: created.reason }
            : { status: created.status };
        }
        const [primaryMember, ...linkedMemberReceipts] = created.members;
        if (primaryMember === undefined) {
          await deps.setService
            .rollbackCreation(created.set.setId, new AbortController().signal)
            .catch(() => undefined);
          return { status: "interrupted" };
        }
        return {
          status: "created",
          receiptId: primaryMember.receiptId,
          expectedHead: primaryMember.expectedHead,
          setId: created.set.setId,
          ...afterBinding(primaryMember.receiptId, created.cloneDependencies),
          linkedMembers: linkedMemberReceipts.map((member) => ({
            checkoutId: decodeCodeCheckoutId(member.checkoutId),
            repositoryId: decodeCodeRepositoryId(member.repositoryId),
            label: member.label,
            receiptId: member.receiptId,
            expectedHead: member.expectedHead,
          })),
        };
      }

      const creationInput = {
        ...(input.inspectMovedCheckout ? { personalMove: true as const } : {}),
        authenticatedWindowId: input.authenticatedWindowId,
        projectId: input.projectId,
        bindingRevisionId: input.bindingRevisionId,
        repositoryId: preparation.repositoryId,
        repositoryRoot,
        threadId: input.threadId,
        checkoutId: preparation.checkoutId,
        branchIntent: preparation.branchIntent,
        startPoint: preparation.resolvedHead,
        startFromOrigin: input.sourceRevision === undefined && input.startFromOrigin,
        sourceBranch: preparation.sourceBranch,
        sourceMode: preparation.mode,
        ...(preparation.remoteName === undefined ? {} : { remoteName: preparation.remoteName }),
        ...(preparation.fetchedAt === undefined ? {} : { fetchedAt: preparation.fetchedAt }),
      };
      let created = input.inspectMovedCheckout
        ? await deps.service.resumePersonalMove(creationInput, signal)
        : undefined;
      if (created && created.status !== "ready") return { status: "waiting" };
      if (!created) {
        const plan = await deps.service.planCreation(creationInput, signal);
        if (plan.status !== "planned") {
          return plan.status === "refused"
            ? { status: "refused", reason: plan.reason }
            : { status: plan.status === "unavailable" ? "waiting" : plan.status };
        }
        created = await deps.service.create(
          { ...creationInput, grantId: plan.grant.grantId },
          signal,
        );
        if (created.status !== "ready") {
          const partialReceipt = "receipt" in created ? created.receipt : undefined;
          if (partialReceipt !== undefined) {
            await deps.service
              .rollbackCreation(partialReceipt.receiptId, new AbortController().signal)
              .catch(() => undefined);
          }
          return created.status === "refused"
            ? { status: "refused", reason: created.reason }
            : { status: created.status };
        }
      }
      const state = await input.inspectMovedCheckout?.(created.targetPath);
      if (state === "changed") return { status: "waiting" };
      if (input.sourceFiles !== undefined && state !== "ready") {
        const applied =
          deps.applySourceFiles === undefined
            ? "failed"
            : await deps
                .applySourceFiles(
                  { worktreeRoot: created.targetPath, files: input.sourceFiles },
                  signal,
                )
                .catch(() => "failed" as const);
        if (
          input.inspectMovedCheckout &&
          (applied !== "applied" ||
            (await input.inspectMovedCheckout(created.targetPath)) !== "ready")
        )
          return { status: "waiting" };
        if (applied !== "applied") {
          await deps.service
            .rollbackCreation(created.receipt.receiptId, new AbortController().signal)
            .catch(() => undefined);
          return { status: "refused", reason: "source-files-unavailable" };
        }
      }
      return {
        status: "created",
        receiptId: created.receipt.receiptId,
        expectedHead: created.receipt.expectedHead,
        ...afterBinding(created.receipt.receiptId, created.cloneDependencies),
      };
    },

    cleanup: async (
      cleanupInput: Readonly<{ receiptId: string; setId?: string }>,
      signal: AbortSignal,
    ): Promise<ManagedCheckoutThreadCleanupOutcome> => {
      if (cleanupInput.setId !== undefined && deps.setService !== undefined) {
        return deps.setService.rollbackCreation(cleanupInput.setId, signal);
      }
      return deps.service.rollbackCreation(cleanupInput.receiptId, signal);
    },
  };
}

/**
 * What recovering a thread's unfinished creation found:
 * - `bound`: the thread, or its purge record, exists, so its checkout is the
 *   thread's and nothing was changed;
 * - `clear`: no unfinished checkout of the thread is left;
 * - `pending`: these folders are still there. `kept` names those a rollback
 *   declined to touch, mostly because they changed since creation: Octant
 *   never removes them, and asking again cannot clear them. The rest are
 *   folders whose removal could not finish, which the next call tries again;
 * - `read-failed`: a record of the thread could not be read, so nothing was
 *   changed.
 */
export type CodeUnboundCreationRecovery =
  | { readonly status: "bound" }
  | { readonly status: "clear" }
  | {
      readonly status: "pending";
      readonly folders: ReadonlyArray<string>;
      readonly kept: ReadonlyArray<string>;
    }
  | { readonly status: "read-failed"; readonly file?: string };

export interface CodeUnboundCreationRecoveryDeps {
  readonly receipts: Pick<ManagedWorktreeReceiptStore, "listForThread">;
  readonly setReceipts: Pick<ManagedWorktreeSetReceiptStore, "listSetsForThread">;
  readonly service: Pick<ManagedWorktreeService, "rollbackCreation">;
  readonly setService?: Pick<ManagedWorktreeSetService, "rollbackCreation">;
  readonly threadOnRecord: (threadId: string) => boolean | Promise<boolean>;
}

const UNFINISHED_CREATION_STATES: ReadonlySet<string> = new Set([
  "creating",
  "ready",
  "cleanup-pending",
]);

/**
 * Rolls back a creation that never bound its thread, found by the thread id
 * alone, so the thread can be created again under the same id. A crash, or a
 * rollback that could not remove its folder, leaves the checkout's receipt
 * behind; creating the thread again would then collide with it.
 *
 * Only the thread's own receipts are read, through the per-thread index, so
 * another thread's damaged receipt never holds this one. Any failed read
 * answers `read-failed` before anything is changed, and no mutation is retried
 * after one. A folder is removed only while it is unchanged since creation:
 * the thread's record may be gone (a database reset or an older restore), so
 * only the folder shows whether someone worked in it. A changed folder is
 * answered `pending` among the `kept` folders and left as it is, with its
 * receipt unchanged; once the person removes it through Git, a later call
 * answers `clear`. A receipt left
 * `cleanup-pending` by an earlier failed removal is rolled back again under
 * the same rule.
 */
export async function recoverUnboundCreation(
  deps: CodeUnboundCreationRecoveryDeps,
  threadId: string,
): Promise<CodeUnboundCreationRecovery> {
  try {
    if (await deps.threadOnRecord(threadId)) return { status: "bound" };
  } catch {
    return { status: "read-failed" };
  }
  const receipts = await deps.receipts
    .listForThread(threadId)
    .catch(() => ({ status: "read-failed" as const, file: undefined }));
  if (receipts.status === "read-failed") return readFailed(receipts.file);
  const sets = await deps.setReceipts
    .listSetsForThread(threadId)
    .catch(() => ({ status: "read-failed" as const, file: undefined }));
  if (sets.status === "read-failed") return readFailed(sets.file);

  // An imported receipt names Octant's checkout, which this host never removes.
  const unfinished = receipts.receipts.filter(
    (receipt) =>
      UNFINISHED_CREATION_STATES.has(receipt.state) && receipt.importedFrom === undefined,
  );
  const unfinishedSets = sets.sets.filter(({ set }) => UNFINISHED_CREATION_STATES.has(set.state));
  if (unfinished.length === 0 && unfinishedSets.length === 0) return { status: "clear" };

  const signal = new AbortController().signal;
  const folders: string[] = [];
  const kept: string[] = [];
  // `refused` is a rollback that would not touch the checkout (a changed
  // folder above all); `waiting` and `interrupted` are a removal that could
  // not finish and is tried again.
  const leave = (status: ManagedWorktreeRollbackResult["status"], left: ReadonlyArray<string>) => {
    if (status === "removed") return;
    folders.push(...left);
    if (status === "refused") kept.push(...left);
  };
  for (const receipt of unfinished) {
    const outcome = await deps.service
      .rollbackCreation(receipt.receiptId, signal, { onlyUntouched: true })
      .catch((): ManagedWorktreeRollbackResult => ({ status: "interrupted" }));
    leave(outcome.status, [receipt.canonicalWorktreePath]);
  }
  for (const { set, members } of unfinishedSets) {
    // Without the set service nothing can roll the set back yet; it reads as a
    // removal that could not finish rather than as a folder Octant keeps.
    const outcome: ManagedWorktreeRollbackResult =
      deps.setService === undefined
        ? { status: "interrupted" }
        : await deps.setService
            .rollbackCreation(set.setId, signal, { onlyUntouched: true })
            .catch((): ManagedWorktreeRollbackResult => ({ status: "interrupted" }));
    const left = members
      .filter((member) => member.state !== "removed")
      .map((member) => member.canonicalWorktreePath);
    leave(outcome.status, left.length === 0 ? [set.layoutRoot] : left);
  }
  return folders.length === 0 ? { status: "clear" } : { status: "pending", folders, kept };
}

function readFailed(file: string | undefined): CodeUnboundCreationRecovery {
  return file === undefined ? { status: "read-failed" } : { status: "read-failed", file };
}
