import { useCallback, useLayoutEffect, useRef } from "react";

/** A tree click, citation and tab selection compete for one place in Files.
 * A late answer can only complete the choice that started it. */
export function useFileChoice(threadId: string | undefined, rootId: string | undefined) {
  const pending = useRef<AbortController | undefined>(undefined);
  const cancelChoice = useCallback(() => {
    pending.current?.abort();
    pending.current = undefined;
  }, []);
  useLayoutEffect(() => cancelChoice, [cancelChoice, threadId, rootId]);
  const beginChoice = useCallback(() => {
    cancelChoice();
    const choice = new AbortController();
    pending.current = choice;
    return choice;
  }, [cancelChoice]);
  return { beginChoice, cancelChoice };
}
