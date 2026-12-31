import type { AppBackgroundLandscape } from "@octant/contracts/theme";
import type { ResolvedAppBackground } from "@octant/domain";
import { parseHexColor, relativeLuminance } from "@octant/theme/color";

/**
 * How much of the page's colour lies over a ground that runs behind
 * everything, in per cent, where a thread, a page or Settings is read on it.
 *
 * One thickness cannot serve every ground: a veil that quiets bright planks
 * leaves nothing of a night sky, and a person who had picked one saw a plain
 * page. So the veil is as thin as its ground allows, up to where the picture
 * would stand in front of the words, and as thick as the theme's quiet ink
 * needs.
 */
interface VeilByMode {
  readonly dark: number;
  readonly light: number;
}

/** What is read: the window's page, and the quietest ink a page sets over a ground. */
export interface ReadingPage {
  readonly mode: "dark" | "light";
  readonly page: string;
  readonly ink: string;
}

/** Greys from 0 to 255: 2, 5, 95 and 98 per cent of a picture is darker than each. */
export type PictureTones = readonly [number, number, number, number];

/** Over a picture that is strong all over, and over one that has not been read yet. */
export const USUAL_VEIL = 82;
/** Under this a night picture's few bright points came forward of the text. */
const THINNEST_VEIL = 40;
/** Past this a picture is gone, so an ink a person set too faint does not take it away. */
const THICKEST_VEIL = 90;
/** WCAG's contrast for text. */
const READABLE = 4.5;

/**
 * How far a picture may move the page, in greys. `broad` is for all but a
 * twentieth of it: the step the planks make, which reads as a surface to stand
 * on. `peak` is for all but a fiftieth, and never past where the ink stops
 * reading.
 */
const ROOM = { dark: { broad: 18, peak: 33 }, light: { broad: 29, peak: 46 } } as const;

/**
 * What Octant draws from the theme's own ink is as bright as that ink and the
 * light it carries, so each of these has one veil, set by the same room in the
 * theme where it is brightest.
 */
const SCENE_VEILS = {
  drift: { dark: 40, light: 40 },
  burst: { dark: 42, light: 40 },
  picture: { dark: 75, light: 40 },
} as const satisfies Readonly<Record<string, VeilByMode>>;
const FLOWING_VEIL: VeilByMode = { dark: 64, light: 40 };

/** The landscapes' tones, read with `tonesOf` as they are drawn behind a whole window, a lamp lit. */
const LANDSCAPE_TONES: Readonly<
  Record<AppBackgroundLandscape, { readonly dark: PictureTones; readonly light: PictureTones }>
> = {
  ridges: { dark: [22, 22, 124, 156], light: [177, 177, 229, 234] },
  dunes: { dark: [20, 20, 93, 93], light: [183, 183, 229, 240] },
  aurora: { dark: [20, 20, 145, 145], light: [190, 190, 234, 244] },
  fjord: { dark: [21, 21, 109, 145], light: [157, 157, 231, 243] },
  lighthouse: { dark: [16, 16, 86, 93], light: [167, 192, 236, 236] },
  undersea: { dark: [15, 15, 93, 93], light: [143, 170, 254, 254] },
};

/**
 * The built-in pictures' tones, read with `pictureTones` when each was added.
 * They ride with the app, so its first page is not drawn twice.
 */
