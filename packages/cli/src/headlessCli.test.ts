import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readlinkSync,
  readFileSync,
  rmSync,
  realpathSync,
  renameSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  decodeHostUpdateContextFile,
  desktopIdentity,
  encodeHeadlessArtifactManifest,
  HEADLESS_ARTIFACT_MANIFEST_FILENAME,
  HostUpdatePolicyStore,
  hostUpdatePolicyPath,
  readHostUpdateResultFile,
  resolveHostRuntimePaths,
  writeHostUpdateContextFile,
  writeInstallationRecord,
  type HeadlessArtifactManifest,
} from "@octant/host-runtime";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createInMemoryDeviceKeyStore } from "@octant/client-runtime/remote-pairing-client";
import { decodeStableHostId } from "@octant/contracts/remote-access";
import { createPairingDeviceKeyAdapter } from "../../client-runtime/src/pairingDeviceKeyAdapter";
import {
  createFakeRemoteServer,
  HOST_ID,
  ORIGIN,
  HOST_KEY_FINGERPRINT,
} from "../../client-runtime/src/remoteConnectionFixtures";
import {
  HostUpdateClientError,
  type HostUpdateClient,
} from "@octant/client-runtime/host-update-client";
import { decodeHostUpdateRequest } from "@octant/contracts/host-update";
import { HostLifecycleAction } from "@octant/contracts/host-control";
import { Schema } from "effect";
import { parseArgs, runCli } from "./cli";
import { openAuthenticatedRemoteHostPort } from "./cliRemoteSession";
import { runHeadlessArtifactCliCommand } from "./artifactCommand";
import { rollbackHeadlessArtifact, upgradeHeadlessArtifact } from "./artifactInstall";
import { pairedHostSnapshot } from "./fixtures/pairedHostSnapshot";
import { resolveDoctorCliCommand, runDoctorCliCommand } from "./doctorCommand";
import {
  HOST_CLI_EXIT,
  resolveRemoteHostCliCommand,
  runRemoteHostCliCommand,
  type PairedHostDescriptor,
  type RemoteHostClientPort,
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
  const dir = mkdtempSync(join(realpathSync(tmpdir()), "octant-cli-hl-"));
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

    await applyUpdateStorageCleanup(
      plan,
      new HostUpdatePolicyStore({ path: join(root, "policy.json") }),
    );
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

  // On macOS the installed-copy path runs without probing the machine's
  // systemd manager. Both lifecycle commands are disposable test scripts.
  it.runIf(process.platform === "darwin")(
    "writes one JSON result when the current CLI prints service reports",
    { timeout: 40000 },
    async () => {
      const root = makeTempDir();
      const installRoot = join(root, "install");
      const bin = join(installRoot, "current", "bin");
      mkdirSync(bin, { recursive: true });
      writeFileSync(
        join(bin, "octant"),
        [
          "#!/bin/sh",
          'echo "$*" >> "$OCTANT_INSTALL_ROOT/calls"',
          'echo "Octant server service: ready"',
        ].join("\n"),
        { mode: 0o700 },
      );
      const { stdout } = await promisify(execFile)(
        "bun",
        [join(import.meta.dirname, "bin.ts"), "up", "--yes", "--json"],
        {
          env: {
            ...process.env,
            HOME: root,
            OCTANT_INSTALL_ROOT: installRoot,
            OCTANT_DATA_DIR: makePaths(root).dataDirectory,
          },
          timeout: 30000,
        },
      );
      expect(readFileSync(join(installRoot, "calls"), "utf8")).toBe(
        "server enable\nserver start\n",
      );
      expect(JSON.parse(stdout)).toMatchObject({ ok: true, started: true, listenerOpened: false });
    },
  );

  it("blocks setup without a manager and can repeat a cancelled pairing on the same install", async () => {
    const home = makeTempDir();
    const installRoot = join(home, "install");
    await writeInstallationRecord(installRoot, {
      schemaVersion: 1,
      owner: "self-managed",
      origin: "installer-script",
      installedAt: NOW_ISO,
      updatedAt: NOW_ISO,
    });
    const stdout = bufferWriter();
    const stderr = bufferWriter();
    const enableAndStart = vi.fn(async () => 0);
    const runPairing = vi.fn(async () => 0).mockResolvedValueOnce(1);
    const offerAutoUpdateOptIn = vi.fn(async () => {});
    const command = resolveUpCliCommand([], { pair: true });
    if (!command) throw new Error("Expected a pairing request");
    const run = (ready: boolean) =>
      runUpCliCommand({
        home,
        installRoot,
        command,
        paths: makePaths(home),
        platform: "linux",
        arch: "x64",
        isDesktopServiceActive: async () => false,
        interactive: true,
        stdout: stdout.writer,
        stderr: stderr.writer,
        enableAndStart,
        runPairing,
        offerAutoUpdateOptIn,
        probeReadiness: async () => ({
          platform: "linux",
          arch: "x64",
          libc: "glibc",
          userManagerAvailable: ready,
          userBusActive: ready,
          detachedRunnerAvailable: ready,
          lingering: "disabled",
          unitEnabled: false,
          unitActive: false,
          bootReady: false,
          gitAvailable: true,
          missingTools: [],
          providers: [],
          credentials: { state: "absent", detail: "No store" },
          disk: [],
          warnings: [],
          blockers: ready ? [] : ["No user service manager"],
        }),
      });
    expect(await run(false)).toBe(1);
    expect(stdout.read()).toContain("No user service manager");
    expect(stderr.read()).toContain("rerun");
    expect(enableAndStart).not.toHaveBeenCalled();
    expect(runPairing).not.toHaveBeenCalled();
    expect(await run(true)).toBe(1);
    expect(offerAutoUpdateOptIn).not.toHaveBeenCalled();
    expect(await run(true)).toBe(0);
    expect(enableAndStart.mock.calls).toEqual([[installRoot], [installRoot]]);
    expect(runPairing).toHaveBeenCalledTimes(2);
    expect(offerAutoUpdateOptIn).toHaveBeenCalledOnce();
    expect(stdout.read()).toContain("enable-linger");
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

  async function localUpdate() {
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
    const out = bufferWriter();
    const options = {
      paths,
      home: root,
      platform: "linux",
      arch: "x64",
      currentVersion: "0.1.0",
      environment: {},
      interactive: false,
      stdout: out.writer,
      stderr: bufferWriter().writer,
      openSession: async () =>
        ({ kind: "refuses", reason: "No local endpoint", missingEndpoint: true }) as const,
      proveNoOwner: async () => true,
      ports: {
        requestOwnerBackup: async () => undefined,
        requestOwnerStop: async () => true,
        acquireMaintenanceOwner: async () => ({ release: async () => undefined }),
        startService: async () => undefined,
        stopService: async () => undefined,
        observeHealth: async () => "ready" as const,
        restoreStore: async () => undefined,
      },
    } as const;
    return { options, out, paths, installRoot };
  }

  it.each([
    ["--version=0.2.0", "--yes"],
    ["--version", "0.2.0", "--version", "0.3.0", "--yes"],
    ["--dry-run", "--yes"],
    ["--wait", "1", "--stop-now"],
    ["--check", "--unpin"],
    ["--pin", "--channel", "nightly"],
    ["--unpin", "--version", "0.2.0", "--yes"],
    ["--check", "--stop-now"],
    ["--install-root", "--yes"],
    ["--mode", "manual", "--yes"],
    ["policy", "set", "--channel", "stable", "--dry-run"],
    ["policy", "set", "--pin", "0.2.0", "--unpin"],
    ["policy", "set", "--mode", "pinned", "--unpin"],
    ["policy", "show", "--mode", "pinned"],
    ["cleanup", "--version", "0.2.0", "--yes"],
  ])("rejects an unsupported update invocation beginning with %s", (...argv) => {
    const args = parseArgs(["update", ...argv]);
    expect(
      args && resolveUpdateCliCommand("update", args.positional, args.flags, "/unused"),
    ).toBeUndefined();
  });

  it("rejects a second rollback target before dispatch", () => {
    const rollback = ["rollback", "--to", "0.2.0", "--yes"];
    expect(parseArgs(rollback)?.flags).toEqual({ to: "0.2.0", yes: true });
    expect(parseArgs([...rollback, "--to", "0.1.0"])).toBeUndefined();
  });

  it("reads and writes update policy offline and rejects invalid windows", async () => {
    const { options, paths, installRoot } = await localUpdate();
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
    const code = await runUpdateCliCommand({ ...options, command: setCmd });
    expect(code).toBe(0);
    const store = new HostUpdatePolicyStore({
      path: hostUpdatePolicyPath({ configDirectory: paths.configDirectory }),
    });
    const saved = await store.read();
    expect(saved.mode).toBe("scheduled");
    expect(saved.ring).toBe("preview");
    expect(saved.maintenanceWindow?.startHour).toBe(3);
  });

  it("clears pinned mode when an explicit policy unpin names no replacement mode", async () => {
    const { options, paths, installRoot } = await localUpdate();
    const store = new HostUpdatePolicyStore({ path: hostUpdatePolicyPath(paths) });
    await store.update({ mode: "pinned", pinnedVersion: "0.1.0" });
    const command = resolveUpdateCliCommand(
      "update",
      ["policy", "set"],
      { unpin: true },
      installRoot,
    );
    if (!command) throw new Error("Missing policy command");
    expect(await runUpdateCliCommand({ ...options, command })).toBe(0);
    expect((await store.read()).mode).toBe("manual");
    expect((await store.read()).pinnedVersion).toBeUndefined();
    expect(
      resolveUpdateCliCommand(
        "update",
        ["policy", "set"],
        { unpin: true, mode: "notify" },
        installRoot,
      ),
    ).toMatchObject({
      patch: { mode: "notify", pinnedVersion: null },
    });
  });

  it.each(["denied", "unconfirmed", "unavailable"])(
    "never treats an %s local connection as permission for an offline downgrade",
    async (response) => {
      const { options, installRoot } = await localUpdate();
      const command = resolveUpdateCliCommand(
        "update",
        [],
        { channel: "stable", "allow-downgrade": true, yes: true },
        installRoot,
      );
      if (!command) throw new Error("Missing command");
      const fetchImpl = vi.fn(async () => new Response(null, { status: 404 }));
      const proveNoOwner = vi.fn(async () => {
        if (response === "unavailable") throw new Error("inspection unavailable");
        return response === "denied";
      });
      const code = await runUpdateCliCommand({
        ...options,
        command,
        proveNoOwner,
        openSession: async () =>
          response === "denied"
            ? { kind: "refuses", reason: "Access refused" }
            : options.openSession(),
        fetchImpl: Object.assign(fetchImpl, { preconnect: globalThis.fetch.preconnect }),
      });
      expect(code).toBe(1);
      expect(proveNoOwner).toHaveBeenCalledTimes(response === "denied" ? 0 : 1);
      expect(fetchImpl).not.toHaveBeenCalled();
    },
  );

  it.each(["missing", "dangling", "outside", "linked versions"])(
    "keeps installed releases and archives if cleanup cannot trust the selection (%s)",
    async (state) => {
      const { options, installRoot } = await localUpdate();
      const first = writeVersion(installRoot, "0.1.0", 1, 100);
      writeVersion(installRoot, "0.2.0", 1, 200);
      const active = writeVersion(installRoot, "0.3.0", 1, 300);
      const current = join(installRoot, "current");
      symlinkSync(active, current, "junction");
      const alias = join(options.home, "alias");
      symlinkSync(installRoot, alias, "junction");
      const cacheDirectory = join(options.home, "cache");
      mkdirSync(cacheDirectory);
      for (const version of ["0.1.0", "0.2.0", "0.3.0"]) {
        writeFileSync(join(cacheDirectory, `octant-${version}-linux-x64.tar.gz`), "archive");
      }
      const plan = await planUpdateStorageCleanup({ installRoot: alias, cacheDirectory });
      expect(plan.removals.map(({ label }) => label)).toEqual([
        "0.1.0",
        "octant-0.1.0-linux-x64.tar.gz",
      ]);
      if (state === "linked versions") {
        const original = join(options.home, "original");
        renameSync(join(installRoot, "versions"), original);
        symlinkSync(original, join(installRoot, "versions"), "junction");
      } else {
        rmSync(current);
        if (state !== "missing")
          symlinkSync(
            state === "dangling" ? join(options.home, "absent") : options.home,
            current,
            "junction",
          );
      }
      expect((await planUpdateStorageCleanup({ installRoot, cacheDirectory })).removals).toEqual(
        [],
      );
      expect(
        (
          await applyUpdateStorageCleanup(
            plan,
            new HostUpdatePolicyStore({ path: join(options.home, "policy.json") }),
          )
        ).removedCount,
      ).toBe(0);
      expect(existsSync(first)).toBe(true);
      expect(readdirSync(cacheDirectory)).toHaveLength(3);
    },
  );

  it("preserves an installed release and its archive when the pin changes during cleanup", async () => {
    const { options, installRoot, paths } = await localUpdate();
    const pinned = writeVersion(installRoot, "0.1.0", 1, 100);
    writeVersion(installRoot, "0.2.0", 1, 200);
    const current = writeVersion(installRoot, "0.3.0", 1, 300);
    symlinkSync(current, join(installRoot, "current"), "junction");
    const cacheDirectory = join(paths.dataDirectory, "headless-builds");
    mkdirSync(cacheDirectory, { recursive: true });
    const archive = join(cacheDirectory, "octant-0.1.0-linux-x64.tar.gz");
    writeFileSync(archive, "keep");
    const plan = await planUpdateStorageCleanup({ installRoot, cacheDirectory });
    expect(plan.removals.map((entry) => entry.label)).toEqual([
      "0.1.0",
      "octant-0.1.0-linux-x64.tar.gz",
    ]);
    const path = hostUpdatePolicyPath(paths);
    const writer = new HostUpdatePolicyStore({ path });
    class InterleavedPolicyStore extends HostUpdatePolicyStore {
      override async withStablePin<T>(
        remove: (version: string | undefined) => Promise<T>,
      ): Promise<T> {
        // The scan has completed. Save a pin before deletion and try another while held.
        await writer.update({ mode: "pinned", pinnedVersion: "0.1.0" });
        return super.withStablePin(async (pin) => {
          await expect(writer.update({ pinnedVersion: "0.2.0" })).rejects.toMatchObject({
            scope: "policy",
            code: "operation-busy",
          });
          return remove(pin);
        });
      }
    }
    expect(await applyUpdateStorageCleanup(plan, new InterleavedPolicyStore({ path }))).toEqual({
      removedCount: 0,
      reclaimedBytes: 0,
    });
    expect(existsSync(pinned)).toBe(true);
    expect(existsSync(archive)).toBe(true);
    expect((await writer.read()).pinnedVersion).toBe("0.1.0");
    const unpin = resolveUpdateCliCommand("update", [], { unpin: true, json: true }, installRoot);
    if (!unpin) throw new Error("Missing unpin command");
    await writer.withStablePin(async () => {
      expect(await runUpdateCliCommand({ ...options, command: unpin })).toBe(1);
      expect((await writer.read()).pinnedVersion).toBe("0.1.0");
    });
    expect(await runUpdateCliCommand({ ...options, command: unpin })).toBe(0);
    expect((await writer.read()).pinnedVersion).toBeUndefined();
  });

  it("returns a structured error and leaves staging alone when cleanup cannot read policy", async () => {
    const { options, out, installRoot, paths } = await localUpdate();
    const stale = join(installRoot, "staging", "stale");
    mkdirSync(stale, { recursive: true });
    mkdirSync(paths.configDirectory, { recursive: true });
    writeFileSync(hostUpdatePolicyPath(paths), "{", { mode: 0o600 });
    const command = resolveUpdateCliCommand(
      "update",
      ["cleanup"],
      { yes: true, json: true },
      installRoot,
    );
    if (!command) throw new Error("Missing cleanup command");
    const stderr = bufferWriter();
    expect(await runUpdateCliCommand({ ...options, command, stderr: stderr.writer })).toBe(1);
    expect(JSON.parse(out.read())).toEqual({
      ok: false,
      error: "Could not read host update policy.",
    });
    expect(stderr.read()).toBe("");
    expect(existsSync(stale)).toBe(true);
  });

  it("keeps a pin saved during health observation while pruning old versions", async () => {
    const { options, installRoot, paths } = await localUpdate();
    const pinned = writeVersion(installRoot, "0.1.0", 1, 100);
    const obsolete = writeVersion(installRoot, "0.2.0", 1, 200);
    const source = writeVersion(installRoot, "0.3.0", 1, 300);
    symlinkSync(source, join(installRoot, "current"), "junction");
    const candidate = writeVersion(join(options.home, "incoming"), "0.4.0", 1);
    const store = new HostUpdatePolicyStore({ path: hostUpdatePolicyPath(paths) });
    const exit = await runHeadlessArtifactCliCommand({
      ...options,
      command: { action: "upgrade", artifactRoot: candidate, installRoot, selfBuilt: true },
      runtime: { platform: "linux", arch: "x64", wireVersion: "1" },
      dataDirectory: paths.dataDirectory,
      configDirectory: paths.configDirectory,
      ports: {
        ...options.ports,
        observeHealth: async () => {
          await store.update({ mode: "pinned", pinnedVersion: "0.1.0" });
          return "ready";
        },
      },
    });
    expect(exit).toBe(0);
    expect(existsSync(pinned)).toBe(true);
    expect(existsSync(source)).toBe(true);
    expect(existsSync(obsolete)).toBe(false);
  });

  it("keeps the authorized cleanup target if an alias changes during the policy read", async () => {
    const { options, paths, installRoot } = await localUpdate();
    const alias = join(options.home, "alias");
    const other = join(options.home, "packaged");
    symlinkSync(installRoot, alias, "junction");
    await writeInstallationRecord(other, {
      schemaVersion: 1,
      owner: "package-manager",
      origin: "deb",
      installedAt: NOW_ISO,
      updatedAt: NOW_ISO,
    });
    for (const root of [installRoot, other]) {
      mkdirSync(join(root, "staging", "old"), { recursive: true });
    }
    const policy = await new HostUpdatePolicyStore({ path: hostUpdatePolicyPath(paths) }).read();
    const command = resolveUpdateCliCommand("update", ["cleanup"], { yes: true }, alias);
    if (!command) throw new Error("Missing cleanup command");
    const read = vi
      .spyOn(HostUpdatePolicyStore.prototype, "read")
      .mockImplementationOnce(async () => {
        rmSync(alias);
        symlinkSync(other, alias, "junction");
        return policy;
      });
    try {
      expect(await runUpdateCliCommand({ ...options, command })).toBe(0);
      expect(existsSync(join(other, "staging", "old"))).toBe(true);
      expect(existsSync(join(installRoot, "staging", "old"))).toBe(false);
    } finally {
      read.mockRestore();
    }
  });

  it("refuses cleanup on an externally owned installation before creating a lock", async () => {
    const { options, installRoot } = await localUpdate();
    await writeInstallationRecord(installRoot, {
      schemaVersion: 1,
      owner: "package-manager",
      origin: "deb",
      installedAt: NOW_ISO,
      updatedAt: NOW_ISO,
    });
    const stale = join(installRoot, "staging", "stale");
    mkdirSync(stale, { recursive: true });
    const command = resolveUpdateCliCommand("update", ["cleanup"], { yes: true }, installRoot);
    if (!command) throw new Error("Missing cleanup command");
    expect(await runUpdateCliCommand({ ...options, command })).toBe(1);
    expect(existsSync(stale)).toBe(true);
    expect(readdirSync(options.home).some((name) => name.startsWith(".octant-install-"))).toBe(
      false,
    );
  });

  it("preserves a private in-flight copy through cleanup and doctor repair", async () => {
    const { options, paths, installRoot } = await localUpdate();
    const previous = writeVersion(installRoot, "0.1.0", 1);
    symlinkSync(previous, join(installRoot, "current"));
    const candidate = writeVersion(join(options.home, "incoming"), "0.2.0", 1);
    const command = resolveDoctorCliCommand(
      [],
      { fix: true, yes: true },
      { installRoot, binDir: join(options.home, "bin") },
    );
    if (!command) throw new Error("Missing repair command");
    const report = await upgradeHeadlessArtifact({
      artifactRoot: candidate,
      installRoot,
      runtime: { platform: "linux", arch: "x64", wireVersion: "1" },
      signature: { kind: "self-built" },
      ports: {
        ...options.ports,
        requestOwnerStop: async () => {
          const plan = await planUpdateStorageCleanup({
            installRoot,
            cacheDirectory: join(paths.dataDirectory, "headless-builds"),
          });
          expect(plan.removals.filter(({ category }) => category === "staging")).toHaveLength(0);
          await applyUpdateStorageCleanup(
            plan,
            new HostUpdatePolicyStore({ path: join(options.home, "policy.json") }),
          );
          await runDoctorCliCommand({
            ...options,
            paths,
            platform: "darwin",
            command,
            isDesktopServiceActive: async () => false,
          });
          return true;
        },
      },
    });
    expect(report.outcome).toBe("upgraded");
    expect(readlinkSync(join(installRoot, "current"))).toBe(join(installRoot, "versions", "0.2.0"));
    expect(existsSync(join(installRoot, "staging"))).toBe(false);
  });

  it.each(["legacy", "offered", "interrupted"])(
    "rejects a stale detached upgrade with a %s context before stopping its owner",
    async (phase) => {
      const { options, paths, installRoot } = await localUpdate();
      const selected = writeVersion(installRoot, "0.3.0", 1);
      symlinkSync(selected, join(installRoot, "current"));
      const updateContextPath = join(
        paths.stateDirectory,
        phase === "legacy" ? "update-context.json" : "context.json",
      );
      const resultPath = join(paths.stateDirectory, "result.json");
      await writeHostUpdateContextFile(
        updateContextPath,
        decodeHostUpdateContextFile({
          schemaVersion: 1,
          ...(phase === "legacy" ? {} : { claimRequired: true }),
          requestId: randomUUID(),
          actor: { kind: "local-user", actorId: randomUUID() },
          hostKind: "headless",
          fromVersion: "0.1.0",
          toVersion: "0.2.0",
          ring: "stable",
          drain: { kind: "wait", minutes: 1 },
          storeMigration: false,
          resultPath,
        }),
      );
      if (phase === "interrupted")
        renameSync(updateContextPath, `${updateContextPath}.interrupted`);
      const requestOwnerStop = vi.fn(options.ports.requestOwnerStop);
      const code = await runHeadlessArtifactCliCommand({
        command: {
          action: "upgrade",
          artifactRoot: join(paths.stateDirectory, "candidate"),
          installRoot,
          selfBuilt: false,
          updateContextPath,
        },
        stateDirectory: paths.stateDirectory,
        dataDirectory: paths.dataDirectory,
        runtime: { platform: "linux", arch: "x64", wireVersion: "1" },
        ports: { ...options.ports, requestOwnerStop },
        stdout: options.stdout,
        stderr: options.stderr,
      });
      expect(code).toBe(1);
      if (phase === "interrupted") {
        expect(existsSync(resultPath)).toBe(false);
      } else {
        expect(await readHostUpdateResultFile(resultPath)).toMatchObject({
          outcome: "failed",
          step: "verify",
          failureReason: "version-mismatch",
        });
      }
      expect(existsSync(`${updateContextPath}.claimed`)).toBe(phase === "offered");
      expect(requestOwnerStop).not.toHaveBeenCalled();
      expect(readlinkSync(join(installRoot, "current"))).toBe(selected);
    },
  );

  it("refuses the stopped-host downgrade option on a live connection before any update", async () => {
    const { options, installRoot } = await localUpdate();
    const command = resolveUpdateCliCommand(
      "update",
      [],
      { channel: "stable", "allow-downgrade": true, yes: true },
      installRoot,
    );
    if (!command) throw new Error("Missing update");
    const send = vi.fn(async () => ({ status: 500, body: {} }));
    const stderr = bufferWriter();
    expect(
      await runUpdateCliCommand({
        ...options,
        command,
        stderr: stderr.writer,
        openSession: async () => ({
          kind: "opened",
          windowId: "fixture",
          send,
          close: async () => undefined,
        }),
      }),
    ).toBe(2);
    expect(stderr.read()).toContain("--version");
    expect(send).not.toHaveBeenCalled();
  });

  it("waits through slow preparation when checking the running local host", async () => {
    const { options, out, installRoot } = await localUpdate();
    const command = resolveUpdateCliCommand("update", [], { check: true, json: true }, installRoot);
    if (!command) throw new Error("expected a local check");
    let elapsed = 0;
    const code = await runUpdateCliCommand({
      ...options,
      command,
      sleep: async (ms) => {
        elapsed += ms;
      },
      openSession: async () => ({
        kind: "opened",
        windowId: "test",
        send: async ({ body }) => {
          const request = decodeHostUpdateRequest(body);
          if (request.action !== "prepare" && request.action !== "status")
            throw new Error("unexpected installation");
          return {
            status: 200,
            body: {
              hostKind: "headless",
              fromVersion: "0.1.0",
              requestId: request.requestId,
              state: elapsed >= 150_000 ? "update-available" : "preparing",
            },
          };
        },
        close: async () => undefined,
      }),
    });
    expect(code).toBe(0);
    expect(JSON.parse(out.read()).status.state).toBe("update-available");
  });

  it.each([
    { answer: "yes", json: false, expected: 0 },
    { answer: "no", json: false, expected: 2 },
    { answer: undefined, json: false, expected: 2 },
    { answer: "yes", json: true, expected: 2 },
  ])(
    "reviews the actual local offer before installing with %j",
    async ({ answer, json, expected }) => {
      const { options, out, installRoot } = await localUpdate();
      const command = resolveUpdateCliCommand(
        "update",
        [],
        { channel: "nightly", json },
        installRoot,
      );
      if (!command) throw new Error("Missing command");
      const actions: string[] = [];
      const ask = vi.fn(async (question: string) => {
        expect(actions).toEqual(["prepare"]);
        expect(out.read() + question).toContain("0.1.0 -> 0.2.0-preview.20261218.1");
        expect(out.read() + question).toContain("nightly");
        expect(out.read() + question).toMatch(/restart/i);
        return answer;
      });
      const code = await runUpdateCliCommand({
        ...options,
        command,
        interactive: true,
        ask,
        openSession: async () => ({
          kind: "opened",
          windowId: "test",
          close: async () => undefined,
          send: async ({ body }) => {
            const request = decodeHostUpdateRequest(body);
            actions.push(request.action);
            if (request.action !== "prepare" && request.action !== "start")
              throw new Error("Unexpected action");
            if (request.action === "start")
              expect(request.targetVersion).toBe("0.2.0-preview.20261218.1");
            return {
              status: 200,
              body: {
                requestId: request.requestId,
                hostKind: "headless",
                state: request.action === "prepare" ? "update-available" : "updated",
                ring: "preview",
                fromVersion: "0.1.0",
                toVersion: "0.2.0-preview.20261218.1",
              },
            };
          },
        }),
      });
      expect(code).toBe(expected);
      expect(ask).toHaveBeenCalledTimes(json ? 0 : 1);
      expect(actions).toEqual(expected === 0 ? ["prepare", "start"] : ["prepare"]);
    },
  );

  it("holds a stopped host at its pin across CLI invocations until explicit unpin", async () => {
    const { options, installRoot, paths } = await localUpdate();
    const fetchImpl = vi.fn(async () => new Response(null, { status: 404 }));
    const invoke = (flags: Record<string, string | boolean>) => {
      const command = resolveUpdateCliCommand("update", [], flags, installRoot);
      if (!command) throw new Error("Missing command");
      return runUpdateCliCommand({
        ...options,
        command,
        fetchImpl: Object.assign(fetchImpl, { preconnect: globalThis.fetch.preconnect }),
      });
    };
    expect(await invoke({ pin: true })).toBe(0);
    expect(await invoke({ channel: "nightly" })).toBe(1);
    expect(await invoke({ version: "0.2.0" })).toBe(1);
    expect(fetchImpl).not.toHaveBeenCalled();
    const store = new HostUpdatePolicyStore({ path: hostUpdatePolicyPath(paths) });
    expect(await store.read()).toMatchObject({ mode: "pinned", pinnedVersion: "0.1.0" });
    expect(await invoke({ unpin: true })).toBe(0);
    expect(await invoke({ channel: "nightly" })).toBe(1);
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect((await store.read()).pinnedVersion).toBeUndefined();
  });

  function pairedHosts(columns = 80, ask?: (question: string) => Promise<string | undefined>) {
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
      sleep: (ms: number) => Promise<void> = async () => undefined,
    ) => {
      const cmd = resolveRemoteHostCliCommand(args, flags);
      if (cmd === undefined) return { code: -1, out: "", err: "" };
      const out = bufferWriter();
      const err = bufferWriter();
      const code = await runRemoteHostCliCommand({
        command: cmd,
        configDirectory: "/nonexistent",
        ask,
        stdout: { ...out.writer, columns },
        stderr: { ...err.writer, columns },
        hosts,
        connect:
          connectFn ??
          (async () => {
            throw new Error("should not connect");
          }),
        sleep,
      });
      return { code, out: out.read(), err: err.read() };
    };

    const port: RemoteHostClientPort = {
      restartAvailability: async () => ({ kind: "available" }),
      updateClient: {
        update: async () => pairedHostSnapshot.status,
        capabilities: async () => pairedHostSnapshot.capabilities,
        inspect: async () => pairedHostSnapshot,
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
    };
    return { run, port, hosts };
  }

  it.each([
    ["update", { "stop-now": true }, "no", "Stop active work"],
    ["rollback", { to: "0.1.0", wait: "4" }, "", "0.1.0"],
    ["policy", { mode: "notify", channel: "preview" }, undefined, "notify"],
    ["restart", {}, "yes please", "Restart"],
  ] as const)(
    "cancels %s across the fleet before any change or download",
    async (action, flags, answer, impact) => {
      const ask = vi.fn(async () => answer);
      const { run, port, hosts } = pairedHosts(70, ask);
      hosts.push({
        hostId: "host-c",
        label: "QA private-fixture-pin",
        pin: "private-fixture-pin",
        origin: "https://qa.invalid",
      });
      const inspect = vi.fn(async () => ({
        ...pairedHostSnapshot,
        availableVersion: "0.3.0",
        workInFlightCount: 2,
        pendingApprovalCount: 1,
      }));
      const change = vi.fn(async (): Promise<never> => {
        throw new Error("unexpected write");
      });
      const close = vi.fn();
      const result = await run([action], { fleet: true, ...flags }, async () => ({
        ...port,
        updateClient: {
          ...port.updateClient,
          inspect,
          update: change,
          rollback: change,
          setPolicy: change,
        },
        restart: change,
        close,
      }));
      expect(change).not.toHaveBeenCalled();
      expect(inspect).toHaveBeenCalledTimes(2);
      expect(close).toHaveBeenCalledTimes(2);
      expect(ask).toHaveBeenCalledTimes(1);
      expect(result.code).toBe(2);
      expect(result.err).toMatch(/cancel/i);
      if (action === "update") {
        expect(result.out).toContain("eligible signed release");
        expect(result.out).not.toContain("latest");
      }
      for (const text of [
        "host-a",
        "host-b",
        "read-only",
        "host-c",
        "0.2.0",
        "0.3.0",
        "stable",
        "Active work: 2",
        "Pending approvals: 1",
        impact,
      ]) {
        expect(result.out).toContain(text);
      }
      expect(result.out).not.toContain("private-fixture");
      for (const line of result.out.split("\n")) expect(line.length).toBeLessThanOrEqual(70);
    },
  );

  it("asks once after fleet inspection and restarts only eligible computers", async () => {
    const events: string[] = [];
    const { run, hosts, port } = pairedHosts(80, async () => {
      events.push("confirm");
      return " Yes ";
    });
    for (const hostId of ["unsupported", "incompatible", "indirect", "another"]) {
      hosts.push({ hostId, origin: "https://fixture.invalid", direct: hostId !== "indirect" });
    }
    const result = await run(["restart"], { fleet: true }, async ({ hostId }) => ({
      ...port,
      updateClient: {
        ...port.updateClient,
        inspect: async () => {
          events.push("inspect " + hostId);
          return {
            ...pairedHostSnapshot,
            capabilities: {
              ...pairedHostSnapshot.capabilities,
              canRestart: hostId !== "unsupported",
              ...(hostId === "incompatible" ? { minWireVersion: "2", maxWireVersion: "2" } : {}),
            },
          };
        },
      },
      restart: async () => {
        events.push("restart " + hostId);
        return { ok: true, message: "Restart requested." };
      },
    }));
    expect(events).toEqual([
      "inspect host-a",
      "inspect unsupported",
      "inspect incompatible",
      "inspect another",
      "confirm",
      "restart host-a",
      "restart another",
    ]);
    expect(result.code).toBe(3);
    expect(result.out).toContain("2 succeeded, 4 failed");
  });

  it("never prompts in JSON mode, with --yes, on reads or when resuming", async () => {
    const ask = vi.fn(async () => "yes");
    const { run, port } = pairedHosts(80, ask);
    const restart = vi.fn(async () => ({ ok: true, message: "Restart requested." }));
    const connect = vi.fn(async () => ({ ...port, restart }));
    const id = "host-a";
    const missing = await run(["restart"], { id, json: true }, connect);
    expect(JSON.parse(missing.out)).toMatchObject({ exitCode: 2, ok: false });
    expect(missing.err).toBe("");
    expect(connect).not.toHaveBeenCalled();
    expect((await run(["restart"], { id, yes: true }, connect)).code).toBe(0);
    expect(restart).toHaveBeenCalledTimes(1);
    for (const action of ["status", "policy", "history", "check"])
      await run([action], { id }, connect);
    await run(["update"], { id, "request-id": randomUUID() }, connect);
    expect(ask).not.toHaveBeenCalled();
  });

  it("excludes ineligible paired update requests with incomplete or unsupported selectors", () => {
    for (const flags of [
      { version: true },
      { "version=0.3.0": true },
      { "channel=nightly": true },
      { "hosts-file": true },
      { to: "0.3.0" },
      { wait: "10", "stop-now": true },
      { "request-id": randomUUID(), version: "0.3.0" },
    ]) {
      expect(
        resolveRemoteHostCliCommand(["update"], { id: "host-a", yes: true, ...flags }),
      ).toBeUndefined();
    }
    expect(
      resolveRemoteHostCliCommand(["restart"], { id: "host-a", yes: true, wait: "10" }),
    ).toBeUndefined();
    expect(
      resolveRemoteHostCliCommand(["rollback"], {
        id: "host-a",
        yes: true,
        to: "0.1.0",
        "request-id": randomUUID(),
      }),
    ).toBeUndefined();
  });

  it("rejects duplicate paired fleet IDs before connecting to any host", async () => {
    const { run, hosts, port } = pairedHosts();
    hosts.push({ hostId: "host-a", origin: "https://other.invalid" });
    const connect = vi.fn(async () => port);
    const result = await run(["update"], { fleet: true, yes: true, json: true }, connect);
    expect(JSON.parse(result.out)).toMatchObject({
      exitCode: 2,
      error: expect.stringMatching(/ambiguous/i),
    });
    expect(connect).not.toHaveBeenCalled();
  });

  it("excludes ineligible paired actions before confirmation or preparation", async () => {
    const ask = vi.fn(async () => "yes");
    const { run, port } = pairedHosts(80, ask);
    const update = vi.fn(port.updateClient.update);
    const rollback = vi.fn(port.updateClient.rollback);
    const restart = vi.fn(async () => ({ ok: true, message: "Restart requested." }));
    const { policy, capabilities } = pairedHostSnapshot;
    const older = { ...capabilities, wireVersion: "0", minWireVersion: "0", maxWireVersion: "0" };
    const desktop = { ...capabilities, hostKind: "desktop" as const };
    const pinned = { ...policy, mode: "pinned" as const, pinnedVersion: "0.3.0" };
    const unavailable = { ...capabilities, canCheck: false };
    for (const [action, flags, overrides] of [
      ["check", {}, { capabilities: unavailable }],
      ["update", {}, { capabilities: unavailable }],
      ["update", {}, { policy: pinned }],
      ["update", { version: "0.4.0" }, { policy: pinned }],
      ["update", { version: "0.3.0" }, { capabilities: desktop }],
      ["check", { channel: "preview" }, { capabilities: desktop }],
      ["update", { channel: "preview" }, { capabilities: desktop }],
      ["restart", {}, { capabilities: older }],
      ["rollback", { to: "0.1.0" }, { capabilities: older }],
      [
        "rollback",
        { to: "0.1.0" },
        { rollbackCandidate: { version: "0.1.0", storeVersion: 1, compatible: false } },
      ],
    ] as const) {
      const inspect = async () => ({ ...pairedHostSnapshot, ...overrides });
      const result = await run([action], { id: "host-a", ...flags }, async () => ({
        updateClient: { ...port.updateClient, inspect, update, rollback },
        restart,
      }));
      expect(result.code).toBe(1);
    }
    expect(ask).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    expect(rollback).not.toHaveBeenCalled();
    expect(restart).not.toHaveBeenCalled();
    const connect = async () => ({
      updateClient: {
        ...port.updateClient,
        inspect: async () => ({ ...pairedHostSnapshot, policy: pinned, capabilities: older }),
        update,
      },
    });
    await run(["check"], { id: "host-a" }, connect);
    await run(["update"], { id: "host-a", version: "0.3.0" }, connect);
    expect(update.mock.calls).toMatchObject([
      [{ action: "prepare" }],
      [{ action: "prepare", targetVersion: "0.3.0" }],
    ]);
    expect(ask).toHaveBeenCalledOnce();
  });

  it("starts only the requested fleet release and keeps its ID when the session expires", async () => {
    const ask = vi.fn(async () => "yes");
    const { run, hosts, port } = pairedHosts(80, ask);
    hosts.push({ hostId: "desktop", origin: "https://desktop.invalid" });
    const update = vi.fn<HostUpdateClient["update"]>(async (request) => {
      if (request.action === "status") throw new HostUpdateClientError("Session expired", 401);
      if (request.action !== "prepare" && request.action !== "start")
        throw new Error("Unexpected action");
      return {
        ...pairedHostSnapshot.status,
        requestId: request.requestId,
        toVersion: "0.3.0",
        state: request.action === "prepare" ? "update-available" : "installing",
      };
    });
    const desktopUpdate = vi.fn(port.updateClient.update);
    const result = await run(
      ["update"],
      { fleet: true, version: "0.3.0", json: true, yes: true },
      async ({ hostId }) => ({
        updateClient: {
          ...port.updateClient,
          inspect: async () =>
            hostId !== "desktop"
              ? pairedHostSnapshot
              : {
                  ...pairedHostSnapshot,
                  capabilities: { ...pairedHostSnapshot.capabilities, hostKind: "desktop" },
                },
          update: hostId === "desktop" ? desktopUpdate : update,
        },
      }),
    );
    const [expired, restricted, desktop] = JSON.parse(result.out).results;
    expect(expired).toMatchObject({
      exitCode: 4,
      requestId: expect.any(String),
      state: "installing",
      message: expect.stringContaining("Unauthorized"),
    });
    expect(restricted.exitCode).toBe(4);
    expect(desktop).toMatchObject({ exitCode: 1, message: expect.stringContaining("Desktop") });
    expect(desktopUpdate).not.toHaveBeenCalled();
    expect(update.mock.calls).toMatchObject([
      [{ action: "prepare", requestId: expired.requestId, targetVersion: "0.3.0" }],
      [{ action: "start", requestId: expired.requestId, targetVersion: "0.3.0" }],
      [{ action: "status", requestId: expired.requestId }],
    ]);
    expect(ask).not.toHaveBeenCalled();
  });

  it("returns the paired observation ID even if the descriptor or session is revoked", async () => {
    const { run, hosts } = pairedHosts();
    hosts.push({ hostId: "revoked", origin: "https://revoked.invalid", revoked: true });
    const requestId = randomUUID();
    const connect = vi.fn(async () => {
      throw new HostUpdateClientError("Expired", 401);
    });
    const result = await run(
      ["update"],
      { fleet: true, json: true, "request-id": requestId },
      connect,
    );
    expect(result.code).toBe(4);
    expect(connect).toHaveBeenCalledOnce();
    for (const row of JSON.parse(result.out).results) {
      expect(row).toMatchObject({ exitCode: 4, requestId });
    }
  });

  it("checks paired restart availability before asking and reports a lost reply as uncertain", async () => {
    const ask = vi.fn(async () => "y");
    const { run, port } = pairedHosts(80, ask);
    const restart = vi.fn(async () => {
      throw new Error("private-fixture");
    });
    const flags = { id: "host-a" };
    const refused = await run(["restart"], flags, async () => ({
      ...port,
      restart,
      restartAvailability: async () => ({
        kind: "unavailable" as const,
        reason: "Foreground owner. Relaunch octant server run.",
      }),
    }));
    expect(ask).not.toHaveBeenCalled();
    expect(restart).not.toHaveBeenCalled();
    expect(refused.out).toContain("octant server run");
    const unknown = await run(["restart"], flags, async () => ({ ...port, restart }));
    expect(unknown.code).toBe(1);
    expect(unknown.out).toContain("octant host status");
    expect(unknown.out).not.toMatch(/try again|private-fixture/i);
    expect(restart).toHaveBeenCalledOnce();
  });

  it("offers local recovery without prompting or writing when the host refuses inspection", async () => {
    const ask = vi.fn(async () => "yes");
    const { run, port } = pairedHosts(70, ask);
    const update = vi.fn(port.updateClient.update);
    const inspect = async () => {
      throw new HostUpdateClientError("private-fixture", 405);
    };
    const result = await run(["update"], { id: "host-a" }, async () => ({
      updateClient: { ...port.updateClient, inspect, update },
    }));
    expect(result.code).toBe(1);
    expect(result.out).toContain("octant update");
    expect(result.out).not.toContain("private-fixture");
    expect(ask).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it("keeps the request ID when a confirmed update loses its start response", async () => {
    const ask = vi.fn(async () => "y");
    const { run, port } = pairedHosts(70, ask);
    const update = vi.fn<HostUpdateClient["update"]>(async (request) => {
      if (request.action === "prepare") {
        return {
          ...pairedHostSnapshot.status,
          state: "update-available",
          requestId: request.requestId,
          toVersion: "0.3.0",
        };
      }
      throw new Error("private-fixture");
    });
    const connect = async () => ({ updateClient: { ...port.updateClient, update } });
    const result = await run(["update"], { id: "host-a", wait: "4", version: "0.3.0" }, connect);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(result.code).toBe(1);
    expect(result.out).toContain("4 minutes");
    const requestId = result.out.match(/--request-id ([\da-f-]{36})/)?.[1];
    expect(requestId).toBeDefined();
    expect(result.out.slice(result.out.indexOf("FAIL"))).toContain(`--request-id ${requestId}`);
    expect(result.out).not.toContain("private-fixture");
    expect(update.mock.calls).toMatchObject([
      [{ action: "prepare", requestId }],
      [{ action: "start", requestId, drain: { kind: "wait", minutes: 4 } }],
    ]);
    const json = await run(["update"], { id: "host-a", json: true, yes: true }, connect);
    expect(JSON.parse(json.out).results[0]).toMatchObject({
      exitCode: 1,
      requestId: expect.any(String),
      message: expect.stringContaining("--request-id"),
    });
  });

  async function authenticatedHost() {
    const requests: unknown[] = [];
    let serviceMode = "service";
    let revoked = false;
    const accepted = { kind: "accepted", action: "restart", message: "Restart requested." };
    const refused = {
      kind: "refused",
      action: "restart",
      code: "restart-unavailable",
      guidance: "Use the local service manager.",
    };
    const replies = [
      Response.json(accepted),
      Response.json(refused),
      Response.json({ ...accepted, action: "stop" }),
      new Response(null, { status: 403 }),
      new Response(null, { status: 405 }),
    ];
    // The previous host would drain on a bare restart. Exercise its strict
    // decoder on the actual signed request so a retry cannot silently stop it.
    const decodeLegacy = Schema.decodeUnknownSync(Schema.Struct({ action: HostLifecycleAction }), {
      onExcessProperty: "error",
    });
    const server = createFakeRemoteServer({
      get revoked() {
        return revoked;
      },
      handleProductRequest({ path, method, headers, body }) {
        requests.push({ path, method, body, local: headers.has("x-octant-window-capability") });
        if (path === "/api/host-control/update") return Response.json(pairedHostSnapshot);
        if (path === "/api/host-control/status") {
          const available = { kind: "available" };
          return Response.json({
            identity: { hostId: HOST_ID, instanceId: "instance-1", serviceMode },
            versions: { server: "0.2.0", wire: "1" },
            readiness: {
              store: { state: "current", integrity: "ok" },
              replay: { journalHead: 12, projections: 3 },
              clientsConnected: 1,
              uptimeSeconds: 12,
            },
            policy: { kind: "known", enabled: true, updatedAt: NOW_ISO },
            capabilities: [],
            work: { active: 0, attentionRequired: false },
            lifecycle: {
              restart: available,
              stop: available,
              enable: available,
              disable: available,
            },
          });
        }
        const reply = replies.shift();
        if (reply) return reply;
        expect(() => decodeLegacy(body)).toThrow();
        return new Response(null, { status: 400 });
      },
    });
    const deviceKeyStore = createInMemoryDeviceKeyStore();
    const deviceId = randomUUID();
    const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
      "sign",
      "verify",
    ]);
    const keyId = await deviceKeyStore.set(keys, {
      origin: ORIGIN,
      hostId: decodeStableHostId(HOST_ID),
      deviceId,
    });
    const key = await createPairingDeviceKeyAdapter(deviceKeyStore, keyId).loadOrCreate();
    server.registerDevice({ deviceId, ...key });
    await deviceKeyStore.updateMetadata(keyId, {
      deviceId,
      credentialGeneration: 1,
      hostKeyFingerprint: HOST_KEY_FINGERPRINT,
      listenerTrust: { current: { kind: "platform" } },
    });
    const connect = (host: PairedHostDescriptor) =>
      openAuthenticatedRemoteHostPort({ host, deviceKeyStore, fetchImpl: server.fetch });
    return {
      server,
      requests,
      connect,
      accepted,
      refused,
      revoke: () => {
        revoked = true;
      },
      foreground: () => {
        serviceMode = "foreground";
      },
    };
  }

  it.each(["restart", "update"])(
    "recognizes revoked paired access during session renewal before %s",
    async (action) => {
      const { requests, connect, revoke } = await authenticatedHost();
      vi.useFakeTimers({ toFake: ["Date"] });
      try {
        const { run, hosts } = pairedHosts(80, async () => {
          revoke();
          vi.setSystemTime(Date.now() + 20 * 60_000);
          return "yes";
        });
        hosts.push({ hostId: HOST_ID, origin: ORIGIN });
        const result = await run([action], { id: HOST_ID }, connect);
        expect(result.code).toBe(4);
        expect(result.out).toContain("Unauthorized");
        expect(result.out).not.toMatch(/acceptance is unknown|connection dropped/i);
        expect(requests).toMatchObject([
          { body: { action: "inspect" } },
          ...(action === "restart" ? [{ method: "GET", path: "/api/host-control/status" }] : []),
        ]);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it("uses the paired device proof for restart and respects the host's answer", async () => {
    const {
      server,
      requests,
      connect,
      accepted,
      refused,
      foreground: switchToForeground,
    } = await authenticatedHost();
    const { run, hosts } = pairedHosts();
    hosts.push({ hostId: HOST_ID, origin: ORIGIN });
    const restart = async (id = HOST_ID) => {
      const result = await run(["restart"], { id, yes: true, json: true }, connect);
      return JSON.parse(result.out).results[0];
    };
    hosts.push({ hostId: "wrong-id", origin: ORIGIN });
    expect(await restart("wrong-id")).toMatchObject({ exitCode: 4 });
    expect(requests).toEqual([]);
    expect(await restart()).toMatchObject({ exitCode: 0, message: accepted.message });
    expect(server.productProofVerified()).toBe(true);
    expect(await restart()).toMatchObject({ exitCode: 1, message: refused.guidance });
    expect(await restart()).toMatchObject({ exitCode: 1 });
    expect(await restart()).toMatchObject({ exitCode: 4 });
    expect(await restart()).toMatchObject({
      exitCode: 1,
      message: expect.stringContaining("octant update"),
    });
    expect(await restart()).toMatchObject({
      exitCode: 1,
      message: expect.stringContaining("octant server restart"),
    });
    expect(requests).toEqual(
      Array.from({ length: 6 }, () => [
        {
          path: "/api/host-control/update",
          method: "POST",
          body: { action: "inspect" },
          local: false,
        },
        { path: "/api/host-control/status", method: "GET", body: undefined, local: false },
        {
          path: "/api/host-control/lifecycle",
          method: "POST",
          body: { action: "restart", requireSupervisedRestart: true },
          local: false,
        },
      ]).flat(),
    );
    switchToForeground();
    requests.length = 0;
    const foreground = await restart();
    expect(foreground).toMatchObject({
      exitCode: 1,
      message: expect.stringContaining("octant server run"),
    });
    expect(foreground.message).not.toContain("octant server restart");
    expect(requests).toMatchObject([
      { path: "/api/host-control/update", method: "POST" },
      { path: "/api/host-control/status", method: "GET" },
    ]);
  });

  it.each([70, 80])(
    "keeps paired host errors readable and private at %i columns",
    async (columns) => {
      const { run, hosts } = pairedHosts(columns);
      const connect = vi.fn(async () => {
        throw new HostUpdateClientError("private-fixture-token", 404);
      });
      hosts.push({ hostId: "revoked", origin: "https://fixture.invalid", revoked: true });
      hosts.push({ hostId: "host-b", origin: "https://duplicate.invalid" });
      const ambiguous = await run(["update"], { id: "host-b", yes: true }, connect);
      expect(ambiguous).toMatchObject({
        code: 2,
        out: "",
        err: expect.stringContaining("Ambiguous"),
      });
      const revoked = await run(["update"], { id: "revoked", yes: true }, connect);
      expect(revoked).toMatchObject({ code: 4, out: expect.stringContaining("revoked") });
      expect(connect).not.toHaveBeenCalled();
      const old = await run(["status"], { id: "host-a" }, connect);
      expect(old.code).toBe(1);
      expect(old.out).toContain("older Octant");
      expect(old.out).toContain("octant update");
      const unavailable = await run(["status"], { id: "host-a" }, async () => {
        throw new HostUpdateClientError(
          "Offline. pairing-code=private-fixture-code\n\u001b[31mhttps://10.0.0.2:8443",
          503,
        );
      });
      expect(unavailable.out).toContain("Offline.");
      for (const line of [ambiguous.err, revoked.out, old.out, unavailable.out]
        .join("\n")
        .split("\n")) {
        expect(line).not.toMatch(/private-fixture|10\.0\.0\.2/u);
        expect(line).not.toContain("\u001b");
        expect(line.length).toBeLessThanOrEqual(columns);
      }
    },
  );

  it.each([70, 80])(
    "shows rollback and unsupported restart results at %i columns",
    async (columns) => {
      const { run, port } = pairedHosts(columns);
      const rollback = vi.fn<HostUpdateClient["rollback"]>(
        async ({ requestId, targetVersion }) => ({
          ...pairedHostSnapshot.status,
          requestId,
          state: "updated",
          toVersion: targetVersion,
        }),
      );
      const connect = async () => ({ updateClient: { ...port.updateClient, rollback } });
      const flags = { id: "host-a", yes: true };
      const missing = await run(["rollback"], flags, connect);
      expect(missing).toMatchObject({ code: 2, err: expect.stringContaining("--to") });
      const reverted = await run(["rollback"], { ...flags, to: "0.1.0" }, connect);
      expect(reverted).toMatchObject({ code: 0, out: expect.stringContaining("0.2.0 -> 0.1.0") });
      expect(rollback).toHaveBeenCalledTimes(1);
      const restart = await run(["restart"], flags, connect);
      expect(restart).toMatchObject({ code: 1, out: expect.stringContaining("not supported") });
      for (const line of [missing.err, reverted.out, restart.out].join("\n").split("\n")) {
        expect(line.length).toBeLessThanOrEqual(columns);
      }
    },
  );

  it("keeps the origin in JSON host lists without echoing pairing details", async () => {
    const { run, hosts } = pairedHosts();
    hosts.push({
      hostId: "host-c",
      origin: "https://user:private-fixture@fixture.invalid:8443/pair?code=private-fixture",
      label: "Staging token=private-fixture",
      pin: "private-fixture",
      fingerprint: "private-fixture",
    });
    const list = await run(["list"], { json: true });
    expect(list.code).toBe(0);
    expect(list.out).not.toContain("private-fixture");
    expect(JSON.parse(list.out).hosts[2]).toMatchObject({
      hostId: "host-c",
      origin: "https://fixture.invalid:8443",
    });
  });

  it.each([70, 80])(
    "shows a usable request ID after a dropped paired update at %i columns",
    async (columns) => {
      const { run, port } = pairedHosts(columns);
      const update = vi.fn<HostUpdateClient["update"]>(async (request) => {
        if (request.action !== "prepare" && request.action !== "start") {
          throw new Error("private-fixture-token");
        }
        return {
          ...pairedHostSnapshot.status,
          requestId: request.requestId,
          state: request.action === "prepare" ? "update-available" : "running",
          toVersion: "0.3.0",
        };
      });
      const connect = async () => ({ updateClient: { ...port.updateClient, update } });
      const policy = await run(["policy"], { id: "host-a" }, connect);
      expect(policy.out).toContain("channel=stable");
      const check = await run(["check"], { id: "host-a" }, connect);
      expect(check.out).toContain("update-available");
      expect(check.out).toContain("0.2.0 -> 0.3.0");
      const result = await run(["update"], { id: "host-a", yes: true }, connect);
      expect(result.code).toBe(1);
      expect(result.out).not.toContain("private-fixture");
      const failure = result.out.slice(result.out.indexOf("FAIL"));
      expect(failure).toContain("Connection dropped");
      expect(failure).toContain("running");
      const requests = update.mock.calls.map(([request]) => request);
      expect(requests.map((request) => request.action)).toEqual([
        "prepare",
        "prepare",
        "start",
        "status",
      ]);
      const start = requests.find((request) => request.action === "start");
      expect(failure).toContain(`--request-id ${start?.requestId}`);
      for (const line of result.out.split("\n")) expect(line.length).toBeLessThanOrEqual(columns);
    },
  );

  it("enforces exact target matching, confirmation, authority, resume by requestId, and partial fleet exit codes in `octant host`", async () => {
    const { run, port } = pairedHosts();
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
    const fleetRes = await run(["status"], { fleet: true, json: true }, async () => port);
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

  async function prepareOnHost(
    action: "check" | "update",
    options: {
      readonly requestId?: string;
      readonly readyAfter?: number;
      readonly revoked?: boolean;
    } = {},
  ) {
    const { run, port } = pairedHosts();
    let elapsed = 0;
    const update = vi.fn<HostUpdateClient["update"]>(async (req) => {
      if (!("requestId" in req)) throw new Error("expected update request");
      const base = {
        hostKind: "headless",
        fromVersion: "0.2.0",
        requestId: req.requestId,
      } as const;
      if (req.action === "start") return { ...base, state: "updated" };
      if (req.action === "status" && options.revoked)
        throw new HostUpdateClientError("Access revoked", 403);
      return {
        ...base,
        state: elapsed >= (options.readyAfter ?? 150_000) ? "update-available" : "preparing",
      };
    });
    const command: Record<string, string | boolean> =
      options.requestId === undefined
        ? {
            yes: true,
            channel: "preview",
            version: "0.3.0",
            ...(action === "update" ? { wait: "1" } : {}),
          }
        : { "request-id": options.requestId };
    const result = await run(
      [action],
      { id: "host-a", json: true, ...command },
      async () => ({ updateClient: { ...port.updateClient, update } }),
      async (ms) => {
        elapsed += ms;
      },
    );
    const calls = update.mock.calls.map(([req]) => req);
    const row = JSON.parse(result.out).results[0];
    const issued = calls.filter((req) => req.action !== "status");
    return { code: result.code, row, calls, issued, elapsed };
  }

  it("waits for slow preparation and starts the requested build once with the same drain choice", async () => {
    const { code, row, calls, issued } = await prepareOnHost("update");
    expect(code).toBe(HOST_CLI_EXIT.OK);
    expect(row).toMatchObject({ state: "updated", requestId: expect.any(String) });
    expect(calls.every((req) => "requestId" in req && req.requestId === row.requestId)).toBe(true);
    const intent = {
      requestId: row.requestId,
      expectedCurrentVersion: "0.2.0",
      ring: "candidate",
      targetVersion: "0.3.0",
    };
    expect(issued).toEqual([
      { action: "prepare", ...intent },
      { action: "start", ...intent, drain: { kind: "wait", minutes: 1 } },
    ]);
  });

  it("checks a slow download without installing the available build", async () => {
    const { code, row, issued } = await prepareOnHost("check");
    expect(code).toBe(HOST_CLI_EXIT.OK);
    expect(row.state).toBe("update-available");
    expect(issued.map((req) => req.action)).toEqual(["prepare"]);
  });

  it("reports a timeout with the original request and no installation", async () => {
    const { code, row, issued, elapsed } = await prepareOnHost("update", { readyAfter: Infinity });
    expect(elapsed).toBe(15 * 60_000);
    expect(code).toBe(HOST_CLI_EXIT.FAILED);
    expect(row).toMatchObject({
      state: "preparing",
      ok: false,
      requestId: expect.any(String),
      message: expect.stringMatching(/timed out.*retry/i),
    });
    expect(issued).toMatchObject([{ action: "prepare", requestId: row.requestId }]);
  });

  it("reports revoked access while polling and leaves installation unrequested", async () => {
    const { code, issued, row } = await prepareOnHost("update", { revoked: true });
    expect(code).toBe(HOST_CLI_EXIT.UNAUTHORIZED);
    expect(row).toMatchObject({ requestId: expect.any(String), state: "preparing" });
    expect(issued).toMatchObject([{ action: "prepare", requestId: row.requestId }]);
  });

  it("keeps the unauthorized exit code when the host revokes access during installation", async () => {
    const { run, port } = pairedHosts();
    const requestId = randomUUID();
    const update = vi.fn<HostUpdateClient["update"]>(async (request) => {
      if (request.action !== "status" || !request.requestId) throw new Error("unexpected write");
      if (update.mock.calls.length > 1) throw new HostUpdateClientError("Access revoked", 403);
      return { ...pairedHostSnapshot.status, state: "running", requestId: request.requestId };
    });
    const result = await run(["update"], { id: "host-a", "request-id": requestId }, async () => ({
      updateClient: { ...port.updateClient, update },
    }));
    expect(result.code).toBe(HOST_CLI_EXIT.UNAUTHORIZED);
    expect(result.out).toContain("Unauthorized");
    expect(result.out).toContain(`--request-id ${requestId}`);
    expect(update.mock.calls).toEqual([
      [{ action: "status", requestId }],
      [{ action: "status", requestId }],
    ]);
    update.mockClear();
    const json = await run(
      ["update"],
      { id: "host-a", "request-id": requestId, json: true },
      async () => ({
        updateClient: { ...port.updateClient, update },
      }),
    );
    expect(JSON.parse(json.out).results[0]).toMatchObject({
      requestId,
      state: "running",
      exitCode: 4,
      message: expect.stringContaining("Unauthorized"),
    });
  });

  it("distinguishes a prepared build from an installation when resuming", async () => {
    const requestId = randomUUID();
    const { code, row, issued } = await prepareOnHost("update", { requestId });
    expect(code).toBe(HOST_CLI_EXIT.FAILED);
    expect(row).toMatchObject({
      requestId,
      state: "update-available",
      message: expect.stringMatching(/not started/i),
    });
    expect(issued).toEqual([]);
  });

  it("does not treat an unknown request ID as consent to prepare or install", async () => {
    const { run, port } = pairedHosts();
    const requestId = randomUUID();
    const update = vi.fn(port.updateClient.update);
    const result = await run(["update"], { id: "host-a", "request-id": requestId }, async () => ({
      updateClient: { ...port.updateClient, update },
    }));
    expect(result.code).toBe(HOST_CLI_EXIT.FAILED);
    expect(update.mock.calls).toEqual([[{ action: "status", requestId }]]);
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
