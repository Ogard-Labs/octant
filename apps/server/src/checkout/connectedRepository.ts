import type { ConnectedGitHubRepository } from "@octant/contracts/projects";
import {
  isRecognisedGithubHost,
  parseGithubRemote,
  remoteHostOf,
  remoteNamedHost,
} from "@octant/domain/github-remote-identity";

/**
 * Parse every observed Git remote into its unique GitHub repository identities,
 * failing closed (`undefined`) if any remote is credentialed, non-GitHub,
 * malformed, or has mismatched fetch/push identities. A remote connects on a
 * recognised GitHub host or on one of `admittedHosts` (see
 * `GithubAdmittedHosts`); the same owner and name on two hosts are two
 * repositories.
 */
export function parseConnectedGitHubRemotes(
  remotes: ReadonlyArray<{
    readonly name: string;
    readonly fetchUrl: string;
    readonly pushUrl: string;
    readonly credentialed?: boolean;
  }>,
  admittedHosts?: ReadonlySet<string>,
): ReadonlyArray<ConnectedGitHubRepository> | undefined {
  const candidates: ConnectedGitHubRepository[] = [];
  for (const remote of remotes) {
    const fetch = parseGitHubRemote(remote.fetchUrl, admittedHosts);
    const push = parseGitHubRemote(remote.pushUrl, admittedHosts);
    if (
      remote.credentialed === true ||
      fetch === undefined ||
      push === undefined ||
      !sameIdentity(fetch, push)
    ) {
      return undefined;
    }
    candidates.push(fetch);
  }
  return uniqueIdentities(candidates);
}

/**
 * Resolve one safe GitHub identity from a checkout's observed remotes.
 *
 * The caller supplies only Git's already-observed fetch/push URLs. This
 * function never returns either URL, and it refuses anything credentialed,
 * non-GitHub, malformed, or ambiguous. Exactly one unambiguous GitHub identity
 * may be projected.
 */
export function resolveConnectedGitHubRepository(
  remotes: ReadonlyArray<{
    readonly name: string;
    readonly fetchUrl: string;
    readonly pushUrl: string;
    readonly credentialed?: boolean;
  }>,
  admittedHosts?: ReadonlySet<string>,
): ConnectedGitHubRepository | undefined {
  const identities = parseConnectedGitHubRemotes(remotes, admittedHosts);
  return identities !== undefined && identities.length === 1 ? identities[0] : undefined;
}

/**
 * Where a checkout Project's remotes place it when they connect no single
 * repository. Remotes that all name github.com, or none at all, are on
 * github.com, as every Project was before Enterprise hosts: a fork's `origin`
 * and `upstream` name no single repository but stay there. Remotes that all
 * name one other GitHub host (recognised by its name or admitted by `gh`),
 * each well formed, are on that host: an Enterprise fork. Anything else is
 * unresolved and names no host, so nothing reaches github.com for it and
 * nobody is told to sign in to GitLab, a look-alike such as
 * `github.com.evil.com` or an SSH alias such as `github.com-work`.
 */
export function unconnectedRemotesHost(
  remotes: ReadonlyArray<{ readonly fetchUrl: string; readonly pushUrl: string }>,
  admittedHosts: ReadonlySet<string>,
):
  | { readonly status: "resolved"; readonly host: string }
  | { readonly status: "unresolved" }
  | { readonly status: "none" } {
  // A remote counts by the host it names however it is written: credentialed,
  // plain http, one label or a trailing dot still names a host, and one other
  // than github.com is never read as github.com.
  const named = new Set<string>();
  const formed = new Set<string | undefined>();
  for (const remote of remotes) {
    for (const url of [remote.fetchUrl, remote.pushUrl]) {
      const host = remoteNamedHost(url);
      if (host === undefined) continue;
      named.add(host);
      formed.add(remoteHostOf(url));
    }
  }
  if (named.size === 0 || (named.size === 1 && named.has("github.com"))) {
    return { status: "none" };
  }
  const [only] = formed;
  return named.size === 1 &&
    formed.size === 1 &&
    only !== undefined &&
    (isRecognisedGithubHost(only) || admittedHosts.has(only))
    ? { status: "resolved", host: only }
    : { status: "unresolved" };
}

type ParsedIdentity = ConnectedGitHubRepository;

function parseGitHubRemote(
  value: string,
  admittedHosts: ReadonlySet<string> | undefined,
): ConnectedGitHubRepository | undefined {
  const parsed = parseGithubRemote(value, admittedHosts);
  return parsed.status === "resolved"
    ? {
        host: parsed.identity.host,
        owner: parsed.identity.owner,
        repository: parsed.identity.name,
      }
    : undefined;
}

function sameIdentity(left: ConnectedGitHubRepository, right: ConnectedGitHubRepository) {
  return (
    left.host === right.host &&
    left.owner.toLowerCase() === right.owner.toLowerCase() &&
    left.repository.toLowerCase() === right.repository.toLowerCase()
  );
}

function uniqueIdentities(candidates: ReadonlyArray<ParsedIdentity>) {
  const identities: ParsedIdentity[] = [];
  for (const candidate of candidates) {
    if (!identities.some((identity) => sameIdentity(identity, candidate))) {
      identities.push({
        host: candidate.host,
        owner: candidate.owner,
        repository: candidate.repository,
      });
    }
  }
  return identities;
}
