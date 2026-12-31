import { describe, expect, it } from "vitest";
import {
  openLandscape,
  printLandscape,
  type LandscapePrint,
  type PrintedLandscape,
} from "./landscape";

const KINDS = ["ridges", "dunes", "aurora", "fjord", "lighthouse", "undersea"] as const;
/** The ones whose light is a sun, a moon or the sky's own. */
const SKIES = ["ridges", "dunes", "aurora", "fjord"] as const;
/** The ones with a lamp in them, in the colour of what waits. */
const LAMPS = ["lighthouse", "undersea"] as const;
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

/**
 * The dots of one row. Where a picture has ended there is none, not even a
 * see-through one, which still has the colour its frost is made of.
 */
function dotsIn(picture: PrintedLandscape, row: number): ReadonlyArray<Dot & { column: number }> {
  return Array.from({ length: picture.columns }, (_, column) => {
    const at = (row * picture.columns + column) * 4;
    const [red = 0, green = 0, blue = 0, there = 0] = picture.rgba.slice(at, at + 4);
    return red + green + blue + there === 0
      ? undefined
      : Object.assign([red, green, blue] as const, { column });
  }).filter((dot) => dot !== undefined);
}

const allDots = (picture: PrintedLandscape) =>
  Array.from({ length: picture.rows }, (_, row) => dotsIn(picture, row)).flat();
const lightOf = ([red, green, blue]: Dot) => 0.2126 * red + 0.7152 * green + 0.0722 * blue;
const mean = (values: ReadonlyArray<number>) =>
  values.reduce((sum, value) => sum + value, 0) / values.length;
const shadesOf = (picture: PrintedLandscape) =>
  new Set(allDots(picture).map((dot) => dot.join(" "))).size;
/** The dots in the colour of what waits: far more red than blue. */
const lamplight = (picture: PrintedLandscape) =>
  allDots(picture).filter(([red, , blue]) => red - blue > 40).length;
const samePicture = (one: Uint8ClampedArray, other: Uint8ClampedArray) =>
  Buffer.compare(new Uint8Array(one), new Uint8Array(other)) === 0;

