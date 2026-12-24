import type { CanvasDefinition, CanvasVersionId } from "@octant/contracts/canvas";
import { CANVAS_HTML_FILE_MAX_BYTES } from "@octant/contracts/canvas-export";
import { canvasDocxPreview, type CanvasDocxPreview } from "@octant/domain";
import { useRef, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { formatBytes } from "../ui/formatBytes";

export interface CanvasWordDownload {
  readonly versionId: CanvasVersionId;
  readonly form: "docx";
  readonly preview: Extract<CanvasDocxPreview, { kind: "ready" }>;
}

// Use only kinds and counts. The labels of omitted blocks can themselves be private.
function blockSummary(kinds: ReadonlyArray<string>): string {
  const counts = new Map<string, number>();
  for (const kind of kinds) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  return [...counts]
    .map(([kind, count]) => {
      const name = kind.replaceAll("-", " ");
      return count === 1 ? name : `${name} (×${String(count)})`;
    })
    .join(", ");
}

export function CanvasWordDownloadDialog(props: {
  readonly versionId: CanvasVersionId;
  readonly sequence: number;
  readonly definition: CanvasDefinition;
  readonly headVersionId: string;
  readonly onClose: () => void;
  readonly onDownload: (choice: CanvasWordDownload) => void;
}) {
  // Keep the reviewed content and request together when a new head arrives.
  const [{ versionId, sequence, preview }] = useState(() => ({
    versionId: props.versionId,
    sequence: props.sequence,
    preview: canvasDocxPreview(props.definition),
  }));
  const region = useRef<HTMLPreElement>(null);
  const reason =
    preview.kind === "too-large"
      ? `This file exceeds the ${formatBytes(CANVAS_HTML_FILE_MAX_BYTES)} limit.`
      : undefined;
  return (
    <OctantDialog
      open
      label="Save as Word"
      labelledBy="canvas-word-title"
      describedBy="canvas-word-description"
      onClose={props.onClose}
      {...(preview.kind === "ready" ? { initialFocus: region } : {})}
    >
      <OctantDialogHeader
        title="Save as Word"
        titleId="canvas-word-title"
        description={`Version ${String(sequence)} · ${versionId === props.headVersionId ? "Download to this device" : "A newer version is available."}`}
        descriptionId="canvas-word-description"
      />
      <div className="canvas-export__form">
        {preview.kind === "ready" ? (
          <>
            <p className="canvas-export__note">
              {preview.fileName} · {formatBytes(preview.byteLength)}
            </p>
            <pre
              className="canvas-export__payload wrap-anywhere"
              aria-label="Word preview"
              role="region"
              ref={region}
              tabIndex={0}
            >
              {preview.text}
            </pre>
            <p className="canvas-export__note">
              Text and tables stay editable. Detected paths and secrets appear as [redacted].
            </p>
            {preview.captionOnly.length > 0 ? (
              <p className="canvas-export__note">
                Captions or alt text only · {blockSummary(preview.captionOnly)}
              </p>
            ) : null}
            {preview.omitted.length > 0 ? (
              <p className="canvas-export__note">Left out · {blockSummary(preview.omitted)}</p>
            ) : null}
            {preview.discarded > 0 ? (
              <p className="canvas-export__note">
                Blocks from discarded directions stay in Octant.
              </p>
            ) : null}
          </>
        ) : null}
        <p className="canvas-export__note">
          To keep the layout, open version {sequence} and choose Print / Save PDF from More Canvas
          actions.
        </p>
      </div>
      <OctantDialogFooter reason={reason} reasonId="canvas-word-unavailable">
        <OctantButton onClick={props.onClose} type="button" variant="outline">
          Cancel
        </OctantButton>
        <OctantButton
          type="button"
          disabled={preview.kind !== "ready"}
          aria-describedby={reason === undefined ? undefined : "canvas-word-unavailable"}
          onClick={() => {
            if (preview.kind === "ready") props.onDownload({ versionId, form: "docx", preview });
          }}
        >
          Download DOCX
        </OctantButton>
      </OctantDialogFooter>
    </OctantDialog>
  );
}
