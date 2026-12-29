import type {
  ConnectedGitHubRepository,
  GithubAuthenticationSnapshot,
  GithubProfileRef,
  ProjectGithubLogins,
} from "@octant/contracts";
import { classifyGithubAuthentication } from "@octant/domain";
import type { GhCommandPort } from "../checkout/ghPullRequestPort";
import { mapConcurrentOrdered } from "../checkout/boundedReads";
import { sanitizedEnvironment } from "./ghAuthenticationPort";
import {
  isValidGithubLogin,
  prepareGhProfileEnvironment,
  type PreparedGhProfileEnvironment,
} from "./ghProfileEnvironment";
import type { GithubCapabilityService, GithubProfileResolution } from "./githubCapabilityService";

export type ProjectGithubLoginFailure = {
  readonly status: "unavailable";
  readonly reason: "signed-out" | "disconnected" | "timeout" | "rate-limited" | "malformed";
  readonly retryAfterSeconds?: number;
};

type LoginResolution =
  | { readonly status: "ready"; readonly prepared: PreparedGhProfileEnvironment }
  | ProjectGithubLoginFailure;

const DISCONNECTED = { status: "unavailable", reason: "disconnected" } as const;
const SIGNED_OUT = { status: "unavailable", reason: "signed-out" } as const;

export const GITHUB_LOGIN_UNAVAILABLE =
  "This Project’s GitHub login is signed out or unavailable. Sign in again with gh, or choose another login on the Project’s page.";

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
    const listed = await this.#storedProfiles(signal);
    if (!listed) return { profiles: [], status: "unavailable" };
    const signedOut =
      saved !== undefined && !listed.some((entry) => sameGithubProfile(entry, saved));
    if (repository === undefined)
      return { profiles: [], status: signedOut ? "signed-out" : "unavailable" };
    const candidates = listed
      .filter(
        (entry) =>
          entry.host === repository.host &&
          entry.state === "ready" &&
          (requested === undefined || sameGithubProfile(entry, requested)),
      )
      .sort((a, b) => Number(b.active) - Number(a.active));
    const checked = await mapConcurrentOrdered(candidates, 2, async ({ host, login }) => {
      const result = await this.#verified({ host, login }, signal);
      if (result.status !== "ready") return undefined;
      const { prepared } = result;
      try {
        const path = repository.owner + "/" + repository.repository;
        const name = await this.#read(prepared, "repos/" + path, ".full_name", signal);
        return name.status === "ready" && name.value.toLowerCase() === path.toLowerCase()
          ? { host, login }
          : undefined;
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
  commandFor(
    profile: GithubProfileRef | undefined,
    readProfile: () => GithubProfileRef | undefined,
  ): GhCommandPort {
    return {
      run: async (args, options, signal) => {
        const current = () => !signal.aborted && sameGithubProfile(profile, readProfile());
        if (!this.#command || !current()) return { exitCode: 1, stdout: "" };
        if (!profile) return this.#command.run(args, options, signal);
        const prepared = await this.prepare(profile, signal);
        if (!prepared) return { exitCode: 1, stdout: "" };
        try {
          if (!current()) return { exitCode: 1, stdout: "" };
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
    const result = await this.resolve(profile, signal);
    return result.status === "ready" ? result.prepared : undefined;
  }

  /** The catalogue verifies the viewer in its own temporary gh configuration. */
  async storedProfile(
    profile: GithubProfileRef,
    signal: AbortSignal,
  ): Promise<GithubProfileResolution> {
    const listed = await this.#storedProfiles(signal);
    if (!listed) return { status: "refused", reason: "unavailable" };
    const entry = listed.find((item) => sameGithubProfile(item, profile));
    if (!entry) return { status: "refused", reason: "unauthorized" };
    if (entry.state !== "ready") return { status: "refused", reason: "unavailable" };
    return { status: "ready", target: { host: entry.host, login: entry.login, active: false } };
  }

  /** A failed refresh may retain stale data. Only a known sign-out revokes it. */
  async resolve(profile: GithubProfileRef, signal: AbortSignal): Promise<LoginResolution> {
    const match = await this.storedProfile(profile, signal);
    if (match.status === "refused")
      return match.reason === "unauthorized" ? SIGNED_OUT : DISCONNECTED;
    return this.#verified(match.target, signal);
  }

  async snapshot(
    profile: GithubProfileRef,
    signal: AbortSignal,
    probe: (environment: NodeJS.ProcessEnv) => Promise<GithubAuthenticationSnapshot>,
  ): Promise<GithubAuthenticationSnapshot> {
    const result = await this.resolve(profile, signal);
    if (result.status !== "ready") {
      if (result.reason === "rate-limited")
        return classifyGithubAuthentication({ rateLimited: true });
      return classifyGithubAuthentication({ unavailable: result.reason !== "signed-out" });
    }
    try {
      return await probe(result.prepared.environment);
    } finally {
      result.prepared.cleanup();
    }
  }

  async #storedProfiles(signal: AbortSignal) {
    if (!this.#command || signal.aborted) return undefined;
    const listed = await this.#accounts.profiles(signal).catch(() => undefined);
    // An ambient token is reported alongside the token-free gh status read.
    // It cannot supply a login or override a stored keyring profile.
    if (signal.aborted || (listed?.status !== "ready" && listed?.status !== "external-token"))
      return undefined;
    return listed.profiles;
  }

  async #verified(profile: GithubProfileRef, signal: AbortSignal): Promise<LoginResolution> {
    if (signal.aborted) return DISCONNECTED;
    const prepared = prepareGhProfileEnvironment(sanitizedEnvironment(process.env), {
      ...profile,
      active: false,
    });
    if (prepared === undefined) return DISCONNECTED;
    // A missing named keyring item can fall back to gh's legacy credential.
    const viewer = await this.#read(prepared, "user", ".login", signal);
    if (viewer.status === "ready" && viewer.value.toLowerCase() === profile.login.toLowerCase())
      return { status: "ready", prepared };
    prepared.cleanup();
    if (viewer.status !== "ready") return viewer;
    return isValidGithubLogin(viewer.value)
      ? SIGNED_OUT
      : { status: "unavailable", reason: "malformed" };
  }

  async #read(
    prepared: PreparedGhProfileEnvironment,
    endpoint: string,
    field: string,
    signal: AbortSignal,
  ): Promise<{ readonly status: "ready"; readonly value: string } | ProjectGithubLoginFailure> {
    try {
      const answer = await this.#command?.run(
        ["api", "--hostname", prepared.host, endpoint, "--jq", field],
        { environment: prepared.environment, stdin: undefined },
        signal,
      );
      if (!answer || signal.aborted) return DISCONNECTED;
      if (answer.timedOut) return { status: "unavailable", reason: "timeout" };
      if (answer.exitCode === 0) return { status: "ready", value: answer.stdout.trim() };
      const diagnostic = `${answer.stderr ?? ""}\n${answer.stdout}`;
      if (/rate limit|HTTP 429/i.test(diagnostic)) {
        const retry = /retry.after[:\s]+(\d{1,6})/i.exec(diagnostic)?.[1];
        return {
          status: "unavailable",
          reason: "rate-limited",
          ...(retry && { retryAfterSeconds: Number(retry) }),
        };
      }
      return answer.exitCode === 4 ||
        /HTTP 401|bad credentials|authentication required|not logged in/i.test(diagnostic)
        ? SIGNED_OUT
        : DISCONNECTED;
    } catch {
      return DISCONNECTED;
    }
  }
}
