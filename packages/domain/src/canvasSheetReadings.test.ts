import { describe, expect, it } from "vitest";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasBlock,
  decodeCanvasSpreadsheetBlock,
  type CanvasMetricBlock,
  type CanvasTableBlock,
} from "@octant/contracts/canvas";
import {
  canvasSheetReadingRows,
  resolveCanvasMetricFromSpreadsheet,
  resolveCanvasTableFromSpreadsheet,
} from "./canvasSheetReadings";

const sales = decodeCanvasSpreadsheetBlock({
  schemaVersion: CANVAS_SCHEMA_VERSION,
  blockId: "sales",
  kind: "spreadsheet",
  title: "Sales",
  sheets: [
    {
      sheetId: "orders",
      name: "Orders",
      columns: [
        { id: "region", label: "Region", type: "text" },
        { id: "amount", label: "Amount", type: "number" },
        { id: "share", label: "Share", type: "percent" },
      ],
      rows: [
        { id: "r1", cells: ["North", 100, 0.25] },
        { id: "r2", cells: ["South", 250, 0.6] },
        { id: "r3", cells: ["East", { formula: "=B1+B2" }, 0.15] },
      ],
    },
  ],
});

function metricOver(range: string, total?: "sum" | "average" | "count"): CanvasMetricBlock {
  const block = decodeCanvasBlock({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    blockId: "orders-total",
    kind: "metric",
    label: "Orders",
    value: 0,
    sourceSheet: {
      blockId: "sales",
      sheetId: "orders",
      range,
      ...(total === undefined ? {} : { total }),
    },
  });
  if (block.kind !== "metric") throw new Error("expected a metric");
  return block;
}

function tableOver(range: string): CanvasTableBlock {
  const block = decodeCanvasBlock({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    blockId: "orders-table",
    kind: "table",
    columns: [{ id: "stale", label: "Stale", type: "text" }],
    rows: [],
    sourceSheet: { blockId: "sales", sheetId: "orders", range },
  });
  if (block.kind !== "table") throw new Error("expected a table");
  return block;
}

describe("a metric drawn from a sheet", () => {
  it("reads one cell as the sheet computes it", () => {
    const metric = metricOver("B3");
    expect(resolveCanvasMetricFromSpreadsheet(metric, [sales, metric]).value).toBe(350);
  });

  it("reads a total over a range", () => {
    const sum = metricOver("B1:B3", "sum");
    expect(resolveCanvasMetricFromSpreadsheet(sum, [sales, sum]).value).toBe(700);
    const count = metricOver("A1:A3", "count");
    expect(resolveCanvasMetricFromSpreadsheet(count, [sales, count]).value).toBe(3);
  });

  it("keeps its value when the range is more than one cell without a total, or the sheet is gone", () => {
    const wide = metricOver("B1:B3");
    expect(resolveCanvasMetricFromSpreadsheet(wide, [sales, wide])).toBe(wide);
    const orphan = metricOver("B1");
    expect(resolveCanvasMetricFromSpreadsheet(orphan, [orphan])).toBe(orphan);
    const past = metricOver("B9");
    expect(resolveCanvasMetricFromSpreadsheet(past, [sales, past])).toBe(past);
  });

  it("opens the rows behind it, with all the sheet's columns", () => {
    const metric = metricOver("B1:B2", "sum");
    expect(canvasSheetReadingRows(metric, [sales, metric])).toEqual({
      category: "Orders",
      sheetName: "Orders",
      columns: sales.sheets[0]?.columns,
      rows: [
        { rowNumber: 1, cells: ["North", 100, 0.25] },
        { rowNumber: 2, cells: ["South", 250, 0.6] },
      ],
    });
  });
});

describe("a table drawn from a sheet", () => {
  it("reads the range's columns and rows, keeping each sheet row's id", () => {
    const table = tableOver("A2:C3");
    const resolved = resolveCanvasTableFromSpreadsheet(table, [sales, table]);
    expect(resolved.columns).toEqual([
      { id: "region", label: "Region", type: "text" },
      { id: "amount", label: "Amount", type: "number" },
      { id: "share", label: "Share", type: "number", format: "percent" },
    ]);
    expect(resolved.rows).toEqual([
      { id: "r2", cells: ["South", 250, 0.6] },
      { id: "r3", cells: ["East", 350, 0.15] },
    ]);
  });

  it("opens the rows behind it by their number on the sheet", () => {
    const table = tableOver("A2:B3");
    const drill = canvasSheetReadingRows(table, [sales, table]);
    expect(drill?.category).toBe("Orders");
    expect(drill?.rows.map((row) => row.rowNumber)).toEqual([2, 3]);
    expect(drill?.rows[1]?.cells).toEqual(["East", 350, 0.15]);
  });

  it("stays as it was, and opens nothing, when its sheet is gone", () => {
    const table = tableOver("A1:B3");
    expect(resolveCanvasTableFromSpreadsheet(table, [table])).toBe(table);
    expect(canvasSheetReadingRows(table, [table])).toBeUndefined();
  });
});
