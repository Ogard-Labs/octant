import { issueForgeState } from "../ui/forgeState";
// Linear reads on the page Issues draws: the same header, list, filter bar
// and reading column, so the two trackers are one design.
import "../checkout/pull-request-page.css";
import "../styles/github.css";
import "../styles/linear-issues.css";
import type { ProjectLinearTarget } from "@octant/contracts";
import type { IntegrationAccountEntry } from "@octant/contracts/integration";
import type {
  LinearIssueDetail,
  LinearIssueFilterOption,
  LinearIssueFilterOptions,
  LinearIssueGetInput,
  LinearIssueListFilter,
  LinearIssueListInput,
  LinearIssueListPage,
  LinearIssueRow,
} from "@octant/contracts/linear-issues";
import { decodeLinearIssueListInput } from "@octant/contracts/linear-issues";
import {
  Circle,
  CircleCheck,
  CircleDashed,
  Issue,
  CircleSlash,
  Search,
  X,
  LinearIssue,
} from "../ui/icons";
import { useEffect, useMemo, useRef, useState } from "react";
import { useDebouncedValue } from "../lib/useDebouncedValue";
import { failureMessage } from "../lib/failureMessage";
import { relativeTimeLabel } from "../lib/relativeTime";
import { linearAccountDisplayLabel, readyLinearAccounts } from "./linearIssuesReadAvailable";
import { FilterMenu, FilterMenuGroup } from "../surface/FilterMenu";
import {
  SurfaceHead,
  SurfaceHeader,
  SurfaceTools,
  SurfaceToolsFrame,
} from "../surface/SurfaceHeader";
import { IssueArticle } from "../tracker/IssueArticle";
import { WorkList, WorkListRow, type WorkListState } from "../surface/WorkList";
import { pageGround } from "../theme/pageGround";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { IssueListNotice } from "../tracker/IssueListNotice";

/** The issue a person chose to start a checkout thread from, and the account it was read with. */
export interface LinearIssueThreadStart {
  readonly id: string;
  readonly identifier: string;
  readonly title: string;
  readonly accountRef?: string;
}

export interface LinearIssueBrowserProps {
  readonly listIssues: (
    input?: LinearIssueListInput,
    accountRef?: string,
  ) => Promise<LinearIssueListPage>;
  readonly getIssue: (
    input: LinearIssueGetInput,
    accountRef?: string,
  ) => Promise<LinearIssueDetail>;
  readonly listIssueFilters: (accountRef?: string) => Promise<LinearIssueFilterOptions>;
  readonly accounts?: ReadonlyArray<IntegrationAccountEntry>;
  readonly defaultLinearTarget?: ProjectLinearTarget;
  /** Hands the issue being read to a new checkout thread, as Issues does. */
  readonly onStartThread?: (issue: LinearIssueThreadStart) => void;
}

type ListState =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly page: LinearIssueListPage }
  | { readonly status: "loading-more"; readonly page: LinearIssueListPage }
  | { readonly status: "error"; readonly message: string; readonly page?: LinearIssueListPage };

type DetailState =
  | { readonly status: "idle" }
  | { readonly status: "loading"; readonly id: string }
  | { readonly status: "ready"; readonly detail: LinearIssueDetail }
  | { readonly status: "error"; readonly id: string; readonly message: string };

const ALL = "all";

