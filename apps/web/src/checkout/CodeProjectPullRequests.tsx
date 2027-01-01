import { OctantCollapsible } from "../ui/base/OctantCollapsible";
import { ToolUnavailable, toolCannotOpen } from "../shell/ToolUnavailable";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import type {
  CodeProjectPullRequestBackgroundRefreshState,
  CodeProjectPullRequestConnection,
  CodeProjectPullRequestDetailView,
  CodeProjectPullRequestForge,
  CodeProjectPullRequestFreshness,
  CodeProjectPullRequestQuery,
  CodeProjectPullRequestRefreshCommand,
  CodeProjectPullRequestRow,
  CodeProjectPullRequestView,
  ProjectId,
  PullRequestStackPlace,
} from "@octant/contracts";
import type { GitlabConnectionSnapshot } from "@octant/contracts/gitlab-connection";
import {
  derivePullRequestStacks,
  keepStacksTogether,
  pullRequestStackPlaces,
} from "@octant/domain/pull-request-stack-policy";
import {
  Check,
  Copy,
  GitPullRequest,
  Eye,
  GitPullRequestDraft,
  Layers,
  Link,
  Filter,
  Ellipsis,
  Pin,
  Search,
  X,
  type IconComponent,
} from "../ui/icons";
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import "./pull-request-page.css";
import { SavedPullRequestViewsMenu } from "./SavedPullRequestViewsMenu";
import {
  readSavedPullRequestViews,
  sameViewName,
  writeSavedPullRequestViews,
  type DesktopPullRequestView,
} from "./savedPullRequestViews";
import { pullRequestRowStateMark } from "./pullRequestState";
import { stackJoin, stackPlaceSentence, stackPlaceWords } from "./stackPlace";
import {
  defaultBoardStorage,
  readStoredValue,
  writeStoredValue,
} from "../threadBoard/threadBoardState";
import { refusedAsInvalid } from "../lib/sendWithNewField";
import { documentIsVisible, scheduleVisibleInterval } from "../polling/documentVisibility";
import { RowWatchHandoff } from "./PullRequestHandoff";
import { BulkBabysitDialog } from "./BulkBabysitDialog";
import { pullRequestControlsLoadMessage } from "./ProjectPullRequestSupport";
import { OverviewBabysitDialog, type BabysitClient } from "./PullRequestBabysitDialog";
import { OctantButton, OctantIconButton, octantButtonClassName } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import {
  OctantMenuCheckboxItem,
  OctantMenuGroup,
  OctantMenuGroupLabel,
  OctantMenuItem,
  OctantMenuPopup,
  OctantMenuPortal,
  OctantMenuPositioner,
  OctantMenuRadioGroup,
  OctantMenuRadioItem,
  OctantMenuRoot,
  OctantMenuSeparator,
} from "../ui/base/OctantMenu";
import {
  WorkList,
  WorkListMenuTrigger,
  WorkListRepositoryMenu,
  WorkListRow,
  WorkListSortMenu,
  type WorkListState,
} from "../surface/WorkList";
import { PageSection } from "../surface/PageSection";
import {
  SurfaceHead,
  SurfaceHeader,
  SurfaceTools,
  SurfaceToolsFrame,
} from "../surface/SurfaceHeader";
import { DiffStat } from "../ui/DiffStat";
import { relativeTimeLabel, absoluteTimeFormatter } from "../lib/relativeTime";
import { useDockBarControls, useDockBarPlacement } from "../shell/dockBarControls";
import { pageGround } from "../theme/pageGround";
import { OctantAlert } from "../ui/base/OctantAlert";
import {
  PullRequestContextMenu,
  PullRequestMoreMenu,
  usePullRequestActions,
} from "./PullRequestActionsMenu";
import {
  PullRequestCheckStatusIcon,
  PullRequestChecksPopover,
  describePullRequestChecks,
} from "./PullRequestChecksPopover";
import {
  mayReadListedProjects,
  projectFreshnessFor,
  pullRequestListReadDue,
} from "./pullRequestListAge";
import {
  NO_PULL_REQUEST_FILTERS,
  PULL_REQUEST_CHECKS_OPTIONS,
  PULL_REQUEST_INVOLVEMENT_OPTIONS,
  PULL_REQUEST_REVIEW_OPTIONS,
  PULL_REQUEST_SORT_OPTIONS,
  PULL_REQUEST_STATE_OPTIONS,
  activeFilterCount,
  activeFilterNames,
  babysitProgress,
  blockingFact,
  departedPullRequestRow,
  filterByRepositories,
  filterPullRequests,
  groupPullRequestsByCategory,
  groupPullRequestsByRepository,
  mergeabilityCopy,
  pullRequestAttention,
  pullRequestChecksChip,
  pullRequestLabel,
  pullRequestReference,
  pullRequestReviewFact,
  pullRequestStatusParts,
  repositoryOptions,
  reviewCopy,
  sortPullRequests,
  type PullRequestChecksFilter,
  type PullRequestFilters,
  type PullRequestInvolvementFilter,
  type PullRequestOwnReading,
  type PullRequestReviewFilter,
  type PullRequestSort,
  type PullRequestStateFilter,
} from "./pullRequestListView";

export { mergeabilityCopy, reviewCopy };

const LIST_PAGE = 50;
const SORT_STORAGE_KEY = "octant.thread.checkout.pull-requests.sort";
const GROUP_STORAGE_KEY = "octant.thread.checkout.pull-requests.group-by-repository";
const STATE_STORAGE_KEY = "octant.thread.checkout.pull-requests.filter-state";
const REPOSITORIES_STORAGE_KEY = "octant.thread.checkout.pull-requests.repositories";
const PINNED_STORAGE_KEY = "octant.thread.checkout.pull-requests.pinned";

function parseRepositories(value: string): ReadonlyArray<string> {
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) && parsed.every((entry) => typeof entry === "string")
      ? parsed
      : [];
  } catch {
    return [];
  }
}

function oneOf<T extends string>(options: ReadonlyArray<{ readonly value: T }>) {
  return (value: string): T | undefined => options.find((option) => option.value === value)?.value;
}

interface ProjectSetting {
  readonly enabledFor: (projectId: ProjectId) => boolean;
  readonly setEnabled: (projectId: ProjectId, enabled: boolean) => Promise<boolean>;
}

/** The agent permissions that sit beside Agents may merge in a Project's menu. */
interface AgentForgeChoices {
  readonly comments: ProjectSetting;
  readonly defaultBranchPush: ProjectSetting;
  /** Agents force-push their own branch without asking each time; off by default. */
  readonly ownBranchReplace: ProjectSetting;
  /** Octant moves the issues linked to the Project's threads; off by default. */
  readonly keepLinkedIssuesCurrent?: ProjectSetting;
  /** Agents below Full access create and update issues without asking. */
  readonly agentsMayUpdateIssues?: ProjectSetting;
}

/** Whether this window may still start the Pull requests page's own first fetch. */
export interface FirstVisitFetch {
  /** True for the first caller only. */
  readonly claim: () => boolean;
}

export function createFirstVisitFetch(): FirstVisitFetch {
  let claimed = false;
  return {
    claim: () => {
      if (claimed) return false;
      claimed = true;
      return true;
    },
  };
}

// This module lives as long as the window's renderer, so it is the window
// session: closing the page or switching modes cannot start a second fetch.
const windowFirstVisitFetch = createFirstVisitFetch();

export interface CodeProjectPullRequestsProps {
  readonly babysitClient?: BabysitClient;
  /** Starts a checkout thread for a request no thread is linked to, from Babysit. */
  readonly onStartThread?: (row: CodeProjectPullRequestRow) => void;
  /** Leads the page to the Projects that have no remote to list requests from. */
  readonly onOpenProjects?: () => void;
  /** Opens Add Project, for a page with no checkout Project to list. */
  readonly onAddProject?: () => void;
  readonly load: (query: CodeProjectPullRequestQuery) => Promise<CodeProjectPullRequestView>;
  readonly refresh: (
    command: CodeProjectPullRequestRefreshCommand,
  ) => Promise<CodeProjectPullRequestView>;
  readonly isNarrow?: boolean;
  readonly selectedRowKey?: string;
  readonly onSelectRow?: (row: CodeProjectPullRequestRow) => void;
  /**
   * The dock lists one thread's Project under the dock's own head; the page
   * keeps its Surface shell, sorting, grouping, and the Project's settings.
   */
  readonly presentation?: "page" | "dock";
  /**
   * Show only this Project's connection and rows. The dock scopes the list to
   * the Project the active thread belongs to, so it never reports another
   * Project's refresh as this one's.
   */
  readonly projectId?: ProjectId;
  /**
   * Present when the shell can toggle the opt-in background refresh for a
   * Project. The server owns the setting; this only issues the command.
   */
  readonly backgroundRefresh?: ProjectSetting;
  /**
   * Present on a local window, which alone may let a Project's agents merge
   * without asking each time. The server owns the setting and refuses a paired
   * device.
   */
  readonly agentMerge?: ProjectSetting;
  /**
   * Present with `agentMerge`, under the same rule: whether agents below Full
   * access may comment without asking for each post, whether an ordinary push
   * may reach the default branch, and whether agents may replace their own
   * branch. The server owns them all and refuses a paired device.
   */
  readonly agentForgeChoices?: AgentForgeChoices;
  /**
   * The page's reading pane. Given, a row opens its pull request beside the
   * list instead of in the dock; the page keeps the choice itself. The pane
   * hands back what it reads, so the row beside it never says otherwise.
   */
  readonly renderDetail?: (
    row: CodeProjectPullRequestRow,
    onRead: (read: CodeProjectPullRequestDetailView) => void,
  ) => ReactNode;
  /**
   * The signed-in GitHub login, which the Involvement choices need. The shell
   * gives it only while GitHub is connected and the pull-request read is
   * allowed, so the page's own first fetch waits for it too.
   */
  readonly viewerLogin?: string;
  readonly projectLogins?: ReadonlyMap<string, string>;
  /** Injectable for tests; defaults to one for the whole window session. */
  readonly firstVisitFetch?: FirstVisitFetch;
  /**
   * Forges besides GitHub this window can show, sent with every read and
   * refresh. Only a window on this computer passes it: its host is the same
   * build, and an older host refuses a read that names a field it lacks. The
   * page shows GitLab only when the view says the host included it.
   */
  readonly forges?: ReadonlyArray<CodeProjectPullRequestForge>;
  /**
   * Opening the page, and coming back to the window with it open, has the host
   * read the Projects whose last read is old. Given with `forges`, for the same
   * reason; any other window asks on its first visit and on Refresh.
   */
  readonly readsWhenOpened?: boolean;
  /**
   * The GitLab connection's reading (Settings › Integrations), for the sign-in
   * line of a GitLab address that holds no sign-in. Read once per visit, never
   * on the list's poll.
   */
  readonly readGitlabConnection?: () => Promise<GitlabConnectionSnapshot>;
  /** Injectable for tests; defaults to `window.localStorage` when available. */
  readonly storage?: Pick<Storage, "getItem" | "setItem">;
}

/** The Projects an empty page names before it counts the rest. */
const NAMED_PROJECTS = 4;

type WorkspaceState =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly view: CodeProjectPullRequestView }
  | { readonly status: "refreshing"; readonly view: CodeProjectPullRequestView }
  | {
      readonly status: "error";
      readonly message: string;
      readonly view?: CodeProjectPullRequestView;
    };

