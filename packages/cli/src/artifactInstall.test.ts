import { execFileSync } from "node:child_process";
import { createHash, generateKeyPairSync } from "node:crypto";
import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import * as hostRuntime from "@octant/host-runtime";
import {
  createReleaseFeedVerifier,
  decodeHeadlessArtifactManifest,
  encodeHeadlessArtifactManifest,
  encodeHeadlessArtifactSignature,
  HEADLESS_ARTIFACT_MANIFEST_FILENAME,
  HEADLESS_ARTIFACT_SIGNATURE_FILENAME,
  signHeadlessArtifactManifest,
  writeInstallationRecord,
  withInstallOperation,
  HostUpdatePolicyStore,
  type HeadlessArtifactManifest,
} from "@octant/host-runtime";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createUpgradeCompletion } from "./artifactCommand";
import {
  assertUninstallDataConfinement,
  buildWindowsDeferredUninstallScript,
  installHeadlessArtifact,
  isManagedInstallRootEntry,
  removeHeadlessUserData,
  rollbackHeadlessArtifact,
  stageHeadlessArtifact,
  uninstallHeadlessArtifact,
  upgradeHeadlessArtifact,
  type HeadlessUpgradePorts,
  type WindowsDeferredUninstallPlan,
} from "./artifactInstall";
import {
  applyUpdateStorageCleanup,
  planUpdateStorageCleanup,
  pruneUpdateStorageAfterUpgrade,
  type UpdateStorageCleanupPlan,
} from "./updateStorageCleanup";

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

// A preview ring key made for this suite, so the fixtures are release-signed
// the way a published build is, without the real release keys.
const releaseKey = (() => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return {
    publicKeyBase64: publicKey.export({ format: "der", type: "spki" }).toString("base64"),
    privateKeyBase64: privateKey.export({ format: "der", type: "pkcs8" }).toString("base64"),
  };
})();
const signature = {
  kind: "release-keys",
  verifier: createReleaseFeedVerifier({
    stable: [],
    preview: [releaseKey.publicKeyBase64],
    candidate: [],
  }),
} as const;

