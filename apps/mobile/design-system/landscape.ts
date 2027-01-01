/**
 * The desktop's landscapes on the phone. The desktop lays one picture behind
 * the whole window and lets a sheet of the page's colour carry what is read.
 * A phone has no room beside its words, so the two are told apart here: the
 * page is the sheet, in the tones the landscape gives it out of focus, and the
 * picture itself stands where a page has nothing written (`pageScenery.tsx`).
 *
 * The prints, the frost and the thickness of the sheet are the desktop's own,
 * from `@octant/theme`.
 */
import type { AppBackgroundLandscape } from "@octant/contracts/theme";
import { contrastRatio } from "@octant/theme/color";
import { mixHex } from "@octant/theme/contrast";
import { frostOf, type Pixels } from "@octant/theme/frost";
import { printLandscape, type LandscapePrint } from "@octant/theme/landscape";
import { thinOut } from "@octant/theme/landscape-end";
import { dotOf, filling, landOf } from "@octant/theme/landscape-frame";
import { frostVeil, tonesOf } from "@octant/theme/reading-veil";
import type { ViewStyle } from "react-native";
import { dotPicture } from "./dotPicture";
import type { LitGrounds } from "./tokens";

/** A landscape as a person has it: which one, in which dots and scheme, in colour or in greys. */
export interface LandscapeLook {
  readonly kind: AppBackgroundLandscape;
  /** From one dot to the next, in points. */
  readonly cell: LandscapeDot;
  readonly dark: boolean;
  readonly grey: boolean;
  /** The page it is points of light on, as `#rrggbb`. */
  readonly page: string;
}

/** How a landscape is composed: what the look and the screen do not say. */
export type LandscapeFrame = Pick<
  LandscapePrint,
  "pose" | "width" | "height" | "composed" | "sky" | "light" | "aside" | "waits" | "quiet"
> & {
  /** How much of its foot thins out into the page, in points, where it stands over words. */
  readonly ends?: number;
};

/** Dots from one to the next, in points: fine, medium and coarse, as on the desktop. */
export const LANDSCAPE_DOTS = [3, 4, 6] as const;
export type LandscapeDot = (typeof LANDSCAPE_DOTS)[number];

/** The dots for the size a person set, which the other backgrounds' effects share. */
export function landscapeDot(cell: number): LandscapeDot {
  return cell <= 3 ? 3 : cell <= 4 ? 4 : 6;
}

/** How many shades a picture is printed in, as on the desktop. */
const LEVELS = 8;

/**
 * How much of a screen the land and its light take. An upright screen is twice
 * as tall as it is wide, so the land takes less of it than of a window: at the
 * desktop's share the ridges stood as tall as towers.
 */
export const SCREEN_LAND = 0.45;

/** Where a picture's light stands in a frame this wide, and how far out the things at its sides. */
export function lightIn(
  kind: AppBackgroundLandscape,
  width: number,
): Pick<LandscapeFrame, "light" | "aside"> {
  // A tower and a reef stand where the frame ends, on both sides of the light.
  return kind === "lighthouse" || kind === "undersea"
    ? { light: 0.5, aside: width / 2 }
    : { light: 0.62 };
}

/** What the tones are measured from: a phone's screen in dots this large, at no cost to speak of. */
const MEASURED = { width: 402, height: 874, cell: 12 } as const;
const SHEET_TONES = 12;
/** WCAG's contrast for text. */
const READABLE = 4.5;

/**
 * A print as one column, each cell the light of its whole row. Across a phone
 * the frost hardly changes, so the page's tones need no more of it, and the
 * blur has little left to do: it runs each time the app starts.
 */
function inOneColumn({ columns, rgba, rows }: Pixels): Pixels {
  const light = new Uint8ClampedArray(rows * 4);
  for (let row = 0; row < rows; row += 1)
    for (let channel = 0; channel < 3; channel += 1) {
      let sum = 0;
      for (let column = 0; column < columns; column += 1)
        sum += rgba[(row * columns + column) * 4 + channel] ?? 0;
      light[row * 4 + channel] = sum / columns;
    }
  return { columns: 1, rows, rgba: light };
}

/**
 * The page over a landscape, from its top to its foot: the page's colour, as
 * thin as its quietest ink allows, over the picture out of focus.
 */
export function landscapeSheet(look: LandscapeLook, ink: string): ReadonlyArray<string> {
  const { dark, grey, kind, page } = look;
  const { cell, height, width } = MEASURED;
  const mode = dark ? "dark" : "light";
  const { rgba, rows } = frostOf(
    inOneColumn(
      printLandscape({
        ...filling(height, SCREEN_LAND),
        ...lightIn(kind, width),
        kind,
        dark,
        grey,
        page,
        width,
        cell,
        levels: LEVELS,
      }),
    ),
    cell,
    { mode, page },
  );
  const frost = Array.from({ length: rows }, (_, row) => hexOf(rgba.slice(row * 4, row * 4 + 3)));
  const through = (shows: number) =>
    Array.from({ length: SHEET_TONES }, (_, at) =>
      mixHex(page, toneAt(frost, at / (SHEET_TONES - 1)), shows),
    );
  // The veil is worked out in greys. A tone with some colour in it can be a
  // hair darker or lighter than its grey, which is seen to here.
  for (let veil = frostVeil(tonesOf(rgba), { mode, page, ink }); veil < 100; veil += 1) {
    const sheet = through(1 - veil / 100);
    if (sheet.every((tone) => contrastRatio(ink, tone) >= READABLE)) return sheet;
  }
  return through(0);
}

