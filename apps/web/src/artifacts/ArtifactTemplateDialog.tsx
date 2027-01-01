import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import type { CanvasStart } from "@octant/domain/canvas-quick-starts";
import { useId, useState } from "react";
import {
  CanvasStartChooser,
  chosenCanvasStart,
  DEFAULT_CANVAS_START,
  useCanvasStartSources,
} from "../canvas/CanvasStartChooser";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";

/**
 * From a template: the chooser New Canvas uses, over the Artifacts page. The
 * chosen template opens beside a new thread, which is the one it was made in.
 */
export function ArtifactTemplateDialog(props: {
  readonly client: Pick<CanvasClient, "recipes" | "library">;
  readonly onStart: (start: CanvasStart) => void;
  readonly onClose: () => void;
  /** Asks an agent to make a template; absent where the window offers no generator. */
  readonly onNewTemplate?: () => void;
}) {
  const titleId = useId();
  const { sources } = useCanvasStartSources(props.client);
  const [value, setValue] = useState(DEFAULT_CANVAS_START);
  return (
    <OctantDialog
      className="canvas-start-dialog"
      describedBy={`${titleId}-about`}
      label="From a template"
      labelledBy={titleId}
      onClose={props.onClose}
      open
    >
      <OctantDialogHeader
        description="It opens beside a new thread, so you can edit it yourself or ask there."
        descriptionId={`${titleId}-about`}
        title="From a template"
        titleId={titleId}
      />
      <CanvasStartChooser onChange={setValue} sources={sources} value={value} />
      <OctantDialogFooter
        {...(props.onNewTemplate === undefined
          ? {}
          : {
              leading: (
                <OctantButton
                  onClick={() => {
                    props.onClose();
                    props.onNewTemplate?.();
                  }}
                  type="button"
                  variant="ghost"
                >
                  New template…
                </OctantButton>
              ),
            })}
      >
        <OctantButton onClick={props.onClose} type="button" variant="secondary">
          Cancel
        </OctantButton>
        <OctantButton
          onClick={() => {
            const start = chosenCanvasStart(value, sources);
            if (start !== undefined) props.onStart(start);
          }}
          type="button"
        >
          Start
        </OctantButton>
      </OctantDialogFooter>
    </OctantDialog>
  );
}