export function CodeProjectPullRequests(props: CodeProjectPullRequestsProps) {
  const [workspace, setWorkspace] = useState<WorkspaceState>({ status: "loading" });
  const [bulkRows, setBulkRows] = useState<ReadonlyArray<CodeProjectPullRequestRow>>();
  const [watchKey, setWatchKey] = useState<string>();
  const [search, setSearch] = useState("");
  const storage = props.storage ?? defaultBoardStorage();
  const [sort, setSort] = useState<PullRequestSort>(
    () => readStoredValue(storage, SORT_STORAGE_KEY, oneOf(PULL_REQUEST_SORT_OPTIONS)) ?? "updated",
  );
  const [grouped, setGrouped] = useState<boolean>(
    () => readStoredValue(storage, GROUP_STORAGE_KEY, (value) => value) === "true",
  );
  // Only the status choice and the repositories are remembered. Involvement,
  // review and checks narrow the list to something quite specific; kept across
  // sessions they hid every row behind chips that counted the unfiltered list.
  const [filters, setFilters] = useState<PullRequestFilters>(() => ({
    ...NO_PULL_REQUEST_FILTERS,
    state: readStoredValue(storage, STATE_STORAGE_KEY, oneOf(PULL_REQUEST_STATE_OPTIONS)) ?? "any",
  }));
  const [repositories, setRepositories] = useState<ReadonlyArray<string>>(() =>
    parseRepositories(readStoredValue(storage, REPOSITORIES_STORAGE_KEY, (value) => value) ?? ""),
  );
  const [savedViews, setSavedViews] = useState<ReadonlyArray<DesktopPullRequestView>>(() =>
    readSavedPullRequestViews(storage),
  );
  const [pinnedKeysList, setPinnedKeysList] = useState<ReadonlyArray<string>>(() =>
    parseRepositories(readStoredValue(storage, PINNED_STORAGE_KEY, (value) => value) ?? ""),
  );
  const pinnedKeys = useMemo(() => new Set(pinnedKeysList), [pinnedKeysList]);
  const togglePin = useCallback(
    (rowKey: string) => {
      setPinnedKeysList((current) => {
        const next = current.includes(rowKey)
          ? current.filter((key) => key !== rowKey)
          : [rowKey, ...current];
        writeStoredValue(storage, PINNED_STORAGE_KEY, JSON.stringify(next));
        return next;
      });
    },
    [storage],
  );
  const [shown, setShown] = useState(LIST_PAGE);
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const foldGroup = (id: string, open: boolean) =>
    setFolded(
      (current) => new Set(open ? [...current].filter((key) => key !== id) : [...current, id]),
    );
  const [pickedKey, setPickedKey] = useState(props.selectedRowKey);
  const { selectedRowKey: externalKey } = props;
  useEffect(() => {
    setPickedKey(externalKey);
  }, [externalKey]);
  const searchInput = useRef<HTMLInputElement>(null);
  const loadRef = useRef(props.load);
  const forgesRef = useRef(props.forges);
  useEffect(() => {
    loadRef.current = props.load;
    forgesRef.current = props.forges;
  });

  const listRevision = useRef(0);
  const refreshing = useRef(false);
  const reloadCached = useCallback(async () => {
    if (refreshing.current) return;
    const revision = ++listRevision.current;
    try {
      const forges = forgesRef.current;
      const view = await loadRef.current(
        forges === undefined ? { version: 1 } : { version: 1, forges },
      );
      if (listRevision.current === revision) setWorkspace({ status: "ready", view });
    } catch (error) {
      if (listRevision.current === revision)
        setWorkspace((previous) =>
          previous.status === "loading"
            ? {
                status: "error",
                message:
                  pullRequestControlsLoadMessage(error) ??
                  "The pull-request list could not be read.",
              }
            : previous,
        );
    }
  }, []);
  useEffect(() => {
    void reloadCached();
    return () => {
      listRevision.current++;
    };
  }, [reloadCached]);
  const canReadWatches = props.babysitClient?.queryProjectPullRequestSwitches !== undefined;
  const askedSinceOpened = useRef(false);
  // A host older than this window does not know that a list was opened and
  // refuses the read. The rule it came with, the first visit's, stands there.
  const [openingRefused, setOpeningRefused] = useState(false);
  useEffect(() => {
    if (!canReadWatches) return;
    return scheduleVisibleInterval(() => void reloadCached(), 20_000, {
      // Coming back to the window opens the page anew.
      onHidden: () => {
        askedSinceOpened.current = false;
      },
    });
  }, [canReadWatches, reloadCached]);

  async function runRefresh(command: CodeProjectPullRequestRefreshCommand): Promise<void> {
    if (refreshing.current) return;
    refreshing.current = true;
    const revision = ++listRevision.current;
    setWorkspace((previous) => {
      const view =
        previous.status === "ready" || previous.status === "refreshing"
          ? previous.view
          : previous.status === "error"
            ? previous.view
            : undefined;
      return view === undefined ? { status: "loading" } : { status: "refreshing", view };
    });
    try {
      const view = await props.refresh(
        props.forges === undefined ? command : { ...command, forges: props.forges },
      );
      if (listRevision.current !== revision) return;
      setWorkspace({ status: "ready", view });
    } catch (error) {
      if (listRevision.current !== revision) return;
      if (command.kind === "refresh-all" && command.occasion && refusedAsInvalid(error)) {
        setOpeningRefused(true);
        setWorkspace((previous) =>
          previous.status === "refreshing" ? { status: "ready", view: previous.view } : previous,
        );
        return;
      }
      setWorkspace((previous) => ({
        status: "error",
        message:
          pullRequestControlsLoadMessage(error) ?? "The pull-request list could not be refreshed.",
        ...(previous.status === "ready" || previous.status === "refreshing"
          ? { view: previous.view }
          : previous.status === "error" && previous.view !== undefined
            ? { view: previous.view }
            : {}),
      }));
    } finally {
      refreshing.current = false;
    }
  }

  function chooseSort(next: PullRequestSort): void {
    setSort(next);
    writeStoredValue(storage, SORT_STORAGE_KEY, next);
  }

  function chooseGrouped(next: boolean): void {
    setGrouped(next);
    writeStoredValue(storage, GROUP_STORAGE_KEY, String(next));
  }

  function chooseFilters(next: PullRequestFilters): void {
    setFilters(next);
    writeStoredValue(storage, STATE_STORAGE_KEY, next.state);
  }

  function chooseRepositories(next: ReadonlyArray<string>): void {
    setRepositories(next);
    writeStoredValue(storage, REPOSITORIES_STORAGE_KEY, JSON.stringify(next));
  }

  function changeSavedViews(next: ReadonlyArray<DesktopPullRequestView>): void {
    setSavedViews(next);
    writeSavedPullRequestViews(storage, next);
  }

  function saveCurrentView(name: string): void {
    const saved: DesktopPullRequestView = {
      id: globalThis.crypto.randomUUID(),
      name,
      filters,
      repositories,
      grouped,
      sort,
    };
    changeSavedViews([...savedViews.filter((entry) => !sameViewName(entry.name, name)), saved]);
  }

  // An explicitly saved view restores Involvement, Review and Checks, which a
  // visit alone does not keep: the person chose it, and the Filter marker and
  // Clear filters still say the list is narrowed.
  function openSavedView(saved: DesktopPullRequestView): void {
    chooseFilters(saved.filters);
    chooseRepositories(saved.repositories);
    chooseGrouped(saved.grouped);
    chooseSort(saved.sort);
  }

  const view =
    workspace.status === "ready" || workspace.status === "refreshing"
      ? workspace.view
      : workspace.status === "error"
        ? workspace.view
        : undefined;
  // Read from every row of the snapshot, so a filter that hides a layer leaves
  // the others' places as they are. Kept with the view, so a row's place is the
  // same object until the rows change.
  const stacks = useMemo(() => derivePullRequestStacks(view?.rows ?? []), [view]);
  const stackPlaces = useMemo(() => pullRequestStackPlaces(stacks), [stacks]);
  const dock = props.presentation === "dock";
  const projectId = props.projectId;
  const busy = workspace.status === "loading" || workspace.status === "refreshing";
  const scopedProjects =
    view === undefined
      ? []
      : projectId === undefined
        ? view.projects
        : view.projects.filter((project) => String(project.projectId) === String(projectId));
  // The dock speaks about one Project, so its freshness is that Project's, not
  // the newest refresh anywhere in the snapshot.
  const scopedFreshness =
    view === undefined || projectId === undefined
      ? view?.freshness
      : projectFreshnessFor(view, projectId);
  const pastedLink = pullRequestLink(search);
  const normalizedSearch = pastedLink === undefined ? search.trim().toLocaleLowerCase() : "";
  const listedRows =
    view?.rows.filter(
      (row) => projectId === undefined || String(row.projectId) === String(projectId),
    ) ?? [];
  // The pull request open beside the list keeps its row until another is
  // opened: one found merged neither shuts its page nor leaves without a word.
  const [lastPicked, setLastPicked] = useState<CodeProjectPullRequestRow>();
  const [ownReading, setOwnReading] = useState<PullRequestOwnReading>();
  const pickedRow =
    props.renderDetail === undefined || pickedKey === undefined
      ? undefined
      : listedRows.find((row) => projectPullRequestKey(row) === pickedKey);
  useEffect(() => {
    if (pickedRow !== undefined) setLastPicked(pickedRow);
  }, [pickedRow]);
  const departedRow = useMemo(
    () =>
      view === undefined ||
      pickedRow !== undefined ||
      lastPicked === undefined ||
      projectPullRequestKey(lastPicked) !== pickedKey
        ? undefined
        : departedPullRequestRow(
            lastPicked,
            projectFreshnessFor(view, lastPicked.projectId),
            ownReading?.key === pickedKey ? ownReading : undefined,
          ),
    [lastPicked, ownReading, pickedKey, pickedRow, view],
  );
  const scopedRows =
    departedRow !== undefined &&
    scopedProjects.some(
      (project) =>
        project.kind === "connected" && String(project.projectId) === String(departedRow.projectId),
    )
      ? [...listedRows, departedRow]
      : listedRows;
  // It is there to be read on, and is no part of any number.
  const counted = (rows: ReadonlyArray<CodeProjectPullRequestRow>) =>
    departedRow === undefined || departedRow.state === "open"
      ? rows
      : rows.filter((row) => row !== departedRow);
  // The dock lists one Project's rows in the page's default order; sorting,
  // grouping and filtering are the page's. So the dock counts no filter either:
  // counting the page's saved ones, an empty dock said nothing matched "these
  // filters" and offered to clear them, which could show no row and erased the
  // page's choices.
  const filterCount = dock ? 0 : activeFilterCount(filters) + (repositories.length === 0 ? 0 : 1);
  const matchingSearch = scopedRows
    .filter((row) => pullRequestMatches(row, normalizedSearch))
    .filter((row) => pastedLink === undefined || isLinkedRow(row, pastedLink));
  // A chip and the menu count what the list would hold under every other
  // choice, so a number beside a choice is never one the list then contradicts.
  const searched = dock ? matchingSearch : filterByRepositories(matchingSearch, repositories);
  const visibleRows = keepStacksTogether(
    sortPullRequests(
      filterPullRequests(
        searched,
        dock ? NO_PULL_REQUEST_FILTERS : filters,
        props.viewerLogin,
        props.projectLogins,
      ),
      dock ? "updated" : sort,
    ),
    stacks,
  );
  // Whether the control is there never depends on a chip or a filter, so
  // choosing one cannot make it appear or go.
  const repositoriesSpanned = repositoryOptions(scopedRows).length;
  const repositoryChoices = repositoryOptions(
    counted(filterPullRequests(matchingSearch, filters, props.viewerLogin, props.projectLogins)),
    repositories,
  );
  const watchRow =
    watchKey === undefined
      ? undefined
      : scopedRows.find((row) => projectPullRequestKey(row) === watchKey);
  const babysitClient = props.babysitClient;
  const watchAction =
    babysitClient?.queryProjectPullRequestSwitches && babysitClient.setProjectPullRequestAutoFix
      ? (row: CodeProjectPullRequestRow) => (
          <>
            <RowWatchHandoff row={row} client={babysitClient} onUpdated={reloadCached} />
            <OctantIconButton
              type="button"
              className="pr-page__row-watch"
              data-watching={row.babysit && !row.babysit.stoppedAt ? "true" : undefined}
              variant={row.babysit && !row.babysit.stoppedAt ? "secondary" : "ghost"}
              label={`Babysit ${pullRequestRef(row)}`}
              onClick={() => setWatchKey(projectPullRequestKey(row))}
            >
              <Eye aria-hidden="true" size={16} />
            </OctantIconButton>
          </>
        )
      : undefined;
  const babysitRows = visibleRows.filter((row) => row.state !== "closed" && row.state !== "merged");
  const selectedKey = props.renderDetail === undefined ? props.selectedRowKey : pickedKey;
  const selectedRow =
    selectedKey === undefined
      ? undefined
      : scopedRows.find((row) => projectPullRequestKey(row) === selectedKey);
  function selectRow(row: CodeProjectPullRequestRow): void {
    if (props.renderDetail === undefined) props.onSelectRow?.(row);
    else setPickedKey(projectPullRequestKey(row));
  }
  function noteOwnReading(read: CodeProjectPullRequestDetailView): void {
    const readAt = read.freshness.lastSuccessfulRefreshAt;
    if (read.detail.state !== "observed" || read.freshness.status !== "fresh") return;
    if (readAt === undefined) return;
    const { pullRequestState } = read.detail;
    const state = pullRequestState === "draft" ? "open" : pullRequestState;
    setOwnReading({ key: projectPullRequestKey(read.query), readAt, state });
    // The host took its rows out of the list with that reading.
    if (state !== "open") void reloadCached();
  }
  const freshnessStatus = scopedFreshness?.status ?? "loading";
  const hasProjects = scopedProjects.length > 0;
  // With no Project on GitHub there is nothing to refresh or search; saying
  // "Refresh to load" beside "No GitHub origin" contradicted itself.
  const onGitHub = scopedProjects.some((project) => project.kind === "connected");
  const ready = view !== undefined && hasProjects && onGitHub;
  const noRemote = view !== undefined && hasProjects && !onGitHub;
  const connectedProjects = scopedProjects.filter(
    (project): project is Extract<CodeProjectPullRequestConnection, { kind: "connected" }> =>
      project.kind === "connected",
  );
  // The host names GitLab in the view only when it read GitLab for this window.
  const gitlabShown = view?.query.forges?.includes("gitlab") === true;
  const githubConnected = connectedProjects.filter((project) => project.forge === undefined);
  // A saved Project login identifies rows even when the default viewer is
  // unavailable. It does not establish permission for a first-visit refresh.
  const hasViewerLogin =
    Boolean(props.viewerLogin) ||
    githubConnected.some((project) => props.projectLogins?.has(String(project.projectId)));
  // A GitLab address that holds no sign-in gets its own sign-in group, not
  // the "not on GitHub" note.
  const signedOutGitlab = new Map<string, Array<CodeProjectPullRequestConnection>>();
  for (const project of scopedProjects) {
    if (project.kind !== "unconnected" || project.signedOut === undefined) continue;
    const host = String(project.signedOut.host);
    signedOutGitlab.set(host, [...(signedOutGitlab.get(host) ?? []), project]);
  }
  const unconnectedProjects = scopedProjects.filter(
    (project) => project.kind === "unconnected" && project.signedOut === undefined,
  );
  const [gitlabConnection, setGitlabConnection] = useState<GitlabConnectionSnapshot>();
  const gitlabConnectionRead = useRef(false);
  const readGitlabConnection = props.readGitlabConnection;
  const needsGitlabLine = signedOutGitlab.size > 0;
  useEffect(() => {
    if (!needsGitlabLine || readGitlabConnection === undefined || gitlabConnectionRead.current) {
      return;
    }
    gitlabConnectionRead.current = true;
    readGitlabConnection().then(setGitlabConnection, () => undefined);
  }, [needsGitlabLine, readGitlabConnection]);
  // A window on this computer has the Projects whose last read is old read each
  // time the page is opened, so a pull request merged elsewhere does not stand
  // as open until Refresh. In any other window only the first visit asks, as
  // Refresh does (maintainer decision, 2026-11-29): there a cached check of any
  // listed Project, a failed one included, leaves the list to Refresh and the
  // Project's own cadence.
  const mayAsk =
    view !== undefined &&
    connectedProjects.length > 0 &&
    mayReadListedProjects(view, props.viewerLogin !== undefined);
  const asksWhenOpened = props.readsWhenOpened === true && !openingRefused && !dock && mayAsk;
  const unchecked =
    workspace.status === "ready" && !dock
      ? connectedProjects.filter((project) => {
          const freshness = projectFreshnessFor(workspace.view, project.projectId);
          return freshness.status === "empty" && freshness.lastSuccessfulRefreshAt === undefined;
        })
      : [];
  const firstVisitDue = mayAsk && unchecked.length === connectedProjects.length;
  // GitLab has no background cadence, so a GitLab Project never checked is
  // read on the first visit even when another Project's check is cached (a
  // GitHub snapshot survives a restart). Only those Projects are asked, so
  // GitHub's own rule above is unchanged.
  const uncheckedGitlab =
    gitlabShown && unchecked.length < connectedProjects.length
      ? unchecked.filter((project) => project.forge !== undefined)
      : [];
  const firstVisitFetch = props.firstVisitFetch ?? windowFirstVisitFetch;
  useEffect(() => {
    if (asksWhenOpened) {
      if (askedSinceOpened.current || workspace.status !== "ready" || !documentIsVisible()) return;
      askedSinceOpened.current = true;
      if (pullRequestListReadDue(workspace.view, Date.now())) {
        void runRefresh({ kind: "refresh-all", occasion: "opened" });
      }
      return;
    }
    if (firstVisitDue && firstVisitFetch.claim()) void runRefresh({ kind: "refresh-all" });
    else if (uncheckedGitlab.length > 0 && firstVisitFetch.claim()) {
      void (async () => {
        for (const project of uncheckedGitlab) {
          await runRefresh({ kind: "refresh-project", projectId: project.projectId });
        }
      })();
    }
  });
  // A successful refresh elsewhere can leave one host signed out. With
  // more than one host, only a Project's own result can name its host.
  const disconnected = new Map<string, CodeProjectPullRequestFreshness>();
  // GitLab answers for each Project alone, so a refusal is that Project's note
  // and never GitHub's sign-in block for its address.
  const gitlabRefused: Array<CodeProjectPullRequestConnection> = [];
  const signedOutProjects: CodeProjectPullRequestConnection[] = [];
  let staleProjects = 0;
  if (view !== undefined) {
    const hosts = new Set(
      view.projects.flatMap((project) =>
        project.kind === "connected" && project.forge === undefined
          ? [project.host ?? "github.com"]
          : [],
      ),
    );
    for (const project of connectedProjects) {
      const result = view.projectFreshness?.find(
        (entry) => String(entry.projectId) === String(project.projectId),
      );
      const freshness = result?.freshness ?? view.freshness;
      if (freshness.status !== "stale") continue;
      if (project.forge !== undefined) {
        if (freshness.staleReason === "disconnected") gitlabRefused.push(project);
        else staleProjects++;
        continue;
      }
      if (freshness.staleReason === "github-signed-out") {
        signedOutProjects.push(project);
        continue;
      }
      if (freshness.staleReason !== "disconnected" || (hosts.size > 1 && result === undefined)) {
        staleProjects++;
        continue;
      }
      const host = project.host ?? "github.com";
      const previous = disconnected.get(host);
      if (
        previous === undefined ||
        (freshness.lastSuccessfulRefreshAt ?? "") > (previous.lastSuccessfulRefreshAt ?? "")
      ) {
        disconnected.set(host, freshness);
      }
    }
  }
  const recovering = disconnected.size > 0;
  // The snapshot's own freshness is GitHub's. A page whose Projects are all on
  // GitLab speaks from their own refreshes instead.
  const listFreshness =
    view === undefined || projectId !== undefined || githubConnected.length > 0
      ? scopedFreshness
      : (newestFreshness(
          connectedProjects.map((project) => projectFreshnessFor(view, project.projectId)),
        ) ?? scopedFreshness);
  function refreshList() {
    void runRefresh(
      projectId === undefined ? { kind: "refresh-all" } : { kind: "refresh-project", projectId },
    );
  }
  // With no Project on GitHub there is nothing to count or refresh: the state
  // says so, and "Refresh to load pull requests" in the bar above it pointed
  // at a refresh the pane does not have.
  // A search keeps the count at what the list holds without it and says how
  // many match: "0 pull requests" during a search read as a Project with none.
  const searching = normalizedSearch !== "" || pastedLink !== undefined;
  const unsearched = dock
    ? scopedRows
    : filterPullRequests(
        filterByRepositories(scopedRows, repositories),
        filters,
        props.viewerLogin,
        props.projectLogins,
      );
  const countCopy =
    view === undefined || !onGitHub || (recovering && visibleRows.length === 0)
      ? undefined
      : searching
        ? searchCountCopy(
            listFreshness ?? view.freshness,
            counted(unsearched).length,
            counted(visibleRows).length,
          )
        : pullRequestCountCopy(listFreshness ?? view.freshness, counted(visibleRows).length);

  // The count is status, so a bar hosts it beside the tool's name; the search
  // field is content and keeps the one 32px row under it. Shown alone there is
  // no bar: search and count share the one row.
  const placement = useDockBarPlacement();
  const countInBar =
    dock && (placement === "side" || placement === "bottom") && countCopy !== undefined;
  useDockBarControls(countInBar ? [{ kind: "text", id: "count", text: countCopy }] : []);

  const searchField = (
    <label className="surface-toolbar__search code-project-pull-requests__search">
      <Search aria-hidden="true" size={16} />
      <span className="sr-only">Search pull requests</span>
      <OctantInput
        aria-label="Search pull requests"
        onChange={(event) => setSearch(event.currentTarget.value)}
        placeholder={dock ? "Search pull requests" : "Search or paste link"}
        ref={searchInput}
        type="search"
        value={search}
      />
      {search === "" ? null : (
        <OctantButton
          aria-label="Clear pull-request search"
          className="code-project-pull-requests__search-clear"
          onClick={() => {
            setSearch("");
            searchInput.current?.focus();
          }}
          type="button"
          variant="ghost"
        >
          <X aria-hidden="true" size={16} />
        </OctantButton>
      )}
    </label>
  );

  const showGroups = grouped && !dock;
  const groups = showGroups ? groupPullRequestsByRepository(visibleRows) : [];
  // Keep every matching pinned row (and its full stack, bottom first) visible
  // at the top even when it falls past the initial page slice, while paginating
  // the remaining unpinned units without splitting any stack mid-layer.
  const { pagedRows, hasMoreRows } = useMemo(() => {
    if (showGroups || dock) {
      return {
        pagedRows: visibleRows.slice(0, shown),
        hasMoreRows: visibleRows.length > shown,
      };
    }
    const stackOf = new Map(stacks.flatMap((stack) => stack.map((row) => [row, stack] as const)));
    const visibleSet = new Set(visibleRows);
    const placed = new Set<CodeProjectPullRequestRow>();
    const pinnedRows: Array<CodeProjectPullRequestRow> = [];
    const unpinnedUnits: Array<ReadonlyArray<CodeProjectPullRequestRow>> = [];
    for (const row of visibleRows) {
      if (placed.has(row)) continue;
      const unit = (stackOf.get(row) ?? [row]).filter((layer) => visibleSet.has(layer));
      for (const layer of unit) placed.add(layer);
      if (unit.some((layer) => pinnedKeys.has(projectPullRequestKey(layer)))) {
        pinnedRows.push(...unit);
      } else {
        unpinnedUnits.push(unit);
      }
    }
    const visibleUnpinned: Array<CodeProjectPullRequestRow> = [];
    let unpinnedTotal = 0;
    for (const unit of unpinnedUnits) {
      unpinnedTotal += unit.length;
      if (visibleUnpinned.length < shown) visibleUnpinned.push(...unit);
    }
    return {
      pagedRows: [...pinnedRows, ...visibleUnpinned],
      hasMoreRows: unpinnedTotal > visibleUnpinned.length,
    };
  }, [dock, pinnedKeys, showGroups, shown, stacks, visibleRows]);
  const categoryGroups = useMemo(
    () =>
      showGroups || dock
        ? []
        : groupPullRequestsByCategory(pagedRows, {
            pinnedKeys,
            keyOf: projectPullRequestKey,
            stacks,
            ...(props.viewerLogin === undefined ? {} : { viewerLogin: props.viewerLogin }),
            ...(props.projectLogins && { projectLogins: props.projectLogins }),
          }),
    [dock, pagedRows, pinnedKeys, props.viewerLogin, props.projectLogins, showGroups, stacks],
  );
  const showCategoryGroups =
    !showGroups &&
    !dock &&
    (categoryGroups.length > 1 ||
      (categoryGroups.length === 1 && categoryGroups[0]?.id === "pinned"));
  // A connected Project with nothing to list still gets its group when grouping
  // is on, so its settings stay reachable and its empty state is told.
  const emptyConnected = showGroups
    ? connectedProjects.filter(
        (project) =>
          !groups.some((group) => String(group.projectId) === String(project.projectId)) &&
          (repositories.length === 0 ||
            repositories.includes(`${project.repositoryOwner}/${project.repositoryName}`)),
      )
    : [];
  // Several repositories on one ungrouped list would read alike by bare name
  // (a/app, b/app), so the owner is named; a group head already says it.
  const qualifyRepository =
    !showGroups &&
    new Set(scopedRows.map((row) => `${row.repositoryOwner}/${row.repositoryName}`)).size > 1;
  // A host is part of the display name only where owner/name is ambiguous.
  // Keep the existing filter keys and selection identities intact.
  const hostLabels = new Map<ProjectId, string>();
  for (const projects of Map.groupBy(connectedProjects, (project) =>
    `${project.repositoryOwner}/${project.repositoryName}`.toLowerCase(),
  ).values()) {
    if (new Set(projects.map((project) => project.host ?? "github.com")).size < 2) continue;
    for (const project of projects) hostLabels.set(project.projectId, project.host ?? "github.com");
  }
  function repositoryLabel(id: ProjectId, path: string) {
    const host = hostLabels.get(id);
    return host === undefined ? path : `${host}/${path}`;
  }
  const neverRefreshed = showGroups
    ? []
    : connectedProjects.filter((project) => {
        if (view === undefined) return false;
        const freshness = projectFreshnessFor(view, project.projectId);
        return (
          freshness.status === "empty" &&
          freshness.lastSuccessfulRefreshAt === undefined &&
          !scopedRows.some((row) => String(row.projectId) === String(project.projectId))
        );
      });
  // Before the first refresh nothing is known, so the page says that once, with
  // the one thing to do, instead of a status line, a hint, a note and a count.
  // A refresh that failed is not this state: its message and the list's own
  // controls (the repository settings among them) must stay in reach.
  const firstLoad =
    !dock &&
    ready &&
    workspace.status !== "error" &&
    !showGroups &&
    scopedRows.length === 0 &&
    neverRefreshed.length === connectedProjects.length;
  const backgroundNotes =
    view === undefined || dock
      ? []
      : connectedProjects.flatMap((project) => {
          const copy = backgroundRefreshCopy(backgroundRefreshStateFor(view, project.projectId));
          return copy === undefined ? [] : [{ project, copy }];
        });

  const otherFailure =
    listFreshness?.status === "stale" && listFreshness.staleReason !== "disconnected";
  const freshnessMessage =
    listFreshness !== undefined &&
    (!recovering || otherFailure) &&
    // A refusal on a GitLab-only page is said once per Project below.
    !(githubConnected.length === 0 && gitlabRefused.length > 0)
      ? freshnessCopy(listFreshness)
      : "";
  // On the page the header says when the list last refreshed, as Issues and
  // Linear do; the list keeps only a message that asks something of the
  // person. The dock has no header, so it keeps the line.
  const refreshedAt = dock ? undefined : listFreshness?.lastSuccessfulRefreshAt;
  const listFreshnessMessage =
    refreshedAt !== undefined && listFreshness?.status !== "stale" ? "" : freshnessMessage;
  const truncation = view === undefined ? "" : truncationCopy(view, dock);
  const gitlabSignIns = Array.from(signedOutGitlab, ([host, projects]) => {
    const known = gitlabConnection?.hosts.find(
      (entry) => entry.state === "signed-out" && String(entry.host) === host,
    );
    const signedOut = known?.state === "signed-out" ? known : undefined;
    return (
      <PullRequestSignIn
        busy={busy}
        // The GitLab connection's own command (Settings › Integrations); glab's
        // usual one until it is read.
        command={
          signedOut === undefined ? `glab auth login --hostname ${host}` : signedOut.signInCommand
        }
        host={host}
        key={`gitlab:${host}`}
        label={`GitLab access on ${host}`}
        line={`${signedOut?.line ?? `Sign in to GitLab at ${host} in a terminal, then retry.`} ${
          projects.length === 1 ? "Project" : "Projects"
        }: ${projects.map((project) => project.projectName).join(", ")}.`}
        onRetry={refreshList}
      />
    );
  });
  // Search, then Filter and Sort, on the one toolbar row every list page has.
  const listTools =
    ready && !firstLoad ? (
      <>
        <FilterMenu
          filters={filters}
          onChange={chooseFilters}
          onClearRepositories={() => chooseRepositories([])}
          repositoryCount={repositories.length}
          hasViewerLogin={hasViewerLogin}
        />
        <WorkListSortMenu
          grouped={grouped}
          label="Sort pull requests"
          word="Sort"
          onGroupedChange={chooseGrouped}
          onValueChange={chooseSort}
          options={PULL_REQUEST_SORT_OPTIONS}
          value={sort}
        />
      </>
    ) : null;
  const body = (
    <div
      className="code-project-pull-requests"
      data-freshness={freshnessStatus}
      data-narrow={props.isNarrow === true ? "true" : "false"}
      data-bar-hosted={dock && placement !== undefined ? "true" : undefined}
      data-presentation={dock ? "dock" : "page"}
    >
      {!ready || firstLoad ? null : dock ? (
        <div className="surface-toolbar">
          {searchField}
          {countInBar || countCopy === undefined ? null : (
            <span
              className="oct-meta code-project-pull-requests__count"
              data-freshness={scopedFreshness?.status}
            >
              {countCopy}
            </span>
          )}
        </div>
      ) : (
        <SurfaceTools label="Search and filter pull requests">
          {searchField}
          {listTools}
        </SurfaceTools>
      )}
      {workspace.status === "loading" ? (
        <>
          <p className="code-project-pull-requests__status" role="status">
            Loading pull requests
          </p>
          {/* The rows' own shape, so the list does not change height when it lands. */}
          <ul aria-hidden="true" className="work-list__skeleton">
            {[0, 1, 2, 3, 4].map((row) => (
              <li className="work-list__row work-list__row--skeleton" key={row}>
                <span className="skeleton work-list__skeleton-state" />
                <span className="skeleton work-list__skeleton-title" />
                <span className="skeleton work-list__skeleton-meta" />
              </li>
            ))}
          </ul>
        </>
      ) : null}

      {bulkRows && props.babysitClient && (
        <BulkBabysitDialog
          rows={bulkRows}
          client={props.babysitClient}
          onClose={() => {
            setBulkRows(undefined);
            void reloadCached();
          }}
        />
      )}
      {watchRow && props.babysitClient ? (
        <OverviewBabysitDialog
          key={watchKey}
          row={watchRow}
          client={props.babysitClient}
          onStartThread={props.onStartThread}
          onClose={() => {
            setWatchKey(undefined);
            void reloadCached();
          }}
        />
      ) : null}
      {view === undefined ? (
        workspace.status === "error" ? (
          <OctantAlert className="code-project-pull-requests__status" tone="warning">
            {workspace.message}
          </OctantAlert>
        ) : null
      ) : !hasProjects ? (
        dock ? (
          <ToolUnavailable
            reason="Choose a Project with a GitHub repository to see pull requests."
            title={toolCannotOpen("pull-requests")}
          />
        ) : (
          <div className="surface-page-empty">
            <OctantEmpty
              layout="line"
              {...(props.onAddProject === undefined
                ? {}
                : {
                    action: (
                      <OctantButton onClick={props.onAddProject} type="button" variant="secondary">
                        Add Project
                      </OctantButton>
                    ),
                  })}
              detail="Add a Project with a repository to see pull requests here."
              title="No Projects with repositories yet"
            />
          </div>
        )
      ) : !onGitHub && signedOutGitlab.size > 0 ? null : !onGitHub ? (
        <EmptyPlace dock={dock}>
          <OctantEmpty
            layout="line"
            // The one action of an empty state. The page's names Projects, so it
            // leads to them, and its head keeps the check; the dock already
            // stands in its Project's thread.
            action={
              dock || props.onOpenProjects === undefined ? (
                <OctantButton
                  disabled={busy}
                  onClick={refreshList}
                  type="button"
                  variant="secondary"
                >
                  Check again
                </OctantButton>
              ) : (
                <OctantButton onClick={props.onOpenProjects} type="button" variant="secondary">
                  Open Projects
                </OctantButton>
              )
            }
            {...noRemoteCopy(
              unconnectedProjects.map((project) => project.projectName),
              gitlabShown,
            )}
          />
        </EmptyPlace>
      ) : null}
      {view !== undefined && hasProjects && !onGitHub ? gitlabSignIns : null}
      {view !== undefined && hasProjects && !onGitHub && workspace.status === "error" ? (
        // A check that failed must not read as "still not on GitHub".
        <OctantAlert className="code-project-pull-requests__status" tone="warning">
          {workspace.message}
        </OctantAlert>
      ) : null}
      {view === undefined || !ready ? null : firstLoad ? (
        <>
          {gitlabSignIns}
          <div className="surface-page-empty">
            <OctantEmpty
              layout="line"
              action={
                <OctantButton
                  disabled={busy}
                  onClick={refreshList}
                  type="button"
                  variant="secondary"
                >
                  {workspace.status === "refreshing" ? "Refreshing…" : "Refresh"}
                </OctantButton>
              }
              title={
                workspace.status === "refreshing"
                  ? "Loading pull requests"
                  : "Pull requests have not been checked yet"
              }
            />
          </div>
        </>
      ) : (
        <>
          {Array.from(disconnected, ([host, freshness]) => (
            <PullRequestSignIn
              key={host}
              host={host}
              freshness={freshness}
              busy={busy}
              onRetry={refreshList}
            />
          ))}
          {gitlabSignIns}
          {listFreshnessMessage !== "" || truncation !== "" ? (
            <p
              className="code-project-pull-requests__status"
              data-state={scopedFreshness?.status}
              role="status"
            >
              {listFreshnessMessage}
              {truncation}
            </p>
          ) : null}
          {workspace.status === "error" ? (
            <OctantAlert className="code-project-pull-requests__status" tone="warning">
              {workspace.message}
            </OctantAlert>
          ) : null}
          {showGroups
            ? null
            : backgroundNotes.map(({ project, copy }) => (
                <p
                  className="code-project-pull-requests__status"
                  key={String(project.projectId)}
                  role="status"
                >
                  {project.projectName}: {copy}
                </p>
              ))}
          {visibleRows.length === 0 && normalizedSearch !== "" ? (
            // The line stands where the rows would be, under the search that
            // found nothing: a centred empty state moved the field and, in
            // the side panel, was drawn over it.
            <p className="code-project-pull-requests__empty" role="status">
              No pull requests match.{" "}
              <OctantButton
                onClick={() => {
                  setSearch("");
                  searchInput.current?.focus();
                }}
                type="button"
                variant="link"
              >
                Clear search
              </OctantButton>
            </p>
          ) : null}
          {visibleRows.length === 0 &&
          normalizedSearch === "" &&
          filterCount > 0 &&
          (!recovering || scopedRows.length > 0) ? (
            <OctantEmpty
              layout="line"
              action={
                <OctantButton
                  onClick={() => {
                    chooseFilters(NO_PULL_REQUEST_FILTERS);
                    chooseRepositories([]);
                  }}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Clear filters
                </OctantButton>
              }
              detail={activeFilterNames(filters, repositories).join(" · ")}
              title="No pull requests match these filters"
            />
          ) : null}
          {/* A disconnected host and a stale list each explain the missing rows. */}
          {visibleRows.length === 0 &&
          normalizedSearch === "" &&
          filterCount === 0 &&
          !showGroups &&
          !recovering &&
          (listFreshness ?? view.freshness).status !== "stale" ? (
            <p className="code-project-pull-requests__empty">
              {listEmptyCopy(listFreshness ?? view.freshness)}
            </p>
          ) : null}
          {showGroups ? (
            <div className="work-list__groups">
              {groups.map((group) => (
                <RepositoryGroup
                  busy={busy}
                  count={counted(group.rows).length}
                  key={group.key}
                  onRefresh={() =>
                    void runRefresh({ kind: "refresh-project", projectId: group.projectId })
                  }
                  onSelectRow={selectRow}
                  onBabysit={watchAction}
                  onTogglePin={dock ? undefined : togglePin}
                  pinnedKeys={pinnedKeys}
                  project={connectedProjects.find(
                    (project) => String(project.projectId) === String(group.projectId),
                  )}
                  rows={group.rows}
                  selectedRowKey={selectedKey}
                  stackPlaces={stackPlaces}
                  title={repositoryLabel(group.projectId, `${group.owner}/${group.name}`)}
                  {...(props.backgroundRefresh === undefined
                    ? {}
                    : { backgroundRefresh: props.backgroundRefresh })}
                  {...(props.agentMerge === undefined ? {} : { agentMerge: props.agentMerge })}
                  {...(props.agentForgeChoices === undefined
                    ? {}
                    : { agentForgeChoices: props.agentForgeChoices })}
                  {...settingsNote(view, group.projectId)}
                />
              ))}
              {emptyConnected.map((project) => (
                <RepositoryGroup
                  busy={busy}
                  count={0}
                  {...(disconnected.has(project.host ?? "github.com")
                    ? {}
                    : {
                        emptyCopy:
                          normalizedSearch !== "" || filterCount > 0
                            ? "Nothing matches"
                            : projectEmptyCopy(projectFreshnessFor(view, project.projectId)),
                      })}
                  key={String(project.projectId)}
                  onRefresh={() =>
                    void runRefresh({ kind: "refresh-project", projectId: project.projectId })
                  }
                  onSelectRow={selectRow}
                  onBabysit={watchAction}
                  onTogglePin={dock ? undefined : togglePin}
                  pinnedKeys={pinnedKeys}
                  project={project}
                  rows={[]}
                  selectedRowKey={selectedKey}
                  stackPlaces={stackPlaces}
                  title={repositoryLabel(
                    project.projectId,
                    `${project.repositoryOwner}/${project.repositoryName}`,
                  )}
                  {...(props.backgroundRefresh === undefined
                    ? {}
                    : { backgroundRefresh: props.backgroundRefresh })}
                  {...(props.agentMerge === undefined ? {} : { agentMerge: props.agentMerge })}
                  {...(props.agentForgeChoices === undefined
                    ? {}
                    : { agentForgeChoices: props.agentForgeChoices })}
                  {...settingsNote(view, project.projectId)}
                />
              ))}
            </div>
          ) : visibleRows.length === 0 ? null : showCategoryGroups ? (
            <>
              <div className="work-list__groups">
                {categoryGroups.map((group) => (
                  <PageSection
                    count={counted(group.rows).length}
                    fold={{
                      open: !folded.has(group.id),
                      onOpenChange: (open) => foldGroup(group.id, open),
                    }}
                    key={group.id}
                    label={group.title}
                  >
                    <PullRequestRows
                      onBabysit={watchAction}
                      onSelectRow={selectRow}
                      onTogglePin={togglePin}
                      pinnedKeys={pinnedKeys}
                      hostLabels={hostLabels}
                      // The Pinned heading says it for every row under it.
                      markPinned={group.id !== "pinned"}
                      qualifyRepository={qualifyRepository}
                      rows={group.rows}
                      selectedRowKey={selectedKey}
                      stackPlaces={stackPlaces}
                    />
                  </PageSection>
                ))}
              </div>
              {!hasMoreRows ? null : (
                <OctantButton
                  variant="bare"
                  className="pr-page__more"
                  onClick={() => setShown((count) => count + LIST_PAGE)}
                  type="button"
                >
                  Show more
                </OctantButton>
              )}
            </>
          ) : (
            <>
              <PullRequestRows
                onSelectRow={selectRow}
                onBabysit={watchAction}
                onTogglePin={dock ? undefined : togglePin}
                pinnedKeys={pinnedKeys}
                hostLabels={hostLabels}
                qualifyRepository={qualifyRepository}
                rows={pagedRows}
                selectedRowKey={selectedKey}
                stackPlaces={stackPlaces}
              />
              {!hasMoreRows ? null : (
                <OctantButton
                  variant="bare"
                  className="pr-page__more"
                  onClick={() => setShown((count) => count + LIST_PAGE)}
                  type="button"
                >
                  Show more
                </OctantButton>
              )}
            </>
          )}
          {signedOutProjects.map((project) => (
            <p className="pr-page__soft-note" key={String(project.projectId)} role="note">
              {project.projectName} cannot use its saved GitHub login. Sign in again with gh, or
              choose another login on the Project's page.
            </p>
          ))}
          {gitlabRefused.map((project) => (
            <p className="pr-page__soft-note" key={String(project.projectId)} role="note">
              {project.projectName}: GitLab did not let Octant read this Project's merge requests.
              Check Settings › Integrations.
            </p>
          ))}
          {dock || staleProjects === 0 ? null : (
            <p className="pr-page__soft-note" role="note">
              {staleProjects === 1
                ? "1 Project repository could not be refreshed."
                : `${String(staleProjects)} Project repositories could not be refreshed.`}
            </p>
          )}
          {neverRefreshed.length === 0 ? null : (
            <p className="code-project-pull-requests__notice">
              Not refreshed yet: {neverRefreshed.map((project) => project.projectName).join(", ")}.
            </p>
          )}
          {dock || unconnectedProjects.length === 0 ? null : (
            <OctantCollapsible
              className="code-project-pull-requests__notice"
              role="note"
              summary={
                gitlabShown
                  ? unconnectedProjects.length === 1
                    ? "1 Project is not on GitHub or GitLab"
                    : `${String(unconnectedProjects.length)} Projects are not on GitHub or GitLab`
                  : unconnectedProjects.length === 1
                    ? "1 Project is not on GitHub"
                    : `${String(unconnectedProjects.length)} Projects are not on GitHub`
              }
            >
              <span>{unconnectedProjects.map((project) => project.projectName).join(", ")}</span>
            </OctantCollapsible>
          )}
        </>
      )}
    </div>
  );

  if (dock) return body;

  // Under the title, which repositories the page lists; at the header's end,
  // Saved views in words and the repositories' settings behind "…".
  const repositoryScope =
    !ready || firstLoad || (repositoriesSpanned < 2 && repositories.length === 0) ? undefined : (
      <WorkListRepositoryMenu
        onChange={chooseRepositories}
        options={repositoryChoices}
        selected={repositories}
      />
    );
  const listActions =
    ready && !firstLoad ? (
      <>
        <SavedPullRequestViewsMenu
          onDelete={(id) => changeSavedViews(savedViews.filter((entry) => entry.id !== id))}
          onOpen={openSavedView}
          onRename={(id, name) =>
            changeSavedViews(
              savedViews.map((entry) => (entry.id === id ? { ...entry, name } : entry)),
            )
          }
          onSave={saveCurrentView}
          views={savedViews}
        />
        {grouped ? null : (
          <RepositorySettingsMenu
            busy={busy}
            repositoryLabel={repositoryLabel}
            onRefresh={(project) =>
              void runRefresh({ kind: "refresh-project", projectId: project.projectId })
            }
            projects={connectedProjects}
            {...(props.backgroundRefresh === undefined
              ? {}
              : { backgroundRefresh: props.backgroundRefresh })}
            {...(props.agentMerge === undefined ? {} : { agentMerge: props.agentMerge })}
            {...(props.agentForgeChoices === undefined
              ? {}
              : { agentForgeChoices: props.agentForgeChoices })}
          />
        )}
      </>
    ) : null;
  // Babysit pull requests acts on the page's pull requests, so it is one of the
  // header's actions; under the search it stood alone on a row of its own.
  const bulkBabysit =
    ready &&
    !firstLoad &&
    watchAction &&
    babysitRows.filter((row) => row.linkedThreads.length > 0).length > 1 ? (
      <OctantButton onClick={() => setBulkRows(babysitRows)} type="button" variant="secondary">
        Babysit pull requests
      </OctantButton>
    ) : null;
  const withDetail = props.renderDetail !== undefined;
  const detail = ready && !firstLoad ? countCopy : undefined;
  return (
    <section
      aria-label="Pull requests"
      className="pr-page"
      data-detail={withDetail ? (selectedRow === undefined ? "none" : "open") : "off"}
      data-empty={view !== undefined && (!ready || firstLoad) ? "true" : undefined}
    >
      <SurfaceToolsFrame>
        <SurfaceHead>
          <SurfaceHeader
            {...(detail === undefined ? {} : { detail })}
            actions={
              listActions === null && bulkBabysit === null ? undefined : (
                <>
                  {listActions === null ? null : (
                    <div aria-label="List options" className="pr-page__list-actions" role="group">
                      {listActions}
                    </div>
                  )}
                  {bulkBabysit}
                </>
              )
            }
            backLabel="Back to pull requests"
            onBack={selectedRow === undefined ? undefined : () => setPickedKey(undefined)}
            {...(ready && !firstLoad
              ? {
                  refresh: {
                    label: "Refresh pull requests",
                    updatedAt: refreshedAt === undefined ? undefined : Date.parse(refreshedAt),
                    busy,
                    failed: listFreshness?.status === "stale",
                    onRefresh: () => void runRefresh({ kind: "refresh-all" }),
                  },
                }
              : noRemote
                ? {
                    // A remote added since the last look is found by looking again.
                    refresh: {
                      label: "Refresh pull requests",
                      updatedAt: undefined,
                      busy,
                      failed: false,
                      onRefresh: () => void runRefresh({ kind: "refresh-all" }),
                    },
                  }
                : {})}
            {...(repositoryScope === undefined ? {} : { scope: repositoryScope })}
            title="Pull requests"
          />
        </SurfaceHead>
        <div className="pr-page__frame" ref={pageGround}>
          <div className="pr-page__list oct-under-bar">{body}</div>
          {withDetail && selectedRow !== undefined ? (
            <div className="pr-page__detail">
              {props.renderDetail?.(selectedRow, noteOwnReading)}
            </div>
          ) : null}
        </div>
      </SurfaceToolsFrame>
    </section>
  );

  function settingsNote(
    snapshot: CodeProjectPullRequestView,
    id: CodeProjectPullRequestConnection["projectId"],
  ): { readonly backgroundRefreshState?: CodeProjectPullRequestBackgroundRefreshState } {
    const state = backgroundRefreshStateFor(snapshot, id);
    return state === undefined ? {} : { backgroundRefreshState: state };
  }
}

