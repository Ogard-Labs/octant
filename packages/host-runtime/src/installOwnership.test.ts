import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { HEADLESS_ARTIFACT_MANIFEST_FILENAME } from "./artifactManifest";
import { HEADLESS_ARTIFACT_SIGNATURE_FILENAME } from "./artifactSignature";
import {
  decodeInstallationRecord,
  deriveInstallRootFromArtifactRoot,
  deriveInstallRootFromLauncher,
  evaluateInstallationAction,
  INSTALLATION_RECORD_FILENAME,
  readInstallationRecord,
  recordHealthyInstallationVersion,
  resolveInstallation,
  writeInstallationRecord,
  type HeadlessInstallationAction,
  type InstallationOwner,
  type ResolvedInstallation,
} from "./installOwnership";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

function sampleManifest(version = "1.2.3", storeVersion = 42): string {
  const roles = [
    "server",
    "cli",
    "web-assets",
    "native-module",
    "migrations",
    "notices",
    "service-template",
    "runtime",
  ] as const;
  return JSON.stringify({
    schemaVersion: 1,
    product: "octant",
    artifactVersion: version,
    target: { platform: "linux", arch: "x64" },
    wireVersion: "1",
    storeVersion,
    components: roles.map((role) => ({
      role,
      path: `bin/${role}`,
      sha256: "a".repeat(64),
      byteLength: 1,
      ...(role === "server" || role === "cli" || role === "web-assets" ? { version } : {}),
    })),
  });
}

