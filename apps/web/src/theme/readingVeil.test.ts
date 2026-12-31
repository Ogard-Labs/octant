import { existsSync } from "node:fs";
import { join } from "node:path";
import { AppBackgroundLandscape } from "@octant/contracts/theme";
import { ZEN_BUILTIN_BACKGROUNDS } from "@octant/contracts/zen";
import type { ResolvedAppBackground } from "@octant/domain";
import { contrastRatio } from "@octant/theme/color";
import { mixHex, paintedRoles, workspaceSurfaces } from "@octant/theme/contrast";
import { resolveThemePresetTokens, THEME_PRESETS } from "@octant/theme";
import { describe, expect, it } from "vitest";
import { printLandscape } from "./landscape";
import {
  builtinTones,
  readingVeil,
  tonesOf,
  USUAL_VEIL,
  type PictureTones,
  type ReadingPage,
} from "./readingVeil";

const GROUND: ResolvedAppBackground = {
  kind: "photo",
  backgroundId: null,
  backgroundUrl: null,
  backgroundStillUrl: null,
  backgroundLightUrl: null,
  backgroundAnimated: false,
  effect: { kind: "none", cell: 3, levels: 8 },
  photoOpacity: 1,
  scope: "everywhere",
  coversSidebar: true,
};

/** Every page a theme paints, with the ink its quietest words take over a ground. */
const PAGES: ReadonlyArray<ReadingPage & { readonly theme: string }> = THEME_PRESETS.flatMap(
  ({ id }) =>
    (["dark", "light"] as const).map((mode) => {
      const tokens = resolveThemePresetTokens(id, mode);
      const surfaces = workspaceSurfaces(tokens, mode);
      const ink = paintedRoles(tokens, surfaces, mode)["text-secondary"] ?? "";
      return { theme: `${id} ${mode}`, mode, page: surfaces.base, ink };
    }),
);
const page = (theme: string): ReadingPage => {
  const found = PAGES.find((entry) => entry.theme === theme);
  if (found === undefined) throw new Error(`No theme is called ${theme}.`);
  return found;
};
const DARK = page("system dark");

/** The built-in pictures as the app hands them over: each still frame with its light twin. */
const PICTURES = ZEN_BUILTIN_BACKGROUNDS.map((preset) => ({
  id: preset.id,
  still: "stillSrc" in preset ? preset.stillSrc : preset.src,
  light: "lightSrc" in preset ? preset.lightSrc : null,
}));
const builtin = (still: string, light: string | null = null): ResolvedAppBackground => ({
  ...GROUND,
  kind: "builtin",
  backgroundStillUrl: still,
  backgroundLightUrl: light,
});

const grey = (tone: number): string => `#${tone.toString(16).padStart(2, "0").repeat(3)}`;

/** The contrast of a page's ink where a picture's `tone` shows through `veil` per cent of it. */
const reads = ({ page: under, ink }: ReadingPage, tone: number, veil: number): number =>
  contrastRatio(ink, mixHex(under, grey(tone), 1 - veil / 100));

