import { describe, expect, it } from "vitest";
import { DOT_GRID, DOT_GRID_FINE } from "../ui/dotBar";
import {
  USAGE_PLOT_HEIGHT,
  USAGE_SCALE_ROOM,
  usageBarLeft,
  usageDatePlace,
  usagePlot,
} from "./usageChartPlot";

const WIDTHS = [320, 517, 640, 880, 1_204];
const LENGTHS = [1, 7, 14, 30, 90, 365];

describe("where a usage chart's days stand", () => {
  it("fits every length of time between the plot's ends, with each bar on a whole pixel", () => {
    for (const width of WIDTHS) {
      for (const days of LENGTHS) {
        const plot = usagePlot(width, days, 8);
        const lefts = Array.from({ length: days }, (_, index) => usageBarLeft(plot, index));
        const which = `${String(days)} days in ${String(width)}px`;
        expect(
          lefts.every((left) => Number.isInteger(left)),
          which,
        ).toBe(true);
        expect(lefts[0], which).toBeGreaterThanOrEqual(-plot.grid.pitch);
        expect((lefts.at(-1) ?? 0) + plot.bar, which).toBeLessThanOrEqual(
          width - USAGE_SCALE_ROOM + plot.grid.pitch,
        );
      }
    }
  });

  it("takes the small dots only where the days have no room for the large ones", () => {
    expect(usagePlot(880, 30, 8).grid).toBe(DOT_GRID);
    expect(usagePlot(880, 365, 8).grid).toBe(DOT_GRID_FINE);
  });

  it("is a whole number of rows tall with either size", () => {
    expect(USAGE_PLOT_HEIGHT % DOT_GRID.pitch).toBe(0);
    expect(USAGE_PLOT_HEIGHT % DOT_GRID_FINE.pitch).toBe(0);
  });

  it("keeps the same ground between any two days of a long period", () => {
    const plot = usagePlot(883, 90, 8);
    const lefts = Array.from({ length: 90 }, (_, index) => usageBarLeft(plot, index));
    const steps = new Set(lefts.slice(1).map((left, index) => left - (lefts[index] ?? 0)));
    expect(steps.size).toBe(1);
  });

  it("holds the first and the last date inside the plot where they are wider than their day", () => {
    const long = usagePlot(640, 30, 8);
    expect(usageDatePlace(long, 0, 29).textAnchor).toBe("start");
    expect(usageDatePlace(long, 29, 29).textAnchor).toBe("end");
    expect(usageDatePlace(long, 14, 29).textAnchor).toBe("middle");
    expect(usageDatePlace(usagePlot(640, 7, 8), 0, 6).textAnchor).toBe("middle");
  });
});
