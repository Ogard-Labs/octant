import { parseHexColor, relativeLuminance } from "./color";

/** What is read: the window's page, and the quietest ink a page uses. */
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
const THICKEST_VEIL = 95;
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

/** How light a photo may be as a whole in a dark window, and how dark in a light one, in greys. */
const PHOTO_LIMIT = { dark: 96, light: 150 } as const;

/**
 * How strongly a person's photo is drawn behind the window: as strongly as they
 * chose, less what would glare. At full strength a snow field stood as two white
 * walls beside a dark thread, and a night sky as two black ones beside a light
 * one. Such a photo is brought towards the page until it is no lighter, or no
 * darker, than the window can carry; every other is drawn as it is. `light` is how
 * light it is as a whole, in greys, where that is known.
 */
export function photoStrength(
  chosen: number,
  light: number | undefined,
  { mode, page }: Pick<ReadingPage, "mode" | "page">,
): number {
  if (light === undefined) return chosen;
  const from = greyOf(luminance(page));
  const carried = Math.abs(PHOTO_LIMIT[mode] - from) / Math.max(1, Math.abs(light - from));
  const glares = mode === "dark" ? light > PHOTO_LIMIT.dark : light < PHOTO_LIMIT.light;
  return glares ? chosen * Math.min(1, carried) : chosen;
}

/**
 * What Octant draws from the theme's own ink is as bright as that ink and has
 * no frost, so it is read through the page's colour alone. One coat is enough
 * for them all, set by the brightest of them.
 */
const DRAWN_VEIL = { dark: 90, light: 80 } as const;

/** What a ground is, as far as its veil goes. */
export interface VeiledGround {
  readonly kind: string;
  /** The landscape it is printed from, where it is one. */
  readonly landscape?: object | undefined;
}

/** Whether a ground is drawn from the theme's own ink, and so is never read through a frost. */
export function drawnInInk(ground: VeiledGround): boolean {
  return ground.kind === "flowing" || (ground.kind === "pixels" && ground.landscape === undefined);
}

/** How much of the page lies over a ground with no frost, or none yet, in per cent. */
export function readingVeil(ground: VeiledGround, mode: ReadingPage["mode"]): number {
  return drawnInInk(ground) ? DRAWN_VEIL[mode] : USUAL_VEIL;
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

/** How much light each of these RGBA pixels gives. */
function lightOf(pixels: Uint8ClampedArray): Float32Array {
  const light = new Float32Array(pixels.length / 4);
  for (let index = 0; index < light.length; index += 1) {
    const at = index * 4;
    light[index] =
      0.2126 * (LINEAR[pixels[at] ?? 0] ?? 0) +
      0.7152 * (LINEAR[pixels[at + 1] ?? 0] ?? 0) +
      0.0722 * (LINEAR[pixels[at + 2] ?? 0] ?? 0);
  }
  return light;
}

/** How light RGBA pixels are as a whole: the average of the greys as light as each. */
export function greyAcross(pixels: Uint8ClampedArray): number {
  const light = lightOf(pixels);
  return light.reduce((sum, value) => sum + greyOf(value), 0) / Math.max(1, light.length);
}

/** A picture's darkest and its lightest spot, in their own colours. */
export type PictureExtremes = readonly [darkest: string, lightest: string];

/** The darkest and the lightest of these RGBA pixels. */
export function extremesOf(pixels: Uint8ClampedArray): PictureExtremes {
  const light = lightOf(pixels);
  let [darkest, lightest] = [0, 0];
  for (const [index, value] of light.entries()) {
    if (value < (light[darkest] ?? 1)) darkest = index;
    if (value > (light[lightest] ?? 0)) lightest = index;
  }
  const colorAt = (index: number): string =>
    `#${[0, 1, 2]
      .map((channel) => (pixels[index * 4 + channel] ?? 0).toString(16).padStart(2, "0"))
      .join("")}`;
  return [colorAt(darkest), colorAt(lightest)];
}

/** The tones of RGBA pixels: each the grey as light as what it stands for. */
export function tonesOf(pixels: Uint8ClampedArray): PictureTones {
  const light = lightOf(pixels);
  light.sort();
  const tone = (share: number): number =>
    greyOf(light[Math.min(light.length - 1, Math.floor(light.length * share))] ?? 0);
  return [tone(0.02), tone(0.05), tone(0.95), tone(0.98)];
}
