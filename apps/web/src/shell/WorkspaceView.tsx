import { overviewDraftScope, welcomeDraftScope } from "../composer/threadDraftScopes";
import { decodeCodeOperationId } from "@octant/contracts/code-operations";
import { decodeProviderSessionId } from "@octant/contracts/providers";
import { THREAD_ROUTES, THREAD_ROUTE, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import {
  type FolderBoundRoute,
  type ThreadRoute,
  THREAD_STREAM_BY_ROUTE,
} from "@octant/contracts/thread-route";
import type { AskPresentationState } from "@octant/theme/status-presentation";
import "../styles/project-conversation.css";
import { localDocumentBinding } from "./writtenDocuments";
import {
  rememberProjectDestination,
  type CodeProjectDestination,
} from "../projects/codeProjectDestination";
import { ProjectViewsSwitch } from "../projects/ProjectViewsSwitch";
import type { DesktopPaneClient } from "@octant/client-runtime/desktop-pane-client";
import type { ServiceOfferClient } from "@octant/client-runtime/service-offer-client";
import type { PreparationTarget } from "../projects/WorktreePreparationDialog";
import type { SandboxRestrictionsScope } from "@octant/contracts/sandbox-policy";
import type { SandboxRestrictionsClient } from "@octant/client-runtime/sandbox-restrictions-client";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { requestThreadControl } from "../composer/threadControlNavigation";
import { WorkspaceViewStateContext, useWorkspaceViewStore } from "./workspaceViewState";
import { TranscriptFindSeedContext } from "../transcript/transcriptFindSeed";
import type { ProjectMemoryProposalClient } from "../projects/ProjectMemoryProposalPrompt";
import { workspaceContentStorageKey } from "./workspaceContentPersistence";
import type { ContinuationMessage } from "@octant/contracts/continue-on-desktop";
import { PhoneContinuationContext } from "../continuity/PhoneContinuation";
import { ContinuityScreenContext } from "../continuity/continuityScreen";
import type { CodeReviewFileRequest } from "../checkout/codeReviewNavigation";
import type { CitedFile } from "../markdown/citedFile";
import type { WorkspaceContentTabs } from "./workspaceContentTabs";
import { chosenAutoReviewer } from "@octant/domain/guardrail-policy";
import { checkoutInUseSentence } from "@octant/domain/worktree-move-refusal";
import { autoReviewFor, type AutoReview } from "../checkout/autoReview";
import { loadTerminalCloses } from "../checkout/terminalRunningPrograms";
import { TerminalTabCloseContext } from "../checkout/terminalTabClose";
import {
  discardNewTaskDraftForOverview,
  discardNewTaskDraftForPane,
  NewTaskDraftsContext,
  NewTaskDraftScopeContext,
  discardNewThreadDraft,
  newThreadDraftScope,
  paneDraftsToDiscard,
  projectOverviewDraftsToDiscard,
  type NewTaskDrafts,
  type PaneDraftRef,
  type ProjectOverviewDraftRef,
} from "../composer/useNewTaskPrompt";
import { NewThreadDraftContext, type NewThreadDraftBinding } from "../composer/newThreadDrafts";
import { ComposerNoticeProvider, type ComposerNoticeItem } from "../composer/ComposerNotice";
import { createPortal } from "react-dom";
import { OctantToast } from "../ui/base/OctantToast";
import { ReadAloudOriginProvider } from "../voice/ReadAloudContext";
import { WindowNoticeStackContext } from "./windowNotice";
import { windowRecovery } from "./windowRecovery";
import { ComposerSubagentsContext } from "../composer/ComposerSubagents";
import {
  OutsideContentProvider,
  type OutsideContentThread,
} from "../composer/OutsideContentNotice";
import { TaskAccessContext, type TaskAccessContextValue } from "../checkout/TaskAccessDetails";
import {
  LOCAL_HOST_ID,
  decodeThreadId,
  type ThreadId,
  decodeContextSubjectRef,
} from "@octant/contracts";
import type { ContextClient } from "@octant/client-runtime/context-client";
import {
  FollowUpSuggestionContext,
  PaneSideTasks,
  type ComposerOffers,
} from "../followUps/FollowUpSuggestionChips";
import type {
  LayoutNodeId,
  PaneId,
  ShellBootstrap,
  WindowWorkspace,
  WorkspaceLayoutNode,
  WorkspacePane,
  WorkspaceSurfaceDescriptor,
  WorkspaceTab,
} from "@octant/contracts/shell";
import type {
  CodeOperationId,
  CodeProjectPullRequestRow,
  ThreadBoardPullRequestIdentity,
  ThreadBoardPullRequestSummaries,
  ThreadTouchedIssues,
} from "@octant/contracts";
import type {
  ProjectAction,
  ProjectAvailability,
  ProjectId,
  ProjectColor,
  ProjectProviderPolicy,
  ProjectSummary,
} from "@octant/contracts/projects";
import type { HostId, HostIdentity } from "@octant/contracts/host";
import type { KeyProviderDriverKinds } from "@octant/contracts/providers";
import type { ProjectClient } from "@octant/client-runtime/project-client";
import type { OctantInstructionsClient } from "@octant/client-runtime/octant-instructions-client";
import type { DesktopRecipe, DesktopRecipeKeyChange } from "@octant/contracts/desktop-lease";
import type { PreviewClient } from "@octant/client-runtime/preview-client";
import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import type { ImageGenerationClient } from "@octant/client-runtime/image-generation-client";
import type { ImageGenerationProfileView } from "@octant/contracts";
import type { CanvasDesignBrand, CanvasId } from "@octant/contracts/canvas";
import type { CanvasThreadReferenceCard } from "@octant/contracts/canvas-cards";
import type { CanvasOpenRequest } from "../canvas/references/useCanvasInlineReferences";
import type { ThreadHandOffOutcome } from "@octant/contracts/thread-hand-off";
import type {
  CanvasContextSelection,
  CanvasContextSelectionId,
} from "@octant/contracts/canvasContext";
import { OctantButton } from "../ui/base/OctantButton";
import { DocumentPaneActive } from "../preview/documentComposer";
import { ComposerContextMeterGate } from "../context/composerContextMeterScope";
import { SplitWorkspace, type PaneFacts, type SplitWorkspaceProps } from "./SplitWorkspace";
import type { EndedThreadState } from "./paneThreadStates";
import type { ExtraFolderChange, ProjectChange } from "../projects/useProjectController";
import { providerGroupsForProject } from "../projects/providerGroupsForProject";

import { hubAdministrationOf, type OctantHostBridge } from "./hostBridge";
import { usePersonalMove } from "../environment/threadMove/usePersonalMove";
import type { ThreadMoveEnvironment } from "../environment/threadMove/ThreadMoveControls";
import type { PullRequestLinking } from "../environment/LinkedPullRequestsDialog";
import type { ProviderController } from "../providers/useProviderController";
import {
  modelRolePickerGroups,
  modelRoleProviderOptions,
  nativeHarnessReadinessById,
} from "../harness/modelRoleOptions";
import { TabActivationProvider, type TabActivationRegistry } from "./TabActivation";
import type { WorkspaceSurfaceDragHandle } from "./useWorkspaceTabDrag";
import { nativeCodeWorkspaceApprovals } from "../checkout/codeWorkspaceApprovals";
import type { ThreadMoveRequest } from "../app/shellActions";
import {
  Component,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { buildModelPickerGroups, resolveStrict } from "@octant/domain";
import type { FolderlessThreadClient } from "@octant/client-runtime/folderless-thread-client";
import type { ThreadWithoutFolder, FolderlessTurnId } from "@octant/contracts/folderless-threads";
import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import { useFolderlessThreadController } from "../folderless/useFolderlessThreadController";
import type {
  FolderlessThreadController,
  FolderlessThreadReadCursorStore,
} from "../folderless/useFolderlessThreadController";
import type {
  CheckoutThreadController,
  CheckoutThreadRestOutcome,
} from "../checkout/useCheckoutThreadController";
import {
  useShownCheckoutThreadController,
  type CheckoutThreadControllers,
} from "../checkout/checkoutThreadControllers";
import type { AgentRunClient } from "@octant/client-runtime/agent-run-client";
import type { CodeCheckoutId } from "@octant/contracts/checkout-threads";
import type { FolderTurnId } from "@octant/contracts/folder-turns";
import type { CodeOverviewSurfaceKind } from "../checkout/CodeOverview";
import { codeSurfaceTitle } from "../checkout/codeSurfaces";
import { buildWorkOverviewModel } from "../folder/buildWorkOverviewModel";
import type { WorkOverviewModel } from "../folder/WorkOverview";
import { useWorkOverviewController } from "../folder/useWorkOverviewController";
import type { WorkOverviewClient } from "@octant/client-runtime/work-overview-client";
import type { WorkResearchClient } from "@octant/client-runtime/work-research-client";
import type { GoalClient } from "@octant/client-runtime/goal-client";
import type { GoalLoopClient } from "@octant/client-runtime/goal-loop-client";
import type { AutomationClient, UsageDashboardClient } from "@octant/client-runtime";
import type { UsageQueryFilter } from "@octant/contracts/usage-rpc";
import { ThreadPlanProvider } from "../plan/ThreadPlanContext";
import type { PlanClient } from "@octant/client-runtime/plan-client";
import type { AgentResultReviewRequest } from "../gitHistory/SavedAgentReview";

// A subagent's tab draws a whole transcript; it loads with the first one opened.
const SubagentThread = lazy(() =>
  import("../agents/SubagentThread").then((module) => ({ default: module.SubagentThread })),
);
const SideChatWorkspaceTab = lazy(() =>
  import("../folderless/SideChatWorkspaceTab").then((module) => ({
    default: module.SideChatWorkspaceTab,
  })),
);
// The cards that ask stand in a thread view's stack, which loads with that
// view, so they load with it rather than with the window.
const ThreadHarnessAsks = lazy(() =>
  import("../harness/ThreadHarnessAsks").then((module) => ({
    default: module.ThreadHarnessAsks,
  })),
);
const ThreadChildRunRequests = lazy(() =>
  import("../agents/ChildRunRequests").then((module) => ({
    default: module.ThreadChildRunRequests,
  })),
);
const ThreadMoveRequestCards = lazy(() =>
  import("../environment/threadMove/ThreadMoveRequestCards").then((module) => ({
    default: module.ThreadMoveRequestCards,
  })),
);
const CoordinatorWorkerRequests = lazy(() =>
  import("../checkout/CoordinatorWorkerRequests").then((module) => ({
    default: module.CoordinatorWorkerRequests,
  })),
);
const WorkerEscalationCards = lazy(() =>
  import("../checkout/WorkerEscalationCards").then((module) => ({
    default: module.WorkerEscalationCards,
  })),
);
const CoordinatorWorkerAskRows = lazy(() =>
  import("../checkout/CoordinatorWorkerRequests").then((module) => ({
    default: module.CoordinatorWorkerAskRows,
  })),
);
import { ThreadSubagentsProvider } from "../agents/threadSubagents";
import { ThreadHarnessNotes, ThreadHarnessSession } from "../harness/ThreadHarnessCards";
import { ThreadAsksContext, ThreadOpeningContext } from "../transcript/threadAsks";
import { useOpenStage } from "../theme/openStage";
import { onlyStartScreens, SceneryContext, StageScenery } from "../theme/Scenery";
import {
  CoordinatorWorkersPanelSlot,
  type CoordinatorWorkersSource,
} from "../checkout/CoordinatorWorkersPanel";
import { coordinatorWorkerRows, directsThread } from "../checkout/coordinatorWorkerPanel";
import { workCoordinatorWorkerRows } from "../folder/workCoordinatorWorkerPanel";
import type { ThreadNavigationItem } from "./navigationModel";
import { modelDisplayName } from "../providers/providerModelLabel";
import type {
  CoordinatorWorker,
  CoordinatorWorkerRequestSource,
} from "../checkout/CoordinatorWorkerRequests";
import { createThreadMessageQueueClient } from "../messageQueue/threadMessageQueueClient";
import type { NativeHarnessClient } from "@octant/client-runtime/native-harness-client";
import { useWorkResearchController } from "../folder/useWorkResearchController";
import type { WorkMutationClient } from "@octant/client-runtime/work-mutation-client";
import type { WorkRequestClient } from "@octant/client-runtime/work-request-client";
import { isScratchProject, projectNamesWithNoProject } from "../projects/scratchProject";
import type { FolderThreadClient } from "@octant/client-runtime/folder-thread-client";
import type { ThreadWithFolderGrant, SideChatSidecar } from "@octant/contracts";
import type { FolderTurnClient } from "@octant/client-runtime/folder-turn-client";
import type { BrowserAutomationClient } from "@octant/client-runtime/browser-automation-client";
import type { LocalServerClient } from "@octant/client-runtime";
import type { ComputerUseClient } from "@octant/client-runtime/computer-use-client";
import type { BrowserContextId, BrowserThreadId } from "@octant/contracts/browser-automation";
import type { LocalServerOpenTarget } from "@octant/contracts";
import type {
  ThreadIssueLinkRefusal,
  ThreadWorktreeMoveRefusal,
  LinkedIssueRef,
  ThreadLinkedIssue,
} from "@octant/contracts";
import type { OpenInApplicationId } from "@octant/contracts/shell";
import {
  openDedicatedBrowserContext,
  releaseBrowserContext,
} from "../browser/dedicatedBrowserContext";
import {
  MarkdownFileActionsContext,
  MarkdownLinkActionsContext,
} from "../markdown/markdownLinkActions";
import {
  PullRequestThreadScopeContext,
  pullRequestCatalogKey,
} from "../checkout/PullRequestReferenceCatalog";
import { openExternalUrl } from "./openExternalUrl";
import { githubPullRequestUrl, projectRepositoryHost } from "../threadBoard/githubPullRequestUrl";
import type { AppleToolchainClient } from "@octant/client-runtime/apple-toolchain-client";
import type { WorkPromotionController } from "../folder/useWorkPromotionController";
import type { CheckoutProviderChoice } from "../checkout/checkoutThreadCreate";
import type { DraftThreadWorkspaceProps } from "./DraftThreadWorkspace";
import { NewThreadLoading } from "./NewThreadLoading";
import {
  ThreadActivityPictureInPicture,
  type ThreadActivityPictureInPictureProps,
} from "../threadActivity/ThreadActivityPictureInPicture";
import { threadHasBrowserSurface } from "./browserActivityReveal";
import { threadUtilityDockKey } from "./rightUtilityDockSelection";
import type { ThreadBrowserPages } from "./threadBrowserPages";
import { PANE_TOOL_OPENED_EVENT } from "./environmentCardHost";
import type { ThreadProviderIdentity } from "./navigationModel";

const DraftThread = lazy(() =>
  import("./DraftThreadWorkspace").then(({ DraftThreadWorkspace }) => ({
    default: DraftThreadWorkspace,
  })),
);

function DraftThreadWorkspace(props: DraftThreadWorkspaceProps) {
  return (
    <Suspense fallback={<NewThreadLoading mode={props.mode} />}>
      <DraftThread {...props} />
    </Suspense>
  );
}

const CoordinatorProposalCards = lazy(() =>
  import("../checkout/CoordinatorProposalCards").then((module) => ({
    default: module.CoordinatorProposalCards,
  })),
);
const WorkCoordinatorProposalCards = lazy(() =>
  import("../folder/WorkCoordinatorProposalCards").then((module) => ({
    default: module.WorkCoordinatorProposalCards,
  })),
);
const WorkProjectCoordinator = lazy(() =>
  import("../folder/WorkProjectCoordinator").then((module) => ({
    default: module.WorkProjectCoordinator,
  })),
);
const FolderlessWorkspace = lazy(() =>
  import("../folderless/FolderlessWorkspace").then((module) => ({
    default: module.FolderlessWorkspace,
  })),
);
const FolderlessWelcome = lazy(() =>
  import("../folderless/FolderlessWelcome").then((module) => ({
    default: module.FolderlessWelcome,
  })),
);
const FolderWorkspace = lazy(() =>
  import("../folder/FolderWorkspace").then((module) => ({
    default: module.FolderWorkspace,
  })),
);
const BrowserWorkspace = lazy(() =>
  import("../browser/BrowserWorkspace").then((module) => ({ default: module.BrowserWorkspace })),
);
const FolderlessEnvironment = lazy(() =>
  import("../environment/FolderlessEnvironment").then((module) => ({
    default: module.FolderlessEnvironment,
  })),
);
const CheckoutEnvironment = lazy(() =>
  import("../environment/CheckoutEnvironment").then((module) => ({
    default: module.CheckoutEnvironment,
  })),
);
const FolderEnvironment = lazy(() =>
  import("../environment/FolderEnvironment").then((module) => ({
    default: module.FolderEnvironment,
  })),
);
const MemoryProjectOverview = lazy(() =>
  import("../folderless/MemoryProjectOverview").then(({ MemoryProjectOverview }) => ({
    default: MemoryProjectOverview,
  })),
);
const CodeProjectWork = lazy(() =>
  import("../projects/CodeProjectWork").then(({ CodeProjectWork }) => ({
    default: CodeProjectWork,
  })),
);
const CodeOverview = lazy(() =>
  import("../checkout/CodeOverview").then(({ CodeOverview }) => ({ default: CodeOverview })),
);
const ProjectCanvasInventory = lazy(() =>
  import("../projects/ProjectCanvasInventory").then(({ ProjectCanvasInventory }) => ({
    default: ProjectCanvasInventory,
  })),
);
const ProjectOverview = lazy(() =>
  import("../projects/ProjectOverview").then((module) => ({ default: module.ProjectOverview })),
);
const WorkOverview = lazy(() =>
  import("../folder/WorkOverview").then((module) => ({ default: module.WorkOverview })),
);
const WorkResearchPanel = lazy(() =>
  import("../folder/WorkResearchPanel").then((module) => ({ default: module.WorkResearchPanel })),
);
const WorkPromotionFlow = lazy(() =>
  import("../folder/WorkPromotionFlow").then((module) => ({ default: module.WorkPromotionFlow })),
);
const CodeWorkspaceTab = lazy(() => import("../checkout/CodeWorkspaceTab"));
const CanvasWorkspaceTab = lazy(() =>
  import("../canvas/CanvasWorkspaceTab").then((module) => ({
    default: module.CanvasWorkspaceTab,
  })),
);
const PreviewWorkspaceTab = lazy(() =>
  import("../preview/PreviewWorkspaceTab").then((module) => ({
    default: module.PreviewWorkspaceTab,
  })),
);
type CodeWorkspaceProps = import("../checkout/CodeWorkspace").CodeWorkspaceProps;

/**
 * A search hit's turn: the pane showing that thread brings it into view once.
 * `findText`, when present, opens that thread's Find on the matched words as
 * the turn arrives; it is spent with the jump.
 */
export type RevealedThreadTurn = (
  | {
      readonly mode: typeof THREAD_ROUTE.text;
      readonly threadId: ThreadId;
      readonly turnId: FolderlessTurnId;
    }
  | {
      readonly mode: typeof THREAD_ROUTE.folder;
      readonly threadId: ThreadId;
      readonly turnId: FolderTurnId;
    }
  | {
      readonly mode: typeof THREAD_ROUTE.checkout;
      readonly threadId: ThreadId;
      readonly operationId: CodeOperationId;
    }
) & {
  readonly findText?: string;
  readonly focusVisualId?: string;
  readonly message?: ContinuationMessage;
};

export interface WorkspaceViewProps {
  readonly onOpenCodeWorkerBeside?: (
    pane: PaneId,
    threadId: ThreadId,
    title: string,
    projectId: ProjectId,
  ) => Promise<void>;
  readonly onOpenProjectDestination?: (
    project: ProjectSummary,
    destination: CodeProjectDestination,
  ) => Promise<void>;
  readonly appleToolchainClient?: AppleToolchainClient;
  /** The host's paired iPhones and iPads, shown in the Apple workbench. */
  readonly agentRunClient?: AgentRunClient;
  /** Reads and clears an open local thread's outside-content mark, over its composer. */
  readonly sandboxRestrictionsClient?: SandboxRestrictionsClient;
  readonly contextClient?: ContextClient;
  readonly nativeHarnessClient?: NativeHarnessClient;
  readonly onReviewMove?: () => void;
  /** Opens the Agents tool; with a run id, on that subagent's page. */
  readonly onOpenSubagent?: (runId?: string) => void;
  /** Opens a subagent result's captured comparison in Review, from its own tab. */
  readonly onReviewSubagentChanges?: (request: AgentResultReviewRequest) => void;
  /**
   * The window's pending-request reader, for the stack above a coordinator's
   * composer to list its workers' requests. Absent in a window that cannot
   * read them (remote).
   */
  readonly workerRequestSource?: CoordinatorWorkerRequestSource;
  readonly folderlessThreadClient: FolderlessThreadClient;
  readonly folderlessThreadController: FolderlessThreadController;
  readonly folderlessThreadReadCursorStore: FolderlessThreadReadCursorStore;
  readonly revealTurn?: RevealedThreadTurn;
  /** Called once the pane has shown `revealTurn`, or found its thread no longer holds it; the jump is spent. */
  readonly onTurnRevealed?: () => void;
  readonly checkoutThreadController: CheckoutThreadController;
  /**
   * One controller per open checkout thread. Every Code surface reads the one for
   * the thread its tab is bound to, so two checkout threads in one window run and
   * render at the same time. `checkoutThreadController` stays the window's own reader for
   * the thread list, settings, and thread creation.
   */
  readonly checkoutThreadControllers: CheckoutThreadControllers;
  readonly extensionClient?: ExtensionClient;
  readonly automationClient?: AutomationClient;
  /** Opens the Automation Center on one routine. */
  readonly onOpenRoutine?: (automationId: string) => void;
  /** Opens worktree setup for one checkout thread's checkout. */
  readonly onOpenWorktrees?: (target: PreparationTarget) => void;
  readonly workPromotionController: WorkPromotionController;
  readonly workMutationClient?: WorkMutationClient;
  readonly folderThreadClient?: FolderThreadClient;
  readonly folderThreads?: ReadonlyArray<ThreadWithFolderGrant>;
  readonly folderProjectConversationIds?: ReadonlyArray<ThreadId>;
  readonly folderThreadNavigationRows?: ReadonlyArray<ThreadNavigationItem>;
  readonly onRefreshFolderThreads?: () => void;
  readonly folderTurnClient?: FolderTurnClient;
  readonly workChangeRevision?: number;
  /**
   * The workspace mode's navigation revision. Side-task providers read it so
   * a started receipt re-reads its child state when that navigation moves.
   */
  readonly sideTaskNavigationRevision?: number | undefined;
  readonly workRequestClient?: WorkRequestClient;
  readonly onFolderThreadUpdated?: (thread: ThreadWithFolderGrant) => void;
  readonly codeProviderChoices: ReadonlyArray<CheckoutProviderChoice>;
  readonly openInApplications?: ReadonlyArray<OpenInApplicationId>;
  /**
   * The shared surface-drag pipeline, owned by the shell so sidebar rows and
   * pane grips feed the same drag. Its root ref lands on the split workspace.
   */
  readonly drag: WorkspaceSurfaceDragHandle;
  /**
   * Remounts a mode's New thread draft when it starts over, keyed by its draft
   * scope: a window holds one such draft per mode, so every pane showing it
   * starts over together.
   */
  readonly draftResetRevisions?: Readonly<Record<string, number>>;
  /** A Draft row's saved draft, for New thread's composer to take in once it is ready. */
  readonly pendingSavedDraft?: NewThreadDraftBinding["restore"];
  /**
   * The Project each mode's unbound draft composer last targeted. The draft
   * unmounts while Settings covers the workspace; without this the composer
   * came back asking to choose a Project again.
   */
  readonly draftProjectSelection?: Partial<Readonly<Record<ThreadRoute, ProjectId>>>;
  readonly onDraftSelectProject?: (mode: ThreadRoute, projectId: ProjectId) => void;
  /** Takes the open draft to a Project of the other kind, words and files with it. */
  readonly onDraftMoveToProject?: (mode: ThreadRoute, projectId: ProjectId) => void;
  readonly onDraftSelectUnfiled?: (mode: ThreadRoute) => void;
  readonly focusedPaneId?: PaneId;
  readonly hosts?: ReadonlyArray<HostIdentity>;
  readonly selectedCreateHostId?: import("@octant/contracts/host").HostId;
  readonly lastSelectedHealthyHostId?: import("@octant/contracts/host").HostId;
  readonly createHostViewScope?: import("@octant/domain").CreateHostViewScope;
  readonly onSelectCreateHost?: (hostId: import("@octant/contracts/host").HostId) => void;
  /**
   * The Code start screen of the paired computer the picker names, when it can
   * be reached; undefined while the picker names this computer. Shown in place
   * of the local checkout draft, so no local create is ever aimed at that computer.
   */
  readonly renderPairedComputerCodeStart?: () => ReactNode | undefined;
  readonly hidden?: boolean;
  /** A page, Settings or Zen covers the panes: nobody is looking at their threads. */
  readonly threadsCovered?: boolean;
  readonly layout: WorkspaceLayoutNode;
  readonly memoryRevision?: number;
  readonly onMemoryChanged?: () => void;
  readonly mode: ThreadRoute;
  /** A pointer landing in a pane makes it the window's active pane. */
  readonly onActivatePane: (paneId: PaneId) => void;
  readonly onClearFocus: () => void;
  readonly contentTabs?: WorkspaceContentTabs;
  readonly onActivateContentTab?: (paneId: PaneId, tabId: WorkspaceTab["id"]) => void;
  readonly onCloseContentTab?: (paneId: PaneId, tabId: WorkspaceTab["id"]) => void;
  readonly onKeepContentTab?: (threadId: string) => void;
  readonly onArrangeSideBySide?: (paneId: PaneId, surfaces: ReadonlyArray<WorkspaceTab>) => void;
  readonly onClosePane: (paneId: PaneId) => Promise<boolean | void> | boolean | void;
  readonly onCreateFolderlessThread: (
    prompt?: string,
    modelOptionValues?: import("@octant/contracts/providers").ProviderModelOptionValues,
    paneId?: PaneId,
    extensionSelections?: ReadonlyArray<import("@octant/contracts/extensions").ExtensionSelection>,
    attachments?: ReadonlyArray<File>,
    stay?: import("../composer/draftStartStay").DraftStartStay,
  ) => Promise<boolean | void> | boolean | void;
  readonly onCreateMemoryProjectThread?: (
    projectId: ProjectId,
    draft: string,
    modelOptionValues?: import("@octant/contracts/providers").ProviderModelOptionValues,
    images?: ReadonlyArray<File>,
  ) => boolean | Promise<boolean>;
  readonly onOpenFolderlessThread?: (
    threadId: ThreadId,
    title: string,
    projectId?: ProjectId,
  ) => void;
  readonly onViewAllMemoryProjectThreads?: (projectId: ProjectId) => void;
  /** Opens the Side Chat tab for a sidecar the host has already resolved. */
  readonly onOpenSideChat?: (sidecar: SideChatSidecar) => void;
  readonly workOverviewClient?: WorkOverviewClient;
  readonly workResearchClient?: WorkResearchClient;
  readonly goalClient?: GoalClient;
  readonly goalLoopClient?: GoalLoopClient;
  readonly planClient?: PlanClient;
  readonly shipClient?: import("@octant/client-runtime/ship-client").ShipClient;
  readonly usageDashboardClient?: UsageDashboardClient;
  readonly spendCeilingClient?: import("@octant/client-runtime").SpendCeilingClient;
  readonly pullRequestReviewClient?: import("@octant/client-runtime").PullRequestReviewClient;
  readonly spendCeilingShown?: boolean;
  readonly onOpenUsageDashboard?: (filter: UsageQueryFilter) => void;
  readonly onCommitResize: (splitNodeId: LayoutNodeId, ratio: number) => void;
  readonly onFocus: (paneId: PaneId) => void;
  readonly onPinCheckoutThread?: (threadId: string, pinned: boolean) => void;
  readonly onOpenCheckoutThread: (threadId: ThreadId, title: string, projectId?: ProjectId) => void;
  /** Hands threads back from the coordinator a person put them under. */
  readonly onHandBackCheckoutThreads?: (threadIds: ReadonlyArray<ThreadId>) => void;
  /** A pane's own thread items for its header menu, such as a checkout thread's coordinator items. */
  readonly threadMenuItems?: SplitWorkspaceProps["threadMenuItems"];
  readonly threadHeader?: SplitWorkspaceProps["threadHeader"];
  readonly onOpenFolderThread?: (threadId: ThreadId, projectId: ProjectId, title?: string) => void;
  /** Opens one repository file as a Code file tab, from the file explorer. */
  readonly onOpenCodeFile?: (input: {
    readonly threadId: import("@octant/contracts/thread-id").ThreadId;
    readonly relativePath: import("@octant/contracts/checkout-threads").CodeRelativePath;
  }) => void;
  /** Opens Review in the dock for this checkout thread, keeping the transcript in view. */
  readonly onOpenReview?: (threadId: ThreadId, request?: CodeReviewFileRequest) => void;
  readonly onOpenCitedFile?: (threadId: string, file: CitedFile, mode?: ThreadRoute) => void;
  /** Selects a pull request named on a pane tab for the dock's Review pane. */
  readonly onSelectPullRequest?: (identity: ThreadBoardPullRequestIdentity) => void;
  /** Opens the rail's complete Pull requests overview across Projects. */
  readonly onOpenPullRequests?: () => void;
  readonly onOpenCodeSurface: (
    kind: CodeOverviewSurfaceKind,
    threadId: ThreadId,
    title: string,
    /**
     * The terminal process a `code-terminal` surface must show, when the caller
     * is opening a second shell rather than returning to the thread's first.
     */
    terminalId?: import("@octant/contracts/checkout-threads").CodeTerminalId,
    /** The new terminal runs the thread's provider's own program rather than a shell. */
    program?: "provider",
  ) => void;
  /**
   * Open one workspace surface, resolving to whether a tab bound to
   * `browserContextId` was committed. The shell recovers a rejected tab
   * mutation instead of throwing, so a caller that minted a context for this
   * Open must read that answer rather than assume the tab exists. An Open
   * naming no context has nothing to confirm and resolves `true`.
   */
  /** Pins a checkout thread's terminal to the focus zone. */
  readonly onPinTerminal?: CodeWorkspaceProps["onPinTerminal"];
  /**
   * Opens one pull request a checkout thread worked on as a tab in that thread's
   * pane. Absent, the Environment opens it in the Review dock as before.
   */
  readonly onOpenThreadPullRequestTab?: (
    threadId: ThreadId,
    pullRequest: ThreadBoardPullRequestIdentity,
    title: string,
  ) => void;
  /**
   * Draws a pull request content tab: the Pull requests page's reading view for
   * the pull request, with Unlink from thread when opened for a linked thread.
   */
  readonly renderThreadPullRequest?: (input: {
    readonly threadId?: ThreadId;
    readonly pullRequest: ThreadBoardPullRequestIdentity;
    readonly onUnlink?: () => Promise<CheckoutThreadRestOutcome>;
  }) => React.ReactNode;
  readonly onPinCanvasInFocusZone?: (request: {
    readonly canvasId: CanvasId;
    readonly title: string;
  }) => void;
  /** Opens a prefilled draft for a Canvas plan task; nothing is created until sent. */
  readonly onStartPlanTask?: import("../canvas/CanvasWorkspaceTab").CanvasWorkspaceTabProps["onStartPlanTask"];
  /** Text a draft starts with, handed over from a Canvas plan task. */
  readonly draftPendingPrompt?: string;
  readonly onDraftPendingPromptConsumed?: () => void;
  /** The to-do the draft was started from; see DraftThreadWorkspace. */
  readonly draftTodoSource?: import("../composer/useNewTaskComposerStash").ComposerStashTodoSource & {
    readonly draft: string;
  };
  readonly onDockResearch?: (request: {
    readonly threadId: string;
    readonly mode: FolderBoundRoute;
  }) => void;
  /** Opens the Agents tool; with a run id, on that subagent. */
  readonly onOpenAgents?: (runId?: string) => void;
  readonly environmentDockOpen?: boolean;
  readonly onOpenSurface?: (
    surface: WorkspaceSurfaceDescriptor["kind"],
    paneId: PaneId,
    /**
     * The Browser context this surface must attach to, when the caller created
     * one for it. Omitted for the ordinary Browser surface, which
     * stays one shared view per thread.
     */
    browserContextId?: BrowserContextId,
  ) => Promise<boolean>;
  /**
   * Offers the thread's existing Browser surface for an agent-owned session.
   * The shell remembers the session on this window so a pane remount cannot
   * reopen activity the person already left.
   */
  readonly onRevealBrowserActivity?: (input: {
    readonly paneId: PaneId;
    readonly sessionIds: ReadonlyArray<string>;
    readonly threadId: string;
  }) => void;
  /**
   * Shows the thread's Browser on a person's request: the picture-in-picture
   * opens it by this. Unlike an offer it is never remembered away.
   */
  readonly onOpenThreadBrowser?: (input: {
    readonly paneId: PaneId;
    readonly threadId: string;
  }) => void;
  /**
   * The thread whose side panel is on screen, or whose Browser the bottom panel
   * is showing right now, so it floats no preview: the page is in view, or a
   * tab in that panel away.
   */
  readonly browserToolThreadId?: string;
  /**
   * The pages of each thread's Browser in the side panel, by the panel's key
   * for the thread, for the thread's picture-in-picture cards. The thread
   * whose panel is on screen is left out, whichever tool is in front: its pages
   * are a press away there, so none needs a card.
   */
  readonly threadBrowserPages?: ThreadBrowserPages;
  /** Shows one page of a thread's Browser in the side panel: its card opens it by this. */
  readonly onOpenThreadBrowserPage?: (input: {
    readonly paneId: PaneId;
    readonly threadId: string;
    readonly tabId: string;
  }) => void;
  /**
   * Opens a link from a pane's conversation in this thread's own isolated
   * Browser context — the right dock when the pane's thread is the dock's
   * subject, a split beside the pane otherwise. Absent, links open only
   * through the external-browser path.
   */
  readonly onOpenLink?: (request: {
    readonly threadId: string;
    readonly mode: FolderBoundRoute;
    readonly paneId: PaneId;
    readonly url: string;
  }) => void;
  readonly onPreviewResize: (splitNodeId: LayoutNodeId, ratio: number) => void;
  /** Offers each local thread pane's follow-up suggestions over its composer. */
  readonly followUpSuggestions?: Pick<
    ComposerOffers,
    "client" | "sideTaskClient" | "finishedReceiptClient" | "onCreated"
  >;
  /** A keyboard path to the edge-drop gesture: split a pane onto a welcome. */
  readonly onSplitPane: (
    paneId: PaneId,
    orientation: "horizontal" | "vertical",
    placement: "before" | "after",
  ) => void;
  readonly workspace: WindowWorkspace;
  /**
   * The shell's committed workspace version. Optimistic open/close previews
   * reuse this value until the host accepts or rolls the mutation back.
   */
  readonly workspaceVersion?: ShellBootstrap["workspaceVersion"];
  readonly crossContextOffer?: {
    readonly message: string;
    readonly canOpenInNewWindow: boolean;
  };
  readonly onDismissCrossContextOffer?: () => void;
  readonly onOpenCrossContextInNewWindow?: () => void;
  readonly hostBridge?: OctantHostBridge;
  readonly folderBrowseClient?: import("@octant/client-runtime/folder-browse-client").FolderBrowseClient;
  readonly hostId?: string;
  /** GitHub onboarding clients for the checkout draft composer. */
  readonly githubClient?: import("@octant/client-runtime/github-client").GithubClient;
  readonly githubCloneClient?: import("@octant/client-runtime/github-clone-client").GithubCloneClient;
  readonly projects: ReadonlyArray<ProjectSummary>;
  readonly providerController: ProviderController;
  readonly browserAutomationClient?: BrowserAutomationClient;
  readonly desktopPaneClient?: Pick<DesktopPaneClient, "request">;
  /** Injected in tests; otherwise the Environment builds one from the server URL. */
  readonly localServerClient?: LocalServerClient;
  readonly computerUseClient?: ComputerUseClient;
  readonly onComputerUseSessionChange?: (
    threadId: string,
    sessionId: string,
    represented: boolean,
  ) => void;
  readonly isNarrow?: boolean;
  readonly availabilityByProject: ReadonlyMap<ProjectId, ProjectAvailability>;
  readonly onArchiveProject: (projectId: ProjectId) => void;
  readonly onRelinkProject: (projectId: ProjectId, receiptId: string) => Promise<boolean>;
  readonly onAddProjectExtraFolder?: (
    projectId: ProjectId,
    receiptId: string,
    confirmHomeFolder?: boolean,
  ) => Promise<ExtraFolderChange>;
  readonly onRemoveProjectExtraFolder?: (
    projectId: ProjectId,
    canonicalRoot: string,
  ) => Promise<ProjectChange>;
  readonly onRenameProject: (projectId: ProjectId, name: string) => Promise<boolean>;
  readonly onProjectColorChange?: (
    projectId: ProjectId,
    color: ProjectColor | null,
  ) => Promise<boolean>;
  readonly onProviderPolicyChange?: (
    projectId: ProjectId,
    policy: ProjectProviderPolicy,
  ) => Promise<boolean>;
  readonly onCrossProjectThreadReadsChange?: (
    projectId: ProjectId,
    enabled: boolean,
  ) => Promise<boolean>;
  readonly onNativeProvidersChange?: (
    projectId: ProjectId,
    providers: KeyProviderDriverKinds,
  ) => Promise<boolean>;
  readonly onProjectPermissionModeChange?: (
    projectId: ProjectId,
    permissionMode: import("@octant/contracts/providers").PermissionMode | undefined,
    strict?: boolean | "inherit" | "keep",
  ) => Promise<boolean>;
  /**
   * Work's Strict default in Settings, for folder threads and Projects that did not
   * choose. A text conversation is Strict when this or the general default is.
   */
  readonly folderDefaultStrict?: boolean;
  readonly onProjectAccessLimitChange?: (
    projectId: ProjectId,
    accessLimit: import("@octant/contracts/projects").ProjectAccessLimit | undefined,
  ) => Promise<boolean>;
  readonly onProjectAutoReviewerChange?: (
    projectId: ProjectId,
    autoReviewer: import("@octant/contracts/shield").AutoReviewer | undefined,
  ) => Promise<boolean>;
  readonly onAgentMemoryWritesChange?: (projectId: ProjectId, enabled: boolean) => Promise<boolean>;
  readonly onGenerationAskAgain?: (
    projectId: ProjectId,
    media: "image" | "video",
  ) => Promise<boolean>;
  readonly onBrandKitChange?: (
    projectId: ProjectId,
    brandKit: CanvasDesignBrand,
  ) => Promise<boolean>;
  readonly onDesignSystemChange?: (
    projectId: ProjectId,
    designSystem: import("@octant/contracts/design-systems").DesignSystemChoice | null,
  ) => Promise<boolean>;
  readonly onGithubProfileChange?: import("../projects/ProjectOverview").ProjectOverviewProps["onGithubProfileChange"];
  readonly onLinearTargetChange?: (
    projectId: ProjectId,
    target: import("@octant/contracts").ProjectLinearTarget | null,
  ) => Promise<boolean>;
  readonly onWorkStatusFileChange?: (projectId: ProjectId, enabled: boolean) => Promise<boolean>;
  readonly onOwnToolchainChange?: (projectId: ProjectId, enabled: boolean) => Promise<boolean>;
  readonly onCodeIssueUpdatesChange?: import("../projects/ProjectOverview").ProjectOverviewProps["onCodeIssueUpdatesChange"];
  readonly onWorkDeveloperToolsChange?: (
    projectId: ProjectId,
    enabled: boolean,
  ) => Promise<boolean>;
  readonly onHooksChange?: import("../projects/ProjectOverview").ProjectOverviewProps["onHooksChange"];
  readonly onActionsChange?: (
    projectId: ProjectId,
    actions: ReadonlyArray<ProjectAction>,
  ) => Promise<boolean>;
  readonly onDesktopRecipeChange?: (
    projectId: ProjectId,
    recipe: DesktopRecipe | null,
    key?: DesktopRecipeKeyChange,
  ) => Promise<boolean>;
  /** The theme's ground behind the welcome and draft-thread surfaces, when one is set. */
  readonly welcomeGround?: boolean;
  /** Session record of which tabs the person activated, opened, or created. */
  readonly tabActivation?: TabActivationRegistry;
  /** Starts a fresh thread in a Project, offered when a checkout is unusable. */
  readonly onNewThreadInProject?: (
    projectId: ProjectSummary["id"],
    options?: { readonly startFrom?: boolean | undefined },
  ) => void;
  /**
   * Opens the shared Move to Project request for a thread — the same dialog
   * sidebar rows open, never a second move surface.
   */
  readonly onRequestMoveToProject?: (request: ThreadMoveRequest) => void;
  readonly projectClient?: ProjectClient;
  /** Each Project's instructions, shown beside its memory. */
  readonly octantInstructionsClient?: OctantInstructionsClient;
  readonly projectServerUrl?: string;
  readonly projectWindowCapability?: string;
  readonly previewClient?: PreviewClient;
  readonly canvasClient?: CanvasClient;
  readonly imageGenerationClient?: ImageGenerationClient;
  readonly serviceOfferClient?: ServiceOfferClient;
  /** Every image profile, custom image sources included, computed once by the shell. */
  readonly imageGenerationProfiles?: ReadonlyArray<ImageGenerationProfileView>;
  /** Opens a Canvas in a tab: one from a Project's inventory, or one a document names. */
  readonly onOpenCanvas?: (request: CanvasOpenRequest) => void;
  readonly onOpenCanvasReference?: (card: CanvasThreadReferenceCard) => void;
  /** Opens the dock's Canvas tool on this Canvas, beside the thread that wrote it. */
  readonly onOpenCanvasInSidebar?: (card: CanvasThreadReferenceCard) => void;
  readonly onCanvasReferencesObserved?: (
    mode: ThreadRoute,
    threadId: string,
    cards: ReadonlyArray<CanvasThreadReferenceCard>,
  ) => void;
  readonly onThreadHandedOff?: (
    threadId: string,
    outcome: ThreadHandOffOutcome,
    mode?: ThreadRoute,
  ) => void;
  readonly draftProviderGroups?: ReadonlyArray<import("@octant/domain").PickerGroup>;
  readonly folderlessProviderGroups?: ReadonlyArray<import("@octant/domain").PickerGroup>;
  readonly checkoutProviderGroups?: ReadonlyArray<import("@octant/domain").PickerGroup>;
  readonly folderProviderGroups?: ReadonlyArray<import("@octant/domain").PickerGroup>;
  /** Current thread titles, so an open pane follows a rename made anywhere. */
  readonly liveThreadTitles?: ReadonlyMap<string, string>;
  /** Resolved provider marks for thread-owned pane tabs. */
  readonly providerByThreadId?: ReadonlyMap<string, ThreadProviderIdentity>;
  /** Threads the host projects as executing, read from the same rows the sidebar draws. */
  readonly runningThreadIds?: ReadonlySet<string>;
  /** Latest observed version and owning thread per Canvas id for live tab updates. */
  readonly canvasRevisionsById?: ReadonlyMap<
    string,
    { readonly versionId: string; readonly originThreadId: string }
  >;
  /** Threads parked on the person, by whether each asks a question or a permission. */
  readonly waitingThreadAsks?: ReadonlyMap<string, AskPresentationState>;
  /** Threads whose turn ended and that nobody has looked at since, by how it ended. */
  readonly endedThreadStates?: ReadonlyMap<string, EndedThreadState>;
  /** Mirrors the sidebar preference for the compact pane tab mark. */
  readonly showProviderIcons?: boolean;
  /** Host names by host id, for the pane title's environment mark. */
  readonly environmentNames?: ReadonlyMap<string, string>;
  readonly draftProjectName?: string;
  readonly draftProjectRoot?: string;
  readonly draftBranchName?: string;
  /** Present while the checkout draft's thread is to become a coordinator. */
  readonly draftCoordinator?: import("./CoordinatorOption").CoordinatorDraft;
  /** Makes the checkout draft's thread a coordinator, in this Project. */
  readonly onDraftCoordinate?: (projectId: ProjectId) => void;
  /**
   * A draft opened with "New task on another branch…" starts with its
   * branch choice open — the same picker "Where > Start from" draws.
   */
  /**
   * A branch-start intent scoped to the draft it was opened for: the draft
   * named by this Project opens its Where > Start from branch picker once.
   */
  readonly draftStartFrom?: { readonly projectId: string } | undefined;
  readonly draftSelectedProviderInstanceId?: import("@octant/contracts/providers").ProviderInstanceId;
  readonly draftSelectedModelId?: import("@octant/contracts/providers").ProviderModelId;
  /** The Code settings a draft's access falls back on; null while they are unread. */
  readonly draftCheckoutSettings?:
    | import("@octant/contracts/checkout-threads").CheckoutSettings
    | null;
  readonly onDraftSelectProvider?: (selection: {
    readonly providerInstanceId: import("@octant/contracts/providers").ProviderInstanceId;
    readonly modelId: import("@octant/contracts/providers").ProviderModelId;
  }) => void;
  readonly onDraftCreateThread?: (
    mode: ThreadRoute,
    prompt: string,
    draftProjectId?: ProjectId,
    images?: ReadonlyArray<File>,
    threadMentionIds?: ReadonlyArray<import("@octant/contracts").MentionableThreadId>,
    issueContext?: import("@octant/contracts").GithubIssueContextRequest,
    linearIssueContext?: import("@octant/contracts").LinearIssueContextRequest,
    computerUseSelection?: import("@octant/contracts/extensions").ExtensionSelection,
    extensionSelections?: ReadonlyArray<import("@octant/contracts/extensions").ExtensionSelection>,
    executionPolicy?: import("@octant/contracts/providers").ProviderExecutionPolicy,
    permissionPersistence?: import("@octant/contracts/providers").PermissionPersistence,
    modelOptionValues?: import("@octant/contracts/providers").ProviderModelOptionValues,
    initiatingPaneId?: PaneId,
    terminalSession?: import("@octant/contracts").TerminalSessionImportRequest,
    workingFolder?: import("@octant/contracts").ThreadWorkingFolderChoice,
    stay?: import("../composer/draftStartStay").DraftStartStay,
    draftGeneration?: number,
  ) => boolean | void | Promise<boolean | void>;
  readonly githubPluginEnabled?: boolean;
  readonly linearClient?: import("@octant/client-runtime/integration-client").IntegrationClient;
  readonly linearPluginEnabled?: boolean;
  /** What Home or the Issues page handed to New thread, for the draft to take once. */
  readonly codeHome?: DraftThreadWorkspaceProps["codeHome"];
  readonly draftCodeExecute?: (
    command: import("@octant/contracts/checkout-threads").CheckoutThreadCommand,
    signal?: AbortSignal,
  ) => Promise<
    import("@octant/contracts/checkout-threads").CheckoutThreadCommandResult | undefined
  >;
  readonly onDraftCreateCheckoutThread?: (
    input: import("../checkout/composer/CheckoutComposerAdapter").CheckoutComposerSubmitInput,
    projectId?: ProjectId,
    plannerReview?: import("../checkout/plannerProposalCreation").PlannerProposalReview,
  ) => boolean | void | Promise<boolean | void>;
  /**
   * Records a checkout Project's remembered new-thread workspace habit
   * through the journaled Project command path.
   */
  readonly onChangeNewThreadWorkspace?: (
    projectId: ProjectId,
    newThreadWorkspace: import("@octant/contracts/projects").NewThreadWorkspace,
  ) => Promise<boolean>;
  readonly onCreateProject?: (
    mode: ThreadRoute,
    name: string,
    receiptId?: string,
    initializeGit?: boolean,
  ) => Promise<ProjectId | undefined>;
  readonly defaultFolder?: string;
  readonly workScratchFolders?: boolean;
  readonly codeScratchFolders?: boolean;
  readonly checkoutDefaultFolderThreads?: boolean;
  readonly onRequestPromoteScratchProject?: (request: {
    readonly projectId: ProjectId;
    readonly threadTitle: string;
  }) => void;
  readonly onEnsureDefaultProject?: (
    mode: FolderBoundRoute,
  ) => Promise<{ readonly projectId: ProjectId; readonly name: string } | undefined>;
  readonly onDraftCreating?: boolean;
  readonly onDraftError?: string;
  readonly onDraftPendingMessage?: string;
  readonly onDraftCancelFirstTurn?: () => void;
  readonly onAttachFolder?: () => void;
  readonly onOpenCheckoutSettings?: () => void;
  readonly onOpenProviderSettings?: () => void;
  readonly onOpenReviewerSettings?: () => void;
  readonly onOpenProtectedFilesSettings?: () => void;
  readonly onOpenSandboxRestrictionsSettings?: (scope: SandboxRestrictionsScope) => void;
  /** Opens Settings at Image generation, where a thread's Create image action points. */
  readonly onOpenImageSettings?: () => void;
  /** Opens Settings at Connectors, where MCP servers and Project overrides live. */
  readonly onOpenConnectorSettings?: () => void;
  /** Opens Settings where public links to artifacts are turned on. */
  readonly onOpenPublicLinkSettings?: () => void;
  readonly onOpenSettings?: () => void;
  /** Opens Settings on the Orchestration section when available. */
  readonly onOpenOrchestrationSettings?: () => void;
  readonly folderlessWelcomeCreating?: boolean;
  readonly folderlessWelcomeError?: string;
}

export function WorkspaceView(props: WorkspaceViewProps) {
  const newTaskDrafts = useContext(NewTaskDraftsContext);
  const followUpOffersFor = useStableFollowUpOffers(props.followUpSuggestions);
  const previousProjectOverviews = useRef<ReadonlyArray<ProjectOverviewDraftRef>>([]);
  const previousPaneDrafts = useRef<ReadonlyArray<PaneDraftRef>>([]);
  const previousWorkspaceVersion = useRef<ShellBootstrap["workspaceVersion"] | undefined>(
    undefined,
  );
  useLayoutEffect(() => {
    const currentOverviews = collectProjectOverviews(props.workspace);
    const currentPaneDrafts = collectPaneDrafts(props.workspace);
    const droppedOverviews = projectOverviewDraftsToDiscard(
      previousProjectOverviews.current,
      currentOverviews,
      previousWorkspaceVersion.current,
      props.workspaceVersion,
    );
    const droppedPanes = paneDraftsToDiscard(
      previousPaneDrafts.current,
      currentPaneDrafts,
      previousWorkspaceVersion.current,
      props.workspaceVersion,
    );
    if (
      previousWorkspaceVersion.current === undefined ||
      props.workspaceVersion === undefined ||
      String(previousWorkspaceVersion.current) !== String(props.workspaceVersion)
    ) {
      previousProjectOverviews.current = currentOverviews;
      previousPaneDrafts.current = currentPaneDrafts;
      previousWorkspaceVersion.current = props.workspaceVersion;
    }
    for (const surface of droppedOverviews) {
      discardNewTaskDraftForOverview(newTaskDrafts, surface.mode, surface.projectId);
    }
    for (const surface of droppedPanes) {
      discardNewTaskDraftForPane(newTaskDrafts, surface.mode, surface.paneId);
    }
  }, [newTaskDrafts, props.workspace, props.workspaceVersion]);
  const [pendingCanvasSelections, setPendingCanvasSelections] = useState<
    ReadonlyArray<CanvasContextSelection>
  >([]);
  const pinCanvasContext = useCallback((selection: CanvasContextSelection) => {
    setPendingCanvasSelections((current) => [...current, selection]);
  }, []);
  const removeCanvasSelection = useCallback((selectionId: CanvasContextSelectionId) => {
    setPendingCanvasSelections((current) =>
      current.filter((selection) => selection.id !== selectionId),
    );
  }, []);
  const clearCanvasSelections = useCallback(() => {
    setPendingCanvasSelections([]);
  }, []);
  const canvasContext = {
    clearCanvasSelections,
    pendingCanvasSelections,
    onAttachCanvasContext: pinCanvasContext,
    onRemoveCanvasSelection: removeCanvasSelection,
  };
  /**
   * Stops the shell a closing terminal surface owns, asking first while a
   * program runs in it, and says whether the surface may go.
   */
  const stopsOwnShell = useCallback(
    async (surface: WorkspaceTab | undefined): Promise<boolean> => {
      if (surface?.kind !== "code-terminal") return true;
      const { closeTerminalTab } = await loadTerminalCloses();
      return closeTerminalTab({
        client: props.checkoutThreadController.client,
        tab: surface,
        checkoutId: () => resolveCodeTabCheckoutId(surface, props.checkoutThreadController),
      });
    },
    [props.checkoutThreadController],
  );
  const closePane = useCallback(
    async (paneId: PaneId) => {
      const surface = findWorkspacePane(props.workspace, paneId)?.surface;
      if (!(await stopsOwnShell(surface))) return false;
      const closed = await props.onClosePane(paneId);
      if (closed === false) return false;
      if (
        surface !== undefined &&
        (surface.kind === "draft-thread" || surface.kind === "welcome")
      ) {
        discardNewTaskDraftForPane(newTaskDrafts, surface.mode, String(paneId));
      }
      if (
        surface?.kind === "project" &&
        (surface.mode === THREAD_ROUTE.text || surface.mode === THREAD_ROUTE.folder)
      ) {
        const stillOpenElsewhere =
          collectProjectOverviews(props.workspace).filter(
            (overview) =>
              overview.mode === surface.mode && overview.projectId === String(surface.projectId),
          ).length > 1;
        if (!stillOpenElsewhere) {
          discardNewTaskDraftForOverview(newTaskDrafts, surface.mode, String(surface.projectId));
        }
      }
      if (
        surface?.kind === "browser" &&
        surface.threadId !== undefined &&
        props.browserAutomationClient !== undefined
      ) {
        // A surface that owns one context takes only that context with it; the
        // thread's other Local servers sessions are none of its business.
        // Only the thread's shared Browser surface releases the thread.
        const threadId = surface.threadId;
        const contextId = surface.contextId;
        await (
          contextId === undefined
            ? props.browserAutomationClient.releaseThread({ threadId })
            : props.browserAutomationClient.stop({ contextId, threadId })
        ).catch(() => undefined);
      }
      return true;
    },
    [
      newTaskDrafts,
      props.browserAutomationClient,
      props.onClosePane,
      props.workspace,
      stopsOwnShell,
    ],
  );
  // A terminal tab closed from a pane's row of tabs stops its shell as the
  // pane's own close does, asking first while a program runs in it; closing
  // it there left the shell running with nothing able to reach it.
  const onCloseContentTab = props.onCloseContentTab;
  const closeContentTab = useCallback(
    async (paneId: PaneId, tabId: WorkspaceTab["id"]) => {
      const entry = props.contentTabs
        ?.get(paneId)
        ?.find((candidate) => String(candidate.id) === String(tabId));
      if (!(await stopsOwnShell(entry))) return;
      onCloseContentTab?.(paneId, tabId);
    },
    [onCloseContentTab, props.contentTabs, stopsOwnShell],
  );

  const activePaneId = props.workspace.activePaneIds[props.mode];
  const activeSurface = findPaneInLayout(props.layout, activePaneId)?.surface;
  // The offer is said in the pill of the active pane's composer when it has
  // one; a Browser or Canvas tab, a composer still loading, or no pane at all
  // has none, and it is a notice in the window's stack instead.
  const inlineNotice =
    activeSurface !== undefined &&
    (activeSurface.kind === "draft-thread" || offersThreadComposer(activeSurface));
  const noticeStack = useContext(WindowNoticeStackContext);
  const contextOffer =
    props.crossContextOffer === undefined
      ? undefined
      : crossContextNotice({
          message: props.crossContextOffer.message,
          onDismiss: props.onDismissCrossContextOffer,
          onOpenInNewWindow: props.crossContextOffer.canOpenInNewWindow
            ? props.onOpenCrossContextInNewWindow
            : undefined,
        });
  const contextToast = () =>
    props.crossContextOffer === undefined ? null : (
      <CrossContextToast
        message={props.crossContextOffer.message}
        stack={noticeStack}
        {...(props.onDismissCrossContextOffer === undefined
          ? {}
          : { onDismiss: props.onDismissCrossContextOffer })}
        {...(props.onOpenCrossContextInNewWindow === undefined ||
        !props.crossContextOffer.canOpenInNewWindow
          ? {}
          : { onOpenInNewWindow: props.onOpenCrossContextInNewWindow })}
      />
    );
  const contextProjectId = props.workspace.contextByMode[props.mode].projectId ?? undefined;
  // A thread started without a Project says so in its header as it does in the
  // sidebar, never the name of the folder Octant made for it.
  const projectNamesById = useMemo(
    () => projectNamesWithNoProject(props.projects),
    [props.projects],
  );
  const contextProjectName = projectNamesById.get(String(contextProjectId));
  // Test doubles hand the view a controller with no navigation at all; the
  // header then simply shows no facts rather than refusing to render.
  const checkoutThreadNavigation = props.checkoutThreadController.navigation ?? [];
  const paneFactsByThreadId = useMemo(() => {
    const facts = new Map<string, PaneFacts>();
    for (const item of checkoutThreadNavigation) {
      const summary = item.pullRequestSummaries?.items[0];
      const projectName = projectNamesById.get(String(item.projectId));
      if (summary === undefined && projectName === undefined) continue;
      facts.set(String(item.threadId), {
        ...(summary === undefined ? {} : { pullRequest: summary }),
        ...(projectName === undefined ? {} : { projectName, projectId: String(item.projectId) }),
      });
    }
    return facts;
  }, [checkoutThreadNavigation, projectNamesById]);

  const scenery = useContext(SceneryContext);
  const startOnly = onlyStartScreens(props.layout);
  useOpenStage(startOnly && props.hidden !== true);
  const keptViews = useWorkspaceViewStore(
    workspaceContentStorageKey(
      props.projectServerUrl ?? globalThis.location?.origin ?? "",
      props.workspace.windowId,
    ),
    JSON.stringify(props.workspace.contextByMode[props.mode]),
  );
  const continuityScreen = useMemo(() => {
    const host = props.workspace.contextByMode[props.mode].host;
    const bridge =
      host === "local" &&
      props.hostBridge?.getPrivateListenerStatus !== undefined &&
      props.hostBridge.getRemoteDeviceInventory !== undefined
        ? {
            getPrivateListenerStatus: props.hostBridge.getPrivateListenerStatus,
            getRemoteDeviceInventory: props.hostBridge.getRemoteDeviceInventory,
          }
        : undefined;
    return {
      hostLabel:
        props.hosts?.find((item) => String(item.hostId) === String(host))?.displayName ??
        (host === "local" ? "This computer" : String(host)),
      screenLabel: "This workspace window",
      ...(bridge === undefined ? {} : { bridge }),
    };
  }, [props.mode, props.workspace.contextByMode, props.hosts, props.hostBridge]);
  return (
    <TranscriptFindSeedContext value={props.revealTurn}>
      <WorkspaceViewStateContext.Provider value={keptViews}>
        <ContinuityScreenContext.Provider value={continuityScreen}>
          <TabActivationProvider
            {...(props.tabActivation === undefined ? {} : { registry: props.tabActivation })}
          >
            <main
              className="workspace"
              hidden={props.hidden}
              inert={props.hidden || undefined}
              {...(props.welcomeGround === true && startOnly
                ? { "data-octant-start-only": "true" }
                : {})}
              {...(scenery === undefined ? {} : { "data-octant-scenery": "true" })}
            >
              <StageScenery layout={props.layout} />
              {inlineNotice ? null : contextToast()}
              <SplitWorkspace
                key={JSON.stringify(props.workspace.contextByMode[props.mode])}
                {...(props.contentTabs === undefined ? {} : { contentTabs: props.contentTabs })}
                {...(props.onActivateContentTab === undefined
                  ? {}
                  : { onActivateContentTab: props.onActivateContentTab })}
                {...(props.onKeepContentTab === undefined
                  ? {}
                  : { onKeepContentTab: props.onKeepContentTab })}
                {...(props.onArrangeSideBySide === undefined
                  ? {}
                  : { onArrangeSideBySide: props.onArrangeSideBySide })}
                {...(props.onCloseContentTab === undefined
                  ? {}
                  : {
                      onCloseContentTab: (paneId: PaneId, tabId: WorkspaceTab["id"]) =>
                        void closeContentTab(paneId, tabId),
                    })}
                {...(contextProjectName === undefined
                  ? {}
                  : {
                      contextLabel: contextProjectName,
                      contextProjectId: String(contextProjectId),
                    })}
                projectNamesById={projectNamesById}
                {...(props.environmentNames === undefined
                  ? {}
                  : { environmentNames: props.environmentNames })}
                paneFactsByThreadId={paneFactsByThreadId}
                drag={props.drag}
                layout={props.layout}
                mode={props.mode}
                onActivatePane={props.onActivatePane}
                onClearFocus={props.onClearFocus}
                onClosePane={(paneId) => void closePane(paneId)}
                onCommitResize={props.onCommitResize}
                onFocus={props.onFocus}
                {...(props.onSelectPullRequest === undefined
                  ? {}
                  : { onSelectPullRequest: props.onSelectPullRequest })}
                onPreviewResize={props.onPreviewResize}
                onSplitPane={props.onSplitPane}
                {...(props.threadMenuItems === undefined
                  ? {}
                  : { threadMenuItems: props.threadMenuItems })}
                {...(props.threadHeader === undefined ? {} : { threadHeader: props.threadHeader })}
                projectViews={(surface) => projectViewsFor(surface, props)}
                activePaneId={props.workspace.activePaneIds[props.mode]}
                {...(props.focusedPaneId === undefined
                  ? {}
                  : { focusedPaneId: props.focusedPaneId })}
                renderSurface={(surface, paneId) => (
                  <FollowUpSuggestionContext value={followUpOffersFor(surface)}>
                    <PaneSideTasks sideTaskNavigationRevision={props.sideTaskNavigationRevision}>
                      <PaneSubagents props={props} surface={surface}>
                        <PaneThreadCards
                          props={props}
                          surface={surface}
                          active={paneId === activePaneId}
                        >
                          <ComposerNoticeProvider
                            fallback={contextToast}
                            value={
                              paneId === activePaneId && inlineNotice ? contextOffer : undefined
                            }
                          >
                            <ComposerContextMeterGate
                              enabled={
                                offersThreadComposer(surface)
                                  ? paneId === props.workspace.activePaneIds[props.mode]
                                  : undefined
                              }
                            >
                              <SurfaceLinkActionsProvider
                                {...(props.hostBridge === undefined
                                  ? {}
                                  : { hostBridge: props.hostBridge })}
                                {...(props.onOpenLink === undefined
                                  ? {}
                                  : { onOpenLink: props.onOpenLink })}
                                {...(props.onOpenCitedFile === undefined
                                  ? {}
                                  : { onOpenCitedFile: props.onOpenCitedFile })}
                                paneId={paneId}
                                surface={surface}
                              >
                                <TaskAccessContext value={taskAccessFor(surface, props)}>
                                  <OutsideContentProvider
                                    thread={outsideContentFor(surface, props.contextClient)}
                                  >
                                    <TerminalTabCloseContext
                                      value={
                                        surface.kind === "code-terminal"
                                          ? () => void closePane(paneId)
                                          : undefined
                                      }
                                    >
                                      <DocumentPaneActive
                                        value={
                                          paneIsActive(props, paneId) &&
                                          offersThreadComposer(surface)
                                        }
                                      >
                                        {onWelcomeGround(
                                          surface,
                                          props.welcomeGround === true,
                                          renderTab(
                                            surface,
                                            props,
                                            paneId,
                                            canvasContext,
                                            newTaskDrafts,
                                          ),
                                        )}
                                      </DocumentPaneActive>
                                    </TerminalTabCloseContext>
                                  </OutsideContentProvider>
                                </TaskAccessContext>
                              </SurfaceLinkActionsProvider>
                            </ComposerContextMeterGate>
                          </ComposerNoticeProvider>
                        </PaneThreadCards>
                      </PaneSubagents>
                    </PaneSideTasks>
                  </FollowUpSuggestionContext>
                )}
                {...(props.liveThreadTitles === undefined
                  ? {}
                  : { liveThreadTitles: props.liveThreadTitles })}
                {...(props.canvasRevisionsById === undefined
                  ? {}
                  : { canvasRevisionsById: props.canvasRevisionsById })}
                {...(props.providerByThreadId === undefined
                  ? {}
                  : { providerByThreadId: props.providerByThreadId })}
                {...(props.runningThreadIds === undefined
                  ? {}
                  : { runningThreadIds: props.runningThreadIds })}
                {...(props.waitingThreadAsks === undefined
                  ? {}
                  : { waitingThreadAsks: props.waitingThreadAsks })}
                {...(props.endedThreadStates === undefined
                  ? {}
                  : { endedThreadStates: props.endedThreadStates })}
                {...(props.showProviderIcons === undefined
                  ? {}
                  : { showProviderIcons: props.showProviderIcons })}
                totalWorkspacePaneCount={Object.values(props.workspace.layouts).reduce(
                  (count, layout) => count + countPanes(layout),
                  0,
                )}
                showSinglePaneHeader={singlePaneSurfaceNeedsHeader(activeSurface)}
              />
            </main>
          </TabActivationProvider>
        </ContinuityScreenContext.Provider>
      </WorkspaceViewStateContext.Provider>
    </TranscriptFindSeedContext>
  );
}

/** New thread in a mode, in the Project its draft was started in, else the window's own. */
function newThreadTab(
  props: Pick<WorkspaceViewProps, "draftProjectSelection" | "projects" | "workspace">,
  mode: ThreadRoute,
  id: WorkspaceTab["id"],
): Extract<WorkspaceTab, { readonly kind: "draft-thread" }> {
  const contextProjectId = props.workspace.contextByMode[mode].projectId;
  const contextProject =
    contextProjectId === undefined
      ? undefined
      : props.projects.find((candidate) => String(candidate.id) === String(contextProjectId));
  const projectId =
    props.draftProjectSelection?.[mode] ??
    (isScratchProject(contextProject) ? undefined : contextProjectId) ??
    undefined;
  return {
    kind: "draft-thread",
    id,
    mode,
    title: "New thread",
    ...(projectId === undefined ? {} : { projectId }),
  };
}

/**
 * The start screens sit on the theme's ground; every other surface paints
 * its own. The ground itself is one layer in the window frame (see
 * `ShellFrame`), and it is shown only while every pane holds a start screen:
 * a thread beside one paints its own fill over it. The stage exists only while
 * a ground is configured, so a person who chose "None" keeps the exact page
 * they had. A landscape is the stage's own (`StageScenery`) and needs none.
 */
function onWelcomeGround(surface: WorkspaceTab, hasGround: boolean, content: ReactNode) {
  if (!hasGround) return content;
  if (surface.kind !== "welcome" && surface.kind !== "draft-thread") return content;
  return (
    <div className="welcome-stage" data-octant-welcome-stage>
      {content}
    </div>
  );
}

/**
 * Binds the pane's links to the thread the pane shows. The in-app open exists
 * only where a Browser surface can be authorized — a folder or checkout thread — so
 * Chat and context-free surfaces offer the external open and copy alone.
 */
function SurfaceLinkActionsProvider(props: {
  readonly children: ReactNode;
  readonly hostBridge?: OctantHostBridge;
  readonly onOpenLink?: WorkspaceViewProps["onOpenLink"];
  /** A checkout thread's terminal opens a printed path in the thread's Files tab. */
  readonly onOpenCitedFile?: WorkspaceViewProps["onOpenCitedFile"];
  readonly paneId: PaneId;
  readonly surface: WorkspaceTab;
}) {
  const threadId =
    "threadId" in props.surface && props.surface.threadId !== undefined
      ? String(props.surface.threadId)
      : undefined;
  const mode =
    "mode" in props.surface &&
    (props.surface.mode === THREAD_ROUTE.folder || props.surface.mode === THREAD_ROUTE.checkout)
      ? props.surface.mode
      : undefined;
  const value = useMemo(() => {
    const openExternal = (url: string) => openExternalUrl(props.hostBridge, url);
    if (props.onOpenLink === undefined || threadId === undefined || mode === undefined) {
      return { openExternal };
    }
    const onOpenLink = props.onOpenLink;
    const paneId = props.paneId;
    const thread = threadId;
    const threadMode = mode;
    return {
      openExternal,
      openInApp: (url: string) => onOpenLink({ threadId: thread, mode: threadMode, paneId, url }),
    };
  }, [props.hostBridge, props.onOpenLink, props.paneId, threadId, mode]);
  const onOpenCitedFile = props.onOpenCitedFile;
  const terminalThreadId =
    props.surface.kind === "code-terminal" ? props.surface.threadId : undefined;
  const fileActions = useMemo(
    () =>
      onOpenCitedFile === undefined || terminalThreadId === undefined
        ? undefined
        : {
            openCitedFile: (file: CitedFile) =>
              onOpenCitedFile(String(terminalThreadId), file, THREAD_ROUTE.checkout),
          },
    [onOpenCitedFile, terminalThreadId],
  );
  return (
    <MarkdownLinkActionsContext.Provider value={value}>
      <MarkdownFileActionsContext.Provider value={fileActions}>
        {props.children}
      </MarkdownFileActionsContext.Provider>
    </MarkdownLinkActionsContext.Provider>
  );
}

/**
 * A thread's suggestions come from the host that runs it; a pane showing a
 * thread on another host has no local offer to show.
 */
/**
 * The follow-up offers each thread's surfaces read, kept the same object across
 * renders. A fresh object every render re-rendered every reader of the context,
 * which put a commit in the thread pane on streamed events. The latest `onCreated` is always the one called.
 */
function useStableFollowUpOffers(host: WorkspaceViewProps["followUpSuggestions"]) {
  const latestHost = useRef(host);
  latestHost.current = host;
  const cache = useRef(new Map<string, ComposerOffers>());
  return (surface: WorkspaceTab): ComposerOffers | undefined => {
    const fresh = followUpSuggestionsFor(surface, host);
    if (fresh === undefined) return undefined;
    const key = `${fresh.threadId}:${fresh.mode}`;
    const cached = cache.current.get(key);
    if (
      cached !== undefined &&
      cached.client === fresh.client &&
      cached.sideTaskClient === fresh.sideTaskClient &&
      cached.finishedReceiptClient === fresh.finishedReceiptClient
    ) {
      return cached;
    }
    const offers: ComposerOffers = {
      ...fresh,
      onCreated: (input) => latestHost.current?.onCreated(input),
    };
    cache.current.set(key, offers);
    return offers;
  };
}

function followUpSuggestionsFor(
  surface: WorkspaceTab,
  host: WorkspaceViewProps["followUpSuggestions"],
): ComposerOffers | undefined {
  if (host === undefined || !offersThreadComposer(surface)) return undefined;
  if ("hostId" in surface && surface.hostId !== undefined) return undefined;
  if (!("threadId" in surface)) return undefined;
  return { ...host, threadId: String(surface.threadId), mode: surface.mode };
}

/**
 * The thread whose outside-content mark the composer's notice reads. A pane
 * showing a thread on another host has no local mark to show.
 */
function outsideContentFor(
  surface: WorkspaceTab,
  client: ContextClient | undefined,
): OutsideContentThread | undefined {
  if (client === undefined || !offersThreadComposer(surface)) return undefined;
  if ("hostId" in surface && surface.hostId !== undefined) return undefined;
  if (!("threadId" in surface)) return undefined;
  return { client, mode: surface.mode, threadId: String(surface.threadId) };
}

function taskAccessFor(
  surface: WorkspaceTab,
  props: WorkspaceViewProps,
): TaskAccessContextValue | undefined {
  const thread = outsideContentFor(surface, props.contextClient);
  if (thread === undefined || thread.mode === THREAD_ROUTE.text) return undefined;
  try {
    return {
      client: thread.client,
      ...(props.sandboxRestrictionsClient === undefined
        ? {}
        : { sandboxRestrictionsClient: props.sandboxRestrictionsClient }),
      subject: decodeContextSubjectRef({
        aggregateType: THREAD_STREAM_BY_ROUTE[thread.mode],
        aggregateId: thread.threadId,
      }),
      ...(props.onOpenProviderSettings === undefined
        ? {}
        : { onOpenProviders: props.onOpenProviderSettings }),
      ...(props.onOpenReviewerSettings === undefined
        ? {}
        : { onOpenAccess: props.onOpenReviewerSettings }),
      ...(props.onOpenSandboxRestrictionsSettings === undefined
        ? {}
        : {
            onOpenSandboxRestrictions: () =>
              props.onOpenSandboxRestrictionsSettings?.({
                kind: "session",
                threadId: thread.threadId,
              }),
          }),
      ...(props.onOpenProtectedFilesSettings === undefined
        ? {}
        : { onOpenProtectedFiles: props.onOpenProtectedFilesSettings }),
    };
  } catch {
    return undefined;
  }
}

/**
 * One read of a thread's subagents for its whole pane, so the composer's tray,
 * the children's requests above it and the rows under each turn share it
 * rather than each polling the host.
 */
function PaneSubagents(props: {
  readonly surface: WorkspaceTab;
  readonly props: WorkspaceViewProps;
  readonly children: ReactNode;
}) {
  const client = props.props.agentRunClient;
  if (
    client === undefined ||
    !offersThreadComposer(props.surface) ||
    !("threadId" in props.surface)
  ) {
    return <>{props.children}</>;
  }
  return (
    <ThreadSubagentsProvider
      client={client}
      onOpenSubagent={props.props.onOpenSubagent}
      threadId={String(props.surface.threadId)}
    >
      {props.children}
    </ThreadSubagentsProvider>
  );
}

/**
 * The harness cards read this window's host, so a pane showing a thread on
 * another host has no local session to show.
 */
function onOwnHost(surface: WorkspaceTab): boolean {
  return !("hostId" in surface) || surface.hostId === undefined;
}

/**
 * What a thread's pane hands its view: the cards that ask, for the stack above
 * the composer, and what the composer keeps inside it, around one read of a
 * harness thread's session that both share. That read happens only while one
 * of them shows, so a thread still loading asks for nothing.
 */
function PaneThreadCards(props: {
  readonly active: boolean;
  readonly surface: WorkspaceTab;
  readonly props: WorkspaceViewProps;
  readonly children: ReactNode;
}) {
  const { surface } = props;
  const opening = [
    String(surface.id),
    "threadId" in surface ? String(surface.threadId) : "",
    props.props.threadsCovered === true ? "covered" : "shown",
  ].join(":");
  const cards = (
    <ThreadOpeningContext value={opening}>
      <ThreadAsksContext value={threadAsksFor(surface, props.props, props.active)}>
        <ComposerSubagentsContext value={subagentsTrayFor(surface, props.props)}>
          {props.children}
        </ComposerSubagentsContext>
      </ThreadAsksContext>
    </ThreadOpeningContext>
  );
  if (!onOwnHost(surface))
    return <PhoneContinuationContext value={undefined}>{cards}</PhoneContinuationContext>;
  const client = props.props.nativeHarnessClient;
  if (client === undefined || !offersThreadComposer(surface) || !("threadId" in surface)) {
    return cards;
  }
  const threadId = String(surface.threadId);
  return (
    <ThreadHarnessSession
      client={client}
      running={props.props.runningThreadIds?.has(threadId) === true}
      threadId={threadId}
      waiting={props.props.waitingThreadAsks?.has(threadId) === true}
      {...(props.props.projectServerUrl === undefined
        ? {}
        : { serverUrl: props.props.projectServerUrl })}
      {...(props.props.projectWindowCapability === undefined
        ? {}
        : { windowCapability: props.props.projectWindowCapability })}
    >
      {cards}
    </ThreadHarnessSession>
  );
}

/**
 * What the stack above the composer of a pane that shows a Chat, Work, or Code
 * thread adds after the thread view's own cards: the agent's own approval (or
 * a Work agent's own question), what a worker asked, a coordinator's workers'
 * requests, and the thread's children's requests. Each waits on the person, so none is drawn
 * inside the composer.
 */
function threadAsksFor(
  surface: WorkspaceTab,
  props: WorkspaceViewProps,
  active: boolean,
): ReactNode {
  if (!offersThreadComposer(surface)) return null;
  const threadId = String(surface.threadId);
  const ownHost = onOwnHost(surface);
  const harness =
    props.nativeHarnessClient === undefined || !ownHost ? null : <ThreadHarnessAsks />;
  const escalations = ownHost ? workerEscalationsFor(surface, props) : null;
  const workerRequests = ownHost ? coordinatorWorkerRequestsFor(surface, threadId, props) : null;
  const childRequests =
    props.agentRunClient === undefined || props.nativeHarnessClient === undefined ? null : (
      <ThreadChildRunRequests
        client={props.nativeHarnessClient}
        {...(props.onOpenSubagent === undefined ? {} : { onOpenSubagent: props.onOpenSubagent })}
        threadId={threadId}
      />
    );
  // Environment opens for the active pane only.
  const moveCards = !ownHost ? null : (
    <ThreadMoveRequestCards
      onReviewMove={active ? props.onReviewMove : undefined}
      serverUrl={props.projectServerUrl ?? globalThis.location.origin}
      thread={{
        mode: surface.mode,
        threadId,
      }}
      {...(props.projectWindowCapability === undefined
        ? {}
        : { windowCapability: props.projectWindowCapability })}
    />
  );
  if (
    harness === null &&
    escalations === null &&
    workerRequests === null &&
    childRequests === null &&
    moveCards === null
  ) {
    return null;
  }
  // While a card's code loads the stack draws nothing for it, rather than
  // the whole thread view falling back to its loading state.
  return (
    <Suspense fallback={null}>
      {harness}
      {escalations}
      {workerRequests}
      {childRequests}
      {moveCards}
    </Suspense>
  );
}

/**
 * What the composer of a pane that shows a text, folder or checkout thread keeps
 * inside it, none of which asks: a harness lead's notes for its running turn
 * and its restart notice. Subagents live in Environment's Session group, and
 * waiting requests float above the composer.
 */
function subagentsTrayFor(surface: WorkspaceTab, props: WorkspaceViewProps): ReactNode {
  if (!offersThreadComposer(surface)) return null;
  if (props.nativeHarnessClient === undefined || !onOwnHost(surface)) return null;
  return <ThreadHarnessNotes />;
}

/**
 * The threads a coordinator directs as the window's thread list names them, with the
 * action that opens one, or undefined for any other thread. Reading them from
 * the window's list means a worker this window cannot see is never listed.
 */
function coordinatorWorkersFor(
  threadId: string,
  props: WorkspaceViewProps,
):
  | {
      readonly workers: ReadonlyArray<CoordinatorWorker>;
      readonly onOpenWorker: (worker: CoordinatorWorker) => void;
    }
  | undefined {
  // A partial controller (tests, an early render) may hold no navigation yet.
  const threads = props.checkoutThreadController.navigation ?? [];
  const coordinator = threads.find((thread) => String(thread.threadId) === threadId);
  if (coordinator?.coordinator !== true) return undefined;
  const workers = threads.filter((thread) => directsThread(threadId, thread));
  if (workers.length === 0) return undefined;
  return {
    workers: workers.map((thread) => ({ threadId: String(thread.threadId), title: thread.title })),
    onOpenWorker: (worker) => {
      const thread = workers.find((candidate) => String(candidate.threadId) === worker.threadId);
      if (thread !== undefined)
        props.onOpenCheckoutThread(thread.threadId, thread.title, thread.projectId);
    },
  };
}

/**
 * A coordinator's workers for its Workers panel and transcript cards, from the
 * window's checkout thread list, or undefined for any other thread. Like the
 * request rows, only a thread on this window's host reads them.
 */
function coordinatorWorkersSourceFor(
  tab: WorkspaceTab,
  props: WorkspaceViewProps,
): CoordinatorWorkersSource | undefined {
  if (tab.kind !== "thread" || tab.mode !== THREAD_ROUTE.checkout) return undefined;
  if ("hostId" in tab && tab.hostId !== undefined) return undefined;
  const threads = props.checkoutThreadController.navigation ?? [];
  const coordinator = threads.find((thread) => String(thread.threadId) === String(tab.threadId));
  if (coordinator?.coordinator !== true && coordinator?.projectConversation !== true) {
    return undefined;
  }
  const groups = props.checkoutProviderGroups ?? props.draftProviderGroups ?? [];
  const handBack = props.onHandBackCheckoutThreads;
  return {
    rows: coordinatorWorkerRows(threads, String(tab.threadId), (thread) =>
      thread.modelId === undefined
        ? "Model unknown"
        : modelDisplayName(groups, {
            providerInstanceId: thread.providerInstanceId,
            modelId: thread.modelId,
          }),
    ).map((row) =>
      String(row.projectId) === String(coordinator.projectId)
        ? row
        : {
            ...row,
            projectName:
              props.projects.find(({ id }) => String(id) === String(row.projectId))?.name ??
              "another Project",
          },
    ),
    homeProjectId: String(coordinator.projectId),
    ...(handBack === undefined
      ? {}
      : { onHandBack: (threadId: string) => handBack([decodeThreadId(threadId)]) }),
    onOpenWorker: (threadId) => {
      const thread = threads.find((candidate) => String(candidate.threadId) === threadId);
      if (thread !== undefined)
        props.onOpenCheckoutThread(thread.threadId, thread.title, thread.projectId);
    },
  };
}

function WorkerEscalations({
  controllers,
  ...props
}: Omit<ComponentProps<typeof WorkerEscalationCards>, "asked"> & {
  readonly controllers: WorkspaceViewProps["checkoutThreadControllers"];
}) {
  const asked = useShownCheckoutThreadController(controllers, props.threadId)?.providerRequests;
  return <WorkerEscalationCards {...props} asked={asked} />;
}

/** What a coordinator's worker asked, in the worker's own stack; no other thread asks this way. */
function workerEscalationsFor(surface: WorkspaceTab, props: WorkspaceViewProps): ReactNode {
  if (
    surface.kind !== "thread" ||
    surface.mode !== THREAD_ROUTE.checkout ||
    props.workerRequestSource === undefined
  )
    return null;
  const thread = (props.checkoutThreadController.navigation ?? []).find(
    (candidate) => String(candidate.threadId) === String(surface.threadId),
  );
  if (thread?.coordinatorThreadId === undefined && thread?.directorThreadId === undefined)
    return null;
  return (
    <WorkerEscalations
      controllers={props.checkoutThreadControllers}
      key={String(surface.threadId)}
      source={props.workerRequestSource}
      threadId={surface.threadId}
    />
  );
}

/**
 * The stack above a coordinator's composer lists its workers' requests beside
 * its child runs' (docs/design/coordinator-threads.md#questions-and-approvals).
 */
function coordinatorWorkerRequestsFor(
  surface: WorkspaceTab,
  threadId: string,
  props: WorkspaceViewProps,
): ReactNode {
  if (
    surface.kind !== "thread" ||
    surface.mode !== THREAD_ROUTE.checkout ||
    props.workerRequestSource === undefined
  )
    return null;
  const coordinator = coordinatorWorkersFor(threadId, props);
  if (coordinator === undefined) return null;
  return (
    <CoordinatorWorkerRequests
      source={props.workerRequestSource}
      workers={coordinator.workers}
      onOpenWorker={coordinator.onOpenWorker}
    />
  );
}

/**
 * The same requests as rows at the end of the coordinator's transcript, each
 * answered in place (docs/design/coordinator-threads.md#questions-and-approvals).
 * Like the card above the composer, only a thread on this window's host reads
 * them.
 */
function coordinatorWorkerAsksFor(tab: WorkspaceTab, props: WorkspaceViewProps): ReactNode {
  if (
    tab.kind !== "thread" ||
    tab.mode !== THREAD_ROUTE.checkout ||
    props.workerRequestSource === undefined
  )
    return undefined;
  if ("hostId" in tab && tab.hostId !== undefined) return undefined;
  const coordinator = coordinatorWorkersFor(String(tab.threadId), props);
  if (coordinator === undefined) return undefined;
  return (
    <Suspense fallback={null}>
      <CoordinatorWorkerAskRows
        source={props.workerRequestSource}
        workers={coordinator.workers}
        onOpenWorker={coordinator.onOpenWorker}
      />
    </Suspense>
  );
}

function offersThreadComposer(
  surface: WorkspaceTab,
): surface is Extract<WorkspaceTab, { kind: "thread" }> {
  return surface.kind === "thread";
}

/** The offer to open a thread of another Project, as the active composer's message. */
function crossContextNotice(offer: {
  readonly message: string;
  readonly onDismiss: (() => void) | undefined;
  readonly onOpenInNewWindow: (() => void) | undefined;
}): ComposerNoticeItem {
  return {
    key: "cross-context",
    tone: "warning",
    title: CROSS_CONTEXT_TITLE,
    text: offer.message,
    ...(offer.onOpenInNewWindow === undefined
      ? {}
      : {
          action: (
            <OctantButton
              onClick={offer.onOpenInNewWindow}
              size="sm"
              type="button"
              variant="secondary"
            >
              Open in new window
            </OctantButton>
          ),
        }),
    ...(offer.onDismiss === undefined ? {} : { onDismiss: offer.onDismiss }),
  };
}

const CROSS_CONTEXT_TITLE = "That Project is not open here";

function CrossContextToast(props: {
  readonly message: string;
  readonly onDismiss?: () => void;
  readonly onOpenInNewWindow?: () => void;
  readonly stack: HTMLElement | null;
}) {
  const onOpenInNewWindow = props.onOpenInNewWindow;
  const notice = (
    <OctantToast
      {...(onOpenInNewWindow === undefined
        ? {}
        : { action: { label: "Open in new window", onSelect: onOpenInNewWindow } })}
      detail={props.message}
      lasting
      onDismiss={props.onDismiss ?? (() => undefined)}
      title={CROSS_CONTEXT_TITLE}
      tone="warning"
    />
  );
  return props.stack === null ? notice : createPortal(notice, props.stack);
}

function countPanes(layout: WorkspaceLayoutNode): number {
  return layout.kind === "pane" ? 1 : countPanes(layout.first) + countPanes(layout.second);
}

function renderTab(
  tab: WorkspaceTab,
  props: WorkspaceViewProps,
  paneId: PaneId,
  canvasContext: {
    readonly clearCanvasSelections: () => void;
    readonly pendingCanvasSelections: ReadonlyArray<CanvasContextSelection>;
    readonly onAttachCanvasContext: (selection: CanvasContextSelection) => void;
    readonly onRemoveCanvasSelection: (selectionId: CanvasContextSelectionId) => void;
  },
  drafts: NewTaskDrafts | undefined,
): React.ReactNode {
  const openProviderSettings = props.onOpenProviderSettings ?? props.onOpenSettings;
  if (
    tab.kind === "code-pr" &&
    tab.threadId === undefined &&
    tab.pullRequest !== undefined &&
    props.renderThreadPullRequest !== undefined
  ) {
    return props.renderThreadPullRequest({ pullRequest: tab.pullRequest });
  }
  if (isCodeWorkspaceTab(tab)) {
    const navRow = props.checkoutThreadController.navigation?.find(
      (item) => String(item.threadId) === String(tab.threadId),
    );
    const linkedKeys = new Set(
      (navRow?.pullRequestSummaries?.items ?? []).map((item) =>
        pullRequestCatalogKey(
          item.identity.repositoryOwner,
          item.identity.repositoryName,
          item.identity.number,
        ),
      ),
    );
    const prThreadScope = {
      threadId: tab.threadId,
      ...(navRow?.projectId === undefined ? {} : { projectId: navRow.projectId }),
      linkedKeys,
    };
    return (
      <PullRequestThreadScopeContext.Provider value={prThreadScope}>
        <CheckoutThreadTabSurface
          controllers={props.checkoutThreadControllers}
          key={tab.id}
          tab={tab}
          moveServer={
            threadMoveEnvironmentFor(props, THREAD_ROUTE.checkout).isThisComputer &&
            tab.kind === "thread" &&
            tab.mode === THREAD_ROUTE.checkout
              ? props.projectServerUrl
              : undefined
          }
          moveCapability={props.projectWindowCapability}
        >
          {(controller, transfer) => renderCodeTab(tab, props, paneId, controller, transfer)}
        </CheckoutThreadTabSurface>
      </PullRequestThreadScopeContext.Provider>
    );
  }
  return renderNonCodeTab(tab, props, paneId, canvasContext, openProviderSettings, drafts);
}

/**
 * One Code surface, rendered under its own thread's controller.
 *
 * A tab whose thread has no controller yet says so. Rendering it against
 * another thread's controller is what let one window show a second Code
 * thread the first thread's transcript, checkout, and runtime.
 */
function CheckoutThreadTabSurface(props: {
  readonly controllers: CheckoutThreadControllers;
  readonly tab: ThreadBoundCodeTab;
  readonly moveServer: string | undefined;
  readonly moveCapability: string | undefined;
  readonly children: (
    controller: CheckoutThreadController,
    transfer: ReturnType<typeof usePersonalMove>,
  ) => React.ReactNode;
}) {
  const transfer = usePersonalMove(
    String(props.tab.threadId),
    props.moveServer,
    props.moveCapability,
  );
  const controller = useShownCheckoutThreadController(props.controllers, props.tab.threadId);
  if (controller === undefined) {
    return <OctantEmpty eyebrow="Workspace" state="loading" title="Preparing this thread" />;
  }
  return <>{props.children(controller, transfer)}</>;
}

function FolderThreadDisplayBoundary(props: {
  readonly threadId: string;
  readonly moveServer: string | undefined;
  readonly moveCapability: string | undefined;
  readonly children: (state: {
    readonly transfer: ReturnType<typeof usePersonalMove>;
    readonly displayReady: boolean;
    readonly onDisplayReadyChange: (ready: boolean) => void;
  }) => ReactNode;
}) {
  const [displayReady, setDisplayReady] = useState(false);
  const onDisplayReadyChange = useCallback((ready: boolean) => setDisplayReady(ready), []);
  const transfer = usePersonalMove(props.threadId, props.moveServer, props.moveCapability);
  return <>{props.children({ displayReady, onDisplayReadyChange, transfer })}</>;
}

/**
 * The operation of the last reply to have completed, been interrupted, or
 * failed. A turn sent from this window and one the thread reattached to both
 * end with their reply in one of those states, and a turn still waiting on an
 * approval has not finished editing.
 */
function latestSettledTurn(
  conversation: CheckoutThreadController["conversation"],
): CodeOperationId | undefined {
  return conversation.findLast(
    (message) =>
      message.role === "assistant" &&
      (message.status === "completed" ||
        message.status === "interrupted" ||
        message.status === "failed"),
  )?.operationId;
}

function projectDestinations(
  project: ProjectSummary,
  current: CodeProjectDestination,
  props: WorkspaceViewProps,
) {
  if (
    (project.type !== THREAD_ROUTE.checkout && project.type !== THREAD_ROUTE.folder) ||
    project.lifecycle !== "active" ||
    props.onOpenProjectDestination === undefined
  )
    return null;
  return (
    <ProjectViewsSwitch
      current={current}
      onSelect={(destination) => {
        rememberProjectDestination(project.id, destination);
        if (destination !== current) void props.onOpenProjectDestination?.(project, destination);
      }}
    />
  );
}

/**
 * The Conversation and Overview switch of the Project a pane shows, for
 * the pane's header: its page, or the thread that backs its conversation.
 */
function projectViewsFor(surface: WorkspaceTab, props: WorkspaceViewProps) {
  if (surface.kind === "project") {
    const project = props.projects.find(
      (candidate) => String(candidate.id) === String(surface.projectId),
    );
    return project === undefined || project.type !== surface.mode
      ? null
      : projectDestinations(project, "overview", props);
  }
  if (
    surface.kind === "thread" &&
    surface.mode === THREAD_ROUTE.folder &&
    props.folderProjectConversationIds?.some((id) => String(id) === String(surface.threadId)) ===
      true
  ) {
    const thread = props.folderThreads?.find(
      (candidate) => String(candidate.id) === String(surface.threadId),
    );
    const projectId =
      thread?.projectId ??
      props.folderThreadNavigationRows?.find((row) => row.threadId === String(surface.threadId))
        ?.projectId;
    const project =
      projectId === undefined
        ? undefined
        : props.projects.find((candidate) => String(candidate.id) === String(projectId));
    return project === undefined ? null : projectDestinations(project, "conversation", props);
  }
  if (
    surface.kind !== "thread" ||
    surface.mode !== THREAD_ROUTE.checkout ||
    props.checkoutThreadController.bootstrap?.projectConversationIds?.some(
      (id) => String(id) === String(surface.threadId),
    ) !== true
  )
    return null;
  const project = resolveCodeTabProject(surface, props);
  return project === undefined ? null : projectDestinations(project, "conversation", props);
}

function renderCodeTab(
  tab: ThreadBoundCodeTab,
  props: WorkspaceViewProps,
  paneId: PaneId,
  checkoutThreadController: CheckoutThreadController,
  transfer: ReturnType<typeof usePersonalMove>,
): React.ReactNode {
  const openProviderSettings = props.onOpenProviderSettings ?? props.onOpenSettings;
  if (
    tab.kind === "code-pr" &&
    tab.pullRequest !== undefined &&
    props.renderThreadPullRequest !== undefined
  ) {
    const pullRequest = tab.pullRequest;
    return props.renderThreadPullRequest({
      threadId: tab.threadId,
      pullRequest,
      onUnlink: () => checkoutThreadController.unlinkPullRequest(tab.threadId, pullRequest),
    });
  }
  const project = resolveCodeTabProject(tab, props);
  const browserAutomationClient = props.browserAutomationClient;
  const onOpenSurface = props.onOpenSurface;
  const activeThread =
    checkoutThreadController.activeView !== undefined &&
    String(checkoutThreadController.activeView.thread.id) === String(tab.threadId)
      ? checkoutThreadController.activeView.thread
      : checkoutThreadController.bootstrap?.threads.find(
          (thread) => String(thread.id) === String(tab.threadId),
        );
  const activeCheckout =
    activeThread === undefined
      ? undefined
      : checkoutThreadController.activeView !== undefined &&
          String(checkoutThreadController.activeView.thread.id) === String(tab.threadId)
        ? checkoutThreadController.activeView.checkout
        : checkoutThreadController.bootstrap?.checkouts.find(
            (checkout) => String(checkout.id) === String(activeThread.checkoutId),
          );
  const checkoutAvailability = activeCheckout?.availability;
  // The one shared approval route the workspace's own panes record through;
  // the grant names the exact command the person confirmed.
  const workspaceGitApproval = nativeCodeWorkspaceApprovals(
    props.hostBridge,
    checkoutThreadController.activeView,
  )?.git;
  const providerInstanceId = activeThread?.providerInstanceId;
  const autoReview = autoReviewFor({
    providerInstanceId,
    instances: props.providerController.instances,
    observedByInstance: props.providerController.observedByInstance,
    chosen: chosenAutoReviewer({
      project: project?.type === THREAD_ROUTE.checkout ? project : undefined,
      settings: checkoutThreadController.bootstrap?.settings,
    }),
    shieldModel: checkoutThreadController.bootstrap?.settings.shieldModel,
  });
  const harnessAutoReviewSupported = autoReview?.status === "reviewer" ? true : undefined;
  const strictDefault = resolveStrict({
    project: project?.type === THREAD_ROUTE.checkout ? project : undefined,
    settings: checkoutThreadController.bootstrap?.settings,
  });
  const coordinatorProposals = coordinatorProposalsFor(
    tab,
    props,
    checkoutThreadController,
    project,
  );
  const coordinatorWorkerAsks = coordinatorWorkerAsksFor(tab, props);
  const coordinatorWorkers = coordinatorWorkersSourceFor(tab, props);
  const projectConversation =
    tab.kind === "thread" &&
    tab.mode === THREAD_ROUTE.checkout &&
    props.checkoutThreadController.bootstrap?.projectConversationIds?.includes(tab.threadId) ===
      true;
  if (projectConversation && project?.lifecycle !== "active") {
    return (
      <OctantEmpty
        state="warning"
        title={
          project?.lifecycle === "archived" ? "This Project is archived" : "Project unavailable"
        }
        message={
          project?.lifecycle === "archived"
            ? "Restore the Project to continue its conversation."
            : "Refresh Projects to reopen this conversation."
        }
      />
    );
  }
  const openInPane = (kind: "code-git" | "code-pr", title: string) => {
    props.onOpenCodeSurface(kind, tab.threadId, title);
    window.dispatchEvent(new Event(PANE_TOOL_OPENED_EVENT));
  };
  const openBeside = (id: ThreadId, title: string) => {
    if (project === undefined) return;
    if (props.isNarrow || props.onOpenCodeWorkerBeside === undefined)
      props.onOpenCheckoutThread(id, title, project.id);
    else void props.onOpenCodeWorkerBeside(paneId, id, title, project.id);
  };
  const reportActivity = projectConversation
    ? checkoutThreadController.bootstrap?.activity.find((row) => row.threadId === tab.threadId)
    : undefined;
  const report =
    projectConversation && project !== undefined ? (
      <CodeProjectWork
        key={project.id}
        projectId={project.id}
        conversationId={tab.threadId}
        onRead={props.checkoutThreadController.markProjectReportsRead}
        client={checkoutThreadController.client}
        reportSequence={reportActivity?.projectReportSequence ?? 0}
        reportCount={reportActivity?.projectReportCount ?? 0}
        threads={props.checkoutThreadController.navigation}
        onOpen={(id, title) => props.onOpenCheckoutThread(id, title, project.id)}
        onOpenBeside={openBeside}
        {...(props.onSelectPullRequest === undefined
          ? {}
          : { onSelectPullRequest: props.onSelectPullRequest })}
        {...(checkoutThreadController.bootstrap?.threads === undefined
          ? {}
          : { checkoutThreads: checkoutThreadController.bootstrap.threads })}
        {...(props.octantInstructionsClient === undefined
          ? {}
          : { octantInstructionsClient: props.octantInstructionsClient })}
        {...(props.projectClient === undefined ? {} : { projectClient: props.projectClient })}
        {...(props.nativeHarnessClient === undefined
          ? {}
          : { nativeHarnessClient: props.nativeHarnessClient })}
        modelName={(model) =>
          modelDisplayName(props.checkoutProviderGroups ?? props.draftProviderGroups ?? [], model)
        }
        onSettleWorker={async (workerId) => {
          const worker = checkoutThreadController.bootstrap?.threads.find(
            (candidate) => String(candidate.id) === String(workerId),
          );
          if (worker === undefined) return;
          await checkoutThreadController.execute({
            kind: THREAD_COMMAND.checkout.complete,
            threadId: worker.id,
            expectedVersion: worker.version,
          });
        }}
        brief={{
          startingLabel:
            (checkoutThreadController.bootstrap?.settings.coordinatorStartingByProject?.[
              project.id
            ] ??
              checkoutThreadController.bootstrap?.settings.coordinatorStarting ??
              "start-without-asking") === "propose-for-approval"
              ? "Propose for approval"
              : "Start without asking",
          autoReviewLabel:
            (checkoutThreadController.bootstrap?.settings.coordinatorAutoReviewByProject?.[
              project.id
            ] ??
            checkoutThreadController.bootstrap?.settings.coordinatorAutoReview ??
            false)
              ? "On"
              : "Off",
          ...(props.onOpenOrchestrationSettings === undefined && props.onOpenSettings === undefined
            ? {}
            : {
                onOpenSettings: () =>
                  (props.onOpenOrchestrationSettings ?? props.onOpenSettings)?.(),
              }),
        }}
      />
    ) : undefined;
  const content = (
    <ReadAloudOriginProvider
      origin={{
        label: tab.title,
        ...(tab.kind === "thread" && tab.mode === THREAD_ROUTE.checkout
          ? { onReturn: () => props.onOpenCheckoutThread(tab.threadId, tab.title, project?.id) }
          : {}),
      }}
    >
      <Suspense
        // The spinner is hidden from a screen reader, so the title says it: the
        // tab's name alone read as a state with nothing happening in it.
        fallback={
          <OctantEmpty eyebrow="Workspace" state="loading" title={`Loading ${tab.title}`} />
        }
      >
        <CodeWorkspaceTab
          transfer={transfer}
          {...(props.revealTurn?.mode === THREAD_ROUTE.checkout &&
          String(props.revealTurn.threadId) === String(tab.threadId)
            ? {
                revealOperationId: props.revealTurn.operationId,
                ...(props.onTurnRevealed === undefined
                  ? {}
                  : { onTurnRevealed: props.onTurnRevealed }),
              }
            : {})}
          {...(props.appleToolchainClient === undefined
            ? {}
            : { appleToolchainClient: props.appleToolchainClient })}
          {...(props.extensionClient === undefined
            ? {}
            : { extensionClient: props.extensionClient })}
          {...(props.projectClient === undefined
            ? {}
            : { memoryProposalClient: props.projectClient })}
          {...(props.automationClient === undefined
            ? {}
            : { automationClient: props.automationClient })}
          controller={checkoutThreadController}
          holdAccessNotice={props.checkoutThreadControllers.holdAccessNotice}
          onOpenCheckoutThread={props.onOpenCheckoutThread}
          {...(coordinatorProposals === undefined ? {} : { coordinatorProposals })}
          {...(coordinatorWorkerAsks === undefined ? {} : { coordinatorWorkerAsks })}
          {...(report === undefined ? {} : { projectReport: report })}
          {...(coordinatorWorkers === undefined
            ? {}
            : {
                coordinatorWorkers: projectConversation
                  ? {
                      ...coordinatorWorkers,
                      onOpenBeside: (id: string) => {
                        const worker = props.checkoutThreadController.navigation.find(
                          (thread) => String(thread.threadId) === id,
                        );
                        if (worker !== undefined) openBeside(worker.threadId, worker.title);
                      },
                    }
                  : coordinatorWorkers,
              })}
          {...(props.onNewThreadInProject === undefined
            ? {}
            : { onNewThreadInProject: props.onNewThreadInProject })}
          {...(props.onPinTerminal === undefined ? {} : { onPinTerminal: props.onPinTerminal })}
          {...(props.onOpenSurface === undefined
            ? {}
            : { onOpenBrowser: () => props.onOpenSurface?.("browser", paneId) })}
          {...(props.onOpenReview === undefined
            ? {}
            : {
                onOpenReview: (request?: CodeReviewFileRequest) =>
                  props.onOpenReview?.(tab.threadId, request),
              })}
          {...(props.onOpenCitedFile === undefined
            ? {}
            : {
                onOpenCitedFile: (file: CitedFile) =>
                  props.onOpenCitedFile?.(String(tab.threadId), file, THREAD_ROUTE.checkout),
              })}
          onOpenSurface={(kind, options) =>
            options?.terminalId === undefined
              ? props.onOpenCodeSurface(kind, tab.threadId, codeSurfaceTitle(kind))
              : props.onOpenCodeSurface(
                  kind,
                  tab.threadId,
                  options.title ?? codeSurfaceTitle(kind),
                  options.terminalId,
                  options.program,
                )
          }
          {...(props.onOpenCodeFile === undefined
            ? {}
            : {
                onOpenFile: (relativePath: string) =>
                  props.onOpenCodeFile?.({
                    threadId: tab.threadId,
                    relativePath: relativePath as never,
                  }),
              })}
          tab={tab}
          {...(props.hostBridge === undefined ? {} : { hostBridge: props.hostBridge })}
          {...(props.checkoutProviderGroups === undefined && props.draftProviderGroups === undefined
            ? {}
            : { providerGroups: props.checkoutProviderGroups ?? props.draftProviderGroups })}
          {...(harnessAutoReviewSupported === undefined ? {} : { harnessAutoReviewSupported })}
          strictDefault={strictDefault}
          {...(autoReview === undefined ? {} : { autoReview })}
          {...(project === undefined ? {} : { project })}
          {...(props.projectClient === undefined ? {} : { projectClient: props.projectClient })}
          {...(project?.type === THREAD_ROUTE.checkout && (project.extraFolders ?? []).length > 0
            ? { projectExtraFolders: project.extraFolders?.map((folder) => folder.canonicalRoot) }
            : {})}
          {...(props.canvasClient === undefined ? {} : { canvasClient: props.canvasClient })}
          {...(props.imageGenerationClient === undefined
            ? {}
            : { imageGenerationClient: props.imageGenerationClient })}
          {...(props.serviceOfferClient === undefined
            ? {}
            : { serviceOfferClient: props.serviceOfferClient })}
          {...(props.imageGenerationProfiles === undefined
            ? {}
            : { imageGenerationProfiles: props.imageGenerationProfiles })}
          {...(browserAutomationClient === undefined ? {} : { browserAutomationClient })}
          {...(props.desktopPaneClient === undefined
            ? {}
            : { desktopPaneClient: props.desktopPaneClient })}
          {...(props.onOpenConnectorSettings === undefined
            ? {}
            : { onOpenConnectorSettings: props.onOpenConnectorSettings })}
          {...(props.onOpenImageSettings === undefined
            ? {}
            : { onOpenImageSettings: props.onOpenImageSettings })}
          {...(props.hostId === undefined ? {} : { hostId: props.hostId as HostId })}
          {...(props.projectServerUrl === undefined ? {} : { serverUrl: props.projectServerUrl })}
          {...(props.projectWindowCapability === undefined
            ? {}
            : { windowCapability: props.projectWindowCapability })}
          {...(props.onOpenCanvasReference === undefined
            ? {}
            : { onOpenCanvas: props.onOpenCanvasReference })}
          {...(props.onOpenCanvasInSidebar === undefined
            ? {}
            : { onOpenCanvasInSidebar: props.onOpenCanvasInSidebar })}
          {...(props.onCanvasReferencesObserved === undefined
            ? {}
            : {
                onCanvasReferencesObserved: (
                  threadId: string,
                  cards: ReadonlyArray<CanvasThreadReferenceCard>,
                ) => props.onCanvasReferencesObserved?.(THREAD_ROUTE.checkout, threadId, cards),
              })}
          {...(props.onThreadHandedOff === undefined
            ? {}
            : {
                onThreadHandedOff: (threadId: string, outcome: ThreadHandOffOutcome) =>
                  props.onThreadHandedOff?.(threadId, outcome, THREAD_ROUTE.checkout),
              })}
          {...(openProviderSettings === undefined ? {} : { onOpenSettings: openProviderSettings })}
        />
      </Suspense>
    </ReadAloudOriginProvider>
  );
  const workersPanel =
    coordinatorWorkers === undefined ? null : (
      <CoordinatorWorkersPanelSlot
        coordinatorThreadId={String(tab.threadId)}
        coordinatorTitle={activeThread?.title ?? tab.title}
        {...(project !== undefined &&
        activeThread !== undefined &&
        checkoutThreadController.bootstrap !== undefined &&
        checkoutThreadController.client.previewBranches !== undefined
          ? {
              branchPreview: {
                projectId: project.id,
                projectName: project.name,
                coordinatorThread: activeThread,
                checkoutThreadClient: checkoutThreadController.client,
                threads: checkoutThreadController.bootstrap.threads,
                checkouts: checkoutThreadController.bootstrap.checkouts,
                onOpenThread: (target) => {
                  const found = checkoutThreadController.bootstrap?.threads.find(
                    (candidate) => String(candidate.id) === String(target.threadId),
                  );
                  props.onOpenCheckoutThread(
                    target.threadId,
                    found?.title ?? "Worker",
                    target.projectId,
                  );
                },
              },
            }
          : {})}
        {...(checkoutThreadController.client.readCoordinatorGraph === undefined
          ? {}
          : {
              graphContext: {
                client: checkoutThreadController.client,
                coordinatorThreadId: tab.threadId,
                ...(props.workerRequestSource === undefined
                  ? {}
                  : { pendingRequestSource: props.workerRequestSource }),
                onInspectPartialEdits: (workerId: ThreadId) => {
                  const found = checkoutThreadController.bootstrap?.threads.find(
                    (candidate) => String(candidate.id) === String(workerId),
                  );
                  if (props.onOpenReview !== undefined) {
                    props.onOpenReview(workerId);
                  } else if (project !== undefined) {
                    props.onOpenCheckoutThread(workerId, found?.title ?? "Worker", project.id);
                  }
                },
                onFollowUpWorker: async (workerId: ThreadId, promptText: string) => {
                  const worker = checkoutThreadController.bootstrap?.threads.find(
                    (candidate) => String(candidate.id) === String(workerId),
                  );
                  if (worker === undefined) {
                    throw new Error("Worker details are unavailable.");
                  }
                  const promptRef = await checkoutThreadController.client.putEvidence(
                    worker.id,
                    promptText,
                  );
                  const outcome = await checkoutThreadController.client.executeOperation({
                    kind: "start-provider-turn",
                    operationId: decodeCodeOperationId(globalThis.crypto.randomUUID()),
                    threadId: worker.id,
                    checkoutId: worker.checkoutId,
                    sessionId: decodeProviderSessionId(globalThis.crypto.randomUUID()),
                    prompt: promptRef,
                  });
                  if (outcome.kind === "operation-failed") {
                    throw new Error(outcome.failure.message || "The follow-up was refused.");
                  }
                  if (outcome.kind !== "provider-turn-state" || outcome.state !== "running") {
                    throw new Error(
                      (outcome.kind === "provider-turn-state"
                        ? outcome.failure?.message
                        : undefined) || "The follow-up turn did not start.",
                    );
                  }
                },
              },
            })}
        {...(project === undefined || props.onOpenProjectDestination === undefined
          ? {}
          : {
              onPreviewBranches: () => void props.onOpenProjectDestination?.(project, "overview"),
            })}
        onSelectPullRequest={(row) =>
          row.pullRequest === undefined
            ? undefined
            : props.onSelectPullRequest?.(row.pullRequest.identity)
        }
        source={coordinatorWorkers}
      />
    );
  if (projectConversation && project !== undefined) {
    return (
      <section className="project-conversation">
        {content}
        {workersPanel}
      </section>
    );
  }
  // Auxiliary Code surfaces (terminal, file, diff, tests, …) share the
  // thread rail and Browser/Computer Use preview with the thread tab;
  // mounting them per split pane just repeats the same rail and
  // "Browser is active" card beside every surface of one thread. Git keeps
  // the thread's Environment: opened in the thread's place, it otherwise
  // left the Environment panel beside it empty.
  if ((tab.kind !== "thread" || tab.mode !== THREAD_ROUTE.checkout) && tab.kind !== "code-git") {
    return (
      <CodeWorkspaceErrorBoundary key={tab.id}>
        <div className="checkout-environment checkout-environment--surface">
          <div className="checkout-environment__content">{content}</div>
        </div>
      </CodeWorkspaceErrorBoundary>
    );
  }
  return (
    <CodeWorkspaceErrorBoundary key={tab.id}>
      <ThreadPlanProvider
        {...(props.planClient === undefined ? {} : { client: props.planClient })}
        enabled={checkoutThreadController.conversationHistory === "loaded"}
        threadId={String(tab.threadId)}
      >
        <ThreadActivityPictureInPicture
          enabled={checkoutThreadController.conversationHistory === "loaded"}
          {...(props.browserAutomationClient === undefined
            ? {}
            : { browserClient: props.browserAutomationClient })}
          {...(props.computerUseClient === undefined
            ? {}
            : { computerUseClient: props.computerUseClient })}
          {...(props.hostBridge === undefined ? {} : { hostBridge: props.hostBridge })}
          {...(props.onComputerUseSessionChange === undefined
            ? {}
            : { onComputerUseSessionChange: props.onComputerUseSessionChange })}
          {...threadBrowserReveal(props.onRevealBrowserActivity, paneId, String(tab.threadId))}
          {...threadBrowserPreview(props, paneId, String(tab.threadId))}
          {...threadBrowserPageCards(props, paneId, THREAD_ROUTE.checkout, String(tab.threadId))}
          threadId={tab.threadId as never}
        >
          <Suspense fallback={<OctantEmpty state="loading" title="Loading workspace" />}>
            <CheckoutEnvironment
              active={paneIsActive(props, paneId)}
              threadMove={{ ...threadMoveEnvironmentFor(props, THREAD_ROUTE.checkout), transfer }}
              observe={checkoutThreadController.conversationHistory === "loaded"}
              checkoutAvailability={checkoutAvailability}
              {...(props.environmentDockOpen === undefined
                ? {}
                : { environmentOpen: props.environmentDockOpen })}
              {...(props.agentRunClient === undefined
                ? {}
                : { agentRunClient: props.agentRunClient })}
              {...(props.goalClient === undefined ? {} : { goalClient: props.goalClient })}
              {...(props.shipClient === undefined ? {} : { shipClient: props.shipClient })}
              {...(props.onOpenAgents === undefined ? {} : { onOpenAgents: props.onOpenAgents })}
              {...(props.automationClient === undefined
                ? {}
                : { automationClient: props.automationClient })}
              {...(props.onOpenRoutine === undefined ? {} : { onOpenRoutine: props.onOpenRoutine })}
              {...(activeThread?.coordinator === true ? { coordinator: true } : {})}
              {...worktreeSetupFor(
                props.onOpenWorktrees,
                checkoutThreadController.activeView,
                tab.threadId,
              )}
              {...(props.hostBridge === undefined ? {} : { hostBridge: props.hostBridge })}
              {...(props.openInApplications === undefined
                ? {}
                : { openInApplications: props.openInApplications })}
              {...(project === undefined ? {} : { project })}
              {...(props.onNewThreadInProject === undefined
                ? {}
                : { onNewThreadInProject: props.onNewThreadInProject })}
              {...(project === undefined || props.onNewThreadInProject === undefined
                ? {}
                : {
                    onNewTaskOnBranch: () =>
                      props.onNewThreadInProject?.(project.id, { startFrom: true }),
                  })}
              {...(project === undefined || activeThread === undefined
                ? {}
                : {
                    // The branch actions load on first use, so the first window
                    // load carries none of them.
                    onObserveBranchState: () =>
                      import("../checkout/switchCodeBranch").then((loaded) =>
                        loaded.observeCodeBranchState(
                          checkoutThreadController.client,
                          () => globalThis.crypto.randomUUID(),
                          { threadId: tab.threadId, checkoutId: activeThread.checkoutId },
                        ),
                      ),
                    onPull: () =>
                      import("../checkout/pullCodeBranch").then((loaded) =>
                        loaded.pullCodeBranch(
                          checkoutThreadController.client,
                          activeThread,
                          project,
                          checkoutThreadController.bootstrap?.settings,
                          workspaceGitApproval,
                        ),
                      ),
                    onSwitchBranch: (request) =>
                      import("../checkout/switchCodeBranch").then((loaded) =>
                        loaded.switchCodeBranch(
                          checkoutThreadController.client,
                          () => globalThis.crypto.randomUUID(),
                          { threadId: tab.threadId, checkoutId: activeThread.checkoutId },
                          request,
                          {
                            executionPolicy: activeThread.executionPolicy,
                            ...(workspaceGitApproval === undefined
                              ? {}
                              : { requestApproval: workspaceGitApproval }),
                          },
                        ),
                      ),
                  })}
              {...(project === undefined || props.onRequestMoveToProject === undefined
                ? {}
                : {
                    onMoveToProject: () =>
                      props.onRequestMoveToProject?.({
                        mode: THREAD_ROUTE.checkout,
                        threadId: String(tab.threadId),
                        title: tab.title,
                        projectId: String(project.id),
                        ...(activeThread === undefined
                          ? {}
                          : {
                              providerInstanceId: String(activeThread.providerInstanceId),
                              modelId: String(activeThread.modelId),
                              ...(activeThread.workingFolderId === undefined
                                ? {}
                                : { workingFolderId: String(activeThread.workingFolderId) }),
                            }),
                        ...(activeCheckout === undefined
                          ? {}
                          : {
                              checkoutKind: activeCheckout.kind,
                              checkoutAvailability: activeCheckout.availability,
                            }),
                      }),
                  })}
              {...(activeThread === undefined || activeCheckout?.kind !== "existing-worktree"
                ? {}
                : {
                    onMoveToWorktree: async (branchName) => {
                      const result = await checkoutThreadController.execute({
                        kind: THREAD_COMMAND.checkout.moveToWorktree,
                        threadId: activeThread.id,
                        expectedVersion: activeThread.version,
                        ...(branchName === undefined ? {} : { branchName }),
                      });
                      if (result?.kind !== "thread-moved-to-worktree") {
                        return {
                          status: "refused",
                          message:
                            checkoutThreadController.lastExecuteError.current?.message ??
                            "The move could not be started.",
                        };
                      }
                      return result.outcome.status === "moved"
                        ? { status: "moved", branch: result.outcome.branch }
                        : {
                            status: "refused",
                            message: worktreeMoveRefusalMessage(
                              result.outcome.reason,
                              result.outcome.paths,
                              result.outcome.submodulePaths,
                              result.outcome.nestedRepositoryPaths,
                              result.outcome.workingThreadTitles,
                            ),
                          };
                    },
                  })}
              checkoutKind={activeCheckout?.kind}
              {...(activeThread === undefined || activeCheckout?.kind !== "remote-root"
                ? {}
                : {
                    serverThread: {
                      projectId: activeThread.projectId,
                      checkoutId: activeThread.checkoutId,
                    },
                  })}
              {...(activeThread !== undefined &&
              activeCheckout?.kind === "plain-folder" &&
              props.hostBridge !== undefined
                ? {
                    repositoryControls: {
                      unavailable:
                        activeThread.lifecycle !== "active" ||
                        activeThread.markedDoneAt !== undefined ||
                        activeThread.completedAt !== undefined ||
                        activeCheckout.availability !== "available",
                      client: checkoutThreadController.client,
                      version: activeThread.version,
                      checkoutId: activeCheckout.id,
                      bindingRevisionId: activeThread.bindingRevisionId,
                      bridge: props.hostBridge,
                    },
                  }
                : {})}
              projects={props.projects}
              {...(props.runningThreadIds?.has(String(tab.threadId)) === true ||
              props.waitingThreadAsks?.has(String(tab.threadId)) === true
                ? { threadBusy: true }
                : {})}
              {...(activeThread === undefined
                ? {}
                : { threadPolicy: activeThread.executionPolicy })}
              {...(props.projectClient === undefined ? {} : { projectClient: props.projectClient })}
              {...(props.projectServerUrl === undefined
                ? {}
                : { serverUrl: props.projectServerUrl })}
              {...(props.projectWindowCapability === undefined
                ? {}
                : { windowCapability: props.projectWindowCapability })}
              {...(props.localServerClient === undefined
                ? {}
                : { localServerClient: props.localServerClient })}
              {...(props.githubClient === undefined ? {} : { githubClient: props.githubClient })}
              pullRequestClient={checkoutThreadController.client}
              {...threadPullRequestProps(props, checkoutThreadController, String(tab.threadId))}
              {...(props.onOpenPullRequests === undefined
                ? {}
                : { onOpenPullRequests: props.onOpenPullRequests })}
              {...(props.onSelectPullRequest === undefined
                ? {}
                : {
                    onSelectPullRequest: (row: CodeProjectPullRequestRow) =>
                      props.onSelectPullRequest?.({
                        projectId: row.projectId,
                        repositoryOwner: row.repositoryOwner,
                        repositoryName: row.repositoryName,
                        number: row.number,
                      }),
                  })}
              {...(browserAutomationClient === undefined || onOpenSurface === undefined
                ? {}
                : {
                    onOpenLocalServer: async (target: LocalServerOpenTarget) => {
                      const browserThreadId = tab.threadId as unknown as BrowserThreadId;
                      const contextId = await openDedicatedBrowserContext(
                        browserAutomationClient,
                        browserThreadId,
                        THREAD_ROUTE.checkout,
                        {
                          allowedOrigin: target.allowedOrigin,
                          url: String(target.url),
                          ...(target.acceptsLocalCertificate
                            ? { acceptsLocalCertificate: true }
                            : {}),
                        },
                      );
                      // Named by the context it just created, so this Open gets its
                      // own tab instead of taking over the thread's Browser tab.
                      // The shell recovers a rejected tab mutation rather than
                      // throwing, so only its adoption answer proves the context
                      // gained a close path; without one it is released here and
                      // the Open is reported as the failure it was.
                      const adopted = await onOpenSurface("browser", paneId, contextId);
                      if (adopted) return;
                      await releaseBrowserContext(
                        browserAutomationClient,
                        browserThreadId,
                        contextId,
                      );
                      throw new Error("No Browser tab adopted the context opened for this server.");
                    },
                  })}
              {...(globalThis.navigator?.clipboard === undefined
                ? {}
                : {
                    onCopyLocalServerUrl: (url: string) => navigator.clipboard.writeText(url),
                  })}
              tab={tab}
              latestSettledTurn={
                checkoutThreadController.conversationHistory === "loaded"
                  ? latestSettledTurn(checkoutThreadController.conversation)
                  : undefined
              }
              sources={
                checkoutThreadController.conversationHistory !== "loaded"
                  ? []
                  : [
                      ...new Map(
                        checkoutThreadController.conversation
                          .flatMap((message) => message.attachments ?? [])
                          .map((attachment) => [String(attachment.attachmentId), attachment]),
                      ).values(),
                    ]
              }
              sourceClient={checkoutThreadController.client}
              onOpenGit={() => openInPane("code-git", "Git")}
              onCreatePullRequest={() => openInPane("code-pr", "Pull request")}
              onExecute={checkoutThreadController.execute}
              {...(props.onOpenReview === undefined
                ? {}
                : {
                    onOpenChanges: () => props.onOpenReview?.(tab.threadId),
                    ...(activeThread === undefined
                      ? {}
                      : {
                          onOpenChange: (path: string) =>
                            props.onOpenReview?.(tab.threadId, {
                              checkoutId: activeThread.checkoutId,
                              path,
                            }),
                        }),
                  })}
              {...(props.usageDashboardClient === undefined
                ? {}
                : { usageDashboardClient: props.usageDashboardClient })}
              {...(props.spendCeilingClient === undefined
                ? {}
                : { spendCeilingClient: props.spendCeilingClient })}
              {...(props.pullRequestReviewClient === undefined
                ? {}
                : {
                    pullRequestReviewClient: props.pullRequestReviewClient,
                    ...(props.providerController.snapshot === undefined
                      ? {}
                      : { providerSnapshot: props.providerController.snapshot }),
                  })}
              {...(activeThread?.providerInstanceId === undefined
                ? {}
                : { workerProviderInstanceId: activeThread.providerInstanceId })}
              {...(props.spendCeilingShown === true ? { spendCeilingShown: true } : {})}
              {...(props.onOpenUsageDashboard === undefined
                ? {}
                : { onOpenUsageDashboard: props.onOpenUsageDashboard })}
            >
              {content}
              {workersPanel}
            </CheckoutEnvironment>
          </Suspense>
        </ThreadActivityPictureInPicture>
      </ThreadPlanProvider>
    </CodeWorkspaceErrorBoundary>
  );
}

function renderNonCodeTab(
  tab: WorkspaceTab,
  props: WorkspaceViewProps,
  paneId: PaneId,
  canvasContext: {
    readonly clearCanvasSelections: () => void;
    readonly pendingCanvasSelections: ReadonlyArray<CanvasContextSelection>;
    readonly onAttachCanvasContext: (selection: CanvasContextSelection) => void;
    readonly onRemoveCanvasSelection: (selectionId: CanvasContextSelectionId) => void;
  },
  openProviderSettings: (() => void) | undefined,
  drafts: NewTaskDrafts | undefined,
): React.ReactNode {
  // Code's and Work's welcome tab is only a routing placeholder. Keep one
  // start surface so a split or restored fallback never sends the reader
  // through a second "Start a thread" screen before reaching the real
  // composer; Chat's own welcome (below) is the same column.
  if (
    tab.kind === "welcome" &&
    (tab.mode === THREAD_ROUTE.checkout || tab.mode === THREAD_ROUTE.folder)
  ) {
    return renderNonCodeTab(
      newThreadTab(props, tab.mode, tab.id),
      props,
      paneId,
      canvasContext,
      openProviderSettings,
      drafts,
    );
  }
  if (tab.kind === "draft-thread") {
    const pairedComputerStart =
      tab.mode === THREAD_ROUTE.checkout ? props.renderPairedComputerCodeStart?.() : undefined;
    if (pairedComputerStart !== undefined) return pairedComputerStart;
    const rawDraftProjectId = tab.projectId ?? props.draftProjectSelection?.[tab.mode];
    const draftProject =
      rawDraftProjectId === undefined
        ? undefined
        : props.projects.find((candidate) => String(candidate.id) === String(rawDraftProjectId));
    const draftProjectId = isScratchProject(draftProject) ? undefined : rawDraftProjectId;
    const draftScope = newThreadDraftScope(tab.mode);
    // The draft goes with its words: once the thread is created, nothing of
    // it waits in the window. A Code start that stays on the draft has
    // already cleared it for the next one. Only the draft generation captured
    // at submission is cleared, so a newer draft started while creation is
    // still in flight is never wiped.
    const dropOnceCreated = <Result,>(created: Result, submittedGeneration?: number): Result => {
      void Promise.resolve(created).then((accepted) => {
        if (
          accepted !== false &&
          (submittedGeneration === undefined ||
            drafts?.generation(draftScope) === submittedGeneration)
        ) {
          discardNewThreadDraft(drafts, tab.mode);
        }
      });
      return created;
    };
    const restore = props.pendingSavedDraft;
    const binding: NewThreadDraftBinding = {
      saveActive: paneIsActive(props, paneId) ? drafts?.saveActive : undefined,
      onDiscard: () => {
        discardNewThreadDraft(drafts, tab.mode);
        void props.onClosePane(paneId);
      },
      ...(restore === undefined || restore.entry.source.mode !== tab.mode ? {} : { restore }),
    };
    return (
      <NewThreadDraftScope binding={binding} scope={draftScope}>
        <DraftThreadWorkspace
          key={`${String(paneId)}:${tab.mode}:${String(props.draftResetRevisions?.[draftScope] ?? 0)}`}
          mode={tab.mode}
          focused={paneIsActive(props, paneId)}
          {...(props.onChangeNewThreadWorkspace === undefined
            ? {}
            : { onChangeNewThreadWorkspace: props.onChangeNewThreadWorkspace })}
          // Every mode's New thread is one column: the question and the
          // composer under it. It lists no threads; Home does. A draft is the
          // start with its Project named, so choosing a Project moves nothing.
          {...(props.hosts === undefined ? {} : { hosts: props.hosts })}
          {...(props.selectedCreateHostId === undefined
            ? {}
            : { selectedHostId: props.selectedCreateHostId })}
          {...(tab.projectId !== undefined && props.selectedCreateHostId !== undefined
            ? { fixedHostId: props.selectedCreateHostId }
            : {})}
          {...(props.lastSelectedHealthyHostId === undefined
            ? {}
            : { lastSelectedHealthyHostId: props.lastSelectedHealthyHostId })}
          {...(props.createHostViewScope === undefined
            ? {}
            : { viewScope: props.createHostViewScope })}
          {...(props.onSelectCreateHost === undefined
            ? {}
            : { onSelectHost: props.onSelectCreateHost })}
          projects={props.projects}
          availabilityByProject={props.availabilityByProject}
          {...(props.folderBrowseClient === undefined
            ? {}
            : { folderBrowseClient: props.folderBrowseClient })}
          {...(props.hostBridge === undefined ? {} : { hostBridge: props.hostBridge })}
          {...(props.extensionClient === undefined
            ? {}
            : { extensionClient: props.extensionClient })}
          {...(props.hostId === undefined ? {} : { hostId: props.hostId })}
          {...(props.githubClient === undefined ? {} : { githubClient: props.githubClient })}
          {...(props.githubCloneClient === undefined
            ? {}
            : { githubCloneClient: props.githubCloneClient })}
          {...(props.githubPluginEnabled === undefined
            ? {}
            : { githubPluginEnabled: props.githubPluginEnabled })}
          {...(props.linearClient === undefined ? {} : { linearClient: props.linearClient })}
          {...(props.linearPluginEnabled === undefined
            ? {}
            : { linearPluginEnabled: props.linearPluginEnabled })}
          {...(props.codeHome === undefined ? {} : { codeHome: props.codeHome })}
          {...(props.draftPendingPrompt === undefined
            ? {}
            : { pendingPrompt: props.draftPendingPrompt })}
          {...(props.draftTodoSource?.draft === `${String(paneId)}:${String(tab.id)}`
            ? { todoSource: props.draftTodoSource }
            : {})}
          {...(props.onDraftPendingPromptConsumed === undefined
            ? {}
            : { onPendingPromptConsumed: props.onDraftPendingPromptConsumed })}
          {...(draftProjectId === undefined ? {} : { projectId: draftProjectId })}
          {...(props.onDraftSelectProject === undefined
            ? {}
            : {
                onSelectProject: (projectId) => props.onDraftSelectProject?.(tab.mode, projectId),
              })}
          {...(props.onDraftMoveToProject === undefined
            ? {}
            : {
                onMoveToProject: (projectId) => props.onDraftMoveToProject?.(tab.mode, projectId),
              })}
          {...(props.onDraftSelectUnfiled === undefined
            ? {}
            : { onSelectUnfiled: () => props.onDraftSelectUnfiled?.(tab.mode) })}
          {...(props.draftProjectName === undefined ? {} : { projectName: props.draftProjectName })}
          {...(props.draftProjectRoot === undefined ? {} : { projectRoot: props.draftProjectRoot })}
          {...(props.draftBranchName === undefined ? {} : { branchName: props.draftBranchName })}
          {...(props.draftStartFrom !== undefined &&
          draftProjectId !== undefined &&
          props.draftStartFrom.projectId === String(draftProjectId)
            ? { startFromOpen: true }
            : {})}
          {...(props.draftCoordinator === undefined || tab.mode !== THREAD_ROUTE.checkout
            ? {}
            : { coordinator: props.draftCoordinator })}
          {...(props.onDraftCoordinate === undefined
            ? {}
            : { onCoordinate: props.onDraftCoordinate })}
          providerGroups={props.draftProviderGroups ?? []}
          {...(props.draftSelectedProviderInstanceId === undefined
            ? {}
            : { selectedProviderInstanceId: props.draftSelectedProviderInstanceId })}
          {...(props.draftSelectedModelId === undefined
            ? {}
            : { selectedModelId: props.draftSelectedModelId })}
          {...(props.draftCheckoutSettings === undefined
            ? {}
            : { checkoutSettings: props.draftCheckoutSettings })}
          worktreeSettings={props.draftCheckoutSettings?.worktrees}
          {...draftAutoReview(props)}
          onSelectProvider={props.onDraftSelectProvider ?? (() => {})}
          {...(props.draftCodeExecute === undefined ? {} : { codeExecute: props.draftCodeExecute })}
          {...(props.onDraftCreateCheckoutThread === undefined
            ? {}
            : {
                onCreateCheckoutThread: (input, projectId) => {
                  const submittedGeneration =
                    input.draftGeneration ?? drafts?.generation(draftScope);
                  const created = props.onDraftCreateCheckoutThread?.(input, projectId);
                  return input.stay === undefined
                    ? dropOnceCreated(created, submittedGeneration)
                    : created;
                },
                // The window's own create path starts a thread without opening
                // it and on a named model.
                codeStartsInBackground: true,
              })}
          {...(props.projectServerUrl === undefined ? {} : { serverUrl: props.projectServerUrl })}
          {...(props.projectWindowCapability === undefined
            ? {}
            : { windowCapability: props.projectWindowCapability })}
          {...(props.onDraftCreateThread === undefined ? {} : { startsInBackground: true })}
          onCreateThread={(
            prompt,
            folderSelection,
            images,
            threadMentionIds,
            issueContext,
            linearIssueContext,
            computerUseSelection,
            extensionSelections,
            executionPolicy,
            permissionPersistence,
            modelOptionValues,
            terminalSession,
            workingFolder,
            stay,
            draftGeneration,
          ) => {
            // Returning quietly here made a wired-up composer look dead: the user
            // pressed Create thread and nothing happened anywhere. A missing
            // handler is a wiring defect, so it fails where it can be seen.
            if (props.onDraftCreateThread === undefined) {
              throw new Error("Draft thread creation is not wired to this workspace.");
            }
            const submittedGeneration = draftGeneration ?? drafts?.generation(draftScope);
            const start = [
              tab.mode,
              prompt,
              folderSelection,
              images,
              threadMentionIds,
              issueContext,
              linearIssueContext,
              computerUseSelection,
              extensionSelections,
              executionPolicy,
              permissionPersistence,
              modelOptionValues,
              paneId,
              terminalSession,
              workingFolder,
            ] as const;
            const created =
              draftGeneration !== undefined
                ? props.onDraftCreateThread(...start, stay, draftGeneration)
                : props.onDraftCreateThread(
                    ...start,
                    ...(stay === undefined ? ([] as const) : ([stay] as const)),
                  );
            return stay === undefined ? dropOnceCreated(created, submittedGeneration) : created;
          }}
          {...(props.onCreateProject === undefined
            ? {}
            : { onCreateProject: props.onCreateProject })}
          {...(props.defaultFolder === undefined ? {} : { defaultFolder: props.defaultFolder })}
          {...(props.onOpenCheckoutSettings === undefined
            ? {}
            : { onOpenCheckoutSettings: props.onOpenCheckoutSettings })}
          {...(openProviderSettings === undefined ? {} : { onOpenSettings: openProviderSettings })}
          {...(props.workScratchFolders === undefined
            ? {}
            : { workScratchFolders: props.workScratchFolders })}
          {...(props.codeScratchFolders === true ? { codeScratchFolders: true } : {})}
          {...(props.checkoutDefaultFolderThreads === undefined
            ? {}
            : { checkoutDefaultFolderThreads: props.checkoutDefaultFolderThreads })}
          {...(props.onEnsureDefaultProject === undefined
            ? {}
            : { onEnsureDefaultProject: props.onEnsureDefaultProject })}
          // Closing the draft keeps its words in the window's Drafts until
          // they are sent or discarded.
          onCancel={() => void props.onClosePane(paneId)}
          {...(props.onDraftCreating === undefined ? {} : { creating: props.onDraftCreating })}
          {...(props.onDraftError === undefined ? {} : { errorMessage: props.onDraftError })}
          {...(props.onDraftPendingMessage === undefined
            ? {}
            : { pendingMessage: props.onDraftPendingMessage })}
          {...(props.onDraftCancelFirstTurn === undefined
            ? {}
            : { onCancelFirstTurn: props.onDraftCancelFirstTurn })}
          {...(props.onAttachFolder === undefined ? {} : { onAttachFolder: props.onAttachFolder })}
        />
      </NewThreadDraftScope>
    );
  }
  if (tab.kind === "thread" && tab.mode === THREAD_ROUTE.text) {
    return (
      <ReadAloudOriginProvider
        origin={{
          label: tab.title,
          ...(props.onOpenFolderlessThread === undefined
            ? {}
            : {
                onReturn: () => props.onOpenFolderlessThread?.(tab.threadId, tab.title),
              }),
        }}
      >
        <FolderlessWorkspaceHost
          {...(props.projectClient === undefined
            ? {}
            : { memoryProposalClient: props.projectClient })}
          // As the host resolves it: a text conversation has no Strict of its own.
          strict={
            props.checkoutThreadController.bootstrap?.settings.defaultStrict === true ||
            props.folderDefaultStrict === true
          }
          threadMove={threadMoveEnvironmentFor(props, THREAD_ROUTE.text)}
          {...(props.onCreateProject === undefined
            ? {}
            : { onCreateProject: props.onCreateProject })}
          folderlessThreadClient={props.folderlessThreadClient}
          folderlessThreadReadCursorStore={props.folderlessThreadReadCursorStore}
          {...(props.agentRunClient === undefined ? {} : { agentRunClient: props.agentRunClient })}
          {...(props.onOpenAgents === undefined ? {} : { onOpenAgents: props.onOpenAgents })}
          {...(props.extensionClient === undefined
            ? {}
            : { extensionClient: props.extensionClient })}
          {...(props.browserAutomationClient === undefined
            ? {}
            : { browserAutomationClient: props.browserAutomationClient })}
          {...threadBrowserPreview(props, paneId, String(tab.threadId))}
          {...(props.hostBridge === undefined ? {} : { hostBridge: props.hostBridge })}
          {...(openProviderSettings === undefined ? {} : { onOpenSettings: openProviderSettings })}
          active={paneIsActive(props, paneId)}
          {...(props.environmentDockOpen === undefined
            ? {}
            : { environmentOpen: props.environmentDockOpen })}
          {...(props.usageDashboardClient === undefined
            ? {}
            : { usageDashboardClient: props.usageDashboardClient })}
          {...(props.spendCeilingClient === undefined
            ? {}
            : { spendCeilingClient: props.spendCeilingClient })}
          {...(props.spendCeilingShown === true ? { spendCeilingShown: true } : {})}
          {...(props.onOpenUsageDashboard === undefined
            ? {}
            : { onOpenUsageDashboard: props.onOpenUsageDashboard })}
          {...(props.automationClient === undefined
            ? {}
            : { automationClient: props.automationClient })}
          {...(props.onOpenRoutine === undefined ? {} : { onOpenRoutine: props.onOpenRoutine })}
          key={tab.threadId}
          onClearCanvasSelections={canvasContext.clearCanvasSelections}
          onAttachCanvasContext={canvasContext.onAttachCanvasContext}
          onRemoveCanvasSelection={canvasContext.onRemoveCanvasSelection}
          pendingCanvasSelections={canvasContext.pendingCanvasSelections}
          projects={props.projects}
          tab={tab}
          providerController={props.providerController}
          {...(props.revealTurn?.mode === THREAD_ROUTE.text &&
          String(props.revealTurn.threadId) === String(tab.threadId)
            ? {
                revealTurnId: props.revealTurn.turnId,
                ...(props.onTurnRevealed === undefined
                  ? {}
                  : { onTurnRevealed: props.onTurnRevealed }),
              }
            : {})}
          {...(props.projectServerUrl === undefined
            ? {}
            : { projectServerUrl: props.projectServerUrl })}
          {...(props.projectWindowCapability === undefined
            ? {}
            : { projectWindowCapability: props.projectWindowCapability })}
          {...(props.canvasClient === undefined ? {} : { canvasClient: props.canvasClient })}
          {...(props.imageGenerationClient === undefined
            ? {}
            : { imageGenerationClient: props.imageGenerationClient })}
          {...(props.serviceOfferClient === undefined
            ? {}
            : { serviceOfferClient: props.serviceOfferClient })}
          {...(props.imageGenerationProfiles === undefined
            ? {}
            : { imageGenerationProfiles: props.imageGenerationProfiles })}
          {...(props.onOpenConnectorSettings === undefined
            ? {}
            : { onOpenConnectorSettings: props.onOpenConnectorSettings })}
          {...(props.onOpenImageSettings === undefined
            ? {}
            : { onOpenImageSettings: props.onOpenImageSettings })}
          {...(props.hostId === undefined ? {} : { hostId: props.hostId })}
          {...(props.onOpenCanvasReference === undefined
            ? {}
            : { onOpenCanvasReference: props.onOpenCanvasReference })}
          {...(props.onOpenCitedFile === undefined
            ? {}
            : {
                onOpenCitedFile: (file: CitedFile) =>
                  props.onOpenCitedFile?.(String(tab.threadId), file, THREAD_ROUTE.text),
              })}
          {...(props.onCanvasReferencesObserved === undefined
            ? {}
            : {
                onCanvasReferencesObserved: (threadId, cards) =>
                  props.onCanvasReferencesObserved?.(THREAD_ROUTE.text, threadId, cards),
              })}
          {...(props.onThreadHandedOff === undefined
            ? {}
            : { onThreadHandedOff: props.onThreadHandedOff })}
          {...(props.onOpenFolderlessThread === undefined
            ? {}
            : { onOpenThread: props.onOpenFolderlessThread })}
          {...(props.onOpenSideChat === undefined ? {} : { onOpenSideChat: props.onOpenSideChat })}
          threadId={tab.threadId}
        />
      </ReadAloudOriginProvider>
    );
  }
  if (tab.kind === "thread" && tab.mode === THREAD_ROUTE.folder) {
    const folderThreadClient = props.folderThreadClient;
    if (folderThreadClient === undefined) {
      return (
        <OctantEmpty
          eyebrow="Thread"
          message="This thread is unavailable in this window."
          state="warning"
          title={tab.title}
        />
      );
    }
    const initialThread = props.folderThreads?.find(
      (thread) => String(thread.id) === String(tab.threadId),
    );
    const workRows = props.folderThreadNavigationRows ?? [];
    const workRow = workRows.find((row) => row.threadId === String(tab.threadId));
    const isFolderProjectConversation =
      props.folderProjectConversationIds?.some((id) => String(id) === String(tab.threadId)) ===
      true;
    const isWorkCoordinator = workRow?.coordinator === true || isFolderProjectConversation;
    const workWorkerRows = isWorkCoordinator
      ? workCoordinatorWorkerRows(workRows, String(tab.threadId), (row) =>
          row.modelId === undefined || row.providerInstanceId === undefined
            ? "Model unknown"
            : modelDisplayName(props.folderProviderGroups ?? [], {
                providerInstanceId: row.providerInstanceId,
                modelId: row.modelId,
              }),
        )
      : [];
    const workWorkersList: ReadonlyArray<CoordinatorWorker> = workWorkerRows.map((row) => ({
      threadId: row.threadId,
      title: row.title,
    }));
    const openWorkWorker = (workerId: string, workerTitle?: string) => {
      const targetThread = props.folderThreads?.find(
        (candidate) => String(candidate.id) === workerId,
      );
      const targetRow = workRows.find((candidate) => candidate.threadId === workerId);
      const projectId =
        targetThread?.projectId ??
        initialThread?.projectId ??
        (targetRow?.projectId as ProjectId | undefined);
      if (projectId !== undefined) {
        props.onOpenFolderThread?.(
          targetThread?.id ?? decodeThreadId(workerId),
          projectId,
          workerTitle ?? targetThread?.title ?? targetRow?.title,
        );
      }
    };
    const workCoordinatorWorkers: CoordinatorWorkersSource | undefined = isWorkCoordinator
      ? {
          rows: workWorkerRows,
          onOpenWorker: (workerId) => openWorkWorker(workerId),
        }
      : undefined;
    const workCoordinatorAsks: ReactNode =
      isWorkCoordinator && initialThread !== undefined ? (
        <Suspense fallback={null}>
          {folderThreadClient.readCoordinator === undefined ? null : (
            <WorkCoordinatorProposalCards
              client={folderThreadClient}
              coordinatorThread={initialThread}
              {...(props.folderTurnClient === undefined
                ? {}
                : { turnClient: props.folderTurnClient })}
              {...(props.hostId === undefined ? {} : { hostId: props.hostId as HostId })}
              {...(props.workChangeRevision === undefined
                ? {}
                : { changeRevision: props.workChangeRevision })}
              onOpenThread={(workerId, workerTitle) =>
                props.onOpenFolderThread?.(workerId, initialThread.projectId, workerTitle)
              }
              {...(props.onRefreshFolderThreads === undefined
                ? {}
                : { onRefreshThreads: props.onRefreshFolderThreads })}
              projectId={initialThread.projectId}
            />
          )}
          {props.workerRequestSource === undefined || workWorkersList.length === 0 ? null : (
            <CoordinatorWorkerRequests
              mode={THREAD_ROUTE.folder}
              onOpenWorker={(worker) => openWorkWorker(worker.threadId, worker.title)}
              source={props.workerRequestSource}
              workers={workWorkersList}
            />
          )}
        </Suspense>
      ) : undefined;
    const workCoordinatorWorkerAsks: ReactNode =
      props.workerRequestSource === undefined || workWorkersList.length === 0 ? undefined : (
        <Suspense fallback={null}>
          <CoordinatorWorkerAskRows
            mode={THREAD_ROUTE.folder}
            onOpenWorker={(worker) => openWorkWorker(worker.threadId, worker.title)}
            source={props.workerRequestSource}
            workers={workWorkersList}
          />
        </Suspense>
      );
    return (
      <FolderThreadDisplayBoundary
        key={tab.id}
        threadId={String(tab.threadId)}
        moveServer={
          threadMoveEnvironmentFor(props, THREAD_ROUTE.folder).isThisComputer
            ? props.projectServerUrl
            : undefined
        }
        moveCapability={props.projectWindowCapability}
      >
        {({ displayReady, onDisplayReadyChange, transfer }) => (
          <Suspense fallback={<OctantEmpty state="loading" title="Loading workspace" />}>
            <FolderEnvironment
              active={paneIsActive(props, paneId)}
              threadMove={{ ...threadMoveEnvironmentFor(props, THREAD_ROUTE.folder), transfer }}
              {...(props.environmentDockOpen === undefined
                ? {}
                : { environmentOpen: props.environmentDockOpen })}
              {...(!displayReady || props.agentRunClient === undefined
                ? {}
                : { agentRunClient: props.agentRunClient })}
              {...(!displayReady || props.onOpenAgents === undefined
                ? {}
                : { onOpenAgents: props.onOpenAgents })}
              {...(!displayReady || props.automationClient === undefined
                ? {}
                : { automationClient: props.automationClient })}
              {...(props.onOpenRoutine === undefined ? {} : { onOpenRoutine: props.onOpenRoutine })}
              {...(initialThread === undefined ? {} : { initialThread })}
              {...(props.goalClient === undefined ? {} : { goalClient: props.goalClient })}
              {...(props.goalLoopClient === undefined
                ? {}
                : { goalLoopClient: props.goalLoopClient })}
              {...(props.usageDashboardClient === undefined
                ? {}
                : { usageDashboardClient: props.usageDashboardClient })}
              {...(props.spendCeilingClient === undefined
                ? {}
                : { spendCeilingClient: props.spendCeilingClient })}
              {...(props.spendCeilingShown === true ? { spendCeilingShown: true } : {})}
              {...(props.onOpenUsageDashboard === undefined
                ? {}
                : { onOpenUsageDashboard: props.onOpenUsageDashboard })}
              projects={props.projects}
              {...(props.onRequestPromoteScratchProject === undefined
                ? {}
                : { onTurnIntoProject: props.onRequestPromoteScratchProject })}
              tab={tab}
              threadClient={folderThreadClient}
            >
              <ThreadActivityPictureInPicture
                enabled={displayReady}
                {...(props.browserAutomationClient === undefined
                  ? {}
                  : { browserClient: props.browserAutomationClient })}
                {...(props.computerUseClient === undefined
                  ? {}
                  : { computerUseClient: props.computerUseClient })}
                {...(props.hostBridge === undefined ? {} : { hostBridge: props.hostBridge })}
                {...(props.onComputerUseSessionChange === undefined
                  ? {}
                  : { onComputerUseSessionChange: props.onComputerUseSessionChange })}
                {...threadBrowserReveal(
                  props.onRevealBrowserActivity,
                  paneId,
                  String(tab.threadId),
                )}
                {...threadBrowserPreview(props, paneId, String(tab.threadId))}
                {...threadBrowserPageCards(
                  props,
                  paneId,
                  THREAD_ROUTE.folder,
                  String(tab.threadId),
                )}
                threadId={tab.threadId as never}
              >
                <ReadAloudOriginProvider
                  origin={{
                    label: initialThread?.title ?? tab.title,
                    ...(props.onOpenFolderThread === undefined ||
                    initialThread?.projectId === undefined
                      ? {}
                      : {
                          onReturn: () => {
                            const projectId = initialThread?.projectId;
                            if (projectId !== undefined) {
                              props.onOpenFolderThread?.(
                                tab.threadId,
                                projectId,
                                initialThread?.title ?? tab.title,
                              );
                            }
                          },
                        }),
                  }}
                >
                  <Suspense fallback={<OctantEmpty state="loading" title="Loading work" />}>
                    <FolderWorkspace
                      transfer={transfer}
                      {...(props.onThreadHandedOff === undefined
                        ? {}
                        : {
                            onThreadHandedOff: (outcome: ThreadHandOffOutcome) =>
                              props.onThreadHandedOff?.(
                                String(tab.threadId),
                                outcome,
                                THREAD_ROUTE.folder,
                              ),
                          })}
                      {...(isFolderProjectConversation ? { projectConversation: true } : {})}
                      projects={props.projects}
                      {...(props.folderDefaultStrict === true ? { folderDefaultStrict: true } : {})}
                      {...(props.revealTurn?.mode === THREAD_ROUTE.folder &&
                      String(props.revealTurn.threadId) === String(tab.threadId)
                        ? {
                            revealTurnId: props.revealTurn.turnId,
                            ...(props.onTurnRevealed === undefined
                              ? {}
                              : { onTurnRevealed: props.onTurnRevealed }),
                          }
                        : {})}
                      {...(props.browserAutomationClient === undefined
                        ? {}
                        : { browserAutomationClient: props.browserAutomationClient })}
                      {...(props.desktopPaneClient === undefined
                        ? {}
                        : { desktopPaneClient: props.desktopPaneClient })}
                      {...(props.workChangeRevision === undefined
                        ? {}
                        : { changeRevision: props.workChangeRevision })}
                      {...(initialThread === undefined ? {} : { initialThread })}
                      onDisplayReadyChange={onDisplayReadyChange}
                      {...(props.workMutationClient === undefined
                        ? {}
                        : { mutationClient: props.workMutationClient })}
                      {...(props.folderTurnClient === undefined
                        ? {}
                        : { turnClient: props.folderTurnClient })}
                      {...(props.workRequestClient === undefined
                        ? {}
                        : { requestClient: props.workRequestClient })}
                      threadClient={folderThreadClient}
                      threadId={tab.threadId}
                      title={tab.title}
                      providerGroups={props.folderProviderGroups ?? []}
                      {...(props.canvasClient === undefined
                        ? {}
                        : { canvasClient: props.canvasClient })}
                      {...(props.onCanvasReferencesObserved === undefined
                        ? {}
                        : {
                            onCanvasReferencesObserved: (threadId, cards) =>
                              props.onCanvasReferencesObserved?.(
                                THREAD_ROUTE.folder,
                                threadId,
                                cards,
                              ),
                          })}
                      {...(props.imageGenerationClient === undefined
                        ? {}
                        : { imageGenerationClient: props.imageGenerationClient })}
                      {...(props.serviceOfferClient === undefined
                        ? {}
                        : { serviceOfferClient: props.serviceOfferClient })}
                      {...(props.imageGenerationProfiles === undefined
                        ? {}
                        : { imageGenerationProfiles: props.imageGenerationProfiles })}
                      {...(openProviderSettings === undefined
                        ? {}
                        : { onOpenSettings: openProviderSettings })}
                      {...(props.onOpenConnectorSettings === undefined
                        ? {}
                        : { onOpenConnectorSettings: props.onOpenConnectorSettings })}
                      {...(props.onOpenImageSettings === undefined
                        ? {}
                        : { onOpenImageSettings: props.onOpenImageSettings })}
                      {...(props.onOpenCitedFile === undefined
                        ? {}
                        : {
                            onOpenCitedFile: (file: CitedFile) =>
                              props.onOpenCitedFile?.(
                                String(tab.threadId),
                                file,
                                THREAD_ROUTE.folder,
                              ),
                          })}
                      {...(props.hostId === undefined ? {} : { hostId: props.hostId as HostId })}
                      {...(props.projectServerUrl === undefined
                        ? {}
                        : { serverUrl: props.projectServerUrl })}
                      {...(props.projectWindowCapability === undefined
                        ? {}
                        : { windowCapability: props.projectWindowCapability })}
                      {...(props.extensionClient === undefined
                        ? {}
                        : { extensionClient: props.extensionClient })}
                      {...(props.automationClient === undefined
                        ? {}
                        : { automationClient: props.automationClient })}
                      {...(props.projectClient === undefined
                        ? {}
                        : { memoryProposalClient: props.projectClient })}
                      {...(props.onOpenCanvasReference === undefined
                        ? {}
                        : { onOpenCanvas: props.onOpenCanvasReference })}
                      {...(props.onOpenCanvasInSidebar === undefined
                        ? {}
                        : { onOpenCanvasInSidebar: props.onOpenCanvasInSidebar })}
                      {...(props.onFolderThreadUpdated === undefined
                        ? {}
                        : { onThreadUpdated: props.onFolderThreadUpdated })}
                      {...(props.onOpenFolderThread === undefined
                        ? {}
                        : {
                            onOpenFolderThread: (opened) =>
                              props.onOpenFolderThread?.(opened.id, opened.projectId, opened.title),
                          })}
                      {...(workCoordinatorAsks === undefined
                        ? {}
                        : { coordinatorAsks: workCoordinatorAsks })}
                      {...(workCoordinatorWorkers === undefined
                        ? {}
                        : { coordinatorWorkers: workCoordinatorWorkers })}
                      {...(workCoordinatorWorkerAsks === undefined
                        ? {}
                        : { coordinatorWorkerAsks: workCoordinatorWorkerAsks })}
                    />
                  </Suspense>
                </ReadAloudOriginProvider>
              </ThreadActivityPictureInPicture>
              {workCoordinatorWorkers === undefined ? null : (
                <CoordinatorWorkersPanelSlot
                  coordinatorThreadId={String(tab.threadId)}
                  coordinatorTitle={initialThread?.title ?? tab.title}
                  source={workCoordinatorWorkers}
                />
              )}
            </FolderEnvironment>
          </Suspense>
        )}
      </FolderThreadDisplayBoundary>
    );
  }
  if (tab.kind === "settings") {
    return (
      <OctantEmpty
        {...(props.onOpenSettings === undefined
          ? {}
          : { action: { label: "Open Settings", onClick: props.onOpenSettings } })}
        state="neutral"
        title="Settings opens from the sidebar"
      />
    );
  }
  if (tab.kind === "preview") {
    // A file can be a PDF regardless of its name. Drop its contents before reauthorization.
    const bindingKey =
      tab.targetKind === "file"
        ? JSON.stringify(
            localDocumentBinding(props.projects.find((project) => project.id === tab.projectId)),
          )
        : undefined;
    return (
      <Suspense fallback={<OctantEmpty state="loading" title="Loading preview" />}>
        <PreviewWorkspaceTab
          key={tab.id}
          bindingKey={bindingKey}
          tab={tab}
          client={props.previewClient}
        />
      </Suspense>
    );
  }
  if (tab.kind === "canvas") {
    const liveCanvas = props.canvasRevisionsById?.get(String(tab.canvasId));
    // The Canvas's mode is its owning thread's, so its picker is that mode's.
    const canvasProviderGroups = {
      [THREAD_ROUTE.text]: props.folderlessProviderGroups,
      [THREAD_ROUTE.folder]: props.folderProviderGroups,
      [THREAD_ROUTE.checkout]: props.checkoutProviderGroups,
    }[tab.mode];
    const agentEditing =
      liveCanvas !== undefined && props.runningThreadIds?.has(liveCanvas.originThreadId) === true;
    const isLocalCanvas = props.workspace.contextByMode[tab.mode].host === "local";
    const connectHub =
      isLocalCanvas && props.hostBridge?.managedInOctant !== true
        ? hubAdministrationOf(props.hostBridge)
        : undefined;
    return (
      <Suspense fallback={<OctantEmpty state="loading" title="Loading artifact" />}>
        <CanvasWorkspaceTab
          key={tab.id}
          agentEditing={agentEditing}
          client={props.canvasClient}
          {...(connectHub === undefined ? {} : { connectHub })}
          {...(props.onOpenSettings === undefined
            ? {}
            : { onOpenConnectSettings: props.onOpenSettings })}
          onOpenPublicLinkSettings={props.onOpenPublicLinkSettings}
          {...(props.imageGenerationClient === undefined
            ? {}
            : { imageResults: props.imageGenerationClient })}
          {...(liveCanvas === undefined ? {} : { revisionKey: liveCanvas.versionId })}
          {...(props.runningThreadIds === undefined
            ? {}
            : { runningThreadIds: props.runningThreadIds })}
          tab={tab}
          onAttachContext={canvasContext.onAttachCanvasContext}
          {...(props.projectServerUrl === undefined || props.projectWindowCapability === undefined
            ? {}
            : {
                queueClient: createThreadMessageQueueClient({
                  serverUrl: props.projectServerUrl,
                  windowCapability: props.projectWindowCapability,
                }),
                threadServer: {
                  serverUrl: props.projectServerUrl,
                  windowCapability: props.projectWindowCapability,
                },
              })}
          {...(props.onPinCanvasInFocusZone === undefined
            ? {}
            : { onPinCanvasInFocusZone: props.onPinCanvasInFocusZone })}
          {...(props.onStartPlanTask === undefined
            ? {}
            : { onStartPlanTask: props.onStartPlanTask })}
          {...(canvasProviderGroups === undefined ? {} : { providerGroups: canvasProviderGroups })}
          onOpenCanvas={props.onOpenCanvas}
          {...(props.onOpenCitedFile === undefined || tab.mode === THREAD_ROUTE.text
            ? {}
            : {
                onOpenProjectFile: (threadId, path) =>
                  props.onOpenCitedFile?.(String(threadId), { path }, tab.mode),
              })}
        />
      </Suspense>
    );
  }
  if (tab.kind === "browser") {
    return props.browserAutomationClient === undefined ? (
      // The words every tool uses for a pane it cannot open in.
      <OctantEmpty
        detail="This computer has no Browser to open pages in."
        layout="line"
        title="Browser can't open here"
      />
    ) : (
      <Suspense fallback={<OctantEmpty state="loading" title="Loading browser" />}>
        <BrowserWorkspace
          key={tab.id}
          canDrawOnPage
          client={props.browserAutomationClient}
          onAgentBrowserRecovery={(reason) => {
            if (tab.threadId === undefined) return;
            if (reason === "host-lends-no-browser") {
              props.onOpenSettings?.();
              return;
            }
            requestThreadControl(
              String(tab.threadId),
              reason === "no-tool-transport" ? "provider" : "access",
            );
            if (tab.mode === THREAD_ROUTE.checkout) {
              const thread = props.checkoutThreadController.bootstrap?.threads.find(
                (candidate) => String(candidate.id) === String(tab.threadId),
              );
              props.onOpenCheckoutThread(
                decodeThreadId(String(tab.threadId)),
                thread?.title ?? "Thread",
                thread?.projectId,
              );
            } else if (tab.mode === THREAD_ROUTE.folder) {
              const thread = props.folderThreads?.find(
                (candidate) => String(candidate.id) === String(tab.threadId),
              );
              if (thread !== undefined)
                props.onOpenFolderThread?.(thread.id, thread.projectId, thread.title);
            }
          }}
          {...(props.hostBridge === undefined ? {} : { hostBridge: props.hostBridge })}
          {...(props.projectServerUrl === undefined ? {} : { serverUrl: props.projectServerUrl })}
          {...(props.projectWindowCapability === undefined
            ? {}
            : { windowCapability: props.projectWindowCapability })}
          {...(props.onDockResearch === undefined ? {} : { onDockResearch: props.onDockResearch })}
          {...(props.onOpenSettings === undefined
            ? {}
            : { onManageExtensions: props.onOpenSettings })}
          tab={tab}
        />
      </Suspense>
    );
  }
  if (tab.kind === "files") {
    return (
      <OctantEmpty
        message="Open Files from a Project or thread."
        state="neutral"
        title={tab.title}
      />
    );
  }
  if (tab.kind === "agent-run") {
    return <SubagentTab key={tab.id} props={props} tab={tab} />;
  }
  if (tab.kind === "side-chat") {
    return (
      <Suspense fallback={<OctantEmpty state="loading" title="Loading Side Chat" />}>
        <SideChatWorkspaceTab
          key={tab.id}
          folderlessThreadClient={props.folderlessThreadClient}
          folderlessThreadReadCursorStore={props.folderlessThreadReadCursorStore}
          providerController={props.providerController}
          tab={tab}
          {...(props.projectServerUrl === undefined ? {} : { serverUrl: props.projectServerUrl })}
          {...(props.projectWindowCapability === undefined
            ? {}
            : { windowCapability: props.projectWindowCapability })}
          {...(props.onOpenSideChat === undefined ? {} : { onSidecarOpened: props.onOpenSideChat })}
        />
      </Suspense>
    );
  }
  if (tab.kind === "project") {
    const project = props.projects.find((candidate) => candidate.id === tab.projectId);
    if (project === undefined || project.type !== tab.mode) {
      return (
        <OctantEmpty
          eyebrow="Project unavailable"
          message="Refresh Project state or close this tab."
          state="warning"
          title={tab.title}
        />
      );
    }
    const availability = props.availabilityByProject.get(project.id);
    return (
      <Suspense fallback={<OctantEmpty state="loading" title="Loading workspace" />}>
        <ProjectOverview
          offersPaneActions={paneIsActive(props, paneId)}
          {...(props.onOpenSandboxRestrictionsSettings === undefined
            ? {}
            : {
                onOpenSandboxRestrictions: () =>
                  props.onOpenSandboxRestrictionsSettings?.({
                    kind: "project",
                    projectId: project.id,
                  }),
              })}
          {...(props.projectClient === undefined ? {} : { projectClient: props.projectClient })}
          {...(props.octantInstructionsClient === undefined
            ? {}
            : { octantInstructionsClient: props.octantInstructionsClient })}
          memoryProjects={props.projects}
          {...(props.nativeHarnessClient === undefined
            ? {}
            : {
                modelRoles: {
                  client: props.nativeHarnessClient,
                  groups: modelRolePickerGroups(props.providerController),
                  hostId: LOCAL_HOST_ID,
                  readiness: nativeHarnessReadinessById(
                    modelRoleProviderOptions(props.providerController),
                  ),
                },
              })}
          {...(project.type === THREAD_ROUTE.checkout
            ? { reviewFlowsSettings: props.checkoutThreadController }
            : {})}
          {...(props.spendCeilingClient === undefined
            ? {}
            : { spendCeilingClient: props.spendCeilingClient })}
          {...(props.pullRequestReviewClient === undefined
            ? {}
            : {
                pullRequestReviewClient: props.pullRequestReviewClient,
                ...(props.providerController.snapshot === undefined
                  ? {}
                  : { providerSnapshot: props.providerController.snapshot }),
              })}
          {...(props.spendCeilingShown === true ? { spendCeilingShown: true } : {})}
          {...(props.onMemoryChanged === undefined
            ? {}
            : { onMemoryChanged: props.onMemoryChanged })}
          {...(props.onNewThreadInProject === undefined || project.lifecycle !== "active"
            ? {}
            : { onNewThread: () => props.onNewThreadInProject?.(project.id) })}
          {...(project.type === THREAD_ROUTE.text
            ? {
                memoryProjectOverview: (
                  <NewTaskDraftScopeContext.Provider
                    value={overviewDraftScope(THREAD_ROUTE.text, project.id)}
                  >
                    <MemoryProjectOverview
                      client={props.folderlessThreadClient}
                      controller={props.folderlessThreadController}
                      {...(project.lifecycle === "active" &&
                      props.folderlessThreadController.status === "ready" &&
                      props.onCreateMemoryProjectThread !== undefined
                        ? {
                            onCreateThread: (draft, modelOptionValues, images) =>
                              props.onCreateMemoryProjectThread?.(
                                project.id,
                                draft,
                                modelOptionValues,
                                ...(images ? [images] : []),
                              ) ?? false,
                          }
                        : {})}
                      {...(props.onOpenFolderlessThread === undefined
                        ? {}
                        : {
                            onOpenThread: (threadId: string) => {
                              const thread =
                                props.folderlessThreadController.bootstrap?.threads.find(
                                  (candidate) => String(candidate.id) === threadId,
                                );
                              if (thread !== undefined) {
                                props.onOpenFolderlessThread?.(thread.id, thread.title, project.id);
                              }
                            },
                            onOpenArchivedThread: ({ threadId, title }) =>
                              props.onOpenFolderlessThread?.(
                                decodeThreadId(threadId),
                                title,
                                project.id,
                              ),
                          })}
                      {...(project.lifecycle !== "active" ||
                      props.onViewAllMemoryProjectThreads === undefined
                        ? {}
                        : {
                            onViewAllProjectThreads: () =>
                              props.onViewAllMemoryProjectThreads?.(project.id),
                          })}
                      {...(props.projectClient === undefined
                        ? {}
                        : { projectClient: props.projectClient })}
                      {...(props.memoryRevision === undefined
                        ? {}
                        : { memoryRevision: props.memoryRevision })}
                      {...(props.draftProviderGroups === undefined
                        ? {}
                        : { providerGroups: props.draftProviderGroups })}
                      {...(props.draftSelectedProviderInstanceId === undefined
                        ? {}
                        : { selectedProviderInstanceId: props.draftSelectedProviderInstanceId })}
                      {...(props.draftSelectedModelId === undefined
                        ? {}
                        : { selectedModelId: props.draftSelectedModelId })}
                      {...(props.onDraftSelectProvider === undefined
                        ? {}
                        : { onSelectProvider: props.onDraftSelectProvider })}
                      {...(openProviderSettings === undefined
                        ? {}
                        : { onOpenSettings: openProviderSettings })}
                      projectId={project.id}
                    />
                  </NewTaskDraftScopeContext.Provider>
                ),
              }
            : {})}
          {...(project.type === THREAD_ROUTE.checkout && availability?.status !== "unavailable"
            ? {
                codeOverview: (
                  <CodeOverview
                    controller={props.checkoutThreadController}
                    onPinThread={props.onPinCheckoutThread}
                    {...(props.hosts === undefined ? {} : { hosts: props.hosts })}
                    onOpenThread={(threadId) => {
                      const thread = props.checkoutThreadController.bootstrap?.threads.find(
                        (candidate) => candidate.id === threadId,
                      );
                      // A planner result can precede the navigation refresh.
                      // The host still resolves this id and its Project on open.
                      props.onOpenCheckoutThread(
                        threadId,
                        thread?.title ?? "Thread",
                        thread?.projectId ?? project.id,
                      );
                    }}
                    projectId={project.id}
                    projectName={project.name}
                    projectAccess={project}
                    projectRoot={project.binding.canonicalRoot}
                    projects={props.projects}
                    showQuickStart={false}
                    {...(props.onNewThreadInProject === undefined || project.lifecycle !== "active"
                      ? {}
                      : { onNewThread: () => props.onNewThreadInProject?.(project.id) })}
                    {...(props.onOpenOrchestrationSettings === undefined
                      ? {}
                      : { onOpenModelRoles: props.onOpenOrchestrationSettings })}
                    {...(props.nativeHarnessClient === undefined
                      ? {}
                      : { projectRolesClient: props.nativeHarnessClient })}
                    {...(project.connectedRepository === undefined
                      ? {}
                      : {
                          baseRepository: `${project.connectedRepository.owner}/${project.connectedRepository.repository}`,
                        })}
                    providerGroups={providerGroupsForProject(
                      project,
                      props.checkoutProviderGroups ?? props.draftProviderGroups ?? [],
                    )}
                    {...(props.draftSelectedProviderInstanceId === undefined
                      ? {}
                      : { selectedProviderInstanceId: props.draftSelectedProviderInstanceId })}
                    {...(props.draftSelectedModelId === undefined
                      ? {}
                      : { selectedModelId: props.draftSelectedModelId })}
                    {...(props.onDraftSelectProvider === undefined
                      ? {}
                      : { onSelectProvider: props.onDraftSelectProvider })}
                    {...(props.onDraftCreateCheckoutThread === undefined
                      ? {}
                      : { onCreateThread: props.onDraftCreateCheckoutThread })}
                    {...(props.onChangeNewThreadWorkspace === undefined
                      ? {}
                      : { onChangeNewThreadWorkspace: props.onChangeNewThreadWorkspace })}
                    {...(project.type !== THREAD_ROUTE.checkout ||
                    project.newThreadWorkspace === undefined
                      ? {}
                      : { newThreadWorkspace: project.newThreadWorkspace })}
                    {...(props.onDraftCreating === undefined
                      ? {}
                      : { creating: props.onDraftCreating })}
                    {...(props.onDraftError === undefined
                      ? {}
                      : { errorMessage: props.onDraftError })}
                    {...(props.onDraftPendingMessage === undefined
                      ? {}
                      : { pendingMessage: props.onDraftPendingMessage })}
                  />
                ),
              }
            : {})}
          {...(project.type === THREAD_ROUTE.folder
            ? {
                workOverview: (
                  <WorkProjectOverviewSlot
                    {...(availability === undefined ? {} : { availability })}
                    {...(props.workOverviewClient === undefined
                      ? {}
                      : { client: props.workOverviewClient })}
                    {...(props.folderThreadClient === undefined
                      ? {}
                      : { threadClient: props.folderThreadClient })}
                    {...(props.folderTurnClient === undefined
                      ? {}
                      : { turnClient: props.folderTurnClient })}
                    {...(props.folderThreads === undefined ? {} : { threads: props.folderThreads })}
                    {...(props.folderThreadNavigationRows === undefined
                      ? {}
                      : { navigationRows: props.folderThreadNavigationRows })}
                    {...(props.workChangeRevision === undefined
                      ? {}
                      : { changeRevision: props.workChangeRevision })}
                    {...(props.hostId === undefined ? {} : { hostId: props.hostId as HostId })}
                    {...(props.onRefreshFolderThreads === undefined
                      ? {}
                      : { onRefreshThreads: props.onRefreshFolderThreads })}
                    {...(props.workResearchClient === undefined
                      ? {}
                      : { researchClient: props.workResearchClient })}
                    {...(props.workMutationClient === undefined
                      ? {}
                      : { mutationClient: props.workMutationClient })}
                    onReloadPromotion={props.workPromotionController.reload}
                    onOpenThread={(threadId) => {
                      props.onOpenFolderThread?.(threadId as ThreadId, project.id);
                    }}
                    projectId={project.id}
                    providerGroups={providerGroupsForProject(
                      project,
                      props.folderProviderGroups ?? props.draftProviderGroups ?? [],
                    )}
                  />
                ),
              }
            : {})}
          {...(project.type === THREAD_ROUTE.folder && availability?.status !== "unavailable"
            ? {
                workPromotion: (
                  <WorkPromotionFlow
                    controller={props.workPromotionController}
                    originProjectName={project.name}
                    targetCodeProjectLabels={props.projects
                      .filter(
                        (candidate) =>
                          candidate.type === THREAD_ROUTE.checkout &&
                          candidate.lifecycle === "active",
                      )
                      .map((candidate) => ({ id: candidate.id, name: candidate.name }))}
                    providerChoices={props.codeProviderChoices}
                    onOpenLinkedCheckoutThread={props.onOpenCheckoutThread}
                  />
                ),
              }
            : {})}
          key={project.id}
          {...(availability === undefined ? {} : { availability })}
          {...(props.hostBridge === undefined ? {} : { hostBridge: props.hostBridge })}
          {...(props.folderBrowseClient === undefined
            ? {}
            : { folderBrowseClient: props.folderBrowseClient })}
          {...(props.hostId === undefined ? {} : { hostId: props.hostId })}
          onArchive={props.onArchiveProject}
          {...(props.onProviderPolicyChange === undefined
            ? {}
            : { onProviderPolicyChange: props.onProviderPolicyChange })}
          {...(props.onCrossProjectThreadReadsChange === undefined
            ? {}
            : { onCrossProjectThreadReadsChange: props.onCrossProjectThreadReadsChange })}
          {...(props.onNativeProvidersChange === undefined
            ? {}
            : { onNativeProvidersChange: props.onNativeProvidersChange })}
          {...(props.onProjectPermissionModeChange === undefined
            ? {}
            : { onPermissionModeChange: props.onProjectPermissionModeChange })}
          {...(props.onProjectAccessLimitChange === undefined
            ? {}
            : { onAccessLimitChange: props.onProjectAccessLimitChange })}
          {...(props.onProjectAutoReviewerChange === undefined
            ? {}
            : { onAutoReviewerChange: props.onProjectAutoReviewerChange })}
          {...(props.onAgentMemoryWritesChange === undefined
            ? {}
            : { onAgentMemoryWritesChange: props.onAgentMemoryWritesChange })}
          {...(props.onGenerationAskAgain === undefined
            ? {}
            : { onGenerationAskAgain: props.onGenerationAskAgain })}
          {...(props.onBrandKitChange === undefined
            ? {}
            : { onBrandKitChange: props.onBrandKitChange })}
          {...(props.onDesignSystemChange === undefined
            ? {}
            : { onDesignSystemChange: props.onDesignSystemChange })}
          {...(props.onGithubProfileChange === undefined
            ? {}
            : { onGithubProfileChange: props.onGithubProfileChange })}
          {...(props.onLinearTargetChange === undefined
            ? {}
            : { onLinearTargetChange: props.onLinearTargetChange })}
          {...(props.linearClient === undefined || props.linearPluginEnabled !== true
            ? {}
            : { linearClient: props.linearClient })}
          {...(props.onWorkStatusFileChange === undefined
            ? {}
            : { onWorkStatusFileChange: props.onWorkStatusFileChange })}
          {...(props.onOwnToolchainChange === undefined
            ? {}
            : { onOwnToolchainChange: props.onOwnToolchainChange })}
          {...(props.onCodeIssueUpdatesChange === undefined
            ? {}
            : { onCodeIssueUpdatesChange: props.onCodeIssueUpdatesChange })}
          {...(props.onWorkDeveloperToolsChange === undefined
            ? {}
            : { onWorkDeveloperToolsChange: props.onWorkDeveloperToolsChange })}
          {...(props.onDesktopRecipeChange === undefined
            ? {}
            : { onDesktopRecipeChange: props.onDesktopRecipeChange })}
          {...(props.onHooksChange === undefined ? {} : { onHooksChange: props.onHooksChange })}
          {...(props.onActionsChange === undefined
            ? {}
            : { onActionsChange: props.onActionsChange })}
          {...(props.projectServerUrl === undefined ? {} : { serverUrl: props.projectServerUrl })}
          {...(props.projectWindowCapability === undefined
            ? {}
            : { windowCapability: props.projectWindowCapability })}
          providerInstances={props.providerController.instances ?? []}
          {...(props.onAddProjectExtraFolder === undefined
            ? {}
            : { onAddExtraFolder: props.onAddProjectExtraFolder })}
          {...(props.onRemoveProjectExtraFolder === undefined
            ? {}
            : { onRemoveExtraFolder: props.onRemoveProjectExtraFolder })}
          onRelink={props.onRelinkProject}
          onRename={props.onRenameProject}
          {...(props.onProjectColorChange === undefined
            ? {}
            : { onColorChange: props.onProjectColorChange })}
          project={project}
          canvasInventory={
            props.canvasClient !== undefined && props.onOpenCanvas !== undefined ? (
              <ProjectCanvasInventory
                client={props.canvasClient}
                onOpenCanvas={props.onOpenCanvas}
                projectId={project.id}
              />
            ) : undefined
          }
        />
      </Suspense>
    );
  }
  // Every other surface returned above, and Code's and Work's welcome tabs became
  // their home drafts, so what is left is Chat's welcome.
  return (
    <NewTaskDraftScopeContext.Provider value={welcomeDraftScope(paneId)}>
      <Suspense
        fallback={
          <NewThreadLoading className="draft-thread folderless-welcome" mode={THREAD_ROUTE.text} />
        }
      >
        <FolderlessWelcome
          startsInBackground
          {...(props.hosts === undefined ? {} : { hosts: props.hosts })}
          {...(props.selectedCreateHostId === undefined
            ? {}
            : { selectedHostId: props.selectedCreateHostId })}
          {...(props.lastSelectedHealthyHostId === undefined
            ? {}
            : { lastSelectedHealthyHostId: props.lastSelectedHealthyHostId })}
          {...(props.createHostViewScope === undefined
            ? {}
            : { viewScope: props.createHostViewScope })}
          {...(props.onSelectCreateHost === undefined
            ? {}
            : { onSelectHost: props.onSelectCreateHost })}
          {...(props.folderlessWelcomeError === undefined
            ? props.folderlessThreadController.errorMessage === undefined
              ? {}
              : { errorMessage: props.folderlessThreadController.errorMessage }
            : { errorMessage: props.folderlessWelcomeError })}
          {...(props.folderlessWelcomeCreating === undefined
            ? {}
            : { creating: props.folderlessWelcomeCreating })}
          {...(props.extensionClient === undefined
            ? {}
            : { extensionClient: props.extensionClient })}
          onCreateFolderlessThread={(
            prompt,
            modelOptionValues,
            extensionSelections,
            attachments,
            stay,
          ) => {
            if (stay !== undefined) {
              return props.onCreateFolderlessThread(
                prompt,
                modelOptionValues,
                paneId,
                extensionSelections,
                attachments,
                stay,
              );
            }
            if (attachments !== undefined) {
              return props.onCreateFolderlessThread(
                prompt,
                modelOptionValues,
                paneId,
                extensionSelections,
                attachments,
              );
            } else if (extensionSelections === undefined) {
              return props.onCreateFolderlessThread(prompt, modelOptionValues, paneId);
            } else {
              return props.onCreateFolderlessThread(
                prompt,
                modelOptionValues,
                paneId,
                extensionSelections,
              );
            }
          }}
          providerGroups={props.draftProviderGroups ?? []}
          {...(props.draftSelectedProviderInstanceId === undefined
            ? {}
            : { selectedProviderInstanceId: props.draftSelectedProviderInstanceId })}
          {...(props.draftSelectedModelId === undefined
            ? {}
            : { selectedModelId: props.draftSelectedModelId })}
          {...(props.onDraftSelectProvider === undefined
            ? {}
            : { onSelectProvider: props.onDraftSelectProvider })}
          {...(openProviderSettings === undefined ? {} : { onOpenSettings: openProviderSettings })}
          onRetry={props.folderlessThreadController.retry}
          status={props.folderlessThreadController.status}
        />
      </Suspense>
    </NewTaskDraftScopeContext.Provider>
  );
}

class CodeWorkspaceErrorBoundary extends Component<
  { readonly children: ReactNode },
  { readonly failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <OctantEmpty
        {...windowRecovery("Reload Octant to try opening this view again.")}
        eyebrow="Workspace"
        state="warning"
        title="View unavailable"
      />
    );
  }
}

