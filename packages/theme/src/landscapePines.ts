import { clamp01, type Grid, type Scene } from "./landscapeField";
import type { Colors } from "./landscapeInk";

export const PINES_COLORS: Colors = {
  dark: [
    [0, "#0b1412"],
    [0.14, "#15302a"],
    [0.38, "#2f6049"],
    [0.64, "#7cb083"],
    [0.84, "#cfe3b6"],
    [1, "#fbfde8"],
  ],
  light: [
    [0, "#4b7262"],
    [0.2, "#7fa48f"],
    [0.45, "#b0cbb5"],
    [0.72, "#d8e6d4"],
    [1, "#fcfdf6"],
  ],
};

export interface Forest {
  readonly seed: number;
  readonly horizon: number;
  readonly gain: number;
}

/** Spruces row behind row with mist between them. */
export function pines(grid: Grid, scene: Forest): Scene {
  return {
    row: (row, out) => {
      const v = (row + 0.5) / grid.unit;
      out.fill(clamp01(Math.exp(-Math.abs(v - scene.horizon) * 4)) * scene.gain);
    },
    parts: [],
  };
}

export const PINES = {
  low: { seed: 1, horizon: 0.64, gain: 0.5 },
  risen: { seed: 1, horizon: 0.5, gain: 1 },
  whole: { seed: 1, horizon: 0.5, gain: 1 },
} satisfies Record<string, Forest>;
