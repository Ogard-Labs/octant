import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ScriptedWorkflowClient } from "@octant/client-runtime/scripted-workflow-client";
import type { WorkflowQuestionPendingRequest } from "@octant/contracts/pending-requests";
import { createContext, useContext } from "react";

/**
 * Needs you rows and a step's thread reach a workflow run through this
 * access, without knowing the workflow client or the page. The shell supplies
 * it; a surface that finds none shows nothing workflow-shaped.
 */

/** The turn a thread shows: a folder thread's turn, or a checkout thread's operation. */
export type WorkflowTurnIdentity =
  | {
      readonly mode: typeof THREAD_ROUTE.folder;
      readonly threadId: string;
      readonly turnId: string;
    }
  | {
      readonly mode: typeof THREAD_ROUTE.checkout;
      readonly threadId: string;
      readonly operationId: string;
    };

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
  readonly commandConfirmation?: true;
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

/**
 * The access the shell holds from start-up. The adapter and the workflow
 * client load on the first read or answer, so the start-up chunk carries
 * neither; an adapter that
 * cannot load reads as `unknown` and answers as `not-delivered`, the same as
 * a silent host.
 */
export function createLazyWorkflowRunsAccess(
  loadClient: () => Promise<Pick<ScriptedWorkflowClient, "turnOwner" | "command">>,
  openRun: (target: WorkflowRunTarget) => void,
): WorkflowRunsAccess {
  const load = () =>
    Promise.all([loadClient(), import("./createWorkflowRunsAccess")]).then(
      ([client, { createWorkflowRunsAccess }]) => createWorkflowRunsAccess(client, openRun),
    );
  return {
    readTurnOwner: (turn, signal) =>
      load().then(
        (access) => access.readTurnOwner(turn, signal),
        () => ({ status: "unknown" }),
      ),
    answerQuestion: (question, answer) =>
      load().then(
        (access) => access.answerQuestion(question, answer),
        () => ({ status: "not-delivered" }),
      ),
    openRun,
  };
}

export const WorkflowRunsContext = createContext<WorkflowRunsAccess | undefined>(undefined);

export function useWorkflowRunsAccess(): WorkflowRunsAccess | undefined {
  return useContext(WorkflowRunsContext);
}
