import { createHash, createPrivateKey, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { format } from "node:util";
import { gzipSync } from "node:zlib";
import {
  ActorId,
  AggregateId,
  GlobalSequence,
  HOST_UPDATE_REQUESTED_EVENT_NAME,
  HOST_UPDATE_STEP_EVENT_NAME,
  decodeHostUpdateManagementSnapshot,
  decodeHostUpdateStatus,
  decodeUtcTimestamp,
  decodeWorkRequestRecordInput,
  type EventActor,
  type HostUpdateRequest,
} from "@octant/contracts";
import { decodeHeadlessBuildRelease } from "@octant/contracts/app-updates";
import { DeviceId, RemoteSessionId, decodeStableHostId } from "@octant/contracts/remote-access";
import {
  authorizeHostControlAction,
  authorizePrincipalAction,
  canonicalHeadlessReleaseBytes,
} from "@octant/domain";
import {
  HEADLESS_ARTIFACT_MANIFEST_FILENAME,
  HEADLESS_ARTIFACT_SIGNATURE_FILENAME,
  HostUpdateLockError,
  HostUpdatePolicyStore,
  HostUpdateStateStore,
  claimHostUpdateContextFile,
  encodeHeadlessArtifactManifest,
  encodeHeadlessArtifactSignature,
  isPathConfinedWithin,
  readHostUpdateContextFile,
  readHostUpdatePendingFile,
  readInstallationRecord,
  resolveHostRuntimePaths,
  signHeadlessArtifactManifest,
  writeHostUpdateContextFile,
  writeHostUpdatePendingFile,
  writeHostUpdateResultFile,
  writeInstallationRecord,
  type HeadlessArtifactManifest,
} from "@octant/host-runtime";
import { Schema } from "effect";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { createAuthenticatedProductDispatch } from "./authenticatedProductRoutes";
import { createRemoteDevicePrincipal } from "./clientPrincipal";
import {
  createDesktopHostUpdateRouteHandler,
  DESKTOP_HOST_UPDATE_ROUTE,
} from "./desktopHostUpdateRoutes";
import { createHostControlRouteHandler } from "./hostControlRoutes";
import { HostAutoUpdateScheduler } from "./hostAutoUpdateScheduler";
import { HostDrain } from "./hostDrain";
import {
  launchOutOfServiceUpgrade,
  resolveHostUpdateEnvironment,
  type LaunchOutOfServiceUpgradeInput,
  type LaunchOutOfServiceUpgradeResult,
} from "./hostUpdateRunner";
import { HostUpdateService } from "./hostUpdateService";
import { Journal } from "./persistence/journal";
import { MIGRATIONS, applyMigrations } from "./persistence/migrations";
import { createPhase1RuntimeRegistries } from "./persistence/runtimeRegistry";
import { openSqlite, type SqliteConnection } from "./persistence/sqlitePort";
import { createRemoteRoutePolicy } from "./remoteRoutePolicy";
import { createHeadlessBuilds } from "./shield/headlessBuilds";
import { WindowAuthorityStore } from "./windowAuthorityStore";
import { WorkRequestEventStore } from "./folder/workRequestEventStore";
import { WorkRequestProjection } from "./folder/workRequestProjection";
import { WorkRequestService } from "./folder/workRequestService";

const decodeAggregateId = Schema.decodeUnknownSync(AggregateId);
const TARGET =
  process.platform === "darwin"
    ? "darwin-arm64"
    : process.arch === "arm64"
      ? "linux-arm64"
      : "linux-x64";
const PLATFORM = process.platform === "darwin" ? "darwin" : "linux";
const ARCH = process.platform === "darwin" ? "arm64" : process.arch === "arm64" ? "arm64" : "x64";
const BRIDGE_SECRET = "desktop-bridge-secret-for-update-tests-123456";
const WINDOW_ID = "70000000-0000-4000-8000-000000000010";
const CAPABILITY = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnop0";
const NOW_MS = new Date("2026-11-28T14:00:00.000Z").getTime();

const tempDirs: string[] = [];
const connections: SqliteConnection[] = [];

afterEach(() => {
  for (const conn of connections.splice(0)) conn.close();
  for (const dir of tempDirs.splice(0)) rmSync(dir, { force: true, recursive: true });
});

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function createJournalFixture(
  dir = makeTempDir("octant-host-update-db-"),
  clock = () => new Date(NOW_MS).toISOString(),
) {
  const connection = openSqlite(join(dir, "octant.sqlite3"));
  connections.push(connection);
  applyMigrations(connection, MIGRATIONS, clock);
  const registries = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    projections: registries.projections,
    registry: registries.events,
    clock,
  });
  return { dir, connection, journal };
}

function makeKeyPair() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return {
    publicKeyBase64: publicKey.export({ format: "der", type: "spki" }).toString("base64"),
    privateKeyBase64: privateKey.export({ format: "der", type: "pkcs8" }).toString("base64"),
  };
}

function asFetch(
  handler: (input: string | URL | Request, init?: RequestInit) => Promise<Response>,
): typeof globalThis.fetch {
  return Object.assign(handler, {
    preconnect: () => undefined,
  }) as typeof globalThis.fetch;
}

function createTarballBytes(artifactRoot: string, archivePrefix: string): Buffer {
  const files = [
    "bin/octant",
    "lib/native/better_sqlite3.node",
    "lib/runtime/bun",
    "lib/server/main.mjs",
    HEADLESS_ARTIFACT_MANIFEST_FILENAME,
    HEADLESS_ARTIFACT_SIGNATURE_FILENAME,
    "share/NOTICES.txt",
    "share/migrations.json",
    "share/service/octant.service.template",
    "share/web/index.html",
  ];
  const blocks: Buffer[] = [];
  for (const rel of files) {
    const full = join(artifactRoot, rel);
    const contents = readFileSync(full);
    const header = Buffer.alloc(512);
    const name = `${archivePrefix}/${rel}`;
    header.write(name, 0, 100, "utf8");
    header.write(`${(0o755).toString(8).padStart(7, "0")}\0`, 100, 8, "utf8");
    header.write("0000000\0", 108, 8, "utf8");
    header.write("0000000\0", 116, 8, "utf8");
    header.write(`${contents.byteLength.toString(8).padStart(11, "0")}\0`, 124, 12, "utf8");
    header.write("00000000000\0", 136, 12, "utf8");
    header.fill(" ", 148, 156);
    header.write("0", 156, 1, "utf8");
    header.write("ustar", 257, 5, "utf8");
    header.write("00", 263, 2, "utf8");
    let checksum = 0;
    for (const byte of header) checksum += byte;
    header.write(`${checksum.toString(8).padStart(6, "0")}\0 `, 148, 8, "utf8");
    blocks.push(header, contents);
    const rem = contents.byteLength % 512;
    if (rem !== 0) blocks.push(Buffer.alloc(512 - rem));
  }
  blocks.push(Buffer.alloc(1_024));
  return gzipSync(Buffer.concat(blocks));
}

function buildSignedHeadlessFixture(options: {
  readonly version: string;
  readonly storeVersion: number;
  readonly ring: "stable" | "candidate";
  readonly privateKeyBase64: string;
}) {
  const dir = makeTempDir("octant-signed-headless-");
  const prefix = `octant-${options.version}-${TARGET}`;
  const root = join(dir, prefix);
  const components: ReadonlyArray<readonly [string, string, string]> = [
    ["server", "lib/server/main.mjs", `server-${options.version}`],
    ["cli", "bin/octant", `#!/bin/sh\necho ${options.version}\n`],
    ["web-assets", "share/web/index.html", "<html></html>"],
    ["native-module", "lib/native/better_sqlite3.node", "native-bytes"],
    ["migrations", "share/migrations.json", `{"storeVersion":${options.storeVersion}}`],
    ["notices", "share/NOTICES.txt", "notices"],
    ["service-template", "share/service/octant.service.template", "[Unit]"],
    ["runtime", "lib/runtime/bun", "bun-bytes"],
  ];
  for (const [, path, body] of components) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), body);
  }
  const manifest: HeadlessArtifactManifest = {
    schemaVersion: 1,
    product: "octant",
    artifactVersion: options.version,
    target: { platform: PLATFORM, arch: ARCH },
    wireVersion: "1",
    storeVersion: options.storeVersion,
    components: components.map(([role, path, body]) => ({
      role: role as HeadlessArtifactManifest["components"][number]["role"],
      path,
      sha256: createHash("sha256").update(body).digest("hex"),
      byteLength: Buffer.byteLength(body),
      ...(role === "server" || role === "cli" || role === "web-assets"
        ? { version: options.version }
        : {}),
    })),
  };
  const manifestText = encodeHeadlessArtifactManifest(manifest);
  writeFileSync(join(root, HEADLESS_ARTIFACT_MANIFEST_FILENAME), manifestText);
  const sig = signHeadlessArtifactManifest(manifest, options.ring, options.privateKeyBase64);
  writeFileSync(
    join(root, HEADLESS_ARTIFACT_SIGNATURE_FILENAME),
    encodeHeadlessArtifactSignature(sig),
  );
  const tarBytes = createTarballBytes(root, prefix);
  const tarSha256 = createHash("sha256").update(tarBytes).digest("hex");
  const artifactUrl = `https://updates.octant.example/artifacts/${prefix}.tar.gz`;
  const feedRelease = decodeHeadlessBuildRelease({
    product: "octant",
    version: options.version,
    target: TARGET,
    ring: options.ring,
    url: artifactUrl,
    sha256: tarSha256,
    releasedAt: "2026-11-28T12:00:00.000Z",
  });
  const privateKey = createPrivateKey({
    key: Buffer.from(options.privateKeyBase64, "base64"),
    format: "der",
    type: "pkcs8",
  });
  const feedSignature = sign(null, canonicalHeadlessReleaseBytes(feedRelease), privateKey).toString(
    "base64",
  );
  const feedDocument = {
    schemaVersion: 1,
    release: feedRelease,
    signature: feedSignature,
  };
  return { root, tarBytes, tarSha256, artifactUrl, feedDocument };
}

function readJournalEvents(connection: SqliteConnection, eventName: string) {
  return connection
    .prepare(
      "SELECT payload_json AS payload, actor_kind AS actor FROM event_journal WHERE event_name = ? ORDER BY global_sequence",
    )
    .all(eventName) as ReadonlyArray<{ readonly payload: string; readonly actor: string }>;
}

const makePrincipal = (options: {
  readonly suffix: string;
  readonly admittedBy: "host-person" | "hub-roster";
  readonly accessLevel?: "read-only" | "approve-and-steer";
}) =>
  createRemoteDevicePrincipal({
    hostId: decodeStableHostId("11111111-1111-4111-8111-111111111111"),
    deviceId: Schema.decodeUnknownSync(DeviceId)(
      `10000000-0000-4000-8000-00000000000${options.suffix}`,
    ),
    sessionId: Schema.decodeUnknownSync(RemoteSessionId)(randomUUID()),
    credentialGeneration: 1,
    origin: "https://octant.example:8443",
    protocolVersion: 1,
    capabilityDigest: options.suffix.repeat(64).slice(0, 64),
    admittedBy: options.admittedBy,
    ...(options.accessLevel !== undefined ? { accessLevel: options.accessLevel } : {}),
  });

