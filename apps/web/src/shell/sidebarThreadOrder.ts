import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { sidebarThreadKey } from "../projects/projectThreadGrouping";
import type { SidebarThreadTarget } from "./navigationModel";

/**
 * The threads the sidebar draws, top to bottom. The renderer reads the rows it
 * already shows, so the order follows the person's arrangement, filters and
 * folds without a second ordering that could drift from the list: a row the
 * sidebar leaves out (a folded group, a filtered row) has no place in it.
 */
export function readSidebarThreadOrder(
  root: ParentNode = document,
): ReadonlyArray<SidebarThreadTarget> {
  const content = root.querySelector("[data-octant-sidebar-content]");
  if (content === null) return [];
  const order: SidebarThreadTarget[] = [];
  const seen = new Set<string>();
  for (const row of content.querySelectorAll<HTMLElement>("button[data-thread-id]")) {
    const { threadId, threadMode: mode } = row.dataset;
    if (
      threadId === undefined ||
      (mode !== THREAD_ROUTE.text && mode !== THREAD_ROUTE.folder && mode !== THREAD_ROUTE.checkout)
    )
      continue;
    const key = sidebarThreadKey(mode, threadId);
    if (seen.has(key)) continue;
    // A shelf is a place to put threads away, not part of the working order.
    if (row.closest("[hidden], [inert], section[data-shelf]") !== null) continue;
    seen.add(key);
    order.push({ mode, threadId });
  }
  return order;
}