function FilterMenu(props: {
  readonly filters: PullRequestFilters;
  readonly onChange: (filters: PullRequestFilters) => void;
  readonly repositoryCount: number;
  readonly onClearRepositories: () => void;
  readonly hasViewerLogin: boolean;
}) {
  const count = activeFilterCount(props.filters) + (props.repositoryCount === 0 ? 0 : 1);
  return (
    <OctantMenuRoot>
      <WorkListMenuTrigger
        active={count > 0}
        label={
          count === 0 ? "Filter pull requests" : `Filter pull requests, ${String(count)} active`
        }
        tooltip="Filter"
        word="Filter"
      >
        <Filter aria-hidden="true" size={16} />
      </WorkListMenuTrigger>
      <OctantMenuPortal>
        <OctantMenuPositioner align="end" className="outline-none window-no-drag">
          <OctantMenuPopup aria-label="Filter pull requests" className="min-w-[14rem]">
            <FilterGroup<PullRequestStateFilter>
              icons={{ open: GitPullRequest, draft: GitPullRequestDraft }}
              label="Status"
              onChange={(state) => props.onChange({ ...props.filters, state })}
              options={PULL_REQUEST_STATE_OPTIONS}
              value={props.filters.state}
            />
            {props.hasViewerLogin ? (
              <>
                <OctantMenuSeparator />
                <FilterGroup<PullRequestInvolvementFilter>
                  label="Involvement"
                  onChange={(next) => props.onChange({ ...props.filters, involvement: next })}
                  options={PULL_REQUEST_INVOLVEMENT_OPTIONS}
                  value={props.filters.involvement}
                />
              </>
            ) : null}
            <OctantMenuSeparator />
            <FilterGroup<PullRequestReviewFilter>
              label="Review"
              onChange={(review) => props.onChange({ ...props.filters, review })}
              options={PULL_REQUEST_REVIEW_OPTIONS}
              value={props.filters.review}
            />
            <OctantMenuSeparator />
            <FilterGroup<PullRequestChecksFilter>
              label="Checks"
              onChange={(checks) => props.onChange({ ...props.filters, checks })}
              options={PULL_REQUEST_CHECKS_OPTIONS}
              value={props.filters.checks}
            />
            {count === 0 ? null : (
              <>
                <OctantMenuSeparator />
                <OctantMenuItem
                  onClick={() => {
                    props.onChange(NO_PULL_REQUEST_FILTERS);
                    props.onClearRepositories();
                  }}
                >
                  Clear filters
                </OctantMenuItem>
              </>
            )}
          </OctantMenuPopup>
        </OctantMenuPositioner>
      </OctantMenuPortal>
    </OctantMenuRoot>
  );
}

