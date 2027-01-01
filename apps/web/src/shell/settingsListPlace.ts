import { useSyncExternalStore } from "react";

/**
 * Where Settings' list of pages stands while the sidebar is beside Settings: in
 * the threads' place. The sidebar hands the place over as it mounts, so it is
 * known before Settings draws its first page and the search field there can
 * take the keyboard. With no sidebar beside it (a hidden one, a phone's drawer,
 * Settings drawn by itself) there is no place, and the list stands in Settings.
 */
let place: HTMLElement | null = null;
const listeners = new Set<() => void>();

/** The sidebar's ref callback for the place. */
export function setSettingsListPlace(next: HTMLElement | null): void {
  if (place === next) return;
  place = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The place in the sidebar, or null where Settings keeps its own list. */
export function useSettingsListPlace(): HTMLElement | null {
  return useSyncExternalStore(
    subscribe,
    () => place,
    () => null,
  );
}
