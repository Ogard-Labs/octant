import type { CanvasSpreadsheetBlock, CanvasVersionId } from "@octant/contracts/canvas";
import type { CanvasHtmlFileCsv, CanvasHtmlFileXlsx } from "@octant/contracts/canvas-export";
import { canvasSpreadsheetXlsxSheetNames, serializeCanvasSpreadsheetCsv } from "@octant/domain";
import { useMemo, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantSelectField } from "../ui/base/OctantSelect";

export type CanvasSpreadsheetDownload =
  | { readonly versionId: CanvasVersionId; readonly form: "csv"; readonly csv: CanvasHtmlFileCsv }
  | {
      readonly versionId: CanvasVersionId;
      readonly form: "xlsx";
      readonly xlsx: CanvasHtmlFileXlsx;
    };

interface SpreadsheetSource {
  readonly versionId: CanvasVersionId;
  readonly sequence: number;
  readonly workbooks: ReadonlyArray<CanvasSpreadsheetBlock>;
}

interface CanvasSpreadsheetDownloadDialogProps {
  readonly source: SpreadsheetSource;
  readonly format: CanvasSpreadsheetDownload["form"];
  readonly headVersionId: string;
  readonly onClose: () => void;
  readonly onDownload: (choice: CanvasSpreadsheetDownload) => void;
}

// Names need not be unique. Positions distinguish them within this immutable version.
function options(names: ReadonlyArray<string>) {
  return names.map((name, index) => ({
    id: String(index),
    label: names.length > 1 ? `${String(index + 1)}. ${name}` : name,
  }));
}

function ExcelPreview({ book }: { readonly book: CanvasSpreadsheetBlock }) {
  const names = canvasSpreadsheetXlsxSheetNames(book);
  return (
    <>
      <p className="canvas-export__note" role="status">
        {book.sheets.length} {book.sheets.length === 1 ? "worksheet" : "worksheets"}
      </p>
      <ul className="canvas-export__statuses" aria-label="Worksheets in the Excel file">
        {book.sheets.map((sheet, index) => (
          <li key={names[index]}>
            <span className="canvas-export__destination-name canvas-export__note">
              {names[index]}
            </span>
            <span>
              {sheet.columns.length} {sheet.columns.length === 1 ? "column" : "columns"} ·{" "}
              {sheet.rows.length} {sheet.rows.length === 1 ? "data row" : "data rows"}
            </span>
          </li>
        ))}
      </ul>
      <p className="canvas-export__note">
        Excel includes all rows, even filtered rows, with supported formulas and formatting.
        Detected paths and secrets are redacted. Other workbooks, summaries and the rest of the
        Canvas are omitted.
      </p>
    </>
  );
}

/** Pin the choices and preview to the version that opened the dialog, even across live revisions. */
export function CanvasSpreadsheetDownloadDialog(props: CanvasSpreadsheetDownloadDialogProps) {
  const [{ versionId, sequence, workbooks }] = useState(props.source);
  const [bookIndex, setBookIndex] = useState(0);
  const [sheetIndex, setSheetIndex] = useState(0);
  const excel = props.format === "xlsx";
  const title = excel ? "Save as Excel" : "Save as CSV";
  const book = workbooks[bookIndex];
  const sheet = book?.sheets[sheetIndex];
  const preview = useMemo(() => {
    if (excel || book === undefined || sheet === undefined) return undefined;
    const csv = serializeCanvasSpreadsheetCsv(book, sheet.sheetId)?.replace(/\r\n$/, "");
    if (csv === undefined) return undefined;
    const sample = csv.slice(0, 512).split("\r\n", 4).join("\r\n");
    return sample.length < csv.length ? `${sample}\n…` : sample;
  }, [book, sheet, excel]);
  const unavailable =
    book === undefined
      ? "This workbook is unavailable."
      : !excel && preview === undefined
        ? "This worksheet is unavailable."
        : undefined;
  return (
    <OctantDialog
      open
      label={title}
      labelledBy="canvas-spreadsheet-download-title"
      describedBy="canvas-spreadsheet-download-description"
      onClose={props.onClose}
    >
      <OctantDialogHeader
        title={title}
        titleId="canvas-spreadsheet-download-title"
        description={`Version ${String(sequence)} · ${versionId === props.headVersionId ? "Download to this device" : "A newer version is available."}`}
        descriptionId="canvas-spreadsheet-download-description"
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
        {excel ? (
          book === undefined ? null : (
            <ExcelPreview book={book} />
          )
        ) : (
          <>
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
                  CSV includes column labels and all rows, even filtered rows. Formulas become
                  values. Detected paths and secrets are redacted. Other worksheets and workbooks,
                  formatting, generated totals, summaries and the rest of the Canvas are omitted.
                </p>
              </>
            )}
          </>
        )}
      </div>
      <OctantDialogFooter reason={unavailable} reasonId="canvas-spreadsheet-download-unavailable">
        <OctantButton onClick={props.onClose} type="button" variant="outline">
          Cancel
        </OctantButton>
        <OctantButton
          disabled={unavailable !== undefined}
          aria-describedby={
            unavailable !== undefined ? "canvas-spreadsheet-download-unavailable" : undefined
          }
          onClick={() => {
            if (book === undefined || unavailable !== undefined) return;
            if (excel) {
              props.onDownload({ versionId, form: "xlsx", xlsx: { blockId: book.blockId } });
            } else if (sheet !== undefined) {
              props.onDownload({
                versionId,
                form: "csv",
                csv: { blockId: book.blockId, sheetId: sheet.sheetId },
              });
            }
          }}
          type="button"
        >
          {excel ? "Download XLSX" : "Download CSV"}
        </OctantButton>
      </OctantDialogFooter>
    </OctantDialog>
  );
}
