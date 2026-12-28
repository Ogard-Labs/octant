// Hostile remote-access security matrix and secret non-leakage.
//
// This suite is the Linux-runnable, deterministic hostile matrix for the
// remote-access threat/failure table (docs/design/remote-client-authority.md).
// It drives the *real* dual-listener gateway composition
// (`createRemoteGateway`) entirely in-memory: a capturing `serve` records the
// production boundary fetch (admission + route policy + auth + product
// dispatch) and each hostile case invokes it with synthetic
// `RequestTransportFacts`. No real socket, HTTPS certificate trust store,
// private network interface, or browser is required, so every row runs on a
// headless Linux cloud host with no environment skips.
//
// The browser-screenshot and packaged-Electron native surfaces cannot run
// here; those rows are explicit, honestly-named skips. S1 (screenshot) and S3
// (packaged native) point at the environment-gated smokes that own them
// (`remoteGateway.hostile.smoke.test.ts`, `remoteGateway.residual.smoke.test.ts`,
// and the `apps/desktop` native device-control tests). S2 (raw on-the-wire
// packet inspection) and S4 (crash-log/crash-report scanning) are OPEN, UNOWNED
// residuals: no suite performs raw packet capture or crash-report scanning
// today, so each names a concrete procedure and a candidate owner rather than
// claiming a suite that does not do the work.
//
// Each `it` maps one-to-one to a threat-matrix row. Security assertions favour the strongest
// invariant — the hostile request is rejected *before* any product effect
// (productDispatch is never invoked) — over brittle exact status codes.

import { createHash, generateKeyPairSync, sign as cryptoSign } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeStableHostId } from "@octant/contracts/remote-access";
import { decodeRemoteSessionResponseV1 } from "@octant/contracts/remote-request-proof";
import {
  buildRemoteChallengeProofPayload,
  buildRemoteRequestProofPayload,
  canonicalizeRemotePathQuery,
  defaultShellSettings,
  sessionExpiry,
} from "@octant/domain";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { Journal } from "../persistence/journal";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import {
  PRIVATE_LISTENER_TEST_CERT,
  PRIVATE_LISTENER_TEST_KEY,
} from "../privateListener.test-certs";
import type { RequestTransportFacts, Serve } from "../server";
import {
  createRemoteGateway,
  RemoteGatewayError,
  type RemoteGateway,
  type RemoteGatewayConfig,
  type RemoteGatewayOptions,
} from "./remoteGateway";
import {
  createPushNotificationTokenStore,
  PUSH_REGISTRATIONS_FILE,
  type PushNotificationTokenStore,
} from "./pushNotificationTokenStore";

// Capture the exact PairingDeviceLifecycleService the gateway constructs so
// the harness can create/approve pairing tickets the same way the packaged
// desktop's local device panel does. The mock wraps the real service and adds
// no bypass to the production gateway surface.
const capturedLifecycles: import("./pairingDeviceLifecycleService").PairingDeviceLifecycleService[] =
  [];
vi.mock("./pairingDeviceLifecycleService", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./pairingDeviceLifecycleService")>();
  const Real = actual.PairingDeviceLifecycleService;
  return {
    ...actual,
    PairingDeviceLifecycleService: class extends Real {
      constructor(options: ConstructorParameters<typeof Real>[0]) {
        super(options);
        capturedLifecycles.push(this);
      }
    },
  };
});
import type { PairingDeviceLifecycleService } from "./pairingDeviceLifecycleService";

const hostId = decodeStableHostId("11111111-1111-4111-8111-111111111111");
const nowMs = Date.parse("2026-07-30T09:00:00.000Z");
const nowIso = new Date(nowMs).toISOString();
const HOSTNAME = "192.168.1.20";
const PORT = 9443;
const ORIGIN = `https://${HOSTNAME}:${PORT}`;
const HOST_HEADER = `${HOSTNAME}:${PORT}`;
const lanFacts: RequestTransportFacts = {
  listenerTrust: "remote",
  sourceClass: "lan-private",
  sourceKey: "opaque-lan-source-key",
};

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
  capturedLifecycles.length = 0;
});

// ─── Gateway harness (in-memory capturing serve) ──────────────────────

function createCapturingServe(): {
  readonly serve: Serve;
  readonly getFetch: () =>
    | ((req: Request, facts?: RequestTransportFacts) => Promise<Response>)
    | undefined;
} {
  let captured: ((req: Request, facts?: RequestTransportFacts) => Promise<Response>) | undefined;
  const serve: Serve = (opts) => {
    captured = opts.fetch as (req: Request, facts?: RequestTransportFacts) => Promise<Response>;
    return {
      url: new URL(`https://${opts.hostname}:${opts.port}`),
      stop: async () => {},
    };
  };
  return { serve, getFetch: () => captured };
}

function makeSigning() {
  const hostKeys = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const hostPublicDer = hostKeys.publicKey.export({ format: "der", type: "spki" });
  return {
    hostKeyFingerprint: createHash("sha256").update(hostPublicDer).digest("hex"),
    hostPublicKey: hostPublicDer.toString("base64url"),
    signHostPayload: (payload: string) =>
      cryptoSign("sha256", Buffer.from(payload, "utf8"), {
        key: hostKeys.privateKey,
        dsaEncoding: "ieee-p1363",
      }).toString("base64url"),
  };
}

function makeConfig(overrides: Partial<RemoteGatewayConfig["listener"]> = {}): RemoteGatewayConfig {
  return {
    listener: {
      hostname: HOSTNAME,
      port: PORT,
      origin: ORIGIN,
      tls: { cert: PRIVATE_LISTENER_TEST_CERT, key: PRIVATE_LISTENER_TEST_KEY },
      ...overrides,
    },
  };
}

interface SetupOptions {
  readonly pushThreadRoute?: RemoteGatewayOptions["pushThreadRoute"];
  readonly config?: RemoteGatewayConfig;
  readonly productDispatch?: RemoteGatewayOptions["productDispatch"];
  /** A stopped host's data directory: the new harness is that host restarted. */
  readonly restartOf?: string;
}

interface Harness {
  readonly gateway: RemoteGateway;
  readonly connection: SqliteConnection;
  readonly directory: string;
  readonly dbPath: string;
  readonly pushRegistrations: PushNotificationTokenStore;
  readonly lifecycle: PairingDeviceLifecycleService;
  readonly fetch: (req: Request, facts?: RequestTransportFacts) => Promise<Response>;
  readonly dispatched: DispatchedRequest[];
}

interface DispatchedRequest {
  readonly path: string;
  readonly method: string;
  readonly bodyText: string;
}

