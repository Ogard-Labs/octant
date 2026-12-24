import { flushSync } from "react-dom";

/**
 * Shows the rows a Show all button under a list stands for. The button goes
 * as they come, so the focus it held moves to the first of them.
 */
export function revealRows(button: HTMLElement, reveal: () => void): void {
  const list = button.previousElementSibling;
  const before = list?.childElementCount ?? 0;
  flushSync(reveal);
  list?.children[before]?.querySelector("button")?.focus();
}