type ThreadBoundCodeTab =
  | Extract<WorkspaceTab, { readonly kind: "thread"; readonly mode: typeof THREAD_ROUTE.checkout }>
  | Extract<
      WorkspaceTab,
      {
        readonly kind:
          | "code-file"
          | "code-terminal"
          | "code-test"
          | "code-git"
          | "code-local-review"
          | "apple-workbench";
      }
    >
  | (Extract<WorkspaceTab, { readonly kind: "code-pr" }> & { readonly threadId: ThreadId });

function isCodeWorkspaceTab(tab: WorkspaceTab): tab is ThreadBoundCodeTab {
  if (tab.kind === "code-pr") return tab.threadId !== undefined;
  return (
    (tab.kind === "thread" && tab.mode === THREAD_ROUTE.checkout) ||
    tab.kind === "code-file" ||
    tab.kind === "code-terminal" ||
    tab.kind === "code-test" ||
    tab.kind === "code-git" ||
    tab.kind === "code-local-review" ||
    tab.kind === "apple-workbench"
  );
}

/**
 * A coordinator thread's proposed workers, with the same creation review and
 * planner routes the Project overview uses. Only a thread the window reads as
 * a coordinator (the role, or the designated planner) gets the cards, and one
 * that stopped coordinating keeps those it left until they are declined.
 */
