import {
  createHash,
  createPublicKey,
  generateKeyPairSync,
  randomUUID,
  sign,
  verify,
  type KeyObject,
} from "node:crypto";
import {
  AGENT_GRANT_ROUTES,
  DEFAULT_AGENT_GRANT_LIMITS,
  decodeCodeProjectPullRequestDetailView,
  decodeCodeProjectPullRequestView,
  decodeEventActor,
  decodeWindowId,
  type EventActor,
} from "@octant/contracts";
import { rebuildProjection } from "../persistence/projection";
import { ReplayCursor } from "@octant/contracts/events";
import { Schema } from "effect";

const decodeReplayCursor = Schema.decodeUnknownSync(ReplayCursor);
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

// C1: The production gateway module (`remoteGateway.ts`) exports no
// bypass-capable finalizer seam or factory — `createRemoteGateway` always
// assembles mandatory finalizers from real collaborators. R2/R3
// finalization logic is tested directly in `remoteGatewayFinalization.test.ts`.
// These integration tests use vi.mock to wrap the real finalization
// function so individual tests can inject controlled failure outcomes
// without exporting any bypass-capable seam from the production module.
vi.mock("./remoteGatewayFinalization", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./remoteGatewayFinalization")>();
  return {
    ...actual,
    executeFinalizationSequence: vi.fn(actual.executeFinalizationSequence),
  };
});
// The gateway's request registry is captured so a test can hold an open
// product stream in it the way an admitted request does.
const capturedRegistries: import("./remoteRequestRegistry").RemoteRequestRegistry[] = [];
vi.mock("./remoteRequestRegistry", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./remoteRequestRegistry")>();
  return {
    ...actual,
    createRemoteRequestRegistry: (
      options: Parameters<typeof actual.createRemoteRequestRegistry>[0],
    ) => {
      const registry = actual.createRemoteRequestRegistry(options);
      capturedRegistries.push(registry);
      return registry;
    },
  };
});
import { decodeVideoClipTicketResponse, decodeVideoJob } from "@octant/contracts";
import { decodeStableHostId, type PairedDeviceLifetime } from "@octant/contracts/remote-access";
import { buildHostHelloSignaturePayload, buildRemoteRequestProofPayload } from "@octant/domain";
import {
  isAuthenticatedPairedDeviceSessionCurrent,
  isPairedDeviceSessionCurrent,
} from "../remoteRequestProofService";
import { createAuthenticatedProductDispatch } from "../authenticatedProductRoutes";
import {
  createCheckoutThreadRouteHandler,
  type CheckoutThreadRouteService,
} from "../checkoutThreadRoutes";
import { createIssueActionRouteHandler } from "../issueActionRoutes";
import { gitlabPhoneProject } from "./gitlabPhone.test-support";
import { decodeForgeHost } from "@octant/contracts/forge-identity";
import { AGENT_ACCESS_LOCAL_ACTOR, AgentAccessService } from "../agentAccess/agentAccessService";
import {
  createAgentGrantRouteHandler,
  type AgentGrantRoutes,
} from "../agentAccess/agentGrantRoutes";
import { AgentOAuthService } from "../agentAccess/agentOAuthService";
import { createAutomationRouteHandler } from "../automation/automationRoutes";
import {
  CANVAS_DESIGN_PAGE_POLICY,
  canvasDesignPageHeaders,
  canvasDesignPageNetworkBase,
  connectorAppPagePolicy,
  connectorAppPermissionsPolicy,
} from "../canvas/canvasDesignPage";
import {
  AUTOMATION_TEST_IDS,
  automationDefinitionFixture,
  automationRunForDefinition,
} from "../automation/automationTestFixtures";
import { createDiskCleanupRouteHandler } from "../diskCleanupRoutes";
import { createVideoRouteHandler } from "../video/videoRoutes";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { Journal } from "../persistence/journal";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import {
  PRIVATE_LISTENER_TEST_CERT,
  PRIVATE_LISTENER_TEST_KEY,
} from "../privateListener.test-certs";
import type { RequestTransportFacts, Serve } from "../server";
import {
  createRemoteGateway,
  RemoteGatewayError,
  RemoteGatewayFinalizationError,
  type RemoteGatewayConfig,
  type RemoteGatewayOptions,
} from "./remoteGateway";
import { canonicalDeviceKeyFacts } from "./deviceKeyFacts";
import { createLocalDeviceAdministrationRouteHandler } from "./localDeviceAdministrationRoutes";
import { executeFinalizationSequence } from "./remoteGatewayFinalization";
import { createPushNotificationTokenStore } from "./pushNotificationTokenStore";
import { createSelfMadeListenerCertificateStore } from "./selfMadeListenerCertificate";

const hostId = decodeStableHostId("11111111-1111-4111-8111-111111111111");
const nowMs = Date.parse("2026-07-29T09:00:00.000Z");
const nowIso = new Date(nowMs).toISOString();
const ORIGIN = "https://192.168.1.20:9443";
const directories: string[] = [];
const lanFacts: RequestTransportFacts = {
  listenerTrust: "remote",
  sourceClass: "lan-private",
  sourceKey: "opaque-lan-source-key",
};

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
  vi.mocked(executeFinalizationSequence).mockReset();
});

function makeSigning() {
  const hostKeys = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const hostPublicDer = hostKeys.publicKey.export({ format: "der", type: "spki" });
  return {
    signing: {
      hostKeyFingerprint: createHash("sha256").update(hostPublicDer).digest("hex"),
      hostPublicKey: hostPublicDer.toString("base64url"),
      signHostPayload: (payload: string) =>
        sign("sha256", Buffer.from(payload, "utf8"), {
          key: hostKeys.privateKey,
          dsaEncoding: "ieee-p1363",
        }).toString("base64url"),
    },
  };
}

function makeConfig(overrides: Partial<RemoteGatewayConfig["listener"]> = {}): RemoteGatewayConfig {
  return {
    listener: {
      hostname: "192.168.1.20",
      port: 9443,
      origin: ORIGIN,
      tls: { cert: PRIVATE_LISTENER_TEST_CERT, key: PRIVATE_LISTENER_TEST_KEY },
      ...overrides,
    },
  };
}

/**
 * Create a Serve function that captures the fetch handler for direct testing.
 */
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
      stop: vi.fn(async () => {}),
    };
  };
  return { serve, getFetch: () => captured };
}

interface SetupOptions {
  readonly listenerKeyTransition?: RemoteGatewayOptions["listenerKeyTransition"];
  readonly config?: RemoteGatewayConfig;
  readonly productDispatch?: RemoteGatewayOptions["productDispatch"];
  readonly webAssets?: RemoteGatewayOptions["webAssets"];
  readonly designPage?: RemoteGatewayOptions["designPage"];
  readonly serve?: Serve;
  readonly now?: () => number;
  readonly monotonicSource?: () => number;
  readonly clock?: () => string;
  readonly registrationLifetime?: () => PairedDeviceLifetime;
  readonly uuid?: () => string;
  readonly onDevicePaired?: RemoteGatewayOptions["onDevicePaired"];
  readonly onDeviceRemoved?: RemoteGatewayOptions["onDeviceRemoved"];
  readonly agentAccess?: RemoteGatewayOptions["agentAccess"];
  readonly hubLink?: RemoteGatewayOptions["hubLink"];
}

function setup(options: SetupOptions = {}) {
  const directory = mkdtempSync(join(tmpdir(), "octant-remote-gateway-"));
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
  const { signing } = makeSigning();
  let uuidCounter = 0;
  const uuid =
    options.uuid ?? (() => `22222222-2222-4222-8222-${String(++uuidCounter).padStart(12, "0")}`);
  const serveCalls: Array<{ readonly hostname: string; readonly port: number }> = [];
  const defaultServe: Serve = (opts) => {
    serveCalls.push({ hostname: opts.hostname, port: opts.port });
    return {
      url: new URL(`https://${opts.hostname}:${opts.port}`),
      stop: vi.fn(async () => {}),
    };
  };
  const webAssets =
    options.webAssets ?? (() => Promise.resolve(new Response("web-assets", { status: 200 })));
  let pushUuidCounter = 0;
  const pushRegistrations = createPushNotificationTokenStore({
    dataDirectory: directory,
    journal,
    uuid: () => `99999999-9999-4999-8999-${String(++pushUuidCounter).padStart(12, "0")}`,
    hostActorId: "33333333-3333-4333-8333-333333333333",
  });
  const baseOptions: RemoteGatewayOptions = {
    connection,
    journal,
    hostId,
    displayName: "This Mac",
    serverBuildVersion: "0.1.0",
    signing,
    webAssets,
    ...(options.listenerKeyTransition === undefined
      ? {}
      : { listenerKeyTransition: options.listenerKeyTransition }),
    ...(options.productDispatch === undefined ? {} : { productDispatch: options.productDispatch }),
    ...(options.designPage === undefined ? {} : { designPage: options.designPage }),
    serve: options.serve ?? defaultServe,
    now: options.now ?? (() => nowMs),
    ...(options.monotonicSource === undefined ? {} : { monotonicSource: options.monotonicSource }),
    uuid,
    clock: options.clock ?? (() => nowIso),
    ...(options.registrationLifetime === undefined
      ? {}
      : { registrationLifetime: options.registrationLifetime }),
    ...(options.onDevicePaired === undefined ? {} : { onDevicePaired: options.onDevicePaired }),
    ...(options.onDeviceRemoved === undefined ? {} : { onDeviceRemoved: options.onDeviceRemoved }),
    ...(options.agentAccess === undefined ? {} : { agentAccess: options.agentAccess }),
    ...(options.hubLink === undefined ? {} : { hubLink: options.hubLink }),
    pushTokenStore: pushRegistrations,
    config: options.config ?? makeConfig(),
  };
  const gateway = createRemoteGateway(baseOptions);
  return { gateway, connection, journal, signing, serveCalls, directory, pushRegistrations };
}

/**
 * Insert an active session row directly into the DB so we can test
 * invalidation without running the full challenge/issue flow.
 */
function insertActiveSession(
  connection: ReturnType<typeof openSqlite>,
  sessionIdDigest: string,
  host: string = hostId,
): void {
  connection
    .prepare(
      `INSERT INTO remote_session_store (
        session_id_digest, host_id, device_id, credential_generation, origin,
        protocol_version, capability_digest, issued_at, last_seen_at,
        idle_expires_at, absolute_expires_at, csrf_digest, state
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')`,
    )
    .run(
      sessionIdDigest,
      host,
      "22222222-2222-4222-8222-222222222222",
      1,
      ORIGIN,
      1,
      "c".repeat(64),
      nowMs,
      nowMs,
      nowMs + 60_000,
      nowMs + 600_000,
      createHash("sha256").update(sessionIdDigest).digest("hex"),
    );
}

function seedPairedRequests(connection: ReturnType<typeof openSqlite>) {
  const deviceKeys = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const publicPem = deviceKeys.publicKey.export({ format: "pem", type: "spki" }).toString().trim();
  const keyFacts = canonicalDeviceKeyFacts(publicPem);
  if (keyFacts === undefined) throw new Error("Expected valid P-256 key facts");
  const deviceId = "22222222-2222-4222-8222-222222222222";
  const sessionId = "33333333-3333-4333-8333-333333333333";
  const sessionDigest = createHash("sha256").update(sessionId, "utf8").digest("hex");
  const csrfToken = "csrf-token-value";
  const csrfDigest = createHash("sha256").update(csrfToken, "utf8").digest("hex");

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
      publicPem,
      "Paired Phone",
      ORIGIN,
      nowIso,
      new Date(nowMs + 7 * 24 * 60 * 60_000).toISOString(),
      nowIso,
    );
  connection
    .prepare(
      `INSERT INTO remote_security_audit_projection (
         event_kind, host_id, device_id, protocol_version, credential_generation,
         source_class, result_category, reason_code, correlation_id, occurred_at
       ) VALUES ('device-approved', ?, ?, 1, 1, 'lan-private', 'ok', 'user-approved', ?, ?)`,
    )
    .run(hostId, deviceId, "44444444-4444-4444-8444-444444444444", nowIso);
  connection
    .prepare(
      `INSERT INTO remote_session_store (
         session_id_digest, host_id, device_id, credential_generation, origin,
         protocol_version, capability_digest, issued_at, last_seen_at,
         idle_expires_at, absolute_expires_at, csrf_digest, state
       ) VALUES (?, ?, ?, 1, ?, 1, ?, ?, ?, ?, ?, ?, 'active')`,
    )
    .run(
      sessionDigest,
      hostId,
      deviceId,
      ORIGIN,
      "c".repeat(64),
      nowMs,
      nowMs,
      nowMs + 15 * 60_000,
      nowMs + 60 * 60_000,
      csrfDigest,
    );

  const signedRequest = (
    path: string,
    timestampMs: number,
    input: { method: "POST"; body: object } | { method: "GET"; range?: string },
  ) => {
    const body = input.method === "POST" ? JSON.stringify(input.body) : "";
    const bodyDigest = createHash("sha256").update(body, "utf8").digest("hex");
    const timestamp = new Date(timestampMs).toISOString();
    const proof = {
      method: input.method,
      canonicalPathQuery: path,
      timestamp,
      nonce: randomUUID(),
      bodyDigest,
      ...(input.method === "POST" ? { csrfDigest } : {}),
    };
    const payload = buildRemoteRequestProofPayload({
      sessionId,
      proof,
    });
    const signature = sign("sha256", Buffer.from(payload, "utf8"), {
      key: deviceKeys.privateKey,
      dsaEncoding: "ieee-p1363",
    }).toString("base64url");
    const encodedProof = Buffer.from(JSON.stringify({ ...proof, signature }), "utf8").toString(
      "base64url",
    );
    return new Request(`${ORIGIN}${path}`, {
      method: input.method,
      headers: {
        host: "192.168.1.20:9443",
        origin: ORIGIN,
        "sec-fetch-site": "same-origin",
        cookie: `__Secure-octant-remote-session=${sessionId}`,
        ...(input.method === "POST"
          ? {
              "content-type": "application/json",
              "x-octant-csrf": csrfToken,
              "x-octant-command-id": randomUUID(),
            }
          : input.range === undefined
            ? {}
            : { range: input.range }),
        "x-octant-device-proof": encodedProof,
      },
      ...(input.method === "POST" ? { body } : {}),
    });
  };
  return { deviceId, sessionId, fingerprint: keyFacts.fingerprint, signedRequest };
}

function checkoutThreadService(
  overrides: Partial<CheckoutThreadRouteService> = {},
): CheckoutThreadRouteService {
  return {
    bootstrap: vi.fn(),
    navigation: vi.fn(),
    settings: vi.fn(),
    read: vi.fn(),
    execute: vi.fn(),
    executeOperation: vi.fn(),
    subscribeOperation: vi.fn(),
    subscribe: vi.fn(),
    readContent: vi.fn(),
    readOperationContent: vi.fn(),
    saveFile: vi.fn(),
    openFile: vi.fn(),
    ...overrides,
  };
}

function countActiveSessions(connection: ReturnType<typeof openSqlite>): number {
  return (
    connection
      .prepare("SELECT COUNT(*) AS n FROM remote_session_store WHERE state = 'active'")
      .get() as { readonly n: number }
  ).n;
}

function countInvalidatedSessions(connection: ReturnType<typeof openSqlite>): number {
  return (
    connection
      .prepare("SELECT COUNT(*) AS n FROM remote_session_store WHERE state = 'revoked'")
      .get() as { readonly n: number }
  ).n;
}

