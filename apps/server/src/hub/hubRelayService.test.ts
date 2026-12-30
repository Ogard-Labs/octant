import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { decodeRelayAddress, relayAdmissionPayload } from "@octant/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HubState, type HubStatePort } from "./hubStateStore";
import { Schema } from "effect";

const decodeHubState = Schema.decodeUnknownSync(HubState);
import { HubRelayService, hubRelayAddress, type RelayTunnelEnd } from "./hubRelayService";
import { startPublicEntrance } from "./publicEntrance";
import { WebSocketEndpoint, type WebSocketLivenessOptions } from "../webSocketRelay";

const HUB = "22222222-2222-4222-8222-222222222222";
const HOST = "11111111-1111-4111-8111-111111111111";
const window = { kind: "local-window" } as const;
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function memoryState(): HubStatePort {
  let state: HubState = {};
  return { load: () => state, save: (next) => void (state = next) };
}

function deviceKey() {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const der = publicKey.export({ format: "der", type: "spki" });
  return {
    spki: der.toString("base64url"),
    fingerprint: createHash("sha256").update(der).digest("hex"),
    sign: (payload: string) =>
      sign("sha256", Buffer.from(payload), { key: privateKey, dsaEncoding: "ieee-p1363" }).toString(
        "base64url",
      ),
  };
}

async function relay(maxTunnels: number, liveness?: WebSocketLivenessOptions) {
  const pending: Array<(end: RelayTunnelEnd | undefined) => void> = [];
  const service = new HubRelayService({
    state: memoryState(),
    serving: () => true,
    hubMemberId: () => HUB,
    openTunnel: () => new Promise((resolve) => pending.push(resolve)),
    record: () => undefined,
    maxTunnels,
    ...(liveness === undefined ? {} : { liveness }),
  });
  service.setEnabled(true, window);
  const entrance = await startPublicEntrance({
    port: 0,
    role: () => "serve",
    handlers: () => {
      const handler = service.handler();
      return handler === undefined ? {} : { relay: handler };
    },
  });
  cleanups.push(async () => {
    for (const resolve of pending) resolve(undefined);
    service.closeAll();
    await entrance.close();
  });
  return { service, url: `ws://127.0.0.1:${entrance.port}/relay/v1`, pending };
}

/** Opens a relay, answers the challenge, and reports how the hub ended it. */
function connect(
  url: string,
  key: ReturnType<typeof deviceKey>,
  signedFor: { readonly target?: string; readonly hub?: string } = {},
): Promise<{ readonly closeCode: number | undefined; readonly socket: WebSocket }> {
  return new Promise((resolve) => {
    const socket = new WebSocket(url);
    let answered = false;
    socket.addEventListener("message", (event: MessageEvent) => {
      // Only the first text is the challenge; the relay says when it opened after it.
      if (answered || typeof event.data !== "string") return;
      answered = true;
      const challenge = JSON.parse(event.data) as { challenge: string; hubMemberId: string };
      socket.send(
        JSON.stringify({
          targetMemberId: HOST,
          deviceSpki: key.spki,
          signature: key.sign(
            relayAdmissionPayload({
              challenge: challenge.challenge,
              targetMemberId: signedFor.target ?? HOST,
              hubMemberId: signedFor.hub ?? challenge.hubMemberId,
            }),
          ),
        }),
      );
      setTimeout(() => resolve({ closeCode: undefined, socket }), 200);
    });
    socket.addEventListener("close", (event) => resolve({ closeCode: event.code, socket }));
    socket.addEventListener("error", () => resolve({ closeCode: -1, socket }));
  });
}

