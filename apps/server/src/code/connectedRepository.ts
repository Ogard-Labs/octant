import type { ConnectedGitHubRepository } from "@octant/contracts/projects";
import { parseGithubRemote } from "@octant/domain/github-remote-identity";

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
 * The one GitHub host every observed remote names, when they name more than
 * one repository there (a fork's \`origin\` and \`upstream\`); undefined when any
 * remote fails to parse, or they name repositories on two hosts.
 */
export function connectedGitHubRemotesHost(
  remotes: ReadonlyArray<{
    readonly name: string;
    readonly fetchUrl: string;
    readonly pushUrl: string;
    readonly credentialed?: boolean;
  }>,
  admittedHosts?: ReadonlySet<string>,
): string | undefined {
  const identities = parseConnectedGitHubRemotes(remotes, admittedHosts);
  const host = identities?.[0]?.host;
  return host !== undefined && identities?.every((identity) => identity.host === host)
    ? host
    : undefined;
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
