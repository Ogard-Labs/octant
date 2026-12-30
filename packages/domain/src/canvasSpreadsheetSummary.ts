import {
  CANVAS_MAX_SPREADSHEET_SUMMARIES,
  CANVAS_MAX_SPREADSHEET_SUMMARY_VALUES,
  type CanvasScalar,
  type CanvasSpreadsheetColumn,
  type CanvasSpreadsheetSheet,
  type CanvasSpreadsheetSummary,
  type CanvasSpreadsheetTotal,
} from "@octant/contracts/canvas";
import { isFormulaCell, spreadsheetCellDisplayValue } from "./canvasSpreadsheetFormula";
import { spreadsheetFormulaReads } from "./canvasSpreadsheetFormulaHelp";
import {
  spreadsheetColumnIsUnnamed,
  spreadsheetTotalLabel,
  type SpreadsheetCellRange,
} from "./canvasSpreadsheetSheetTools";

/**
 * A sheet's summaries and its sorted or filtered view: pure readings of its
 * rows that the grid, the exports, and a share all draw the same way. Neither
 * changes the sheet. A summary is stored as a definition and recomputed here
 * whenever the sheet changes; a view is the grid's own state and never stored.
 */

/** What a group reads when its column's cell holds nothing. */
export const SPREADSHEET_SUMMARY_BLANK = "(blank)";

/** The words the last row of a summary reads, over every row of the sheet. */
export const SPREADSHEET_SUMMARY_ALL_ROWS = "All rows";

/** A summary as a table: headings, one row a group, and the row over every group. */
export interface SpreadsheetSummaryTable {
  readonly summaryId: string;
  readonly title: string;
  readonly columns: ReadonlyArray<string>;
  /** How many leading columns name the group; the rest are values. */
  readonly groupColumns: number;
  /**
   * The column each heading's values are formatted as: a group's own column,
   * a value's column, or a plain number for a count.
   */
  readonly formats: ReadonlyArray<CanvasSpreadsheetColumn>;
  readonly rows: ReadonlyArray<ReadonlyArray<CanvasScalar>>;
  readonly total: ReadonlyArray<CanvasScalar>;
}

/**
 * A summary as a share carries it: the table the host computed when the link
 * was made. A reader draws it as it stands and never computes it again.
 */
export interface SpreadsheetComputedSummary {
  readonly summaryId: string;
  readonly title: string;
  readonly columns: ReadonlyArray<string>;
  readonly rows: ReadonlyArray<ReadonlyArray<CanvasScalar>>;
  readonly total: ReadonlyArray<CanvasScalar>;
}

/**
 * A sheet whose summaries are definitions, as the Canvas holds them, or
 * computed tables, as a share carries them.
 */
export type SpreadsheetSummarySheet = Omit<CanvasSpreadsheetSheet, "summaries"> & {
  readonly summaries?:
    | ReadonlyArray<CanvasSpreadsheetSummary | SpreadsheetComputedSummary>
    | undefined;
};

/**
 * The longest title or heading a summary computes, as long as a Canvas label
 * and a share's label may be: a longer one ends in an ellipsis, so the grid,
 * every export, and a share read the same words.
 */
export const SPREADSHEET_SUMMARY_LABEL_MAX = 512;

function clippedLabel(text: string): string {
  const characters = [...text];
  return characters.length <= SPREADSHEET_SUMMARY_LABEL_MAX
    ? text
    : `${characters.slice(0, SPREADSHEET_SUMMARY_LABEL_MAX - 1).join("")}\u2026`;
}

/** A value heading: the total's word and the column it reads ("Total of Cost"). */
export function spreadsheetSummaryValueHeading(
  total: CanvasSpreadsheetTotal,
  column: CanvasSpreadsheetColumn,
): string {
  return clippedLabel(`${spreadsheetTotalLabel(total)} of ${column.label}`);
}

/**
 * A total over some values, as a column's total reads it: sum, average,
 * minimum, and maximum read the numbers; count reads every cell that holds a
 * value; an empty cell is not a zero. An average or extreme of no numbers is
 * null rather than a guess.
 */
