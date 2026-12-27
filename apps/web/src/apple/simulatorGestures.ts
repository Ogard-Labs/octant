/** A pointer position in the window's own coordinates, and when it was there. */
export interface PointerSample {
  readonly x: number;
  readonly y: number;
  readonly atMs: number;
}

/** Where the device's screen is drawn in the window. */
export interface DrawnScreen {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

type DevicePoint = { readonly x: number; readonly y: number };

export type SimulatorGesture =
  | { readonly kind: "tap"; readonly point: DevicePoint }
  | {
      readonly kind: "swipe";
      readonly from: DevicePoint;
      readonly to: DevicePoint;
      readonly durationMs: number;
    };

/** A finger that moved less than this between press and release meant a tap. */
const TAP_SLOP_PX = 10;
const SHORTEST_SWIPE_MS = 80;
const LONGEST_SWIPE_MS = 2_000;
/** A press that rests this long is a hold, on the device as in the pane. */
export const HOLD_AFTER_MS = 500;
/** How long the device's finger stays down for a hold: past iOS's own threshold with room to spare. */
export const HOLD_MS = 800;
/** How long two fingers take on the device for one pinch of the trackpad. */
export const PINCH_MS = 400;
/** A pinch that changes less than this is a wobble, not a zoom. */
const SMALLEST_PINCH = 1.05;
const LARGEST_PINCH = 10;
/** Browsers report a trackpad pinch as wheel movement; this much of it doubles or halves. */
const PINCH_WHEEL_PER_E = 100;

/** Whether a press has moved far enough to be a drag. */
export function hasMoved(
  from: { readonly x: number; readonly y: number },
  to: { readonly x: number; readonly y: number },
): boolean {
  return Math.hypot(to.x - from.x, to.y - from.y) >= TAP_SLOP_PX;
}

/** How much a trackpad pinch zooms, from the wheel movement it was reported as; nothing for a wobble. */
export function pinchScaleFrom(wheelDelta: number): number | undefined {
  const scale = clamp(Math.exp(-wheelDelta / PINCH_WHEEL_PER_E), 1 / LARGEST_PINCH, LARGEST_PINCH);
  if (Math.max(scale, 1 / scale) < SMALLEST_PINCH) return undefined;
  return Math.round(scale * 100) / 100;
}

/** A point on the drawn screen in the device's own pixels; nothing beside the screen. */
export function devicePointAt(
  at: { readonly x: number; readonly y: number },
  drawn: DrawnScreen,
  screen: { readonly width: number; readonly height: number },
  turned = false,
): DevicePoint | undefined {
  const gesture = gestureFrom({ ...at, atMs: 0 }, { ...at, atMs: 0 }, drawn, screen, turned);
  return gesture?.kind === "tap" ? gesture.point : undefined;
}

/**
 * What a press and a release on the drawn screen mean to the device. Both are
 * given in the device's own pixels: frames are scaled for the pane, so the
 * drawn size says nothing about where a point is on the device.
 */
export function gestureFrom(
  down: PointerSample,
  up: PointerSample,
  drawn: DrawnScreen,
  screen: { readonly width: number; readonly height: number },
  /**
   * The drawn picture is the device's frame turned a quarter clockwise, so a
   * point on it is turned back into the frame's own pixel space.
   */
  turned = false,
): SimulatorGesture | undefined {
  if (drawn.width <= 0 || drawn.height <= 0) return undefined;
  const inside =
    down.x >= drawn.left &&
    down.x <= drawn.left + drawn.width &&
    down.y >= drawn.top &&
    down.y <= drawn.top + drawn.height;
  // A press that began beside the screen was not a touch on the device.
  if (!inside) return undefined;
  const onDevice = (sample: PointerSample): DevicePoint => {
    const across = clamp(sample.x - drawn.left, 0, drawn.width) / drawn.width;
    const down = clamp(sample.y - drawn.top, 0, drawn.height) / drawn.height;
    // A frame turned a quarter clockwise puts its top edge on the right, so
    // the frame's x runs down the picture and its y runs from the right edge.
    const [x, y] = turned ? [down, 1 - across] : [across, down];
    return { x: Math.round(x * screen.width), y: Math.round(y * screen.height) };
  };
  if (!hasMoved(down, up)) {
    return { kind: "tap", point: onDevice(down) };
  }
  return {
    kind: "swipe",
    from: onDevice(down),
    // A drag that ran off the screen ends where the finger left it.
    to: onDevice(up),
    durationMs: Math.round(clamp(up.atMs - down.atMs, SHORTEST_SWIPE_MS, LONGEST_SWIPE_MS)),
  };
}

const NAMED_KEYS: Readonly<Record<string, string>> = {
  Enter: "return",
  Backspace: "delete",
  Escape: "escape",
  ArrowLeft: "left",
  ArrowRight: "right",
  ArrowUp: "up",
  ArrowDown: "down",
};

/**
 * What a key pressed on the focused screen means to the device, or nothing
 * when the key belongs to the app: a shortcut, a bare modifier, or Tab, which
 * has to keep moving focus out of the screen.
 */
export function keyIntentFor(event: {
  readonly key: string;
  readonly metaKey?: boolean;
  readonly ctrlKey?: boolean;
  readonly altKey?: boolean;
}):
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "key"; readonly key: string }
  | undefined {
  if (event.metaKey === true || event.ctrlKey === true) return undefined;
  const named = NAMED_KEYS[event.key];
  if (named !== undefined) return { kind: "key", key: named };
  if ([...event.key].length === 1) return { kind: "text", text: event.key };
  return undefined;
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), high);
}