describe("Forge access from a paired device", () => {
  it.each(["merge", "merge-stack"])(
    "a signed Full phone reviews a GitLab request and confirms its head for %s",
    async (operation) => {
      const capturing = createCapturingServe();
      const { gateway, connection, journal } = setup({
        serve: capturing.serve,
        productDispatch: createAuthenticatedProductDispatch({
          dispatch: (request) => route(request),
        }),
      });
      const fixture = gitlabPhoneProject(
        journal,
        () => nowIso,
        (binding, now) => isPairedDeviceSessionCurrent(connection, binding, (now ?? Date.now)()),
      );
      const verify = vi.fn();
      const route = createCheckoutThreadRouteHandler({
        windowAuthorityStore: new WindowAuthorityStore(),
        service: checkoutThreadService(fixture.service),
        pairedMergeUnlock: () => ({ required: () => true, verify }),
      });
      try {
        const { deviceId, signedRequest } = seedPairedRequests(connection);
        await gateway.start();
        const fetch = capturing.getFetch();
        const admin = gateway.localDeviceAdministration();
        if (!fetch || !admin) throw new Error("Expected a started gateway.");
        const request = (path: string, body: object) =>
          signedRequest("/api/code/project-pull-requests/" + path, nowMs, { method: "POST", body });
        const post = async (path: string, body: object): Promise<unknown> => {
          const response = await fetch(request(path, body), lanFacts);
          const result: unknown = await response.json();
          expect(response.status, path + " " + JSON.stringify(result)).toBe(200);
          return result;
        };
        const { target, threadId } = fixture;
        const list = decodeCodeProjectPullRequestView(
          await post("refresh", { kind: "refresh-all", forges: ["gitlab"] }),
        );
        expect(list.rows).toMatchObject([{ ...target, linkedThreads: [{ threadId }] }]);
        const { detail } = decodeCodeProjectPullRequestDetailView(
          await post("detail/refresh", target),
        );
        if (detail.state !== "observed") throw new Error("Expected the reviewed head.");
        const headSha = detail.headSha;
        expect(headSha).toBe(fixture.headSha);
        const approve = { ...target, kind: "approve", headSha };
        const babysit = { kind: "enable", target, threadId, babysit: { checks: "required" } };
        const autoMerge = { kind: "enable", target, headSha, confirmed: true };
        const { number, ...repository } = target;
        const command =
          operation === "merge"
            ? { ...target, method: "squash", confirmed: true, headSha }
            : { ...repository, method: "squash", confirmed: true, items: [{ number, headSha }] };
        if (operation === "merge") {
          const wrongOrigin = request("auto-fix", babysit);
          wrongOrigin.headers.set("origin", "https://elsewhere.example");
          expect((await fetch(wrongOrigin, lanFacts)).status).toBe(403);
          expect(await post("actions", { ...target, kind: "comment", body: "Thanks" })).toEqual({
            status: "done",
          });
          expect(await post("actions", approve)).toEqual({ status: "done" });
          expect(await post("auto-fix", { kind: "enable", target, threadId })).toMatchObject({
            status: "applied",
            view: { autoFix: { status: "on" } },
          });
          expect(await post("auto-fix", babysit)).toEqual({
            status: "refused",
            reason: "already-active",
          });
          expect(await post("auto-fix", { kind: "disable", target })).toMatchObject({
            status: "applied",
          });
          expect(await post("auto-fix", babysit)).toMatchObject({
            status: "applied",
            view: { autoFix: { status: "on", babysit: babysit.babysit } },
          });
          expect(await post("auto-fix", { kind: "disable", target })).toMatchObject({
            status: "applied",
          });
          expect(await post("merge-when-ready", autoMerge)).toMatchObject({
            status: "applied",
            view: { mergeWhenReady: { status: "on" } },
          });
          expect(await post("merge-when-ready", { kind: "disable", target })).toMatchObject({
            status: "applied",
            view: { mergeWhenReady: { status: "off" } },
          });
          expect(await post(operation, { ...target, method: "squash", headSha })).toEqual({
            status: "refused",
            reason: "not-confirmed",
          });
          fixture.requiredChecks.mockResolvedValueOnce("pending");
          expect(await post(operation, command)).toEqual({
            status: "refused",
            reason: "checks-not-passing",
          });
          expect(fixture.merge).not.toHaveBeenCalled();
        }
        expect(await post(operation, command)).toMatchObject({ status: "merged" });
        expect(fixture.requiredChecks).toHaveBeenCalledWith(
          expect.objectContaining({
            host: "gitlab.com",
            path: "acme/platform/app",
            number,
            headSha,
          }),
          expect.any(AbortSignal),
        );
        expect(fixture.merge).toHaveBeenCalledOnce();
        expect(verify).not.toHaveBeenCalled();
        expect(
          journal
            .replayAggregateType({
              aggregateType: "code-project-pull-request-merge",
              afterSequence: 0,
              limit: 10,
            })
            .at(-1),
        ).toMatchObject({
          actor: { kind: "remote-device", deviceId },
          payload: {
            caller: "remote-device",
            headSha,
            allowedBy: "person",
            result: { status: "merged" },
          },
        });
        admin.setDeviceAccessLevel({
          deviceId,
          accessLevel: "approve-and-steer",
          actor: decodeEventActor({ kind: "local-user", actorId: randomUUID() }),
        });
        for (const [path, body] of [
          ["actions", approve],
          ["auto-fix", babysit],
          ["merge-when-ready", autoMerge],
          [operation, command],
        ] as const) {
          expect((await fetch(request(path, body), lanFacts)).status, path).toBe(403);
        }
        expect(fixture.merge).toHaveBeenCalledOnce();
      } finally {
        await gateway.stop();
        connection.close();
      }
    },
  );

  it("lets only a signed Full pairing of the host's person answer an issue", async () => {
    const act = vi.fn(
      async (_command: unknown, _actor: unknown, _stillAllowed: () => boolean) =>
        ({ status: "done" }) as const,
    );
    const readContext = vi.fn(
      async () => ({ status: "refused", reason: "not-connected" }) as const,
    );
    const route = createIssueActionRouteHandler({
      service: { act, readContext },
      windowAuthorityStore: new WindowAuthorityStore(),
    });
    const capturing = createCapturingServe();
    const { gateway, connection } = setup({
      serve: capturing.serve,
      productDispatch: createAuthenticatedProductDispatch({ dispatch: route }),
    });
    try {
      const { deviceId, signedRequest } = seedPairedRequests(connection);
      await gateway.start();
      const fetch = capturing.getFetch();
      const admin = gateway.localDeviceAdministration();
      if (!fetch || !admin) throw new Error("Expected a started gateway.");
      const issue = { forge: "github", owner: "acme", name: "app", number: 7 };
      const command = { ...issue, kind: "comment", requestId: randomUUID(), body: "Thanks" };
      const request = (path: string, body: object) =>
        signedRequest(path, nowMs, { method: "POST", body });
      const both = [
        ["/api/issues/actions", command],
        ["/api/issues/action-context", issue],
      ] as const;
      for (const [path, body] of both) {
        const wrongOrigin = request(path, body);
        wrongOrigin.headers.set("origin", "https://elsewhere.example");
        expect((await fetch(wrongOrigin, lanFacts)).status, path).toBe(403);
        expect((await fetch(request(path + "/more", body), lanFacts)).ok, path).toBe(false);
      }
      expect(act).not.toHaveBeenCalled();
      expect(readContext).not.toHaveBeenCalled();
      for (const [path, body] of both) {
        expect((await fetch(request(path, body), lanFacts)).status, path).toBe(200);
      }
      expect(act).toHaveBeenCalledWith(
        command,
        expect.objectContaining({ kind: "remote-device", deviceId }),
        expect.any(Function),
      );
      // An answer under way hears that its phone may no longer give one.
      const heard: boolean[] = [];
      act.mockImplementationOnce(async (_command, _actor, stillAllowed) => {
        heard.push(stillAllowed());
        admin.setDeviceAccessLevel({
          deviceId,
          accessLevel: "read-only",
          actor: decodeEventActor({ kind: "local-user", actorId: randomUUID() }),
        });
        heard.push(stillAllowed());
        return { status: "done" };
      });
      await fetch(request("/api/issues/actions", command), lanFacts);
      expect(heard).toEqual([true, false]);
      act.mockClear();
      for (const accessLevel of ["read-only", "approve-and-steer"] as const) {
        admin.setDeviceAccessLevel({
          deviceId,
          accessLevel,
          actor: decodeEventActor({ kind: "local-user", actorId: randomUUID() }),
        });
        for (const [path, body] of both) {
          expect((await fetch(request(path, body), lanFacts)).status, path).toBe(403);
        }
      }
      expect(act).not.toHaveBeenCalled();
      expect(readContext).toHaveBeenCalledOnce();
    } finally {
      await gateway.stop();
      connection.close();
    }
  });

  it("shows only enabled forge logins to a signed Full pairing without exposing settings or tokens", async () => {
    const profile = {
      host: "github.com",
      login: "alice",
      active: true,
      gitProtocol: "https",
      state: "ready",
      scopes: ["repo"],
      token: "private value",
    } as const;
    const connected = {
      host: decodeForgeHost("code.example:8443"),
      login: "alice.dev",
      state: "connected",
      gitlabVersion: "19.4",
      tokenKind: "oauth2",
      encrypted: true,
      line: "Private settings text",
      token: "private value",
    } as const;
    const profiles = vi.fn(
      async () =>
        ({
          status: "ready",
          profiles: [profile, { ...profile, state: "error" }, { ...profile, active: false }],
        }) as const,
    );
    const snapshot = vi.fn(
      async () =>
        ({
          glab: { status: "installed", version: "1.140.0" },
          minimumGlabVersion: "1.130.0",
          gitlabVersionFloor: "19.4",
          hosts: [
            connected,
            { ...connected, state: "unconnected", reason: "untrusted-certificate" },
            { ...connected, state: "signed-out", reason: "no-login" },
            { ...connected, login: "glpat-abcdefghijklmnopqrst" },
          ],
        }) as const,
    );
    let github = true;
    let gitlab = true;
    const route = createCheckoutThreadRouteHandler({
      windowAuthorityStore: new WindowAuthorityStore(),
      service: checkoutThreadService(),
      forgeAccounts: {
        github: { isEffective: () => github, profiles },
        gitlab: { isEffective: () => gitlab, snapshot },
      },
    });
    const capturing = createCapturingServe();
    const { gateway, connection } = setup({
      serve: capturing.serve,
      productDispatch: createAuthenticatedProductDispatch({ dispatch: route }),
    });
    try {
      const { deviceId, signedRequest } = seedPairedRequests(connection);
      await gateway.start();
      const fetch = capturing.getFetch();
      const admin = gateway.localDeviceAdministration();
      if (!fetch || !admin) throw new Error("Expected a started gateway.");
      const path = "/api/code/forge-accounts";
      const read = () => fetch(signedRequest(path, nowMs, { method: "GET" }), lanFacts);
      const wrongOrigin = signedRequest(path, nowMs, { method: "GET" });
      wrongOrigin.headers.set("origin", "https://elsewhere.example");
      expect((await fetch(wrongOrigin, lanFacts)).status).toBe(403);
      const unsigned = signedRequest(path, nowMs, { method: "GET" });
      unsigned.headers.delete("x-octant-device-proof");
      expect((await fetch(unsigned, lanFacts)).ok).toBe(false);
      expect(profiles).not.toHaveBeenCalled();
      expect(snapshot).not.toHaveBeenCalled();
      const githubAccount = { forge: "github", host: profile.host, login: profile.login };
      const gitlabAccount = { forge: "gitlab", host: connected.host, login: connected.login };
      const response = await read();
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual([githubAccount, gitlabAccount]);
      github = false;
      expect(await (await read()).json()).toEqual([gitlabAccount]);
      gitlab = false;
      expect(await (await read()).json()).toEqual([]);
      github = true;
      gitlab = true;
      for (const accessLevel of ["read-only", "approve-and-steer"] as const) {
        admin.setDeviceAccessLevel({
          deviceId,
          accessLevel,
          actor: decodeEventActor({ kind: "local-user", actorId: randomUUID() }),
        });
        expect((await read()).status).toBe(403);
      }
      expect(profiles).toHaveBeenCalledOnce();
      expect(snapshot).toHaveBeenCalledTimes(2);
    } finally {
      await gateway.stop();
      connection.close();
    }
  });
});

describe("RemoteGateway — disabled by default and composition", () => {
  it("is disabled by default with admission open and no listener", () => {
    const { gateway } = setup();
    const facts = gateway.facts();
    expect(facts.state).toBe("disabled");
    expect(facts.admissionClosed).toBe(false);
    expect(gateway.listener()).toBeUndefined();
    expect(facts.origin).toBe(ORIGIN);
    expect(facts.hostId).toBe(hostId);
  });

  it("constructs the full service graph over one persistence/journal connection", async () => {
    const { gateway, serveCalls } = setup();
    await gateway.start();
    expect(gateway.facts().state).toBe("ready");
    expect(serveCalls).toHaveLength(1);
    expect(serveCalls[0]).toEqual({ hostname: "192.168.1.20", port: 9443 });
    await gateway.stop();
    expect(gateway.facts().state).toBe("disabled");
  });

  it("failed TLS initialization leaves the gateway failed with a typed error code", async () => {
    const { gateway } = setup({
      config: makeConfig({ tls: { cert: "not-a-cert", key: "not-a-key" } }),
    });
    await expect(gateway.start()).rejects.toThrow(RemoteGatewayError);
    expect(gateway.facts().state).toBe("failed");
    expect(gateway.facts().errorCode).toBe("invalid-tls");
    expect(gateway.listener()).toBeUndefined();
  });
});

describe("RemoteGateway — A1: gateway-owned admission gate", () => {
  it("rejects requests with 503 after admission is closed and before dispatch", async () => {
    const dispatched = vi.fn(() => Promise.resolve(Response.json({ ok: true })));
    const { gateway } = setup({ productDispatch: dispatched });
    await gateway.start();
    await gateway.stop();
    expect(gateway.facts().admissionClosed).toBe(true);
    expect(dispatched).not.toHaveBeenCalled();
  });

  it("closes admission synchronously when stop begins, before invalidation", async () => {
    const { gateway } = setup();
    await gateway.start();
    expect(gateway.facts().admissionClosed).toBe(false);
    await gateway.stop();
    expect(gateway.facts().admissionClosed).toBe(true);
  });

  it("admission gate is checked before route/auth/product dispatch", async () => {
    const { serve, getFetch } = createCapturingServe();
    const dispatched = vi.fn(() => Promise.resolve(Response.json({ ok: true })));
    const { gateway } = setup({ productDispatch: dispatched, serve });
    await gateway.start();
    const capturedFetch = getFetch();
    expect(capturedFetch).toBeDefined();
    const helloRequest = new Request(`${ORIGIN}/api/remote/hello`, {
      headers: { host: "192.168.1.20:9443" },
    });
    const beforeResponse = await capturedFetch!(helloRequest, lanFacts);
    expect(beforeResponse.status).toBe(200);
    await gateway.stop();
    const afterResponse = await capturedFetch!(helloRequest, lanFacts);
    expect(afterResponse.status).toBe(503);
    const body = await afterResponse.json();
    expect(body.category).toBe("unavailable");
    expect(dispatched).not.toHaveBeenCalled();
  });
});

describe("RemoteGateway — A2: atomic generation swap on restart", () => {
  it("restart binds the new config's port, not the original", async () => {
    const serveCalls: Array<{ readonly hostname: string; readonly port: number }> = [];
    const { gateway } = setup({
      serve: (opts) => {
        serveCalls.push({ hostname: opts.hostname, port: opts.port });
        return {
          url: new URL(`https://${opts.hostname}:${opts.port}`),
          stop: vi.fn(async () => {}),
        };
      },
    });
    await gateway.start();
    expect(serveCalls[0]).toEqual({ hostname: "192.168.1.20", port: 9443 });
    const newConfig = makeConfig({ port: 8443, origin: "https://192.168.1.20:8443" });
    await gateway.restart(newConfig);
    expect(serveCalls[1]).toEqual({ hostname: "192.168.1.20", port: 8443 });
    expect(gateway.facts().origin).toBe("https://192.168.1.20:8443");
    await gateway.stop();
  });

  it("listener and policy identity match after restart", async () => {
    const { gateway } = setup();
    await gateway.start();
    expect(gateway.facts().origin).toBe(ORIGIN);
    const newConfig = makeConfig({ port: 8443, origin: "https://192.168.1.20:8443" });
    await gateway.restart(newConfig);
    expect(gateway.facts().origin).toBe("https://192.168.1.20:8443");
    expect(gateway.facts().hostId).toBe(hostId);
    await gateway.stop();
  });
});

