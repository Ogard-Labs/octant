import { decodeCanvasBlock, type CanvasChartBlock } from "@octant/contracts/canvas";
import { describe, expect, it } from "vitest";
import {
  canvasMetricTargetStanding,
  canvasChartAxisShare,
  canvasChartReadingDecimals,
  canvasChartFlaggingLine,
  canvasChartValueAxis,
  formatCanvasChartReading,
  layoutCanvasHorizontalBars,
} from "./canvasChartReadings";
import { latencyBudgetExample } from "./canvasChartExamples";

function chart(value: unknown): CanvasChartBlock {
  const block = decodeCanvasBlock(value);
  if (block.kind !== "chart") throw new Error("Fixture did not decode as a chart.");
  return block;
}

const benchmark = chart(latencyBudgetExample);

describe("chart value axis", () => {
  it("gives every power of ten the same room on a log axis that spans several", () => {
    const axis = canvasChartValueAxis({
      values: [0.15, 1.17, 189.9],
      scale: "log",
      includeZero: true,
    });
    expect(axis).toMatchObject({
      scale: "log",
      min: 0.1,
      max: 1000,
      ticks: [0.1, 1, 10, 100, 1000],
    });
    expect(canvasChartAxisShare(axis, 1)).toBeCloseTo(0.25);
    expect(canvasChartAxisShare(axis, 100)).toBeCloseTo(0.75);
  });

  it("adds the 2 and 5 between decades when a log axis spans two or fewer", () => {
    const axis = canvasChartValueAxis({ values: [3, 40], scale: "log", includeZero: false });
    expect(axis.ticks).toEqual([1, 2, 5, 10, 20, 50, 100]);
  });

  it("counts whole things on whole gridlines", () => {
    const axis = canvasChartValueAxis({ values: [2, 8, 10], includeZero: true });
    expect(axis.ticks).toEqual([0, 5, 10]);
    expect(canvasChartValueAxis({ values: [1], includeZero: true }).ticks).toEqual([0, 1]);
  });

  it("stands readings that are all nothing on zero", () => {
    const axis = canvasChartValueAxis({ values: [0, 0], includeZero: true });
    expect(axis.min).toBe(0);
    expect(axis.max).toBeGreaterThan(0);
  });

  it("keeps zero in view on a linear axis bars measure from", () => {
    const axis = canvasChartValueAxis({ values: [12, 48], includeZero: true });
    expect(axis.min).toBe(0);
    expect(axis.ticks[0]).toBe(0);
    expect(axis.max).toBeGreaterThanOrEqual(48);
  });
});

describe("reference line flags", () => {
  const lines = [
    { value: 8.33, label: "8.3 ms", tone: "warning" as const, flags: "above" as const },
    { value: 16.67, label: "16.7 ms budget", tone: "danger" as const, flags: "above" as const },
    { value: 4, label: "Not flagging" },
  ];

  it("judges a bar by the last listed line it is past, so the stricter limit decides", () => {
    expect(canvasChartFlaggingLine(lines, 20)?.label).toBe("16.7 ms budget");
    expect(canvasChartFlaggingLine(lines, 10)?.label).toBe("8.3 ms");
    expect(canvasChartFlaggingLine(lines, 5)).toBeUndefined();
  });

  it("keeps a bar exactly on its budget within it, and flags a floor from below", () => {
    expect(canvasChartFlaggingLine(lines, 8.33)).toBeUndefined();
    const floor = [{ value: 1000, label: "1k req/s goal", flags: "below" as const }];
    expect(canvasChartFlaggingLine(floor, 900)?.label).toBe("1k req/s goal");
    expect(canvasChartFlaggingLine(floor, 1000)).toBeUndefined();
  });
});

