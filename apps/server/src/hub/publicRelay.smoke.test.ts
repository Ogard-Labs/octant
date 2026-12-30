// A computer in this process, the real remote gateway behind a real TLS
// listener, and a device that paired with it. Its person turns the public
// entrance and the device relay on and lets the device through. The device then
// reaches the computer through its own entrance, running its own pinned TLS
// inside, while a proxy in front of the entrance records every byte the entrance
// and its front could see.

import { execFileSync, spawn } from "node:child_process";
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { release, tmpdir } from "node:os";
import { join as joinPath, resolve } from "node:path";
import { createInterface } from "node:readline";
import { Duplex } from "node:stream";
import { fileURLToPath } from "node:url";
import { request as httpRequest } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { HOST_HELLO_CLIENT_NONCE_PARAMETER } from "@octant/contracts/remote-access";
import { decodeEventActor } from "@octant/contracts";
import {
  createRelayedListenerFetch,
  testOnlyListenerTls,
} from "@octant/client-runtime/remote-listener-tls-node";
import {
  KeptListenerConnections,
  type ListenerConnection,
  ListenerTrustRefused,
  ListenerUnreachable,
  createExchangeListenerFetch,
  createRelayFallbackFetch,
  createRelayedExchangePort,
  createRemoteConnection,
  type PinnedTlsStreamEvent,
  type PinnedTlsStreamPort,
  parseRelayAdmissionPayload,
  relayAddressFromResponse,
  relayRoutesFor,
  type PairedHostEntrance,
} from "@octant/client-runtime";
import { decodeRelayAddress, type RelayAddress } from "@octant/contracts";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { HubTestNetwork, startHubTestHost } from "./hubHost.test-support";
import { startPublicEntrance, type PublicEntrance } from "./publicEntrance";
import { recordingFront } from "./recordingFront.test-support";
import {
  PRIVATE_LISTENER_TEST_CERT,
  PRIVATE_LISTENER_TEST_KEY,
} from "../privateListener.test-certs";
import { X509Certificate } from "node:crypto";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const window = { kind: "local-window" } as const;
const person = decodeEventActor({
  kind: "local-user",
  actorId: "77777777-7777-4777-8777-777777777777",
});
/** A device key as a paired phone holds one. */
function deviceKey() {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const der = publicKey.export({ format: "der", type: "spki" });
  return {
    pem: String(publicKey.export({ format: "pem", type: "spki" })).trim(),
    spki: der.toString("base64url"),
    fingerprint: createHash("sha256").update(der).digest("hex"),
    sign: (payload: string) =>
      sign("sha256", Buffer.from(payload), { key: privateKey, dsaEncoding: "ieee-p1363" }).toString(
        "base64url",
      ),
  };
}

