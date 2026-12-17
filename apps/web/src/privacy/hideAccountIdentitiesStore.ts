import { useSyncExternalStore } from "react";
import {
  HIDE_ACCOUNT_IDENTITIES_EVENT,
  HIDE_ACCOUNT_IDENTITIES_STORAGE_KEY,
  readHideAccountIdentities,
  rememberUnsavedHideAccountIdentities,
} from "./hideAccountIdentitiesKey";

export {
  HIDE_ACCOUNT_IDENTITIES_EVENT,
  HIDE_ACCOUNT_IDENTITIES_STORAGE_KEY,
  readHideAccountIdentities,
} from "./hideAccountIdentitiesKey";

const listeners = new Set<() => void>();

function localStore(): Storage | undefined {
  return globalThis.localStorage;
}

export function writeHideAccountIdentities(
  hiding: boolean,
  storage?: Pick<Storage, "setItem" | "removeItem">,
): void {
  try {
    const store = storage ?? localStore();
    if (hiding) store?.setItem(HIDE_ACCOUNT_IDENTITIES_STORAGE_KEY, "on");
    else store?.removeItem(HIDE_ACCOUNT_IDENTITIES_STORAGE_KEY);
    rememberUnsavedHideAccountIdentities(undefined);
  } catch {
    rememberUnsavedHideAccountIdentities(hiding);
  }
  for (const listener of listeners) listener();
  globalThis.dispatchEvent?.(new Event(HIDE_ACCOUNT_IDENTITIES_EVENT));
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === HIDE_ACCOUNT_IDENTITIES_STORAGE_KEY) listener();
  };
  globalThis.addEventListener?.("storage", onStorage);
  return () => {
    listeners.delete(listener);
    globalThis.removeEventListener?.("storage", onStorage);
  };
}

export function useHideAccountIdentities(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => readHideAccountIdentities(),
    () => false,
  );
}
