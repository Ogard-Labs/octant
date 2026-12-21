import { describe, expect, it } from "vitest";
import { profitBridgeExample } from "./canvasChartExamples";
import {
  canvasWaterfallSteps,
  canvasWaterfallTotalMatches,
  layoutCanvasWaterfall,
} from "./canvasWaterfallLayout";

describe("waterfall layout", () => {
  const points = profitBridgeExample.series[0]?.points ?? [];

  it("reads each step from the running total before it, and a total from zero", () => {
    const steps = canvasWaterfallSteps(points);
    expect(steps.map((step) => step.kind)).toEqual([
      "total",
      "rise",
      "rise",
      "fall",
      "fall",
      "total",
    ]);
    expect(steps.map((step) => step.after)).toEqual([420, 600, 695, 555, 510, 510]);
    expect(steps.map((step) => [step.from, step.to])).toEqual([
      [0, 420],
      [420, 600],
      [600, 695],
      [695, 555],
      [555, 510],
      [0, 510],
    ]);
    // A closing total that matches moves the running total by nothing.
    expect(steps[5]?.change).toBe(0);
  });

  it("places bars, gridlines, and connectors at fixed positions", () => {
    const layout = layoutCanvasWaterfall({ points, width: 600, height: 200 });
    expect(layout.plot).toEqual({ left: 52, right: 588, top: 12, bottom: 172 });
    expect(layout.axis.ticks).toEqual([0, 200, 400, 600, 800]);
    expect(layout.ticks.map((tick) => tick.y)).toEqual([172, 132, 92, 52, 12]);
    expect(layout.baseline).toBe(172);
    for (const bar of layout.bars) expect(bar.width).toBe(48);
    const [opening, rise, , fall, , closing] = layout.bars;
    expect(opening?.center).toBeCloseTo(96.667, 2);
    expect(opening?.top).toBeCloseTo(88);
    expect(opening?.height).toBeCloseTo(84);
    expect(rise?.top).toBeCloseTo(52);
    expect(rise?.height).toBeCloseTo(36);
    expect(fall?.top).toBeCloseTo(33);
    expect(fall?.height).toBeCloseTo(28);
    expect(closing?.top).toBeCloseTo(70);
    expect(closing?.height).toBeCloseTo(102);
    expect(layout.connectors).toHaveLength(5);
    expect(layout.connectors[0]?.x1).toBeCloseTo(120.667, 2);
    expect(layout.connectors[0]?.x2).toBeCloseTo(162);
    expect(layout.connectors[0]?.y).toBeCloseTo(88);
  });

  it("matches a total that rounding moved, and not one that is off", () => {
    expect(canvasWaterfallTotalMatches(0.3, 0.1 + 0.2)).toBe(true);
    expect(canvasWaterfallTotalMatches(510, 500)).toBe(false);
  });
});
