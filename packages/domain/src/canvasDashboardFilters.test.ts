import { describe, expect, it } from "vitest";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasBlock,
  type CanvasBlock,
  type CanvasDashboardBlock,
} from "@octant/contracts/canvas";
import {
  CANVAS_DASHBOARD_FILTER_BLANK,
  canvasDashboardFilterSource,
  canvasDashboardKeepRow,
  canvasDashboardSharedFilters,
  canvasDashboardSheets,
  canvasSharedChartPointsKept,
} from "./canvasDashboardFilters";
import { resolveCanvasChartFromSpreadsheet } from "./canvasSpreadsheetFormula";

function block(value: Record<string, unknown>): CanvasBlock {
  return decodeCanvasBlock({ schemaVersion: CANVAS_SCHEMA_VERSION, ...value });
}

const orders = block({
  blockId: "orders",
  kind: "spreadsheet",
  title: "Orders",
  sheets: [
    {
      sheetId: "q1",
      name: "Q1",
      columns: [
        { id: "month", label: "Month", type: "text" },
        { id: "region", label: "Region", type: "text" },
        { id: "amount", label: "Amount", type: "number" },
      ],
      rows: [
        { id: "r1", cells: ["Jan", "North", 100] },
        { id: "r2", cells: ["Feb", "South", 250] },
        { id: "r3", cells: ["Mar", "North", 40] },
        { id: "r4", cells: ["Apr", null, 10] },
      ],
    },
    {
      sheetId: "q2",
      name: "Q2",
      columns: [{ id: "month", label: "Month", type: "text" }],
      rows: [{ id: "r1", cells: ["May"] }],
    },
  ],
});

function chart(blockId: string, sheetId = "q1"): CanvasBlock {
  return block({
    blockId,
    kind: "chart",
    chartType: "bar",
    title: "February sold most",
    series: [],
    sourceSheet: {
      blockId: "orders",
      sheetId,
      categoryRange: "A1:A4",
      series: [{ label: "Amount", valueRange: "C1:C4" }],
    },
  });
}

const tile = block({ blockId: "tile", kind: "metric", label: "Orders", value: 4 });

function dashboard(cells: ReadonlyArray<string>, filters?: ReadonlyArray<string>) {
  const value = block({
    blockId: "board",
    kind: "dashboard",
    title: "Orders",
    cells: cells.map((blockId) => ({ blockId })),
    ...(filters === undefined ? {} : { filters }),
  });
  if (value.kind !== "dashboard") throw new Error("expected a dashboard");
  return value as CanvasDashboardBlock;
}

