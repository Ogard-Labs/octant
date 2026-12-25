import { describe, expect, it, vi } from "vitest";
import {
  KeptComputerConnections,
  type ListenerConnection,
  ListenerTrustRefused,
  ListenerUnreachable,
  createInMemoryDeviceKeyStore,
  type PairedHostEntrance,
  type ListenerOriginTrust,
  type PinnedListenerTransportPort,
  type RemoteDeviceKeyStore,
} from "@octant/client-runtime";
import { decodeStableHostId } from "@octant/contracts/remote-access";
import { decodeRelayAddress } from "@octant/contracts";
import {
  createMobileListenerFetch,
  createMobileReachMemory,
  type MobileReachMemory,
  type RelayedListenerTransportPort,
} from "./mobileListenerFetch";

const PINNED_ORIGIN = "https://100.101.102.103:8443";
const PIN = `sha256-${Buffer.alloc(32, 1).toString("base64url")}`;

function storeWith(trusts: Record<string, ListenerOriginTrust>): RemoteDeviceKeyStore {
  const store = createInMemoryDeviceKeyStore();
  return {
    ...store,
    findByOrigin: async (origin) => {
      const trust = trusts[origin];
      if (trust === undefined) return undefined;
      return {
        keyId: "key",
        origin,
        hostId: decodeStableHostId("11111111-1111-4111-8111-111111111111"),
        deviceId: "device",
        credentialGeneration: 1,
        hostKeyFingerprint: "f".repeat(64),
        listenerTrust: trust,
      };
    },
  };
}

function setup(store: RemoteDeviceKeyStore, available = true) {
  const pinnedFetch = vi.fn(async () => new Response("pinned"));
  const pinnedTransport = vi.fn<PinnedListenerTransportPort>(() =>
    available ? { status: "available", fetch: pinnedFetch } : { status: "unavailable" },
  );
  const platformFetch = vi.fn(async () => new Response("platform"));
  const fetch = createMobileListenerFetch({
    deviceKeyStore: store,
    pinnedTransport,
    platformFetch,
  });
  return { fetch, pinnedFetch, pinnedTransport, platformFetch };
}

describe("the phone reaching a computer on another of its addresses", () => {
  const LAN = "https://192.168.1.20:8443";
  const trust: ListenerOriginTrust = { current: { kind: "pinned", pin: PIN } };

  function phoneWithRoutes() {
    const dialled: Array<string> = [];
    const pinnedTransport = vi.fn<PinnedListenerTransportPort>(({ origin }) => ({
      status: "available",
      fetch: async (input) => {
        dialled.push(String(input));
        if (origin === PINNED_ORIGIN) throw new ListenerUnreachable("reach");
        return new Response(origin);
      },
    }));
    const fetch = createMobileListenerFetch({
      deviceKeyStore: storeWith({ [PINNED_ORIGIN]: trust }),
      pinnedTransport,
      platformFetch: vi.fn(async () => new Response("platform")),
      routesFor: async (origin) =>
        origin === PINNED_ORIGIN || origin === LAN
          ? { primary: PINNED_ORIGIN, routes: [PINNED_ORIGIN, LAN] }
          : undefined,
    });
    return { fetch, dialled, pinnedTransport };
  }

  it("reaches the computer on its second address when the paired one does not answer", async () => {
    const phone = phoneWithRoutes();
    const response = await phone.fetch(`${PINNED_ORIGIN}/api/remote/hello`);
    await expect(response.text()).resolves.toBe(LAN);
    expect(phone.dialled).toEqual([`${PINNED_ORIGIN}/api/remote/hello`, `${LAN}/api/remote/hello`]);
    // Every route is held to the one pin the pairing recorded.
    for (const [call] of phone.pinnedTransport.mock.calls) expect(call.trust).toBe(trust);
  });

  it("sends a request on another of the computer's addresses to that address alone", async () => {
    const phone = phoneWithRoutes();
    const response = await phone.fetch(`${LAN}/api/chat/threads`);
    await expect(response.text()).resolves.toBe(LAN);
    expect(phone.dialled).toEqual([`${LAN}/api/chat/threads`]);
  });
});