describe("host.service.update policy and /api/host-control/update authorization", () => {
  it("allows only local windows and person-paired Full devices, refusing restricted, hub-introduced, agent, and peer callers", async () => {
    expect(
      authorizeHostControlAction({ principalKind: "local-window", operation: "update" }),
    ).toEqual({ kind: "allow" });
    expect(
      authorizeHostControlAction({ principalKind: "person-paired-device", operation: "update" }),
    ).toEqual({ kind: "allow" });
    expect(
      authorizeHostControlAction({ principalKind: "remote-device", operation: "update" }),
    ).toEqual({ kind: "deny", reason: "local-host-required" });
    expect(
      authorizePrincipalAction({
        principalKind: "person-paired-device",
        action: "host.service.update",
        accessLevel: "read-only",
      }),
    ).toEqual({ kind: "deny", reason: "local-host-required" });
    expect(
      authorizePrincipalAction({
        principalKind: "person-paired-device",
        action: "host.service.update",
        accessLevel: "approve-and-steer",
      }),
    ).toEqual({ kind: "deny", reason: "local-host-required" });

    // Route forwarding policy allows POST /api/host-control/update on the authenticated surface,
    // and dispatch + hostControlRoutes refuse every non-Full-person principal.
    const routePolicy = createRemoteRoutePolicy({ origin: "https://octant.example:8443" });
    expect(
      routePolicy.inspect(
        new Request("https://octant.example:8443/api/host-control/update", {
          method: "POST",
          headers: {
            host: "octant.example:8443",
            origin: "https://octant.example:8443",
            "sec-fetch-site": "same-origin",
            "content-type": "application/json",
          },
        }),
      ),
    ).toMatchObject({ kind: "allow", surface: "authenticated-product" });

    const windowAuthorityStore = new WindowAuthorityStore();
    windowAuthorityStore.register({
      windowId: WINDOW_ID as never,
      capability: CAPABILITY,
      now: NOW_MS,
    });
    const handleUpdate = vi.fn(async () => ({
      hostKind: "headless" as const,
      state: "idle" as const,
      fromVersion: "0.1.0",
    }));
    const hostControlHandler = createHostControlRouteHandler({
      windowAuthorityStore,
      diagnostics: () => undefined,
      hostUpdate: { handle: handleUpdate },
      now: () => NOW_MS,
    });
    const dispatch = createAuthenticatedProductDispatch({
      dispatch: (request) => hostControlHandler(request),
    });
    const body = JSON.stringify({ action: "status" });
    const makeRemoteRequest = () =>
      new Request("https://octant.example:8443/api/host-control/update", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
      });

    // Person-paired Full device is admitted.
    const fullResponse = await dispatch({
      request: makeRemoteRequest(),
      principal: makePrincipal({ suffix: "1", admittedBy: "host-person" }),
    });
    expect(fullResponse?.status).toBe(200);
    expect(handleUpdate).toHaveBeenCalledTimes(1);

    // Lower access level, hub-introduced device, and unproved pairings are all refused 403.
    for (const principal of [
      makePrincipal({ suffix: "2", admittedBy: "host-person", accessLevel: "read-only" }),
      makePrincipal({ suffix: "3", admittedBy: "host-person", accessLevel: "approve-and-steer" }),
      makePrincipal({ suffix: "4", admittedBy: "hub-roster" }),
    ]) {
      const denied = await dispatch({ request: makeRemoteRequest(), principal });
      expect(denied?.status).toBe(403);
    }

    // Disallowed payload fields (URL, path, version choice, arguments) are rejected with 400.
    const badPayload = await hostControlHandler(
      new Request("http://127.0.0.1:3100/api/host-control/update", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": CAPABILITY,
        },
        body: JSON.stringify({
          action: "start",
          requestId: randomUUID(),
          expectedCurrentVersion: "0.1.0",
          drain: { kind: "stop-now" },
          url: "https://evil.example/octant.tar.gz",
        }),
      }),
    );
    expect(badPayload?.status).toBe(400);
  });
});

