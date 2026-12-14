import {
  NO_LISTENER_PIN,
  type HubMemberId,
  type RosterMember,
  type SignedHubRoster,
} from "@octant/contracts";
import { decodeStableHostId } from "@octant/contracts/remote-access";
import {
  createGuestSigner,
  type GuestHubRecord,
  type PinnedListenerTransportPort,
  type RemoteDeviceKeyPair,
  type RemoteDeviceKeyStore,
  type RemotePairingApproval,
} from "@octant/client-runtime";
import { describe, expect, it, vi } from "vitest";
import { createInMemoryMobileHostRegistryStorage, createMobileHostRegistry } from "./HostRegistry";
import {
  connectGuestSpokes,
  createGuestHubStore,
  finishGuestJoin,
  reopenGuestHub,
} from "./hubGuestFlow";

const id = (suffix: string) => `00000000-0000-4000-8000-${suffix.padStart(12, "0")}` as HubMemberId;
const DEVICE_ID = "11111111-1111-4111-8111-111111111111";

// What the hub's pairing approved while the phone joined: the phone reaches the hub itself with it.
const hubApproval: RemotePairingApproval = {
  ticketId: "ticket",
  hostId: decodeStableHostId(String(id("1"))),
  deviceId: DEVICE_ID,
  credentialGeneration: 1,
  deviceKeyId: "paired-key",
  origin: "https://100.101.102.103:8443",
  hostKeyFingerprint: "a".repeat(64),
  listenerTrust: { current: { kind: "pinned", pin: "sha256-HUB" } },
};

const member = (
  suffix: string,
  role: RosterMember["role"],
  extra: Partial<RosterMember> = {},
): RosterMember => ({
  memberId: id(suffix),
  name: `member ${suffix}`,
  role,
  identityKeyFingerprint: suffix.repeat(64).slice(0, 64),
  listenerPin: role === "guest" ? NO_LISTENER_PIN : "b".repeat(64),
  privateNames: [],
  addresses: [],
  owner: false,
  ...extra,
});

function roster(...members: ReadonlyArray<RosterMember>): SignedHubRoster {
  return {
    roster: { sequence: 2, members, standbyOrder: [], failoverAfterSeconds: 300 },
    signedBy: { kind: "hub", memberId: id("1") },
    signature: "signature",
  };
}

function recordWith(...spokes: ReadonlyArray<RosterMember>): GuestHubRecord {
  return {
    hub: {
      memberId: String(id("1")),
      name: "Mac mini",
      origin: "https://100.101.102.103:8443",
      pin: "sha256-HUB",
      rosterSigningPublicKey: "key",
    },
    selfMemberId: String(id("9")),
    deviceKeyId: "paired-key",
    roster: roster(
      member("1", "hub", { addresses: ["100.101.102.103"], listenerPort: 8443 }),
      member("9", "guest"),
      ...spokes,
    ),
  };
}

const laptop = member("2", "spoke", { addresses: ["100.101.102.104"], listenerPort: 8443 });
const studio = member("3", "spoke", { addresses: ["100.101.102.105"], listenerPort: 8443 });

