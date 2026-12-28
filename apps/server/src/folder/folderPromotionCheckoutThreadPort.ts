import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import {
  decodeThreadWithCheckout,
  decodeThreadId,
  type ThreadId,
  type CodeDeliveryTarget,
  type WorkArtifactRef,
  type WorkPromotionProposalId,
  type ProviderInstanceId,
  type ProviderModelId,
  type WindowId,
} from "@octant/contracts";
import type { CheckoutThreadRouteService } from "../checkoutThreadRoutes";
import type { FolderPromotionCheckoutThreadPort } from "./workPromotionService";

export interface CreateFolderPromotionCheckoutThreadPortOptions {
  readonly checkoutThreadService: Pick<CheckoutThreadRouteService, "execute" | "bootstrap">;
  readonly clock: () => string;
}

/**
 * Promotion from a folder to a checkout is idempotent. Creates linked checkout
 * threads through the ordinary authoritative Code command flow with
 * approval-gated execution policy only. Uses the promotion proposal id as the
 * checkout thread id so retries and restart recovery bind to the same thread.
 * Never passes Work filesystem authority, canonical roots, or binding
 * receipts into checkout thread creation.
 */
export function createFolderPromotionCheckoutThreadPort(
  options: CreateFolderPromotionCheckoutThreadPortOptions,
): FolderPromotionCheckoutThreadPort {
  return {
    async createApprovalGatedThread(input) {
      const threadId = decodeThreadId(String(input.proposalId));
      const existing = await readThreadIfPresent(
        options.checkoutThreadService,
        input.authenticatedWindowId,
        threadId,
      );
      if (existing !== undefined) {
        assertApprovalGated(existing.executionPolicy);
        return { checkoutThreadId: threadId };
      }

      const prepared = await options.checkoutThreadService.execute(input.authenticatedWindowId, {
        kind: "prepare-code-project-checkout",
        projectId: input.targetCodeProjectId,
      });
      if (prepared.kind !== "checkout-prepared") {
        throw new Error("Checkout could not be prepared for promotion approval.");
      }
      if (prepared.checkout.head.kind !== "branch") {
        throw new Error("Checkout must be on a branch before promotion approval.");
      }

      const now = options.clock();
      const thread = decodeThreadWithCheckout({
        id: threadId,
        projectId: input.targetCodeProjectId,
        bindingRevisionId: prepared.bindingRevisionId,
        repositoryId: prepared.checkout.repositoryId,
        checkoutId: prepared.checkout.id,
        title: promotionThreadTitle(input.originSummary),
        lifecycle: "active",
        providerInstanceId: input.providerInstanceId,
        modelId: input.modelId,
        executionPolicy: "approval-gated",
        permissionPersistence: input.permissionPersistence,
        deliveryTarget: input.deliveryTarget,
        version: 1,
        createdAt: now,
        updatedAt: now,
      });
      assertNoAuthorityLeakage(thread, input.originArtifactRefs);

      const created = await options.checkoutThreadService.execute(input.authenticatedWindowId, {
        kind: THREAD_COMMAND.checkout.create,
        thread,
      });
      if (created.kind !== "thread-created") {
        throw new Error("Linked thread could not be created.");
      }
      if (created.thread.executionPolicy !== "approval-gated") {
        throw new Error("Promoted thread must start approval-gated.");
      }
      return { checkoutThreadId: threadId };
    },
    async cancelCheckoutThread(input) {
      const thread = await readThreadIfPresent(
        options.checkoutThreadService,
        input.authenticatedWindowId,
        input.checkoutThreadId,
      );
      if (thread === undefined || thread.lifecycle === "archived") return;
      await options.checkoutThreadService.execute(input.authenticatedWindowId, {
        kind: THREAD_COMMAND.checkout.changeLifecycle,
        threadId: input.checkoutThreadId,
        expectedVersion: thread.version,
        lifecycle: "archived",
      });
    },
  };
}

async function readThreadIfPresent(
  checkoutThreadService: Pick<CheckoutThreadRouteService, "bootstrap">,
  windowId: WindowId,
  threadId: ThreadId,
) {
  try {
    const bootstrap = await checkoutThreadService.bootstrap(windowId);
    return bootstrap.threads.find((thread) => String(thread.id) === String(threadId));
  } catch {
    return undefined;
  }
}

function promotionThreadTitle(summary: string): string {
  const trimmed = summary.trim();
  if (trimmed.length <= 120) return trimmed;
  return `${trimmed.slice(0, 117)}...`;
}

function assertApprovalGated(policy: string): void {
  if (policy !== "approval-gated") {
    throw new Error("Promoted thread must remain approval-gated.");
  }
}

function assertNoAuthorityLeakage(
  thread: ReturnType<typeof decodeThreadWithCheckout>,
  artifactRefs: ReadonlyArray<WorkArtifactRef>,
): void {
  // Branch names and owner/repo delivery fields legitimately contain `/`.
  // Probe only title + artifact refs for authority markers / host paths.
  const probe = JSON.stringify({
    title: thread.title,
    artifactRefs,
    executionPolicy: thread.executionPolicy,
  });
  if (
    /file:|https?:|canonicalRoot|bindingReceipt|(?:^|[^a-z0-9])\/(?:Users|home|private|var|tmp|secret)\b/i.test(
      probe,
    )
  ) {
    throw new Error("The new thread cannot inherit file access from the original thread.");
  }
  const repository = thread.deliveryTarget.proposedBaseRepository;
  if (/^(?:file|https?):/i.test(repository) || /^[\\/]/.test(repository)) {
    throw new Error("The new thread cannot inherit file access from the original thread.");
  }
}

export type { WorkPromotionProposalId, CodeDeliveryTarget, ProviderInstanceId, ProviderModelId };
