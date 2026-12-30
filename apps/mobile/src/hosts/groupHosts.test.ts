import { describe, expect, it, vi } from "vitest";
import {
  createInMemoryMobileHostRegistryStorage,
  createMobileHostRegistry,
  type MobileHostRegistration,
} from "./HostRegistry";
import { createGroupHostCleanup, forgetGroupHosts } from "./groupHosts";

const STORE_KEY = "octant.mobile.guest-hub.v1";
const HUB = "https://100.101.102.103:8443";
const LAPTOP = "https://100.101.102.104:8443";
const STUDIO = "https://100.101.102.105:8443";
const OFFICE = "https://192.168.1.40:8443";

const host = (hostId: string, origin: string, keyId: string): MobileHostRegistration => ({
  hostId,
  origin,
  label: hostId,
  keyId,
  credentialGeneration: 1,
  hostKeyFingerprint: "a".repeat(64),
});

async function phone() {
  const storage = createInMemoryMobileHostRegistryStorage();
  const registry = createMobileHostRegistry(storage);
  const keys = new Map<string, { origin: string; hostId: string; deviceId?: string }>([
    ["hub-key", { origin: HUB, hostId: "hub", deviceId: "device-hub" }],
    ["laptop-key", { origin: LAPTOP, hostId: "laptop", deviceId: "device-laptop" }],
    ["office-key", { origin: OFFICE, hostId: "office", deviceId: "device-office" }],
    // The person paired the studio directly after the group introduced it.
    ["studio-paired-key", { origin: STUDIO, hostId: "studio", deviceId: "device-studio-paired" }],
  ]);
  await registry.upsert(host("hub", HUB, "hub-key"));
  await registry.upsert(host("laptop", LAPTOP, "laptop-key"));
  await registry.upsert(host("studio", STUDIO, "studio-paired-key"));
  await registry.upsert(host("office", OFFICE, "office-key"));
  await storage.setItem(
    STORE_KEY,
    JSON.stringify({
      record: { hub: { memberId: "hub", origin: HUB }, deviceKeyId: "hub-key" },
      deviceLabel: "Phone",
      spokes: [
        { memberId: "laptop", hostId: "laptop", origin: LAPTOP, deviceId: "device-laptop" },
        { memberId: "studio", hostId: "studio", origin: STUDIO, deviceId: "device-studio" },
        { memberId: "older", hostId: "older" },
      ],
      notAccepted: [],
    }),
  );
  const forgetUnlockKey = vi.fn(async () => undefined);
  /** Keys the phone's secure storage refuses to delete for now. */
  const locked = new Set<string>();
  const deviceKeyStore = {
    findByOrigin: async (origin: string) => {
      const found = [...keys].find(([, key]) => key.origin === origin);
      return found === undefined ? undefined : ({ keyId: found[0], ...found[1] } as never);
    },
    remove: async (keyId: string) => void keys.delete(keyId),
  };
  const removeHost = vi.fn(async (hostId: string, keyId: string) => {
    await registry.remove(hostId, keyId);
    if (locked.has(keyId)) return { localCredentialRemoved: false };
    keys.delete(keyId);
    return { localCredentialRemoved: true };
  });
  const withdrawn = new Set<string>();
  const input = { storage, registry, deviceKeyStore, removeHost, forgetUnlockKey };
  const forget = () =>
    forgetGroupHosts({ ...input, accessEnded: (hostId) => withdrawn.has(hostId) });
  /** The computer the phone joined, listed under a key the stored group does not name. */
  const hubUnder = async (keyId: string, credentialGeneration: number) => {
    keys.delete("hub-key");
    keys.set(keyId, { origin: HUB, hostId: "hub", deviceId: "device-hub-now" });
    await registry.upsert({ ...host("hub", HUB, keyId), credentialGeneration });
  };
  const listed = async () => {
    const read = await registry.list();
    return read.kind === "ok" ? read.hosts.map(({ hostId }) => hostId) : read.kind;
  };
  return {
    storage,
    registry,
    keys,
    locked,
    removeHost,
    forgetUnlockKey,
    forget,
    input,
    listed,
    withdrawn,
    hubUnder,
  };
}

