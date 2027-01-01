import {
  packager,
  type HookFunctionArgs,
  type Options as PackagerOptions,
} from "@electron/packager";
import {
  packageDesktopNodeRuntime,
  resolveElectronPackagerDownload,
  validateRuntimeFrameworkIndependence,
  type ElectronPackagerDownload,
} from "./desktop-node-runtime";
import {
  prepareDesktopRuntimeFuses,
  readDesktopArchive,
  packagedNativePath,
  desktopUnpackedFiles,
  validateNodeRuntimeFuses,
} from "./desktop-client-runtime";
import { DESKTOP_TERMINAL_SWITCH } from "../apps/desktop/src/desktopLaunch";
import { rebuild, type RebuildOptions } from "@electron/rebuild";
import { execFile, execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import {
  access,
  chmod,
  cp,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CANVAS_PROTOTYPE_PRELOAD_FILENAME,
  EXTENSION_BRIDGE_PRELOAD_FILENAME,
  CODE_APPROVAL_PRELOAD_FILENAME,
  DESKTOP_PRELOAD_FILENAME,
  BROWSER_EDITABLE_PRELOAD_FILENAME,
  BROWSER_PASSKEY_BRIDGE_PRELOAD_FILENAME,
  BROWSER_FIDO_PROMPT_PRELOAD_FILENAME,
  CANVAS_PROTOTYPE_HOST_RUNTIME_FILENAME,
  NIGHTLY_CLIENT_RUNTIME_FILENAME,
  TERMINAL_LAUNCHER_RUNTIME_FILENAME,
  TERMINAL_LAUNCHER_DIRECTORY_NAME,
  DESKTOP_NODE_RUNTIME_APP,
  DESKTOP_NODE_RUNTIME_NAME,
  DESKTOP_NODE_RUNTIME_BUNDLE_ID,
  DESKTOP_PEER_STATUS_FILENAME,
  DESKTOP_PEER_LINUX_FILENAME,
  BROWSER_TEXT_INPUT_FILENAME,
  WINDOW_GLASS_FILENAME,
} from "../apps/desktop/src/runtimePaths";
import { buildSandboxScope } from "./build-sandbox-scope";
import { buildCodeFileHelper } from "./build-code-file-helper";
import { buildDeviceHelper } from "./build-device-helper";
import { buildFidoHelper } from "./build-fido-helper";
import { buildSpeechHelper } from "./build-speech-helper";
import { buildBrowserTextInput } from "./build-browser-text-input";
import { buildWindowGlass } from "./build-window-glass";
import { buildDesktopPeerStatus } from "./build-desktop-peer-status";
import { buildDesktopPeerLinux } from "./build-desktop-peer-linux";
import { buildKeychainHelper } from "./build-keychain-helper";
import {
  buildWindowsNativeArtifacts,
  resolveQaWindowsPrebuiltNativeDirectory,
} from "./build-windows-native-artifacts";
import { buildDesktopDiskImage, diskImageFileName } from "./desktop-disk-image";
import { WINDOWS_COMPANY_NAME } from "./windows-package-metadata";
import { prepareComputerUseDriver } from "./prepare-computer-use-driver";
import { prepareManagedTools } from "./prepare-managed-tools";
import {
  passkeysOffMessage,
  requireSigned,
  resolvePasskeySigning,
  resolveSigningCredentials,
  signAndNotarizeDesktop,
  SIGNING_ENVIRONMENT_VARIABLES,
  type PasskeySigning,
} from "./sign-desktop";

import {
  DESKTOP_FLAVOR_IDENTITIES,
  desktopIdentity,
  resolveDesktopPackageFlavor,
  type DesktopIdentity,
} from "@octant/host-runtime";

export const DESKTOP_PACKAGE_IDENTITY = {
  bundleId: DESKTOP_FLAVOR_IDENTITIES.stable.bundleId,
  productName: DESKTOP_FLAVOR_IDENTITIES.stable.productName,
  /**
   * The release this repository is working toward. One place, because the
   * updater compares it against the feed and an app that cannot say which
   * version it is cannot refuse to go backwards.
   *
   * A stable release is this exact version; a preview is a prerelease of it.
   * Both are supplied per build by {@link resolveReleaseVersion}, which is why
   * this is the declared target rather than the string every build carries.
   */
  version: "0.1.0",
} as const;

export const RELEASE_VERSION_ENVIRONMENT_VARIABLE = "OCTANT_RELEASE_VERSION";
export const PACKAGE_TARGET_ENVIRONMENT_VARIABLE = "OCTANT_PACKAGE_TARGET";

/** Same grammar the updater compares by, so a build cannot mint a version it could not order. */
const RELEASE_VERSION_PATTERN =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]{1,64})?$/;

/**
 * Desktop packaging targets this repository knows how to emit.
 *
 * `darwin-arm64` is the signed Apple Silicon path. `linux-x64` and `linux-arm64`
 * are the Ubuntu dogfood images: the files are not code-signed, and in-app
 * update replaces them only after the signed feed and its hash verify.
 * `win32-x64` emits a portable QA archive; it does not enable Windows
 * confinement or a signed update channel.
 */
export type DesktopPackageTargetId = "darwin-arm64" | "linux-x64" | "linux-arm64" | "win32-x64";

export interface DesktopPackageTarget {
  readonly id: DesktopPackageTargetId;
  readonly platform: "darwin" | "linux" | "win32";
  readonly arch: "arm64" | "x64";
}

export const DESKTOP_PACKAGE_TARGETS: Readonly<
  Record<DesktopPackageTargetId, DesktopPackageTarget>
> = {
  "darwin-arm64": { id: "darwin-arm64", platform: "darwin", arch: "arm64" },
  "linux-x64": { id: "linux-x64", platform: "linux", arch: "x64" },
  "linux-arm64": { id: "linux-arm64", platform: "linux", arch: "arm64" },
  "win32-x64": { id: "win32-x64", platform: "win32", arch: "x64" },
};

/**
 * Pick the packaging target from the environment or the build host.
 *
 * Explicit `OCTANT_PACKAGE_TARGET` always wins. Otherwise macOS packages the
 * Apple Silicon app and Linux packages the x64 AppImage dogfood artifact.
 * Cross-host packaging is refused: native modules must match the machine that
 * rebuilds them.
 */
export function resolveDesktopPackageTarget(
  environment: Record<string, string | undefined>,
  host: { readonly platform: NodeJS.Platform; readonly arch: string } = process,
): DesktopPackageTarget {
  const configured = (environment[PACKAGE_TARGET_ENVIRONMENT_VARIABLE] ?? "").trim();
  if (configured !== "") {
    const target = DESKTOP_PACKAGE_TARGETS[configured as DesktopPackageTargetId];
    if (target === undefined) {
      throw new Error(
        `${PACKAGE_TARGET_ENVIRONMENT_VARIABLE} must be one of ${Object.keys(DESKTOP_PACKAGE_TARGETS).join(", ")}, not ${configured}.`,
      );
    }
    assertHostCanPackageTarget(target, host);
    return target;
  }
  if (host.platform === "darwin" && host.arch === "arm64") {
    return DESKTOP_PACKAGE_TARGETS["darwin-arm64"];
  }
  if (host.platform === "linux" && (host.arch === "x64" || host.arch === "x86_64")) {
    return DESKTOP_PACKAGE_TARGETS["linux-x64"];
  }
  if (host.platform === "linux" && (host.arch === "arm64" || host.arch === "aarch64")) {
    return DESKTOP_PACKAGE_TARGETS["linux-arm64"];
  }
  if (host.platform === "win32" && host.arch === "x64") {
    return DESKTOP_PACKAGE_TARGETS["win32-x64"];
  }
  throw new Error(
    `Desktop packaging has no default target for ${host.platform}/${host.arch}. Set ${PACKAGE_TARGET_ENVIRONMENT_VARIABLE}.`,
  );
}

function assertHostCanPackageTarget(
  target: DesktopPackageTarget,
  host: { readonly platform: NodeJS.Platform; readonly arch: string },
): void {
  const hostArch = host.arch === "x86_64" ? "x64" : host.arch === "aarch64" ? "arm64" : host.arch;
  if (host.platform !== target.platform || hostArch !== target.arch) {
    throw new Error(
      `Cannot package ${target.id} on ${host.platform}/${host.arch}: native modules must be rebuilt on a matching host.`,
    );
  }
}

/**
 * The version this build stamps into the app.
 *
 * Defaults to the declared target, so a local package needs no environment.
 * An override must be that same target, optionally with a prerelease tag: a
 * release is `0.2.0` and a preview is `0.2.0-preview.…`. Anything else is
 * refused rather than accepted, because a build free to name any version is a
 * build that can publish `9.0.0` from a branch, and every install that saw it
 * would then refuse the real release as older.
 */
export function resolveReleaseVersion(
  environment: Record<string, string | undefined>,
  declared: string = DESKTOP_PACKAGE_IDENTITY.version,
): string {
  const configured = (environment[RELEASE_VERSION_ENVIRONMENT_VARIABLE] ?? "").trim();
  if (configured === "") return declared;
  if (!RELEASE_VERSION_PATTERN.test(configured)) {
    throw new Error(
      `${RELEASE_VERSION_ENVIRONMENT_VARIABLE} must be MAJOR.MINOR.PATCH with an optional prerelease tag, not ${configured}.`,
    );
  }
  const [core] = configured.split("-");
  if (core !== declared) {
    throw new Error(
      `${RELEASE_VERSION_ENVIRONMENT_VARIABLE} is ${configured}, but this repository declares ${declared}. Bump DESKTOP_PACKAGE_IDENTITY.version first.`,
    );
  }
  return configured;
}

/** The one Electron pin: `apps/desktop/package.json`, which the native addon builds also read. */
export const ELECTRON_VERSION = pinnedElectronVersion(
  readFileSync(fileURLToPath(new URL("../apps/desktop/package.json", import.meta.url)), "utf8"),
);
function pinnedElectronVersion(manifestText: string): string {
  const manifest: unknown = JSON.parse(manifestText);
  const version =
    typeof manifest === "object" &&
    manifest !== null &&
    "devDependencies" in manifest &&
    typeof manifest.devDependencies === "object" &&
    manifest.devDependencies !== null &&
    "electron" in manifest.devDependencies
      ? manifest.devDependencies.electron
      : undefined;
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version))
    throw new Error("apps/desktop/package.json must pin an exact Electron version.");
  return version;
}
function electronDownloadForTarget(
  repositoryRoot: string,
  target: DesktopPackageTarget,
): ElectronPackagerDownload {
  const installedPackage: unknown = JSON.parse(
    readFileSync(join(repositoryRoot, "node_modules/electron/package.json"), "utf8"),
  );
  const checksums: unknown = JSON.parse(
    readFileSync(join(repositoryRoot, "node_modules/electron/checksums.json"), "utf8"),
  );
  const cacheRoot = process.env.electron_config_cache;
  return resolveElectronPackagerDownload({
    electronVersion: ELECTRON_VERSION,
    platform: target.platform,
    arch: target.arch,
    installedPackage,
    checksums,
    ...(cacheRoot === undefined ? {} : { cacheRoot }),
  });
}
const STAGE_DIRECTORY = ".desktop-stage";
const PACKAGER_DIRECTORY = ".packager";
/** Server dependencies the server bundle leaves external; packaging copies them beside it. */
export const EXTERNAL_RUNTIME_PACKAGES = [
  "@1password/sdk",
  "better-sqlite3",
  "node-pty",
  "@opencode-ai/sdk",
  "@anthropic-ai/claude-agent-sdk",
  "playwright-core",
  "yaml",
  // The icon-set resizer's decoders off macOS: the WebAssembly module ships
  // inside the package, which only staged-whole packages keep.
  "@jsquash/webp",
  "pngjs",
  "jpeg-js",
  "omggif",
] as const;

export const PACKAGED_RUNTIME_IMPORTS = [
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
] as const;

/** Staged app payload shared by every desktop packaging target. */
export const REQUIRED_STAGED_PACKAGED_FILES = [
  "apps/desktop/dist/entry.mjs",
  "apps/desktop/dist/main.mjs",
  `apps/desktop/dist/${CANVAS_PROTOTYPE_HOST_RUNTIME_FILENAME}`,
  `apps/desktop/dist/${TERMINAL_LAUNCHER_RUNTIME_FILENAME}`,
  "apps/desktop/dist/managedOnePasswordHelper.mjs",
  `apps/desktop/dist/${DESKTOP_PRELOAD_FILENAME}`,
  `apps/desktop/dist/${BROWSER_EDITABLE_PRELOAD_FILENAME}`,
  `apps/desktop/dist/${BROWSER_PASSKEY_BRIDGE_PRELOAD_FILENAME}`,
  `apps/desktop/dist/${BROWSER_FIDO_PROMPT_PRELOAD_FILENAME}`,
  `apps/desktop/dist/${CODE_APPROVAL_PRELOAD_FILENAME}`,
  `apps/desktop/dist/${CANVAS_PROTOTYPE_PRELOAD_FILENAME}`,
  `apps/desktop/dist/${EXTENSION_BRIDGE_PRELOAD_FILENAME}`,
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
] as const;

/** Flavor-specific code Stable cannot reach and therefore must not ship. */
export const REQUIRED_NIGHTLY_STAGED_PACKAGED_FILES = [
  `apps/desktop/dist/${NIGHTLY_CLIENT_RUNTIME_FILENAME}`,
] as const;

/** Keeps broad package barrels and optional roles out of Electron's first parsed module. */
export const MAX_DESKTOP_BOOTSTRAP_BYTES = 256 * 1_024;

/**
 * The bundled TypeScript language server (`docs/design/language-services.md`):
 * the pinned `typescript` package's native package for one target, about
 * 24 MB. The server resolves it from its own bundle, so it is staged beside
 * the server's other runtime packages and shipped as published: the binary,
 * the standard library declarations it reads from its own folder, and the
 * package's license and third-party notices. It is neither stripped nor
 * rebuilt.
 */
export function bundledLanguageServerPackage(target: {
  readonly platform: string;
  readonly arch: string;
}): string {
  return `@typescript/typescript-${target.platform}-${target.arch}`;
}

/** The language server's executable, inside its package. */
export const BUNDLED_LANGUAGE_SERVER_BINARY = "lib/tsc";

/**
 * Files every package must carry for the bundled language server, inside its
 * package folder. A package without them is refused rather than shipped: Node
 * resolves the binary by walking up from the server bundle, so a package
 * missing its own copy would serve whichever copy sits above wherever the app
 * was put.
 */
