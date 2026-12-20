import { useLayoutEffect, useState, type RefObject } from "react";
import { sideWithRoom } from "../ui/base/popupSide";

/** The room between the composer's top edge and a popup opened above it. */
export const COMPOSER_POPUP_GAP = 8;

/** The offset a popup keeps from its button where the button is not in a composer. */
const TRIGGER_OFFSET = 4;

/**
 * How far above its button a popup from the composer's bottom row opens, so
 * that it stands 8px clear of the composer's top edge at any composer height.
 * Measured from the button, it covered the composer's top 42px and the
 * prompt's placeholder under it. A button outside a thread's composer, one
 * not laid out, or one whose popup opens downward (a start screen) keeps the
 * ordinary 4px from the button.
 */
export function composerPopupOffset(trigger: Element | null | undefined): number {
  if (trigger === null || trigger === undefined) return TRIGGER_OFFSET;
  const surface = trigger.closest(".thread-composer__surface");
  if (surface === null || sideWithRoom("top", trigger) !== "top") return TRIGGER_OFFSET;
  const button = trigger.getBoundingClientRect();
  const box = surface.getBoundingClientRect();
  if (button.height === 0 && box.height === 0) return TRIGGER_OFFSET;
  return Math.max(0, Math.round(button.top - box.top)) + COMPOSER_POPUP_GAP;
}

/**
 * The offset for a popup whose library takes a number: measured each time it
 * opens, before it paints, from the element its button stands in.
 */
export function useComposerPopupOffset(open: boolean, anchor: RefObject<Element | null>): number {
  const [offset, setOffset] = useState(TRIGGER_OFFSET);
  useLayoutEffect(() => {
    if (!open) return;
    const element = anchor.current;
    setOffset(composerPopupOffset(element?.querySelector("button") ?? element));
  }, [anchor, open]);
  return offset;
}
