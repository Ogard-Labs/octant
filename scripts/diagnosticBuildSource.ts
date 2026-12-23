import { execFileSync } from "node:child_process";

// Only at bundle build time. A rollback builds a different checkout from the
// workflow that signs it. Never infer a running binary's origin from a tag,
// its package version or the repository a person happens to have open.
function cleanReleaseHead(): string | undefined {
  try {
    const git = (...args: string[]) =>
      execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    if (git("status", "--porcelain", "--untracked-files=no") !== "") return undefined;
    return git("rev-parse", "HEAD");
  } catch {
    return undefined;
  }
}

export function releaseBuildSource(
  env: Readonly<Record<string, string | undefined>>,
  head = cleanReleaseHead,
) {
  const version = env.OCTANT_RELEASE_VERSION;
  if (env.GITHUB_ACTIONS !== "true" || env.GITHUB_REPOSITORY !== "Ogard-Labs/octant")
    return undefined;
  // Stable, Windows and headless builds do not all export SOURCE_COMMIT.
  // A release's event SHA is evidence only when the build actually contains
  // that exact source. Never fall through from a conflicting rollback input.
  const releaseWorkflow =
    /^Ogard-Labs\/octant\/\.github\/workflows\/release-(?:nightly|preview|stable|windows|build|headless)\.yml@/.test(
      env.GITHUB_WORKFLOW_REF ?? "",
    );
  const commit = env.SOURCE_COMMIT ?? (releaseWorkflow ? env.GITHUB_SHA : undefined);
  if (!commit || !/^[0-9a-f]{40}$/.test(commit) || head() !== commit) return undefined;
  if (version) return { version, commit };
  // Headless assigns its version after compilation. The binary can still
  // identify its source independently of its launcher's version label.
  return releaseWorkflow ? { commit } : undefined;
}

export const diagnosticBuildDefine = {
  __OCTANT_RELEASE_SOURCE__: JSON.stringify(releaseBuildSource(process.env) ?? null),
};
