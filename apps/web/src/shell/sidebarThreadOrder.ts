/**
 * The threads the sidebar draws, top to bottom. The renderer reads the rows it
 * already shows, so the order follows the person's arrangement, filters and
 * folds without a second ordering that could drift from the list: a row the
 * sidebar leaves out (a folded group, a closed Snoozed or Settled shelf, a
 * filtered row) has no place in it.
 */
export function readSidebarThreadOrder(root: ParentNode = document): ReadonlyArray<string> {
  const content = root.querySelector("[data-octant-sidebar-content]");
  if (content === null) return [];
  const order: string[] = [];
  const seen = new Set<string>();
  for (const row of content.querySelectorAll<HTMLElement>("button[data-thread-id]")) {
    const threadId = row.dataset.threadId;
    if (threadId === undefined || seen.has(threadId)) continue;
    // A shelf is a place to put threads away, not part of the working order.
    if (row.closest("[hidden], [inert], .project-shelf") !== null) continue;
    seen.add(threadId);
    order.push(threadId);
  }
  return order;
}
