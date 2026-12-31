import { ArtifactField } from "./ArtifactParts";
import type {
  CanvasDefinition,
  CanvasSpreadsheetBlock,
  CanvasVersionId,
} from "@octant/contracts/canvas";
import {
  CANVAS_HTML_FILE_MAX_BYTES,
  type CanvasHtmlFileCsv,
  type CanvasHtmlFileXlsx,
} from "@octant/contracts/canvas-export";
import {
  canvasSpreadsheetCsvPreview,
  canvasSpreadsheetExportText,
  canvasSpreadsheetXlsxPreview,
  type CanvasSpreadsheetXlsxPreview,
} from "@octant/domain";
import { useMemo, useState } from "react";
import { OctantFormDialog } from "../ui/base/OctantFormDialog";
import { formatBytes } from "../ui/formatBytes";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { CanvasDownloadNotes } from "./CanvasDownloadNotes";

type ExcelReview = Extract<CanvasSpreadsheetXlsxPreview, { kind: "ready" }>;

export type CanvasSpreadsheetDownload =
  | {
      readonly versionId: CanvasVersionId;
      readonly form: "csv";
      readonly csv: CanvasHtmlFileCsv;
      readonly preview: Extract<ReturnType<typeof canvasSpreadsheetCsvPreview>, { kind: "ready" }>;
    }
  | {
      readonly versionId: CanvasVersionId;
      readonly form: "xlsx";
      readonly xlsx: CanvasHtmlFileXlsx;
      readonly preview: ExcelReview;
    };

interface SpreadsheetSource {
  readonly versionId: CanvasVersionId;
  readonly sequence: number;
  readonly definition: Pick<CanvasDefinition, "title" | "designSystem">;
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
    label: `${String(index + 1)}. ${name}`,
  }));
}

function sampleCount(shown: number, total: number, unit: string) {
  const count = shown === total ? String(total) : `First ${shown} of ${total}`;
  return `${count} ${unit}${total === 1 ? "" : "s"}`;
}

/** A column of numbers is set from the right, and so is its name. */
function holdsNumbers(rows: ExcelReview["sheets"][number]["rows"], column: number) {
  const values = rows.map((row) => row[column]).filter((value) => value != null);
  return values.length > 0 && values.every((value) => typeof value === "number");
}

