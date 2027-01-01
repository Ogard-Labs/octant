import { useSyncExternalStore } from "react";

export interface ElementSlot {
  /**
   * The ref callback of the part that offers the place. Its cleanup lets go
   * only of its own element: one that mounts in another pane may hold the
   * place already.
   */
  readonly hold: (element: HTMLElement | null) => (() => void) | undefined;
  /** The place on offer, else null. */
  readonly useSlot: () => HTMLElement | null;
}

/**
 * A place in the page that one part offers and another draws into, like
 * Environment's own host (`environmentCardHost.ts`). It is not shared state.
 */
export function elementSlot(): ElementSlot {
  let slot: HTMLElement | null = null;
  const listeners = new Set<() => void>();
  const put = (next: HTMLElement | null): void => {
    slot = next;
    for (const listener of listeners) listener();
  };
  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  return {
    hold: (element) => {
      if (element === null) return undefined;
      put(element);
      return () => {
        if (slot === element) put(null);
      };
    },
    useSlot: () =>
      useSyncExternalStore(
        subscribe,
        () => slot,
        () => null,
      ),
  };
}
