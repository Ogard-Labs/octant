import { decodeRelayAddress } from "@octant/contracts";
import type { StableHostId } from "@octant/contracts/remote-access";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ListenerTrustRefused, ListenerUnreachable } from "./remoteListenerTrust";
import {
  HOME_FRESH_MS,
  HOME_WAIT_MS,
  RELAY_LOOK_HOME_MS,
  createPairingIdentifier,
  createRelayAdmissionSigner,
  createRelayAwayMemory,
  createRelayFallbackFetch,
  relayRouteFor,
  pairedHostAwayRoute,
  relayRoutesFor,
  withPairedHostAwayRoute,
} from "./pairedHostRelay";
import { parseRelayAdmissionPayload } from "./relayTunnel";

const ORIGIN = "https://laptop.tail1234.ts.net:8443";
const HOST = "22222222-2222-4222-8222-222222222222";
const HUB = "11111111-1111-4111-8111-111111111111";
const ADDRESS = decodeRelayAddress({
  hubMemberId: HUB,
  relayUrl: "wss://hub.example.com/relay/v1",
});
const CHALLENGE = "A".repeat(43);

function fetchOf(answer: () => Promise<Response>) {
  return vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(answer);
}

/** Routes to one host whose private network answers a look the way `direct` answers a request. */
function reaching(input: Omit<Parameters<typeof createRelayFallbackFetch>[0], "lookHome">) {
  return createRelayFallbackFetch({
    ...input,
    lookHome: (signal) => input.direct(`${ORIGIN}/health`, { signal }),
  });
}

