/**
 * Builds a Debian/Ubuntu `.deb` package (`octant-headless_<version>_<arch>.deb`)
 * directly from a verified Octant headless release tarball.
 *
 * Distribution model (maintainer decision, 2026-12-18):
 * - Direct `.deb` release assets attached to `v<version>` GitHub Releases
 *   (`sudo apt-get install ./octant-headless_<version>_<arch>.deb`).
 * - No hosted apt repository or GPG repository metadata is created or published.
 * - Installs payload under `/opt/octant-headless/` with `installation.json`
 *   `owner: "package-manager"`, `origin: "deb"`, `packageManager: "apt"` (0644,
 *   root-owned) so CLI/auto/remote/SSH self-mutation refuses and points the user
 *   to `apt`. Never deletes per-user data directories under `/home/*`.
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmod,
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  createReleaseFeedVerifier,
  decodeHeadlessArtifactManifest,
  HEADLESS_ARTIFACT_MANIFEST_FILENAME,
  HEADLESS_ARTIFACT_SIGNATURE_FILENAME,
  inspectHeadlessArtifact,
  RELEASE_TRUSTED_KEYS,
  verifyHeadlessArtifactSignature,
  type HeadlessArtifactManifest,
  type ReleaseRing,
} from "@octant/host-runtime";

const execFileAsync = promisify(execFile);

export type DebArchitecture = "amd64" | "arm64";
export type LinuxHeadlessTarget = "linux-x64" | "linux-arm64";

const SAFE_VERSION =
  /^[0-9]+\.[0-9]+\.[0-9]+(?:-(?:preview|candidate)\.[0-9]{8}\.[0-9]+|-[0-9A-Za-z.]+)?$/;

export function debArchForTarget(target: LinuxHeadlessTarget): DebArchitecture {
  return target === "linux-x64" ? "amd64" : "arm64";
}

export function targetForDebArch(arch: DebArchitecture): LinuxHeadlessTarget {
  return arch === "amd64" ? "linux-x64" : "linux-arm64";
}

/**
 * Converts an Octant version into a Debian-ordered version string.
 * Replaces the first `-` (prerelease separator) with `~` so dpkg sorts
 * `0.2.0~preview.20261218.1` strictly before `0.2.0`.
 */
export function debianVersionFromOctant(version: string): string {
  if (!SAFE_VERSION.test(version)) {
    throw new Error(`Invalid Octant version for Debian package: ${version}`);
  }
  const dash = version.indexOf("-");
  return dash === -1 ? version : `${version.slice(0, dash)}~${version.slice(dash + 1)}`;
}

export interface BuildHeadlessDebOptions {
  readonly tarballPath: string;
  readonly expectedVersion: string;
  readonly arch: DebArchitecture;
  readonly outputDirectory: string;
  readonly ring?: ReleaseRing;
  readonly requireSignature?: boolean;
  readonly trustedKeys?: Readonly<Record<ReleaseRing, ReadonlyArray<string>>>;
}

export interface BuiltHeadlessDeb {
  readonly debPath: string;
  readonly sha256Path: string;
  readonly sha256: string;
  readonly debianVersion: string;
  readonly arch: DebArchitecture;
  readonly manifest: HeadlessArtifactManifest;
}