describe("printLandscape", () => {
  it.each(KINDS)("draws %s the same every time, one color to a dot", (kind) => {
    const picture = printLandscape({ ...RISEN, kind });
    expect([picture.columns, picture.rows]).toEqual([300, 150]);
    expect(samePicture(picture.rgba, printLandscape({ ...RISEN, kind }).rgba)).toBe(true);
    // A lit lamp has five shades of its own.
    expect(shadesOf(picture)).toBeLessThanOrEqual(
      SHADES + (SKIES.some((sky) => sky === kind) ? 0 : 5),
    );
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

  it.each(KINDS)("draws %s as points of light, with the page itself between them", (kind) => {
    for (const dark of [true, false]) {
      const page = dark ? "#202126" : "#f4f1ea";
      const ground = dark ? 33 : 241;
      const { rgba } = printLandscape({ ...RISEN, kind, dark, page, pose: "whole" });
      const seen = { most: 0, page: 0 };
      for (let at = 0; at < rgba.length; at += 4) {
        const there = rgba[at + 3] ?? 0;
        const light = lightOf([rgba[at] ?? 0, rgba[at + 1] ?? 0, rgba[at + 2] ?? 0]);
        seen.most = Math.max(seen.most, there);
        if (there === 0) seen.page += 1;
        // By night only what is brighter than the page is there, and by day what is darker.
        else expect(dark ? light > ground : light < ground).toBe(true);
      }
      expect(seen.most).toBeGreaterThan(200);
      expect(seen.page).toBeGreaterThan(rgba.length / 4 / 20);
    }
  });

  it.each(SKIES)(
    "keeps the light of %s down at rest, and has it up where something waits",
    (kind) => {
      // The lightest shade is the light's own, and a thread at rest has none of it.
      expect(shadesOf(printLandscape({ ...LOW, kind }))).toBeLessThan(SHADES);
      expect(shadesOf(printLandscape({ ...RISEN, kind }))).toBe(SHADES);
    },
  );

  it.each(LAMPS)("lights the lamp of %s while something waits, and at no other time", (kind) => {
    for (const dark of [true, false]) {
      const whole = { ...RISEN, kind, dark, pose: "whole" } as const;
      expect(lamplight(printLandscape({ ...LOW, kind, dark }))).toBe(0);
      expect(lamplight(printLandscape(whole))).toBe(0);
      expect(lamplight(printLandscape({ ...RISEN, kind, dark }))).toBeGreaterThan(50);
      expect(lamplight(printLandscape({ ...whole, waits: true }))).toBeGreaterThan(50);
    }
  });

  it.each(LAMPS)(
    "has the lamp of %s beside a card that asks, however narrow the thread",
    (kind) => {
      for (const width of [380, 560, 760, 1100]) {
        const picture = printLandscape({ ...RISEN, kind, width: 1200, aside: width / 2 });
        // The lamp itself is the one warm white in the picture; a star is nearly grey.
        const lamp = allDots(picture).filter(([red, , blue]) => red > 245 && red - blue > 20);
        const at = (mean(lamp.map(({ column }) => column)) - 200) * 3;
        // A card is 680px wide, or leaves 32px at both sides.
        expect(at).toBeGreaterThan(Math.min(340, width / 2 - 32));
        expect(at).toBeLessThan(width / 2 - 12);
      }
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
        if (SKIES.some((sky) => sky === kind)) expect(lightest(grey)).toEqual(lightest(color));
      }
    },
  );

  it.each(KINDS)("puts more sky over %s and moves nothing under it", (kind) => {
    const whole = { ...RISEN, kind, pose: "whole" } as const;
    const plain = printLandscape(whole);
    const under = printLandscape({ ...whole, height: 450 + 240, sky: 240 });
    expect(under.rows).toBe(150 + 80);
    // A star right over the edge may shine a dot into it.
    const from = 2 * plain.columns * 4;
    expect(samePicture(under.rgba.slice(from - plain.rgba.length), plain.rgba.slice(from))).toBe(
      true,
    );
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

/** A start screen's frame, with the place its question and its box stand. */
const START: LandscapePrint = {
  ...RISEN,
  pose: "whole",
  width: 1200,
  height: 900,
  composed: 495,
  sky: 405,
  waits: true,
  quiet: { x: 600, y: 300, across: 340, down: 144 },
};

describe("the quiet place", () => {
  it.each(KINDS)("is calm in %s, in both schemes, and leaves the rest as it was", (kind) => {
    for (const dark of [true, false]) {
      const { quiet: _quiet, ...open } = { ...START, kind, dark };
      const spread = (picture: PrintedLandscape) => {
        const lights: Array<number> = [];
        for (let row = 72; row < 128; row += 1)
          for (const dot of dotsIn(picture, row))
            if (dot.column > 110 && dot.column < 290) lights.push(lightOf(dot));
        return { from: Math.min(...lights), to: Math.max(...lights) };
      };
      const picture = printLandscape({ ...START, kind, dark });
      const calm = spread(picture);
      // Dark words are read there by day and light ones by night.
      if (dark) expect(calm.to).toBeLessThan(80);
      else expect(calm.from).toBeGreaterThan(178);
      const last = picture.rgba.length - picture.columns * 4 * 60;
      expect(samePicture(picture.rgba.slice(last), printLandscape(open).rgba.slice(last))).toBe(
        true,
      );
    }
  });
});

describe("openLandscape", () => {
  it.each(KINDS)("moves %s in small places, and draws nothing else", (kind) => {
    const picture = openLandscape({ ...START, kind });
    const cells = picture.columns * picture.rows;
    let moved = 0;
    let before = picture.rgba.slice();
    for (let beat = 1; beat <= 60; beat += 1) {
      const places = picture.step(beat);
      const told = new Uint8Array(cells);
      for (const { bottom, left, right, top } of places) {
        expect(left >= 0 && top >= 0 && right <= picture.columns && bottom <= picture.rows).toBe(
          true,
        );
        for (let row = top; row < bottom; row += 1)
          told.fill(1, row * picture.columns + left, row * picture.columns + right);
      }
      const after = picture.rgba.slice();
      const [was, is] = [new Uint32Array(before.buffer), new Uint32Array(after.buffer)];
      let silent = 0;
      for (let at = 0; at < cells; at += 1) {
        if (was[at] === is[at]) continue;
        moved += 1;
        if (told[at] === 0) silent += 1;
      }
      expect(silent).toBe(0);
      before = after;
    }
    expect(moved).toBeGreaterThan(0);
  });

  it("leaves no glint on the water of a picture that comes to rest, and has them again when it goes on", () => {
    const print = { ...START, kind: "ridges" } as const;
    const still = new Uint32Array(openLandscape(print).rgba.buffer);
    const picture = openLandscape(print);
    let glints = 0;
    for (let beat = 1; beat <= 60; beat += 1) {
      picture.step(beat);
      const places = picture.rest();
      glints += places.length;
      const now = new Uint32Array(picture.rgba.buffer);
      for (const { bottom, left, right, top } of places)
        for (let row = top; row < bottom; row += 1)
          for (let at = row * picture.columns + left; at < row * picture.columns + right; at += 1)
            expect(now[at]).toBe(still[at]);
      expect(picture.rest()).toEqual([]);
    }
    expect(glints).toBeGreaterThan(20);
    // Told the same beat again, it draws them where they were.
    for (let again = 0; again < 30; again += 1) picture.step(60);
    expect(samePicture(picture.rgba, openLandscape(print, 60).rgba)).toBe(true);
  });

  it.each(KINDS)("draws %s at a beat as it would have come to it", (kind) => {
    const walked = openLandscape({ ...START, kind });
    for (let beat = 1; beat <= 70; beat += 1) walked.step(beat);
    // What was held back for another beat has caught up.
    for (let again = 0; again < 30; again += 1) walked.step(70);
    expect(samePicture(walked.rgba, openLandscape({ ...START, kind }, 70).rgba)).toBe(true);
  });
});
