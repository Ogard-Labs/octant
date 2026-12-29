import { THREAD_ROUTE, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import type { WhatsNewController } from "../settings/useWhatsNewAfterUpdate";
import { couldNot, LazyPartBoundary } from "../shell/windowNotice";
import { computerGroupId } from "../shell/sidebarFolds";
import type { ArchivedThreadEntry, ArchiveReaders } from "../shell/archivedThreads";
import type { ContextHealth } from "@octant/contracts/context";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { decodeProjectId, type ProjectId } from "@octant/contracts/projects";
import {
  decodeThreadId,
  type CoordinatorWorkerListingByProject,
  type ThreadId,
} from "@octant/contracts";
import { decodePersonMemoryCommand } from "@octant/contracts/person-memory";
import {
  isEnvironmentSelected,
  type EnvironmentSelection,
} from "@octant/client-runtime/environment-selection";
import { enabledModes } from "@octant/domain/mode-policy";
import type { PersonMemoryClient } from "@octant/client-runtime/person-memory-client";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type {
  FolderlessThreadController,
  FolderlessThreadRestOutcome,
  createFolderlessThreadReadCursorStore,
} from "../folderless/useFolderlessThreadController";
import { deliverComposerThreadDrop } from "../folderless/composerThreadDrop";
import { projectViewEnvironmentOptionsFromHosts } from "../checkout/codeProjectViewModel";
import type {
  CheckoutThreadControllerStatus,
  CheckoutThreadReadCursorStore,
} from "../checkout/useCheckoutThreadController";
import {
  checkoutThreadCoordinatorActions,
  RESTART_ACT,
  WAKE_ACT,
} from "./checkoutThreadCoordinatorActions";
import { AUTO_SETTLE_ACT, threadRestRowActions } from "./threadRestRowActions";
import { sidebarThreadKey } from "../projects/projectThreadGrouping";
import { sidebarProjects, sidebarSearchRows, sidebarThreads } from "./sidebarThreads";
import {
  resolveSidebarRowLayouts,
  sidebarRowLayoutHasField,
  sidebarRowPropertiesFromLayouts,
} from "@octant/domain";
import {
  SidebarRowLayoutContext,
  SidebarRowPropertiesContext,
} from "../shell/sidebarRowProperties";
import {
  ProjectSidebarSection,
  type ThreadGroupsSidebarBinding,
} from "../projects/ProjectSidebarSection";
import { ProjectThreadStatus, type ProjectThreadSource } from "../projects/ProjectThreadList";
import { isScratchProject } from "../projects/scratchProject";
import { useServerCodeProjects } from "../projects/serverProjectEntries";
import type { FederatedReadItem } from "@octant/client-runtime/host-federation-merged-reads";
import type { PairedComputerThreadPayload } from "@octant/client-runtime/paired-computer-reads";
import type { ThreadRowActions } from "../projects/ThreadRowMenu";
import { buildNavigatorSavedTarget } from "../navigator/NavigatorFollowing";
import { useNavigatorSavedFollowingContext } from "../navigator/useNavigatorSavedFollowing";
import type { useProjectController } from "../projects/useProjectController";
import { resolveSidebarDestinationContributions } from "../shell/contributionRegistry";
import { describeChord } from "@octant/domain";
import { isApplePlatform } from "../platform";
import { useFirstPartyPluginsEffective } from "../shell/firstPartyPluginsEffective";
import type { OctantHostBridge } from "../shell/hostBridge";
import { threadRowActivity, type SidebarNavigationDescriptorId } from "../shell/navigationModel";
import { threadRowState } from "../projects/threadRowState";
import {
  useSidebarSearchListing,
  type SidebarThreadSearchModel,
} from "../shell/SidebarThreadSearch";
import { openExternalUrl } from "../shell/openExternalUrl";
import {
  loadPluginSidebarDestinationAction,
  type SidebarDestinationActionContext,
} from "../shell/pluginSidebarDestinationRegistry";
import { ShellSidebar, type ShellSidebarProps } from "../shell/ShellSidebar";
import { railProjectStates } from "../shell/SidebarRail";
import { githubPullRequestUrl, projectRepositoryHost } from "../threadBoard/githubPullRequestUrl";
import {
  prepareThreadSnapshot,
  exportThreadBundle,
  type resolveThreadExportClient,
} from "../thread/threadExport";
import { ThreadVideoArchiveConfirmation } from "../thread/ThreadVideoArchiveConfirmation";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { SHARE_AS_LINK_LEAD } from "../folderless/shareAsLink";
import type { ThreadVideoArchiveDownload } from "@octant/contracts/thread-export";
import { threadHandOffMessage, type resolveThreadHandOffClient } from "../thread/threadHandOff";
import { OctantAlert } from "../ui/base/OctantAlert";
import type { useFolderThreadNavigation } from "../folder/useFolderThreadNavigation";
import type { ShellActions, ThreadMoveRequest } from "./shellActions";
import type { ShellNavigationModel } from "./shellNavigationModel";
import type { SidebarCoordinatorVisibility } from "../shell/coordinatorFilter";
import type { RailPins } from "./useRailPins";

const NO_TRACE_ACT = "leave the thread out of memory";

// The steps and their stylesheet load with the question, not with the window.
const ShareAsLinkSteps = lazy(() =>
  import("../folderless/ShareAsLinkSteps").then(({ ShareAsLinkSteps }) => ({
    default: ShareAsLinkSteps,
  })),
);
// Hand off's dialog loads when a row asks for it, not with the window.
const ThreadHandOffDialog = lazy(() =>
  import("../thread/ThreadHandOffDialog").then(({ ThreadHandOffDialog }) => ({
    default: ThreadHandOffDialog,
  })),
);
// The groups on other computers load where there is one to show.
const ServerProjectsSidebarGroup = lazy(() =>
  import("../projects/ServerProjectsSidebarGroup").then((module) => ({
    default: module.ServerProjectsSidebarGroup,
  })),
);
const PairedComputersSidebarGroup = lazy(() =>
  import("../projects/PairedComputersSidebarGroup").then((module) => ({
    default: module.PairedComputersSidebarGroup,
  })),
);

type ProjectController = ReturnType<typeof useProjectController>;

export interface SidebarContainerProps {
  /** New thread's kept drafts, for the sidebar to list. */
  readonly drafts?: ReactNode;
  /** False when the Zen plugin is off: the profile menu offers no Zen row. */
  readonly zenEnabled: boolean;
  readonly actions: Pick<
    ShellActions,
    | "archiveFolderlessThread"
    | "archiveCheckoutThread"
    | "restoreFolderlessThread"
    | "restoreCheckoutThread"
    | "closeWorkspaceReaders"
    | "completeFolderlessThread"
    | "completeCodeFollowUp"
    | "completeCheckoutThread"
    | "editCheckoutThreadCoordinatorBounds"
    | "enterZen"
    | "setCoordinatorFilter"
    | "setShowProjectConversations"
    | "setShowNamedCoordinators"
    | "setShowWorkersInSidebar"
    | "resetCoordinatorFilters"
    | "markFolderlessThreadRead"
    | "markCodeFollowUp"
    | "restoreCheckoutThreadDoneMark"
    | "markCheckoutThreadRead"
    | "markFolderThreadRead"
    | "markFolderThreadUnread"
    | "moveProject"
    | "openCanvas"
    | "noteHandedOffDocument"
    | "openAgentsCenter"
    | "openArchive"
    | "openArtifactLibrary"
    | "openAutomationCenter"
    | "openCoordinatorDraftInProject"
    | "startNewThread"
    | "openDraftInProject"
    | "openGithubIssues"
    | "openHome"
    | "openImageLibrary"
    | "openInbox"
    | "openLinearIssues"
    | "openNavigator"
    | "openProjectContextHealth"
    | "openProjectCreate"
    | "openProjects"
    | "openPullRequests"
    | "openSelectedProject"
    | "openSearchResult"
    | "openArchivedThread"
    | "openSettings"
    | "restoreArchivedThread"
    | "openThreadBoard"
    | "openTodos"
    | "pinThreadInPane"
    | "renameCheckoutThread"
    | "reopenFolderlessThread"
    | "reopenCheckoutThread"
    | "requestMoveToProject"
    | "requestPromoteScratchProject"
    | "retryFolderlessTurn"
    | "retryCode"
    | "retryProjects"
    | "retryWork"
    | "runWorkRestCommand"
    | "searchEveryThread"
    | "searchThreads"
    | "selectThread"
    | "selectProjectPullRequestIdentity"
    | "setFolderlessThreadAutoSettle"
    | "setCheckoutThreadAutoSettle"
    | "setFolderlessThreadRestartContinuation"
    | "setCheckoutThreadCoordinator"
    | "setCheckoutThreadCoordinatorWake"
    | "setCheckoutThreadMessageWake"
    | "setCheckoutThreadRestartContinuation"
    | "setProjectArchived"
    | "setProjectColor"
    | "setCheckoutThreadPin"
    | "setFolderlessThreadPin"
    | "setWindowNotice"
    | "snoozeFolderlessThread"
    | "loadPendingChecks"
    | "snoozeCheckoutThread"
    | "threadRestRow"
    | "threadInFront"
    | "tryWorkRestCommand"
    | "updateSettings"
    | "wakeFolderlessThread"
    | "wakeCheckoutThread"
  >;
  readonly activeFolderlessThreadId?: ThreadId;
  readonly activeCheckoutThreadId?: ThreadId;
  readonly activeMode: ThreadRoute;
  readonly coordinatorFilter: boolean;
  readonly coordinatorVisibility?: SidebarCoordinatorVisibility;
  readonly showWorkersInSidebar?: boolean;
  readonly workerListingByProject?: CoordinatorWorkerListingByProject;
  readonly activeProjectId?: ProjectId;
  readonly activeSidebarDestination?: SidebarNavigationDescriptorId;
  /** Whether Home's page is open over the workspace. */
  readonly homeActive: boolean;
  /** Whether any page is open over the workspace, so the rail marks the page and no Project. */
  readonly pageOpen: boolean;
  /** Whether a page of the account menu (the Archive or Settings) is open. */
  readonly accountPageOpen?: boolean;
  readonly activeFolderThreadId?: string;
  readonly allProjects: ProjectController["allProjects"];
  readonly availabilityByProject: ProjectController["availabilityByProject"];
  readonly folderlessThreadErrorMessage?: string;
  readonly memoryProjectThreadListRequest?: {
    readonly projectId: ProjectId;
    readonly sequence: number;
  };
  readonly folderlessThreadReadCursorStore: ReturnType<
    typeof createFolderlessThreadReadCursorStore
  >;
  readonly folderlessThreadStatus: FolderlessThreadController["status"];
  readonly checkoutThreadReadCursorStore: CheckoutThreadReadCursorStore;
  readonly codeStatus: CheckoutThreadControllerStatus;
  readonly codeErrorMessage?: string | undefined;
  readonly workErrorMessage?: string | undefined;
  readonly contextHealthByProject: ReadonlyMap<ProjectId, ContextHealth>;
  readonly environmentSelection: EnvironmentSelection;
  /** Threads with checkouts on the person's other computers, each opened there. */
  readonly pairedComputerThreads?: ReadonlyArray<FederatedReadItem<PairedComputerThreadPayload>>;
  readonly onOpenPairedComputerThread?: (hostId: string, threadId: string) => void;
  readonly federatedHostStates: NonNullable<ShellSidebarProps["environments"]>["hostStates"];
  readonly githubIssuesReadAvailable: boolean;
  readonly hostBridge?: OctantHostBridge;
  readonly hosts: Parameters<typeof projectViewEnvironmentOptionsFromHosts>[0];
  readonly imageLibraryAvailable: boolean;
  readonly inboxCount: number;
  readonly todosCount: number;
  readonly linearIssuesRead: boolean;
  readonly navigation: ShellNavigationModel;
  readonly navigatorAvailable: boolean;
  readonly navigatorRail: NonNullable<ShellSidebarProps["navigatorRail"]>;
  readonly openSidebarThreadIds?: ReadonlyArray<string>;
  readonly projectErrorMessage?: string;
  readonly projectStatus: ProjectController["status"];
  /** The Projects pinned to the icon rail, shared with the Projects page. */
  readonly railPins: RailPins;
  readonly resolvedSidebarBackground: ShellSidebarProps["resolvedSidebarBackground"];
  readonly setEnvironmentSelection: (selection: EnvironmentSelection) => void;
  readonly setSidebarFilterQuery: (query: string) => void;
  readonly settings: ShellSidebarProps["settings"];
  readonly shellBackdropCoversSidebar: boolean;
  readonly sidebarBackgroundFetcher: ShellSidebarProps["backgroundFetcher"];
  readonly sidebarFilterQuery: string;
  /** Each new number puts the keyboard in the sidebar's search field. */
  readonly threadSearchFocusRequest: number;
  readonly sidebarListRequest?: {
    readonly view: "working" | "completed";
    readonly sequence: number;
  };
  readonly sidebarRail: boolean;
  readonly sidebarRailBeside: boolean;
  /** The update card at the sidebar's foot; the rail never draws it. */
  readonly whatsNew: WhatsNewController;
  readonly threadExportClient: ReturnType<typeof resolveThreadExportClient>;
  readonly threadHandOffClient: ReturnType<typeof resolveThreadHandOffClient>;
  /** Absent where this window cannot change memory, which hides Leave no trace. */
  readonly personMemoryClient?: PersonMemoryClient;
  readonly ownGroups?: ThreadGroupsSidebarBinding;
  /** The host's archive, for the archived threads the person can show in the list. */
  readonly archiveReaders?: ArchiveReaders;
  readonly workStatus: ReturnType<typeof useFolderThreadNavigation>["status"];
}

/**
 * The left sidebar: its two-row head, destinations, the Project tree
 * with its thread rows, and the profile row. It reads the shell's navigation
 * model and primitives, never a controller, so a streaming turn that moves
 * only a transcript leaves it alone; a row's menu acts through the shell's
 * actions, which keep their identity across renders.
 */
export const SidebarContainer = memo(function SidebarContainer(props: SidebarContainerProps) {
  const [archive, setArchive] = useState<ThreadVideoArchiveDownload>();
  // A row's Share as link asks before it makes anything, as the thread's own
  // menu does: it made the private Canvas at once.
  const [sharing, setSharing] = useState<{
    readonly mode: ThreadRoute;
    readonly threadId: string;
  }>();
  // Hand off asks first too, in the same dialog the thread's own menu opens.
  const [handingOff, setHandingOff] = useState<{
    readonly mode: ThreadRoute;
    readonly threadId: string;
    readonly inProject: boolean;
  }>();
  const firstPartyPluginsEffective = useFirstPartyPluginsEffective();
  const {
    actions,
    activeFolderlessThreadId,
    activeCheckoutThreadId,
    activeMode,
    activeProjectId,
    activeSidebarDestination,
    activeFolderThreadId,
    allProjects,
    availabilityByProject,
    folderlessThreadErrorMessage,
    memoryProjectThreadListRequest,
    folderlessThreadReadCursorStore,
    folderlessThreadStatus,
    checkoutThreadReadCursorStore,
    codeStatus,
    contextHealthByProject,
    environmentSelection,
    pairedComputerThreads,
    onOpenPairedComputerThread,
    federatedHostStates,
    githubIssuesReadAvailable,
    hostBridge,
    hosts,
    imageLibraryAvailable,
    inboxCount,
    todosCount,
    linearIssuesRead,
    navigation,
    navigatorAvailable,
    navigatorRail,
    openSidebarThreadIds,
    projectErrorMessage,
    projectStatus,
    railPins,
    resolvedSidebarBackground,
    setEnvironmentSelection,
    setSidebarFilterQuery,
    settings,
    shellBackdropCoversSidebar,
    sidebarBackgroundFetcher,
    sidebarFilterQuery,
    threadSearchFocusRequest,
    sidebarListRequest,
    sidebarRail,
    sidebarRailBeside,
    homeActive,
    whatsNew,
    threadExportClient,
    threadHandOffClient,
    personMemoryClient,
    workStatus,
  } = props;
  const {
    enterZen,
    openAgentsCenter,
    openArchive,
    openArtifactLibrary,
    openAutomationCenter,
    openDraftInProject,
    openImageLibrary,
    openHome,
    openInbox,
    openTodos,
    openNavigator,
    openProjectContextHealth,
    openProjectCreate,
    openProjects,
    openSelectedProject,
    openSettings,
    renameCheckoutThread,
    retryFolderlessTurn,
    retryProjects,
    searchEveryThread,
    updateSettings,
  } = actions;

  // The thread whose Move to Project choice is open. Work and Code rows ask
  // for it from their right-click menu and the Environment asks through the
  // same action; the app-level host draws the dialog so it stays mounted
  // wherever the asking surface is.
  const setMoveRequest = (request: ThreadMoveRequest | undefined) =>
    actions.requestMoveToProject(request);

  // The plugin-contributed destinations act through the same overlay and board
  // openers the first-party rows use; resolved here, where the rows are drawn.
  const pluginSidebarDestinationActions = useMemo(() => {
    const context: SidebarDestinationActionContext = {
      closeOverlays: actions.closeWorkspaceReaders,
      openThreadBoard: actions.openThreadBoard,
      openPullRequests: actions.openPullRequests,
      openGithubIssues: actions.openGithubIssues,
      openLinearIssues: actions.openLinearIssues,
    };
    const resolved: Record<string, () => void> = {};
    // Every contributed place, whichever kind of thread is in front, so the
    // rail stays as it is when a thread without a checkout opens.
    for (const contribution of resolveSidebarDestinationContributions(
      THREAD_ROUTE.checkout,
      firstPartyPluginsEffective,
    )) {
      if (contribution.entryPoint === undefined) continue;
      if (contribution.destinationId === "linear-issues" && !linearIssuesRead) continue;
      const result = loadPluginSidebarDestinationAction(contribution.entryPoint);
      if (result.kind !== "ready") continue;
      resolved[contribution.destinationId] = () => result.action(context);
    }
    return resolved;
  }, [actions, firstPartyPluginsEffective, linearIssuesRead]);

  // The rail's places open the same pages whichever kind of thread is in front.
  const placeNavigation = {
    actions: {
      "new-thread": actions.startNewThread,
      inbox: openInbox,
      todos: openTodos,
      agents: openAgentsCenter,
      automations: openAutomationCenter,
      "artifact-library": openArtifactLibrary,
      "image-library": openImageLibrary,
      projects: openProjects,
      ...pluginSidebarDestinationActions,
    },
  };

  // What a thread row offers on right-click, per mode. Export and Hand off
  // appear only where this window resolved a client for them, the same test
  // the thread actions menu applies. A rest command runs from a row,
  // which has nowhere of its own to report a refusal, so the host's answer
  // reads where thread notices already appear.
  const allProjectsRef = useRef(allProjects);
  allProjectsRef.current = allProjects;

  const { archiveReaders } = props;
  const archivedThreads = useMemo(
    () =>
      archiveReaders === undefined
        ? undefined
        : {
            ...archiveReaders,
            onOpenThread: actions.openArchivedThread,
            onRestoreThread: (entry: ArchivedThreadEntry) =>
              void actions.restoreArchivedThread(entry),
          },
    [actions, archiveReaders],
  );

  const savedFollowing = useNavigatorSavedFollowingContext();
  const rowActions = useMemo(() => {
    const navigatorFollowFor = (mode: ThreadRoute): Pick<ThreadRowActions, "navigatorFollow"> => {
      if (savedFollowing?.supported !== true) return {};
      return {
        navigatorFollow: {
          isFollowed: (thread) => {
            const target = buildNavigatorSavedTarget({
              mode,
              threadId: thread.threadId,
              projectId: thread.projectId,
              projectConversation: thread.projectConversation,
            });
            return target !== undefined && savedFollowing.isSaved(target);
          },
          onToggle: (thread) => {
            const target = buildNavigatorSavedTarget({
              mode,
              threadId: thread.threadId,
              projectId: thread.projectId,
              projectConversation: thread.projectConversation,
            });
            if (target !== undefined) void savedFollowing.toggle(target);
          },
        },
      };
    };
    const exportThreadFromRow = (
      mode: ThreadRoute,
    ): ((threadId: string, title: string) => void) | undefined => {
      const client = threadExportClient;
      if (client === undefined) return undefined;
      return (threadId, title) => {
        actions.setWindowNotice({
          title: "Exporting thread",
          detail: `Exporting ${title}…`,
        });
        void exportThreadBundle(client, { mode, threadId, title }).then((result) => {
          if (result.kind === "archive-ready") {
            actions.setWindowNotice(undefined);
            setArchive(result);
          } else {
            actions.setWindowNotice(
              result.kind === "saved"
                ? { title: "Thread exported", detail: result.message, tone: "success" }
                : couldNot("export the thread", result.message),
            );
          }
        });
      };
    };
    const shareThreadFromRow = (mode: ThreadRoute): Pick<ThreadRowActions, "onShareThread"> => {
      const prepare = threadExportClient?.shareSnapshot;
      if (!prepare) return {};
      return { onShareThread: (threadId) => setSharing({ mode, threadId }) };
    };
    const handOffThreadFromRow = (
      mode: ThreadRoute,
    ): ((threadId: string, title: string, projectId: string | undefined) => void) | undefined => {
      if (threadHandOffClient === undefined) return undefined;
      // A text conversation can stand outside a Project, and the dialog says so
      // before anything is written, as the thread's own menu does. A Code or
      // Work row is taken as filed; a refusal from the host reads in the dialog.
      return (threadId, _title, projectId) =>
        setHandingOff({
          mode,
          threadId,
          inProject: mode !== THREAD_ROUTE.text || projectId !== undefined,
        });
    };
    // Settle, reopen, snooze, wake, pin and Archive are shared with the
    // command palette and with rows dragged within the sidebar.
    const rest = threadRestRowActions(actions);
    const noteFolderlessThreadRest =
      (act: string) =>
      (outcome: FolderlessThreadRestOutcome): void => {
        if (outcome.status === "refused") actions.setWindowNotice(couldNot(act, outcome.message));
      };
    const leaveNoTraceFromRow = (mode: ThreadRoute): Pick<ThreadRowActions, "onLeaveNoTrace"> => {
      const client = personMemoryClient;
      if (client === undefined) return {};
      return {
        onLeaveNoTrace: (threadId, title) => {
          let command;
          try {
            command = decodePersonMemoryCommand({
              kind: "set-thread-leaves-no-trace",
              mode,
              threadId,
              ...(title.trim() === "" ? {} : { title: title.trim().slice(0, 200) }),
              leavesNoTrace: true,
            });
          } catch {
            return;
          }
          void client.change(command).then(
            (result) =>
              actions.setWindowNotice(
                result.kind === "person-memory"
                  ? {
                      title: "Leaves no trace",
                      detail: `${
                        title.trim() === "" ? "This thread" : `“${title.trim()}”`
                      } leaves no trace in memory.`,
                      tone: "success",
                      // Undone where it is kept, so the notice's one button goes there.
                      action: {
                        label: "Undo in Settings",
                        onSelect: () => void actions.openSettings({ section: "memory" }),
                      },
                    }
                  : couldNot(NO_TRACE_ACT, result.message),
              ),
            () => actions.setWindowNotice(couldNot(NO_TRACE_ACT, "This computer did not answer.")),
          );
        },
      };
    };
    const exportCheckoutThread = exportThreadFromRow(THREAD_ROUTE.checkout);
    const exportFolderlessThread = exportThreadFromRow(THREAD_ROUTE.text);
    const exportFolderThread = exportThreadFromRow(THREAD_ROUTE.folder);
    const handOffCheckoutThread = handOffThreadFromRow(THREAD_ROUTE.checkout);
    const handOffFolderlessThread = handOffThreadFromRow(THREAD_ROUTE.text);
    const handOffFolderThread = handOffThreadFromRow(THREAD_ROUTE.folder);
    const promotion: ThreadRowActions = {
      onTurnIntoProject: (_threadId, title, projectId) => {
        if (projectId === undefined) return;
        const project = allProjectsRef.current.find(
          (candidate) => String(candidate.id) === projectId && isScratchProject(candidate),
        );
        if (project !== undefined) {
          actions.requestPromoteScratchProject({
            projectId: decodeProjectId(projectId),
            threadTitle: title,
          });
        }
      },
      canTurnIntoProject: (_threadId, projectId) =>
        projectId !== undefined &&
        allProjectsRef.current.some(
          (candidate) => String(candidate.id) === projectId && isScratchProject(candidate),
        ),
    };
    const checkoutActions: ThreadRowActions = {
      ...promotion,
      ...navigatorFollowFor(THREAD_ROUTE.checkout),
      ...shareThreadFromRow(THREAD_ROUTE.checkout),
      ...leaveNoTraceFromRow(THREAD_ROUTE.checkout),
      ...(exportCheckoutThread === undefined ? {} : { onExportThread: exportCheckoutThread }),
      ...(handOffCheckoutThread === undefined ? {} : { onHandOffThread: handOffCheckoutThread }),
      // Archive is a row change with Undo, as are pin, settle and snooze.
      ...rest[THREAD_ROUTE.checkout],
      onCompleteFollowUp: (threadId) => void actions.completeCodeFollowUp(decodeThreadId(threadId)),
      onMarkFollowUp: (threadId) => void actions.markCodeFollowUp(decodeThreadId(threadId)),
      onMarkThreadRead: (threadId) => actions.markCheckoutThreadRead(decodeThreadId(threadId)),
      onMarkThreadUnread: (threadId) =>
        checkoutThreadReadCursorStore.unmark(decodeThreadId(threadId)),
      onPinInPane: (id) => actions.pinThreadInPane(THREAD_ROUTE.checkout, id),
      onAttachAsContext: (threadId) => {
        void deliverComposerThreadDrop({ threadId });
      },
      ...checkoutThreadCoordinatorActions(actions),
      onOpenPullRequest: actions.selectProjectPullRequestIdentity,
      onOpenPullRequestOnGithub: (identity) => {
        const url = githubPullRequestUrl(
          identity,
          projectRepositoryHost(allProjectsRef.current, identity.projectId),
        );
        if (url !== undefined) openExternalUrl(hostBridge, url);
      },
      onMoveToProject: (threadId, title, projectId) => {
        if (projectId !== undefined)
          setMoveRequest({ mode: THREAD_ROUTE.checkout, threadId, title, projectId });
      },
    };
    // Chat and Work rows pin and archive as Code rows do, each through its
    // own mode's command. A row has nowhere of its own to report a refusal,
    // so one the host refuses reads where thread notices appear.
    const textActions: ThreadRowActions = {
      ...navigatorFollowFor(THREAD_ROUTE.text),
      ...shareThreadFromRow(THREAD_ROUTE.text),
      ...leaveNoTraceFromRow(THREAD_ROUTE.text),
      ...(exportFolderlessThread === undefined ? {} : { onExportThread: exportFolderlessThread }),
      ...(handOffFolderlessThread === undefined
        ? {}
        : { onHandOffThread: handOffFolderlessThread }),
      ...rest[THREAD_ROUTE.text],
      onSetAutoSettle: (threadId, autoSettle) =>
        void actions
          .setFolderlessThreadAutoSettle(decodeThreadId(threadId), autoSettle)
          .then(noteFolderlessThreadRest(AUTO_SETTLE_ACT)),
      onSetRestartContinuation: (threadId, continueAfterRestart) =>
        void actions
          .setFolderlessThreadRestartContinuation(decodeThreadId(threadId), continueAfterRestart)
          .then(noteFolderlessThreadRest(RESTART_ACT)),
      onMarkThreadRead: (threadId) => actions.markFolderlessThreadRead(decodeThreadId(threadId)),
      onMarkThreadUnread: (threadId) =>
        folderlessThreadReadCursorStore.unmark(decodeThreadId(threadId)),
      onPinInPane: (id) => actions.pinThreadInPane(THREAD_ROUTE.text, id),
      onAttachAsContext: (threadId) => {
        void deliverComposerThreadDrop({ threadId });
      },
    };
    // Work has no controller of its own for thread metadata: a rest command
    // goes straight to the client with the version the sidebar last saw.
    const folderActions: ThreadRowActions = {
      ...promotion,
      ...navigatorFollowFor(THREAD_ROUTE.folder),
      ...shareThreadFromRow(THREAD_ROUTE.folder),
      ...leaveNoTraceFromRow(THREAD_ROUTE.folder),
      ...(exportFolderThread === undefined ? {} : { onExportThread: exportFolderThread }),
      ...(handOffFolderThread === undefined ? {} : { onHandOffThread: handOffFolderThread }),
      ...rest[THREAD_ROUTE.folder],
      onSetAutoSettle: (threadId, autoSettle) =>
        void actions.runWorkRestCommand(threadId, AUTO_SETTLE_ACT, (expectedVersion) => ({
          kind: THREAD_COMMAND.folder.setAutoSettle,
          threadId: decodeThreadId(threadId),
          expectedVersion,
          autoSettle,
        })),
      onSetRestartContinuation: (threadId, continueAfterRestart) =>
        void actions.runWorkRestCommand(threadId, RESTART_ACT, (expectedVersion) => ({
          kind: THREAD_COMMAND.folder.setRestartContinuation,
          threadId: decodeThreadId(threadId),
          expectedVersion,
          continueAfterRestart,
        })),
      onSetMessageWake: (threadId, wake) =>
        void actions.runWorkRestCommand(threadId, WAKE_ACT, (expectedVersion) => ({
          kind: THREAD_COMMAND.folder.setMessageWake,
          threadId: decodeThreadId(threadId),
          expectedVersion,
          wake,
        })),
      onSetCoordinatorWake: (threadId, wake) =>
        void actions.runWorkRestCommand(threadId, WAKE_ACT, (expectedVersion) => ({
          kind: THREAD_COMMAND.folder.setCoordinatorWake,
          threadId: decodeThreadId(threadId),
          expectedVersion,
          wake,
        })),
      onMarkThreadRead: (threadId) => actions.markFolderThreadRead(threadId),
      onMarkThreadUnread: (threadId) => actions.markFolderThreadUnread(threadId),
      onPinInPane: (id) => actions.pinThreadInPane(THREAD_ROUTE.folder, id),
      onAttachAsContext: (threadId) => {
        void deliverComposerThreadDrop({ threadId });
      },
      onMoveToProject: (threadId, title, projectId) => {
        if (projectId !== undefined)
          setMoveRequest({ mode: THREAD_ROUTE.folder, threadId, title, projectId });
      },
    };
    return {
      byMode: {
        [THREAD_ROUTE.text]: textActions,
        [THREAD_ROUTE.checkout]: checkoutActions,
        [THREAD_ROUTE.folder]: folderActions,
      },
    };
  }, [
    actions,
    folderlessThreadReadCursorStore,
    checkoutThreadReadCursorStore,
    hostBridge,
    savedFollowing,
    threadExportClient,
    threadHandOffClient,
    personMemoryClient,
  ]);

  const { textThreadsEnabled, folderThreadsEnabled } = settings;
  const modes = useMemo(
    () => enabledModes({ textThreadsEnabled, folderThreadsEnabled }),
    [textThreadsEnabled, folderThreadsEnabled],
  );
  const projects = useMemo(() => sidebarProjects(allProjects, modes), [allProjects, modes]);
  const showLocal =
    federatedHostStates.length < 2 ||
    isEnvironmentSelected(environmentSelection, String(LOCAL_HOST_ID));
  const readyModes = useMemo(() => {
    const status = {
      [THREAD_ROUTE.text]: folderlessThreadStatus,
      [THREAD_ROUTE.folder]: workStatus,
      [THREAD_ROUTE.checkout]: codeStatus,
    };
    return modes.filter((mode) => showLocal && status[mode] === "ready");
  }, [folderlessThreadStatus, codeStatus, modes, showLocal, workStatus]);
  const pendingThreadSources: ProjectThreadSource[] = [];
  if (codeStatus !== "ready") {
    pendingThreadSources.push({
      status: codeStatus === "disconnected" ? "unavailable" : "loading",
      errorMessage: props.codeErrorMessage,
      onRetry: actions.retryCode,
    });
  }
  if (folderThreadsEnabled && workStatus !== "ready") {
    pendingThreadSources.push({
      status: workStatus,
      errorMessage: props.workErrorMessage,
      onRetry: actions.retryWork,
    });
  }
  const server = useServerCodeProjects();
  const rows = useMemo(
    () =>
      sidebarThreads({
        allProjects,
        readyModes,
        navigation,
        server,
        coordinators: props.coordinatorFilter,
        coordinatorVisibility: props.coordinatorVisibility,
      }),
    [
      allProjects,
      readyModes,
      navigation,
      server,
      props.coordinatorFilter,
      props.coordinatorVisibility,
    ],
  );
  const selectThread = useCallback(
    (threadId: string, mode?: ThreadRoute) => {
      if (mode === undefined || !readyModes.includes(mode)) return;
      actions.selectThread(mode, threadId);
    },
    [actions, readyModes],
  );
  const accountPageOpen = props.accountPageOpen === true;
  // A page covers the thread it opened over, so no row looks like the page on
  // screen: Home and Navigator are marked in the rail alone.
  const threadsCovered = props.pageOpen || accountPageOpen;
  const activeThreadId =
    activeSidebarDestination !== undefined || threadsCovered || !readyModes.includes(activeMode)
      ? undefined
      : {
          [THREAD_ROUTE.text]: activeFolderlessThreadId,
          [THREAD_ROUTE.checkout]: activeCheckoutThreadId,
          [THREAD_ROUTE.folder]: activeFolderThreadId,
        }[activeMode];

  // The host and the immediate title matches share the same authorized modes
  // and Project scope. Changing the focused pane never changes a search.
  const [searchScope, setSearchScope] = useState<ReadonlyArray<string> | undefined>(undefined);
  const { titles, states } = useMemo(
    () => sidebarSearchRows([...rows.local, ...rows.remote], searchScope),
    [rows, searchScope],
  );
  const projectStates = useMemo(
    () =>
      railProjectStates(
        [...rows.local].map((thread) => {
          const activity = threadRowActivity(thread);
          return {
            projectId: thread.projectId === undefined ? undefined : String(thread.projectId),
            state:
              thread.shelf !== undefined
                ? undefined
                : activity === "attention"
                  ? ("asks" as const)
                  : activity === "unread"
                    ? ("done" as const)
                    : activity === "working"
                      ? ("working" as const)
                      : undefined,
          };
        }),
      ),
    [rows.local],
  );
  const { searchThreads } = actions;
  const searchInScope = useCallback(
    (query: string, signal: AbortSignal) =>
      searchThreads({
        query,
        modes: readyModes,
        ...(searchScope === undefined ? {} : { projectIds: searchScope }),
        signal,
      }),
    [readyModes, searchScope, searchThreads],
  );
  const searchProjects = useMemo(
    () => [
      ...[...projects.active, ...projects.archived].map((project) => ({
        id: String(project.id),
        name: project.name,
      })),
      ...rows.serverProjects.map((project) => ({
        id: String(project.projectId),
        name: `${project.name} · ${project.location}`,
      })),
    ],
    [projects, rows.serverProjects],
  );
  const listing = useSidebarSearchListing({
    search: searchInScope,
    query: sidebarFilterQuery,
    onQueryChange: setSidebarFilterQuery,
    threads: titles,
    projects: searchProjects,
    ...(props.coordinatorFilter ? { listedKeys: states } : {}),
  });
  // Only UI state uses row keys. The host commands still receive the original ID.
  const openThreadKey =
    activeThreadId === undefined ? undefined : sidebarThreadKey(activeMode, activeThreadId);
  const openThreadKeys = useMemo(
    () =>
      threadsCovered
        ? undefined
        : openSidebarThreadIds?.map((id) => sidebarThreadKey(activeMode, id)),
    [threadsCovered, activeMode, openSidebarThreadIds],
  );
  const threadSearch: SidebarThreadSearchModel = {
    ...listing,
    ...(openThreadKey === undefined ? {} : { openThreadKey }),
    onOpen: (row) => actions.openSearchResult(row.opens, row.findText),
    onShowAll: searchEveryThread,
    focusRequest: threadSearchFocusRequest,
    stateOf: (row) => {
      const item = states.get(row.key);
      return item === undefined
        ? undefined
        : threadRowState({
            activity: threadRowActivity(item),
            unread: item.unread === true,
            woke: item.woke === true,
            checkWait: item.checkWait,
            followUp: item.followUp === true,
            startedAt: item.turnStartedAt,
            waitingSince: item.waitingSince,
            awaitingKind: item.awaitingKind,
            limited: item.limited,
            failed: item.latestTurnFailed === true,
            shelf: item.shelf,
            updatedAt: item.updatedAt,
          }).state;
    },
  };

  // Settings' key belongs to the Mac app's own menu; a browser has none, so it
  // is named only where it works.
  const settingsShortcut =
    hostBridge !== undefined && isApplePlatform()
      ? describeChord({ key: ",", mod: true, alt: false, shift: false }, true)
      : undefined;
  const resolvedProjectsRowLayout = useMemo(
    () =>
      resolveSidebarRowLayouts({
        sidebarRowLayouts: settings.sidebarRowLayouts,
        sidebarRowProperties: settings.sidebarRowProperties,
        showThreadProviderIcons: settings.showThreadProviderIcons,
      }).projects,
    [settings.showThreadProviderIcons, settings.sidebarRowLayouts, settings.sidebarRowProperties],
  );
  const projectViewEnvironmentOptions = useMemo(
    () => projectViewEnvironmentOptionsFromHosts(hosts),
    [hosts],
  );
  const shareConfirmed = (): void => {
    const prepare = threadExportClient?.shareSnapshot;
    if (sharing === undefined || prepare === undefined) return;
    const { mode, threadId } = sharing;
    setSharing(undefined);
    actions.setWindowNotice({
      title: "Making a private copy",
      detail: "It opens as an artifact when it is ready.",
    });
    void prepareThreadSnapshot(prepare, mode, threadId, (card) => {
      void actions.openCanvas({
        mode,
        canvasId: card.canvasId,
        title: card.title,
        projectId: card.scope.workspace.projectId,
      });
    }).then((outcome) =>
      actions.setWindowNotice(
        outcome.kind === "prepared"
          ? {
              title: "Private copy saved",
              detail: "Review the text before you share it. Nothing was published.",
              tone: "success",
            }
          : couldNot("make the private copy", outcome.message),
      ),
    );
  };

  // The groups on other computers stand under this computer's list and fold
  // with it; a window that shows no local list keeps them on their own.
  const listShown = showLocal && projectStatus !== "loading" && projectStatus !== "disconnected";
  const pairedShown =
    (searchScope === undefined || !showLocal) &&
    (!showLocal || !props.coordinatorFilter) &&
    onOpenPairedComputerThread !== undefined
      ? (pairedComputerThreads ?? []).filter((item) =>
          isEnvironmentSelected(environmentSelection, String(item.ref.hostId)),
        )
      : [];
  const pairedComputers =
    pairedShown.length === 0 || onOpenPairedComputerThread === undefined ? null : (
      <LazyPartBoundary what="threads on your other computers">
        <Suspense fallback={null}>
          <PairedComputersSidebarGroup
            onOpenThread={onOpenPairedComputerThread}
            selection={environmentSelection}
            threads={pairedShown}
          />
        </Suspense>
      </LazyPartBoundary>
    );
  const serverProjects = searchScope === undefined ? rows.serverProjects : [];

  return (
    <>
      {sharing === undefined ? null : (
        <OctantConfirmDialog
          title="Make a private copy to share?"
          confirmLabel="Make a private copy"
          details={
            <Suspense fallback={null}>
              <ShareAsLinkSteps what="thread" />
            </Suspense>
          }
          onCancel={() => setSharing(undefined)}
          onConfirm={shareConfirmed}
        >
          {SHARE_AS_LINK_LEAD}
        </OctantConfirmDialog>
      )}
      {handingOff === undefined || threadHandOffClient === undefined ? null : (
        <Suspense fallback={null}>
          <ThreadHandOffDialog
            client={threadHandOffClient}
            inProject={handingOff.inProject}
            mode={handingOff.mode}
            threadId={handingOff.threadId}
            onCancel={() => setHandingOff(undefined)}
            onHandedOff={(outcome) => {
              setHandingOff(undefined);
              actions.setWindowNotice({
                title: "Hand-off written",
                detail: threadHandOffMessage(outcome),
                tone: "success",
              });
              actions.noteHandedOffDocument(handingOff.mode, handingOff.threadId, outcome.canvasId);
            }}
          />
        </Suspense>
      )}
      <ThreadVideoArchiveConfirmation
        archive={archive}
        onClose={() => setArchive(undefined)}
        onDownload={() => {
          setArchive(undefined);
          actions.setWindowNotice({
            title: "Download started",
            detail: "Started the thread archive download.",
            tone: "success",
          });
        }}
      />
      <ShellSidebar
        accountCurrent={accountPageOpen}
        drafts={props.drafts}
        {...(activeSidebarDestination === undefined
          ? {}
          : {
              // The Image generator is no place of its own: its page is
              // Artifacts', so Artifacts is marked while it shows.
              activeDestination:
                activeSidebarDestination === "image-library"
                  ? "artifact-library"
                  : activeSidebarDestination,
            })}
        imageLibraryAvailable={imageLibraryAvailable}
        {...(federatedHostStates.length < 2
          ? {}
          : {
              environments: {
                hostStates: federatedHostStates,
                selection: environmentSelection,
                localHostId: String(LOCAL_HOST_ID),
                onSelectionChange: setEnvironmentSelection,
              },
            })}
        {...(showLocal && textThreadsEnabled
          ? {
              ...(folderlessThreadErrorMessage === undefined
                ? {}
                : { textThreadErrorMessage: folderlessThreadErrorMessage }),
              ...(folderlessThreadStatus === "ready"
                ? {}
                : { textThreadStatus: folderlessThreadStatus }),
            }
          : {})}
        navigation={placeNavigation}
        home={{ onOpen: openHome, active: homeActive }}
        onAddFolder={() => openProjectCreate(THREAD_ROUTE.checkout)}
        onOpenArchive={openArchive}
        navigatorAvailable={navigatorAvailable}
        navigatorRail={navigatorRail}
        onOpenNavigator={openNavigator}
        onOpenSettings={(deepLink) => void openSettings(deepLink)}
        {...(props.zenEnabled ? { onOpenZen: () => void enterZen() } : {})}
        onRetryTextThreads={retryFolderlessTurn}
        {...(githubIssuesReadAvailable ? { githubIssuesReadAvailable: true } : {})}
        inboxCount={inboxCount}
        todosCount={todosCount}
        {...(sidebarRail || sidebarRailBeside
          ? {
              railPins: {
                projects: railPins.projects.map((project) => ({
                  unread: props.navigation.unreadProjects.has(String(project.id)),
                  state: projectStates.get(String(project.id)),
                  id: String(project.id),
                  name: project.name,
                  active: !props.pageOpen && String(activeProjectId) === String(project.id),
                  onOpen: () => void openSelectedProject(project, "conversation"),
                })),
                onUnpin: (projectId: string) => {
                  const project = railPins.projects.find((p) => String(p.id) === projectId);
                  if (project !== undefined) railPins.onChange(project.id, false);
                },
              },
            }
          : {})}
        railBeside={sidebarRailBeside}
        {...(settingsShortcut === undefined ? {} : { settingsShortcut })}
        {...(whatsNew.card === undefined
          ? {}
          : {
              whatsNew: {
                content: whatsNew.card,
                onDismiss: whatsNew.dismiss,
                onOpenNotes: whatsNew.openNotes,
              },
            })}
        {...(sidebarRail
          ? {
              rail: {
                projects: projects.active.map((project) => ({
                  state: projectStates.get(String(project.id)),
                  id: String(project.id),
                  name: project.name,
                  active: !props.pageOpen && String(activeProjectId) === String(project.id),
                  onOpen: () => void openSelectedProject(project),
                })),
              },
            }
          : {})}
        threadSearch={threadSearch}
        settings={settings}
        backgroundCoveredByWorkspace={shellBackdropCoversSidebar}
        resolvedSidebarBackground={resolvedSidebarBackground}
        backgroundFetcher={sidebarBackgroundFetcher}
        projectSection={
          <>
            {!showLocal ? null : projectStatus === "loading" ? (
              <p className="project-nav__status" role="status">
                Loading Projects…
              </p>
            ) : projectStatus === "disconnected" ? (
              <OctantAlert layout="row" onRetry={() => void retryProjects()} tone="warning">
                {projectErrorMessage}
              </OctantAlert>
            ) : (
              <SidebarRowLayoutContext.Provider value={resolvedProjectsRowLayout}>
                <SidebarRowPropertiesContext.Provider
                  value={settings.sidebarRowProperties.projects}
                >
                  <ProjectSidebarSection
                    projectViewsEnabled
                    onOpenArchive={openArchive}
                    sharedViews={{
                      views: settings.mobileThreadViews,
                      save: (mobileThreadViews) => updateSettings({ mobileThreadViews }),
                    }}
                    coordinatorFilter={{
                      active: props.coordinatorFilter,
                      onChange: actions.setCoordinatorFilter,
                      ...(props.coordinatorVisibility === undefined
                        ? {}
                        : {
                            showProjectConversations:
                              props.coordinatorVisibility.projectConversations,
                            showNamedCoordinators: props.coordinatorVisibility.namedCoordinators,
                          }),
                      ...(actions.setShowProjectConversations === undefined
                        ? {}
                        : {
                            onShowProjectConversationsChange: actions.setShowProjectConversations,
                          }),
                      ...(actions.setShowNamedCoordinators === undefined
                        ? {}
                        : { onShowNamedCoordinatorsChange: actions.setShowNamedCoordinators }),
                      ...(props.showWorkersInSidebar === undefined ||
                      actions.setShowWorkersInSidebar === undefined
                        ? {}
                        : {
                            showWorkersInSidebar: props.showWorkersInSidebar,
                            onShowWorkersInSidebarChange: actions.setShowWorkersInSidebar,
                          }),
                      ...(props.workerListingByProject === undefined
                        ? {}
                        : { workerListingByProject: props.workerListingByProject }),
                      ...(actions.resetCoordinatorFilters === undefined
                        ? {}
                        : { onReset: actions.resetCoordinatorFilters }),
                    }}
                    statusHeadings={settings.sidebarListHeadings === true}
                    groupsBelow={{
                      ids: [
                        ...serverProjects
                          .map((project) => String(project.projectId))
                          .filter((id) => rows.remote.some((thread) => thread.projectId === id)),
                        ...new Set(
                          pairedShown.map((item) => computerGroupId(String(item.ref.hostId))),
                        ),
                      ],
                      content: (
                        <>
                          {serverProjects.length === 0 ? null : (
                            <LazyPartBoundary what="Projects on your servers">
                              <Suspense fallback={null}>
                                <ServerProjectsSidebarGroup
                                  actions={rowActions}
                                  {...(activeProjectId === undefined ? {} : { activeProjectId })}
                                  {...(openThreadKey === undefined
                                    ? {}
                                    : { activeThreadId: openThreadKey })}
                                  {...(openThreadKeys === undefined
                                    ? {}
                                    : { openThreadIds: openThreadKeys })}
                                  onOpenProject={(projectId) => void openDraftInProject(projectId)}
                                  onSelectThread={selectThread}
                                  onRenameThread={renameCheckoutThread}
                                  projects={serverProjects}
                                  threads={rows.remote}
                                />
                              </Suspense>
                            </LazyPartBoundary>
                          )}
                          {pairedComputers}
                        </>
                      ),
                    }}
                    {...(props.ownGroups === undefined ? {} : { ownGroups: props.ownGroups })}
                    archivedThreads={archivedThreads}
                    projectViewsMode="all"
                    projectViewSwitcherPresentation={settings.projectViewSwitcherPresentation}
                    onProjectViewSwitcherPresentationChange={(presentation) =>
                      void updateSettings({
                        projectViewSwitcherPresentation: presentation,
                      })
                    }
                    projectViewEnvironmentOptions={projectViewEnvironmentOptions}
                    activityMode="all"
                    onSearchScopeChange={setSearchScope}
                    {...(sidebarListRequest === undefined
                      ? {}
                      : { listRequest: sidebarListRequest })}
                    railPins={railPins}
                    rowProperties={settings.sidebarRowProperties}
                    onRowPropertiesChange={(sidebarRowProperties) => {
                      void updateSettings({ sidebarRowProperties });
                    }}
                    {...(settings.sidebarRowLayouts === undefined
                      ? {}
                      : { rowLayouts: settings.sidebarRowLayouts })}
                    showThreadProviderIcons={settings.showThreadProviderIcons}
                    onRowLayoutsChange={(sidebarRowLayouts) => {
                      void updateSettings({
                        sidebarRowLayouts,
                        sidebarRowProperties: sidebarRowPropertiesFromLayouts(sidebarRowLayouts),
                        showThreadProviderIcons:
                          sidebarRowLayoutHasField(sidebarRowLayouts.projects, "provider") ||
                          sidebarRowLayoutHasField(sidebarRowLayouts.activity, "provider"),
                      });
                    }}
                    {...(activeProjectId === undefined ? {} : { activeProjectId })}
                    {...(activeMode === THREAD_ROUTE.text &&
                    memoryProjectThreadListRequest !== undefined
                      ? { expandProjectThreadsRequest: memoryProjectThreadListRequest }
                      : {})}
                    {...(openThreadKey === undefined ? {} : { activeThreadId: openThreadKey })}
                    {...(openThreadKeys === undefined || openThreadKeys.length === 0
                      ? {}
                      : { openThreadIds: openThreadKeys })}
                    hiddenProjectWorkers={navigation.hiddenProjectWorkers}
                    {...(navigation.projectCoordinatorProgress === undefined ||
                    props.coordinatorVisibility?.projectConversations === false
                      ? {}
                      : { projectCoordinatorProgress: navigation.projectCoordinatorProgress })}
                    archivedProjects={projects.archived}
                    availabilityByProject={availabilityByProject}
                    contextHealthByProject={contextHealthByProject}
                    onOpenContextHealth={(projectId) => void openProjectContextHealth(projectId)}
                    onAddProject={() => openProjectCreate(THREAD_ROUTE.checkout)}
                    unfiledLabel="No Project"
                    onArchive={(projectId) => void actions.setProjectArchived(projectId, true)}
                    onColorChange={(projectId, color) => {
                      void actions.setProjectColor(projectId, color);
                    }}
                    onMove={(projectId, pinned) => void actions.moveProject(projectId, pinned)}
                    onNewThreadInProject={(projectId) => void openDraftInProject(projectId)}
                    onNewCoordinatorInProject={(projectId) =>
                      void actions.openCoordinatorDraftInProject(projectId)
                    }
                    onReorder={(projectId, pinned, beforeProjectId, afterProjectId) =>
                      void actions.moveProject(projectId, pinned, beforeProjectId, afterProjectId)
                    }
                    onRestore={(projectId) => void actions.setProjectArchived(projectId, false)}
                    onProjectOpen={openSelectedProject}
                    onSelectThread={selectThread}
                    threadActions={rowActions}
                    onRenameThread={renameCheckoutThread}
                    threads={rows.local}
                    projects={projects.active}
                    threadsPending={readyModes.length !== modes.length}
                    threadNotices={<ProjectThreadStatus sources={pendingThreadSources} />}
                  />
                </SidebarRowPropertiesContext.Provider>
              </SidebarRowLayoutContext.Provider>
            )}
            {listShown ? null : pairedComputers}
          </>
        }
      />
    </>
  );
});