async function setup(answers: Readonly<Record<string, "admit" | "refuse" | "down">>) {
  const keyPair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ]);
  const signer = await createGuestSigner({ memberId: String(id("9")), keyPair });
  // The phone's key store hands a persisted key back non-extractable and can
  // only persist one it can export, so the paired key is restored that way.
  const restored: RemoteDeviceKeyPair = {
    publicKey: keyPair.publicKey,
    privateKey: await crypto.subtle.importKey(
      "pkcs8",
      await crypto.subtle.exportKey("pkcs8", keyPair.privateKey),
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["sign"],
    ),
  };
  const stored = new Map<string, { origin: string; hostId?: string; metadata?: unknown }>();
  const deviceKeyStore = {
    get: async (keyId: string): Promise<RemoteDeviceKeyPair | undefined> =>
      keyId === "paired-key" ? restored : undefined,
    set: vi.fn(async (pair: RemoteDeviceKeyPair, options: { readonly origin: string }) => {
      await crypto.subtle.exportKey("pkcs8", pair.privateKey);
      const keyId = `key-${stored.size + 1}`;
      stored.set(keyId, { origin: options.origin });
      return keyId;
    }),
    copyKey: vi.fn(
      async (
        sourceKeyId: string,
        options: { readonly origin: string; readonly hostId: string },
      ) => {
        if (sourceKeyId !== "paired-key") return undefined;
        const keyId = `key-${stored.size + 1}`;
        stored.set(keyId, { origin: options.origin, hostId: options.hostId });
        return keyId;
      },
    ),
    findByOrigin: async (origin: string) => {
      for (const [keyId, record] of [...stored].reverse()) {
        if (
          record.origin === origin &&
          typeof record.metadata === "object" &&
          record.metadata !== null
        ) {
          return { keyId, origin, hostId: record.hostId, ...record.metadata };
        }
      }
      return undefined;
    },
    remove: vi.fn(async (keyId: string) => {
      stored.delete(keyId);
    }),
    updateMetadata: vi.fn(async (keyId: string, metadata: unknown) => {
      const held = stored.get(keyId);
      if (held !== undefined) stored.set(keyId, { ...held, metadata });
    }),
  } as unknown as RemoteDeviceKeyStore;
  const contacted: string[] = [];
  const transport: PinnedListenerTransportPort = ({ origin }) => ({
    status: "available",
    fetch: async () => {
      contacted.push(origin);
      const answer = Object.entries(answers).find(([host]) => origin.includes(host))?.[1];
      if (answer === "down" || answer === undefined) throw new Error("down");
      return answer === "refuse"
        ? Response.json({ status: "refused", kind: "guest-not-accepted" }, { status: 403 })
        : Response.json({ spokeMemberId: String(id("2")), deviceId: DEVICE_ID }, { status: 201 });
    },
  });
  const registry = createMobileHostRegistry(createInMemoryMobileHostRegistryStorage());
  const removed: string[] = [];
  const removeHost = async (hostId: string) => {
    removed.push(hostId);
    await registry.remove(hostId);
  };
  return { signer, deviceKeyStore, transport, registry, removeHost, stored, contacted, removed };
}

