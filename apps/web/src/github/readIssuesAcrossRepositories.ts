import type { GithubClient } from "@octant/client-runtime/github-client";
import type {
  GithubCatalogueUnavailable,
  GithubIssueClosedReasonFilter,
  GithubIssueRow,
  GithubIssueStateFilter,
  GithubRepositoryRow,
} from "@octant/contracts";
import { describeGithubRemediation, retryAfterWords } from "./githubRemediation";

/** An issue row that knows its repository, so a cross-repository list can attribute it. */
export interface RepositoryIssueRow extends GithubIssueRow {
  readonly owner: string;
  readonly name: string;
}

export interface RepositoryReadRefusal {
  readonly owner: string;
  readonly name: string;
  readonly message: string;
}

export interface IssuesAcrossRepositories {
  readonly rows: ReadonlyArray<RepositoryIssueRow>;
  /** Repositories whose first page could not be read, with the reason in words. */
  readonly refused: ReadonlyArray<RepositoryReadRefusal>;
  /** Repositories with more issues than one page holds; the list shows their newest page only. */
  readonly truncated: ReadonlyArray<string>;
  readonly stale: boolean;
}

export type IssueSort = "updated-desc" | "updated-asc" | "repository" | "number-desc";

export const ISSUE_SORT_OPTIONS: ReadonlyArray<{ readonly id: IssueSort; readonly label: string }> =
  [
    { id: "updated-desc", label: "Recently updated" },
    { id: "updated-asc", label: "Least recently updated" },
    { id: "number-desc", label: "Highest number" },
    { id: "repository", label: "Repository" },
  ];

/** Sorting by repository exists only across repositories; this one always does. */
export const DEFAULT_ISSUE_SORT: IssueSort = "updated-desc";

export function isIssueSort(value: string): value is IssueSort {
  return ISSUE_SORT_OPTIONS.some((option) => option.id === value);
}

const DEFAULT_CONCURRENCY = 4;

/**
 * Reads the newest page of issues from each repository and merges them. The
 * catalogue only pages per repository, so "every issue across my
 * repositories" is a bounded snapshot: one page each, read a few at a time so
 * twenty recent repositories do not open twenty GitHub reads at once.
 */
