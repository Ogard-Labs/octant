import type { HomeThreadCounts } from "../home/homeCounts";
import { VideoClientContext } from "../video/ThreadVideoClips";
import { ThreadUsageClientProvider } from "../usage/threadUsageClient";
import { afterDraftKept } from "../composer/newThreadDrafts";
import { ArchivedThreadRestoreContext } from "../composer/archivedThreadNotice";
import type { PreparationTarget } from "../projects/WorktreePreparationDialog";
import { HostPullRequestReviewModule } from "../dockModules/HostPullRequestReviewModule";
import { LOCAL_HOST_ID, type HostId } from "@octant/contracts/host";
import type { OctantMode } from "@octant/contracts/modes";
import type { ProjectId } from "@octant/contracts/projects";
import type { ProviderInstanceId, ProviderModelId } from "@octant/contracts/providers";
import type { ThreadHandOffOutcome } from "@octant/contracts/thread-hand-off";
import { decodeCodeThreadId, type CodeThreadId } from "@octant/contracts/code";
import {
  decodeChatThreadId,
  decodeChatTurnId,
  decodeCodeOperationId,
  decodeWorkThreadId,
  decodeWorkTurnId,
} from "@octant/contracts";
import type { ThreadSearchClient } from "@octant/client-runtime/thread-search-client";
import { ThreadFindContext, type ThreadFindHost } from "../transcript/threadFind";
import type {
  buildModelPickerGroups,
  CreateHostViewScope,
  listEligibleImageProfiles,
} from "@octant/domain";
import {
  CoordinatorMenu,
  CoordinatorWorkersToggle,
  WorkerOfStrip,
  type CoordinatorModelRoutingSource,
} from "../code/CoordinatorWorkersPanel";
import {
  modelRolePickerGroups,
  modelRoleProviderOptions,
  nativeHarnessReadinessById,
} from "../harness/modelRoleOptions";
import { threadRowActivity } from "../shell/navigationModel";
import { memo, useMemo, type ReactNode, type RefObject } from "react";
import type { useAgentProfiles } from "../agentProfile/useAgentProfiles";
import { AgentProfileNamesProvider } from "../agentProfile/AgentProfileNames";
import type { ChatController, createChatReadCursorStore } from "../chat/useChatController";
import type { CodeThreadControllerRegistry } from "../code/codeThreadControllers";
import type { CoordinatorWorkerRequestSource } from "../code/CoordinatorWorkerRequests";
import type { CodeThreadProviderChoice } from "../code/codeThreadCreate";
import type { CodeController } from "../code/useCodeController";
import { ComposerContextMeterShortcut } from "../context/composerContextMeterReading";
import {
  ComposerContextMeterProvider,
  type ComposerCompaction,
} from "../context/composerContextMeterScope";
import type { useContextController } from "../context/useContextController";
import type { NewTaskCreateFromSelection } from "../composer/useNewTaskPrompt";
import type { RepositoryIssueRow } from "@octant/client-runtime/github-issues-across-repositories";
import type { useProjectController } from "../projects/useProjectController";
import type { ProviderController } from "../providers/useProviderController";
import { useFirstPartyPluginsEffective } from "../shell/firstPartyPluginsEffective";
import {
  SelectionThreadStarterContext,
  type SelectionThreadRequest,
} from "../transcript/SelectionThread";
import type { OctantHostBridge } from "../shell/hostBridge";
import type { RightUtilityDockSurfaceId } from "../shell/rightUtilityDockModel";
import type { useShellController } from "../shell/useShellController";
import type { useWorkspaceSurfaceDrag } from "../shell/useWorkspaceTabDrag";
import {
  WorkspaceView,
  type RevealedThreadTurn,
  type WorkspaceViewProps,
} from "../shell/WorkspaceView";
import { ThreadStatsDetailDialog, ThreadStatsProvider } from "../threadStats/threadStatsScope";
import type { useThreadTurnMetrics } from "../threadStats/useThreadTurnMetrics";
import { OutputLimitContinueProvider } from "../transcript/outputLimitNote";
import { ToolStepSettingsContext } from "../transcript/toolStepSettings";
import type { useWorkPromotionController } from "../work/useWorkPromotionController";
import type { useWorkThreadNavigation } from "../work/useWorkThreadNavigation";
import type { useZenController } from "../zen/useZenController";
import type { createLaunchedShellClients } from "./createLaunchedShellClients";
import type { ShellActions } from "./shellActions";
import { RoutineOpenContext } from "../transcript/routineOpenContext";
import { knownOpenInApplications, type WorkspaceTab } from "@octant/contracts/shell";
import {
  MenuContent,
  ThreadCoordinatorMenuItems,
  threadCoordinatorMenuOffers,
} from "../projects/ThreadRowMenu";
import { isScratchProject } from "../projects/scratchProject";
import { useHostPlatform } from "../platform";
import { OctantContextMenuGroup, OctantContextMenuItem } from "../ui/base/OctantContextMenu";
import { FolderPlus, Monitor } from "../ui/icons";
import { ThreadRestMenuContext } from "../shell/draftHeaderTools";
import { THREAD_MOVE_ASKED_EVENT } from "../shell/environmentCardHost";
import { codeThreadCoordinatorActions } from "./codeThreadCoordinatorActions";
import { threadRestRowActions, type ThreadRestShellActions } from "./threadRestRowActions";
import { projectRepositoryHost } from "../threadBoard/githubPullRequestUrl";
import type { WorkingNowThread } from "../home/workingNow";
import type { ShellNavigationModel } from "./shellNavigationModel";

type ShellController = ReturnType<typeof useShellController>;
type ProjectController = ReturnType<typeof useProjectController>;

