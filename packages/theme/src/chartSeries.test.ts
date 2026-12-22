import { describe, expect, it } from "vitest";
import { CHART_SERIES_HUES, chartSeriesColors } from "./chartSeries";
import { contrastRatio, hexToOklch } from "./color";
import { getDefaultToken } from "./tokens";

/**
 * The amber and yellow band of the hue circle (oklch degrees), the same band
 * a Project's mark never takes, because amber means something is held.
 */
const AMBER_BAND = { from: 50, to: 120 } as const;

describe("chart series", () => {
  it("assigns six hues in a fixed order, blue then orange first", () => {
    expect(CHART_SERIES_HUES.map((hue) => hue.name)).toEqual([
      "blue",
      "orange",
      "teal",
      "rose",
      "violet",
      "green",
    ]);
    expect(chartSeriesColors("light")).toHaveLength(6);
    expect(chartSeriesColors("dark")).toHaveLength(6);
  });

  it.each(["light", "dark"] as const)(
    "draws every %s series at 3:1 or more against the workspace",
    (mode) => {
      const workspace = getDefaultToken("workspace", mode);
      for (const color of chartSeriesColors(mode)) {
        expect(contrastRatio(color, workspace)).toBeGreaterThanOrEqual(3);
      }
    },
  );

  it.each(["light", "dark"] as const)("draws no %s series in amber or yellow", (mode) => {
    // The band holds the warning tone itself, so a series never reads as one.
    const warning = hexToOklch(getDefaultToken("warning-border", mode)).h;
    expect(warning).toBeGreaterThan(AMBER_BAND.from);
    expect(warning).toBeLessThan(AMBER_BAND.to);
    for (const color of chartSeriesColors(mode)) {
      const { h } = hexToOklch(color);
      expect(h < AMBER_BAND.from || h > AMBER_BAND.to, `${color} at ${String(h)}°`).toBe(true);
    }
  });
});
