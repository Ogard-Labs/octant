import type {
  CanvasBlock,
  CanvasChartBlock,
  CanvasScalar,
  CanvasSpreadsheetBlock,
  CanvasSpreadsheetColumn,
  CanvasSpreadsheetSheet,
} from "@octant/contracts/canvas";
import {
  evaluateCanvasSpreadsheet,
  spreadsheetCellDisplayValue,
  spreadsheetRangeOnSheet,
} from "./canvasSpreadsheetFormula";

/**
 * Drilling into a chart drawn from a sheet: the rows behind one of its
 * categories, for a table beside the chart. It is view state, read from the
 * sheet as it computes now, and never changes the sheet.
 */

/** The most cells a chart's range may read from its sheet, as the chart resolves it. */
const DRILL_MAX_ROWS = 500;

/** The rows behind one category of a sheet-bound chart. */
export interface CanvasChartDrill {
  /** The category the reader picked, as the chart names it. */
  readonly category: string;
  readonly sheetName: string;
  readonly columns: ReadonlyArray<CanvasSpreadsheetColumn>;
  readonly rows: ReadonlyArray<{
    /** The row's number on the sheet, counted from 1 as the grid shows it. */
    readonly rowNumber: number;
    readonly cells: ReadonlyArray<CanvasScalar>;
  }>;
}

/** The evaluated sheet a chart draws from, or undefined when it names none the Canvas holds. */
export function canvasChartSourceSheet(
  chart: CanvasChartBlock,
  blocks: ReadonlyArray<CanvasBlock>,
): CanvasSpreadsheetSheet | undefined {
  const source = chart.sourceSheet;
  if (source === undefined) return undefined;
  const block = blocks.find(
    (candidate): candidate is CanvasSpreadsheetBlock =>
      candidate.kind === "spreadsheet" && String(candidate.blockId) === String(source.blockId),
  );
  if (block === undefined) return undefined;
  return evaluateCanvasSpreadsheet(block).sheets.find(
    (sheet) => String(sheet.sheetId) === String(source.sheetId),
  );
}

/**
 * The rows behind the chart's category at `categoryIndex` (its place along
 * the axis, as the chart draws it): every row of the category range whose
 * category reads the same, with all of the sheet's columns. Undefined for a
 * chart that draws from no sheet, a category range across a row rather than
 * down a column, or an index past the categories.
 */
export function canvasChartDrillRows(
  chart: CanvasChartBlock,
  blocks: ReadonlyArray<CanvasBlock>,
  categoryIndex: number,
  keepRow: (row: number) => boolean = () => true,
): CanvasChartDrill | undefined {
  const sheet = canvasChartSourceSheet(chart, blocks);
  const source = chart.sourceSheet;
  const book =
    source === undefined
      ? undefined
      : blocks.find(
          (candidate): candidate is CanvasSpreadsheetBlock =>
            candidate.kind === "spreadsheet" &&
            String(candidate.blockId) === String(source.blockId),
        );
  const range =
    source === undefined || book === undefined
      ? undefined
      : spreadsheetRangeOnSheet(source.categoryRange, book, source.sheetId);
  if (sheet === undefined || range === undefined) return undefined;
  if (range.startCol !== range.endCol || range.startRow < 0) return undefined;
  if (range.endRow >= sheet.rows.length || range.startCol >= sheet.columns.length) return undefined;
  // Past this a chart keeps its own series rather than reading the sheet.
  if (range.endRow - range.startRow + 1 > DRILL_MAX_ROWS) return undefined;
  const shown: number[] = [];
  for (let row = range.startRow; row <= range.endRow; row += 1) {
    if (keepRow(row)) shown.push(row);
  }
  // Named as the chart names them: a blank category by its place on the axis.
  const labels = shown.map((row, index) => {
    const display = spreadsheetCellDisplayValue(sheet.rows[row]?.cells[range.startCol]);
    return display === null || display === "" ? `Row ${String(index + 1)}` : String(display);
  });
  const category = labels[categoryIndex];
  if (category === undefined) return undefined;
  const rows = shown
    .filter((_row, index) => labels[index] === category)
    .map((row) => ({
      rowNumber: row + 1,
      cells: sheet.columns.map((_column, col) =>
        spreadsheetCellDisplayValue(sheet.rows[row]?.cells[col]),
      ),
    }));
  return { category, sheetName: sheet.name, columns: sheet.columns, rows };
}
