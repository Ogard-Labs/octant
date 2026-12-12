import { formatChord, isShadowedKeybinding, matchKeybinding } from "@octant/domain";
import { useEffect, useRef } from "react";
import { useKeybindings } from "../keybindings/useKeybindings";
import { isApplePlatform } from "../platform";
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
 * 2026-11-29 View held only zoom and Full Screen. The terminal's chord
 * (`terminal-toggle`, Mod+J) runs the same Terminal command from anywhere in
 * the window, a text field and the code editor included, where it types
 * nothing. The window reports the sidebar's and the terminal's chords, so a
 * person who rebound one sees their own in the menu.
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
  useEffect(() => {
    function onKeyDown(event: globalThis.KeyboardEvent): void {
      if (event.defaultPrevented || event.isComposing) return;
      if (matchKeybinding(keybindings, event, isApplePlatform()) !== "terminal-toggle") return;
      event.preventDefault();
      const opener =
        document.activeElement instanceof HTMLElement ? document.activeElement : document.body;
      latest.current.toggleTerminal(opener);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [keybindings]);

  const report = hostBridge?.setViewMenuShortcuts;
  const sidebarChord = keybindings.bindings.get("toggle-sidebar");
  const sidebar = sidebarChord === undefined ? undefined : formatChord(sidebarChord);
  // A chord another action holds would run that action, not this one, so the
  // menu shows none rather than a chord that does something else.
  const terminalChord = isShadowedKeybinding(keybindings, "terminal-toggle")
    ? undefined
    : keybindings.bindings.get("terminal-toggle");
  const terminal = terminalChord === undefined ? undefined : formatChord(terminalChord);
  useEffect(() => {
    report?.({
      ...(sidebar === undefined ? {} : { "toggle-sidebar": sidebar }),
      ...(terminal === undefined ? {} : { "toggle-terminal": terminal }),
    });
  }, [report, sidebar, terminal]);
}