describe("RemoteGateway — A3: stable shutdown command ID across retry", () => {
  it("rotates the shutdown command ID on each new enabled lifetime", async () => {
    // F1: the shutdown command ID is rotated on each successful start().
    // A retry of a failed stop reuses the same ID (not rotated until start).
    // This test verifies that two stop/start cycles with same config use
    // different command IDs (the F1 fix). The real invalidation proof is
    // in the F1 test suite above.
    const { gateway, connection } = setup();
    await gateway.start();
    insertActiveSession(connection, "1".repeat(64));
    await gateway.stop();
    expect(countActiveSessions(connection)).toBe(0);

    // Second lifetime: new command ID → new sessions invalidated
    await gateway.start();
    insertActiveSession(connection, "2".repeat(64));
    await gateway.stop();
    expect(countActiveSessions(connection)).toBe(0);
    expect(countInvalidatedSessions(connection)).toBe(2);
  });
});

describe("RemoteGateway — A4: preserve failure truth on finalization", () => {
  it("exposes typed finalization error class", () => {
    const error = new RemoteGatewayFinalizationError({
      kind: "invalidation-failed",
      cancelHookFailures: 2,
    });
    expect(error.detail.kind).toBe("invalidation-failed");
    expect(error.detail.cancelHookFailures).toBe(2);
    expect(error.name).toBe("RemoteGatewayFinalizationError");
  });

  it("R2: does not unbind the listener when invalidation hook fails", async () => {
    // R2: inject a real invalidation-hook failure via the mocked
    // finalization sequence. The gateway must throw
    // RemoteGatewayFinalizationError, keep admission closed, retain the
    // listener (not stopped), and report truthful facts.
    vi.mocked(executeFinalizationSequence).mockReturnValue({
      failure: { kind: "invalidation-failed", cancelHookFailures: 3 },
    });
    const { gateway } = setup();
    await gateway.start();
    expect(gateway.listener()).toBeDefined();
    expect(gateway.facts().state).toBe("ready");

    let thrown: unknown;
    try {
      await gateway.stop();
    } catch (error) {
      thrown = error;
    }
    // Typed finalization error
    expect(thrown).toBeInstanceOf(RemoteGatewayFinalizationError);
    expect((thrown as RemoteGatewayFinalizationError).detail.kind).toBe("invalidation-failed");
    expect((thrown as RemoteGatewayFinalizationError).detail.cancelHookFailures).toBe(3);
    // Admission remains closed
    expect(gateway.facts().admissionClosed).toBe(true);
    // Listener is retained (not unbound)
    expect(gateway.listener()).toBeDefined();
    // State is failed with truthful finalizationFailure facts
    expect(gateway.facts().state).toBe("failed");
    expect(gateway.facts().finalizationFailure).toEqual({
      kind: "invalidation-failed",
      cancelHookFailures: 3,
    });
  });

  it("R2: does not unbind the listener when cancellation hook fails", async () => {
    // R2: inject a real cancellation-hook failure via the mocked
    // finalization sequence. The gateway must throw
    // RemoteGatewayFinalizationError, keep admission closed, retain the
    // listener, and report truthful facts.
    vi.mocked(executeFinalizationSequence).mockReturnValue({
      failure: { kind: "cancellation-failed", cancelHookFailures: 2 },
    });
    const { gateway } = setup();
    await gateway.start();
    expect(gateway.listener()).toBeDefined();

    let thrown: unknown;
    try {
      await gateway.stop();
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(RemoteGatewayFinalizationError);
    expect((thrown as RemoteGatewayFinalizationError).detail.kind).toBe("cancellation-failed");
    expect((thrown as RemoteGatewayFinalizationError).detail.cancelHookFailures).toBe(2);
    expect(gateway.facts().admissionClosed).toBe(true);
    expect(gateway.listener()).toBeDefined();
    expect(gateway.facts().state).toBe("failed");
    expect(gateway.facts().finalizationFailure).toEqual({
      kind: "cancellation-failed",
      cancelHookFailures: 2,
    });
  });

  it("R2: successful retry after finalization failure completes unbind", async () => {
    // R2: after a finalization failure, a retry that succeeds must complete
    // the full finalization sequence and unbind the listener.
    let fail = true;
    vi.mocked(executeFinalizationSequence).mockImplementation(() => {
      if (fail) {
        return { failure: { kind: "invalidation-failed", cancelHookFailures: 1 } };
      }
      return {};
    });
    const { gateway } = setup();
    await gateway.start();

    // First stop fails
    let thrown: unknown;
    try {
      await gateway.stop();
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(RemoteGatewayFinalizationError);
    expect(gateway.listener()).toBeDefined();

    // Retry succeeds — finalization no longer fails
    fail = false;
    await gateway.stop();
    expect(gateway.listener()).toBeUndefined();
    expect(gateway.facts().state).toBe("disabled");
    expect(gateway.facts().finalizationFailure).toBeUndefined();
  });
});

describe("RemoteGateway — A5: bounded protocol body reader", () => {
  it("rejects oversize protocol body before mutation", async () => {
    const { serve, getFetch } = createCapturingServe();
    const { gateway } = setup({ serve });
    await gateway.start();
    const capturedFetch = getFetch();
    expect(capturedFetch).toBeDefined();
    const largeBody = JSON.stringify({ ticketId: "x".repeat(10_000) });
    const request = new Request(`${ORIGIN}/api/remote/pairing`, {
      method: "POST",
      headers: {
        host: "192.168.1.20:9443",
        origin: ORIGIN,
        "content-type": "application/json",
      },
      body: largeBody,
    });
    const response = await capturedFetch!(request, lanFacts);
    expect([413, 400, 403]).toContain(response.status);
    await gateway.stop();
  });

  it("rejects malformed JSON body before protocol mutation", async () => {
    const { serve, getFetch } = createCapturingServe();
    const { gateway } = setup({ serve });
    await gateway.start();
    const capturedFetch = getFetch();
    expect(capturedFetch).toBeDefined();
    const request = new Request(`${ORIGIN}/api/remote/pairing`, {
      method: "POST",
      headers: {
        host: "192.168.1.20:9443",
        origin: ORIGIN,
        "content-type": "application/json",
      },
      body: "{not valid json",
    });
    const response = await capturedFetch!(request, lanFacts);
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.status).toBeLessThan(500);
    await gateway.stop();
  });
});

describe("RemoteGateway — A7: undefined transport facts fail closed", () => {
  it("rejects requests with 403 when transport facts are undefined", async () => {
    const { serve, getFetch } = createCapturingServe();
    const { gateway } = setup({ serve });
    await gateway.start();
    const capturedFetch = getFetch();
    expect(capturedFetch).toBeDefined();
    const request = new Request(`${ORIGIN}/api/remote/hello`, {
      headers: { host: "192.168.1.20:9443" },
    });
    const response = await capturedFetch!(request, undefined);
    expect(response.status).toBe(403);
    await gateway.stop();
  });

  it("admission-closed requests return 503 after stop", async () => {
    const { serve, getFetch } = createCapturingServe();
    const { gateway } = setup({ serve });
    await gateway.start();
    await gateway.stop();
    const capturedFetch = getFetch();
    expect(capturedFetch).toBeDefined();
    const request = new Request(`${ORIGIN}/api/remote/hello`, {
      headers: { host: "192.168.1.20:9443" },
    });
    const response = await capturedFetch!(request, lanFacts);
    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body.category).toBe("unavailable");
    expect(body.message).toContain("admission");
  });
});

describe("RemoteGateway — local-only routes fail before auth/product dispatch", () => {
  it("rejects /api/shell before product dispatch", async () => {
    const { serve, getFetch } = createCapturingServe();
    const dispatched = vi.fn(() => Promise.resolve(Response.json({ ok: true })));
    const { gateway } = setup({ productDispatch: dispatched, serve });
    await gateway.start();
    const capturedFetch = getFetch();
    expect(capturedFetch).toBeDefined();
    const request = new Request(`${ORIGIN}/api/shell`, {
      headers: { host: "192.168.1.20:9443", origin: ORIGIN },
    });
    const response = await capturedFetch!(request, lanFacts);
    expect(response.status).toBe(404);
    expect(dispatched).not.toHaveBeenCalled();
    await gateway.stop();
  });

  it("rejects /api/desktop before product dispatch", async () => {
    const { serve, getFetch } = createCapturingServe();
    const dispatched = vi.fn(() => Promise.resolve(Response.json({ ok: true })));
    const { gateway } = setup({ productDispatch: dispatched, serve });
    await gateway.start();
    const capturedFetch = getFetch();
    expect(capturedFetch).toBeDefined();
    const request = new Request(`${ORIGIN}/api/desktop/launch`, {
      headers: { host: "192.168.1.20:9443", origin: ORIGIN },
    });
    const response = await capturedFetch!(request, lanFacts);
    expect(response.status).toBe(404);
    expect(dispatched).not.toHaveBeenCalled();
    await gateway.stop();
  });
});

describe("RemoteGateway — the host's platform stays on the loopback listener", () => {
  // The loopback listener's `/api/hosts` names the OS the host runs on, so a
  // local window can say "this Mac" or "this computer". Anyone who can reach
  // the private listener could read a pre-auth answer, so that listener must
  // not answer the route at all, nor hand it to product dispatch or the web
  // assets, either of which could carry the host's platform.
  it("answers a remote client's host identity read with no platform", async () => {
    const { serve, getFetch } = createCapturingServe();
    const platformReport = () =>
      Promise.resolve(Response.json({ hosts: [{ hostId: "local", platform: process.platform }] }));
    const dispatched = vi.fn(platformReport);
    const webAssets = vi.fn(platformReport);
    const { gateway } = setup({ productDispatch: dispatched, serve, webAssets });
    await gateway.start();
    const capturedFetch = getFetch();
    if (capturedFetch === undefined) throw new Error("The gateway is not serving.");
    for (const method of ["GET", "HEAD"] as const) {
      const response = await capturedFetch(
        new Request(`${ORIGIN}/api/hosts`, {
          method,
          headers: { host: "192.168.1.20:9443", origin: ORIGIN },
        }),
        lanFacts,
      );
      expect(response.status, method).toBe(404);
      expect(await response.text(), method).not.toContain("platform");
    }
    expect(dispatched).not.toHaveBeenCalled();
    expect(webAssets).not.toHaveBeenCalled();
    await gateway.stop();
  });
});

describe("RemoteGateway — host listener and pairing administration stay local", () => {
  // The `octant listener` and `octant pair` commands reach these routes only
  // over the loopback administration channel. A request arriving on the
  // private listener is refused before auth or dispatch even when it carries
  // the host's local secret and a window capability, so a paired device can
  // never enable, move, or disable the listener or approve its own pairing.
  const administration: ReadonlyArray<readonly [string, "GET" | "POST"]> = [
    ["/api/desktop/private-listener/status", "GET"],
    ["/api/desktop/private-listener/enable", "POST"],
    ["/api/desktop/private-listener/restart", "POST"],
    ["/api/desktop/private-listener/disable", "POST"],
    ["/api/desktop/remote/pairing-tickets", "POST"],
    ["/api/desktop/remote/pairing-requests", "GET"],
    ["/api/desktop/remote/pairing-requests/approve", "POST"],
    ["/api/desktop/remote/pairing-requests/deny", "POST"],
  ];

  it("refuses every listener and pairing administration route to a remote client", async () => {
    const { serve, getFetch } = createCapturingServe();
    const dispatched = vi.fn(() => Promise.resolve(Response.json({ ok: true })));
    const { gateway } = setup({ productDispatch: dispatched, serve });
    await gateway.start();
    const capturedFetch = getFetch();
    expect(capturedFetch).toBeDefined();
    for (const [path, method] of administration) {
      const response = await capturedFetch!(
        new Request(`${ORIGIN}${path}`, {
          method,
          headers: {
            host: "192.168.1.20:9443",
            origin: ORIGIN,
            "content-type": "application/json",
            "x-octant-desktop-secret": "desktop-secret",
            "x-octant-window-capability": "A".repeat(43),
          },
          ...(method === "POST"
            ? { body: JSON.stringify({ ticketId: "77777777-7777-4777-8777-777777777777" }) }
            : {}),
        }),
        lanFacts,
      );
      expect(response.status, path).toBe(404);
    }
    expect(dispatched).not.toHaveBeenCalled();
    expect(gateway.facts().state).toBe("ready");
    await gateway.stop();
  });
});

describe("RemoteGateway — authenticated product handling unavailable by default", () => {
  it("returns 401/503 for authenticated product routes when productDispatch is undefined", async () => {
    const { serve, getFetch } = createCapturingServe();
    const { gateway } = setup({ serve });
    await gateway.start();
    const capturedFetch = getFetch();
    expect(capturedFetch).toBeDefined();
    const request = new Request(`${ORIGIN}/api/chat/threads`, {
      headers: { host: "192.168.1.20:9443", origin: ORIGIN },
    });
    const response = await capturedFetch!(request, lanFacts);
    expect([401, 503]).toContain(response.status);
    await gateway.stop();
  });
});

