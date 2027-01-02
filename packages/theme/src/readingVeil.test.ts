import { AppBackgroundLandscape } from "@octant/contracts/theme";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "./color";
import { mixHex, paintedRoles, workspaceSurfaces } from "./contrast";
import { frostOf } from "./frost";
import { printLandscape } from "./landscape";
import { resolveThemePresetTokens, THEME_PRESETS } from "./presets";
import {
  drawnInInk,
  extremesOf,
  frostVeil,
  greyAcross,
  photoStrength,
  readingVeil,
  tonesOf,
  USUAL_VEIL,
  type PictureTones,
  type ReadingPage,
} from "./readingVeil";

/** Every page a theme paints, with the ink of its quietest words. */
const PAGES: ReadonlyArray<ReadingPage & { readonly theme: string }> = THEME_PRESETS.flatMap(
  ({ id }) =>
    (["dark", "light"] as const).map((mode) => {
      const tokens = resolveThemePresetTokens(id, mode);
      const surfaces = workspaceSurfaces(tokens, mode);
      const ink = paintedRoles(tokens, surfaces, mode)["text-muted"] ?? "";
      return { theme: `${id} ${mode}`, mode, page: surfaces.base, ink };
    }),
);
const page = (theme: string): ReadingPage => {
  const found = PAGES.find((entry) => entry.theme === theme);
  if (found === undefined) throw new Error(`No theme is called ${theme}.`);
  return found;
};
const DARK = page("system dark");

const grey = (tone: number): string => `#${tone.toString(16).padStart(2, "0").repeat(3)}`;

/** The contrast of a page's ink where a picture's `tone` shows through `veil` per cent of it. */
const reads = ({ page: under, ink }: ReadingPage, tone: number, veil: number): number =>
  contrastRatio(ink, mixHex(under, grey(tone), 1 - veil / 100));

/** The contrast a page's quietest ink has, where a theme gives it less than the 4.5:1 it could have. */
const enough = ({ page: under, ink }: ReadingPage): number =>
  Math.min(4.5, contrastRatio(ink, under));

describe("the veil a thread, a page and Settings are read on", () => {
  it("keeps a page's quietest ink at 4.5:1 over the frost of any picture, in every theme", () => {
    for (const { theme, ...read } of PAGES) {
      for (let tone = 0; tone <= 255; tone += 5) {
        const veil = frostVeil([tone, tone, tone, tone], read);
        expect(veil).toBeLessThanOrEqual(95);
        expect(
          reads(read, tone, veil),
          `${theme} over ${String(tone)} at ${String(veil)}%`,
        ).toBeGreaterThanOrEqual(enough(read) - 0.05);
      }
    }
  });

  it("lets most of a picture through that is near the page, and never less than the sheet of a page", () => {
    expect(frostVeil([18, 19, 24, 26], DARK)).toBe(68);
    expect(frostVeil([18, 40, 150, 200], DARK)).toBeGreaterThan(80);
    // An ink a person set too faint to read anywhere leaves a little of the picture.
    expect(frostVeil([18, 40, 150, 200], { ...DARK, ink: DARK.page })).toBe(95);
  });

  it("is thicker over a picture drawn fainter, whose frost is made of the whole of it", () => {
    const tones: PictureTones = [18, 19, 60, 80];
    const whole = frostVeil(tones, DARK);
    expect(frostVeil(tones, DARK, 0.5)).toBeGreaterThan(whole);
    expect(frostVeil(tones, DARK, 0)).toBe(100);
  });

  it("is one for a picture nobody has read yet, and one for all that Octant draws in the theme's ink", () => {
    const landscape = { kind: "ridges", strength: 1, grey: false };
    for (const ground of [{ kind: "photo" }, { kind: "pixels", landscape }]) {
      expect(drawnInInk(ground)).toBe(false);
      expect(readingVeil(ground, "dark")).toBe(USUAL_VEIL);
    }
    for (const ground of [{ kind: "flowing" }, { kind: "pixels" }]) {
      expect(drawnInInk(ground)).toBe(true);
      expect([readingVeil(ground, "dark"), readingVeil(ground, "light")]).toEqual([90, 80]);
    }
  });

  it.each(AppBackgroundLandscape.literals)(
    "keeps a page's quietest ink at 4.5:1 over the frost of %s, in every theme",
    (kind) => {
      const tones = (dark: boolean) => {
        const picture = printLandscape({
          kind,
          pose: "whole",
          dark,
          grey: false,
          width: 1200,
          height: 720,
          composed: 396,
          sky: 324,
          waits: true,
          cell: 4,
          levels: 8,
        });
        return tonesOf(frostOf(picture, 4, { mode: dark ? "dark" : "light" }).rgba);
      };
      const drawn = { dark: tones(true), light: tones(false) };
      for (const { theme, ...read } of PAGES) {
        const [darkest, , , brightest] = drawn[read.mode];
        const veil = frostVeil(drawn[read.mode], read);
        expect(
          reads(read, read.mode === "dark" ? brightest : darkest, veil),
          `${theme} at ${String(veil)}%`,
        ).toBeGreaterThanOrEqual(enough(read) - 0.05);
      }
    },
  );
});

