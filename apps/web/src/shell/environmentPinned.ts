import { useSyncExternalStore } from "react";

/** Where this device remembers that Environment is pinned to the thread. */
const ENVIRONMENT_PINNED_STORAGE_KEY = "octant:environment-pinned";

const listeners = new Set<() => void>();

function readEnvironmentPinned(): boolean {
  try {
    return globalThis.localStorage?.getItem(ENVIRONMENT_PINNED_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

export function writeEnvironmentPinned(pinned: boolean): void {
  try {
    globalThis.localStorage?.setItem(ENVIRONMENT_PINNED_STORAGE_KEY, pinned ? "true" : "false");
  } catch {
    // Storage may be unavailable in restricted sandboxes.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Whether the person pinned Environment to the thread. The card draws by it,
 * and the side panel lends a pinned column some of its width.
 */
export function useEnvironmentPinned(): boolean {
  return useSyncExternalStore(subscribe, readEnvironmentPinned, () => false);
}
