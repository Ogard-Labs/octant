import type { ScriptedWorkflowClient } from "@octant/client-runtime/scripted-workflow-client";
import type {
  WorkflowQuestionAnswer,
  WorkflowQuestionAnswerResult,
  WorkflowRunsAccess,
  WorkflowRunTarget,
  WorkflowTurnIdentity,
  WorkflowTurnOwnerRead,
} from "./workflowRunsAccess";
import type { WorkflowQuestionPendingRequest } from "@octant/contracts/pending-requests";

/**
 * The access the shell lends Needs you rows and a step's thread, built over
 * the workflow client. A read that is refused or fails is `unknown` and a
 * command that never got an answer is `not-delivered`, so no surface treats a
 * silence as a decision.
 */
export function createWorkflowRunsAccess(
  client: Pick<ScriptedWorkflowClient, "turnOwner" | "command">,
  openRun: (target: WorkflowRunTarget) => void,
): WorkflowRunsAccess {
  return {
    readTurnOwner: async (
      turn: WorkflowTurnIdentity,
      signal?: AbortSignal,
    ): Promise<Exclude<WorkflowTurnOwnerRead, { status: "loading" }>> => {
      try {
        const answer = await client.turnOwner(turn, signal);
        if (answer.status === "owned") {
          return {
            status: "owned",
            runId: answer.runId,
            workflow: answer.workflow,
            projectId: answer.projectId,
          };
        }
        return answer.status === "not-owned" ? { status: "not-owned" } : { status: "unknown" };
      } catch {
        return { status: "unknown" };
      }
    },
    answerQuestion: async (
      question: WorkflowQuestionPendingRequest,
      answer: WorkflowQuestionAnswer,
    ): Promise<WorkflowQuestionAnswerResult> => {
      try {
        const result = await client.command({
          kind: "answer",
          runId: question.runId,
          requestId: question.requestId,
          attempt: question.attempt,
          choice: answer.choice,
          ...(answer.commandConfirmation ? { commandConfirmation: true as const } : {}),
          ...(answer.reason === undefined ? {} : { reason: answer.reason }),
          commandId: answer.commandId,
        });
        return result.status === "refused"
          ? {
              status: "refused",
              reason: result.reason,
              ...(result.message === undefined ? {} : { message: result.message }),
            }
          : { status: "answered" };
      } catch {
        return { status: "not-delivered" };
      }
    },
    openRun,
  };
}