export const BUNDLED_LANGUAGE_SERVER_FILES = [
  "package.json",
  "LICENSE",
  "NOTICE.txt",
  BUNDLED_LANGUAGE_SERVER_BINARY,
  "lib/lib.d.ts",
  "lib/lib.es5.d.ts",
] as const;

/** Each bundled language server file, under the payload-relative `nodeModules` folder. */
export function bundledLanguageServerPaths(
  target: { readonly platform: string; readonly arch: string },
  nodeModules: string,
): ReadonlyArray<string> {
  const root = `${nodeModules}/${bundledLanguageServerPackage(target)}`;
  return BUNDLED_LANGUAGE_SERVER_FILES.map(
    (file) =>
      `${root}/${target.platform === "win32" && file === BUNDLED_LANGUAGE_SERVER_BINARY ? `${file}.exe` : file}`,
  );
}

/**
 * Copy the language server's native package for `target` into
 * `destinationNodeModules`, resolved the way the pinned `typescript` package
 * resolves its own optional dependency. Its version must be the one
 * `typescript` pins: resolution walks up past the repository, so a checkout
 * nested in another install (a worktree) could otherwise ship a stale copy.
 */
export async function stageBundledLanguageServer(input: {
  readonly repositoryRoot: string;
  readonly destinationNodeModules: string;
  readonly target: { readonly platform: string; readonly arch: string };
  readonly stagedVersions?: Map<string, string>;
}): Promise<void> {
  const typescriptManifest = createRequire(
    resolve(input.repositoryRoot, "apps/server/package.json"),
  ).resolve("typescript/package.json");
  const packageName = bundledLanguageServerPackage(input.target);
  const typescript = JSON.parse(await readFile(typescriptManifest, "utf8")) as {
    readonly version?: string;
    readonly optionalDependencies?: Readonly<Record<string, string>>;
  };
  const pinned = typescript.optionalDependencies?.[packageName];
  const native = JSON.parse(
    await readFile(
      createRequire(typescriptManifest).resolve(`${packageName}/package.json`),
      "utf8",
    ),
  ) as { readonly version?: string };
  if (pinned === undefined || native.version !== pinned) {
    throw new Error(
      `The bundled language server ${packageName} is ${native.version ?? "unversioned"}, but typescript ${typescript.version ?? "(unversioned)"} pins ${pinned ?? "no such package"}.`,
    );
  }
  await stageRuntimePackages({
    requesterManifest: typescriptManifest,
    destinationNodeModules: input.destinationNodeModules,
    packageNames: [packageName],
    ...(input.stagedVersions === undefined ? {} : { stagedVersions: input.stagedVersions }),
  });
}

/** macOS-only node-pty helper; Linux uses forkpty and does not build this binary. */
export const REQUIRED_DARWIN_PTY_HELPER_FILE =
  "apps/server/node_modules/node-pty/build/Release/spawn-helper" as const;

/** Both Windows PTY backends and their console helper must survive staging. */
export const REQUIRED_WINDOWS_PTY_FILES = [
  "apps/server/node_modules/node-pty/build/Release/conpty.node",
  "apps/server/node_modules/node-pty/build/Release/conpty_console_list.node",
  "apps/server/node_modules/node-pty/build/Release/winpty.dll",
  "apps/server/node_modules/node-pty/build/Release/winpty-agent.exe",
] as const;

export const REQUIRED_DARWIN_HELPER_FILES = [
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
] as const;

/** Managed tools vendored under Resources; JavaScript trees plus their licenses. */
export const REQUIRED_DARWIN_MANAGED_TOOL_FILES = [
  "Octant.app/Contents/Resources/managed-tools/serve-sim/package.json",
  "Octant.app/Contents/Resources/managed-tools/serve-sim/LICENSE",
  "Octant.app/Contents/Resources/managed-tools/serve-sim/dist/serve-sim.js",
  "Octant.app/Contents/Resources/managed-tools/serve-sim/dist/serve-sim-cli.js",
  "Octant.app/Contents/Resources/managed-tools/serve-avd/package.json",
  "Octant.app/Contents/Resources/managed-tools/serve-avd/LICENSE",
  "Octant.app/Contents/Resources/managed-tools/serve-avd/dist/serve-avd.js",
] as const;

/**
 * The terminal's `octant` (only `octant mcp`): a shell launcher and the one-file
 * scoped implementation. Stable uses its separate Node worker because Code's
 * confinement refuses GUI registration; Nightly retains its fixed app role.
 * The host puts this
 * folder on a checkout thread terminal's `PATH` while the terminal holds a Browser
 * grant, so nothing else may be added to it.
 */
export const REQUIRED_DARWIN_TERMINAL_LAUNCHER_FILES = [
  `Octant.app/Contents/Resources/${TERMINAL_LAUNCHER_DIRECTORY_NAME}/octant`,
  `Octant.app/Contents/Resources/${TERMINAL_LAUNCHER_DIRECTORY_NAME}/octant.mjs`,
] as const;

/** Nightly's full command-line tool: kept apart from the terminal folder a checkout thread gets. */
export const NIGHTLY_COMMAND_DIRECTORY_NAME = "command-line" as const;

/** Octant Nightly's `octant-nightly`: a shell launcher and the one-file full command. */
export const REQUIRED_DARWIN_NIGHTLY_COMMAND_FILES = [
  `Octant.app/Contents/Resources/${NIGHTLY_COMMAND_DIRECTORY_NAME}/octant-nightly`,
  `Octant.app/Contents/Resources/${NIGHTLY_COMMAND_DIRECTORY_NAME}/octant-nightly.mjs`,
] as const;

/** Full darwin-arm64 checklist (staged payload + PTY helper + Keychain/code-file helpers). */
export const REQUIRED_PACKAGED_FILES = [
  ...REQUIRED_STAGED_PACKAGED_FILES,
  REQUIRED_DARWIN_PTY_HELPER_FILE,
  ...REQUIRED_DARWIN_HELPER_FILES,
  ...REQUIRED_DARWIN_MANAGED_TOOL_FILES,
  ...REQUIRED_DARWIN_TERMINAL_LAUNCHER_FILES,
] as const;

const DARWIN_LANGUAGE_SERVER_BINARY = `app/apps/server/node_modules/${bundledLanguageServerPackage(
  DESKTOP_PACKAGE_TARGETS["darwin-arm64"],
)}/${BUNDLED_LANGUAGE_SERVER_BINARY}`;
function linuxLanguageServerBinary(
  target: DesktopPackageTarget = DESKTOP_PACKAGE_TARGETS["linux-x64"],
): string {
  return `app/apps/server/node_modules/${bundledLanguageServerPackage(target)}/${BUNDLED_LANGUAGE_SERVER_BINARY}`;
}

export const PACKAGED_EXECUTABLE_FILES = [
  "native/octant-keychain-helper",
  "native/octant-code-file-helper",
  "native/octant-sandbox-scope",
  "native/octant-device-helper",
  "native/octant-speech-helper",
  "native/octant-fido-helper",
  "native/cua-driver",
  "app/apps/server/node_modules/node-pty/build/Release/spawn-helper",
  DARWIN_LANGUAGE_SERVER_BINARY,
  `${TERMINAL_LAUNCHER_DIRECTORY_NAME}/octant`,
] as const;

/** The moved app's scoped command never accepts a caller-selected script. */
export function terminalLauncherScript(identity: DesktopIdentity): string {
  return [
    "#!/bin/sh",
    "# The Octant app's `octant` for a checkout thread terminal that may use the Browser.",
    "# It runs only the scoped terminal command with the app's own runtime.",
    'launcher_directory=$(dirname -- "$0")',
    ...(identity.flavor === "stable"
      ? [
          "export ELECTRON_RUN_AS_NODE=1",
          'exec "$launcher_directory/../../Frameworks/Octant Runtime.app/Contents/MacOS/Octant Runtime" "$launcher_directory/octant.mjs" "$@"',
        ]
      : [
          "unset ELECTRON_RUN_AS_NODE",
          `exec "$launcher_directory/../../MacOS/${identity.productName}" ${DESKTOP_TERMINAL_SWITCH} "$@"`,
        ]),
    "",
  ].join("\n");
}

/**
 * Nightly's full `octant-nightly`. It runs only the bundled command beside it
 * with the app's worker runtime in Node mode, never the sealed GUI main, and
 * passes every argument to that command rather than to the runtime, so no
 * caller selects a script or runtime option. A person links it onto `PATH`, so
 * it follows that link back to the app before finding its bundle.
 */
export function nightlyCommandLauncherScript(identity: DesktopIdentity, version: string): string {
  if (identity.flavor !== "nightly") throw new Error("Only Octant Nightly ships octant-nightly.");
  // The release version is validated before packaging; refuse anything that
  // could leave its quotes.
  if (!/^[0-9A-Za-z.+-]{1,64}$/.test(version)) throw new Error("Invalid release version.");
  return [
    "#!/bin/sh",
    `# Octant Nightly's \`${identity.commandName}\`, run with the app's own worker runtime.`,
    "command_path=$0",
    "link_hops=0",
    'while [ -L "$command_path" ]; do',
    "  link_hops=$((link_hops + 1))",
    `  if [ "$link_hops" -gt 40 ]; then echo "${identity.commandName}: too many links" >&2; exit 1; fi`,
    '  link_target=$(readlink -- "$command_path")',
    "  case $link_target in",
    "    /*) command_path=$link_target ;;",
    '    *) command_path=$(dirname -- "$command_path")/$link_target ;;',
    "  esac",
    "done",
    'command_directory=$(dirname -- "$command_path")',
    "export ELECTRON_RUN_AS_NODE=1",
    `export OCTANT_CLI_VERSION='${version}'`,
    `exec "$command_directory/../../Frameworks/${DESKTOP_NODE_RUNTIME_NAME}.app/Contents/MacOS/${DESKTOP_NODE_RUNTIME_NAME}" "$command_directory/${identity.commandName}.mjs" "$@"`,
    "",
  ].join("\n");
}

/** Writes Nightly's full command into its own Resources folder. */
export async function installNightlyCommand(
  repositoryRoot: string,
  directory: string,
  identity: DesktopIdentity,
  version: string,
): Promise<void> {
  const bundle = "packages/cli/dist/octant-nightly.mjs";
  if (!existsSync(resolve(repositoryRoot, bundle)))
    throw new Error(`Required built output is missing: ${bundle}. Run bun run build first.`);
  const script = nightlyCommandLauncherScript(identity, version);
  await rm(directory, { recursive: true, force: true });
  await mkdir(directory, { recursive: true });
  const command = join(directory, identity.commandName);
  await cp(resolve(repositoryRoot, bundle), `${command}.mjs`);
  await chmod(`${command}.mjs`, 0o644);
  await writeFile(command, script, { mode: 0o755 });
  await chmod(command, 0o755);
}

/** Writes only the scoped command; it is not a desktop peer or full CLI. */
export async function installTerminalLauncher(
  repositoryRoot: string,
  directory: string,
  identity: DesktopIdentity = desktopIdentity("stable"),
): Promise<void> {
  const bundle = "packages/cli/dist/terminalLauncherMain.mjs";
  const required = identity.flavor === "stable" ? bundle : "apps/desktop/dist/entry.mjs";
  if (!existsSync(resolve(repositoryRoot, required)))
    throw new Error(`Required built output is missing: ${required}. Run bun run build first.`);
  await rm(directory, { recursive: true, force: true });
  await mkdir(directory, { recursive: true });
  if (identity.flavor === "stable") {
    await cp(resolve(repositoryRoot, bundle), join(directory, "octant.mjs"));
    await chmod(join(directory, "octant.mjs"), 0o644);
  }
  await writeFile(join(directory, "octant"), terminalLauncherScript(identity), { mode: 0o755 });
  await chmod(join(directory, "octant"), 0o755);
}
export function packagedLinuxExecutableFiles(
  target: DesktopPackageTarget = DESKTOP_PACKAGE_TARGETS["linux-x64"],
): ReadonlyArray<string> {
  return [
    linuxLanguageServerBinary(target),
    "app/apps/server/dist/native/octant-sandbox-launch",
    "app/apps/server/dist/native/octant-mediation",
  ];
}
export const PACKAGED_LINUX_EXECUTABLE_FILES = packagedLinuxExecutableFiles(
  DESKTOP_PACKAGE_TARGETS["linux-x64"],
);
export const PACKAGED_ARM64_FILES = [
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
  DARWIN_LANGUAGE_SERVER_BINARY,
] as const;
export function packagedLinuxNativeFiles(
  target: DesktopPackageTarget = DESKTOP_PACKAGE_TARGETS["linux-x64"],
): ReadonlyArray<string> {
  return [
    "app/apps/server/dist/native/octant-sandbox-launch",
    "app/apps/server/dist/native/octant-mediation",
    `native/${DESKTOP_PEER_LINUX_FILENAME}`,
    "app/apps/server/node_modules/node-pty/build/Release/pty.node",
    "app/apps/server/node_modules/better-sqlite3/build/Release/better_sqlite3.node",
    linuxLanguageServerBinary(target),
  ];
}
export const PACKAGED_LINUX_NATIVE_FILES = packagedLinuxNativeFiles(
  DESKTOP_PACKAGE_TARGETS["linux-x64"],
);
export const FORBIDDEN_PACKAGED_FILES = [
  "Octant.app/Contents/Resources/app/apps/desktop/dist/native/octant-keychain-helper",
  "Octant.app/Contents/Resources/app/apps/desktop/dist/native/octant-code-file-helper",
  "Octant.app/Contents/Resources/app/apps/desktop/dist/native/octant-sandbox-scope",
  "Octant.app/Contents/Resources/app/apps/desktop/dist/native/octant-device-helper",
  "Octant.app/Contents/Resources/app/apps/desktop/dist/native/octant-speech-helper",
  "Octant.app/Contents/Resources/app/apps/desktop/dist/native/octant-fido-helper",
  "Octant.app/Contents/Resources/app/apps/desktop/dist/native/octant-desktop-peer-status.node",
  "Octant.app/Contents/Resources/app/apps/desktop/dist/native/octant-browser-text-input.node",
  "Octant.app/Contents/Resources/app/apps/desktop/dist/native/octant-window-glass.node",
] as const;
/** Darwin helpers must never appear inside a Linux portable tree or AppDir. */
export const FORBIDDEN_LINUX_HELPER_PATTERNS = [
  /(?:^|\/)octant-keychain-helper$/,
  /(?:^|\/)octant-code-file-helper$/,
  /(?:^|\/)octant-sandbox-scope$/,
  /(?:^|\/)octant-device-helper$/,
  /(?:^|\/)octant-speech-helper$/,
  /(?:^|\/)octant-fido-helper$/,
  /(?:^|\/)octant-desktop-peer-status\.node$/,
  /(?:^|\/)octant-browser-text-input\.node$/,
  /(?:^|\/)octant-window-glass\.node$/,
] as const;
export const FORBIDDEN_PACKAGED_EXECUTABLE_PATTERNS = [
  /^apps\/server\/node_modules\/@anthropic-ai\/claude-agent-sdk-[^/]+\//,
  /^apps\/server\/node_modules\/@anthropic-ai\/claude-agent-sdk\/(?:vendor\/)?claude(?:\.exe)?$/,
] as const;