describe("reaching a paired host through the hub", () => {
  it("never relays while the device's choice is off, even with an address and no direct path", async () => {
    const direct = fetchOf(() => Promise.reject(new ListenerUnreachable()));
    const relayed = fetchOf(() => Promise.resolve(new Response("relayed")));
    const fetch = reaching({
      direct,
      relayed: () =>
        relayRouteFor({ choice: { enabled: false, address: ADDRESS } }) === undefined
          ? undefined
          : relayed,
    });
    await expect(fetch(`${ORIGIN}/api/remote/hello`)).rejects.toBeInstanceOf(ListenerUnreachable);
    expect(relayed).not.toHaveBeenCalled();
  });

  it("relays only once the direct connection failed before sending anything", async () => {
    const direct = fetchOf(() => Promise.reject(new ListenerUnreachable()));
    const relayed = fetchOf(() => Promise.resolve(new Response("relayed")));
    const fetch = reaching({ direct, relayed: () => relayed });
    expect(await (await fetch(`${ORIGIN}/api/remote/hello`)).text()).toBe("relayed");
    expect(direct).toHaveBeenCalledTimes(1);
  });

  it("uses the direct path while it answers", async () => {
    const direct = fetchOf(() => Promise.resolve(new Response("direct")));
    const relayed = fetchOf(() => Promise.resolve(new Response("relayed")));
    const fetch = reaching({ direct, relayed: () => relayed });
    expect(await (await fetch(`${ORIGIN}/api/remote/hello`)).text()).toBe("direct");
    expect(relayed).not.toHaveBeenCalled();
  });

  it("never relays after a refusal of the host's key", async () => {
    const relayed = fetchOf(() => Promise.resolve(new Response("relayed")));
    const refusal = new ListenerTrustRefused("pin-mismatch");
    const fetch = reaching({
      direct: fetchOf(() => Promise.reject(refusal)),
      relayed: () => relayed,
    });
    await expect(fetch(`${ORIGIN}/api/work/turns`, { method: "POST" })).rejects.toBe(refusal);
    await expect(fetch(`${ORIGIN}/api/remote/hello`)).rejects.toBe(refusal);
    expect(relayed).not.toHaveBeenCalled();
  });

  it("never sends a request again once it may have left, on either way", async () => {
    const relayed = fetchOf(() => Promise.resolve(new Response("relayed")));
    const direct = fetchOf(() => Promise.resolve(new Response("direct")));
    const fetch = reaching({ direct, relayed: () => relayed });
    await fetch(`${ORIGIN}/api/remote/hello`);
    const lost = new TypeError("The listener connection failed.");
    direct.mockImplementationOnce(() => Promise.reject(lost));
    await expect(fetch(`${ORIGIN}/api/work/turns`, { method: "POST" })).rejects.toBe(lost);
    expect(relayed).not.toHaveBeenCalled();

    direct.mockImplementation(() => Promise.reject(new ListenerUnreachable()));
    await fetch(`${ORIGIN}/api/remote/hello`);
    relayed.mockImplementationOnce(() => Promise.reject(lost));
    direct.mockClear();
    await expect(fetch(`${ORIGIN}/api/work/turns`, { method: "POST" })).rejects.toBe(lost);
    expect(direct).not.toHaveBeenCalled();
  });

  describe("away from an address that never answers", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    /** A private network that is silent while `home` is false, as a dead address is. */
    function network() {
      const state = { home: false };
      const direct = vi.fn(
        (_input: RequestInfo | URL, init?: RequestInit) =>
          new Promise<Response>((resolve, reject) => {
            if (state.home) return resolve(new Response("direct"));
            init?.signal?.addEventListener("abort", () =>
              reject(new TypeError("The listener connection failed.")),
            );
          }),
      );
      return { state, direct };
    }
    const sent = (direct: ReturnType<typeof network>["direct"]) =>
      direct.mock.calls.map(([url]) => new URL(String(url)).pathname);

    it("answers a request through the relay at once, however long the device has been away", async () => {
      const { direct } = network();
      const relayed = fetchOf(() => Promise.resolve(new Response("relayed")));
      const away = createRelayAwayMemory();
      away.away = true;
      const fetch = reaching({ direct, relayed: () => relayed, away });
      for (let minute = 0; minute < 5; minute += 1) {
        const started = Date.now();
        const answer = await fetch(`${ORIGIN}/api/work/turns`, { method: "POST" });
        expect(await answer.text()).toBe("relayed");
        expect(Date.now() - started).toBe(0);
        await vi.advanceTimersByTimeAsync(60_000);
      }
      // Only looks went to the silent address, never one of the requests.
      expect(new Set(sent(direct))).toEqual(new Set(["/health"]));
    });

    it("waits a moment, not a whole timeout, when the private network went silent", async () => {
      const { state, direct } = network();
      const relayed = fetchOf(() => Promise.resolve(new Response("relayed")));
      const fetch = reaching({ direct, relayed: () => relayed });
      state.home = true;
      expect(await (await fetch(`${ORIGIN}/api/work`)).text()).toBe("direct");
      state.home = false;
      await vi.advanceTimersByTimeAsync(HOME_FRESH_MS);
      direct.mockClear();
      const answers = Promise.all([
        fetch(`${ORIGIN}/api/work/turns`, { method: "POST" }),
        fetch(`${ORIGIN}/api/work`),
      ]);
      await vi.advanceTimersByTimeAsync(HOME_WAIT_MS);
      for (const answer of await answers) expect(await answer.text()).toBe("relayed");
      expect(sent(direct)).toEqual(["/health"]);
    });

    it("goes back to the private network by itself once it answers", async () => {
      const { state, direct } = network();
      const relayed = fetchOf(() => Promise.resolve(new Response("relayed")));
      const away = createRelayAwayMemory();
      away.away = true;
      const fetch = reaching({ direct, relayed: () => relayed, away });
      await fetch(`${ORIGIN}/api/work`);
      state.home = true;
      await vi.advanceTimersByTimeAsync(RELAY_LOOK_HOME_MS);
      expect(await (await fetch(`${ORIGIN}/api/work`)).text()).toBe("relayed");
      await vi.advanceTimersByTimeAsync(0);
      expect(await (await fetch(`${ORIGIN}/api/work`)).text()).toBe("direct");
    });

    it("goes back at once when the relay is out of reach", async () => {
      const { state, direct } = network();
      state.home = true;
      const relayed = fetchOf(() => Promise.reject(new ListenerUnreachable("relay")));
      const away = createRelayAwayMemory();
      away.away = true;
      away.lookedAt = Date.now();
      const fetch = reaching({ direct, relayed: () => relayed, away });
      expect(await (await fetch(`${ORIGIN}/api/work`)).text()).toBe("direct");
      expect(away.away).toBe(false);
    });

    it("says the relay failed when neither way answers", async () => {
      const { direct } = network();
      const failure = new ListenerUnreachable("relay");
      const away = createRelayAwayMemory();
      away.away = true;
      const fetch = reaching({
        direct,
        relayed: () => fetchOf(() => Promise.reject(failure)),
        away,
      });
      const answer = expect(fetch(`${ORIGIN}/api/work`)).rejects.toBe(failure);
      await vi.advanceTimersByTimeAsync(HOME_WAIT_MS);
      await answer;
    });
  });

  it("names no route without a stored address, and holds the route to the hub the host named", () => {
    const admit = async () => ({ signature: "signature", deviceSpki: "spki" });
    expect(relayRouteFor({ choice: { enabled: true } })).toBeUndefined();
    expect(
      relayRouteFor({
        choice: { enabled: true, address: ADDRESS },
        signer: { targetMemberId: HOST, admit },
      }),
    ).toEqual({
      url: ADDRESS.relayUrl,
      targetMemberId: HOST,
      hubMemberId: HUB,
      admit,
    });
    for (const relayUrl of ["wss://evil/x", "ws://127.0.0.1:8443/relay/v1"]) {
      expect(
        relayRouteFor({
          choice: { enabled: true, address: { ...ADDRESS, relayUrl } },
          signer: { targetMemberId: HOST, admit },
        }),
      ).toBeUndefined();
    }
  });

  it("tries ordered standby relay routes when the primary relay is unreachable, and stops on a pin refusal", async () => {
    const standby = decodeRelayAddress({
      hubMemberId: "33333333-3333-4333-8333-333333333333",
      relayUrl: "wss://standby.example.com/relay/v1",
    });
    const admit = async () => ({ signature: "sig", deviceSpki: "spki" });
    const routes = relayRoutesFor({
      choice: { enabled: true, address: ADDRESS, fallbacks: [ADDRESS, standby] },
      signer: { targetMemberId: HOST, admit },
    });
    expect(routes.map((route) => ("url" in route ? route.url : route.hostId))).toEqual([
      ADDRESS.relayUrl,
      standby.relayUrl,
    ]);

    const direct = fetchOf(() => Promise.reject(new ListenerUnreachable()));
    const primaryRelay = fetchOf(() => Promise.reject(new ListenerUnreachable()));
    const standbyRelay = fetchOf(() => Promise.resolve(new Response("standby-ok")));
    const fetch = reaching({
      direct,
      relayed: () => primaryRelay,
      relayedCandidates: () => [primaryRelay, standbyRelay],
    });
    expect(await (await fetch(`${ORIGIN}/api/remote/hello`)).text()).toBe("standby-ok");
    expect(primaryRelay).toHaveBeenCalledTimes(1);
    expect(standbyRelay).toHaveBeenCalledTimes(1);

    const refusedRelay = fetchOf(() => Promise.reject(new ListenerTrustRefused("pin-mismatch")));
    const neverCalled = fetchOf(() => Promise.resolve(new Response("nope")));
    const strictFetch = reaching({
      direct,
      relayed: () => refusedRelay,
      relayedCandidates: () => [refusedRelay, neverCalled],
    });
    await expect(strictFetch(`${ORIGIN}/api/remote/hello`)).rejects.toBeInstanceOf(
      ListenerTrustRefused,
    );
    expect(neverCalled).not.toHaveBeenCalled();
  });
});

