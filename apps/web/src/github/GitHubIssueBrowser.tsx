import "../styles/github.css";
import {
  memo,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { GithubClient } from "@octant/client-runtime/github-client";
import type {
  GithubCatalogueFreshness,
  GithubCatalogueUnavailable,
  GithubIssueClosedReason,
  GithubIssueClosedReasonFilter,
  GithubIssueDetail,
  GithubIssueRow,
  GithubIssueStateFilter,
  GithubRepositoryRow,
} from "@octant/contracts";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  CircleCheck,
  CircleDot,
  CircleSlash,
  Folder,
  Issue,
  Layers,
  RefreshCw,
  Search,
  SquarePen,
} from "../ui/icons";
import "../code/pull-request-page.css";
import { GitHubRepositoryPicker } from "../code/GitHubRepositoryPicker";
import { absoluteTimeFormatter, relativeTimeLabel } from "../lib/relativeTime";
import { useDebouncedValue } from "../lib/useDebouncedValue";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { useMinuteTick } from "../polling/useMinuteTick";
import { Markdown } from "../markdown/Markdown";
import {
  WorkList,
  WorkListGroup,
  WorkListRow,
  WorkListSortMenu,
  type WorkListState,
} from "../surface/WorkList";
import {
  defaultBoardStorage,
  readStoredValue,
  writeStoredValue,
} from "../threadBoard/threadBoardState";
import { OctantBadge } from "../ui/base/OctantBadge";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { IssueListNotice } from "../tracker/IssueListNotice";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSpinner } from "../ui/base/OctantSpinner";
import { OctantPopover } from "../ui/base/OctantPopover";
import { describeGithubRemediation, retryAfterWords } from "./githubRemediation";
import {
  DEFAULT_ISSUE_SORT,
  ISSUE_SORT_OPTIONS,
  readIssuesAcrossRepositories,
  sortIssueRows,
  type IssueSort,
  type IssuesAcrossRepositories,
  type RepositoryIssueRow,
} from "./readIssuesAcrossRepositories";

/**
 * Host-scoped, read-only GitHub issue browser. It opens on every repository
 * the host has recently used, merged into one sorted list, and narrows to a
 * single repository from the chooser beside the title. With no recent
 * repository the page asks for one instead of listing the whole catalogue.
 * Issue list and detail reads stay on the existing catalogue client. The page
 * keeps the shared work list beside one reading column.
 */
export interface GitHubIssueBrowserProps {
  readonly client: GithubClient;
  readonly open?: boolean;
  readonly onClose?: () => void;
  /**
   * The current Project's one GitHub remote. When the host has used it, the page
   * opens on that repository instead of on every recent one.
   */
  readonly projectRepository?: { readonly owner: string; readonly name: string };
  /** Hands the issue being read to a new Code thread as its context. */
  readonly onStartThread?: (issue: RepositoryIssueRow) => void;
  /** Injectable for tests; defaults to `window.localStorage` when available. */
  readonly storage?: Pick<Storage, "getItem" | "setItem">;
}

const GROUP_STORAGE_KEY = "octant.github.issues.group-by-repository";

type IssueScope = "all" | "repository";

type IssueListState =
  | { readonly kind: "idle" }
  | { readonly kind: "loading" }
  | { readonly kind: "error"; readonly message: string }
  | {
      readonly kind: "unavailable";
      readonly reason: GithubCatalogueUnavailable["reason"];
      readonly remediation?: string;
      readonly retryAfterSeconds?: number;
    }
  | {
      readonly kind: "ready";
      readonly rows: ReadonlyArray<GithubIssueRow>;
      readonly hasNextPage: boolean;
      readonly endCursor?: string;
      readonly freshness: GithubCatalogueFreshness;
    };

type AcrossState =
  | { readonly kind: "idle" }
  | { readonly kind: "loading" }
  | { readonly kind: "unavailable"; readonly message: string }
  | { readonly kind: "ready"; readonly result: IssuesAcrossRepositories };

type IssueDetailState =
  | { readonly kind: "idle" }
  | { readonly kind: "loading" }
  | { readonly kind: "error"; readonly message: string }
  | {
      readonly kind: "unavailable";
      readonly reason: GithubCatalogueUnavailable["reason"];
      readonly remediation?: string;
      readonly retryAfterSeconds?: number;
    }
  | {
      readonly kind: "ready";
      readonly issue: GithubIssueDetail;
      readonly freshness: GithubCatalogueFreshness;
    };

type PaginationFailure =
  | Extract<IssueListState, { readonly kind: "unavailable" }>
  | { readonly kind: "error"; readonly message: string };

interface SelectedIssue {
  readonly owner: string;
  readonly name: string;
  readonly number: number;
}

// An update can move the page boundary between reads. Use the newest row
// for each issue before applying the selected sort, including on refresh.
function repositoryIssueRows(rows: ReadonlyArray<GithubIssueRow>): ReadonlyArray<GithubIssueRow> {
  const issues = new Map<number, GithubIssueRow>();
  for (const row of rows) {
    const previous = issues.get(row.number);
    if (previous === undefined || Date.parse(row.updatedAt) > Date.parse(previous.updatedAt))
      issues.set(row.number, row);
  }
  return [...issues.values()];
}

function withoutRefusedRepositories(
  result: IssuesAcrossRepositories,
  refused: ReadonlySet<string>,
): IssuesAcrossRepositories {
  if (refused.size === 0) return result;
  return {
    ...result,
    rows: result.rows.filter((row) => !refused.has(`${row.owner}/${row.name}`)),
    truncated: result.truncated.filter((label) => !refused.has(label)),
  };
}

const FRESH_MS = 30_000;
const failedRefresh: GithubCatalogueFreshness = { status: "stale", staleReason: "refresh-failed" };
function isAccessRefusal(reason: GithubCatalogueUnavailable["reason"]) {
  return (
    reason === "unauthorized" ||
    reason === "scope-limited" ||
    reason === "external-token" ||
    reason === "insecure-storage"
  );
}