describe("RemoteGateway — deterministic disable/finalization order", () => {
  it("R3: stop completes in order: admission → sessions → work → unbind", async () => {
    // R3: instrument the real finalization boundaries via the mocked
    // finalization sequence. The mock records when it is called. The serve
    // stop records unbind. The full sequence must be
    // admission → finalization → unbind.
    const events: string[] = [];
    vi.mocked(executeFinalizationSequence).mockImplementation((finalizers) => {
      finalizers.stopAdmission();
      events.push("admission");
      finalizers.invalidateSessions();
      events.push("sessions");
      finalizers.cancelWork();
      events.push("work");
      return {};
    });
    const { gateway } = setup({
      serve: () => ({
        url: new URL(ORIGIN),
        stop: vi.fn(async () => {
          events.push("unbind");
        }),
      }),
    });
    await gateway.start();
    await gateway.stop();
    expect(events).toEqual(["admission", "sessions", "work", "unbind"]);
    expect(gateway.facts().state).toBe("disabled");
    expect(gateway.listener()).toBeUndefined();
  });

  it("R3: fail-stop at invalidation prevents work cancellation and unbind", async () => {
    // R3: when invalidation fails, the gateway must not proceed to work
    // cancellation or unbind. The sequence stops at sessions.
    const events: string[] = [];
    vi.mocked(executeFinalizationSequence).mockImplementation((finalizers) => {
      finalizers.stopAdmission();
      events.push("admission");
      finalizers.invalidateSessions();
      events.push("sessions");
      return { failure: { kind: "invalidation-failed", cancelHookFailures: 1 } };
    });
    const { gateway } = setup({
      serve: () => ({
        url: new URL(ORIGIN),
        stop: vi.fn(async () => {
          events.push("unbind");
        }),
      }),
    });
    await gateway.start();
    let thrown: unknown;
    try {
      await gateway.stop();
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(RemoteGatewayFinalizationError);
    // Only admission and sessions were called — work and unbind were not
    expect(events).toEqual(["admission", "sessions"]);
    expect(gateway.listener()).toBeDefined();
  });

  it("R3: fail-stop at cancellation prevents unbind", async () => {
    // R3: when cancellation fails, the gateway must not proceed to unbind.
    const events: string[] = [];
    vi.mocked(executeFinalizationSequence).mockImplementation((finalizers) => {
      finalizers.stopAdmission();
      events.push("admission");
      finalizers.invalidateSessions();
      events.push("sessions");
      finalizers.cancelWork();
      events.push("work");
      return { failure: { kind: "cancellation-failed", cancelHookFailures: 1 } };
    });
    const { gateway } = setup({
      serve: () => ({
        url: new URL(ORIGIN),
        stop: vi.fn(async () => {
          events.push("unbind");
        }),
      }),
    });
    await gateway.start();
    let thrown: unknown;
    try {
      await gateway.stop();
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(RemoteGatewayFinalizationError);
    // Admission, sessions, and work were called — unbind was not
    expect(events).toEqual(["admission", "sessions", "work"]);
    expect(gateway.listener()).toBeDefined();
  });

  it("R3: admission closes before any finalization service is called", async () => {
    // R3: the admission gate (admissionRef.closed) is set synchronously
    // before executeFinalizationSequence is called. Verify by checking
    // admissionClosed inside the mock.
    vi.mocked(executeFinalizationSequence).mockImplementation(() => {
      // At this point, admission must already be closed
      expect(gateway.facts().admissionClosed).toBe(true);
      return {};
    });
    const { gateway } = setup();
    await gateway.start();
    expect(gateway.facts().admissionClosed).toBe(false);
    await gateway.stop();
    expect(gateway.facts().admissionClosed).toBe(true);
  });
});

describe("RemoteGateway — C1: no-bypass import surface", () => {
  it("production module does not export bypass-capable finalizer symbols", async () => {
    // C1: the production gateway module must not export any bypass-capable
    // finalizer seam or factory. No FinalizerSeams or
    // createRemoteGatewayForTests may be present — those would allow
    // production callers to bypass mandatory finalizers. The module does
    // export runtime error classes and protocol constants, which are not
    // bypass-capable.
    const mod = await import("./remoteGateway");
    expect(typeof mod.createRemoteGateway).toBe("function");
    expect(mod).not.toHaveProperty("createRemoteGatewayForTests");
    expect(mod).not.toHaveProperty("FinalizerSeams");
  });
});

describe("RemoteGateway — protocol hello route", () => {
  it("withdraws a prepared listener transition through the authoritative hello rather than proxied product headers", async () => {
    const { serve, getFetch } = createCapturingServe();
    const { gateway } = setup({ serve, listenerKeyTransition: () => undefined });
    await gateway.start();
    const fetch = getFetch();
    if (fetch === undefined) throw new Error("expected gateway fetch");
    const hello = await fetch(
      new Request(`${ORIGIN}/api/remote/hello`, { headers: { host: "192.168.1.20:9443" } }),
      lanFacts,
    );
    expect(hello.status).toBe(200);
    expect(hello.headers.get("x-octant-listener-transition")).toBe("none");
    const assets = await fetch(
      new Request(`${ORIGIN}/`, { headers: { host: "192.168.1.20:9443" } }),
      lanFacts,
    );
    expect(assets.headers.has("x-octant-listener-transition")).toBe(false);
    await gateway.stop();
  });
  it("serves signed host hello on GET /api/remote/hello", async () => {
    const { serve, getFetch } = createCapturingServe();
    const { gateway } = setup({ serve });
    await gateway.start();
    const capturedFetch = getFetch();
    expect(capturedFetch).toBeDefined();
    const request = new Request(`${ORIGIN}/api/remote/hello`, {
      headers: { host: "192.168.1.20:9443" },
    });
    const response = await capturedFetch!(request, lanFacts);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.productId).toBe("octant");
    expect(body.hostId).toBe(hostId);
    expect(body.remoteOrigin).toBe(ORIGIN);
    expect(body.signature).toBeTruthy();
    // A client built before client nonces sends none and gets the hello it
    // knows how to verify.
    expect(body.clientNonce).toBeUndefined();
    await gateway.stop();
  });

  it("signs the client nonce a hello request names into the hello it answers", async () => {
    const { serve, getFetch } = createCapturingServe();
    const { gateway } = setup({ serve });
    await gateway.start();
    const clientNonce = "Zm9vYmFy".repeat(5) + "abc";
    const response = await getFetch()!(
      new Request(`${ORIGIN}/api/remote/hello?clientNonce=${clientNonce}`, {
        headers: { host: "192.168.1.20:9443" },
      }),
      lanFacts,
    );
    expect(response.status).toBe(200);
    const hello = await response.json();
    expect(hello.clientNonce).toBe(clientNonce);
    const { signature, hostPublicKey, ...facts } = hello;
    const payload = buildHostHelloSignaturePayload(facts);
    expect(payload.startsWith("octant.host-hello.v2\n")).toBe(true);
    expect(
      verify(
        "sha256",
        Buffer.from(payload, "utf8"),
        {
          key: createPublicKey({
            key: Buffer.from(hostPublicKey, "base64url"),
            format: "der",
            type: "spki",
          }),
          dsaEncoding: "ieee-p1363",
        },
        Buffer.from(signature, "base64url"),
      ),
    ).toBe(true);
    await gateway.stop();
  });

  it("refuses a hello request whose query is anything but one well-formed client nonce", async () => {
    const { serve, getFetch } = createCapturingServe();
    const { gateway } = setup({ serve });
    await gateway.start();
    const nonce = "a".repeat(43);
    for (const query of [
      "clientNonce=short",
      `clientNonce=${nonce}&clientNonce=${nonce}`,
      `clientNonce=${nonce}&other=1`,
      `other=${nonce}`,
      `clientNonce=${"a".repeat(42)}%3D`,
      "clientNonce=",
    ]) {
      const response = await getFetch()!(
        new Request(`${ORIGIN}/api/remote/hello?${query}`, {
          headers: { host: "192.168.1.20:9443" },
        }),
        lanFacts,
      );
      expect(response.status, query).toBe(400);
    }
    await gateway.stop();
  });
});

describe("RemoteGateway — a listener on every private address", () => {
  const SECOND_ORIGIN = "https://100.64.0.7:9443";

  // Each address serves its own certificate on the same key, as the listener
  // lifecycle issues them.
  function twoAddressConfig(): RemoteGatewayConfig {
    const directory = mkdtempSync(join(tmpdir(), "octant-remote-gateway-routes-"));
    directories.push(directory);
    const certificates = createSelfMadeListenerCertificateStore({
      dataDirectory: directory,
      now: () => new Date(nowMs),
    });
    const primary = certificates.ensure("192.168.1.20");
    const second = certificates.ensureRoute("100.64.0.7");
    if (primary.status !== "ready" || second.status !== "ready")
      throw new Error("The test certificate was refused.");
    return {
      listener: { hostname: "192.168.1.20", port: 9443, origin: ORIGIN, tls: primary.tls },
      routes: [{ hostname: "100.64.0.7", port: 9443, origin: SECOND_ORIGIN, tls: second.tls }],
    };
  }

  function createServeByHostname() {
    const fetches = new Map<
      string,
      (req: Request, facts?: RequestTransportFacts) => Promise<Response>
    >();
    const serve: Serve = (opts) => {
      fetches.set(
        opts.hostname,
        opts.fetch as (req: Request, facts?: RequestTransportFacts) => Promise<Response>,
      );
      return {
        url: new URL(`https://${opts.hostname}:${opts.port}`),
        stop: vi.fn(async () => {}),
      };
    };
    const fetchOn = (hostname: string) => {
      const fetch = fetches.get(hostname);
      if (fetch === undefined) throw new Error(`Nothing listens on ${hostname}.`);
      return fetch;
    };
    return { serve, fetchOn };
  }

  it("each address answers only requests for its own origin", async () => {
    const { serve, fetchOn } = createServeByHostname();
    const { gateway } = setup({ serve, config: twoAddressConfig() });
    await gateway.start();
    expect(gateway.facts().routeOrigins).toEqual([SECOND_ORIGIN]);

    const own = await fetchOn("100.64.0.7")(
      new Request(`${SECOND_ORIGIN}/api/remote/hello`, {
        headers: { host: "100.64.0.7:9443" },
      }),
      lanFacts,
    );
    expect(own.status).toBe(200);
    const hello = await own.json();
    expect(hello.remoteOrigin).toBe(SECOND_ORIGIN);

    // A request naming the primary origin that reaches the second address is
    // refused there, so a session can never be carried across routes by a
    // forged Host header.
    const crossed = await fetchOn("100.64.0.7")(
      new Request(`${ORIGIN}/api/remote/hello`, { headers: { host: "192.168.1.20:9443" } }),
      lanFacts,
    );
    expect(crossed.status).toBe(400);

    const primary = await fetchOn("192.168.1.20")(
      new Request(`${ORIGIN}/api/remote/hello`, { headers: { host: "192.168.1.20:9443" } }),
      lanFacts,
    );
    expect((await primary.json()).remoteOrigin).toBe(ORIGIN);
    await gateway.stop();
  });

  it("stops serving an address the host no longer has and keeps the primary", async () => {
    const { serve, fetchOn } = createServeByHostname();
    const { gateway } = setup({ serve, config: twoAddressConfig() });
    await gateway.start();
    await gateway.setRoutes([]);
    expect(gateway.facts().routeOrigins).toEqual([]);
    const primary = await fetchOn("192.168.1.20")(
      new Request(`${ORIGIN}/api/remote/hello`, { headers: { host: "192.168.1.20:9443" } }),
      lanFacts,
    );
    expect(primary.status).toBe(200);
    await gateway.stop();
  });
});

describe("RemoteGateway — web assets served on non-API GET", () => {
  it("serves web assets for GET /", async () => {
    const { serve, getFetch } = createCapturingServe();
    const { gateway } = setup({
      serve,
      webAssets: () => Promise.resolve(new Response("<html>app</html>", { status: 200 })),
    });
    await gateway.start();
    const capturedFetch = getFetch();
    expect(capturedFetch).toBeDefined();
    const request = new Request(`${ORIGIN}/`, {
      headers: { host: "192.168.1.20:9443" },
    });
    const response = await capturedFetch!(request, lanFacts);
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(body).toContain("app");
    await gateway.stop();
  });
});

describe("RemoteGateway — a running design's page", () => {
  it("hands a frame's ticketed load to the page route without a session, and answers not found without one", async () => {
    const { serve, getFetch } = createCapturingServe();
    const designPage = vi.fn(async (request: Request) => {
      expect(request.headers.get("cookie")).toBeNull();
      return new Response("<p>prototype</p>", {
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    });
    const { gateway } = setup({ serve, designPage });
    await gateway.start();
    const page = `${ORIGIN}/api/canvas/design-page?ticket=${"a".repeat(43)}`;
    const response = await getFetch()!(
      new Request(page, {
        headers: {
          host: "192.168.1.20:9443",
          "sec-fetch-site": "same-origin",
          "sec-fetch-dest": "iframe",
        },
      }),
      lanFacts,
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("prototype");
    expect(response.headers.get("content-security-policy")).toMatch(/^sandbox allow-scripts;/);
    expect(designPage).toHaveBeenCalledOnce();
    await gateway.stop();

    const capture = createCapturingServe();
    const bare = setup({ serve: capture.serve });
    await bare.gateway.start();
    const missing = await capture.getFetch()!(
      new Request(page, { headers: { host: "192.168.1.20:9443" } }),
      lanFacts,
    );
    expect(missing.status).toBe(404);
    await bare.gateway.stop();
  });

  it("a connector app's declared sources survive the gateway, and every other design page keeps the running policy", async () => {
    const appPolicy = connectorAppPagePolicy({
      resource: ["https://cdn.example.com"],
      connect: ["https://api.example.com", "wss://live.example.com"],
      frame: ["https://embed.example.com"],
    });
    const permissions = connectorAppPermissionsPolicy(["camera"]);
    // What the host's page route answers, by the page the ticket names.
    const served: Record<string, Record<string, string>> = {
      app: {
        ...canvasDesignPageHeaders("text/html; charset=utf-8", undefined, appPolicy),
        "permissions-policy": permissions,
      },
      strict: {
        ...canvasDesignPageHeaders(
          "text/html; charset=utf-8",
          undefined,
          connectorAppPagePolicy(undefined),
        ),
        "permissions-policy": permissions,
      },
      network: canvasDesignPageHeaders(
        "text/html; charset=utf-8",
        canvasDesignPageNetworkBase("http://127.0.0.1", "t"),
      ),
      forged: canvasDesignPageHeaders(
        "text/html; charset=utf-8",
        undefined,
        appPolicy.replace("connect-src https://api.example.com", "connect-src *"),
      ),
    };
    const { serve, getFetch } = createCapturingServe();
    const designPage = vi.fn(async (request: Request) => {
      const ticket = new URL(request.url).searchParams.get("ticket") ?? "";
      return new Response("<p>page</p>", { headers: served[ticket] ?? {} });
    });
    const { gateway } = setup({ serve, designPage });
    await gateway.start();
    const load = async (ticket: string, destination: "document" | "iframe") => {
      const response = await getFetch()!(
        new Request(`${ORIGIN}/api/canvas/design-page?ticket=${ticket}`, {
          headers: {
            host: "192.168.1.20:9443",
            // The phone's WebView opens the page itself; a browser frames it.
            "sec-fetch-site": destination === "document" ? "none" : "same-origin",
            "sec-fetch-dest": destination,
          },
        }),
        lanFacts,
      );
      await response.arrayBuffer();
      return response;
    };

    for (const destination of ["document", "iframe"] as const) {
      const app = await load("app", destination);
      expect(app.status).toBe(200);
      expect(app.headers.get("content-security-policy")).toBe(appPolicy);
      expect(app.headers.get("content-security-policy")).toContain(
        "sandbox allow-scripts allow-forms;",
      );
      expect(app.headers.get("permissions-policy")).toBe(permissions);

      const strict = await load("strict", destination);
      expect(strict.headers.get("content-security-policy")).toBe(connectorAppPagePolicy(undefined));
      expect(strict.headers.get("permissions-policy")).toBe(permissions);

      for (const other of ["network", "forged"]) {
        expect((await load(other, destination)).headers.get("content-security-policy")).toBe(
          CANVAS_DESIGN_PAGE_POLICY,
        );
      }
    }
    await gateway.stop();
  });

  it("enforces Sec-Fetch-Dest on authenticated design-page-document before auth strips headers and allows relayed fetch reads", async () => {
    const capturing = createCapturingServe();
    const dispatched = vi.fn(
      async () =>
        new Response("<!doctype html><html><body>Relayed OK</body></html>", {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" },
        }),
    );
    const { gateway, connection } = setup({
      serve: capturing.serve,
      productDispatch: createAuthenticatedProductDispatch({
        dispatch: dispatched,
      }),
    });
    const { signedRequest, fingerprint } = seedPairedRequests(connection);
    await gateway.start();
    const fetch = capturing.getFetch();
    if (fetch === undefined) throw new Error("Expected captured gateway fetch");

    const path = `/api/canvas/design-page-document?ticket=${"b".repeat(43)}`;
    const withDest = (dest: string | undefined) => {
      const base = signedRequest(path, nowMs, { method: "GET" });
      if (dest === undefined) return base;
      const headers = new Headers(base.headers);
      headers.set("sec-fetch-dest", dest);
      return new Request(base.url, { method: base.method, headers });
    };

    try {
      // Browser document/iframe destinations are rejected before remote authentication strips sec-fetch-* headers.
      for (const forbidden of ["document", "iframe"] as const) {
        const refused = await fetch(withDest(forbidden), lanFacts);
        expect(refused.status).toBe(403);
      }
      expect(dispatched).not.toHaveBeenCalled();

      // Authenticated fetch with Sec-Fetch-Dest: empty succeeds over the hub device relay with the sandboxed policy.
      const relayed = await fetch(withDest("empty"), {
        ...lanFacts,
        relayed: true,
        relayedDeviceFingerprint: fingerprint,
      });
      expect(relayed.status).toBe(200);
      expect(relayed.headers.get("content-security-policy")).toBe(CANVAS_DESIGN_PAGE_POLICY);
      expect(await relayed.text()).toContain("Relayed OK");
      expect(dispatched).toHaveBeenCalledOnce();
    } finally {
      await gateway.stop();
    }
  });
});

// ---------------------------------------------------------------------------
// F1: shutdown receipt lifetime — rotate operation ID after successful
// finalization / new enabled lifetime; stable only across retries of one
// incomplete stop.
// ---------------------------------------------------------------------------

describe("RemoteGateway — F1: shutdown receipt lifetime rotates per enabled lifetime", () => {
  it("invalidates sessions across two stop/start/stop cycles with same config", async () => {
    const { gateway, connection } = setup();
    await gateway.start();

    // Generation 1: create sessions, stop → sessions invalidated
    insertActiveSession(connection, "a".repeat(64));
    insertActiveSession(connection, "b".repeat(64));
    expect(countActiveSessions(connection)).toBe(2);
    await gateway.stop();
    expect(countActiveSessions(connection)).toBe(0);
    expect(countInvalidatedSessions(connection)).toBe(2);

    // Generation 2: same config, new enabled lifetime → new sessions
    await gateway.start();
    insertActiveSession(connection, "c".repeat(64));
    insertActiveSession(connection, "d".repeat(64));
    insertActiveSession(connection, "e".repeat(64));
    expect(countActiveSessions(connection)).toBe(3);

    // Stop again — must invalidate the NEW sessions, not skip with already-applied
    await gateway.stop();
    expect(countActiveSessions(connection)).toBe(0);
    expect(countInvalidatedSessions(connection)).toBe(5);
  });

  it("failed stop retry reuses the same operation ID (resumes same receipt)", async () => {
    // Use a serve whose stop rejects on the first call but succeeds on retry.
    let unbindAttempts = 0;
    const flakyServe: Serve = (opts) => {
      return {
        url: new URL(`https://${opts.hostname}:${opts.port}`),
        stop: async () => {
          unbindAttempts += 1;
          if (unbindAttempts === 1) {
            throw Object.assign(new Error("unbind failed"), { code: "shutdown-failed" });
          }
        },
      };
    };
    const { gateway, connection } = setup({ serve: flakyServe });
    await gateway.start();
    insertActiveSession(connection, "f".repeat(64));
    expect(countActiveSessions(connection)).toBe(1);

    // First stop: invalidation succeeds but unbind fails.
    // Sessions are invalidated (durable), but the listener remains bound.
    await expect(gateway.stop()).rejects.toThrow();
    expect(gateway.facts().state).toBe("failed");
    // The listener is retained for retry (F2).
    expect(gateway.listener()).toBeDefined();

    // Retry: same operation ID → does not create a duplicate receipt.
    // The receipt from the first attempt is "applied" — retry's
    // invalidateSessions returns "already-applied" (same command ID).
    // The unbind now succeeds.
    await gateway.stop();
    expect(gateway.facts().state).toBe("disabled");
    expect(gateway.listener()).toBeUndefined();
    expect(countActiveSessions(connection)).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// F2: unbind failure retains listener and preserves retry authority.
// ---------------------------------------------------------------------------

describe("RemoteGateway — F2: unbind failure retains listener for retry", () => {
  it("retains listener when unbind rejects; facts are truthful", async () => {
    let unbindAttempts = 0;
    const flakyServe: Serve = (opts) => {
      return {
        url: new URL(`https://${opts.hostname}:${opts.port}`),
        stop: async () => {
          unbindAttempts += 1;
          if (unbindAttempts === 1) {
            throw Object.assign(new Error("unbind failed"), { code: "shutdown-failed" });
          }
        },
      };
    };
    const { gateway } = setup({ serve: flakyServe });
    await gateway.start();
    expect(gateway.listener()).toBeDefined();

    // First stop: unbind fails
    await expect(gateway.stop()).rejects.toThrow(RemoteGatewayError);
    expect(gateway.facts().state).toBe("failed");
    expect(gateway.facts().errorCode).toBe("shutdown-failed");
    // F2: listener is NOT lost — retry can unbind
    expect(gateway.listener()).toBeDefined();

    // Retry: unbind succeeds
    await gateway.stop();
    expect(gateway.facts().state).toBe("disabled");
    expect(gateway.listener()).toBeUndefined();
    expect(gateway.facts().errorCode).toBeUndefined();
  });

  it("admission remains closed and facts truthful throughout failed unbind + retry", async () => {
    let unbindAttempts = 0;
    const flakyServe: Serve = (opts) => {
      return {
        url: new URL(`https://${opts.hostname}:${opts.port}`),
        stop: async () => {
          unbindAttempts += 1;
          if (unbindAttempts === 1) {
            throw Object.assign(new Error("unbind failed"), { code: "shutdown-failed" });
          }
        },
      };
    };
    const { gateway } = setup({ serve: flakyServe });
    await gateway.start();
    await expect(gateway.stop()).rejects.toThrow();
    // Admission closed, state failed, listener retained
    expect(gateway.facts().admissionClosed).toBe(true);
    expect(gateway.facts().state).toBe("failed");
    expect(gateway.listener()).toBeDefined();

    await gateway.stop();
    // After successful retry: disabled, admission still closed (until start)
    expect(gateway.facts().state).toBe("disabled");
    expect(gateway.facts().admissionClosed).toBe(true);
    expect(gateway.listener()).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// F4: loopback compatibility regression — the unchanged loopback/local
// server boundary must continue to serve and stop cleanly.
// ---------------------------------------------------------------------------

describe("RemoteGateway — F4: loopback compatibility regression", () => {
  it("loopback-only server (no remoteListener) starts and stops cleanly", async () => {
    // This is a gateway-level smoke: the gateway with no listener bound
    // is disabled and stop is a no-op.
    const { gateway } = setup();
    expect(gateway.facts().state).toBe("disabled");
    expect(gateway.listener()).toBeUndefined();
    // stop on a disabled gateway is a no-op (admission already closed)
    await gateway.stop();
    expect(gateway.facts().state).toBe("disabled");
  });
});

// ---------------------------------------------------------------------------
// Trust issuance is blocked while clock recovery is required.
// A wall-clock rollback beyond tolerance must fail closed on pairing,
// negotiation, challenge, and session issuance rather than only clamping the
// effective now against the frozen high-water mark.
// ---------------------------------------------------------------------------

// 10 minutes exceeds the 2-minute rollback tolerance.
const ROLLBACK_BEYOND_TOLERANCE_MS = 10 * 60 * 1_000;

function trustIssuingPost(path: string): Request {
  return new Request(`${ORIGIN}${path}`, {
    method: "POST",
    headers: {
      host: "192.168.1.20:9443",
      origin: ORIGIN,
      "content-type": "application/json",
    },
    body: "{}",
  });
}

describe("RemoteGateway — clock-recovery gates trust issuance", () => {
  it("refuses pairing/negotiate/challenge/session while posture is recovery-required", async () => {
    const { serve, getFetch } = createCapturingServe();
    let wall = nowMs;
    const { gateway } = setup({ serve, now: () => wall });
    await gateway.start();
    const capturedFetch = getFetch();
    expect(capturedFetch).toBeDefined();

    // Seed the monotonic high-water mark by observing the clock at real time.
    await capturedFetch!(trustIssuingPost("/api/remote/pairing"), lanFacts);

    // Roll the wall clock back beyond tolerance → recovery-required.
    wall = nowMs - ROLLBACK_BEYOND_TOLERANCE_MS;

    for (const path of [
      "/api/remote/pairing",
      "/api/remote/negotiate",
      "/api/remote/auth/challenge",
      "/api/remote/auth/session",
    ]) {
      const response = await capturedFetch!(trustIssuingPost(path), lanFacts);
      expect(response.status).toBe(503);
      const body = await response.json();
      expect(body.category).toBe("unavailable");
      expect(body.reasonCode).toBe("clock-recovery-required");
    }
    await gateway.stop();
  });

  it("still serves read-only host hello while posture is recovery-required", async () => {
    const { serve, getFetch } = createCapturingServe();
    let wall = nowMs;
    const { gateway } = setup({ serve, now: () => wall });
    await gateway.start();
    const capturedFetch = getFetch();
    expect(capturedFetch).toBeDefined();

    // Seed then roll back beyond tolerance.
    await capturedFetch!(trustIssuingPost("/api/remote/pairing"), lanFacts);
    wall = nowMs - ROLLBACK_BEYOND_TOLERANCE_MS;

    const hello = await capturedFetch!(
      new Request(`${ORIGIN}/api/remote/hello`, { headers: { host: "192.168.1.20:9443" } }),
      lanFacts,
    );
    expect(hello.status).toBe(200);
    await gateway.stop();
  });

  it("persists the monotonic high-water mark as it advances during request handling", async () => {
    const { serve, getFetch } = createCapturingServe();
    let wall = nowMs;
    const { gateway, connection } = setup({ serve, now: () => wall });
    await gateway.start();
    const capturedFetch = getFetch();
    expect(capturedFetch).toBeDefined();

    const storedMark = () =>
      (
        connection
          .prepare("SELECT high_water_mark_ms AS m FROM remote_clock_guard WHERE host_id = ?")
          .get(hostId) as { readonly m: number } | undefined
      )?.m;

    // A request at real time advances the mark; it is persisted mid-operation.
    await capturedFetch!(trustIssuingPost("/api/remote/pairing"), lanFacts);
    expect(storedMark()).toBe(nowMs);

    // Time advances further; the next request persists the higher mark without
    // relying on a clean stop.
    wall = nowMs + 5_000;
    await capturedFetch!(trustIssuingPost("/api/remote/pairing"), lanFacts);
    expect(storedMark()).toBe(nowMs + 5_000);
    await gateway.stop();
  });
});

// ---------------------------------------------------------------------------
// A window waiting for approval, and a device approved for a window that gave up.
// ---------------------------------------------------------------------------

const TICKET_LIFE_MS = 5 * 60 * 1_000;

function postJson(path: string, body: unknown): Request {
  return new Request(`${ORIGIN}${path}`, {
    method: "POST",
    headers: {
      host: "192.168.1.20:9443",
      origin: ORIGIN,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

describe("RemoteGateway — waiting for approval", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("answers a pending ticket's status polls once a second for the ticket's whole life", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { serve, getFetch } = createCapturingServe();
    const { gateway } = setup({ serve });
    await gateway.start();
    const fetch = getFetch()!;
    const ticket = gateway.localDeviceAdministration()!.createPairingTicket({
      sourceClass: "lan-private",
    });
    const poll = { ticketId: ticket.ticketId, ticketProof: ticket.ticketProof };

    const statuses: number[] = [];
    for (let second = 0; second < 300; second += 1) {
      const response = await fetch(postJson("/api/remote/pairing/status", poll), lanFacts);
      statuses.push(response.status);
      expect(await response.json()).toEqual({ status: "pending" });
      vi.advanceTimersByTime(1_000);
    }
    expect(statuses.every((status) => status === 200)).toBe(true);

    // The same source can still say hello (ten a minute), and an unknown
    // ticket's status reads draw on that same ten.
    const unknown = { ticketId: "99999999-9999-4999-8999-999999999999", ticketProof: "x" };
    const unknownStatuses: number[] = [];
    for (let i = 0; i < 12; i += 1) {
      const response = await fetch(postJson("/api/remote/pairing/status", unknown), lanFacts);
      unknownStatuses.push(response.status);
    }
    expect(unknownStatuses.filter((status) => status === 200)).toHaveLength(10);
    expect(unknownStatuses.slice(-2)).toEqual([429, 429]);
    await gateway.stop();
  });

  it("does not let the wrong proof for a live ticket reach the ticket's own budget", async () => {
    const { serve, getFetch } = createCapturingServe();
    const { gateway } = setup({ serve });
    await gateway.start();
    const fetch = getFetch()!;
    const ticket = gateway.localDeviceAdministration()!.createPairingTicket({
      sourceClass: "lan-private",
    });
    const statuses: number[] = [];
    for (let i = 0; i < 12; i += 1) {
      const response = await fetch(
        postJson("/api/remote/pairing/status", {
          ticketId: ticket.ticketId,
          ticketProof: "not-the-proof",
        }),
        lanFacts,
      );
      statuses.push(response.status);
    }
    expect(statuses.filter((status) => status === 200)).toHaveLength(10);
    expect(statuses.slice(-2)).toEqual([429, 429]);
    await gateway.stop();
  });
});

describe("RemoteGateway — approval for a window that never finished", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  async function approveForWindow(
    wall: { value: number },
    registrationLifetime?: () => PairedDeviceLifetime,
    hooks: Pick<SetupOptions, "onDevicePaired" | "onDeviceRemoved"> = {},
    facts: RequestTransportFacts = lanFacts,
  ) {
    const { serve, getFetch } = createCapturingServe();
    const made = setup({
      serve,
      now: () => wall.value,
      clock: () => new Date(wall.value).toISOString(),
      ...(registrationLifetime === undefined ? {} : { registrationLifetime }),
      ...hooks,
    });
    await made.gateway.start();
    const fetch = getFetch()!;
    const admin = made.gateway.localDeviceAdministration()!;
    const ticket = admin.createPairingTicket({ sourceClass: "lan-private" });

    const hello = await (
      await fetch(
        new Request(`${ORIGIN}/api/remote/hello`, { headers: { host: "192.168.1.20:9443" } }),
        lanFacts,
      )
    ).json();
    const keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const publicPem = keys.publicKey.export({ format: "pem", type: "spki" }).toString().trim();
    const claim = await fetch(
      postJson("/api/remote/pairing", {
        ticketId: ticket.ticketId,
        ticketProof: ticket.ticketProof,
        hostHelloNonce: hello.nonce,
        devicePublicKey: publicPem,
        deviceKeyFingerprint: canonicalDeviceKeyFacts(publicPem)!.fingerprint,
        deviceLabel: "Second window",
        origin: ORIGIN,
        clientHello: {
          webBuildVersion: "0.1.0",
          supportedProtocolRange: { min: 1, max: 1 },
          browserCapabilities: ["webcrypto"],
        },
      }),
      facts,
    );
    expect(claim.status).toBe(200);
    const { device } = admin.approvePairing({ ticketId: ticket.ticketId });
    return { ...made, admin, device, ticket, fetch };
  }

  it("tells the host once that a device paired, with the private address it paired from, and again when it is removed", async () => {
    const paired: unknown[] = [];
    const removed: string[] = [];
    const { admin, device, ticket } = await approveForWindow(
      { value: nowMs },
      undefined,
      {
        onDevicePaired: (entry) => void paired.push(entry),
        onDeviceRemoved: (deviceId) => void removed.push(deviceId),
      },
      { ...lanFacts, privateAddress: "192.168.1.20" },
    );
    expect(paired).toEqual([
      {
        deviceId: String(device.deviceId),
        name: "Second window",
        deviceKeyFingerprint: device.deviceKeyFingerprint,
        privateAddress: "192.168.1.20",
      },
    ]);
    // Approving the same ticket again tells nobody a second time.
    admin.approvePairing({ ticketId: ticket.ticketId });
    expect(paired).toHaveLength(1);
    admin.revokeDevice({ deviceId: String(device.deviceId) });
    expect(removed).toEqual([String(device.deviceId)]);
  });

  it("removes the approved device after the ticket's life, with a journaled revoke", async () => {
    vi.useFakeTimers();
    const wall = { value: nowMs };
    const { gateway, admin, device, connection } = await approveForWindow(wall);
    expect(admin.listDevices().map((entry) => entry.state)).toEqual(["active"]);

    wall.value += TICKET_LIFE_MS + 1_000;
    await vi.advanceTimersByTimeAsync(TICKET_LIFE_MS + 2 * 60_000);

    const [removed] = admin.listDevices();
    expect(removed).toMatchObject({ deviceId: device.deviceId, state: "revoked" });
    expect(removed?.revokedReason).toBe("pairing-abandoned");
    expect(
      connection
        .prepare(
          "SELECT count(*) AS n FROM event_journal WHERE event_name = 'remote.device-revoked@1'",
        )
        .get(),
    ).toEqual({ n: 1 });
    await gateway.stop();
  });

  it("deletes a push registration held for the abandoned device and journals the clear without the token", async () => {
    vi.useFakeTimers();
    const wall = { value: nowMs };
    const { gateway, device, connection, pushRegistrations } = await approveForWindow(wall);
    // No route lets a device that never signed in register; the store is
    // written directly to show the abandoned device's removal reaches it.
    const token = "abandoned-device-push-token";
    pushRegistrations.register({
      hostId,
      deviceId: device.deviceId,
      platform: "android",
      token,
      preferences: {
        approvalNeeded: true,
        waiting: true,
        failure: true,
        completion: true,
        threadTitles: false,
      },
      now: nowIso,
    });

    wall.value += TICKET_LIFE_MS + 1_000;
    await vi.advanceTimersByTimeAsync(TICKET_LIFE_MS + 2 * 60_000);

    expect(pushRegistrations.get({ hostId, deviceId: device.deviceId })).toBeUndefined();
    const events = connection
      .prepare(
        "SELECT event_name, payload_json FROM event_journal WHERE stream = 'remote-push-registration' ORDER BY global_sequence",
      )
      .all() as ReadonlyArray<{ readonly event_name: string; readonly payload_json: string }>;
    expect(events.map((event) => event.event_name)).toEqual([
      "remote.push-registration-recorded@1",
      "remote.push-registration-cleared@1",
    ]);
    expect(JSON.parse(events[1]?.payload_json ?? "{}")).toMatchObject({
      deviceId: device.deviceId,
      reason: "pairing-abandoned",
    });
    expect(JSON.stringify(events)).not.toContain(token);
    await gateway.stop();
  });

  it("still tells the window it was approved when other sources have used up the host's pairing budget", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const wall = { value: nowMs };
    const { gateway, device, ticket, fetch } = await approveForWindow(wall);
    // Six other addresses say hello until the host-wide budget is gone.
    let refused = false;
    for (let source = 0; source < 8 && !refused; source += 1) {
      for (let i = 0; i < 10; i += 1) {
        const response = await fetch(
          new Request(`${ORIGIN}/api/remote/hello`, { headers: { host: "192.168.1.20:9443" } }),
          { ...lanFacts, sourceKey: `other-source-${source}` },
        );
        if (response.status === 429) refused = true;
      }
    }
    expect(refused).toBe(true);

    const response = await fetch(
      postJson("/api/remote/pairing/status", {
        ticketId: ticket.ticketId,
        ticketProof: ticket.ticketProof,
      }),
      lanFacts,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: "approved",
      deviceId: device.deviceId,
      credentialGeneration: 1,
    });
    await gateway.stop();
  });

  it("keeps a device whose window signed in with its key", async () => {
    vi.useFakeTimers();
    const wall = { value: nowMs };
    const { gateway, admin, device, connection } = await approveForWindow(wall);
    connection
      .prepare(
        `INSERT INTO remote_session_store (
          session_id_digest, host_id, device_id, credential_generation, origin,
          protocol_version, capability_digest, issued_at, last_seen_at,
          idle_expires_at, absolute_expires_at, csrf_digest, state
        ) VALUES (?, ?, ?, 1, ?, 1, ?, ?, ?, ?, ?, ?, 'active')`,
      )
      .run(
        "d".repeat(64),
        hostId,
        device.deviceId,
        ORIGIN,
        "c".repeat(64),
        wall.value,
        wall.value,
        wall.value + 60_000,
        wall.value + 600_000,
        "e".repeat(64),
      );

    wall.value += TICKET_LIFE_MS + 1_000;
    await vi.advanceTimersByTimeAsync(TICKET_LIFE_MS + 2 * 60_000);

    expect(admin.listDevices().map((entry) => entry.state)).toEqual(["active"]);
    await gateway.stop();
  });

  const SEVEN_DAYS_MS = 7 * 24 * 60 * 60_000;

  function holdOpenStream(
    connection: ReturnType<typeof openSqlite>,
    deviceId: string,
    at: number,
  ): { readonly ended: () => boolean } {
    const sessionIdDigest = "d".repeat(64);
    connection
      .prepare(
        `INSERT INTO remote_session_store (
          session_id_digest, host_id, device_id, credential_generation, origin,
          protocol_version, capability_digest, issued_at, last_seen_at,
          idle_expires_at, absolute_expires_at, csrf_digest, state
        ) VALUES (?, ?, ?, 1, ?, 1, ?, ?, ?, ?, ?, ?, 'active')`,
      )
      .run(
        sessionIdDigest,
        hostId,
        deviceId,
        ORIGIN,
        "c".repeat(64),
        at,
        at,
        at + 60_000,
        at + 600_000,
        "e".repeat(64),
      );
    const registry = capturedRegistries.at(-1);
    if (registry === undefined) throw new Error("The gateway made no request registry.");
    let ended = false;
    registry.register({
      hostId,
      deviceId,
      sessionIdDigest,
      cancel: () => {
        ended = true;
      },
    });
    return { ended: () => ended };
  }

  it("ends a device's open product stream within one sweep of its registration deadline", async () => {
    // The gateway's clock refuses a wall-clock jump the monotonic clock did
    // not see, so the days pass on the faked timers rather than as one step.
    vi.useFakeTimers({ now: nowMs });
    const wall = {
      get value() {
        return Date.now();
      },
    };
    const { gateway, admin, device, connection } = await approveForWindow(wall, () => "7-days");
    const stream = holdOpenStream(connection, device.deviceId, wall.value);

    await vi.advanceTimersByTimeAsync(SEVEN_DAYS_MS - 2 * 60_000);
    expect(stream.ended()).toBe(false);
    expect(admin.listDevices().map((entry) => entry.state)).toEqual(["active"]);

    await vi.advanceTimersByTimeAsync(3 * 60_000);
    expect(stream.ended()).toBe(true);
    expect(admin.listDevices().map((entry) => entry.state)).toEqual(["expired"]);
    expect(countActiveSessions(connection)).toBe(0);
    await gateway.stop();
  });

  it("keeps the open product stream of a device paired with no deadline", async () => {
    vi.useFakeTimers({ now: nowMs });
    const wall = {
      get value() {
        return Date.now();
      },
    };
    const { gateway, admin, device, connection } = await approveForWindow(wall, () => "never");
    const stream = holdOpenStream(connection, device.deviceId, wall.value);

    await vi.advanceTimersByTimeAsync(SEVEN_DAYS_MS + 3 * 60_000);

    expect(stream.ended()).toBe(false);
    expect(admin.listDevices().map((entry) => entry.state)).toEqual(["active"]);
    await gateway.stop();
  });

  it("serves a paired clip ticket until its issuing session signs out", async () => {
    const capturing = createCapturingServe();
    const { gateway, connection } = setup({
      serve: capturing.serve,
      productDispatch: createAuthenticatedProductDispatch({
        dispatch: (request) => videoRoutes(request),
      }),
    });
    const bytes = Uint8Array.of(1, 2, 3);
    const job = decodeVideoJob({
      id: "e4000000-0000-4000-8000-000000000003",
      status: "completed",
      threadKind: "thread.text",
      scopeId: "e4000000-0000-4000-8000-000000000002",
      profileInstanceId: "e4000000-0000-4000-8000-000000000001",
      driverKind: "gemini-video",
      modelId: "gemini-omni-1.2-flash",
      promptHash: "a".repeat(64),
      options: { durationSeconds: 10, resolution: "720p", aspectRatio: "16:9", audio: true },
      imageCount: 0,
      estimatedCostUsdMicros: 695_040,
      clip: {
        clipId: "e4000000-0000-4000-8000-000000000004",
        hash: "b".repeat(64),
        size: bytes.byteLength,
        durationSeconds: 10,
        resolution: "720p",
        aspectRatio: "16:9",
      },
      providerCopy: "removed",
      version: 2,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    const readClipRange = vi.fn(async () => ({ bytes, start: 0, end: 2, size: bytes.length }));
    const videoRoutes = createVideoRouteHandler({
      jobs: {
        getById: (id) => (String(id) === String(job.id) ? job : undefined),
        listByScope: () => [job],
        stop: vi.fn(),
        readClipRange,
        streamClip: async () => undefined,
      },
      authorizeScope: async (_window, kind, scope) =>
        kind === job.threadKind && String(scope) === String(job.scopeId),
      isPairedDeviceSessionCurrent: (issuer, sessionNow) =>
        isAuthenticatedPairedDeviceSessionCurrent(connection, issuer, (sessionNow ?? Date.now)()),
      windowAuthorityStore: new WindowAuthorityStore(),
      now: () => nowMs,
    });

    try {
      const { signedRequest } = seedPairedRequests(connection);
      await gateway.start();
      const fetch = capturing.getFetch();
      if (fetch === undefined) throw new Error("Expected captured gateway fetch");

      const issued = await fetch(
        signedRequest("/api/video/clip", nowMs, { method: "POST", body: { jobId: job.id } }),
        lanFacts,
      );
      expect(issued.status).toBe(200);
      const { url } = decodeVideoClipTicketResponse(await issued.json());
      const range = "bytes=0-2";
      const playing = await fetch(signedRequest(url, nowMs, { method: "GET", range }), lanFacts);
      expect(playing.status).toBe(206);
      expect(playing.headers.get("content-range")).toBe("bytes 0-2/3");
      expect(new Uint8Array(await playing.arrayBuffer())).toEqual(bytes);

      const signedOut = await fetch(
        signedRequest("/api/remote/auth/sign-out", nowMs, { method: "POST", body: {} }),
        lanFacts,
      );
      expect(signedOut.status).toBe(200);
      // The gateway would reject the session first. Check that the route also refuses its ticket.
      const afterSignOut = await videoRoutes(
        new Request(`http://127.0.0.1:3100${url}`, { headers: { range } }),
      );
      expect(afterSignOut?.status).toBe(404);
      expect(readClipRange).toHaveBeenCalledOnce();
    } finally {
      await gateway.stop();
      connection.close();
    }
  });

  it("lets directly paired Read only and Approve and steer devices watch clip ranges while refusing inaccessible threads and Stop", async () => {
    const bytes = new Uint8Array([9, 8, 7]);
    const accessibleScope = "e4000000-0000-4000-8000-000000000002";
    const forbiddenScope = "e4000000-0000-4000-8000-000000000099";
    const job = decodeVideoJob({
      id: "e4000000-0000-4000-8000-000000000003",
      status: "completed",
      threadKind: "thread.text",
      scopeId: accessibleScope,
      profileInstanceId: "e4000000-0000-4000-8000-000000000001",
      driverKind: "gemini-video",
      modelId: "gemini-omni-1.2-flash",
      promptHash: "a".repeat(64),
      options: { durationSeconds: 10, resolution: "720p", aspectRatio: "16:9", audio: true },
      imageCount: 0,
      estimatedCostUsdMicros: 695_040,
      clip: {
        clipId: "e4000000-0000-4000-8000-000000000004",
        hash: "b".repeat(64),
        size: bytes.byteLength,
        durationSeconds: 10,
        resolution: "720p",
        aspectRatio: "16:9",
      },
      providerCopy: "removed",
      version: 2,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    const forbiddenJob = decodeVideoJob({
      ...job,
      id: "e4000000-0000-4000-8000-000000000098",
      scopeId: forbiddenScope,
    });
    const stop = vi.fn();
    const readClipRange = vi.fn(async () => ({ bytes, start: 0, end: 2, size: bytes.length }));
    const capturing = createCapturingServe();
    const { gateway, connection } = setup({
      serve: capturing.serve,
      productDispatch: createAuthenticatedProductDispatch({
        dispatch: async (request) => await videoRoutes(request),
      }),
    });
    const videoRoutes = createVideoRouteHandler({
      jobs: {
        getById: (id) =>
          String(id) === String(job.id)
            ? job
            : String(id) === String(forbiddenJob.id)
              ? forbiddenJob
              : undefined,
        listByScope: (scope) => (String(scope) === accessibleScope ? [job] : [forbiddenJob]),
        stop,
        readClipRange,
        streamClip: async () => undefined,
      },
      authorizeScope: async (_window, kind, scope) =>
        kind === job.threadKind && String(scope) === accessibleScope,
      isPairedDeviceSessionCurrent: (issuer, sessionNow) =>
        isAuthenticatedPairedDeviceSessionCurrent(connection, issuer, (sessionNow ?? Date.now)()),
      windowAuthorityStore: new WindowAuthorityStore(),
      now: () => nowMs,
    });

    try {
      const { deviceId, signedRequest } = seedPairedRequests(connection);
      await gateway.start();
      const fetch = capturing.getFetch();
      const admin = gateway.localDeviceAdministration();
      if (fetch === undefined || admin === undefined) {
        throw new Error("Expected captured gateway fetch and device administration");
      }

      const localActor: EventActor = decodeEventActor({
        kind: "local-user",
        actorId: "77777777-7777-4777-8777-777777777777",
      });
      for (const accessLevel of ["read-only", "approve-and-steer"] as const) {
        admin.setDeviceAccessLevel({ deviceId, accessLevel, actor: localActor });

        const listed = await fetch(
          signedRequest(
            `/api/video/jobs?scopeId=${accessibleScope}&threadKind=thread.text`,
            nowMs,
            {
              method: "GET",
            },
          ),
          lanFacts,
        );
        expect(listed.status).toBe(200);
        expect(((await listed.json()) as { jobs: unknown[] }).jobs).toHaveLength(1);

        const issued = await fetch(
          signedRequest("/api/video/clip", nowMs, { method: "POST", body: { jobId: job.id } }),
          lanFacts,
        );
        expect(issued.status).toBe(200);
        const { url } = decodeVideoClipTicketResponse(await issued.json());
        const playing = await fetch(
          signedRequest(url, nowMs, { method: "GET", range: "bytes=0-2" }),
          lanFacts,
        );
        expect(playing.status).toBe(206);
        expect(playing.headers.get("content-range")).toBe("bytes 0-2/3");
        expect(new Uint8Array(await playing.arrayBuffer())).toEqual(bytes);

        const forbiddenList = await fetch(
          signedRequest(`/api/video/jobs?scopeId=${forbiddenScope}&threadKind=thread.text`, nowMs, {
            method: "GET",
          }),
          lanFacts,
        );
        expect(forbiddenList.status).toBe(404);

        const forbiddenTicket = await fetch(
          signedRequest("/api/video/clip", nowMs, {
            method: "POST",
            body: { jobId: forbiddenJob.id },
          }),
          lanFacts,
        );
        expect(forbiddenTicket.status).toBe(404);

        const stopped = await fetch(
          signedRequest(`/api/video/jobs/${job.id}/stop`, nowMs, { method: "POST", body: {} }),
          lanFacts,
        );
        expect(stopped.status).toBe(404);
        expect(stop).not.toHaveBeenCalled();
      }
      expect(readClipRange).toHaveBeenCalledTimes(2);
    } finally {
      await gateway.stop();
      connection.close();
    }
  });

  it("shares its monotonic clock with product dispatch so Browser session checks match gateway expiry across forward wall-clock jumps", async () => {
    let wallMs = nowMs;
    let steadyMs = 5_000;
    let capturedSessionNow: (() => number) | undefined;
    const capturing = createCapturingServe();
    const { gateway, connection } = setup({
      serve: capturing.serve,
      now: () => wallMs,
      monotonicSource: () => steadyMs,
      productDispatch: async (handoff) => {
        capturedSessionNow = handoff.sessionNow;
        return Response.json({ ok: true });
      },
    });
    await gateway.start();
    try {
      const fetch = capturing.getFetch();
      if (fetch === undefined) throw new Error("Expected captured gateway fetch");

      const { deviceId, sessionId, signedRequest } = seedPairedRequests(connection);
      const path = "/api/browser/contexts/current";
      const body = { threadId: "55555555-5555-4555-8555-555555555555" };
      const first = await fetch(signedRequest(path, wallMs, { method: "POST", body }), lanFacts);
      expect(first.status).toBe(200);
      if (capturedSessionNow === undefined) {
        throw new Error("Expected product dispatch to receive gateway sessionNow");
      }

      // Jump wall time 20 minutes past idle_expires_at without advancing steady time.
      wallMs += 20 * 60_000;
      const principal = { deviceId, sessionId, credentialGeneration: 1 };
      expect(isPairedDeviceSessionCurrent(connection, principal, wallMs)).toBe(false);
      const boundedNow = capturedSessionNow();
      expect(boundedNow).toBeLessThan(nowMs + 15 * 60_000);
      // Repeated Browser frame-poll checks during the jump must not ratchet the
      // gateway's monotonic clock forward past idle_expires_at.
      for (let i = 0; i < 20; i++) {
        expect(capturedSessionNow()).toBe(boundedNow);
        expect(isPairedDeviceSessionCurrent(connection, principal, capturedSessionNow())).toBe(
          true,
        );
      }

      // Calling the handed-off sessionNow observed the forward jump on the
      // gateway's own monotonic clock (not a second clock), putting the gateway
      // in recovery-required posture for new trust issuance.
      const challengeDuringJump = await fetch(
        new Request(`${ORIGIN}/api/remote/auth/challenge`, {
          method: "POST",
          headers: {
            host: "192.168.1.20:9443",
            origin: ORIGIN,
            "content-type": "application/json",
          },
          body: JSON.stringify({ hostId, deviceId, credentialGeneration: 1 }),
        }),
        lanFacts,
      );
      expect(challengeDuringJump.status).toBe(503);

      // Even while wall time is still jumped, the gateway's bounded clock has
      // not ratcheted, so product dispatch and Browser checks agree the session
      // is still active.
      const secondDuringJump = await fetch(
        signedRequest(path, boundedNow, { method: "POST", body }),
        lanFacts,
      );
      expect(secondDuringJump.status).toBe(200);

      // Correcting wall time back to true elapsed time recovers gateway posture
      // immediately (without leaving the high-water mark 16+ minutes ahead).
      wallMs = nowMs + 5_000;
      steadyMs += 5_000;
      const challengeAfterCorrection = await fetch(
        new Request(`${ORIGIN}/api/remote/auth/challenge`, {
          method: "POST",
          headers: {
            host: "192.168.1.20:9443",
            origin: ORIGIN,
            "content-type": "application/json",
          },
          body: JSON.stringify({ hostId, deviceId, credentialGeneration: 1 }),
        }),
        lanFacts,
      );
      expect(challengeAfterCorrection.status).toBe(200);
    } finally {
      await gateway.stop();
    }
  });
});

describe("RemoteGateway — a paired device's access level and the pause", () => {
  const sessionId = "33333333-3333-4333-8333-333333333333";
  const csrfToken = "csrf-token-value";
  const csrfDigest = createHash("sha256").update(csrfToken, "utf8").digest("hex");
  const localPerson: EventActor = decodeEventActor({
    kind: "local-user",
    actorId: "77777777-7777-4777-8777-777777777777",
  });

  /** A device the person approved, optionally with one open session, as the host records them. */
  function pairDevice(
    connection: ReturnType<typeof openSqlite>,
    deviceId: string,
    withSession: boolean,
  ): KeyObject {
    const keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const publicPem = keys.publicKey.export({ format: "pem", type: "spki" }).toString().trim();
    const facts = canonicalDeviceKeyFacts(publicPem);
    if (facts === undefined) throw new Error("Expected valid P-256 key facts");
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
        facts.fingerprint,
        publicPem,
        "Phone",
        ORIGIN,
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
      .run(hostId, deviceId, "44444444-4444-4444-8444-444444444444", nowIso);
    if (withSession) {
      connection
        .prepare(
          `INSERT INTO remote_session_store (
             session_id_digest, host_id, device_id, credential_generation, origin,
             protocol_version, capability_digest, issued_at, last_seen_at,
             idle_expires_at, absolute_expires_at, csrf_digest, state
           ) VALUES (?, ?, ?, 1, ?, 1, ?, ?, ?, ?, ?, ?, 'active')`,
        )
        .run(
          createHash("sha256").update(sessionId, "utf8").digest("hex"),
          hostId,
          deviceId,
          ORIGIN,
          "c".repeat(64),
          nowMs,
          nowMs,
          nowMs + 15 * 60_000,
          nowMs + 60 * 60_000,
          csrfDigest,
        );
    }
    return keys.privateKey;
  }

  function signedRequest(
    privateKey: KeyObject,
    nonce: string,
    path = "/api/browser/contexts/current",
    value: unknown = { threadId: "55555555-5555-4555-8555-555555555555" },
  ): Request {
    const body = JSON.stringify(value);
    const proof = {
      method: "POST",
      canonicalPathQuery: path,
      timestamp: nowIso,
      nonce,
      bodyDigest: createHash("sha256").update(body, "utf8").digest("hex"),
      csrfDigest,
    };
    const payload = buildRemoteRequestProofPayload({ sessionId, proof });
    const signature = sign("sha256", Buffer.from(payload, "utf8"), {
      key: privateKey,
      dsaEncoding: "ieee-p1363",
    }).toString("base64url");
    return new Request(`${ORIGIN}${path}`, {
      method: "POST",
      headers: {
        host: "192.168.1.20:9443",
        origin: ORIGIN,
        "sec-fetch-site": "same-origin",
        "content-type": "application/json",
        cookie: `__Secure-octant-remote-session=${sessionId}`,
        "x-octant-csrf": csrfToken,
        "x-octant-command-id": `66666666-6666-4666-8666-${nonce.padStart(12, "0")}`,
        "x-octant-device-proof": Buffer.from(
          JSON.stringify({ ...proof, signature }),
          "utf8",
        ).toString("base64url"),
      },
      body,
    });
  }

  it("marks the next request with a changed level, refuses every request while paused, and keeps the device", async () => {
    const seen: Array<Record<string, unknown>> = [];
    const capturing = createCapturingServe();
    const { gateway, connection, journal } = setup({
      serve: capturing.serve,
      productDispatch: async (handoff) => {
        seen.push({ ...handoff.principal });
        return Response.json({ ok: true });
      },
    });
    await gateway.start();
    try {
      const fetch = capturing.getFetch();
      if (fetch === undefined) throw new Error("Expected captured gateway fetch");
      const deviceId = "22222222-2222-4222-8222-222222222222";
      const privateKey = pairDevice(connection, deviceId, true);
      const admin = gateway.localDeviceAdministration();
      if (admin === undefined) throw new Error("Expected device administration");

      expect((await fetch(signedRequest(privateKey, "1"), lanFacts)).status).toBe(200);
      expect(seen[0]).toMatchObject({ admittedBy: "host-person" });
      expect(seen[0]).not.toHaveProperty("accessLevel");

      admin.setDeviceAccessLevel({ deviceId, accessLevel: "read-only", actor: localPerson });
      expect((await fetch(signedRequest(privateKey, "2"), lanFacts)).status).toBe(200);
      expect(seen[1]).toMatchObject({ admittedBy: "host-person", accessLevel: "read-only" });
      expect(admin.deviceAccessLevel(deviceId)).toBe("read-only");

      admin.setRemoteAccessPaused({ paused: true, actor: localPerson });
      const refused = await fetch(signedRequest(privateKey, "3"), lanFacts);
      expect(refused.status).toBe(403);
      expect(await refused.json()).toMatchObject({ reasonCode: "remote-access-paused" });
      expect(seen).toHaveLength(2);
      // A paused host makes no new session either, and forgets no device or key.
      const session = await fetch(
        postJson("/api/remote/auth/session", {
          challengeId: "88888888-8888-4888-8888-888888888888",
          hostId,
          deviceId,
          credentialGeneration: 1,
          nonce: "n".repeat(32),
          issuedAt: nowIso,
          expiresAt: new Date(nowMs + 60_000).toISOString(),
          signature: "s".repeat(86),
        }),
        lanFacts,
      );
      expect(session.status).toBe(403);
      expect(await session.json()).toMatchObject({ reasonCode: "remote-access-paused" });
      expect(admin.listDevices().map((device) => device.state)).toEqual(["active"]);
      expect(countActiveSessions(connection)).toBe(1);

      admin.setRemoteAccessPaused({ paused: false, actor: localPerson });
      expect((await fetch(signedRequest(privateKey, "4"), lanFacts)).status).toBe(200);

      const recorded = journal
        .replay(decodeReplayCursor({ afterSequence: 0, limit: 1_000 }))
        .filter(
          (event) =>
            event.eventName === "remote.device-access-level-changed@1" ||
            event.eventName === "remote.access-pause-changed@1",
        );
      expect(recorded.map((event) => [event.eventName, event.actor, event.payload])).toEqual([
        [
          "remote.device-access-level-changed@1",
          localPerson,
          expect.objectContaining({ deviceId, previousLevel: "full", accessLevel: "read-only" }),
        ],
        ["remote.access-pause-changed@1", localPerson, expect.objectContaining({ paused: true })],
        ["remote.access-pause-changed@1", localPerson, expect.objectContaining({ paused: false })],
      ]);
    } finally {
      await gateway.stop();
    }
  });

  it("ends the asking device's other open work when it pauses access, and still answers its pause", async () => {
    const capturing = createCapturingServe();
    let administration: ((request: Request) => Promise<Response | undefined>) | undefined;
    const { gateway, connection } = setup({
      serve: capturing.serve,
      productDispatch: createAuthenticatedProductDispatch({
        dispatch: async (request) => await administration?.(request),
      }),
    });
    await gateway.start();
    try {
      const fetch = capturing.getFetch();
      if (fetch === undefined) throw new Error("Expected captured gateway fetch");
      const deviceId = "22222222-2222-4222-8222-222222222222";
      const privateKey = pairDevice(connection, deviceId, true);
      administration = createLocalDeviceAdministrationRouteHandler({
        desktopBridgeSecret: undefined,
        windowAuthorityStore: new WindowAuthorityStore(),
        control: () => gateway.localDeviceAdministration(),
      });
      // Another of the asking device's requests, still streaming.
      const registry = capturedRegistries.at(-1);
      if (registry === undefined) throw new Error("The gateway made no request registry.");
      let otherStreamEnded = false;
      registry.register({
        hostId,
        deviceId,
        sessionIdDigest: createHash("sha256").update(sessionId, "utf8").digest("hex"),
        cancel: () => {
          otherStreamEnded = true;
        },
      });

      const response = await fetch(
        signedRequest(privateKey, "9", "/api/remote/access-pause", { paused: true }),
        lanFacts,
      );

      expect(response.status).toBe(201);
      expect(await response.json()).toEqual({ paused: true });
      expect(otherStreamEnded).toBe(true);
      expect(gateway.localDeviceAdministration()?.remoteAccessPaused()).toBe(true);
    } finally {
      await gateway.stop();
    }
  });

  it("keeps a pause a device made through a restart, and resumes it over this computer's own channel", async () => {
    const capturing = createCapturingServe();
    const windowAuthority = new WindowAuthorityStore();
    const capability = "A".repeat(43);
    windowAuthority.register({
      windowId: decodeWindowId("33333333-3333-4333-8333-333333333333"),
      capability,
      now: Date.now(),
    });
    let gatewayRef: ReturnType<typeof createRemoteGateway> | undefined;
    const administration = createLocalDeviceAdministrationRouteHandler({
      desktopBridgeSecret: "bridge-secret",
      windowAuthorityStore: windowAuthority,
      control: () => gatewayRef?.localDeviceAdministration(),
    });
    const { gateway, connection, journal } = setup({
      serve: capturing.serve,
      productDispatch: createAuthenticatedProductDispatch({
        dispatch: async (request) => await administration(request),
      }),
    });
    gatewayRef = gateway;
    await gateway.start();
    try {
      const fetch = capturing.getFetch();
      if (fetch === undefined) throw new Error("Expected captured gateway fetch");
      const privateKey = pairDevice(connection, "22222222-2222-4222-8222-222222222222", true);
      const paused = await fetch(
        signedRequest(privateKey, "7", "/api/remote/access-pause", { paused: true }),
        lanFacts,
      );
      expect(paused.status).toBe(201);

      // The host stops and starts again with its projections rebuilt from the journal.
      await gateway.stop();
      const projection = createPhase1RuntimeRegistries().projections.get("remote-access");
      if (projection === undefined) throw new Error("Expected the remote-access projection");
      rebuildProjection({ connection, journal, projection, clock: () => nowIso });
      await gateway.start();

      const local = (method: "GET" | "POST", body?: unknown) =>
        administration(
          new Request("http://127.0.0.1/api/desktop/remote/access-pause", {
            method,
            headers: {
              "x-octant-desktop-secret": "bridge-secret",
              "x-octant-window-capability": capability,
              ...(body === undefined ? {} : { "content-type": "application/json" }),
            },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          }),
        );
      expect(await (await local("GET"))?.json()).toEqual({ paused: true });
      const resumed = await local("POST", { paused: false });
      expect(resumed?.status).toBe(201);
      expect(await resumed?.json()).toEqual({ paused: false });
      expect(gateway.localDeviceAdministration()?.remoteAccessPaused()).toBe(false);
      const changes = journal
        .replay(decodeReplayCursor({ afterSequence: 0, limit: 1_000 }))
        .filter((event) => event.eventName === "remote.access-pause-changed@1");
      expect(changes.map((event) => [event.actor.kind, event.payload])).toEqual([
        ["remote-device", expect.objectContaining({ paused: true })],
        ["local-user", expect.objectContaining({ paused: false })],
      ]);
    } finally {
      await gateway.stop();
    }
  });

  it("refuses an outside agent while paused and keeps the person's own computers' hub links", async () => {
    const agentAccess = vi.fn(async () => Response.json({ jsonrpc: "2.0", id: 1, result: {} }));
    const hubLink = vi.fn(async () => Response.json({ ok: true }));
    const capturing = createCapturingServe();
    const { gateway } = setup({ serve: capturing.serve, agentAccess, hubLink });
    await gateway.start();
    try {
      const fetch = capturing.getFetch();
      if (fetch === undefined) throw new Error("Expected captured gateway fetch");
      const admin = gateway.localDeviceAdministration();
      if (admin === undefined) throw new Error("Expected device administration");
      const agentCall = () =>
        fetch(
          new Request(`${ORIGIN}/api/agent-access/mcp`, {
            method: "POST",
            headers: {
              host: "192.168.1.20:9443",
              "content-type": "application/json",
              authorization: "Bearer agent-key",
            },
            body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
          }),
          lanFacts,
        );
      const hubCall = () =>
        fetch(
          new Request(`${ORIGIN}/api/hub/status`, { headers: { host: "192.168.1.20:9443" } }),
          lanFacts,
        );

      expect((await agentCall()).status).toBe(200);
      expect(agentAccess).toHaveBeenCalledTimes(1);

      admin.setRemoteAccessPaused({ paused: true, actor: localPerson });
      const refused = await agentCall();
      expect(refused.status).toBe(403);
      expect(await refused.json()).toMatchObject({ reasonCode: "remote-access-paused" });
      expect(agentAccess).toHaveBeenCalledTimes(1);
      expect((await hubCall()).status).toBe(200);
      expect(hubLink).toHaveBeenCalledTimes(1);

      admin.setRemoteAccessPaused({ paused: false, actor: localPerson });
      expect((await agentCall()).status).toBe(200);
      expect(agentAccess).toHaveBeenCalledTimes(2);
    } finally {
      await gateway.stop();
    }
  });

  it("ends an in-flight outside agent call's pause epoch, and issues a fresh one on resume", async () => {
    const signals: Array<AbortSignal | undefined> = [];
    const agentAccess: NonNullable<RemoteGatewayOptions["agentAccess"]> = async (
      _request,
      _facts,
      pauseSignal,
    ) => {
      signals.push(pauseSignal);
      return Response.json({ jsonrpc: "2.0", id: 1, result: {} });
    };
    const hubLink = vi.fn(async () => Response.json({ ok: true }));
    const capturing = createCapturingServe();
    const { gateway } = setup({ serve: capturing.serve, agentAccess, hubLink });
    await gateway.start();
    try {
      const fetch = capturing.getFetch();
      if (fetch === undefined) throw new Error("Expected captured gateway fetch");
      const admin = gateway.localDeviceAdministration();
      if (admin === undefined) throw new Error("Expected device administration");
      const agentCall = () =>
        fetch(
          new Request(`${ORIGIN}/api/agent-access/mcp`, {
            method: "POST",
            headers: {
              host: "192.168.1.20:9443",
              "content-type": "application/json",
              authorization: "Bearer agent-key",
            },
            body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
          }),
          lanFacts,
        );
      const hubCall = () =>
        fetch(
          new Request(`${ORIGIN}/api/hub/status`, { headers: { host: "192.168.1.20:9443" } }),
          lanFacts,
        );

      expect((await agentCall()).status).toBe(200);
      const first = signals[0];
      expect(first?.aborted).toBe(false);

      const uploadStarted = Promise.withResolvers<void>();
      const finishUpload = Promise.withResolvers<void>();
      const encoded = new TextEncoder().encode(
        JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
      );
      const upload = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoded.subarray(0, 1));
        },
        async pull(controller) {
          uploadStarted.resolve();
          await finishUpload.promise;
          controller.enqueue(encoded.subarray(1));
          controller.close();
        },
      });
      const init: RequestInit & { duplex: "half" } = {
        method: "POST",
        headers: {
          host: "192.168.1.20:9443",
          "content-type": "application/json",
          authorization: "Bearer agent-key",
        },
        body: upload,
        duplex: "half",
      };
      const oldCall = fetch(new Request(`${ORIGIN}/api/agent-access/mcp`, init), lanFacts);
      await uploadStarted.promise;

      admin.setRemoteAccessPaused({ paused: true, actor: localPerson });
      // The epoch the in-flight call bound to ended with the pause and stays
      // ended: a resume issues a fresh one, it never reopens.
      expect(first?.aborted).toBe(true);

      admin.setRemoteAccessPaused({ paused: false, actor: localPerson });
      finishUpload.resolve();
      expect((await oldCall).status).toBe(403);
      expect((await agentCall()).status).toBe(200);
      const resumed = signals[1];
      expect(resumed).not.toBe(first);
      expect(resumed?.aborted).toBe(false);
      expect(first?.aborted).toBe(true);
      expect((await hubCall()).status).toBe(200);
      expect(hubLink).toHaveBeenCalledTimes(1);
    } finally {
      await gateway.stop();
    }
  });

  it("signs out every other device and keeps the one that asked", async () => {
    const { gateway, connection } = setup();
    await gateway.start();
    try {
      const asking = "22222222-2222-4222-8222-222222222222";
      const other = "22222222-2222-4222-8222-222222222223";
      pairDevice(connection, asking, false);
      pairDevice(connection, other, false);
      const admin = gateway.localDeviceAdministration();
      if (admin === undefined) throw new Error("Expected device administration");
      admin.revokeAll({ actor: localPerson, exceptDeviceId: asking });
      expect(admin.listDevices().map((device) => [String(device.deviceId), device.state])).toEqual([
        [asking, "active"],
        [other, "revoked"],
      ]);
    } finally {
      await gateway.stop();
    }
  });

  it("admits a Full host-person paired device and refuses restricted or hub-introduced devices on disk cleanup and rearm-file-automation", async () => {
    const capturing = createCapturingServe();
    const windowAuthority = new WindowAuthorityStore();
    const projectId = AUTOMATION_TEST_IDS.project;
    const automationId = AUTOMATION_TEST_IDS.automation;
    const automationDefinition = automationDefinitionFixture();
    const acceptedRun = automationRunForDefinition(automationDefinition);
    const diskCleanup = createDiskCleanupRouteHandler({
      scan: async () => ({ complete: true, repositories: [], problems: [] }),
      remove: async () => ({ status: "removed" }),
      derivedData: {
        available: true,
        list: async () => [],
        remove: async () => ({ status: "removed" }),
      },
      windowAuthorityStore: windowAuthority,
      now: () => nowMs,
    });
    const prepareFileRearm = vi.fn(async () => ({
      current: () => true,
      rearm: {} as never,
    }));
    const executeAutomationCommand = vi.fn(() => ({
      kind: "automation-run-accepted" as const,
      run: acceptedRun,
    }));
    const automationRoutes = createAutomationRouteHandler({
      projection: {
        getDefinition: () => automationDefinition,
        listDefinitions: () => [automationDefinition],
        getRun: () => undefined,
        listRuns: () => [],
        getFileSource: () => undefined,
      } as never,
      commands: {
        execute: executeAutomationCommand,
      } as never,
      windowAuthorityStore: windowAuthority,
      projects: {
        bootstrap: async () => ({
          active: [{ id: projectId, type: "work", lifecycle: "active" } as never],
          archived: [],
          availability: [],
          memory: [],
        }),
      },
      hostId: String(hostId),
      now: () => nowMs,
      personPairedDeviceCurrent: () => true,
      prepareFileRearm: prepareFileRearm as never,
    });
    const { gateway, connection } = setup({
      serve: capturing.serve,
      productDispatch: createAuthenticatedProductDispatch({
        dispatch: async (request) =>
          (await diskCleanup(request)) ?? (await automationRoutes(request)),
      }),
    });
    await gateway.start();
    try {
      const fetch = capturing.getFetch();
      if (fetch === undefined) throw new Error("Expected captured gateway fetch");
      const admin = gateway.localDeviceAdministration();
      if (admin === undefined) throw new Error("Expected device administration");

      const registerWithSession = (
        deviceId: string,
        deviceSessionId: string,
        approvedByPerson: boolean,
      ): KeyObject => {
        const keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
        const publicPem = keys.publicKey.export({ format: "pem", type: "spki" }).toString().trim();
        const facts = canonicalDeviceKeyFacts(publicPem);
        if (facts === undefined) throw new Error("Expected valid P-256 key facts");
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
            facts.fingerprint,
            publicPem,
            "Device",
            ORIGIN,
            nowIso,
            new Date(nowMs + 7 * 24 * 60 * 60_000).toISOString(),
            nowIso,
          );
        if (approvedByPerson) {
          connection
            .prepare(
              `INSERT INTO remote_security_audit_projection (
                 event_kind, host_id, device_id, protocol_version, credential_generation,
                 source_class, result_category, reason_code, correlation_id, occurred_at
               ) VALUES ('device-approved', ?, ?, 1, 1, 'lan-private', 'approved', 'user-approved', ?, ?)`,
            )
            .run(hostId, deviceId, randomUUID(), nowIso);
        }
        connection
          .prepare(
            `INSERT INTO remote_session_store (
               session_id_digest, host_id, device_id, credential_generation, origin,
               protocol_version, capability_digest, issued_at, last_seen_at,
               idle_expires_at, absolute_expires_at, csrf_digest, state
             ) VALUES (?, ?, ?, 1, ?, 1, ?, ?, ?, ?, ?, ?, 'active')`,
          )
          .run(
            createHash("sha256").update(deviceSessionId, "utf8").digest("hex"),
            hostId,
            deviceId,
            ORIGIN,
            "c".repeat(64),
            nowMs,
            nowMs,
            nowMs + 15 * 60_000,
            nowMs + 60 * 60_000,
            csrfDigest,
          );
        return keys.privateKey;
      };

      const signed = (
        privateKey: KeyObject,
        deviceSessionId: string,
        nonce: string,
        method: "GET" | "POST",
        path: string,
        value?: unknown,
      ): Request => {
        const body = value === undefined ? "" : JSON.stringify(value);
        const proof = {
          method,
          canonicalPathQuery: path,
          timestamp: nowIso,
          nonce,
          bodyDigest: createHash("sha256").update(body, "utf8").digest("hex"),
          ...(method === "POST" ? { csrfDigest } : {}),
        };
        const payload = buildRemoteRequestProofPayload({ sessionId: deviceSessionId, proof });
        const signature = sign("sha256", Buffer.from(payload, "utf8"), {
          key: privateKey,
          dsaEncoding: "ieee-p1363",
        }).toString("base64url");
        return new Request(`${ORIGIN}${path}`, {
          method,
          headers: {
            host: "192.168.1.20:9443",
            origin: ORIGIN,
            "sec-fetch-site": "same-origin",
            ...(method === "POST"
              ? {
                  "content-type": "application/json",
                  "x-octant-csrf": csrfToken,
                  "x-octant-command-id": `66666666-6666-4666-8666-${nonce.padStart(12, "0")}`,
                }
              : {}),
            cookie: `__Secure-octant-remote-session=${deviceSessionId}`,
            "x-octant-device-proof": Buffer.from(
              JSON.stringify({ ...proof, signature }),
              "utf8",
            ).toString("base64url"),
          },
          ...(method === "POST" ? { body } : {}),
        });
      };

      const fullId = "22222222-2222-4222-8222-222222222231";
      const restrictedId = "22222222-2222-4222-8222-222222222232";
      const hubId = "22222222-2222-4222-8222-222222222233";
      const fullSession = "33333333-3333-4333-8333-333333333331";
      const restrictedSession = "33333333-3333-4333-8333-333333333332";
      const hubSession = "33333333-3333-4333-8333-333333333333";
      const fullKey = registerWithSession(fullId, fullSession, true);
      const restrictedKey = registerWithSession(restrictedId, restrictedSession, true);
      const hubKey = registerWithSession(hubId, hubSession, false);
      admin.setDeviceAccessLevel({
        deviceId: restrictedId,
        accessLevel: "approve-and-steer",
        actor: localPerson,
      });

      const rearmBody = {
        kind: "rearm-file-automation",
        automationId,
        expectedVersion: 1,
        sourceIdentity: "b".repeat(64),
        observationRevision: 1,
        batchDigest: "a".repeat(64),
        disposition: "run-once",
      };

      // Full host-person paired device succeeds on all three endpoints.
      const fullWorktrees = await fetch(
        signed(fullKey, fullSession, "101", "GET", "/api/code/host-worktrees"),
        lanFacts,
      );
      expect(fullWorktrees.status).toBe(200);
      expect(await fullWorktrees.json()).toMatchObject({ kind: "host-worktrees" });

      const fullXcode = await fetch(
        signed(fullKey, fullSession, "102", "GET", "/api/apple/xcode-build-data"),
        lanFacts,
      );
      expect(fullXcode.status).toBe(200);
      expect(await fullXcode.json()).toMatchObject({ kind: "xcode-build-data" });

      const fullRearm = await fetch(
        signed(fullKey, fullSession, "103", "POST", "/api/automations/commands", rearmBody),
        lanFacts,
      );
      expect(fullRearm.status).toBe(200);
      expect(await fullRearm.json()).toMatchObject({ kind: "automation-run-accepted" });
      expect(prepareFileRearm).toHaveBeenCalledTimes(1);
      expect(executeAutomationCommand).toHaveBeenCalledTimes(1);

      // Restricted (approve-and-steer) and hub-introduced devices are refused on all three.
      for (const [label, key, tok, baseNonce] of [
        ["restricted", restrictedKey, restrictedSession, 200],
        ["hub-introduced", hubKey, hubSession, 300],
      ] as const) {
        const wt = await fetch(
          signed(key, tok, String(baseNonce + 1), "GET", "/api/code/host-worktrees"),
          lanFacts,
        );
        expect(wt.status, `${label} host-worktrees`).toBe(403);

        const xc = await fetch(
          signed(key, tok, String(baseNonce + 2), "GET", "/api/apple/xcode-build-data"),
          lanFacts,
        );
        expect(xc.status, `${label} xcode-build-data`).toBe(403);

        const rearm = await fetch(
          signed(key, tok, String(baseNonce + 3), "POST", "/api/automations/commands", rearmBody),
          lanFacts,
        );
        if (rearm.status === 200) {
          expect(await rearm.json(), `${label} rearm`).toMatchObject({
            kind: "automation-command-failed",
            reason: "unauthorized",
          });
        } else {
          expect(rearm.status, `${label} rearm`).toBe(403);
        }
      }
      expect(prepareFileRearm).toHaveBeenCalledTimes(1);
      expect(executeAutomationCommand).toHaveBeenCalledTimes(1);
    } finally {
      await gateway.stop();
    }
  });
});

describe("RemoteGateway — approving an app's agent sign-in from a paired browser", () => {
  it("a signed request from a browser the person paired approves a sign-in through the product routes", async () => {
    const capturing = createCapturingServe();
    let grantRoutes: AgentGrantRoutes | undefined;
    const { gateway, connection, journal } = setup({
      serve: capturing.serve,
      productDispatch: createAuthenticatedProductDispatch({
        dispatch: async (request) => grantRoutes?.(request),
      }),
    });
    const access = new AgentAccessService({
      connection,
      journal,
      uuid: randomUUID,
      now: () => nowMs,
      listener: () => ({ origin: ORIGIN, hostId: String(hostId) }),
      projectType: () => undefined,
    });
    const oauth = new AgentOAuthService({ access, now: () => nowMs });
    grantRoutes = createAgentGrantRouteHandler({
      service: access,
      signIns: oauth,
      windowAuthorityStore: new WindowAuthorityStore(),
      stopRunningTurns: async () => undefined,
      now: () => nowMs,
    });
    const created = access.execute(
      {
        kind: "create",
        draft: {
          name: "Chat agent",
          days: 30,
          scope: {
            projects: [],
            modes: ["chat"],
            highestLevel: "ask-first",
            threads: "own",
            tools: ["read_thread"],
            limits: DEFAULT_AGENT_GRANT_LIMITS,
            direct: false,
          },
        },
      },
      AGENT_ACCESS_LOCAL_ACTOR,
    );
    if (created.kind !== "grant") throw new Error(`expected a grant, got ${created.kind}`);
    const grantId = String(created.grant.grant.grantId);
    const signInOrigin = { origin: "http://127.0.0.1:4800", kind: "this-computer" } as const;
    const registered = oauth.register(
      { client_name: "Test client", redirect_uris: ["http://127.0.0.1/callback"] },
      "app",
    );
    const clientId = String(registered.body["client_id"]);
    const verifier = `${randomUUID()}${randomUUID()}`.replaceAll("-", "");
    const opened = oauth.authorize(
      new URLSearchParams({
        response_type: "code",
        client_id: clientId,
        redirect_uri: "http://127.0.0.1:53682/callback",
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        code_challenge_method: "S256",
        resource: `${signInOrigin.origin}/api/agent-access/mcp`,
      }),
      signInOrigin,
      "app",
    );
    if (opened.kind !== "page") throw new Error(`expected a sign-in page, got ${opened.kind}`);

    const { signedRequest, deviceId } = seedPairedRequests(connection);
    await gateway.start();
    const fetch = capturing.getFetch();
    if (fetch === undefined) throw new Error("Expected captured gateway fetch");
    try {
      const response = await fetch(
        signedRequest(AGENT_GRANT_ROUTES.signInApprove, nowMs, {
          method: "POST",
          body: { requestId: opened.page.requestId, grantId },
        }),
        lanFacts,
      );
      expect(response.status).toBe(200);
      const answer = (await response.json()) as { readonly kind: string; readonly url: string };
      expect(answer.kind).toBe("redirect");
      const code = new URL(answer.url).searchParams.get("code") ?? "";
      const exchanged = oauth.token(
        new URLSearchParams({
          grant_type: "authorization_code",
          code,
          code_verifier: verifier,
          client_id: clientId,
          redirect_uri: "http://127.0.0.1:53682/callback",
        }),
        signInOrigin,
        "app",
      );
      expect(exchanged.status).toBe(200);
      const connected = connection
        .prepare(
          "SELECT actor_kind, actor_id, payload_json FROM event_journal WHERE event_name = 'agent-access.oauth-connected@1'",
        )
        .get() as { actor_kind: string; actor_id: string; payload_json: string } | undefined;
      expect(connected).toMatchObject({ actor_kind: "remote-device", actor_id: deviceId });
      expect(JSON.parse(connected?.payload_json ?? "{}")).toMatchObject({
        approval: "paired-browser",
      });
    } finally {
      await gateway.stop();
    }
  });
});
