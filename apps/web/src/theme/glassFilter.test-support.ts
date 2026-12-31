/**
 * The grey a `backdrop-filter` leaves of a page that is one grey, from 0 to
 * 255: a blurred page is an even tone, so only `contrast()`, `brightness()`
 * and `invert(1)` move it, in the order they are written. Each step is cut off
 * at black and white before the next, as the browser does it (measured in
 * Chrome, 2026-12-31), which is what lets two steps set a brightest or a
 * darkest tone that nothing behind the glass can pass.
 */
export function throughGlass(filter: string, grey: number): number {
  let level = grey / 255;
  for (const [, name, amount] of filter.matchAll(/(contrast|brightness|invert)\(([\d.]+)\)/g)) {
    const by = Number(amount);
    if (name === "contrast") level = (level - 0.5) * by + 0.5;
    else if (name === "invert") level = level * (1 - by) + (1 - level) * by;
    else level *= by;
    level = Math.min(1, Math.max(0, level));
  }
  return 255 * level;
}