const PAGE_SIZE = 30;
const ACROSS_PAGE_SIZE = 20;
const SEARCH_DEBOUNCE_MS = 250;

const STALE_REASON_LABELS: Readonly<Record<string, string>> = {
  "rate-limited": "GitHub reported a rate limit.",
  "refresh-failed": "The last refresh failed.",
  "authentication-changed": "The GitHub authentication changed.",
  disconnected: "This computer was disconnected from GitHub.",
};

const UNAVAILABLE_FALLBACKS: Readonly<Record<GithubCatalogueUnavailable["reason"], string>> = {
  unauthorized: "GitHub is not connected on this computer.",
  "scope-limited": "The GitHub account is missing a required scope.",
  "rate-limited": "GitHub reported a rate limit.",
  "insecure-storage": "This computer's GitHub credential storage is insecure.",
  "external-token": "An ambient GitHub token blocks this capability.",
  "invalid-cursor": "The issue page reference expired. Refresh the list.",
  unavailable: "GitHub issues are unavailable on this computer.",
};

const STATE_FILTERS: ReadonlyArray<{
  readonly value: GithubIssueStateFilter;
  readonly label: string;
}> = [
  { value: "open", label: "Open" },
  { value: "closed", label: "Closed" },
  { value: "all", label: "All" },
];

const CLOSED_REASON_FILTERS: ReadonlyArray<{
  readonly value: GithubIssueClosedReasonFilter | undefined;
  readonly label: string;
}> = [
  { value: undefined, label: "All closed" },
  { value: "completed", label: "Completed" },
  { value: "not-planned", label: "Not planned" },
];

const CLOSED_REASON_WORDS: Readonly<Record<GithubIssueClosedReason, string>> = {
  completed: "Closed as completed",
  "not-planned": "Closed as not planned",
  duplicate: "Closed as duplicate",
};

export function GitHubIssueBrowser(props: GitHubIssueBrowserProps) {
  const [connection, setConnection] = useState({ client: props.client, revision: 0 });
  if (connection.client !== props.client) {
    setConnection({ client: props.client, revision: connection.revision + 1 });
  }
  const remote = props.projectRepository;
  return (
    <IssueReader
      {...props}
      key={JSON.stringify([connection.revision, remote?.owner, remote?.name])}
    />
  );
}

