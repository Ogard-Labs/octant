import { describe, expect, it } from "vitest";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasBlock,
  decodeCanvasSpreadsheetBlock,
  decodeCanvasSpreadsheetToolEdit,
} from "@octant/contracts/canvas";
import {
  applyCanvasSpreadsheetEdits,
  deleteSpreadsheetRowInBlock,
  evaluateCanvasSpreadsheet,
  evaluateSpreadsheetConditionalFormat,
  isValidSpreadsheetFormulaSyntax,
  renameSpreadsheetSheetInBlock,
  resolveCanvasChartFromSpreadsheet,
  spreadsheetCellDisplayValue,
  spreadsheetNamedRanges,
} from "./canvasSpreadsheetFormula";

function sampleWorkbook() {
  return decodeCanvasSpreadsheetBlock({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    blockId: "sheet-main",
    kind: "spreadsheet",
    title: "Q4 Forecast",
    sheets: [
      {
        sheetId: "summary",
        name: "Summary",
        columns: [
          { id: "c1", label: "Region", type: "text" },
          { id: "c2", label: "Revenue", type: "currency", currencyCode: "USD" },
          { id: "c3", label: "Margin", type: "number" },
        ],
        rows: [
          { id: "r1", cells: ["North", 100, { formula: "=B1*Rates!B1" }] },
          { id: "r2", cells: ["South", 250, { formula: "=B2*Rates!B1" }] },
          {
            id: "r3",
            cells: ["Total", { formula: "=SUM(B1:B2)" }, { formula: "=ROUND(AVERAGE(C1:C2), 1)" }],
          },
          {
            id: "r4",
            cells: [
              "Lookup",
              { formula: '=XLOOKUP("South", A1:A2, B1:B2, 0)' },
              { formula: '=IF(B3>300, "Target", "Below")' },
            ],
          },
          {
            id: "r5",
            cells: [
              "Cond",
              { formula: '=SUMIF(B1:B2, ">150")' },
              { formula: '=COUNTIF(B1:B2, ">=100")' },
            ],
          },
          {
            id: "r6",
            cells: [
              "Text",
              { formula: '=CONCAT(LEFT(TRIM("  Alpha  "), 3), "-", LEN("ok"))' },
              { formula: "=IFERROR(1/0, 42)" },
            ],
          },
        ],
        conditionalFormats: [
          {
            ruleId: "cf1",
            range: "B1:B3",
            predicate: "gte",
            value: 250,
            tone: "success",
            badge: "High",
          },
          {
            ruleId: "cf2",
            range: "B1:B3",
            predicate: "lt",
            value: 150,
            tone: "warning",
            badge: "Low",
          },
        ],
      },
      {
        sheetId: "rates",
        name: "Rates",
        columns: [
          { id: "rc1", label: "Name", type: "text" },
          { id: "rc2", label: "Value", type: "number" },
        ],
        rows: [{ id: "rr1", cells: ["Default", 0.4] }],
      },
    ],
  });
}

