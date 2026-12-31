/**
 * How bright a background may get, so every word laid on it can be read.
 *
 * A background is drawn over the whole window and each region lays its own
 * veil on it: the stage in the page colour, the sidebar in its own. The theme
 * picks inks that read on both paints and on each paint lifted a step towards
 * its ink (`stageLit`, `sidebarLit`). The functions here hold a pattern, a
 * print or a picture inside that step, so the inks hold wherever the text
 * lands, in every theme and with every effect.
 *
 * PrintedGround's shader mirrors `settleGround`.
 */
import { parseHexColor } from "@octant/theme/color";
import { mixHex } from "@octant/theme/contrast";
import type { GroundPicture } from "./groundPrint";

/** Red, green and blue in 0..1. */
export type Rgb = readonly [number, number, number];

type Scheme = "light" | "dark";

/** How much of a region its own paint covers, over a background. */
export const GROUND_VEIL = {
  // A transcript needs as much separation from a pattern as a sidebar row.
  light: { stage: 0.82, sidebar: 0.82, stageDense: 0.9, sidebarDense: 0.92 },
  dark: { stage: 0.78, sidebar: 0.78, stageDense: 0.88, sidebarDense: 0.9 },
} as const;

/** How far towards the strong ink a background may push a region's paint. */
export const GROUND_LIFT = { light: 0.1, dark: 0.12 } as const;

/** One region a background shows through: its paint, its veil and its limit. */
export interface GroundRegion {
  readonly paint: string;
  readonly veil: number;
  readonly lit: string;
}

export interface GroundRegions {
  readonly dark: boolean;
  readonly stage: GroundRegion;
  readonly sidebar: GroundRegion;
}

export function groundRegions(
  colors: {
    readonly canvas: string;
    readonly sidebar: string;
    readonly stageLit: string;
    readonly sidebarLit: string;
  },
  scheme: Scheme,
): GroundRegions {
  const veil = GROUND_VEIL[scheme];
  return {
    dark: scheme === "dark",
    stage: { paint: colors.canvas, veil: veil.stage, lit: colors.stageLit },
    sidebar: { paint: colors.sidebar, veil: veil.sidebar, lit: colors.sidebarLit },
  };
}

export function hexToRgb(hex: string): Rgb {
  const { r, g, b } = parseHexColor(hex);
  return [r / 255, g / 255, b / 255];
}

function blend(from: Rgb, to: Rgb, amount: number): Rgb {
  const part = (index: 0 | 1 | 2) => from[index] + (to[index] - from[index]) * amount;
  return [part(0), part(1), part(2)];
}

export function groundLuminance(colour: Rgb): number {
  const linear = (value: number) =>
    value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  return 0.2126 * linear(colour[0]) + 0.7152 * linear(colour[1]) + 0.0722 * linear(colour[2]);
}

/** The luminance a region shows where the background under its veil is `colour`. */
export function veiledLuminance(colour: Rgb, region: GroundRegion): number {
  return groundLuminance(blend(colour, hexToRgb(region.paint), region.veil));
}

const STEPS = 12;
const TOLERANCE = 1e-5;

/** The largest amount in 0..1 that `fits`, where 0 always does. */
function largest(fits: (amount: number) => boolean): number {
  if (fits(1)) return 1;
  let low = 0;
  let high = 1;
  for (let step = 0; step < STEPS; step += 1) {
    const middle = (low + high) / 2;
    if (fits(middle)) low = middle;
    else high = middle;
  }
  return low;
}

/**
 * Calms a background colour until both regions stay inside their limit. Quiet
 * colours pass untouched; the further one stands out, the closer it is held to
 * the limit without reaching it, so a glow keeps its slope instead of
 * flattening into a patch. Dark grounds
 * dim the colour, which keeps its hue; light ones fade it into the page.
 */
export function settleGround(colour: Rgb, regions: GroundRegions): Rgb {
  const { dark, stage, sidebar } = regions;
  const limits = [stage, sidebar].map((region) => {
    const rest = groundLuminance(hexToRgb(region.paint));
    const room = groundLuminance(hexToRgb(region.lit)) - rest;
    const push = Math.max(0, (veiledLuminance(colour, region) - rest) / room);
    return { region, limit: rest + room * (1 - Math.exp(-1.5 * push)) };
  });
  const page: Rgb = dark ? [0, 0, 0] : hexToRgb(stage.paint);
  const amount = largest((candidate) =>
    limits.every(({ region, limit }) => {
      const shown = veiledLuminance(blend(page, colour, candidate), region);
      return dark ? shown <= limit + TOLERANCE : shown >= limit - TOLERANCE;
    }),
  );
  return blend(page, colour, amount);
}

/**
 * How strongly a picture may be drawn over the page when `peak` is its
 * brightest spot (its darkest, on a light page). A photo can hold anything, so
 * its peak is white or black.
 */
export function pictureOpacity(peak: string, regions: GroundRegions): number {
  const { dark, stage, sidebar } = regions;
  const page = hexToRgb(stage.paint);
  const spot = hexToRgb(peak);
  return largest((opacity) =>
    [stage, sidebar].every((region) => {
      const shown = veiledLuminance(blend(page, spot, opacity), region);
      const limit = groundLuminance(hexToRgb(region.lit));
      return dark ? shown <= limit : shown >= limit;
    }),
  );
}

/**
 * How bright a background is on average at the top of the page, from the bare
 * paint (0) to its limit (1). Measured from the renderer, where it is much the
 * same in every theme and in light and dark.
 */
const TOP_LIFT: Readonly<Partial<Record<GroundPicture, number>>> = {
  plain: 0,
  signal: 0,
  "pattern-horizon": 0,
  "pattern-waves": 0.25,
  "pattern-topo": 0.45,
  "pattern-dots": 0.45,
  "pattern-grid": 0.5,
  "pattern-weave": 0.6,
  "pattern-mesh": 0.8,
};

/** How strongly the accent, laid flat on the page, passes for the background. */
export function averageTint(
  picture: GroundPicture,
  accent: string,
  regions: GroundRegions,
): number {
  return pictureOpacity(accent, regions) * (TOP_LIFT[picture] ?? 0.5);
}

/**
 * The paint for what hides rows at the top of the stage, so it passes for the
 * background there. The bare paint was a dark band across a glowing one.
 */
export function topTone(
  picture: GroundPicture,
  colors: Parameters<typeof groundRegions>[0] & { readonly accent: string },
  scheme: Scheme,
): string {
  const regions = groundRegions(colors, scheme);
  const shown = averageTint(picture, colors.accent, regions) * (1 - regions.stage.veil);
  return mixHex(colors.canvas, colors.accent, shown);
}
