import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { decodeThreadId, type ThreadId } from "@octant/contracts/thread-id";
import type { ProjectId } from "@octant/contracts/projects";
import type {
  PaneId,
  WorkspaceLayoutNode,
  WorkspacePane,
  WorkspaceTab,
} from "@octant/contracts/shell";
import { workspaceWelcomeTitle } from "@octant/domain/shell-policy";

export function activeSurfaceTitle(
  layout: WorkspaceLayoutNode,
  activePaneId: PaneId,
  liveThreadTitles?: ReadonlyMap<string, string>,
): string {
  const surface = findWorkspacePane(layout, activePaneId)?.surface;
  return surface === undefined ? "Octant" : workspaceSurfaceTitle(surface, liveThreadTitles);
}

/**
 * The title a pane or tab shows for a surface.
 *
 * A thread's tab stores the title the thread had when the tab opened, and the
 * workspace layout is not rewritten when the thread is renamed, in this window
 * or another. The rows the navigation already keeps current are the title's
 * source, so a rename shows on an open pane as soon as it shows in the
 * sidebar. A thread on another host is left alone: this window does not read
 * that host's rows.
 *
 * A terminal's tab names the program running in place of its shell, by the
 * tab's id, while one runs, and its own title at the prompt.
 */
export function workspaceSurfaceTitle(
  surface: WorkspaceTab,
  liveThreadTitles?: ReadonlyMap<string, string>,
  runningPrograms?: ReadonlyMap<string, string>,
): string {
  if (surface.kind === "code-terminal") {
    return runningPrograms?.get(String(surface.id)) ?? surface.title;
  }
  if (surface.kind === "thread" && !("hostId" in surface && surface.hostId !== undefined)) {
    return liveThreadTitles?.get(String(surface.threadId)) ?? surface.title;
  }
  if (surface.kind === "welcome") return workspaceWelcomeTitle(surface.mode, surface.title);
  return surface.title;
}

export function activeFolderlessThreadTabId(
  layout: WorkspaceLayoutNode,
  activePaneId: PaneId,
): ThreadId | undefined {
  const surface = findWorkspacePane(layout, activePaneId)?.surface;
  if (surface?.kind === "agent-run" && surface.mode === THREAD_ROUTE.text) {
    // A subagent's pane belongs to the thread that started it, so the dock
    // and its tools stay on that thread while the subagent is in front.
    return decodeThreadId(String(surface.parentThreadId));
  }
  return surface?.kind === "thread" && surface.mode === THREAD_ROUTE.text
    ? surface.threadId
    : undefined;
}

export function activeDraftProjectId(
  layout: WorkspaceLayoutNode,
  activePaneId: PaneId,
): ProjectId | undefined {
  const surface = findWorkspacePane(layout, activePaneId)?.surface;
  return surface?.kind === "draft-thread" ? surface.projectId : undefined;
}

export function activeDraftTabKey(
  layout: WorkspaceLayoutNode,
  activePaneId: PaneId,
): string | undefined {
  const surface = findWorkspacePane(layout, activePaneId)?.surface;
  return surface?.kind === "draft-thread"
    ? `${String(surface.id)}:${surface.projectId === undefined ? "unfiled" : String(surface.projectId)}`
    : undefined;
}

/**
 * The local checkout thread the active pane is showing. When the active pane shows
 * a utility surface (Browser, Files, Side Chat, Preview) instead, the Code
 * thread visible in a sibling pane stays active so its transcript is not
 * unloaded just because the user clicked into the other pane.
 */
export function activeCheckoutThreadTabId(
  layout: WorkspaceLayoutNode,
  activePaneId: PaneId,
): ThreadId | undefined {
  const surface = findWorkspacePane(layout, activePaneId)?.surface;
  const focused = localCheckoutThreadTabId(surface);
  if (focused !== undefined) return focused;
  if (surface?.kind === "agent-run" && surface.mode === THREAD_ROUTE.checkout) {
    // The subagent's own parent, not whichever checkout thread is first in view.
    return decodeThreadId(String(surface.parentThreadId));
  }
  switch (surface?.kind) {
    case "browser":
    case "files":
    case "side-chat":
    case "preview":
      return visibleLocalCheckoutThreadTabId(layout);
    default:
      return undefined;
  }
}

/**
 * Every local checkout thread this window has open, in any pane of the Code tree.
 *
 * Keyed on the thread, not the surface: a thread's overview, terminal,
 * and workbench are several views of one conversation, and giving each its own
 * controller would open the same thread's stream several times over.
 */