export function LinearIssueBrowser(props: LinearIssueBrowserProps) {
  const readyAccounts = useMemo(
    () => (props.accounts === undefined ? [] : readyLinearAccounts(props.accounts)),
    [props.accounts],
  );
  const initialAccountRef = useMemo(() => {
    if (props.defaultLinearTarget?.accountRef !== undefined) {
      return props.defaultLinearTarget.accountRef;
    }
    if (readyAccounts.length === 0) return undefined;
    if (props.defaultLinearTarget !== undefined) {
      return (
        readyAccounts.find((entry) => entry.isLegacy === true)?.accountRef ??
        readyAccounts[0]?.accountRef
      );
    }
    return readyAccounts[0]?.accountRef;
  }, [props.defaultLinearTarget, readyAccounts]);
  const [accountRef, setAccountRef] = useState<string | undefined>(initialAccountRef);
  const soleReadyAccount = readyAccounts.length === 1 ? readyAccounts[0] : undefined;
  const activeAccountRef =
    readyAccounts.length > 1
      ? (accountRef ?? readyAccounts[0]?.accountRef)
      : (props.defaultLinearTarget?.accountRef ??
        (soleReadyAccount !== undefined && soleReadyAccount.isLegacy !== true
          ? soleReadyAccount.accountRef
          : undefined));
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search, 250);
  const [teamId, setTeamId] = useState(props.defaultLinearTarget?.teamId ?? ALL);
  const [stateId, setStateId] = useState(ALL);
  const [assigneeId, setAssigneeId] = useState(ALL);
  const [projectId, setProjectId] = useState(props.defaultLinearTarget?.projectId ?? ALL);
  const [filters, setFilters] = useState<LinearIssueFilterOptions>();
  const [list, setList] = useState<ListState>({ status: "loading" });
  // When the list last read in full, for the header's freshness line.
  const [updatedAt, setUpdatedAt] = useState<number>();
  const [detail, setDetail] = useState<DetailState>({ status: "idle" });
  const [reloads, setReloads] = useState(0);
  // The rows the list last read in full, and for which query and workspace:
  // a refresh or Retry of that same list that fails keeps them under the
  // notice, as Issues does, rather than leaving the column empty.
  const lastReadRef = useRef<{
    readonly query: LinearIssueListInput;
    readonly accountRef: string | undefined;
    readonly page: LinearIssueListPage;
  }>(undefined);
  const listIssuesRef = useRef(props.listIssues);
  const getIssueRef = useRef(props.getIssue);
  const listIssueFiltersRef = useRef(props.listIssueFilters);
  const lastValidQueryRef = useRef<LinearIssueListInput>({});
  // The search, filters and workspace the list was last asked for.
  const listedRef = useRef<{
    readonly query: LinearIssueListInput;
    readonly accountRef: string | undefined;
  }>(undefined);
  const listGenerationRef = useRef(0);
  const detailGenerationRef = useRef(0);
  useEffect(() => {
    listIssuesRef.current = props.listIssues;
    getIssueRef.current = props.getIssue;
    listIssueFiltersRef.current = props.listIssueFilters;
  });

  const callListIssues = (input?: LinearIssueListInput) =>
    activeAccountRef === undefined
      ? listIssuesRef.current(input)
      : listIssuesRef.current(input, activeAccountRef);
  const callGetIssue = (input: LinearIssueGetInput) =>
    activeAccountRef === undefined
      ? getIssueRef.current(input)
      : getIssueRef.current(input, activeAccountRef);

  const query = useMemo(() => {
    try {
      const next = buildQuery(debouncedSearch, teamId, stateId, assigneeId, projectId);
      lastValidQueryRef.current = next;
      return next;
    } catch {
      return lastValidQueryRef.current;
    }
  }, [debouncedSearch, teamId, stateId, assigneeId, projectId]);

  useEffect(() => {
    let active = true;
    const loadFilters =
      activeAccountRef === undefined
        ? listIssueFiltersRef.current()
        : listIssueFiltersRef.current(activeAccountRef);
    void loadFilters.then(
      (options) => {
        if (active) setFilters(options);
      },
      () => {
        if (active) setFilters(undefined);
      },
    );
    return () => {
      active = false;
    };
  }, [activeAccountRef]);

  useEffect(() => {
    let active = true;
    const generation = ++listGenerationRef.current;
    // Refresh reads the same list again, so the issue being read stays open.
    // Another search, filter or workspace is another list and closes it.
    const sameList =
      listedRef.current?.query === query && listedRef.current.accountRef === activeAccountRef;
    listedRef.current = { query, accountRef: activeAccountRef };
    setList({ status: "loading" });
    if (!sameList) {
      detailGenerationRef.current += 1;
      setDetail({ status: "idle" });
    }
    const load =
      activeAccountRef === undefined
        ? listIssuesRef.current(query)
        : listIssuesRef.current(query, activeAccountRef);
    load.then(
      (page) => {
        if (!active || generation !== listGenerationRef.current) return;
        lastReadRef.current = { query, accountRef: activeAccountRef, page };
        setList({ status: "ready", page });
        setUpdatedAt(Date.now());
        setDetail((current) => {
          const next = listedReader(current, page.rows);
          if (next !== current) detailGenerationRef.current += 1;
          return next;
        });
      },
      (error: unknown) => {
        if (!active || generation !== listGenerationRef.current) return;
        setList(listFailure(error, lastReadRef.current, query, activeAccountRef));
      },
    );
    return () => {
      active = false;
    };
  }, [query, activeAccountRef, reloads]);

  async function loadMore(): Promise<void> {
    const page = list.status === "ready" || list.status === "loading-more" ? list.page : undefined;
    if (page === undefined || !page.hasNextPage || page.endCursor === undefined) return;
    const generation = listGenerationRef.current;
    setList({ status: "loading-more", page });
    try {
      const next = await callListIssues({ ...query, cursor: page.endCursor });
      if (generation !== listGenerationRef.current) return;
      const more: LinearIssueListPage = {
        rows: [...page.rows, ...next.rows],
        hasNextPage: next.hasNextPage,
        ...(next.endCursor === undefined ? {} : { endCursor: next.endCursor }),
      };
      lastReadRef.current = { query, accountRef: activeAccountRef, page: more };
      setList({ status: "ready", page: more });
    } catch (error: unknown) {
      if (generation !== listGenerationRef.current) return;
      setList({
        status: "error",
        message: failureMessage(error, "Linear issue browse is unavailable."),
        page,
      });
    }
  }

  // The reader keeps an issue only while the list still lists it: after a
  // refresh that no longer had it, the reader went on showing it.
  const keepListedIssue = (rows: ReadonlyArray<LinearIssueRow>) =>
    setDetail((current) => {
      const next = listedReader(current, rows);
      if (next !== current) detailGenerationRef.current += 1;
      return next;
    });

  async function openIssue(id: string): Promise<void> {
    const generation = ++detailGenerationRef.current;
    setDetail({ status: "loading", id });
    try {
      const loaded = await callGetIssue({ id });
      if (generation !== detailGenerationRef.current) return;
      setDetail({ status: "ready", detail: loaded });
    } catch (error: unknown) {
      if (generation !== detailGenerationRef.current) return;
      setDetail({
        status: "error",
        id,
        message: failureMessage(error, "Linear issue browse is unavailable."),
      });
    }
  }

  const retryList = () => {
    const generation = listGenerationRef.current;
    setList({ status: "loading" });
    void callListIssues(query).then(
      (next) => {
        if (generation !== listGenerationRef.current) return;
        lastReadRef.current = { query, accountRef: activeAccountRef, page: next };
        setList({ status: "ready", page: next });
        setUpdatedAt(Date.now());
        keepListedIssue(next.rows);
      },
      (error: unknown) => {
        if (generation !== listGenerationRef.current) return;
        setList(listFailure(error, lastReadRef.current, query, activeAccountRef));
      },
    );
  };

  const resetFilters = () => {
    setTeamId(ALL);
    setStateId(ALL);
    setAssigneeId(ALL);
    setProjectId(ALL);
  };
  const clearFilters = () => {
    setSearch("");
    resetFilters();
  };

  const page =
    list.status === "ready" || list.status === "loading-more"
      ? list.page
      : list.status === "error"
        ? list.page
        : undefined;
  const selectedId = readerIssueId(detail);
  const filtered = debouncedSearch.trim() !== "" || !isEmptyFilter(query.filter);
  const onlySearch = isEmptyFilter(query.filter);
  const busy = list.status === "loading" || list.status === "loading-more";
  const startThread = props.onStartThread;
  // Issues, Linear and Pull requests share one list page: the list column, its
  // search and filters always stay, and an empty list says so in that column.
  // An empty workspace dropped the column, so two pages of one kind looked
  // different when empty.
  const listHasRows = page !== undefined && page.rows.length > 0;
  // One failure says so once. When the list and the open issue both failed,
  // the reader holds the one notice over the rows still listed, and its Retry
  // reads both again; two blocks said "unavailable" with two Retry buttons.
  const readerFailed = detail.status === "error" && listHasRows;
  const retryAll = () => {
    if (list.status === "error") retryList();
    if (detail.status === "error") void openIssue(detail.id);
  };

  return (
    <section
      aria-label="Linear"
      className="pr-page github-issue-browser linear-issue-browser"
      data-detail={detail.status === "idle" ? "none" : "open"}
    >
      <SurfaceToolsFrame>
        <SurfaceHead>
          <SurfaceHeader
            backLabel="Back to issues"
            onBack={
              detail.status === "idle"
                ? undefined
                : () => {
                    detailGenerationRef.current += 1;
                    setDetail({ status: "idle" });
                  }
            }
            refresh={{
              label: "Refresh issues",
              // A read that failed with nothing kept leaves no list to give an age.
              updatedAt: list.status === "error" && list.page === undefined ? undefined : updatedAt,
              busy,
              failed: list.status === "error",
              onRefresh: () => setReloads((count) => count + 1),
            }}
            {...(readyAccounts.length > 1
              ? {
                  scope: (
                    <OctantSelectField
                      aria-label="Workspace"
                      className="linear-issue-browser__workspace"
                      onValueChange={(nextRef) => {
                        setAccountRef(nextRef);
                        resetFilters();
                      }}
                      options={readyAccounts.map((entry) => ({
                        id: entry.accountRef,
                        label: linearAccountDisplayLabel(entry),
                      }))}
                      placeholder="Workspace"
                      value={activeAccountRef ?? ""}
                      variant="bare"
                    />
                  ),
                }
              : {})}
            title="Linear"
            {...(page === undefined ? {} : { detail: issueCountCopy(page.rows.length) })}
          />
        </SurfaceHead>
        <div className="pr-page__frame" ref={pageGround}>
          <div className="pr-page__list oct-under-bar">
            <SurfaceTools label="Issue controls">
              <label className="surface-toolbar__search code-project-pull-requests__search github-issue-browser__search">
                <Search aria-hidden="true" size={16} />
                <span className="sr-only">Search Linear issues</span>
                <OctantInput
                  aria-label="Search Linear issues"
                  maxLength={128}
                  onChange={(event) => setSearch(event.currentTarget.value)}
                  placeholder="Title or identifier"
                  type="search"
                  value={search}
                />
                {search === "" ? null : (
                  <OctantButton
                    aria-label="Clear issue search"
                    className="linear-issue-browser__search-clear"
                    onClick={() => setSearch("")}
                    size="icon"
                    type="button"
                    variant="ghost"
                  >
                    <X aria-hidden="true" size={16} />
                  </OctantButton>
                )}
              </label>
              <FilterMenu
                count={[teamId, stateId, assigneeId, projectId].filter((id) => id !== ALL).length}
                onReset={resetFilters}
              >
                <FilterMenuGroup<string>
                  label="Team"
                  onChange={setTeamId}
                  options={withAll("All teams", filters?.teams)}
                  value={teamId}
                />
                <FilterMenuGroup<string>
                  label="State"
                  onChange={setStateId}
                  options={withAll("Any state", filters?.states)}
                  separated
                  value={stateId}
                />
                <FilterMenuGroup<string>
                  label="Assignee"
                  onChange={setAssigneeId}
                  options={withAll("Anyone", filters?.assignees)}
                  separated
                  value={assigneeId}
                />
                <FilterMenuGroup<string>
                  label="Project"
                  onChange={setProjectId}
                  options={withAll("All projects", filters?.projects)}
                  separated
                  value={projectId}
                />
              </FilterMenu>
            </SurfaceTools>
            <div className="github-issue-browser__list-body">
              {list.status === "loading" ? (
                <OctantEmpty layout="line" title="Loading issues…" />
              ) : null}
              {list.status === "error" && !readerFailed ? (
                <IssueListNotice
                  loadedAt={listHasRows ? updatedAt : undefined}
                  message={list.message}
                  onRetry={retryAll}
                />
              ) : null}
              {page === undefined ? null : page.rows.length === 0 ? (
                <OctantEmpty
                  layout="line"
                  {...(filtered
                    ? {
                        // The one no-match line, with the way back as a link.
                        title: "No issues match.",
                        action: (
                          <OctantButton onClick={clearFilters} type="button" variant="link">
                            {onlySearch ? "Clear search" : "Clear filters"}
                          </OctantButton>
                        ),
                      }
                    : {
                        detail: "Issues created in this Linear workspace are listed here.",
                        icon: <LinearIssue size={24} />,
                        title: "No issues in this workspace",
                      })}
                />
              ) : (
                <WorkList ariaLabel="Linear issues">
                  {page.rows.map((row) => (
                    <li key={row.id}>
                      <WorkListRow
                        author={row.assignee ?? "Unassigned"}
                        // Linear names its own states, so the row says the name in
                        // the line's ink; the glyph alone carries its colour.
                        trailing={row.state.name}
                        id={row.id}
                        onSelect={(id) => void openIssue(id)}
                        reference={row.identifier}
                        selected={selectedId === row.id}
                        selection="current"
                        state={linearStateGlyph(row.state)}
                        title={row.title}
                        {...(row.createdAt === undefined ? {} : { openedAt: row.createdAt })}
                      />
                    </li>
                  ))}
                </WorkList>
              )}

              {page?.hasNextPage === true ? (
                <OctantButton
                  className="github-issue-browser__more"
                  disabled={list.status === "loading-more"}
                  onClick={() => void loadMore()}
                  type="button"
                  variant="ghost"
                >
                  {list.status === "loading-more" ? "Loading…" : "Load more"}
                </OctantButton>
              ) : null}
            </div>
          </div>
          {detail.status === "idle" || (detail.status === "error" && !readerFailed) ? null : (
            <div className="pr-page__detail">
              {detail.status === "loading" ? (
                <OctantEmpty layout="line" title="Loading issue…" />
              ) : null}
              {/* The notice Issues draws, with its Retry: without one the only
              way to ask again was to choose another row and come back. */}
              {readerFailed ? (
                <IssueListNotice
                  message={detail.message}
                  onRetry={retryAll}
                  placement="reader"
                  title="Issue unavailable"
                />
              ) : null}
              {detail.status === "ready" ? (
                <IssueDetail
                  detail={detail.detail}
                  {...(startThread === undefined
                    ? {}
                    : {
                        onStartThread: () =>
                          startThread({
                            id: detail.detail.id,
                            identifier: detail.detail.identifier,
                            title: detail.detail.title,
                            ...(activeAccountRef === undefined
                              ? {}
                              : { accountRef: activeAccountRef }),
                          }),
                      })}
                />
              ) : null}
            </div>
          )}
        </div>
      </SurfaceToolsFrame>
    </section>
  );
}

