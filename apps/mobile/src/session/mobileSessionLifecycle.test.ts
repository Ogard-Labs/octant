import { decodeRelayAddress } from "@octant/contracts";
import { decodeStableHostId } from "@octant/contracts/remote-access";
import {
  createExpoSecureDeviceKeyStore,
  createInMemoryExpoSecureStringStorage,
  createRemoteSessionBridge,
  PLATFORM_LISTENER_TRUST,
} from "@octant/client-runtime";
import { describe, expect, it, vi } from "vitest";
import {
  createFakeRemoteServer,
  fingerprintFromPem,
  HOST_ID,
  HOST_KEY_FINGERPRINT,
  ORIGIN,
  WEB_BUILD_VERSION,
} from "../../../../packages/client-runtime/src/remoteConnectionFixtures";
import { createMobileHostSessionHub } from "./MobileHostSessionHub";
import {
  createInMemoryMobileHostRegistryStorage,
  createMobileHostRegistry,
} from "../hosts/HostRegistry";
import { createEntranceStore } from "../hosts/entranceStore";
import {
  disconnectLiveMobileSession,
  createMobileHostRemover,
  removeMobileHost,
  refreshLiveMobileSession,
  finishLiveMobilePairing,
} from "./mobileSessionLifecycle";

async function pairedPhone(config: { revoked: boolean; incompatibleProtocol: boolean }) {
  const server = createFakeRemoteServer(config);
  const storage = createInMemoryExpoSecureStringStorage();
  const registry = createMobileHostRegistry(createInMemoryMobileHostRegistryStorage());
  const deviceKeyStore = createExpoSecureDeviceKeyStore({ storage });
  const pairHost = async () => {
    const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
      "sign",
      "verify",
    ]);
    const key = Buffer.from(await crypto.subtle.exportKey("spki", pair.publicKey));
    const publicKeyPem = `-----BEGIN PUBLIC KEY-----\n${key.toString("base64")}\n-----END PUBLIC KEY-----`;
    const deviceId = "22222222-2222-4222-8222-222222222222";
    server.registerDevice({
      deviceId,
      publicKeyPem,
      fingerprint: fingerprintFromPem(publicKeyPem),
    });
    const keyId = await deviceKeyStore.set(pair, {
      deviceId,
      origin: ORIGIN,
      hostId: decodeStableHostId(HOST_ID),
    });
    await deviceKeyStore.updateMetadata(keyId, {
      deviceId,
      credentialGeneration: 1,
      hostKeyFingerprint: HOST_KEY_FINGERPRINT,
      listenerTrust: PLATFORM_LISTENER_TRUST,
    });
    const host = {
      keyId,
      origin: ORIGIN,
      hostId: HOST_ID,
      hostKeyFingerprint: HOST_KEY_FINGERPRINT,
      credentialGeneration: 1,
      label: "Studio",
    };
    await deviceKeyStore.removeOtherApprovedForOrigin(ORIGIN, keyId);
    await registry.upsert(host);
    return host;
  };
  const host = await pairHost();
  const refusals = new Map<string, "unauthorized" | "incompatible">();
  const unlock = async () => {
    const options = {
      deviceKeyStore: createExpoSecureDeviceKeyStore({ storage }),
      fetch: server.fetch,
      webBuildVersion: WEB_BUILD_VERSION,
    };
    const hub = createMobileHostSessionHub({ ...options, refusals });
    const bridge = createRemoteSessionBridge(options);
    const connections = { stop: vi.fn() };
    await refreshLiveMobileSession({ registry, hub, signal: new AbortController().signal });
    return { hub, bridge, connections };
  };
  return { server, host, registry, unlock, pairHost, refusals };
}

