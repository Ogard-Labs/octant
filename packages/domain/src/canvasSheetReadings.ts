import {
  CANVAS_MAX_TABLE_COLUMNS,
  CANVAS_MAX_TABLE_ROWS,
  type CanvasBlock,
  type CanvasMetricBlock,
  type CanvasScalar,
  type CanvasSpreadsheetBlock,
  type CanvasSpreadsheetSheet,
  type CanvasTableBlock,
  type CanvasTableColumn,
} from "@octant/contracts/canvas";
import type { CanvasChartDrill } from "./canvasChartDrill";
import {
  evaluateCanvasSpreadsheet,
  spreadsheetCellDisplayValue,
  spreadsheetRangeOnSheet,
  type ParsedRangeAddress,
} from "./canvasSpreadsheetFormula";
import { spreadsheetTotalOf } from "./canvasSpreadsheetSheetTools";

/**
 * A metric or table drawn from a sheet of the same Canvas (`sourceSheet`):
 * the value or rows it reads from the sheet as it computes now, and the rows
 * behind it, which a reader opens under the block. Nothing here changes the
 * sheet; the host stores what the sheet reads each time it saves the Canvas.
 */

/** The most rows behind a reading a reader opens at once, as a chart's drill bounds them. */
export const CANVAS_SHEET_READING_MAX_ROWS = 500;

interface BoundRange {
  readonly book: CanvasSpreadsheetBlock;
  readonly sheet: CanvasSpreadsheetSheet;
  readonly range: ParsedRangeAddress;
}

/** The evaluated sheet and the range a binding names, or undefined when either is gone or out of bounds. */
function boundRange(
  source: { readonly blockId: string; readonly sheetId: string; readonly range: string },
  blocks: ReadonlyArray<CanvasBlock>,
): BoundRange | undefined {
  const book = blocks.find(
    (candidate): candidate is CanvasSpreadsheetBlock =>
      candidate.kind === "spreadsheet" && String(candidate.blockId) === String(source.blockId),
  );
  if (book === undefined) return undefined;
  const sheet = evaluateCanvasSpreadsheet(book).sheets.find(
    (candidate) => String(candidate.sheetId) === String(source.sheetId),
  );
  const range = spreadsheetRangeOnSheet(source.range, book, String(source.sheetId));
  if (sheet === undefined || range === undefined) return undefined;
  if (range.sheetName !== undefined && range.sheetName !== sheet.name) return undefined;
  if (range.startRow < 0 || range.startCol < 0) return undefined;
  if (range.endRow >= sheet.rows.length || range.endCol >= sheet.columns.length) return undefined;
  return { book, sheet, range };
}

function cellAt(sheet: CanvasSpreadsheetSheet, row: number, col: number): CanvasScalar {
  return spreadsheetCellDisplayValue(sheet.rows[row]?.cells[col]);
}

/**
 * A metric with its value read from its sheet: the one cell it names, or the
 * total it names over its range. The metric is returned as it was when the
 * sheet or the range is gone, or when a range without a total is not one cell.
 */
export function resolveCanvasMetricFromSpreadsheet(
  metric: CanvasMetricBlock,
  blocks: ReadonlyArray<CanvasBlock>,
): CanvasMetricBlock {
  const source = metric.sourceSheet;
  if (source === undefined) return metric;
  const bound = boundRange(source, blocks);
  if (bound === undefined) return metric;
  const { sheet, range } = bound;
  if (source.total === undefined) {
    if (range.startRow !== range.endRow || range.startCol !== range.endCol) return metric;
    return { ...metric, value: cellAt(sheet, range.startRow, range.startCol) };
  }
  const values: CanvasScalar[] = [];
  for (let row = range.startRow; row <= range.endRow; row += 1) {
    for (let col = range.startCol; col <= range.endCol; col += 1) {
      values.push(cellAt(sheet, row, col));
    }
  }
  return { ...metric, value: spreadsheetTotalOf(values, source.total) ?? null };
}

/**
 * A table with its columns and rows read from its sheet's range: a column for
 * each of the range's columns, named and typed as the sheet names it, and a
 * row for each of the range's rows, keeping the sheet row's id so a comment
 * stays on it. The table is returned as it was when the sheet or range is
 * gone, or the range is larger than a table holds.
 */
export function resolveCanvasTableFromSpreadsheet(
  table: CanvasTableBlock,
  blocks: ReadonlyArray<CanvasBlock>,
): CanvasTableBlock {
  const source = table.sourceSheet;
  if (source === undefined) return table;
  const bound = boundRange(source, blocks);
  if (bound === undefined) return table;
  const { sheet, range } = bound;
  const columnCount = range.endCol - range.startCol + 1;
  const rowCount = range.endRow - range.startRow + 1;
  if (columnCount > CANVAS_MAX_TABLE_COLUMNS || rowCount > CANVAS_MAX_TABLE_ROWS) return table;
  const sheetColumns = sheet.columns.slice(range.startCol, range.endCol + 1);
  const [first, ...rest] = sheetColumns.map((column): CanvasTableColumn => {
    // A table has no currency or percent type: both read as numbers, and a
    // percent column keeps its look through the percent format.
    const format = column.format ?? (column.type === "percent" ? "percent" : undefined);
    return {
      id: column.id,
      label: column.label,
      type:
        column.type === "text" || column.type === "boolean" || column.type === "date"
          ? column.type
          : "number",
      ...(format === undefined ? {} : { format }),
    };
  });
  if (first === undefined) return table;
  const rows = sheet.rows.slice(range.startRow, range.endRow + 1).map((row) => ({
    id: row.id,
    cells: sheetColumns.map((_column, offset) =>
      spreadsheetCellDisplayValue(row.cells[range.startCol + offset]),
    ),
  }));
  return { ...table, columns: [first, ...rest], rows };
}

/**
 * The rows behind a metric or table drawn from a sheet: every row its range
 * covers, with all of the sheet's columns and each row's number on the sheet,
 * captioned with the block's name. Undefined for a block that reads no sheet,
 * a binding whose sheet or range is gone, or more rows than a reader opens.
 */
export function canvasSheetReadingRows(
  block: CanvasMetricBlock | CanvasTableBlock,
  blocks: ReadonlyArray<CanvasBlock>,
): CanvasChartDrill | undefined {
  const source = block.sourceSheet;
  if (source === undefined) return undefined;
  const bound = boundRange(source, blocks);
  if (bound === undefined) return undefined;
  const { sheet, range } = bound;
  if (range.endRow - range.startRow + 1 > CANVAS_SHEET_READING_MAX_ROWS) return undefined;
  const rows: Array<CanvasChartDrill["rows"][number]> = [];
  for (let row = range.startRow; row <= range.endRow; row += 1) {
    rows.push({
      rowNumber: row + 1,
      cells: sheet.columns.map((_column, col) => cellAt(sheet, row, col)),
    });
  }
  return {
    category: block.kind === "metric" ? block.label : sheet.name,
    sheetName: sheet.name,
    columns: sheet.columns,
    rows,
  };
}