describe("the hub's device relay", () => {
  it("admits a listed key and refuses a key with a forged signature", async () => {
    const { service, url, pending } = await relay(32);
    const key = deviceKey();
    service.receiveDevices(HOST, { fingerprints: [key.fingerprint] });
    const admitted = await connect(url, key);
    expect(admitted.closeCode).toBeUndefined();
    expect(pending).toHaveLength(1);
    admitted.socket.close();

    const forged = { ...deviceKey(), spki: key.spki };
    const refused = await connect(url, forged);
    expect(refused.closeCode).toBe(4401);
  });

  it("watches both ends of a carried tunnel, so one that went silent is not held open", async () => {
    const watched = vi.spyOn(WebSocketEndpoint.prototype, "enableLiveness");
    const liveness = { pingIntervalMs: 1_000, pongTimeoutMs: 500 };
    const { service, url, pending } = await relay(32, liveness);
    const key = deviceKey();
    service.receiveDevices(HOST, { fingerprints: [key.fingerprint] });
    const admitted = await connect(url, key);
    expect(watched).not.toHaveBeenCalled();
    const farEnd = vi.fn();
    pending[0]?.({
      endpoint: { start: () => {}, send: () => {}, close: () => {}, enableLiveness: farEnd },
      head: Buffer.alloc(0),
    });
    await vi.waitFor(() => expect(watched).toHaveBeenCalledExactlyOnceWith(liveness));
    expect(farEnd).toHaveBeenCalledExactlyOnceWith(liveness);
    admitted.socket.close();
    watched.mockRestore();
  });

  it("holds at most the tunnel cap open at once", async () => {
    const { service, url } = await relay(1);
    const first = deviceKey();
    const second = deviceKey();
    service.receiveDevices(HOST, { fingerprints: [first.fingerprint, second.fingerprint] });
    const open = await connect(url, first);
    expect(open.closeCode).toBeUndefined();
    expect(service.status().tunnels).toBe(1);
    const turnedAway = await connect(url, second);
    expect(turnedAway.closeCode).not.toBeUndefined();
    expect(service.status().tunnels).toBe(1);
    open.socket.close();
  });

  it("refuses an admission signed for another host or another hub", async () => {
    const { service, url } = await relay(32);
    const key = deviceKey();
    service.receiveDevices(HOST, { fingerprints: [key.fingerprint] });
    const otherHost = await connect(url, key, { target: "33333333-3333-4333-8333-333333333333" });
    expect(otherHost.closeCode).toBe(4401);
    const otherHub = await connect(url, key, { hub: "44444444-4444-4444-8444-444444444444" });
    expect(otherHub.closeCode).toBe(4401);
  });

  it("withdrawing a device's key ends its open relay", async () => {
    const { service, url } = await relay(32);
    const key = deviceKey();
    service.receiveDevices(HOST, { fingerprints: [key.fingerprint] });
    const open = await connect(url, key);
    expect(open.closeCode).toBeUndefined();
    const closed = new Promise<number>((resolve) =>
      open.socket.addEventListener("close", (event) => resolve(event.code)),
    );
    service.receiveDevices(HOST, { fingerprints: [] });
    expect(await closed).toBe(1001);
    expect(service.status().tunnels).toBe(0);
  });

  it("saves and journals a host's device list only when it changes", () => {
    let state: HubState = {};
    let saves = 0;
    const journaled: string[] = [];
    const service = new HubRelayService({
      state: {
        load: () => state,
        save: (next) => {
          saves += 1;
          state = next;
        },
      },
      serving: () => true,
      hubMemberId: () => HUB,
      openTunnel: async () => undefined,
      record: (change) => journaled.push(change.change),
    });
    const first = deviceKey().fingerprint;
    const second = deviceKey().fingerprint;
    // A host with no devices that the hub holds nothing for changes nothing.
    service.receiveDevices(HOST, { fingerprints: [] });
    expect([saves, journaled.length]).toEqual([0, 0]);
    service.receiveDevices(HOST, { fingerprints: [first, second] });
    expect([saves, journaled.length]).toEqual([1, 1]);
    // The periodic resend of the same keys, in any order.
    expect(service.receiveDevices(HOST, { fingerprints: [second, first] })).toEqual({
      status: "recorded",
      count: 2,
    });
    expect([saves, journaled.length]).toEqual([1, 1]);
    service.receiveDevices(HOST, { fingerprints: [first] });
    service.receiveDevices(HOST, { fingerprints: [] });
    expect([saves, journaled.length]).toEqual([3, 3]);
    expect(service.status().hosts).toBe(0);
  });

  it("closes every relay when its switch goes off", async () => {
    const { service, url } = await relay(32);
    const key = deviceKey();
    service.receiveDevices(HOST, { fingerprints: [key.fingerprint] });
    const open = await connect(url, key);
    const closed = new Promise<number>((resolve) =>
      open.socket.addEventListener("close", (event) => resolve(event.code)),
    );
    service.setEnabled(false, window);
    expect(await closed).toBe(1001);
    expect(service.status().tunnels).toBe(0);
    expect(service.handler()).toBeUndefined();
  });

  it("caps pending admitting sockets against maxTunnels and closes oversized admission frames with 1009", async () => {
    const { url } = await relay(1);
    // Hold one unauthenticated WebSocket open in the admitting phase without answering.
    const first = new WebSocket(url);
    await new Promise<void>((resolve, reject) => {
      first.addEventListener("open", () => resolve(), { once: true });
      first.addEventListener("error", () => reject(new Error("first failed")), { once: true });
    });
    // A second unauthenticated WebSocket is refused at upgrade before admission.
    const secondRefused = await new Promise<boolean>((resolve) => {
      const second = new WebSocket(url);
      second.addEventListener("open", () => {
        second.close();
        resolve(false);
      });
      second.addEventListener("error", () => resolve(true));
      second.addEventListener("close", () => resolve(true));
    });
    expect(secondRefused).toBe(true);

    // Sending a frame larger than the 4 KiB admission cap closes with 1009.
    const oversizedCode = new Promise<number>((resolve) =>
      first.addEventListener("close", (event) => resolve(event.code), { once: true }),
    );
    first.send("x".repeat(8 * 1024));
    expect(await oversizedCode).toBe(1009);
  });

  it("releases tunnel slots and avoids unhandled rejections when admission throws unexpectedly", async () => {
    const key = deviceKey();
    const state = memoryState();
    let failRead = false;
    const service = new HubRelayService({
      state: {
        load: () => {
          if (failRead) throw new Error("unreadable state");
          return state.load();
        },
        save: state.save,
      },
      serving: () => true,
      hubMemberId: () => HUB,
      openTunnel: async () => undefined,
      record: () => undefined,
      maxTunnels: 1,
    });
    service.setEnabled(true, window);
    service.receiveDevices(HOST, { fingerprints: [key.fingerprint] });
    const entrance = await startPublicEntrance({
      port: 0,
      role: () => "serve",
      handlers: () => {
        const handler = service.handler();
        // What it holds cannot be read once the device is answering the challenge.
        failRead = true;
        return handler === undefined ? {} : { relay: handler };
      },
    });
    cleanups.push(async () => {
      service.closeAll();
      await entrance.close();
    });
    const result = await connect(`ws://127.0.0.1:${entrance.port}/relay/v1`, key);
    expect(result.closeCode).toBe(4503);
    failRead = false;
    expect(service.status().tunnels).toBe(0);
  });
});

