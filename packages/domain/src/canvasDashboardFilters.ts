import type {
  CanvasBlock,
  CanvasDashboardBlock,
  CanvasSpreadsheetBlock,
} from "@octant/contracts/canvas";
import {
  evaluateCanvasSpreadsheet,
  isBoundedSheetRange,
  spreadsheetCellDisplayValue,
  spreadsheetRangeOnSheet,
} from "./canvasSpreadsheetFormula";

/**
 * Dashboard filters: a dashboard whose charts draw from one sheet names up to
 * three of that sheet's columns, and the reader picks a value in each. Every
 * chart drawn from the sheet then reads only the rows that hold the picked
 * values, and its readings table follows. What the reader picks is view state;
 * the document holds only which columns filter.
 */

/** The most values one filter offers; past it the rest are not listed. */
export const CANVAS_DASHBOARD_FILTER_MAX_VALUES = 64;

/** How a blank cell reads among a filter's values. */
export const CANVAS_DASHBOARD_FILTER_BLANK = "(blank)";

/** The sheet a chart draws from, as its binding names it. */
export interface CanvasDashboardSheetRef {
  readonly blockId: string;
  readonly sheetId: string;
}

/** One filter: a column of the sheet, and the values a reader may pick in it. */
export interface CanvasDashboardFilter {
  readonly columnId: string;
  readonly label: string;
  /** Every distinct value in the column, in the order the rows first hold it. */
  readonly values: ReadonlyArray<string>;
  /** Each row's value in the column, as `values` names it. */
  readonly rowValues: ReadonlyArray<string>;
}

export interface CanvasDashboardFilterSource {
  readonly sheet: CanvasDashboardSheetRef;
  readonly sheetName: string;
  readonly filters: ReadonlyArray<CanvasDashboardFilter>;
}

/** The value picked in each filter, by column id; a filter with none keeps every row. */
export type CanvasDashboardFilterChoice = Readonly<Record<string, string | undefined>>;

function placedBlocks(
  dashboard: CanvasDashboardBlock,
  blocks: ReadonlyArray<CanvasBlock>,
): ReadonlyArray<CanvasBlock> {
  const byId = new Map(blocks.map((block) => [String(block.blockId), block]));
  return dashboard.cells.flatMap((cell) => {
    const block = byId.get(String(cell.blockId));
    return block === undefined ? [] : [block];
  });
}

/** The sheet a block draws from: a chart's bound sheet, or nothing. */
export function canvasBlockSheetRef(block: CanvasBlock): CanvasDashboardSheetRef | undefined {
  if (block.kind !== "chart" || block.sourceSheet === undefined) return undefined;
  return {
    blockId: String(block.sourceSheet.blockId),
    sheetId: String(block.sourceSheet.sheetId),
  };
}

/** Whether two sheet references name the same sheet. */
export function canvasSameSheet(
  left: CanvasDashboardSheetRef | undefined,
  right: CanvasDashboardSheetRef | undefined,
): boolean {
  return (
    left !== undefined &&
    right !== undefined &&
    left.blockId === right.blockId &&
    left.sheetId === right.sheetId
  );
}

/**
 * The sheets a dashboard's cells draw from, each once, in cell order. A
 * dashboard with filters must draw from exactly one; the policy says so.
 */
export function canvasDashboardSheets(
  dashboard: CanvasDashboardBlock,
  blocks: ReadonlyArray<CanvasBlock>,
): ReadonlyArray<CanvasDashboardSheetRef> {
  const sheets: CanvasDashboardSheetRef[] = [];
  for (const block of placedBlocks(dashboard, blocks)) {
    const ref = canvasBlockSheetRef(block);
    if (ref !== undefined && !sheets.some((sheet) => canvasSameSheet(sheet, ref))) {
      sheets.push(ref);
    }
  }
  return sheets;
}

/**
 * The filters a reader sets on a dashboard, read from its one sheet as it
 * computes now. Undefined when the dashboard names no filters, its cells draw
 * from no sheet or from more than one, or the sheet is gone. A filter whose
 * column the sheet no longer holds is left out.
 */
export function canvasDashboardFilterSource(
  dashboard: CanvasDashboardBlock,
  blocks: ReadonlyArray<CanvasBlock>,
): CanvasDashboardFilterSource | undefined {
  if (dashboard.filters === undefined) return undefined;
  const [ref, ...others] = canvasDashboardSheets(dashboard, blocks);
  if (ref === undefined || others.length > 0) return undefined;
  const block = blocks.find(
    (candidate): candidate is CanvasSpreadsheetBlock =>
      candidate.kind === "spreadsheet" && String(candidate.blockId) === ref.blockId,
  );
  const sheet =
    block === undefined
      ? undefined
      : evaluateCanvasSpreadsheet(block).sheets.find(
          (candidate) => String(candidate.sheetId) === ref.sheetId,
        );
  if (sheet === undefined) return undefined;
  const filters = dashboard.filters.flatMap((columnId) => {
    const column = sheet.columns.findIndex((candidate) => String(candidate.id) === columnId);
    const definition = sheet.columns[column];
    if (definition === undefined) return [];
    const rowValues = sheet.rows.map((row) => {
      const display = spreadsheetCellDisplayValue(row.cells[column]);
      return display === null || display === "" ? CANVAS_DASHBOARD_FILTER_BLANK : String(display);
    });
    const values = [...new Set(rowValues)].slice(0, CANVAS_DASHBOARD_FILTER_MAX_VALUES);
    return [{ columnId: String(columnId), label: definition.label, values, rowValues }];
  });
  return { sheet: ref, sheetName: sheet.name, filters };
}

