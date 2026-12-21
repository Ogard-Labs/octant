import {
  CANVAS_MAX_SPREADSHEET_SUMMARIES,
  CANVAS_MAX_SPREADSHEET_SUMMARY_VALUES,
  type CanvasScalar,
  type CanvasSpreadsheetColumn,
  type CanvasSpreadsheetSheet,
  type CanvasSpreadsheetSummary,
  type CanvasSpreadsheetTotal,
} from "@octant/contracts/canvas";
import { spreadsheetCellDisplayValue } from "./canvasSpreadsheetFormula";
import { spreadsheetTotalLabel, type SpreadsheetCellRange } from "./canvasSpreadsheetSheetTools";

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

function groupValue(value: CanvasScalar): CanvasScalar {
  return value === null || value === "" ? SPREADSHEET_SUMMARY_BLANK : value;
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
  const groupColumns = groups.flatMap((col) => sheet.columns[col] ?? []);
  const valueColumns = values.flatMap((value) => sheet.columns[value.col] ?? []);
  const read = (row: number, col: number): CanvasScalar =>
    spreadsheetCellDisplayValue(sheet.rows[row]?.cells[col]);

  const order: string[] = [];
  const members = new Map<
    string,
    { readonly keys: ReadonlyArray<CanvasScalar>; readonly rank: number[]; rows: number[] }
  >();
  // Where each run of leading group values first appears, so a group sorts
  // by its first column's first row, then by its own first row within that.
  const firstRow = new Map<string, number>();
  sheet.rows.forEach((_row, index) => {
    const keys = groups.map((col) => groupValue(read(index, col)));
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
    values.map((value) =>
      totalOf(
        value.total,
        rows.map((row) => read(row, value.col)),
      ),
    );
  const everyRow = sheet.rows.map((_row, index) => index);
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
        if (column === undefined || value.total === "count") {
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
 * filled cell a number) and counted otherwise. A single column counts its own
 * rows. The summary reads every row of the sheet, not only the selected ones,
 * because a summary of part of a column would quietly go stale as rows are
 * added.
 */
export function spreadsheetSelectionSummary(input: {
  readonly sheet: CanvasSpreadsheetSheet;
  readonly range: SpreadsheetCellRange;
  readonly summaryId: string;
}): SpreadsheetSelectionSummary {
  const { sheet, range } = input;
  if ((sheet.summaries?.length ?? 0) >= CANVAS_MAX_SPREADSHEET_SUMMARIES) {
    return {
      kind: "refused",
      reason: `A sheet holds at most ${String(CANVAS_MAX_SPREADSHEET_SUMMARIES)} summaries.`,
    };
  }
  const group = sheet.columns[range.left];
  if (group === undefined || sheet.rows.length === 0) {
    return { kind: "refused", reason: "Select a column of the rows to group by." };
  }
  const measured = sheet.columns
    .slice(range.left + 1, range.right + 1)
    .slice(0, CANVAS_MAX_SPREADSHEET_SUMMARY_VALUES);
  const holdsNumbers = (column: CanvasSpreadsheetColumn, col: number) => {
    if (NUMERIC_COLUMN_TYPES.has(column.type)) return true;
    let numbers = 0;
    for (const row of sheet.rows) {
      const value = spreadsheetCellDisplayValue(row.cells[col]);
      if (value === null || value === "") continue;
      if (typeof value !== "number" || !Number.isFinite(value)) return false;
      numbers += 1;
    }
    return numbers > 0;
  };
  const values =
    measured.length === 0
      ? [{ columnId: group.id, total: "count" as const }]
      : measured.map((column, index) => ({
          columnId: column.id,
          total: holdsNumbers(column, range.left + 1 + index)
            ? ("sum" as const)
            : ("count" as const),
        }));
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
