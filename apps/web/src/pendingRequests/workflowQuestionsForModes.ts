import type { ThreadRoute } from "@octant/contracts";
import type { WorkflowQuestionPendingRequest } from "@octant/contracts/pending-requests";

/** The workflow questions of a surface's modes, oldest first. */
export function workflowQuestionsForModes(
  questions: ReadonlyArray<WorkflowQuestionPendingRequest>,
  modes: ReadonlyArray<ThreadRoute> | undefined,
): ReadonlyArray<WorkflowQuestionPendingRequest> {
  if (modes === undefined) return [];
  return questions
    .filter((question) => modes.includes(question.mode))
    .toSorted((a, b) => a.requestedAt.localeCompare(b.requestedAt));
}