function IssueReader(props: GitHubIssueBrowserProps) {
  const { client, open = true } = props;
  // The shared picker keys read-ahead by client. Its private repository names
  // must have the same lifetime as this reader, including after an account switch.
  const pickerClient = useMemo(() => ({ ...client }), [client]);
  const listPane = useRef<HTMLDivElement>(null);
  const readingPane = useRef<HTMLDivElement>(null);
  const position = useRef({ list: 0, detail: 0 });
  const [updatedAt, setUpdatedAt] = useState<number>();
  const [listBusy, setListBusy] = useState<"initial" | "more" | "refresh">();
  const [detailBusy, setDetailBusy] = useState(false);
  const [completed, setCompleted] = useState<number>();
  const pages = useRef(1);
  const acrossRead = useRef<AbortController | undefined>(undefined);
  const refusedRepositories = useRef(new Set<string>());
  // Recent repositories decide the opening scope: with any, the page opens on
  // all of them; with none, the repository picker is the page.
  const [recents, setRecents] = useState<ReadonlyArray<GithubRepositoryRow>>();
  const [scope, setScope] = useState<IssueScope>();
  const [repository, setRepository] = useState<GithubRepositoryRow>();
  const [repositoryPickerOpen, setRepositoryPickerOpen] = useState(false);
  const [stateFilter, setStateFilter] = useState<GithubIssueStateFilter>("open");
  // Only meaningful while Closed is chosen; leaving it forgets the reason.
  const [closedReason, setClosedReason] = useState<GithubIssueClosedReasonFilter>();
  const [sort, setSort] = useState<IssueSort>(DEFAULT_ISSUE_SORT);
  const storage = props.storage ?? defaultBoardStorage();
  const [grouped, setGrouped] = useState<boolean>(
    () => readStoredValue(storage, GROUP_STORAGE_KEY, (value) => value) === "true",
  );
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search.trim(), SEARCH_DEBOUNCE_MS);
  const [list, setList] = useState<IssueListState>({ kind: "idle" });
  const [across, setAcross] = useState<AcrossState>({ kind: "idle" });
  const loadingMore = listBusy === "more";
  const [paginationFailure, setPaginationFailure] = useState<PaginationFailure>();
  const [selected, setSelected] = useState<SelectedIssue>();
  const [detail, setDetail] = useState<IssueDetailState>({ kind: "idle" });
  const [detailEpoch, setDetailEpoch] = useState(0);
  const listGeneration = useRef(0);
  const detailGeneration = useRef(0);

  useEffect(() => {
    // A choice made while recents are pending outranks the opening default.
    if (scope !== undefined) return;
    let cancelled = false;
    client
      .readCatalogue({ kind: "recent-repositories" })
      .then((response) => {
        if (cancelled) return;
        const rows = response.kind === "recent-repositories" ? response.rows : [];
        setRecents(rows);
        const own = props.projectRepository;
        const preselected =
          own === undefined
            ? undefined
            : rows.find(
                (row) =>
                  row.owner.toLowerCase() === own.owner.toLowerCase() &&
                  row.name.toLowerCase() === own.name.toLowerCase(),
              );
        if (preselected !== undefined) {
          setRepository(preselected);
          setScope("repository");
          return;
        }
        setScope(rows.length > 0 ? "all" : "repository");
      })
      .catch(() => {
        if (cancelled) return;
        setRecents([]);
        setScope("repository");
      });
    return () => {
      cancelled = true;
    };
  }, [client, scope]);

  const clearSelection = useCallback(() => {
    ++detailGeneration.current;
    setSelected(undefined);
    setDetail({ kind: "idle" });
    setDetailBusy(false);
  }, []);

  const loadList = useCallback(
    async (mode: "initial" | "refresh" | "more", cursor?: string) => {
      if (repository === undefined) return;
      const operation = ++listGeneration.current;
      setPaginationFailure(undefined);
      if (mode === "initial") {
        clearSelection();
        setList({ kind: "loading" });
        pages.current = 1;
        setUpdatedAt(undefined);
      }
      setListBusy(mode);
      const fail = (failure: PaginationFailure) => {
        if (failure.kind === "unavailable" && isAccessRefusal(failure.reason)) {
          clearSelection();
          setList(failure);
          setUpdatedAt(undefined);
        } else if (mode === "more") {
          setPaginationFailure(failure);
        } else {
          setList((current) =>
            mode === "refresh" && current.kind === "ready"
              ? { ...current, freshness: failedRefresh }
              : failure,
          );
        }
      };
      try {
        // Keep the same depth on return. Cursors belong to the preceding page,
        // so collect the replacement pages before swapping out any visible rows.
        let next = cursor;
        const rows: GithubIssueRow[] = [];
        let stale: GithubCatalogueFreshness | undefined;
        for (let page = 1; ; page++) {
          const response = await client.readCatalogue({
            kind: "issues",
            owner: repository.owner,
            name: repository.name,
            pageSize: PAGE_SIZE,
            state: stateFilter,
            ...(closedReason === undefined ? {} : { closedReason }),
            ...(debouncedSearch === "" ? {} : { search: debouncedSearch }),
            ...(next === undefined ? {} : { cursor: next }),
          });
          if (operation !== listGeneration.current) return;
          if (response.kind !== "issues") {
            fail(
              response.kind === "unavailable"
                ? unavailableState(response)
                : { kind: "error", message: "GitHub returned an unexpected response." },
            );
            return;
          }
          rows.push(...response.page.rows);
          if (response.page.freshness.status === "stale") stale = response.page.freshness;
          next = response.page.endCursor;
          if (
            mode === "refresh" &&
            page < pages.current &&
            response.page.hasNextPage &&
            next !== undefined
          )
            continue;
          pages.current = mode === "more" ? pages.current + 1 : page;
          if (mode !== "more" && stale === undefined) setUpdatedAt(Date.now());
          setList((current) => ({
            kind: "ready",
            hasNextPage: response.page.hasNextPage,
            ...(response.page.endCursor === undefined
              ? {}
              : { endCursor: response.page.endCursor }),
            rows: repositoryIssueRows(
              mode === "more" && current.kind === "ready" ? [...current.rows, ...rows] : rows,
            ),
            freshness: stale ?? response.page.freshness,
          }));
          return;
        }
      } catch (error) {
        if (operation !== listGeneration.current) return;
        fail({
          kind: "error",
          message: error instanceof Error ? error.message : "GitHub issues are unavailable.",
        });
      } finally {
        if (operation === listGeneration.current) setListBusy(undefined);
      }
    },
    [client, closedReason, debouncedSearch, repository, stateFilter, clearSelection],
  );

  const loadAcross = useCallback(
    async (
      repositories: ReadonlyArray<GithubRepositoryRow> = [],
      refresh?: { previous?: IssuesAcrossRepositories },
    ) => {
      const previous = refresh?.previous;
      acrossRead.current?.abort();
      const read = new AbortController();
      acrossRead.current = read;
      if (previous === undefined) {
        clearSelection();
        setAcross({ kind: "loading" });
        setUpdatedAt(undefined);
      }
      setCompleted(0);
      refusedRepositories.current.clear();
      if (refresh !== undefined) {
        const response = await client
          .readCatalogue({ kind: "recent-repositories" })
          .catch(() => undefined);
        if (read.signal.aborted) return;
        if (response?.kind === "recent-repositories") {
          repositories = response.rows;
          setRecents(repositories);
          setSelected((current) =>
            repositories.some((row) => row.owner === current?.owner && row.name === current.name)
              ? current
              : undefined,
          );
        } else if (response?.kind === "unavailable" && isAccessRefusal(response.reason)) {
          clearSelection();
          setCompleted(undefined);
          setUpdatedAt(undefined);
          setAcross({
            kind: "unavailable",
            message: unavailableMessage(unavailableState(response)),
          });
          return;
        }
      }
      if (repositories.length === 0) {
        setCompleted(undefined);
        setUpdatedAt(undefined);
        setAcross({ kind: "idle" });
        setScope("repository");
        return;
      }
      // A detail read can revoke one repository while others are still loading.
      const publish = (result: IssuesAcrossRepositories) => {
        setAcross({
          kind: "ready",
          result: withoutRefusedRepositories(result, refusedRepositories.current),
        });
      };
      const result = await readIssuesAcrossRepositories(client, repositories, {
        state: stateFilter,
        ...(closedReason === undefined ? {} : { closedReason }),
        search: debouncedSearch,
        pageSize: ACROSS_PAGE_SIZE,
        signal: read.signal,
        ...(previous === undefined ? {} : { previous }),
        onUnavailable: (response, repository) => {
          if (!isAccessRefusal(response.reason)) return;
          if (response.reason !== "scope-limited") {
            read.abort();
            setCompleted(undefined);
            setAcross({
              kind: "unavailable",
              message: unavailableMessage(unavailableState(response)),
            });
            setUpdatedAt(undefined);
            clearSelection();
            return;
          }
          // One repository can lose access while others remain readable.
          setSelected((current) =>
            current?.owner === repository.owner && current.name === repository.name
              ? undefined
              : current,
          );
        },
        onProgress: (partial, count) => {
          setCompleted(count);
          publish(partial);
        },
      });
      if (read.signal.aborted) return;
      setCompleted(undefined);
      publish(result);
      if (!result.stale && result.refused.length === 0 && refusedRepositories.current.size === 0)
        setUpdatedAt(Date.now());
    },
    [client, closedReason, debouncedSearch, stateFilter, clearSelection],
  );

  const currentRepositories = useEffectEvent(() => recents);
  useEffect(() => {
    position.current.list = 0;
    if (scope === "all") void loadAcross(currentRepositories());
    else if (repository !== undefined) void loadList("initial");
    return () => {
      ++listGeneration.current;
      acrossRead.current?.abort();
    };
  }, [loadAcross, loadList, repository, scope]);

  useEffect(() => {
    if (selected === undefined) {
      setDetail({ kind: "idle" });
      setDetailBusy(false);
      return;
    }
    const operation = ++detailGeneration.current;
    setDetailBusy(true);
    void client
      .readCatalogue({ kind: "issue", ...selected })
      .then((response) => {
        if (operation !== detailGeneration.current) return;
        if (response.kind === "unavailable") {
          if (scope === "all" && response.reason === "scope-limited") {
            const refused = new Set(refusedRepositories.current);
            refused.add(`${selected.owner}/${selected.name}`);
            refusedRepositories.current = refused;
            setAcross((current) =>
              current.kind === "ready"
                ? { kind: "ready", result: withoutRefusedRepositories(current.result, refused) }
                : current,
            );
            setUpdatedAt(undefined);
          } else if (isAccessRefusal(response.reason)) {
            ++listGeneration.current;
            acrossRead.current?.abort();
            setListBusy(undefined);
            setCompleted(undefined);
            setList(unavailableState(response));
            setAcross({
              kind: "unavailable",
              message: unavailableMessage(unavailableState(response)),
            });
            setUpdatedAt(undefined);
          }
          setDetail((current) =>
            current.kind === "ready" && !isAccessRefusal(response.reason)
              ? { ...current, freshness: failedRefresh }
              : unavailableState(response),
          );
          return;
        }
        if (response.kind !== "issue") {
          setDetail({ kind: "error", message: "GitHub returned an unexpected response." });
          return;
        }
        setDetail({ kind: "ready", issue: response.issue, freshness: response.freshness });
      })
      .catch((error: unknown) => {
        if (operation !== detailGeneration.current) return;
        setDetail((current) =>
          current.kind === "ready"
            ? { ...current, freshness: failedRefresh }
            : {
                kind: "error",
                message: error instanceof Error ? error.message : "The issue could not be loaded.",
              },
        );
      })
      .finally(() => {
        if (operation === detailGeneration.current) setDetailBusy(false);
      });
    return () => {
      ++detailGeneration.current;
    };
  }, [client, detailEpoch, selected, scope]);

  const loadMore = () => {
    if (list.kind === "ready" && list.endCursor !== undefined && listBusy === undefined) {
      void loadList("more", list.endCursor);
    }
  };

  const selectRepository = (row: GithubRepositoryRow) => {
    clearSelection();
    setRecents((current) =>
      [
        row,
        ...(current ?? []).filter(
          (item) =>
            item.nodeId !== row.nodeId ||
            (item.host ?? "github.com") !== (row.host ?? "github.com"),
        ),
      ].slice(0, 20),
    );
    setRepository(row);
    changeScope("repository");
    setRepositoryPickerOpen(false);
  };

  const selectAllRecent = () => {
    clearSelection();
    setRepository(undefined);
    changeScope("all");
    setRepositoryPickerOpen(false);
  };

  const changeScope = (next: IssueScope) => {
    if (next === scope) return;
    clearSelection();
    setScope(next);
    // Sorting by repository only exists across repositories. Carrying it into
    // the one-repository scope left the sort trigger with no matching option
    // and so no label at all.
    if (next !== "all" && sort === "repository") setSort(DEFAULT_ISSUE_SORT);
  };

  // Both scopes end in one sorted list of attributed rows, so the list below
  // renders one shape whichever source filled it.
  const rows = useMemo((): ReadonlyArray<RepositoryIssueRow> => {
    if (scope === "all" && across.kind === "ready") {
      return sortIssueRows(across.result.rows, sort);
    }
    if (scope === "repository" && list.kind === "ready" && repository !== undefined) {
      return sortIssueRows(
        list.rows.map((row) => ({ ...row, owner: repository.owner, name: repository.name })),
        sort,
      );
    }
    return [];
  }, [across, list, repository, scope, sort]);

  // Repository order and grouping only mean something across repositories.
  const sortOptions = ISSUE_SORT_OPTIONS.filter(
    (option) => scope === "all" || option.id !== "repository",
  ).map((option) => ({ value: option.id, label: option.label }));
  const groupRows = grouped && scope === "all";
  const hasRecents = recents !== undefined && recents.length > 0;
  const browsing = scope === "all" || repository !== undefined;
  const repositoryLabel =
    repository !== undefined
      ? `${repository.owner}/${repository.name}`
      : hasRecents
        ? "All repositories"
        : "Choose a repository";
  const chooser = (
    <OctantPopover
      align="start"
      className="github-issue-browser__repository-popup"
      onOpenChange={setRepositoryPickerOpen}
      open={repositoryPickerOpen}
      side="bottom"
      title="Choose a repository"
      trigger={
        <>
          <span className="work-list__repository-words">{repositoryLabel}</span>
          <ChevronDown aria-hidden="true" size={16} />
        </>
      }
      triggerClassName="github-issue-browser__repository work-list__repository-trigger"
      triggerLabel={`Repository: ${repositoryLabel}`}
      triggerVariant="ghost"
    >
      <GitHubRepositoryPicker
        client={pickerClient}
        onSelect={selectRepository}
        {...(repository === undefined ? {} : { selectedNodeId: repository.nodeId })}
        scopeOption={
          hasRecents ? (
            <OctantButton
              aria-pressed={scope === "all"}
              className="octant-popover-option github-issue-browser__all-recent"
              onClick={selectAllRecent}
              size="sm"
              type="button"
              variant="bare"
            >
              <Layers aria-hidden="true" size={16} />
              All repositories
              {scope === "all" ? (
                <Check aria-hidden="true" className="octant-popover-option__check" size={16} />
              ) : null}
            </OctantButton>
          ) : null
        }
      />
    </OctantPopover>
  );

  const listLoading =
    scope === undefined ||
    (scope === "all" && across.kind === "loading") ||
    (scope === "repository" && list.kind === "loading");
  const listReady =
    (scope === "all" && across.kind === "ready") ||
    (scope === "repository" && list.kind === "ready");
  const staleReason =
    scope === "repository" && list.kind === "ready" && list.freshness.status === "stale"
      ? (STALE_REASON_LABELS[list.freshness.staleReason ?? ""] ??
        "the catalogue could not be refreshed.")
      : scope === "all" && across.kind === "ready" && across.result.stale
        ? "at least one repository could not be refreshed."
        : undefined;
  const reload = () => {
    if (scope === "all")
      void loadAcross(recents, across.kind === "ready" ? { previous: across.result } : {});
    else void loadList("refresh");
    if (selected !== undefined && !detailBusy) setDetailEpoch((epoch) => epoch + 1);
  };

  // One callback for every row, so re-rendering the page with the same rows
  // renders none of them again.
  const selectIssue = useCallback((row: RepositoryIssueRow) => {
    ++detailGeneration.current;
    position.current.detail = 0;
    setDetail({ kind: "loading" });
    setSelected({ owner: row.owner, name: row.name, number: row.number });
  }, []);
  const busy = scope === "all" ? completed !== undefined : listBusy !== undefined;
  // A notice already says why the list is empty; "No issues match" under it
  // read as though the search had found nothing.
  const everyRepositoryRefused =
    scope === "all" && across.kind === "ready" && across.result.refused.length > 0;
  // The header's freshness says when the list last refreshed; while a notice
  // says the last refresh failed, "Updated just now" from an earlier read
  // contradicted it.
  const refreshFailed =
    staleReason !== undefined ||
    everyRepositoryRefused ||
    (scope === "all" && across.kind === "unavailable") ||
    (scope === "repository" && (list.kind === "error" || list.kind === "unavailable"));
  useLayoutEffect(() => {
    if (!open) return;
    if (listPane.current !== null) listPane.current.scrollTop = position.current.list;
    if (readingPane.current !== null) readingPane.current.scrollTop = position.current.detail;
  }, [open]);

  useEffect(() => {
    if (!open) setRepositoryPickerOpen(false);
    else if (scope === "repository" && !browsing) setScope(undefined);
    else if (
      scope !== undefined &&
      browsing &&
      !busy &&
      (updatedAt === undefined || Date.now() - updatedAt >= FRESH_MS)
    )
      reload();
  }, [open]);

  if (!open) return null;
  // Several repositories on one ungrouped list would read alike by bare name
  // (a/app, b/app), so the owner is named; a group head already says it.
  const qualifyRepository =
    scope === "all" &&
    !groupRows &&
    new Set(rows.map((row) => `${row.owner}/${row.name}`)).size > 1;
  const renderRows = (list: ReadonlyArray<RepositoryIssueRow>, label: string, qualify: boolean) => (
    <WorkList ariaLabel={label}>
      {list.map((row) => (
        <li key={`${row.owner}/${row.name}#${row.number}`}>
          <IssueRow
            onSelect={selectIssue}
            qualifyRepository={qualify}
            repositoryShown={scope === "all"}
            row={row}
            selected={
              selected !== undefined &&
              selected.owner === row.owner &&
              selected.name === row.name &&
              selected.number === row.number
            }
          />
        </li>
      ))}
    </WorkList>
  );

  const stateChips = (
    <div aria-label="Issue state" className="pr-page__chips" role="group">
      {STATE_FILTERS.map((filter) => (
        <OctantButton
          aria-pressed={stateFilter === filter.value}
          className="pr-page__chip"
          key={filter.value}
          onClick={() => {
            setStateFilter(filter.value);
            if (filter.value !== "closed") setClosedReason(undefined);
          }}
          type="button"
          variant="bare"
        >
          {filter.label}
        </OctantButton>
      ))}
    </div>
  );

  const closedReasonChips =
    stateFilter !== "closed" ? null : (
      <div aria-label="Closed reason" className="pr-page__chips" role="group">
        {CLOSED_REASON_FILTERS.map((filter) => (
          <OctantButton
            aria-pressed={closedReason === filter.value}
            className="pr-page__chip"
            key={filter.label}
            onClick={() => setClosedReason(filter.value)}
            type="button"
            variant="bare"
          >
            {filter.label}
          </OctantButton>
        ))}
      </div>
    );

  const listContent =
    scope !== undefined && !browsing ? (
      // Nothing to list until a repository is chosen; the page says so in
      // one panel rather than opening on the whole catalogue.
      <div className="github-issue-browser__empty">
        <OctantEmpty
          action={
            <OctantButton
              onClick={() => setRepositoryPickerOpen(true)}
              size="sm"
              type="button"
              variant="outline"
            >
              Choose a repository
            </OctantButton>
          }
          detail="Repositories a Code thread has used are listed here together."
          icon={<Folder size={20} />}
          layout="line"
          title="Choose a repository to read its issues"
        />
      </div>
    ) : (
      <div className="github-issue-browser__list-body">
        {listLoading ? <OctantEmpty layout="line" title="Loading issues…" /> : null}

        {scope === "all" && across.kind === "unavailable" ? (
          <UnavailableNotice message={across.message} onRetry={reload} role="alert" />
        ) : null}
        {scope === "repository" && list.kind === "error" ? (
          <UnavailableNotice message={list.message} onRetry={reload} role="alert" />
        ) : null}
        {scope === "repository" && list.kind === "unavailable" ? (
          <UnavailableNotice message={unavailableMessage(list)} onRetry={reload} role="alert" />
        ) : null}

        {listReady ? (
          <>
            {/* A refusal's own notice already says why the results are old:
                "at least one repository could not be refreshed" over "GitHub
                reported a rate limit" said one thing twice. */}
            {staleReason === undefined || everyRepositoryRefused ? null : (
              <UnavailableNotice
                message={staleReason}
                onRetry={reload}
                busy={busy || detailBusy}
                loadedAt={rows.length === 0 ? undefined : updatedAt}
                role="status"
              />
            )}
            {scope === "all" && across.kind === "ready" ? (
              <AcrossNotes
                loadedAt={rows.length === 0 ? undefined : updatedAt}
                onRetry={reload}
                repositoryCount={recents?.length ?? 0}
                result={across.result}
              />
            ) : null}
            {rows.length === 0 && (busy || everyRepositoryRefused) ? null : rows.length === 0 ? (
              search.trim() !== "" || closedReason !== undefined ? (
                // "Match" only where something narrows the list, and then the
                // one no-match line with the way back as a link.
                <OctantEmpty
                  action={
                    <OctantButton
                      onClick={() => {
                        setSearch("");
                        setClosedReason(undefined);
                      }}
                      type="button"
                      variant="link"
                    >
                      {closedReason === undefined ? "Clear search" : "Clear filters"}
                    </OctantButton>
                  }
                  layout="line"
                  title="No issues match."
                />
              ) : (
                // A sentence on what the list holds, as Linear's empty list
                // says: the title alone read as a list that had not loaded.
                <OctantEmpty
                  detail={
                    scope === "repository"
                      ? "Issues opened in this repository are listed here."
                      : "Issues opened in the repositories you work in are listed here."
                  }
                  icon={<Issue size={20} />}
                  layout="line"
                  title={
                    stateFilter === "open"
                      ? "No open issues"
                      : stateFilter === "closed"
                        ? "No closed issues"
                        : "No issues"
                  }
                />
              )
            ) : groupRows ? (
              <div className="work-list__groups">
                {groupIssuesByRepository(rows).map((group) => (
                  <WorkListGroup count={group.rows.length} key={group.title} title={group.title}>
                    {renderRows(group.rows, group.title, false)}
                  </WorkListGroup>
                ))}
              </div>
            ) : (
              renderRows(rows, "GitHub issues", qualifyRepository)
            )}
            {scope === "repository" && list.kind === "ready" && list.hasNextPage ? (
              <OctantButton
                className="github-issue-browser__more"
                disabled={busy}
                onClick={() => void loadMore()}
                size="sm"
                type="button"
                variant="ghost"
              >
                {loadingMore ? "Loading more…" : "Load more issues"}
              </OctantButton>
            ) : null}
            {scope !== "repository" || paginationFailure === undefined ? null : (
              <UnavailableNotice
                message={paginationFailureMessage(paginationFailure)}
                onRetry={() => void loadMore()}
                role="alert"
                title="More issues unavailable"
              />
            )}
          </>
        ) : null}
      </div>
    );

  // With no rows left the reader is cleared, so it never shows an issue the
  // list no longer holds. A narrow page shows the list column then, with its
  // search, tabs and empty state: still following the cleared selection, it
  // hid the list for an empty reader and left the page blank under its header.
  const listEmptied = listReady && rows.length === 0 && !busy;
  const reading = listEmptied ? undefined : selected;
  return (
    <section
      aria-label="GitHub issues"
      className="pr-page github-issue-browser"
      onScrollCapture={({ target }) => {
        if (target === listPane.current) position.current.list = listPane.current.scrollTop;
        if (target === readingPane.current) position.current.detail = readingPane.current.scrollTop;
      }}
      data-detail={reading === undefined ? "none" : "open"}
      data-empty={scope !== undefined && !browsing ? "true" : undefined}
    >
      <div className="pr-page__frame">
        <header className="pr-page__list-head github-issue-browser__bar">
          {reading === undefined ? null : (
            <OctantButton
              aria-label="Back to issues"
              className="github-issue-browser__back"
              onClick={clearSelection}
              size="icon"
              type="button"
              variant="ghost"
            >
              <ArrowLeft aria-hidden="true" size={16} />
            </OctantButton>
          )}
          {/* Back leads the title, as it does on every destination. */}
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
          <h1 className="pr-page__list-title oct-page-title">Issues</h1>
          {chooser}
          <span className="oct-meta github-issue-browser__freshness" role="status">
            {busy && (refreshFailed || updatedAt === undefined) ? (
              "Checking…"
            ) : refreshFailed ? (
              "Last refresh failed"
            ) : updatedAt !== undefined ? (
              <IssueAge at={updatedAt} />
            ) : null}
          </span>
          {browsing ? (
            <OctantTooltip label="Refresh issues">
              <OctantButton
                aria-label="Refresh issues"
                disabled={busy || detailBusy}
                onClick={reload}
                size="icon"
                type="button"
                variant="ghost"
              >
                {busy || detailBusy ? (
                  <OctantSpinner label="Refreshing issues" />
                ) : (
                  <RefreshCw aria-hidden="true" size={16} />
                )}
              </OctantButton>
            </OctantTooltip>
          ) : null}
        </header>
        <div className="pr-page__list" ref={listPane}>
          {browsing ? (
            <>
              <div className="pr-page__list-sub">
                <span className="oct-meta pr-page__list-count">
                  {/* Nothing was read when every repository refused: "0 issues"
                      read as a count. */}
                  {listReady && !(everyRepositoryRefused && rows.length === 0)
                    ? issueCountCopy(rows.length)
                    : ""}
                </span>
                {scope !== "all" || completed === undefined ? null : (
                  <span className="oct-meta" role="status">
                    {completed} of {recents?.length} repositories
                  </span>
                )}
                <div className="pr-page__list-actions">
                  <WorkListSortMenu
                    label="Sort issues"
                    word="Sort"
                    onValueChange={setSort}
                    options={sortOptions}
                    value={sort}
                    {...(scope === "all"
                      ? {
                          grouped,
                          onGroupedChange: (next: boolean) => {
                            setGrouped(next);
                            writeStoredValue(storage, GROUP_STORAGE_KEY, String(next));
                          },
                        }
                      : {})}
                  />
                </div>
              </div>
              <div aria-label="Issue controls" className="surface-toolbar" role="group">
                <label className="surface-toolbar__search code-project-pull-requests__search github-issue-browser__search">
                  <Search aria-hidden="true" size={16} />
                  <span className="sr-only">Search GitHub issues</span>
                  <OctantInput
                    aria-label="Search GitHub issues"
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="Title, # or author"
                    type="search"
                    value={search}
                  />
                </label>
              </div>
              {stateChips}
              {closedReasonChips}
            </>
          ) : null}
          {listContent}
        </div>
        <div className="pr-page__detail">
          <IssueDetailPane
            readingPane={readingPane}
            busy={detailBusy}
            detail={detail}
            listCarriesNotice={refreshFailed}
            listHasRows={listReady && rows.length > 0}
            onRetry={() => setDetailEpoch((epoch) => epoch + 1)}
            {...(props.onStartThread === undefined ? {} : { onStartThread: props.onStartThread })}
            {...(reading === undefined ? {} : { selected: reading })}
          />
        </div>
      </div>
    </section>
  );
}

