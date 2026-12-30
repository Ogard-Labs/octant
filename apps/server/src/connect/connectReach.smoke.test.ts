// A paired device reaching a real host's TLS listener through a real Octant
// Connect service: the host dials out, the device proves the key it paired
// with, and its own pinned TLS runs inside. A front before the service keeps
// every byte the service could see.

import { createHash, randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import {
  decodeStableHostId,
  HOST_HELLO_CLIENT_NONCE_PARAMETER,
} from "@octant/contracts/remote-access";
import { decodeConnectOpenRequest } from "@octant/contracts/octant-connect";
import type { ConnectDevice } from "@octant/client-runtime/connect-device";
import {
  createRelayedListenerFetch,
  testOnlyListenerTls,
} from "@octant/client-runtime/remote-listener-tls-node";
import {
  createConnectionSupervisor,
  createInMemoryDeviceKeyStore,
  createRemoteConnection,
  createRemoteSessionBridge,
  KEPT_SURE_MS,
  KeptListenerConnections,
  type ListenerConnection,
  ListenerUnreachable,
  type RemoteDeviceKeyStore,
} from "@octant/client-runtime";
import { buildRemoteKeyRotationProofPayload } from "@octant/domain";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HubTestNetwork, startHubTestHost } from "../hub/hubHost.test-support";
import { recordingFront } from "../hub/recordingFront.test-support";
import { RELAYED_ROOM_AFTER_MS } from "../relayedConnection";
import { ConnectHostService } from "./connectHostService";
import {
  pairingKey,
  signPhoneIn,
  startConnectService,
  type ConnectServiceProcess,
} from "./connectService.test-support";
import { SIGNED_OUT, type ConnectHostState } from "./connectState";

const ME = "me@example.com";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function setUp() {
  let front: Awaited<ReturnType<typeof recordingFront>> | undefined;
  const at = await startConnectService(cleanups, {
    emails: [ME],
    front: async (servicePort) => (front = await recordingFront(servicePort, cleanups)).port,
  });
  if (front === undefined) throw new Error("No front.");
  const studio = await pairedComputer(at, "Studio", "100.101.104.2");
  return { ...studio, at, front };
}

const waitForContact = (
  contact: "connecting" | "connected",
  ...hosts: ReadonlyArray<ConnectHostService>
) =>
  vi.waitFor(() => {
    for (const host of hosts) expect(host.status().signedIn?.contact).toBe(contact);
  }, 10_000);

