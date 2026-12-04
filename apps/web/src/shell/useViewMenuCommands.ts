import { formatChord } from "@octant/domain";
import { useEffect, useRef } from "react";
import { useKeybindings } from "../keybindings/useKeybindings";
import type { OctantHostBridge } from "./hostBridge";

export interface ViewMenuActions {
  /** The sidebar chord's own action. */
  readonly toggleSidebar: () => void;
  /** The Terminal tool button at the sheet's corner, pressed for the focused pane. */
  readonly toggleTerminal: (opener: HTMLElement) => void;
  /** The Environment tool button at the sheet's corner, pressed for the focused pane. */
  readonly toggleEnvironment: (opener: HTMLElement) => void;
}

/**
 * The desktop's native View menu runs the window's own commands: the sidebar
 * chord's action and the Terminal and Environment tool buttons. Until
 * 2026-11-29 View held only zoom and Full Screen. The window also reports
 * the sidebar's chord, so a person who rebound it sees their own in the menu.
 */
export function useViewMenuCommands(
  hostBridge:
    | Pick<OctantHostBridge, "subscribeViewMenuCommand" | "setViewMenuShortcuts">
    | undefined,
  actions: ViewMenuActions,
): void {
  const latest = useRef(actions);
  latest.current = actions;
  const subscribe = hostBridge?.subscribeViewMenuCommand;
  useEffect(() => {
    if (subscribe === undefined) return;
    return subscribe((command) => {
      // Focus goes back where it was when the tool closes again.
      const opener =
        document.activeElement instanceof HTMLElement ? document.activeElement : document.body;
      if (command === "toggle-sidebar") latest.current.toggleSidebar();
      else if (command === "toggle-terminal") latest.current.toggleTerminal(opener);
      else latest.current.toggleEnvironment(opener);
    });
  }, [subscribe]);

  const { keybindings } = useKeybindings();
  const report = hostBridge?.setViewMenuShortcuts;
  const sidebarChord = keybindings.bindings.get("toggle-sidebar");
  const sidebar = sidebarChord === undefined ? undefined : formatChord(sidebarChord);
  useEffect(() => {
    report?.(sidebar === undefined ? {} : { "toggle-sidebar": sidebar });
  }, [report, sidebar]);
}
