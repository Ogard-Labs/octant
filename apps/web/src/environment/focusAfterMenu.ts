/** Long enough for a closing menu to have given focus back to its button. */
const MENU_FOCUS_RETURN_MS = 120;

/**
 * Brings what a menu's choice opened into view and gives it the keyboard, once
 * the menu that asked has closed and handed focus back: taken sooner, the menu
 * would take it again. A person who has already pressed something else by then
 * keeps the focus there. `settled` hears of either end; the returned function
 * calls it off and says nothing.
 */
export function focusAfterMenu(
  find: () => HTMLElement | null | undefined,
  settled?: () => void,
): () => void {
  const callOff = () => {
    window.clearTimeout(timer);
    window.removeEventListener("pointerdown", settle, true);
    window.removeEventListener("keydown", settle, true);
  };
  const settle = () => {
    callOff();
    settled?.();
  };
  const timer = window.setTimeout(() => {
    settle();
    const target = find();
    target?.scrollIntoView?.({ block: "nearest" });
    target?.focus({ preventScroll: true });
  }, MENU_FOCUS_RETURN_MS);
  window.addEventListener("pointerdown", settle, true);
  window.addEventListener("keydown", settle, true);
  return callOff;
}