async function pairedComputer(
  at: ConnectServiceProcess,
  name: string,
  address: string,
  signedInPhone?: ConnectDevice,
) {
  const marker = randomBytes(24).toString("base64url");
  const changing: { heard?: () => void; fingerprint?: string } = {};
  const write = vi.fn<(deviceId: string) => Promise<void>>();
  const network = new HubTestNetwork();
  const host = await startHubTestHost({
    name,
    address,
    network,
    cleanups,
    useNodeServe: true,
    onDeviceKeyRotated: () => changing.heard?.(),
    productDispatch: async ({ request, principal }) => {
      if (principal.kind !== "remote-device") return undefined;
      const { pathname } = new URL(request.url);
      if (pathname === "/api/projects/slow-key-change") {
        // The key is another before the answer that says so is written.
        changing.fingerprint = "f".repeat(64);
        changing.heard?.();
        await delay(400);
      } else if (pathname !== "/api/projects") return undefined;
      if (request.method === "POST") await write(String(principal.deviceId));
      return Response.json({ marker, deviceId: String(principal.deviceId) });
    },
  });
  const device = pairingKey();
  const registered = host.gateway.admitIntroducedDevice({
    devicePublicKey: device.pem,
    deviceLabel: "Phone",
    origin: host.origin,
    sourceClass: "tailscale",
  });
  const deviceId = String(registered.deviceId);
  const hostKeyFingerprint = createHash("sha256")
    .update(Buffer.from(host.hostPublicKey, "base64url"))
    .digest("hex");
  const identity = { hostId: host.hostId, identityFingerprint: hostKeyFingerprint };

  const keys = new Map<string, string>();
  let state: ConnectHostState = SIGNED_OUT;
  const connect = new ConnectHostService({
    state: { load: () => state, save: (next) => void (state = next) },
    keys: {
      has: async (ref) => keys.has(ref),
      resolve: async (ref) => keys.get(ref) ?? "",
      set: async (ref, secret) => void keys.set(ref, secret),
      delete: async (ref) => void keys.delete(ref),
    },
    computer: () =>
      ({
        ...identity,
        publicKey: host.hostPublicKey,
        sign: (payload: string) => host.signHostPayload(payload),
      }) as never,
    displayName: () => name,
    platform: "macos",
    devices: {
      list: () =>
        host.administration.listDevices().map((each) => ({
          deviceId: String(each.deviceId),
          label: each.deviceLabel,
          fingerprint: changing.fingerprint ?? each.deviceKeyFingerprint,
          origin: each.origin,
          state: each.state,
        })),
      accessLevel: () => "full",
      admit: ({ accessLevel, label, publicKeyPem }) =>
        String(
          host.gateway.admitIntroducedDevice({
            devicePublicKey: publicKeyPem,
            deviceLabel: label,
            origin: host.origin,
            sourceClass: "lan-private",
            by: "connect-accepted",
            accessLevel,
          }).deviceId,
        ),
      announce: () => undefined,
      revoke: (id) => void host.administration.revokeDevice({ deviceId: id }),
    },
    listener: {
      ensureOn: async () => undefined,
      facts: () => {
        const { tlsPin } = host.listener;
        return {
          name,
          origin: host.origin,
          routes: [],
          ...(tlsPin === null ? {} : { pin: tlsPin }),
        };
      },
    },
    remoteAccess: () => (host.administration.remoteAccessPaused() ? "paused" : "on"),
    serve: (socket, facts) => host.gateway.listener()?.serveRelayed(socket, facts) ?? false,
    profile: {
      read: () => ({ accent: "indigo", avatar: { kind: "initials" } }),
      write: () => true,
    },
  });
  cleanups.push(() => connect.stop());
  // As the server wires it.
  changing.heard = () => connect.devicesChanged("after-response");
  for (const command of [
    { kind: "ask-email-code", address: at.address as never, email: ME },
    { kind: "enter-code", code: at.code(ME) },
  ] as const) {
    const answer = await connect.command(command);
    expect(answer.status, command.kind).toBe("ok");
  }
  await waitForContact("connected", connect);
  const phone = signedInPhone ?? (await signPhoneIn(at, ME));
  const pin = host.listener.tlsPin;
  if (pin === null) throw new Error("The host has no pinned certificate.");
  const connectFetch = (
    change: {
      readonly pin?: string;
      readonly hostId?: string;
      readonly key?: ReturnType<typeof pairingKey>;
      readonly kept?: KeptListenerConnections<ListenerConnection>;
    } = {},
  ) => {
    const held = change.key ?? device;
    return createRelayedListenerFetch({
      origin: host.origin,
      trust: { current: { kind: "pinned", pin: change.pin ?? pin } },
      ...(change.kept === undefined ? {} : { kept: change.kept }),
      relay: {
        hostId: change.hostId ?? host.hostId,
        open: () =>
          phone.open(
            decodeConnectOpenRequest(
              JSON.stringify({ ...identity, pairingKeyFingerprint: held.fingerprint }),
            ),
          ),
        admit: async (payload) => ({ signature: held.sign(payload), deviceSpki: held.spki }),
        timeoutMs: 5_000,
      },
    });
  };
  const connection = (fetchThrough = connectFetch()) => {
    const made = createRemoteConnection({
      origin: host.origin,
      webBuildVersion: "0.1.0",
      fetch: fetchThrough,
      deviceKey: {
        loadOrCreate: async () => ({ publicKeyPem: device.pem, fingerprint: device.fingerprint }),
        current: async () => ({ publicKeyPem: device.pem, fingerprint: device.fingerprint }),
        sign: async (payload) => device.sign(payload),
        clear: async () => undefined,
      },
      knownDevice: {
        hostId: host.hostId,
        deviceId,
        credentialGeneration: registered.credentialGeneration,
        hostKeyFingerprint,
      },
    });
    cleanups.push(() => made.disconnect());
    return made;
  };
  const supervise = async (deviceKeyStore: RemoteDeviceKeyStore) => {
    const origin = host.origin;
    const trust = { current: { kind: "pinned", pin } } as const;
    const keyId = await deviceKeyStore.set(device.asCryptoKeyPair(), {
      origin,
      hostId: decodeStableHostId(host.hostId),
    });
    await deviceKeyStore.updateMetadata(keyId, {
      deviceId,
      credentialGeneration: registered.credentialGeneration,
      hostKeyFingerprint,
      listenerTrust: trust,
    });
    let route = connectFetch();
    const bridge = createRemoteSessionBridge({
      deviceKeyStore,
      fetch: (request, init) => route(request, init),
    });
    const supervisor = createConnectionSupervisor({ bridge, origin, retryDelaysMs: [500] });
    cleanups.push(() => {
      supervisor.stop();
      bridge.disconnect();
    });
    supervisor.start();
    await vi.waitFor(() => {
      expect(supervisor.status()).toMatchObject({ kind: "connected", hostId: host.hostId });
    }, 10_000);
    const client = bridge.connection();
    if (!client) throw new Error("No session for the paired phone.");
    return {
      bridge,
      supervisor,
      client,
      restoreDirectRoute() {
        route = testOnlyListenerTls.createListenerFetchOver(
          { origin, trust },
          {
            resolve: network.network.resolve,
            dial: (address, port) =>
              network.network.dial(address, port, AbortSignal.timeout(5_000)),
            handshakeTimeoutMs: 5_000,
          },
        );
      },
    };
  };
  return {
    host,
    connect,
    device,
    deviceId,
    connectFetch,
    connection,
    marker,
    phone,
    supervise,
    write,
  };
}

