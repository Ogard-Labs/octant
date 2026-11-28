import type { GithubClient } from "@octant/client-runtime/github-client";
import type { GithubProfileRef } from "@octant/contracts";
import { loadList } from "../composer/createFromCache";

export const DEFAULT_GITHUB_REPOSITORY_PAGE_SIZE = 30;

export type GithubRepositoriesResponse = Awaited<ReturnType<GithubClient["readCatalogue"]>>;

export const GITHUB_REPOSITORIES_CACHE_KEY = "github-repositories";
export const GITHUB_RECENT_REPOSITORIES_CACHE_KEY = "github-recent-repositories";

export function githubRepositoryCacheKeyFor(base: string, profile?: GithubProfileRef): string {
  if (profile === undefined) return base;
  return `${base}:${profile.host.toLowerCase()}:${profile.login.toLowerCase()}`;
}

/** The first page of repositories, shared with whoever reads ahead of the popup opening. */
export function loadGithubRepositories(
  client: GithubClient,
  options: { readonly refresh?: boolean; readonly profile?: GithubProfileRef } = {},
): Promise<GithubRepositoriesResponse> {
  return loadList(
    client,
    githubRepositoryCacheKeyFor(GITHUB_REPOSITORIES_CACHE_KEY, options.profile),
    () =>
      client.readCatalogue({
        kind: "repositories",
        pageSize: DEFAULT_GITHUB_REPOSITORY_PAGE_SIZE as never,
        ...(options.profile === undefined ? {} : { profile: options.profile }),
        // Asked for by the person: the server may not answer from its own cache.
        ...(options.refresh === true ? { refresh: true } : {}),
      }),
    {
      keep: (response) => response.kind === "repositories",
      ...(options.refresh === true ? { force: true } : {}),
    },
  );
}

export function loadGithubRecentRepositories(
  client: GithubClient,
  profile?: GithubProfileRef,
): Promise<GithubRepositoriesResponse> {
  return loadList(
    client,
    githubRepositoryCacheKeyFor(GITHUB_RECENT_REPOSITORIES_CACHE_KEY, profile),
    () =>
      client.readCatalogue({
        kind: "recent-repositories",
        ...(profile === undefined ? {} : { profile }),
      }),
    { keep: (response) => response.kind === "recent-repositories" },
  );
}
