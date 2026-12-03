import { useSyncExternalStore } from "react";

/**
 * Where Open in and the Project actions stand: two places in the active
 * pane's header, which the header hands over when it mounts. Each control
 * describes the window's active thread and Project, not a pane, so it is
 * drawn by the window and placed in the pane that has the keyboard. Two places
 * rather than one, so Open in comes first whichever control mounts first. With
 * no place (a pane drawn by itself, a resting pane of a split) a control draws
 * nothing.
 */
export type PaneActionsSlot = "open-in" | "project-actions";

const hosts: Record<PaneActionsSlot, HTMLElement | null> = {
  "open-in": null,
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
