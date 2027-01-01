import type { AppBackgroundLandscape } from "@octant/contracts/theme";
import { smoothstep } from "./landscapeField";

export type Rgb = readonly [red: number, green: number, blue: number];
/** A landscape's colours from its darkest cell to its lightest. */
type Ramp = ReadonlyArray<readonly [at: number, color: string]>;

/** Dusk or night in a dark window, and day in a light one. */
const COLORS: Readonly<
  Record<AppBackgroundLandscape, { readonly dark: Ramp; readonly light: Ramp }>
> = {
  ridges: {
    dark: [
      [0, "#17141f"],
      [0.14, "#2a2238"],
      [0.36, "#6b3f4d"],
      [0.62, "#c96f45"],
      [0.84, "#f3a86a"],
      [1, "#ffe9cc"],
    ],
    light: [
      [0, "#7f97a6"],
      [0.16, "#a4b7c0"],
      [0.4, "#cbd6d6"],
      [0.62, "#e9e2d2"],
      [0.84, "#f8e5c9"],
      [1, "#fffaf0"],
    ],
  },
  dunes: {
    dark: [
      [0, "#16121a"],
      [0.18, "#33242b"],
      [0.45, "#83573f"],
      [0.7, "#d3a26c"],
      [1, "#fff0d6"],
    ],
    light: [
      [0, "#a98767"],
      [0.2, "#c8a681"],
      [0.45, "#e2c9a4"],
      [0.7, "#f1e2c8"],
      [1, "#fffaf0"],
    ],
  },
  aurora: {
    dark: [
      [0, "#0a1420"],
      [0.12, "#0f2733"],
      [0.4, "#1f6a62"],
      [0.7, "#63c9a2"],
      [1, "#e4fff0"],
    ],
    light: [
      [0, "#6f929b"],
      [0.18, "#98b5b9"],
      [0.42, "#bdd5d1"],
      [0.7, "#dcede2"],
      [1, "#fbfff6"],
    ],
  },
  fjord: {
    dark: [
      [0, "#0c161d"],
      [0.15, "#1a2f3c"],
      [0.4, "#3f6a80"],
      [0.7, "#8fb9c9"],
      [1, "#f1fbff"],
    ],
    light: [
      [0, "#5f8494"],
      [0.18, "#8baab6"],
      [0.42, "#b8ced5"],
      [0.7, "#dce8e9"],
      [1, "#fdffff"],
    ],
  },
  lighthouse: {
    dark: [
      [0, "#0c0f1d"],
      [0.14, "#171d36"],
      [0.36, "#36426c"],
      [0.62, "#7785aa"],
      [0.84, "#c3cadc"],
      [1, "#f7f5ea"],
    ],
    light: [
      [0, "#56707d"],
      [0.18, "#8099a2"],
      [0.42, "#adc2c6"],
      [0.7, "#d6e1df"],
      [0.86, "#eeece0"],
      [1, "#fffcf4"],
    ],
  },
  undersea: {
    dark: [
      [0, "#041019"],
      [0.14, "#08263c"],
      [0.38, "#12557a"],
      [0.64, "#3f9fbe"],
      [0.84, "#a2dbe2"],
      [1, "#f0fffb"],
    ],
    light: [
      [0, "#3f7684"],
      [0.2, "#73a3ac"],
      [0.45, "#a5cbcf"],
      [0.72, "#d0e6e4"],
      [1, "#f8fffc"],
    ],
  },
};

/**
 * The lamp's own colours, from its faintest reach to the lamp. They are the
 * warm colour of what waits for the person, and a picture at rest has none.
 */
const EMBER: { readonly dark: Ramp; readonly light: Ramp } = {
  dark: [
    [0, "#4d3436"],
    [0.3, "#8d5642"],
    [0.65, "#e08d5c"],
    [0.85, "#ffb98c"],
    [1, "#fff0dc"],
  ],
  light: [
    [0, "#f6ddc7"],
    [0.4, "#f0b88f"],
    [0.8, "#dc7f49"],
    [1, "#b4551f"],
  ],
};
const EMBER_SHADES = 5;

export function channels(color: string): Rgb {
  const read = (at: number) => Number.parseInt(color.slice(at, at + 2), 16);
  return [read(1), read(3), read(5)];
}

/** The colour a ramp gives at `at`, in [0, 1]. */
function rampColor(ramp: Ramp, at: number): Rgb {
  for (let index = 1; index < ramp.length; index += 1) {
    const next = ramp[index];
    const before = ramp[index - 1];
    if (next === undefined || before === undefined || at > next[0]) continue;
    const share = (at - before[0]) / (next[0] - before[0]);
    const from = channels(before[1]);
    const to = channels(next[1]);
    return [
      from[0] + (to[0] - from[0]) * share,
      from[1] + (to[1] - from[1]) * share,
      from[2] + (to[2] - from[2]) * share,
    ];
  }
  return channels(ramp[ramp.length - 1]?.[1] ?? "#000000");
}

const shadesOf = (ramp: Ramp, count: number): ReadonlyArray<Rgb> =>
  Array.from({ length: count }, (_, step) => rampColor(ramp, step / Math.max(1, count - 1)));

const levelOf = ([red, green, blue]: Rgb): number => 0.2126 * red + 0.7152 * green + 0.0722 * blue;

const greyOf = (color: Rgb): Rgb => {
  const level = levelOf(color);
  return [level, level, level];
};

/** Octant's own pages, for a print that is not told of another. */
const PAGE = { dark: "#131417", light: "#fdfcf9" } as const;
/** How far a shade stands from the page, in shares of white, where its dots begin to show and where they are whole. */
const SHOWS = { from: 0.05, whole: 0.34 } as const;

/**
 * How much of a dot of this colour is there. A landscape is points of light on
 * the page itself: by night what is brighter than the page, by day what is
 * darker. What is as light as the page is not drawn, so the picture has no
 * ground of its own and no edge.
 */
function pointOf(color: Rgb, page: number, dark: boolean): number {
  const away = (levelOf(color) - page) / 255;
  return smoothstep(SHOWS.from, SHOWS.whole, dark ? away : -away);
}

/** The colours one print is made of, each as the four bytes of a pixel. */
export interface Inks {
  readonly shades: Uint32Array;
  readonly embers: Uint32Array;
}

/**
 * The inks of a landscape on a page, in colour or in greys. A warm glow can be
 * darker than the pale sky beside it, so the greys are put in order: more light
 * is never a darker grey. Each keeps its own colour however little of it is
 * there, which is what the frost is made of (frost.ts).
 */
export function inksOf(
  kind: AppBackgroundLandscape,
  dark: boolean,
  grey: boolean,
  levels: number,
  page?: string,
): Inks {
  const scheme = dark ? "dark" : "light";
  const ground = levelOf(channels(page ?? PAGE[scheme]));
  const pixels = (colors: ReadonlyArray<Rgb>) => {
    const bytes = new Uint8ClampedArray(colors.length * 4);
    for (const [index, color] of colors.entries())
      bytes.set([...color, 255 * pointOf(color, ground, dark)], index * 4);
    return new Uint32Array(bytes.buffer);
  };
  const shades = shadesOf(COLORS[kind][scheme], Math.max(2, levels));
  const embers = shadesOf(EMBER[scheme], EMBER_SHADES);
  return grey
    ? {
        shades: pixels(shades.map(greyOf).sort(([one], [other]) => one - other)),
        embers: pixels(embers.map(greyOf)),
      }
    : { shades: pixels(shades), embers: pixels(embers) };
}
