/**
 * Forge-neutral repository identity: which repository on which host of which
 * forge. A repository is equal to another only when forge, host and path all
 * match; the path is compared ignoring ASCII case.
 */
export interface ForgeRepositoryIdentity {
  /** An open forge token such as `github` or `gitlab`. */
  readonly forge: string;
  /** Lowercase host, with an HTTPS remote's non-default port when it names one. */
  readonly host: string;
  /** Segments joined by `/`, stored as observed. */
  readonly path: string;
}

export const MIN_FORGE_PATH_SEGMENTS = 2;
export const MAX_FORGE_PATH_SEGMENTS = 22;
const MAX_FORGE_PATH_BYTES = 1_024;
const FORGE_KIND = /^[a-z][a-z0-9-]{1,31}$/;
const PATH_SEGMENT = /^[A-Za-z0-9_.-]{1,255}$/;
const HOSTNAME_PATTERN =
  /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
// Any `host:path` an SSH client reads, with the conventional `git` login. The
// path keeps every segment; GitHub's rule later asks for exactly two. The last
// segment keeps a character of its own before `.git` is dropped, so
// `acme/.git` names a repository called `.git`, as GitHub remotes always read.
const SCP_REMOTE = /^git@([^/:@\s]+):((?:[^:]*\/)?[^/:]+?)(?:\.git)?$/;
const encoder = new TextEncoder();

/** Whether `forge` is a well-formed forge token. */
export function isForgeKind(forge: string): boolean {
  return FORGE_KIND.test(forge);
}

/** A repository path's segments, in order. */
export function forgeRepositoryPathSegments(path: string): ReadonlyArray<string> {
  return path.split("/");
}

/** Whether `path` is a repository path with a segment count inside the bounds. */
export function isForgeRepositoryPath(
  path: string,
  segments: { readonly min: number; readonly max: number } = {
    min: MIN_FORGE_PATH_SEGMENTS,
    max: MAX_FORGE_PATH_SEGMENTS,
  },
): boolean {
  if (encoder.encode(path).byteLength > MAX_FORGE_PATH_BYTES) return false;
  const parts = forgeRepositoryPathSegments(path);
  return (
    parts.length >= Math.max(segments.min, MIN_FORGE_PATH_SEGMENTS) &&
    parts.length <= Math.min(segments.max, MAX_FORGE_PATH_SEGMENTS) &&
    parts.every((part) => PATH_SEGMENT.test(part) && part !== "." && part !== "..")
  );
}

/** Lowercases ASCII letters only, so a path compares the way every forge stores it. */
export function asciiLowerCase(value: string): string {
  return value.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
}

/**
 * Whether a host is a DNS name with an optional port from 1 to 65535. An IP
 * literal is never a forge host.
 */
export function isForgeHost(host: string): boolean {
  const [name = "", port, ...rest] = host.split(":");
  return (
    rest.length === 0 &&
    HOSTNAME_PATTERN.test(name) &&
    !/^\d+(?:\.\d+)+$/.test(name) &&
    (port === undefined || (/^[1-9]\d{0,4}$/.test(port) && Number(port) <= 65_535))
  );
}

/**
 * Lowercases a host and drops one trailing dot, or undefined when the result
 * is no forge host. Two hosts are equal only when these strings are equal.
 */
export function normalizeForgeHost(host: string): string | undefined {
  const lowered = host.toLowerCase();
  const [name = "", ...port] = lowered.split(":");
  const normalized = [name.endsWith(".") ? name.slice(0, -1) : name, ...port].join(":");
  return isForgeHost(normalized) ? normalized : undefined;
}

/** Whether two identities name the same repository: forge, host and path (ASCII case ignored). */
export function sameForgeRepository(
  left: ForgeRepositoryIdentity,
  right: ForgeRepositoryIdentity,
): boolean {
  return (
    left.forge === right.forge &&
    left.host === right.host &&
    asciiLowerCase(left.path) === asciiLowerCase(right.path)
  );
}

