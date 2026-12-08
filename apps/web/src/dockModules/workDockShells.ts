import type { ProjectTerminalClient } from "@octant/client-runtime/project-terminal-client";
import type { CodeTerminalId } from "@octant/contracts/code";
import type { ProjectId } from "@octant/contracts/projects";

/** The Work thread and dock tab a Work Terminal belongs to, in its Project. */
export interface WorkDockShellPlace {
  readonly projectId: ProjectId;
  /** The shell starts in this thread's folder at its level, so it is the thread's own. */
  readonly workThreadId: string;
  readonly tabId: string;
}

/**
 * The shell each Work dock Terminal tab opened, by Project, thread and tab.
 * Moving to another tool and back reattaches to it rather than starting
 * another; closing the tab stops it (`stopWorkDockShell`), since a Project
 * terminal has no thread to reach it from once its tab has gone.
 */
export const workDockShells = new Map<string, CodeTerminalId>();

export function workDockShellKey(place: WorkDockShellPlace): string {
  return [String(place.projectId), place.workThreadId, place.tabId].join("\u0000");
}

/** Ends the shell a Work dock Terminal tab opened, as the tab closes. */
export function stopWorkDockShell(client: ProjectTerminalClient, place: WorkDockShellPlace): void {
  const key = workDockShellKey(place);
  const terminalId = workDockShells.get(key);
  if (terminalId === undefined) return;
  workDockShells.delete(key);
  void client
    .execute({ kind: "stop", projectId: place.projectId, terminalId })
    .catch(() => undefined);
}
