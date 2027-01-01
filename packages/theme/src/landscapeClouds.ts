import { clamp01, type Grid, type Scene } from "./landscapeField";
import type { Colors } from "./landscapeInk";

export const CLOUDS_COLORS: Colors = {
  dark: [
    [0, "#1a1120"],
    [0.14, "#3a2241"],
    [0.38, "#7d4565"],
    [0.64, "#cf7f86"],
    [0.84, "#f6bfa2"],
    [1, "#fff1df"],
  ],
  light: [
    [0, "#a87f96"],
    [0.2, "#c9a3b2"],
    [0.45, "#e3c7cb"],
    [0.72, "#f4e1da"],
    [1, "#fffaf3"],
  ],
};

export interface Sky {
  readonly seed: number;
  readonly horizon: number;
  readonly gain: number;
}

/** A sea of clouds with the light behind it. */
export function clouds(grid: Grid, scene: Sky): Scene {
  return {
    row: (row, out) => {
      const v = (row + 0.5) / grid.unit;
      out.fill(clamp01(Math.exp(-Math.abs(v - scene.horizon) * 4)) * scene.gain);
    },
    parts: [],
  };
}

export const CLOUDS = {
  low: { seed: 1, horizon: 0.64, gain: 0.5 },
  risen: { seed: 1, horizon: 0.5, gain: 1 },
  whole: { seed: 1, horizon: 0.5, gain: 1 },
} satisfies Record<string, Sky>;