export const REQUIRED_CODE_WEB_ASSET_PATTERNS = [
  { label: "Monaco editor pane", pattern: /^apps\/web\/dist\/assets\/MonacoEditorPane-[^/]+\.js$/ },
  { label: "Monaco editor API", pattern: /^apps\/web\/dist\/assets\/editor\.api-[^/]+\.js$/ },
  { label: "Monaco editor worker", pattern: /^apps\/web\/dist\/assets\/editor\.worker-[^/]+\.js$/ },
  {
    label: "Xterm runtime JavaScript",
    pattern: /^apps\/web\/dist\/assets\/xtermRuntime-[^/]+\.js$/,
  },
  { label: "Xterm runtime styles", pattern: /^apps\/web\/dist\/assets\/xtermRuntime-[^/]+\.css$/ },
] as const;

const ALLOWED_DARWIN_NATIVE_PAYLOADS = new Set([
  "Octant.app/Contents/Resources/native/cua-driver",
  "Octant.app/Contents/Resources/app/apps/desktop/node_modules/@trycua/cua-driver-darwin-arm64/libcua_driver_sdk.dylib",
  "Octant.app/Contents/Resources/app/apps/desktop/node_modules/@trycua/cua-driver-darwin-arm64/cua_driver_node_runtime.node",
  // The system passkey sheet's Objective-C bridge (objc-js, MIT), Apple Silicon only.
  "Octant.app/Contents/Resources/app/apps/desktop/node_modules/objc-js/prebuilds/darwin-arm64/node.napi.armv8.node",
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
  // The vendored serve-sim package's upstream adhoc-signed native module.
  "Octant.app/Contents/Resources/managed-tools/serve-sim/dist/native/serve-sim-native.node",
]);

const ALLOWED_LINUX_NATIVE_SUFFIXES = [
  // The Linux client trust binding, outside the app payload like the macOS one.
  `/resources/native/${DESKTOP_PEER_LINUX_FILENAME}`,
  "/resources/app/apps/server/node_modules/better-sqlite3/build/Release/better_sqlite3.node",
  "/resources/app/apps/server/node_modules/node-pty/build/Release/pty.node",
] as const;

export function validateCodeWebAssets(paths: ReadonlyArray<string>): void {
  for (const requirement of REQUIRED_CODE_WEB_ASSET_PATTERNS) {
    if (!paths.some((path) => requirement.pattern.test(path))) {
      throw new Error(`Packaged renderer is missing ${requirement.label}.`);
    }
  }
}

export function validateNativePayloadAllowlist(
  paths: ReadonlyArray<string>,
  identity: DesktopIdentity = desktopIdentity("stable"),
): void {
  const allowed = new Set(
    Array.from(ALLOWED_DARWIN_NATIVE_PAYLOADS, (path) => packagedBundlePath(path, identity)),
  );
  for (const path of paths) {
    const nativeCandidate =
      path.includes("/Contents/Resources/native/") ||
      path.endsWith(".node") ||
      path.endsWith("/spawn-helper");
    if (nativeCandidate && !allowed.has(path)) {
      throw new Error(`Packaged bundle contains unexpected native payload ${path}.`);
    }
  }
}

/**
 * Linux portable trees and AppDirs may only carry the rebuilt SQLite and PTY
 * natives under resources/app and the client trust binding under
 * resources/native — never Darwin Keychain/code-file helpers.
 */
export function validateLinuxNativePayloadAllowlist(paths: ReadonlyArray<string>): void {
  for (const path of paths) {
    if (FORBIDDEN_LINUX_HELPER_PATTERNS.some((pattern) => pattern.test(path))) {
      throw new Error(`Linux package contains Darwin-only helper ${path}.`);
    }
    const nativeCandidate = path.endsWith(".node") || path.endsWith("/spawn-helper");
    if (!nativeCandidate) continue;
    if (!ALLOWED_LINUX_NATIVE_SUFFIXES.some((suffix) => path.endsWith(suffix))) {
      throw new Error(`Linux package contains unexpected native payload ${path}.`);
    }
  }
}

export function selectFinalBundlePaths(
  paths: ReadonlyArray<string>,
  identity: DesktopIdentity = desktopIdentity("stable"),
): ReadonlyArray<string> {
  const prefix = `${identity.productName}.app/`;
  return paths.filter((path) => path.startsWith(prefix));
}

export function selectLinuxPackagePaths(
  paths: ReadonlyArray<string>,
  packageDirectoryName: string,
): ReadonlyArray<string> {
  const prefix = `${packageDirectoryName}/`;
  return paths.filter((path) => path.startsWith(prefix));
}

export function linuxPackageDirectoryName(
  target: DesktopPackageTarget,
  identity: DesktopIdentity = desktopIdentity("stable"),
): string {
  return `${identity.productName}-${target.platform}-${target.arch}`;
}

export async function pruneUnusedNativePayloads(
  stageRoot: string,
  remove: (
    path: string,
    options: { readonly recursive: true; readonly force: true },
  ) => Promise<void> = rm,
): Promise<void> {
  for (const path of [
    "apps/server/node_modules/better-sqlite3/bin",
    "apps/server/node_modules/better-sqlite3/build/Release/test_extension.node",
    "apps/server/node_modules/better-sqlite3/build/Release/.deps",
    "apps/server/node_modules/better-sqlite3/build/Release/.forge-meta",
    "apps/server/node_modules/better-sqlite3/build/Release/obj",
    "apps/server/node_modules/better-sqlite3/build/Release/obj.target",
    "apps/server/node_modules/better-sqlite3/build/Release/sqlite3.a",
    "apps/server/node_modules/better-sqlite3/build/deps",
    "apps/server/node_modules/better-sqlite3/build/obj.target",
    "apps/server/node_modules/better-sqlite3/build/Makefile",
    "apps/server/node_modules/better-sqlite3/build/better_sqlite3.target.mk",
    "apps/server/node_modules/better-sqlite3/build/binding.Makefile",
    "apps/server/node_modules/better-sqlite3/build/config.gypi",
    "apps/server/node_modules/better-sqlite3/build/gyp-mac-tool",
    "apps/server/node_modules/better-sqlite3/build/test_extension.target.mk",
    "apps/server/node_modules/node-pty/bin",
    "apps/server/node_modules/node-pty/prebuilds",
    "apps/server/node_modules/node-pty/build/Release/.forge-meta",
    "apps/server/node_modules/node-pty/build/Release/.deps",
    "apps/server/node_modules/node-pty/build/Release/node-addon-api",
    "apps/server/node_modules/node-pty/build/Release/obj.target",
    "apps/server/node_modules/node-pty/build/obj.target",
    "apps/server/node_modules/node-pty/build/Makefile",
    "apps/server/node_modules/node-pty/build/binding.Makefile",
    "apps/server/node_modules/node-pty/build/config.gypi",
    "apps/server/node_modules/node-pty/build/gyp-mac-tool",
    "apps/server/node_modules/node-pty/build/pty.target.mk",
    "apps/server/node_modules/node-pty/build/spawn-helper.target.mk",
    // The passkey bridge's Intel build and sources; only its Apple Silicon
    // prebuild is loaded.
    "apps/desktop/node_modules/objc-js/prebuilds/darwin-x64",
    "apps/desktop/node_modules/objc-js/src",
  ]) {
    await remove(resolve(stageRoot, path), { recursive: true, force: true });
  }
}

export async function stripNativeDebugMetadata(
  stageRoot: string,
  strip: (path: string) => Promise<void> = stripMachODebugMetadata,
  relativePaths: ReadonlyArray<string> = nativePayloadsToStrip("darwin"),
): Promise<void> {
  for (const path of relativePaths) {
    await strip(resolve(stageRoot, path));
  }
}

export function nativePayloadsToStrip(
  platform: DesktopPackageTarget["platform"],
): ReadonlyArray<string> {
  if (platform === "win32") return [];
  // node-pty only builds spawn-helper on macOS; Linux uses forkpty.
  if (platform === "darwin") {
    return [
      "apps/server/node_modules/node-pty/build/Release/pty.node",
      "apps/server/node_modules/node-pty/build/Release/spawn-helper",
    ];
  }
  return ["apps/server/node_modules/node-pty/build/Release/pty.node"];
}

async function stripMachODebugMetadata(path: string): Promise<void> {
  await new Promise<void>((resolvePromise, reject) => {
    execFile("/usr/bin/strip", ["-S", path], (error) => {
      if (error === null) resolvePromise();
      else reject(new Error("Packaged native runtime debug metadata could not be stripped."));
    });
  });
}

async function stripElfDebugMetadata(path: string): Promise<void> {
  await new Promise<void>((resolvePromise, reject) => {
    execFile("strip", ["--strip-debug", path], (error) => {
      if (error === null) {
        resolvePromise();
        return;
      }
      // Name the tool and target so a missing binutils install is actionable.
      reject(
        new Error(
          `Packaged native runtime debug metadata could not be stripped for ${path}: ${error.message}. Install binutils.`,
        ),
      );
    });
  });
}

export function nativeDebugStripForPlatform(
  platform: "darwin" | "linux",
): (path: string) => Promise<void> {
  return platform === "darwin" ? stripMachODebugMetadata : stripElfDebugMetadata;
}

export function packagedBundlePath(
  requiredPath: string,
  identity: DesktopIdentity = desktopIdentity("stable"),
): string {
  if (requiredPath.startsWith(`${identity.productName}.app/`)) return requiredPath;
  if (requiredPath.startsWith("Octant.app/"))
    return `${identity.productName}.app/${requiredPath.slice("Octant.app/".length)}`;
  return `${identity.productName}.app/Contents/Resources/app/${requiredPath}`;
}

export function packagedLinuxBundlePath(
  requiredPath: string,
  packageDirectoryName: string,
): string {
  return `${packageDirectoryName}/resources/app/${requiredPath}`;
}

export interface PackagedPayloadEntry {
  readonly path: string;
  readonly content?: string;
}

export interface ObservedChildProcess {
  readonly exitCode: number | null;
  readonly signalCode: string | null;
  readonly once: (event: "exit", listener: () => void) => unknown;
  readonly off?: (event: "exit", listener: () => void) => unknown;
}

export async function waitForChildExit(
  child: ObservedChildProcess,
  timeoutMs: number,
): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((resolve, reject) => {
    const onExit = () => finish(resolve);
    const timeout = setTimeout(
      () => finish(() => reject(new Error(`Child process did not exit within ${timeoutMs}ms.`))),
      timeoutMs,
    );
    const finish = (complete: () => void) => {
      clearTimeout(timeout);
      child.off?.("exit", onExit);
      complete();
    };
    child.once("exit", onExit);
    if (child.exitCode !== null || child.signalCode !== null) finish(resolve);
  });
}

export function createActivateAppleScript(appPath: string): string {
  return `tell application "${escapeAppleScriptString(appPath)}" to activate`;
}

export function createQuitAppleScript(appPath: string): string {
  return `tell application "${escapeAppleScriptString(appPath)}" to quit`;
}

function escapeAppleScriptString(appPath: string): string {
  const escapedPath = appPath.replaceAll("\\", "\\\\").replaceAll('"', '\\"');
  return escapedPath;
}

function flavorIconPath(path: string, identity: DesktopIdentity): string {
  if (identity.flavor !== "nightly") return path;
  if (path === "apps/desktop/resources/icon.png") return "apps/desktop/resources/icon-nightly.png";
  if (path === "apps/desktop/resources/icon.icns")
    return "apps/desktop/resources/icon-nightly.icns";
  return path;
}

export function createPackagerOptions(
  dir: string,
  out: string,
  version: string,
  target: DesktopPackageTarget = DESKTOP_PACKAGE_TARGETS["darwin-arm64"],
  identity: DesktopIdentity = desktopIdentity("stable"),
  download?: ElectronPackagerDownload,
): PackagerOptions {
  resolveDesktopPackageFlavor({ OCTANT_PACKAGE_FLAVOR: identity.flavor }, version);
  return {
    appBundleId: identity.bundleId,
    // Windows PE resources require numeric components.
    appVersion: target.platform === "win32" ? version.replace(/-.*/, "") : version,
    arch: target.arch,
    // ASAR matches globs containing a slash against the absolute staging path,
    // where ** skips hidden TMPDIR ancestors. Match basenames here and enforce
    // the full archive paths in readDesktopArchive.
    asar:
      target.platform === "darwin"
        ? {
            unpack: `{${desktopUnpackedFiles()
              .map((path) => basename(path))
              .join(",")}}`,
          }
        : false,
    // Both apps keep the worker host tree out of the trusted archive: Nightly
    // runs this same host for its own test data.
    ...(target.platform === "darwin" ? { ignore: /^\/apps\/server(?:\/|$)/ } : {}),
    dir,
    electronVersion: ELECTRON_VERSION,
    ...(download === undefined ? {} : { download }),
    // macOS terminates a process that opens the microphone without this
    // string in its Info.plist; the dictation control asks for the microphone
    // only when the person presses it, and this is the sentence the system
    // permission prompt shows.
    ...(target.platform === "darwin"
      ? {
          extendInfo: {
            OctantDesktopEntryPolicy: "sealed-main-v1",
            ...(identity.flavor === "stable" ? { OctantHostLaunchPolicy: "host-only-v1" } : {}),
            // The bundled Simulator accessibility and camera tools need
            // macOS 15, so the app declares it rather than launching where
            // they fail.
            LSMinimumSystemVersion: "15.0",
            NSMicrophoneUsageDescription:
              "Octant uses the microphone to dictate a message when you press the microphone button.",
          },
        }
      : {}),
    ...(target.platform === "win32"
      ? {
          win32metadata: { CompanyName: WINDOWS_COMPANY_NAME },
          // Packager writes the PE appVersion into the copied package.json
          // after sanitizing it. Restore the preview or candidate suffix
          // before Electron reads the version and verifies the app's flavor.
          afterInitialize: [
            async ({ buildPath }: HookFunctionArgs) => {
              const path = join(buildPath, "package.json");
              const manifest = JSON.parse(await readFile(path, "utf8")) as Readonly<
                Record<string, unknown>
              >;
              if (manifest.version !== version) await writeJson(path, { ...manifest, version });
            },
          ],
        }
      : {
          icon: resolve(
            dir,
            flavorIconPath(
              target.platform === "darwin"
                ? "apps/desktop/resources/icon.icns"
                : "apps/desktop/resources/icon.png",
              identity,
            ),
          ),
        }),
    name: identity.productName,
    out,
    overwrite: true,
    platform: target.platform,
    prune: false,
    protocols: [{ name: `${identity.productName} Code links`, schemes: [identity.scheme] }],
  };
}

