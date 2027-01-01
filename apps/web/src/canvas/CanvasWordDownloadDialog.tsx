import type { CanvasDefinition, CanvasVersionId } from "@octant/contracts/canvas";
import { CANVAS_HTML_FILE_MAX_BYTES } from "@octant/contracts/canvas-export";
import {
  canvasDocxPreview,
  type CanvasDocxPreview,
  type CanvasDocxPreviewPart,
} from "@octant/domain";
import { useState } from "react";
import { OctantFormDialog } from "../ui/base/OctantFormDialog";
import { formatBytes } from "../ui/formatBytes";
import { blockKindsPhrase } from "./canvasBlockKindWords";
import { CanvasDownloadNotes } from "./CanvasDownloadNotes";

export interface CanvasWordDownload {
  readonly versionId: CanvasVersionId;
  readonly form: "docx";
  readonly preview: Extract<CanvasDocxPreview, { kind: "ready" }>;
}

/** What the file does not hold, as one plain line. */
function lossesLine(preview: CanvasWordDownload["preview"]): string | undefined {
  const lines: string[] = [];
  if (preview.omitted.length > 0) {
    const { text, several } = blockKindsPhrase(preview.omitted);
    lines.push(`${text} ${several ? "are" : "is"} not in the file.`);
  }
  if (preview.captionOnly.length > 0) {
    const { text } = blockKindsPhrase(preview.captionOnly);
    lines.push(`only a caption stands in for ${text}.`);
  }
  if (lines.length === 0) return undefined;
  return lines.map((line) => `${line.charAt(0).toUpperCase()}${line.slice(1)}`).join(" ");
}

/** The file's text as it reads there: its headings, paragraphs and tables. */
function WordPages(props: { readonly parts: ReadonlyArray<CanvasDocxPreviewPart> }) {
  return props.parts.map((part, index) =>
    part.kind === "paragraph" ? (
      <p data-style={part.style} key={`${String(index)}`}>
        {part.text}
      </p>
    ) : (
      <table key={`${String(index)}`}>
        <tbody>
          {part.rows.map((row, rowIndex) => (
            <tr key={`${String(rowIndex)}`}>
              {row.map((cell, cellIndex) =>
                rowIndex === 0 ? (
                  <th key={`${String(cellIndex)}`} scope="col">
                    {cell}
                  </th>
                ) : (
                  <td key={`${String(cellIndex)}`}>{cell}</td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    ),
  );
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
  const losses = preview.kind === "ready" ? lossesLine(preview) : undefined;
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
        <div className="artifact-fields canvas-save-file">
          {preview.kind === "ready" ? (
            <>
              <div
                className="canvas-export__pages canvas-export__pages--text wrap-anywhere"
                aria-label="Word preview"
                role="region"
                tabIndex={0}
              >
                <WordPages parts={preview.parts} />
              </div>
              <p className="canvas-export__file">
                {preview.fileName} · {formatBytes(preview.byteLength)}
              </p>
              {losses === undefined ? null : <p className="canvas-export__file">{losses}</p>}
            </>
          ) : null}
          <CanvasDownloadNotes
            more={[
              "Detected paths and secrets appear as [redacted].",
              ...(preview.kind === "ready" && preview.discarded > 0
                ? ["Blocks from discarded directions stay in Octant."]
                : []),
              `To keep the layout, open version ${String(sequence)} and choose Print / Save PDF from More artifact actions.`,
            ]}
          >
            Text and tables stay editable.
          </CanvasDownloadNotes>
        </div>
      }
    >
      {`Version ${String(sequence)} · ${versionId === props.headVersionId ? "Download to this device" : "A newer version is available."}`}
    </OctantFormDialog>
  );
}
