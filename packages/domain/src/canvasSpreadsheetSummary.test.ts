import { describe, expect, it } from "vitest";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasSpreadsheetBlock,
  type CanvasScalar,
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

  /** A sheet typed into a blank grid, whose columns have only their letters. */
  function typed(
    cells: ReadonlyArray<ReadonlyArray<CanvasScalar | { readonly formula: string }>>,
    extra: Readonly<Record<string, unknown>> = {},
  ): CanvasSpreadsheetSheet {
    const block = decodeCanvasSpreadsheetBlock({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: "typed",
      kind: "spreadsheet",
      title: "Untitled sheet",
      sheets: [
        {
          sheetId: "sheet",
          name: "Sheet 1",
          columns: ["A", "B", "C", "D"].map((label) => ({
            id: `col-${label.toLowerCase()}`,
            label,
            type: "text",
          })),
          rows: cells.map((row, index) => ({
            id: `r${String(index)}`,
            cells: [0, 1, 2, 3].map((col) => row[col] ?? null),
          })),
          ...extra,
        },
      ],
    });
    return evaluateCanvasSpreadsheet(block).sheets[0];
  }

  /** What Summarize draws for a sheet with only its first cell chosen. */
  function summarized(sheet: CanvasSpreadsheetSheet) {
    const made = spreadsheetSelectionSummary({
      sheet,
      range: { top: 0, bottom: 0, left: 0, right: 0 },
      summaryId: "made",
    });
    return made.kind === "summary" ? spreadsheetSummaryTable(sheet, made.summary) : undefined;
  }

  it("names the columns by a heading row typed into the grid and leaves empty and total rows out", () => {
    const sheet = typed([
      ["Month", "Revenue", "Costs"],
      ["July", 1320, 990],
      ["August", 1355, 1012],
      [null, { formula: "=SUM(B2:B3)" }, { formula: "=C2/0" }],
      [],
      [],
    ]);
    const table = summarized(sheet);
    expect(table).toMatchObject({
      title: "Revenue and Costs by Month",
      columns: ["Month", "Total of Revenue", "Total of Costs"],
      rows: [
        ["July", 1320, 990],
        ["August", 1355, 1012],
      ],
      total: [SPREADSHEET_SUMMARY_ALL_ROWS, 2675, 2002],
    });
    expect(table?.formats.map((format) => format.type)).toEqual(["text", "number", "number"]);
  });

  it.each(["=B2*(B2/B1)", "=AVERAGE(B1:B2)", "=SUM(B1:B2)*1.1"])(
    "keeps a month worked out from the ones above it: %s",
    (formula) => {
      const table = summarized(
        typed([
          ["January", 100],
          ["February", 110],
          ["March", { formula }],
        ]),
      );
      expect(table?.rows.map((row) => row[0])).toEqual(["January", "February", "March"]);
      expect(table?.total[1]).toBeGreaterThan(300);
    },
  );

  it.each(["=SUM(B1:B2)", "=B1+B2", "=SUBTOTAL(9,B1:B2)"])(
    "leaves out a row that only adds up the ones above it: %s",
    (formula) => {
      const table = summarized(
        typed([
          ["January", 100],
          ["February", 110],
          ["Total", { formula }],
        ]),
      );
      expect(table?.rows.map((row) => row[0])).toEqual(["January", "February"]);
      expect(table?.total[1]).toBe(210);
    },
  );

  it("totals figures written as text with spaces, commas, and a currency", () => {
    const amounts = (...written: ReadonlyArray<string>) =>
      summarized(typed([["Item", "Amount"], ...written.map((text) => ["Rent", text])]));
    expect(amounts("1,320", "$990.50", "(10)")?.total[1]).toBe(2300.5);
    expect(amounts("1 320", "1\u00a0000 kr", "kr 990,-")?.total[1]).toBe(3310);
    // A decimal comma in the column reads every figure that way.
    expect(amounts("1.320,50", "12,5", "1,125")?.total[1]).toBe(1334.125);
    // Two currencies, or a word among the figures, are counted.
    expect(amounts("$10", "\u20ac20")?.columns[1]).toBe("Count of Amount");
    expect(amounts("10", "about 20")?.total).toEqual([SPREADSHEET_SUMMARY_ALL_ROWS, 2]);
  });

  it("keeps a first row that is data", () => {
    expect(
      summarized(
        typed([
          ["July", 1320],
          ["August", 1355],
        ]),
      )?.rows,
    ).toEqual([
      ["July", 1320],
      ["August", 1355],
    ]);
    // Words alone do not show which row is the heading, unless it is frozen.
    const words = [
      ["Name", "Place"],
      ["Ada", "Oslo"],
    ];
    expect(summarized(typed(words))?.columns).toEqual(["A", "Count of B"]);
    expect(summarized(typed(words, { frozenRows: 1 }))?.columns).toEqual([
      "Name",
      "Count of Place",
    ]);
    // Columns a person named keep their names, whatever the first row reads.
    expect(summarized(plans())?.rows).toHaveLength(3);
  });

  it("refuses an empty sheet with what to do", () => {
    expect(
      spreadsheetSelectionSummary({
        sheet: typed([[], []]),
        range: { top: 0, bottom: 0, left: 0, right: 0 },
        summaryId: "made",
      }),
    ).toEqual({
      kind: "refused",
      reason: "Fill in some rows first, then choose Summarize.",
    });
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
    // Several cells of one column count its own rows.
    expect(
      spreadsheetSelectionSummary({
        sheet,
        range: { top: 0, bottom: 2, left: 1, right: 1 },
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
