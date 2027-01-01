/**
 * The ASCII print of the phone's ground. Each cell's luminance picks a
 * character from a ramp, and the character is drawn as a 5×5 bitmap, because a
 * GL shader has no font.
 */

/** Characters from empty to dense; a cell's luminance picks one. */
export const ASCII_RAMP = " .:-=+*#%@";

/**
 * Below ten points a 5×5 glyph reads as a checker pattern, not characters: at
 * 6 and 8 points a phone screenshot of the print showed no legible glyph, so
 * an ASCII cell is never smaller than this.
 */
export const ASCII_MIN_CELL = 10;

/** The cell an ASCII print starts at when the saved cell is too small to read. */
export const ASCII_DEFAULT_CELL = 14;

/**
 * How much of the cell's colour the ground between strokes keeps. At 12% the
 * near-black gaps over a light picture made titles laid on it hard to read;
 * keeping half the colour leaves the glyphs visible but quiet.
 */
export const ASCII_GROUND_SHADE = 0.5;

/**
 * One row per entry, top first; bit 4 is the leftmost pixel. Every glyph lights
 * at least as many pixels as the one before it, so the ramp reads darker to
 * brighter.
 */
export const ASCII_GLYPH_ROWS: ReadonlyArray<readonly [number, number, number, number, number]> = [
  [0b00000, 0b00000, 0b00000, 0b00000, 0b00000],
  [0b00000, 0b00000, 0b00000, 0b00000, 0b00100],
  [0b00000, 0b00100, 0b00000, 0b00100, 0b00000],
  [0b00000, 0b00000, 0b01110, 0b00000, 0b00000],
  [0b00000, 0b01110, 0b00000, 0b01110, 0b00000],
  [0b00100, 0b00100, 0b11111, 0b00100, 0b00100],
  [0b00000, 0b10101, 0b01110, 0b10101, 0b00000],
  [0b01010, 0b11111, 0b01010, 0b11111, 0b01010],
  [0b11001, 0b11011, 0b00110, 0b11011, 0b10011],
  [0b01110, 0b10011, 0b10111, 0b10110, 0b01111],
];

/** The cell size an ASCII print draws at, never below `ASCII_MIN_CELL`. */
export function asciiCell(cell: number): number {
  return Math.max(ASCII_MIN_CELL, cell);
}
