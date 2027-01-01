export const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

/** The system's or Octant's own reduced-motion choice, as it stands now. */
export function prefersReducedMotion(): boolean {
  if (
    typeof document !== "undefined" &&
    document.documentElement.dataset.octantReducedMotion === "true"
  ) {
    return true;
  }
  return typeof window.matchMedia === "function" && window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

/** A motion token's value in milliseconds. The built stylesheet may write it in seconds. */
export function motionMilliseconds(value: string): number {
  const amount = Number.parseFloat(value);
  if (!Number.isFinite(amount)) return 0;
  return /[\d.]s$/.test(value.trim()) ? amount * 1_000 : amount;
}
