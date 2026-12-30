// Groups of computers with a hub are gone. A window that was in one still
// keeps the computers the hub introduced it to, each with a device key of its
// own. Those devices exist only because of the group, so the window lets go of
// them; a computer the person paired directly is never touched.

import type { ClientHostRegistry, ClientHostRegistryStorage } from "./hostFederationRegistry";
import type { RemoteDeviceKeyStore } from "./remotePairingClient";

/** Where the window kept its place in the group: its key's id, and the members it had put aside. */
const IDENTITY_KEY = "octant.client.hub-window-identity.v1";
const DISMISSED_KEY = "octant.client.hub-window-dismissed.v1";

export interface ForgetGroupComputersInput {
  /** The stored registry itself, which still lists what the group introduced. */
  readonly registry: ClientHostRegistry;
  readonly storage: ClientHostRegistryStorage;
  readonly deviceKeyStore: Pick<RemoteDeviceKeyStore, "remove">;
  /**
   * Takes a computer off the window with its key, but only while it is still
   * saved under the key named: a direct pairing made meanwhile stays.
   */
  readonly removeHost: (
    hostId: string,
    introducedKeyId: string,
  ) => Promise<{ readonly ok: boolean }>;
}

/** Forgets every computer only a group introduced. Safe to repeat; what fails is tried again next time. */
export async function forgetGroupComputers(input: ForgetGroupComputersInput): Promise<void> {
  let left = false;
  for (const host of await input.registry.list()) {
    if (host.through !== "hub") continue;
    const keyId = host.credential?.keyId;
    const removed =
      keyId !== undefined &&
      (await input.removeHost(String(host.hostId), keyId).then(
        ({ ok }) => ok,
        () => false,
      ));
    if (!removed) left = true;
  }
  if (left) return;
  const identity = await input.storage.getItem(IDENTITY_KEY);
  if (identity !== null) {
    const keyId = keyIdOf(identity);
    const inUse = (await input.registry.list()).some((host) => host.credential?.keyId === keyId);
    if (keyId !== undefined && !inUse) await input.deviceKeyStore.remove(keyId);
    await input.storage.deleteItem(IDENTITY_KEY);
  }
  if ((await input.storage.getItem(DISMISSED_KEY)) !== null)
    await input.storage.deleteItem(DISMISSED_KEY);
}

function keyIdOf(identity: string): string | undefined {
  try {
    const value: unknown = JSON.parse(identity);
    return typeof value === "object" &&
      value !== null &&
      "keyId" in value &&
      typeof value.keyId === "string"
      ? value.keyId
      : undefined;
  } catch {
    // An unreadable record names no key to remove.
    return undefined;
  }
}
