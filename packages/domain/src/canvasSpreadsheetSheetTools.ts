import {
  CANVAS_MAX_CHART_TITLE_LENGTH,
  CANVAS_MAX_SERIES,
  CANVAS_MAX_SPREADSHEET_CELL_FORMATS,
  CANVAS_SCHEMA_VERSION,
  decodeCanvasBlock,
  type CanvasChartBlock,
} from "@octant/contracts/canvas";
import type {
  CanvasBlock,
  CanvasScalar,
  CanvasSpreadsheetBlock,
  CanvasSpreadsheetCellFormat,
  CanvasSpreadsheetCellValue,
  CanvasSpreadsheetColumn,
  CanvasSpreadsheetErrorCode,
  CanvasSpreadsheetSheet,
  CanvasSpreadsheetTotal,
  CanvasSpreadsheetValidation,
} from "@octant/contracts/canvas";
import {
  fillSpreadsheetFormula,
  indexToColumnLetters,
  isFormulaCell,
  parseRangeRef,
  spreadsheetCellDisplayValue,
} from "./canvasSpreadsheetFormula";

/**
 * The pure tools a sheet is worked with: a range's rectangle, its fill, copy,
 * and clearing; a column's validation and total; the in-cell data bars; and
 * the checks `preview` reports. The grid, the exports, and the agent all go
 * through these, so a sheet reads and changes the same way everywhere.
 */

/** A rectangle of cells, rows and columns counted from 0, both ends included. */
export interface SpreadsheetCellRange {
  readonly top: number;
  readonly left: number;
  readonly bottom: number;
  readonly right: number;
}

export interface SpreadsheetCellPosition {
  readonly row: number;
  readonly col: number;
}

/** The rectangle two corners span, in either order. */
export function spreadsheetRangeBetween(
  from: SpreadsheetCellPosition,
  to: SpreadsheetCellPosition,
): SpreadsheetCellRange {
  return {
    top: Math.min(from.row, to.row),
    left: Math.min(from.col, to.col),
    bottom: Math.max(from.row, to.row),
    right: Math.max(from.col, to.col),
  };
}

export function spreadsheetRangeContains(
  range: SpreadsheetCellRange,
  row: number,
  col: number,
): boolean {
  return row >= range.top && row <= range.bottom && col >= range.left && col <= range.right;
}

/** A range as it is written in a formula: `B2:D5`, or `B2` for one cell. */
export function spreadsheetRangeAddress(range: SpreadsheetCellRange): string {
  const start = `${indexToColumnLetters(range.left)}${String(range.top + 1)}`;
  const end = `${indexToColumnLetters(range.right)}${String(range.bottom + 1)}`;
  return start === end ? start : `${start}:${end}`;
}

function withCells(
  sheet: CanvasSpreadsheetSheet,
  change: (
    row: number,
    col: number,
    cell: CanvasSpreadsheetCellValue,
  ) => CanvasSpreadsheetCellValue,
  range: SpreadsheetCellRange,
): CanvasSpreadsheetSheet {
  return {
    ...sheet,
    rows: sheet.rows.map((row, rowIndex) => {
      if (rowIndex < range.top || rowIndex > range.bottom) return row;
      const cells = Array.from({ length: sheet.columns.length }, (_, colIndex) => {
        const cell = row.cells[colIndex] ?? null;
        return spreadsheetRangeContains(range, rowIndex, colIndex)
          ? change(rowIndex, colIndex, cell)
          : cell;
      });
      return { ...row, cells };
    }),
  };
}

/** The sheet with every cell in the range emptied. */
export function clearSpreadsheetRange(
  sheet: CanvasSpreadsheetSheet,
  range: SpreadsheetCellRange,
): CanvasSpreadsheetSheet {
  return withCells(sheet, () => null, range);
}

function plainText(value: CanvasScalar): string {
  if (value === null) return "";
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  return String(value).replace(/[\t\r\n]+/gu, " ");
}

/**
 * Text a spreadsheet would read as a formula when it is pasted (one starting
 * with =, +, -, or @ that does not read as a number) leads with an
 * apostrophe, the spreadsheet's own mark for text, as a CSV export's cell
 * does. So does text that itself starts with an apostrophe, which a paste
 * would otherwise read as the mark and drop. A sheet here reads the
 * apostrophe the same way.
 */
