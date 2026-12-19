import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  desktopIdentity,
  encodeHeadlessArtifactManifest,
  HEADLESS_ARTIFACT_MANIFEST_FILENAME,
  HostUpdatePolicyStore,
  hostUpdatePolicyPath,
  resolveHostRuntimePaths,
  writeInstallationRecord,
  type HeadlessArtifactManifest,
} from "@octant/host-runtime";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createInMemoryDeviceKeyStore } from "@octant/client-runtime/remote-pairing-client";
import { HostUpdateClientError } from "@octant/client-runtime/host-update-client";
import { runCli } from "./cli";
import { openAuthenticatedRemoteHostPort } from "./cliRemoteSession";
import { rollbackHeadlessArtifact } from "./artifactInstall";
import { resolveDoctorCliCommand, runDoctorCliCommand } from "./doctorCommand";
import {
  HOST_CLI_EXIT,
  resolveRemoteHostCliCommand,
  runRemoteHostCliCommand,
  type PairedHostDescriptor,
} from "./remoteHostCommand";
import { resolveUpCliCommand, runOwnedHeadlessUninstall, runUpCliCommand } from "./upCommand";
import { resolveUpdateCliCommand, runUpdateCliCommand } from "./updateCommand";
import { applyUpdateStorageCleanup, planUpdateStorageCleanup } from "./updateStorageCleanup";

const NOW_ISO = "2026-12-18T12:00:00.000Z";
const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "octant-cli-hl-"));
  tempDirs.push(dir);
  return dir;
}

function bufferWriter() {
  let text = "";
  return {
    writer: {
      write(chunk: string) {
        text += chunk;
      },
    },
    read: () => text,
  };
}

function writeVersion(
  installRoot: string,
  version: string,
  storeVersion: number,
  mtimeSec?: number,
) {
  const dir = join(installRoot, "versions", version);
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
  for (const sub of ["bin", "server", "web", "native", "migrations", "templates", "runtime"]) {
    mkdirSync(join(dir, sub), { recursive: true });
  }
  for (const s of specs) writeFileSync(join(dir, s.path), s.content);
  chmodSync(join(dir, "bin", "octant"), 0o755);
  const manifest: HeadlessArtifactManifest = {
    schemaVersion: 1,
    product: "octant",
    artifactVersion: version,
    target: { platform: "linux", arch: "x64" },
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
    join(dir, HEADLESS_ARTIFACT_MANIFEST_FILENAME),
    encodeHeadlessArtifactManifest(manifest),
  );
  if (mtimeSec !== undefined) {
    const d = new Date(mtimeSec * 1000);
    utimesSync(dir, d, d);
  }
  return dir;
}

function makePaths(root: string) {
  const dataDir = join(root, "data");
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  return resolveHostRuntimePaths({
    env: { OCTANT_DATA_DIR: dataDir },
    platform: "linux",
    home: root,
    temporaryDirectory: join(root, "tmp"),
    uid: process.getuid?.() ?? 0,
  });
}

