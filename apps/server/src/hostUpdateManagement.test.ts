import { createHash, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { AggregateId, decodeUtcTimestamp } from "@octant/contracts";
import { canonicalHeadlessReleaseBytes } from "@octant/domain";
import {
  encodeHeadlessArtifactManifest,
  encodeHeadlessArtifactSignature,
  HEADLESS_ARTIFACT_MANIFEST_FILENAME,
  HEADLESS_ARTIFACT_SIGNATURE_FILENAME,
  HostUpdatePolicyStore,
  HostUpdateStateStore,
  readInstallationRecord,
  signHeadlessArtifactManifest,
  writeHostUpdateResultFile,
  writeInstallationRecord,
  type HeadlessArtifactManifest,
} from "@octant/host-runtime";
import { Schema } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HostAutoUpdateScheduler } from "./hostAutoUpdateScheduler";
import { composeHostDataMap } from "./hostDataMap";
import { HostDrain } from "./hostDrain";
import { HostUpdateService } from "./hostUpdateService";
import { Journal } from "./persistence/journal";
import { applyMigrations, MIGRATIONS } from "./persistence/migrations";
import { createPhase1RuntimeRegistries } from "./persistence/runtimeRegistry";
import { openSqlite, type SqliteConnection } from "./persistence/sqlitePort";
import { createHeadlessBuilds } from "./shield/headlessBuilds";

const decodeAggregateId = Schema.decodeUnknownSync(AggregateId);
const NOW_ISO = "2026-12-18T12:00:00.000Z";
const NOW_MS = Date.parse(NOW_ISO);
const TARGET =
  process.platform === "darwin"
    ? "darwin-arm64"
    : process.arch === "arm64"
      ? "linux-arm64"
      : "linux-x64";

const tempDirs: string[] = [];
const connections: SqliteConnection[] = [];
afterEach(() => {
  while (connections.length > 0) {
    connections.pop()?.close();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "octant-upd-mgmt-"));
  tempDirs.push(dir);
  return dir;
}

function createJournal(dir: string) {
  const connection = openSqlite(join(dir, "octant.sqlite3"));
  connections.push(connection);
  applyMigrations(connection, MIGRATIONS, () => NOW_ISO);
  const registries = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    projections: registries.projections,
    registry: registries.events,
    clock: () => NOW_ISO,
  });
  return { connection, journal };
}

function makeKeyPair() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return {
    publicKeyBase64: publicKey.export({ type: "spki", format: "der" }).toString("base64"),
    privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    privateKeyBase64: privateKey.export({ type: "pkcs8", format: "der" }).toString("base64"),
  };
}

function tarHeader(name: string, size: number, typeFlag: "0" | "5"): Buffer {
  const header = Buffer.alloc(512, 0);
  header.write(name, 0, Math.min(name.length, 100), "utf8");
  header.write(typeFlag === "5" ? "0000755\0" : "0000644\0", 100, 8, "ascii");
  header.write("0000000\0", 108, 8, "ascii");
  header.write("0000000\0", 116, 8, "ascii");
  header.write(`${size.toString(8).padStart(11, "0")}\0`, 124, 12, "ascii");
  header.write("00000000000\0", 136, 12, "ascii");
  header.write("        ", 148, 8, "ascii");
  header.write(typeFlag, 156, 1, "ascii");
  header.write("ustar\0", 257, 6, "ascii");
  header.write("00", 263, 2, "ascii");
  let sum = 0;
  for (let i = 0; i < 512; i += 1) sum += header[i] ?? 0;
  header.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148, 8, "ascii");
  return header;
}

function buildAllComponents(version: string) {
  const specs: ReadonlyArray<{
    readonly path: string;
    readonly role: HeadlessArtifactManifest["components"][number]["role"];
    readonly versioned: boolean;
    readonly content: Buffer;
  }> = [
    {
      path: "bin/octant",
      role: "cli",
      versioned: true,
      content: Buffer.from(`#!/bin/sh\necho ${version}\n`),
    },
    {
      path: "server/index.js",
      role: "server",
      versioned: true,
      content: Buffer.from(`// ${version}\n`),
    },
    {
      path: "web/index.html",
      role: "web-assets",
      versioned: true,
      content: Buffer.from(`<html>${version}</html>`),
    },
    {
      path: "native/addon.node",
      role: "native-module",
      versioned: false,
      content: Buffer.from("n"),
    },
    {
      path: "migrations/001.sql",
      role: "migrations",
      versioned: false,
      content: Buffer.from("select 1;"),
    },
    { path: "NOTICES.txt", role: "notices", versioned: false, content: Buffer.from("ok") },
    {
      path: "templates/octant.service",
      role: "service-template",
      versioned: false,
      content: Buffer.from("[Unit]\n"),
    },
    { path: "runtime/bun", role: "runtime", versioned: false, content: Buffer.from("#!/bin/sh\n") },
  ];
  return specs;
}

