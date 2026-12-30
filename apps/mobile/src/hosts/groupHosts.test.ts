import { describe, expect, it, vi } from "vitest";
import {
  createInMemoryMobileHostRegistryStorage,
  createMobileHostRegistry,
  type MobileHostRegistration,
} from "./HostRegistry";
import { forgetGroupHosts } from "./groupHosts";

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
  const deviceKeyStore = {
    findByOrigin: async (origin: string) => {
      const found = [...keys].find(([, key]) => key.origin === origin);
      return found === undefined ? undefined : ({ keyId: found[0], ...found[1] } as never);
    },
    remove: async (keyId: string) => void keys.delete(keyId),
  };
  const removeHost = vi.fn(async (hostId: string, keyId: string) => {
    await registry.remove(hostId, keyId);
    keys.delete(keyId);
  });
  const forget = () =>
    forgetGroupHosts({ storage, registry, deviceKeyStore, removeHost, forgetUnlockKey });
  const listed = async () => {
    const read = await registry.list();
    return read.kind === "ok" ? read.hosts.map(({ hostId }) => hostId) : read.kind;
  };
  return { storage, registry, keys, removeHost, forgetUnlockKey, forget, listed };
}

describe("forgetting a group of computers on the phone", () => {
  it("takes off what only the group introduced, and keeps every computer paired directly", async () => {
    const { forget, forgetUnlockKey, keys, listed, storage } = await phone();

    expect(await forget()).toBe(true);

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

    expect(await forget()).toBe(true);
    expect(await listed()).toEqual(["studio", "office"]);
    removeHost.mockClear();
    expect(await forget()).toBe(false);
    expect(removeHost).not.toHaveBeenCalled();
  });

  it("changes nothing on a phone that never joined a group", async () => {
    const { forget, forgetUnlockKey, listed, storage } = await phone();
    await storage.deleteItem(STORE_KEY);

    expect(await forget()).toBe(false);

    expect(await listed()).toEqual(["hub", "laptop", "studio", "office"]);
    expect(forgetUnlockKey).not.toHaveBeenCalled();
  });

  it("lets go of a stored group that cannot be read, taking no computer off", async () => {
    const { forget, listed, storage } = await phone();
    await storage.setItem(STORE_KEY, "{");

    expect(await forget()).toBe(true);

    expect(await listed()).toEqual(["hub", "laptop", "studio", "office"]);
    expect(await storage.getItem(STORE_KEY)).toBeNull();
  });
});
