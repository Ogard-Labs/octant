import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { chmod, lstat, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { desktopIdentity } from "@octant/host-runtime";
import { afterEach, describe, expect, it } from "vitest";
import {
  createLinuxDebAppArmorProfile,
  createLinuxDebControl,
  createLinuxDebDesktopEntry,
  createLinuxDebLauncher,
  debianPackageVersion,
  LINUX_DEB_RECOMMENDS,
  LINUX_DEB_TARGETS,
  packageLinuxDeb,
  parsePackageLinuxDebArgs,
  resolveLinuxDebTarget,
  stageLinuxDeb,
} from "./package-linux-deb";

const temporaryRoots: string[] = [];

afterEach(async () => {
  while (temporaryRoots.length > 0) {
    const root = temporaryRoots.pop();
    if (root !== undefined) await rm(root, { recursive: true, force: true });
  }
});

async function makeTemp(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  temporaryRoots.push(dir);
  return dir;
}

function hasBinary(name: string): boolean {
  try {
    execFileSync("which", [name], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

describe("package-linux-deb", () => {
  it("converts semver prereleases to Debian tilde versions that sort before final releases", () => {
    expect(debianPackageVersion("0.1.0")).toBe("0.1.0");
    expect(debianPackageVersion("0.1.0-candidate.20261218.81")).toBe("0.1.0~candidate.20261218.81");
    expect(debianPackageVersion("0.1.0-preview.20261218.1")).toBe("0.1.0~preview.20261218.1");
    for (const bad of ["", "v0.1.0", "0.1.0\nDepends: evil", "0.1.0 bad"]) {
      expect(() => debianPackageVersion(bad)).toThrow(/Invalid/);
    }
    if (hasBinary("dpkg")) {
      expect(() =>
        execFileSync("dpkg", ["--compare-versions", "0.1.0~candidate.20261218.81", "lt", "0.1.0"]),
      ).not.toThrow();
    }
  });

  it("resolves linux-x64 and linux-arm64 targets and refuses non-Linux targets", () => {
    expect(resolveLinuxDebTarget({}, { platform: "linux", arch: "x64" })).toEqual(
      LINUX_DEB_TARGETS["linux-x64"],
    );
    expect(resolveLinuxDebTarget({}, { platform: "linux", arch: "aarch64" })).toEqual(
      LINUX_DEB_TARGETS["linux-arm64"],
    );
    expect(
      resolveLinuxDebTarget(
        { OCTANT_PACKAGE_TARGET: "linux-arm64" },
        { platform: "linux", arch: "x64" },
      ).debianArch,
    ).toBe("arm64");
    expect(() =>
      resolveLinuxDebTarget(
        { OCTANT_PACKAGE_TARGET: "darwin-arm64" },
        { platform: "darwin", arch: "arm64" },
      ),
    ).toThrow(/OCTANT_PACKAGE_TARGET/);
  });

  it("emits sandbox-preserving launcher, desktop entry, and scoped AppArmor profile templates", () => {
    const stable = desktopIdentity("stable");
    const nightly = desktopIdentity("nightly");

    const stableLauncher = createLinuxDebLauncher(stable);
    expect(stableLauncher).toContain('exec "/opt/Octant/Octant" "$@"');
    const launcherCommands = stableLauncher
      .split("\n")
      .filter((line) => line.trim() !== "" && !line.trimStart().startsWith("#"))
      .join("\n");
    expect(launcherCommands).not.toContain("--no-sandbox");

    expect(createLinuxDebDesktopEntry("0.1.0", stable)).toContain("Exec=/opt/Octant/Octant %U");
    expect(createLinuxDebDesktopEntry("0.1.0", stable)).toContain(
      "MimeType=x-scheme-handler/octant;",
    );
    expect(createLinuxDebDesktopEntry("0.1.0-preview.20261218.1", nightly)).toContain(
      'Exec="/opt/Octant Nightly/Octant Nightly" %U',
    );
    expect(createLinuxDebDesktopEntry("0.1.0-preview.20261218.1", nightly)).toContain(
      "MimeType=x-scheme-handler/octant-nightly;",
    );

    const stableProfile = createLinuxDebAppArmorProfile(stable);
    expect(stableProfile).toContain("abi <abi/4.0>,");
    expect(stableProfile).toContain("profile octant /opt/Octant/Octant flags=(unconfined) {");
    expect(stableProfile).toContain("  userns,");
    expect(stableProfile).toContain("bwrap-userns-restrict");
    expect(stableProfile).not.toContain("*");

    const nightlyProfile = createLinuxDebAppArmorProfile(nightly);
    expect(nightlyProfile).toContain(
      'profile octant-nightly "/opt/Octant Nightly/Octant Nightly" flags=(unconfined) {',
    );

    const control = createLinuxDebControl({
      identity: stable,
      version: "0.1.0-candidate.20261218.81",
      target: LINUX_DEB_TARGETS["linux-x64"],
      installedSizeKiB: 1024,
    });
    expect(control).toContain("Package: octant");
    expect(control).toContain("Version: 0.1.0~candidate.20261218.81");
    expect(control).toContain("Architecture: amd64");
    expect(control).toContain("libgbm1");
    expect(control).toContain("bubblewrap");
    expect(control).toContain("git (>= 1:2.36)");
    const recommends = LINUX_DEB_RECOMMENDS.map((entry) => entry.trim());
    expect(recommends).toContain("libsecret-tools");
    expect(recommends).toContain("gnome-keyring");
    expect(recommends).toContain("libglib2.0-bin");
    expect(
      recommends.some((entry) => entry.includes("|") && entry.includes("libsecret-tools")),
    ).toBe(false);
    expect(control).toContain("Recommends: gnome-keyring, libsecret-tools, libglib2.0-bin,");
  });

  it("parses optional CLI overrides", () => {
    expect(parsePackageLinuxDebArgs([])).toEqual({});
    expect(parsePackageLinuxDebArgs(["--repository-root", "repo", "--out", "out/app.deb"])).toEqual(
      {
        repositoryRoot: resolve("repo"),
        outputPath: resolve("out/app.deb"),
      },
    );
    expect(() => parsePackageLinuxDebArgs(["--repository-root"])).toThrow(/Usage:/);
    expect(() => parsePackageLinuxDebArgs(["--unknown", "x"])).toThrow(/Unknown flag/);
  });

  it("stages without maintainer scripts or /etc/apparmor.d files, normalizes 0700 packager permissions, and strips setuid/group-write bits", async () => {
    const root = await makeTemp("octant-deb-fixture-");
    const pkgDir = join(root, "out", "Octant-linux-x64");
    await mkdir(join(pkgDir, "resources/app/apps/desktop/resources"), { recursive: true });
    await writeFile(join(pkgDir, "Octant"), "#!/bin/sh\nexit 0\n", { mode: 0o775 });
    await writeFile(join(pkgDir, "helper"), "#!/bin/sh\nexit 0\n", { mode: 0o700 });
    await writeFile(join(pkgDir, "chrome-sandbox"), "stub");
    await chmod(join(pkgDir, "chrome-sandbox"), 0o4755);
    await writeFile(
      join(pkgDir, "resources/app/package.json"),
      JSON.stringify({
        name: "@octant/desktop-runtime",
        version: "0.1.0-candidate.20261218.81",
        productName: "Octant",
        octantDesktopFlavor: "stable",
      }),
      { mode: 0o600 },
    );
    await writeFile(join(pkgDir, "resources/app/apps/desktop/resources/icon.png"), "png", {
      mode: 0o664,
    });
    await mkdir(join(pkgDir, "setgid-dir/nested-private"), { recursive: true });
    await writeFile(join(pkgDir, "setgid-dir/nested-private/data.txt"), "ok", { mode: 0o600 });
    // Mirror @electron/packager, which creates its staging folder via mkdtemp (0700),
    // and ensure setgid/private directories normalize to 0755 with 0644 data files.
    await chmod(join(pkgDir, "setgid-dir/nested-private"), 0o700);
    await chmod(join(pkgDir, "setgid-dir"), 0o2755);
    await chmod(pkgDir, 0o700);
    await chmod(join(pkgDir, "resources"), 0o700);

    const staging = join(root, "staging");
    await stageLinuxDeb({
      packageDirectory: pkgDir,
      stagingDirectory: staging,
      identity: desktopIdentity("stable"),
      target: LINUX_DEB_TARGETS["linux-x64"],
      version: "0.1.0-candidate.20261218.81",
    });

    expect((await stat(join(staging, "opt/Octant"))).mode & 0o7777).toBe(0o755);
    expect((await stat(join(staging, "opt/Octant/resources"))).mode & 0o7777).toBe(0o755);
    expect((await stat(join(staging, "opt/Octant/setgid-dir"))).mode & 0o7777).toBe(0o755);
    expect((await stat(join(staging, "opt/Octant/setgid-dir/nested-private"))).mode & 0o7777).toBe(
      0o755,
    );
    expect(
      (await stat(join(staging, "opt/Octant/setgid-dir/nested-private/data.txt"))).mode & 0o7777,
    ).toBe(0o644);
    expect((await stat(join(staging, "DEBIAN"))).mode & 0o7777).toBe(0o755);
    expect((await stat(join(staging, "DEBIAN/control"))).mode & 0o7777).toBe(0o644);
    expect((await stat(join(staging, "opt/Octant/chrome-sandbox"))).mode & 0o7777).toBe(0o755);
    expect((await stat(join(staging, "opt/Octant/Octant"))).mode & 0o7777).toBe(0o755);
    expect((await stat(join(staging, "opt/Octant/helper"))).mode & 0o7777).toBe(0o755);
    expect((await stat(join(staging, "opt/Octant/resources/app/package.json"))).mode & 0o7777).toBe(
      0o644,
    );
    expect(
      (await stat(join(staging, "opt/Octant/resources/app/apps/desktop/resources/icon.png"))).mode &
        0o7777,
    ).toBe(0o644);
    await expect(lstat(join(staging, "DEBIAN/postinst"))).rejects.toThrow();
    await expect(lstat(join(staging, "etc"))).rejects.toThrow();
    expect(
      await readFile(join(staging, "usr/share/doc/octant/examples/apparmor/octant"), "utf8"),
    ).toContain("profile octant /opt/Octant/Octant");

    if (hasBinary("dpkg-deb")) {
      const built = await packageLinuxDeb({
        repositoryRoot: root,
        target: LINUX_DEB_TARGETS["linux-x64"],
      });
      expect(built.outputPath).toBe(
        join(root, "out/Octant-0.1.0-candidate.20261218.81-linux-x64.deb"),
      );
      const info = execFileSync("dpkg-deb", ["--info", built.outputPath], { encoding: "utf8" });
      expect(info).toContain("Package: octant");
      expect(info).toContain("Version: 0.1.0~candidate.20261218.81");
      expect(info).toContain("Architecture: amd64");
      const contents = execFileSync("dpkg-deb", ["--contents", built.outputPath], {
        encoding: "utf8",
      });
      expect(contents).toMatch(/drwxr-xr-x root\/root .* \.\/opt\/Octant\//);
      expect(contents).toMatch(/drwxr-xr-x root\/root .* \.\/opt\/Octant\/resources\//);
      expect(contents).toContain("./opt/Octant/Octant");
      expect(contents).toMatch(/-rwxr-xr-x root\/root .* \.\/opt\/Octant\/chrome-sandbox/);
      expect(contents).toMatch(/-rwxr-xr-x root\/root .* \.\/opt\/Octant\/helper/);
      expect(contents).toMatch(
        /-rw-r--r-- root\/root .* \.\/opt\/Octant\/resources\/app\/package\.json/,
      );
      expect(contents).toContain("./usr/bin/octant-desktop");
      expect(contents).toContain("./usr/share/applications/octant.desktop");
      expect(contents).toContain("./usr/share/doc/octant/examples/apparmor/octant");
      expect(contents).not.toContain("./etc/apparmor.d");
    }
  });

  it("publishes Debian packages only for stable-flavor Linux rows without touching Nightly or feed artifacts", () => {
    const workflowsDir = resolve(import.meta.dirname, "..", ".github", "workflows");
    const releaseBuild = readFileSync(resolve(workflowsDir, "release-build.yml"), "utf8");
    const buildStep = releaseBuild
      .split("\n      - ")
      .find((step) => step.includes("scripts/package-linux-deb.ts"));
    expect(buildStep).toBeDefined();
    expect(buildStep).toContain("steps.support.outputs.supported == 'true'");
    expect(buildStep).toContain("!matrix.apple_signing");
    expect(buildStep).toContain("inputs.flavor == 'stable'");
    expect(buildStep).not.toContain("${RUNNER_TEMP}/release/");

    const releaseStable = readFileSync(resolve(workflowsDir, "release-stable.yml"), "utf8");
    const stableStep = releaseStable
      .split("\n      - ")
      .find((step) => step.includes("scripts/package-linux-deb.ts"));
    expect(stableStep).toBeDefined();
    expect(stableStep).toContain("!matrix.apple_signing");
  });
});