function coordinatorProposalsFor(
  tab: ThreadBoundCodeTab,
  props: WorkspaceViewProps,
  checkoutThreadController: CheckoutThreadController,
  project: ProjectSummary | undefined,
): React.ReactNode {
  if (
    tab.kind !== "thread" ||
    tab.mode !== THREAD_ROUTE.checkout ||
    project?.type !== THREAD_ROUTE.checkout
  )
    return undefined;
  // A partial controller (tests, an early render) may hold no navigation yet.
  const isProjectConversation =
    checkoutThreadController.bootstrap?.projectConversationIds?.includes(tab.threadId) === true;
  const coordinatorNav = checkoutThreadController.navigation?.find(
    (item) =>
      String(item.threadId) === String(tab.threadId) &&
      (item.coordinator === true || item.projectConversation === true),
  );
  const left = checkoutThreadController.navigation?.some(
    (item) => String(item.threadId) === String(tab.threadId) && item.leftProposals === true,
  );
  const coordinatorBootstrap = checkoutThreadController.bootstrap?.threads.find(
    (item) => String(item.id) === String(tab.threadId) && item.coordinator === true,
  );
  const coordinatorThreadId =
    coordinatorNav?.threadId ??
    coordinatorBootstrap?.id ??
    (isProjectConversation || left === true ? tab.threadId : undefined);
  if (coordinatorThreadId === undefined) return undefined;
  return (
    <Suspense fallback={null}>
      <CoordinatorProposalCards
        controller={checkoutThreadController}
        coordinatorThreadId={coordinatorThreadId}
        coordinates={
          coordinatorNav !== undefined ||
          coordinatorBootstrap !== undefined ||
          isProjectConversation
        }
        {...(props.hosts === undefined ? {} : { hosts: props.hosts })}
        onOpenThread={(threadId) => {
          const thread = checkoutThreadController.bootstrap?.threads.find(
            (candidate) => candidate.id === threadId,
          );
          props.onOpenCheckoutThread(
            threadId,
            thread?.title ?? "Thread",
            thread?.projectId ?? project.id,
          );
        }}
        projectId={project.id}
        projectName={project.name}
        projects={props.projects}
        projectAccess={project}
        projectRoot={project.binding.canonicalRoot}
        {...(project.connectedRepository === undefined
          ? {}
          : {
              baseRepository: `${project.connectedRepository.owner}/${project.connectedRepository.repository}`,
            })}
        providerGroups={providerGroupsForProject(
          project,
          props.checkoutProviderGroups ?? props.draftProviderGroups ?? [],
        )}
        {...(props.draftSelectedProviderInstanceId === undefined
          ? {}
          : { selectedProviderInstanceId: props.draftSelectedProviderInstanceId })}
        {...(props.draftSelectedModelId === undefined
          ? {}
          : { selectedModelId: props.draftSelectedModelId })}
        {...(props.onDraftSelectProvider === undefined
          ? {}
          : { onSelectProvider: props.onDraftSelectProvider })}
        {...(props.onDraftCreateCheckoutThread === undefined
          ? {}
          : { onCreateThread: props.onDraftCreateCheckoutThread })}
        {...(project.newThreadWorkspace === undefined
          ? {}
          : { newThreadWorkspace: project.newThreadWorkspace })}
        {...(props.onDraftCreating === undefined ? {} : { creating: props.onDraftCreating })}
        {...(props.onDraftError === undefined ? {} : { errorMessage: props.onDraftError })}
        {...(props.onDraftPendingMessage === undefined
          ? {}
          : { pendingMessage: props.onDraftPendingMessage })}
      />
    </Suspense>
  );
}