export function createNativeRebuildOptions(
  stageRoot: string,
  target: DesktopPackageTarget = DESKTOP_PACKAGE_TARGETS["darwin-arm64"],
): RebuildOptions {
  return {
    arch: target.arch,
    buildPath: resolve(stageRoot, "apps/server"),
    electronVersion: ELECTRON_VERSION,
    force: true,
    onlyModules: ["better-sqlite3", "node-pty"],
  };
}

export interface LinuxNativeToolchain {
  readonly CC: string;
  readonly CXX: string;
}

/**
 * Electron's V8 headers declare deprecated classes as
 * `class [[deprecated]] __attribute__((visibility)) Name`, an attribute
 * ordering GCC 12 and earlier rejects ("expected identifier before
 * '__attribute__'"). V8 is upstream-tested on clang, so clang is preferred;
 * GCC 13 is the oldest GCC that accepts the ordering. Versioned binaries are
 * probed before the bare names so a stale default `clang`/`g++` does not win
 * over a newer versioned install.
 */
const LINUX_NATIVE_TOOLCHAIN_CANDIDATES: ReadonlyArray<{
  readonly cc: string;
  readonly cxx: string;
  readonly minimumMajor: number;
}> = [
  { cc: "clang-19", cxx: "clang++-19", minimumMajor: 14 },
  { cc: "clang-18", cxx: "clang++-18", minimumMajor: 14 },
  { cc: "clang-17", cxx: "clang++-17", minimumMajor: 14 },
  { cc: "clang-16", cxx: "clang++-16", minimumMajor: 14 },
  { cc: "clang-15", cxx: "clang++-15", minimumMajor: 14 },
  { cc: "clang-14", cxx: "clang++-14", minimumMajor: 14 },
  { cc: "clang", cxx: "clang++", minimumMajor: 14 },
  { cc: "gcc-14", cxx: "g++-14", minimumMajor: 13 },
  { cc: "gcc-13", cxx: "g++-13", minimumMajor: 13 },
  { cc: "gcc", cxx: "g++", minimumMajor: 13 },
];

/**
 * Pick the C/C++ pair node-gyp uses to rebuild native modules on Linux.
 *
 * node-gyp reads `CC`/`CXX` from the process environment and @electron/rebuild
 * offers no env passthrough, so the caller applies the returned pair around the
 * rebuild. An explicit `CC`/`CXX` pair already in the environment wins
 * unchanged — an override is meaningless if the caller can only fix one half.
 * Throws when no candidate is installed so a missing toolchain fails before the
 * multi-minute staging rebuild rather than inside it.
 */
export function resolveLinuxNativeToolchain(
  environment: Record<string, string | undefined> = process.env,
  which: (command: string) => string | null = resolveNodeWhich,
  compilerMajorVersion: (command: string) => number | undefined = probeCompilerMajorVersion,
): LinuxNativeToolchain {
  const configuredCC = environment.CC?.trim();
  const configuredCXX = environment.CXX?.trim();
  if (configuredCC && configuredCXX) {
    return { CC: configuredCC, CXX: configuredCXX };
  }
  for (const candidate of LINUX_NATIVE_TOOLCHAIN_CANDIDATES) {
    if (which(candidate.cc) === null || which(candidate.cxx) === null) continue;
    const major = compilerMajorVersion(candidate.cxx);
    if (major !== undefined && major >= candidate.minimumMajor) {
      return { CC: candidate.cc, CXX: candidate.cxx };
    }
  }
  throw new Error(
    "Packaging for Linux needs clang or GCC 13+ to compile Electron's V8 " +
      "headers; earlier GCC rejects their attribute ordering. Install clang " +
      "(apt-get install clang) or set CC/CXX to a C++20-capable toolchain.",
  );
}

function probeCompilerMajorVersion(command: string): number | undefined {
  try {
    const banner = execFileSync(command, ["--version"], { encoding: "utf8" });
    const versions = [...banner.matchAll(/ (\d+)\.\d+\.\d+/g)];
    const last = versions[versions.length - 1];
    return last === undefined ? undefined : Number(last[1]);
  } catch {
    return undefined;
  }
}

/**
 * better-sqlite3 13 carries a prebuilt binary for each platform, and its
 * binding.gyp builds nothing while the host's is present, so a rebuild would
 * leave no `build/Release/better_sqlite3.node`. Removing them first keeps the
 * desktop's copy compiled from the staged source against the pinned Electron,
 * as before, and keeps the other platforms' binaries out of the app.
 */
const PREBUILDS_REPLACED_BY_REBUILD = [
  "apps/server/node_modules/better-sqlite3/prebuilds",
] as const;

async function rebuildNativeModules(
  stageRoot: string,
  target: DesktopPackageTarget,
): Promise<void> {
  for (const path of PREBUILDS_REPLACED_BY_REBUILD)
    await rm(resolve(stageRoot, path), { recursive: true, force: true });
  const options = createNativeRebuildOptions(stageRoot, target);
  if (target.platform !== "linux") {
    await rebuild(options);
    return;
  }
  await withLinuxNativeToolchain(() => rebuild(options));
}

/** Runs a node-gyp build with the C/C++ pair Electron's V8 headers accept. */
async function withLinuxNativeToolchain(build: () => Promise<void>): Promise<void> {
  const toolchain = resolveLinuxNativeToolchain();
  const previousCC = process.env.CC;
  const previousCXX = process.env.CXX;
  process.env.CC = toolchain.CC;
  process.env.CXX = toolchain.CXX;
  try {
    await build();
  } finally {
    if (previousCC === undefined) {
      delete process.env.CC;
    } else {
      process.env.CC = previousCC;
    }
    if (previousCXX === undefined) {
      delete process.env.CXX;
    } else {
      process.env.CXX = previousCXX;
    }
  }
}

const ROOT_WORKSPACE_CATALOG = (
  JSON.parse(readFileSync(fileURLToPath(new URL("../package.json", import.meta.url)), "utf8")) as {
    readonly workspaces: { readonly catalog: Readonly<Record<string, string>> };
  }
).workspaces.catalog;

function catalogDependencyVersion(name: string): string {
  const version = ROOT_WORKSPACE_CATALOG[name];
  if (version === undefined) {
    throw new Error(`Root workspace catalog is missing ${name}.`);
  }
  return version;
}

export function createServerRuntimeManifest() {
  return {
    name: "@octant/server-runtime",
    private: true,
    type: "module",
    dependencies: {
      "@1password/sdk": catalogDependencyVersion("@1password/sdk"),
      "@anthropic-ai/claude-agent-sdk": catalogDependencyVersion("@anthropic-ai/claude-agent-sdk"),
      "@opencode-ai/sdk": catalogDependencyVersion("@opencode-ai/sdk"),
      "better-sqlite3": catalogDependencyVersion("better-sqlite3"),
      "node-pty": catalogDependencyVersion("node-pty"),
      "playwright-core": catalogDependencyVersion("playwright-core"),
      yaml: catalogDependencyVersion("yaml"),
    },
  } as const;
}

export function validatePackagedPayload(
  entries: ReadonlyArray<PackagedPayloadEntry>,
  target: DesktopPackageTarget = DESKTOP_PACKAGE_TARGETS["darwin-arm64"],
  identity: DesktopIdentity = desktopIdentity("stable"),
): void {
  const paths = new Set(entries.map((entry) => entry.path));
  const required = [
    ...REQUIRED_STAGED_PACKAGED_FILES.map((path) => flavorIconPath(path, identity)),
    ...(identity.flavor === "nightly" ? REQUIRED_NIGHTLY_STAGED_PACKAGED_FILES : []),
    ...(target.platform === "darwin" ? [REQUIRED_DARWIN_PTY_HELPER_FILE] : []),
    ...(target.platform === "win32" ? REQUIRED_WINDOWS_PTY_FILES : []),
    ...bundledLanguageServerPaths(target, "apps/server/node_modules"),
  ];
  const desktopRuntimes = new Set<string>([
    ...REQUIRED_STAGED_PACKAGED_FILES,
    ...(identity.flavor === "nightly" ? REQUIRED_NIGHTLY_STAGED_PACKAGED_FILES : []),
  ]);
  for (const requiredPath of required) {
    if (!paths.has(requiredPath)) throw new Error(`Packaged payload is missing ${requiredPath}.`);
  }

  for (const entry of entries) {
    if (
      entry.path === "apps/desktop/dist/entry.mjs" &&
      entry.content !== undefined &&
      Buffer.byteLength(entry.content, "utf8") > MAX_DESKTOP_BOOTSTRAP_BYTES
    ) {
      throw new Error(
        `Packaged desktop launch bootstrap exceeds ${MAX_DESKTOP_BOOTSTRAP_BYTES} bytes.`,
      );
    }
    if (FORBIDDEN_PACKAGED_EXECUTABLE_PATTERNS.some((pattern) => pattern.test(entry.path))) {
      throw new Error(`Packaged payload contains SDK-bundled Claude executable ${entry.path}.`);
    }
    if (isForbiddenPath(entry.path)) {
      throw new Error(`Packaged payload contains forbidden packaged path ${entry.path}.`);
    }
    if (entry.content !== undefined && containsForbiddenIdentity(entry.content)) {
      throw new Error(`Packaged payload contains forbidden product identity in ${entry.path}.`);
    }
    if (isNightlyClientHarness(entry)) {
      throw new Error(
        `Packaged payload contains the Nightly client smoke harness in ${entry.path}.`,
      );
    }
    if (
      /^apps\/desktop\/dist\/[^/]+\.(?:cjs|mjs)$/.test(entry.path) &&
      !desktopRuntimes.has(entry.path)
    ) {
      throw new Error(`Packaged payload contains unexpected desktop runtime ${entry.path}.`);
    }
  }
  validateBundledInternalRuntime(entries);
  validateSandboxedPreloads(entries);
  validateCodeWebAssets(entries.map((entry) => entry.path));
}

