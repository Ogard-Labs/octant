import type { CoordinatorProgressLine } from "@octant/contracts";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { samePollingData } from "../polling/samePollingData";
import {
  coordinatorFilterHasNonDefaultVisibility,
  type CoordinatorFilter,
} from "../shell/coordinatorFilter";
import { useTimestampFormat } from "../theme/ThemeSettingsProvider";
import { CoordinatorThreadSection, CoordinatorWorkerCounts } from "./ProjectThreadList";
import { NO_THREAD_ROW_STATE, threadRowState, threadRowTime } from "./threadRowState";
import {
  CoordinatorProgressPrivacyContext,
  useMaskedProgressLine,
  useThreadRowEnvironment,
  useWorkingRowLine,
} from "./useWorkingRowLine";
import { ThreadRowAskContext } from "./threadRowAsk";
import { SidebarPendingRequestsContext } from "./sidebarPendingRequests";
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
  Archive,
  Box,
  Briefcase,
  Bug,
  ChevronDown,
  ChevronsDownUp,
  ChevronsUpDown,
  Clock,
  Code,
  Flag,
  Folder,
  Folders,
  ListTree,
  List,
  Layers,
  Filter,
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
  isDefaultActivityRow,
  resolveSidebarRowLayouts,
  restingSidebarRowLayout,
  sidebarRowLayoutHasField,
  sidebarRowPropertiesFromLayouts,
  sortProjectsForView,
} from "@octant/domain";
import { ContextHealthWarning } from "../context/ContextHealthWarning";
import {
  PROJECT_COLOR_MENU_ITEMS,
  projectColorFromMenuValue,
  projectColorMenuValue,
} from "./projectColorMenu";
import { ProjectMark, ProjectNamed } from "./ProjectMark";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { OctantContextMenu } from "../ui/base/OctantContextMenu";
import { RAIL_FULL_REASON, RAIL_PROJECT_LIMIT } from "../shell/SidebarRail";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantField, OctantFieldLabel } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantToast } from "../ui/base/OctantToast";
import { OctantTooltip } from "../ui/base/OctantTooltip";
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
  DEFAULT_CODE_PROJECT_VIEW_COLOR,
  SHARED_VIEW_PREFIX,
  withSharedProjectViews,
  type SharedProjectViews,
  createCodeProjectView,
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
  type CodeProjectViewState,
  type ProjectViewEnvironment,
  type ProjectViewFilters,
  type ProjectViewMode,
} from "../checkout/codeProjectViewModel";
import {
  SidebarRowLayoutContext,
  SidebarRowPropertiesContext,
  useSidebarRowLayout,
  useSidebarRowProperties,
  type SidebarRowPropertyView,
} from "../shell/sidebarRowProperties";
import {
  FINISHED_GROUP_ID,
  NEEDS_YOU_GROUP_ID,
  PINNED_GROUP_ID,
  WORKING_GROUP_ID,
  buildSidebarFolderView,
  buildSidebarStatusView,
  flattenSidebarStatusView,
  isUnusedProjectConversation,
  readShowsArchivedThreads,
  readThreadArrangement,
  resolveThreadArrangement,
  writeShowsArchivedThreads,
  writeThreadArrangement,
  type SidebarThreadArrangement,
  type SidebarListScope,
  type SidebarActivityThread,
  type SidebarActivityView,
} from "../shell/activityViewModel";
import { SidebarFoldMarks, SidebarFoldRow, SidebarGroup } from "../shell/SidebarGroup";
import {
  ACROSS_PROJECTS_GROUP_ID,
  ARCHIVED_PROJECTS_GROUP_ID,
  ARCHIVED_THREADS_GROUP_ID,
  SETTLED_GROUP_ID,
  SidebarFoldsContext,
  SNOOZED_GROUP_ID,
  UNFILED_GROUP_ID,
  useSidebarFolds,
  type SidebarFolds,
} from "../shell/sidebarFolds";
import { threadRowStatusInput, type ThreadNavigationItem } from "../shell/navigationModel";
import {
  describeSidebarProjectStatus,
  describeSidebarStatusCount,
  SIDEBAR_THREAD_STATUS_LABEL,
  SIDEBAR_THREAD_STATUS_ORDER,
  tallySidebarProjectStatus,
} from "@octant/domain/sidebar-thread-status-policy";
import {
  ASK_PRESENTATION,
  THREAD_STATUS_PRESENTATION,
  type StatusTone,
} from "@octant/theme/status-presentation";
import {
  coordinatorOwnerKey,
  groupThreadsByProject,
  isEligibleProjectConversationProject,
  nestFollowUpThreads,
  projectConversationShortcutId,
  projectThreadRowKey,
  resolveCoordinatorScope,
  sidebarThreadKey,
  splitAcrossProjectsCoordinators,
} from "./projectThreadGrouping";
import { isScratchProject, listedProjects } from "./scratchProject";
import { FollowUpLineageContext } from "../followUps/followUpLineage";
import { lineageParentTitle } from "./threadLineage";
import {
  ProjectThreadList,
  ThreadRowInfoPopup,
  ProjectThreadRows,
  threadRowAgeFact,
  hasInlineActions,
  ThreadRowContextMenu,
  THREAD_VIRTUALIZATION_THRESHOLD,
  VirtualThreadRows,
} from "./ProjectThreadList";
import { useMinuteClock } from "./minuteClock";
import {
  SidebarThreadRowContent,
  sidebarRowShowsComputer,
  sidebarThreadRowLabel,
  similarTitles,
  type SidebarThreadRowState,
} from "./SidebarThreadRowContent";
import { threadRowMenuIsEmpty, type ThreadRowActions } from "./ThreadRowMenu";
import {
  mergeThreadRowActions,
  selectThreadFromRow,
  type SelectSidebarThread,
  type ThreadListActions,
} from "./mergeThreadRowActions";
import { ThreadRenameField } from "./ThreadRenameField";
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
import type { ArchivedThreadsSource } from "./ArchivedThreadsGroup";
import type { ArchivedThreadsChoice, ProjectViewFilterKit } from "./ProjectViewFilterMenuItems";
import type { ProjectActionsMenuProps } from "./ProjectActionsMenuItems";
import type { ThreadGroupsController } from "./threadGroupStore";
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
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { SidebarScopeSlotContext } from "../shell/sidebarScopeSlot";

const EMPTY_LINEAGE_THREADS: ReadonlyArray<ThreadNavigationItem> = [];
/** Asks this list has met. The window keeps its last one, and a list drawn again would obey it twice. */
const ANSWERED_ASKS = new WeakSet<object>();
const EMPTY_THREAD_ACTIONS: ThreadRowActions = {};

type ThreadGroupId = "recents" | "all" | "unfiled";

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

const CodeProjectViewEditorDialog = lazy(() => import("./CodeProjectViewEditorDialog"));

const SidebarRowCustomizer = lazy(() =>
  import("./SidebarRowCustomizer").then((module) => ({
    default: module.SidebarRowCustomizer,
  })),
);

const ArchivedThreadsGroup = lazy(() =>
  import("./ArchivedThreadsGroup").then((module) => ({ default: module.ArchivedThreadsGroup })),
);

const DeferredThreadFolderList = lazy(() =>
  import("./ThreadFolderList").then((module) => ({ default: module.ThreadFolderList })),
);

const DeferredThreadGroupProposals = lazy(() =>
  import("./ThreadFolderList").then((module) => ({ default: module.ThreadGroupProposals })),
);

const GroupsOfferedContext = createContext(false);

export interface ThreadGroupsSidebarBinding {
  /** Absent while groups are off, or not read yet. */
  readonly controller?: ThreadGroupsController | undefined;
  readonly agentProposalsEnabled: boolean;
  readonly onAskAgentToOrganize?: () => void;
  /** Turns groups on, for the person who chooses to see them. */
  readonly onTurnOn: () => void;
}

/** What the filter items read that the sidebar also holds, handed in so the items import none of it. */
const PROJECT_VIEW_FILTER_KIT: ProjectViewFilterKit = {
  normalizeFilters: normalizeProjectViewFilters,
  statusOrder: SIDEBAR_THREAD_STATUS_ORDER,
  statusLabel: SIDEBAR_THREAD_STATUS_LABEL,
  ListShowsItems,
  ThreadListViewGroup,
};

/** The state headings wear their state's ink on a dot; the other headings are grey. */
const GROUP_TONE: Readonly<Record<string, StatusTone>> = {
  [NEEDS_YOU_GROUP_ID]: THREAD_STATUS_PRESENTATION.attention.tone,
  [FINISHED_GROUP_ID]: THREAD_STATUS_PRESENTATION.unread.tone,
};

/**
 * What a row says of its state under a heading that already says it. A finished
 * row leaves the word and its mark to the heading and keeps its age; one that
 * needs the person says what it asks for instead. The spoken name says it all.
 */
function stateUnderHeading(
  state: SidebarThreadRowState | undefined,
  heading: string | undefined,
  asks: "approval" | "user-input" | undefined,
): SidebarThreadRowState | undefined {
  if (state?.status === "unread" && heading === FINISHED_GROUP_ID) return undefined;
  if (state?.status === "attention" && heading === NEEDS_YOU_GROUP_ID) {
    return { ...state, word: ASK_PRESENTATION[asks ?? "approval"].label };
  }
  return state;
}

/** Thread rows a Project or the Unfiled group shows before folding behind Show more. */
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
const CONFLICTING_COORDINATOR_FILTERS_MESSAGE =
  "Only coordinators is on while Project conversations and Named coordinators are hidden. Nothing was deleted. Clear the filters.";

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
    NonNullable<ThreadNavigationItem["hiddenWorkers"]>
  >;
  /**
   * Unlisted workers that currently need a decision (`activity === "attention"`).
   * Shown once in Activity -> Needs you (and in Projects when their owner is
   * hidden) without opting the person into routine unlisted worker rows.
   */
  readonly hiddenAttentionWorkers?: ReadonlyArray<ThreadNavigationItem>;
  readonly projectCoordinatorProgress?: ReadonlyMap<string, CoordinatorProgressLine>;
  readonly activeProjectId?: ProjectId;
  readonly activeThreadId?: string;
  readonly openThreadIds?: ReadonlyArray<string>;
  readonly archivedProjects: ReadonlyArray<ProjectSummary>;
  /**
   * Authorized scratch Project IDs derived from the full Project catalog before
   * hiding scratch Projects from the visible Project tree. Scratch threads and
   * scratch workers group under No Project without admitting unknown
   * unauthorized Project-bound workers.
   */
  readonly authorizedScratchProjectIds?: ReadonlySet<string>;
  /** Reads, opens and restores archived threads; absent where this list has none to show. */
  readonly archivedThreads?: ArchivedThreadsSource | undefined;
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
  readonly onNewThreadInProject?: (projectId: ProjectId) => void;
  /** Only available when the Project supports coordinators. */
  readonly onNewCoordinatorInProject?: (projectId: ProjectId) => void;
  readonly onReorder: (
    projectId: ProjectId,
    pinned: boolean,
    beforeProjectId?: ProjectId,
    afterProjectId?: ProjectId,
  ) => void;
  readonly onRestore: (projectId: ProjectId) => void;
  readonly onAddProject?: () => void;
  /** Account › Archive, where archived threads are listed; the archived Projects view links to it. */
  readonly onOpenArchive?: () => void;
  readonly onProjectOpen: (project: ProjectSummary) => void;
  /** Opens a Project's permanent conversation explicitly, even when Work ordinarily opens Overview. */
  readonly onOpenProjectConversation?: (project: ProjectSummary) => void;
  readonly onSelectThread?: SelectSidebarThread;
  /** What a thread row offers on right-click. Absent leaves the rows without a menu. */
  readonly threadActions?: ThreadListActions;
  /** Absent when the host cannot accept a thread rename, which hides the affordance. */
  readonly onRenameThread?: (threadId: string, title: string) => void;
  readonly projects: ReadonlyArray<ProjectSummary>;
  readonly unfiledLabel?: "No Project" | "Recents";
  readonly threads?: ReadonlyArray<ThreadNavigationItem>;
  readonly threadGroups?: Readonly<Record<ThreadGroupId, ReadonlyArray<ThreadNavigationItem>>>;
  /** Ready sources stay visible while the other lists load or offer a retry. */
  readonly threadsPending?: boolean;
  readonly threadNotices?: ReactNode;
  readonly projectViewsEnabled?: boolean;
  readonly projectViewsMode?: ProjectViewMode;
  readonly sharedViews?: SharedProjectViews;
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
  readonly activityMode?: SidebarListScope;
  readonly coordinatorFilter?: CoordinatorFilter | undefined;
  /**
   * Reports which Projects the active view shows, so the sidebar's search
   * looks where the list does: absent while every Project and the threads
   * filed in none are shown.
   */
  readonly onSearchScopeChange?: (projectIds: ReadonlyArray<string> | undefined) => void;
  /**
   * Asks the list to show a group from outside it: Home's running card asking
   * for Working, or the Settled group. A new sequence repeats the ask.
   */
  readonly listRequest?: Readonly<{
    readonly view: "working" | "completed";
    readonly sequence: number;
  }>;
  /**
   * Whether the list groups its rows under state headings (Settings ›
   * Sidebar). Off, as it is until the person turns them on, it is one run of
   * rows under its pins.
   */
  readonly statusHeadings?: boolean;
  /** The groups that stand under this list, and what their folds are kept under. */
  readonly groupsBelow?: {
    readonly ids: ReadonlyArray<string>;
    readonly content: ReactNode;
  };
  /** The person's thread groups; absent where the host cannot keep them. */
  readonly ownGroups?: ThreadGroupsSidebarBinding;
}

