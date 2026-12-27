import { swipePath, type ScreenFraction } from "./swipePath";

/** One finger's straight path, as fractions of the screen. */
export interface FingerPath {
  readonly from: ScreenFraction;
  readonly to: ScreenFraction;
}

export interface PinchFingers {
  readonly first: FingerPath;
  readonly second: FingerPath;
}

/** Where both fingers are, and how long after they went down. */
export interface PinchSample {
  readonly first: ScreenFraction;
  readonly second: ScreenFraction;
  readonly atMs: number;
}

/** The share of the room around the centre the fingers use, so neither starts on a system edge. */
const ROOM_SHARE = 0.9;
/** The widest the fingers stand apart, as a share of the screen's shorter side: about a hand. */
const WIDEST_SHARE = 0.6;
/** Fingers whose widest gap is under this many pixels have no room to pinch. */
const NARROWEST_SPREAD_PX = 80;
/** Two fingers closer than this many pixels read as one. */
const CLOSEST_FINGERS_PX = 24;

/**
 * Two fingers either side of `center` whose distance changes by `scale`. They
 * lie along the axis with more room around the centre and stay as far apart as
 * it allows, because a longer movement is read more exactly. Nothing when the
 * centre is too close to a corner for the fingers to make that change: the
 * caller refuses it rather than pinching by some other amount.
 */
export function pinchFingers(
  center: { readonly x: number; readonly y: number },
  scale: number,
  screen: { readonly width: number; readonly height: number },
): PinchFingers | undefined {
  if (!(scale > 0) || !Number.isFinite(scale)) return undefined;
  const across = 2 * Math.min(center.x, screen.width - center.x);
  const along = 2 * Math.min(center.y, screen.height - center.y);
  const horizontal = across > along;
  const wide = Math.min(
    Math.max(across, along) * ROOM_SHARE,
    Math.min(screen.width, screen.height) * WIDEST_SHARE,
  );
  const close = wide / Math.max(scale, 1 / scale);
  if (wide < NARROWEST_SPREAD_PX || close < CLOSEST_FINGERS_PX) return undefined;
  const at = (gap: number, side: 1 | -1): ScreenFraction => ({
    x: (center.x + (horizontal ? (side * gap) / 2 : 0)) / screen.width,
    y: (center.y + (horizontal ? 0 : (side * gap) / 2)) / screen.height,
  });
  const [start, end] = scale > 1 ? [close, wide] : [wide, close];
  return {
    first: { from: at(start, -1), to: at(end, -1) },
    second: { from: at(start, 1), to: at(end, 1) },
  };
}

/** Both fingers' paths at a swipe's pace, sampled together so they move as one gesture. */
export function pinchPath(fingers: PinchFingers, durationMs: number): ReadonlyArray<PinchSample> {
  const second = swipePath(fingers.second.from, fingers.second.to, durationMs);
  return swipePath(fingers.first.from, fingers.first.to, durationMs).map((sample, index) => {
    const other = second[index] ?? fingers.second.to;
    return {
      first: { x: sample.x, y: sample.y },
      second: { x: other.x, y: other.y },
      atMs: sample.atMs,
    };
  });
}
