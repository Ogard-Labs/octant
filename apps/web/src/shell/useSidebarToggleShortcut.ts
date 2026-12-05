import { matchKeybinding, type OctantKeybindingActionId } from "@octant/domain";
import { useEffect, useRef } from "react";
import { useKeybindings } from "../keybindings/useKeybindings";
import { isApplePlatform } from "../platform";

/**
 * Runs `onToggle` on the sidebar chord (Mod+Backslash by default). It answers in a
 * text field too: the chord types nothing, and hiding the sidebar while
 * writing is exactly when a person wants the room.
 */
export function useSidebarToggleShortcut(onToggle: () => void): void {
  useWindowToggleShortcut("toggle-sidebar", onToggle);
}

/**
 * Runs `onToggle` on the side panel chord (Mod+Shift+B by default), which
 * shows or hides the tools beside the thread. It answers in a text field for
 * the sidebar's reason.
 */
export function useSidePanelToggleShortcut(onToggle: () => void): void {
  useWindowToggleShortcut("toggle-side-panel", onToggle);
}

function useWindowToggleShortcut(action: OctantKeybindingActionId, onToggle: () => void): void {
  const { keybindings } = useKeybindings();
  const latest = useRef(onToggle);
  latest.current = onToggle;
  useEffect(() => {
    function onKeyDown(event: globalThis.KeyboardEvent): void {
      if (event.defaultPrevented || event.isComposing) return;
      if (matchKeybinding(keybindings, event, isApplePlatform()) !== action) return;
      event.preventDefault();
      latest.current();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [action, keybindings]);
}
