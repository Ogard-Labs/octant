import type { CanvasStart } from "@octant/domain/canvas-quick-starts";
import type { CodeReviewFileRequest } from "../checkout/codeReviewNavigation";
import type { CitedFile } from "../markdown/citedFile";
import type { EnvironmentSelection } from "@octant/client-runtime/environment-selection";
import type {
  CodeBoardQuery,
  CodeBoardView,
  CodeCheckoutIdentity,
  CodeProjectPullRequestDetailObserved,
  CodeTerminalId,
  CodeProjectPullRequestDetailQuery,
  CodeProjectPullRequestMergeMethod,
  CodeProjectPullRequestMergeOutcome,
  CodeProjectPullRequestRow,
  GithubRepositoryRow,
  LocalServerOpenTarget,
  RunningService,
  ThreadBoardPullRequestIdentity,
  ThreadWithFolderGrant,
  FolderThreadCommand,
  AggregateVersion,
} from "@octant/contracts";
import type { SavedComposerDraft } from "../composer/composerStashStore";
import type { KeepNewThreadDraftResult } from "../composer/newThreadDrafts";
import type { WindowNotice } from "../shell/windowNotice";
import type { ThreadSearchHit } from "../shell/threadSearchViewModel";
import type { searchThreadsInScope, TranscriptSearchAnswer } from "../shell/useTranscriptSearch";
import type { ThreadId } from "@octant/contracts/thread-id";
import type { HostId } from "@octant/contracts/host";
import type { FolderBoundRoute, ThreadRoute } from "@octant/contracts/thread-route";
import type { ProjectId, ProjectSummary } from "@octant/contracts/projects";
import type { ProviderInstanceId, ProviderModelId } from "@octant/contracts/providers";
import type { PaneId } from "@octant/contracts/shell";
import type { UsageQueryFilter } from "@octant/contracts/usage-rpc";
import type { ZenSourceContext } from "@octant/contracts/zen";
import type { Dispatch, SetStateAction } from "react";
import type { AgentRunViewRequest } from "../agents/AgentRunHierarchy";
import type { FolderlessThreadController } from "../folderless/useFolderlessThreadController";
import type { CheckoutThreadController } from "../checkout/useCheckoutThreadController";
import type { ThreadDirectionRequest } from "./ThreadDirectionHost";
import type { ThreadRestRow, ThreadRestOutcome } from "./threadRestRowActions";
import type { NewTaskCreateFromSelection } from "../composer/useNewTaskPrompt";
import type { RepositoryIssueRow } from "@octant/client-runtime/github-issues-across-repositories";
import type { AgentResultReviewRequest } from "../gitHistory/SavedAgentReview";
import type { ChildPendingRequest } from "../pendingRequests/pendingRequests";
import type { useProjectController } from "../projects/useProjectController";
import type { ArchivedThreadEntry } from "../shell/archivedThreads";
import type { LocalDocument } from "../shell/writtenDocuments";
import type { RightUtilityDockSurfaceId } from "../shell/rightUtilityDockModel";
import type { ThreadPanel } from "../shell/PaneDockTools";
import type { ThreadUtilityDockKey } from "../shell/rightUtilityDockSelection";
import type { useShellController } from "../shell/useShellController";
import type { useThreadUtilityPresentation } from "../shell/useThreadUtilityPresentation";
import type { WorkspaceViewProps } from "../shell/WorkspaceView";
import type { useZenController } from "../zen/useZenController";

type ShellController = ReturnType<typeof useShellController>;
type ProjectController = ReturnType<typeof useProjectController>;
type ZenController = ReturnType<typeof useZenController>;
type ThreadUtilityPresentation = ReturnType<typeof useThreadUtilityPresentation>;

/**
 * Everything a shell surface can ask the shell to do. The shell defines these
 * against its own state on every render; the surfaces receive them through
 * `useStableActions`, so each one keeps its identity for the life of the
 * shell and a surface wrapped in `memo` is not re-rendered for a new closure.
 *
 * Controller methods are named for what they do to the product (a Code
 * thread's rest, a Project's colour), not for the controller that carries
 * them, because the surfaces do not know the controllers.
 */