function buildSignedTarball(input: {
  readonly version: string;
  readonly ring: "stable" | "candidate" | "preview";
  readonly storeVersion: number;
  readonly privateKeyPem: string;
  readonly privateKeyBase64: string;
}) {
  const [platform, arch] = TARGET.split("-") as ["linux" | "darwin", "x64" | "arm64"];
  const specs = buildAllComponents(input.version);
  const manifest: HeadlessArtifactManifest = {
    schemaVersion: 1,
    product: "octant",
    artifactVersion: input.version,
    target: { platform, arch },
    wireVersion: "1",
    storeVersion: input.storeVersion,
    components: specs.map((s) => ({
      path: s.path,
      role: s.role,
      sha256: createHash("sha256").update(s.content).digest("hex"),
      byteLength: s.content.byteLength,
      ...(s.versioned ? { version: input.version } : {}),
    })),
  };
  const manifestBytes = Buffer.from(encodeHeadlessArtifactManifest(manifest), "utf8");
  const sig = signHeadlessArtifactManifest(manifest, input.ring, input.privateKeyBase64);
  const sigBytes = Buffer.from(encodeHeadlessArtifactSignature(sig), "utf8");
  const prefix = `octant-${input.version}-${TARGET}`;
  const blocks: Buffer[] = [];
  const addFile = (rel: string, data: Buffer) => {
    blocks.push(tarHeader(`${prefix}/${rel}`, data.byteLength, "0"));
    blocks.push(data);
    const pad = (512 - (data.byteLength % 512)) % 512;
    if (pad > 0) blocks.push(Buffer.alloc(pad, 0));
  };
  blocks.push(tarHeader(`${prefix}/`, 0, "5"));
  for (const dir of ["bin", "server", "web", "native", "migrations", "templates", "runtime"]) {
    blocks.push(tarHeader(`${prefix}/${dir}/`, 0, "5"));
  }
  for (const s of specs) addFile(s.path, s.content);
  addFile(HEADLESS_ARTIFACT_MANIFEST_FILENAME, manifestBytes);
  addFile(HEADLESS_ARTIFACT_SIGNATURE_FILENAME, sigBytes);
  blocks.push(Buffer.alloc(1024, 0));
  const tarBytes = gzipSync(Buffer.concat(blocks));
  const sha256 = createHash("sha256").update(tarBytes).digest("hex");
  const url = `https://updates.octant.example/v${input.version}/${prefix}.tar.gz`;
  const canonical = canonicalHeadlessReleaseBytes({
    product: "octant",
    ring: input.ring,
    target: TARGET,
    version: input.version as never,
    releasedAt: decodeUtcTimestamp(NOW_ISO),
    url,
    sha256,
  });
  const signature = sign(null, Buffer.from(canonical), input.privateKeyPem).toString("base64");
  const feedDocument = {
    schemaVersion: 1,
    release: {
      product: "octant",
      ring: input.ring,
      target: TARGET,
      version: input.version,
      releasedAt: NOW_ISO,
      url,
      sha256,
    },
    signature,
  };
  return { tarBytes, sha256, url, feedDocument, manifestBytes, sigBytes };
}