function resolveCodeTabProject(
  tab: ThreadBoundCodeTab,
  props: WorkspaceViewProps,
): ProjectSummary | undefined {
  const projectId = props.checkoutThreadController.navigation?.find(
    (item) => String(item.threadId) === String(tab.threadId),
  )?.projectId;
  if (projectId === undefined) return undefined;
  return props.projects.find((project) => String(project.id) === String(projectId));
}

/**
 * The checkout bound to this tab's own thread. In a split, panes render
 * threads other than the controller's focused view, so the focused view's
 * checkout applies only when it belongs to this thread; otherwise the
 * bootstrap thread record supplies the thread–checkout pair the server's
 * checkout authorization will actually accept.
 */
function resolveCodeTabCheckoutId(
  tab: ThreadBoundCodeTab,
  controller: CheckoutThreadController,
): CodeCheckoutId | undefined {
  const view = controller.activeView;
  if (view !== undefined && String(view.thread.id) === String(tab.threadId)) {
    return view.checkout.id;
  }
  return controller.bootstrap?.threads.find((thread) => String(thread.id) === String(tab.threadId))
    ?.checkoutId;
}

/**
 * What Environment knows about the computer of a thread in this mode: the host
 * it runs on, and, only when that is this computer and the window is a local
 * desktop window, the loopback hub administration for Share with visitor.
 */
