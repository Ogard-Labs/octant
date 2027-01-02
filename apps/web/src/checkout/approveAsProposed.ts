import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import {
  approveCoordinatorProposalBatch,
  type CoordinatorProposalBatchOutcome,
  type CoordinatorProposalEntry,
  type CoordinatorProposalNotStartedWorker,
} from "@octant/client-runtime/coordinator-proposal-approval";
import type { ThreadWithCheckout } from "@octant/contracts";

/**
 * Approves proposals as the coordinator made them, without a creation review.
 * Work for another Project goes only this way from the coordinator's home: the
 * host takes that Project's checkout, base branch and remote itself.
 */
export async function approveAsProposed(input: {
  readonly client: Pick<
    CheckoutThreadClient,
    "execute" | "executePlannerProposal" | "putEvidence" | "executeOperation"
  >;
  readonly coordinator: ThreadWithCheckout | undefined;
  readonly entries: ReadonlyArray<CoordinatorProposalEntry>;
  /** What the window knows to be settled; without it the host decides what waits. */
  readonly settledIds?: ReadonlySet<string>;
  readonly branchPrefix?: string | undefined;
}): Promise<{
  readonly answer: { readonly status: "confirmed" | "refused"; readonly message: string };
  readonly notStarted: ReadonlyArray<CoordinatorProposalNotStartedWorker>;
}> {
  const { client, coordinator } = input;
  const { executePlannerProposal } = client;
  if (executePlannerProposal === undefined || coordinator === undefined) {
    return {
      answer: { status: "refused", message: "Proposal decisions are unavailable." },
      notStarted: [],
    };
  }
  const outcome = await approveCoordinatorProposalBatch({
    port: {
      execute: (command) => client.execute(command),
      executePlannerProposal,
      putEvidence: (id, text) => client.putEvidence(id, text),
      executeOperation: (command) => client.executeOperation(command),
      readBranchPrefix: async () => input.branchPrefix,
    },
    entries: input.entries,
    coordinator,
    ...(input.settledIds === undefined ? {} : { settledIds: input.settledIds }),
  });
  return { answer: batchApprovalResult(outcome), notStarted: outcome.notStartedWorkers ?? [] };
}

/**
 * What an Approve all did. An approved worker started, waits for earlier
 * work, or was created without its first turn, and the answer counts each,
 * so none reads as started when it is not.
 */
export function batchApprovalResult(outcome: CoordinatorProposalBatchOutcome): {
  readonly status: "confirmed" | "refused";
  readonly message: string;
} {
  const queuedCount = outcome.queued ?? 0;
  const summaryParts: string[] = [];
  if (outcome.approved > 0) {
    summaryParts.push(`${String(outcome.approved)} started`);
  }
  if (queuedCount > 0) {
    summaryParts.push(`${String(queuedCount)} queued for prerequisites`);
  }
  if (outcome.notStarted > 0) {
    summaryParts.push(`${String(outcome.notStarted)} created but did not start`);
  }
  if (outcome.failure !== undefined) {
    const prefix = summaryParts.length > 0 ? `${summaryParts.join(", ")}; ` : "";
    return {
      status: "refused",
      message: `${prefix}${String(outcome.remaining)} remaining: ${outcome.failure}`,
    };
  }
  if (outcome.notStarted > 0) {
    return {
      status: "refused",
      message: `${summaryParts.join(", ")}. Open each affected worker to retry its first turn.`,
    };
  }
  return {
    status: "confirmed",
    message: summaryParts.length > 0 ? `${summaryParts.join(", ")}.` : "Assignments approved.",
  };
}
