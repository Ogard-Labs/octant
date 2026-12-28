import { THREAD_WORKSPACE } from "@octant/contracts/thread-protocol";
import { createHash } from "node:crypto";
import {
  decodeBindingRevisionId,
  decodeCodeCheckoutId,
  decodeCodeRepositoryId,
  decodeThreadId,
  type ThreadId,
  decodeProjectId,
  decodeWindowId,
  type AgentRunWorkspaceReceipt,
  type CodeCheckoutIdentity,
  type ProviderExecutionPolicy,
  type ChildWorktreeSnapshotData,
  type ChildWorktreeSnapshot,
} from "@octant/contracts";
import {
  findObservedPresentWorktree,
  isProjectMainExistingWorktree,
  resolveCodeCheckoutRoot,
} from "../checkout/codeCheckoutRootResolver";
import type { ExternalLinkedWorktreeBinding } from "../checkout/externalLinkedWorktreeStore";
import type { LoadedManagedWorktreeSet } from "../checkout/managedWorktreeSetReceiptStore";
import type { RepositoryIdentityObservation } from "../checkout/repositoryIdentity";
import {
  deriveManagedWorktreeCheckoutId,
  recognizedManagedWorktreeCheckoutId,
} from "../checkout/managedCheckoutThreadCreation";
import {
  readyWorktreePath,
  type ManagedWorktreeReceipt,
  type ManagedWorktreeReceiptLookup,
} from "../checkout/managedWorktreeReceiptStore";
import {
  recognizedManagedChildWorkspacePath,
  recognizedManagedTargetPath,
  type ManagedWorktreeRepositoryPort,
  type ManagedWorktreeService,
} from "../checkout/managedWorktreeService";
import type {
  AgentRunChildWorktreePort,
  AgentRunChildWorktreePrepareInput,
  AgentRunChildWorktreePrepareResult,
  AgentRunCodeWorkspaceContext,
} from "./agentRunWorkspaceService";