export async function readIssuesAcrossRepositories(
  client: Pick<GithubClient, "readCatalogue">,
  repositories: ReadonlyArray<Pick<GithubRepositoryRow, "owner" | "name">>,
  options: {
    readonly state: GithubIssueStateFilter;
    readonly search?: string;
    readonly pageSize: number;
    readonly concurrency?: number;
    readonly signal?: AbortSignal;
    readonly previous?: IssuesAcrossRepositories;
    readonly onUnavailable?: (
      response: GithubCatalogueUnavailable,
      repository: Pick<GithubRepositoryRow, "owner" | "name">,
    ) => void;
    readonly onProgress?: (partial: IssuesAcrossRepositories, completed: number) => void;
    /** Narrows every repository read to issues nobody has been assigned. */
    readonly assignee?: "none";
    /** Narrows every repository read to one closed reason; only with `state: "closed"`. */
    readonly closedReason?: GithubIssueClosedReasonFilter;
  },
): Promise<IssuesAcrossRepositories> {
  const rows: RepositoryIssueRow[] = [];
  const refused: RepositoryReadRefusal[] = [];
  const truncated: string[] = [];
  let stale = false;
  let next = 0;
  let completed = 0;
  const pending = new Set(repositories.map(({ owner, name }) => `${owner}/${name}`));

  const worker = async (): Promise<void> => {
    while (!options.signal?.aborted && next < repositories.length) {
      const repository = repositories[next++];
      if (repository === undefined) return;
      const label = `${repository.owner}/${repository.name}`;
      const keepStaleRows = () => {
        if (options.previous === undefined) return;
        const last = options.previous.rows.filter(
          (row) => row.owner === repository.owner && row.name === repository.name,
        );
        if (last.length === 0) return;
        stale = true;
        rows.push(...last);
        if (options.previous.truncated.includes(label)) truncated.push(label);
      };
      try {
        const response = await client.readCatalogue({
          kind: "issues",
          owner: repository.owner,
          name: repository.name,
          pageSize: options.pageSize,
          state: options.state,
          ...(options.search === undefined || options.search === ""
            ? {}
            : { search: options.search }),
          ...(options.assignee === undefined ? {} : { assignee: options.assignee }),
          ...(options.closedReason === undefined ? {} : { closedReason: options.closedReason }),
        });
        if (options.signal?.aborted) return;
        if (response.kind === "unavailable") {
          options.onUnavailable?.(response, repository);
          if (response.reason === "rate-limited" || response.reason === "unavailable")
            keepStaleRows();
          refused.push({ ...repository, message: refusalMessage(response) });
          continue;
        }
        if (response.kind !== "issues") {
          refused.push({ ...repository, message: "GitHub returned an unexpected response." });
          continue;
        }
        for (const row of response.page.rows) {
          rows.push({ ...row, owner: repository.owner, name: repository.name });
        }
        if (response.page.hasNextPage) truncated.push(label);
        if (response.page.freshness.status === "stale") stale = true;
      } catch (error) {
        keepStaleRows();
        refused.push({
          ...repository,
          message: error instanceof Error ? error.message : "GitHub issues are unavailable.",
        });
      } finally {
        completed += 1;
        pending.delete(label);
        if (
          !options.signal?.aborted &&
          completed < repositories.length &&
          options.onProgress !== undefined
        ) {
          // Until a repository answers, keep its previous rows in the merged list.
          const waiting =
            options.previous?.rows.filter((row) => pending.has(`${row.owner}/${row.name}`)) ?? [];
          options.onProgress(
            {
              rows: [...rows, ...waiting],
              refused: [...refused],
              truncated: [...truncated],
              stale,
            },
            completed,
          );
        }
      }
    }
  };

  const workers = Array.from(
    {
      length: Math.max(
        1,
        Math.min(options.concurrency ?? DEFAULT_CONCURRENCY, repositories.length),
      ),
    },
    () => worker(),
  );
  await Promise.all(workers);
  return { rows, refused, truncated, stale };
}

function refusalMessage(response: GithubCatalogueUnavailable): string {
  const base =
    response.remediation !== undefined
      ? describeGithubRemediation(response.remediation)
      : response.reason === "rate-limited"
        ? response.retryAfterSeconds === undefined
          ? "GitHub reported a rate limit. Try again later."
          : "GitHub reported a rate limit."
        : "GitHub refused the read.";
  return response.retryAfterSeconds === undefined
    ? base
    : `${base} ${retryAfterWords(response.retryAfterSeconds)}`;
}

export function sortIssueRows<Row extends RepositoryIssueRow>(
  rows: ReadonlyArray<Row>,
  sort: IssueSort,
): ReadonlyArray<Row> {
  // Concurrent reads append rows in whatever order the responses land, so two
  // issues sharing a timestamp would swap places between refreshes. Repository
  // and number settle every remaining tie.
  const byIdentity = (a: Row, b: Row) =>
    `${a.owner}/${a.name}`.localeCompare(`${b.owner}/${b.name}`) || a.number - b.number;
  const byUpdatedDesc = (a: Row, b: Row) =>
    b.updatedAt.localeCompare(a.updatedAt) || byIdentity(a, b);
  const sorted = [...rows];
  switch (sort) {
    case "updated-desc":
      return sorted.sort(byUpdatedDesc);
    case "updated-asc":
      return sorted.sort((a, b) => a.updatedAt.localeCompare(b.updatedAt) || byIdentity(a, b));
    case "number-desc":
      return sorted.sort((a, b) => b.number - a.number || byUpdatedDesc(a, b));
    case "repository":
      return sorted.sort(
        (a, b) =>
          `${a.owner}/${a.name}`.localeCompare(`${b.owner}/${b.name}`) || byUpdatedDesc(a, b),
      );
  }
}
