import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { decodeThreadId } from "@octant/contracts/thread-id";
import { VideoClientContext } from "../video/ThreadVideoClips";
import { ThreadUsageClientProvider } from "../usage/threadUsageClient";
import { afterDraftKept } from "../composer/newThreadDrafts";
import { ArchivedThreadRestoreContext } from "../composer/archivedThreadNotice";
import type { PreparationTarget } from "../projects/WorktreePreparationDialog";
import { HostPullRequestReviewModule } from "../dockModules/HostPullRequestReviewModule";
import { LOCAL_HOST_ID, type HostId } from "@octant/contracts/host";
import type { FolderBoundRoute, ThreadRoute } from "@octant/contracts/thread-route";
import type { ProjectId } from "@octant/contracts/projects";
import type { ProviderInstanceId, ProviderModelId } from "@octant/contracts/providers";
import type { ThreadHandOffOutcome } from "@octant/contracts/thread-hand-off";
import {
  decodeFolderlessTurnId,
  decodeCodeOperationId,
  decodeFolderTurnId,
  type NavigatorSavedTarget,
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
} from "../checkout/CoordinatorWorkersPanel";
import {
  modelRolePickerGroups,
  modelRoleProviderOptions,
  nativeHarnessReadinessById,
} from "../harness/modelRoleOptions";
import { threadRowActivity } from "../shell/navigationModel";
import { memo, useMemo, useRef, type ReactNode } from "react";
import type { useAgentProfiles } from "../agentProfile/useAgentProfiles";
import { AgentProfileNamesProvider } from "../agentProfile/AgentProfileNames";
import type {
  FolderlessThreadController,
  createFolderlessThreadReadCursorStore,
} from "../folderless/useFolderlessThreadController";
import type { CheckoutThreadControllerRegistry } from "../checkout/checkoutThreadControllers";
import type { CoordinatorWorkerRequestSource } from "../checkout/CoordinatorWorkerRequests";
import type { CheckoutProviderChoice } from "../checkout/checkoutThreadCreate";
import type { CheckoutThreadController } from "../checkout/useCheckoutThreadController";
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
  type RequestedThreadAsk,
  type RevealedThreadTurn,
  type WorkspaceViewProps,
} from "../shell/WorkspaceView";
import { ThreadStatsDetailDialog, ThreadStatsProvider } from "../threadStats/threadStatsScope";
import type { useThreadTurnMetrics } from "../threadStats/useThreadTurnMetrics";
import { OutputLimitContinueProvider } from "../transcript/outputLimitNote";
import { ToolStepSettingsContext } from "../transcript/toolStepSettings";
import type { useWorkPromotionController } from "../folder/useWorkPromotionController";
import type { useFolderThreadNavigation } from "../folder/useFolderThreadNavigation";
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
import { OctantButton } from "../ui/base/OctantButton";
import { Bookmark, FolderPlus, Monitor } from "../ui/icons";
import {
  buildNavigatorSavedTarget,
  useNavigatorSavedFollowingContext,
} from "../navigator/useNavigatorSavedFollowing";
import { ThreadRestMenuContext } from "../shell/draftHeaderTools";
import { THREAD_MOVE_ASKED_EVENT } from "../shell/environmentCardHost";
import { checkoutThreadCoordinatorActions } from "./checkoutThreadCoordinatorActions";
import { threadRestRowActions, type ThreadRestShellActions } from "./threadRestRowActions";
import { projectRepositoryHost } from "../threadBoard/githubPullRequestUrl";
import type { ShellNavigationModel } from "./shellNavigationModel";

type ShellController = ReturnType<typeof useShellController>;
type ProjectController = ReturnType<typeof useProjectController>;