/** The reader as it stands while its issue is listed; closed once it is not. */
function listedReader(detail: DetailState, rows: ReadonlyArray<LinearIssueRow>): DetailState {
  const id = readerIssueId(detail);
  return id === undefined || rows.some((row) => row.id === id) ? detail : { status: "idle" };
}

/** The issue the reader holds or is reading, if any. */
function readerIssueId(detail: DetailState): string | undefined {
  if (detail.status === "ready") return detail.detail.id;
  return detail.status === "idle" ? undefined : detail.id;
}

/**
 * A failed read of the list. When it asked again for the list that was last
 * read, the rows from that read stay listed under the notice; for another
 * query or workspace they would answer a question nobody asked.
 */
function listFailure(
  error: unknown,
  lastRead:
    | {
        readonly query: LinearIssueListInput;
        readonly accountRef: string | undefined;
        readonly page: LinearIssueListPage;
      }
    | undefined,
  query: LinearIssueListInput,
  accountRef: string | undefined,
): ListState {
  const message = failureMessage(error, "Linear issue browse is unavailable.");
  return lastRead !== undefined && lastRead.query === query && lastRead.accountRef === accountRef
    ? { status: "error", message, page: lastRead.page }
    : { status: "error", message };
}

/** The Issues page's words; Load more under the list says when there are more. */
function issueCountCopy(count: number): string {
  return count === 1 ? "1 issue" : `${String(count)} issues`;
}

