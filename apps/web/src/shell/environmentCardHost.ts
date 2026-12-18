import { useSyncExternalStore } from "react";

/**
 * Where the Environment card stands. The focused thread pane offers its own
 * place, under its header at its right edge, so the card floats over the
 * thread it describes. The shell keeps a place at the stage's top-right corner
 * for a window with no thread pane in focus. Each hands itself over when it
 * mounts; the dock draws the card (it knows the thread's Environment and the
 * shelf) and portals it to the thread's place, else the shell's. With neither
 * (a pane or a dock rendered by itself) the card stays where the dock draws it.
 */
let shellHost: HTMLElement | null = null;

/**
 * Sent when one of the card's rows opens a tool in the thread's own pane (Git,
 * a pull request). A card that covers that pane gives way, or the tool opens
 * unseen under it.
 */
export const PANE_TOOL_OPENED_EVENT = "octant-pane-tool-opened";
let threadHost: HTMLElement | null = null;
const listeners = new Set<() => void>();

function changed(): void {
  for (const listener of listeners) listener();
}

/** The shell's own ref callback for the card's place at the stage's corner. */
export function setEnvironmentCardHost(next: HTMLElement | null): void {
  if (shellHost === next) return;
  shellHost = next;
  changed();
}

/**
 * The focused thread pane's ref callback for the card's place over the thread.
 * Its cleanup lets go only of its own element: when focus moves between panes
 * the newly focused pane may have taken the place already.
 */
export function holdThreadEnvironmentCardHost(
  element: HTMLElement | null,
): (() => void) | undefined {
  if (element === null) return undefined;
  threadHost = element;
  changed();
  return () => {
    if (threadHost !== element) return;
    threadHost = null;
    changed();
  };
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The card's place: over the focused thread, else the shell's, else null. */
export function useEnvironmentCardHost(): HTMLElement | null {
  return useSyncExternalStore(
    subscribe,
    () => threadHost ?? shellHost,
    () => null,
  );
}
