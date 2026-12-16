/**
 * This window's choice to hide account identities. Off by default. Display
 * only: never a host setting and never a change to stored data.
 */
export const HIDE_ACCOUNT_IDENTITIES_STORAGE_KEY = "octant.display.hide-account-identities.v1";

/** Same-tab notice that the hide-account-identities choice changed. */
export const HIDE_ACCOUNT_IDENTITIES_EVENT = "octant-hide-account-identities";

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

export function rememberUnsavedHideAccountIdentities(hiding: boolean | undefined): void {
  unsaved = hiding;
}
