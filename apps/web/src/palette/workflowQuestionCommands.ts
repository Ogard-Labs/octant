import type {
  PendingRequest,
  WorkflowQuestionPendingRequest,
} from "@octant/contracts/pending-requests";
import {
  COMMAND_CONFIRMATION_LABEL,
  isWorkflowCommandConfirmation,
} from "../automation/workflows/workflowRunLabel";
import { couldNot } from "../shell/windowNotice";
import type { OctantCommand } from "./commandModel";
import { waited, type NeedsYouSources, type NeedsYouWorkflowQuestions } from "./needsYouCommands";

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

/** Host confirmations keep their origin ahead of any words the script controls. */
export function workflowQuestionHeadline(question: WorkflowQuestionPendingRequest): string {
  if (isWorkflowCommandConfirmation(question.requestId)) {
    return `${COMMAND_CONFIRMATION_LABEL} · ${question.workflow} · ${question.title}`;
  }
  return `${question.workflow} asks: ${question.title}`;
}

/**
 * One row that opens the run, and one command per choice that needs no
 * reason. A choice that asks why is reached through the run.
 */
export function workflowQuestionCommands(
  question: WorkflowQuestionPendingRequest,
  sources: NeedsYouSources,
): ReadonlyArray<OctantCommand> {
  const headline = workflowQuestionHeadline(question);
  const confirmation = isWorkflowCommandConfirmation(question.requestId);
  const key = `${String(question.runId)}:${question.requestId}:${String(question.attempt)}`;
  const detail = [
    ...(confirmation ? ["Review in run"] : []),
    sources.projectNames.get(question.projectId) ?? "Workflow",
    waited(sources.nowMs - Date.parse(question.requestedAt)),
  ].join(" · ");
  const target = { runId: String(question.runId), projectId: String(question.projectId) };
  const commands: Array<OctantCommand> = [
    {
      id: `needs-you:workflow:${key}`,
      title: headline,
      group: "Needs you",
      asks: "user-input",
      detail,
      keywords: ["waiting", "needs you", "workflow", "question", question.workflow, question.title],
      action: { kind: "run", run: () => sources.workflowRuns?.openRun(target) },
    },
  ];
  const runs = sources.workflowRuns;
  // A palette row cannot show all the text and the folder a launch would use.
  if (runs === undefined || confirmation) return commands;
  const answer = (choice: string) =>
    void runs
      .answerQuestion(question, { choice, commandId: crypto.randomUUID() })
      .then((result) => {
        if (result.status === "refused") {
          sources.onNotice?.(couldNot("send the answer", result.message ?? result.reason));
        } else if (result.status === "not-delivered") {
          sources.onNotice?.(couldNot("send the answer", "It did not reach this computer."));
        }
        sources.refresh?.();
      });
  for (const choice of workflowQuestionChoices(question)) {
    if (choice.requireReason) continue;
    commands.push({
      id: `needs-you:workflow-choice:${key}:${choice.value}`,
      title: `${choice.label}: ${headline}`,
      group: "Needs you",
      detail,
      keywords: [choice.label, "workflow", "answer", question.workflow, question.title],
      action: { kind: "run", run: () => answer(choice.value) },
    });
  }
  return commands;
}

/** The workflow questions in one read of the pending list, with the code that words them. */
export function needsYouWorkflowQuestions(
  requests: ReadonlyArray<PendingRequest>,
): NeedsYouWorkflowQuestions {
  return {
    questions: requests.filter(
      (request): request is WorkflowQuestionPendingRequest => request.kind === "workflow-question",
    ),
    commands: workflowQuestionCommands,
  };
}
