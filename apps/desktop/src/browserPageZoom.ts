/**
 * The zoom factors a person steps through on a Browser page, from Chromium's
 * own 25% to 500%. They are the levels a desktop browser offers, so a person
 * lands where they expect.
 */
export const BROWSER_ZOOM_LEVELS: ReadonlyArray<number> = [
  0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5,
];

export type BrowserZoomStep = "in" | "out" | "reset";

/** Chromium reports a factor with rounding noise; this much still counts as its level. */
const SAME_LEVEL = 0.005;

/** The level one step from `current`, or 1 for reset; it never passes the ends. */
export function nextBrowserZoom(current: number, step: BrowserZoomStep): number {
  if (step === "reset" || !Number.isFinite(current)) return 1;
  const first = BROWSER_ZOOM_LEVELS[0] ?? 1;
  const last = BROWSER_ZOOM_LEVELS.at(-1) ?? 1;
  if (step === "in")
    return BROWSER_ZOOM_LEVELS.find((level) => level > current + SAME_LEVEL) ?? last;
  return BROWSER_ZOOM_LEVELS.findLast((level) => level < current - SAME_LEVEL) ?? first;
}