/**
 * The cross-repository list is a bounded snapshot. Say which repositories
 * refused and which hold more than the page shown, so a missing issue is
 * explained rather than silently absent.
 */
function AcrossNotes(props: {
  readonly result: IssuesAcrossRepositories;
  readonly repositoryCount: number;
  readonly onRetry: () => void;
  readonly loadedAt?: number | undefined;
}) {
  const { result } = props;
  if (result.refused.length === 0 && result.truncated.length === 0) return null;
  // One reason is one notice. A rate limit refuses every repository at once,
  // and drew a red card per repository above the list.
  const reasons = new Map<string, Array<string>>();
  for (const refusal of result.refused) {
    const names = reasons.get(refusal.message) ?? [];
    names.push(`${refusal.owner}/${refusal.name}`);
    reasons.set(refusal.message, names);
  }
  return (
    <div className="github-issue-browser__across-notes">
      {[...reasons].map(([message, names]) => (
        <UnavailableNotice
          key={message}
          message={
            names.length === props.repositoryCount && names.length > 1
              ? message
              : `${names.join(", ")}: ${message}`
          }
          loadedAt={props.loadedAt}
          onRetry={props.onRetry}
          role="alert"
        />
      ))}
      {result.truncated.length === 0 ? null : (
        <p className="github-issue-browser__note" role="status">
          Showing the newest {ACROSS_PAGE_SIZE} from {result.truncated.join(", ")}. Choose one
          repository to page through the rest.
        </p>
      )}
    </div>
  );
}

