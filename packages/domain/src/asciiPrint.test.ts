import { describe, expect, it } from "vitest";
import { ASCII_GLYPH_ROWS, ASCII_RAMP, asciiCell } from "./asciiPrint";

/** How many of a glyph's twenty-five pixels are lit. */
function litCount(rows: ReadonlyArray<number>): number {
  return rows.reduce(
    (count, row) => count + [...row.toString(2)].filter((bit) => bit === "1").length,
    0,
  );
}

describe("ASCII print", () => {
  it("has one glyph per ramp character, each at least as dense as the one before", () => {
    expect(ASCII_GLYPH_ROWS).toHaveLength(ASCII_RAMP.length);
    const counts = ASCII_GLYPH_ROWS.map(litCount);
    expect(counts[0]).toBe(0);
    for (let level = 1; level < counts.length; level += 1) {
      expect(counts[level]).toBeGreaterThanOrEqual(counts[level - 1] ?? 0);
    }
    expect(counts.at(-1)).toBeGreaterThan(counts.at(-2) ?? 0);
  });

  it("never prints a cell smaller than ten points", () => {
    expect(asciiCell(2)).toBe(10);
    expect(asciiCell(12)).toBe(12);
  });
});