export interface ThreadPaneContainerProps {
  readonly actions: ThreadRestShellActions &
    Pick<
      ShellActions,
      | "restoreArchivedThread"
      | "selectChatThread"
      | "selectWorkThread"
      | "selectCodeThread"
      | "pinCodeThread"
      | "setCodeThreadCoordinator"
      | "editCodeThreadCoordinatorBounds"
      | "setCodeThreadCoordinatorWake"
      | "setCodeThreadMessageWake"
      | "setCodeThreadRestartContinuation"
      | "setCodeThreadAutoSettle"
      | "setWindowNotice"
      | "addDockTab"
      | "activateContentTab"
      | "activatePane"
      | "clearFocus"
      | "closeContentTab"
      | "keepThreadTab"
      | "arrangeSideBySide"
      | "closePane"
      | "closeWorkspaceReaders"
      | "createChat"
      | "commitSplitResize"
      | "createProject"
      | "dismissCrossContextOffer"
      | "ensureDefaultProject"
      | "focusPane"
      | "handleCreateChatProjectThread"
      | "handleCreateWorkThread"
      | "handleDraftCreateCodeThread"
      | "handleDraftCreateThread"
      | "handleSelectCreateHost"
      | "noteCanvasReferences"
      | "noteHandedOffDocument"
      | "onComputerUseSessionChange"
      | "openCanvasInSidebar"
      | "openCanvas"
      | "openChatThread"
      | "openCodeSurface"
      | "openCodeThread"
      | "openCreatedFollowUp"
      | "openCrossContextInNewWindow"
      | "openDraftThread"
      | "openCodeWorkerBeside"
      | "openSelectedProject"
      | "openDraftInProject"
      | "openCoordinatorDraftInProject"
      | "requestMoveToProject"
      | "requestPromoteScratchProject"
      | "openHome"
      | "openSettings"
      | "openSideChat"
      | "openSurface"
      | "openThreadBrowser"
      | "openThreadBrowserPage"
      | "openWorkThread"
      | "previewSplitResize"
      | "addProjectExtraFolder"
      | "removeProjectExtraFolder"
      | "relinkProject"
      | "renameProject"
      | "revealBrowserActivity"
      | "openLinkInApp"
      | "openProjectCreate"
      | "openRoutine"
      | "openReviewForThread"
      | "openCitedFileForThread"
      | "openSubagent"
      | "reviewSubagentChanges"
      | "refuseUnlessCreatableDestination"
      | "resetNewTaskDraft"
      | "selectProjectPullRequestIdentity"
      | "openLinkedProjectPullRequestThread"
      | "openProjectPullRequestChat"
      | "sendPullRequestLineNotes"
      | "setCodeNewThreadWorkspace"
      | "setCodePullRequestsOpen"
      | "setDraftError"
      | "setDraftModelId"
      | "setDraftPendingMessage"
      | "setDraftProjectSelection"
      | "setDraftProviderInstanceId"
      | "setPendingDraftBranch"
      | "cancelCoordinatorDraft"
      | "setCoordinatorDraftChoices"
      | "setPendingDraftPrompt"
      | "setPendingCreateFrom"
      | "setPendingIssue"
      | "setPendingUsageFilter"
      | "setProjectArchived"
      | "setProjectColor"
      | "setProjectProviderPolicy"
      | "setProjectCrossProjectThreadReads"
      | "setProjectNativeProviders"
      | "setProjectPermissionMode"
      | "setProjectAccessLimit"
      | "setProjectAutoReviewer"
      | "setProjectAgentMemoryWrites"
      | "askAgainForProjectGeneration"
      | "setProjectBrandKit"
      | "setProjectDesignSystem"
      | "setProjectGithubProfile"
      | "setProjectLinearTarget"
      | "setProjectDesktopRecipe"
      | "setProjectActions"
      | "setProjectHooks"
      | "setProjectWorkStatusFile"
      | "setProjectOwnToolchain"
      | "setCodeIssueUpdates"
      | "setProjectWorkDeveloperTools"
      | "setUsageOpen"
      | "setWorkComposerSelection"
      | "spendRevealTurn"
      | "splitPane"
      | "touchMemoryRevision"
      | "viewAllChatProjectThreads"
    >;
  readonly activeCodeThreadUsageFallback: Parameters<
    typeof ComposerContextMeterProvider
  >[0]["fallback"];
  readonly activeThreadUsageReporting?: Parameters<
    typeof ComposerContextMeterProvider
  >[0]["usageReporting"];
  /** The account the active thread runs on, whose plan its context popover shows. */
  readonly activeThreadProviderInstanceId?: string;
  readonly activeProject: ProjectController["activeProject"];
  readonly activeMode: OctantMode;
  readonly agentProfiles: ReturnType<typeof useAgentProfiles>;
  readonly allProjects: ProjectController["allProjects"];
  readonly availabilityByProject: ProjectController["availabilityByProject"];
  /** The dock's thread while a pane shows its shared Browser tool, else absent. */
  readonly browserToolThreadId?: string;
  /** The pages of each thread's Browser that the side panel is not showing, for its picture-in-picture cards. */
  readonly threadBrowserPages: NonNullable<WorkspaceViewProps["threadBrowserPages"]>;
  readonly canOpenCrossContextInNewWindow: boolean;
  readonly canvasRevisionsById?: WorkspaceViewProps["canvasRevisionsById"];
  readonly chatController: ChatController;
  readonly chatProviderGroups: ReturnType<typeof buildModelPickerGroups>;
  readonly chatReadCursorStore: ReturnType<typeof createChatReadCursorStore>;
  readonly clients: ReturnType<typeof createLaunchedShellClients>;
  /** Work's Strict default in Settings. */
  readonly workDefaultStrict?: boolean;
  readonly codeController: CodeController;
  readonly codeProviderChoices: ReadonlyArray<CodeThreadProviderChoice>;
  readonly codeProviderGroups: ReturnType<typeof buildModelPickerGroups>;
  readonly codeThreadControllers: CodeThreadControllerRegistry;
  readonly composerCompaction: ComposerCompaction;
  readonly contentTabs: ShellController["contentTabs"];
  readonly contextController: ReturnType<typeof useContextController>;
  readonly contextSubject: Parameters<typeof useContextController>[0]["subject"];
  readonly crossContextOffer: ShellController["crossContextOffer"];
  readonly createHostId: HostId;
  readonly createHostViewScope: CreateHostViewScope;
  /** The paired computer's Code start screen while the picker names one; see WorkspaceView. */
  readonly renderPairedComputerCodeStart?: () => ReactNode | undefined;
  readonly dockOpen: boolean;
  readonly dockSurface?: RightUtilityDockSurfaceId;
  readonly draftCreating: boolean;
  readonly draftError?: string;
  readonly draftPendingMessage?: string;
  readonly draftProjectBinding: RefObject<Promise<void> | undefined>;
  readonly draftProjectSelection: Partial<Readonly<Record<OctantMode, ProjectId>>>;
  readonly draftProviderGroups: ReturnType<typeof buildModelPickerGroups>;
  readonly draftResetRevisions: Readonly<Record<string, number>>;
  readonly pendingSavedDraft?: WorkspaceViewProps["pendingSavedDraft"];
  readonly effectiveDraftModelId?: ProviderModelId;
  readonly effectiveDraftProviderInstanceId?: ProviderInstanceId;
  readonly environmentNames: ReadonlyMap<string, string>;
  readonly githubClient: NonNullable<WorkspaceViewProps["githubClient"]>;
  readonly hidden: boolean;
  /** A page, Settings or Zen covers the panes: nobody is looking at their threads. */
  readonly threadsCovered: boolean;
  /** The Inbox count and the working count the rail shows, for New thread's foot line. */
  readonly threadCounts: HomeThreadCounts;
  /** What the sidebar lists as Finished; New thread's foot line offers the newest. */
  readonly finishedThreads: ReadonlyArray<WorkingNowThread>;
  readonly hostBridge?: OctantHostBridge;
  /** Opens worktree setup for one Code thread's checkout. */
  readonly onOpenWorktrees?: (target: PreparationTarget) => void;
  readonly hosts: NonNullable<WorkspaceViewProps["hosts"]>;
  readonly imageGenerationProfiles?: ReturnType<typeof listEligibleImageProfiles>;
  readonly isNarrow: boolean;
  readonly lastSelectedHealthyHostId?: HostId;
  readonly linearClient: NonNullable<WorkspaceViewProps["linearClient"]>;
  readonly codeNavigationRevision: number;
  readonly workNavigationRevision: number;
  readonly activeModeNavigationRevision: number;
  readonly pendingRequestSettingsKey: string;
  readonly pendingRequestWorkspaceKey: string;
  readonly memoryRevision: number;
  readonly navigation: ShellNavigationModel;
  readonly pendingDraftBranch?: string;
  /** Set by "New task on another branch…": that Project's draft opens with its branch choice shown. */
  readonly draftStartFrom?: { readonly projectId: string } | undefined;
  /** The Project whose draft New coordinator opened. */
  readonly pendingDraftCoordinator?: ProjectId;
  /** The workers' level and bounds the person chose in that draft. */
  readonly pendingDraftCoordinatorChoices: import("../shell/DraftThreadWorkspace").CoordinatorDraftChoices;
  readonly pendingDraftPrompt?: string;
  readonly draftTodoSource?: NonNullable<WorkspaceViewProps["draftTodoSource"]>;
  readonly pendingIssue?: RepositoryIssueRow;
  /** A Linear issue Home handed to New thread; the draft takes it as its Create from once. */
  readonly pendingCreateFrom?: NewTaskCreateFromSelection;
  readonly presentedLayout: NonNullable<ShellController["presentedLayout"]>;
  readonly projectClient: ProjectController["client"];
  readonly providerController: ProviderController;
  readonly revealTurn?: RevealedThreadTurn;
  /** Shows a turn of a thread that is already open, as a search hit does, and opens its Find. */
  readonly onRevealThreadTurn: (turn: RevealedThreadTurn) => void;
  /** Reads the host's index of one thread for Find; absent, Find counts the loaded rows only. */
  readonly threadSearchClient?: ThreadSearchClient;
  readonly serverUrl: string;
  readonly settings: NonNullable<ShellController["settings"]>;
  readonly settingsOpen: boolean;
  readonly tabActivation: ShellController["tabActivation"];
  readonly threadStatsSummary: ReturnType<typeof useThreadTurnMetrics>;
  readonly welcomeGround?: boolean;
  readonly windowCapability: string;
  readonly workCreateThreadAvailable: boolean;
  readonly workNavigation: ReturnType<typeof useWorkThreadNavigation>;
  readonly workPromotionController: ReturnType<typeof useWorkPromotionController>;
  readonly workProviderGroups: ReturnType<typeof buildModelPickerGroups>;
  readonly workspace: NonNullable<ShellController["workspace"]>;
  readonly workspaceVersion: ShellController["workspaceVersion"];
  readonly workspaceDrag: ReturnType<typeof useWorkspaceSurfaceDrag>;
  readonly zen: ReturnType<typeof useZenController>;
}