describe("a phone that joined a hub as a guest", () => {
  it("keeps direct pairings out of guest admission and later roster cleanup", async () => {
    const world = await setup({ "100.101.102.104": "admit" });
    const direct = {
      hostId: String(id("2")),
      origin: "https://100.101.102.104:8443",
      label: "My laptop",
      keyId: "direct",
      credentialGeneration: 1,
      hostKeyFingerprint: laptop.identityKeyFingerprint,
    };
    const original = await connectGuestSpokes({
      ...world,
      record: recordWith(laptop),
      deviceLabel: "Phone",
    });
    await world.registry.upsert(direct);
    world.contacted.length = 0;
    const refreshed = await connectGuestSpokes({
      ...world,
      record: recordWith(laptop),
      deviceLabel: "Phone",
      previous: original,
    });
    expect(world.contacted).toEqual([]);
    expect(refreshed.spokes).toEqual([]);
    await connectGuestSpokes({
      ...world,
      record: recordWith(),
      deviceLabel: "Phone",
      previous: original,
    });
    expect(world.removed).toEqual([]);
    expect(await world.registry.get(direct.hostId)).toEqual(direct);
  });

  it("keeps a direct pairing made while a guest request was waiting for an answer", async () => {
    const world = await setup({});
    const direct = {
      hostId: String(id("2")),
      origin: "https://100.101.102.104:8443",
      label: "Laptop",
      keyId: "direct",
      credentialGeneration: 1,
      hostKeyFingerprint: laptop.identityKeyFingerprint,
    };
    const state = await connectGuestSpokes({
      ...world,
      record: recordWith(laptop),
      deviceLabel: "Phone",
      transport: () => ({
        status: "available",
        fetch: async () => {
          await world.registry.upsert(direct);
          return Response.json(
            { spokeMemberId: direct.hostId, deviceId: DEVICE_ID },
            { status: 201 },
          );
        },
      }),
    });
    expect(await world.registry.get(direct.hostId)).toEqual(direct);
    expect(state.spokes).toEqual([]);
    expect(world.stored.size).toBe(0);
  });

  it("adds each spoke that admitted it as a host reached at the roster's address and pin", async () => {
    const world = await setup({ "100.101.102.104": "admit" });

    const state = await connectGuestSpokes({
      ...world,
      record: recordWith(laptop),
      deviceLabel: "Phone",
    });

    expect(state.spokes).toEqual([
      {
        memberId: String(id("2")),
        hostId: String(id("2")),
        deviceId: DEVICE_ID,
        origin: "https://100.101.102.104:8443",
        hostKeyFingerprint: laptop.identityKeyFingerprint,
        pin: expect.stringMatching(/^sha256-/),
      },
    ]);
    expect(await world.registry.list()).toEqual({
      kind: "ok",
      hosts: [
        {
          hostId: String(id("2")),
          origin: "https://100.101.102.104:8443",
          label: "member 2",
          keyId: "key-1",
          credentialGeneration: 1,
          hostKeyFingerprint: laptop.identityKeyFingerprint,
        },
      ],
    });
    expect(world.stored.get("key-1")?.metadata).toMatchObject({
      deviceId: DEVICE_ID,
      listenerTrust: { current: { kind: "pinned", pin: expect.stringMatching(/^sha256-/) } },
    });
    expect(world.contacted).toEqual(["https://100.101.102.104:8443"]);
  });

  it("shows a spoke that refused the phone as not accepted and adds no host for it", async () => {
    const world = await setup({ "100.101.102.104": "admit", "100.101.102.105": "refuse" });

    const state = await connectGuestSpokes({
      ...world,
      record: recordWith(laptop, studio),
      deviceLabel: "Phone",
    });

    expect(state.notAccepted).toEqual([{ memberId: String(id("3")), name: "member 3" }]);
    const listed = await world.registry.list();
    expect(listed.kind === "ok" && listed.hosts.map((host) => host.hostId)).toEqual([
      String(id("2")),
    ]);
  });

  it("asks a spoke it could not reach again the next time and does not call it refused", async () => {
    const world = await setup({ "100.101.102.104": "down" });

    const state = await connectGuestSpokes({
      ...world,
      record: recordWith(laptop),
      deviceLabel: "Phone",
    });

    expect(state.spokes).toEqual([]);
    expect(state.notAccepted).toEqual([]);
  });

  it("drops the host of a spoke that left the roster and keeps the others", async () => {
    const world = await setup({ "100.101.102.104": "admit", "100.101.102.105": "admit" });
    const first = await connectGuestSpokes({
      ...world,
      record: recordWith(laptop, studio),
      deviceLabel: "Phone",
    });
    expect(first.spokes).toHaveLength(2);

    const second = await connectGuestSpokes({
      ...world,
      record: recordWith(studio),
      deviceLabel: "Phone",
      previous: first,
    });

    expect(world.removed).toEqual([String(id("2"))]);
    expect(second.spokes.map((spoke) => spoke.memberId)).toEqual([String(id("3"))]);
  });

  it("asks the spoke again after it answers not in its roster, because its roster may still be arriving", async () => {
    const world = await setup({});
    const answers = [
      Response.json({ status: "refused", kind: "not-in-roster" }, { status: 403 }),
      Response.json({ spokeMemberId: String(id("2")), deviceId: DEVICE_ID }, { status: 201 }),
    ];
    const retryDelay = vi.fn(async () => undefined);

    const state = await connectGuestSpokes({
      ...world,
      transport: () => ({
        status: "available",
        fetch: async () => answers.shift() ?? Response.json({}, { status: 500 }),
      }),
      retryDelay,
      record: recordWith(laptop),
      deviceLabel: "Phone",
    });

    expect(state.spokes.map((spoke) => spoke.memberId)).toEqual([String(id("2"))]);
    expect(state.notAccepted).toEqual([]);
    expect(retryDelay).toHaveBeenCalledTimes(1);
  });

  it("reports a spoke that keeps answering not in its roster as not accepted after a few tries", async () => {
    const world = await setup({});
    const retryDelay = vi.fn(async () => undefined);

    const state = await connectGuestSpokes({
      ...world,
      transport: () => ({
        status: "available",
        fetch: async () =>
          Response.json({ status: "refused", kind: "not-in-roster" }, { status: 403 }),
      }),
      retryDelay,
      record: recordWith(laptop),
      deviceLabel: "Phone",
    });

    expect(state.notAccepted).toEqual([{ memberId: String(id("2")), name: "member 2" }]);
    expect(retryDelay).toHaveBeenCalledTimes(3);
  });

  it("admits the phone again when a spoke left and rejoined while the phone was offline", async () => {
    const world = await setup({ "100.101.102.104": "admit" });
    const first = await connectGuestSpokes({
      ...world,
      record: recordWith(laptop),
      deviceLabel: "Phone",
    });
    const freshDeviceId = "22222222-2222-4222-8222-222222222222";

    // The spoke revoked the phone's device when it left; the same member id now
    // answers with a new device.
    const second = await connectGuestSpokes({
      ...world,
      transport: () => ({
        status: "available",
        fetch: async () =>
          Response.json(
            { spokeMemberId: String(id("2")), deviceId: freshDeviceId },
            { status: 201 },
          ),
      }),
      record: recordWith(laptop),
      deviceLabel: "Phone",
      previous: first,
    });

    expect(world.removed).toEqual([String(id("2"))]);
    expect(second.spokes).toEqual([
      {
        memberId: String(id("2")),
        hostId: String(id("2")),
        deviceId: freshDeviceId,
        origin: "https://100.101.102.104:8443",
        hostKeyFingerprint: laptop.identityKeyFingerprint,
        pin: expect.stringMatching(/^sha256-/),
      },
    ]);
    const listed = await world.registry.list();
    expect(listed.kind === "ok" && listed.hosts.map((host) => host.keyId)).toEqual(["key-2"]);
    expect(world.stored.get("key-2")?.metadata).toMatchObject({ deviceId: freshDeviceId });
  });

  it("re-saves a spoke when its pinned certificate or origin changes even with the same deviceId", async () => {
    const world = await setup({ "100.101.102.104": "admit" });
    const first = await connectGuestSpokes({
      ...world,
      record: recordWith(laptop),
      deviceLabel: "Phone",
    });

    const rotatedLaptop = member("2", "spoke", {
      addresses: ["100.101.102.104"],
      listenerPort: 8443,
      listenerPin: "c".repeat(64),
    });
    const second = await connectGuestSpokes({
      ...world,
      record: recordWith(rotatedLaptop),
      deviceLabel: "Phone",
      previous: first,
    });

    expect(world.removed).toEqual([String(id("2"))]);
    expect(second.spokes).toEqual([
      {
        memberId: String(id("2")),
        hostId: String(id("2")),
        deviceId: DEVICE_ID,
        origin: "https://100.101.102.104:8443",
        hostKeyFingerprint: rotatedLaptop.identityKeyFingerprint,
        pin: expect.stringMatching(/^sha256-/),
      },
    ]);
    expect(second.spokes[0]?.pin).not.toBe(first.spokes[0]?.pin);
    expect(world.stored.get("key-2")?.metadata).toMatchObject({
      listenerTrust: { current: { kind: "pinned", pin: second.spokes[0]?.pin } },
    });
  });

  it("keeps a saved spoke when it cannot be reached on reopening", async () => {
    const world = await setup({ "100.101.102.104": "admit" });
    const first = await connectGuestSpokes({
      ...world,
      record: recordWith(laptop),
      deviceLabel: "Phone",
    });

    const second = await connectGuestSpokes({
      ...world,
      transport: () => ({ status: "unavailable" }),
      record: recordWith(laptop),
      deviceLabel: "Phone",
      previous: first,
    });

    expect(second.spokes).toEqual(first.spokes);
    expect(world.removed).toEqual([]);
  });

  it("keeps a saved spoke when it says its device pairing is not running yet", async () => {
    const world = await setup({ "100.101.102.104": "admit" });
    const first = await connectGuestSpokes({
      ...world,
      record: recordWith(laptop),
      deviceLabel: "Phone",
    });

    const second = await connectGuestSpokes({
      ...world,
      transport: () => ({
        status: "available",
        fetch: async () =>
          Response.json({ status: "refused", kind: "devices-unavailable" }, { status: 403 }),
      }),
      record: recordWith(laptop),
      deviceLabel: "Phone",
      previous: first,
    });

    expect(second.spokes).toEqual(first.spokes);
    expect(second.notAccepted).toEqual([]);
    expect(world.removed).toEqual([]);
  });

  it("remembers the hub it joined even when a spoke cannot be added, so the join is not retried", async () => {
    const world = await setup({ "100.101.102.104": "admit" });
    const store = createGuestHubStore(createInMemoryMobileHostRegistryStorage());
    const finish = vi.fn(async () => ({
      status: "joined" as const,
      record: recordWith(laptop),
      signer: world.signer,
      approval: hubApproval,
    }));

    const joined = await finishGuestJoin({
      ...world,
      registry: {
        ...world.registry,
        insertGuest: async () => {
          throw new Error("storage is full");
        },
        upsert: async () => {
          throw new Error("storage is full");
        },
      },
      finish,
      deviceLabel: "Phone",
      store,
    });

    expect(joined).toMatchObject({ status: "joined", state: { spokes: [] } });
    expect((await store.load())?.record.selfMemberId).toBe(String(id("9")));
    expect(finish).toHaveBeenCalledTimes(1);
  });

  it("adds the hub itself as a host when it joins, even with no other spokes", async () => {
    const world = await setup({});
    const store = createGuestHubStore(createInMemoryMobileHostRegistryStorage());

    const joined = await finishGuestJoin({
      ...world,
      finish: async () => ({
        status: "joined",
        record: recordWith(),
        signer: world.signer,
        approval: hubApproval,
      }),
      deviceLabel: "Phone",
      store,
    });

    expect(joined.status).toBe("joined");
    expect(await world.registry.list()).toEqual({
      kind: "ok",
      hosts: [
        {
          hostId: String(id("1")),
          origin: "https://100.101.102.103:8443",
          label: "Mac mini",
          keyId: "paired-key",
          credentialGeneration: 1,
          hostKeyFingerprint: hubApproval.hostKeyFingerprint,
        },
      ],
    });
  });

  it("keeps the hosts and the hub when the hub refuses a roster read for a reason other than membership", async () => {
    for (const kind of ["stale", "replayed", "signature-invalid"]) {
      const world = await setup({ "100.101.102.104": "admit" });
      const store = createGuestHubStore(createInMemoryMobileHostRegistryStorage());
      const held = await connectGuestSpokes({
        ...world,
        record: recordWith(laptop),
        deviceLabel: "Phone",
      });
      await store.save(held);

      const reopened = await reopenGuestHub({
        ...world,
        store,
        transport: () => ({
          status: "available",
          fetch: async () => Response.json({ status: "refused", kind }, { status: 401 }),
        }),
      });

      expect(reopened).toEqual({ status: "retry-later", state: held });
      expect(world.removed).toEqual([]);
      expect(await store.load()).toBeDefined();
    }
  });

  it("removes the hub and its spokes when the hub says this phone is not on its roster", async () => {
    const world = await setup({ "100.101.102.104": "admit" });
    const store = createGuestHubStore(createInMemoryMobileHostRegistryStorage());
    const held = await connectGuestSpokes({
      ...world,
      record: recordWith(laptop),
      deviceLabel: "Phone",
    });
    await store.save(held);

    const reopened = await reopenGuestHub({
      ...world,
      store,
      transport: () => ({
        status: "available",
        fetch: async () =>
          Response.json({ status: "refused", kind: "unknown-sender" }, { status: 401 }),
      }),
    });

    expect(reopened).toEqual({ status: "removed" });
    expect(world.removed).toEqual([String(id("2")), String(id("1"))]);
    expect(await store.load()).toBeUndefined();
  });

  it("waits while the hub has not approved and remembers the hub once it has", async () => {
    const world = await setup({ "100.101.102.104": "admit" });
    const store = createGuestHubStore(createInMemoryMobileHostRegistryStorage());
    const record = recordWith(laptop);

    const waiting = await finishGuestJoin({
      ...world,
      finish: async () => ({ status: "awaiting-approval" }),
      deviceLabel: "Phone",
      store,
    });
    expect(waiting).toEqual({ status: "waiting" });
    expect(await store.load()).toBeUndefined();

    const joined = await finishGuestJoin({
      ...world,
      finish: async () => ({
        status: "joined",
        record,
        signer: world.signer,
        approval: hubApproval,
      }),
      deviceLabel: "Phone",
      store,
    });
    expect(joined.status).toBe("joined");
    expect((await store.load())?.deviceLabel).toBe("Phone");

    const declined = await finishGuestJoin({
      ...world,
      finish: async () => ({ status: "refused", kind: "hub-declined" }),
      deviceLabel: "Phone",
      store,
    });
    expect(declined).toEqual({ status: "refused", kind: "hub-declined" });
  });

  it("writes nothing to the host registry or guest hub store and admits no spokes when aborted while finish is in flight", async () => {
    const world = await setup({ "100.101.102.104": "admit" });
    const store = createGuestHubStore(createInMemoryMobileHostRegistryStorage());
    const controller = new AbortController();
    let resolveFinish:
      | ((value: {
          readonly status: "joined";
          readonly record: GuestHubRecord;
          readonly signer: typeof world.signer;
          readonly approval: RemotePairingApproval;
        }) => void)
      | undefined;
    const finishPromise = new Promise<{
      readonly status: "joined";
      readonly record: GuestHubRecord;
      readonly signer: typeof world.signer;
      readonly approval: RemotePairingApproval;
    }>((resolve) => {
      resolveFinish = resolve;
    });

    const pending = finishGuestJoin({
      ...world,
      finish: () => finishPromise,
      deviceLabel: "Phone",
      store,
      signal: controller.signal,
    });

    controller.abort();
    resolveFinish?.({
      status: "joined",
      record: recordWith(laptop),
      signer: world.signer,
      approval: hubApproval,
    });

    const outcome = await pending;
    expect(outcome).toEqual({ status: "canceled" });
    expect(await world.registry.list()).toEqual({ kind: "ok", hosts: [] });
    expect(await store.load()).toBeUndefined();
    expect(world.contacted).toEqual([]);
    expect(world.deviceKeyStore.copyKey).not.toHaveBeenCalled();
  });

  it("aborts in-flight spoke admission and writes nothing to the host registry or guest hub store when canceled mid-admission", async () => {
    const world = await setup({});
    const store = createGuestHubStore(createInMemoryMobileHostRegistryStorage());
    const controller = new AbortController();
    const contacted: string[] = [];
    let observedSignal: AbortSignal | null | undefined;
    let markFetchStarted: (() => void) | undefined;
    const fetchStarted = new Promise<void>((resolve) => {
      markFetchStarted = resolve;
    });
    let resolveFetch: ((response: Response) => void) | undefined;
    const deferredResponse = new Promise<Response>((resolve) => {
      resolveFetch = resolve;
    });
    const transport: PinnedListenerTransportPort = ({ origin }) => ({
      status: "available",
      fetch: async (_input, init) => {
        contacted.push(origin);
        observedSignal = init?.signal;
        markFetchStarted?.();
        return deferredResponse;
      },
    });

    const pending = finishGuestJoin({
      ...world,
      transport,
      finish: async () => ({
        status: "joined",
        record: recordWith(laptop, studio),
        signer: world.signer,
        approval: hubApproval,
      }),
      deviceLabel: "Phone",
      store,
      signal: controller.signal,
    });

    await fetchStarted;
    expect(observedSignal).toBeDefined();
    expect(observedSignal?.aborted).toBe(false);

    controller.abort();
    expect(observedSignal?.aborted).toBe(true);

    resolveFetch?.(
      Response.json({ spokeMemberId: String(id("2")), deviceId: DEVICE_ID }, { status: 201 }),
    );

    const outcome = await pending;
    expect(outcome).toEqual({ status: "canceled" });
    expect(contacted).toEqual(["https://100.101.102.104:8443"]);
    expect(await world.registry.list()).toEqual({ kind: "ok", hosts: [] });
    expect(await store.load()).toBeUndefined();
    expect(world.deviceKeyStore.copyKey).not.toHaveBeenCalled();
  });

  it("stops before saving the guest hub state when aborted during persistence", async () => {
    const world = await setup({ "100.101.102.104": "admit" });
    const store = createGuestHubStore(createInMemoryMobileHostRegistryStorage());
    const controller = new AbortController();

    const outcome = await finishGuestJoin({
      ...world,
      registry: {
        ...world.registry,
        upsert: async (entry) => {
          controller.abort();
          return world.registry.upsert(entry);
        },
      },
      finish: async () => ({
        status: "joined",
        record: recordWith(laptop),
        signer: world.signer,
        approval: hubApproval,
      }),
      deviceLabel: "Phone",
      store,
      signal: controller.signal,
    });

    expect(outcome).toEqual({ status: "canceled" });
    expect(await store.load()).toBeUndefined();
    expect(world.deviceKeyStore.copyKey).not.toHaveBeenCalled();
  });
});
