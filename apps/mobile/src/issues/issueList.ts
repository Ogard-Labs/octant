import type { MobileRemoteTransport } from "@octant/client-runtime";
import { IntegrationClientFailure } from "@octant/client-runtime/integration-client";
import {
  describeGithubRemediation,
  retryAfterWords,
} from "@octant/client-runtime/github-remediation";
import {
  readIssuesAcrossRepositories,
  sortIssueRows,
  type IssuesAcrossRepositories,
} from "@octant/client-runtime/github-issues-across-repositories";
import {
  createMobileLinearClient,
  mobileGithubCatalogueReader,
} from "@octant/client-runtime/mobile-issues-client";
import { readMobileGithubCatalogue } from "@octant/client-runtime/mobile-github-clone-client";
import type {
  GithubCatalogueUnavailable,
  GithubIssueRow,
  GithubIssueStateFilter,
  GithubRepositoryRow,
} from "@octant/contracts";
import { linearIssueBrowseAvailable, type LinearIssueRow } from "@octant/contracts/linear-issues";
import {
  githubIssueState,
  issueRouteKey,
  linearIssueState,
  type IssueStateMark,
  type MobileIssueRef,
} from "./issuePresentation";
import { ISSUES_COPY } from "./issuesCopy";
import { tShared } from "../language/translate";

/** Issues of one repository or team a page holds, and of each repository in a merged list. */
const PAGE_SIZE = 30;
const MERGED_PAGE_SIZE = 20;
const GITHUB_SEARCH_LENGTH = 160;
const LINEAR_SEARCH_LENGTH = 128;

export interface IssueRepository {
  readonly owner: string;
  readonly name: string;
  /** GitHub's own id, which the computer lists a recent repository by. */
  readonly nodeId?: string | undefined;
}

export interface LinearWorkspace {
  /** Absent for the computer's own first account. */
  readonly accountRef: string | undefined;
  readonly label: string;
}

export interface IssueListRow {
  readonly key: string;
  readonly issue: MobileIssueRef;
  readonly title: string;
  readonly state: IssueStateMark;
  /** `#41` or `ENG-12`. */
  readonly number: string;
  /** Repository or team, and who. */
  readonly place: string;
  readonly person: string | undefined;
  /** When it last changed, or was opened where the tracker's list says no more. */
  readonly at: string | undefined;
}

export interface IssueListNotice {
  readonly key: string;
  readonly text: string;
  readonly tone: "muted" | "caution" | "failed";
}

export interface IssueListPage {
  readonly rows: ReadonlyArray<IssueListRow>;
  readonly notices: ReadonlyArray<IssueListNotice>;
  readonly cursor?: string | undefined;
}

export type IssueRead<Value> =
  | { readonly status: "read"; readonly value: Value }
  /** Not an answer: what the person has to do, or that asking again may help. */
  | { readonly status: "unread"; readonly text: string; readonly again: boolean };

const read = <Value>(value: Value): IssueRead<Value> => ({ status: "read", value });
const unread = (text: string, again: boolean): IssueRead<never> => ({
  status: "unread",
  text,
  again,
});

function githubUnread(response: GithubCatalogueUnavailable): IssueRead<never> {
  const base =
    response.remediation === undefined
      ? ISSUES_COPY.githubUnavailable[response.reason]
      : tShared(describeGithubRemediation(response.remediation));
  return unread(
    response.retryAfterSeconds === undefined
      ? base
      : `${base} ${tShared(retryAfterWords(response.retryAfterSeconds))}`,
    response.reason !== "unauthorized",
  );
}

type CatalogueRequest = Parameters<typeof readMobileGithubCatalogue>[1];

async function catalogue(
  transport: MobileRemoteTransport,
  request: CatalogueRequest,
  signal: AbortSignal | undefined,
) {
  const answer = await readMobileGithubCatalogue(transport, request, signal);
  if (answer.status !== "ready")
    return unread(
      answer.status === "refused"
        ? ISSUES_COPY.needsFullAccess
        : ISSUES_COPY.githubUnavailable.unavailable,
      answer.status !== "refused",
    );
  return answer.value.kind === "unavailable" ? githubUnread(answer.value) : read(answer.value);
}

const repositoryOf = (row: GithubRepositoryRow): IssueRepository => ({
  owner: row.owner,
  name: row.name,
  nodeId: String(row.nodeId),
});

