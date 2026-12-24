import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  acquireHostRuntimeOwner,
  deriveHostRuntimeHostId,
  encodeHeadlessArtifactManifest,
  HEADLESS_ARTIFACT_MANIFEST_FILENAME,
  HostRuntimeOwnershipError,
  prepareHostRuntimePaths,
  readHostRuntimeProcessStart,
  requestHostRuntimeControl,
  resolveHostRuntimePaths,
  type HeadlessArtifactManifest,
  type HostRuntimeControlResponse,
} from "@octant/host-runtime";
import { afterEach, describe, expect, it } from "vitest";
import {
  createHostHeadlessUpgradePorts,
  createLocalHeadlessUpgradePorts,
  resolveHeadlessArtifactCliCommand,
  runHeadlessArtifactCliCommand,
} from "./artifactCommand";
import type { HeadlessUpgradePorts } from "./artifactInstall";
import { createSystemdUserServiceManager } from "./serviceManager";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { force: true, recursive: true });
});

function temporaryRoot(prefix: string): string {
  const root = mkdtempSync(join(realpathSync(tmpdir()), prefix));
  roots.push(root);
  return root;
}

const runtime = {
  platform: process.platform === "darwin" ? "darwin" : "linux",
  arch: process.arch === "arm64" ? "arm64" : "x64",
  wireVersion: "1",
} as const;

const defaults = { installRoot: "/default/install", dataDirectory: "/default/data" } as const;

function writeArtifact(options: {
  readonly version: string;
  readonly storeVersion: number;
}): string {
  const root = temporaryRoot("octant-cmd-artifact-");
  const contents: ReadonlyArray<readonly [string, string, string]> = [
    ["server", "lib/server/main.mjs", `server-${options.version}`],
    ["cli", "bin/octant", `cli-${options.version}`],
    ["web-assets", "share/web/index.html", "<html></html>"],
    ["native-module", "lib/native/better_sqlite3.node", "native-bytes"],
    ["migrations", "share/migrations.json", `{"storeVersion":${options.storeVersion}}`],
    ["notices", "share/NOTICES.txt", "notices"],
    ["service-template", "share/service/octant.service.template", "[Unit]"],
    ["runtime", "lib/runtime/bun", "runtime-bytes"],
  ];
  const manifest: HeadlessArtifactManifest = {
    schemaVersion: 1,
    product: "octant",
    artifactVersion: options.version,
    target: { platform: runtime.platform, arch: runtime.arch },
    wireVersion: "1",
    storeVersion: options.storeVersion,
    components: contents.map(([role, path, body]) => ({
      role: role as HeadlessArtifactManifest["components"][number]["role"],
      path,
      sha256: createHash("sha256").update(body).digest("hex"),
      byteLength: Buffer.byteLength(body),
      ...(role === "server" || role === "cli" || role === "web-assets"
        ? { version: options.version }
        : {}),
    })),
  };
  for (const [, path, body] of contents) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), body);
  }
  writeFileSync(
    join(root, HEADLESS_ARTIFACT_MANIFEST_FILENAME),
    encodeHeadlessArtifactManifest(manifest),
  );
  return root;
}

function fixturePorts(overrides?: {
  readonly candidateHealthy?: boolean;
  readonly restoreSucceeds?: boolean;
}): HeadlessUpgradePorts {
  return {
    requestOwnerBackup: async (label) => ({
      path: `/data/octant.sqlite3.backup-${label}`,
      migrationVersion: 1,
      journalHead: 1,
      byteLength: 1_024,
    }),
    requestOwnerStop: async () => true,
    acquireMaintenanceOwner: async () => ({ release: async () => undefined }),
    startService: async () => undefined,
    stopService: async () => undefined,
    observeHealth: async () => ((overrides?.candidateHealthy ?? true) ? "ready" : "unready"),
    restoreStore: async () => {
      if (overrides?.restoreSucceeds === false) throw new Error("restore failed");
    },
  };
}

function collector(): { readonly write: (chunk: string) => void; text: () => string } {
  const chunks: string[] = [];
  return { write: (chunk) => void chunks.push(chunk), text: () => chunks.join("") };
}

