import { issueForgeState } from "../ui/forgeState";
// Linear reads on the page Issues draws: the same header, list, filter bar
// and reading column, so the two trackers are one design.
import "../code/pull-request-page.css";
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
  ArrowLeft,
  Circle,
  CircleCheck,
  CircleDashed,
  CircleDot,
  CircleSlash,
  RefreshCw,
  Search,
  SquarePen,
  Ticket,
  X,
} from "../ui/icons";
import { useEffect, useMemo, useRef, useState } from "react";
import { useDebouncedValue } from "../lib/useDebouncedValue";
import { failureMessage } from "../lib/failureMessage";
import {
  absoluteTimeFormatter,
  compactRelativeTimeLabel,
  relativeTimeLabel,
} from "../lib/relativeTime";
import { Markdown } from "../markdown/Markdown";
import { useMinuteTick } from "../polling/useMinuteTick";
import { linearAccountDisplayLabel, readyLinearAccounts } from "./linearIssuesReadAvailable";
import { WorkList, type WorkListState } from "../surface/WorkList";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantStatusChip } from "../ui/base/OctantStatusChip";
import { IssueListNotice } from "../tracker/IssueListNotice";
import type { StatusTone } from "@octant/theme/status-presentation";
import { OctantTooltip } from "../ui/base/OctantTooltip";

/** The issue a person chose to start a Code thread from, and the account it was read with. */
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
  readonly onClose?: () => void;
  /** Hands the issue being read to a new Code thread, as Issues does. */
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

  const clearFilters = () => {
    setSearch("");
    setTeamId(ALL);
    setStateId(ALL);
    setAssigneeId(ALL);
    setProjectId(ALL);
  };

  const page =
    list.status === "ready" || list.status === "loading-more"
      ? list.page
      : list.status === "error"
        ? list.page
        : undefined;
  const selectedId = readerIssueId(detail);
  const filtered = debouncedSearch.trim() !== "" || !isEmptyFilter(query.filter);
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
      <div className="pr-page__frame">
        <header className="pr-page__list-head github-issue-browser__bar">
          {detail.status === "idle" ? null : (
            <OctantButton
              aria-label="Back to issues"
              className="github-issue-browser__back"
              onClick={() => {
                detailGenerationRef.current += 1;
                setDetail({ status: "idle" });
              }}
              size="icon"
              type="button"
              variant="ghost"
            >
              <ArrowLeft aria-hidden="true" size={16} />
            </OctantButton>
          )}
          {props.onClose === undefined ? null : (
            <OctantButton
              aria-label="Back to workspace"
              className="work-list__icon-button pr-page__list-back"
              onClick={props.onClose}
              size="icon"
              type="button"
              variant="ghost"
            >
              <ArrowLeft aria-hidden="true" size={16} />
            </OctantButton>
          )}
          <h1 className="pr-page__list-title oct-page-title">Linear</h1>
          {readyAccounts.length > 1 ? (
            <OctantSelectField
              aria-label="Workspace"
              className="linear-issue-browser__workspace"
              onValueChange={(nextRef) => {
                setAccountRef(nextRef);
                setTeamId(ALL);
                setStateId(ALL);
                setAssigneeId(ALL);
                setProjectId(ALL);
              }}
              options={readyAccounts.map((entry) => ({
                id: entry.accountRef,
                label: linearAccountDisplayLabel(entry),
              }))}
              placeholder="Workspace"
              value={activeAccountRef ?? ""}
              variant="bare"
            />
          ) : null}
          <span className="oct-meta github-issue-browser__freshness" role="status">
            {list.status === "error" ? (
              "Last refresh failed"
            ) : updatedAt !== undefined ? (
              <ListAge at={updatedAt} />
            ) : busy ? (
              "Checking…"
            ) : null}
          </span>
          <OctantTooltip label="Refresh issues">
            <OctantButton
              aria-label="Refresh issues"
              className="linear-issue-browser__refresh"
              disabled={busy}
              onClick={() => setReloads((count) => count + 1)}
              size="icon"
              type="button"
              variant="ghost"
            >
              <RefreshCw aria-hidden="true" size={16} />
            </OctantButton>
          </OctantTooltip>
        </header>
        <div className="pr-page__list">
          <div className="pr-page__list-sub">
            <span className="oct-meta pr-page__list-count">
              {page === undefined ? "" : issueCountCopy(page.rows.length, page.hasNextPage)}
            </span>
          </div>
          <div aria-label="Issue controls" className="surface-toolbar" role="group">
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
          </div>
          <div aria-label="Filter issues" className="linear-issue-browser__filters" role="group">
            <FilterSelect
              allLabel="All teams"
              ariaLabel="Team"
              onChange={setTeamId}
              options={filters?.teams}
              value={teamId}
            />
            <FilterSelect
              allLabel="Any state"
              ariaLabel="State"
              onChange={setStateId}
              options={filters?.states}
              value={stateId}
            />
            <FilterSelect
              allLabel="Anyone"
              ariaLabel="Assignee"
              onChange={setAssigneeId}
              options={filters?.assignees}
              value={assigneeId}
            />
            <FilterSelect
              allLabel="All projects"
              ariaLabel="Project"
              onChange={setProjectId}
              options={filters?.projects}
              value={projectId}
            />
          </div>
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
                  ? { icon: <Ticket size={20} />, title: "No issues match" }
                  : {
                      detail: "Issues created in this Linear workspace are listed here.",
                      icon: <Ticket size={20} />,
                      title: "No issues in this workspace",
                    })}
                {...(filtered
                  ? {
                      action: (
                        <OctantButton
                          onClick={clearFilters}
                          size="sm"
                          type="button"
                          variant="outline"
                        >
                          Clear filters
                        </OctantButton>
                      ),
                    }
                  : {})}
              />
            ) : (
              <WorkList ariaLabel="Linear issues">
                {page.rows.map((row) => (
                  <li key={row.id}>
                    <LinearIssueListRow
                      onSelect={() => void openIssue(row.id)}
                      row={row}
                      selected={selectedId === row.id}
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
                size="sm"
                type="button"
                variant="ghost"
              >
                {list.status === "loading-more" ? "Loading…" : "Load more"}
              </OctantButton>
            ) : null}
          </div>
        </div>
        <div className="pr-page__detail">
          {/* Said only beside rows to select: beside an empty list it was a
              second empty state about nothing. */}
          {detail.status === "idle" && listHasRows ? (
            <OctantEmpty
              icon={<Ticket size={20} />}
              layout="line"
              title="Select an issue to read it"
            />
          ) : null}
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
                        ...(activeAccountRef === undefined ? {} : { accountRef: activeAccountRef }),
                      }),
                  })}
            />
          ) : null}
        </div>
      </div>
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