const UNRESOLVED_INTERNAL_RUNTIME_IMPORT =
  /\bfrom\s*["']@octant\/|\b(?:import|require)\s*(?:\(\s*)?["']@octant\//;

export function validateBundledInternalRuntime(entries: ReadonlyArray<PackagedPayloadEntry>): void {
  for (const entry of entries) {
    if (entry.content === undefined || !UNRESOLVED_INTERNAL_RUNTIME_IMPORT.test(entry.content)) {
      continue;
    }
    throw new Error(
      `Packaged payload contains an unresolved internal runtime import in ${entry.path}.`,
    );
  }
}

const SANDBOXED_PRELOAD_PATHS = new Set(
  [
    DESKTOP_PRELOAD_FILENAME,
    BROWSER_EDITABLE_PRELOAD_FILENAME,
    BROWSER_PASSKEY_BRIDGE_PRELOAD_FILENAME,
    BROWSER_FIDO_PROMPT_PRELOAD_FILENAME,
    CODE_APPROVAL_PRELOAD_FILENAME,
    CANVAS_PROTOTYPE_PRELOAD_FILENAME,
    EXTENSION_BRIDGE_PRELOAD_FILENAME,
  ].map((filename) => `apps/desktop/dist/${filename}`),
);
const PRELOAD_REQUIRE = /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g;

/**
 * Every Octant window runs its preload sandboxed, where `require` resolves
 * electron and nothing else. A preload that requires any other module throws
 * before it exposes its bridge: an external `effect` import once left every
 * window without its launch credential, stuck on "Open Octant from the
 * desktop app".
 */
export function validateSandboxedPreloads(entries: ReadonlyArray<PackagedPayloadEntry>): void {
  for (const entry of entries) {
    if (entry.content === undefined || !SANDBOXED_PRELOAD_PATHS.has(entry.path)) continue;
    for (const match of entry.content.matchAll(PRELOAD_REQUIRE)) {
      if (match[1] !== "electron") {
        throw new Error(`Sandboxed preload ${entry.path} loads ${match[1]}, which it cannot.`);
      }
    }
  }
}

export function createDesktopRuntimeManifest(
  version: string,
  identity: DesktopIdentity = desktopIdentity("stable"),
  /** Present only when a Stable build is signed with a profile that authorizes the group. */
  passkeys?: Pick<PasskeySigning, "keychainGroup" | "systemPasskeys">,
) {
  resolveDesktopPackageFlavor({ OCTANT_PACKAGE_FLAVOR: identity.flavor }, version);
  if (passkeys !== undefined && identity.flavor !== "stable")
    throw new Error("Only Stable keeps passkeys.");
  return {
    name: "@octant/desktop-runtime",
    private: true,
    type: "module",
    version,
    productName: identity.productName,
    octantDesktopFlavor: identity.flavor,
    // The desktop main process configures Touch ID with this group, and
    // serves no passkey without it.
    ...(passkeys === undefined ? {} : { octantPasskeyKeychainGroup: passkeys.keychainGroup }),
    // Top pages in Stable windows then send passkey requests to the system sheet.
    ...(passkeys?.systemPasskeys === true ? { octantSystemPasskeys: true } : {}),
    main: "apps/desktop/dist/entry.mjs",
  };
}

export async function stageDesktopRuntime(
  repositoryRoot: string,
  stageRoot: string,
  target: DesktopPackageTarget = DESKTOP_PACKAGE_TARGETS["darwin-arm64"],
  version: string = resolveReleaseVersion(process.env),
  identity: DesktopIdentity = desktopIdentity(resolveDesktopPackageFlavor(process.env, version)),
  passkeys?: PasskeySigning,
): Promise<void> {
  await rm(stageRoot, { recursive: true, force: true });
  await mkdir(stageRoot, { recursive: true });

  await copyBuiltDirectory(repositoryRoot, stageRoot, "apps/desktop/dist");
  await rm(resolve(stageRoot, "apps/desktop/dist/native"), { recursive: true, force: true });
  if (identity.flavor !== "nightly") {
    await rm(resolve(stageRoot, "apps/desktop/dist", NIGHTLY_CLIENT_RUNTIME_FILENAME), {
      force: true,
    });
  }
  await cp(
    resolve(repositoryRoot, "apps/desktop/resources"),
    resolve(stageRoot, "apps/desktop/resources"),
    {
      recursive: true,
      filter: (path) => {
        const filename = relative(resolve(repositoryRoot, "apps/desktop/resources"), path);
        const excluded =
          identity.flavor === "nightly"
            ? ["icon.png", "icon.icns"]
            : ["icon-nightly.png", "icon-nightly.icns"];
        return !excluded.includes(filename);
      },
    },
  );
  await copyBuiltDirectory(repositoryRoot, stageRoot, "apps/server/dist");
  await copyBuiltDirectory(repositoryRoot, stageRoot, "apps/web/dist");

  await writeJson(
    join(stageRoot, "package.json"),
    createDesktopRuntimeManifest(version, identity, passkeys),
  );
  await writeJson(join(stageRoot, "apps/server/package.json"), createServerRuntimeManifest());
  if (target.platform === "win32") {
    await cp(join(repositoryRoot, "LICENSE"), join(stageRoot, "LICENSE"));
  }

  await stageExternalRuntimePackages(repositoryRoot, stageRoot);
  await stageBundledLanguageServer({
    repositoryRoot,
    destinationNodeModules: resolve(stageRoot, "apps/server/node_modules"),
    target,
  });
  await stageExternalRuntimePackages(
    repositoryRoot,
    stageRoot,
    DESKTOP_RUNTIME_PACKAGES,
    "desktop",
  );
  if (target.platform === "darwin")
    await stageExternalRuntimePackages(
      repositoryRoot,
      stageRoot,
      ["@trycua/cua-driver", "@trycua/cua-driver-darwin-arm64"],
      "desktop",
    );
  // macOS system passkeys: the native sheet module, loaded by dynamic import
  // only for a ceremony. The public-suffix list (`tldts`) is staged on every
  // desktop platform via DESKTOP_RUNTIME_PACKAGES for FIDO RP ID checks.
  if (target.platform === "darwin")
    await stageExternalRuntimePackages(
      repositoryRoot,
      stageRoot,
      SYSTEM_PASSKEY_PACKAGES,
      "desktop",
    );
  await rebuildNativeModules(stageRoot, target);
  await pruneUnusedNativePayloads(stageRoot);
  if (target.platform !== "win32") {
    await stripNativeDebugMetadata(
      stageRoot,
      nativeDebugStripForPlatform(target.platform),
      nativePayloadsToStrip(target.platform),
    );
  }

  validatePackagedPayload(await collectPayloadEntries(stageRoot), target, identity);
  await validatePackagedRuntimeImports(stageRoot);
  await validatePackagedRuntimeImports(stageRoot, DESKTOP_RUNTIME_PACKAGES, "apps/desktop");
  if (target.platform === "darwin")
    await validatePackagedRuntimeImports(stageRoot, SYSTEM_PASSKEY_PACKAGES, "apps/desktop");
}

/** Desktop dependencies staged into `apps/desktop/node_modules` on every platform. */
export const DESKTOP_RUNTIME_PACKAGES = ["@1password/sdk", "effect", "tldts"] as const;

/** macOS-only native desktop dependencies the system passkey sheet loads at run time. */
export const SYSTEM_PASSKEY_PACKAGES = ["electron-webauthn"] as const;

// The check loads native modules that were rebuilt moments earlier, and macOS
// holds the first load of newly written native code before any of it runs. On a
// loaded Mac mini on 2026-12-15, a fresh copy of the computer-use driver took
// 12 s and 69 s to answer for the first time, and a packaging run failed at this
// check, then limited to 10 s, right after the native rebuild.
const RUNTIME_IMPORT_TIMEOUT_MS = 120_000;

export async function validatePackagedRuntimeImports(
  stageRoot: string,
  imports: ReadonlyArray<string> = PACKAGED_RUNTIME_IMPORTS,
  runtimePath = "apps/server",
): Promise<void> {
  // The WebAssembly decoder proves itself the way the server uses it: the
  // staged `.wasm` is found beside its glue and decodes an image, so a
  // package whose binary did not stage fails here, not only at an import.
  const webp = imports.includes("@jsquash/webp")
    ? `,(async () => {
        const decoder = await import("@jsquash/webp/decode.js");
        const { createRequire } = await import("node:module");
        const { readFileSync } = await import("node:fs");
        const wasm = createRequire(process.cwd() + "/package.json").resolve(
          "@jsquash/webp/codec/dec/webp_dec.wasm",
        );
        await decoder.init({ wasmBinary: readFileSync(wasm).buffer });
        const bytes = new Uint8Array(
          Buffer.from(
            "UklGRjIAAABXRUJQVlA4ICYAAABwAQCdASoBAAEAAMASJZQCdAFAAAD+/qV09a8/ciVHBskU12AAAA==",
            "base64",
          ),
        );
        const image = await decoder.default(bytes.buffer);
        if (image.width !== 1 || image.height !== 1)
          throw new Error("the staged WebP decoder read a different image");
      })()`
    : "";
  const probe = imports.map((packageName) => `import(${JSON.stringify(packageName)})`).join(",");
  const nodeExecutable = resolveNodeExecutable();
  await new Promise<void>((resolvePromise, reject) => {
    execFile(
      nodeExecutable,
      ["--input-type=module", "--eval", `await Promise.all([${probe}${webp}])`],
      {
        cwd: resolve(stageRoot, runtimePath),
        env:
          process.platform === "win32"
            ? {
                PATH: process.env.PATH ?? "",
                ...(process.env.SystemRoot === undefined
                  ? {}
                  : { SystemRoot: process.env.SystemRoot }),
              }
            : { PATH: "/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/exec-daemon" },
        timeout: RUNTIME_IMPORT_TIMEOUT_MS,
      },
      (error) => {
        if (error === null) resolvePromise();
        else
          reject(
            new Error(
              error.killed
                ? `Packaged server runtime imports did not resolve under Node within ${RUNTIME_IMPORT_TIMEOUT_MS / 1000} s.`
                : "Packaged server runtime imports did not resolve under Node.",
            ),
          );
      },
    );
  });
}

/**
 * Resolve a real Node binary for the packaged-import probe.
 *
 * The probe must run under Node, not Bun. ADE Linux hosts often expose Node
 * only as `/exec-daemon/node`, so a hard-coded `/usr/bin/env node` with a
 * macOS-centric PATH fails closed before staging finishes.
 *
 * Default `which` uses Bun when the packaging script runs under Bun. Under
 * vitest (Node workers on macOS CI) Bun is absent, so fall through to the
 * current Node `process.execPath` and then fixed install locations — never
 * evaluate bare `Bun.which` as a default argument.
 */
export function resolveNodeExecutable(
  which: (command: string) => string | null = resolveNodeWhich,
  environment: Record<string, string | undefined> = process.env,
  exists: (path: string) => boolean = existsSync,
  execPath: string = process.execPath,
): string {
  const configured = (environment.OCTANT_NODE_BINARY ?? "").trim();
  if (configured !== "") return configured;
  const fromPath = which("node");
  if (fromPath !== null) return fromPath;
  if (isNodeExecutablePath(execPath) && exists(execPath)) return execPath;
  for (const candidate of NODE_EXECUTABLE_CANDIDATES) {
    if (exists(candidate)) return candidate;
  }
  throw new Error("Packaged runtime import probe requires Node on PATH (or OCTANT_NODE_BINARY).");
}

const NODE_EXECUTABLE_CANDIDATES = [
  "/usr/bin/node",
  "/bin/node",
  "/usr/local/bin/node",
  "/opt/homebrew/bin/node",
  "/exec-daemon/node",
] as const;

function resolveNodeWhich(command: string): string | null {
  const bunGlobal = (globalThis as { Bun?: { which?: (name: string) => string | null } }).Bun;
  return bunGlobal?.which?.(command) ?? null;
}

function isNodeExecutablePath(path: string): boolean {
  const base = basename(path);
  return base === "node" || base === "node.exe";
}

const STREAMED_BUILD_OUTPUT = ["--log-order=stream", "--output-logs=full"] as const;

export async function buildPackagedApps(
  repositoryRoot: string,
  run: (argv: ReadonlyArray<string>, options: { cwd: string }) => Promise<void> = (argv, options) =>
    runCommand(argv, options),
): Promise<void> {
  // Packaging assembles whatever the apps' dist/ directories already hold, and
  // stale output ships silently: a server bundle predating the checkout once
  // made every provider turn in the packaged app fail. Build first so the
  // artifact always matches the checkout it claims to be. Turbo's output is
  // streamed as each task writes it: on a GitHub runner turbo groups a task's
  // output and prints it only once the task ends, and Windows packaging runs
  // that failed mid-build (November 2026) printed no output from the task
  // that failed, only turbo's exit code.
  await run([process.execPath, "run", "build", ...STREAMED_BUILD_OUTPUT], { cwd: repositoryRoot });
}

export const PACKAGE_SKIP_BUILD_ENVIRONMENT_VARIABLE = "OCTANT_PACKAGE_SKIP_BUILD";

async function packageDesktop(repositoryRoot: string): Promise<{
  readonly target: DesktopPackageTarget;
  readonly artifactPath: string;
  readonly portableDirectoryPath?: string;
  /** The passkey signing the staged manifest was written for. */
  readonly passkeys?: PasskeySigning;
}> {
  if (process.env[PACKAGE_SKIP_BUILD_ENVIRONMENT_VARIABLE] !== "1") {
    await buildPackagedApps(repositoryRoot);
  }
  const target = resolveDesktopPackageTarget(process.env);
  if (target.platform === "darwin") {
    const { artifactPath, passkeys } = await packageDarwinDesktop(repositoryRoot, target);
    return { target, artifactPath, ...(passkeys === undefined ? {} : { passkeys }) };
  }
  if (target.platform === "win32") return packageWindowsDesktop(repositoryRoot, target);
  return await packageLinuxDesktop(repositoryRoot, target);
}

/** Portable Windows QA output; no release feed or confinement capability is granted. */
async function packageWindowsDesktop(
  repositoryRoot: string,
  target: DesktopPackageTarget,
): Promise<{
  readonly target: DesktopPackageTarget;
  readonly artifactPath: string;
  readonly portableDirectoryPath: string;
}> {
  const version = resolveReleaseVersion(process.env);
  const flavor = resolveDesktopPackageFlavor(process.env, version);
  const identity = desktopIdentity(flavor);
  const prebuiltNativeDirectory = resolveQaWindowsPrebuiltNativeDirectory({
    flavor,
    environment: process.env,
  });
  const outRoot = resolve(repositoryRoot, "out");
  const stageRoot = join(outRoot, STAGE_DIRECTORY);
  const packagerRoot = join(outRoot, PACKAGER_DIRECTORY);
  const packageName = `${identity.productName}-${target.id}`;
  const packageDirectory = join(outRoot, packageName);
  const archivePath = join(outRoot, `${identity.productName}-${version}-${target.id}.zip`);
  await mkdir(outRoot, { recursive: true });
  await stageDesktopRuntime(repositoryRoot, stageRoot, target, version, identity);
  await rm(packagerRoot, { recursive: true, force: true });
  // The installed dependency's checksum table, as the macOS and Linux
  // packages use. Without it the packager fetched Electron's checksum file
  // from its release page on every Windows package, and that one fetch
  // failed three hosted runs on 30 November 2026 ("jwt:expired" from the
  // release host) with the Electron archive itself already in the cache.
  const download = electronDownloadForTarget(repositoryRoot, target);
  const directories = await packager(
    createPackagerOptions(stageRoot, packagerRoot, version, target, identity, download),
  );
  const directory = directories[0];
  if (directories.length !== 1 || directory === undefined) {
    throw new Error("Expected one packaged Windows desktop directory.");
  }
  await rm(packageDirectory, { recursive: true, force: true });
  await rename(directory, packageDirectory);
  await rm(packagerRoot, { recursive: true, force: true });
  const nativeDirectory = join(packageDirectory, "resources", "native");
  await buildWindowsNativeArtifacts(
    nativeDirectory,
    prebuiltNativeDirectory === undefined
      ? undefined
      : { prebuiltDirectory: prebuiltNativeDirectory },
  );
  const payload = join(packageDirectory, "resources", "app");
  validatePackagedPayload(await collectPayloadEntries(payload), target, identity);
  await access(join(payload, "LICENSE"));
  await access(join(packageDirectory, `${identity.productName}.exe`));
  await rm(archivePath, { force: true });
  await runCommand(["tar.exe", "-a", "-cf", archivePath, "-C", outRoot, packageName], {
    cwd: repositoryRoot,
  });
  return { target, artifactPath: archivePath, portableDirectoryPath: packageDirectory };
}

async function packageDarwinDesktop(
  repositoryRoot: string,
  target: DesktopPackageTarget,
): Promise<{ readonly artifactPath: string; readonly passkeys: PasskeySigning | undefined }> {
  const download = electronDownloadForTarget(repositoryRoot, target);
  const version = resolveReleaseVersion(process.env);
  const identity = desktopIdentity(resolveDesktopPackageFlavor(process.env, version));
  const outRoot = resolve(repositoryRoot, "out");
  const stageRoot = join(outRoot, STAGE_DIRECTORY);
  const packagerRoot = join(outRoot, PACKAGER_DIRECTORY);
  const finalApp = join(outRoot, `${identity.productName}.app`);
  // Decided before staging: the manifest names the Keychain group only when
  // the signing step will give the app that group.
  const passkeys = await resolvePackagePasskeys({
    environment: process.env,
    identity,
    run: (argv) => runCommand(argv),
    runForOutput: (argv) => runCommandForOutput(argv),
  });

  await mkdir(outRoot, { recursive: true });
  await stageDesktopRuntime(repositoryRoot, stageRoot, target, version, identity, passkeys);
  await rm(packagerRoot, { recursive: true, force: true });
  await rm(finalApp, { recursive: true, force: true });

  const packagedDirectories = await packager(
    createPackagerOptions(stageRoot, packagerRoot, version, target, identity, download),
  );
  if (packagedDirectories.length !== 1) {
    throw new Error(
      `Expected one packaged desktop directory, received ${packagedDirectories.length}.`,
    );
  }
  const packagedApp = join(packagedDirectories[0]!, `${identity.productName}.app`);
  await rename(packagedApp, finalApp);
  await rm(packagerRoot, { recursive: true, force: true });
  // Nightly carries the host payload and its worker runtime as Octant does;
  // its host role starts only from its stored Data choice.
  await packageDesktopNodeRuntime({
    primaryApp: finalApp,
    temporaryRoot: join(outRoot, ".node-runtime"),
    version,
    electronVersion: ELECTRON_VERSION,
    download,
  });
  await stageHostPayload(stageRoot, finalApp);
  await validateBundleIdentity(join(finalApp, DESKTOP_NODE_RUNTIME_APP), {
    bundleId: DESKTOP_NODE_RUNTIME_BUNDLE_ID,
    productName: DESKTOP_NODE_RUNTIME_NAME,
  });

  const nativeResources = join(finalApp, "Contents/Resources/native");
  await mkdir(nativeResources, { recursive: true });
  const keychainHelper = join(nativeResources, "octant-keychain-helper");
  const codeFileHelper = join(nativeResources, "octant-code-file-helper");
  // Keep `@electron/rebuild` addons serialized on one track so shared
  // `~/.electron-gyp` header setup and SDK env probes never collide, while all
  // standalone `swiftc`/`clang` helpers and resource staging run concurrently.
  const nativeBuildResults = await Promise.allSettled([
    (async () => {
      await buildDesktopPeerStatus(join(nativeResources, DESKTOP_PEER_STATUS_FILENAME));
      await buildBrowserTextInput(join(nativeResources, BROWSER_TEXT_INPUT_FILENAME));
      await buildWindowGlass(join(nativeResources, WINDOW_GLASS_FILENAME));
    })(),
    prepareComputerUseDriver(repositoryRoot, join(nativeResources, "cua-driver")),
    prepareManagedTools(
      repositoryRoot,
      join(finalApp, "Contents/Resources/managed-tools"),
      "darwin",
    ),
    installTerminalLauncher(
      repositoryRoot,
      join(finalApp, "Contents/Resources", TERMINAL_LAUNCHER_DIRECTORY_NAME),
      identity,
    ),
    (async () => {
      if (identity.flavor === "nightly") {
        const commandDirectory = join(
          finalApp,
          "Contents/Resources",
          NIGHTLY_COMMAND_DIRECTORY_NAME,
        );
        await installNightlyCommand(repositoryRoot, commandDirectory, identity, version);
        await access(join(commandDirectory, identity.commandName), 1);
      }
    })(),
    buildKeychainHelper(
      resolve(repositoryRoot, "apps/desktop/native/keychain-helper/OctantKeychainHelper.swift"),
      keychainHelper,
    ),
    buildSandboxScope(undefined, join(nativeResources, "octant-sandbox-scope")),
    buildCodeFileHelper(
      resolve(repositoryRoot, "apps/desktop/native/code-file-helper/OctantCodeFileHelper.swift"),
      codeFileHelper,
    ),
    buildDeviceHelper(
      resolve(repositoryRoot, "apps/desktop/native/device-helper"),
      join(nativeResources, "octant-device-helper"),
    ),
    (async () => {
      // A package never quietly ships without it: a build that skipped the helper
      // would look like a Mac that cannot dictate on its own.
      if (
        (await buildSpeechHelper(undefined, join(nativeResources, "octant-speech-helper"))) !==
        "built"
      ) {
        throw new Error(
          "Packaging Octant for macOS needs an Xcode with the macOS 26 SDK installed.",
        );
      }
    })(),
    buildFidoHelper(
      resolve(repositoryRoot, "apps/desktop/native/fido-helper/OctantFidoHelper.swift"),
      join(nativeResources, "octant-fido-helper"),
    ),
  ]);
  const failedNativeBuild = nativeBuildResults.find(
    (result): result is PromiseRejectedResult => result.status === "rejected",
  );
  if (failedNativeBuild !== undefined) throw failedNativeBuild.reason;
  for (const relativePath of PACKAGED_EXECUTABLE_FILES) {
    await access(join(finalApp, packagedNativePath(`Contents/Resources/${relativePath}`)), 1);
  }
  for (const relativePath of PACKAGED_ARM64_FILES) {
    await validatePackagedArm64(
      join(finalApp, packagedNativePath(`Contents/Resources/${relativePath}`)),
    );
  }

  const packagedPayload = join(finalApp, "Contents/Resources/app");
  const archive = join(finalApp, "Contents/Resources/app.asar");
  if (existsSync(join(packagedPayload, "apps/desktop")))
    throw new Error("Physical host payload contains a loose desktop entry.");
  const archiveEntries = readDesktopArchive(
    archive,
    JSON.parse(
      execFileSync(
        "/usr/bin/plutil",
        [
          "-extract",
          "ElectronAsarIntegrity",
          "json",
          "-o",
          "-",
          join(finalApp, "Contents/Info.plist"),
        ],
        { encoding: "utf8" },
      ),
    ),
  );
  const payloadEntries = [
    ...archiveEntries,
    ...(await collectPayloadEntries(packagedPayload)).filter((entry) =>
      entry.path.startsWith("apps/server/"),
    ),
  ];
  validatePackagedPayload(payloadEntries, target, identity);
  const bundleEntries = await collectPayloadEntries(outRoot);
  const bundlePaths = new Set([
    ...bundleEntries.map((entry) => {
      const prefix = `${identity.productName}.app/Contents/Resources/app.asar.unpacked/`;
      if (entry.path.startsWith(prefix)) {
        const payload = entry.path.slice(prefix.length);
        if (!new Set(desktopUnpackedFiles()).has(payload))
          throw new Error(`Unexpected loose desktop native payload: ${payload}.`);
        return entry.path.replace("/app.asar.unpacked/", "/app/");
      }
      return entry.path;
    }),
    ...archiveEntries.map(
      (entry) => `${identity.productName}.app/Contents/Resources/app/${entry.path}`,
    ),
  ]);
  validateNativePayloadAllowlist(selectFinalBundlePaths([...bundlePaths], identity), identity);
  for (const requiredPath of REQUIRED_PACKAGED_FILES) {
    if (identity.flavor === "nightly" && requiredPath.endsWith("/terminal-launcher/octant.mjs"))
      continue;
    if (!bundlePaths.has(packagedBundlePath(flavorIconPath(requiredPath, identity), identity)))
      throw new Error(`Packaged bundle is missing ${requiredPath}.`);
  }
  for (const commandPath of REQUIRED_DARWIN_NIGHTLY_COMMAND_FILES) {
    const present = bundlePaths.has(packagedBundlePath(commandPath, identity));
    if (identity.flavor === "nightly" && !present)
      throw new Error(`Packaged bundle is missing ${commandPath}.`);
    if (identity.flavor === "stable" && present)
      throw new Error(`Octant must not ship ${commandPath}.`);
  }
  for (const forbiddenPath of FORBIDDEN_PACKAGED_FILES) {
    if (bundlePaths.has(packagedBundlePath(forbiddenPath, identity)))
      throw new Error(`Packaged bundle contains duplicate helper path ${forbiddenPath}.`);
  }
  validatePackagedRendererPolicy(
    archiveEntries.find((entry) => entry.path === "apps/web/dist/index.html")?.content ?? "",
  );
  await validateRuntimeFrameworkIndependence(finalApp, join(finalApp, DESKTOP_NODE_RUNTIME_APP));
  await prepareDesktopRuntimeFuses(finalApp);
  await validateRuntimeFrameworkIndependence(finalApp, join(finalApp, DESKTOP_NODE_RUNTIME_APP));
  await validateNodeRuntimeFuses(join(finalApp, DESKTOP_NODE_RUNTIME_APP));
  await validateBundleIdentity(finalApp, identity);
  await stampBundleBuildDate(finalApp);
  return { artifactPath: finalApp, passkeys };
}

/**
 * Electron's darwin zip dates every entry, the .app directory included,
 * 1980-01-01, and the packager keeps those dates. Packaging only writes below
 * Contents/, so Finder showed January 1, 1980 as the installed app's Date
 * Modified. The release zip and the disk image copy keep the date set here.
 */
export async function stampBundleBuildDate(
  appPath: string,
  packagedAt: Date = new Date(),
): Promise<void> {
  await utimes(appPath, packagedAt, packagedAt);
}

/**
 * Package the Linux peer Machine as an AppImage (and keep the portable
 * electron-packager directory beside it for inspection).
 *
 * Darwin helpers are never built here: Secret Service is host-runtime. The
 * image is not code-signed; in-app update still requires the signed feed.
 */
async function packageLinuxDesktop(
  repositoryRoot: string,
  target: DesktopPackageTarget,
): Promise<{
  readonly target: DesktopPackageTarget;
  readonly artifactPath: string;
  readonly portableDirectoryPath: string;
}> {
  const download = electronDownloadForTarget(repositoryRoot, target);
  const version = resolveReleaseVersion(process.env);
  const identity = desktopIdentity(resolveDesktopPackageFlavor(process.env, version));
  const outRoot = resolve(repositoryRoot, "out");
  const stageRoot = join(outRoot, STAGE_DIRECTORY);
  const packagerRoot = join(outRoot, PACKAGER_DIRECTORY);
  const packageDirName = linuxPackageDirectoryName(target, identity);
  const finalPackageDir = join(outRoot, packageDirName);
  const appImagePath = join(outRoot, `${identity.productName}-${version}-${target.id}.AppImage`);

  await mkdir(outRoot, { recursive: true });
  await stageDesktopRuntime(repositoryRoot, stageRoot, target, version, identity);
  await rm(packagerRoot, { recursive: true, force: true });
  await rm(finalPackageDir, { recursive: true, force: true });
  await rm(appImagePath, { force: true });

  const packagedDirectories = await packager(
    createPackagerOptions(stageRoot, packagerRoot, version, target, identity, download),
  );
  if (packagedDirectories.length !== 1) {
    throw new Error(
      `Expected one packaged desktop directory, received ${packagedDirectories.length}.`,
    );
  }
  await rename(packagedDirectories[0]!, finalPackageDir);
  await rm(packagerRoot, { recursive: true, force: true });

  const resourcesRoot = join(finalPackageDir, "resources");
  await prepareManagedTools(repositoryRoot, join(resourcesRoot, "managed-tools"), "linux");
  await withLinuxNativeToolchain(() =>
    buildDesktopPeerLinux(join(resourcesRoot, "native", DESKTOP_PEER_LINUX_FILENAME), target.arch),
  );
  for (const relativePath of packagedLinuxExecutableFiles(target)) {
    await access(join(resourcesRoot, relativePath), 1);
  }
  for (const relativePath of packagedLinuxNativeFiles(target)) {
    await validatePackagedElf(join(resourcesRoot, relativePath), target.arch);
  }

  const packagedPayload = join(resourcesRoot, "app");
  validatePackagedPayload(await collectPayloadEntries(packagedPayload), target, identity);
  const packageEntries = await collectPayloadEntries(finalPackageDir);
  validateLinuxNativePayloadAllowlist(
    packageEntries.map((entry) => `${packageDirName}/${entry.path}`),
  );
  for (const requiredPath of REQUIRED_STAGED_PACKAGED_FILES) {
    await access(join(packagedPayload, flavorIconPath(requiredPath, identity)));
  }
  validatePackagedRendererPolicy(
    await readFile(join(packagedPayload, "apps/web/dist/index.html"), "utf8"),
  );
  await validateLinuxPackageIdentity(finalPackageDir, identity);

  const appImage = await buildLinuxAppImage({
    repositoryRoot,
    packageDirectory: finalPackageDir,
    appImagePath,
    version,
    target,
    identity,
  });
  return {
    target,
    artifactPath: appImage,
    portableDirectoryPath: finalPackageDir,
  };
}

export function createLinuxDesktopEntry(
  version: string,
  identity: DesktopIdentity = desktopIdentity("stable"),
): string {
  return [
    "[Desktop Entry]",
    "Type=Application",
    `Name=${identity.productName}`,
    `Comment=Octant desktop Machine ${version}`,
    `Exec=${identity.productName.includes(" ") ? `"${identity.productName}"` : identity.productName} %U`,
    `Icon=${identity.scheme}`,
    `MimeType=x-scheme-handler/${identity.scheme};`,
    "Categories=Development;",
    `StartupWMClass=${identity.productName}`,
    "Terminal=false",
    "",
  ].join("\n");
}

export function createLinuxAppRunScript(executableName: string): string {
  return [
    "#!/bin/sh",
    // Resolve the AppDir even when the AppImage was extracted to a temp tree.
    'SELF="$(readlink -f "$0" 2>/dev/null || printf %s "$0")"',
    'HERE="${SELF%/*}"',
    // AppImage FUSE mounts are nosuid. Chromium must establish its own
    // sandbox or refuse launch; a separate unshare probe has a different
    // AppArmor identity and cannot decide whether this executable may run.
    `exec "\${HERE}/${executableName}" "$@"`,
    "",
  ].join("\n");
}

export async function stageLinuxAppDir(input: {
  readonly identity?: DesktopIdentity;
  readonly packageDirectory: string;
  readonly appDir: string;
  readonly version: string;
}): Promise<void> {
  const identity = input.identity ?? desktopIdentity("stable");
  await rm(input.appDir, { recursive: true, force: true });
  await mkdir(input.appDir, { recursive: true });
  await cp(input.packageDirectory, input.appDir, { recursive: true });
  await writeFile(
    join(input.appDir, "AppRun"),
    createLinuxAppRunScript(identity.productName),
    "utf8",
  );
  await chmod(join(input.appDir, "AppRun"), 0o755);
  await writeFile(
    join(input.appDir, `${identity.scheme}.desktop`),
    createLinuxDesktopEntry(input.version, identity),
    "utf8",
  );
  await cp(
    join(
      input.packageDirectory,
      "resources/app",
      flavorIconPath("apps/desktop/resources/icon.png", identity),
    ),
    join(input.appDir, `${identity.scheme}.png`),
  );
}

/**
 * Pin appimagetool 1.9.1 so dogfood hosts do not need a distro package and
 * do not execute a mutable continuous build. Verify SHA-256 before running.
 */
export interface PinnedAppImageTool {
  readonly fileName: string;
  readonly appImageArch: "x86_64" | "aarch64";
  readonly url: string;
  readonly sha256: string;
}
export const APPIMAGE_TOOLS: Readonly<Record<"x64" | "arm64", PinnedAppImageTool>> = {
  x64: {
    fileName: "appimagetool-x86_64.AppImage",
    appImageArch: "x86_64",
    url: "https://github.com/AppImage/appimagetool/releases/download/1.9.1/appimagetool-x86_64.AppImage",
    sha256: "ed4ce84f0d9caff66f50bcca6ff6f35aae54ce8135408b3fa33abfc3cb384eb0",
  },
  arm64: {
    fileName: "appimagetool-aarch64.AppImage",
    appImageArch: "aarch64",
    url: "https://github.com/AppImage/appimagetool/releases/download/1.9.1/appimagetool-aarch64.AppImage",
    sha256: "f0837e7448a0c1e4e650a93bb3e85802546e60654ef287576f46c71c126a9158",
  },
};
export const APPIMAGE_TOOL_URL = APPIMAGE_TOOLS.x64.url;
export const APPIMAGE_TOOL_SHA256 = APPIMAGE_TOOLS.x64.sha256;

/**
 * Pin the dated AppImage type2-runtime 20251108 release per architecture by
 * SHA-256 so appimagetool embeds a verified runtime via `--runtime-file`
 * instead of fetching AppImage's mutable `continuous` runtime release.
 */
export const APPIMAGE_RUNTIMES: Readonly<Record<"x64" | "arm64", PinnedAppImageTool>> = {
  x64: {
    fileName: "runtime-x86_64-20251108",
    appImageArch: "x86_64",
    url: "https://github.com/AppImage/type2-runtime/releases/download/20251108/runtime-x86_64",
    sha256: "2fca8b443c92510f1483a883f60061ad09b46b978b2631c807cd873a47ec260d",
  },
  arm64: {
    fileName: "runtime-aarch64-20251108",
    appImageArch: "aarch64",
    url: "https://github.com/AppImage/type2-runtime/releases/download/20251108/runtime-aarch64",
    sha256: "00cbdfcf917cc6c0ff6d3347d59e0ca1f7f45a6df1a428a0d6d8a78664d87444",
  },
};

export function createAppImageToolCommand(input: {
  readonly appImageTool: string;
  readonly runtimeFile: string;
  readonly appDir: string;
  readonly appImagePath: string;
}): ReadonlyArray<string> {
  return [
    input.appImageTool,
    "--no-appstream",
    "--runtime-file",
    input.runtimeFile,
    input.appDir,
    input.appImagePath,
  ];
}

async function buildLinuxAppImage(input: {
  readonly identity: DesktopIdentity;
  readonly repositoryRoot: string;
  readonly packageDirectory: string;
  readonly appImagePath: string;
  readonly version: string;
  readonly target: DesktopPackageTarget;
}): Promise<string> {
  const toolsRoot = join(input.repositoryRoot, "out", ".tools");
  const appDir = join(
    input.repositoryRoot,
    "out",
    ".appdir",
    linuxPackageDirectoryName(input.target, input.identity),
  );
  await stageLinuxAppDir({
    packageDirectory: input.packageDirectory,
    appDir,
    version: input.version,
    identity: input.identity,
  });
  await validateLinuxAppDirIdentity(appDir, input.identity);
  const pinnedTool = APPIMAGE_TOOLS[input.target.arch];
  const pinnedRuntime = APPIMAGE_RUNTIMES[input.target.arch];
  const appImageTool = await ensurePinnedAppImageFile(toolsRoot, pinnedTool, { executable: true });
  const runtimeFile = await ensurePinnedAppImageFile(toolsRoot, pinnedRuntime, {
    executable: false,
  });
  await runCommand(
    createAppImageToolCommand({
      appImageTool,
      runtimeFile,
      appDir,
      appImagePath: input.appImagePath,
    }),
    {
      env: {
        ...process.env,
        ARCH: pinnedTool.appImageArch,
        APPIMAGE_EXTRACT_AND_RUN: "1",
      },
    },
  );
  await access(input.appImagePath, 1);
  await chmod(input.appImagePath, 0o755);
  await rm(appDir, { recursive: true, force: true });
  return input.appImagePath;
}

export async function ensurePinnedAppImageFile(
  toolsRoot: string,
  artifact: PinnedAppImageTool,
  options: {
    readonly executable: boolean;
    readonly fetchImpl?: (url: string) => Promise<Response>;
  },
): Promise<string> {
  const destination = join(toolsRoot, artifact.fileName);
  const existing = await stat(destination).catch(() => undefined);
  const mode = options.executable ? 0o755 : 0o644;
  if (existing?.isFile()) {
    assertPinnedAppImageDigest(await readFile(destination), artifact, destination);
    await chmod(destination, mode);
    return destination;
  }
  await mkdir(toolsRoot, { recursive: true });
  const response = await (options.fetchImpl ?? fetch)(artifact.url);
  if (!response.ok) {
    throw new Error(
      `Failed to download ${artifact.fileName} (${response.status}). Install it locally or retry with network access.`,
    );
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  assertPinnedAppImageDigest(bytes, artifact);
  const temporary = join(toolsRoot, `.${artifact.fileName}.${process.pid}.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, bytes, { mode });
    await chmod(temporary, mode);
    await rename(temporary, destination);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
  return destination;
}

function assertPinnedAppImageDigest(
  bytes: Buffer,
  artifact: PinnedAppImageTool,
  cachedPath?: string,
): void {
  const digest = createHash("sha256").update(bytes).digest("hex");
  if (digest !== artifact.sha256) {
    const remediation =
      cachedPath === undefined ? "" : ` Remove the cached file at ${cachedPath} and retry.`;
    throw new Error(
      `${artifact.fileName} SHA-256 mismatch (got ${digest}, expected ${artifact.sha256}). Refusing to use.${remediation}`,
    );
  }
}

async function validateLinuxPackageIdentity(
  packageDirectory: string,
  identity: DesktopIdentity,
): Promise<void> {
  await access(join(packageDirectory, identity.productName), 1);
}

/**
 * The desktop entry is written into the AppDir during staging, not into the
 * electron-packager directory, so identity for that file is checked here.
 */
export function validateLinuxDesktopEntry(desktop: string, identity: DesktopIdentity): void {
  const entries = new Map<string, string>();
  let inEntry = false;
  for (const line of desktop.split(/\r?\n/)) {
    const value = line.trim();
    if (value.startsWith("[")) {
      inEntry = value === "[Desktop Entry]";
      continue;
    }
    if (!inEntry || value === "" || value.startsWith("#")) continue;
    const equals = value.indexOf("=");
    if (equals < 1) throw new Error("Packaged Linux desktop entry is malformed.");
    const key = value.slice(0, equals);
    if (entries.has(key)) throw new Error("Packaged Linux desktop entry repeats a property.");
    entries.set(key, value.slice(equals + 1));
  }
  const executable = identity.productName.includes(" ")
    ? `"${identity.productName}"`
    : identity.productName;
  if (
    entries.get("Name") !== identity.productName ||
    entries.get("Exec") !== `${executable} %U` ||
    entries.get("Icon") !== identity.scheme ||
    entries.get("StartupWMClass") !== identity.productName ||
    entries.get("MimeType") !== `x-scheme-handler/${identity.scheme};`
  ) {
    throw new Error("Packaged Linux desktop entry does not match its application identity.");
  }
}

async function validateLinuxAppDirIdentity(
  appDir: string,
  identity: DesktopIdentity,
): Promise<void> {
  await access(join(appDir, identity.productName), 1);
  const desktopPath = join(appDir, `${identity.scheme}.desktop`);
  const existing = await stat(desktopPath).catch(() => undefined);
  if (existing?.isFile() !== true) {
    throw new Error(`Packaged Linux AppDir is missing ${identity.scheme}.desktop.`);
  }
  const desktop = await readFile(desktopPath, "utf8");
  validateLinuxDesktopEntry(desktop, identity);
}

/**
 * The renderer's own policy has to survive the build, not merely appear in the
 * checked-in source. Vite rewrites `index.html` on its way into the bundle and
 * a unit test reading the repository copy cannot see the result, so the
 * document that actually ships is checked here.
 *
 * `frame-ancestors` is deliberately absent: user agents ignore it in a `meta`
 * element, and the served document's refusal to be framed comes from the
 * response header the remote route policy sets.
 */
export function validatePackagedRendererPolicy(indexHtml: string): void {
  const csp = indexHtml.match(
    /<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"\s*\/?\s*>/i,
  )?.[1];
  if (csp === undefined) {
    throw new Error("Packaged renderer document ships no Content-Security-Policy meta.");
  }

  // A substring check (`csp.includes("script-src 'self'")`) accepts an extra
  // source appended to a required directive and cannot see a directive that
  // is present but not the required text at all, so parse into directives and
  // compare each source list exactly.
  const directives = new Map<string, string>();
  for (const rawDirective of csp.split(";")) {
    const trimmed = rawDirective.trim();
    if (trimmed === "") continue;
    const [rawName, ...sources] = trimmed.split(/\s+/);
    if (rawName === undefined) continue;
    const name = rawName.toLowerCase();
    if (directives.has(name)) {
      // A browser applies only the first occurrence of a directive and
      // silently ignores every later one, so a weak first copy followed by a
      // strict-looking duplicate would read safe to a reviewer while shipping
      // the weak policy.
      throw new Error(`Packaged renderer Content-Security-Policy declares ${name} more than once.`);
    }
    directives.set(name, sources.join(" "));
  }

  const required: ReadonlyArray<readonly [string, string]> = [
    ["default-src", "'self'"],
    ["script-src", "'self'"],
    ["object-src", "'none'"],
    ["base-uri", "'none'"],
  ];
  for (const [name, expectedSources] of required) {
    const actualSources = directives.get(name);
    if (actualSources !== expectedSources) {
      throw new Error(
        `Packaged renderer Content-Security-Policy requires ${name} ${expectedSources}, found ${
          actualSources === undefined ? "no such directive" : actualSources
        }.`,
      );
    }
  }

  // script-src-elem and script-src-attr each take priority over script-src
  // for their narrower category when present, so either one can reopen what
  // an exact script-src just closed.
  for (const fallbackDirective of ["script-src-elem", "script-src-attr"] as const) {
    const fallbackSources = directives.get(fallbackDirective);
    if (fallbackSources !== undefined && fallbackSources !== "'self'") {
      throw new Error(
        `Packaged renderer Content-Security-Policy's ${fallbackDirective} (${fallbackSources}) is weaker than script-src.`,
      );
    }
  }
}

