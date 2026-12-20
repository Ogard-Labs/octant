import type { CanvasSpreadsheetColumn } from "@octant/contracts/canvas";
import { CHART_SEQUENTIAL_STEPS, chartScaleRoleId } from "@octant/theme";

/**
 * A data bar is a length, drawn in the sequential scale a table's bar column
 * uses; a value below zero takes the low end of the diverging scale, so its
 * bar reads as the other side of the zero line.
 */
export const SPREADSHEET_BAR_FILL = `var(--octant-${chartScaleRoleId("sequential", CHART_SEQUENTIAL_STEPS - 2)})`;
export const SPREADSHEET_NEGATIVE_BAR_FILL = `var(--octant-${chartScaleRoleId("diverging", 0)})`;

/** A column's width when its author set none, in pixels. */
export const SPREADSHEET_DEFAULT_COLUMN_PX = 120;

/** A column whose values are numbers, set to the right as figures are. */
export function isSpreadsheetNumericColumn(column: CanvasSpreadsheetColumn): boolean {
  return column.type === "number" || column.type === "currency" || column.type === "percent";
}
