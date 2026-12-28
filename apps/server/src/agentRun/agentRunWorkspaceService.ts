import { THREAD_WORKSPACE, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  decodeAgentRunWorkspaceReceiptId,
  decodeBindingRevisionId,
  decodeProjectId,
  decodeWorktreeReceiptId,
  type AgentRunCreationWorkspace,
  type AgentRunRole,
  type AgentRunWorkspaceConfirmationResult,
  type AgentRunWorkspaceHandle,
  type AgentRunWorkspacePreparationResult,
  type AgentRunWorkspaceRefusalReason,
  type ThreadRoute,
  type ChildWorktreeSnapshot,
} from "@octant/contracts";
import {
  admitAgentRunWorkspace,
  revalidateAdmittedAgentRunWorkspace,
  type AgentRunWorkspaceAdmissionResult,
  type AgentRunWorkspaceParentFacts,
} from "@octant/domain/agent-run-workspace-policy";
import type { AgentRunWorkspaceReceiptStore } from "./agentRunWorkspaceReceiptStore";

export interface AgentRunChildWorktreePrepareInput {
  readonly requestId: string;
  readonly parentThreadId: string;
  readonly windowId: string;
  readonly projectId: string;
  readonly bindingRevisionId: string;
  readonly repositoryId: string;
  readonly repositoryRoot: string;
  readonly parentCheckoutRoot: string;
  readonly branchIntent: string;
  readonly startPoint: string;
  readonly sourceBranch: string;
  readonly sourceMode: "local" | "origin";
  readonly remoteName?: string;
  readonly fetchedAt?: string;
}

export type AgentRunChildWorktreePrepareResult =
  | {
      readonly status: "prepared";
      readonly worktreeReceiptId: string;
      readonly checkoutRoot: string;
      readonly worktreeRoot: string;
      readonly state: "creating" | "ready";
      readonly source?: ChildWorktreeSnapshot;
    }
  | { readonly status: "refused"; readonly reason: AgentRunWorkspaceRefusalReason };

export type AgentRunChildWorktreeConfirmResult =
  | {
      readonly status: "confirmed";
      readonly worktreeReceiptId: string;
      readonly checkoutRoot: string;
      readonly worktreeRoot: string;
    }
  | { readonly status: "refused"; readonly reason: AgentRunWorkspaceRefusalReason };

export interface AgentRunChildWorktreePort {
  readonly prepare: (
    input: AgentRunChildWorktreePrepareInput,
  ) => Promise<AgentRunChildWorktreePrepareResult>;
  readonly confirm: (input: {
    readonly requestId: string;
    readonly repositoryId: string;
    readonly repositoryRoot: string;
    readonly startingRevision: string;
    readonly worktreeReceiptId: string;
    readonly parentThreadId: string;
    readonly parentCheckoutRoot: string;
  }) => Promise<AgentRunChildWorktreeConfirmResult>;
}

export interface AgentRunCodeWorkspaceContext {
  readonly projectId: string;
  readonly bindingRevisionId: string;
  readonly repositoryId: string;
  readonly repositoryRoot: string;
  readonly parentCheckoutRoot: string;
  readonly branchIntent: string;
  readonly startPoint: string;
  readonly sourceBranch: string;
  readonly sourceMode: "local" | "origin";
  readonly remoteName?: string;
  readonly fetchedAt?: string;
}

export interface AgentRunWorkspaceServiceOptions {
  readonly receipts: AgentRunWorkspaceReceiptStore;
  readonly childWorktree?: AgentRunChildWorktreePort;
  readonly now?: () => number;
}

function refused(reason: AgentRunWorkspaceRefusalReason): {
  status: "refused";
  reason: AgentRunWorkspaceRefusalReason;
} {
  return { status: "refused", reason };
}

/**
 * Server-owned child workspace preparation, confirmation, and admission.
 *
 * Chat and Work grants are issued here. Code grants wrap a managed worktree
 * the child-worktree port creates or reuses, then confirm isolation before
 * admission. Renderer handles never include absolute paths.
 */
export class AgentRunWorkspaceService {
  readonly #receipts: AgentRunWorkspaceReceiptStore;
  readonly #childWorktree: AgentRunChildWorktreePort | undefined;
  readonly #now: () => number;
  readonly #codePreparations = new Map<string, Promise<AgentRunWorkspacePreparationResult>>();

