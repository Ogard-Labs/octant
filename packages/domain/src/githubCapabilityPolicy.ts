import type {
  GithubAuthenticationSnapshot,
  GithubConnectedProfile,
  GithubProfileList,
} from "@octant/contracts";

export interface GithubProfileObservation {
  readonly host: string;
  readonly login: string;
  readonly active: boolean;
  readonly kind: "healthy" | "error";
  readonly source?: string;
  readonly scopes?: readonly string[];
  readonly gitProtocol?: string;
}

export interface GithubProfilesClassificationInput {
  readonly externalToken?: boolean;
  readonly unavailable?: boolean;
  readonly profiles?: readonly GithubProfileObservation[];
}

export interface GithubAccountObservation {
  readonly login: string;
  readonly source: string;
  readonly scopes?: readonly string[];
  /** Reported by `gh auth status`; only HTTPS is safe for managed clone flows. */
  readonly gitProtocol?: string;
  /** Operation-level evidence collected by a host adapter, never inferred from scopes. */
  readonly operationProbes?: Partial<
    Record<"repository-catalogue" | "issues-read" | "pull-requests-read" | "projects-read", boolean>
  >;
}

export interface GithubAuthenticationInput {
  readonly externalToken?: boolean;
  readonly rateLimited?: boolean;
  readonly unavailable?: boolean;
  readonly accounts?: readonly GithubAccountObservation[];
}

const SECURE_SOURCES = new Set(["keyring", "keychain", "credential-store"]);
const INSECURE_SOURCES = new Set(["plaintext", "file", "config-file"]);

function isInsecureSource(source: string): boolean {
  return INSECURE_SOURCES.has(source) || /(?:^|[\\/])hosts\.ya?ml$/i.test(source);
}

/** Convert a narrow, token-free gh observation into honest capability state. */
export function classifyGithubAuthentication(
  input: GithubAuthenticationInput,
): GithubAuthenticationSnapshot {
  if (input.externalToken) return { state: "external-token", capabilities: [] };
  if (input.rateLimited) return { state: "rate-limited", capabilities: [] };
  if (input.unavailable) return { state: "unavailable", capabilities: [] };
  const accounts = input.accounts ?? [];
  if (accounts.length === 0) return { state: "unauthorized", capabilities: [] };
  if (accounts.length !== 1) return { state: "unavailable", capabilities: [] };
  const account = accounts[0]!;
  if (isInsecureSource(account.source)) return { state: "insecure-storage", capabilities: [] };
  if (!SECURE_SOURCES.has(account.source)) return { state: "unavailable", capabilities: [] };
  if (account.gitProtocol !== "https") return { state: "unavailable", capabilities: [] };
  const scopes = [...new Set(account.scopes ?? [])].sort();
  // OAuth scopes are only a maximum permission envelope. SSO, repository
  // policy, and disabled GitHub features can still reject the individual
  // operations, so no capability is advertised until its normalized probe
  // succeeds.
  const proven = account.operationProbes ?? {};
  const repositoryReadable = proven["repository-catalogue"] === true;
  const issuesReadable = proven["issues-read"] === true;
  const pullRequestsReadable = proven["pull-requests-read"] === true;
  const projectsReadable = proven["projects-read"] === true;
  const capabilities = [
    {
      kind: "repository-catalogue" as const,
      available: repositoryReadable,
      ...(repositoryReadable ? {} : { remediation: "operation-probe-required" }),
    },
    {
      kind: "issues-read" as const,
      available: issuesReadable,
      ...(issuesReadable ? {} : { remediation: "operation-probe-required" }),
    },
    {
      kind: "pull-requests-read" as const,
      available: pullRequestsReadable,
      ...(pullRequestsReadable ? {} : { remediation: "operation-probe-required" }),
    },
    {
      kind: "projects-read" as const,
      available: projectsReadable,
      ...(projectsReadable ? {} : { remediation: "operation-probe-required" }),
    },
  ];
  return {
    state: capabilities.some((capability) => !capability.available) ? "scope-limited" : "ready",
    account: { login: account.login, gitProtocol: "https", scopes },
    capabilities,
  };
}

/**
 * Convert all observed `gh` accounts across github.com and Enterprise hosts
 * into honest per-profile readiness. Insecure storage, non-HTTPS protocols,
 * unknown credential stores, and errored logins stay visible for remediation
 * while failing closed before any read or clone runs.
 */
export function classifyGithubProfiles(
  input: GithubProfilesClassificationInput,
): GithubProfileList {
  if (input.externalToken && input.profiles === undefined) {
    return { status: "external-token", profiles: [], remediation: EXTERNAL_TOKEN_REMEDIATION };
  }
  if (input.unavailable) {
    return { status: "unavailable", profiles: [] };
  }
  const classified: GithubConnectedProfile[] = (input.profiles ?? []).slice(0, 32).map((entry) => {
    const gitProtocol: GithubConnectedProfile["gitProtocol"] =
      entry.gitProtocol === "https" || entry.gitProtocol === "ssh" ? entry.gitProtocol : "unknown";
    const scopes = [...new Set(entry.scopes ?? [])].sort();
    if (entry.kind === "error") {
      return {
        host: entry.host,
        login: entry.login,
        active: entry.active,
        gitProtocol,
        scopes,
        state: "error",
        remediation: "Reauthenticate this gh account before cloning.",
      };
    }
    const source = entry.source ?? "";
    if (isInsecureSource(source)) {
      return {
        host: entry.host,
        login: entry.login,
        active: entry.active,
        gitProtocol,
        scopes,
        state: "insecure-storage",
        remediation: "Move this gh credential to secure storage before cloning.",
      };
    }
    if (!SECURE_SOURCES.has(source)) {
      return {
        host: entry.host,
        login: entry.login,
        active: entry.active,
        gitProtocol,
        scopes,
        state: "unavailable",
        remediation: "This gh account uses an unsupported credential store.",
      };
    }
    if (gitProtocol !== "https") {
      return {
        host: entry.host,
        login: entry.login,
        active: entry.active,
        gitProtocol,
        scopes,
        state: "non-https",
        remediation: "Configure this gh profile for HTTPS git protocol before cloning with Octant.",
      };
    }
    return {
      host: entry.host,
      login: entry.login,
      active: entry.active,
      gitProtocol: "https",
      scopes,
      state: "ready",
    };
  });
  classified.sort((left, right) => {
    if (left.host !== right.host) {
      if (left.host === "github.com") return -1;
      if (right.host === "github.com") return 1;
      return left.host.localeCompare(right.host);
    }
    if (left.active !== right.active) return left.active ? -1 : 1;
    return left.login.localeCompare(right.login);
  });
  // An ambient token does not hide the stored profiles; the list still says
  // one is set, so clones keep refusing while Projects read their hosts.
  return input.externalToken
    ? { status: "external-token", profiles: classified, remediation: EXTERNAL_TOKEN_REMEDIATION }
    : { status: "ready", profiles: classified };
}

const EXTERNAL_TOKEN_REMEDIATION =
  "Unset ambient GitHub token environment variables to use signed-in gh profiles.";
