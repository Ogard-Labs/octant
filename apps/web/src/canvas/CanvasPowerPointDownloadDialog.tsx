import type { CanvasBlock, CanvasDeckBlock, CanvasVersionId } from "@octant/contracts/canvas";
import type { CanvasHtmlFilePptx } from "@octant/contracts/canvas-export";
import { canvasDeckExportText, canvasEditableDeck, type CanvasEditableSlide } from "@octant/domain";
import { useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantSelectField } from "../ui/base/OctantSelect";

export interface CanvasPowerPointDownload {
  readonly versionId: CanvasVersionId;
  readonly form: "pptx";
  readonly pptx: CanvasHtmlFilePptx;
}

interface PowerPointSource {
  readonly versionId: CanvasVersionId;
  readonly sequence: number;
  readonly blocks: ReadonlyArray<CanvasBlock>;
  readonly decks: ReadonlyArray<CanvasDeckBlock>;
}

function preview(slide: CanvasEditableSlide): string {
  const { body } = slide;
  const content =
    body.kind === "text"
      ? body.lines
      : body.kind === "number"
        ? [body.value, body.label === slide.title ? "" : body.label]
        : body.rows.map((cells) => cells.join(" · "));
  return [slide.header, slide.title, ...content, slide.takeaway, slide.footer, slide.position]
    .filter(Boolean)
    .join("\n");
}

/** Keep the preview on the version the person chose even if a new head arrives. */
export function CanvasPowerPointDownloadDialog(props: {
  readonly source: PowerPointSource;
  readonly headVersionId: string;
  readonly onClose: () => void;
  readonly onDownload: (choice: CanvasPowerPointDownload) => void;
}) {
  const [{ versionId, sequence, blocks, decks }] = useState(props.source);
  const [index, setIndex] = useState(0);
  const selected = decks[index];
  const deck = canvasEditableDeck(blocks, selected?.blockId);
  const reason = deck.kind === "unavailable" ? deck.message : undefined;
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
        {deck.kind === "ready" ? (
          <>
            <p className="canvas-export__note" role="status">
              {deck.slides.length} editable slides
            </p>
            <pre
              className="canvas-export__payload"
              aria-label="PowerPoint preview"
              role="region"
              tabIndex={0}
            >
              {deck.slides.map(preview).join("\n\n")}
            </pre>
            <p className="canvas-export__note">
              Text and tables stay editable. Layout and fonts may differ. Detected paths and secrets
              are redacted. Speaker notes, animations and other blocks stay in Octant.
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
            if (selected === undefined || deck.kind !== "ready") return;
            props.onDownload({ versionId, form: "pptx", pptx: { blockId: selected.blockId } });
          }}
        >
          Download PPTX
        </OctantButton>
      </OctantDialogFooter>
    </OctantDialog>
  );
}
