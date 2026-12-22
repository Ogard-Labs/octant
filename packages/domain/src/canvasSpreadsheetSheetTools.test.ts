import { describe, expect, it } from "vitest";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasSpreadsheetBlock,
  type CanvasSpreadsheetSheet,
} from "@octant/contracts/canvas";
import { evaluateCanvasSpreadsheet, fillSpreadsheetFormula } from "./canvasSpreadsheetFormula";
import {
  canvasChartableSheets,
  canvasSheetChecks,
  spreadsheetCellFormatAt,
  withSpreadsheetCellFormat,
  clearSpreadsheetRange,
  fillSpreadsheetRange,
  spreadsheetCellValidation,
  spreadsheetDataBars,
  spreadsheetRangeAddress,
  spreadsheetRangeBetween,
  spreadsheetRangeText,
  spreadsheetSelectionChart,
  spreadsheetSheetTotals,
  spreadsheetValidationMessage,
} from "./canvasSpreadsheetSheetTools";

function budget(shareLabel = "Share") {
  return evaluateCanvasSpreadsheet(
    decodeCanvasSpreadsheetBlock({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: "budget",
      kind: "spreadsheet",
      title: "Budget",
      sheets: [
        {
          sheetId: "plan",
          name: "Plan",
          columns: [
            { id: "item", label: "Item", type: "text" },
            {
              id: "team",
              label: "Team",
              type: "text",
              validation: { kind: "list", values: ["Design", "Build"] },
            },
            {
              id: "cost",
              label: "Cost",
              type: "number",
              total: "sum",
              validation: { kind: "range", minimum: 0, maximum: 500 },
            },
            { id: "share", label: shareLabel, type: "percent", total: "average" },
          ],
          rows: [
            { id: "r1", cells: ["Sketches", "Design", 120, { formula: "=C1/SUM($C$1:$C$3)" }] },
            { id: "r2", cells: ["Prototype", "Build", 600, { formula: "=C2/SUM($C$1:$C$3)" }] },
            { id: "r3", cells: ["Review", "Ops", -20, { formula: "=C3/0" }] },
          ],
          banded: true,
          dataBars: [{ ruleId: "costs", range: "C1:C3" }],
        },
      ],
    }),
  );
}

function plan(): CanvasSpreadsheetSheet {
  const sheet = budget().sheets[0];
  if (sheet === undefined) throw new Error("the budget has a sheet");
  return sheet;
}

describe("ranges", () => {
  it("spans two corners in either order and writes the address", () => {
    const range = spreadsheetRangeBetween({ row: 3, col: 2 }, { row: 1, col: 0 });
    expect(range).toEqual({ top: 1, left: 0, bottom: 3, right: 2 });
    expect(spreadsheetRangeAddress(range)).toBe("A2:C4");
    expect(spreadsheetRangeAddress({ top: 0, left: 1, bottom: 0, right: 1 })).toBe("B1");
  });

  it("copies a range as tab-separated values, formulas as their results", () => {
    expect(spreadsheetRangeText(plan(), { top: 0, left: 0, bottom: 1, right: 2 })).toBe(
      "Sketches\tDesign\t120\nPrototype\tBuild\t600",
    );
  });

  it("marks text a spreadsheet would read as a formula, and leaves numbers alone", () => {
    const sheet: CanvasSpreadsheetSheet = {
      ...plan(),
      rows: [
        {
          id: "r1" as CanvasSpreadsheetSheet["rows"][number]["id"],
          cells: [
            '=HYPERLINK("https://example.com")',
            "+1 555",
            "-x",
            "@SUM(A1)",
            "\t=cmd",
            -5,
            "-5",
            { formula: '="=" & "cmd"', cached: "=cmd" },
            "'90s",
          ],
        },
      ],
    };
    expect(spreadsheetRangeText(sheet, { top: 0, left: 0, bottom: 0, right: 8 })).toBe(
      [
        `'=HYPERLINK("https://example.com")`,
        "'+1 555",
        "'-x",
        "'@SUM(A1)",
        " =cmd",
        "-5",
        "-5",
        "'=cmd",
        "''90s",
      ].join("\t"),
    );
  });

  it("clears a range and nothing around it", () => {
    const cleared = clearSpreadsheetRange(plan(), { top: 1, left: 1, bottom: 2, right: 2 });
    expect(cleared.rows.map((row) => row.cells.slice(0, 3))).toEqual([
      ["Sketches", "Design", 120],
      ["Prototype", null, null],
      ["Review", null, null],
    ]);
  });
});

