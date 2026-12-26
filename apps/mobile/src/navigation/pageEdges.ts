import { Platform } from "react-native";
import type { Edge } from "react-native-safe-area-context";

/**
 * What stands at the foot of a page keeps clear of the home indicator and the
 * tabs. On Android the page itself ends above them.
 */
export const FOOT_EDGES: ReadonlyArray<Edge> = Platform.OS === "android" ? [] : ["bottom"];

/** Pages whose reply field stands at the foot on every visit. */
const PAGES_WITH_FOOT: ReadonlySet<string> = new Set(["thread", "newThread"]);

/**
 * The safe areas a page is laid out inside. A list runs to the bottom of the
 * screen, as on a main tab, and iOS keeps its last row clear by itself. Laid
 * out above the safe area instead, its rows were cut in a hard line there.
 */
export function pageEdges(name: string, sides: ReadonlyArray<Edge>): Edge[] {
  return PAGES_WITH_FOOT.has(name) ? [...sides, ...FOOT_EDGES] : [...sides];
}
