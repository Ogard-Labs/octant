import { useLayoutEffect, useRef, useState } from "react";

/**
 * What a press changes about the layout waits for the press to end, so nothing
 * moves out from under the pointer: not the text someone starts to select, and
 * not the button they are pressing.
 */

/** A tap's click comes a little after the finger lifts; past this, none is coming. */
const CLICK_WAIT_MS = 60;

let pressed = false;
let timer: number | undefined;
let listening = false;
const waiting = new Set<() => void>();

function endPress(delay: number): void {
  window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    pressed = false;
    const due = [...waiting];
    waiting.clear();
    for (const run of due) run();
  }, delay);
}

function listen(): void {
  if (listening) return;
  listening = true;
  window.addEventListener(
    "pointerdown",
    () => {
      window.clearTimeout(timer);
      pressed = true;
    },
    true,
  );
  window.addEventListener("pointerup", () => endPress(CLICK_WAIT_MS), true);
  window.addEventListener("pointercancel", () => endPress(0), true);
  // A context menu takes the pointer: its pointerup may never reach the page.
  window.addEventListener("contextmenu", () => pressed && endPress(CLICK_WAIT_MS), true);
  // The click ends the press: whatever it does has been done by the next task.
  window.addEventListener(
    "click",
    () => {
      if (pressed) endPress(0);
    },
    true,
  );
}

/** Runs now when nothing is pressed, and otherwise once the press has ended. Returns what calls it off. */
export function afterPress(run: () => void): () => void {
  listen();
  if (!pressed) {
    run();
    return () => undefined;
  }
  waiting.add(run);
  return () => waiting.delete(run);
}

/**
 * Follows a value, but never while a pointer is down. `before` runs just before
 * the new value is drawn, while the old layout still stands.
 */
export function useAfterPress<Value>(value: Value, before?: (next: Value) => void): Value {
  const [settled, setSettled] = useState(value);
  const latestBefore = useRef(before);
  latestBefore.current = before;
  useLayoutEffect(listen, []);
  useLayoutEffect(() => {
    if (Object.is(value, settled)) return undefined;
    return afterPress(() => {
      latestBefore.current?.(value);
      setSettled(value);
    });
  }, [value, settled]);
  return settled;
}