function threadMoveEnvironmentFor(
  props: WorkspaceViewProps,
  mode: ThreadRoute,
): ThreadMoveEnvironment {
  const host = props.workspace.contextByMode[mode].host;
  const isThisComputer = host === "local";
  const hostName =
    props.hosts?.find((item) => String(item.hostId) === String(host))?.displayName ??
    (isThisComputer ? "This computer" : String(host));
  const hub = isThisComputer ? hubAdministrationOf(props.hostBridge) : undefined;
  return {
    hostName,
    isThisComputer,
    onReviewMove: isThisComputer && props.projectWindowCapability ? props.onReviewMove : undefined,
    ...(hub === undefined ? {} : { hubRequest: hub.hubAdministrationRequest }),
  };
}

/** The scope a New thread draft keeps its words under, and what its composer does beyond any new-task composer's. */
function NewThreadDraftScope(props: {
  readonly scope: string;
  readonly binding: NewThreadDraftBinding;
  readonly children: ReactNode;
}) {
  return (
    <NewTaskDraftScopeContext.Provider value={props.scope}>
      <NewThreadDraftContext.Provider value={props.binding}>
        {props.children}
      </NewThreadDraftContext.Provider>
    </NewTaskDraftScopeContext.Provider>
  );
}

function paneIsActive(props: WorkspaceViewProps, paneId: PaneId): boolean {
  return paneId === (props.focusedPaneId ?? props.workspace.activePaneIds[props.mode]);
}