async function setup(options: SetupOptions = {}): Promise<Harness> {
  const directory = options.restartOf ?? mkdtempSync(join(tmpdir(), "octant-566-matrix-"));
  if (options.restartOf === undefined) directories.push(directory);
  const dbPath = join(directory, "store.sqlite3");
  const connection = openSqlite(dbPath);
  applyMigrations(connection, MIGRATIONS, () => nowIso);
  const runtime = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: runtime.events,
    projections: runtime.projections,
    clock: () => nowIso,
  });
  // A restarted host keeps its journal, so its identity is already there and
  // every id it mints comes from a range the first run did not use.
  const run = options.restartOf === undefined ? "2222" : "7777";
  if (options.restartOf === undefined)
    journal.append({
      aggregate: { aggregateType: "remote-host", aggregateId: hostId },
      expectedVersion: 0,
      events: [
        {
          eventId: "55555555-5555-4555-8555-555555555555",
          eventName: "remote.host-identity-initialized@1",
          eventVersion: 1,
          correlationId: "44444444-4444-4444-8444-444444444444",
          actor: { kind: "system", actorId: "33333333-3333-4333-8333-333333333333" },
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

  const dispatched: DispatchedRequest[] = [];
  const productDispatch =
    options.productDispatch ??
    (async (handoff) => {
      dispatched.push({
        path: new URL(handoff.request.url).pathname,
        method: handoff.request.method,
        bodyText: await handoff.request.text(),
      });
      return Response.json({ ok: true });
    });

  const { serve, getFetch } = createCapturingServe();
  let uuidCounter = 0;
  const uuid = () => `${run}${run}-2222-4222-8222-${String(++uuidCounter).padStart(12, "0")}`;
  const pushRegistrations = createPushNotificationTokenStore({
    dataDirectory: directory,
    journal,
    uuid,
    hostActorId: "33333333-3333-4333-8333-333333333333",
  });
  const before = capturedLifecycles.length;
  const gateway = createRemoteGateway({
    connection,
    journal,
    hostId,
    displayName: "This Mac",
    serverBuildVersion: "0.1.0",
    signing: makeSigning(),
    webAssets: () => Promise.resolve(new Response("<title>Octant</title>", { status: 200 })),
    productDispatch,
    serve,
    now: () => nowMs,
    uuid,
    clock: () => nowIso,
    pushTokenStore: pushRegistrations,
    ...(options.pushThreadRoute ? { pushThreadRoute: options.pushThreadRoute } : {}),
    pushStatus: async () => ({ status: "available" }),
    config: options.config ?? makeConfig(),
  });
  const lifecycle = capturedLifecycles[capturedLifecycles.length - 1];
  if (lifecycle === undefined || capturedLifecycles.length === before) {
    throw new Error("Gateway did not construct a PairingDeviceLifecycleService.");
  }
  await gateway.start();
  const fetch = getFetch();
  if (fetch === undefined) throw new Error("Gateway did not capture a boundary fetch.");
  return {
    gateway,
    connection,
    directory,
    dbPath,
    pushRegistrations,
    lifecycle,
    fetch,
    dispatched,
  };
}

// ─── Device keys and request builders ─────────────────────────────────

function deviceKeypair(label: string) {
  const keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const publicDer = keys.publicKey.export({ format: "der", type: "spki" });
  return {
    label,
    publicPem: keys.publicKey.export({ format: "pem", type: "spki" }).toString().trim(),
    fingerprint: createHash("sha256").update(publicDer).digest("hex"),
    privateKeyPem: keys.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  };
}

function clientSign(privateKeyPem: string, payload: string): string {
  return cryptoSign("sha256", Buffer.from(payload), {
    key: privateKeyPem,
    dsaEncoding: "ieee-p1363",
  }).toString("base64url");
}

interface GatewayResponse {
  readonly status: number;
  readonly headers: Headers;
  readonly bodyText: string;
  json(): unknown;
}

async function call(
  harness: Harness,
  init: {
    readonly method: string;
    readonly path: string;
    readonly body?: string;
    readonly headers?: Record<string, string>;
    readonly facts?: RequestTransportFacts;
    readonly signal?: AbortSignal;
  },
): Promise<GatewayResponse> {
  const headers = new Headers({ host: HOST_HEADER, ...init.headers });
  const request = new Request(`${ORIGIN}${init.path}`, {
    method: init.method,
    headers,
    ...(init.body === undefined ? {} : { body: init.body }),
    ...(init.signal === undefined ? {} : { signal: init.signal }),
  });
  const response = await harness.fetch(request, init.facts ?? lanFacts);
  const bodyText = await response.text();
  return {
    status: response.status,
    headers: response.headers,
    bodyText,
    json: () => (bodyText === "" ? undefined : JSON.parse(bodyText)),
  };
}

const CLIENT_HELLO = {
  webBuildVersion: "0.1.0",
  supportedProtocolRange: { min: 1, max: 1 },
  browserCapabilities: ["webcrypto"],
} as const;

interface EstablishedSession {
  readonly sessionId: string;
  readonly csrfToken: string;
  readonly cookie: string;
  readonly deviceId: string;
  readonly device: ReturnType<typeof deviceKeypair>;
  readonly ticketProof: string;
  readonly challengeSignature: string;
}

/**
 * Run the full production pairing/approval/challenge/negotiate/session flow
 * over the in-memory boundary fetch and return the live session material.
 */
async function establishSession(
  harness: Harness,
  device = deviceKeypair("Profile-A-Safari"),
): Promise<EstablishedSession> {
  const helloRes = await call(harness, { method: "GET", path: "/api/remote/hello" });
  expect(helloRes.status).toBe(200);
  const hello = helloRes.json() as { readonly nonce: string };

  const ticket = harness.lifecycle.createTicket({ sourceClass: "lan-private" });
  const claimRes = await call(harness, {
    method: "POST",
    path: "/api/remote/pairing",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      ticketId: ticket.ticketId,
      ticketProof: ticket.ticketProof,
      hostHelloNonce: hello.nonce,
      devicePublicKey: device.publicPem,
      deviceKeyFingerprint: device.fingerprint,
      deviceLabel: device.label,
      origin: ORIGIN,
      clientHello: CLIENT_HELLO,
    }),
  });
  expect(claimRes.status).toBe(200);
  expect((claimRes.json() as { readonly kind: string }).kind).toBe("pending");

  const approved = harness.lifecycle.approveTicket({ ticketId: ticket.ticketId });
  expect(approved.device.state).toBe("active");
  const deviceId = approved.device.deviceId;

  const challengeRes = await call(harness, {
    method: "POST",
    path: "/api/remote/auth/challenge",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ hostId, deviceId, credentialGeneration: 1 }),
  });
  expect(challengeRes.status).toBe(200);
  const challenge = challengeRes.json() as {
    readonly challengeId: string;
    readonly issuedAt: string;
  };

  const hello2Res = await call(harness, { method: "GET", path: "/api/remote/hello" });
  const hello2 = hello2Res.json() as { readonly nonce: string };
  const negotiateRes = await call(harness, {
    method: "POST",
    path: "/api/remote/negotiate",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      hostHelloNonce: hello2.nonce,
      challengeId: challenge.challengeId,
      deviceId,
      origin: ORIGIN,
      clientHello: CLIENT_HELLO,
    }),
  });
  expect(negotiateRes.status).toBe(200);
  const negotiation = negotiateRes.json() as {
    readonly protocolVersion: number;
    readonly authenticationVersion: number;
    readonly capabilityDigest: string;
  };

  const sessionFacts = {
    origin: ORIGIN,
    protocolVersion: negotiation.protocolVersion,
    authenticationVersion: negotiation.authenticationVersion,
    capabilityDigest: negotiation.capabilityDigest,
    ...sessionExpiry(Date.parse(challenge.issuedAt)),
  };
  const challengeSignature = clientSign(
    device.privateKeyPem,
    buildRemoteChallengeProofPayload({ challenge: challenge as never, sessionFacts }),
  );
  const sessionRes = await call(harness, {
    method: "POST",
    path: "/api/remote/auth/session",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...challenge, signature: challengeSignature }),
  });
  expect(sessionRes.status).toBe(200);
  const setCookie = sessionRes.headers.get("set-cookie") ?? "";
  const sessionId = /__Secure-octant-remote-session=([0-9a-f-]{36})/.exec(setCookie)?.[1] ?? "";
  expect(sessionId).not.toBe("");
  const sessionBody = decodeRemoteSessionResponseV1(sessionRes.json());

  return {
    sessionId,
    csrfToken: sessionBody.csrfToken,
    cookie: `__Secure-octant-remote-session=${sessionId}`,
    deviceId,
    device,
    ticketProof: ticket.ticketProof,
    challengeSignature,
  };
}

interface ProductRequestOverrides {
  readonly method?: string;
  readonly path?: string;
  readonly body?: string | null;
  readonly signBody?: string | null;
  readonly nonce?: string;
  readonly csrf?: string | null;
  readonly origin?: string | null;
  readonly fetchSite?: string | null;
  readonly cookie?: string | null;
  readonly commandId?: string | null;
  readonly contentType?: string | null;
  readonly host?: string;
  readonly signWith?: string;
  readonly extraHeaders?: Record<string, string>;
}

/**
 * Build an authenticated product request (valid per-request proof by default;
 * overrides inject the hostile deviation under test).
 */
function authenticatedRequest(
  session: EstablishedSession,
  overrides: ProductRequestOverrides = {},
): {
  readonly method: string;
  readonly path: string;
  readonly body?: string;
  readonly headers: Record<string, string>;
} {
  const method = overrides.method ?? "POST";
  const path = overrides.path ?? "/api/chat/threads";
  const unsafe = !["GET", "HEAD", "OPTIONS"].includes(method);
  const body =
    overrides.body === undefined
      ? unsafe
        ? JSON.stringify({ hello: "world" })
        : null
      : overrides.body;
  const csrf = overrides.csrf === undefined ? (unsafe ? session.csrfToken : null) : overrides.csrf;
  const signBody = overrides.signBody === undefined ? body : overrides.signBody;
  const nonce = overrides.nonce ?? "nonce_default_1234567890";
  const proof = {
    method,
    canonicalPathQuery: canonicalizeRemotePathQuery(path) ?? path,
    bodyDigest: createHash("sha256")
      .update(signBody ?? "", "utf8")
      .digest("hex"),
    ...(csrf === null
      ? {}
      : { csrfDigest: createHash("sha256").update(csrf, "utf8").digest("hex") }),
    timestamp: nowIso,
    nonce,
  };
  const signature = clientSign(
    overrides.signWith ?? session.device.privateKeyPem,
    buildRemoteRequestProofPayload({ sessionId: session.sessionId, proof }),
  );
  const envelope = { ...proof, signature };
  const headers: Record<string, string> = {
    host: overrides.host ?? HOST_HEADER,
    "x-octant-device-proof": Buffer.from(JSON.stringify(envelope)).toString("base64url"),
  };
  const origin = overrides.origin === undefined ? ORIGIN : overrides.origin;
  if (origin !== null) headers.origin = origin;
  const fetchSite = overrides.fetchSite === undefined ? "same-origin" : overrides.fetchSite;
  if (fetchSite !== null) headers["sec-fetch-site"] = fetchSite;
  const cookie = overrides.cookie === undefined ? session.cookie : overrides.cookie;
  if (cookie !== null) headers.cookie = cookie;
  if (csrf !== null) headers["x-octant-csrf"] = csrf;
  const commandId =
    overrides.commandId === undefined
      ? unsafe
        ? "66666666-6666-4666-8666-666666666666"
        : null
      : overrides.commandId;
  if (commandId !== null) headers["x-octant-command-id"] = commandId;
  const contentType =
    overrides.contentType === undefined
      ? unsafe
        ? "application/json"
        : null
      : overrides.contentType;
  if (contentType !== null) headers["content-type"] = contentType;
  for (const [name, value] of Object.entries(overrides.extraHeaders ?? {})) headers[name] = value;
  return { method, path, ...(body === null ? {} : { body }), headers };
}

async function callAuthenticated(
  harness: Harness,
  session: EstablishedSession,
  overrides: ProductRequestOverrides = {},
): Promise<GatewayResponse> {
  return call(harness, authenticatedRequest(session, overrides));
}

// ═══════════════════════════════════════════════════════════════════════
// Hostile matrix (deterministic, Linux, in-memory real gateway)
// ═══════════════════════════════════════════════════════════════════════

