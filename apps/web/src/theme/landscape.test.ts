import { describe, expect, it } from "vitest";
import { printLandscape, type LandscapePrint, type PrintedLandscape } from "./landscape";

const KINDS = ["ridges", "dunes", "aurora", "fjord"] as const;
const SHADES = 8;

const RISEN: LandscapePrint = {
  kind: "ridges",
  pose: "risen",
  dark: true,
  grey: false,
  width: 900,
  height: 450,
  composed: 450,
  cell: 3,
  levels: SHADES,
};
const LOW = { ...RISEN, pose: "low", height: 150, composed: 150 } as const;

type Dot = readonly [red: number, green: number, blue: number];

/** The dots that are drawn in one row; where the page shows through there is none. */
function dotsIn(picture: PrintedLandscape, row: number): ReadonlyArray<Dot & { column: number }> {
  return Array.from({ length: picture.columns }, (_, column) => {
    const at = (row * picture.columns + column) * 4;
    const [red = 0, green = 0, blue = 0, there = 0] = picture.rgba.slice(at, at + 4);
    return there === 0 ? undefined : Object.assign([red, green, blue] as const, { column });
  }).filter((dot) => dot !== undefined);
}

const allDots = (picture: PrintedLandscape) =>
  Array.from({ length: picture.rows }, (_, row) => dotsIn(picture, row)).flat();
const lightOf = ([red, green, blue]: Dot) => 0.2126 * red + 0.7152 * green + 0.0722 * blue;
const mean = (values: ReadonlyArray<number>) =>
  values.reduce((sum, value) => sum + value, 0) / values.length;
const shadesOf = (picture: PrintedLandscape) =>
  new Set(allDots(picture).map((dot) => dot.join(" "))).size;
const samePicture = (one: Uint8ClampedArray, other: Uint8ClampedArray) =>
  Buffer.compare(new Uint8Array(one), new Uint8Array(other)) === 0;

describe("printLandscape", () => {
  it.each(KINDS)("draws %s the same every time, one color to a dot", (kind) => {
    const picture = printLandscape({ ...RISEN, kind });
    expect([picture.columns, picture.rows]).toEqual([300, 150]);
    expect(samePicture(picture.rgba, printLandscape({ ...RISEN, kind }).rgba)).toBe(true);
    expect(shadesOf(picture)).toBeLessThanOrEqual(SHADES);
  });

  it.each(KINDS)("ends %s in the page over it, and is whole at the pane's foot", (kind) => {
    for (const print of [LOW, RISEN]) {
      const picture = printLandscape({ ...print, kind });
      expect(dotsIn(picture, 0)).toHaveLength(0);
      expect(dotsIn(picture, picture.rows - 1).length).toBeGreaterThan(picture.columns * 0.99);
    }
    // Behind everything it fills its frame.
    expect(dotsIn(printLandscape({ ...RISEN, kind, pose: "whole" }), 0)).toHaveLength(300);
  });

  it.each(KINDS)(
    "keeps the light of %s down at rest, and has it up where something waits",
    (kind) => {
      // The lightest shade is the light's own, and a thread at rest has none of it.
      expect(shadesOf(printLandscape({ ...LOW, kind }))).toBeLessThan(SHADES);
      expect(shadesOf(printLandscape({ ...RISEN, kind }))).toBe(SHADES);
    },
  );

  it.each(["ridges", "dunes", "fjord"] as const)("stands the sun of %s over the middle", (kind) => {
    const dots = allDots(printLandscape({ ...RISEN, kind }));
    const lightest = Math.max(...dots.map(lightOf));
    const sun = dots.filter((dot) => lightOf(dot) > lightest - 1).map(({ column }) => column);
    expect(Math.abs(mean(sun) - 150)).toBeLessThan(3);
  });

  it.each(KINDS)("draws %s at dusk in a dark window and by day in a light one", (kind) => {
    const [dusk, day] = [true, false].map((dark) =>
      mean(allDots(printLandscape({ ...RISEN, kind, dark })).map(lightOf)),
    );
    expect(dusk).toBeLessThan(90);
    expect(day).toBeGreaterThan(150);
  });

  it.each(KINDS)(
    "draws %s in greys alone for a window that shows no color, in the same light",
    (kind) => {
      for (const dark of [true, false]) {
        const color = allDots(printLandscape({ ...RISEN, kind, dark }));
        const grey = allDots(printLandscape({ ...RISEN, kind, dark, grey: true }));
        expect(grey.every(([red, green, blue]) => red === green && green === blue)).toBe(true);
        // What was the sun is still the lightest thing in the picture.
        const lightest = (dots: typeof color) => {
          const most = Math.max(...dots.map(lightOf));
          return dots.flatMap((dot, at) => (lightOf(dot) > most - 1 ? [at] : []));
        };
        expect(lightest(grey)).toEqual(lightest(color));
      }
    },
  );

  it.each(KINDS)("puts more sky over %s and moves nothing under it", (kind) => {
    const whole = { ...RISEN, kind, pose: "whole" } as const;
    const plain = printLandscape(whole);
    const under = printLandscape({ ...whole, height: 450 + 240, sky: 240 });
    expect(under.rows).toBe(150 + 80);
    expect(samePicture(under.rgba.slice(-plain.rgba.length), plain.rgba)).toBe(true);
    // The sky it adds is there from edge to edge.
    expect(dotsIn(under, 0)).toHaveLength(300);
  });

  it.each(KINDS)(
    "keeps the open sky of %s lighter than the land by day, and dark by night",
    (kind) => {
      const sky = (dark: boolean) => {
        const picture = printLandscape({
          ...RISEN,
          kind,
          dark,
          pose: "whole",
          height: 450 + 480,
          sky: 480,
        });
        const shades = allDots(picture).map(lightOf);
        const [darkest, lightest] = [Math.min(...shades), Math.max(...shades)];
        const top = Array.from({ length: 24 }, (_, row) => dotsIn(picture, row)).flat();
        return (mean(top.map(lightOf)) - darkest) / (lightest - darkest);
      };
      expect(sky(false)).toBeGreaterThan(0.25);
      expect(sky(true)).toBeLessThan(0.15);
    },
  );

  it("goes on at the foot of a taller picture, and moves nothing over it", () => {
    const short = printLandscape(RISEN);
    const tall = printLandscape({ ...RISEN, height: 600 });
    expect(tall.rows).toBe(200);
    expect(samePicture(tall.rgba.slice(0, short.rgba.length), short.rgba)).toBe(true);
  });
});