const hexOf = (color: Iterable<number>): string =>
  `#${Array.from(color, (value) => value.toString(16).padStart(2, "0")).join("")}`;

/** What a page over a landscape stands on: its tones, one into the next from top to foot. */
export function sheetGround(
  sheet: ReadonlyArray<string>,
): Pick<ViewStyle, "backgroundColor" | "backgroundImage"> {
  const top = sheet[0] ?? "transparent";
  return sheet.length < 2
    ? { backgroundColor: top }
    : { backgroundColor: top, backgroundImage: `linear-gradient(to bottom, ${sheet.join(", ")})` };
}

/** The sheet's tone at a share of the page's height: 0 is its top and 1 its foot. */
export function toneAt(sheet: ReadonlyArray<string>, share: number): string {
  const at = Math.min(1, Math.max(0, share)) * (sheet.length - 1);
  const [above = "transparent", below = above] = sheet.slice(Math.floor(at));
  return above === below ? above : mixHex(above, below, at % 1);
}

/** The sheet's tones from a share of the page's height down to its foot. */
export function sheetBelow(sheet: ReadonlyArray<string>, share: number): ReadonlyArray<string> {
  const from = Math.min(1, Math.max(0, share));
  const last = Math.ceil((1 - from) * (sheet.length - 1));
  return Array.from({ length: last + 1 }, (_, at) =>
    toneAt(sheet, last === 0 ? 1 : from + ((1 - from) * at) / last),
  );
}

/** What the theme's fills and inks are chosen for where a page and a sidebar stand on sheets. */
export function litGrounds(
  sheet: ReadonlyArray<string>,
  sidebarSheet: ReadonlyArray<string>,
  ink: string,
): LitGrounds {
  const nearest = (tones: ReadonlyArray<string>) =>
    tones.reduce((lit, tone) => (contrastRatio(ink, tone) < contrastRatio(ink, lit) ? tone : lit));
  return { stage: nearest(sheet), sidebar: nearest(sidebarSheet), middle: toneAt(sheet, 0.5) };
}

/** A printed landscape as a picture the system draws, in points. */
export interface LandscapeImage {
  readonly uri: string;
  readonly width: number;
  readonly height: number;
}

export interface LandscapeImageInput {
  readonly look: LandscapeLook;
  readonly frame: LandscapeFrame;
  /** Pixels of the screen to a point. */
  readonly ratio: number;
}

/** What the open pages of a few places show at once, in one scheme. */
const KEPT = 10;
const images = new Map<string, LandscapeImage>();

/** What names a picture: the same one is never printed twice while it is in use. */
export const landscapeKey = (input: LandscapeImageInput): string => JSON.stringify(input);

/** A picture that has been printed already, for a page that shows it at once. */
export const keptLandscape = (key: string): LandscapeImage | undefined => images.get(key);

/** Prints a landscape, or hands out the one printed before. Takes up to a few frames on a phone. */
export function landscapeImage(input: LandscapeImageInput): LandscapeImage {
  const key = landscapeKey(input);
  const known = images.get(key);
  images.delete(key);
  const made = known ?? printed(input);
  images.set(key, made);
  for (const oldest of images.keys()) {
    if (images.size <= KEPT) break;
    images.delete(oldest);
  }
  return made;
}

function printed({ frame, look, ratio }: LandscapeImageInput): LandscapeImage {
  return inDots(dotOf(look.cell, ratio), { ...look, ...frame }, ratio);
}

/** How much of a sample the land takes: a small picture has the scene, and little sky. */
const SAMPLE_LAND = 0.76;
/** A sample's dots, with nothing between them: a tower three dots wide cannot be known. */
const SAMPLE_DOT = { size: 2, gap: 0 } as const;

/** A landscape as a small picture of itself, for a tile a person chooses it by. */
export function landscapeSample(
  look: Omit<LandscapeLook, "cell">,
  { height, width }: { readonly width: number; readonly height: number },
  ratio: number,
): LandscapeImage {
  return inDots(
    SAMPLE_DOT,
    { ...look, ...filling(height, landOf(look.kind, SAMPLE_LAND)), width },
    ratio,
  );
}

function inDots(
  dot: { readonly size: number; readonly gap: number },
  { ends, ...picture }: Omit<LandscapePrint, "cell" | "levels"> & Pick<LandscapeFrame, "ends">,
  ratio: number,
): LandscapeImage {
  const print = printLandscape({ ...picture, cell: dot.size, levels: LEVELS });
  if (ends !== undefined) thinOut(print, picture, { at: "foot", over: ends, cell: dot.size });
  const size = Math.round(dot.size * ratio);
  const file = dotPicture(print, { size, gap: Math.round(dot.gap * ratio) });
  return {
    uri: `data:image/png;base64,${base64(file)}`,
    width: (print.columns * size) / ratio,
    height: (print.rows * size) / ratio,
  };
}

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function base64(bytes: Uint8Array): string {
  let out = "";
  for (let at = 0; at < bytes.length; at += 3) {
    const [first = 0, second = 0, third = 0] = [bytes[at], bytes[at + 1], bytes[at + 2]];
    const word = (first << 16) | (second << 8) | third;
    out += LETTERS.charAt(word >> 18) + LETTERS.charAt((word >> 12) & 63);
    out += at + 1 < bytes.length ? LETTERS.charAt((word >> 6) & 63) : "=";
    out += at + 2 < bytes.length ? LETTERS.charAt(word & 63) : "=";
  }
  return out;
}
