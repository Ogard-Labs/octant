import { describe, expect, it } from "vitest";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasBlock,
  type CanvasChartBlock,
} from "@octant/contracts/canvas";
import {
  canvasChartDrawsSmallMultiples,
  layoutCanvasSmallMultiples,
} from "./canvasChartSmallMultiples";

function chart(fields: Record<string, unknown>): CanvasChartBlock {
  const block = decodeCanvasBlock({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    blockId: "regions",
    kind: "chart",
    chartType: "line",
    title: "Every region grew",
    smallMultiples: true,
    series: ["North", "South", "East"].map((label, index) => ({
      seriesId: label.toLowerCase(),
      label,
      points: [
        { x: "Q1", y: index },
        { x: "Q2", y: index + 1 },
      ],
    })),
    ...fields,
  });
  if (block.kind !== "chart") throw new Error("not a chart");
  return block;
}

describe("small multiples", () => {
  it("draws a line, area, or bar chart of two or more series as a grid", () => {
    expect(canvasChartDrawsSmallMultiples(chart({}))).toBe(true);
    expect(canvasChartDrawsSmallMultiples(chart({ chartType: "area" }))).toBe(true);
    expect(canvasChartDrawsSmallMultiples(chart({ chartType: "bar" }))).toBe(true);
    expect(canvasChartDrawsSmallMultiples(chart({ chartType: "grouped-bar" }))).toBe(false);
    expect(canvasChartDrawsSmallMultiples(chart({ smallMultiples: undefined }))).toBe(false);
    const one = chart({});
    expect(canvasChartDrawsSmallMultiples({ ...one, series: one.series.slice(0, 1) })).toBe(false);
  });

  it("fits as many columns as keep a chart at its narrowest, up to four, row by row", () => {
    expect(layoutCanvasSmallMultiples({ count: 6, width: 720 })).toEqual({
      columns: 3,
      rows: 2,
      cellWidth: (720 - 32) / 3,
      gap: 16,
      cells: [0, 1, 2, 3, 4, 5].map((seriesIndex) => ({
        seriesIndex,
        column: seriesIndex % 3,
        row: Math.floor(seriesIndex / 3),
        x: (seriesIndex % 3) * ((720 - 32) / 3 + 16),
      })),
    });
    expect(layoutCanvasSmallMultiples({ count: 9, width: 2000 }).columns).toBe(4);
    expect(layoutCanvasSmallMultiples({ count: 2, width: 2000 }).columns).toBe(2);
    expect(layoutCanvasSmallMultiples({ count: 5, width: 120 })).toMatchObject({
      columns: 1,
      rows: 5,
      cellWidth: 120,
    });
  });
});
