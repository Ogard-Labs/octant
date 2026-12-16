import type { WorkflowQuestionPendingRequest } from "@octant/contracts/pending-requests";
import { createContext, useContext } from "react";

/**
 * Needs you rows and a step's thread reach a workflow run through this
 * access, without knowing the workflow client or the page. The shell supplies
 * it; a surface that finds none shows nothing workflow-shaped.
 */

/** The turn a thread shows: a Work thread's turn, or a Code thread's operation. */
export type WorkflowTurnIdentity =
  | { readonly mode: "work"; readonly threadId: string; readonly turnId: string }
  | { readonly mode: "code"; readonly threadId: string; readonly operationId: string };

/** `unknown` is a read that failed or was refused: the thread keeps its own buttons. */
export type WorkflowTurnOwnerRead =
  | { readonly status: "loading" }
  | {
      readonly status: "owned";
      readonly runId: string;
      readonly workflow: string;
      readonly projectId: string;
    }
  | { readonly status: "not-owned" }
  | { readonly status: "unknown" };

export interface WorkflowRunTarget {
  readonly runId: string;
  readonly projectId: string;
}

export interface WorkflowQuestionAnswer {
  readonly choice: string;
  readonly reason?: string;
  readonly commandId: string;
}

export type WorkflowQuestionAnswerResult =
  | { readonly status: "answered" }
  | { readonly status: "refused"; readonly reason: string; readonly message?: string }
  | { readonly status: "not-delivered" };

export interface WorkflowRunsAccess {
  readonly readTurnOwner: (
    turn: WorkflowTurnIdentity,
    signal?: AbortSignal,
  ) => Promise<Exclude<WorkflowTurnOwnerRead, { status: "loading" }>>;
  readonly answerQuestion: (
    question: WorkflowQuestionPendingRequest,
    answer: WorkflowQuestionAnswer,
  ) => Promise<WorkflowQuestionAnswerResult>;
  readonly openRun: (target: WorkflowRunTarget) => void;
}

export const WorkflowRunsContext = createContext<WorkflowRunsAccess | undefined>(undefined);

export function useWorkflowRunsAccess(): WorkflowRunsAccess | undefined {
  return useContext(WorkflowRunsContext);
}
