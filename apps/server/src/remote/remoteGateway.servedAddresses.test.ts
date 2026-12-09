import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRemoteConnection } from "@octant/client-runtime";
import { decodeStableHostId } from "@octant/contracts/remote-access";
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { Journal } from "../persistence/journal";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import type { RequestTransportFacts, Serve } from "../server";
import { canonicalDeviceKeyFacts } from "./deviceKeyFacts";
import { createPushNotificationTokenStore } from "./pushNotificationTokenStore";
import { createRemoteGateway, type RemoteGatewayOptions } from "./remoteGateway";
import { createSelfMadeListenerCertificateStore } from "./selfMadeListenerCertificate";

// This suite drives the gateway with the real client runtime, whose sources
// do not typecheck under the server's Bun `fetch` type, so the server's
// tsconfig leaves it to vitest (as it does the hub smokes).

const hostId = decodeStableHostId("11111111-1111-4111-8111-111111111111");
const hostActorId = "33333333-3333-4333-8333-333333333333";
const correlationId = "44444444-4444-4444-8444-444444444444";
const nowMs = Date.parse("2026-07-29T09:00:00.000Z");
const nowIso = new Date(nowMs).toISOString();
const PRIMARY_ORIGIN = "https://192.168.1.20:9443";
const SECOND_ORIGIN = "https://100.64.0.7:9443";
const lanFacts: RequestTransportFacts = {
  listenerTrust: "remote",
  sourceClass: "lan-private",
  sourceKey: "opaque-lan-source-key",
};
const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function hostOnTwoAddresses(productDispatch: RemoteGatewayOptions["productDispatch"]) {
  const directory = mkdtempSync(join(tmpdir(), "octant-remote-gateway-served-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "store.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => nowIso);
  const runtime = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: runtime.events,
    projections: runtime.projections,
    clock: () => nowIso,
  });
  journal.append({
    aggregate: { aggregateType: "remote-host", aggregateId: hostId },
    expectedVersion: 0,
    events: [
      {
        eventId: "55555555-5555-4555-8555-555555555555",
        eventName: "remote.host-identity-initialized@1",
        eventVersion: 1,
        correlationId,
        actor: { kind: "system", actorId: hostActorId },
        occurredAt: nowIso,
        payload: {
          hostId,
          displayName: "This Mac",
          hostKeyFingerprint: "a".repeat(64),
          keyGeneration: 1,
          createdAt: nowIso,
        },
      },
    ],
  });

  const hostKeys = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const hostPublicDer = hostKeys.publicKey.export({ format: "der", type: "spki" });
  const signing = {
    hostKeyFingerprint: createHash("sha256").update(hostPublicDer).digest("hex"),
    hostPublicKey: hostPublicDer.toString("base64url"),
    signHostPayload: (payload: string) =>
      sign("sha256", Buffer.from(payload, "utf8"), {
        key: hostKeys.privateKey,
        dsaEncoding: "ieee-p1363",
      }).toString("base64url"),
  };

  // Each address serves its own certificate on the same key, as the listener
  // lifecycle issues them.
  const certificates = createSelfMadeListenerCertificateStore({
    dataDirectory: directory,
    now: () => new Date(nowMs),
  });
  const primary = certificates.ensure("192.168.1.20");
  const second = certificates.ensureRoute("100.64.0.7");
  if (primary.status !== "ready" || second.status !== "ready")
    throw new Error("The test certificate was refused.");

  const listeners = new Map<
    string,
    (req: Request, facts?: RequestTransportFacts) => Promise<Response>
  >();
  const serve: Serve = (opts) => {
    listeners.set(
      opts.hostname,
      opts.fetch as (req: Request, facts?: RequestTransportFacts) => Promise<Response>,
    );
    return {
      url: new URL(`https://${opts.hostname}:${opts.port}`),
      stop: vi.fn(async () => {}),
    };
  };
  const listenerOn = (hostname: string) => {
    const listener = listeners.get(hostname);
    if (listener === undefined) throw new Error(`Nothing listens on ${hostname}.`);
    return listener;
  };

  let uuidCounter = 0;
  let pushUuidCounter = 0;
  const gateway = createRemoteGateway({
    connection,
    journal,
    hostId,
    displayName: "This Mac",
    serverBuildVersion: "0.1.0",
    signing,
    webAssets: () => Promise.resolve(new Response("web-assets", { status: 200 })),
    ...(productDispatch === undefined ? {} : { productDispatch }),
    serve,
    now: () => nowMs,
    uuid: () => `22222222-2222-4222-8222-${String(++uuidCounter).padStart(12, "0")}`,
    clock: () => nowIso,
    pushTokenStore: createPushNotificationTokenStore({
      dataDirectory: directory,
      journal,
      uuid: () => `99999999-9999-4999-8999-${String(++pushUuidCounter).padStart(12, "0")}`,
      hostActorId,
    }),
    config: {
      listener: { hostname: "192.168.1.20", port: 9443, origin: PRIMARY_ORIGIN, tls: primary.tls },
      routes: [{ hostname: "100.64.0.7", port: 9443, origin: SECOND_ORIGIN, tls: second.tls }],
    },
  });
  return { gateway, connection, signing, listenerOn };
}