export async function buildHeadlessDeb(
  options: BuildHeadlessDebOptions,
): Promise<BuiltHeadlessDeb> {
  const expectedTarget = targetForDebArch(options.arch);
  const [expectedPlatform = "linux", expectedArch = "x64"] = expectedTarget.split("-");
  const debianVersion = debianVersionFromOctant(options.expectedVersion);

  const workDir = await mkdtemp(join(tmpdir(), "octant-deb-build-"));
  try {
    const unpackDir = join(workDir, "unpacked");
    await mkdir(unpackDir, { recursive: true, mode: 0o700 });
    await execFileAsync("tar", ["-xzf", options.tarballPath, "-C", unpackDir, "--no-same-owner"]);
    const entries = await readdir(unpackDir);
    const [top] = entries;
    if (top === undefined || entries.length !== 1) {
      throw new Error("Headless tarball must contain exactly one top-level artifact directory.");
    }
    const artifactRoot = join(unpackDir, top);
    const manifestText = await readFile(
      join(artifactRoot, HEADLESS_ARTIFACT_MANIFEST_FILENAME),
      "utf8",
    );
    const manifest = decodeHeadlessArtifactManifest(manifestText);
    const actualTarget = `${manifest.target.platform}-${manifest.target.arch}`;
    if (actualTarget !== expectedTarget) {
      throw new Error(
        `Tarball target '${actualTarget}' does not match requested Debian architecture '${options.arch}' (${expectedTarget}).`,
      );
    }
    if (manifest.artifactVersion !== options.expectedVersion) {
      throw new Error(
        `Tarball version '${manifest.artifactVersion}' does not match expected '${options.expectedVersion}'.`,
      );
    }
    const inspection = await inspectHeadlessArtifact({
      artifactRoot,
      runtime: {
        platform: expectedPlatform,
        arch: expectedArch,
        wireVersion: manifest.wireVersion,
      },
    });
    if (!inspection.ok) {
      throw new Error(`Tarball failed manifest inspection (${inspection.rejection.code}).`);
    }

    let signedRing: ReleaseRing | undefined = options.ring;
    if (options.requireSignature === true) {
      const sigText = await readFile(
        join(artifactRoot, HEADLESS_ARTIFACT_SIGNATURE_FILENAME),
        "utf8",
      ).catch(() => undefined);
      const verifier = createReleaseFeedVerifier(options.trustedKeys ?? RELEASE_TRUSTED_KEYS);
      const sigCheck = verifyHeadlessArtifactSignature({
        manifest: inspection.manifest,
        signatureText: sigText,
        verifier,
      });
      if (sigCheck.status === "refused") {
        throw new Error(`Tarball signature was refused (${sigCheck.reason}).`);
      }
      if (options.ring !== undefined && sigCheck.ring !== options.ring) {
        throw new Error(
          `Tarball signature ring '${sigCheck.ring}' does not match expected '${options.ring}'.`,
        );
      }
      signedRing = sigCheck.ring;
    }

    const pkgRoot = join(workDir, "pkg");
    const installRoot = join(pkgRoot, "opt", "octant-headless");
    const versionDir = join(installRoot, "versions", manifest.artifactVersion);
    await mkdir(join(pkgRoot, "DEBIAN"), { recursive: true, mode: 0o755 });
    await mkdir(join(pkgRoot, "usr", "bin"), { recursive: true, mode: 0o755 });
    await mkdir(join(pkgRoot, "usr", "lib", "systemd", "user"), { recursive: true, mode: 0o755 });
    await mkdir(join(installRoot, "versions"), { recursive: true, mode: 0o755 });

    await cp(artifactRoot, versionDir, { recursive: true, dereference: false });
    await symlink(`versions/${manifest.artifactVersion}`, join(installRoot, "current"));
    await symlink("/opt/octant-headless/current/bin/octant", join(pkgRoot, "usr", "bin", "octant"));

    const nowIso = "1970-01-01T00:00:00.000Z";
    const ownershipRecord = {
      schemaVersion: 1,
      owner: "package-manager",
      origin: "deb",
      packageManager: "apt",
      ...(signedRing === undefined ? {} : { ring: signedRing }),
      installedAt: nowIso,
      updatedAt: nowIso,
      lastHealthyVersion: manifest.artifactVersion,
      lastHealthyStoreVersion: manifest.storeVersion,
    };
    const recordPath = join(installRoot, "installation.json");
    await writeFile(recordPath, `${JSON.stringify(ownershipRecord, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o644,
    });
    await chmod(recordPath, 0o644);

    const systemdUnit = [
      "[Unit]",
      "Description=Octant Headless per-user host service",
      "After=network-online.target",
      "Wants=network-online.target",
      "StartLimitIntervalSec=60s",
      "StartLimitBurst=5",
      "",
      "[Service]",
      "ExecStart=/opt/octant-headless/current/bin/octant server run",
      "Environment=OCTANT_INSTALL_ROOT=/opt/octant-headless",
      "Environment=OCTANT_ARTIFACT_ROOT=/opt/octant-headless/current",
      "KillMode=mixed",
      "Restart=on-failure",
      "RestartSec=1s",
      "",
      "[Install]",
      "WantedBy=default.target",
      "",
    ].join("\n");
    await writeFile(join(pkgRoot, "usr", "lib", "systemd", "user", "octant.service"), systemdUnit, {
      encoding: "utf8",
      mode: 0o644,
    });

    const installedBytes = await directoryBytes(join(pkgRoot, "opt"));
    const installedKb = Math.max(1, Math.ceil(installedBytes / 1024));
    const control = [
      "Package: octant-headless",
      `Version: ${debianVersion}`,
      `Architecture: ${options.arch}`,
      "Section: utils",
      "Priority: optional",
      `Installed-Size: ${installedKb}`,
      "Depends: libc6 (>= 2.35), ca-certificates, libatomic1, procps",
      "Recommends: bubblewrap, lsof, git",
      "Maintainer: Ogard Labs <henrik@ogard.no>",
      "Homepage: https://octant.sh",
      "Description: Octant Headless self-contained background host and CLI",
      " Self-contained Octant host and command-line interface packaged from",
      " a verified headless release archive. Managed by dpkg/apt; per-user",
      " data under each user's home directory is preserved on upgrade and removal.",
      "",
    ].join("\n");
    await writeFile(join(pkgRoot, "DEBIAN", "control"), control, { encoding: "utf8", mode: 0o644 });

    const postinst = [
      "#!/bin/sh",
      "set -e",
      "# User services run per-user; print guidance without assuming an active session bus.",
      'if [ "$1" = "configure" ]; then',
      '  echo "octant-headless configured. As your regular user, run: systemctl --user daemon-reload && octant up"',
      "fi",
      "exit 0",
      "",
    ].join("\n");
    await writeFile(join(pkgRoot, "DEBIAN", "postinst"), postinst, {
      encoding: "utf8",
      mode: 0o755,
    });
    await chmod(join(pkgRoot, "DEBIAN", "postinst"), 0o755);

    const postrm = [
      "#!/bin/sh",
      "set -e",
      "# Never remove per-user Octant journals, identities, or pairings on remove or purge.",
      "exit 0",
      "",
    ].join("\n");
    await writeFile(join(pkgRoot, "DEBIAN", "postrm"), postrm, { encoding: "utf8", mode: 0o755 });
    await chmod(join(pkgRoot, "DEBIAN", "postrm"), 0o755);

    await mkdir(options.outputDirectory, { recursive: true });
    const debFilename = `octant-headless_${options.expectedVersion}_${options.arch}.deb`;
    const debPath = resolve(options.outputDirectory, debFilename);
    await execFileAsync("dpkg-deb", ["--root-owner-group", "--build", pkgRoot, debPath], {
      env: { ...process.env, SOURCE_DATE_EPOCH: "0" },
    });

    const debBytes = await readFile(debPath);
    const sha256 = createHash("sha256").update(debBytes).digest("hex");
    const sha256Path = `${debPath}.sha256`;
    await writeFile(sha256Path, `${sha256}  ${basename(debPath)}\n`, {
      encoding: "utf8",
      mode: 0o644,
    });

    return { debPath, sha256Path, sha256, debianVersion, arch: options.arch, manifest };
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function directoryBytes(root: string): Promise<number> {
  let total = 0;
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    const full = join(root, entry.name);
    if (entry.isDirectory()) total += await directoryBytes(full);
    else if (entry.isFile()) total += (await stat(full)).size;
  }
  return total;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  let tarballPath = "";
  let expectedVersion = "";
  let archRaw = "";
  let outputDirectory = resolve(fileURLToPath(new URL("..", import.meta.url)), "out", "headless");
  let ring: ReleaseRing | undefined;
  let requireSignature = false;
  for (let i = 0; i < args.length; i += 1) {
    const flag = args[i];
    if (flag === "--tarball") tarballPath = args[++i] ?? "";
    else if (flag === "--version") expectedVersion = args[++i] ?? "";
    else if (flag === "--arch") archRaw = args[++i] ?? "";
    else if (flag === "--out") outputDirectory = args[++i] ?? "";
    else if (flag === "--ring") ring = args[++i] as ReleaseRing;
    else if (flag === "--require-signature") requireSignature = true;
    else throw new Error(`Unknown flag: ${flag}`);
  }
  if (!tarballPath || !expectedVersion || (archRaw !== "amd64" && archRaw !== "arm64")) {
    throw new Error(
      "Usage: package-headless-deb.ts --tarball <file.tar.gz> --version <ver> --arch <amd64|arm64> [--out <dir>] [--ring <stable|candidate|preview>] [--require-signature]",
    );
  }
  const built = await buildHeadlessDeb({
    tarballPath: resolve(tarballPath),
    expectedVersion,
    arch: archRaw,
    outputDirectory: resolve(outputDirectory),
    ...(ring === undefined ? {} : { ring }),
    requireSignature,
  });
  console.log(`Built ${built.debPath} (sha256=${built.sha256})`);
}
