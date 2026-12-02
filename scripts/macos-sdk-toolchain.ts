import { execFile } from "node:child_process";
import { mkdir, readdir, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

/**
 * Release Xcodes in /Applications that may carry a newer SDK: the numbered
 * installs newest first (as CI images name them), then the unnumbered
 * `Xcode.app` a person installs from the App Store. A beta is never chosen:
 * what ships is built with a released compiler, and the SDK check still
 * decides whether any of them will do.
 */
export function macosToolchainCandidates(
  applications: ReadonlyArray<string>,
): ReadonlyArray<string> {
  return applications
    .flatMap((name) => {
      const match = /^Xcode_(\d+)(?:\.(\d+))?(?:\.(\d+))?\.app$/.exec(name);
      return match === null
        ? []
        : [{ name, version: match.slice(1).map((part) => Number(part ?? 0)) }];
    })
    .sort((a, b) => {
      for (const index of [0, 1, 2]) {
        const order = (b.version[index] ?? 0) - (a.version[index] ?? 0);
        if (order !== 0) return order;
      }
      return a.name.localeCompare(b.name);
    })
    .map(({ name }) => join("/Applications", name, "Contents/Developer"))
    .concat(
      applications.includes("Xcode.app") ? ["/Applications/Xcode.app/Contents/Developer"] : [],
    );
}

export interface MacosToolchainProbes {
  readonly listApplications: () => Promise<ReadonlyArray<string>>;
  /** The macOS SDK version of a developer directory, or of the selected one. */
  readonly sdkVersion: (developerDirectory: string | undefined) => Promise<string | undefined>;
}

export type MacosToolchain =
  | { readonly kind: "selected" }
  | { readonly kind: "installed"; readonly developerDirectory: string }
  | { readonly kind: "absent" };

/**
 * Where an SDK of at least `minimumSdkMajor` can be found. The release runners
 * select an older Xcode and also install newer ones, and every other helper
 * must keep the one that is selected, so only a build that needs the newer SDK
 * looks further.
 */
export async function findMacosToolchain(
  minimumSdkMajor: number,
  probes: MacosToolchainProbes = liveProbes,
): Promise<MacosToolchain> {
  const enough = (version: string | undefined) =>
    Number(/^\d+/.exec(version ?? "")?.[0] ?? 0) >= minimumSdkMajor;
  if (enough(await probes.sdkVersion(undefined))) return { kind: "selected" };
  for (const developerDirectory of macosToolchainCandidates(await probes.listApplications())) {
    if (enough(await probes.sdkVersion(developerDirectory)))
      return { kind: "installed", developerDirectory };
  }
  return { kind: "absent" };
}

/** The environment that makes Apple's tools use the toolchain that was found. */
export function macosToolchainEnvironment(
  toolchain: MacosToolchain,
  environment: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  return toolchain.kind === "installed"
    ? { ...environment, DEVELOPER_DIR: toolchain.developerDirectory }
    : environment;
}

export async function macosSwiftModuleCache(temporaryDirectory = tmpdir()): Promise<string> {
  // A compiled module records its cache path. Mixing /var and /private/var
  // in one cache made Swift load the same module as two definitions.
  const cache = join(await realpath(temporaryDirectory), "octant-swift-modules");
  await mkdir(cache, { recursive: true });
  return cache;
}

const liveProbes: MacosToolchainProbes = {
  listApplications: async () => {
    try {
      return await readdir("/Applications");
    } catch {
      return [];
    }
  },
  sdkVersion: async (developerDirectory) => {
    try {
      const { stdout } = await promisify(execFile)(
        "/usr/bin/xcrun",
        ["--sdk", "macosx", "--show-sdk-version"],
        {
          env:
            developerDirectory === undefined
              ? process.env
              : { ...process.env, DEVELOPER_DIR: developerDirectory },
          timeout: 60_000,
        },
      );
      return stdout.trim();
    } catch {
      return undefined;
    }
  },
};
