import type { CanvasSpreadsheetBlock, CanvasSpreadsheetSheet } from "@octant/contracts/canvas";
import {
  evaluateCanvasSpreadsheet,
  evaluateSpreadsheetConditionalFormat,
  isFormulaCell,
  spreadsheetCellDisplayValue,
  spreadsheetCellFormatAt,
  spreadsheetCellKey,
  spreadsheetDataBars,
  spreadsheetSheetTotals,
  spreadsheetTotalsLabel,
} from "@octant/domain";
import { useMemo } from "react";
import { formatSpreadsheetCell } from "../spreadsheetCellFormat";
import { SpreadsheetSummaries } from "./SpreadsheetSummaries";
import {
  SPREADSHEET_BAR_FILL,
  SPREADSHEET_DEFAULT_COLUMN_PX,
  SPREADSHEET_NEGATIVE_BAR_FILL,
  isSpreadsheetNumericColumn,
  spreadsheetBarStyles,
} from "./spreadsheetLook";

/**
 * A sheet on paper. The grid lays out only the rows in view and shows one
 * sheet at a time, so a PDF draws this instead: every sheet in full, one
 * after another, its columns fitted across the page in the widths the grid
 * gives them, its header row repeated on each page, and each cell keeping
 * its format, tone, data bar, and the totals under it, with its summaries
 * after it.
 */
export function SpreadsheetPaper({ block }: { readonly block: CanvasSpreadsheetBlock }) {
  const evaluated = useMemo(() => evaluateCanvasSpreadsheet(block), [block]);
  const named = evaluated.sheets.length > 1;
  return (
    <div
      className="canvas-spreadsheet canvas-spreadsheet--paper"
      data-testid="canvas-spreadsheet-paper"
    >
      <div className="canvas-spreadsheet__header">
        <strong className="canvas-spreadsheet__title">{evaluated.title}</strong>
      </div>
      {evaluated.sheets.map((sheet) => (
        <SheetOnPaper key={sheet.sheetId} named={named} sheet={sheet} title={evaluated.title} />
      ))}
    </div>
  );
}

function SheetOnPaper(props: {
  readonly sheet: CanvasSpreadsheetSheet;
  readonly title: string;
  readonly named: boolean;
}) {
  const { sheet } = props;
  const bars = useMemo(() => spreadsheetDataBars(sheet), [sheet]);
  const barStyles = useMemo(() => spreadsheetBarStyles(sheet, bars), [bars, sheet]);
  const totals = useMemo(() => spreadsheetSheetTotals(sheet), [sheet]);
  const totalsLabel = totals === undefined ? undefined : spreadsheetTotalsLabel(sheet);
  const widths = sheet.columns.map((column) => column.widthPx ?? SPREADSHEET_DEFAULT_COLUMN_PX);
  const across = widths.reduce((sum, width) => sum + width, 0);
  return (
    <section className="canvas-spreadsheet__paper-sheet">
      {props.named ? <h3 className="canvas-spreadsheet__paper-name">{sheet.name}</h3> : null}
      <table
        aria-label={`${props.title} — ${sheet.name}`}
        className="canvas-spreadsheet__grid canvas-spreadsheet__grid--paper"
      >
        <colgroup>
          {sheet.columns.map((column, col) => (
            <col
              key={column.id}
              style={{ width: `${String(((widths[col] ?? 0) / Math.max(1, across)) * 100)}%` }}
            />
          ))}
        </colgroup>
        <thead>
          <tr className="canvas-spreadsheet__head-row">
            {sheet.columns.map((column) => (
              <th
                className={
                  isSpreadsheetNumericColumn(column)
                    ? "canvas-spreadsheet__column canvas-spreadsheet__column--number"
                    : "canvas-spreadsheet__column"
                }
                key={column.id}
                scope="col"
              >
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sheet.rows.map((row, rowIdx) => (
            <tr
              className={
                sheet.banded === true && rowIdx % 2 === 1
                  ? "canvas-spreadsheet__row--band"
                  : undefined
              }
              key={row.id}
            >
              {sheet.columns.map((column, colIdx) => {
                const cell = row.cells[colIdx];
                const display = spreadsheetCellDisplayValue(cell);
                const tone = evaluateSpreadsheetConditionalFormat(
                  display,
                  colIdx,
                  rowIdx,
                  sheet.conditionalFormats,
                );
                const bar = bars.get(spreadsheetCellKey(rowIdx, colIdx));
                const cellFormat = spreadsheetCellFormatAt(sheet, rowIdx, colIdx);
                const failed =
                  cell !== undefined && isFormulaCell(cell) && cell.error !== undefined;
                return (
                  <td
                    className={[
                      isSpreadsheetNumericColumn(column) ? "canvas-spreadsheet__cell--number" : "",
                      failed ? "canvas-spreadsheet__cell--error" : "",
                      tone === undefined ? "" : `canvas-spreadsheet__cell--${tone.tone}`,
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    data-tone={tone?.tone}
                    key={column.id}
                  >
                    {bar === undefined ? (
                      <span className="canvas-spreadsheet__value">
                        {formatSpreadsheetCell(display, column, cellFormat)}
                      </span>
                    ) : (
                      <span className="canvas-spreadsheet__barred" style={barStyles[colIdx]}>
                        <span aria-hidden="true" className="canvas-spreadsheet__bar">
                          <span
                            className="canvas-spreadsheet__bar-fill"
                            style={{
                              background: bar.negative
                                ? SPREADSHEET_NEGATIVE_BAR_FILL
                                : SPREADSHEET_BAR_FILL,
                              left: `${String(bar.start * 100)}%`,
                              width: `${String((bar.end - bar.start) * 100)}%`,
                            }}
                          />
                        </span>
                        <span className="canvas-spreadsheet__value">
                          {formatSpreadsheetCell(display, column, cellFormat)}
                        </span>
                      </span>
                    )}
                    {tone?.badge === undefined ? null : (
                      <span className="canvas-spreadsheet__badge">{tone.badge}</span>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
          {/* The totals close the sheet once, on its last page, rather than
              repeating at the foot of every page as a table's footer would. */}
          {totals === undefined ? null : (
            <tr className="canvas-spreadsheet__totals">
              {sheet.columns.map((column, col) => {
                const total = totals[col];
                return (
                  <td
                    className={
                      isSpreadsheetNumericColumn(column)
                        ? "canvas-spreadsheet__total canvas-spreadsheet__cell--number"
                        : "canvas-spreadsheet__total"
                    }
                    key={column.id}
                  >
                    {column.total !== undefined
                      ? total === undefined
                        ? "—"
                        : formatSpreadsheetCell(total, column)
                      : totalsLabel?.col === col
                        ? totalsLabel.text
                        : ""}
                  </td>
                );
              })}
            </tr>
          )}
        </tbody>
      </table>
      <SpreadsheetSummaries sheet={sheet} />
    </section>
  );
}