function FilterGroup<T extends string>(props: {
  readonly label: string;
  readonly icons?: Readonly<Record<string, IconComponent>>;
  readonly options: ReadonlyArray<{ readonly value: T; readonly label: string }>;
  readonly value: T;
  readonly onChange: (value: T) => void;
}) {
  return (
    <OctantMenuGroup>
      <OctantMenuGroupLabel>{props.label}</OctantMenuGroupLabel>
      <OctantMenuRadioGroup
        onValueChange={(value) => {
          const next = oneOf(props.options)(String(value));
          if (next !== undefined) props.onChange(next);
        }}
        value={props.value}
      >
        {props.options.map((option) => (
          <OctantMenuRadioItem
            closeOnClick={false}
            key={option.value}
            label={option.label}
            value={option.value}
          >
            {(() => {
              const Icon = props.icons?.[option.value];
              return Icon === undefined ? null : (
                <Icon aria-hidden="true" data-forge-state={option.value} size={16} />
              );
            })()}
            {option.label}
          </OctantMenuRadioItem>
        ))}
      </OctantMenuRadioGroup>
    </OctantMenuGroup>
  );
}

/**
 * What the heavy Project header used to hold, for one Project: the two
 * switches that change what the host does on its own, and a refresh. They are
 * checked items rather than switches, with the same names and the same setters;
 * the server still owns both settings and refuses a device that may not set
 * them.
 */