describe("the veil a thread, a page and Settings are read on", () => {
  it.each(PICTURES)("knows how bright the built-in picture $id is", ({ still, light }) => {
    expect(builtinTones(still), still).toBeDefined();
    if (light === null) return;
    expect(builtinTones(light), light).toBeDefined();
    expect(existsSync(join(process.cwd(), "public", light)), light).toBe(true);
  });

  it.each(PICTURES)(
    "keeps a page's quietest ink at 4.5:1 over all but a fiftieth of $id, in every theme",
    ({ still, light }) => {
      for (const { theme, ...read } of PAGES) {
        const veil = readingVeil(builtin(still, light), read);
        const tones = builtinTones(read.mode === "light" ? (light ?? still) : still);
        if (tones === undefined) throw new Error("The picture has no tones.");
        const [darkest, , , brightest] = tones;
        expect(veil, theme).toBeGreaterThanOrEqual(40);
        expect(
          reads(read, read.mode === "dark" ? brightest : darkest, veil),
          `${theme} at ${String(veil)}%`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    },
  );

  it("is thin over a night sky and thick over bright wood", () => {
    expect(readingVeil(builtin("zen-backgrounds/spruce-wall-dusk.jpg"), DARK)).toBeLessThan(50);
    expect(readingVeil(builtin("zen-backgrounds/weathered-ash-planks.jpg"), DARK)).toBe(USUAL_VEIL);
  });

  it("is thicker where the theme's own ink stops reading sooner", () => {
    const night = builtin("zen-backgrounds/nordic-fjord-aurora.jpg");
    expect(readingVeil(night, page("system light"))).toBe(USUAL_VEIL);
    expect(readingVeil(night, { ...page("octant light"), ink: "#5c5a54" })).toBeGreaterThan(
      USUAL_VEIL,
    );
    // An ink a person set too faint to read anywhere leaves a tenth of the picture.
    expect(readingVeil(night, { ...DARK, ink: DARK.page })).toBe(90);
  });

  it("is a strong picture's until a photo has been read, and follows the strength a person gave it", () => {
    const tones: PictureTones = [3, 5, 71, 92];
    expect(readingVeil(GROUND, DARK)).toBe(USUAL_VEIL);
    const whole = readingVeil(GROUND, DARK, tones);
    expect(whole).toBeLessThan(USUAL_VEIL);
    // Half as much of the photo, so more of it may come through the page.
    expect(readingVeil({ ...GROUND, photoOpacity: 0.7 }, DARK, tones)).toBeLessThan(whole);
    // A photo turned all the way down divides by nothing.
    expect(readingVeil({ ...GROUND, photoOpacity: 0 }, DARK, tones)).toBe(40);
  });

  it("reads the printed picture when there is one, not the plain one it was made from", () => {
    const night = builtin("zen-backgrounds/spruce-wall-dusk.jpg");
    expect(readingVeil(night, DARK, [0, 0, 255, 255])).toBeGreaterThan(readingVeil(night, DARK));
  });

  it("has a veil for every moving ground, each thinner than a strong picture's", () => {
    const drawn: ReadonlyArray<ResolvedAppBackground> = [
      { ...GROUND, kind: "flowing" },
      ...(["burst", "drift", "picture"] as const).map((scene) => ({
        ...GROUND,
        kind: "pixels" as const,
        scene,
      })),
    ];
    for (const ground of drawn) {
      for (const read of [DARK, page("system light")]) {
        expect(readingVeil(ground, read)).toBeGreaterThanOrEqual(40);
        expect(readingVeil(ground, read)).toBeLessThan(USUAL_VEIL);
      }
    }
  });

  it.each(AppBackgroundLandscape.literals)(
    "keeps a page's quietest ink at 4.5:1 over all but a fiftieth of %s, in every theme",
    (kind) => {
      const behind = (strength: number): ResolvedAppBackground => ({
        ...GROUND,
        kind: "pixels",
        scene: kind,
        landscape: { kind, strength, grey: false },
      });
      const tones = (dark: boolean) =>
        tonesOf(
          printLandscape({
            kind,
            pose: "whole",
            dark,
            grey: false,
            width: 1200,
            height: 720,
            composed: 396,
            sky: 324,
            cell: 3,
            levels: 8,
          }).rgba,
        );
      const drawn = { dark: tones(true), light: tones(false) };
      for (const { theme, ...read } of PAGES) {
        const [darkest, , , brightest] = drawn[read.mode];
        const veil = readingVeil(behind(1), read);
        expect(
          reads(read, read.mode === "dark" ? brightest : darkest, veil),
          `${theme} at ${String(veil)}%`,
        ).toBeGreaterThanOrEqual(4.5);
      }
      // Drawn fainter, more of it may come through the page.
      expect(readingVeil(behind(0.5), DARK)).toBeLessThan(readingVeil(behind(1), DARK));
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
        const written: Array<number> = [];
        for (let row = 72; row < 128; row += 1) {
          const from = (row * columns + 110) * 4;
          written.push(...rgba.slice(from, from + 180 * 4));
        }
        const [darkest, , , brightest] = tonesOf(new Uint8ClampedArray(written));
        for (const { theme, ...read } of PAGES) {
          if (read.mode !== mode) continue;
          // No veil lies there, and a fainter picture is nearer the page's own colour.
          const tone = mode === "dark" ? brightest : darkest;
          expect(reads(read, tone, 0), `${theme} on ${String(tone)}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    },
  );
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
});