function ExcelPreview({ preview }: { readonly preview: ExcelReview }) {
  return (
    <>
      <div
        className="canvas-export__pages canvas-export__pages--sheets wrap-anywhere"
        role="region"
        aria-label="Excel preview"
        tabIndex={0}
      >
        <ul className="grid gap-3" aria-label="Worksheets in the Excel file">
          {preview.sheets.map((sheet) => (
            <li key={sheet.name} className="min-w-0">
              <div className="mb-1 flex flex-wrap items-baseline justify-between gap-1">
                <span className="text-sm font-medium">{sheet.name}</span>
                <span className="artifact-panel__note">
                  {sampleCount(sheet.labels.length, sheet.columnCount, "column")} ·{" "}
                  {sampleCount(sheet.rows.length, sheet.rowCount, "data row")}
                </span>
              </div>
              <table
                className="w-full table-fixed text-left text-xs tabular-nums whitespace-pre-wrap"
                aria-label={sheet.name}
              >
                <thead>
                  <tr className="border-b border-border">
                    {sheet.labels.map((label, col) => (
                      <th
                        key={col}
                        scope="col"
                        className={
                          holdsNumbers(sheet.rows, col)
                            ? "p-1 text-right align-top font-medium"
                            : "p-1 text-left align-top font-medium"
                        }
                      >
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {sheet.rows.map((row, index) => (
                    <tr key={index} className="border-b border-border">
                      {row.map((value, col) => (
                        <td
                          key={col}
                          className={
                            typeof value === "number" ? "p-1 text-right align-top" : "p-1 align-top"
                          }
                        >
                          {value === null ? null : String(value)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </li>
          ))}
        </ul>
      </div>
      <p className="canvas-export__file" role="status">
        {preview.fileName} · {formatBytes(preview.byteLength)} · {preview.sheets.length}{" "}
        {preview.sheets.length === 1 ? "worksheet" : "worksheets"}
      </p>
      <CanvasDownloadNotes
        more={[
          "Supported formulas, totals and formatting are kept. Unsupported formulas become values or errors.",
          "The sample shows unformatted values. An ellipsis (…) marks shortened text.",
          "Detected paths and secrets appear as [redacted].",
          "Other workbooks, summaries, discarded directions and the rest of the artifact are left out.",
        ]}
      >
        Every row is saved, filtered rows too.
      </CanvasDownloadNotes>
    </>
  );
}

/** Pin the choices and preview to the version that opened the dialog, even across live revisions. */
export function CanvasSpreadsheetDownloadDialog(props: CanvasSpreadsheetDownloadDialogProps) {
  const [{ versionId, sequence, workbooks, definition }] = useState(props.source);
  const [bookIndex, setBookIndex] = useState(0);
  const [sheetIndex, setSheetIndex] = useState(0);
  const excel = props.format === "xlsx";
  const book = workbooks[bookIndex];
  const sheet = book?.sheets[sheetIndex];
  const xlsx = useMemo(
    () =>
      excel && book !== undefined ? canvasSpreadsheetXlsxPreview(book, definition) : undefined,
    [book, definition, excel],
  );
  const csv = useMemo(() => {
    if (excel || book === undefined || sheet === undefined) return undefined;
    return canvasSpreadsheetCsvPreview(book, sheet.sheetId, definition.title);
  }, [book, sheet, excel, definition.title]);
  const unavailable =
    book === undefined
      ? "This workbook is unavailable."
      : xlsx?.kind === "too-large" || csv?.kind === "too-large"
        ? `This file exceeds the ${formatBytes(CANVAS_HTML_FILE_MAX_BYTES)} limit.`
        : !excel && csv?.kind !== "ready"
          ? "This worksheet is unavailable."
          : undefined;
  return (
    <OctantFormDialog
      title={excel ? "Save as Excel" : "Save as CSV"}
      confirmDisabled={unavailable !== undefined}
      confirmLabel={excel ? "Download XLSX" : "Download CSV"}
      confirmReason={unavailable}
      onCancel={props.onClose}
      onConfirm={() => {
        if (book === undefined || unavailable !== undefined) return;
        if (excel) {
          if (xlsx?.kind === "ready")
            props.onDownload({
              versionId,
              form: "xlsx",
              xlsx: { blockId: book.blockId },
              preview: xlsx,
            });
        } else if (sheet !== undefined && csv?.kind === "ready") {
          props.onDownload({
            versionId,
            form: "csv",
            csv: { blockId: book.blockId, sheetId: sheet.sheetId },
            preview: csv,
          });
        }
      }}
      details={
        <div className="artifact-fields canvas-save-file">
          {/* One workbook of one worksheet is no choice: no field asks for it. */}
          {workbooks.length > 1 ? (
            <ArtifactField htmlFor="canvas-save-workbook" label="Workbook">
              <OctantSelectField
                id="canvas-save-workbook"
                aria-label="Workbook"
                value={String(bookIndex)}
                options={options(workbooks.map((item) => canvasSpreadsheetExportText(item.title)))}
                onValueChange={(value) => {
                  setBookIndex(Number(value));
                  setSheetIndex(0);
                }}
              />
            </ArtifactField>
          ) : null}
          {excel ? (
            xlsx?.kind === "ready" ? (
              <ExcelPreview key={bookIndex} preview={xlsx} />
            ) : null
          ) : (
            <>
              {workbooks.length > 1 || (book?.sheets.length ?? 0) > 1 ? (
                <ArtifactField htmlFor="canvas-save-worksheet" label="Worksheet">
                  <OctantSelectField
                    id="canvas-save-worksheet"
                    aria-label="Worksheet"
                    value={String(sheetIndex)}
                    options={options(
                      (book?.sheets ?? []).map((item) => canvasSpreadsheetExportText(item.name)),
                    )}
                    onValueChange={(value) => setSheetIndex(Number(value))}
                  />
                </ArtifactField>
              ) : null}
              {sheet === undefined || csv?.kind !== "ready" ? null : (
                <>
                  <pre
                    key={`${bookIndex}-${sheetIndex}`}
                    className="canvas-export__payload"
                    aria-label="CSV preview"
                    role="region"
                    tabIndex={0}
                  >
                    {csv.sample}
                  </pre>
                  <p className="canvas-export__file" role="status">
                    {csv.fileName} · {formatBytes(csv.byteLength)} · {sheet.columns.length}{" "}
                    {sheet.columns.length === 1 ? "column" : "columns"} · {sheet.rows.length}{" "}
                    {sheet.rows.length === 1 ? "data row" : "data rows"}
                  </p>
                  <CanvasDownloadNotes
                    more={[
                      "Column labels come first, and filtered rows are saved too.",
                      "Detected paths and secrets are redacted.",
                      "Other worksheets and workbooks, formatting, generated totals, summaries and the rest of the artifact are left out.",
                    ]}
                  >
                    Every row is saved. Formulas become values.
                  </CanvasDownloadNotes>
                </>
              )}
            </>
          )}
        </div>
      }
    >
      {`Version ${String(sequence)} · ${versionId === props.headVersionId ? "Download to this device" : "A newer version is available."}`}
    </OctantFormDialog>
  );
}
