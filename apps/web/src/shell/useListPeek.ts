import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";

/** How long the pointer rests on Home before the list shows. */
export const LIST_PEEK_OPEN_DELAY_MS = 120;
/**
 * How long the list stays after the pointer leaves Home or the list: enough to
 * cross the 4px between them, or to come back after overshooting.
 */
export const LIST_PEEK_CLOSE_DELAY_MS = 240;

/** A menu or list the peeked list opened, which a portal draws outside it. */
const OPEN_POPUP_SELECTOR =
  '[role="menu"]:not([hidden]):not([hidden] *), [role="listbox"]:not([hidden]):not([hidden] *)';
/** Home on the rail (SidebarRail), where the peek starts and where focus goes back to. */
const HOME_SELECTOR = '[data-rail-item="home"]';

export interface ListPeek {
  /** Whether the hidden sidebar's list floats beside the rail. */
  readonly open: boolean;
  /** For Home on the rail and for the floating list alike. */
  readonly onPointerEnter: (event: PointerEvent<HTMLElement>) => void;
  readonly onPointerLeave: () => void;
  /** Ends the peek at once: a thread was chosen, or Escape was pressed. */
  readonly close: () => void;
  /** The floating list, so what is in use in it keeps it. */
  readonly listRef: (node: HTMLElement | null) => void;
}

/**
 * The hidden sidebar's list, shown while the pointer rests on Home in the rail
 * or on the list itself, so the person can switch threads without showing the
 * sidebar (maintainer request, 2026-12-10). Only a mouse peeks: a tap on Home
 * goes Home, and the keyboard has Show sidebar.
 *
 * Leaving does not end it while something the list started is still in use: a
 * menu its portal draws outside the list, a field in it being typed in, or a
 * press still held (a thread being dragged out of it). Those would otherwise
 * lose the list under them the moment the pointer moved onto them.
 *
 * The pointer's whereabouts are also read from the document while the list
 * shows: a menu drawn in a portal is the list's in React's eyes, so moving
 * from it to the page sent the list no leave, and once the menu closed the
 * list stayed open under a pointer that was elsewhere.
 */
export function useListPeek(enabled: boolean): ListPeek {
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const inside = useRef(false);
  const pressed = useRef(false);
  const list = useRef<HTMLElement | null>(null);

  const clear = () => {
    if (timer.current !== undefined) clearTimeout(timer.current);
    timer.current = undefined;
  };

  // Closing with focus in the list would drop it to the page as the list goes,
  // so it goes back to Home, where the peek began.
  const hide = useCallback(() => {
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && list.current?.contains(focused) === true) {
      document.querySelector<HTMLElement>(HOME_SELECTOR)?.focus();
    }
    setOpen(false);
  }, []);

  const close = useCallback(() => {
    clear();
    inside.current = false;
    hide();
  }, [hide]);

  useEffect(() => {
    if (!enabled) close();
  }, [enabled, close]);

  useEffect(() => clear, []);

  const hasPortalPopup = () =>
    [...document.querySelectorAll(OPEN_POPUP_SELECTOR)].some(
      (node) => list.current?.contains(node) !== true,
    );

  const onPointerLeave = useCallback(() => {
    inside.current = false;
    clear();
    const settle = () => {
      if (inside.current) return;
      const focused = document.activeElement;
      const typing =
        focused instanceof HTMLInputElement && list.current?.contains(focused) === true;
      if (pressed.current || typing || hasPortalPopup()) {
        timer.current = setTimeout(settle, LIST_PEEK_CLOSE_DELAY_MS);
        return;
      }
      hide();
    };
    timer.current = setTimeout(settle, LIST_PEEK_CLOSE_DELAY_MS);
  }, [hide]);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !hasPortalPopup()) close();
    };
    const onPointerMove = (event: globalThis.PointerEvent) => {
      if (!inside.current || !(event.target instanceof Element)) return;
      const within =
        list.current?.contains(event.target) === true ||
        event.target.closest(`${HOME_SELECTOR}, ${OPEN_POPUP_SELECTOR}`) !== null;
      if (!within) onPointerLeave();
    };
    const onPointerDown = () => {
      pressed.current = true;
    };
    const onPointerUp = () => {
      pressed.current = false;
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointermove", onPointerMove);
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("pointerup", onPointerUp, true);
    document.addEventListener("pointercancel", onPointerUp, true);
    return () => {
      pressed.current = false;
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("pointerup", onPointerUp, true);
      document.removeEventListener("pointercancel", onPointerUp, true);
    };
  }, [open, close, onPointerLeave]);

  const onPointerEnter = (event: PointerEvent<HTMLElement>) => {
    inside.current = true;
    if (!enabled || event.pointerType !== "mouse") return;
    clear();
    if (!open) timer.current = setTimeout(() => setOpen(true), LIST_PEEK_OPEN_DELAY_MS);
  };

  const listRef = useCallback((node: HTMLElement | null) => {
    list.current = node;
  }, []);

  return { open: enabled && open, onPointerEnter, onPointerLeave, close, listRef };
}
