import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  acceptedReportedHostVersion,
  HEADLESS_ARTIFACT_MANIFEST_FILENAME,
} from "@octant/host-runtime";

// In a headless artifact the CLI bundle is `bin/octant` and the server is
// `lib/server/main.mjs` beside it, with no repository checkout around them.
// The repository-relative `apps/server` path the development CLI uses does
// not exist there, which made an installed `octant server run` fail.

export interface ServerStartCommand {
  readonly command: string;
  readonly args: readonly string[];
  /** Environment the server child needs on top of the caller's own. */
  readonly env?: Readonly<Record<string, string>>;
}

/**
 * The artifact root this CLI module runs from, or `undefined` when it runs
 * from source. A root is recognised only by the manifest the artifact build
 * writes next to `bin/`.
 */
export function resolveInstalledArtifactRoot(
  moduleUrl: string,
  exists: (path: string) => boolean = existsSync,
): string | undefined {
  if (!moduleUrl.startsWith("file:")) return undefined;
  const root = dirname(dirname(fileURLToPath(moduleUrl)));
  return exists(join(root, HEADLESS_ARTIFACT_MANIFEST_FILENAME)) ? root : undefined;
}

/**
 * Runs the artifact's own server under the runtime running this CLI. The
 * server verifies the artifact named by `OCTANT_ARTIFACT_ROOT` before it opens
 * anything, serves the artifact's web assets, and reports the version stamped
 * on that artifact.
 *
 * `OCTANT_ARTIFACT_VERSION` is always set. The launcher merges this environment
 * after the parent process, so omitting the key would keep a version inherited
 * from the parent. An empty value is treated as unset.
 */
export function installedArtifactServerStartCommand(
  artifactRoot: string,
  runtimeExecutable: string,
): ServerStartCommand {
  const artifactVersion = readInstalledArtifactVersion(artifactRoot);
  return {
    command: runtimeExecutable,
    // A runtime flag, not NODE_USE_SYSTEM_CA, so `gh`, `glab` and provider
    // children do not inherit it: the host trusts the system certificate store.
    args: ["--use-system-ca", join(artifactRoot, "lib", "server", "main.mjs")],
    env: {
      OCTANT_ARTIFACT_ROOT: artifactRoot,
      OCTANT_ARTIFACT_VERSION: artifactVersion ?? "",
      OCTANT_WEB_DIST_PATH: join(artifactRoot, "share", "web"),
    },
  };
}

export function readInstalledArtifactVersion(artifactRoot: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(
      readFileSync(join(artifactRoot, HEADLESS_ARTIFACT_MANIFEST_FILENAME), "utf8"),
    );
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return undefined;
    const version = (parsed as { readonly artifactVersion?: unknown }).artifactVersion;
    return typeof version === "string" ? acceptedReportedHostVersion(version) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The version reported by `octant --version`: when running from an installed
 * headless artifact, reads the manifest next to `bin/` so the CLI always
 * matches the server before and after a `current` link swap; otherwise uses
 * `OCTANT_CLI_VERSION` or reports `"development"`.
 */
export function resolveInstalledCliVersion(
  moduleUrl: string,
  environment: Readonly<Record<string, string | undefined>>,
  exists: (path: string) => boolean = existsSync,
): string {
  const artifactRoot = resolveInstalledArtifactRoot(moduleUrl, exists);
  if (artifactRoot !== undefined) {
    const manifestVersion = readInstalledArtifactVersion(artifactRoot);
    if (manifestVersion !== undefined) return manifestVersion;
  }
  const stamped = environment.OCTANT_CLI_VERSION;
  return stamped !== undefined && /^[0-9A-Za-z.+-]{1,64}$/.test(stamped) ? stamped : "development";
}
