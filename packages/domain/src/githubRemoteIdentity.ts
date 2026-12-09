export interface GithubRemoteIdentity {
  /** Lowercase host name, with an HTTPS remote's port when it names one. */
  readonly host: string;
  readonly owner: string;
  readonly name: string;
}

export type GithubRemoteParseResult =
  | { readonly status: "resolved"; readonly identity: GithubRemoteIdentity }
  | { readonly status: "unconnected" };

const OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;
const NAME_PATTERN = /^(?!\.{1,2}$)[A-Za-z0-9_.-]{1,100}$/;
const SCP_REMOTE = /^git@([^/:@\s]+):([^/:]+\/[^/]+?)(?:\.git)?$/;
const HOSTNAME_PATTERN =
  /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

/**
 * A GitHub host recognised by its name alone: github.com, GitHub's
 * data-residency hosts (`*.ghe.com`), and any host one of whose DNS labels is
 * exactly `github`. Such a remote connects before any `gh` profile is read; a
 * missing sign-in shows as signed out, not as an unconnected Project.
 */
export function isRecognisedGithubHost(host: string): boolean {
  const name = host.split(":")[0] ?? "";
  return name.endsWith(".ghe.com") || name.split(".").includes("github");
}

/**
 * Resolve a git remote to a GitHub host, owner and name, or fail closed.
 * HTTPS, SCP-style, and ssh:// remotes are accepted on a recognised host
 * ({@link isRecognisedGithubHost}) or on a host in `admittedHosts` (an
 * Enterprise host the person's `gh` is signed in to). An HTTPS remote's port
 * belongs to the host; an ssh:// remote's port is the SSH port and is dropped.
 * Userinfo, credentials, IP addresses and any other host stay unconnected.
 */
export function parseGithubRemote(
  remote: string,
  admittedHosts: ReadonlySet<string> = new Set(),
): GithubRemoteParseResult {
  const trimmed = remote.trim();
  if (trimmed.length === 0 || trimmed.includes("\0")) return { status: "unconnected" };

  const scp = SCP_REMOTE.exec(trimmed);
  if (scp?.[1] !== undefined && scp[2] !== undefined) {
    return identityFromPath(scp[1].toLowerCase(), scp[2], admittedHosts);
  }

  try {
    const url = new URL(trimmed);
    if (url.protocol !== "https:" && url.protocol !== "ssh:") return { status: "unconnected" };
    if (url.password !== "") return { status: "unconnected" };
    if (url.search !== "" || url.hash !== "") return { status: "unconnected" };
    // HTTPS userinfo is always credential material. ssh:// may carry the
    // conventional `git` login; any other username is treated as userinfo.
    if (url.protocol === "https:" && url.username !== "") return { status: "unconnected" };
    if (url.protocol === "ssh:" && url.username !== "" && url.username !== "git") {
      return { status: "unconnected" };
    }
    // `URL` lowercases the host and drops HTTPS's default port.
    const host = url.protocol === "https:" ? url.host : url.hostname;
    const path = url.pathname.replace(/^\//, "").replace(/\.git$/, "");
    return identityFromPath(host, path, admittedHosts);
  } catch {
    return { status: "unconnected" };
  }
}

function identityFromPath(
  host: string,
  path: string,
  admittedHosts: ReadonlySet<string>,
): GithubRemoteParseResult {
  const [name = "", port] = host.split(":");
  if (
    !HOSTNAME_PATTERN.test(name) ||
    /^\d+(?:\.\d+)+$/.test(name) ||
    (port !== undefined && !/^[1-9]\d{0,4}$/.test(port)) ||
    Number(port ?? 1) > 65_535 ||
    (!isRecognisedGithubHost(host) && !admittedHosts.has(host))
  ) {
    return { status: "unconnected" };
  }
  const segments = path.split("/");
  if (segments.length !== 2) return { status: "unconnected" };
  const [owner, repository] = segments;
  if (owner === undefined || repository === undefined) return { status: "unconnected" };
  if (!OWNER_PATTERN.test(owner) || !NAME_PATTERN.test(repository)) {
    return { status: "unconnected" };
  }
  if (owner.includes("..") || repository.includes("..")) return { status: "unconnected" };
  return { status: "resolved", identity: { host, owner, name: repository } };
}
