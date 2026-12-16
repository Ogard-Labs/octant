import type { WorkflowQuestionPendingRequest } from "@octant/contracts/pending-requests";

/** One choice of a workflow question as a row words it. */
export interface WorkflowQuestionChoice {
  readonly value: string;
  readonly label: string;
  /** The run asks why before it takes this choice, so only the run answers it. */
  readonly requireReason: boolean;
}

/** The choices a row or command can answer by itself, each with its label. */
export function workflowQuestionChoices(
  question: WorkflowQuestionPendingRequest,
): ReadonlyArray<WorkflowQuestionChoice> {
  return question.choices.map((choice) => ({
    value: choice.value,
    label: choice.label ?? choice.value,
    requireReason: choice.requireReason === true,
  }));
}

/** "<workflow> asks: <title>", the words a row and a command give the question. */
export function workflowQuestionHeadline(question: WorkflowQuestionPendingRequest): string {
  return `${question.workflow} asks: ${question.title}`;
}