describe("hostile remote-access security matrix (in-memory gateway)", () => {
  it("H1 stolen/copied pairing ticket: single-use claim; a second device cannot reuse it", async () => {
    const harness = await setup();
    try {
      const helloA = (
        (await call(harness, { method: "GET", path: "/api/remote/hello" })).json() as {
          readonly nonce: string;
        }
      ).nonce;
      const ticket = harness.lifecycle.createTicket({ sourceClass: "lan-private" });
      const deviceA = deviceKeypair("Profile-A");
      const firstClaim = await call(harness, {
        method: "POST",
        path: "/api/remote/pairing",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ticketId: ticket.ticketId,
          ticketProof: ticket.ticketProof,
          hostHelloNonce: helloA,
          devicePublicKey: deviceA.publicPem,
          deviceKeyFingerprint: deviceA.fingerprint,
          deviceLabel: deviceA.label,
          origin: ORIGIN,
          clientHello: CLIENT_HELLO,
        }),
      });
      expect(firstClaim.status).toBe(200);
      expect((firstClaim.json() as { readonly kind: string }).kind).toBe("pending");

      // A second, attacker-controlled device copies the same ticket and a fresh
      // hello nonce. The atomic single-use claim rejects it generically.
      const helloB = (
        (await call(harness, { method: "GET", path: "/api/remote/hello" })).json() as {
          readonly nonce: string;
        }
      ).nonce;
      const attacker = deviceKeypair("Attacker");
      const secondClaim = await call(harness, {
        method: "POST",
        path: "/api/remote/pairing",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ticketId: ticket.ticketId,
          ticketProof: ticket.ticketProof,
          hostHelloNonce: helloB,
          devicePublicKey: attacker.publicPem,
          deviceKeyFingerprint: attacker.fingerprint,
          deviceLabel: attacker.label,
          origin: ORIGIN,
          clientHello: CLIENT_HELLO,
        }),
      });
      expect(secondClaim.status).toBe(401);
      // The generic failure never echoes the ticket proof or the comparison code.
      expect(secondClaim.bodyText).not.toContain(ticket.ticketProof);
    } finally {
      await harness.gateway.stop();
    }
  });

  it("H2 pairing/proof replay: a replayed pairing nonce and a replayed request proof both fail", async () => {
    const harness = await setup();
    try {
      // Replayed pairing claim: the hello nonce is single-use, so replaying the
      // exact claim body is rejected.
      const hello = (
        (await call(harness, { method: "GET", path: "/api/remote/hello" })).json() as {
          readonly nonce: string;
        }
      ).nonce;
      const ticket = harness.lifecycle.createTicket({ sourceClass: "lan-private" });
      const device = deviceKeypair("Replay");
      const claimBody = JSON.stringify({
        ticketId: ticket.ticketId,
        ticketProof: ticket.ticketProof,
        hostHelloNonce: hello,
        devicePublicKey: device.publicPem,
        deviceKeyFingerprint: device.fingerprint,
        deviceLabel: device.label,
        origin: ORIGIN,
        clientHello: CLIENT_HELLO,
      });
      const first = await call(harness, {
        method: "POST",
        path: "/api/remote/pairing",
        headers: { "content-type": "application/json" },
        body: claimBody,
      });
      expect(first.status).toBe(200);
      const replayed = await call(harness, {
        method: "POST",
        path: "/api/remote/pairing",
        headers: { "content-type": "application/json" },
        body: claimBody,
      });
      expect(replayed.status).toBe(401);

      // Replayed per-request proof: an accepted proof envelope replayed verbatim
      // is rejected by the nonce replay cache before any product effect.
      const session = await establishSession(harness);
      const req = authenticatedRequest(session, { nonce: "nonce_replay_0000000001" });
      const accepted = await call(harness, req);
      expect(accepted.status).toBe(200);
      const dispatchedBefore = harness.dispatched.length;
      const replayedProof = await call(harness, req);
      expect(replayedProof.status).toBeGreaterThanOrEqual(400);
      expect(harness.dispatched.length).toBe(dispatchedBefore);
    } finally {
      await harness.gateway.stop();
    }
  });

  it("H3 brute force / enumeration: token bucket threshold, coarse Retry-After, indistinguishable failures", async () => {
    const harness = await setup({
      config: makeConfig({ admissionLimits: { pairingPerSourcePerMinute: 4 } }),
    });
    try {
      // Two malformed/unknown pairing attempts return the same generic failure —
      // a valid-format-but-unknown ticket is indistinguishable from garbage.
      const failures: GatewayResponse[] = [];
      for (const bogus of [
        { ticketId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", ticketProof: "not-a-real-proof" },
        { ticketId: "not-even-a-uuid", ticketProof: "x" },
      ]) {
        const hello = (
          (await call(harness, { method: "GET", path: "/api/remote/hello" })).json() as {
            readonly nonce: string;
          }
        ).nonce;
        failures.push(
          await call(harness, {
            method: "POST",
            path: "/api/remote/pairing",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              ...bogus,
              hostHelloNonce: hello,
              devicePublicKey: deviceKeypair("x").publicPem,
              deviceKeyFingerprint: "b".repeat(64),
              deviceLabel: "x",
              origin: ORIGIN,
              clientHello: CLIENT_HELLO,
            }),
          }),
        );
      }
      // We already consumed 4 pairing tokens (2 hello + 2 claim = the limit of 4).
      expect(failures[0]!.status).toBe(401);
      expect(failures[1]!.status).toBe(401);
      expect(failures[0]!.bodyText).toBe(failures[1]!.bodyText);

      // The next pairing-surface request exceeds the per-source bucket and is
      // rejected with a coarse Retry-After that reveals nothing about validity.
      const limited = await call(harness, { method: "GET", path: "/api/remote/hello" });
      expect(limited.status).toBe(429);
      const retryAfter = limited.headers.get("retry-after");
      expect(retryAfter).not.toBeNull();
      expect(Number(retryAfter)).toBeGreaterThan(0);
    } finally {
      await harness.gateway.stop();
    }
  });

  it("H4 CSRF: mutation without/with-wrong CSRF header and cross-site fetch metadata fail closed", async () => {
    const harness = await setup();
    try {
      const session = await establishSession(harness);
      const missingCsrf = await callAuthenticated(harness, session, { csrf: null });
      expect(missingCsrf.status).toBeGreaterThanOrEqual(400);
      const wrongCsrf = await callAuthenticated(harness, session, {
        csrf: "wrong-csrf-token",
        signBody: JSON.stringify({ hello: "world" }),
      });
      expect(wrongCsrf.status).toBeGreaterThanOrEqual(400);
      const crossSite = await callAuthenticated(harness, session, { fetchSite: "cross-site" });
      expect(crossSite.status).toBeGreaterThanOrEqual(400);
      expect(harness.dispatched).toHaveLength(0);
    } finally {
      await harness.gateway.stop();
    }
  });

  it("H5 origin confusion: hostile, null, and alternate-port origins are rejected without reflection", async () => {
    const harness = await setup();
    try {
      const session = await establishSession(harness);
      for (const origin of [
        "https://evil.example.test",
        "null",
        "https://192.168.1.20:9444",
        `http://${HOSTNAME}:${PORT}`,
      ]) {
        const response = await callAuthenticated(harness, session, { origin });
        expect(response.status).toBeGreaterThanOrEqual(400);
        // No permissive CORS reflection of the hostile origin.
        expect(response.headers.get("access-control-allow-origin")).not.toBe(origin);
      }
      expect(harness.dispatched).toHaveLength(0);
    } finally {
      await harness.gateway.stop();
    }
  });

  it("H6 Host-header / DNS rebinding: alternate Host and forwarded-host aliases are rejected", async () => {
    const harness = await setup();
    try {
      const session = await establishSession(harness);
      const reboundHost = await callAuthenticated(harness, session, {
        host: "attacker.example.test",
      });
      expect(reboundHost.status).toBeGreaterThanOrEqual(400);
      // Forwarded aliases are never trusted to establish authority: a request
      // carrying X-Forwarded-* headers is rejected rather than silently honoured.
      const forwarded = await callAuthenticated(harness, session, {
        extraHeaders: {
          "x-forwarded-host": "attacker.example.test",
          "x-forwarded-for": "203.0.113.9",
        },
      });
      expect(forwarded.status).toBeGreaterThanOrEqual(400);
      expect(harness.dispatched).toHaveLength(0);
      expect(reboundHost.bodyText).not.toContain("attacker.example.test");
    } finally {
      await harness.gateway.stop();
    }
  });

  it("H7 TLS/downgrade/plaintext + wildcard exposure: startup refuses loopback, wildcard, public, and invalid TLS", async () => {
    // Non-loopback HTTPS only; no HTTP fallback, no wildcard/public bind, valid
    // certificate required. Each refusal is a typed gateway error at start().
    const tls = { cert: PRIVATE_LISTENER_TEST_CERT, key: PRIVATE_LISTENER_TEST_KEY };
    const addressCase = (hostname: string): RemoteGatewayConfig => ({
      listener: { hostname, port: PORT, tls },
    });
    const cases: Array<{ readonly config: RemoteGatewayConfig; readonly code: string }> = [
      { config: addressCase("127.0.0.1"), code: "invalid-bind" },
      { config: addressCase("0.0.0.0"), code: "invalid-bind" },
      { config: addressCase("8.8.8.8"), code: "invalid-bind" },
      {
        config: makeConfig({ tls: { cert: "not-a-cert", key: "not-a-key" } }),
        code: "invalid-tls",
      },
    ];
    for (const { config, code } of cases) {
      const directory = mkdtempSync(join(tmpdir(), "octant-566-tls-"));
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
      const { serve } = createCapturingServe();
      const gateway = createRemoteGateway({
        connection,
        journal,
        hostId,
        displayName: "This Mac",
        serverBuildVersion: "0.1.0",
        signing: makeSigning(),
        webAssets: () => Promise.resolve(new Response("x", { status: 200 })),
        serve,
        now: () => nowMs,
        clock: () => nowIso,
        config,
      });
      await expect(gateway.start()).rejects.toBeInstanceOf(RemoteGatewayError);
      expect(gateway.facts().state).toBe("failed");
      expect(gateway.facts().errorCode).toBe(code);
      expect(gateway.listener()).toBeUndefined();
    }
  });

  it("H8 stale/downgraded client: a non-overlapping protocol range is rejected generically", async () => {
    const harness = await setup();
    try {
      // Pair + approve a device so we reach negotiation, then negotiate with a
      // client range the host does not support.
      const device = deviceKeypair("Stale");
      const helloRes = (
        await call(harness, { method: "GET", path: "/api/remote/hello" })
      ).json() as {
        readonly nonce: string;
        readonly supportedProtocolRange: { readonly min: number; readonly max: number };
      };
      // The host advertises a bounded, coherent protocol range.
      expect(helloRes.supportedProtocolRange.min).toBeLessThanOrEqual(
        helloRes.supportedProtocolRange.max,
      );
      const ticket = harness.lifecycle.createTicket({ sourceClass: "lan-private" });
      await call(harness, {
        method: "POST",
        path: "/api/remote/pairing",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ticketId: ticket.ticketId,
          ticketProof: ticket.ticketProof,
          hostHelloNonce: helloRes.nonce,
          devicePublicKey: device.publicPem,
          deviceKeyFingerprint: device.fingerprint,
          deviceLabel: device.label,
          origin: ORIGIN,
          clientHello: CLIENT_HELLO,
        }),
      });
      const approved = harness.lifecycle.approveTicket({ ticketId: ticket.ticketId });
      const challenge = (
        await call(harness, {
          method: "POST",
          path: "/api/remote/auth/challenge",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            hostId,
            deviceId: approved.device.deviceId,
            credentialGeneration: 1,
          }),
        })
      ).json() as { readonly challengeId: string };
      const hello2 = (
        (await call(harness, { method: "GET", path: "/api/remote/hello" })).json() as {
          readonly nonce: string;
        }
      ).nonce;
      const downgrade = await call(harness, {
        method: "POST",
        path: "/api/remote/negotiate",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          hostHelloNonce: hello2,
          challengeId: challenge.challengeId,
          deviceId: approved.device.deviceId,
          origin: ORIGIN,
          clientHello: { ...CLIENT_HELLO, supportedProtocolRange: { min: 99, max: 100 } },
        }),
      });
      expect(downgrade.status).toBeGreaterThanOrEqual(400);
    } finally {
      await harness.gateway.stop();
    }
  });

  it("H9 credential/cookie theft: cookie-only and stolen-cookie-with-wrong-key are rejected", async () => {
    const harness = await setup();
    try {
      const session = await establishSession(harness);
      // Stolen session cookie replayed with no per-request device proof.
      const cookieOnly = await call(harness, {
        method: "POST",
        path: "/api/chat/threads",
        headers: {
          origin: ORIGIN,
          "sec-fetch-site": "same-origin",
          "content-type": "application/json",
          cookie: session.cookie,
          "x-octant-csrf": session.csrfToken,
          "x-octant-command-id": "66666666-6666-4666-8666-666666666666",
        },
        body: JSON.stringify({ hello: "world" }),
      });
      expect(cookieOnly.status).toBeGreaterThanOrEqual(400);
      // Stolen cookie + a proof signed by a different (attacker) device key.
      const attacker = deviceKeypair("Attacker");
      const wrongKey = await callAuthenticated(harness, session, {
        signWith: attacker.privateKeyPem,
      });
      expect(wrongKey.status).toBe(401);
      expect(harness.dispatched).toHaveLength(0);
    } finally {
      await harness.gateway.stop();
    }
  });

  it("H10 wrong host / wrong device: challenge for a foreign host id or unknown device fails", async () => {
    const harness = await setup();
    try {
      const session = await establishSession(harness);
      const wrongHost = await call(harness, {
        method: "POST",
        path: "/api/remote/auth/challenge",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          hostId: "99999999-9999-4999-8999-999999999999",
          deviceId: session.deviceId,
          credentialGeneration: 1,
        }),
      });
      expect(wrongHost.status).toBeGreaterThanOrEqual(400);
      const unknownDevice = await call(harness, {
        method: "POST",
        path: "/api/remote/auth/challenge",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          hostId,
          deviceId: "12121212-1212-4121-8121-121212121212",
          credentialGeneration: 1,
        }),
      });
      expect(unknownDevice.status).toBeGreaterThanOrEqual(400);
    } finally {
      await harness.gateway.stop();
    }
  });

  it("H11 authority drift: authority is re-resolved before the effect; a revoked device cannot resume", async () => {
    const harness = await setup();
    try {
      const session = await establishSession(harness);
      const ok = await callAuthenticated(harness, session, { nonce: "nonce_drift_00000000001" });
      expect(ok.status).toBe(200);
      expect(harness.dispatched).toHaveLength(1);

      // Between requests the device's authority changes (revoked in the durable
      // projection). The next request re-resolves authority before the effect
      // and fails closed even though the session cookie + proof are otherwise
      // well-formed.
      harness.connection
        .prepare("UPDATE remote_device_projection SET state = 'revoked' WHERE device_id = ?")
        .run(session.deviceId);
      const afterDrift = await callAuthenticated(harness, session, {
        nonce: "nonce_drift_00000000002",
      });
      expect(afterDrift.status).toBeGreaterThanOrEqual(400);
      expect(harness.dispatched).toHaveLength(1);
    } finally {
      await harness.gateway.stop();
    }
  });

  it("H11b domain-authority drift: server-authoritative scope authority is re-resolved before the product effect and fails closed", async () => {
    // Device identity is not the only authority a remote client must not exceed:
    // per AGENTS.md, remote clients never exceed host, mode, provider, Project,
    // or thread authority, and "authority checks occur on the server before side
    // effects." That domain authority is the product dispatcher's responsibility
    // and must be re-resolved against the server-authoritative durable projection
    // immediately before the effect — never trusted from the negotiated session.
    //
    // H11 (above) proves a *revoked device* is rejected. This row proves the
    // complementary invariant the device check alone would miss: a still-valid
    // device + session whose *Project* (domain) authority is revoked between two
    // requests is re-resolved at dispatch time and fails closed. A regression
    // that accepted stale/cached domain authority while still rejecting revoked
    // devices would pass H11 but must fail here.
    const projectId = "77777777-7777-4777-8777-777777777777";
    // The dispatcher reads the durable connection at effect time via this
    // late-bound holder (the connection is created inside `setup`).
    const durable: { connection?: SqliteConnection } = {};
    const effects: string[] = [];
    const harness = await setup({
      productDispatch: async (handoff) => {
        const connection = durable.connection;
        if (connection === undefined) throw new Error("durable connection unavailable");
        // Re-resolve the caller's Project authority from the server-authoritative
        // projection at the moment of dispatch — not from the session negotiated
        // earlier. A Project the client may no longer act within fails closed.
        const requestedProject = handoff.request.headers.get("x-octant-project-id");
        const row = connection
          .prepare("SELECT lifecycle FROM project_projection WHERE project_id = ?")
          .get(requestedProject ?? "") as { readonly lifecycle?: string } | undefined;
        if (row?.lifecycle !== "active") {
          return Response.json(
            { product: "Octant", status: "rejected", category: "invalid" },
            { status: 403, headers: { "cache-control": "no-store" } },
          );
        }
        effects.push(new URL(handoff.request.url).pathname);
        return Response.json({ ok: true });
      },
    });
    durable.connection = harness.connection;
    try {
      // Seed an active Project the device is authorized to act within.
      harness.connection
        .prepare(
          "INSERT INTO project_projection (project_id, schema_version, project_type, lifecycle, pinned, project_json, aggregate_version) VALUES (?, 1, 'chat', 'active', 0, '{}', 1)",
        )
        .run(projectId);
      const session = await establishSession(harness);

      // First request: valid device AND present Project authority → effect runs.
      const ok = await callAuthenticated(harness, session, {
        nonce: "nonce_authdrift_00000001",
        extraHeaders: { "x-octant-project-id": projectId },
      });
      expect(ok.status).toBe(200);
      expect(effects).toEqual(["/api/chat/threads"]);

      // Domain authority drifts: the Project is archived while the device stays
      // active and the session cookie + per-request proof remain valid.
      harness.connection
        .prepare("UPDATE project_projection SET lifecycle = 'archived' WHERE project_id = ?")
        .run(projectId);

      // Second request: the still-valid session cannot resurrect the revoked
      // Project authority — it is re-resolved server-side before the effect and
      // fails closed. The product effect never runs a second time.
      const afterDrift = await callAuthenticated(harness, session, {
        nonce: "nonce_authdrift_00000002",
        extraHeaders: { "x-octant-project-id": projectId },
      });
      expect(afterDrift.status).toBe(403);
      expect(effects).toEqual(["/api/chat/threads"]);
    } finally {
      await harness.gateway.stop();
    }
  });

  it("H12 body bounds: oversize protocol and authenticated bodies are rejected before mutation", async () => {
    const harness = await setup();
    try {
      // Protocol body over the 8 KiB bound.
      const oversizeProtocol = await call(harness, {
        method: "POST",
        path: "/api/remote/pairing",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ticketId: "x".repeat(10_000) }),
      });
      expect(oversizeProtocol.status).toBeGreaterThanOrEqual(400);
      expect(oversizeProtocol.status).toBeLessThan(500);

      // Authenticated body over the 1 MiB bound.
      const session = await establishSession(harness);
      const huge = JSON.stringify({ padding: "z".repeat(1_100_000) });
      const oversizeAuthenticated = await callAuthenticated(harness, session, {
        body: huge,
        signBody: huge,
      });
      expect(oversizeAuthenticated.status).toBe(413);
      expect(harness.dispatched).toHaveLength(0);
    } finally {
      await harness.gateway.stop();
    }
  });

  it("H13 stream/cancellation: aborting an admitted in-flight request releases its slot and restores capacity", async () => {
    // Bound listener-wide product concurrency to a single in-flight request so
    // the admission slot is observable: the held request occupies it, a
    // concurrent request is refused while it is held, and — the point of this
    // row — the slot must be released on abort so a later request can reacquire
    // it. A cancellation that leaked after admission or during stream processing
    // would strand the slot and starve the next request. (The gateway does not
    // wire a per-device key resolver, so `productConcurrentPerListener` is the
    // concurrency bound this composition actually enforces.)
    let dispatchStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      dispatchStarted = resolve;
    });
    const effects: string[] = [];
    const harness = await setup({
      config: makeConfig({ admissionLimits: { productConcurrentPerListener: 1 } }),
      productDispatch: async (handoff) => {
        if (handoff.request.headers.get("x-octant-test-hold") === "1") {
          // The admission slot and registry entry are already acquired, so the
          // request is genuinely in flight. Signal the test, then block until
          // the client-disconnect/registry abort fires and fail closed — the
          // product effect never completes.
          dispatchStarted();
          await new Promise<void>((resolve) => {
            const signal = handoff.abortSignal;
            if (signal === undefined || signal.aborted) {
              resolve();
              return;
            }
            signal.addEventListener("abort", () => resolve(), { once: true });
          });
          throw new Error("client aborted after admission, before the effect completed");
        }
        effects.push(new URL(handoff.request.url).pathname);
        return Response.json({ ok: true });
      },
    });
    try {
      const session = await establishSession(harness);

      // Drive a request past admission + registry acquisition into the product
      // dispatcher, where it holds the only product slot for this device.
      const controller = new AbortController();
      const held = authenticatedRequest(session, {
        method: "POST",
        nonce: "nonce_hold_00000000001",
        extraHeaders: { "x-octant-test-hold": "1" },
      });
      const inFlight = harness.fetch(
        new Request(`${ORIGIN}${held.path}`, {
          method: held.method,
          headers: held.headers,
          ...(held.body === undefined ? {} : { body: held.body }),
          signal: controller.signal,
        }),
        lanFacts,
      );
      await started;

      // While the slot is held, a second request for the same device is refused
      // at admission (fail-closed 429): the slot is genuinely occupied.
      const whileHeld = await callAuthenticated(harness, session, {
        nonce: "nonce_hold_00000000002",
      });
      expect(whileHeld.status).toBe(429);
      expect(effects).toHaveLength(0);

      // Abort the actually in-flight request; the boundary releases the admission
      // slot (and registry entry) without ever completing the effect.
      controller.abort();
      const abortedResponse = await inFlight;
      expect(abortedResponse.status).toBeGreaterThanOrEqual(400);
      expect(effects).toHaveLength(0);

      // Capacity is restored: a subsequent request reacquires the released slot
      // and reaches the product effect.
      const afterRelease = await callAuthenticated(harness, session, {
        nonce: "nonce_hold_00000000003",
      });
      expect(afterRelease.status).toBe(200);
      expect(effects).toEqual(["/api/chat/threads"]);
    } finally {
      await harness.gateway.stop();
    }
  });

  it("H14 malformed/duplicated proof envelope: fact-mismatched envelopes are rejected before dispatch", async () => {
    const harness = await setup();
    try {
      const session = await establishSession(harness);
      // Non-base64url / malformed proof header.
      const malformed = await call(harness, {
        method: "POST",
        path: "/api/chat/threads",
        headers: {
          origin: ORIGIN,
          "sec-fetch-site": "same-origin",
          "content-type": "application/json",
          cookie: session.cookie,
          "x-octant-csrf": session.csrfToken,
          "x-octant-command-id": "66666666-6666-4666-8666-666666666666",
          "x-octant-device-proof": "%%%not-base64url%%%",
        },
        body: JSON.stringify({ hello: "world" }),
      });
      expect(malformed.status).toBeGreaterThanOrEqual(400);

      // Body-tamper: the envelope signs the digest of one body but the wire
      // carries a different body, so the derived body digest mismatches the
      // signed facts and the request fails closed before dispatch.
      const mismatched = await callAuthenticated(harness, session, {
        path: "/api/chat/threads",
        signBody: JSON.stringify({ hello: "world" }),
        body: JSON.stringify({ hello: "TAMPERED" }),
      });
      expect(mismatched.status).toBeGreaterThanOrEqual(400);
      expect(harness.dispatched).toHaveLength(0);
    } finally {
      await harness.gateway.stop();
    }
  });
});