describe("the relay address this computer tells its devices", () => {
  const TAILNET_NAME = "mac-mini.tail1234.ts.net";
  /** This computer, with its relay and entrance as given. */
  function relayState(
    entrance: Omit<NonNullable<HubState["publicEntrance"]>, "localHostId"> | undefined,
    relayOn = true,
  ): HubState {
    return decodeHubState({
      relayHub: { enabled: relayOn, hosts: [] },
      ...(entrance === undefined ? {} : { publicEntrance: { ...entrance, localHostId: HUB } }),
    });
  }

  it("names its Funnel front on its own tailnet name and port", () => {
    expect(
      hubRelayAddress(relayState({ enabled: true, funnel: { port: 443 } }), HUB, TAILNET_NAME),
    ).toEqual({
      hubMemberId: HUB,
      relayUrl: "wss://mac-mini.tail1234.ts.net/relay/v1",
    });
    expect(
      hubRelayAddress(relayState({ enabled: true, funnel: { port: 10000 } }), HUB, TAILNET_NAME)
        ?.relayUrl,
    ).toBe("wss://mac-mini.tail1234.ts.net:10000/relay/v1");
  });

  it("names no Funnel front until its tailnet name is known", () => {
    const state = relayState({ enabled: true, funnel: { port: 8443 } });
    expect(hubRelayAddress(state, HUB)).toBeUndefined();
    expect(hubRelayAddress(state, HUB, "mac-mini.example.com")).toBeUndefined();
  });

  it("names its Funnel front when its private listener is bound to an IP address only", () => {
    // The name is the tailnet's own, whatever address the listener has.
    const state = relayState({ enabled: true, funnel: { port: 8443 } });
    expect(hubRelayAddress(state, HUB)).toBeUndefined();
    expect(hubRelayAddress(state, HUB, TAILNET_NAME)?.relayUrl).toBe(
      "wss://mac-mini.tail1234.ts.net:8443/relay/v1",
    );
  });

  it("names no address for an entrance another computer turned on", () => {
    expect(
      hubRelayAddress(relayState({ enabled: true, funnel: { port: 443 } }), HOST, TAILNET_NAME),
    ).toBeUndefined();
  });

  it("names the address the person typed for their own front over Funnel", () => {
    expect(
      hubRelayAddress(
        relayState({
          enabled: true,
          funnel: { port: 443 },
          ownFrontOrigin: "https://octant.example.com",
        }),
        HUB,
        TAILNET_NAME,
      )?.relayUrl,
    ).toBe("wss://octant.example.com/relay/v1");
  });

  it("names none while the relay or the entrance is off, or no public address is known", () => {
    for (const state of [
      relayState({ enabled: true, funnel: { port: 443 } }, false),
      relayState({ enabled: false, funnel: { port: 443 } }),
      relayState({ enabled: true }),
      relayState(undefined),
    ]) {
      expect(hubRelayAddress(state, HUB, TAILNET_NAME)).toBeUndefined();
    }
  });

  it("tells a host its relay address in the answer to the host's device list", () => {
    let state: HubState = {};
    const address = decodeRelayAddress({
      hubMemberId: HUB,
      relayUrl: "wss://octant.example.com/relay/v1",
    });
    const service = new HubRelayService({
      state: { load: () => state, save: (next) => void (state = next) },
      serving: () => true,
      hubMemberId: () => HUB,
      openTunnel: async () => undefined,
      record: () => undefined,
      address: () => address,
    });
    expect(service.receiveDevices(HOST, { fingerprints: [] })).toEqual({
      status: "recorded",
      count: 0,
      relay: address,
    });
  });
});
