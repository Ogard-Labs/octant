import { describe, expect, it } from "vitest";
import { CANVAS_SCHEMA_VERSION, decodeCanvasBlock } from "@octant/contracts/canvas";
import { layoutCanvasSmallMultiples } from "@octant/domain/canvas-chart-small-multiples";
import { drawCanvasExportChart, EXPORT_SERIES_COLORS } from "./canvasExportChart";

function chart(smallMultiples: boolean) {
  const block = decodeCanvasBlock({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    blockId: "regions",
    kind: "chart",
    chartType: "line",
    title: "Every region grew",
    ...(smallMultiples ? { smallMultiples: true } : {}),
    series: [
      {
        seriesId: "north",
        label: "North",
        points: [
          { x: "Q1", y: 2 },
          { x: "Q2", y: 40 },
        ],
      },
      {
        seriesId: "south",
        label: "South",
        points: [
          { x: "Q1", y: 1 },
          { x: "Q2", y: 3 },
        ],
      },
      {
        seriesId: "east",
        label: "East",
        points: [
          { x: "Q1", y: 5 },
          { x: "Q2", y: 6 },
        ],
      },
    ],
  });
  if (block.kind !== "chart") throw new Error("expected a chart");
  return block;
}

const keep = (value: string) => value;

describe("a chart drawn as small multiples in an export", () => {
  it("lays its small charts out in the grid the screen draws, at the export's width", () => {
    const drawing = drawCanvasExportChart(chart(true), keep);
    if (drawing === undefined) throw new Error("expected a drawing");
    const layout = layoutCanvasSmallMultiples({ count: 3, width: drawing.width });
    const offsets = [...drawing.markup.matchAll(/<g transform="translate\(([\d.]+),([\d.]+)\)">/g)];
    expect(offsets.map((match) => Number(match[1]))).toEqual(
      layout.cells.map((cell) => Math.round(cell.x * 100) / 100),
    );
    const rows = new Set(offsets.map((match) => match[2]));
    expect(rows.size).toBe(layout.rows);
    for (const name of ["North", "South", "East"]) {
      expect(drawing.markup).toContain(`>${name}</text>`);
    }
  });

  it("puts every small chart on the whole chart's value axis, each in its series' colour", () => {
    const drawing = drawCanvasExportChart(chart(true), keep);
    if (drawing === undefined) throw new Error("expected a drawing");
    // The largest reading is North's; South's and East's charts keep its axis.
    const panels = drawing.markup.split('<g transform="translate(').slice(1);
    expect(panels).toHaveLength(3);
    const ticks = (markup: string) =>
      [...markup.matchAll(/text-anchor="end">([^<]*)<\/text>/g)].map((match) => match[1]);
    const [north, south, east] = panels.map(ticks);
    expect(north?.length).toBeGreaterThan(1);
    expect(south).toEqual(north);
    expect(east).toEqual(north);
    const alone = drawCanvasExportChart(
      { ...chart(false), series: chart(false).series.slice(1, 2) },
      keep,
    );
    expect(ticks(alone?.markup ?? "")).not.toEqual(north);
    panels.forEach((panel, index) => {
      expect(panel).toContain(`stroke="${EXPORT_SERIES_COLORS[index] ?? ""}"`);
    });
    expect(drawing.legend?.map((entry) => entry.label)).toEqual(["North", "South", "East"]);
  });

  it("draws one chart when it does not ask for small multiples", () => {
    const drawing = drawCanvasExportChart(chart(false), keep);
    expect(drawing?.markup).not.toContain('<g transform="translate(');
  });
});
