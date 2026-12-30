/**
 * The grey a `backdrop-filter` leaves of a page that is one grey, from 0 to
 * 255: a blurred page is an even tone, so only `contrast()` and `brightness()`
 * move it, in the order they are written.
 */
export function throughGlass(filter: string, grey: number): number {
  let level = grey / 255;
  for (const [, name, amount] of filter.matchAll(/(contrast|brightness)\(([\d.]+)\)/g)) {
    level = name === "contrast" ? (level - 0.5) * Number(amount) + 0.5 : level * Number(amount);
  }
  return 255 * Math.min(1, Math.max(0, level));
}