describe("canvasSpreadsheetFormula", () => {
  it("evaluates cross-sheet references, aggregations, lookups, text helpers, and error trapping deterministically", () => {
    const evaluated = evaluateCanvasSpreadsheet(sampleWorkbook());
    const summary = evaluated.sheets[0];
    if (summary === undefined) throw new Error("expected summary sheet");
    expect(spreadsheetCellDisplayValue(summary.rows[0]?.cells[2])).toBe(40);
    expect(spreadsheetCellDisplayValue(summary.rows[1]?.cells[2])).toBe(100);
    expect(spreadsheetCellDisplayValue(summary.rows[2]?.cells[1])).toBe(350);
    expect(spreadsheetCellDisplayValue(summary.rows[2]?.cells[2])).toBe(70);
    expect(spreadsheetCellDisplayValue(summary.rows[3]?.cells[1])).toBe(250);
    expect(spreadsheetCellDisplayValue(summary.rows[3]?.cells[2])).toBe("Target");
    expect(spreadsheetCellDisplayValue(summary.rows[4]?.cells[1])).toBe(250);
    expect(spreadsheetCellDisplayValue(summary.rows[4]?.cells[2])).toBe(2);
    expect(spreadsheetCellDisplayValue(summary.rows[5]?.cells[1])).toBe("Alp-2");
    expect(spreadsheetCellDisplayValue(summary.rows[5]?.cells[2])).toBe(42);
  });

  it("reports explicit #CYCLE!, #DIV/0!, #NAME?, and #REF! errors without throwing", () => {
    const block = decodeCanvasSpreadsheetBlock({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: "errors",
      kind: "spreadsheet",
      title: "Error cases",
      sheets: [
        {
          sheetId: "s1",
          name: "Errors",
          columns: [{ id: "c1", label: "Formula", type: "text" }],
          rows: [
            { id: "r1", cells: [{ formula: "=A2+1" }] },
            { id: "r2", cells: [{ formula: "=A1+1" }] },
            { id: "r3", cells: [{ formula: "=10/0" }] },
            { id: "r4", cells: [{ formula: "=EVAL(1)" }] },
            { id: "r5", cells: [{ formula: "=MissingSheet!A1" }] },
          ],
        },
      ],
    });
    const evaluated = evaluateCanvasSpreadsheet(block);
    const rows = evaluated.sheets[0]?.rows ?? [];
    expect(spreadsheetCellDisplayValue(rows[0]?.cells[0])).toBe("#CYCLE!");
    expect(spreadsheetCellDisplayValue(rows[1]?.cells[0])).toBe("#CYCLE!");
    expect(spreadsheetCellDisplayValue(rows[2]?.cells[0])).toBe("#DIV/0!");
    expect(spreadsheetCellDisplayValue(rows[3]?.cells[0])).toBe("#NAME?");
    expect(spreadsheetCellDisplayValue(rows[4]?.cells[0])).toBe("#REF!");
  });

  it("resolves spreadsheet-linked chart series and conditional formatting badges", () => {
    const workbook = sampleWorkbook();
    const chartBlock = decodeCanvasBlock({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: "rev-chart",
      kind: "chart",
      chartType: "bar",
      title: "Revenue by region",
      series: [],
      sourceSheet: {
        blockId: "sheet-main",
        sheetId: "summary",
        categoryRange: "A1:A2",
        series: [{ label: "Revenue", valueRange: "B1:B2" }],
      },
    });
    if (chartBlock.kind !== "chart") throw new Error("expected chart block");
    const resolved = resolveCanvasChartFromSpreadsheet(chartBlock, [workbook, chartBlock]);
    expect(resolved.series[0]?.points).toEqual([
      { x: "North", y: 100 },
      { x: "South", y: 250 },
    ]);

    const rules = workbook.sheets[0]?.conditionalFormats;
    expect(evaluateSpreadsheetConditionalFormat(300, 1, 1, rules)).toEqual({
      tone: "success",
      badge: "High",
    });
    expect(evaluateSpreadsheetConditionalFormat(100, 1, 0, rules)).toEqual({
      tone: "warning",
      badge: "Low",
    });
  });

  it("applies targeted spreadsheet edits and recalculates dependent formulas", () => {
    const edited = applyCanvasSpreadsheetEdits(sampleWorkbook(), [
      { op: "set-cell", sheetId: "summary", cell: "B1", value: 200 },
    ]);
    expect(edited.ok).toBe(true);
    if (!edited.ok) return;
    expect(spreadsheetCellDisplayValue(edited.block.sheets[0]?.rows[2]?.cells[1])).toBe(450);
  });

  it("changes a sheet's tools, a column's rules, and the block's names in place, and clears with null", () => {
    const edited = applyCanvasSpreadsheetEdits(
      sampleWorkbook(),
      [
        {
          op: "set-sheet-tools",
          sheetId: "summary",
          banded: true,
          cellFormats: [{ range: "C1:C2", format: "percent" }],
          conditionalFormats: null,
        },
        {
          op: "set-column",
          sheetId: "summary",
          columnId: "c2",
          currencyCode: "NOK",
          total: "sum",
          validation: { kind: "range", minimum: 0 },
        },
        { op: "set-names", names: [{ name: "Revenue", sheetId: "summary", range: "B1:B2" }] },
      ].map((op) => decodeCanvasSpreadsheetToolEdit(op)),
    );
    expect(edited.ok).toBe(true);
    if (!edited.ok) return;
    const [summary] = edited.block.sheets;
    expect(summary.banded).toBe(true);
    expect(summary.cellFormats).toEqual([{ range: "C1:C2", format: "percent" }]);
    expect(summary).not.toHaveProperty("conditionalFormats");
    expect(summary.columns[1]).toEqual({
      id: "c2",
      label: "Revenue",
      type: "currency",
      currencyCode: "NOK",
      total: "sum",
      validation: { kind: "range", minimum: 0 },
    });
    expect(edited.block.names).toEqual([{ name: "Revenue", sheetId: "summary", range: "B1:B2" }]);
    expect(spreadsheetCellDisplayValue(summary.rows[2]?.cells[1])).toBe(350);

    const cleared = applyCanvasSpreadsheetEdits(edited.block, [
      decodeCanvasSpreadsheetToolEdit({ op: "set-names", names: [] }),
      decodeCanvasSpreadsheetToolEdit({
        op: "set-column",
        sheetId: "summary",
        columnId: "c2",
        total: null,
      }),
    ]);
    expect(cleared.ok).toBe(true);
    if (!cleared.ok) return;
    expect(cleared.block).not.toHaveProperty("names");
    expect(cleared.block.sheets[0].columns[1]).not.toHaveProperty("total");

    const missing = applyCanvasSpreadsheetEdits(sampleWorkbook(), [
      decodeCanvasSpreadsheetToolEdit({
        op: "set-column",
        sheetId: "summary",
        columnId: "nope",
        total: "sum",
      }),
    ]);
    expect(missing).toEqual({
      ok: false,
      message: 'Column "nope" does not exist on sheet "Summary".',
    });
  });

  it("rejects out-of-bounds huge ranges like =SUM(A1:ZZZ99999) immediately without allocating", () => {
    const block = decodeCanvasSpreadsheetBlock({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: "huge-range",
      kind: "spreadsheet",
      title: "Huge range",
      sheets: [
        {
          sheetId: "s1",
          name: "Main",
          columns: [{ id: "c1", label: "Val", type: "number" }],
          rows: [{ id: "r1", cells: [{ formula: "=SUM(A1:ZZZ99999)" }] }],
        },
      ],
    });
    const evaluated = evaluateCanvasSpreadsheet(block);
    expect(spreadsheetCellDisplayValue(evaluated.sheets[0]?.rows[0]?.cells[0])).toBe("#REF!");
  });

  it("honors VLOOKUP approximate (TRUE/default) and exact (FALSE) match modes", () => {
    const block = decodeCanvasSpreadsheetBlock({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: "vlookup-modes",
      kind: "spreadsheet",
      title: "VLOOKUP modes",
      sheets: [
        {
          sheetId: "s1",
          name: "Tiers",
          columns: [
            { id: "c1", label: "Min", type: "number" },
            { id: "c2", label: "Rate", type: "number" },
            { id: "c3", label: "Result", type: "number" },
          ],
          rows: [
            { id: "r1", cells: [10, 100, { formula: "=VLOOKUP(15, A1:B2, 2, TRUE)" }] },
            { id: "r2", cells: [20, 200, { formula: "=VLOOKUP(15, A1:B2, 2)" }] },
            { id: "r3", cells: [30, 300, { formula: "=VLOOKUP(15, A1:B2, 2, FALSE)" }] },
            { id: "r4", cells: [40, 400, { formula: "=VLOOKUP(20, A1:B2, 2, FALSE)" }] },
          ],
        },
      ],
    });
    const evaluated = evaluateCanvasSpreadsheet(block);
    const rows = evaluated.sheets[0]?.rows ?? [];
    expect(spreadsheetCellDisplayValue(rows[0]?.cells[2])).toBe(100);
    expect(spreadsheetCellDisplayValue(rows[1]?.cells[2])).toBe(100);
    expect(spreadsheetCellDisplayValue(rows[2]?.cells[2])).toBe("#N/A");
    expect(spreadsheetCellDisplayValue(rows[3]?.cells[2])).toBe(200);
  });

  it("rewrites qualified workbook references when renaming a sheet while preserving string literals", () => {
    const renamed = renameSpreadsheetSheetInBlock(sampleWorkbook(), "rates", "Q4 Rates");
    const summary = renamed.sheets[0];
    expect(summary?.rows[0]?.cells[2]).toEqual({ formula: "=B1*'Q4 Rates'!B1", cached: 40 });

    const viaEdit = applyCanvasSpreadsheetEdits(renamed, [
      { op: "rename-sheet", sheetId: "rates", name: "FX" },
    ]);
    expect(viaEdit.ok).toBe(true);
    if (!viaEdit.ok) return;
    expect(viaEdit.block.sheets[0]?.rows[0]?.cells[2]).toEqual({
      formula: "=B1*FX!B1",
      cached: 40,
    });
  });

  it("rewrites cell and range references across sheets when deleting a row", () => {
    const block = decodeCanvasSpreadsheetBlock({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: "delete-row-refs",
      kind: "spreadsheet",
      title: "Delete row refs",
      sheets: [
        {
          sheetId: "data",
          name: "Data",
          columns: [
            { id: "c1", label: "Val", type: "number" },
            { id: "c2", label: "Ref", type: "number" },
          ],
          rows: [
            { id: "r1", cells: [10, null] },
            { id: "r2", cells: [20, { formula: "=A1" }] },
            { id: "r3", cells: [30, { formula: "=A2" }] },
            { id: "r4", cells: [40, { formula: "=SUM(A1:A3)" }] },
          ],
        },
        {
          sheetId: "summary",
          name: "Summary",
          columns: [{ id: "sc1", label: "Cross", type: "number" }],
          rows: [{ id: "sr1", cells: [{ formula: "=Data!A3" }] }],
        },
      ],
    });
    const afterDelete = deleteSpreadsheetRowInBlock(block, "data", 0);
    const dataRows = afterDelete.sheets[0]?.rows ?? [];
    expect(dataRows).toHaveLength(3);
    // Old row 2 referenced deleted row 1 -> #REF!
    expect(spreadsheetCellDisplayValue(dataRows[0]?.cells[1])).toBe("#REF!");
    // Old row 3 referenced surviving row 2 (20) -> shifted to =A1 -> still 20
    expect(dataRows[1]?.cells[1]).toEqual({ formula: "=A1", cached: 20 });
    // Old row 4 summed A1:A3 -> shifted to SUM(A1:A2) -> 20 + 30 = 50
    expect(dataRows[2]?.cells[1]).toEqual({ formula: "=SUM(A1:A2)", cached: 50 });
    // Cross-sheet ref Data!A3 (30) shifted to Data!A2 -> still 30
    expect(afterDelete.sheets[1]?.rows[0]?.cells[0]).toEqual({ formula: "=Data!A2", cached: 30 });
  });

  it("honors MATCH ascending (1/default), exact (0), and descending (-1) match modes", () => {
    const block = decodeCanvasSpreadsheetBlock({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: "match-modes",
      kind: "spreadsheet",
      title: "MATCH modes",
      sheets: [
        {
          sheetId: "s1",
          name: "Match",
          columns: [
            { id: "c1", label: "Asc", type: "number" },
            { id: "c2", label: "Desc", type: "number" },
            { id: "c3", label: "Out", type: "number" },
          ],
          rows: [
            { id: "r1", cells: [10, 30, { formula: "=MATCH(15, A1:A2, 1)" }] },
            { id: "r2", cells: [20, 20, { formula: "=MATCH(15, A1:A2)" }] },
            { id: "r3", cells: [30, 10, { formula: "=MATCH(15, A1:A2, 0)" }] },
            { id: "r4", cells: [40, 5, { formula: "=MATCH(25, B1:B3, -1)" }] },
          ],
        },
      ],
    });
    const evaluated = evaluateCanvasSpreadsheet(block);
    const rows = evaluated.sheets[0]?.rows ?? [];
    expect(spreadsheetCellDisplayValue(rows[0]?.cells[2])).toBe(1);
    expect(spreadsheetCellDisplayValue(rows[1]?.cells[2])).toBe(1);
    expect(spreadsheetCellDisplayValue(rows[2]?.cells[2])).toBe("#N/A");
    expect(spreadsheetCellDisplayValue(rows[3]?.cells[2])).toBe(1);
  });

  it("rejects out-of-bounds linked-chart ranges like A1:ZZZ99999 without allocating", () => {
    const workbook = sampleWorkbook();
    const chartBlock = decodeCanvasBlock({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: "huge-chart",
      kind: "chart",
      chartType: "bar",
      title: "Huge range chart",
      series: [],
      sourceSheet: {
        blockId: "sheet-main",
        sheetId: "summary",
        categoryRange: "A1:ZZZ99999",
        series: [{ label: "Bad", valueRange: "B1:ZZZ99999" }],
      },
    });
    if (chartBlock.kind !== "chart") throw new Error("expected chart block");
    const resolved = resolveCanvasChartFromSpreadsheet(chartBlock, [workbook, chartBlock]);
    expect(resolved.series).toEqual([]);
  });

  it("caps formula string concatenation in CONCAT and & before allocating oversized strings", () => {
    const rows: Array<{
      readonly id: string;
      readonly cells: ReadonlyArray<string | { readonly formula: string }>;
    }> = [{ id: "r1", cells: ["abcdefghij"] }];
    for (let r = 2; r <= 24; r += 1) {
      rows.push({
        id: `r${String(r)}`,
        cells: [
          {
            formula:
              r % 2 === 0
                ? `=CONCAT(A${String(r - 1)}, A${String(r - 1)})`
                : `=A${String(r - 1)}&A${String(r - 1)}`,
          },
        ],
      });
    }
    const block = decodeCanvasSpreadsheetBlock({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: "concat-bomb",
      kind: "spreadsheet",
      title: "Concat Bomb",
      sheets: [
        {
          sheetId: "s1",
          name: "Main",
          columns: [{ id: "c1", label: "Text", type: "text" }],
          rows,
        },
      ],
    });
    const evaluated = evaluateCanvasSpreadsheet(block);
    expect(spreadsheetCellDisplayValue(evaluated.sheets[0]?.rows[23]?.cells[0])).toBe("#VALUE!");
  });

  it("rounds negative and positive halfway values away from zero in ROUND", () => {
    const block = decodeCanvasSpreadsheetBlock({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: "round-half",
      kind: "spreadsheet",
      title: "Rounding",
      sheets: [
        {
          sheetId: "s1",
          name: "Main",
          columns: [{ id: "c1", label: "Result", type: "number" }],
          rows: [
            { id: "r1", cells: [{ formula: "=ROUND(-1.5, 0)" }] },
            { id: "r2", cells: [{ formula: "=ROUND(-2.675, 2)" }] },
            { id: "r3", cells: [{ formula: "=ROUND(2.675, 2)" }] },
            { id: "r4", cells: [{ formula: "=ROUND(1.5, 0)" }] },
            { id: "r5", cells: [{ formula: "=ROUND(-125, -1)" }] },
            { id: "r6", cells: [{ formula: "=ROUND(-0.4, 0)" }] },
          ],
        },
      ],
    });
    const evaluated = evaluateCanvasSpreadsheet(block);
    const values = (evaluated.sheets[0]?.rows ?? []).map((row) =>
      spreadsheetCellDisplayValue(row.cells[0]),
    );
    expect(values).toEqual([-2, -2.68, 2.68, 2, -130, 0]);
    expect(Object.is(values[5], -0)).toBe(false);
  });

  it("reads a number's exponent whatever its digits and sign", () => {
    const formulas = ["=1E17", "=2.5E-3", "=1e+2", "=3E9*2", "=1E05", "=1E0"];
    const block = decodeCanvasSpreadsheetBlock({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: "exponents",
      kind: "spreadsheet",
      title: "Exponents",
      sheets: [
        {
          sheetId: "s1",
          name: "Main",
          columns: [{ id: "c1", label: "Result", type: "number" }],
          rows: formulas.map((formula, index) => ({
            id: `r${String(index + 1)}`,
            cells: [{ formula }],
          })),
        },
      ],
    });
    const values = (evaluateCanvasSpreadsheet(block).sheets[0]?.rows ?? []).map((row) =>
      spreadsheetCellDisplayValue(row.cells[0]),
    );
    expect(values).toEqual([1e17, 0.0025, 100, 6e9, 1e5, 1]);
  });
});

