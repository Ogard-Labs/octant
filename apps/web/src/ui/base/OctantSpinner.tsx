import { useState } from "react";
import { dotPaths } from "../icons/dots";
import { cn } from "../shadcn/utils";

export interface OctantSpinnerProps {
  /**
   * 16, the size every control and row draws, a header's as well (maintainer
   * decision, 2026-12-09). A drawing is never scaled.
   */
  readonly size?: 16;
  /**
   * Names the wait for a screen reader. Leave it out where a word beside the
   * spinner already says what is running: the spinner is then decoration.
   */
  readonly label?: string;
  readonly className?: string;
}

/** The eight dots of the ring, clockwise from the first. */
const RING = [0, 1, 2, 5, 8, 7, 6, 3] as const;

/** One turn, a box for each step: a bright dot with a tail behind it. */
const TURN = RING.map((_, step) => {
  const dots = [1, 1, 1, 1, 0, 1, 1, 1, 1];
  [5, 4, 3, 2].forEach((strength, behind) => {
    dots[RING[(step + RING.length - behind) % RING.length] ?? 0] = strength;
  });
  return dots.join("");
});
const FRAMES = dotPaths(TURN, 16);

/**
 * The one spinner: the ring of dots every "this is running" mark draws, going
 * round once per `--oct-motion-spin`. Each feature used to animate its own class
 * with its own copy of the keyframe, eight of them, and they had come to
 * disagree about reduced motion: one kept turning slowly and the rest stopped,
 * which reads as a hung app. This one turns slowly there.
 *
 * The turn is a strip of eight drawings moved a step at a time, so nothing is
 * painted again while it runs. Every spinner starts where the others already
 * are, so a window with several goes round as one.
 */
export function OctantSpinner({ className, label }: OctantSpinnerProps) {
  const [started] = useState(() => performance.now());
  return (
    <span
      {...(label === undefined ? { "aria-hidden": true } : { "aria-label": label, role: "img" })}
      className={cn("octant-spinner", className)}
    >
      <svg
        aria-hidden="true"
        fill="currentColor"
        style={{ width: 16, height: 128, animationDelay: `-${String(Math.round(started))}ms` }}
        viewBox="0 0 16 128"
      >
        {FRAMES}
      </svg>
    </span>
  );
}
