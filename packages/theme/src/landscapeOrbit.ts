import { clamp01, type Grid, type Scene } from "./landscapeField";
import type { Colors } from "./landscapeInk";

export const ORBIT_COLORS: Colors = {
  dark: [
    [0, "#0d0b1a"],
    [0.14, "#231b45"],
    [0.38, "#54408f"],
    [0.64, "#a183d9"],
    [0.84, "#e3c9f5"],
    [1, "#fff6ff"],
  ],
  light: [
    [0, "#6f5f9c"],
    [0.2, "#9d8fc3"],
    [0.45, "#c9bfe0"],
    [0.72, "#e6def0"],
    [1, "#fdfaff"],
  ],
};

export interface Space {
  readonly seed: number;
  readonly horizon: number;
  readonly gain: number;
}

/** A world seen from over another one. */
export function orbit(grid: Grid, scene: Space): Scene {
  return {
    row: (row, out) => {
      const v = (row + 0.5) / grid.unit;
      out.fill(clamp01(Math.exp(-Math.abs(v - scene.horizon) * 4)) * scene.gain);
    },
    parts: [],
  };
}

export const ORBIT = {
  low: { seed: 1, horizon: 0.64, gain: 0.5 },
  risen: { seed: 1, horizon: 0.5, gain: 1 },
  whole: { seed: 1, horizon: 0.5, gain: 1 },
} satisfies Record<string, Space>;