function installRetainedVersion(
  installRoot: string,
  version: string,
  storeVersion: number,
  makeCurrent: boolean,
) {
  const [platform, arch] = TARGET.split("-") as ["linux" | "darwin", "x64" | "arm64"];
  const versionDir = join(installRoot, "versions", version);
  const specs = buildAllComponents(version);
  for (const dir of ["bin", "server", "web", "native", "migrations", "templates", "runtime"]) {
    mkdirSync(join(versionDir, dir), { recursive: true });
  }
  for (const s of specs) {
    writeFileSync(join(versionDir, s.path), s.content);
  }
  chmodSync(join(versionDir, "bin", "octant"), 0o755);
  const manifest: HeadlessArtifactManifest = {
    schemaVersion: 1,
    product: "octant",
    artifactVersion: version,
    target: { platform, arch },
    wireVersion: "1",
    storeVersion,
    components: specs.map((s) => ({
      path: s.path,
      role: s.role,
      sha256: createHash("sha256").update(s.content).digest("hex"),
      byteLength: s.content.byteLength,
      ...(s.versioned ? { version } : {}),
    })),
  };
  writeFileSync(
    join(versionDir, HEADLESS_ARTIFACT_MANIFEST_FILENAME),
    encodeHeadlessArtifactManifest(manifest),
  );
  if (makeCurrent) {
    rmSync(join(installRoot, "current"), { force: true });
    symlinkSync(versionDir, join(installRoot, "current"));
  }
}

