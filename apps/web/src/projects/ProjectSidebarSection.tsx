import type { CoordinatorFilter } from "../shell/coordinatorFilter";
import { useTimestampFormat } from "../theme/ThemeSettingsProvider";
import { CoordinatorWorkerCounts } from "./ProjectThreadList";
import {
  NO_THREAD_ROW_STATE,
  sidebarThreadStatusIcon,
  threadRowState,
  threadRowTime,
} from "./threadRowState";
import { useThreadRowEnvironment, useWorkingRowLine } from "./useWorkingRowLine";
import { liveStepWords } from "./liveStepWords";
import { serverCodeProjectFor, useServerCodeProjects } from "./serverProjectEntries";
import type { SidebarRowPreviewThread } from "../settings/SidebarRowLayoutDialog";
import { ThreadRowAskContext } from "./threadRowAsk";
import { SidebarPendingRequestsContext } from "./sidebarPendingRequests";
import { OctantCollapsible } from "../ui/base/OctantCollapsible";
import type {
  ProjectAvailability,
  ProjectColor,
  ProjectId,
  ProjectSummary,
} from "@octant/contracts/projects";
import type { ContextHealth } from "@octant/contracts/context";
import {
  DEFAULT_SIDEBAR_ROW_PROPERTIES,
  type ProjectViewSwitcherPresentation,
  type SidebarRowLayouts,
  type SidebarRowProperties,
} from "@octant/contracts/shell";
import {
  Box,
  Briefcase,
  Bug,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Clock,
  Code,
  Flag,
  Folder,
  Folders,
  FolderTree,
  History,
  ListChecks,
  Layers,
  Filter,
  ListTree,
  Ellipsis,
  Plus,
  Rocket,
  Sparkles,
  SquarePen,
  Star,
  Terminal,
  X,
  type IconComponent,
} from "../ui/icons";
import {
  groupProjectsForView,
  matchingSidebarRowLayoutPreset,
  resolveSidebarRowLayouts,
  setSidebarRowProviderVisibility,
  sidebarRowLayoutHasField,
  sidebarRowPropertiesFromLayouts,
  sortProjectsForView,
} from "@octant/domain";
import { ContextHealthWarning } from "../context/ContextHealthWarning";
import {
  PROJECT_COLOR_MENU_ITEMS,
  ProjectTile,
  projectColorFromMenuValue,
  projectColorMenuValue,
} from "./ProjectTile";
import { ProjectIcon } from "./ProjectIcon";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantContextMenu } from "../ui/base/OctantContextMenu";
import { RAIL_PROJECT_LIMIT } from "../shell/SidebarRail";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantField, OctantFieldLabel } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantToast } from "../ui/base/OctantToast";
import {
  OctantMenu,
  OctantMenuCheckboxItem,
  OctantMenuGroup,
  OctantMenuGroupLabel,
  OctantMenuItem as OctantMenuActionItem,
  OctantMenuPopup,
  OctantMenuPortal,
  OctantMenuPositioner,
  OctantMenuRadioGroup,
  OctantMenuRadioItem,
  OctantMenuRoot,
  OctantMenuSeparator,
  OctantMenuTrigger,
  type OctantMenuItem,
} from "../ui/base/OctantMenu";
import {
  ALL_CODE_PROJECTS_VIEW_ID,
  ALL_CODE_PROJECTS_VIEW_NAME,
  CODE_PROJECT_VIEW_COLORS,
  CODE_PROJECT_VIEW_ICONS,
  DEFAULT_CODE_PROJECT_VIEW_COLOR,
  DEFAULT_CODE_PROJECT_VIEW_ICON,
  createCodeProjectView,
  createCodeProjectViewId,
  deleteCodeProjectView,
  filterProjectViewThreads,
  filterProjectsForView,
  normalizeProjectViewFilters,
  projectViewActivityRangeError,
  projectViewFiltersFor,
  readProjectViewPreferences,
  readProjectViewState,
  selectCodeProjectView,
  updateCodeProjectView,
  updateCodeProjectViewFilters,
  visibleCodeProjects,
  writeProjectViewPreferences,
  writeProjectViewState,
  type CodeProjectView,
  type CodeProjectViewColor,
  type CodeProjectViewIcon,
  type CodeProjectViewInput,
  type CodeProjectViewState,
  type ProjectViewEnvironment,
  type ProjectViewFilters,
  type ProjectViewMode,
} from "../code/codeProjectViewModel";
import {
  SidebarRowLayoutContext,
  SidebarRowPropertiesContext,
  useSidebarRowLayout,
  useSidebarRowProperties,
  type SidebarRowPropertyView,
} from "../shell/sidebarRowProperties";
import {
  EARLIER_ACTIVITY_GROUP_ID,
  buildSidebarActivityView,
  readFoldedStatusGroups,
  writeFoldedStatusGroups,
  buildSidebarStatusView,
  flattenSidebarStatusView,
  readThreadArrangement,
  resolveThreadArrangement,
  writeThreadArrangement,
  type SidebarThreadArrangement,
  type SidebarActivityMode,
  type SidebarActivityThread,
} from "../shell/activityViewModel";
import {
  threadRowActivity,
  threadRowStatusInput,
  type ChatThreadNavigationItem,
} from "../shell/navigationModel";
import {
  describeSidebarProjectStatus,
  rollUpSidebarProjectStatus,
  SIDEBAR_THREAD_STATUS_LABEL,
  SIDEBAR_THREAD_STATUS_ORDER,
} from "@octant/domain/sidebar-thread-status-policy";
import { groupThreadsByProject, nestFollowUpThreads } from "./projectThreadGrouping";
import { listedProjects } from "./scratchProject";
import { FollowUpLineageContext } from "../followUps/followUpLineage";
import { lineageParentTitle } from "./threadLineage";
import {
  ProjectThreadList,
  ThreadRowInfoPopup,
  ProjectThreadRows,
  ProjectThreadStatus,
  threadRowAgeFact,
  hasInlineActions,
  ThreadRowContextMenu,
  THREAD_VIRTUALIZATION_THRESHOLD,
  VirtualThreadRows,
} from "./ProjectThreadList";
import { useMinuteClock } from "./minuteClock";
import { SidebarThreadRowContent, sidebarThreadRowLabel } from "./SidebarThreadRowContent";
import { threadRowMenuIsEmpty, type ThreadRowActions } from "./ThreadRowMenu";
import {
  createSidebarSelectionStore,
  SidebarSelectionContext,
  sidebarSelectionKeyDown,
} from "./sidebarSelection";
import {
  morePullRequestsThanTheFirst,
  NO_THREAD_ROW_COUNTS,
  threadRowCounts,
} from "./threadRowPullRequests";
import { SidebarThreadTabsContext } from "../shell/sidebarThreadTabs";
import { SidebarThreadDragContext } from "../shell/useWorkspaceTabDrag";
import { threadRowFileDrop } from "./sidebarRowDrop";
import { LazyPartBoundary } from "../shell/windowNotice";
import { AddRepositoryToComputerContext } from "./addRepositoryToComputerContext";
import type { ProjectViewFilterKit } from "./ProjectViewFilterMenuItems";
import type { ProjectActionsMenuProps } from "./ProjectActionsMenuItems";
import type { ThreadFoldersController } from "./useThreadFolders";
import {
  createContext,
  lazy,
  memo,
  Suspense,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

const EMPTY_LINEAGE_THREADS: ReadonlyArray<ChatThreadNavigationItem> = [];

type ThreadGroupId = "recents" | "all" | "unfiled";

/** Work-only empty-state hint when the other visible mode already has Projects. */
const ProjectActionsMenuItems = lazy(() =>
  import("./ProjectActionsMenuItems").then((module) => ({
    default: module.ProjectActionsMenuItems,
  })),
);

const ProjectViewFilterMenuItems = lazy(() =>
  import("./ProjectViewFilterMenuItems").then((module) => ({
    default: module.ProjectViewFilterMenuItems,
  })),
);

const SidebarRowLayoutDialog = lazy(() =>
  import("../settings/SidebarRowLayoutDialog").then((module) => ({
    default: module.SidebarRowLayoutDialog,
  })),
);

const DeferredThreadFolderList = lazy(() =>
  import("./ThreadFolderList").then((module) => ({ default: module.ThreadFolderList })),
);

const DeferredThreadFolderProposalCard = lazy(() =>
  import("./ThreadFolderProposalCard").then((module) => ({
    default: module.ThreadFolderProposalCard,
  })),
);

const ThreadFoldersEnabledContext = createContext(false);

export interface ThreadFoldersSidebarBinding {
  readonly controller: ThreadFoldersController;
  readonly agentProposalsEnabled: boolean;
  readonly onAskAgentToOrganize?: () => void;
}

/** What the filter items read that the sidebar also holds, handed in so the items import none of it. */
const PROJECT_VIEW_FILTER_KIT: ProjectViewFilterKit = {
  normalizeFilters: normalizeProjectViewFilters,
  statusOrder: SIDEBAR_THREAD_STATUS_ORDER,
  statusLabel: SIDEBAR_THREAD_STATUS_LABEL,
  ThreadListViewGroup,
};

interface OtherModeProjectsHint {
  readonly message: string;
  readonly actionLabel: string;
  readonly onSwitch: () => void;
}

/** Thread rows a Project or the Chats group shows before folding behind Show more. */
const SIDEBAR_THREAD_LIMIT = 8;
type ProjectSort = "manual" | "updated" | "name";

const CODE_PROJECT_VIEW_ICON_COMPONENTS: Readonly<Record<CodeProjectViewIcon, IconComponent>> = {
  folder: Folder,
  code: Code,
  terminal: Terminal,
  box: Box,
  layers: Layers,
  rocket: Rocket,
  star: Star,
  flag: Flag,
  bug: Bug,
  briefcase: Briefcase,
  sparkles: Sparkles,
};

const CODE_PROJECT_VIEW_ICON_LABELS: Readonly<Record<CodeProjectViewIcon, string>> = {
  folder: "Folder",
  code: "Code",
  terminal: "Terminal",
  box: "Box",
  layers: "Layers",
  rocket: "Rocket",
  star: "Star",
  flag: "Flag",
  bug: "Bug",
  briefcase: "Briefcase",
  sparkles: "Sparkles",
};

const CODE_PROJECT_VIEW_COLOR_LABELS: Readonly<Record<CodeProjectViewColor, string>> = {
  neutral: "Neutral",
  red: "Red",
  orange: "Orange",
  yellow: "Yellow",
  green: "Green",
  teal: "Teal",
  blue: "Blue",
  purple: "Purple",
  pink: "Pink",
};

function CodeProjectViewGlyph(props: {
  readonly color: CodeProjectViewColor;
  readonly icon: CodeProjectViewIcon;
}) {
  const Icon = CODE_PROJECT_VIEW_ICON_COMPONENTS[props.icon];
  return (
    <span className="code-project-views__glyph" data-view-color={props.color}>
      <Icon aria-hidden="true" size={16} />
    </span>
  );
}

/**
 * A search/filter that hides every thread is a view state, not a deletion —
 * this explains that explicitly rather than leaving "no matching threads" to
 * read as data loss.
 */
const FILTERED_THREADS_EMPTY_MESSAGE = "No threads match. Nothing was deleted. Clear the filters.";

/** Why Pin to rail is disabled once the rail holds as many Projects as it draws. */
const RAIL_FULL_REASON = `The rail holds ${RAIL_PROJECT_LIMIT} Projects`;

const PROJECT_SORT_ITEMS: ReadonlyArray<OctantMenuItem> = [
  {
    description: "Keep your saved Project order",
    icon: <ListTree aria-hidden="true" size={16} />,
    label: "Manual order",
    value: "manual",
  },
  {
    description: "Most recently changed first",
    icon: <Clock aria-hidden="true" size={16} />,
    label: "Last updated",
    value: "updated",
  },
  {
    description: "Project name",
    icon: <Folder aria-hidden="true" size={16} />,
    label: "Alphabetical",
    value: "name",
  },
];

export interface ProjectSidebarSectionProps {
  readonly hiddenProjectWorkers?: ReadonlyMap<
    string,
    NonNullable<ChatThreadNavigationItem["hiddenWorkers"]>
  >;
  readonly activeProjectId?: ProjectId;
  readonly activeThreadId?: string;
  readonly openThreadIds?: ReadonlyArray<string>;
  readonly archivedProjects: ReadonlyArray<ProjectSummary>;
  readonly availabilityByProject: ReadonlyMap<ProjectId, ProjectAvailability>;
  /**
   * Each Project's last known context health. A Project the window has never
   * planned context for is simply absent: an unmeasured Project must not read
   * as a healthy one, and it must not read as a warning either.
   */
  readonly contextHealthByProject?: ReadonlyMap<ProjectId, ContextHealth>;
  /** Absent leaves the health mark out; nothing else can act on it here. */
  readonly onOpenContextHealth?: (projectId: ProjectId, opener: HTMLElement) => void;
  /** Requests a visible, keyboard-reachable complete thread list for a Project Overview action. */
  readonly expandProjectThreadsRequest?: Readonly<{
    readonly projectId: ProjectId;
    readonly sequence: number;
  }>;
  readonly onArchive: (projectId: ProjectId) => void;
  /** Absent when the host cannot accept a colour change, which hides the Colour choice. */
  readonly onColorChange?: (projectId: ProjectId, color: ProjectColor | null) => void;
  readonly onMove: (projectId: ProjectId, pinned: boolean) => void;
  readonly onNewChatInProject?: (projectId: ProjectId) => void;
  readonly onNewThreadInProject?: (projectId: ProjectId) => void;
  /** New coordinator in a Code Project's menu; absent outside Code. */
  readonly onNewCoordinatorInProject?: (projectId: ProjectId) => void;
  readonly newThreadVerb?: "chat" | "thread";
  readonly onReorder: (
    projectId: ProjectId,
    pinned: boolean,
    beforeProjectId?: ProjectId,
    afterProjectId?: ProjectId,
  ) => void;
  readonly onRestore: (projectId: ProjectId) => void;
  readonly onAddProject?: () => void;
  readonly addProjectLabel?: "chat-project" | "folder";
  readonly onProjectOpen: (project: ProjectSummary) => void;
  readonly onSelectThread?: (threadId: string) => void;
  /** What a thread row offers on right-click. Absent leaves the rows without a menu. */
  readonly threadActions?: ThreadRowActions;
  /** Absent when the host cannot accept a thread rename, which hides the affordance. */
  readonly onRenameThread?: (threadId: string, title: string) => void;
  readonly projects: ReadonlyArray<ProjectSummary>;
  readonly unfiledLabel?: "No Project" | "Unfiled" | "Recents" | "Chats";
  readonly threads?: ReadonlyArray<ChatThreadNavigationItem>;
  readonly threadGroups?: Readonly<Record<ThreadGroupId, ReadonlyArray<ChatThreadNavigationItem>>>;
  readonly threadStatus?: "loading" | "ready" | "unavailable";
  readonly threadErrorMessage?: string;
  readonly onRetryThreads?: () => void;
  readonly projectViewsEnabled?: boolean;
  readonly projectViewsMode?: ProjectViewMode;
  readonly projectViewSwitcherPresentation?: ProjectViewSwitcherPresentation;
  /**
   * Saves the views' presentation from the filter menu, so switching between
   * a dropdown and buttons does not need a trip to Settings. Absent hides the
   * choice there.
   */
  readonly onProjectViewSwitcherPresentationChange?: (
    presentation: ProjectViewSwitcherPresentation,
  ) => void;
  /**
   * Pinning a Project to the icon rail. Absent hides the menu item, as in
   * surfaces that draw no rail.
   */
  readonly railPins?: {
    readonly pinnedIds: ReadonlySet<string>;
    readonly onChange: (projectId: ProjectId, pinned: boolean) => void;
  };
  /**
   * Which facts a thread row may show. The host-backed shell settings own the
   * choice; the sidebar only reads it. Absent keeps each view's defaults.
   */
  readonly rowProperties?: SidebarRowProperties;
  /** Publishes an edited record; only the view the person edited changes. */
  readonly onRowPropertiesChange?: (next: SidebarRowProperties) => void;
  /** Slot-based layouts for Projects and Activity/Status rows; absent derives from rowProperties. */
  readonly rowLayouts?: SidebarRowLayouts;
  /** Whether provider icons are enabled in shell settings, used when deriving from rowProperties. */
  readonly showThreadProviderIcons?: boolean;
  /** Publishes an edited slot layout record. */
  readonly onRowLayoutsChange?: (next: SidebarRowLayouts) => void;
  /** Authoritative host identity for a Project, when the server supplied it. */
  readonly projectViewEnvironments?: ReadonlyMap<string, ProjectViewEnvironment>;
  /** Authoritative host catalog; only these names appear in the filter. */
  readonly projectViewEnvironmentOptions?: ReadonlyArray<ProjectViewEnvironment>;
  readonly now?: Date;
  readonly activityMode?: SidebarActivityMode;
  readonly coordinatorFilter?: CoordinatorFilter | undefined;
  /**
   * Reports which Projects the active view shows, so the sidebar's search
   * looks where the list does: absent while every Project and the threads
   * filed in none are shown.
   */
  readonly onSearchScopeChange?: (projectIds: ReadonlyArray<string> | undefined) => void;
  /**
   * Asks the list to show a view from outside it: Home's running card opening
   * the Activity feed, or the Settled group. A new sequence repeats the ask.
   */
  readonly listRequest?: Readonly<{
    readonly view: "activity" | "completed";
    readonly sequence: number;
  }>;
  /**
   * Work-only: when this sidebar has no Projects of its own but another mode
   * does, replace the blank "No Projects yet" line. The section does not
   * count the other mode's Projects; the window already holds that fact.
   */
  readonly otherModeProjectsHint?: OtherModeProjectsHint;
  /**
   * Whether Status groups its rows under headings (Settings › Sidebar).
   * Absent or off, Status is one run of rows.
   */
  readonly statusHeadings?: boolean;
  /**
   * Opt-in sidebar thread folders controller and actions. Absent when
   * Settings › Sidebar › Thread folders is off, keeping the sidebar identical.
   */
  readonly threadFolders?: ThreadFoldersSidebarBinding;
}

/** The scrolling list and the pinned groups are one keyboard sequence. */
function moveActivityFocus(event: KeyboardEvent<HTMLElement>): void {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
    return;
  if (!["Home", "End", "ArrowUp", "ArrowDown"].includes(event.key)) return;
  const target = event.target;
  if (!(target instanceof HTMLElement) || !event.currentTarget.contains(target)) return;
  const controls = [
    ...event.currentTarget.querySelectorAll<HTMLElement>(
      "button[data-thread-id], .activity-nav__fold, .project-shelf > summary",
    ),
  ].filter(
    (control) => !control.matches(":disabled, details:not([open]) button, [inert] *, [hidden] *"),
  );
  const index = controls.indexOf(target);
  if (index < 0) return;
  const next =
    event.key === "Home"
      ? controls[0]
      : event.key === "End"
        ? controls.at(-1)
        : controls[index + (event.key === "ArrowUp" ? -1 : 1)];
  if (next === undefined) return;
  event.preventDefault();
  next.focus();
}

/** The sidebar's list, with the selection its rows share. */
export function ProjectSidebarSection(props: ProjectSidebarSectionProps) {
  const [selection] = useState(createSidebarSelectionStore);
  return (
    <SidebarSelectionContext.Provider value={selection}>
      <ProjectSidebarList {...props} />
    </SidebarSelectionContext.Provider>
  );
}

function ProjectSidebarList(props: ProjectSidebarSectionProps) {
  const selection = useContext(SidebarSelectionContext);
  const drag = useContext(SidebarThreadDragContext);
  const [projectSort, setProjectSort] = useState<ProjectSort>("manual");
  const [collapsedProjects, setCollapsedProjects] = useState<ReadonlySet<ProjectId>>(
    () => new Set(),
  );
  const [focusedProjectThreads, setFocusedProjectThreads] = useState<ProjectId>();
  const [projectViewState, setProjectViewState] = useState(() =>
    props.projectViewsEnabled === true
      ? readProjectViewState(props.projectViewsMode ?? "code")
      : undefined,
  );
  const [allProjectsPreferences, setAllProjectsPreferences] = useState(() =>
    props.projectViewsEnabled === true
      ? readProjectViewPreferences(props.projectViewsMode ?? "code")
      : undefined,
  );
  const [projectViewEditor, setProjectViewEditor] = useState<
    { readonly mode: "create" } | { readonly mode: "edit"; readonly viewId: string } | undefined
  >();
  const activityMode = props.activityMode ?? "chat";
  const [filterRangeOpen, setFilterRangeOpen] = useState(false);
  const [rowCustomizerView, setRowCustomizerView] = useState<SidebarRowPropertyView | undefined>();
  const [rawArrangement, setArrangement] = useState(() =>
    readThreadArrangement(undefined, globalThis, activityMode),
  );
  const threadFoldersEnabled = props.threadFolders !== undefined;
  const arrangement = resolveThreadArrangement(rawArrangement, threadFoldersEnabled);
  const foldersView = threadFoldersEnabled && arrangement === "folders";
  // The feed, Status, and Folders are flat/folder lists; only the Project tree nests by Project.
  const activityView = arrangement !== "projects";
  const rowProperties = props.rowProperties ?? DEFAULT_SIDEBAR_ROW_PROPERTIES;
  const resolvedRowLayouts = useMemo(
    () =>
      resolveSidebarRowLayouts({
        sidebarRowLayouts: props.rowLayouts,
        sidebarRowProperties: rowProperties,
        showThreadProviderIcons: props.showThreadProviderIcons ?? true,
      }),
    [props.rowLayouts, rowProperties, props.showThreadProviderIcons],
  );
  // Activity and Status share a saved layout. Only the uncustomised feed
  // gives the title a full line between the Project and the execution details.
  const feedLayout = useMemo(() => {
    const layout = resolvedRowLayouts.activity;
    if (arrangement !== "activity") return undefined;
    // The editor saves both views at once. A change in Projects or a
    // hidden provider mark leaves the default Activity arrangement intact.
    const withProvider = setSidebarRowProviderVisibility(resolvedRowLayouts, true);
    if (matchingSidebarRowLayoutPreset(withProvider.activity, "activity") !== "default")
      return undefined;
    const { top, middle } = layout.lines;
    return {
      rowHeight: layout.rowHeight,
      showLocalEnvironment: true,
      lines: {
        top: [
          ...middle.filter(
            (item) =>
              item.kind === "field" &&
              (item.field === "project-icon" || item.field === "project-name"),
          ),
          ...top.filter((item) => item.kind === "spacer" || item.field === "time-and-status"),
        ],
        middle: top.filter((item) => item.kind === "field" && item.field === "title"),
        bottom: middle.filter(
          (item) =>
            item.kind === "spacer" ||
            (item.field !== "project-icon" && item.field !== "project-name"),
        ),
      },
    };
  }, [arrangement, resolvedRowLayouts]);
  const handleRowLayoutsChange = (next: SidebarRowLayouts): void => {
    if (props.onRowLayoutsChange !== undefined) {
      props.onRowLayoutsChange(next);
      return;
    }
    props.onRowPropertiesChange?.(sidebarRowPropertiesFromLayouts(next));
  };
  const canCustomizeRows =
    props.onRowLayoutsChange !== undefined || props.onRowPropertiesChange !== undefined;
  // Snoozed and put-away threads leave the Project groups for their own
  // shelves at the foot of the list; view filters never reach
  // them, so a rested thread is exactly where the person put it.
  const everyListedThread = props.threadGroups?.all ?? props.threads;
  const listedThreads = everyListedThread?.filter((thread) => thread.shelf === undefined);
  const snoozedThreads = everyListedThread?.filter((thread) => thread.shelf === "snoozed") ?? [];
  const completedThreads =
    everyListedThread?.filter((thread) => thread.shelf === "completed") ?? [];
  const unfiledLabel = props.unfiledLabel ?? "No Project";
  const [unfiledCollapsed, setUnfiledCollapsed] = useState(false);
  const unfiledThreadsId = useId();
  const unfiledExpanded = !unfiledCollapsed;
  const onSelectThread = props.onSelectThread;
  // Scratch-folder Work Projects are never shown as Project rows; omitting them
  // here lets their threads group cleanly under the single No Project row.
  const listedActiveProjects = useMemo(() => listedProjects(props.projects), [props.projects]);
  const listedArchivedProjects = useMemo(
    () => listedProjects(props.archivedProjects),
    [props.archivedProjects],
  );
  const projectNames = useMemo(
    () =>
      new Map(
        [...listedActiveProjects, ...listedArchivedProjects].map((project) => [
          String(project.id),
          project.name,
        ]),
      ),
    [listedActiveProjects, listedArchivedProjects],
  );
  /** Resolves the Project name shown in a thread row's hover info card. */
  const projectNameForThread = (thread: ChatThreadNavigationItem): string =>
    thread.projectId === undefined
      ? unfiledLabel
      : (projectNames.get(thread.projectId) ?? unfiledLabel);
  const currentFilters =
    projectViewState === undefined || allProjectsPreferences === undefined
      ? undefined
      : projectViewFiltersFor(
          projectViewState,
          projectViewState.activeViewId,
          allProjectsPreferences,
        );
  // Environment, status and activity-window filters all hide threads
  // without deleting them. A status filter can match nothing legitimately —
  // ticking "Snooze ended" when no snooze has ended empties the list — and an
  // activity window can do the same, so each has to count here or that reader
  // gets a blank sidebar with no explanation. Lifecycle stays out on purpose:
  // an archived view's content is the archived Project rows themselves, so
  // calling it filtered would hide the rows — and their Restore action —
  // behind the empty message. An activity window on that same view must not
  // take their place either.
  const filteringThreads =
    props.coordinatorFilter?.active === true ||
    (currentFilters !== undefined &&
      (currentFilters.environmentIds.length > 0 ||
        (currentFilters.statuses?.length ?? 0) > 0 ||
        currentFilters.activity !== "all"));
  const threadsReady = props.threadStatus === undefined || props.threadStatus === "ready";
  // A saved view can filter and order on what threads are doing, so the rows it
  // reads carry their status facts alongside their timestamps. Rows keep every
  // field they already had, so everything downstream still reads them as rows.
  // Re-read each minute: a row stops being Limited when its reset passes,
  // without anything in the list changing.
  const minute = Math.floor(useMinuteClock() / 60_000);
  const statedThreads = useMemo(
    () =>
      listedThreads?.map((thread) => ({ ...thread, status: threadRowStatusInput(thread) })) ??
      undefined,
    [listedThreads, minute],
  );
  const timeFilteredThreads =
    currentFilters === undefined || statedThreads === undefined
      ? listedThreads
      : filterProjectViewThreads(statedThreads, currentFilters, props.now);
  const projectCandidates =
    props.projectViewsEnabled === true && projectViewState !== undefined
      ? filterProjectsForView(
          [...listedActiveProjects, ...listedArchivedProjects].map((project) => ({
            ...project,
            id: String(project.id),
          })),
          projectViewState,
          allProjectsPreferences,
          props.projectViewEnvironments,
        ).flatMap((visible) => {
          const match = [...listedActiveProjects, ...listedArchivedProjects].find(
            (project) => String(project.id) === visible.id,
          );
          return match === undefined ? [] : [match];
        })
      : listedActiveProjects;
  const visibleProjects =
    currentFilters === undefined
      ? projectCandidates
      : sortProjectsForView(projectCandidates, currentFilters.sorting, timeFilteredThreads ?? []);
  const visibleProjectIds = new Set(visibleProjects.map((project) => String(project.id)));
  const knownListedProjectIds = new Set(
    [...listedActiveProjects, ...listedArchivedProjects].map((project) => String(project.id)),
  );
  // A thread filed in no Project (a Chat started without one, a Work thread in
  // a scratch folder, or a thread whose Project is unlisted) belongs to no view
  // but All Projects, which keeps it under No Project rather than hiding it.
  const allProjectsView = projectViewState?.activeViewId === ALL_CODE_PROJECTS_VIEW_ID;
  // The sidebar's search looks where the list looks. Reported by value, so a
  // render that rebuilt the same Projects asks for no new search.
  const searchScopeKey =
    projectViewState === undefined || allProjectsView
      ? undefined
      : visibleProjects.map((project) => String(project.id)).join(",");
  const onSearchScopeChange = props.onSearchScopeChange;
  useEffect(() => {
    onSearchScopeChange?.(
      searchScopeKey === undefined
        ? undefined
        : searchScopeKey === ""
          ? []
          : searchScopeKey.split(","),
    );
  }, [onSearchScopeChange, searchScopeKey]);
  const viewScopedThreads =
    currentFilters === undefined || timeFilteredThreads === undefined
      ? timeFilteredThreads
      : timeFilteredThreads.filter((thread) =>
          thread.projectId === undefined || !knownListedProjectIds.has(String(thread.projectId))
            ? allProjectsView
            : visibleProjectIds.has(String(thread.projectId)),
        );
  const threads = viewScopedThreads;
  const onNewThread = props.onNewThreadInProject ?? props.onNewChatInProject;
  const newThreadVerb = props.newThreadVerb ?? "chat";
  const nestThreads = threads !== undefined && props.onSelectThread !== undefined;
  // With neither Projects nor threads, the arrangement switch has nothing to
  // arrange and floated alone at the row's far edge (seen in Work before its
  // first Project). It stays while the feed is the saved arrangement, so the
  // way back out is never what went missing; Status is the default and needs
  // no way back.
  const showListSwitch =
    nestThreads &&
    (listedActiveProjects.length > 0 ||
      (threads?.length ?? 0) > 0 ||
      arrangement === "activity" ||
      foldersView ||
      props.coordinatorFilter?.active === true);
  const threadsByProject =
    threads !== undefined && props.onSelectThread !== undefined
      ? groupThreadsByProject(threads, listedActiveProjects)
      : undefined;
  const unfiled = threadsByProject?.unfiled ?? [];
  // Unfiled Chat threads skip ProjectThreadList, so they take the same
  // follow-up nesting here: a thread started from a suggestion sits under it.
  const followUpParents = useContext(FollowUpLineageContext);
  const unfiledRows = useMemo(() => {
    const nesting = nestFollowUpThreads(unfiled, followUpParents);
    return nesting.expand(nesting.topLevel);
  }, [followUpParents, unfiled]);
  const projectHasVisibleThreads = (project: ProjectSummary): boolean =>
    (threadsByProject?.byProjectId.get(String(project.id))?.length ?? 0) > 0;
  const hideEmptyProjects = currentFilters?.showEmptyProjects === false;
  const projectRows = hideEmptyProjects
    ? visibleProjects.filter(projectHasVisibleThreads)
    : visibleProjects;
  const listedPinned = projectRows.filter((project) => project.pinned);
  const listedOrdinary = projectRows.filter((project) => !project.pinned);
  const pinned =
    currentFilters === undefined ? sortProjects(listedPinned, projectSort) : listedPinned;
  const ordinary =
    currentFilters === undefined ? sortProjects(listedOrdinary, projectSort) : listedOrdinary;
  const viewGrouping = currentFilters?.grouping ?? "project";
  const groupedViewProjects =
    viewGrouping === "project"
      ? []
      : groupProjectsForView(projectRows, viewGrouping, props.projectViewEnvironments);
  const statusHeadings = props.statusHeadings === true;
  const activity = useMemo(() => {
    const projects = visibleProjects.map((project) => ({
      id: String(project.id),
      name: project.name,
    }));
    if (arrangement === "status") {
      const status = buildSidebarStatusView({ projects, unfiledLabel, threads: threads ?? [] });
      return statusHeadings ? status : flattenSidebarStatusView(status);
    }
    return buildSidebarActivityView({
      ...(props.now === undefined ? {} : { now: props.now }),
      projects,
      unfiledLabel,
      threads: threads ?? [],
    });
  }, [arrangement, threads, props.now, visibleProjects, unfiledLabel, statusHeadings]);
  // Only the upper list goes flat. The pinned groups keep their counts and folds.
  const listHeadings = arrangement !== "status" || statusHeadings;
  const hasVisibleThreads =
    (threadsByProject !== undefined &&
      (unfiled.length > 0 ||
        [...threadsByProject.byProjectId.values()].some((group) => group.length > 0))) ||
    activity.groups.some((group) => group.threads.length > 0) ||
    activity.working.length > 0;
  const viewingArchivedProjects = currentFilters?.lifecycle === "archived";
  const showFilteredThreadsEmpty =
    filteringThreads && threadsReady && !hasVisibleThreads && !viewingArchivedProjects;

  useEffect(() => {
    setArrangement(readThreadArrangement(undefined, globalThis, activityMode));
  }, [activityMode]);

  function showArrangement(next: SidebarThreadArrangement) {
    setArrangement(next);
    writeThreadArrangement(next, undefined, globalThis, activityMode);
  }

  const [completedShelfOpen, setCompletedShelfOpen] = useState(false);
  const listRequestSequence = props.listRequest?.sequence;
  useEffect(() => {
    const request = props.listRequest;
    if (request === undefined) return;
    if (request.view === "activity") {
      showArrangement("activity");
      return;
    }
    setCompletedShelfOpen(true);
    requestAnimationFrame(() =>
      document
        .querySelector('[data-shelf="completed"]')
        ?.scrollIntoView({ block: "nearest", behavior: "smooth" }),
    );
    // The sequence is the request; the object around it is rebuilt every render.
  }, [listRequestSequence]);

  useEffect(() => {
    if (props.projectViewsEnabled === true) {
      const mode = props.projectViewsMode ?? "code";
      setProjectViewState(readProjectViewState(mode));
      setAllProjectsPreferences(readProjectViewPreferences(mode));
      return;
    }
    setProjectViewState(undefined);
    setAllProjectsPreferences(undefined);
    setProjectViewEditor(undefined);
  }, [props.projectViewsEnabled, props.projectViewsMode]);

  useEffect(() => {
    const request = props.expandProjectThreadsRequest;
    if (request === undefined) return;
    setCollapsedProjects((current) => {
      if (!current.has(request.projectId)) return current;
      const next = new Set(current);
      next.delete(request.projectId);
      return next;
    });
    setFocusedProjectThreads(request.projectId);
  }, [props.expandProjectThreadsRequest]);

  useEffect(() => {
    if (focusedProjectThreads === undefined || collapsedProjects.has(focusedProjectThreads)) return;
    const list = document.getElementById(projectThreadListId(focusedProjectThreads));
    if (list instanceof HTMLElement) list.focus();
    setFocusedProjectThreads(undefined);
  }, [collapsedProjects, focusedProjectThreads]);

  function toggleProject(projectId: ProjectId) {
    setCollapsedProjects((current) => {
      const next = new Set(current);
      if (next.has(projectId)) next.delete(projectId);
      else next.add(projectId);
      return next;
    });
  }

  function persistProjectViewState(next: CodeProjectViewState) {
    setProjectViewState(next);
    writeProjectViewState(props.projectViewsMode ?? "code", next);
  }

  function persistProjectViewFilters(next: ProjectViewFilters): void {
    if (projectViewState === undefined || allProjectsPreferences === undefined) return;
    const normalized = normalizeProjectViewFilters(next);
    if (projectViewState.activeViewId === ALL_CODE_PROJECTS_VIEW_ID) {
      const preferences = { filters: normalized };
      setAllProjectsPreferences(preferences);
      writeProjectViewPreferences(props.projectViewsMode ?? "code", preferences);
      return;
    }
    persistProjectViewState(
      updateCodeProjectViewFilters(projectViewState, projectViewState.activeViewId, normalized),
    );
  }

  const editingView =
    projectViewEditor?.mode === "edit"
      ? projectViewState?.views.find((view) => view.id === projectViewEditor.viewId)
      : undefined;

  const projectViewsAvailable =
    props.projectViewsEnabled === true &&
    projectViewState !== undefined &&
    listedActiveProjects.length > 0;
  const hasCustomProjectViews = projectViewsAvailable && projectViewState.views.length > 0;
  const showingProjectsSection =
    !(nestThreads && activityView) &&
    (viewGrouping === "project" || listedActiveProjects.length === 0);
  const projectsSectionVisible =
    !showFilteredThreadsEmpty &&
    showingProjectsSection &&
    !(ordinary.length === 0 && hideEmptyProjects);
  const collapsibleProjectIds = projectRows.map((project) => project.id);
  const allProjectsCollapsed =
    collapsibleProjectIds.length > 0 &&
    collapsibleProjectIds.every((id) => collapsedProjects.has(id));
  function toggleAllProjects() {
    setCollapsedProjects((current) => {
      const next = new Set(current);
      if (allProjectsCollapsed) {
        for (const id of collapsibleProjectIds) next.delete(id);
      } else {
        for (const id of collapsibleProjectIds) next.add(id);
      }
      return next;
    });
  }
  const projectViewFilterMenu = projectViewsAvailable ? (
    <ProjectViewFilterMenu
      coordinatorFilter={props.coordinatorFilter}
      environmentOptions={props.projectViewEnvironmentOptions ?? [{ id: "local", name: "Local" }]}
      filters={currentFilters ?? normalizeProjectViewFilters(undefined)}
      onChange={persistProjectViewFilters}
      onCreateView={() => setProjectViewEditor({ mode: "create" })}
      {...(canCustomizeRows
        ? { onCustomizeRows: () => setRowCustomizerView(rowPropertyView) }
        : {})}
      presentation={props.projectViewSwitcherPresentation ?? "dropdown"}
      {...(props.onProjectViewSwitcherPresentationChange === undefined
        ? {}
        : { onPresentationChange: props.onProjectViewSwitcherPresentationChange })}
      {...(showListSwitch ? { arrangement, onArrangementChange: showArrangement } : {})}
      rangeOpen={filterRangeOpen}
      onRangeOpenChange={setFilterRangeOpen}
    />
  ) : null;

  function renderProjectGroup(
    label: string,
    projects: ReadonlyArray<ProjectSummary>,
    options: { readonly allowAdd?: boolean } = {},
  ): React.ReactNode {
    const inlineFilterMenu =
      options.allowAdd === true &&
      projectViewsAvailable &&
      !hasCustomProjectViews &&
      projectsSectionVisible
        ? projectViewFilterMenu
        : undefined;
    const canToggleAll =
      options.allowAdd === true &&
      props.onSelectThread !== undefined &&
      threadsByProject !== undefined &&
      collapsibleProjectIds.length > 0;
    return (
      <ProjectGroup
        key={label}
        allProjects={listedActiveProjects}
        {...(props.activeProjectId === undefined ? {} : { activeProjectId: props.activeProjectId })}
        {...(props.activeThreadId === undefined ? {} : { activeThreadId: props.activeThreadId })}
        {...(props.openThreadIds === undefined ? {} : { openThreadIds: props.openThreadIds })}
        availabilityByProject={props.availabilityByProject}
        collapsedProjects={collapsedProjects}
        {...(props.contextHealthByProject === undefined
          ? {}
          : { contextHealthByProject: props.contextHealthByProject })}
        {...(props.onOpenContextHealth === undefined
          ? {}
          : { onOpenContextHealth: props.onOpenContextHealth })}
        {...(props.hiddenProjectWorkers === undefined
          ? {}
          : { hiddenProjectWorkers: props.hiddenProjectWorkers })}
        hideWhenEmpty={hideEmptyProjects}
        label={label}
        onArchive={props.onArchive}
        {...(props.onColorChange === undefined ? {} : { onColorChange: props.onColorChange })}
        onMove={props.onMove}
        {...(props.railPins === undefined ? {} : { railPins: props.railPins })}
        onRestore={props.onRestore}
        {...(onNewThread === undefined ? {} : { newThreadVerb, onNewThreadInProject: onNewThread })}
        {...(props.onNewCoordinatorInProject === undefined
          ? {}
          : { onNewCoordinatorInProject: props.onNewCoordinatorInProject })}
        onReorder={props.onReorder}
        onProjectOpen={props.onProjectOpen}
        {...(options.allowAdd === true && props.onAddProject !== undefined
          ? { onAddProject: props.onAddProject }
          : {})}
        {...(options.allowAdd === true && props.addProjectLabel !== undefined
          ? { addProjectLabel: props.addProjectLabel }
          : {})}
        {...(canToggleAll
          ? { allCollapsed: allProjectsCollapsed, onToggleAllProjects: toggleAllProjects }
          : {})}
        {...(inlineFilterMenu === undefined ? {} : { filterMenu: inlineFilterMenu })}
        {...(options.allowAdd === true && !projectViewsAvailable
          ? { onSortChange: setProjectSort }
          : {})}
        {...(options.allowAdd === true && props.otherModeProjectsHint !== undefined
          ? { otherModeProjectsHint: props.otherModeProjectsHint }
          : {})}
        onToggleProject={toggleProject}
        {...(props.onSelectThread === undefined ? {} : { onSelectThread: props.onSelectThread })}
        {...(effectiveThreadActions === undefined ? {} : { threadActions: effectiveThreadActions })}
        {...(props.onRenameThread === undefined ? {} : { onRenameThread: props.onRenameThread })}
        projectNameForThread={projectNameForThread}
        projects={projects}
        sort={projectSort}
        {...(threadsByProject === undefined
          ? {}
          : { threadsByProjectId: threadsByProject.byProjectId })}
      />
    );
  }

  const rowPropertyView: SidebarRowPropertyView = activityView ? "activity" : "projects";
  const serverProjects = useServerCodeProjects();
  const clockFormat = useTimestampFormat();
  const customizerPreviewThreads = useMemo<ReadonlyArray<SidebarRowPreviewThread>>(() => {
    if (rowCustomizerView === undefined) return [];
    const source = threads ?? listedThreads ?? [];
    const now = props.now instanceof Date ? props.now.getTime() : minute * 60_000;
    return source.slice(0, 6).map((thread) => {
      const id = thread.navigationId ?? thread.threadId;
      const projectId = thread.projectId === undefined ? undefined : String(thread.projectId);
      const projectName = projectNameForThread(thread);
      const remoteHost =
        serverCodeProjectFor(serverProjects.projects, projectId)?.serverName ??
        serverCodeProjectFor(serverProjects.workProjects, projectId)?.serverName;
      const counts = threadRowCounts(thread);
      const pullRequest = thread.pullRequests?.items[0];
      const morePullRequests = morePullRequestsThanTheFirst(thread.pullRequests);
      const age = threadRowAgeFact(thread, true, now, clockFormat);
      const rowState = threadRowState({
        activity: threadRowActivity(thread),
        unread: thread.unread === true,
        woke: thread.woke === true,
        followUp: thread.followUp === true,
        startedAt: thread.turnStartedAt,
        waitingSince: thread.waitingSince,
        awaitingKind: thread.awaitingKind,
        limited: thread.limited,
        failed: thread.latestTurnFailed === true,
        shelf: thread.shelf,
        updatedAt: thread.updatedAt,
        now,
      });
      const time = threadRowTime(rowState.state, age, true);
      const working = rowState.state?.status === "working";
      return {
        id,
        title: thread.title,
        ...(props.activeThreadId === id ? { active: true } : {}),
        ...(projectId === undefined ? {} : { projectId }),
        ...(projectName === undefined ? {} : { projectName }),
        environment:
          remoteHost === undefined
            ? { label: "This computer", kind: "local" as const }
            : { label: remoteHost, kind: "remote" as const },
        ...(thread.checkoutChip === undefined ? {} : { checkout: thread.checkoutChip }),
        ...(pullRequest === undefined ? {} : { pullRequest }),
        ...(morePullRequests === undefined ? {} : { morePullRequests }),
        ...(counts.stack === undefined ? {} : { stack: counts.stack }),
        ...(counts.issueKey === undefined ? {} : { issueKey: counts.issueKey }),
        ...(counts.issueCount === undefined ? {} : { issueCount: counts.issueCount }),
        ...(thread.runningTerminalCount === undefined
          ? {}
          : { runningTerminalCount: thread.runningTerminalCount }),
        ...(thread.runningSubagentCount === undefined
          ? {}
          : { runningSubagentCount: thread.runningSubagentCount }),
        ...(thread.provider === undefined ? {} : { provider: thread.provider }),
        ...(time === undefined ? {} : { age: time }),
        ...(rowState.state === undefined ? {} : { state: rowState.state }),
        ...(working
          ? {
              activity: thread.liveStep === undefined ? "Thinking" : liveStepWords(thread.liveStep),
              ...(remoteHost === undefined ? {} : { host: remoteHost }),
            }
          : {}),
      };
    });
  }, [
    clockFormat,
    listedThreads,
    minute,
    projectNameForThread,
    props.activeThreadId,
    props.now,
    rowCustomizerView,
    serverProjects.projects,
    serverProjects.workProjects,
    threads,
  ]);

  const effectiveThreadActions = useMemo<ThreadRowActions | undefined>(() => {
    const binding = props.threadFolders;
    if (binding === undefined) return props.threadActions;
    const folderIdByThreadId = new Map(
      binding.controller.state.memberships.map((entry) => [entry.threadId, String(entry.folderId)]),
    );
    return {
      ...props.threadActions,
      folderMove: {
        folders: binding.controller.state.folders.map((folder) => ({
          id: String(folder.id),
          name: folder.name,
        })),
        folderIdForThread: (threadId) => folderIdByThreadId.get(threadId),
        onAssignFolder: (threadId, folderId) => {
          const target = binding.controller.state.folders.find(
            (candidate) => String(candidate.id) === folderId,
          );
          if (target !== undefined) void binding.controller.assignThread(threadId, target.id);
        },
        onRemoveFromFolder: (threadId) => {
          void binding.controller.unassignThread(threadId);
        },
      },
    };
  }, [props.threadActions, props.threadFolders]);

  const folderThreads = useMemo<ReadonlyArray<SidebarActivityThread>>(() => {
    if (!foldersView) return [];
    const grouped = activity.groups.flatMap((group) => group.threads);
    return [...grouped, ...activity.working];
  }, [activity.groups, activity.working, foldersView]);

  const proposalThreadTitles = useMemo(() => {
    const map = new Map<string, string>();
    for (const thread of everyListedThread ?? []) {
      map.set(thread.navigationId ?? thread.threadId, thread.title);
    }
    return map;
  }, [everyListedThread]);

  const showLiveDock =
    onSelectThread !== undefined &&
    nestThreads &&
    activityView &&
    (activity.working.length > 0 || snoozedThreads.length > 0 || completedThreads.length > 0);
  // A row dragged within the sidebar pins, settles, wakes or undoes one of
  // those; a group the list does not show yet stands in as a slot while the
  // row is dragged, so Pinned and Settled can always be reached.
  const draggingRow = drag?.draggingRow ?? null;
  const pinTarget = props.threadActions?.onPinThread !== undefined;
  const showPinSlot =
    draggingRow !== null &&
    pinTarget &&
    draggingRow.pinned !== true &&
    !(nestThreads && activityView && activity.groups.some((group) => group.id === "pinned"));
  const showSettleSlot =
    draggingRow !== null && draggingRow.shelf !== "completed" && completedThreads.length === 0;
  const snoozedShelf = { key: "snoozed", label: "Snoozed", threads: snoozedThreads } as const;
  const settledShelf = { key: "completed", label: "Settled", threads: completedThreads } as const;
  function renderShelf(shelf: typeof snoozedShelf | typeof settledShelf) {
    const select = onSelectThread;
    if (select === undefined) return null;
    const inFoot = showLiveDock;
    return shelf.threads.length === 0 ? null : (
      <OctantCollapsible
        chevronSize={12}
        className="project-archive project-shelf"
        data-shelf={shelf.key}
        data-sidebar-row-drop={shelf.key}
        key={shelf.key}
        onToggle={(event) => {
          if (shelf.key === "completed") setCompletedShelfOpen(event.currentTarget.open);
        }}
        open={
          (shelf.key === "completed" && completedShelfOpen) ||
          (props.activeThreadId !== undefined &&
            shelf.threads.some(
              (thread) => (thread.navigationId ?? thread.threadId) === props.activeThreadId,
            ))
            ? true
            : undefined
        }
        summary={
          inFoot ? (
            // Group heading: label on the left, count + chevron paired on the right.
            <>
              <span className="order-first">{shelf.label}</span>{" "}
              <span className="ml-auto text-xs">{shelf.threads.length}</span>
            </>
          ) : (
            <>
              <span className="project-archive__label">{shelf.label}</span>
              <span className="project-archive__count">{shelf.threads.length}</span>
            </>
          )
        }
      >
        <div className="project-threads">
          <ProjectThreadRows
            {...(props.threadActions === undefined ? {} : { actions: props.threadActions })}
            {...(props.activeThreadId === undefined
              ? {}
              : { activeThreadId: props.activeThreadId })}
            {...(props.openThreadIds === undefined ? {} : { openThreadIds: props.openThreadIds })}
            {...(props.onRenameThread === undefined
              ? {}
              : { onRenameThread: props.onRenameThread })}
            collapsedLimit={SIDEBAR_THREAD_LIMIT}
            onSelectThread={select}
            projectNameForThread={projectNameForThread}
            threads={shelf.threads}
          />
        </div>
      </OctantCollapsible>
    );
  }

  const listTools = hasCustomProjectViews ? (
    <div className="project-nav__toolbar">
      <CodeProjectViewSwitcher
        coordinatorFilter={props.coordinatorFilter}
        onCreate={() => setProjectViewEditor({ mode: "create" })}
        onDelete={(viewId) =>
          persistProjectViewState(deleteCodeProjectView(projectViewState, viewId))
        }
        onEdit={(viewId) => setProjectViewEditor({ mode: "edit", viewId })}
        onSelect={(viewId) =>
          persistProjectViewState(selectCodeProjectView(projectViewState, viewId))
        }
        filters={currentFilters ?? normalizeProjectViewFilters(undefined)}
        onFiltersChange={persistProjectViewFilters}
        {...(canCustomizeRows
          ? { onCustomizeRows: () => setRowCustomizerView(rowPropertyView) }
          : {})}
        environmentOptions={props.projectViewEnvironmentOptions ?? [{ id: "local", name: "Local" }]}
        presentation={props.projectViewSwitcherPresentation ?? "dropdown"}
        {...(props.onProjectViewSwitcherPresentationChange === undefined
          ? {}
          : { onPresentationChange: props.onProjectViewSwitcherPresentationChange })}
        projectCountFor={(viewId) =>
          visibleCodeProjects(
            listedActiveProjects.map((project) => ({ ...project, id: String(project.id) })),
            { ...projectViewState, activeViewId: viewId },
          ).length
        }
        state={projectViewState}
        {...(showListSwitch ? { arrangement, onArrangementChange: showArrangement } : {})}
        rangeOpen={filterRangeOpen}
        onRangeOpenChange={setFilterRangeOpen}
      />
    </div>
  ) : projectViewsAvailable && !projectsSectionVisible ? (
    <div className="project-nav__toolbar project-nav__quiet-head">
      <span className="oct-nav-group sidebar-section">
        {arrangement === "activity" ? "Activity" : "Projects"}
      </span>
      <div className="project-section__header-actions">
        {projectViewFilterMenu}
        {props.onAddProject === undefined ? null : (
          <OctantButton
            aria-label={
              props.addProjectLabel === "chat-project" ? "New Chat Project" : "Add folder"
            }
            className="project-section__add"
            onClick={props.onAddProject}
            size="icon-sm"
            title={props.addProjectLabel === "chat-project" ? "New Chat Project" : "Add folder"}
            type="button"
            variant="ghost"
          >
            <Plus aria-hidden="true" size={16} />
          </OctantButton>
        )}
      </div>
    </div>
  ) : showListSwitch && !projectViewsAvailable ? (
    <div className="project-nav__toolbar">
      <ThreadListViewMenu
        coordinatorFilter={props.coordinatorFilter}
        arrangement={arrangement}
        onChange={showArrangement}
        {...(canCustomizeRows
          ? { onCustomizeRows: () => setRowCustomizerView(rowPropertyView) }
          : {})}
      />
    </div>
  ) : null;
  return (
    <ThreadFoldersEnabledContext.Provider value={threadFoldersEnabled}>
      <SidebarRowLayoutContext.Provider value={feedLayout ?? resolvedRowLayouts.projects}>
        <SidebarRowPropertiesContext.Provider value={rowProperties.projects}>
          <nav
            aria-label="Projects"
            className="project-nav window-no-drag"
            data-activity-feed={feedLayout === undefined ? undefined : "true"}
            data-sidebar-row-drop="list"
            onKeyDown={(event) => {
              if (selection !== null) sidebarSelectionKeyDown(selection, event);
              if (showLiveDock) moveActivityFocus(event);
            }}
          >
            <div className="project-nav__list">
              {/* Views sort and filter Projects; with none yet the row only said
              "All Projects" over a heading that said "Projects" again. The
              Projects/Activity switch shares the row so the list's two
              questions, which Projects and which arrangement, sit together.
              The row stands in the same place in every arrangement: when the
              Project tree moved it into its heading, pressing the switch threw
              the switch itself 62px left and 20px down from under the pointer. */}
              {listTools === null ? null : <SidebarHeadScope>{listTools}</SidebarHeadScope>}
              {showPinSlot ? <SidebarRowDropSlot label="Pinned" zone="pinned" /> : null}
              <OctantDialogPresence>
                {projectViewEditor === undefined || projectViewState === undefined ? null : (
                  <CodeProjectViewEditorDialog
                    mode={projectViewEditor.mode}
                    onClose={() => setProjectViewEditor(undefined)}
                    onSave={(input) => {
                      persistProjectViewState(
                        projectViewEditor.mode === "create"
                          ? createCodeProjectView(projectViewState, input)
                          : updateCodeProjectView(projectViewState, input),
                      );
                      setProjectViewEditor(undefined);
                    }}
                    projects={listedActiveProjects}
                    {...(editingView === undefined ? {} : { view: editingView })}
                  />
                )}
              </OctantDialogPresence>
              <OctantDialogPresence>
                {rowCustomizerView === undefined ? null : (
                  <LazyPartBoundary what="the sidebar row customizer">
                    <Suspense fallback={null}>
                      <SidebarRowLayoutDialog
                        initialView={rowCustomizerView}
                        layouts={resolvedRowLayouts}
                        onChange={handleRowLayoutsChange}
                        onClose={() => setRowCustomizerView(undefined)}
                        open
                        {...(customizerPreviewThreads.length === 0
                          ? {}
                          : { previewThreads: customizerPreviewThreads })}
                      />
                    </Suspense>
                  </LazyPartBoundary>
                )}
              </OctantDialogPresence>
              {props.threadStatus === "loading" || props.threadStatus === "unavailable" ? (
                <ProjectThreadStatus
                  {...(props.threadErrorMessage === undefined
                    ? {}
                    : { errorMessage: props.threadErrorMessage })}
                  {...(props.onRetryThreads === undefined ? {} : { onRetry: props.onRetryThreads })}
                  status={props.threadStatus}
                />
              ) : null}
              {props.threadFolders !== undefined &&
              props.threadFolders.controller.undoNotice !== undefined ? (
                <OctantToast
                  action={{
                    label: "Undo",
                    onSelect: () => void props.threadFolders?.controller.undoLastProposal(),
                    inPlace: true,
                  }}
                  detail={props.threadFolders.controller.undoNotice.summary}
                  leavesAfterMs={10_000}
                  onDismiss={() => props.threadFolders?.controller.dismissUndoNotice()}
                  title="Threads organized into folders"
                  tone="success"
                />
              ) : null}
              {showFilteredThreadsEmpty ? (
                <p className="project-nav__empty" role="status">
                  {FILTERED_THREADS_EMPTY_MESSAGE}
                </p>
              ) : null}
              {showFilteredThreadsEmpty ? null : foldersView &&
                props.threadFolders !== undefined &&
                onSelectThread !== undefined ? (
                <SidebarRowLayoutContext.Provider value={resolvedRowLayouts.activity}>
                  <SidebarRowPropertiesContext.Provider value={rowProperties.activity}>
                    <LazyPartBoundary what="thread folders">
                      <Suspense fallback={null}>
                        <DeferredThreadFolderList
                          {...(props.activeThreadId === undefined
                            ? {}
                            : { activeThreadId: props.activeThreadId })}
                          agentProposalsEnabled={props.threadFolders.agentProposalsEnabled}
                          collapsedLimit={SIDEBAR_THREAD_LIMIT}
                          folders={props.threadFolders.controller.state.folders}
                          lineageThreads={everyListedThread ?? EMPTY_LINEAGE_THREADS}
                          memberships={props.threadFolders.controller.state.memberships}
                          onApproveProposal={(proposal, groups) =>
                            void props.threadFolders?.controller.approveProposal(proposal, groups)
                          }
                          {...(props.threadFolders.onAskAgentToOrganize === undefined
                            ? {}
                            : { onAskAgentToOrganize: props.threadFolders.onAskAgentToOrganize })}
                          onAssignThread={(threadId, folderId) =>
                            void props.threadFolders?.controller.assignThread(threadId, folderId)
                          }
                          onAssignThreads={(threadIds, folderId) =>
                            void props.threadFolders?.controller.assignThreads(threadIds, folderId)
                          }
                          onCreateFolder={(input) =>
                            void props.threadFolders?.controller.createFolder(input)
                          }
                          onDeleteFolder={(folderId) =>
                            void props.threadFolders?.controller.deleteFolder(folderId)
                          }
                          onDismissProposal={(proposal) =>
                            void props.threadFolders?.controller.dismissProposal(proposal)
                          }
                          onDismissUndoNotice={() =>
                            props.threadFolders?.controller.dismissUndoNotice()
                          }
                          onMoveFolder={(folderId, direction) =>
                            void props.threadFolders?.controller.moveFolder(folderId, direction)
                          }
                          onPreviewFolderRule={(folderId, rule) =>
                            props.threadFolders?.controller.previewFolderRule(folderId, rule) ??
                            Promise.resolve(undefined)
                          }
                          {...(props.onRenameThread === undefined
                            ? {}
                            : { onRenameThread: props.onRenameThread })}
                          onReorderFolders={(orderedIds) =>
                            void props.threadFolders?.controller.reorderFolders(orderedIds)
                          }
                          onSaveFolderRule={(folderId, rule, applyToExisting) =>
                            void props.threadFolders?.controller.saveFolderRule(
                              folderId,
                              rule,
                              applyToExisting,
                            )
                          }
                          onSelectThread={onSelectThread}
                          onSuggestRelated={(folderId) =>
                            props.threadFolders?.controller.suggestRelated(folderId) ??
                            Promise.resolve([])
                          }
                          onTogglePinFolder={(folderId, isPinned) =>
                            void props.threadFolders?.controller.togglePinFolder(folderId, isPinned)
                          }
                          onUnassignThread={(threadId) =>
                            void props.threadFolders?.controller.unassignThread(threadId)
                          }
                          onUndoProposal={() =>
                            void props.threadFolders?.controller.undoLastProposal()
                          }
                          onUpdateFolder={(input) =>
                            void props.threadFolders?.controller.updateFolder(input)
                          }
                          {...(props.openThreadIds === undefined
                            ? {}
                            : { openThreadIds: props.openThreadIds })}
                          projects={listedActiveProjects.map((project) => ({
                            id: String(project.id),
                            name: project.name,
                          }))}
                          proposals={props.threadFolders.controller.proposals}
                          threadActions={effectiveThreadActions ?? {}}
                          threads={folderThreads}
                        />
                      </Suspense>
                    </LazyPartBoundary>
                  </SidebarRowPropertiesContext.Provider>
                </SidebarRowLayoutContext.Provider>
              ) : nestThreads && activityView ? (
                // With every thread running, the foot lists them all; the empty
                // list above would otherwise say there are no threads yet.
                <>
                  {props.threadFolders !== undefined &&
                  props.threadFolders.controller.proposals.length > 0 ? (
                    <LazyPartBoundary what="folder organization proposal">
                      <Suspense fallback={null}>
                        {props.threadFolders.controller.proposals.map((proposal) => (
                          <DeferredThreadFolderProposalCard
                            key={String(proposal.proposalId)}
                            onApprove={(groups) =>
                              void props.threadFolders?.controller.approveProposal(proposal, groups)
                            }
                            onDismiss={() =>
                              void props.threadFolders?.controller.dismissProposal(proposal)
                            }
                            proposal={proposal}
                            threadTitleById={proposalThreadTitles}
                          />
                        ))}
                      </Suspense>
                    </LazyPartBoundary>
                  ) : null}
                  {activity.groups.length === 0 && activity.working.length > 0 ? null : (
                    <SidebarRowLayoutContext.Provider
                      value={feedLayout ?? resolvedRowLayouts.activity}
                    >
                      <SidebarRowPropertiesContext.Provider value={rowProperties.activity}>
                        <ActivityThreadList
                          {...(props.activeThreadId === undefined
                            ? {}
                            : { activeThreadId: props.activeThreadId })}
                          {...(props.openThreadIds === undefined
                            ? {}
                            : { openThreadIds: props.openThreadIds })}
                          {...(filteringThreads && threadsReady
                            ? { emptyLabel: FILTERED_THREADS_EMPTY_MESSAGE }
                            : {})}
                          actions={effectiveThreadActions ?? {}}
                          pinTarget={pinTarget}
                          counted={arrangement === "status"}
                          headings={listHeadings}
                          groups={activity.groups}
                          mode={activityMode}
                          lineageThreads={everyListedThread ?? EMPTY_LINEAGE_THREADS}
                          onSelectThread={props.onSelectThread!}
                        />
                      </SidebarRowPropertiesContext.Provider>
                    </SidebarRowLayoutContext.Provider>
                  )}
                </>
              ) : (
                <>
                  {props.threadFolders !== undefined &&
                  props.threadFolders.controller.proposals.length > 0 ? (
                    <LazyPartBoundary what="folder organization proposal">
                      <Suspense fallback={null}>
                        {props.threadFolders.controller.proposals.map((proposal) => (
                          <DeferredThreadFolderProposalCard
                            key={String(proposal.proposalId)}
                            onApprove={(groups) =>
                              void props.threadFolders?.controller.approveProposal(proposal, groups)
                            }
                            onDismiss={() =>
                              void props.threadFolders?.controller.dismissProposal(proposal)
                            }
                            proposal={proposal}
                            threadTitleById={proposalThreadTitles}
                          />
                        ))}
                      </Suspense>
                    </LazyPartBoundary>
                  ) : null}
                  {/* Grouping builds no sections when this mode has no Projects, so
                the empty affordance — and the Code-mode hint — would disappear.
                A saved view can hide every Project while the mode still has
                some; that is not "No Projects yet." */}
                  {viewGrouping === "project" || listedActiveProjects.length === 0
                    ? [
                        renderProjectGroup("Pinned", pinned),
                        renderProjectGroup("Projects", ordinary, {
                          allowAdd: true,
                        }),
                      ]
                    : groupedViewProjects.map((group) =>
                        renderProjectGroup(group.label, group.projects),
                      )}
                  {unfiled.length > 0 && props.onSelectThread !== undefined ? (
                    <section
                      aria-label={unfiledLabel}
                      className="project-block project-block--unfiled"
                    >
                      <div
                        className="project-row"
                        data-folder-state={unfiledExpanded ? "open" : "closed"}
                      >
                        <OctantButton
                          aria-controls={unfiledExpanded ? unfiledThreadsId : undefined}
                          aria-expanded={unfiledExpanded}
                          aria-label={`${unfiledExpanded ? "Collapse" : "Expand"} ${unfiledLabel}`}
                          className="project-row__select justify-start window-no-drag"
                          onClick={() => setUnfiledCollapsed((collapsed) => !collapsed)}
                          type="button"
                          variant="bare"
                        >
                          <Folder aria-hidden="true" size={16} />
                          <span className="project-row__copy">
                            <span>{unfiledLabel}</span>
                          </span>
                          <ChevronRight
                            aria-hidden="true"
                            className="project-row__chevron"
                            size={12}
                          />
                        </OctantButton>
                        {unfiledExpanded ? null : (
                          <ProjectStatusRollup projectName={unfiledLabel} threads={unfiled} />
                        )}
                      </div>
                      {unfiledExpanded ? (
                        <div className="project-threads" id={unfiledThreadsId}>
                          <ProjectThreadRows
                            {...(effectiveThreadActions === undefined
                              ? {}
                              : { actions: effectiveThreadActions })}
                            {...(props.activeThreadId === undefined
                              ? {}
                              : { activeThreadId: props.activeThreadId })}
                            {...(props.onRenameThread === undefined
                              ? {}
                              : { onRenameThread: props.onRenameThread })}
                            collapsedLimit={SIDEBAR_THREAD_LIMIT}
                            onSelectThread={props.onSelectThread}
                            projectNameForThread={projectNameForThread}
                            {...(props.openThreadIds === undefined
                              ? {}
                              : { openThreadIds: props.openThreadIds })}
                            threads={unfiledRows}
                          />
                        </div>
                      ) : null}
                    </section>
                  ) : null}
                </>
              )}
              {onSelectThread === undefined || showLiveDock ? null : renderShelf(snoozedShelf)}
              {showSettleSlot ? <SidebarRowDropSlot label="Settled" zone="completed" /> : null}
              {onSelectThread === undefined || (nestThreads && activityView)
                ? null
                : renderShelf(settledShelf)}
              {(currentFilters === undefined || currentFilters.lifecycle === "active") &&
              listedArchivedProjects.length > 0 ? (
                <OctantCollapsible
                  className="project-archive"
                  summary={
                    <>
                      <span className="project-archive__label">Archive</span>
                      <span>{listedArchivedProjects.length}</span>
                    </>
                  }
                >
                  {listedArchivedProjects.map((project) => (
                    <div className="project-row project-row--archived" key={project.id}>
                      <span className="project-row__archived-name">{project.name}</span>
                      <OctantButton
                        aria-label={`Restore ${project.name}`}
                        className="project-row__action window-no-drag"
                        onClick={() => props.onRestore(project.id)}
                        size="sm"
                        type="button"
                        variant="ghost"
                      >
                        Restore
                      </OctantButton>
                    </div>
                  ))}
                </OctantCollapsible>
              ) : null}
            </div>
            {showLiveDock ? (
              // Running, snoozed and settled threads sit at the foot of Status
              // and the Activity feed, in that order, where they stay in sight
              // however far the list above scrolls, and do not move its rows as
              // their turns start and end. Each thread is listed once: here, or
              // in the list above.
              <div aria-label="Working and settled" className="sidebar-live-dock" role="group">
                {activity.working.length === 0 ? null : (
                  <SidebarRowLayoutContext.Provider
                    value={feedLayout ?? resolvedRowLayouts.activity}
                  >
                    <SidebarRowPropertiesContext.Provider value={rowProperties.activity}>
                      <ActivityThreadList
                        {...(props.activeThreadId === undefined
                          ? {}
                          : { activeThreadId: props.activeThreadId })}
                        actions={effectiveThreadActions ?? {}}
                        counted
                        {...(props.openThreadIds === undefined
                          ? {}
                          : { openThreadIds: props.openThreadIds })}
                        groups={[{ id: "working", label: "Working", threads: activity.working }]}
                        lineageThreads={everyListedThread ?? EMPTY_LINEAGE_THREADS}
                        mode={activityMode}
                        onSelectThread={onSelectThread}
                      />
                    </SidebarRowPropertiesContext.Provider>
                  </SidebarRowLayoutContext.Provider>
                )}
                {renderShelf(snoozedShelf)}
                {renderShelf(settledShelf)}
              </div>
            ) : null}
          </nav>
        </SidebarRowPropertiesContext.Provider>
      </SidebarRowLayoutContext.Provider>
    </ThreadFoldersEnabledContext.Provider>
  );
}

/** A Pinned or Settled target shown only while a row is dragged and the list has none. */
function SidebarRowDropSlot(props: {
  readonly label: string;
  readonly zone: "pinned" | "completed";
}) {
  return (
    <div aria-hidden="true" className="sidebar-row-drop-slot" data-sidebar-row-drop={props.zone}>
      {props.label}
    </div>
  );
}

function projectThreadListId(projectId: ProjectId): string {
  return `project-threads-${String(projectId)}`;
}

function ProjectGroup(props: {
  /** The list's view, filter, and arrangement controls, shown in this heading. */
  /** Every visible Project, across sections, for telling same-named ones apart. */
  readonly allProjects: ReadonlyArray<ProjectSummary>;
  readonly hiddenProjectWorkers?: ReadonlyMap<
    string,
    NonNullable<ChatThreadNavigationItem["hiddenWorkers"]>
  >;
  readonly activeProjectId?: ProjectId;
  readonly activeThreadId?: string;
  readonly openThreadIds?: ReadonlyArray<string>;
  readonly availabilityByProject: ReadonlyMap<ProjectId, ProjectAvailability>;
  readonly collapsedProjects: ReadonlySet<ProjectId>;
  readonly contextHealthByProject?: ReadonlyMap<ProjectId, ContextHealth>;
  readonly onOpenContextHealth?: (projectId: ProjectId, opener: HTMLElement) => void;
  readonly hideWhenEmpty?: boolean;
  readonly label: string;
  readonly allCollapsed?: boolean;
  readonly onToggleAllProjects?: () => void;
  readonly filterMenu?: ReactNode;
  readonly onAddProject?: () => void;
  readonly addProjectLabel?: "chat-project" | "folder";
  readonly onArchive: (projectId: ProjectId) => void;
  readonly onColorChange?: (projectId: ProjectId, color: ProjectColor | null) => void;
  readonly onMove: (projectId: ProjectId, pinned: boolean) => void;
  readonly railPins?: ProjectSidebarSectionProps["railPins"];
  readonly onRestore: (projectId: ProjectId) => void;
  readonly newThreadVerb?: "chat" | "thread";
  readonly onNewThreadInProject?: (projectId: ProjectId) => void;
  readonly onNewCoordinatorInProject?: (projectId: ProjectId) => void;
  readonly onReorder: (
    projectId: ProjectId,
    pinned: boolean,
    beforeProjectId?: ProjectId,
    afterProjectId?: ProjectId,
  ) => void;
  readonly onProjectOpen: (project: ProjectSummary) => void;
  readonly onSortChange?: (sort: ProjectSort) => void;
  readonly otherModeProjectsHint?: OtherModeProjectsHint;
  readonly onSelectThread?: (threadId: string) => void;
  readonly threadActions?: ThreadRowActions;
  readonly onRenameThread?: (threadId: string, title: string) => void;
  readonly onToggleProject: (projectId: ProjectId) => void;
  readonly projectNameForThread?: (thread: ChatThreadNavigationItem) => string | undefined;
  readonly projects: ReadonlyArray<ProjectSummary>;
  readonly sort?: ProjectSort;
  readonly threadsByProjectId?: ReadonlyMap<string, ReadonlyArray<ChatThreadNavigationItem>>;
}) {
  if (props.projects.length === 0 && (props.label !== "Projects" || props.hideWhenEmpty === true)) {
    return null;
  }
  return (
    <section aria-label={props.label} className="project-section">
      <div className="project-section__header sidebar-section">
        <h2>{props.label}</h2>
        {props.onToggleAllProjects === undefined &&
        props.filterMenu === undefined &&
        props.onAddProject === undefined &&
        (props.onSortChange === undefined || props.sort === undefined) ? null : (
          <div className="project-section__header-actions">
            {props.onToggleAllProjects === undefined ? null : (
              <OctantButton
                aria-label={
                  props.allCollapsed === true ? "Expand all projects" : "Collapse all projects"
                }
                className="project-section__action"
                onClick={props.onToggleAllProjects}
                size="icon-sm"
                title={
                  props.allCollapsed === true ? "Expand all projects" : "Collapse all projects"
                }
                type="button"
                variant="ghost"
              >
                {props.allCollapsed === true ? (
                  <ChevronsUpDown aria-hidden="true" size={16} />
                ) : (
                  <ChevronsDownUp aria-hidden="true" size={16} />
                )}
              </OctantButton>
            )}
            {props.filterMenu}
            {props.onSortChange === undefined || props.sort === undefined ? null : (
              <OctantMenu
                items={PROJECT_SORT_ITEMS}
                onValueChange={(value) => {
                  if (value === "manual" || value === "updated" || value === "name") {
                    props.onSortChange?.(value);
                  }
                }}
                trigger={<Ellipsis aria-hidden="true" size={16} />}
                triggerLabel="Project organization"
                value={props.sort}
              />
            )}
            {props.onAddProject === undefined ? null : (
              <OctantButton
                aria-label={
                  props.addProjectLabel === "chat-project" ? "New Chat Project" : "Add folder"
                }
                className="project-section__add"
                onClick={props.onAddProject}
                size="icon-sm"
                title={props.addProjectLabel === "chat-project" ? "New Chat Project" : "Add folder"}
                type="button"
                variant="ghost"
              >
                <Plus aria-hidden="true" size={16} />
              </OctantButton>
            )}
          </div>
        )}
      </div>
      {props.projects.length === 0 ? (
        <p className="project-nav__empty" role="status">
          {props.otherModeProjectsHint === undefined ? (
            <>
              No Projects yet.
              {props.onAddProject === undefined ? null : (
                <>
                  {" "}
                  <OctantButton onClick={props.onAddProject} type="button" variant="link">
                    {props.addProjectLabel === "chat-project" ? "Start one" : "Add a folder"}
                  </OctantButton>
                </>
              )}
            </>
          ) : (
            <>
              {props.otherModeProjectsHint.message}{" "}
              <OctantButton
                onClick={props.otherModeProjectsHint.onSwitch}
                type="button"
                variant="link"
              >
                {props.otherModeProjectsHint.actionLabel}
              </OctantButton>
            </>
          )}
        </p>
      ) : null}
      {props.projects.map((project, index) => {
        // Two Projects with one name ("brev" twice) could only be told apart
        // by opening them; each names the folder it lives in instead. The
        // whole list counts, not this section: one pinned and one not sit in
        // two sections and would otherwise each look unique.
        const where =
          project.type !== "chat" &&
          props.allProjects.some(
            (other) => String(other.id) !== String(project.id) && other.name === project.name,
          )
            ? parentFolderName(project.binding.canonicalRoot)
            : undefined;
        const availability = props.availabilityByProject.get(project.id);
        const unavailable = project.type !== "chat" && availability?.status === "unavailable";
        // Only a degraded reading is worth a mark. "Healthy" and "never
        // measured" both mean there is nothing here for the reader to act on,
        // and they must not be collapsed into the same claim anywhere else.
        const contextHealth = props.contextHealthByProject?.get(project.id);
        const degradedContext =
          contextHealth === undefined || contextHealth === "healthy" ? undefined : contextHealth;
        const nestedThreads = props.threadsByProjectId?.get(String(project.id)) ?? [];
        const hiddenWorkers = props.hiddenProjectWorkers?.get(String(project.id));
        const previousProject = props.projects[index - 1];
        const nextProject = props.projects[index + 1];
        const showNested =
          props.onSelectThread !== undefined && props.threadsByProjectId !== undefined;
        const expanded = !props.collapsedProjects.has(project.id);
        return (
          <div className="project-block" key={project.id}>
            <div
              className="project-row"
              data-folder-state={showNested && expanded ? "open" : "closed"}
              // A selected thread already marks the row the reader chose. The
              // Project it lives in stays the active Project, but it does not
              // wear the same selected background and compete with it.
              data-active={
                props.activeProjectId === project.id &&
                !nestedThreads.some(
                  (thread) =>
                    String(thread.navigationId ?? thread.threadId) === String(props.activeThreadId),
                )
                  ? "true"
                  : "false"
              }
            >
              <OctantButton
                aria-expanded={showNested ? expanded : undefined}
                aria-label={`${expanded ? "Collapse" : "Expand"} ${project.name}${where === undefined ? "" : ` in ${where}`}`}
                className="project-row__select justify-start window-no-drag"
                onClick={() => props.onToggleProject(project.id)}
                type="button"
                variant="bare"
              >
                <ProjectIcon
                  fallback={<ProjectTile project={project} />}
                  projectId={String(project.id)}
                  size={16}
                />
                <span className="project-row__copy">
                  <span>
                    {project.name}
                    {/* On the name's line: a second line made the row taller
                        than its fixed height and it ran into the next one. */}
                    {where === undefined ? null : (
                      <span className="project-row__where">{` · ${where}`}</span>
                    )}
                  </span>
                  {unavailable ? <small>Relink required</small> : null}
                </span>
                {showNested ? (
                  <ChevronRight aria-hidden="true" className="project-row__chevron" size={12} />
                ) : null}
              </OctantButton>
              {hiddenWorkers !== undefined && (
                <CoordinatorWorkerCounts
                  coordinatorTitle={project.name}
                  hidden={hiddenWorkers}
                  workers={[]}
                />
              )}
              {showNested && expanded && nestedThreads.length > 0 ? null : (
                <ProjectStatusRollup projectName={project.name} threads={nestedThreads} />
              )}
              {degradedContext === undefined || props.onOpenContextHealth === undefined ? null : (
                <ContextHealthWarning
                  health={degradedContext}
                  label={project.name}
                  onOpen={(opener) => props.onOpenContextHealth!(project.id, opener)}
                />
              )}
              <ProjectActionsMenu
                canMoveDown={
                  (props.sort === undefined || props.sort === "manual") &&
                  index < props.projects.length - 1
                }
                canMoveUp={(props.sort === undefined || props.sort === "manual") && index > 0}
                onArchive={props.onArchive}
                {...(props.onColorChange === undefined
                  ? {}
                  : { onColorChange: props.onColorChange })}
                onMove={props.onMove}
                {...(props.railPins === undefined ? {} : { railPins: props.railPins })}
                {...(props.onNewCoordinatorInProject === undefined
                  ? {}
                  : { onNewCoordinator: props.onNewCoordinatorInProject })}
                onOpen={props.onProjectOpen}
                onReorder={props.onReorder}
                onRestore={props.onRestore}
                project={project}
                {...(previousProject === undefined
                  ? {}
                  : { previousProjectId: previousProject.id })}
                {...(nextProject === undefined ? {} : { nextProjectId: nextProject.id })}
              />
              {props.onNewThreadInProject === undefined ? null : (
                <OctantButton
                  aria-label={
                    props.newThreadVerb === "thread"
                      ? `New thread in ${project.name}`
                      : `New chat in ${project.name}`
                  }
                  className="project-row__action project-row__action--icon project-row__new-thread window-no-drag"
                  onClick={() => props.onNewThreadInProject!(project.id)}
                  size="icon-sm"
                  title={props.newThreadVerb === "thread" ? "New thread" : "New chat"}
                  type="button"
                  variant="ghost"
                >
                  <SquarePen aria-hidden="true" size={16} />
                </OctantButton>
              )}
            </div>
            {showNested && expanded && nestedThreads.length > 0 ? (
              <ProjectThreadList
                {...(props.threadActions === undefined ? {} : { actions: props.threadActions })}
                {...(props.activeThreadId === undefined
                  ? {}
                  : { activeThreadId: props.activeThreadId })}
                {...(props.onRenameThread === undefined
                  ? {}
                  : { onRenameThread: props.onRenameThread })}
                collapsedLimit={SIDEBAR_THREAD_LIMIT}
                // Only Code threads carry a checkout or a coordinator, so Chat
                // and Work Projects never split.
                groupByCheckout
                groupCoordinators
                id={projectThreadListId(project.id)}
                label={`Threads in ${project.name}`}
                onSelectThread={props.onSelectThread!}
                {...(props.projectNameForThread === undefined
                  ? {}
                  : { projectNameForThread: props.projectNameForThread })}
                threads={nestedThreads}
              />
            ) : null}
          </div>
        );
      })}
    </section>
  );
}

/**
 * What a folded Project says about the threads it is hiding.
 *
 * It appears only while the threads are out of sight. An open Project's rows
 * already carry their own marks, and repeating the strongest one on the heading
 * above them would say the same thing twice in the space of two lines.
 *
 * The mark is the one its rows wear, so opening the Project shows the reader
 * exactly the state the heading reported, in the same shape.
 *
 * It obeys the same Status row property as those rows. A reader who turned
 * status marks off asked not to be told what threads are doing, and folding a
 * Project is not consent to be told anyway.
 */
function ProjectStatusRollup(props: {
  readonly projectName: string;
  readonly threads: ReadonlyArray<ChatThreadNavigationItem>;
}) {
  const shows = useSidebarRowProperties();
  const now = useMinuteClock();
  if (!shows.status) return null;
  const rollup = rollUpSidebarProjectStatus(
    props.threads.map((thread) => threadRowStatusInput(thread, now)),
  );
  if (rollup === undefined) return null;
  const label = describeSidebarProjectStatus(props.projectName, rollup);
  const Icon = sidebarThreadStatusIcon(rollup.status);
  return (
    <span aria-label={label} className="project-row__rollup" role="img" title={label}>
      <span
        aria-hidden="true"
        className="sidebar-navigation__thread-status"
        data-activity={rollup.status}
      >
        {Icon === undefined ? null : <Icon aria-hidden="true" size={16} />}
      </span>
      {rollup.count > 1 ? (
        <span aria-hidden="true" className="project-row__rollup-count">
          {rollup.count}
        </span>
      ) : null}
    </span>
  );
}

function ProjectActionsMenu(props: ProjectActionsMenuProps) {
  // The items load when the menu first opens and stay drawn after, so the
  // menu's close animation runs as it always has.
  const [wanted, setWanted] = useState(false);
  // Each opening, so a menu that failed to load says so again when reopened.
  const [asked, setAsked] = useState(0);
  const onAddToAnotherComputer = useContext(AddRepositoryToComputerContext);
  return (
    <OctantMenuRoot
      onOpenChange={(next) => {
        if (!next) return;
        setWanted(true);
        setAsked((count) => count + 1);
      }}
    >
      <OctantMenuTrigger
        aria-label={`Project actions for ${props.project.name}`}
        className="project-row__action project-row__action--icon inline-flex items-center justify-center window-no-drag"
        render={<OctantButton size="icon-sm" variant="ghost" />}
      >
        <Ellipsis aria-hidden="true" size={16} />
      </OctantMenuTrigger>
      {/* The items load when the menu first opens, not with the sidebar. */}
      {wanted ? (
        <LazyPartBoundary asked={asked} what="this Project's menu">
          <Suspense fallback={null}>
            <ProjectActionsMenuItems
              {...props}
              colors={PROJECT_ACTION_COLORS}
              onAddToAnotherComputer={onAddToAnotherComputer}
              railFullReason={RAIL_FULL_REASON}
              railLimit={RAIL_PROJECT_LIMIT}
            />
          </Suspense>
        </LazyPartBoundary>
      ) : null}
    </OctantMenuRoot>
  );
}

const PROJECT_ACTION_COLORS = {
  items: PROJECT_COLOR_MENU_ITEMS,
  valueOf: projectColorMenuValue,
  fromValue: projectColorFromMenuValue,
};

function sortProjects(
  projects: ReadonlyArray<ProjectSummary>,
  sort: ProjectSort,
): ReadonlyArray<ProjectSummary> {
  if (sort === "manual") return projects;
  return [...projects].sort((left, right) =>
    sort === "updated"
      ? String(right.updatedAt).localeCompare(String(left.updatedAt))
      : left.name.localeCompare(right.name, undefined, { sensitivity: "base" }),
  );
}

const THREAD_ARRANGEMENT_OPTIONS = [
  { id: "status", label: "Status", Icon: ListChecks },
  { id: "projects", label: "Project tree", Icon: FolderTree },
  { id: "activity", label: "Activity feed", Icon: History },
] as const;

const THREAD_FOLDERS_ARRANGEMENT_OPTION = {
  id: "folders",
  label: "Folders",
  Icon: Folders,
} as const;

function threadArrangementOptions(threadFoldersEnabled: boolean) {
  return threadFoldersEnabled
    ? ([...THREAD_ARRANGEMENT_OPTIONS, THREAD_FOLDERS_ARRANGEMENT_OPTION] as const)
    : THREAD_ARRANGEMENT_OPTIONS;
}

/**
 * The list's arrangements as the first group of the filter menu. Choosing one
 * closes the menu, since it replaces the list. "Folders" appears only when the
 * opt-in Thread folders setting is turned on.
 */
function ThreadListViewGroup(props: {
  readonly arrangement: SidebarThreadArrangement;
  readonly onChange: (arrangement: SidebarThreadArrangement) => void;
}) {
  const threadFoldersEnabled = useContext(ThreadFoldersEnabledContext);
  const options = threadArrangementOptions(threadFoldersEnabled);
  return (
    <OctantMenuGroup>
      <OctantMenuGroupLabel>Show threads as</OctantMenuGroupLabel>
      <OctantMenuRadioGroup
        onValueChange={(value) => {
          const next = options.find((option) => option.id === value);
          if (next !== undefined) props.onChange(next.id);
        }}
        value={props.arrangement}
      >
        {options.map((option) => (
          <OctantMenuRadioItem closeOnClick key={option.id} label={option.label} value={option.id}>
            <option.Icon aria-hidden="true" size={16} />
            {option.label}
          </OctantMenuRadioItem>
        ))}
      </OctantMenuRadioGroup>
    </OctantMenuGroup>
  );
}

/**
 * The same choice where there is no filter menu to hold it (a list with no
 * Project views yet): a single glyph for the current arrangement, so the way
 * to the feed or the Project tree is never what went missing.
 */
function ThreadListViewMenu(props: {
  readonly coordinatorFilter?: CoordinatorFilter | undefined;
  readonly arrangement: SidebarThreadArrangement;
  readonly onChange: (arrangement: SidebarThreadArrangement) => void;
  readonly onCustomizeRows?: () => void;
}) {
  const threadFoldersEnabled = useContext(ThreadFoldersEnabledContext);
  const options = threadArrangementOptions(threadFoldersEnabled);
  const current = options.find((option) => option.id === props.arrangement) ?? options[0];
  return (
    <OctantMenuRoot>
      <OctantMenuTrigger
        aria-label="Thread list view"
        className="code-project-views__filter project-nav__list-switch window-no-drag"
        title="Thread list view"
      >
        <current.Icon aria-hidden="true" size={16} />
      </OctantMenuTrigger>
      <OctantMenuPortal>
        <OctantMenuPositioner align="end" className="outline-none window-no-drag" side="bottom">
          <OctantMenuPopup aria-label="Thread list view" className="min-w-[14rem]">
            <ThreadListViewGroup arrangement={props.arrangement} onChange={props.onChange} />
            {props.coordinatorFilter && (
              <OctantMenuCheckboxItem
                checked={props.coordinatorFilter.active}
                onCheckedChange={props.coordinatorFilter.onChange}
              >
                Coordinators
              </OctantMenuCheckboxItem>
            )}
            {props.onCustomizeRows === undefined ? null : (
              <>
                <OctantMenuSeparator />
                <OctantMenuActionItem onClick={props.onCustomizeRows}>
                  Customize thread rows…
                </OctantMenuActionItem>
              </>
            )}
          </OctantMenuPopup>
        </OctantMenuPositioner>
      </OctantMenuPortal>
    </OctantMenuRoot>
  );
}

function ActivityThreadList(props: {
  readonly lineageThreads: ReadonlyArray<ChatThreadNavigationItem>;
  readonly actions: ThreadRowActions;
  readonly activeThreadId?: string;
  readonly openThreadIds?: ReadonlyArray<string>;
  readonly emptyLabel?: string;
  readonly groups: ReturnType<typeof buildSidebarActivityView>["groups"];
  readonly onSelectThread: (threadId: string) => void;
  /** Status groups say how many threads each holds; the feed's days do not. */
  readonly counted?: boolean;
  /** Whose folded Status groups this window remembers. */
  readonly mode?: SidebarActivityMode;
  /** The Pinned group takes a dragged row to pin it, where the host has list pins. */
  readonly pinTarget?: boolean;
  /** False draws each group as rows alone, with no heading and no fold. */
  readonly headings?: boolean;
}) {
  // Every other group is bounded by its day. "Earlier" is everything older than
  // a week, so it is the one group that only grows, and left open it pushed the
  // recent groups' neighbours off the bottom of a feed meant for what happened
  // lately. It starts folded; the thread the workspace is showing stays visible
  // while it is, as it does in a folded Project list.
  // When "Earlier" is also the newest group there is nothing recent to look
  // at, and a fold left shut would leave the column empty behind one heading,
  // so it starts open then.
  const [earlierToggled, setEarlierToggled] = useState<boolean | null>(null);
  const earlierOpen = earlierToggled ?? props.groups[0]?.id === EARLIER_ACTIVITY_GROUP_ID;
  const earlierShown = earlierOpen;
  const earlierThreadsId = useId();
  // Every Status group folds. "Idle" alone held sixteen threads under "Ready for
  // review 1" and left no way to put them aside; the window remembers each
  // fold, so a reload or a switch back from the feed keeps it.
  const mode = props.mode ?? "chat";
  const [foldedStatusGroups, setFoldedStatusGroups] = useState(() => readFoldedStatusGroups(mode));
  useEffect(() => setFoldedStatusGroups(readFoldedStatusGroups(mode)), [mode]);
  const groupThreadsId = useId();
  function toggleStatusGroup(groupId: string) {
    const next = new Set(foldedStatusGroups);
    if (next.has(groupId)) next.delete(groupId);
    else next.add(groupId);
    setFoldedStatusGroups(next);
    writeFoldedStatusGroups(next, mode);
  }
  const openThreadSet = useMemo(
    () => (props.openThreadIds === undefined ? undefined : new Set(props.openThreadIds)),
    [props.openThreadIds],
  );
  if (props.groups.length === 0) {
    // A first run read a lone "No threads in this mode." in small type at the
    // top of an otherwise blank sidebar: it said what was missing but not what
    // to do. Name where threads will appear and how one starts.
    return props.emptyLabel === undefined ? (
      <div className="project-nav__empty project-nav__empty--first">
        <p className="project-nav__empty-title">No threads yet</p>
        <p>Start one from the composer. Your threads gather here.</p>
      </div>
    ) : (
      <p className="project-nav__empty" role="status">
        {props.emptyLabel}
      </p>
    );
  }
  return (
    <div className="activity-nav">
      {props.groups.map((group) => {
        const headed = props.headings !== false;
        const statusFold = headed && props.counted === true;
        const folds = statusFold || (headed && group.id === EARLIER_ACTIVITY_GROUP_ID);
        const shown = statusFold ? !foldedStatusGroups.has(group.id) : earlierShown;
        const threadsId = statusFold ? `${groupThreadsId}-${group.id}` : earlierThreadsId;
        const threads =
          !folds || shown
            ? group.threads
            : group.threads.filter((thread) => thread.navigationId === props.activeThreadId);
        const row = (thread: SidebarActivityThread) => (
          <ActivityThreadButton
            // Only a row in the Pinned heading leaves Pinned when it is
            // dragged out. With no headings a pinned row has no group to
            // leave, and a drag aimed at a pane that ended over the list,
            // or one dropped back where it started, unpinned it. Unpin
            // stays on the row's menu and in the palette.
            {...(group.id === "pinned" ? { inPinnedGroup: true } : {})}
            actions={props.actions}
            isOpen={openThreadSet?.has(thread.navigationId) === true}
            key={thread.navigationId}
            lineageThreads={props.lineageThreads}
            onSelectThread={props.onSelectThread}
            selected={props.activeThreadId === thread.navigationId}
            thread={thread}
          />
        );
        return (
          <section
            aria-label={group.label}
            className="activity-nav__group"
            key={group.id}
            {...(group.id === "pinned" && props.pinTarget === true
              ? { "data-sidebar-row-drop": "pinned" }
              : {})}
          >
            {!headed ? null : folds ? (
              <h2 className="oct-nav-group sidebar-section">
                <OctantButton
                  aria-controls={threadsId}
                  aria-expanded={shown}
                  className="activity-nav__fold"
                  onClick={() =>
                    statusFold ? toggleStatusGroup(group.id) : setEarlierToggled(!earlierOpen)
                  }
                  type="button"
                  variant="link"
                >
                  <span>{group.label}</span>{" "}
                  <span className="activity-nav__fold-count">{group.threads.length}</span>
                  <ChevronRight aria-hidden="true" size={12} />
                </OctantButton>
              </h2>
            ) : (
              <h2 className="oct-nav-group sidebar-section">{group.label}</h2>
            )}
            <div className="activity-nav__threads" id={folds ? threadsId : undefined}>
              {threads.length > THREAD_VIRTUALIZATION_THRESHOLD ? (
                <VirtualThreadRows
                  activeId={props.activeThreadId}
                  id={(thread) => thread.navigationId}
                  items={threads}
                  row={row}
                />
              ) : (
                threads.map(row)
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}

/**
 * Hands the list's own controls, the Project scope and the view button, up into
 * the second row of the sidebar's head, before the mode switch, when the list
 * stands in a sidebar that has one, and leaves them at the list's start otherwise (a list drawn alone).
 * The slot is looked for before the first paint, so the controls are never seen
 * in one place and then in the other.
 */
function SidebarHeadScope(props: { readonly children: ReactNode }) {
  const anchor = useRef<HTMLDivElement>(null);
  const [slot, setSlot] = useState<Element | null>(null);
  useLayoutEffect(() => {
    setSlot(
      anchor.current
        ?.closest("[data-octant-sidebar]")
        ?.querySelector("[data-octant-sidebar-scope]") ?? null,
    );
  }, []);
  if (slot !== null) return createPortal(props.children, slot);
  return (
    <div className="project-nav__toolbar-home" ref={anchor}>
      {props.children}
    </div>
  );
}

const ActivityThreadButton = memo(function ActivityThreadButton(props: {
  /** The row sits in the Pinned group, so dragging it out unpins it. */
  readonly inPinnedGroup?: boolean;
  readonly isOpen: boolean;
  readonly lineageThreads: ReadonlyArray<ChatThreadNavigationItem>;
  readonly actions: ThreadRowActions;
  readonly selected: boolean;
  readonly onSelectThread: (threadId: string) => void;
  readonly thread: SidebarActivityThread;
}) {
  const shows = useSidebarRowProperties();
  const rowLayout = useSidebarRowLayout();
  const environment = useThreadRowEnvironment(props.thread.projectId);
  const tabs = useContext(SidebarThreadTabsContext);
  // A Status row drags into the workspace exactly as a Project tree row does.
  // Only the tree's rows offered themselves, so in Status, the arrangement the
  // sidebar opens on, a thread could be opened by a click and never placed.
  const drag = useContext(SidebarThreadDragContext);
  const rowId = props.thread.navigationId;
  const parentTitle = lineageParentTitle(props.thread, props.lineageThreads);
  const selected = props.selected;
  const showsProject =
    rowLayout === undefined
      ? shows.project
      : sidebarRowLayoutHasField(rowLayout, "project-icon") ||
        sidebarRowLayoutHasField(rowLayout, "project-name");
  const showsBranch =
    rowLayout === undefined ? shows.branch : sidebarRowLayoutHasField(rowLayout, "branch");
  const showsPullRequest =
    rowLayout === undefined
      ? shows.pullRequest
      : sidebarRowLayoutHasField(rowLayout, "pull-request");
  const showsIssues =
    rowLayout === undefined
      ? shows.pullRequest
      : sidebarRowLayoutHasField(rowLayout, "linked-issues");
  const showsTimeAndStatus =
    rowLayout === undefined
      ? shows.lastUpdated
      : sidebarRowLayoutHasField(rowLayout, "time-and-status");
  const showsStatus = rowLayout === undefined ? shows.status : true;
  const showsLiveStep =
    rowLayout === undefined ? shows.status : sidebarRowLayoutHasField(rowLayout, "live-step");
  const showsEnvironment =
    rowLayout !== undefined &&
    sidebarRowLayoutHasField(rowLayout, "environment") &&
    (environment.kind === "remote" || rowLayout.showLocalEnvironment === true);
  const showsTerminals =
    rowLayout === undefined || sidebarRowLayoutHasField(rowLayout, "running-terminals");
  const showsSubagents =
    rowLayout === undefined || sidebarRowLayoutHasField(rowLayout, "running-subagents");
  const pullRequest = showsPullRequest ? props.thread.pullRequests?.items[0] : undefined;
  const morePullRequests = morePullRequestsThanTheFirst(props.thread.pullRequests);
  const rawCounts =
    showsPullRequest || showsIssues ? threadRowCounts(props.thread) : NO_THREAD_ROW_COUNTS;
  const rowCounts = {
    ...(showsPullRequest && rawCounts.stack !== undefined ? { stack: rawCounts.stack } : {}),
    ...(showsIssues && rawCounts.issueKey !== undefined ? { issueKey: rawCounts.issueKey } : {}),
    ...(showsIssues && rawCounts.issueCount !== undefined
      ? { issueCount: rawCounts.issueCount }
      : {}),
  };
  const checkout = showsBranch ? props.thread.checkoutChip : undefined;
  const rowTerminalCount = showsTerminals ? props.thread.runningTerminalCount : undefined;
  const rowSubagentCount = showsSubagents ? props.thread.runningSubagentCount : undefined;
  // As in the Project tree, a rested row keeps its wake time even when Last
  // updated is hidden.
  const now = useMinuteClock();
  const age = threadRowAgeFact(props.thread, showsTimeAndStatus, now, useTimestampFormat());
  const rowState = showsStatus
    ? threadRowState({
        activity: props.thread.activity,
        unread: props.thread.unread,
        woke: props.thread.woke,
        followUp: props.thread.followUp,
        startedAt: props.thread.turnStartedAt,
        waitingSince: props.thread.waitingSince,
        awaitingKind: props.thread.awaitingKind,
        limited: props.thread.limited,
        failed: props.thread.latestTurnFailed === true,
        shelf: props.thread.shelf,
        updatedAt: props.thread.updatedAt,
        now,
      })
    : NO_THREAD_ROW_STATE;
  const workingLine = useWorkingRowLine(
    props.thread,
    showsLiveStep && rowState.state?.status === "working",
  );
  // A thread waiting on the person that the window does not show can be
  // answered or opened from its row's hover card and menus; one on screen has
  // its card in the thread. The row itself only says in a word that it waits,
  // so it keeps its height and nothing under it moves.
  // A thread whose pane sits behind a page such as Board stays open, but its
  // card is not on screen, so the window's shown threads decide, not the open ones.
  // Whether it waits is the thread's own fact, the one Status groups it under
  // Needs you by, not the Status mark: a person who hides that mark still
  // finds the thread under Needs you and can still answer it there.
  const pendingRequests = useContext(SidebarPendingRequestsContext);
  const onScreen = pendingRequests?.shows(rowId) ?? (selected || props.isOpen);
  const answersHere = props.thread.activity === "attention" && !onScreen;
  const listWaiting = pendingRequests?.listWaiting;
  const waitingThreadId = props.thread.threadId;
  const movedAt = props.thread.updatedAt;
  useEffect(
    () =>
      answersHere && listWaiting !== undefined ? listWaiting(waitingThreadId, movedAt) : undefined,
    [answersHere, listWaiting, movedAt, waitingThreadId],
  );
  const ask = answersHere ? pendingRequests?.forThread(props.thread.threadId) : undefined;
  // What is asked is read aloud with the row's name; it is drawn on the card.
  const spokenLine = ask === undefined ? workingLine : { ...workingLine, activity: ask.text };
  const time = threadRowTime(rowState.state, age, showsTimeAndStatus);
  const openThread = () => {
    tabs?.openAsPreview(props.thread.threadId);
    props.onSelectThread(props.thread.navigationId);
  };
  const hasMenu = !threadRowMenuIsEmpty(props.actions);
  const inlineActions = hasInlineActions(props.actions);

  const row = (
    <OctantButton
      aria-current={selected ? "page" : undefined}
      aria-label={sidebarThreadRowLabel({
        title: props.thread.title,
        ...(showsProject ? { projectName: props.thread.projectName } : {}),
        ...(showsEnvironment ? { environment: environment.label } : {}),
        ...(checkout === undefined ? {} : { branch: checkout.label }),
        ...(pullRequest === undefined ? {} : { pullRequest, morePullRequests }),
        ...rowCounts,
        ...(rowTerminalCount === undefined ? {} : { runningTerminalCount: rowTerminalCount }),
        ...(rowSubagentCount === undefined ? {} : { runningSubagentCount: rowSubagentCount }),
        ...(rowState.label === undefined ? {} : { state: rowState.label }),
        ...spokenLine,
        age: age?.wakes ? (age.title ?? age.label) : age?.label,
        wakes: age?.wakes,
      })}
      className="sidebar-navigation__thread activity-nav__thread justify-start"
      data-attention={props.thread.attention}
      data-idle={
        props.thread.activity === "idle" && rowState.state === undefined ? "true" : undefined
      }
      data-thread-id={props.thread.threadId}
      onClick={() => {
        // The click that ends a drag belongs to the drop, not to the row.
        if (drag?.consumeThreadClickSuppression(rowId) === true) return;
        tabs?.openAsPreview(props.thread.threadId);
        props.onSelectThread(props.thread.navigationId);
      }}
      onDoubleClick={() => tabs?.keep(props.thread.threadId)}
      {...threadRowFileDrop(
        () => {
          tabs?.openAsPreview(props.thread.threadId);
          props.onSelectThread(props.thread.navigationId);
        },
        drag === null ? undefined : (files) => drag.offerFiles(props.thread.threadId, files),
      )}
      {...(drag === null
        ? {}
        : {
            onPointerCancel: drag.onPointerCancel,
            onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) =>
              drag.beginThreadDrag(event, {
                rowId,
                threadId: props.thread.threadId,
                title: props.thread.title,
                ...(props.thread.projectId === undefined
                  ? {}
                  : { projectId: props.thread.projectId }),
                ...(props.thread.pinned === true ? { pinned: true } : {}),
                ...(props.thread.shelf === undefined ? {} : { shelf: props.thread.shelf }),
                ...(props.inPinnedGroup === true ? { fromPinned: true } : {}),
              }),
            onPointerMove: drag.onPointerMove,
            onPointerUp: drag.onPointerUp,
          })}
      type="button"
      variant="bare"
    >
      <SidebarThreadRowContent
        {...(rowLayout === undefined ? {} : { layout: rowLayout })}
        {...(showsEnvironment ? { environment } : {})}
        {...(time === undefined ? {} : { age: time })}
        {...(checkout === undefined ? {} : { checkout })}
        {...(props.thread.coordinator === true ? { coordinator: true } : {})}
        {...(props.thread.coordinatorTitle === undefined
          ? {}
          : {
              coordinatorName: props.thread.coordinatorTitle,
              workerOf: props.thread.coordinatorTitle,
            })}
        {...(showsProject ? { projectName: props.thread.projectName } : {})}
        {...(showsProject && props.thread.projectId !== undefined
          ? { projectId: String(props.thread.projectId) }
          : {})}
        {...(props.thread.provider === undefined ? {} : { provider: props.thread.provider })}
        {...(pullRequest === undefined ? {} : { pullRequest, morePullRequests })}
        {...rowCounts}
        {...(rowTerminalCount === undefined ? {} : { runningTerminalCount: rowTerminalCount })}
        {...(rowSubagentCount === undefined ? {} : { runningSubagentCount: rowSubagentCount })}
        {...(rowState.state === undefined ? {} : { state: rowState.state })}
        {...workingLine}
        threadId={props.thread.threadId}
        {...(showsStatus && props.thread.hiddenWorkers !== undefined
          ? {
              workerCounts: (
                <CoordinatorWorkerCounts
                  coordinatorTitle={props.thread.title}
                  hidden={props.thread.hiddenWorkers}
                  workers={[]}
                />
              ),
            }
          : {})}
        title={props.thread.title}
      />
    </OctantButton>
  );
  const listed = hasMenu ? (
    <ThreadRowContextMenu
      actions={props.actions}
      className="activity-nav__row"
      inlineActions={inlineActions}
      {...(parentTitle === undefined ? {} : { lineageParentTitle: parentTitle })}
      projectName={props.thread.projectName}
      row={row}
      thread={props.thread}
      {...(selected ? { threadInView: true } : {})}
    />
  ) : (
    <div className="activity-nav__row">
      <ThreadRowInfoPopup
        {...(parentTitle === undefined ? {} : { lineageParentTitle: parentTitle })}
        actions={props.actions}
        projectName={props.thread.projectName}
        thread={props.thread}
        {...(selected ? { threadInView: true } : {})}
      >
        {row}
      </ThreadRowInfoPopup>
    </div>
  );
  if (!answersHere) return listed;
  return (
    <ThreadRowAskContext.Provider value={{ ask, onOpen: openThread, title: props.thread.title }}>
      {listed}
    </ThreadRowAskContext.Provider>
  );
});

function CodeProjectViewSwitcher(props: {
  readonly onCreate: () => void;
  readonly onDelete: (viewId: string) => void;
  readonly onEdit: (viewId: string) => void;
  readonly onSelect: (viewId: string) => void;
  readonly filters: ProjectViewFilters;
  readonly onFiltersChange: (filters: ProjectViewFilters) => void;
  readonly onCustomizeRows?: () => void;
  readonly environmentOptions: ReadonlyArray<ProjectViewEnvironment>;
  readonly presentation: ProjectViewSwitcherPresentation;
  readonly onPresentationChange?: (presentation: ProjectViewSwitcherPresentation) => void;
  readonly projectCountFor: (viewId: string) => number;
  readonly state: CodeProjectViewState;
  /** How the thread list is arranged; absent where the list has nothing to arrange. */
  readonly coordinatorFilter?: CoordinatorFilter | undefined;
  readonly arrangement?: SidebarThreadArrangement;
  readonly onArrangementChange?: (arrangement: SidebarThreadArrangement) => void;
  /** Whether the custom activity range dialog is open; held by the sidebar. */
  readonly rangeOpen: boolean;
  readonly onRangeOpenChange: (open: boolean) => void;
}) {
  const allProjectsView = {
    id: ALL_CODE_PROJECTS_VIEW_ID,
    name: ALL_CODE_PROJECTS_VIEW_NAME,
    icon: DEFAULT_CODE_PROJECT_VIEW_ICON,
    color: DEFAULT_CODE_PROJECT_VIEW_COLOR,
  } as const;
  const options: ReadonlyArray<Pick<CodeProjectView, "id" | "name" | "icon" | "color">> = [
    allProjectsView,
    ...props.state.views,
  ];
  const active =
    options.find((option) => option.id === props.state.activeViewId) ?? allProjectsView;
  const newViewButton = (
    <OctantButton
      aria-label="New project view"
      className="code-project-views__new"
      onClick={props.onCreate}
      size="icon"
      title="New project view"
      type="button"
      variant="bare"
    >
      <Plus aria-hidden="true" size={16} />
    </OctantButton>
  );
  const contextItemsFor = (
    view: Pick<CodeProjectView, "id" | "name">,
  ): ReadonlyArray<OctantMenuItem> => [
    {
      disabled: true,
      label: `${view.name} · Projects ${props.projectCountFor(view.id)}`,
      value: "summary",
    },
    ...(view.id === ALL_CODE_PROJECTS_VIEW_ID
      ? []
      : [
          { label: "Edit view", value: "edit" },
          { destructive: true, label: "Delete view", value: "delete" },
        ]),
  ];
  const onContextValue = (view: Pick<CodeProjectView, "id" | "name">, value: string): void => {
    if (value === "edit") props.onEdit(view.id);
    if (value === "delete") props.onDelete(view.id);
  };
  return (
    <div className="code-project-views">
      {props.presentation === "inline" ? (
        <div aria-label="Project views" className="code-project-views__inline" role="group">
          {options.map((option) => (
            <CodeProjectViewChip
              key={option.id}
              onDelete={props.onDelete}
              onEdit={props.onEdit}
              onSelect={props.onSelect}
              projectCount={props.projectCountFor(option.id)}
              selected={option.id === active.id}
              view={option}
            />
          ))}
          {newViewButton}
        </div>
      ) : (
        <div className="code-project-views__row">
          <OctantContextMenu
            items={contextItemsFor(active)}
            onValueChange={(value) => onContextValue(active, value)}
            triggerClassName="code-project-views__trigger-wrap"
          >
            <OctantMenu
              actions={[
                {
                  icon: <Plus aria-hidden="true" size={16} />,
                  label: "New view",
                  onSelect: props.onCreate,
                },
                ...(active.id === ALL_CODE_PROJECTS_VIEW_ID
                  ? []
                  : [
                      {
                        label: "Edit view",
                        onSelect: () => props.onEdit(active.id),
                      },
                      {
                        destructive: true,
                        label: "Delete view",
                        onSelect: () => props.onDelete(active.id),
                      },
                    ]),
              ]}
              items={options.map((option) => ({
                icon: <CodeProjectViewGlyph color={option.color} icon={option.icon} />,
                label: option.name,
                value: option.id,
              }))}
              onValueChange={props.onSelect}
              trigger={
                <span className="code-project-views__trigger">
                  <CodeProjectViewGlyph color={active.color} icon={active.icon} />
                  <span className="code-project-views__name">{active.name}</span>
                  <ChevronDown
                    aria-hidden="true"
                    className="code-project-views__chevron"
                    size={16}
                  />
                </span>
              }
              triggerLabel="Project view"
              value={props.state.activeViewId}
            />
          </OctantContextMenu>
        </div>
      )}
      <ProjectViewFilterMenu
        coordinatorFilter={props.coordinatorFilter}
        environmentOptions={props.environmentOptions}
        filters={props.filters}
        onChange={props.onFiltersChange}
        onCreateView={props.onCreate}
        presentation={props.presentation}
        {...(props.onPresentationChange === undefined
          ? {}
          : { onPresentationChange: props.onPresentationChange })}
        {...(props.arrangement === undefined || props.onArrangementChange === undefined
          ? {}
          : { arrangement: props.arrangement, onArrangementChange: props.onArrangementChange })}
        {...(props.onCustomizeRows === undefined ? {} : { onCustomizeRows: props.onCustomizeRows })}
        rangeOpen={props.rangeOpen}
        onRangeOpenChange={props.onRangeOpenChange}
      />
    </div>
  );
}

/**
 * One project view in the rail: click to switch to it, right-click to ask about
 * it.
 *
 * The count and the two edits used to sit pinned under the rail, describing
 * whichever view happened to be active. There they read as a permanent part of
 * the sidebar and answered for a view the reader had not asked about. On the
 * view itself they are about the one that was right-clicked, and they are only
 * there when someone asks.
 */
function CodeProjectViewChip(props: {
  readonly onDelete: (viewId: string) => void;
  readonly onEdit: (viewId: string) => void;
  readonly onSelect: (viewId: string) => void;
  readonly projectCount: number;
  readonly selected: boolean;
  readonly view: Pick<CodeProjectView, "id" | "name" | "icon" | "color">;
}) {
  return (
    <OctantContextMenu
      items={[
        {
          disabled: true,
          label: `${props.view.name} · Projects ${props.projectCount}`,
          value: "summary",
        },
        ...(props.view.id === ALL_CODE_PROJECTS_VIEW_ID
          ? []
          : [
              { label: "Edit view", value: "edit" },
              { destructive: true, label: "Delete view", value: "delete" },
            ]),
      ]}
      onValueChange={(value) => {
        if (value === "edit") props.onEdit(props.view.id);
        if (value === "delete") props.onDelete(props.view.id);
      }}
    >
      <OctantButton
        aria-label={props.view.name}
        aria-pressed={props.selected}
        className="code-project-views__inline-button"
        onClick={() => props.onSelect(props.view.id)}
        title={props.view.name}
        type="button"
        variant="bare"
      >
        <CodeProjectViewGlyph color={props.view.color} icon={props.view.icon} />
        <span className="code-project-views__inline-label">
          {props.view.id === ALL_CODE_PROJECTS_VIEW_ID ? "All" : props.view.name}
        </span>
      </OctantButton>
    </OctantContextMenu>
  );
}

function ProjectViewFilterMenu(props: {
  readonly environmentOptions: ReadonlyArray<ProjectViewEnvironment>;
  readonly filters: ProjectViewFilters;
  readonly onChange: (filters: ProjectViewFilters) => void;
  readonly onCreateView?: () => void;
  readonly presentation: ProjectViewSwitcherPresentation;
  readonly onPresentationChange?: (presentation: ProjectViewSwitcherPresentation) => void;
  readonly coordinatorFilter?: CoordinatorFilter | undefined;
  readonly arrangement?: SidebarThreadArrangement;
  readonly onArrangementChange?: (arrangement: SidebarThreadArrangement) => void;
  readonly onCustomizeRows?: () => void;
  readonly rangeOpen: boolean;
  readonly onRangeOpenChange: (open: boolean) => void;
}) {
  const activityRangeErrorId = useId();
  const rangeTitleId = useId();
  // Held by the sidebar, not here: choosing a custom range can empty the list,
  // which moves these controls out of the Projects heading and remounts them,
  // and a dialog open in local state closed under the person.
  const rangeOpen = props.rangeOpen;
  const setRangeOpen = props.onRangeOpenChange;
  const triggerRef = useRef<HTMLButtonElement>(null);
  // The items load when the menu first opens and stay drawn after.
  const [wanted, setWanted] = useState(false);
  const options = useMemo(() => {
    const local = { id: "local", name: "Local" };
    return [local, ...props.environmentOptions.filter((option) => option.id !== local.id)].filter(
      (option, index, all) => all.findIndex((candidate) => candidate.id === option.id) === index,
    );
  }, [props.environmentOptions]);
  const environmentSelection = props.filters.environmentIds;
  const activityRangeError = projectViewActivityRangeError(props.filters);
  const activeCount =
    (props.coordinatorFilter?.active ? 1 : 0) +
    (props.filters.lifecycle === "active" ? 0 : 1) +
    (environmentSelection.length > 0 ? 1 : 0) +
    ((props.filters.statuses?.length ?? 0) > 0 ? 1 : 0) +
    (props.filters.showEmptyProjects ? 0 : 1) +
    (props.filters.grouping === "project" ? 0 : 1) +
    (props.filters.sorting === "recency" ? 0 : 1) +
    (props.filters.activity === "all" ? 0 : 1);
  const triggerLabel =
    activeCount === 0 ? "Project view filters" : `Project view filters, ${activeCount} active`;

  function update(change: Partial<ProjectViewFilters>): void {
    props.onChange({ ...props.filters, ...change });
  }

  return (
    <>
      <OctantMenuRoot onOpenChange={(next) => next && setWanted(true)}>
        <OctantMenuTrigger
          ref={triggerRef}
          aria-label={triggerLabel}
          className="code-project-views__filter window-no-drag"
          data-active-filters={activeCount > 0 ? "true" : undefined}
          title={triggerLabel}
        >
          <Filter aria-hidden="true" size={16} />
          {activeCount > 0 ? (
            <span aria-hidden="true" className="code-project-views__filter-dot" />
          ) : null}
        </OctantMenuTrigger>
        {/* The items load when the menu first opens, not with the sidebar. */}
        {wanted ? (
          <LazyPartBoundary what="the Project view filters">
            <Suspense fallback={null}>
              <ProjectViewFilterMenuItems
                coordinatorFilter={props.coordinatorFilter}
                activeCount={activeCount}
                environmentOptions={options}
                filters={props.filters}
                kit={PROJECT_VIEW_FILTER_KIT}
                onChange={props.onChange}
                {...(props.onCreateView === undefined ? {} : { onCreateView: props.onCreateView })}
                onRangeOpen={() => setRangeOpen(true)}
                presentation={props.presentation}
                {...(props.onCustomizeRows === undefined
                  ? {}
                  : { onCustomizeRows: props.onCustomizeRows })}
                {...(props.onPresentationChange === undefined
                  ? {}
                  : { onPresentationChange: props.onPresentationChange })}
                {...(props.arrangement === undefined || props.onArrangementChange === undefined
                  ? {}
                  : {
                      arrangement: props.arrangement,
                      onArrangementChange: props.onArrangementChange,
                    })}
              />
            </Suspense>
          </LazyPartBoundary>
        ) : null}
      </OctantMenuRoot>
      <OctantDialog
        label="Custom activity range"
        labelledBy={rangeTitleId}
        className="project-dialog"
        open={rangeOpen}
        onClose={() => setRangeOpen(false)}
        restoreFocus={triggerRef}
      >
        <h1 id={rangeTitleId}>Custom activity range</h1>

        <OctantField className="gap-1 px-2 py-1">
          <OctantFieldLabel>From</OctantFieldLabel>
          <OctantInput
            aria-describedby={activityRangeError === undefined ? undefined : activityRangeErrorId}
            aria-invalid={activityRangeError === undefined ? undefined : true}
            aria-label="Activity from"
            onChange={(event) =>
              update({
                activityRange: {
                  ...(props.filters.activityRange?.to === undefined
                    ? {}
                    : { to: props.filters.activityRange.to }),
                  from: event.currentTarget.value,
                },
              })
            }
            onKeyDown={(event) => event.stopPropagation()}
            type="date"
            value={props.filters.activityRange?.from ?? ""}
          />
        </OctantField>
        <OctantField className="gap-1 px-2 py-1">
          <OctantFieldLabel>To</OctantFieldLabel>
          <OctantInput
            aria-describedby={activityRangeError === undefined ? undefined : activityRangeErrorId}
            aria-invalid={activityRangeError === undefined ? undefined : true}
            aria-label="Activity to"
            onChange={(event) =>
              update({
                activityRange: {
                  ...(props.filters.activityRange?.from === undefined
                    ? {}
                    : { from: props.filters.activityRange.from }),
                  to: event.currentTarget.value,
                },
              })
            }
            onKeyDown={(event) => event.stopPropagation()}
            type="date"
            value={props.filters.activityRange?.to ?? ""}
          />
        </OctantField>
        {activityRangeError === undefined ? null : (
          /* ui-boundary-exception: inline-field-error */
          <p className="px-2 pb-1 text-sm text-destructive" id={activityRangeErrorId} role="alert">
            {activityRangeError}
          </p>
        )}

        <div className="project-dialog__actions">
          <OctantButton type="button" onClick={() => setRangeOpen(false)}>
            Done
          </OctantButton>
        </div>
      </OctantDialog>
    </>
  );
}

function CodeProjectViewEditorDialog(props: {
  readonly mode: "create" | "edit";
  readonly onClose: () => void;
  readonly onSave: (input: CodeProjectViewInput) => void;
  readonly projects: ReadonlyArray<ProjectSummary>;
  readonly view?: CodeProjectView;
}) {
  const titleId = useId();
  const descriptionId = useId();
  const nameInputRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(props.view?.name ?? "");
  const [icon, setIcon] = useState<CodeProjectViewIcon>(
    props.view?.icon ?? DEFAULT_CODE_PROJECT_VIEW_ICON,
  );
  const [color, setColor] = useState<CodeProjectViewColor>(
    props.view?.color ?? DEFAULT_CODE_PROJECT_VIEW_COLOR,
  );
  const [selected, setSelected] = useState<ReadonlySet<string>>(
    () => new Set(props.view?.projectIds ?? []),
  );
  const title = props.mode === "create" ? "New project view" : "Edit project view";

  function toggle(projectId: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(projectId)) next.delete(projectId);
      else next.add(projectId);
      return next;
    });
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const normalized = name.trim();
    if (normalized === "") return;
    props.onSave({
      id: props.view?.id ?? createCodeProjectViewId(),
      name: normalized,
      projectIds: [...selected],
      icon,
      color,
    });
  }

  return (
    <OctantDialog
      className="project-dialog"
      initialFocus={nameInputRef}
      describedBy={descriptionId}
      label={title}
      labelledBy={titleId}
      onClose={props.onClose}
      open
      popupId="code-project-view-dialog"
    >
      <div className="project-dialog__header">
        <div>
          <span>Code</span>
          <h1 id={titleId}>{title}</h1>
        </div>
        <OctantButton
          aria-label="Close project view"
          onClick={props.onClose}
          size="icon"
          type="button"
          variant="ghost"
        >
          <X aria-hidden="true" size={16} />
        </OctantButton>
      </div>
      <p id={descriptionId}>
        Choose which saved Code Projects this sidebar view shows. A view changes only what the
        sidebar lists.
      </p>
      <form noValidate onSubmit={submit}>
        <label htmlFor="code-project-view-name">Project view name</label>
        <OctantInput
          id="code-project-view-name"
          onChange={(event) => setName(event.currentTarget.value)}
          placeholder="Main"
          ref={nameInputRef}
          required
          value={name}
        />
        <fieldset className="code-project-views__fieldset">
          <legend>Icon</legend>
          <div className="code-project-views__swatches">
            {CODE_PROJECT_VIEW_ICONS.map((candidate) => (
              <OctantButton
                aria-label={CODE_PROJECT_VIEW_ICON_LABELS[candidate]}
                aria-pressed={candidate === icon}
                className="code-project-views__swatch"
                key={candidate}
                onClick={() => setIcon(candidate)}
                size="icon"
                title={CODE_PROJECT_VIEW_ICON_LABELS[candidate]}
                type="button"
                variant="bare"
              >
                <CodeProjectViewGlyph color={color} icon={candidate} />
              </OctantButton>
            ))}
          </div>
        </fieldset>
        <fieldset className="code-project-views__fieldset">
          <legend>Color</legend>
          <div className="code-project-views__swatches">
            {CODE_PROJECT_VIEW_COLORS.map((candidate) => (
              <OctantButton
                aria-label={CODE_PROJECT_VIEW_COLOR_LABELS[candidate]}
                aria-pressed={candidate === color}
                className="code-project-views__swatch"
                key={candidate}
                onClick={() => setColor(candidate)}
                size="icon"
                title={CODE_PROJECT_VIEW_COLOR_LABELS[candidate]}
                type="button"
                variant="bare"
              >
                <span
                  aria-hidden="true"
                  className="code-project-views__color-dot"
                  data-view-color={candidate}
                />
              </OctantButton>
            ))}
          </div>
        </fieldset>
        <fieldset className="code-project-views__fieldset">
          <legend>Projects</legend>
          {props.projects.map((project) => (
            <label className="code-project-views__choice" key={project.id}>
              <OctantCheckbox
                checked={selected.has(String(project.id))}
                onChange={() => toggle(String(project.id))}
              />
              <span>{project.name}</span>
            </label>
          ))}
        </fieldset>
        <div className="project-dialog__actions">
          <OctantButton
            onClick={props.onClose}
            type="button"
            className="project-button project-button--quiet"
            variant="outline"
          >
            Cancel
          </OctantButton>
          <OctantButton disabled={name.trim() === ""} type="submit">
            {props.mode === "create" ? "Create project view" : "Save project view"}
          </OctantButton>
        </div>
      </form>
    </OctantDialog>
  );
}

/** The folder a Project's folder sits in: "Repos" for ~/Dev/Repos/brev. */
function parentFolderName(root: string): string {
  const segments = root.split("/").filter((segment) => segment.length > 0);
  return segments.at(-2) ?? "/";
}
