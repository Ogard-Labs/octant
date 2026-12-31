import { flushSync } from "react-dom";

let drawing = false;

/**
 * Draws what a person's own edit in a message box changes, before the next key
 * arrives. While it runs, `drawsTypedText` lets a part the text says nothing
 * about, the thread's messages first of all, stay as it was drawn.
 */
export function drawTypedText(change: () => void): void {
  drawing = true;
  try {
    flushSync(change);
  } finally {
    drawing = false;
  }
}

export function drawsTypedText(): boolean {
  return drawing;
}