function totalOf(total: CanvasSpreadsheetTotal, values: ReadonlyArray<CanvasScalar>): CanvasScalar {
  if (total === "count") return values.filter((value) => value !== null && value !== "").length;
  const numbers = values.filter(
    (value): value is number => typeof value === "number" && Number.isFinite(value),
  );
  if (total === "sum") return numbers.reduce((sum, value) => sum + value, 0);
  if (numbers.length === 0) return null;
  if (total === "average") return numbers.reduce((sum, value) => sum + value, 0) / numbers.length;
  return total === "min" ? Math.min(...numbers) : Math.max(...numbers);
}

type SheetRows = Omit<CanvasSpreadsheetSheet, "summaries">;

const isBlank = (value: CanvasScalar): boolean =>
  value === null || (typeof value === "string" && value.trim() === "");

const readCell = (sheet: SheetRows, row: number, col: number): CanvasScalar =>
  spreadsheetCellDisplayValue(sheet.rows[row]?.cells[col]);

/** A currency written before or after a figure: a sign, a three-letter code, or "kr". */
const CURRENCY = /^(\p{Sc}|[A-Z]{3}|[Kk]r\.?)\s*|\s*(\p{Sc}|[A-Z]{3}|[Kk]r\.?)$/gu;
const FIGURE_WITH_POINT = /^(?:\d+|\d{1,3}(?:([\s'\u2019,])\d{3})(?:\1\d{3})*)(?:\.\d+)?$/u;
const FIGURE_WITH_COMMA = /^(?:\d+|\d{1,3}(?:([\s'\u2019.])\d{3})(?:\1\d{3})*)(?:,\d+)?$/u;
/** Only a decimal comma leaves one, two, or more than three digits after the last comma. */
const DECIMAL_COMMA = /,(?:\d{1,2}|\d{4,})\D*$|\.\d{3},\d+\D*$/u;

interface WrittenFigure {
  readonly value: number;
  readonly currency: string | undefined;
}

/**
 * A number a person wrote as text, such as "1 320", "1,320.50", "$990", or
 * "(40)", or undefined when the text is anything else.
 */
function writtenFigure(text: string, decimalComma: boolean): WrittenFigure | undefined {
  let currency: string | undefined;
  let figure = text.trim();
  const bracketed = /^\((.*)\)$/u.exec(figure)?.[1];
  let negative = bracketed !== undefined;
  figure = (bracketed ?? figure).replace(/^[-\u2212]\s*/u, () => {
    negative = true;
    return "";
  });
  figure = figure.replace(CURRENCY, (_match, before?: string, after?: string) => {
    currency = (before ?? after)?.toUpperCase().replace(".", "");
    return "";
  });
  figure = figure.replace(/^[-\u2212]\s*/u, () => {
    negative = true;
    return "";
  });
  // "990,-" is how a whole price is written in Norwegian.
  figure = figure.replace(/[,.][-\u2013\u2014]$/u, "");
  if (!(decimalComma ? FIGURE_WITH_COMMA : FIGURE_WITH_POINT).test(figure)) return undefined;
  const plain = decimalComma
    ? figure.replace(/[\s'\u2019.]/gu, "").replace(",", ".")
    : figure.replace(/[\s'\u2019,]/gu, "");
  const value = Number(plain);
  return Number.isFinite(value) ? { value: negative ? -value : value, currency } : undefined;
}

/**
 * How a column's cells read as numbers: a number as it is, and text as the
 * figure it writes when every filled cell of the column writes one in at most
 * one currency. A decimal comma anywhere in the column reads the whole column
 * that way, so "1,320" beside "12,5" is not taken for a thousand.
 */
function columnFigures(
  sheet: SheetRows,
  rows: ReadonlyArray<number>,
  col: number,
): {
  readonly numeric: boolean;
  /** Whether at least half of the filled cells are figures, whatever the rest are. */
  readonly mostlyFigures: boolean;
  readonly read: (value: CanvasScalar) => CanvasScalar;
} {
  const filled = rows.map((row) => readCell(sheet, row, col)).filter((value) => !isBlank(value));
  const texts = filled.filter((value) => typeof value === "string");
  const decimalComma = texts.some((text) => DECIMAL_COMMA.test(text));
  const figures = texts.map((text) => writtenFigure(text, decimalComma));
  const currencies = new Set(figures.flatMap((figure) => figure?.currency ?? []));
  const textReads = figures.every((figure) => figure !== undefined) && currencies.size <= 1;
  const written =
    figures.filter((figure) => figure !== undefined).length +
    filled.filter((value) => typeof value === "number").length;
  return {
    mostlyFigures: written > 0 && written * 2 >= filled.length,
    numeric: filled.length > 0 && textReads && filled.every((value) => typeof value !== "boolean"),
    read: (value) =>
      textReads && typeof value === "string" && !isBlank(value)
        ? (writtenFigure(value, decimalComma)?.value ?? value)
        : value,
  };
}

/** One sum of references and nothing more: "=SUM(B2:B9)", "=SUBTOTAL(9,B2:B9)" or "=B4+B8". */
const PLAIN_SUM =
  /^=\s*(?:(?:SUM|SUBTOTAL)\([^()]*\)|\$?[A-Z]+\$?\d+(?:\s*\+\s*\$?[A-Z]+\$?\d+)+)\s*$/iu;

/**
 * Whether a row only adds up rows above it: it holds a plain sum of several
 * cells of its own column, and no number typed in. Any other formula over
 * earlier rows, such as a forecast, is data like the rest.
 */
function isOwnTotalsRow(sheet: SheetRows, row: number): boolean {
  const cells = sheet.rows[row]?.cells ?? [];
  if (cells.some((cell) => typeof cell === "number")) return false;
  return cells.some((cell, col) => {
    if (cell === null || cell === undefined || !isFormulaCell(cell)) return false;
    if (!PLAIN_SUM.test(cell.formula)) return false;
    let above = 0;
    for (const range of spreadsheetFormulaReads(cell.formula)) {
      if (range.left <= col && range.right >= col && range.bottom < row) {
        above += range.bottom - range.top + 1;
      }
    }
    return above > 1;
  });
}

/**
 * The rows of a sheet a summary reads, and the row that names its columns
 * when a person typed the names into the grid.
 *
 * A row that holds nothing, and a row that only totals the rows above it, are
 * left out: the first is no group and the second would count twice. The first
 * filled row is a heading when no column has a name of its own, every cell it
 * fills is words, and it either is frozen or stands over a column where at
 * least half of the filled cells are figures.
 */
function summaryRows(sheet: SheetRows): {
  readonly heading: number | undefined;
  readonly rows: ReadonlyArray<number>;
} {
  const cols = sheet.columns.map((_column, col) => col);
  const filled = sheet.rows
    .map((_row, index) => index)
    .filter((row) => cols.some((col) => !isBlank(readCell(sheet, row, col))));
  const rows = filled.filter((row) => !isOwnTotalsRow(sheet, row));
  const [first, ...below] = rows;
  if (
    first === undefined ||
    below.length === 0 ||
    !sheet.columns.every((column, col) => spreadsheetColumnIsUnnamed(column.label, col))
  ) {
    return { heading: undefined, rows };
  }
  const named = cols.filter((col) => !isBlank(readCell(sheet, first, col)));
  const words = named.every((col) => {
    const value = readCell(sheet, first, col);
    return typeof value === "string" && !columnFigures(sheet, [first], col).mostlyFigures;
  });
  const overNumbers = named.some((col) => columnFigures(sheet, below, col).mostlyFigures);
  return words && (overNumbers || first < (sheet.frozenRows ?? 0))
    ? { heading: first, rows: below }
    : { heading: undefined, rows };
}

/** The sheet's columns, each named by its cell in the heading row when there is one. */
function namedColumns(
  sheet: SheetRows,
  heading: number | undefined,
): ReadonlyArray<CanvasSpreadsheetColumn> {
  if (heading === undefined) return sheet.columns;
  return sheet.columns.map((column, col) => {
    const name = readCell(sheet, heading, col);
    return isBlank(name) ? column : { ...column, label: clippedLabel(String(name).trim()) };
  });
}

function groupValue(value: CanvasScalar): CanvasScalar {
  return isBlank(value) ? SPREADSHEET_SUMMARY_BLANK : value;
}

/**
 * One summary of a sheet as a table, or undefined when it reads a column the
 * sheet no longer holds.
 *
 * Groups follow the order of the sheet's rows, column by column: the groups
 * of the first column in the order their first row has, then within each the
 * second column's groups the same way, with a blank last at each level. So a
 * summary reads the same on every computer and follows the order the person
 * wrote; sorting by a language's alphabet would differ between computers.
 * Cells group by what they read, so `1` and `"1"` are one group.
 *
 * A heading row typed into the grid names the columns rather than being a
 * group, and rows that hold nothing or only total the rows above are not read.
 */
export function spreadsheetSummaryTable(
  sheet: Omit<CanvasSpreadsheetSheet, "summaries">,
  summary: CanvasSpreadsheetSummary,
): SpreadsheetSummaryTable | undefined {
  const indexOf = (columnId: string) =>
    sheet.columns.findIndex((column) => String(column.id) === columnId);
  const groups = summary.groupBy.map((columnId) => indexOf(String(columnId)));
  const values = summary.values.map((value) => ({
    total: value.total,
    col: indexOf(String(value.columnId)),
  }));
  if (groups.some((col) => col < 0) || values.some((value) => value.col < 0)) return undefined;
  const { heading, rows: everyRow } = summaryRows(sheet);
  const columns = namedColumns(sheet, heading);
  const groupColumns = groups.flatMap((col) => columns[col] ?? []);
  const valueColumns = values.flatMap((value) => columns[value.col] ?? []);
  const figures = values.map((value) => columnFigures(sheet, everyRow, value.col));

  const order: string[] = [];
  const members = new Map<
    string,
    { readonly keys: ReadonlyArray<CanvasScalar>; readonly rank: number[]; rows: number[] }
  >();
  // Where each run of leading group values first appears, so a group sorts
  // by its first column's first row, then by its own first row within that.
  const firstRow = new Map<string, number>();
  everyRow.forEach((index) => {
    const keys = groups.map((col) => groupValue(readCell(sheet, index, col)));
    const words = keys.map((value) => String(value));
    const key = JSON.stringify(words);
    const found = members.get(key);
    if (found !== undefined) {
      found.rows.push(index);
      return;
    }
    const rank = words.map((_word, level) => {
      const prefix = JSON.stringify(words.slice(0, level + 1));
      const first = firstRow.get(prefix) ?? index;
      firstRow.set(prefix, first);
      return keys[level] === SPREADSHEET_SUMMARY_BLANK ? Number.POSITIVE_INFINITY : first;
    });
    order.push(key);
    members.set(key, { keys, rank, rows: [index] });
  });
  const rankOf = (key: string) => members.get(key)?.rank ?? [];
  order.sort((a, b) => {
    const left = rankOf(a);
    const right = rankOf(b);
    for (let level = 0; level < left.length; level += 1) {
      const difference = (left[level] ?? 0) - (right[level] ?? 0);
      if (difference !== 0 && !Number.isNaN(difference)) return difference;
    }
    return 0;
  });
  const totalsOver = (rows: ReadonlyArray<number>) =>
    values.map((value, index) =>
      totalOf(
        value.total,
        rows.map((row) => {
          const cell = readCell(sheet, row, value.col);
          return figures[index]?.read(cell) ?? cell;
        }),
      ),
    );
  const valueLabels = [...new Set(valueColumns.map((column) => column.label))];
  const title =
    summary.title ??
    clippedLabel(
      `${joinWords(valueLabels)} by ${joinWords(groupColumns.map((column) => column.label))}`,
    );
  return {
    summaryId: String(summary.summaryId),
    title,
    columns: [
      ...groupColumns.map((column) => column.label),
      ...values.map((value, index) => {
        const column = valueColumns[index];
        return column === undefined ? "" : spreadsheetSummaryValueHeading(value.total, column);
      }),
    ],
    groupColumns: groupColumns.length,
    formats: [
      ...groupColumns,
      ...values.map((value, index): CanvasSpreadsheetColumn => {
        const column = valueColumns[index];
        if (
          column === undefined ||
          value.total === "count" ||
          // Figures typed into a text column total to a number.
          (column.type === "text" && column.format === undefined && figures[index]?.numeric)
        ) {
          return {
            id: `count-${String(index)}`,
            label: "",
            type: "number",
          } as CanvasSpreadsheetColumn;
        }
        return column;
      }),
    ],
    rows: order.flatMap((key) => {
      const group = members.get(key);
      return group === undefined ? [] : [[...group.keys, ...totalsOver(group.rows)]];
    }),
    total: [
      ...groupColumns.map((_column, index) => (index === 0 ? SPREADSHEET_SUMMARY_ALL_ROWS : null)),
      ...totalsOver(everyRow),
    ],
  };
}

/**
 * Every summary of a sheet as a table, in the order the sheet lists them. A
 * summary a share carries is already its table: its group headings lead,
 * its "All rows" row names the groups' extent, and a column whose readings
 * are all numbers reads as a number.
 */
export function spreadsheetSummaryTables(
  sheet: SpreadsheetSummarySheet,
): ReadonlyArray<SpreadsheetSummaryTable> {
  return (sheet.summaries ?? []).flatMap((summary) => {
    if (!("groupBy" in summary)) return [computedSummaryTable(summary)];
    const table = spreadsheetSummaryTable(sheet, summary);
    return table === undefined ? [] : [table];
  });
}

function computedSummaryTable(summary: SpreadsheetComputedSummary): SpreadsheetSummaryTable {
  // The row over every group reads "All rows" first and nothing under the
  // other group headings, so the groups end where its first reading is.
  const firstReading = summary.total.findIndex((value, index) => index > 0 && value !== null);
  const groupColumns = Math.max(1, firstReading < 0 ? summary.columns.length : firstReading);
  return {
    summaryId: summary.summaryId,
    title: summary.title,
    columns: summary.columns,
    groupColumns,
    formats: summary.columns.map((_heading, index): CanvasSpreadsheetColumn => {
      const readings = [...summary.rows.map((row) => row[index]), summary.total[index]].filter(
        (value) => value !== null && value !== undefined,
      );
      const numeric =
        index >= groupColumns &&
        readings.length > 0 &&
        readings.every((value) => typeof value === "number");
      return {
        id: `shared-${String(index)}`,
        label: "",
        type: numeric ? "number" : "text",
      } as CanvasSpreadsheetColumn;
    }),
    rows: summary.rows,
    total: summary.total,
  };
}

function joinWords(words: ReadonlyArray<string>): string {
  if (words.length <= 1) return words[0] ?? "";
  if (words.length === 2) return `${words[0] ?? ""} and ${words[1] ?? ""}`;
  return `${words.slice(0, -1).join(", ")}, and ${words.at(-1) ?? ""}`;
}

const NUMERIC_COLUMN_TYPES: ReadonlySet<string> = new Set(["number", "currency", "percent"]);

/** What **Summarize** makes of a selected range, or why it makes nothing. */
export type SpreadsheetSelectionSummary =
  | { readonly kind: "summary"; readonly summary: CanvasSpreadsheetSummary }
  | { readonly kind: "refused"; readonly reason: string };

/**
 * A summary of a selected range, as **Summarize** adds it: the range's first
 * column groups the sheet's rows, and each column after it is totalled when it
 * holds numbers (declared as numbers, currency, or percentages, or with every
 * filled cell under its heading a number or text that writes one) and counted
 * otherwise. One cell alone stands for the whole table, every filled column of
 * the sheet; several cells of a single column count its rows. The summary reads every row of the sheet, not only the selected ones,
 * because a summary of part of a column would quietly go stale as rows are
 * added.
 */
export function spreadsheetSelectionSummary(input: {
  readonly sheet: CanvasSpreadsheetSheet;
  readonly range: SpreadsheetCellRange;
  readonly summaryId: string;
}): SpreadsheetSelectionSummary {
  const { sheet } = input;
  if ((sheet.summaries?.length ?? 0) >= CANVAS_MAX_SPREADSHEET_SUMMARIES) {
    return {
      kind: "refused",
      reason: `A sheet holds at most ${String(CANVAS_MAX_SPREADSHEET_SUMMARIES)} summaries.`,
    };
  }
  const { rows } = summaryRows(sheet);
  const oneCell = input.range.top === input.range.bottom && input.range.left === input.range.right;
  const filledColumns = sheet.columns.flatMap((_column, col) =>
    rows.some((row) => !isBlank(readCell(sheet, row, col))) ? [col] : [],
  );
  const chosen = sheet.columns.flatMap((_column, col) =>
    col >= input.range.left && col <= input.range.right ? [col] : [],
  );
  const [groupCol, ...measuredCols] = oneCell ? filledColumns : chosen;
  const group = groupCol === undefined ? undefined : sheet.columns[groupCol];
  if (group === undefined || rows.length === 0) {
    return { kind: "refused", reason: "Fill in some rows first, then choose Summarize." };
  }
  const measured = measuredCols
    .filter((col) => filledColumns.includes(col))
    .slice(0, CANVAS_MAX_SPREADSHEET_SUMMARY_VALUES);
  const values =
    measured.length === 0
      ? [{ columnId: group.id, total: "count" as const }]
      : measured.flatMap((col) => {
          const column = sheet.columns[col];
          if (column === undefined) return [];
          const numbers =
            NUMERIC_COLUMN_TYPES.has(column.type) || columnFigures(sheet, rows, col).numeric;
          return [{ columnId: column.id, total: numbers ? ("sum" as const) : ("count" as const) }];
        });
  return {
    kind: "summary",
    summary: {
      summaryId: input.summaryId as CanvasSpreadsheetSummary["summaryId"],
      groupBy: [group.id],
      values,
    },
  };
}

// ── The grid's view ────────────────────────────────────────────────────────

/** How the grid shows a sheet's rows: sorted by a column, filtered by text, or both. */
export interface SpreadsheetView {
  readonly sort?: { readonly columnId: string; readonly direction: "ascending" | "descending" };
  readonly query?: string;
}

/**
 * A cell's place in a sort: blanks after everything in either direction, so
 * an empty cell never heads a sort; numbers before text; numbers by value;
 * everything else by a case-insensitive order that reads digits as numbers.
 */
function compareForSort(left: CanvasScalar, right: CanvasScalar): number {
  const leftBlank = left === null || left === "";
  const rightBlank = right === null || right === "";
  if (leftBlank || rightBlank) return 0;
  if (typeof left === "number" && typeof right === "number") return left - right;
  if (typeof left === "number") return -1;
  if (typeof right === "number") return 1;
  return String(left).localeCompare(String(right), "en", { numeric: true, sensitivity: "base" });
}

/**
 * The rows the grid shows, as indexes into the sheet's stored rows, in the
 * order it shows them; undefined when the view neither sorts nor filters.
 *
 * Frozen rows stay first, in place, because they are pinned. The filter keeps
 * a row when any of its cells reads the text, ignoring case. A tie keeps the
 * stored order, and a sort on a column the sheet no longer holds is ignored.
 */
export function spreadsheetViewRows(
  sheet: CanvasSpreadsheetSheet,
  view: SpreadsheetView,
): ReadonlyArray<number> | undefined {
  const needle = (view.query ?? "").trim().toLowerCase();
  const sortCol =
    view.sort === undefined
      ? -1
      : sheet.columns.findIndex((column) => String(column.id) === view.sort?.columnId);
  if (needle === "" && sortCol < 0) return undefined;
  const frozen = Math.min(sheet.frozenRows ?? 0, sheet.rows.length);
  const pinned = Array.from({ length: frozen }, (_row, index) => index);
  const read = (row: number, col: number) =>
    spreadsheetCellDisplayValue(sheet.rows[row]?.cells[col]);
  let shown = sheet.rows
    .map((_row, index) => index)
    .slice(frozen)
    .filter(
      (row) =>
        needle === "" ||
        sheet.columns.some((_column, col) => {
          const value = read(row, col);
          return value !== null && String(value).toLowerCase().includes(needle);
        }),
    );
  if (sortCol >= 0) {
    const factor = view.sort?.direction === "descending" ? -1 : 1;
    shown = [...shown].sort((left, right) => {
      const a = read(left, sortCol);
      const b = read(right, sortCol);
      const aBlank = a === null || a === "";
      const bBlank = b === null || b === "";
      if (aBlank !== bBlank) return aBlank ? 1 : -1;
      const order = compareForSort(a, b) * factor;
      return order === 0 ? left - right : order;
    });
  }
  return [...pinned, ...shown];
}
