import { useSyncExternalStore } from "react";

/**
 * Markdown as you type (thread-view.md, Composer behavior): lists continue on
 * the next line, the prompt shows its Markdown formatted, and four chords
 * format the selection. On by default; this client's own preference, never the
 * host's, because it changes only how the prompt is drawn and edited here.
 */
const STORAGE_KEY = "octant.composer.markdown-as-you-type.v1";
const listeners = new Set<() => void>();
/** A choice the browser would not store: it lasts for this window only. */
let unsaved: boolean | undefined;

// A browser that blocks site data throws on reading `localStorage` itself, so
// the store is looked up inside each `try`, never as a default argument.
function localStore(): Storage | undefined {
  return globalThis.localStorage;
}

export function readMarkdownAsYouType(storage?: Pick<Storage, "getItem">): boolean {
  if (unsaved !== undefined) return unsaved;
  try {
    return (storage ?? localStore())?.getItem(STORAGE_KEY) !== "off";
  } catch {
    return true;
  }
}

export function writeMarkdownAsYouType(on: boolean, storage?: Pick<Storage, "setItem">): void {
  try {
    (storage ?? localStore())?.setItem(STORAGE_KEY, on ? "on" : "off");
    unsaved = undefined;
  } catch {
    unsaved = on;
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

export function useMarkdownAsYouType(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => readMarkdownAsYouType(),
    () => true,
  );
}
