import { describe, expect, it, vi } from "vitest";
import { decodeHostId } from "@octant/contracts/host";
import {
  createClientHostRegistry,
  createInMemoryClientHostRegistryStorage,
  type ClientHostRegistration,
} from "./hostFederationRegistry";
import { forgetGroupComputers } from "./groupIntroducedComputers";

const STUDIO = "11111111-1111-4111-8111-111111111111";
const LAPTOP = "22222222-2222-4222-8222-222222222222";
const IDENTITY = "octant.client.hub-window-identity.v1";
const DISMISSED = "octant.client.hub-window-dismissed.v1";

function computer(hostId: string, keyId: string, through?: "hub"): ClientHostRegistration {
  return {
    hostId: decodeHostId(hostId),
    kind: "remote",
    displayName: keyId,
    origin: "https://100.64.0.2:13774",
    enabled: true,
    ...(through === undefined ? {} : { through }),
    credential: { keyId, credentialGeneration: 1, hostKeyFingerprint: "a".repeat(64) },
  };
}

async function window(hosts: ReadonlyArray<ClientHostRegistration>) {
  const storage = createInMemoryClientHostRegistryStorage();
  const registry = createClientHostRegistry(storage);
  for (const host of hosts) await registry.upsertRemote(host);
  await storage.setItem(IDENTITY, JSON.stringify({ memberId: "m-1", keyId: "window-key" }));
  await storage.setItem(DISMISSED, "[]");
  const remove = vi.fn(async () => undefined);
  const removeHost = async (hostId: string, keyId: string) => ({
    ok: (await registry.removeRemote(hostId, keyId)) !== undefined,
  });
  return { storage, registry, remove, removeHost };
}

describe("computers a group introduced this window to", () => {
  it("are forgotten with the window's own group key, and a directly paired computer stays", async () => {
    const w = await window([
      computer(STUDIO, "introduced", "hub"),
      computer(LAPTOP, "paired directly"),
    ]);
    const forget = () => forgetGroupComputers({ ...w, deviceKeyStore: { remove: w.remove } });

    await forget();

    expect(await w.registry.get(STUDIO)).toBeUndefined();
    expect(await w.registry.get(LAPTOP)).toMatchObject({ displayName: "paired directly" });
    expect(w.remove).toHaveBeenCalledExactlyOnceWith("window-key");
    expect(await w.storage.getItem(IDENTITY)).toBeNull();
    expect(await w.storage.getItem(DISMISSED)).toBeNull();

    await forget();
    expect(w.remove).toHaveBeenCalledOnce();
  });

  it("leave the window's group key to a directly paired computer that uses it", async () => {
    const w = await window([computer(LAPTOP, "window-key")]);

    await forgetGroupComputers({ ...w, deviceKeyStore: { remove: w.remove } });

    expect(w.remove).not.toHaveBeenCalled();
    expect(await w.registry.get(LAPTOP)).toBeDefined();
    expect(await w.storage.getItem(IDENTITY)).toBeNull();
  });

  it("keep the window's group key while one of them could not be forgotten, so it is tried again", async () => {
    const w = await window([computer(STUDIO, "introduced", "hub")]);

    await forgetGroupComputers({
      ...w,
      removeHost: async () => Promise.reject(new Error("storage is busy")),
      deviceKeyStore: { remove: w.remove },
    });

    expect(w.remove).not.toHaveBeenCalled();
    expect(await w.storage.getItem(IDENTITY)).not.toBeNull();
  });
});