export async function resolveAgentRunCodeWorkspaceContext(input: {
  readonly thread: {
    readonly id?: string;
    readonly projectId: string;
    readonly bindingRevisionId: string;
    readonly repositoryId: string;
    readonly checkoutId: string;
  };
  readonly project?: import("@octant/contracts").Project;
  readonly repositoryRoot: string;
  readonly checkout: CodeCheckoutIdentity | undefined;
  readonly loadManagedReceipt: (receiptId: string) => Promise<
    | {
        readonly receiptId?: string;
        readonly threadId?: string;
        readonly checkoutId?: string;
        readonly repositoryId?: string;
        readonly canonicalRepositoryPath: string;
        readonly canonicalWorktreePath: string;
        readonly state: ManagedWorktreeReceipt["state"];
      }
    | undefined
  >;
  readonly loadManagedSetForThread?: (
    threadId: string,
  ) => Promise<LoadedManagedWorktreeSet | undefined>;
  readonly loadExternalLinkedWorktree?: (
    checkoutId: string,
  ) => Promise<ExternalLinkedWorktreeBinding | undefined>;
  readonly observeRepository?: (
    repositoryRoot: string,
    signal: AbortSignal,
  ) => Promise<RepositoryIdentityObservation>;
}): Promise<AgentRunCodeWorkspaceContext | undefined> {
  const checkout = input.checkout;
  if (checkout === undefined || checkout.availability !== "available") return undefined;
  // A plain folder has no revision to branch a child worktree from.
  if (checkout.head.kind === "none") return undefined;
  let parentCheckoutRoot: string;
  if (input.project !== undefined && input.thread.id !== undefined) {
    const resolved = await resolveCodeCheckoutRoot({
      thread: {
        id: decodeThreadId(input.thread.id),
        projectId: decodeProjectId(input.thread.projectId),
        bindingRevisionId: decodeBindingRevisionId(input.thread.bindingRevisionId),
        repositoryId: decodeCodeRepositoryId(input.thread.repositoryId),
        checkoutId: decodeCodeCheckoutId(input.thread.checkoutId),
      },
      checkout,
      project: input.project,
      loadManagedReceipt: async (receiptId) => {
        const receipt = await input.loadManagedReceipt(receiptId);
        if (
          receipt === undefined ||
          receipt.receiptId === undefined ||
          receipt.threadId === undefined ||
          receipt.checkoutId === undefined ||
          receipt.repositoryId === undefined
        ) {
          return undefined;
        }
        return {
          receiptId: receipt.receiptId,
          state: receipt.state,
          threadId: receipt.threadId,
          checkoutId: receipt.checkoutId,
          repositoryId: receipt.repositoryId,
          canonicalRepositoryPath: receipt.canonicalRepositoryPath,
          canonicalWorktreePath: receipt.canonicalWorktreePath,
        };
      },
      ...(input.loadManagedSetForThread === undefined
        ? {}
        : { loadManagedSetForThread: input.loadManagedSetForThread }),
      ...(input.loadExternalLinkedWorktree === undefined
        ? {}
        : { loadExternalLinkedWorktree: input.loadExternalLinkedWorktree }),
      ...(input.observeRepository === undefined
        ? {}
        : { observeRepository: input.observeRepository }),
    });
    if (resolved === undefined || resolved.kind === "plain-folder") return undefined;
    parentCheckoutRoot = resolved.rootPath;
  } else if (checkout.kind === "managed-worktree") {
    const receipt = await input.loadManagedReceipt(String(checkout.ownershipReceiptId));
    const ready = readyWorktreePath(receipt);
    if (ready === undefined) return undefined;
    parentCheckoutRoot = ready;
  } else if (checkout.kind === "existing-worktree") {
    if (
      isProjectMainExistingWorktree({
        projectId: input.thread.projectId,
        bindingRevisionId: input.thread.bindingRevisionId,
        repositoryId: input.thread.repositoryId,
        checkoutId: String(checkout.id),
        canonicalRoot: input.repositoryRoot,
      })
    ) {
      parentCheckoutRoot = input.repositoryRoot;
    } else {
      const binding = await input.loadExternalLinkedWorktree?.(String(checkout.id));
      if (
        binding === undefined ||
        String(binding.projectId) !== input.thread.projectId ||
        String(binding.bindingRevisionId) !== input.thread.bindingRevisionId ||
        String(binding.repositoryId) !== input.thread.repositoryId ||
        String(binding.repositoryId) !== String(checkout.repositoryId) ||
        binding.canonicalRepositoryPath !== input.repositoryRoot ||
        binding.canonicalWorktreePath === input.repositoryRoot
      ) {
        return undefined;
      }
      if (input.observeRepository !== undefined) {
        const observation = await input
          .observeRepository(binding.canonicalWorktreePath, new AbortController().signal)
          .catch(() => undefined);
        if (
          observation === undefined ||
          findObservedPresentWorktree(observation, {
            repositoryId: String(checkout.repositoryId),
            observedRepositoryRoot: binding.canonicalWorktreePath,
            rootPath: binding.canonicalWorktreePath,
            requiredSiblingRoot: input.repositoryRoot,
          }) === undefined
        ) {
          return undefined;
        }
      }
      parentCheckoutRoot = binding.canonicalWorktreePath;
    }
  } else {
    return undefined;
  }
  const sourceBranch = checkout.head.kind === "branch" ? checkout.head.name : "HEAD";
  return {
    projectId: input.thread.projectId,
    bindingRevisionId: input.thread.bindingRevisionId,
    repositoryId: input.thread.repositoryId,
    repositoryRoot: input.repositoryRoot,
    parentCheckoutRoot,
    branchIntent: agentRunChildBranchIntent(input.thread.checkoutId),
    startPoint: checkout.head.oid,
    sourceBranch,
    sourceMode: "local",
  };
}

