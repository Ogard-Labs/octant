import { describe, expect, it } from "vitest";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasBlock,
  type CanvasBlock,
} from "@octant/contracts/canvas";
import { canvasChartChecks } from "./canvasChartChecks";

const months = ["Jan", "Feb", "Mar"];

function chart(fields: Record<string, unknown>): CanvasBlock {
  return decodeCanvasBlock({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    blockId: "chart",
    kind: "chart",
    chartType: "line",
    title: "Sign-ups doubled in March",
    series: [{ seriesId: "a", label: "A", points: months.map((x, y) => ({ x, y })) }],
    ...fields,
  });
}

function lines(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    seriesId: `s${String(index)}`,
    label: `Region ${String(index + 1)}`,
    points: months.map((x, y) => ({ x, y: y + index })),
  }));
}

function slices(count: number) {
  return [
    {
      seriesId: "share",
      label: "Share",
      points: Array.from({ length: count }, (_, index) => ({
        x: `Part ${String(index + 1)}`,
        y: 1,
      })),
    },
  ];
}

describe("chart checks", () => {
  it("passes a titled chart of a few series", () => {
    expect(canvasChartChecks([chart({ series: lines(6) })])).toEqual([]);
  });

  it("reports more than six series, and counts a pie's slices instead", () => {
    expect(canvasChartChecks([chart({ series: lines(7) })])).toEqual([
      { kind: "chart-many-series", blockId: "chart", seriesCount: 7, limit: 6 },
    ]);
    expect(canvasChartChecks([chart({ chartType: "donut", series: slices(6) })])).toEqual([]);
    expect(canvasChartChecks([chart({ chartType: "pie", series: slices(9) })])).toEqual([
      { kind: "chart-many-slices", blockId: "chart", sliceCount: 9, limit: 6 },
    ]);
  });

  it("reports a chart with no title to state its finding", () => {
    const { title: _title, ...untitled } = chart({}) as Extract<CanvasBlock, { kind: "chart" }>;
    expect(canvasChartChecks([untitled])).toEqual([
      { kind: "chart-without-title", blockId: "chart" },
    ]);
  });

  it("reads a chart bound to a sheet with the series the sheet gives it", () => {
    const sheet = decodeCanvasBlock({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: "sheet",
      kind: "spreadsheet",
      title: "Regions",
      sheets: [
        {
          sheetId: "s",
          name: "Regions",
          columns: Array.from({ length: 8 }, (_, index) => ({
            id: `c${String(index)}`,
            label: index === 0 ? "Month" : `Region ${String(index)}`,
            type: index === 0 ? "text" : "number",
          })),
          rows: months.map((month, row) => ({
            id: `r${String(row)}`,
            cells: [month, ...Array.from({ length: 7 }, (_, index) => row + index)],
          })),
        },
      ],
    });
    const bound = chart({
      series: [],
      sourceSheet: {
        blockId: "sheet",
        sheetId: "s",
        categoryRange: "A1:A3",
        series: ["B", "C", "D", "E", "F", "G", "H"].map((letter) => ({
          label: `Region ${letter}`,
          valueRange: `${letter}1:${letter}3`,
        })),
      },
    });
    expect(canvasChartChecks([sheet, bound])).toEqual([
      { kind: "chart-many-series", blockId: "chart", seriesCount: 7, limit: 6 },
    ]);
  });
});