/**
 * The thread whose Move to Project choice is open: `undefined` closes the
 * dialog. `busy` marks a thread whose turn is still running, so the dialog can
 * offer deferred and stop-then-move choices.
 */
export interface ThreadMoveRequest {
  readonly mode: FolderBoundRoute;
  readonly threadId: string;
  readonly title: string;
  readonly projectId: string;
  readonly busy?: boolean;
  /** The thread's provider and model, when the surface that asked knows them. */
  readonly providerInstanceId?: string;
  readonly modelId?: string;
  /** The thread's approved working folder, when it has one. */
  readonly workingFolderId?: string;
  /** The thread's checkout kind and availability, when its view knows them. */
  readonly checkoutKind?: CodeCheckoutIdentity["kind"];
  readonly checkoutAvailability?: CodeCheckoutIdentity["availability"];
}

/** The scratch Project whose Turn into Project dialog is open. */
export interface PromoteScratchProjectRequest {
  readonly projectId: ProjectId;
  readonly threadTitle: string;
}

export type ShellActions = {
  readonly activateContentTab: ShellController["activateContentTab"];
  readonly activatePane: ShellController["activatePane"];
  readonly addDockTab: (surface: RightUtilityDockSurfaceId) => void;
  readonly addZenBrowser: (sourceContext: ZenSourceContext) => void;
  readonly addZenProjectTerminal: (
    projectId: ProjectId,
    folder?: string,
    /** Opens the window's Work task's provider program rather than a shell. */
    program?: "provider",
  ) => Promise<CodeTerminalId | undefined>;
  readonly addZenTerminal: (sourceContext: ZenSourceContext) => Promise<void>;
  /**
   * Points the next New thread at this computer, for a row that hands it this
   * computer's work (an issue, a fix, a review).
   */
  readonly aimDraftAtThisComputer: () => void;
  readonly archiveFolderlessThread: FolderlessThreadController["archiveThread"];
  readonly archiveCheckoutThread: CheckoutThreadController["archiveThread"];
  readonly restoreFolderlessThread: FolderlessThreadController["restoreThread"];
  readonly restoreCheckoutThread: CheckoutThreadController["restoreThread"];
  /**
   * Restore for an archived thread, from the Archive page or the notice above
   * its composer, with Undo; true once the host accepted it, and `onUndone`
   * once its Undo archived the thread again.
   */
  readonly restoreArchivedThread: (
    entry: Pick<ArchivedThreadEntry, "mode" | "threadId" | "title"> & {
      readonly workDone?: boolean;
    },
    onUndone?: () => void,
  ) => Promise<boolean>;
  readonly clearFocus: ShellController["clearFocus"];
  readonly closeBottomPanel: (restoreFocus?: boolean) => void;
  readonly closeBottomPanelTab: (surface: RightUtilityDockSurfaceId) => void;
  readonly closeContentTab: ShellController["closeContentTab"];
  readonly keepThreadTab: ShellController["keepThreadTab"];
  readonly arrangeSideBySide: ShellController["arrangeSideBySide"];
  readonly closeDock: () => void;
  readonly closeDockTab: (tabId: string) => void;
  /**
   * Runs a tool's close once what it would lose is settled: a Files tool's
   * drafts, or a busy shell among the Terminal tabs it names.
   */
  readonly closeToolTab: (
    surface: RightUtilityDockSurfaceId | undefined,
    close: () => void,
    tabIds?: ReadonlyArray<string>,
  ) => void;
  readonly closePane: ShellController["closePane"];
  readonly closeWorkspaceReaders: () => void;
  readonly commitSplitResize: ShellController["commitSplitResize"];
  readonly completeFolderlessThread: FolderlessThreadController["completeThread"];
  readonly completeCodeFollowUp: CheckoutThreadController["completeFollowUp"];
  readonly completeCheckoutThread: CheckoutThreadController["completeThread"];
  readonly createFolderlessThread: WorkspaceViewProps["onCreateFolderlessThread"];
  readonly createProject: ProjectController["create"];
  readonly dismissCrossContextOffer: ShellController["dismissCrossContextOffer"];
  readonly ensureDefaultProject: ProjectController["ensureDefault"];
  readonly enterZen: ZenController["enterZen"];
  readonly focusPane: ShellController["focusPane"];
  readonly handleCreateMemoryProjectThread: NonNullable<
    WorkspaceViewProps["onCreateMemoryProjectThread"]
  >;
  readonly handleDraftCreateCheckoutThread: NonNullable<
    WorkspaceViewProps["onDraftCreateCheckoutThread"]
  >;
  readonly handleDraftCreateThread: NonNullable<WorkspaceViewProps["onDraftCreateThread"]>;
  readonly handleSelectCreateHost: NonNullable<WorkspaceViewProps["onSelectCreateHost"]>;
  readonly setCoordinatorFilter: (active: boolean) => void;
  readonly setShowProjectConversations?: (shown: boolean) => void;
  readonly setShowNamedCoordinators?: (shown: boolean) => void;
  readonly setShowWorkersInSidebar?: (shown: boolean) => void;
  readonly resetCoordinatorFilters?: () => void;
  readonly loadCodeBoard: (query: CodeBoardQuery) => Promise<CodeBoardView>;
  readonly markFolderlessThreadRead: FolderlessThreadController["markThreadRead"];
  readonly markCodeFollowUp: CheckoutThreadController["markFollowUp"];
  readonly markCheckoutThreadRead: CheckoutThreadController["markThreadRead"];
  readonly markFolderThreadRead: (threadId: string) => void;
  readonly markFolderThreadUnread: (threadId: string) => void;
  readonly mergeProjectPullRequest: (
    method: CodeProjectPullRequestMergeMethod,
    headSha: string,
  ) => Promise<CodeProjectPullRequestMergeOutcome>;
  readonly moveCheckoutThread: CheckoutThreadController["moveThread"];
  readonly moveProject: ProjectController["move"];
  /**
   * The Move to Project dialog's target: sidebar rows and the Code Environment
   * both ask through this one entry, and the dialog renders next to the
   * sidebar that owns the request.
   */
  readonly requestMoveToProject: (request: ThreadMoveRequest | undefined) => void;
  /** Opens the Turn into Project dialog for a scratch-folder folder thread. */
  readonly requestPromoteScratchProject: (
    request: PromoteScratchProjectRequest | undefined,
  ) => void;
  readonly noteCanvasReferences: NonNullable<WorkspaceViewProps["onCanvasReferencesObserved"]>;
  readonly noteHandedOffDocument: (mode: ThreadRoute, threadId: string, canvasId: string) => void;
  readonly onComputerUseSessionChange: NonNullable<
    WorkspaceViewProps["onComputerUseSessionChange"]
  >;
  readonly openAgentsCenter: () => void;
  readonly openArchive: () => void;
  readonly openArchivedThread: (entry: ArchivedThreadEntry) => void;
  /** Opens a thread named by a record row — live navigation first, archive second. */
  readonly openThreadRecord: (entry: ArchivedThreadEntry) => void;
  readonly openArtifactLibrary: () => void;
  /** Opens a blank or templated artifact beside a new thread. */
  readonly startArtifact: (start: CanvasStart) => Promise<void>;
  readonly openAutomationCenter: () => void;
  /** Opens the Automation Center with one routine selected. */
  readonly openRoutine: (automationId: string) => void;
  readonly openBottomTool: (surface: RightUtilityDockSurfaceId) => void;
  readonly openCanvas: ShellController["openCanvas"];
  readonly openCanvasInSidebar: NonNullable<WorkspaceViewProps["onOpenCanvasInSidebar"]>;
  readonly openThread: ShellController["openThread"];
  readonly openCodeSurface: ShellController["openCodeSurface"];
  readonly openCreatedFollowUp: NonNullable<
    NonNullable<WorkspaceViewProps["followUpSuggestions"]>["onCreated"]
  >;
  readonly openCrossContextInNewWindow: ShellController["openCrossContextInNewWindow"];
  readonly openDockTab: (surface: RightUtilityDockSurfaceId, opener?: HTMLElement) => void;
  readonly openDraftInActiveProject: (mode: FolderBoundRoute) => boolean | Promise<boolean>;
  readonly openDraftInProject: (
    projectId: ProjectId,
    options?: { readonly startFrom?: boolean | undefined },
  ) => Promise<void>;
  /** New coordinator in a checkout Project's sidebar menu. */
  readonly openCoordinatorDraftInProject: (projectId: ProjectId) => Promise<void>;
  /** Makes the open checkout draft's thread a coordinator, in this Project of this computer. */
  readonly coordinateDraft: (projectId: ProjectId) => void;
  /** Turns a coordinator's draft back into an ordinary one. */
  readonly cancelCoordinatorDraft: () => void;
  /** The workers' level and bounds a coordinator's draft sets on its thread. */
  readonly setCoordinatorDraftChoices: (
    choices: import("../shell/CoordinatorOption").CoordinatorDraftChoices,
  ) => void;
  readonly openDraftThread: ShellController["openDraftThread"];
  readonly openGithubIssues: () => void;
  readonly openImageLibrary: () => void;
  /** Opens Home's page over the workspace, the same board in every mode. */
  readonly openHome: () => void;
  readonly openInbox: () => void;
  readonly openDecisions: () => void;
  readonly openTodos: () => void;
  readonly openLinearIssues: () => void;
  readonly openLinkInApp: (
    request: Parameters<NonNullable<WorkspaceViewProps["onOpenLink"]>>[0],
  ) => Promise<void>;
  readonly openLinkedProjectPullRequestThread: (
    thread: CodeProjectPullRequestRow["linkedThreads"][number],
    projectId: CodeProjectPullRequestRow["projectId"],
  ) => void;
  readonly openNavigator: () => void;
  readonly openPreview: ShellController["openPreview"];
  readonly openProject: ShellController["openProject"];
  readonly openProjectContextHealth: (projectId: ProjectId) => Promise<void>;
  readonly openProjectCreate: (
    mode?: ThreadRoute,
    options?: {
      readonly source?: "folder" | "github";
      readonly bulk?: boolean;
      readonly initialRepository?: GithubRepositoryRow;
    },
  ) => void;
  readonly openProjectPullRequestThread: (
    detail: CodeProjectPullRequestDetailObserved,
    question?: string,
  ) => void;
  readonly openProjects: () => void;
  readonly openPullRequests: () => void;
  readonly openReview: () => void;
  readonly openReviewForThread: (threadId: string, request?: CodeReviewFileRequest) => void;
  /** Opens a file a thread's reply cited in that thread's Files tool. */
  readonly openCitedFileForThread: (threadId: string, file: CitedFile, mode?: ThreadRoute) => void;
  readonly openRunningService: (
    service: RunningService,
    target: LocalServerOpenTarget,
  ) => Promise<void>;
  readonly openCodeWorkerBeside: ShellController["openCodeWorkerBeside"];
  /** A Draft row's kept draft, opened in New thread in the Project it was kept from. */
  readonly moveDraftToProject: (mode: ThreadRoute, projectId: ProjectId) => Promise<void>;
  readonly openSavedNewThreadDraft: (entry: SavedComposerDraft) => void;
  readonly startBlankDraft: (mode: ThreadRoute) => void;
  readonly openSelectedProject: (
    project: ProjectSummary,
    destination?: "conversation" | "overview",
  ) => Promise<void>;
  readonly openSettings: ShellController["openSettings"];
  readonly openSideChat: ShellController["openSideChat"];
  readonly openSidebarList: (view: "working" | "completed") => void;
  readonly openSkillsSettings: () => void;
  readonly openSubagent: NonNullable<WorkspaceViewProps["onOpenSubagent"]>;
  /** Opens a subagent on the Agents page in the dock, where a saved review returns. */
  readonly openSubagentInAgents: (runId?: string) => void;
  readonly reviewSubagentChanges: NonNullable<WorkspaceViewProps["onReviewSubagentChanges"]>;
  readonly openSubagentRequest: (request: ChildPendingRequest) => void;
  readonly openSurface: ShellController["openSurface"];
  readonly openThreadBoard: () => void;
  readonly openThreadSearch: () => void;
  /** Opens a search result at its turn and, with `findText`, finds those words there. */
  readonly openSearchResult: (hit: ThreadSearchHit, findText?: string) => void;
  readonly openThreadBrowser: ShellController["openThreadBrowser"];
  /** Shows one page of a thread's Browser in the side panel, as its picture-in-picture card asks. */
  readonly openThreadBrowserPage: NonNullable<WorkspaceViewProps["onOpenThreadBrowserPage"]>;
  readonly openLocalDocument: (scope: string, document: LocalDocument) => void;
  /** Opens one of the dock thread's outputs in the tool that shows it. */
  readonly persistBottomPanelPresentation: ThreadUtilityPresentation["persistBottomPanelPresentation"];
  readonly pinThreadInPane: (mode: ThreadRoute, threadId: string) => void;
  readonly pinCheckoutThread: (threadId: string, pinned: boolean) => void;
  readonly setCheckoutThreadPin: CheckoutThreadController["setThreadPin"];
  readonly setFolderlessThreadPin: FolderlessThreadController["setThreadPin"];
  readonly previewSplitResize: ShellController["previewSplitResize"];
  readonly recoverZen: ZenController["recoverZen"];
  readonly refuseUnlessCreatableDestination: (input: {
    readonly action: string;
    readonly requiredCapability?: string;
    readonly projectHostId?: HostId;
    readonly onlyThisHost?: boolean;
    readonly onRefuse: (reason: string) => void;
  }) => HostId | undefined;
  readonly addProjectExtraFolder: ProjectController["addExtraFolder"];
  readonly removeProjectExtraFolder: ProjectController["removeExtraFolder"];
  readonly relinkProject: ProjectController["relink"];
  readonly renameCheckoutThread: (threadId: string, title: string) => void;
  readonly renameProject: ProjectController["rename"];
  readonly reopenFolderlessThread: FolderlessThreadController["reopenThread"];
  readonly restoreCheckoutThreadDoneMark: CheckoutThreadController["restoreThreadDoneMark"];
  readonly reopenCheckoutThread: CheckoutThreadController["reopenThread"];
  readonly resetNewTaskDraft: (
    mode: ThreadRoute,
    paneId?: PaneId,
    outcome?: "keep" | "sent" | "discarded",
  ) => KeepNewThreadDraftResult | Promise<KeepNewThreadDraftResult>;
  readonly retryFolderlessTurn: () => void;
  readonly retryCode: () => void;
  readonly retryProjects: () => void;
  readonly retryWork: () => void;
  readonly revealBrowserActivity: ShellController["revealBrowserActivity"];
  /** `act` names the change in the notice a refusal shows: "Couldn't wake the thread". */
  readonly runWorkRestCommand: (
    threadId: string,
    act: string,
    command: (expectedVersion: AggregateVersion) => FolderThreadCommand,
  ) => Promise<void>;
  readonly searchEveryThread: (query: string) => void;
  /** The host's search in the sidebar's modes, narrowed to its Project scope. */
  readonly searchThreads: (
    request: Parameters<typeof searchThreadsInScope>[1],
  ) => Promise<TranscriptSearchAnswer>;
  readonly selectThread: (mode: ThreadRoute, threadId: string) => void;
  readonly selectDockTab: (tabId: string) => void;
  /** Takes a side panel tab to another place among the panel's tabs. */
  readonly moveDockTab: (tabId: string, neighbourId: string, after: boolean) => void;
  /** Splits the side panel and shows the tab on the side not in front. */
  readonly showDockTabBeside: (tabId: string) => void;
  /** Shows one tab alone again; every tab stays open. */
  readonly showDockTabAlone: (tabId: string) => void;
  /** Shows a page beside the Browser's page in front; with none, that page alone again. */
  readonly showDockPagesSideBySide: (besideId: string | undefined) => void;
  readonly resizeDockSplit: (share: number) => void;
  /** A tool chosen from the + at the end of the side panel's tab bar. */
  readonly chooseDockTool: (surface: RightUtilityDockSurfaceId) => void;
  readonly selectProjectPullRequest: (row: CodeProjectPullRequestRow) => void;
  readonly selectProjectPullRequestIdentity: (
    identity: ThreadBoardPullRequestIdentity,
    title?: string,
  ) => void;
  readonly unlinkThreadPullRequest: CheckoutThreadController["unlinkPullRequest"];
  readonly sendBackFolderlessTurn: FolderlessThreadController["sendBackTurn"];
  readonly sendBackCheckoutTurn: CheckoutThreadController["sendBackTurn"];
  readonly sendPullRequestLineNotes: CheckoutThreadController["sendPullRequestLineNotes"];
  readonly setAgentsCenterOpen: Dispatch<SetStateAction<boolean>>;
  readonly setArtifactLibraryOpen: Dispatch<SetStateAction<boolean>>;
  readonly setAutomationCenterOpen: Dispatch<SetStateAction<boolean>>;
  readonly setThreadBoardOpen: Dispatch<SetStateAction<boolean>>;
  readonly setNewThreadWorkspace: ProjectController["setNewThreadWorkspace"];
  readonly setCodePullRequestBackgroundRefresh: ProjectController["setCodePullRequestBackgroundRefresh"];
  readonly setCodeAgentMerge: ProjectController["setCodeAgentMerge"];
  readonly setCodeAgentPullRequestComments: ProjectController["setCodeAgentPullRequestComments"];
  readonly setCodeAgentDefaultBranchPush: ProjectController["setCodeAgentDefaultBranchPush"];
  readonly setCodeIssueUpdates: ProjectController["setCodeIssueUpdates"];
  readonly setCodePullRequestsOpen: Dispatch<SetStateAction<boolean>>;
  readonly setDockSidecarsByThread: Dispatch<
    SetStateAction<ReadonlyMap<ThreadUtilityDockKey, ThreadId>>
  >;
  readonly setDockStatesByThread: ThreadUtilityPresentation["setDockStatesByThread"];
  readonly setDraftError: (value: SetStateAction<string | undefined>, target?: ThreadRoute) => void;
  readonly setDraftModelId: Dispatch<SetStateAction<ProviderModelId | undefined>>;
  readonly setDraftPendingMessage: (
    value: SetStateAction<string | undefined>,
    target?: ThreadRoute,
  ) => void;
  readonly setDraftProjectSelection: Dispatch<
    SetStateAction<Partial<Readonly<Record<ThreadRoute, ProjectId>>>>
  >;
  readonly setDraftProviderInstanceId: Dispatch<SetStateAction<ProviderInstanceId | undefined>>;
  readonly setEnvironmentSelection: Dispatch<SetStateAction<EnvironmentSelection>>;
  readonly setFallbackDockState: ThreadUtilityPresentation["setFallbackDockState"];
  readonly setGithubIssuesOpen: Dispatch<SetStateAction<boolean>>;
  readonly setImageLibraryOpen: Dispatch<SetStateAction<boolean>>;
  readonly setInboxOpen: Dispatch<SetStateAction<boolean>>;
  readonly setTodosOpen: Dispatch<SetStateAction<boolean>>;
  readonly setLinearIssuesOpen: Dispatch<SetStateAction<boolean>>;
  readonly setPendingDraftBranch: Dispatch<SetStateAction<string | undefined>>;
  readonly setPendingDraftPrompt: Dispatch<SetStateAction<string | undefined>>;
  readonly setPendingIssue: Dispatch<SetStateAction<RepositoryIssueRow | undefined>>;
  /** A Create from that Home handed to New thread with its words: a Linear issue. */
  readonly setPendingCreateFrom: Dispatch<SetStateAction<NewTaskCreateFromSelection | undefined>>;
  readonly setPendingUsageFilter: Dispatch<SetStateAction<UsageQueryFilter | undefined>>;
  readonly setPreviewBottomPanelHeight: Dispatch<SetStateAction<number | undefined>>;
  readonly setPreviewContextWidth: Dispatch<SetStateAction<number | undefined>>;
  readonly setDockWidthChosen: Dispatch<SetStateAction<boolean>>;
  readonly setProjectArchived: ProjectController["setArchived"];
  /** Asks first, then archives the Project and offers Undo. */
  readonly askToArchiveProject: (projectId: ProjectId) => void;
  readonly setProjectColor: ProjectController["setColor"];
  readonly setProjectProviderPolicy: ProjectController["setProviderPolicy"];
  readonly setProjectCrossProjectThreadReads: ProjectController["setCrossProjectThreadReads"];
  readonly setProjectNativeProviders: ProjectController["setNativeProviders"];
  readonly setProjectPermissionMode: ProjectController["setCodePermissionMode"];
  readonly setProjectAccessLimit: ProjectController["setAccessLimit"];
  readonly setProjectAutoReviewer: ProjectController["setCodeAutoReviewer"];
  readonly setProjectAgentMemoryWrites: ProjectController["setAgentMemoryWrites"];
  readonly askAgainForProjectGeneration: ProjectController["askAgainForGeneration"];
  readonly setProjectBrandKit: ProjectController["setBrandKit"];
  readonly setProjectDesignSystem: ProjectController["setDesignSystem"];
  readonly setProjectGithubProfile: ProjectController["setGithubProfile"];
  readonly setProjectLinearTarget: ProjectController["setLinearTarget"];
  readonly setProjectDesktopRecipe: ProjectController["setDesktopRecipe"];
  readonly setProjectActions: ProjectController["setActions"];
  readonly setProjectHooks: ProjectController["setHooks"];
  readonly setProjectWorkStatusFile: ProjectController["setWorkStatusFile"];
  readonly setProjectOwnToolchain: ProjectController["setCodeOwnToolchain"];
  readonly setProjectWorkDeveloperTools: ProjectController["setWorkDeveloperTools"];
  readonly setRailPlaceholder: Dispatch<
    SetStateAction<{ readonly title: string; readonly message: string } | undefined>
  >;
  readonly setRequestedAgentReview: Dispatch<
    SetStateAction<
      | {
          readonly threadKey: string;
          readonly request: AgentResultReviewRequest;
          readonly fromSubagentTab?: true;
        }
      | undefined
    >
  >;
  readonly setRequestedAgentView: Dispatch<
    SetStateAction<{ readonly threadKey: string; readonly view: AgentRunViewRequest } | undefined>
  >;
  readonly setReviewOpen: Dispatch<SetStateAction<boolean>>;
  readonly setSelectedProjectPullRequest: Dispatch<
    SetStateAction<CodeProjectPullRequestDetailQuery | undefined>
  >;
  readonly setWindowNotice: (notice: WindowNotice | undefined) => void;
  readonly setUsageOpen: Dispatch<SetStateAction<boolean>>;
  readonly setFolderComposerSelection: Dispatch<
    SetStateAction<
      | { readonly providerInstanceId: ProviderInstanceId; readonly modelId: ProviderModelId }
      | undefined
    >
  >;
  readonly setCheckoutThreadCoordinator: CheckoutThreadController["setThreadCoordinator"];
  /** Opens the limits of a running coordinator for a person to change. */
  readonly editCheckoutThreadCoordinatorBounds: (
    threadId: Parameters<CheckoutThreadController["setThreadCoordinator"]>[0],
  ) => void;
  /** Opens Projects & folders for a coordinator, or for a thread about to become one. */
  readonly editCheckoutThreadCoordinatorPlaces: (
    threadId: Parameters<CheckoutThreadController["setThreadCoordinator"]>[0],
  ) => void;
  /** Opens the Coordinate review: these threads, and the coordinator they were dropped on. */
  readonly reviewCheckoutThreadDirection: (request: ThreadDirectionRequest) => void;
  readonly handBackCheckoutThreads: (
    threadIds: ReadonlyArray<Parameters<CheckoutThreadController["handBackThread"]>[0]>,
  ) => void;
  readonly setCheckoutThreadCoordinatorWake: CheckoutThreadController["setThreadCoordinatorWake"];
  readonly setCheckoutThreadMessageWake: CheckoutThreadController["setThreadMessageWake"];
  readonly setCheckoutThreadAutoSettle: CheckoutThreadController["setThreadAutoSettle"];
  readonly setFolderlessThreadAutoSettle: FolderlessThreadController["setThreadAutoSettle"];
  readonly setCheckoutThreadRestartContinuation: CheckoutThreadController["setThreadRestartContinuation"];
  readonly setFolderlessThreadRestartContinuation: FolderlessThreadController["setThreadRestartContinuation"];
  readonly snoozeFolderlessThread: FolderlessThreadController["snoozeThread"];
  readonly loadPendingChecks?: CheckoutThreadController["loadPendingChecks"];
  readonly snoozeCheckoutThread: CheckoutThreadController["snoozeThread"];
  readonly spendRevealTurn: () => void;
  readonly splitPane: ShellController["splitPane"];
  readonly startNewThread: () => void;
  readonly startNewThreadDraft: (mode: ThreadRoute, coordinator?: boolean) => void;
  readonly toggleDock: (opener: HTMLElement) => void;
  readonly runDockToolMenu: (surface: RightUtilityDockSurfaceId, value: string) => void;
  /** Takes a tool from the bottom panel back to the side panel, as a tab in front. */
  readonly moveBottomToolToSide: (surface: RightUtilityDockSurfaceId) => void;
  /** Hides the side panel's Browser without closing its session and reveals the live PiP card. */
  readonly minimizeBrowserToPictureInPicture: () => void;
  /** Hides the bottom panel's Browser without closing its session and reveals the live PiP card. */
  readonly minimizeBottomBrowserToPictureInPicture: () => void;
  readonly toggleDockTool: (surface: RightUtilityDockSurfaceId, opener: HTMLElement) => void;
  /** A tool button in a pane's header; see `PaneDockTools`. */
  readonly pressPaneDockTool: (
    paneId: PaneId,
    surface: RightUtilityDockSurfaceId,
    opener: HTMLElement,
    fromRest: boolean,
  ) => void;
  /** Shows a tool that is not on screen, and leaves one that is. */
  readonly showDockToolFromRest: (surface: RightUtilityDockSurfaceId, opener: HTMLElement) => void;
  /** A panel's toggle in a pane's header; see `PaneDockTools`. */
  readonly togglePanelFromPane: (
    paneId: PaneId,
    panel: ThreadPanel,
    opener: HTMLElement,
    fromRest: boolean,
  ) => void;
  /** Shows a panel that is not on screen, and leaves one that is. */
  readonly showPanelFromRest: (panel: ThreadPanel, opener: HTMLElement) => void;
  readonly touchMemoryRevision: ProjectController["touchMemoryRevision"];
  /** The sidebar row a state change starts from, so its Undo can put it back. */
  readonly threadRestRow: (mode: ThreadRoute, threadId: string) => ThreadRestRow | undefined;
  /** The thread on screen in the active pane, or none while a page covers it. */
  readonly threadInFront: () => string | undefined;
  readonly tryWorkRestCommand: (
    threadId: string,
    command: (
      expectedVersion: AggregateVersion,
      thread: ThreadWithFolderGrant,
    ) => FolderThreadCommand,
  ) => Promise<ThreadRestOutcome>;
  readonly updateSettings: ShellController["updateSettings"];
  readonly viewAllMemoryProjectThreads: NonNullable<
    WorkspaceViewProps["onViewAllMemoryProjectThreads"]
  >;
  readonly wakeFolderlessThread: FolderlessThreadController["wakeThread"];
  readonly wakeCheckoutThread: CheckoutThreadController["wakeThread"];
};
