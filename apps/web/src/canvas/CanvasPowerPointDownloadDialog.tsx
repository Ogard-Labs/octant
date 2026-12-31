import { ArtifactField } from "./ArtifactParts";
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
import { OctantFormDialog } from "../ui/base/OctantFormDialog";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { formatBytes } from "../ui/formatBytes";
import { CanvasDownloadNotes } from "./CanvasDownloadNotes";
import { CanvasSlidePreview } from "./CanvasSlidePreview";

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
  /** Prints the version, or saves it as a PDF: the way out when a slide cannot be written. */
  readonly onPrint: () => void;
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
  const blocked = preview.kind === "unavailable" ? preview.blocked : undefined;
  const reason =
    preview.kind === "unavailable"
      ? preview.message
      : preview.kind === "too-large"
        ? `This file exceeds the ${formatBytes(CANVAS_HTML_FILE_MAX_BYTES)} limit.`
        : undefined;
  return (
    <OctantFormDialog
      title="Save as PowerPoint"
      confirmDisabled={reason !== undefined && blocked === undefined}
      confirmLabel={blocked === undefined ? "Download PPTX" : "Print / Save PDF"}
      confirmReason={blocked === undefined ? reason : undefined}
      onCancel={props.onClose}
      onConfirm={() => {
        if (blocked !== undefined) {
          props.onPrint();
          return;
        }
        if (selected === undefined || preview.kind !== "ready") return;
        props.onDownload({
          versionId,
          form: "pptx",
          pptx: { blockId: selected.blockId },
          preview,
        });
      }}
      details={
        <div className="artifact-fields canvas-save-file">
          {/* One deck is no choice: the file's own line names it. */}
          {decks.length > 1 ? (
            <ArtifactField htmlFor="canvas-save-deck" label="Deck">
              <OctantSelectField
                id="canvas-save-deck"
                aria-label="Deck"
                value={String(index)}
                options={decks.map((item, position) => ({
                  id: String(position),
                  label: `${String(position + 1)}. ${canvasDeckExportText(item.title)}`,
                }))}
                onValueChange={(value) => setIndex(Number(value))}
              />
            </ArtifactField>
          ) : null}
          {preview.kind === "ready" ? (
            <>
              <div
                key={index}
                className="canvas-export__pages"
                aria-label="PowerPoint preview"
                role="region"
                tabIndex={0}
              >
                <CanvasSlidePreview paint={preview.paint} slides={preview.slides} />
              </div>
              <p className="canvas-export__file" role="status">
                {preview.fileName} · {formatBytes(preview.byteLength)} · {preview.slides.length}{" "}
                editable slides
              </p>
              <CanvasDownloadNotes
                more={[
                  "Detected paths and secrets appear as [redacted].",
                  "Speaker notes, animations, discarded directions and other blocks stay in Octant.",
                  `Layout and fonts may differ in PowerPoint. To keep the layout, open version ${String(sequence)} and choose Print / Save PDF from More artifact actions.`,
                ]}
              >
                Text and tables stay editable.
              </CanvasDownloadNotes>
            </>
          ) : (
            <div role="status">
              {blocked === undefined ? null : (
                <p className="canvas-export__blocked">
                  <strong>{blocked}</strong>
                </p>
              )}
              <p className="artifact-panel__note">
                An editable PowerPoint file holds simple text, big numbers and small tables.
                {blocked === undefined ? null : " A PDF keeps every slide as it looks here."}
              </p>
            </div>
          )}
        </div>
      }
    >
      {`Version ${String(sequence)} · ${versionId === props.headVersionId ? "Download to this device" : "A newer version is available."}`}
    </OctantFormDialog>
  );
}
