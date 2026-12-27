import type { TurnSendPreference } from "@octant/client-runtime/thread-queue-rules";
import { useSyncExternalStore } from "react";

export { messageTiming, type TurnSendPreference } from "@octant/client-runtime/thread-queue-rules";

/*
 * This client's own preference, never the host's; the host only learns, per
 * message, that one waits.
 */

const STORAGE_KEY = "octant.composer.while-turn-runs.v1";
const listeners = new Set<() => void>();
/** A choice the browser would not store: it lasts for this window only. */
let unsaved: TurnSendPreference | undefined;

// A browser that blocks site data throws on reading `localStorage` itself, so
// the store is looked up inside each `try`, never as a default argument.
function localStore(): Storage | undefined {
  return globalThis.localStorage;
}

export function readTurnSendPreference(storage?: Pick<Storage, "getItem">): TurnSendPreference {
  if (unsaved !== undefined) return unsaved;
  try {
    return (storage ?? localStore())?.getItem(STORAGE_KEY) === "queue" ? "queue" : "steer";
  } catch {
    return "steer";
  }
}

export function writeTurnSendPreference(
  preference: TurnSendPreference,
  storage?: Pick<Storage, "setItem">,
): void {
  try {
    (storage ?? localStore())?.setItem(STORAGE_KEY, preference);
    unsaved = undefined;
  } catch {
    unsaved = preference;
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) listener();
  };
  globalThis.addEventListener?.("storage", onStorage);
  return () => {
    listeners.delete(listener);
    globalThis.removeEventListener?.("storage", onStorage);
  };
}

export function useTurnSendPreference(): TurnSendPreference {
  return useSyncExternalStore(
    subscribe,
    () => readTurnSendPreference(),
    () => "steer",
  );
}
