import { decodeWorkspaceTabId } from "@octant/contracts";
import { CodeTerminalId } from "@octant/contracts/code";
import { Schema } from "effect";
export const dockTabIds = {
  browser: decodeWorkspaceTabId("90000000-0000-4000-8000-000000000001"),
  "side-chat": decodeWorkspaceTabId("90000000-0000-4000-8000-000000000002"),
  terminal: decodeWorkspaceTabId("90000000-0000-4000-8000-000000000004"),
  tests: decodeWorkspaceTabId("90000000-0000-4000-8000-000000000005"),
  "ios-simulator": decodeWorkspaceTabId("90000000-0000-4000-8000-000000000006"),
} as const;

export function workspaceDockTabId(
  utilityTabId: string | undefined,
  surface: "browser" | "terminal",
): ReturnType<typeof decodeWorkspaceTabId> {
  if (utilityTabId !== undefined && utilityTabId !== surface) {
    return decodeWorkspaceTabId(utilityTabId);
  }
  return dockTabIds[surface];
}

/**
 * The shell a Terminal tab the side panel's + added runs: its own, named by
 * its tab, so a second Terminal is a second shell. Every dock Terminal once
 * showed the thread's shell, so a "new" Terminal was a second view of the
 * first. The thread's own Terminal has none and shows the thread's shell.
 */
export function addedTerminalId(utilityTabId: string | undefined): CodeTerminalId | undefined {
  if (utilityTabId === undefined || utilityTabId === "terminal") return undefined;
  return Schema.is(CodeTerminalId)(utilityTabId) ? utilityTabId : undefined;
}

/**
 * The workspace tab a dock Terminal tab shows, as the key its running program
 * is published under: the thread's own Terminal shares one, and a Terminal the
 * + added is its own.
 */
export function dockTerminalTabKey(dockTabId: string): string {
  return dockTabId === "terminal" ? String(dockTabIds.terminal) : dockTabId;
}
