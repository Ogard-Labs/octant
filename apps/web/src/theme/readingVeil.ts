import type { ResolvedAppBackground } from "@octant/domain";
import { parseHexColor, relativeLuminance } from "@octant/theme/color";

/** What is read: the window's page, and the quietest ink a page sets over a ground. */
export interface ReadingPage {
  readonly mode: "dark" | "light";
  readonly page: string;
  readonly ink: string;
}

/** Greys from 0 to 255: 2, 5, 95 and 98 per cent of a picture is darker than each. */
export type PictureTones = readonly [number, number, number, number];

/** How much of the page lies over a picture that has not been read yet, in per cent. */
export const USUAL_VEIL = 82;
/** Past this a picture is gone, so an ink a person set too faint does not take it away. */
const THICKEST_VEIL = 90;
/** WCAG's contrast for text. */
const READABLE = 4.5;

/**
 * How far a ground's frost may move the page where it is strongest, in greys,
 * and the thinnest the page's colour over it ever is, in per cent.
 */
const FROST = { dark: 20, light: 13, thinnest: 68 } as const;

/**
 * The page's colour over a ground's frost (frost.ts), in per cent. The frost
 * hides the picture itself and has no shape in it, so what decides is only how
 * much light a page can take and stay a page. `strength` is how strongly the
 * person has the picture drawn, where the frost was made of the whole of it.
 */
export function frostVeil(
  [darkest, , , brightest]: PictureTones,
  { mode, page, ink }: ReadingPage,
  strength = 1,
): number {
  const from = greyOf(luminance(page));
  const words = luminance(ink) + 0.05;
  // Light text is troubled by what is brighter than the page, dark text by
  // what is darker, and each reads as far as the ink allows.
  const [most, reads] =
    mode === "dark"
      ? [brightest - from, greyOf(words / READABLE - 0.05) - 1 - from]
      : [from - darkest, from - greyOf(words * READABLE - 0.05)];
  const share = Math.max(0, Math.min(FROST[mode], reads)) / Math.max(most, 1);
  const veil = Math.min(THICKEST_VEIL, Math.max(FROST.thinnest, 100 - 100 * share));
  return Math.ceil(100 - (100 - veil) * strength);
}

interface VeilByMode {
  readonly dark: number;
  readonly light: number;
}

/**
 * What Octant draws from the theme's own ink is as bright as that ink and has
 * no frost: it is read through the page's colour alone. Each has one veil, set
 * where the theme is brightest.
 */
const SCENE_VEILS = {
  drift: { dark: 40, light: 40 },
  burst: { dark: 42, light: 40 },
  picture: { dark: 75, light: 40 },
} as const satisfies Readonly<Record<string, VeilByMode>>;
const FLOWING_VEIL: VeilByMode = { dark: 64, light: 40 };

/** How much of the page lies over a ground with no frost, or none yet, in per cent. */
export function readingVeil(ground: ResolvedAppBackground, mode: ReadingPage["mode"]): number {
  if (ground.kind === "flowing") return FLOWING_VEIL[mode];
  if (ground.kind !== "pixels" || ground.landscape !== undefined) return USUAL_VEIL;
  const scene = ground.scene === "burst" || ground.scene === "picture" ? ground.scene : "drift";
  return SCENE_VEILS[scene][mode];
}

const LINEAR = Float32Array.from({ length: 256 }, (_, v) =>
  relativeLuminance({ r: v, g: v, b: v }),
);

const luminance = (color: string): number => relativeLuminance(parseHexColor(color));

/** The darkest grey that is as light as this. */
function greyOf(lightness: number): number {
  const grey = LINEAR.findIndex((value) => value >= lightness);
  return grey === -1 ? 255 : grey;
}

/** The tones of RGBA pixels: each the grey as light as what it stands for. */
export function tonesOf(pixels: Uint8ClampedArray): PictureTones {
  const light = new Float32Array(pixels.length / 4);
  for (let index = 0; index < light.length; index += 1) {
    const at = index * 4;
    light[index] =
      0.2126 * (LINEAR[pixels[at] ?? 0] ?? 0) +
      0.7152 * (LINEAR[pixels[at + 1] ?? 0] ?? 0) +
      0.0722 * (LINEAR[pixels[at + 2] ?? 0] ?? 0);
  }
  light.sort();
  const tone = (share: number): number =>
    greyOf(light[Math.min(light.length - 1, Math.floor(light.length * share))] ?? 0);
  return [tone(0.02), tone(0.05), tone(0.95), tone(0.98)];
}