describe("fill", () => {
  it("moves a formula's relative references and keeps fixed ones", () => {
    expect(fillSpreadsheetFormula("=A1+$B$1+C$2+$D3", 2, 1)).toBe("=B3+$B$1+D$2+$D5");
    expect(fillSpreadsheetFormula("=SUM(A1:A3)", 1, 0)).toBe("=SUM(A2:A4)");
    expect(fillSpreadsheetFormula('="A1"&A1', 1, 0)).toBe('="A1"&A2');
    expect(fillSpreadsheetFormula("=A2", -2, 0)).toBe("=#REF!");
    expect(fillSpreadsheetFormula("=LOG10(A1)", 1, 0)).toBe("=LOG10(A2)");
  });

  it("continues a series down and repeats anything else, moving formulas as it copies", () => {
    const sheet = decodeCanvasSpreadsheetBlock({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: "fill",
      kind: "spreadsheet",
      title: "Fill",
      sheets: [
        {
          sheetId: "s",
          name: "S",
          columns: [
            { id: "a", label: "Step", type: "number" },
            { id: "b", label: "Label", type: "text" },
            { id: "c", label: "Double", type: "number" },
          ],
          rows: [
            { id: "r1", cells: [1, "odd", { formula: "=A1*2" }] },
            { id: "r2", cells: [3, "even", { formula: "=A2*2" }] },
            { id: "r3", cells: [null, null, null] },
            { id: "r4", cells: [null, null, null] },
            { id: "r5", cells: [null, null, null] },
          ],
        },
      ],
    }).sheets[0];
    if (sheet === undefined) throw new Error("the sheet decodes");
    const filled = fillSpreadsheetRange(
      sheet,
      { top: 0, left: 0, bottom: 1, right: 2 },
      { top: 0, left: 0, bottom: 4, right: 2 },
    );
    expect(filled.rows.map((row) => row.cells)).toEqual([
      [1, "odd", { formula: "=A1*2" }],
      [3, "even", { formula: "=A2*2" }],
      [5, "odd", { formula: "=A3*2" }],
      [7, "even", { formula: "=A4*2" }],
      [9, "odd", { formula: "=A5*2" }],
    ]);
  });

  it("fills across, moving formulas by columns", () => {
    const sheet = decodeCanvasSpreadsheetBlock({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: "across",
      kind: "spreadsheet",
      title: "Across",
      sheets: [
        {
          sheetId: "s",
          name: "S",
          columns: [
            { id: "a", label: "Jan", type: "number" },
            { id: "b", label: "Feb", type: "number" },
            { id: "c", label: "Mar", type: "number" },
          ],
          rows: [
            { id: "r1", cells: [10, null, null] },
            { id: "r2", cells: [{ formula: "=A1*2" }, null, null] },
          ],
        },
      ],
    }).sheets[0];
    if (sheet === undefined) throw new Error("the sheet decodes");
    const filled = fillSpreadsheetRange(
      sheet,
      { top: 0, left: 0, bottom: 1, right: 0 },
      { top: 0, left: 0, bottom: 1, right: 2 },
    );
    expect(filled.rows.map((row) => row.cells)).toEqual([
      [10, 10, 10],
      [{ formula: "=A1*2" }, { formula: "=B1*2" }, { formula: "=C1*2" }],
    ]);
  });

  it("changes nothing when the target does not reach past the selection", () => {
    const sheet = plan();
    expect(
      fillSpreadsheetRange(
        sheet,
        { top: 0, left: 0, bottom: 1, right: 1 },
        { top: 0, left: 0, bottom: 1, right: 1 },
      ),
    ).toBe(sheet);
  });
});

describe("validation", () => {
  it("marks a value outside its column's list or range, and passes an empty cell", () => {
    const list = { kind: "list", values: ["Design", "Build"] } as const;
    expect(spreadsheetCellValidation("Design", list)).toEqual({ kind: "valid" });
    expect(spreadsheetCellValidation(null, list)).toEqual({ kind: "valid" });
    const unlisted = spreadsheetCellValidation("Ops", list);
    expect(unlisted.kind).toBe("not-listed");
    expect(spreadsheetValidationMessage(unlisted)).toBe("Not in the list: Design, Build");

    const range = { kind: "range", minimum: 0, maximum: 500 } as const;
    expect(spreadsheetCellValidation(120, range)).toEqual({ kind: "valid" });
    expect(spreadsheetValidationMessage(spreadsheetCellValidation(600, range))).toBe(
      "Outside 0 to 500",
    );
    expect(spreadsheetValidationMessage(spreadsheetCellValidation("many", range))).toBe(
      "Outside 0 to 500",
    );
    expect(
      spreadsheetValidationMessage(spreadsheetCellValidation(-1, { kind: "range", minimum: 0 })),
    ).toBe("Below 0");
  });
});