/**
 * What a thread's Browser preview needs from the shell: whether the Browser is
 * already within reach on screen for this thread (a pane or the bottom panel
 * showing it, or its open side panel), and how to bring it up.
 */
function threadBrowserPreview(
  props: WorkspaceViewProps,
  paneId: PaneId,
  threadId: string,
): {
  readonly browserVisible: boolean;
  readonly onShowBrowser?: () => void;
} {
  const browserVisible =
    props.browserToolThreadId === threadId || threadHasBrowserSurface(props.workspace, threadId);
  const open = props.onOpenThreadBrowser;
  return {
    browserVisible,
    ...(open === undefined ? {} : { onShowBrowser: () => open({ paneId, threadId }) }),
  };
}

/**
 * What a thread's picture-in-picture needs for the other pages of its Browser:
 * the pages its hidden side panel holds, and how to bring one
 * up. A window that cannot bring a page up draws no card for it, and Chat has
 * no Browser and asks for none.
 */
function threadBrowserPageCards(
  props: WorkspaceViewProps,
  paneId: PaneId,
  mode: FolderBoundRoute,
  threadId: string,
): Pick<ThreadActivityPictureInPictureProps, "browserPages" | "onShowBrowserPage"> {
  const browserPages = props.threadBrowserPages?.get(threadUtilityDockKey(mode, threadId));
  const open = props.onOpenThreadBrowserPage;
  if (browserPages === undefined || open === undefined) return {};
  return { browserPages, onShowBrowserPage: (tabId) => open({ paneId, threadId, tabId }) };
}

