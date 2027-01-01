import { describe, expect, it } from "vitest";
import {
  CHART_SERIES_AMBER_BAND,
  CHART_SERIES_HUES,
  CHART_SERIES_WARNING_DISTANCE,
  chartSeriesColors,
  readsAsAmber,
} from "./chartSeries";
import { contrastRatio, oklabDistance } from "./color";
import { getDefaultToken } from "./tokens";

describe("chart series", () => {
  it("assigns six hues in a fixed order, blue then gold first", () => {
    expect(CHART_SERIES_HUES.map((hue) => hue.name)).toEqual([
      "blue",
      "gold",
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

  it.each(["light", "dark"] as const)(
    "keeps every %s series apart from what waits for the person",
    (mode) => {
      for (const role of ["warning-border", "warning-text"]) {
        const ember = getDefaultToken(role, mode);
        for (const color of chartSeriesColors(mode)) {
          expect(oklabDistance(color, ember), `${color} beside ${role}`).toBeGreaterThanOrEqual(
            CHART_SERIES_WARNING_DISTANCE,
          );
        }
      }
    },
  );

  it("calls a grey, black or white never amber, whatever its hue", () => {
    expect(CHART_SERIES_AMBER_BAND).toEqual({ from: 50, to: 120 });
    expect(readsAsAmber("#000000")).toBe(false);
    expect(readsAsAmber("#ffffff")).toBe(false);
    expect(readsAsAmber("#7a7870")).toBe(false);
    expect(readsAsAmber("#a16207")).toBe(true);
    expect(readsAsAmber("#fbbf24")).toBe(true);
  });

  it("measures how far apart two colours look", () => {
    expect(oklabDistance("#000000", "#ffffff")).toBeCloseTo(100, 0);
    expect(oklabDistance("#b45309", "#b45309")).toBe(0);
    // Editorial's old rust series and warning tone, which read as one colour.
    expect(oklabDistance("#9a3412", "#92400e")).toBeLessThan(CHART_SERIES_WARNING_DISTANCE);
  });
});