describe("totals and data bars", () => {
  it("totals the columns that name a total over their values", () => {
    const totals = spreadsheetSheetTotals(plan());
    expect(totals?.slice(0, 3)).toEqual([undefined, undefined, 700]);
    // An erring formula holds no number, so the average reads the two that do.
    expect(totals?.[3]).toBeCloseTo((120 / 700 + 600 / 700) / 2, 10);
    const untotalled = plan().columns.map(({ total: _total, ...column }) => column);
    const [first, ...rest] = untotalled;
    if (first === undefined) throw new Error("the plan has columns");
    expect(spreadsheetSheetTotals({ ...plan(), columns: [first, ...rest] })).toBeUndefined();
  });

  it("draws bars on one scale from zero, a negative value running the other way", () => {
    const bars = spreadsheetDataBars(plan());
    const scale = 600 - -20;
    expect(bars.get("0:2")).toEqual({ start: 20 / scale, end: 140 / scale, negative: false });
    expect(bars.get("1:2")).toEqual({ start: 20 / scale, end: 1, negative: false });
    expect(bars.get("2:2")).toEqual({ start: 0, end: 20 / scale, negative: true });
    expect(bars.has("0:3")).toBe(false);
  });
});

describe("checks", () => {
  it("counts formula errors with their cells, and names a column without a header", () => {
    expect(canvasSheetChecks([budget("D")])).toEqual([
      {
        kind: "sheet-formula-errors",
        blockId: "budget",
        sheet: "Plan",
        count: 1,
        cells: [{ cell: "D3", error: "#DIV/0!" }],
      },
      { kind: "sheet-column-without-header", blockId: "budget", sheet: "Plan", column: "D" },
    ]);
  });
});

describe("chart from a selection", () => {
  it("binds the first column as categories and each column after it as a series", () => {
    const block = budget();
    const made = spreadsheetSelectionChart({
      block,
      sheet: plan(),
      range: { top: 0, left: 0, bottom: 2, right: 0 },
      chartBlockId: "chart-1",
    });
    expect(made).toEqual({
      kind: "refused",
      reason: "Select the labels and the numbers beside them.",
    });

    // The second column holds team names, so the range has no numbers to chart.
    const chart = spreadsheetSelectionChart({
      block,
      sheet: plan(),
      range: { top: 0, left: 0, bottom: 2, right: 2 },
      chartBlockId: "chart-1",
    });
    expect(chart).toEqual({
      kind: "refused",
      reason: "Every column after the first must hold numbers, currency, or percentages.",
    });

    const costs = spreadsheetSelectionChart({
      block,
      sheet: plan(),
      range: { top: 0, left: 1, bottom: 1, right: 2 },
      chartBlockId: "chart-1",
    });
    if (costs.kind !== "chart") throw new Error(costs.reason);
    expect(costs.chart).toMatchObject({
      blockId: "chart-1",
      kind: "chart",
      chartType: "bar",
      subtitle: "Cost by Team",
      series: [],
      sourceSheet: {
        blockId: "budget",
        sheetId: "plan",
        categoryRange: "B1:B2",
        series: [{ label: "Cost", valueRange: "C1:C2" }],
      },
    });
    expect(costs.chart).not.toHaveProperty("title");
  });

  it("charts numbers typed into a new sheet's text columns, and still refuses words", () => {
    const typed = evaluateCanvasSpreadsheet(
      decodeCanvasSpreadsheetBlock({
        schemaVersion: CANVAS_SCHEMA_VERSION,
        blockId: "typed",
        kind: "spreadsheet",
        title: "Typed",
        sheets: [
          {
            sheetId: "s1",
            name: "Sheet 1",
            columns: [
              { id: "c1", label: "Item", type: "text" },
              { id: "c2", label: "Value", type: "text" },
              { id: "c3", label: "Note", type: "text" },
            ],
            rows: [
              { id: "r1", cells: ["North", 12, "fine"] },
              { id: "r2", cells: ["South", { formula: "=B1*2" }, null] },
              { id: "r3", cells: ["East", null, null] },
            ],
          },
        ],
      }),
    );
    const sheet = typed.sheets[0];
    if (sheet === undefined) throw new Error("the block has a sheet");
    const chart = (right: number, bottom = 2) =>
      spreadsheetSelectionChart({
        block: typed,
        sheet,
        range: { top: 0, left: 0, bottom, right },
        chartBlockId: "chart-typed",
      });
    expect(chart(1)).toMatchObject({
      kind: "chart",
      chart: { sourceSheet: { series: [{ label: "Value", valueRange: "B1:B3" }] } },
    });
    expect(chart(2)).toMatchObject({ kind: "refused" });
    // A column with nothing in the selected rows has no numbers to draw.
    const empty = spreadsheetSelectionChart({
      block: typed,
      sheet,
      range: { top: 2, left: 0, bottom: 2, right: 1 },
      chartBlockId: "chart-typed",
    });
    expect(empty).toMatchObject({ kind: "refused" });
  });

  it("refuses rows past the sheet's last row", () => {
    expect(
      spreadsheetSelectionChart({
        block: budget(),
        sheet: plan(),
        range: { top: 0, left: 2, bottom: 9, right: 3 },
        chartBlockId: "chart-1",
      }),
    ).toEqual({ kind: "refused", reason: "Select rows that hold values." });
  });
});