function ProjectSettingsItems(props: {
  readonly project: Extract<CodeProjectPullRequestConnection, { kind: "connected" }>;
  readonly busy: boolean;
  readonly onRefresh: () => void;
  readonly backgroundRefresh?: ProjectSetting;
  readonly agentMerge?: ProjectSetting;
  readonly agentForgeChoices?: AgentForgeChoices;
}) {
  const { project } = props;
  // Auto-refresh and most agent permissions act on GitHub; a GitLab Project is
  // refreshed by hand. Agents may merge and Agents may comment hold on GitLab
  // too, so both are offered there.
  const github = project.forge === undefined;
  const noun = github ? "pull requests" : "merge requests";
  return (
    <>
      {props.backgroundRefresh === undefined || !github ? null : (
        <OctantMenuCheckboxItem
          aria-label={`Auto-refresh ${project.projectName} pull requests`}
          checked={props.backgroundRefresh.enabledFor(project.projectId)}
          closeOnClick={false}
          disabled={props.busy}
          label="Auto-refresh"
          onCheckedChange={(enabled) =>
            void props.backgroundRefresh?.setEnabled(project.projectId, enabled)
          }
        >
          Auto-refresh
        </OctantMenuCheckboxItem>
      )}
      {props.agentMerge === undefined ? null : (
        <OctantMenuCheckboxItem
          aria-label={`Let agents merge ${project.projectName} ${noun}`}
          checked={props.agentMerge.enabledFor(project.projectId)}
          // One activation, one change: a menu left open under the pointer let a
          // second Enter flip the permission straight back. Auto-refresh stays open
          // because it is not an authority and its check shows the change.
          closeOnClick
          disabled={props.busy}
          label="Agents may merge"
          onCheckedChange={(enabled) =>
            void props.agentMerge?.setEnabled(project.projectId, enabled)
          }
        >
          Agents may merge
        </OctantMenuCheckboxItem>
      )}
      {props.agentForgeChoices === undefined || !github ? null : (
        <OctantMenuCheckboxItem
          aria-label={`Let agents push to the ${project.projectName} default branch`}
          checked={props.agentForgeChoices.defaultBranchPush.enabledFor(project.projectId)}
          // An authority closes on one activation, as Agents may merge does.
          closeOnClick
          disabled={props.busy}
          label="Agents may push to the default branch"
          onCheckedChange={(enabled) =>
            void props.agentForgeChoices?.defaultBranchPush.setEnabled(project.projectId, enabled)
          }
        >
          Agents may push to the default branch
        </OctantMenuCheckboxItem>
      )}
      {props.agentForgeChoices === undefined || !github ? null : (
        <OctantMenuCheckboxItem
          aria-label={`Let agents replace their own branch in ${project.projectName}`}
          checked={props.agentForgeChoices.ownBranchReplace.enabledFor(project.projectId)}
          // An authority closes on one activation, as Agents may merge does.
          closeOnClick
          disabled={props.busy}
          label="Agents may replace their own branch"
          onCheckedChange={(enabled) =>
            void props.agentForgeChoices?.ownBranchReplace.setEnabled(project.projectId, enabled)
          }
        >
          Agents may replace their own branch
        </OctantMenuCheckboxItem>
      )}
      {props.agentForgeChoices === undefined ? null : (
        <OctantMenuCheckboxItem
          aria-label={`Let agents comment on ${project.projectName} ${noun}`}
          checked={props.agentForgeChoices.comments.enabledFor(project.projectId)}
          // An authority closes on one activation, as Agents may merge does.
          closeOnClick
          disabled={props.busy}
          label={`Agents may comment on ${noun}`}
          onCheckedChange={(enabled) =>
            void props.agentForgeChoices?.comments.setEnabled(project.projectId, enabled)
          }
        >
          {`Agents may comment on ${noun}`}
        </OctantMenuCheckboxItem>
      )}
      {props.agentForgeChoices?.keepLinkedIssuesCurrent === undefined || !github ? null : (
        <OctantMenuCheckboxItem
          aria-label={`Keep ${project.projectName} linked issues up to date`}
          checked={props.agentForgeChoices.keepLinkedIssuesCurrent.enabledFor(project.projectId)}
          // It writes to GitHub and Linear, so it closes on one activation too.
          closeOnClick
          disabled={props.busy}
          label="Keep linked issues up to date"
          onCheckedChange={(enabled) =>
            void props.agentForgeChoices?.keepLinkedIssuesCurrent?.setEnabled(
              project.projectId,
              enabled,
            )
          }
        >
          Keep linked issues up to date
        </OctantMenuCheckboxItem>
      )}
      {props.agentForgeChoices?.agentsMayUpdateIssues === undefined || !github ? null : (
        <OctantMenuCheckboxItem
          aria-label={`Let agents create and update ${project.projectName} issues`}
          checked={props.agentForgeChoices.agentsMayUpdateIssues.enabledFor(project.projectId)}
          closeOnClick
          disabled={props.busy}
          label="Agents may create and update issues"
          onCheckedChange={(enabled) =>
            void props.agentForgeChoices?.agentsMayUpdateIssues?.setEnabled(
              project.projectId,
              enabled,
            )
          }
        >
          Agents may create and update issues
        </OctantMenuCheckboxItem>
      )}
      <OctantMenuItem
        aria-label={`Refresh ${project.projectName}`}
        disabled={props.busy}
        onClick={props.onRefresh}
      >
        Refresh
      </OctantMenuItem>
    </>
  );
}

