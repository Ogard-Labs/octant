import { spawn } from "node:child_process";
import { once } from "node:events";
import { chmod, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { findMacosToolchain, macosToolchainEnvironment } from "./macos-sdk-toolchain";

const repositoryRoot = resolve(import.meta.dirname, "..");
const defaultSource = resolve(
  repositoryRoot,
  "apps/desktop/native/speech-helper/OctantSpeechHelper.swift",
);
const defaultDestination = resolve(repositoryRoot, "apps/desktop/dist/native/octant-speech-helper");

/** Apple's on-device dictation API first appears in this SDK. */
const MINIMUM_SDK_MAJOR = 26;

/**
 * The helper declares macOS 26, above the app's own floor: it is nothing but
 * calls into an API that starts there, and the host never starts it on an
 * older system.
 */
export const speechHelperBuildArgs = (
  source: string,
  destination: string,
): readonly [string, ...string[]] => [
  "--sdk",
  "macosx",
  "swiftc",
  "-parse-as-library",
  "-swift-version",
  "5",
  "-O",
  "-target",
  "arm64-apple-macos26.0",
  "-o",
  destination,
  source,
];

/** Apple Speech is Darwin-only; Linux and Windows builds must not require swiftc. */
export function shouldBuildSpeechHelper(platform: NodeJS.Platform = process.platform): boolean {
  return platform === "darwin";
}

/** Builds the helper, or answers `skipped` where no macOS 26 SDK is installed. */
export async function buildSpeechHelper(
  source = defaultSource,
  destination = defaultDestination,
): Promise<"built" | "skipped"> {
  if (!shouldBuildSpeechHelper()) return "skipped";
  const toolchain = await findMacosToolchain(MINIMUM_SDK_MAJOR);
  if (toolchain.kind === "absent") return "skipped";
  const resolvedSource = resolve(repositoryRoot, source);
  const resolvedDestination = resolve(repositoryRoot, destination);
  const moduleCache = resolve(tmpdir(), "octant-swift-module-cache");
  await mkdir(dirname(resolvedDestination), { recursive: true });
  await mkdir(moduleCache, { recursive: true });
  const child = spawn(
    "/usr/bin/xcrun",
    speechHelperBuildArgs(resolvedSource, resolvedDestination),
    {
      env: {
        ...macosToolchainEnvironment(toolchain),
        CLANG_MODULE_CACHE_PATH: moduleCache,
      },
      stdio: "inherit",
    },
  );
  const [exitCode] = (await once(child, "exit")) as [number | null];
  if (exitCode !== 0) throw new Error("Octant speech helper build failed.");
  await chmod(resolvedDestination, 0o755);
  return "built";
}

if (import.meta.main && (await buildSpeechHelper()) === "skipped" && shouldBuildSpeechHelper())
  console.warn(
    "Octant speech helper skipped: no Xcode with the macOS 26 SDK is installed, so this build has no on-device dictation.",
  );
