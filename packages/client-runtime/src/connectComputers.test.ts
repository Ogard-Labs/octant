import { randomUUID } from "node:crypto";
import type {
  ConnectAddedComputer,
  ConnectHostAddAnswer,
  ConnectHostAddRequest,
} from "@octant/contracts/octant-connect-circle";
import { beforeEach, describe, expect, it } from "vitest";
import {
  ConnectComputers,
  type ConnectComputer,
  type ConnectHeldPairing,
} from "./connectComputers";
import { createInMemoryDeviceKeyStore } from "./remotePairingClient";

const FINGERPRINT = "a".repeat(64);
const PIN = `sha256-${"p".repeat(43)}`;

function computer(name: string, change: Partial<ConnectComputer> = {}): ConnectComputer {
  return {
    hostId: randomUUID(),
    entryId: randomUUID() as never,
    identityFingerprint: FINGERPRINT,
    name,
    platform: "macos",
    online: true,
    reachable: true,
    ...change,
  };
}

/** One app, its pairings, and the person's computers it asks. */
function app() {
  const values = new Map<string, string>();
  const keys = createInMemoryDeviceKeyStore();
  const pairings = new Map<string, ConnectHeldPairing>();
  const asked: ConnectHostAddRequest[] = [];
  const world = {
    listed: [] as ReadonlyArray<ConnectComputer> | undefined,
    refuse: undefined as Extract<ConnectHostAddAnswer, { status: "refused" }>["kind"] | undefined,
    /** Every computer knows a key it was asked with before. */
    devices: new Map<string, string>(),
  };
  const originOf = (hostId: string) => `https://${hostId}.example.ts.net:13774`;
  const computers = new ConnectComputers({
    storage: {
      getItem: async (key) => values.get(key) ?? null,
      setItem: async (key, value) => void values.set(key, value),
      deleteItem: async (key) => void values.delete(key),
    },
    keys,
    list: async () => world.listed,
    add: async (request) => {
      asked.push(request);
      if (world.refuse !== undefined) return { status: "refused", kind: world.refuse };
      const name = `${request.hostId} ${request.devicePublicKey}`;
      const deviceId = world.devices.get(name) ?? randomUUID();
      world.devices.set(name, deviceId);
      const added = {
        hostId: request.hostId,
        name: "Computer",
        origin: originOf(request.hostId),
        routes: [],
        pin: PIN,
        identityFingerprint: FINGERPRINT,
        deviceId,
      } as unknown as ConnectAddedComputer;
      return { status: "added", computer: added };
    },
    held: async (hostId) => pairings.get(hostId),
    save: async ({ hostId, origin }, keyId) =>
      void pairings.set(hostId, { origin, keyId, refused: false }),
    remove: async (hostId) => {
      const held = pairings.get(hostId);
      pairings.delete(hostId);
      if (held !== undefined) await keys.remove(held.keyId);
    },
  });
  const here = () =>
    Object.fromEntries((computers.current() ?? []).map((each) => [each.name, each]));
  /** Pairs with a code, as before Connect. */
  const pair = async (hostId: string) => {
    const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
      "sign",
      "verify",
    ]);
    const origin = originOf(hostId);
    const keyId = await keys.set(pair, { origin, hostId: hostId as never });
    const deviceId = randomUUID();
    const spki = await crypto.subtle.exportKey("spki", pair.publicKey);
    world.devices.set(`${hostId} ${Buffer.from(spki).toString("base64url")}`, deviceId);
    await keys.updateMetadata(keyId, {
      deviceId,
      credentialGeneration: 1,
      hostKeyFingerprint: FINGERPRINT,
      listenerTrust: { current: { kind: "pinned", pin: PIN } },
    });
    pairings.set(hostId, { origin, keyId, refused: false });
    return keyId;
  };
  return { asked, computers, here, keys, originOf, pair, pairings, world };
}

