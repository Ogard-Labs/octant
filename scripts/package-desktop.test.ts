import { createPackageWithOptions, statFile } from "@electron/asar";
import { desktopUnpackedFiles, packagedNativePath } from "./desktop-client-runtime";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  readFile,
  mkdtemp,
  mkdir,
  writeFile,
  access,
  rm,
  readdir,
  stat,
  symlink,
  utimes,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import {
  CANVAS_PROTOTYPE_PRELOAD_FILENAME,
  EXTENSION_BRIDGE_PRELOAD_FILENAME,
  CODE_APPROVAL_PRELOAD_FILENAME,
  DESKTOP_PRELOAD_FILENAME,
} from "../apps/desktop/src/runtimePaths";
import {
  DESKTOP_INTERNAL_RUNTIME_PATTERN,
  DESKTOP_PRELOAD_FORMAT,
} from "../apps/desktop/tsdown.config";
import { SERVER_INTERNAL_RUNTIME_PATTERN } from "../apps/server/tsdown.config";
import { describe, expect, it, vi } from "vitest";
import { desktopIdentity, desktopIdentityForPackage } from "@octant/host-runtime";
import {
  DESKTOP_PACKAGE_IDENTITY,
  DESKTOP_RUNTIME_PACKAGES,
  ELECTRON_VERSION,
  SYSTEM_PASSKEY_PACKAGES,
  DESKTOP_PACKAGE_TARGETS,
  PACKAGED_EXECUTABLE_FILES,
  PACKAGED_ARM64_FILES,
  PACKAGED_LINUX_EXECUTABLE_FILES,
  PACKAGED_LINUX_NATIVE_FILES,
  packagedLinuxExecutableFiles,
  packagedLinuxNativeFiles,
  FORBIDDEN_PACKAGED_FILES,
  FORBIDDEN_PACKAGED_EXECUTABLE_PATTERNS,
  FORBIDDEN_LINUX_HELPER_PATTERNS,
  MAX_DESKTOP_BOOTSTRAP_BYTES,
  PACKAGED_RUNTIME_IMPORTS,
  REQUIRED_PACKAGED_FILES,
  REQUIRED_STAGED_PACKAGED_FILES,
  REQUIRED_NIGHTLY_STAGED_PACKAGED_FILES,
  REQUIRED_WINDOWS_PTY_FILES,
  REQUIRED_DARWIN_HELPER_FILES,
  REQUIRED_DARWIN_MANAGED_TOOL_FILES,
  REQUIRED_DARWIN_TERMINAL_LAUNCHER_FILES,
  REQUIRED_CODE_WEB_ASSET_PATTERNS,
  APPIMAGE_RUNTIMES,
  APPIMAGE_TOOLS,
  APPIMAGE_TOOL_URL,
  APPIMAGE_TOOL_SHA256,
  buildPackagedApps,
  bundledLanguageServerPaths,
  createActivateAppleScript,
  createAppImageToolCommand,
  createLinuxAppRunScript,
  createLinuxDesktopEntry,
  createNativeRebuildOptions,
  createPackagerOptions,
  createQuitAppleScript,
  createServerRuntimeManifest,
  createDesktopRuntimeManifest,
  ensurePinnedAppImageFile,
  installNightlyCommand,
  installTerminalLauncher,
  nightlyCommandLauncherScript,
  linuxPackageDirectoryName,
  packagedBundlePath,
  packagedLinuxBundlePath,
  pruneUnusedNativePayloads,
  resolveDesktopPackageTarget,
  resolveLinuxNativeToolchain,
  resolveNodeExecutable,
  nativePayloadsToStrip,
  selectFinalBundlePaths,
  selectLinuxPackagePaths,
  validatePackagedRendererPolicy,
  stripNativeDebugMetadata,
  validatePackagedPayload,
  NIGHTLY_CLIENT_HARNESS_MARKER,
  resolveReleaseVersion,
  validateBundledInternalRuntime,
  validateSandboxedPreloads,
  validatePackagedRuntimeImports,
  validateCodeWebAssets,
  validateLinuxNativePayloadAllowlist,
  validateNativePayloadAllowlist,
  validateDarwinBundleIdentity,
  validateLinuxDesktopEntry,
  validateBundleIdentity,
  waitForChildExit,
  stageBundledLanguageServer,
  stageExternalRuntimePackages,
  stageLinuxAppDir,
  stageHostPayload,
  stampBundleBuildDate,
} from "./package-desktop";
import { createArchiveArgv } from "./sign-desktop";

const repositoryRoot = resolve(import.meta.dirname, "..");