export interface ThreadPaneContainerProps {
  readonly actions: ThreadRestShellActions &
    Pick<
      ShellActions,
      | "restoreArchivedThread"
      | "selectThread"
      | "pinCheckoutThread"
      | "setCheckoutThreadCoordinator"
      | "editCheckoutThreadCoordinatorBounds"
      | "setCheckoutThreadCoordinatorWake"
      | "setCheckoutThreadMessageWake"
      | "setCheckoutThreadRestartContinuation"
      | "setCheckoutThreadAutoSettle"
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
      | "createFolderlessThread"
      | "commitSplitResize"
      | "createProject"
      | "dismissCrossContextOffer"
      | "ensureDefaultProject"
      | "focusPane"
      | "handleCreateMemoryProjectThread"
      | "handleCreateFolderThread"
      | "handleDraftCreateCheckoutThread"
      | "handleDraftCreateThread"
      | "handleSelectCreateHost"
      | "noteCanvasReferences"
      | "noteHandedOffDocument"
      | "onComputerUseSessionChange"
      | "openCanvasInSidebar"
      | "openCanvas"
      | "openThread"
      | "openCodeSurface"
      | "openCreatedFollowUp"
      | "openCrossContextInNewWindow"
      | "openDraftThread"
      | "openCodeWorkerBeside"
      | "openSelectedProject"
      | "openDraftInProject"
      | "requestMoveToProject"
      | "requestPromoteScratchProject"
      | "openSettings"
      | "openSideChat"
      | "openSurface"
      | "openThreadBrowser"
      | "openThreadBrowserPage"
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
      | "openProjectPullRequestThread"
      | "sendPullRequestLineNotes"
      | "setNewThreadWorkspace"
      | "setCodePullRequestsOpen"
      | "setDraftError"
      | "setDraftModelId"
      | "setDraftPendingMessage"
      | "setDraftProjectSelection"
      | "setDraftProviderInstanceId"
      | "setPendingDraftBranch"
      | "coordinateDraft"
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
      | "setFolderComposerSelection"
      | "spendRevealTurn"
      | "splitPane"
      | "touchMemoryRevision"
      | "viewAllMemoryProjectThreads"
    >;
  readonly activeCheckoutThreadUsageFallback: Parameters<
    typeof ComposerContextMeterProvider
  >[0]["fallback"];
  readonly activeThreadUsageReporting?: Parameters<
    typeof ComposerContextMeterProvider
  >[0]["usageReporting"];
  /** The account the active thread runs on, whose plan its context popover shows. */
  readonly activeThreadProviderInstanceId?: string;
  readonly activeProject: ProjectController["activeProject"];
  readonly activeMode: ThreadRoute;
  readonly agentProfiles: ReturnType<typeof useAgentProfiles>;
  readonly allProjects: ProjectController["allProjects"];
  readonly availabilityByProject: ProjectController["availabilityByProject"];
  /** The dock's thread while a pane shows its shared Browser tool, else absent. */
  readonly browserToolThreadId?: string;
  /** The pages of each thread's Browser that the side panel is not showing, for its picture-in-picture cards. */
  readonly threadBrowserPages: NonNullable<WorkspaceViewProps["threadBrowserPages"]>;
  readonly canOpenCrossContextInNewWindow: boolean;
  readonly canvasRevisionsById?: WorkspaceViewProps["canvasRevisionsById"];
  readonly folderlessThreadController: FolderlessThreadController;
  readonly folderlessProviderGroups: ReturnType<typeof buildModelPickerGroups>;
  readonly folderlessThreadReadCursorStore: ReturnType<
    typeof createFolderlessThreadReadCursorStore
  >;
  readonly clients: ReturnType<typeof createLaunchedShellClients>;
  /** Work's Strict default in Settings. */
  readonly folderDefaultStrict?: boolean;
  readonly checkoutThreadController: CheckoutThreadController;
  readonly codeProviderChoices: ReadonlyArray<CheckoutProviderChoice>;
  readonly checkoutProviderGroups: ReturnType<typeof buildModelPickerGroups>;
  readonly checkoutThreadControllers: CheckoutThreadControllerRegistry;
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
  readonly bindDraftProject: (
    mode: ThreadRoute,
    bind: () => Promise<boolean>,
    onAccepted: () => void,
  ) => Promise<void>;
  readonly draftProjectSelection: Partial<Readonly<Record<ThreadRoute, ProjectId>>>;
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
  readonly hostBridge?: OctantHostBridge;
  /** Opens worktree setup for one checkout thread's checkout. */
  readonly onOpenWorktrees?: (target: PreparationTarget) => void;
  readonly hosts: NonNullable<WorkspaceViewProps["hosts"]>;
  readonly imageGenerationProfiles?: ReturnType<typeof listEligibleImageProfiles>;
  readonly isNarrow: boolean;
  readonly lastSelectedHealthyHostId?: HostId;
  readonly linearClient: NonNullable<WorkspaceViewProps["linearClient"]>;
  readonly checkoutThreadNavigationRevision: number;
  readonly folderThreadNavigationRevision: number;
  readonly activeModeNavigationRevision: number;
  readonly pendingRequestSettingsKey: string;
  readonly pendingRequestWorkspaceKey: string;
  readonly memoryRevision: number;
  readonly navigation: ShellNavigationModel;
  readonly pendingDraftBranch?: string;
  /** Set by "New task on another branch…": that Project's draft opens with its branch choice shown. */
  readonly draftStartFrom?: { readonly projectId: string } | undefined;
  /** The Project the open checkout draft's thread will coordinate in. */
  readonly pendingDraftCoordinator?: ProjectId;
  /** The workers' level and bounds the person chose in that draft. */
  readonly pendingDraftCoordinatorChoices: import("../shell/CoordinatorOption").CoordinatorDraftChoices;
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
  /** One-shot request to select and focus a specific pending ask card in the matching thread pane. */
  readonly requestedThreadAsk?: RequestedThreadAsk;
  /** Called once the matching thread pane's `AskStack` has handled `requestedThreadAsk`. */
  readonly onRequestedThreadAskHandled?: (sequence: number) => void;
  /** Reads the host's index of one thread for Find; absent, Find counts the loaded rows only. */
  readonly threadSearchClient?: ThreadSearchClient;
  readonly serverUrl: string;
  readonly settings: NonNullable<ShellController["settings"]>;
  readonly settingsOpen: boolean;
  readonly tabActivation: ShellController["tabActivation"];
  readonly threadStatsSummary: ReturnType<typeof useThreadTurnMetrics>;
  readonly welcomeGround?: boolean;
  readonly windowCapability: string;
  readonly canCreateFolderThread: boolean;
  readonly folderThreadNavigation: ReturnType<typeof useFolderThreadNavigation>;
  readonly workPromotionController: ReturnType<typeof useWorkPromotionController>;
  readonly folderProviderGroups: ReturnType<typeof buildModelPickerGroups>;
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
    activeCheckoutThreadUsageFallback,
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
    folderlessThreadController,
    folderlessProviderGroups,
    folderlessThreadReadCursorStore,
    folderDefaultStrict,
    checkoutThreadController,
    codeProviderChoices,
    checkoutProviderGroups,
    checkoutThreadControllers,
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
    bindDraftProject,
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
    checkoutThreadNavigationRevision,
    folderThreadNavigationRevision,
    activeModeNavigationRevision,
    pendingRequestSettingsKey,
    pendingRequestWorkspaceKey,
    memoryRevision,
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
    requestedThreadAsk,
    onRequestedThreadAskHandled,
    threadSearchClient,
    serverUrl,
    settings,
    tabActivation,
    threadBrowserPages,
    threadStatsSummary,
    welcomeGround,
    windowCapability,
    canCreateFolderThread,
    folderThreadNavigation,
    workPromotionController,
    folderProviderGroups,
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
    createFolderlessThread,
    createProject,
    dismissCrossContextOffer,
    ensureDefaultProject,
    focusPane,
    handleCreateMemoryProjectThread,
    handleCreateFolderThread,
    handleDraftCreateCheckoutThread,
    handleDraftCreateThread,
    handleSelectCreateHost,
    noteCanvasReferences,
    noteHandedOffDocument,
    onComputerUseSessionChange,
    openCanvas,
    openCanvasInSidebar,
    openThread,
    openCodeSurface,
    openCreatedFollowUp,
    openCrossContextInNewWindow,
    openDraftInProject,
    openDraftThread,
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
    openProjectPullRequestThread,
    sendPullRequestLineNotes,
    setNewThreadWorkspace,
    setCodePullRequestsOpen,
    setDraftError,
    setDraftModelId,
    setDraftPendingMessage,
    setDraftProjectSelection,
    setDraftProviderInstanceId,
    setPendingDraftBranch,
    coordinateDraft,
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
    setFolderComposerSelection,
    spendRevealTurn,
    splitPane,
    touchMemoryRevision,
    viewAllMemoryProjectThreads,
  } = actions;
  const pendingDraftCoordinatorRef = useRef(pendingDraftCoordinator);
  pendingDraftCoordinatorRef.current = pendingDraftCoordinator;
  const allProjectsRef = useRef(allProjects);
  allProjectsRef.current = allProjects;
  // A checkout thread pane's header menu carries the thread's coordinator items,
  // with the sidebar row menu's own handlers (docs/design/workspace.md#coordinators).
  const hostPlatform = useHostPlatform();
  const coordinatorActions = checkoutThreadCoordinatorActions(actions);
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
        ? checkoutThreadController.bootstrap?.threads.find(
            (thread) => String(thread.id) === threadId,
          )?.coordinatorChoices
        : undefined,
    client: props.clients.nativeHarnessClient,
    groups: modelRolePickerGroups(providerController),
    hostId: LOCAL_HOST_ID,
    ...(keepsNone === undefined ? {} : { keepsNone }),
    onEditInSettings: openModelRouting,
    onSave: (choices) =>
      checkoutThreadController.setThreadCoordinatorChoices(decodeThreadId(threadId), choices),
    projectId: projectId ?? "",
    projectReviewFlowsOff:
      projectId !== undefined &&
      checkoutThreadController.bootstrap?.settings.reviewFlowsByProject?.[
        projectId as ProjectId
      ] === "off",
    readiness: nativeHarnessReadinessById(modelRoleProviderOptions(providerController)),
  });
  const savedFollowing = useNavigatorSavedFollowingContext();
  const threadMenuItems = (surface: WorkspaceTab, active: boolean): ReactNode => {
    if (surface.kind !== "thread") return undefined;
    const { mode } = surface;
    const surfaceProjectId =
      "projectId" in surface && surface.projectId !== undefined && surface.projectId !== null
        ? String(surface.projectId)
        : undefined;
    const navTarget =
      savedFollowing?.supported === true && workspace.contextByMode[mode].host === "local"
        ? resolveThreadPaneNavigatorTarget({
            mode,
            threadId: String(surface.threadId),
            surfaceProjectId,
            checkoutThreads: checkoutThreadController.bootstrap?.threads,
            checkoutProjectConversationIds:
              checkoutThreadController.bootstrap?.projectConversationIds,
            checkoutNavRows: navigation.checkoutProjectThreads,
            folderThreads: folderThreadNavigation.bootstrap?.threads,
            folderProjectConversationIds: folderThreadNavigation.bootstrap?.projectConversationIds,
            folderNavRows: navigation.folderPaneThreads,
            folderlessThreads: folderlessThreadController.navigation,
          })
        : undefined;
    const followItem =
      navTarget === undefined ? undefined : (
        <OctantContextMenuGroup>
          <OctantContextMenuItem
            className="thread-row-context-menu__item"
            label={
              savedFollowing?.isSaved(navTarget) === true
                ? "Unfollow in Navigator"
                : "Follow in Navigator"
            }
            onClick={() => void savedFollowing?.toggle(navTarget)}
          >
            <MenuContent icon={Bookmark}>
              {savedFollowing?.isSaved(navTarget) === true
                ? "Unfollow in Navigator"
                : "Follow in Navigator"}
            </MenuContent>
          </OctantContextMenuItem>
        </OctantContextMenuGroup>
      );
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
    const baseItems =
      followItem === undefined && move === undefined ? undefined : (
        <>
          {followItem}
          {move}
        </>
      );
    if (mode === THREAD_ROUTE.folder) {
      const folderThread = folderThreadNavigation.bootstrap?.threads.find(
        (candidate) => String(candidate.id) === String(surface.threadId),
      );
      const scratchProject =
        folderThread === undefined
          ? undefined
          : allProjects.find(
              (candidate) =>
                String(candidate.id) === String(folderThread.projectId) &&
                isScratchProject(candidate),
            );
      if (scratchProject === undefined || folderThread === undefined) return baseItems;
      return (
        <>
          {baseItems}
          <OctantContextMenuGroup>
            <OctantContextMenuItem
              className="thread-row-context-menu__item"
              label="Turn into Project…"
              onClick={() =>
                actions.requestPromoteScratchProject({
                  projectId: scratchProject.id,
                  threadTitle: folderThread.title,
                })
              }
            >
              <MenuContent icon={FolderPlus}>Turn into Project…</MenuContent>
            </OctantContextMenuItem>
          </OctantContextMenuGroup>
        </>
      );
    }
    if (mode === THREAD_ROUTE.text) return baseItems;
    const row = navigation.checkoutProjectThreads.find(
      (thread) => String(thread.threadId) === String(surface.threadId),
    );
    return row === undefined || !threadCoordinatorMenuOffers(row, coordinatorActions) ? (
      baseItems
    ) : (
      <>
        {baseItems}
        <ThreadCoordinatorMenuItems actions={coordinatorActions} thread={row} />
      </>
    );
  };
  // A coordinator's pane header offers its Workers panel; a worker's names its
  // coordinator and the way back. Each lookup uses the pane’s binding.
  const threadHeader = (surface: WorkspaceTab): ReactNode => {
    if (surface.kind === "thread" && surface.mode === THREAD_ROUTE.folder) {
      const rows = navigation.folderPaneThreads;
      const row = rows.find((thread) => String(thread.threadId) === String(surface.threadId));
      if (row === undefined) return undefined;
      if (row.coordinator === true) {
        const workers = rows.filter((thread) => thread.coordinatorThreadId === row.threadId);
        const followTarget =
          savedFollowing?.supported === true
            ? buildNavigatorSavedTarget({
                mode: THREAD_ROUTE.folder,
                threadId: row.threadId,
                projectId: row.projectId,
                projectConversation: row.projectConversation,
              })
            : undefined;
        const followed =
          followTarget !== undefined && savedFollowing?.isSaved(followTarget) === true;
        return (
          <span className="coordinator-header-controls">
            <CoordinatorWorkersToggle
              coordinatorThreadId={row.threadId}
              needsYouCount={
                workers.filter((candidate) => threadRowActivity(candidate) === "attention").length
              }
              workerCount={workers.length}
            />
            {followTarget === undefined ? null : (
              <OctantButton
                aria-pressed={followed}
                className="coordinator-workers-toggle window-no-drag"
                onClick={() => void savedFollowing?.toggle(followTarget)}
                onPointerDown={(event) => event.stopPropagation()}
                size="sm"
                type="button"
                variant="ghost"
              >
                {followed ? "Following" : "Follow"}
              </OctantButton>
            )}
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
        folderThreadNavigation.bootstrap?.projectConversationIds?.some(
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
            void openThread(THREAD_ROUTE.folder, {
              id: decodeThreadId(coordinator.threadId),
              title: coordinator.title,
              projectId: coordinator.projectId as ProjectId | undefined,
            })
          }
        />
      );
    }
    if (surface.kind !== "thread" || surface.mode !== THREAD_ROUTE.checkout) return undefined;
    const rows = navigation.checkoutProjectThreads;
    const row = rows.find((thread) => String(thread.threadId) === String(surface.threadId));
    if (row === undefined) {
      // The Project conversation coordinates without a row in the thread
      // lists. Its menu holds Limits and Done when, and Model routing, which
      // shows the Project's choices it runs on.
      const conversation = checkoutThreadController.bootstrap?.projectConversationIds?.some(
        (id) => String(id) === String(surface.threadId),
      )
        ? checkoutThreadController.bootstrap.threads.find(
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
            navigatorTarget={{
              kind: "project-conversation",
              hostId: LOCAL_HOST_ID,
              mode: THREAD_ROUTE.checkout,
              projectId: conversation.projectId,
            }}
            routingOnly
            serverUrl={serverUrl}
            thread={{
              threadId: String(conversation.id),
              projectId: String(conversation.projectId),
              projectConversation: true,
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
      const thread = checkoutThreadController.bootstrap?.threads.find(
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
      checkoutThreadController.bootstrap?.projectConversationIds?.some(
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
        checkoutThreadController.navigation.some(
          (thread) => thread.projectId === project.id && thread.projectConversation === true,
        )
          ? { onOpenProject: () => void actions.openSelectedProject(project, "conversation") }
          : {})}
        coordinatorTitle={coordinator.title}
        onBack={() =>
          void openThread(THREAD_ROUTE.checkout, {
            id: decodeThreadId(coordinator.threadId),
            title: coordinator.title,
            projectId: coordinator.projectId as ProjectId | undefined,
          })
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
    folderlessThreadClient,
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
    folderThreadClient,
    folderTurnClient,
  } = props.clients;
  const { liveThreadTitles, needsPersonByThreadId, providerByThreadId, runningThreadIds } =
    navigation;
  // A coordinator's composer reads the same pending-request list as Needs you
  // and answers through the same clients; a remote window has no reader.
  const { checkoutThreadClient, pendingRequestClient } = props.clients;
  const workerRequestSource = useMemo<CoordinatorWorkerRequestSource | undefined>(
    () =>
      pendingRequestClient === undefined
        ? undefined
        : {
            pendingRequestClient,
            answerClients: {
              folderlessThreadClient,
              checkoutThreadClient,
              workRequestClient,
              folderTurnClient,
            },
            feedRevision: checkoutThreadNavigationRevision,
            modes: [THREAD_ROUTE.checkout],
            settings: pendingRequestSettingsKey,
            workspace: pendingRequestWorkspaceKey,
          },
    [
      folderlessThreadClient,
      checkoutThreadClient,
      checkoutThreadNavigationRevision,
      pendingRequestClient,
      pendingRequestSettingsKey,
      pendingRequestWorkspaceKey,
      workRequestClient,
      folderTurnClient,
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
      setDraftError(undefined, request.mode);
      setDraftPendingMessage(undefined, request.mode);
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
                    activeMode === THREAD_ROUTE.text ||
                    activeMode === THREAD_ROUTE.folder ||
                    activeMode === THREAD_ROUTE.checkout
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
                    {...(activeMode !== THREAD_ROUTE.checkout ||
                    activeCheckoutThreadUsageFallback === undefined
                      ? {}
                      : { fallback: activeCheckoutThreadUsageFallback })}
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
                      {...(folderDefaultStrict === true ? { folderDefaultStrict: true } : {})}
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
                        void bindDraftProject(
                          mode,
                          () => openDraftThread(mode, projectId),
                          () => {
                            if (mode === THREAD_ROUTE.checkout) {
                              // A branch handed in by Start a fix names a
                              // branch of the Project it came from.
                              setPendingDraftBranch(undefined);
                              // A coordinator is a choice about the thread, so
                              // it follows the draft; a server's Project
                              // cannot hold one.
                              if (pendingDraftCoordinatorRef.current !== undefined) {
                                if (
                                  allProjectsRef.current.some((project) => project.id === projectId)
                                )
                                  coordinateDraft(projectId);
                                else cancelCoordinatorDraft();
                              }
                            }
                            setDraftProjectSelection((current) => ({
                              ...current,
                              [mode]: projectId,
                            }));
                          },
                        );
                      }}
                      onDraftSelectUnfiled={(mode) => {
                        // No Project from the question works in every mode that
                        // offers it, as it does in New thread's own list: the
                        // draft keeps its words and names no Project. Only a
                        // Folderless draft leaves the window's Project as well.
                        void bindDraftProject(
                          mode,
                          () =>
                            openDraftThread(
                              mode,
                              undefined,
                              mode === THREAD_ROUTE.text ? { unfiled: true } : undefined,
                            ),
                          () => {
                            if (mode === THREAD_ROUTE.checkout) {
                              setPendingDraftBranch(undefined);
                              cancelCoordinatorDraft();
                            }
                            setDraftProjectSelection(({ [mode]: _drop, ...rest }) => rest);
                          },
                        );
                      }}
                      onOpenCodeWorkerBeside={actions.openCodeWorkerBeside}
                      onOpenProjectDestination={actions.openSelectedProject}
                      onNewThreadInProject={(projectId, options) =>
                        void openDraftInProject(projectId, options)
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
                      folderlessThreadClient={folderlessThreadClient}
                      folderlessThreadController={folderlessThreadController}
                      folderlessThreadReadCursorStore={folderlessThreadReadCursorStore}
                      {...(revealTurn === undefined ? {} : { revealTurn })}
                      onTurnRevealed={spendRevealTurn}
                      {...(requestedThreadAsk === undefined ? {} : { requestedThreadAsk })}
                      {...(onRequestedThreadAskHandled === undefined
                        ? {}
                        : { onRequestedThreadAskHandled })}
                      {...(zen.enabled
                        ? {
                            onPinTerminal: (request: Parameters<typeof zen.pinTerminal>[0]) =>
                              void zen.pinTerminal(request),
                            onPinCanvasInFocusZone: (
                              request: Parameters<typeof zen.pinCanvas>[0],
                            ) => void zen.pinCanvas(request),
                            onDockResearch: (request: {
                              readonly threadId: string;
                              readonly mode: FolderBoundRoute;
                            }) =>
                              void zen.dockResearch({
                                thread: {
                                  threadId: decodeThreadId(request.threadId),
                                  mode: request.mode,
                                },
                              }),
                          }
                        : {})}
                      onStartPlanTask={(request) => {
                        void afterDraftKept(resetNewTaskDraft(request.mode), () => {
                          closeWorkspaceReaders();
                          setDraftError(undefined, request.mode);
                          setDraftPendingMessage(undefined, request.mode);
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
                      checkoutThreadController={checkoutThreadController}
                      checkoutThreadControllers={checkoutThreadControllers}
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
                      onCreateFolderlessThread={createFolderlessThread}
                      onCreateMemoryProjectThread={handleCreateMemoryProjectThread}
                      onOpenFolderlessThread={(threadId, title, projectId) => {
                        // A thread this window's sidebar controller has never seen
                        // (a branch minted from a tab's own controller) must reach
                        // navigation the same way a draft-created thread does:
                        // through an authoritative bootstrap reload.
                        if (
                          !folderlessThreadController.navigation.some(
                            (item) => item.threadId === String(threadId),
                          )
                        ) {
                          void folderlessThreadController.refreshNavigation();
                        }
                        void openThread(THREAD_ROUTE.text, { id: threadId, title, projectId });
                      }}
                      onViewAllMemoryProjectThreads={viewAllMemoryProjectThreads}
                      onOpenSideChat={(sidecar) => void openSideChat(sidecar)}
                      {...(activeMode === THREAD_ROUTE.text && draftCreating
                        ? { folderlessWelcomeCreating: true }
                        : {})}
                      {...(activeMode === THREAD_ROUTE.text && draftError !== undefined
                        ? { folderlessWelcomeError: draftError }
                        : {})}
                      canCreateFolderThread={canCreateFolderThread}
                      workMutationClient={workMutationClient}
                      folderThreadClient={folderThreadClient}
                      folderThreads={folderThreadNavigation.bootstrap?.threads ?? []}
                      {...(folderThreadNavigation.bootstrap?.projectConversationIds === undefined
                        ? {}
                        : {
                            folderProjectConversationIds:
                              folderThreadNavigation.bootstrap.projectConversationIds,
                          })}
                      folderThreadNavigationRows={navigation.folderPaneThreads}
                      onRefreshFolderThreads={() => void folderThreadNavigation.refresh()}
                      onFolderThreadUpdated={folderThreadNavigation.applyThread}
                      folderTurnClient={folderTurnClient}
                      workChangeRevision={folderThreadNavigationRevision}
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
                      onCreateFolderThread={(projectId, draft, images, modelOptionValues) =>
                        handleCreateFolderThread(
                          projectId,
                          draft,
                          images,
                          undefined,
                          modelOptionValues,
                        )
                      }
                      onOpenFolderThread={(threadId, projectId, title) => {
                        const thread = folderThreadNavigation.navigation.find(
                          (candidate) => candidate.threadId === String(threadId),
                        );
                        void openThread(THREAD_ROUTE.folder, {
                          id: threadId,
                          title: title ?? thread?.title ?? "Thread",
                          projectId,
                        });
                      }}
                      onArchiveProject={(projectId) => void setProjectArchived(projectId, true)}
                      onPinCheckoutThread={actions.pinCheckoutThread}
                      onOpenCheckoutThread={(threadId, title, projectId) =>
                        void openThread(THREAD_ROUTE.checkout, { id: threadId, title, projectId })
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
                          checkoutThreadClient={checkoutThreadClient}
                          layout="page"
                          onOpenReviewThread={openProjectPullRequestThread}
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
                          // Null for a Canvas owned by a text thread outside a Project.
                          projectId: card.scope.workspace.projectId,
                        })
                      }
                      onCanvasReferencesObserved={noteCanvasReferences}
                      onThreadHandedOff={(
                        threadId: string,
                        outcome: ThreadHandOffOutcome,
                        mode: ThreadRoute = THREAD_ROUTE.text,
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
                      folderlessProviderGroups={folderlessProviderGroups}
                      checkoutProviderGroups={checkoutProviderGroups}
                      folderProviderGroups={folderProviderGroups}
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
                      onDraftCoordinate={coordinateDraft}
                      {...(effectiveDraftProviderInstanceId === undefined
                        ? {}
                        : { draftSelectedProviderInstanceId: effectiveDraftProviderInstanceId })}
                      {...(effectiveDraftModelId === undefined
                        ? {}
                        : { draftSelectedModelId: effectiveDraftModelId })}
                      {...(activeMode === THREAD_ROUTE.checkout
                        ? {
                            draftCheckoutSettings:
                              checkoutThreadController.bootstrap?.settings ?? null,
                          }
                        : {})}
                      onDraftSelectProvider={(selection) => {
                        setDraftProviderInstanceId(selection.providerInstanceId);
                        setDraftModelId(selection.modelId);
                        if (activeMode === THREAD_ROUTE.folder) {
                          setFolderComposerSelection({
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
                      codeHome={{
                        ...(pendingIssue === undefined ? {} : { pendingIssue }),
                        onPendingIssueConsumed: () => setPendingIssue(undefined),
                        ...(pendingCreateFrom === undefined ? {} : { pendingCreateFrom }),
                        onPendingCreateFromConsumed: () => setPendingCreateFrom(undefined),
                      }}
                      linearPluginEnabled={
                        firstPartyPluginsEffective.get("linear-integration") === true
                      }
                      onDraftCreateCheckoutThread={handleDraftCreateCheckoutThread}
                      onChangeNewThreadWorkspace={setNewThreadWorkspace}
                      draftCodeExecute={checkoutThreadController.execute}
                      onCreateProject={(mode, name, receiptId, initializeGit) => {
                        const destinationHostId = refuseUnlessCreatableDestination({
                          action: "create-project",
                          requiredCapability: mode,
                          onlyThisHost: true,
                          onRefuse: (reason) => setDraftError(reason, mode),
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
                        checkoutThreadController.bootstrap !== undefined &&
                        !checkoutThreadController.bootstrap.settings.requireGitRepository
                      }
                      checkoutDefaultFolderThreads={
                        checkoutThreadController.bootstrap?.settings.requireGitRepository !== true
                      }
                      onEnsureDefaultProject={(mode) => {
                        const destinationHostId = refuseUnlessCreatableDestination({
                          action: "create-project",
                          requiredCapability: mode,
                          onlyThisHost: true,
                          onRefuse: (reason) => setDraftError(reason, mode),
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
                      onOpenCheckoutSettings={() =>
                        void openSettings({
                          section: "threads",
                          setting: "checkout-require-git",
                        })
                      }
                      onOpenProviderSettings={() => void openSettings({ section: "providers" })}
                      onOpenReviewerSettings={() =>
                        void openSettings({ section: "threads", setting: "checkout-auto-reviewer" })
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
          const turn = hit.mode === THREAD_ROUTE.checkout ? hit.operationId : hit.turnId;
          if (turn === undefined) continue;
          turns.add(turn);
          if (hit.canvasId !== undefined) visuals.add(hit.canvasId);
        }
        return { turns: [...turns], visuals };
      },
      reveal: (mode, threadId, turnId, query) => {
        const target = { threadId: decodeThreadId(threadId), findText: query };
        if (mode === THREAD_ROUTE.text) {
          onRevealThreadTurn({ ...target, mode, turnId: decodeFolderlessTurnId(turnId) });
        } else if (mode === THREAD_ROUTE.folder) {
          onRevealThreadTurn({ ...target, mode, turnId: decodeFolderTurnId(turnId) });
        } else {
          onRevealThreadTurn({ ...target, mode, operationId: decodeCodeOperationId(turnId) });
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

/**
 * Resolve the canonical Navigator saved target for a thread open inside a pane.
 *
 * `ThreadWorkspaceTab` carries only `{ mode, threadId }`, not `projectId`, so
 * resolving `projectId` and `projectConversation` from live navigation metadata
 * ensures permanent Project conversations use the same canonical
 * `project-conversation` key as the server and Follow / Unfollow toggles cleanly.
 */
export function resolveThreadPaneNavigatorTarget(input: {
  readonly mode: ThreadRoute;
  readonly threadId: string;
  readonly surfaceProjectId?: string | null | undefined;
  readonly checkoutThreads?:
    | ReadonlyArray<{ readonly id: string; readonly projectId: string }>
    | undefined;
  readonly checkoutProjectConversationIds?: ReadonlyArray<string> | undefined;
  readonly checkoutNavRows?:
    | ReadonlyArray<{
        readonly threadId: string;
        readonly navigationId?: string | undefined;
        readonly projectId?: string | undefined;
        readonly projectConversation?: boolean | undefined;
      }>
    | undefined;
  readonly folderThreads?:
    | ReadonlyArray<{ readonly id: string; readonly projectId: string }>
    | undefined;
  readonly folderProjectConversationIds?: ReadonlyArray<string> | undefined;
  readonly folderNavRows?:
    | ReadonlyArray<{
        readonly threadId: string;
        readonly navigationId?: string | undefined;
        readonly projectId?: string | undefined;
        readonly projectConversation?: boolean | undefined;
      }>
    | undefined;
  readonly folderlessThreads?:
    | ReadonlyArray<{
        readonly id?: string | undefined;
        readonly threadId?: string | undefined;
        readonly projectId?: string | undefined;
      }>
    | undefined;
}): NavigatorSavedTarget | undefined {
  const { mode, threadId } = input;
  const fallbackProjectId =
    input.surfaceProjectId !== undefined && input.surfaceProjectId !== null
      ? String(input.surfaceProjectId)
      : undefined;

  if (mode === THREAD_ROUTE.checkout) {
    const bootstrapThread = input.checkoutThreads?.find(
      (candidate) => String(candidate.id) === threadId,
    );
    const navRow = input.checkoutNavRows?.find(
      (candidate) =>
        String(candidate.threadId) === threadId ||
        String(candidate.navigationId ?? "") === threadId,
    );
    const projectId =
      bootstrapThread?.projectId !== undefined
        ? String(bootstrapThread.projectId)
        : (navRow?.projectId ?? fallbackProjectId);
    const projectConversation =
      input.checkoutProjectConversationIds?.some((id) => String(id) === threadId) === true ||
      navRow?.projectConversation === true;
    return buildNavigatorSavedTarget({
      mode,
      threadId,
      projectId,
      projectConversation,
    });
  }

  if (mode === THREAD_ROUTE.folder) {
    const bootstrapThread = input.folderThreads?.find(
      (candidate) => String(candidate.id) === threadId,
    );
    const navRow = input.folderNavRows?.find(
      (candidate) =>
        String(candidate.threadId) === threadId ||
        String(candidate.navigationId ?? "") === threadId,
    );
    const projectId =
      bootstrapThread?.projectId !== undefined
        ? String(bootstrapThread.projectId)
        : (navRow?.projectId ?? fallbackProjectId);
    const projectConversation =
      input.folderProjectConversationIds?.some((id) => String(id) === threadId) === true ||
      navRow?.projectConversation === true;
    return buildNavigatorSavedTarget({
      mode,
      threadId,
      projectId,
      projectConversation,
    });
  }

  const chatThread = input.folderlessThreads?.find(
    (candidate) => String(candidate.threadId ?? candidate.id ?? "") === threadId,
  );
  const projectId =
    chatThread?.projectId !== undefined ? String(chatThread.projectId) : fallbackProjectId;
  return buildNavigatorSavedTarget({
    mode,
    threadId,
    projectId,
    projectConversation: false,
  });
}