export function openLocalCheckoutThreadIds(layout: WorkspaceLayoutNode): ReadonlyArray<ThreadId> {
  const open: ThreadId[] = [];
  collect(layout);
  return open;

  function collect(node: WorkspaceLayoutNode): void {
    if (node.kind !== "pane") {
      collect(node.first);
      collect(node.second);
      return;
    }
    const threadId = openCodeTabThreadId(node.surface);
    if (threadId === undefined) return;
    if (open.some((candidate) => String(candidate) === String(threadId))) return;
    open.push(threadId);
  }
}

function openCodeTabThreadId(surface: WorkspaceTab): ThreadId | undefined {
  const local = localCheckoutThreadTabId(surface);
  if (local !== undefined) return local;
  // An Apple workbench surface is bound to a checkout thread like the others. The
  // active-thread lookup leaves it out because focus resting there does not
  // make it the thread in view; it still needs that thread's own controller.
  if (surface.kind !== "apple-workbench") return undefined;
  if ("hostId" in surface && surface.hostId !== undefined) return undefined;
  return surface.threadId;
}

function localCheckoutThreadTabId(surface: WorkspaceTab | undefined): ThreadId | undefined {
  if (surface !== undefined && "hostId" in surface && surface.hostId !== undefined)
    return undefined;
  switch (surface?.kind) {
    case "thread":
      return surface.mode === THREAD_ROUTE.checkout ? surface.threadId : undefined;
    case "code-file":
    case "code-terminal":
    case "code-test":
    case "code-git":
    case "code-pr":
    case "code-local-review":
      return surface.threadId;
    default:
      return undefined;
  }
}

function visibleLocalCheckoutThreadTabId(layout: WorkspaceLayoutNode): ThreadId | undefined {
  if (layout.kind === "pane") {
    return localCheckoutThreadTabId(layout.surface);
  }
  return (
    visibleLocalCheckoutThreadTabId(layout.first) ?? visibleLocalCheckoutThreadTabId(layout.second)
  );
}

export function activeFolderThreadTabId(
  layout: WorkspaceLayoutNode,
  activePaneId: PaneId,
): string | undefined {
  const surface = findWorkspacePane(layout, activePaneId)?.surface;
  if (surface?.kind === "agent-run" && surface.mode === THREAD_ROUTE.folder) {
    return String(surface.parentThreadId);
  }
  return surface?.kind === "thread" &&
    surface.mode === THREAD_ROUTE.folder &&
    surface.hostId === undefined
    ? String(surface.threadId)
    : undefined;
}

export function activeProjectTabId(
  layout: WorkspaceLayoutNode,
  activePaneId: PaneId,
): ProjectId | undefined {
  const surface = findWorkspacePane(layout, activePaneId)?.surface;
  return surface?.kind === "project" ? surface.projectId : undefined;
}

export function findWorkspacePane(
  layout: WorkspaceLayoutNode,
  paneId: PaneId,
): WorkspacePane | undefined {
  if (layout.kind === "pane") {
    return String(layout.paneId) === String(paneId) ? layout : undefined;
  }
  return findWorkspacePane(layout.first, paneId) ?? findWorkspacePane(layout.second, paneId);
}

/**
 * Every thread this window currently has open in any pane, in any mode.
 *
 * The sidebar marks all of them, not only the focused one: with several panes
 * showing several threads, exactly one highlighted row is a lie about what the
 * window is holding. Ids are stringified because the sidebar compares against
 * navigation ids that are not branded per mode.
 */
export function openThreadIds(layout: WorkspaceLayoutNode): ReadonlyArray<string> {
  return threadIdsIn(layout, () => true);
}

/**
 * The threads whose conversation a pane shows, with its composer. A pane on a
 * thread's file, review or browser holds the thread too, but has nowhere to
 * say what happened to it.
 */
export function openConversationIds(layout: WorkspaceLayoutNode): ReadonlyArray<string> {
  return threadIdsIn(layout, ({ kind }) => kind === "thread");
}

function threadIdsIn(
  layout: WorkspaceLayoutNode,
  counts: (surface: WorkspaceTab) => boolean,
): ReadonlyArray<string> {
  const open: string[] = [];
  collect(layout);
  return open;

  function collect(node: WorkspaceLayoutNode): void {
    if (node.kind !== "pane") {
      collect(node.first);
      collect(node.second);
      return;
    }
    const surface: WorkspaceTab = node.surface;
    if (!("threadId" in surface) || surface.threadId === undefined || !counts(surface)) return;
    const threadId = String(surface.threadId);
    if (open.includes(threadId)) return;
    open.push(threadId);
  }
}