/**
 * What the Environment's Changes section needs to list this thread's pull
 * requests: the host's cached summaries from the navigation item, the app
 * route the sidebar row already uses, and the same external-link path. Each is
 * left out when the host has none, so the section draws nothing for it.
 */
function threadPullRequestProps(
  props: WorkspaceViewProps,
  checkoutThreadController: CheckoutThreadController,
  threadId: string,
): {
  readonly threadPullRequests?: ThreadBoardPullRequestSummaries;
  readonly onOpenThreadPullRequest?: (identity: ThreadBoardPullRequestIdentity) => void;
  readonly onOpenThreadPullRequestOnGithub?: (identity: ThreadBoardPullRequestIdentity) => void;
  readonly threadIssues?: ThreadTouchedIssues;
  readonly onOpenThreadPage: (url: string) => void;
  readonly linkedIssues?: ReadonlyArray<ThreadLinkedIssue>;
  readonly onLinkIssue: (reference: string) => Promise<string | undefined>;
  readonly onUnlinkIssue: (issue: LinkedIssueRef) => Promise<string | undefined>;
  readonly pullRequestLinking?: PullRequestLinking;
} {
  const entry = checkoutThreadController.navigation?.find(
    (item) => String(item.threadId) === threadId,
  );
  const summaries = entry?.pullRequestSummaries;
  const issues = entry?.touchedIssues;
  const linkedIssues = entry?.linkedIssues;
  const changeLinks = async (
    command:
      | { readonly kind: typeof THREAD_COMMAND.checkout.linkIssue; readonly reference: string }
      | {
          readonly kind: typeof THREAD_COMMAND.checkout.unlinkIssue;
          readonly issue: LinkedIssueRef;
        },
  ): Promise<string | undefined> => {
    const result = await checkoutThreadController.execute({
      ...command,
      threadId: decodeThreadId(threadId),
    });
    if (result?.kind !== "thread-issue-links") {
      return (
        checkoutThreadController.lastExecuteError.current?.message ?? "The issue was not changed."
      );
    }
    return result.outcome.status === "refused"
      ? issueLinkRefusalMessage(result.outcome.reason, result.outcome.host)
      : undefined;
  };
  const openTab = props.onOpenThreadPullRequestTab;
  const open =
    props.onSelectPullRequest ??
    (openTab === undefined
      ? undefined
      : (identity: ThreadBoardPullRequestIdentity) =>
          openTab(decodeThreadId(threadId), identity, `#${String(identity.number)}`));
  const hostBridge = props.hostBridge;
  return {
    ...(summaries === undefined ? {} : { threadPullRequests: summaries }),
    ...(issues === undefined ? {} : { threadIssues: issues }),
    ...(linkedIssues === undefined ? {} : { linkedIssues }),
    onLinkIssue: (reference) => changeLinks({ kind: THREAD_COMMAND.checkout.linkIssue, reference }),
    onUnlinkIssue: (issue) => changeLinks({ kind: THREAD_COMMAND.checkout.unlinkIssue, issue }),
    ...(checkoutThreadController.bootstrap?.pullRequestLinkSupported === true &&
      pullRequestLinkingOf(props, checkoutThreadController, threadId)),
    onOpenThreadPage: (url: string) => openExternalUrl(hostBridge, url),
    ...(open === undefined ? {} : { onOpenThreadPullRequest: open }),
    onOpenThreadPullRequestOnGithub: (identity: ThreadBoardPullRequestIdentity) => {
      const url = githubPullRequestUrl(
        identity,
        projectRepositoryHost(props.projects, identity.projectId),
      );
      if (url !== undefined) openExternalUrl(hostBridge, url);
    },
  };
}

/**
 * What linking a pull request by hand needs: the repository `#12` stands for
 * (the thread's own, or the Project's where the thread works in a plain
 * folder), the host an address must name, and the two commands.
 */
