import { issueForgeState } from "../ui/forgeState";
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
import { ArrowLeft, Search, Ticket, X } from "../ui/icons";
import { useEffect, useMemo, useRef, useState } from "react";
import { useDebouncedValue } from "../lib/useDebouncedValue";
import { failureMessage } from "../lib/failureMessage";
import { Markdown } from "../markdown/Markdown";
import { linearAccountDisplayLabel, readyLinearAccounts } from "./linearIssuesReadAvailable";
import { SurfaceHeader } from "../surface/SurfaceHeader";
import { OctantStatusChip } from "../ui/base/OctantStatusChip";
import { OctantButton } from "../ui/base/OctantButton";
import {
  OctantEmpty,
  OctantEmptyContent,
  OctantEmptyHeader,
  OctantEmptyRoot,
  OctantEmptyTitle,
} from "../ui/base/OctantEmpty";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantAlert } from "../ui/base/OctantAlert";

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
  readonly isNarrow?: boolean;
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
  | { readonly status: "error"; readonly message: string };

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
  const [detail, setDetail] = useState<DetailState>({ status: "idle" });
  const listIssuesRef = useRef(props.listIssues);
  const getIssueRef = useRef(props.getIssue);
  const listIssueFiltersRef = useRef(props.listIssueFilters);
  const lastValidQueryRef = useRef<LinearIssueListInput>({});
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
    detailGenerationRef.current += 1;
    setList({ status: "loading" });
    setDetail({ status: "idle" });
    const load =
      activeAccountRef === undefined
        ? listIssuesRef.current(query)
        : listIssuesRef.current(query, activeAccountRef);
    load.then(
      (page) => {
        if (!active || generation !== listGenerationRef.current) return;
        setList({ status: "ready", page });
      },
      (error: unknown) => {
        if (!active || generation !== listGenerationRef.current) return;
        setList({
          status: "error",
          message: failureMessage(error, "Linear issue browse is unavailable."),
        });
      },
    );
    return () => {
      active = false;
    };
  }, [query, activeAccountRef]);

  async function loadMore(): Promise<void> {
    const page = list.status === "ready" || list.status === "loading-more" ? list.page : undefined;
    if (page === undefined || !page.hasNextPage || page.endCursor === undefined) return;
    const generation = listGenerationRef.current;
    setList({ status: "loading-more", page });
    try {
      const next = await callListIssues({ ...query, cursor: page.endCursor });
      if (generation !== listGenerationRef.current) return;
      setList({
        status: "ready",
        page: {
          rows: [...page.rows, ...next.rows],
          hasNextPage: next.hasNextPage,
          ...(next.endCursor === undefined ? {} : { endCursor: next.endCursor }),
        },
      });
    } catch (error: unknown) {
      if (generation !== listGenerationRef.current) return;
      setList({
        status: "error",
        message: failureMessage(error, "Linear issue browse is unavailable."),
        page,
      });
    }
  }

  async function openIssue(row: LinearIssueRow): Promise<void> {
    const generation = ++detailGenerationRef.current;
    setDetail({ status: "loading", id: row.id });
    try {
      const loaded = await callGetIssue({ id: row.id });
      if (generation !== detailGenerationRef.current) return;
      setDetail({ status: "ready", detail: loaded });
    } catch (error: unknown) {
      if (generation !== detailGenerationRef.current) return;
      setDetail({
        status: "error",
        message: failureMessage(error, "Linear issue browse is unavailable."),
      });
    }
  }

  const page =
    list.status === "ready" || list.status === "loading-more"
      ? list.page
      : list.status === "error"
        ? list.page
        : undefined;
  const selectedId =
    detail.status === "ready"
      ? detail.detail.id
      : detail.status === "loading"
        ? detail.id
        : undefined;

  return (
    <section
      aria-label="Linear"
      className="linear-issues"
      data-narrow={props.isNarrow === true ? "true" : "false"}
    >
      <SurfaceHeader
        title="Linear"
        {...(props.onClose === undefined ? {} : { onBack: props.onClose })}
      />

      {/* What scrolls, under the header: see .linear-issues__body. */}
      <div className="linear-issues__body">
        <div className="linear-issues__toolbar">
          <label className="linear-issues__search">
            <Search aria-hidden="true" size={16} />
            <span className="sr-only">Search Linear issues</span>
            <OctantInput
              aria-label="Search Linear issues"
              maxLength={128}
              onChange={(event) => setSearch(event.currentTarget.value)}
              placeholder="Search issues"
              type="search"
              value={search}
            />
            {search === "" ? null : (
              <OctantButton
                aria-label="Clear issue search"
                className="linear-issues__search-clear"
                onClick={() => setSearch("")}
                type="button"
                variant="ghost"
              >
                <X aria-hidden="true" size={16} />
              </OctantButton>
            )}
          </label>
          <div className="linear-issues__filters">
            {readyAccounts.length > 1 ? (
              <OctantSelectField
                aria-label="Workspace"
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
              />
            ) : null}
            <FilterSelect
              ariaLabel="Team"
              onChange={setTeamId}
              options={filters?.teams}
              placeholder="Team"
              value={teamId}
            />
            <FilterSelect
              ariaLabel="State"
              onChange={setStateId}
              options={filters?.states}
              placeholder="State"
              value={stateId}
            />
            <FilterSelect
              ariaLabel="Assignee"
              onChange={setAssigneeId}
              options={filters?.assignees}
              placeholder="Assignee"
              value={assigneeId}
            />
            <FilterSelect
              ariaLabel="Project"
              onChange={setProjectId}
              options={filters?.projects}
              placeholder="Project"
              value={projectId}
            />
          </div>
        </div>

        {list.status === "loading" ? (
          <OctantEmpty eyebrow="Linear" state="loading" title="Loading issues" />
        ) : null}

        {list.status === "error" && page === undefined ? (
          <OctantEmpty
            action={{
              label: "Retry",
              onClick: () => {
                const generation = listGenerationRef.current;
                setList({ status: "loading" });
                void callListIssues(query).then(
                  (next) => {
                    if (generation !== listGenerationRef.current) return;
                    setList({ status: "ready", page: next });
                  },
                  (error: unknown) => {
                    if (generation !== listGenerationRef.current) return;
                    setList({
                      status: "error",
                      message: failureMessage(error, "Linear issue browse is unavailable."),
                    });
                  },
                );
              },
            }}
            eyebrow="Linear"
            message={list.message}
            state="warning"
            title="Issues unavailable"
          />
        ) : null}

        {page === undefined ? null : (
          <div className="linear-issues__panes">
            {props.isNarrow === true && detail.status !== "idle" ? null : (
              <div className="linear-issues__list-pane">
                {page.rows.length === 0 ? (
                  <OctantEmptyRoot role="status">
                    <OctantEmptyHeader className="col-span-2">
                      <OctantEmptyTitle>
                        {debouncedSearch.trim() === "" && isEmptyFilter(query.filter)
                          ? "No issues in this workspace."
                          : "No issues match this search."}
                      </OctantEmptyTitle>
                    </OctantEmptyHeader>
                    {debouncedSearch.trim() === "" && isEmptyFilter(query.filter) ? null : (
                      <OctantEmptyContent className="col-span-2 col-start-1">
                        <OctantButton
                          onClick={() => {
                            setSearch("");
                            setTeamId(ALL);
                            setStateId(ALL);
                            setAssigneeId(ALL);
                            setProjectId(ALL);
                          }}
                          size="sm"
                          type="button"
                          variant="ghost"
                        >
                          Clear filters
                        </OctantButton>
                      </OctantEmptyContent>
                    )}
                  </OctantEmptyRoot>
                ) : (
                  <ul className="linear-issues__list">
                    {page.rows.map((row) => (
                      <li key={row.id}>
                        <OctantButton
                          aria-pressed={selectedId === row.id}
                          className="linear-issues__row"
                          onClick={() => void openIssue(row)}
                          type="button"
                          variant="bare"
                        >
                          <Ticket
                            aria-hidden="true"
                            className="linear-issues__icon"
                            data-forge-state={issueForgeState(row.state.type)}
                            size={16}
                          />
                          <div className="linear-issues__row-content">
                            <div className="linear-issues__title-line">
                              <span
                                className="linear-issues__identifier"
                                data-forge-state={issueForgeState(row.state.type)}
                              >
                                {row.identifier}
                              </span>
                              <span className="linear-issues__title">{row.title}</span>
                            </div>
                            <div className="linear-issues__meta">
                              <OctantStatusChip
                                tone="neutral"
                                data-forge-state={issueForgeState(row.state.type)}
                              >
                                {row.state.name}
                              </OctantStatusChip>
                              <span>{row.assignee ?? "Unassigned"}</span>
                            </div>
                          </div>
                        </OctantButton>
                      </li>
                    ))}
                  </ul>
                )}
                {list.status === "error" && page !== undefined ? (
                  <OctantAlert className="linear-issues__status" tone="warning">
                    {list.message}
                  </OctantAlert>
                ) : null}
                {page.hasNextPage ? (
                  <OctantButton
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
            )}
            {props.isNarrow === true && detail.status === "idle" ? null : (
              <div className="linear-issues__detail-pane">
                {props.isNarrow === true ? (
                  <OctantButton
                    className="linear-issues__back"
                    onClick={() => setDetail({ status: "idle" })}
                    size="sm"
                    type="button"
                    variant="ghost"
                  >
                    <ArrowLeft aria-hidden="true" size={16} />
                    Back to issues
                  </OctantButton>
                ) : null}
                {detail.status === "idle" ? (
                  <p className="linear-issues__status">Select an issue to read its description.</p>
                ) : null}
                {detail.status === "loading" ? (
                  <OctantEmpty eyebrow="Linear" state="loading" title="Loading issue" />
                ) : null}
                {detail.status === "error" ? (
                  <OctantEmpty
                    eyebrow="Linear"
                    message={detail.message}
                    state="warning"
                    title="Issue unavailable"
                  />
                ) : null}
                {detail.status === "ready" ? <IssueDetail detail={detail.detail} /> : null}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

function IssueDetail(props: { readonly detail: LinearIssueDetail }) {
  return (
    <article aria-label={props.detail.identifier} className="linear-issues__detail">
      <header className="linear-issues__detail-header">
        <p
          className="linear-issues__identifier"
          data-forge-state={issueForgeState(props.detail.state.type)}
        >
          {props.detail.identifier}
        </p>
        <h2 className="linear-issues__detail-title">{props.detail.title}</h2>
        <div className="linear-issues__meta">
          <OctantStatusChip
            tone="neutral"
            data-forge-state={issueForgeState(props.detail.state.type)}
          >
            {props.detail.state.name}
          </OctantStatusChip>
          <span>{props.detail.assignee ?? "Unassigned"}</span>
        </div>
        <a href={props.detail.url} rel="noreferrer" target="_blank">
          Open in Linear
        </a>
      </header>
      {props.detail.description === "" ? (
        <p className="linear-issues__status">No description.</p>
      ) : (
        <Markdown body={props.detail.description} className="linear-issues__description" skipHtml />
      )}
      {props.detail.descriptionTruncated ? (
        <p className="linear-issues__status">Description truncated. Open in Linear for the rest.</p>
      ) : null}
    </article>
  );
}

function FilterSelect(props: {
  readonly ariaLabel: string;
  readonly placeholder: string;
  readonly value: string;
  readonly options: ReadonlyArray<LinearIssueFilterOption> | undefined;
  readonly onChange: (value: string) => void;
}) {
  return (
    <OctantSelectField
      aria-label={props.ariaLabel}
      onValueChange={props.onChange}
      options={[{ id: ALL, label: "All" }, ...(props.options ?? [])]}
      placeholder={props.placeholder}
      value={props.value}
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