/**
 * Linear names its own workflow states, so the row keeps their words and
 * takes the glyph of the category each belongs to: work that is done is a
 * check, work that was dropped is not.
 */
function linearStateGlyph(state: LinearIssueRow["state"]): WorkListState {
  const forge = issueForgeState(state.type);
  // The row colours its glyph by tone, so done work takes the merged purple
  // a completed GitHub issue takes, rather than the red of a closed pull
  // request. The chip beside it stays quiet, so the state has one colour.
  if (forge === "completed")
    return { label: state.name, tone: "merged", forgeState: "completed", Icon: CircleCheck };
  if (forge === "not-planned")
    return { label: state.name, tone: "draft", forgeState: "not-planned", Icon: CircleSlash };
  const Icon =
    state.type === "started"
      ? Issue
      : state.type === "backlog" || state.type === "triage"
        ? CircleDashed
        : Circle;
  // Only what somebody has started is green. Work that waits in a list keeps the
  // quiet ink, so a backlog is not a column of green marks.
  return { label: state.name, tone: state.type === "started" ? "open" : "unknown", Icon };
}

function IssueDetail(props: {
  readonly detail: LinearIssueDetail;
  readonly onStartThread?: () => void;
}) {
  const { detail } = props;
  return (
    <IssueArticle
      ariaLabel={detail.identifier}
      body={detail.description}
      comments={detail.comments.map((comment) => ({
        author: comment.author,
        age: commentAge(comment.createdAt),
        createdAt: comment.createdAt,
        body: comment.body,
        truncated: comment.truncated,
      }))}
      facts={<span>{detail.assignee ?? "Unassigned"}</span>}
      link={{ href: detail.url, label: "Open in Linear" }}
      onStartThread={props.onStartThread}
      reference={detail.identifier}
      state={linearStateGlyph(detail.state)}
      title={detail.title}
      truncatedNote={
        detail.descriptionTruncated
          ? "Description truncated. Open in Linear for the rest."
          : undefined
      }
    />
  );
}

