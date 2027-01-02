import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import type { DragEvent } from "react";
import type { ThreadNavigationItem } from "../shell/navigationModel";

/**
 * Where a sidebar thread row can land inside the sidebar itself: Pinned, the
 * Snoozed or Settled shelf, one of the person's groups, the threads in none
 * and each of those threads, or anywhere else in the list. Each zone is an element carrying
 * `data-sidebar-row-drop`, measured when the pointer moves, the way composer
 * drop zones are.
 */
export type SidebarRowDropZone =
  | "pinned"
  | "snoozed"
  | "completed"
  | "list"
  | "ungrouped"
  | `group:${string}`
  | `thread:${ThreadRoute}:${string}`
  | `coordinator:${string}`;

/** What a drop in the sidebar asks of the thread; each is an existing row-menu action. */
export type SidebarRowDropAction =
  | "pin"
  | "unpin"
  | "settle"
  | "reopen"
  | "wake"
  | "leave-group"
  | `move-to-group:${string}`
  | `group-with:${ThreadRoute}:${string}`
  | `coordinate:${string}`;

/** What the dragged row was when the drag started. */
export interface SidebarRowDropState {
  readonly pinned?: boolean;
  readonly shelf?: "snoozed" | "completed";
  /** The row was dragged from among the pinned rows, not just a pinned thread elsewhere. */
  readonly fromPinned?: boolean;
  /** The list draws a pinned thread in its group, so moving it between groups keeps its pin. */
  readonly pinStays?: boolean;
  /** A Project conversation: its Project owns everything but its pin. */
  readonly pinOnly?: boolean;
  /** An ordinary Code thread a coordinator of its Project can take. */
  readonly coordinatable?: boolean;
}

/**
 * Marks the row of a coordinator at work as a place an ordinary thread of its Project can be
 * dropped on. The row may take a drop for a group as well, so this is a mark of
 * its own.
 */
export function coordinatorDropTarget(thread: ThreadNavigationItem): {
  readonly "data-coordinator-drop"?: string;
  readonly "data-coordinator-drop-project"?: string;
} {
  return thread.mode === THREAD_ROUTE.checkout &&
    thread.projectId !== undefined &&
    thread.projectConversationShortcut !== true &&
    thread.takesThreads === true
    ? {
        "data-coordinator-drop": thread.threadId,
        "data-coordinator-drop-project": thread.projectId,
      }
    : {};
}

/**
 * Lights the zone a dragged row is over, straight on the zones' own elements,
 * so the sidebar does not re-render on each move; none lights nothing. The
 * rules that pick the zone load with the first drag (`sidebarRowDropRules`).
 */
export function lightSidebarRowDropZone(zone: SidebarRowDropZone | undefined): void {
  // Applied on every move, so a zone drawn after the drag started is lit too.
  for (const element of document.querySelectorAll<HTMLElement>("[data-sidebar-row-drop]")) {
    if (element.dataset.sidebarRowDrop === zone) element.dataset.dropLit = "true";
    else delete element.dataset.dropLit;
  }
  for (const element of document.querySelectorAll<HTMLElement>("[data-coordinator-drop]")) {
    if (`coordinator:${element.dataset.coordinatorDrop ?? ""}` === zone)
      element.dataset.dropLit = "true";
    else if (zone === undefined || element.dataset.sidebarRowDrop !== zone)
      delete element.dataset.dropLit;
  }
}

function carriesFiles(transfer: DataTransfer | null): transfer is DataTransfer {
  return transfer !== null && [...transfer.types].includes("Files");
}

/**
 * Files from the computer dropped on a thread row, wherever the row is drawn
 * (the sidebar, a server's Projects, a Project's overview): the row opens its
 * thread through `open`, never through its click, which a cancelled drag may
 * have told to ignore the next press. The files then wait for that thread's
 * composer, which attaches them through its own path and limits. Only a drag
 * that carries files lights the row; a dragged row or text passes over it.
 */
export function threadRowFileDrop(
  open: () => void,
  offer: ((files: ReadonlyArray<File>) => void) | undefined,
): {
  readonly onDragOver?: (event: DragEvent<HTMLElement>) => void;
  readonly onDragLeave?: (event: DragEvent<HTMLElement>) => void;
  readonly onDrop?: (event: DragEvent<HTMLElement>) => void;
} {
  if (offer === undefined) return {};
  return {
    onDragOver: (event) => {
      if (!carriesFiles(event.dataTransfer)) return;
      event.preventDefault();
      // Only the lit row's look; a stylesheet that fails to load costs nothing else.
      void import("./sidebar-row-drop.css").catch(() => undefined);
      event.dataTransfer.dropEffect = "copy";
      event.currentTarget.dataset.fileDropOver = "true";
    },
    onDragLeave: (event) => {
      delete event.currentTarget.dataset.fileDropOver;
    },
    onDrop: (event) => {
      delete event.currentTarget.dataset.fileDropOver;
      if (!carriesFiles(event.dataTransfer)) return;
      event.preventDefault();
      const files = [...event.dataTransfer.files];
      if (files.length === 0) return;
      open();
      offer(files);
    },
  };
}