/** The header's freshness, in the words Issues and Pull requests use. */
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

function ListAge({ at }: { readonly at: number }) {
  const now = useMinuteTick();
  return (
    <time title={absoluteTimeFormatter.format(at)}>
      Updated {relativeTimeLabel(new Date(at).toISOString(), now.getTime())}
    </time>
  );
}

function issueCountCopy(count: number, more: boolean): string {
  const words = count === 1 ? "1 issue" : `${String(count)} issues`;
  return more ? `${words} shown` : words;
}

/**
 * Linear names its own workflow states, so the row keeps their words and
 * takes the glyph of the category each belongs to: work that is done is a
 * check, work that was dropped is not.
 */
function linearStateGlyph(state: LinearIssueRow["state"]): WorkListState {
  const forge = issueForgeState(state.type);
  // The row colours its glyph by tone, so done work takes the merged purple
  // its pill shows rather than the red of a closed pull request.
  if (forge === "completed")
    return { label: state.name, tone: "merged", forgeState: "completed", Icon: CircleCheck };
  if (forge === "not-planned")
    return { label: state.name, tone: "draft", forgeState: "not-planned", Icon: CircleSlash };
  const Icon =
    state.type === "started"
      ? CircleDot
      : state.type === "backlog" || state.type === "triage"
        ? CircleDashed
        : Circle;
  return { label: state.name, tone: forge === "open" ? "open" : "unknown", Icon };
}

/** Work under way is the progress blue, finished work the positive green. */
function linearStateTone(type: string): StatusTone {
  const forge = issueForgeState(type);
  if (forge === "completed") return "positive";
  return type === "started" ? "progress" : "neutral";
}

/**
 * The shared work-list row, drawn here because a Linear issue has an
 * identifier instead of a number and may carry no date.
 */
