import type { LandscapePrint } from "./landscape";

/**
 * A dot on whole pixels of the screen, with the hairline of page that parts it
 * from the next.
 */
export interface Dot {
  /** From one dot to the next, and how much of that is the hairline, in CSS pixels. */
  readonly size: number;
  readonly gap: number;
}

/** A dot of about `cell` CSS pixels on a screen with `ratio` pixels to each of them. */
export function dotOf(cell: number, ratio: number): Dot {
  return {
    size: Math.max(1, Math.round(cell * ratio)) / ratio,
    // Dots of two pixels stand close: parted, they were a grey haze.
    gap: cell < 3 ? 0 : Math.max(1, Math.round(ratio)) / ratio,
  };
}

/**
 * How a picture that fills a frame this tall is composed for it: its land and
 * its light take `land` of the height, and the rest is sky.
 */
export function filling(
  height: number,
  land: number,
): Pick<LandscapePrint, "pose" | "height" | "composed" | "sky"> {
  const composed = Math.round(height * land);
  return { pose: "whole", height, composed, sky: height - composed };
}

/**
 * How much of a frame the land takes where this much is wanted. Signal's crest
 * stands almost half as high again as its land, so it gets more sky to be whole.
 */
export function landOf(kind: LandscapePrint["kind"], wanted: number): number {
  return kind === "signal" ? Math.min(wanted, 0.62) : wanted;
}

/** The ones with their light over the middle and nothing of their own at the sides. */
const OPEN: ReadonlySet<LandscapePrint["kind"]> = new Set(["ridges", "dunes", "aurora", "fjord"]);

/**
 * Whether a landscape is composed for where its frame ends: things stand at its
 * sides, or a ribbon runs from one to the other.
 */
export function endsAtItsSides(kind: LandscapePrint["kind"]): boolean {
  return !OPEN.has(kind);
}
