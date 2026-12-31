import { PixelRatio } from "react-native";

/**
 * The marks of the state work is in: three rows of three dots, each digit the
 * step its dot is drawn at. They are the desktop's own drawings, so a thread
 * wears one mark for one state on every screen a person has.
 */
export const STATE_DOTS = {
  "state-working": "123104115",
  "state-needs-you": "333353333",
  "state-finished": "555505555",
  "state-failed": "505050505",
  "state-limited": "555050555",
  "state-waiting": "111555111",
  "state-later": "252255222",
  "state-paused": "505505505",
  "state-idle": "222202222",
} as const;
export type StateDotsName = keyof typeof STATE_DOTS;

export function isStateDots(name: string): name is StateDotsName {
  return Object.hasOwn(STATE_DOTS, name);
}

/** How strong each step of a dot is drawn, from none to whole. */
export const DOT_STRENGTH: ReadonlyArray<number> = [0, 0.16, 0.35, 0.55, 0.8, 1];

/** Where the nine dots of a mark stand, on whole pixels of the phone's screen. */
export function dotPlaces(size: number): {
  readonly dot: number;
  readonly places: ReadonlyArray<{ readonly left: number; readonly top: number }>;
} {
  const dot = PixelRatio.roundToNearestPixel(size / 8);
  const inset = PixelRatio.roundToNearestPixel((size - 5 * dot) / 2);
  return {
    dot,
    places: Array.from({ length: 9 }, (_, index) => ({
      left: inset + (index % 3) * 2 * dot,
      top: inset + Math.floor(index / 3) * 2 * dot,
    })),
  };
}