describe("the person's computers in one app", () => {
  let one: ReturnType<typeof app>;
  beforeEach(() => {
    one = app();
  });

  it("adds every computer that answers, each under a key of its own, and asks once", async () => {
    const studio = computer("Studio");
    const laptop = computer("Laptop");
    one.world.listed = [studio, laptop, computer("Loft", { online: false })];
    await one.computers.sync();
    expect(one.here()).toMatchObject({
      Studio: { here: "on" },
      Laptop: { here: "on" },
      Loft: { here: "waiting", refusal: "offline" },
    });
    expect(new Set(one.asked.map(({ devicePublicKey }) => devicePublicKey)).size).toBe(2);
    expect(await one.keys.findByOrigin(one.originOf(studio.hostId))).toMatchObject({
      hostId: studio.hostId,
      hostKeyFingerprint: FINGERPRINT,
      listenerTrust: { current: { kind: "pinned", pin: PIN } },
    });
    await one.computers.sync();
    expect(one.asked).toHaveLength(2);
  });

  it("keeps a computer off once the person turned it off or removed it here", async () => {
    const studio = computer("Studio");
    const laptop = computer("Laptop");
    one.world.listed = [studio, laptop];
    await one.computers.sync();
    await one.computers.use(studio.hostId, false);
    one.pairings.delete(laptop.hostId);
    await one.computers.sync();
    expect(one.here()).toMatchObject({ Studio: { here: "off" }, Laptop: { here: "off" } });
    expect(one.asked).toHaveLength(2);
    await one.computers.use(studio.hostId, true);
    expect(one.here()).toMatchObject({ Studio: { here: "on" }, Laptop: { here: "off" } });
  });

  it("takes off what Connect added once it is no longer the person's, and only then", async () => {
    const studio = computer("Studio");
    const laptop = computer("Laptop");
    const keyId = await one.pair(laptop.hostId);
    one.world.listed = [studio, laptop];
    await one.computers.sync();
    // One paired with a code keeps its key; its computer now knows whose device it is.
    expect(one.pairings.get(laptop.hostId)?.keyId).toBe(keyId);
    expect(one.asked).toHaveLength(2);
    one.world.listed = undefined;
    await one.computers.sync();
    expect(one.pairings.size).toBe(2);
    one.world.listed = [];
    await one.computers.sync();
    expect([...one.pairings.keys()]).toEqual([laptop.hostId]);
    expect(one.computers.current()).toEqual([]);
  });

  it("asks again when the computer no longer takes the pairing, or has another key", async () => {
    const studio = computer("Studio");
    one.world.listed = [studio];
    await one.computers.sync();
    const first = one.pairings.get(studio.hostId);
    if (first === undefined) throw new Error("Nothing was added.");
    one.pairings.set(studio.hostId, { ...first, refused: true });
    await one.computers.sync();
    const second = one.pairings.get(studio.hostId);
    expect(second?.keyId).not.toBe(first.keyId);
    expect(await one.keys.get(first.keyId)).toBeUndefined();
    one.world.listed = [{ ...studio, identityFingerprint: "b".repeat(64) }];
    await one.computers.sync();
    expect(one.asked).toHaveLength(3);
  });

  it("never puts another computer in the place of one paired with a code, unless the person says so", async () => {
    const studio = computer("Studio");
    const keyId = await one.pair(studio.hostId);
    const first = one.pairings.get(studio.hostId);
    if (first === undefined) throw new Error("Nothing was paired.");
    one.world.listed = [studio];
    await one.computers.sync();
    expect(one.asked).toHaveLength(1);
    const other = { ...studio, identityFingerprint: "b".repeat(64) };
    one.world.listed = [other];
    await one.computers.sync();
    expect(one.here()).toMatchObject({ Studio: { here: "changed" } });
    expect(one.here()["Studio"]?.refusal).toBeUndefined();
    // Nor when the one it was paired with no longer takes this app.
    one.pairings.set(studio.hostId, { ...first, refused: true });
    await one.computers.sync();
    expect(one.here()).toMatchObject({ Studio: { here: "changed" } });
    expect(one.asked).toHaveLength(1);
    expect(one.pairings.get(studio.hostId)?.keyId).toBe(keyId);

    // The word was for the computer as it was shown, not for one that took its place since.
    one.world.listed = [{ ...studio, identityFingerprint: "c".repeat(64) }];
    await one.computers.replace(studio.hostId);
    expect(one.here()).toMatchObject({ Studio: { here: "changed" } });
    expect(one.asked).toHaveLength(1);

    one.world.listed = [studio];
    await one.keys.updateMetadata(keyId, {
      deviceId: randomUUID(),
      credentialGeneration: 1,
      hostKeyFingerprint: "d".repeat(64),
      listenerTrust: { current: { kind: "pinned", pin: PIN } },
    });
    await one.computers.sync();
    await one.computers.replace(studio.hostId);
    expect(one.here()).toMatchObject({ Studio: { here: "on" } });
    expect(one.asked).toHaveLength(2);
    expect(one.pairings.get(studio.hostId)?.keyId).not.toBe(keyId);
    expect(await one.keys.get(keyId)).toBeUndefined();
  });

  it("says why a computer did not add this app, and leaves a code's pairing as it was", async () => {
    const studio = computer("Studio");
    const laptop = computer("Laptop");
    await one.pair(laptop.hostId);
    one.world.listed = [studio, laptop, computer("Loft", { reachable: false })];
    one.world.refuse = "removed-there";
    await one.computers.sync();
    expect(one.here()).toMatchObject({
      Studio: { here: "waiting", refusal: "removed-there" },
      Laptop: { here: "on" },
      Loft: { here: "waiting", refusal: "not-reachable" },
    });
    expect([...one.pairings.keys()]).toEqual([laptop.hostId]);
  });
});
