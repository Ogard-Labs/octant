import type { AppBackgroundLandscape } from "@octant/contracts/theme";
import { filling, landOf } from "@octant/theme/landscape-frame";
import { SCREEN_LAND, type LandscapeFrame } from "../../design-system/landscape";

/** Lines of text go out of sight over this much, so the picture stands on none of them. */
export const CLEARS = 28;
/** How far the low picture reaches over what the tab bar covers. */
export const SHORE = 44;
/** The least height a picture of its own is worth; less is the low one. */
const LEAST = 200;
/** A page's room changes by a row at a time. Within a step the picture stays the same. */
export const STEP = 40;
/** How much of a page, and of a picture with little sky, the land and its light take. */
const LAND_OF_PAGE = 0.45;
const LAND_OF_PICTURE = 0.8;

export interface PageRoom {
  readonly kind: AppBackgroundLandscape;
  readonly width: number;
  readonly height: number;
  /** Where the page's words end, from its top, once that is known. */
  readonly end: number | undefined;
  /** What the system's own bar covers at the foot. */
  readonly covered: number;
  /** Whether the places stand at the foot. */
  readonly tabs: boolean;
}

export interface SceneryPlan {
  /** How much of the page's foot the picture takes, with the strip its words go out over. */
  readonly height: number;
  readonly picture: Pick<LandscapeFrame, "pose" | "height" | "composed" | "sky">;
}

/**
 * What a page shows of the landscape. Where its words end with room to spare,
 * the picture stands under them, from the last line to the foot of the screen.
 * A full page of a place has only the strip behind the tabs; any other full
 * page has none, since something of its own may stand there.
 */
export function sceneryPlan(page: PageRoom): SceneryPlan | undefined {
  const { covered, end, height, tabs } = page;
  if (height <= 0 || page.width <= 0) return undefined;
  const room = end === undefined ? 0 : height - end - CLEARS;
  if (room >= LEAST) {
    const tall = Math.floor(room / STEP) * STEP;
    const land = landOf(page.kind, LAND_OF_PICTURE);
    const composed = Math.round(Math.min(height * LAND_OF_PAGE, tall * land));
    return {
      height: room + CLEARS,
      picture: { pose: "whole", height: tall, composed, sky: tall - composed },
    };
  }
  const low = covered + SHORE;
  return tabs
    ? { height: low + CLEARS, picture: { pose: "low", height: low, composed: low } }
    : undefined;
}

/** The words in the middle of a page that only starts something: how far down their own middle is, and their size. */
export interface StartWords {
  readonly middle: number;
  readonly width: number;
  readonly height: number;
}

/** Words move a little as a page's foot grows. Within a step the picture stays the same. */
const WORDS_STEP = 24;
const stepped = (value: number) => Math.round(value / WORDS_STEP) * WORDS_STEP;

/** A picture behind a whole page, its land at the foot, quiet where the words are. */
export function startPicture(page: {
  readonly width: number;
  readonly height: number;
  readonly words: StartWords;
}): Pick<LandscapeFrame, "pose" | "height" | "composed" | "sky" | "quiet"> {
  const { height, width, words } = page;
  const tall = Math.floor(height / STEP) * STEP;
  return {
    ...filling(tall, SCREEN_LAND),
    quiet: {
      x: width / 2,
      y: stepped(words.middle) - (height - tall),
      across: stepped(words.width / 2) + WORDS_STEP,
      down: stepped(words.height / 2) + WORDS_STEP,
    },
  };
}