describe("forgetting a group of computers on the phone", () => {
  it("takes off what only the group introduced, and keeps every computer paired directly", async () => {
    const { forget, forgetUnlockKey, keys, listed, storage } = await phone();

    expect(await forget()).toBe("forgotten");

    expect(await listed()).toEqual(["studio", "office"]);
    expect([...keys.keys()].sort()).toEqual(["office-key", "studio-paired-key"]);
    expect(forgetUnlockKey).toHaveBeenCalledOnce();
    expect(await storage.getItem(STORE_KEY)).toBeNull();
  });

  it("starts again after a stop part way, and does nothing once it is done", async () => {
    const { forget, listed, removeHost, storage } = await phone();
    removeHost.mockRejectedValueOnce(new Error("closed"));

    await expect(forget()).rejects.toThrow("closed");
    expect(await storage.getItem(STORE_KEY)).not.toBeNull();

    expect(await forget()).toBe("forgotten");
    expect(await listed()).toEqual(["studio", "office"]);
    removeHost.mockClear();
    expect(await forget()).toBe("none");
    expect(removeHost).not.toHaveBeenCalled();
  });

  it.each(["hub-key", "laptop-key"])("tries again to delete %s when that failed", async (key) => {
    const { forget, keys, listed, locked, storage } = await phone();
    locked.add(key);

    expect(await forget()).toBe("waiting");
    expect(await listed()).toEqual(["studio", "office"]);
    expect(keys.has(key)).toBe(true);
    expect(await storage.getItem(STORE_KEY)).not.toBeNull();

    locked.clear();
    expect(await forget()).toBe("forgotten");
    expect([...keys.keys()].sort()).toEqual(["office-key", "studio-paired-key"]);
    expect(await storage.getItem(STORE_KEY)).toBeNull();
  });

  it("tries again to delete the newer key of the computer it joined", async () => {
    const { forget, hubUnder, keys, listed, locked, withdrawn } = await phone();
    await hubUnder("hub-key-2", 2);
    withdrawn.add("hub");
    locked.add("hub-key-2");

    expect(await forget()).toBe("waiting");
    expect(await listed()).toEqual(["studio", "office"]);

    // Once off the list, the computer no longer says that the access ended.
    withdrawn.clear();
    locked.clear();
    expect(await forget()).toBe("forgotten");
    expect([...keys.keys()].sort()).toEqual(["office-key", "studio-paired-key"]);
  });

  it("takes off the computer it joined under a newer key once that computer has withdrawn the phone", async () => {
    const { forget, hubUnder, keys, listed, storage, withdrawn } = await phone();
    await hubUnder("hub-key-2", 2);

    // It may as well be a newer pairing of the person's own, so it stays for now.
    expect(await forget()).toBe("waiting");
    expect([...(await listed())].sort()).toEqual(["hub", "office", "studio"]);
    expect(keys.has("hub-key-2")).toBe(true);
    expect(await storage.getItem(STORE_KEY)).not.toBeNull();
    expect(await forget()).toBe("waiting");

    withdrawn.add("hub");
    expect(await forget()).toBe("forgotten");
    expect(await listed()).toEqual(["studio", "office"]);
    expect(keys.has("hub-key-2")).toBe(false);
    expect(await storage.getItem(STORE_KEY)).toBeNull();
  });

  it("keeps the computer it joined when the person has paired it directly since", async () => {
    const { forget, hubUnder, keys, listed, storage, withdrawn } = await phone();
    await hubUnder("hub-paired-key", 1);
    withdrawn.add("hub");

    expect(await forget()).toBe("forgotten");

    expect(await listed()).toContain("hub");
    expect(keys.has("hub-paired-key")).toBe(true);
    expect(await storage.getItem(STORE_KEY)).toBeNull();
  });

  it("changes nothing on a phone that never joined a group", async () => {
    const { forget, forgetUnlockKey, listed, storage } = await phone();
    await storage.deleteItem(STORE_KEY);

    expect(await forget()).toBe("none");

    expect(await listed()).toEqual(["hub", "laptop", "studio", "office"]);
    expect(forgetUnlockKey).not.toHaveBeenCalled();
  });

  it("lets go of a stored group that cannot be read, taking no computer off", async () => {
    const { forget, listed, storage } = await phone();
    await storage.setItem(STORE_KEY, "{");

    expect(await forget()).toBe("forgotten");

    expect(await listed()).toEqual(["hub", "laptop", "studio", "office"]);
    expect(await storage.getItem(STORE_KEY)).toBeNull();
  });

  it("looks again only when another computer has withdrawn the phone, until it is done", async () => {
    const { hubUnder, input, listed, forgetUnlockKey } = await phone();
    await hubUnder("hub-key-2", 2);
    const cleanup = createGroupHostCleanup(input);

    expect(await cleanup([])).toBe(true);
    expect(await cleanup([])).toBe(false);
    expect(await cleanup(["office"])).toBe(true);
    expect(await cleanup(["office"])).toBe(false);
    expect(await listed()).toContain("hub");

    expect(await cleanup(["office", "hub"])).toBe(true);
    expect((await listed()).toString()).toBe("studio,office");
    const runs = forgetUnlockKey.mock.calls.length;
    expect(await cleanup(["studio"])).toBe(false);
    expect(forgetUnlockKey).toHaveBeenCalledTimes(runs);
  });
});
