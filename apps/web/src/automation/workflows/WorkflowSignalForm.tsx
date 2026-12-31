import "../../styles/workflow-runs.css";
import type { ScriptedWorkflowRouteWait } from "@octant/contracts/scripted-workflow-routes";
import { useId, useState } from "react";
import { OctantAlert } from "../../ui/base/OctantAlert";
import { OctantButton } from "../../ui/base/OctantButton";
import { OctantTextarea } from "../../ui/base/OctantTextarea";
import { formatAutomationInstant } from "@octant/domain/automation-center-model";
import { workflowRefusalWords, workflowSignalOpen } from "./workflowPresentation";
import type { WorkflowCommandOutcome } from "./workflowLoads";

export interface WorkflowSignalFormProps {
  readonly wait: ScriptedWorkflowRouteWait;
  readonly now: number;
  readonly onSend: (value: unknown) => Promise<WorkflowCommandOutcome>;
}

type Sending =
  | { readonly status: "idle" }
  | { readonly status: "sending" }
  | { readonly status: "sent" }
  | { readonly status: "lost" }
  | { readonly status: "refused"; readonly words: string };

/** One open signal wait: the JSON value the person sends to wake it. */
export function WorkflowSignalForm(props: WorkflowSignalFormProps) {
  const fieldId = useId();
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const [sending, setSending] = useState<Sending>({ status: "idle" });
  const expired = !workflowSignalOpen(props.wait, props.now);

  const send = async (): Promise<void> => {
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      setProblem("That is not valid JSON.");
      return;
    }
    setProblem(undefined);
    setSending({ status: "sending" });
    const outcome = await props.onSend(value);
    setSending(
      outcome.status === "done"
        ? { status: "sent" }
        : outcome.status === "lost"
          ? { status: "lost" }
          : { status: "refused", words: workflowRefusalWords(outcome.reason, outcome.message) },
    );
  };

  return (
    <section aria-label={`Signal wait ${props.wait.name}`} className="workflow-signal">
      <h4 className="workflow-question__title">{props.wait.name}</h4>
      <p className="oct-meta">
        Waiting for a signal
        {props.wait.deadline === undefined || expired
          ? ""
          : `, until ${formatAutomationInstant(props.wait.deadline)}`}
      </p>
      {expired ? (
        <p className="workflow-signal__expired">Expired</p>
      ) : (
        <>
          <label className="oct-meta" htmlFor={fieldId}>
            Signal value (JSON)
          </label>
          <OctantTextarea
            aria-invalid={problem === undefined ? undefined : true}
            className="workflow-signal__value"
            id={fieldId}
            onChange={(event) => setText(event.currentTarget.value)}
            rows={3}
            spellCheck={false}
            value={text}
          />
          {problem === undefined ? null : <OctantAlert tone="warning">{problem}</OctantAlert>}
          {sending.status === "lost" ? (
            <OctantAlert layout="row" tone="warning">
              The signal did not arrive, or its answer did not. The wait was reloaded; send it again
              if it is still open.
            </OctantAlert>
          ) : null}
          {sending.status === "refused" ? (
            <OctantAlert tone="warning">{sending.words}</OctantAlert>
          ) : null}
          <OctantButton
            className="workflow-signal__send"
            disabled={sending.status === "sending" || text.trim() === ""}
            onClick={() => void send()}
            type="button"
            variant="ask"
          >
            {sending.status === "lost" ? "Send again" : "Send"}
          </OctantButton>
        </>
      )}
    </section>
  );
}
