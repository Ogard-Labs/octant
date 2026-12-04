import { useSyncExternalStore } from "react";

/**
 * Where the Environment card stands: an element the shell owns at the stage's
 * top-right corner, which hands itself over when it mounts. The dock draws the
 * card (it knows the thread's Environment and the shelf) and portals it here,
 * so the card floats over whatever column is under it and the thread keeps the
 * sheet's whole width. With no host (a pane or a dock rendered by itself) the
 * card stays where the dock draws it.
 */
let host: HTMLElement | null = null;
const listeners = new Set<() => void>();

/** The shell's own ref callback for the card's place. */
export function setEnvironmentCardHost(next: HTMLElement | null): void {
  if (host === next) return;
  host = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The card's place in the shell, or null where there is none. */
export function useEnvironmentCardHost(): HTMLElement | null {
  return useSyncExternalStore(
    subscribe,
    () => host,
    () => null,
  );
}