const hello = (origin: string, nonce = randomBytes(32).toString("base64url")) => {
  const url = new URL("/api/remote/hello", origin);
  url.searchParams.set(HOST_HELLO_CLIENT_NONCE_PARAMETER, nonce);
  return url;
};

describe("a real host through Octant Connect", () => {
  it("signs the device in and serves it, while Connect sees only ciphertext", async () => {
    const { host, connection, deviceId, marker, front } = await setUp();
    const made = connection();
    await made.connect();
    const product = await made.authenticatedFetch({ method: "GET", path: "/api/projects" });
    expect(await product.json()).toEqual({ marker, deviceId });
    const seen = [front.seen(), front.decodedPayloads()];
    for (const captured of seen) {
      expect(captured.byteLength).toBeGreaterThan(0);
      for (const secret of [marker, "/api/projects", "/api/remote/", deviceId, host.origin]) {
        expect(captured.includes(Buffer.from(secret)), secret).toBe(false);
      }
    }
    // The control: what Connect is meant to read is found in what was kept.
    expect(front.decodedPayloads().includes(Buffer.from(host.hostId))).toBe(true);
  }, 30_000);

  it("automatically resumes only the phone's valid pairing after a Connect outage", async () => {
    const studio = await setUp();
    const { at, phone } = studio;
    const office = await pairedComputer(at, "Office", "100.101.104.3", phone);
    const keys = createInMemoryDeviceKeyStore();
    const atStudio = await studio.supervise(keys);
    const atOffice = await office.supervise(keys);
    // Hold an old session apart from the bridges that will replace theirs.
    const oldOffice = office.connection();
    await oldOffice.connect();
    const projects = { method: "GET", path: "/api/projects" };
    for (const [computer, client] of [
      [studio, atStudio.client],
      [office, atOffice.client],
    ] as const) {
      const response = await client.authenticatedFetch(projects);
      expect(await response.json()).toEqual({
        marker: computer.marker,
        deviceId: computer.deviceId,
      });
    }
    await expect(
      office.connectFetch({ key: studio.device })(hello(office.host.origin)),
    ).rejects.toMatchObject({
      stage: "relay",
    });

    // Studio accepts the write, but the relay goes down before the phone hears back.
    studio.write.mockImplementationOnce(at.stop);
    await expect(
      atStudio.client.authenticatedFetch({
        method: "POST",
        path: "/api/projects",
        body: "{}",
      }),
    ).rejects.toThrow();
    expect(studio.write).toHaveBeenCalledWith(studio.deviceId);
    await waitForContact("connecting", studio.connect, office.connect);
    for (const client of [atStudio.client, atOffice.client]) {
      await expect(client.authenticatedFetch(projects)).rejects.toMatchObject({ stage: "relay" });
      // Session renewal detects the outage. Only the supervisors retry from here.
      await expect(client.refresh()).rejects.toMatchObject({
        category: "unavailable",
        cause: { stage: "relay" },
      });
    }
    office.host.administration.revokeDevice({ deviceId: office.deviceId });
    office.connect.devicesChanged();

    await at.start();
    await waitForContact("connected", studio.connect, office.connect);
    await expect(oldOffice.authenticatedFetch(projects)).rejects.toMatchObject({ stage: "relay" });
    const failures = atOffice.supervisor.status().attempts;
    await vi.waitFor(() => {
      expect(atStudio.supervisor.status()).toMatchObject({
        kind: "connected",
        attempts: 0,
        hostId: studio.host.hostId,
      });
      expect(atOffice.supervisor.status().attempts).toBeGreaterThan(failures);
      expect(atOffice.bridge.getState()).toMatchObject({
        kind: "unavailable",
        failedConnection: { origin: office.host.origin, error: { stage: "relay" } },
      });
      expect(atOffice.bridge.connection()).toBeUndefined();
    }, 10_000);

    // Only Office can reject the pairing. Its challenge does not disclose why.
    atOffice.restoreDirectRoute();
    await vi.waitFor(() => {
      expect(atOffice.bridge.getState()).toMatchObject({
        kind: "unauthorized",
        hostId: office.host.hostId,
        failedConnection: { origin: office.host.origin, error: { stage: "session" } },
      });
      expect(atOffice.supervisor.status().kind).toBe("blocked");
      expect(atOffice.bridge.connection()).toBeUndefined();
    }, 10_000);
    const resumed = atStudio.bridge.connection();
    if (!resumed) throw new Error("The phone lost Studio.");
    const recovered = await resumed.authenticatedFetch(projects);
    expect(await recovered.json()).toEqual({ marker: studio.marker, deviceId: studio.deviceId });
    expect(studio.write).toHaveBeenCalledOnce();
    expect(office.write).not.toHaveBeenCalled();
  }, 30_000);

  it("refuses pairing and administration, and a host whose certificate is another", async () => {
    const { host, connectFetch } = await setUp();
    for (const path of [
      "/api/remote/pairing/claim",
      "/api/remote/pairing-tickets",
      "/api/remote/devices/revoke",
      "/api/desktop/connect/command",
    ]) {
      const response = await connectFetch()(new URL(path, host.origin), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      expect([403, 404], path).toContain(response.status);
      expect(await response.text(), path).not.toContain('"ok"');
    }
    const otherPin = `sha256-${randomBytes(32).toString("base64url")}`;
    await expect(connectFetch({ pin: otherPin })(hello(host.origin))).rejects.toThrow();
    // Connect joined it to a computer that is not the one it asked for.
    await expect(
      connectFetch({ hostId: "11111111-1111-4111-8111-111111111111" })(hello(host.origin)),
    ).rejects.toThrow();
  }, 30_000);

  it("stops for a device revoked on the host and while remote access is paused", async () => {
    const { host, connect, connectFetch, deviceId } = await setUp();
    expect((await connectFetch()(hello(host.origin))).status).toBe(200);
    host.administration.setRemoteAccessPaused({
      paused: true,
      actor: { kind: "local-user", actorId: "77777777-7777-4777-8777-777777777777" } as never,
    });
    // Before the service is told, the host itself refuses.
    await expect(connectFetch()(hello(host.origin))).rejects.toThrow();
    host.administration.setRemoteAccessPaused({
      paused: false,
      actor: { kind: "local-user", actorId: "77777777-7777-4777-8777-777777777777" } as never,
    });
    expect((await connectFetch()(hello(host.origin))).status).toBe(200);
    host.administration.revokeDevice({ deviceId });
    connect.devicesChanged();
    await expect(connectFetch()(hello(host.origin))).rejects.toThrow();
  }, 30_000);

  it("carries request after request on the connections it keeps, and counts them once", async () => {
    const { connectFetch, connection, deviceId, marker, phone, write } = await setUp();
    const opened = vi.spyOn(phone, "open");
    const kept = new KeptListenerConnections<ListenerConnection>();
    const made = connection(connectFetch({ kept }));
    await made.connect();
    const signedIn = opened.mock.calls.length;
    const ask = async (method: "GET" | "POST") => {
      const answer = await made.authenticatedFetch({
        method,
        path: "/api/projects",
        ...(method === "POST" ? { body: "{}" } : {}),
      });
      expect(await answer.json()).toEqual({ marker, deviceId });
    };
    for (const method of ["GET", "POST", "GET", "POST"] as const) await ask(method);
    expect(write).toHaveBeenCalledTimes(2);
    expect(opened).toHaveBeenCalledTimes(signedIn);
    // Together, each needs its own; afterwards they are all there.
    await Promise.all([ask("GET"), ask("GET"), ask("GET")]);
    const together = opened.mock.calls.length;
    expect(together).toBeLessThanOrEqual(signedIn + 2);
    await Promise.all([ask("GET"), ask("GET"), ask("GET")]);
    expect(opened).toHaveBeenCalledTimes(together);
  }, 30_000);

  it.each([
    [
      "remote access is paused",
      async ({ host, connect }: Awaited<ReturnType<typeof setUp>>) => {
        host.administration.setRemoteAccessPaused({
          paused: true,
          actor: { kind: "local-user", actorId: "77777777-7777-4777-8777-777777777777" } as never,
        });
        connect.devicesChanged();
      },
    ],
    [
      "the device is removed on the computer",
      async ({ host, connect, deviceId }: Awaited<ReturnType<typeof setUp>>) => {
        host.administration.revokeDevice({ deviceId });
        connect.devicesChanged();
      },
    ],
    [
      "the computer's listener stops",
      async ({ host }: Awaited<ReturnType<typeof setUp>>) => {
        await host.gateway.listener()?.stop();
      },
    ],
    [
      "the device signs out of Connect",
      async ({ phone }: Awaited<ReturnType<typeof setUp>>) => {
        await phone.signOut();
      },
    ],
  ])(
    "ends a waiting connection within a second when %s",
    async (_when, change) => {
      const scene = await setUp();
      const kept = new KeptListenerConnections<ListenerConnection>();
      const fetch = scene.connectFetch({ kept });
      expect((await (await fetch(hello(scene.host.origin))).text()).length).toBeGreaterThan(0);
      // Its own, and those opened beside it for what follows.
      await vi.waitFor(() => expect(kept.waiting).toBe(3));
      await change(scene);
      await vi.waitFor(() => expect(kept.waiting).toBe(0), 1_000);
      await expect(fetch(new URL("/health", scene.host.origin))).rejects.toThrow();
    },
    30_000,
  );

  it("does not take a request given up on while its connection opens for a way that fails", async () => {
    const { connectFetch, device, host } = await setUp();
    const kept = new KeptListenerConnections<ListenerConnection>();
    const giveUp = new AbortController();
    // The person leaves while the computer waits for this device to prove its key.
    const key = {
      ...device,
      sign: (payload: string) => {
        giveUp.abort();
        return device.sign(payload);
      },
    };
    // Not a hello: that opens two more beside it, which wait on when it is given up on.
    const error: unknown = await connectFetch({ kept, key })(new URL("/health", host.origin), {
      signal: giveUp.signal,
    }).catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(TypeError);
    expect(error).not.toBeInstanceOf(ListenerUnreachable);
    expect(kept.waiting).toBe(0);
  }, 30_000);

  it("makes room for another device before Connect lets no more in", async () => {
    const { connectFetch, host } = await setUp();
    const kept = new KeptListenerConnections<ListenerConnection>({ most: 40 });
    const fetch = connectFetch({ kept });
    // Each hello opens a connection of its own and leaves it waiting, also once
    // the computer answers that these are too many hellos.
    // Beside them two more open for what follows, however many hellos there are.
    await Promise.all(Array.from({ length: 30 }, async () => await fetch(hello(host.origin))));
    await vi.waitFor(() => expect(kept.waiting).toBe(32), { interval: 5 });
    await expect(connectFetch()(hello(host.origin))).rejects.toThrow();
    // The computer lets go only once the app would ask first, so no request
    // crosses the closing.
    expect(RELAYED_ROOM_AFTER_MS).toBeGreaterThan(KEPT_SURE_MS + 1_000);
    await vi.waitFor(() => expect(kept.waiting).toBeLessThanOrEqual(16), 15_000);
    expect(kept.waiting).toBeGreaterThan(0);
    expect((await connectFetch()(hello(host.origin))).status).toBeLessThan(500);
    kept.stop();
  }, 30_000);

  it("keeps a connection joined until the answer that changes its key is out", async () => {
    const { host, connection, connectFetch, marker, deviceId } = await setUp();
    const made = connection();
    await made.connect();
    const slow = await made.authenticatedFetch({
      method: "GET",
      path: "/api/projects/slow-key-change",
    });
    expect(await slow.json()).toEqual({ marker, deviceId });
    await expect(connectFetch()(hello(host.origin))).rejects.toThrow();
  }, 30_000);

  it("lets a device change its own key, and back in with the new one only", async () => {
    const { host, connection, connectFetch, deviceId } = await setUp();
    const made = connection();
    await made.connect();
    const known = made.deviceIdentity();
    if (known === undefined) throw new Error("The device is not signed in.");
    const next = pairingKey();
    const changed = await made.authenticatedFetch({
      method: "POST",
      path: "/api/remote/auth/rotate-key",
      body: JSON.stringify({
        newDeviceKeyFingerprint: next.fingerprint,
        newDevicePublicKey: next.pem,
        newKeyProof: next.sign(
          buildRemoteKeyRotationProofPayload({
            hostId: known.hostId,
            deviceId: known.deviceId,
            credentialGeneration: known.credentialGeneration,
            newDeviceKeyFingerprint: next.fingerprint,
            newDevicePublicKey: next.pem,
          }),
        ),
      }),
    });
    expect(changed.status).toBe(200);
    await changed.text();
    expect(
      host.administration.listDevices().map((each) => [each.deviceId, each.deviceKeyFingerprint]),
    ).toEqual([[deviceId, next.fingerprint]]);
    await expect(connectFetch()(hello(host.origin))).rejects.toThrow();
    expect((await connectFetch({ key: next })(hello(host.origin))).status).toBe(200);
  }, 30_000);
});