/**
 * Which of the sheet's rows a chart reads under the picked values: a row is
 * kept when it holds the picked value in every filter that has one.
 * Undefined when nothing is picked, so every row is read as before.
 */
export function canvasDashboardKeepRow(
  source: CanvasDashboardFilterSource,
  choice: CanvasDashboardFilterChoice,
): ((row: number) => boolean) | undefined {
  const active = source.filters.flatMap((filter) => {
    const picked = choice[filter.columnId];
    return picked === undefined ? [] : [{ rowValues: filter.rowValues, picked }];
  });
  if (active.length === 0) return undefined;
  return (row) => active.every((filter) => filter.rowValues[row] === filter.picked);
}

/** The longest value or label a shared filter carries, as a share's labels run. */
const SHARED_FILTER_TEXT_LIMIT = 512;

function sharedFilterText(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length === 0) return CANVAS_DASHBOARD_FILTER_BLANK;
  return trimmed.length <= SHARED_FILTER_TEXT_LIMIT
    ? trimmed
    : `${trimmed.slice(0, SHARED_FILTER_TEXT_LIMIT - 1).trimEnd()}…`;
}

/**
 * A dashboard's filters as a share carries them, worked out by the host so
 * the share viewer never reads a sheet: each filter's column label and the
 * values it offers, and for each chart placed in the dashboard and drawn down
 * one column of the filtered sheet, the index of each point's value in each
 * filter, or -1 for a value past the list, which no pick keeps. A chart
 * drawn across a row of categories is not listed, as the window does not
 * filter it either. Undefined when the window would offer no filters.
 */
export interface CanvasDashboardSharedFilters {
  readonly filters: ReadonlyArray<{
    readonly label: string;
    readonly values: ReadonlyArray<string>;
  }>;
  readonly charts: ReadonlyArray<{
    readonly blockId: string;
    readonly points: ReadonlyArray<ReadonlyArray<number>>;
  }>;
}

export function canvasDashboardSharedFilters(
  dashboard: CanvasDashboardBlock,
  blocks: ReadonlyArray<CanvasBlock>,
): CanvasDashboardSharedFilters | undefined {
  const source = canvasDashboardFilterSource(dashboard, blocks);
  if (source === undefined || source.filters.length === 0) return undefined;
  const sheetBlock = blocks.find(
    (candidate): candidate is CanvasSpreadsheetBlock =>
      candidate.kind === "spreadsheet" && String(candidate.blockId) === source.sheet.blockId,
  );
  if (sheetBlock === undefined) return undefined;
  const sheet = sheetBlock.sheets.find(
    (candidate) => String(candidate.sheetId) === source.sheet.sheetId,
  );
  const filters = source.filters.map((filter) => ({
    label: sharedFilterText(filter.label),
    values: filter.values.map(sharedFilterText),
  }));
  const charts = placedBlocks(dashboard, blocks).flatMap((block) => {
    if (block.kind !== "chart" || block.sourceSheet === undefined) return [];
    if (!canvasSameSheet(canvasBlockSheetRef(block), source.sheet)) return [];
    const range = spreadsheetRangeOnSheet(
      block.sourceSheet.categoryRange,
      sheetBlock,
      source.sheet.sheetId,
    );
    if (range === undefined || range.startCol !== range.endCol) return [];
    // A range past the sheet, or larger than a chart reads, is drawn from the
    // chart's own readings and unfiltered in the window, so it is left out.
    if (sheet === undefined || !isBoundedSheetRange(range, sheet)) return [];
    const points: number[][] = [];
    for (let row = range.startRow; row <= range.endRow; row += 1) {
      points.push(
        source.filters.map((filter) => {
          const value = filter.rowValues[row];
          return value === undefined ? -1 : filter.values.indexOf(value);
        }),
      );
    }
    // The chart's stored readings are the sheet's, point for point; a chart
    // whose readings no longer line up with its rows is drawn unfiltered.
    if (block.series.some((series) => series.points.length !== points.length)) return [];
    return [{ blockId: String(block.blockId), points }];
  });
  return { filters, charts };
}

/**
 * A shared chart's series under the values a reader picks in a shared
 * dashboard's filters: only the points whose value matches every pick. The
 * share viewer only hides points; every value was worked out by the host.
 */
export function canvasSharedChartPointsKept(
  points: ReadonlyArray<ReadonlyArray<number>>,
  picks: ReadonlyArray<number | undefined>,
): ReadonlyArray<boolean> {
  return points.map((point) =>
    picks.every((pick, filter) => pick === undefined || point[filter] === pick),
  );
}
