import type { AgentRunId, ThreadDeliveryMark } from "@octant/contracts";
import type { CoordinatorScopeOrigin } from "@octant/contracts/code-operation-events";
import { sharedScopeOrigin } from "../turnScope";

/**
 * The origin of a turn that brings helpers' results or questions to the thread
 * that started them: the one each run was started with, so a coordinator goes
 * on where the person or its own turn left it. One run started without the
 * scope leaves the whole turn without it. A report from a side task that is a
 * thread, and a result from another computer, name no turn that started them.
 */
export function deliveryScopeOrigin(
  delivery: ThreadDeliveryMark | undefined,
  startedFrom: (runId: AgentRunId) => CoordinatorScopeOrigin | undefined,
): CoordinatorScopeOrigin | undefined {
  if (delivery?.kind === "agent-result") {
    return sharedScopeOrigin((delivery.runIds ?? [delivery.runId]).map(startedFrom));
  }
  return delivery?.kind === "helper-question"
    ? sharedScopeOrigin(delivery.requests.map(({ runId }) => startedFrom(runId)))
    : undefined;
}
