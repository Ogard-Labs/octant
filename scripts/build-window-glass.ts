import { rebuild } from "@electron/rebuild";
import { cp, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import {
  findMacosToolchain,
  macosToolchainEnvironment,
  type MacosToolchainProbes,
} from "./macos-sdk-toolchain";

const repositoryRoot = resolve(import.meta.dirname, "..");

/** NSGlassEffectView first appears in this SDK. */
const MINIMUM_SDK_MAJOR = 26;

/**
 * The generated binding. The deployment target stays at the app's floor, so
 * the class is weak-linked and the module loads on an older macOS, where it
 * answers that glass is unavailable.
 */
export const WINDOW_GLASS_BINDING = {
  targets: [
    {
      target_name: "octant-window-glass",
      sources: ["windowGlass.mm"],
      defines: ["NAPI_VERSION=8"],
      libraries: ["-framework AppKit"],
      xcode_settings: {
        CLANG_ENABLE_OBJC_ARC: "YES",
        CLANG_CXX_LANGUAGE_STANDARD: "c++20",
        GCC_ENABLE_CPP_EXCEPTIONS: "YES",
        MACOSX_DEPLOYMENT_TARGET: "14.0",
        OTHER_CPLUSPLUSFLAGS: [
          "-O2",
          "-Wall",
          "-Wextra",
          "-Werror",
          "-Wunguarded-availability-new",
          "-Wno-deprecated-declarations",
        ],
      },
    },
  ],
} as const;

/** Only packaged macOS needs this component; ordinary development stays unsigned. */
export async function buildWindowGlass(
  destination = resolve(repositoryRoot, "apps/desktop/dist/native/octant-window-glass.node"),
  probes?: MacosToolchainProbes,
): Promise<void> {
  if (process.platform !== "darwin") return;
  const manifest: unknown = JSON.parse(
    await readFile(resolve(repositoryRoot, "apps/desktop/package.json"), "utf8"),
  );
  if (
    typeof manifest !== "object" ||
    manifest === null ||
    !("devDependencies" in manifest) ||
    typeof manifest.devDependencies !== "object" ||
    manifest.devDependencies === null ||
    !("electron" in manifest.devDependencies) ||
    typeof manifest.devDependencies.electron !== "string" ||
    !/^\d+\.\d+\.\d+$/.test(manifest.devDependencies.electron)
  )
    throw new Error("Window glass requires the pinned Electron version.");
  const toolchain = await findMacosToolchain(MINIMUM_SDK_MAJOR, probes);
  // A packaged Mac without the module would quietly lose Liquid Glass on
  // every macOS 26 system, so the build stops instead of skipping it.
  if (toolchain.kind === "absent")
    throw new Error("Window glass needs an Xcode with the macOS 26 SDK.");

  // Use the existing packaging builder for its pinned-header provisioning.
  // Requiring a cache during ordinary desktop build breaks a clean checkout.
  const stage = await mkdtemp(resolve(tmpdir(), "octant-window-glass-build-"));
  const moduleName = "@octant/window-glass";
  const moduleRoot = resolve(stage, "node_modules", moduleName);
  await mkdir(moduleRoot, { recursive: true });
  await writeFile(
    resolve(stage, "package.json"),
    JSON.stringify({
      name: "@octant/window-glass-build",
      private: true,
      dependencies: { [moduleName]: "0.0.0" },
    }),
  );
  await writeFile(
    resolve(moduleRoot, "package.json"),
    JSON.stringify({ name: moduleName, version: "0.0.0", gypfile: true }),
  );
  await cp(
    resolve(repositoryRoot, "apps/desktop/src/native/windowGlass.mm"),
    resolve(moduleRoot, "windowGlass.mm"),
  );
  await writeFile(resolve(moduleRoot, "binding.gyp"), JSON.stringify(WINDOW_GLASS_BINDING));
  // node-gyp runs Apple's tools as child processes, which read DEVELOPER_DIR
  // from this process's environment. Packaging awaits each native build in
  // turn, so nothing else runs under the borrowed Xcode before it is restored.
  const previous = process.env.DEVELOPER_DIR;
  const environment = macosToolchainEnvironment(toolchain);
  if (environment.DEVELOPER_DIR !== undefined)
    process.env.DEVELOPER_DIR = environment.DEVELOPER_DIR;
  try {
    await rebuild({
      buildPath: stage,
      electronVersion: manifest.devDependencies.electron,
      arch: "arm64",
      force: true,
      buildFromSource: true,
      onlyModules: [moduleName],
      mode: "sequential",
      useCache: false,
    });
  } finally {
    if (previous === undefined) delete process.env.DEVELOPER_DIR;
    else process.env.DEVELOPER_DIR = previous;
  }
  await mkdir(dirname(destination), { recursive: true });
  await cp(resolve(moduleRoot, "build/Release/octant-window-glass.node"), destination);
}
if (import.meta.main) await buildWindowGlass();
