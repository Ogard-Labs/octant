import type {
  GithubAuthenticationCommand,
  GithubAuthenticationSnapshot,
  GithubProfileList,
  GithubProfileRef,
} from "@octant/contracts";
import { decodeGithubAuthenticationSnapshot, decodeGithubProfileList } from "@octant/contracts";
import { classifyGithubAuthentication, classifyGithubProfiles } from "@octant/domain";
import type {
  GhAuthenticationExecution,
  GhAuthenticationObservation,
  GhProfilesObservation,
} from "./ghAuthenticationPort";
import type { ResolvedGithubProfileTarget } from "./ghProfileEnvironment";
import type { GhOperationProbePort, GhOperationProbeResults } from "./ghRepositoryCataloguePort";

/** Narrow port for observing and updating host `gh` authentication state. */
export interface GithubAuthenticationReadPort {
  observe(signal: AbortSignal): Promise<GhAuthenticationObservation>;
  execute(
    command: GithubAuthenticationCommand,
    signal: AbortSignal,
  ): Promise<GhAuthenticationExecution>;
  observeProfiles?(signal: AbortSignal): Promise<GhProfilesObservation>;
}

export type GithubProfileResolution =
  | { readonly status: "ready"; readonly target: ResolvedGithubProfileTarget }
  | {
      readonly status: "refused";
      readonly reason:
        | "unauthorized"
        | "non-https-git-protocol"
        | "insecure-storage"
        | "external-token"
        | "unavailable";
    };

const DEFAULT_PROBE_TTL_MS = 30_000;

export class GithubCapabilityService {
  readonly #port: GithubAuthenticationReadPort;
  readonly #probes: GhOperationProbePort | undefined;
  readonly #now: () => number;
  readonly #probeTtlMs: number;
  readonly #onAuthenticationChanged: ((snapshot: GithubAuthenticationSnapshot) => void) | undefined;
  #cachedProbes: { readonly results: GhOperationProbeResults; readonly at: number } | undefined;
  constructor(
    port: GithubAuthenticationReadPort,
    options: {
      readonly probes?: GhOperationProbePort;
      readonly now?: () => number;
      readonly probeTtlMs?: number;
      readonly onAuthenticationChanged?: (snapshot: GithubAuthenticationSnapshot) => void;
    } = {},
  ) {
    this.#port = port;
    this.#probes = options.probes;
    this.#now = options.now ?? Date.now;
    this.#probeTtlMs = options.probeTtlMs ?? DEFAULT_PROBE_TTL_MS;
    this.#onAuthenticationChanged = options.onAuthenticationChanged;
  }
  async snapshot(signal: AbortSignal): Promise<GithubAuthenticationSnapshot> {
    const observation = await this.#port.observe(signal);
    if (observation.kind === "observed") {
      const operationProbes = await this.#observeOperationProbes(signal);
      return decodeOrUnavailable(
        classifyGithubAuthentication({
          accounts: observation.accounts.map((account) => ({
            ...account,
            ...(operationProbes === undefined ? {} : { operationProbes }),
          })),
        }),
      );
    }
    if (observation.kind === "unauthorized")
      return decodeOrUnavailable(classifyGithubAuthentication({ accounts: [] }));
    if (observation.kind === "external-token") {
      return decodeOrUnavailable(classifyGithubAuthentication({ externalToken: true }));
    }
    if (observation.kind === "rate-limited")
      return decodeOrUnavailable(classifyGithubAuthentication({ rateLimited: true }));
    return decodeOrUnavailable(classifyGithubAuthentication({ unavailable: true }));
  }

  /**
   * Lists every signed-in `gh` profile across github.com and Enterprise hosts.
   * Falls back cleanly to single-account observation when an injected test port
   * does not implement `observeProfiles`.
   */
  async profiles(signal: AbortSignal): Promise<GithubProfileList> {
    if (typeof this.#port.observeProfiles === "function") {
      const observation = await this.#port.observeProfiles(signal);
      if (observation.kind === "external-token") {
        return decodeProfilesOrUnavailable(classifyGithubProfiles({ externalToken: true }));
      }
      if (observation.kind !== "observed") {
        return decodeProfilesOrUnavailable(classifyGithubProfiles({ unavailable: true }));
      }
      return decodeProfilesOrUnavailable(
        classifyGithubProfiles({
          profiles: observation.profiles,
          ...(observation.externalToken === true ? { externalToken: true } : {}),
        }),
      );
    }
    const fallback = await this.#port.observe(signal);
    if (fallback.kind === "external-token") {
      return decodeProfilesOrUnavailable(classifyGithubProfiles({ externalToken: true }));
    }
    if (fallback.kind === "unauthorized") {
      return decodeProfilesOrUnavailable(classifyGithubProfiles({ profiles: [] }));
    }
    if (fallback.kind !== "observed") {
      return decodeProfilesOrUnavailable(classifyGithubProfiles({ unavailable: true }));
    }
    return decodeProfilesOrUnavailable(
      classifyGithubProfiles({
        profiles: fallback.accounts.map((account) => ({
          host: "github.com",
          login: account.login,
          active: true,
          kind: "healthy",
          source: account.source,
          scopes: account.scopes,
          gitProtocol: account.gitProtocol,
        })),
      }),
    );
  }

