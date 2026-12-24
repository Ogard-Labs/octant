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

/** `acme/parser#4` for an issue or a pull request, and any other link without its scheme. */
export function workflowSubjectLabel(subject: string): string {
  const reference =
    /^https?:\/\/[^/]+\/([^/]+\/[^/]+)\/(?:-\/)?(?:issues|pull|merge_requests)\/(\d+)\/?$/i.exec(
      subject,
    );
  return reference === null
    ? subject.replace(/^https?:\/\//i, "")
    : `${reference[1] ?? ""}#${reference[2] ?? ""}`;
}

const TRIGGER_WORDS = {
  once: "One-time schedule",
  interval: "Interval schedule",
  "weekly-local": "Weekly schedule",
  "file-arrival": "File arrival",
  "integration-event": "Integration event",
  "thread-finished": "Thread condition",
} as const;

/** What started a run, when it was not the person: nobody needs telling what they did themselves. */
export function workflowRunOrigin(
  run: Pick<ScriptedWorkflowRouteRunSummary, "origin" | "trigger" | "triggerLabel" | "by">,
): string | undefined {
  if (run.trigger !== undefined) return run.triggerLabel ?? TRIGGER_WORDS[run.trigger];
  if (run.by !== undefined || run.origin === "agent") return "Started by an agent";
  if (run.origin === "parent") return "Started by another workflow";
  return undefined;
}
