import type { CanvasDefinition, CanvasVersionId } from "@octant/contracts/canvas";
import { CANVAS_HTML_FILE_MAX_BYTES } from "@octant/contracts/canvas-export";
import { canvasDocxPreview, type CanvasDocxPreview } from "@octant/domain";
import { useState } from "react";
import { OctantFormDialog } from "../ui/base/OctantFormDialog";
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
  const reason =
    preview.kind === "too-large"
      ? `This file exceeds the ${formatBytes(CANVAS_HTML_FILE_MAX_BYTES)} limit.`
      : undefined;
  return (
    <OctantFormDialog
      title="Save as Word"
      confirmDisabled={preview.kind !== "ready"}
      confirmLabel="Download DOCX"
      confirmReason={reason}
      onCancel={props.onClose}
      onConfirm={() => {
        if (preview.kind === "ready") props.onDownload({ versionId, form: "docx", preview });
      }}
      details={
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
      }
    >
      {`Version ${String(sequence)} · ${versionId === props.headVersionId ? "Download to this device" : "A newer version is available."}`}
    </OctantFormDialog>
  );
}