describe("the text a device key signs for the relay", () => {
  it("reads only the exact relay admission text", () => {
    expect(parseRelayAdmissionPayload(`octant/relay/v1|${CHALLENGE}|${HOST}|${HUB}`)).toEqual({
      challenge: CHALLENGE,
      targetMemberId: HOST,
      hubMemberId: HUB,
    });
    for (const refused of [
      `octant/relay/v1|${CHALLENGE}|${HOST}|${HUB}|`,
      `octant/relay/v1|${CHALLENGE}|${HOST}|${HUB}\n`,
      ` octant/relay/v1|${CHALLENGE}|${HOST}|${HUB}`,
      `octant/relay/v2|${CHALLENGE}|${HOST}|${HUB}`,
      `octant/relay/v1|${CHALLENGE.slice(1)}|${HOST}|${HUB}`,
      `octant/relay/v1|${CHALLENGE}|not-a-host|${HUB}`,
      "POST\n/api/remote/auth/session\n…",
      `octant/remote/request/v1|${CHALLENGE}|${HOST}|${HUB}`,
      42,
      undefined,
    ]) {
      expect(parseRelayAdmissionPayload(refused), String(refused)).toBeUndefined();
    }
  });
});

describe("the device key's signer for the relay", () => {
  async function signerFor(hostId: string) {
    const keyPair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
      "sign",
      "verify",
    ]);
    const store = {
      findByOrigin: async (origin: string) =>
        origin === ORIGIN
          ? {
              keyId: "key",
              origin,
              hostId: hostId as StableHostId,
              deviceId: "device",
              credentialGeneration: 1,
              hostKeyFingerprint: "f".repeat(64),
              listenerTrust: { current: { kind: "pinned" as const, pin: "sha256-pin" } },
            }
          : undefined,
      get: async (keyId: string) => (keyId === "key" ? keyPair : undefined),
    };
    return {
      signer: createRelayAdmissionSigner(store),
      identify: createPairingIdentifier(store),
      keyPair,
    };
  }

  it("signs the exact admission text for the host the origin is paired with", async () => {
    const { signer, keyPair } = await signerFor(HOST);
    const payload = `octant/relay/v1|${CHALLENGE}|${HOST}|${HUB}`;
    const answer = await signer({ origin: ORIGIN, payload });
    if (answer === undefined) throw new Error("Nothing was signed.");
    const signature = Uint8Array.from(
      atob(answer.signature.replaceAll("-", "+").replaceAll("_", "/")),
      (character) => character.charCodeAt(0),
    );
    expect(
      await crypto.subtle.verify(
        { name: "ECDSA", hash: "SHA-256" },
        keyPair.publicKey,
        signature,
        new TextEncoder().encode(payload),
      ),
    ).toBe(true);
    expect(answer.deviceSpki).toMatch(/^[A-Za-z0-9_-]{80,}$/);
  });

  it("refuses any other text, another host, or an origin it holds no key for", async () => {
    const { signer } = await signerFor(HOST);
    for (const request of [
      { origin: ORIGIN, payload: "POST\n/api/remote/auth/session\n{}" },
      { origin: ORIGIN, payload: `octant/relay/v1|${CHALLENGE}|${HOST}|${HUB}|extra` },
      { origin: ORIGIN, payload: `octant/relay/v1|${CHALLENGE}|${HUB}|${HUB}` },
      {
        origin: "https://other.tail1234.ts.net:8443",
        payload: `octant/relay/v1|${CHALLENGE}|${HOST}|${HUB}`,
      },
      {
        origin: ORIGIN,
        payload: { toString: () => `octant/relay/v1|${CHALLENGE}|${HOST}|${HUB}` },
      },
    ]) {
      expect(await signer(request), JSON.stringify(request.payload)).toBeUndefined();
    }
  });

  it("signs a host's question through Octant Connect, for that host alone", async () => {
    const { signer } = await signerFor(HOST);
    const question = (hostId: string, address = "https://octant.example.com") =>
      `octant/connect-device/v1|${CHALLENGE}|${hostId}|${address}|${HUB}`;
    expect(await signer({ origin: ORIGIN, payload: question(HOST) })).toMatchObject({
      deviceSpki: expect.stringMatching(/^[A-Za-z0-9_-]{80,}$/),
    });
    expect(await signer({ origin: ORIGIN, payload: question(HUB) })).toBeUndefined();
    expect(await signer({ origin: ORIGIN, payload: `${question(HOST)}|x` })).toBeUndefined();
  });

  it("names a pairing by two public digests", async () => {
    const { identify, keyPair } = await signerFor(HOST);
    const spki = await crypto.subtle.exportKey("spki", keyPair.publicKey);
    const digest = Buffer.from(await crypto.subtle.digest("SHA-256", spki)).toString("hex");
    expect(await identify(ORIGIN)).toEqual({
      identityFingerprint: "f".repeat(64),
      pairingKeyFingerprint: digest,
    });
    expect(await identify("https://other.tail1234.ts.net:8443")).toBeUndefined();
  });
});

