import {
  decodeThreadBoardPullRequestIdentity,
  type ThreadBoardPullRequestIdentity,
} from "@octant/contracts";

/** A lowercase DNS hostname, with the port an HTTPS remote may name. */
const HOST =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+(?::[1-9]\d{0,4})?$/;

/**
 * The GitHub host a Project's remotes name: its connected repository's, or the
 * one host a fork's remotes share. Undefined while the server has not
 * resolved one (right after a restart, before \`gh\` admits an Enterprise
 * host; a remote that could not be read), so no address is drawn on a
 * guessed github.com.
 */
export function projectRepositoryHost(
  projects: ReadonlyArray<{
    readonly id: string;
    readonly connectedRepository?: { readonly host: string } | undefined;
    readonly repositoryHost?: string | undefined;
  }>,
  projectId: string,
): string | undefined {
  const project = projects.find((candidate) => String(candidate.id) === String(projectId));
  return project?.connectedRepository?.host ?? project?.repositoryHost;
}

/**
 * Whether a pull-request identity makes an address at all. A menu asks this to
 * offer Open on GitHub; the action builds the address on the Project's host.
 */
export function pullRequestIdentityIsAddressable(
  identity: ThreadBoardPullRequestIdentity,
): boolean {
  return githubPullRequestUrl(identity, "github.com") !== undefined;
}

/**
 * The address of an exact pull-request identity on its Project's GitHub host,
 * or nothing, also when the host is not known.
 *
 * The address is built from the identity rather than carried as a string, so
 * there is no URL for a stale snapshot or a hostile title to smuggle in. It is
 * refused when the identity itself does not decode (an owner or repository the
 * contract would never accept) or when the built address does not round-trip
 * to exactly `<host>/<owner>/<name>/pull/<number>` — which is what rules out
 * credentials, a different host, or a query the owner name tried to carry.
 */
export function githubPullRequestUrl(
  identity: ThreadBoardPullRequestIdentity,
  host: string | undefined,
): string | undefined {
  if (host === undefined) return undefined;
  try {
    decodeThreadBoardPullRequestIdentity(identity);
  } catch {
    return undefined;
  }
  if (!HOST.test(host)) return undefined;
  const path = `/${identity.repositoryOwner}/${identity.repositoryName}/pull/${String(identity.number)}`;
  let url: URL;
  try {
    url = new URL(`https://${host}${path}`);
  } catch {
    return undefined;
  }
  if (
    url.protocol !== "https:" ||
    url.host !== host ||
    url.username !== "" ||
    url.password !== "" ||
    url.search !== "" ||
    url.hash !== "" ||
    url.pathname !== path
  ) {
    return undefined;
  }
  return url.toString();
}