/** The repositories the person last chose on this computer, newest first. */
export async function readRecentRepositories(
  transport: MobileRemoteTransport,
  signal?: AbortSignal,
): Promise<IssueRead<ReadonlyArray<IssueRepository>>> {
  const answer = await catalogue(transport, { kind: "recent-repositories" }, signal);
  if (answer.status !== "read") return answer;
  return read(
    answer.value.kind === "recent-repositories"
      ? // The issue reads go through the computer's github.com account.
        answer.value.rows
          .filter((row) => row.host === undefined || String(row.host) === "github.com")
          .map(repositoryOf)
      : [],
  );
}

/** A page of the account's repositories, or those a search finds. */
export async function searchRepositories(
  transport: MobileRemoteTransport,
  search: string,
  signal?: AbortSignal,
): Promise<IssueRead<{ readonly rows: ReadonlyArray<IssueRepository>; readonly more: boolean }>> {
  const words = search.trim().slice(0, GITHUB_SEARCH_LENGTH).trim();
  const answer = await catalogue(
    transport,
    { kind: "repositories", pageSize: PAGE_SIZE, ...(words === "" ? {} : { search: words }) },
    signal,
  );
  if (answer.status !== "read") return answer;
  if (answer.value.kind !== "repositories")
    return unread(ISSUES_COPY.githubUnavailable.unavailable, true);
  return read({
    rows: answer.value.page.rows.map(repositoryOf),
    more: answer.value.page.hasNextPage,
  });
}

function githubRow(hostId: string, repository: IssueRepository, row: GithubIssueRow): IssueListRow {
  const issue = {
    forge: "github",
    owner: repository.owner,
    name: repository.name,
    number: row.number,
  } as const;
  return {
    key: issueRouteKey({ hostId, issue }),
    issue,
    title: row.title,
    state: githubIssueState(row),
    number: `#${row.number}`,
    place: `${repository.owner}/${repository.name}`,
    person: row.author,
    at: row.updatedAt,
  };
}

function mergedPage(hostId: string, merged: IssuesAcrossRepositories): IssueListPage {
  return {
    rows: sortIssueRows(merged.rows, "updated-desc").map((row) => githubRow(hostId, row, row)),
    notices: [
      ...(merged.stale
        ? [{ key: "stale", text: ISSUES_COPY.stale, tone: "caution" as const }]
        : []),
      ...merged.refused.map((refusal) => ({
        key: `${refusal.owner}/${refusal.name}`,
        text: ISSUES_COPY.repositoryRefused(`${refusal.owner}/${refusal.name}`, refusal.message),
        tone: "failed" as const,
      })),
      ...(merged.truncated.length === 0
        ? []
        : [
            {
              key: "more",
              text: ISSUES_COPY.newestOnly(merged.truncated.length),
              tone: "muted" as const,
            },
          ]),
    ],
  };
}

export interface GithubListRequest {
  readonly state: GithubIssueStateFilter;
  readonly query: string;
  /** One repository, or the newest page of each of several. */
  readonly repositories: ReadonlyArray<IssueRepository>;
  readonly merged: boolean;
  readonly cursor?: string | undefined;
}

export async function readGithubIssues(
  transport: MobileRemoteTransport,
  request: GithubListRequest,
  options: {
    readonly signal?: AbortSignal;
    readonly onProgress?: (page: IssueListPage) => void;
  } = {},
): Promise<IssueRead<IssueListPage>> {
  const search = request.query.trim().slice(0, GITHUB_SEARCH_LENGTH).trim();
  if (request.merged) {
    const merged = await readIssuesAcrossRepositories(
      mobileGithubCatalogueReader(transport, options.signal),
      request.repositories,
      {
        state: request.state,
        search,
        pageSize: MERGED_PAGE_SIZE,
        ...(options.signal === undefined ? {} : { signal: options.signal }),
        onProgress: (partial) => options.onProgress?.(mergedPage(transport.hostId, partial)),
      },
    );
    return read(mergedPage(transport.hostId, merged));
  }
  const repository = request.repositories[0];
  if (repository === undefined) return read({ rows: [], notices: [] });
  const answer = await catalogue(
    transport,
    {
      kind: "issues",
      owner: repository.owner,
      name: repository.name,
      pageSize: PAGE_SIZE,
      state: request.state,
      ...(search === "" ? {} : { search }),
      ...(request.cursor === undefined ? {} : { cursor: request.cursor }),
    },
    options.signal,
  );
  if (answer.status !== "read") return answer;
  if (answer.value.kind !== "issues")
    return unread(ISSUES_COPY.githubUnavailable.unavailable, true);
  const { page } = answer.value;
  return read({
    rows: page.rows.map((row) => githubRow(transport.hostId, repository, row)),
    notices:
      page.freshness.status === "stale"
        ? [{ key: "stale", text: ISSUES_COPY.stale, tone: "caution" }]
        : [],
    ...(page.hasNextPage && page.endCursor !== undefined ? { cursor: page.endCursor } : {}),
  });
}

