/**
 * Package an already-built Linux desktop directory (`out/<Product>-linux-<arch>`)
 * into a Debian/Ubuntu `.deb` archive with an administrator-reviewed AppArmor
 * profile template under `/usr/share/doc/<pkg>/examples/apparmor/`.
 *
 * The package never sets `--no-sandbox`, keeps `chrome-sandbox` non-setuid
 * (`0755`), and never installs or loads `/etc/apparmor.d/` profiles during
 * installation.
 */
import { execFile } from "node:child_process";
import { constants } from "node:fs";
import {
  access,
  chmod,
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  desktopIdentity,
  desktopIdentityForPackage,
  type DesktopIdentity,
} from "@octant/host-runtime";

const execFileAsync = promisify(execFile);
const defaultRepositoryRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));

export type LinuxDebTargetId = "linux-x64" | "linux-arm64";
export type DebianArchitecture = "amd64" | "arm64";

export interface LinuxDebTarget {
  readonly id: LinuxDebTargetId;
  readonly arch: "x64" | "arm64";
  readonly debianArch: DebianArchitecture;
}

export const LINUX_DEB_TARGETS: Readonly<Record<LinuxDebTargetId, LinuxDebTarget>> = {
  "linux-x64": { id: "linux-x64", arch: "x64", debianArch: "amd64" },
  "linux-arm64": { id: "linux-arm64", arch: "arm64", debianArch: "arm64" },
};

export const LINUX_DEB_DEPENDS = [
  "bubblewrap",
  "libasound2t64 | libasound2",
  "libatk-bridge2.0-0t64 | libatk-bridge2.0-0",
  "libatk1.0-0t64 | libatk1.0-0",
  "libatspi2.0-0t64 | libatspi2.0-0",
  "libcairo2",
  "libcups2t64 | libcups2",
  "libdbus-1-3",
  "libdrm2",
  "libexpat1",
  "libgbm1",
  "libglib2.0-0t64 | libglib2.0-0",
  "libgtk-3-0t64 | libgtk-3-0",
  "libnspr4",
  "libnss3",
  "libpango-1.0-0",
  "libsecret-1-0",
  "libwayland-client0",
  "libx11-6",
  "libxcb1",
  "libxcomposite1",
  "libxdamage1",
  "libxext6",
  "libxfixes3",
  "libxkbcommon0",
  "libxrandr2",
  "xdg-utils",
] as const;

export const LINUX_DEB_RECOMMENDS = [
  "gnome-keyring",
  "libsecret-tools",
  "libglib2.0-bin",
  "dbus-user-session",
  "git (>= 1:2.36)",
] as const;

const MAINTAINER = "Ogard Labs <maintainer@octant.sh>";
const SEMVER_PATTERN = /^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const DEBIAN_VERSION_PATTERN = /^[0-9][0-9A-Za-z.+~-]*$/;

export function resolveLinuxDebTarget(
  environment: Readonly<Record<string, string | undefined>>,
  host: { readonly platform: NodeJS.Platform; readonly arch: string } = process,
): LinuxDebTarget {
  const configured = (environment.OCTANT_PACKAGE_TARGET ?? "").trim();
  if (configured !== "") {
    if (configured === "linux-x64" || configured === "linux-arm64") {
      return LINUX_DEB_TARGETS[configured];
    }
    throw new Error(
      `OCTANT_PACKAGE_TARGET must be one of ${Object.keys(LINUX_DEB_TARGETS).join(", ")}, not ${configured}.`,
    );
  }
  if (host.platform === "linux" && (host.arch === "x64" || host.arch === "x86_64")) {
    return LINUX_DEB_TARGETS["linux-x64"];
  }
  if (host.platform === "linux" && (host.arch === "arm64" || host.arch === "aarch64")) {
    return LINUX_DEB_TARGETS["linux-arm64"];
  }
  throw new Error(
    `Linux .deb packaging has no default target for ${host.platform}/${host.arch}. Set OCTANT_PACKAGE_TARGET.`,
  );
}

/**
 * Convert a semver release version into a Debian version that sorts prereleases
 * (`-candidate.*`, `-preview.*`) strictly before the matching final release
 * using `~` (in dpkg, `0.1.0-candidate.1 > 0.1.0`, whereas `0.1.0~candidate.1 < 0.1.0`).
 */