/** The ungrouped page's way to each Project's settings: one group per Project. */
function RepositorySettingsMenu(props: {
  readonly repositoryLabel: (id: ProjectId, path: string) => string;
  readonly projects: ReadonlyArray<
    Extract<CodeProjectPullRequestConnection, { kind: "connected" }>
  >;
  readonly busy: boolean;
  readonly onRefresh: (
    project: Extract<CodeProjectPullRequestConnection, { kind: "connected" }>,
  ) => void;
  readonly backgroundRefresh?: ProjectSetting;
  readonly agentMerge?: ProjectSetting;
  readonly agentForgeChoices?: AgentForgeChoices;
}) {
  // A permission someone gave is read off the closed button's name and
  // tooltip, not found in the menu. A dot on the "…" read as a stray mark over
  // its glyph.
  const mergeRepositories = props.projects
    .filter((project) => props.agentMerge?.enabledFor(project.projectId) === true)
    .map((project) =>
      props.repositoryLabel(
        project.projectId,
        `${project.repositoryOwner}/${project.repositoryName}`,
      ),
    );
  return (
    <OctantMenuRoot>
      <WorkListMenuTrigger
        label={
          mergeRepositories.length === 0
            ? "Repository settings"
            : `Repository settings, agents may merge in ${mergeRepositories.join(", ")}`
        }
        tooltip={
          mergeRepositories.length === 0
            ? "Repository settings"
            : `Repository settings. Agents may merge in ${mergeRepositories.join(", ")}`
        }
      >
        <Ellipsis aria-hidden="true" size={16} />
      </WorkListMenuTrigger>
      <OctantMenuPortal>
        <OctantMenuPositioner align="end" className="outline-none window-no-drag">
          <OctantMenuPopup aria-label="Repository settings" className="min-w-[14rem]">
            {props.projects.map((project, index) => (
              <div key={String(project.projectId)}>
                {index === 0 ? null : <OctantMenuSeparator />}
                <OctantMenuGroup>
                  <OctantMenuGroupLabel>
                    {props.repositoryLabel(
                      project.projectId,
                      `${project.repositoryOwner}/${project.repositoryName}`,
                    )}
                  </OctantMenuGroupLabel>
                  <ProjectSettingsItems
                    busy={props.busy}
                    onRefresh={() => props.onRefresh(project)}
                    project={project}
                    {...(props.backgroundRefresh === undefined
                      ? {}
                      : { backgroundRefresh: props.backgroundRefresh })}
                    {...(props.agentMerge === undefined ? {} : { agentMerge: props.agentMerge })}
                    {...(props.agentForgeChoices === undefined
                      ? {}
                      : { agentForgeChoices: props.agentForgeChoices })}
                  />
                </OctantMenuGroup>
              </div>
            ))}
          </OctantMenuPopup>
        </OctantMenuPositioner>
      </OctantMenuPortal>
    </OctantMenuRoot>
  );
}

type StackPlaces = ReadonlyMap<CodeProjectPullRequestRow, PullRequestStackPlace>;

