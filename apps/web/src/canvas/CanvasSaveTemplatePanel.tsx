import { ArtifactField } from "./ArtifactParts";
import "../styles/canvas-forms.css";
import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import type { CanvasDefinition, CanvasId } from "@octant/contracts/canvas";
import type { CanvasTemplateOmission } from "@octant/contracts/canvas-library";
import { canvasTemplateContents } from "@octant/domain/canvas-library-policy";
import { useId, useMemo, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantInput } from "../ui/base/OctantInput";

/** The dialog that holds the panel names itself by its title and its sentence. */
export const CANVAS_SAVE_TEMPLATE_TITLE_ID = "canvas-save-template-title";
export const CANVAS_SAVE_TEMPLATE_DESCRIPTION_ID = "canvas-save-template-description";

export interface CanvasSaveTemplatePanelProps {
  readonly client: Pick<CanvasClient, "changeLibrary">;
  readonly canvasId: CanvasId;
  /** The head version, which is what the host keeps. */
  readonly definition: Pick<CanvasDefinition, "title" | "blocks" | "presentation" | "designSystem">;
  readonly onClose: () => void;
}

const OMISSION_KIND: Readonly<Record<CanvasTemplateOmission["what"], string>> = {
  "project-file": "Project file",
  "browser-capture": "browser capture",
  "generated-image": "generated picture",
  "generated-video": "generated video",
  "kept-image": "kept picture",
  "project-source": "cited source",
  "project-face": "Project face",
  "thread-link": "link to a thread or pull request",
};

type Saving =
  | { readonly kind: "editing" }
  | { readonly kind: "saving" }
  | { readonly kind: "saved"; readonly omitted: ReadonlyArray<CanvasTemplateOmission> }
  | { readonly kind: "refused"; readonly message: string };

/**
 * Keep a Canvas as a template in the person's library: its blocks, slide
 * designs, and look, never its comments, versions, or thread. Everything that
 * resolves only under this Canvas's Project or thread stays behind, and the
 * panel names each one before and after the host keeps it.
 */
export function CanvasSaveTemplatePanel(props: CanvasSaveTemplatePanelProps) {
  const fieldId = useId();
  const [title, setTitle] = useState(props.definition.title);
  const [saving, setSaving] = useState<Saving>({ kind: "editing" });
  // The window's own reading of what stays behind; the host decides again.
  const leftOut = useMemo(
    () => canvasTemplateContents(props.definition).omitted,
    [props.definition],
  );
  const omitted = saving.kind === "saved" ? saving.omitted : leftOut;

  async function save(): Promise<void> {
    const change = props.client.changeLibrary;
    if (change === undefined) return;
    setSaving({ kind: "saving" });
    const trimmed = title.trim();
    try {
      const result = await change({
        kind: "save-template",
        canvasId: props.canvasId,
        ...(trimmed.length === 0 ? {} : { title: trimmed }),
      });
      setSaving(
        result.kind === "canvas-library"
          ? { kind: "saved", omitted: result.omitted ?? [] }
          : { kind: "refused", message: result.message },
      );
    } catch {
      setSaving({ kind: "refused", message: "The template could not be saved. Try again." });
    }
  }

  return (
    <form
      aria-label="Save as template"
      className="artifact-panel"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (saving.kind !== "saving" && saving.kind !== "saved") void save();
      }}
    >
      <OctantDialogHeader
        description="A template keeps this artifact's blocks, slide designs, and look, and stays on this computer. Its comments, versions, and thread stay here."
        descriptionId={CANVAS_SAVE_TEMPLATE_DESCRIPTION_ID}
        title="Save as template"
        titleId={CANVAS_SAVE_TEMPLATE_TITLE_ID}
      />
      <div className="artifact-fields">
        <ArtifactField htmlFor={`${fieldId}-title`} label="Name">
          <OctantInput
            disabled={saving.kind === "saving" || saving.kind === "saved"}
            id={`${fieldId}-title`}
            maxLength={256}
            onChange={(event) => setTitle(event.target.value)}
            placeholder={props.definition.title}
            value={title}
          />
        </ArtifactField>
      </div>
      {omitted.length === 0 ? null : (
        <>
          <p className="artifact-panel__note">
            {saving.kind === "saved" ? "Left out" : "Left out, since it belongs to this artifact"}:
          </p>
          <ul aria-label="Left out of the template" className="canvas-template-omitted">
            {omitted.map((omission, index) => (
              <li key={`${omission.blockId ?? "look"}-${index}`}>
                {omission.label} ({OMISSION_KIND[omission.what]})
              </li>
            ))}
          </ul>
        </>
      )}
      {saving.kind === "saved" ? (
        <p className="artifact-panel__status" role="status">
          Saved. Start an artifact from it under Your templates.
        </p>
      ) : saving.kind === "refused" ? (
        <p className="artifact-panel__status" role="status">
          {saving.message}
        </p>
      ) : null}
      <OctantDialogFooter>
        {saving.kind === "saved" ? (
          <OctantButton onClick={props.onClose} type="button">
            Done
          </OctantButton>
        ) : (
          <>
            <OctantButton onClick={props.onClose} type="button" variant="secondary">
              Cancel
            </OctantButton>
            <OctantButton disabled={saving.kind === "saving"} type="submit">
              Save template
            </OctantButton>
          </>
        )}
      </OctantDialogFooter>
    </form>
  );
}
