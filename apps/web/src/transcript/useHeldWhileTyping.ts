import { useEffect, useReducer, useRef, type ReactNode } from "react";
import { drawsTypedText } from "../composer/typedText";

/** How long the typing rests before the messages catch up. */
const REST_MS = 150;

/**
 * A thread's messages read the same whatever is typed under them, so a key
 * press keeps them as they were last drawn: every turn on screen was drawn
 * again for every letter, and a long conversation made typing heavy. What else
 * changed in that moment shows with the next change that is not typing, or
 * when the typing rests.
 */
export function useHeldWhileTyping(messages: ReactNode): ReactNode {
  const drawn = useRef(messages);
  const [, draw] = useReducer((count: number) => count + 1, 0);
  if (!drawsTypedText()) drawn.current = messages;
  const behind = drawn.current !== messages;
  useEffect(() => {
    if (!behind) return;
    const rest = setTimeout(draw, REST_MS);
    return () => clearTimeout(rest);
  });
  return drawn.current;
}