function RepositoryGroup(props: {
  readonly title: string;
  readonly count: number;
  readonly rows: ReadonlyArray<CodeProjectPullRequestRow>;
  readonly project: Extract<CodeProjectPullRequestConnection, { kind: "connected" }> | undefined;
  readonly busy: boolean;
  readonly onRefresh: () => void;
  readonly emptyCopy?: string;
  readonly selectedRowKey: string | undefined;
  readonly stackPlaces: StackPlaces;
  readonly onBabysit: ((row: CodeProjectPullRequestRow) => ReactNode) | undefined;
  readonly onSelectRow: ((row: CodeProjectPullRequestRow) => void) | undefined;
  readonly onTogglePin?: ((rowKey: string) => void) | undefined;
  readonly pinnedKeys?: ReadonlySet<string> | undefined;
  readonly backgroundRefresh?: ProjectSetting;
  readonly backgroundRefreshState?: CodeProjectPullRequestBackgroundRefreshState;
  readonly agentMerge?: ProjectSetting;
  readonly agentForgeChoices?: AgentForgeChoices;
}) {
  const note = backgroundRefreshCopy(props.backgroundRefreshState);
  // A permission someone gave is read off the header, not found in a menu.
  const agentsMayMerge =
    props.project !== undefined && props.agentMerge?.enabledFor(props.project.projectId) === true;
  return (
    <PageSection
      count={props.count}
      note={agentsMayMerge ? "Agents may merge" : undefined}
      actions={
        props.project === undefined ? undefined : (
          <OctantMenuRoot>
            <WorkListMenuTrigger label={`${props.title} settings`} tooltip="Repository settings">
              <Ellipsis aria-hidden="true" size={16} />
            </WorkListMenuTrigger>
            <OctantMenuPortal>
              <OctantMenuPositioner align="end" className="outline-none window-no-drag">
                <OctantMenuPopup aria-label={`${props.title} settings`} className="min-w-[14rem]">
                  <OctantMenuGroup>
                    <OctantMenuGroupLabel>{props.title}</OctantMenuGroupLabel>
                    <ProjectSettingsItems
                      busy={props.busy}
                      onRefresh={props.onRefresh}
                      project={props.project}
                      {...(props.backgroundRefresh === undefined
                        ? {}
                        : { backgroundRefresh: props.backgroundRefresh })}
                      {...(props.agentMerge === undefined ? {} : { agentMerge: props.agentMerge })}
                      {...(props.agentForgeChoices === undefined
                        ? {}
                        : { agentForgeChoices: props.agentForgeChoices })}
                    />
                  </OctantMenuGroup>
                </OctantMenuPopup>
              </OctantMenuPositioner>
            </OctantMenuPortal>
          </OctantMenuRoot>
        )
      }
      label={props.title}
    >
      {note === undefined ? null : (
        <p className="code-project-pull-requests__status" role="status">
          {note}
        </p>
      )}
      {props.rows.length === 0 ? (
        props.emptyCopy === undefined ? null : (
          <p className="code-project-pull-requests__empty">{props.emptyCopy}</p>
        )
      ) : (
        <PullRequestRows
          onSelectRow={props.onSelectRow}
          onBabysit={props.onBabysit}
          onTogglePin={props.onTogglePin}
          pinnedKeys={props.pinnedKeys}
          qualifyRepository={false}
          rows={props.rows}
          selectedRowKey={props.selectedRowKey}
          stackPlaces={props.stackPlaces}
        />
      )}
    </PageSection>
  );
}

function PullRequestRows(props: {
  readonly hostLabels?: ReadonlyMap<ProjectId, string>;
  readonly rows: ReadonlyArray<CodeProjectPullRequestRow>;
  readonly selectedRowKey: string | undefined;
  readonly stackPlaces: StackPlaces;
  readonly onBabysit: ((row: CodeProjectPullRequestRow) => ReactNode) | undefined;
  readonly onSelectRow: ((row: CodeProjectPullRequestRow) => void) | undefined;
  readonly onTogglePin?: ((rowKey: string) => void) | undefined;
  readonly pinnedKeys?: ReadonlySet<string> | undefined;
  /** False where the heading over the rows already says they are pinned. */
  readonly markPinned?: boolean;
  /** Name the owner too: the list spans repositories and no group head says it. */
  readonly qualifyRepository: boolean;
}) {
  const pullRequestActions = usePullRequestActions();
  // One callback for every row, so a parent render with the same rows does not
  // hand each of them a new function and render them all again.
  const latest = useRef(props);
  useEffect(() => {
    latest.current = props;
  });
  const select = useCallback((key: string) => {
    const row = latest.current.rows.find((candidate) => projectPullRequestKey(candidate) === key);
    if (row !== undefined) latest.current.onSelectRow?.(row);
  }, []);
  const stackItems = props.rows.map((row) => ({
    identity: row,
    stack: props.stackPlaces.get(row),
  }));
  return (
    <WorkList>
      {props.rows.map((row, index) => {
        const rowKey = projectPullRequestKey(row);
        const pinned = props.pinnedKeys?.has(rowKey) === true;
        const identity = {
          projectId: row.projectId,
          repositoryOwner: row.repositoryOwner,
          repositoryName: row.repositoryName,
          number: row.number,
          ...(row.forge === undefined ? {} : { forge: row.forge }),
        };
        const label = pullRequestLabel(row);
        const checkRuns =
          row.state === "open" && row.checkRuns !== undefined && row.checkRuns.length > 0
            ? row.checkRuns
            : undefined;
        const checkInfo =
          checkRuns === undefined
            ? undefined
            : describePullRequestChecks(checkRuns, {
                checkCounts: row.checkCounts,
                truncated: row.checkRunsTruncated,
              });
        const attention = row.draft ? undefined : pullRequestAttention(row);
        const blocking = row.draft ? undefined : blockingFact(row);
        const checksAttention = blocking === "checks" ? attention : undefined;
        const checksChip = row.state === "open" ? pullRequestChecksChip(row) : undefined;
        const review = row.state === "open" ? pullRequestReviewFact(row) : undefined;
        const reviewLeads = attention !== undefined && checksAttention === undefined;
        // Its letters, and four more for the mark the checks carry.
        const leadChars = reviewLeads
          ? (review?.label.length ?? 0)
          : checkRuns !== undefined && checkInfo !== undefined
            ? checkInfo.pillLabel.length + 4
            : checksChip === undefined
              ? 0
              : checksChip.label.length + (checksChip.state === undefined ? 0 : 4);
        const prAddress = pullRequestActions?.addressOf(identity);
        const watch =
          row.state === "closed" || row.state === "merged" ? undefined : props.onBabysit?.(row);
        const hasActions =
          watch !== undefined ||
          pullRequestActions !== undefined ||
          props.onTogglePin !== undefined;
        const selected = props.selectedRowKey === rowKey;
        const rowBody = (
          <>
            <PullRequestRow
              host={props.hostLabels?.get(row.projectId)}
              onSelect={select}
              pinned={pinned && props.markPinned !== false}
              qualifyRepository={props.qualifyRepository}
              row={row}
              rowKey={rowKey}
              selected={selected}
              stack={props.stackPlaces.get(row)}
            />
            {hasActions || checksChip !== undefined || review !== undefined ? (
              <div className="pr-page__row-controls">
                <div className="pr-page__row-facts">
                  {checksChip === undefined ? null : (
                    <span
                      className="pr-page__fact"
                      data-fact="checks"
                      data-lead={reviewLeads ? undefined : "true"}
                      data-tone={checksChip.tone}
                      data-status={
                        checkInfo === undefined && checksAttention !== undefined
                          ? checksAttention.tone
                          : undefined
                      }
                    >
                      {checkRuns !== undefined && checkInfo !== undefined ? (
                        <PullRequestChecksPopover
                          align="start"
                          allChecksUrl={prAddress === undefined ? undefined : `${prAddress}/checks`}
                          checkCounts={row.checkCounts}
                          checks={checkRuns}
                          side="bottom"
                          truncated={row.checkRunsTruncated}
                          trigger={
                            <>
                              <PullRequestCheckStatusIcon
                                size={16}
                                state={checkInfo.triggerState}
                              />
                              <span>{checkInfo.pillLabel}</span>
                            </>
                          }
                          triggerClassName="pr-checks-trigger"
                          triggerDataAttributes={
                            checksAttention !== undefined
                              ? { "data-tone": checkInfo.tone, "data-status": checksAttention.tone }
                              : { "data-tone": checkInfo.tone }
                          }
                          triggerLabel={`Checks for ${label}: ${checkInfo.summary}`}
                        />
                      ) : (
                        <>
                          {checksChip.state === undefined ? null : (
                            <PullRequestCheckStatusIcon size={16} state={checksChip.state} />
                          )}
                          {checksChip.label}
                        </>
                      )}
                    </span>
                  )}
                  {review === undefined ? null : (
                    <span
                      className="pr-page__fact"
                      data-fact="review"
                      data-lead={reviewLeads ? "true" : undefined}
                      data-status={reviewLeads ? attention.tone : undefined}
                      data-tone={review.tone}
                    >
                      {review.label}
                    </span>
                  )}
                  {row.additions === undefined || row.deletions === undefined ? null : (
                    <span className="pr-page__fact" data-fact="lines">
                      <DiffStat additions={row.additions} deletions={row.deletions} />
                    </span>
                  )}
                </div>
                {hasActions ? (
                  <div className="pr-page__row-actions">
                    {props.onTogglePin === undefined ? null : (
                      <OctantIconButton
                        aria-pressed={pinned}
                        className="pr-page__row-pin"
                        data-pinned={pinned ? "true" : undefined}
                        label={pinned ? `Unpin ${label}` : `Pin ${label}`}
                        onClick={() => props.onTogglePin?.(rowKey)}
                        variant={pinned ? "secondary" : "ghost"}
                      >
                        <Pin aria-hidden="true" size={16} />
                      </OctantIconButton>
                    )}
                    {watch}
                    {pullRequestActions === undefined ? null : (
                      <PullRequestMoreMenu
                        pullRequest={identity}
                        title={row.title}
                        triggerClassName={ROW_MORE_TRIGGER}
                        triggerLabel={`More for ${label}`}
                      />
                    )}
                  </div>
                ) : null}
              </div>
            ) : null}
          </>
        );
        const liProps = {
          className: "pr-page__watch-row",
          "data-selected": selected ? "true" : undefined,
          "data-stack-join": stackJoin(stackItems, index),
          style: { "--pr-lead-chars": leadChars } as CSSProperties,
        };
        if (pullRequestActions === undefined) {
          return (
            <li {...liProps} key={rowKey}>
              {rowBody}
            </li>
          );
        }
        return (
          <PullRequestContextMenu
            key={rowKey}
            pullRequest={identity}
            render={<li {...liProps} />}
            title={row.title}
          >
            {rowBody}
          </PullRequestContextMenu>
        );
      })}
    </WorkList>
  );
}

/** "…" is a row action like Pin and Babysit beside it: the 28px ghost icon button. */
const ROW_MORE_TRIGGER = `${octantButtonClassName({ variant: "ghost", size: "icon" })} pr-page__row-more`;

function stateGlyph(row: CodeProjectPullRequestRow): WorkListState {
  return pullRequestRowStateMark(row);
}

/** The title and metadata open the pull request independently of its actions. */
const PullRequestRow = memo(function PullRequestRow(props: {
  readonly host: string | undefined;
  readonly row: CodeProjectPullRequestRow;
  readonly rowKey: string;
  readonly pinned: boolean;
  readonly selected: boolean;
  readonly stack: PullRequestStackPlace | undefined;
  readonly qualifyRepository: boolean;
  readonly onSelect: (key: string) => void;
}) {
  const { row, stack } = props;
  const placement = useDockBarPlacement();
  const stackSentence =
    stack === undefined ? undefined : `${stackPlaceSentence(stack, row.forge)}.`;
  const parts = pullRequestStatusParts(row);
  const sentence = parts.map((part) => part.text).join(" ");
  const branches = `${row.headBranch} → ${row.baseBranch}`;
  const linked = row.linkedThreads.map((thread) => thread.title).join(", ");
  const progress = babysitProgress(row);
  return (
    <WorkListRow
      author={row.author}
      // The branches and every fact the one word leaves out are text for a
      // screen reader, and the whole row opens them as a tooltip on hover and
      // on keyboard focus, so none of it is pointer-only.
      description={[sentence, `${branches}.`, stackSentence]
        .filter((part) => part !== undefined)
        .join(" ")}
      extras={
        <>
          {props.host === undefined ? null : <span className="work-list__host">{props.host}</span>}
          {stack === undefined ? null : (
            // The description says the place in words.
            <span aria-hidden="true" className="work-list__stack">
              <Layers size={16} />
              {stackPlaceWords(stack)}
            </span>
          )}
          {row.linkedThreads.length === 0 ? null : (
            <span className="work-list__linked" title={`Linked: ${linked}`}>
              <Link aria-hidden="true" size={16} />
              <span className="sr-only">Linked: {linked}</span>
            </span>
          )}
          {props.pinned ? (
            <span className="work-list__linked" title="Pinned">
              <Pin aria-hidden="true" size={16} />
              <span className="sr-only">Pinned</span>
            </span>
          ) : null}
          {progress === undefined ? null : <span className="work-list__meta-text">{progress}</span>}
        </>
      }
      id={props.rowKey}
      number={row.number}
      {...(row.forge === undefined ? {} : { reference: pullRequestReference(row) })}
      onSelect={props.onSelect}
      repository={
        props.qualifyRepository
          ? `${row.repositoryOwner}/${row.repositoryName}`
          : row.repositoryName
      }
      selected={props.selected}
      selection="pressed"
      state={stateGlyph(row)}
      title={row.title}
      tooltipSide={placement === "side" ? "left" : "top"}
      tooltip={
        <span className="work-list__tooltip">
          <span>
            {parts.map((part, index) => (
              <span key={part.text} {...part.attributes}>
                {index > 0 ? " " : ""}
                {part.text}
              </span>
            ))}
          </span>
          {props.host === undefined ? null : <span>{props.host}</span>}
          <span>{branches}</span>
          {stackSentence === undefined ? null : <span>{stackSentence}</span>}
        </span>
      }
      updatedAt={row.updatedAt}
    />
  );
});

