import type {
  ConnectedGitHubRepository,
  GithubProfileRef,
  ProjectGithubLogins,
} from "@octant/contracts";
import type { GhCommandPort } from "../code/ghPullRequestPort";
import { mapConcurrentOrdered } from "../code/boundedReads";
import { sanitizedEnvironment } from "./ghAuthenticationPort";
import {
  prepareGhProfileEnvironment,
  type PreparedGhProfileEnvironment,
} from "./ghProfileEnvironment";
import type { GithubCapabilityService } from "./githubCapabilityService";

export const GITHUB_LOGIN_UNAVAILABLE =
  "This Project’s GitHub login is signed out or unavailable. Sign in again with gh or choose another login in More settings.";

export function sameGithubProfile(
  left: GithubProfileRef | undefined,
  right: GithubProfileRef | undefined,
): boolean {
  return left?.host === right?.host && left?.login.toLowerCase() === right?.login.toLowerCase();
}

/** The CLI alone reads the keyring. Even a currently active login must stay
 * pinned if the person changes the default in another shell. */
export class ProjectGithubAccounts {
  readonly #accounts: Pick<GithubCapabilityService, "profiles">;
  readonly #command: GhCommandPort | undefined;

  constructor(
    accounts: Pick<GithubCapabilityService, "profiles">,
    command: GhCommandPort | undefined,
  ) {
    this.#accounts = accounts;
    this.#command = command;
  }

  async choices(
    repository: ConnectedGitHubRepository | undefined,
    saved: GithubProfileRef | undefined,
    signal: AbortSignal,
    requested?: GithubProfileRef,
  ): Promise<ProjectGithubLogins> {
    if (!repository && !saved) return { profiles: [], status: "unavailable" };
    const listed = await this.#accounts.profiles(signal);
    if (listed.status !== "ready" || this.#command === undefined)
      return { profiles: [], status: "unavailable" };
    const signedOut =
      saved !== undefined &&
      !listed.profiles.some((entry) => sameGithubProfile(entry, saved) && entry.state !== "error");
    if (repository === undefined)
      return { profiles: [], status: signedOut ? "signed-out" : "unavailable" };
    const candidates = listed.profiles
      .filter(
        (entry) =>
          entry.host === repository.host &&
          entry.state === "ready" &&
          (requested === undefined || sameGithubProfile(entry, requested)),
      )
      .sort((a, b) => Number(b.active) - Number(a.active));
    const checked = await mapConcurrentOrdered(candidates, 2, async ({ host, login }) => {
      const prepared = await this.#verified({ host, login }, signal);
      if (prepared === undefined) return undefined;
      try {
        const path = repository.owner + "/" + repository.repository;
        const name = await this.#read(prepared, "repos/" + path, ".full_name", signal);
        return name?.toLowerCase() === path.toLowerCase() ? { host, login } : undefined;
      } finally {
        prepared.cleanup();
      }
    });
    const profiles = checked.filter((entry) => entry !== undefined);
    const reachable =
      saved === undefined
        ? profiles.length > 0
        : profiles.some((entry) => sameGithubProfile(entry, saved));
    return { profiles, status: signedOut ? "signed-out" : reachable ? "ready" : "unreachable" };
  }

  /** A launch gets just two non-secret values, never the host environment. */
  async launch(profile: GithubProfileRef, signal: AbortSignal) {
    const prepared = await this.prepare(profile, signal);
    const configDirectory = prepared?.environment.GH_CONFIG_DIR;
    if (!prepared || !configDirectory) {
      prepared?.cleanup();
      return undefined;
    }
    return { github: { host: profile.host, configDirectory }, cleanup: prepared.cleanup };
  }

  /** Wrap only host-authorized commands, keeping the viewer check and the
   * command in the same private configuration. */
  commandFor(profile: GithubProfileRef): GhCommandPort {
    return {
      run: async (args, options, signal) => {
        const prepared = await this.prepare(profile, signal);
        if (!prepared || !this.#command) return { exitCode: 1, stdout: "" };
        try {
          return await this.#command.run(
            args,
            { ...options, environment: prepared.environment },
            signal,
          );
        } finally {
          prepared.cleanup();
        }
      },
    };
  }

  async prepare(
    profile: GithubProfileRef,
    signal: AbortSignal,
  ): Promise<PreparedGhProfileEnvironment | undefined> {
    if (!this.#command) return undefined;
    const listed = await this.#accounts.profiles(signal);
    const entry = listed.profiles.find(
      (item) => sameGithubProfile(item, profile) && item.state === "ready",
    );
    if (!entry || listed.status !== "ready" || signal.aborted) return undefined;
    return this.#verified({ host: entry.host, login: entry.login }, signal);
  }

  async #verified(profile: GithubProfileRef, signal: AbortSignal) {
    if (signal.aborted) return undefined;
    const prepared = prepareGhProfileEnvironment(sanitizedEnvironment(process.env), {
      ...profile,
      active: false,
    });
    if (prepared === undefined) return undefined;
    // A missing named keyring item can fall back to gh's legacy credential.
    const viewer = await this.#read(prepared, "user", ".login", signal);
    if (!signal.aborted && viewer?.toLowerCase() === profile.login.toLowerCase()) return prepared;
    prepared.cleanup();
    return undefined;
  }

  async #read(
    prepared: PreparedGhProfileEnvironment,
    endpoint: string,
    field: string,
    signal: AbortSignal,
  ) {
    try {
      const answer = await this.#command?.run(
        ["api", "--hostname", prepared.host, endpoint, "--jq", field],
        { environment: prepared.environment, stdin: undefined },
        signal,
      );
      return answer?.exitCode === 0 && !answer.timedOut ? answer.stdout.trim() : undefined;
    } catch {
      return undefined;
    }
  }
}