function pullRequestLinkingOf(
  props: WorkspaceViewProps,
  controller: CheckoutThreadController,
  threadId: string,
): { readonly pullRequestLinking?: PullRequestLinking } {
  const thread = controller.bootstrap?.threads.find((entry) => String(entry.id) === threadId);
  if (thread === undefined) return {};
  const project = props.projects.find((entry) => String(entry.id) === String(thread.projectId));
  const connected =
    project?.type === THREAD_ROUTE.checkout ? project.connectedRepository : undefined;
  const own = thread.deliveryTarget.proposedBaseRepository;
  const change =
    (act: CheckoutThreadController["linkPullRequest"]): PullRequestLinking["onLink"] =>
    async (identity) => {
      const outcome = await act(thread.id, identity);
      return outcome.status === "ok" ? undefined : outcome.message;
    };
  return {
    pullRequestLinking: {
      projectId: thread.projectId,
      repository:
        own.startsWith("local/") && connected !== undefined
          ? `${connected.owner}/${connected.repository}`
          : own,
      host: projectRepositoryHost(props.projects, String(thread.projectId)),
      client: controller.client,
      onLink: change(controller.linkPullRequest),
      onUnlink: change(controller.unlinkPullRequest),
    },
  };
}

/**
 * Worktree setup for the thread a pane shows, as the Environment row's action.
 * Absent while the thread's view has not loaded, for a view of another thread,
 * and for a remote checkout, which has no worktrees to prepare here.
 */
function worktreeSetupFor(
  open: ((target: PreparationTarget) => void) | undefined,
  view: CheckoutThreadController["activeView"],
  threadId: unknown,
): { readonly onOpenWorktrees?: () => void } {
  if (
    open === undefined ||
    view === undefined ||
    String(view.thread.id) !== String(threadId) ||
    view.checkout.kind === "remote-root"
  ) {
    return {};
  }
  return {
    onOpenWorktrees: () =>
      open({
        projectId: view.thread.projectId,
        thread: {
          threadId: view.thread.id,
          checkoutId: view.checkout.id,
          ...(view.checkout.head.kind === "none" ? {} : { head: view.checkout.head.oid }),
        },
      }),
  };
}

function threadBrowserReveal(
  onRevealBrowserActivity: WorkspaceViewProps["onRevealBrowserActivity"],
  paneId: PaneId,
  threadId: string,
): {
  readonly onOpenBrowser?: (activity: { readonly sessionIds: ReadonlyArray<string> }) => void;
} {
  if (onRevealBrowserActivity === undefined) return {};
  return {
    onOpenBrowser: (activity) =>
      onRevealBrowserActivity({
        paneId,
        threadId,
        sessionIds: activity.sessionIds,
      }),
  };
}

interface FolderlessWorkspaceHostProps {
  /** Whether Strict is on for this computer's text conversations. */
  readonly strict: boolean;
  readonly threadMove?: ThreadMoveEnvironment;
  readonly memoryProposalClient?: ProjectMemoryProposalClient;
  readonly agentRunClient?: AgentRunClient;
  readonly folderlessThreadClient: FolderlessThreadClient;
  readonly folderlessThreadReadCursorStore: FolderlessThreadReadCursorStore;
  readonly active?: boolean;
  readonly extensionClient?: ExtensionClient;
  readonly browserAutomationClient?: BrowserAutomationClient;
  readonly browserVisible?: boolean;
  readonly onShowBrowser?: () => void;
  readonly hostBridge?: OctantHostBridge;
  readonly onOpenSettings?: () => void;
  readonly onClearCanvasSelections: () => void;
  readonly onAttachCanvasContext: (selection: CanvasContextSelection) => void;
  readonly onRemoveCanvasSelection: (selectionId: CanvasContextSelectionId) => void;
  readonly pendingCanvasSelections: ReadonlyArray<CanvasContextSelection>;
  readonly projectServerUrl?: string;
  readonly projectWindowCapability?: string;
  readonly canvasClient?: CanvasClient;
  readonly imageGenerationClient?: ImageGenerationClient;
  readonly serviceOfferClient?: ServiceOfferClient;
  /** Every image profile, custom image sources included, computed once by the shell. */
  readonly imageGenerationProfiles?: ReadonlyArray<ImageGenerationProfileView>;
  readonly onOpenConnectorSettings?: () => void;
  readonly onOpenImageSettings?: () => void;
  readonly hostId?: string;
  readonly onOpenCanvasReference?: (card: CanvasThreadReferenceCard) => void;
  readonly onOpenCitedFile?: (file: CitedFile) => void;
  readonly onCanvasReferencesObserved?: (
    threadId: string,
    cards: ReadonlyArray<CanvasThreadReferenceCard>,
  ) => void;
  readonly onThreadHandedOff?: (threadId: string, outcome: ThreadHandOffOutcome) => void;
  /** Opens another text thread as a workspace tab — e.g. a branch just minted. */
  readonly onOpenThread?: (threadId: ThreadId, title: string, projectId?: ProjectId) => void;
  /** Opens the Side Chat tab for a sidecar the host has already resolved. */
  readonly onOpenSideChat?: (sidecar: SideChatSidecar) => void;
  readonly projects: ReadonlyArray<ProjectSummary>;
  readonly onCreateProject?: (
    mode: typeof THREAD_ROUTE.text,
    name: string,
  ) => Promise<ProjectId | undefined>;
  readonly providerController: ProviderController;
  readonly tab: Extract<WorkspaceTab, { kind: "thread"; mode: typeof THREAD_ROUTE.text }>;
  readonly threadId: Extract<
    WorkspaceTab,
    { kind: "thread"; mode: typeof THREAD_ROUTE.text }
  >["threadId"];
  /** Opens the Agents tool; with a run id, on that subagent. */
  readonly onOpenAgents?: (runId?: string) => void;
  readonly environmentOpen?: boolean;
  readonly revealTurnId?: import("@octant/contracts/folderless-threads").FolderlessTurnId;
  readonly onTurnRevealed?: () => void;
  readonly usageDashboardClient?: UsageDashboardClient;
  readonly spendCeilingClient?: import("@octant/client-runtime").SpendCeilingClient;
  readonly spendCeilingShown?: boolean;
  readonly onOpenUsageDashboard?: (filter: UsageQueryFilter) => void;
  readonly automationClient?: AutomationClient;
  readonly onOpenRoutine?: (automationId: string) => void;
}

function FolderlessWorkspaceHost(props: FolderlessWorkspaceHostProps) {
  const controller = useFolderlessThreadController({
    // The App-level controller already refreshes navigation from the Machine
    // change feed; a second timer here only repeated its reads once a second.
    navigationRefreshMs: 0,
    activeThreadId: props.threadId,
    client: props.folderlessThreadClient,
    readCursorStore: props.folderlessThreadReadCursorStore,
  });
  // Wait for the host's thread before mounting the environment, personal
  // moves or the browser preview. A Tools off conversation uses none of them.
  if (controller.activeView === undefined || controller.activeView.thread.toolsOff === true) {
    return (
      <Suspense fallback={<OctantEmpty state="loading" title="Loading thread" />}>
        <FolderlessWorkspace
          controller={controller}
          {...(props.hostId === undefined ? {} : { hostId: props.hostId as HostId })}
          {...(props.revealTurnId === undefined ? {} : { revealTurnId: props.revealTurnId })}
          {...(props.onTurnRevealed === undefined ? {} : { onTurnRevealed: props.onTurnRevealed })}
        />
      </Suspense>
    );
  }
  return <OrdinaryFolderlessWorkspace {...props} controller={controller} />;
}

function OrdinaryFolderlessWorkspace(
  props: FolderlessWorkspaceHostProps & { readonly controller: FolderlessThreadController },
) {
  const { controller } = props;
  const transfer = usePersonalMove(
    String(props.threadId),
    props.threadMove?.isThisComputer ? props.projectServerUrl : undefined,
    props.projectWindowCapability,
  );
  const createProject = props.onCreateProject;
  const providerOrder = props.providerController.defaults?.providerOrder ?? [];
  const providerGroups = useMemo(
    () =>
      buildModelPickerGroups({
        instances: props.providerController.instances ?? [],
        observedByInstance: props.providerController.observedByInstance ?? new Map(),
        providerOrder,
        hiddenModels: props.providerController.defaults?.hiddenModels ?? [],
        mode: THREAD_ROUTE.text,
      }),
    [
      props.providerController.instances,
      props.providerController.observedByInstance,
      providerOrder,
      props.providerController.defaults?.hiddenModels,
    ],
  );
  return (
    <Suspense fallback={<OctantEmpty state="loading" title="Loading workspace" />}>
      <FolderlessEnvironment
        {...(props.threadMove === undefined
          ? {}
          : { threadMove: { ...props.threadMove, transfer } })}
        {...(props.active === undefined ? {} : { active: props.active })}
        {...(props.agentRunClient === undefined ? {} : { agentRunClient: props.agentRunClient })}
        {...(props.onOpenAgents === undefined ? {} : { onOpenAgents: props.onOpenAgents })}
        controller={controller}
        {...(props.environmentOpen === undefined ? {} : { environmentOpen: props.environmentOpen })}
        {...(props.usageDashboardClient === undefined
          ? {}
          : { usageDashboardClient: props.usageDashboardClient })}
        {...(props.spendCeilingClient === undefined
          ? {}
          : { spendCeilingClient: props.spendCeilingClient })}
        {...(props.spendCeilingShown === true ? { spendCeilingShown: true } : {})}
        {...(props.onOpenUsageDashboard === undefined
          ? {}
          : { onOpenUsageDashboard: props.onOpenUsageDashboard })}
        {...(props.automationClient === undefined
          ? {}
          : { automationClient: props.automationClient })}
        {...(props.onOpenRoutine === undefined ? {} : { onOpenRoutine: props.onOpenRoutine })}
        projects={props.projects}
        tab={props.tab}
      >
        <ThreadActivityPictureInPicture
          enabled={
            props.browserAutomationClient !== undefined &&
            controller.activeView !== undefined &&
            String(controller.activeView.thread.id) === String(props.threadId)
          }
          {...(props.browserAutomationClient === undefined
            ? {}
            : { browserClient: props.browserAutomationClient })}
          browserVisible={props.browserVisible === true}
          {...(props.onShowBrowser === undefined ? {} : { onShowBrowser: props.onShowBrowser })}
          {...(props.hostBridge === undefined ? {} : { hostBridge: props.hostBridge })}
          threadId={props.threadId as never}
        >
          <Suspense fallback={<OctantEmpty state="loading" title="Loading thread" />}>
            <FolderlessWorkspace
              {...(transfer?.notice === undefined
                ? {}
                : { readOnly: true, moveNotice: transfer.notice })}
              controller={controller}
              providerGroups={providerGroups}
              strict={props.strict}
              {...(props.revealTurnId === undefined ? {} : { revealTurnId: props.revealTurnId })}
              {...(props.onTurnRevealed === undefined
                ? {}
                : { onTurnRevealed: props.onTurnRevealed })}
              {...(props.onOpenSettings === undefined
                ? {}
                : { onOpenSettings: props.onOpenSettings })}
              onClearCanvasSelections={props.onClearCanvasSelections}
              onAttachCanvasContext={props.onAttachCanvasContext}
              onRemoveCanvasSelection={props.onRemoveCanvasSelection}
              pendingCanvasSelections={props.pendingCanvasSelections}
              {...(props.extensionClient === undefined
                ? {}
                : { extensionClient: props.extensionClient })}
              {...(props.memoryProposalClient === undefined
                ? {}
                : { memoryProposalClient: props.memoryProposalClient })}
              {...(props.automationClient === undefined
                ? {}
                : { automationClient: props.automationClient })}
              {...(props.browserAutomationClient === undefined
                ? {}
                : { browserAutomationClient: props.browserAutomationClient })}
              {...(props.projectServerUrl === undefined
                ? {}
                : { serverUrl: props.projectServerUrl })}
              {...(props.projectWindowCapability === undefined
                ? {}
                : { windowCapability: props.projectWindowCapability })}
              {...(props.providerController.snapshot === undefined
                ? {}
                : { providerSnapshot: props.providerController.snapshot })}
              {...(props.canvasClient === undefined ? {} : { canvasClient: props.canvasClient })}
              {...(props.imageGenerationClient === undefined
                ? {}
                : { imageGenerationClient: props.imageGenerationClient })}
              {...(props.serviceOfferClient === undefined
                ? {}
                : { serviceOfferClient: props.serviceOfferClient })}
              {...(props.imageGenerationProfiles === undefined
                ? {}
                : { imageGenerationProfiles: props.imageGenerationProfiles })}
              {...(props.onOpenConnectorSettings === undefined
                ? {}
                : { onOpenConnectorSettings: props.onOpenConnectorSettings })}
              {...(props.onOpenImageSettings === undefined
                ? {}
                : { onOpenImageSettings: props.onOpenImageSettings })}
              {...(props.hostId === undefined ? {} : { hostId: props.hostId as HostId })}
              {...(props.onOpenCanvasReference === undefined
                ? {}
                : { onOpenCanvas: props.onOpenCanvasReference })}
              {...(props.onOpenCitedFile === undefined
                ? {}
                : { onOpenCitedFile: props.onOpenCitedFile })}
              {...(props.onCanvasReferencesObserved === undefined
                ? {}
                : { onCanvasReferencesObserved: props.onCanvasReferencesObserved })}
              {...(props.onThreadHandedOff === undefined
                ? {}
                : { onThreadHandedOff: props.onThreadHandedOff })}
              {...(props.onOpenThread === undefined
                ? {}
                : {
                    onThreadBranched: (thread: ThreadWithoutFolder) =>
                      props.onOpenThread?.(thread.id, thread.title, thread.projectId),
                  })}
              {...(props.onOpenSideChat === undefined
                ? {}
                : { onOpenSideChat: props.onOpenSideChat })}
              moveToProject={{
                projects: props.projects.flatMap((project) =>
                  project.type === THREAD_ROUTE.text && project.lifecycle === "active"
                    ? [{ id: project.id, name: project.name }]
                    : [],
                ),
                ...(createProject === undefined
                  ? {}
                  : { onCreateProject: (name: string) => createProject(THREAD_ROUTE.text, name) }),
              }}
            />
          </Suspense>
        </ThreadActivityPictureInPicture>
      </FolderlessEnvironment>
    </Suspense>
  );
}

function collectProjectOverviews(
  workspace: WorkspaceViewProps["workspace"],
): ReadonlyArray<ProjectOverviewDraftRef> {
  const found: ProjectOverviewDraftRef[] = [];
  visitWorkspacePanes(workspace, (_paneId, surface) => {
    if (
      surface.kind === "project" &&
      (surface.mode === THREAD_ROUTE.text || surface.mode === THREAD_ROUTE.folder)
    ) {
      found.push({ mode: surface.mode, projectId: String(surface.projectId) });
    }
  });
  return found;
}

function collectPaneDrafts(
  workspace: WorkspaceViewProps["workspace"],
): ReadonlyArray<PaneDraftRef> {
  const found: PaneDraftRef[] = [];
  visitWorkspacePanes(workspace, (paneId, surface) => {
    if (surface.kind === "draft-thread" || surface.kind === "welcome") {
      found.push({ mode: surface.mode, paneId });
    }
  });
  return found;
}

function visitWorkspacePanes(
  workspace: WorkspaceViewProps["workspace"],
  visitPane: (paneId: string, surface: WorkspaceTab) => void,
): void {
  const visit = (layout: WorkspaceLayoutNode): void => {
    if (layout.kind === "pane") {
      visitPane(String(layout.paneId), layout.surface);
      return;
    }
    visit(layout.first);
    visit(layout.second);
  };
  visit(workspace.layouts[THREAD_ROUTE.text]);
  visit(workspace.layouts[THREAD_ROUTE.folder]);
  visit(workspace.layouts[THREAD_ROUTE.checkout]);
}

function findWorkspacePane(
  workspace: WorkspaceViewProps["workspace"],
  paneId: PaneId,
): WorkspacePane | undefined {
  for (const mode of THREAD_ROUTES) {
    const found = findPaneInLayout(workspace.layouts[mode], paneId);
    if (found !== undefined) return found;
  }
  return undefined;
}

function findPaneInLayout(layout: WorkspaceLayoutNode, paneId: PaneId): WorkspacePane | undefined {
  if (layout.kind === "pane") {
    return String(layout.paneId) === String(paneId) ? layout : undefined;
  }
  return findPaneInLayout(layout.first, paneId) ?? findPaneInLayout(layout.second, paneId);
}

/**
 * A pane's header is the one title row a surface gets: its name, its Project,
 * and the way to close it. Start screens and readers carry their own heading
 * or need none, so alone in the window they keep the sheet's top row
 * clear.
 */
function singlePaneSurfaceNeedsHeader(surface: WorkspaceTab | undefined): boolean {
  if (surface === undefined) return false;
  switch (surface.kind) {
    case "welcome":
    case "draft-thread":
    case "settings":
      return false;
    default:
      return true;
  }
}

function WorkProjectOverviewSlot(props: {
  readonly availability?: ProjectAvailability;
  readonly client?: WorkOverviewClient;
  readonly threadClient?: FolderThreadClient;
  readonly turnClient?: FolderTurnClient;
  readonly threads?: ReadonlyArray<ThreadWithFolderGrant>;
  readonly navigationRows?: ReadonlyArray<ThreadNavigationItem>;
  readonly changeRevision?: number;
  readonly hostId?: import("@octant/contracts/host").HostId;
  readonly onRefreshThreads?: () => void;
  readonly researchClient?: WorkResearchClient;
  readonly mutationClient?: WorkMutationClient;
  readonly onReloadPromotion: () => Promise<void>;
  readonly onOpenThread?: (threadId: string) => void;
  readonly overviewModel?: WorkOverviewModel;
  readonly projectId: ProjectId;
  readonly providerGroups: ReadonlyArray<import("@octant/domain").PickerGroup>;
}) {
  const researchController = useWorkResearchController({
    client: props.researchClient,
    enabled: props.researchClient !== undefined,
    projectId: props.projectId,
    // Finalizing a report writes the deliverable through the ordinary Work
    // artifact workflow; without that authority the panel omits the affordance
    // instead of offering a control the host would refuse.
    ...(props.mutationClient === undefined ? {} : { mutationClient: props.mutationClient }),
  });
  const controller = useWorkOverviewController({
    ...(props.availability === undefined ? {} : { availability: props.availability }),
    client: props.client,
    enabled: props.client !== undefined && props.overviewModel === undefined,
    projectId: props.projectId,
  });
  const model =
    props.overviewModel ??
    (props.client !== undefined
      ? controller.model
      : buildWorkOverviewModel(
          props.availability === undefined ? {} : { availability: props.availability },
        ));
  useEffect(() => {
    if (
      props.overviewModel !== undefined ||
      props.client === undefined ||
      controller.status !== "ready"
    ) {
      return;
    }
    // Provider turns can create artifacts after this Project was selected;
    // sync promotion only after the overview has read the authoritative projection.
    void props.onReloadPromotion();
  }, [
    controller.status,
    props.client,
    props.onReloadPromotion,
    props.overviewModel,
    props.projectId,
  ]);
  return (
    <Suspense fallback={<OctantEmpty state="loading" title="Loading workspace" />}>
      <WorkOverview
        {...(props.threadClient?.readCoordinator === undefined
          ? {}
          : {
              coordinator: (
                <Suspense fallback={null}>
                  <WorkProjectCoordinator
                    client={props.threadClient}
                    {...(props.turnClient === undefined ? {} : { turnClient: props.turnClient })}
                    {...(props.hostId === undefined ? {} : { hostId: props.hostId })}
                    {...(props.changeRevision === undefined
                      ? {}
                      : { changeRevision: props.changeRevision })}
                    {...(props.navigationRows === undefined
                      ? {}
                      : { navigationRows: props.navigationRows })}
                    onOpenThread={(threadId) => props.onOpenThread?.(String(threadId))}
                    {...(props.onRefreshThreads === undefined
                      ? {}
                      : { onRefreshThreads: props.onRefreshThreads })}
                    projectId={props.projectId}
                    providerGroups={props.providerGroups}
                    threads={props.threads ?? []}
                  />
                </Suspense>
              ),
            })}
        {...(props.researchClient === undefined
          ? {}
          : {
              research: (
                <WorkResearchPanel
                  briefs={researchController.briefs}
                  status={researchController.status}
                  onRetry={researchController.reload}
                  onCreateBrief={researchController.createBrief}
                  onAddSource={researchController.addSource}
                  onRevokeSource={researchController.revokeSource}
                  onRecordEvidence={researchController.recordEvidence}
                  onRecordClaim={researchController.recordClaim}
                  {...(props.mutationClient === undefined
                    ? {}
                    : { onFinalizeReport: researchController.finalizeReport })}
                />
              ),
            })}
        model={model}
      />
    </Suspense>
  );
}

/**
 * Who would answer a new thread's prompts at Auto on the chosen provider, by
 * the account's choice; the Project's own choice applies once the thread is
 * created.
 */
function draftAutoReview(props: WorkspaceViewProps): {
  readonly autoSupported?: true;
  readonly autoReview?: AutoReview;
} {
  const autoReview = autoReviewFor({
    providerInstanceId: props.draftSelectedProviderInstanceId,
    instances: props.providerController.instances,
    observedByInstance: props.providerController.observedByInstance,
    chosen: props.checkoutThreadController.bootstrap?.settings.autoReviewer,
    shieldModel: props.checkoutThreadController.bootstrap?.settings.shieldModel,
  });
  if (autoReview === undefined) return {};
  return autoReview.status === "reviewer" ? { autoSupported: true, autoReview } : { autoReview };
}

/** Why the host did not link or unlink an issue, in the person's words. */
function issueLinkRefusalMessage(reason: ThreadIssueLinkRefusal, host?: string): string {
  switch (reason) {
    case "invalid-reference":
      return "Type #12, owner/repo#12, an issue link or a Linear identifier such as ENG-12.";
    case "not-found":
      return "Linear has no issue with that identifier.";
    case "too-many":
      return "A thread links at most ten issues. Unlink one first.";
    case "not-linked":
      return "That issue is not linked to this thread.";
    case "linear-unavailable":
      return "Linear could not be reached. Check Settings › Integrations.";
    case "github-signed-out":
      return host === undefined
        ? "No GitHub sign-in reaches this Project's remote. If it is on GitHub Enterprise, run gh auth login --hostname with its address, then link again."
        : `Not signed in to ${host}. Run gh auth login --hostname ${host}, then link again.`;
  }
}

/** Why the host did not move a thread into its own worktree, in the person's words. */
export function worktreeMoveRefusalMessage(
  reason: ThreadWorktreeMoveRefusal,
  paths: ReadonlyArray<string> | undefined,
  submodulePaths?: ReadonlyArray<string>,
  nestedRepositoryPaths?: ReadonlyArray<string>,
  workingThreadTitles?: ReadonlyArray<string>,
): string {
  switch (reason) {
    case "already-own-worktree":
      return "This thread already works in a worktree of its own.";
    case "not-a-repository":
      return "This folder is not a Git repository, so it has no worktrees.";
    case "server-project":
      return "A thread in a Project on a server cannot move into a worktree here.";
    case "plan":
      return "Plan access is read-only. Change the access level first.";
    case "turn-running":
      return "Wait until the current turn finishes.";
    case "checkout-in-use":
      return `${checkoutInUseSentence(workingThreadTitles)} Try again when ${(workingThreadTitles?.length ?? 1) > 1 ? "they finish" : "it finishes"}.`;
    case "capture-failed":
      return "This checkout's changes could not be read, so nothing was moved.";
    case "nested-changes": {
      const sub = submodulePaths ?? [];
      const repo = nestedRepositoryPaths ?? [];
      if (sub.length > 0 && repo.length > 0) {
        return `Submodule ${sub.join(", ")} has uncommitted changes (commit them there first), and ${repo.join(", ")} is a nested repository under an untracked folder (move it out, add it to .gitignore, or add it as a submodule). Nothing was moved.`;
      }
      if (sub.length > 0) {
        return `Changes inside ${sub.join(", ")} cannot be copied into a worktree. Commit them there first; nothing was moved.`;
      }
      if (repo.length > 0) {
        return `${repo.join(", ")} is a separate repository inside an untracked folder and cannot be copied into a worktree. Move it out, add it to .gitignore, or add it as a submodule; nothing was moved.`;
      }
      return `Changes inside ${(paths ?? []).join(", ") || "a submodule or nested repository"} cannot be copied into a worktree. Commit submodule changes, or move an untracked nested repository out, add it to .gitignore, or add it as a submodule; nothing was moved.`;
    }
    case "apply-failed":
      return "The changes could not be copied into the new worktree, so nothing was moved.";
    case "working-folder":
      return "This thread works in another of the Project's folders, which a worktree of the main folder does not hold. Start a new thread there instead; nothing was moved.";
    case "unavailable":
      return "The worktree could not be created. Nothing was moved.";
  }
}

/**
 * A subagent's own tab. Its header names the thread that started it, read from
 * the window's own thread lists, and leads back to that thread in its mode.
 */
function SubagentTab(props: {
  readonly props: WorkspaceViewProps;
  readonly tab: Extract<WorkspaceTab, { readonly kind: "agent-run" }>;
}) {
  const view = props.props;
  const tab = props.tab;
  const parentId = String(tab.parentThreadId);
  if (view.agentRunClient === undefined) {
    return (
      <OctantEmpty
        eyebrow="Agent"
        message="This window cannot read agents."
        state="warning"
        title={tab.title}
      />
    );
  }
  const parent =
    tab.mode === THREAD_ROUTE.checkout
      ? (view.checkoutThreadController.navigation ?? []).find(
          (thread) => String(thread.threadId) === parentId,
        )
      : undefined;
  const workParent =
    tab.mode === THREAD_ROUTE.folder
      ? view.folderThreads?.find((thread) => String(thread.id) === parentId)
      : undefined;
  const parentTitle = parent?.title ?? workParent?.title;
  const openParent = (): void => {
    if (tab.mode === THREAD_ROUTE.checkout) {
      view.onOpenCheckoutThread(
        decodeThreadId(parentId),
        parentTitle ?? "Thread",
        parent?.projectId,
      );
    } else if (tab.mode === THREAD_ROUTE.text) {
      view.onOpenFolderlessThread?.(decodeThreadId(parentId), parentTitle ?? "Thread");
    } else if (workParent !== undefined) {
      view.onOpenFolderThread?.(decodeThreadId(parentId), workParent.projectId, workParent.title);
    }
  };
  const canOpenParent =
    tab.mode === THREAD_ROUTE.checkout ||
    (tab.mode === THREAD_ROUTE.text && view.onOpenFolderlessThread !== undefined) ||
    (workParent !== undefined && view.onOpenFolderThread !== undefined);
  return (
    <Suspense fallback={<OctantEmpty state="loading" title="Loading agent" />}>
      <SubagentThread
        client={view.agentRunClient}
        parentThreadId={tab.parentThreadId}
        runId={String(tab.runId)}
        title={tab.title}
        {...(parentTitle === undefined ? {} : { parentTitle })}
        {...(canOpenParent ? { onOpenParent: openParent } : {})}
        {...(tab.mode !== THREAD_ROUTE.checkout || view.onReviewSubagentChanges === undefined
          ? {}
          : { onReviewChanges: view.onReviewSubagentChanges })}
        {...(view.nativeHarnessClient === undefined ? {} : { requests: view.nativeHarnessClient })}
      />
    </Suspense>
  );
}