function pastedAsText(value: CanvasScalar): string {
  const text = plainText(value);
  if (typeof value !== "string") return text;
  return /^[=+\-@']/u.test(text) && !/^[-+]?\d+(?:\.\d+)?$/u.test(text) ? `'${text}` : text;
}

/**
 * A range as tab-separated text, the way spreadsheets put a copy on the
 * clipboard: one line per row, each cell its value (a formula's result), and
 * text that would read as a formula marked as text.
 */
export function spreadsheetRangeText(
  sheet: CanvasSpreadsheetSheet,
  range: SpreadsheetCellRange,
): string {
  const lines: string[] = [];
  for (let row = range.top; row <= range.bottom; row += 1) {
    const cells: string[] = [];
    for (let col = range.left; col <= range.right; col += 1) {
      cells.push(pastedAsText(spreadsheetCellDisplayValue(sheet.rows[row]?.cells[col])));
    }
    lines.push(cells.join("\t"));
  }
  return lines.join("\n");
}

/**
 * The step a run of numbers keeps, when it keeps one: two or more plain
 * numbers, each the same distance from the last.
 */
function arithmeticStep(cells: ReadonlyArray<CanvasSpreadsheetCellValue>): number | undefined {
  if (cells.length < 2) return undefined;
  const numbers = cells.filter(
    (cell): cell is number => typeof cell === "number" && Number.isFinite(cell),
  );
  if (numbers.length !== cells.length) return undefined;
  const first = numbers[0];
  const second = numbers[1];
  if (first === undefined || second === undefined) return undefined;
  const step = second - first;
  for (let index = 2; index < numbers.length; index += 1) {
    const current = numbers[index];
    const previous = numbers[index - 1];
    if (current === undefined || previous === undefined) return undefined;
    if (Math.abs(current - previous - step) > 1e-9 * Math.max(1, Math.abs(step))) {
      return undefined;
    }
  }
  return step;
}

function filledCell(
  run: ReadonlyArray<CanvasSpreadsheetCellValue>,
  offset: number,
  step: number | undefined,
  rowDelta: (sourceIndex: number) => number,
  colDelta: (sourceIndex: number) => number,
): CanvasSpreadsheetCellValue {
  const last = run[run.length - 1];
  if (step !== undefined && typeof last === "number") {
    return last + step * (offset - run.length + 1);
  }
  const sourceIndex = offset % run.length;
  const source = run[sourceIndex] ?? null;
  if (!isFormulaCell(source)) return source;
  return {
    formula: fillSpreadsheetFormula(source.formula, rowDelta(sourceIndex), colDelta(sourceIndex)),
  };
}

/**
 * Fills from a selection into the cells a drag of its handle reached.
 *
 * `target` holds `source` and reaches past its bottom edge (a fill down) or
 * its right edge (a fill across). Each column (or row) of the selection fills
 * on its own: a run of two or more numbers that keeps one step continues the
 * series, and anything else repeats, with a formula's references moved as far
 * as the copy moved. A target that does not reach past the selection, or
 * reaches past the sheet, changes nothing past the sheet.
 */
export function fillSpreadsheetRange(
  sheet: CanvasSpreadsheetSheet,
  source: SpreadsheetCellRange,
  target: SpreadsheetCellRange,
): CanvasSpreadsheetSheet {
  const bottom = Math.min(target.bottom, sheet.rows.length - 1);
  const right = Math.min(target.right, sheet.columns.length - 1);
  if (bottom > source.bottom) {
    const runs = new Map<number, ReadonlyArray<CanvasSpreadsheetCellValue>>();
    for (let col = source.left; col <= source.right; col += 1) {
      const run: CanvasSpreadsheetCellValue[] = [];
      for (let row = source.top; row <= source.bottom; row += 1) {
        run.push(sheet.rows[row]?.cells[col] ?? null);
      }
      runs.set(col, run);
    }
    return withCells(
      sheet,
      (row, col) => {
        const run = runs.get(col) ?? [null];
        const offset = row - source.top;
        return filledCell(
          run,
          offset,
          arithmeticStep(run),
          (sourceIndex) => offset - sourceIndex,
          () => 0,
        );
      },
      { top: source.bottom + 1, left: source.left, bottom, right: source.right },
    );
  }
  if (right > source.right) {
    const runs = new Map<number, ReadonlyArray<CanvasSpreadsheetCellValue>>();
    for (let row = source.top; row <= source.bottom; row += 1) {
      const run: CanvasSpreadsheetCellValue[] = [];
      for (let col = source.left; col <= source.right; col += 1) {
        run.push(sheet.rows[row]?.cells[col] ?? null);
      }
      runs.set(row, run);
    }
    return withCells(
      sheet,
      (row, col) => {
        const run = runs.get(row) ?? [null];
        const offset = col - source.left;
        return filledCell(
          run,
          offset,
          arithmeticStep(run),
          () => 0,
          (sourceIndex) => offset - sourceIndex,
        );
      },
      { top: source.top, left: source.right + 1, bottom: source.bottom, right },
    );
  }
  return sheet;
}

// ── Validation ──────────────────────────────────────────────────────────────

export type SpreadsheetValidationOutcome =
  | { readonly kind: "valid" }
  | { readonly kind: "not-listed"; readonly values: ReadonlyArray<string> }
  | {
      readonly kind: "out-of-range";
      readonly minimum: number | undefined;
      readonly maximum: number | undefined;
    };

/**
 * Whether a value keeps its column's rule. An empty cell keeps every rule; a
 * value outside one is marked, never refused, so imported data is kept.
 */
export function spreadsheetCellValidation(
  value: CanvasScalar,
  rule: CanvasSpreadsheetValidation | undefined,
): SpreadsheetValidationOutcome {
  if (rule === undefined || value === null || value === "") return { kind: "valid" };
  if (rule.kind === "list") {
    const text = plainText(value).trim();
    return rule.values.some((listed) => listed === text)
      ? { kind: "valid" }
      : { kind: "not-listed", values: rule.values };
  }
  const inRange =
    typeof value === "number" &&
    Number.isFinite(value) &&
    (rule.minimum === undefined || value >= rule.minimum) &&
    (rule.maximum === undefined || value <= rule.maximum);
  return inRange
    ? { kind: "valid" }
    : { kind: "out-of-range", minimum: rule.minimum, maximum: rule.maximum };
}

/** What a reader hears about a value outside its column's rule. */
export function spreadsheetValidationMessage(outcome: SpreadsheetValidationOutcome): string {
  switch (outcome.kind) {
    case "valid":
      return "";
    case "not-listed":
      return `Not in the list: ${outcome.values.join(", ")}`;
    case "out-of-range":
      if (outcome.minimum !== undefined && outcome.maximum !== undefined) {
        return `Outside ${String(outcome.minimum)} to ${String(outcome.maximum)}`;
      }
      return outcome.minimum !== undefined
        ? `Below ${String(outcome.minimum)}`
        : `Above ${String(outcome.maximum)}`;
  }
}

// ── Totals ─────────────────────────────────────────────────────────────────

/**
 * A sheet's totals row, column by column: each column that names a total
 * reads it over its values (a formula's result), and a column that names none
 * reads undefined. Undefined for a sheet with no total at all.
 *
 * Sum, average, minimum, and maximum read the numbers; count reads every cell
 * that holds a value. An empty cell is not a zero, so it neither counts nor
 * pulls an average down, and an average or an extreme of no numbers is
 * undefined rather than a guess.
 */
export function spreadsheetSheetTotals(
  sheet: CanvasSpreadsheetSheet,
): ReadonlyArray<CanvasScalar | undefined> | undefined {
  if (!sheet.columns.some((column) => column.total !== undefined)) return undefined;
  return sheet.columns.map((column, col) =>
    column.total === undefined
      ? undefined
      : spreadsheetTotalOf(
          sheet.rows.map((row) => spreadsheetCellDisplayValue(row.cells[col])),
          column.total,
        ),
  );
}

/**
 * One total over computed values, as a totals row reads it: count counts
 * every value, and the rest read the numbers, undefined where there are none
 * to average or compare.
 */
export function spreadsheetTotalOf(
  values: ReadonlyArray<CanvasScalar>,
  total: CanvasSpreadsheetTotal,
): number | undefined {
  if (total === "count") return values.filter((value) => value !== null && value !== "").length;
  const numbers = values.filter(
    (value): value is number => typeof value === "number" && Number.isFinite(value),
  );
  if (total === "sum") return numbers.reduce((sum, value) => sum + value, 0);
  if (numbers.length === 0) return undefined;
  if (total === "average") return numbers.reduce((sum, value) => sum + value, 0) / numbers.length;
  return total === "min" ? Math.min(...numbers) : Math.max(...numbers);
}

/** The words a totals row's label cell reads for a column's total. */
export function spreadsheetTotalLabel(
  total: NonNullable<CanvasSpreadsheetColumn["total"]>,
): string {
  switch (total) {
    case "sum":
      return "Total";
    case "average":
      return "Average";
    case "count":
      return "Count";
    case "min":
      return "Minimum";
    case "max":
      return "Maximum";
  }
}

/**
 * Where a totals row names itself: in the first column that has no total, in
 * the word for the first total the row reads. Undefined when every column has
 * a total or none does.
 */
export function spreadsheetTotalsLabel(
  sheet: CanvasSpreadsheetSheet,
): { readonly col: number; readonly text: string } | undefined {
  const first = sheet.columns.find((column) => column.total !== undefined)?.total;
  if (first === undefined) return undefined;
  const col = sheet.columns.findIndex((column) => column.total === undefined);
  return col < 0 ? undefined : { col, text: spreadsheetTotalLabel(first) };
}

/**
 * A sheet's totals row as plain values, for a reader that draws a sheet as a
 * table (a share, a Word file): each total's value, the label in its cell,
 * and nothing elsewhere. Undefined for a sheet with no total.
 */
export function spreadsheetTotalsRowValues(
  sheet: CanvasSpreadsheetSheet,
): ReadonlyArray<CanvasScalar> | undefined {
  const totals = spreadsheetSheetTotals(sheet);
  if (totals === undefined) return undefined;
  const label = spreadsheetTotalsLabel(sheet);
  return totals.map((total, col) =>
    total !== undefined ? total : label?.col === col ? label.text : null,
  );
}

// ── Data bars ──────────────────────────────────────────────────────────────

/** A cell's bar, as fractions of its width: from `start` to `end`. */
export interface SpreadsheetDataBar {
  readonly start: number;
  readonly end: number;
  /** Whether the value is below zero, so the bar runs left from the zero line. */
  readonly negative: boolean;
}

/** The key a data bar is found under: `row:col`, counted from 0. */
export function spreadsheetCellKey(row: number, col: number): string {
  return `${String(row)}:${String(col)}`;
}

/**
 * The in-cell bars a sheet's data bar rules draw, keyed by cell.
 *
 * Each rule reads the numbers in its range on this sheet. Bars share one
 * scale from the smaller of zero and the least value to the larger of zero
 * and the greatest, so a bar's length is its value's and a negative value runs
 * the other way from the zero line. A range on another sheet, or with no two
 * different values, draws no bars. A later rule wins a cell two rules share.
 */
export function spreadsheetDataBars(
  sheet: CanvasSpreadsheetSheet,
): ReadonlyMap<string, SpreadsheetDataBar> {
  const bars = new Map<string, SpreadsheetDataBar>();
  for (const rule of sheet.dataBars ?? []) {
    const parsed = parseRangeRef(rule.range);
    if (parsed === undefined || parsed.sheetName !== undefined) continue;
    const bottom = Math.min(parsed.endRow, sheet.rows.length - 1);
    const right = Math.min(parsed.endCol, sheet.columns.length - 1);
    const cells: Array<{ readonly row: number; readonly col: number; readonly value: number }> = [];
    for (let row = parsed.startRow; row <= bottom; row += 1) {
      for (let col = parsed.startCol; col <= right; col += 1) {
        const value = spreadsheetCellDisplayValue(sheet.rows[row]?.cells[col]);
        if (typeof value === "number" && Number.isFinite(value)) cells.push({ row, col, value });
      }
    }
    if (cells.length === 0) continue;
    const low = Math.min(0, ...cells.map((cell) => cell.value));
    const high = Math.max(0, ...cells.map((cell) => cell.value));
    if (high === low) continue;
    const at = (value: number) => (value - low) / (high - low);
    const zero = at(0);
    for (const cell of cells) {
      const position = at(cell.value);
      bars.set(spreadsheetCellKey(cell.row, cell.col), {
        start: Math.min(zero, position),
        end: Math.max(zero, position),
        negative: cell.value < 0,
      });
    }
  }
  return bars;
}

// ── Checks ─────────────────────────────────────────────────────────────────

/** How many erring cells a check names; the count says how many there are in all. */
const NAMED_ERROR_CELLS = 8;

/**
 * What a reader of a sheet would trip over, for `preview` to report: formula
 * errors, by count and cell, and a column whose name is only its letter or a
 * placeholder, so the sheet has no header there. Warnings, never refusals.
 */
export type CanvasSheetCheck =
  | {
      readonly kind: "sheet-formula-errors";
      readonly blockId: string;
      readonly sheet: string;
      readonly count: number;
      readonly cells: ReadonlyArray<{
        readonly cell: string;
        readonly error: CanvasSpreadsheetErrorCode;
      }>;
    }
  | {
      readonly kind: "sheet-column-without-header";
      readonly blockId: string;
      readonly sheet: string;
      readonly column: string;
    };

// A column named only by its own letters (as an import without a header row
// names it) is caught by comparing with them; short real names such as "ID"
// or "SKU" are headers.
const PLACEHOLDER_HEADER = /^(?:column\s*\d*|col\s*\d+|untitled|new column)$/iu;

/** Whether a column is still named by its letters or a placeholder, not by a person. */
export function spreadsheetColumnIsUnnamed(label: string, colIndex: number): boolean {
  const written = label.trim();
  return written === indexToColumnLetters(colIndex) || PLACEHOLDER_HEADER.test(written);
}

function sheetChecks(block: CanvasSpreadsheetBlock): ReadonlyArray<CanvasSheetCheck> {
  const checks: CanvasSheetCheck[] = [];
  for (const sheet of block.sheets) {
    const errors: Array<{ readonly cell: string; readonly error: CanvasSpreadsheetErrorCode }> = [];
    let count = 0;
    sheet.rows.forEach((row, rowIndex) => {
      row.cells.forEach((cell, colIndex) => {
        if (!isFormulaCell(cell) || cell.error === undefined) return;
        count += 1;
        if (errors.length < NAMED_ERROR_CELLS) {
          errors.push({
            cell: `${indexToColumnLetters(colIndex)}${String(rowIndex + 1)}`,
            error: cell.error,
          });
        }
      });
    });
    if (count > 0) {
      checks.push({
        kind: "sheet-formula-errors",
        blockId: String(block.blockId),
        sheet: sheet.name,
        count,
        cells: errors,
      });
    }
    sheet.columns.forEach((column, colIndex) => {
      if (spreadsheetColumnIsUnnamed(column.label, colIndex)) {
        checks.push({
          kind: "sheet-column-without-header",
          blockId: String(block.blockId),
          sheet: sheet.name,
          column: indexToColumnLetters(colIndex),
        });
      }
    });
  }
  return checks;
}

/**
 * The sheet checks for every spreadsheet in a document, in block order. The
 * blocks are read as stored: a formula's error is the one the host recorded
 * when it last computed the sheet.
 */
export function canvasSheetChecks(
  blocks: ReadonlyArray<CanvasBlock>,
): ReadonlyArray<CanvasSheetCheck> {
  return blocks.flatMap((block) => (block.kind === "spreadsheet" ? sheetChecks(block) : []));
}

/** What **Chart this** makes of a selected range, or why it makes nothing. */
export type SpreadsheetSelectionChart =
  | { readonly kind: "chart"; readonly chart: CanvasChartBlock }
  | { readonly kind: "refused"; readonly reason: string };

const NUMERIC_COLUMN_TYPES: ReadonlySet<string> = new Set(["number", "currency", "percent"]);

/**
 * Whether a column holds numbers over the selected rows: a column declared
 * as numbers, currency, or percentages, or one whose selected cells all read
 * as numbers, as a new sheet's columns do once the person types them in.
 */
function measuresNumbers(
  sheet: CanvasSpreadsheetSheet,
  column: CanvasSpreadsheetColumn,
  col: number,
  range: SpreadsheetCellRange,
): boolean {
  if (NUMERIC_COLUMN_TYPES.has(column.type)) return true;
  let numbers = 0;
  for (let row = range.top; row <= range.bottom; row += 1) {
    const value = spreadsheetCellDisplayValue(sheet.rows[row]?.cells[col]);
    if (value === null || value === "") continue;
    if (typeof value !== "number" || !Number.isFinite(value)) return false;
    numbers += 1;
  }
  return numbers > 0;
}

/**
 * A chart bound to a selected range through `sourceSheet`, so it redraws as
 * the sheet changes: the range's first column names the categories and each
 * column after it is a series, labelled as its column is. Dates draw a line
 * and anything else bars. The chart carries no title: what the chart shows
 * is a finding the person or the agent writes, and the subtitle says what is
 * measured.
 */
export function spreadsheetSelectionChart(input: {
  readonly block: CanvasSpreadsheetBlock;
  readonly sheet: CanvasSpreadsheetSheet;
  readonly range: SpreadsheetCellRange;
  readonly chartBlockId: string;
}): SpreadsheetSelectionChart {
  const { block, sheet, range } = input;
  const categories = sheet.columns[range.left];
  const measured = sheet.columns.slice(range.left + 1, range.right + 1);
  if (categories === undefined || measured.length === 0) {
    return { kind: "refused", reason: "Select the labels and the numbers beside them." };
  }
  if (range.bottom >= sheet.rows.length) {
    return { kind: "refused", reason: "Select rows that hold values." };
  }
  if (
    !measured.every((column, index) =>
      measuresNumbers(sheet, column, range.left + 1 + index, range),
    )
  ) {
    return {
      kind: "refused",
      reason: "Every column after the first must hold numbers, currency, or percentages.",
    };
  }
  if (measured.length > CANVAS_MAX_SERIES) {
    return {
      kind: "refused",
      reason: `A chart draws at most ${String(CANVAS_MAX_SERIES)} series.`,
    };
  }
  const columnRange = (col: number) =>
    spreadsheetRangeAddress({ top: range.top, bottom: range.bottom, left: col, right: col });
  const subtitle = `${measured.map((column) => column.label).join(", ")} by ${categories.label}`;
  try {
    const chart = decodeCanvasBlock({
      blockId: input.chartBlockId,
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "chart",
      chartType: categories.type === "date" ? "line" : "bar",
      subtitle:
        subtitle.length <= CANVAS_MAX_CHART_TITLE_LENGTH
          ? subtitle
          : `${subtitle.slice(0, CANVAS_MAX_CHART_TITLE_LENGTH - 1).trimEnd()}…`,
      series: [],
      sourceSheet: {
        blockId: block.blockId,
        sheetId: sheet.sheetId,
        categoryRange: columnRange(range.left),
        series: measured.map((column, index) => ({
          label: column.label,
          valueRange: columnRange(range.left + 1 + index),
        })),
      },
    });
    return chart.kind === "chart"
      ? { kind: "chart", chart }
      : { kind: "refused", reason: "The range could not be drawn as a chart." };
  } catch {
    return { kind: "refused", reason: "The range could not be drawn as a chart." };
  }
}

/** A sheet `/` in the text editor may chart whole, and the chart it makes. */
export interface CanvasChartableSheet {
  /** The spreadsheet block and the sheet, as one id the editor's menu carries. */
  readonly id: string;
  readonly label: string;
  readonly chart: (chartBlockId: string) => CanvasChartBlock | undefined;
}

/**
 * The sheets of a document that chart whole: every row, the first column
 * naming the categories and each column after it a series of numbers. Only
 * these are offered, so a chart inserted from the text editor always draws;
 * a sheet that needs a narrower range is charted from the sheet itself with
 * **Chart this**. A sheet is named by its spreadsheet's title, or by its own
 * name in that spreadsheet when the spreadsheet holds several.
 */
export function canvasChartableSheets(
  blocks: ReadonlyArray<CanvasBlock>,
): ReadonlyArray<CanvasChartableSheet> {
  const sheets: CanvasChartableSheet[] = [];
  for (const block of blocks) {
    if (block.kind !== "spreadsheet") continue;
    for (const sheet of block.sheets) {
      if (sheet.rows.length === 0 || sheet.columns.length < 2) continue;
      const range: SpreadsheetCellRange = {
        top: 0,
        left: 0,
        bottom: sheet.rows.length - 1,
        right: sheet.columns.length - 1,
      };
      const chart = (chartBlockId: string) => {
        const made = spreadsheetSelectionChart({ block, sheet, range, chartBlockId });
        return made.kind === "chart" ? made.chart : undefined;
      };
      if (chart("chart-probe") === undefined) continue;
      sheets.push({
        id: `${String(block.blockId)}/${String(sheet.sheetId)}`,
        label: block.sheets.length === 1 ? block.title : `${sheet.name} in ${block.title}`,
        chart,
      });
    }
  }
  return sheets;
}

/** The rectangle a sheet's own address names, or undefined for one on another sheet. */
function sheetRangeOf(address: string): SpreadsheetCellRange | undefined {
  const parsed = parseRangeRef(address);
  if (parsed === undefined || parsed.sheetName !== undefined) return undefined;
  return {
    top: parsed.startRow,
    left: parsed.startCol,
    bottom: parsed.endRow,
    right: parsed.endCol,
  };
}

/**
 * The format a cell reads in over its column's: that of the last range that
 * holds it, as a later format laid over an earlier one wins, or none.
 */
export function spreadsheetCellFormatAt(
  sheet: Pick<CanvasSpreadsheetSheet, "cellFormats">,
  row: number,
  col: number,
): CanvasSpreadsheetCellFormat | undefined {
  const formats = sheet.cellFormats ?? [];
  for (let index = formats.length - 1; index >= 0; index -= 1) {
    const entry = formats[index];
    if (entry === undefined) continue;
    const range = sheetRangeOf(entry.range);
    if (range !== undefined && spreadsheetRangeContains(range, row, col)) return entry;
  }
  return undefined;
}

/** What remains of one rectangle with another cut out: up to four rectangles. */
function rangeWithout(
  range: SpreadsheetCellRange,
  cut: SpreadsheetCellRange,
): ReadonlyArray<SpreadsheetCellRange> {
  const top = Math.max(range.top, cut.top);
  const bottom = Math.min(range.bottom, cut.bottom);
  const left = Math.max(range.left, cut.left);
  const right = Math.min(range.right, cut.right);
  if (top > bottom || left > right) return [range];
  const pieces: SpreadsheetCellRange[] = [];
  if (range.top < top) pieces.push({ ...range, bottom: top - 1 });
  if (bottom < range.bottom) pieces.push({ ...range, top: bottom + 1 });
  if (range.left < left) pieces.push({ top, bottom, left: range.left, right: left - 1 });
  if (right < range.right) pieces.push({ top, bottom, left: right + 1, right: range.right });
  return pieces;
}

/** A format a person or the agent gives a range of cells, without its range. */
export type SpreadsheetCellFormatChoice = Omit<CanvasSpreadsheetCellFormat, "range">;

/**
 * The sheet with a range of cells set to a format, or back to its column's
 * when `choice` is undefined. What the range covers of earlier formats is cut
 * out of them, so a sheet keeps one format a cell and never piles them up. A
 * sheet holds at most 32 ranges; a change that would need more is refused.
 */
export function withSpreadsheetCellFormat(
  sheet: CanvasSpreadsheetSheet,
  range: SpreadsheetCellRange,
  choice: SpreadsheetCellFormatChoice | undefined,
):
  | { readonly kind: "sheet"; readonly sheet: CanvasSpreadsheetSheet }
  | { readonly kind: "refused"; readonly reason: string } {
  const kept = (sheet.cellFormats ?? []).flatMap((entry): CanvasSpreadsheetCellFormat[] => {
    const own = sheetRangeOf(entry.range);
    if (own === undefined) return [];
    return rangeWithout(own, range).map((piece) => ({
      ...entry,
      range: spreadsheetRangeAddress(piece),
    }));
  });
  const next =
    choice === undefined
      ? kept
      : [
          ...kept,
          {
            range: spreadsheetRangeAddress(range),
            format: choice.format,
            ...(choice.format === "currency" && choice.currencyCode !== undefined
              ? { currencyCode: choice.currencyCode }
              : {}),
          },
        ];
  if (next.length > CANVAS_MAX_SPREADSHEET_CELL_FORMATS) {
    return {
      kind: "refused",
      reason: `A sheet holds at most ${String(CANVAS_MAX_SPREADSHEET_CELL_FORMATS)} formatted ranges. Format whole columns instead.`,
    };
  }
  const { cellFormats: _previous, ...rest } = sheet;
  return { kind: "sheet", sheet: next.length === 0 ? rest : { ...rest, cellFormats: next } };
}
