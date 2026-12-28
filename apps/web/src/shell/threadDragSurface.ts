import { decodeThreadId } from "@octant/contracts/thread-id";
import type { OctantMode } from "@octant/contracts/modes";
import type { WorkspaceTab } from "@octant/contracts/shell";
import { threadSurface } from "./threadSurface";
import type { SidebarThreadDragRow } from "./useWorkspaceTabDrag";

/**
 * Older sidebar entries can lack their own route. Recover it from the
 * originating list, since the focused pane can belong to another route.
 */
export function sidebarRowMode(
  activeMode: OctantMode,
  threadId: string,
  folderlessThreadIds: ReadonlySet<string>,
): OctantMode {
  if (activeMode === "code") return "code";
  return folderlessThreadIds.has(threadId) ? "chat" : "work";
}

/** A drag must resolve to the same visible pane as a click on this row. */
export function threadDragSurface(mode: OctantMode, row: SidebarThreadDragRow): WorkspaceTab {
  return threadSurface(mode, { id: decodeThreadId(row.threadId), title: row.title });
}