describe("desktop packaging boundary", () => {
  it("requires the signed desktop entry marker and exact native status resource", () => {
    const identity = desktopIdentity("stable");
    const metadata = {
      CFBundleIdentifier: identity.bundleId,
      CFBundleName: identity.productName,
      CFBundleExecutable: identity.productName,
    };
    expect(() => validateDarwinBundleIdentity(metadata, identity)).toThrow(/entry policy/);
    expect(() =>
      validateNativePayloadAllowlist([
        "Octant.app/Contents/Resources/native/octant-desktop-peer-status.node",
        "Octant.app/Contents/Resources/native/octant-browser-text-input.node",
        "Octant.app/Contents/Resources/native/octant-window-glass.node",
      ]),
    ).not.toThrow();
  });

  it("stages native SDK dependencies once at their signed runtime location", async () => {
    const root = await mkdtemp(resolve(tmpdir(), "octant-package-dependencies-"));
    try {
      const app = resolve(root, "apps/desktop");
      const sdk = resolve(app, "node_modules/fixture-sdk");
      const native = resolve(sdk, "node_modules/fixture-native");
      await mkdir(native, { recursive: true });
      await writeFile(resolve(app, "package.json"), "{}");
      await writeFile(
        resolve(sdk, "package.json"),
        JSON.stringify({
          name: "fixture-sdk",
          version: "1.0.0",
          dependencies: { "fixture-native": "1.0.0" },
        }),
      );
      await writeFile(
        resolve(native, "package.json"),
        JSON.stringify({ name: "fixture-native", version: "1.0.0" }),
      );
      await writeFile(resolve(native, "binding.node"), "fixture payload");
      await stageExternalRuntimePackages(root, resolve(root, "stage"), ["fixture-sdk"], "desktop");
      expect(
        await readFile(
          resolve(root, "stage/apps/desktop/node_modules/fixture-native/binding.node"),
          "utf8",
        ),
      ).toBe("fixture payload");
      await expect(
        access(resolve(root, "stage/apps/desktop/node_modules/fixture-sdk/node_modules")),
      ).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
  it("requires Stable's signed host-only capability while keeping it out of Nightly", () => {
    const stable = desktopIdentity("stable");
    const metadata = {
      CFBundleIdentifier: stable.bundleId,
      CFBundleName: stable.productName,
      CFBundleExecutable: stable.productName,
      OctantDesktopEntryPolicy: "sealed-main-v1",
    };
    expect(() => validateDarwinBundleIdentity(metadata, stable)).toThrow(/host launch/);
    expect(() =>
      validateDarwinBundleIdentity(
        {
          ...metadata,
          OctantHostLaunchPolicy: "host-only-v1",
          CFBundleURLTypes: [{ CFBundleURLSchemes: ["octant"] }],
        },
        stable,
      ),
    ).not.toThrow();
    const nightly = createPackagerOptions(
      "/tmp/stage",
      "/tmp/output",
      "0.1.0-preview.20261104.1",
      undefined,
      desktopIdentity("nightly"),
    );
    expect(nightly.extendInfo).not.toHaveProperty("OctantHostLaunchPolicy");
  });
  it("defaults the Apple Silicon packager options, and can target Linux x64 AppImage packaging", () => {
    // The version is not cosmetic: the updater compares it against the feed,
    // and a build that cannot say which version it is cannot refuse a
    // downgrade.
    expect(createPackagerOptions("/tmp/octant-stage", "/tmp/octant-out", "0.1.0")).toEqual({
      appBundleId: "app.octant.desktop",
      appVersion: "0.1.0",
      arch: "arm64",
      asar: { unpack: expect.stringContaining("cua_driver_node_runtime.node") },
      ignore: /^\/apps\/server(?:\/|$)/,
      dir: "/tmp/octant-stage",
      electronVersion: ELECTRON_VERSION,
      extendInfo: {
        OctantDesktopEntryPolicy: "sealed-main-v1",
        OctantHostLaunchPolicy: "host-only-v1",
        LSMinimumSystemVersion: "15.0",
        NSMicrophoneUsageDescription:
          "Octant uses the microphone to dictate a message when you press the microphone button.",
      },
      icon: "/tmp/octant-stage/apps/desktop/resources/icon.icns",
      name: "Octant",
      out: "/tmp/octant-out",
      overwrite: true,
      platform: "darwin",
      prune: false,
      protocols: [{ name: "Octant Code links", schemes: ["octant"] }],
    });
    expect(
      createPackagerOptions(
        "/tmp/octant-stage",
        "/tmp/octant-out",
        "0.1.0",
        DESKTOP_PACKAGE_TARGETS["linux-x64"],
      ),
    ).toEqual({
      appBundleId: "app.octant.desktop",
      appVersion: "0.1.0",
      arch: "x64",
      asar: false,
      dir: "/tmp/octant-stage",
      electronVersion: ELECTRON_VERSION,
      icon: "/tmp/octant-stage/apps/desktop/resources/icon.png",
      name: "Octant",
      out: "/tmp/octant-out",
      overwrite: true,
      platform: "linux",
      prune: false,
      protocols: [{ name: "Octant Code links", schemes: ["octant"] }],
    });
  });

  it("declares macOS 15 as the minimum for both desktop apps and no other platform", () => {
    const stable = createPackagerOptions("/tmp/stage", "/tmp/out", "0.1.0");
    const nightly = createPackagerOptions(
      "/tmp/stage",
      "/tmp/out",
      "0.1.0-preview.20261104.1",
      undefined,
      desktopIdentity("nightly"),
    );
    expect(stable.extendInfo).toMatchObject({ LSMinimumSystemVersion: "15.0" });
    expect(nightly.extendInfo).toMatchObject({ LSMinimumSystemVersion: "15.0" });
    expect(
      createPackagerOptions(
        "/tmp/stage",
        "/tmp/out",
        "0.1.0",
        DESKTOP_PACKAGE_TARGETS["linux-x64"],
      ),
    ).not.toHaveProperty("extendInfo");
    expect(
      createPackagerOptions(
        "/tmp/stage",
        "/tmp/out",
        "0.1.0",
        DESKTOP_PACKAGE_TARGETS["win32-x64"],
      ),
    ).not.toHaveProperty("extendInfo");
  });

  it("seals both desktop entries while keeping each app's worker host tree physical", () => {
    const nightly = createPackagerOptions(
      "/tmp/stage",
      "/tmp/out",
      "0.1.0-preview.20261103.1",
      DESKTOP_PACKAGE_TARGETS["darwin-arm64"],
      desktopIdentity("nightly"),
    );
    expect(nightly.ignore).toEqual(/^\/apps\/server(?:\/|$)/);
    const stable = createPackagerOptions("/tmp/stage", "/tmp/out", "0.1.0");
    expect(stable.asar).toEqual(nightly.asar);
    expect(stable.ignore).toEqual(nightly.ignore);
    expect(
      packagedNativePath(
        "Contents/Resources/app/apps/server/node_modules/node-pty/build/Release/pty.node",
      ),
    ).toBe("Contents/Resources/app/apps/server/node_modules/node-pty/build/Release/pty.node");
  });

  it("unpacks only the desktop natives under hidden temporary directories", async () => {
    const root = await mkdtemp(resolve(tmpdir(), ".desktop-build-"));
    try {
      const stage = resolve(root, ".tmp", "stage");
      const archive = resolve(root, "app.asar");
      for (const path of desktopUnpackedFiles()) {
        await mkdir(dirname(resolve(stage, path)), { recursive: true });
        await writeFile(resolve(stage, path), path);
      }
      const packed = ["entry.js", "entry.mjs", "better_sqlite3.node"];
      for (const path of packed) await writeFile(resolve(stage, path), path);
      const { asar } = createPackagerOptions(stage, root, "0.1.0");
      if (typeof asar !== "object") throw new Error("Expected desktop archive options.");
      await createPackageWithOptions(stage, archive, asar);
      for (const path of desktopUnpackedFiles()) {
        expect(statFile(archive, path)).toHaveProperty("unpacked", true);
        expect(await readFile(resolve(`${archive}.unpacked`, path), "utf8")).toBe(path);
      }
      for (const path of packed) {
        expect(statFile(archive, path)).not.toHaveProperty("unpacked", true);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("resolves packaging targets from the host or an explicit override", () => {
    expect(resolveDesktopPackageTarget({}, { platform: "darwin", arch: "arm64" }).id).toBe(
      "darwin-arm64",
    );
    expect(resolveDesktopPackageTarget({}, { platform: "linux", arch: "x64" }).id).toBe(
      "linux-x64",
    );
    expect(resolveDesktopPackageTarget({}, { platform: "linux", arch: "arm64" }).id).toBe(
      "linux-arm64",
    );
    expect(resolveDesktopPackageTarget({}, { platform: "linux", arch: "aarch64" }).id).toBe(
      "linux-arm64",
    );
    expect(
      resolveDesktopPackageTarget(
        { OCTANT_PACKAGE_TARGET: "linux-arm64" },
        { platform: "linux", arch: "aarch64" },
      ).id,
    ).toBe("linux-arm64");
    expect(() =>
      resolveDesktopPackageTarget(
        { OCTANT_PACKAGE_TARGET: "linux-arm64" },
        { platform: "linux", arch: "x64" },
      ),
    ).toThrow(/matching host/);
    expect(
      resolveDesktopPackageTarget(
        { OCTANT_PACKAGE_TARGET: "linux-x64" },
        { platform: "linux", arch: "x64" },
      ).id,
    ).toBe("linux-x64");
    expect(() =>
      resolveDesktopPackageTarget(
        { OCTANT_PACKAGE_TARGET: "linux-x64" },
        { platform: "darwin", arch: "arm64" },
      ),
    ).toThrow(/matching host/);
    expect(() =>
      resolveDesktopPackageTarget(
        { OCTANT_PACKAGE_TARGET: "windows-x64" },
        { platform: "linux", arch: "x64" },
      ),
    ).toThrow(/OCTANT_PACKAGE_TARGET/);
  });

  it("admits native Windows QA packaging and refuses cross-host rebuilding", () => {
    const target = resolveDesktopPackageTarget({}, { platform: "win32", arch: "x64" });
    expect(target).toEqual({ id: "win32-x64", platform: "win32", arch: "x64" });
    expect(() =>
      resolveDesktopPackageTarget(
        { OCTANT_PACKAGE_TARGET: target.id },
        { platform: "linux", arch: "x64" },
      ),
    ).toThrow(/matching host/);
    expect(nativePayloadsToStrip(target.platform)).toEqual([]);
    expect(createPackagerOptions("/tmp/stage", "/tmp/out", "0.1.0", target)).toMatchObject({
      win32metadata: { CompanyName: "Ogard Labs AS" },
    });
  });

  it.each(["0.1.0-preview.20261108.1", "0.1.0-candidate.20261108.2"])(
    "keeps full runtime identity while supplying numeric Windows PE version metadata (%s)",
    async (version) => {
      const identity = desktopIdentity(version.includes("-preview.") ? "nightly" : "stable");
      const options = createPackagerOptions(
        "/tmp/stage",
        "/tmp/out",
        version,
        DESKTOP_PACKAGE_TARGETS["win32-x64"],
        identity,
      );
      expect(options.appVersion).toBe("0.1.0");
      const buildPath = await mkdtemp(resolve(tmpdir(), "octant-windows-manifest-"));
      try {
        const path = resolve(buildPath, "package.json");
        const manifest = createDesktopRuntimeManifest(version, identity);
        // Packager copies appVersion into the bundled manifest before afterInitialize.
        await writeFile(path, JSON.stringify({ ...manifest, version: options.appVersion }));
        for (const hook of options.afterInitialize ?? []) {
          await hook({
            buildPath,
            electronVersion: ELECTRON_VERSION,
            platform: "win32",
            arch: "x64",
          });
        }
        const packaged: unknown = JSON.parse(await readFile(path, "utf8"));
        expect(packaged).toEqual(manifest);
        expect(desktopIdentityForPackage(packaged)).toEqual(identity);
      } finally {
        await rm(buildPath, { recursive: true, force: true });
      }
    },
  );

  it("names the Keychain group in a Stable manifest only when the profile authorizes it", () => {
    const keychainGroup = "TEAMID1234.app.octant.desktop.webauthn";
    expect(createDesktopRuntimeManifest("0.1.0")).not.toHaveProperty("octantPasskeyKeychainGroup");
    expect(
      createDesktopRuntimeManifest("0.1.0", desktopIdentity("stable"), {
        keychainGroup,
        systemPasskeys: false,
      }),
    ).toMatchObject({
      octantDesktopFlavor: "stable",
      octantPasskeyKeychainGroup: keychainGroup,
    });
    expect(() =>
      createDesktopRuntimeManifest("0.1.0-preview.20261103.1", desktopIdentity("nightly"), {
        keychainGroup,
        systemPasskeys: false,
      }),
    ).toThrow(/Only Stable/);
  });

  it("says system passkeys are on in a Stable manifest only when the profile grants the entitlement", () => {
    const keychainGroup = "TEAMID1234.app.octant.desktop.webauthn";
    expect(createDesktopRuntimeManifest("0.1.0")).not.toHaveProperty("octantSystemPasskeys");
    expect(
      createDesktopRuntimeManifest("0.1.0", desktopIdentity("stable"), {
        keychainGroup,
        systemPasskeys: false,
      }),
    ).not.toHaveProperty("octantSystemPasskeys");
    expect(
      createDesktopRuntimeManifest("0.1.0", desktopIdentity("stable"), {
        keychainGroup,
        systemPasskeys: true,
      }),
    ).toMatchObject({ octantPasskeyKeychainGroup: keychainGroup, octantSystemPasskeys: true });
  });

  it("packages Nightly under its own bundle, executable and link scheme and stamps its flavor", () => {
    const identity = desktopIdentity("nightly");
    const version = "0.1.0-preview.20261103.1";
    expect(
      createPackagerOptions(
        "/tmp/stage",
        "/tmp/out",
        version,
        DESKTOP_PACKAGE_TARGETS["darwin-arm64"],
        identity,
      ),
    ).toMatchObject({
      appBundleId: "app.octant.desktop.nightly",
      icon: "/tmp/stage/apps/desktop/resources/icon-nightly.icns",
      name: "Octant Nightly",
      protocols: [{ name: "Octant Nightly Code links", schemes: ["octant-nightly"] }],
    });
    expect(createDesktopRuntimeManifest(version, identity)).toMatchObject({
      productName: "Octant Nightly",
      octantDesktopFlavor: "nightly",
    });
    expect(packagedBundlePath("apps/web/dist/index.html", identity)).toBe(
      "Octant Nightly.app/Contents/Resources/app/apps/web/dist/index.html",
    );
    expect(linuxPackageDirectoryName(DESKTOP_PACKAGE_TARGETS["linux-x64"], identity)).toBe(
      "Octant Nightly-linux-x64",
    );
    expect(createLinuxDesktopEntry(version, identity)).toContain("StartupWMClass=Octant Nightly");
    expect(createLinuxDesktopEntry(version, identity)).toContain(
      "MimeType=x-scheme-handler/octant-nightly;",
    );
    const helper = "Octant Nightly.app/Contents/Resources/native/octant-keychain-helper";
    expect(() => validateNativePayloadAllowlist([helper], identity)).not.toThrow();
    expect(() => validateNativePayloadAllowlist([helper])).toThrow();
    expect(() =>
      validateNativePayloadAllowlist(
        ["Octant Nightly.app/Contents/Resources/native/unknown-helper"],
        identity,
      ),
    ).toThrow();
    expect(() =>
      createPackagerOptions(
        "/tmp/stage",
        "/tmp/out",
        "0.1.0",
        DESKTOP_PACKAGE_TARGETS["darwin-arm64"],
        identity,
      ),
    ).toThrow();
  });

  it("uses only Octant product and bundle identity", () => {
    expect(DESKTOP_PACKAGE_IDENTITY).toEqual({
      bundleId: "app.octant.desktop",
      productName: "Octant",
      version: "0.1.0",
    });
  });

  it.each(["stable", "nightly"] as const)(
    "refuses swapped app identity when validating a %s bundle",
    (flavor) => {
      const expected = desktopIdentity(flavor);
      const other = desktopIdentity(flavor === "stable" ? "nightly" : "stable");
      const metadata = (identity: typeof expected) => ({
        CFBundleIdentifier: identity.bundleId,
        OctantDesktopEntryPolicy: "sealed-main-v1",
        ...(identity.flavor === "stable" ? { OctantHostLaunchPolicy: "host-only-v1" } : {}),
        CFBundleName: identity.productName,
        CFBundleExecutable: identity.productName,
        CFBundleURLTypes: [
          { CFBundleURLName: "Code links", CFBundleURLSchemes: [identity.scheme] },
        ],
      });
      expect(() => validateDarwinBundleIdentity(metadata(expected), expected)).not.toThrow();
      expect(() => validateDarwinBundleIdentity(metadata(other), expected)).toThrow();
      expect(() =>
        validateDarwinBundleIdentity({ ...metadata(expected), CFBundleURLTypes: [] }, expected),
      ).toThrow(`does not declare its ${expected.scheme}:// Code links`);
      expect(() =>
        validateDarwinBundleIdentity(
          {
            ...metadata(expected),
            CFBundleURLTypes: [{ CFBundleURLSchemes: [other.scheme] }],
          },
          expected,
        ),
      ).toThrow(/Code links/);
      expect(() =>
        validateLinuxDesktopEntry(createLinuxDesktopEntry("0.1.0", expected), expected),
      ).not.toThrow();
      expect(() =>
        validateLinuxDesktopEntry(createLinuxDesktopEntry("0.1.0", other), expected),
      ).toThrow();
    },
  );

  it.skipIf(process.platform !== "darwin")(
    "reads bundle identity through the native property-list parser",
    async () => {
      const root = await mkdtemp(resolve(tmpdir(), "octant-bundle-identity-"));
      try {
        await mkdir(resolve(root, "Contents"));
        await writeFile(
          resolve(root, "Contents/Info.plist"),
          '<?xml version="1.0"?><plist version="1.0"><dict><key>OctantDesktopEntryPolicy</key><string>sealed-main-v1</string><key>CFBundleIdentifier</key><string>app.octant.desktop.nightly</string><key>CFBundleName</key><string>Octant Nightly</string><key>CFBundleExecutable</key><string>Octant Nightly</string><key>CFBundleURLTypes</key><array><dict><key>CFBundleURLSchemes</key><array><string>octant-nightly</string></array></dict></array></dict></plist>',
        );
        await expect(
          validateBundleIdentity(root, desktopIdentity("nightly")),
        ).resolves.toBeUndefined();
        await expect(validateBundleIdentity(root, desktopIdentity("stable"))).rejects.toThrow();
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    },
  );

  it.skipIf(process.platform !== "darwin")(
    "dates the app bundle by its build, not by the Electron archive it was unpacked from, through the release zip",
    async () => {
      const root = await mkdtemp(resolve(tmpdir(), "octant-bundle-date-"));
      try {
        // Electron's darwin zip stores every entry, the .app directory included,
        // as 1980-01-01; packaging only writes below Contents/, so without a
        // stamp Finder shows that date for the installed app.
        const app = resolve(root, "Octant.app");
        await mkdir(resolve(app, "Contents/MacOS"), { recursive: true });
        await writeFile(resolve(app, "Contents/MacOS/Octant"), "");
        const electronArchiveDate = new Date("1980-01-01T00:00:00Z");
        for (const path of [resolve(app, "Contents/MacOS"), resolve(app, "Contents"), app])
          await utimes(path, electronArchiveDate, electronArchiveDate);
        const packagedAt = new Date("2026-11-24T13:18:53Z");

        await stampBundleBuildDate(app, packagedAt);

        const archivePath = resolve(root, "Octant.zip");
        const [command = "", ...args] = createArchiveArgv({ appPath: app, archivePath });
        execFileSync(command, args);
        const extracted = resolve(root, "extracted");
        execFileSync("/usr/bin/ditto", ["-x", "-k", archivePath, extracted]);
        const { mtime } = await stat(resolve(extracted, "Octant.app"));
        // A zip records local times to two seconds.
        expect(Math.abs(mtime.getTime() - packagedAt.getTime())).toBeLessThanOrEqual(2_000);
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    },
  );

  it("bundles internal Octant packages into both Electron runtimes", () => {
    for (const pattern of [DESKTOP_INTERNAL_RUNTIME_PATTERN, SERVER_INTERNAL_RUNTIME_PATTERN]) {
      expect(pattern.test("@octant/contracts")).toBe(true);
      expect(pattern.test("@octant/domain/code-follow-up-policy")).toBe(true);
      expect(pattern.test("effect")).toBe(false);
      expect(pattern.test("electron")).toBe(false);
    }
  });

  it("requires built desktop, server, web, and runtime dependency content", () => {
    expect({ filename: DESKTOP_PRELOAD_FILENAME, format: DESKTOP_PRELOAD_FORMAT }).toEqual({
      filename: "preload.cjs",
      format: "cjs",
    });
    expect(REQUIRED_STAGED_PACKAGED_FILES).toEqual([
      "apps/desktop/dist/entry.mjs",
      "apps/desktop/dist/main.mjs",
      "apps/desktop/dist/canvasPrototypeHost.mjs",
      "apps/desktop/dist/terminalLauncherRuntime.mjs",
      "apps/desktop/dist/managedOnePasswordHelper.mjs",
      "apps/desktop/dist/preload.cjs",
      "apps/desktop/dist/browserEditablePreload.cjs",
      "apps/desktop/dist/browserPasskeyBridgePreload.cjs",
      "apps/desktop/dist/browserFidoPromptPreload.cjs",
      "apps/desktop/dist/codeOperationApprovalViewPreload.cjs",
      "apps/desktop/dist/canvasPrototypePreload.cjs",
      "apps/desktop/dist/extensionBridgePreload.cjs",
      "apps/desktop/node_modules/@1password/sdk/package.json",
      "apps/desktop/node_modules/effect/package.json",
      "apps/desktop/node_modules/tldts/package.json",
      "apps/desktop/resources/icon.icns",
      "apps/desktop/resources/icon.png",
      "apps/desktop/resources/menuBarTemplate.png",
      "apps/desktop/resources/menuBarTemplate@2x.png",
      "apps/desktop/resources/whats-new.txt",
      "apps/server/dist/main.mjs",
      "apps/server/dist/server.mjs",
      "apps/server/dist/storeWorker.mjs",
      "apps/server/dist/managedOnePasswordHelper.mjs",
      "apps/server/dist/scriptedWorkflowWorker.mjs",
      "apps/server/dist/dbMaintenance.mjs",
      "apps/web/dist/index.html",
      "apps/web/dist/canvas-preview/canvas-preview.html",
      "apps/server/node_modules/@1password/sdk/package.json",
      "apps/server/node_modules/@anthropic-ai/claude-agent-sdk/package.json",
      "apps/server/node_modules/@anthropic-ai/claude-agent-sdk/sdk.mjs",
      "apps/server/node_modules/@opencode-ai/sdk/package.json",
      "apps/server/node_modules/better-sqlite3/package.json",
      "apps/server/node_modules/better-sqlite3/build/Release/better_sqlite3.node",
      "apps/server/node_modules/node-pty/package.json",
      "apps/server/node_modules/node-pty/build/Release/pty.node",
      "apps/server/node_modules/playwright-core/package.json",
      "apps/server/node_modules/playwright-core/browsers.json",
      "apps/server/node_modules/playwright-core/cli.js",
      "apps/server/node_modules/playwright-core/lib/coreBundle.js",
      "apps/server/node_modules/playwright-core/lib/utilsBundle.js",
      "apps/server/node_modules/playwright-core/lib/entry/oopBrowserDownload.js",
      "apps/server/node_modules/yaml/package.json",
      "apps/server/node_modules/@jsquash/webp/codec/dec/webp_dec.wasm",
      "apps/server/node_modules/pngjs/package.json",
      "apps/server/node_modules/jpeg-js/package.json",
    ]);
    expect(REQUIRED_NIGHTLY_STAGED_PACKAGED_FILES).toEqual(["apps/desktop/dist/nightlyClient.mjs"]);
    expect(DESKTOP_RUNTIME_PACKAGES).toEqual(["@1password/sdk", "effect", "tldts"]);
    expect(SYSTEM_PASSKEY_PACKAGES).toEqual(["electron-webauthn"]);
    expect(MAX_DESKTOP_BOOTSTRAP_BYTES).toBe(256 * 1_024);
    expect(REQUIRED_DARWIN_HELPER_FILES).toEqual([
      "Octant.app/Contents/Resources/native/octant-keychain-helper",
      "Octant.app/Contents/Resources/native/octant-code-file-helper",
      "Octant.app/Contents/Resources/native/octant-sandbox-scope",
      "Octant.app/Contents/Resources/native/octant-device-helper",
      "Octant.app/Contents/Resources/native/octant-speech-helper",
      "Octant.app/Contents/Resources/native/octant-fido-helper",
      "Octant.app/Contents/Resources/native/octant-desktop-peer-status.node",
      "Octant.app/Contents/Resources/native/octant-browser-text-input.node",
      "Octant.app/Contents/Resources/native/octant-window-glass.node",
      "Octant.app/Contents/Resources/native/cua-driver",
      "Octant.app/Contents/Resources/app/apps/desktop/node_modules/@trycua/cua-driver-darwin-arm64/libcua_driver_sdk.dylib",
      "Octant.app/Contents/Resources/app/apps/desktop/node_modules/@trycua/cua-driver-darwin-arm64/cua_driver_node_runtime.node",
      "Octant.app/Contents/Resources/app/apps/desktop/node_modules/objc-js/prebuilds/darwin-arm64/node.napi.armv8.node",
    ]);
    expect(REQUIRED_DARWIN_MANAGED_TOOL_FILES).toEqual([
      "Octant.app/Contents/Resources/managed-tools/serve-sim/package.json",
      "Octant.app/Contents/Resources/managed-tools/serve-sim/LICENSE",
      "Octant.app/Contents/Resources/managed-tools/serve-sim/dist/serve-sim.js",
      "Octant.app/Contents/Resources/managed-tools/serve-sim/dist/serve-sim-cli.js",
      "Octant.app/Contents/Resources/managed-tools/serve-avd/package.json",
      "Octant.app/Contents/Resources/managed-tools/serve-avd/LICENSE",
      "Octant.app/Contents/Resources/managed-tools/serve-avd/dist/serve-avd.js",
    ]);
    expect(REQUIRED_PACKAGED_FILES).toEqual([
      ...REQUIRED_STAGED_PACKAGED_FILES,
      "apps/server/node_modules/node-pty/build/Release/spawn-helper",
      ...REQUIRED_DARWIN_HELPER_FILES,
      ...REQUIRED_DARWIN_MANAGED_TOOL_FILES,
      ...REQUIRED_DARWIN_TERMINAL_LAUNCHER_FILES,
    ]);
    expect(REQUIRED_DARWIN_TERMINAL_LAUNCHER_FILES).toEqual([
      "Octant.app/Contents/Resources/terminal-launcher/octant",
      "Octant.app/Contents/Resources/terminal-launcher/octant.mjs",
    ]);
    expect(PACKAGED_EXECUTABLE_FILES).toContain("terminal-launcher/octant");
    expect(PACKAGED_EXECUTABLE_FILES).toContain("native/octant-keychain-helper");
    expect(PACKAGED_EXECUTABLE_FILES).toContain("native/octant-code-file-helper");
    expect(PACKAGED_EXECUTABLE_FILES).toContain("native/octant-device-helper");
    expect(PACKAGED_EXECUTABLE_FILES).toContain("native/octant-speech-helper");
    expect(PACKAGED_EXECUTABLE_FILES).toContain("native/octant-fido-helper");
    expect(PACKAGED_EXECUTABLE_FILES).toContain(
      "app/apps/server/node_modules/node-pty/build/Release/spawn-helper",
    );
    expect(PACKAGED_EXECUTABLE_FILES).toContain(
      "app/apps/server/node_modules/@typescript/typescript-darwin-arm64/lib/tsc",
    );
    expect(PACKAGED_LINUX_EXECUTABLE_FILES).toEqual([
      "app/apps/server/node_modules/@typescript/typescript-linux-x64/lib/tsc",
      "app/apps/server/dist/native/octant-sandbox-launch",
      "app/apps/server/dist/native/octant-mediation",
    ]);
    expect(PACKAGED_LINUX_NATIVE_FILES).toEqual([
      "app/apps/server/dist/native/octant-sandbox-launch",
      "app/apps/server/dist/native/octant-mediation",
      "native/octant-desktop-peer-linux.node",
      "app/apps/server/node_modules/node-pty/build/Release/pty.node",
      "app/apps/server/node_modules/better-sqlite3/build/Release/better_sqlite3.node",
      "app/apps/server/node_modules/@typescript/typescript-linux-x64/lib/tsc",
    ]);
    expect(packagedLinuxExecutableFiles(DESKTOP_PACKAGE_TARGETS["linux-arm64"])).toContain(
      "app/apps/server/node_modules/@typescript/typescript-linux-arm64/lib/tsc",
    );
    expect(packagedLinuxNativeFiles(DESKTOP_PACKAGE_TARGETS["linux-arm64"])).toContain(
      "app/apps/server/node_modules/@typescript/typescript-linux-arm64/lib/tsc",
    );
    expect(PACKAGED_ARM64_FILES).toEqual([
      "native/octant-desktop-peer-status.node",
      "native/octant-browser-text-input.node",
      "native/octant-window-glass.node",
      "native/octant-keychain-helper",
      "native/octant-code-file-helper",
      "native/octant-sandbox-scope",
      "native/octant-device-helper",
      "native/octant-speech-helper",
      "native/octant-fido-helper",
      "native/cua-driver",
      "app/apps/desktop/node_modules/@trycua/cua-driver-darwin-arm64/libcua_driver_sdk.dylib",
      "app/apps/desktop/node_modules/@trycua/cua-driver-darwin-arm64/cua_driver_node_runtime.node",
      "app/apps/desktop/node_modules/objc-js/prebuilds/darwin-arm64/node.napi.armv8.node",
      "app/apps/server/node_modules/node-pty/build/Release/pty.node",
      "app/apps/server/node_modules/node-pty/build/Release/spawn-helper",
      "app/apps/server/node_modules/@typescript/typescript-darwin-arm64/lib/tsc",
    ]);
    expect(FORBIDDEN_PACKAGED_FILES).toContain(
      "Octant.app/Contents/Resources/app/apps/desktop/dist/native/octant-keychain-helper",
    );
    expect(FORBIDDEN_PACKAGED_FILES).toContain(
      "Octant.app/Contents/Resources/app/apps/desktop/dist/native/octant-code-file-helper",
    );
    expect(FORBIDDEN_PACKAGED_FILES).toContain(
      "Octant.app/Contents/Resources/app/apps/desktop/dist/native/octant-sandbox-scope",
    );
    expect(FORBIDDEN_PACKAGED_FILES).toContain(
      "Octant.app/Contents/Resources/app/apps/desktop/dist/native/octant-device-helper",
    );
    expect(FORBIDDEN_PACKAGED_FILES).toContain(
      "Octant.app/Contents/Resources/app/apps/desktop/dist/native/octant-speech-helper",
    );
    expect(FORBIDDEN_PACKAGED_FILES).toContain(
      "Octant.app/Contents/Resources/app/apps/desktop/dist/native/octant-fido-helper",
    );
    expect(FORBIDDEN_LINUX_HELPER_PATTERNS).toHaveLength(9);
    expect(
      FORBIDDEN_LINUX_HELPER_PATTERNS.some((pattern) =>
        pattern.test("native/octant-browser-text-input.node"),
      ),
    ).toBe(true);
    expect(FORBIDDEN_PACKAGED_EXECUTABLE_PATTERNS).toEqual([
      /^apps\/server\/node_modules\/@anthropic-ai\/claude-agent-sdk-[^/]+\//,
      /^apps\/server\/node_modules\/@anthropic-ai\/claude-agent-sdk\/(?:vendor\/)?claude(?:\.exe)?$/,
    ]);
  });

  it("refuses Darwin helpers inside a Linux package tree", () => {
    const allowed = [
      "Octant-linux-x64/resources/app/apps/server/node_modules/better-sqlite3/build/Release/better_sqlite3.node",
      "Octant-linux-x64/resources/app/apps/server/node_modules/node-pty/build/Release/pty.node",
      "Octant-linux-x64/resources/native/octant-desktop-peer-linux.node",
    ];
    expect(() => validateLinuxNativePayloadAllowlist(allowed)).not.toThrow();
    expect(() =>
      validateLinuxNativePayloadAllowlist([
        ...allowed,
        "Octant-linux-x64/resources/app/apps/desktop/dist/native/octant-desktop-peer-linux.node",
      ]),
    ).toThrow(/unexpected native payload/);
    expect(() =>
      validateLinuxNativePayloadAllowlist([
        ...allowed,
        "Octant-linux-x64/resources/native/octant-keychain-helper",
      ]),
    ).toThrow(/Darwin-only helper/);
    expect(() =>
      validateLinuxNativePayloadAllowlist([
        ...allowed,
        "Octant-linux-x64/resources/app/unreviewed.node",
      ]),
    ).toThrow(/unexpected native payload/);
  });

  it("does not require the macOS-only node-pty spawn-helper on Linux payloads", () => {
    const linuxPayload = [
      ...REQUIRED_STAGED_PACKAGED_FILES.map((path) => ({ path, content: "Octant" })),
      ...bundledLanguageServerPaths(
        DESKTOP_PACKAGE_TARGETS["linux-x64"],
        "apps/server/node_modules",
      ).map((path) => ({ path })),
      ...bundledLanguageServerPaths(
        DESKTOP_PACKAGE_TARGETS["darwin-arm64"],
        "apps/server/node_modules",
      ).map((path) => ({ path })),
      { path: "apps/web/dist/assets/MonacoEditorPane-a.js", content: "Octant" },
      { path: "apps/web/dist/assets/editor.api-b.js", content: "Octant" },
      { path: "apps/web/dist/assets/editor.worker-c.js", content: "Octant" },
      { path: "apps/web/dist/assets/xtermRuntime-d.js", content: "Octant" },
      { path: "apps/web/dist/assets/xtermRuntime-e.css", content: "Octant" },
    ];
    expect(() =>
      validatePackagedPayload(linuxPayload, DESKTOP_PACKAGE_TARGETS["linux-x64"]),
    ).not.toThrow();
    expect(() => validatePackagedPayload(linuxPayload)).toThrow(/spawn-helper/);
  });

  it("refuses a Windows package missing its PTY backend or native language server", () => {
    const target = resolveDesktopPackageTarget({}, { platform: "win32", arch: "x64" });
    const paths = [
      ...REQUIRED_STAGED_PACKAGED_FILES,
      ...REQUIRED_WINDOWS_PTY_FILES,
      ...bundledLanguageServerPaths(target, "apps/server/node_modules"),
      "apps/web/dist/assets/MonacoEditorPane-a.js",
      "apps/web/dist/assets/editor.api-b.js",
      "apps/web/dist/assets/editor.worker-c.js",
      "apps/web/dist/assets/xtermRuntime-d.js",
      "apps/web/dist/assets/xtermRuntime-e.css",
    ];
    const payload = paths.map((path) => ({ path, content: "Octant" }));
    expect(() => validatePackagedPayload(payload, target)).not.toThrow();
    expect(() =>
      validatePackagedPayload(
        payload.filter((entry) => !entry.path.endsWith("/conpty.node")),
        target,
      ),
    ).toThrow(/conpty.node/);
    expect(() =>
      validatePackagedPayload(
        payload.filter((entry) => !entry.path.endsWith("/tsc.exe")),
        target,
      ),
    ).toThrow(/tsc.exe/);
  });

  it("refuses Stable icons as substitutes for the Nightly package assets", () => {
    const target = DESKTOP_PACKAGE_TARGETS["linux-x64"];
    const identity = desktopIdentity("nightly");
    const stable = [
      ...REQUIRED_STAGED_PACKAGED_FILES,
      ...REQUIRED_NIGHTLY_STAGED_PACKAGED_FILES,
      ...bundledLanguageServerPaths(target, "apps/server/node_modules"),
      "apps/web/dist/assets/MonacoEditorPane-a.js",
      "apps/web/dist/assets/editor.api-b.js",
      "apps/web/dist/assets/editor.worker-c.js",
      "apps/web/dist/assets/xtermRuntime-d.js",
      "apps/web/dist/assets/xtermRuntime-e.css",
    ].map((path) => ({ path }));
    expect(() => validatePackagedPayload(stable, target, identity)).toThrow("icon-nightly.icns");
    const nightly = stable.map(({ path }) => ({
      path: path.replace(/resources\/icon\.(png|icns)$/, "resources/icon-nightly.$1"),
    }));
    expect(() => validatePackagedPayload(nightly, target, identity)).not.toThrow();
    for (const extension of ["png", "icns"]) {
      const missing = `apps/desktop/resources/icon-nightly.${extension}`;
      expect(() =>
        validatePackagedPayload(
          nightly.filter(({ path }) => path !== missing),
          target,
          identity,
        ),
      ).toThrow(`missing ${missing}`);
    }
    // Nightly's client shows Code approvals in the same native view as Octant,
    // so its package carries that view's preload too.
    const approvalPreload = `apps/desktop/dist/${CODE_APPROVAL_PRELOAD_FILENAME}`;
    expect(() =>
      validatePackagedPayload(
        nightly.filter(({ path }) => path !== approvalPreload),
        target,
        identity,
      ),
    ).toThrow(`missing ${approvalPreload}`);
    expect(
      createPackagerOptions("/tmp/stage", "/tmp/out", "0.1.0-preview.20261104.1", target, identity)
        .icon,
    ).toBe("/tmp/stage/apps/desktop/resources/icon-nightly.png");
  });

  it("ships the Nightly client only in the flavor that can load it", () => {
    const target = DESKTOP_PACKAGE_TARGETS["linux-x64"];
    const runtime = { path: "apps/desktop/dist/nightlyClient.mjs", content: "Octant" };
    const stable = [
      ...REQUIRED_STAGED_PACKAGED_FILES.map((path) => ({ path, content: "Octant" })),
      ...bundledLanguageServerPaths(target, "apps/server/node_modules").map((path) => ({ path })),
      { path: "apps/web/dist/assets/MonacoEditorPane-a.js", content: "Octant" },
      { path: "apps/web/dist/assets/editor.api-b.js", content: "Octant" },
      { path: "apps/web/dist/assets/editor.worker-c.js", content: "Octant" },
      { path: "apps/web/dist/assets/xtermRuntime-d.js", content: "Octant" },
      { path: "apps/web/dist/assets/xtermRuntime-e.css", content: "Octant" },
    ];
    expect(() => validatePackagedPayload([...stable, runtime], target)).toThrow(
      "unexpected desktop runtime",
    );

    const nightly = stable.map((entry) => ({
      ...entry,
      path: entry.path.replace(/resources\/icon\.(png|icns)$/, "resources/icon-nightly.$1"),
    }));
    expect(() => validatePackagedPayload(nightly, target, desktopIdentity("nightly"))).toThrow(
      "missing apps/desktop/dist/nightlyClient.mjs",
    );
    expect(() =>
      validatePackagedPayload([...nightly, runtime], target, desktopIdentity("nightly")),
    ).not.toThrow();
  });

  it.each(["stable", "nightly"] as const)(
    "uses the %s icon for its Linux desktop launcher",
    async (flavor) => {
      const root = await mkdtemp(resolve(tmpdir(), "octant-icon-appdir-"));
      try {
        const packageDirectory = resolve(root, "package");
        const resources = resolve(packageDirectory, "resources/app/apps/desktop/resources");
        await mkdir(resources, { recursive: true });
        await writeFile(resolve(resources, "icon.png"), "Stable pixels");
        await writeFile(resolve(resources, "icon-nightly.png"), "Nightly pixels");
        const identity = desktopIdentity(flavor);
        const appDir = resolve(root, "appdir");
        await stageLinuxAppDir({
          packageDirectory,
          appDir,
          identity,
          version: "0.1.0-preview.20261104.1",
        });
        expect(await readFile(resolve(appDir, `${identity.scheme}.png`), "utf8")).toBe(
          flavor === "nightly" ? "Nightly pixels" : "Stable pixels",
        );
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    },
  );

  it("refuses a package without the target's language server, its standard library, or its license notice", () => {
    const linux = DESKTOP_PACKAGE_TARGETS["linux-x64"];
    const payload = [
      ...REQUIRED_STAGED_PACKAGED_FILES.map((path) => ({ path, content: "Octant" })),
      ...bundledLanguageServerPaths(linux, "apps/server/node_modules").map((path) => ({ path })),
      { path: "apps/web/dist/assets/MonacoEditorPane-a.js", content: "Octant" },
      { path: "apps/web/dist/assets/editor.api-b.js", content: "Octant" },
      { path: "apps/web/dist/assets/editor.worker-c.js", content: "Octant" },
      { path: "apps/web/dist/assets/xtermRuntime-d.js", content: "Octant" },
      { path: "apps/web/dist/assets/xtermRuntime-e.css", content: "Octant" },
    ];
    expect(() => validatePackagedPayload(payload, linux)).not.toThrow();
    const languageServer = "apps/server/node_modules/@typescript/typescript-linux-x64";
    for (const missing of ["lib/tsc", "lib/lib.es5.d.ts", "LICENSE", "NOTICE.txt"]) {
      const without = payload.filter((entry) => entry.path !== `${languageServer}/${missing}`);
      expect(() => validatePackagedPayload(without, linux), missing).toThrow(
        `Packaged payload is missing ${languageServer}/${missing}.`,
      );
    }
  });

  it("stages the pinned language server package with its executable bit, license, and notices", async () => {
    const root = await mkdtemp(resolve(tmpdir(), "octant-package-language-server-"));
    try {
      const native = resolve(root, "node_modules/@typescript/typescript-linux-x64");
      await mkdir(resolve(root, "apps/server"), { recursive: true });
      await mkdir(resolve(root, "node_modules/typescript"), { recursive: true });
      await mkdir(resolve(native, "lib"), { recursive: true });
      await writeFile(resolve(root, "apps/server/package.json"), "{}");
      await writeFile(
        resolve(root, "node_modules/typescript/package.json"),
        JSON.stringify({
          name: "typescript",
          version: "7.0.2",
          optionalDependencies: { "@typescript/typescript-linux-x64": "7.0.2" },
        }),
      );
      await writeFile(
        resolve(native, "package.json"),
        JSON.stringify({ name: "@typescript/typescript-linux-x64", version: "7.0.2" }),
      );
      await writeFile(resolve(native, "LICENSE"), "Apache-2.0");
      await writeFile(resolve(native, "NOTICE.txt"), "Third-party notices");
      await writeFile(resolve(native, "lib/lib.d.ts"), "/// <reference lib='es5' />");
      await writeFile(resolve(native, "lib/tsc"), "binary", { mode: 0o755 });

      await stageBundledLanguageServer({
        repositoryRoot: root,
        destinationNodeModules: resolve(root, "stage/apps/server/node_modules"),
        target: DESKTOP_PACKAGE_TARGETS["linux-x64"],
      });

      const staged = resolve(
        root,
        "stage/apps/server/node_modules/@typescript/typescript-linux-x64",
      );
      expect(await readFile(resolve(staged, "LICENSE"), "utf8")).toBe("Apache-2.0");
      expect(await readFile(resolve(staged, "NOTICE.txt"), "utf8")).toBe("Third-party notices");
      expect(await readFile(resolve(staged, "lib/lib.d.ts"), "utf8")).toContain("es5");
      expect((await stat(resolve(staged, "lib/tsc"))).mode & 0o111).not.toBe(0);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("refuses to stage a language server whose version is not the one typescript pins", async () => {
    // Node resolution walks up past the repository, so a checkout nested in
    // another (a worktree) can resolve a stale copy from the outer install.
    const root = await mkdtemp(resolve(tmpdir(), "octant-package-language-server-"));
    try {
      const native = resolve(root, "node_modules/@typescript/typescript-linux-x64");
      await mkdir(resolve(root, "apps/server"), { recursive: true });
      await mkdir(resolve(root, "node_modules/typescript"), { recursive: true });
      await mkdir(resolve(native, "lib"), { recursive: true });
      await writeFile(resolve(root, "apps/server/package.json"), "{}");
      await writeFile(
        resolve(root, "node_modules/typescript/package.json"),
        JSON.stringify({
          name: "typescript",
          version: "7.0.2",
          optionalDependencies: { "@typescript/typescript-linux-x64": "7.0.2" },
        }),
      );
      await writeFile(
        resolve(native, "package.json"),
        JSON.stringify({ name: "@typescript/typescript-linux-x64", version: "7.0.1" }),
      );
      await writeFile(resolve(native, "lib/tsc"), "binary", { mode: 0o755 });

      await expect(
        stageBundledLanguageServer({
          repositoryRoot: root,
          destinationNodeModules: resolve(root, "stage/apps/server/node_modules"),
          target: DESKTOP_PACKAGE_TARGETS["linux-x64"],
        }),
      ).rejects.toThrow(
        "The bundled language server @typescript/typescript-linux-x64 is 7.0.1, but typescript 7.0.2 pins 7.0.2.",
      );
      await expect(
        access(resolve(root, "stage/apps/server/node_modules/@typescript")),
      ).rejects.toThrow();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
  it("preserves Chromium sandboxing even when an unrelated user namespace probe would fail", async () => {
    const root = await mkdtemp(resolve(tmpdir(), "octant-linux-launch-"));
    try {
      await writeFile(resolve(root, "AppRun"), createLinuxAppRunScript("Octant"));
      await writeFile(resolve(root, "unshare"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
      await writeFile(resolve(root, "Octant"), '#!/bin/sh\nprintf "%s\\n" "$@"\n', { mode: 0o755 });
      const output = execFileSync("/bin/sh", [resolve(root, "AppRun"), "argument with spaces"], {
        env: { ...process.env, PATH: `${root}:${process.env.PATH}` },
        encoding: "utf8",
      });
      expect(output).toBe("argument with spaces\n");
      await writeFile(resolve(root, "Octant"), "#!/bin/sh\nexit 73\n", { mode: 0o755 });
      expect(() => execFileSync("/bin/sh", [resolve(root, "AppRun")])).toThrow(
        expect.objectContaining({ status: 73 }),
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("stages a Linux AppDir launcher, desktop entry, and pinned appimagetool URL", () => {
    expect(linuxPackageDirectoryName(DESKTOP_PACKAGE_TARGETS["linux-x64"])).toBe(
      "Octant-linux-x64",
    );
    expect(createLinuxDesktopEntry("0.1.0")).toContain("Name=Octant");
    expect(createLinuxDesktopEntry("0.1.0")).toContain("Icon=octant");
    const appRun = createLinuxAppRunScript("Octant");
    expect(appRun).toContain('exec "${HERE}/Octant" "$@"');
    expect(appRun).not.toContain("--no-sandbox");
    expect(appRun).not.toContain("unshare");
    expect(APPIMAGE_TOOL_URL).toBe(
      "https://github.com/AppImage/appimagetool/releases/download/1.9.1/appimagetool-x86_64.AppImage",
    );
    expect(APPIMAGE_TOOL_SHA256).toBe(
      "ed4ce84f0d9caff66f50bcca6ff6f35aae54ce8135408b3fa33abfc3cb384eb0",
    );
    expect(APPIMAGE_TOOLS.arm64).toEqual({
      fileName: "appimagetool-aarch64.AppImage",
      appImageArch: "aarch64",
      url: "https://github.com/AppImage/appimagetool/releases/download/1.9.1/appimagetool-aarch64.AppImage",
      sha256: "f0837e7448a0c1e4e650a93bb3e85802546e60654ef287576f46c71c126a9158",
    });
    expect(APPIMAGE_RUNTIMES.x64).toEqual({
      fileName: "runtime-x86_64-20251108",
      appImageArch: "x86_64",
      url: "https://github.com/AppImage/type2-runtime/releases/download/20251108/runtime-x86_64",
      sha256: "2fca8b443c92510f1483a883f60061ad09b46b978b2631c807cd873a47ec260d",
    });
    expect(APPIMAGE_RUNTIMES.arm64).toEqual({
      fileName: "runtime-aarch64-20251108",
      appImageArch: "aarch64",
      url: "https://github.com/AppImage/type2-runtime/releases/download/20251108/runtime-aarch64",
      sha256: "00cbdfcf917cc6c0ff6d3347d59e0ca1f7f45a6df1a428a0d6d8a78664d87444",
    });
    expect(
      createAppImageToolCommand({
        appImageTool: "/tools/appimagetool-x86_64.AppImage",
        runtimeFile: "/tools/runtime-x86_64-20251108",
        appDir: "/out/.appdir/Octant-linux-x64",
        appImagePath: "/out/Octant-0.1.0-linux-x64.AppImage",
      }),
    ).toEqual([
      "/tools/appimagetool-x86_64.AppImage",
      "--no-appstream",
      "--runtime-file",
      "/tools/runtime-x86_64-20251108",
      "/out/.appdir/Octant-linux-x64",
      "/out/Octant-0.1.0-linux-x64.AppImage",
    ]);
    expect(
      packagedLinuxBundlePath(
        "apps/server/dist/main.mjs",
        linuxPackageDirectoryName(DESKTOP_PACKAGE_TARGETS["linux-x64"]),
      ),
    ).toBe("Octant-linux-x64/resources/app/apps/server/dist/main.mjs");
    expect(
      selectLinuxPackagePaths(
        [
          "Octant-linux-x64/resources/app/apps/server/dist/main.mjs",
          ".desktop-stage/apps/server/dist/main.mjs",
        ],
        "Octant-linux-x64",
      ),
    ).toEqual(["Octant-linux-x64/resources/app/apps/server/dist/main.mjs"]);
  });

  it("verifies pinned AppImage tool and runtime digests before writing or reusing cached files", async () => {
    const toolsRoot = await mkdtemp(resolve(tmpdir(), "octant-pinned-appimage-"));
    try {
      const payload = Buffer.from("pinned-runtime-bytes");
      const sha256 = createHash("sha256").update(payload).digest("hex");
      const artifact = {
        fileName: "runtime-x86_64-test",
        appImageArch: "x86_64" as const,
        url: "https://example.invalid/runtime-x86_64",
        sha256,
      };
      let fetches = 0;
      const fetchOk = async () => {
        fetches += 1;
        return new Response(payload, { status: 200 });
      };

      const written = await ensurePinnedAppImageFile(toolsRoot, artifact, {
        executable: false,
        fetchImpl: fetchOk,
      });
      expect(fetches).toBe(1);
      expect(await readFile(written)).toEqual(payload);
      expect((await stat(written)).mode & 0o777).toBe(0o644);

      const executableTool = await ensurePinnedAppImageFile(
        toolsRoot,
        { ...artifact, fileName: "appimagetool-x86_64-test.AppImage" },
        {
          executable: true,
          fetchImpl: async () => new Response(payload, { status: 200 }),
        },
      );
      expect((await stat(executableTool)).mode & 0o777).toBe(0o755);

      // Reusing a matching cached file does not refetch.
      const cached = await ensurePinnedAppImageFile(toolsRoot, artifact, {
        executable: false,
        fetchImpl: fetchOk,
      });
      expect(cached).toBe(written);
      expect(fetches).toBe(1);

      // Tampering with the cached file fails closed and names the cached path.
      await writeFile(written, Buffer.from("tampered"));
      await expect(
        ensurePinnedAppImageFile(toolsRoot, artifact, {
          executable: false,
          fetchImpl: fetchOk,
        }),
      ).rejects.toThrow(written);

      // A mismatched download fails before writing to disk.
      const mismatchedPath = resolve(toolsRoot, "runtime-bad");
      await expect(
        ensurePinnedAppImageFile(
          toolsRoot,
          { ...artifact, fileName: "runtime-bad" },
          {
            executable: true,
            fetchImpl: async () => new Response(Buffer.from("wrong-bytes"), { status: 200 }),
          },
        ),
      ).rejects.toThrow(/SHA-256 mismatch/);
      await expect(stat(mismatchedPath)).rejects.toThrow();
    } finally {
      await rm(toolsRoot, { recursive: true, force: true });
    }
  });
  it("requires Monaco, workers, and Xterm assets in the packaged renderer", () => {
    expect(REQUIRED_CODE_WEB_ASSET_PATTERNS).toHaveLength(5);
    const paths = [
      "apps/web/dist/assets/MonacoEditorPane-a.js",
      "apps/web/dist/assets/editor.api-b.js",
      "apps/web/dist/assets/editor.worker-c.js",
      "apps/web/dist/assets/xtermRuntime-d.js",
      "apps/web/dist/assets/xtermRuntime-e.css",
    ];
    expect(() => validateCodeWebAssets(paths)).not.toThrow();
    expect(() => validateCodeWebAssets(paths.slice(1))).toThrow("Monaco editor pane");
  });

  it("rejects unexpected native payloads while allowing the exact helper, SQLite, and PTY set", () => {
    const allowed = [
      "Octant.app/Contents/Resources/native/octant-keychain-helper",
      "Octant.app/Contents/Resources/native/octant-code-file-helper",
      "Octant.app/Contents/Resources/native/octant-sandbox-scope",
      "Octant.app/Contents/Resources/native/octant-device-helper",
      "Octant.app/Contents/Resources/native/octant-speech-helper",
      "Octant.app/Contents/Resources/native/octant-fido-helper",
      "Octant.app/Contents/Resources/native/octant-desktop-peer-status.node",
      "Octant.app/Contents/Resources/native/octant-browser-text-input.node",
      "Octant.app/Contents/Resources/native/octant-window-glass.node",
      "Octant.app/Contents/Resources/app/apps/server/node_modules/better-sqlite3/build/Release/better_sqlite3.node",
      "Octant.app/Contents/Resources/app/apps/server/node_modules/node-pty/build/Release/pty.node",
      "Octant.app/Contents/Resources/app/apps/server/node_modules/node-pty/build/Release/spawn-helper",
    ];
    expect(() => validateNativePayloadAllowlist(allowed)).not.toThrow();
    expect(() =>
      validateNativePayloadAllowlist([
        ...allowed,
        "Octant.app/Contents/Resources/native/unreviewed-helper",
      ]),
    ).toThrow("unexpected native payload");
  });

  it("prunes dependency build metadata, prebuilds, and native test binaries after the Electron rebuild", async () => {
    const remove = vi.fn(async () => undefined);
    await pruneUnusedNativePayloads("/tmp/octant-stage", remove);
    expect(remove.mock.calls).toEqual([
      [
        "/tmp/octant-stage/apps/server/node_modules/better-sqlite3/bin",
        { recursive: true, force: true },
      ],
      [
        "/tmp/octant-stage/apps/server/node_modules/better-sqlite3/build/Release/test_extension.node",
        { recursive: true, force: true },
      ],
      [
        "/tmp/octant-stage/apps/server/node_modules/better-sqlite3/build/Release/.deps",
        { recursive: true, force: true },
      ],
      [
        "/tmp/octant-stage/apps/server/node_modules/better-sqlite3/build/Release/.forge-meta",
        { recursive: true, force: true },
      ],
      [
        "/tmp/octant-stage/apps/server/node_modules/better-sqlite3/build/Release/obj",
        { recursive: true, force: true },
      ],
      [
        "/tmp/octant-stage/apps/server/node_modules/better-sqlite3/build/Release/obj.target",
        { recursive: true, force: true },
      ],
      [
        "/tmp/octant-stage/apps/server/node_modules/better-sqlite3/build/Release/sqlite3.a",
        { recursive: true, force: true },
      ],
      [
        "/tmp/octant-stage/apps/server/node_modules/better-sqlite3/build/deps",
        { recursive: true, force: true },
      ],
      [
        "/tmp/octant-stage/apps/server/node_modules/better-sqlite3/build/obj.target",
        { recursive: true, force: true },
      ],
      [
        "/tmp/octant-stage/apps/server/node_modules/better-sqlite3/build/Makefile",
        { recursive: true, force: true },
      ],
      [
        "/tmp/octant-stage/apps/server/node_modules/better-sqlite3/build/better_sqlite3.target.mk",
        { recursive: true, force: true },
      ],
      [
        "/tmp/octant-stage/apps/server/node_modules/better-sqlite3/build/binding.Makefile",
        { recursive: true, force: true },
      ],
      [
        "/tmp/octant-stage/apps/server/node_modules/better-sqlite3/build/config.gypi",
        { recursive: true, force: true },
      ],
      [
        "/tmp/octant-stage/apps/server/node_modules/better-sqlite3/build/gyp-mac-tool",
        { recursive: true, force: true },
      ],
      [
        "/tmp/octant-stage/apps/server/node_modules/better-sqlite3/build/test_extension.target.mk",
        { recursive: true, force: true },
      ],
      ["/tmp/octant-stage/apps/server/node_modules/node-pty/bin", { recursive: true, force: true }],
      [
        "/tmp/octant-stage/apps/server/node_modules/node-pty/prebuilds",
        { recursive: true, force: true },
      ],
      [
        "/tmp/octant-stage/apps/server/node_modules/node-pty/build/Release/.forge-meta",
        { recursive: true, force: true },
      ],
      [
        "/tmp/octant-stage/apps/server/node_modules/node-pty/build/Release/.deps",
        { recursive: true, force: true },
      ],
      [
        "/tmp/octant-stage/apps/server/node_modules/node-pty/build/Release/node-addon-api",
        { recursive: true, force: true },
      ],
      [
        "/tmp/octant-stage/apps/server/node_modules/node-pty/build/Release/obj.target",
        { recursive: true, force: true },
      ],
      [
        "/tmp/octant-stage/apps/server/node_modules/node-pty/build/obj.target",
        { recursive: true, force: true },
      ],
      [
        "/tmp/octant-stage/apps/server/node_modules/node-pty/build/Makefile",
        { recursive: true, force: true },
      ],
      [
        "/tmp/octant-stage/apps/server/node_modules/node-pty/build/binding.Makefile",
        { recursive: true, force: true },
      ],
      [
        "/tmp/octant-stage/apps/server/node_modules/node-pty/build/config.gypi",
        { recursive: true, force: true },
      ],
      [
        "/tmp/octant-stage/apps/server/node_modules/node-pty/build/gyp-mac-tool",
        { recursive: true, force: true },
      ],
      [
        "/tmp/octant-stage/apps/server/node_modules/node-pty/build/pty.target.mk",
        { recursive: true, force: true },
      ],
      [
        "/tmp/octant-stage/apps/server/node_modules/node-pty/build/spawn-helper.target.mk",
        { recursive: true, force: true },
      ],
      [
        "/tmp/octant-stage/apps/desktop/node_modules/objc-js/prebuilds/darwin-x64",
        { recursive: true, force: true },
      ],
      ["/tmp/octant-stage/apps/desktop/node_modules/objc-js/src", { recursive: true, force: true }],
    ]);
  });

  it("applies final native allowlisting only to the shipped application bundle", () => {
    expect(
      selectFinalBundlePaths([
        ".desktop-stage/apps/server/node_modules/node-pty/build/Release/pty.node",
        "Octant.app/Contents/Resources/app/apps/server/node_modules/node-pty/build/Release/pty.node",
      ]),
    ).toEqual([
      "Octant.app/Contents/Resources/app/apps/server/node_modules/node-pty/build/Release/pty.node",
    ]);
  });

  it("strips checkout paths from the staged PTY native payloads", async () => {
    const strip = vi.fn(async () => undefined);
    await stripNativeDebugMetadata("/tmp/octant-stage", strip);

    expect(strip.mock.calls).toEqual([
      ["/tmp/octant-stage/apps/server/node_modules/node-pty/build/Release/pty.node"],
      ["/tmp/octant-stage/apps/server/node_modules/node-pty/build/Release/spawn-helper"],
    ]);
  });

  it("strips only pty.node on Linux where spawn-helper is not built", async () => {
    const strip = vi.fn(async () => undefined);
    await stripNativeDebugMetadata("/tmp/octant-stage", strip, nativePayloadsToStrip("linux"));
    expect(strip.mock.calls).toEqual([
      ["/tmp/octant-stage/apps/server/node_modules/node-pty/build/Release/pty.node"],
    ]);
  });

  it("rebuilds the applications before packaging so a stale dist cannot ship", async () => {
    const invocations: { argv: ReadonlyArray<string>; cwd: string }[] = [];
    await buildPackagedApps(repositoryRoot, async (argv, options) => {
      invocations.push({ argv, cwd: options.cwd });
    });
    expect(invocations).toEqual([
      {
        argv: [process.execPath, "run", "build", "--log-order=stream", "--output-logs=full"],
        cwd: repositoryRoot,
      },
    ]);
  });

  it("builds every native helper concurrently after the desktop JavaScript bundle", async () => {
    const desktopPackage = JSON.parse(
      await readFile(resolve(repositoryRoot, "apps/desktop/package.json"), "utf8"),
    ) as { readonly scripts: { readonly build: string; readonly "build:steps": string } };
    const darwinHelpersSource = await readFile(
      resolve(repositoryRoot, "scripts/build-darwin-helpers.ts"),
      "utf8",
    );

    expect(desktopPackage.scripts.build).toBe(
      "bun ../../scripts/run-verification.ts run build:steps",
    );
    expect(desktopPackage.scripts["build:steps"]).toBe(
      "tsdown && bun ../../scripts/build-darwin-helpers.ts",
    );
    expect(darwinHelpersSource).toContain("Promise.allSettled");
    for (const helperCall of [
      "buildKeychainHelper()",
      "buildCodeFileHelper()",
      "buildSandboxScope()",
      "buildDeviceHelper()",
      "buildSpeechHelper()",
      "buildFidoHelper()",
    ]) {
      expect(darwinHelpersSource).toContain(helperCall);
    }
  });

  it("pins the JavaScript SDK runtime without selecting its bundled executable", () => {
    expect(createServerRuntimeManifest().dependencies).toMatchObject({
      "@anthropic-ai/claude-agent-sdk": "0.3.358",
      "playwright-core": "1.66.1",
    });
    expect(PACKAGED_RUNTIME_IMPORTS).toEqual([
      "@1password/sdk",
      "@anthropic-ai/claude-agent-sdk",
      "@opencode-ai/sdk",
      "better-sqlite3",
      "node-pty",
      "playwright-core",
      "yaml",
      "@jsquash/webp",
      "pngjs",
      "jpeg-js",
      "omggif",
    ]);
    expect(() =>
      validatePackagedPayload([
        ...REQUIRED_PACKAGED_FILES.filter(
          (path) => !path.startsWith("Octant.app/") && !path.includes("native/octant-"),
        ).map((path) => ({ path, content: "Octant" })),
        ...bundledLanguageServerPaths(
          DESKTOP_PACKAGE_TARGETS["darwin-arm64"],
          "apps/server/node_modules",
        ).map((path) => ({ path })),
        {
          path: "apps/server/node_modules/@anthropic-ai/claude-agent-sdk-darwin-arm64/claude",
        },
      ]),
    ).toThrow("SDK-bundled Claude executable");
  });

  it("does not stage internal packages behind synthetic export maps", () => {
    expect(Object.keys(createServerRuntimeManifest().dependencies)).not.toContain(
      "@octant/plugin-host",
    );
    expect(PACKAGED_RUNTIME_IMPORTS.some((name) => name.startsWith("@octant/"))).toBe(false);
    expect(REQUIRED_PACKAGED_FILES.some((path) => path.includes("node_modules/@octant/"))).toBe(
      false,
    );
  });

  it("resolves a Node executable for the packaged-import probe without assuming /usr/bin/node", () => {
    expect(
      resolveNodeExecutable(
        () => null,
        {},
        (path) => path === "/exec-daemon/node",
        "/not-node",
      ),
    ).toBe("/exec-daemon/node");
    expect(
      resolveNodeExecutable(
        () => "/custom/node",
        {},
        () => false,
        "/not-node",
      ),
    ).toBe("/custom/node");
    expect(
      resolveNodeExecutable(
        () => null,
        { OCTANT_NODE_BINARY: "/opt/node" },
        () => false,
        "/not-node",
      ),
    ).toBe("/opt/node");
    expect(
      resolveNodeExecutable(
        () => null,
        {},
        (path) => path === "/Users/runner/hostedtoolcache/node/24.0.0/x64/bin/node",
        "/Users/runner/hostedtoolcache/node/24.0.0/x64/bin/node",
      ),
    ).toBe("/Users/runner/hostedtoolcache/node/24.0.0/x64/bin/node");
    expect(
      resolveNodeExecutable(
        () => null,
        {},
        (path) => path === "/usr/local/bin/node",
        "/home/ubuntu/.bun/bin/bun",
      ),
    ).toBe("/usr/local/bin/node");
  });

  it("resolves the pinned Agent SDK JavaScript with Node rather than Bun", async () => {
    await expect(
      validatePackagedRuntimeImports(repositoryRoot, ["@anthropic-ai/claude-agent-sdk"]),
    ).resolves.toBeUndefined();
  });

  it("maps staged payload and native resource requirements to bundle-root paths", () => {
    expect(packagedBundlePath("apps/server/dist/main.mjs")).toBe(
      "Octant.app/Contents/Resources/app/apps/server/dist/main.mjs",
    );
    expect(packagedBundlePath("Octant.app/Contents/Resources/native/octant-keychain-helper")).toBe(
      "Octant.app/Contents/Resources/native/octant-keychain-helper",
    );
  });

  it("packages and rebuilds against the exact Electron the desktop manifest pins", async () => {
    const manifest: unknown = JSON.parse(
      await readFile(new URL("../apps/desktop/package.json", import.meta.url), "utf8"),
    );
    expect(manifest).toMatchObject({ devDependencies: { electron: ELECTRON_VERSION } });
    expect(ELECTRON_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it("rebuilds the staged SQLite and PTY native modules for the selected Electron arch", () => {
    expect(createNativeRebuildOptions("/tmp/octant-stage")).toEqual({
      arch: "arm64",
      buildPath: "/tmp/octant-stage/apps/server",
      electronVersion: ELECTRON_VERSION,
      force: true,
      onlyModules: ["better-sqlite3", "node-pty"],
    });
    expect(
      createNativeRebuildOptions("/tmp/octant-stage", DESKTOP_PACKAGE_TARGETS["linux-x64"]),
    ).toEqual({
      arch: "x64",
      buildPath: "/tmp/octant-stage/apps/server",
      electronVersion: ELECTRON_VERSION,
      force: true,
      onlyModules: ["better-sqlite3", "node-pty"],
    });
  });

  it("rebuilds Linux native modules with clang before GCC, honoring explicit CC/CXX", () => {
    const clangAndOldGcc = (command: string) =>
      command === "gcc" || command === "g++" || command.startsWith("clang")
        ? `/usr/bin/${command}`
        : null;
    const majors = new Map([
      ["clang++-15", 15],
      ["clang++", 12],
      ["g++", 12],
    ]);
    const major = (command: string) => majors.get(command);

    expect(resolveLinuxNativeToolchain({}, clangAndOldGcc, major)).toEqual({
      CC: "clang-15",
      CXX: "clang++-15",
    });
    expect(
      resolveLinuxNativeToolchain({ CC: "gcc-12", CXX: "g++-12" }, clangAndOldGcc, major),
    ).toEqual({ CC: "gcc-12", CXX: "g++-12" });
  });

  it("falls back to GCC 13+ for Linux native rebuilds when clang is absent", () => {
    const gccOnly = (command: string) =>
      command === "gcc-13" || command === "g++-13" || command === "gcc" || command === "g++"
        ? `/usr/bin/${command}`
        : null;
    const majors = new Map([
      ["g++-13", 13],
      ["g++", 11],
    ]);
    const major = (command: string) => majors.get(command);

    expect(resolveLinuxNativeToolchain({}, gccOnly, major)).toEqual({
      CC: "gcc-13",
      CXX: "g++-13",
    });
  });

  it("refuses to rebuild Linux native modules when no toolchain meets the V8 floor", () => {
    const oldCompilersOnly = (command: string) =>
      command === "gcc" || command === "g++" || command === "clang" || command === "clang++"
        ? `/usr/bin/${command}`
        : null;
    const majors = new Map([
      ["g++", 12],
      ["clang++", 12],
    ]);
    const major = (command: string) => majors.get(command);

    expect(() => resolveLinuxNativeToolchain({}, oldCompilersOnly, major)).toThrow(
      /clang or GCC 13\+/,
    );
  });

  it("pins node-pty only in the server runtime", async () => {
    const [rootPackage, serverPackage, desktopPackage, webPackage] = await Promise.all([
      readFile(resolve(repositoryRoot, "package.json"), "utf8"),
      readFile(resolve(repositoryRoot, "apps/server/package.json"), "utf8"),
      readFile(resolve(repositoryRoot, "apps/desktop/package.json"), "utf8"),
      readFile(resolve(repositoryRoot, "apps/web/package.json"), "utf8"),
    ]);
    const root = JSON.parse(rootPackage) as { workspaces: { catalog: Record<string, string> } };
    const server = JSON.parse(serverPackage) as { dependencies: Record<string, string> };

    expect(root.workspaces.catalog["node-pty"]).toBe("1.1.0");
    expect(server.dependencies["node-pty"]).toBe("catalog:");
    expect(desktopPackage).not.toContain('"node-pty"');
    expect(webPackage).not.toContain('"node-pty"');
    expect(createServerRuntimeManifest().dependencies["node-pty"]).toBe("1.1.0");
  });

  it("keeps every server runtime manifest dependency version in sync with the root catalog", async () => {
    const rootPackage = JSON.parse(
      await readFile(resolve(repositoryRoot, "package.json"), "utf8"),
    ) as { readonly workspaces: { readonly catalog: Readonly<Record<string, string>> } };
    const manifestDependencies = createServerRuntimeManifest().dependencies;
    for (const [name, version] of Object.entries(manifestDependencies)) {
      expect(version).toBe(rootPackage.workspaces.catalog[name]);
    }
    expect(manifestDependencies["better-sqlite3"]).toBe(
      rootPackage.workspaces.catalog["better-sqlite3"],
    );
  });

  it("rejects unresolved internal imports before packaging", () => {
    expect(() =>
      validateBundledInternalRuntime([
        {
          path: "apps/server/dist/main.mjs",
          content:
            'import { CodeFollowUpPolicyRejected } from "@octant/domain/code-follow-up-policy";',
        },
      ]),
    ).toThrow("unresolved internal runtime import");

    expect(() =>
      validateBundledInternalRuntime([
        {
          path: "apps/desktop/dist/preload.cjs",
          content: 'const contracts = require("@octant/contracts");',
        },
      ]),
    ).toThrow("unresolved internal runtime import");

    expect(() =>
      validateBundledInternalRuntime([
        { path: "apps/server/dist/main.mjs", content: 'import "effect";' },
        { path: "apps/desktop/dist/main.mjs", content: 'import "electron";' },
      ]),
    ).not.toThrow();
  });

  it("refuses a sandboxed preload that loads anything but electron", () => {
    // A sandboxed preload can require only electron; an external `effect`
    // import left the window without its bridge, so it never signed in.
    for (const filename of [
      DESKTOP_PRELOAD_FILENAME,
      CODE_APPROVAL_PRELOAD_FILENAME,
      CANVAS_PROTOTYPE_PRELOAD_FILENAME,
      EXTENSION_BRIDGE_PRELOAD_FILENAME,
    ]) {
      expect(() =>
        validateSandboxedPreloads([
          {
            path: `apps/desktop/dist/${filename}`,
            content: 'const electron = require("electron");\nlet effect = require("effect");',
          },
        ]),
      ).toThrow(`Sandboxed preload apps/desktop/dist/${filename} loads effect`);
    }

    expect(() =>
      validateSandboxedPreloads([
        {
          path: `apps/desktop/dist/${DESKTOP_PRELOAD_FILENAME}`,
          content: 'let electron = require("electron");',
        },
        { path: "apps/desktop/dist/main.mjs", content: 'const effect = require("effect");' },
      ]),
    ).not.toThrow();
  });

  it("rejects missing runtime content, secrets, source maps, and forbidden identity", () => {
    const required = [
      ...REQUIRED_STAGED_PACKAGED_FILES,
      "apps/server/node_modules/node-pty/build/Release/spawn-helper",
      ...bundledLanguageServerPaths(
        DESKTOP_PACKAGE_TARGETS["darwin-arm64"],
        "apps/server/node_modules",
      ),
    ].map((path) => ({ path, content: "Octant" }));
    expect(() => validatePackagedPayload(required.slice(1))).toThrow(
      "missing apps/desktop/dist/entry.mjs",
    );
    expect(() =>
      validatePackagedPayload(
        required.map((entry) =>
          entry.path === "apps/desktop/dist/entry.mjs"
            ? { ...entry, content: "x".repeat(MAX_DESKTOP_BOOTSTRAP_BYTES + 1) }
            : entry,
        ),
      ),
    ).toThrow(`launch bootstrap exceeds ${MAX_DESKTOP_BOOTSTRAP_BYTES} bytes`);
    expect(() =>
      validatePackagedPayload([...required, { path: ".env", content: "TOKEN=secret" }]),
    ).toThrow("forbidden packaged path .env");
    expect(() =>
      validatePackagedPayload([...required, { path: "apps/web/dist/app.js.map", content: "{}" }]),
    ).toThrow("forbidden packaged path apps/web/dist/app.js.map");
    expect(() =>
      validatePackagedPayload([
        ...required,
        { path: "apps/web/dist/app.js", content: "Syn" + "ara" },
      ]),
    ).toThrow("forbidden product identity");
    expect(() =>
      validatePackagedPayload([
        ...required,
        { path: "apps/desktop/dist/nightly-client-harness-nightly.mjs", content: "" },
      ]),
    ).toThrow("Nightly client smoke harness");
    expect(() =>
      validatePackagedPayload([
        ...required,
        {
          path: "apps/desktop/dist/main.mjs",
          content: `const m = "${NIGHTLY_CLIENT_HARNESS_MARKER}";`,
        },
      ]),
    ).toThrow("Nightly client smoke harness in apps/desktop/dist/main.mjs");
    expect(() =>
      validatePackagedPayload([
        ...required,
        { path: "apps/web/dist/app.js", content: "OpenOr" + "bit" },
      ]),
    ).toThrow("forbidden product identity");
  });

  it("finds its marker in every Nightly client smoke harness entry, so packaging refuses them", async () => {
    for (const entry of ["nightly-client-harness-nightly.ts", "nightly-client-harness-stable.ts"]) {
      const source = await readFile(resolve(import.meta.dirname, entry), "utf8");
      expect(source).toContain(`"${NIGHTLY_CLIENT_HARNESS_MARKER}"`);
    }
  });

  it("keeps output ignored and packages without third-party release tooling", async () => {
    const [gitignore, rootPackage, desktopPackage] = await Promise.all([
      readFile(resolve(repositoryRoot, ".gitignore"), "utf8"),
      readFile(resolve(repositoryRoot, "package.json"), "utf8"),
      readFile(resolve(repositoryRoot, "apps/desktop/package.json"), "utf8"),
    ]);

    expect(gitignore.split("\n")).toContain("out/");
    // Signing, notarizing, and feed signing are this repository's own scripts,
    // whose ordering and refusals are tested here. A packaging framework that
    // owned any of those steps would move the decisions somewhere these tests
    // cannot see, which is the thing to keep out — not the words.
    const serializedConfiguration = `${rootPackage}\n${desktopPackage}`.toLowerCase();
    expect(serializedConfiguration).not.toMatch(
      /electron-builder|electron-updater|@electron\/osx-sign|@electron\/notarize/,
    );
  });

  it("reports the packaged release version through the Electron runtime manifest", () => {
    expect(createDesktopRuntimeManifest("0.1.0").version).toBe("0.1.0");
    expect(
      createDesktopRuntimeManifest("0.1.0-preview.20260915.1", desktopIdentity("nightly")).version,
    ).toBe("0.1.0-preview.20260915.1");
    expect(createDesktopRuntimeManifest("0.1.0-candidate.20261105.3")).toMatchObject({
      version: "0.1.0-candidate.20261105.3",
      productName: "Octant",
      octantDesktopFlavor: "stable",
    });
  });

  it("refuses a Nightly package on an Octant ring and an Octant package on the Nightly ring", () => {
    expect(() =>
      createDesktopRuntimeManifest("0.1.0-candidate.20261105.3", desktopIdentity("nightly")),
    ).toThrow(/require Octant/);
    expect(() => createDesktopRuntimeManifest("0.1.0", desktopIdentity("nightly"))).toThrow(
      /require Octant/,
    );
    expect(() => createDesktopRuntimeManifest("0.1.0-preview.20261105.3")).toThrow(
      /preview versions require Octant Nightly/,
    );
  });

  it("refuses a release version that is not the one this repository declares", () => {
    // A build free to name any version can publish 9.0.0 from a branch, and
    // every install that saw it would then refuse the real release as older.
    expect(resolveReleaseVersion({}, "0.2.0")).toBe("0.2.0");
    expect(
      resolveReleaseVersion({ OCTANT_RELEASE_VERSION: "0.2.0-preview.20260828.4" }, "0.2.0"),
    ).toBe("0.2.0-preview.20260828.4");
    expect(() => resolveReleaseVersion({ OCTANT_RELEASE_VERSION: "9.0.0" }, "0.2.0")).toThrow(
      /declares 0\.2\.0/,
    );
    expect(() =>
      resolveReleaseVersion({ OCTANT_RELEASE_VERSION: "not-a-version" }, "0.2.0"),
    ).toThrow(/MAJOR\.MINOR\.PATCH/);
  });

  it("observes a child that exits while its exit listener is being installed", async () => {
    let exitCodeReads = 0;
    const child = {
      get exitCode() {
        exitCodeReads += 1;
        return exitCodeReads === 1 ? null : 0;
      },
      signalCode: null,
      once: () => undefined,
      off: () => undefined,
    };

    await expect(waitForChildExit(child, 10)).resolves.toBeUndefined();
  });

  it("targets the exact directly launched app bundle for graceful quit", () => {
    expect(createActivateAppleScript('/tmp/Octant "Preview".app')).toBe(
      'tell application "/tmp/Octant \\"Preview\\".app" to activate',
    );
    expect(createQuitAppleScript('/tmp/Octant "Preview".app')).toBe(
      'tell application "/tmp/Octant \\"Preview\\".app" to quit',
    );
  });
  it("refuses to ship a renderer whose built policy lost a directive", () => {
    const meta = (content: string) =>
      `<meta http-equiv="Content-Security-Policy" content="${content}" />`;
    const complete = "default-src 'self'; base-uri 'none'; object-src 'none'; script-src 'self'";

    expect(() => validatePackagedRendererPolicy(meta(complete))).not.toThrow();
    // The build is what can drop it: the source file keeps the directive while
    // the document that ships is the one the renderer actually loads.
    expect(() =>
      validatePackagedRendererPolicy(meta(complete.replace("; script-src 'self'", ""))),
    ).toThrow(/script-src/);
    expect(() => validatePackagedRendererPolicy("<html></html>")).toThrow(
      /no Content-Security-Policy/,
    );
  });

  it("refuses a script-src that keeps 'self' but also allows another source", () => {
    const meta = (content: string) =>
      `<meta http-equiv="Content-Security-Policy" content="${content}" />`;
    // A substring check on "script-src 'self'" is fooled by this: the required
    // text is present, but the extra source defeats the policy it is meant to
    // enforce.
    const weakened =
      "default-src 'self'; base-uri 'none'; object-src 'none'; script-src 'self' 'unsafe-inline'";

    expect(() => validatePackagedRendererPolicy(meta(weakened))).toThrow(/script-src/);
  });

  it("refuses an object-src that keeps 'none' but also allows a remote host", () => {
    const meta = (content: string) =>
      `<meta http-equiv="Content-Security-Policy" content="${content}" />`;
    const weakened =
      "default-src 'self'; base-uri 'none'; object-src 'none' https://example.invalid; script-src 'self'";

    expect(() => validatePackagedRendererPolicy(meta(weakened))).toThrow(/object-src/);
  });

  it("refuses a policy that declares the same directive twice, since a browser only honours the first", () => {
    const meta = (content: string) =>
      `<meta http-equiv="Content-Security-Policy" content="${content}" />`;
    // A reviewer scanning the end of the string sees the strict copy, but the
    // browser applies the weak one that came first and silently drops this
    // duplicate.
    const duplicated =
      "default-src 'self'; base-uri 'none'; object-src 'none'; script-src 'self' 'unsafe-inline'; script-src 'self'";

    expect(() => validatePackagedRendererPolicy(meta(duplicated))).toThrow(/script-src/);
  });

  it("refuses a script-src-elem that is weaker than script-src", () => {
    const meta = (content: string) =>
      `<meta http-equiv="Content-Security-Policy" content="${content}" />`;
    // script-src-elem overrides script-src for element-sourced scripts when
    // present, so a strict script-src does not protect against a weaker
    // script-src-elem shipping alongside it.
    const weakened =
      "default-src 'self'; base-uri 'none'; object-src 'none'; script-src 'self'; script-src-elem 'self' 'unsafe-inline'";

    expect(() => validatePackagedRendererPolicy(meta(weakened))).toThrow(/script-src-elem/);
  });

  it("refuses a script-src-attr that is weaker than script-src", () => {
    const meta = (content: string) =>
      `<meta http-equiv="Content-Security-Policy" content="${content}" />`;
    const weakened =
      "default-src 'self'; base-uri 'none'; object-src 'none'; script-src 'self'; script-src-attr 'unsafe-inline'";

    expect(() => validatePackagedRendererPolicy(meta(weakened))).toThrow(/script-src-attr/);
  });

  it("accepts the real shipped renderer policy, including directives it does not require", async () => {
    // This is the policy apps/web actually ships (apps/web/index.html), not a
    // synthetic fixture: it proves the exact-match rule does not start
    // refusing a correct build just because it carries directives, like
    // connect-src, that this function does not require.
    const source = await readFile(resolve(repositoryRoot, "apps/web/index.html"), "utf8");

    expect(() => validatePackagedRendererPolicy(source)).not.toThrow();
    expect(source).not.toMatch(/frame-ancestors/);
    expect(source).not.toMatch(/\[::1]/);
  });
});

describe("the terminal launcher the desktop app ships", () => {
  it.each(["Octant", "Octant Nightly"])(
    "runs the bundled terminal command with %s's own runtime from a moved app",
    async (productName) => {
      const root = await mkdtemp(resolve(tmpdir(), "octant-terminal-launcher-"));
      try {
        const repository = resolve(root, "repository");
        await mkdir(resolve(repository, "apps/desktop/dist"), { recursive: true });
        await writeFile(resolve(repository, "apps/desktop/dist/entry.mjs"), "// bundle\n");
        await mkdir(resolve(repository, "packages/cli/dist"), { recursive: true });
        await writeFile(
          resolve(repository, "packages/cli/dist/terminalLauncherMain.mjs"),
          "// scoped terminal bundle\n",
        );
        // An app moved to a path with a space, as a person's Applications folder can be.
        const contents = resolve(root, `Moved Apps/${productName}.app/Contents`);
        const launcher = resolve(contents, "Resources/terminal-launcher");
        await installTerminalLauncher(
          repository,
          launcher,
          desktopIdentity(productName === "Octant" ? "stable" : "nightly"),
        );
        const runtime =
          productName === "Octant"
            ? resolve(contents, "Frameworks/Octant Runtime.app/Contents/MacOS/Octant Runtime")
            : resolve(contents, `MacOS/${productName}`);
        await mkdir(dirname(runtime), { recursive: true });
        // Stands in for the app's executable: reports how it was started.
        await writeFile(
          runtime,
          '#!/bin/sh\nprintf "%s\\n" "node-mode=$ELECTRON_RUN_AS_NODE" "$@"\n',
          { mode: 0o755 },
        );

        expect((await readdir(launcher)).sort()).toEqual(
          productName === "Octant" ? ["octant", "octant.mjs"] : ["octant"],
        );
        expect((await stat(resolve(launcher, "octant"))).mode & 0o777).toBe(0o755);
        const output = execFileSync("/bin/sh", ["-c", "octant mcp --help"], {
          env: { PATH: `${launcher}:/usr/bin:/bin` },
          encoding: "utf8",
        });
        expect(output.split("\n")).toEqual([
          ...(productName === "Octant"
            ? ["node-mode=1", resolve(launcher, "octant.mjs")]
            : ["node-mode=", "--octant-terminal-cli"]),
          "mcp",
          "--help",
          "",
        ]);
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    },
  );
});

describe("the octant-nightly command Octant Nightly ships", () => {
  it("runs the bundled full command with the worker runtime through a link on PATH", async () => {
    const root = await mkdtemp(resolve(tmpdir(), "octant-nightly-command-"));
    try {
      const repository = resolve(root, "repository");
      await mkdir(resolve(repository, "packages/cli/dist"), { recursive: true });
      await writeFile(resolve(repository, "packages/cli/dist/octant-nightly.mjs"), "// full CLI\n");
      // An app moved to a path with a space, linked from a folder on PATH.
      const contents = resolve(root, "Moved Apps/Octant Nightly.app/Contents");
      const commandDirectory = resolve(contents, "Resources/command-line");
      await installNightlyCommand(
        repository,
        commandDirectory,
        desktopIdentity("nightly"),
        "0.12.0-preview.20261106.1",
      );
      const runtime = resolve(
        contents,
        "Frameworks/Octant Runtime.app/Contents/MacOS/Octant Runtime",
      );
      await mkdir(dirname(runtime), { recursive: true });
      // Stands in for the worker runtime: reports how it was started.
      await writeFile(
        runtime,
        '#!/bin/sh\nprintf "%s\\n" "node-mode=$ELECTRON_RUN_AS_NODE" "version=$OCTANT_CLI_VERSION" "$@"\n',
        { mode: 0o755 },
      );
      const bin = resolve(root, "bin");
      await mkdir(bin);
      await symlink(resolve(commandDirectory, "octant-nightly"), resolve(bin, "octant-nightly"));

      expect((await readdir(commandDirectory)).sort()).toEqual([
        "octant-nightly",
        "octant-nightly.mjs",
      ]);
      expect((await stat(resolve(commandDirectory, "octant-nightly"))).mode & 0o777).toBe(0o755);
      const output = execFileSync("/bin/sh", ["-c", "octant-nightly project add --inspect ."], {
        env: { PATH: `${bin}:/usr/bin:/bin` },
        encoding: "utf8",
      });
      // Every argument reaches the bundled command, after its fixed script path.
      expect(output.split("\n")).toEqual([
        "node-mode=1",
        "version=0.12.0-preview.20261106.1",
        resolve(commandDirectory, "octant-nightly.mjs"),
        "project",
        "add",
        "--inspect",
        ".",
        "",
      ]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("refuses a link loop on PATH instead of following it forever", async () => {
    const root = await mkdtemp(resolve(tmpdir(), "octant-nightly-loop-"));
    try {
      const script = resolve(root, "launcher");
      await writeFile(
        script,
        nightlyCommandLauncherScript(desktopIdentity("nightly"), "1.0.0-preview.20261106.1"),
        { mode: 0o755 },
      );
      await symlink(resolve(root, "b"), resolve(root, "a"));
      await symlink(resolve(root, "a"), resolve(root, "b"));
      // $0 is the looping link, as a PATH lookup through it would give. The
      // command and its arguments are constants; only the working folder varies.
      let stderr = "";
      try {
        execFileSync("/bin/sh", ["-c", ". ./launcher", "./a"], { cwd: root, stdio: "pipe" });
      } catch (error) {
        stderr = String((error as { readonly stderr?: unknown }).stderr);
      }
      expect(stderr).toBe("octant-nightly: too many links\n");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("is Nightly's alone and refuses a version that could leave its quotes", () => {
    expect(() => nightlyCommandLauncherScript(desktopIdentity("stable"), "1.0.0")).toThrow(
      "Only Octant Nightly ships octant-nightly.",
    );
    expect(() =>
      nightlyCommandLauncherScript(desktopIdentity("nightly"), "1.0.0'; rm -rf /"),
    ).toThrow("Invalid release version.");
  });
});

it("keeps the worker server physical without copying a loose desktop entry", async () => {
  const root = await mkdtemp(resolve(tmpdir(), "octant-host-payload-"));
  try {
    const stage = resolve(root, "stage");
    const app = resolve(root, "Octant.app");
    for (const name of ["server", "web", "desktop"]) {
      await mkdir(resolve(stage, "apps", name, "dist"), { recursive: true });
      await writeFile(resolve(stage, "apps", name, "dist/main.mjs"), name);
    }
    await writeFile(resolve(stage, "package.json"), "{}");
    await stageHostPayload(stage, app);
    expect(
      await readFile(resolve(app, "Contents/Resources/app/apps/server/dist/main.mjs"), "utf8"),
    ).toBe("server");
    expect(
      await readFile(resolve(app, "Contents/Resources/app/apps/web/dist/main.mjs"), "utf8"),
    ).toBe("web");
    await expect(access(resolve(app, "Contents/Resources/app/apps/desktop"))).rejects.toMatchObject(
      { code: "ENOENT" },
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