const BUILTIN_TONES: Readonly<Record<string, PictureTones>> = {
  "zen-backgrounds/soft-glow.jpg": [23, 23, 81, 88],
  "zen-backgrounds/soft-glow-light.jpg": [215, 219, 240, 240],
  "zen-backgrounds/soft-graphite.jpg": [19, 19, 47, 52],
  "zen-backgrounds/soft-graphite-light.jpg": [225, 229, 249, 251],
  "zen-backgrounds/soft-sunset.jpg": [56, 56, 119, 144],
  "zen-backgrounds/soft-sunset-light.jpg": [213, 218, 244, 244],
  "zen-backgrounds/nordic-fjord-aurora.jpg": [3, 5, 71, 92],
  "zen-backgrounds/nordic-fjord-aurora-light.jpg": [167, 188, 251, 253],
  "zen-backgrounds/lofoten-night.jpg": [11, 13, 58, 79],
  "zen-backgrounds/lofoten-night-light.jpg": [211, 212, 234, 242],
  "zen-backgrounds/aurora-crimson-ridge.jpg": [24, 33, 184, 203],
  "zen-backgrounds/aurora-crimson-ridge-light.jpg": [216, 218, 246, 249],
  "zen-backgrounds/rain-black-valley.jpg": [0, 1, 41, 87],
  "zen-backgrounds/rain-black-valley-light.jpg": [212, 213, 235, 248],
  "zen-backgrounds/spruce-wall-dusk.jpg": [12, 14, 52, 58],
  "zen-backgrounds/spruce-wall-dusk-light.jpg": [208, 210, 238, 242],
  "zen-backgrounds/weathered-ash-planks.jpg": [21, 28, 120, 130],
  "zen-backgrounds/weathered-ash-planks-light.jpg": [214, 218, 238, 240],
  "zen-backgrounds/near-black-oak-planks.jpg": [7, 12, 52, 57],
  "zen-backgrounds/near-black-oak-planks-light.jpg": [209, 215, 234, 236],
  "zen-backgrounds/warm-walnut-planks.jpg": [26, 32, 97, 103],
  "zen-backgrounds/warm-walnut-planks-light.jpg": [214, 219, 239, 241],
  "zen-backgrounds/signal.jpg": [11, 12, 70, 112],
  "zen-backgrounds/signal-light.jpg": [168, 204, 253, 254],
  "zen-backgrounds/perspective-dot-plane.jpg": [0, 0, 13, 18],
  "zen-backgrounds/perspective-dot-plane-light.jpg": [177, 195, 239, 240],
  "zen-backgrounds/waving-dot-field.jpg": [15, 15, 23, 28],
  "zen-backgrounds/waving-dot-field-light.jpg": [207, 216, 238, 239],
  "zen-backgrounds/curling-dash-wave.jpg": [13, 13, 28, 39],
  "zen-backgrounds/curling-dash-wave-light.jpg": [189, 212, 249, 250],
};

/**
 * The veil over the ground a person chose, on the page they read; `tones` are
 * what its picture was read to.
 */
export function readingVeil(
  ground: ResolvedAppBackground,
  page: ReadingPage,
  tones?: PictureTones,
): number {
  if (ground.kind === "flowing") return FLOWING_VEIL[page.mode];
  if (ground.landscape !== undefined) {
    const { kind, strength } = ground.landscape;
    return pictureVeil(LANDSCAPE_TONES[kind][page.mode], page, strength);
  }
  if (ground.kind === "pixels") {
    const scene = ground.scene === "burst" || ground.scene === "picture" ? ground.scene : "drift";
    return SCENE_VEILS[scene][page.mode];
  }
  const shown =
    page.mode === "light" && ground.backgroundLightUrl !== null
      ? ground.backgroundLightUrl
      : ground.backgroundStillUrl;
  const read = tones ?? builtinTones(shown);
  if (read === undefined) return USUAL_VEIL;
  return pictureVeil(read, page, ground.kind === "photo" ? ground.photoOpacity : 1);
}

/** The tones a built-in picture was read to, or undefined for a picture that is not one. */
export function builtinTones(url: string | null): PictureTones | undefined {
  return url === null ? undefined : BUILTIN_TONES[url];
}

function pictureVeil(
  [darkest, dark, bright, brightest]: PictureTones,
  { mode, page, ink }: ReadingPage,
  strength: number,
): number {
  const from = greyOf(luminance(page));
  const words = luminance(ink) + 0.05;
  // Light text is troubled by what is brighter than the page, dark text by
  // what is darker, and each reads as far as the ink allows.
  const [most, nearly, reads] =
    mode === "dark"
      ? [brightest - from, bright - from, greyOf(words / READABLE - 0.05) - 1 - from]
      : [from - darkest, from - dark, from - greyOf(words * READABLE - 0.05)];
  const { broad, peak } = ROOM[mode];
  const share = Math.min(
    Math.max(0, Math.min(peak, reads)) / Math.max(most, 1),
    Math.max(broad / Math.max(nearly, 1), 1 - USUAL_VEIL / 100),
  );
  const veil = Math.ceil(100 - (100 * share) / Math.max(strength, 0.01));
  return Math.min(THICKEST_VEIL, Math.max(THINNEST_VEIL, veil));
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