export type DesktopSigningOutcome =
  | { readonly kind: "signed"; readonly archivePath: string }
  | { readonly kind: "unsigned"; readonly missing: ReadonlyArray<string> };

/**
 * Sign and notarize the packaged app, or say plainly that it is unsigned.
 *
 * A local build without credentials still produces a working app — a
 * contributor has no certificate and should not need one. What it must never
 * do is produce something that could be mistaken for a release, so an unsigned
 * result is reported as unsigned and a declared release build refuses to
 * finish without the credentials rather than shipping past them.
 */
export async function signPackagedDesktop(input: {
  readonly repositoryRoot: string;
  readonly appPath: string;
  readonly environment: Record<string, string | undefined>;
  readonly run: (argv: ReadonlyArray<string>) => Promise<void>;
  readonly runForOutput: (argv: ReadonlyArray<string>) => Promise<{
    readonly exitCode: number;
    readonly stdout: string;
    readonly stderr: string;
  }>;
  /**
   * The passkey signing the staged manifest was written for. Signing never
   * reads the profile again, so the manifest and the signature cannot differ.
   */
  readonly passkeys?: PasskeySigning;
}): Promise<DesktopSigningOutcome> {
  const resolution = resolveSigningCredentials(input.environment);
  if (resolution.kind === "absent") {
    if (requireSigned(input.environment)) {
      throw new Error(
        `A release build must be signed, but ${resolution.missing.join(", ")} ${
          resolution.missing.length === 1 ? "is" : "are"
        } not set. Set ${SIGNING_ENVIRONMENT_VARIABLES.join(", ")} or drop OCTANT_RELEASE_BUILD.`,
      );
    }
    return { kind: "unsigned", missing: resolution.missing };
  }
  const archivePath = `${input.appPath.replace(/\.app$/, "")}-${resolveReleaseVersion(input.environment)}-darwin-arm64.zip`;
  const identity = desktopIdentity(
    resolveDesktopPackageFlavor(input.environment, resolveReleaseVersion(input.environment)),
  );
  await signAndNotarizeDesktop({
    repositoryRoot: input.repositoryRoot,
    appPath: input.appPath,
    archivePath,
    credentials: resolution.credentials,
    identity,
    ...(input.passkeys === undefined ? {} : { passkeys: input.passkeys }),
    run: input.run,
    runForOutput: input.runForOutput,
  });
  return { kind: "signed", archivePath };
}