export function debianPackageVersion(version: string): string {
  const trimmed = version.trim();
  if (!SEMVER_PATTERN.test(trimmed)) {
    throw new Error(`Invalid release version for Debian package: ${version}`);
  }
  const hyphen = trimmed.indexOf("-");
  const converted =
    hyphen < 0 ? trimmed : `${trimmed.slice(0, hyphen)}~${trimmed.slice(hyphen + 1)}`;
  if (!DEBIAN_VERSION_PATTERN.test(converted)) {
    throw new Error(`Invalid Debian package version: ${converted}`);
  }
  return converted;
}

export function debianPackageName(identity: DesktopIdentity): string {
  return identity.scheme;
}

export function debianLauncherName(identity: DesktopIdentity): string {
  return `${identity.scheme}-desktop`;
}

export function debianInstallDirectory(identity: DesktopIdentity): string {
  return `/opt/${identity.productName}`;
}

export function debianExecutablePath(identity: DesktopIdentity): string {
  return `${debianInstallDirectory(identity)}/${identity.productName}`;
}

export function createLinuxDebDesktopEntry(version: string, identity: DesktopIdentity): string {
  const executable = debianExecutablePath(identity);
  const execField = executable.includes(" ") ? `"${executable}"` : executable;
  return [
    "[Desktop Entry]",
    "Type=Application",
    `Name=${identity.productName}`,
    `Comment=Octant desktop Machine ${version}`,
    `Exec=${execField} %U`,
    `Icon=${identity.scheme}`,
    `MimeType=x-scheme-handler/${identity.scheme};`,
    "Categories=Development;",
    `StartupWMClass=${identity.productName}`,
    "Terminal=false",
    "",
  ].join("\n");
}

export function createLinuxDebLauncher(identity: DesktopIdentity): string {
  return [
    "#!/bin/sh",
    "# Preserves Chromium's sandbox; never pass --no-sandbox.",
    `exec "${debianExecutablePath(identity)}" "$@"`,
    "",
  ].join("\n");
}

export function createLinuxDebAppArmorProfile(identity: DesktopIdentity): string {
  const pkg = debianPackageName(identity);
  const installDir = debianInstallDirectory(identity);
  const executable = debianExecutablePath(identity);
  const target = executable.includes(" ") ? `"${executable}"` : executable;
  return [
    `# Administrator-reviewed AppArmor profile template for ${identity.productName} on Ubuntu 24.04+.`,
    "#",
    "# This package does NOT install or load this profile automatically. Review it,",
    `# copy it into /etc/apparmor.d/${pkg}, and load it only after verifying that`,
    `# ${installDir} and ${executable} remain root-owned and not group- or`,
    "# world-writable:",
    "#",
    `#   sudo install -m 0644 /usr/share/doc/${pkg}/examples/apparmor/${pkg} /etc/apparmor.d/${pkg}`,
    `#   sudo apparmor_parser -r /etc/apparmor.d/${pkg}`,
    "#",
    "# Caveat (nested Bubblewrap): Ubuntu's default bwrap-userns-restrict profile",
    "# stacks unpriv_bwrap (denying capabilities) onto children launched under",
    "# bwrap, so nested `bwrap --unshare-user` calls fail closed while",
    "# kernel.apparmor_restrict_unprivileged_userns=1 is enabled. Single-layer",
    "# Bubblewrap confinement works without disabling the host sysctl. Do not lower",
    "# kernel.apparmor_restrict_unprivileged_userns or pass --no-sandbox.",
    "",
    "abi <abi/4.0>,",
    "include <tunables/global>",
    "",
    `profile ${pkg} ${target} flags=(unconfined) {`,
    "  userns,",
    "}",
    "",
  ].join("\n");
}

export function createLinuxDebControl(input: {
  readonly identity: DesktopIdentity;
  readonly version: string;
  readonly target: LinuxDebTarget;
  readonly installedSizeKiB: number;
}): string {
  const pkg = debianPackageName(input.identity);
  const debVersion = debianPackageVersion(input.version);
  const summary =
    input.identity.flavor === "nightly"
      ? "Octant Nightly desktop application"
      : "Octant desktop application";
  return [
    `Package: ${pkg}`,
    `Version: ${debVersion}`,
    "Section: devel",
    "Priority: optional",
    `Architecture: ${input.target.debianArch}`,
    `Installed-Size: ${Math.max(1, Math.ceil(input.installedSizeKiB))}`,
    `Maintainer: ${MAINTAINER}`,
    "Homepage: https://octant.sh",
    `Depends: ${LINUX_DEB_DEPENDS.join(", ")}`,
    `Recommends: ${LINUX_DEB_RECOMMENDS.join(", ")}`,
    `Description: ${summary}`,
    ` ${input.identity.productName} keeps Chromium sandboxing enabled and never passes`,
    " --no-sandbox. It does not install or relax host AppArmor policy on install.",
    ` On Ubuntu 24.04+, review the example AppArmor profile under`,
    ` /usr/share/doc/${pkg}/examples/apparmor/${pkg}.`,
    "",
  ].join("\n");
}

