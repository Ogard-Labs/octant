import { sideWithRoom } from "../ui/base/popupSide";

/** The room between what stands at a thread's foot and a popup opened above it. */
const COMPOSER_POPUP_GAP = 8;

/** The offset a popup keeps from its button where the button is not in a composer. */
const TRIGGER_OFFSET = 4;

/** How far the cards joined to the box reach over it: its own rows, and the stack that asks over them. */
function cardsOver(surface: Element): number {
  const composer = surface.closest(".thread-composer");
  const asks = composer?.previousElementSibling;
  const box = surface.getBoundingClientRect();
  return [composer, asks?.matches(".ask-stack") === true ? asks : undefined].reduce(
    (reach, part) => {
      const row = part?.getBoundingClientRect();
      return row === undefined || row.height === 0
        ? reach
        : Math.max(reach, Math.round(box.top - row.top));
    },
    0,
  );
}

/**
 * How far above the message box a popup of that height opens: 8px over the
 * cards joined to the box, so that it covers none of them. Where the window has
 * no room for it there, 8px over the box.
 */
export function composerBoxOffset(surface: Element | null, height: number): number {
  if (surface === null) return COMPOSER_POPUP_GAP;
  const cards = cardsOver(surface);
  const room = surface.getBoundingClientRect().top - cards - 2 * COMPOSER_POPUP_GAP;
  return COMPOSER_POPUP_GAP + (height <= room ? cards : 0);
}

/**
 * How far above its button a popup from the composer's strip opens, so
 * that it stands clear of the composer at any composer height.
 * Measured from the button, it covered the composer's top 42px and the
 * prompt's placeholder under it. A button outside a thread's composer, one
 * not laid out, or one whose popup opens downward (a start screen) keeps the
 * ordinary 4px from the button.
 */
export function composerPopupOffset(trigger: Element | null | undefined, height: number): number {
  if (trigger === null || trigger === undefined) return TRIGGER_OFFSET;
  const surface = trigger.closest(".thread-composer__surface");
  if (surface === null || sideWithRoom("top", trigger) !== "top") return TRIGGER_OFFSET;
  const button = trigger.getBoundingClientRect();
  const box = surface.getBoundingClientRect();
  if (button.height === 0 && box.height === 0) return TRIGGER_OFFSET;
  return Math.max(0, Math.round(button.top - box.top)) + composerBoxOffset(surface, height);
}
