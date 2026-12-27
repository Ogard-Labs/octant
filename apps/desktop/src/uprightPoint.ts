import type { ScreenFacing, ScreenSize } from "./simulatorDeviceHelper";
import type { FingerPath } from "./pinchPath";
import type { ScreenFraction } from "./swipePath";

/**
 * The size of a screen as it is shown. A Simulator reports the size it is
 * built with, which stays upright-phone shaped whichever way it is turned.
 */
export function shownSize(screen: ScreenSize, facing: ScreenFacing): ScreenSize {
  return facing === "landscape-left" || facing === "landscape-right"
    ? { width: screen.height, height: screen.width }
    : screen;
}

/**
 * A point on the screen as it is shown, as the point on the device a finger
 * goes to. Both are fractions from the top-left corner.
 */
export function onDevice(point: ScreenFraction, facing: ScreenFacing): ScreenFraction {
  switch (facing) {
    case "portrait":
      return point;
    case "upside-down":
      return { x: 1 - point.x, y: 1 - point.y };
    case "landscape-left":
      return { x: point.y, y: 1 - point.x };
    case "landscape-right":
      return { x: 1 - point.y, y: point.x };
  }
}

export function pathOnDevice(path: FingerPath, facing: ScreenFacing): FingerPath {
  return { from: onDevice(path.from, facing), to: onDevice(path.to, facing) };
}