describe("live mobile session lifecycle", () => {
  it.each(["unauthorized", "incompatible"] as const)(
    "keeps an %s pairing blocked when the vault reopens after a failed manual retry",
    async (kind) => {
      const config = {
        revoked: kind === "unauthorized",
        incompatibleProtocol: kind === "incompatible",
      };
      const { server, host, registry, unlock } = await pairedPhone(config);
      const first = await unlock();
      await vi.waitFor(() => expect(first.hub.health()[0]?.kind).toBe(kind));
      vi.mocked(server.fetch).mockRejectedValueOnce(new TypeError("Offline"));
      first.hub.supervisorForOrigin(ORIGIN)?.retryNow();
      await vi.waitFor(() => expect(first.hub.health()[0]?.kind).toBe("unavailable"));
      expect(first.hub.supervisorForOrigin(ORIGIN)?.status().kind).toBe("blocked");
      disconnectLiveMobileSession(first);
      expect(first.hub.slots()).toEqual([]);
      expect(first.connections.stop).toHaveBeenCalledOnce();

      await registry.upsert({ ...host, label: "Renamed" });
      vi.mocked(server.fetch).mockClear();
      const second = await unlock();
      const supervisor = second.hub.supervisorForOrigin(ORIGIN);
      supervisor?.wake();
      expect(supervisor?.status().kind).toBe("blocked");
      expect(second.hub.health()[0]?.kind).toBe(kind);
      expect(server.fetch).not.toHaveBeenCalled();
      config.revoked = false;
      config.incompatibleProtocol = false;
      supervisor?.retryNow();
      await vi.waitFor(() => expect(supervisor?.status().kind).toBe("connected"));
      const live = second.hub.bridgeForOrigin(ORIGIN);
      disconnectLiveMobileSession(second);
      expect(live?.connection()).toBeUndefined();

      const third = await unlock();
      await vi.waitFor(() => expect(third.hub.health()[0]?.kind).toBe("ready"));
      disconnectLiveMobileSession(third);
    },
  );

  it.each(["removed", "replaced"] as const)(
    "forgets the refusal when a pairing is %s while locked",
    async (change) => {
      const config = { revoked: true, incompatibleProtocol: false };
      const { registry, unlock, pairHost, refusals } = await pairedPhone(config);
      const first = await unlock();
      await vi.waitFor(() => expect(first.hub.health()[0]?.kind).toBe("unauthorized"));
      disconnectLiveMobileSession(first);
      expect(refusals.size).toBe(1);

      config.revoked = false;
      if (change === "removed") await registry.remove(HOST_ID);
      else await pairHost();
      const second = await unlock();
      expect(refusals.size).toBe(0);
      if (change === "removed") expect(second.hub.slots()).toEqual([]);
      else await vi.waitFor(() => expect(second.hub.health()[0]?.kind).toBe("ready"));
      disconnectLiveMobileSession(second);
    },
  );

  it("does not reconnect when a saved-host read completes after the vault closes", async () => {
    const hosts = [
      {
        hostId: "host",
        origin: "https://host.example",
        label: "Host",
        keyId: "key",
        credentialGeneration: 1,
        hostKeyFingerprint: "fingerprint",
      },
    ];
    let finishRead = () => {};
    const registry = {
      list: () =>
        new Promise<{ readonly kind: "ok"; readonly hosts: typeof hosts }>((resolve) => {
          finishRead = () => resolve({ kind: "ok", hosts });
        }),
    };
    const hub = { syncRegistrations: vi.fn() };
    const lifetime = new AbortController();
    const refreshing = refreshLiveMobileSession({ registry, hub, signal: lifetime.signal });
    lifetime.abort();
    finishRead();
    expect(await refreshing).toBeUndefined();
    expect(hub.syncRegistrations).not.toHaveBeenCalled();
    const reopened = await refreshLiveMobileSession({
      registry: { list: async () => ({ kind: "ok" as const, hosts }) },
      hub,
      signal: new AbortController().signal,
    });
    expect(reopened).toEqual({ kind: "ok", hosts });
    expect(hub.syncRegistrations).toHaveBeenCalledExactlyOnceWith(hosts);
  });

  it("finishes a delayed removal without reviving the locked hub or clearing a newer pairing's refusal", async () => {
    const config = { revoked: false, incompatibleProtocol: false };
    const { host, registry, unlock, pairHost, refusals, server } = await pairedPhone(config);
    const old = await unlock();
    await vi.waitFor(() => expect(old.hub.health()[0]?.kind).toBe("ready"));
    const oldSupervisor = old.hub.supervisorForOrigin(ORIGIN);
    const other = {
      ...host,
      hostId: "another-host",
      origin: "https://other.example",
      keyId: "other-key",
    };
    await registry.upsert(other);
    const reading = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const removeKey = vi.fn(async () => undefined);
    const remove = createMobileHostRemover({
      registry: {
        ...registry,
        list: async () => {
          const snapshot = await registry.list();
          reading.resolve();
          await resume.promise;
          return snapshot;
        },
      },
      hub: old.hub,
      deviceKeyStore: { remove: removeKey },
      entrances: { forget: async () => undefined },
    });
    const removing = remove(other.hostId);
    await reading.promise;
    disconnectLiveMobileSession(old);
    expect(old.hub.slots()).toEqual([]);

    await pairHost();
    config.revoked = true;
    const current = await unlock();
    await vi.waitFor(() => expect(current.hub.health()[0]?.kind).toBe("unauthorized"));
    vi.mocked(server.fetch).mockClear();
    resume.resolve();
    await expect(removing).resolves.toEqual({ localCredentialRemoved: true });
    expect(removeKey).toHaveBeenCalledExactlyOnceWith(other.keyId);
    expect(await registry.get(other.hostId)).toBeUndefined();
    oldSupervisor?.wake();
    current.hub.supervisorForOrigin(ORIGIN)?.wake();
    expect(old.hub.slots()).toEqual([]);
    expect(refusals.size).toBe(1);
    expect(server.fetch).not.toHaveBeenCalled();
    disconnectLiveMobileSession(current);
  });

  it("keeps live sessions when the stored host list cannot be read", async () => {
    const hub = { syncRegistrations: vi.fn() };
    const read = await refreshLiveMobileSession({
      registry: { list: async () => ({ kind: "unreadable" as const, reason: "corrupt" }) },
      hub,
      signal: new AbortController().signal,
    });

    expect(read).toEqual({ kind: "unreadable", reason: "corrupt" });
    expect(hub.syncRegistrations).not.toHaveBeenCalled();
  });

  it("saves an approved pairing without connecting if the vault closes during the save", async () => {
    const registration = {
      hostId: "00000000-0000-4000-8000-000000000001",
      origin: "https://host.example",
      label: "Host",
      keyId: "key",
      credentialGeneration: 1,
      hostKeyFingerprint: "fingerprint",
    };
    const approval = {
      ticketId: "ticket",
      hostId: decodeStableHostId(registration.hostId),
      deviceId: "device",
      deviceKeyId: "key",
      credentialGeneration: 1,
      origin: registration.origin,
      hostKeyFingerprint: registration.hostKeyFingerprint,
      listenerTrust: PLATFORM_LISTENER_TRUST,
    };
    let saved = () => {};
    const registry = {
      upsert: vi.fn(
        () =>
          new Promise<void>((resolve) => {
            saved = resolve;
          }),
      ),
    };
    const bridge = { connect: vi.fn() };
    const lifetime = new AbortController();
    const pending = finishLiveMobilePairing({
      registry,
      registration,
      approval,
      bridge,
      signal: lifetime.signal,
    });
    lifetime.abort();
    saved();
    expect(await pending).toBe(false);
    expect(registry.upsert).toHaveBeenCalledWith(registration);
    expect(bridge.connect).not.toHaveBeenCalled();
    expect(
      await finishLiveMobilePairing({
        registry: { upsert: async () => {} },
        registration,
        approval,
        bridge,
        signal: new AbortController().signal,
      }),
    ).toBe(true);
    expect(bridge.connect).toHaveBeenCalledExactlyOnceWith(approval);
  });

  it("disconnects every bridge and closes the kept connections during vault teardown", () => {
    const bridge = { disconnect: vi.fn() };
    const hub = { disconnectAll: vi.fn() };
    const connections = { stop: vi.fn() };

    disconnectLiveMobileSession({ bridge, hub, connections });

    expect(bridge.disconnect).toHaveBeenCalledOnce();
    expect(hub.disconnectAll).toHaveBeenCalledOnce();
    expect(connections.stop).toHaveBeenCalledOnce();
  });

  describe("removing a host", () => {
    const firstHostId = "00000000-0000-4000-8000-000000000001";
    const secondHostId = "00000000-0000-4000-8000-000000000002";

    async function pairTwoHosts() {
      const storage = createInMemoryExpoSecureStringStorage();
      const deviceKeyStore = createExpoSecureDeviceKeyStore({ storage });
      const registry = createMobileHostRegistry(createInMemoryMobileHostRegistryStorage());
      const hub = { syncRegistrations: vi.fn() };
      for (const [hostId, origin] of [
        [firstHostId, "https://first.example"],
        [secondHostId, "https://second.example"],
      ] as const) {
        const keyPair = (await crypto.subtle.generateKey(
          { name: "ECDSA", namedCurve: "P-256" },
          true,
          ["sign", "verify"],
        )) as CryptoKeyPair;
        const keyId = await deviceKeyStore.set(keyPair, {
          origin,
          hostId: decodeStableHostId(hostId),
          deviceId: `device-${hostId}`,
        });
        await deviceKeyStore.updateMetadata(keyId, {
          deviceId: `device-${hostId}`,
          credentialGeneration: 1,
          hostKeyFingerprint: "fingerprint",
          listenerTrust: PLATFORM_LISTENER_TRUST,
        });
        await registry.upsert({
          hostId,
          origin,
          label: origin,
          keyId,
          credentialGeneration: 1,
          hostKeyFingerprint: "fingerprint",
        });
      }
      const entrances = createEntranceStore(createInMemoryMobileHostRegistryStorage());
      return { storage, deviceKeyStore, registry, hub, entrances };
    }

    it("ignores a queued guest removal after a direct pairing replaces the guest key", async () => {
      const { registry, hub, entrances, deviceKeyStore } = await pairTwoHosts();
      const direct = await registry.get(firstHostId);
      const remove = createMobileHostRemover({ registry, hub, deviceKeyStore, entrances });
      await remove(firstHostId, "former-guest-key");
      expect(await registry.get(firstHostId)).toEqual(direct);
      expect(hub.syncRegistrations).not.toHaveBeenCalled();
      expect(await deviceKeyStore.findByOrigin("https://first.example")).toBeDefined();
    });

    it("leaves no device key for the removed host and keeps the other host's key", async () => {
      const { storage, deviceKeyStore, registry, hub, entrances } = await pairTwoHosts();
      const listed = await registry.list();
      const [first, second] = listed.kind === "ok" ? listed.hosts : [];

      const result = await removeMobileHost({
        hostId: firstHostId,
        registry,
        hub,
        deviceKeyStore,
        entrances,
      });

      expect(result).toEqual({ localCredentialRemoved: true });
      expect(await registry.get(firstHostId)).toBeUndefined();
      expect(await deviceKeyStore.get(first!.keyId)).toBeUndefined();
      expect(await deviceKeyStore.findByOrigin(first!.origin)).toBeUndefined();
      expect(await storage.getItem("octant.remote.device-keys.v1")).not.toContain(first!.keyId);
      expect(await deviceKeyStore.get(second!.keyId)).toBeDefined();
      expect(await deviceKeyStore.findByOrigin(second!.origin)).toBeDefined();
    });

    it("removes a host that cannot be reached without sending anything to it", async () => {
      const { storage, deviceKeyStore, registry, hub, entrances } = await pairTwoHosts();
      const unreachable = vi.fn(async () => {
        throw new TypeError("Network request failed");
      });
      vi.stubGlobal("fetch", unreachable);
      try {
        const first = await registry.get(firstHostId);

        const result = await removeMobileHost({
          hostId: firstHostId,
          registry,
          hub,
          deviceKeyStore,
          entrances,
        });

        expect(result).toEqual({ localCredentialRemoved: true });
        expect(unreachable).not.toHaveBeenCalled();
        expect(await registry.get(firstHostId)).toBeUndefined();
        expect(await storage.getItem("octant.remote.device-keys.v1")).not.toContain(first!.keyId);
        const remaining = await registry.list();
        expect(remaining.kind === "ok" ? remaining.hosts.map((host) => host.hostId) : []).toEqual([
          secondHostId,
        ]);
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it("forgets where the removed host's public entrance is", async () => {
      const { deviceKeyStore, registry, hub, entrances } = await pairTwoHosts();
      const first = await registry.get(firstHostId);
      const second = await registry.get(secondHostId);
      const address = decodeRelayAddress({
        hubMemberId: "11111111-1111-4111-8111-111111111111",
        relayUrl: "wss://hub.example.com/relay/v1",
      });
      for (const host of [first!, second!]) {
        await entrances.rememberAddress(host.origin, address);
      }

      await removeMobileHost({ hostId: firstHostId, registry, hub, deviceKeyStore, entrances });

      expect(await entrances.read(first!.origin)).toBeUndefined();
      expect(await entrances.read(second!.origin)).toEqual({ address });
    });

    it("keeps both hosts removed when two removals are started back to back", async () => {
      const { storage, deviceKeyStore, registry, hub, entrances } = await pairTwoHosts();
      const remove = createMobileHostRemover({ registry, hub, deviceKeyStore, entrances });

      await Promise.all([remove(firstHostId), remove(secondHostId)]);

      expect(await registry.list()).toEqual({ kind: "ok", hosts: [] });
      expect(await storage.getItem("octant.remote.device-keys.v1")).toBeNull();
    });

    it("stops the removed host's session before its key is deleted", async () => {
      const { deviceKeyStore, registry, hub, entrances } = await pairTwoHosts();
      const keyStillStoredAtSync: boolean[] = [];
      const first = await registry.get(firstHostId);
      hub.syncRegistrations.mockImplementation(async () => {
        keyStillStoredAtSync.push((await deviceKeyStore.get(first!.keyId)) !== undefined);
      });

      await removeMobileHost({ hostId: firstHostId, registry, hub, deviceKeyStore, entrances });

      expect(hub.syncRegistrations).toHaveBeenCalledOnce();
      expect(
        hub.syncRegistrations.mock.calls[0]?.[0].map((host: { hostId: string }) => host.hostId),
      ).toEqual([secondHostId]);
      expect(keyStillStoredAtSync).toEqual([true]);
    });

    it("reports a key that could not be deleted after the host has left the list", async () => {
      const { registry, hub, entrances } = await pairTwoHosts();

      const result = await removeMobileHost({
        hostId: firstHostId,
        registry,
        hub,
        entrances,
        deviceKeyStore: {
          remove: async () => {
            throw new Error("secure storage unavailable");
          },
        },
      });

      expect(result).toEqual({ localCredentialRemoved: false });
      expect(await registry.get(firstHostId)).toBeUndefined();
      expect(await registry.get(secondHostId)).toBeDefined();
    });
  });
});