describe("sheets / may chart", () => {
  it("offers each sheet whose columns after the first hold numbers, named by its spreadsheet", () => {
    const costs = decodeCanvasSpreadsheetBlock({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: "costs",
      kind: "spreadsheet",
      title: "Costs",
      sheets: [
        {
          sheetId: "q1",
          name: "Q1",
          columns: [
            { id: "item", label: "Item", type: "text" },
            { id: "cost", label: "Cost", type: "number" },
          ],
          rows: [
            { id: "r1", cells: ["Sketches", 120] },
            { id: "r2", cells: ["Prototype", 300] },
          ],
        },
        {
          sheetId: "empty",
          name: "Empty",
          columns: [
            { id: "item", label: "Item", type: "text" },
            { id: "cost", label: "Cost", type: "number" },
          ],
          rows: [],
        },
      ],
    });
    const sheets = canvasChartableSheets([budget(), costs]);
    // The budget's second column holds team names, so only the costs sheet charts whole.
    expect(sheets.map(({ id, label }) => ({ id, label }))).toEqual([
      { id: "costs/q1", label: "Q1 in Costs" },
    ]);
    const chart = sheets[0]?.chart("chart-1");
    expect(chart?.blockId).toBe("chart-1");
    expect(chart?.sourceSheet).toMatchObject({
      blockId: "costs",
      sheetId: "q1",
      categoryRange: "A1:A2",
      series: [{ label: "Cost", valueRange: "B1:B2" }],
    });
  });
});

describe("cell formats", () => {
  it("lays a later format over an earlier one and cuts the cells it takes out of it", () => {
    const sheet = plan();
    const first = withSpreadsheetCellFormat(
      sheet,
      { top: 0, left: 2, bottom: 2, right: 2 },
      { format: "currency", currencyCode: "NOK" },
    );
    if (first.kind !== "sheet") throw new Error("the first format fits");
    expect(first.sheet.cellFormats).toEqual([
      { range: "C1:C3", format: "currency", currencyCode: "NOK" },
    ]);
    const second = withSpreadsheetCellFormat(
      first.sheet,
      { top: 1, left: 2, bottom: 1, right: 3 },
      { format: "percent", currencyCode: "EUR" },
    );
    if (second.kind !== "sheet") throw new Error("the second format fits");
    // The middle row of the first range goes to the second; a currency code
    // stays only on a currency.
    expect(second.sheet.cellFormats).toEqual([
      { range: "C1", format: "currency", currencyCode: "NOK" },
      { range: "C3", format: "currency", currencyCode: "NOK" },
      { range: "C2:D2", format: "percent" },
    ]);
    expect(spreadsheetCellFormatAt(second.sheet, 1, 2)?.format).toBe("percent");
    expect(spreadsheetCellFormatAt(second.sheet, 2, 2)?.format).toBe("currency");
    expect(spreadsheetCellFormatAt(second.sheet, 0, 0)).toBeUndefined();

    // Back to the column's format: the range leaves every format it covered.
    const cleared = withSpreadsheetCellFormat(
      second.sheet,
      { top: 0, left: 0, bottom: 2, right: 3 },
      undefined,
    );
    if (cleared.kind !== "sheet") throw new Error("clearing always fits");
    expect(cleared.sheet).not.toHaveProperty("cellFormats");
  });

  it("refuses a format that would take the sheet past 32 ranges", () => {
    let sheet = plan();
    for (let row = 0; row < 32; row += 1) {
      const next = withSpreadsheetCellFormat(
        sheet,
        { top: row, left: 0, bottom: row, right: 0 },
        { format: row % 2 === 0 ? "number" : "compact" },
      );
      if (next.kind !== "sheet") throw new Error("32 ranges fit");
      sheet = next.sheet;
    }
    expect(
      withSpreadsheetCellFormat(
        sheet,
        { top: 40, left: 1, bottom: 40, right: 1 },
        { format: "bytes" },
      ),
    ).toEqual({
      kind: "refused",
      reason: "A sheet holds at most 32 formatted ranges. Format whole columns instead.",
    });
  });
});