function issueStateWords(issue: Pick<GithubIssueRow, "state" | "stateReason">): string {
  if (issue.state === "open") return "Open";
  return issue.stateReason === undefined ? "Closed" : CLOSED_REASON_WORDS[issue.stateReason];
}

function IssueAge({ at }: { readonly at: number }) {
  const now = useMinuteTick();
  return (
    <time title={absoluteTimeFormatter.format(at)}>
      Updated {relativeTimeLabel(new Date(at).toISOString(), now.getTime())}
    </time>
  );
}

const IssueRow = memo(function IssueRow(props: {
  readonly row: RepositoryIssueRow;
  readonly selected: boolean;
  readonly repositoryShown: boolean;
  readonly qualifyRepository: boolean;
  readonly onSelect: (row: RepositoryIssueRow) => void;
}) {
  const { row } = props;
  return (
    <WorkListRow
      author={row.author}
      id={`${row.owner}/${row.name}#${row.number}`}
      number={row.number}
      onSelect={() => props.onSelect(row)}
      {...(props.repositoryShown
        ? { repository: props.qualifyRepository ? `${row.owner}/${row.name}` : row.name }
        : {})}
      selected={props.selected}
      selection="current"
      state={issueStateGlyph(row)}
      title={row.title}
      updatedAt={row.updatedAt}
    />
  );
});