function LinearIssueListRow(props: {
  readonly row: LinearIssueRow;
  readonly selected: boolean;
  readonly onSelect: () => void;
}) {
  const { row } = props;
  const state = linearStateGlyph(row.state);
  const { Icon } = state;
  const forgeState = state.forgeState ?? state.tone;
  return (
    <OctantButton
      aria-current={props.selected ? "true" : undefined}
      className="work-list__row"
      onClick={props.onSelect}
      type="button"
      variant="bare"
    >
      <span
        aria-label={state.label}
        className="work-list__state"
        data-forge-state={forgeState}
        data-pr-state={state.tone}
        data-state={state.tone}
        role="img"
      >
        <Icon aria-hidden="true" size={16} />
      </span>
      <span className="work-list__title" title={row.title}>
        {row.title}
      </span>
      {/* The state is its own chip; the identifier keeps one ink whatever the
          state, where green for three states and purple for one said little. */}
      <span className="work-list__status-cell">
        <OctantStatusChip tone={linearStateTone(row.state.type)}>{row.state.name}</OctantStatusChip>
      </span>
      <span className="work-list__meta">
        <span className="work-list__meta-text">{row.assignee ?? "Unassigned"}</span>
        {row.createdAt === undefined ? null : (
          <time
            className="work-list__meta-text"
            dateTime={row.createdAt}
            title={`Opened ${absoluteTimeFormatter.format(new Date(row.createdAt))}`}
          >
            {compactRelativeTimeLabel(row.createdAt)}
          </time>
        )}
      </span>
      <span className="work-list__number">{row.identifier}</span>
    </OctantButton>
  );
}

function IssueDetail(props: {
  readonly detail: LinearIssueDetail;
  readonly onStartThread?: () => void;
}) {
  const { detail } = props;
  return (
    <article
      aria-label={detail.identifier}
      className="pr-detail github-issue-browser__detail"
      data-layout="issues"
    >
      <div className="pr-detail__body" data-tab="summary">
        <header className="pr-detail__head">
          <div className="pr-detail__kicker">
            {/* The list's chip, so a state wears one colour in both places:
                Done was a green chip in the list and a purple pill here. */}
            <OctantStatusChip tone={linearStateTone(detail.state.type)}>
              {detail.state.name}
            </OctantStatusChip>
            {/* The identifier keeps the meta ink, as in the list: the state
                chip before it already says the state. */}
            <span className="oct-meta">{detail.identifier}</span>
            {props.onStartThread === undefined ? null : (
              <OctantButton
                aria-label="Start a Code thread"
                className="github-issue-browser__start"
                onClick={props.onStartThread}
                size="sm"
                type="button"
                variant="ghost"
              >
                <SquarePen aria-hidden="true" size={16} />
                Start a thread
              </OctantButton>
            )}
          </div>
          <h1 className="oct-page-title pr-detail__title">{detail.title}</h1>
          <div className="github-issue-browser__byline">
            <p className="pr-detail__meta">
              <span>{detail.assignee ?? "Unassigned"}</span>
              <span>
                <a href={detail.url} rel="noreferrer" target="_blank">
                  Open in Linear
                </a>
              </span>
            </p>
          </div>
        </header>
        <div className="pr-detail__content">
          {detail.description === "" ? (
            <p className="pr-detail__quiet" role="status">
              No description.
            </p>
          ) : (
            <Markdown body={detail.description} className="pr-detail__prose" skipHtml />
          )}
          {detail.descriptionTruncated ? (
            <p className="pr-detail__quiet" role="status">
              Description truncated. Open in Linear for the rest.
            </p>
          ) : null}
          <section aria-label="Comments" className="github-issue-browser__comments-section">
            <h2 className="oct-nav-group">
              Comments <span className="oct-meta">{detail.comments.length}</span>
            </h2>
            {detail.comments.length === 0 ? (
              <p className="pr-detail__quiet" role="status">
                No comments.
              </p>
            ) : (
              <ol className="pr-detail__timeline">
                {detail.comments.map((comment, index) => (
                  <li key={`${comment.author}-${comment.createdAt}-${index}`}>
                    <p className="pr-detail__who">
                      <strong>{comment.author}</strong>
                      <span className="oct-meta">{commentAge(comment.createdAt)}</span>
                    </p>
                    <Markdown body={comment.body} className="pr-detail__prose" skipHtml />
                    {comment.truncated ? (
                      <p className="pr-detail__quiet" role="status">
                        Comment truncated.
                      </p>
                    ) : null}
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>
      </div>
    </article>
  );
}

/** A comment's time is Linear's own text; an unreadable one is left out rather than misread. */
function commentAge(createdAt: string): string {
  return Number.isFinite(Date.parse(createdAt)) ? relativeTimeLabel(createdAt) : "";
}

function FilterSelect(props: {
  readonly ariaLabel: string;
  /** What the filter reads while it narrows nothing, so it names what it filters. */
  readonly allLabel: string;
  readonly value: string;
  readonly options: ReadonlyArray<LinearIssueFilterOption> | undefined;
  readonly onChange: (value: string) => void;
}) {
  return (
    <OctantSelectField
      aria-label={props.ariaLabel}
      className="linear-issue-browser__filter"
      onValueChange={props.onChange}
      options={[{ id: ALL, label: props.allLabel }, ...(props.options ?? [])]}
      placeholder={props.allLabel}
      value={props.value}
      variant="bare"
    />
  );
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
