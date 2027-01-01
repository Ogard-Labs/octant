import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CHART_SERIES_HUES } from "@octant/theme";
import { describe, expect, it } from "vitest";

const webRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const canvasCss = readFileSync(join(webRoot, "styles/canvas.css"), "utf8");
const octantCss = readFileSync(join(webRoot, "styles/octant.css"), "utf8");

describe("canvas chart motion", () => {
  it("turns the mark transition off under reduced motion and when the setting asks", () => {
    const reduceBlock =
      canvasCss.match(/@media \(prefers-reduced-motion: reduce\)\s*\{[^}]*\}/s)?.[0] ?? "";
    expect(reduceBlock).toMatch(/\.canvas-block__chart-mark[^}]*transition:\s*none/);
    expect(canvasCss).toMatch(
      /\[data-octant-reduced-motion="true"\][^{]*\.canvas-block__chart-mark[^{]*\{[^}]*transition:\s*none/,
    );
  });
});

describe("canvas chart series", () => {
  it("draws the series the theme lists, in its order, in each mode", () => {
    // The export and the agent's preview read the theme's list, so the app's
    // stylesheet has to say the same six colours or a chart changes colour
    // on its way to a file.
    const declared = [
      ...octantCss.matchAll(/--oct-series-(\d): light-dark\((#[0-9a-f]{6}), (#[0-9a-f]{6})\);/g),
    ].map((match) => ({ slot: Number(match[1]), light: match[2], dark: match[3] }));
    expect(declared).toEqual(
      CHART_SERIES_HUES.map((hue, index) => ({
        slot: index + 1,
        light: hue.light,
        dark: hue.dark,
      })),
    );
  });
});