function issueStateGlyph(issue: Pick<GithubIssueRow, "state" | "stateReason">): WorkListState {
  const label = issueStateWords(issue);
  if (issue.state === "open") return { label, tone: "open", Icon: CircleDot };
  // A check reads as done. Work that was declined or filed twice was not, so it
  // takes a different shape, not only different words.
  const notDone = issue.stateReason === "not-planned" || issue.stateReason === "duplicate";
  // The row colours its glyph by tone: done work takes the purple its pill
  // shows, declined work stays grey, and only an unexplained close is red.
  return {
    label,
    tone:
      issue.stateReason === "completed"
        ? "merged"
        : issue.stateReason === "not-planned"
          ? "draft"
          : "closed",
    Icon: notDone ? CircleSlash : CircleCheck,
    ...(issue.stateReason === "completed" || issue.stateReason === "not-planned"
      ? { forgeState: issue.stateReason }
      : {}),
  };
}

function groupIssuesByRepository(rows: ReadonlyArray<RepositoryIssueRow>): ReadonlyArray<{
  readonly title: string;
  readonly rows: ReadonlyArray<RepositoryIssueRow>;
}> {
  const groups: Array<{ title: string; rows: RepositoryIssueRow[] }> = [];
  for (const row of rows) {
    const title = `${row.owner}/${row.name}`;
    const existing = groups.find((group) => group.title === title);
    if (existing === undefined) groups.push({ title, rows: [row] });
    else existing.rows.push(row);
  }
  return groups;
}

