import "../styles/canvas-forms.css";
import type { ModelPickerSelection, PickerGroup } from "@octant/domain";
import { useId, useMemo, useState } from "react";
import { ModelPicker } from "../providers/ModelPicker";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import {
  CANVAS_GENERATOR_KINDS,
  CANVAS_GENERATOR_LABELS,
  canvasGeneratorPickerGroups,
  canvasGeneratorPrompt,
  canvasGeneratorSelection,
  canvasGeneratorTitle,
} from "./canvasGenerator";
import type { CanvasGeneratorKind } from "./canvasGeneratorContext";

/** The thread to start: its title, its first message, and its model. */
export interface CanvasGeneratorRequest {
  readonly kind: CanvasGeneratorKind;
  readonly title: string;
  readonly prompt: string;
  readonly selection: ModelPickerSelection;
}

export interface CanvasGeneratorDialogProps {
  readonly initialKind: CanvasGeneratorKind;
  /** The window's Chat models; the dialog offers those that can call the Canvas tool. */
  readonly groups: ReadonlyArray<PickerGroup>;
  /** The person's Chat choice, offered first when it can call the tool. */
  readonly preferred?: ModelPickerSelection;
  /** Starts the thread; resolves to why it could not, or undefined once it has. */
  readonly onStart: (request: CanvasGeneratorRequest) => Promise<string | undefined>;
  readonly onClose: () => void;
  readonly onOpenProviderSettings?: () => void;
}

const PLACEHOLDERS: Readonly<Record<CanvasGeneratorKind, string>> = {
  look: "Calm and warm, for client reports: a serif heading, an ink-blue accent, dark mode.",
  deck: "A ten-slide quarterly review for the board, with a metrics slide and a roadmap.",
  document: "A design review: context, options with trade-offs, the decision, open questions.",
  dashboard: "Weekly product health: active users, retention, errors, and releases.",
  sheet: "A hiring budget: roles, start months, salaries, and the yearly total.",
};

/**
 * Ask an agent to make a look or a template. The dialog starts an ordinary
 * Chat thread with the chosen model and a first message that sends it to the
 * Canvas tool's guide; the agent makes the work in a Canvas and checks it
 * with preview, and the person saves it from that Canvas when it is right.
 */
export function CanvasGeneratorDialog(props: CanvasGeneratorDialogProps) {
  const fieldId = useId();
  const [kind, setKind] = useState<CanvasGeneratorKind>(props.initialKind);
  const [description, setDescription] = useState("");
  const groups = useMemo(() => canvasGeneratorPickerGroups(props.groups), [props.groups]);
  const [selection, setSelection] = useState<ModelPickerSelection | undefined>(() =>
    canvasGeneratorSelection(groups, props.preferred),
  );
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | undefined>(undefined);

  async function start(): Promise<void> {
    if (selection === undefined || busy) return;
    setBusy(true);
    setRefusal(undefined);
    let failed: string | undefined;
    try {
      failed = await props.onStart({
        kind,
        title: canvasGeneratorTitle(kind),
        prompt: canvasGeneratorPrompt(kind, description),
        selection,
      });
    } catch {
      failed = "The thread could not be started. Try again.";
    }
    setBusy(false);
    if (failed === undefined) props.onClose();
    else setRefusal(failed);
  }

  return (
    <OctantDialog
      describedBy={`${fieldId}-about`}
      label={kind === "look" ? "New look" : "New template"}
      labelledBy={`${fieldId}-heading`}
      onClose={() => {
        if (!busy) props.onClose();
      }}
      open
    >
      <form
        className="canvas-revise-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void start();
        }}
      >
        <OctantDialogHeader
          description="An agent makes it in a new Chat thread, in a Canvas you can watch, and checks its work. You save it from that Canvas when it is right."
          descriptionId={`${fieldId}-about`}
          title={kind === "look" ? "New look" : "New template"}
          titleId={`${fieldId}-heading`}
        />
        <label className="canvas-create__label" htmlFor={`${fieldId}-kind`}>
          What to make
        </label>
        <OctantSelectField
          disabled={busy}
          id={`${fieldId}-kind`}
          onValueChange={(value) => {
            const next = CANVAS_GENERATOR_KINDS.find((candidate) => candidate === value);
            if (next !== undefined) setKind(next);
          }}
          options={CANVAS_GENERATOR_KINDS.map((id) => ({ id, label: CANVAS_GENERATOR_LABELS[id] }))}
          value={kind}
        />
        <label className="canvas-create__label" htmlFor={`${fieldId}-description`}>
          Describe it
        </label>
        <OctantTextarea
          disabled={busy}
          id={`${fieldId}-description`}
          maxLength={4000}
          onChange={(event) => setDescription(event.target.value)}
          placeholder={PLACEHOLDERS[kind]}
          rows={4}
          value={description}
        />
        <p className="canvas-create__label" id={`${fieldId}-model`}>
          Model
        </p>
        {groups.length === 0 ? (
          <p className="canvas-start-from__note" role="note">
            No model here can use the Canvas tool. Turn on one that can in Settings.
          </p>
        ) : (
          <ModelPicker
            ariaLabel="Model that makes it"
            disabled={busy}
            groups={groups}
            onSelect={(next) =>
              setSelection({ providerInstanceId: next.providerInstanceId, modelId: next.modelId })
            }
            {...(props.onOpenProviderSettings === undefined
              ? {}
              : { onOpenProviderSettings: props.onOpenProviderSettings })}
            {...(selection === undefined
              ? {}
              : {
                  selectedModelId: selection.modelId,
                  selectedProviderInstanceId: selection.providerInstanceId,
                })}
          />
        )}
        {refusal === undefined ? null : (
          <OctantAlert tone="danger" layout="row">
            {refusal}
          </OctantAlert>
        )}
        <OctantDialogFooter className="canvas-create__actions">
          <OctantButton disabled={busy} onClick={props.onClose} type="button" variant="outline">
            Cancel
          </OctantButton>
          <OctantButton disabled={busy || selection === undefined} type="submit">
            Start
          </OctantButton>
        </OctantDialogFooter>
      </form>
    </OctantDialog>
  );
}
