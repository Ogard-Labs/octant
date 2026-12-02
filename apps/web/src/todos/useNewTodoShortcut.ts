import { matchKeybinding } from "@octant/domain";
import { useEffect, useRef } from "react";
import { useKeybindings } from "../keybindings/useKeybindings";
import { isApplePlatform } from "../platform";

/**
 * Runs `onNew` on the new-to-do chord (Mod+Shift+L by default). It answers in
 * a text field too: the chord types nothing there.
 */
export function useNewTodoShortcut(onNew: () => void): void {
  const { keybindings } = useKeybindings();
  const latest = useRef(onNew);
  latest.current = onNew;
  useEffect(() => {
    function onKeyDown(event: globalThis.KeyboardEvent): void {
      if (matchKeybinding(keybindings, event, isApplePlatform()) !== "new-todo") return;
      event.preventDefault();
      latest.current();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [keybindings]);
}
