import { describe, expect, it } from "vitest";
import { CANVAS_SCHEMA_VERSION, decodeCanvasBlock } from "@octant/contracts/canvas";
import { drawCanvasExportChart } from "./canvasExportChart";

describe("the shared static chart picture", () => {
  it("keeps document labels as text inside the drawing", () => {
    const chart = decodeCanvasBlock({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: "units",
      kind: "chart",
      chartType: "bar",
      series: [
        {
          seriesId: "s",
          label: "Units",
          points: [
            { x: "<b>A&B</b>", y: 12 },
            { x: "Q2", y: -2 },
          ],
        },
      ],
    });
    if (chart.kind !== "chart") throw new Error("Expected chart");
    const drawing = drawCanvasExportChart(chart, (label) => label);
    expect(drawing?.markup).toContain("&lt;b&gt;A&amp;B");
    expect(drawing?.markup).not.toContain("<b>");
    expect(drawing?.markup).toContain("<rect");
  });
});
