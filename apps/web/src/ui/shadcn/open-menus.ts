import type { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { useCallback, useEffect, useRef, type RefObject } from "react";

type ActionsRef = RefObject<MenuPrimitive.Root.Actions | null>;

const openMenus = new Set<ActionsRef>();

/**
 * Closes every open menu, for a page that opens with no press of its own to
 * dismiss them, as Settings does from the desktop app's menu. Left open, a menu
 * hung over the page, in the window's corner once what it opened from was gone.
 */
export function closeOpenMenus(): void {
  for (const actions of Array.from(openMenus)) actions.current?.close();
}

/** A menu root's place among the open ones: its actions, and what to say as it opens or closes. */
export function useOpenMenu(): {
  readonly actionsRef: ActionsRef;
  readonly noteOpen: (open: boolean) => void;
} {
  const actionsRef = useRef<MenuPrimitive.Root.Actions | null>(null);
  const noteOpen = useCallback((open: boolean) => {
    if (open) openMenus.add(actionsRef);
    else openMenus.delete(actionsRef);
  }, []);
  useEffect(() => () => noteOpen(false), [noteOpen]);
  return { actionsRef, noteOpen };
}
