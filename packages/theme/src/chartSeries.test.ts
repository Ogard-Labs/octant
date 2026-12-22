import { describe, expect, it } from "vitest";
import { CHART_SERIES_HUES, chartSeriesColors } from "./chartSeries";
import { contrastRatio, hexToOklch } from "./color";
import { getDefaultToken } from "./tokens";

const hueDistance = (a: number, b: number): number => {
  const distance = Math.abs(a - b) % 360;
  return distance > 180 ? 360 - distance : distance;
};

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

  it.each(["light", "dark"] as const)(
    "keeps every %s series clear of the warning tone's amber",
    (mode) => {
      const warning = hexToOklch(getDefaultToken("warning-border", mode)).h;
      for (const color of chartSeriesColors(mode)) {
        expect(hueDistance(hexToOklch(color).h, warning)).toBeGreaterThanOrEqual(25);
      }
    },
  );
});
