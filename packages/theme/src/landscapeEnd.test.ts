import { describe, expect, it } from "vitest";
import { printLandscape } from "./landscape";
import { thinOut } from "./landscapeEnd";
import { filling } from "./landscapeFrame";

const CELL = 4;
const SIZE = { width: 400, height: 320 };

/** How much of each line across a picture's length is there once it has ended, line by line. */
function ended(at: "side" | "foot"): ReadonlyArray<number> {
  const picture = printLandscape({
    ...filling(SIZE.height, 0.6),
    kind: "ridges",
    dark: true,
    grey: false,
    width: SIZE.width,
    cell: CELL,
    levels: 8,
  });
  const dots = new Uint32Array(picture.rgba.buffer);
  // A full picture, so that each dot which is gone has gone at its end.
  dots.fill(0xffffffff);
  thinOut(picture, SIZE, { at, over: 80, cell: CELL });
  const { columns, rows } = picture;
  const [lines, across] = at === "foot" ? [rows, columns] : [columns, rows];
  return Array.from({ length: lines }, (_, line) => {
    let there = 0;
    for (let place = 0; place < across; place += 1)
      if (dots[at === "foot" ? line * columns + place : place * columns + line] !== 0) there += 1;
    return there / across;
  });
}

describe("where a picture ends", () => {
  it.each(["side", "foot"] as const)(
    "thins out to nothing at its %s, and is whole before",
    (at) => {
      const lines = ended(at);
      const begins = lines.length - 80 / CELL;
      for (const there of lines.slice(0, begins - 8)) expect(there).toBe(1);
      const middle = lines[begins + 10] ?? 0;
      expect(middle).toBeGreaterThan(0.2);
      expect(middle).toBeLessThan(0.9);
      expect(lines.at(-1)).toBeLessThan(0.1);
    },
  );
});