describe("dashboard filters", () => {
  const blocks = [orders, chart("by-month"), chart("again"), tile];

  it("offers each filter column's values in the order the rows first hold them", () => {
    const source = canvasDashboardFilterSource(dashboard(["by-month", "tile"], ["region"]), blocks);
    expect(source?.sheet).toEqual({ blockId: "orders", sheetId: "q1" });
    expect(source?.filters).toEqual([
      {
        columnId: "region",
        label: "Region",
        values: ["North", "South", CANVAS_DASHBOARD_FILTER_BLANK],
        rowValues: ["North", "South", "North", CANVAS_DASHBOARD_FILTER_BLANK],
      },
    ]);
  });

  it("keeps the rows holding every picked value, and every row when nothing is picked", () => {
    const source = canvasDashboardFilterSource(
      dashboard(["by-month"], ["region", "month"]),
      blocks,
    );
    if (source === undefined) throw new Error("expected filters");
    expect(canvasDashboardKeepRow(source, {})).toBeUndefined();
    const north = canvasDashboardKeepRow(source, { region: "North" });
    expect([0, 1, 2, 3].filter((row) => north?.(row) === true)).toEqual([0, 2]);
    const march = canvasDashboardKeepRow(source, { region: "North", month: "Mar" });
    expect([0, 1, 2, 3].filter((row) => march?.(row) === true)).toEqual([2]);
  });

  it("draws a bound chart over the kept rows only, so its readings follow", () => {
    const source = canvasDashboardFilterSource(dashboard(["by-month"], ["region"]), blocks);
    if (source === undefined) throw new Error("expected filters");
    const bound = blocks[1];
    if (bound?.kind !== "chart") throw new Error("expected a chart");
    const resolved = resolveCanvasChartFromSpreadsheet(
      bound,
      blocks,
      canvasDashboardKeepRow(source, { region: "North" }),
    );
    expect(resolved.series[0]?.points).toEqual([
      { x: "Jan", y: 100 },
      { x: "Mar", y: 40 },
    ]);
  });

  it("offers no filters when the cells draw from two sheets or none, or none are named", () => {
    const mixed = [...blocks, chart("other", "q2")];
    expect(canvasDashboardSheets(dashboard(["by-month", "other"]), mixed)).toHaveLength(2);
    expect(
      canvasDashboardFilterSource(dashboard(["by-month", "other"], ["month"]), mixed),
    ).toBeUndefined();
    expect(canvasDashboardFilterSource(dashboard(["tile"], ["month"]), blocks)).toBeUndefined();
    expect(canvasDashboardFilterSource(dashboard(["by-month"]), blocks)).toBeUndefined();
  });

  it("works out a share's filters: each value once, and each point's value by index", () => {
    // A stored chart holds the readings its sheet gave, point for point.
    const stored = [orders, tile].concat(
      ["by-month", "again"].map((id) => {
        const bound = chart(id);
        if (bound.kind !== "chart") throw new Error("expected a chart");
        return resolveCanvasChartFromSpreadsheet(bound, [orders]);
      }),
    );
    const shared = canvasDashboardSharedFilters(
      dashboard(["by-month", "tile"], ["region", "month"]),
      stored,
    );
    expect(shared).toEqual({
      filters: [
        { label: "Region", values: ["North", "South", CANVAS_DASHBOARD_FILTER_BLANK] },
        { label: "Month", values: ["Jan", "Feb", "Mar", "Apr"] },
      ],
      // The chart not placed in this dashboard is not reached, nor the tile.
      charts: [
        {
          blockId: "by-month",
          points: [
            [0, 0],
            [1, 1],
            [0, 2],
            [2, 3],
          ],
        },
      ],
    });
    const points = shared?.charts[0]?.points ?? [];
    expect(canvasSharedChartPointsKept(points, [0, undefined])).toEqual([true, false, true, false]);
    expect(canvasSharedChartPointsKept(points, [0, 2])).toEqual([false, false, true, false]);
    expect(canvasSharedChartPointsKept(points, [])).toEqual([true, true, true, true]);
    expect(canvasDashboardSharedFilters(dashboard(["by-month"]), stored)).toBeUndefined();
  });

  it("leaves out a chart whose range the window draws unfiltered", () => {
    // Each chart holds as many readings as its range names rows.
    const readingsOver = (blockId: string, rows: number) =>
      block({
        blockId,
        kind: "chart",
        chartType: "bar",
        title: "Orders by month",
        series: [
          {
            seriesId: "amount",
            label: "Amount",
            points: Array.from({ length: rows }, (_, index) => ({ x: `M${index}`, y: index })),
          },
        ],
        sourceSheet: {
          blockId: "orders",
          sheetId: "q1",
          categoryRange: `A1:A${String(rows)}`,
          series: [{ label: "Amount", valueRange: `C1:C${String(rows)}` }],
        },
      });
    const shared = canvasDashboardSharedFilters(
      dashboard(["by-month", "past", "long"], ["region"]),
      [orders, chart("by-month"), readingsOver("past", 8), readingsOver("long", 1_500)],
    );
    // Past the sheet's four rows, or past what a chart reads, the chart is
    // drawn as it stands, so the share neither hides its points nor carries
    // more of them than a share's filters hold.
    expect(shared?.charts.map((each) => each.blockId)).toEqual(["by-month"]);
  });
});
