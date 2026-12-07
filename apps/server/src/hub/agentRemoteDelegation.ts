// An agent's helper request that names a target member. It reaches the same
// delegating service the loopback administration routes use, so the parent
// thread's rules, the peer grant on the target, the approvals there, the result
// framed as outside content, and cancellation are one set of rules. The agent
// supplies a task, a member and that member's own id for the Project; it never
// supplies a posture. This host's Project id only identifies the parent's Project
// here: Projects have their own ids on each host, so it is never sent on.

import {
  decodeDelegationStartCommand,
  type DelegationResult,
  type Project,
} from "@octant/contracts";
import type {
  AgentRunDelegationResult,
  RemoteDelegationPort,
  RemoteHelperRead,
  RemoteResultPiece,
} from "../agentRun/agentRunDelegation";
import {
  framedDelegationResultPiece,
  type DelegatingSpokeService,
  type DelegationProgress,
} from "./delegatingSpokeService";

export interface AgentRemoteDelegationOptions {
  readonly delegation: Pick<
    DelegatingSpokeService,
    | "cancel"
    | "delegate"
    | "listTargets"
    | "listForParent"
    | "parentThreadOf"
    | "refresh"
    | "settleResultDelivery"
  >;
  readonly readProject: (projectId: string) => Pick<Project, "type"> | undefined;
  readonly isWorkEnabled: () => boolean;
}

const WORK_ONLY_MESSAGE =
  "Only a Work thread in a Work Project, or a Code thread in a Code Project, can start a helper on another member.";

function refusal(reason: string, message?: string): AgentRunDelegationResult {
  return { status: "refused", reason, ...(message === undefined ? {} : { message }) };
}

export function createAgentRemoteDelegation(
  options: AgentRemoteDelegationOptions,
): RemoteDelegationPort {
  return {
    listTargets: () => options.delegation.listTargets(),
    list: (parentThreadId) =>
      options.delegation.listForParent(parentThreadId).map((entry) => ({
        requestId: String(entry.requestId),
        memberId: String(entry.targetMemberId),
        state: entry.state,
        resultAvailable: entry.resultRecorded === true && entry.result !== undefined,
      })),
    read: async (parentThreadId, requestId, piece) => {
      // Only the thread that sent a request may read it; another thread's id
      // reads as unknown before anything is sent to the member.
      if (options.delegation.parentThreadOf(requestId) !== parentThreadId) {
        return { status: "not-found" };
      }
      const sent = options.delegation
        .listForParent(parentThreadId)
        .find((entry) => String(entry.requestId) === requestId);
      if (sent === undefined) return { status: "not-found" };
      return helperRead(
        await options.delegation.refresh(requestId),
        String(sent.targetMemberId),
        piece,
      );
    },
    collect: (parentThreadId, requestId) => {
      if (options.delegation.parentThreadOf(requestId) !== parentThreadId) return;
      options.delegation.settleResultDelivery(requestId, "collected");
    },
    cancel: async (parentThreadId, requestId) => {
      // Only the thread that sent a request may stop it; another thread's id
      // reads as unknown before anything is sent to the member.
      if (options.delegation.parentThreadOf(requestId) !== parentThreadId) {
        return { status: "not-found" };
      }
      const sent = options.delegation
        .listForParent(parentThreadId)
        .find((entry) => String(entry.requestId) === requestId);
      if (sent === undefined) return { status: "not-found" };
      const memberId = String(sent.targetMemberId);
      const cancelled = await options.delegation.cancel(requestId);
      switch (cancelled.status) {
        case "unknown-request":
          return { status: "not-found" };
        case "target-unreachable":
          return { status: "cancel-pending", memberId };
        case "refused-by-target":
          return { status: "refused-by-target", memberId };
        case "cancelled":
        case "already-finished":
          return { status: cancelled.status, memberId };
      }
    },
    start: async (input) => {
      // A Work thread in a Work Project sends Work; a Code thread in a Code
      // Project sends Code, which the member takes only into a Project its
      // person marked for it.
      const mode = input.mode === "work" || input.mode === "code" ? input.mode : undefined;
      if (
        mode === undefined ||
        input.projectId === undefined ||
        options.readProject(input.projectId)?.type !== mode
      ) {
        return refusal("remote-delegation-work-only", WORK_ONLY_MESSAGE);
      }
      if (mode === "work" && !options.isWorkEnabled()) {
        return refusal("work-disabled", "Work is turned off on this host.");
      }
      let command: ReturnType<typeof decodeDelegationStartCommand>;
      try {
        // Always approval-gated: the parent's ceiling and the member's grant
        // clamp it further, and a request above either is refused, never run
        // narrower.
        command = decodeDelegationStartCommand({
          parent: { mode, threadId: input.parentThreadId },
          targetMemberId: input.targetMemberId,
          projectId: input.targetProjectId,
          task: input.task,
          authority: { mode, posture: "approval-gated" },
        });
      } catch {
        return refusal("not-in-roster", "No member of this hub has that id.");
      }
      const outcome = await options.delegation.delegate(command, { windowId: input.windowId });
      switch (outcome.status) {
        case "delegated":
          return {
            status: "delegated-remote",
            requestId: String(outcome.requestId),
            targetMemberId: input.targetMemberId,
            state: "accepted",
            authority: { mode: outcome.authority.mode, posture: outcome.authority.posture },
          };
        case "pending-acceptance":
          return {
            status: "delegated-remote",
            requestId: String(outcome.requestId),
            targetMemberId: input.targetMemberId,
            state: "pending-acceptance",
          };
        case "refused-by-target":
          // A member that paused new work keeps the sender's grant; the
          // agent hears that, matched to the one known word, never the text.
          if (outcome.reason === "not-accepting") {
            return refusal(
              "target-not-accepting",
              "The member is not accepting new delegated work right now; its grant is unchanged.",
            );
          }
          // The member's own words are outside content and stay out of the model's context.
          return refusal(
            "target-refused",
            `The member refused the request (HTTP ${outcome.httpStatus}); its grant does not allow it.`,
          );
        case "refused":
          return refusal(outcome.kind);
      }
    },
  };
}

/** What the delegating service read, in the words `octant_agents` answers with. */
function helperRead(
  progress: DelegationProgress,
  memberId: string,
  piece: RemoteResultPiece | undefined,
): RemoteHelperRead {
  // The parent was marked before refresh handed the result on, so a piece
  // of it is framed from the same kept result.
  const completed = (result: DelegationResult, framedText: string): RemoteHelperRead => {
    if (piece === undefined) return { status: "completed", memberId, framedText };
    const read = framedDelegationResultPiece(result, memberId, piece.offset, piece.maxBytes);
    if (read === undefined) return { status: "offset-past-end", memberId };
    return {
      status: "completed",
      memberId,
      framedText: read.framedText,
      ...(read.nextOffset === undefined ? {} : { nextOffset: read.nextOffset }),
    };
  };
  switch (progress.status) {
    case "unknown-request":
      return { status: "not-found" };
    case "target-unreachable":
      return { status: "unreachable", memberId };
    case "refused-by-target":
      // The member's own words stay out of the model's context.
      return { status: "refused-by-target", memberId };
    case "in-progress":
      return { status: "in-progress", memberId, state: progress.state };
    case "ended":
      return { status: "ended", memberId, state: progress.state };
    case "completed":
      return completed(progress.result, progress.framedText);
    case "already-recorded":
      return progress.framedText === undefined || progress.result === undefined
        ? { status: "ended", memberId, state: "completed" }
        : completed(progress.result, progress.framedText);
  }
}
