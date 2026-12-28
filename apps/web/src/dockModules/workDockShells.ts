import { forgetThreadPreference, readThreadPreference } from "../threads/threadPreferenceMigration";
import type { ProjectTerminalClient } from "@octant/client-runtime/project-terminal-client";
import { CodeTerminalId } from "@octant/contracts/checkout-threads";
import type { ProjectId } from "@octant/contracts/projects";
import { Schema } from "effect";

/** The folder thread and dock tab a Work Terminal belongs to, in its Project. */
export interface WorkDockShellPlace {
  readonly projectId: ProjectId;
  /** The shell starts in this thread's folder at its level, so it is the thread's own. */
  readonly folderThreadId: string;
  readonly tabId: string;
}

/**
 * The shell each Work dock Terminal tab opened, by Project, thread and tab, in
 * this window's session storage. Moving to another tool and back, or a reload,
 * reattaches to it rather than starting another, which would leave the first
 * running with nothing able to reach it; closing the tab stops it
 * (`stopWorkDockShell`), since a Project terminal has no thread to reach it
 * from once its tab has gone. Another window starts from its own.
 */
const STORAGE_PREFIX = "octant.thread.folder.dock-shell.v1:";

function storageKey(place: WorkDockShellPlace): string {
  return `${STORAGE_PREFIX}${[String(place.projectId), place.folderThreadId, place.tabId].join("\u0000")}`;
}

function sessionStore(): Pick<Storage, "getItem" | "setItem" | "removeItem"> | undefined {
  try {
    return globalThis.sessionStorage;
  } catch {
    return undefined;
  }
}

export function knownWorkDockShell(
  place: WorkDockShellPlace,
  storage = sessionStore(),
): CodeTerminalId | undefined {
  try {
    const saved = readThreadPreference(storage, storageKey(place));
    return Schema.is(CodeTerminalId)(saved) ? saved : undefined;
  } catch {
    return undefined;
  }
}

export function rememberWorkDockShell(
  place: WorkDockShellPlace,
  terminalId: CodeTerminalId,
  storage = sessionStore(),
): void {
  try {
    storage?.setItem(storageKey(place), String(terminalId));
  } catch {
    // Best effort: the tab still reaches its shell until the window reloads.
  }
}

export function forgetWorkDockShell(place: WorkDockShellPlace, storage = sessionStore()): void {
  try {
    forgetThreadPreference(storage, storageKey(place));
  } catch {
    // Nothing to forget where nothing could be saved.
  }
}

/** Ends the shell a Work dock Terminal tab opened, as the tab closes. */
export function stopWorkDockShell(client: ProjectTerminalClient, place: WorkDockShellPlace): void {
  const terminalId = knownWorkDockShell(place);
  if (terminalId === undefined) return;
  forgetWorkDockShell(place);
  void client
    .execute({ kind: "stop", projectId: place.projectId, terminalId })
    .catch(() => undefined);
}