function linearUnread(cause: unknown): IssueRead<never> {
  if (cause instanceof IntegrationClientFailure) {
    if (cause.status === 401 || cause.status === 403)
      return unread(ISSUES_COPY.needsFullAccess, false);
    // The plugin's own refusal is a sentence for the person; a transport's is not.
    if (cause.status === 0 && !cause.message.startsWith("The integration "))
      return unread(cause.message, true);
  }
  return unread(ISSUES_COPY.linearUnavailable, true);
}

/** The Linear workspaces this computer can list issues from. */
export async function readLinearWorkspaces(
  transport: MobileRemoteTransport,
): Promise<IssueRead<ReadonlyArray<LinearWorkspace>>> {
  try {
    const snapshot = await createMobileLinearClient(transport).accountsSnapshot?.();
    const ready = (snapshot?.accounts ?? []).filter((entry) =>
      linearIssueBrowseAvailable(entry.capabilities),
    );
    if (ready.length === 0) return unread(ISSUES_COPY.linearOff, true);
    return read(
      [...ready]
        .sort((a, b) => Number(b.isLegacy === true) - Number(a.isLegacy === true))
        .map((entry) => ({
          accountRef: entry.isLegacy === true ? undefined : String(entry.accountRef),
          label: entry.account?.workspace ?? entry.account?.login ?? String(entry.accountRef),
        })),
    );
  } catch (cause) {
    // A computer with the Linear plugin off has no route for it.
    if (cause instanceof IntegrationClientFailure && cause.status === 404)
      return unread(ISSUES_COPY.linearOff, true);
    return linearUnread(cause);
  }
}

export interface LinearTeam {
  readonly id: string;
  readonly label: string;
}

export async function readLinearTeams(
  transport: MobileRemoteTransport,
  accountRef: string | undefined,
): Promise<IssueRead<ReadonlyArray<LinearTeam>>> {
  try {
    const filters = await createMobileLinearClient(transport).listIssueFilters(accountRef);
    return read(filters.teams.map((team) => ({ id: String(team.id), label: team.label })));
  } catch (cause) {
    return linearUnread(cause);
  }
}

function linearRow(
  hostId: string,
  row: LinearIssueRow,
  accountRef: string | undefined,
): IssueListRow {
  const issue = {
    forge: "linear",
    issueId: String(row.id),
    identifier: row.identifier,
    ...(accountRef === undefined ? {} : { accountRef }),
  } as const;
  return {
    key: issueRouteKey({ hostId, issue }),
    issue,
    title: row.title,
    state: linearIssueState(row.state),
    number: row.identifier,
    place: row.state.name,
    person: row.assignee,
    at: row.createdAt,
  };
}

export interface LinearListRequest {
  readonly state: "open" | "closed" | "all";
  readonly query: string;
  readonly accountRef: string | undefined;
  readonly teamId: string | undefined;
  readonly cursor?: string | undefined;
}

export async function readLinearIssues(
  transport: MobileRemoteTransport,
  request: LinearListRequest,
): Promise<IssueRead<IssueListPage>> {
  const search = request.query.trim().slice(0, LINEAR_SEARCH_LENGTH).trim();
  try {
    const page = await createMobileLinearClient(transport).listIssues(
      {
        ...(search === "" ? {} : { search }),
        filter: {
          stateCategory: request.state,
          ...(request.teamId === undefined ? {} : { teamId: request.teamId }),
        },
        pageSize: PAGE_SIZE,
        ...(request.cursor === undefined ? {} : { cursor: request.cursor }),
      },
      request.accountRef,
    );
    return read({
      rows: page.rows.map((row) => linearRow(transport.hostId, row, request.accountRef)),
      notices: [],
      ...(page.hasNextPage && page.endCursor !== undefined ? { cursor: page.endCursor } : {}),
    });
  } catch (cause) {
    return linearUnread(cause);
  }
}