  constructor(options: AgentRunWorkspaceServiceOptions) {
    this.#receipts = options.receipts;
    this.#childWorktree = options.childWorktree;
    this.#now = options.now ?? Date.now;
  }

  async prepare(input: {
    readonly requestId: string;
    readonly windowId: string;
    readonly parent: AgentRunWorkspaceParentFacts;
    readonly code?: AgentRunCodeWorkspaceContext;
  }): Promise<AgentRunWorkspacePreparationResult> {
    const now = this.#now();
    await this.#receipts.forgetExpired(now);
    if (input.parent.mode === THREAD_ROUTE.text) {
      const reused = await this.#receipts.findReusable({
        parentThreadId: input.parent.threadId,
        mode: THREAD_ROUTE.text,
        windowId: input.windowId,
        now,
      });
      const issued =
        reused ??
        (await this.#receipts.issue({
          parentThreadId: input.parent.threadId,
          windowId: input.windowId,
          mode: THREAD_ROUTE.text,
          confirmed: true,
          now,
        }));
      return {
        status: "prepared",
        workspace: {
          kind: THREAD_WORKSPACE.text,
          mode: THREAD_ROUTE.text,
          receiptId: decodeAgentRunWorkspaceReceiptId(issued.receiptId),
        },
      };
    }
    if (input.parent.mode === THREAD_ROUTE.folder) {
      if (
        input.parent.projectId === undefined ||
        input.parent.bindingRevisionId === undefined ||
        input.parent.canonicalRoot === undefined
      ) {
        return refused("unavailable");
      }
      const reused = await this.#receipts.findReusable({
        parentThreadId: input.parent.threadId,
        mode: THREAD_ROUTE.folder,
        windowId: input.windowId,
        now,
      });
      const issued =
        reused !== undefined &&
        reused.projectId === input.parent.projectId &&
        reused.bindingRevisionId === input.parent.bindingRevisionId &&
        reused.canonicalRoot === input.parent.canonicalRoot
          ? reused
          : await this.#receipts.issue({
              parentThreadId: input.parent.threadId,
              windowId: input.windowId,
              mode: THREAD_ROUTE.folder,
              confirmed: true,
              now,
              projectId: input.parent.projectId,
              bindingRevisionId: input.parent.bindingRevisionId,
              canonicalRoot: input.parent.canonicalRoot,
            });
      return {
        status: "prepared",
        workspace: {
          kind: THREAD_WORKSPACE.folder,
          mode: THREAD_ROUTE.folder,
          receiptId: decodeAgentRunWorkspaceReceiptId(issued.receiptId),
          projectId: decodeProjectId(input.parent.projectId),
          bindingRevisionId: decodeBindingRevisionId(input.parent.bindingRevisionId),
        },
      };
    }
    if (input.code === undefined) return refused("unavailable");
    // Git exposes a temporarily locked inventory while adding a worktree.
    // Serialize allocation in one repository, while child execution remains concurrent.
    const key = input.code.repositoryId;
    const previous = this.#codePreparations.get(key);
    const preparation = (async () => {
      await previous?.catch(() => undefined);
      return this.#prepareCode(input, this.#now());
    })();
    this.#codePreparations.set(key, preparation);
    try {
      return await preparation;
    } finally {
      if (this.#codePreparations.get(key) === preparation) this.#codePreparations.delete(key);
    }
  }

  async confirm(input: {
    readonly requestId: string;
    readonly windowId: string;
    readonly parent: AgentRunWorkspaceParentFacts;
    readonly worktreeReceiptId: string;
  }): Promise<AgentRunWorkspaceConfirmationResult> {
    if (input.parent.mode !== THREAD_ROUTE.checkout) return refused("unsupported");
    const now = this.#now();
    const grant = await this.#loadGrant(input.worktreeReceiptId, now);
    if (grant === undefined) return refused("unavailable");
    if (now >= grant.expiresAt) return refused("expired");
    if (grant.windowId !== input.windowId) return refused("unauthorized");
    if (grant.parentThreadId !== input.parent.threadId) return refused("foreign-thread");
    if (grant.requestId !== input.requestId) return refused("foreign-thread");
    if (grant.mode !== THREAD_ROUTE.checkout) return refused("unsupported");
    if (grant.projectId !== input.parent.projectId) return refused("foreign-project");
    if (
      input.parent.bindingRevisionId !== undefined &&
      grant.bindingRevisionId !== input.parent.bindingRevisionId
    )
      return refused("stale");
    if (
      grant.repositoryId === undefined ||
      grant.startingRevision === undefined ||
      grant.checkoutRoot === undefined ||
      grant.parentCheckoutRoot === undefined
    )
      return refused("unavailable");
    if (this.#childWorktree === undefined) return refused("unavailable");
    const parentCheckout = input.parent.checkoutRoot ?? grant.checkoutRoot;
    if (parentCheckout === undefined) return refused("unavailable");
    if (grant.worktreeRoot === parentCheckout) return refused("parent-checkout");
    if (parentCheckout !== grant.parentCheckoutRoot) return refused("stale");
    const confirmed = await this.#childWorktree.confirm({
      requestId: input.requestId,
      repositoryId: grant.repositoryId,
      repositoryRoot: grant.checkoutRoot,
      startingRevision: grant.startingRevision,
      worktreeReceiptId: grant.worktreeReceiptId ?? grant.receiptId,
      parentThreadId: input.parent.threadId,
      parentCheckoutRoot: parentCheckout,
    });
    if (confirmed.status === "refused") return confirmed;
    const saved = await this.#receipts.save({
      ...grant,
      confirmed: true,
      worktreeState: "ready",
      checkoutRoot: confirmed.checkoutRoot,
      worktreeRoot: confirmed.worktreeRoot,
    });
    return {
      status: "confirmed",
      workspace: toHandle(saved),
    };
  }

  async admit(input: {
    readonly requestId: string;
    readonly windowId: string;
    readonly requested: AgentRunCreationWorkspace;
    readonly role: AgentRunRole;
    readonly parent: AgentRunWorkspaceParentFacts;
  }): Promise<AgentRunWorkspaceAdmissionResult> {
    const now = this.#now();
    const receiptId =
      input.requested.kind === THREAD_WORKSPACE.text
        ? input.requested.receiptId === undefined
          ? undefined
          : String(input.requested.receiptId)
        : input.requested.kind === THREAD_WORKSPACE.folder
          ? String(input.requested.receiptId)
          : String(input.requested.worktreeReceiptId);
    const issued = receiptId === undefined ? undefined : await this.#loadGrant(receiptId, now);
    if (issued !== undefined && issued.windowId !== input.windowId) {
      return refused("unauthorized");
    }
    if (input.requested.kind === THREAD_WORKSPACE.checkout) {
      const confirmed = await this.confirm({
        requestId: input.requestId,
        windowId: input.windowId,
        parent: input.parent,
        worktreeReceiptId: String(input.requested.worktreeReceiptId),
      });
      if (confirmed.status === "refused") return confirmed;
    }
    return admitAgentRunWorkspace({
      requested: input.requested,
      role: input.role,
      parent: input.parent,
      issued:
        input.requested.kind === THREAD_WORKSPACE.checkout && receiptId !== undefined
          ? await this.#receipts.load(receiptId)
          : issued,
      now,
    });
  }

  revalidate(input: {
    readonly workspace: Parameters<typeof revalidateAdmittedAgentRunWorkspace>[0]["workspace"];
    readonly parent: AgentRunWorkspaceParentFacts;
  }): AgentRunWorkspaceAdmissionResult {
    return revalidateAdmittedAgentRunWorkspace(input);
  }

  async #prepareCode(
    input: {
      readonly requestId: string;
      readonly windowId: string;
      readonly parent: AgentRunWorkspaceParentFacts;
      readonly code?: AgentRunCodeWorkspaceContext;
    },
    now: number,
  ): Promise<AgentRunWorkspacePreparationResult> {
    if (this.#childWorktree === undefined || input.code === undefined) {
      return refused("unavailable");
    }
    if (!input.requestId) return refused("unavailable");
    if (input.code.projectId !== input.parent.projectId) return refused("foreign-project");
    if (
      input.parent.bindingRevisionId !== undefined &&
      input.code.bindingRevisionId !== input.parent.bindingRevisionId
    )
      return refused("stale");
    if (
      input.parent.checkoutRoot !== undefined &&
      input.code.parentCheckoutRoot !== input.parent.checkoutRoot
    )
      return refused("stale");
    const reused = await this.#receipts.findReusable({
      requestId: input.requestId,
      parentThreadId: input.parent.threadId,
      mode: THREAD_ROUTE.checkout,
      windowId: input.windowId,
      now,
    });
    if (reused !== undefined) {
      if (
        reused.projectId !== input.code.projectId ||
        reused.bindingRevisionId !== input.code.bindingRevisionId ||
        reused.repositoryId !== input.code.repositoryId ||
        reused.checkoutRoot !== input.code.repositoryRoot ||
        reused.parentCheckoutRoot !== input.code.parentCheckoutRoot ||
        reused.startingRevision !== input.code.startPoint
      )
        return refused("stale");
      return { status: "prepared", workspace: toHandle(reused) };
    }
    const prepared = await this.#childWorktree.prepare({
      requestId: input.requestId,
      parentThreadId: input.parent.threadId,
      windowId: input.windowId,
      projectId: input.code.projectId,
      bindingRevisionId: input.code.bindingRevisionId,
      repositoryId: input.code.repositoryId,
      repositoryRoot: input.code.repositoryRoot,
      parentCheckoutRoot: input.code.parentCheckoutRoot,
      branchIntent: input.code.branchIntent,
      startPoint: input.code.startPoint,
      sourceBranch: input.code.sourceBranch,
      sourceMode: input.code.sourceMode,
      ...(input.code.remoteName === undefined ? {} : { remoteName: input.code.remoteName }),
      ...(input.code.fetchedAt === undefined ? {} : { fetchedAt: input.code.fetchedAt }),
    });
    if (prepared.status === "refused") return prepared;
    const issued = await this.#receipts.issue({
      requestId: input.requestId,
      repositoryId: input.code.repositoryId,
      bindingRevisionId: input.code.bindingRevisionId,
      startingRevision: input.code.startPoint,
      parentCheckoutRoot: input.code.parentCheckoutRoot,
      receiptId: prepared.worktreeReceiptId,
      parentThreadId: input.parent.threadId,
      windowId: input.windowId,
      mode: THREAD_ROUTE.checkout,
      confirmed: false,
      now,
      projectId: input.code.projectId,
      worktreeReceiptId: prepared.worktreeReceiptId,
      checkoutRoot: prepared.checkoutRoot,
      worktreeRoot: prepared.worktreeRoot,
      worktreeState: prepared.state,
      ...(prepared.source === undefined ? {} : { source: prepared.source }),
    });
    return { status: "prepared", workspace: toHandle(issued) };
  }

  async #loadGrant(receiptId: string, now: number) {
    const grant = await this.#receipts.load(receiptId);
    if (grant === undefined) return undefined;
    if (now >= grant.expiresAt) return grant;
    return grant;
  }
}

