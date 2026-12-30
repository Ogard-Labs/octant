// An older version of this app could join a group of computers, which then
// introduced this phone to its members. Groups are gone, so a computer the
// phone knows only from one is taken off it, with the key it held there. A
// computer the person paired directly since keeps its own key, and stays.
//
// The stored group names each member's device but, of the computer the phone
// joined, only the key. "New key" replaces that key, so when the computer is
// listed under another one, its key's generation decides: a fresh pairing
// starts at one, and a higher one is either the joined device with a new key
// or a newer pairing with one. Those two cannot be told apart here, so that
// computer stays, and the group with it, until the computer itself says that
// this phone's access has ended.

import type { RemoteDeviceKeyStore } from "@octant/client-runtime";
import type { MobileHostRegistry, MobileHostRegistryStorage } from "./HostRegistry";

const STORE_KEY = "octant.mobile.guest-hub.v1";

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value.length > 0 ? value : undefined;

const fields = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};

function storedGroup(raw: string): Readonly<Record<string, unknown>> {
  try {
    return fields(JSON.parse(raw));
  } catch {
    return {};
  }
}

/** The stored group with another key as the one the phone joined with. */
function joinedUnder(raw: string, deviceKeyId: string): string {
  const state = storedGroup(raw);
  return JSON.stringify({ ...state, record: { ...fields(state.record), deviceKeyId } });
}

interface GroupKey {
  readonly hostId: string;
  readonly keyId: string;
}

/** The keys the stored group gave this phone, each with the computer it opens. */
async function groupKeys(
  raw: string,
  keys: Pick<RemoteDeviceKeyStore, "findByOrigin">,
): Promise<{ readonly joined?: GroupKey; readonly members: ReadonlyArray<GroupKey> }> {
  // Where nothing in it can be read, nothing it introduced can be told apart.
  const state = storedGroup(raw);
  const members: GroupKey[] = [];
  const record = fields(state.record);
  const joined = text(fields(record.hub).memberId);
  const joinedKey = text(record.deviceKeyId);
  for (const entry of Array.isArray(state.spokes) ? state.spokes : []) {
    const { hostId, origin, deviceId } = fields(entry);
    const at = text(origin);
    if (at === undefined || text(deviceId) === undefined) continue;
    const key = await keys.findByOrigin(at);
    if (key !== undefined && String(key.hostId) === hostId && key.deviceId === deviceId)
      members.push({ hostId: String(hostId), keyId: key.keyId });
  }
  return {
    members,
    ...(joined === undefined || joinedKey === undefined
      ? {}
      : { joined: { hostId: joined, keyId: joinedKey } }),
  };
}

/**
 * `waiting`: one computer could not be told apart yet, or a key could not be
 * deleted, so the stored group stays and is looked at again.
 */
export type ForgetGroupHostsOutcome = "none" | "forgotten" | "waiting";

export interface GroupHostCleanupInput {
  readonly storage: MobileHostRegistryStorage;
  readonly registry: Pick<MobileHostRegistry, "get">;
  readonly deviceKeyStore: Pick<RemoteDeviceKeyStore, "findByOrigin" | "remove">;
  /** Takes a host off the phone and deletes what the phone holds for it. */
  readonly removeHost: (
    hostId: string,
    expectedKeyId: string,
  ) => Promise<{ readonly localCredentialRemoved: boolean }>;
  /** Deletes the key this phone answered the group's unlock requests with. */
  readonly forgetUnlockKey: () => Promise<void>;
}

/**
 * Takes every computer that only a group introduced off this phone. The stored
 * group goes last, so a run that stops part way starts again the next time the
 * app opens.
 */
export async function forgetGroupHosts(
  input: GroupHostCleanupInput & {
    /** Whether the computer itself has said that this phone's access there was withdrawn. */
    readonly accessEnded: (hostId: string) => boolean;
  },
): Promise<ForgetGroupHostsOutcome> {
  const raw = await input.storage.getItem(STORE_KEY);
  if (raw === null) return "none";
  const { joined, members } = await groupKeys(raw, input.deviceKeyStore);
  let waiting = false;
  for (const { hostId, keyId } of joined === undefined ? members : [joined, ...members]) {
    const host = await input.registry.get(hostId);
    if (host?.keyId === keyId) {
      if (!(await input.removeHost(hostId, keyId)).localCredentialRemoved) waiting = true;
      continue;
    }
    await input.deviceKeyStore.remove(keyId);
    if (hostId !== joined?.hostId || host === undefined || host.credentialGeneration <= 1) continue;
    if (!input.accessEnded(hostId)) {
      waiting = true;
      continue;
    }
    // Written down first: once the computer is off the list, only the stored
    // group still says which key to delete if that fails.
    await input.storage.setItem(STORE_KEY, joinedUnder(raw, host.keyId));
    if (!(await input.removeHost(hostId, host.keyId)).localCredentialRemoved) waiting = true;
  }
  await input.forgetUnlockKey();
  if (waiting) return "waiting";
  await input.storage.deleteItem(STORE_KEY);
  return "forgotten";
}

/**
 * Forgets the group once, and looks again while one computer is in doubt and
 * another of the listed computers has said that this phone's access ended.
 * The answer says whether the phone's list may have changed. Storage that
 * fails is tried again the next time the app opens.
 */
export function createGroupHostCleanup(
  input: GroupHostCleanupInput,
): (withdrawn: ReadonlyArray<string>) => Promise<boolean> {
  let looked: ReadonlySet<string> | undefined;
  let settled = false;
  let last: Promise<unknown> = Promise.resolve();
  return (withdrawn) => {
    const run = last.then(async () => {
      const before = looked;
      if (settled || (before !== undefined && withdrawn.every((hostId) => before.has(hostId))))
        return false;
      const now = new Set(withdrawn);
      looked = now;
      const outcome = await forgetGroupHosts({
        ...input,
        accessEnded: (hostId) => now.has(hostId),
      }).catch(() => "none" as const);
      settled = outcome !== "waiting";
      return outcome !== "none";
    });
    last = run;
    return run;
  };
}
