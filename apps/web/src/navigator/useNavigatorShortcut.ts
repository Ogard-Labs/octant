import { matchKeybinding } from "@octant/domain";
import { useEffect, useRef } from "react";
import { useKeybindings } from "../keybindings/useKeybindings";
import { isApplePlatform } from "../platform";

/**
 * Runs `onOpen` on the Navigator chord (Mod+Shift+A by default). It answers in
 * a text field too, since the composer is where a question usually occurs to a
 * person and the chord types nothing there. `available` is false in a window
 * that has no Navigator, which leaves the chord to whatever else holds it.
 */
export function useNavigatorShortcut(onOpen: () => void, available: boolean): void {
  const { keybindings } = useKeybindings();
  const latest = useRef(onOpen);
  latest.current = onOpen;
  useEffect(() => {
    if (!available) return;
    function onKeyDown(event: globalThis.KeyboardEvent): void {
      if (matchKeybinding(keybindings, event, isApplePlatform()) !== "open-navigator") return;
      event.preventDefault();
      latest.current();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [available, keybindings]);
}
