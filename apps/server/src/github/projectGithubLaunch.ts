import type { GithubProfileRef, ProviderFailure } from "@octant/contracts";
import { Effect } from "effect";
import {
  GITHUB_LOGIN_UNAVAILABLE,
  sameGithubProfile,
  type ProjectGithubAccounts,
} from "./projectGithubAccounts";

/** A safe refusal for a local launch. Arbitrary process errors may contain private paths. */
export class ProjectGithubLoginUnavailable extends Error {
  constructor() {
    super(GITHUB_LOGIN_UNAVAILABLE);
  }
}

export type GithubLaunch = NonNullable<Awaited<ReturnType<ProjectGithubAccounts["launch"]>>> & {
  readonly current: () => boolean;
};

export type PrepareGithubLaunch = (signal: AbortSignal) => Promise<GithubLaunch | undefined>;

/** Read the host-owned choice when the command starts. undefined only means
 * the Project follows the CLI default. A broken pin must never mean that. */
export function projectGithubLaunch(
  read: () => GithubProfileRef | undefined,
  accounts: Pick<ProjectGithubAccounts, "launch"> | undefined,
  expected?: GithubProfileRef,
): PrepareGithubLaunch {
  return async (signal) => {
    const profile = read();
    if (expected && !sameGithubProfile(profile, expected))
      throw new ProjectGithubLoginUnavailable();
    if (!profile) return undefined;
    const launch = await accounts
      ?.launch(profile, AbortSignal.any([signal, AbortSignal.timeout(12_000)]))
      .catch(() => undefined);
    if (!launch) throw new ProjectGithubLoginUnavailable();
    const current = () => {
      try {
        return !signal.aborted && sameGithubProfile(profile, read());
      } catch {
        // The Project or its authority can disappear while the CLI is running.
        return false;
      }
    };
    if (!current()) {
      launch.cleanup();
      throw new ProjectGithubLoginUnavailable();
    }
    return { ...launch, current };
  };
}

export const githubLaunchFailure: ProviderFailure = {
  category: "unavailable",
  message: GITHUB_LOGIN_UNAVAILABLE,
};

/** Scoped to the provider process, including its shutdown and failed starts. */
export function acquireGithubLaunch(prepare: PrepareGithubLaunch) {
  return Effect.acquireRelease(
    Effect.tryPromise({ try: prepare, catch: () => githubLaunchFailure }),
    (launch) => Effect.sync(() => launch?.cleanup()),
  );
}
