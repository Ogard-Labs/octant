import { clamp01, type Grid, type Scene } from "./landscapeField";
import type { Colors } from "./landscapeInk";

export const SNOWFALL_COLORS: Colors = {
  dark: [
    [0, "#12111f"],
    [0.14, "#2a2947"],
    [0.38, "#5a5c8e"],
    [0.64, "#a3aed6"],
    [0.84, "#dfe4f5"],
    [1, "#ffffff"],
  ],
  light: [
    [0, "#737aa6"],
    [0.2, "#a1a8cb"],
    [0.45, "#cbd0e5"],
    [0.72, "#e7eaf4"],
    [1, "#ffffff"],
  ],
};

export interface Winter {
  readonly seed: number;
  readonly horizon: number;
  readonly gain: number;
}

/** Hills under falling snow, and a cabin on one of them. */
export function snowfall(grid: Grid, scene: Winter): Scene {
  return {
    row: (row, out) => {
      const v = (row + 0.5) / grid.unit;
      out.fill(clamp01(Math.exp(-Math.abs(v - scene.horizon) * 4)) * scene.gain);
    },
    parts: [],
  };
}

export const SNOWFALL = {
  low: { seed: 1, horizon: 0.64, gain: 0.5 },
  risen: { seed: 1, horizon: 0.5, gain: 1 },
  whole: { seed: 1, horizon: 0.5, gain: 1 },
} satisfies Record<string, Winter>;
