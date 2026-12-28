import { createHash, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildRemoteChallengeProofPayload,
  buildRemoteRequestProofPayload,
  canonicalizeRemotePathQuery,
  NEVER_EXPIRES_AT_MS,
  sessionExpiry,
} from "@octant/domain";
import { applyMigrations, MIGRATIONS } from "./persistence/migrations";
import { openSqlite, type SqliteConnection } from "./persistence/sqlitePort";
import {
  deviceMayUseOrigin,
  isAuthenticatedPairedDeviceSessionCurrent,
  isPairedDeviceSessionCurrent,
  RemoteRequestProofError,
  RemoteRequestProofService,
} from "./remoteRequestProofService";

import {
  decodeCodeProjectPullRequestSwitchTarget,
  decodeThreadId,
  decodeWindowId,
} from "@octant/contracts";
import { MonotonicRemoteClock } from "./remote/monotonicRemoteClock";
import { createCheckoutThreadRouteHandler } from "./checkoutThreadRoutes";
import { createRemoteDevicePrincipal } from "./clientPrincipal";
import { bindPrincipalRouteContext } from "./principalRouteContext";
import { WindowAuthorityStore } from "./windowAuthorityStore";
import { Journal } from "./persistence/journal";
import { createPhase1RuntimeRegistries } from "./persistence/runtimeRegistry";
import {
  CodeProjectPullRequestSwitchService,
  pullRequestAutoFixRoutes,
} from "./checkout/codeProjectPullRequestSwitchService";

const hostId = "11111111-1111-4111-8111-111111111111";
const deviceId = "22222222-2222-4222-8222-222222222222";
const now = Date.parse("2026-07-29T09:00:00.000Z");
const origin = "https://mac.example.test";
const capabilityDigest = "c".repeat(64);
const directories: string[] = [];