/**
 * The passkey signing a macOS package will get, read once before staging.
 * The same result writes the manifest and is handed to `signPackagedDesktop`.
 */
export async function resolvePackagePasskeys(input: {
  readonly environment: Record<string, string | undefined>;
  readonly identity: DesktopIdentity;
  readonly run: (argv: ReadonlyArray<string>) => Promise<void>;
  readonly runForOutput: (argv: ReadonlyArray<string>) => Promise<{
    readonly exitCode: number;
    readonly stdout: string;
    readonly stderr: string;
  }>;
  readonly now?: Date;
}): Promise<PasskeySigning | undefined> {
  const resolution = resolveSigningCredentials(input.environment);
  if (resolution.kind === "absent") return undefined;
  const passkeys = await resolvePasskeySigning({
    credentials: resolution.credentials,
    identity: input.identity,
    run: input.run,
    runForOutput: input.runForOutput,
    ...(input.now === undefined ? {} : { now: input.now }),
  });
  const off = passkeysOffMessage(passkeys);
  if (off !== undefined) console.log(off);
  return passkeys.kind === "on" ? passkeys.signing : undefined;
}

async function validatePackagedArm64(path: string): Promise<void> {
  // Without -E, file can exit successfully and print a missing path containing "arm64".
  const process = Bun.spawn(["/usr/bin/file", "-E", "-b", path], {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
  });
  const description = await new Response(process.stdout).text();
  if ((await process.exited) !== 0 || !description.includes("arm64")) {
    throw new Error(`Packaged native runtime payload is missing or not Apple Silicon: ${path}.`);
  }
}

async function validatePackagedElf(path: string, arch: "x64" | "arm64"): Promise<void> {
  const child = Bun.spawn(["/usr/bin/file", "-b", path], {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
  });
  const description = await new Response(child.stdout).text();
  const expectedArch = arch === "arm64" ? /ARM aarch64/ : /x86-64/;
  if (
    (await child.exited) !== 0 ||
    !/ELF\s+64-bit/.test(description) ||
    !expectedArch.test(description)
  ) {
    throw new Error(`Packaged native runtime payload is not a Linux ${arch} ELF binary: ${path}.`);
  }
}

