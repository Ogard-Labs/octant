import type { WorkflowQuestionPendingRequest } from "@octant/contracts/pending-requests";
import {
  workflowQuestionChoices,
  workflowQuestionHeadline,
} from "../pendingRequests/workflowQuestionChoices";
import type { OctantCommand } from "./commandModel";
import { MODE_LABEL, waited, type NeedsYouSources } from "./needsYouCommands";

/**
 * One row that opens the run, and one command per choice that needs no
 * reason. A choice that asks why is reached through the run.
 */
export function workflowQuestionCommands(
  question: WorkflowQuestionPendingRequest,
  sources: NeedsYouSources,
): ReadonlyArray<OctantCommand> {
  const headline = workflowQuestionHeadline(question);
  const key = `${String(question.runId)}:${question.requestId}:${String(question.attempt)}`;
  const detail = [
    MODE_LABEL[question.mode],
    waited(sources.nowMs - Date.parse(question.requestedAt)),
  ].join(" · ");
  const target = { runId: String(question.runId), projectId: String(question.projectId) };
  const commands: Array<OctantCommand> = [
    {
      id: `needs-you:workflow:${key}`,
      title: headline,
      group: "Needs you",
      detail,
      keywords: ["waiting", "needs you", "workflow", "question", question.workflow, question.title],
      action: { kind: "run", run: () => sources.onOpenWorkflowRun?.(target) },
    },
  ];
  if (sources.onAnswerWorkflowQuestion === undefined) return commands;
  const answer = sources.onAnswerWorkflowQuestion;
  for (const choice of workflowQuestionChoices(question)) {
    if (choice.requireReason) continue;
    commands.push({
      id: `needs-you:workflow-choice:${key}:${choice.value}`,
      title: `${choice.label}: ${headline}`,
      group: "Needs you",
      detail,
      keywords: [choice.label, "workflow", "answer", question.workflow, question.title],
      action: { kind: "run", run: () => answer(question, choice.value) },
    });
  }
  return commands;
}