describe("resolveHeadlessArtifactCliCommand", () => {
  it("parses install with defaults and explicit overrides", () => {
    expect(resolveHeadlessArtifactCliCommand(["install"], { artifact: "/a" }, defaults)).toEqual({
      action: "install",
      artifactRoot: "/a",
      installRoot: "/default/install",
      selfBuilt: false,
    });
    expect(
      resolveHeadlessArtifactCliCommand(
        ["install"],
        { artifact: "/a", "install-root": "/opt/atlas" },
        defaults,
      ),
    ).toEqual({
      action: "install",
      artifactRoot: "/a",
      installRoot: "/opt/atlas",
      selfBuilt: false,
    });
  });

  it("marks a build the person made themselves only when they pass --self-built", () => {
    expect(
      resolveHeadlessArtifactCliCommand(
        ["install"],
        { artifact: "/a", "self-built": true },
        defaults,
      ),
    ).toMatchObject({ action: "install", selfBuilt: true });
    expect(
      resolveHeadlessArtifactCliCommand(
        ["upgrade"],
        { artifact: "/a", "self-built": true },
        defaults,
      ),
    ).toMatchObject({ action: "upgrade", selfBuilt: true });
    expect(
      resolveHeadlessArtifactCliCommand(
        ["install"],
        { artifact: "/a", "self-built": "yes" },
        defaults,
      ),
    ).toBeUndefined();
    expect(
      resolveHeadlessArtifactCliCommand(["uninstall"], { "self-built": true }, defaults),
    ).toBeUndefined();
  });

  it("rejects install without an artifact and with unknown flags", () => {
    expect(resolveHeadlessArtifactCliCommand(["install"], {}, defaults)).toBeUndefined();
    expect(
      resolveHeadlessArtifactCliCommand(["install"], { artifact: "/a", force: true }, defaults),
    ).toBeUndefined();
    expect(
      resolveHeadlessArtifactCliCommand(["install", "extra"], { artifact: "/a" }, defaults),
    ).toBeUndefined();
  });

  it("parses upgrade like install", () => {
    expect(resolveHeadlessArtifactCliCommand(["upgrade"], { artifact: "/a" }, defaults)).toEqual({
      action: "upgrade",
      artifactRoot: "/a",
      installRoot: "/default/install",
      selfBuilt: false,
    });
  });

  it("parses uninstall and requires exact confirmation for data removal", () => {
    expect(resolveHeadlessArtifactCliCommand(["uninstall"], {}, defaults)).toEqual({
      action: "uninstall",
      installRoot: "/default/install",
      dataDirectory: "/default/data",
      removeData: false,
    });
    expect(
      resolveHeadlessArtifactCliCommand(
        ["uninstall"],
        { "remove-data": true, confirm: "/default/data" },
        defaults,
      ),
    ).toEqual({
      action: "uninstall",
      installRoot: "/default/install",
      dataDirectory: "/default/data",
      removeData: true,
      confirmation: "/default/data",
    });
    // remove-data without a confirmation string never parses.
    expect(
      resolveHeadlessArtifactCliCommand(["uninstall"], { "remove-data": true }, defaults),
    ).toBeUndefined();
  });
});