async function copyBuiltDirectory(
  repositoryRoot: string,
  stageRoot: string,
  repositoryPath: string,
): Promise<void> {
  const source = resolve(repositoryRoot, repositoryPath);
  const sourceStats = await stat(source).catch(() => undefined);
  if (!sourceStats?.isDirectory()) {
    throw new Error(
      `Required built output is missing: ${repositoryPath}. Run bun run build first.`,
    );
  }
  await copyRuntimeDirectory(source, resolve(stageRoot, repositoryPath));
}

export async function stageExternalRuntimePackages(
  repositoryRoot: string,
  stageRoot: string,
  packageNames: ReadonlyArray<string> = EXTERNAL_RUNTIME_PACKAGES,
  application: "desktop" | "server" = "server",
): Promise<void> {
  await stageRuntimePackages({
    requesterManifest: resolve(repositoryRoot, `apps/${application}/package.json`),
    destinationNodeModules: resolve(stageRoot, `apps/${application}/node_modules`),
    packageNames,
  });
}

/**
 * Copies each named package and its transitive runtime dependencies, resolved
 * the way `requesterManifest` resolves them, into one flat node_modules.
 * Callers staging several requesters into the same directory share
 * `stagedVersions` so a version collision between them still refuses.
 */
export async function stageRuntimePackages(input: {
  readonly requesterManifest: string;
  readonly destinationNodeModules: string;
  readonly packageNames: ReadonlyArray<string>;
  readonly stagedVersions?: Map<string, string>;
}): Promise<void> {
  const requester = createRequire(input.requesterManifest);
  const stagedVersions = input.stagedVersions ?? new Map<string, string>();
  for (const packageName of input.packageNames) {
    await stageExternalPackage(
      packageName,
      requester,
      input.destinationNodeModules,
      stagedVersions,
    );
  }
}

async function stageExternalPackage(
  packageName: string,
  requester: NodeRequire,
  destinationNodeModules: string,
  stagedVersions: Map<string, string>,
): Promise<void> {
  if (isSdkBundledExecutablePackage(packageName)) return;
  const manifestPath = await resolvePackageManifest(packageName, requester);
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as {
    readonly name: string;
    readonly version: string;
    readonly dependencies?: Readonly<Record<string, string>>;
    readonly optionalDependencies?: Readonly<Record<string, string>>;
  };
  const existingVersion = stagedVersions.get(manifest.name);
  if (existingVersion !== undefined) {
    if (existingVersion !== manifest.version) {
      throw new Error(
        `Runtime dependency collision for ${manifest.name}: ${existingVersion} and ${manifest.version}.`,
      );
    }
    return;
  }
  stagedVersions.set(manifest.name, manifest.version);

  const sourceDirectory = dirname(manifestPath);
  const destinationDirectory = resolve(destinationNodeModules, ...manifest.name.split("/"));
  await copyRuntimeDirectory(sourceDirectory, destinationDirectory);

  const packageRequire = createRequire(manifestPath);
  const dependencyNames = [
    ...Object.keys(manifest.dependencies ?? {}),
    ...Object.keys(manifest.optionalDependencies ?? {}),
  ].sort();
  for (const dependencyName of dependencyNames) {
    try {
      await stageExternalPackage(
        dependencyName,
        packageRequire,
        destinationNodeModules,
        stagedVersions,
      );
    } catch (error) {
      if (dependencyName in (manifest.optionalDependencies ?? {})) continue;
      throw error;
    }
  }
}

function isSdkBundledExecutablePackage(packageName: string): boolean {
  // Cua uses @ubjs/node's JavaScript library resolver with its own N-API
  // runtime; the optional generic @ubjs native backends are never loaded.
  return (
    packageName.startsWith("@anthropic-ai/claude-agent-sdk-") ||
    packageName.startsWith("@ubjs/node-")
  );
}

async function resolvePackageManifest(
  packageName: string,
  requester: NodeRequire,
): Promise<string> {
  try {
    return requester.resolve(`${packageName}/package.json`);
  } catch {
    let directory = dirname(requester.resolve(packageName));
    while (true) {
      const candidate = join(directory, "package.json");
      if (
        await access(candidate).then(
          () => true,
          () => false,
        )
      ) {
        const manifest = JSON.parse(await readFile(candidate, "utf8")) as {
          readonly name?: string;
        };
        if (manifest.name === packageName) return candidate;
      }
      const parent = dirname(directory);
      if (parent === directory) break;
      directory = parent;
    }
    throw new Error(`Could not resolve runtime package manifest for ${packageName}.`);
  }
}

async function copyRuntimeDirectory(source: string, destination: string): Promise<void> {
  await mkdir(dirname(destination), { recursive: true });
  await cp(source, destination, {
    recursive: true,
    dereference: true,
    // Dependencies are resolved from their manifests and staged once below the
    // app. Copying a package-manager's nested tree duplicates native binaries
    // outside the locations verified and signed by this pipeline.
    filter: (path) =>
      !relative(source, path).split(sep).includes("node_modules") &&
      !isForbiddenPath(relative(source, path)),
  });
}

export async function collectPayloadEntries(
  root: string,
): Promise<ReadonlyArray<PackagedPayloadEntry>> {
  const entries: PackagedPayloadEntry[] = [];
  await collect(root, root, entries);
  return entries.sort((left, right) => left.path.localeCompare(right.path));
}

async function collect(
  root: string,
  directory: string,
  output: PackagedPayloadEntry[],
): Promise<void> {
  const directoryEntries = await readdir(directory, { withFileTypes: true });
  directoryEntries.sort((left, right) => left.name.localeCompare(right.name));
  for (const entry of directoryEntries) {
    const absolutePath = join(directory, entry.name);
    if (entry.isDirectory()) {
      await collect(root, absolutePath, output);
      continue;
    }
    if (!entry.isFile()) continue;
    const path = relative(root, absolutePath).split(sep).join("/");
    output.push({ path, content: await readTextIfScannable(absolutePath) });
  }
}

async function readTextIfScannable(path: string): Promise<string | undefined> {
  const textExtensions = new Set([".cjs", ".css", ".html", ".js", ".json", ".mjs"]);
  if (!textExtensions.has(extname(path))) return undefined;
  return await readFile(path, "utf8");
}

function isForbiddenPath(path: string): boolean {
  const normalized = path.split(sep).join("/");
  const fileName = basename(normalized).toLowerCase();
  return (
    fileName === ".env" ||
    fileName.startsWith(".env.") ||
    fileName === ".npmrc" ||
    fileName === "credentials.json" ||
    fileName.endsWith(".map") ||
    fileName.endsWith(".pem") ||
    fileName.endsWith(".key") ||
    fileName.endsWith(".p12") ||
    fileName.endsWith(".mobileprovision")
  );
}

/**
 * The Nightly client smoke stands in for the signed native window binding and
 * answers pickers and menus itself, so no build of it may ship. Each harness
 * entry carries this marker, and a bundle that inlined one carries it too.
 */
export const NIGHTLY_CLIENT_HARNESS_MARKER = "octant-nightly-client-harness@1";

export function isNightlyClientHarness(entry: PackagedPayloadEntry): boolean {
  return (
    basename(entry.path).toLowerCase().startsWith("nightly-client-harness") ||
    entry.content?.includes(NIGHTLY_CLIENT_HARNESS_MARKER) === true
  );
}

function containsForbiddenIdentity(content: string): boolean {
  const forbidden = new RegExp(`\\b(?:${"syn" + "ara"}|${"openor" + "bit"})(?:\\b|[._-])`, "i");
  return forbidden.test(content);
}

export function validateDarwinBundleIdentity(
  value: unknown,
  identity: Pick<DesktopIdentity, "bundleId" | "productName"> &
    Partial<Pick<DesktopIdentity, "scheme">>,
): void {
  const metadata =
    typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Readonly<Record<string, unknown>>)
      : undefined;
  if (
    metadata?.CFBundleIdentifier !== identity.bundleId ||
    metadata.CFBundleName !== identity.productName ||
    metadata.CFBundleExecutable !== identity.productName ||
    (metadata.CFBundleDisplayName !== undefined &&
      metadata.CFBundleDisplayName !== identity.productName)
  ) {
    throw new Error("Packaged app bundle does not match its application identity.");
  }
  if (
    (identity.bundleId === desktopIdentity("stable").bundleId ||
      identity.bundleId === desktopIdentity("nightly").bundleId) &&
    metadata.OctantDesktopEntryPolicy !== "sealed-main-v1"
  )
    throw new Error("Packaged desktop is missing its sealed entry policy.");
  if (
    identity.bundleId === desktopIdentity("stable").bundleId &&
    metadata.OctantHostLaunchPolicy !== "host-only-v1"
  )
    throw new Error("Packaged Stable is missing its host launch policy.");
  // Without its URL type, macOS never sends the app its own Code links:
  // `setAsDefaultProtocolClient` cannot register a scheme the bundle omits.
  if (
    identity.scheme !== undefined &&
    !declaresUrlScheme(metadata.CFBundleURLTypes, identity.scheme)
  )
    throw new Error(`Packaged app bundle does not declare its ${identity.scheme}:// Code links.`);
}

function declaresUrlScheme(value: unknown, scheme: string): boolean {
  return (
    Array.isArray(value) &&
    value.some(
      (entry: unknown) =>
        typeof entry === "object" &&
        entry !== null &&
        Array.isArray((entry as { readonly CFBundleURLSchemes?: unknown }).CFBundleURLSchemes) &&
        (
          entry as { readonly CFBundleURLSchemes: ReadonlyArray<unknown> }
        ).CFBundleURLSchemes.includes(scheme),
    )
  );
}

export async function validateBundleIdentity(
  appPath: string,
  identity: Pick<DesktopIdentity, "bundleId" | "productName"> &
    Partial<Pick<DesktopIdentity, "scheme">>,
): Promise<void> {
  const metadata: unknown = JSON.parse(
    execFileSync(
      "/usr/bin/plutil",
      ["-convert", "json", "-o", "-", join(appPath, "Contents/Info.plist")],
      { encoding: "utf8" },
    ),
  );
  validateDarwinBundleIdentity(metadata, identity);
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

if (import.meta.main) {
  const repositoryRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
  const packaged = await packageDesktop(repositoryRoot);
  if (packaged.target.platform === "darwin") {
    const outcome = await signPackagedDesktop({
      repositoryRoot,
      appPath: packaged.artifactPath,
      environment: process.env,
      run: (argv) => runCommand(argv),
      runForOutput: (argv) => runCommandForOutput(argv),
      ...(packaged.passkeys === undefined ? {} : { passkeys: packaged.passkeys }),
    });
    if (outcome.kind === "signed") {
      console.log(`Packaged, signed, and notarized Apple Silicon app: ${packaged.artifactPath}`);
      console.log(`Release archive for the update feed: ${outcome.archivePath}`);
      await packageDiskImage(repositoryRoot, packaged.artifactPath, outcome.kind === "signed");
    } else {
      // Said out loud rather than left to be discovered: this build cannot be
      // updated in place, because there is no signature for the platform updater
      // to check a replacement against.
      console.log(`Packaged UNSIGNED Apple Silicon app: ${packaged.artifactPath}`);
      console.log(
        `Unsigned because ${outcome.missing.join(", ")} not set; it will not auto-update.`,
      );
      await packageDiskImage(repositoryRoot, packaged.artifactPath, false);
    }
  } else if (packaged.target.platform === "win32") {
    console.log(`Packaged Windows QA archive: ${packaged.artifactPath}`);
    console.log(
      "Folder and checkout threads, installers and signed updates still need separate Windows QA.",
    );
  } else {
    // The image is not code-signed. In-app update still refuses unless the
    // signed feed and its hash verify, and only replaces the file the runtime
    // named.
    console.log(`Packaged UNSIGNED Linux image: ${packaged.artifactPath}`);
    if (packaged.portableDirectoryPath !== undefined) {
      console.log(`Portable electron-packager directory: ${packaged.portableDirectoryPath}`);
    }
    console.log(
      "In-app update replaces this image only after a signed feed and its hash verify, and only when it was launched from a writable path.",
    );
  }
}

/**
 * The first-install disk image, built next to the zip once the app is final.
 * It is not part of the update feed: the updater reads the zip.
 */
async function packageDiskImage(
  repositoryRoot: string,
  appPath: string,
  signed: boolean,
): Promise<void> {
  const version = resolveReleaseVersion(process.env);
  const identity = desktopIdentity(resolveDesktopPackageFlavor(process.env, version));
  const resolution = resolveSigningCredentials(process.env);
  const outcome = await buildDesktopDiskImage({
    repositoryRoot,
    appPath,
    imagePath: join(dirname(appPath), diskImageFileName(identity.productName, version)),
    credentials: signed && resolution.kind === "available" ? resolution.credentials : undefined,
    run: (argv) => runCommand(argv),
    runForOutput: (argv) => runCommandForOutput(argv),
  });
  if (outcome.kind === "skipped") {
    console.log(`No disk image: ${outcome.reason}.`);
  } else {
    console.log(
      `${outcome.signed ? "Signed and notarized" : "UNSIGNED"} disk image for first install: ${outcome.imagePath}`,
    );
  }
}

async function runCommand(
  argv: ReadonlyArray<string>,
  options: { readonly env?: NodeJS.ProcessEnv; readonly cwd?: string } = {},
): Promise<void> {
  const [command, ...args] = argv;
  if (command === undefined) throw new Error("Empty command.");
  const spawnOptions = {
    stdin: "ignore" as const,
    stdout: "inherit" as const,
    stderr: "inherit" as const,
    ...(options.env === undefined ? {} : { env: options.env }),
    ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
  };
  const child = Bun.spawn([command, ...args], spawnOptions);
  if ((await child.exited) !== 0) {
    throw new Error(`${command} failed while packaging the desktop app.`);
  }
}

async function runCommandForOutput(argv: ReadonlyArray<string>): Promise<{
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}> {
  const [command, ...args] = argv;
  if (command === undefined) throw new Error("Empty command.");
  const child = Bun.spawn([command, ...args], {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (stdout !== "") process.stdout.write(stdout);
  if (stderr !== "") process.stderr.write(stderr);
  return { exitCode, stdout, stderr };
}

/** Keep Node consumers on physical files; no loose desktop module may be staged here. */
export async function stageHostPayload(stageRoot: string, appPath: string): Promise<void> {
  const root = join(appPath, "Contents/Resources/app");
  await mkdir(join(root, "apps"), { recursive: true });
  for (const app of ["server", "web"])
    await cp(join(stageRoot, "apps", app), join(root, "apps", app), { recursive: true });
  await cp(join(stageRoot, "package.json"), join(root, "package.json"));
}
