/**
 * The owner/repository pairs a person may type or paste into the GitHub
 * repository flow. A pasted github.com or connected GitHub Enterprise URL is
 * reduced to its optional host, owner, and name here; no raw URL ever reaches
 * the server, which observes the live repository itself before anything is
 * cloned.
 */

const OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9_-]{0,37}[A-Za-z0-9])?$/;
const NAME_PATTERN = /^(?!\.{1,2}$)[A-Za-z0-9_.-]{1,100}$/;

export interface GithubRepositoryReference {
  readonly host?: string;
  readonly owner: string;
  readonly name: string;
}

export function parseGithubRepositoryReference(
  input: string,
  allowedHosts?: ReadonlyArray<string>,
): GithubRepositoryReference | undefined {
  const trimmed = input.trim().replace(/\/+$/, "");
  if (trimmed === "") return undefined;

  const githubMatch = /^(?:https:\/\/)?(?:www\.)?github\.com\/([^/?#\s]+)\/([^/?#\s]+)$/i.exec(
    trimmed,
  );
  if (githubMatch !== null) {
    const ref = referenceFromParts(githubMatch[1] ?? "", githubMatch[2] ?? "");
    return ref === undefined ? undefined : { ...ref, host: "github.com" };
  }

  // Allow pasted HTTPS URLs for any signed-in Enterprise host known to this
  // host's `gh` CLI; unknown third-party hosts stay refused.
  if (allowedHosts !== undefined && allowedHosts.length > 0) {
    const normalizedAllowed = new Set(
      allowedHosts.map((host) => host.trim().toLowerCase()).filter((host) => host !== ""),
    );
    const enterpriseMatch = /^(?:https:\/\/)?([a-z0-9.-]+)\/([^/?#\s]+)\/([^/?#\s]+)$/i.exec(
      trimmed,
    );
    if (enterpriseMatch !== null) {
      const matchedHost = (enterpriseMatch[1] ?? "").toLowerCase();
      if (normalizedAllowed.has(matchedHost)) {
        const ref = referenceFromParts(enterpriseMatch[2] ?? "", enterpriseMatch[3] ?? "");
        if (ref !== undefined) {
          return { ...ref, host: matchedHost };
        }
      }
    }
  }

  // A bare `owner/name` is the same reference without the URL dressing.
  const parts = trimmed.split("/");
  if (parts.length === 2) {
    return referenceFromParts(parts[0] ?? "", parts[1] ?? "");
  }
  return undefined;
}

function referenceFromParts(owner: string, rawName: string): GithubRepositoryReference | undefined {
  const name = rawName.replace(/\.git$/i, "");
  if (!OWNER_PATTERN.test(owner) || !NAME_PATTERN.test(name)) return undefined;
  return { owner, name };
}