function toHandle(grant: {
  readonly receiptId: string;
  readonly mode: ThreadRoute;
  readonly confirmed: boolean;
  readonly projectId?: string;
  readonly bindingRevisionId?: string;
  readonly worktreeReceiptId?: string;
}): AgentRunWorkspaceHandle {
  if (grant.mode === THREAD_ROUTE.text) {
    return {
      kind: THREAD_WORKSPACE.text,
      mode: THREAD_ROUTE.text,
      receiptId: decodeAgentRunWorkspaceReceiptId(grant.receiptId),
    };
  }
  if (grant.mode === THREAD_ROUTE.folder) {
    return {
      kind: THREAD_WORKSPACE.folder,
      mode: THREAD_ROUTE.folder,
      receiptId: decodeAgentRunWorkspaceReceiptId(grant.receiptId),
      projectId: decodeProjectId(grant.projectId ?? ""),
      bindingRevisionId: decodeBindingRevisionId(grant.bindingRevisionId ?? ""),
    };
  }
  return {
    kind: THREAD_WORKSPACE.checkout,
    mode: THREAD_ROUTE.checkout,
    worktreeReceiptId: decodeWorktreeReceiptId(grant.worktreeReceiptId ?? grant.receiptId),
    confirmation: grant.confirmed ? "confirmed" : "prepared",
  };
}
