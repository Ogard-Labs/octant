import type { CanvasSpreadsheetColumn, CanvasSpreadsheetSheet } from "@octant/contracts/canvas";
import {
  spreadsheetCellDisplayValue,
  spreadsheetCellFormatAt,
  spreadsheetCellKey,
  type SpreadsheetDataBar,
} from "@octant/domain";
import { CHART_SEQUENTIAL_STEPS, chartScaleRoleId } from "@octant/theme";
import type { CSSProperties } from "react";
import { formatSpreadsheetCell } from "../spreadsheetCellFormat";

/**
 * A data bar is a length, drawn in the sequential scale a table's bar column
 * uses; a value below zero takes the low end of the diverging scale, so its
 * bar reads as the other side of the zero line.
 */
export const SPREADSHEET_BAR_FILL = `var(--octant-${chartScaleRoleId("sequential", CHART_SEQUENTIAL_STEPS - 2)})`;
export const SPREADSHEET_NEGATIVE_BAR_FILL = `var(--octant-${chartScaleRoleId("diverging", 0)})`;

/** A column's width when its author set none, in pixels. */
export const SPREADSHEET_DEFAULT_COLUMN_PX = 120;

/**
 * The room every value beside a data bar keeps in its column: the column's
 * longest one. Each cell lays its own bar out, so without it a bar's track
 * followed the digits in its row, and equal values drew bars of two lengths.
 */
export function spreadsheetBarStyles(
  sheet: CanvasSpreadsheetSheet,
  bars: ReadonlyMap<string, SpreadsheetDataBar>,
): ReadonlyArray<CSSProperties> {
  return sheet.columns.map((column, col) => {
    const longest = sheet.rows.reduce(
      (length, row, index) =>
        bars.has(spreadsheetCellKey(index, col))
          ? Math.max(
              length,
              formatSpreadsheetCell(
                spreadsheetCellDisplayValue(row.cells[col]),
                column,
                spreadsheetCellFormatAt(sheet, index, col),
              ).length,
            )
          : length,
      0,
    );
    return { "--canvas-sheet-bar-value": `${String(longest)}ch` } as CSSProperties;
  });
}

/** A column whose values are numbers, set to the right as figures are. */
export function isSpreadsheetNumericColumn(column: CanvasSpreadsheetColumn): boolean {
  return column.type === "number" || column.type === "currency" || column.type === "percent";
}