  /**
   * Verifies that one requested `(host, login)` profile is currently signed in
   * on this host with secure storage and HTTPS git protocol.
   */
  async resolveReadyProfile(
    ref: GithubProfileRef,
    signal: AbortSignal,
  ): Promise<GithubProfileResolution> {
    const listed = await this.profiles(signal);
    if (listed.status === "external-token") return { status: "refused", reason: "external-token" };
    if (listed.status !== "ready") return { status: "refused", reason: "unavailable" };
    const matched = listed.profiles.find(
      (profile) =>
        profile.host.toLowerCase() === ref.host.toLowerCase() &&
        profile.login.toLowerCase() === ref.login.toLowerCase(),
    );
    if (matched === undefined || matched.state === "error") {
      return { status: "refused", reason: "unauthorized" };
    }
    if (matched.state === "insecure-storage") {
      return { status: "refused", reason: "insecure-storage" };
    }
    if (matched.state === "non-https") {
      return { status: "refused", reason: "non-https-git-protocol" };
    }
    if (matched.state !== "ready") {
      return { status: "refused", reason: "unavailable" };
    }
    return {
      status: "ready",
      target: { host: matched.host, login: matched.login, active: matched.active },
    };
  }
  /**
   * The active signed-in profile on one GitHub host, which `gh` itself uses
   * for that host. A profile whose git protocol is SSH or whose token sits in
   * plain-text storage still reads, as it does for `gh` on its own. An ambient
   * token hides none of the stored profiles: the reads that take this profile
   * run `gh` without the token, so the stored login is the one they use.
   */
  async activeProfileOn(
    host: string,
    signal: AbortSignal,
    /** Only a profile in state ready, for a read that refuses the others. */
    options?: { readonly readyOnly?: boolean },
  ): Promise<ResolvedGithubProfileTarget | undefined> {
    const listed = await this.profiles(signal);
    if (listed.status !== "ready" && listed.status !== "external-token") return undefined;
    const matched = listed.profiles.find(
      (profile) =>
        profile.active &&
        profile.host.toLowerCase() === host.toLowerCase() &&
        (profile.state === "ready" ||
          (options?.readyOnly !== true &&
            (profile.state === "non-https" || profile.state === "insecure-storage"))),
    );
    return matched === undefined
      ? undefined
      : { host: matched.host, login: matched.login, active: true };
  }

  async execute(
    command: GithubAuthenticationCommand,
    signal: AbortSignal,
  ): Promise<GithubAuthenticationSnapshot> {
    const execution = await this.#port.execute(command, signal);
    // Setup, scope refresh, and logout all change what live probes would
    // prove; drop the bounded cache instead of advertising pre-command state.
    this.#cachedProbes = undefined;
    if (execution.kind === "device-flow") {
      const snapshot = decodeOrUnavailable({
        state: "unauthorized",
        capabilities: [],
        interaction: {
          kind: "device-flow",
          verificationUri: "https://github.com/login/device",
          userCode: execution.userCode,
        },
      });
      this.#onAuthenticationChanged?.(snapshot);
      return snapshot;
    }
    const snapshot = await this.snapshot(signal);
    this.#onAuthenticationChanged?.(snapshot);
    return snapshot;
  }

  /**
   * Capability is proved per operation with bounded, briefly cached live
   * probes. No probe port means no capability can be advertised.
   */
  async #observeOperationProbes(signal: AbortSignal): Promise<GhOperationProbeResults | undefined> {
    if (this.#probes === undefined) return undefined;
    const cached = this.#cachedProbes;
    if (cached !== undefined && this.#now() - cached.at < this.#probeTtlMs) {
      return cached.results;
    }
    let results: GhOperationProbeResults;
    try {
      results = await this.#probes.probeOperations(signal);
    } catch {
      return undefined;
    }
    // A cancelled probe command reads as a refused operation, so caching it
    // would deny every other caller until the entry expired.
    if (signal.aborted) return undefined;
    this.#cachedProbes = { results, at: this.#now() };
    return results;
  }
}

function decodeOrUnavailable(snapshot: GithubAuthenticationSnapshot): GithubAuthenticationSnapshot {
  try {
    return decodeGithubAuthenticationSnapshot(snapshot);
  } catch {
    return decodeGithubAuthenticationSnapshot(classifyGithubAuthentication({ unavailable: true }));
  }
}

function decodeProfilesOrUnavailable(list: GithubProfileList): GithubProfileList {
  try {
    return decodeGithubProfileList(list);
  } catch {
    return decodeGithubProfileList(classifyGithubProfiles({ unavailable: true }));
  }
}
