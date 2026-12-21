import { describe, expect, it } from "vitest";
import { satisfactionShiftExample } from "./canvasChartExamples";
import { formatCanvasChartReading } from "./canvasChartReadings";
import {
  canvasSlopeReadingFormat,
  canvasSlopeReadings,
  layoutCanvasSlope,
  spreadCanvasLabels,
} from "./canvasSlopeLayout";

describe("slope layout", () => {
  const series = satisfactionShiftExample.series;

  it("writes every reading to the places the chart's readings share", () => {
    const shared = canvasSlopeReadingFormat(satisfactionShiftExample);
    expect(shared.decimals).toBe(1);
    expect(formatCanvasChartReading(8, shared, "en-US")).toBe("8.0");
    expect(formatCanvasChartReading(7.8, shared, "en-US")).toBe("7.8");
  });

  it("reads each series' start, end, and change", () => {
    const readings = canvasSlopeReadings(series);
    expect(readings.map((reading) => [reading.start, reading.end])).toEqual([
      [7.2, 8.1],
      [7.8, 8],
      [6.9, 6.4],
    ]);
    expect(readings[0]?.change).toBeCloseTo(0.9);
    expect(readings[0]?.ratio).toBeCloseTo(0.125);
    expect(readings[2]?.change).toBeCloseTo(-0.5);
    expect(
      canvasSlopeReadings([
        {
          seriesId: "z",
          label: "Z",
          points: [
            { x: "A", y: 0 },
            { x: "B", y: 3 },
          ],
        },
      ])[0]?.ratio,
    ).toBeUndefined();
  });

  it("places each line between the two axes on one scale that need not start at zero", () => {
    const layout = layoutCanvasSlope({ series, width: 400, height: 200, gutter: 100 });
    expect([layout.x1, layout.x2, layout.top, layout.bottom]).toEqual([100, 300, 28, 188]);
    expect(layout.categories).toEqual(["Spring", "Autumn"]);
    expect([layout.axis.min, layout.axis.max]).toEqual([6, 8.5]);
    const [team, pro, free] = layout.lines;
    expect(team?.y1).toBeCloseTo(111.2);
    expect(team?.y2).toBeCloseTo(53.6);
    expect(pro?.y1).toBeCloseTo(72.8);
    expect(pro?.y2).toBeCloseTo(60);
    expect(free?.y1).toBeCloseTo(130.4);
    expect(free?.y2).toBeCloseTo(162.4);
  });

  it("pushes crowded end labels apart the least distance, and leaves the rest", () => {
    const layout = layoutCanvasSlope({ series, width: 400, height: 200, gutter: 100 });
    const [team, pro, free] = layout.lines;
    // Team and Pro end 6.4 apart, so Pro's label moves down to 14 below Team's.
    expect(team?.endLabelY).toBeCloseTo(53.6);
    expect(pro?.endLabelY).toBeCloseTo(67.6);
    expect(free?.endLabelY).toBeCloseTo(162.4);
    expect(layout.lines.map((line) => line.startLabelY)).toEqual(
      layout.lines.map((line) => line.y1),
    );
  });

  it("spreads labels down from the highest and back up from the bottom edge", () => {
    expect(spreadCanvasLabels([10, 12, 14], 10, 0, 100)).toEqual([10, 20, 30]);
    expect(spreadCanvasLabels([96, 95], 10, 0, 100)).toEqual([100, 90]);
  });
});
