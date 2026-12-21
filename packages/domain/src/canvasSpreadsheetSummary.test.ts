import { describe, expect, it } from "vitest";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasSpreadsheetBlock,
  type CanvasSpreadsheetSheet,
  type CanvasSpreadsheetSummary,
} from "@octant/contracts/canvas";
import { evaluateCanvasSpreadsheet } from "./canvasSpreadsheetFormula";
import {
  SPREADSHEET_SUMMARY_ALL_ROWS,
  SPREADSHEET_SUMMARY_BLANK,
  SPREADSHEET_SUMMARY_LABEL_MAX,
  spreadsheetSelectionSummary,
  spreadsheetSummaryTable,
  spreadsheetSummaryTables,
  spreadsheetViewRows,
} from "./canvasSpreadsheetSummary";

function plans(extra: Readonly<Record<string, unknown>> = {}): CanvasSpreadsheetSheet {
  const block = decodeCanvasSpreadsheetBlock({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    blockId: "plans",
    kind: "spreadsheet",
    title: "Plans",
    sheets: [
      {
        sheetId: "seats",
        name: "Seats",
        columns: [
          { id: "team", label: "Team", type: "text" },
          { id: "plan", label: "Plan", type: "text" },
          { id: "cost", label: "Cost", type: "currency", currencyCode: "USD" },
          { id: "hours", label: "Hours", type: "number" },
        ],
        rows: [
          { id: "r1", cells: ["North", "Pro", 120, 4] },
          { id: "r2", cells: ["South", "Team", 80, 2] },
          { id: "r3", cells: ["North", "Team", { formula: "=30*2" }, 3] },
          { id: "r4", cells: [null, "Pro", 40, null] },
          { id: "r5", cells: ["South", "Pro", 110, 6] },
        ],
        ...extra,
      },
    ],
  });
  return evaluateCanvasSpreadsheet(block).sheets[0];
}

const bySum = {
  summaryId: "by-team",
  groupBy: ["team"],
  values: [
    { columnId: "cost", total: "sum" },
    { columnId: "hours", total: "average" },
    { columnId: "plan", total: "count" },
  ],
} as const;

describe("a sheet's summaries", () => {
  it("groups rows in the order they first appear and totals each value as a totals row does", () => {
    const sheet = plans({ summaries: [bySum] });
    const [table] = spreadsheetSummaryTables(sheet);
    expect(table).toMatchObject({
      summaryId: "by-team",
      title: "Cost, Hours, and Plan by Team",
      columns: ["Team", "Total of Cost", "Average of Hours", "Count of Plan"],
      groupColumns: 1,
      rows: [
        ["North", 180, 3.5, 2],
        ["South", 190, 4, 2],
        [SPREADSHEET_SUMMARY_BLANK, 40, null, 1],
      ],
      total: [SPREADSHEET_SUMMARY_ALL_ROWS, 410, 3.75, 5],
    });
    // A value keeps its column's format; a count reads as a plain number.
    expect(table?.formats.map((format) => format.type)).toEqual([
      "text",
      "currency",
      "number",
      "number",
    ]);
  });

  it("groups by two columns and keeps the title the summary names", () => {
    const sheet = plans({
      summaries: [
        {
          summaryId: "by-team-plan",
          title: "Seats by team and plan",
          groupBy: ["team", "plan"],
          values: [{ columnId: "cost", total: "sum" }],
        },
      ],
    });
    const [summary] = sheet.summaries ?? [];
    const table = summary === undefined ? undefined : spreadsheetSummaryTable(sheet, summary);
    expect(table).toMatchObject({
      title: "Seats by team and plan",
      columns: ["Team", "Plan", "Total of Cost"],
      groupColumns: 2,
      // The first column's groups in the order their first row has, each
      // with its own second-column groups in turn, and a blank last.
      rows: [
        ["North", "Pro", 120],
        ["North", "Team", 60],
        ["South", "Team", 80],
        ["South", "Pro", 110],
        [SPREADSHEET_SUMMARY_BLANK, "Pro", 40],
      ],
      total: [SPREADSHEET_SUMMARY_ALL_ROWS, null, 410],
    });
  });

  it("puts a blank second-column group last within its first-column group", () => {
    const sheet = plans({
      summaries: [
        {
          summaryId: "by-plan-team",
          groupBy: ["plan", "team"],
          values: [{ columnId: "cost", total: "sum" }],
        },
      ],
    });
    const [table] = spreadsheetSummaryTables(sheet);
    expect(table?.rows.map((row) => [row[0], row[1]])).toEqual([
      ["Pro", "North"],
      ["Pro", "South"],
      ["Pro", SPREADSHEET_SUMMARY_BLANK],
      ["Team", "South"],
      ["Team", "North"],
    ]);
  });

  it("ends a computed title or heading longer than a label may be in an ellipsis", () => {
    const wide = plans({
      columns: [
        { id: "team", label: "Team", type: "text" },
        { id: "plan", label: "Plan", type: "text" },
        { id: "cost", label: "Cost", type: "currency", currencyCode: "USD" },
        { id: "hours", label: "x".repeat(510), type: "number" },
      ],
      summaries: [
        {
          summaryId: "long",
          groupBy: ["team"],
          values: [{ columnId: "hours", total: "average" }],
        },
      ],
    });
    const [table] = spreadsheetSummaryTables(wide);
    const heading = table?.columns[1] ?? "";
    expect([...heading]).toHaveLength(SPREADSHEET_SUMMARY_LABEL_MAX);
    expect(heading.startsWith("Average of xxx")).toBe(true);
    expect(heading.endsWith("x\u2026")).toBe(true);
    expect([...(table?.title ?? "")]).toHaveLength(SPREADSHEET_SUMMARY_LABEL_MAX);
    expect(table?.title.endsWith("\u2026")).toBe(true);
  });

  it("draws nothing for a summary that reads a column the sheet no longer holds", () => {
    const gone = {
      summaryId: "gone",
      groupBy: ["region"],
      values: [{ columnId: "cost", total: "sum" }],
    } as unknown as CanvasSpreadsheetSummary;
    expect(spreadsheetSummaryTable(plans(), gone)).toBeUndefined();
  });

  it("reads a summary a share carries as the table the host computed, without computing it again", () => {
    const shared = {
      ...plans(),
      summaries: [
        {
          summaryId: "by-team-plan",
          title: "Seats by team and plan",
          columns: ["Team", "Plan", "Total of Cost"],
          rows: [
            ["North", "Pro", 120],
            ["South", "Team", 80],
          ],
          total: [SPREADSHEET_SUMMARY_ALL_ROWS, null, 200],
        },
      ],
    };
    const [table] = spreadsheetSummaryTables(shared);
    expect(table).toMatchObject({
      summaryId: "by-team-plan",
      title: "Seats by team and plan",
      groupColumns: 2,
      rows: [
        ["North", "Pro", 120],
        ["South", "Team", 80],
      ],
      total: [SPREADSHEET_SUMMARY_ALL_ROWS, null, 200],
    });
    expect(table?.formats.map((format) => format.type)).toEqual(["text", "text", "number"]);
  });

  it("summarizes a selection by its first column, totalling numbers and counting the rest", () => {
    const sheet = plans();
    expect(
      spreadsheetSelectionSummary({
        sheet,
        range: { top: 0, bottom: 1, left: 0, right: 3 },
        summaryId: "made",
      }),
    ).toEqual({
      kind: "summary",
      summary: {
        summaryId: "made",
        groupBy: ["team"],
        values: [
          { columnId: "plan", total: "count" },
          { columnId: "cost", total: "sum" },
          { columnId: "hours", total: "sum" },
        ],
      },
    });
    // One column counts its own rows.
    expect(
      spreadsheetSelectionSummary({
        sheet,
        range: { top: 0, bottom: 0, left: 1, right: 1 },
        summaryId: "made",
      }),
    ).toMatchObject({
      kind: "summary",
      summary: { values: [{ columnId: "plan", total: "count" }] },
    });
    const full = plans({
      summaries: ["a", "b", "c", "d"].map((id) => ({ ...bySum, summaryId: id })),
    });
    expect(
      spreadsheetSelectionSummary({
        sheet: full,
        range: { top: 0, bottom: 0, left: 0, right: 2 },
        summaryId: "made",
      }),
    ).toEqual({ kind: "refused", reason: "A sheet holds at most 4 summaries." });
  });
});