async function sanitizeTreeAndMeasureKiB(root: string): Promise<number> {
  let totalKiB = 0;
  async function walk(current: string): Promise<void> {
    const entry = await lstat(current);
    if (entry.isSymbolicLink()) return;
    // Normalize the root-owned install tree: strip setuid, setgid, sticky, and
    // group/world write bits (keeping chrome-sandbox non-setuid 0755) while
    // ensuring directories and files copied from 0700 packager staging folders
    // remain world-readable/executable for ordinary desktop users.
    if (entry.isDirectory()) {
      if ((entry.mode & 0o7777) !== 0o755) {
        await chmod(current, 0o755);
      }
      for (const name of await readdir(current)) {
        await walk(join(current, name));
      }
      return;
    }
    if (entry.isFile()) {
      const sanitized = (entry.mode & 0o111) !== 0 ? 0o755 : 0o644;
      if ((entry.mode & 0o7777) !== sanitized) {
        await chmod(current, sanitized);
      }
      totalKiB += Math.ceil(entry.size / 1024);
    }
  }
  await walk(root);
  return totalKiB;
}

function packagedIconRelativePath(identity: DesktopIdentity): string {
  return identity.flavor === "nightly"
    ? "resources/app/apps/desktop/resources/icon-nightly.png"
    : "resources/app/apps/desktop/resources/icon.png";
}

export async function readPackagedLinuxVersion(
  packageDirectory: string,
  expectedIdentity: DesktopIdentity,
): Promise<string> {
  const manifestPath = join(packageDirectory, "resources/app/package.json");
  const parsed: unknown = JSON.parse(await readFile(manifestPath, "utf8"));
  const packagedIdentity = desktopIdentityForPackage(parsed);
  if (packagedIdentity.flavor !== expectedIdentity.flavor) {
    throw new Error(
      `Expected packaged ${expectedIdentity.flavor} flavor at ${packageDirectory}, found ${packagedIdentity.flavor}.`,
    );
  }
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    !("version" in parsed) ||
    typeof parsed.version !== "string" ||
    !SEMVER_PATTERN.test(parsed.version)
  ) {
    throw new Error(`Packaged manifest at ${manifestPath} is missing a valid semver version.`);
  }
  return parsed.version;
}

export async function stageLinuxDeb(input: {
  readonly packageDirectory: string;
  readonly stagingDirectory: string;
  readonly identity: DesktopIdentity;
  readonly target: LinuxDebTarget;
  readonly version: string;
}): Promise<{ readonly control: string; readonly installedSizeKiB: number }> {
  const { packageDirectory, stagingDirectory, identity, target, version } = input;
  await access(join(packageDirectory, identity.productName), constants.X_OK);
  const iconSource = join(packageDirectory, packagedIconRelativePath(identity));
  await access(iconSource, constants.R_OK);

  const pkg = debianPackageName(identity);
  const installTarget = join(stagingDirectory, debianInstallDirectory(identity).slice(1));
  const binDir = join(stagingDirectory, "usr/bin");
  const applicationsDir = join(stagingDirectory, "usr/share/applications");
  const iconsDir = join(stagingDirectory, "usr/share/icons/hicolor/512x512/apps");
  const apparmorExampleDir = join(stagingDirectory, `usr/share/doc/${pkg}/examples/apparmor`);
  const debianDir = join(stagingDirectory, "DEBIAN");

  await rm(stagingDirectory, { recursive: true, force: true });
  await mkdir(dirname(installTarget), { recursive: true, mode: 0o755 });
  await cp(packageDirectory, installTarget, { recursive: true, verbatimSymlinks: true });

  await mkdir(binDir, { recursive: true, mode: 0o755 });
  await writeFile(join(binDir, debianLauncherName(identity)), createLinuxDebLauncher(identity), {
    mode: 0o755,
  });

  await mkdir(applicationsDir, { recursive: true, mode: 0o755 });
  await writeFile(
    join(applicationsDir, `${pkg}.desktop`),
    createLinuxDebDesktopEntry(version, identity),
    { mode: 0o644 },
  );

  await mkdir(iconsDir, { recursive: true, mode: 0o755 });
  await cp(iconSource, join(iconsDir, `${pkg}.png`));

  await mkdir(apparmorExampleDir, { recursive: true, mode: 0o755 });
  await writeFile(join(apparmorExampleDir, pkg), createLinuxDebAppArmorProfile(identity), {
    mode: 0o644,
  });

  const installedSizeKiB = await sanitizeTreeAndMeasureKiB(stagingDirectory);
  const control = createLinuxDebControl({ identity, version, target, installedSizeKiB });
  await mkdir(debianDir, { recursive: true, mode: 0o755 });
  await chmod(debianDir, 0o755);
  const controlPath = join(debianDir, "control");
  await writeFile(controlPath, control, { mode: 0o644 });
  await chmod(controlPath, 0o644);
  return { control, installedSizeKiB };
}