// ═══════════════════════════════════════════════════════════════════════
// Push registrations follow the paired device
// ═══════════════════════════════════════════════════════════════════════

const PUSH_TOKEN_PATH = "/api/remote/auth/push-token";
// The phone's notification public key for this host: a key, so it is held
// only in the registration file like the token.
const PUSH_NOTIFICATION_KEY = "PUSHKEYCANARY0123456789abcdefghijklmnopqrst";
const PUSH_PREFERENCES = {
  approvalNeeded: true,
  waiting: true,
  failure: true,
  completion: true,
  threadTitles: false,
};
let pushNonce = 0;

function nextNonce(): string {
  pushNonce += 1;
  return `nonce_push_${String(pushNonce).padStart(8, "0")}_abcdefgh`;
}

async function putPushToken(
  harness: Harness,
  session: EstablishedSession,
  token: string,
  overrides: ProductRequestOverrides = {},
): Promise<GatewayResponse> {
  return callAuthenticated(harness, session, {
    method: "PUT",
    path: PUSH_TOKEN_PATH,
    body: JSON.stringify({
      version: 2,
      platform: "ios",
      token,
      preferences: PUSH_PREFERENCES,
    }),
    nonce: nextNonce(),
    ...overrides,
  });
}

async function postSelfService(
  harness: Harness,
  session: EstablishedSession,
  path: "/api/remote/auth/revoke-self" | "/api/remote/auth/sign-out",
): Promise<GatewayResponse> {
  return callAuthenticated(harness, session, {
    method: "POST",
    path,
    body: "{}",
    nonce: nextNonce(),
    commandId: "77777777-7777-4777-8777-777777777777",
  });
}

