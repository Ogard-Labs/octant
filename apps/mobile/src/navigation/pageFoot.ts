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

/** What the screen's bar covers of the page's first view, which the system keeps its rows clear of. */
export const PageEdgeContext = createContext(0);

/**
 * Room a list leaves under its last line, so that it can be scrolled clear of
 * the low picture. The system keeps a list clear of its own bar; a browser,
 * which has the development mock, does not.
 */
export function footRoom(foot: PageFoot | undefined): number {
  if (foot === undefined) return 0;
  return (foot.tabs ? SHORE + CLEARS : 0) + (Platform.OS === "web" ? foot.covered : 0);
}
