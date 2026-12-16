import { normalizeForgeHost, splitForgeRemote } from "./forgeRemoteIdentity";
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
 * (The host also leaves GitLab out of any host `gh` signs in to.)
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

/** Where a remote names a GitLab repository, and whether it is reached over HTTPS or SSH. */
export interface GitlabRemoteLocation {
  readonly host: string;
  readonly path: string;
  readonly transport: "https" | "ssh";
}

/**
 * A remote's GitLab host and repository path, with `altssh.gitlab.com`
 * mapped to gitlab.com, or undefined when it is no well-formed remote.
 */
export function gitlabRemoteLocation(remote: string): GitlabRemoteLocation | undefined {
  const split = splitForgeRemote(remote);
  if (split === undefined) return undefined;
  const host = normalizeForgeHost(split.host);
  return host === undefined
    ? undefined
    : { host: canonicalGitlabHost(host), path: split.path, transport: split.transport };
}

/**
 * A remote's repository path relative to its GitLab instance, as GitLab's
 * API names the project; `prefix` is the subfolder the instance is served
 * from (`/gitlab`), or empty. An HTTPS remote's URL carries that subfolder
 * and drops it once; an SSH remote never carries it, so its path is used as
 * given and a top-level group named like the subfolder stays that group. An
 * HTTPS remote outside the subfolder names no project on that instance.
 */
export function gitlabInstanceRepositoryPath(
  location: GitlabRemoteLocation,
  prefix: string,
): string | undefined {
  const subfolder = prefix.split("/").filter((segment) => segment !== "");
  if (location.transport === "ssh" || subfolder.length === 0) return location.path;
  const segments = location.path.split("/");
  // URL paths are case-sensitive, so the subfolder must match exactly.
  const inside = subfolder.every((segment, index) => segments[index] === segment);
  return inside && segments.length > subfolder.length
    ? segments.slice(subfolder.length).join("/")
    : undefined;
}
