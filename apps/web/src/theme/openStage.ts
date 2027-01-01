import { useEffect, useSyncExternalStore } from "react";

/**
 * Whether a start screen or a quiet Home stands in front in this window. They
 * are open to the picture behind it, and only there does it move.
 */
let open = 0;
const watching = new Set<() => void>();

/** Says that something open to the picture came to the front. Returns what says it has gone. */
export function openStage(): () => void {
  open += 1;
  for (const tell of watching) tell();
  return () => {
    open -= 1;
    for (const tell of watching) tell();
  };
}

/** The same for as long as a view shows it. */
export function useOpenStage(shown: boolean): void {
  useEffect(() => (shown ? openStage() : undefined), [shown]);
}

export function useStageIsOpen(): boolean {
  return useSyncExternalStore(watch, isOpen, isOpen);
}

const isOpen = (): boolean => open > 0;

function watch(tell: () => void): () => void {
  watching.add(tell);
  return () => watching.delete(tell);
}