describe("horizontal bar layout", () => {
  it("lists categories down the gutter and draws one bar per series in each, from the log axis floor", () => {
    const layout = layoutCanvasHorizontalBars({ block: benchmark, width: 720, locale: "en-US" });
    expect(layout.categories.map((category) => category.label)).toEqual([
      "Scroll 25 rows (p99)",
      "Sender search",
      "Date grouping",
      "Text search",
    ]);
    expect(layout.bars).toHaveLength(8);
    for (const bar of layout.bars) expect(bar.x).toBeCloseTo(layout.plot.left);
    // A category's bars sit inside its own row, in series order.
    const [first, second] = layout.categories;
    const row = layout.bars.filter((bar) => bar.categoryIndex === 0);
    expect(row.map((bar) => bar.seriesId)).toEqual(["small", "large"]);
    expect(first !== undefined && second !== undefined).toBe(true);
    for (const bar of row) {
      expect(bar.y).toBeGreaterThanOrEqual(layout.plot.top);
      expect(bar.y + bar.height).toBeLessThanOrEqual(second?.y ?? 0);
    }
  });

  it("writes each reading with its unit after the bar, and takes the danger tone only past the budget", () => {
    const layout = layoutCanvasHorizontalBars({ block: benchmark, width: 720, locale: "en-US" });
    const search = layout.bars.find((bar) => bar.categoryIndex === 3 && bar.seriesId === "large");
    expect(search?.reading).toBe("144.1 ms");
    expect(search?.flag?.label).toBe("16.7 ms (60 Hz)");
    expect(search?.labelX).toBeGreaterThan((search?.x ?? 0) + (search?.width ?? 0));
    const scroll = layout.bars.find((bar) => bar.categoryIndex === 0 && bar.seriesId === "small");
    expect(scroll?.flag).toBeUndefined();
    // Every written value and its note fits inside the figure.
    for (const bar of layout.bars) expect(bar.labelX).toBeLessThan(layout.width);
  });

  it("draws each reference line at its value on the same axis as the bars", () => {
    const layout = layoutCanvasHorizontalBars({ block: benchmark, width: 720 });
    const [fast, budget] = layout.referenceLines;
    expect(fast?.x).toBeLessThan(budget?.x ?? 0);
    const share = canvasChartAxisShare(layout.axis, 16.67);
    expect(budget?.x).toBeCloseTo(
      layout.plot.left + share * (layout.plot.right - layout.plot.left),
    );
  });

  it("cuts a label longer than its gutter and leaves a hidden series out", () => {
    const long = chart({
      ...latencyBudgetExample,
      series: latencyBudgetExample.series.map((series) => ({
        ...series,
        points: series.points.map((point, index) =>
          index === 0
            ? { ...point, x: "A very long operation name that cannot fit a narrow gutter" }
            : point,
        ),
      })),
    });
    const layout = layoutCanvasHorizontalBars({
      block: long,
      width: 390,
      hiddenSeriesIds: new Set(["small"]),
    });
    expect(layout.categories[0]?.text.endsWith("…")).toBe(true);
    expect(layout.categories[0]?.label).toBe(
      "A very long operation name that cannot fit a narrow gutter",
    );
    expect(layout.bars.every((bar) => bar.seriesId === "large")).toBe(true);
    expect(layout.plot.right - layout.plot.left).toBeGreaterThanOrEqual(96);
  });

  it("keeps a log axis's decades a label apart at phone width and always shows where it ends", () => {
    const layout = layoutCanvasHorizontalBars({ block: benchmark, width: 390 });
    const values = layout.ticks.map((tick) => tick.value);
    expect(values[0]).toBe(0.1);
    expect(values.at(-1)).toBe(1000);
    for (const [index, tick] of layout.ticks.entries()) {
      const next = layout.ticks[index + 1];
      if (next !== undefined) expect(next.x - tick.x).toBeGreaterThanOrEqual(44);
    }
  });

  it("grows taller with its categories rather than squeezing its bars", () => {
    const rows = (count: number) =>
      chart({
        blockId: "rows",
        schemaVersion: 33,
        kind: "chart",
        chartType: "bar",
        orientation: "horizontal",
        series: [
          {
            seriesId: "s",
            label: "S",
            points: Array.from({ length: count }, (_, index) => ({
              x: `Row ${String(index)}`,
              y: index + 1,
            })),
          },
        ],
      });
    const few = layoutCanvasHorizontalBars({ block: rows(3), width: 600 });
    const many = layoutCanvasHorizontalBars({ block: rows(12), width: 600 });
    expect(many.height).toBeGreaterThan(few.height);
    expect(many.bars[0]?.height).toBe(few.bars[0]?.height);
  });
});

describe("chart readings", () => {
  it("writes the unit after the shared number reading", () => {
    expect(formatCanvasChartReading(1.17, { unit: "ms" }, "en-US")).toBe("1.17 ms");
    expect(formatCanvasChartReading(1_360_000, { format: "compact" }, "en-US")).toBe("1.36M");
  });

  it("writes readings side by side to the places the most precise one needs", () => {
    expect(canvasChartReadingDecimals([8, 7.5, 6.25])).toBe(2);
    expect(canvasChartReadingDecimals([8, 12])).toBe(0);
    // A float's noise never adds places, and a plain number stops at three.
    expect(canvasChartReadingDecimals([8.1 - 7.2, 1.23456])).toBe(3);
    expect(canvasChartReadingDecimals([Number.NaN, 1e21, 2.5])).toBe(1);
    expect(formatCanvasChartReading(8, { decimals: 1 }, "en-US")).toBe("8.0");
    expect(formatCanvasChartReading(8, { decimals: 1, unit: "pts" }, "en-US")).toBe("8.0 pts");
    // A format that sets its own places keeps them.
    expect(formatCanvasChartReading(0.5, { decimals: 2, format: "percent" }, "en-US")).toBe("50%");
  });
});

describe("metric target", () => {
  it("judges a metric against its target only when its direction says which side is good", () => {
    expect(canvasMetricTargetStanding({ value: 1.17, target: 8.33, goodDirection: "down" })).toBe(
      "met",
    );
    expect(canvasMetricTargetStanding({ value: 33.3, target: 16.67, goodDirection: "down" })).toBe(
      "missed",
    );
    expect(canvasMetricTargetStanding({ value: 900, target: 1000, goodDirection: "up" })).toBe(
      "missed",
    );
    expect(canvasMetricTargetStanding({ value: 8.33, target: 8.33, goodDirection: "down" })).toBe(
      "met",
    );
    expect(canvasMetricTargetStanding({ value: 3, target: 4, goodDirection: "neutral" })).toBe(
      undefined,
    );
    expect(canvasMetricTargetStanding({ value: "n/a", target: 4, goodDirection: "up" })).toBe(
      undefined,
    );
  });
});