describe("installation ownership", () => {
  it("derives the install root from installed artifact and launcher paths only", () => {
    expect(deriveInstallRootFromArtifactRoot("/opt/octant/current")).toBe("/opt/octant");
    expect(deriveInstallRootFromArtifactRoot("/opt/octant/versions/1.2.3")).toBe("/opt/octant");
    expect(deriveInstallRootFromArtifactRoot("/tmp/unpacked/octant-1.2.3")).toBeUndefined();
    expect(deriveInstallRootFromArtifactRoot("relative/current")).toBeUndefined();

    expect(deriveInstallRootFromLauncher("/opt/octant/current/bin/octant")).toBe("/opt/octant");
    expect(deriveInstallRootFromLauncher("/opt/octant/current/bin/octant.cmd")).toBe("/opt/octant");
    expect(deriveInstallRootFromLauncher("/opt/octant/versions/1.2.3/bin/octant")).toBeUndefined();
    expect(deriveInstallRootFromLauncher("/usr/bin/octant")).toBeUndefined();
  });

  it("writes and reads a private ownership record and tracks the last healthy version", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-ownership-"));
    roots.push(root);
    const installRoot = join(root, "install");
    await writeInstallationRecord(installRoot, {
      schemaVersion: 1,
      owner: "self-managed",
      origin: "installer-script",
      installedAt: "2026-12-18T10:00:00.000Z",
      updatedAt: "2026-12-18T10:00:00.000Z",
      ring: "stable",
    });
    const read = await readInstallationRecord(installRoot);
    expect(read.status).toBe("ok");
    if (read.status === "ok") {
      expect(read.record.owner).toBe("self-managed");
      expect(read.record.origin).toBe("installer-script");
    }

    await recordHealthyInstallationVersion({
      installRoot,
      version: "1.2.3",
      storeVersion: 42,
      now: () => "2026-12-18T11:00:00.000Z",
    });
    const updated = await readInstallationRecord(installRoot);
    expect(updated.status).toBe("ok");
    if (updated.status === "ok") {
      expect(updated.record.lastHealthyVersion).toBe("1.2.3");
      expect(updated.record.lastHealthyStoreVersion).toBe(42);
    }
  });

  it("refuses symlinked, malformed, or group-writable self-managed ownership records", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-ownership-bad-"));
    roots.push(root);
    const linkRoot = join(root, "link");
    await mkdir(linkRoot, { recursive: true });
    await writeFile(join(root, "target.json"), "{}");
    await symlink(join(root, "target.json"), join(linkRoot, INSTALLATION_RECORD_FILENAME));
    expect((await readInstallationRecord(linkRoot)).status).toBe("invalid");

    const openRoot = join(root, "open");
    await writeInstallationRecord(openRoot, {
      schemaVersion: 1,
      owner: "self-managed",
      origin: "cli-install",
      installedAt: "2026-12-18T10:00:00.000Z",
      updatedAt: "2026-12-18T10:00:00.000Z",
    });
    await chmod(join(openRoot, INSTALLATION_RECORD_FILENAME), 0o644);
    expect((await readInstallationRecord(openRoot)).status).toBe("invalid");

    expect(decodeInstallationRecord('{"schemaVersion":1,"extra":true}')).toBeUndefined();
    expect(decodeInstallationRecord("not-json")).toBeUndefined();
  });

  it("allows readable non-writable ownership markers for externally managed installs", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-ownership-ext-"));
    roots.push(root);
    const path = join(root, INSTALLATION_RECORD_FILENAME);
    await writeFile(
      path,
      JSON.stringify({
        schemaVersion: 1,
        owner: "package-manager",
        origin: "deb",
        packageManager: "apt",
        installedAt: "2026-12-18T10:00:00.000Z",
        updatedAt: "2026-12-18T10:00:00.000Z",
      }),
      { mode: 0o644 },
    );
    await chmod(path, 0o644);
    const read = await readInstallationRecord(root, { uid: (process.getuid?.() ?? 0) + 1 });
    expect(read.status).toBe("ok");
  });

  it("recognizes unmarked legacy installations and reads their manifest and signature ring", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-ownership-legacy-"));
    roots.push(root);
    const versionDir = join(root, "versions", "1.2.3");
    await mkdir(versionDir, { recursive: true });
    await writeFile(join(versionDir, HEADLESS_ARTIFACT_MANIFEST_FILENAME), sampleManifest());
    await writeFile(
      join(versionDir, HEADLESS_ARTIFACT_SIGNATURE_FILENAME),
      JSON.stringify({
        format: "octant-artifact-signature/1",
        ring: "candidate",
        signature: "abc",
      }),
    );
    await symlink(versionDir, join(root, "current"));

    const resolved = await resolveInstallation({ installRoot: root });
    expect(resolved.owner).toBe("unknown-legacy");
    expect(resolved.selectedVersion).toBe("1.2.3");
    expect(resolved.selectedStoreVersion).toBe(42);
    expect(resolved.signedRing).toBe("candidate");
  });

  it("enforces one authoritative action decision table across every owner", () => {
    const actions: ReadonlyArray<HeadlessInstallationAction> = [
      "install",
      "upgrade-artifact",
      "self-update",
      "auto-update",
      "remote-update",
      "ssh-update",
      "rollback",
      "repair",
      "uninstall",
      "change-policy",
    ];
    const allowedByOwner: Readonly<
      Record<InstallationOwner, ReadonlyArray<HeadlessInstallationAction>>
    > = {
      "self-managed": actions,
      "self-built": [
        "install",
        "upgrade-artifact",
        "rollback",
        "repair",
        "uninstall",
        "change-policy",
      ],
      desktop: [],
      "package-manager": [],
      container: [],
      "temporary-ssh": [],
      "unknown-legacy": ["upgrade-artifact", "repair", "uninstall"],
      none: ["install", "repair", "uninstall"],
    };

    for (const owner of Object.keys(allowedByOwner) as ReadonlyArray<InstallationOwner>) {
      const installation: ResolvedInstallation = {
        installRoot: "/tmp/install",
        owner,
        origin: owner === "package-manager" ? "deb" : "unknown",
        desktopConflict: false,
      };
      for (const action of actions) {
        const decision = evaluateInstallationAction(installation, action);
        expect(decision.allowed, `${owner} / ${action}`).toBe(
          allowedByOwner[owner].includes(action),
        );
      }
    }

    // Desktop conflict blocks updates and installs even on a self-managed root.
    const conflict: ResolvedInstallation = {
      installRoot: "/tmp/install",
      owner: "self-managed",
      origin: "installer-script",
      desktopConflict: true,
    };
    expect(evaluateInstallationAction(conflict, "self-update").allowed).toBe(false);
    expect(evaluateInstallationAction(conflict, "uninstall").allowed).toBe(true);

    // Corrupt record refuses every mutation.
    const corrupt: ResolvedInstallation = {
      installRoot: "/tmp/install",
      owner: "unknown-legacy",
      origin: "unknown",
      desktopConflict: false,
      recordError: "corrupt",
    };
    for (const action of actions) {
      expect(evaluateInstallationAction(corrupt, action).allowed).toBe(false);
    }

    // Signed legacy permits explicit updates but still refuses auto-update until adopted.
    const signedLegacy: ResolvedInstallation = {
      installRoot: "/tmp/install",
      owner: "unknown-legacy",
      origin: "unknown",
      signedRing: "stable",
      desktopConflict: false,
    };
    expect(evaluateInstallationAction(signedLegacy, "self-update").allowed).toBe(true);
    expect(evaluateInstallationAction(signedLegacy, "auto-update").allowed).toBe(false);
  });
});