function writeArtifact(options: {
  readonly version: string;
  readonly storeVersion: number;
  readonly marker?: string;
  readonly unsigned?: true;
}): string {
  const root = temporaryRoot("octant-cli-artifact-");
  const contents: ReadonlyArray<readonly [string, string, string]> = [
    ["server", "lib/server/main.mjs", `server-${options.version}-${options.marker ?? ""}`],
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
  if (options.unsigned !== true) {
    writeFileSync(
      join(root, HEADLESS_ARTIFACT_SIGNATURE_FILENAME),
      encodeHeadlessArtifactSignature(
        signHeadlessArtifactManifest(manifest, "preview", releaseKey.privateKeyBase64),
      ),
    );
  }
  return root;
}

interface UpgradeFixture {
  readonly ports: HeadlessUpgradePorts;
  readonly events: string[];
  ownerHealthy: boolean;
  stopAccepted: boolean;
  backupSucceeds: boolean;
  restoreSucceeds: boolean;
}

function upgradeFixture(overrides?: {
  readonly candidateHealthy?: boolean;
  readonly stopAccepted?: boolean;
  readonly backupSucceeds?: boolean;
  readonly restoreSucceeds?: boolean;
}): UpgradeFixture {
  const events: string[] = [];
  const fixture: UpgradeFixture = {
    events,
    ownerHealthy: true,
    stopAccepted: overrides?.stopAccepted ?? true,
    backupSucceeds: overrides?.backupSucceeds ?? true,
    restoreSucceeds: overrides?.restoreSucceeds ?? true,
    ports: {
      requestOwnerBackup: async (label) => {
        events.push(`backup:${label}`);
        if (!fixture.backupSucceeds) return undefined;
        return {
          path: `/data/octant.sqlite3.backup-${label}`,
          migrationVersion: 1,
          journalHead: 4,
          byteLength: 2_048,
        };
      },
      requestOwnerStop: async () => {
        events.push("stop-requested");
        return fixture.stopAccepted;
      },
      acquireMaintenanceOwner: async () => {
        events.push("maintenance-acquired");
        return {
          release: async () => {
            events.push("maintenance-released");
          },
        };
      },
      startService: async () => {
        events.push("service-started");
      },
      stopService: async () => {
        events.push("service-stopped");
      },
      observeHealth: async () => {
        events.push("health-observed");
        return (overrides?.candidateHealthy ?? true) ? "ready" : "unready";
      },
      restoreStore: async (backupPath) => {
        events.push(`store-restored:${backupPath}`);
        if (!fixture.restoreSucceeds) throw new Error("restore failed");
      },
    },
  };
  return fixture;
}

describe("stageHeadlessArtifact", () => {
  it("stages and verifies an artifact into an immutable version directory", async () => {
    const installRoot = join(temporaryRoot("octant-install-"), "install");
    const artifact = writeArtifact({ version: "1.0.0", storeVersion: 1 });
    const staged = await stageHeadlessArtifact({
      artifactRoot: artifact,
      installRoot,
      runtime,
      signature,
    });
    expect(staged.manifest.artifactVersion).toBe("1.0.0");
    expect(staged.versionRoot).toBe(join(installRoot, "versions", "1.0.0"));
    expect(existsSync(join(staged.versionRoot, "lib/server/main.mjs"))).toBe(true);
    expect(existsSync(join(staged.versionRoot, HEADLESS_ARTIFACT_MANIFEST_FILENAME))).toBe(true);
    // No staging debris remains.
    expect(readdirSync(join(installRoot, "versions"))).toEqual(["1.0.0"]);
  });

  it("rejects a tampered artifact without installing anything", async () => {
    const installRoot = join(temporaryRoot("octant-install-"), "install");
    const artifact = writeArtifact({ version: "1.0.0", storeVersion: 1 });
    writeFileSync(join(artifact, "lib/server/main.mjs"), "tampered");
    await expect(
      stageHeadlessArtifact({ artifactRoot: artifact, installRoot, runtime, signature }),
    ).rejects.toMatchObject({ code: "artifact-rejected" });
    expect(existsSync(join(installRoot, "versions", "1.0.0"))).toBe(false);
  });

  it("rejects an artifact staged for a different target", async () => {
    const installRoot = join(temporaryRoot("octant-install-"), "install");
    const artifact = writeArtifact({ version: "1.0.0", storeVersion: 1 });
    await expect(
      stageHeadlessArtifact({
        artifactRoot: artifact,
        installRoot,
        runtime: { ...runtime, platform: runtime.platform === "darwin" ? "linux" : "darwin" },
        signature,
      }),
    ).rejects.toMatchObject({ code: "artifact-rejected" });
  });

  it("keeps the release signature beside the staged manifest", async () => {
    const installRoot = join(temporaryRoot("octant-install-"), "install");
    const artifact = writeArtifact({ version: "1.0.0", storeVersion: 1 });
    const staged = await stageHeadlessArtifact({
      artifactRoot: artifact,
      installRoot,
      runtime,
      signature,
    });
    expect(existsSync(join(staged.versionRoot, HEADLESS_ARTIFACT_SIGNATURE_FILENAME))).toBe(true);
  });

  it("refuses a build with no release signature without installing anything", async () => {
    const installRoot = join(temporaryRoot("octant-install-"), "install");
    const artifact = writeArtifact({ version: "1.0.0", storeVersion: 1, unsigned: true });
    await expect(
      stageHeadlessArtifact({ artifactRoot: artifact, installRoot, runtime, signature }),
    ).rejects.toMatchObject({ code: "artifact-unsigned" });
    expect(existsSync(join(installRoot, "versions", "1.0.0"))).toBe(false);
  });

  it("refuses a build whose manifest changed after it was signed", async () => {
    const installRoot = join(temporaryRoot("octant-install-"), "install");
    const artifact = writeArtifact({ version: "1.0.0", storeVersion: 1 });
    const manifestPath = join(artifact, HEADLESS_ARTIFACT_MANIFEST_FILENAME);
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as HeadlessArtifactManifest;
    writeFileSync(manifestPath, encodeHeadlessArtifactManifest({ ...manifest, storeVersion: 2 }));
    await expect(
      stageHeadlessArtifact({ artifactRoot: artifact, installRoot, runtime, signature }),
    ).rejects.toMatchObject({ code: "artifact-unsigned" });
    expect(existsSync(join(installRoot, "versions", "1.0.0"))).toBe(false);
  });

  it("refuses a build signed by a key the release keys do not trust", async () => {
    const installRoot = join(temporaryRoot("octant-install-"), "install");
    const artifact = writeArtifact({ version: "1.0.0", storeVersion: 1 });
    await expect(
      stageHeadlessArtifact({
        artifactRoot: artifact,
        installRoot,
        runtime,
        signature: { kind: "release-keys" },
      }),
    ).rejects.toMatchObject({ code: "artifact-unsigned" });
  });

  it("installs an unsigned build only when the person says they built it", async () => {
    const installRoot = join(temporaryRoot("octant-install-"), "install");
    const artifact = writeArtifact({ version: "1.0.0", storeVersion: 1, unsigned: true });
    const staged = await stageHeadlessArtifact({
      artifactRoot: artifact,
      installRoot,
      runtime,
      signature: { kind: "self-built" },
    });
    expect(staged.manifest.artifactVersion).toBe("1.0.0");
    expect(existsSync(join(staged.versionRoot, HEADLESS_ARTIFACT_SIGNATURE_FILENAME))).toBe(false);
  });

  it("refuses to overwrite an already-installed version", async () => {
    const installRoot = join(temporaryRoot("octant-install-"), "install");
    const artifact = writeArtifact({ version: "1.0.0", storeVersion: 1 });
    await stageHeadlessArtifact({ artifactRoot: artifact, installRoot, runtime, signature });
    await expect(
      stageHeadlessArtifact({ artifactRoot: artifact, installRoot, runtime, signature }),
    ).rejects.toMatchObject({ code: "version-already-installed" });
  });
});

describe("installHeadlessArtifact", () => {
  it("atomically activates the staged version through the current link", async () => {
    const installRoot = join(temporaryRoot("octant-install-"), "install");
    const artifact = writeArtifact({ version: "1.0.0", storeVersion: 1 });
    const report = await installHeadlessArtifact({
      artifactRoot: artifact,
      installRoot,
      runtime,
      signature,
    });
    expect(report).toMatchObject({ outcome: "installed", version: "1.0.0" });
    expect(readlinkSync(join(installRoot, "current"))).toBe(join(installRoot, "versions", "1.0.0"));
  });
});

describe("interrupted installation cleanup", () => {
  async function interruptedInstall() {
    const home = temporaryRoot("octant-interrupted-");
    const installRoot = join(home, "install");
    const options = { installRoot, cacheDirectory: join(home, "headless-builds") };
    const policyStore = new HostUpdatePolicyStore({ path: join(home, "policy.json") });
    const active = writeArtifact({ version: "1.0.0", storeVersion: 1 });
    await installHeadlessArtifact({ installRoot, artifactRoot: active, runtime, signature });
    const artifactRoot = writeArtifact({ version: "1.1.0", storeVersion: 1 });
    // Exit after verification but before promotion. No JS finally block runs.
    execFileSync(
      "bun",
      [
        "--eval",
        `
          import { upgradeHeadlessArtifact } from "./artifactInstall.ts";
          await upgradeHeadlessArtifact({
            ...${JSON.stringify({ installRoot, artifactRoot, runtime })},
            signature: { kind: "self-built" },
            ports: { requestOwnerStop: async () => process.exit(0) },
          });
          process.exit(1);
        `,
      ],
      { cwd: import.meta.dirname, timeout: 10000 },
    );
    const staging = join(installRoot, "staging");
    const entries = readdirSync(staging);
    expect(entries).toHaveLength(1);
    const copy = join(staging, entries[0]!);
    return { home, installRoot, options, policyStore, staging, copy, artifactRoot };
  }

  it("previews abandoned copies, excludes a live owner and reclaims only the reviewed copy", async () => {
    const { installRoot, options, policyStore, staging, copy } = await interruptedInstall();
    const plan = await planUpdateStorageCleanup(options);
    expect(plan.removals).toMatchObject([{ category: "staging", path: copy }]);
    expect(plan.reclaimableBytes).toBeGreaterThan(0);
    expect(existsSync(copy)).toBe(true);
    await withInstallOperation(installRoot, async () => {
      expect((await planUpdateStorageCleanup(options)).removals).toEqual([]);
      await expect(
        stageHeadlessArtifact({ installRoot, artifactRoot: copy, runtime, signature }),
      ).rejects.toMatchObject({ code: "operation-busy" });
      await expect(applyUpdateStorageCleanup(plan, policyStore)).rejects.toMatchObject({
        code: "operation-busy",
      });
      expect(existsSync(copy)).toBe(true);
    });
    const later = join(staging, ".install-1.1.0-111111111111");
    cpSync(copy, later, { recursive: true });
    expect(await applyUpdateStorageCleanup(plan, policyStore)).toEqual({
      removedCount: 1,
      reclaimedBytes: plan.reclaimableBytes,
    });
    expect(existsSync(copy)).toBe(false);
    expect(existsSync(later)).toBe(true);
    expect(existsSync(join(installRoot, "current", "bin", "octant"))).toBe(true);
  });

  it("leaves a preview read-only when the installation has no lock", async () => {
    const home = temporaryRoot("octant-preview-");
    const installRoot = join(home, "install");
    const path = join(installRoot, "staging", ".install-1.1.0-111111111111");
    cpSync(writeArtifact({ version: "1.1.0", storeVersion: 1 }), path, { recursive: true });
    const plan = await planUpdateStorageCleanup({
      installRoot,
      cacheDirectory: join(home, "cache"),
    });
    expect(plan.removals).toEqual([]);
    expect(readdirSync(home)).toEqual(["install"]);
  });

  it("preserves a copy selected for recovery after the scan", async () => {
    const { installRoot, copy, options, policyStore } = await interruptedInstall();
    const plan = await planUpdateStorageCleanup(options);
    expect(plan.removals).toMatchObject([{ path: copy }]);
    const current = join(installRoot, "current");
    rmSync(current);
    symlinkSync(copy, current, "junction");
    expect((await planUpdateStorageCleanup(options)).removals).toEqual([]);
    expect((await applyUpdateStorageCleanup(plan, policyStore)).removedCount).toBe(0);
    expect(existsSync(join(current, "bin", "octant"))).toBe(true);
  });

  it("keeps the last healthy recovery copy and archive after upgrading from staging", async () => {
    const { home, installRoot, copy, options } = await interruptedInstall();
    const current = join(installRoot, "current");
    rmSync(current);
    symlinkSync(copy, current, "junction");
    mkdirSync(options.cacheDirectory);
    const archive = join(options.cacheDirectory, "octant-1.1.0-linux-x64.tar.gz");
    writeFileSync(archive, "recovery");
    const obsolete = join(options.cacheDirectory, "octant-0.9.0-linux-x64.tar.gz");
    writeFileSync(obsolete, "obsolete");
    const installedAt = "2026-12-18T12:00:00.000Z";
    await writeInstallationRecord(installRoot, {
      schemaVersion: 1,
      owner: "self-managed",
      origin: "installer-script",
      installedAt,
      updatedAt: installedAt,
      lastHealthyVersion: "1.0.0",
    });
    await upgradeHeadlessArtifact({
      installRoot,
      artifactRoot: writeArtifact({ version: "1.2.0", storeVersion: 1 }),
      runtime,
      signature,
      ports: upgradeFixture().ports,
      onUpgraded: createUpgradeCompletion({
        selfBuilt: false,
        dataDirectory: home,
        configDirectory: home,
      }),
    });
    expect(readlinkSync(current)).toBe(join(installRoot, "versions", "1.2.0"));
    expect(await hostRuntime.readInstallationRecord(installRoot)).toMatchObject({
      status: "ok",
      record: {
        owner: "self-managed",
        origin: "installer-script",
        installedAt,
        ring: "preview",
        lastHealthyVersion: "1.1.0",
      },
    });
    expect(existsSync(obsolete)).toBe(false);
    expect(existsSync(copy)).toBe(true);
    expect(existsSync(archive)).toBe(true);
    expect((await planUpdateStorageCleanup(options)).removals).toEqual([]);
  });

  it("skips automatic cleanup when recording the healthy source fails", async () => {
    const { home, installRoot, copy, options } = await interruptedInstall();
    const write = vi
      .spyOn(hostRuntime, "writeInstallationRecord")
      .mockRejectedValueOnce(new Error("Disk full"));
    try {
      const result = await upgradeHeadlessArtifact({
        installRoot,
        artifactRoot: writeArtifact({ version: "1.2.0", storeVersion: 1 }),
        runtime,
        signature,
        ports: upgradeFixture().ports,
        onUpgraded: createUpgradeCompletion({
          selfBuilt: false,
          dataDirectory: home,
          configDirectory: home,
        }),
      });
      expect(result.outcome).toBe("upgraded");
      expect(write).toHaveBeenCalledTimes(1);
      expect(existsSync(copy)).toBe(true);
      expect((await planUpdateStorageCleanup(options)).removals).toMatchObject([{ path: copy }]);
    } finally {
      write.mockRestore();
    }
  });

  it("honors a pin for a private copy at preview and again under the policy lock", async () => {
    const { home, copy, options, policyStore } = await interruptedInstall();
    const pinnedVersion = "1.1.0";
    const plan = await planUpdateStorageCleanup(options);
    expect(plan.removals).toMatchObject([{ path: copy }]);
    class InterleavedPolicyStore extends HostUpdatePolicyStore {
      override async withStablePin<T>(remove: (version: string | undefined) => Promise<T>) {
        await policyStore.update({ mode: "pinned", pinnedVersion });
        return super.withStablePin(remove);
      }
    }
    const policy = new InterleavedPolicyStore({ path: join(home, "policy.json") });
    expect((await applyUpdateStorageCleanup(plan, policy)).removedCount).toBe(0);
    expect(existsSync(copy)).toBe(true);
    expect((await planUpdateStorageCleanup({ ...options, pinnedVersion })).removals).toEqual([]);
  });

  it("keeps pruning bound to the locked installation if an alias changes", async () => {
    const { home, installRoot, copy } = await interruptedInstall();
    const other = join(home, "other");
    const alias = join(home, "alias");
    mkdirSync(other);
    symlinkSync(other, alias, "junction");
    await withInstallOperation(installRoot, async () => {
      await withInstallOperation(alias, async (operation) => {
        rmSync(alias);
        symlinkSync(installRoot, alias, "junction");
        const result = await pruneUpdateStorageAfterUpgrade({
          operation,
          dataDirectory: home,
          configDirectory: home,
        });
        expect(result.removedCount).toBe(0);
        expect(existsSync(copy)).toBe(true);
      });
    });
  });

  it("refuses automatic cleanup when the canonical root becomes a junction to a live installation", async () => {
    const { home, installRoot, copy } = await interruptedInstall();
    const other = join(home, "other");
    mkdirSync(other);
    await withInstallOperation(installRoot, async () => {
      await withInstallOperation(other, async (operation) => {
        renameSync(other, join(home, "moved"));
        symlinkSync(installRoot, other, "junction");
        const result = await pruneUpdateStorageAfterUpgrade({
          operation,
          dataDirectory: home,
          configDirectory: home,
        });
        expect(result.removedCount).toBe(0);
        expect(existsSync(copy)).toBe(true);
      });
    });
  });

  it("does not apply a preview to a new directory at the same canonical root", async () => {
    const { home, installRoot, options, policyStore, staging } = await interruptedInstall();
    const visible = join(staging, "visible");
    writeFileSync(visible, "before");
    const plan = await planUpdateStorageCleanup(options);
    renameSync(installRoot, join(home, "moved"));
    mkdirSync(staging, { recursive: true });
    writeFileSync(visible, "replacement");
    expect((await applyUpdateStorageCleanup(plan, policyStore)).removedCount).toBe(0);
    expect(readFileSync(visible, "utf8")).toBe("replacement");
  });

  it("automatically prunes an incomplete copy and preserves other private entries", async () => {
    const { home, installRoot, staging, copy, artifactRoot } = await interruptedInstall();
    rmSync(join(copy, "bin", "octant"));
    const malformed = join(staging, ".install-1.1.0-not-a-nonce");
    const wrongVersion = join(staging, ".install-2.0.0-222222222222");
    const unrelated = join(staging, ".install-1.1.0-333333333333");
    const linked = join(staging, ".install-1.1.0-444444444444");
    const unrecognized = join(staging, ".install-1.1.0-555555555555");
    cpSync(copy, malformed, { recursive: true });
    cpSync(copy, wrongVersion, { recursive: true });
    mkdirSync(unrelated);
    writeFileSync(join(unrelated, "note"), "keep");
    symlinkSync(artifactRoot, linked, "junction");
    cpSync(copy, unrecognized, { recursive: true });
    writeFileSync(join(unrecognized, "note"), "keep");
    await upgradeHeadlessArtifact({
      installRoot,
      artifactRoot,
      runtime,
      signature,
      ports: upgradeFixture().ports,
      onUpgraded: async (_report, operation) => {
        const result = await pruneUpdateStorageAfterUpgrade({
          operation,
          dataDirectory: home,
          configDirectory: home,
        });
        expect(result.removedCount).toBe(1);
      },
    });
    expect(existsSync(copy)).toBe(false);
    for (const item of [malformed, wrongVersion, unrelated, linked, unrecognized]) {
      expect(existsSync(item)).toBe(true);
    }
  });

  it.each(["copy", "staging"])("rejects a replaced %s after cleanup review", async (target) => {
    const { home, staging, copy, options, policyStore } = await interruptedInstall();
    const plan = await planUpdateStorageCleanup(options);
    expect(plan.removals).toMatchObject([{ path: copy }]);
    const original = join(home, "original");
    if (target === "copy") {
      renameSync(copy, original);
      cpSync(original, copy, { recursive: true });
    } else {
      renameSync(staging, original);
      symlinkSync(original, staging, "junction");
      expect((await planUpdateStorageCleanup(options)).removals).toEqual([]);
    }
    expect((await applyUpdateStorageCleanup(plan, policyStore)).removedCount).toBe(0);
    expect(existsSync(copy)).toBe(true);
  });

  it("rechecks staging and the archive retention inventory after acquiring the policy lock", async () => {
    const { home, installRoot, staging, copy, options } = await interruptedInstall();
    const visible = join(staging, "visible");
    writeFileSync(visible, "keep");
    mkdirSync(options.cacheDirectory);
    const archive = join(options.cacheDirectory, "octant-0.9.0-linux-x64.tar.gz");
    writeFileSync(archive, "keep");
    const plan = await planUpdateStorageCleanup(options);
    expect(plan.removals).toHaveLength(3);
    class InterleavedPolicyStore extends HostUpdatePolicyStore {
      override async withStablePin<T>(remove: (version: string | undefined) => Promise<T>) {
        return super.withStablePin(async (pin) => {
          for (const name of ["versions", "staging"]) {
            const path = join(installRoot, name);
            const original = join(home, name);
            renameSync(path, original);
            symlinkSync(original, path, "junction");
          }
          return remove(pin);
        });
      }
    }
    const policy = new InterleavedPolicyStore({ path: join(home, "policy.json") });
    expect((await applyUpdateStorageCleanup(plan, policy)).removedCount).toBe(0);
    expect(existsSync(copy)).toBe(true);
    expect(readFileSync(visible, "utf8")).toBe("keep");
    expect(readFileSync(archive, "utf8")).toBe("keep");
  });
});

describe("upgradeHeadlessArtifact", () => {
  async function installedRoot(version: string, storeVersion: number): Promise<string> {
    const installRoot = join(temporaryRoot("octant-install-"), "install");
    const artifact = writeArtifact({ version, storeVersion });
    await installHeadlessArtifact({ artifactRoot: artifact, installRoot, runtime, signature });
    return installRoot;
  }

  it("does not discard a verified staging copy selected while maintenance was being acquired", async () => {
    const installRoot = await installedRoot("1.0.0", 1);
    const fixture = upgradeFixture();
    const current = join(installRoot, "current");
    await expect(
      upgradeHeadlessArtifact({
        installRoot,
        artifactRoot: writeArtifact({ version: "1.1.0", storeVersion: 1 }),
        runtime,
        signature,
        ports: {
          ...fixture.ports,
          acquireMaintenanceOwner: async () => {
            const staging = join(installRoot, "staging");
            const [copy] = readdirSync(staging);
            if (!copy) throw new Error("Expected a staged installation");
            rmSync(current);
            symlinkSync(join(staging, copy), current, "junction");
            return fixture.ports.acquireMaintenanceOwner();
          },
        },
      }),
    ).rejects.toMatchObject({ code: "confirmation-mismatch" });
    expect(fixture.events).toContain("service-started");
    expect(readFileSync(join(current, "bin", "octant"), "utf8")).toBe("cli-1.1.0");
  });

  // Stand in for an older installer that does not participate in the operation lock.
  async function selectExternally(installRoot: string, artifactRoot: string) {
    const { artifactVersion } = decodeHeadlessArtifactManifest(
      readFileSync(join(artifactRoot, HEADLESS_ARTIFACT_MANIFEST_FILENAME), "utf8"),
    );
    const versionRoot = join(installRoot, "versions", artifactVersion);
    cpSync(artifactRoot, versionRoot, { recursive: true });
    const link = join(installRoot, "current");
    rmSync(link, { force: true });
    symlinkSync(versionRoot, link, "junction");
  }

  it.each(["before-staging", "during-staging", "already-stopped"])(
    "refuses an update when the reviewed source changed %s",
    async (when) => {
      const installRoot = await installedRoot("1.0.0", 1);
      const fixture = upgradeFixture();
      const changeSelection = () =>
        selectExternally(installRoot, writeArtifact({ version: "1.2.0", storeVersion: 1 }));
      if (when === "before-staging") await changeSelection();
      await expect(
        upgradeHeadlessArtifact({
          artifactRoot: writeArtifact({ version: "1.1.0", storeVersion: 1 }),
          expectedFromVersion: "1.0.0",
          installRoot,
          runtime,
          signature,
          ports: {
            ...fixture.ports,
            ...(when === "already-stopped"
              ? { requestOwnerStop: async () => "already-stopped" as const }
              : {}),
            acquireMaintenanceOwner: async () => {
              await changeSelection();
              return fixture.ports.acquireMaintenanceOwner();
            },
          },
        }),
      ).rejects.toMatchObject({ code: "confirmation-mismatch" });
      expect(readlinkSync(join(installRoot, "current"))).toBe(
        join(installRoot, "versions", "1.2.0"),
      );
      expect(fixture.events).toEqual(
        when === "before-staging"
          ? []
          : when === "already-stopped"
            ? ["maintenance-acquired", "maintenance-released"]
            : ["stop-requested", "maintenance-acquired", "maintenance-released", "service-started"],
      );
    },
  );

  it.each(["health", "maintenance"])(
    "leaves a concurrent selection intact when it changes during %s",
    async (phase) => {
      const installRoot = await installedRoot("1.0.0", 1);
      const fixture = upgradeFixture({ candidateHealthy: false });
      const concurrentInstall = () =>
        selectExternally(installRoot, writeArtifact({ version: "1.2.0", storeVersion: 2 }));
      let acquisitions = 0;
      await expect(
        upgradeHeadlessArtifact({
          artifactRoot: writeArtifact({ version: "1.1.0", storeVersion: 2 }),
          installRoot,
          runtime,
          signature,
          ports: {
            ...fixture.ports,
            observeHealth: async () => {
              if (phase === "health") await concurrentInstall();
              return "unready";
            },
            acquireMaintenanceOwner: async () => {
              if (++acquisitions === 2) await concurrentInstall();
              return fixture.ports.acquireMaintenanceOwner();
            },
          },
        }),
      ).rejects.toMatchObject({ code: "confirmation-mismatch" });
      expect(readlinkSync(join(installRoot, "current"))).toBe(
        join(installRoot, "versions", "1.2.0"),
      );
      expect(existsSync(join(installRoot, "versions", "1.1.0"))).toBe(true);
      expect(fixture.events.includes("service-stopped")).toBe(phase === "maintenance");
      expect(fixture.events.some((event) => event.startsWith("store-restored"))).toBe(false);
    },
  );

  it
    .skipIf(process.platform === "win32" || process.getuid?.() === 0)
    .each(["running", "offline", "self-built", "tampered"])(
    "respects the %s source when a promoted build cannot switch current",
    async (state) => {
      const running = state !== "offline";
      const selfBuilt = state === "self-built" || state === "tampered";
      const installRoot = join(temporaryRoot("octant-install-"), "install");
      const sourceSignature = selfBuilt ? ({ kind: "self-built" } as const) : signature;
      await installHeadlessArtifact({
        artifactRoot: writeArtifact({
          version: "1.0.0",
          storeVersion: 1,
          ...(selfBuilt ? { unsigned: true as const } : {}),
        }),
        installRoot,
        runtime,
        signature: sourceSignature,
      });
      const fixture = upgradeFixture();
      // The versions and staging directories remain writable for promotion,
      // but the temporary link cannot be created at the install root.
      try {
        await expect(
          upgradeHeadlessArtifact({
            artifactRoot: writeArtifact({ version: "1.1.0", storeVersion: 1 }),
            installRoot,
            runtime,
            signature,
            sourceSignature,
            ports: {
              ...fixture.ports,
              requestOwnerStop: async () => (running ? true : "already-stopped"),
              acquireMaintenanceOwner: async () => {
                if (state === "tampered")
                  writeFileSync(join(installRoot, "versions", "1.0.0", "bin", "octant"), "changed");
                chmodSync(installRoot, 0o500);
                return { release: async () => chmodSync(installRoot, 0o700) };
              },
            },
          }),
        ).rejects.toMatchObject({ code: state === "tampered" ? "artifact-rejected" : "EACCES" });
      } finally {
        chmodSync(installRoot, 0o700);
      }
      expect(readlinkSync(join(installRoot, "current"))).toBe(
        join(installRoot, "versions", "1.0.0"),
      );
      expect(existsSync(join(installRoot, "versions", "1.1.0"))).toBe(true);
      expect(fixture.events.includes("service-started")).toBe(running && state !== "tampered");
    },
  );

  it("restarts the previously running version after a pre-switch promotion conflict", async () => {
    const installRoot = await installedRoot("1.0.0", 1);
    const fixture = upgradeFixture();
    const target = join(installRoot, "versions", "1.1.0");
    await expect(
      upgradeHeadlessArtifact({
        artifactRoot: writeArtifact({ version: "1.1.0", storeVersion: 1 }),
        installRoot,
        runtime,
        signature,
        ports: {
          ...fixture.ports,
          acquireMaintenanceOwner: async () => {
            mkdirSync(target);
            writeFileSync(join(target, "other-install"), "preserve");
            return fixture.ports.acquireMaintenanceOwner();
          },
        },
      }),
    ).rejects.toMatchObject({ code: "version-already-installed" });
    expect(readlinkSync(join(installRoot, "current"))).toBe(join(installRoot, "versions", "1.0.0"));
    expect(readFileSync(join(target, "other-install"), "utf8")).toBe("preserve");
    expect(fixture.events).toEqual([
      "stop-requested",
      "maintenance-acquired",
      "maintenance-released",
      "service-started",
    ]);
  });

  it("keeps a different store schema stopped after the selected version changes", async () => {
    const installRoot = await installedRoot("1.0.0", 1);
    const fixture = upgradeFixture();
    await expect(
      upgradeHeadlessArtifact({
        artifactRoot: writeArtifact({ version: "1.1.0", storeVersion: 1 }),
        installRoot,
        runtime,
        signature,
        ports: {
          ...fixture.ports,
          acquireMaintenanceOwner: async () => {
            await selectExternally(
              installRoot,
              writeArtifact({ version: "1.2.0", storeVersion: 2 }),
            );
            return fixture.ports.acquireMaintenanceOwner();
          },
        },
      }),
    ).rejects.toMatchObject({ code: "confirmation-mismatch" });
    expect(fixture.events).not.toContain("service-started");
  });

  it.each(["stop", "lock"])(
    "preserves a concurrently activated candidate on %s refusal",
    async (refusal) => {
      const installRoot = await installedRoot("1.0.0", 1);
      const candidate = writeArtifact({ version: "1.1.0", storeVersion: 1 });
      const active = join(installRoot, "versions", "1.1.0");
      const concurrentInstall = () => selectExternally(installRoot, candidate);
      const fixture = upgradeFixture();
      await expect(
        upgradeHeadlessArtifact({
          artifactRoot: candidate,
          installRoot,
          runtime,
          signature,
          ports: {
            ...fixture.ports,
            requestOwnerStop: async () => {
              if (refusal === "lock") return true;
              await concurrentInstall();
              return false;
            },
            acquireMaintenanceOwner: async () => {
              await concurrentInstall();
              throw new Error("busy");
            },
          },
        }),
      ).rejects.toMatchObject(
        refusal === "lock" ? { message: "busy" } : { code: "owner-stop-refused" },
      );
      expect(readlinkSync(join(installRoot, "current"))).toBe(active);
      expect(existsSync(join(active, HEADLESS_ARTIFACT_MANIFEST_FILENAME))).toBe(true);
      expect(fixture.events).not.toContain("service-started");
    },
  );

  it("protects the rollback source through health observation and excludes installs during restore", async () => {
    const installRoot = await installedRoot("1.0.0", 1);
    await installHeadlessArtifact({
      installRoot,
      artifactRoot: writeArtifact({ version: "1.1.0", storeVersion: 1 }),
      runtime,
      signature,
    });
    await writeInstallationRecord(installRoot, {
      schemaVersion: 1,
      owner: "self-managed",
      origin: "cli-install",
      installedAt: "2026-12-18T12:00:00.000Z",
      updatedAt: "2026-12-18T12:00:00.000Z",
      lastHealthyVersion: "1.0.0",
    });
    const fixture = upgradeFixture({ candidateHealthy: false });
    const concurrent = {
      installRoot,
      artifactRoot: writeArtifact({ version: "1.3.0", storeVersion: 3 }),
      runtime,
      signature,
    };
    const policyStore = new HostUpdatePolicyStore({ path: join(installRoot, "policy.json") });
    let stalePlan: UpdateStorageCleanupPlan | undefined;
    let restored = false;
    const report = await upgradeHeadlessArtifact({
      installRoot,
      artifactRoot: writeArtifact({ version: "1.2.0", storeVersion: 2 }),
      runtime,
      signature,
      ports: {
        ...fixture.ports,
        observeHealth: async () => {
          stalePlan = await planUpdateStorageCleanup({
            installRoot,
            cacheDirectory: join(installRoot, "cache"),
          });
          expect(stalePlan.removals.map((item) => item.label)).toEqual(["1.1.0"]);
          await expect(applyUpdateStorageCleanup(stalePlan, policyStore)).rejects.toMatchObject({
            code: "operation-busy",
          });
          await expect(
            rollbackHeadlessArtifact({
              installRoot,
              runtime,
              signature,
              targetVersion: "1.1.0",
              ports: fixture.ports,
            }),
          ).rejects.toMatchObject({ code: "operation-busy" });
          return "unready";
        },
        restoreStore: async () => {
          await expect(installHeadlessArtifact(concurrent)).rejects.toMatchObject({
            code: "operation-busy",
          });
          await expect(
            upgradeHeadlessArtifact({ ...concurrent, ports: fixture.ports }),
          ).rejects.toMatchObject({ code: "operation-busy" });
          restored = true;
        },
      },
    });
    expect(restored).toBe(true);
    expect(report).toMatchObject({ outcome: "rolled-back", storeRestored: true });
    if (!stalePlan) throw new Error("Missing cleanup preview");
    expect(await applyUpdateStorageCleanup(stalePlan, policyStore)).toEqual({
      removedCount: 0,
      reclaimedBytes: 0,
    });
    expect(readlinkSync(join(installRoot, "current"))).toBe(join(installRoot, "versions", "1.1.0"));
    expect(existsSync(join(installRoot, "versions", "1.1.0"))).toBe(true);
    expect(existsSync(join(installRoot, "versions", "1.3.0"))).toBe(false);
  });

  it("stages and verifies, backs up, stops, switches atomically, restarts, and reports upgraded", async () => {
    const installRoot = await installedRoot("1.0.0", 1);
    const candidate = writeArtifact({ version: "1.1.0", storeVersion: 2 });
    const fixture = upgradeFixture();
    const report = await upgradeHeadlessArtifact({
      artifactRoot: candidate,
      installRoot,
      runtime,
      signature,
      ports: fixture.ports,
    });
    expect(report).toMatchObject({
      outcome: "upgraded",
      fromVersion: "1.0.0",
      toVersion: "1.1.0",
      storeMigration: true,
    });
    expect(readlinkSync(join(installRoot, "current"))).toBe(join(installRoot, "versions", "1.1.0"));
    // The verified backup and stop precede the switch; maintenance ownership
    // brackets the switch; restart and health follow.
    const order = fixture.events;
    expect(order.indexOf("backup:pre-upgrade")).toBeLessThan(order.indexOf("stop-requested"));
    expect(order.indexOf("stop-requested")).toBeLessThan(order.indexOf("maintenance-acquired"));
    expect(order.indexOf("maintenance-acquired")).toBeLessThan(
      order.indexOf("maintenance-released"),
    );
    expect(order.indexOf("maintenance-released")).toBeLessThan(order.indexOf("service-started"));
    expect(order.indexOf("service-started")).toBeLessThan(order.indexOf("health-observed"));
  });

  it("skips the store backup when the candidate does not migrate the store", async () => {
    const installRoot = await installedRoot("1.0.0", 1);
    const candidate = writeArtifact({ version: "1.0.1", storeVersion: 1 });
    const fixture = upgradeFixture();
    const report = await upgradeHeadlessArtifact({
      artifactRoot: candidate,
      installRoot,
      runtime,
      signature,
      ports: fixture.ports,
    });
    expect(report).toMatchObject({ outcome: "upgraded", storeMigration: false });
    expect(fixture.events.some((event) => event.startsWith("backup:"))).toBe(false);
  });

  it("fails closed before any stop when the verified backup is unavailable", async () => {
    const installRoot = await installedRoot("1.0.0", 1);
    const candidate = writeArtifact({ version: "1.1.0", storeVersion: 2 });
    const fixture = upgradeFixture({ backupSucceeds: false });
    await expect(
      upgradeHeadlessArtifact({
        artifactRoot: candidate,
        installRoot,
        runtime,
        signature,
        ports: fixture.ports,
      }),
    ).rejects.toMatchObject({ code: "backup-required" });
    expect(fixture.events).not.toContain("stop-requested");
    expect(readlinkSync(join(installRoot, "current"))).toBe(join(installRoot, "versions", "1.0.0"));
    expect(existsSync(join(installRoot, "versions", "1.1.0"))).toBe(false);
  });

  it("refuses an incompatible store downgrade before stopping anything", async () => {
    const installRoot = await installedRoot("2.0.0", 5);
    const candidate = writeArtifact({ version: "2.1.0", storeVersion: 3 });
    const fixture = upgradeFixture();
    await expect(
      upgradeHeadlessArtifact({
        artifactRoot: candidate,
        installRoot,
        runtime,
        signature,
        ports: fixture.ports,
      }),
    ).rejects.toMatchObject({ code: "incompatible-downgrade" });
    expect(fixture.events).not.toContain("stop-requested");
    expect(existsSync(join(installRoot, "versions", "2.1.0"))).toBe(false);
  });

  it("refuses to proceed when the owner rejects the graceful stop", async () => {
    const installRoot = await installedRoot("1.0.0", 1);
    const candidate = writeArtifact({ version: "1.0.1", storeVersion: 1 });
    const fixture = upgradeFixture({ stopAccepted: false });
    await expect(
      upgradeHeadlessArtifact({
        artifactRoot: candidate,
        installRoot,
        runtime,
        signature,
        ports: fixture.ports,
      }),
    ).rejects.toMatchObject({ code: "owner-stop-refused" });
    expect(readlinkSync(join(installRoot, "current"))).toBe(join(installRoot, "versions", "1.0.0"));
    expect(existsSync(join(installRoot, "versions", "1.0.1"))).toBe(false);
  });

  it("keeps the switched version directory when releasing maintenance ownership throws after switching current", async () => {
    const installRoot = await installedRoot("1.0.0", 1);
    const candidate = writeArtifact({ version: "1.0.1", storeVersion: 1 });
    const fixture = upgradeFixture();
    await expect(
      upgradeHeadlessArtifact({
        artifactRoot: candidate,
        installRoot,
        runtime,
        signature,
        ports: {
          ...fixture.ports,
          acquireMaintenanceOwner: async () => ({
            release: async () => {
              throw new Error("unlink failed");
            },
          }),
        },
      }),
    ).rejects.toThrow("unlink failed");
    expect(readlinkSync(join(installRoot, "current"))).toBe(join(installRoot, "versions", "1.0.1"));
    expect(existsSync(join(installRoot, "versions", "1.0.1"))).toBe(true);
  });

  it("rolls back on failed health: restores the verified backup, switches back, restarts", async () => {
    const installRoot = await installedRoot("1.0.0", 1);
    const candidate = writeArtifact({ version: "1.1.0", storeVersion: 2 });
    const fixture = upgradeFixture({ candidateHealthy: false });
    const report = await upgradeHeadlessArtifact({
      artifactRoot: candidate,
      installRoot,
      runtime,
      signature,
      ports: fixture.ports,
    });
    expect(report).toMatchObject({
      outcome: "rolled-back",
      fromVersion: "1.0.0",
      toVersion: "1.1.0",
      storeRestored: true,
    });
    expect(readlinkSync(join(installRoot, "current"))).toBe(join(installRoot, "versions", "1.0.0"));
    const order = fixture.events;
    expect(order).toContain("service-stopped");
    expect(order.indexOf("service-stopped")).toBeLessThan(
      order.indexOf("store-restored:/data/octant.sqlite3.backup-pre-upgrade"),
    );
  });

  it("leaves the host stopped with recovery guidance when the rollback restore fails", async () => {
    const installRoot = await installedRoot("1.0.0", 1);
    const candidate = writeArtifact({ version: "1.1.0", storeVersion: 2 });
    const fixture = upgradeFixture({ candidateHealthy: false, restoreSucceeds: false });
    const report = await upgradeHeadlessArtifact({
      artifactRoot: candidate,
      installRoot,
      runtime,
      signature,
      ports: fixture.ports,
    });
    expect(report).toMatchObject({ outcome: "recovery-required" });
    // The older binary is never restarted against a possibly-migrated store.
    const restartsAfterRestoreFailure = fixture.events.filter(
      (event, index) =>
        event === "service-started" &&
        index > fixture.events.indexOf("store-restored:/data/octant.sqlite3.backup-pre-upgrade"),
    );
    expect(restartsAfterRestoreFailure).toEqual([]);
  });

  it("rolls back without a store restore when no migration was involved", async () => {
    const installRoot = await installedRoot("1.0.0", 1);
    const candidate = writeArtifact({ version: "1.0.1", storeVersion: 1 });
    const fixture = upgradeFixture({ candidateHealthy: false });
    const report = await upgradeHeadlessArtifact({
      artifactRoot: candidate,
      installRoot,
      runtime,
      signature,
      ports: fixture.ports,
    });
    expect(report).toMatchObject({ outcome: "rolled-back", storeRestored: false });
    expect(fixture.events.some((event) => event.startsWith("store-restored:"))).toBe(false);
    expect(readlinkSync(join(installRoot, "current"))).toBe(join(installRoot, "versions", "1.0.0"));
  });

  it("removes the failed version directory after rollback so retrying the same upgrade succeeds", async () => {
    const installRoot = await installedRoot("1.0.0", 1);
    const candidate = writeArtifact({ version: "1.1.0", storeVersion: 1 });
    const failedAttempt = upgradeFixture({ candidateHealthy: false });

    const rolledBack = await upgradeHeadlessArtifact({
      artifactRoot: candidate,
      installRoot,
      runtime,
      signature,
      ports: failedAttempt.ports,
    });
    expect(rolledBack).toMatchObject({
      outcome: "rolled-back",
      fromVersion: "1.0.0",
      toVersion: "1.1.0",
      storeRestored: false,
    });
    expect(readlinkSync(join(installRoot, "current"))).toBe(join(installRoot, "versions", "1.0.0"));
    expect(existsSync(join(installRoot, "versions", "1.1.0"))).toBe(false);

    const retryAttempt = upgradeFixture({ candidateHealthy: true });
    const upgraded = await upgradeHeadlessArtifact({
      artifactRoot: candidate,
      installRoot,
      runtime,
      signature,
      ports: retryAttempt.ports,
    });
    expect(upgraded).toMatchObject({
      outcome: "upgraded",
      fromVersion: "1.0.0",
      toVersion: "1.1.0",
      storeMigration: false,
    });
    expect(readlinkSync(join(installRoot, "current"))).toBe(join(installRoot, "versions", "1.1.0"));
  });

  it("re-verifies and reuses a byte-identical retained version after explicit rollback without overwriting it, and preserves it on failed health", async () => {
    const installRoot = await installedRoot("1.0.0", 1);
    const v110 = writeArtifact({ version: "1.1.0", storeVersion: 1 });
    await upgradeHeadlessArtifact({
      artifactRoot: v110,
      installRoot,
      runtime,
      signature,
      ports: upgradeFixture({ candidateHealthy: true }).ports,
    });
    const retainedRoot = join(installRoot, "versions", "1.1.0");
    const originalInode = lstatSync(retainedRoot).ino;

    // Explicit rollback leaves 1.1.0 retained on disk as the fallback.
    const rolledBack = await rollbackHeadlessArtifact({
      installRoot,
      targetVersion: "1.0.0",
      runtime,
      signature,
      ports: upgradeFixture({ candidateHealthy: true }).ports,
    });
    expect(rolledBack).toMatchObject({
      outcome: "upgraded",
      fromVersion: "1.1.0",
      toVersion: "1.0.0",
    });
    expect(existsSync(retainedRoot)).toBe(true);

    // If re-activating retained 1.1.0 fails health, current returns to 1.0.0 without deleting the retained directory.
    const unhealthy = await upgradeHeadlessArtifact({
      artifactRoot: v110,
      installRoot,
      runtime,
      signature,
      ports: upgradeFixture({ candidateHealthy: false }).ports,
    });
    expect(unhealthy).toMatchObject({
      outcome: "rolled-back",
      fromVersion: "1.0.0",
      toVersion: "1.1.0",
    });
    expect(readlinkSync(join(installRoot, "current"))).toBe(join(installRoot, "versions", "1.0.0"));
    expect(existsSync(retainedRoot)).toBe(true);
    expect(lstatSync(retainedRoot).ino).toBe(originalInode);

    // Re-upgrading to the same verified signed 1.1.0 switches cleanly without overwriting the immutable directory.
    const reupgraded = await upgradeHeadlessArtifact({
      artifactRoot: v110,
      installRoot,
      runtime,
      signature,
      ports: upgradeFixture({ candidateHealthy: true }).ports,
    });
    expect(reupgraded).toMatchObject({
      outcome: "upgraded",
      fromVersion: "1.0.0",
      toVersion: "1.1.0",
      storeMigration: false,
    });
    expect(readlinkSync(join(installRoot, "current"))).toBe(retainedRoot);
    expect(lstatSync(retainedRoot).ino).toBe(originalInode);

    // Upgrading to the currently active version still refuses without touching it.
    await expect(
      upgradeHeadlessArtifact({
        artifactRoot: v110,
        installRoot,
        runtime,
        signature,
        ports: upgradeFixture({ candidateHealthy: true }).ports,
      }),
    ).rejects.toMatchObject({ code: "version-already-installed" });
  });

  it("refuses to reuse or overwrite a retained version that is tampered, mismatched, or symlinked, before stopping the owner", async () => {
    const installRoot = await installedRoot("1.0.0", 1);
    const v110 = writeArtifact({ version: "1.1.0", storeVersion: 1, marker: "a" });
    const v110Different = writeArtifact({ version: "1.1.0", storeVersion: 1, marker: "b" });
    await stageHeadlessArtifact({ artifactRoot: v110, installRoot, runtime, signature });
    const retainedRoot = join(installRoot, "versions", "1.1.0");
    const retainedInode = lstatSync(retainedRoot).ino;

    // Different manifest for the same version label.
    const mismatchFixture = upgradeFixture({ candidateHealthy: true });
    await expect(
      upgradeHeadlessArtifact({
        artifactRoot: v110Different,
        installRoot,
        runtime,
        signature,
        ports: mismatchFixture.ports,
      }),
    ).rejects.toMatchObject({ code: "version-already-installed" });
    expect(mismatchFixture.events).toEqual([]);
    expect(lstatSync(retainedRoot).ino).toBe(retainedInode);

    // Tampered component inside the retained directory.
    const serverFile = join(retainedRoot, "lib", "server", "main.mjs");
    writeFileSync(serverFile, "tampered-bytes");
    const tamperFixture = upgradeFixture({ candidateHealthy: true });
    await expect(
      upgradeHeadlessArtifact({
        artifactRoot: v110,
        installRoot,
        runtime,
        signature,
        ports: tamperFixture.ports,
      }),
    ).rejects.toMatchObject({ code: "artifact-rejected" });
    expect(tamperFixture.events).toEqual([]);
    expect(readFileSync(serverFile, "utf8")).toBe("tampered-bytes");

    // Symlinked version directory (POSIX).
    if (process.platform !== "win32") {
      rmSync(retainedRoot, { recursive: true, force: true });
      symlinkSync(v110, retainedRoot);
      const symlinkFixture = upgradeFixture({ candidateHealthy: true });
      await expect(
        upgradeHeadlessArtifact({
          artifactRoot: v110,
          installRoot,
          runtime,
          signature,
          ports: symlinkFixture.ports,
        }),
      ).rejects.toMatchObject({ code: "version-already-installed" });
      expect(symlinkFixture.events).toEqual([]);
      expect(lstatSync(retainedRoot).isSymbolicLink()).toBe(true);
    }
  });
});

describe("uninstallHeadlessArtifact", () => {
  it("removes installed versions but preserves user data by default", async () => {
    const base = temporaryRoot("octant-uninstall-");
    const installRoot = join(base, "install");
    const dataDirectory = join(base, "data");
    mkdirSync(dataDirectory, { recursive: true });
    writeFileSync(join(dataDirectory, "octant.sqlite3"), "store-bytes");
    const artifact = writeArtifact({ version: "1.0.0", storeVersion: 1 });
    await installHeadlessArtifact({ artifactRoot: artifact, installRoot, runtime, signature });

    const report = await uninstallHeadlessArtifact({ installRoot, dataDirectory });

    expect(report).toMatchObject({ outcome: "uninstalled", dataPreserved: true });
    expect(existsSync(installRoot)).toBe(false);
    expect(existsSync(join(dataDirectory, "octant.sqlite3"))).toBe(true);
  });

  it("refuses an install root that contains the data directory", async () => {
    const base = temporaryRoot("octant-uninstall-");
    const installRoot = join(base, "install");
    const dataDirectory = join(installRoot, "data");
    mkdirSync(dataDirectory, { recursive: true });
    await expect(uninstallHeadlessArtifact({ installRoot, dataDirectory })).rejects.toMatchObject({
      code: "data-confinement",
    });
    expect(existsSync(dataDirectory)).toBe(true);
  });

  it("removes only managed installation entries and preserves unrelated files inside the install root", async () => {
    const base = temporaryRoot("octant-uninstall-");
    const installRoot = join(base, "install");
    const dataDirectory = join(base, "data");
    mkdirSync(dataDirectory, { recursive: true });
    const artifact = writeArtifact({ version: "1.0.0", storeVersion: 1 });
    await installHeadlessArtifact({ artifactRoot: artifact, installRoot, runtime, signature });
    writeFileSync(join(installRoot, "installation.json"), '{"owner":"self-managed"}\n');
    writeFileSync(join(installRoot, "unrelated-notes.txt"), "keep-this");
    mkdirSync(join(installRoot, "custom-folder"), { recursive: true });
    writeFileSync(join(installRoot, "custom-folder", "data.txt"), "also-keep");

    const report = await uninstallHeadlessArtifact({ installRoot, dataDirectory });

    expect(report).toMatchObject({ outcome: "uninstalled", dataPreserved: true });
    expect(existsSync(join(installRoot, "current"))).toBe(false);
    expect(existsSync(join(installRoot, "versions"))).toBe(false);
    expect(existsSync(join(installRoot, "installation.json"))).toBe(false);
    expect(existsSync(installRoot)).toBe(true);
    expect(readFileSync(join(installRoot, "unrelated-notes.txt"), "utf8")).toBe("keep-this");
    expect(readFileSync(join(installRoot, "custom-folder", "data.txt"), "utf8")).toBe("also-keep");
  });

  it("refuses a symlinked install root and does not traverse a symlinked versions directory", async () => {
    const base = temporaryRoot("octant-uninstall-symlink-");
    const outside = join(base, "outside");
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(outside, "precious.txt"), "untouched");
    const linkedInstallRoot = join(base, "linked-install");
    symlinkSync(outside, linkedInstallRoot);

    await expect(
      uninstallHeadlessArtifact({
        installRoot: linkedInstallRoot,
        dataDirectory: join(base, "data"),
      }),
    ).rejects.toMatchObject({ code: "data-confinement" });
    expect(readFileSync(join(outside, "precious.txt"), "utf8")).toBe("untouched");

    const realInstallRoot = join(base, "real-install");
    mkdirSync(realInstallRoot, { recursive: true });
    symlinkSync(outside, join(realInstallRoot, "versions"));
    const report = await uninstallHeadlessArtifact({
      installRoot: realInstallRoot,
      dataDirectory: join(base, "data"),
    });
    expect(report).toMatchObject({ outcome: "uninstalled", dataPreserved: true });
    expect(existsSync(realInstallRoot)).toBe(false);
    expect(readFileSync(join(outside, "precious.txt"), "utf8")).toBe("untouched");
  });

  it("enforces case-insensitive and extended-prefix data confinement on Windows", () => {
    expect(() =>
      assertUninstallDataConfinement(
        "C:\\Users\\Henrik\\AppData\\Local\\Octant\\headless\\install",
        "\\\\?\\c:\\users\\henrik\\appdata\\local\\octant\\headless\\install\\data",
        "win32",
      ),
    ).toThrow(/destroy user data/);
    expect(() =>
      assertUninstallDataConfinement(
        `C:\\Users\\Henrik\\AppData\\Local\\Octant\\headless\\install${"\\/".repeat(5_000)}`,
        "\\\\?\\c:\\users\\henrik\\appdata\\local\\octant\\headless\\install\\data",
        "win32",
      ),
    ).toThrow(/destroy user data/);
    expect(() =>
      assertUninstallDataConfinement(
        "C:\\Users\\Henrik\\AppData\\Local\\Octant\\headless\\install",
        "\\\\?\\C:\\Users\\Henrik\\AppData\\Local\\Octant\\hosts\\octant\\data",
        "win32",
      ),
    ).not.toThrow();
  });

  it("defers removal to a post-exit helper on Windows when invoked from inside the install root", async () => {
    const base = temporaryRoot("octant-uninstall-win-");
    const installRoot = join(base, "install");
    const dataDirectory = join(base, "data");
    mkdirSync(dataDirectory, { recursive: true });
    const artifact = writeArtifact({ version: "1.0.0", storeVersion: 1 });
    await installHeadlessArtifact({ artifactRoot: artifact, installRoot, runtime, signature });
    writeFileSync(join(installRoot, "installation.json"), '{"owner":"self-managed"}\n');
    writeFileSync(join(installRoot, "unrelated.txt"), "keep-me");

    const scheduled: WindowsDeferredUninstallPlan[] = [];
    const report = await uninstallHeadlessArtifact({
      installRoot,
      dataDirectory,
      platform: "win32",
      currentPid: 4242,
      windowsSystemRoot: "C:\\Windows",
      runningProcessPaths: [join(installRoot, "current", "lib", "runtime", "bun.exe")],
      scheduleWindowsSelfUninstall: async (plan) => {
        scheduled.push(plan);
      },
    });

    expect(report).toEqual({ outcome: "uninstalled", dataPreserved: true, deferred: true });
    expect(scheduled).toHaveLength(1);
    expect(scheduled[0]?.pid).toBe(4242);
    expect(scheduled[0]?.installRoot).toBe(installRoot);
    expect(scheduled[0]?.systemRoot).toBe("C:\\Windows");
    expect([...(scheduled[0]?.managedEntries ?? [])].sort()).toEqual([
      "current",
      "installation.json",
      "versions",
    ]);
    // Unmanaged files are never included in the scheduled plan, and nothing is half-deleted before exit.
    expect(scheduled[0]?.managedEntries).not.toContain("unrelated.txt");
    expect(existsSync(join(installRoot, "versions"))).toBe(true);
    expect(existsSync(join(installRoot, "unrelated.txt"))).toBe(true);
  });

  it("fails honestly and leaves the install root intact when Windows self-uninstall cannot be scheduled", async () => {
    const base = temporaryRoot("octant-uninstall-win-fail-");
    const installRoot = join(base, "install");
    const dataDirectory = join(base, "data");
    mkdirSync(dataDirectory, { recursive: true });
    const artifact = writeArtifact({ version: "1.0.0", storeVersion: 1 });
    await installHeadlessArtifact({ artifactRoot: artifact, installRoot, runtime, signature });

    await expect(
      uninstallHeadlessArtifact({
        installRoot,
        dataDirectory,
        platform: "win32",
        windowsSystemRoot: "C:\\NotWindows;calc.exe",
        runningProcessPaths: [join(installRoot, "current", "bin", "octant.cmd")],
      }),
    ).rejects.toMatchObject({ code: "uninstall-failed" });
    expect(existsSync(join(installRoot, "current"))).toBe(true);
    expect(existsSync(join(installRoot, "versions"))).toBe(true);

    await expect(
      uninstallHeadlessArtifact({
        installRoot,
        dataDirectory,
        platform: "win32",
        windowsSystemRoot: "C:\\Windows",
        runningProcessPaths: [join(installRoot, "versions", "1.0.0", "lib", "runtime", "bun.exe")],
        scheduleWindowsSelfUninstall: async () => {
          throw new Error("spawn EACCES");
        },
      }),
    ).rejects.toMatchObject({ code: "uninstall-failed" });
    expect(existsSync(join(installRoot, "current"))).toBe(true);
    expect(existsSync(join(installRoot, "versions"))).toBe(true);
  });

  it("encodes Windows deferred uninstall plans safely without shell interpolation or symlink traversal", () => {
    expect(isManagedInstallRootEntry("current")).toBe(true);
    expect(isManagedInstallRootEntry("versions")).toBe(true);
    expect(isManagedInstallRootEntry("staging")).toBe(true);
    expect(isManagedInstallRootEntry("installation.json")).toBe(true);
    expect(isManagedInstallRootEntry(".current-abcdef012345")).toBe(true);
    expect(isManagedInstallRootEntry("notes.txt")).toBe(false);
    expect(isManagedInstallRootEntry("..\\other")).toBe(false);

    const trickyRoot = "C:\\Users\\O'Neil $env\\AppData\\Local\\Octant;dir\\headless\\install";
    const script = buildWindowsDeferredUninstallScript({
      pid: 9876,
      installRoot: `\\\\?\\${trickyRoot}`,
      managedEntries: ["current", "versions", "installation.json"],
    });
    // Raw path characters must never be interpolated into PowerShell syntax.
    expect(script).not.toContain("O'Neil");
    expect(script).not.toContain("Octant;dir");
    expect(script).toContain("$proc.WaitForExit()");
    expect(script.indexOf("$proc.WaitForExit()")).toBeLessThan(
      script.indexOf("$removeDeadline = [DateTime]::UtcNow.AddSeconds(20)"),
    );
    expect(script).toContain("ReparsePoint");
    expect(script).toContain("GetFileSystemEntries($installRoot).Length -eq 0");

    const encodedMatch = /FromBase64String\('([A-Za-z0-9+/=]+)'\)/.exec(script);
    expect(encodedMatch?.[1]).toBeDefined();
    const decoded = JSON.parse(Buffer.from(encodedMatch?.[1] ?? "", "base64").toString("utf8")) as {
      readonly pid: number;
      readonly installRoot: string;
      readonly managedEntries: string[];
    };
    expect(decoded).toEqual({
      pid: 9876,
      installRoot: trickyRoot,
      managedEntries: ["current", "versions", "installation.json"],
    });

    expect(() =>
      buildWindowsDeferredUninstallScript({
        pid: 9876,
        installRoot: "C:\\Octant\\install",
        managedEntries: ["versions", "user-notes.txt"],
      }),
    ).toThrow(/unmanaged entry/);
  });
});