describe("runHeadlessArtifactCliCommand", () => {
  it("installs an artifact and reports the activated version", async () => {
    const installRoot = join(temporaryRoot("octant-cmd-install-"), "install");
    const artifact = writeArtifact({ version: "1.0.0", storeVersion: 1 });
    const stdout = collector();
    const stderr = collector();
    const code = await runHeadlessArtifactCliCommand({
      command: { action: "install", artifactRoot: artifact, installRoot, selfBuilt: true },
      runtime,
      dataDirectory: join(installRoot, "..", "data"),
      ports: fixturePorts(),
      stdout,
      stderr,
    });
    expect(code).toBe(0);
    expect(stdout.text()).toContain("1.0.0");
    expect(readlinkSync(join(installRoot, "current"))).toBe(join(installRoot, "versions", "1.0.0"));
  });

  it("leaves the state directory private when the install root is created inside it", async () => {
    const stateDirectory = join(
      temporaryRoot("octant-cmd-fresh-home-"),
      ".local",
      "state",
      "octant",
    );
    const installRoot = join(stateDirectory, "install");
    const code = await runHeadlessArtifactCliCommand({
      command: {
        action: "install",
        artifactRoot: writeArtifact({ version: "1.0.0", storeVersion: 1 }),
        installRoot,
        selfBuilt: true,
      },
      runtime,
      dataDirectory: join(stateDirectory, "..", "data"),
      stateDirectory,
      ports: fixturePorts(),
      stdout: collector(),
      stderr: collector(),
    });
    expect(code).toBe(0);
    // The host refuses a state directory any other user can read.
    expect(statSync(stateDirectory).mode & 0o777).toBe(0o700);
  });

  it("makes a state directory an earlier install left open private again", async () => {
    const stateDirectory = join(
      temporaryRoot("octant-cmd-reinstall-home-"),
      ".local",
      "state",
      "octant",
    );
    mkdirSync(stateDirectory, { recursive: true });
    chmodSync(stateDirectory, 0o755);
    const installRoot = join(stateDirectory, "install");
    const code = await runHeadlessArtifactCliCommand({
      command: {
        action: "install",
        artifactRoot: writeArtifact({ version: "1.0.0", storeVersion: 1 }),
        installRoot,
        selfBuilt: true,
      },
      runtime,
      dataDirectory: join(stateDirectory, "..", "data"),
      stateDirectory,
      ports: fixturePorts(),
      stdout: collector(),
      stderr: collector(),
    });
    expect(code).toBe(0);
    expect(statSync(stateDirectory).mode & 0o777).toBe(0o700);
  });

  it("refuses a state directory that is a link instead of installing into it", async () => {
    const home = temporaryRoot("octant-cmd-linked-home-");
    const target = join(home, "elsewhere");
    mkdirSync(target, { recursive: true });
    const stateDirectory = join(home, "state-octant");
    symlinkSync(target, stateDirectory);
    const stderr = collector();
    const code = await runHeadlessArtifactCliCommand({
      command: {
        action: "install",
        artifactRoot: writeArtifact({ version: "1.0.0", storeVersion: 1 }),
        installRoot: join(stateDirectory, "install"),
        selfBuilt: true,
      },
      runtime,
      dataDirectory: join(home, "data"),
      stateDirectory,
      ports: fixturePorts(),
      stdout: collector(),
      stderr,
    });
    expect(code).toBe(1);
    expect(stderr.text()).toContain("is not a plain directory");
    expect(existsSync(join(target, "install"))).toBe(false);
  });

  it("maps a rejected artifact to a non-zero exit and stderr guidance", async () => {
    const installRoot = join(temporaryRoot("octant-cmd-install-"), "install");
    const artifact = writeArtifact({ version: "1.0.0", storeVersion: 1 });
    writeFileSync(join(artifact, "lib/server/main.mjs"), "tampered");
    const stdout = collector();
    const stderr = collector();
    const code = await runHeadlessArtifactCliCommand({
      command: { action: "install", artifactRoot: artifact, installRoot, selfBuilt: true },
      runtime,
      dataDirectory: join(installRoot, "..", "data"),
      ports: fixturePorts(),
      stdout,
      stderr,
    });
    expect(code).toBe(1);
    expect(stderr.text()).toContain("rejected");
  });

  it("refuses a build with no release signature and says how to proceed", async () => {
    const installRoot = join(temporaryRoot("octant-cmd-install-"), "install");
    const stderr = collector();
    const code = await runHeadlessArtifactCliCommand({
      command: {
        action: "install",
        artifactRoot: writeArtifact({ version: "1.0.0", storeVersion: 1 }),
        installRoot,
        selfBuilt: false,
      },
      runtime,
      dataDirectory: join(installRoot, "..", "data"),
      ports: fixturePorts(),
      stdout: collector(),
      stderr,
    });
    expect(code).toBe(1);
    expect(stderr.text()).toContain("--self-built");
    expect(existsSync(join(installRoot, "versions", "1.0.0"))).toBe(false);
  });

  it("reports a successful upgrade with exit code zero", async () => {
    const base = temporaryRoot("octant-cmd-upgrade-");
    const installRoot = join(base, "install");
    await runHeadlessArtifactCliCommand({
      command: {
        action: "install",
        artifactRoot: writeArtifact({ version: "1.0.0", storeVersion: 1 }),
        installRoot,
        selfBuilt: true,
      },
      runtime,
      dataDirectory: join(base, "data"),
      ports: fixturePorts(),
      stdout: collector(),
      stderr: collector(),
    });
    const stdout = collector();
    const code = await runHeadlessArtifactCliCommand({
      command: {
        action: "upgrade",
        artifactRoot: writeArtifact({ version: "1.1.0", storeVersion: 2 }),
        installRoot,
        selfBuilt: true,
      },
      runtime,
      dataDirectory: join(base, "data"),
      ports: fixturePorts(),
      stdout,
      stderr: collector(),
    });
    expect(code).toBe(0);
    expect(stdout.text()).toContain("1.1.0");
  });

  it("reports a rollback as a failure with recovery detail on stderr", async () => {
    const base = temporaryRoot("octant-cmd-upgrade-");
    const installRoot = join(base, "install");
    await runHeadlessArtifactCliCommand({
      command: {
        action: "install",
        artifactRoot: writeArtifact({ version: "1.0.0", storeVersion: 1 }),
        installRoot,
        selfBuilt: true,
      },
      runtime,
      dataDirectory: join(base, "data"),
      ports: fixturePorts(),
      stdout: collector(),
      stderr: collector(),
    });
    const stderr = collector();
    const code = await runHeadlessArtifactCliCommand({
      command: {
        action: "upgrade",
        artifactRoot: writeArtifact({ version: "1.1.0", storeVersion: 2 }),
        installRoot,
        selfBuilt: true,
      },
      runtime,
      dataDirectory: join(base, "data"),
      ports: fixturePorts({ candidateHealthy: false }),
      stdout: collector(),
      stderr,
    });
    expect(code).toBe(1);
    expect(stderr.text()).toContain("rolled back");
    expect(readlinkSync(join(installRoot, "current"))).toBe(join(installRoot, "versions", "1.0.0"));
  });

  it("surfaces recovery guidance when the rollback restore fails", async () => {
    const base = temporaryRoot("octant-cmd-upgrade-");
    const installRoot = join(base, "install");
    await runHeadlessArtifactCliCommand({
      command: {
        action: "install",
        artifactRoot: writeArtifact({ version: "1.0.0", storeVersion: 1 }),
        installRoot,
        selfBuilt: true,
      },
      runtime,
      dataDirectory: join(base, "data"),
      ports: fixturePorts(),
      stdout: collector(),
      stderr: collector(),
    });
    const stderr = collector();
    const code = await runHeadlessArtifactCliCommand({
      command: {
        action: "upgrade",
        artifactRoot: writeArtifact({ version: "1.1.0", storeVersion: 2 }),
        installRoot,
        selfBuilt: true,
      },
      runtime,
      dataDirectory: join(base, "data"),
      ports: fixturePorts({ candidateHealthy: false, restoreSucceeds: false }),
      stdout: collector(),
      stderr,
    });
    expect(code).toBe(1);
    expect(stderr.text()).toContain("Preserve the entire data directory");
    expect(stderr.text()).toContain("verified backup for this host and Octant 1.0.0");
  });

  it("uninstalls while preserving data, and removes data only with exact confirmation", async () => {
    const base = temporaryRoot("octant-cmd-uninstall-");
    const installRoot = join(base, "install");
    const dataDirectory = join(base, "data");
    mkdirSync(dataDirectory, { recursive: true });
    writeFileSync(join(dataDirectory, "octant.sqlite3"), "store-bytes");
    await runHeadlessArtifactCliCommand({
      command: {
        action: "install",
        artifactRoot: writeArtifact({ version: "1.0.0", storeVersion: 1 }),
        installRoot,
        selfBuilt: true,
      },
      runtime,
      dataDirectory,
      ports: fixturePorts(),
      stdout: collector(),
      stderr: collector(),
    });

    const preserved = await runHeadlessArtifactCliCommand({
      command: { action: "uninstall", installRoot, dataDirectory, removeData: false },
      runtime,
      dataDirectory,
      ports: fixturePorts(),
      stdout: collector(),
      stderr: collector(),
    });
    expect(preserved).toBe(0);
    expect(existsSync(installRoot)).toBe(false);
    expect(existsSync(join(dataDirectory, "octant.sqlite3"))).toBe(true);

    const wrongConfirmation = await runHeadlessArtifactCliCommand({
      command: {
        action: "uninstall",
        installRoot,
        dataDirectory,
        removeData: true,
        confirmation: "/wrong",
      },
      runtime,
      dataDirectory,
      ports: fixturePorts(),
      stdout: collector(),
      stderr: collector(),
    });
    expect(wrongConfirmation).toBe(1);
    expect(existsSync(join(dataDirectory, "octant.sqlite3"))).toBe(true);

    const removed = await runHeadlessArtifactCliCommand({
      command: {
        action: "uninstall",
        installRoot,
        dataDirectory,
        removeData: true,
        confirmation: dataDirectory,
      },
      runtime,
      dataDirectory,
      ports: fixturePorts(),
      stdout: collector(),
      stderr: collector(),
    });
    expect(removed).toBe(0);
    expect(existsSync(dataDirectory)).toBe(false);
  });

  it("leaves both the installation and user data intact when --remove-data confirmation does not match", async () => {
    const base = temporaryRoot("octant-cmd-uninstall-bad-confirm-");
    const installRoot = join(base, "install");
    const dataDirectory = join(base, "data");
    mkdirSync(dataDirectory, { recursive: true });
    writeFileSync(join(dataDirectory, "octant.sqlite3"), "store-bytes");
    await runHeadlessArtifactCliCommand({
      command: {
        action: "install",
        artifactRoot: writeArtifact({ version: "1.0.0", storeVersion: 1 }),
        installRoot,
        selfBuilt: true,
      },
      runtime,
      dataDirectory,
      ports: fixturePorts(),
      stdout: collector(),
      stderr: collector(),
    });

    const stderr = collector();
    const code = await runHeadlessArtifactCliCommand({
      command: {
        action: "uninstall",
        installRoot,
        dataDirectory,
        removeData: true,
        confirmation: "/wrong/path",
      },
      runtime,
      dataDirectory,
      ports: fixturePorts(),
      stdout: collector(),
      stderr,
    });
    expect(code).toBe(1);
    expect(stderr.text()).toContain("exact canonical data directory");
    expect(existsSync(join(installRoot, "current"))).toBe(true);
    expect(existsSync(join(dataDirectory, "octant.sqlite3"))).toBe(true);
  });
});

