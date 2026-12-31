import { deflateSync } from "node:zlib";
import { AppBackgroundLandscape } from "@octant/contracts/theme";
import { describe, expect, it } from "vitest";
import { frostOf, type FrostedPage, type Pixels } from "./frost";
import { printLandscape } from "./landscape";

const DOT = 4;
const DARK: FrostedPage = { mode: "dark", page: "#131417" };
const LIGHT: FrostedPage = { mode: "light" };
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
  return frostOf(picture, DOT, dark ? DARK : LIGHT);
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
  it("is one small cell for each 16 pixels of a light window and 32 of a dark one, whatever the size of the dots", () => {
    for (const [on, cell] of [
      [LIGHT, 16],
      [DARK, 32],
    ] as const)
      for (const dot of [3, 4, 6]) {
        const [columns, rows] = [Math.ceil(960 / dot), Math.ceil(480 / dot)];
        const flat = new Uint8ClampedArray(columns * rows * 4).fill(90);
        const frost = frostOf({ columns, rows, rgba: flat }, dot, on);
        expect(Math.abs(frost.columns - 960 / cell)).toBeLessThanOrEqual(7);
        expect(Math.abs(frost.rows - 480 / cell)).toBeLessThanOrEqual(4);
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
    for (const on of [DARK, LIGHT]) {
      const { rgba: frost } = frostOf({ columns, rows, rgba }, DOT, on);
      expect(Math.max(...frost.filter((_, at) => at % 4 === 0))).toBeLessThan(10);
    }
  });

  it("is no brown stain on a dark page: warm light keeps its light and takes the page's tint, cool light keeps its colour", () => {
    const even = (color: ReadonlyArray<number>, on: FrostedPage) => {
      const [columns, rows] = [40, 40];
      const rgba = new Uint8ClampedArray(columns * rows * 4);
      for (let at = 0; at < rgba.length; at += 4) rgba.set([...color, 255], at);
      return [...frostOf({ columns, rows, rgba }, DOT, on).rgba.slice(0, 3)];
    };
    const luma = ([red = 0, green = 0, blue = 0]: ReadonlyArray<number>) =>
      0.2126 * red + 0.7152 * green + 0.0722 * blue;
    const sunset = [201, 111, 69];
    const [red = 0, , blue = 0] = even(sunset, DARK);
    // The page is a little blue, and so is what the sunset leaves on it.
    expect(red - blue).toBeLessThan(2);
    expect(Math.abs(luma(even(sunset, DARK)) - luma(sunset))).toBeLessThan(4);
    for (const cool of [
      [31, 106, 98],
      [62, 93, 140],
    ])
      expect(even(cool, DARK)).toEqual(cool);
    // Daylight on a light page is warm, and stays so.
    expect(even(sunset, LIGHT)).toEqual(sunset);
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
