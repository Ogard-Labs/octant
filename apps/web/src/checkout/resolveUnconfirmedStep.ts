import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import {
  decodeCodeOperationId,
  type CodeBoardCard,
  type CodeUnconfirmedStepOutcome,
} from "@octant/contracts";
import type { CheckoutRuntimeWorkId } from "@octant/contracts/checkout-threads";
import type { UnconfirmedStepResolution } from "./CheckoutBoard";

/**
 * Send the person's word on an unconfirmed pull request update or merge. A
 * refusal or an unreachable host is a value the card shows, never a throw.
 */
export async function resolveUnconfirmedStep(
  client: Pick<CheckoutThreadClient, "executeOperation">,
  card: Pick<CodeBoardCard, "threadId" | "checkoutId">,
  workId: CheckoutRuntimeWorkId,
  outcome: CodeUnconfirmedStepOutcome,
): Promise<UnconfirmedStepResolution> {
  try {
    const result = await client.executeOperation({
      kind: "resolve-unconfirmed-step",
      operationId: decodeCodeOperationId(globalThis.crypto.randomUUID()),
      threadId: card.threadId,
      checkoutId: card.checkoutId,
      workId,
      outcome,
    });
    return result.kind === "operation-failed"
      ? { status: "refused", message: result.failure.message }
      : { status: "resolved" };
  } catch {
    return { status: "refused", message: "Octant could not reach this computer. Try again." };
  }
}
