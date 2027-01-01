/** A hash of an integer and a seed, in [0, 1). */
export function hashUnit(seed: number, index: number): number {
  let h = Math.imul((index | 0) ^ Math.imul(seed | 0, 0x27d4eb2d), 0x45d9f3b);
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Smooth one-dimensional value noise, in [0, 1]. */
export function noise1(seed: number, x: number): number {
  const floor = Math.floor(x);
  const fraction = x - floor;
  const eased = fraction * fraction * (3 - 2 * fraction);
  const low = hashUnit(seed, floor);
  return low + (hashUnit(seed, floor + 1) - low) * eased;
}
