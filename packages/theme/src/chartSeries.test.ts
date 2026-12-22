import { describe, expect, it } from "vitest";
import {
  CHART_SERIES_AMBER_BAND,
  CHART_SERIES_HUES,
  chartSeriesColors,
  readsAsAmber,
} from "./chartSeries";
import { contrastRatio, hexToOklch } from "./color";
import { getDefaultToken } from "./tokens";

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
    const warning = getDefaultToken("warning-border", mode);
    expect(hexToOklch(warning).h).toBeGreaterThan(CHART_SERIES_AMBER_BAND.from);
    expect(hexToOklch(warning).h).toBeLessThan(CHART_SERIES_AMBER_BAND.to);
    expect(readsAsAmber(warning)).toBe(true);
    for (const color of chartSeriesColors(mode)) {
      expect(readsAsAmber(color), `${color} at ${String(hexToOklch(color).h)}°`).toBe(false);
    }
  });

  it("calls a grey, black or white never amber, whatever its hue", () => {
    expect(readsAsAmber("#000000")).toBe(false);
    expect(readsAsAmber("#ffffff")).toBe(false);
    expect(readsAsAmber("#7a7870")).toBe(false);
    expect(readsAsAmber("#a16207")).toBe(true);
    expect(readsAsAmber("#fbbf24")).toBe(true);
  });
});
