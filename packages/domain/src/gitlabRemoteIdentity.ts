import {
  normalizeForgeHost,
  resolveForgeRepository,
  splitForgeRemote,
  type ForgeRemoteParseResult,
  type ForgeRemoteRule,
} from "./forgeRemoteIdentity";
import { isRecognisedGithubHost } from "./githubRemoteIdentity";

/** gitlab.com's host for SSH over port 443; it holds the same repositories. */
const GITLAB_COM_ALTSSH = "altssh.gitlab.com";

// A top-level domain is letters, or an internationalised one in punycode;
// never a hyphenated label like `com-work`, which only an SSH alias has.
const TOP_LEVEL_LABEL = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;

/**
 * A GitLab host recognised by its name alone: gitlab.com, and any host one of
 * whose DNS labels is exactly `gitlab`. Any other host is GitLab only where
 * the person's `glab` holds a login on it.
 *
 * As with GitHub, a name that carries `gitlab.com` anywhere but at its end
 * (`gitlab.com.evil.com`) and a name whose last label is no top-level domain
 * (`gitlab.com-work`, an SSH alias) are never recognised, so nobody is told to
 * sign in to them. A name GitHub's rule recognises (`github.gitlab.example`)
 * is left to GitHub: two forges claiming one host would leave both refused.
 */
export function isRecognisedGitlabHost(host: string): boolean {
  const name = host.split(":")[0] ?? "";
  const labels = name.split(".");
  if (labels.length < 2 || !TOP_LEVEL_LABEL.test(labels.at(-1) ?? "")) return false;
  const mimicsGitlabCom = labels.some(
    (label, index) =>
      label === "gitlab" && labels[index + 1] === "com" && index !== labels.length - 2,
  );
  if (mimicsGitlabCom) return false;
  return labels.includes("gitlab") && !isRecognisedGithubHost(host);
}

/** The GitLab host a remote's host stands for: `altssh.gitlab.com` is gitlab.com. */
export function canonicalGitlabHost(host: string): string {
  return host === GITLAB_COM_ALTSSH ? "gitlab.com" : host;
}

/**
 * The GitLab remote rule. `signedIn` are hosts where `glab` holds a login and
 * no GitHub sign-in claims the host; the caller leaves GitHub's hosts out.
 */
export function gitlabForgeRule(signedIn: ReadonlySet<string>): ForgeRemoteRule {
  return {
    forge: "gitlab",
    claimsHost: (host) => isRecognisedGitlabHost(host) || signedIn.has(host),
    segments: { min: 2, max: 22 },
  };
}

/**
 * A remote's GitLab host and repository path, with `altssh.gitlab.com`
 * mapped to gitlab.com, or undefined when it is no well-formed remote.
 */
export function gitlabRemoteLocation(
  remote: string,
): { readonly host: string; readonly path: string } | undefined {
  const split = splitForgeRemote(remote);
  if (split === undefined) return undefined;
  const host = normalizeForgeHost(split.host);
  return host === undefined ? undefined : { host: canonicalGitlabHost(host), path: split.path };
}

/** Resolves a remote to one GitLab repository, or fails closed. */
export function parseGitlabRemote(
  remote: string,
  signedIn: ReadonlySet<string>,
): ForgeRemoteParseResult {
  const location = gitlabRemoteLocation(remote);
  return location === undefined
    ? { status: "unconnected" }
    : resolveForgeRepository(location.host, location.path, [gitlabForgeRule(signedIn)]);
}