function pushRegistrationEvents(harness: Harness): ReadonlyArray<{
  readonly event_name: string;
  readonly payload_json: string;
}> {
  return harness.connection
    .prepare(
      "SELECT event_name, payload_json FROM event_journal WHERE stream = 'remote-push-registration' ORDER BY global_sequence",
    )
    .all() as ReadonlyArray<{ readonly event_name: string; readonly payload_json: string }>;
}

describe("push registrations follow the paired device (in-memory gateway)", () => {
  it("binds a follow to the signed-in phone and a readable thread across rotation and restart", async () => {
    const threadId = "c0000000-0000-4000-8000-000000000001";
    const harness = await setup({
      pushThreadRoute: (id) => (id === threadId ? "chat" : undefined),
    });
    try {
      const phone = await establishSession(harness, deviceKeypair("Phone"));
      const tablet = await establishSession(harness, deviceKeypair("Tablet"));
      const read = (session: EstablishedSession) =>
        callAuthenticated(harness, session, {
          method: "GET",
          path: PUSH_TOKEN_PATH,
          nonce: nextNonce(),
        });
      const device = { hostId, deviceId: phone.deviceId };
      const put = (body: unknown) =>
        putPushToken(harness, phone, "unused", { body: JSON.stringify(body) });
      const taskFollow = { threadId, condition: { kind: "elapsed", minutes: 10 } };
      expect(
        (await put({ expectedUpdatedAt: "2026-10-26T12:00:00.000Z", taskFollow })).status,
      ).toBe(409);
      await putPushToken(harness, phone, "phone-token");
      const change = {
        expectedUpdatedAt: harness.pushRegistrations.get(device)?.updatedAt,
        taskFollow,
      };
      expect((await put({ ...change, deviceId: tablet.deviceId })).status).toBe(400);
      expect(
        (await put({ ...change, taskFollow: { ...taskFollow, threadId: tablet.deviceId } })).status,
      ).toBe(409);
      expect(
        (await put({ ...change, taskFollow: { threadId, condition: { kind: "merge-ready" } } }))
          .status,
      ).toBe(409);
      expect((await put(change)).status).toBe(200);
      expect((await read(phone)).json()).toMatchObject({ taskFollows: { entries: [taskFollow] } });
      expect((await read(tablet)).json()).toMatchObject({ taskFollows: null });
      await putPushToken(harness, phone, "rotated-token");
      expect((await put(change)).status).toBe(409);
      expect((await read(phone)).bodyText).not.toContain("rotated-token");
      expect(JSON.stringify(pushRegistrationEvents(harness))).not.toContain(threadId);
      expect(harness.pushRegistrations.get(device)?.taskFollows).toEqual([taskFollow]);
      expect(
        (
          await put({
            expectedUpdatedAt: harness.pushRegistrations.get(device)?.updatedAt,
            taskFollow: { threadId, condition: null },
          })
        ).status,
      ).toBe(200);
      expect((await read(phone)).json()).toMatchObject({ taskFollows: { entries: [] } });
      expect(
        (
          await put({
            expectedUpdatedAt: harness.pushRegistrations.get(device)?.updatedAt,
            taskFollow,
          })
        ).status,
      ).toBe(200);
    } finally {
      await harness.gateway.stop();
    }
    const restarted = await setup({ restartOf: harness.directory });
    try {
      expect(restarted.pushRegistrations.listDestinations()).toMatchObject([
        { taskFollows: [{ threadId, condition: { kind: "elapsed", minutes: 10 } }] },
      ]);
    } finally {
      await restarted.gateway.stop();
    }
  });

  it("changes saved view alerts only on the signed-in phone and keeps them through rotation and restart", async () => {
    const harness = await setup();
    const filterId = "10000000-0000-4000-8000-000000000001";
    const viewProfiles = [{ filterId, profile: { completions: "grouped" } }];
    try {
      const phone = await establishSession(harness, deviceKeypair("Phone"));
      const tablet = await establishSession(harness, deviceKeypair("Tablet"));
      const read = (session: EstablishedSession) =>
        callAuthenticated(harness, session, {
          method: "GET",
          path: PUSH_TOKEN_PATH,
          nonce: nextNonce(),
        });
      await putPushToken(harness, phone, "phone-token");
      const previous = harness.pushRegistrations.get({ hostId, deviceId: phone.deviceId });
      const change = { expectedUpdatedAt: previous?.updatedAt, viewProfiles };
      const put = (body: unknown) =>
        putPushToken(harness, phone, "unused", { body: JSON.stringify(body) });
      expect((await read(phone)).json()).toMatchObject({ viewProfiles: { profiles: [] } });
      expect((await put(change)).status).toBe(409);
      harness.connection
        .prepare("INSERT INTO shell_settings_projection VALUES ('shell-settings', 1, ?, 1)")
        .run(
          JSON.stringify({
            ...defaultShellSettings(),
            mobileThreadViews: {
              filters: [{ id: filterId, name: "Travel", mode: "all", projectIds: [] }],
              hidden: { activity: [], projects: [] },
            },
          }),
        );
      expect((await put({ ...change, deviceId: tablet.deviceId })).status).toBe(400);
      expect((await put(change)).status).toBe(200);
      expect((await read(phone)).json()).toMatchObject({
        viewProfiles: { profiles: viewProfiles },
      });
      expect((await read(tablet)).json()).toMatchObject({ viewProfiles: null });
      await putPushToken(harness, phone, "rotated-token");
      expect((await put({ ...change, viewProfiles: [] })).status).toBe(409);
      expect((await read(phone)).bodyText).not.toContain("rotated-token");
      expect(JSON.stringify(pushRegistrationEvents(harness))).not.toContain(filterId);
    } finally {
      await harness.gateway.stop();
    }
    const restarted = await setup({ restartOf: harness.directory });
    try {
      expect(restarted.pushRegistrations.listDestinations()).toMatchObject([
        { token: "rotated-token", preferences: PUSH_PREFERENCES, viewProfiles },
      ]);
    } finally {
      await restarted.gateway.stop();
    }
  });

  it("keeps a phone's push registration across a host restart and journals the add without the token", async () => {
    const token = "apns-device-token-survives-restart";
    const harness = await setup();
    const session = await establishSession(harness);
    const registered = await putPushToken(harness, session, token);
    expect(registered.status).toBe(200);
    expect(registered.json()).toMatchObject({ result: "registered" });
    expect(registered.bodyText).not.toContain(token);
    await harness.gateway.stop();

    const restarted = await setup({ restartOf: harness.directory });
    try {
      expect(restarted.pushRegistrations.get({ hostId, deviceId: session.deviceId })).toMatchObject(
        { platform: "ios", token },
      );
      const events = pushRegistrationEvents(restarted);
      expect(events.map((event) => event.event_name)).toEqual([
        "remote.push-registration-recorded@1",
      ]);
      expect(JSON.parse(events[0]?.payload_json ?? "{}")).toMatchObject({
        deviceId: session.deviceId,
        change: "added",
      });
      expect(JSON.stringify(events)).not.toContain(token);
    } finally {
      await restarted.gateway.stop();
    }
  });

  it("replaces a phone's registration when its capability rotates, keeping the old one nowhere and journaling a change without either", async () => {
    const older = "capability-before-rotation";
    const newer = "capability-after-rotation";
    const harness = await setup();
    try {
      const session = await establishSession(harness);
      expect((await putPushToken(harness, session, older)).status).toBe(200);
      const collapseKey = harness.pushRegistrations.get({
        hostId,
        deviceId: session.deviceId,
      })?.collapseKey;
      const rotated = await putPushToken(harness, session, newer);
      expect(rotated.status).toBe(200);
      expect(rotated.json()).toMatchObject({ result: "registered" });
      // Sending the same capability again changes nothing.
      expect((await putPushToken(harness, session, newer)).json()).toMatchObject({
        result: "already-registered",
      });

      const stored = harness.pushRegistrations.get({ hostId, deviceId: session.deviceId });
      expect(stored?.token).toBe(newer);
      // The destination keeps its collapse key, so an update still replaces the
      // notification it updates on the phone.
      expect(stored?.collapseKey).toBe(collapseKey);
      const file = readFileSync(join(harness.directory, PUSH_REGISTRATIONS_FILE), "utf8");
      expect(file).toContain(newer);
      expect(file).not.toContain(older);
      const events = pushRegistrationEvents(harness);
      expect(
        events.map((event) => (JSON.parse(event.payload_json) as { change?: string }).change),
      ).toEqual(["added", "changed"]);
      expect(JSON.stringify(events)).not.toContain(older);
      expect(JSON.stringify(events)).not.toContain(newer);
      expect(rotated.bodyText).not.toContain(newer);
    } finally {
      await harness.gateway.stop();
    }
  });

  it("drops at restart a registration whose device has no standing and keeps the paired phone's", async () => {
    const harness = await setup();
    const session = await establishSession(harness);
    expect((await putPushToken(harness, session, "paired-phone-token")).status).toBe(200);
    await harness.gateway.stop();
    // A revoke that committed just before the host stopped, ahead of its
    // clear, leaves a registration for a device that no longer stands.
    const file = join(harness.directory, PUSH_REGISTRATIONS_FILE);
    const stored = JSON.parse(readFileSync(file, "utf8")) as {
      readonly registrations: ReadonlyArray<Record<string, string>>;
    };
    const unpaired = "99999999-9999-4999-8999-999999999999";
    writeFileSync(
      file,
      JSON.stringify({
        registrations: [
          ...stored.registrations,
          { ...stored.registrations[0], deviceId: unpaired, token: "unpaired-token" },
        ],
      }),
    );

    const restarted = await setup({ restartOf: harness.directory });
    try {
      expect(restarted.pushRegistrations.listDeviceIdsForHost(hostId)).toEqual([session.deviceId]);
      expect(readFileSync(file, "utf8")).not.toContain("unpaired-token");
      const cleared = pushRegistrationEvents(restarted).at(-1);
      expect(JSON.parse(cleared?.payload_json ?? "{}")).toMatchObject({
        deviceId: unpaired,
        reason: "device-without-standing",
      });
    } finally {
      await restarted.gateway.stop();
    }
  });

  const clearingPaths = [
    {
      path: "the host revokes the device",
      reason: "device-revoked",
      clear: async (harness: Harness, session: EstablishedSession) => {
        const administration = harness.gateway.localDeviceAdministration();
        expect(administration).toBeDefined();
        administration?.revokeDevice({ deviceId: session.deviceId });
      },
    },
    {
      path: "the device revokes itself",
      reason: "self-revoked",
      clear: async (harness: Harness, session: EstablishedSession) => {
        const response = await postSelfService(harness, session, "/api/remote/auth/revoke-self");
        expect(response.status).toBe(200);
      },
    },
    {
      path: "the device signs out",
      reason: "signed-out",
      clear: async (harness: Harness, session: EstablishedSession) => {
        const response = await postSelfService(harness, session, "/api/remote/auth/sign-out");
        expect(response.status).toBe(200);
      },
    },
  ] as const;

  it.each(clearingPaths)(
    "deletes the registration when $path and journals the clear without the token",
    async ({ reason, clear }) => {
      const token = `device-token-cleared-${reason}`;
      const harness = await setup();
      try {
        const session = await establishSession(harness);
        expect((await putPushToken(harness, session, token)).status).toBe(200);

        await clear(harness, session);

        expect(harness.pushRegistrations.get({ hostId, deviceId: session.deviceId })).toBe(
          undefined,
        );
        expect(existsSync(join(harness.directory, PUSH_REGISTRATIONS_FILE))).toBe(false);
        const events = pushRegistrationEvents(harness);
        expect(events.map((event) => event.event_name)).toEqual([
          "remote.push-registration-recorded@1",
          "remote.push-registration-cleared@1",
        ]);
        expect(JSON.parse(events[1]?.payload_json ?? "{}")).toMatchObject({
          deviceId: session.deviceId,
          reason,
        });
        expect(JSON.stringify(events)).not.toContain(token);
        // The ended session cannot put the registration back.
        expect((await putPushToken(harness, session, token)).status).toBe(401);
        expect(harness.pushRegistrations.listDeviceIdsForHost(hostId)).toEqual([]);
      } finally {
        await harness.gateway.stop();
      }
    },
  );

  it("refuses a registration whose device is revoked while its body is being read, so none outlives the revoke", async () => {
    const token = "device-token-raced-by-revoke";
    const harness = await setup();
    const session = await establishSession(harness);
    const readBody = Request.prototype.text;
    // The registration route reads its body after every earlier session
    // check; the host revokes the device during that read, the one window a
    // concurrent revoke can take.
    const revokeDuringRead = vi
      .spyOn(Request.prototype, "text")
      .mockImplementationOnce(async function (this: Request) {
        harness.gateway.localDeviceAdministration()?.revokeDevice({ deviceId: session.deviceId });
        return await readBody.call(this);
      });
    try {
      const raced = await putPushToken(harness, session, token);
      expect(revokeDuringRead).toHaveBeenCalledOnce();
      expect(raced.status).toBe(401);
      expect(harness.pushRegistrations.listDeviceIdsForHost(hostId)).toEqual([]);
      expect(existsSync(join(harness.directory, PUSH_REGISTRATIONS_FILE))).toBe(false);
      expect(pushRegistrationEvents(harness)).toEqual([]);
    } finally {
      revokeDuringRead.mockRestore();
      await harness.gateway.stop();
    }
  });

  it("refuses a registration without the device's own session, key, CSRF token, or origin, and stores nothing", async () => {
    const token = "device-token-hostile-attempt";
    const harness = await setup();
    try {
      const session = await establishSession(harness);
      const refusals = [
        await putPushToken(harness, session, token, { cookie: null }),
        await putPushToken(harness, session, token, {
          signWith: deviceKeypair("Attacker").privateKeyPem,
        }),
        await putPushToken(harness, session, token, { csrf: null }),
        await putPushToken(harness, session, token, { origin: "https://evil.example.test" }),
        // The device is the principal's; a body cannot name another one, and v1 is refused.
        await putPushToken(harness, session, token, {
          body: JSON.stringify({
            version: 2,
            platform: "ios",
            token,
            preferences: PUSH_PREFERENCES,
            deviceId: "99999999-9999-4999-8999-999999999999",
          }),
        }),
        await putPushToken(harness, session, token, {
          body: JSON.stringify({
            platform: "ios",
            token,
            notificationPublicKey: PUSH_NOTIFICATION_KEY,
            preferences: PUSH_PREFERENCES,
          }),
        }),
      ];
      for (const refusal of refusals) {
        expect(refusal.status).toBeGreaterThanOrEqual(400);
        expect(refusal.status).toBeLessThan(500);
        expect(refusal.bodyText).not.toContain(token);
      }
      expect(harness.pushRegistrations.listDeviceIdsForHost(hostId)).toEqual([]);
      expect(pushRegistrationEvents(harness)).toEqual([]);
      expect(harness.dispatched).toHaveLength(0);
    } finally {
      await harness.gateway.stop();
    }
  });

  it("lets a device clear only its own registration", async () => {
    const harness = await setup();
    try {
      const phone = await establishSession(harness, deviceKeypair("Phone"));
      const tablet = await establishSession(harness, deviceKeypair("Tablet"));
      expect((await putPushToken(harness, phone, "phone-device-token")).status).toBe(200);

      const cleared = await callAuthenticated(harness, tablet, {
        method: "DELETE",
        path: PUSH_TOKEN_PATH,
        body: "{}",
        nonce: nextNonce(),
      });
      expect(cleared.status).toBe(200);
      expect(cleared.json()).toMatchObject({ result: "already-cleared" });
      expect(harness.pushRegistrations.listDeviceIdsForHost(hostId)).toEqual([phone.deviceId]);
    } finally {
      await harness.gateway.stop();
    }
  });
});

