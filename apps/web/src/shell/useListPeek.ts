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

export interface ListPeek {
  /** Whether the hidden sidebar's list floats beside the rail. */
  readonly open: boolean;
  /** For Home on the rail and for the floating list alike. */
  readonly onPointerEnter: (event: PointerEvent<HTMLElement>) => void;
  readonly onPointerLeave: () => void;
  /** Ends the peek at once: a thread was chosen, or Escape was pressed. */
  readonly close: () => void;
  /** The floating list, so a field being typed in keeps it. */
  readonly listRef: (node: HTMLElement | null) => void;
}

/**
 * The hidden sidebar's list, shown while the pointer rests on Home in the rail
 * or on the list itself, so the person can switch threads without showing the
 * sidebar (maintainer request, 2026-12-10). Only a mouse peeks: a tap on Home
 * goes Home, and the keyboard has Show sidebar.
 *
 * Leaving does not end it while something the list opened is still in use: a
 * menu its portal draws outside the list, or a field in it being typed in.
 * Those would otherwise lose the list under them the moment the pointer moved
 * onto them.
 */
export function useListPeek(enabled: boolean): ListPeek {
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const inside = useRef(false);
  const list = useRef<HTMLElement | null>(null);

  const clear = () => {
    if (timer.current !== undefined) clearTimeout(timer.current);
    timer.current = undefined;
  };

  const close = useCallback(() => {
    clear();
    inside.current = false;
    setOpen(false);
  }, []);

  useEffect(() => {
    if (!enabled) close();
  }, [enabled, close]);

  useEffect(() => clear, []);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && document.querySelector(OPEN_POPUP_SELECTOR) === null) close();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, close]);

  const onPointerEnter = (event: PointerEvent<HTMLElement>) => {
    inside.current = true;
    if (!enabled || event.pointerType !== "mouse") return;
    clear();
    if (!open) timer.current = setTimeout(() => setOpen(true), LIST_PEEK_OPEN_DELAY_MS);
  };

  const onPointerLeave = () => {
    inside.current = false;
    clear();
    const settle = () => {
      if (inside.current) return;
      const focused = document.activeElement;
      const typing =
        focused instanceof HTMLInputElement && list.current?.contains(focused) === true;
      if (typing || document.querySelector(OPEN_POPUP_SELECTOR) !== null) {
        timer.current = setTimeout(settle, LIST_PEEK_CLOSE_DELAY_MS);
        return;
      }
      setOpen(false);
    };
    timer.current = setTimeout(settle, LIST_PEEK_CLOSE_DELAY_MS);
  };

  const listRef = useCallback((node: HTMLElement | null) => {
    list.current = node;
  }, []);

  return { open: enabled && open, onPointerEnter, onPointerLeave, close, listRef };
}
