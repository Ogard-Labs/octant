// An older version of this app could join a group of computers, which then
// introduced this phone to its members. Groups are gone, so a computer the
// phone knows only from one is taken off it, with the key it held there. A
// computer the person paired directly since keeps its own key, and stays.

import type { RemoteDeviceKeyStore } from "@octant/client-runtime";
import type { MobileHostRegistry, MobileHostRegistryStorage } from "./HostRegistry";

const STORE_KEY = "octant.mobile.guest-hub.v1";

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value.length > 0 ? value : undefined;

const fields = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};

/** The keys the stored group gave this phone, each with the computer it opens. */
async function groupKeys(
  raw: string,
  keys: Pick<RemoteDeviceKeyStore, "findByOrigin">,
): Promise<ReadonlyArray<{ readonly hostId: string; readonly keyId: string }>> {
  let state: Readonly<Record<string, unknown>>;
  try {
    state = fields(JSON.parse(raw));
  } catch {
    // Nothing in it can be read, so nothing it introduced can be told apart.
    return [];
  }
  const found: Array<{ readonly hostId: string; readonly keyId: string }> = [];
  const record = fields(state.record);
  const joined = text(fields(record.hub).memberId);
  const joinedKey = text(record.deviceKeyId);
  if (joined !== undefined && joinedKey !== undefined)
    found.push({ hostId: joined, keyId: joinedKey });
  for (const entry of Array.isArray(state.spokes) ? state.spokes : []) {
    const { hostId, origin, deviceId } = fields(entry);
    const at = text(origin);
    if (at === undefined || text(deviceId) === undefined) continue;
    const key = await keys.findByOrigin(at);
    if (key !== undefined && String(key.hostId) === hostId && key.deviceId === deviceId)
      found.push({ hostId: String(hostId), keyId: key.keyId });
  }
  return found;
}

/**
 * Takes every computer that only a group introduced off this phone. The stored
 * group goes last, so a run that stops part way starts again the next time the
 * app opens. Returns whether the phone held a group.
 */
export async function forgetGroupHosts(input: {
  readonly storage: MobileHostRegistryStorage;
  readonly registry: Pick<MobileHostRegistry, "get">;
  readonly deviceKeyStore: Pick<RemoteDeviceKeyStore, "findByOrigin" | "remove">;
  /** Takes a host off the phone and deletes what the phone holds for it. */
  readonly removeHost: (hostId: string, expectedKeyId: string) => Promise<unknown>;
  /** Deletes the key this phone answered the group's unlock requests with. */
  readonly forgetUnlockKey: () => Promise<void>;
}): Promise<boolean> {
  const raw = await input.storage.getItem(STORE_KEY);
  if (raw === null) return false;
  for (const { hostId, keyId } of await groupKeys(raw, input.deviceKeyStore)) {
    if ((await input.registry.get(hostId))?.keyId === keyId) await input.removeHost(hostId, keyId);
    else await input.deviceKeyStore.remove(keyId);
  }
  await input.forgetUnlockKey();
  await input.storage.deleteItem(STORE_KEY);
  return true;
}