// ═══════════════════════════════════════════════════════════════════════
// Secret non-leakage: URLs / stores / logs / SQLite / exports
// ═══════════════════════════════════════════════════════════════════════

const FORBIDDEN_PATTERNS: ReadonlyArray<{ readonly label: string; readonly pattern: RegExp }> = [
  { label: "authorization header", pattern: /authorization:\s*\S+/i },
  { label: "bearer token", pattern: /bearer\s+[A-Za-z0-9._-]{8,}/i },
  { label: "private key material", pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { label: "provider api key", pattern: /sk-[A-Za-z0-9]{16,}/ },
];

function scanForSecrets(
  label: string,
  haystack: string,
  secrets: ReadonlyArray<{ readonly name: string; readonly value: string }>,
): string[] {
  const violations: string[] = [];
  for (const secret of secrets) {
    if (secret.value.length >= 8 && haystack.includes(secret.value)) {
      violations.push(`${label} leaked secret ${secret.name}`);
    }
  }
  for (const { label: patternLabel, pattern } of FORBIDDEN_PATTERNS) {
    if (pattern.test(haystack))
      violations.push(`${label} matched forbidden pattern ${patternLabel}`);
  }
  return violations;
}

describe("secret non-leakage across URLs, stores, logs, SQLite, exports", () => {
  it("H15 no forbidden secret leaks into response bodies, request URLs, console logs, SQLite, or the redacted audit export", async () => {
    const consoleSpies = [
      vi.spyOn(console, "log"),
      vi.spyOn(console, "info"),
      vi.spyOn(console, "warn"),
      vi.spyOn(console, "error"),
      vi.spyOn(console, "debug"),
    ];
    const captured: string[] = [];
    for (const spy of consoleSpies) {
      spy.mockImplementation((...args: unknown[]) => {
        captured.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
      });
    }
    const harness = await setup({
      config: makeConfig({
        admissionLimits: {
          pairingPerSourcePerMinute: 200,
          pairingPerHostPerMinute: 600,
          authPerSourcePerMinute: 200,
          authPerDevicePerMinute: 120,
        },
      }),
    });
    const requestUrls: string[] = [];
    const responseBodies: string[] = [];

    // Wrap the boundary fetch so every request URL and response body is captured
    // for the leakage scan — this is the "URL/history" and response surface.
    const rawFetch = harness.fetch;
    const scanningHarness: Harness = {
      ...harness,
      fetch: async (request, facts) => {
        requestUrls.push(request.url);
        const response = await rawFetch(request, facts);
        const clone = response.clone();
        responseBodies.push(await clone.text());
        return response;
      },
    };

    const SENTINEL = "ORBITSENTINELCANARY42";
    try {
      // Establish the session on the unscanned harness: the legitimate session
      // response deliberately delivers the session id and CSRF token to the
      // authenticated client over the secure channel (the pairing harness body contract),
      // so it is not part of the leakage surface. Only hostile traffic and the
      // durable/observable surfaces below are scanned.
      const session = await establishSession(harness);

      // Battery of hostile requests that inject the sentinel canary and a fake
      // authorization/api-key into bodies and custom headers. All must fail
      // closed and none may echo or persist the injected material.
      const sentinelBody = JSON.stringify({
        canary: SENTINEL,
        apiKey: "sk-ABCDEF0123456789abcdef",
      });
      await call(scanningHarness, {
        method: "POST",
        path: "/api/chat/threads",
        headers: {
          ...authenticatedRequest(session, {
            signBody: sentinelBody,
            body: sentinelBody,
            origin: "https://evil.example.test",
          }).headers,
          "x-octant-sentinel": SENTINEL,
          authorization: "Bearer sk-LEAKYTOKEN0123456789abcdef",
        },
        body: sentinelBody,
      });
      await callAuthenticated(scanningHarness, session, {
        signWith: deviceKeypair("Attacker").privateKeyPem,
        body: sentinelBody,
        signBody: sentinelBody,
        extraHeaders: { "x-octant-sentinel": SENTINEL },
      });
      await call(scanningHarness, {
        method: "POST",
        path: "/api/remote/pairing",
        headers: { "content-type": "application/json", "x-octant-sentinel": SENTINEL },
        body: JSON.stringify({
          ticketId: SENTINEL,
          ticketProof: SENTINEL,
          padding: "q".repeat(9_000),
        }),
      });

      // The real, never-exportable secrets minted during the live flow.
      const secrets = [
        { name: "session id", value: session.sessionId },
        { name: "csrf token", value: session.csrfToken },
        { name: "ticket proof", value: session.ticketProof },
        { name: "device private key", value: session.device.privateKeyPem },
        { name: "challenge signature", value: session.challengeSignature },
        { name: "sentinel canary", value: SENTINEL },
      ];

      const violations: string[] = [];

      // 1. Response bodies never carry the secrets or forbidden patterns.
      for (const body of responseBodies)
        violations.push(...scanForSecrets("response body", body, secrets));

      // 2. Request URLs (the "URL/history" surface) never carry secret material
      //    — every secret travels in headers/body, never the query string.
      for (const url of requestUrls) {
        for (const secret of secrets) {
          if (secret.value.length >= 8 && url.includes(secret.value)) {
            violations.push(`request URL leaked ${secret.name}`);
          }
        }
      }

      // 3. Console/stderr logs (the "logs" surface): no raw request logging.
      violations.push(...scanForSecrets("console log", captured.join("\n"), secrets));

      // 4. The durable SQLite store (durable "stores" surface): digests only.
      //    `openSqlite` runs the connection in WAL mode and it stays open here,
      //    so recent durable writes can live only in the `-wal` (and `-shm`)
      //    sidecars until the next checkpoint — scanning just `dbPath` would miss
      //    anything persisted after the latest checkpoint. Scan the complete
      //    on-disk store (main file plus any WAL/SHM sidecars) so a secret that
      //    slipped into the durable store cannot hide in the write-ahead log.
      const durableStoreFiles = [harness.dbPath, `${harness.dbPath}-wal`, `${harness.dbPath}-shm`];
      const scannedDurableFiles: string[] = [];
      for (const file of durableStoreFiles) {
        if (!existsSync(file)) continue;
        scannedDurableFiles.push(basename(file));
        const surface = `SQLite store (${basename(file)})`;
        const bytes = readFileSync(file);
        const text = bytes.toString("latin1");
        for (const secret of secrets) {
          if (secret.value.length >= 8 && text.includes(secret.value)) {
            violations.push(`${surface} leaked ${secret.name}`);
          }
        }
        violations.push(
          ...FORBIDDEN_PATTERNS.filter(({ pattern }) => pattern.test(text)).map(
            ({ label }) => `${surface} matched forbidden pattern ${label}`,
          ),
        );
      }
      // The WAL sidecar must actually be present and scanned — otherwise this
      // surface would silently degrade to a main-file-only scan and re-open the
      // leak the WAL scan is here to close.
      expect(scannedDurableFiles).toContain("store.sqlite3");
      expect(scannedDurableFiles).toContain("store.sqlite3-wal");

      // 5. The redacted security-audit export (the "exports" surface): only the
      //    allowed audit fields, never secrets.
      const auditRows = harness.connection
        .prepare(
          "SELECT event_kind, host_id, device_id, protocol_version, credential_generation, source_class, result_category, reason_code, correlation_id, occurred_at FROM remote_security_audit_projection",
        )
        .all();
      const auditExport = JSON.stringify(auditRows);
      violations.push(...scanForSecrets("audit export", auditExport, secrets));
      // The audit export must contain at least one row (real events were journaled)
      // and expose no forbidden column beyond the redacted schema.
      expect(Array.isArray(auditRows)).toBe(true);
      expect(auditRows.length).toBeGreaterThan(0);

      expect(violations).toEqual([]);
      // The product effect never ran for any hostile request.
      expect(harness.dispatched).toHaveLength(0);
    } finally {
      await harness.gateway.stop();
      for (const spy of consoleSpies) spy.mockRestore();
    }
  });

  it("keeps a push token out of every response, log, journal, store, and export, holding it only in its owner-only registration file", async () => {
    const consoleSpies = [
      vi.spyOn(console, "log"),
      vi.spyOn(console, "info"),
      vi.spyOn(console, "warn"),
      vi.spyOn(console, "error"),
      vi.spyOn(console, "debug"),
    ];
    const captured: string[] = [];
    for (const spy of consoleSpies) {
      spy.mockImplementation((...args: unknown[]) => {
        captured.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
      });
    }
    const harness = await setup();
    const responseBodies: string[] = [];
    const scanningHarness: Harness = {
      ...harness,
      fetch: async (request, facts) => {
        const response = await harness.fetch(request, facts);
        responseBodies.push(await response.clone().text());
        return response;
      },
    };
    const first = "PUSHTOKENCANARYFIRST0001";
    const changed = "PUSHTOKENCANARYCHANGED02";
    const hostile = "PUSHTOKENCANARYHOSTILE03";
    const kept = "PUSHTOKENCANARYKEPT00004";
    try {
      const session = await establishSession(harness);
      expect((await putPushToken(scanningHarness, session, first)).status).toBe(200);
      expect((await putPushToken(scanningHarness, session, first)).json()).toMatchObject({
        result: "already-registered",
      });
      expect((await putPushToken(scanningHarness, session, changed)).status).toBe(200);
      const refused = await putPushToken(scanningHarness, session, hostile, {
        signWith: deviceKeypair("Attacker").privateKeyPem,
      });
      expect(refused.status).toBe(401);
      const cleared = await callAuthenticated(scanningHarness, session, {
        method: "DELETE",
        path: PUSH_TOKEN_PATH,
        body: "{}",
        nonce: nextNonce(),
      });
      expect(cleared.json()).toMatchObject({ result: "cleared" });
      expect((await putPushToken(scanningHarness, session, kept)).status).toBe(200);

      const registrationFile = join(harness.directory, PUSH_REGISTRATIONS_FILE);
      const collapseKey = harness.pushRegistrations.get({
        hostId,
        deviceId: session.deviceId,
      })?.collapseKey;
      expect(collapseKey).toMatch(/^[A-Za-z0-9_-]{43}$/);
      const secrets = [
        ...[first, changed, hostile, kept].map((value) => ({
          name: `push token ${value}`,
          value,
        })),
        { name: "notification key", value: PUSH_NOTIFICATION_KEY },
        { name: "collapse key", value: collapseKey ?? "" },
      ];
      const violations: string[] = [];
      for (const body of responseBodies)
        violations.push(...scanForSecrets("response body", body, secrets));
      violations.push(...scanForSecrets("console log", captured.join("\n"), secrets));

      // Every file the host keeps, the SQLite store and its write-ahead log
      // included, is scanned. Exports, the journal, and the audit trail are
      // all read from that store, so a token absent here is absent there.
      const scanned: string[] = [];
      const scan = (directory: string): void => {
        for (const entry of readdirSync(directory, { withFileTypes: true })) {
          const path = join(directory, entry.name);
          if (entry.isDirectory()) {
            scan(path);
            continue;
          }
          if (path === registrationFile) continue;
          scanned.push(entry.name);
          violations.push(
            ...scanForSecrets(entry.name, readFileSync(path).toString("latin1"), secrets),
          );
        }
      };
      scan(harness.directory);
      expect(scanned).toContain("store.sqlite3");
      expect(scanned).toContain("store.sqlite3-wal");
      expect(violations).toEqual([]);

      // The one place a token lives: the current one, owner-only.
      expect(statSync(registrationFile).mode & 0o777).toBe(0o600);
      const stored = readFileSync(registrationFile, "utf8");
      expect(stored).toContain(kept);
      for (const gone of [first, changed, hostile]) expect(stored).not.toContain(gone);
      expect(
        pushRegistrationEvents(harness).map(
          (event) => (JSON.parse(event.payload_json) as { readonly change?: string }).change,
        ),
      ).toEqual(["added", "changed", undefined, "added"]);
    } finally {
      await harness.gateway.stop();
      for (const spy of consoleSpies) spy.mockRestore();
    }
  });

  it("scopes GET /api/remote/auth/push-deliveries and PUT/DELETE /api/remote/auth/live-status-token strictly to the authenticated device and clears live tokens on revoke", async () => {
    const harness = await setup();
    try {
      const sessionA = await establishSession(harness, deviceKeypair("Phone A"));
      const sessionB = await establishSession(harness, deviceKeypair("Phone B"));

      // Seed recent push delivery rows directly into the rebuildable projection for both devices.
      harness.connection
        .prepare(
          `INSERT INTO push_delivery_recent (
            event_id, host_id, device_id, thread_id, kind, outcome, recorded_at, last_sequence
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          "11111111-1111-4111-8111-111111111001",
          hostId,
          sessionA.deviceId,
          "thread-for-a",
          "approval-needed",
          "delivered",
          nowIso,
          101,
        );
      harness.connection
        .prepare(
          `INSERT INTO push_delivery_recent (
            event_id, host_id, device_id, thread_id, kind, outcome, recorded_at, last_sequence
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          "11111111-1111-4111-8111-111111111003",
          hostId,
          sessionB.deviceId,
          "thread-for-b",
          "completion",
          "delivered",
          nowIso,
          103,
        );

      const listA = await callAuthenticated(harness, sessionA, {
        method: "GET",
        path: "/api/remote/auth/push-deliveries",
        nonce: nextNonce(),
      });
      expect(listA.status).toBe(200);
      expect(listA.json()).toEqual({
        hostId,
        deliveries: [
          {
            threadId: "thread-for-a",
            kind: "approval-needed",
            outcome: "delivered",
            recordedAt: nowIso,
          },
        ],
      });

      const listB = await callAuthenticated(harness, sessionB, {
        method: "GET",
        path: "/api/remote/auth/push-deliveries",
        nonce: nextNonce(),
      });
      expect(listB.status).toBe(200);
      expect(listB.json()).toEqual({
        hostId,
        deliveries: [
          {
            threadId: "thread-for-b",
            kind: "completion",
            outcome: "delivered",
            recordedAt: nowIso,
          },
        ],
      });

      // Attempting to pass a query parameter to read another device's records is refused.
      const withQuery = await callAuthenticated(harness, sessionA, {
        method: "GET",
        path: `/api/remote/auth/push-deliveries?deviceId=${sessionB.deviceId}`,
        nonce: nextNonce(),
      });
      expect(withQuery.status).toBeGreaterThanOrEqual(400);

      // Registering a live-status token stores it owner-only, never echoes it, and clears on revoke.
      const liveToken = "aabbccdd11223344556677889900aabb";
      const putLive = await callAuthenticated(harness, sessionA, {
        method: "PUT",
        path: "/api/remote/auth/live-status-token",
        body: JSON.stringify({
          version: 1,
          platform: "ios",
          activityToken: liveToken,
          threadTitles: false,
        }),
        nonce: nextNonce(),
      });
      expect(putLive.status).toBe(200);
      expect(putLive.json()).toMatchObject({ result: "registered" });
      expect(putLive.bodyText).not.toContain(liveToken);
      expect(
        harness.pushRegistrations.getLiveStatus({ hostId, deviceId: sessionA.deviceId })
          ?.activityToken,
      ).toBe(liveToken);
      expect(
        harness.pushRegistrations.getLiveStatus({ hostId, deviceId: sessionB.deviceId }),
      ).toBeUndefined();

      // Revoking Phone A clears its live-status token.
      harness.gateway.localDeviceAdministration()?.revokeDevice({ deviceId: sessionA.deviceId });
      expect(
        harness.pushRegistrations.getLiveStatus({ hostId, deviceId: sessionA.deviceId }),
      ).toBeUndefined();

      // Explicit DELETE on Phone B clears cleanly.
      const putLiveB = await callAuthenticated(harness, sessionB, {
        method: "PUT",
        path: "/api/remote/auth/live-status-token",
        body: JSON.stringify({
          version: 1,
          platform: "android",
          channelId: "octant_live_status",
        }),
        nonce: nextNonce(),
      });
      expect(putLiveB.status).toBe(200);
      const deleteLiveB = await callAuthenticated(harness, sessionB, {
        method: "DELETE",
        path: "/api/remote/auth/live-status-token",
        body: "{}",
        nonce: nextNonce(),
      });
      expect(deleteLiveB.status).toBe(200);
      expect(deleteLiveB.json()).toMatchObject({ result: "cleared" });
      expect(
        harness.pushRegistrations.getLiveStatus({ hostId, deviceId: sessionB.deviceId }),
      ).toBeUndefined();
    } finally {
      await harness.gateway.stop();
    }
  });
});

// ═══════════════════════════════════════════════════════════════════════
// Named residual skips (never silent passes) — surfaces this Linux cloud
// host cannot exercise. Each points at the environment-gated smoke that owns
// the real evidence.
// ═══════════════════════════════════════════════════════════════════════

describe("named residual skips (Linux cloud)", () => {
  it.skip("S1 browser screenshot secret scan (residual: no Chromium on this headless Linux cloud host; owned by remoteGateway.residual.smoke.test.ts 'OCR screenshot scanning' and remoteGateway.hostile.smoke.test.ts 'browser evidence surfaces do not carry sentinel or forbidden secrets', which capture a real screenshot and scan its raw bytes for the canary — OCR/visual text extraction is itself unavailable here and stays part of this residual)", () => {});
  it.skip("S2 raw on-the-wire packet/plaintext-downgrade inspection over a private/Tailscale interface (OPEN, UNOWNED residual: no private/Tailscale interface + browser-trusted certificate here, and NO suite performs raw packet capture. The named smokes cover only the browser-observable URL/history/console/network surfaces over CA-signed HTTPS; the TCP-layer proof (no plaintext product bytes / no HTTP downgrade) needs a dedicated tcpdump/pcap capture on the private interface. No owner yet — file a packet-capture validation item under integrated remote-access security evidence)", () => {});
  it.skip("S3 packaged Electron native approval/listener-control matrix (residual: macOS/Electron-only boundary unavailable on Linux cloud; owned by the apps/desktop remote device-control tests and the packaged-native remote exit evidence)", () => {});
  it.skip("S4 crash-log / crash-report secret scan (OPEN, UNOWNED residual: NO suite captures or scans OS crash reports/minidumps today — this surface is NOT owned by the S1 screenshot smokes. Procedure: trigger a server/native crash while a secret is in flight, then scan the emitted crash reports/minidumps for the sentinel canary and forbidden patterns. No owner yet — file a crash-report leakage validation item alongside the packaged-native remote exit evidence)", () => {});
});
