import { matchKeybinding, type OctantKeybindingActionId } from "@octant/domain";
import { useEffect, useRef } from "react";
import { useKeybindings } from "../keybindings/useKeybindings";
import { isApplePlatform } from "../platform";
import { adjacentThread, threadAtPosition, type SidebarThreadTarget } from "./navigationModel";
import { readSidebarThreadOrder } from "./sidebarThreadOrder";
import { TERMINAL_SURFACE_ATTRIBUTE } from "./terminalSlot";

const JUMP_POSITION: Partial<Record<OctantKeybindingActionId, number>> = {
  "thread-jump-1": 1,
  "thread-jump-2": 2,
  "thread-jump-3": 3,
  "thread-jump-4": 4,
  "thread-jump-5": 5,
  "thread-jump-6": 6,
  "thread-jump-7": 7,
  "thread-jump-8": 8,
  "thread-jump-9": 9,
};

// The code editor, a terminal and a dialog keep their own keys: the editor adds
// a cursor on the next-thread chord and Quick Fix is its own, and a dialog
// holds the person's attention until it closes.
const KEEPS_ITS_KEYS = `.monaco-editor, [${TERMINAL_SURFACE_ATTRIBUTE}], [role="dialog"], [role="alertdialog"], [aria-modal="true"]`;

/**
 * Opens the next, previous or numbered thread among the rows the sidebar
 * draws. A press another surface already took (an open Project list or model
 * picker that owns Mod+digit, a paired Browser page that prevents what it
 * forwards) is left alone, and so is one that does not reach a row.
 */
export function useThreadSequenceShortcuts(options: {
  readonly currentThread: SidebarThreadTarget | undefined;
  readonly open: (thread: SidebarThreadTarget) => void;
}): void {
  const { keybindings } = useKeybindings();
  const latest = useRef(options);
  latest.current = options;
  useEffect(() => {
    function onKeyDown(event: globalThis.KeyboardEvent): void {
      if (event.defaultPrevented || event.isComposing || event.repeat) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest(KEEPS_ITS_KEYS) != null) return;
      if (document.activeElement?.closest(KEEPS_ITS_KEYS) != null) return;
      const action = matchKeybinding(keybindings, event, isApplePlatform());
      if (action === undefined) return;
      const jump = JUMP_POSITION[action];
      if (jump === undefined && action !== "thread-next" && action !== "thread-previous") return;
      const order = readSidebarThreadOrder();
      const thread =
        jump !== undefined
          ? threadAtPosition(order, jump)
          : adjacentThread(
              order,
              latest.current.currentThread,
              action === "thread-next" ? "next" : "previous",
            );
      if (thread === undefined) return;
      event.preventDefault();
      latest.current.open(thread);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [keybindings]);
}
