import "../../styles/workflow-runs.css";
import { validateJsonAgainstSchema } from "@octant/domain";
import { useId, useState } from "react";
import { OctantAlert } from "../../ui/base/OctantAlert";
import { OctantButton } from "../../ui/base/OctantButton";
import { OctantDialog } from "../../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../../ui/base/OctantDialogParts";
import { OctantTextarea } from "../../ui/base/OctantTextarea";
import type { WorkflowCommandOutcome } from "./workflowLoads";
import { workflowRefusalWords } from "./workflowPresentation";

export interface WorkflowStartDialogProps {
  readonly open: boolean;
  readonly name: string;
  readonly inputSchema: unknown;
  readonly onStart: (input: unknown) => Promise<WorkflowCommandOutcome>;
  readonly onClose: () => void;
}

const ANY_OBJECT: Readonly<Record<string, unknown>> = { type: "object" };

function asSchema(schema: unknown): Readonly<Record<string, unknown>> {
  return typeof schema === "object" && schema !== null && !Array.isArray(schema)
    ? (schema as Readonly<Record<string, unknown>>)
    : ANY_OBJECT;
}

/** Starts one run: the input is checked here against the workflow's schema, and again by the host. */
export function WorkflowStartDialog(props: WorkflowStartDialogProps) {
  const titleId = useId();
  const fieldId = useId();
  const [text, setText] = useState("{}");
  const [errors, setErrors] = useState<ReadonlyArray<string>>([]);
  const [starting, setStarting] = useState(false);

  const start = async (): Promise<void> => {
    let input: unknown;
    try {
      input = JSON.parse(text);
    } catch {
      setErrors(["That is not valid JSON."]);
      return;
    }
    const checked = validateJsonAgainstSchema(input, asSchema(props.inputSchema));
    if (!checked.ok) {
      setErrors(checked.errors);
      return;
    }
    setErrors([]);
    setStarting(true);
    const outcome = await props.onStart(input);
    setStarting(false);
    if (outcome.status === "done") props.onClose();
    else if (outcome.status === "lost") {
      setErrors(["Starting may not have gone through. Reload the runs before you try again."]);
    } else setErrors([workflowRefusalWords(outcome.reason, outcome.message)]);
  };

  return (
    <OctantDialog
      label={`Start ${props.name}`}
      labelledBy={titleId}
      onClose={props.onClose}
      open={props.open}
    >
      <OctantDialogHeader title={`Start ${props.name}`} titleId={titleId} />
      <label className="oct-meta" htmlFor={fieldId}>
        Input (JSON)
      </label>
      <OctantTextarea
        className="workflow-start__input"
        id={fieldId}
        onChange={(event) => setText(event.currentTarget.value)}
        rows={8}
        spellCheck={false}
        value={text}
      />
      {errors.length === 0 ? null : (
        <OctantAlert tone="warning">
          <ul className="workflow-start__errors">
            {errors.map((error) => (
              <li key={error}>{error}</li>
            ))}
          </ul>
        </OctantAlert>
      )}
      <OctantDialogFooter>
        <OctantButton disabled={starting} onClick={props.onClose} type="button" variant="secondary">
          Cancel
        </OctantButton>
        <OctantButton disabled={starting} onClick={() => void start()} type="button">
          Start
        </OctantButton>
      </OctantDialogFooter>
    </OctantDialog>
  );
}