/** The headings and rows of the sidebar (both Activity and Projects) are one keyboard sequence. */
function moveSidebarFocus(event: KeyboardEvent<HTMLElement>): void {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
    return;
  if (!["Home", "End", "ArrowUp", "ArrowDown"].includes(event.key)) return;
  const target = event.target;
  if (!(target instanceof HTMLElement) || !event.currentTarget.contains(target)) return;
  const controls = [
    ...event.currentTarget.querySelectorAll<HTMLElement>(
      "button[data-thread-id], button[data-project-conversation-shortcut], .sidebar-fold",
    ),
  ].filter((control) => !control.matches(":disabled, [inert] *, [hidden] *"));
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
  const [focusedProjectThreads, setFocusedProjectThreads] = useState<ProjectId>();
  const [localViews, setProjectViewState] = useState(() =>
    props.projectViewsEnabled === true
      ? readProjectViewState(props.projectViewsMode ?? THREAD_ROUTE.checkout)
      : undefined,
  );
  const projectViewState = useMemo(
    () =>
      localViews &&
      withSharedProjectViews(
        localViews,
        props.sharedViews?.views,
        props.projectViewsMode ?? THREAD_ROUTE.checkout,
        props.projects,
      ),
    [localViews, props.sharedViews?.views, props.projectViewsMode, props.projects],
  );
  const [allProjectsPreferences, setAllProjectsPreferences] = useState(() =>
    props.projectViewsEnabled === true
      ? readProjectViewPreferences(props.projectViewsMode ?? THREAD_ROUTE.checkout)
      : undefined,
  );
  const projectViewFiltersRef = useRef<HTMLButtonElement>(null);
  const [projectViewEditor, setProjectViewEditor] = useState<
    | { readonly mode: "create" }
    | { readonly mode: "edit"; readonly view: CodeProjectView }
    | {
        readonly mode: "delete";
        readonly view: CodeProjectView;
        readonly restoreFocus: RefObject<HTMLButtonElement | null>;
      }
    | undefined
  >();
  const activityMode = props.activityMode ?? THREAD_ROUTE.text;
  const [filterRangeOpen, setFilterRangeOpen] = useState(false);
  const [showsArchived, setShowsArchived] = useState(() => readShowsArchivedThreads());
  const [rowCustomizerView, setRowCustomizerView] = useState<SidebarRowPropertyView | undefined>();
  const [rawArrangement, setArrangement] = useState(() =>
    readThreadArrangement(undefined, globalThis, activityMode),
  );
  const threadGroups = props.ownGroups?.controller;
  const arrangement = resolveThreadArrangement(rawArrangement, threadGroups !== undefined);
  // Activity and Groups list threads of every Project together; only Projects nests them.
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
  const listedThreads = useMemo(
    () => everyListedThread?.filter((thread) => thread.shelf === undefined),
    [everyListedThread],
  );
  // The list draws one row for every thread, shelves included, whatever
  // else it holds: its Project on the first line and its computer on the
  // last, as the layout lists them. Selecting a row never changes its
  // height: the focused thread once took a second title line, and the list
  // under it moved by 21px on each click.
  const feedRowLayout = useMemo(() => {
    if (arrangement !== "status") return undefined;
    const layout = resolvedRowLayouts.activity;
    const defaultRow = props.rowLayouts === undefined || isDefaultActivityRow(layout);
    return { ...layout, ...(defaultRow ? { activityFeed: true } : {}) };
  }, [arrangement, resolvedRowLayouts, props.rowLayouts]);
  // Threads at rest are looked up, not worked through, so each takes one line
  // at the foot in every arrangement, whatever the rows above it draw.
  const restingRowLayout = useMemo(() => {
    const view = activityView ? "activity" : "projects";
    return { ...restingSidebarRowLayout(resolvedRowLayouts[view], view), resting: true };
  }, [activityView, resolvedRowLayouts]);
  const snoozedThreads = everyListedThread?.filter((thread) => thread.shelf === "snoozed") ?? [];
  const completedThreads =
    everyListedThread?.filter((thread) => thread.shelf === "completed") ?? [];
  const unfiledLabel = props.unfiledLabel ?? "No Project";
  const unfiledThreadsId = useId();
  const onSelectThread = props.onSelectThread;
  // Scratch Projects are never shown as Project rows; omitting them
  // here lets their threads group cleanly under the single No Project row.
  const listedActiveProjects = useMemo(() => listedProjects(props.projects), [props.projects]);
  const listedArchivedProjects = useMemo(
    () => listedProjects(props.archivedProjects),
    [props.archivedProjects],
  );
  const scratchProjectIds = useMemo(() => {
    const ids = new Set<string>(props.authorizedScratchProjectIds);
    for (const project of [...props.projects, ...props.archivedProjects]) {
      if (isScratchProject(project)) ids.add(String(project.id));
    }
    return ids;
  }, [props.authorizedScratchProjectIds, props.projects, props.archivedProjects]);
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
  const authorizedProjectIds = useMemo(() => new Set(projectNames.keys()), [projectNames]);
  /** Resolves the Project name shown in a thread row's hover info card. */
  const projectNameForThread = (thread: ThreadNavigationItem): string =>
    thread.projectId === undefined
      ? unfiledLabel
      : (projectNames.get(thread.projectId) ?? unfiledLabel);
  const currentFilters = useMemo(
    () =>
      projectViewState === undefined || allProjectsPreferences === undefined
        ? undefined
        : projectViewFiltersFor(
            projectViewState,
            projectViewState.activeViewId,
            allProjectsPreferences,
          ),
    [projectViewState, allProjectsPreferences],
  );
  // Computer, status and activity-window filters all hide threads
  // without deleting them. A status filter can match nothing legitimately —
  // ticking "Snooze ended" when no snooze has ended empties the list — and an
  // activity window can do the same, so each has to count here or that reader
  // gets a blank sidebar with no explanation. Lifecycle stays out on purpose:
  // an archived view's content is the archived Project rows themselves, so
  // calling it filtered would hide the rows — and their Restore action —
  // behind the empty message. An activity window on that same view must not
  // take their place either.
  const coordinatorVisibilityFiltering = coordinatorFilterHasNonDefaultVisibility(
    props.coordinatorFilter,
  );
  const projectViewThreadFiltering =
    currentFilters !== undefined &&
    ((currentFilters.statuses?.length ?? 0) > 0 || currentFilters.activity !== "all");
  const projectViewFiltering =
    projectViewThreadFiltering ||
    (currentFilters !== undefined && currentFilters.environmentIds.length > 0);
  const filteringThreads = coordinatorVisibilityFiltering || projectViewFiltering;
  const folds = useSidebarFolds(
    activityMode,
    arrangement,
    filteringThreads
      ? JSON.stringify([
          props.coordinatorFilter?.active,
          props.coordinatorFilter?.showProjectConversations,
          props.coordinatorFilter?.showNamedCoordinators,
          currentFilters,
        ])
      : undefined,
  );
  const threadsReady = !props.threadsPending;
  // A saved view can filter and order on what threads are doing, so the rows it
  // reads carry their status facts alongside their timestamps. Rows keep every
  // field they already had, so everything downstream still reads them as rows.
  // Re-read each minute: a row stops being Limited when its reset passes,
  // without anything in the list changing.
  const minute = Math.floor(useMinuteClock() / 60_000);
  const allProjectsView = projectViewState?.activeViewId === ALL_CODE_PROJECTS_VIEW_ID;
  const includeUnfiled =
    allProjectsView &&
    currentFilters?.lifecycle !== "archived" &&
    (currentFilters === undefined ||
      currentFilters.environmentIds.length === 0 ||
      currentFilters.environmentIds.includes("local"));
  const { threads, visibleProjects, attentionWorkers } = useMemo(() => {
    const rawAttentionWorkers = (props.hiddenAttentionWorkers ?? []).filter(
      (thread) => thread.shelf === undefined,
    );
    const hasAllowedProject = (
      projectId: string | undefined,
      allowed: ReadonlySet<string>,
    ): boolean =>
      projectId === undefined || scratchProjectIds.has(projectId) || allowed.has(projectId);
    if (
      props.projectViewsEnabled !== true ||
      currentFilters === undefined ||
      projectViewState === undefined
    ) {
      // Fail closed for Project-bound workers whose Project is absent from the
      // authorized catalog (including when the catalog is empty), while
      // preserving legitimate standalone and scratch-Project threads.
      const authorizedThreads = listedThreads?.filter(
        (thread) =>
          thread.coordinatorThreadId === undefined ||
          hasAllowedProject(thread.projectId, authorizedProjectIds),
      );
      const authorizedAttention = rawAttentionWorkers.filter((thread) =>
        hasAllowedProject(thread.projectId, authorizedProjectIds),
      );
      return {
        threads: authorizedThreads,
        visibleProjects: listedActiveProjects,
        attentionWorkers: authorizedAttention,
      };
    }
    const projects = [...listedActiveProjects, ...listedArchivedProjects];
    const candidates = filterProjectsForView(
      projects,
      projectViewState,
      allProjectsPreferences,
      props.projectViewEnvironments,
    );
    const needsStatus =
      currentFilters.sorting === "status" || (currentFilters.statuses?.length ?? 0) > 0;
    const filterList = (list: ReadonlyArray<ThreadNavigationItem>) =>
      filterProjectViewThreads(
        needsStatus
          ? list.map((thread) => ({ ...thread, status: threadRowStatusInput(thread) }))
          : list,
        currentFilters,
        props.now,
      );
    const filtered = listedThreads === undefined ? undefined : filterList(listedThreads);
    const visibleProjects = sortProjectsForView(candidates, currentFilters.sorting, filtered ?? []);
    const visibleIds = new Set<string>(visibleProjects.map((project) => project.id));
    const inViewScope = (thread: ThreadNavigationItem): boolean => {
      const { projectId } = thread;
      if (projectId === undefined || scratchProjectIds.has(projectId)) {
        return includeUnfiled;
      }
      if (visibleIds.has(projectId)) return true;
      if (
        thread.coordinator === true &&
        thread.projectConversation !== true &&
        (thread.coordinatorScopeProjectIds?.some((id) => visibleIds.has(id)) ?? false)
      ) {
        return true;
      }
      if (!authorizedProjectIds.has(projectId)) {
        // Inaccessible/unknown Project-bound workers fail closed and never
        // fall back into No Project.
        if (thread.coordinatorThreadId !== undefined) return false;
        return includeUnfiled;
      }
      return false;
    };
    // A scratch or unlisted Project belongs only to All Projects, under No Project.
    // Lifecycle is a Project's, so the archived view leaves those threads out:
    // they showed under Active and Archived alike and read as archived threads.
    const threads = filtered?.filter(inViewScope);
    const attentionWorkers = filterList(rawAttentionWorkers).filter((thread) => {
      const { projectId } = thread;
      if (projectId === undefined || scratchProjectIds.has(projectId)) return includeUnfiled;
      return visibleIds.has(projectId);
    });
    return { threads, visibleProjects, attentionWorkers };
  }, [
    listedThreads,
    props.hiddenAttentionWorkers,
    listedActiveProjects,
    listedArchivedProjects,
    scratchProjectIds,
    authorizedProjectIds,
    projectViewState,
    currentFilters,
    allProjectsPreferences,
    props.projectViewEnvironments,
    props.projectViewsEnabled,
    includeUnfiled,
    props.now,
    minute,
  ]);
  // The sidebar's search looks where the list looks. Reported by value, so a
  // render that rebuilt the same Projects asks for no new search.
  const searchScopeKey =
    projectViewState === undefined || includeUnfiled
      ? undefined
      : visibleProjects.map((project) => String(project.id)).join(",");
  const onSearchScopeChange = props.onSearchScopeChange;
  useLayoutEffect(() => {
    onSearchScopeChange?.(
      searchScopeKey === undefined
        ? undefined
        : searchScopeKey === ""
          ? []
          : searchScopeKey.split(","),
    );
  }, [onSearchScopeChange, searchScopeKey]);
  const nestThreads = threads !== undefined && props.onSelectThread !== undefined;
  // With neither Projects nor threads, the arrangement switch has nothing to
  // arrange and floated alone at the row's far edge (seen in Work before its
  // first Project). It stays while Groups is the chosen arrangement, so the
  // way back out is never what went missing; the list is the default and
  // needs no way back.
  const showListSwitch =
    nestThreads &&
    (listedActiveProjects.length > 0 ||
      (threads?.length ?? 0) > 0 ||
      arrangement === "folders" ||
      coordinatorFilterHasNonDefaultVisibility(props.coordinatorFilter));
  const showProjectConversations = props.coordinatorFilter?.showProjectConversations !== false;
  const viewingArchivedProjects = currentFilters?.lifecycle === "archived";
  const showProjectConversationShortcuts =
    showProjectConversations && !viewingArchivedProjects && !projectViewThreadFiltering;
  // Resolve multi-Project coordinator scope against the full authorized catalog
  // (`projectNames`), never only the active saved view's visible subset, so a
  // destination-only saved view keeps multi-Project scope and workers legible.
  const acrossProjectsSplit = useMemo(
    () =>
      arrangement === "projects" && threads !== undefined
        ? splitAcrossProjectsCoordinators(threads, projectNames)
        : { acrossProjects: [], projectThreads: threads ?? [] },
    [arrangement, threads, projectNames],
  );
  const projectsTreeThreads = useMemo(() => {
    if (threads === undefined) return undefined;
    if (arrangement !== "projects" || attentionWorkers.length === 0) {
      return acrossProjectsSplit.projectThreads;
    }
    const existingKeys = new Set(threads.map(projectThreadRowKey));
    const visibleCoordinatorKeys = new Set(
      [
        ...acrossProjectsSplit.acrossProjects.map((group) => group.coordinator),
        ...acrossProjectsSplit.projectThreads,
      ]
        .filter(
          (thread) =>
            thread.projectConversationShortcut !== true &&
            (thread.coordinator === true || thread.projectConversation === true),
        )
        .map((thread) => sidebarThreadKey(thread.mode, thread.threadId)),
    );
    const hiddenOwnerAttention = attentionWorkers.filter((worker) => {
      if (existingKeys.has(projectThreadRowKey(worker))) return false;
      const ownerKey = coordinatorOwnerKey(worker);
      return ownerKey !== undefined && !visibleCoordinatorKeys.has(ownerKey);
    });
    return hiddenOwnerAttention.length === 0
      ? acrossProjectsSplit.projectThreads
      : [...acrossProjectsSplit.projectThreads, ...hiddenOwnerAttention];
  }, [arrangement, acrossProjectsSplit, attentionWorkers, threads]);
  // Deduplicate hidden Project conversation worker counts against any attention
  // workers resurfaced into `projectsTreeThreads` by unambiguous `mode:threadId`
  // identity so collapsed Project totals never double-count a pending decision.
  const dedupedHiddenProjectWorkers = useMemo(() => {
    if (
      props.hiddenProjectWorkers === undefined ||
      props.hiddenProjectWorkers.size === 0 ||
      projectsTreeThreads === undefined ||
      attentionWorkers.length === 0
    ) {
      return props.hiddenProjectWorkers;
    }
    const visibleTreeKeys = new Set(
      projectsTreeThreads.map((thread) => sidebarThreadKey(thread.mode, thread.threadId)),
    );
    const seenWorkers = new Set<string>();
    const adjusted = new Map<string, { working: number; attention: number }>();
    for (const [projectId, counts] of props.hiddenProjectWorkers) {
      adjusted.set(projectId, { working: counts.working, attention: counts.attention });
    }
    let changed = false;
    for (const worker of attentionWorkers) {
      const key = sidebarThreadKey(worker.mode, worker.threadId);
      if (seenWorkers.has(key) || !visibleTreeKeys.has(key)) continue;
      seenWorkers.add(key);
      if (worker.hiddenWorkerOwnerProjectId === null) continue;
      const projectId = worker.hiddenWorkerOwnerProjectId ?? worker.projectId;
      if (projectId === undefined) continue;
      const current = adjusted.get(projectId);
      if (current === undefined) continue;
      const facts = threadRowStatusInput(worker);
      if (!facts.attention && !facts.working) continue;
      const nextAttention = Math.max(0, current.attention - (facts.attention ? 1 : 0));
      const nextWorking = Math.max(0, current.working - (facts.working ? 1 : 0));
      if (nextAttention === current.attention && nextWorking === current.working) continue;
      changed = true;
      if (nextAttention === 0 && nextWorking === 0) adjusted.delete(projectId);
      else adjusted.set(projectId, { working: nextWorking, attention: nextAttention });
    }
    return changed ? adjusted : props.hiddenProjectWorkers;
  }, [props.hiddenProjectWorkers, projectsTreeThreads, attentionWorkers]);
  // Group Project-tree threads against `visibleProjects` so a saved view never
  // folds a visible destination worker under an excluded home Project.
  const threadsByProject =
    projectsTreeThreads !== undefined && props.onSelectThread !== undefined
      ? groupThreadsByProject(projectsTreeThreads, visibleProjects, {
          foldWorkersUnderOwner: true,
        })
      : undefined;
  const navRef = useRef<HTMLElement>(null);
  const coordinatorPlacements = useMemo(() => {
    const placements = new Map<string, "across" | "project">();
    if (arrangement !== "projects") return placements;
    for (const group of acrossProjectsSplit.acrossProjects) {
      placements.set(
        sidebarThreadKey(group.coordinator.mode, group.coordinator.threadId),
        "across",
      );
    }
    for (const thread of acrossProjectsSplit.projectThreads) {
      if (thread.coordinator === true && thread.projectConversation !== true) {
        placements.set(sidebarThreadKey(thread.mode, thread.threadId), "project");
      }
    }
    return placements;
  }, [arrangement, acrossProjectsSplit]);
  const coordinatorPlacementsRef = useRef(coordinatorPlacements);
  coordinatorPlacementsRef.current = coordinatorPlacements;
  const focusedCoordinatorRef = useRef<
    | {
        readonly key: string;
        readonly placement: "across" | "project";
        readonly element: HTMLElement;
      }
    | undefined
  >(undefined);
  useLayoutEffect(() => {
    const previous = focusedCoordinatorRef.current;
    if (previous === undefined) return;
    const nextPlacement = coordinatorPlacements.get(previous.key);
    if (nextPlacement === undefined) {
      if (!previous.element.isConnected) focusedCoordinatorRef.current = undefined;
      return;
    }
    if (nextPlacement === previous.placement) return;
    const nav = navRef.current;
    if (nav === null) return;
    const active = document.activeElement;
    if (
      previous.element.isConnected ||
      (active !== null && active !== document.body && active !== document.documentElement)
    ) {
      focusedCoordinatorRef.current = undefined;
      return;
    }
    for (const button of nav.querySelectorAll<HTMLElement>("button[data-thread-id]")) {
      const id = button.dataset.threadId;
      if (id === undefined) continue;
      if (sidebarThreadKey(button.dataset.threadMode, id) === previous.key) {
        button.focus();
        focusedCoordinatorRef.current = {
          key: previous.key,
          placement: nextPlacement,
          element: button,
        };
        return;
      }
    }
    focusedCoordinatorRef.current = undefined;
  }, [coordinatorPlacements]);
  const unfiled = threadsByProject?.unfiled ?? [];
  // Unfiled threads skip ProjectThreadList, so they take the same
  // follow-up nesting here: a thread started from a suggestion sits under it.
  const followUpParents = useContext(FollowUpLineageContext);
  const unfiledRows = useMemo(() => {
    const nesting = nestFollowUpThreads(unfiled, followUpParents);
    return nesting.expand(nesting.topLevel);
  }, [followUpParents, unfiled]);
  // A Project conversation is listed in its Project but is not one of its
  // threads, so a Project that holds nothing else is still empty.
  const projectHasVisibleThreads = (project: ProjectSummary): boolean =>
    threadsByProject?.byProjectId
      .get(String(project.id))
      ?.some((thread) => thread.projectConversation !== true) ?? false;
  const keepProjectTreeUnderVisibilityFilter =
    arrangement === "projects" &&
    coordinatorVisibilityFiltering &&
    !projectViewFiltering &&
    visibleProjects.length > 0;
  const hideEmptyProjects =
    currentFilters?.showEmptyProjects === false && !keepProjectTreeUnderVisibilityFilter;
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
    if (arrangement === "projects") return { groups: [], working: [] };
    // Pass the full authorized Project catalog so multi-Project coordinators
    // admitted into a destination-only saved view retain their home Project
    // name and compact scope label without exposing unauthorized IDs.
    const projects = [...listedActiveProjects, ...listedArchivedProjects].map((project) => ({
      id: String(project.id),
      name: project.name,
    }));
    const combinedThreads =
      attentionWorkers.length === 0 ? (threads ?? []) : [...(threads ?? []), ...attentionWorkers];
    if (arrangement === "folders") {
      return buildSidebarFolderView({
        projects,
        scratchProjectIds,
        unfiledLabel,
        threads: combinedThreads,
      });
    }
    const status = buildSidebarStatusView({
      projects,
      scratchProjectIds,
      unfiledLabel,
      threads: combinedThreads,
    });
    return statusHeadings ? status : flattenSidebarStatusView(status);
  }, [
    arrangement,
    threads,
    attentionWorkers,
    listedActiveProjects,
    listedArchivedProjects,
    scratchProjectIds,
    unfiledLabel,
    statusHeadings,
    minute,
  ]);
  const hasProjectsConversationShortcuts =
    arrangement === "projects" &&
    showProjectConversationShortcuts &&
    projectRows.some(isEligibleProjectConversationProject);
  const hasVisibleThreads =
    acrossProjectsSplit.acrossProjects.length > 0 ||
    hasProjectsConversationShortcuts ||
    (threadsByProject !== undefined &&
      (unfiled.length > 0 ||
        [...threadsByProject.byProjectId.values()].some((group) => group.length > 0))) ||
    activity.groups.some((group) => group.threads.length > 0) ||
    activity.working.length > 0;
  const conflictingCoordinatorFilters =
    props.coordinatorFilter?.active === true &&
    props.coordinatorFilter.showProjectConversations === false &&
    props.coordinatorFilter.showNamedCoordinators === false;
  const showFilteredThreadsEmpty =
    filteringThreads && threadsReady && !hasVisibleThreads && !viewingArchivedProjects;
  const hideListForFilteredEmpty =
    showFilteredThreadsEmpty && !keepProjectTreeUnderVisibilityFilter;
  const showArchivedProjectsEmpty =
    viewingArchivedProjects && threadsReady && !hasVisibleThreads && visibleProjects.length === 0;

  useEffect(() => {
    setArrangement(readThreadArrangement(undefined, globalThis, activityMode));
  }, [activityMode]);

  function showArrangement(next: SidebarThreadArrangement) {
    setArrangement(next);
    writeThreadArrangement(next, undefined, globalThis, activityMode);
    if (next === "folders" && threadGroups === undefined) props.ownGroups?.onTurnOn();
  }

  const [askedGroup, setAskedGroup] = useState<string>();
  useEffect(() => {
    const request = props.listRequest;
    if (request === undefined || ANSWERED_ASKS.has(request)) return;
    ANSWERED_ASKS.add(request);
    // Working stands in the list and nowhere in the tree.
    if (request.view === "working") showArrangement("status");
    setAskedGroup(request.view);
  }, [props.listRequest]);
  // In a render of its own, so the fold is the one the arrangement now shown keeps.
  useEffect(() => {
    if (askedGroup === undefined) return;
    setAskedGroup(undefined);
    showGroup(askedGroup);
  }, [askedGroup]);

  function showGroup(id: string): void {
    folds.setFolded([id], false);
    requestAnimationFrame(() =>
      document
        .querySelector(`[data-group="${id}"]`)
        ?.scrollIntoView({ block: "nearest", behavior: "smooth" }),
    );
  }

  useEffect(() => {
    if (props.projectViewsEnabled === true) {
      const mode = props.projectViewsMode ?? THREAD_ROUTE.checkout;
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
    if (request === undefined || ANSWERED_ASKS.has(request)) return;
    ANSWERED_ASKS.add(request);
    folds.setFolded([String(request.projectId)], false);
    setFocusedProjectThreads(request.projectId);
  }, [props.expandProjectThreadsRequest]);

  const focusedProjectFolded =
    focusedProjectThreads !== undefined && folds.folded(String(focusedProjectThreads));
  useEffect(() => {
    if (focusedProjectThreads === undefined || focusedProjectFolded) return;
    const list = document.getElementById(projectThreadListId(focusedProjectThreads));
    if (list instanceof HTMLElement) list.focus();
    setFocusedProjectThreads(undefined);
  }, [focusedProjectFolded, focusedProjectThreads]);

  function persistProjectViewState(next: CodeProjectViewState) {
    setProjectViewState(next);
    writeProjectViewState(props.projectViewsMode ?? THREAD_ROUTE.checkout, next);
  }

  function persistProjectViewFilters(next: ProjectViewFilters): void {
    if (projectViewState === undefined || allProjectsPreferences === undefined) return;
    const normalized = normalizeProjectViewFilters(next);
    if (projectViewState.activeViewId === ALL_CODE_PROJECTS_VIEW_ID) {
      const preferences = { filters: normalized };
      setAllProjectsPreferences(preferences);
      writeProjectViewPreferences(props.projectViewsMode ?? THREAD_ROUTE.checkout, preferences);
      return;
    }
    persistProjectViewState(
      updateCodeProjectViewFilters(projectViewState, projectViewState.activeViewId, normalized),
    );
  }

  const editingView = projectViewEditor?.mode === "create" ? undefined : projectViewEditor?.view;

  const projectViewsAvailable =
    props.projectViewsEnabled === true &&
    projectViewState !== undefined &&
    listedActiveProjects.length > 0;
  const hasCustomProjectViews = projectViewsAvailable && projectViewState.views.length > 0;
  const showArchivedProjects =
    (currentFilters === undefined || currentFilters.lifecycle === "active") &&
    listedArchivedProjects.length > 0;
  const archivedChoice: ArchivedThreadsChoice | undefined =
    props.archivedThreads === undefined || onSelectThread === undefined
      ? undefined
      : {
          shown: showsArchived,
          onChange: (shown) => {
            setShowsArchived(shown);
            writeShowsArchivedThreads(shown);
            // What was just asked for is not left folded away.
            if (shown) folds.setFolded([ARCHIVED_THREADS_GROUP_ID], false);
          },
        };
  const projectViewFilterMenu = projectViewsAvailable ? (
    <ProjectViewFilterMenu
      triggerRef={projectViewFiltersRef}
      coordinatorFilter={props.coordinatorFilter}
      archivedThreads={archivedChoice}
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
    options: { readonly allowAdd?: boolean; readonly headed?: boolean } = {},
  ): React.ReactNode {
    return (
      <ProjectGroup
        key={label}
        allProjects={listedActiveProjects}
        {...(props.activeProjectId === undefined ? {} : { activeProjectId: props.activeProjectId })}
        {...(props.activeThreadId === undefined ? {} : { activeThreadId: props.activeThreadId })}
        {...(props.openThreadIds === undefined ? {} : { openThreadIds: props.openThreadIds })}
        availabilityByProject={props.availabilityByProject}
        folds={folds}
        {...(props.contextHealthByProject === undefined
          ? {}
          : { contextHealthByProject: props.contextHealthByProject })}
        {...(props.onOpenContextHealth === undefined
          ? {}
          : { onOpenContextHealth: props.onOpenContextHealth })}
        {...(dedupedHiddenProjectWorkers === undefined
          ? {}
          : { hiddenProjectWorkers: dedupedHiddenProjectWorkers })}
        {...(props.projectCoordinatorProgress === undefined
          ? {}
          : { projectCoordinatorProgress: props.projectCoordinatorProgress })}
        hideWhenEmpty={hideEmptyProjects}
        label={label}
        onArchive={props.onArchive}
        {...(props.onColorChange === undefined ? {} : { onColorChange: props.onColorChange })}
        onMove={props.onMove}
        {...(props.railPins === undefined ? {} : { railPins: props.railPins })}
        onRestore={props.onRestore}
        {...(props.onNewThreadInProject === undefined
          ? {}
          : { onNewThreadInProject: props.onNewThreadInProject })}
        {...(props.onNewCoordinatorInProject === undefined
          ? {}
          : { onNewCoordinatorInProject: props.onNewCoordinatorInProject })}
        onReorder={props.onReorder}
        onProjectOpen={props.onProjectOpen}
        {...(props.onOpenProjectConversation === undefined
          ? {}
          : { onOpenProjectConversation: props.onOpenProjectConversation })}
        showProjectConversations={showProjectConversationShortcuts}
        {...(options.allowAdd === true && props.onAddProject !== undefined
          ? { onAddProject: props.onAddProject }
          : {})}
        {...(options.allowAdd === true && listTools === null ? { foldAll } : {})}
        // The row of views above the tree is its heading.
        headed={options.headed !== false || !projectViewsAvailable}
        {...(options.allowAdd === true && !projectViewsAvailable
          ? { onSortChange: setProjectSort }
          : {})}
        {...(props.onSelectThread === undefined ? {} : { onSelectThread: props.onSelectThread })}
        {...(effectiveThreadActions === undefined ? {} : { threadActions: effectiveThreadActions })}
        {...(props.onRenameThread === undefined ? {} : { onRenameThread: props.onRenameThread })}
        projectNameForThread={projectNameForThread}
        destinationProjectNameForThread={(thread) =>
          thread.projectId === undefined ? undefined : projectNames.get(thread.projectId)
        }
        projects={projects}
        sort={projectSort}
        {...(threadsByProject === undefined
          ? {}
          : { threadsByProjectId: threadsByProject.byProjectId })}
      />
    );
  }

  const rowPropertyView: SidebarRowPropertyView = activityView ? "activity" : "projects";
  const effectiveThreadActions = useMemo<ThreadListActions | undefined>(
    () =>
      threadGroups === undefined
        ? props.threadActions
        : { ...props.threadActions, groups: threadGroups },
    [props.threadActions, threadGroups],
  );

  const groupableThreads = useMemo<ReadonlyArray<SidebarActivityThread>>(
    () =>
      arrangement === "folders"
        ? [...activity.groups.flatMap((group) => group.threads), ...activity.working]
        : [],
    [activity.groups, activity.working, arrangement],
  );

  const workingShelf = {
    id: WORKING_GROUP_ID,
    label: "Working",
    threads: activity.working,
  } as const;
  const snoozedShelf = {
    id: SNOOZED_GROUP_ID,
    label: "Snoozed",
    threads: snoozedThreads,
  } as const;
  const settledShelf = {
    id: SETTLED_GROUP_ID,
    label: "Settled",
    threads: completedThreads,
  } as const;
  const listsThreads = nestThreads && activityView;
  const shelves =
    onSelectThread === undefined
      ? []
      : [snoozedShelf, settledShelf].filter((shelf) => shelf.threads.length > 0);
  // The running and put-away threads keep the foot in every arrangement. The
  // tree lists the running ones under their Projects.
  const footLabels: Array<string> = [
    ...(listsThreads && activity.working.length > 0 ? [workingShelf] : []),
    ...shelves,
  ].map((group) => group.label);
  if (archivedChoice?.shown === true) footLabels.push("Archived");
  const showFoot = onSelectThread !== undefined && footLabels.length > 0;
  const working = listsThreads && activity.working.length > 0 ? [WORKING_GROUP_ID] : [];
  const listIds =
    arrangement === "folders"
      ? [
          ...activity.groups.flatMap(({ id }) => (id === PINNED_GROUP_ID ? [id] : [])),
          ...(threadGroups?.groups ?? []).map(({ id }) => id),
          UNFILED_GROUP_ID,
          ...working,
        ]
      : listsThreads
        ? [
            ...activity.groups.flatMap(({ id, unheaded }) => (unheaded === true ? [] : [id])),
            ...working,
          ]
        : threadsByProject === undefined
          ? []
          : [
              ...(acrossProjectsSplit.acrossProjects.length > 0 ? [ACROSS_PROJECTS_GROUP_ID] : []),
              ...projectRows.map((project) => String(project.id)),
              ...(unfiled.length > 0 ? [UNFILED_GROUP_ID] : []),
            ];
  const foldableIds = [
    ...listIds,
    ...shelves.map((shelf) => shelf.id),
    ...(archivedChoice?.shown === true ? [ARCHIVED_THREADS_GROUP_ID] : []),
    ...(showArchivedProjects ? [ARCHIVED_PROJECTS_GROUP_ID] : []),
    ...(props.groupsBelow?.ids ?? []),
  ];
  const allFolded = foldableIds.every((id) => folds.folded(id));
  const foldAllLabel = allFolded ? "Expand all" : "Collapse all";
  // One control for every group the arrangement shows, first among the list's
  // tools in both arrangements.
  const foldAll =
    foldableIds.length === 0 || showFilteredThreadsEmpty ? null : (
      <OctantButton
        aria-label={foldAllLabel}
        className="project-section__action"
        onClick={() => folds.setFolded(foldableIds, !allFolded)}
        size="icon-sm"
        title={foldAllLabel}
        type="button"
        variant="ghost"
      >
        {allFolded ? (
          <ChevronsUpDown aria-hidden="true" size={16} />
        ) : (
          <ChevronsDownUp aria-hidden="true" size={16} />
        )}
      </OctantButton>
    );
  const askAgentToOrganize =
    props.ownGroups?.agentProposalsEnabled === true
      ? props.ownGroups.onAskAgentToOrganize
      : undefined;
  // Over the person's groups the row's last button makes one of them.
  const addButton =
    arrangement === "folders" && threadGroups !== undefined ? (
      <>
        {askAgentToOrganize === undefined || threadGroups.groups.length === 0 ? null : (
          <OctantButton
            aria-label="Ask an agent to organize"
            className="project-section__action"
            onClick={askAgentToOrganize}
            size="icon-sm"
            title="Ask an agent to organize"
            type="button"
            variant="ghost"
          >
            <Sparkles aria-hidden="true" size={16} />
          </OctantButton>
        )}
        <AddButton label="New group" onAdd={() => void threadGroups.groupThreads([])} />
      </>
    ) : props.onAddProject === undefined ? null : (
      <AddButton label="Add Project" onAdd={props.onAddProject} />
    );
  // A row dragged within the sidebar pins, settles, wakes or undoes one of
  // those; a group the list does not show yet stands in as a slot while the
  // row is dragged, so Pinned and Settled can always be reached.
  const draggingRow = drag?.draggingRow ?? null;
  const pinTarget =
    props.threadActions?.onPinThread !== undefined ||
    (props.threadActions?.byMode !== undefined &&
      Object.values(props.threadActions.byMode).some(
        (actions) => actions.onPinThread !== undefined,
      ));
  const showPinSlot =
    draggingRow !== null &&
    pinTarget &&
    draggingRow.pinned !== true &&
    !(listsThreads && activity.groups.some((group) => group.id === PINNED_GROUP_ID));
  const showSettleSlot =
    draggingRow !== null &&
    draggingRow.pinOnly !== true &&
    draggingRow.shelf !== "completed" &&
    completedThreads.length === 0;
  function emptyActivity() {
    if (!threadsReady || filteringThreads || viewingArchivedProjects) return null;
    // An untouched Project conversation is never listed here, so it is not a
    // thread the list is missing either.
    const total = everyListedThread?.filter(
      (thread) => !isUnusedProjectConversation(thread),
    ).length;
    if (total === 0) {
      return (
        <div className="project-nav__empty project-nav__empty--first">
          <p className="project-nav__empty-title">No threads yet</p>
          <p>Start one from the composer. Your threads gather here.</p>
        </div>
      );
    }
    // Working and resting threads still belong to this mode even when
    // nothing is left in the list above the shelves.
    const count = snoozedThreads.length;
    if (count !== total) return null;
    return (
      <div className="project-nav__empty project-nav__empty--first">
        <p className="project-nav__empty-title">All threads are snoozed</p>
        {folds.folded(SNOOZED_GROUP_ID) ? (
          <OctantButton
            className="project-nav__show-snoozed"
            onClick={() => {
              document
                .querySelector<HTMLElement>(`[data-group="${SNOOZED_GROUP_ID}"] .sidebar-fold`)
                ?.focus();
              folds.setFolded([SNOOZED_GROUP_ID], false);
            }}
            type="button"
            variant="secondary"
            size="sm"
          >
            Show {count} snoozed {count === 1 ? "thread" : "threads"}
            <ChevronDown aria-hidden="true" size={12} />
          </OctantButton>
        ) : null}
      </div>
    );
  }

  /** The rows a group draws: all of them, or folded, the one the window has open. */
  function shownThreads<Thread extends ThreadNavigationItem>(
    threads: ReadonlyArray<Thread>,
    folded: boolean,
  ): ReadonlyArray<Thread> {
    return folded
      ? threads.filter((thread) => projectThreadRowKey(thread) === props.activeThreadId)
      : threads;
  }

  function renderShelf(shelf: typeof snoozedShelf | typeof settledShelf) {
    const select = onSelectThread;
    if (select === undefined || shelf.threads.length === 0) return null;
    return (
      <SidebarGroup
        count={shelf.threads.length}
        dropZone={shelf.id}
        folds={folds}
        id={shelf.id}
        key={shelf.id}
        label={shelf.label}
        rowsClassName="project-threads"
        shelf={shelf.id}
      >
        {(folded) => (
          <ProjectThreadRows
            {...(effectiveThreadActions === undefined ? {} : { actions: effectiveThreadActions })}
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
            threads={shownThreads(shelf.threads, folded)}
          />
        )}
      </SidebarGroup>
    );
  }

  const listTools = hasCustomProjectViews ? (
    <div className="project-nav__toolbar">
      <CodeProjectViewSwitcher
        filtersRef={projectViewFiltersRef}
        coordinatorFilter={props.coordinatorFilter}
        archivedThreads={archivedChoice}
        onCreate={() => setProjectViewEditor({ mode: "create" })}
        onDelete={(viewId, trigger) => {
          const view = projectViewState.views.find((v) => v.id === viewId);
          if (view?.id.startsWith(SHARED_VIEW_PREFIX)) {
            setProjectViewEditor({
              mode: "delete",
              view,
              // The menu item goes away as the dialog opens. Another device
              // can also remove its trigger and move Filters to the heading.
              restoreFocus: {
                get current() {
                  return trigger.current ?? projectViewFiltersRef.current;
                },
              },
            });
          } else persistProjectViewState(deleteCodeProjectView(projectViewState, viewId));
        }}
        onEdit={(viewId) => {
          const view = projectViewState.views.find((v) => v.id === viewId);
          if (view) setProjectViewEditor({ mode: "edit", view });
        }}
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
        {...(props.onAddProject === undefined ? {} : { onAddProject: props.onAddProject })}
        foldAll={
          <>
            {foldAll}
            {arrangement === "folders" ? addButton : null}
          </>
        }
        rangeOpen={filterRangeOpen}
        onRangeOpenChange={setFilterRangeOpen}
      />
    </div>
  ) : projectViewsAvailable ? (
    <div className="project-nav__toolbar project-nav__quiet-head">
      {/* The archived list says so in its heading, not only in the filter's
          dot, and the way back is one click beside it. */}
      <span className="oct-nav-group sidebar-section">
        {viewingArchivedProjects ? "Archived Projects" : arrangementLabel(arrangement)}
      </span>
      <div className="project-section__header-actions">
        {viewingArchivedProjects && currentFilters !== undefined ? (
          <OctantButton
            aria-label="Show active Projects"
            className="project-section__add"
            onClick={() => persistProjectViewFilters({ ...currentFilters, lifecycle: "active" })}
            size="icon-sm"
            title="Show active Projects"
            type="button"
            variant="ghost"
          >
            <X aria-hidden="true" size={16} />
          </OctantButton>
        ) : null}
        {foldAll}
        {projectViewFilterMenu}
        {addButton}
      </div>
    </div>
  ) : showListSwitch && !projectViewsAvailable ? (
    // The same head without the filters. The tree still names itself here, on
    // the row that adds and sorts its Projects.
    <div className="project-nav__toolbar project-nav__quiet-head">
      {arrangement === "projects" ? null : (
        <span className="oct-nav-group sidebar-section">{arrangementLabel(arrangement)}</span>
      )}
      <div className="project-section__header-actions">
        {foldAll}
        <ThreadListViewMenu
          coordinatorFilter={props.coordinatorFilter}
          archivedThreads={archivedChoice}
          arrangement={arrangement}
          onChange={showArrangement}
          {...(canCustomizeRows
            ? { onCustomizeRows: () => setRowCustomizerView(rowPropertyView) }
            : {})}
        />
        {arrangement === "folders" ? addButton : null}
      </div>
    </div>
  ) : null;
  const progressPrivacy = useMemo(
    () => ({
      allowWorkerTitles: props.coordinatorFilter?.showWorkersInSidebar === true,
      allowWorkerTitlesForProject: (projectId: string | undefined) => {
        if (projectId !== undefined) {
          const own = (
            props.coordinatorFilter?.workerListingByProject as
              | Readonly<
                  Record<
                    string,
                    { readonly sidebar?: boolean; readonly board?: boolean } | undefined
                  >
                >
              | undefined
          )?.[projectId];
          if (own !== undefined) return own.sidebar === true;
        }
        return props.coordinatorFilter?.showWorkersInSidebar === true;
      },
    }),
    [
      props.coordinatorFilter?.showWorkersInSidebar,
      props.coordinatorFilter?.workerListingByProject,
    ],
  );
  return (
    <CoordinatorProgressPrivacyContext.Provider value={progressPrivacy}>
      <GroupsOfferedContext.Provider value={props.ownGroups !== undefined}>
        <SidebarFoldsContext.Provider value={folds}>
          <SidebarRowLayoutContext.Provider value={feedRowLayout ?? resolvedRowLayouts.projects}>
            <SidebarRowPropertiesContext.Provider value={rowProperties.projects}>
              <nav
                aria-label="Projects"
                className="project-nav window-no-drag"
                data-activity-feed={feedRowLayout?.activityFeed === true ? "true" : undefined}
                data-sidebar-row-drop="list"
                onBlurCapture={(event) => {
                  if (event.target instanceof Node && !event.target.isConnected) return;
                  const related = event.relatedTarget;
                  if (related instanceof Node && navRef.current?.contains(related) === true) return;
                  focusedCoordinatorRef.current = undefined;
                }}
                onFocusCapture={(event) => {
                  const target = event.target;
                  if (!(target instanceof HTMLElement)) return;
                  const button = target.closest<HTMLElement>("button[data-thread-id]");
                  if (button !== null && navRef.current?.contains(button) === true) {
                    const threadId = button.dataset.threadId;
                    if (threadId !== undefined) {
                      const key = sidebarThreadKey(button.dataset.threadMode, threadId);
                      const placement = coordinatorPlacementsRef.current.get(key);
                      if (placement !== undefined) {
                        focusedCoordinatorRef.current = { key, placement, element: button };
                        return;
                      }
                    }
                  }
                  focusedCoordinatorRef.current = undefined;
                }}
                onKeyDown={(event) => {
                  if (selection !== null) sidebarSelectionKeyDown(selection, event);
                  moveSidebarFocus(event);
                }}
                ref={navRef}
              >
                <div className="project-nav__list">
                  {/* The list's name or its saved views, and its tools. The row stands
                    in the same place in every arrangement, so the menu that changes
                    the arrangement never leaves the pointer. */}
                  {listTools === null ? null : <SidebarHeadScope>{listTools}</SidebarHeadScope>}
                  {showPinSlot ? <SidebarRowDropSlot label="Pinned" zone="pinned" /> : null}
                  <OctantDialogPresence>
                    {projectViewEditor === undefined || projectViewState === undefined ? null : (
                      <LazyPartBoundary what="the project view editor">
                        <Suspense fallback={null}>
                          <CodeProjectViewEditorDialog
                            mode={projectViewEditor.mode}
                            {...(projectViewEditor.mode === "delete"
                              ? { restoreFocus: projectViewEditor.restoreFocus }
                              : {})}
                            scope={props.projectViewsMode ?? THREAD_ROUTE.checkout}
                            glyph={CodeProjectViewGlyph}
                            sharedViews={props.sharedViews}
                            onClose={() => setProjectViewEditor(undefined)}
                            onSave={(input) => {
                              const base =
                                editingView && editingView.id !== input?.id
                                  ? deleteCodeProjectView(projectViewState, editingView.id)
                                  : projectViewState;
                              persistProjectViewState(
                                !input
                                  ? base
                                  : projectViewEditor.mode === "create"
                                    ? createCodeProjectView(base, input)
                                    : updateCodeProjectView(base, input),
                              );
                              setProjectViewEditor(undefined);
                            }}
                            projects={listedActiveProjects}
                            {...(editingView === undefined ? {} : { view: editingView })}
                          />
                        </Suspense>
                      </LazyPartBoundary>
                    )}
                  </OctantDialogPresence>
                  <OctantDialogPresence>
                    {rowCustomizerView === undefined ? null : (
                      <LazyPartBoundary what="the sidebar row customizer">
                        <Suspense fallback={null}>
                          <SidebarRowCustomizer
                            initialView={rowCustomizerView}
                            layouts={resolvedRowLayouts}
                            onChange={handleRowLayoutsChange}
                            onClose={() => setRowCustomizerView(undefined)}
                            open
                            threads={threads ?? listedThreads ?? []}
                            now={props.now instanceof Date ? props.now.getTime() : minute * 60_000}
                            activeThreadId={props.activeThreadId}
                            projectNameForThread={projectNameForThread}
                          />
                        </Suspense>
                      </LazyPartBoundary>
                    )}
                  </OctantDialogPresence>
                  {props.threadNotices}
                  {threadGroups?.undoNotice === undefined ? null : (
                    <OctantToast
                      action={{
                        label: "Undo",
                        onSelect: () => void threadGroups.undoLastProposal(),
                        inPlace: true,
                      }}
                      detail={threadGroups.undoNotice.summary}
                      leavesAfterMs={10_000}
                      onDismiss={threadGroups.dismissNotice}
                      title="Threads organized into groups"
                      tone="success"
                    />
                  )}
                  {threadGroups?.failure === undefined ? null : (
                    <OctantToast
                      detail={threadGroups.failure}
                      onDismiss={threadGroups.dismissNotice}
                      title="Couldn’t change the group"
                      tone="danger"
                    />
                  )}
                  {showFilteredThreadsEmpty ? (
                    <div className="project-nav__empty" role="status">
                      <p>
                        {conflictingCoordinatorFilters
                          ? CONFLICTING_COORDINATOR_FILTERS_MESSAGE
                          : FILTERED_THREADS_EMPTY_MESSAGE}
                      </p>
                      <OctantButton
                        onClick={() => {
                          if (props.coordinatorFilter?.onReset !== undefined) {
                            props.coordinatorFilter.onReset();
                          } else {
                            props.coordinatorFilter?.onChange(false);
                            props.coordinatorFilter?.onShowProjectConversationsChange?.(true);
                            props.coordinatorFilter?.onShowNamedCoordinatorsChange?.(true);
                          }
                          if (currentFilters !== undefined) {
                            persistProjectViewFilters(normalizeProjectViewFilters(undefined));
                          }
                        }}
                        size="sm"
                        type="button"
                        variant="ghost"
                      >
                        Clear filters
                      </OctantButton>
                    </div>
                  ) : null}
                  {showArchivedProjectsEmpty ? (
                    <OctantEmpty
                      layout="line"
                      title="No archived Projects"
                      detail="Archived threads are in Archive."
                      {...(props.onOpenArchive === undefined
                        ? {}
                        : {
                            action: (
                              <OctantButton
                                onClick={props.onOpenArchive}
                                size="sm"
                                type="button"
                                variant="outline"
                              >
                                <Archive aria-hidden="true" size={16} />
                                Open Archive
                              </OctantButton>
                            ),
                          })}
                    />
                  ) : null}
                  {threadGroups === undefined ||
                  threadGroups.proposals.length === 0 ||
                  showFilteredThreadsEmpty ? null : (
                    <LazyPartBoundary what="the proposed groups">
                      <Suspense fallback={null}>
                        <DeferredThreadGroupProposals
                          groups={threadGroups}
                          threads={everyListedThread ?? EMPTY_LINEAGE_THREADS}
                        />
                      </Suspense>
                    </LazyPartBoundary>
                  )}
                  {hideListForFilteredEmpty ? null : arrangement === "folders" &&
                    threadGroups !== undefined &&
                    onSelectThread !== undefined ? (
                    <SidebarRowLayoutContext.Provider value={resolvedRowLayouts.activity}>
                      <SidebarRowPropertiesContext.Provider value={rowProperties.activity}>
                        <LazyPartBoundary what="your groups">
                          <Suspense fallback={null}>
                            <DeferredThreadFolderList
                              {...(props.activeThreadId === undefined
                                ? {}
                                : { activeThreadId: props.activeThreadId })}
                              collapsedLimit={SIDEBAR_THREAD_LIMIT}
                              groups={threadGroups}
                              lineageThreads={everyListedThread ?? EMPTY_LINEAGE_THREADS}
                              {...(askAgentToOrganize === undefined
                                ? {}
                                : { onAskAgentToOrganize: askAgentToOrganize })}
                              {...(props.onRenameThread === undefined
                                ? {}
                                : { onRenameThread: props.onRenameThread })}
                              onSelectThread={onSelectThread}
                              {...(props.openThreadIds === undefined
                                ? {}
                                : { openThreadIds: props.openThreadIds })}
                              projects={listedActiveProjects.map((project) => ({
                                id: String(project.id),
                                name: project.name,
                              }))}
                              threadActions={effectiveThreadActions ?? EMPTY_THREAD_ACTIONS}
                              threads={groupableThreads}
                            />
                          </Suspense>
                        </LazyPartBoundary>
                      </SidebarRowPropertiesContext.Provider>
                    </SidebarRowLayoutContext.Provider>
                  ) : listsThreads ? (
                    <>
                      {activity.groups.length === 0 ? (
                        emptyActivity()
                      ) : (
                        <SidebarRowLayoutContext.Provider
                          value={feedRowLayout ?? resolvedRowLayouts.activity}
                        >
                          <SidebarRowPropertiesContext.Provider value={rowProperties.activity}>
                            <ActivityThreadList
                              {...(props.activeThreadId === undefined
                                ? {}
                                : { activeThreadId: props.activeThreadId })}
                              {...(props.openThreadIds === undefined
                                ? {}
                                : { openThreadIds: props.openThreadIds })}
                              actions={effectiveThreadActions ?? EMPTY_THREAD_ACTIONS}
                              onRenameThread={props.onRenameThread}
                              pinTarget={pinTarget}
                              folds={folds}
                              groups={activity.groups}
                              lineageThreads={everyListedThread ?? EMPTY_LINEAGE_THREADS}
                              onSelectThread={props.onSelectThread!}
                            />
                          </SidebarRowPropertiesContext.Provider>
                        </SidebarRowLayoutContext.Provider>
                      )}
                    </>
                  ) : (
                    <>
                      {acrossProjectsSplit.acrossProjects.length === 0 ||
                      onSelectThread === undefined ? null : (
                        <SidebarGroup
                          count={acrossProjectsSplit.acrossProjects.length}
                          foldedMarks={
                            <ProjectStatusMarks
                              threads={acrossProjectsSplit.acrossProjects.flatMap(
                                ({ coordinator, workers }) => [coordinator, ...workers],
                              )}
                            />
                          }
                          folds={folds}
                          id={ACROSS_PROJECTS_GROUP_ID}
                          label="Across Projects"
                          rowsClassName="project-threads"
                        >
                          {(folded) => {
                            const visibleGroups = folded
                              ? acrossProjectsSplit.acrossProjects.filter(
                                  ({ coordinator, workers }) =>
                                    projectThreadRowKey(coordinator) === props.activeThreadId ||
                                    workers.some(
                                      (worker) =>
                                        projectThreadRowKey(worker) === props.activeThreadId,
                                    ),
                                )
                              : acrossProjectsSplit.acrossProjects;
                            if (visibleGroups.length === 0) return null;
                            return (
                              <CoordinatorThreadSection
                                {...(effectiveThreadActions === undefined
                                  ? {}
                                  : { actions: effectiveThreadActions })}
                                {...(props.activeThreadId === undefined
                                  ? {}
                                  : { activeThreadId: props.activeThreadId })}
                                expandThreads={(list) => list}
                                groups={visibleGroups}
                                inAcrossProjects
                                lineageThreads={everyListedThread ?? EMPTY_LINEAGE_THREADS}
                                {...(props.onRenameThread === undefined
                                  ? {}
                                  : { onRenameThread: props.onRenameThread })}
                                onSelectThread={onSelectThread}
                                {...(props.openThreadIds === undefined
                                  ? {}
                                  : { openThreadIds: props.openThreadIds })}
                                projectNameForThread={projectNameForThread}
                                destinationProjectNameForThread={(thread) =>
                                  thread.projectId === undefined
                                    ? undefined
                                    : projectNames.get(thread.projectId)
                                }
                                scopeForCoordinator={(thread) =>
                                  resolveCoordinatorScope(thread, projectNames).compactLabel
                                }
                                sectionLabel="Across Projects"
                              />
                            );
                          }}
                        </SidebarGroup>
                      )}
                      {/* An empty catalog needs an Add action even when the grouping
                      produces no sections. A filtered catalog can still have Projects. */}
                      {viewGrouping === "project" || listedActiveProjects.length === 0
                        ? [
                            renderProjectGroup("Pinned", pinned, { headed: false }),
                            renderProjectGroup("Projects", ordinary, {
                              allowAdd: true,
                              headed: false,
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
                          <SidebarFoldRow
                            controls={unfiledThreadsId}
                            count={unfiled.length}
                            folded={folds.folded(UNFILED_GROUP_ID)}
                            name={unfiledLabel}
                            onFold={(folded) => folds.setFolded([UNFILED_GROUP_ID], folded)}
                            trailing={
                              folds.folded(UNFILED_GROUP_ID) ? (
                                <ProjectStatusMarks projectName={unfiledLabel} threads={unfiled} />
                              ) : null
                            }
                          >
                            <Folder aria-hidden="true" size={16} />
                            <span className="project-row__copy">
                              <span>{unfiledLabel}</span>
                            </span>
                          </SidebarFoldRow>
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
                              threads={shownThreads(unfiledRows, folds.folded(UNFILED_GROUP_ID))}
                            />
                          </div>
                        </section>
                      ) : null}
                    </>
                  )}
                  {showFoot ? null : renderShelf(snoozedShelf)}
                  {showSettleSlot ? <SidebarRowDropSlot label="Settled" zone="completed" /> : null}
                  {showFoot ? null : renderShelf(settledShelf)}
                  {showArchivedProjects ? (
                    <SidebarGroup
                      count={listedArchivedProjects.length}
                      folds={folds}
                      id={ARCHIVED_PROJECTS_GROUP_ID}
                      label="Archive"
                      rowsClassName="project-threads"
                    >
                      {(folded) =>
                        folded
                          ? null
                          : listedArchivedProjects.map((project) => (
                              <div className="project-row project-row--archived" key={project.id}>
                                <span className="project-row__archived-name">
                                  <ProjectNamed name={project.name} projectId={project.id} />
                                </span>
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
                            ))
                      }
                    </SidebarGroup>
                  ) : null}
                </div>
                {showFoot ? (
                  // Running, snoozed and settled threads sit at the foot of the
                  // list, in that order, where they stay in sight however far the
                  // rows above scroll, and do not move those rows as their turns
                  // start and end. Each thread is listed once: here, or above.
                  <div
                    aria-label={footLabels.join(", ")}
                    className="sidebar-live-dock"
                    role="group"
                  >
                    {!listsThreads || activity.working.length === 0 ? null : (
                      <SidebarRowLayoutContext.Provider
                        value={feedRowLayout ?? resolvedRowLayouts.activity}
                      >
                        <SidebarRowPropertiesContext.Provider value={rowProperties.activity}>
                          <ActivityThreadList
                            {...(props.activeThreadId === undefined
                              ? {}
                              : { activeThreadId: props.activeThreadId })}
                            actions={effectiveThreadActions ?? EMPTY_THREAD_ACTIONS}
                            onRenameThread={props.onRenameThread}
                            {...(props.openThreadIds === undefined
                              ? {}
                              : { openThreadIds: props.openThreadIds })}
                            folds={folds}
                            groups={[workingShelf]}
                            lineageThreads={everyListedThread ?? EMPTY_LINEAGE_THREADS}
                            onSelectThread={onSelectThread}
                          />
                        </SidebarRowPropertiesContext.Provider>
                      </SidebarRowLayoutContext.Provider>
                    )}
                    <SidebarRowLayoutContext.Provider value={restingRowLayout}>
                      {renderShelf(snoozedShelf)}
                      {renderShelf(settledShelf)}
                      {archivedChoice?.shown !== true ||
                      props.archivedThreads === undefined ? null : (
                        <LazyPartBoundary what="the archived threads">
                          <Suspense fallback={null}>
                            <ArchivedThreadsGroup
                              {...(props.activeThreadId === undefined
                                ? {}
                                : { activeThreadId: props.activeThreadId })}
                              {...(props.openThreadIds === undefined
                                ? {}
                                : { openThreadIds: props.openThreadIds })}
                              collapsedLimit={SIDEBAR_THREAD_LIMIT}
                              folds={folds}
                              listedThreads={everyListedThread ?? EMPTY_LINEAGE_THREADS}
                              {...(props.onOpenArchive === undefined
                                ? {}
                                : { onOpenArchive: props.onOpenArchive })}
                              projectNameForThread={projectNameForThread}
                              source={props.archivedThreads}
                            />
                          </Suspense>
                        </LazyPartBoundary>
                      )}
                    </SidebarRowLayoutContext.Provider>
                  </div>
                ) : null}
              </nav>
            </SidebarRowPropertiesContext.Provider>
          </SidebarRowLayoutContext.Provider>
          {/* Rows on other computers take no part in the selection of these. */}
          <SidebarSelectionContext.Provider value={null}>
            {props.groupsBelow?.content}
          </SidebarSelectionContext.Provider>
        </SidebarFoldsContext.Provider>
      </GroupsOfferedContext.Provider>
    </CoordinatorProgressPrivacyContext.Provider>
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

function AddButton(props: { readonly label: string; readonly onAdd: () => void }) {
  return (
    <OctantButton
      aria-label={props.label}
      className="project-section__add"
      onClick={props.onAdd}
      size="icon-sm"
      title={props.label}
      type="button"
      variant="ghost"
    >
      <Plus aria-hidden="true" size={16} />
    </OctantButton>
  );
}

function ProjectProgressSummary(props: {
  readonly progress: CoordinatorProgressLine;
  readonly projectId: string;
}) {
  const shows = useSidebarRowProperties();
  const rowLayout = useSidebarRowLayout();
  const now = useMinuteClock();
  const showsStatus =
    rowLayout === undefined ? shows.status : sidebarRowLayoutHasField(rowLayout, "time-and-status");
  const text = useMaskedProgressLine(showsStatus ? props.progress : undefined, now, {
    projectId: props.projectId,
  });
  if (text === undefined) return null;
  return (
    <small className="project-row__progress" title={text}>
      {text}
    </small>
  );
}

function ProjectGroup(props: {
  /** Every visible Project, across sections, for telling same-named ones apart. */
  readonly allProjects: ReadonlyArray<ProjectSummary>;
  readonly hiddenProjectWorkers?: ReadonlyMap<
    string,
    NonNullable<ThreadNavigationItem["hiddenWorkers"]>
  >;
  readonly projectCoordinatorProgress?: ReadonlyMap<string, CoordinatorProgressLine>;
  readonly activeProjectId?: ProjectId;
  readonly activeThreadId?: string;
  readonly openThreadIds?: ReadonlyArray<string>;
  readonly availabilityByProject: ReadonlyMap<ProjectId, ProjectAvailability>;
  readonly folds: SidebarFolds;
  readonly contextHealthByProject?: ReadonlyMap<ProjectId, ContextHealth>;
  readonly onOpenContextHealth?: (projectId: ProjectId, opener: HTMLElement) => void;
  readonly hideWhenEmpty?: boolean;
  readonly label: string;
  /** False keeps the heading for a screen reader only, under a row that already names the list. */
  readonly headed: boolean;
  /** Folds or opens every group at once, where this heading carries it. */
  readonly foldAll?: ReactNode;
  readonly onAddProject?: () => void;
  readonly onArchive: (projectId: ProjectId) => void;
  readonly onColorChange?: (projectId: ProjectId, color: ProjectColor | null) => void;
  readonly onMove: (projectId: ProjectId, pinned: boolean) => void;
  readonly railPins?: ProjectSidebarSectionProps["railPins"];
  readonly onRestore: (projectId: ProjectId) => void;
  readonly onNewThreadInProject?: (projectId: ProjectId) => void;
  readonly onNewCoordinatorInProject?: (projectId: ProjectId) => void;
  readonly onReorder: (
    projectId: ProjectId,
    pinned: boolean,
    beforeProjectId?: ProjectId,
    afterProjectId?: ProjectId,
  ) => void;
  readonly onProjectOpen: (project: ProjectSummary) => void;
  readonly onOpenProjectConversation?: (project: ProjectSummary) => void;
  readonly showProjectConversations?: boolean;
  readonly onSortChange?: (sort: ProjectSort) => void;
  readonly onSelectThread?: SelectSidebarThread;
  readonly threadActions?: ThreadListActions;
  readonly onRenameThread?: (threadId: string, title: string) => void;
  readonly projectNameForThread?: (thread: ThreadNavigationItem) => string | undefined;
  readonly destinationProjectNameForThread?: (thread: ThreadNavigationItem) => string | undefined;
  readonly projects: ReadonlyArray<ProjectSummary>;
  readonly sort?: ProjectSort;
  readonly threadsByProjectId?: ReadonlyMap<string, ReadonlyArray<ThreadNavigationItem>>;
}) {
  if (props.projects.length === 0 && (props.label !== "Projects" || props.hideWhenEmpty === true)) {
    return null;
  }
  return (
    <section aria-label={props.label} className="project-section">
      {props.headed ? (
        <div className="project-section__header sidebar-section">
          <h2>{props.label}</h2>
          {(props.foldAll ?? null) === null &&
          props.onAddProject === undefined &&
          (props.onSortChange === undefined || props.sort === undefined) ? null : (
            <div className="project-section__header-actions">
              {props.foldAll}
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
                <AddButton label="Add Project" onAdd={props.onAddProject} />
              )}
            </div>
          )}
        </div>
      ) : (
        <h2 className="sr-only">{props.label}</h2>
      )}
      {props.projects.length === 0 ? (
        <p className="project-nav__empty" role="status">
          No Projects yet.
          {props.onAddProject === undefined ? null : (
            <>
              {" "}
              <OctantButton onClick={props.onAddProject} type="button" variant="link">
                Add a Project
              </OctantButton>
            </>
          )}
        </p>
      ) : null}
      {props.projects.map((project) => {
        // Two Projects with one name ("brev" twice) could only be told apart
        // by opening them; each names the folder it lives in instead. The
        // whole list counts, not this section: one pinned and one not sit in
        // two sections and would otherwise each look unique.
        const where =
          project.type !== THREAD_ROUTE.text &&
          props.allProjects.some(
            (other) => String(other.id) !== String(project.id) && other.name === project.name,
          )
            ? parentFolderName(project.binding.canonicalRoot)
            : undefined;
        const availability = props.availabilityByProject.get(project.id);
        const unavailable =
          project.type !== THREAD_ROUTE.text && availability?.status === "unavailable";
        // Only a degraded reading is worth a mark. "Healthy" and "never
        // measured" both mean there is nothing here for the reader to act on,
        // and they must not be collapsed into the same claim anywhere else.
        const contextHealth = props.contextHealthByProject?.get(project.id);
        const degradedContext =
          contextHealth === undefined || contextHealth === "healthy" ? undefined : contextHealth;
        const realNestedThreads = props.threadsByProjectId?.get(String(project.id)) ?? [];
        const hiddenWorkers = props.hiddenProjectWorkers?.get(String(project.id));
        const projectProgress = props.projectCoordinatorProgress?.get(String(project.id));
        const foldId = String(project.id);
        const hasRealProjectConversation = realNestedThreads.some(
          (thread) => thread.projectConversation === true,
        );
        const eligibleForConversationShortcut =
          props.showProjectConversations !== false &&
          isEligibleProjectConversationProject(project) &&
          props.onSelectThread !== undefined &&
          props.threadsByProjectId !== undefined;
        const normalizedRealThreads =
          hasRealProjectConversation && projectProgress !== undefined
            ? realNestedThreads.map((thread) =>
                thread.projectConversation === true && thread.coordinatorProgress === undefined
                  ? { ...thread, coordinatorProgress: projectProgress }
                  : thread,
              )
            : realNestedThreads;
        const shortcutRow: ThreadNavigationItem | undefined =
          eligibleForConversationShortcut && !hasRealProjectConversation
            ? {
                mode: project.type,
                projectId: foldId,
                threadId: projectConversationShortcutId(foldId),
                title: "Project conversation",
                coordinator: true,
                projectConversation: true,
                projectConversationUsed: false,
                projectConversationShortcut: true,
              }
            : undefined;
        const nestedThreads =
          shortcutRow === undefined
            ? normalizedRealThreads
            : [shortcutRow, ...normalizedRealThreads];
        // Ordinary thread counts never include permanent Project conversations or shortcuts.
        const ordinaryThreadCount = realNestedThreads.filter(
          (thread) => thread.projectConversation !== true,
        ).length;
        // The host ranks Projects within one kind, lifecycle and pin lane.
        // The adjacent row in a mixed view may be in a different lane.
        const lane = props.projects.filter(
          (other) =>
            other.type === project.type &&
            other.lifecycle === project.lifecycle &&
            other.pinned === project.pinned,
        );
        const position = lane.indexOf(project);
        const previousProject = lane[position - 1];
        const nextProject = lane[position + 1];
        const showNested =
          props.onSelectThread !== undefined && props.threadsByProjectId !== undefined;
        const folded = props.folds.folded(foldId);
        const activeThreads = nestedThreads.filter(
          (thread) => projectThreadRowKey(thread) === props.activeThreadId,
        );
        const listed = folded ? activeThreads : nestedThreads;
        const showsVisibleRealProjectConversation = listed.some(
          (thread) =>
            thread.projectConversation === true && thread.projectConversationShortcut !== true,
        );
        const openProjectConversation = () => {
          if (props.onOpenProjectConversation !== undefined) {
            props.onOpenProjectConversation(project);
          } else {
            props.onProjectOpen(project);
          }
        };
        const rowContent = (
          <>
            <ProjectMark name={project.name} projectId={foldId} />
            <span className="project-row__copy">
              <span>
                {project.name}
                {/* On the name's line: a second line made the row taller
                    than its fixed height and it ran into the next one. */}
                {where === undefined ? null : (
                  <span className="project-row__where">{` · ${where}`}</span>
                )}
              </span>
              {unavailable ? (
                <small>Relink required</small>
              ) : !showsVisibleRealProjectConversation && projectProgress !== undefined ? (
                <ProjectProgressSummary progress={projectProgress} projectId={foldId} />
              ) : null}
            </span>
          </>
        );
        const trailing = (
          <>
            {!folded && !showsVisibleRealProjectConversation && hiddenWorkers !== undefined && (
              <CoordinatorWorkerCounts
                coordinatorTitle={project.name}
                hidden={hiddenWorkers}
                workers={[]}
              />
            )}
            {showNested && !folded ? null : (
              <ProjectStatusMarks
                {...(!hasRealProjectConversation && hiddenWorkers !== undefined
                  ? { extraHiddenWorkers: hiddenWorkers }
                  : {})}
                projectName={project.name}
                threads={realNestedThreads}
              />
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
                (props.sort === undefined || props.sort === "manual") && nextProject !== undefined
              }
              canMoveUp={
                (props.sort === undefined || props.sort === "manual") &&
                previousProject !== undefined
              }
              onArchive={props.onArchive}
              {...(props.onColorChange === undefined ? {} : { onColorChange: props.onColorChange })}
              onMove={props.onMove}
              {...(props.railPins === undefined ? {} : { railPins: props.railPins })}
              {...(props.onNewCoordinatorInProject === undefined
                ? {}
                : { onNewCoordinator: props.onNewCoordinatorInProject })}
              onOpen={props.onProjectOpen}
              onReorder={props.onReorder}
              onRestore={props.onRestore}
              project={project}
              {...(previousProject === undefined ? {} : { previousProjectId: previousProject.id })}
              {...(nextProject === undefined ? {} : { nextProjectId: nextProject.id })}
            />
            {props.onNewThreadInProject === undefined ? null : (
              <OctantButton
                aria-label={`New thread in ${project.name}`}
                className="project-row__action project-row__action--icon project-row__new-thread window-no-drag"
                onClick={() => props.onNewThreadInProject!(project.id)}
                size="icon-sm"
                title="New thread"
                type="button"
                variant="ghost"
              >
                <SquarePen aria-hidden="true" size={16} />
              </OctantButton>
            )}
          </>
        );
        return (
          <div className="project-block" key={project.id}>
            <SidebarFoldRow
              // A selected thread already marks the row the reader chose. The
              // Project it lives in stays the active Project, but it does not
              // wear the same selected background and compete with it.
              active={props.activeProjectId === project.id && activeThreads.length === 0}
              controls={
                showNested && listed.length > 0 ? projectThreadListId(project.id) : undefined
              }
              count={ordinaryThreadCount}
              folded={folded}
              name={`${project.name}${where === undefined ? "" : ` in ${where}`}`}
              onFold={(next) => props.folds.setFolded([foldId], next)}
              trailing={trailing}
            >
              {rowContent}
            </SidebarFoldRow>
            {showNested && listed.length > 0 ? (
              <ProjectThreadList
                {...(props.threadActions === undefined ? {} : { actions: props.threadActions })}
                {...(props.activeThreadId === undefined
                  ? {}
                  : { activeThreadId: props.activeThreadId })}
                {...(props.openThreadIds === undefined
                  ? {}
                  : { openThreadIds: props.openThreadIds })}
                {...(props.onRenameThread === undefined
                  ? {}
                  : { onRenameThread: props.onRenameThread })}
                collapsedLimit={SIDEBAR_THREAD_LIMIT}
                // Checkouts are Code-only. Work and Code can both carry coordinators.
                groupByCheckout
                groupCoordinators
                id={projectThreadListId(project.id)}
                label={`Threads in ${project.name}`}
                onOpenProjectConversationShortcut={openProjectConversation}
                onSelectThread={props.onSelectThread!}
                {...(props.projectNameForThread === undefined
                  ? {}
                  : { projectNameForThread: props.projectNameForThread })}
                {...(props.destinationProjectNameForThread === undefined
                  ? {}
                  : { destinationProjectNameForThread: props.destinationProjectNameForThread })}
                threads={listed}
              />
            ) : null}
          </div>
        );
      })}
    </section>
  );
}

/**
 * What a folded Project or heading says about the threads it is hiding: a mark
 * for every state they are in, the ones that need the person first, so a
 * running thread never stands in front of one that waits for an answer.
 *
 * It appears only while the threads are out of sight. An open Project's rows
 * already carry their own marks, and repeating them on the heading above would
 * say the same thing twice in the space of two lines.
 *
 * Each mark is the one its rows wear, so opening the Project shows the reader
 * exactly the states the heading reported, in the same shape.
 *
 * It obeys the same Status row property as those rows. A reader who turned
 * status marks off asked not to be told what threads are doing, and folding a
 * Project is not consent to be told anyway.
 */
export function ProjectStatusMarks(props: {
  /** Absent inside a heading, which has just said its own name. */
  readonly projectName?: string;
  readonly threads: ReadonlyArray<ThreadNavigationItem>;
  /** Hidden Project-conversation workers not already attached to a thread in `threads`. */
  readonly extraHiddenWorkers?: NonNullable<ThreadNavigationItem["hiddenWorkers"]>;
}) {
  const shows = useSidebarRowProperties();
  const now = useMinuteClock();
  if (!shows.status) return null;
  const inputs = props.threads
    .filter((thread) => thread.projectConversationShortcut !== true)
    .map((thread) => threadRowStatusInput(thread, now));
  const addHidden = (counts: NonNullable<ThreadNavigationItem["hiddenWorkers"]> | undefined) => {
    if (counts === undefined) return;
    for (let i = 0; i < counts.attention; i += 1) {
      inputs.push({
        working: false,
        attention: true,
        limited: false,
        waiting: false,
        failed: false,
        woke: false,
        unread: false,
      });
    }
    for (let i = 0; i < counts.working; i += 1) {
      inputs.push({
        working: true,
        attention: false,
        limited: false,
        waiting: false,
        failed: false,
        woke: false,
        unread: false,
      });
    }
  };
  // A hidden worker that needs a decision is listed as a row of its own, so
  // its owner's hidden count leaves it out and one decision is said once.
  const listedHere = new Map<string, number>();
  for (const thread of props.threads) {
    if (thread.hiddenWorkerOwnerProjectId === undefined) continue;
    const owner = coordinatorOwnerKey(thread);
    if (owner !== undefined) listedHere.set(owner, (listedHere.get(owner) ?? 0) + 1);
  }
  for (const thread of props.threads) {
    const hidden = thread.hiddenWorkers;
    const listed = listedHere.get(sidebarThreadKey(thread.mode, thread.threadId)) ?? 0;
    addHidden(
      hidden === undefined || listed === 0
        ? hidden
        : { ...hidden, attention: Math.max(0, hidden.attention - listed) },
    );
  }
  addHidden(props.extraHiddenWorkers);
  const tally = tallySidebarProjectStatus(inputs);
  return (
    <SidebarFoldMarks
      marks={tally.map(({ status, count }) => ({
        state: THREAD_STATUS_PRESENTATION[status],
        label:
          props.projectName === undefined
            ? describeSidebarStatusCount({ status, count })
            : describeSidebarProjectStatus(props.projectName, { status, count }),
        count,
      }))}
    />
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
  { id: "status", label: "Activity", Icon: List },
  { id: "projects", label: "Projects", Icon: ListTree },
  { id: "folders", label: "Groups", Icon: Folders },
] as const satisfies ReadonlyArray<{ id: SidebarThreadArrangement; label: string; Icon: unknown }>;

/** The arrangement's name, over the list and in the menu that chooses it. */
const arrangementLabel = (arrangement: SidebarThreadArrangement) =>
  THREAD_ARRANGEMENT_OPTIONS.find(({ id }) => id === arrangement)?.label;

/** Groups are offered while off too: choosing them turns them on. */
function useThreadArrangementOptions() {
  const groupsOffered = useContext(GroupsOfferedContext);
  return groupsOffered
    ? THREAD_ARRANGEMENT_OPTIONS
    : THREAD_ARRANGEMENT_OPTIONS.filter(({ id }) => id !== "folders");
}

/**
 * The list's arrangements as the first group of the filter menu. Choosing one
 * closes the menu, since it replaces the list.
 */
function ThreadListViewGroup(props: {
  readonly arrangement: SidebarThreadArrangement;
  readonly onChange: (arrangement: SidebarThreadArrangement) => void;
}) {
  const options = useThreadArrangementOptions();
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
          // Words only, as the filters under them: a glyph on three rows of
          // one menu and on none of the rest read as two kinds of item.
          <OctantMenuRadioItem closeOnClick key={option.id} label={option.label} value={option.id}>
            {option.label}
          </OctantMenuRadioItem>
        ))}
      </OctantMenuRadioGroup>
    </OctantMenuGroup>
  );
}