describe("headless CLI commands", () => {
  it("keeps active, last healthy fallback, pinned version, and backups during update storage cleanup", async () => {
    const root = makeTempDir();
    const installRoot = join(root, "install");
    const cacheDir = join(root, "cache");
    mkdirSync(join(installRoot, "staging", "stale-1"), { recursive: true });
    mkdirSync(join(installRoot, "staging", "in-flight"), { recursive: true });
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(join(installRoot, "staging", "stale-1", "junk"), "abc");
    writeVersion(installRoot, "0.1.0", 1, 100);
    writeVersion(installRoot, "0.2.0", 1, 200);
    writeVersion(installRoot, "0.3.0", 1, 300);
    const v4 = writeVersion(installRoot, "0.4.0", 1, 400);
    symlinkSync(v4, join(installRoot, "current"));
    await writeInstallationRecord(installRoot, {
      schemaVersion: 1,
      owner: "self-managed",
      origin: "installer-script",
      installedAt: NOW_ISO,
      updatedAt: NOW_ISO,
      lastHealthyVersion: "0.2.0",
    });
    writeFileSync(join(cacheDir, "octant-0.1.0-linux-x64.tar.gz"), "old");
    writeFileSync(join(cacheDir, "octant-0.4.0-linux-x64.tar.gz"), "active");
    writeFileSync(join(cacheDir, ".download-active"), "tmp");
    writeFileSync(join(cacheDir, "unrelated.txt"), "keep");

    const plan = await planUpdateStorageCleanup({
      installRoot,
      cacheDirectory: cacheDir,
      pinnedVersion: "0.3.0",
      inFlightStagingNames: new Set(["in-flight"]),
    });
    expect(plan.retainedVersions.map((v) => v.version).sort()).toEqual(["0.2.0", "0.3.0", "0.4.0"]);
    expect(plan.removals.map((r) => r.label).sort()).toEqual([
      "0.1.0",
      "octant-0.1.0-linux-x64.tar.gz",
      "stale-1",
    ]);

    await applyUpdateStorageCleanup(plan);
    expect(existsSync(join(installRoot, "versions", "0.1.0"))).toBe(false);
    expect(existsSync(join(installRoot, "versions", "0.2.0"))).toBe(true);
    expect(existsSync(join(installRoot, "versions", "0.3.0"))).toBe(true);
    expect(existsSync(join(installRoot, "versions", "0.4.0"))).toBe(true);
    expect(existsSync(join(installRoot, "staging", "in-flight"))).toBe(true);
    expect(existsSync(join(cacheDir, ".download-active"))).toBe(true);
    expect(existsSync(join(cacheDir, "unrelated.txt"))).toBe(true);
  });

  it("rolls back only when store version matches and restores previous link on failed health check", async () => {
    const root = makeTempDir();
    const installRoot = join(root, "install");
    writeVersion(installRoot, "0.1.0", 1);
    const v2 = writeVersion(installRoot, "0.2.0", 2);
    symlinkSync(v2, join(installRoot, "current"));
    const ports = {
      requestOwnerBackup: async () => undefined,
      requestOwnerStop: async () => true,
      acquireMaintenanceOwner: async () => ({ release: async () => undefined }),
      startService: async () => undefined,
      stopService: async () => undefined,
      observeHealth: async () => "ready" as const,
      restoreStore: async () => undefined,
    };
    await expect(
      rollbackHeadlessArtifact({
        installRoot,
        targetVersion: "0.1.0",
        runtime: { platform: "linux", arch: "x64", wireVersion: "1" },
        signature: { kind: "self-built" },
        ports,
      }),
    ).rejects.toThrow(/store version/);

    const v3 = writeVersion(installRoot, "0.3.0", 2);
    rmSync(join(installRoot, "current"), { force: true });
    symlinkSync(v3, join(installRoot, "current"));
    const failedHealth = await rollbackHeadlessArtifact({
      installRoot,
      targetVersion: "0.2.0",
      runtime: { platform: "linux", arch: "x64", wireVersion: "1" },
      signature: { kind: "self-built" },
      ports: { ...ports, observeHealth: async () => "unready" },
    });
    expect(failedHealth.outcome).toBe("rolled-back");
    expect(readlinkSync(join(installRoot, "current"))).toBe(v3);
  });

  it("refuses `octant up` non-interactively without --yes/--local-only and never opens pairing from --yes alone", async () => {
    const root = makeTempDir();
    const paths = makePaths(root);
    const installRoot = join(root, "install");
    await writeInstallationRecord(installRoot, {
      schemaVersion: 1,
      owner: "self-managed",
      origin: "installer-script",
      installedAt: NOW_ISO,
      updatedAt: NOW_ISO,
    });
    const out = bufferWriter();
    const err = bufferWriter();
    const pairSpy = vi.fn(async () => 0);
    const startSpy = vi.fn(async () => 0);
    const cmdNoYes = resolveUpCliCommand([], {});
    expect(cmdNoYes).toBeDefined();
    if (cmdNoYes === undefined) return;
    const code1 = await runUpCliCommand({
      command: cmdNoYes,
      paths,
      installRoot,
      home: root,
      platform: "darwin",
      arch: "arm64",
      interactive: false,
      stdout: out.writer,
      stderr: err.writer,
      enableAndStart: startSpy,
      runPairing: pairSpy,
    });
    expect(code1).toBe(2);
    expect(startSpy).not.toHaveBeenCalled();

    const cmdYes = resolveUpCliCommand([], { yes: true, json: true });
    expect(cmdYes).toBeDefined();
    if (cmdYes === undefined) return;
    const out2 = bufferWriter();
    const code2 = await runUpCliCommand({
      command: cmdYes,
      paths,
      installRoot,
      home: root,
      platform: "darwin",
      arch: "arm64",
      interactive: false,
      stdout: out2.writer,
      stderr: err.writer,
      enableAndStart: startSpy,
      runPairing: pairSpy,
    });
    expect(code2).toBe(0);
    expect(pairSpy).not.toHaveBeenCalled();
    expect(JSON.parse(out2.read()).listenerOpened).toBe(false);
  });

  it("keeps `octant doctor` read-only by default and tightens owned permissions under --fix --yes", async () => {
    const root = makeTempDir();
    const paths = makePaths(root);
    const installRoot = join(root, "install");
    const binDir = join(root, "bin");
    mkdirSync(installRoot, { recursive: true, mode: 0o755 });
    chmodSync(installRoot, 0o755);
    const v1 = writeVersion(installRoot, "0.1.0", 1);
    symlinkSync(v1, join(installRoot, "current"));
    await writeInstallationRecord(installRoot, {
      schemaVersion: 1,
      owner: "self-managed",
      origin: "installer-script",
      installedAt: NOW_ISO,
      updatedAt: NOW_ISO,
    });

    const out = bufferWriter();
    const err = bufferWriter();
    const cmdRead = resolveDoctorCliCommand([], { json: true }, { installRoot, binDir });
    if (cmdRead === undefined) throw new Error("expected cmd");
    await runDoctorCliCommand({
      command: cmdRead,
      paths,
      home: root,
      platform: "darwin",
      arch: "arm64",
      interactive: false,
      stdout: out.writer,
      stderr: err.writer,
    });
    expect(statSync(installRoot).mode & 0o777).toBe(0o755);
    expect(existsSync(join(binDir, "octant"))).toBe(false);

    const outFix = bufferWriter();
    const cmdFix = resolveDoctorCliCommand(
      [],
      { fix: true, yes: true, json: true },
      { installRoot, binDir },
    );
    if (cmdFix === undefined) throw new Error("expected cmd");
    const fixCode = await runDoctorCliCommand({
      command: cmdFix,
      paths,
      home: root,
      platform: "darwin",
      arch: "arm64",
      interactive: false,
      stdout: outFix.writer,
      stderr: err.writer,
    });
    expect(fixCode).toBe(0);
    expect(statSync(installRoot).mode & 0o777).toBe(0o700);
    expect(existsSync(join(binDir, "octant"))).toBe(true);
  });

  it("reads and writes update policy offline and rejects invalid windows", async () => {
    const root = makeTempDir();
    const paths = makePaths(root);
    const installRoot = join(root, "install");
    await writeInstallationRecord(installRoot, {
      schemaVersion: 1,
      owner: "self-managed",
      origin: "installer-script",
      ring: "stable",
      installedAt: NOW_ISO,
      updatedAt: NOW_ISO,
    });
    expect(
      resolveUpdateCliCommand("update", ["policy", "set"], { window: "99:99" }, installRoot),
    ).toBeUndefined();
    const setCmd = resolveUpdateCliCommand(
      "update",
      ["policy", "set"],
      {
        mode: "scheduled",
        channel: "nightly",
        window: "03:30",
        duration: "90",
        timezone: "UTC",
        json: true,
      },
      installRoot,
    );
    expect(setCmd).toBeDefined();
    if (setCmd === undefined) return;
    const out = bufferWriter();
    const err = bufferWriter();
    const code = await runUpdateCliCommand({
      command: setCmd,
      paths,
      home: root,
      platform: "linux",
      arch: "x64",
      currentVersion: "0.1.0",
      environment: {},
      interactive: false,
      stdout: out.writer,
      stderr: err.writer,
      openSession: async () => undefined,
      ports: {
        requestOwnerBackup: async () => undefined,
        requestOwnerStop: async () => true,
        acquireMaintenanceOwner: async () => ({ release: async () => undefined }),
        startService: async () => undefined,
        stopService: async () => undefined,
        observeHealth: async () => "ready",
        restoreStore: async () => undefined,
      },
    });
    expect(code).toBe(0);
    const store = new HostUpdatePolicyStore({
      path: hostUpdatePolicyPath({ configDirectory: paths.configDirectory }),
    });
    const saved = await store.read();
    expect(saved.mode).toBe("scheduled");
    expect(saved.ring).toBe("preview");
    expect(saved.maintenanceWindow?.startHour).toBe(3);
  });

  it("enforces exact target matching, confirmation, authority, resume by requestId, and partial fleet exit codes in `octant host`", async () => {
    const hosts: PairedHostDescriptor[] = [
      {
        hostId: "host-a",
        label: "Devbox",
        origin: "https://10.0.0.2:8443",
        accessLevel: "full",
        direct: true,
      },
      {
        hostId: "host-b",
        label: "Staging",
        origin: "https://10.0.0.3:8443",
        accessLevel: "read-only",
        direct: true,
      },
    ];
    const run = async (
      args: readonly string[],
      flags: Record<string, string | boolean>,
      connectFn?: Parameters<typeof runRemoteHostCliCommand>[0]["connect"],
    ) => {
      const cmd = resolveRemoteHostCliCommand(args, flags);
      if (cmd === undefined) return { code: -1, out: "", err: "" };
      const out = bufferWriter();
      const err = bufferWriter();
      const code = await runRemoteHostCliCommand({
        command: cmd,
        configDirectory: "/nonexistent",
        interactive: false,
        stdout: out.writer,
        stderr: err.writer,
        hosts,
        connect:
          connectFn ??
          (async () => {
            throw new Error("should not connect");
          }),
        sleep: async () => undefined,
      });
      return { code, out: out.read(), err: err.read() };
    };

    // Rejects display name instead of exact hostId, missing selector, and CLI credential flags.
    expect((await run(["status"], { id: "Devbox" })).code).toBe(HOST_CLI_EXIT.USAGE);
    expect((await run(["status"], {})).code).toBe(HOST_CLI_EXIT.USAGE);
    expect(
      resolveRemoteHostCliCommand(["status"], { id: "host-a", token: "secret" }),
    ).toBeUndefined();
    // Rejects mutation without --yes.
    expect((await run(["update"], { id: "host-a" })).code).toBe(HOST_CLI_EXIT.USAGE);
    // Rejects lower authority before connecting.
    expect((await run(["status"], { id: "host-b" })).code).toBe(HOST_CLI_EXIT.UNAUTHORIZED);

    // Partial fleet failure returns exit 3 and keeps host-a result.
    const fleetRes = await run(["status"], { fleet: true, json: true }, async () => ({
      updateClient: {
        update: async () => ({ hostKind: "headless", state: "idle", fromVersion: "0.2.0" }),
        capabilities: async () => ({
          managementApiVersion: 1,
          minManagementApiVersion: 1,
          wireVersion: "1",
          minWireVersion: "1",
          maxWireVersion: "1",
          hostKind: "headless",
          owner: "self-managed",
          origin: "installer-script",
          canCheck: true,
          canSelfUpdate: true,
          canChangePolicy: true,
          canRollback: true,
          canRestart: true,
          canSchedule: true,
          supportedChannels: ["stable"],
        }),
        inspect: async () => ({
          capabilities: {
            managementApiVersion: 1,
            minManagementApiVersion: 1,
            wireVersion: "1",
            minWireVersion: "1",
            maxWireVersion: "1",
            hostKind: "headless",
            owner: "self-managed",
            origin: "installer-script",
            canCheck: true,
            canSelfUpdate: true,
            canChangePolicy: true,
            canRollback: true,
            canRestart: true,
            canSchedule: true,
            supportedChannels: ["stable"],
          },
          status: { hostKind: "headless", state: "idle", fromVersion: "0.2.0" },
          policy: {
            schemaVersion: 1,
            mode: "manual",
            ring: "stable",
            cadenceHours: 24,
            updatedAt: NOW_ISO as never,
          },
          history: [],
          runningVersion: "0.2.0",
          quarantinedVersions: [],
          workInFlightCount: 0,
          pendingApprovalCount: 0,
        }),
        setPolicy: async () => {
          throw new Error("unused");
        },
        clearQuarantine: async () => {
          throw new Error("unused");
        },
        rollback: async () => {
          throw new Error("unused");
        },
      },
    }));
    expect(fleetRes.code).toBe(HOST_CLI_EXIT.PARTIAL);

    // Resume by --request-id polls status without calling start again.
    const reqId = randomUUID();
    const calls: string[] = [];
    const resumeRes = await run(
      ["update"],
      { id: "host-a", "request-id": reqId, json: true },
      async () => ({
        updateClient: {
          update: async (req) => {
            calls.push(req.action);
            return {
              requestId: reqId as never,
              hostKind: "headless",
              state: "updated",
              fromVersion: "0.1.0",
              toVersion: "0.2.0",
            };
          },
          capabilities: async () => {
            throw new Error("unused");
          },
          inspect: async () => {
            throw new Error("unused");
          },
          setPolicy: async () => {
            throw new Error("unused");
          },
          clearQuarantine: async () => {
            throw new Error("unused");
          },
          rollback: async () => {
            throw new Error("unused");
          },
        },
      }),
    );
    expect(resumeRes.code).toBe(HOST_CLI_EXIT.OK);
    expect(calls).toEqual(["status"]);
  });

  it("refuses top-level uninstall before touching user service or launcher for external or desktop owners", async () => {
    for (const scenario of ["package-manager", "desktop-conflict"] as const) {
      const dir = makeTempDir();
      const home = join(dir, "home");
      const installRoot = join(dir, "install");
      mkdirSync(join(home, ".local", "bin"), { recursive: true });
      mkdirSync(join(installRoot, "current", "bin"), { recursive: true });
      const launcher = join(home, ".local", "bin", "octant");
      symlinkSync(join(installRoot, "current", "bin", "octant"), launcher);
      await writeInstallationRecord(installRoot, {
        schemaVersion: 1,
        owner: scenario === "package-manager" ? "package-manager" : "self-managed",
        origin: scenario === "package-manager" ? "deb" : "installer-script",
        ...(scenario === "package-manager" ? { packageManager: "apt" } : {}),
        installedAt: NOW_ISO,
        updatedAt: NOW_ISO,
      });
      const stop = vi.fn(async () => undefined);
      const disable = vi.fn(async () => undefined);
      const uninstall = vi.fn(async () => undefined);
      const removeArtifact = vi.fn(async () => 0);
      const stderr = bufferWriter();
      const code = await runOwnedHeadlessUninstall({
        installRoot,
        dataDirectory: join(dir, "data"),
        removeData: false,
        home,
        platform: "linux",
        arch: "x64",
        isDesktopServiceActive: async () => scenario === "desktop-conflict",
        manager: { stop, disable, uninstall },
        removeArtifact,
        stderr: stderr.writer,
      });
      expect(code).toBe(1);
      expect(stop).not.toHaveBeenCalled();
      expect(disable).not.toHaveBeenCalled();
      expect(uninstall).not.toHaveBeenCalled();
      expect(removeArtifact).not.toHaveBeenCalled();
      expect(existsSync(launcher) || readlinkSync(launcher).length > 0).toBe(true);
    }
  });

  it("refuses uninstall before stopping the service when data confinement or --remove-data confirmation fails", async () => {
    const dir = makeTempDir();
    const home = join(dir, "home");
    const installRoot = join(dir, "install");
    const dataDirectory = join(dir, "data");
    mkdirSync(join(home, ".local", "bin"), { recursive: true });
    mkdirSync(join(installRoot, "current", "bin"), { recursive: true });
    mkdirSync(dataDirectory, { recursive: true });
    const launcher = join(home, ".local", "bin", "octant");
    symlinkSync(join(installRoot, "current", "bin", "octant"), launcher);
    await writeInstallationRecord(installRoot, {
      schemaVersion: 1,
      owner: "self-managed",
      origin: "installer-script",
      installedAt: NOW_ISO,
      updatedAt: NOW_ISO,
    });
    for (const scenario of [
      { dataDir: join(installRoot, "nested-data"), removeData: false, confirmation: undefined },
      { dataDir: dataDirectory, removeData: true, confirmation: join(dir, "wrong-data") },
    ]) {
      const stop = vi.fn(async () => undefined);
      const disable = vi.fn(async () => undefined);
      const uninstall = vi.fn(async () => undefined);
      const removeArtifact = vi.fn(async () => 0);
      const stderr = bufferWriter();
      const code = await runOwnedHeadlessUninstall({
        installRoot,
        dataDirectory: scenario.dataDir,
        removeData: scenario.removeData,
        ...(scenario.confirmation === undefined ? {} : { confirmation: scenario.confirmation }),
        home,
        platform: "linux",
        arch: "x64",
        isDesktopServiceActive: async () => false,
        manager: { stop, disable, uninstall },
        removeArtifact,
        stderr: stderr.writer,
      });
      expect(code).toBe(1);
      expect(stop).not.toHaveBeenCalled();
      expect(disable).not.toHaveBeenCalled();
      expect(uninstall).not.toHaveBeenCalled();
      expect(removeArtifact).not.toHaveBeenCalled();
      expect(readlinkSync(launcher).length).toBeGreaterThan(0);
    }
  });

  it("refuses remote CLI connections when no paired device key is stored", async () => {
    const fetchSpy = vi.fn(async () => new Response("should not be called", { status: 200 }));
    await expect(
      openAuthenticatedRemoteHostPort({
        host: { hostId: "host-a", origin: "https://127.0.0.1:4443" },
        deviceKeyStore: createInMemoryDeviceKeyStore(),
        fetchImpl: Object.assign(
          async () => {
            fetchSpy();
            return new Response("should not be called", { status: 200 });
          },
          { preconnect: globalThis.fetch.preconnect },
        ),
      }),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof HostUpdateClientError && err.statusCode === 401,
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("offers automatic update opt-in only interactively after pairing, never under --yes", async () => {
    const dir = makeTempDir();
    const paths = makePaths(dir);
    const installRoot = join(dir, "install");
    await writeInstallationRecord(installRoot, {
      schemaVersion: 1,
      owner: "self-managed",
      origin: "installer-script",
      installedAt: NOW_ISO,
      updatedAt: NOW_ISO,
    });
    const offer = vi.fn(async () => undefined);
    const cmd = resolveUpCliCommand([], { pair: true });
    expect(cmd).toBeDefined();
    if (cmd === undefined) return;
    await runUpCliCommand({
      command: cmd,
      paths,
      installRoot,
      home: dir,
      platform: "darwin",
      arch: "arm64",
      interactive: true,
      stdout: bufferWriter().writer,
      stderr: bufferWriter().writer,
      enableAndStart: async () => 0,
      runPairing: async () => 0,
      offerAutoUpdateOptIn: offer,
    });
    expect(offer).toHaveBeenCalledTimes(1);

    const yesCmd = resolveUpCliCommand([], { pair: true, yes: true });
    expect(yesCmd).toBeDefined();
    if (yesCmd === undefined) return;
    await runUpCliCommand({
      command: yesCmd,
      paths,
      installRoot,
      home: dir,
      platform: "darwin",
      arch: "arm64",
      interactive: true,
      stdout: bufferWriter().writer,
      stderr: bufferWriter().writer,
      enableAndStart: async () => 0,
      runPairing: async () => 0,
      offerAutoUpdateOptIn: offer,
    });
    expect(offer).toHaveBeenCalledTimes(1);
  });

  it("reads OCTANT_SERVER_PORT in `octant status` when --port is omitted", async () => {
    if (process.platform === "win32") return;
    const server = createServer((req, res) => {
      if (req.url === "/health") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            product: "Octant",
            status: "ok",
            storage: "ready",
            version: "0.9.9-container",
            instanceId: "container-instance",
          }),
        );
        return;
      }
      res.writeHead(404).end();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const address = server.address();
    if (address === null || typeof address === "string") {
      throw new Error("Expected ephemeral TCP port");
    }
    const previousPort = process.env.OCTANT_SERVER_PORT;
    const chunks: string[] = [];
    const writeSpy = vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      chunks.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
      return true;
    });
    try {
      process.env.OCTANT_SERVER_PORT = String(address.port);
      const code = await runCli(["status", "--json"], desktopIdentity("stable"));
      expect(code).toBe(0);
      const payload = JSON.parse(chunks.join("")) as {
        readonly status?: string;
        readonly url?: string;
        readonly version?: string;
      };
      expect(payload.status).toBe("ready");
      expect(payload.url).toBe(`http://127.0.0.1:${address.port}/`);
      expect(payload.version).toBe("0.9.9-container");
    } finally {
      writeSpy.mockRestore();
      if (previousPort === undefined) delete process.env.OCTANT_SERVER_PORT;
      else process.env.OCTANT_SERVER_PORT = previousPort;
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("inspects Windows headless installs using native profile paths and octant.cmd without POSIX permission failures", async () => {
    const dir = makeTempDir();
    const installRoot = join(dir, "headless-install");
    const dataDirectory = join(dir, "data");
    const configDirectory = join(dir, "config");
    const stateDirectory = join(dir, "state");
    mkdirSync(dataDirectory, { recursive: true });
    mkdirSync(configDirectory, { recursive: true });
    mkdirSync(stateDirectory, { recursive: true });
    chmodSync(dataDirectory, 0o755);
    const currentBin = join(installRoot, "current", "bin");
    mkdirSync(currentBin, { recursive: true });
    writeFileSync(join(currentBin, "octant.cmd"), "@echo off\r\n");
    await writeInstallationRecord(installRoot, {
      schemaVersion: 1,
      owner: "self-managed",
      origin: "installer-script",
      ring: "preview",
      installedAt: NOW_ISO,
      updatedAt: NOW_ISO,
    });

    const out = bufferWriter();
    const err = bufferWriter();
    const docCmd = resolveDoctorCliCommand(
      [],
      { json: true },
      { installRoot, binDir: join(dir, "bin") },
    );
    expect(docCmd).toBeDefined();
    if (docCmd === undefined) return;
    const code = await runDoctorCliCommand({
      command: docCmd,
      paths: { dataDirectory, configDirectory, stateDirectory },
      home: dir,
      platform: "win32",
      arch: "x64",
      interactive: false,
      stdout: out.writer,
      stderr: err.writer,
      isDesktopServiceActive: async () => false,
    });
    expect(code).toBe(0);
    const parsed = JSON.parse(out.read()) as {
      readonly ok: boolean;
      readonly owner: string;
      readonly checks: ReadonlyArray<{
        readonly name: string;
        readonly status: string;
        readonly detail: string;
      }>;
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.owner).toBe("self-managed");
    expect(
      parsed.checks.some(
        (c) => c.name === "launcher" && c.status === "ok" && c.detail.endsWith("octant.cmd"),
      ),
    ).toBe(true);
    expect(parsed.checks.some((c) => c.detail.includes("0700"))).toBe(false);

    // Desktop HKCU Run conflict is surfaced via the platform callback on `octant up`.
    const upCmd = resolveUpCliCommand([], { yes: true, json: true });
    expect(upCmd).toBeDefined();
    if (upCmd === undefined) return;
    const upOut = bufferWriter();
    const upCode = await runUpCliCommand({
      command: upCmd,
      paths: { dataDirectory, configDirectory, stateDirectory },
      installRoot,
      home: dir,
      platform: "win32",
      arch: "x64",
      interactive: false,
      stdout: upOut.writer,
      stderr: bufferWriter().writer,
      isDesktopServiceActive: async () => true,
      enableAndStart: async () => 0,
    });
    expect(upCode).toBe(1);
    expect(upOut.read()).toContain("desktop-managed");
  });
});
