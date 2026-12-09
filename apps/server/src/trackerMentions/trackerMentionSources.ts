import {
  GithubRepositoryName,
  GithubRepositoryOwner,
  type GithubCatalogueReadRequest,
  type GithubCatalogueReadResponse,
} from "@octant/contracts";
import {
  decodeLinearIssueListPage,
  LINEAR_ISSUE_LIST_OPERATION,
} from "@octant/contracts/linear-issues";
import { Schema } from "effect";
import type { LinearOperationRunner } from "../trackerIssues/trackerIssuePorts";
import type { TrackerMentionSearchSources } from "./trackerMentionSearch";

const PAGE_SIZE = 10;

/** The `#` list's reads of GitHub, through the host's own catalogue. */
export function githubTrackerSource(input: {
  readonly catalogue: {
    readonly read: (
      request: GithubCatalogueReadRequest,
      signal: AbortSignal,
      options?: { readonly host?: string },
    ) => Promise<GithubCatalogueReadResponse>;
  };
  readonly connected: () => boolean;
}): TrackerMentionSearchSources["github"] {
  // An Enterprise repository's reads go to its own host and its profile.
  const read = (
    request: GithubCatalogueReadRequest,
    host: string | undefined,
    signal: AbortSignal,
  ) =>
    host === undefined
      ? input.catalogue.read(request, signal)
      : input.catalogue.read(request, signal, { host });
  const repository = (named: { readonly owner: string; readonly name: string }) => ({
    owner: Schema.decodeUnknownSync(GithubRepositoryOwner)(named.owner),
    name: Schema.decodeUnknownSync(GithubRepositoryName)(named.name),
  });
  async function searchPage(
    named: { readonly owner: string; readonly name: string; readonly host?: string },
    signal: AbortSignal,
    text?: string,
  ) {
    const response = await read(
      {
        kind: "search",
        ...repository(named),
        // Every prefix shares one bounded recent page in the account-scoped catalogue cache.
        ...(text === undefined
          ? { pageSize: 100 }
          : { query: text, match: "title", pageSize: PAGE_SIZE }),
        state: "all",
      },
      named.host,
      signal,
    );
    return response.kind === "search" && response.page.freshness.status === "fresh"
      ? response.page.rows
      : [];
  }
  return {
    connected: input.connected,
    search: (query, signal) => searchPage(query, signal, query.text),
    recent: (named, signal) => searchPage(named, signal),
    item: async (query, signal) => {
      const response = await read(
        { kind: "item", ...repository(query), number: query.number },
        query.host,
        signal,
      );
      return response.kind === "item" && response.freshness.status === "fresh"
        ? response.row
        : undefined;
    },
  };
}

/** The `#` list's reads of Linear, through the host's Linear operations. */
export function linearTrackerSource(input: {
  readonly run: LinearOperationRunner;
  readonly connected: () => boolean;
}): TrackerMentionSearchSources["linear"] {
  return {
    connected: input.connected,
    list: async (query, signal) => {
      const inputPayload = {
        ...("identifier" in query ? { identifier: query.identifier } : { search: query.search }),
        pageSize: PAGE_SIZE,
        ...(query.teamId === undefined ? {} : { filter: { teamId: query.teamId } }),
      };
      const result =
        query.accountRef === undefined
          ? await input.run(LINEAR_ISSUE_LIST_OPERATION, inputPayload, signal)
          : await input.run(LINEAR_ISSUE_LIST_OPERATION, inputPayload, signal, query.accountRef);
      return result.kind === "ok" ? decodeLinearIssueListPage(result.value).rows : [];
    },
  };
}