describe("a sheet's sorted and filtered view", () => {
  it("shows the stored rows when the view neither sorts nor filters", () => {
    expect(spreadsheetViewRows(plans(), {})).toBeUndefined();
    expect(spreadsheetViewRows(plans(), { query: "  " })).toBeUndefined();
  });

  it("sorts by a column's values with blanks last in either direction", () => {
    const sheet = plans();
    expect(
      spreadsheetViewRows(sheet, { sort: { columnId: "cost", direction: "ascending" } }),
    ).toEqual([3, 2, 1, 4, 0]);
    expect(
      spreadsheetViewRows(sheet, { sort: { columnId: "cost", direction: "descending" } }),
    ).toEqual([0, 4, 1, 2, 3]);
    expect(
      spreadsheetViewRows(sheet, { sort: { columnId: "hours", direction: "ascending" } }),
    ).toEqual([1, 2, 0, 4, 3]);
    expect(
      spreadsheetViewRows(sheet, { sort: { columnId: "hours", direction: "descending" } }),
    ).toEqual([4, 0, 2, 1, 3]);
    // Text sorts ignoring case, and a tie keeps the stored order.
    expect(
      spreadsheetViewRows(sheet, { sort: { columnId: "team", direction: "ascending" } }),
    ).toEqual([0, 2, 1, 4, 3]);
  });

  it("filters rows that read the text in any cell, then sorts them, with frozen rows first", () => {
    const sheet = plans();
    expect(spreadsheetViewRows(sheet, { query: "south" })).toEqual([1, 4]);
    expect(
      spreadsheetViewRows(sheet, {
        query: "PRO",
        sort: { columnId: "cost", direction: "descending" },
      }),
    ).toEqual([0, 4, 3]);
    expect(
      spreadsheetViewRows(plans({ frozenRows: 1 }), {
        sort: { columnId: "cost", direction: "ascending" },
      }),
    ).toEqual([0, 3, 2, 1, 4]);
    // A sort on a column the sheet no longer holds is no sort.
    expect(
      spreadsheetViewRows(sheet, { sort: { columnId: "region", direction: "ascending" } }),
    ).toBeUndefined();
  });
});
