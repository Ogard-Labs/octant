import {
  decodeThreadBoardPullRequestIdentity,
  type ThreadBoardPullRequestIdentity,
} from "@octant/contracts";

/** A lowercase DNS hostname, with the port an HTTPS remote may name. */
const HOST =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+(?::[1-9]\d{0,4})?$/;

/**
 * The GitHub host of a Project's connected repository: an Enterprise host, or
 * github.com for a Project with no connected repository or one not found.
 */
export function projectRepositoryHost(
  projects: ReadonlyArray<{
    readonly id: string;
    readonly connectedRepository?: { readonly host: string } | undefined;
  }>,
  projectId: string,
): string {
  const project = projects.find((candidate) => String(candidate.id) === String(projectId));
  return project?.connectedRepository?.host ?? "github.com";
}

/**
 * The address of an exact pull-request identity on its Project's GitHub host,
 * github.com unless told otherwise, or nothing.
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
  host = "github.com",
): string | undefined {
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
