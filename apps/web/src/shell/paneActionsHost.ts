import { useSyncExternalStore } from "react";

/**
 * Where the Project actions stand: a place in the active pane's header, which
 * the header hands over when it mounts. The actions describe the window's
 * active thread and Project, not a pane, so they are drawn by the window and
 * placed in the pane that has the keyboard. With no place (a pane drawn by
 * itself, a resting pane of a split) they draw nothing.
 */
export type PaneActionsSlot = "project-actions";

const hosts: Record<PaneActionsSlot, HTMLElement | null> = {
  "project-actions": null,
};
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

/** The header's own ref callback for a place, when it mounts. */
export function setPaneActionsHost(slot: PaneActionsSlot, next: HTMLElement): void {
  if (hosts[slot] === next) return;
  hosts[slot] = next;
  notify();
}

/**
 * The header's ref callback for a place, when it unmounts. A place is cleared
 * only while it is still the element being removed: two panes trading focus in
 * one commit mount the new header's place before the old one's is released.
 */
export function releasePaneActionsHost(slot: PaneActionsSlot, previous: HTMLElement): void {
  if (hosts[slot] !== previous) return;
  hosts[slot] = null;
  notify();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The place in the active pane's header, or null where there is none. */
export function usePaneActionsHost(slot: PaneActionsSlot): HTMLElement | null {
  return useSyncExternalStore(
    subscribe,
    () => hosts[slot],
    () => null,
  );
}
