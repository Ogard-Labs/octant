import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { decodeThreadId } from "@octant/contracts/thread-id";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import type { WorkspaceTab } from "@octant/contracts/shell";
import { threadSurface } from "./threadSurface";
import type { SidebarThreadDragRow } from "./useWorkspaceTabDrag";

/**
 * Older sidebar entries can lack their own route. Recover it from the
 * originating list, since the focused pane can belong to another route.
 */
export function sidebarRowMode(
  activeMode: ThreadRoute,
  threadId: string,
  folderlessThreadIds: ReadonlySet<string>,
): ThreadRoute {
  if (activeMode === THREAD_ROUTE.checkout) return THREAD_ROUTE.checkout;
  return folderlessThreadIds.has(threadId) ? THREAD_ROUTE.text : THREAD_ROUTE.folder;
}

/** A drag must resolve to the same visible pane as a click on this row. */
export function threadDragSurface(mode: ThreadRoute, row: SidebarThreadDragRow): WorkspaceTab {
  return threadSurface(mode, { id: decodeThreadId(row.threadId), title: row.title });
}