/**
 * The thread pane: the split tree of panes with their threads, drafts, start
 * screens and Project overviews, under the providers that scope the context
 * meter, thread stats and agent profile names to the active thread.
 *
 * Controller hooks retain their records while their fields are unchanged,
 * and shell actions keep stable identities. Preserve those input identities:
 * the pane can then skip a quiet parent render without ignoring real changes
 * to thread state or permissions.
 */
export const ThreadPaneContainer = memo(function ThreadPaneContainer(
  props: ThreadPaneContainerProps,
) {
  const firstPartyPluginsEffective = useFirstPartyPluginsEffective();
  const {
    actions,
    activeCodeThreadUsageFallback,
    activeMode,
    activeProject,
    activeThreadProviderInstanceId,
    activeThreadUsageReporting,
    agentProfiles,
    allProjects,
    availabilityByProject,
    browserToolThreadId,
    canOpenCrossContextInNewWindow,
    canvasRevisionsById,
    chatController,
    chatProviderGroups,
    chatReadCursorStore,
    workDefaultStrict,
    codeController,
    codeProviderChoices,
    codeProviderGroups,
    codeThreadControllers,
    composerCompaction,
    contentTabs,
    contextController,
    contextSubject,
    crossContextOffer,
    createHostId,
    createHostViewScope,
    renderPairedComputerCodeStart,
    dockOpen,
    dockSurface,
    draftCreating,
    draftError,
    draftPendingMessage,
    draftProjectBinding,
    draftProjectSelection,
    draftProviderGroups,
    draftResetRevisions,
    effectiveDraftModelId,
    effectiveDraftProviderInstanceId,
    environmentNames,
    githubClient,
    hidden,
    hosts,
    imageGenerationProfiles,
    isNarrow,
    lastSelectedHealthyHostId,
    linearClient,
    codeNavigationRevision,
    workNavigationRevision,
    activeModeNavigationRevision,
    pendingRequestSettingsKey,
    pendingRequestWorkspaceKey,
    memoryRevision,
    threadCounts,
    finishedThreads,
    navigation,
    pendingDraftBranch,
    pendingDraftCoordinator,
    pendingDraftCoordinatorChoices,
    pendingDraftPrompt,
    draftTodoSource,
    pendingIssue,
    pendingCreateFrom,
    presentedLayout,
    projectClient,
    providerController,
    revealTurn,
    onRevealThreadTurn,
    threadSearchClient,
    serverUrl,
    settings,
    tabActivation,
    threadBrowserPages,
    threadStatsSummary,
    welcomeGround,
    windowCapability,
    workCreateThreadAvailable,
    workNavigation,
    workPromotionController,
    workProviderGroups,
    workspace,
    workspaceDrag,
    workspaceVersion,
    zen,
  } = props;
  const {
    activateContentTab,
    activatePane,
    clearFocus,
    closeContentTab,
    keepThreadTab,
    arrangeSideBySide,
    closePane,
    closeWorkspaceReaders,
    commitSplitResize,
    createChat,
    createProject,
    dismissCrossContextOffer,
    ensureDefaultProject,
    focusPane,
    handleCreateChatProjectThread,
    handleCreateWorkThread,
    handleDraftCreateCodeThread,
    handleDraftCreateThread,
    handleSelectCreateHost,
    noteCanvasReferences,
    noteHandedOffDocument,
    onComputerUseSessionChange,
    openCanvas,
    openCanvasInSidebar,
    openChatThread,
    openCodeSurface,
    openCodeThread,
    openCreatedFollowUp,
    openCrossContextInNewWindow,
    openDraftInProject,
    openDraftThread,
    openHome,
    openLinkInApp,
    openProjectCreate,
    openRoutine,
    openReviewForThread,
    openCitedFileForThread,
    openSettings,
    openSideChat,
    openSubagent,
    reviewSubagentChanges,
    openSurface,
    openThreadBrowser,
    openThreadBrowserPage,
    openWorkThread,
    previewSplitResize,
    refuseUnlessCreatableDestination,
    addProjectExtraFolder,
    removeProjectExtraFolder,
    relinkProject,
    renameProject,
    resetNewTaskDraft,
    revealBrowserActivity,
    selectProjectPullRequestIdentity,
    openLinkedProjectPullRequestThread,
    openProjectPullRequestChat,
    sendPullRequestLineNotes,
    setCodeNewThreadWorkspace,
    setCodePullRequestsOpen,
    setDraftError,
    setDraftModelId,
    setDraftPendingMessage,
    setDraftProjectSelection,
    setDraftProviderInstanceId,
    setPendingDraftBranch,
    cancelCoordinatorDraft,
    setCoordinatorDraftChoices,
    setPendingDraftPrompt,
    setPendingCreateFrom,
    setPendingIssue,
    setPendingUsageFilter,
    setProjectArchived,
    setProjectColor,
    setProjectProviderPolicy,
    setProjectCrossProjectThreadReads,
    setProjectNativeProviders,
    setProjectPermissionMode,
    setProjectAccessLimit,
    setProjectAutoReviewer,
    setProjectAgentMemoryWrites,
    askAgainForProjectGeneration,
    setProjectBrandKit,
    setProjectDesignSystem,
    setProjectGithubProfile,
    setProjectLinearTarget,
    setProjectDesktopRecipe,
    setProjectActions,
    setProjectHooks,
    setProjectWorkStatusFile,
    setProjectOwnToolchain,
    setCodeIssueUpdates,
    setProjectWorkDeveloperTools,
    setUsageOpen,
    setWorkComposerSelection,
    spendRevealTurn,
    splitPane,
    touchMemoryRevision,
    viewAllChatProjectThreads,
  } = actions;
  // One object while the counts hold, so a quiet parent render leaves the
  // pane's inputs as they were.
  const newThreadFoot = useMemo(() => {
    const [newest] = finishedThreads.toSorted((left, right) =>
      (right.thread.updatedAt ?? "").localeCompare(left.thread.updatedAt ?? ""),
    );
    return {
      needYou: threadCounts.needYou,
      ...(threadCounts.includesNonThreads === true ? { includesNonThreads: true } : {}),
      working: threadCounts.working,
      onOpenHome: openHome,
      ...(newest === undefined
        ? {}
        : {
            finished: {
              title: newest.thread.title,
              onOpen: () => {
                const { threadId } = newest.thread;
                if (newest.mode === "chat") actions.selectChatThread(threadId);
                else if (newest.mode === "work") actions.selectWorkThread(threadId);
                else actions.selectCodeThread(threadId);
              },
            },
          }),
    };
  }, [actions, finishedThreads, threadCounts, openHome]);
  // A Code thread pane's header menu carries the thread's coordinator items,
  // with the sidebar row menu's own handlers (docs/design/workspace.md#coordinators).
  const hostPlatform = useHostPlatform();
  const coordinatorActions = codeThreadCoordinatorActions(actions);
  const openModelRouting = () =>
    void openSettings({ section: "orchestration", setting: "model-roles" });
  // Environment opens on the move itself, not only on the panel that holds it.
  const reviewMove = () => {
    window.dispatchEvent(new Event(THREAD_MOVE_ASKED_EVENT));
    actions.addDockTab("environment");
  };
  // What a coordinator's Model routing dialog shows and saves. Read when the
  // dialog opens, so a closed menu costs the pane nothing. The Project
  // conversation and a designated planner keep no choices of their own, and
  // the host refuses a change there, so theirs only shows what is in force.
  const coordinatorModelRouting = (
    threadId: string,
    projectId: string | undefined,
    keepsNone?: CoordinatorModelRoutingSource["keepsNone"],
  ): CoordinatorModelRoutingSource => ({
    choices:
      keepsNone === undefined
        ? codeController.bootstrap?.threads.find((thread) => String(thread.id) === threadId)
            ?.coordinatorChoices
        : undefined,
    client: props.clients.nativeHarnessClient,
    groups: modelRolePickerGroups(providerController),
    hostId: LOCAL_HOST_ID,
    ...(keepsNone === undefined ? {} : { keepsNone }),
    onEditInSettings: openModelRouting,
    onSave: (choices) =>
      codeController.setThreadCoordinatorChoices(decodeCodeThreadId(threadId), choices),
    projectId: projectId ?? "",
    projectReviewFlowsOff:
      projectId !== undefined &&
      codeController.bootstrap?.settings.reviewFlowsByProject?.[projectId as ProjectId] === "off",
    readiness: nativeHarnessReadinessById(modelRoleProviderOptions(providerController)),
  });
  const threadMenuItems = (surface: WorkspaceTab, active: boolean): ReactNode => {
    if (
      surface.kind !== "work-thread" &&
      surface.kind !== "code-overview" &&
      surface.kind !== "chat-thread"
    )
      return undefined;
    const mode =
      surface.kind === "code-overview" ? "code" : surface.kind === "work-thread" ? "work" : "chat";
    const move =
      active && props.hostBridge && workspace.contextByMode[mode].host === "local" ? (
        <OctantContextMenuGroup>
          <OctantContextMenuItem
            className="thread-row-context-menu__item"
            label="Move to another computer…"
            onClick={reviewMove}
          >
            <MenuContent icon={Monitor}>Move to another computer…</MenuContent>
          </OctantContextMenuItem>
        </OctantContextMenuGroup>
      ) : undefined;
    if (surface.kind === "work-thread") {
      const workThread = workNavigation.bootstrap?.threads.find(
        (candidate) => String(candidate.id) === String(surface.threadId),
      );
      const scratchProject =
        workThread === undefined
          ? undefined
          : allProjects.find(
              (candidate) =>
                String(candidate.id) === String(workThread.projectId) &&
                isScratchProject(candidate),
            );
      if (scratchProject === undefined || workThread === undefined) return move;
      return (
        <OctantContextMenuGroup>
          <OctantContextMenuItem
            className="thread-row-context-menu__item"
            label="Turn into project…"
            onClick={() =>
              actions.requestPromoteScratchProject({
                projectId: scratchProject.id,
                threadTitle: workThread.title,
              })
            }
          >
            <MenuContent icon={FolderPlus}>Turn into project…</MenuContent>
          </OctantContextMenuItem>
        </OctantContextMenuGroup>
      );
    }
    if (surface.kind === "chat-thread") return move;
    const row = navigation.codeProjectThreads.find(
      (thread) => String(thread.threadId) === String(surface.threadId),
    );
    return row === undefined || !threadCoordinatorMenuOffers(row, coordinatorActions) ? (
      move
    ) : (
      <>
        {move}
        <ThreadCoordinatorMenuItems actions={coordinatorActions} thread={row} />
      </>
    );
  };
  // A coordinator's pane header offers its Workers panel; a worker's names its
  // coordinator and the way back. Code reads Code threads; Work reads Work threads.
  const threadHeader = (surface: WorkspaceTab): ReactNode => {
    if (surface.kind === "work-thread") {
      const rows = navigation.workPaneThreads;
      const row = rows.find((thread) => String(thread.threadId) === String(surface.threadId));
      if (row === undefined) return undefined;
      if (row.coordinator === true) {
        const workers = rows.filter((thread) => thread.coordinatorThreadId === row.threadId);
        return (
          <span className="coordinator-header-controls">
            <CoordinatorWorkersToggle
              coordinatorThreadId={row.threadId}
              needsYouCount={
                workers.filter((candidate) => threadRowActivity(candidate) === "attention").length
              }
              workerCount={workers.length}
            />
          </span>
        );
      }
      const coordinator =
        row.coordinatorThreadId === undefined
          ? undefined
          : rows.find((thread) => thread.threadId === row.coordinatorThreadId);
      const workProject = allProjects.find((item) => String(item.id) === row.projectId);
      if (
        row.coordinatorThreadId !== undefined &&
        workProject !== undefined &&
        workNavigation.bootstrap?.projectConversationIds?.some(
          (id) => String(id) === row.coordinatorThreadId,
        )
      ) {
        return (
          <WorkerOfStrip
            backLabel="Back to Project"
            coordinatorTitle={workProject.name}
            onBack={() => void actions.openSelectedProject(workProject, "conversation")}
          />
        );
      }
      if (coordinator === undefined) return undefined;
      return (
        <WorkerOfStrip
          coordinatorTitle={coordinator.title}
          onBack={() =>
            void openWorkThread(
              decodeWorkThreadId(coordinator.threadId),
              coordinator.title,
              undefined,
              coordinator.projectId as ProjectId | undefined,
            )
          }
        />
      );
    }
    if (surface.kind !== "code-overview") return undefined;
    const rows = navigation.codeProjectThreads;
    const row = rows.find((thread) => String(thread.threadId) === String(surface.threadId));
    if (row === undefined) {
      // The Project conversation coordinates without a row in the thread
      // lists. Its menu holds Limits and Done when, and Model routing, which
      // shows the Project's choices it runs on.
      const conversation = codeController.bootstrap?.projectConversationIds?.some(
        (id) => String(id) === String(surface.threadId),
      )
        ? codeController.bootstrap.threads.find(
            (candidate) => String(candidate.id) === String(surface.threadId),
          )
        : undefined;
      if (conversation === undefined) return undefined;
      const project = allProjects.find((item) => String(item.id) === conversation.projectId);
      const workers = rows.filter(
        (thread) => thread.coordinatorThreadId === String(conversation.id),
      );
      return (
        <span className="coordinator-header-controls">
          <CoordinatorWorkersToggle
            coordinatorThreadId={String(conversation.id)}
            needsYouCount={
              workers.filter((candidate) => threadRowActivity(candidate) === "attention").length
            }
            workerCount={workers.length}
          />
          <CoordinatorMenu
            key={String(conversation.id)}
            actions={coordinatorActions}
            allowWatches
            doneWhenCount={conversation.coordinatorDoneWhen?.items.length ?? 0}
            modelRouting={() =>
              coordinatorModelRouting(
                String(conversation.id),
                conversation.projectId,
                "project-conversation",
              )
            }
            routingOnly
            serverUrl={serverUrl}
            thread={{
              threadId: String(conversation.id),
              title: project?.name ?? conversation.title,
              coordinator: true,
            }}
            windowCapability={windowCapability}
          />
        </span>
      );
    }
    if (row.coordinator === true) {
      const workers = rows.filter((thread) => thread.coordinatorThreadId === row.threadId);
      const thread = codeController.bootstrap?.threads.find(
        (candidate) => String(candidate.id) === String(row.threadId),
      );
      return (
        <span className="coordinator-header-controls">
          <CoordinatorWorkersToggle
            coordinatorThreadId={row.threadId}
            needsYouCount={
              workers.filter((candidate) => threadRowActivity(candidate) === "attention").length
            }
            workerCount={workers.length}
          />
          <CoordinatorMenu
            key={row.threadId}
            actions={coordinatorActions}
            {...(thread?.coordinator === true
              ? { doneWhenCount: thread.coordinatorDoneWhen?.items.length ?? 0 }
              : {})}
            modelRouting={() =>
              coordinatorModelRouting(
                row.threadId,
                thread?.projectId ?? row.projectId,
                row.planner === true ? "designated-planner" : undefined,
              )
            }
            serverUrl={serverUrl}
            thread={row}
            windowCapability={windowCapability}
          />
        </span>
      );
    }
    const coordinator =
      row.coordinatorThreadId === undefined
        ? undefined
        : rows.find((thread) => thread.threadId === row.coordinatorThreadId);
    const project = allProjects.find((item) => String(item.id) === row.projectId);
    if (
      row.coordinatorThreadId !== undefined &&
      project !== undefined &&
      codeController.bootstrap?.projectConversationIds?.some(
        (id) => String(id) === row.coordinatorThreadId,
      )
    ) {
      return (
        <WorkerOfStrip
          backLabel="Back to Project"
          coordinatorTitle={project.name}
          onBack={() => void actions.openSelectedProject(project, "conversation")}
        />
      );
    }
    if (coordinator === undefined) return undefined;
    return (
      <WorkerOfStrip
        {...(project !== undefined &&
        codeController.navigation.some(
          (thread) => thread.projectId === project.id && thread.projectConversation === true,
        )
          ? { onOpenProject: () => void actions.openSelectedProject(project, "conversation") }
          : {})}
        coordinatorTitle={coordinator.title}
        onBack={() =>
          void openCodeThread(
            coordinator.threadId as CodeThreadId,
            coordinator.title,
            undefined,
            coordinator.projectId as ProjectId | undefined,
          )
        }
      />
    );
  };
  const {
    agentRunClient,
    appleToolchainClient,
    automationClient,
    browserAutomationClient,
    canvasClient,
    chatClient,
    computerUseClient,
    contextClient,
    desktopPaneClient,
    extensionClient,
    folderBrowseClient,
    followUpSuggestionClient,
    githubCloneClient,
    goalClient,
    goalLoopClient,
    imageGenerationClient,
    videoGenerationClient,
    serviceOfferClient,
    nativeHarnessClient,
    planClient,
    previewClient,
    shipClient,
    sideTaskClient,
    finishedReceiptClient,
    spendCeilingClient,
    pullRequestReviewClient,
    usageDashboardClient,
    workMutationClient,
    workOverviewClient,
    workRequestClient,
    workResearchClient,
    workThreadClient,
    workTurnClient,
  } = props.clients;
  const { liveThreadTitles, needsPersonByThreadId, providerByThreadId, runningThreadIds } =
    navigation;
  // A coordinator's composer reads the same pending-request list as Needs you
  // and answers through the same clients; a remote window has no reader.
  const { codeClient, pendingRequestClient } = props.clients;
  const workerRequestSource = useMemo<CoordinatorWorkerRequestSource | undefined>(
    () =>
      pendingRequestClient === undefined
        ? undefined
        : {
            pendingRequestClient,
            answerClients: { chatClient, codeClient, workRequestClient, workTurnClient },
            feedRevision: codeNavigationRevision,
            modes: ["code"],
            settings: pendingRequestSettingsKey,
            workspace: pendingRequestWorkspaceKey,
          },
    [
      chatClient,
      codeClient,
      codeNavigationRevision,
      pendingRequestClient,
      pendingRequestSettingsKey,
      pendingRequestWorkspaceKey,
      workRequestClient,
      workTurnClient,
    ],
  );
  // A draft only: the quote lands in a clean composer in the same Project and
  // mode, and the person sends it. Nothing here starts a turn.
  const startThreadFromSelection = (request: SelectionThreadRequest) => {
    const project = allProjects.find((candidate) => candidate.id === request.projectId);
    if (project === undefined || project.lifecycle !== "active") return;
    const targetProjectId = isScratchProject(project) ? undefined : request.projectId;
    void afterDraftKept(resetNewTaskDraft(request.mode), () => {
      closeWorkspaceReaders();
      setDraftError(undefined);
      setDraftPendingMessage(undefined);
      setPendingDraftPrompt(request.prompt);
      setDraftProjectSelection((current) => {
        if (targetProjectId === undefined) {
          const { [request.mode]: _drop, ...rest } = current;
          return rest;
        }
        return { ...current, [request.mode]: targetProjectId };
      });
      void openDraftThread(request.mode, targetProjectId);
    });
  };
  // A paired computer's Code surface runs under another host's limits, which this
  // window's Settings do not change, so the link to them is not offered there.
  const pairedComputerCodeStart =
    renderPairedComputerCodeStart === undefined
      ? undefined
      : () => {
          const start = renderPairedComputerCodeStart();
          return start === undefined ? undefined : (
            <ToolStepSettingsContext.Provider value={undefined}>
              {start}
            </ToolStepSettingsContext.Provider>
          );
        };
  const threadPane = (
    <ThreadUsageClientProvider value={usageDashboardClient}>
      <VideoClientContext.Provider value={videoGenerationClient}>
        <RoutineOpenContext.Provider value={openRoutine}>
          <AgentProfileNamesProvider profiles={agentProfiles}>
            <SelectionThreadStarterContext.Provider value={startThreadFromSelection}>
              <ThreadStatsProvider
                subjectKey={contextSubject?.aggregateId}
                summary={threadStatsSummary}
              >
                <OutputLimitContinueProvider
                  mode={
                    activeMode === "chat" || activeMode === "work" || activeMode === "code"
                      ? activeMode
                      : undefined
                  }
                  threadId={contextSubject?.aggregateId}
                >
                  <ComposerContextMeterProvider
                    busy={contextController.status === "updating"}
                    compaction={composerCompaction}
                    onOpenUsage={() => void openSettings({ section: "usage" })}
                    onRebuild={() => void contextController.rebuild()}
                    onSetExcluded={(entryId, excluded) =>
                      void contextController.setExcluded(entryId, excluded)
                    }
                    onSetPinned={(entryId, pinned) =>
                      void contextController.setPinned(entryId, pinned)
                    }
                    status={contextController.status}
                    {...(activeMode !== "code" || activeCodeThreadUsageFallback === undefined
                      ? {}
                      : { fallback: activeCodeThreadUsageFallback })}
                    {...(activeThreadProviderInstanceId === undefined ||
                    // Another computer's account is not one this window reads.
                    workspace.contextByMode[activeMode].host !== "local"
                      ? {}
                      : { providerInstanceId: activeThreadProviderInstanceId })}
                    {...(activeThreadUsageReporting === undefined
                      ? {}
                      : { usageReporting: activeThreadUsageReporting })}
                    {...(contextController.snapshot === undefined
                      ? {}
                      : { snapshot: contextController.snapshot })}
                    {...(contextSubject === undefined
                      ? {}
                      : {
                          subjectKey: `${contextSubject.aggregateType}:${contextSubject.aggregateId}`,
                        })}
                  >
                    <ComposerContextMeterShortcut />
                    <ThreadStatsDetailDialog />
                    <WorkspaceView
                      threadHeader={threadHeader}
                      {...(workDefaultStrict === true ? { workDefaultStrict: true } : {})}
                      octantInstructionsClient={props.clients.octantInstructionsClient}
                      threadMenuItems={threadMenuItems}
                      sandboxRestrictionsClient={props.clients.sandboxRestrictionsClient}
                      {...(contextClient === undefined ? {} : { contextClient })}
                      {...(welcomeGround === undefined ? {} : { welcomeGround })}
                      followUpSuggestions={{
                        client: followUpSuggestionClient,
                        sideTaskClient,
                        finishedReceiptClient,
                        onCreated: openCreatedFollowUp,
                      }}
                      draftResetRevisions={draftResetRevisions}
                      {...(props.pendingSavedDraft === undefined
                        ? {}
                        : { pendingSavedDraft: props.pendingSavedDraft })}
                      draftProjectSelection={draftProjectSelection}
                      onDraftSelectProject={(mode, projectId) => {
                        // Choosing a folder in the composer is the authority
                        // transition, not a renderer preference: the window is
                        // refused every Code command about a Project its
                        // persisted workspace does not name. Re-opening the draft
                        // with the Project records it on the surface the server
                        // reads.
                        const binding = openDraftThread(mode, projectId).then((accepted) => {
                          if (accepted) {
                            if (mode === "code") {
                              // A branch handed in by Start a fix names a
                              // branch of the Project it came from.
                              setPendingDraftBranch(undefined);
                            }
                            setDraftProjectSelection((current) => ({
                              ...current,
                              [mode]: projectId,
                            }));
                          }
                        });
                        draftProjectBinding.current = binding;
                        void binding.catch(() => undefined);
                      }}
                      onDraftSelectUnfiled={(mode) => {
                        // No Project from the question works in every mode that
                        // offers it, as it does in New thread's own list: the
                        // draft keeps its words and names no Project. Only a
                        // Chat draft leaves the window's Project as well.
                        const binding = openDraftThread(
                          mode,
                          undefined,
                          mode === "chat" ? { unfiled: true } : undefined,
                        ).then((accepted) => {
                          if (accepted) {
                            if (mode === "code") {
                              setPendingDraftBranch(undefined);
                            }
                            setDraftProjectSelection(({ [mode]: _drop, ...rest }) => rest);
                          }
                        });
                        draftProjectBinding.current = binding;
                        void binding.catch(() => undefined);
                      }}
                      onOpenNewThread={() => {
                        closeWorkspaceReaders();
                        void openDraftThread("code");
                      }}
                      onOpenCodeWorkerBeside={actions.openCodeWorkerBeside}
                      onOpenProjectDestination={actions.openSelectedProject}
                      onNewThreadInProject={(projectId, options) =>
                        void openDraftInProject(projectId, options)
                      }
                      onNewCoordinatorInProject={(projectId) =>
                        void actions.openCoordinatorDraftInProject(projectId)
                      }
                      onRequestMoveToProject={actions.requestMoveToProject}
                      onRequestPromoteScratchProject={actions.requestPromoteScratchProject}
                      {...(props.draftStartFrom === undefined
                        ? {}
                        : { draftStartFrom: props.draftStartFrom })}
                      appleToolchainClient={appleToolchainClient}
                      agentRunClient={agentRunClient}
                      nativeHarnessClient={nativeHarnessClient}
                      onReviewMove={reviewMove}
                      onOpenSubagent={openSubagent}
                      onReviewSubagentChanges={reviewSubagentChanges}
                      {...(workerRequestSource === undefined ? {} : { workerRequestSource })}
                      onOpenAgents={openSubagent}
                      chatClient={chatClient}
                      chatController={chatController}
                      chatReadCursorStore={chatReadCursorStore}
                      {...(revealTurn === undefined ? {} : { revealTurn })}
                      onTurnRevealed={spendRevealTurn}
                      {...(zen.enabled
                        ? {
                            onPinTerminal: (request: Parameters<typeof zen.pinTerminal>[0]) =>
                              void zen.pinTerminal(request),
                            onPinCanvasInFocusZone: (
                              request: Parameters<typeof zen.pinCanvas>[0],
                            ) => void zen.pinCanvas(request),
                            onDockResearch: (request: {
                              readonly threadId: string;
                              readonly mode: "work" | "code";
                            }) =>
                              void zen.dockResearch({
                                thread: {
                                  threadId:
                                    request.mode === "code"
                                      ? decodeCodeThreadId(request.threadId)
                                      : decodeWorkThreadId(request.threadId),
                                  mode: request.mode,
                                },
                              }),
                          }
                        : {})}
                      onStartPlanTask={(request) => {
                        void afterDraftKept(resetNewTaskDraft(request.mode), () => {
                          closeWorkspaceReaders();
                          setDraftError(undefined);
                          setDraftPendingMessage(undefined);
                          setPendingDraftPrompt(request.prompt);
                          setDraftProjectSelection((current) => ({
                            ...current,
                            [request.mode]: request.projectId,
                          }));
                          void openDraftThread(request.mode, request.projectId);
                        });
                      }}
                      {...(pendingDraftPrompt === undefined
                        ? {}
                        : { draftPendingPrompt: pendingDraftPrompt })}
                      onDraftPendingPromptConsumed={() => setPendingDraftPrompt(undefined)}
                      {...(draftTodoSource === undefined ? {} : { draftTodoSource })}
                      codeController={codeController}
                      codeControllers={codeThreadControllers}
                      extensionClient={extensionClient}
                      automationClient={automationClient}
                      onOpenRoutine={openRoutine}
                      {...(props.onOpenWorktrees === undefined
                        ? {}
                        : { onOpenWorktrees: props.onOpenWorktrees })}
                      workPromotionController={workPromotionController}
                      codeProviderChoices={codeProviderChoices}
                      openInApplications={knownOpenInApplications(settings.openInApplications)}
                      hosts={hosts}
                      selectedCreateHostId={createHostId}
                      createHostViewScope={createHostViewScope}
                      {...(pairedComputerCodeStart === undefined
                        ? {}
                        : { renderPairedComputerCodeStart: pairedComputerCodeStart })}
                      {...(lastSelectedHealthyHostId === undefined
                        ? {}
                        : { lastSelectedHealthyHostId })}
                      onSelectCreateHost={handleSelectCreateHost}
                      {...(workspace.focusedPaneId === undefined
                        ? {}
                        : { focusedPaneId: workspace.focusedPaneId })}
                      drag={workspaceDrag}
                      layout={presentedLayout}
                      memoryRevision={memoryRevision}
                      onMemoryChanged={touchMemoryRevision}
                      availabilityByProject={availabilityByProject}
                      {...(props.hostBridge === undefined ? {} : { hostBridge: props.hostBridge })}
                      folderBrowseClient={folderBrowseClient}
                      githubClient={githubClient}
                      githubCloneClient={githubCloneClient}
                      hostId={createHostId}
                      hidden={hidden}
                      threadsCovered={props.threadsCovered}
                      onActivatePane={(paneId) => void activatePane(paneId)}
                      tabActivation={tabActivation}
                      onClearFocus={() => void clearFocus()}
                      contentTabs={contentTabs}
                      onActivateContentTab={(paneId, tabId) =>
                        void activateContentTab(paneId, tabId)
                      }
                      onCloseContentTab={(paneId, tabId) => void closeContentTab(paneId, tabId)}
                      onKeepContentTab={keepThreadTab}
                      onArrangeSideBySide={(paneId, surfaces) =>
                        void arrangeSideBySide(paneId, surfaces)
                      }
                      onClosePane={closePane}
                      onCommitResize={commitSplitResize}
                      onCreateChat={createChat}
                      onCreateChatProjectThread={handleCreateChatProjectThread}
                      onOpenChatThread={(threadId, title, projectId) => {
                        // A thread this window's sidebar controller has never seen
                        // (a branch minted from a tab's own controller) must reach
                        // navigation the same way a draft-created thread does:
                        // through an authoritative bootstrap reload.
                        if (
                          !chatController.navigation.some(
                            (item) => item.threadId === String(threadId),
                          )
                        ) {
                          void chatController.refreshNavigation();
                        }
                        void openChatThread(threadId, title, projectId);
                      }}
                      onViewAllChatProjectThreads={viewAllChatProjectThreads}
                      onOpenSideChat={(sidecar) => void openSideChat(sidecar)}
                      {...(activeMode === "chat" && draftCreating
                        ? { chatWelcomeCreating: true }
                        : {})}
                      {...(activeMode === "chat" && draftError !== undefined
                        ? { chatWelcomeError: draftError }
                        : {})}
                      workCreateThreadAvailable={workCreateThreadAvailable}
                      workMutationClient={workMutationClient}
                      workThreadClient={workThreadClient}
                      workThreads={workNavigation.bootstrap?.threads ?? []}
                      {...(workNavigation.bootstrap?.projectConversationIds === undefined
                        ? {}
                        : {
                            workProjectConversationIds:
                              workNavigation.bootstrap.projectConversationIds,
                          })}
                      workNavigationRows={navigation.workPaneThreads}
                      onRefreshWorkThreads={() => void workNavigation.refresh()}
                      onWorkThreadUpdated={workNavigation.applyThread}
                      workTurnClient={workTurnClient}
                      workChangeRevision={workNavigationRevision}
                      sideTaskNavigationRevision={activeModeNavigationRevision}
                      workRequestClient={workRequestClient}
                      workOverviewClient={workOverviewClient}
                      workResearchClient={workResearchClient}
                      goalClient={goalClient}
                      goalLoopClient={goalLoopClient}
                      planClient={planClient}
                      {...(shipClient === undefined ? {} : { shipClient })}
                      onOpenCodeFile={({ threadId, relativePath }) => {
                        void openCodeSurface({
                          kind: "code-file",
                          threadId,
                          title: relativePath,
                          relativePath,
                        });
                      }}
                      usageDashboardClient={usageDashboardClient}
                      spendCeilingClient={spendCeilingClient}
                      pullRequestReviewClient={pullRequestReviewClient}
                      {...(settings.spendCeilingShown ? { spendCeilingShown: true } : {})}
                      onOpenUsageDashboard={(filter) => {
                        setPendingUsageFilter(filter);
                        setUsageOpen(true);
                      }}
                      browserAutomationClient={browserAutomationClient}
                      {...(desktopPaneClient === undefined ? {} : { desktopPaneClient })}
                      computerUseClient={computerUseClient}
                      onComputerUseSessionChange={onComputerUseSessionChange}
                      isNarrow={isNarrow}
                      onFocus={(paneId) => void focusPane(paneId)}
                      onCreateWorkThread={(projectId, draft, images, modelOptionValues) =>
                        handleCreateWorkThread(
                          projectId,
                          draft,
                          images,
                          undefined,
                          modelOptionValues,
                        )
                      }
                      onOpenWorkThread={(threadId, projectId, title) => {
                        const thread = workNavigation.navigation.find(
                          (candidate) => candidate.threadId === String(threadId),
                        );
                        void openWorkThread(
                          threadId,
                          title ?? thread?.title ?? "Thread",
                          undefined,
                          projectId,
                        );
                      }}
                      onArchiveProject={(projectId) => void setProjectArchived(projectId, true)}
                      onPinCodeThread={actions.pinCodeThread}
                      onOpenCodeThread={(threadId, title, projectId) =>
                        void openCodeThread(threadId, title, undefined, projectId)
                      }
                      onOpenReview={(threadId, request) =>
                        openReviewForThread(String(threadId), request)
                      }
                      onOpenCitedFile={(threadId, file, mode) =>
                        openCitedFileForThread(String(threadId), file, mode)
                      }
                      onSelectPullRequest={selectProjectPullRequestIdentity}
                      onOpenThreadPullRequestTab={(threadId, pullRequest, title) =>
                        void openCodeSurface({ kind: "code-pr", threadId, title, pullRequest })
                      }
                      renderThreadPullRequest={({ pullRequest, onUnlink }) => (
                        <HostPullRequestReviewModule
                          codeClient={codeClient}
                          layout="page"
                          onOpenChat={openProjectPullRequestChat}
                          onOpenLinkedThread={(thread) =>
                            openLinkedProjectPullRequestThread(thread, pullRequest.projectId)
                          }
                          onSendLineNotes={sendPullRequestLineNotes}
                          {...(onUnlink === undefined ? {} : { onUnlinkFromThread: onUnlink })}
                          pullRequestReviewClient={pullRequestReviewClient}
                          query={pullRequest}
                          repositoryHost={projectRepositoryHost(allProjects, pullRequest.projectId)}
                        />
                      )}
                      onOpenPullRequests={() => setCodePullRequestsOpen(true)}
                      onOpenCodeSurface={(kind, threadId, title, terminalId, program) =>
                        void openCodeSurface(
                          kind === "code-terminal"
                            ? {
                                kind,
                                threadId,
                                title,
                                ...(terminalId === undefined ? {} : { terminalId }),
                                ...(program === undefined ? {} : { program }),
                              }
                            : { kind, threadId, title },
                        )
                      }
                      onPreviewResize={previewSplitResize}
                      onAddProjectExtraFolder={addProjectExtraFolder}
                      onRemoveProjectExtraFolder={removeProjectExtraFolder}
                      onRelinkProject={relinkProject}
                      onRenameProject={renameProject}
                      onProjectColorChange={setProjectColor}
                      onProviderPolicyChange={setProjectProviderPolicy}
                      onCrossProjectThreadReadsChange={setProjectCrossProjectThreadReads}
                      onNativeProvidersChange={setProjectNativeProviders}
                      onProjectPermissionModeChange={setProjectPermissionMode}
                      onProjectAccessLimitChange={setProjectAccessLimit}
                      onProjectAutoReviewerChange={setProjectAutoReviewer}
                      onAgentMemoryWritesChange={setProjectAgentMemoryWrites}
                      onGenerationAskAgain={askAgainForProjectGeneration}
                      onBrandKitChange={setProjectBrandKit}
                      onDesignSystemChange={setProjectDesignSystem}
                      onGithubProfileChange={setProjectGithubProfile}
                      onLinearTargetChange={setProjectLinearTarget}
                      onDesktopRecipeChange={setProjectDesktopRecipe}
                      onActionsChange={setProjectActions}
                      onHooksChange={setProjectHooks}
                      onWorkStatusFileChange={(projectId, enabled) =>
                        setProjectWorkStatusFile(projectId, enabled ? "enabled" : "disabled")
                      }
                      onOwnToolchainChange={(projectId, enabled) =>
                        setProjectOwnToolchain(projectId, enabled ? "enabled" : "disabled")
                      }
                      onCodeIssueUpdatesChange={setCodeIssueUpdates}
                      onWorkDeveloperToolsChange={setProjectWorkDeveloperTools}
                      onSplitPane={(paneId, orientation, placement) =>
                        void splitPane(paneId, orientation, placement)
                      }
                      projects={allProjects}
                      providerController={providerController}
                      workspace={workspace}
                      {...(workspaceVersion === undefined
                        ? {}
                        : { workspaceVersion: workspaceVersion })}
                      mode={workspace.activeMode}
                      {...(crossContextOffer === undefined
                        ? {}
                        : {
                            crossContextOffer: {
                              message: crossContextOffer.message,
                              canOpenInNewWindow:
                                crossContextOffer.newWindowProjectId !== undefined &&
                                canOpenCrossContextInNewWindow,
                            },
                          })}
                      onOpenSurface={(surface, paneId, browserContextId) =>
                        openSurface(surface, paneId, browserContextId)
                      }
                      onRevealBrowserActivity={(input) => revealBrowserActivity(input)}
                      onOpenThreadBrowser={(input) => openThreadBrowser(input)}
                      onOpenThreadBrowserPage={(input) => openThreadBrowserPage(input)}
                      {...(browserToolThreadId === undefined ? {} : { browserToolThreadId })}
                      threadBrowserPages={threadBrowserPages}
                      {...(browserAutomationClient === undefined
                        ? {}
                        : { onOpenLink: (request) => void openLinkInApp(request) })}
                      environmentDockOpen={dockOpen && dockSurface === "environment"}
                      onDismissCrossContextOffer={dismissCrossContextOffer}
                      onOpenCrossContextInNewWindow={() => void openCrossContextInNewWindow()}
                      projectClient={projectClient}
                      projectServerUrl={serverUrl}
                      projectWindowCapability={windowCapability}
                      previewClient={previewClient}
                      canvasClient={canvasClient}
                      imageGenerationClient={imageGenerationClient}
                      serviceOfferClient={serviceOfferClient}
                      {...(imageGenerationProfiles === undefined
                        ? {}
                        : { imageGenerationProfiles })}
                      onOpenCanvasInSidebar={openCanvasInSidebar}
                      onOpenCanvasReference={(card) =>
                        void openCanvas({
                          mode: card.scope.mode,
                          title: card.title,
                          canvasId: card.canvasId,
                          // Null for a Canvas owned by a Chat thread outside a Project.
                          projectId: card.scope.workspace.projectId,
                        })
                      }
                      onCanvasReferencesObserved={noteCanvasReferences}
                      onThreadHandedOff={(
                        threadId: string,
                        outcome: ThreadHandOffOutcome,
                        mode: OctantMode = "chat",
                      ) => {
                        if (outcome.kind === "handed-off") {
                          noteHandedOffDocument(mode, threadId, outcome.canvasId);
                        }
                      }}
                      onOpenCanvas={(entry) =>
                        void openCanvas({
                          mode: entry.mode,
                          title: entry.title,
                          canvasId: entry.canvasId,
                          projectId: entry.projectId,
                        })
                      }
                      draftProviderGroups={draftProviderGroups}
                      chatProviderGroups={chatProviderGroups}
                      codeProviderGroups={codeProviderGroups}
                      workProviderGroups={workProviderGroups}
                      liveThreadTitles={liveThreadTitles}
                      providerByThreadId={providerByThreadId}
                      runningThreadIds={runningThreadIds}
                      {...(canvasRevisionsById === undefined ? {} : { canvasRevisionsById })}
                      waitingThreadAsks={needsPersonByThreadId}
                      showProviderIcons={settings.showThreadProviderIcons}
                      environmentNames={environmentNames}
                      {...(activeProject === undefined || isScratchProject(activeProject)
                        ? {}
                        : { draftProjectName: activeProject.name })}
                      {...(pendingDraftBranch === undefined
                        ? {}
                        : { draftBranchName: pendingDraftBranch })}
                      {...(pendingDraftCoordinator === undefined
                        ? {}
                        : {
                            draftCoordinator: {
                              projectId: pendingDraftCoordinator,
                              onCancel: cancelCoordinatorDraft,
                              choices: pendingDraftCoordinatorChoices,
                              onChoicesChange: setCoordinatorDraftChoices,
                              modelRouting: {
                                client: nativeHarnessClient,
                                settingsOpen: props.settingsOpen,
                                onOpenSettings: openModelRouting,
                                onOpenProject: (project) =>
                                  void actions.openSelectedProject(project, "overview"),
                              },
                            },
                          })}
                      {...(effectiveDraftProviderInstanceId === undefined
                        ? {}
                        : { draftSelectedProviderInstanceId: effectiveDraftProviderInstanceId })}
                      {...(effectiveDraftModelId === undefined
                        ? {}
                        : { draftSelectedModelId: effectiveDraftModelId })}
                      {...(activeMode === "code"
                        ? { draftCodeSettings: codeController.bootstrap?.settings ?? null }
                        : {})}
                      onDraftSelectProvider={(selection) => {
                        setDraftProviderInstanceId(selection.providerInstanceId);
                        setDraftModelId(selection.modelId);
                        if (activeMode === "work") {
                          setWorkComposerSelection({
                            providerInstanceId: selection.providerInstanceId,
                            modelId: selection.modelId,
                          });
                        }
                      }}
                      onDraftCreateThread={handleDraftCreateThread}
                      githubPluginEnabled={
                        firstPartyPluginsEffective.get("github-integration") === true
                      }
                      linearClient={linearClient}
                      newThreadFoot={newThreadFoot}
                      codeHome={{
                        ...(pendingIssue === undefined ? {} : { pendingIssue }),
                        onPendingIssueConsumed: () => setPendingIssue(undefined),
                        ...(pendingCreateFrom === undefined ? {} : { pendingCreateFrom }),
                        onPendingCreateFromConsumed: () => setPendingCreateFrom(undefined),
                      }}
                      linearPluginEnabled={
                        firstPartyPluginsEffective.get("linear-integration") === true
                      }
                      onDraftCreateCodeThread={handleDraftCreateCodeThread}
                      onChangeCodeNewThreadWorkspace={setCodeNewThreadWorkspace}
                      draftCodeExecute={codeController.execute}
                      onCreateProject={(mode, name, receiptId, initializeGit) => {
                        const destinationHostId = refuseUnlessCreatableDestination({
                          action: "create-project",
                          requiredCapability: mode,
                          onlyThisHost: true,
                          onRefuse: (reason) => setDraftError(reason),
                        });
                        if (destinationHostId === undefined) {
                          return Promise.resolve(undefined);
                        }
                        return createProject(
                          mode,
                          name,
                          receiptId,
                          destinationHostId,
                          initializeGit,
                        );
                      }}
                      {...(settings.defaultFolder === undefined
                        ? {}
                        : { defaultFolder: settings.defaultFolder })}
                      workScratchFolders={
                        hostPlatform !== "win32" && String(createHostId) === String(LOCAL_HOST_ID)
                      }
                      codeScratchFolders={
                        hostPlatform !== "win32" &&
                        String(createHostId) === String(LOCAL_HOST_ID) &&
                        codeController.bootstrap !== undefined &&
                        !codeController.bootstrap.settings.requireGitRepository
                      }
                      codeDefaultFolderThreads={
                        codeController.bootstrap?.settings.requireGitRepository !== true
                      }
                      onEnsureDefaultProject={(mode) => {
                        const destinationHostId = refuseUnlessCreatableDestination({
                          action: "create-project",
                          requiredCapability: mode,
                          onlyThisHost: true,
                          onRefuse: (reason) => setDraftError(reason),
                        });
                        if (destinationHostId === undefined) {
                          return Promise.resolve(undefined);
                        }
                        return ensureDefaultProject(mode, destinationHostId);
                      }}
                      {...(draftCreating ? { onDraftCreating: true } : {})}
                      {...(draftError === undefined ? {} : { onDraftError: draftError })}
                      {...(draftPendingMessage === undefined
                        ? {}
                        : { onDraftPendingMessage: draftPendingMessage })}
                      onAttachFolder={() => openProjectCreate()}
                      onOpenCodeSettings={() =>
                        void openSettings({
                          section: "code",
                          setting: "code-require-git",
                        })
                      }
                      onOpenProviderSettings={() => void openSettings({ section: "providers" })}
                      onOpenReviewerSettings={() =>
                        void openSettings({ section: "code", setting: "code-auto-reviewer" })
                      }
                      onOpenSandboxRestrictionsSettings={(sandboxScope) =>
                        void openSettings({
                          section: "permissions",
                          setting: "sandbox-restrictions",
                          sandboxScope,
                        })
                      }
                      onOpenProtectedFilesSettings={() =>
                        void openSettings({ section: "permissions", setting: "protected-files" })
                      }
                      onOpenImageSettings={() =>
                        void openSettings({ section: "voice", setting: "custom-image-sources" })
                      }
                      onOpenSettings={() => void openSettings()}
                      onOpenOrchestrationSettings={openModelRouting}
                    />
                  </ComposerContextMeterProvider>
                </OutputLimitContinueProvider>
              </ThreadStatsProvider>
            </SelectionThreadStarterContext.Provider>
          </AgentProfileNamesProvider>
        </RoutineOpenContext.Provider>
      </VideoClientContext.Provider>
    </ThreadUsageClientProvider>
  );
  // Find asks the host's index for the turns of the open thread that hold the
  // words, which a long thread's loaded rows cannot show. A host that refuses
  // the read answers nothing, and Find keeps to the rows it holds.
  const threadFindHost = useMemo<ThreadFindHost | undefined>(() => {
    const findInThread = threadSearchClient?.findInThread?.bind(threadSearchClient);
    if (findInThread === undefined) return undefined;
    return {
      turnsMatching: async (mode, threadId, query, signal) => {
        const read = await findInThread({ mode, threadId }, query, { signal });
        if (read.status !== "ready") return undefined;
        const turns = new Set<string>();
        const visuals = new Set<string>();
        // The host lists a thread-scoped read's hits oldest turn first, as Find steps.
        for (const hit of read.find.hits) {
          const turn = hit.mode === "code" ? hit.operationId : hit.turnId;
          if (turn === undefined) continue;
          turns.add(turn);
          if (hit.canvasId !== undefined) visuals.add(hit.canvasId);
        }
        return { turns: [...turns], visuals };
      },
      reveal: (mode, threadId, turnId, query) => {
        if (mode === "chat") {
          onRevealThreadTurn({
            mode,
            threadId: decodeChatThreadId(threadId),
            turnId: decodeChatTurnId(turnId),
            findText: query,
          });
        } else if (mode === "work") {
          onRevealThreadTurn({
            mode,
            threadId: decodeWorkThreadId(threadId),
            turnId: decodeWorkTurnId(turnId),
            findText: query,
          });
        } else {
          onRevealThreadTurn({
            mode,
            threadId: decodeCodeThreadId(threadId),
            operationId: decodeCodeOperationId(turnId),
            findText: query,
          });
        }
      },
    };
  }, [onRevealThreadTurn, threadSearchClient]);
  // The thread's own menu offers what its sidebar row does. The rows change
  // with the navigation, so its words (Pin or Unpin) follow it.
  const threadRest = useMemo(
    () => ({ actions: threadRestRowActions(actions), row: actions.threadRestRow }),
    [actions, navigation],
  );
  // A turn that kept only its earliest steps links to the setting that keeps
  // more. This container serves this window's own host, which it may change.
  return (
    <ToolStepSettingsContext.Provider
      value={() => void openSettings({ section: "limits", setting: "tool-steps-per-turn" })}
    >
      <ThreadFindContext value={threadFindHost}>
        {/* An archived thread's notice restores it on this host, with Undo. */}
        <ArchivedThreadRestoreContext value={actions.restoreArchivedThread}>
          <ThreadRestMenuContext value={threadRest}>{threadPane}</ThreadRestMenuContext>
        </ArchivedThreadRestoreContext>
      </ThreadFindContext>
    </ToolStepSettingsContext.Provider>
  );
});
