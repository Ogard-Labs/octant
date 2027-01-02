/**
 * The pure half of the printed ground: the same ordered threshold, effect
 * limits and cover fit the desktop uses, so a picture prints identically on
 * both. The shader in PrintedGround.tsx mirrors `bayerThreshold`, and its
 * ASCII print reads the desktop's own glyph table through `asciiGlyphRows`.
 */

import { AppBackgroundLandscape } from "@octant/contracts/theme";
import { ASCII_GLYPH_ROWS, asciiCell } from "@octant/domain/ascii-print";
import type { ImageSourcePropType } from "react-native";

/** Theme-adaptive procedural GPU patterns drawn directly in PrintedGround. */
export type GroundPattern =
  | "pattern-horizon"
  | "pattern-mesh"
  | "pattern-topo"
  | "pattern-waves"
  | "pattern-grid"
  | "pattern-dots"
  | "pattern-weave";

export const GROUND_PATTERNS: ReadonlyArray<GroundPattern> = [
  "pattern-horizon",
  "pattern-mesh",
  "pattern-topo",
  "pattern-waves",
  "pattern-grid",
  "pattern-dots",
  "pattern-weave",
];

/** The desktop's landscapes, in points of light on the page (`landscape.ts`). */
export type GroundLandscape = `landscape-${AppBackgroundLandscape}`;

export const GROUND_LANDSCAPES: ReadonlyArray<GroundLandscape> =
  AppBackgroundLandscape.literals.map((kind) => `landscape-${kind}` as const);

export function isGroundLandscape(value: unknown): value is GroundLandscape {
  return typeof value === "string" && GROUND_LANDSCAPES.some((landscape) => landscape === value);
}

/** The landscape a background is, or none where it is something else. */
export function landscapeOf(picture: GroundPicture): AppBackgroundLandscape | undefined {
  return AppBackgroundLandscape.literals.find((kind) => picture === `landscape-${kind}`);
}

export type GroundPicture =
  | GroundLandscape
  | "soft-glow"
  | "soft-graphite"
  | "soft-sunset"
  | "signal"
  | "atmosphere"
  | GroundPattern
  | "custom"
  | "plain";

export function isGroundPattern(value: unknown): value is GroundPattern {
  return typeof value === "string" && GROUND_PATTERNS.some((pattern) => pattern === value);
}

/** How a picture or pattern is printed: plain, pixelated, dithered, halftone, scanlines, or ASCII. */
export interface GroundEffect {
  readonly kind: "none" | "pixelate" | "dither" | "halftone" | "scanlines" | "ascii";
  /** Points per cell. */
  readonly cell: number;
  /** Colour steps per channel, for dither. */
  readonly levels: number;
}

export const EFFECT_MIN = 2;
export const EFFECT_MAX = 16;

export const DEFAULT_EFFECT: GroundEffect = { kind: "none", cell: 4, levels: 4 };

function clampStep(value: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(EFFECT_MAX, Math.max(EFFECT_MIN, Math.round(value)));
}

/**
 * Keeps the dials on the integer range the desktop's sliders offer; an ASCII
 * cell is never smaller than a glyph can read, as on the desktop.
 */
export function clampEffect(effect: GroundEffect): GroundEffect {
  const cell = clampStep(effect.cell, DEFAULT_EFFECT.cell);
  return {
    kind: effect.kind,
    cell: effect.kind === "ascii" ? asciiCell(cell) : cell,
    levels: clampStep(effect.levels, DEFAULT_EFFECT.levels),
  };
}

/** The 8x8 ordered threshold in (0, 1), ported from the desktop print. */
export function bayerThreshold(x: number, y: number): number {
  const xy = (x ^ y) & 7;
  const row = y & 7;
  const value =
    ((xy & 1) << 5) |
    ((row & 1) << 4) |
    ((xy & 2) << 2) |
    ((row & 2) << 1) |
    ((xy & 4) >> 1) |
    ((row & 4) >> 2);
  return (value + 0.5) / 64;
}

/**
 * The glyph table flattened for the shader's `uGlyphs` uniform: five rows per
 * ramp level, top row first, each row's bit 4 the leftmost pixel.
 */
export function asciiGlyphRows(): ReadonlyArray<number> {
  return ASCII_GLYPH_ROWS.flat();
}

/**
 * A stable identity for a picture source: the same module or address gives the
 * same key however often the caller rebuilds the source object.
 */
export function sourceKey(source: ImageSourcePropType): string {
  if (typeof source === "number") return `module:${source}`;
  if (!Array.isArray(source) && "uri" in source && typeof source.uri === "string") {
    return `uri:${source.uri}`;
  }
  return "unsupported";
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

export interface CoverFit {
  readonly scale: number;
  /** Where the scaled picture's top-left lands in the viewport. */
  readonly offsetX: number;
  readonly offsetY: number;
}

/** Scale and offset that cover `viewport` with `picture`, centred. */
export function coverFit(viewport: Size, picture: Size): CoverFit {
  const scale = Math.max(viewport.width / picture.width, viewport.height / picture.height);
  return {
    scale,
    offsetX: (viewport.width - picture.width * scale) / 2,
    offsetY: (viewport.height - picture.height * scale) / 2,
  };
}