describe("the choice of how a device reaches a host when away", () => {
  const admit = async () => ({ signature: "sig", deviceSpki: "spki" });
  const signer = { targetMemberId: HOST, admit };
  const connect = async () => undefined;

  it("holds one way at a time, and remembers the entrance's address through it", () => {
    let choice = withPairedHostAwayRoute({ enabled: false, address: ADDRESS }, "connect");
    expect(pairedHostAwayRoute(choice)).toBe("connect");
    expect(relayRoutesFor({ choice, signer, connect })).toEqual([
      { hostId: HOST, open: connect, admit },
    ]);
    // An app that cannot use Connect goes no other way instead.
    expect(relayRoutesFor({ choice, signer })).toEqual([]);
    choice = withPairedHostAwayRoute(choice, "entrance");
    expect(pairedHostAwayRoute(choice)).toBe("entrance");
    expect(relayRoutesFor({ choice, signer, connect })).toMatchObject([{ url: ADDRESS.relayUrl }]);
    choice = withPairedHostAwayRoute(choice, "direct");
    expect(pairedHostAwayRoute(choice)).toBe("direct");
    expect(relayRoutesFor({ choice, signer, connect })).toEqual([]);
    expect(pairedHostAwayRoute(undefined)).toBe("direct");
  });
});
