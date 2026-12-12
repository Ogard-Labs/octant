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

// A top-level domain is letters, or an internationalised one in punycode;
// never a hyphenated label like `com-work`, which only an SSH alias has.
const TOP_LEVEL_LABEL = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;

/**
 * A GitHub host recognised by its name alone: github.com, GitHub's
 * data-residency hosts (`*.ghe.com`), and any host one of whose DNS labels is
 * exactly `github`. Such a remote connects before any `gh` profile is read; a
 * missing sign-in shows as signed out, not as an unconnected Project.
 *
 * Two names that the label rule would otherwise admit are left out, because
 * a sign-in line for them could only mislead: a name that carries
 * `github.com` anywhere but at its end (`github.com.evil.com`), and a name
 * whose last label is no top-level domain (`github.com-work`, an SSH alias).
 * `gh` signed in to such a name still admits it.
 */
export function isRecognisedGithubHost(host: string): boolean {
  const name = host.split(":")[0] ?? "";
  const labels = name.split(".");
  const last = labels.at(-1) ?? "";
  if (!TOP_LEVEL_LABEL.test(last)) return false;
  const mimicsGithubCom = labels.some(
    (label, index) =>
      label === "github" && labels[index + 1] === "com" && index !== labels.length - 2,
  );
  if (mimicsGithubCom) return false;
  return name.endsWith(".ghe.com") || labels.includes("github");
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
  const parsed = splitRemote(remote);
  return parsed === undefined
    ? { status: "unconnected" }
    : identityFromPath(parsed.host, parsed.path, admittedHosts);
}

/**
 * The host a remote names when it is otherwise a well-formed repository
 * remote, whether or not that host connects; undefined for a local path, a
 * credentialed URL, or a malformed host. A Project whose remote names a host
 * nobody signed in to is placed there, never on github.com.
 */
export function remoteHostOf(remote: string): string | undefined {
  const parsed = splitRemote(remote);
  if (parsed === undefined) return undefined;
  return identityFromPath(parsed.host, parsed.path, new Set([parsed.host])).status === "resolved"
    ? parsed.host
    : undefined;
}

/**
 * The host any remote names, however it is written: an scp-style `host:path`
 * with or without a user, or a URL of any protocol but `file:`, without its
 * user, port or trailing dot. Undefined for a local path. It decides only
 * whether a remote names a host other than github.com; it connects nothing.
 */
export function remoteNamedHost(remote: string): string | undefined {
  const trimmed = remote.trim();
  if (trimmed.length === 0) return undefined;
  const scp = /^(?:[^@/\s]+@)?([^/:@\s]+):(?!\/\/)/.exec(trimmed);
  const raw = (() => {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
      try {
        const url = new URL(trimmed);
        return url.protocol === "file:" ? undefined : url.hostname;
      } catch {
        return undefined;
      }
    }
    // `C:\repo` and `./a:b` are paths, not hosts.
    if (scp?.[1] !== undefined && scp[1].length > 1 && !trimmed.startsWith(".")) return scp[1];
    return undefined;
  })();
  if (raw === undefined || raw === "") return undefined;
  return raw.toLowerCase().replace(/\.$/, "");
}

function splitRemote(remote: string): { readonly host: string; readonly path: string } | undefined {
  const trimmed = remote.trim();
  if (trimmed.length === 0 || trimmed.includes("\0")) return undefined;

  const scp = SCP_REMOTE.exec(trimmed);
  if (scp?.[1] !== undefined && scp[2] !== undefined) {
    return { host: scp[1].toLowerCase(), path: scp[2] };
  }

  try {
    const url = new URL(trimmed);
    if (url.protocol !== "https:" && url.protocol !== "ssh:") return undefined;
    if (url.password !== "") return undefined;
    if (url.search !== "" || url.hash !== "") return undefined;
    // HTTPS userinfo is always credential material. ssh:// may carry the
    // conventional `git` login; any other username is treated as userinfo.
    if (url.protocol === "https:" && url.username !== "") return undefined;
    if (url.protocol === "ssh:" && url.username !== "" && url.username !== "git") return undefined;
    // `URL` lowercases the host and drops HTTPS's default port.
    const host = url.protocol === "https:" ? url.host : url.hostname;
    return { host, path: url.pathname.replace(/^\//, "").replace(/\.git$/, "") };
  } catch {
    return undefined;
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