const PULL_LINK = /github\.com\/([^/\s]+)\/([^/\s]+)\/pull\/(\d+)/i;

/** A pasted pull-request link narrows the list to the one it names. */
function pullRequestLink(
  text: string,
): { readonly owner: string; readonly name: string; readonly number: number } | undefined {
  const match = PULL_LINK.exec(text);
  const [, owner, name, number] = match ?? [];
  if (owner === undefined || name === undefined || number === undefined) return undefined;
  return { owner, name, number: Number(number) };
}

function isLinkedRow(
  row: CodeProjectPullRequestRow,
  link: { readonly owner: string; readonly name: string; readonly number: number },
): boolean {
  return (
    row.forge === undefined &&
    row.number === link.number &&
    row.repositoryOwner.toLowerCase() === link.owner.toLowerCase() &&
    row.repositoryName.toLowerCase() === link.name.toLowerCase()
  );
}

function pullRequestMatches(row: CodeProjectPullRequestRow, query: string): boolean {
  if (query === "") return true;
  return [
    row.title,
    row.author,
    row.headBranch,
    row.baseBranch,
    row.repositoryOwner,
    row.repositoryName,
    pullRequestReference(row),
    ...row.linkedThreads.map((thread) => thread.title),
  ].some((value) => value.toLocaleLowerCase().includes(query));
}

function backgroundRefreshStateFor(
  view: CodeProjectPullRequestView,
  projectId: CodeProjectPullRequestConnection["projectId"],
): CodeProjectPullRequestBackgroundRefreshState | undefined {
  return view.backgroundRefresh?.find(
    (candidate) => String(candidate.projectId) === String(projectId),
  );
}

/**
 * Only exceptional cadence states earn copy: an enabled cadence quietly doing
 * its job needs no banner, and "disabled" is already the toggle's own label.
 */
function backgroundRefreshCopy(
  state: CodeProjectPullRequestBackgroundRefreshState | undefined,
): string | undefined {
  if (state === undefined) return undefined;
  if (state.state === "unavailable") {
    return "Auto-refresh is unavailable: the GitHub CLI is missing or not authenticated.";
  }
  if (state.state === "backing-off") {
    return "Auto-refresh is backing off after a failed observation.";
  }
  return undefined;
}

export function truncationCopy(view: CodeProjectPullRequestView, dock: boolean): string {
  // The truncation bounds apply to the whole cached snapshot, but the dock
  // shows one Project. An unqualified "some pull requests were omitted" beside
  // that Project's rows reads as its own rows having been dropped from a list
  // that is still showing them, so the dock names the snapshot as the scope.
  const repositories = view.repositoriesTruncated
    ? dock
      ? " Some connected repositories in the snapshot were omitted after the preview bound of 25."
      : " Some connected repositories were omitted after the preview bound of 25."
    : "";
  const pullRequests = view.pullRequestsTruncated
    ? dock
      ? " Some of the snapshot's pull requests were omitted after the preview bound of 100."
      : " Some pull requests were omitted after the preview bound of 100."
    : "";
  return `${repositories}${pullRequests}`;
}

function PullRequestSignIn(props: {
  readonly host: string;
  readonly freshness?: CodeProjectPullRequestFreshness;
  readonly busy: boolean;
  readonly onRetry: () => void;
  /** Another forge's sign-in: its section name, sentence and command. */
  readonly label?: string;
  readonly line?: string;
  readonly command?: string | undefined;
}) {
  const command =
    props.line === undefined ? `gh auth login --hostname ${props.host}` : props.command;
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  async function copyCommand() {
    if (command === undefined) return;
    try {
      await navigator.clipboard.writeText(command);
      setCopy("copied");
    } catch {
      setCopy("failed");
    }
  }
  const name = props.label ?? `GitHub access on ${props.host}`;
  return (
    <section className="pr-page__sign-in" aria-label={name}>
      <div className="pr-page__sign-in-head">
        <strong className="pr-page__sign-in-name">{name}</strong>
        <OctantButton
          disabled={props.busy}
          onClick={props.onRetry}
          size="sm"
          type="button"
          variant="secondary"
        >
          {props.busy ? "Retrying…" : "Retry"}
        </OctantButton>
      </div>
      <div className="pr-page__sign-in-line" role="status">
        {props.line ??
          (props.host === "github.com"
            ? "Check the GitHub CLI connection to github.com. Sign in if needed, then retry."
            : `Sign in to ${props.host} in a terminal, then retry.`)}
        {props.freshness?.lastSuccessfulRefreshAt === undefined
          ? null
          : ` Last successful refresh ${formatUpdatedAt(props.freshness.lastSuccessfulRefreshAt)}.`}
        {props.freshness?.retryAfter === undefined
          ? null
          : ` Retry after ${formatUpdatedAt(props.freshness.retryAfter)}.`}
      </div>
      {command === undefined ? null : (
        <div className="pr-page__sign-in-command">
          <code>{command}</code>
          <OctantIconButton
            label={copy === "copied" ? "Copied" : "Copy command"}
            onClick={() => void copyCommand()}
            type="button"
          >
            {copy === "copied" ? (
              <Check aria-hidden="true" size={16} />
            ) : (
              <Copy aria-hidden="true" size={16} />
            )}
          </OctantIconButton>
        </div>
      )}
      {copy === "failed" ? (
        <OctantAlert layout="row" tone="warning">
          Could not copy. Select the command above to copy it manually.
        </OctantAlert>
      ) : null}
    </section>
  );
}

/**
 * The newest of several Projects' refreshes: fresh when any is, otherwise
 * stale when any failed, otherwise not yet checked.
 */
function newestFreshness(
  freshnesses: ReadonlyArray<CodeProjectPullRequestFreshness>,
): CodeProjectPullRequestFreshness | undefined {
  const newest = (status: CodeProjectPullRequestFreshness["status"]) =>
    freshnesses
      .filter((freshness) => freshness.status === status)
      .toSorted((a, b) =>
        (b.lastSuccessfulRefreshAt ?? "").localeCompare(a.lastSuccessfulRefreshAt ?? ""),
      )[0];
  return newest("fresh") ?? newest("stale") ?? newest("empty");
}

export function freshnessCopy(freshness: CodeProjectPullRequestFreshness): string {
  if (freshness.status === "empty") {
    return freshness.lastSuccessfulRefreshAt === undefined
      ? "No GitHub snapshot yet. Refresh a connected Project to load active pull requests."
      : `Updated ${relativeTimeLabel(freshness.lastSuccessfulRefreshAt)}`;
  }
  if (freshness.status === "fresh") {
    return freshness.lastSuccessfulRefreshAt === undefined
      ? "Snapshot is fresh."
      : // Seconds precision on "when did this last refresh" is detail nobody
        // acts on; the exact time is a hover away on every row. The words are
        // the ones Issues and Linear put in their headers.
        `Updated ${relativeTimeLabel(freshness.lastSuccessfulRefreshAt)}`;
  }
  const reason =
    freshness.staleReason === "rate-limited"
      ? "GitHub rate-limited the last refresh"
      : freshness.staleReason === "timeout"
        ? "The last refresh timed out"
        : freshness.staleReason === "malformed"
          ? "The last refresh returned unreadable output"
          : "The last refresh failed";
  const last =
    freshness.lastSuccessfulRefreshAt === undefined
      ? ""
      : ` Last success ${formatUpdatedAt(freshness.lastSuccessfulRefreshAt)}.`;
  const retry =
    freshness.retryAfter === undefined
      ? ""
      : ` Retry after ${formatUpdatedAt(freshness.retryAfter)}.`;
  if (freshness.staleReason === "github-signed-out")
    return "The Project’s GitHub login is signed out or unavailable.";
  if (freshness.staleReason === "disconnected") {
    return `GitHub access is unavailable. Check the GitHub CLI connection, then refresh.${last}${retry}`;
  }
  return `${reason}.${last}${retry} Cached results remain visible until a refresh succeeds.`;
}

/** The list's own count, then how many rows a search left of it. */
export function searchCountCopy(
  freshness: CodeProjectPullRequestFreshness,
  total: number,
  matching: number,
): string {
  const matches = matching === 0 ? "none match" : `${String(matching)} match`;
  return `${pullRequestCountCopy(freshness, total)} · ${matches}`;
}

export function pullRequestCountCopy(
  freshness: CodeProjectPullRequestFreshness,
  count: number,
): string {
  if (freshness.status === "empty" && freshness.lastSuccessfulRefreshAt === undefined) {
    // The start screen's caveat uses these words, so the two never disagree
    // on whether GitHub has been checked.
    return "Pull requests have not been checked yet";
  }
  if (freshness.status === "stale") {
    if (count === 0) return "No cached pull requests";
    return count === 1 ? "1 cached pull request" : `${String(count)} cached pull requests`;
  }
  return count === 1 ? "1 pull request" : `${String(count)} pull requests`;
}

export function projectEmptyCopy(freshness: CodeProjectPullRequestFreshness): string {
  if (freshness.status === "empty") {
    return freshness.lastSuccessfulRefreshAt === undefined
      ? "Not refreshed yet. Refresh this Project to load pull requests."
      : "No open or draft pull requests.";
  }
  if (freshness.status === "stale") return "No cached pull requests for this Project.";
  return "No open or draft pull requests.";
}

/** On the page, the box every page's empty state stands in; a pane centres its own. */
function EmptyPlace(props: { readonly dock: boolean; readonly children: ReactNode }) {
  return props.dock ? props.children : <div className="surface-page-empty">{props.children}</div>;
}

/** How a repository gets the remote the page asks for, whoever does it. */
const ADD_REMOTE =
  "Run git remote add origin with its address in the repository, or ask an agent to, then refresh.";

/** Names the Projects that have no remote to list from, up to the two a title holds. */
function noRemoteCopy(
  names: ReadonlyArray<string>,
  gitlabShown: boolean,
): { readonly title: string; readonly detail: string } {
  const remote = gitlabShown ? "GitHub or GitLab remote" : "GitHub remote";
  const [first, second] = names;
  if (names.length <= 1) {
    return {
      title: `${first ?? "This Project"} has no ${remote}`,
      detail: `Its pull requests show here once its repository has one. ${ADD_REMOTE}`,
    };
  }
  if (names.length === 2) {
    return {
      title: `${first} and ${second} have no ${remote}`,
      detail: `Their pull requests show here once their repositories have one. ${ADD_REMOTE}`,
    };
  }
  const more = names.length - NAMED_PROJECTS;
  const named = more > 0 ? names.slice(0, NAMED_PROJECTS) : names.slice(0, -1);
  const last = more > 0 ? `${String(more)} more` : names.at(-1);
  return {
    title: `None of your ${String(names.length)} Projects has a ${remote}`,
    detail: `${named.join(", ")} and ${last}. Their pull requests show here once their repositories have one. ${ADD_REMOTE}`,
  };
}

/** The one sentence a list with nothing in it says about what will fill it. */
function listEmptyCopy(freshness: CodeProjectPullRequestFreshness): string {
  if (freshness.status === "empty" && freshness.lastSuccessfulRefreshAt === undefined) {
    return "Open and draft pull requests will list here once a Project is refreshed.";
  }
  return "No open or draft pull requests.";
}

function formatUpdatedAt(value: string): string {
  return absoluteTimeFormatter.format(value);
}

import { projectPullRequestKey, pullRequestRef } from "./projectPullRequestKey";
export { projectPullRequestKey };
