// A paired device reaching a real host's TLS listener through a real Octant
// Connect service: the host dials out, the device proves the key it paired
// with, and its own pinned TLS runs inside. A front before the service keeps
// every byte the service could see.

import { createHash, randomBytes } from "node:crypto";
import { HOST_HELLO_CLIENT_NONCE_PARAMETER } from "@octant/contracts/remote-access";
import { CONNECT_ROUTES } from "@octant/contracts/octant-connect";
import { createRelayedListenerFetch } from "@octant/client-runtime/remote-listener-tls-node";
import { createRemoteConnection } from "@octant/client-runtime";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HubTestNetwork, startHubTestHost } from "../hub/hubHost.test-support";
import { recordingFront } from "../hub/recordingFront.test-support";
import { ConnectHostService } from "./connectHostService";
import { pairingKey, signPhoneIn, startConnectService } from "./connectService.test-support";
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
    front: async (port) => (front = await recordingFront(port, cleanups)).port,
  });
  const marker = randomBytes(24).toString("base64url");
  const host = await startHubTestHost({
    name: "Studio",
    address: "100.101.104.2",
    network: new HubTestNetwork(),
    cleanups,
    useNodeServe: true,
    productDispatch: async ({ request, principal }) =>
      new URL(request.url).pathname === "/api/projects"
        ? Response.json({ marker, deviceId: String(principal.deviceId) })
        : undefined,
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
    computer: () => identity as never,
    displayName: () => "Studio",
    platform: "macos",
    devices: () =>
      host.administration.listDevices().map((each) => ({
        deviceId: String(each.deviceId),
        label: each.deviceLabel,
        fingerprint: each.deviceKeyFingerprint,
        active: each.state === "active",
      })),
    remoteAccess: () => (host.administration.remoteAccessPaused() ? "paused" : "on"),
    serve: (socket, facts) => host.gateway.listener()?.serveRelayed(socket, facts) ?? false,
    profile: {
      read: () => ({ accent: "indigo", avatar: { kind: "initials" } }),
      write: () => true,
    },
  });
  cleanups.push(() => connect.stop());
  for (const command of [
    { kind: "ask-email-code", address: at.address as never, email: ME },
    { kind: "enter-code", code: at.code(ME) },
    { kind: "reach", reachable: true },
    { kind: "allow-device", deviceId, allowed: true },
  ] as const) {
    const answer = await connect.command(command);
    expect(answer.status, command.kind).toBe("ok");
  }
  await vi.waitFor(() => expect(connect.status().signedIn?.contact).toBe("connected"), 10_000);
  const phone = await signPhoneIn(at, ME);
  const pin = host.listener.tlsPin;
  if (pin === null) throw new Error("The host has no pinned certificate.");
  const connectFetch = (change: { readonly pin?: string; readonly hostId?: string } = {}) =>
    createRelayedListenerFetch({
      origin: host.origin,
      trust: { current: { kind: "pinned", pin: change.pin ?? pin } },
      relay: {
        hostId: change.hostId ?? host.hostId,
        open: async () => ({
          address: at.address,
          hello: phone.hello(
            at.address,
            CONNECT_ROUTES.open,
            { ...identity, pairingKeyFingerprint: device.fingerprint },
            Date.now(),
          ),
        }),
        admit: async (payload) => ({ signature: device.sign(payload), deviceSpki: device.spki }),
        timeoutMs: 5_000,
      },
    });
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
  if (front === undefined) throw new Error("No front.");
  return { host, connect, device, deviceId, connectFetch, connection, marker, front };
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
    expect(connect.status().devices).toEqual([]);
  }, 30_000);
});
