import type { CanvasSpreadsheetBlock, CanvasVersionId } from "@octant/contracts/canvas";
import type { CanvasHtmlFileCsv } from "@octant/contracts/canvas-export";
import { serializeCanvasSpreadsheetCsv } from "@octant/domain";
import { useMemo, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantSelectField } from "../ui/base/OctantSelect";

export interface CanvasCsvDownload {
  readonly versionId: CanvasVersionId;
  readonly csv: CanvasHtmlFileCsv;
}

interface CsvSource {
  readonly versionId: CanvasVersionId;
  readonly sequence: number;
  readonly workbooks: ReadonlyArray<CanvasSpreadsheetBlock>;
}

interface CanvasCsvDialogProps {
  readonly source: CsvSource;
  readonly headVersionId: string;
  readonly onClose: () => void;
  readonly onDownload: (choice: CanvasCsvDownload) => void;
}

// Names need not be unique. Positions distinguish them within this immutable version.
function options(names: ReadonlyArray<string>) {
  return names.map((name, index) => ({
    id: String(index),
    label: names.length > 1 ? `${String(index + 1)}. ${name}` : name,
  }));
}

/** Pin the choices and preview to the version that opened the dialog, even across live revisions. */
export function CanvasCsvDialog(props: CanvasCsvDialogProps) {
  const [{ versionId, sequence, workbooks }] = useState(props.source);
  const [bookIndex, setBookIndex] = useState(0);
  const [sheetIndex, setSheetIndex] = useState(0);
  const book = workbooks[bookIndex];
  const sheet = book?.sheets[sheetIndex];
  const preview = useMemo(() => {
    if (book === undefined || sheet === undefined) return undefined;
    const csv = serializeCanvasSpreadsheetCsv(book, sheet.sheetId)?.replace(/\r\n$/, "");
    if (csv === undefined) return undefined;
    const sample = csv.slice(0, 512).split("\r\n", 4).join("\r\n");
    return sample.length < csv.length ? `${sample}\n…` : sample;
  }, [book, sheet]);
  return (
    <OctantDialog
      open
      label="Save as CSV"
      labelledBy="canvas-csv-title"
      describedBy="canvas-csv-description"
      onClose={props.onClose}
    >
      <OctantDialogHeader
        title="Save as CSV"
        titleId="canvas-csv-title"
        description={`Version ${String(sequence)} · ${versionId === props.headVersionId ? "Download to this device" : "A newer version is available."}`}
        descriptionId="canvas-csv-description"
      />
      <div className="canvas-export__form">
        <label className="canvas-export__field">
          <span>Workbook</span>
          <OctantSelectField
            aria-label="Workbook"
            value={String(bookIndex)}
            options={options(workbooks.map((item) => item.title))}
            onValueChange={(value) => {
              setBookIndex(Number(value));
              setSheetIndex(0);
            }}
          />
        </label>
        <label className="canvas-export__field">
          <span>Worksheet</span>
          <OctantSelectField
            aria-label="Worksheet"
            value={String(sheetIndex)}
            options={options((book?.sheets ?? []).map((item) => item.name))}
            onValueChange={(value) => setSheetIndex(Number(value))}
          />
        </label>
        {sheet === undefined || preview === undefined ? null : (
          <>
            <p className="canvas-export__note" role="status">
              {sheet.columns.length} {sheet.columns.length === 1 ? "column" : "columns"} ·{" "}
              {sheet.rows.length} {sheet.rows.length === 1 ? "data row" : "data rows"}
            </p>
            <pre
              className="canvas-export__payload"
              aria-label="CSV preview"
              role="region"
              tabIndex={0}
            >
              {preview}
            </pre>
            <p className="canvas-export__note">
              CSV includes column labels and all rows, even filtered rows. Formulas become values.
              Detected paths and secrets are redacted. Other worksheets and workbooks, formatting,
              generated totals, summaries and the rest of the Canvas are omitted.
            </p>
          </>
        )}
      </div>
      <OctantDialogFooter
        reason={preview === undefined ? "This worksheet is unavailable." : undefined}
        reasonId="canvas-csv-unavailable"
      >
        <OctantButton onClick={props.onClose} type="button" variant="outline">
          Cancel
        </OctantButton>
        <OctantButton
          disabled={preview === undefined}
          aria-describedby={preview === undefined ? "canvas-csv-unavailable" : undefined}
          onClick={() => {
            if (book === undefined || sheet === undefined || preview === undefined) return;
            props.onDownload({ versionId, csv: { blockId: book.blockId, sheetId: sheet.sheetId } });
          }}
          type="button"
        >
          Download CSV
        </OctantButton>
      </OctantDialogFooter>
    </OctantDialog>
  );
}