describe("the words of a start screen", () => {
  it.each(AppBackgroundLandscape.literals)(
    "read at 4.5:1 where %s is quiet for them, in every theme",
    (kind) => {
      const quiet = { x: 600, y: 300, across: 340, down: 144 };
      const [width, height, cell] = [1200, 900, 3];
      for (const mode of ["dark", "light"] as const) {
        const { columns, rgba } = printLandscape({
          kind,
          pose: "whole",
          dark: mode === "dark",
          grey: false,
          width,
          height,
          composed: 495,
          sky: 405,
          waits: true,
          quiet,
          cell,
          levels: 8,
        });
        const dots: Array<ReadonlyArray<number>> = [];
        for (let row = 72; row < 128; row += 1)
          for (let column = 110; column < 290; column += 1)
            dots.push([
              ...rgba.slice((row * columns + column) * 4, (row * columns + column + 1) * 4),
            ]);
        for (const { theme, ...read } of PAGES) {
          if (read.mode !== mode) continue;
          // The page itself shows through as much of a dot as is not there.
          const under = [1, 3, 5].map((at) => Number.parseInt(read.page.slice(at, at + 2), 16));
          const written = new Uint8ClampedArray(
            dots.flatMap(([red = 0, green = 0, blue = 0, there = 0]) => [
              ...[red, green, blue].map(
                (value, at) => (value * there + (under[at] ?? 0) * (255 - there)) / 255,
              ),
              255,
            ]),
          );
          const [darkest, , , brightest] = tonesOf(written);
          const tone = mode === "dark" ? brightest : darkest;
          expect(reads(read, tone, 0), `${theme} on ${String(tone)}`).toBeGreaterThanOrEqual(
            enough(read) - 0.05,
          );
        }
      }
    },
  );
});

describe("a photo behind the window", () => {
  /** How light the photo stands on the page, in greys, where it is drawn so strongly. */
  const shown = ({ page: under }: ReadingPage, tone: number, strength: number): number => {
    const from = Number.parseInt(under.slice(3, 5), 16);
    return from + (tone - from) * strength;
  };

  it("never glares: no snow field in a dark window is lighter, and no night sky in a light one darker, than the window can carry", () => {
    for (const { theme, ...read } of PAGES) {
      const [worst, chosen] = read.mode === "dark" ? [255, 1] : [0, 1];
      const strength = photoStrength(chosen, worst, read);
      const tone = shown(read, worst, strength);
      if (read.mode === "dark") expect(tone, theme).toBeLessThanOrEqual(100);
      else expect(tone, theme).toBeGreaterThanOrEqual(146);
      // It is brought towards the page and never taken away.
      expect(strength, theme).toBeGreaterThan(0.2);
    }
  });

  it("is drawn as strongly as the person chose where it does not glare, or where nothing says how light it is", () => {
    const light = page("system light");
    expect(photoStrength(0.8, 60, DARK)).toBe(0.8);
    expect(photoStrength(0.8, 0, DARK)).toBe(0.8);
    expect(photoStrength(0.8, 200, light)).toBe(0.8);
    expect(photoStrength(0.8, 255, light)).toBe(0.8);
    expect(photoStrength(0.8, undefined, DARK)).toBe(0.8);
    // A person who wants less of a bright one still gets less.
    expect(photoStrength(0.4, 255, DARK)).toBeCloseTo(photoStrength(1, 255, DARK) * 0.4);
  });

  it("is as light as its greys are on the whole", () => {
    const greys = (...tones: ReadonlyArray<number>) =>
      new Uint8ClampedArray(tones.flatMap((tone) => [tone, tone, tone, 255]));
    expect(greyAcross(greys(20, 20, 220, 220))).toBe(120);
    expect(greyAcross(greys())).toBe(0);
  });
});

describe("a picture's tones", () => {
  const picture = (...greys: ReadonlyArray<number>) =>
    new Uint8ClampedArray(greys.flatMap((tone) => [tone, tone, tone, 255]));

  it("are the greys that 2, 5, 95 and 98 per cent of it are darker than", () => {
    const greys = Array.from({ length: 100 }, (_, index) => index + 100);
    expect(tonesOf(picture(...greys.toReversed()))).toEqual([102, 105, 195, 198]);
  });

  it("weigh a colour by how light it looks, so a pure blue is dark and a pure green is bright", () => {
    const flat = (r: number, g: number, b: number) =>
      tonesOf(new Uint8ClampedArray([r, g, b, 255]))[0];
    expect(flat(0, 0, 255)).toBeLessThan(90);
    expect(flat(0, 255, 0)).toBeGreaterThan(210);
    expect(flat(255, 255, 255)).toBe(255);
    expect(flat(0, 0, 0)).toBe(0);
  });

  it("go from its darkest spot to its lightest, each in its own colour", () => {
    const spots = [
      [0, 0, 255],
      [200, 190, 180],
      [16, 8, 4],
      [0, 255, 0],
    ];
    const pixels = new Uint8ClampedArray(spots.flatMap((spot) => [...spot, 255]));
    expect(extremesOf(pixels)).toEqual(["#100804", "#00ff00"]);
  });
});