/** The threads the list adds or keeps to, in both of the sidebar's menus. */
function ListShowsItems(props: {
  readonly archivedThreads?: ArchivedThreadsChoice | undefined;
  readonly coordinatorFilter?: CoordinatorFilter | undefined;
}) {
  const cf = props.coordinatorFilter;
  return (
    <>
      {props.archivedThreads === undefined ? null : (
        <OctantMenuCheckboxItem
          checked={props.archivedThreads.shown}
          onCheckedChange={props.archivedThreads.onChange}
        >
          Show archived threads
        </OctantMenuCheckboxItem>
      )}
      {cf?.onShowProjectConversationsChange === undefined ? null : (
        <OctantMenuCheckboxItem
          checked={cf.showProjectConversations !== false}
          onCheckedChange={(checked) => cf.onShowProjectConversationsChange?.(checked)}
        >
          Project conversations
        </OctantMenuCheckboxItem>
      )}
      {cf?.onShowNamedCoordinatorsChange === undefined ? null : (
        <OctantMenuCheckboxItem
          checked={cf.showNamedCoordinators !== false}
          onCheckedChange={(checked) => cf.onShowNamedCoordinatorsChange?.(checked)}
        >
          Named coordinators
        </OctantMenuCheckboxItem>
      )}
      {cf === undefined ? null : (
        <OctantMenuCheckboxItem
          checked={cf.active}
          onCheckedChange={(checked) => cf.onChange(checked)}
        >
          {/* Said as what the tick does: a bare "Coordinators" with no
              tick read as neither on nor off. */}
          Only coordinators
        </OctantMenuCheckboxItem>
      )}
      {cf?.onShowWorkersInSidebarChange === undefined ? null : (
        <OctantMenuCheckboxItem
          checked={cf.showWorkersInSidebar === true}
          onCheckedChange={(checked) => cf.onShowWorkersInSidebarChange?.(checked)}
        >
          Show workers in sidebar
        </OctantMenuCheckboxItem>
      )}
    </>
  );
}