describe("removeHeadlessUserData", () => {
  it("requires the exact canonical confirmation before deleting anything", async () => {
    const base = temporaryRoot("octant-remove-data-");
    const dataDirectory = join(base, "data");
    mkdirSync(dataDirectory, { recursive: true });
    writeFileSync(join(dataDirectory, "octant.sqlite3"), "store-bytes");
    await expect(
      removeHeadlessUserData({ dataDirectory, confirmation: "yes" }),
    ).rejects.toMatchObject({ code: "confirmation-mismatch" });
    expect(existsSync(join(dataDirectory, "octant.sqlite3"))).toBe(true);

    const report = await removeHeadlessUserData({ dataDirectory, confirmation: dataDirectory });
    expect(report).toMatchObject({ outcome: "removed" });
    expect(existsSync(dataDirectory)).toBe(false);
    expect(existsSync(base)).toBe(true);
  });

  it("cannot escape the canonical data directory through a symlink", async () => {
    const base = temporaryRoot("octant-remove-data-");
    const outside = join(base, "outside");
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(outside, "keep.txt"), "kept");
    const dataDirectory = join(base, "data");
    symlinkSync(outside, dataDirectory);
    await expect(
      removeHeadlessUserData({ dataDirectory, confirmation: dataDirectory }),
    ).rejects.toMatchObject({ code: "data-confinement" });
    expect(existsSync(join(outside, "keep.txt"))).toBe(true);
    expect(lstatSync(dataDirectory).isSymbolicLink()).toBe(true);
  });
});