async function setUp(options: { readonly relay?: boolean } = {}) {
  const network = new HubTestNetwork();
  // What the computer names as its relay: its entrance through the recording
  // front, known once both are listening.
  let relayAddress: RelayAddress | undefined;
  const productMarker = randomBytes(24).toString("base64url");
  const productDispatches: Array<{ readonly path: string; readonly deviceId: string }> = [];
  const laptop = await startHubTestHost({
    name: "Laptop",
    address: "100.101.104.2",
    relayAddress: () => relayAddress,
    network,
    cleanups,
    useNodeServe: true,
    productDispatch: async (handoff) => {
      const path = new URL(handoff.request.url).pathname;
      if (handoff.request.method === "GET" && path === "/api/projects") {
        productDispatches.push({ path, deviceId: String(handoff.principal.deviceId) });
        return Response.json({
          projects: [{ id: "proj-relayed-1", name: "Relayed Project" }],
          deviceId: String(handoff.principal.deviceId),
          marker: productMarker,
        });
      }
      return undefined;
    },
  });
  laptop.state.save({
    ...laptop.state.load(),
    publicEntrance: { enabled: true, localHostId: laptop.hostId },
  });
  if (options.relay !== false) laptop.relayHub.setEnabled(true, window);

  const device = deviceKey();
  const registered = laptop.gateway.admitIntroducedDevice({
    devicePublicKey: device.pem,
    deviceLabel: "Phone",
    origin: laptop.origin,
    sourceClass: "tailscale",
  });
  const deviceId = String(registered.deviceId);
  await laptop.spokeRelay.allow(deviceId, true, window);

  let paused = false;
  const entrance: PublicEntrance = await startPublicEntrance({
    port: 0,
    role: () => (paused ? "closed" : "serve"),
    handlers: () => {
      const relay = laptop.relayHub.handler();
      return relay === undefined ? {} : { relay };
    },
  });
  cleanups.push(() => entrance.close());
  const front = await recordingFront(() => entrance.port, cleanups);
  const pin = laptop.listener.tlsPin;
  if (pin === null) throw new Error("The computer has no pinned certificate.");
  relayAddress = decodeRelayAddress({
    hubMemberId: laptop.hostId,
    relayUrl: `wss://127.0.0.1:${front.port}/relay/v1`,
  });
  await laptop.spokeRelay.publish();

  const relayedFetch = (input: { readonly key?: typeof device; readonly pin?: string } = {}) =>
    createRelayedListenerFetch({
      origin: laptop.origin,
      trust: { current: { kind: "pinned", pin: input.pin ?? pin } },
      relay: {
        url: `ws://127.0.0.1:${front.port}/relay/v1`,
        targetMemberId: laptop.hostId,
        admit: async (payload) => ({
          signature: (input.key ?? device).sign(payload),
          deviceSpki: (input.key ?? device).spki,
        }),
        timeoutMs: 5_000,
      },
    });
  return {
    laptop,
    device,
    registered,
    network,
    pin,
    relayAddress,
    deviceId,
    entrance,
    front,
    relayedFetch,
    productMarker,
    productDispatches,
    pauseEntrance: (value: boolean) => {
      paused = value;
      if (value) laptop.relayHub.closeAll();
    },
  };
}

/** A raw upgrade to the relay route, for the answers a device never gets past. */
function upgradeStatus(port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const request = httpRequest({
      host: "127.0.0.1",
      port,
      path: "/relay/v1",
      headers: {
        connection: "Upgrade",
        upgrade: "websocket",
        "sec-websocket-key": randomBytes(16).toString("base64"),
        "sec-websocket-version": "13",
      },
    });
    request.on("upgrade", (response, socket) => {
      socket.destroy();
      resolve(response.statusCode ?? 0);
    });
    request.on("response", (response) => {
      response.resume();
      resolve(response.statusCode ?? 0);
    });
    request.on("error", reject);
    request.end();
  });
}

