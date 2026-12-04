import { matchKeybinding } from "@octant/domain";
import { useEffect, useRef } from "react";
import { useKeybindings } from "../keybindings/useKeybindings";
import { isApplePlatform } from "../platform";

/**
 * Runs `onSearch` on the thread search chord (Mod+Shift+K by default). It
 * answers in a text field too, because the chord types nothing there, but not
 * in the code editor, which keeps Delete Line on the same keys.
 */
export function useThreadSearchShortcut(onSearch: () => void): void {
  const { keybindings } = useKeybindings();
  // The shell rebuilds its actions every render; reading the latest one here
  // keeps the window listener from being swapped on each of them.
  const latest = useRef(onSearch);
  latest.current = onSearch;
  useEffect(() => {
    function onKeyDown(event: globalThis.KeyboardEvent): void {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.target instanceof Element && event.target.closest(".monaco-editor") !== null) {
        return;
      }
      if (matchKeybinding(keybindings, event, isApplePlatform()) !== "thread-search") return;
      event.preventDefault();
      latest.current();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [keybindings]);
}
