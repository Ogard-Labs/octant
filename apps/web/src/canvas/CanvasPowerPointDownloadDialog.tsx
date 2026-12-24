import type { CanvasDeckBlock, CanvasVersion, CanvasVersionId } from "@octant/contracts/canvas";
import {
  CANVAS_HTML_FILE_MAX_BYTES,
  type CanvasHtmlFilePptx,
} from "@octant/contracts/canvas-export";
import {
  canvasDeckExportText,
  canvasEditablePptxPreview,
  type CanvasEditablePptxPreview,
} from "@octant/domain";
import { useMemo, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { formatBytes } from "../ui/formatBytes";

export interface CanvasPowerPointDownload {
  readonly versionId: CanvasVersionId;
  readonly form: "pptx";
  readonly pptx: CanvasHtmlFilePptx;
  readonly preview: Extract<CanvasEditablePptxPreview, { kind: "ready" }>;
}

interface PowerPointSource extends Pick<CanvasVersion, "versionId" | "sequence" | "definition"> {
  readonly createdAt: CanvasVersion["createdAt"] | undefined;
  readonly decks: ReadonlyArray<CanvasDeckBlock>;
}

/** Keep the preview on the version the person chose even if a new head arrives. */
export function CanvasPowerPointDownloadDialog(props: {
  readonly source: PowerPointSource;
  readonly headVersionId: string;
  readonly onClose: () => void;
  readonly onDownload: (choice: CanvasPowerPointDownload) => void;
}) {
  const [{ versionId, sequence, definition, createdAt, decks }] = useState(props.source);
  const [index, setIndex] = useState(0);
  const selected = decks[index];
  const preview = useMemo(
    () =>
      createdAt === undefined
        ? {
            kind: "unavailable" as const,
            message: "Reload this version to verify the PowerPoint file.",
          }
        : canvasEditablePptxPreview({ definition, createdAt }, selected?.blockId),
    [createdAt, definition, selected],
  );
  const reason =
    preview.kind === "unavailable"
      ? preview.message
      : preview.kind === "too-large"
        ? `This file exceeds the ${formatBytes(CANVAS_HTML_FILE_MAX_BYTES)} limit.`
        : undefined;
  return (
    <OctantDialog
      open
      label="Save as PowerPoint"
      labelledBy="canvas-powerpoint-title"
      describedBy="canvas-powerpoint-description"
      onClose={props.onClose}
    >
      <OctantDialogHeader
        title="Save as PowerPoint"
        titleId="canvas-powerpoint-title"
        description={`Version ${String(sequence)} · ${versionId === props.headVersionId ? "Download to this device" : "A newer version is available."}`}
        descriptionId="canvas-powerpoint-description"
      />
      <div className="canvas-export__form">
        <label className="canvas-export__field">
          <span>Deck</span>
          <OctantSelectField
            aria-label="Deck"
            value={String(index)}
            options={decks.map((item, position) => ({
              id: String(position),
              label: `${decks.length > 1 ? `${String(position + 1)}. ` : ""}${canvasDeckExportText(item.title)}`,
            }))}
            onValueChange={(value) => setIndex(Number(value))}
          />
        </label>
        {preview.kind === "ready" ? (
          <>
            <p className="canvas-export__note" role="status">
              {preview.fileName} · {formatBytes(preview.byteLength)} · {preview.slideCount} editable
              slides
            </p>
            <pre
              key={index}
              className="canvas-export__payload wrap-anywhere"
              aria-label="PowerPoint preview"
              role="region"
              tabIndex={0}
            >
              {preview.text}
            </pre>
            <p className="canvas-export__note">
              Text and tables stay editable. Detected paths and secrets appear as [redacted].
              Speaker notes, animations, discarded directions and other blocks stay in Octant.
            </p>
            <p className="canvas-export__note">
              Layout and fonts may differ. To keep the layout, open version {sequence} and choose
              Print / Save PDF from More Canvas actions.
            </p>
          </>
        ) : (
          <p className="canvas-export__note" role="status">
            Editable decks support simple text, big numbers and small tables.
          </p>
        )}
      </div>
      <OctantDialogFooter reason={reason} reasonId="canvas-powerpoint-unavailable">
        <OctantButton onClick={props.onClose} type="button" variant="outline">
          Cancel
        </OctantButton>
        <OctantButton
          type="button"
          disabled={reason !== undefined}
          aria-describedby={reason === undefined ? undefined : "canvas-powerpoint-unavailable"}
          onClick={() => {
            if (selected === undefined || preview.kind !== "ready") return;
            props.onDownload({
              versionId,
              form: "pptx",
              pptx: { blockId: selected.blockId },
              preview,
            });
          }}
        >
          Download PPTX
        </OctantButton>
      </OctantDialogFooter>
    </OctantDialog>
  );
}