export async function packageLinuxDeb(input: {
  readonly repositoryRoot?: string;
  readonly packageDirectory?: string;
  readonly outputPath?: string;
  readonly identity?: DesktopIdentity;
  readonly target: LinuxDebTarget;
  readonly version?: string;
  readonly dpkgDebBinary?: string;
}): Promise<{ readonly outputPath: string; readonly version: string; readonly control: string }> {
  const repositoryRoot = resolve(input.repositoryRoot ?? defaultRepositoryRoot);
  const identity = input.identity ?? desktopIdentity("stable");
  const packageDirectory = resolve(
    input.packageDirectory ??
      join(repositoryRoot, "out", `${identity.productName}-${input.target.id}`),
  );
  const manifestVersion = await readPackagedLinuxVersion(packageDirectory, identity);
  const version = (input.version ?? manifestVersion).trim();
  if (!SEMVER_PATTERN.test(version)) {
    throw new Error(`Invalid release version for Debian package: ${version}`);
  }
  const outputPath = resolve(
    input.outputPath ??
      join(repositoryRoot, "out", `${identity.productName}-${version}-${input.target.id}.deb`),
  );
  const tempRoot = await mkdtemp(join(tmpdir(), "octant-linux-deb-"));
  const stagingDirectory = join(tempRoot, "root");
  try {
    const { control } = await stageLinuxDeb({
      packageDirectory,
      stagingDirectory,
      identity,
      target: input.target,
      version,
    });
    await mkdir(dirname(outputPath), { recursive: true });
    await rm(outputPath, { force: true });
    await execFileAsync(input.dpkgDebBinary ?? "dpkg-deb", [
      "--root-owner-group",
      "--build",
      stagingDirectory,
      outputPath,
    ]);
    return { outputPath, version, control };
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
}

export function parsePackageLinuxDebArgs(argv: ReadonlyArray<string>): {
  readonly repositoryRoot?: string;
  readonly packageDirectory?: string;
  readonly outputPath?: string;
} {
  let repositoryRoot: string | undefined;
  let packageDirectory: string | undefined;
  let outputPath: string | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (value === undefined || value === "" || value.startsWith("--")) {
      throw new Error(
        "Usage: package-linux-deb.ts [--repository-root <path>] [--package-dir <path>] [--out <path>]",
      );
    }
    if (flag === "--repository-root") repositoryRoot = resolve(value);
    else if (flag === "--package-dir") packageDirectory = resolve(value);
    else if (flag === "--out") outputPath = resolve(value);
    else {
      throw new Error(`Unknown flag: ${flag}`);
    }
    i += 1;
  }
  return {
    ...(repositoryRoot === undefined ? {} : { repositoryRoot }),
    ...(packageDirectory === undefined ? {} : { packageDirectory }),
    ...(outputPath === undefined ? {} : { outputPath }),
  };
}

async function main(): Promise<void> {
  const args = parsePackageLinuxDebArgs(process.argv.slice(2));
  const flavor = (process.env.OCTANT_PACKAGE_FLAVOR ?? "stable").trim();
  const identity = desktopIdentity(flavor);
  const target = resolveLinuxDebTarget(process.env);
  const configuredVersion = (process.env.OCTANT_RELEASE_VERSION ?? "").trim();
  const result = await packageLinuxDeb({
    ...args,
    identity,
    target,
    ...(configuredVersion === "" ? {} : { version: configuredVersion }),
  });
  console.log(`Packaged ${result.outputPath} (${debianPackageVersion(result.version)})`);
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