describe("your own devices through the public entrance", () => {
  it("relays a listed device and stops when withdrawn", async () => {
    const { laptop, deviceId, relayedFetch, relayAddress } = await setUp();
    expect(laptop.spokeRelay.relayAddressFor(deviceId)).toMatchObject({
      status: "available",
      relayUrl: relayAddress.relayUrl,
    });
    const url = new URL("/api/remote/hello", laptop.origin);
    url.searchParams.set(HOST_HELLO_CLIENT_NONCE_PARAMETER, randomBytes(32).toString("base64url"));
    expect((await relayedFetch()(url)).status).toBe(200);
    await laptop.spokeRelay.allow(deviceId, false, window);
    expect(laptop.spokeRelay.relayAddressFor(deviceId)).toEqual({ status: "unavailable" });
    await expect(relayedFetch()(url)).rejects.toThrow();
  }, 60000);
  it("carries a paired device's pinned TLS to its host over the shipped Node listener adapter, signs in, and runs a signed product request while the entrance sees only ciphertext", async () => {
    const {
      relayedFetch,
      laptop,
      device,
      registered,
      deviceId,
      front,
      productMarker,
      productDispatches,
    } = await setUp();
    const marker = randomBytes(32).toString("base64url");
    const fetchThroughRelay = relayedFetch();
    const url = new URL("/api/remote/hello", laptop.origin);
    url.searchParams.set(HOST_HELLO_CLIENT_NONCE_PARAMETER, marker);
    const response = await fetchThroughRelay(url, { headers: { "x-octant-probe": marker } });
    expect(response.status).toBe(200);
    const hello = JSON.stringify(await response.json());
    // The host answered this very request: its hello echoes the nonce.
    expect(hello).toContain(marker);

    // Sign the paired device in over the same relayed listener path and send a signed product request.
    const connection = createRemoteConnection({
      origin: laptop.origin,
      webBuildVersion: "0.1.0",
      fetch: fetchThroughRelay,
      deviceKey: {
        loadOrCreate: async () => ({ publicKeyPem: device.pem, fingerprint: device.fingerprint }),
        current: async () => ({ publicKeyPem: device.pem, fingerprint: device.fingerprint }),
        sign: async (payload) => device.sign(payload),
        clear: async () => undefined,
      },
      knownDevice: {
        hostId: laptop.hostId,
        deviceId,
        credentialGeneration: registered.credentialGeneration,
        hostKeyFingerprint: createHash("sha256")
          .update(Buffer.from(laptop.hostPublicKey, "base64url"))
          .digest("hex"),
      },
    });
    cleanups.push(() => connection.disconnect());
    await connection.connect();
    const product = await connection.authenticatedFetch({
      method: "GET",
      path: "/api/projects",
    });
    expect(product.status).toBe(200);
    expect(await product.json()).toEqual({
      projects: [{ id: "proj-relayed-1", name: "Relayed Project" }],
      deviceId,
      marker: productMarker,
    });
    expect(productDispatches).toEqual([{ path: "/api/projects", deviceId }]);

    // Neither the pre-auth hello nor the signed product request or answer crossed the entrance readable,
    // even after unmasking RFC 6455 client-to-server WebSocket frames.
    const seen = front.seen();
    const decoded = front.decodedPayloads();
    expect(seen.byteLength).toBeGreaterThan(0);
    expect(decoded.byteLength).toBeGreaterThan(0);
    for (const captured of [seen, decoded]) {
      expect(captured.includes(Buffer.from(marker))).toBe(false);
      expect(captured.includes(Buffer.from("/api/remote/hello"))).toBe(false);
      expect(captured.includes(Buffer.from("/api/projects"))).toBe(false);
      expect(captured.includes(Buffer.from(productMarker))).toBe(false);
    }
  }, 30_000);

  it("a relayed connection cannot reach pairing", async () => {
    const { relayedFetch, laptop } = await setUp();
    for (const [method, path] of [
      ["POST", "/api/remote/pairing/claim"],
      ["POST", "/api/remote/pairing-tickets"],
      ["POST", "/api/remote/devices/revoke"],
      ["POST", "/api/hub/join"],
      // Where the relay is: told only on the private network.
      ["GET", "/api/remote/relay-address"],
    ] as const) {
      const response = await relayedFetch()(new URL(path, laptop.origin), {
        method,
        ...(method === "GET"
          ? {}
          : { headers: { "content-type": "application/json" }, body: "{}" }),
      });
      expect(response.status, path).toBe(403);
      expect(await response.json(), path).toEqual({
        status: "refused",
        kind: "relayed-admin-refused",
      });
    }
  }, 30_000);

  it("a relayed connection reaches only the routes a paired device uses", async () => {
    const { relayedFetch, laptop } = await setUp();
    // Pre-auth routes for the private network, which exist on the listener
    // but are never for the relay: agent access and the server proxy sign-in.
    for (const path of ["/api/agent-access/claim", "/api/remote/auth/server-proxy-session"]) {
      const response = await relayedFetch()(new URL(path, laptop.origin), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      expect(response.status, path).toBe(403);
      expect(await response.json(), path).toEqual({
        status: "refused",
        kind: "relayed-admin-refused",
      });
    }
  }, 30_000);

  it("the relayed device rejects a host whose pin differs", async () => {
    const { relayedFetch, laptop } = await setUp();
    const otherPin = `sha256-${randomBytes(32).toString("base64url")}`;
    // Refused inside the tunnel: the TLS the device runs to its host there is
    // judged against its stored pin, exactly as at home.
    await expect(
      relayedFetch({ pin: otherPin })(new URL("/api/remote/hello", laptop.origin)),
    ).rejects.toThrow();
  }, 30_000);

  it("a relay from a key the target did not list is refused", async () => {
    const { relayedFetch, laptop } = await setUp();
    const stranger = deviceKey();
    await expect(
      relayedFetch({ key: stranger })(new URL("/api/remote/hello", laptop.origin)),
    ).rejects.toThrow("could not be reached");
    expect(laptop.relayHub.status().tunnels).toBe(0);
  }, 30_000);

  it("refuses every relay while its person has not turned the relay on", async () => {
    const { relayedFetch, laptop, device } = await setUp({ relay: false });
    expect(laptop.state.load().relayHub?.hosts ?? []).toEqual([]);
    expect(laptop.spokeRelay.openLocalTunnel({ deviceFingerprint: device.fingerprint })).toEqual({
      status: "refused",
      kind: "relay-not-granted",
    });
    await expect(relayedFetch()(new URL("/api/remote/hello", laptop.origin))).rejects.toThrow();
  }, 30_000);

  it("answers 404 on the relay route while the relay switch is off or the entrance is paused", async () => {
    const { laptop, front, pauseEntrance } = await setUp();
    expect(await upgradeStatus(front.port)).toBe(101);
    laptop.relayHub.setEnabled(false, window);
    expect(await upgradeStatus(front.port)).toBe(404);
    laptop.relayHub.setEnabled(true, window);
    pauseEntrance(true);
    expect(await upgradeStatus(front.port)).toBe(404);
  }, 30_000);

  it("refuses a relayed session while the host's own remote access is paused", async () => {
    const { relayedFetch, laptop } = await setUp();
    laptop.administration.setRemoteAccessPaused({ paused: true, actor: person });
    await expect(relayedFetch()(new URL("/api/remote/hello", laptop.origin))).rejects.toThrow();
    laptop.administration.setRemoteAccessPaused({ paused: false, actor: person });
    const response = await relayedFetch()(new URL("/api/remote/hello", laptop.origin));
    expect(response.status).not.toBe(403);
  }, 30_000);

  it("revoking a device removes its key from the relay list", async () => {
    const { laptop, device, deviceId, relayedFetch } = await setUp();
    const listed = () =>
      (laptop.state.load().relayHub?.hosts ?? []).flatMap((host) => host.fingerprints);
    expect(listed()).toEqual([device.fingerprint]);
    laptop.administration.revokeDevice({ deviceId });
    await expect.poll(listed, { timeout: 5_000 }).toEqual([]);
    await expect(relayedFetch()(new URL("/api/remote/hello", laptop.origin))).rejects.toThrow();
  }, 30_000);

  it("the desktop's client path learns the address at home, and relays only when away", async () => {
    const { laptop, device, registered, network, pin, relayAddress } = await setUp();
    if (relayAddress === undefined) throw new Error("The computer names no relay address.");
    const trust = { current: { kind: "pinned", pin } } as const;
    let home = true;
    let entrance: PairedHostEntrance | undefined;
    // The private network as the device sees it: away, the host does not answer.
    const direct = testOnlyListenerTls.createListenerFetchOver(
      { origin: laptop.origin, trust },
      {
        resolve: async (hostname) => [hostname],
        dial: (address, port) =>
          home
            ? network.network.dial(address, port, new AbortController().signal)
            : Promise.reject(new Error("Away from the private network.")),
        handshakeTimeoutMs: 5_000,
      },
    );
    // As the desktop window signs: only the exact relay admission text.
    const signed: string[] = [];
    const windowSigner = async (payload: string) => {
      if (parseRelayAdmissionPayload(payload) === undefined) {
        throw new Error("The window signs only a relay admission.");
      }
      signed.push(payload);
      return { signature: device.sign(payload), deviceSpki: device.spki };
    };
    let relayedRequests = 0;
    const fetch = createRelayFallbackFetch({
      direct,
      lookHome: (signal) => direct(`${laptop.origin}/health`, { signal }),
      relays: () =>
        relayRoutesFor({
          entrance,
          signer: { targetMemberId: laptop.hostId, admit: windowSigner },
        }).map((route) => {
          if (!("url" in route)) throw new Error("The device is signed in to no Connect service.");
          // The device took the `wss:` address; the test's entrance has no
          // front to terminate it, so only this dial goes to it unencrypted.
          const relayed = createRelayedListenerFetch({
            origin: laptop.origin,
            trust,
            relay: { ...route, url: route.url.replace(/^wss:/, "ws:"), timeoutMs: 5_000 },
          });
          return (input, init) => {
            relayedRequests += 1;
            return relayed(input, init);
          };
        }),
    });
    const connection = createRemoteConnection({
      origin: laptop.origin,
      webBuildVersion: "0.1.0",
      fetch,
      deviceKey: {
        loadOrCreate: async () => ({ publicKeyPem: device.pem, fingerprint: device.fingerprint }),
        current: async () => ({ publicKeyPem: device.pem, fingerprint: device.fingerprint }),
        sign: async (payload) => device.sign(payload),
        clear: async () => undefined,
      },
      knownDevice: {
        hostId: laptop.hostId,
        deviceId: String(registered.deviceId),
        credentialGeneration: registered.credentialGeneration,
        hostKeyFingerprint: createHash("sha256")
          .update(Buffer.from(laptop.hostPublicKey, "base64url"))
          .digest("hex"),
      },
    });

    // At home: the device signs in directly and learns where the relay is.
    await connection.connect();
    const learned = await connection.authenticatedFetch({
      method: "GET",
      path: "/api/remote/relay-address",
    });
    expect(learned.status).toBe(200);
    const address = await relayAddressFromResponse(learned);
    expect(address).toEqual(relayAddress);
    if (address === undefined || address === "unchanged") throw new Error("No address learned.");
    expect(relayedRequests).toBe(0);

    // Away without the address: nothing goes through the relay.
    home = false;
    connection.disconnect();
    await expect(connection.reconnect()).rejects.toThrow();
    expect(relayedRequests).toBe(0);
    expect(signed).toEqual([]);

    // Away with the address: the same client signs in through the relay.
    entrance = { address };
    await connection.reconnect();
    expect(relayedRequests).toBeGreaterThan(0);
    expect(
      signed.every((payload) => payload.endsWith(`|${laptop.hostId}|${relayAddress.hubMemberId}`)),
    ).toBe(true);
    const own = await connection.authenticatedFetch({
      method: "GET",
      path: "/api/remote/auth/device",
    });
    expect(own.status).toBe(200);
    // The address route stays at home.
    const refused = await connection.authenticatedFetch({
      method: "GET",
      path: "/api/remote/relay-address",
    });
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({ status: "refused", kind: "relayed-admin-refused" });
  }, 60_000);
});

// The phone's native TLS stream, built from the module's own sources and run
// as a command-line harness, carried through the same relay: the pin check
// inside the tunnel is the phone's own, not Node's.
const PHONE_MODULE = resolve(
  fileURLToPath(new URL(".", import.meta.url)),
  "../../../mobile/modules/octant-pinned-tls",
);

function has(command: string, args: ReadonlyArray<string>): boolean {
  try {
    execFileSync(command, [...args], { stdio: "ignore", timeout: 60_000 });
    return true;
  } catch {
    return false;
  }
}

const swiftcFound = process.platform === "darwin" && has("xcrun", ["--find", "swiftc"]);
const kotlincFound = has("kotlinc", ["-version"]) && has("java", ["-version"]);
const kotlincRequired = process.env.OCTANT_REQUIRE_KOTLINC === "1";
const nativeBuild = mkdtempSync(joinPath(tmpdir(), "octant-pinned-tls-stream-"));
let swiftStream: string | undefined;
let kotlinStream: string | undefined;

beforeAll(() => {
  if (swiftcFound) {
    const binary = joinPath(nativeBuild, "pinned-tls-stream");
    execFileSync(
      "xcrun",
      [
        "swiftc",
        "-o",
        binary,
        joinPath(PHONE_MODULE, "ios/PinnedTlsExchange.swift"),
        joinPath(PHONE_MODULE, "ios/PinnedTlsStream.swift"),
        joinPath(PHONE_MODULE, "test/stream/main.swift"),
      ],
      { stdio: "inherit", timeout: 240_000 },
    );
    if (existsSync(binary)) swiftStream = binary;
  }
  if (kotlincFound) {
    const jar = joinPath(nativeBuild, "pinned-tls-stream.jar");
    execFileSync(
      "kotlinc",
      [
        joinPath(PHONE_MODULE, "android/src/main/java/sh/octant/pinnedtls/PinnedTlsExchange.kt"),
        joinPath(PHONE_MODULE, "android/src/main/java/sh/octant/pinnedtls/PinnedTlsStream.kt"),
        joinPath(PHONE_MODULE, "test/android/StreamMain.kt"),
        joinPath(PHONE_MODULE, "test/android/Base64.kt"),
        "-include-runtime",
        "-d",
        jar,
      ],
      { stdio: "inherit", timeout: 240_000 },
    );
    if (existsSync(jar)) kotlinStream = jar;
  }
}, 480_000);

afterAll(() => {
  rmSync(nativeBuild, { recursive: true, force: true });
});

/** The native stream port over one harness process per stream, as the module would run it. */
function harnessStreams(
  command: () => readonly [string, ReadonlyArray<string>],
): PinnedTlsStreamPort {
  const running = new Map<
    string,
    {
      readonly write: (line: object) => void;
      readonly next: () => Promise<PinnedTlsStreamEvent>;
      readonly kill: () => void;
    }
  >();
  return {
    open: (id, input) => {
      const [binary, args] = command();
      const child = spawn(binary, [...args], { stdio: ["pipe", "pipe", "inherit"] });
      cleanups.push(() => void child.kill());
      const queued: PinnedTlsStreamEvent[] = [];
      const waiting: Array<(event: PinnedTlsStreamEvent) => void> = [];
      const deliver = (event: PinnedTlsStreamEvent) => {
        const taker = waiting.shift();
        if (taker === undefined) queued.push(event);
        else taker(event);
      };
      createInterface({ input: child.stdout }).on("line", (line) => {
        const event = JSON.parse(line) as Record<string, string>;
        const chunk =
          event.chunk === undefined
            ? undefined
            : Uint8Array.from(Buffer.from(event.chunk, "base64"));
        deliver(
          (chunk === undefined ? event : { ...event, chunk }) as unknown as PinnedTlsStreamEvent,
        );
      });
      // A refused pin can close the reader before the relay writes its end
      // marker. Drain the child's final verdict before reporting end of stream.
      child.stdin.on("error", (error: NodeJS.ErrnoException) => {
        if (error.code !== "EPIPE") deliver({ status: "failed", reason: error.message });
      });
      child.on("close", () => deliver({ status: "end" }));
      const write = (line: object) => {
        if (child.stdin.writable) child.stdin.write(`${JSON.stringify(line)}\n`);
      };
      write({
        pins: kotlinStream !== undefined && binary === "java" ? input.pins.join(",") : input.pins,
        request: Buffer.from(input.request).toString("base64"),
      });
      running.set(id, {
        write,
        next: () =>
          new Promise((resolveEvent) => {
            const event = queued.shift();
            if (event === undefined) waiting.push(resolveEvent);
            else resolveEvent(event);
          }),
        kill: () => void child.kill(),
      });
    },
    write: (id, request) =>
      running.get(id)?.write({ write: Buffer.from(request).toString("base64") }),
    push: (id, chunk) => running.get(id)?.write({ push: Buffer.from(chunk).toString("base64") }),
    pushEnd: (id) => running.get(id)?.write({ end: true }),
    pull: async (id) => (await running.get(id)?.next()) ?? { status: "end" },
    cancel: (id) => running.get(id)?.kill(),
  };
}

const phoneStreams = [
  {
    name: "the phone's iOS stream",
    runs: () => swiftcFound,
    command: (): readonly [string, ReadonlyArray<string>] => {
      if (swiftStream === undefined) throw new Error("The iOS stream was not built.");
      return [swiftStream, []];
    },
  },
  {
    name: "the phone's Android stream",
    runs: () => kotlincFound || kotlincRequired,
    command: (): readonly [string, ReadonlyArray<string>] => {
      if (kotlinStream === undefined) throw new Error("The Android stream was not built.");
      return ["java", ["-cp", kotlinStream, "sh.octant.pinnedtls.StreamMainKt"]];
    },
  },
];

describe.each(phoneStreams)(
  "a phone through the public entrance over $name",
  ({ runs, command }) => {
    async function phoneFetch(pinOverride?: string) {
      const scene = await setUp();
      const stream = harnessStreams(command);
      const opened = vi.spyOn(stream, "open");
      const kept = new KeptListenerConnections<ListenerConnection>();
      const fetch = createExchangeListenerFetch({
        origin: scene.laptop.origin,
        trust: { current: { kind: "pinned", pin: pinOverride ?? scene.pin } },
        throughRelay: true,
        kept,
        port: createRelayedExchangePort({
          stream,
          route: {
            url: `ws://127.0.0.1:${scene.front.port}/relay/v1`,
            targetMemberId: scene.laptop.hostId,
            admit: async (payload) => ({
              signature: scene.device.sign(payload),
              deviceSpki: scene.device.spki,
            }),
            timeoutMs: 5_000,
          },
        }),
      });
      return { ...scene, fetch, kept, opened };
    }

    // The app keeps connections through Octant Connect alone. The native stream is
    // the same on either way, so what it does with another request is shown here.
    it.runIf(runs())(
      "carries several requests on a connection, until its host is out of reach",
      async () => {
        const { fetch, kept, opened, pauseEntrance, pin, laptop } = await phoneFetch();
        const hello = new URL("/api/remote/hello", laptop.origin);
        hello.searchParams.set(
          HOST_HELLO_CLIENT_NONCE_PARAMETER,
          randomBytes(32).toString("base64url"),
        );
        expect((await (await fetch(hello.href)).json()) as object).toHaveProperty("hostId");
        // Two more open beside a hello, with nothing written on them.
        await vi.waitFor(() => expect(kept.waiting).toBe(3), 5_000);
        for (const method of ["GET", "POST", "GET", "POST"]) {
          const refused = await fetch(`${laptop.origin}/api/projects`, {
            method,
            headers: { "content-type": "application/json" },
            ...(method === "GET" ? {} : { body: "x".repeat(200_000) }),
          });
          expect(refused.status).toBe(401);
          expect((await refused.text()).length).toBeGreaterThan(0);
        }
        expect(opened).toHaveBeenCalledTimes(3);

        // The relay goes away without a word from the host's TLS.
        pauseEntrance(true);
        await vi.waitFor(() => expect(kept.waiting).toBe(0), 5_000);
        await expect(fetch(`${laptop.origin}/api/projects`)).rejects.toBeInstanceOf(
          ListenerUnreachable,
        );
        expect(kept.take([pin])).toBeUndefined();
      },
      60_000,
    );

    it.runIf(runs())(
      "says at once that nothing was sent when the tunnel ends during the handshake",
      async () => {
        const streams = harnessStreams(command);
        for (const passed of [0, 300]) {
          const id = `cut-${passed}`;
          const host = new Duplex({
            read() {},
            write(chunk: Buffer, _encoding, callback) {
              if (passed > 0) streams.push(id, Uint8Array.from(chunk.subarray(0, passed)));
              streams.pushEnd(id);
              callback();
            },
          });
          const server = createHttpsServer({
            cert: PRIVATE_LISTENER_TEST_CERT,
            key: PRIVATE_LISTENER_TEST_KEY,
            minVersion: "TLSv1.3",
          });
          server.on("tlsClientError", () => host.destroy());
          server.emit("connection", host);
          cleanups.push(() => {
            host.destroy();
            server.close();
          });
          streams.open(id, {
            serverName: undefined,
            pins: [`sha256-${randomBytes(32).toString("base64url")}`],
            request: Buffer.from("POST /api/projects HTTP/1.1\r\n\r\n"),
          });
          let began = performance.now();
          let next = await streams.pull(id);
          while (next.status === "send") {
            began = performance.now();
            host.push(Buffer.from(next.chunk));
            next = await streams.pull(id);
          }
          expect(next).toEqual({ status: "failed", reason: "handshake-failed" });
          expect(performance.now() - began).toBeLessThan(3_000);
        }
      },
      60_000,
    );

    it.runIf(runs())(
      "carries the phone's own pinned TLS to its host, and the entrance sees only ciphertext",
      async () => {
        const { fetch, laptop, front } = await phoneFetch();
        const marker = randomBytes(32).toString("base64url");
        const url = new URL("/api/remote/hello", laptop.origin);
        url.searchParams.set(HOST_HELLO_CLIENT_NONCE_PARAMETER, marker);
        const response = await fetch(url.href);
        expect(response.status).toBe(200);
        expect(JSON.stringify(await response.json())).toContain(marker);
        expect(front.seen().includes(Buffer.from(marker))).toBe(false);
        expect(front.decodedPayloads().byteLength).toBeGreaterThan(0);
        expect(front.decodedPayloads().includes(Buffer.from(marker))).toBe(false);
      },
      60_000,
    );

    it.runIf(runs())(
      "refuses a host whose pin differs inside the tunnel, before any request byte",
      async () => {
        const { fetch, laptop } = await phoneFetch(
          `sha256-${randomBytes(32).toString("base64url")}`,
        );
        await expect(fetch(`${laptop.origin}/api/remote/hello`)).rejects.toBeInstanceOf(
          ListenerTrustRefused,
        );
      },
      60_000,
    );
  },
);

// Apple Network.framework enables X25519MLKEM768 by default starting in macOS 26
// (Darwin 25); older macOS runners (macOS 15 / Darwin 24) fall back to X25519.
const darwinMajor = process.platform === "darwin" ? Number(release().split(".")[0] ?? "0") : 0;
const swiftHybridSupported = swiftcFound && darwinMajor >= 25;

describe("the phone's iOS relay stream hybrid TLS key exchange", () => {
  it.runIf(swiftHybridSupported)(
    "completes a relayed pinned handshake with a listener accepting only X25519MLKEM768 and with one accepting only X25519",
    async () => {
      if (swiftStream === undefined) throw new Error("The iOS stream was not built.");
      const spki = new X509Certificate(PRIVATE_LISTENER_TEST_CERT).publicKey.export({
        format: "der",
        type: "spki",
      });
      const pin = `sha256-${createHash("sha256").update(spki).digest("base64url")}`;

      for (const curve of ["X25519MLKEM768", "X25519"] as const) {
        const port = harnessStreams(() => [swiftStream ?? "", []]);
        const id = `hybrid-stream-${curve}`;
        const serverStream = new Duplex({
          read() {},
          write(chunk: Buffer, _encoding, callback) {
            port.push(id, Uint8Array.from(chunk));
            callback();
          },
          final(callback) {
            port.pushEnd(id);
            callback();
          },
        });
        const server = createHttpsServer(
          {
            cert: PRIVATE_LISTENER_TEST_CERT,
            key: PRIVATE_LISTENER_TEST_KEY,
            minVersion: "TLSv1.3",
            ecdhCurve: curve,
          },
          (_request, response) => {
            response.writeHead(200, { "content-type": "text/plain", connection: "close" });
            response.end(`relayed-${curve}`);
          },
        );
        server.on("tlsClientError", () => serverStream.destroy());
        server.emit("connection", serverStream);
        cleanups.push(() => {
          serverStream.destroy();
          server.close();
        });

        const requestBytes = Buffer.from(
          "GET / HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n",
          "utf8",
        );
        port.open(id, { pins: [pin], request: Uint8Array.from(requestBytes) });

        let openedPin: string | undefined;
        const replyChunks: Buffer[] = [];
        for (;;) {
          const event = await port.pull(id);
          if (event.status === "send") {
            serverStream.push(Buffer.from(event.chunk));
          } else if (event.status === "opened") {
            openedPin = event.servedPin;
          } else if (event.status === "data") {
            replyChunks.push(Buffer.from(event.chunk));
          } else if (event.status === "end") {
            break;
          } else {
            throw new Error(`Unexpected relay stream event for ${curve}: ${JSON.stringify(event)}`);
          }
        }
        expect(openedPin).toBe(pin);
        expect(Buffer.concat(replyChunks).toString("utf8")).toContain(`relayed-${curve}`);
      }
    },
    30_000,
  );
});
