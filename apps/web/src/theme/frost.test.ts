import { deflateSync } from "node:zlib";
import { AppBackgroundLandscape } from "@octant/contracts/theme";
import { describe, expect, it } from "vitest";
import { frostOf, type Pixels } from "./frost";
import { printLandscape } from "./landscape";

const DOT = 4;
/** The frost of a landscape behind a large window. */
const frostBehind = (kind: AppBackgroundLandscape, dark: boolean): Pixels => {
  const [width, height] = [1920, 1080];
  const composed = Math.round(height * 0.55);
  const print = {
    kind,
    dark,
    grey: false,
    waits: true,
    cell: DOT,
    levels: 8,
    width,
    height,
  } as const;
  const picture = printLandscape({ ...print, pose: "whole", composed, sky: height - composed });
  return frostOf(picture, DOT);
};

/** About what a picture weighs as a PNG: each row written as how it differs from the one over it. */
const weight = ({ columns, rgba, rows }: Pixels): number => {
  const bytes: Array<number> = [];
  for (let row = 0; row < rows; row += 1) {
    bytes.push(2);
    for (let at = 0; at < columns * 4; at += 1) {
      const here = row * columns * 4 + at;
      bytes.push(((rgba[here] ?? 0) - (rgba[here - columns * 4] ?? 0)) & 255);
    }
  }
  return deflateSync(Uint8Array.from(bytes)).length;
};

describe("frostOf", () => {
  it("is one small cell for each 16 pixels of the window, whatever the size of the dots", () => {
    for (const dot of [3, 4, 6]) {
      const [columns, rows] = [Math.ceil(960 / dot), Math.ceil(480 / dot)];
      const flat = new Uint8ClampedArray(columns * rows * 4).fill(90);
      const frost = frostOf({ columns, rows, rgba: flat }, dot);
      expect(Math.abs(frost.columns - 60)).toBeLessThanOrEqual(7);
      expect(Math.abs(frost.rows - 30)).toBeLessThanOrEqual(4);
      // An even picture is as even through it, to its very edge.
      for (let at = 0; at < frost.rgba.length; at += 4)
        expect([...frost.rgba.slice(at, at + 4)]).toEqual([90, 90, 90, 255]);
    }
  });

  it("spreads one bright spot so far that nothing is left of its shape", () => {
    const [columns, rows] = [240, 160];
    const rgba = new Uint8ClampedArray(columns * rows * 4);
    for (let row = 78; row < 82; row += 1)
      rgba.fill(255, (row * columns + 118) * 4, (row * columns + 122) * 4);
    const { rgba: frost } = frostOf({ columns, rows, rgba }, DOT);
    expect(Math.max(...frost.filter((_, at) => at % 4 === 0))).toBeLessThan(10);
  });

  it.each(AppBackgroundLandscape.literals)(
    "has no band to see in %s, and is light to carry",
    (kind) => {
      for (const dark of [true, false]) {
        const frost = frostBehind(kind, dark);
        const { columns, rgba, rows } = frost;
        let steepest = 0;
        for (let at = 0; at < columns * rows; at += 1)
          for (const next of [at % columns === columns - 1 ? at : at + 1, at + columns])
            for (let channel = 0; channel < 3 && next < columns * rows; channel += 1)
              steepest = Math.max(
                steepest,
                Math.abs((rgba[at * 4 + channel] ?? 0) - (rgba[next * 4 + channel] ?? 0)),
              );
        // The thinnest sheet lets a third of a step through, spread over 16 pixels.
        expect(steepest * 0.32).toBeLessThan(8);
        expect(weight(frost)).toBeLessThan(12_000);
      }
    },
  );
});