/** The absent request id is only for looking up legacy, parent-owned runs. */
export function deriveAgentRunChildWorktreeThreadId(
  parentThreadId: string,
  requestId?: string,
): string {
  const hash = createHash("sha256")
    .update(
      requestId === undefined
        ? "octant.agent-run-child-worktree.v1\0"
        : "octant.agent-run-child-worktree.v2\0",
    )
    .update(parentThreadId);
  if (requestId !== undefined) hash.update("\0").update(requestId);
  const digest = hash.digest("hex").slice(0, 32);
  return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-4${digest.slice(13, 16)}-8${digest.slice(17, 20)}-${digest.slice(20)}`;
}

export function resolveAgentRunChildWorktreeThreadId(input: {
  readonly parentThreadId: string;
  readonly requestId: string;
  readonly repositoryId: string;
  readonly workspace: AgentRunWorkspaceReceipt;
}): ThreadId | undefined {
  const workspace = input.workspace;
  if (workspace.kind !== THREAD_WORKSPACE.checkout || !workspace.verified) return undefined;
  // Legacy runs also have request ids. Only the recorded workspace distinguishes
  // their parent-owned checkout from the checkout allocated for one request.
  for (const requestId of [input.requestId, undefined]) {
    const childThreadId = deriveAgentRunChildWorktreeThreadId(input.parentThreadId, requestId);
    if (
      recognizedManagedChildWorkspacePath(
        workspace.checkoutRoot,
        input.repositoryId,
        childThreadId,
        workspace.worktreeRoot,
      )
    ) {
      return decodeThreadId(childThreadId);
    }
  }
  return undefined;
}

export function agentRunChildBranchIntent(childThreadId: string): string {
  return `octant/agent-run/${childThreadId.replaceAll("-", "")}`;
}

/**
 * The identity every managed-worktree receipt for one child is looked up by.
 *
 * Allocation, execution verification, and the Canvas binding all find the same
 * receipt through this, so a child's workspace has one definition that cannot
 * drift between them. Pass `worktreeRoot` when verifying a known workspace path
 * (including one created under a custom worktree location); omit it to locate
 * the child's active receipt regardless of where the host's worktree-location
 * setting currently points.
 */
export function agentRunChildWorktreeLookup(input: {
  readonly repositoryId: string;
  readonly repositoryRoot: string;
  readonly childThreadId: string;
  readonly worktreeRoot?: string;
}): ManagedWorktreeReceiptLookup {
  const branchIntent = agentRunChildBranchIntent(input.childThreadId);
  return {
    repositoryId: input.repositoryId,
    threadId: input.childThreadId,
    checkoutId: String(
      deriveManagedWorktreeCheckoutId({
        repositoryId: input.repositoryId,
        threadId: input.childThreadId,
      }),
    ),
    canonicalRepositoryPath: input.repositoryRoot,
    ...(input.worktreeRoot === undefined ? {} : { canonicalWorktreePath: input.worktreeRoot }),
    branchIntent,
    refIntent: `refs/heads/${branchIntent}`,
  };
}

function isolated(receipt: ManagedWorktreeReceipt, parentCheckoutRoot: string): boolean {
  return (
    receipt.canonicalWorktreePath !== parentCheckoutRoot &&
    receipt.canonicalWorktreePath !== receipt.canonicalRepositoryPath
  );
}

function toPrepared(receipt: ManagedWorktreeReceipt): AgentRunChildWorktreePrepareResult {
  return {
    status: "prepared",
    worktreeReceiptId: receipt.receiptId,
    checkoutRoot: receipt.canonicalRepositoryPath,
    worktreeRoot: receipt.canonicalWorktreePath,
    state: receipt.state === "ready" ? "ready" : "creating",
    ...(receipt.seed === undefined ? {} : { source: sourceOf(receipt.seed) }),
  };
}

function sourceOf(seed: ChildWorktreeSnapshotData): ChildWorktreeSnapshot {
  const { worktree: _worktree, index: _index, ...source } = seed;
  return source;
}

/**
 * Create or reuse an Octant-managed worktree for a Code child, never the
 * parent checkout. Confirmation re-checks isolation before admission.
 */
export function createAgentRunChildWorktreePort(input: {
  readonly sourceSnapshot?: (
    request: AgentRunChildWorktreePrepareInput,
  ) => Promise<
    | { readonly status: "selected"; readonly snapshot?: ChildWorktreeSnapshotData }
    | { readonly status: "refused"; readonly message: string }
  >;
  readonly applySourceSnapshot?: (receipt: ManagedWorktreeReceipt) => Promise<boolean>;
  readonly sourceSnapshotApplied?: (receipt: ManagedWorktreeReceipt) => boolean;
  readonly prepareForExecution?: (
    receipt: ManagedWorktreeReceipt,
    request: {
      readonly parentThreadId: string;
      readonly executionPolicy: ProviderExecutionPolicy;
      readonly commandAccess: boolean;
      readonly networkAllowed: boolean;
      readonly signal: AbortSignal;
    },
  ) => Promise<string | undefined>;
  readonly service: ManagedWorktreeService;
  readonly repository: ManagedWorktreeRepositoryPort;
  readonly observeExecutionIdentity: (
    root: string,
    signal: AbortSignal,
  ) => Promise<{ readonly identity: string; readonly branch: string } | undefined>;
  readonly loadReceipt: (receiptId: string) => Promise<ManagedWorktreeReceipt | undefined>;
  readonly findActive: (
    lookup: ManagedWorktreeReceiptLookup,
  ) => Promise<ManagedWorktreeReceipt | undefined>;
}): AgentRunChildWorktreePort & {
  readonly preparationReceipt: (input: {
    readonly parentThreadId: string;
    readonly requestId: string;
    readonly repositoryId: string;
    readonly repositoryRoot: string;
    readonly parentCheckoutRoot: string;
  }) => Promise<ManagedWorktreeReceipt | undefined>;
  readonly verifyExecution: (request: {
    readonly requestId: string;
    readonly parentThreadId: string;
    readonly repositoryId: string;
    readonly repositoryRoot: string;
    readonly parentCheckoutRoot: string;
    readonly worktreeRoot: string;
    readonly signal: AbortSignal;
    readonly executionPolicy?: ProviderExecutionPolicy;
    readonly commandAccess?: boolean;
    readonly networkAllowed?: boolean;
  }) => Promise<
    | { readonly status: "verified"; readonly identity: string }
    | { readonly status: "refused"; readonly reason: string }
  >;
  /**
   * The commit a child's own worktree stands on now, or undefined when the
   * folder is not the one its run owns. Prepares nothing, so it can be asked
   * on every call of a child's tool.
   */
  readonly ownedHead: (request: {
    readonly requestId: string;
    readonly parentThreadId: string;
    readonly repositoryId: string;
    readonly repositoryRoot: string;
    readonly worktreeRoot: string;
    readonly signal: AbortSignal;
  }) => Promise<string | undefined>;
} {
  async function available(receipt: ManagedWorktreeReceipt): Promise<boolean> {
    const observation = await input.repository
      .observe(receipt.canonicalRepositoryPath, new AbortController().signal)
      .catch(() => undefined);
    if (observation === undefined) return false;
    if (
      observation.status !== "available" ||
      observation.repositoryId !== receipt.repositoryId ||
      observation.repositoryRoot !== receipt.canonicalRepositoryPath
    )
      return false;
    const targets = observation.worktrees.filter(
      (worktree) =>
        worktree.status === "present" && worktree.canonicalPath === receipt.canonicalWorktreePath,
    );
    const target = targets.length === 1 ? targets[0] : undefined;
    return (
      target !== undefined &&
      !target.detached &&
      target.locked === undefined &&
      target.prunable === undefined &&
      target.branch === receipt.refIntent &&
      target.head === receipt.expectedHead
    );
  }
  return {
    ownedHead: async (request) => {
      try {
        const childThreadId = deriveAgentRunChildWorktreeThreadId(
          request.parentThreadId,
          request.requestId,
        );
        const lookup = agentRunChildWorktreeLookup({
          repositoryId: request.repositoryId,
          repositoryRoot: request.repositoryRoot,
          childThreadId,
          worktreeRoot: request.worktreeRoot,
        });
        if (request.worktreeRoot === request.repositoryRoot) return undefined;
        const receipt = await input.findActive(lookup);
        if (
          receipt?.state !== "ready" ||
          !recognizedManagedTargetPath(
            request.repositoryRoot,
            request.repositoryId,
            childThreadId,
            receipt.canonicalWorktreePath,
            receipt.customWorktreeRoot,
          )
        )
          return undefined;
        const observation = await input.repository.observe(request.repositoryRoot, request.signal);
        if (
          observation.status !== "available" ||
          observation.repositoryId !== request.repositoryId ||
          observation.repositoryRoot !== request.repositoryRoot
        )
          return undefined;
        const targets = observation.worktrees.filter(
          (worktree) =>
            worktree.status === "present" &&
            worktree.canonicalPath === receipt.canonicalWorktreePath,
        );
        const target = targets.length === 1 ? targets[0] : undefined;
        return target === undefined ||
          target.detached ||
          target.locked !== undefined ||
          target.prunable !== undefined ||
          target.branch !== receipt.refIntent
          ? undefined
          : target.head;
      } catch {
        return undefined;
      }
    },
    preparationReceipt: async (request) => {
      const childThreadId = deriveAgentRunChildWorktreeThreadId(
        request.parentThreadId,
        request.requestId,
      );
      const receipt = await input.findActive(
        agentRunChildWorktreeLookup({
          repositoryId: request.repositoryId,
          repositoryRoot: request.repositoryRoot,
          childThreadId,
        }),
      );
      return receipt?.state === "ready" &&
        recognizedManagedTargetPath(
          request.repositoryRoot,
          request.repositoryId,
          childThreadId,
          receipt.canonicalWorktreePath,
          receipt.customWorktreeRoot,
        ) &&
        isolated(receipt, request.parentCheckoutRoot) &&
        (await available(receipt))
        ? receipt
        : undefined;
    },
    verifyExecution: async (request) => {
      const refused = {
        status: "refused",
        reason:
          "The child's registered workspace is unavailable or no longer owned by this run. Restore the original workspace or delegate a new child.",
      } as const;
      try {
        const childThreadId = deriveAgentRunChildWorktreeThreadId(
          request.parentThreadId,
          request.requestId,
        );
        if (
          request.worktreeRoot === request.parentCheckoutRoot ||
          request.worktreeRoot === request.repositoryRoot
        )
          return refused;
        const lookup = agentRunChildWorktreeLookup({
          repositoryId: request.repositoryId,
          repositoryRoot: request.repositoryRoot,
          childThreadId,
          worktreeRoot: request.worktreeRoot,
        });
        const receipt = await input.findActive(lookup);
        if (
          receipt?.state !== "ready" ||
          receipt.canonicalWorktreePath !== request.worktreeRoot ||
          !recognizedManagedTargetPath(
            request.repositoryRoot,
            request.repositoryId,
            childThreadId,
            receipt.canonicalWorktreePath,
            receipt.customWorktreeRoot,
          ) ||
          (receipt.seed !== undefined && input.sourceSnapshotApplied?.(receipt) !== true)
        )
          return refused;
        const expectedPath = receipt.canonicalWorktreePath;
        const observation = await input.repository.observe(request.repositoryRoot, request.signal);
        const child = await input.repository.observe(expectedPath, request.signal);
        if (
          observation.status !== "available" ||
          child.status !== "available" ||
          observation.repositoryRoot !== request.repositoryRoot ||
          child.repositoryRoot !== expectedPath ||
          observation.repositoryId !== request.repositoryId ||
          child.repositoryId !== request.repositoryId ||
          child.commonDirectory !== observation.commonDirectory
        )
          return refused;
        const targets = observation.worktrees.filter(
          (worktree) => worktree.status === "present" && worktree.canonicalPath === expectedPath,
        );
        const target = targets.length === 1 ? targets[0] : undefined;
        if (
          target === undefined ||
          target.detached ||
          target.locked !== undefined ||
          target.prunable !== undefined ||
          target.branch !== receipt.refIntent ||
          child.checkout.branch !== receipt.refIntent ||
          child.checkout.detached ||
          child.checkout.locked !== undefined ||
          child.checkout.prunable !== undefined
        )
          return refused;
        const physical = await input.observeExecutionIdentity(expectedPath, request.signal);
        if (
          physical === undefined ||
          physical.branch !== receipt.refIntent ||
          request.signal.aborted
        )
          return refused;
        if (receipt.setupRecipe !== undefined) {
          if (request.executionPolicy === undefined || input.prepareForExecution === undefined)
            return {
              status: "refused",
              reason: "Worktree setup is unavailable before this child starts.",
            };
          const refusal = await input.prepareForExecution(receipt, {
            parentThreadId: request.parentThreadId,
            executionPolicy: request.executionPolicy,
            commandAccess: request.commandAccess ?? false,
            networkAllowed: request.networkAllowed ?? false,
            signal: request.signal,
          });
          if (refusal !== undefined) return { status: "refused", reason: refusal };
        }
        return {
          status: "verified",
          identity: createHash("sha256")
            .update(
              JSON.stringify([
                receipt.receiptId,
                request.repositoryId,
                childThreadId,
                physical.identity,
              ]),
            )
            .digest("hex"),
        };
      } catch {
        return refused;
      }
    },
    prepare: async (request: AgentRunChildWorktreePrepareInput) => {
      const childThreadId = decodeThreadId(
        deriveAgentRunChildWorktreeThreadId(request.parentThreadId, request.requestId),
      );
      const lookup = agentRunChildWorktreeLookup({
        repositoryId: request.repositoryId,
        repositoryRoot: request.repositoryRoot,
        childThreadId: String(childThreadId),
      });
      const creationInput = {
        authenticatedWindowId: decodeWindowId(request.windowId),
        projectId: decodeProjectId(request.projectId),
        bindingRevisionId: decodeBindingRevisionId(request.bindingRevisionId),
        repositoryId: decodeCodeRepositoryId(request.repositoryId),
        repositoryRoot: request.repositoryRoot,
        threadId: childThreadId,
        checkoutId: decodeCodeCheckoutId(lookup.checkoutId),
        branchIntent: lookup.branchIntent,
        startPoint: request.startPoint,
        sourceBranch: request.sourceBranch,
        sourceMode: request.sourceMode,
        ...(request.remoteName === undefined ? {} : { remoteName: request.remoteName }),
        ...(request.fetchedAt === undefined ? {} : { fetchedAt: request.fetchedAt }),
      };
      let existing: ManagedWorktreeReceipt | undefined;
      try {
        existing = await input.findActive(lookup);
      } catch {
        return { status: "refused", reason: "unavailable" };
      }
      if (existing !== undefined) {
        if (
          !Object.entries(lookup).every(
            ([key, value]) => value === undefined || existing[key as keyof typeof lookup] === value,
          ) ||
          !recognizedManagedTargetPath(
            request.repositoryRoot,
            request.repositoryId,
            String(childThreadId),
            existing.canonicalWorktreePath,
            existing.customWorktreeRoot,
          ) ||
          existing.expectedHead !== request.startPoint
        )
          return { status: "refused", reason: "stale" };
        if (!isolated(existing, request.parentCheckoutRoot)) {
          return { status: "refused", reason: "parent-checkout" };
        }
        if (existing.state !== "ready" || !(await available(existing)))
          return { status: "refused", reason: "unavailable" };
        if (existing.seed !== undefined && input.sourceSnapshotApplied?.(existing) !== true)
          return { status: "refused", reason: "stale" };
        return toPrepared(existing);
      }
      const source = await input.sourceSnapshot?.(request);
      if (source?.status === "refused") return { status: "refused", reason: "stale" };
      const seed = source?.snapshot;
      const seededCreation = { ...creationInput, ...(seed === undefined ? {} : { seed }) };
      const signal = new AbortController().signal;
      const plan = await input.service.planCreation(seededCreation, signal);
      if (plan.status !== "planned") return { status: "refused", reason: "unavailable" };
      const created = await input.service.create(
        { ...seededCreation, grantId: plan.grant.grantId, child: true },
        signal,
      );
      if (created.status !== "ready" || !("receipt" in created) || created.receipt === undefined) {
        return { status: "refused", reason: "unavailable" };
      }
      if (!isolated(created.receipt, request.parentCheckoutRoot)) {
        return { status: "refused", reason: "parent-checkout" };
      }
      if (
        created.receipt.seed !== undefined &&
        (await input.applySourceSnapshot?.(created.receipt)) !== true
      )
        return { status: "refused", reason: "stale" };
      return toPrepared(created.receipt);
    },
    confirm: async (request) => {
      let receipt: ManagedWorktreeReceipt | undefined;
      try {
        receipt = await input.loadReceipt(request.worktreeReceiptId);
      } catch {
        return { status: "refused", reason: "unavailable" };
      }
      if (receipt === undefined || receipt.receiptId !== request.worktreeReceiptId)
        return { status: "refused", reason: "unavailable" };
      const childThreadId = deriveAgentRunChildWorktreeThreadId(
        request.parentThreadId,
        request.requestId,
      );
      if (receipt.threadId !== childThreadId)
        return { status: "refused", reason: "foreign-thread" };
      if (
        receipt.repositoryId !== request.repositoryId ||
        receipt.canonicalRepositoryPath !== request.repositoryRoot ||
        receipt.expectedHead !== request.startingRevision ||
        !recognizedManagedWorktreeCheckoutId(
          { repositoryId: request.repositoryId, threadId: childThreadId },
          receipt.checkoutId,
        ) ||
        receipt.branchIntent !== agentRunChildBranchIntent(childThreadId) ||
        receipt.refIntent !== `refs/heads/${agentRunChildBranchIntent(childThreadId)}` ||
        !recognizedManagedTargetPath(
          request.repositoryRoot,
          request.repositoryId,
          childThreadId,
          receipt.canonicalWorktreePath,
          receipt.customWorktreeRoot,
        )
      )
        return { status: "refused", reason: "stale" };
      if (
        receipt.state !== "ready" ||
        (receipt.seed !== undefined && input.sourceSnapshotApplied?.(receipt) !== true)
      )
        return { status: "refused", reason: "unconfirmed" };
      if (!isolated(receipt, request.parentCheckoutRoot)) {
        return { status: "refused", reason: "parent-checkout" };
      }
      if (!(await available(receipt))) return { status: "refused", reason: "unavailable" };
      return {
        status: "confirmed",
        worktreeReceiptId: receipt.receiptId,
        checkoutRoot: receipt.canonicalRepositoryPath,
        worktreeRoot: receipt.canonicalWorktreePath,
      };
    },
  };
}