const negotiation = {
  origin,
  protocolVersion: 1,
  authenticationVersion: 1,
  capabilityDigest,
};

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function setup(): {
  readonly connection: SqliteConnection;
  readonly service: RemoteRequestProofService;
  readonly privateKey: string;
  readonly setClock: (value: number) => void;
} {
  const directory = mkdtempSync(join(tmpdir(), "octant-request-proof-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "store.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => new Date(now).toISOString());
  const keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  connection
    .prepare(
      `INSERT INTO remote_device_projection (
        device_id, host_id, device_key_fingerprint, device_public_key, device_label,
        origin, protocol_floor, credential_generation, created_at, expires_at, last_seen_at, state
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')`,
    )
    .run(
      deviceId,
      hostId,
      "b".repeat(64),
      keys.publicKey.export({ type: "spki", format: "pem" }).toString(),
      "Browser",
      origin,
      1,
      1,
      new Date(now).toISOString(),
      new Date(now + 30 * 24 * 60 * 60 * 1_000).toISOString(),
      new Date(now).toISOString(),
    );
  let clock = now;
  return {
    connection,
    service: new RemoteRequestProofService(connection, {
      now: () => clock,
      resolveNegotiation: () => negotiation,
    }),
    privateKey: keys.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    setClock: (value: number) => {
      clock = value;
    },
  };
}

function makeSignature(privateKey: string, payload: string): string {
  return sign("sha256", Buffer.from(payload), {
    key: privateKey,
    dsaEncoding: "ieee-p1363",
  }).toString("base64url");
}

function issueSession(service: RemoteRequestProofService, privateKey: string) {
  const challenge = service.issueChallenge({ hostId, deviceId, credentialGeneration: 1 });
  const sessionFacts = { ...negotiation, ...sessionExpiry(Date.parse(challenge.issuedAt)) };
  return service.issueSession({
    ...challenge,
    signature: makeSignature(
      privateKey,
      buildRemoteChallengeProofPayload({ challenge, sessionFacts }),
    ),
  });
}

function makeFacts(
  session: ReturnType<typeof issueSession>,
  privateKey: string,
  overrides: Record<string, unknown> = {},
) {
  const { proof: proofOverrides, ...factOverrides } = overrides;
  const proof = {
    method: "POST" as const,
    canonicalPathQuery: canonicalizeRemotePathQuery("/api/chat/threads?b=2&a=1")!,
    bodyDigest: "a".repeat(64),
    csrfDigest: createHash("sha256").update(session.csrfToken, "utf8").digest("hex"),
    timestamp: new Date(now).toISOString(),
    nonce: "request_nonce_1234567890",
    ...(proofOverrides as Record<string, unknown> | undefined),
  };
  return {
    hostId,
    deviceId,
    sessionId: session.sessionId,
    credentialGeneration: 1,
    origin,
    protocolVersion: 1,
    proof: {
      ...proof,
      signature:
        typeof (proofOverrides as Record<string, unknown> | undefined)?.signature === "string"
          ? (proofOverrides as Record<string, string>).signature
          : makeSignature(
              privateKey,
              buildRemoteRequestProofPayload({ sessionId: session.sessionId, proof }),
            ),
    },
    ...factOverrides,
  };
}

describe("which served origin a paired device may use", () => {
  const PRIMARY = "https://192.168.1.20:9443";
  const TAILSCALE = "https://100.64.0.7:9443";
  const LAN_TWO = "https://10.0.0.5:9443";
  const served = { primary: PRIMARY, origins: [TAILSCALE, LAN_TWO] };

  it("a device always uses the origin it registered on", () => {
    expect(deviceMayUseOrigin(PRIMARY, PRIMARY, served)).toBe(true);
    expect(deviceMayUseOrigin(TAILSCALE, TAILSCALE, undefined)).toBe(true);
  });

  it("a device registered on the primary uses any origin the host serves now", () => {
    expect(deviceMayUseOrigin(PRIMARY, TAILSCALE, served)).toBe(true);
    expect(deviceMayUseOrigin(PRIMARY, LAN_TWO, served)).toBe(true);
  });

  it("refuses another origin to a device registered elsewhere, and an origin the host does not serve", () => {
    expect(deviceMayUseOrigin(TAILSCALE, LAN_TWO, served)).toBe(false);
    expect(deviceMayUseOrigin(TAILSCALE, PRIMARY, served)).toBe(false);
    expect(deviceMayUseOrigin(PRIMARY, "https://100.64.0.9:9443", served)).toBe(false);
    expect(deviceMayUseOrigin(PRIMARY, TAILSCALE, { primary: PRIMARY, origins: [] })).toBe(false);
    expect(deviceMayUseOrigin(PRIMARY, TAILSCALE, undefined)).toBe(false);
  });
});

describe("RemoteRequestProofService", () => {
  it("issues a short session and authenticates only a matching signed request", () => {
    const { connection, service, privateKey } = setup();
    const session = issueSession(service, privateKey);
    const result = service.verifyRequest(makeFacts(session, privateKey));
    expect(result).toMatchObject({
      hostId,
      deviceId,
      sessionId: session.sessionId,
      freshness: "current",
    });
    expect(session.idleExpiresAt).toBe("2026-07-29T09:15:00.000Z");
    expect(session.authenticationVersion).toBe(1);
    connection.close();
  });

  it("rechecks an authenticated pairing's session without rereading the approval audit", () => {
    const { connection, service, privateKey } = setup();
    try {
      connection
        .prepare(`INSERT INTO remote_security_audit_projection (
          event_kind, host_id, device_id, protocol_version, credential_generation,
          source_class, result_category, reason_code, correlation_id, occurred_at
        ) VALUES ('device-approved', ?, ?, 1, 1, 'lan-private', 'ok', 'user-approved', ?, ?)`)
        .run(hostId, deviceId, randomUUID(), new Date(now).toISOString());
      const session = issueSession(service, privateKey);
      const verified = service.verifyRequest(makeFacts(session, privateKey));
      const issuer = createRemoteDevicePrincipal({
        ...verified,
        capabilityDigest,
        admittedBy: "host-person",
      });
      const approvalReads = vi.fn();
      const observed: SqliteConnection = {
        ...connection,
        prepare(sql) {
          if (sql.includes("remote_security_audit_projection")) approvalReads();
          return connection.prepare(sql);
        },
      };

      expect(isAuthenticatedPairedDeviceSessionCurrent(observed, issuer, now)).toBe(true);
      expect(isAuthenticatedPairedDeviceSessionCurrent(observed, issuer, now + 1)).toBe(true);
      expect(approvalReads).not.toHaveBeenCalled();
      expect(
        isAuthenticatedPairedDeviceSessionCurrent(
          observed,
          issuer,
          Date.parse(session.idleExpiresAt),
        ),
      ).toBe(false);
      const hubDevice = createRemoteDevicePrincipal({
        ...verified,
        capabilityDigest,
        admittedBy: "hub-roster",
      });
      expect(isAuthenticatedPairedDeviceSessionCurrent(observed, hubDevice, now)).toBe(false);
      connection.prepare("UPDATE remote_device_projection SET credential_generation = 2").run();
      expect(isAuthenticatedPairedDeviceSessionCurrent(observed, issuer, now)).toBe(false);
    } finally {
      connection.close();
    }
  });

  const pairedWatches = [
    ["idleExpiresAt", "github"],
    ["absoluteExpiresAt", "github"],
    ["idleExpiresAt", "gitlab"],
    ["absoluteExpiresAt", "gitlab"],
  ] as const;
  it.each(pairedWatches)(
    "recovers a signed host-paired watch headlessly and stops it at %s on %s",
    async (deadline, forge) => {
      const { connection, privateKey } = setup();
      let wall = now;
      let elapsed = 0;
      const sessionNow = new MonotonicRemoteClock({
        connection,
        hostId,
        wallClock: () => wall,
        monotonicSource: () => elapsed,
      }).now();
      const proof = new RemoteRequestProofService(connection, {
        now: sessionNow,
        resolveNegotiation: () => negotiation,
      });
      try {
        const session = issueSession(proof, privateKey);
        connection
          .prepare(`INSERT INTO remote_security_audit_projection (
          event_kind, host_id, device_id, protocol_version, credential_generation,
          source_class, result_category, reason_code, correlation_id, occurred_at
        ) VALUES ('device-approved', ?, ?, 1, 1, 'lan-private', 'ok', 'user-approved', ?, ?)`)
          .run(hostId, deviceId, randomUUID(), new Date(now).toISOString());
        const runtime = createPhase1RuntimeRegistries();
        const clock = () => new Date(now).toISOString();
        const journal = new Journal({
          connection,
          registry: runtime.events,
          projections: runtime.projections,
          clock,
        });
        const threadId = decodeThreadId("20000000-0000-4000-8000-000000000001");
        const githubTarget = decodeCodeProjectPullRequestSwitchTarget({
          projectId: "10000000-0000-4000-8000-000000000001",
          repositoryOwner: "octant",
          repositoryName: "octant",
          number: 12,
        });
        const target =
          forge === "gitlab"
            ? { ...githubTarget, forge, repositoryOwner: "group/team" }
            : githubTarget;
        const observe = vi.fn(
          async () =>
            ({
              status: "observed",
              state: "open",
              headSha: "a1",
              headBranch: "test",
              baseBranch: "main",
              autoMergeEnabled: false,
              waitingOn: [],
              failures: [],
            }) as const,
        );
        const windows = new WindowAuthorityStore();
        const startTurn = vi.fn(async () => true);
        const startHost = () => {
          const switches = new CodeProjectPullRequestSwitchService({
            journal,
            clock,
            uuid: randomUUID,
            localWindows: () => windows.listWindowIds(),
            gitlab: {
              setMergeWhenReady: async () => ({ status: "refused", reason: "not-authorized" }),
              observeSwitch: observe,
            },
            authority: {
              authorizeGitlabSwitch: async () => ({
                status: "authorized",
                host: "gitlab.example",
                linkedThreadIds: [String(threadId)],
                canonicalTarget: target,
              }),
              authorizePullRequest: async () => ({
                status: "authorized",
                host: "github.com",
                linkedThreadIds: [String(threadId)],
              }),
              connectionRevoked: () => false,
              linkedPullRequests: async () => [target],
            },
            forge: {
              observe: forge === "github" ? observe : vi.fn(),
              readAutoMergeSettings: vi.fn(),
              enableAutoMerge: vi.fn(),
              disableAutoMerge: vi.fn(),
              readCiLogs: vi.fn(),
              planCiRerun: vi.fn(),
              rerunCi: vi.fn(),
            },
            threads: {
              inspect: () => ({ status: "available", turnActive: false }),
              markOutsideContent: () => true,
              startTurn,
              notifyPerson: vi.fn(),
            },
          });
          const route = createCheckoutThreadRouteHandler({
            windowAuthorityStore: windows,
            service: {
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
              ...pullRequestAutoFixRoutes(switches, (binding, gatewayNow) =>
                isPairedDeviceSessionCurrent(connection, binding, (gatewayNow ?? Date.now)()),
              ),
            },
          });
          const post = async (operation: string, payload: unknown) => {
            const path = "/api/code/project-pull-requests/" + operation;
            const body = JSON.stringify(payload);
            const verified = proof.verifyRequest(
              makeFacts(session, privateKey, {
                proof: {
                  canonicalPathQuery: path,
                  bodyDigest: createHash("sha256").update(body).digest("hex"),
                  nonce: randomUUID(),
                },
              }),
            );
            const request = new Request("http://localhost" + path, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body,
            });
            bindPrincipalRouteContext(request, {
              principal: createRemoteDevicePrincipal({
                ...verified,
                capabilityDigest,
                admittedBy: "host-person",
              }),
              scopeId: decodeWindowId(deviceId),
              sessionNow,
            });
            const response = await route(request);
            expect(response?.status).toBe(200);
            return response?.json();
          };
          return { switches, post };
        };
        const first = startHost();
        expect(
          await first.post("auto-fix", {
            kind: "enable",
            target,
            threadId,
            babysit: { checks: "required" },
          }),
        ).toMatchObject({ status: "applied" });
        const restored = startHost();
        const signal = new AbortController().signal;
        await restored.switches.tick(signal);
        expect(observe).not.toHaveBeenCalled();
        expect(await restored.post("switches", target)).toMatchObject({
          autoFix: { status: "on" },
        });
        await restored.switches.tick(signal);
        expect(observe).toHaveBeenCalledTimes(1);
        wall += 30 * 60_000;
        expect(wall).toBeGreaterThan(Date.parse(session.idleExpiresAt));
        expect(sessionNow()).toBeLessThan(Date.parse(session.idleExpiresAt));
        await restored.switches.tick(signal);
        expect(observe).toHaveBeenCalledTimes(2);
        // Isolate the absolute deadline from idle expiry on an otherwise-current session.
        if (deadline === "absoluteExpiresAt")
          connection
            .prepare("UPDATE remote_session_store SET idle_expires_at = absolute_expires_at + 1000")
            .run();
        wall = Date.parse(session[deadline]);
        elapsed = wall - now;
        await restored.switches.tick(signal);
        expect(observe).toHaveBeenCalledTimes(2);
        expect(startTurn).not.toHaveBeenCalled();
        expect(
          (await restored.switches.query(decodeWindowId(deviceId), target)).autoFix,
        ).toMatchObject({ status: "stopped", reason: "authority-lost" });
      } finally {
        connection.close();
      }
    },
  );

  it.each(["expired", "revoked"] as const)(
    "preserves the %s device lifecycle reason when issuing a challenge",
    (state) => {
      const { connection, service } = setup();
      connection
        .prepare("UPDATE remote_device_projection SET state = ? WHERE device_id = ?")
        .run(state, deviceId);

      try {
        service.issueChallenge({ hostId, deviceId, credentialGeneration: 1 });
        throw new Error("expected challenge rejection");
      } catch (error) {
        expect(error).toBeInstanceOf(RemoteRequestProofError);
        expect(error).toMatchObject({ category: "invalid", reasonCode: state });
      }
      connection.close();
    },
  );

  it("refuses to sign in a device past its registration deadline, before the expiry is reconciled", () => {
    const { service, setClock, connection } = setup();
    setClock(now + 30 * 24 * 60 * 60 * 1_000);
    expect(() => service.issueChallenge({ hostId, deviceId, credentialGeneration: 1 })).toThrow(
      expect.objectContaining({ category: "invalid", reasonCode: "expired" }),
    );
    expect(service.deviceStanding({ hostId, deviceId, credentialGeneration: 1, origin })).toBe(
      "credential-expired",
    );
    connection.close();
  });

  it("refuses an open session's request once its device's registration deadline passes", () => {
    const { service, privateKey, setClock, connection } = setup();
    connection
      .prepare("UPDATE remote_device_projection SET expires_at = ? WHERE device_id = ?")
      .run(new Date(now + 60_000).toISOString(), deviceId);
    const session = issueSession(service, privateKey);
    setClock(now + 60_000);
    expect(() =>
      service.verifyRequest(
        makeFacts(session, privateKey, {
          proof: { timestamp: new Date(now + 60_000).toISOString() },
        }),
      ),
    ).toThrow(RemoteRequestProofError);
    connection.close();
  });

  it("signs in a device whose pairing never expires long past the former 30-day deadline", () => {
    const { service, privateKey, setClock, connection } = setup();
    connection
      .prepare("UPDATE remote_device_projection SET expires_at = ? WHERE device_id = ?")
      .run(new Date(NEVER_EXPIRES_AT_MS).toISOString(), deviceId);
    const later = now + 400 * 24 * 60 * 60 * 1_000;
    setClock(later);
    const session = issueSession(service, privateKey);
    expect(
      service.verifyRequest(
        makeFacts(session, privateKey, { proof: { timestamp: new Date(later).toISOString() } }),
      ),
    ).toMatchObject({ deviceId, freshness: "current" });
    connection.close();
  });

  it("preserves revoked when production revocation advances the device generation", () => {
    const { connection, service } = setup();
    connection
      .prepare(
        "UPDATE remote_device_projection SET state = 'revoked', credential_generation = 2 WHERE device_id = ?",
      )
      .run(deviceId);

    expect(() =>
      service.issueChallenge({ hostId, deviceId, credentialGeneration: 1 }),
    ).toThrowError(expect.objectContaining({ category: "invalid", reasonCode: "revoked" }));
    connection.close();
  });

  it("rejects cookie-only theft, proof replay, and every signed-fact mutation", () => {
    const { connection, service, privateKey } = setup();
    const session = issueSession(service, privateKey);
    expect(() =>
      service.verifyRequest(
        makeFacts(session, privateKey, { proof: { signature: "cookie-only" } }),
      ),
    ).toThrow(RemoteRequestProofError);
    const valid = makeFacts(session, privateKey);
    expect(() => service.verifyRequest(valid)).not.toThrow();
    expect(() => service.verifyRequest(valid)).toThrow(RemoteRequestProofError);
    for (const [index, proof] of [
      { method: "GET" },
      { bodyDigest: "e".repeat(64) },
      { canonicalPathQuery: "/api/other" },
      { csrfDigest: "f".repeat(64) },
      { timestamp: "2026-07-29T09:02:00.000Z" },
      { nonce: "other_nonce_1234567890" },
    ].entries()) {
      const candidate = makeFacts(session, privateKey, {
        proof: { nonce: `mutation_nonce_${index}_1234567890` },
      });
      candidate.proof = { ...candidate.proof, ...(proof as Partial<typeof candidate.proof>) };
      expect(() => service.verifyRequest(candidate)).toThrow(RemoteRequestProofError);
    }
    connection.close();
  });

  it("rejects session facts that are changed after the challenge signature", () => {
    const { connection, service, privateKey } = setup();
    for (const mutation of [
      { origin: "https://evil.example.test" },
      { protocolVersion: 2 },
      { capabilityDigest: "d".repeat(64) },
    ]) {
      const challenge = service.issueChallenge({ hostId, deviceId, credentialGeneration: 1 });
      const sessionFacts = {
        ...negotiation,
        ...sessionExpiry(Date.parse(challenge.issuedAt)),
        ...mutation,
      };
      const signature = makeSignature(
        privateKey,
        buildRemoteChallengeProofPayload({ challenge, sessionFacts }),
      );
      expect(() =>
        service.issueSession({
          ...challenge,
          signature,
        }),
      ).toThrow(RemoteRequestProofError);
    }
    connection.close();
  });

  it("rejects challenge timestamp mutations and exact outer request identity mutations", () => {
    const { connection, service, privateKey } = setup();
    for (const field of ["issuedAt", "expiresAt"] as const) {
      const challenge = service.issueChallenge({ hostId, deviceId, credentialGeneration: 1 });
      const sessionFacts = { ...negotiation, ...sessionExpiry(Date.parse(challenge.issuedAt)) };
      const signature = makeSignature(
        privateKey,
        buildRemoteChallengeProofPayload({ challenge, sessionFacts }),
      );
      expect(() =>
        service.issueSession({
          ...challenge,
          [field]: field === "issuedAt" ? "2026-07-29T08:59:59.000Z" : "2026-07-29T09:01:01.000Z",
          signature,
        }),
      ).toThrow(RemoteRequestProofError);
    }

    const session = issueSession(service, privateKey);
    for (const mutation of [
      { hostId: "33333333-3333-4333-8333-333333333333" },
      { deviceId: "44444444-4444-4444-8444-444444444444" },
      { sessionId: "55555555-5555-4555-8555-555555555555" },
      { credentialGeneration: 2 },
      { origin: "https://evil.example.test" },
      { protocolVersion: 2 },
    ]) {
      expect(() => service.verifyRequest(makeFacts(session, privateKey, mutation))).toThrow(
        RemoteRequestProofError,
      );
    }
    connection.close();
  });

  it("does not issue a stale session when lifecycle state changes before session commit", () => {
    const { connection, service, privateKey } = setup();
    const challenge = service.issueChallenge({ hostId, deviceId, credentialGeneration: 1 });
    const sessionFacts = { ...negotiation, ...sessionExpiry(Date.parse(challenge.issuedAt)) };
    connection
      .prepare("UPDATE remote_device_projection SET credential_generation = 2 WHERE device_id = ?")
      .run(deviceId);

    expect(() =>
      service.issueSession({
        ...challenge,
        signature: makeSignature(
          privateKey,
          buildRemoteChallengeProofPayload({ challenge, sessionFacts }),
        ),
      }),
    ).toThrow(RemoteRequestProofError);
    expect(connection.prepare("SELECT COUNT(*) AS count FROM remote_session_store").get()).toEqual({
      count: 0,
    });
    connection.close();
  });

  it("rejects an active old session after durable device generation or state changes", () => {
    for (const devicePatch of [
      "UPDATE remote_device_projection SET credential_generation = 2 WHERE device_id = ?",
      "UPDATE remote_device_projection SET state = 'revoked' WHERE device_id = ?",
      "UPDATE remote_device_projection SET state = 'expired' WHERE device_id = ?",
    ]) {
      const { connection, service, privateKey } = setup();
      const session = issueSession(service, privateKey);
      const facts = makeFacts(session, privateKey, {
        proof: { nonce: `device-state-${devicePatch.length}-1234567890` },
      });
      const databasePath = connection
        .prepare("PRAGMA database_list")
        .all()
        .find((row) => (row as { name: string }).name === "main") as { file: string };
      const before = connection
        .prepare("SELECT last_seen_at FROM remote_session_store WHERE session_id_digest = ?")
        .get(createHash("sha256").update(session.sessionId, "utf8").digest("hex")) as {
        last_seen_at: number;
      };
      connection.prepare(devicePatch).run(deviceId);
      connection.close();

      const reopened = openSqlite(databasePath.file);
      applyMigrations(reopened, MIGRATIONS, () => new Date(now).toISOString());
      const reopenedService = new RemoteRequestProofService(reopened, {
        now: () => now,
        resolveNegotiation: () => negotiation,
      });
      expect(() => reopenedService.verifyRequest(facts)).toThrow(RemoteRequestProofError);
      expect(
        reopened
          .prepare("SELECT last_seen_at FROM remote_session_store WHERE session_id_digest = ?")
          .get(createHash("sha256").update(session.sessionId, "utf8").digest("hex")),
      ).toEqual(before);
      expect(
        reopened.prepare("SELECT COUNT(*) AS count FROM remote_request_nonce_store").get(),
      ).toEqual({ count: 0 });
      reopened.close();
    }
  });

  it("fails closed when revocation or generation changes race nonce commit", () => {
    for (const patch of [
      "UPDATE remote_session_store SET state = 'revoked' WHERE session_id_digest = ?",
      "UPDATE remote_device_projection SET credential_generation = 2 WHERE device_id = ?",
    ]) {
      const { connection, service, privateKey } = setup();
      const session = issueSession(service, privateKey);
      const facts = makeFacts(session, privateKey, {
        proof: { nonce: `race-${patch.length}-1234567890` },
      });
      const sessionDigest = createHash("sha256").update(session.sessionId, "utf8").digest("hex");
      const before = connection
        .prepare("SELECT last_seen_at FROM remote_session_store WHERE session_id_digest = ?")
        .get(sessionDigest) as { last_seen_at: number };
      let callbackCalls = 0;
      const racingService = new RemoteRequestProofService(connection, {
        now: () => now,
        resolveNegotiation: () => negotiation,
        verifySignature: () => {
          callbackCalls += 1;
          connection.prepare(patch).run(patch.includes("session_store") ? sessionDigest : deviceId);
          return true;
        },
      });

      expect(() => racingService.verifyRequest(facts)).toThrow(RemoteRequestProofError);
      expect(callbackCalls).toBe(1);
      expect(
        connection.prepare("SELECT COUNT(*) AS count FROM remote_request_nonce_store").get(),
      ).toEqual({ count: 0 });
      expect(
        connection
          .prepare("SELECT last_seen_at FROM remote_session_store WHERE session_id_digest = ?")
          .get(sessionDigest),
      ).toEqual(before);
      connection.close();
    }
  });

  it("wins exactly once across two connections and classifies duplicate nonce as replay", () => {
    const first = setup();
    const session = issueSession(first.service, first.privateKey);
    const facts = makeFacts(session, first.privateKey);
    const databasePath = first.connection
      .prepare("PRAGMA database_list")
      .all()
      .find((row) => (row as { name: string }).name === "main") as { file: string };
    const secondConnection = openSqlite(databasePath.file);
    const secondService = new RemoteRequestProofService(secondConnection, {
      now: () => now,
      resolveNegotiation: () => negotiation,
    });
    expect(() => first.service.verifyRequest(facts)).not.toThrow();
    expect(() => secondService.verifyRequest(facts)).toThrowError(
      expect.objectContaining({ category: "replayed" }),
    );
    first.connection.close();
    secondConnection.close();
    const restarted = openSqlite(databasePath.file);
    applyMigrations(restarted, MIGRATIONS, () => new Date(now).toISOString());
    const restartedService = new RemoteRequestProofService(restarted, {
      now: () => now,
      resolveNegotiation: () => negotiation,
    });
    expect(() => restartedService.verifyRequest(facts)).toThrowError(
      expect.objectContaining({ category: "replayed" }),
    );
    const nextSession = issueSession(restartedService, first.privateKey);
    const nextFacts = makeFacts(nextSession, first.privateKey, {
      proof: { nonce: "restart_nonce_1234567890" },
    });
    expect(() => restartedService.verifyRequest(nextFacts)).not.toThrow();
    const persisted = JSON.stringify({
      challenges: restarted.prepare("SELECT * FROM remote_auth_challenge_store").all(),
      sessions: restarted.prepare("SELECT * FROM remote_session_store").all(),
      nonces: restarted.prepare("SELECT * FROM remote_request_nonce_store").all(),
    });
    expect(persisted).not.toContain(nextSession.sessionId);
    expect(persisted).not.toContain(nextSession.csrfToken);
    expect(persisted).not.toContain(nextFacts.proof.nonce);
    restarted.close();
  });

  it("fails closed when the token entropy source repeatedly collides", () => {
    const { connection, service } = setup();
    const challenge = service.issueChallenge({ hostId, deviceId, credentialGeneration: 1 });
    const collisionService = new RemoteRequestProofService(connection, {
      now: () => now,
      randomUUID: () => challenge.challengeId,
      resolveNegotiation: () => negotiation,
    });
    expect(() =>
      collisionService.issueChallenge({ hostId, deviceId, credentialGeneration: 1 }),
    ).toThrowError(expect.objectContaining({ category: "capacity" }));
    connection.close();
  });

  it("describes cookie-backed session rows from stored facts only", () => {
    const { connection, service, privateKey } = setup();
    expect(service.describeSession("55555555-5555-4555-8555-555555555555")).toBeUndefined();
    expect(service.describeSession("not-a-session")).toBeUndefined();
    const session = issueSession(service, privateKey);
    const facts = service.describeSession(session.sessionId);
    expect(facts).toEqual({
      hostId,
      deviceId,
      credentialGeneration: 1,
      origin,
      protocolVersion: 1,
      capabilityDigest,
      idleExpiresAt: "2026-07-29T09:15:00.000Z",
      absoluteExpiresAt: "2026-07-29T21:00:00.000Z",
    });
    expect(JSON.stringify(facts)).not.toContain(session.csrfToken);
    connection.close();
  });

  it("describeSession returns undefined for revoked device, generation drift, origin drift, inactive session, and time-expired session", () => {
    // Revoked device
    {
      const { connection, service, privateKey, setClock } = setup();
      const session = issueSession(service, privateKey);
      setClock(now + 60_000);
      connection
        .prepare("UPDATE remote_device_projection SET state = 'revoked' WHERE device_id = ?")
        .run(deviceId);
      expect(service.describeSession(session.sessionId)).toBeUndefined();
      connection.close();
    }
    // Generation drift (device credential_generation no longer matches session)
    {
      const { connection, service, privateKey, setClock } = setup();
      const session = issueSession(service, privateKey);
      setClock(now + 60_000);
      connection
        .prepare(
          "UPDATE remote_device_projection SET credential_generation = 2 WHERE device_id = ?",
        )
        .run(deviceId);
      expect(service.describeSession(session.sessionId)).toBeUndefined();
      connection.close();
    }
    // Origin drift (device origin no longer matches session origin)
    {
      const { connection, service, privateKey, setClock } = setup();
      const session = issueSession(service, privateKey);
      setClock(now + 60_000);
      connection
        .prepare(
          "UPDATE remote_device_projection SET origin = 'https://other.example.test' WHERE device_id = ?",
        )
        .run(deviceId);
      expect(service.describeSession(session.sessionId)).toBeUndefined();
      connection.close();
    }
    // Inactive (revoked) session state
    {
      const { connection, service, privateKey, setClock } = setup();
      const session = issueSession(service, privateKey);
      setClock(now + 60_000);
      const sessionDigest = createHash("sha256").update(session.sessionId, "utf8").digest("hex");
      connection
        .prepare("UPDATE remote_session_store SET state = 'revoked' WHERE session_id_digest = ?")
        .run(sessionDigest);
      expect(service.describeSession(session.sessionId)).toBeUndefined();
      connection.close();
    }
    // Idle-expired session (past idle TTL, before absolute TTL)
    {
      const { connection, service, privateKey, setClock } = setup();
      const session = issueSession(service, privateKey);
      // idleExpiresAt = now + 15min; advance past it
      setClock(now + 16 * 60 * 1_000);
      expect(service.describeSession(session.sessionId)).toBeUndefined();
      connection.close();
    }
    // Absolute-expired session (past absolute TTL)
    {
      const { connection, service, privateKey, setClock } = setup();
      const session = issueSession(service, privateKey);
      // absoluteExpiresAt = now + 12h; advance past it
      setClock(now + 12 * 60 * 60 * 1_000 + 1_000);
      expect(service.describeSession(session.sessionId)).toBeUndefined();
      connection.close();
    }
  });
});