/** Which forge a host belongs to, and the repository paths that forge holds. */
export interface ForgeRemoteRule {
  readonly forge: string;
  claimsHost(host: string): boolean;
  readonly segments: { readonly min: number; readonly max: number };
  /** A forge's own check on the segments, beyond the shared segment rule. */
  readonly acceptsSegments?: (segments: ReadonlyArray<string>) => boolean;
}

export type ForgeRemoteParseResult =
  | { readonly status: "resolved"; readonly repository: ForgeRepositoryIdentity }
  | { readonly status: "unconnected" };

/**
 * A GitLab-style rule: an exact set of hosts the caller declares, with paths
 * nested up to the shared maximum depth. A look-alike of a declared host
 * (`gitlab.com.evil.com`, the SSH alias `gitlab.com-work`, `gitlab.com:8443`)
 * is a different string and is never claimed.
 */
export function exactHostForgeRule(
  forge: string,
  hosts: ReadonlySet<string>,
  segments: { readonly min: number; readonly max: number } = {
    min: MIN_FORGE_PATH_SEGMENTS,
    max: MAX_FORGE_PATH_SEGMENTS,
  },
): ForgeRemoteRule {
  return { forge, claimsHost: (host) => hosts.has(host), segments };
}

/**
 * Splits a git remote into its raw host, repository path and transport:
 * HTTPS, scp-style and `ssh://`. Credentials, a query or fragment, and any
 * other protocol leave it unsplit. An HTTPS non-default port belongs to the host
 * (`URL` drops `:443`); an `ssh://` port is the SSH port and is dropped. One
 * trailing `.git` is stripped; a trailing slash stays in the path, so the
 * remote stays unconnected.
 */
export function splitForgeRemote(
  remote: string,
):
  | { readonly host: string; readonly path: string; readonly transport: "https" | "ssh" }
  | undefined {
  const trimmed = remote.trim();
  if (trimmed.length === 0 || trimmed.includes("\0")) return undefined;

  const scp = SCP_REMOTE.exec(trimmed);
  if (scp?.[1] !== undefined && scp[2] !== undefined) {
    return { host: scp[1].toLowerCase(), path: scp[2], transport: "ssh" };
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
    const host = url.protocol === "https:" ? url.host : url.hostname;
    return {
      host,
      path: url.pathname.replace(/^\//, "").replace(/\.git$/, ""),
      transport: url.protocol === "https:" ? "https" : "ssh",
    };
  } catch {
    return undefined;
  }
}

/**
 * Resolves a split host and path with the one rule that claims the host. No
 * rule, or two rules claiming the same host, leaves the remote unconnected.
 */
export function resolveForgeRepository(
  host: string,
  path: string,
  rules: ReadonlyArray<ForgeRemoteRule>,
): ForgeRemoteParseResult {
  if (!isForgeHost(host)) return { status: "unconnected" };
  const claiming = rules.filter((rule) => rule.claimsHost(host));
  const [rule] = claiming;
  if (rule === undefined || claiming.length !== 1 || !isForgeKind(rule.forge)) {
    return { status: "unconnected" };
  }
  if (!isForgeRepositoryPath(path, rule.segments)) return { status: "unconnected" };
  if (
    rule.acceptsSegments !== undefined &&
    !rule.acceptsSegments(forgeRepositoryPathSegments(path))
  ) {
    return { status: "unconnected" };
  }
  return { status: "resolved", repository: { forge: rule.forge, host, path } };
}

/**
 * Resolves a git remote to one repository on one forge host, or fails
 * closed. The host is normalized ({@link normalizeForgeHost}) before the
 * rules see it.
 */
export function parseForgeRemote(
  remote: string,
  rules: ReadonlyArray<ForgeRemoteRule>,
): ForgeRemoteParseResult {
  const split = splitForgeRemote(remote);
  if (split === undefined) return { status: "unconnected" };
  const host = normalizeForgeHost(split.host);
  if (host === undefined) return { status: "unconnected" };
  return resolveForgeRepository(host, split.path, rules);
}
