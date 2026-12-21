import { describe, expect, it } from "vitest";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasBlock,
  decodeCanvasSpreadsheetBlock,
  type CanvasChartBlock,
} from "@octant/contracts/canvas";
import { canvasChartDrillRows } from "./canvasChartDrill";
import { resolveCanvasChartFromSpreadsheet } from "./canvasSpreadsheetFormula";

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
        { id: "double", label: "Double", type: "number" },
      ],
      rows: [
        { id: "r1", cells: ["North", 100, { formula: "=B1*2" }] },
        { id: "r2", cells: ["South", 250, { formula: "=B2*2" }] },
        { id: "r3", cells: ["North", 40, { formula: "=B3*2" }] },
        { id: "r4", cells: [null, 10, { formula: "=B4*2" }] },
      ],
    },
  ],
});

function chartOver(categoryRange: string, valueRange: string): CanvasChartBlock {
  const block = decodeCanvasBlock({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    blockId: "by-region",
    kind: "chart",
    chartType: "bar",
    title: "North leads on orders",
    series: [],
    sourceSheet: {
      blockId: "sales",
      sheetId: "orders",
      categoryRange,
      series: [{ label: "Amount", valueRange }],
    },
  });
  if (block.kind !== "chart") throw new Error("expected a chart");
  return block;
}

describe("drilling into a chart drawn from a sheet", () => {
  it("opens every row whose category reads as the picked one, with all the sheet's columns", () => {
    const chart = chartOver("A1:A4", "B1:B4");
    const drill = canvasChartDrillRows(chart, [sales, chart], 0);
    expect(drill).toEqual({
      category: "North",
      sheetName: "Orders",
      columns: sales.sheets[0]?.columns,
      rows: [
        { rowNumber: 1, cells: ["North", 100, 200] },
        { rowNumber: 3, cells: ["North", 40, 80] },
      ],
    });
  });

  it("names a blank category by its place on the axis, as the chart draws it", () => {
    const chart = chartOver("A1:A4", "B1:B4");
    const resolved = resolveCanvasChartFromSpreadsheet(chart, [sales, chart]);
    expect(resolved.series[0]?.points[3]?.x).toBe("Row 4");
    const drill = canvasChartDrillRows(chart, [sales, chart], 3);
    expect(drill?.category).toBe("Row 4");
    expect(drill?.rows).toEqual([{ rowNumber: 4, cells: [null, 10, 20] }]);
  });

  it("counts categories over the rows a filter keeps", () => {
    const chart = chartOver("A1:A4", "B1:B4");
    const drill = canvasChartDrillRows(chart, [sales, chart], 0, (row) => row !== 0);
    expect(drill?.category).toBe("South");
    const north = canvasChartDrillRows(chart, [sales, chart], 1, (row) => row !== 0);
    expect(north?.rows.map((row) => row.rowNumber)).toEqual([3]);
  });

  it("opens nothing for a range across a row, a missing sheet, or a place past the categories", () => {
    const across = chartOver("A1:C1", "A2:C2");
    expect(canvasChartDrillRows(across, [sales, across], 0)).toBeUndefined();
    const chart = chartOver("A1:A4", "B1:B4");
    expect(canvasChartDrillRows(chart, [chart], 0)).toBeUndefined();
    expect(canvasChartDrillRows(chart, [sales, chart], 4)).toBeUndefined();
    const pastTheSheet = chartOver("A1:A9", "B1:B9");
    expect(canvasChartDrillRows(pastTheSheet, [sales, pastTheSheet], 0)).toBeUndefined();
  });
});