describe("createLocalHeadlessUpgradePorts", () => {
  function localPorts(options: {
    readonly responses: Partial<
      Record<"backup" | "stop" | "status", HostRuntimeControlResponse | undefined>
    >;
    readonly maintenance?: "owner" | "attached";
  }): { readonly ports: HeadlessUpgradePorts; readonly serviceEvents: string[] } {
    const serviceEvents: string[] = [];
    const ports = createLocalHeadlessUpgradePorts({
      control: {
        request: async (request) => options.responses[request.type as "backup" | "stop" | "status"],
      },
      serviceManager: {
        start: async () => void serviceEvents.push("start"),
        stop: async () => void serviceEvents.push("stop"),
      },
      acquireMaintenance: async () =>
        (options.maintenance ?? "owner") === "owner"
          ? { kind: "owner", release: async () => void serviceEvents.push("release") }
          : { kind: "attached" },
      sleep: async () => undefined,
      healthAttempts: 2,
    });
    return { ports, serviceEvents };
  }

  it("maps owner backup outcomes onto verified receipts and fails closed otherwise", async () => {
    const created = localPorts({
      responses: {
        backup: {
          ok: true,
          backup: {
            outcome: "created",
            path: "/data/b",
            migrationVersion: 3,
            journalHead: 9,
            byteLength: 512,
          },
        },
      },
    });
    await expect(created.ports.requestOwnerBackup("pre-upgrade")).resolves.toEqual({
      path: "/data/b",
      migrationVersion: 3,
      journalHead: 9,
      byteLength: 512,
    });
    const failed = localPorts({
      responses: { backup: { ok: true, backup: { outcome: "failed", code: "backup-failed" } } },
    });
    await expect(failed.ports.requestOwnerBackup("pre-upgrade")).resolves.toBeUndefined();
    const absent = localPorts({ responses: {} });
    await expect(absent.ports.requestOwnerBackup("pre-upgrade")).resolves.toBeUndefined();
  });

  it("treats a missing owner as already stopped and a refusal as refused", async () => {
    await expect(localPorts({ responses: {} }).ports.requestOwnerStop()).resolves.toBe(
      "already-stopped",
    );
    await expect(
      localPorts({ responses: { stop: { ok: true } } }).ports.requestOwnerStop(),
    ).resolves.toBe(true);
    await expect(
      localPorts({ responses: { stop: { ok: false } } }).ports.requestOwnerStop(),
    ).resolves.toBe(false);
  });

  it("observes health from owner status and reports unready when no owner appears", async () => {
    await expect(
      localPorts({ responses: { status: { ok: true, owner: {} } } }).ports.observeHealth(),
    ).resolves.toBe("ready");
    await expect(localPorts({ responses: {} }).ports.observeHealth()).resolves.toBe("unready");
    await expect(
      localPorts({
        responses: { status: { ok: true, owner: { serverVersion: "1.0.0" } } },
      }).ports.observeHealth("1.1.0"),
    ).resolves.toBe("unready");
    await expect(
      localPorts({
        responses: { status: { ok: true, owner: { serverVersion: "1.1.0" } } },
      }).ports.observeHealth("1.1.0"),
    ).resolves.toBe("ready");
  });

  it("fails closed on restore without a data directory and refuses maintenance when an owner is still attached", async () => {
    const fixture = localPorts({ responses: {}, maintenance: "attached" });
    await expect(fixture.ports.restoreStore("/data/b")).rejects.toThrow();
    await expect(fixture.ports.acquireMaintenanceOwner()).rejects.toMatchObject({
      code: "owner-stop-refused",
    });
  });

  it("refuses --self-built combined with --update-context", () => {
    expect(
      resolveHeadlessArtifactCliCommand(
        ["upgrade"],
        { artifact: "/a", "update-context": "/state/ctx.json", "self-built": true },
        defaults,
      ),
    ).toBeUndefined();
    expect(
      resolveHeadlessArtifactCliCommand(
        ["upgrade"],
        { artifact: "/a", "update-context": "/state/ctx.json" },
        defaults,
      ),
    ).toEqual({
      action: "upgrade",
      artifactRoot: "/a",
      installRoot: "/default/install",
      selfBuilt: false,
      updateContextPath: "/state/ctx.json",
    });
  });

  it("restores a verified SQLite backup on migrated rollback and stays stopped when restore fails", async () => {
    const base = temporaryRoot("octant-cmd-migrated-rb-");
    const installRoot = join(base, "install");
    const dataDirectory = join(base, "data");
    mkdirSync(dataDirectory, { recursive: true });
    const dbPath = join(dataDirectory, "octant.sqlite3");
    const backupPath = join(dataDirectory, "octant.sqlite3.backup-pre-upgrade");

    const seedDb = (path: string, migrationVersion: number) => {
      const db = new DatabaseSync(path);
      try {
        db.exec(
          "CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY); CREATE TABLE event_journal (global_sequence INTEGER PRIMARY KEY);",
        );
        db.prepare("INSERT INTO schema_migrations (version) VALUES (?)").run(migrationVersion);
        db.prepare("INSERT INTO event_journal (global_sequence) VALUES (1)").run();
      } finally {
        db.close();
      }
    };
    seedDb(backupPath, 1);
    seedDb(dbPath, 2);

    await runHeadlessArtifactCliCommand({
      command: {
        action: "install",
        artifactRoot: writeArtifact({ version: "1.0.0", storeVersion: 1 }),
        installRoot,
        selfBuilt: true,
      },
      runtime,
      dataDirectory,
      ports: fixturePorts(),
      stdout: collector(),
      stderr: collector(),
    });

    const started: string[] = [];
    const ports = createLocalHeadlessUpgradePorts({
      dataDirectory,
      control: {
        request: async (req) => {
          if (req.type === "backup") {
            return {
              ok: true,
              backup: {
                outcome: "created",
                path: backupPath,
                migrationVersion: 1,
                journalHead: 1,
                byteLength: 4_096,
              },
            };
          }
          if (req.type === "stop") return { ok: true };
          return undefined;
        },
      },
      serviceManager: {
        start: async () => void started.push("start"),
        stop: async () => void started.push("stop"),
      },
      acquireMaintenance: async () => ({ kind: "owner", release: async () => undefined }),
      sleep: async () => undefined,
      healthAttempts: 1,
    });

    const stderr = collector();
    const rolledBack = await runHeadlessArtifactCliCommand({
      command: {
        action: "upgrade",
        artifactRoot: writeArtifact({ version: "1.1.0", storeVersion: 2 }),
        installRoot,
        selfBuilt: true,
      },
      runtime,
      dataDirectory,
      ports,
      stdout: collector(),
      stderr,
    });
    expect(rolledBack).toBe(1);
    expect(stderr.text()).toContain("store was restored from the verified backup");
    expect(readlinkSync(join(installRoot, "current"))).toBe(join(installRoot, "versions", "1.0.0"));
    expect(started).toEqual(["start", "stop", "start"]);

    // Now corrupt the backup: migrated rollback must stay stopped (no second start) and report recovery.
    writeFileSync(backupPath, "corrupt-bytes");
    started.length = 0;
    const failedStderr = collector();
    const recoveryRequired = await runHeadlessArtifactCliCommand({
      command: {
        action: "upgrade",
        artifactRoot: writeArtifact({ version: "1.2.0", storeVersion: 2 }),
        installRoot,
        selfBuilt: true,
      },
      runtime,
      dataDirectory,
      ports,
      stdout: collector(),
      stderr: failedStderr,
    });
    expect(recoveryRequired).toBe(1);
    expect(failedStderr.text()).toContain("Octant is stopped.");
    expect(failedStderr.text()).toContain("Do not use a backup that failed verification");
    expect(failedStderr.text()).not.toContain(backupPath);
    expect(started).toEqual(["start", "stop"]);
  });

  it("waits for a stopping owner that exits asynchronously after acknowledging stop before acquiring maintenance ownership", async () => {
    const base = temporaryRoot("octant-cmd-async-stop-");
    const installRoot = join(base, "install");
    const dataDirectory = join(base, "data");
    const paths = resolveHostRuntimePaths({
      env: { OCTANT_DATA_DIR: dataDirectory },
      platform: runtime.platform,
      home: join(base, "home"),
      temporaryDirectory: tmpdir(),
      uid: process.getuid?.() ?? 0,
    });
    await prepareHostRuntimePaths(paths);
    const hostId = deriveHostRuntimeHostId(paths.dataDirectory);
    const processStart = await readHostRuntimeProcessStart(process.pid);

    let ownerHandle: { release(): Promise<void> } | undefined;
    let releaseTimer: ReturnType<typeof setTimeout> | undefined;
    const runningOwner = await acquireHostRuntimeOwner({
      paths,
      hostId,
      instanceId: "11111111-1111-4111-8111-111111111111",
      serverVersion: "1.0.0",
      wireVersion: "1",
      serviceMode: "service",
      processStart,
      onStopRequested: () => {
        // Real servers answer { ok: true } first and finish closing the control
        // socket and releasing ownership ~150ms later.
        releaseTimer = setTimeout(() => {
          void ownerHandle?.release();
        }, 150);
      },
    });
    expect(runningOwner.kind).toBe("owner");
    if (runningOwner.kind !== "owner") throw new Error("expected owner");
    ownerHandle = runningOwner;

    try {
      await runHeadlessArtifactCliCommand({
        command: {
          action: "install",
          artifactRoot: writeArtifact({ version: "1.0.0", storeVersion: 1 }),
          installRoot,
          selfBuilt: true,
        },
        runtime,
        dataDirectory,
        ports: fixturePorts(),
        stdout: collector(),
        stderr: collector(),
      });

      const events: string[] = [];
      let replacementOwner: { release(): Promise<void> } | undefined;
      const ports = createLocalHeadlessUpgradePorts({
        dataDirectory,
        control: { request: (request) => requestHostRuntimeControl(paths, request) },
        serviceManager: {
          start: async () => {
            events.push("start");
            const next = await acquireHostRuntimeOwner({
              paths,
              hostId,
              instanceId: "22222222-2222-4222-8222-222222222222",
              serverVersion: "1.1.0",
              wireVersion: "1",
              serviceMode: "service",
              processStart,
            });
            if (next.kind === "owner") replacementOwner = next;
          },
          stop: async () => {
            events.push("stop");
            await replacementOwner?.release();
          },
        },
        acquireMaintenance: async () => {
          const acquisition = await acquireHostRuntimeOwner({
            paths,
            hostId,
            instanceId: "33333333-3333-4333-8333-333333333333",
            serverVersion: "0.0.0-maintenance",
            wireVersion: "1",
            serviceMode: "maintenance",
            processStart,
          });
          return acquisition.kind === "owner"
            ? { kind: "owner", release: () => acquisition.release() }
            : { kind: "attached" };
        },
        healthAttempts: 2,
      });

      try {
        const stdout = collector();
        const stderr = collector();
        const code = await runHeadlessArtifactCliCommand({
          command: {
            action: "upgrade",
            artifactRoot: writeArtifact({ version: "1.1.0", storeVersion: 1 }),
            installRoot,
            selfBuilt: true,
          },
          runtime,
          dataDirectory,
          ports,
          stdout,
          stderr,
        });
        expect(code).toBe(0);
        expect(stderr.text()).toBe("");
        expect(stdout.text()).toContain("1.1.0");
        expect(events).toEqual(["start"]);
        expect(readlinkSync(join(installRoot, "current"))).toBe(
          join(installRoot, "versions", "1.1.0"),
        );
      } finally {
        await replacementOwner?.release();
      }
    } finally {
      if (releaseTimer !== undefined) clearTimeout(releaseTimer);
      await ownerHandle.release();
    }
  });

  it("retries transient owner-unhealthy teardown states during maintenance acquisition and fails fast on unsafe errors", async () => {
    let attempts = 0;
    const transient = createLocalHeadlessUpgradePorts({
      control: { request: async () => undefined },
      serviceManager: { start: async () => undefined, stop: async () => undefined },
      acquireMaintenance: async () => {
        attempts += 1;
        if (attempts === 1) return { kind: "attached" };
        if (attempts === 2) {
          throw new HostRuntimeOwnershipError("owner-unhealthy", "still tearing down");
        }
        return { kind: "owner", release: async () => undefined };
      },
      sleep: async () => undefined,
    });
    const lease = await transient.acquireMaintenanceOwner();
    await lease.release();
    expect(attempts).toBe(3);

    let unsafeAttempts = 0;
    const unsafe = createLocalHeadlessUpgradePorts({
      control: { request: async () => undefined },
      serviceManager: { start: async () => undefined, stop: async () => undefined },
      acquireMaintenance: async () => {
        unsafeAttempts += 1;
        throw new HostRuntimeOwnershipError("unsafe-owner-artifact", "unsafe secret");
      },
      sleep: async () => undefined,
    });
    await expect(unsafe.acquireMaintenanceOwner()).rejects.toMatchObject({
      code: "unsafe-owner-artifact",
    });
    expect(unsafeAttempts).toBe(1);
  });

  it("refuses a linked systemd unit before asking the owner to stop and checks again at install", async () => {
    const home = temporaryRoot("octant-unit-");
    const uid = process.getuid?.() ?? 0;
    const paths = resolveHostRuntimePaths({
      env: { OCTANT_DATA_DIR: join(home, "data") },
      platform: "linux",
      home,
      temporaryDirectory: tmpdir(),
      uid,
    });
    const unit = join(home, ".config", "systemd", "user", "octant.service");
    const target = join(home, "linked.service");
    mkdirSync(dirname(unit), { recursive: true });
    writeFileSync(target, "external unit", { mode: 0o600 });
    const manager = createSystemdUserServiceManager({
      paths,
      home,
      uid,
      runner: {
        run: async () => {
          throw new Error("unexpected systemctl");
        },
      },
    });
    const ports = createHostHeadlessUpgradePorts(paths, manager);
    await expect(ports.requestOwnerStop()).resolves.toBe("already-stopped");
    symlinkSync(target, unit);
    await expect(ports.requestOwnerStop()).rejects.toMatchObject({ code: "unsafe-descriptor" });
    await expect(manager.install()).rejects.toMatchObject({ code: "unsafe-descriptor" });
    expect(readlinkSync(unit)).toBe(target);
  });

  it("stops a still-active service supervisor before installing and starting the upgraded build", async () => {
    const paths = resolveHostRuntimePaths(
      { env: {}, platform: "linux", home: "/home/deploy", temporaryDirectory: "/tmp", uid: 1000 },
      { createDataDirectory: false },
    );
    const activeCalls: string[] = [];
    const activePorts = createHostHeadlessUpgradePorts(paths, {
      status: async () => {
        activeCalls.push("status");
        return {
          kind: "systemd",
          installed: true,
          enabled: true,
          active: true,
          session: "logged-out",
          lingering: "enabled",
        };
      },
      stop: async () => {
        activeCalls.push("stop");
      },
      install: async () => {
        activeCalls.push("install");
      },
      start: async () => {
        activeCalls.push("start");
      },
    });
    await activePorts.startService();
    expect(activeCalls).toEqual(["status", "stop", "install", "start"]);

    const inactiveCalls: string[] = [];
    const inactivePorts = createHostHeadlessUpgradePorts(paths, {
      status: async () => {
        inactiveCalls.push("status");
        return {
          kind: "systemd",
          installed: true,
          enabled: true,
          active: false,
          session: "logged-out",
          lingering: "enabled",
        };
      },
      stop: async () => {
        inactiveCalls.push("stop");
      },
      install: async () => {
        inactiveCalls.push("install");
      },
      start: async () => {
        inactiveCalls.push("start");
      },
    });
    await inactivePorts.startService();
    expect(inactiveCalls).toEqual(["status", "install", "start"]);
  });

  it("prepares missing private runtime directories before acquiring maintenance ownership and refuses unsafe ones", async () => {
    const base = mkdtempSync(join(realpathSync(tmpdir()), "oct-m-"));
    roots.push(base);
    const dataDirectory = join(base, "d");
    const runtimeDirectory = join(base, "r");
    const resolved = resolveHostRuntimePaths(
      {
        env: { OCTANT_DATA_DIR: dataDirectory },
        platform: runtime.platform,
        home: join(base, "h"),
        temporaryDirectory: realpathSync(tmpdir()),
        uid: process.getuid?.() ?? 0,
      },
      { createDataDirectory: false },
    );
    const paths = {
      ...resolved,
      runtimeDirectory,
      socketPath: join(runtimeDirectory, "m.sock"),
      controlSecretPath: join(runtimeDirectory, "m.secret"),
      windowsSocketPath: join(runtimeDirectory, "m.windows.v1.sock"),
      launcherRecordPath: join(runtimeDirectory, "m.launcher.json"),
      threadSecretsDirectory: join(runtimeDirectory, "thread-secrets", "m"),
    };
    const stubServiceManager = {
      status: async () => ({
        kind: "systemd" as const,
        installed: false,
        enabled: false,
        active: false,
        session: "active" as const,
        lingering: "unknown" as const,
      }),
      install: async () => undefined,
      start: async () => undefined,
      stop: async () => undefined,
    };

    expect(existsSync(runtimeDirectory)).toBe(false);
    const ports = createHostHeadlessUpgradePorts(paths, stubServiceManager);
    const lease = await ports.acquireMaintenanceOwner();
    try {
      expect(existsSync(runtimeDirectory)).toBe(true);
      expect(statSync(runtimeDirectory).mode & 0o777).toBe(0o700);
    } finally {
      await lease.release();
    }

    chmodSync(runtimeDirectory, 0o755);
    await expect(ports.acquireMaintenanceOwner()).rejects.toMatchObject({
      code: "unsafe-mode",
    });
  });
});
