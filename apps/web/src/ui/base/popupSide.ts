import { useCallback, useRef, useState, type RefObject } from "react";

export type PopupSide = "top" | "bottom";

/**
 * The side a popup opens on. One that prefers to open upward (the composer's
 * popups, whose button usually stands at the foot of a thread) opens downward
 * when its button stands in the upper half of the window, as on a start
 * screen: there the room is below, and an upward popup ran into the title
 * bar while the popup beside it, too tall to fit above, opened downward. The
 * library turns a popup over only when it cannot fit at all.
 *
 * A button that has not been laid out (a test without layout) keeps the
 * preferred side.
 */
export function sideWithRoom(preferred: PopupSide, trigger: Element | null): PopupSide {
  if (preferred !== "top" || trigger === null || typeof window === "undefined") return preferred;
  const box = trigger.getBoundingClientRect();
  if (box.width === 0 && box.height === 0) return preferred;
  return box.top + box.height / 2 < window.innerHeight / 2 ? "bottom" : "top";
}

/** The room a composer's widest menu needs beside the 5px it keeps from each edge. */
const COMPOSER_MENU_ROOM = 480;

/** A part of the window, from its left edge, that a popup is kept inside. */
export interface PopupArea {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * The part of the window a composer's popup stays inside: the pane its thread
 * stands in, at the window's whole height. Kept inside the window alone, a menu
 * at the strip's end ran out over the thread sidebar and hid the ends of its
 * titles. A pane too narrow for the widest menu lends it room at its end first,
 * over what stands beside the thread, and only then at its start. Anything
 * outside a composer, or not laid out, keeps the window.
 */
export function composerPopupArea(trigger: Element | null): PopupArea | undefined {
  if (trigger === null || typeof window === "undefined") return undefined;
  const pane = trigger
    .closest(".thread-composer__surface")
    ?.closest<HTMLElement>("[data-workspace-pane-id]");
  const box = pane?.getBoundingClientRect();
  if (box === undefined || box.width === 0) return undefined;
  const width = Math.max(box.width, COMPOSER_MENU_ROOM);
  const end = Math.min(window.innerWidth, box.left + width);
  const start = Math.max(0, Math.min(box.left, end - width));
  return { x: start, y: 0, width: end - start, height: window.innerHeight };
}

/** Settles the side and the area when the popup opens, so they do not change while open. */
export function useSideWithRoom<T extends Element>(
  preferred: PopupSide,
): {
  readonly side: PopupSide;
  /** What the popup is kept inside; the window when absent. */
  readonly area: PopupArea | undefined;
  readonly trigger: RefObject<T | null>;
  readonly settle: (open: boolean) => void;
} {
  const trigger = useRef<T>(null);
  const [side, setSide] = useState<PopupSide>(preferred);
  const [area, setArea] = useState<PopupArea>();
  const settle = useCallback(
    (open: boolean) => {
      if (!open) return;
      setSide(sideWithRoom(preferred, trigger.current));
      setArea(composerPopupArea(trigger.current));
    },
    [preferred],
  );
  return { side, area, trigger, settle };
}
