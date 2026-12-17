import type { ScriptedWorkflowRouteRunSummary } from "@octant/contracts/scripted-workflow-routes";

export const COMMAND_CONFIRMATION_LABEL = "Octant command confirmation";

/** Only the host assigns request ids. A workflow can choose any title and button labels. */
export function isWorkflowCommandConfirmation(requestId: string): boolean {
  return requestId.startsWith("scripted-workflow-command:");
}

/** Only surfaces that show the literal launch details acknowledge them. */
export function workflowCommandConfirmationAnswer(question: {
  readonly requestId: string;
  readonly detail?: string | undefined;
}) {
  return isWorkflowCommandConfirmation(question.requestId) && question.detail
    ? { commandConfirmation: true as const }
    : {};
}

/**
 * A run's own title and subject link, when the script labelled it. The label
 * crosses the wire as unknown, so each part is checked here, and a subject
 * opens only as a web link.
 */
export function workflowRunLabel(
  run: Pick<ScriptedWorkflowRouteRunSummary, "label" | "workflow">,
): {
  readonly title: string;
  readonly subject?: string;
} {
  const label = run.label;
  const record =
    typeof label === "object" && label !== null ? (label as Readonly<Record<string, unknown>>) : {};
  const title =
    typeof record["title"] === "string" && record["title"] !== "" ? record["title"] : run.workflow;
  const subject = record["subject"];
  return typeof subject === "string" && /^https?:\/\//i.test(subject)
    ? { title, subject }
    : { title };
}