describe("HostUpdateService standalone headless lifecycle", () => {
  it("verifies a signed newer fixture, drains, launches out-of-service upgrade, and journals the atomic result file at next start", async () => {
    const keys = makeKeyPair();
    const fixture = buildSignedHeadlessFixture({
      version: "0.2.0",
      storeVersion: 2,
      ring: "stable",
      privateKeyBase64: keys.privateKeyBase64,
    });
    const { dir, connection, journal } = createJournalFixture();
    const stateDirectory = join(dir, "state");
    const installRoot = join(stateDirectory, "install");
    const resultPath = join(stateDirectory, "host-update-result.json");
    const pendingPath = join(stateDirectory, "host-update-pending.json");
    const drain = new HostDrain({ now: () => NOW_MS });
    const builds = createHeadlessBuilds({
      folder: join(dir, "headless-builds"),
      trustedKeys: {
        stable: [keys.publicKeyBase64],
        candidate: [keys.publicKeyBase64],
        preview: [],
      },
      feed: {
        baseUrl: "https://updates.octant.example",
        ring: () => "stable",
        fetch: asFetch(async (input) => {
          const url = String(input);
          if (url === fixture.artifactUrl) {
            return new Response(new Uint8Array(fixture.tarBytes), { status: 200 });
          }
          if (url.endsWith(".json")) {
            return new Response(JSON.stringify(fixture.feedDocument), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          return new Response("not found", { status: 404 });
        }),
      },
    });

    const launchedSpecs: Array<{
      readonly installRoot: string;
      readonly updateContextPath: string;
    }> = [];
    const service = new HostUpdateService({
      hostKind: "headless",
      currentVersion: () => "0.1.0",
      currentRing: () => "stable",
      platform: PLATFORM,
      arch: ARCH,
      uid: 501,
      stateDirectory,
      installRoot,
      resultPath,
      pendingPath,
      builds,
      drain,
      connection,
      journal,
      clock: () => "2026-11-28T14:00:00.000Z",
      uuid: randomUUID,
      sleep: async () => undefined,
      readInstalledStoreVersion: async () => 1,
      resolveInstall: async () => ({
        installRoot,
        owner: "self-managed",
        origin: "installer-script",
        desktopConflict: false,
      }),
      launchUpgrade: async (input) => {
        launchedSpecs.push({
          installRoot: input.installRoot,
          updateContextPath: input.updateContextPath,
        });
        return { status: "launched" };
      },
    });

    const requestId = decodeAggregateId(randomUUID());
    const remoteActor: EventActor = {
      kind: "remote-device",
      actorId: "00000000-0000-4000-8000-000000000099" as never,
      deviceId: "10000000-0000-4000-8000-000000000099" as never,
    };

    let status = await service.handle(
      { action: "prepare", requestId, expectedCurrentVersion: "0.1.0" },
      remoteActor,
    );
    for (let i = 0; i < 40 && status.state === "preparing"; i += 1) {
      await new Promise((done) => setTimeout(done, 25));
      status = await service.handle({ action: "status", requestId }, remoteActor);
    }
    expect(status.state).toBe("update-available");
    expect(status.toVersion).toBe("0.2.0");
    expect(status.storeMigration).toBe(true);

    // Start is idempotent by requestId; a second different requestId is refused while active.
    const started = await service.handle(
      {
        action: "start",
        requestId,
        expectedCurrentVersion: "0.1.0",
        drain: { kind: "wait", minutes: 5 },
      },
      remoteActor,
    );
    expect(started.state).toBe("running");

    const idempotentRepeat = await service.handle(
      {
        action: "start",
        requestId,
        expectedCurrentVersion: "0.1.0",
        drain: { kind: "wait", minutes: 5 },
      },
      remoteActor,
    );
    expect(idempotentRepeat.requestId).toBe(requestId);

    const competing = await service.handle(
      {
        action: "start",
        requestId: decodeAggregateId(randomUUID()),
        expectedCurrentVersion: "0.1.0",
        drain: { kind: "stop-now" },
      },
      remoteActor,
    );
    expect(competing.state).toBe("refused");
    expect(competing.failureReason).toBe("already-updating");

    // Wait for background unpack + launch to complete.
    for (let i = 0; i < 40 && launchedSpecs.length === 0; i += 1) {
      await new Promise((done) => setTimeout(done, 25));
    }
    expect(launchedSpecs).toHaveLength(1);
    service.dispose();

    const requestedEvents = readJournalEvents(connection, HOST_UPDATE_REQUESTED_EVENT_NAME);
    expect(requestedEvents).toHaveLength(1);
    expect(requestedEvents[0]?.payload).not.toContain("https://");

    // Simulate the out-of-service runner writing the atomic result file and the upgraded host starting next.
    await writeHostUpdateResultFile(resultPath, {
      schemaVersion: 1,
      requestId,
      actor: remoteActor,
      hostKind: "headless",
      fromVersion: "0.1.0",
      toVersion: "0.2.0",
      ring: "stable",
      drain: { kind: "wait", minutes: 5 },
      storeMigration: true,
      outcome: "updated",
      step: "health-check",
      completedAt: decodeUtcTimestamp("2026-11-28T14:01:00.000Z"),
    });

    const restartedService = new HostUpdateService({
      hostKind: "headless",
      currentVersion: () => "0.2.0",
      currentRing: () => "stable",
      platform: PLATFORM,
      arch: ARCH,
      uid: 501,
      stateDirectory,
      installRoot,
      resultPath,
      pendingPath,
      builds,
      drain: new HostDrain({ now: () => NOW_MS }),
      connection,
      journal,
      clock: () => "2026-11-28T14:01:05.000Z",
      uuid: randomUUID,
    });
    await restartedService.reconcileStartupResult();
    const afterStatus = await restartedService.handle({ action: "status", requestId });
    expect(afterStatus.state).toBe("updated");
    expect(afterStatus.toVersion).toBe("0.2.0");

    const stepEvents = readJournalEvents(connection, HOST_UPDATE_STEP_EVENT_NAME);
    expect(stepEvents).toHaveLength(1);
    const firstStepPayload = stepEvents[0]?.payload;
    expect(firstStepPayload).toBeDefined();
    expect(JSON.parse(firstStepPayload ?? "{}")).toMatchObject({
      requestId,
      fromVersion: "0.1.0",
      toVersion: "0.2.0",
      outcome: "succeeded",
      step: "health-check",
    });
    restartedService.dispose();
  });

  it("refuses bad signature and digest mismatch without launching an upgrade", async () => {
    const trustedKeys = makeKeyPair();
    const untrustedKeys = makeKeyPair();
    const badSigFixture = buildSignedHeadlessFixture({
      version: "0.2.0",
      storeVersion: 1,
      ring: "stable",
      privateKeyBase64: untrustedKeys.privateKeyBase64,
    });
    const goodSigFixture = buildSignedHeadlessFixture({
      version: "0.2.0",
      storeVersion: 1,
      ring: "stable",
      privateKeyBase64: trustedKeys.privateKeyBase64,
    });

    const runPrepare = async (fetchImpl: typeof globalThis.fetch) => {
      const { dir, connection, journal } = createJournalFixture();
      const stateDirectory = join(dir, "state");
      const builds = createHeadlessBuilds({
        folder: join(dir, "builds"),
        trustedKeys: { stable: [trustedKeys.publicKeyBase64], candidate: [], preview: [] },
        feed: { baseUrl: "https://updates.octant.example", ring: () => "stable", fetch: fetchImpl },
      });
      const service = new HostUpdateService({
        hostKind: "headless",
        currentVersion: () => "0.1.0",
        currentRing: () => "stable",
        platform: PLATFORM,
        arch: ARCH,
        uid: 501,
        stateDirectory,
        installRoot: join(stateDirectory, "install"),
        resultPath: join(stateDirectory, "host-update-result.json"),
        pendingPath: join(stateDirectory, "host-update-pending.json"),
        builds,
        drain: new HostDrain({ now: () => NOW_MS }),
        connection,
        journal,
        clock: () => "2026-11-28T14:00:00.000Z",
        uuid: randomUUID,
        resolveInstall: async () => ({
          installRoot: join(stateDirectory, "install"),
          owner: "self-managed",
          origin: "installer-script",
          desktopConflict: false,
        }),
      });
      const requestId = decodeAggregateId(randomUUID());
      let status = await service.handle({
        action: "prepare",
        requestId,
        expectedCurrentVersion: "0.1.0",
      });
      for (let i = 0; i < 40 && status.state === "preparing"; i += 1) {
        await new Promise((done) => setTimeout(done, 25));
        status = await service.handle({ action: "status", requestId });
      }
      service.dispose();
      return status;
    };

    const badSigStatus = await runPrepare(
      asFetch(
        async () =>
          new Response(JSON.stringify(badSigFixture.feedDocument), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
      ),
    );
    expect(badSigStatus.state).toBe("refused");
    expect(badSigStatus.failureReason).toBe("untrusted-signature");

    const digestMismatchStatus = await runPrepare(
      asFetch(async (input) => {
        const url = String(input);
        if (url === goodSigFixture.artifactUrl) {
          return new Response(new Uint8Array(Buffer.from("corrupted-tarball")), { status: 200 });
        }
        return new Response(JSON.stringify(goodSigFixture.feedDocument), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }),
    );
    expect(digestMismatchStatus.state).toBe("refused");
    expect(digestMismatchStatus.failureReason).toBe("digest-mismatch");
  });

  it("lifts drain and stays on the old version when runner launch fails or the pin changes while waiting", async () => {
    const keys = makeKeyPair();
    const fixture = buildSignedHeadlessFixture({
      version: "0.2.0",
      storeVersion: 1,
      ring: "stable",
      privateKeyBase64: keys.privateKeyBase64,
    });
    const { dir, connection, journal } = createJournalFixture();
    const stateDirectory = join(dir, "state");
    const buildsFolder = join(dir, "builds");
    mkdirSync(buildsFolder, { recursive: true });
    writeFileSync(join(buildsFolder, `octant-0.2.0-${TARGET}.tar.gz`), fixture.tarBytes);
    const drain = new HostDrain({ now: () => NOW_MS });
    const policyStore = new HostUpdatePolicyStore({ path: join(dir, "policy.json") });
    const launchUpgrade = vi.fn(async () => ({ status: "failed" as const }));
    const turn = { mode: "work", threadId: "busy" };
    const builds = createHeadlessBuilds({
      folder: buildsFolder,
      trustedKeys: { stable: [keys.publicKeyBase64], candidate: [], preview: [] },
    });
    const service = new HostUpdateService({
      hostKind: "headless",
      currentVersion: () => "0.1.0",
      currentRing: () => "stable",
      platform: PLATFORM,
      arch: ARCH,
      uid: 501,
      stateDirectory,
      installRoot: join(stateDirectory, "install"),
      resultPath: join(stateDirectory, "host-update-result.json"),
      pendingPath: join(stateDirectory, "host-update-pending.json"),
      builds,
      drain,
      connection,
      journal,
      clock: () => "2026-11-28T14:00:00.000Z",
      uuid: randomUUID,
      readInstalledStoreVersion: async () => 1,
      resolveInstall: async () => ({
        installRoot: join(stateDirectory, "install"),
        owner: "self-managed",
        origin: "installer-script",
        desktopConflict: false,
      }),
      launchUpgrade,
      policyStore,
      sleep: async () => {
        await policyStore.update({ mode: "pinned", pinnedVersion: "0.1.0" });
        drain.turnEnded(turn);
      },
    });

    const requestId = decodeAggregateId(randomUUID());
    await service.handle({ action: "prepare", requestId, expectedCurrentVersion: "0.1.0" });
    await service.handle({
      action: "start",
      requestId,
      expectedCurrentVersion: "0.1.0",
      drain: { kind: "stop-now" },
    });

    let status = await service.handle({ action: "status", requestId });
    for (let i = 0; i < 40 && status.state === "running"; i += 1) {
      await new Promise((done) => setTimeout(done, 25));
      status = await service.handle({ action: "status", requestId });
    }
    expect(status.state).toBe("failed");
    expect(status.failureReason).toBe("runner-launch-failed");
    expect(drain.status()).toEqual({ state: "not-draining" });
    await policyStore.update({ mode: "pinned", pinnedVersion: "0.2.0" });
    drain.turnStarted(turn);
    const next = decodeAggregateId(randomUUID());
    status = await service.handle({
      action: "start",
      requestId: next,
      expectedCurrentVersion: "0.1.0",
      targetVersion: "0.2.0",
      drain: { kind: "wait", minutes: 1 },
    });
    expect(status.state).toBe("running");
    for (let i = 0; i < 40 && status.state === "running"; i += 1) {
      await new Promise((done) => setTimeout(done, 25));
      status = await service.handle({ action: "status", requestId: next });
    }
    expect(status).toMatchObject({ state: "failed", failureReason: "pinned" });
    expect(drain.status()).toEqual({ state: "not-draining" });
    expect(launchUpgrade).toHaveBeenCalledOnce();
    service.dispose();
  });

  it("spawns systemd-run on Linux and a one-shot launchd job on macOS without --self-built", async () => {
    const root = makeTempDir("octant-runner-launch-");
    const installRoot = join(root, "install");
    const stateDirectory = join(root, "state");
    mkdirSync(join(installRoot, "current", "bin"), { recursive: true });
    writeFileSync(join(installRoot, "current", "bin", "octant"), "#!/bin/sh\n");
    const contextPath = join(stateDirectory, "host-update", "ctx.json");
    mkdirSync(dirname(contextPath), { recursive: true });
    writeFileSync(contextPath, "{}");

    const calls: Array<{ readonly command: string; readonly args: readonly string[] }> = [];
    const runner = {
      run: async (command: string, args: readonly string[]) => {
        calls.push({ command, args });
        return { stdout: "", stderr: "" };
      },
    };

    const linuxResult = await launchOutOfServiceUpgrade({
      platform: "linux",
      uid: 1000,
      requestId: "12345678-1234-4123-8123-1234567890ab",
      installRoot,
      stateDirectory,
      artifactRoot: join(root, "unpacked"),
      updateContextPath: contextPath,
      environment: { OCTANT_DATA_DIR: "/data", SECRET_TOKEN: "must-not-pass" },
      runner,
    });
    expect(linuxResult.status).toBe("launched");
    expect(calls[0]?.command).toBe("/usr/bin/systemd-run");
    expect(calls[0]?.args).toContain("--user");
    expect(calls[0]?.args).toContain("--setenv=OCTANT_DATA_DIR=/data");
    expect(calls[0]?.args.join(" ")).not.toContain("SECRET_TOKEN");
    expect(calls[0]?.args).not.toContain("--self-built");

    const darwinResult = await launchOutOfServiceUpgrade({
      platform: "darwin",
      uid: 501,
      requestId: "12345678-1234-4123-8123-1234567890ab",
      installRoot,
      stateDirectory,
      artifactRoot: join(root, "unpacked"),
      updateContextPath: contextPath,
      environment: { OCTANT_DATA_DIR: "/data" },
      runner,
    });
    expect(darwinResult.status).toBe("launched");
    expect(calls[1]?.command).toBe("/bin/launchctl");
    expect(calls[1]?.args[0]).toBe("bootstrap");
    expect(calls[1]?.args[1]).toBe("gui/501");
    const plistPath = calls[1]?.args[2];
    expect(plistPath).toBeDefined();
    const plist = readFileSync(plistPath ?? "", "utf8");
    expect(plist).toContain("AbandonProcessGroup");
    expect(plist).not.toContain("--self-built");
  });

  it("preserves default Linux XDG paths without OCTANT_DATA_DIR so the upgrade runner resolves the same state directory", async () => {
    const hostPaths = resolveHostRuntimePaths(
      {
        env: {},
        platform: "linux",
        home: "/home/deploy",
        temporaryDirectory: "/tmp",
        uid: 1000,
      },
      { createDataDirectory: false },
    );
    const installRoot = join(hostPaths.stateDirectory, "install");
    const runnerEnv = resolveHostUpdateEnvironment({
      platform: "linux",
      dataDirectory: hostPaths.dataDirectory,
      stateDirectory: hostPaths.stateDirectory,
      installRoot,
      env: {},
    });
    expect(runnerEnv.OCTANT_DATA_DIR).toBeUndefined();
    expect(runnerEnv.XDG_DATA_HOME).toBe("/home/deploy/.local/share");
    expect(runnerEnv.XDG_STATE_HOME).toBe("/home/deploy/.local/state");

    // main.ts writes process.env.OCTANT_DATA_DIR = paths.dataDirectory after
    // resolving paths even on default Linux XDG hosts; the runner must still
    // emit XDG_* rather than OCTANT_DATA_DIR so stateDirectory stays aligned.
    const postBootEnv = resolveHostUpdateEnvironment({
      platform: "linux",
      dataDirectory: hostPaths.dataDirectory,
      stateDirectory: hostPaths.stateDirectory,
      installRoot,
      env: {
        OCTANT_DATA_DIR: hostPaths.dataDirectory,
        XDG_CONFIG_HOME: "/home/deploy/.config",
      },
    });
    expect(postBootEnv.OCTANT_DATA_DIR).toBeUndefined();
    expect(postBootEnv.XDG_DATA_HOME).toBe("/home/deploy/.local/share");
    expect(postBootEnv.XDG_STATE_HOME).toBe("/home/deploy/.local/state");
    expect(postBootEnv.XDG_CONFIG_HOME).toBe("/home/deploy/.config");
    const postBootRunnerPaths = resolveHostRuntimePaths(
      {
        env: postBootEnv,
        platform: "linux",
        home: "/home/deploy",
        temporaryDirectory: "/tmp",
        uid: 1000,
      },
      { createDataDirectory: false },
    );
    expect(postBootRunnerPaths.stateDirectory).toBe(hostPaths.stateDirectory);
    expect(postBootRunnerPaths.configDirectory).toBe(hostPaths.configDirectory);

    const runnerPaths = resolveHostRuntimePaths(
      {
        env: runnerEnv,
        platform: "linux",
        home: "/home/deploy",
        temporaryDirectory: "/tmp",
        uid: 1000,
      },
      { createDataDirectory: false },
    );
    expect(runnerPaths.dataDirectory).toBe(hostPaths.dataDirectory);
    expect(runnerPaths.stateDirectory).toBe(hostPaths.stateDirectory);
    const contextPath = join(hostPaths.stateDirectory, "host-update", "req-1", "context.json");
    expect(isPathConfinedWithin(runnerPaths.stateDirectory, contextPath)).toBe(true);

    // Explicit OCTANT_DATA_DIR still forwards OCTANT_DATA_DIR cleanly.
    const explicitHostPaths = resolveHostRuntimePaths(
      {
        env: { OCTANT_DATA_DIR: "/srv/octant" },
        platform: "linux",
        home: "/home/deploy",
        temporaryDirectory: "/tmp",
        uid: 1000,
      },
      { createDataDirectory: false },
    );
    const explicitEnv = resolveHostUpdateEnvironment({
      platform: "linux",
      dataDirectory: explicitHostPaths.dataDirectory,
      stateDirectory: explicitHostPaths.stateDirectory,
      installRoot: join(explicitHostPaths.stateDirectory, "install"),
      env: { OCTANT_DATA_DIR: "/srv/octant" },
    });
    expect(explicitEnv.OCTANT_DATA_DIR).toBe(explicitHostPaths.dataDirectory);
    expect(explicitEnv.XDG_STATE_HOME).toBeUndefined();
  });

  it("reserves headless starts before async verification, refusing concurrent different request IDs and coalescing identical request IDs", async () => {
    const keys = makeKeyPair();
    const fixture = buildSignedHeadlessFixture({
      version: "0.2.0",
      storeVersion: 1,
      ring: "stable",
      privateKeyBase64: keys.privateKeyBase64,
    });
    const { dir, connection, journal } = createJournalFixture();
    const stateDirectory = join(dir, "state");
    const buildsFolder = join(dir, "builds");
    mkdirSync(buildsFolder, { recursive: true });
    writeFileSync(join(buildsFolder, `octant-0.2.0-${TARGET}.tar.gz`), fixture.tarBytes);

    const realBuilds = createHeadlessBuilds({
      folder: buildsFolder,
      trustedKeys: { stable: [keys.publicKeyBase64], candidate: [], preview: [] },
    });
    const checking = Promise.withResolvers<void>();
    const checkGate = Promise.withResolvers<void>();
    let checkCalls = 0;
    const gatedBuilds = {
      ...realBuilds,
      check: async (path: string, target: typeof TARGET) => {
        checkCalls += 1;
        checking.resolve();
        await checkGate.promise;
        return realBuilds.check(path, target);
      },
    };
    const launched: string[] = [];
    const service = new HostUpdateService({
      hostKind: "headless",
      currentVersion: () => "0.1.0",
      currentRing: () => "stable",
      platform: PLATFORM,
      arch: ARCH,
      uid: 501,
      stateDirectory,
      installRoot: join(stateDirectory, "install"),
      resultPath: join(stateDirectory, "host-update-result.json"),
      pendingPath: join(stateDirectory, "host-update-pending.json"),
      builds: gatedBuilds,
      drain: new HostDrain({ now: () => NOW_MS }),
      connection,
      journal,
      clock: () => "2026-11-28T14:00:00.000Z",
      uuid: randomUUID,
      sleep: async () => undefined,
      readInstalledStoreVersion: async () => 1,
      resolveInstall: async () => ({
        installRoot: join(stateDirectory, "install"),
        owner: "self-managed",
        origin: "installer-script",
        desktopConflict: false,
      }),
      launchUpgrade: async (input) => {
        launched.push(input.requestId);
        return { status: "launched" };
      },
    });

    const firstId = decodeAggregateId(randomUUID());
    const competingId = decodeAggregateId(randomUUID());
    const startFirst = service.handle({
      action: "start",
      requestId: firstId,
      expectedCurrentVersion: "0.1.0",
      drain: { kind: "stop-now" },
    });
    // Every request reads the result file first. Wait until the first request owns verification.
    await checking.promise;
    const startSameId = service.handle({
      action: "start",
      requestId: firstId,
      expectedCurrentVersion: "0.1.0",
      drain: { kind: "stop-now" },
    });
    const startCompeting = service.handle({
      action: "start",
      requestId: competingId,
      expectedCurrentVersion: "0.1.0",
      drain: { kind: "stop-now" },
    });

    // Competing different request ID is immediately refused while verification is still awaiting.
    const competingResult = await startCompeting;
    expect(competingResult.state).toBe("refused");
    expect(competingResult.failureReason).toBe("already-updating");

    checkGate.resolve();
    const [firstResult, sameIdResult] = await Promise.all([startFirst, startSameId]);
    expect(firstResult.state).toBe("running");
    expect(sameIdResult).toEqual(firstResult);
    expect(checkCalls).toBe(1);

    for (let i = 0; i < 40 && launched.length === 0; i += 1) {
      await new Promise((done) => setTimeout(done, 25));
    }
    expect(launched).toEqual([String(firstId)]);
    expect(readJournalEvents(connection, HOST_UPDATE_REQUESTED_EVENT_NAME)).toHaveLength(1);
    service.dispose();
  });

  it("coordinates remote desktop app updates over loopback /api/desktop/host-update with bridge-secret auth", async () => {
    const { dir, connection, journal } = createJournalFixture();
    const stateDirectory = join(dir, "state");
    const service = new HostUpdateService({
      hostKind: "desktop",
      currentVersion: () => "0.1.0",
      currentRing: () => "stable",
      platform: PLATFORM,
      arch: ARCH,
      uid: 501,
      stateDirectory,
      installRoot: join(stateDirectory, "install"),
      resultPath: join(stateDirectory, "host-update-result.json"),
      pendingPath: join(stateDirectory, "host-update-pending.json"),
      drain: new HostDrain({ now: () => NOW_MS }),
      connection,
      journal,
      clock: () => "2026-11-28T14:00:00.000Z",
      uuid: randomUUID,
    });
    const desktopRoute = createDesktopHostUpdateRouteHandler({
      desktopBridgeSecret: BRIDGE_SECRET,
      readPending: () => service.readDesktopPending(),
      reportUpdate: (report) => service.reportDesktopUpdate(report),
    });

    // Unauthenticated loopback call is refused 401.
    const unauth = await desktopRoute(
      new Request(`http://127.0.0.1:3100${DESKTOP_HOST_UPDATE_ROUTE}`, { method: "GET" }),
    );
    expect(unauth?.status).toBe(401);

    const requestId = decodeAggregateId(randomUUID());
    const prepared = await service.handle({
      action: "prepare",
      requestId,
      expectedCurrentVersion: "0.1.0",
    });
    expect(prepared.state).toBe("preparing");

    const pendingRes = await desktopRoute(
      new Request(`http://127.0.0.1:3100${DESKTOP_HOST_UPDATE_ROUTE}`, {
        method: "GET",
        headers: { "x-octant-desktop-secret": BRIDGE_SECRET },
      }),
    );
    expect(pendingRes?.status).toBe(200);
    expect(await pendingRes?.json()).toEqual({
      pending: { requestId, action: "prepare", expectedCurrentVersion: "0.1.0" },
    });

    await desktopRoute(
      new Request(`http://127.0.0.1:3100${DESKTOP_HOST_UPDATE_ROUTE}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-desktop-secret": BRIDGE_SECRET,
        },
        body: JSON.stringify({
          requestId,
          state: "update-available",
          fromVersion: "0.1.0",
          toVersion: "0.2.0",
          ring: "stable",
          step: "prepare",
        }),
      }),
    );
    const available = decodeHostUpdateStatus(await service.handle({ action: "status", requestId }));
    expect(available.state).toBe("update-available");
    expect(available.toVersion).toBe("0.2.0");

    await service.handle({
      action: "start",
      requestId,
      expectedCurrentVersion: "0.1.0",
      drain: { kind: "wait", minutes: 10 },
    });

    // Desktop main reports waiting-for-work while active turns are running, then installing.
    await desktopRoute(
      new Request(`http://127.0.0.1:3100${DESKTOP_HOST_UPDATE_ROUTE}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-desktop-secret": BRIDGE_SECRET,
        },
        body: JSON.stringify({
          requestId,
          state: "waiting-for-work",
          fromVersion: "0.1.0",
          toVersion: "0.2.0",
          ring: "stable",
          step: "install",
          activeAgentCount: 2,
          activityUnconfirmed: false,
        }),
      }),
    );
    const waiting = await service.handle({ action: "status", requestId });
    expect(waiting.state).toBe("waiting-for-work");
    expect(waiting.activeAgentCount).toBe(2);

    await desktopRoute(
      new Request(`http://127.0.0.1:3100${DESKTOP_HOST_UPDATE_ROUTE}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-desktop-secret": BRIDGE_SECRET,
        },
        body: JSON.stringify({
          requestId,
          state: "installing",
          fromVersion: "0.1.0",
          toVersion: "0.2.0",
          ring: "stable",
          step: "install",
        }),
      }),
    );
    const installing = await service.handle({ action: "status", requestId });
    expect(installing.state).toBe("installing");
    expect(readJournalEvents(connection, HOST_UPDATE_REQUESTED_EVENT_NAME)).toHaveLength(1);
    expect(readJournalEvents(connection, HOST_UPDATE_STEP_EVENT_NAME)).toHaveLength(2);
    service.dispose();
  });

  it("skips a quarantined cached build on unpinned prepare and checks the current pin before starting an exact build", async () => {
    const keys = makeKeyPair();
    const broken = buildSignedHeadlessFixture({
      version: "0.2.0",
      storeVersion: 1,
      ring: "stable",
      privateKeyBase64: keys.privateKeyBase64,
    });
    const { dir, connection, journal } = createJournalFixture();
    const stateDirectory = join(dir, "state");
    const folder = join(dir, "builds");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, `octant-0.2.0-${TARGET}.tar.gz`), broken.tarBytes);
    const stateStore = new HostUpdateStateStore({
      path: join(stateDirectory, "host-update-state.json"),
    });
    await stateStore.write({
      schemaVersion: 1,
      consecutiveFailures: 1,
      quarantinedVersions: ["0.2.0"],
    });
    const policyStore = new HostUpdatePolicyStore({ path: join(dir, "policy.json") });
    const launchUpgrade = vi.fn(async () => ({ status: "failed" as const }));
    const downloadCalls: Array<{ readonly version?: string; readonly newerThan?: string }> = [];
    const baseBuilds = createHeadlessBuilds({
      folder,
      trustedKeys: {
        stable: [keys.publicKeyBase64],
        candidate: [],
        preview: [],
      },
      uuid: randomUUID,
    });
    const builds: typeof baseBuilds = {
      ...baseBuilds,
      download: (input) => {
        downloadCalls.push({
          ...(input.version === undefined ? {} : { version: input.version }),
          ...(input.newerThan === undefined ? {} : { newerThan: input.newerThan }),
        });
        return undefined;
      },
    };
    const service = new HostUpdateService({
      hostKind: "headless",
      currentVersion: () => "0.1.0",
      currentRing: () => "stable",
      platform: PLATFORM,
      arch: ARCH,
      uid: 501,
      stateDirectory,
      installRoot: join(stateDirectory, "install"),
      resultPath: join(stateDirectory, "host-update-result.json"),
      pendingPath: join(stateDirectory, "host-update-pending.json"),
      builds,
      stateStore,
      policyStore,
      launchUpgrade,
      drain: new HostDrain({ now: () => NOW_MS }),
      connection,
      journal,
      clock: () => "2026-11-28T14:00:00.000Z",
      uuid: randomUUID,
      sleep: async () => undefined,
      readInstalledStoreVersion: async () => 1,
      resolveInstall: async () => ({
        installRoot: join(stateDirectory, "install"),
        owner: "self-managed",
        origin: "installer-script",
        desktopConflict: false,
      }),
    });

    // Unpinned prepare skips cached quarantined 0.2.0 and falls through to the feed download.
    const unpinned = await service.handle({
      action: "prepare",
      requestId: decodeAggregateId(randomUUID()),
      expectedCurrentVersion: "0.1.0",
      ring: "stable",
    });
    expect(unpinned.state).toBe("refused");
    expect(downloadCalls).toEqual([{ newerThan: "0.1.0" }]);

    // Scheduler check also skips cached quarantined 0.2.0 and checks the feed.
    const scheduled = await service.checkForScheduler({ ring: "stable", download: true });
    expect(scheduled).toEqual({ status: "failed" });
    expect(downloadCalls).toHaveLength(2);

    // Explicit targetVersion pin still resolves the exact cached artifact without fetching.
    const requestId = decodeAggregateId(randomUUID());
    const pinned = await service.handle({
      action: "prepare",
      requestId,
      expectedCurrentVersion: "0.1.0",
      ring: "stable",
      targetVersion: "0.2.0",
    });
    expect(pinned.state).toBe("update-available");
    expect(pinned.toVersion).toBe("0.2.0");
    expect(downloadCalls).toHaveLength(2);
    // A signed download may vanish between completion and preparation. A different
    // verified build in the same folder must never become the reviewed offer.
    for (const selector of [
      { ring: "stable", targetVersion: "0.3.0" },
      { ring: "candidate", targetVersion: "0.3.0-candidate.20261218.2" },
    ] as const) {
      const ready = {
        target: TARGET,
        ring: selector.ring,
        state: "ready",
        downloadId: decodeAggregateId(randomUUID()),
        version: selector.targetVersion,
      } as const;
      vi.spyOn(builds, "download").mockReturnValueOnce(ready);
      vi.spyOn(builds, "downloadProgress").mockReturnValueOnce(ready);
      expect(
        await service.handle({
          action: "prepare",
          requestId: decodeAggregateId(randomUUID()),
          expectedCurrentVersion: "0.1.0",
          ...selector,
        }),
      ).toMatchObject({ state: "refused", failureReason: "build-unverified" });
    }
    const replacingId = decodeAggregateId(randomUUID());
    const intent = {
      requestId: replacingId,
      expectedCurrentVersion: "0.1.0",
      targetVersion: "0.2.0",
    };
    expect(await service.handle({ ...intent, action: "prepare" })).toMatchObject({
      state: "update-available",
    });
    const replacement = buildSignedHeadlessFixture({
      version: "0.2.0",
      storeVersion: 2,
      ring: "stable",
      privateKeyBase64: keys.privateKeyBase64,
    });
    const archive = join(folder, `octant-0.2.0-${TARGET}.tar.gz`);
    writeFileSync(archive, replacement.tarBytes);
    expect(
      await service.handle({ ...intent, action: "start", drain: { kind: "stop-now" } }),
    ).toMatchObject({ state: "refused", failureReason: "digest-mismatch" });
    writeFileSync(archive, broken.tarBytes);
    // The device may have spent time at a confirmation prompt since inspecting the host.
    await policyStore.update({ mode: "pinned", pinnedVersion: "0.1.0" });
    const started = await service.handle({
      action: "start",
      requestId,
      expectedCurrentVersion: "0.1.0",
      targetVersion: "0.2.0",
      drain: { kind: "stop-now" },
    });
    expect(started).toMatchObject({ state: "refused", failureReason: "pinned" });
    expect(readJournalEvents(connection, HOST_UPDATE_REQUESTED_EVENT_NAME)).toHaveLength(0);
    expect(launchUpgrade).not.toHaveBeenCalled();
    service.dispose();
  });
});

describe("scheduled headless upgrades with disconnected paired clients", () => {
  const schedule = {
    action: "set-policy",
    policy: {
      mode: "scheduled",
      ring: "stable",
      maintenanceWindow: { timeZone: "UTC", startHour: 14, startMinute: 0, durationMinutes: 30 },
    },
  } as const;
  const owner = { suffix: "1", admittedBy: "host-person" } as const;
  const credential = "synthetic-paired-session-token";
  const callback = "private-provider-callback";

  function expectRedacted(text: string, dir: string) {
    for (const privateValue of [credential, callback, dir, "https://"]) {
      expect(text).not.toContain(privateValue);
    }
  }

  function pairedClients(service: HostUpdateService, dir: string) {
    const dispatch = createAuthenticatedProductDispatch({
      dispatch: createHostControlRouteHandler({
        windowAuthorityStore: new WindowAuthorityStore(),
        diagnostics: () => undefined,
        hostUpdate: service,
      }),
    });
    return function connect(device: Parameters<typeof makePrincipal>[0]) {
      const principal = makePrincipal(device);
      const session = new AbortController();
      return {
        disconnect: () => session.abort(),
        async post(body: HostUpdateRequest, expectedStatus = 200) {
          session.signal.throwIfAborted();
          const response = await dispatch({
            principal,
            abortSignal: session.signal,
            request: new Request(`${principal.origin}/api/host-control/update`, {
              method: "POST",
              headers: {
                "content-type": "application/json",
                authorization: `Bearer ${credential}`,
              },
              body: JSON.stringify(body),
              signal: session.signal,
            }),
          });
          if (!response) throw new Error("Missing host control response");
          expect(response.status).toBe(expectedStatus);
          const text = await response.text();
          expectRedacted(text, dir);
          expect(text).not.toContain(principal.capabilityDigest);
          expect(text).not.toContain(principal.sessionId);
          return JSON.parse(text) as unknown;
        },
      };
    };
  }

  async function setup() {
    const dir = makeTempDir("octant-scheduled-update-");
    const logs: string[] = [];
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation((...args) => {
        logs.push(format(...args));
      }),
    );
    onTestFinished(() => {
      for (const spy of spies) spy.mockRestore();
      expectRedacted(logs.join("\n"), dir);
    });
    const installRoot = join(dir, "install");
    const pendingPath = join(dir, "host-update-pending.json");
    const resultPath = join(dir, "host-update-result.json");
    let now = NOW_MS - 60_000;
    const clock = () => new Date(now).toISOString();
    await writeInstallationRecord(installRoot, {
      schemaVersion: 1,
      owner: "self-managed",
      origin: "installer-script",
      ring: "stable",
      installedAt: clock(),
      updatedAt: clock(),
      lastHealthyVersion: "0.1.0",
      lastHealthyStoreVersion: 1,
    });
    const keys = makeKeyPair();
    const candidateKeys = makeKeyPair();
    const signedRelease = (
      version: string,
      ring: "stable" | "candidate" = "stable",
      storeVersion = 2,
    ) =>
      buildSignedHeadlessFixture({
        version,
        storeVersion,
        ring,
        privateKeyBase64: (ring === "stable" ? keys : candidateKeys).privateKeyBase64,
      });
    let release = signedRelease("0.2.0");
    const baseUrl = "https://updates.octant.example";
    const fetchRelease = vi.fn(async (input: string | URL | Request, _init?: RequestInit) => {
      const listingUrl = `${baseUrl}/${release.feedDocument.release.ring}/${TARGET}.octant-headless.json`;
      if (String(input) === listingUrl) return Response.json(release.feedDocument);
      if (String(input) === release.artifactUrl)
        return new Response(new Uint8Array(release.tarBytes));
      return new Response(null, { status: 404 });
    });
    const launchUpgrade = vi.fn(
      async (input: LaunchOutOfServiceUpgradeInput): Promise<LaunchOutOfServiceUpgradeResult> => {
        renameSync(input.updateContextPath, `${input.updateContextPath}.claimed`);
        return { status: "launched" as const };
      },
    );
    const answerApproval = vi.fn(async () => undefined);
    const approval = decodeWorkRequestRecordInput({
      projectId: randomUUID(),
      threadId: randomUUID(),
      requestId: randomUUID(),
      providerInstanceId: randomUUID(),
      providerSessionId: randomUUID(),
      providerCallbackId: callback,
      detail: {
        kind: "approval",
        action: "run-terminal-command",
        description: "Run a fixture command.",
      },
    });
    const actor = {
      kind: "local-user",
      actorId: Schema.decodeUnknownSync(ActorId)(randomUUID()),
    } as const;

    function boot(
      version: "0.0.9" | "0.1.0" | "0.2.0",
      options: { readonly root?: string; readonly readStore?: () => Promise<number> } = {},
    ) {
      const { connection, journal } = createJournalFixture(dir, clock);
      const requests = new WorkRequestService({
        eventStore: new WorkRequestEventStore({ journal, uuid: randomUUID }),
        projection: new WorkRequestProjection(),
        actor,
        clock,
        providerSessions: { answerApproval },
        projects: {
          projectType: () => "work",
          isActiveFolderProject: () => true,
          workCanonicalRoot: () => dir,
          threadProjectId: () => approval.projectId,
          threadProviderInstanceId: () => approval.providerInstanceId,
          threadApprovalPosture: () => "ask-first",
        },
      });
      requests.hydrate();
      const policyStore = new HostUpdatePolicyStore({ path: join(dir, "policy.json"), now: clock });
      const stateStore = new HostUpdateStateStore({ path: join(dir, "state.json") });
      const drain = new HostDrain({ now: () => now });
      const workCounts = () => ({
        active: 0,
        pendingApprovals: requests.listPending(approval.projectId).length,
      });
      const currentVersion = () => version;
      const readInstalledStoreVersion = async () => (version === "0.2.0" ? 2 : 1);
      const service = new HostUpdateService({
        hostKind: "headless",
        currentVersion,
        currentRing: () => "stable",
        platform: PLATFORM,
        arch: ARCH,
        uid: process.getuid?.() ?? 0,
        stateDirectory: dir,
        installRoot: options.root ?? installRoot,
        resultPath,
        pendingPath,
        policyStore,
        stateStore,
        workCounts,
        drain,
        connection,
        journal,
        clock,
        uuid: randomUUID,
        readInstalledStoreVersion: options.readStore ?? readInstalledStoreVersion,
        launchUpgrade,
        builds: createHeadlessBuilds({
          folder: join(dir, "builds"),
          trustedKeys: {
            stable: [keys.publicKeyBase64],
            candidate: [candidateKeys.publicKeyBase64],
            preview: [],
          },
          feed: {
            baseUrl,
            ring: () => "stable",
            fetch: asFetch(fetchRelease),
          },
        }),
      });
      const scheduler = new HostAutoUpdateScheduler({
        policyStore,
        stateStore,
        nowMs: () => now,
        host: {
          hostId: "fixture",
          installRoot,
          currentVersion,
          readInstalledStoreVersion,
          workCounts,
          isUpdateInFlight: () => service.isUpdateInFlight(),
          checkAndDownload: (input) => service.checkForScheduler(input),
          startUnattendedInstall: (input) => service.startUnattended(input),
        },
      });
      const stop = () => {
        scheduler.dispose();
        service.dispose();
        connection.close();
      };
      onTestFinished(stop);
      return {
        service,
        scheduler,
        drain,
        requests,
        connect: pairedClients(service, dir),
        policyStore,
        stateStore,
        replay: () =>
          journal.replay({
            afterSequence: Schema.decodeUnknownSync(GlobalSequence)(0),
            limit: 100,
          }),
        stop,
      };
    }
    return {
      boot,
      installRoot,
      pendingPath,
      resultPath,
      approval,
      answerApproval,
      fetchRelease,
      launchUpgrade,
      offer: (version: string, ring: "stable" | "candidate" = "stable") => {
        release = signedRelease(version, ring);
      },
      cache: (version: string, ring: "stable" | "candidate", storeVersion: number) => {
        const build = signedRelease(version, ring, storeVersion);
        mkdirSync(join(dir, "builds"), { recursive: true });
        writeFileSync(join(dir, "builds", `octant-${version}-${TARGET}.tar.gz`), build.tarBytes);
      },
      retain: (version: string, storeVersion: number) => {
        const build = signedRelease(version, "stable", storeVersion);
        const root = join(installRoot, "versions", version);
        mkdirSync(root, { recursive: true });
        writeFileSync(
          join(root, HEADLESS_ARTIFACT_MANIFEST_FILENAME),
          readFileSync(join(build.root, HEADLESS_ARTIFACT_MANIFEST_FILENAME)),
        );
      },
      advance: (seconds: number) => {
        now += seconds * 1000;
      },
      clock,
      dir,
    };
  }

  it.each([
    { code: "operation-busy", status: 409 },
    { code: "lock-unavailable", status: 503 },
  ] as const)(
    "keeps the saved channel and pin when a policy write fails with $code",
    async ({ code, status }) => {
      const fixture = await setup();
      const host = fixture.boot("0.1.0");
      const client = host.connect(owner);
      await client.post({
        action: "set-policy",
        policy: { mode: "pinned", pinnedVersion: "0.1.0" },
      });
      const before = await host.policyStore.read();
      const state = await host.stateStore.read();
      vi.spyOn(host.policyStore, "update").mockRejectedValueOnce(
        new HostUpdateLockError("policy", code),
      );
      const change = {
        action: "set-policy",
        policy: { mode: "manual", ring: "candidate", pinnedVersion: null },
      } as const;
      expect(await client.post(change, status)).toMatchObject({
        error: expect.stringContaining("policy"),
      });
      expect(await host.policyStore.read()).toEqual(before);
      expect(await host.stateStore.read()).toEqual(state);
      expect(host.service.cachedPolicyMode()).toBe("pinned");
      expect(await client.post(change)).toMatchObject({
        policy: { mode: "manual", ring: "candidate" },
      });
      expect(fixture.fetchRelease).not.toHaveBeenCalled();
      expect(fixture.launchUpgrade).not.toHaveBeenCalled();
    },
  );

  it("refreshes the signed listing on cadence while a downloaded release is still cached", async () => {
    const fixture = await setup();
    const host = fixture.boot("0.1.0");
    const client = host.connect(owner);
    await client.post({ action: "set-policy", policy: { mode: "download", cadenceHours: 1 } });
    client.disconnect();
    const staged = { kind: "defer", reason: "download-only", version: "0.2.0" };
    expect(await host.scheduler.tick()).toEqual(staged);
    expect(fixture.fetchRelease).toHaveBeenCalledTimes(2);
    const lastCheck = (await host.stateStore.read()).lastCheckAt;
    fixture.advance(60);
    expect(await host.scheduler.tick()).toEqual(staged);
    expect((await host.stateStore.read()).lastCheckAt).toEqual(lastCheck);
    expect(fixture.fetchRelease).toHaveBeenCalledTimes(2);
    fixture.advance(2 * 3600);
    expect(await host.scheduler.tick()).toEqual(staged);
    // Refresh the signed listing without downloading the same bytes again.
    expect(fixture.fetchRelease).toHaveBeenCalledTimes(3);
    fixture.offer("0.3.0");
    fixture.advance(2 * 3600);
    expect(await host.scheduler.tick()).toEqual({ ...staged, version: "0.3.0" });
    expect((await host.stateStore.read()).availableVersion).toBe("0.3.0");
    expect(fixture.fetchRelease).toHaveBeenCalledTimes(5);
    expect(fixture.launchUpgrade).not.toHaveBeenCalled();
  });

  it("lifts the drain and backs off after a full disk prevents runner handoff", async () => {
    const fixture = await setup();
    const host = fixture.boot("0.1.0");
    const client = host.connect(owner);
    await client.post({ action: "set-policy", policy: { mode: "install-when-idle" } });
    client.disconnect();
    const history = host.replay();
    fixture.launchUpgrade.mockRejectedValueOnce(
      Object.assign(new Error(`No space for the runner in ${fixture.dir}`), { code: "ENOSPC" }),
    );
    expect(await host.scheduler.tick()).toMatchObject({ kind: "install" });
    await expect.poll(() => host.service.isUpdateInFlight(), { timeout: 5000 }).toBe(false);
    expect(host.drain.status()).toEqual({ state: "not-draining" });
    expect(await readHostUpdatePendingFile(fixture.pendingPath)).toBeUndefined();
    expect(await host.connect(owner).post({ action: "status" })).toMatchObject({
      state: "failed",
      fromVersion: "0.1.0",
      failureReason: "install-failed",
    });
    const replayed = host.replay();
    expect(replayed.slice(0, history.length)).toEqual(history);
    expect(replayed.slice(history.length)).toMatchObject([
      { eventName: HOST_UPDATE_REQUESTED_EVENT_NAME },
      { eventName: HOST_UPDATE_STEP_EVENT_NAME },
    ]);
    expectRedacted(JSON.stringify(replayed.slice(history.length)), fixture.dir);
    host.stop();
    const restarted = fixture.boot("0.1.0");
    await restarted.service.reconcileStartupResult();
    const [launch] = fixture.launchUpgrade.mock.calls[0] ?? [];
    if (!launch) throw new Error("Missing failed handoff");
    expect(
      await restarted.connect(owner).post({
        action: "status",
        requestId: decodeAggregateId(launch.requestId),
      }),
    ).toMatchObject({ state: "failed", failureReason: "install-failed", step: "swap" });
    expect(await restarted.scheduler.tick()).toMatchObject({ kind: "idle", reason: "backoff" });
    expect(restarted.replay()).toEqual(replayed);
    expect(fixture.launchUpgrade).toHaveBeenCalledOnce();
  });

  it.each(["upgrade", "rollback"])(
    "retains a claimed %s when the launcher loses its reply",
    async (mode) => {
      const fixture = await setup();
      const host = fixture.boot("0.1.0");
      fixture.launchUpgrade.mockImplementationOnce(async ({ updateContextPath }) => {
        if (!(await claimHostUpdateContextFile(updateContextPath, "claimed")))
          throw new Error("Missing context");
        if (mode === "upgrade") throw new Error("Lost reply");
        return { status: "failed" };
      });
      if (mode === "upgrade") {
        await host.connect(owner).post(schedule);
        fixture.advance(60);
        expect(await host.scheduler.tick()).toMatchObject({ kind: "install" });
      } else {
        fixture.retain("0.0.9", 1);
        await host.service.rollback({
          requestId: decodeAggregateId(randomUUID()),
          expectedCurrentVersion: "0.1.0",
          targetVersion: "0.0.9",
          drain: { kind: "stop-now" },
        });
      }
      await vi.waitFor(() => expect(fixture.launchUpgrade).toHaveBeenCalledOnce(), {
        timeout: 5000,
      });
      const launch = fixture.launchUpgrade.mock.calls[0]?.[0];
      if (!launch) throw new Error("Missing launch");
      await vi.waitFor(async () =>
        expect(
          await readHostUpdateContextFile(`${launch.updateContextPath}.claimed`),
        ).toBeDefined(),
      );
      const pending = await readHostUpdatePendingFile(fixture.pendingPath);
      if (!pending) throw new Error("Lost pending install");
      expect(host.service.isUpdateInFlight()).toBe(true);
      expect(
        host.replay().filter((row) => row.eventName === HOST_UPDATE_STEP_EVENT_NAME),
      ).toHaveLength(0);
      host.stop();

      const { startedAt: _startedAt, ...intent } = pending;
      await writeHostUpdateResultFile(fixture.resultPath, {
        ...intent,
        outcome: "updated",
        step: "health-check",
        completedAt: decodeUtcTimestamp(fixture.clock()),
      });
      const alias = join(fixture.dir, "install-alias");
      symlinkSync(fixture.installRoot, alias, "dir");
      const restarted = fixture.boot(mode === "upgrade" ? "0.2.0" : "0.0.9", { root: alias });
      await restarted.service.reconcileStartupResult();
      expect(
        await restarted.service.handle({ action: "status", requestId: intent.requestId }),
      ).toMatchObject({ state: "updated" });
      expect(restarted.service.isUpdateInFlight()).toBe(false);
      expect(await readHostUpdatePendingFile(fixture.pendingPath)).toBeUndefined();
      expect(
        restarted.replay().filter((row) => row.eventName === HOST_UPDATE_STEP_EVENT_NAME),
      ).toHaveLength(1);
    },
  );

  it("reports a failed handoff without assuming the previous version is still selected", async () => {
    const fixture = await setup();
    const first = fixture.boot("0.1.0");
    const client = first.connect(owner);
    await client.post({ action: "set-policy", policy: { mode: "install-when-idle" } });
    client.disconnect();
    expect(await first.scheduler.tick()).toMatchObject({ kind: "install" });
    await vi.waitFor(() => expect(fixture.launchUpgrade).toHaveBeenCalledOnce(), { timeout: 5000 });
    const pending = await readHostUpdatePendingFile(fixture.pendingPath);
    if (!pending) throw new Error("Missing pending upgrade");
    first.stop();
    const { startedAt: _startedAt, ...intent } = pending;
    await writeHostUpdateResultFile(fixture.resultPath, {
      ...intent,
      outcome: "failed",
      step: "swap",
      failureReason: "install-failed",
      completedAt: decodeUtcTimestamp(fixture.clock()),
    });
    // The runner switched the binary before it failed to reinstall the unit.
    for (const boot of [1, 2]) {
      const host = fixture.boot("0.2.0");
      await host.service.reconcileStartupResult();
      const status = await host.service.handle({ action: "status", requestId: intent.requestId });
      expect(status, `boot ${boot}`).toMatchObject({
        state: "failed",
        failureReason: "install-failed",
        message:
          "Octant could not finish the update from 0.1.0 to 0.2.0. Check the service status and running version.",
      });
      host.stop();
    }
    expect(fixture.launchUpgrade).toHaveBeenCalledOnce();
  });

  it("preserves installation failures across successful cached retries and quarantines on the third failure", async () => {
    const fixture = await setup();
    let host = fixture.boot("0.1.0");
    const client = host.connect(owner);
    await client.post({ action: "set-policy", policy: { mode: "install-when-idle" } });
    client.disconnect();
    for (const attempt of [1, 2, 3]) {
      expect(await host.scheduler.tick()).toMatchObject({ kind: "install", version: "0.2.0" });
      await vi.waitFor(() => expect(fixture.launchUpgrade).toHaveBeenCalledTimes(attempt), {
        timeout: 5000,
      });
      const pending = await readHostUpdatePendingFile(fixture.pendingPath);
      if (!pending) throw new Error("Missing pending upgrade");
      host.stop();
      const { startedAt: _startedAt, ...intent } = pending;
      await writeHostUpdateResultFile(fixture.resultPath, {
        ...intent,
        outcome: "failed",
        step: "swap",
        failureReason: "install-failed",
        completedAt: decodeUtcTimestamp(fixture.clock()),
      });
      host = fixture.boot("0.1.0");
      const writes = vi.spyOn(host.stateStore, "write");
      await Promise.all([
        host.service.reconcileStartupResult(),
        host.service.handle({ action: "status", requestId: intent.requestId }),
        host.service.inspect(),
      ]);
      expect(writes).toHaveBeenCalledTimes(1);
      expect(await host.stateStore.read()).toMatchObject({
        failedInstall: { version: "0.2.0", count: attempt },
        quarantinedVersions: attempt === 3 ? ["0.2.0"] : [],
      });
      expect(await host.scheduler.tick()).toMatchObject({ kind: "idle", reason: "backoff" });
      fixture.advance(3600);
    }
    expect(await host.scheduler.tick()).toMatchObject({ kind: "defer", reason: "quarantined" });
    expect(fixture.launchUpgrade).toHaveBeenCalledTimes(3);
    expect(fixture.fetchRelease).toHaveBeenCalledTimes(2);
    await host.service.clearQuarantine("0.2.0");
    expect((await host.stateStore.read()).failedInstall).toBeUndefined();
  });

  it("does not start the same request while preparation is reading policy", async () => {
    const fixture = await setup();
    fixture.cache("0.2.0", "stable", 2);
    const host = fixture.boot("0.1.0");
    const read = host.policyStore.read.bind(host.policyStore);
    const entered = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    vi.spyOn(host.policyStore, "read").mockImplementationOnce(async () => {
      entered.resolve();
      await resume.promise;
      return read();
    });
    const requestId = decodeAggregateId(randomUUID());
    const request = { requestId, expectedCurrentVersion: "0.1.0" };
    const preparing = host.service.handle({ ...request, action: "prepare" });
    await entered.promise;
    const start = () =>
      host.service.handle({
        ...request,
        action: "start",
        targetVersion: "0.2.0",
        drain: { kind: "wait", minutes: 1 },
      });
    try {
      expect(await start()).toMatchObject({ state: "preparing" });
      expect(fixture.launchUpgrade).not.toHaveBeenCalled();
    } finally {
      resume.resolve();
    }
    expect(await preparing).toMatchObject({ state: "update-available" });
    expect(await start()).toMatchObject({ state: "running" });
    await vi.waitFor(() => expect(fixture.launchUpgrade).toHaveBeenCalledOnce(), { timeout: 5000 });
  });

  it("keeps a paired fleet check on the saved channel and reports a pin before fetching", async () => {
    const fixture = await setup();
    const first = fixture.boot("0.1.0");
    const ownerClient = first.connect(owner);
    await ownerClient.post({
      action: "set-policy",
      policy: { mode: "pinned", pinnedVersion: "0.1.0" },
    });
    ownerClient.disconnect();
    first.stop();
    const host = fixture.boot("0.1.0");
    const client = host.connect(owner);
    const prepare = async (ring?: "stable") => {
      const requestId = decodeAggregateId(randomUUID());
      let status = decodeHostUpdateStatus(
        await client.post({
          action: "prepare",
          requestId,
          expectedCurrentVersion: "0.1.0",
          ...(ring ? { ring } : {}),
        }),
      );
      if (status.state === "preparing") {
        await expect
          .poll(
            async () => {
              status = decodeHostUpdateStatus(await client.post({ action: "status", requestId }));
              return status.state;
            },
            { timeout: 5000 },
          )
          .not.toBe("preparing");
      }
      return status;
    };
    expect(await prepare()).toMatchObject({ state: "refused", failureReason: "pinned" });
    expect(fixture.fetchRelease).not.toHaveBeenCalled();
    expect(await prepare("stable")).toMatchObject({
      state: "update-available",
      toVersion: "0.2.0",
    });
    await client.post({ action: "set-policy", policy: { mode: "pinned", pinnedVersion: "0.2.0" } });
    const start = (ring?: "stable") =>
      client.post({
        action: "start",
        requestId: decodeAggregateId(randomUUID()),
        expectedCurrentVersion: "0.1.0",
        drain: { kind: "stop-now" },
        ...(ring ? { ring } : {}),
      });
    // A cached version matching the pin is not an explicit exact request.
    expect(await start()).toMatchObject({ state: "refused", failureReason: "pinned" });
    expect(await start("stable")).toMatchObject({ state: "refused", failureReason: "pinned" });
    await client.post({ action: "set-policy", policy: { mode: "manual", pinnedVersion: null } });
    const offered = await prepare();
    if (!offered.requestId) throw new Error("Missing request");
    expect(offered).toMatchObject({ state: "update-available", ring: "stable" });
    await client.post({ action: "set-policy", policy: { ring: "candidate" } });
    expect(
      await client.post({
        action: "start",
        requestId: offered.requestId,
        expectedCurrentVersion: "0.1.0",
        drain: { kind: "stop-now" },
      }),
    ).toMatchObject({ state: "refused", failureReason: "version-mismatch" });
    expect(await start()).toMatchObject({
      state: "refused",
      ring: "candidate",
      failureReason: "build-unverified",
    });
    expect(await prepare()).toMatchObject({ state: "refused", ring: "candidate" });
    expect(String(fixture.fetchRelease.mock.calls.at(-1)?.[0])).toContain("/candidate/");
    expect(fixture.launchUpgrade).not.toHaveBeenCalled();
  });

  it.each([
    { cached: "0.1.0-candidate.20261218.1", storeVersion: 2 },
    { cached: "0.3.0-candidate.20261218.1", storeVersion: 1 },
  ])(
    "checks the channel feed when cached $cached is ineligible",
    async ({ cached, storeVersion }) => {
      const fixture = await setup();
      const host = fixture.boot("0.2.0");
      const client = host.connect(owner);
      const offered = "0.3.0-candidate.20261218.2";
      fixture.cache("0.2.0", "stable", 2);
      fixture.cache(cached, "candidate", storeVersion);
      fixture.offer(offered, "candidate");
      if (storeVersion === 1) {
        expect(
          await client.post({
            action: "prepare",
            requestId: decodeAggregateId(randomUUID()),
            expectedCurrentVersion: "0.2.0",
            ring: "candidate",
            targetVersion: cached,
          }),
        ).toMatchObject({ state: "refused", failureReason: "downgrade-refused" });
        expect(fixture.fetchRelease).not.toHaveBeenCalled();
      }
      const requestId = decodeAggregateId(randomUUID());
      await client.post({
        action: "prepare",
        requestId,
        expectedCurrentVersion: "0.2.0",
        ring: "candidate",
      });
      await expect
        .poll(() => client.post({ action: "status", requestId }))
        .toMatchObject({
          state: "update-available",
          toVersion: offered,
          ring: "candidate",
        });
      expect(fixture.fetchRelease).toHaveBeenCalledTimes(2);
      expect(fixture.launchUpgrade).not.toHaveBeenCalled();
    },
  );

  it("selects the saved channel before comparing cached versions on a direct start", async () => {
    const fixture = await setup();
    const host = fixture.boot("0.1.0");
    const client = host.connect(owner);
    await client.post({ action: "set-policy", policy: { mode: "download", ring: "stable" } });
    expect(await host.scheduler.tick()).toMatchObject({ kind: "defer", reason: "download-only" });
    writeFileSync(
      join(fixture.dir, "builds", `octant-0.3.0-candidate.20261218.1-${TARGET}.tar.gz`),
      "other ring",
    );
    expect(
      await client.post({
        action: "start",
        requestId: decodeAggregateId(randomUUID()),
        expectedCurrentVersion: "0.1.0",
        drain: { kind: "stop-now" },
      }),
    ).toMatchObject({ state: "running", toVersion: "0.2.0", ring: "stable" });
    await vi.waitFor(() => expect(fixture.launchUpgrade).toHaveBeenCalledOnce());
  });

  it("does not launch when the maintenance window expires during the drain", async () => {
    const fixture = await setup();
    const host = fixture.boot("0.1.0");
    const client = host.connect(owner);
    await client.post(schedule);
    client.disconnect();
    fixture.advance(60);
    const enter = host.drain.enter.bind(host.drain);
    vi.spyOn(host.drain, "enter").mockImplementationOnce((minutes) => {
      fixture.advance(30 * 60);
      return enter(minutes);
    });

    await host.scheduler.tick();
    await expect.poll(() => host.service.isUpdateInFlight(), { timeout: 5000 }).toBe(false);
    expect(await host.service.handle({ action: "status" })).toMatchObject({
      state: "deferred",
      failureReason: "outside-window",
    });
    expect(host.drain.status()).toEqual({ state: "not-draining" });
    expect(await readHostUpdatePendingFile(fixture.pendingPath)).toBeUndefined();
    expect(fixture.launchUpgrade).not.toHaveBeenCalled();
    expect(await host.scheduler.tick()).toMatchObject({ kind: "defer", reason: "outside-window" });
    fixture.advance(24 * 3600 - 30 * 60);
    expect(await host.scheduler.tick()).toMatchObject({ kind: "install" });
    await expect.poll(() => fixture.launchUpgrade.mock.calls.length, { timeout: 5000 }).toBe(1);
  });

  it.each([
    { mode: "manual" },
    { mode: "pinned", pinnedVersion: "0.2.0" },
    { ring: "candidate" },
  ] as const)("rechecks changed policy %j after a scheduled drain", async (patch) => {
    const fixture = await setup();
    const host = fixture.boot("0.1.0");
    const client = host.connect(owner);
    await client.post(schedule);
    client.disconnect();
    fixture.advance(60);
    // Hold the drain while changing the saved policy through the management API.
    const turn = { mode: "work", threadId: fixture.approval.threadId };
    host.drain.turnStarted(turn);
    expect(await host.scheduler.tick()).toMatchObject({ kind: "install" });
    await expect.poll(() => host.drain.status().state, { timeout: 5000 }).toBe("draining");
    await host.connect(owner).post({ action: "set-policy", policy: patch });
    host.drain.turnEnded(turn);
    await expect.poll(() => host.service.isUpdateInFlight(), { timeout: 5000 }).toBe(false);
    expect(await host.service.handle({ action: "status" })).toMatchObject({ state: "deferred" });
    expect(host.drain.status()).toEqual({ state: "not-draining" });
    expect(await readHostUpdatePendingFile(fixture.pendingPath)).toBeUndefined();
    expect(fixture.launchUpgrade).not.toHaveBeenCalled();
  });

  it("defers on a turn and an approval across timeout, then admits only one competing start", async () => {
    const fixture = await setup();
    const host = fixture.boot("0.1.0");
    const client = host.connect(owner);
    await client.post(schedule);
    client.disconnect();
    fixture.advance(60);
    const enter = host.drain.enter.bind(host.drain);
    const turn = { mode: "work", threadId: fixture.approval.threadId };
    vi.spyOn(host.drain, "enter").mockImplementationOnce((minutes) => {
      host.drain.turnStarted(turn);
      host.requests.record(fixture.approval);
      const status = enter(minutes);
      fixture.advance(61);
      return status;
    });
    await host.scheduler.tick();
    await expect.poll(() => host.service.isUpdateInFlight(), { timeout: 5000 }).toBe(false);
    expect(host.drain.status()).toEqual({ state: "not-draining" });
    expect(await readHostUpdatePendingFile(fixture.pendingPath)).toBeUndefined();
    expect(fixture.launchUpgrade).not.toHaveBeenCalled();
    expect(fixture.answerApproval).not.toHaveBeenCalled();
    host.drain.turnEnded(turn);
    expect(await host.scheduler.tick()).toMatchObject({
      kind: "defer",
      reason: "pending-approval",
    });
    const request = host.requests.lookup(fixture.approval.requestId);
    if (!request) throw new Error("Missing pending approval");
    await host.requests.resolve({
      kind: "resolve-work-request",
      requestId: request.requestId,
      expectedVersion: request.version,
      resolution: { kind: "approval", approved: false },
    });
    const start = host.service.startUnattended.bind(host.service);
    const manualId = decodeAggregateId(randomUUID());
    vi.spyOn(host.service, "startUnattended").mockImplementationOnce(async (input) => {
      const [scheduled, manual] = await Promise.all([
        start(input),
        host.service.handle({
          action: "start",
          requestId: manualId,
          expectedCurrentVersion: "0.1.0",
          targetVersion: "0.2.0",
          ring: "stable",
          drain: { kind: "wait", minutes: 1 },
        }),
      ]);
      expect([scheduled.state, manual.state].sort()).toEqual(["refused", "running"]);
      return scheduled;
    });
    await host.scheduler.tick();
    await expect.poll(() => fixture.launchUpgrade.mock.calls.length, { timeout: 5000 }).toBe(1);
    expect(await host.scheduler.tick()).toEqual({ kind: "idle", reason: "update-in-flight" });
    expect(fixture.launchUpgrade).toHaveBeenCalledTimes(1);
  });

  it("refuses paired clients below Full before any scheduled policy change, fetch or install", async () => {
    const fixture = await setup();
    const host = fixture.boot("0.1.0");
    for (const accessLevel of ["read-only", "approve-and-steer"] as const) {
      const client = host.connect({ suffix: "2", admittedBy: "host-person", accessLevel });
      const intent = {
        requestId: decodeAggregateId(randomUUID()),
        expectedCurrentVersion: "0.1.0",
      };
      await client.post(schedule, 403);
      await client.post({ action: "prepare", ...intent }, 403);
      await client.post({ action: "start", ...intent, drain: { kind: "stop-now" } }, 403);
      client.disconnect();
    }
    expect(await host.scheduler.tick()).toEqual({ kind: "idle", reason: "manual" });
    expect(fixture.fetchRelease).not.toHaveBeenCalled();
    expect(fixture.launchUpgrade).not.toHaveBeenCalled();
    expect(host.replay()).toEqual([]);
  });

  it("lifts the drain when a Work approval arrives after the scheduler's last check", async () => {
    const fixture = await setup();
    const host = fixture.boot("0.1.0");
    const client = host.connect(owner);
    await client.post(schedule);
    client.disconnect();
    fixture.advance(60);

    const enter = host.drain.enter.bind(host.drain);
    vi.spyOn(host.drain, "enter").mockImplementationOnce((minutes) => {
      host.requests.record(fixture.approval);
      return enter(minutes);
    });
    expect(await host.scheduler.tick()).toMatchObject({ kind: "install" });
    await expect.poll(() => host.service.isUpdateInFlight(), { timeout: 5000 }).toBe(false);
    const snapshot = decodeHostUpdateManagementSnapshot(
      await host.connect(owner).post({ action: "inspect" }),
    );
    expect(snapshot).toMatchObject({
      pendingApprovalCount: 1,
      status: { state: "deferred", step: "drain", failureReason: "deferred-busy" },
      history: [{ outcome: "waiting-for-work", step: "drain", failureReason: "deferred-busy" }],
    });
    expect(host.drain.status()).toEqual({ state: "not-draining" });
    expect(await readHostUpdatePendingFile(fixture.pendingPath)).toBeUndefined();
    expect(fixture.answerApproval).not.toHaveBeenCalled();
    expect(fixture.launchUpgrade).not.toHaveBeenCalled();
  });

  it("ignores an unrelated result while a rollback is validating its target", async () => {
    const fixture = await setup();
    fixture.retain("0.0.9", 1);
    const entered = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<number>();
    const host = fixture.boot("0.1.0", {
      readStore: () => {
        entered.resolve();
        return resume.promise;
      },
    });
    const rollback = host.service.rollback({
      requestId: decodeAggregateId(randomUUID()),
      expectedCurrentVersion: "0.1.0",
      targetVersion: "0.0.9",
      drain: { kind: "stop-now" },
    });
    await entered.promise;
    try {
      const requestId = decodeAggregateId(randomUUID());
      await writeHostUpdateResultFile(fixture.resultPath, {
        schemaVersion: 1,
        requestId,
        actor: { kind: "local-user", actorId: Schema.decodeUnknownSync(ActorId)(randomUUID()) },
        hostKind: "headless",
        fromVersion: "0.1.0",
        toVersion: "0.1.5",
        ring: "stable",
        drain: { kind: "stop-now" },
        storeMigration: false,
        outcome: "rolled-back",
        step: "roll-back",
        completedAt: decodeUtcTimestamp(fixture.clock()),
      });
      expect(await host.service.handle({ action: "status", requestId })).toMatchObject({
        state: "idle",
      });
      expect((await host.stateStore.read()).quarantinedVersions).toEqual([]);
      expect(host.replay()).toHaveLength(0);
    } finally {
      resume.resolve(1);
    }
    expect(await rollback).toMatchObject({ state: "running" });
    await vi.waitFor(() => expect(fixture.launchUpgrade).toHaveBeenCalledOnce());
  });

  it("reserves rollback during validation and keeps it exclusive across restart", async () => {
    const fixture = await setup();
    fixture.retain("0.0.9", 1);
    fixture.cache("0.2.0", "stable", 2);
    const host = fixture.boot("0.1.0");
    await host.connect(owner).post(schedule);
    const rollback = {
      action: "rollback",
      requestId: decodeAggregateId(randomUUID()),
      expectedCurrentVersion: "0.1.0",
      targetVersion: "0.0.9",
      drain: { kind: "stop-now" },
    } as const;
    const start = {
      ...rollback,
      action: "start",
      requestId: decodeAggregateId(randomUUID()),
      targetVersion: "0.2.0",
    } as const;
    const competitor = { ...rollback, requestId: decodeAggregateId(randomUUID()) };
    const busy = { state: "refused", failureReason: "already-updating" };
    const [first, duplicate, other, install] = await Promise.all([
      host.service.rollback(rollback),
      host.service.rollback(rollback),
      host.service.rollback(competitor),
      host.service.handle(start),
    ]);
    expect(first.state).toBe("running");
    expect(duplicate).toEqual(first);
    expect(other).toMatchObject(busy);
    expect(install).toMatchObject(busy);
    await vi.waitFor(() => expect(fixture.launchUpgrade).toHaveBeenCalledOnce());
    const pending = await readHostUpdatePendingFile(fixture.pendingPath);
    if (!pending) throw new Error("Missing pending rollback");
    host.stop();

    const restarted = fixture.boot("0.1.0");
    // A paired request can arrive before startup reconciliation completes.
    const client = restarted.connect(owner);
    expect(await client.post(start)).toMatchObject(busy);
    expect(await client.post(competitor)).toMatchObject(busy);
    expect(await client.post(rollback)).toMatchObject({
      state: "running",
      requestId: rollback.requestId,
      toVersion: rollback.targetVersion,
    });
    expect(restarted.service.isUpdateInFlight()).toBe(true);
    fixture.advance(60);
    expect(await restarted.scheduler.tick()).toEqual({ kind: "idle", reason: "update-in-flight" });
    expect(await readHostUpdatePendingFile(fixture.pendingPath)).toEqual(pending);
    expect(restarted.replay()).toHaveLength(1);
    expect(fixture.launchUpgrade).toHaveBeenCalledOnce();
  });

  it.each(["offered", "interrupted", "legacy"])(
    "reconciles a %s rollback context after interruption",
    async (phase) => {
      const fixture = await setup();
      fixture.retain("0.0.9", 1);
      fixture.launchUpgrade.mockResolvedValueOnce({ status: "launched" });
      const host = fixture.boot("0.1.0");
      const rollback = {
        action: "rollback",
        requestId: decodeAggregateId(randomUUID()),
        expectedCurrentVersion: "0.1.0",
        targetVersion: "0.0.9",
        drain: { kind: "stop-now" },
      } as const;
      expect(await host.service.rollback(rollback)).toMatchObject({ state: "running" });
      await vi.waitFor(() => expect(fixture.launchUpgrade).toHaveBeenCalledOnce());
      host.stop();
      const path = fixture.launchUpgrade.mock.calls[0]?.[0].updateContextPath;
      if (!path) throw new Error("Missing runner path");
      const context = await readHostUpdateContextFile(path);
      if (!context?.claimRequired) throw new Error("Missing atomic handoff");
      if (phase === "interrupted") {
        expect(await claimHostUpdateContextFile(path, "interrupted")).toBe(true);
      } else if (phase === "legacy") {
        const { claimRequired: _claim, ...legacy } = context;
        await writeHostUpdateContextFile(path, legacy);
      }

      const restarted = fixture.boot("0.1.0");
      await restarted.service.reconcileStartupResult();
      if (phase === "legacy") {
        expect(restarted.service.isUpdateInFlight()).toBe(true);
        expect(await readHostUpdatePendingFile(fixture.pendingPath)).toBeDefined();
        return;
      }
      expect(await claimHostUpdateContextFile(path, "claimed")).toBe(false);
      expect(restarted.service.isUpdateInFlight()).toBe(false);
      expect(await readHostUpdatePendingFile(fixture.pendingPath)).toBeUndefined();
      expect(await restarted.service.rollback(rollback)).toMatchObject({
        state: "failed",
        failureReason: "runner-launch-failed",
      });
      expect(restarted.replay()).toHaveLength(2);
      expect(fixture.launchUpgrade).toHaveBeenCalledOnce();
    },
  );

  it("does not relaunch a recorded rollback interrupted before runner handoff", async () => {
    const fixture = await setup();
    fixture.retain("0.0.9", 1);
    const host = fixture.boot("0.1.0");
    host.drain.turnStarted({ mode: "work", threadId: randomUUID() });
    const request = {
      action: "rollback",
      requestId: decodeAggregateId(randomUUID()),
      expectedCurrentVersion: "0.1.0",
      targetVersion: "0.0.9",
      drain: { kind: "wait", minutes: 1 },
    } as const;
    expect(await host.connect(owner).post(request)).toMatchObject({ state: "running" });
    expect(host.drain.status().state).toBe("draining");
    host.stop();

    const restarted = fixture.boot("0.1.0");
    const client = restarted.connect(owner);
    const status = await client.post({ action: "status", requestId: request.requestId });
    expect(status).toMatchObject({ state: "refused", requestId: request.requestId });
    expect(await client.post(request)).toEqual(status);
    expect(restarted.service.isUpdateInFlight()).toBe(false);
    expect(restarted.replay()).toHaveLength(1);
    expect(fixture.launchUpgrade).not.toHaveBeenCalled();
  });

  it.each(["before", "after"])("recovers a crash %s writing rollback quarantine", async (when) => {
    const fixture = await setup();
    const first = fixture.boot("0.1.0");
    await first.connect(owner).post(schedule);
    fixture.advance(60);
    expect(await first.scheduler.tick()).toMatchObject({ kind: "install" });
    await vi.waitFor(() => expect(fixture.launchUpgrade).toHaveBeenCalledOnce(), { timeout: 5000 });
    const pending = await readHostUpdatePendingFile(fixture.pendingPath);
    if (!pending) throw new Error("Missing pending install");
    first.stop();
    const { startedAt: _startedAt, ...intent } = pending;
    await writeHostUpdateResultFile(fixture.resultPath, {
      ...intent,
      outcome: "rolled-back",
      step: "roll-back",
      failureReason: "health-check-failed",
      storeRestored: true,
      completedAt: decodeUtcTimestamp(fixture.clock()),
    });
    const interrupted = fixture.boot("0.1.0");
    const write = interrupted.stateStore.write.bind(interrupted.stateStore);
    vi.spyOn(interrupted.stateStore, "write").mockImplementation(async (state) => {
      if (when === "after") await write(state);
      throw new Error("Interrupted state write");
    });
    await expect(interrupted.service.reconcileStartupResult()).rejects.toThrow(
      "Interrupted state write",
    );
    expect(interrupted.service.isUpdateInFlight()).toBe(true);
    expect(await readHostUpdatePendingFile(fixture.pendingPath)).toEqual(pending);
    interrupted.stop();
    const recovered = fixture.boot("0.1.0");
    await recovered.service.reconcileStartupResult();
    expect(await recovered.stateStore.read()).toMatchObject({
      lastAppliedResultId: pending.requestId,
      failedInstall: { version: pending.toVersion, count: 1 },
      quarantinedVersions: [pending.toVersion],
    });
    expect(
      recovered.replay().filter((row) => row.eventName === HOST_UPDATE_STEP_EVENT_NAME),
    ).toHaveLength(1);
    expect(recovered.service.isUpdateInFlight()).toBe(false);
    expect(await readHostUpdatePendingFile(fixture.pendingPath)).toBeUndefined();
  });

  it("keeps a pending install reserved when an older result arrives at startup", async () => {
    const fixture = await setup();
    const host = fixture.boot("0.1.0");
    await host.connect(owner).post(schedule);
    fixture.advance(60);
    expect(await host.scheduler.tick()).toMatchObject({ kind: "install" });
    await vi.waitFor(() => expect(fixture.launchUpgrade).toHaveBeenCalledOnce(), { timeout: 5000 });
    const pending = await readHostUpdatePendingFile(fixture.pendingPath);
    if (!pending) throw new Error("Missing pending install");
    host.stop();
    const { startedAt: _startedAt, ...intent } = pending;
    const result = {
      ...intent,
      outcome: "rolled-back",
      step: "roll-back",
      failureReason: "health-check-failed",
      storeRestored: true,
      completedAt: decodeUtcTimestamp(fixture.clock()),
    } as const;
    const restarted = fixture.boot("0.1.0");
    const state = await restarted.stateStore.read();
    const history = restarted.replay();
    await writeHostUpdateResultFile(fixture.resultPath, {
      ...result,
      requestId: decodeAggregateId(randomUUID()),
      toVersion: "0.1.5",
    });
    await restarted.service.reconcileStartupResult();
    expect(await restarted.stateStore.read()).toEqual(state);
    await writeHostUpdateResultFile(fixture.resultPath, {
      ...intent,
      requestId: decodeAggregateId(randomUUID()),
      toVersion: "0.1.5",
      outcome: "updated",
      step: "install",
      completedAt: result.completedAt,
    });
    await restarted.service.reconcileStartupResult();
    expect(await readInstallationRecord(fixture.installRoot)).toMatchObject({
      record: { lastHealthyVersion: "0.1.0" },
    });
    expect(await restarted.stateStore.read()).toEqual(state);
    expect(restarted.replay()).toEqual(history);
    expect(await readHostUpdatePendingFile(fixture.pendingPath)).toEqual(pending);
    expect(restarted.service.isUpdateInFlight()).toBe(true);
    const client = restarted.connect(owner);
    const running = { state: "running", requestId: pending.requestId, storeMigration: true };
    expect(await client.post({ action: "status", requestId: pending.requestId })).toMatchObject(
      running,
    );
    expect((await restarted.service.inspect()).status).toMatchObject(running);
    const start = {
      action: "start",
      requestId: pending.requestId,
      expectedCurrentVersion: pending.fromVersion,
      targetVersion: pending.toVersion,
      drain: pending.drain,
    } as const;
    expect(await client.post(start)).toMatchObject(running);
    expect(
      await client.post({ ...start, requestId: decodeAggregateId(randomUUID()) }),
    ).toMatchObject({
      state: "refused",
      failureReason: "already-updating",
    });
    fixture.advance(60);
    expect(await restarted.scheduler.tick()).toEqual({ kind: "idle", reason: "update-in-flight" });
    await writeHostUpdateResultFile(fixture.resultPath, result);
    await expect.poll(() => restarted.service.isUpdateInFlight(), { timeout: 5000 }).toBe(false);
    expect(await readHostUpdatePendingFile(fixture.pendingPath)).toBeUndefined();
    expect(await client.post(start)).toMatchObject({ state: result.outcome });
    expect(fixture.launchUpgrade).toHaveBeenCalledOnce();
  });

  it.each(["updated", "rolled-back"] as const)(
    "waits for an explicit Work decision and reports one %s result after reconnect",
    async (outcome) => {
      const fixture = await setup();
      const { approval, answerApproval, launchUpgrade, fetchRelease } = fixture;
      const host = fixture.boot("0.1.0");
      const recorded = host.requests.record(approval);
      if (recorded.status !== "ok") throw new Error("Could not record fixture approval");
      const client = host.connect(owner);
      expect(decodeHostUpdateManagementSnapshot(await client.post(schedule))).toMatchObject({
        policy: schedule.policy,
        pendingApprovalCount: 1,
        history: [],
      });
      client.disconnect();
      expect(await host.scheduler.tick()).toMatchObject({
        kind: "defer",
        reason: "outside-window",
      });
      fixture.advance(60);
      expect(await host.scheduler.tick()).toMatchObject({
        kind: "defer",
        reason: "pending-approval",
      });
      expect(await host.stateStore.read()).toMatchObject({
        lastDeferredReason: "pending-approval",
      });
      expect(host.requests.lookup(approval.requestId)).toEqual(recorded.request);
      expect(answerApproval).not.toHaveBeenCalled();
      expect(launchUpgrade).not.toHaveBeenCalled();
      expect(host.drain.status()).toEqual({ state: "not-draining" });
      expect(await readHostUpdatePendingFile(fixture.pendingPath)).toBeUndefined();
      expect(host.replay()).toHaveLength(1);

      const decision = { kind: "approval", approved: false } as const;
      const resolved = await host.requests.resolve({
        kind: "resolve-work-request",
        requestId: approval.requestId,
        expectedVersion: recorded.request.version,
        resolution: decision,
      });
      expect(resolved).toMatchObject({
        status: "ok",
        request: { status: "resolved", resolution: decision },
      });
      expect(answerApproval).toHaveBeenCalledWith(
        expect.objectContaining({ requestId: callback, approved: false }),
      );
      const history = host.replay();

      expect(await host.scheduler.tick()).toEqual({
        kind: "install",
        version: "0.2.0",
        ring: "stable",
      });
      expect(await host.scheduler.tick()).toEqual({ kind: "idle", reason: "update-in-flight" });
      await vi.waitFor(() => expect(launchUpgrade).toHaveBeenCalledTimes(1), { timeout: 5000 });
      const [launch] = launchUpgrade.mock.calls[0] ?? [];
      if (!launch) throw new Error("No upgrade handoff");
      const context = await readHostUpdateContextFile(`${launch.updateContextPath}.claimed`);
      if (!context) throw new Error("Missing runner context");
      const {
        resultPath,
        claimRequired,
        cleanupWorkDir: _dir,
        cleanupLaunchdPlist: _plist,
        ...intent
      } = context;
      expect(claimRequired).toBe(true);
      expect(intent).toMatchObject({
        requestId: launch.requestId,
        fromVersion: "0.1.0",
        toVersion: "0.2.0",
        ring: "stable",
        storeMigration: true,
        drain: { kind: "wait", minutes: 1 },
      });
      expect(await readHostUpdatePendingFile(fixture.pendingPath)).toMatchObject(intent);
      expect(resultPath).toBe(fixture.resultPath);
      host.stop();

      // Simulate the detached runner's result, then reopen the original database and stores.
      const rolledBack = outcome === "rolled-back";
      const version = rolledBack ? "0.1.0" : "0.2.0";
      const step = rolledBack ? "roll-back" : "health-check";
      const failure = rolledBack
        ? { failureReason: "health-check-failed" as const, storeRestored: true }
        : {};
      const result = {
        ...intent,
        outcome,
        step,
        ...failure,
        completedAt: decodeUtcTimestamp(fixture.clock()),
      } as const;
      await writeHostUpdateResultFile(resultPath, result);
      const restarted = fixture.boot(version);
      await restarted.service.reconcileStartupResult();
      expect(await restarted.service.reconcileStartupResult()).toBeUndefined();
      expect(await readHostUpdatePendingFile(fixture.pendingPath)).toBeUndefined();
      const reconnected = restarted.connect(owner);
      const snapshot = decodeHostUpdateManagementSnapshot(
        await reconnected.post({ action: "inspect" }),
      );
      expect(snapshot).toMatchObject({
        runningVersion: version,
        policy: schedule.policy,
        pendingApprovalCount: 0,
        quarantinedVersions: rolledBack ? ["0.2.0"] : [],
        status: { requestId: intent.requestId, state: outcome, step, ...failure },
        history: [
          {
            requestId: intent.requestId,
            outcome: rolledBack ? "rolled-back" : "succeeded",
            step,
            ...failure,
          },
        ],
      });
      expect(
        decodeHostUpdateStatus(
          await reconnected.post({ action: "status", requestId: intent.requestId }),
        ),
      ).toEqual(snapshot.status);
      expect(
        decodeHostUpdateStatus(
          await reconnected.post({
            action: "start",
            requestId: intent.requestId,
            expectedCurrentVersion: intent.fromVersion,
            drain: intent.drain,
          }),
        ),
      ).toEqual(snapshot.status);
      expect(await readInstallationRecord(fixture.installRoot)).toMatchObject({
        status: "ok",
        record: { lastHealthyVersion: version, lastHealthyStoreVersion: rolledBack ? 1 : 2 },
      });
      fixture.advance(361);
      expect(await restarted.scheduler.tick()).toMatchObject(
        rolledBack
          ? { kind: "defer", reason: "quarantined" }
          : { kind: "idle", reason: "up-to-date" },
      );
      expect(restarted.requests.lookup(approval.requestId)).toMatchObject({
        status: "resolved",
        resolution: decision,
      });
      const replayed = restarted.replay();
      expect(replayed.slice(0, history.length)).toEqual(history);
      const updateEvents = replayed.slice(history.length);
      expect(updateEvents).toMatchObject([
        { eventName: HOST_UPDATE_REQUESTED_EVENT_NAME, aggregateId: intent.requestId },
        { eventName: HOST_UPDATE_STEP_EVENT_NAME, aggregateId: intent.requestId },
      ]);
      expectRedacted(JSON.stringify(updateEvents), fixture.dir);
      expect(fetchRelease).toHaveBeenCalledTimes(2);
      for (const [, init] of fetchRelease.mock.calls) {
        expect(init?.credentials).toBe("omit");
        expect(new Headers(init?.headers).has("authorization")).toBe(false);
      }
      expect(launchUpgrade).toHaveBeenCalledTimes(1);
      expect(answerApproval).toHaveBeenCalledTimes(1);

      restarted.stop();
      const again = fixture.boot(version);
      await again.service.reconcileStartupResult();
      const peer = again.connect(owner);
      const status = { action: "status", requestId: intent.requestId } as const;
      expect(
        await peer.post({ ...status, requestId: decodeAggregateId(randomUUID()) }),
      ).toMatchObject({
        state: "idle",
      });
      const known = decodeHostUpdateStatus(await peer.post(status));
      expect(known).toMatchObject({
        requestId: intent.requestId,
        state: outcome,
        step,
        ...failure,
        fromVersion: intent.fromVersion,
        toVersion: intent.toVersion,
        ring: intent.ring,
        drain: intent.drain,
      });
      expect(
        await peer.post({
          action: "start",
          requestId: intent.requestId,
          expectedCurrentVersion: intent.fromVersion,
          targetVersion: intent.toVersion,
          drain: intent.drain,
        }),
      ).toEqual(known);
      expect(
        await again.service.startUnattended({
          requestId: intent.requestId,
          expectedCurrentVersion: intent.fromVersion,
          version: intent.toVersion,
          ring: intent.ring,
        }),
      ).toEqual(known);
      expect(again.replay()).toEqual(replayed);
      const accounting = await again.stateStore.read();
      again.stop();

      // Cleanup can fail after the terminal event was committed.
      await writeHostUpdateResultFile(resultPath, result);
      await writeHostUpdatePendingFile(fixture.pendingPath, {
        ...intent,
        startedAt: decodeUtcTimestamp(fixture.clock()),
      });
      const redelivery = fixture.boot(version);
      await redelivery.service.reconcileStartupResult();
      expect(await redelivery.stateStore.read()).toEqual(accounting);
      expect(redelivery.replay()).toEqual(replayed);
      expect(await readHostUpdatePendingFile(fixture.pendingPath)).toBeUndefined();
      expect(redelivery.service.isUpdateInFlight()).toBe(false);
      expect(launchUpgrade).toHaveBeenCalledTimes(1);
    },
  );
});
