import { createContext } from "react";
import { Platform } from "react-native";
import { CLEARS, SHORE } from "./sceneryPlan";

/** What stands at the foot of a page the landscape shows on. */
export interface PageFoot {
  /** Whether the places stand there. */
  readonly tabs: boolean;
  /** What the system's own bar or the home indicator covers. */
  readonly covered: number;
  /** Inside the page's list, which has the landscape under its last line. */
  readonly list?: true;
}

/** Undefined where no landscape shows: another background, a sheet, or the sidebar's lists. */
export const PageFootContext = createContext<PageFoot | undefined>(undefined);

/** What the screen's bar covers of a page that begins behind it, where the system keeps a list's rows below. */
export const PageEdgeContext = createContext(0);

/** How far Android's own tab bar, Material's, reaches over a page above what the system covers. */
const ANDROID_TABS = 80;

/** What lies over a page's foot, where the system covers this much. On iOS that has the tab bar in it. */
export function coveredFoot(system: number, tabs: boolean): number {
  return system + (tabs && Platform.OS === "android" ? ANDROID_TABS : 0);
}

/**
 * Room a list leaves under its last line, so that it can be scrolled clear of
 * the low picture. Only iOS keeps a list clear of what covers the foot.
 */
export function footRoom(foot: PageFoot | undefined): number {
  if (foot === undefined) return 0;
  return (foot.tabs ? SHORE + CLEARS : 0) + (Platform.OS === "ios" ? 0 : foot.covered);
}