describe("named ranges", () => {
  function namedBook() {
    return decodeCanvasSpreadsheetBlock({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: "named",
      kind: "spreadsheet",
      title: "Named",
      sheets: [
        {
          sheetId: "sales",
          name: "Sales",
          columns: [
            { id: "region", label: "Region", type: "text" },
            { id: "revenue", label: "Revenue", type: "number" },
          ],
          rows: [
            { id: "r1", cells: ["North", 100] },
            { id: "r2", cells: ["South", 250] },
            { id: "r3", cells: ["West", 50] },
          ],
        },
        {
          sheetId: "plan",
          name: "Plan",
          columns: [
            { id: "item", label: "Item", type: "text" },
            { id: "value", label: "Value", type: "number" },
          ],
          rows: [
            { id: "p1", cells: ["Rate", 0.1] },
            { id: "p2", cells: ["Revenue", { formula: "=SUM(revenue)" }] },
            { id: "p3", cells: ["Tax", { formula: "=SUM(Revenue)*Rate" }] },
            { id: "p4", cells: ["Unknown", { formula: "=SUM(Missing)" }] },
          ],
        },
      ],
      names: [
        { name: "Revenue", sheetId: "sales", range: "B1:B3" },
        { name: "Regions", sheetId: "sales", range: "A1:A3" },
        { name: "Rate", sheetId: "plan", range: "B1" },
      ],
    });
  }
  const values = (block: ReturnType<typeof namedBook>, sheet: number) =>
    (block.sheets[sheet]?.rows ?? []).map((row) => spreadsheetCellDisplayValue(row.cells[1]));
  const errors = (block: ReturnType<typeof namedBook>, sheet: number) =>
    (block.sheets[sheet]?.rows ?? []).map((row) => {
      const cell = row.cells[1];
      return typeof cell === "object" && cell !== null && "error" in cell ? cell.error : undefined;
    });

  it("reads a name as its range on its own sheet, from any sheet, ignoring case", () => {
    const book = evaluateCanvasSpreadsheet(namedBook());
    expect(values(book, 1).slice(0, 3)).toEqual([0.1, 400, 40]);
    expect(errors(book, 1)[3]).toBe("#NAME?");
    const names = spreadsheetNamedRanges(namedBook());
    expect(isValidSpreadsheetFormulaSyntax("=SUM(Revenue)", names)).toBe(true);
    expect(isValidSpreadsheetFormulaSyntax("=SUM(Revenue)")).toBe(false);
  });

  it("moves a name with a deleted row and drops one whose whole range was that row", () => {
    const shrunk = deleteSpreadsheetRowInBlock(namedBook(), "sales", 0);
    expect(shrunk.names?.find((entry) => entry.name === "Revenue")?.range).toBe("B1:B2");
    expect(values(shrunk, 1).slice(1, 3)).toEqual([300, 30]);
    const withoutRate = deleteSpreadsheetRowInBlock(namedBook(), "plan", 0);
    expect(withoutRate.names?.map((entry) => entry.name)).toEqual(["Revenue", "Regions"]);
  });

  it("drops the names on a deleted sheet, so a formula that read one reads #NAME?", () => {
    const edited = applyCanvasSpreadsheetEdits(namedBook(), [
      { op: "delete-sheet", sheetId: "sales" },
    ]);
    if (!edited.ok) throw new Error(edited.message);
    expect(edited.block.names?.map((entry) => entry.name)).toEqual(["Rate"]);
    expect(errors(edited.block, 0)[1]).toBe("#NAME?");
  });

  it("lets a sheet-bound chart read a name on its sheet in place of an address", () => {
    const book = namedBook();
    const chart = decodeCanvasBlock({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: "by-region",
      kind: "chart",
      chartType: "bar",
      series: [],
      sourceSheet: {
        blockId: "named",
        sheetId: "sales",
        categoryRange: "regions",
        series: [{ label: "Revenue", valueRange: "Revenue" }],
      },
    });
    if (chart.kind !== "chart") throw new Error("expected a chart");
    expect(resolveCanvasChartFromSpreadsheet(chart, [book, chart]).series[0]?.points).toEqual([
      { x: "North", y: 100 },
      { x: "South", y: 250 },
      { x: "West", y: 50 },
    ]);
    // A name on another sheet is not this sheet's range.
    const elsewhere = decodeCanvasBlock({
      ...chart,
      sourceSheet: { ...chart.sourceSheet, sheetId: "plan" },
    });
    if (elsewhere.kind !== "chart") throw new Error("expected a chart");
    expect(resolveCanvasChartFromSpreadsheet(elsewhere, [book, elsewhere]).series).toEqual([]);
  });
});
