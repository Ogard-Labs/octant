import type { ScriptedWorkflowRouteRunSummary } from "@octant/contracts/scripted-workflow-routes";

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
