import { matchKeybinding } from "@octant/domain";
import { useEffect, useRef } from "react";
import { useKeybindings } from "../keybindings/useKeybindings";
import { isApplePlatform } from "../platform";

/**
 * Runs `onNewThread` on the new-thread chord (Mod+N by default). It answers in
 * a text field too: the chord types nothing, and the composer is where a person
 * most often is when they decide to start over.
 */
export function useNewThreadShortcut(onNewThread: () => void, onNewCoordinator?: () => void): void {
  const { keybindings } = useKeybindings();
  // The shell rebuilds its actions every render; reading the latest one here
  // keeps the window listener from being swapped on each of them.
  const latest = useRef({ onNewThread, onNewCoordinator });
  latest.current = { onNewThread, onNewCoordinator };
  useEffect(() => {
    function onKeyDown(event: globalThis.KeyboardEvent): void {
      if (event.defaultPrevented || event.isComposing) return;
      const action = matchKeybinding(keybindings, event, isApplePlatform());
      const start =
        action === "new-thread"
          ? latest.current.onNewThread
          : action === "new-coordinator"
            ? latest.current.onNewCoordinator
            : undefined;
      if (start === undefined) return;
      event.preventDefault();
      start();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [keybindings]);
}