/**
 * The same choice where there is no filter menu to hold it (a list with no
 * Project views yet): a single glyph for the current arrangement, so the way
 * to the threads or the Projects is never what went missing.
 */
function ThreadListViewMenu(props: {
  readonly coordinatorFilter?: CoordinatorFilter | undefined;
  readonly archivedThreads?: ArchivedThreadsChoice | undefined;
  readonly arrangement: SidebarThreadArrangement;
  readonly onChange: (arrangement: SidebarThreadArrangement) => void;
  readonly onCustomizeRows?: () => void;
}) {
  const options = useThreadArrangementOptions();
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
            {props.archivedThreads === undefined && props.coordinatorFilter === undefined ? null : (
              <>
                <OctantMenuSeparator />
                <ListShowsItems
                  archivedThreads={props.archivedThreads}
                  coordinatorFilter={props.coordinatorFilter}
                />
                {coordinatorFilterHasNonDefaultVisibility(props.coordinatorFilter) ? (
                  <>
                    <OctantMenuSeparator />
                    <OctantMenuActionItem
                      onClick={() => {
                        if (props.coordinatorFilter?.onReset !== undefined) {
                          props.coordinatorFilter.onReset();
                        } else {
                          props.coordinatorFilter?.onChange(false);
                          props.coordinatorFilter?.onShowProjectConversationsChange?.(true);
                          props.coordinatorFilter?.onShowNamedCoordinatorsChange?.(true);
                        }
                      }}
                    >
                      Reset filters
                    </OctantMenuActionItem>
                  </>
                ) : null}
              </>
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
  readonly lineageThreads: ReadonlyArray<ThreadNavigationItem>;
  readonly actions: ThreadListActions;
  readonly onRenameThread: ProjectSidebarSectionProps["onRenameThread"];
  readonly activeThreadId?: string;
  readonly openThreadIds?: ReadonlyArray<string>;
  readonly folds: SidebarFolds;
  readonly groups: SidebarActivityView["groups"];
  readonly onSelectThread: SelectSidebarThread;
  /** The Pinned group takes a dragged row to pin it, where the host has list pins. */
  readonly pinTarget?: boolean;
}) {
  const [renamingRowKey, setRenamingRowKey] = useState<string>();
  const actions = useMemo<ThreadListActions>(
    () =>
      props.onRenameThread === undefined
        ? props.actions
        : { ...props.actions, onStartRenameThread: setRenamingRowKey },
    [props.actions, props.onRenameThread],
  );
  const openThreadSet = useMemo(
    () => (props.openThreadIds === undefined ? undefined : new Set(props.openThreadIds)),
    [props.openThreadIds],
  );
  // Counted over every group, so a pair split across two states still reads
  // apart and a row's cut does not change when its thread changes state.
  const similar = useMemo(
    () =>
      similarTitles(props.groups.flatMap((group) => group.threads.map((thread) => thread.title))),
    [props.groups],
  );
  return (
    <div className="activity-nav">
      {props.groups.map((group) => {
        const row = (thread: SidebarActivityThread) => {
          const commands = mergeThreadRowActions(thread, actions);
          if (
            renamingRowKey === projectThreadRowKey(thread) &&
            commands.onStartRenameThread !== undefined
          ) {
            return (
              <ThreadRenameField
                key={projectThreadRowKey(thread)}
                title={thread.title}
                onCancel={() => setRenamingRowKey(undefined)}
                onRename={(title) => {
                  setRenamingRowKey(undefined);
                  props.onRenameThread?.(thread.navigationId, title);
                }}
              />
            );
          }
          const parentTitle = lineageParentTitle(thread, props.lineageThreads);
          const canTurnIntoProject =
            commands.onTurnIntoProject !== undefined &&
            commands.canTurnIntoProject?.(thread.navigationId, thread.projectId) !== false;
          return (
            <ActivityThreadButton
              // Only a row under the Pinned heading leaves Pinned when it is
              // dragged out. A pinned row with no group to leave was unpinned
              // by a drag aimed at a pane that ended over the list, or by one
              // dropped back where it started.
              {...(group.id === PINNED_GROUP_ID ? { inPinnedGroup: true } : {})}
              {...(group.unheaded === true ? {} : { headedBy: group.id })}
              actions={commands}
              canTurnIntoProject={canTurnIntoProject}
              isOpen={openThreadSet?.has(projectThreadRowKey(thread)) === true}
              key={projectThreadRowKey(thread)}
              {...(parentTitle === undefined ? {} : { lineageParentTitle: parentTitle })}
              onSelectThread={props.onSelectThread}
              selected={props.activeThreadId === projectThreadRowKey(thread)}
              {...(similar.has(thread.title) ? { similarTitle: true } : {})}
              thread={thread}
            />
          );
        };
        return (
          <SidebarGroup
            count={group.threads.length}
            dropZone={
              group.id === PINNED_GROUP_ID && props.pinTarget === true ? "pinned" : undefined
            }
            foldedMarks={
              // A state heading says what is in it. Pinned and Earlier hold
              // threads in any state, so they say it as a folded Project does.
              GROUP_TONE[group.id] === undefined && group.id !== WORKING_GROUP_ID ? (
                <ProjectStatusMarks threads={group.threads} />
              ) : null
            }
            folds={props.folds}
            headed={group.unheaded !== true}
            id={group.id}
            key={group.id}
            label={group.label}
            tone={GROUP_TONE[group.id]}
          >
            {(folded) => {
              // The thread the workspace is showing stays under a folded
              // heading, as it does under a folded Project.
              const threads = folded
                ? group.threads.filter(
                    (thread) => projectThreadRowKey(thread) === props.activeThreadId,
                  )
                : group.threads;
              return threads.length > THREAD_VIRTUALIZATION_THRESHOLD ? (
                <VirtualThreadRows
                  activeId={props.activeThreadId}
                  keptId={renamingRowKey}
                  id={projectThreadRowKey}
                  items={threads}
                  row={row}
                />
              ) : (
                threads.map(row)
              );
            }}
          </SidebarGroup>
        );
      })}
    </div>
  );
}

/**
 * Hands the list's own controls, the Project scope and the view button, up into
 * the second row of the sidebar's head, under Search, when the list
 * stands in a sidebar that has one, and leaves them at the list's start otherwise (a list drawn alone).
 * The sidebar sets its slot before the first paint, so the controls are never
 * seen in one place and then in the other.
 */
function SidebarHeadScope(props: { readonly children: ReactNode }) {
  const slot = useContext(SidebarScopeSlotContext);
  if (slot !== null) return createPortal(props.children, slot);
  return <div className="project-nav__toolbar-home">{props.children}</div>;
}

interface ActivityThreadButtonProps {
  /** The row sits in the Pinned group, so dragging it out unpins it. */
  readonly inPinnedGroup?: boolean;
  readonly isOpen: boolean;
  readonly lineageParentTitle?: string;
  readonly actions: ThreadRowActions;
  /** Resolved at render time so memoized rows track predicate inputs that live behind refs. */
  readonly canTurnIntoProject: boolean;
  readonly selected: boolean;
  readonly onSelectThread: SelectSidebarThread;
  /** Another thread in the list starts with the same two words. */
  readonly similarTitle?: boolean;
  readonly thread: SidebarActivityThread;
  /** The heading the row stands under, which says a state for every row below it. */
  readonly headedBy?: string;
}

function sameThreadRowGrouping(
  left: ThreadRowActions["grouping"],
  right: ThreadRowActions["grouping"],
): boolean {
  if (Object.is(left, right)) return true;
  if (left === undefined || right === undefined) return false;
  return (
    left.groups === right.groups &&
    left.thread.mode === right.thread.mode &&
    left.thread.threadId === right.thread.threadId
  );
}

function sameThreadRowActions(left: ThreadRowActions, right: ThreadRowActions): boolean {
  if (Object.is(left, right)) return true;
  const leftRecord = left as Readonly<Record<string, unknown>>;
  const rightRecord = right as Readonly<Record<string, unknown>>;
  const keys = new Set([...Object.keys(leftRecord), ...Object.keys(rightRecord)]);
  for (const key of keys) {
    if (key === "grouping") {
      if (!sameThreadRowGrouping(left.grouping, right.grouping)) return false;
      continue;
    }
    if (!Object.is(leftRecord[key], rightRecord[key])) return false;
  }
  return true;
}

function sameActivityThreadButtonProps(
  previous: ActivityThreadButtonProps,
  next: ActivityThreadButtonProps,
): boolean {
  return (
    previous.inPinnedGroup === next.inPinnedGroup &&
    previous.isOpen === next.isOpen &&
    previous.lineageParentTitle === next.lineageParentTitle &&
    previous.canTurnIntoProject === next.canTurnIntoProject &&
    previous.selected === next.selected &&
    previous.onSelectThread === next.onSelectThread &&
    previous.similarTitle === next.similarTitle &&
    previous.headedBy === next.headedBy &&
    sameThreadRowActions(previous.actions, next.actions) &&
    samePollingData(previous.thread, next.thread)
  );
}

const ActivityThreadButton = memo(function ActivityThreadButton(props: ActivityThreadButtonProps) {
  const shows = useSidebarRowProperties();
  const layout = useSidebarRowLayout();
  const rowLayout = layout;
  const environment = useThreadRowEnvironment(props.thread.projectId);
  const tabs = useContext(SidebarThreadTabsContext);
  // A Status row drags into the workspace exactly as a Project tree row does.
  // Only the tree's rows offered themselves, so in Status, the arrangement the
  // sidebar opens on, a thread could be opened by a click and never placed.
  const dragTargets = useContext(SidebarThreadDragContext);
  const drag = props.thread.toolsOff === true ? null : dragTargets;
  const rowId = props.thread.navigationId;
  const parentTitle = props.lineageParentTitle;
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
    sidebarRowShowsComputer(environment, rowLayout);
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
        checkWait: props.thread.checkWait,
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
  const shownState = stateUnderHeading(rowState.state, props.headedBy, props.thread.awaitingKind);
  const workingLine = useWorkingRowLine(
    props.thread,
    showsLiveStep && rowState.state?.status === "working",
  );
  const coordinatorProgress = useMaskedProgressLine(
    showsStatus && (props.thread.coordinator === true || props.thread.projectConversation === true)
      ? props.thread.coordinatorProgress
      : undefined,
    now,
    { projectId: props.thread.projectId },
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
  const answersHere =
    props.thread.toolsOff !== true && props.thread.activity === "attention" && !onScreen;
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
  const spokenLine =
    ask === undefined
      ? coordinatorProgress === undefined
        ? workingLine
        : { ...workingLine, activity: coordinatorProgress }
      : { ...workingLine, activity: ask.text };
  const time = threadRowTime(rowState.state, age, showsTimeAndStatus);
  const openThread = () => {
    tabs?.openAsPreview(props.thread.threadId);
    selectThreadFromRow(props.thread, props.onSelectThread);
  };
  const isProjectConversation = props.thread.projectConversation === true;
  const isNamedCoordinator = props.thread.coordinator === true && !isProjectConversation;
  const isWorker =
    props.thread.coordinatorThreadId !== undefined && !isProjectConversation && !isNamedCoordinator;
  const activityWorkerCounts = props.thread.workerCounts ?? props.thread.hiddenWorkers;
  const hasMenu = !threadRowMenuIsEmpty(props.actions);
  const inlineActions = hasInlineActions(props.actions);

  const row = (
    <OctantButton
      aria-current={selected ? "page" : undefined}
      aria-label={sidebarThreadRowLabel({
        title: props.thread.title,
        ...(showsProject ? { projectName: props.thread.projectName } : {}),
        ...(props.thread.coordinatorScopeLabel === undefined
          ? {}
          : { coordinatorScope: props.thread.coordinatorScopeLabel }),
        ...(isWorker && props.thread.coordinatorTitle !== undefined
          ? { coordinatorName: props.thread.coordinatorTitle }
          : {}),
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
      data-project-conversation={isProjectConversation ? "true" : undefined}
      data-thread-id={props.thread.threadId}
      data-thread-mode={props.thread.mode}
      onClick={() => {
        // The click that ends a drag belongs to the drop, not to the row.
        if (drag?.consumeThreadClickSuppression(rowId) === true) return;
        openThread();
      }}
      onDoubleClick={() => tabs?.keep(props.thread.threadId)}
      {...threadRowFileDrop(
        openThread,
        drag === null
          ? undefined
          : (files) => drag.offerFiles(props.thread.threadId, files, props.thread.mode),
      )}
      {...(drag === null
        ? {}
        : {
            onPointerCancel: drag.onPointerCancel,
            onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) =>
              drag.beginThreadDrag(event, {
                rowId,
                ...(props.thread.mode === undefined ? {} : { mode: props.thread.mode }),
                threadId: props.thread.threadId,
                title: props.thread.title,
                ...(props.thread.projectId === undefined
                  ? {}
                  : { projectId: props.thread.projectId }),
                ...(props.thread.pinned === true ? { pinned: true } : {}),
                ...(props.thread.shelf === undefined ? {} : { shelf: props.thread.shelf }),
                ...(props.inPinnedGroup === true ? { fromPinned: true } : {}),
                ...(props.thread.projectConversation === true ? { pinOnly: true } : {}),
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
        {...(isProjectConversation ? { projectConversation: true } : {})}
        {...(isNamedCoordinator ? { coordinator: true } : {})}
        {...(isWorker ? { isWorker: true } : {})}
        {...(props.thread.coordinatorScopeLabel === undefined
          ? {}
          : { coordinatorScope: props.thread.coordinatorScopeLabel })}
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
        {...(shownState === undefined ? {} : { state: shownState })}
        {...workingLine}
        {...(coordinatorProgress === undefined ? {} : { coordinatorProgress })}
        {...(props.similarTitle === true ? { similarTitle: true } : {})}
        threadId={props.thread.threadId}
        {...(showsStatus && activityWorkerCounts !== undefined
          ? {
              workerCounts: (
                <CoordinatorWorkerCounts
                  coordinatorTitle={props.thread.title}
                  hidden={activityWorkerCounts}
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
}, sameActivityThreadButtonProps);

type DeleteProjectView = (viewId: string, trigger: RefObject<HTMLButtonElement | null>) => void;

function CodeProjectViewSwitcher(props: {
  readonly filtersRef: RefObject<HTMLButtonElement | null>;
  readonly onCreate: () => void;
  readonly onDelete: DeleteProjectView;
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
  readonly archivedThreads?: ArchivedThreadsChoice | undefined;
  readonly arrangement?: SidebarThreadArrangement;
  readonly onArrangementChange?: (arrangement: SidebarThreadArrangement) => void;
  /** Folds or opens every group of the list at once. */
  readonly foldAll: ReactNode;
  readonly onAddProject?: () => void;
  /** Whether the custom activity range dialog is open; held by the sidebar. */
  readonly rangeOpen: boolean;
  readonly onRangeOpenChange: (open: boolean) => void;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const allProjectsView = {
    id: ALL_CODE_PROJECTS_VIEW_ID,
    name: ALL_CODE_PROJECTS_VIEW_NAME,
    // Every Project at once, not one folder.
    icon: "layers",
    color: DEFAULT_CODE_PROJECT_VIEW_COLOR,
  } as const;
  const options: ReadonlyArray<Pick<CodeProjectView, "id" | "name" | "icon" | "color">> = [
    allProjectsView,
    ...props.state.views,
  ];
  const active =
    options.find((option) => option.id === props.state.activeViewId) ?? allProjectsView;
  const contextItemsFor = (
    view: Pick<CodeProjectView, "id" | "name">,
  ): ReadonlyArray<OctantMenuItem> => [
    {
      disabled: true,
      label: `${view.name} · Projects ${props.projectCountFor(view.id)}${view.id.startsWith(SHARED_VIEW_PREFIX) ? " · Shared" : ""}`,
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
    if (value === "delete") props.onDelete(view.id, triggerRef);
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
                        onSelect: () => props.onDelete(active.id, triggerRef),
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
                  <ChevronDown
                    aria-hidden="true"
                    className="code-project-views__chevron"
                    size={16}
                  />
                </span>
              }
              triggerLabel={`Project view, ${active.name}`}
              triggerTooltip={active.name}
              triggerRef={triggerRef}
              value={props.state.activeViewId}
            />
          </OctantContextMenu>
        </div>
      )}
      {props.foldAll}
      <ProjectViewFilterMenu
        triggerRef={props.filtersRef}
        coordinatorFilter={props.coordinatorFilter}
        archivedThreads={props.archivedThreads}
        environmentOptions={props.environmentOptions}
        filters={props.filters}
        onChange={props.onFiltersChange}
        onCreateView={props.onCreate}
        {...(props.onAddProject === undefined ? {} : { onAddProject: props.onAddProject })}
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
 * One saved view in the row above the list: click to switch to it, right-click
 * to ask about it. The one the list shows says its name; the others are their
 * icon alone, and their tooltip names them.
 *
 * The count and the two edits used to sit pinned under the rail, describing
 * whichever view happened to be active. There they read as a permanent part of
 * the sidebar and answered for a view the reader had not asked about. On the
 * view itself they are about the one that was right-clicked, and they are only
 * there when someone asks.
 */
function CodeProjectViewChip(props: {
  readonly onDelete: DeleteProjectView;
  readonly onEdit: (viewId: string) => void;
  readonly onSelect: (viewId: string) => void;
  readonly projectCount: number;
  readonly selected: boolean;
  readonly view: Pick<CodeProjectView, "id" | "name" | "icon" | "color">;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  return (
    <OctantContextMenu
      items={[
        {
          disabled: true,
          label: `${props.view.name} · Projects ${props.projectCount}${props.view.id.startsWith(SHARED_VIEW_PREFIX) ? " · Shared" : ""}`,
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
        if (value === "delete") props.onDelete(props.view.id, triggerRef);
      }}
    >
      <OctantTooltip label={props.view.name}>
        <OctantButton
          ref={triggerRef}
          aria-label={props.view.name}
          aria-pressed={props.selected}
          className="code-project-views__inline-button"
          onClick={() => props.onSelect(props.view.id)}
          type="button"
          variant="bare"
        >
          <CodeProjectViewGlyph color={props.view.color} icon={props.view.icon} />
          {props.selected ? (
            <span className="code-project-views__name">{props.view.name}</span>
          ) : null}
        </OctantButton>
      </OctantTooltip>
    </OctantContextMenu>
  );
}

function ProjectViewFilterMenu(props: {
  readonly triggerRef: RefObject<HTMLButtonElement | null>;
  readonly environmentOptions: ReadonlyArray<ProjectViewEnvironment>;
  readonly filters: ProjectViewFilters;
  readonly onChange: (filters: ProjectViewFilters) => void;
  readonly onCreateView?: () => void;
  readonly onAddProject?: () => void;
  readonly presentation: ProjectViewSwitcherPresentation;
  readonly onPresentationChange?: (presentation: ProjectViewSwitcherPresentation) => void;
  readonly coordinatorFilter?: CoordinatorFilter | undefined;
  readonly archivedThreads?: ArchivedThreadsChoice | undefined;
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
  const triggerRef = props.triggerRef;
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
    (props.coordinatorFilter?.showProjectConversations === false ? 1 : 0) +
    (props.coordinatorFilter?.showNamedCoordinators === false ? 1 : 0) +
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
                archivedThreads={props.archivedThreads}
                activeCount={activeCount}
                environmentOptions={options}
                filters={props.filters}
                kit={PROJECT_VIEW_FILTER_KIT}
                onChange={props.onChange}
                {...(props.onCreateView === undefined ? {} : { onCreateView: props.onCreateView })}
                {...(props.onAddProject === undefined ? {} : { onAddProject: props.onAddProject })}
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
        <h2 className="octant-dialog__title" id={rangeTitleId}>
          Custom activity range
        </h2>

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

        <div className="octant-dialog__actions">
          <OctantButton type="button" onClick={() => setRangeOpen(false)}>
            Done
          </OctantButton>
        </div>
      </OctantDialog>
    </>
  );
}

/** The folder a Project's folder sits in: "Repos" for ~/Dev/Repos/brev. */
function parentFolderName(root: string): string {
  const segments = root.split("/").filter((segment) => segment.length > 0);
  return segments.at(-2) ?? "/";
}