/** A comment's time is Linear's own text; an unreadable one is left out rather than misread. */
function commentAge(createdAt: string): string {
  return Number.isFinite(Date.parse(createdAt)) ? relativeTimeLabel(createdAt) : "";
}

/** A filter's choices, led by the one that narrows nothing. */
function withAll(
  label: string,
  options: ReadonlyArray<LinearIssueFilterOption> | undefined,
): ReadonlyArray<{ readonly value: string; readonly label: string }> {
  return [
    { value: ALL, label },
    ...(options ?? []).map((option) => ({ value: option.id, label: option.label })),
  ];
}

function buildQuery(
  search: string,
  teamId: string,
  stateId: string,
  assigneeId: string,
  projectId: string,
): LinearIssueListInput {
  const trimmed = search.trim();
  const filter = {
    ...(teamId === ALL ? {} : { teamId }),
    ...(stateId === ALL ? {} : { stateId }),
    ...(assigneeId === ALL ? {} : { assigneeId }),
    ...(projectId === ALL ? {} : { projectId }),
  };
  return decodeLinearIssueListInput({
    ...(trimmed === "" ? {} : { search: trimmed }),
    ...(isEmptyFilter(filter) ? {} : { filter }),
  });
}

function isEmptyFilter(
  filter:
    | LinearIssueListFilter
    | {
        readonly teamId?: string;
        readonly stateId?: string;
        readonly assigneeId?: string;
        readonly projectId?: string;
      }
    | undefined,
): boolean {
  return (
    filter === undefined ||
    (filter.teamId === undefined &&
      filter.stateId === undefined &&
      filter.assigneeId === undefined &&
      filter.projectId === undefined)
  );
}
