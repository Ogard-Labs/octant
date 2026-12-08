import {
  declineWaitingApprovals,
  executeMobileCodeOperation,
  listMobileWorkRequests,
  resolveMobileWorkApproval,
  type ApprovalDecline,
  type MobileRemoteTransport,
  type WaitingApprovalsDeclined,
} from "@octant/client-runtime";
import { decodeCodeOperationId, type WorkRequest } from "@octant/contracts";
import type { PendingRequest } from "@octant/contracts/pending-requests";
import { readThreadPendingRequests } from "../surfaces/threadPendingRequests";

type CodeApproval = Extract<PendingRequest, { readonly mode: "code"; readonly kind: "approval" }>;

/**
 * A message the phone sends now declines every approval its thread shows,
 * as on the desktop: each through its own Deny and route, the first ask
 * that takes a reason getting the message as its reason (`reason` is
 * undefined when the message carries files). The host's list is read again
 * after the declines, so an approval that arrived meanwhile keeps the
 * message on the phone.
 */
export async function declineThreadApprovalsForMessage(input: {
  readonly transport: MobileRemoteTransport;
  readonly mode: "code" | "work";
  readonly threadId: string;
  /** A Work thread's Project; its requests are read under it. */
  readonly projectId?: string;
  readonly reason: string | undefined;
}): Promise<WaitingApprovalsDeclined> {
  const { transport, threadId } = input;
  if (input.mode === "code") {
    let shown: ReadonlyArray<CodeApproval> = [];
    return declineWaitingApprovals({
      waiting: async () => {
        const { requests } = await readThreadPendingRequests(transport, threadId);
        // Oldest first, as the cards stand.
        shown = [
          ...requests.filter(
            (request): request is CodeApproval =>
              request.mode === "code" &&
              request.kind === "approval" &&
              String(request.threadId) === threadId,
          ),
        ].sort((left, right) => left.requestedAt.localeCompare(right.requestedAt));
        return shown.map((request) => ({
          id: String(request.answer.approvalId),
          takesReason: request.answers?.reason === true,
        }));
      },
      reason: input.reason,
      decline: async (approval, reason): Promise<ApprovalDecline> => {
        const request = shown.find((entry) => String(entry.answer.approvalId) === approval.id);
        if (request === undefined) return "not-delivered";
        const result = await executeMobileCodeOperation(transport, {
          kind: "answer-provider-approval",
          operationId: decodeCodeOperationId(globalThis.crypto.randomUUID()),
          threadId: request.answer.threadId,
          checkoutId: request.answer.checkoutId,
          approvalId: request.answer.approvalId,
          decision: "denied",
          ...(reason === undefined ? {} : { reason }),
        });
        if (result.kind !== "provider-turn-state" || result.failure !== undefined) return false;
        if (result.state === "failed") return false;
        return result.declineReason === "delivered" ? "delivered" : "not-delivered";
      },
    });
  }
  const projectId = input.projectId;
  if (projectId === undefined) return "none";
  let shown: ReadonlyArray<WorkRequest> = [];
  return declineWaitingApprovals({
    waiting: async () => {
      shown = (await listMobileWorkRequests(transport, { threadId, projectId })).filter(
        (request) => request.status === "pending" && request.detail.kind === "approval",
      );
      return shown.map((request) => ({
        id: String(request.requestId),
        takesReason: request.detail.kind === "approval" && request.detail.answers?.reason === true,
      }));
    },
    reason: input.reason,
    decline: async (approval, reason): Promise<ApprovalDecline> => {
      const request = shown.find((entry) => String(entry.requestId) === approval.id);
      if (request === undefined) return "not-delivered";
      const answer = await resolveMobileWorkApproval({
        transport,
        request,
        approved: false,
        ...(reason === undefined ? {} : { declineReason: reason }),
      });
      if (answer.status !== "answered") return false;
      return answer.result.kind === "work-request-resolved" &&
        answer.result.declineReason === "delivered"
        ? "delivered"
        : "not-delivered";
    },
  });
}
