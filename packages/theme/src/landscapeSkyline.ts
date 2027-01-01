import { clamp01, type Grid, type Scene } from "./landscapeField";
import type { Colors } from "./landscapeInk";

export const SKYLINE_COLORS: Colors = {
  dark: [
    [0, "#0d0d1c"],
    [0.14, "#1f1c3d"],
    [0.38, "#4a3a74"],
    [0.64, "#a8608f"],
    [0.84, "#f0a59a"],
    [1, "#fff0d9"],
  ],
  light: [
    [0, "#5e6690"],
    [0.2, "#8f97b8"],
    [0.45, "#bfc3d6"],
    [0.72, "#e6dfe2"],
    [1, "#fffaf4"],
  ],
};

export interface City {
  readonly seed: number;
  readonly horizon: number;
  readonly gain: number;
}

/** A city over its water, with its windows lit. */
export function skyline(grid: Grid, scene: City): Scene {
  return {
    row: (row, out) => {
      const v = (row + 0.5) / grid.unit;
      out.fill(clamp01(Math.exp(-Math.abs(v - scene.horizon) * 4)) * scene.gain);
    },
    parts: [],
  };
}

export const SKYLINE = {
  low: { seed: 1, horizon: 0.64, gain: 0.5 },
  risen: { seed: 1, horizon: 0.5, gain: 1 },
  whole: { seed: 1, horizon: 0.5, gain: 1 },
} satisfies Record<string, City>;
