import { useSyncExternalStore } from "react";

/**
 * Where a thread's Browser picture-in-picture cards dock: a place at the foot
 * of the Environment card, offered only while that card is pinned and stands
 * as a column of the focused thread's pane. The card hands the place over when
 * it mounts. The thread pane draws its cards into it when the place stands in
 * that pane, and floats them over the thread otherwise. Like the card's own
 * host (`environmentCardHost.ts`) this is a place in the page, not shared
 * state: the Environment is drawn by the dock and the cards by the thread.
 */
let slot: HTMLElement | null = null;
const listeners = new Set<() => void>();

function changed(): void {
  for (const listener of listeners) listener();
}

/**
 * The pinned Environment card's ref callback for the place. Its cleanup lets go
 * only of its own element: a card mounting in another pane may hold the place
 * already.
 */
export function holdEnvironmentPictureSlot(element: HTMLElement | null): (() => void) | undefined {
  if (element === null) return undefined;
  slot = element;
  changed();
  return () => {
    if (slot !== element) return;
    slot = null;
    changed();
  };
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The place the pinned Environment column offers, else null. */
export function useEnvironmentPictureSlot(): HTMLElement | null {
  return useSyncExternalStore(
    subscribe,
    () => slot,
    () => null,
  );
}