describe("RemoteGateway — a device on a second served address", () => {
  it("a device paired on the primary signs in and reads on a second address, and only while it is served", async () => {
    const reads: string[] = [];
    const { gateway, connection, signing, listenerOn } = hostOnTwoAddresses(async (handoff) => {
      reads.push(new URL(handoff.request.url).pathname);
      return Response.json({ ok: true });
    });
    // The device the host's person paired on the primary address, as the journal records it.
    const keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const publicKeyPem = keys.publicKey.export({ format: "pem", type: "spki" }).toString().trim();
    const keyFacts = canonicalDeviceKeyFacts(publicKeyPem);
    if (keyFacts === undefined) throw new Error("Expected valid P-256 key facts");
    const deviceId = "22222222-2222-4222-8222-0000000000a1";
    connection
      .prepare(
        `INSERT INTO remote_device_projection (
           device_id, host_id, device_key_fingerprint, device_public_key,
           device_label, origin, protocol_floor, credential_generation,
           created_at, expires_at, last_seen_at, state, revoked_at, revoked_reason
         ) VALUES (?, ?, ?, ?, ?, ?, 1, 1, ?, ?, ?, 'active', NULL, NULL)`,
      )
      .run(
        deviceId,
        hostId,
        keyFacts.fingerprint,
        publicKeyPem,
        "Phone",
        PRIMARY_ORIGIN,
        nowIso,
        new Date(nowMs + 7 * 24 * 60 * 60_000).toISOString(),
        nowIso,
      );
    connection
      .prepare(
        `INSERT INTO remote_security_audit_projection (
           event_kind, host_id, device_id, protocol_version, credential_generation,
           source_class, result_category, reason_code, correlation_id, occurred_at
         ) VALUES ('device-approved', ?, ?, 1, 1, 'lan-private', 'approved', 'user-approved', ?, ?)`,
      )
      .run(hostId, deviceId, correlationId, nowIso);
    await gateway.start();

    // Every request goes to the second address's listener, as a dial of that address would.
    const dial = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const request = new Request(input, init);
      const headers = new Headers(request.headers);
      headers.set("host", new URL(request.url).host);
      const body = request.method === "GET" ? undefined : await request.text();
      return listenerOn("100.64.0.7")(
        new Request(request.url, {
          method: request.method,
          headers,
          ...(body === undefined ? {} : { body }),
        }),
        lanFacts,
      );
    };
    const device = createRemoteConnection({
      origin: SECOND_ORIGIN,
      webBuildVersion: "0.1.0",
      fetch: dial,
      deviceKey: {
        loadOrCreate: async () => ({ publicKeyPem, fingerprint: keyFacts.fingerprint }),
        current: async () => ({ publicKeyPem, fingerprint: keyFacts.fingerprint }),
        sign: async (payload) =>
          sign("sha256", Buffer.from(payload, "utf8"), {
            key: keys.privateKey,
            dsaEncoding: "ieee-p1363",
          }).toString("base64url"),
        clear: async () => undefined,
      },
      knownDevice: {
        hostId,
        deviceId,
        credentialGeneration: 1,
        hostKeyFingerprint: signing.hostKeyFingerprint,
      },
      now: () => nowMs,
    });
    // Hello, challenge, negotiation and session, all on the second address.
    await device.connect();
    const read = await device.authenticatedFetch({ method: "GET", path: "/api/projects" });
    expect(read.status).toBe(200);
    const again = await device.authenticatedFetch({ method: "GET", path: "/api/projects" });
    expect(again.status).toBe(200);
    expect(reads).toEqual(["/api/projects", "/api/projects"]);

    // Once the host no longer serves that address, the session made there no longer reads.
    await gateway.setRoutes([]);
    const after = await device.authenticatedFetch({ method: "GET", path: "/api/projects" });
    expect(after.status).toBe(401);
    expect(await after.json()).toMatchObject({ status: "rejected", category: "unauthorized" });
    expect(reads).toEqual(["/api/projects", "/api/projects"]);
    device.disconnect();
    await gateway.stop();
  });
});