describe("the phone's session fetch", () => {
  it("persists only the listener trust and refuses a late response after the device key is forgotten", async () => {
    const store = createInMemoryDeviceKeyStore();
    const hostId = decodeStableHostId("11111111-1111-4111-8111-111111111111");
    const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
      "sign",
      "verify",
    ]);
    const keyId = await store.set(pair, { origin: PINNED_ORIGIN, hostId });
    const previous: ListenerOriginTrust = { current: { kind: "pinned", pin: PIN } };
    const next: ListenerOriginTrust = {
      ...previous,
      staged: {
        trust: { kind: "pinned", pin: `sha256-${"B".repeat(43)}` },
        until: "2026-11-14T10:00:00.000Z",
      },
    };
    await store.updateMetadata(keyId, {
      deviceId: "device",
      credentialGeneration: 1,
      hostKeyFingerprint: "f".repeat(64),
      listenerTrust: previous,
    });
    const phone = setup(store);
    await phone.fetch(`${PINNED_ORIGIN}/api/remote/hello`);
    const call = phone.pinnedTransport.mock.calls[0]?.[0];
    if (call?.onTrust === undefined) throw new Error("expected trust persistence");
    await store.updateMetadata(keyId, {
      deviceId: "device",
      credentialGeneration: 2,
      hostKeyFingerprint: "f".repeat(64),
      listenerTrust: previous,
    });
    await call.onTrust(previous, next);
    expect(await store.findByOrigin(PINNED_ORIGIN)).toMatchObject({
      credentialGeneration: 2,
      listenerTrust: next,
    });
    await store.remove(keyId);
    await expect(call.onTrust(previous, next)).rejects.toThrow("pairing changed");
    expect(await store.findByOrigin(PINNED_ORIGIN)).toBeUndefined();
    expect(phone.platformFetch).not.toHaveBeenCalled();
  });
  it("reaches a pinned host only through the pinned transport, held to its recorded trust", async () => {
    const trust: ListenerOriginTrust = { current: { kind: "pinned", pin: PIN } };
    const phone = setup(storeWith({ [PINNED_ORIGIN]: trust }));

    const response = await phone.fetch(`${PINNED_ORIGIN}/api/remote/session`, { method: "POST" });

    await expect(response.text()).resolves.toBe("pinned");
    expect(phone.pinnedTransport).toHaveBeenCalledWith(
      expect.objectContaining({
        origin: PINNED_ORIGIN,
        trust,
        hostId: "11111111-1111-4111-8111-111111111111",
        onTrust: expect.any(Function),
      }),
    );
    expect(phone.platformFetch).not.toHaveBeenCalled();
  });

  it("refuses a pinned host rather than use the platform fetch when no pinned transport exists", async () => {
    const phone = setup(
      storeWith({ [PINNED_ORIGIN]: { current: { kind: "pinned", pin: PIN } } }),
      false,
    );

    await expect(phone.fetch(`${PINNED_ORIGIN}/api/remote/session`)).rejects.toThrow(
      "can't check that computer's own certificate",
    );
    expect(phone.platformFetch).not.toHaveBeenCalled();
  });

  it("refuses when the pairing record cannot be read, rather than fall back", async () => {
    const store: RemoteDeviceKeyStore = {
      ...createInMemoryDeviceKeyStore(),
      findByOrigin: async () => {
        throw new Error("secure storage locked");
      },
    };
    const phone = setup(store);

    await expect(phone.fetch(`${PINNED_ORIGIN}/api/remote/session`)).rejects.toThrow(
      "secure storage locked",
    );
    expect(phone.platformFetch).not.toHaveBeenCalled();
    expect(phone.pinnedFetch).not.toHaveBeenCalled();
  });

  it("uses the platform fetch for a host paired with a certificate the platform trusts", async () => {
    const origin = "https://studio.tail1234.ts.net";
    const phone = setup(storeWith({ [origin]: { current: { kind: "platform" } } }));

    await phone.fetch(`${origin}/api/remote/session`);

    expect(phone.platformFetch).toHaveBeenCalledTimes(1);
    expect(phone.pinnedTransport).not.toHaveBeenCalled();
  });

  describe("through a relay when away", () => {
    const ADDRESS = decodeRelayAddress({
      hubMemberId: "22222222-2222-4222-8222-222222222222",
      relayUrl: "wss://hub.example.com/relay/v1",
    });
    const pinned = { [PINNED_ORIGIN]: { current: { kind: "pinned", pin: PIN } } } as const;

    function away(
      entrance: PairedHostEntrance | undefined,
      failure: Error = new ListenerUnreachable(),
      signedIn = false,
      reach?: MobileReachMemory,
    ) {
      let signIn = signedIn ? "ada" : undefined;
      const connections = new KeptComputerConnections<ListenerConnection>();
      const relayedFetch = vi.fn(async () => new Response("relayed"));
      const relayTransport = vi.fn<RelayedListenerTransportPort>(() => ({
        status: "available",
        fetch: relayedFetch,
      }));
      const directFetch = vi.fn(async (_input: RequestInfo | URL): Promise<Response> => {
        throw failure;
      });
      const connect = {
        signedInAs: vi.fn(async () => signIn),
        open: vi.fn(async () => ({ address: "https://connect.example.com", hello: "signed" })),
      };
      let known = entrance;
      const fetch = createMobileListenerFetch({
        deviceKeyStore: storeWith(pinned),
        pinnedTransport: () => ({ status: "available", fetch: directFetch }),
        platformFetch: vi.fn(async () => new Response("platform")),
        relay: {
          entranceFor: async () => known,
          transport: relayTransport,
          connections,
          admit: async () => ({ signature: "s", deviceSpki: "k" }),
          connect,
        },
        reach,
      });
      const learn = (next: PairedHostEntrance) => {
        known = next;
      };
      const signInAs = (next: string | undefined) => {
        signIn = next;
      };
      return { fetch, directFetch, relayedFetch, relayTransport, connect, learn, signInAs };
    }

    it("shares the connections it keeps through Connect, and keeps none at an entrance", async () => {
      const phone = away({ address: ADDRESS }, undefined, true);
      const hello = `${PINNED_ORIGIN}/api/remote/hello`;
      const keptOf = async () => {
        phone.relayTransport.mockClear();
        await phone.fetch(hello);
        return phone.relayTransport.mock.calls.map(([{ kept }]) => kept);
      };

      const [connect, entrance] = await keptOf();
      expect(connect).toBeDefined();
      expect(entrance).toBeUndefined();
      expect((await keptOf())[0]).toBe(connect);

      // Another sign-in shares nothing with the last one.
      phone.signInAs("grace");
      const [afterwards] = await keptOf();
      expect(afterwards).toBeDefined();
      expect(afterwards).not.toBe(connect);
    });

    /** What was asked of the computer's own address, looks included. */
    const dialledHome = (phone: ReturnType<typeof away>) =>
      phone.directFetch.mock.calls.map(([url]) => new URL(String(url)).pathname);

    it("goes to the relay first for the next request, without dialing home again", async () => {
      const phone = away({ address: ADDRESS });
      await phone.fetch(`${PINNED_ORIGIN}/api/remote/hello`);
      await phone.fetch(`${PINNED_ORIGIN}/api/remote/hello`);
      expect(dialledHome(phone)).toEqual(["/api/remote/hello", "/health"]);
      expect(phone.relayedFetch).toHaveBeenCalledTimes(2);
    });

    it("goes to the relay first after a lock and an unlock too", async () => {
      const hello = `${PINNED_ORIGIN}/api/remote/hello`;
      const reach = createMobileReachMemory();
      await away(undefined, undefined, true, reach).fetch(hello);

      const unlocked = away(undefined, undefined, true, reach);
      expect(await (await unlocked.fetch(hello)).text()).toBe("relayed");
      expect(dialledHome(unlocked)).toEqual(["/health"]);

      // Signed out meanwhile, nothing may relay it: the computer's own address is tried.
      const signedOut = away(undefined, undefined, false, reach);
      await expect(signedOut.fetch(hello)).rejects.toThrow();
      expect(signedOut.directFetch).toHaveBeenCalledTimes(1);
      expect(signedOut.relayedFetch).not.toHaveBeenCalled();
    });

    it("goes home at once after an unlock there, though Connect no longer answers", async () => {
      const hello = `${PINNED_ORIGIN}/api/remote/hello`;
      const reach = createMobileReachMemory();
      await away(undefined, undefined, true, reach).fetch(hello);

      const unlocked = away(undefined, undefined, true, reach);
      unlocked.relayedFetch.mockImplementation(() => new Promise(() => undefined));
      unlocked.directFetch.mockImplementation(async () => new Response("home"));
      expect(await (await unlocked.fetch(hello)).text()).toBe("home");
      expect(dialledHome(unlocked)).toEqual(["/health", "/api/remote/hello"]);
    });

    it("dials home first again once the entrance's address changes", async () => {
      const phone = away({ address: ADDRESS });
      await phone.fetch(`${PINNED_ORIGIN}/api/remote/hello`);
      phone.learn({ address: { ...ADDRESS, relayUrl: "wss://other.example.com/relay/v1" } });
      await phone.fetch(`${PINNED_ORIGIN}/api/remote/hello`);
      expect(phone.directFetch).toHaveBeenCalledTimes(2);
    });

    it("relays nowhere while signed out, with no entrance known", async () => {
      const phone = away(undefined);
      await expect(phone.fetch(`${PINNED_ORIGIN}/api/remote/hello`)).rejects.toThrow();
      expect(phone.relayTransport).not.toHaveBeenCalled();
    });

    it("relays to the computer's own host id once home is out of reach", async () => {
      const phone = away({ address: ADDRESS });
      expect(await (await phone.fetch(`${PINNED_ORIGIN}/api/remote/hello`)).text()).toBe("relayed");
      expect(phone.relayTransport).toHaveBeenCalledWith(
        expect.objectContaining({
          origin: PINNED_ORIGIN,
          trust: pinned[PINNED_ORIGIN],
          route: expect.objectContaining({
            url: ADDRESS.relayUrl,
            targetMemberId: "11111111-1111-4111-8111-111111111111",
            hubMemberId: String(ADDRESS.hubMemberId),
          }),
        }),
      );
    });

    it("goes through Octant Connect first while signed in, though it knows an entrance too", async () => {
      const phone = away({ address: ADDRESS }, undefined, true);
      expect(await (await phone.fetch(`${PINNED_ORIGIN}/api/remote/hello`)).text()).toBe("relayed");
      expect(phone.relayedFetch).toHaveBeenCalledTimes(1);
      expect(phone.relayTransport).toHaveBeenCalledTimes(2);
      const route = phone.relayTransport.mock.calls[0]?.[0].route;
      if (route === undefined || !("open" in route)) throw new Error("Not a Connect route.");
      expect(route.hostId).toBe("11111111-1111-4111-8111-111111111111");
      expect(phone.connect.open).not.toHaveBeenCalled();
      await route.open();
      expect(phone.connect.open).toHaveBeenCalledWith(PINNED_ORIGIN, route.hostId);
    });

    it("never relays after the computer's key was refused", async () => {
      const phone = away({ address: ADDRESS }, new ListenerTrustRefused("pin-mismatch"), true);
      await expect(phone.fetch(`${PINNED_ORIGIN}/api/remote/hello`)).rejects.toBeInstanceOf(
        ListenerTrustRefused,
      );
      expect(phone.relayTransport).not.toHaveBeenCalled();
    });
  });
});