function issueCountCopy(count: number): string {
  return count === 1 ? "1 issue" : `${String(count)} issues`;
}

function IssueDetailPane(props: {
  readonly busy: boolean;
  readonly readingPane: React.RefObject<HTMLDivElement | null>;
  readonly detail: IssueDetailState;
  /** The list already says the last refresh failed, with its own Retry. */
  readonly listCarriesNotice: boolean;
  /**
   * "Select an issue" is said only beside rows to select: beside an empty
   * list it was a second empty state, at another height, about nothing.
   */
  readonly listHasRows: boolean;
  readonly selected?: SelectedIssue;
  readonly onRetry: () => void;
  readonly onStartThread?: (issue: RepositoryIssueRow) => void;
}) {
  const { detail, selected } = props;
  if (selected === undefined || detail.kind === "idle") {
    return props.listHasRows ? (
      <OctantEmpty icon={<Issue size={20} />} layout="line" title="Select an issue to read it" />
    ) : null;
  }
  if (detail.kind === "loading") {
    return <OctantEmpty layout="line" title="Loading issue…" />;
  }
  if (detail.kind === "error") {
    return (
      <UnavailableNotice
        message={detail.message}
        onRetry={props.onRetry}
        role="alert"
        title="Issue unavailable"
      />
    );
  }
  if (detail.kind === "unavailable") {
    return (
      <UnavailableNotice
        message={unavailableMessage(detail)}
        onRetry={props.onRetry}
        role="alert"
        title="Issue unavailable"
      />
    );
  }

  const { issue, freshness } = detail;
  const startThread = props.onStartThread;
  const { Icon, label, tone, forgeState = tone } = issueStateGlyph(issue);
  return (
    <article
      aria-label={`Issue #${issue.number}`}
      className="pr-detail github-issue-browser__detail"
      data-layout="issues"
    >
      {/* One failure is said once: while the list carries the notice and its
          Retry, the reader does not repeat it. */}
      {freshness.status === "stale" && !props.listCarriesNotice ? (
        <UnavailableNotice
          message={`Results may be stale — ${STALE_REASON_LABELS[freshness.staleReason ?? ""] ?? "the catalogue could not be refreshed."}`}
          onRetry={props.onRetry}
          busy={props.busy}
          role="status"
        />
      ) : null}
      <div className="pr-detail__body" data-tab="summary" ref={props.readingPane}>
        <header className="pr-detail__head">
          <div className="pr-detail__kicker">
            <span className="pr-state-pill" data-forge-state={forgeState}>
              <Icon aria-hidden="true" size={16} />
              {label}
            </span>
            <span className="oct-meta">
              {/* The number keeps the meta ink, as in the list: the state
                  chip before it already says the state. */}
              {`${selected.owner}/${selected.name} · #${String(issue.number)}`}
            </span>
            {startThread === undefined ? null : (
              <OctantButton
                aria-label="Start a Code thread"
                className="github-issue-browser__start"
                onClick={() =>
                  startThread({
                    owner: selected.owner,
                    name: selected.name,
                    number: issue.number,
                    title: issue.title,
                    state: issue.state,
                    ...(issue.stateReason === undefined ? {} : { stateReason: issue.stateReason }),
                    author: issue.author,
                    updatedAt: issue.updatedAt,
                    url: issue.url,
                  })
                }
                size="sm"
                type="button"
                variant="ghost"
              >
                <SquarePen aria-hidden="true" size={16} />
                Start a thread
              </OctantButton>
            )}
          </div>
          <h1 className="oct-page-title pr-detail__title">{issue.title}</h1>
          <div className="github-issue-browser__byline">
            <p className="pr-detail__meta">
              <span title={`Opened ${absoluteTimeFormatter.format(new Date(issue.createdAt))}`}>
                {issue.author}
              </span>
              <span title={absoluteTimeFormatter.format(new Date(issue.updatedAt))}>
                Updated {relativeTimeLabel(issue.updatedAt)}
              </span>
              <span>
                <a href={issue.url} rel="noreferrer" target="_blank">
                  Open on GitHub
                </a>
              </span>
            </p>
            {issue.labels.length === 0 ? null : (
              <ul aria-label="Labels" className="github-issue-browser__labels">
                {issue.labels.map((label) => (
                  <li key={label}>
                    <OctantBadge variant="secondary">{label}</OctantBadge>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </header>

        <div className="pr-detail__content">
          {issue.body === "" ? (
            <p className="pr-detail__quiet" role="status">
              No description.
            </p>
          ) : (
            <Markdown body={issue.body} className="pr-detail__prose" skipHtml />
          )}
          {issue.bodyTruncated ? (
            <p className="pr-detail__quiet" role="status">
              Body truncated.
            </p>
          ) : null}
          <section aria-label="Comments" className="github-issue-browser__comments-section">
            <h2 className="oct-nav-group">
              Comments <span className="oct-meta">{issue.comments.length}</span>
            </h2>
            {issue.comments.length === 0 ? (
              <p className="pr-detail__quiet" role="status">
                No comments.
              </p>
            ) : (
              <ol className="pr-detail__timeline">
                {issue.comments.map((comment, index) => (
                  <li key={`${comment.author}-${comment.createdAt}-${index}`}>
                    <p className="pr-detail__who">
                      <strong>{comment.author}</strong>
                      <span
                        className="oct-meta"
                        title={absoluteTimeFormatter.format(new Date(comment.createdAt))}
                      >
                        {relativeTimeLabel(comment.createdAt)}
                      </span>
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

function UnavailableNotice(props: {
  readonly busy?: boolean;
  readonly message: string;
  readonly onRetry: () => void;
  readonly role: "alert" | "status";
  /** A failure's heading; the Linear page draws the same notice. */
  readonly title?: string;
  /** When the rows still listed under the notice were read. */
  readonly loadedAt?: number | undefined;
}) {
  return (
    <IssueListNotice
      busy={props.busy}
      loadedAt={props.loadedAt}
      message={props.message}
      onRetry={props.onRetry}
      role={props.role}
      title={props.title ?? (props.role === "status" ? "Issues may be out of date" : undefined)}
    />
  );
}

function unavailableState(
  response: GithubCatalogueUnavailable,
): Extract<IssueListState, { readonly kind: "unavailable" }> {
  return {
    kind: "unavailable",
    reason: response.reason,
    ...(response.remediation === undefined ? {} : { remediation: response.remediation }),
    ...(response.retryAfterSeconds === undefined
      ? {}
      : { retryAfterSeconds: response.retryAfterSeconds }),
  };
}

function unavailableMessage(state: {
  readonly reason: GithubCatalogueUnavailable["reason"];
  readonly remediation?: string;
  readonly retryAfterSeconds?: number;
}): string {
  const base =
    state.remediation === undefined
      ? UNAVAILABLE_FALLBACKS[state.reason]
      : describeGithubRemediation(state.remediation);
  if (state.retryAfterSeconds === undefined)
    return state.reason === "rate-limited" && state.remediation === undefined
      ? `${base} Try again later.`
      : base;
  return `${base} ${retryAfterWords(state.retryAfterSeconds)}`;
}

function paginationFailureMessage(failure: PaginationFailure): string {
  const detail = failure.kind === "unavailable" ? unavailableMessage(failure) : failure.message;
  return `Could not load more issues. ${detail}`;
}
