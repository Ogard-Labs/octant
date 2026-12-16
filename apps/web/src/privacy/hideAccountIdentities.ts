import { useSyncExternalStore } from "react";

/**
 * Whether this window hides account identities (emails, usernames, signed-in
 * names) wherever it draws them. Off by default. Kept on this client only, like
 * what a message does while a turn runs: it is a display choice for the screen
 * in front of the person, never a host setting and never a change to stored
 * data.
 *
 * The kind list beside the masked identity control is the seam later
 * masking of addresses and keys can grow from.
 */
export const HIDE_ACCOUNT_IDENTITIES_STORAGE_KEY = "octant.display.hide-account-identities.v1";

const listeners = new Set<() => void>();
/** A choice the browser would not store: it lasts for this window only. */
let unsaved: boolean | undefined;

function localStore(): Storage | undefined {
  return globalThis.localStorage;
}

export function readHideAccountIdentities(storage?: Pick<Storage, "getItem">): boolean {
  if (unsaved !== undefined) return unsaved;
  try {
    return (storage ?? localStore())?.getItem(HIDE_ACCOUNT_IDENTITIES_STORAGE_KEY) === "on";
  } catch {
    return false;
  }
}

export function writeHideAccountIdentities(
  hiding: boolean,
  storage?: Pick<Storage, "setItem" | "removeItem">,
): void {
  try {
    const store = storage ?? localStore();
    if (hiding) store?.setItem(HIDE_ACCOUNT_IDENTITIES_STORAGE_KEY, "on");
    else store?.removeItem(HIDE_ACCOUNT_IDENTITIES_STORAGE_KEY);
    unsaved = undefined;
  } catch {
    unsaved = hiding;
  }
  for (const listener of listeners) listener();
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

/**
 * What a masked value is, for the reveal tooltip and accessible name. Later
 * masking of addresses and keys adds kinds here without changing callers of
 * kinds they already pass.
 */
export type MaskedValueKind = "email" | "username" | "name" | "account";

export function hiddenIdentityName(kind: MaskedValueKind): string {
  switch (kind) {
    case "email":
      return "hidden email";
    case "username":
      return "hidden username";
    case "name":
      return "hidden name";
    case "account":
      return "hidden account";
  }
}

export function revealIdentityLabel(kind: MaskedValueKind): string {
  switch (kind) {
    case "email":
      return "Reveal email";
    case "username":
      return "Reveal username";
    case "name":
      return "Reveal name";
    case "account":
      return "Reveal account";
  }
}

export function revealIdentityHint(kind: MaskedValueKind): string {
  switch (kind) {
    case "email":
      return "Click to reveal email";
    case "username":
      return "Click to reveal username";
    case "name":
      return "Click to reveal name";
    case "account":
      return "Click to reveal account";
  }
}

/** The identity itself, or a spoken placeholder that does not name it. */
export function spokenIdentity(
  kind: MaskedValueKind,
  value: string,
  hiding: boolean = readHideAccountIdentities(),
): string {
  return hiding ? hiddenIdentityName(kind) : value;
}
