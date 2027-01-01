/** A moving ground stands still after this long without a key, a click or a moved pointer. */
export const REST_AFTER_MS = 60_000;

const USE = ["pointermove", "pointerdown", "wheel", "keydown", "focus"] as const;

export interface GroundClock {
  /**
   * How long the ground has moved, in milliseconds. The clock stands with the
   * ground, so a ground that moves again goes on from where it stood.
   */
  readonly moved: (now?: number) => number;
  /** Whether the ground stands still now. Asked before each frame. */
  readonly resting: () => boolean;
  readonly stop: () => void;
}

/**
 * The time a moving ground is drawn by. It runs while a person uses the window
 * and stands while they work in another one or have left it alone: drawing a
 * slow drift nobody looks at cost a tenth of a processor for as long as the
 * window was open. `wake` is called when the ground should move again.
 */
export function groundClock(wake: () => void): GroundClock {
  let started = performance.now();
  let used = started;
  let stoodAt: number | undefined;
  const stand = () => {
    stoodAt ??= performance.now();
  };
  const resting = () => {
    if (performance.now() - used > REST_AFTER_MS) stand();
    return stoodAt !== undefined;
  };
  const use = () => {
    const now = performance.now();
    if (stoodAt !== undefined && !document.hasFocus()) return;
    used = now;
    if (stoodAt === undefined) return;
    started += now - stoodAt;
    stoodAt = undefined;
    wake();
  };
  // A page inside the window that takes the focus leaves the window in use.
  const leave = () => {
    if (!document.hasFocus()) stand();
  };
  for (const kind of USE) window.addEventListener(kind, use, { capture: true, passive: true });
  window.addEventListener("blur", leave);
  return {
    moved: (now = performance.now()) => (stoodAt ?? now) - started,
    resting,
    stop: () => {
      for (const kind of USE) window.removeEventListener(kind, use, { capture: true });
      window.removeEventListener("blur", leave);
    },
  };
}