describe("host update management, policy, rollback and unattended scheduler", () => {
  it("refuses externally managed installations across capabilities, setPolicy and prepare", async () => {
    const dir = makeTempDir();
    const { connection, journal } = createJournal(dir);
    const installRoot = join(dir, "install");
    mkdirSync(installRoot, { recursive: true, mode: 0o700 });
    await writeInstallationRecord(installRoot, {
      schemaVersion: 1,
      owner: "package-manager",
      origin: "deb",
      packageManager: "apt",
      installedAt: NOW_ISO,
      updatedAt: NOW_ISO,
    });
    const policyStore = new HostUpdatePolicyStore({ path: join(dir, "policy.json") });
    const stateStore = new HostUpdateStateStore({ path: join(dir, "state.json") });
    const builds = createHeadlessBuilds({ folder: join(dir, "builds") });
    const service = new HostUpdateService({
      hostKind: "headless",
      currentVersion: () => "0.1.0",
      currentRing: () => "stable",
      platform: process.platform,
      arch: process.arch,
      uid: process.getuid?.() ?? 0,
      stateDirectory: dir,
      installRoot,
      resultPath: join(dir, "result.json"),
      pendingPath: join(dir, "pending.json"),
      builds,
      policyStore,
      stateStore,
      drain: new HostDrain({ now: () => NOW_MS }),
      connection,
      journal,
      clock: () => NOW_ISO,
      uuid: randomUUID,
    });

    const caps = await service.capabilities();
    expect(caps.owner).toBe("package-manager");
    expect(caps.canSelfUpdate).toBe(false);
    expect(caps.canChangePolicy).toBe(false);
    expect(caps.canRollback).toBe(false);
    expect(caps.skipReason).toContain("apt");

    const policyRes = await service.setPolicy({ mode: "install-when-idle" });
    expect(policyRes.ok).toBe(false);
    if (!policyRes.ok) expect(policyRes.statusCode).toBe(409);

    const prep = await service.handle({
      action: "prepare",
      requestId: decodeAggregateId(randomUUID()),
      expectedCurrentVersion: "0.1.0",
    });
    expect(prep.state).toBe("refused");
    expect(prep.failureReason).toBe("externally-managed");
  });

  it("defers unattended updates when drain times out or approvals are pending and aborts swap if disposed", async () => {
    const dir = makeTempDir();
    const { connection, journal } = createJournal(dir);
    const keys = makeKeyPair();
    const build = buildSignedTarball({
      version: "0.2.0",
      ring: "stable",
      storeVersion: 1,
      privateKeyPem: keys.privateKeyPem,
      privateKeyBase64: keys.privateKeyBase64,
    });
    const buildsDir = join(dir, "builds");
    mkdirSync(buildsDir, { recursive: true, mode: 0o700 });
    writeFileSync(join(buildsDir, `octant-0.2.0-${TARGET}.tar.gz`), build.tarBytes);
    const installRoot = join(dir, "install");
    await writeInstallationRecord(installRoot, {
      schemaVersion: 1,
      owner: "self-managed",
      origin: "installer-script",
      ring: "stable",
      installedAt: NOW_ISO,
      updatedAt: NOW_ISO,
    });
    const builds = createHeadlessBuilds({
      folder: buildsDir,
      trustedKeys: { stable: [keys.publicKeyBase64], candidate: [], preview: [] },
    });
    const launchSpy = vi.fn(async () => ({ status: "launched" as const }));
    let lifted = 0;
    const service = new HostUpdateService({
      hostKind: "headless",
      currentVersion: () => "0.1.0",
      currentRing: () => "stable",
      platform: process.platform,
      arch: process.arch,
      uid: process.getuid?.() ?? 0,
      stateDirectory: dir,
      installRoot,
      resultPath: join(dir, "result.json"),
      pendingPath: join(dir, "pending.json"),
      builds,
      workCounts: () => ({ active: 1, pendingApprovals: 0 }),
      drain: {
        enter: () => ({ state: "draining", running: 1, startedAt: NOW_ISO, deadlineAt: NOW_ISO }),
        lift: () => {
          lifted += 1;
        },
        status: () => ({ state: "timed-out", running: 1, startedAt: NOW_ISO, deadlineAt: NOW_ISO }),
      },
      connection,
      journal,
      clock: () => NOW_ISO,
      uuid: randomUUID,
      sleep: async () => undefined,
      readInstalledStoreVersion: async () => 1,
      launchUpgrade: launchSpy,
    });

    const reqId = decodeAggregateId(randomUUID());
    await service.handle({
      action: "start",
      requestId: reqId,
      expectedCurrentVersion: "0.1.0",
      drain: { kind: "wait", minutes: 1 },
      deferOnTimeout: true,
    });
    for (let i = 0; i < 40; i += 1) {
      const s = await service.handle({ action: "status", requestId: reqId });
      if (s.state === "deferred") break;
      await new Promise((r) => setTimeout(r, 10));
    }
    const finalStatus = await service.handle({ action: "status", requestId: reqId });
    expect(finalStatus.state).toBe("deferred");
    expect(finalStatus.failureReason).toBe("deferred-busy");
    expect(lifted).toBeGreaterThan(0);
    expect(launchSpy).not.toHaveBeenCalled();

    // Dispose mid-drain does not launch an upgrade even without deferOnTimeout.
    const disposeReqId = decodeAggregateId(randomUUID());
    let disposeDrainCalls = 0;
    const service2 = new HostUpdateService({
      hostKind: "headless",
      currentVersion: () => "0.1.0",
      currentRing: () => "stable",
      platform: process.platform,
      arch: process.arch,
      uid: process.getuid?.() ?? 0,
      stateDirectory: dir,
      installRoot,
      resultPath: join(dir, "result2.json"),
      pendingPath: join(dir, "pending2.json"),
      builds,
      drain: {
        enter: () => ({ state: "draining", running: 1, startedAt: NOW_ISO, deadlineAt: NOW_ISO }),
        lift: () => undefined,
        status: () => {
          disposeDrainCalls += 1;
          if (disposeDrainCalls === 2) service2.dispose();
          return { state: "draining", running: 1, startedAt: NOW_ISO, deadlineAt: NOW_ISO };
        },
      },
      connection,
      journal,
      clock: () => NOW_ISO,
      uuid: randomUUID,
      sleep: async () => undefined,
      readInstalledStoreVersion: async () => 1,
      launchUpgrade: launchSpy,
    });
    await service2.handle({
      action: "start",
      requestId: disposeReqId,
      expectedCurrentVersion: "0.1.0",
      drain: { kind: "wait", minutes: 5 },
    });
    await new Promise((r) => setTimeout(r, 30));
    expect(launchSpy).not.toHaveBeenCalled();
  });

  it("validates timezone, persists policy, records healthy version, quarantines rollbacks, and enforces rollback store compatibility", async () => {
    const dir = makeTempDir();
    const { connection, journal } = createJournal(dir);
    const installRoot = join(dir, "install");
    installRetainedVersion(installRoot, "0.1.0", 2, false);
    installRetainedVersion(installRoot, "0.2.0", 2, true);
    await writeInstallationRecord(installRoot, {
      schemaVersion: 1,
      owner: "self-managed",
      origin: "installer-script",
      ring: "stable",
      installedAt: NOW_ISO,
      updatedAt: NOW_ISO,
      lastHealthyVersion: "0.1.0",
    });
    const policyStore = new HostUpdatePolicyStore({ path: join(dir, "policy.json") });
    const stateStore = new HostUpdateStateStore({ path: join(dir, "state.json") });
    const builds = createHeadlessBuilds({ folder: join(dir, "builds") });
    const resultPath = join(dir, "result.json");
    const launched: Array<{ readonly mode?: string; readonly targetVersion?: string }> = [];
    const service = new HostUpdateService({
      hostKind: "headless",
      currentVersion: () => "0.2.0",
      currentRing: () => "stable",
      platform: process.platform,
      arch: process.arch,
      uid: process.getuid?.() ?? 0,
      stateDirectory: dir,
      installRoot,
      resultPath,
      pendingPath: join(dir, "pending.json"),
      builds,
      policyStore,
      stateStore,
      drain: new HostDrain({ now: () => NOW_MS }),
      connection,
      journal,
      clock: () => NOW_ISO,
      uuid: randomUUID,
      sleep: async () => undefined,
      launchUpgrade: async (input) => {
        launched.push({
          ...(input.mode === undefined ? {} : { mode: input.mode }),
          ...(input.targetVersion === undefined ? {} : { targetVersion: input.targetVersion }),
        });
        return { status: "launched" };
      },
    });

    const badTz = await service.setPolicy({
      mode: "scheduled",
      maintenanceWindow: {
        startHour: 3,
        startMinute: 0,
        durationMinutes: 60,
        timeZone: "Not/A_Zone",
      },
    });
    expect(badTz.ok).toBe(false);
    if (!badTz.ok) expect(badTz.statusCode).toBe(400);

    const goodPolicy = await service.setPolicy({
      mode: "scheduled",
      ring: "preview",
      maintenanceWindow: {
        startHour: 3,
        startMinute: 0,
        durationMinutes: 60,
        timeZone: "Europe/Oslo",
      },
    });
    expect(goodPolicy.ok).toBe(true);
    expect(service.cachedPolicyMode()).toBe("scheduled");

    const mapAuto = composeHostDataMap({
      hostId: "h1",
      serviceMode: "service",
      autoUpdateMode: "scheduled",
    });
    const mapAutoEntry = mapAuto.host.outbound.find(
      (o) => o.kind === "known" && o.category === "update-checks",
    );
    expect(mapAutoEntry?.kind === "known" ? mapAutoEntry.purpose : undefined).toContain(
      "scheduled",
    );
    const mapManual = composeHostDataMap({
      hostId: "h1",
      serviceMode: "service",
      autoUpdateMode: "manual",
    });
    const mapManualEntry = mapManual.host.outbound.find(
      (o) => o.kind === "known" && o.category === "update-checks",
    );
    expect(mapManualEntry?.kind === "known" ? mapManualEntry.purpose : undefined).toContain(
      "No automatic check runs.",
    );

    const snap = await service.inspect();
    expect(snap.rollbackCandidate?.version).toBe("0.1.0");
    expect(snap.rollbackCandidate?.compatible).toBe(true);

    // Rolled-back result quarantines the failed version; clearQuarantine clears it.
    await writeHostUpdateResultFile(resultPath, {
      schemaVersion: 1,
      requestId: decodeAggregateId(randomUUID()),
      actor: { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000001" as never },
      hostKind: "headless",
      fromVersion: "0.2.0",
      toVersion: "0.3.0",
      ring: "stable",
      drain: { kind: "wait", minutes: 1 },
      storeMigration: false,
      outcome: "rolled-back",
      step: "roll-back",
      failureReason: "health-check-failed",
      completedAt: decodeUtcTimestamp(NOW_ISO),
    });
    await service.reconcileStartupResult();
    expect((await service.inspect()).quarantinedVersions).toContain("0.3.0");
    expect((await service.clearQuarantine("0.3.0")).quarantinedVersions).toEqual([]);

    // Successful update records healthy installation version.
    await writeHostUpdateResultFile(resultPath, {
      schemaVersion: 1,
      requestId: decodeAggregateId(randomUUID()),
      actor: { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000001" as never },
      hostKind: "headless",
      fromVersion: "0.1.0",
      toVersion: "0.2.0",
      ring: "stable",
      drain: { kind: "wait", minutes: 1 },
      storeMigration: false,
      outcome: "updated",
      step: "health-check",
      completedAt: decodeUtcTimestamp(NOW_ISO),
    });
    await service.reconcileStartupResult();
    const rec = await readInstallationRecord(installRoot);
    expect(rec.status === "ok" ? rec.record.lastHealthyVersion : undefined).toBe("0.2.0");

    // Compatible rollback launches out-of-service rollback runner.
    const rbStatus = await service.rollback({
      requestId: decodeAggregateId(randomUUID()),
      expectedCurrentVersion: "0.2.0",
      targetVersion: "0.1.0",
      drain: { kind: "stop-now" },
    });
    expect(rbStatus.state).toBe("running");
    for (let i = 0; i < 40 && launched.length === 0; i += 1) {
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(launched[0]).toEqual({ mode: "rollback", targetVersion: "0.1.0" });
  });

  it("keeps HostAutoUpdateScheduler silent in manual mode and avoids installing when busy", async () => {
    const dir = makeTempDir();
    const installRoot = join(dir, "install");
    await writeInstallationRecord(installRoot, {
      schemaVersion: 1,
      owner: "self-managed",
      origin: "installer-script",
      ring: "stable",
      installedAt: NOW_ISO,
      updatedAt: NOW_ISO,
    });
    const policyStore = new HostUpdatePolicyStore({ path: join(dir, "policy.json") });
    const stateStore = new HostUpdateStateStore({ path: join(dir, "state.json") });
    const checkSpy = vi.fn(async () => ({
      status: "available" as const,
      version: "0.2.0",
      ring: "stable" as const,
      storeVersion: 1,
      downloaded: true,
    }));
    const startSpy = vi.fn(async () => ({
      hostKind: "headless" as const,
      state: "running" as const,
      fromVersion: "0.1.0",
    }));
    let active = 1;
    const scheduler = new HostAutoUpdateScheduler({
      host: {
        hostId: "host-1",
        installRoot,
        currentVersion: () => "0.1.0",
        readInstalledStoreVersion: async () => 1,
        workCounts: () => ({ active, pendingApprovals: 0 }),
        isUpdateInFlight: () => false,
        checkAndDownload: checkSpy,
        startUnattendedInstall: startSpy,
      },
      policyStore,
      stateStore,
      nowMs: () => NOW_MS,
      maxJitterMs: 0,
    });

    expect((await scheduler.tick()).kind).toBe("idle");
    expect(checkSpy).not.toHaveBeenCalled();

    await policyStore.update({ mode: "install-when-idle", ring: "stable" });
    const busyDecision = await scheduler.tick();
    expect(busyDecision.kind).toBe("defer");
    expect(startSpy).not.toHaveBeenCalled();

    active = 0;
    const idleDecision = await scheduler.tick();
    expect(idleDecision.kind).toBe("install");
    expect(startSpy).toHaveBeenCalledTimes(1);
  });

  it.each(["manual", "pinned", "notify", "download", "install-when-idle", "scheduled"] as const)(
    "preserves %s policy and offline retry timing across disconnected restarts",
    async (mode) => {
      const dir = makeTempDir();
      const installRoot = join(dir, "install");
      await writeInstallationRecord(installRoot, {
        schemaVersion: 1,
        owner: "self-managed",
        origin: "installer-script",
        ring: "stable",
        installedAt: NOW_ISO,
        updatedAt: NOW_ISO,
      });
      const path = join(dir, "policy.json");
      const policyStore = new HostUpdatePolicyStore({ path });
      await policyStore.update({
        mode,
        ...(mode === "scheduled"
          ? {
              maintenanceWindow: {
                timeZone: "UTC",
                startHour: 12,
                startMinute: 0,
                durationMinutes: 15,
              },
            }
          : {}),
        ...(mode === "pinned" ? { pinnedVersion: "0.1.0" } : {}),
      });
      let now = NOW_MS;
      let offline = true;
      const checkAndDownload = vi.fn(async ({ download }: { readonly download: boolean }) =>
        offline
          ? { status: "failed" as const }
          : {
              status: "available" as const,
              version: "0.2.0",
              ring: "stable" as const,
              storeVersion: 1,
              downloaded: download,
            },
      );
      const startUnattendedInstall = vi.fn(async () => ({
        hostKind: "headless" as const,
        state: "running" as const,
        fromVersion: "0.1.0",
      }));
      const tickAfterBoot = () =>
        new HostAutoUpdateScheduler({
          policyStore: new HostUpdatePolicyStore({ path }),
          stateStore: new HostUpdateStateStore({ path: join(dir, "state.json") }),
          nowMs: () => now,
          maxJitterMs: 0,
          host: {
            hostId: "isolated",
            installRoot,
            currentVersion: () => "0.1.0",
            readInstalledStoreVersion: async () => 1,
            workCounts: () => ({ active: 0, pendingApprovals: 0 }),
            isUpdateInFlight: () => false,
            checkAndDownload,
            startUnattendedInstall,
          },
        }).tick();
      if (mode === "manual" || mode === "pinned") {
        for (const offset of [0, 48, -48]) {
          now = NOW_MS + offset * 3600_000;
          expect(await tickAfterBoot()).toEqual({ kind: "idle", reason: mode });
        }
        expect(checkAndDownload).not.toHaveBeenCalled();
        expect(startUnattendedInstall).not.toHaveBeenCalled();
        if (mode === "manual") return;
        await policyStore.update({ mode: "install-when-idle", pinnedVersion: null });
        now = NOW_MS;
      }
      expect(await tickAfterBoot()).toMatchObject({ kind: "check" });
      offline = false;
      now += 4 * 60_000;
      expect(await tickAfterBoot()).toMatchObject({ kind: "idle", reason: "backoff" });
      expect(checkAndDownload).toHaveBeenCalledOnce();
      now += 12 * 60_000;
      const next = await tickAfterBoot();
      expect(checkAndDownload).toHaveBeenCalledTimes(2);
      expect(checkAndDownload).toHaveBeenLastCalledWith({
        ring: "stable",
        download: mode !== "notify",
      });
      if (mode === "download" || mode === "notify") {
        expect(next).toMatchObject({ kind: "defer", reason: mode + "-only" });
        expect(startUnattendedInstall).not.toHaveBeenCalled();
        if (mode === "download") {
          // Losing the staged archive before a restart must not turn an
          // offline host into a new feed attempt on every scheduler tick.
          offline = true;
          now += 60_000;
          expect(await tickAfterBoot()).toMatchObject({ kind: "download" });
          now += 60_000;
          expect(await tickAfterBoot()).toMatchObject({ kind: "idle", reason: "backoff" });
          expect(checkAndDownload).toHaveBeenCalledTimes(3);
        }
        return;
      }
      if (mode === "scheduled") {
        expect(next).toMatchObject({ kind: "defer", reason: "outside-window" });
        expect(startUnattendedInstall).not.toHaveBeenCalled();
        now = NOW_MS + 24 * 3600_000;
        expect(await tickAfterBoot()).toMatchObject({ kind: "install" });
      } else expect(next).toMatchObject({ kind: "install" });
      expect(startUnattendedInstall).toHaveBeenCalledOnce();
    },
  );

  it("cancels unattended installation if policy switches to manual or pinned mid-download", async () => {
    for (const nextMode of ["manual", "pinned"] as const) {
      const dir = makeTempDir();
      const installRoot = join(dir, "install");
      await writeInstallationRecord(installRoot, {
        schemaVersion: 1,
        owner: "self-managed",
        origin: "installer-script",
        ring: "stable",
        installedAt: NOW_ISO,
        updatedAt: NOW_ISO,
      });
      const policyStore = new HostUpdatePolicyStore({ path: join(dir, "policy.json") });
      const stateStore = new HostUpdateStateStore({ path: join(dir, "state.json") });
      await policyStore.update({ mode: "install-when-idle", ring: "stable" });
      const startSpy = vi.fn(async () => ({
        hostKind: "headless" as const,
        state: "running" as const,
        fromVersion: "0.1.0",
      }));
      const scheduler = new HostAutoUpdateScheduler({
        host: {
          hostId: "host-race",
          installRoot,
          currentVersion: () => "0.1.0",
          readInstalledStoreVersion: async () => 1,
          workCounts: () => ({ active: 0, pendingApprovals: 0 }),
          isUpdateInFlight: () => false,
          checkAndDownload: async () => {
            await policyStore.update(
              nextMode === "pinned"
                ? { mode: "pinned", pinnedVersion: "0.1.0" }
                : { mode: "manual" },
            );
            return {
              status: "available" as const,
              version: "0.2.0",
              ring: "stable" as const,
              storeVersion: 1,
              downloaded: true,
            };
          },
          startUnattendedInstall: startSpy,
        },
        policyStore,
        stateStore,
        nowMs: () => NOW_MS,
        maxJitterMs: 0,
      });
      const decision = await scheduler.tick();
      expect(decision.kind).toBe("idle");
      expect(startSpy).not.toHaveBeenCalled();
    }
  });
});
