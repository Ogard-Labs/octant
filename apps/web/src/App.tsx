import type { AutomationCatalogSource } from "./app/ReaderPagesContainer";
import {
  defaultDraftScope,
  TEXT_WELCOME_KEY,
  overviewDraftScope,
  welcomeDraftScope,
} from "./composer/threadDraftScopes";
import {
  THREAD_REMOTE_ACTION,
  THREAD_ROUTES,
  THREAD_ROUTE,
  THREAD_COMMAND,
} from "@octant/contracts/thread-protocol";
import { decodeThreadId, type ThreadId } from "@octant/contracts/thread-id";
import { StorageHostProvider, localStorageAvailable } from "./storage/storageHost";
import { StorageThreadProvider } from "./storage/StorageThread";
import {
  bindStorageFiles,
  cancelStorageFile,
  hasStorageOriginal,
  StorageSelectionError,
  type CancelStorageLinks,
} from "./storage/storageDraft";
import type { FirstSendAttempt, FirstSendSource } from "./composer/firstSendStore";
import type { FirstSendIdentity } from "./composer/firstSend";
import { CheckoutTurnAttributionRevealContext } from "./checkout/checkoutTurnAttributionReveal";
import {
  ComposerArtifactHostContext,
  type ComposerArtifactHost,
} from "./composer/artifactCommands";
import {
  rememberedProjectDestination,
  type CodeProjectDestination,
} from "./projects/codeProjectDestination";
import {
  noteTypedComposerText,
  threadDraftScope,
  typedSendClaim,
} from "@octant/client-runtime/typed-composer-text";
import type { RevealedThreadTurn } from "./shell/WorkspaceView";
import { attachmentMediaType } from "./composer/attachmentMediaType";
import { OctantEmpty } from "./ui/base/OctantEmpty";
import { AgentThreadAttributionProvider } from "./agentAccess/agentThreadAttribution";
import { QuestionnaireDraftsProvider } from "./transcript/questionnaireDrafts";
import type { PreparationTarget } from "./projects/WorktreePreparationDialog";
import { WorktreeLaunchContext, type WorktreeLaunch } from "./checkout/worktreeLaunchContext";
import { requestCodeSearch } from "./checkout/codeSearchRequest";
import type { trackWorktreeLaunch } from "./checkout/WorktreeLaunchProgress";
import type { CodeReviewFileRequest } from "./checkout/codeReviewNavigation";
import type { CitedFile } from "./markdown/citedFile";
import { SidebarThreadTabsContext, type SidebarThreadTabs } from "./shell/sidebarThreadTabs";
import { autoReviewFor } from "./checkout/autoReview";
import {
  createTabActivationRegistry,
  TabActivationProvider,
  type TabActivationRegistry,
} from "./shell/TabActivation";
import {
  addedTerminalId,
  dockTerminalTabKey,
  workspaceDockTabId,
} from "./dockModules/workspaceDockTab";
import { useMenuBarThread } from "./shell/useMenuBarThread";
import { botStatus } from "./bots/botStatus";
import { MenuBarNavigator, useNavigatorWindow } from "./navigator/MenuBarNavigator";
import {
  MODEL_CHOICE_CHANGED,
  holdBackLinkedModel,
  readLastModelChoice,
  rememberModelChoice,
} from "./providers/modelChoiceMemory";
import {
  discardNewTaskDraftForPane,
  discardNewThreadDraft,
  NewTaskDraftsContext,
  newThreadDraftHasContent,
  newThreadDraftScope,
} from "./composer/useNewTaskPrompt";
import { afterDraftKept } from "./composer/newThreadDrafts";
import type { SavedComposerDraft } from "./composer/composerStashStore";
import type { ComposerStashTodo } from "./composer/composerStashDraft";
import { StreamRepliesContext } from "./transcript/streamReplies";
import { useThreadTaskList } from "./transcript/threadTaskLists";
import { NextMessageSuggestionsContext } from "./followUps/FollowUpSuggestionChips";
import {
  REPLY_DETAIL_DESCRIPTIONS,
  REPLY_DETAIL_LABELS,
  ReplyDetailContext,
  ReplyDetailSourceContext,
  type ReplyDetailSource,
  type ReplyDetailThread,
} from "./transcript/replyDetail";
import {
  effectiveReplyDetail,
  nextReplyDetailLevel,
  threadReplyDetailOverride,
  withThreadReplyDetail,
} from "@octant/domain/reply-detail-policy";
import { useReplyDetailShortcut } from "./shell/useReplyDetailShortcut";
import { replyDetailThreadInFront } from "./transcript/replyDetailTarget";
import { ImageJobChangeRevisionContext } from "./image/ImageJobChangeRevision";
import { CanvasChoiceAnswersChangeRevisionContext } from "./canvas/CanvasChoiceAnswersChangeRevision";
import {
  CanvasGeneratorContext,
  type CanvasGeneratorKind,
  type CanvasGeneratorPort,
} from "./canvas/canvasGeneratorContext";
import type { ContextClient } from "@octant/client-runtime/context-client";
import type { FolderlessThreadClient } from "@octant/client-runtime/folderless-thread-client";
import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import {
  activePaneContext,
  defaultPermissionModeFor,
  listEligibleImageProfiles,
} from "@octant/domain";
import { SpeechCapabilityProvider } from "./voice/SpeechCapabilityContext";
import { useActiveReadAloud } from "./voice/useReadAloud";
import { useVoiceCall } from "./voice/VoiceCallContext";
import { providerTerminalOffer } from "./checkout/providerTerminalOffer";
import { threadAccessOf, folderAccessOf } from "@octant/domain/guardrail-policy";
import type { ComputerUseClient } from "@octant/client-runtime/computer-use-client";
import {
  findThreadWithFolderGrant,
  FolderThreadClientFailure,
  type FolderThreadClient,
} from "@octant/client-runtime/folder-thread-client";
import { threadPaneActions } from "./app/threadPaneActions";
import { useNewThreadDraftSession } from "./app/useNewThreadDraftSession";
import { useRailPins } from "./app/useRailPins";
import { readerPresentation, useWorkspaceReaders } from "./app/useWorkspaceReaders";
import { useWindowReturnFocus } from "./app/useWindowReturnFocus";
import { useFolderSettings } from "./folder/useFolderSettings";
import { draftFolderMode } from "./folder/draftFolderThreadAccess";
import { folderThreadAccessOfMode } from "./folder/workPermissionModes";
import { recordFirstRunMode } from "./onboarding/recordFirstRunMode";
import { createFirstRunSessionImportClient } from "./onboarding/firstRunSessionImportClient";
import { GuardrailDefaultsContext, guardrailDefaultsOf } from "./checkout/GuardrailLevelIndicator";
import { useAppUpdateReadyNotice } from "./settings/useAppUpdateReadyNotice";
import {
  FolderTurnClientFailure,
  type FolderTurnClient,
} from "@octant/client-runtime/folder-turn-client";
import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import type { ShipClient } from "@octant/client-runtime/ship-client";
import type { PlanClient } from "@octant/client-runtime/plan-client";
import type { UsageQueryFilter } from "@octant/contracts/usage-rpc";
import type { AgentRunClient } from "@octant/client-runtime/agent-run-client";
import type { AgentRunSettingsClient } from "@octant/client-runtime/agent-run-settings-client";
import type { NativeHarnessClient } from "@octant/client-runtime/native-harness-client";
import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import type { BrowserAutomationClient } from "@octant/client-runtime/browser-automation-client";
import type { HostClient } from "@octant/client-runtime/host-client";
import type { NavigatorAssistantClient } from "@octant/client-runtime/navigator-assistant-client";
import { createActiveWorkClient } from "@octant/client-runtime/active-work-client";
import {
  createLocalServerClient,
  createPairingDeviceKeyAdapter,
  createRemoteProductFetch,
  createThreadMentionClient,
  isRemotePairingOrigin,
  localHostDisplayName,
  readPairingFragment,
  type AgentProfileClient,
  type RemoteSessionBridge,
  type AutomationClient,
} from "@octant/client-runtime";
import type { AppleToolchainClient } from "@octant/client-runtime/apple-toolchain-client";
import { useCloudDocuments } from "./cloudDocuments/useCloudDocuments";
import { createLaunchedShellClients } from "./app/createLaunchedShellClients";
import { DockContainer } from "./app/DockContainer";
import { dockToolReads } from "./shell/dockModuleRegistry";
import type { HomeSources } from "./app/homeStart";
import {
  ThreadPlacementContext,
  usePlacementPreferences,
  useThreadPlacement,
} from "./host/useThreadPlacement";
import { homeAtLaunch, launchThreadList } from "./home/homeAtLaunch";
import { homeOutline } from "./home/homeOutline";
import type { HomeThreadCounts } from "./home/homeCounts";
import { useRetainedRecord } from "./polling/useRetainedRecord";
import { SurfaceLoading } from "./surface/SurfaceLoading";
import { NewThreadLoading } from "./shell/NewThreadLoading";
import { DockModuleBoundary } from "./shell/DockModuleBoundary";
import {
  couldNot,
  couldNotLoadNotice,
  useNoticeLeavesWithPage,
  LazyPartBoundary,
  WindowNoticeContext,
  QuitHint,
  WindowNoticeStackContext,
  type WindowNotice,
} from "./shell/windowNotice";
import {
  browserFallbackNotice,
  ThreadNoticeProvider,
  useThreadNoticeStore,
} from "./shell/threadNotices";
import { HostConnectionNotice, useHostConnectionReports } from "./host/HostConnectionNotice";
import { WindowConnectionContext } from "./transcript/ThreadConnectionNotice";
import type {
  PromoteScratchProjectRequest,
  ShellActions,
  ThreadMoveRequest,
} from "./app/shellActions";
import {
  isScratchProject,
  listedProjects,
  projectNamesWithNoProject,
} from "./projects/scratchProject";
import type { LinkedModels } from "./app/PromptLinkHost";
import { PromptLinkScopeContext } from "./composer/promptLinkProjects";
import { SidebarContainer } from "./app/SidebarContainer";
import {
  restoreArchivedThread,
  threadRestRowActions,
  type ThreadRestOutcome,
} from "./app/threadRestRowActions";
import { TerminalShellContext, type TerminalShellFacts } from "./shell/terminalSlot";
import type {
  DesktopContinuation,
  ContinuationMessage,
} from "@octant/contracts/continue-on-desktop";
import { PhoneContinuationProvider } from "./continuity/PhoneContinuation";
import { DocumentComposerProvider } from "./preview/documentComposer";
import { ThreadPaneContainer } from "./app/ThreadPaneContainer";
import { useStableActions } from "./app/useStableActions";
import { PaneDockToolsContext, type PaneDockTools, type ThreadPanel } from "./shell/PaneDockTools";
import { WindowChromeContainer } from "./app/WindowChromeContainer";
import { WindowControlsContainer } from "./app/WindowControlsContainer";
import { ZenContainer } from "./app/ZenContainer";
import {
  decodeFolderlessSubmissionId,
  decodeFolderlessAttachmentId,
  decodeFolderlessTurnId,
  type FolderlessAttachmentId,
} from "@octant/contracts/folderless-threads";
import { LOCAL_HOST_ID, decodeHostId, type HostId } from "@octant/contracts/host";
import { decodeCanvasCreateRequest } from "@octant/contracts/canvas-cards";
import type { CanvasStart } from "@octant/domain/canvas-quick-starts";
import { buildCanvasCreationContext } from "./canvas/buildCanvasCreationContext";
import {
  openDesignStudio as openDesignStudioFlow,
  readDesignStudioVisit,
  rememberDesignStudioVisit,
} from "./canvas/studio/designStudioReturn";
import {
  ALL_ENVIRONMENTS,
  pruneEnvironmentSelection,
  type EnvironmentSelection,
} from "@octant/client-runtime/environment-selection";
import {
  decodeCheckoutAttachmentId,
  decodeCheckoutAttachmentMediaType,
  decodeCodeTerminalId,
  decodeThreadWithCheckout,
  decodeCodeRelativePath,
  decodeCodeTestRunId,
  type CodeTerminalId,
} from "@octant/contracts/checkout-threads";
import { decodeCodeOperationId } from "@octant/contracts/code-operations";
import type { CheckoutComposerSubmitInput } from "./checkout/composer/CheckoutComposerAdapter";
import { decodeContextSubjectRef, type ContextHealth } from "@octant/contracts/context";
import {
  decodeBrowserContextId,
  decodeBrowserThreadId,
  decodeFolderAttachmentId,
  decodeFolderAttachmentMediaType,
  decodeFolderTurnId,
  decodeFolderTurnRequestId,
  decodeThreadWorkingDirectory,
  type FolderAttachmentId,
  type ThreadWithFolderGrant,
  type FolderThreadCommand,
  type AggregateVersion,
} from "@octant/contracts";
import { pastedImageName } from "./folderless/composerImagePaste";
import {
  markInteraction,
  markInteractionAfterPaint,
  traceLaunchControl,
} from "./polling/interactionTrace";
import { ThreadSnoozeHost, ThreadSnoozeProvider, useSnoozeDialog } from "./projects/ThreadSnooze";
import { useMachineChangeFeed } from "./polling/useMachineChangeFeed";
import type { ThreadGroupsController } from "./projects/threadGroupStore";
import { useNewThreadGroup, useThreadGroups } from "./projects/useThreadGroups";
import { ListedThreadActivityContext } from "./projects/threadRowShortAge";
import { ThreadActivityRevisionsProvider } from "./polling/ThreadActivityRevisions";
import { samePollingData } from "./polling/samePollingData";
import type {
  CodeOperationId,
  NativeHarnessFollowUpCreation,
  NavigatorAssistantModelRef,
  ProviderInstance,
  VoiceSettings,
} from "@octant/contracts";

import type {
  CodeBoardQuery,
  CodeProjectPullRequestDetailObserved,
  CodeProjectPullRequestMergeMethod,
  CodeProjectPullRequestMergeOutcome,
  CodeProjectPullRequestRow,
  GithubRepositoryRow,
  LocalServerOpenTarget,
  RunningService,
  RemoteServerGrantSource,
  ThreadBoardPullRequestIdentity,
  WorkBoardQuery,
} from "@octant/contracts";
import {
  DEFAULT_OPEN_IN_APPLICATIONS,
  knownOpenInApplications,
  type PaneId,
  type ReplyDetailLevel,
  type WindowId,
  type WindowWorkspace,
  type WorkspaceLayoutNode,
} from "@octant/contracts/shell";
import type {
  FolderBoundRoute,
  ProductSurfaceSettings,
  ThreadRoute,
} from "@octant/contracts/thread-route";
import type { ThemeTypography } from "@octant/contracts/theme";
import type { ShellClient } from "@octant/client-runtime/shell-client";
import type { ThemeClient } from "@octant/client-runtime/theme-client";
import type { ProjectClient } from "@octant/client-runtime/project-client";
import type { ProviderClient } from "@octant/client-runtime/provider-client";
import { decodeAgentRunId, decodeAgentRunParentThreadId } from "@octant/contracts";
import { decodeAppleProjectPath } from "@octant/contracts/apple-toolchain";
import { LOCAL_TOOL_HOST_ID } from "@octant/contracts/tool-actions";
import {
  decodeProjectId,
  type BindingRevisionId,
  type ProjectAction,
  type ProjectId,
  type ProjectSummary,
} from "@octant/contracts/projects";
import { enabledModes } from "@octant/domain/mode-policy";
import {
  OCTANT_HARNESS_OFF_MESSAGE,
  octantHarnessPageListed,
} from "@octant/domain/octant-harness-policy";
import { promptTitle } from "@octant/domain/thread-title-policy";
import { lastTurnTimes } from "@octant/domain/thread-completion-policy";
import { resolveModelContextWindow } from "@octant/domain/model-context-window";
import {
  enforceSidebarBackgroundAccessibility,
  resolveEffectiveSidebarBackground,
  resolveAppBackground,
} from "@octant/domain/theme-policy";
import {
  buildModelPickerGroups,
  preselectCreateHost,
  resolveDraftProviderSelection,
} from "@octant/domain";
import type { CreateHostViewScope, ModelPickerSelection } from "@octant/domain";
import { assertCreateDestinationFromHosts } from "./shell/assertCreateDestination";
import { resolveSidebarBackground } from "@octant/theme/backgrounds";
import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import "./styles.css";
import "./styles/shell.css";
import "./styles/dock.css";
import "./styles/panels.css";
// The shared component/material layer loads last so its assignments win.
import "./styles/components.css";
import { countRunningThreads } from "./shell/runningThreadCount";
import { sidebarFailedThreads, sidebarFinishedThreads } from "./shell/runningNow";
import { FailedThreadsContext } from "./threadBoard/failedThreads";
import { createFocusedDockTool } from "./shell/dockBarControls";
import {
  PANEL_TOOL_OPENED_EVENT,
  requestInlineMove,
  THREAD_MOVE_ASKED_EVENT,
} from "./shell/environmentCardHost";
import { SettingsLoading } from "./shell/SettingsLoading";
import { BehindSettings, SettingsStage } from "./shell/SettingsStage";
import type { WindowPage, WindowPlace } from "./shell/windowHistory";
import { InboxNavigationContext, useInboxNavigation } from "./inbox/inboxNavigation";
import {
  FirstPartyPluginsEffectiveContext,
  useHostFirstPartyPluginsEffective,
} from "./shell/firstPartyPluginsEffective";
import {
  isSettingsSectionAvailable,
  isThreadBoardAvailable,
  resolveSidebarDestinationContributions,
} from "./shell/contributionRegistry";
import { useWhatsNewAfterUpdate } from "./settings/useWhatsNewAfterUpdate";
import { pairedComputersOf, type DesktopDeepLink, type OctantHostBridge } from "./shell/hostBridge";
import { windowIdFromHostBridge } from "./host/windowIdFromHostBridge";
import { openExternalUrl } from "./shell/openExternalUrl";
import {
  openDedicatedBrowserContext,
  releaseBrowserContext,
} from "./browser/dedicatedBrowserContext";
import { MarkdownLinkActionsContext } from "./markdown/markdownLinkActions";
import {
  TerminalOpenerInputsContext,
  type TerminalOpenerInputs,
} from "./checkout/terminalOpenerInputs";
import {
  PullRequestActionsContext,
  type PullRequestActions,
  type PullRequestIdentity,
} from "./checkout/PullRequestActionsMenu";
import {
  PullRequestCatalogContext,
  buildPullRequestCatalog,
} from "./checkout/PullRequestReferenceCatalog";
import { githubPullRequestUrl, projectRepositoryHost } from "./threadBoard/githubPullRequestUrl";
import { useDesktopWindowAuthority } from "./shell/useDesktopWindowAuthority";
import { buildInboxAttentionItems } from "./inbox/inboxModel";
import {
  loadAssignedLinearIssues as fetchAssignedLinearIssues,
  loadAssignedLinearIssuesAcrossAccounts,
} from "./inbox/loadAssignedLinearIssues";
import { useInboxAssignedWork } from "./inbox/useInboxAssignedWork";
import { useWindowThreadAttention } from "./notifications/useWindowThreadAttention";
import { inboxThreadKey } from "./notifications/threadAttention";
import { AttentionNotices } from "./notifications/AttentionNotices";
import { useShellController, type NativeShellHost } from "./shell/useShellController";
import { useHostObservation } from "./shell/useHostObservation";
import {
  defaultCreateHostId,
  readLastSelectedHealthyHostId,
  rememberHealthyCreateHost,
} from "./shell/createHostPreference";
import { useLaunchSession } from "./shell/useLaunchSession";
import {
  adoptLegacySidebarRowProperties,
  adoptSidebarAgeDefault,
} from "./shell/sidebarRowProperties";
import {
  SidebarThreadDragContext,
  useWorkspaceSurfaceDrag,
  type SidebarThreadDragRow,
  type SidebarThreadDragTargets,
} from "./shell/useWorkspaceTabDrag";
import type { ArchivedThreadEntry, ArchiveReaders } from "./shell/archivedThreads";
import { withGithubIssuesReadSync } from "./github/githubIssuesReadAvailable";
import type { IntegrationAccountEntry } from "@octant/contracts/integration";
import {
  linearAccountDisplayLabel,
  linearAccountsReadAvailable,
  linearIssuesReadAvailable,
  readyLinearAccounts,
  resolveLinearChipAccount,
  shouldProbeLinearAuthentication,
  withLinearIssuesReadSync,
} from "./linear/linearIssuesReadAvailable";
import { createTrackerReferenceClientPorts } from "./tracker/trackerReferenceClientPorts";
import { TrackerReferenceProvider } from "./tracker/TrackerReferenceContext";
import { ShellDialogHost } from "./shell/ShellDialogHost";
import {
  clearLaunchTokenFragment,
  isProjectWindowCapability,
  launchFromLocation,
  tabLaunchMemory,
  type ShellLaunch,
} from "./shell/shellLaunch";
import {
  checkoutNotPreparedMessage,
  codeUnavailableMessage,
  resolveDraftProject,
  resolveFolderDraftProject,
  resolveFolderDraftChoice,
  unresolvedDraftProjectMessage,
} from "./shell/draftThreadResolution";
import {
  activeFolderlessThreadTabId,
  activeCheckoutThreadTabId,
  activeDraftProjectId,
  activeDraftTabKey,
  activeProjectTabId,
  activeSurfaceTitle,
  activeFolderThreadTabId,
  findWorkspacePane,
  openLocalCheckoutThreadIds,
  openConversationIds,
  openThreadIds,
} from "./shell/workspaceTabLifecycle";
import {
  readSidebarCollapsed,
  useAutomaticUpdateCheckSync,
  useQuitShortcutSecondPressSync,
  useReleaseRingSync,
  glassOffNote,
  useHostReportedGlassRefusal,
  useHostFullScreen,
  useHostWindowActive,
  useHostReportedSidebarVibrancy,
  useNarrowViewport,
  useSidebarDrawerViewport,
  useBackgroundImageLibrary,
  usePrefersReducedMotion,
  useResolvedMaterial,
  useSidebarBackgroundFetcher,
  useSidebarVibrancyModeSync,
  useSidebarVibrancySupported,
  writeSidebarCollapsed,
} from "./shell/useShellPresentation";
import { useRendererOverlayReport } from "./browser/useRendererOverlayReport";
import { settleBrowserOffer } from "./browser/browserPageStarts";
import { useHomeShortcut } from "./shell/useHomeShortcut";
import { useNewThreadShortcut } from "./shell/useNewThreadShortcut";
import { useJumpToWaitingShortcut } from "./shell/useJumpToWaitingShortcut";
import { registerNextWaitingOpener } from "./shell/nextWaitingNavigation";
import { useThreadSequenceShortcuts } from "./shell/useThreadSequenceShortcuts";
import { settingsCommandPages } from "./settings/octantSettingsNavigation";
import {
  useSidePanelToggleShortcut,
  useSidebarToggleShortcut,
} from "./shell/useSidebarToggleShortcut";
import { useViewMenuCommands } from "./shell/useViewMenuCommands";
import { PlanUsageProvider } from "./usage/PlanUsageContext";
import { FollowUpLineageProvider } from "./followUps/followUpLineage";
import {
  ThreadReferencesContext,
  useThreadReferenceLists,
} from "./threadReferences/ThreadReferences";
import type { ActiveWorkWaiting } from "./activeWork/activeWorkRows";
import { SubagentProvidersProvider } from "./agents/subagentProviders";
import { AppBackdrop } from "./theme/AppBackdrop";
import type { Scenery } from "./theme/Scenery";
import { useAskedContrast } from "./theme/ThemeSettingsProvider";
import { useMediaQueryMatches } from "./theme/useMediaQueryMatches";
import { useThreadUtilityPresentation } from "./shell/useThreadUtilityPresentation";
import {
  checkoutThreadActivity,
  threadRest,
  projectThreadsAccessForMode,
  sidebarThreadGroupsForMode,
  threadSearchArchivedListingForStatus,
  threadSearchContentListingForStatus,
  threadSearchListingForStatus,
  combinedThreadListing,
} from "./shell/shellModeRouting";
import { listedSearchThreads, type ThreadSearchHit } from "./shell/threadSearchViewModel";
import { useWorkPromotionController } from "./folder/useWorkPromotionController";
import type { FirstRunHandoffProject } from "./onboarding/firstRunHandoffModel";
import {
  describeDiscoveryNotice,
  summarizeFirstRunReadiness,
  type FirstRunDiscoveryInput,
} from "./onboarding/firstRunReadinessModel";
import {
  useFirstRunOnboardingController,
  type FirstRunOnboardingOutcome,
} from "./onboarding/useFirstRunOnboardingController";
import { projectPullRequestKey } from "./checkout/projectPullRequestKey";
import { closeOpenMenus } from "./ui/base/OctantMenu";
import { OctantToast } from "./ui/base/OctantToast";
import { OctantDialogPresence } from "./ui/base/OctantDialogPresence";
import { useProjectDeveloperControls } from "./projects/projectDeveloperControls";
import { useProjectController } from "./projects/useProjectController";
import { countTodos, isPersonalListComputer, todoListIsReadOnly } from "./todos/todoListModel";
import {
  createTodoClient,
  createTodoChangeClient,
  type TodoClient,
  type TodoListHostClient,
} from "@octant/client-runtime/todo-client";
import type { SavedNoteClient } from "@octant/client-runtime/saved-note-client";
import type { TodosPageProps, TodosPageView } from "./todos/TodosPage";
import type { NoteToUse } from "./todos/NotesView";
import { notesNeedNewerHost } from "./todos/SavedNotesProvider";
import { PersonalListProvider } from "./todos/PersonalListProvider";
import { createLazySavedNoteClient } from "./todos/lazySavedNoteClient";
import type { TodoUnlinkedStart } from "./todos/TodosView";
import { todoThreadStates, type TodoStartTarget } from "./todos/todoThreadModel";
import {
  decodeTodoCommand,
  type Todo,
  type TodoListView,
  type TodoThreadLink,
} from "@octant/contracts/todos";

/** A to-do whose Start opened the current new-thread draft. */
interface TodoStartInProgress extends ComposerStashTodo {
  readonly mode: ThreadRoute;
  readonly seed?: string;
  /** The Project the draft is for; absent for a Chat start in no Project. */
  readonly projectId?: string;
  /** The draft it opened, as `pane:surface`, once that draft is in front. */
  readonly draft?: string;
}
import { useTodoList } from "./todos/useTodoList";
import { useRemoteTodoProjects, type RemoteTodoProject } from "./todos/useRemoteTodoProjects";
import { OctantDialog } from "./ui/base/OctantDialog";
import { useTodoListHost } from "./todos/useTodoListHost";
import { decodeStableHostId } from "@octant/contracts/remote-access";
import { useNewTodoShortcut } from "./todos/useNewTodoShortcut";
import { noteWorkspaceCovered } from "./composer/composerControl";

const TroubleshootDialog = lazy(() =>
  import("./support/TroubleshootDialog").then(({ TroubleshootDialog }) => ({
    default: TroubleshootDialog,
  })),
);
const TodoQuickAddDialog = lazy(() =>
  import("./todos/TodoQuickAddDialog").then((module) => ({
    default: module.TodoQuickAddDialog,
  })),
);
const CanvasGeneratorDialog = lazy(() =>
  import("./canvas/CanvasGeneratorDialog").then((module) => ({
    default: module.CanvasGeneratorDialog,
  })),
);
const PromptLinkHost = lazy(() =>
  import("./app/PromptLinkHost").then(({ PromptLinkHost }) => ({ default: PromptLinkHost })),
);
const NewThreadProjectList = lazy(() =>
  import("./shell/NewThreadProjectList").then((module) => ({
    default: module.NewThreadProjectList,
  })),
);
const BusyTerminalClosePrompt = lazy(() =>
  import("./checkout/BusyTerminalDialog").then((module) => ({
    default: module.BusyTerminalClosePrompt,
  })),
);

/**
 * The question a tab strip's close waits on while a program runs. Its dialog
 * loads the first time a close asks, and stays so it can animate away.
 */
function BusyTerminalCloseHost() {
  if (!useBusyTerminalQuestionAsked()) return null;
  return (
    <LazyPartBoundary what="the question about the terminal">
      <Suspense fallback={null}>
        <BusyTerminalClosePrompt />
      </Suspense>
    </LazyPartBoundary>
  );
}
const SidebarDrafts = lazy(() =>
  import("./shell/SidebarDrafts").then((module) => ({ default: module.SidebarDrafts })),
);
import type { NewThreadProjectChoice } from "./shell/NewThreadProjectList";
import type { ProjectActionButtonsProps } from "./projects/ProjectActionButtons";
import { coordinatorDoneWhenEqual } from "@octant/domain";
import type { ProjectActionTarget } from "./projects/ProjectActionRunDialog";
import { ProjectMarksProvider } from "./projects/ProjectIcon";
import {
  type ProjectThreadsAccess,
  ProjectThreadsProvider,
} from "./projects/ProjectThreadsSection";
import {
  ServerCodeProjectsContext,
  serverCodeProjectFor,
  useServerCodeProjectsSource,
} from "./projects/serverProjectEntries";
import { providerSetupProps } from "./providers/providerSetupProps";
import { OctantHarnessOffContext, useOctantHarnessOffReading } from "./providers/octantHarnessOff";
import { useProviderController } from "./providers/useProviderController";
import { ToolsOffStartContext, toolsOffGroups } from "./composer/toolsOffStart";
import { ModelToolVerificationContext } from "./providers/ModelToolVerificationContext";
import {
  AgentsModelSettingsContext,
  draftAgentsModelToSend,
  setDraftAgentsModel,
  useAgentsModelSettingsReading,
} from "./providers/agentsModelSettings";
import { useDiscoveryController } from "./providers/useDiscoveryController";
import { useProviderBootstrap } from "./providers/useProviderBootstrap";
import { useArchivedFolderlessThreadSearch } from "./folderless/useArchivedFolderlessThreadSearch";
import { archiveReaderOf } from "./app/archiveReader";
import { useArchivedModeThreads } from "./app/useArchivedModeThreads";
import { useThreadSearchShortcut } from "./shell/useThreadSearchShortcut";
import { searchThreadsInScope, useTranscriptSearch } from "./shell/useTranscriptSearch";
import type { ThreadSearchClient } from "@octant/client-runtime/thread-search-client";
import {
  createFolderlessThreadReadCursorStore,
  useFolderlessThreadController,
} from "./folderless/useFolderlessThreadController";
import { useAutomaticFolderlessDefault } from "./folderless/useAutomaticFolderlessDefault";
import { ShellFrame } from "./shell/ShellFrame";
import { HomePinningContext, useHomePinningPort } from "./home/homePinningContext";
import { useRepositoryPullRequests } from "./environment/useRepositoryPullRequests";
import { composerThreadDrafts } from "./composer/composerThreadDraftStore";
import type { AgentRunViewRequest } from "./agents/AgentRunHierarchy";
import type { AgentResultReviewRequest } from "./gitHistory/SavedAgentReview";
import {
  RIGHT_UTILITY_DOCK_SURFACES,
  resolveDockPresentationWidth,
  resolveTwoColumnDockWidth,
  splitPrimaryMinimum,
  type RightUtilityDockSurfaceId,
} from "./shell/rightUtilityDockModel";
import {
  deriveDockPanelPresentation,
  matchesQueuedPaneDockOwner,
  resolveDockOwner,
  resolvePaneDockOwner,
  useDocumentVisible,
} from "./shell/dockOwnership";
import {
  addThreadUtilityTab,
  addUtilityTabState,
  announcedBrowserSessionsHeld,
  changeDisplayedUtilityState,
  closeUtilityTabState,
  moveBarEntry,
  openPullRequestUtilityTabState,
  openThreadPullRequestUtilityTab,
  openThreadUtilityTab,
  openUtilityTabState,
  resizeUtilityTabSplit,
  selectUtilityTabState,
  shownPagePair,
  showPageAlone,
  showPagesSideBySide,
  showUtilityTabAlone,
  showUtilityTabBeside,
  threadUtilityDockState,
  threadUtilityDockKey,
  withoutSplit,
  type ThreadUtilityDockKey,
  type ThreadUtilityDockState,
} from "./shell/rightUtilityDockSelection";
import { splitEnvironmentCard, withEnvironmentOpen } from "./shell/dockEnvironmentCard";
import { describeUtilityTabs } from "./shell/utilityTabs";
import { sidebarRowMode, threadDragSurface } from "./shell/threadDragSurface";
import { deliverComposerThreadDrop } from "./folderless/composerThreadDrop";
import {
  CoordinatorBoundsDialog,
  LazyHostNoticeToasts,
  LazyThreadRestUndoHost,
  RemotePairingView,
  RemoteTodoDraft,
} from "./shell/deferredSurfaces";
import { providerGroupsForProject } from "./projects/providerGroupsForProject";
import { firstSelectableProviderSelection } from "./providers/firstSelectableProviderSelection";
import {
  isAuthorizedCanvasDocument,
  dockToolUnavailableReason,
} from "./shell/dockToolAvailability";
import {
  allDockToolButtons,
  buildDockToolButtons,
  NO_DOCK_TOOL_BUTTONS,
  type DockToolButtonsModel,
} from "./shell/dockToolButtonsModel";
import { useDockReferences } from "./app/dockReferences";
import { useDockToolCapabilities } from "./shell/useDockToolCapabilities";
import type { DockToolCapabilities } from "./shell/dockToolAvailability";
import { restoreBrowserCard } from "./threadActivity/browserCardActivity";
import { threadBrowserPagesOf, type ThreadBrowserPages } from "./shell/threadBrowserPages";
import {
  NO_WRITTEN_DOCUMENTS,
  forgetDeletedWrittenDocument,
  noteExistingDocuments,
  noteWrittenDocument,
  showWrittenDocument,
  type LocalDocument,
  localDocumentBinding,
  type LocalDocumentsByScope,
  updateLocalDocuments,
  type WrittenDocumentOffers,
} from "./shell/writtenDocuments";
import {
  NO_SIMULATOR_PANE_OFFERS,
  noteSimulatorPaneRequest,
  type SimulatorPaneOffers,
} from "./apple/appleSimulatorPaneOffer";
import { useAppleSimulatorPaneOffer } from "./apple/useAppleSimulatorPaneOffer";
import { useAndroidEmulatorPaneOffer } from "./android/useAndroidEmulatorPaneOffer";
import type { CanvasThreadReferenceCard } from "@octant/contracts/canvas-cards";
import { decodeCanvasId } from "@octant/contracts/canvas-identity";
import { resolveThreadHandOffClient } from "./thread/threadHandOff";
import { NavigatorAvatarContext } from "./bots/BotAvatar";
import type { NavigatorConversationClients } from "./navigator/NavigatorPanel";
import { useNavigatorAsks, type NavigatorShown } from "./navigator/useNavigatorAsks";
import type { NavigatorActiveWorkProps } from "./navigator/NavigatorActiveWork";
import { NavigatorSidePanel } from "./navigator/NavigatorSidePanel";
import type { NavigatorDockContext } from "./shell/dockModuleContext";
import { useNavigatorActivity } from "./navigator/useNavigatorActivity";
import {
  navigatorConfigurationKey,
  useNavigatorAssistant,
} from "./navigator/useNavigatorAssistant";
import { useNavigatorShortcut } from "./navigator/useNavigatorShortcut";
import { withProjectModels } from "./providers/useProjectModels";
import { ThreadNativeSetupProvider } from "./providers/ThreadNativeSetupContext";
import { ThreadNotesProvider } from "./threadNotes/ThreadNotes";
import { useThreadMeters } from "./context/useThreadMeters";
import type { ComposerCompaction } from "./context/composerContextMeterScope";
import type { ContextInspectorSnapshot } from "@octant/contracts/context-rpc";
import { confirmFilesClose, filesCloseScope } from "./checkout/filesCloseGuard";
import { FilesClosePrompt } from "./checkout/FilesClosePrompt";
import { WindowAskHost } from "./shell/WindowAskHost";
import { HostNotices, addHostNotice, removeHostNotice, type HostNotice } from "./shell/HostNotices";
import {
  loadTerminalCloses,
  runningProgramOf,
  useBusyTerminalQuestionAsked,
} from "./checkout/terminalRunningPrograms";
import type { DockTerminalEnds } from "./checkout/terminalTabShells";
import { useDesktopFilesClose } from "./checkout/useDesktopFilesClose";
import { PrepareShutdownContext } from "./environment/threadMove/prepareShutdownContext";
import {
  createCheckoutThreadReadCursorStore,
  useCheckoutThreadController,
} from "./checkout/useCheckoutThreadController";
import { createCoveredReads } from "./threads/coveredReads";
import { createThreadReadSync } from "./threads/threadReadSync";
import {
  coordinatorThreads,
  filterSidebarCoordinatorThreads,
  sidebarThreadsWithWorkers,
  workerListingFor,
  WORKERS_UNLISTED,
} from "./checkout/coordinatorWorkerListing";
import { sidebarThreadKey } from "./projects/projectThreadGrouping";
import { CoordinatorProgressPrivacyContext } from "./projects/useWorkingRowLine";
import {
  readCoordinatorFilter,
  readSidebarCoordinatorVisibility,
  reconcileCoordinatorFilterChange,
  writeCoordinatorFilter,
  writeSidebarCoordinatorVisibility,
} from "./shell/coordinatorFilter";
import {
  CheckoutThreadControllerSlots,
  createCheckoutThreadControllers,
  useCheckoutThreadShellFacts,
  useOpenCheckoutThreadProviderRequests,
} from "./checkout/checkoutThreadControllers";
import {
  planCheckoutThreadCreate,
  type CheckoutProviderChoice,
} from "./checkout/checkoutThreadCreate";
import {
  setCheckoutThreadCoordinator,
  setCheckoutThreadCoordinatorBounds,
  setCheckoutThreadCoordinatorScope,
} from "./checkout/checkoutThreadCommands";
import {
  createPlannerProposalTask,
  type PlannerProposalReview,
} from "./checkout/plannerProposalCreation";
import type { ZenClient } from "@octant/client-runtime/zen-client";
import { useZenController } from "./zen/useZenController";
import type { ZenLiveThreadClients } from "./zen/ZenLiveThreadCards";
import { resolveZenTerminalPinTarget, zenPinnedThreadIds } from "./zen/zenThreadActions";
import { useAppleProjects } from "./apple/useAppleProjects";
import { useThemeController } from "./theme/useThemeController";
import { useAgentProfiles } from "./agentProfile/useAgentProfiles";
import { useFolderThreadNavigation, workLastTurnTimes } from "./folder/useFolderThreadNavigation";
import { createFolderThreadReadCursorStore } from "./folder/folderThreadReadCursors";
import { resolveThreadExportClient } from "./thread/threadExport";
import {
  drawnThreadToOpen,
  sidebarDestinationVisibility,
  type ThreadNavigationItem,
  type ThreadProviderIdentity,
} from "./shell/navigationModel";
import { paneThreadStates } from "./shell/paneThreadStates";
import {
  disconnectedRunningServicesClient,
  useRemoteServerLiveOpener,
} from "./home/remoteServerLiveOpener";
import type {
  RemoteForwardOutcome,
  RemoteOpenMode,
  RemoteServerTarget,
  RemoteOpenOutcome,
} from "./home/runningServices";
import { buildReviewEntries } from "./review/reviewModel";
import { createReviewSource } from "./review/reviewSource";
import { pullRequestCardCapability, type PullRequestCardCapability } from "./home/pullRequests";
import {
  repositoryCatalogueCardCapability,
  type RepositoryCatalogueCapability,
} from "./home/repositories";
import { remoteHostLabel, type WorkingNowThread } from "./home/workingNow";
import { ComputerUseActivitySurface } from "./computerUse/ComputerUseActivitySurface";
import {
  HostFederationStackContext,
  useHostFederationLifecycle,
} from "./host/useHostFederationLifecycle";
import { createPairedComputerFetch } from "./host/pairedComputerFetch";
import { createRefreshTicks, usePairedComputerReads } from "./host/usePairedComputerReads";
import {
  AddRepositoryToComputerContext,
  CheckoutDraftComputerContext,
  type CheckoutDraftComputers,
  type PairedProjectRequest,
  type OpenRepositoryBootstrap,
} from "./projects/addRepositoryToComputerContext";
import {
  isPairedComputerAsk,
  isPairedComputerThread,
} from "@octant/client-runtime/paired-computer-reads";
import {
  NeedsYouProvider,
  OctantCommandProvider,
  type PaletteThreads,
} from "./palette/CommandRegistry";
import {
  buildOctantCommands,
  commandsInZen,
  type CommandProject,
  type CommandThread,
} from "./palette/buildOctantCommands";
import { answerPendingApproval } from "./palette/answerPendingApproval";
import type {
  ApprovalDecision,
  ApprovalPendingRequest,
  DecisionPendingRequest,
} from "./palette/needsYouCommands";
import { answerPendingRequest, type ChildPendingRequest } from "./pendingRequests/pendingRequests";
import { SidebarPendingRequestsProvider } from "./projects/sidebarPendingRequests";
import { usePendingRequests } from "./palette/usePendingRequests";
import {
  createDecisionAccess,
  currentPendingRead,
  waitingDecisions,
} from "./decisions/decisionAccess";
import { NO_PLACES, placesFrom, samePlaces } from "./projects/coordinatorPlaces";
import { CoordinatorPlacesHost } from "./app/CoordinatorPlacesHost";
import { checkoutThreadCoordinatorActions } from "./app/checkoutThreadCoordinatorActions";
import { threadDirectionActions } from "./app/threadDirectionActions";
import { ThreadDirectionHost, type ThreadDirectionRequest } from "./app/ThreadDirectionHost";
import { PROJECT_CONVERSATION_TITLE, threadDirector } from "./checkout/threadDirection";
import { coordinatorTitleByWorker } from "./checkout/codeBoardCoordinators";
import { failureMessage } from "./lib/failureMessage";
import { useDebouncedValue } from "./lib/useDebouncedValue";
import {
  useAnsweredRead,
  usePendingRequests as usePendingRequestRead,
} from "./pendingRequests/usePendingRequests";
import {
  createLazyWorkflowRunsAccess,
  WorkflowRunsContext,
  type WorkflowRunTarget,
} from "./automation/workflows/workflowRunsAccess";
import { useCommandExtensions } from "./palette/useCommandSkills";
import { HostNetworkNameContext, HostPlatformContext } from "./platform";
import { CodeDebugWindowProvider } from "./debug/CodeDebugWindowProvider";

export type { ShellLaunch } from "./shell/shellLaunch";
export { launchFromLocation } from "./shell/shellLaunch";
export type { DraftProjectResolution } from "./shell/draftThreadResolution";
export { resolveDraftProject, resolveWorkProviderChoice } from "./shell/draftThreadResolution";
export {
  activeCheckoutThreadTabId,
  openLocalCheckoutThreadIds,
} from "./shell/workspaceTabLifecycle";

interface InspectorOpener {
  readonly element: HTMLElement;
  readonly logicalTarget: "dock";
}

export interface AppProps {
  readonly agentProfileClient?: AgentProfileClient;
  readonly agentRunClient?: AgentRunClient;
  readonly agentRunSettingsClient?: AgentRunSettingsClient;
  readonly nativeHarnessClient?: NativeHarnessClient;
  readonly browserAutomationClient?: BrowserAutomationClient;
  readonly appleToolchainClient?: AppleToolchainClient;
  readonly automationClient?: AutomationClient;
  readonly folderlessThreadClient?: FolderlessThreadClient;
  readonly checkoutThreadClient?: CheckoutThreadClient;
  readonly computerUseClient?: ComputerUseClient;
  readonly contextClient?: ContextClient;
  readonly folderThreadClient?: FolderThreadClient;
  readonly threadSearchClient?: ThreadSearchClient;
  readonly folderTurnClient?: FolderTurnClient;
  readonly hostBridge?: OctantHostBridge;
  readonly hostClient?: HostClient;
  readonly isNarrow?: boolean;
  readonly launch?: ShellLaunch;
  readonly nativeHost?: NativeShellHost;
  readonly projectClient?: ProjectClient;
  readonly projectWindowCapability?: string;
  readonly providerClient?: ProviderClient;
  /** Optional injected settings; the shell otherwise derives them from its bootstrap. */
  readonly settings?: ProductSurfaceSettings;
  readonly typography?: ThemeTypography;
  readonly availableFonts?: ReadonlyArray<string>;
  readonly extensionClient?: ExtensionClient;
  readonly navigatorAssistantClient?: NavigatorAssistantClient;
  readonly planClient?: PlanClient;
  readonly shellClient?: ShellClient;
  readonly shipClient?: ShipClient;
  readonly todoClient?: TodoClient;
  readonly todoListHostClient?: TodoListHostClient;
  readonly savedNoteClient?: SavedNoteClient;
  readonly canvasClient?: CanvasClient;
  readonly themeClient?: ThemeClient;
  readonly zenClient?: ZenClient;
}

const FirstSendNotices = lazy(async () => ({
  default: (await import("./composer/FirstSendNotices")).FirstSendNotices,
}));
const NO_PROJECT_EXTRA_FOLDERS: ReadonlyArray<string> = [];
const NO_PROJECT_ACTIONS: ReadonlyArray<ProjectAction> = [];
const NO_PROVIDER_INSTANCES: ReadonlyArray<ProviderInstance> = [];
const NO_VOICE_SETTINGS: VoiceSettings = {};
const NO_IMAGE_PROFILES: ReadonlyArray<never> = [];
const NO_CHECKOUT_THREADS: ReadonlyArray<never> = [];
const NO_CODE_CHECKOUTS: ReadonlyArray<never> = [];
const NO_COMPUTER_SNAPSHOTS: ReadonlyArray<never> = [];
// What Navigator shows before it is asked brings the Board's stylesheet, which
// put about 20 KB of CSS in the first load when it was imported here; it loads
// with the surface that shows Navigator instead.
const NavigatorActiveWork = lazy(() =>
  import("./navigator/NavigatorActiveWork").then((module) => ({
    default: module.NavigatorActiveWork,
  })),
);
const LazyProjectActionButtons = lazy(() =>
  import("./projects/ProjectActionButtons").then(({ ProjectActionButtons }) => ({
    default: ProjectActionButtons,
  })),
);
function ProjectActionButtons(props: ProjectActionButtonsProps) {
  if (props.actions.length === 0) return null;
  return (
    <Suspense fallback={null}>
      <LazyProjectActionButtons {...props} />
    </Suspense>
  );
}

const ProjectActionRunDialog = lazy(() =>
  import("./projects/ProjectActionRunDialog").then(({ ProjectActionRunDialog }) => ({
    default: ProjectActionRunDialog,
  })),
);
const GitHubIssueBrowser = lazy(() =>
  import("./github/GitHubIssueBrowser").then(({ GitHubIssueBrowser }) => ({
    default: GitHubIssueBrowser,
  })),
);
const ReaderPagesContainer = lazy(() =>
  import("./app/ReaderPagesContainer").then(({ ReaderPagesContainer }) => ({
    default: ReaderPagesContainer,
  })),
);
const SettingsContainer = lazy(() =>
  import("./app/SettingsContainer").then(({ SettingsContainer }) => ({
    default: SettingsContainer,
  })),
);
// The paired computer's Code surface carries the whole remote workspace
// (Canvas, math, Markdown and design fonts); loaded statically it added about
// 160 KB of CSS and 410 KB gzip to every launch, though few windows open it.
const PairedComputerCheckoutSurface = lazy(() =>
  import("./host/PairedComputerCheckoutSurface").then(({ PairedComputerCheckoutSurface }) => ({
    default: PairedComputerCheckoutSurface,
  })),
);
const FederatedHostsLifecycleStrip = lazy(() =>
  import("./host/FederatedHostsLifecyclePanel")
    .then(({ FederatedHostsLifecycleStrip }) => ({
      default: FederatedHostsLifecycleStrip,
    }))
    .catch(() => ({ default: () => null })),
);
const RepositoryBootstrapHost = lazy(() =>
  import("./projects/RepositoryBootstrapHost").catch(() => ({ default: () => null })),
);
const PrepareShutdown = lazy(() =>
  import("./environment/threadMove/PrepareShutdown").then(({ PrepareShutdown }) => ({
    default: PrepareShutdown,
  })),
);
const MoveThreadToProjectDialog = lazy(() =>
  import("./projects/MoveThreadToProjectDialog").then(({ MoveThreadToProjectDialog }) => ({
    default: MoveThreadToProjectDialog,
  })),
);
const ArchiveProjectDialog = lazy(() =>
  import("./projects/ArchiveProjectDialog").then(({ ArchiveProjectDialog }) => ({
    default: ArchiveProjectDialog,
  })),
);
const PromoteScratchProjectDialog = lazy(() =>
  import("./projects/PromoteScratchProjectDialog").then(({ PromoteScratchProjectDialog }) => ({
    default: PromoteScratchProjectDialog,
  })),
);
const LazyReadAloudBar = lazy(() =>
  import("./voice/ReadAloudBar").then((module) => ({ default: module.ReadAloudBar })),
);
const LazyVoiceCallPanel = lazy(() =>
  import("./voice/VoiceCallPanel").then((module) => ({ default: module.VoiceCallPanel })),
);

function ReadAloudBarSlot() {
  const { snapshot } = useActiveReadAloud();
  if (snapshot === undefined || snapshot.phase === "idle") return null;
  return (
    <Suspense fallback={null}>
      <LazyReadAloudBar />
    </Suspense>
  );
}

function VoiceCallPanelSlot() {
  const call = useVoiceCall();
  if (call?.activeCall === undefined) return null;
  return (
    <Suspense fallback={null}>
      <LazyVoiceCallPanel />
    </Suspense>
  );
}

const WorktreePreparationDialog = lazy(() =>
  import("./projects/WorktreePreparationDialog").then(({ WorktreePreparationDialog }) => ({
    default: WorktreePreparationDialog,
  })),
);

function collectPaneProjects(
  node: WorkspaceLayoutNode,
  mode: ThreadRoute,
  projects: Set<string>,
): void {
  if (node.kind === "pane") {
    if (node.context !== undefined) projects.add(`${mode}:${node.context.projectId}`);
    return;
  }
  collectPaneProjects(node.first, mode, projects);
  collectPaneProjects(node.second, mode, projects);
}

/**
 * The Projects this window reaches, as the host decides what
 * `/api/pending-requests` lists: each mode's own and those of its visible
 * panes. A stowed layout reaches nothing. Layout splits, pane focus, and tab
 * changes inside the same Projects leave this key unchanged so they do not
 * re-fetch pending requests.
 */
function pendingRequestWorkspaceScopeKey(workspace: WindowWorkspace | undefined): string {
  if (workspace === undefined) return "";
  const projects = new Set<string>();
  for (const mode of THREAD_ROUTES) {
    projects.add(`${mode}:${workspace.contextByMode[mode].projectId}`);
    collectPaneProjects(workspace.layouts[mode], mode, projects);
  }
  return [...projects].sort().join("\0");
}

// Matches the desktop's double-press window for ⌘Q.
const QUIT_HINT_VISIBLE_MS = 1500;

export function App(props: AppProps) {
  const [locationLaunch] = useState(() =>
    launchFromLocation(
      window.location.href,
      tabLaunchMemory(),
      props.hostBridge?.worktreeFrontendReady === undefined ? undefined : props.hostBridge,
    ),
  );
  const launch =
    props.launch ?? (locationLaunch.status === "accepted" ? locationLaunch.launch : undefined);
  const initialInjectedCapability =
    props.projectWindowCapability ?? props.hostBridge?.projectWindowCapability;
  const injectedCapability = useDesktopWindowAuthority(initialInjectedCapability, props.hostBridge);
  const hostWindowId = windowIdFromHostBridge(props.hostBridge);
  const launchSession = useLaunchSession({
    ...(injectedCapability === undefined && launch !== undefined
      ? { serverUrl: launch.serverUrl }
      : {}),
    onLaunchTokenRead: clearLaunchTokenFragment,
  });

  // A launch address the capability must not travel to is explained here,
  // before the pairing and "open from the desktop" states below could hide it.
  if (launch === undefined && locationLaunch.status === "refused") {
    return (
      <main className="shell-boundary">
        <OctantEmpty
          layout="page"
          eyebrow="Browser session"
          message={locationLaunch.message}
          state="warning"
          title="Octant refuses this launch address"
        />
      </main>
    );
  }

  // A non-loopback browser remains a pairing surface. Loopback launches are
  // resolved above and establish their process-local client context directly.
  if (injectedCapability === undefined && launch === undefined && typeof window !== "undefined") {
    const pairingTicket = readPairingFragment(window.location.href);
    const isRemote = isRemotePairingOrigin(window.location.href);
    if (pairingTicket !== undefined || isRemote) {
      const baseUrl = new URL(window.location.href).origin;
      return (
        <main className="shell-boundary">
          <Suspense fallback={null}>
            <RemotePairingView baseUrl={baseUrl} ticket={pairingTicket} />
          </Suspense>
        </main>
      );
    }
  }

  if (launch === undefined) {
    return (
      <main className="shell-boundary">
        <OctantEmpty
          layout="page"
          eyebrow="Desktop session"
          message="Open Octant from the desktop app."
          state="warning"
          title="Octant could not start in this window"
        />
      </main>
    );
  }

  if (injectedCapability === undefined) {
    if (launchSession.status === "loading") {
      return (
        <main className="shell-boundary">
          <OctantEmpty
            layout="page"
            eyebrow="Browser session"
            state="loading"
            title="Opening Octant"
          />
        </main>
      );
    }
    if (launchSession.launchRequired === true) {
      // A browser session opens only from a one-time link the desktop app or
      // `octant web` mints with a secret readable by the host's OS user, so a
      // typed address, an expired tab, or a restarted host lands here.
      return (
        <main className="shell-boundary">
          <OctantEmpty
            layout="page"
            eyebrow="Browser session"
            message="A browser window needs a one-time link, so typing the address is not enough."
            state="warning"
            title="Open Octant from the desktop app or run `octant web`"
          />
        </main>
      );
    }
    if (launchSession.status === "ready" && isProjectWindowCapability(launchSession.capability)) {
      const resolvedWindowId = launchSession.windowId ?? launch.windowId ?? hostWindowId;
      if (resolvedWindowId === undefined) {
        return (
          <main className="shell-boundary">
            <OctantEmpty
              layout="page"
              eyebrow="Project authority"
              message="Open Octant again from the desktop app or with `octant web`."
              state="warning"
              title="Octant could not open this window"
            />
          </main>
        );
      }
      const resolvedLaunch: ShellLaunch & { windowId: WindowId } = {
        serverUrl: launch.serverUrl,
        windowId: resolvedWindowId,
      };
      return (
        <ThreadSnoozeProvider>
          <LaunchedShell
            {...props}
            launch={resolvedLaunch}
            {...(launchSession.renew === undefined ? {} : { onUnauthorized: launchSession.renew })}
            projectWindowCapability={launchSession.capability}
          />
        </ThreadSnoozeProvider>
      );
    }
    return (
      <main className="shell-boundary">
        <OctantEmpty
          layout="page"
          eyebrow="Project authority"
          message={
            launchSession.failureMessage ??
            "Open Octant again from the desktop app or with `octant web`."
          }
          state="warning"
          title="Octant could not open this window"
        />
      </main>
    );
  }

  if (!isProjectWindowCapability(injectedCapability)) {
    return (
      <main className="shell-boundary">
        <OctantEmpty
          layout="page"
          eyebrow="Project authority"
          message="Open Octant again from the desktop app."
          state="warning"
          title="Octant could not open this window"
        />
      </main>
    );
  }
  const desktopWindowId = launch.windowId ?? hostWindowId;
  if (desktopWindowId === undefined) {
    return (
      <main className="shell-boundary">
        <OctantEmpty
          layout="page"
          eyebrow="Desktop session"
          message="Open Octant from the desktop app."
          state="warning"
          title="Octant could not start in this window"
        />
      </main>
    );
  }
  const desktopLaunch: ShellLaunch & { windowId: WindowId } = {
    serverUrl: launch.serverUrl,
    windowId: desktopWindowId,
  };
  return (
    <ThreadSnoozeProvider>
      <LaunchedShell
        {...props}
        launch={desktopLaunch}
        projectWindowCapability={injectedCapability}
      />
    </ThreadSnoozeProvider>
  );
}

/** The sidebar shows no thread on screen while a page covers the workspace. */
const NO_SHOWN_THREADS: ReadonlyArray<string> = [];

function LaunchedShell(
  props: AppProps & {
    readonly launch: ShellLaunch & { readonly windowId: WindowId };
    readonly onUnauthorized?: () => Promise<void>;
    readonly projectWindowCapability: string;
  },
) {
  const openSnooze = useSnoozeDialog();
  // Only the macOS hiddenInset window hands its titlebar area to the renderer.
  // A system-framed host (Windows, Linux) and a remote client in a browser both
  // keep their own title bar, so reserving the inset there wastes a strip of the
  // window and lays a drag region over chrome the OS already draws.
  // In macOS full screen the titlebar and traffic lights are gone, so the inset
  // is released for as long as the host reports full screen.
  const hostFullScreen = useHostFullScreen(props.hostBridge);
  useRendererOverlayReport(props.hostBridge);
  // The desktop asks about unsaved Files drafts before this window closes.
  const moveInProgress = useRef(false);
  const [troubleshooting, setTroubleshooting] = useState(false);
  const [preparingShutdown, setPreparingShutdown] = useState(false);
  const openShutdown = useCallback(() => setPreparingShutdown(true), []);
  const prepareShutdown =
    props.hostBridge?.subscribeFilesCloseRequest && props.hostBridge.replyFilesClose
      ? openShutdown
      : undefined;
  const hostReservesTitlebarInset =
    props.hostBridge?.windowChrome === "hidden-inset" && !hostFullScreen;
  useLayoutEffect(() => {
    const root = document.documentElement;
    if (!hostReservesTitlebarInset) {
      delete root.dataset.octantNativeHost;
      return;
    }
    root.dataset.octantNativeHost = "true";
    return () => {
      delete root.dataset.octantNativeHost;
    };
  }, [hostReservesTitlebarInset]);
  // The desktop app's own window, in every state it takes: the titlebar inset
  // mark above drops in macOS full screen, but the renderer still draws no
  // backdrop filter there, so a float that fell back to the browser's 66% or
  // 78% over its blur showed the thread's text through it (seen in the
  // packaged app on macOS 27, 2026-11-29). Rules whose reason is that missing
  // blur key on this mark instead.
  const desktopWindow = props.hostBridge !== undefined;
  useLayoutEffect(() => {
    const root = document.documentElement;
    if (!desktopWindow) {
      delete root.dataset.octantDesktopWindow;
      return;
    }
    root.dataset.octantDesktopWindow = "true";
    return () => {
      delete root.dataset.octantDesktopWindow;
    };
  }, [desktopWindow]);
  // A Mac window that is not in front greys its toolbar and its accent. Only
  // the desktop host knows which window that is, so the mark stands on its
  // word alone and a browser tab is never greyed.
  const hostWindowActive = useHostWindowActive(props.hostBridge);
  useLayoutEffect(() => {
    const root = document.documentElement;
    if (hostWindowActive) {
      delete root.dataset.octantWindowInactive;
      return;
    }
    root.dataset.octantWindowInactive = "true";
    return () => {
      delete root.dataset.octantWindowInactive;
    };
  }, [hostWindowActive]);
  // First committed paint of the launched shell; the opt-in launch benchmark
  // reads `shell-committed-painted` off the host's mark stream.
  useEffect(() => markInteractionAfterPaint("shell-committed"), []);
  const viewportIsNarrow = useNarrowViewport();
  const isNarrow = props.isNarrow ?? viewportIsNarrow;
  const nativeHost = props.nativeHost ?? props.hostBridge;
  const controller = useShellController({
    ...(props.shellClient === undefined ? {} : { client: props.shellClient }),
    isNarrow,
    ...(nativeHost === undefined ? {} : { nativeHost }),
    openDockBrowser: ({ threadId, offered, sessionIds }) => {
      if (!placeDockBrowser(threadId)) return false;
      if (!offered) {
        openDockTab("browser");
        return true;
      }
      // The page the person just opened from a Browser tab is announced too.
      // It is already that tab, so the offer has nothing to add; one a tab is
      // still opening is waited for, since the host lists it while it opens.
      // The wait reads the dock as it is then, and opens nothing once the dock
      // describes another thread.
      const offeredKey = dockThreadKeyRef.current;
      settleBrowserOffer({
        threadId,
        sessionIds,
        held: () => announcedBrowserSessionsHeld(latestDockState.current, sessionIds),
        wants: () =>
          dockThreadKeyRef.current === offeredKey && latestPlaceDockBrowser.current(threadId),
        open: () => latestOpenDockTab.current("browser"),
      });
      return true;
    },
    serverUrl: props.launch.serverUrl,
    windowCapability: props.projectWindowCapability,
    windowId: props.launch.windowId,
  });
  // `useShellController` returns fresh action closures per render; indirect
  // context providers through this ref so shell re-renders do not cascade into
  // memoized transcripts, terminals, and panes.
  const shellControllerRef = useRef(controller);
  shellControllerRef.current = controller;
  const updateShellSettings = useCallback(
    (...args: Parameters<typeof controller.updateSettings>) =>
      shellControllerRef.current.updateSettings(...args),
    [],
  );
  const openShellPreview = useCallback(
    (...args: Parameters<typeof controller.openPreview>) =>
      shellControllerRef.current.openPreview(...args),
    [],
  );
  const openShellThread = useCallback(
    (...args: Parameters<typeof controller.openThread>) =>
      shellControllerRef.current.openThread(...args),
    [],
  );
  const themeController = useThemeController({
    ...(props.themeClient === undefined ? {} : { client: props.themeClient }),
    serverUrl: props.launch.serverUrl,
    windowCapability: props.projectWindowCapability,
  });
  const accessibleThemeDraft = useMemo(
    () =>
      themeController.draft === undefined
        ? undefined
        : enforceSidebarBackgroundAccessibility(themeController.draft),
    [themeController.draft],
  );
  const presentedShellSettings = useMemo(
    () =>
      controller.settings === undefined
        ? undefined
        : {
            ...controller.settings,
            ...(accessibleThemeDraft === undefined
              ? {}
              : { sidebarBackground: accessibleThemeDraft.sidebarBackground }),
          },
    [accessibleThemeDraft, controller.settings],
  );
  const material = useResolvedMaterial(
    controller.settings?.sidebarMaterial ?? "opaque",
    props.hostBridge,
  );
  const sidebarVibrancySupported = useSidebarVibrancySupported(props.hostBridge);
  const glassRefusal = useHostReportedGlassRefusal(props.hostBridge);
  useAutomaticUpdateCheckSync(props.hostBridge, controller.settings?.automaticUpdateChecks);
  useReleaseRingSync(props.hostBridge, controller.settings?.releaseRing);
  useQuitShortcutSecondPressSync(
    props.hostBridge,
    controller.settings?.quitShortcutNeedsSecondPress,
  );
  const sidebarBackgroundFetcher = useSidebarBackgroundFetcher(
    props.launch.serverUrl,
    props.projectWindowCapability,
  );
  const resolvedSidebarBackground = useMemo(
    () =>
      accessibleThemeDraft !== undefined
        ? resolveEffectiveSidebarBackground(accessibleThemeDraft, true)
        : controller.settings === undefined
          ? undefined
          : resolveSidebarBackground(
              {
                sidebarBackground:
                  presentedShellSettings?.sidebarBackground ??
                  controller.settings.sidebarBackground,
              } as never,
              "dark",
            ),
    [accessibleThemeDraft, controller.settings, presentedShellSettings],
  );
  useSidebarVibrancyModeSync(
    props.hostBridge,
    presentedShellSettings?.sidebarBackground.vibrancyMode ?? "off",
    sidebarVibrancySupported,
  );
  const prefersReducedMotion = usePrefersReducedMotion();
  const askedTheme = useAskedContrast(accessibleThemeDraft);
  const resolvedAppBackground = useMemo(
    () =>
      askedTheme === undefined ? undefined : resolveAppBackground(askedTheme, prefersReducedMotion),
    [askedTheme, prefersReducedMotion],
  );
  const backgroundImageLibrary = useBackgroundImageLibrary(
    props.launch.serverUrl,
    props.projectWindowCapability,
    sidebarBackgroundFetcher,
  );
  // A landscape is part of the stage its threads stand on (theme/Scenery.tsx).
  const scenery = useMemo<Scenery | undefined>(
    () =>
      resolvedAppBackground?.landscape === undefined || resolvedAppBackground.scope !== "welcome"
        ? undefined
        : {
            landscape: resolvedAppBackground.landscape,
            effect: resolvedAppBackground.effect,
            moves: resolvedAppBackground.backgroundAnimated,
          },
    [resolvedAppBackground],
  );
  // The first start's picture is the person's own landscape, wherever it stands.
  const firstRunScenery = useMemo(
    () =>
      resolvedAppBackground?.landscape === undefined
        ? undefined
        : { landscape: resolvedAppBackground.landscape, effect: resolvedAppBackground.effect },
    [resolvedAppBackground],
  );
  // Any other ground is drawn in one place: under each start screen when its
  // scope is the welcome, or once under the whole shell when it is everywhere.
  const welcomeBackdrop = useMemo(
    () =>
      resolvedAppBackground === undefined ||
      resolvedAppBackground.kind === "none" ||
      resolvedAppBackground.landscape !== undefined ||
      resolvedAppBackground.scope !== "welcome" ? undefined : (
        <AppBackdrop
          fetcher={sidebarBackgroundFetcher}
          placement="welcome"
          resolved={resolvedAppBackground}
        />
      ),
    [resolvedAppBackground, sidebarBackgroundFetcher],
  );
  // There Glass is how much of that picture the panels beside the stage let
  // through. It is drawn by the page, so it asks nothing of the host.
  const systemReducesTransparency = useMediaQueryMatches("(prefers-reduced-transparency: reduce)");
  const sidePanelGlass =
    systemReducesTransparency || controller.settings?.sidebarMaterial === "opaque"
      ? "off"
      : (presentedShellSettings?.sidebarBackground.vibrancyMode ?? "off");
  const shellBackdrop = useMemo(
    () =>
      resolvedAppBackground === undefined ||
      resolvedAppBackground.kind === "none" ||
      resolvedAppBackground.scope !== "everywhere" ? undefined : (
        <AppBackdrop
          fetcher={sidebarBackgroundFetcher}
          glass={sidePanelGlass}
          placement="shell"
          resolved={resolvedAppBackground}
          tint={accessibleThemeDraft?.glassTint}
        />
      ),
    [
      accessibleThemeDraft?.glassTint,
      resolvedAppBackground,
      sidebarBackgroundFetcher,
      sidePanelGlass,
    ],
  );
  const shellBackdropCoversSidebar =
    shellBackdrop !== undefined && resolvedAppBackground?.coversSidebar === true;
  // The near-opaque native sidebar wash relaxes only on the host's word that
  // window vibrancy is applied — never on the renderer's own preference, which
  // the host may have refused (Reduce Transparency, thermals, high contrast). A
  // picture behind the whole window leaves nothing of the desktop to see.
  const hostSidebarVibrancyActive = useHostReportedSidebarVibrancy(props.hostBridge);
  const desktopShowsThrough = hostSidebarVibrancyActive && shellBackdrop === undefined;
  useLayoutEffect(() => {
    const root = document.documentElement;
    if (!desktopShowsThrough) {
      delete root.dataset.octantHostVibrancy;
      return;
    }
    root.dataset.octantHostVibrancy = "active";
    return () => {
      delete root.dataset.octantHostVibrancy;
    };
  }, [desktopShowsThrough]);
  // A renderer older than the host-backed setting stored each sidebar view's
  // row choice in localStorage. Adopt it once, as soon as the host's settings
  // are in hand: after that a person may have changed the host record, and a
  // stale local copy must never overwrite it.
  const adoptedLegacySidebarRowProperties = useRef(false);
  useEffect(() => {
    const settings = controller.settings;
    if (adoptedLegacySidebarRowProperties.current || settings === undefined) return;
    adoptedLegacySidebarRowProperties.current = true;
    adoptLegacySidebarRowProperties({
      current: settings.sidebarRowProperties,
      updateSettings: (sidebarRowProperties) => controller.updateSettings({ sidebarRowProperties }),
    });
    adoptSidebarAgeDefault({
      current: settings.sidebarRowProperties,
      updateSettings: (sidebarRowProperties) => controller.updateSettings({ sidebarRowProperties }),
    });
  }, [controller.settings, controller.updateSettings]);
  const [createOpen, setCreateOpen] = useState(false);
  const [creatingForCoordinator, setCreatingForCoordinator] = useState(false);
  const [projectCreateMode, setProjectCreateMode] = useState<ThreadRoute | undefined>(undefined);
  const [projectCreateSource, setProjectCreateSource] = useState<"folder" | "github" | undefined>(
    undefined,
  );
  const [projectCreateBulk, setProjectCreateBulk] = useState(false);
  const [projectCreateSeveralFolders, setProjectCreateSeveralFolders] = useState(false);
  const [projectCreateInitialRepository, setProjectCreateInitialRepository] = useState<
    GithubRepositoryRow | undefined
  >(undefined);
  function openProjectCreate(
    mode?: ThreadRoute,
    options?: {
      readonly source?: "folder" | "github";
      readonly bulk?: boolean;
      readonly initialRepository?: GithubRepositoryRow;
      readonly severalFolders?: boolean;
    },
  ) {
    setProjectCreateMode(mode);
    setProjectCreateSource(options?.source);
    setProjectCreateBulk(options?.bulk === true);
    setProjectCreateSeveralFolders(options?.severalFolders === true);
    setProjectCreateInitialRepository(options?.initialRepository);
    setCreateOpen(true);
  }
  const projectOpenRequest = useRef(0);
  const failedProjectAutoOpens = useRef(new Set<ProjectId>());
  const {
    draftCreating,
    setDraftCreating,
    draftError,
    setDraftError,
    draftResetRevisions,
    resetComposer,
    newTaskDrafts,
    resetNewTaskDraft,
    bindDraftProject,
    awaitDraftProjectBinding,
    draftProjectSelection,
    setDraftProjectSelection,
    newThreadProjectList,
    setNewThreadProjectList,
    pendingSavedDraftProp,
    draftPendingMessage,
    setDraftPendingMessage,
    pendingIssue,
    setPendingIssue,
    pendingCreateFrom,
    setPendingCreateFrom,
    pendingDraftPrompt,
    setPendingDraftPrompt,
    pendingDraftBranch,
    setPendingDraftBranch,
    draftStartFrom,
    setDraftStartFrom,
    pendingDraftCoordinator,
    setPendingDraftCoordinator,
    pendingDraftCoordinatorChoices,
    setPendingDraftCoordinatorChoices,
    currentDraftTransitionToken,
    advanceDraftTransition,
    isDraftTransitionCurrent,
    beginDraftCreate,
    isDraftCreateCurrent,
    captureBackgroundDraftCreate,
    isBackgroundDraftCreateCurrent,
  } = useNewThreadDraftSession({
    serverUrl: props.launch.serverUrl,
    windowId: String(props.launch.windowId),
    controller,
    readFirstSendHost,
    closeWorkspaceReaders: () => closeWorkspaceReaders(),
    clearCodeSelection() {
      setPairedProject((previous) => (previous?.fromDraft ? undefined : previous));
    },
    clearTodoStart() {
      if (todoStartRef.current !== undefined) setTodoStart(undefined);
    },
    clearLinkedModel(mode) {
      setLinkedModels((current) => ({ ...current, [mode]: undefined }));
    },
  });
  useDesktopFilesClose(props.hostBridge, moveInProgress, newTaskDrafts);
  const worktreePreview = props.hostBridge?.worktreeFrontendReady !== undefined;
  // The to-do the open new-thread draft was started from. Any other new draft
  // clears it (resetNewTaskDraft), and the thread that draft creates is linked
  // to the to-do. Held in a ref too: the create handlers are async and read it
  // after their own awaits.
  const [todoStart, setTodoStartState] = useState<TodoStartInProgress>();
  const todoStartRef = useRef<TodoStartInProgress>(undefined);
  function setTodoStart(start: TodoStartInProgress | undefined): void {
    todoStartRef.current = start;
    setTodoStartState(start);
  }
  const [unlinkedTodoStarts, setUnlinkedTodoStarts] = useState<
    ReadonlyMap<string, TodoUnlinkedStart>
  >(() => new Map());
  // Home is one page in every mode, opened over the workspace like the pages
  // above, so New thread's unsent text waits under it; moving between modes
  // keeps it, as it keeps the Inbox.
  const [homeOpen, setHomeOpen] = useState(false);
  const { destination, actions: readerActions } = useWorkspaceReaders(
    homeOpen,
    setHomeOpen,
    controller.closeSettings,
  );
  const {
    closeWorkspaceReaders,
    setProjectsListOpen,
    setThreadBoardOpen,
    setCodePullRequestsOpen,
    setInboxOpen,
    setTodosOpen,
    setReviewOpen,
    setGithubIssuesOpen,
    setLinearIssuesOpen,
    setArchiveOpen,
    setAutomationCenterOpen,
    setAgentsCenterOpen,
    setArtifactLibraryOpen,
    setImageLibraryOpen,
    setNavigatorOpen,
    setRailPlaceholder,
    setSelectedProjectPullRequest,
  } = readerActions;
  const railPlaceholder = destination.page === "placeholder" ? destination.placeholder : undefined;
  // The Move to Project request the sidebar's dialog answers; the Code
  // Environment asks through the same action rather than a second surface.
  const [moveRequest, setMoveRequest] = useState<ThreadMoveRequest | undefined>(undefined);
  // The Project a person asked to archive, while the question about it stands.
  const [archiveProjectId, setArchiveProjectId] = useState<ProjectId | undefined>(undefined);
  // The Turn into Project request for a thread living in a scratch folder.
  const [promoteScratchRequest, setPromoteScratchRequest] = useState<
    PromoteScratchProjectRequest | undefined
  >(undefined);
  const [githubIssueAuthority, setGithubIssueAuthority] = useState<string>();
  const [githubIssuesReadAvailable, setGithubIssuesReadAvailable] = useState(false);
  // Not known until GitHub answers: Home's pull-request tiles wait for that
  // answer rather than saying GitHub cannot be read and then filling in.
  const [githubPullRequestCapability, setGithubPullRequestCapability] = useState<
    PullRequestCardCapability | undefined
  >(undefined);
  const [githubRepositoryCatalogueCapability, setGithubRepositoryCatalogueCapability] = useState<
    RepositoryCatalogueCapability | undefined
  >(undefined);
  const [linearIssuesRead, setLinearIssuesRead] = useState(false);
  const [linearAccounts, setLinearAccounts] = useState<ReadonlyArray<IntegrationAccountEntry>>([]);
  const linearAvailabilityGenerationRef = useRef(0);
  const selectedProjectPullRequest =
    destination.page === "workspace" ? destination.review : undefined;
  const selectedProjectPullRequestKey =
    selectedProjectPullRequest === undefined
      ? undefined
      : projectPullRequestKey(selectedProjectPullRequest);
  const [automationCenterFocusId, setAutomationCenterFocusId] = useState<string>();
  const [workflowRunFocus, setWorkflowRunFocus] = useState<WorkflowRunTarget | "history">();
  // The focus is a one-shot request; keeping it past closing would reselect
  // the routine, or reopen the workflow run, the next time the center opens
  // from the sidebar.
  useEffect(() => {
    if (destination.page !== "automations") {
      setAutomationCenterFocusId(undefined);
      setWorkflowRunFocus(undefined);
    }
  }, [destination.page]);
  const [draftProviderInstanceId, setDraftProviderInstanceId] = useState<
    import("@octant/contracts/providers").ProviderInstanceId | undefined
  >(() => readLastModelChoice()?.providerInstanceId);
  const [draftModelId, setDraftModelId] = useState<
    import("@octant/contracts/providers").ProviderModelId | undefined
  >(() => readLastModelChoice()?.modelId);
  const [checkoutDraftProviderInstanceId, setCheckoutDraftProviderInstanceId] = useState<
    import("@octant/contracts/providers").ProviderInstanceId | undefined
  >();
  const [checkoutDraftModelId, setCheckoutDraftModelId] = useState<
    import("@octant/contracts/providers").ProviderModelId | undefined
  >();
  // A model picked in each non-Chat composer must not replace Chat's choice.
  const [folderComposerSelection, setFolderComposerSelection] = useState<{
    readonly providerInstanceId: import("@octant/contracts/providers").ProviderInstanceId;
    readonly modelId: import("@octant/contracts/providers").ProviderModelId;
  }>();
  useEffect(() => {
    const restore = () => {
      const choice = readLastModelChoice();
      if (choice !== undefined) {
        setDraftProviderInstanceId(choice.providerInstanceId);
        setDraftModelId(choice.modelId);
      }
    };
    window.addEventListener(MODEL_CHOICE_CHANGED, restore);
    window.addEventListener("storage", restore);
    return () => {
      window.removeEventListener(MODEL_CHOICE_CHANGED, restore);
      window.removeEventListener("storage", restore);
    };
  }, []);
  const [searchOpen, setSearchOpen] = useState(false);
  // The Thread Search query lives here as well as in the overlay, because the
  // archived half of the Chat listing is fetched from the host per query.
  const [searchQuery, setSearchQuery] = useState("");
  const [coordinatorFilter, setCoordinatorFilter] = useState(() =>
    readCoordinatorFilter(globalThis.sessionStorage),
  );
  const [coordinatorVisibility, setCoordinatorVisibility] = useState(() =>
    readSidebarCoordinatorVisibility(globalThis.localStorage),
  );
  const [sidebarFilterQuery, setSidebarFilterQuery] = useState("");
  const [sidebarListRequest, setSidebarListRequest] = useState<{
    readonly view: "working" | "completed";
    readonly sequence: number;
  }>();
  const requestSidebarList = useCallback((view: "working" | "completed") => {
    setSidebarListRequest((current) => ({ view, sequence: (current?.sequence ?? 0) + 1 }));
  }, []);
  // Deep-link target from a content search hit; cleared when Search opens again.
  const [revealTurn, setRevealTurn] = useState<RevealedThreadTurn | undefined>(undefined);
  // A search hit is a one-time jump: once the transcript has shown it, the
  // target is dropped, so a list that mounts again (a jumped-to run joining
  // the newest messages, or Jump to latest followed by Load earlier) does not
  // jump the reader back to it.
  const spendRevealTurn = useCallback(() => setRevealTurn(undefined), []);
  const openThreadSearch = useCallback(() => {
    setSearchQuery("");
    setRevealTurn(undefined);
    setSearchOpen(true);
  }, []);
  const searchEveryThread = useCallback((query: string) => {
    setSearchQuery(query);
    setRevealTurn(undefined);
    setSearchOpen(true);
  }, []);
  const closeThreadSearch = useCallback(() => {
    setSearchQuery("");
    setSearchOpen(false);
  }, []);
  // Opens a search hit, from the dialog or from the sidebar's results. The hit
  // keeps its source thread's Project so a cross-Project open dispatches the
  // Project switch, exactly like the sidebar's own open handlers, instead of a
  // plain open-tab the server-authoritative workspace policy rejects. With
  // `findText`, the thread's own Find opens on those words once the turn is in
  // view, so the person lands on the match rather than the top of a long reply.
  const openSearchHit = (
    hit: Omit<ThreadSearchHit, "folderLabel" | "archived">,
    findText?: string,
    message?: ContinuationMessage,
  ): void => {
    // A hit means "show me this thread", as a sidebar row does: Home, the Inbox
    // or another page in front would otherwise stay over the thread it opened.
    if (zen.active) zen.exitZen();
    closeWorkspaceReaders();
    const hitProjectId = hit.projectId === undefined ? undefined : decodeProjectId(hit.projectId);
    const find = {
      ...(findText === undefined ? {} : { findText }),
      ...(hit.canvasId === undefined ? {} : { focusVisualId: hit.canvasId }),
      ...(message ? { message } : {}),
    };
    // A visual with a known turn opens there with Find. Other Canvas hits
    // open the Canvas, in its thread's mode and Project (none
    // for a Chat Canvas owned by a thread outside a Project), through the same
    // open every Canvas card uses.
    if (hit.field === "canvas" && hit.canvasId !== undefined && hit.turnId === undefined) {
      setRevealTurn(undefined);
      void controller.openCanvas({
        mode: hit.mode,
        title: hit.canvasTitle ?? hit.title,
        canvasId: decodeCanvasId(hit.canvasId),
        projectId: hitProjectId ?? null,
      });
      return;
    }
    const threadId = decodeThreadId(hit.threadId);
    if (hit.turnId === undefined) setRevealTurn(undefined);
    else if (hit.mode === THREAD_ROUTE.text) {
      setRevealTurn({
        mode: hit.mode,
        threadId,
        turnId: decodeFolderlessTurnId(hit.turnId),
        ...find,
      });
    } else if (hit.mode === THREAD_ROUTE.folder) {
      setRevealTurn({ mode: hit.mode, threadId, turnId: decodeFolderTurnId(hit.turnId), ...find });
    } else {
      setRevealTurn({
        mode: hit.mode,
        threadId,
        operationId: decodeCodeOperationId(hit.turnId),
        ...find,
      });
    }
    void controller.openThread(hit.mode, {
      id: threadId,
      title: hit.title,
      projectId: hitProjectId,
    });
  };
  // The Usage destination opens filtered when a thread hands over its own
  // filter, so the compact panel and the full surface cannot disagree about
  // which subject they describe.
  const [usageOpen, setUsageOpen] = useState(false);
  const [pendingUsageFilter, setPendingUsageFilter] = useState<UsageQueryFilter | undefined>(
    undefined,
  );
  const [memoryProjectThreadListRequest, setMemoryProjectThreadListRequest] = useState<
    { readonly projectId: ProjectId; readonly sequence: number } | undefined
  >(undefined);
  // Environment's button was pressed while the side panel was hidden: its card
  // shows alone and the panel stays hidden, tools and all, until the panel's
  // own toggle or a tool asks for it. The dock has one visible flag for the
  // card and the panel, so without this the card brought back a panel the
  // person had hidden whenever that panel held a tool. It holds for the
  // window, so moving to another thread does not show that thread's panel.
  const [panelHeldBack, setPanelHeldBack] = useState(false);
  const {
    dockVisible,
    setDockVisible: setDockVisibleFlag,
    dockStatesByThread,
    setDockStatesByThread,
    fallbackDockState,
    setFallbackDockState,
    bottomPanelPresentation,
    persistBottomPanelPresentation,
    bottomPanelStatesByThread,
    setBottomPanelStatesByThread,
    fallbackBottomPanelState,
    setFallbackBottomPanelState,
  } = useThreadUtilityPresentation(
    String(props.launch.windowId),
    globalThis,
    !isNarrow,
    panelHeldBack,
  );
  // A start screen (the welcome screen or a new task before its thread exists)
  // has no dock: the tools belong to a thread, so nothing there can open them
  // (maintainer request, 2026-11-18). Every dock opening goes through this
  // setter, which refuses to show the dock while the active pane is one, so a
  // request made there cannot surface once a thread is on screen.
  const startScreenRef = useRef(false);
  const closedDockTabsThisTick = useRef(new Set<string>());
  // Set when the last open tool is closed: the empty dock then stays away
  // until the dock toggle asks for it.
  const [emptyDockDismissed, setEmptyDockDismissed] = useState(false);
  // The thread whose side panel toggle asked for the panel ("" for the dock
  // with no thread): beside Environment's card alone the panel then draws its
  // bar and its +, and a text thread with no tools shows it. Without it the
  // card alone kept the toggle reading "Hide side panel" over a panel that was
  // not drawn. It names one thread because one flag for the window opened an
  // empty panel beside a thread that never asked.
  const [panelAskedIn, setPanelAskedIn] = useState<string>();
  // Whatever shows or hides the dock means the panel too: a cited file, a
  // written document, a device or the agent's Browser opens a tool the person
  // must see, so each releases the hold. Environment's button holds the panel
  // back again after asking.
  const setDockVisible = useCallback(
    (next: boolean) => {
      setPanelHeldBack(false);
      setDockVisibleFlag(next);
    },
    [setDockVisibleFlag],
  );
  const setActivePaneDockVisible = useCallback(
    (next: boolean) => {
      if (next && startScreenRef.current) return;
      setDockVisible(next);
    },
    [setDockVisible],
  );
  const [previewBottomPanelHeight, setPreviewBottomPanelHeight] = useState<number>();
  const navigatorOpen = destination.page === "navigator";
  const navigatorOpener = useRef<HTMLElement | null>(null);
  const navigatorReturnsFocus = useRef(false);
  // Focus goes back once the commit that hides Navigator has shown the pane it
  // covered again. Navigator covers the workspace, and a control in a hidden
  // pane does not take focus: handed back before the commit, focus from the
  // Navigator chord pressed in the composer fell to the document body.
  useLayoutEffect(() => {
    if (navigatorOpen || !navigatorReturnsFocus.current) return;
    navigatorReturnsFocus.current = false;
    const opener = navigatorOpener.current;
    (opener !== null && opener.isConnected && opener.closest("[hidden]") === null
      ? opener
      : document.querySelector<HTMLElement>('[data-rail-item="navigator"]')
    )?.focus();
  }, [navigatorOpen]);
  const navigatorWindow = useNavigatorWindow();
  const navigatorActivity = useNavigatorActivity(
    navigatorOpen || navigatorWindow.panel !== undefined,
  );
  const [addAgentInvokedByThread, setAddAgentInvokedByThread] = useState(() => new Set<string>());
  // Retain the destination across dock remounts until Back or another request.
  const [requestedAgentView, setRequestedAgentView] = useState<{
    readonly threadKey: string;
    readonly view: AgentRunViewRequest;
  }>();
  const [requestedCodeReviewFile, setRequestedCodeReviewFile] = useState<{
    readonly threadKey: string;
    readonly request: CodeReviewFileRequest;
  }>();
  const [requestedCitedFile, setRequestedCitedFile] = useState<{
    readonly threadKey: string;
    readonly request: { readonly file: CitedFile };
  }>();
  const [citedFileOpenedByThread, setCitedFileOpenedByThread] = useState<
    ReadonlySet<ThreadUtilityDockKey>
  >(() => new Set());
  const [requestedAgentReview, setRequestedAgentReview] = useState<{
    readonly threadKey: string;
    readonly request: AgentResultReviewRequest;
    /** Opened from a subagent's own tab, which stays open beside the review. */
    readonly fromSubagentTab?: true;
  }>();
  // Documents a turn wrote, per thread, and which the dock already offered.
  // Session-local presentation: nothing here is authority, and a reopened
  // window starts by offering nothing until a turn writes again.
  const [writtenDocumentsByThread, setWrittenDocumentsByThread] = useState<
    ReadonlyMap<ThreadUtilityDockKey, WrittenDocumentOffers>
  >(new Map());
  const writtenDocumentsRef = useRef(writtenDocumentsByThread);
  writtenDocumentsRef.current = writtenDocumentsByThread;
  // The current version of each Canvas a thread's cards last named, so an
  // open dock Canvas reloads when a turn revises it.
  const [canvasRevisionsByThread, setCanvasRevisionsByThread] = useState<
    ReadonlyMap<ThreadUtilityDockKey, string>
  >(new Map());
  // Latest observed version and owning thread per Canvas id so standalone
  // Canvas tabs in the workspace refresh and show live agent presence.
  const [canvasRevisionsById, setCanvasRevisionsById] = useState<
    ReadonlyMap<string, { readonly versionId: string; readonly originThreadId: string }>
  >(new Map());
  /**
   * Document paths each thread's live turns reported on the previous pass, so
   * a path that disappears reads as the turn deleting it rather than as a
   * reopened thread replaying history that never carried written paths.
   */
  const writtenPathsSeen = useRef(new Map<string, ReadonlySet<string>>());
  const [simulatorPaneOffersByThread, setSimulatorPaneOffersByThread] = useState<
    ReadonlyMap<ThreadUtilityDockKey, SimulatorPaneOffers>
  >(new Map());
  const [androidPaneOffersByThread, setAndroidPaneOffersByThread] = useState<
    ReadonlyMap<ThreadUtilityDockKey, SimulatorPaneOffers>
  >(new Map());
  const [dockSidecarsByThread, setDockSidecarsByThread] = useState<
    ReadonlyMap<ThreadUtilityDockKey, ThreadId>
  >(new Map());
  const [previewSidebarWidth, setPreviewSidebarWidth] = useState<number>();
  // Presentation-only: whether the person hid the navigation sidebar. Kept in
  // local storage so a reload does not surprise them with it back.
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => readSidebarCollapsed(globalThis));
  // Hiding or showing the sidebar can unmount what had focus (a row of the list,
  // or Search and New thread among the window's controls, which stand there only
  // while the list is hidden), and a keyboard user would be dropped on the
  // document body. The window's one sidebar control takes the focus once the new
  // layout has rendered; pressed itself, it already has it. With `unlessKept` it
  // takes the focus only if that element is no longer in the page.
  const sidebarToggleFocusRef = useRef<
    | {
        readonly label: "Hide sidebar" | "Show sidebar";
        readonly unlessKept?: Element;
      }
    | undefined
  >(undefined);
  // At phone width the sidebar is a drawer over the page. It opened on every
  // load and covered the whole screen with no way out but its own small hide
  // button, so there it starts closed, closes on Escape, a tap outside, or
  // choosing somewhere to go, and never writes the desktop preference.
  const sidebarIsDrawer = useSidebarDrawerViewport();
  const [sidebarDrawerOpen, setSidebarDrawerOpen] = useState(false);
  const presentedSidebarCollapsed = sidebarIsDrawer ? !sidebarDrawerOpen : sidebarCollapsed;
  // The rail is a wide-window state: below the drawer breakpoint a collapsed
  // sidebar is a closed drawer, and a strip of icons would only take width
  // from the page it was hidden to make room for.
  const railPresentation = (presentedShellSettings ?? controller.settings)
    ?.sidebarCollapsedPresentation;
  const railAvailable = !sidebarIsDrawer && !isNarrow && railPresentation !== "hidden";
  const sidebarRail = railAvailable && sidebarCollapsed;
  // Beside the open sidebar the rail takes the destinations and counts, so
  // the sidebar is left to threads and Projects.
  const sidebarRailBeside =
    !sidebarIsDrawer && !isNarrow && !sidebarCollapsed && railPresentation === "always";
  const setSidebarCollapsedPersistent = useCallback(
    (collapsed: boolean, options?: { readonly keepFocus?: boolean }) => {
      const label = collapsed ? "Show sidebar" : "Hide sidebar";
      const focused = document.activeElement;
      if (options?.keepFocus !== true) {
        sidebarToggleFocusRef.current = { label };
      } else if (focused !== null && focused !== document.body) {
        // A keyboard shortcut leaves focus where it was (often the composer),
        // which it cannot do for a control that leaves with the old layout.
        sidebarToggleFocusRef.current = { label, unlessKept: focused };
      }
      if (sidebarIsDrawer) {
        setSidebarDrawerOpen(!collapsed);
        return;
      }
      setSidebarCollapsed(collapsed);
      writeSidebarCollapsed(globalThis, collapsed);
    },
    [sidebarIsDrawer],
  );
  const toggleSidebarFromKeyboard = useCallback(
    () => setSidebarCollapsedPersistent(!presentedSidebarCollapsed, { keepFocus: true }),
    [presentedSidebarCollapsed, setSidebarCollapsedPersistent],
  );
  useSidebarToggleShortcut(toggleSidebarFromKeyboard);
  useHomeShortcut(openHome);
  // Home asks for a list a hidden sidebar cannot show, so it expands the
  // sidebar first; an open sidebar only switches its list.
  const openSidebarList = useCallback(
    (view: "working" | "completed") => {
      if (presentedSidebarCollapsed) setSidebarCollapsedPersistent(false);
      requestSidebarList(view);
    },
    [presentedSidebarCollapsed, requestSidebarList, setSidebarCollapsedPersistent],
  );
  useLayoutEffect(() => {
    const next = sidebarToggleFocusRef.current;
    if (next === undefined) return;
    sidebarToggleFocusRef.current = undefined;
    if (next.unlessKept?.isConnected === true) return;
    document.querySelector<HTMLElement>(`button[aria-label="${next.label}"]`)?.focus();
  }, [presentedSidebarCollapsed]);
  useEffect(() => {
    if (!sidebarIsDrawer || !sidebarDrawerOpen) return;
    const close = () => setSidebarCollapsedPersistent(true);
    const onKeyDown = (event: KeyboardEvent) => {
      // A menu, listbox, or dialog opened from the drawer takes Escape first.
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (document.querySelector("[role='dialog'], [role='menu'], [role='listbox']") !== null) {
        return;
      }
      close();
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      // The window's own controls stand over the page rather than in the
      // drawer: closed by the press on Hide sidebar, the drawer was opened
      // again by the same click on what had become Show sidebar.
      if (
        target.closest(
          ".shell-frame > .sidebar, .window-controls, [role='menu'], [role='dialog'], [role='alertdialog'], [role='listbox'], .octant-popover__popup, .octant-dialog__viewport, .octant-dialog__backdrop, [data-slot='popover-content'], [data-slot='select-content'], [data-slot='combobox-content']",
        ) !== null
      ) {
        return;
      }
      close();
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [setSidebarCollapsedPersistent, sidebarDrawerOpen, sidebarIsDrawer]);
  const [previewContextWidth, setPreviewContextWidth] = useState<number>();
  const [dockWidthChosen, setDockWidthChosen] = useState(false);
  const [pendingDesktopDeepLink, setPendingDesktopDeepLink] = useState<DesktopDeepLink>();
  // The model a link chose lasts for that mode's draft only: never saved as a
  // choice. Each mode holds its own, so a link or a pick in another mode leaves
  // it alone.
  const [linkedModels, setLinkedModels] = useState<LinkedModels>({});
  const [linkHost, setLinkHost] = useState(false);
  useEffect(() => holdBackLinkedModel(linkedModels), [linkedModels]);
  const [computerUseSessionRepresentationCounts, setComputerUseSessionRepresentationCounts] =
    useState<ReadonlyMap<string, ReadonlyMap<string, number>>>(new Map());
  const onComputerUseSessionChange = useCallback(
    (threadId: string, sessionId: string, represented: boolean) => {
      setComputerUseSessionRepresentationCounts((current) => {
        const next = new Map(current);
        const threadSessions = new Map(current.get(threadId) ?? []);
        const count = threadSessions.get(sessionId) ?? 0;
        if (represented) {
          threadSessions.set(sessionId, count + 1);
        } else if (count <= 1) {
          threadSessions.delete(sessionId);
        } else {
          threadSessions.set(sessionId, count - 1);
        }
        if (threadSessions.size === 0) {
          next.delete(threadId);
        } else {
          next.set(threadId, threadSessions);
        }
        return next;
      });
    },
    [],
  );
  const representedComputerUseSessions = useMemo(() => {
    const next = new Map<string, ReadonlySet<string>>();
    for (const [threadId, sessionCounts] of computerUseSessionRepresentationCounts) {
      next.set(threadId, new Set(sessionCounts.keys()));
    }
    return next;
  }, [computerUseSessionRepresentationCounts]);
  const initialProjectTargetConsumed = useRef(false);
  const [contextSnapshotsByProject, setContextSnapshotsByProject] = useState<
    ReadonlyMap<ProjectId, ContextInspectorSnapshot>
  >(new Map());
  const dockOpener = useRef<InspectorOpener | undefined>(undefined);
  const pendingDockFocus = useRef<InspectorOpener | undefined>(undefined);
  const dockToggleHeldFocus = useRef(false);
  const previousActiveDraftKeyByMode = useRef(new Map<ThreadRoute, string>());
  const previousProjectLifecycle = useRef<
    | {
        readonly id: ProjectId;
        readonly lifecycle: ProjectSummary["lifecycle"];
      }
    | undefined
  >(undefined);
  const activeMode = controller.workspace?.activeMode ?? THREAD_ROUTE.text;
  useNewThreadShortcut(startNewThread, startNewCoordinator);
  // The window's context — composer targets, thread controllers, and the right
  // utility dock — resolves against the active pane's surface. Activating a
  // pane (opening into it, clicking into it, focusing it) re-targets them all
  // from this one read, so there is no second notion of "the current thread".
  const activePaneId = controller.workspace?.activePaneIds[activeMode];
  const selectedProjectTabId =
    controller.workspace === undefined || activePaneId === undefined
      ? undefined
      : activeProjectTabId(controller.workspace.layouts[activeMode], activePaneId);
  // Every thread the current mode's panes are showing, so the sidebar can mark
  // all of them rather than only the one holding focus.
  const openSidebarThreadIds = useMemo(
    () =>
      controller.workspace === undefined
        ? undefined
        : openThreadIds(controller.workspace.layouts[activeMode]),
    [activeMode, controller.workspace],
  );
  const activeFolderlessThreadId =
    controller.workspace === undefined ||
    activePaneId === undefined ||
    activeMode !== THREAD_ROUTE.text
      ? undefined
      : activeFolderlessThreadTabId(controller.workspace.layouts[THREAD_ROUTE.text], activePaneId);
  const activeCheckoutThreadId =
    controller.workspace === undefined ||
    activePaneId === undefined ||
    activeMode !== THREAD_ROUTE.checkout
      ? undefined
      : activeCheckoutThreadTabId(
          controller.workspace.layouts[THREAD_ROUTE.checkout],
          activePaneId,
        );
  const activeFolderThreadId =
    controller.workspace === undefined ||
    activePaneId === undefined ||
    activeMode !== THREAD_ROUTE.folder
      ? undefined
      : activeFolderThreadTabId(controller.workspace.layouts[THREAD_ROUTE.folder], activePaneId);
  // A search hit is a one-time jump. Once the reader leaves the hit's thread,
  // coming back opens it on its newest messages instead of jumping to the hit
  // again after they had already gone back to the newest ones.
  const previousActiveThreadIds = useRef({
    [THREAD_ROUTE.text]:
      activeFolderlessThreadId === undefined ? undefined : String(activeFolderlessThreadId),
    [THREAD_ROUTE.folder]:
      activeFolderThreadId === undefined ? undefined : String(activeFolderThreadId),
    [THREAD_ROUTE.checkout]:
      activeCheckoutThreadId === undefined ? undefined : String(activeCheckoutThreadId),
  });
  useEffect(() => {
    const previous = previousActiveThreadIds.current;
    const now = {
      [THREAD_ROUTE.text]:
        activeFolderlessThreadId === undefined ? undefined : String(activeFolderlessThreadId),
      [THREAD_ROUTE.folder]:
        activeFolderThreadId === undefined ? undefined : String(activeFolderThreadId),
      [THREAD_ROUTE.checkout]:
        activeCheckoutThreadId === undefined ? undefined : String(activeCheckoutThreadId),
    };
    previousActiveThreadIds.current = now;
    setRevealTurn((current) => {
      if (current === undefined) return current;
      const left = previous[current.mode];
      return left !== undefined && left === String(current.threadId) && left !== now[current.mode]
        ? undefined
        : current;
    });
  }, [activeFolderlessThreadId, activeCheckoutThreadId, activeFolderThreadId]);
  const activeDraftKey =
    controller.workspace === undefined || activePaneId === undefined
      ? undefined
      : activeDraftTabKey(controller.workspace.layouts[activeMode], activePaneId);
  // The welcome screen and a new task before its thread exists. Neither has
  // tools, a dock or a change count of its own.
  const activePaneSurface =
    controller.workspace === undefined || activePaneId === undefined
      ? undefined
      : findWorkspacePane(controller.workspace.layouts[activeMode], activePaneId)?.surface;
  const activePaneSurfaceKind = activePaneSurface?.kind;
  const startScreenActive =
    activePaneSurfaceKind === "welcome" || activePaneSurfaceKind === "draft-thread";
  // The active pane is the only source of truth for the dock's thread. A click
  // or focus inside another split changes this identity before its own dock
  // selection is read, so no utility can keep showing the previous thread.
  const dockThreadId =
    activeMode === THREAD_ROUTE.text
      ? activeFolderlessThreadId
      : activeMode === THREAD_ROUTE.folder
        ? activeFolderThreadId
        : activeCheckoutThreadId;
  // A selected pull request is the dock's Review subject wherever it was
  // chosen. Requiring the Pull requests page to be open as well meant a pull
  // request launched from the dock's own tab menu opened Review on the thread
  // instead, and setting that flag from the dock would have navigated the main
  // pane the reader was looking at. Closing the page clears the selection with
  // it, so the two stay in step.
  const projectPullRequestReviewOpen = selectedProjectPullRequest !== undefined;
  const dockThreadKey =
    dockThreadId === undefined ? undefined : threadUtilityDockKey(activeMode, String(dockThreadId));
  const emptyPanelAsked = panelAskedIn !== undefined && panelAskedIn === (dockThreadKey ?? "");
  // Preserve explicit intent on return, without sharing identical tab ids across threads.
  const dockTabActivations = useRef(new Map<string | undefined, TabActivationRegistry>());
  const dockTabActivation = useMemo(() => {
    const existing = dockTabActivations.current.get(dockThreadKey);
    if (existing !== undefined) return existing;
    const registry = createTabActivationRegistry();
    dockTabActivations.current.set(dockThreadKey, registry);
    return registry;
  }, [dockThreadKey]);
  // A saved comparison is a navigation request, not a remembered tool for a
  // thread. Leaving its scope must not restore that request on a later visit.
  useEffect(() => {
    setRequestedAgentReview((current) =>
      current?.threadKey === dockThreadKey ? current : undefined,
    );
  }, [dockThreadKey]);
  // A hand-off can take minutes, and the person is free to move threads while
  // it runs, so its completion reads the dock's thread as it is then rather
  // than as it was when the request was made.
  const dockThreadKeyRef = useRef(dockThreadKey);
  dockThreadKeyRef.current = dockThreadKey;
  const dockState =
    dockThreadKey === undefined
      ? fallbackDockState
      : threadUtilityDockState(dockStatesByThread, dockThreadKey);
  // A Browser offer that waited for a page to open reads these when it settles.
  const latestDockState = useRef(dockState);
  latestDockState.current = dockState;
  const latestOpenDockTab = useRef(openDockTab);
  latestOpenDockTab.current = openDockTab;
  const latestPlaceDockBrowser = useRef(placeDockBrowser);
  latestPlaceDockBrowser.current = placeDockBrowser;
  /**
   * Whether a thread's Browser, offered or asked for, opens in this side
   * panel. The panel is thread-scoped: a Browser session belongs in it only
   * when the announcing thread is the subject the panel already describes.
   */
  function placeDockBrowser(threadId: string): boolean {
    return (
      activeMode !== THREAD_ROUTE.text &&
      dockThreadId !== undefined &&
      String(dockThreadId) === threadId &&
      dockAvailable
    );
  }
  // Every tab the thread holds, in the dock and in the bottom panel, for the
  // dock to forget the names of closed Browser tabs; absent until a state exists.
  const storedDockTabs = useMemo(
    () =>
      dockThreadKey === undefined || !dockStatesByThread.has(dockThreadKey)
        ? undefined
        : [
            ...dockState.tabs,
            ...threadUtilityDockState(bottomPanelStatesByThread, dockThreadKey).tabs,
          ],
    [bottomPanelStatesByThread, dockState, dockStatesByThread, dockThreadKey],
  );
  // One drag pipeline for pane grips and sidebar rows. A sidebar row of
  // another Project of this mode lands as its own pane; the host resolves that
  // pane's Project and judges every call made from it.
  const sidebarDragRows = useRef(
    new Map<string, SidebarThreadDragRow & { readonly mode: ThreadRoute }>(),
  );
  // What a row dropped within the sidebar does loads with the first row drag,
  // during the press before it becomes a drag, so the first load does not
  // carry it.
  const sidebarRowDropRules = useRef<typeof import("./projects/sidebarRowDropRules")>(undefined);
  const threadGroupsRef = useRef<ThreadGroupsController | undefined>(undefined);
  const newThreadGroup = useRef<ReturnType<typeof useNewThreadGroup>>(undefined);
  // The Chat list's thread ids, read when a drag starts; filled in below once
  // the Chat controller exists.
  const folderlessThreadIdsForDrag = useRef<ReadonlySet<string>>(new Set());
  const workspaceDrag = useWorkspaceSurfaceDrag({
    ...(controller.workspace?.focusedPaneId === undefined
      ? {}
      : { focusedPaneId: controller.workspace.focusedPaneId }),
    resolveSidebarDrop: (point, source) => {
      const row = sidebarDragRows.current.get(source.dragKey);
      const rules = sidebarRowDropRules.current;
      if (row === undefined || rules === undefined) return null;
      return rules.sidebarRowDropDestination({ point, row, groups: threadGroupsRef.current });
    },
    onDrop: (source, destination) => {
      const row = sidebarDragRows.current.get(source.dragKey);
      sidebarDragRows.current.delete(source.dragKey);
      if (destination.kind === "sidebar") {
        const rules = sidebarRowDropRules.current;
        if (row === undefined || rules === undefined) return;
        // The same handlers as the row menu, so the host decides, a refusal
        // shows its sentence, and an accepted change offers Undo.
        rules.runSidebarRowDrop(
          destination.action,
          row,
          {
            ...threadRestRowActions(actions)[row.mode],
            onCoordinateThreads: checkoutThreadCoordinatorActions(actions).onCoordinateThreads,
          },
          threadGroupsRef.current,
          newThreadGroup.current,
        );
        return;
      }
      if (destination.kind === "composer") {
        if (row === undefined || row.threadId.trim().length === 0) {
          void deliverComposerThreadDrop({
            composerKey: destination.composerKey,
            threadId: "",
          });
          return;
        }
        void deliverComposerThreadDrop({
          composerKey: destination.composerKey,
          threadId: row.threadId,
        });
        return;
      }
      // Drops open through the row's own route. A pane can
      // only accept surfaces belonging to its layout.
      if (row !== undefined) {
        const { mode } = row;
        if (mode !== activeMode) {
          selectThread(mode, row.threadId);
          return;
        }
      }
      // Two to four selected tabs dragged together lay out side by side in
      // the pane they land on, at its centre or an edge alike.
      if (source.surfaces !== undefined && source.surfaces.length >= 2) {
        void controller.arrangeSideBySide(destination.targetPaneId, source.surfaces);
        return;
      }
      // A pane's open tab first hands the pane to another of its tabs, so it is
      // placed like any other tab: the host refuses to split a pane off the
      // surface it is showing. A refused hand-over leaves everything as it
      // was, and a placement refused after it gives the pane back to the tab.
      const openTab = source.openTab;
      const handedOver =
        openTab === undefined
          ? Promise.resolve(true)
          : controller.showAnotherContentTab(openTab.paneId, source.surface.id);
      void handedOver
        .then((ready) =>
          ready
            ? controller.dropSurface(
                source.surface,
                destination,
                row?.projectId === undefined ? undefined : decodeProjectId(row.projectId),
              )
            : false,
        )
        .then((placed) => {
          if (!placed && openTab !== undefined) {
            void controller.activateContentTab(openTab.paneId, source.surface.id);
          }
          // A tab leaves its pane's row once it is placed somewhere else; a
          // refused drop leaves it.
          const fromTab = source.fromTab;
          if (!placed || fromTab === undefined) return;
          if (
            String(fromTab.paneId) === String(destination.targetPaneId) &&
            destination.kind === "center"
          )
            return;
          controller.forgetMovedContentTab(fromTab.paneId, fromTab.tabId);
        });
    },
  });
  // Every sidebar row reads this through context, so it is rebuilt only when
  // the drag handle or the mode changes, not on every render of the shell.
  const sidebarThreadDrag = useMemo<SidebarThreadDragTargets>(
    () => ({
      beginThreadDrag: (event, row) => {
        if (sidebarRowDropRules.current === undefined) {
          void import("./projects/sidebarRowDropRules").then(
            (rules) => {
              sidebarRowDropRules.current = rules;
            },
            () => setWindowNotice(couldNotLoadNotice("dragging rows within the sidebar")),
          );
        }
        const dragKey = `thread:${row.rowId}`;
        // Resolve the route once. The focused pane can change before the drop.
        const mode =
          row.mode ?? sidebarRowMode(activeMode, row.threadId, folderlessThreadIdsForDrag.current);
        sidebarDragRows.current.set(dragKey, { ...row, mode });
        workspaceDrag.onPointerDown(event, {
          dragKey,
          surface: threadDragSurface(mode, row),
          title: row.title,
        });
      },
      onPointerMove: workspaceDrag.onPointerMove,
      onPointerUp: workspaceDrag.onPointerUp,
      onPointerCancel: workspaceDrag.onPointerCancel,
      consumeThreadClickSuppression: (rowId) =>
        workspaceDrag.consumeSuppressedClick(`thread:${rowId}`),
      draggingRow:
        workspaceDrag.active === null
          ? null
          : (sidebarDragRows.current.get(workspaceDrag.active.source.dragKey) ?? null),
      offerFiles: (threadId, files, rowMode) => {
        const mode =
          rowMode ?? sidebarRowMode(activeMode, threadId, folderlessThreadIdsForDrag.current);
        // The offer store loads with the first file drop: the same store the
        // thread composers take from.
        void import("./composer/threadFileOffers").then(
          ({ offerRowFiles }) =>
            offerRowFiles(mode, threadId, files, (sentence) =>
              sayAboutThread.current(threadId, couldNot("add every file", sentence)),
            ),
          () => setWindowNotice(couldNotLoadNotice("the dropped files")),
        );
      },
    }),
    [activeMode, workspaceDrag],
  );
  const sidebarThreadTabs = useMemo<SidebarThreadTabs>(
    () => ({ openAsPreview: controller.openThreadAsPreview, keep: controller.keepThreadTab }),
    [controller.openThreadAsPreview, controller.keepThreadTab],
  );
  useEffect(() => {
    if (activeDraftKey === undefined) return;
    const previous = previousActiveDraftKeyByMode.current.get(activeMode);
    previousActiveDraftKeyByMode.current.set(activeMode, activeDraftKey);
    if (previous === undefined || previous === activeDraftKey) return;
    setDraftError(undefined, activeMode);
    setDraftPendingMessage(undefined, activeMode);
  }, [activeDraftKey, activeMode, setDraftError, setDraftPendingMessage]);
  const launchedClients = useMemo(
    () =>
      createLaunchedShellClients({
        serverUrl: props.launch.serverUrl,
        windowCapability: props.projectWindowCapability,
        ...(props.onUnauthorized === undefined ? {} : { onUnauthorized: props.onUnauthorized }),
        agentProfileClient: props.agentProfileClient,
        agentRunClient: props.agentRunClient,
        agentRunSettingsClient: props.agentRunSettingsClient,
        nativeHarnessClient: props.nativeHarnessClient,
        appleToolchainClient: props.appleToolchainClient,
        automationClient: props.automationClient,
        browserAutomationClient: props.browserAutomationClient,
        canvasClient: props.canvasClient,
        folderlessThreadClient: props.folderlessThreadClient,
        checkoutThreadClient: props.checkoutThreadClient,
        computerUseClient: props.computerUseClient,
        contextClient: props.contextClient,
        extensionClient: props.extensionClient,
        hostClient: props.hostClient,
        navigatorAssistantClient: props.navigatorAssistantClient,
        planClient: props.planClient,
        shipClient: props.shipClient,
        todoClient: props.todoClient,
        todoListHostClient: props.todoListHostClient,
        savedNoteClient: props.savedNoteClient,
        folderThreadClient: props.folderThreadClient,
        ...(props.threadSearchClient === undefined
          ? {}
          : { threadSearchClient: props.threadSearchClient }),
        folderTurnClient: props.folderTurnClient,
      }),
    [
      props.agentProfileClient,
      props.agentRunClient,
      props.agentRunSettingsClient,
      props.nativeHarnessClient,
      props.appleToolchainClient,
      props.automationClient,
      props.browserAutomationClient,
      props.canvasClient,
      props.folderlessThreadClient,
      props.checkoutThreadClient,
      props.computerUseClient,
      props.contextClient,
      props.extensionClient,
      props.hostClient,
      props.launch.serverUrl,
      props.navigatorAssistantClient,
      props.onUnauthorized,
      props.planClient,
      props.projectWindowCapability,
      props.shipClient,
      props.threadSearchClient,
      props.todoClient,
      props.todoListHostClient,
      props.savedNoteClient,
      props.folderThreadClient,
      props.folderTurnClient,
    ],
  );
  useEffect(() => {
    if (globalThis.indexedDB === undefined) return;
    const lifetime = new AbortController();
    void import("./composer/composerStashStore")
      .then(({ connectComposerStashWindow }) =>
        connectComposerStashWindow(
          props.launch.windowId,
          launchedClients.hostControlClient,
          lifetime.signal,
        ),
      )
      .catch(() => undefined);
    return () => lifetime.abort();
  }, [props.launch.windowId, launchedClients.hostControlClient]);
  const {
    agentProfileClient,
    agentRunClient,
    appleToolchainClient,
    androidToolchainClient,
    browserAutomationClient,
    canvasClient,
    folderlessThreadClient,
    checkoutThreadClient,
    computerUseClient,
    contextClient,
    extensionClient,
    folderBrowseClient,
    githubCloneClient,
    githubTransport,
    hostClient,
    hostResourceClient,
    threadSearchClient,
    pendingRequestClient,
    projectTerminalClient,
    projectBrowserClient,
    imageGenerationClient,
    speechClient,
    linearTransport,
    machineChangeClient,
    navigatorAssistantClient,
    planClient,
    shipClient,
    usageClient,
    workMutationClient,
    workRequestClient,
    folderThreadClient,
    folderTurnClient,
    finishedReceiptClient,
    loadScriptedWorkflowClient,
    threadReadPositionClient,
  } = launchedClients;
  const machineChanges = useMachineChangeFeed(machineChangeClient);
  // Which bundled plugins (GitHub, the board) the person has switched on,
  // re-read when the host reports an extension change.
  const firstPartyPluginsEffective = useHostFirstPartyPluginsEffective(
    extensionClient,
    machineChanges.extensions,
  );
  const zenSwitchedOn = firstPartyPluginsEffective.get("zen") === true;
  const githubPluginEffective = firstPartyPluginsEffective.get("github-integration") === true;
  // Switching the Board plugin off hides the board layers and every opener;
  // the request flags keep their value so a board that was open closes with
  // the plugin and the thread data underneath is untouched.
  const threadBoardAvailable = isThreadBoardAvailable(
    THREAD_ROUTE.checkout,
    firstPartyPluginsEffective,
  );
  useEffect(() => {
    if (threadBoardAvailable) return;
    setThreadBoardOpen(false);
  }, [threadBoardAvailable]);
  // Checkout Projects on the person's servers live in their own catalog, not the
  // Project catalog the sidebar and the composer otherwise read.
  const serverCheckoutProjects = useServerCodeProjectsSource(
    launchedClients.serverProjectsClient,
    worktreePreview ? undefined : launchedClients.shieldServersClient,
  );
  // The auxiliary readers' revision context must not change identity on a
  // navigation or text notice, so it memoizes the four topics on its own.
  const threadActivityRevisions = useMemo(
    () => ({
      browserCaptures: machineChanges.browserCaptures,
      toolApprovals: machineChanges.toolApprovals,
      threadFollowUps: machineChanges.threadFollowUps,
      threadMessageQueue: machineChanges.threadMessageQueue,
    }),
    [
      machineChanges.browserCaptures,
      machineChanges.toolApprovals,
      machineChanges.threadFollowUps,
      machineChanges.threadMessageQueue,
    ],
  );
  // One Navigator reader for the whole window: the dock panel and Zen's
  // assistant are two fronts on it, so a turn sent from either is immediately
  // on screen in both.
  const navigatorAssistant = useNavigatorAssistant(navigatorAssistantClient, {
    enabled: controller.status === "ready",
    configuration: navigatorConfigurationKey(controller.settings?.navigatorAssistant),
  });
  // A window with no Navigator client has nothing to open; every other state,
  // the one with no model chosen included, is somewhere the person can act.
  const navigatorAvailable = navigatorAssistant.state.kind !== "unsupported";
  // The one Zen plugin switch. Every Zen entry point below reads `zen.enabled`
  // (derived from `zenSwitchedOn`) rather than the plugin map again.
  const zen = useZenController({
    enabled: zenSwitchedOn,
    ...(props.zenClient === undefined ? {} : { client: props.zenClient }),
    navigatorAssistantState: navigatorAssistant.state,
    serverUrl: props.launch.serverUrl,
    windowCapability: props.projectWindowCapability,
    windowId: props.launch.windowId,
  });
  useEffect(() => {
    if (!zen.active) return;
    void zen.refreshThreads();
  }, [zen.active, zen.refreshThreads]);
  const reader = readerPresentation(destination, threadBoardAvailable, navigatorAvailable, {
    settingsOpen: controller.settingsOpen,
    usageOpen,
    zenActive: zen.active,
    projectTabOpen: selectedProjectTabId !== undefined,
    githubAvailable: githubPluginEffective,
  });
  const codePullRequestsOpen = reader.page === "pull-requests";
  const inboxOpen = reader.page === "inbox";
  const todosOpen = reader.page === "todos";
  const reviewOpen = reader.page === "review";
  const projectsListOpen = reader.page === "projects";
  const githubIssuesOpen = reader.page === "github-issues";
  const linearIssuesOpen = reader.page === "linear-issues";
  const automationCenterOpen = reader.page === "automations";
  const agentsCenterVisible = reader.page === "agents";
  const archiveOpen = reader.page === "archive";
  const artifactLibraryOpen = reader.page === "artifact-library";
  const imageLibraryOpen = reader.page === "image-library";
  const threadBoardOpen = reader.page === "thread-board";
  // By default Navigator opens as a full-width primary thread in the main
  // workspace; it can also be added as a tab inside any thread's side dock.
  const navigatorWorkspaceOpen = reader.page === "navigator";
  const {
    pageOpen,
    readerOpen,
    pageKey,
    threadsCovered,
    composersCovered,
    activeSidebarDestination,
    homeActive,
    accountPageOpen,
    workspacePage,
    historyPage,
    noticeSurface,
  } = reader;
  const returnFocus = useWindowReturnFocus(pageOpen);
  // Settings is a page in the stage, which Zen and the Usage page cover, so
  // opening it leaves them and leaving it goes back to them.
  const openSettings = useCallback<typeof controller.openSettings>(
    (target) => {
      returnFocus.rememberSettingsReturn(
        controller.settingsOpen,
        zen.active ? "zen" : usageOpen ? "usage" : undefined,
      );
      // The desktop app's menu opens Settings over a menu left open here.
      closeOpenMenus();
      if (zen.active) zen.exitZen();
      setUsageOpen(false);
      // In the same render: a page behind a phone's open drawer takes no focus.
      setSidebarDrawerOpen(false);
      return controller.openSettings(target);
    },
    [
      controller.openSettings,
      controller.settingsOpen,
      returnFocus,
      usageOpen,
      zen.active,
      zen.exitZen,
    ],
  );
  const [threadSearchFocusRequest, setThreadSearchFocusRequest] = useState(0);
  useThreadSearchShortcut(() => {
    // Under Settings the sidebar lists its pages, and the field finds those.
    const threadsListed =
      !presentedSidebarCollapsed && (sidebarIsDrawer || !controller.settingsOpen);
    if (threadsListed && !zen.active && !usageOpen)
      setThreadSearchFocusRequest((request) => request + 1);
    else openThreadSearch();
  });
  // Zen entered from the sidebar beside Settings is another place to be.
  const { closeSettings } = controller;
  const latestCloseSettings = useRef(closeSettings);
  latestCloseSettings.current = closeSettings;
  useEffect(() => {
    if (zen.active) latestCloseSettings.current();
  }, [zen.active]);
  // The threads whose panes are on screen, for the sidebar's inline answers.
  // A page that covers the workspace keeps the panes behind it, so their
  // threads stay open in the sidebar while none of their cards can be seen.
  const shownSidebarThreadIds = useMemo(
    () => (threadsCovered ? NO_SHOWN_THREADS : (openSidebarThreadIds ?? NO_SHOWN_THREADS)),
    [openSidebarThreadIds, threadsCovered],
  );
  // A reply that lands behind a page is read when the page closes on it. A
  // page closes in the step that opens another thread, a moment before the
  // panes leave the one it covered, so that thread stays behind until they do.
  const behindPage = useRef(false);
  behindPage.current = threadsCovered || (behindPage.current && controller.panesChanging);
  const readsWait = behindPage.current;
  const [coveredReads] = useState(createCoveredReads);
  useLayoutEffect(
    () => coveredReads.show(openSidebarThreadIds ?? NO_SHOWN_THREADS, readsWait),
    [coveredReads, openSidebarThreadIds, readsWait],
  );
  // This window's reads go to the host that keeps them for its person, so a
  // thread read here stops reading Ready for review in their other windows and
  // on their phone. The stores below stay the cache and the whole answer for a
  // host that sends no read state.
  const threadReadSync = useMemo(
    () => createThreadReadSync({ send: (request) => threadReadPositionClient.send(request) }),
    [threadReadPositionClient],
  );
  // Zen's cards and Navigator are on screen while they cover the panes, so
  // they read through the store itself.
  const folderlessThreadReads = useMemo(
    () => createFolderlessThreadReadCursorStore(undefined, threadReadSync),
    [threadReadSync],
  );
  const folderlessThreadReadCursorStore = useMemo(
    () => coveredReads.over(folderlessThreadReads),
    [folderlessThreadReads, coveredReads],
  );
  const folderlessSearchEnabled = controller.settings?.textThreadsEnabled === true;
  const workSearchEnabled = controller.settings?.folderThreadsEnabled === true;
  const searchableModes = useMemo(
    () =>
      enabledModes({
        textThreadsEnabled: folderlessSearchEnabled,
        folderThreadsEnabled: workSearchEnabled,
      }),
    [folderlessSearchEnabled, workSearchEnabled],
  );
  const archivedFolderlessSearch = useArchivedFolderlessThreadSearch({
    client: folderlessThreadClient,
    query: searchQuery,
    enabled: searchOpen && folderlessSearchEnabled,
  });
  // Code and Work lists leave archived threads out too, so the overlay's
  // Archived group reads the host's archive pages for the mode it searches.
  const archivedCodeReader = useMemo(
    () => archiveReaderOf(checkoutThreadClient),
    [checkoutThreadClient],
  );
  const archivedWorkReader = useMemo(
    () => archiveReaderOf(folderThreadClient),
    [folderThreadClient],
  );
  const archiveReaders = useMemo<ArchiveReaders | undefined>(() => {
    const textArchive =
      folderlessThreadClient === undefined ? undefined : archiveReaderOf(folderlessThreadClient);
    if (
      textArchive === undefined &&
      archivedCodeReader === undefined &&
      archivedWorkReader === undefined
    )
      return undefined;
    return {
      ...(textArchive === undefined ? {} : { folderlessThreadClient: textArchive }),
      ...(archivedCodeReader === undefined ? {} : { checkoutThreadClient: archivedCodeReader }),
      ...(archivedWorkReader === undefined ? {} : { folderArchiveClient: archivedWorkReader }),
    };
  }, [archivedCodeReader, archivedWorkReader, folderlessThreadClient]);
  const archivedCodeSearch = useArchivedModeThreads(archivedCodeReader, searchOpen);
  const archivedWorkSearch = useArchivedModeThreads(
    archivedWorkReader,
    searchOpen && workSearchEnabled,
  );
  const searchAcrossModes = useCallback(
    (query: string, signal: AbortSignal) =>
      searchThreadsInScope(threadSearchClient, { query, modes: searchableModes, signal }),
    [searchableModes, threadSearchClient],
  );
  const transcriptSearch = useTranscriptSearch({
    search: searchAcrossModes,
    query: searchQuery,
    enabled: searchOpen,
  });
  const searchSidebarThreads = useCallback(
    (request: Parameters<typeof searchThreadsInScope>[1]) =>
      searchThreadsInScope(threadSearchClient, request),
    [threadSearchClient],
  );
  const folderSettings = useFolderSettings(folderThreadClient, machineChanges.folderSettings);
  const folderlessThreadController = useFolderlessThreadController({
    client: folderlessThreadClient,
    navigationOnly:
      controller.workspace?.activeMode !== THREAD_ROUTE.text &&
      controller.settings?.firstRunOnboarding !== "pending" &&
      !controller.settingsOpen &&
      !searchOpen &&
      !createOpen,
    navigationRefreshMs: 0,
    changeRevision: machineChanges.navigation[THREAD_ROUTE.text],
    readCursorStore: folderlessThreadReadCursorStore,
    readSync: threadReadSync,
    serverUrl: props.launch.serverUrl,
    windowCapability: props.projectWindowCapability,
  });
  // The sidebar's shared list reads Chat rows only once the Chat list is
  // ready, so a drag decides a row's kind from the same set its click does.
  folderlessThreadIdsForDrag.current = useMemo(
    () =>
      new Set(
        folderlessThreadController.status === "ready"
          ? folderlessThreadController.navigation.map((thread) => String(thread.threadId))
          : [],
      ),
    [folderlessThreadController.navigation, folderlessThreadController.status],
  );
  const createCodeOperationId = useCallback(
    () => globalThis.crypto.randomUUID() as CodeOperationId,
    [],
  );
  // Export is offered only where a client resolves — the same test the chat
  // thread-actions menu applies — so a window without a server capability
  // shows no Export item rather than one that could not carry it out.
  // The row menu closes before this operation finishes. Keep its progress or
  // result available until the user dismisses it or a later operation replaces it.
  const [windowNotice, setWindowNotice] = useState<WindowNotice>();
  // The desktop's own failures stay here until dismissed; the slot above is replaced by the next notice.
  const [hostNotices, setHostNotices] = useState<ReadonlyArray<HostNotice>>([]);
  const threadNotices = useThreadNoticeStore();
  // What did not happen to a thread is said by that thread's composer when the
  // conversation is on screen, and in the window's stack when it is not: a pane
  // on the thread's review or browser has no composer to say it.
  const sayAboutThread = useRef<(threadId: string, notice: WindowNotice) => void>(() => undefined);
  sayAboutThread.current = (threadId, notice) => {
    const layout = controller.workspace?.layouts[activeMode];
    const shown =
      !threadsCovered && layout !== undefined && openConversationIds(layout).includes(threadId);
    if (!shown) setWindowNotice(notice);
    else
      threadNotices.say(threadId, {
        tone: notice.tone === "danger" ? "danger" : "warning",
        title: notice.title,
        text: notice.detail,
      });
  };
  const hostConnection = useHostConnectionReports();
  const [noticeStack, setNoticeStack] = useState<HTMLElement | null>(null);
  const openComputersAction = {
    label: "Open Computers & devices",
    onSelect: () => void openSettings({ section: "remote-access" }),
  };
  // The running coordinator whose limits a person is changing, from its row
  // menu or its pane's header menu.
  const [coordinatorBoundsThreadId, setCoordinatorBoundsThreadId] = useState<ThreadId>();
  // The thread whose Projects & folders dialog is open.
  const [coordinatorPlacesThreadId, setCoordinatorPlacesThreadId] = useState<ThreadId>();
  const [threadDirectionRequest, setThreadDirectionRequest] = useState<ThreadDirectionRequest>();
  const [preparationTarget, setPreparationTarget] = useState<PreparationTarget>();
  const [worktreeLaunches, setWorktreeLaunches] = useState<ReadonlyMap<ThreadId, WorktreeLaunch>>(
    () => new Map(),
  );
  const worktreeLaunchContext = useMemo(
    () => ({
      launches: worktreeLaunches,
      client: projectTerminalClient,
      onDetails: setPreparationTarget,
      detailsThreadId: preparationTarget?.thread.threadId,
    }),
    [preparationTarget?.thread.threadId, projectTerminalClient, worktreeLaunches],
  );
  const [projectActionRun, setProjectActionRun] = useState<{
    readonly target: ProjectActionTarget;
    readonly open: boolean;
  }>();
  const [quitHintVisible, setQuitHintVisible] = useState(false);
  // The palette opens on what is waiting for the person. It reads the host's
  // list each time it opens, and only where the host lists it at all.
  const pendingRequests = usePendingRequests(pendingRequestClient);
  const openCommandThread = (thread: CommandThread): void => {
    // Zen covers the workspace, so showing a thread from its desk leaves it,
    // as Navigator showing one does.
    if (zen.active) zen.exitZen();
    // Picking a waiting thread means "show me this thread", the same as a
    // sidebar row: a Board or Inbox that was open would otherwise keep the
    // pane and hide the thread the person just chose.
    closeWorkspaceReaders();
    // The entry keeps its thread's own Project so a cross-Project open
    // dispatches the Project switch, exactly like the sidebar's open
    // handlers, instead of a plain open-tab the server-authoritative
    // workspace policy rejects.
    const threadProjectId =
      thread.projectId === undefined ? undefined : decodeProjectId(thread.projectId);
    void controller.openThread(thread.mode, {
      id: decodeThreadId(thread.threadId),
      title: thread.title,
      projectId: threadProjectId,
    });
  };
  const answerNeedsYouApproval = (
    request: ApprovalPendingRequest,
    decision: ApprovalDecision,
  ): void => {
    void answerPendingApproval({ request, decision, workRequestClient, checkoutThreadClient }).then(
      (outcome) =>
        setWindowNotice(
          outcome.status === "refused"
            ? couldNot(
                decision === "approved" ? "approve the request" : "deny the request",
                outcome.message,
              )
            : {
                title: decision === "approved" ? "Approved" : "Denied",
                detail: request.threadTitle,
                tone: "success",
              },
        ),
    );
  };
  // A decision's option is the thread's next turn, sent the way the Needs you
  // card sends it; the palette adds no route of its own.
  const answerNeedsYouDecision = (request: DecisionPendingRequest, option: string): void => {
    void answerPendingRequest(
      {
        folderlessThreadClient,
        checkoutThreadClient,
        pendingRequestClient,
        workRequestClient,
        folderTurnClient,
      },
      request,
      { kind: "choice", label: option },
    ).then((outcome) => {
      setWindowNotice(
        outcome.status === "refused"
          ? couldNot("send the answer", outcome.message)
          : {
              title: "Answer sent",
              detail: `Sent “${option}” to ${request.threadTitle}`,
              tone: "success",
            },
      );
      pendingRequests.refresh();
    });
  };
  // Needs you rows and a step's thread reach a workflow run through this one
  // access. It holds no state of its own, so a ref keeps it from changing when
  // the shell re-renders.
  const openWorkflowRunRef = useRef<(target: WorkflowRunTarget) => void>(() => undefined);
  const workflowRunsAccess = useMemo(
    () =>
      createLazyWorkflowRunsAccess(loadScriptedWorkflowClient, (target) =>
        openWorkflowRunRef.current(target),
      ),
    [loadScriptedWorkflowClient],
  );
  const needsYouHandlersRef = useRef({
    onOpenThread: openCommandThread,
    onAnswerApproval: answerNeedsYouApproval,
    onAnswerDecision: answerNeedsYouDecision,
    onOpenSubagentRequest: openSubagentRequest,
  });
  needsYouHandlersRef.current = {
    onOpenThread: openCommandThread,
    onAnswerApproval: answerNeedsYouApproval,
    onAnswerDecision: answerNeedsYouDecision,
    onOpenSubagentRequest: openSubagentRequest,
  };
  openWorkflowRunRef.current = openWorkflowRun;
  const needsYouSource = useMemo(
    () =>
      pendingRequestClient === undefined
        ? undefined
        : {
            requests: pendingRequests.requests,
            refresh: pendingRequests.refresh,
            onOpenThread: (target: Parameters<typeof openCommandThread>[0]) =>
              needsYouHandlersRef.current.onOpenThread(target),
            onAnswerApproval: (
              request: Parameters<typeof answerNeedsYouApproval>[0],
              decision: Parameters<typeof answerNeedsYouApproval>[1],
            ) => needsYouHandlersRef.current.onAnswerApproval(request, decision),
            onAnswerDecision: (
              request: Parameters<typeof answerNeedsYouDecision>[0],
              option: Parameters<typeof answerNeedsYouDecision>[1],
            ) => needsYouHandlersRef.current.onAnswerDecision(request, option),
            onOpenSubagentRequest: (request: Parameters<typeof openSubagentRequest>[0]) =>
              needsYouHandlersRef.current.onOpenSubagentRequest(request),
            workflowQuestions: pendingRequests.workflowQuestions,
            workflowRuns: workflowRunsAccess,
            onNotice: setWindowNotice,
          },
    [
      pendingRequestClient,
      pendingRequests.refresh,
      pendingRequests.requests,
      pendingRequests.workflowQuestions,
      workflowRunsAccess,
    ],
  );
  const [updateReadyNotice, dismissUpdateReadyNotice] = useAppUpdateReadyNotice(
    props.hostBridge?.subscribeAppUpdateState,
  );
  const viewUpdate = () => {
    dismissUpdateReadyNotice();
    void openSettings({ section: "general", setting: "app-updates" });
  };
  const threadExportClient = useMemo(
    () =>
      resolveThreadExportClient({
        serverUrl: props.launch.serverUrl,
        windowCapability: props.projectWindowCapability,
      }),
    [props.launch.serverUrl, props.projectWindowCapability],
  );
  // The host-wide Running services read. A base URL the client refuses (a
  // plain-HTTP remote host) leaves the card unoffered rather than broken.
  const runningServicesClient = useMemo(() => {
    try {
      return createLocalServerClient({
        baseUrl: props.launch.serverUrl,
        fetch: globalThis.fetch,
        windowCapability: props.projectWindowCapability,
      });
    } catch {
      return undefined;
    }
  }, [props.launch.serverUrl, props.projectWindowCapability]);
  const threadHandOffClient = useMemo(
    () =>
      resolveThreadHandOffClient({
        serverUrl: props.launch.serverUrl,
        windowCapability: props.projectWindowCapability,
      }),
    [props.launch.serverUrl, props.projectWindowCapability],
  );
  const folderThreadReadCursorStore = useMemo(
    () => coveredReads.over(createFolderThreadReadCursorStore(undefined, threadReadSync)),
    [coveredReads, threadReadSync],
  );
  const folderThreadNavigation = useFolderThreadNavigation(folderThreadClient, {
    navigationRefreshMs: 0,
    changeRevision: machineChanges.navigation[THREAD_ROUTE.folder],
    readCursorStore: folderThreadReadCursorStore,
    readSync: threadReadSync,
    // Its reads wait behind a page with every other transcript's.
    watchedThreadId:
      activeMode === THREAD_ROUTE.folder && activeFolderThreadId !== undefined
        ? String(activeFolderThreadId)
        : undefined,
  });
  const githubClient = useMemo(() => {
    const synced = withGithubIssuesReadSync(
      githubTransport,
      (available) => {
        setGithubIssuesReadAvailable(available);
        if (!available) setGithubIssuesOpen(false);
      },
      setGithubIssueAuthority,
    );
    return {
      ...synced,
      executeAuthenticationCommand: async (
        command: Parameters<typeof synced.executeAuthenticationCommand>[0],
      ) => {
        const snapshot = await synced.executeAuthenticationCommand(command);
        setGithubPullRequestCapability(pullRequestCardCapability(snapshot));
        setGithubRepositoryCatalogueCapability(repositoryCatalogueCardCapability(snapshot));
        return snapshot;
      },
    };
  }, [githubTransport]);
  const linearClient = useMemo(
    () =>
      withLinearIssuesReadSync(
        linearTransport,
        (available) => {
          linearAvailabilityGenerationRef.current += 1;
          setLinearIssuesRead(available);
          if (!available) setLinearIssuesOpen(false);
        },
        (snapshot) => {
          setLinearAccounts(snapshot.accounts);
        },
      ),
    [linearTransport],
  );
  const loadAssignedGithubWork = useCallback(
    () => githubClient.readCatalogue({ kind: "assigned-work" }),
    [githubClient],
  );
  const readyLinearAccountList = useMemo(
    () => readyLinearAccounts(linearAccounts),
    [linearAccounts],
  );
  const loadAssignedLinearIssues = useCallback(() => {
    if (readyLinearAccountList.length > 0) {
      return loadAssignedLinearIssuesAcrossAccounts(
        readyLinearAccountList.map((entry) => ({
          accountRef: entry.accountRef,
          workspaceLabel: linearAccountDisplayLabel(entry),
          ...(entry.isLegacy === true ? { isLegacy: true } : {}),
        })),
        (input, accountRef) => linearClient.listIssues(input, accountRef),
      );
    }
    return fetchAssignedLinearIssues((input) => linearClient.listIssues(input));
  }, [linearClient, readyLinearAccountList]);
  // Home reads the board when this identity changes. An inline callback
  // changes on every App render, and a streaming turn renders often, so the
  // board would be re-queried for reasons that have nothing to do with it.
  const loadCodeBoard = useCallback(
    (query: CodeBoardQuery) => checkoutThreadClient.queryBoard(query),
    [checkoutThreadClient],
  );
  const loadWorkBoard = useCallback(
    (query: WorkBoardQuery) => folderThreadClient.queryBoard(query),
    [folderThreadClient],
  );
  const loadOpenLinearIssues = useCallback(async () => {
    if (readyLinearAccountList.length > 1) {
      const settled = await Promise.allSettled(
        readyLinearAccountList.map(async (entry) => {
          const page = await linearClient.listIssues(
            { filter: { assigneeId: "unassigned" }, pageSize: 20 },
            entry.accountRef,
          );
          const workspaceLabel = linearAccountDisplayLabel(entry);
          return page.rows.map((row) => ({
            ...row,
            accountRef: entry.accountRef,
            workspaceLabel,
            ...(entry.isLegacy === true ? { isLegacyAccount: true } : {}),
          }));
        }),
      );
      return {
        rows: settled.flatMap((result) => (result.status === "fulfilled" ? result.value : [])),
      };
    }
    const singleAccount = readyLinearAccountList[0];
    const singleAccountRef = singleAccount?.accountRef;
    const page =
      singleAccountRef === undefined
        ? await linearClient.listIssues({ filter: { assigneeId: "unassigned" }, pageSize: 20 })
        : await linearClient.listIssues(
            { filter: { assigneeId: "unassigned" }, pageSize: 20 },
            singleAccountRef,
          );
    return {
      rows:
        singleAccountRef === undefined
          ? page.rows
          : page.rows.map((row) => ({
              ...row,
              accountRef: singleAccountRef,
              ...(singleAccount?.isLegacy === true ? { isLegacyAccount: true } : {}),
            })),
    };
  }, [linearClient, readyLinearAccountList]);
  useEffect(() => {
    if (!githubPluginEffective) {
      setGithubIssuesReadAvailable(false);
      setGithubIssueAuthority(undefined);
      // Switched back on, GitHub is not known again until it answers.
      setGithubPullRequestCapability(undefined);
      setGithubRepositoryCatalogueCapability(undefined);
      setGithubIssuesOpen(false);
      return;
    }
    let cancelled = false;
    void githubClient
      .authenticationSnapshot()
      .then((snapshot) => {
        if (cancelled) return;
        setGithubPullRequestCapability(pullRequestCardCapability(snapshot));
        setGithubRepositoryCatalogueCapability(repositoryCatalogueCardCapability(snapshot));
      })
      .catch(() => {
        if (!cancelled) {
          setGithubIssuesReadAvailable(false);
          setGithubPullRequestCapability({ readable: false });
          setGithubRepositoryCatalogueCapability({ readable: false });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [githubPluginEffective, githubClient]);
  const linearPluginEffective = firstPartyPluginsEffective.get("linear-integration") === true;
  const probeLinearAuthentication = shouldProbeLinearAuthentication(
    linearPluginEffective,
    activeMode,
  );
  useEffect(() => {
    if (!probeLinearAuthentication) {
      setLinearIssuesRead(false);
      setLinearAccounts([]);
      setLinearIssuesOpen(false);
      return;
    }
    const generation = linearAvailabilityGenerationRef.current + 1;
    linearAvailabilityGenerationRef.current = generation;
    let cancelled = false;
    const readAccounts = linearTransport.accountsSnapshot;
    const probeFallback = () => {
      void linearTransport.authenticationSnapshot().then(
        (snapshot) => {
          if (cancelled || generation !== linearAvailabilityGenerationRef.current) return;
          const available = linearIssuesReadAvailable(snapshot);
          setLinearAccounts([]);
          setLinearIssuesRead(available);
          if (!available) setLinearIssuesOpen(false);
        },
        () => {
          if (cancelled || generation !== linearAvailabilityGenerationRef.current) return;
          setLinearAccounts([]);
          setLinearIssuesRead(false);
          setLinearIssuesOpen(false);
        },
      );
    };
    if (typeof readAccounts === "function") {
      void readAccounts.call(linearTransport).then(
        (snapshot) => {
          if (cancelled || generation !== linearAvailabilityGenerationRef.current) return;
          setLinearAccounts(snapshot.accounts);
          const available = linearAccountsReadAvailable(snapshot.accounts);
          setLinearIssuesRead(available);
          if (!available) setLinearIssuesOpen(false);
        },
        () => {
          if (!cancelled && generation === linearAvailabilityGenerationRef.current) {
            probeFallback();
          }
        },
      );
    } else {
      probeFallback();
    }
    return () => {
      cancelled = true;
    };
  }, [probeLinearAuthentication, linearTransport]);
  const observedHosts = useHostObservation(hostClient);
  const federation = useHostFederationLifecycle(props.hostBridge);
  const hostFederationLifecycle = federation?.lifecycle;
  const hostFederationTransports = federation?.transports;
  const [federationRevision, setFederationRevision] = useState(0);
  useEffect(() => {
    if (hostFederationLifecycle === undefined) return;
    return hostFederationLifecycle.subscribe(() =>
      setFederationRevision((revision) => revision + 1),
    );
  }, [hostFederationLifecycle]);
  // The federation lifecycle registry is All-Hosts complete — an unhealthy or
  // never-fetched host stays listed — so it wins over the host client's own
  // observation whenever it has anything to say.
  const lifecycleHostIdentities = useMemo(
    () => hostFederationLifecycle?.toHostIdentities() ?? [],
    [hostFederationLifecycle, federationRevision],
  );
  const hosts = lifecycleHostIdentities.length > 0 ? lifecycleHostIdentities : observedHosts;
  // Copy that names the host's computer reads the platform the window's own
  // host reports. The federation registry's entries are the client's records of
  // hosts and carry no platform, so this reads the host's answer directly.
  const localHostIdentity = observedHosts.find(
    (host) => String(host.hostId) === String(LOCAL_HOST_ID),
  );
  const hostPlatform = localHostIdentity?.platform;
  const hostNetworkName = localHostIdentity?.networkName;
  const environmentNames = useMemo(
    () => new Map(hosts.map((host) => [String(host.hostId), host.displayName] as const)),
    [hosts],
  );
  const federatedHostStates = useMemo(
    () => hostFederationLifecycle?.toFederatedHostStates() ?? [],
    [hostFederationLifecycle, federationRevision],
  );
  // The start screen's Computers card reads this list; a paired computer joining,
  // leaving or changing state re-reads it, so the card does not wait for an
  // unrelated input to move. The lifecycle changes in place; the revision says when.
  const computerSnapshots = useMemo(
    () => hostFederationLifecycle?.list() ?? NO_COMPUTER_SNAPSHOTS,
    [hostFederationLifecycle, federationRevision],
  );
  const [environmentSelection, setEnvironmentSelection] =
    useState<EnvironmentSelection>(ALL_ENVIRONMENTS);
  const [lastSelectedHealthyHostId, setLastSelectedHealthyHostId] = useState<HostId | undefined>(
    () => readLastSelectedHealthyHostId(),
  );
  const [createHostId, setCreateHostId] = useState<HostId>(() => defaultCreateHostId());
  const manualCreateHost = useRef<HostId | undefined>(undefined);
  const placedCreateHost = useRef<HostId | undefined>(undefined);
  // Whether the destination is only the one a host filter named, not the
  // person's pick: clearing the filter must not keep an offline computer the
  // person never chose.
  const createHostFromFilter = useRef(false);
  // The Add Project dialog's GitHub tab rides the same host-scoped GitHub
  // clients the composer's "Add Project from GitHub repository" uses. Disabled
  // GitHub contributes no tab, exactly as it contributes no composer row.
  const projectCreateGithub = useMemo(() => {
    if (!githubPluginEffective) return undefined;
    const hostName =
      hosts.find((host) => String(host.hostId) === String(createHostId))?.displayName ??
      localHostDisplayName();
    return { client: githubClient, cloneClient: githubCloneClient, hostName };
  }, [createHostId, githubCloneClient, githubClient, githubPluginEffective, hosts]);
  // Drop removed hosts from the environments filter before create preselect runs,
  // otherwise a lone removed remote leaves createHostId pointing at nothing.
  useEffect(() => {
    const knownHostIds = hosts.map((host) => String(host.hostId));
    setEnvironmentSelection((current) => pruneEnvironmentSelection(current, knownHostIds));
  }, [hosts]);
  // A single selected environment fixes create's destination to that host;
  // otherwise create keeps the All Hosts preselect (last healthy → first
  // healthy). The selector still accepts multi-host input either way.
  const createHostViewScope = useMemo<CreateHostViewScope>(() => {
    if (environmentSelection.kind === "some" && environmentSelection.hostIds.size === 1) {
      const onlyHostId = [...environmentSelection.hostIds][0];
      if (onlyHostId !== undefined) {
        return { kind: "host-filter", hostId: decodeHostId(onlyHostId) };
      }
    }
    return { kind: "all-hosts" };
  }, [environmentSelection]);
  // A desktop window narrowed to one paired computer reads that computer's
  // Running services over its paired session, and offers its servers live
  // here through the desktop's forwarder. Any other window reads its own host.
  const remoteServerLiveOpener = useRemoteServerLiveOpener(props.hostBridge);
  const runningServicesRemoteHost = useMemo(() => {
    if (remoteServerLiveOpener === undefined || createHostViewScope.kind !== "host-filter") {
      return undefined;
    }
    const hostId = String(createHostViewScope.hostId);
    if (hostId === String(LOCAL_HOST_ID)) return undefined;
    const slot = hostFederationTransports?.get(hostId);
    if (
      slot === undefined ||
      slot.kind !== "remote" ||
      slot.bridge === undefined ||
      slot.origin === undefined ||
      slot.state.kind !== "ready"
    ) {
      // The filter still names that computer: its card says it cannot read
      // it rather than showing this computer's servers under its name.
      return {
        status: "disconnected" as const,
        hostName: slot?.displayName ?? environmentNames.get(hostId) ?? "That computer",
      };
    }
    return {
      status: "ready" as const,
      hostId,
      hostName: slot.displayName,
      origin: slot.origin,
      bridge: slot.bridge,
    };
    // The transport slot changes in place; the revision says when to look again.
  }, [
    remoteServerLiveOpener,
    createHostViewScope,
    hostFederationTransports,
    hostFederationLifecycle,
    federationRevision,
    environmentNames,
  ]);
  const remoteRunningServicesClient = useMemo(
    () =>
      runningServicesRemoteHost === undefined
        ? undefined
        : runningServicesRemoteHost.status === "disconnected"
          ? disconnectedRunningServicesClient(runningServicesRemoteHost.hostName)
          : createLocalServerClient({
              // The remote session owns the destination; the base URL only shapes
              // the path, and no window capability leaves this computer.
              baseUrl: "http://127.0.0.1",
              fetch: createRemoteProductFetch({ bridge: runningServicesRemoteHost.bridge }),
              windowCapability: "",
            }),
    [runningServicesRemoteHost],
  );
  const requestPairedComputer = props.hostBridge?.requestPairedComputer;
  const pairedComputerFetch = useMemo(
    () =>
      requestPairedComputer === undefined
        ? undefined
        : createPairedComputerFetch({ requestPairedComputer }),
    [requestPairedComputer],
  );
  // Opens one server another computer lists, in Octant's own window or the
  // default browser: the start screen's Running services row, or a row of a
  // thread on that computer. The host grants it again each time, and this
  // device's key proves who asked.
  const openPairedComputerServer = useMemo(() => {
    const opener = remoteServerLiveOpener;
    const registry = federation?.registry;
    const deviceKeyStore = federation?.deviceKeyStore;
    if (opener === undefined || registry === undefined || deviceKeyStore === undefined) {
      return undefined;
    }
    return async (
      host: {
        readonly hostId: string;
        readonly hostName: string;
        readonly origin: string;
        readonly bridge: RemoteSessionBridge;
      },
      source: RemoteServerGrantSource,
      mode: RemoteServerTarget,
    ): Promise<RemoteOpenOutcome> => {
      const credential = (await registry.get(host.hostId))?.credential;
      const connection = host.bridge.connection();
      if (credential === undefined || connection === undefined) {
        return {
          kind: "refused",
          message: `Can't reach ${host.hostName}. Check that it's on and on the same network.`,
        };
      }
      const deviceKey = createPairingDeviceKeyAdapter(deviceKeyStore, credential.keyId);
      return opener.openLive(
        {
          hostId: host.hostId,
          hostName: host.hostName,
          origin: host.origin,
          credentialKeyId: credential.keyId,
          issueSession: () => connection.issueServerProxySession(),
          sign: (payload) => deviceKey.sign(payload),
          // A computer paired through Other computers is reached through the
          // desktop; the grant request would otherwise meet this window's
          // loopback-only page policy.
          ...(pairedComputerFetch === undefined || !isRemotePairingOrigin(host.origin)
            ? {}
            : { fetch: pairedComputerFetch }),
        },
        source,
        mode,
      );
    };
  }, [remoteServerLiveOpener, federation, pairedComputerFetch]);
  const forwardRunningServicePort = useMemo(() => {
    const host = runningServicesRemoteHost;
    const openForward = remoteServerLiveOpener?.openForward;
    const registry = federation?.registry;
    const deviceKeyStore = federation?.deviceKeyStore;
    if (host === undefined || host.status !== "ready" || openForward === undefined)
      return undefined;
    if (registry === undefined || deviceKeyStore === undefined) return undefined;
    return async (service: RunningService): Promise<RemoteForwardOutcome> => {
      const credential = (await registry.get(host.hostId))?.credential;
      const connection = host.bridge.connection();
      if (credential === undefined || connection === undefined) {
        return {
          kind: "refused",
          message: `Can't reach ${host.hostName}. Check that it's on and on the same network.`,
        };
      }
      const deviceKey = createPairingDeviceKeyAdapter(deviceKeyStore, credential.keyId);
      return openForward(
        {
          hostId: host.hostId,
          hostName: host.hostName,
          origin: host.origin,
          credentialKeyId: credential.keyId,
          issueSession: () => connection.issueServerProxySession(),
          sign: (payload) => deviceKey.sign(payload),
          ...(pairedComputerFetch === undefined || !isRemotePairingOrigin(host.origin)
            ? {}
            : { fetch: pairedComputerFetch }),
        },
        Number(service.port),
      );
    };
  }, [runningServicesRemoteHost, remoteServerLiveOpener, federation, pairedComputerFetch]);
  const openRunningServiceLive = useMemo(() => {
    const host = runningServicesRemoteHost;
    if (host === undefined || host.status !== "ready" || openPairedComputerServer === undefined) {
      return undefined;
    }
    return (service: RunningService, mode: RemoteOpenMode) =>
      openPairedComputerServer(
        host,
        { surface: "running-services", listenerId: service.listenerId },
        mode,
      );
  }, [runningServicesRemoteHost, openPairedComputerServer]);
  const openRelayedServerProjectPreview = useMemo(() => {
    const host = runningServicesRemoteHost;
    const opener = remoteServerLiveOpener;
    const registry = federation?.registry;
    const deviceKeyStore = federation?.deviceKeyStore;
    if (host === undefined || host.status !== "ready" || opener === undefined) return undefined;
    if (registry === undefined || deviceKeyStore === undefined) return undefined;
    return async (view: {
      readonly projectId: string;
      readonly remotePort: number;
      readonly grantId?: string | undefined;
    }): Promise<RemoteOpenOutcome> => {
      if (view.grantId === undefined) {
        return { kind: "refused", message: "That preview has no relay grant." };
      }
      const credential = (await registry.get(host.hostId))?.credential;
      const connection = host.bridge.connection();
      if (credential === undefined || connection === undefined) {
        return {
          kind: "refused",
          message: `Can't reach ${host.hostName}. Check that it's on and on the same network.`,
        };
      }
      const deviceKey = createPairingDeviceKeyAdapter(deviceKeyStore, credential.keyId);
      return opener.openServerProjectPreview(
        {
          hostId: host.hostId,
          hostName: host.hostName,
          origin: host.origin,
          credentialKeyId: credential.keyId,
          issueSession: () => connection.issueServerProxySession(),
          sign: (payload) => deviceKey.sign(payload),
          ...(pairedComputerFetch === undefined || !isRemotePairingOrigin(host.origin)
            ? {}
            : { fetch: pairedComputerFetch }),
        },
        {
          projectId: view.projectId,
          remotePort: view.remotePort,
          grantId: view.grantId,
        },
        "octant-browser",
      );
    };
  }, [runningServicesRemoteHost, remoteServerLiveOpener, federation, pairedComputerFetch]);
  useEffect(() => {
    if (hosts.length === 0) return;
    // Read from the current selection rather than a dependency, so choosing a
    // host does not itself rerun this preselection.
    const filtered = createHostViewScope.kind === "host-filter";
    // A reconnect can update the host list while the person is typing.
    // Never redirect a placed draft to the last healthy computer.
    if (
      placedCreateHost.current !== undefined &&
      (!filtered || manualCreateHost.current === placedCreateHost.current)
    )
      return;
    placedCreateHost.current = undefined;
    const keptFromFilter = createHostFromFilter.current && !filtered;
    createHostFromFilter.current = filtered;
    setCreateHostId((selectedHostId) => {
      const picked = keptFromFilter ? undefined : selectedHostId;
      const result = preselectCreateHost({
        hosts,
        viewScope: createHostViewScope,
        ...(picked === undefined ? {} : { selectedHostId: picked }),
        ...(lastSelectedHealthyHostId === undefined ? {} : { lastSelectedHealthyHostId }),
      });
      if (result.kind === "selected") return result.host.hostId;
      // Host-filter views still name the filtered host so the selector can show
      // it disabled; create submit refuses until that host is routable.
      return createHostViewScope.kind === "host-filter"
        ? createHostViewScope.hostId
        : selectedHostId;
    });
  }, [createHostViewScope, hosts, lastSelectedHealthyHostId]);
  function handleSelectCreateHost(hostId: HostId) {
    placedCreateHost.current = undefined;
    manualCreateHost.current = undefined;
    setPairedProject((previous) =>
      previous?.fromDraft && previous.hostId !== hostId ? undefined : previous,
    );
    createHostFromFilter.current = false;
    setCreateHostId(hostId);
    const host = hosts.find((candidate) => candidate.hostId === hostId);
    if (host === undefined) return;
    const remembered = rememberHealthyCreateHost(host);
    if (remembered !== undefined) setLastSelectedHealthyHostId(remembered);
  }
  function chooseDraftComputer(hostId: HostId) {
    // Switching the draft's target computer supersedes any older in-flight
    // keep/handoff so it cannot redirect back to the previous computer.
    advanceDraftTransition(THREAD_ROUTE.checkout);
    handleSelectCreateHost(hostId);
    manualCreateHost.current = hostId;
    if (pairedProject?.fromDraft) placedCreateHost.current = hostId;
  }
  // When the Code picker names a paired computer whose session is ready, the
  // start screen is that computer's own: its Projects, models and threads over
  // its session. A computer that has not been ready keeps the local draft,
  // whose create refuses it with a reason. Once the surface has opened it stays
  // mounted while the same session reconnects, so the open thread and an unsent
  // prompt survive; the surface itself holds mutations until it is ready again.
  const pairedComputerCodeSlot =
    String(createHostId) === String(LOCAL_HOST_ID)
      ? undefined
      : hostFederationTransports?.get(createHostId);
  const pairedComputerSlotBridge =
    pairedComputerCodeSlot?.kind === "remote" ? pairedComputerCodeSlot.bridge : undefined;
  const pairedComputerSlotReady =
    pairedComputerCodeSlot?.kind === "remote" && pairedComputerCodeSlot.state.kind === "ready";
  const [pairedComputerOpenedHostId, setPairedComputerOpenedHostId] = useState<string>();
  useEffect(() => {
    if (pairedComputerSlotReady && pairedComputerSlotBridge !== undefined) {
      setPairedComputerOpenedHostId(String(createHostId));
    }
  }, [createHostId, pairedComputerSlotBridge, pairedComputerSlotReady]);
  const pairedComputerCodeBridge =
    pairedComputerSlotBridge !== undefined &&
    (pairedComputerSlotReady || pairedComputerOpenedHostId === String(createHostId))
      ? pairedComputerSlotBridge
      : undefined;
  // Every paired computer's checkout threads and asks, listed in this window and
  // each opened on its own computer through that computer's start screen.
  // When each refresh of the paired computers starts; active work asks each
  // computer then, on its own, and the shell does not render for it.
  const pairedRefreshTicks = useMemo(createRefreshTicks, []);
  const {
    items: pairedComputerReads,
    failures: pairedFailures,
    retry: retryPaired,
  } = usePairedComputerReads({
    transports: hostFederationTransports,
    cache: federation?.cache,
    onRefreshStarted: pairedRefreshTicks.tick,
  });
  const pairedComputerThreads = useMemo(
    () => pairedComputerReads.filter(isPairedComputerThread),
    [pairedComputerReads],
  );
  const pairedComputerAsks = useMemo(
    () => pairedComputerReads.filter(isPairedComputerAsk),
    [pairedComputerReads],
  );
  // The start screen and sidebar keep their inputs' identity between renders,
  // so they get one opener that always calls the latest one.
  const openPairedComputerThreadRef = useRef(openPairedComputerThread);
  openPairedComputerThreadRef.current = openPairedComputerThread;
  const openPairedComputerThreadLatest = useCallback(
    (hostId: string, threadId: string) => openPairedComputerThreadRef.current(hostId, threadId),
    [],
  );
  const unavailableRequests = useMemo(
    () => new Set(pairedFailures.map((failure) => failure.hostId)),
    [pairedFailures],
  );
  const otherComputerAsks = useMemo(
    () =>
      pairedComputerAsks.map((item) => ({
        hostId: String(item.ref.hostId),
        computer: item.hostDisplayName,
        request: item.payload.request,
        readOnly: item.readOnly,
        unavailable: item.readOnly && unavailableRequests.has(item.ref.hostId),
      })),
    [pairedComputerAsks, unavailableRequests],
  );
  const pairedWaitsWithoutDetails = useMemo(
    () =>
      pairedComputerThreads.flatMap((item) =>
        !item.readOnly &&
        item.payload.state === "needs-you" &&
        unavailableRequests.has(item.ref.hostId)
          ? [
              {
                hostId: item.ref.hostId,
                threadId: item.payload.threadId,
                computer: item.hostDisplayName,
                title: item.title,
                ...(item.payload.awaitingKind ? { awaitingKind: item.payload.awaitingKind } : {}),
              },
            ]
          : [],
      ),
    [pairedComputerThreads, unavailableRequests],
  );
  const [pairedThreadToOpen, setPairedThreadToOpen] = useState<
    { readonly hostId: string; readonly threadId: ThreadId; readonly request: number } | undefined
  >(undefined);
  const [pairedProject, setPairedProject] = useState<
    ({ readonly hostId: HostId } & PairedProjectRequest) | undefined
  >(undefined);
  const [openBootstrap, setOpenBootstrap] = useState<OpenRepositoryBootstrap | undefined>(
    undefined,
  );
  const [pairedActiveThreadId, setPairedActiveThreadId] = useState<ThreadId>();
  const pairedThreadToOpenHere =
    pairedThreadToOpen !== undefined && pairedThreadToOpen.hostId === String(createHostId)
      ? pairedThreadToOpen
      : undefined;
  // A thread's servers on that computer open through a grant for that thread's
  // listing, in Octant's own window or the default browser.
  const pairedComputerOrigin =
    pairedComputerCodeSlot?.kind === "remote" ? pairedComputerCodeSlot.origin : undefined;
  const pairedComputerName =
    pairedComputerCodeSlot?.kind === "remote" ? pairedComputerCodeSlot.displayName : undefined;
  const pairedComputerServerOpener =
    openPairedComputerServer === undefined ||
    pairedComputerCodeBridge === undefined ||
    pairedComputerOrigin === undefined ||
    pairedComputerName === undefined
      ? undefined
      : (source: RemoteServerGrantSource, mode: RemoteServerTarget) =>
          openPairedComputerServer(
            {
              hostId: String(createHostId),
              hostName: pairedComputerName,
              origin: pairedComputerOrigin,
              bridge: pairedComputerCodeBridge,
            },
            source,
            mode,
          );
  const pairedComputerPortForwards = useMemo(() => {
    const opener = remoteServerLiveOpener;
    const registry = federation?.registry;
    const deviceKeyStore = federation?.deviceKeyStore;
    if (
      opener === undefined ||
      opener.openForward === undefined ||
      opener.listForwards === undefined ||
      opener.closeForward === undefined ||
      registry === undefined ||
      deviceKeyStore === undefined ||
      pairedComputerCodeBridge === undefined ||
      pairedComputerOrigin === undefined ||
      pairedComputerName === undefined
    ) {
      return undefined;
    }
    const hostId = String(createHostId);
    const hostName = pairedComputerName;
    const origin = pairedComputerOrigin;
    const bridge = pairedComputerCodeBridge;
    const resolveHost = async () => {
      const credential = (await registry.get(hostId))?.credential;
      const connection = bridge.connection();
      if (credential === undefined || connection === undefined) return undefined;
      const deviceKey = createPairingDeviceKeyAdapter(deviceKeyStore, credential.keyId);
      return {
        hostId,
        hostName,
        origin,
        credentialKeyId: credential.keyId,
        issueSession: () => connection.issueServerProxySession(),
        sign: (payload: string) => deviceKey.sign(payload),
        ...(pairedComputerFetch === undefined || !isRemotePairingOrigin(origin)
          ? {}
          : { fetch: pairedComputerFetch }),
      };
    };
    const unreachable = {
      kind: "refused" as const,
      message: `Can't reach ${hostName}. Check that it's on and on the same network.`,
    };
    const openForward = opener.openForward;
    const listForwards = opener.listForwards;
    const closeForward = opener.closeForward;
    return {
      open: async (target: number | RemoteServerGrantSource) => {
        const host = await resolveHost();
        return host === undefined ? unreachable : openForward(host, target);
      },
      list: async () => {
        const host = await resolveHost();
        return host === undefined ? unreachable : listForwards(host);
      },
      close: async (forwardId: string) => {
        const host = await resolveHost();
        return host === undefined ? unreachable : closeForward(host, forwardId);
      },
    };
  }, [
    remoteServerLiveOpener,
    federation,
    pairedComputerCodeBridge,
    pairedComputerOrigin,
    createHostId,
    pairedComputerName,
    pairedComputerFetch,
  ]);
  const pairedComputersBridge = pairedComputersOf(props.hostBridge);
  const draftComputers: CheckoutDraftComputers | undefined =
    pairedComputersBridge === undefined || federation === undefined
      ? undefined
      : {
          pairing: pairedComputersBridge,
          select(hostId, projectId) {
            const slot = federation.transports.get(hostId);
            if (
              slot?.kind !== "remote" ||
              slot.state.kind !== "ready" ||
              !slot.bridge?.connection() ||
              !federation.lifecycle.mutationDecision(hostId, THREAD_REMOTE_ACTION.createCheckout)
                .allowed ||
              !federation.lifecycle
                .toHostIdentities()
                .some(
                  (host) =>
                    host.hostId === hostId && host.capabilities.includes(THREAD_ROUTE.checkout),
                )
            ) {
              setWindowNotice(
                couldNot(
                  "start the thread on that computer",
                  "It is no longer available for this thread. Reconnect it and try again.",
                  openComputersAction,
                ),
              );
              return;
            }
            chooseDraftComputer(hostId);
            placedCreateHost.current = hostId;
            setPairedThreadToOpen(undefined);
            setPairedProject((previous) => ({
              hostId,
              ...(projectId === undefined ? {} : { projectId }),
              sequence: (previous?.sequence ?? 0) + 1,
              fromDraft: true,
            }));
          },
        };
  const renderPairedComputerCodeStart =
    pairedComputerCodeBridge === undefined
      ? undefined
      : () => (
          <DockModuleBoundary>
            <Suspense
              fallback={
                <NewThreadLoading
                  className="draft-thread"
                  label="Opening computer"
                  mode={THREAD_ROUTE.checkout}
                />
              }
            >
              <PairedComputerCheckoutSurface
                key={JSON.stringify([createHostId, pairedProject?.sequence])}
                bridge={pairedComputerCodeBridge}
                onActiveThreadChange={setPairedActiveThreadId}
                updatePreview={props.hostBridge?.updateRemoteServerPreview}
                hosts={hosts}
                selectedHostId={createHostId}
                onSelectHost={chooseDraftComputer}
                viewScope={createHostViewScope}
                {...(pairedComputerOrigin === undefined ? {} : { origin: pairedComputerOrigin })}
                {...(pairedComputersBridge === undefined
                  ? {}
                  : { pairedComputers: pairedComputersBridge })}
                {...(pairedThreadToOpenHere === undefined
                  ? {}
                  : {
                      initialThreadId: pairedThreadToOpenHere.threadId,
                      initialThreadRequest: pairedThreadToOpenHere.request,
                    })}
                {...(pairedComputerServerOpener === undefined
                  ? {}
                  : { openServer: pairedComputerServerOpener })}
                {...(pairedComputerPortForwards === undefined
                  ? {}
                  : { portForwards: pairedComputerPortForwards })}
                {...(pairedProject !== undefined &&
                String(pairedProject.hostId) === String(createHostId)
                  ? { selectProjectRequest: pairedProject }
                  : {})}
              />
            </Suspense>
          </DockModuleBoundary>
        );
  function refuseUnlessCreatableDestination(input: {
    readonly action: string;
    readonly requiredCapability?: string;
    readonly projectHostId?: HostId;
    readonly onlyThisHost?: boolean;
    readonly onRefuse: (reason: string) => void;
  }): HostId | undefined {
    const decision = assertCreateDestinationFromHosts({
      hosts,
      createHostId,
      action: input.action,
      ...(input.onlyThisHost === undefined ? {} : { onlyThisHost: input.onlyThisHost }),
      ...(input.projectHostId === undefined ? {} : { projectHostId: input.projectHostId }),
      ...(input.requiredCapability === undefined
        ? {}
        : { requiredCapability: input.requiredCapability }),
      ...(hostFederationLifecycle === undefined
        ? {}
        : {
            mutationDecision: (hostId, action) =>
              hostFederationLifecycle.mutationDecision(hostId, action),
          }),
    });
    if (decision.kind === "refused") {
      input.onRefuse(decision.reason);
      return undefined;
    }
    return decision.hostId;
  }
  // Read cursors are the window's, not a thread's: the sidebar's unread marks
  // have to agree no matter which thread's controller cleared them.
  const codeReads = useMemo(
    () => createCheckoutThreadReadCursorStore(undefined, threadReadSync),
    [threadReadSync],
  );
  const checkoutThreadReadCursorStore = useMemo(
    () => coveredReads.over(codeReads),
    [codeReads, coveredReads],
  );
  const checkoutThreadControllers = useMemo(() => createCheckoutThreadControllers(), []);
  // The window's own Code reader: the thread list, settings, and the commands
  // that create a thread. It deliberately binds to no thread, so no thread's
  // transcript or stream depends on which tab happens to be in front.
  const checkoutThreadController = useCheckoutThreadController({
    client: checkoutThreadClient,
    navigationRefreshMs: 0,
    changeRevision: machineChanges.navigation[THREAD_ROUTE.checkout],
    followUpRevision: machineChanges.threadFollowUps,
    readCursorStore: checkoutThreadReadCursorStore,
    readSync: threadReadSync,
  });
  const listedCheckoutThreads = useMemo(
    () =>
      checkoutThreadController.navigation.filter((thread) => thread.projectConversation !== true),
    [checkoutThreadController.navigation],
  );
  const listedFolderThreads = useMemo(
    () => folderThreadNavigation.navigation.filter((thread) => thread.projectConversation !== true),
    [folderThreadNavigation.navigation],
  );
  const navigationThreads = useMemo(
    () => [
      ...checkoutThreadController.navigation.map((thread) => ({
        mode: THREAD_ROUTE.checkout,
        threadId: String(thread.threadId),
        title: thread.title,
        projectId: String(thread.projectId),
      })),
      ...folderlessThreadController.navigation.map((thread) => ({
        mode: THREAD_ROUTE.text,
        threadId: thread.threadId,
        title: thread.title,
        ...(thread.projectId === undefined ? {} : { projectId: thread.projectId }),
      })),
      ...folderThreadNavigation.navigation.map((thread) => ({
        mode: THREAD_ROUTE.folder,
        threadId: thread.threadId,
        title: thread.title,
        ...(thread.projectId === undefined ? {} : { projectId: thread.projectId }),
      })),
    ],
    [
      folderlessThreadController.navigation,
      checkoutThreadController.navigation,
      folderThreadNavigation.navigation,
    ],
  );
  // Bringing a checkout thread's tab in front is the user opening it: the thread's
  // view — or its error state — fills the workspace, so its unread dot is
  // spent here. A thread already open in a background tab re-runs no
  // controller activation when it is refocused, so without this the dot a
  // background turn raised survived the user opening the thread. Tied to the
  // user's navigation, never a timer; a thread that turns unread while it is
  // already in front keeps its dot until they leave and come back.
  const markCheckoutThreadRead = checkoutThreadController.markThreadRead;
  useEffect(() => {
    if (activeCheckoutThreadId === undefined || readsWait) return;
    markCheckoutThreadRead(activeCheckoutThreadId);
  }, [activeCheckoutThreadId, markCheckoutThreadRead, readsWait]);
  // The same for a Work and a Chat thread: one marked unread while a page
  // covered it was still open behind the page, so nothing loaded again to read
  // it. Their marks change with every list read, so the newest is held here.
  const markOthersRead = useRef({
    folder: folderThreadNavigation.markThreadRead,
    folderless: folderlessThreadController.markThreadRead,
  });
  markOthersRead.current = {
    folder: folderThreadNavigation.markThreadRead,
    folderless: folderlessThreadController.markThreadRead,
  };
  useEffect(() => {
    if (activeFolderThreadId === undefined || readsWait) return;
    markOthersRead.current.folder(String(activeFolderThreadId));
  }, [activeFolderThreadId, readsWait]);
  useEffect(() => {
    if (activeFolderlessThreadId === undefined || readsWait) return;
    markOthersRead.current.folderless(activeFolderlessThreadId);
  }, [activeFolderlessThreadId, readsWait]);
  const openCheckoutThreadIds = useMemo(
    () =>
      controller.workspace === undefined
        ? []
        : openLocalCheckoutThreadIds(controller.workspace.layouts[THREAD_ROUTE.checkout]),
    [controller.workspace],
  );
  // Navigation leaves archived threads out, so a tab restored on one has no row
  // to name it until its own thread is read.
  const readUnlistedThreadWithCheckout = checkoutThreadController.readUnlistedThread;
  const checkoutListedThreads = checkoutThreadController.bootstrap?.threads;
  useEffect(() => {
    if (checkoutListedThreads === undefined) return;
    for (const threadId of openCheckoutThreadIds) void readUnlistedThreadWithCheckout(threadId);
  }, [checkoutListedThreads, openCheckoutThreadIds, readUnlistedThreadWithCheckout]);
  const activeCheckoutThreadFacts = useCheckoutThreadShellFacts(
    checkoutThreadControllers,
    activeCheckoutThreadId,
  );
  const checkoutProviderRequestsByThreadId = useOpenCheckoutThreadProviderRequests(
    checkoutThreadControllers,
    openCheckoutThreadIds,
  );
  const activeCheckoutThreadView = activeCheckoutThreadFacts?.activeView;
  const activeCheckoutThreadDisplayReady = activeCheckoutThreadFacts?.displayReady === true;
  const openThreadId =
    activeMode === THREAD_ROUTE.checkout
      ? activeCheckoutThreadId === undefined
        ? undefined
        : String(activeCheckoutThreadId)
      : activeMode === THREAD_ROUTE.folder
        ? activeFolderThreadId === undefined
          ? undefined
          : String(activeFolderThreadId)
        : activeFolderlessThreadId === undefined
          ? undefined
          : String(activeFolderlessThreadId);
  // Next, previous and numbered shortcuts follow the drawn row's own route.
  useThreadSequenceShortcuts({
    currentThread:
      openThreadId === undefined ? undefined : { mode: activeMode, threadId: openThreadId },
    open: (target) => {
      const thread = drawnThreadToOpen(
        {
          [THREAD_ROUTE.text]: folderlessThreadController.navigation,
          [THREAD_ROUTE.folder]: folderThreadNavigation.navigation,
          [THREAD_ROUTE.checkout]: checkoutThreadController.navigation,
        },
        target,
      );
      if (thread !== undefined) openCommandThread(thread);
    },
  });

  // Reply detail: the default and each thread's own level live in this host's
  // shell settings, so every window and paired device draws a thread alike.
  const replyDetailSettings = controller.settings;
  const replyDetailSource = useMemo<ReplyDetailSource>(
    () => ({
      reading: {
        defaultLevel: replyDetailSettings?.replyDetail ?? "low",
        threads: replyDetailSettings?.threadReplyDetail ?? [],
      },
      ...(replyDetailSettings === undefined
        ? {}
        : {
            setThreadLevel: (thread: ReplyDetailThread, level: ReplyDetailLevel | undefined) =>
              void updateShellSettings({
                threadReplyDetail: withThreadReplyDetail(
                  replyDetailSettings.threadReplyDetail,
                  thread,
                  level,
                ),
              }),
          }),
    }),
    [replyDetailSettings, updateShellSettings],
  );
  // Only a thread on screen: Settings, Usage, Zen, and the pages that cover
  // the workspace leave its active thread ids behind them.
  const replyDetailThread = replyDetailThreadInFront({
    activeMode,
    folderlessThreadId:
      activeFolderlessThreadId === undefined ? undefined : String(activeFolderlessThreadId),
    folderThreadId: activeFolderThreadId === undefined ? undefined : String(activeFolderThreadId),
    checkoutThreadId:
      activeCheckoutThreadId === undefined ? undefined : String(activeCheckoutThreadId),
    covered: threadsCovered,
  });
  // The Apple projects the host lists at the root of the checkout thread in view.
  // The window's own Code reader binds to no thread, so the root comes from
  // that thread's own controller. Nothing is inferred from the Project name: a
  // checkout with no Xcode project simply offers no workbench entry point.
  const appleProjects = useAppleProjects({
    covered: replyDetailThread?.mode !== THREAD_ROUTE.checkout,
    ...(!activeCheckoutThreadDisplayReady || activeCheckoutThreadView === undefined
      ? {}
      : {
          threadId: activeCheckoutThreadView.thread.id,
          checkoutId: activeCheckoutThreadView.checkout.id,
          checkoutAvailability: activeCheckoutThreadView.checkout.availability,
        }),
    serverUrl: props.launch.serverUrl,
    windowCapability: props.projectWindowCapability,
  });
  const setCurrentThreadReplyDetail = (level: ReplyDetailLevel | undefined): void => {
    if (replyDetailThread === undefined) return;
    replyDetailSource.setThreadLevel?.(replyDetailThread, level);
  };
  // The composer pickers' chords reach a composer on screen, never one a
  // covering page hides, unless that composer itself holds focus.
  useEffect(() => noteWorkspaceCovered(composersCovered), [composersCovered]);
  useReplyDetailShortcut(() => {
    const setThreadLevel = replyDetailSource.setThreadLevel;
    if (replyDetailThread === undefined || setThreadLevel === undefined) return false;
    const next = nextReplyDetailLevel(
      effectiveReplyDetail(replyDetailSource.reading, replyDetailThread),
    );
    setThreadLevel(replyDetailThread, next);
    threadNotices.say(replyDetailThread.threadId, {
      tone: "neutral",
      passing: true,
      text: `Reply detail: ${REPLY_DETAIL_LABELS[next]}. This thread: ${REPLY_DETAIL_DESCRIPTIONS[next]}`,
    });
    return true;
  });
  // Work and Code navigation changes include subagent requests. Host
  // services publish approvals on the tool-approvals topic. Debounce Chat
  // navigation to avoid reading requests for every token. The sidebar's
  // Needs-you rows list from this same read instead of reading on their own.
  const pendingRequestSettingsKey = useMemo(
    () => (controller.settings === undefined ? "" : enabledModes(controller.settings).join(",")),
    [controller.settings],
  );
  // Read again once the host has taken the change, not on the layout shown
  // while it decides: a read sent before it still lists the last Project's.
  const { committedWorkspace } = controller;
  const pendingRequestWorkspaceKey = useMemo(
    () => pendingRequestWorkspaceScopeKey(committedWorkspace),
    [committedWorkspace],
  );
  const settledTextRevision = useDebouncedValue(machineChanges.navigation[THREAD_ROUTE.text], 350);
  const decisionRevision =
    settledTextRevision +
    machineChanges.navigation[THREAD_ROUTE.folder] +
    machineChanges.navigation[THREAD_ROUTE.checkout] +
    machineChanges.toolApprovals;
  // The threads on the Zen desk are in the window's reach while the desk is in
  // front. Closing it is drawn before the host has taken it, so a read sent
  // then can still list them: the list is read once more when it has.
  const deskThreadsKey = zen.active ? [...zenPinnedThreadIds(zen.space)].sort().join("\0") : "";
  const decisionRead = usePendingRequestRead(
    pendingRequestClient,
    {
      feedRevision: decisionRevision,
      settings: pendingRequestSettingsKey,
      workspace: pendingRequestWorkspaceKey,
      desk: `${zen.takenByHost}\0${deskThreadsKey}`,
    },
    "window",
  );
  const answeredRead = useAnsweredRead(decisionRead);
  const currentThreadKey =
    openThreadId === undefined
      ? undefined
      : inboxThreadKey({ mode: activeMode, threadId: openThreadId });
  const {
    attentionSignals,
    attentionNotifications,
    waitingCount,
    pairedWaiting,
    unlistedWaiting,
    nextWaiting,
    snoozeClockNow,
  } = useWindowThreadAttention({
    folderlessThreads: folderlessThreadController.navigation,
    folderThreads: folderThreadNavigation.navigation,
    checkoutThreads: checkoutThreadController.navigation,
    checkoutProviderRequestsByThreadId,
    pending: answeredRead.read,
    paired: otherComputerAsks,
    pairedWaitsWithoutDetails,
    currentPaired:
      pairedActiveThreadId !== undefined &&
      pairedComputerCodeBridge !== undefined &&
      activeMode === THREAD_ROUTE.checkout &&
      startScreenActive
        ? {
            hostId: String(createHostId),
            threadId: pairedActiveThreadId,
            covered: threadsCovered,
          }
        : undefined,
    // The open thread answers for itself only while the person can see it.
    // Behind a page it notifies, counts and waits its turn like every other.
    visible: readsWait ? undefined : replyDetailThread,
    currentThreadKey,
    hostBridge: props.hostBridge,
    loadedSources: [
      ...(folderlessThreadController.status === "ready" ? ([THREAD_ROUTE.text] as const) : []),
      ...(folderThreadNavigation.status === "ready" ? ([THREAD_ROUTE.folder] as const) : []),
      ...(checkoutThreadController.status === "ready" ? ([THREAD_ROUTE.checkout] as const) : []),
    ],
  });
  // True when it moved to another thread: with nothing waiting, or only the
  // open thread, a send that goes on to the next thread stays where it is.
  const jumpToNextWaiting = (): boolean => {
    if (nextWaiting === undefined) return false;
    if ("hostId" in nextWaiting) {
      openPairedComputerThread(nextWaiting.hostId, nextWaiting.threadId);
      return true;
    }
    openCommandThread({
      threadId: nextWaiting.threadId,
      title: nextWaiting.title,
      mode: nextWaiting.source,
      ...(nextWaiting.projectId === undefined ? {} : { projectId: nextWaiting.projectId }),
    });
    return true;
  };
  useJumpToWaitingShortcut(() => void jumpToNextWaiting());
  // A send that finishes by itself never takes the person out of Settings.
  const latestJumpToNextWaiting = useRef(jumpToNextWaiting);
  latestJumpToNextWaiting.current = () => !controller.settingsOpen && jumpToNextWaiting();
  useEffect(() => registerNextWaitingOpener(() => latestJumpToNextWaiting.current()), []);
  // Navigator and the Agents page file a waiting thread as the Inbox does.
  const activeWorkInbox = useMemo<ActiveWorkWaiting>(
    () => ({
      waiting: unlistedWaiting,
      ...(answeredRead.read.status === "ready" ? { requests: answeredRead.read.requests } : {}),
    }),
    [answeredRead.read, unlistedWaiting],
  );
  const windowPendingRequestRead = useMemo(() => currentPendingRead(answeredRead), [answeredRead]);
  const threadGroups = useThreadGroups({
    enabled: (presentedShellSettings ?? controller.settings)?.threadFoldersEnabled === true,
    baseUrl: props.launch.serverUrl,
    windowCapability: props.projectWindowCapability,
    fetchPort: globalThis.fetch,
    refreshToken: machineChanges.toolApprovals,
  });
  const makeThreadGroup = useNewThreadGroup({
    groups: threadGroups,
    turnOn: () => controller.updateSettings({ threadFoldersEnabled: true }),
  });
  useLayoutEffect(() => {
    threadGroupsRef.current = threadGroups;
    newThreadGroup.current = makeThreadGroup;
  }, [makeThreadGroup, threadGroups]);
  const subagentWaitRead = windowPendingRequestRead.read;
  // A Review request pressed before this window's thread list held the parent
  // waits here for one re-read: it opens once the parent is listed, and says so
  // when the re-read still does not list it.
  const [awaitedSubagentOpen, setAwaitedSubagentOpen] = useState<{
    readonly request: ChildPendingRequest;
    readonly refreshed: boolean;
  }>();
  useEffect(() => {
    if (awaitedSubagentOpen === undefined) return;
    if (subagentParentListed(awaitedSubagentOpen.request)) {
      setAwaitedSubagentOpen(undefined);
      openSubagentRequest(awaitedSubagentOpen.request);
    } else if (awaitedSubagentOpen.refreshed) {
      setAwaitedSubagentOpen(undefined);
      setWindowNotice(
        couldNot(
          "open the thread",
          `Octant could not open ${awaitedSubagentOpen.request.threadTitle}: this window no longer lists that thread.`,
        ),
      );
    }
    // The helpers read the lists named here; nothing else decides when to look again.
  }, [awaitedSubagentOpen, folderThreadNavigation.navigation, checkoutThreadController.navigation]);
  const inboxAssignedWork = useInboxAssignedWork({
    loadGithub: loadAssignedGithubWork,
    loadLinear: loadAssignedLinearIssues,
    githubAvailable: githubIssuesReadAvailable,
    linearAvailable: linearIssuesRead,
  });
  const activeProjectId =
    selectedProjectTabId ??
    (activeMode === THREAD_ROUTE.checkout
      ? (activeCheckoutThreadView?.thread.projectId ??
        checkoutThreadController.bootstrap?.threads.find(
          (thread) => thread.id === activeCheckoutThreadId,
        )?.projectId)
      : undefined) ??
    // Preserve Project context when a utility tab (browser/files/side-chat) is
    // active: the active pane's Project stays bound even without a Project tab,
    // and in a window showing several Projects it is that pane's own, so the
    // dock, skills and plugins follow the pane the person is working in.
    (controller.workspace === undefined
      ? undefined
      : activePaneContext(controller.workspace, activeMode).projectId) ??
    undefined;
  // Skills and plugin MCP servers this host reports as installed and
  // effective. They become the Skills and Plugins groups of the `/` composer
  // affordance; an unreachable extension service simply contributes nothing.
  // Skills are offered only where they apply: a Project-root skill in its own
  // Project, a thread's own skill in that thread.
  const commandAudienceThreadId =
    activeMode === THREAD_ROUTE.text
      ? activeFolderlessThreadId
      : activeMode === THREAD_ROUTE.folder
        ? activeFolderThreadId
        : activeCheckoutThreadId;
  const commandExtensions = useCommandExtensions(extensionClient, {
    refreshMs: 0,
    changeRevision: machineChanges.extensions,
    audience: {
      mode: activeMode,
      projectId: activeProjectId === undefined ? null : String(activeProjectId),
      threadId: commandAudienceThreadId === undefined ? null : String(commandAudienceThreadId),
    },
  });
  const contextSubject = useMemo(() => {
    if (activeMode === THREAD_ROUTE.text && activeFolderlessThreadId !== undefined) {
      return decodeContextSubjectRef({
        aggregateType: "thread.text",
        aggregateId: String(activeFolderlessThreadId),
      });
    }
    if (activeMode === THREAD_ROUTE.folder && activeFolderThreadId !== undefined) {
      return decodeContextSubjectRef({
        aggregateType: "thread.folder",
        aggregateId: String(activeFolderThreadId),
      });
    }
    if (
      activeMode === THREAD_ROUTE.checkout &&
      activeCheckoutThreadId !== undefined &&
      activeCheckoutThreadDisplayReady
    ) {
      return decodeContextSubjectRef({
        aggregateType: "thread.checkout",
        aggregateId: String(activeCheckoutThreadId),
      });
    }
    return undefined;
  }, [
    activeFolderlessThreadId,
    activeCheckoutThreadDisplayReady,
    activeCheckoutThreadId,
    activeMode,
    activeFolderThreadId,
  ]);
  const { contextController, sessionCompaction, threadStatsSummary, receiptClient } =
    useThreadMeters({
      contextClient,
      usageClient,
      subject: contextSubject,
      covered: composersCovered,
      navigationRevision: machineChanges.navigation[activeMode],
      codeSequence: activeCheckoutThreadView?.lastSequence,
    });
  const projectController = useProjectController({
    activeMode: controller.workspace?.activeMode ?? THREAD_ROUTE.text,
    changeRevision: machineChanges.projects,
    ...(activeProjectId === undefined ? {} : { activeProjectId }),
    ...(props.projectClient === undefined ? {} : { client: props.projectClient }),
    serverUrl: props.launch.serverUrl,
    windowCapability: props.projectWindowCapability,
  });
  const railPins = useRailPins({
    settings: controller.settings,
    allProjects: projectController.allProjects,
    projectStatus: projectController.status,
    save: (sidebarPinnedProjects) => controller.updateSettings({ sidebarPinnedProjects }),
  });
  // ReaderPagesContainer unmounts whenever a thread takes the workspace. Keep
  // exactly one lazy Issues reader here, only for the current window authority.
  const issueProject = projectController.allProjects.find(
    (project) => project.id === activeProjectId,
  );
  const issueRemote =
    issueProject?.type === THREAD_ROUTE.checkout ? issueProject.connectedRepository : undefined;
  const issueScope = JSON.stringify([activeProjectId, issueRemote, githubIssueAuthority]);
  const [visitedIssues, setVisitedIssues] = useState<{
    readonly client: typeof githubClient;
    readonly scope: string;
  }>();
  const canKeepIssues =
    githubPluginEffective &&
    githubIssuesReadAvailable &&
    activeMode === THREAD_ROUTE.checkout &&
    githubIssueAuthority !== undefined;
  const keepIssues =
    canKeepIssues && visitedIssues?.client === githubClient && visitedIssues.scope === issueScope;
  useEffect(() => {
    if (keepIssues) return;
    setVisitedIssues(
      githubIssuesOpen && canKeepIssues ? { client: githubClient, scope: issueScope } : undefined,
    );
  }, [canKeepIssues, githubClient, githubIssuesOpen, issueScope, keepIssues]);

  const activeProjectLinearTarget = useMemo(() => {
    if (activeProjectId === undefined) return undefined;
    const project = projectController.projects.find(
      (candidate) => candidate.id === activeProjectId,
    );
    return project !== undefined && project.type !== THREAD_ROUTE.text
      ? project.linearTarget
      : undefined;
  }, [projectController.projects, activeProjectId]);
  const trackerReferencePorts = useMemo(() => {
    const chipLinear =
      linearAccounts.length > 0
        ? resolveLinearChipAccount({
            accounts: linearAccounts,
            projectAccountRef: activeProjectLinearTarget?.accountRef,
            hasProjectLinearTarget: activeProjectLinearTarget !== undefined,
          })
        : {
            available: linearIssuesRead,
            ...(activeProjectLinearTarget?.accountRef === undefined
              ? {}
              : { accountRef: activeProjectLinearTarget.accountRef }),
          };
    return createTrackerReferenceClientPorts({
      ...(githubPluginEffective
        ? { github: { available: githubIssuesReadAvailable, client: githubClient } }
        : {}),
      ...(probeLinearAuthentication
        ? {
            linear: {
              available: chipLinear.available,
              ...(chipLinear.accountRef === undefined ? {} : { accountRef: chipLinear.accountRef }),
              client: linearClient,
            },
          }
        : {}),
    });
  }, [
    githubPluginEffective,
    githubIssuesReadAvailable,
    githubClient,
    probeLinearAuthentication,
    linearIssuesRead,
    linearAccounts,
    activeProjectLinearTarget,
    linearClient,
  ]);
  // Where the list lives: this host by default, or another computer the
  // person chose in Settings › Data & storage, reached through this window's own
  // pairing with it. No to-do is sent anywhere else, and nothing is queued
  // for a computer that cannot be reached.
  const [remoteTodo, setRemoteTodo] = useState<{
    readonly hostId: string;
    readonly destination?: RemoteTodoProject;
    readonly todo?: Todo;
    readonly note?: NoteToUse;
    readonly todoListHostId?: string;
    readonly thread?: TodoThreadLink;
  }>();
  const [todoQuickAddOpen, setTodoQuickAddOpen] = useState(false);
  // The rail opens the page on the view it was last left in.
  const [todosPageView, setTodosPageView] = useState<TodosPageView>("todos");
  const [noteAsked, setNoteAsked] = useState(false);
  const noteBegun = useCallback(() => setNoteAsked(false), []);
  const showTodoBadge =
    controller.settings !== undefined &&
    sidebarDestinationVisibility(controller.settings.sidebarDestinations, "todos") === "shown";
  const todoListActive =
    showTodoBadge ||
    todosOpen ||
    todoQuickAddOpen ||
    todoStart !== undefined ||
    remoteTodo !== undefined;
  const todoListHost = useTodoListHost(
    launchedClients.todoListHostClient,
    machineChanges.todos,
    todoListActive || controller.settingsOpen,
  );
  const todoListChoice =
    todoListHost.read.status === "ready" ? todoListHost.read.view.choice : undefined;
  const todoListChoiceKey =
    todoListChoice === undefined
      ? todoListHost.read.status
      : todoListChoice.kind === "this-host"
        ? "this-host"
        : `other-host:${String(todoListChoice.hostId)}`;
  const todoListOtherHostName =
    todoListChoice?.kind === "other-host" ? todoListChoice.name : undefined;
  const todoListComputers = useMemo(
    () =>
      computerSnapshots.flatMap((computer) => {
        if (
          !isPersonalListComputer(computer) ||
          hostFederationTransports?.get(String(computer.hostId))?.kind !== "remote"
        )
          return [];
        try {
          return [
            { hostId: decodeStableHostId(String(computer.hostId)), name: computer.displayName },
          ];
        } catch {
          return [];
        }
      }),
    [computerSnapshots, hostFederationTransports],
  );
  const todoRemoteSlot =
    todoListChoice?.kind === "other-host" &&
    todoListComputers.some((computer) => computer.hostId === todoListChoice.hostId)
      ? hostFederationTransports?.get(String(todoListChoice.hostId))
      : undefined;
  const todoRemoteKnown = todoRemoteSlot !== undefined;
  const todoRemoteBridge =
    todoRemoteSlot?.kind === "remote" && todoRemoteSlot.state.kind === "ready"
      ? todoRemoteSlot.bridge
      : undefined;
  const todoListSource = useMemo((): {
    readonly client: TodoClient | undefined;
    readonly noteClient?: SavedNoteClient;
    readonly remote: boolean;
    readonly unreachable?: string;
    readonly waitForChange?: ReturnType<typeof createTodoChangeClient>;
  } => {
    if (todoListChoiceKey === "this-host") {
      return {
        client: launchedClients.todoClient,
        noteClient: launchedClients.savedNoteClient,
        remote: false,
      };
    }
    // Not knowing where the list lives is not a reason to use this host's:
    // the person may have chosen another computer, and a to-do added here
    // would land in a list they are not shown.
    if (todoListChoiceKey === "failed") {
      return {
        client: undefined,
        remote: false,
        unreachable: "Where the to-do list is kept could not be read. Nothing can be changed yet.",
      };
    }
    if (!todoListChoiceKey.startsWith("other-host:")) return { client: undefined, remote: false };
    const name = todoListOtherHostName ?? "The computer that keeps the list";
    if (todoRemoteBridge === undefined) {
      return {
        client: undefined,
        remote: true,
        unreachable: !todoRemoteKnown
          ? `${name} keeps the list, and this window is not paired with it.`
          : `${name} cannot be reached, so nothing can be changed.`,
      };
    }
    // The session owns the destination and strips the local window capability.
    const options = {
      baseUrl: "http://127.0.0.1",
      fetch: createRemoteProductFetch({ bridge: todoRemoteBridge }),
      windowCapability: "",
    };
    return {
      client: createTodoClient(options),
      noteClient: createLazySavedNoteClient(options),
      waitForChange: createTodoChangeClient(options),
      remote: true,
    };
    // Health snapshots mutate the slot in place. Keep a live wait on the same
    // bridge while it remains ready, instead of replacing it on each snapshot.
  }, [
    todoListChoiceKey,
    todoListOtherHostName,
    launchedClients.todoClient,
    launchedClients.savedNoteClient,
    todoRemoteKnown,
    todoRemoteBridge,
  ]);
  // Where the to-dos, the notes and the prompts are read: one host keeps them all.
  const todoListRevision = todoListSource.remote ? undefined : machineChanges.todos;
  const todoListPlace = useMemo(
    () => ({
      key: todoListChoiceKey,
      unpaired: todoListChoice?.kind === "other-host" && !todoRemoteKnown,
      ...(todoListSource.waitForChange === undefined
        ? {}
        : { waitForChange: todoListSource.waitForChange }),
      ...(todoListSource.unreachable === undefined
        ? {}
        : { unreachable: todoListSource.unreachable }),
    }),
    [todoListChoiceKey, todoListChoice, todoRemoteKnown, todoListSource],
  );
  const todoList = useTodoList(todoListSource.client, todoListRevision, {
    ...todoListPlace,
    active: todoListActive,
  });
  const savedNotesPlace = useMemo(
    () => ({
      ...todoListPlace,
      outdated: notesNeedNewerHost(todoListOtherHostName ?? "this computer"),
    }),
    [todoListOtherHostName, todoListPlace],
  );
  // This host's own id names its Projects and threads in a to-do, wherever
  // the list lives.
  const todoThisHostId =
    todoListHost.read.status === "ready"
      ? todoListHost.read.view.thisHostId
      : todoList.read.status !== "loading" && !todoListSource.remote
        ? todoList.read.view?.hostId
        : undefined;
  // A paired computer can drop off while its transport still reads as ready:
  // a failed read of a remote list is read-only too, until a read succeeds.
  const todoListReadOnly = todoListIsReadOnly(todoListSource, todoList.read.status);
  const todoListHostSettings = useMemo(
    () => ({
      read: todoListHost.read,
      choose: todoListHost.choose,
      computers: todoListComputers,
    }),
    [todoListHost.read, todoListHost.choose, todoListComputers],
  );
  // Read when a link is sent, not when its create started.
  const todoThisHostIdRef = useRef<TodoListView["hostId"]>(undefined);
  todoThisHostIdRef.current = todoThisHostId;
  const todosCount =
    todoList.read.status === "loading" || todoList.read.view === undefined
      ? 0
      : countTodos(todoList.read.view.todos).waiting;
  // Load balancing also needs remote Project choices. Only the open list needs
  // navigation, and only for the computers and modes its linked threads use.
  const placementPreferences = usePlacementPreferences();
  const placementHost =
    props.hostBridge?.requestPairedComputer === undefined ? undefined : federation;
  const readRemoteProjects =
    (todosOpen && todoList.read.status !== "loading") ||
    (placementHost !== undefined && placementPreferences.preferences.enabled);
  const remoteTodoData = useRemoteTodoProjects(
    readRemoteProjects ? hostFederationTransports : undefined,
    federationRevision,
    todosOpen && todoList.read.status !== "loading" ? todoList.read.view?.todos : undefined,
    todosOpen ? undefined : placementPreferences.projectHosts,
  );
  const remoteTodoProjects = remoteTodoData.projects;
  const placement = useThreadPlacement(
    placementHost,
    hostResourceClient,
    projectController.allProjects,
    remoteTodoProjects,
    placementPreferences,
  );
  // Live snapshot for async draft-open revalidation after keeping an earlier draft.
  const placementContextRef = useRef({
    allProjects: projectController.allProjects,
    availabilityByProject: projectController.availabilityByProject,
    choose: placement.choose,
    createHostId,
  });
  placementContextRef.current = {
    allProjects: projectController.allProjects,
    availabilityByProject: projectController.availabilityByProject,
    choose: placement.choose,
    createHostId,
  };
  const remoteTodoSlot =
    remoteTodo === undefined ? undefined : hostFederationTransports?.get(remoteTodo.hostId);
  const todoProjects = useMemo(
    () =>
      projectController.allProjects
        .filter((project) => project.lifecycle === "active" && !isScratchProject(project))
        .map((project) => ({ id: project.id, name: project.name })),
    [projectController.allProjects],
  );
  // The look or template generator, open on the kind it was asked for.
  const [canvasGeneratorKind, setCanvasGeneratorKind] = useState<CanvasGeneratorKind | undefined>(
    undefined,
  );
  const canvasGenerator = useMemo<CanvasGeneratorPort>(
    () => ({ open: (kind) => setCanvasGeneratorKind(kind) }),
    [],
  );
  // `/doc`, `/sheet`, `/deck` and `/design` in every composer: the host names
  // the thread's newest artifact of the kind, under the thread's authority,
  // and it opens beside the conversation as a thread card's Canvas does.
  const showCanvasBeside = useRef(showCanvasBesideThread);
  showCanvasBeside.current = showCanvasBesideThread;
  const composerArtifactHost = useMemo<ComposerArtifactHost | undefined>(() => {
    if (canvasClient?.threadArtifact === undefined) return undefined;
    const client = canvasClient;
    return {
      newest: async (thread, command) => {
        const found = await client.threadArtifact?.({ ...thread, command });
        return found?.kind === "found"
          ? { canvasId: found.canvasId, title: found.title }
          : undefined;
      },
      open: (thread, canvas) => showCanvasBeside.current(thread.mode, thread.threadId, canvas),
    };
  }, [canvasClient]);
  const openTodoQuickAdd = () => setTodoQuickAddOpen(true);
  useNewTodoShortcut(openTodoQuickAdd);
  const todoThreadRows = useMemo(
    () =>
      todoThreadStates(
        todoThisHostId,
        !todosOpen
          ? []
          : [
              { mode: THREAD_ROUTE.text, rows: folderlessThreadController.navigation },
              { mode: THREAD_ROUTE.folder, rows: listedFolderThreads },
              { mode: THREAD_ROUTE.checkout, rows: listedCheckoutThreads },
              ...remoteTodoData.threadRows.flatMap((host) => [
                { hostId: host.hostId, mode: THREAD_ROUTE.text, rows: host[THREAD_ROUTE.text] },
                { hostId: host.hostId, mode: THREAD_ROUTE.folder, rows: host[THREAD_ROUTE.folder] },
                {
                  hostId: host.hostId,
                  mode: THREAD_ROUTE.checkout,
                  rows: host[THREAD_ROUTE.checkout],
                },
              ]),
            ],
      ),
    [
      todosOpen,
      todoThisHostId,
      folderlessThreadController.navigation,
      listedFolderThreads,
      listedCheckoutThreads,
      remoteTodoData.threadRows,
    ],
  );
  const otherTodoProjects = remoteTodoProjects.map((destination) => ({
    hostId: destination.hostId,
    hostName: destination.hostName,
    projectId: String(destination.project.id),
    name: destination.project.name,
  }));
  const todosView: TodosPageProps["todos"] = {
    list: todoList,
    listKey: todoListChoiceKey,
    ...(todoThisHostId === undefined ? {} : { thisHostId: todoThisHostId }),
    readOnly: todoListReadOnly,
    projects: todoProjects,
    start: {
      otherProjects: otherTodoProjects,
      threadStates: todoThreadRows,
      onStart: (todo, target) => void startTodo(todo, target),
      onOpenThread: (link, title) => void openTodoThread(link, title),
      unlinked: unlinkedTodoStarts,
      onLink: (todoId) => {
        const started = unlinkedTodoStarts.get(todoId);
        if (started !== undefined) void recordTodoLink(todoId, started);
      },
    },
  };
  const todosPage: TodosPageProps = {
    todos: todosView,
    notes: {
      listKey: todoListChoiceKey,
      source: todoListSource,
      ...(todoThisHostId === undefined ? {} : { thisHostId: todoThisHostId }),
      projects: todoProjects,
      otherProjects: otherTodoProjects,
      onStart: (note, target) => void startNote(note, target),
    },
    view: todosPageView,
    onViewChange: setTodosPageView,
    begin: noteAsked,
    onBegun: noteBegun,
  };
  const inboxAttentionItems = useMemo(
    () =>
      buildInboxAttentionItems(
        attentionSignals,
        projectNamesWithNoProject(projectController.allProjects),
      ),
    [attentionSignals, projectController.allProjects],
  );
  useEffect(() => {
    const target = props.hostBridge?.initialProjectTarget;
    if (
      target === undefined ||
      initialProjectTargetConsumed.current ||
      controller.status !== "ready"
    ) {
      return;
    }
    const project = projectController.allProjects.find(
      (candidate) => String(candidate.id) === target.projectId,
    );
    if (project === undefined) return;
    if (target.kind === "project-thread" && project.type !== target.mode) return;
    const targetThread =
      target.kind === "project-thread"
        ? (target.mode === THREAD_ROUTE.checkout
            ? checkoutThreadController.bootstrap
            : folderThreadNavigation.bootstrap
          )?.threads.find(
            (candidate) =>
              candidate.id === target.threadId && candidate.projectId === target.projectId,
          )
        : undefined;
    if (target.kind === "project-thread" && targetThread === undefined) return;
    initialProjectTargetConsumed.current = true;
    void (async () => {
      await controller.openProject(project.id, project.type, project.name);
      if (target.kind === "project-thread" && targetThread !== undefined) {
        await controller.openThread(target.mode, targetThread);
      }
    })();
  }, [
    checkoutThreadController.bootstrap?.threads,
    controller,
    folderThreadNavigation.bootstrap?.threads,
    projectController.allProjects,
    props.hostBridge,
  ]);
  const workOriginProjectId =
    activeProjectId !== undefined &&
    projectController.allProjects.some(
      (project) => project.id === activeProjectId && project.type === THREAD_ROUTE.folder,
    )
      ? activeProjectId
      : undefined;
  const promotionTargetCodeProjects = useMemo(
    () =>
      projectController.allProjects
        .filter(
          (project) => project.type === THREAD_ROUTE.checkout && project.lifecycle === "active",
        )
        .map((project) => project.id),
    [projectController.allProjects],
  );
  const workPromotionController = useWorkPromotionController({
    serverUrl: props.launch.serverUrl,
    windowCapability: props.projectWindowCapability,
    ...(workOriginProjectId === undefined ? {} : { originProjectId: workOriginProjectId }),
    targetCodeProjects: promotionTargetCodeProjects,
  });
  const latestShellActions = useRef({
    startNewThread,
    openSettings,
    status: controller.status,
    workspace: controller.workspace,
  });
  latestShellActions.current = {
    startNewThread,
    openSettings,
    status: controller.status,
    workspace: controller.workspace,
  };
  useEffect(() => {
    const subscribe = props.hostBridge?.subscribeCodeDeepLinks;
    if (subscribe === undefined) return;
    return subscribe((target) => {
      setPendingDesktopDeepLink(target);
      setLinkHost(true);
    });
  }, [props.hostBridge]);
  useEffect(() => {
    const subscribe = props.hostBridge?.subscribeStartNewAgent;
    if (subscribe === undefined) return;
    return subscribe(() => {
      const latest = latestShellActions.current;
      if (latest.status !== "ready") return;
      latest.startNewThread();
    });
  }, [props.hostBridge?.subscribeStartNewAgent]);
  useEffect(() => {
    const subscribe = props.hostBridge?.subscribeQuitShortcutHint;
    if (subscribe === undefined) return;
    return subscribe(() => setQuitHintVisible(true));
  }, [props.hostBridge?.subscribeQuitShortcutHint]);
  useEffect(() => {
    if (!quitHintVisible) return;
    const timer = setTimeout(() => setQuitHintVisible(false), QUIT_HINT_VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [quitHintVisible]);
  useEffect(() => {
    const subscribe = props.hostBridge?.subscribeOpenSettings;
    if (subscribe === undefined) return;
    return subscribe(() => {
      const latest = latestShellActions.current;
      if (latest.status !== "ready") return;
      // A dialog wants its answer first. Settings opened under it, took the
      // keyboard from it, and Escape then left Settings and not the dialog.
      if (document.documentElement.dataset["octantDialogOpen"] !== undefined) return;
      void latest.openSettings();
    });
  }, [props.hostBridge?.subscribeOpenSettings]);
  useEffect(() => {
    const target = pendingDesktopDeepLink;
    if (
      target === undefined ||
      controller.status !== "ready" ||
      target.kind === "new-thread" ||
      target.kind === "thread" ||
      target.kind === "pull-request"
    )
      return;
    if (target.kind === "project") {
      const project = projectController.allProjects.find(
        (candidate) =>
          String(candidate.id) === target.projectId && candidate.type === THREAD_ROUTE.checkout,
      );
      if (project === undefined) return;
      setPendingDesktopDeepLink(undefined);
      void controller.openProject(project.id, THREAD_ROUTE.checkout, project.name);
      return;
    }
    const thread = checkoutThreadController.bootstrap?.threads.find(
      (candidate) => String(candidate.id) === target.threadId,
    );
    if (thread === undefined) return;
    if ("checkoutId" in target && String(thread.checkoutId) !== target.checkoutId) {
      setPendingDesktopDeepLink(undefined);
      return;
    }
    setPendingDesktopDeepLink(undefined);
    if (target.kind === "file") {
      void controller.openCodeSurface({
        kind: "code-file",
        threadId: thread.id,
        title: target.relativePath,
        relativePath: decodeCodeRelativePath(target.relativePath),
      });
    } else if (target.kind === "diff") {
      void controller.openThread(THREAD_ROUTE.checkout, thread);
      openReviewForThread(String(thread.id));
    } else {
      let testRunId;
      try {
        testRunId = decodeCodeTestRunId(target.testRunId);
      } catch {
        return;
      }
      void controller.openCodeSurface({
        kind: "code-test",
        threadId: thread.id,
        title: `${thread.title} tests`,
        testRunId,
      });
    }
  }, [
    checkoutThreadController.bootstrap,
    controller,
    pendingDesktopDeepLink,
    projectController.allProjects,
  ]);
  // What the sidebar marks. The window inspects the active pane's thread, and
  // that thread's health is remembered against the Project it belongs to so a
  // degraded Project still announces itself when it is not the pane's subject.
  // A Project this window has not visited is absent rather than reported
  // healthy.
  const contextHealthByProject = useMemo(() => {
    const next = new Map<ProjectId, ContextHealth>();
    for (const [projectId, snapshot] of contextSnapshotsByProject) {
      next.set(projectId, snapshot.next.plan.health);
    }
    return next;
  }, [contextSnapshotsByProject]);
  useEffect(() => {
    const snapshot = contextController.snapshot;
    if (snapshot === undefined || activeProjectId === undefined) return;
    setContextSnapshotsByProject((current) => {
      if (current.get(activeProjectId) === snapshot) return current;
      const next = new Map(current);
      next.set(activeProjectId, snapshot);
      return next;
    });
  }, [activeProjectId, contextController.snapshot]);
  const dockCheckoutId =
    activeMode !== THREAD_ROUTE.checkout || activeCheckoutThreadId === undefined
      ? undefined
      : checkoutThreadController.activeView !== undefined &&
          String(checkoutThreadController.activeView.thread.id) === String(activeCheckoutThreadId)
        ? checkoutThreadController.activeView.checkout.id
        : checkoutThreadController.bootstrap?.threads.find(
            (thread) => String(thread.id) === String(activeCheckoutThreadId),
          )?.checkoutId;
  const windowVisible = useDocumentVisible();
  const baseDockConnectionState =
    projectController.status === "disconnected" ? "disconnected" : "connected";
  const dockOwner = useMemo(
    () =>
      resolveDockOwner({
        activeMode,
        activePaneSurface,
        dockThreadId: dockThreadId === undefined ? undefined : String(dockThreadId),
        dockCheckoutId,
        projectPullRequestReviewOpen,
        baseConnectionState: baseDockConnectionState,
      }),
    [
      activeMode,
      activePaneSurface,
      baseDockConnectionState,
      dockCheckoutId,
      dockThreadId,
      projectPullRequestReviewOpen,
    ],
  );
  const dockThread = dockOwner.thread;
  const dockThreadHostId = dockOwner.hostId;
  const dockConnectionState = dockOwner.connectionState;
  const dockOwnerRef = useRef(dockOwner);
  dockOwnerRef.current = dockOwner;
  const documentProject = projectController.projects.find(
    (project) => project.id === activeProjectId,
  );
  const documentScope = JSON.stringify([
    activePaneId,
    dockThreadKey,
    activeProjectId,
    dockCheckoutId,
    activePaneSurface && "hostId" in activePaneSurface ? activePaneSurface.hostId : undefined,
    localDocumentBinding(documentProject),
  ]);
  const [selectedDocuments, setSelectedDocuments] = useState<LocalDocumentsByScope>(
    () => new Map(),
  );
  const localDocuments = selectedDocuments.get(documentScope);
  // The dock thread's own record, which says whether its cloud documents may be
  // opened. The Code view's record wins over the window's list while the two
  // name the same thread.
  const dockCheckoutThread =
    activeMode !== THREAD_ROUTE.checkout || dockThreadId === undefined
      ? undefined
      : activeCheckoutThreadView !== undefined &&
          String(activeCheckoutThreadView.thread.id) === String(dockThreadId)
        ? activeCheckoutThreadView.thread
        : checkoutThreadController.bootstrap?.threads.find(
            (thread) => String(thread.id) === String(dockThreadId),
          );
  const dockFolderThread =
    activeMode !== THREAD_ROUTE.folder || dockThreadId === undefined
      ? undefined
      : folderThreadNavigation.bootstrap?.threads.find(
          (thread) => String(thread.id) === String(dockThreadId),
        );
  const documentThread = dockFolderThread ?? dockCheckoutThread;
  const cloudEligible =
    dockThreadHostId === String(LOCAL_HOST_ID) &&
    documentThread !== undefined &&
    documentThread.projectId === activeProjectId &&
    documentThread.lifecycle === "active" &&
    documentThread.completedAt === undefined &&
    documentThread.markedDoneAt === undefined &&
    !dockFolderThread?.completionConfirmed &&
    (!dockCheckoutThread ||
      (activeCheckoutThreadDisplayReady && dockCheckoutId === dockCheckoutThread.checkoutId));
  const workDocumentId = dockFolderThread?.id;
  const codeDocumentId = dockCheckoutThread?.id;
  const cloudScopeKey = JSON.stringify([
    documentScope,
    documentThread?.bindingRevisionId,
    documentThread?.workingFolderId,
    dockFolderThread?.access,
    dockCheckoutThread?.executionPolicy,
  ]);
  const cloudBinding = useMemo(() => {
    const context =
      !cloudEligible || !activeProjectId
        ? undefined
        : workDocumentId
          ? { mode: THREAD_ROUTE.folder, projectId: activeProjectId, threadId: workDocumentId }
          : codeDocumentId && dockCheckoutId
            ? {
                mode: THREAD_ROUTE.checkout,
                projectId: activeProjectId,
                threadId: codeDocumentId,
                checkoutId: dockCheckoutId,
              }
            : undefined;
    return {
      baseUrl: props.launch.serverUrl,
      windowCapability: props.projectWindowCapability,
      context,
      scopeKey: cloudScopeKey,
    };
  }, [
    activeProjectId,
    cloudEligible,
    workDocumentId,
    codeDocumentId,
    dockCheckoutId,
    props.launch.serverUrl,
    props.projectWindowCapability,
    cloudScopeKey,
  ]);
  const cloud = useCloudDocuments(cloudBinding);
  // A thread in a server Project keeps only the dock tools that act on nothing
  // of this host; the host refuses the rest for it.
  const dockServerCheckout =
    activeMode === THREAD_ROUTE.checkout &&
    activeCheckoutThreadId !== undefined &&
    serverCodeProjectFor(
      serverCheckoutProjects.projects,
      checkoutThreadController.activeView !== undefined &&
        String(checkoutThreadController.activeView.thread.id) === String(activeCheckoutThreadId)
        ? checkoutThreadController.activeView.thread.projectId
        : checkoutThreadController.bootstrap?.threads.find(
            (thread) => String(thread.id) === String(activeCheckoutThreadId),
          )?.projectId,
    ) !== undefined;
  const observedDockToolCapabilities = useDockToolCapabilities({
    enabled: activeMode !== THREAD_ROUTE.checkout || activeCheckoutThreadDisplayReady,
    paused: threadsCovered || !windowVisible,
    agentRunClient,
    addAgentInvoked: dockThreadKey !== undefined && addAgentInvokedByThread.has(dockThreadKey),
    canvasClient,
    hasAppleSimulator:
      appleProjects[0]?.projectPath !== undefined && appleToolchainClient !== undefined,
    hasWrittenDocument:
      dockThreadKey !== undefined &&
      (cloud.documents !== undefined ||
        localDocuments !== undefined ||
        writtenDocumentsByThread.get(dockThreadKey)?.current?.kind === "file"),
    ...(dockThreadHostId === undefined ? {} : { hostId: dockThreadHostId }),
    mode: activeMode,
    planClient,
    ...(activeProjectId === undefined ? {} : { projectId: activeProjectId }),
    ...(dockServerCheckout ? {} : { shipClient }),
    ...(dockThreadId === undefined ? {} : { threadId: String(dockThreadId) }),
  });
  // A Canvas this window saw written for the thread is a document the host
  // holds now, even while the capability read from when the thread opened
  // still says there was none.
  const writtenCanvasForDock =
    dockThreadKey === undefined ? undefined : writtenDocumentsByThread.get(dockThreadKey)?.current;
  // Field by field: the capability hook hands back a new record on every
  // render, and the dock state derived from it is compared by identity.
  const {
    addAgentInvoked: dockAddAgentInvoked,
    hasAppleSimulator: dockHasAppleSimulator,
    hasCanvasDocument: dockHasCanvasDocument,
    hasChildRuns: dockHasChildRuns,
    hasDelivery: dockHasDelivery,
    hasExistingThread: dockHasExistingThread,
    hasPlanArtifact: dockHasPlanArtifact,
    hasWrittenDocument: dockHasWrittenDocument,
  } = observedDockToolCapabilities;
  const writtenCanvasKind = writtenCanvasForDock?.kind;
  const dockServerWork =
    activeMode === THREAD_ROUTE.folder &&
    activeFolderThreadId !== undefined &&
    serverCodeProjectFor(
      serverCheckoutProjects.folderProjects,
      folderThreadNavigation.bootstrap?.threads.find(
        (thread) => String(thread.id) === String(activeFolderThreadId),
      )?.projectId,
    ) !== undefined;
  const dockFolderlessMode = activeMode === THREAD_ROUTE.text;
  const dockHasCitedFile =
    dockThreadKey !== undefined && citedFileOpenedByThread.has(dockThreadKey);
  const dockToolCapabilities = useMemo<DockToolCapabilities>(
    () => ({
      ...(dockServerCheckout ? { serverCheckout: true } : {}),
      ...(dockServerWork ? { serverWork: true } : {}),
      ...(dockFolderlessMode ? { folderlessMode: true, hasCitedFile: dockHasCitedFile } : {}),
      addAgentInvoked: dockAddAgentInvoked,
      hasAppleSimulator: dockHasAppleSimulator,
      hasCanvasDocument: writtenCanvasKind === "canvas" ? true : dockHasCanvasDocument,
      hasChildRuns: dockHasChildRuns,
      hasDelivery: dockHasDelivery,
      hasExistingThread: dockHasExistingThread,
      hasNavigator: navigatorAvailable,
      hasPlanArtifact: dockHasPlanArtifact,
      hasWrittenDocument: dockHasWrittenDocument,
    }),
    [
      dockAddAgentInvoked,
      dockFolderlessMode,
      dockHasAppleSimulator,
      dockHasCanvasDocument,
      dockHasChildRuns,
      dockHasCitedFile,
      dockHasDelivery,
      dockHasExistingThread,
      dockHasPlanArtifact,
      dockHasWrittenDocument,
      dockServerCheckout,
      dockServerWork,
      navigatorAvailable,
      writtenCanvasKind,
    ],
  );
  // A Markdown or text file the active checkout turn created or rewrote opens in
  // the dock's Document tool once, beside the transcript, the way a written
  // handoff sits next to the conversation. The offer never moves focus: the
  // composer keeps the caret, and a tab the person closed stays closed.
  const activeCodeWrittenDocumentPaths = activeCheckoutThreadFacts?.writtenDocumentPaths;
  useEffect(() => {
    if (activeCheckoutThreadId === undefined || activeCodeWrittenDocumentPaths === undefined)
      return;
    const key = threadUtilityDockKey(THREAD_ROUTE.checkout, String(activeCheckoutThreadId));
    const offers = writtenDocumentsByThread.get(key) ?? NO_WRITTEN_DOCUMENTS;
    let next = offers;
    let open = false;
    const livePaths = new Set<string>();
    for (const path of activeCodeWrittenDocumentPaths) {
      livePaths.add(path);
      const noted = noteWrittenDocument(next, { kind: "file", path });
      next = noted.offers;
      if (noted.open) open = true;
    }
    const previousPaths = writtenPathsSeen.current.get(key) ?? new Set<string>();
    writtenPathsSeen.current.set(key, livePaths);
    next = forgetDeletedWrittenDocument(next, previousPaths, livePaths);
    if (next === offers) return;
    setWrittenDocumentsByThread((current) => new Map(current).set(key, next));
    if (!open) return;
    setSelectedDocuments((current) => updateLocalDocuments(current, documentScope, undefined));
    setDockVisible(true);
    setDockStatesByThread((current) => openThreadUtilityTab(current, key, "document"));
  }, [
    activeCheckoutThreadId,
    activeCodeWrittenDocumentPaths,
    documentScope,
    setDockStatesByThread,
    setDockVisible,
    writtenDocumentsByThread,
  ]);
  const appleToolActivity = activeCheckoutThreadFacts?.appleToolActivity ?? {
    watch: false,
    activityKey: "",
  };
  const applePaneSnapshotRequest = useMemo(() => {
    const thread = activeCheckoutThreadView?.thread;
    const checkoutId = activeCheckoutThreadView?.checkout.id;
    if (thread === undefined || checkoutId === undefined) return undefined;
    return {
      kind: "apple-snapshot-request" as const,
      authority: {
        hostId: LOCAL_TOOL_HOST_ID,
        mode: THREAD_ROUTE.checkout,
        projectId: thread.projectId,
        providerInstanceId: thread.providerInstanceId,
        extension: { kind: "core" as const },
      },
      threadId: thread.id,
      checkoutId,
    };
  }, [activeCheckoutThreadView?.checkout.id, activeCheckoutThreadView?.thread]);
  const simulatorPaneRequest = useAppleSimulatorPaneOffer({
    ...(appleToolchainClient === undefined ? {} : { client: appleToolchainClient }),
    enabled: appleToolchainClient !== undefined && applePaneSnapshotRequest !== undefined,
    watch: appleToolActivity.watch,
    activityKey: appleToolActivity.activityKey,
    ...(applePaneSnapshotRequest === undefined
      ? {}
      : { snapshotRequest: applePaneSnapshotRequest }),
  });
  useEffect(() => {
    if (simulatorPaneRequest === undefined || activeCheckoutThreadId === undefined) return;
    const key = threadUtilityDockKey(THREAD_ROUTE.checkout, String(activeCheckoutThreadId));
    const offers = simulatorPaneOffersByThread.get(key) ?? NO_SIMULATOR_PANE_OFFERS;
    const noted = noteSimulatorPaneRequest(offers, simulatorPaneRequest.requestId);
    if (!noted.open) return;
    setSimulatorPaneOffersByThread((current) => new Map(current).set(key, noted.offers));
    setDockVisible(true);
    setDockStatesByThread((current) => openThreadUtilityTab(current, key, "ios-simulator"));
  }, [
    activeCheckoutThreadId,
    setDockStatesByThread,
    setDockVisible,
    simulatorPaneOffersByThread,
    simulatorPaneRequest,
  ]);
  const androidToolActivity = activeCheckoutThreadFacts?.androidToolActivity ?? {
    watch: false,
    activityKey: "",
  };
  const androidPaneSnapshotRequest = useMemo(() => {
    const thread = activeCheckoutThreadView?.thread;
    const checkoutId = activeCheckoutThreadView?.checkout.id;
    if (thread === undefined || checkoutId === undefined) return undefined;
    return {
      kind: "android-snapshot-request" as const,
      authority: {
        hostId: LOCAL_TOOL_HOST_ID,
        mode: THREAD_ROUTE.checkout,
        projectId: thread.projectId,
        providerInstanceId: thread.providerInstanceId,
        extension: { kind: "core" as const },
      },
      threadId: thread.id,
      checkoutId,
    };
  }, [activeCheckoutThreadView?.checkout.id, activeCheckoutThreadView?.thread]);
  const androidPaneRequest = useAndroidEmulatorPaneOffer({
    ...(androidToolchainClient === undefined ? {} : { client: androidToolchainClient }),
    enabled: androidToolchainClient !== undefined && androidPaneSnapshotRequest !== undefined,
    watch: androidToolActivity.watch,
    activityKey: androidToolActivity.activityKey,
    ...(androidPaneSnapshotRequest === undefined
      ? {}
      : { snapshotRequest: androidPaneSnapshotRequest }),
  });
  useEffect(() => {
    if (androidPaneRequest === undefined || activeCheckoutThreadId === undefined) return;
    const key = threadUtilityDockKey(THREAD_ROUTE.checkout, String(activeCheckoutThreadId));
    const offers = androidPaneOffersByThread.get(key) ?? NO_SIMULATOR_PANE_OFFERS;
    const noted = noteSimulatorPaneRequest(offers, androidPaneRequest.requestId);
    if (!noted.open) return;
    setAndroidPaneOffersByThread((current) => new Map(current).set(key, noted.offers));
    setDockVisible(true);
    setDockStatesByThread((current) => openThreadUtilityTab(current, key, "android-emulator"));
  }, [
    activeCheckoutThreadId,
    androidPaneOffersByThread,
    androidPaneRequest,
    setDockStatesByThread,
    setDockVisible,
  ]);
  /**
   * A Canvas the thread authored opens in the dock's Canvas tool once. The
   * cards the thread already had when it was opened are seen documents, not
   * new writing, so reopening an old thread never raises the dock. A Canvas
   * drawn inline is already in front of the person, so it raises nothing.
   */
  function noteCanvasReferences(
    mode: ThreadRoute,
    threadId: string,
    cards: ReadonlyArray<CanvasThreadReferenceCard>,
  ): void {
    const key = threadUtilityDockKey(mode, threadId);
    const authorizedCards = cards.filter(isAuthorizedCanvasDocument);
    const revision = authorizedCards
      .map((card) => String(card.versionId))
      .sort()
      .join(",");
    setCanvasRevisionsByThread((current) =>
      current.get(key) === revision ? current : new Map(current).set(key, revision),
    );
    if (authorizedCards.length > 0) {
      setCanvasRevisionsById((current) => {
        let next:
          | Map<string, { readonly versionId: string; readonly originThreadId: string }>
          | undefined;
        for (const card of authorizedCards) {
          const canvasKey = String(card.canvasId);
          const versionId = String(card.versionId);
          const originThreadId = String(card.originThreadId);
          const existing = current.get(canvasKey);
          if (
            existing !== undefined &&
            existing.versionId === versionId &&
            existing.originThreadId === originThreadId
          ) {
            continue;
          }
          next ??= new Map(current);
          next.set(canvasKey, { versionId, originThreadId });
        }
        return next ?? current;
      });
    }
    const documents = cards
      .filter((card) => isAuthorizedCanvasDocument(card) && card.presentation !== "inline")
      .map((card) => ({
        kind: "canvas" as const,
        canvasId: String(card.canvasId),
        title: card.title,
      }));
    const offers = writtenDocumentsRef.current.get(key);
    if (offers === undefined) {
      const seeded = noteExistingDocuments(NO_WRITTEN_DOCUMENTS, documents);
      setWrittenDocumentsByThread((current) => new Map(current).set(key, seeded));
      return;
    }
    let next = offers;
    let open = false;
    for (const document of documents) {
      const noted = noteWrittenDocument(next, document);
      next = noted.offers;
      if (noted.open) open = true;
    }
    if (next === offers) return;
    setWrittenDocumentsByThread((current) => new Map(current).set(key, next));
    if (!open) return;
    setDockVisible(true);
    setDockStatesByThread((current) => openThreadUtilityTab(current, key, "artifacts"));
  }
  /**
   * The host handed the thread off: its document is an artifact of that thread,
   * so the Artifacts tool opens on it beside the transcript, once, like any
   * document a turn wrote. The dock rises only when that thread is the one in
   * front, because the handoff opens the document without moving focus.
   */
  /** The person asked to see an artifact drawn in the thread beside that thread. */
  function openCanvasInSidebar(card: CanvasThreadReferenceCard): void {
    showCanvasBesideThread(card.scope.mode, String(card.originThreadId), {
      canvasId: String(card.canvasId),
      title: card.title,
    });
  }
  function showCanvasBesideThread(
    mode: ThreadRoute,
    threadId: string,
    canvas: { readonly canvasId: string; readonly title: string },
  ): void {
    const key = threadUtilityDockKey(mode, threadId);
    const document = { kind: "canvas" as const, ...canvas };
    setWrittenDocumentsByThread((current) =>
      new Map(current).set(
        key,
        showWrittenDocument(current.get(key) ?? NO_WRITTEN_DOCUMENTS, document),
      ),
    );
    setDockStatesByThread((current) => openThreadUtilityTab(current, key, "artifacts"));
    setDockVisible(true);
  }
  function openLocalDocument(scope: string, document: LocalDocument) {
    if (
      scope !== documentScope ||
      dockThreadKey === undefined ||
      document.target.projectId !== activeProjectId ||
      (activeMode === THREAD_ROUTE.checkout
        ? document.target.checkoutThreadId !== activeCheckoutThreadId || dockServerCheckout
        : activeMode !== THREAD_ROUTE.folder ||
          document.target.checkoutThreadId !== undefined ||
          dockServerWork)
    )
      return;
    setSelectedDocuments((current) => updateLocalDocuments(current, scope, document));
    setRequestedCitedFile((request) =>
      request?.threadKey === dockThreadKey ? undefined : request,
    );
    openDockTab("document");
  }
  function noteHandedOffDocument(mode: ThreadRoute, threadId: string, canvasId: string): void {
    const key = threadUtilityDockKey(mode, threadId);
    const offers = writtenDocumentsRef.current.get(key) ?? NO_WRITTEN_DOCUMENTS;
    const noted = noteWrittenDocument(offers, { kind: "canvas", canvasId });
    setWrittenDocumentsByThread((current) => new Map(current).set(key, noted.offers));
    if (!noted.open) return;
    // The tab opens for the thread that was handed off, whichever thread that
    // is. Raising the dock is the part that only makes sense in front: a row
    // menu can hand off a thread the pane is not showing, and the dock renders
    // the pane's thread, so it would open on another thread's tools with no
    // handed-off artifact in them. The offer waits instead.
    setDockStatesByThread((current) => openThreadUtilityTab(current, key, "artifacts"));
    if (dockThreadKeyRef.current !== key) return;
    setDockVisible(true);
  }
  // The dock and bottom panel state the window shows, derived once per change
  // of its inputs rather than on every render: the dock container compares
  // these by identity so that a streaming turn leaves it alone.
  startScreenRef.current = startScreenActive;
  const developerControls = useProjectDeveloperControls(activeProjectId);
  const showDeveloperTools = activeMode !== THREAD_ROUTE.checkout || developerControls;
  const showGitTools =
    showDeveloperTools &&
    (activeMode !== THREAD_ROUTE.checkout ||
      activeCheckoutThreadView?.checkout.kind !== "plain-folder" ||
      (activeCheckoutThreadView.thread.linkedCheckouts?.length ?? 0) > 0);
  const dockPresentation = useMemo(
    () =>
      deriveDockPanelPresentation({
        activeMode,
        dockThreadId: dockThreadId === undefined ? undefined : String(dockThreadId),
        dockThreadKey,
        projectPullRequestReviewOpen,
        connectionState: dockConnectionState,
        dockToolCapabilities,
        dockState,
        bottomPanelStatesByThread,
        bottomPanelPresentationOpen: bottomPanelPresentation.open,
        fallbackBottomPanelState,
        showDeveloperTools,
        showGitTools,
        isNarrow,
        pageOpen,
        settingsOpen: controller.settingsOpen,
        threadsCovered,
        windowVisible,
      }),
    [
      activeMode,
      bottomPanelPresentation.open,
      bottomPanelStatesByThread,
      controller.settingsOpen,
      dockConnectionState,
      dockState,
      dockThreadId,
      dockThreadKey,
      dockToolCapabilities,
      fallbackBottomPanelState,
      isNarrow,
      pageOpen,
      projectPullRequestReviewOpen,
      showDeveloperTools,
      showGitTools,
      threadsCovered,
      windowVisible,
    ],
  );
  const {
    activeBottomSurface,
    activeBottomTab,
    bottomHeldSurfaces,
    dockToolSurfaces,
    bottomPanelAvailable,
    bottomPanelOpen,
    bottomPanelDrawn,
    bottomPanelPresentedOpen,
    bottomPanelSurfaces,
    bottomPanelTabs,
    defaultBottomSurface,
    displayDockState,
    displayedDockState,
    dockResolution,
    dockResolveSurface,
    dockShownTabs,
    dockSurface,
    dockTileColumns,
    launchableBottomPanelSurfaces,
    launchableDockSurfaces,
    renderedBottomPanelState,
    retainedBottomPanelState,
  } = dockPresentation;
  // What the terminal cycle chords walk. A terminal reads it when a chord is
  // pressed, so it holds whatever the newest render saw.
  const terminalShell = useRef<TerminalShellFacts>(undefined);
  // The pull requests the active checkout thread is already about, offered where a
  // reader adds a tab. Read from the same catalogue the Environment panel uses,
  // so the two never disagree.
  const dockThreadRepository =
    activeMode !== THREAD_ROUTE.checkout || activeCheckoutThreadId === undefined
      ? undefined
      : checkoutThreadController.bootstrap?.threads.find(
          (thread) => String(thread.id) === String(activeCheckoutThreadId),
        )?.deliveryTarget.proposedBaseRepository;
  const dockThreadProjectId =
    activeMode !== THREAD_ROUTE.checkout || activeCheckoutThreadId === undefined
      ? undefined
      : checkoutThreadController.bootstrap?.threads.find(
          (thread) => String(thread.id) === String(activeCheckoutThreadId),
        )?.projectId;
  const dockPullRequests = useRepositoryPullRequests({
    ...(githubTransport === undefined ? {} : { client: githubTransport }),
    ...(dockThreadRepository === undefined ? {} : { repository: dockThreadRepository }),
    enabled: dockVisible && dockThreadRepository !== undefined,
  });
  const dockTabs = useMemo(
    () => describeUtilityTabs(displayedDockState.tabs),
    [displayedDockState.tabs],
  );
  const dockThreadShowsTasks =
    useThreadTaskList(dockThreadId === undefined ? "" : String(dockThreadId)) !== undefined;
  const dockHasPullRequestTab = displayedDockState.tabs.some(
    (tab) => tab.surface === "pull-request",
  );
  // A text thread shows its side panel only for its agents or an open tool,
  // or when the panel's toggle in its header asks for it: the + there is the
  // only way to its tools. An open pull-request tab keeps the side panel
  // available in every mode and even beside a start screen.
  const dockAvailable =
    dockHasPullRequestTab ||
    ((activeMode !== THREAD_ROUTE.text ||
      dockHasChildRuns === true ||
      dockAddAgentInvoked ||
      dockTabs.length > 0 ||
      emptyPanelAsked) &&
      (dockThreadId !== undefined ||
        projectPullRequestReviewOpen ||
        dockTabs.length > 0 ||
        launchableDockSurfaces.length > 0) &&
      !startScreenActive);
  const dockOpen =
    dockVisible && dockAvailable && !(emptyDockDismissed && dockState.tabs.length === 0);
  const panelHeld = panelHeldBack;
  // Hiding a panel that shows any page of the thread's Browser minimizes it.
  const browserPagesInDock =
    dockOpen && !panelHeld && dockShownTabs.some((tab) => tab.surface === "browser");
  // A Browser tab bound to one host-opened context (a link or a local server)
  // is not the thread's shared Browser, so it does not stand in for the agent's
  // session. The thread's own shared tab (`id === "browser"`) counts even after
  // a profile switch binds its replacement context id.
  const sharedBrowserInBottomPanel =
    bottomPanelOpen &&
    activeBottomSurface?.id === "browser" &&
    (activeBottomTab === undefined ||
      activeBottomTab.id === "browser" ||
      activeBottomTab.browserContextId === undefined);
  const bottomPanelHeight = previewBottomPanelHeight ?? bottomPanelPresentation.height;
  const providerController = useProviderController({
    ...(props.providerClient === undefined ? {} : { client: props.providerClient }),
    serverUrl: props.launch.serverUrl,
    windowCapability: props.projectWindowCapability,
  });
  // Any Project can be archived from the sidebar, not only one of the kind the
  // thread in front belongs to.
  const archiveProject = projectController.allProjects.find(
    (project) => String(project.id) === String(archiveProjectId),
  );
  // The Project controller makes a new setter each render; the thread's trust
  // prompt reads the latest through this ref so the services stay stable.
  const setProjectNativeProvidersRef = useRef(projectController.setNativeProviders);
  setProjectNativeProvidersRef.current = projectController.setNativeProviders;
  const threadNativeSetupServices = useMemo(
    () =>
      providerController.threadNativeSetup === undefined
        ? undefined
        : {
            instances: providerController.instances,
            ...providerController.threadNativeSetup,
            projects: projectController.projects,
            setProjectNativeProviders: (
              projectId: ProjectId,
              providers: Parameters<typeof projectController.setNativeProviders>[1],
            ) => setProjectNativeProvidersRef.current(projectId, providers),
          },
    [
      providerController.instances,
      providerController.threadNativeSetup,
      projectController.projects,
    ],
  );
  // A custom image source (Settings › Image generation) is an image profile
  // too: the host's own profile list and the agent tool already offer it, and
  // without it here the Image generator and Revise said no profile was ready.
  const imageGenerationCustomSources = controller.settings?.imageGeneration.customSources;
  const imageGenerationProfiles = useMemo(
    () =>
      providerController.snapshot === undefined
        ? undefined
        : listEligibleImageProfiles(
            providerController.snapshot.instances,
            imageGenerationCustomSources ?? [],
          ),
    [providerController.snapshot, imageGenerationCustomSources],
  );
  const discoveryController = useDiscoveryController({
    afterScan: providerController.retry,
    serverUrl: props.launch.serverUrl,
    windowCapability: props.projectWindowCapability,
  });
  // The surfaces a Zen card may open. Each card builds its own controller from
  // its own source context; these are only the connections it does that over,
  // and those a thread's requests are answered over.
  const zenLiveThreadClients = useMemo<ZenLiveThreadClients>(
    () => ({
      folderlessThreadClient,
      folderlessThreadReadCursorStore: folderlessThreadReads,
      checkoutThreadClient,
      checkoutThreadReadCursorStore: codeReads,
      providerController,
      serverUrl: props.launch.serverUrl,
      ...(props.projectWindowCapability === undefined
        ? {}
        : { windowCapability: props.projectWindowCapability }),
      workMutationClient,
      workRequestClient,
      folderThreadClient,
      folderTurnClient,
      agentRunClient,
      automationClient: launchedClients.automationClient,
      browserAutomationClient,
      extensionClient,
      ...(imageGenerationProfiles === undefined ? {} : { imageGenerationProfiles }),
      memoryProposalClient: projectController.client,
      nativeHarnessClient: launchedClients.nativeHarnessClient,
      serviceOfferClient: launchedClients.serviceOfferClient,
    }),
    [
      folderlessThreadClient,
      folderlessThreadReads,
      checkoutThreadClient,
      codeReads,
      providerController,
      props.launch.serverUrl,
      props.projectWindowCapability,
      workMutationClient,
      workRequestClient,
      folderThreadClient,
      folderTurnClient,
      agentRunClient,
      launchedClients,
      browserAutomationClient,
      extensionClient,
      imageGenerationProfiles,
      projectController.client,
    ],
  );

  // First run is derived from projected host settings, never renderer storage,
  // so a clean store is the only thing that can produce it.
  // The readiness line and the notice under it read the same discovery record,
  // so first run cannot say "nothing is configured" above a scan it is still
  // running.
  const firstRunDiscovery = useMemo<FirstRunDiscoveryInput>(
    () => ({
      scanning: discoveryController.scanning,
      ...(discoveryController.snapshot === undefined
        ? {}
        : { snapshot: discoveryController.snapshot }),
      ...(discoveryController.message === undefined
        ? {}
        : { message: discoveryController.message }),
    }),
    [discoveryController.scanning, discoveryController.snapshot, discoveryController.message],
  );
  const firstRunReadiness = useMemo(
    () =>
      summarizeFirstRunReadiness({
        providerStatus: providerController.status,
        instances: providerController.instances,
        observedByInstance: providerController.observedByInstance,
        discovery: firstRunDiscovery,
        hostPlatform,
      }),
    [
      providerController.status,
      providerController.instances,
      providerController.observedByInstance,
      firstRunDiscovery,
      hostPlatform,
    ],
  );
  const firstRunDiscoveryNotice = describeDiscoveryNotice(firstRunDiscovery, hostPlatform);
  const recordFirstRunOutcome = useCallback(
    (outcome: FirstRunOnboardingOutcome) =>
      controller.updateSettings({ firstRunOnboarding: outcome }),
    [controller],
  );
  // First run's model step writes to the selected mode's own default; it keeps
  // no copy of the choice.
  const selectFirstRunModel = useCallback(
    async (mode: FolderBoundRoute, selection: ModelPickerSelection) => {
      if (mode === THREAD_ROUTE.folder && folderSettings.status === "ready") {
        return await folderSettings.update({ defaultModel: selection });
      }
      // Without Work's settings there is no version to write against yet, so
      // the choice has not been taken rather than merely deferred.
      if (mode === THREAD_ROUTE.folder && folderSettings.status === "loading") return false;
      const settings = checkoutThreadController.bootstrap?.settings;
      if (settings === undefined) return false;
      const saved = await checkoutThreadController.updateSettings({
        defaultExecutionPolicy: settings.defaultExecutionPolicy,
        defaultPermissionPersistence: settings.defaultPermissionPersistence,
        defaultModel: selection,
      });
      return saved;
    },
    [folderSettings, checkoutThreadController],
  );
  const folderDefaultModel = folderSettings.settings;
  const firstRunWorkModel = useMemo(() => {
    if (folderDefaultModel?.defaultProviderInstanceId === undefined) return undefined;
    if (folderDefaultModel.defaultModelId === undefined) return undefined;
    return {
      providerInstanceId: folderDefaultModel.defaultProviderInstanceId,
      modelId: folderDefaultModel.defaultModelId,
    };
  }, [folderDefaultModel?.defaultProviderInstanceId, folderDefaultModel?.defaultModelId]);
  // Chat stores the pair as two independent optional fields, and the contract
  // only allows them together. Reading it as one value keeps a half-configured
  // default from ever reaching a picker as a selection.
  const folderlessSettings = folderlessThreadController.bootstrap?.settings;
  const firstRunFolderlessDefault = useMemo(() => {
    if (folderlessSettings?.defaultProviderInstanceId === undefined) return undefined;
    if (folderlessSettings.defaultModelId === undefined) return undefined;
    return {
      providerInstanceId: folderlessSettings.defaultProviderInstanceId,
      modelId: folderlessSettings.defaultModelId,
    };
  }, [folderlessSettings?.defaultProviderInstanceId, folderlessSettings?.defaultModelId]);
  const firstRunController = useFirstRunOnboardingController({
    onboarding: controller.settings?.firstRunOnboarding,
    shellStatus: controller.status,
    resolve: recordFirstRunOutcome,
    concealed: controller.settingsOpen || createOpen,
  });
  useEffect(() => {
    if (
      controller.status !== "ready" ||
      folderlessThreadController.status !== "ready" ||
      draftCreating
    )
      return;
    return traceLaunchControl(
      firstRunController.visible ? "setup" : homeOpen ? "home" : "composer",
    );
  }, [
    controller.status,
    folderlessThreadController.status,
    draftCreating,
    firstRunController.visible,
    homeOpen,
  ]);
  const whatsNew = useWhatsNewAfterUpdate({
    hostBridge: props.hostBridge,
    firstRunVisible: firstRunController.visible,
  });
  const firstRunProjects: ReadonlyArray<FirstRunHandoffProject> = listedProjects(
    projectController.allProjects,
  ).map((project) => ({
    id: project.id,
    name: project.name,
    type: project.type,
    lifecycle: project.lifecycle,
    ...(project.type === THREAD_ROUTE.text ? {} : { bindingRevisionId: project.bindingRevisionId }),
    ...(project.type === THREAD_ROUTE.checkout
      ? {
          // A project without remotes can still have a default repository host.
          gitRemoteObserved: project.connectedRepository !== undefined,
        }
      : {}),
  }));
  const firstRunHostStrict =
    checkoutThreadController.bootstrap?.settings.defaultStrict === true ||
    folderSettings.settings?.defaultStrict === true;
  const firstRunProviderFolderScan = useMemo(() => {
    if (
      projectController.client.scanProviderFolders === undefined ||
      projectController.client.importProviderFolders === undefined
    ) {
      return undefined;
    }
    return {
      strict: firstRunHostStrict,
      scan: (signal?: AbortSignal) =>
        projectController.scanProviderFolders(signal) ??
        Promise.resolve({ status: "hidden" as const, reason: "strict" as const }),
      importFolders: async (
        folderIds: Parameters<typeof projectController.importProviderFolders>[0],
      ) =>
        (await projectController.importProviderFolders(folderIds)) ?? {
          status: "completed" as const,
          results: [],
        },
    };
  }, [
    firstRunHostStrict,
    projectController.client,
    projectController.importProviderFolders,
    projectController.scanProviderFolders,
  ]);

  const firstRunSessionImport = useMemo(
    () =>
      firstRunHostStrict || props.projectWindowCapability === undefined
        ? undefined
        : createFirstRunSessionImportClient({
            serverUrl: props.launch.serverUrl,
            windowCapability: props.projectWindowCapability,
            // The window switch is the authority transition: the host admits
            // only the Projects this window binds. It opens the Project's
            // overview behind first run, never a draft, and first run stays up
            // because it follows the host's onboarding answer, not the layout.
            // Read through the ref: the controller's functions change every
            // render, and a new client would list the sessions again each time.
            bindProject: (projectId, name) =>
              shellControllerRef.current.openProject(projectId, THREAD_ROUTE.checkout, name),
          }),
    [firstRunHostStrict, props.launch.serverUrl, props.projectWindowCapability],
  );

  const checkoutProviderGroups = useMemo(
    () =>
      buildModelPickerGroups({
        instances: providerController.instances,
        observedByInstance: providerController.observedByInstance,
        providerOrder: providerController.defaults.providerOrder,
        hiddenModels: providerController.defaults.hiddenModels,
        mode: THREAD_ROUTE.checkout,
      }),
    [
      providerController.instances,
      providerController.observedByInstance,
      providerController.defaults.providerOrder,
      providerController.defaults.hiddenModels,
    ],
  );
  const checkoutTurnAttributionReveal = useMemo(
    () => ({
      providers: checkoutProviderGroups,
      reveal: (threadId: ThreadId, operationId: CodeOperationId) => {
        const thread = checkoutThreadController.navigation.find(
          (item) => String(item.threadId) === String(threadId),
        );
        if (thread === undefined) return;
        setRevealTurn({ mode: THREAD_ROUTE.checkout, threadId, operationId });
        void openShellThread(THREAD_ROUTE.checkout, {
          id: threadId,
          title: thread.title,
          projectId: thread.projectId,
        });
      },
    }),
    [checkoutProviderGroups, checkoutThreadController.navigation, openShellThread],
  );
  const folderProviderGroups = useMemo(
    () =>
      buildModelPickerGroups({
        instances: providerController.instances,
        observedByInstance: providerController.observedByInstance,
        providerOrder: providerController.defaults.providerOrder,
        hiddenModels: providerController.defaults.hiddenModels,
        mode: THREAD_ROUTE.folder,
      }),
    [
      providerController.instances,
      providerController.observedByInstance,
      providerController.defaults.providerOrder,
      providerController.defaults.hiddenModels,
    ],
  );
  const folderlessProviderGroups = useMemo(
    () =>
      buildModelPickerGroups({
        instances: providerController.instances,
        observedByInstance: providerController.observedByInstance,
        providerOrder: providerController.defaults.providerOrder,
        hiddenModels: providerController.defaults.hiddenModels,
        mode: THREAD_ROUTE.text,
        // Keep an unavailable saved default visible until the person chooses another model.
        ...(firstRunFolderlessDefault === undefined
          ? {}
          : { currentSelection: firstRunFolderlessDefault }),
      }),
    [
      firstRunFolderlessDefault,
      providerController.instances,
      providerController.observedByInstance,
      providerController.defaults.providerOrder,
      providerController.defaults.hiddenModels,
    ],
  );
  const harnessOffReading = useOctantHarnessOffReading(providerController);
  // What this window lends Navigator to show its conversation as a thread.
  // The popover and Zen's assistant are two fronts on the one conversation, so
  // both are handed the same clients.
  const navigatorMentionClient = useMemo(() => {
    if (props.projectWindowCapability === undefined) return undefined;
    try {
      return createThreadMentionClient({
        baseUrl: props.launch.serverUrl,
        fetch: globalThis.fetch,
        windowCapability: props.projectWindowCapability,
      });
    } catch {
      return undefined;
    }
  }, [props.launch.serverUrl, props.projectWindowCapability]);
  // Navigator's Following list reads this computer's active work, as the
  // Agents page does, and opens a thread the way Navigator's own asks do
  // (below); that is read at the click so the clients keep their identity.
  const accessActivityPort = launchedClients.accessActivityPort;
  const navigatorActiveWorkClient = useMemo(
    () => createActiveWorkClient(accessActivityPort),
    [accessActivityPort],
  );
  const showForNavigator = useRef<(open: NavigatorShown) => void>(() => {});
  const navigatorConversation = useMemo<NavigatorConversationClients | undefined>(
    () =>
      folderlessThreadClient === undefined
        ? undefined
        : {
            folderlessThreadClient,
            readCursorStore: folderlessThreadReads,
            modelGroups: folderlessProviderGroups,
            ...(providerController.snapshot === undefined
              ? {}
              : { providerSnapshot: providerController.snapshot }),
            ...(navigatorAssistantClient === undefined
              ? {}
              : {
                  proposalClient: navigatorAssistantClient,
                  following: {
                    client: navigatorAssistantClient,
                    activeWork: navigatorActiveWorkClient,
                    openThread: (thread) =>
                      showForNavigator.current({ kind: "open-thread", ...thread }),
                  },
                }),
            ...(navigatorMentionClient === undefined
              ? {}
              : { threadMentionClient: navigatorMentionClient }),
          },
    [
      folderlessThreadClient,
      folderlessProviderGroups,
      folderlessThreadReads,
      navigatorActiveWorkClient,
      navigatorAssistantClient,
      navigatorMentionClient,
      providerController.snapshot,
    ],
  );
  // Navigator shows a thread or a Settings page by asking this window to; the
  // window opens it the way a click would. A thread takes Navigator's place;
  // Settings stands over it, and leaving Settings comes back to it.
  showForNavigator.current = (open) => {
    if (open.kind === "open-settings") {
      void openSettings(open.target);
      return;
    }
    if (zen.active) zen.exitZen();
    else setNavigatorOpen(false);
    showNavigatorThread(open.mode, open.threadId);
  };
  const navigatorAsks = useNavigatorAsks(
    navigatorAssistantClient,
    (open) => showForNavigator.current(open),
    machineChanges.toolApprovals,
  );
  // A thread Navigator asked to show that this window's list does not hold
  // yet, such as one it has just started: the request is already taken, so it
  // waits here for one re-read of the list and opens once the thread is
  // listed, or says so when it still is not.
  const [awaitedNavigatorOpen, setAwaitedNavigatorOpen] = useState<{
    readonly mode: FolderBoundRoute;
    readonly threadId: string;
    readonly refreshed: boolean;
  }>();
  function showNavigatorThread(mode: FolderBoundRoute, threadId: string): void {
    if (!windowListsThread(mode, threadId)) {
      setAwaitedNavigatorOpen({ mode, threadId, refreshed: false });
      const reread =
        mode === THREAD_ROUTE.folder
          ? folderThreadNavigation.refresh()
          : checkoutThreadController.refreshNavigation();
      void reread.finally(() =>
        setAwaitedNavigatorOpen((current) =>
          current?.threadId === threadId ? { ...current, refreshed: true } : current,
        ),
      );
      return;
    }
    selectThread(mode, threadId);
  }
  useEffect(() => {
    if (awaitedNavigatorOpen === undefined) return;
    const { mode, threadId, refreshed } = awaitedNavigatorOpen;
    if (windowListsThread(mode, threadId)) {
      setAwaitedNavigatorOpen(undefined);
      selectThread(mode, threadId);
    } else if (refreshed) {
      setAwaitedNavigatorOpen(undefined);
      setWindowNotice(
        couldNot(
          "open the thread",
          "Octant could not open the thread Navigator asked to show: this window does not list it.",
        ),
      );
    }
    // The helpers read the lists named here; nothing else decides when to look again.
  }, [
    awaitedNavigatorOpen,
    folderThreadNavigation.navigation,
    checkoutThreadController.navigation,
  ]);
  // Inside Zen the shell is covered, and Zen's own Navigator panel is the
  // front on the same conversation.
  const openNavigatorHere = () => {
    if (zen.active) void zen.openAssistant();
    else openNavigator();
  };
  // The rail icon and the Navigator chord open and close it, the way one key
  // shows and hides a panel; a menu row or the command palette only opens it.
  const toggleNavigatorHere = () => {
    if (zen.active) {
      if (zen.assistantOpen) zen.setAssistantOpen(false);
      else void zen.openAssistant();
    } else if (navigatorOpen && !controller.settingsOpen) closeNavigator();
    else openNavigator();
  };
  useNavigatorShortcut(toggleNavigatorHere, navigatorAvailable);
  // The sidebar is memoised and a streamed reply re-renders this window, so
  // the rail's Navigator props keep their identity until what they say changes.
  const toggleNavigatorNow = useRef(toggleNavigatorHere);
  toggleNavigatorNow.current = toggleNavigatorHere;
  const toggleNavigator = useCallback(() => toggleNavigatorNow.current(), []);
  const navigatorShown = navigatorOpen && !controller.settingsOpen;
  const navigatorRail = useMemo(
    () => ({
      open: navigatorShown,
      activity: {
        asks: navigatorAsks,
        replying: navigatorActivity.replying,
        failed: navigatorActivity.failed,
        unread: navigatorActivity.unread,
      },
      onToggle: toggleNavigator,
    }),
    [
      navigatorAsks,
      navigatorActivity.failed,
      navigatorActivity.replying,
      navigatorActivity.unread,
      navigatorShown,
      toggleNavigator,
    ],
  );
  useAutomaticFolderlessDefault({
    host: folderlessThreadClient,
    controller: folderlessThreadController,
    groups: folderlessProviderGroups,
  });
  const bootstrapProviderGroups = useMemo(
    () => [...folderlessProviderGroups, ...checkoutProviderGroups, ...folderProviderGroups],
    [folderlessProviderGroups, checkoutProviderGroups, folderProviderGroups],
  );
  // The window's Work task's provider program, offered beside its Project
  // terminal in Zen; the host resolves and decides it again.
  const zenWorkProviderTerminal = useMemo(() => {
    if (activeMode !== THREAD_ROUTE.folder || activeFolderThreadId === undefined) return undefined;
    const thread = folderThreadNavigation.bootstrap?.threads.find(
      (candidate) => String(candidate.id) === String(activeFolderThreadId),
    );
    if (thread === undefined) return undefined;
    const name = providerTerminalOffer(bootstrapProviderGroups, {
      providerInstanceId: thread.providerInstanceId,
      executionPolicy: folderAccessOf(thread.access).executionPolicy,
    }).providerProgramName;
    return name === undefined ? undefined : { projectId: thread.projectId, name };
  }, [activeMode, activeFolderThreadId, bootstrapProviderGroups, folderThreadNavigation.bootstrap]);
  useProviderBootstrap({
    discoveryController,
    enabled: true,
    providerController,
    providerGroups: bootstrapProviderGroups,
  });
  // A ready or degraded provider still lists chat-only and unverified-tool
  // models in the Code picker, each carrying the reason it cannot be used.
  // Those entries are not choices: offering them here would let create,
  // promotion, and automation flows select a model the picker itself marks
  // unusable and fail only after the work exists.
  const codeProviderChoices = useMemo<ReadonlyArray<CheckoutProviderChoice>>(
    () =>
      checkoutProviderGroups.flatMap((group) =>
        group.sections.flatMap((section) =>
          section.models.flatMap((picker) =>
            picker.unavailableReason === undefined
              ? [
                  {
                    instanceId: group.instance.id,
                    modelId: picker.model.id,
                    label: `${group.instance.displayName} — ${picker.model.displayName}`,
                  },
                ]
              : [],
          ),
        ),
      ),
    [checkoutProviderGroups],
  );
  const boardProjects = useMemo(
    () =>
      projectController.allProjects
        .filter(
          (project) =>
            (project.type === THREAD_ROUTE.checkout ||
              (project.type === THREAD_ROUTE.folder && workSearchEnabled)) &&
            project.lifecycle === "active" &&
            !isScratchProject(project),
        )
        .map((project) => ({ id: project.id, name: project.name })),
    [projectController.allProjects, workSearchEnabled],
  );
  const workProviderChoices = useMemo<ReadonlyArray<CheckoutProviderChoice>>(
    () =>
      folderProviderGroups.flatMap((group) =>
        group.sections.flatMap((section) =>
          section.models.flatMap((picker) =>
            picker.unavailableReason === undefined
              ? [
                  {
                    instanceId: group.instance.id,
                    modelId: picker.model.id,
                    label: `${group.instance.displayName} — ${picker.model.displayName}`,
                  },
                ]
              : [],
          ),
        ),
      ),
    [folderProviderGroups],
  );
  const folderlessProviderChoices = useMemo<ReadonlyArray<CheckoutProviderChoice>>(
    () =>
      folderlessProviderGroups.flatMap((group) =>
        group.sections.flatMap((section) =>
          section.models.flatMap((picker) =>
            picker.unavailableReason === undefined
              ? [
                  {
                    instanceId: group.instance.id,
                    modelId: picker.model.id,
                    label: `${group.instance.displayName} — ${picker.model.displayName}`,
                  },
                ]
              : [],
          ),
        ),
      ),
    [folderlessProviderGroups],
  );
  // Only the draft being composed can select one of its Project's extra
  // models. Global choices, other panes and automation defaults stay unchanged.
  // A blank draft has no Project even while the previous layout stays bound.
  const draftModelProject =
    activePaneSurface?.kind === "draft-thread"
      ? (activePaneSurface.projectId ?? draftProjectSelection[activeMode])
      : (draftProjectSelection[activeMode] ?? activeProjectId);
  const scopedCodeGroups = useMemo(
    () =>
      withProjectModels(
        checkoutProviderGroups,
        activeMode === THREAD_ROUTE.checkout ? draftModelProject : undefined,
        providerController.draftModels,
      ),
    [activeMode, checkoutProviderGroups, draftModelProject, providerController.draftModels],
  );
  const scopedWorkChoices = useMemo(() => {
    if (activeMode !== THREAD_ROUTE.folder || draftModelProject === undefined)
      return workProviderChoices;
    const additions = folderProviderGroups.flatMap((group) =>
      (
        providerController.draftModels.get(
          String(draftModelProject) + ":" + String(group.instance.id),
        ) ?? []
      ).map((model) => ({
        instanceId: group.instance.id,
        modelId: model.id,
        label: model.displayName,
      })),
    );
    return [...workProviderChoices, ...additions];
  }, [
    activeMode,
    draftModelProject,
    workProviderChoices,
    folderProviderGroups,
    providerController.draftModels,
  ]);
  const workSelection = linkedModels[THREAD_ROUTE.folder] ?? folderComposerSelection;
  const workProviderChoice = resolveFolderDraftChoice({
    choices: scopedWorkChoices,
    settingsStatus: folderSettings.status,
    defaults: folderSettings.settings,
    ...(workSelection === undefined ? {} : { workSelection }),
    ...(draftProviderInstanceId === undefined || draftModelId === undefined
      ? {}
      : {
          sharedSelection: { providerInstanceId: draftProviderInstanceId, modelId: draftModelId },
        }),
  });
  const draftProviderGroups =
    activeMode === THREAD_ROUTE.text
      ? folderlessProviderGroups
      : activeMode === THREAD_ROUTE.folder
        ? folderProviderGroups
        : checkoutProviderGroups;
  const sharedDraftSelection =
    draftProviderInstanceId !== undefined && draftModelId !== undefined
      ? { providerInstanceId: draftProviderInstanceId, modelId: draftModelId }
      : undefined;
  const checkoutDraftPreferredSelection =
    linkedModels[THREAD_ROUTE.checkout] ??
    (checkoutDraftProviderInstanceId !== undefined && checkoutDraftModelId !== undefined
      ? { providerInstanceId: checkoutDraftProviderInstanceId, modelId: checkoutDraftModelId }
      : checkoutThreadController.bootstrap?.settings.defaultModel);
  const rawDraftSelection =
    activeMode === THREAD_ROUTE.checkout ? checkoutDraftPreferredSelection : sharedDraftSelection;
  const preferredFolderlessSelection =
    resolveDraftProviderSelection(
      folderlessProviderGroups,
      linkedModels[THREAD_ROUTE.text] ?? sharedDraftSelection,
    ) ??
    resolveDraftProviderSelection(folderlessProviderGroups, firstRunFolderlessDefault) ??
    firstSelectableProviderSelection(folderlessProviderGroups);
  const visibleDraftSelection =
    activeMode === THREAD_ROUTE.text
      ? preferredFolderlessSelection
      : (resolveDraftProviderSelection(
          activeMode === THREAD_ROUTE.checkout ? scopedCodeGroups : draftProviderGroups,
          rawDraftSelection,
        ) ?? firstSelectableProviderSelection(draftProviderGroups));
  const effectiveDraftProviderInstanceId =
    activeMode === THREAD_ROUTE.folder
      ? workProviderChoice?.instanceId
      : visibleDraftSelection?.providerInstanceId;
  const effectiveDraftModelId =
    activeMode === THREAD_ROUTE.folder
      ? workProviderChoice?.modelId
      : visibleDraftSelection?.modelId;
  const setDraftProviderInstanceIdForMode: typeof setDraftProviderInstanceId = (selection) => {
    if (activeMode === THREAD_ROUTE.checkout) setCheckoutDraftProviderInstanceId(selection);
    else setDraftProviderInstanceId(selection);
  };
  const setDraftModelIdForMode: typeof setDraftModelId = (selection) => {
    setLinkedModels((current) => ({ ...current, [activeMode]: undefined }));
    if (activeMode === THREAD_ROUTE.checkout) setCheckoutDraftModelId(selection);
    else setDraftModelId(selection);
  };
  const localHost = hosts.find((host) => String(host.hostId) === String(LOCAL_HOST_ID));
  const guardrailDefaults = useMemo(
    () =>
      guardrailDefaultsOf({
        checkoutSettings: checkoutThreadController.bootstrap?.settings ?? {
          defaultExecutionPolicy: "approval-gated",
        },
        folderSettings: folderSettings.settings,
        projects: projectController.allProjects,
      }),
    [
      checkoutThreadController.bootstrap?.settings,
      folderSettings.settings,
      projectController.allProjects,
    ],
  );
  const agentProfiles = useAgentProfiles(agentProfileClient);
  // A new automation starts on the model a new thread of its kind starts on.
  const checkoutDefaultModel = checkoutThreadController.bootstrap?.settings.defaultModel;
  const automationDefaultModels = useMemo<AutomationCatalogSource["defaultModels"]>(
    () => ({
      ...(firstRunFolderlessDefault === undefined
        ? {}
        : { [THREAD_ROUTE.text]: firstRunFolderlessDefault }),
      ...(firstRunWorkModel === undefined ? {} : { [THREAD_ROUTE.folder]: firstRunWorkModel }),
      ...(checkoutDefaultModel === undefined
        ? {}
        : { [THREAD_ROUTE.checkout]: checkoutDefaultModel }),
    }),
    [checkoutDefaultModel, firstRunFolderlessDefault, firstRunWorkModel],
  );
  const automationCatalogSource = useMemo(
    () =>
      !automationCenterOpen
        ? undefined
        : {
            actorId: props.launch.windowId,
            ...(localHost?.displayName === undefined
              ? {}
              : { localHostDisplayName: localHost.displayName }),
            agentProfiles,
            folderlessProviderChoices,
            workProviderChoices,
            codeProviderChoices,
            defaultModels: automationDefaultModels,
            ...(checkoutThreadController.bootstrap === undefined
              ? {}
              : { checkoutThreadBootstrap: checkoutThreadController.bootstrap }),
            serverCheckoutProjects: serverCheckoutProjects.projects,
            serverFolderProjects: serverCheckoutProjects.folderProjects,
            folderlessThreadNavigationRows: folderlessThreadController.navigation,
          },
    [
      automationCenterOpen,
      props.launch.windowId,
      localHost?.displayName,
      agentProfiles,
      folderlessProviderChoices,
      workProviderChoices,
      codeProviderChoices,
      automationDefaultModels,
      checkoutThreadController.bootstrap,
      serverCheckoutProjects.projects,
      serverCheckoutProjects.folderProjects,
      folderlessThreadController.navigation,
    ],
  );
  const activeWorkProject =
    projectController.activeProject?.type === THREAD_ROUTE.folder &&
    projectController.activeProject.lifecycle === "active" &&
    !isScratchProject(projectController.activeProject)
      ? projectController.activeProject
      : undefined;
  /**
   * The active checkout thread's usage, with the model's resolved context window
   * (set by the person, reported, learned, or its profile) standing in for a
   * window the provider's usage report never named. A
   * reported window always wins — the declared figure only answers what the
   * provider did not.
   */
  const activeCheckoutThreadProviderInstanceId =
    activeCheckoutThreadView?.thread.providerInstanceId;
  const activeCheckoutThreadModelId = activeCheckoutThreadView?.thread.modelId;
  const activeCheckoutThreadUsage = activeCheckoutThreadFacts?.threadUsage;
  const activeCheckoutThreadUsageFallback = useMemo(() => {
    const usage = activeCheckoutThreadUsage;
    if (
      activeCheckoutThreadProviderInstanceId === undefined ||
      activeCheckoutThreadModelId === undefined ||
      usage === undefined
    ) {
      return usage;
    }
    const observed = providerController.observedByInstance.get(
      activeCheckoutThreadProviderInstanceId,
    );
    const model = observed?.models.find(
      (listed) => String(listed.id) === String(activeCheckoutThreadModelId),
    );
    const declared = model === undefined ? undefined : resolveModelContextWindow(model);
    if (usage.contextWindow !== undefined || declared === undefined) return usage;
    return { ...usage, modelContextWindow: declared.contextWindow };
  }, [
    activeCheckoutThreadModelId,
    activeCheckoutThreadProviderInstanceId,
    activeCheckoutThreadUsage,
    providerController.observedByInstance,
  ]);
  /**
   * Whether the active thread's runtime reports usage, as the host's last
   * connection check described it. Every mode carries it: Octant plans Work
   * and folderless turns itself, but an ACP agent still reports nothing, and the
   * meter must say so there as it does for a checkout thread.
   */
  const activeThreadProviderInstanceId =
    activeMode === THREAD_ROUTE.checkout
      ? activeCheckoutThreadProviderInstanceId === undefined
        ? undefined
        : String(activeCheckoutThreadProviderInstanceId)
      : activeMode === THREAD_ROUTE.folder
        ? folderThreadNavigation.navigation.find(
            (thread) => thread.threadId === String(activeFolderThreadId ?? ""),
          )?.providerInstanceId
        : folderlessThreadController.navigation.find(
            (thread) => thread.threadId === String(activeFolderlessThreadId ?? ""),
          )?.providerInstanceId;
  const activeThreadUsageReporting = useMemo(() => {
    if (activeThreadProviderInstanceId === undefined) return undefined;
    for (const [instanceId, observed] of providerController.observedByInstance) {
      if (String(instanceId) === activeThreadProviderInstanceId) {
        return observed.integration?.context.usage;
      }
    }
    return undefined;
  }, [activeThreadProviderInstanceId, providerController.observedByInstance]);
  const composerCompaction = useMemo<ComposerCompaction>(
    () => ({
      controller: sessionCompaction,
      ...(receiptClient === undefined ? {} : { client: receiptClient }),
      names: {
        provider: (providerInstanceId) =>
          providerController.instances.find(
            (instance) => String(instance.id) === String(providerInstanceId),
          )?.displayName,
        model: (providerInstanceId, modelId) =>
          providerController.observedByInstance
            .get(providerInstanceId)
            ?.models.find((listed) => String(listed.id) === String(modelId))?.displayName,
      },
    }),
    [
      receiptClient,
      providerController.instances,
      providerController.observedByInstance,
      sessionCompaction,
    ],
  );
  const enabledProjectTypes = new Set(
    enabledModes(controller.settings ?? { textThreadsEnabled: true, folderThreadsEnabled: true }),
  );
  const textOnlyGroups = useMemo(
    () => toolsOffGroups(folderlessProviderGroups),
    [folderlessProviderGroups],
  );
  const toolsOffStart =
    controller.settings?.textThreadsEnabled === true &&
    String(createHostId) === String(LOCAL_HOST_ID) &&
    folderlessThreadController.status === "ready" &&
    folderlessThreadController.sendToolsOffTurn !== undefined
      ? { groups: textOnlyGroups, onCreate: startToolsOffThread }
      : undefined;
  // A started follow-up or side task normally sends its first prompt on the
  // host and passes none here; a fallback (for example when the suggesting
  // model could not carry over) passes the prompt so it waits in the composer.
  function seedOpenedComposerDraft(
    mode: ThreadRoute,
    threadId: string,
    text: string,
    stagedDropped = false,
    typedByPerson = false,
  ): void {
    if (text.length === 0) return;
    // A first message the person typed that is put back for another try is
    // still theirs: its claim moves to the draft of the thread that holds it.
    if (typedByPerson) noteTypedComposerText(threadDraftScope(mode, threadId), text);
    composerThreadDrafts.write(mode, threadId, {
      text,
      caretIndex: text.length,
      stagedDropped,
    });
  }

  async function openCreatedFolderlessThread(
    threadId: ThreadId,
    title: string,
    prompt: string,
    projectId?: ProjectId,
    typedByPerson = false,
  ): Promise<boolean> {
    setHomeOpen(false);
    const opened = await controller.openThread(THREAD_ROUTE.text, {
      id: threadId,
      title,
      projectId,
    });
    if (opened) return true;
    folderlessThreadController.reportError(
      "The thread was created, but it could not be opened. Open it from the sidebar to continue.",
    );
    seedOpenedComposerDraft(THREAD_ROUTE.text, String(threadId), prompt, false, typedByPerson);
    return false;
  }

  function openCreatedFollowUp({
    mode,
    created,
    prompt,
  }: {
    readonly mode: ThreadRoute;
    readonly created: NativeHarnessFollowUpCreation;
    readonly prompt: string;
  }) {
    const seed = (threadMode: ThreadRoute, threadId: string) =>
      seedOpenedComposerDraft(threadMode, threadId, prompt);
    if (created.kind === "same-thread") {
      seed(mode, created.threadId);
      return;
    }
    if (created.threadId === undefined) return;
    seed(created.mode, created.threadId);
    void controller.openThread(created.mode, {
      id: decodeThreadId(created.threadId),
      title: created.title,
      projectId: created.projectId,
    });
  }
  /**
   * A subagent opens as a thread of its own, in the pane the person is
   * working in, titled with its task. One the window cannot find among its
   * thread's runs (a provider's own child seen only through its observations)
   * opens on the Agents page as before.
   */
  function openSubagent(runId?: string) {
    if (runId !== undefined && dockThreadId !== undefined && agentRunClient !== undefined) {
      const parentThreadId = decodeAgentRunParentThreadId(String(dockThreadId));
      const mode = activeMode;
      void agentRunClient
        .parentSummary(parentThreadId)
        .then((summary) => {
          const entry = summary.entries.find((candidate) => String(candidate.runId) === runId);
          if (entry === undefined) {
            openSubagentInDock(runId);
            return;
          }
          return controller.openAgentRun({
            mode,
            title: entry.task,
            parentThreadId,
            runId: decodeAgentRunId(runId),
          });
        })
        .catch(() => openSubagentInDock(runId));
      return;
    }
    openSubagentInDock(runId);
  }
  /** A subagent tab's Review changes, for the thread whose pane is in front. */
  function reviewSubagentChanges(request: AgentResultReviewRequest) {
    if (dockThreadKey === undefined || dockThreadId === undefined) return;
    if (String(request.packet.parentThreadId) !== String(dockThreadId)) return;
    setSelectedProjectPullRequest(undefined);
    openDockTab("review");
    setRequestedAgentReview({ threadKey: dockThreadKey, request, fromSubagentTab: true });
  }
  function openSubagentInDock(runId?: string) {
    if (dockThreadKey === undefined) return;
    setAddAgentInvokedByThread((current) => {
      if (current.has(dockThreadKey)) return current;
      const next = new Set(current);
      next.add(dockThreadKey);
      return next;
    });
    setRequestedAgentView({
      threadKey: dockThreadKey,
      view: runId === undefined ? { kind: "list" } : { kind: "child", runId },
    });
    openDockTab("agents");
  }
  function openDockTab(surface: RightUtilityDockSurfaceId, opener?: HTMLElement) {
    const descriptor = RIGHT_UTILITY_DOCK_SURFACES.find((candidate) => candidate.id === surface);
    if (descriptor === undefined || !descriptor.modes.some((mode) => mode === activeMode)) return;
    if (surface === "review") setRequestedAgentReview(undefined);
    if (surface === "terminal") {
      dockTabActivation.noteActivated(workspaceDockTabId(undefined, "terminal"));
    }
    widenDockFor(surface);
    markInteraction("renderer", "dock-open-requested");
    markInteractionAfterPaint("dock-open");
    closeBottomPanelHolding(surface);
    if (opener !== undefined) dockOpener.current = { element: opener, logicalTarget: "dock" };
    setActivePaneDockVisible(true);
    if (dockThreadKey === undefined) {
      setFallbackDockState((current) => openUtilityTabState(current, surface));
    } else {
      setDockStatesByThread((current) => openThreadUtilityTab(current, dockThreadKey, surface));
    }
    if (surface !== "environment") window.dispatchEvent(new Event(PANEL_TOOL_OPENED_EVENT));
  }
  /**
   * Opening a dock tool leaves the bottom panel as it is: a Terminal below and
   * a Browser beside it are the point of having both. Only a tool the panel is
   * showing itself still closes it, because one tool shows in one region at a
   * time and the dock's copy would open filtered out of sight.
   */
  function closeBottomPanelHolding(surface: RightUtilityDockSurfaceId) {
    if (
      bottomPanelPresentation.open &&
      renderedBottomPanelState.tabs.some((tab) => tab.surface === surface)
    ) {
      persistBottomPanelPresentation({ ...bottomPanelPresentation, open: false });
    }
  }
  function widenDockFor(surface: RightUtilityDockSurfaceId) {
    // Each new Browser or Terminal asks for its width again, as one always has.
    if (surface === "browser" || surface === "terminal") setDockWidthChosen(false);
  }
  function addDockTab(surface: RightUtilityDockSurfaceId) {
    const descriptor = RIGHT_UTILITY_DOCK_SURFACES.find((candidate) => candidate.id === surface);
    if (descriptor === undefined || !descriptor.modes.some((mode) => mode === activeMode)) return;
    if (surface === "review") setRequestedAgentReview(undefined);
    closeBottomPanelHolding(surface);
    const instanceId = crypto.randomUUID();
    if (surface === "terminal") {
      dockTabActivation.noteActivated(workspaceDockTabId(instanceId, "terminal"));
    }
    widenDockFor(surface);
    setActivePaneDockVisible(true);
    if (dockThreadKey === undefined) {
      setFallbackDockState((current) => addUtilityTabState(current, surface, instanceId));
    } else {
      setDockStatesByThread((current) =>
        addThreadUtilityTab(current, dockThreadKey, surface, instanceId),
      );
    }
  }
  function windowListsThread(mode: FolderBoundRoute, threadId: string): boolean {
    return mode === THREAD_ROUTE.folder
      ? folderThreadNavigation.navigation.some((thread) => String(thread.threadId) === threadId)
      : checkoutThreadController.navigation.some((thread) => String(thread.threadId) === threadId);
  }
  function subagentParentListed(request: ChildPendingRequest): boolean {
    return windowListsThread(
      request.mode === THREAD_ROUTE.folder ? THREAD_ROUTE.folder : THREAD_ROUTE.checkout,
      String(request.threadId),
    );
  }
  /**
   * Choosing a waiting subagent's row shows its parent thread with the Agents
   * tool open on that subagent. The dock keeps its own state per thread, so
   * the tab is opened under the parent's key now and shows once the thread is
   * the one on screen.
   */
  function openSubagentRequest(request: ChildPendingRequest) {
    const threadId = String(request.threadId);
    // The host lists this row only for a window that may open the parent, so a
    // parent missing from this window's list is a list that has not caught up.
    // Opening it anyway would leave the Agents tab over whatever thread is on
    // screen, so the list is read once more first.
    if (!subagentParentListed(request)) {
      setAwaitedSubagentOpen({ request, refreshed: false });
      const reread =
        request.mode === THREAD_ROUTE.folder
          ? folderThreadNavigation.refresh()
          : checkoutThreadController.refreshNavigation();
      void reread.finally(() =>
        setAwaitedSubagentOpen((current) =>
          current?.request === request ? { request, refreshed: true } : current,
        ),
      );
      return;
    }
    const key = threadUtilityDockKey(request.mode, threadId);
    selectThread(request.mode, threadId);
    setAddAgentInvokedByThread((current) => {
      if (current.has(key)) return current;
      return new Set(current).add(key);
    });
    setRequestedAgentView({
      threadKey: key,
      view: { kind: "child", runId: String(request.child.runId) },
    });
    if (bottomPanelPresentation.open) {
      persistBottomPanelPresentation({ ...bottomPanelPresentation, open: false });
    }
    setDockVisible(true);
    setDockStatesByThread((current) => openThreadUtilityTab(current, key, "agents"));
  }
  function openCitedFileForThread(
    threadId: string,
    file: CitedFile,
    mode: ThreadRoute = THREAD_ROUTE.checkout,
  ) {
    const key = threadUtilityDockKey(mode, threadId);
    if (mode === THREAD_ROUTE.text) {
      setCitedFileOpenedByThread((current) => {
        if (current.has(key)) return current;
        const next = new Set(current);
        next.add(key);
        return next;
      });
    }
    // A new object each time, so citing the same file again opens it again.
    setRequestedCitedFile({ threadKey: key, request: { file } });
    setDockVisible(true);
    setDockStatesByThread((current) => openThreadUtilityTab(current, key, "files"));
  }
  function continueFromPhone({ target, title, projectId, view }: DesktopContinuation) {
    if (zen.active) zen.exitZen();
    closeWorkspaceReaders();
    openSearchHit(
      {
        mode: target.mode,
        threadId: target.threadId,
        title,
        ...(projectId === undefined ? {} : { projectId }),
        ...(target.turnId === undefined ? {} : { turnId: target.turnId }),
      },
      undefined,
      target.message,
    );
    if (target.diff !== undefined || view === "review")
      openReviewForThread(target.threadId, target.diff);
    else if (view === "conversation") setDockVisible(false);
  }
  function openReviewForThread(threadId: string, request?: CodeReviewFileRequest) {
    setRequestedAgentReview(undefined);
    const key = threadUtilityDockKey(THREAD_ROUTE.checkout, threadId);
    setRequestedCodeReviewFile(request === undefined ? undefined : { threadKey: key, request });
    if (key === dockThreadKey && bottomHeldSurfaces.includes("review")) {
      openBottomTool("review");
      return;
    }
    setDockVisible(true);
    setDockStatesByThread((current) => openThreadUtilityTab(current, key, "review"));
    if (key === dockThreadKey) window.dispatchEvent(new Event(PANEL_TOOL_OPENED_EVENT));
  }
  function selectDockTab(tabId: string) {
    noteTerminalShown(tabId);
    changeDockTiles((state) => selectUtilityTabState(state, tabId));
  }
  /**
   * Applies a tile change to the dock the pane's thread keeps, or the
   * thread-less one, as the person sees it: `changeDisplayedUtilityState`.
   */
  function changeDockTiles(change: (state: ThreadUtilityDockState) => ThreadUtilityDockState) {
    const apply = (stored: ThreadUtilityDockState) =>
      changeDisplayedUtilityState(stored, displayDockState(stored), change);
    if (dockThreadKey === undefined) {
      setFallbackDockState((current) => apply(current));
    } else {
      setDockStatesByThread((current) => {
        const state = threadUtilityDockState(current, dockThreadKey);
        const next = apply(state);
        if (next === state) return current;
        const states = new Map(current);
        // A thread with no open tool keeps no entry, as closing its last tab always did.
        if (next.tabs.length === 0) states.delete(dockThreadKey);
        else states.set(dockThreadKey, next);
        return states;
      });
    }
  }
  /**
   * A split asks for width the way a Browser or Terminal does, and so do two
   * of the Browser's pages: it clears the person's own sizing so the panel
   * widens, and a drag afterwards holds as before.
   */
  function widenDockForSplit(next: ThreadUtilityDockState) {
    const two = (state: ThreadUtilityDockState) =>
      (state.split ?? shownPagePair(state)) !== undefined;
    if (two(next) && !two(displayedDockState)) {
      setDockWidthChosen(false);
    }
  }
  function noteTerminalShown(tabId: string) {
    if (dockState.tabs.some((tab) => tab.id === tabId && tab.surface === "terminal")) {
      dockTabActivation.noteActivated(workspaceDockTabId(tabId, "terminal"));
    }
  }
  function showDockTabBeside(tabId: string) {
    noteTerminalShown(tabId);
    widenDockForSplit(showUtilityTabBeside(displayedDockState, tabId));
    changeDockTiles((state) => showUtilityTabBeside(state, tabId));
  }
  function showDockTabAlone(tabId: string) {
    noteTerminalShown(tabId);
    changeDockTiles((state) => showUtilityTabAlone(state, tabId));
  }
  function showDockPagesSideBySide(besideId: string | undefined) {
    const change = (state: ThreadUtilityDockState) =>
      besideId === undefined ? showPageAlone(state) : showPagesSideBySide(state, besideId);
    widenDockForSplit(change(displayedDockState));
    changeDockTiles(change);
  }
  function moveDockTab(tabId: string, neighbourId: string, after: boolean) {
    changeDockTiles((state) => moveBarEntry(state, tabId, neighbourId, after));
  }
  function resizeDockSplit(share: number) {
    changeDockTiles((state) => resizeUtilityTabSplit(state, share));
  }
  /**
   * A tool chosen from the + at the end of the side panel's tab bar. A Browser
   * or a Terminal opens a new page or shell, as a + in a bar of pages does;
   * any other tool comes to the front, opening if it is not open. A tool the
   * bottom panel holds is shown there, where it is.
   */
  function chooseDockTool(surface: RightUtilityDockSurfaceId) {
    const button = allDockToolButtons(dockToolButtons).find(
      (candidate) => candidate.id === surface,
    );
    if (button === undefined || button.press.kind === "refused") return;
    if (readerOpen && !dockPresentedOpen) closeWorkspaceReaders();
    // Every Browser page and Terminal is a tab of its own, so the + opens
    // another one beside the thread even while the bottom panel holds one.
    // The first is the tool's own tab, which an agent's Browser session lands
    // on and the only Terminal that moves to the bottom panel; with only new
    // instances, a Terminal opened from the + could never move there. The
    // bottom panel's tool is that own one, shown or stepped aside, so with it
    // below the + adds. Read from the button, which knows the panel only while
    // it is shown, a second + opened the shell kept below beside the thread too.
    if (surface === "browser" || surface === "terminal") {
      const heldBelow = retainedBottomPanelState.tabs.some((tab) => tab.surface === surface);
      if (heldBelow || dockState.tabs.some((tab) => tab.id === surface)) addDockTab(surface);
      else openDockTab(surface);
      return;
    }
    if (button.press.kind === "select-bottom") {
      openBottomTool(surface);
      return;
    }
    if (button.press.kind === "reveal" || button.press.kind === "close-bottom") {
      showBottomPanel();
      return;
    }
    openDockTab(surface);
  }
  /**
   * Close a dock or bottom-panel tool tab, asking the Files close coordinator
   * first when the tool is a Files tool with drafts to lose. Callers that
   * move the tool (to the bottom panel, back beside the thread, or to the
   * shelf) close directly: the tool keeps running and nothing is asked.
   */
  function closeToolTab(
    surface: RightUtilityDockSurfaceId | undefined,
    close: () => void,
    tabIds: ReadonlyArray<string> = [],
  ) {
    if (surface === "terminal") {
      // The tool's button and menu close every Terminal tab at once, and each
      // one the + added, and every one in Work, stops its shell, so each busy
      // one is asked about first, as its own tab's close asks.
      const busy = tabIds.filter(
        (tabId) =>
          (addedTerminalId(tabId) !== undefined || activeMode === THREAD_ROUTE.folder) &&
          runningProgramOf(dockTerminalTabKey(tabId, dockThread?.threadId)) !== undefined,
      );
      if (busy.length === 0) {
        close();
        return;
      }
      const asked = dockThreadKey;
      void (async () => {
        const { confirmBusyTerminalClose } = await loadTerminalCloses();
        for (const tabId of busy) {
          if (!(await confirmBusyTerminalClose(dockTerminalTabKey(tabId, dockThread?.threadId))))
            return;
        }
        if (dockThreadKeyRef.current === asked) close();
      })();
      return;
    }
    if (surface !== "files" || dockThread === undefined || dockThreadKey === undefined) {
      close();
      return;
    }
    const asked = dockThreadKey;
    void confirmFilesClose(filesCloseScope(dockThreadHostId, dockThread.threadId)).then(
      (proceed) => {
        // Focus may have moved the dock to another thread while the person
        // answered; that thread's tabs were never asked about.
        if (proceed && dockThreadKeyRef.current === asked) close();
      },
    );
  }
  /**
   * Takes a tab out of the side panel and leaves what it shows running, as a
   * move to the bottom panel needs. Closing a tab is `closeDockTab`.
   */
  function removeDockTab(tabId: string) {
    changeDockTiles((state) => closeUtilityTabState(state, tabId));
    // The last tool to close takes the tool region with it, so the thread has
    // the window again and its header (and the tool buttons at its end) stands
    // where it stood before anything was opened. Left open and empty, the
    // region kept a column for one card and moved the buttons a second time.
    // The window's own choice stays "open": another thread's tools still show
    // when it takes the focus. A Browser closes page by page in one press, so
    // the closes of one tick are counted together.
    closedDockTabsThisTick.current.add(tabId);
    queueMicrotask(() => closedDockTabsThisTick.current.clear());
    if (dockState.tabs.every((tab) => closedDockTabsThisTick.current.has(tab.id))) {
      // Returning from inspection restores the launcher it borrowed.
      const returnToPicker =
        emptyPanelAsked &&
        dockState.tabs.some((tab) => tab.id === tabId && tab.surface === "environment");
      setEmptyDockDismissed(!returnToPicker);
    } else if (
      dockState.tabs.every(
        (tab) => tab.surface === "environment" || closedDockTabsThisTick.current.has(tab.id),
      )
    ) {
      // Beside Environment's card the last tool takes this thread's panel
      // too; the card stays over the thread.
      const closing = dockThreadKey ?? "";
      setPanelAskedIn((asked) => (asked === closing ? undefined : asked));
    }
  }
  /**
   * Ends what a closed panel Terminal tab ran (`closeDockTerminal`): a shell
   * the + added, or Work's Project shell. A stop a later close can get past
   * (Plan refuses every shell operation) brings the tab back, or the shell
   * would run on with no tab to reach it.
   */
  function closeDockTerminalTab(closedTabId: string) {
    const programKey = dockTerminalTabKey(closedTabId, dockThread?.threadId);
    const terminalId = addedTerminalId(closedTabId);
    const closedIn = dockThreadKey;
    const closedThread = dockThreadId === undefined ? undefined : String(dockThreadId);
    const ends: DockTerminalEnds | undefined =
      activeMode === THREAD_ROUTE.folder &&
      activeProjectId !== undefined &&
      dockThread !== undefined
        ? {
            kind: THREAD_ROUTE.folder,
            client: projectTerminalClient,
            place: {
              projectId: activeProjectId,
              folderThreadId: dockThread.threadId,
              tabId: closedTabId,
            },
          }
        : activeMode === THREAD_ROUTE.checkout &&
            terminalId !== undefined &&
            dockThread?.checkoutId !== undefined &&
            closedIn !== undefined
          ? {
              kind: "added",
              client: checkoutThreadController.client,
              tabTerminalId: terminalId,
              tabId: closedTabId,
              threadId: decodeThreadId(dockThread.threadId),
              checkoutId: dockThread.checkoutId,
            }
          : undefined;
    void loadTerminalCloses().then(async ({ closeDockTerminal }) => {
      const closed = await closeDockTerminal({ programKey, ends });
      if (closed.status === "stopped") return;
      if (closed.status === "reopened" && closedIn !== undefined) {
        setDockStatesByThread((current) =>
          addThreadUtilityTab(current, closedIn, "terminal", closedTabId),
        );
      }
      const notice = couldNot("stop the Terminal's shell", closed.notice);
      if (closedThread === undefined) setWindowNotice(notice);
      else sayAboutThread.current(closedThread, notice);
    });
  }

  function closeDockTab(tabId: string) {
    const closedTab = dockState.tabs.find((tab) => tab.id === tabId);
    // Back returns to the thread, even if a wider layout had a tool open.
    if (isNarrow && closedTab?.surface === "environment") setActivePaneDockVisible(false);
    removeDockTab(tabId);
    // The tab that named its program is gone; a Terminal opened again names
    // it afresh from the host.
    if (closedTab?.surface === "terminal") closeDockTerminalTab(closedTab.id);
    // A dock Browser tab bound to a context owns it: closing the tab is the
    // only close path a dedicated context has, so the context stops here.
    // The shared tab binds the thread's context the same way once it exists,
    // so closing it stops the thread's session too.
    if (
      dockThreadKey !== undefined &&
      closedTab?.browserContextId !== undefined &&
      dockThread !== undefined &&
      browserAutomationClient !== undefined
    ) {
      void browserAutomationClient
        .stop({
          contextId: decodeBrowserContextId(closedTab.browserContextId),
          threadId: decodeBrowserThreadId(dockThread.threadId),
        })
        .catch(() => undefined);
    }
  }
  /**
   * A link inside a conversation opens in this thread's own isolated Browser
   * context — a dock tab when the pane's thread is the dock's subject, a split
   * beside the pane otherwise. The dedicated context is confined to the link's
   * origin, so following it cannot reach anywhere else in this thread's name.
   */
  async function openLinkInApp(request: {
    readonly threadId: string;
    readonly mode: FolderBoundRoute;
    readonly paneId: PaneId;
    readonly url: string;
  }): Promise<void> {
    const client = browserAutomationClient;
    let origin: string;
    try {
      const parsed = new URL(request.url);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new Error("unsupported scheme");
      }
      origin = parsed.origin;
    } catch {
      openExternalUrl(props.hostBridge, request.url);
      return;
    }
    if (client === undefined) {
      openExternalUrl(props.hostBridge, request.url);
      return;
    }
    const threadId = decodeBrowserThreadId(request.threadId);
    try {
      const contextId = await openDedicatedBrowserContext(client, threadId, request.mode, {
        allowedOrigin: origin,
        url: request.url,
      });
      if (
        dockThreadKey !== undefined &&
        dockThreadKey === threadUtilityDockKey(request.mode, request.threadId)
      ) {
        // A surface renders in one region at a time: while the bottom panel
        // holds a Browser tab, every dock Browser tab is filtered out of the
        // displayed state, so the new tab would open invisible with no close
        // control. Same region switch as openDockTab/addDockTab.
        if (bottomPanelPresentation.open) {
          persistBottomPanelPresentation({ ...bottomPanelPresentation, open: false });
        }
        widenDockFor("browser");
        setDockVisible(true);
        setDockStatesByThread((current) =>
          addThreadUtilityTab(current, dockThreadKey, "browser", crypto.randomUUID(), contextId),
        );
        return;
      }
      // The shell recovers a rejected tab mutation rather than throwing, so
      // only the adoption answer proves the context gained a close path;
      // without one it is released here and the Open is reported as failed.
      const adopted = await controller.openSurfaceInSplit(
        "browser",
        request.paneId,
        contextId,
        threadId,
      );
      if (adopted) return;
      await releaseBrowserContext(client, threadId, contextId);
    } catch {
      // Opening a context failed. Use the same fallback as an unclaimed tab.
    }
    const openInBrowser = () => openExternalUrl(props.hostBridge, request.url);
    threadNotices.say(threadId, browserFallbackNotice(openInBrowser));
    openInBrowser();
  }
  /**
   * Shows a running service's page. A service attributed to a thread's own
   * worktree opens as a Browser tab of that thread, confined to the one origin
   * the host prepared; the rest open in this computer's own browser, which is
   * only right when the window is reading this computer. Either failure is
   * thrown to the row, never answered by opening a loopback address that
   * belongs to some other computer.
   */
  async function openRunningService(
    service: RunningService,
    target: LocalServerOpenTarget,
  ): Promise<void> {
    const client = browserAutomationClient;
    const paneId = activePaneId;
    if (service.thread !== undefined && client !== undefined && paneId !== undefined) {
      const threadId = decodeBrowserThreadId(service.thread.threadId);
      const contextId = await openDedicatedBrowserContext(client, threadId, THREAD_ROUTE.checkout, {
        allowedOrigin: target.allowedOrigin,
        url: String(target.url),
        ...(target.acceptsLocalCertificate ? { acceptsLocalCertificate: true } : {}),
      });
      const adopted = await controller.openSurfaceInSplit("browser", paneId, contextId, threadId);
      if (adopted) {
        // Home is a page over the workspace and the split opened under it, so
        // the tab was nowhere to be seen. Only an adopted tab closes Home: a
        // failed Open stays on the row that says so.
        closeWorkspaceReaders();
        return;
      }
      await releaseBrowserContext(client, threadId, contextId);
      throw new Error("No Browser tab adopted the context opened for this server.");
    }
    if (workingNowHost === undefined) {
      openExternalUrl(props.hostBridge, String(target.url));
      return;
    }
    throw new Error("This server runs on another computer.");
  }
  /**
   * Takes the reader to the degraded Project. Context usage lives on that
   * Project's thread composer, so activating the Project is the honest
   * destination — a dock panel about someone else's context is not.
   */
  async function openProjectContextHealth(projectId: ProjectId) {
    if (String(activeProjectId) !== String(projectId)) {
      const project = projectController.allProjects.find((candidate) => candidate.id === projectId);
      if (project === undefined || project.lifecycle !== "active") return;
      await openSelectedProject(project);
    }
  }
  // A panel the reader left open is theirs to get back on launch. Openness now
  // lives with the thread, but the remembered flag predates any thread being
  // resolved, so the first thread to resolve after a restart adopts it once.
  const restoredBottomPanel = useRef(false);
  const restoredBottomSurfaceId = defaultBottomSurface?.id;
  useEffect(() => {
    if (restoredBottomPanel.current) return;
    if (dockThreadKey === undefined || !bottomPanelPresentation.open) return;
    if (restoredBottomSurfaceId === undefined) return;
    restoredBottomPanel.current = true;
    setBottomPanelStatesByThread((current) =>
      current.has(dockThreadKey)
        ? current
        : new Map(current).set(dockThreadKey, {
            tabs: [{ id: restoredBottomSurfaceId, surface: restoredBottomSurfaceId }],
            active: restoredBottomSurfaceId,
          }),
    );
  }, [
    bottomPanelPresentation.open,
    dockThreadKey,
    restoredBottomSurfaceId,
    setBottomPanelStatesByThread,
  ]);

  function closeDock() {
    // Hiding the panel that shows the Browser minimizes it: each of its pages
    // shows its card again, one the person dismissed earlier included. A panel
    // showing another tool hides no page, so it brings no card back.
    if (dockThread !== undefined && browserPagesInDock) restoreBrowserCard(dockThread.threadId);
    pendingDockFocus.current = dockOpener.current;
    setPanelAskedIn(undefined);
    hidePanel();
  }
  /**
   * Puts the side panel out of sight with its tools. Environment is the
   * thread's own card and none of them, so an open one stays as it was.
   */
  function hidePanel() {
    if (!isNarrow && displayedDockState.tabs.some((tab) => tab.surface === "environment")) {
      setPanelHeldBack(true);
    } else {
      setActivePaneDockVisible(false);
    }
  }
  function closeBottomPanel(restoreFocus = true) {
    // Closing is a decision about this thread's panel, so its entry goes with
    // the flag; otherwise the thread would reopen the moment another thread
    // set the window flag again.
    if (dockThreadKey !== undefined) {
      setBottomPanelStatesByThread((current) => {
        if (!current.has(dockThreadKey)) return current;
        const next = new Map(current);
        next.delete(dockThreadKey);
        return next;
      });
    }
    persistBottomPanelPresentation({ ...bottomPanelPresentation, open: false });
    if (restoreFocus) {
      // Focus goes to the panel's toggle (at the side panel bar's trailing edge
      // while expanded, or at the focused thread header's end while hidden).
      queueMicrotask(() => {
        document
          .querySelector<HTMLElement>(
            '.side-panel-bar [data-panel-toggle="bottom"], .workspace-pane[data-active="true"] [data-panel-toggle="bottom"]',
          )
          ?.focus();
      });
    }
  }

  /** Takes a tool out of the bottom panel and leaves what it shows running. */
  function removeBottomPanelTab(surface: RightUtilityDockSurfaceId, restoreFocus: boolean) {
    const nextState = closeUtilityTabState(renderedBottomPanelState, surface);
    if (dockThreadKey === undefined) {
      setFallbackBottomPanelState(nextState);
    } else {
      setBottomPanelStatesByThread((current) => {
        const next = new Map(current);
        if (nextState.tabs.length === 0) next.delete(dockThreadKey);
        else next.set(dockThreadKey, nextState);
        return next;
      });
    }
    if (nextState.tabs.length === 0) closeBottomPanel(restoreFocus);
  }
  /**
   * Closes a tool in the bottom panel. Work's Terminal is its Project's own
   * shell, which only its tab reaches, so every close of it there (its ×,
   * the tool's button, the close chord) stops the shell, as its close beside
   * the thread does, asking first while a program runs in it.
   */
  function closeBottomPanelTab(surface: RightUtilityDockSurfaceId, restoreFocus = true) {
    if (surface !== "terminal" || activeMode !== THREAD_ROUTE.folder) {
      removeBottomPanelTab(surface, restoreFocus);
      return;
    }
    closeToolTab(surface, () => {
      removeBottomPanelTab(surface, restoreFocus);
      closeDockTerminalTab(surface);
    }, [surface]);
  }
  function openBottomTool(surface: RightUtilityDockSurfaceId) {
    if (!bottomPanelSurfaces.some((candidate) => candidate.id === surface)) return;
    if (surface === "review") setRequestedAgentReview(undefined);
    if (surface === "terminal") {
      dockTabActivation.noteActivated(workspaceDockTabId(undefined, "terminal"));
    }
    // From the panel's own tabs, not the ones it draws: an empty panel draws a
    // Terminal so it is never blank, and opening from that drawing put a
    // Terminal nobody asked for beside every tool moved below.
    const nextBottomState = openUtilityTabState(retainedBottomPanelState, surface);
    if (dockThreadKey === undefined) {
      setFallbackBottomPanelState(nextBottomState);
    } else {
      setBottomPanelStatesByThread((current) =>
        new Map(current).set(dockThreadKey, nextBottomState),
      );
    }
    // A move, not a close: the tool keeps running below, a Terminal's shell
    // and its output, and a Browser's page.
    removeDockTab(surface);
    showBottomPanel();
  }
  /**
   * Shows the bottom panel. A maximized side panel covers it, so showing the
   * panel ends the maximize, as the bottom panel's own toggle does; otherwise a
   * tool sent below vanishes behind the side panel.
   */
  function showBottomPanel() {
    setSidePanelMaximizedFor(undefined);
    if (!bottomPanelPresentation.open) {
      persistBottomPanelPresentation({ ...bottomPanelPresentation, open: true });
    }
  }
  function openEnvironmentCard() {
    if (!dockOpen) {
      setPanelAskedIn(undefined);
      setActivePaneDockVisible(true);
      setPanelHeldBack(true);
    } else {
      // Explicit inspection stays open if a resize changes the window's default.
      setDockVisibleFlag(true);
      if (dockColumnOpen && dockSplit.toolTabIds.length === 0) setPanelAskedIn(dockThreadKey ?? "");
    }
    changeDockTiles(withEnvironmentOpen);
  }
  /**
   * A tool's button: opens the tool as a tab in front, or closes it when it is
   * shown. What a press does is decided by the same model that draws the
   * button, so the two cannot disagree. Focus stays on the button: nothing here
   * asks the panel to take it.
   */
  function toggleDockTool(
    surface: RightUtilityDockSurfaceId,
    opener: HTMLElement,
    keepShells = false,
  ) {
    const button = allDockToolButtons(dockToolButtons).find(
      (candidate) => candidate.id === surface,
    );
    if (button === undefined || button.press.kind === "refused") return;
    // A reader hides the dock and the bottom panel without closing them, so
    // the press leaves the reader first, as the dock's own toggle does. A
    // reader that shows the dock beside it (a pull request's review) stays.
    if (readerOpen && !dockPresentedOpen) closeWorkspaceReaders();
    const press = button.press;
    // A tool's own button asks for the panel; Environment's never does.
    if (
      surface !== "environment" &&
      (press.kind === "open-dock" || press.kind === "open" || press.kind === "select")
    ) {
      setPanelHeldBack(false);
    }
    switch (press.kind) {
      case "open-dock":
        if (!dockOpen) {
          markInteraction("renderer", "dock-open-requested");
          markInteractionAfterPaint("dock-open");
          setActivePaneDockVisible(true);
          // Environment's button shows its card again, not the panel it was
          // hidden with.
          if (surface === "environment") setPanelHeldBack(true);
        }
        return;
      case "open-section":
        openEnvironmentCard();
        return;
      case "open":
        openDockTab(surface);
        return;
      case "select":
        if (!dockOpen) setActivePaneDockVisible(true);
        selectDockTab(press.tabId);
        return;
      case "close":
        // A Terminal the + added, and Work's Terminal, stop their shells as
        // their tabs close, so the terminal's toggle hides the panel instead
        // and every shell runs on.
        if (
          keepShells &&
          (activeMode === THREAD_ROUTE.folder || press.tabIds.some((tabId) => tabId !== surface))
        ) {
          // The panel goes out of sight with its Browser, as when it is closed.
          if (dockThread !== undefined && browserPagesInDock) {
            restoreBrowserCard(dockThread.threadId);
          }
          hidePanel();
          return;
        }
        closeToolTab(
          surface,
          () => {
            for (const tabId of press.tabIds) closeDockTab(tabId);
          },
          press.tabIds,
        );
        return;
      case "close-bottom":
        // The panel's own close sends focus to its toggle; this press came
        // from the tool's button, which keeps it.
        closeToolTab(surface, () => {
          closeBottomPanelTab(surface, false);
          queueMicrotask(() => {
            if (opener.isConnected) opener.focus();
          });
        });
        return;
      case "select-bottom":
        if (readerOpen) closeWorkspaceReaders();
        openBottomTool(surface);
        return;
      case "reveal":
        // The bottom panel holds the tool but is not on screen: a reader
        // stands over it, or the panel is closed. The guard above only leaves
        // a reader that hides the dock, and a review shows the dock beside
        // it, so without this the press did nothing there.
        if (readerOpen) closeWorkspaceReaders();
        showBottomPanel();
        return;
    }
  }
  /**
   * A tool button's context-menu choice: moving the tool to the bottom panel
   * and back, a new shell or page, or closing it. The tab it acts on comes from the same
   * model that drew the menu.
   */
  /**
   * The reverse of Move to bottom panel. The tool leaves the panel's own tabs,
   * so the panel stays for the tools still in it (and closes when this was its
   * last) and a later move below does not bring a forgotten copy back; in the
   * side panel it opens as the same tool, not a second one.
   */
  function moveBottomToolToSide(surface: RightUtilityDockSurfaceId) {
    removeBottomPanelTab(surface, false);
    // It comes back as a tab in front, as the tool was before it moved.
    if (surface === "review") setRequestedAgentReview(undefined);
    if (surface === "terminal") {
      dockTabActivation.noteActivated(workspaceDockTabId(undefined, "terminal"));
    }
    // A Browser or Terminal asks for its width again wherever it opens.
    widenDockFor(surface);
    setActivePaneDockVisible(true);
    changeDockTiles((state) => openUtilityTabState(state, surface));
  }
  /**
   * Shows one page of a thread's Browser in the side panel, as the page's
   * picture-in-picture card asks. The panel describes the focused pane's
   * thread, so a card in another pane of a split focuses its pane first, and
   * its page shows once the panel is that thread's. A thread the panel cannot
   * describe brings up its Browser the way its pane always has.
   */
  function openThreadBrowserPage(input: {
    readonly paneId: PaneId;
    readonly threadId: string;
    readonly tabId: string;
  }) {
    if (String(activePaneId) !== String(input.paneId)) {
      focusPaneThenShowPage(input);
      return;
    }
    if (
      !placeDockBrowser(input.threadId) ||
      !dockState.tabs.some((tab) => tab.id === input.tabId && tab.surface === "browser")
    ) {
      controller.openThreadBrowser({ paneId: input.paneId, threadId: input.threadId });
      return;
    }
    if (readerOpen && !dockPresentedOpen) closeWorkspaceReaders();
    // The bottom panel holding a Browser keeps the side panel's pages out of
    // sight, as when a tool's button opens that tool beside it.
    closeBottomPanelHolding("browser");
    widenDockFor("browser");
    setPanelHeldBack(false);
    setActivePaneDockVisible(true);
    selectDockTab(input.tabId);
  }
  /**
   * Hides the side panel without closing the Browser's tab or ending its
   * session, and restores the thread's live Browser PiP card, which shows only
   * while that panel is hidden.
   */
  function minimizeBrowserToPictureInPicture() {
    if (dockThread !== undefined) {
      restoreBrowserCard(dockThread.threadId);
    }
    closeDock();
  }
  /**
   * Hides the Browser from the bottom panel without closing its tab or ending
   * its session, and immediately restores the thread's live Browser PiP card.
   */
  function minimizeBottomBrowserToPictureInPicture() {
    if (dockThread !== undefined) {
      restoreBrowserCard(dockThread.threadId);
    }
    const otherTab = bottomPanelTabs.find((tab) => tab.id !== "browser");
    if (otherTab !== undefined) {
      openBottomTool(otherTab.id);
      return;
    }
    persistBottomPanelPresentation({ ...bottomPanelPresentation, open: false });
  }
  function runDockToolMenu(surface: RightUtilityDockSurfaceId, value: string) {
    if (value === "to-side") {
      moveBottomToolToSide(surface);
      return;
    }
    const button = allDockToolButtons(dockToolButtons).find(
      (candidate) => candidate.id === surface,
    );
    if (button === undefined) return;
    if (readerOpen && !dockPresentedOpen) closeWorkspaceReaders();
    const tabId = button.tabId;
    if (value === "new") {
      addDockTab(surface);
      return;
    }
    if (tabId === undefined) return;
    if (value === "close") {
      closeToolTab(surface, () => {
        closeDockTab(tabId);
      }, [tabId]);
      return;
    }
    if (value === "to-bottom") openBottomTool(surface);
  }
  useViewMenuCommands(props.hostBridge, {
    toggleSidebar: toggleSidebarFromKeyboard,
    toggleTerminal: (opener) => toggleDockTool("terminal", opener, true),
    toggleEnvironment: (opener) => toggleDockTool("environment", opener),
  });
  function toggleDock(opener: HTMLElement) {
    dockOpener.current = { element: opener, logicalTarget: "dock" };
    // Set before every return below: the panel's column can open without the
    // dock's own state changing, as when only Environment's card was up.
    dockToggleHeldFocus.current = document.activeElement === opener;
    // The toggle asks for the panel, so nothing holds it back any more.
    setPanelHeldBack(false);
    // The toggle asks for the dock as it is, empty or not.
    if (emptyDockDismissed) {
      setEmptyDockDismissed(false);
      if (dockVisible && dockState.tabs.length === 0) return;
    }
    // With a reader up the dock is stepped aside, not closed: the toggle
    // leaves the reader so the dock shows again, and opens it if it was
    // closed. Closing it here instead lost the dock the reader had hidden.
    setPanelAskedIn(dockThreadKey ?? "");
    if (readerOpen) {
      closeWorkspaceReaders();
      if (!dockOpen) {
        markInteraction("renderer", "dock-open-requested");
        markInteractionAfterPaint("dock-open");
        setActivePaneDockVisible(true);
      }
      return;
    }
    // At sheet width selecting tools leaves inspection, preserving the tools
    // and their selection for the sheet.
    if (isNarrow && dockSplit.environmentTabId !== undefined) {
      removeDockTab(dockSplit.environmentTabId);
      setEmptyDockDismissed(false);
      setActivePaneDockVisible(true);
      return;
    }
    if (dockOpen && dockColumnOpen) {
      closeDock();
      return;
    }
    if (dockOpen) return;
    pendingDockFocus.current = dockOpener.current;
    markInteraction("renderer", "dock-open-requested");
    markInteractionAfterPaint("dock-open");
    setActivePaneDockVisible(true);
  }
  useEffect(() => {
    const current = projectController.activeProject;
    const previous = previousProjectLifecycle.current;
    previousProjectLifecycle.current =
      current === undefined ? undefined : { id: current.id, lifecycle: current.lifecycle };
    if (
      previous === undefined ||
      current === undefined ||
      previous.id !== current.id ||
      previous.lifecycle !== "active" ||
      current.lifecycle !== "archived"
    ) {
      return;
    }
    queueMicrotask(() => {
      document
        .querySelector<HTMLElement>(`input[id="project-name-${String(current.id)}"]`)
        ?.focus();
    });
  }, [projectController.activeProject]);
  // Focus returns to the dock's opener once the dock is closed.
  useEffect(() => {
    if (dockVisible && !panelHeldBack) return;
    const pending = pendingDockFocus.current;
    if (pending === undefined) return;
    pendingDockFocus.current = undefined;
    focusLogicalOpener(pending);
  }, [dockVisible, panelHeldBack]);
  useEffect(() => {
    setPreviewContextWidth(undefined);
  }, [controller.settings?.contextSidebarWidth]);
  useEffect(() => {
    setPreviewSidebarWidth((preview) =>
      preview === controller.settings?.sidebarWidth ? undefined : preview,
    );
  }, [controller.settings?.sidebarWidth]);
  useEffect(() => {
    if (isNarrow) setPreviewSidebarWidth(undefined);
  }, [isNarrow]);

  function selectProjectPullRequestIdentity(identity: PullRequestIdentity, title?: string): void {
    setSelectedProjectPullRequest({
      projectId: identity.projectId,
      repositoryOwner: identity.repositoryOwner,
      repositoryName: identity.repositoryName,
      number: identity.number,
      ...(identity.forge && { forge: identity.forge }),
    });
    markInteraction("renderer", "dock-open-requested");
    markInteractionAfterPaint("dock-open");
    setActivePaneDockVisible(true);
    if (dockThreadKey === undefined) {
      setFallbackDockState((current) => openPullRequestUtilityTabState(current, identity, title));
    } else {
      setDockStatesByThread((current) =>
        openThreadPullRequestUtilityTab(current, dockThreadKey, identity, title),
      );
    }
  }

  function selectProjectPullRequest(row: CodeProjectPullRequestRow): void {
    selectProjectPullRequestIdentity(
      {
        projectId: row.projectId,
        repositoryOwner: row.repositoryOwner,
        repositoryName: row.repositoryName,
        number: row.number,
        ...(row.forge && { forge: row.forge }),
      },
      row.title,
    );
  }

  function openPullRequestAsTab(
    identity: ThreadBoardPullRequestIdentity,
    title?: string,
    explicitThreadId?: ThreadId,
  ): void {
    closeWorkspaceReaders();
    const tabTitle =
      title !== undefined && title.trim().length > 0
        ? `#${String(identity.number)} ${title.trim()}`
        : `#${String(identity.number)}`;
    void controller.openCodeSurface({
      kind: "code-pr",
      title: tabTitle,
      pullRequest: identity,
      ...(explicitThreadId === undefined ? {} : { threadId: explicitThreadId }),
    });
  }

  function openPullRequestInBrowser(
    identity: ThreadBoardPullRequestIdentity,
    explicitThreadId?: ThreadId,
  ): void {
    const url = githubPullRequestUrl(
      identity,
      projectRepositoryHost(projectController.allProjects, identity.projectId),
    );
    if (url === undefined) return;
    if (activeMode === THREAD_ROUTE.text) return;
    closeWorkspaceReaders();
    const fallbackCheckoutThread =
      checkoutThreadController.navigation.find((row) =>
        row.pullRequestSummaries?.items.some(
          (item) =>
            String(item.identity.projectId) === String(identity.projectId) &&
            item.identity.repositoryOwner.toLowerCase() ===
              identity.repositoryOwner.toLowerCase() &&
            item.identity.repositoryName.toLowerCase() === identity.repositoryName.toLowerCase() &&
            item.identity.number === identity.number,
        ),
      ) ??
      checkoutThreadController.navigation.find(
        (row) => String(row.projectId) === String(identity.projectId),
      ) ??
      checkoutThreadController.navigation[0];
    // Prefer the thread currently in view so context creation and tab ownership
    // stay on the same thread (opening directly in its side panel rather than
    // minting a context for an unfocused sidebar thread).
    const visibleThread =
      dockThread !== undefined &&
      (dockThread.mode === THREAD_ROUTE.checkout || dockThread.mode === THREAD_ROUTE.folder)
        ? { mode: dockThread.mode, threadId: dockThread.threadId }
        : undefined;
    const targetMode: FolderBoundRoute = visibleThread?.mode ?? activeMode;
    const targetThreadId =
      visibleThread?.threadId ??
      (targetMode === THREAD_ROUTE.checkout
        ? explicitThreadId !== undefined
          ? String(explicitThreadId)
          : fallbackCheckoutThread !== undefined
            ? String(fallbackCheckoutThread.threadId)
            : undefined
        : folderThreadNavigation.navigation[0] !== undefined
          ? String(folderThreadNavigation.navigation[0].threadId)
          : undefined);
    if (targetThreadId === undefined || activePaneId === undefined) {
      openExternalUrl(props.hostBridge, url);
      return;
    }
    void openLinkInApp({
      threadId: targetThreadId,
      mode: targetMode,
      paneId: activePaneId,
      url,
    });
  }

  function copyPullRequestLink(identity: ThreadBoardPullRequestIdentity): void {
    const url = githubPullRequestUrl(
      identity,
      projectRepositoryHost(projectController.allProjects, identity.projectId),
    );
    if (url === undefined) return;
    void navigator.clipboard?.writeText(url).catch(() => undefined);
  }

  const [cachedPullRequestRows, setCachedPullRequestRows] = useState<
    ReadonlyArray<CodeProjectPullRequestRow>
  >([]);
  useEffect(() => {
    if (controller.status !== "ready") return;
    const query = checkoutThreadClient.queryProjectPullRequests;
    if (query === undefined) return;
    let active = true;
    void query({ version: 1 })
      .then((view) => {
        if (!active) return;
        setCachedPullRequestRows((previous) =>
          samePollingData(previous, view.rows) ? previous : view.rows,
        );
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [checkoutThreadClient, checkoutThreadController.navigation, controller.status]);

  const pullRequestCatalog = useMemo(
    () =>
      buildPullRequestCatalog({
        projects: projectController.allProjects,
        rows: cachedPullRequestRows,
        threadSummaries: checkoutThreadController.navigation.map((row) => row.pullRequestSummaries),
      }),
    [cachedPullRequestRows, checkoutThreadController.navigation, projectController.allProjects],
  );

  const pullRequestActionsLatestRef = useRef({
    selectProjectPullRequestIdentity,
    openPullRequestAsTab,
    openPullRequestInBrowser,
    copyPullRequestLink,
    allProjects: projectController.allProjects,
    hostBridge: props.hostBridge,
    unlinkFromThread: checkoutThreadController.unlinkPullRequest,
  });
  pullRequestActionsLatestRef.current = {
    selectProjectPullRequestIdentity,
    openPullRequestAsTab,
    openPullRequestInBrowser,
    copyPullRequestLink,
    allProjects: projectController.allProjects,
    hostBridge: props.hostBridge,
    unlinkFromThread: checkoutThreadController.unlinkPullRequest,
  };
  const pullRequestActions = useMemo<PullRequestActions>(
    () => ({
      activeMode,
      openInSidePanel: (identity) =>
        pullRequestActionsLatestRef.current.selectProjectPullRequestIdentity(identity),
      // A GitLab merge request has no tab; its address is never built either,
      // because the GitHub address refuses an identity that names a forge.
      openAsTab: (identity) => {
        if (!identity.forge) pullRequestActionsLatestRef.current.openPullRequestAsTab(identity);
      },
      ...(activeMode === THREAD_ROUTE.text
        ? {}
        : {
            openInBrowser: (identity) =>
              pullRequestActionsLatestRef.current.openPullRequestInBrowser(identity),
          }),
      openInSystemBrowser: (identity) => {
        const latest = pullRequestActionsLatestRef.current;
        const url = githubPullRequestUrl(
          identity,
          projectRepositoryHost(latest.allProjects, identity.projectId),
        );
        if (url !== undefined) openExternalUrl(latest.hostBridge, url);
      },
      copyLink: (identity) => pullRequestActionsLatestRef.current.copyPullRequestLink(identity),
      addressOf: (identity) =>
        githubPullRequestUrl(
          identity,
          projectRepositoryHost(
            pullRequestActionsLatestRef.current.allProjects,
            identity.projectId,
          ),
        ),
      unlinkFromThread: (threadId, identity) =>
        pullRequestActionsLatestRef.current.unlinkFromThread(threadId, identity),
    }),
    [activeMode],
  );

  function openLinkedProjectPullRequestThread(
    thread: CodeProjectPullRequestRow["linkedThreads"][number],
    projectId: CodeProjectPullRequestRow["projectId"],
  ): void {
    setSelectedProjectPullRequest(undefined);
    const threadRecord = checkoutThreadController.bootstrap?.threads.find(
      (candidate) => String(candidate.id) === String(thread.threadId),
    );
    void controller.openThread(THREAD_ROUTE.checkout, {
      id: thread.threadId,
      title: threadRecord?.title ?? thread.title,
      projectId,
    });
    openReviewForThread(String(thread.threadId));
  }

  function openProjectPullRequestThread(
    detail: CodeProjectPullRequestDetailObserved,
    question?: string,
  ): void {
    const title = detail.title.length === 0 ? `Pull request #${detail.number}` : detail.title;
    const trimmed = question?.trim() ?? "";
    const prompt = [
      trimmed.length > 0 ? trimmed : `Help me understand pull request #${detail.number}: ${title}`,
      trimmed.length > 0 ? `Pull request #${detail.number}: ${title}` : undefined,
      detail.url,
    ]
      .filter((line): line is string => line !== undefined && line.length > 0)
      .join("\n");
    void afterDraftKept(resetNewTaskDraft(THREAD_ROUTE.text), () => {
      closeWorkspaceReaders();
      setDraftError(undefined, THREAD_ROUTE.text);
      setDraftPendingMessage(prompt, THREAD_ROUTE.text);
      setDraftProjectSelection(({ [THREAD_ROUTE.text]: _previous, ...rest }) => rest);
      void controller.openDraftThread(THREAD_ROUTE.text);
    });
  }
  const nonThreadInboxCount =
    inboxAssignedWork.unseenCount +
    (answeredRead.read.status === "ready" ? answeredRead.read.workflowQuestions.length : 0);
  const inboxCount = waitingCount + nonThreadInboxCount;
  const navigationModel = useMemo(() => {
    // A worker names its coordinator by title only while that coordinator is
    // still in the list; an archived one leaves the worker an ordinary row.
    const codeCoordinatorTitles = new Map(
      checkoutThreadController.navigation
        .filter((thread) => thread.coordinator === true || thread.projectConversation === true)
        .map((thread) => [
          String(thread.threadId),
          thread.projectConversation === true ? PROJECT_CONVERSATION_TITLE : thread.title,
        ]),
    );
    const workerLineage = (
      coordinatorThreadId: ThreadId | undefined,
      coordinatorMode: ThreadRoute | undefined,
    ): Pick<
      ThreadNavigationItem,
      "coordinatorThreadId" | "coordinatorMode" | "coordinatorTitle"
    > => {
      if (coordinatorThreadId === undefined) return {};
      const resolvedMode = coordinatorMode ?? THREAD_ROUTE.checkout;
      const coordinatorTitle =
        resolvedMode === THREAD_ROUTE.checkout
          ? codeCoordinatorTitles.get(String(coordinatorThreadId))
          : undefined;
      return {
        coordinatorThreadId: String(coordinatorThreadId),
        coordinatorMode: resolvedMode,
        ...(coordinatorTitle === undefined ? {} : { coordinatorTitle }),
      };
    };
    const allCheckoutNavigationThreads: ReadonlyArray<ThreadNavigationItem> =
      checkoutThreadController.status === "ready"
        ? checkoutThreadController.navigation.map((thread) => ({
            threadId: String(thread.threadId),
            title: thread.title,
            projectId: String(thread.projectId),
            providerInstanceId: String(thread.providerInstanceId),
            ...(thread.modelId === undefined ? {} : { modelId: thread.modelId }),
            ...(thread.createdAt === undefined ? {} : { createdAt: thread.createdAt }),
            // The lifecycle used to ride along as a badge on every row, which
            // said "active" beside almost every thread and told the reader
            // nothing. The status dot carries it instead.
            lifecycle: thread.lifecycle,
            awaitingInput: thread.awaitingInput === true,
            activity: checkoutThreadActivity(thread),
            ...(thread.awaitingKind === undefined ? {} : { awaitingKind: thread.awaitingKind }),
            ...(thread.askEndsOnArchive === true ? { askEndsOnArchive: true as const } : {}),
            ...(thread.turnStartedAt === undefined ? {} : { turnStartedAt: thread.turnStartedAt }),
            ...(thread.liveStep === undefined ? {} : { liveStep: thread.liveStep }),
            ...(thread.limited === undefined ? {} : { limited: thread.limited }),
            ...(thread.latestTurnFailed === true ? { latestTurnFailed: true as const } : {}),
            ...(thread.waitingSince === undefined ? {} : { waitingSince: thread.waitingSince }),
            ...(thread.checkoutChip === undefined ? {} : { checkoutChip: thread.checkoutChip }),
            ...(thread.checkWaitSupported === true ? { checkWaitSupported: true as const } : {}),
            ...(thread.codeVersion === undefined ? {} : { codeVersion: thread.codeVersion }),
            ...(thread.checkWait === undefined ? {} : { checkWait: thread.checkWait }),
            ...(thread.pullRequestSummaries === undefined
              ? {}
              : { pullRequests: thread.pullRequestSummaries }),
            ...(thread.touchedIssues === undefined ? {} : { touchedIssues: thread.touchedIssues }),
            ...(thread.linkedIssues === undefined ? {} : { linkedIssues: thread.linkedIssues }),
            ...(thread.runningTerminalCount === undefined
              ? {}
              : { runningTerminalCount: thread.runningTerminalCount }),
            ...(thread.runningSubagentCount === undefined
              ? {}
              : { runningSubagentCount: thread.runningSubagentCount }),
            ...(thread.followUp === undefined ? {} : { followUp: thread.followUp }),
            ...(thread.unread === undefined ? {} : { unread: thread.unread }),
            ...(thread.pinned === undefined ? {} : { pinned: thread.pinned }),
            ...(thread.updatedAt === undefined ? {} : { updatedAt: thread.updatedAt }),
            ...(thread.lineageParentThreadId === undefined
              ? {}
              : { lineageParentThreadId: thread.lineageParentThreadId }),
            ...(thread.completedAt === undefined ? {} : { completedAt: thread.completedAt }),
            ...(thread.snooze === undefined ? {} : { snooze: thread.snooze }),
            ...(thread.markedDone === true ? { markedDone: true } : {}),
            ...(thread.coordinator === true || thread.projectConversation === true
              ? { coordinator: true }
              : {}),
            ...(thread.projectConversation === true
              ? {
                  projectConversation: true,
                  ...(thread.projectConversationUsed === undefined
                    ? {}
                    : { projectConversationUsed: thread.projectConversationUsed }),
                }
              : {}),
            ...(thread.planner === true ? { planner: true } : {}),
            ...(thread.coordinatorProgress === undefined
              ? {}
              : { coordinatorProgress: thread.coordinatorProgress }),
            ...workerLineage(thread.coordinatorThreadId, thread.coordinatorMode),
            ...threadDirector(thread, codeCoordinatorTitles),
            ...(thread.coordinatable === true ? { coordinatable: true } : {}),
            ...(thread.takesThreads === true ? { takesThreads: true } : {}),
            ...(thread.coordinatorChoice === undefined
              ? {}
              : { coordinatorChoice: thread.coordinatorChoice }),
            ...(thread.messageWake === true ? { messageWake: true } : {}),
            ...(thread.coordinatorWakeOff === true ? { coordinatorWakeOff: true } : {}),
            ...(thread.coordinatorScopeProjectIds === undefined
              ? {}
              : { coordinatorScopeProjectIds: thread.coordinatorScopeProjectIds }),
            ...(thread.restartContinuationOff === true ? { restartContinuationOff: true } : {}),
            ...(thread.autoSettle === "never" ? { autoSettle: "never" as const } : {}),
            ...threadRest(thread, {
              now: snoozeClockNow,
              awaitingInput:
                thread.awaitingInput === true ||
                (checkoutProviderRequestsByThreadId[String(thread.threadId)]?.length ?? 0) > 0,
            }),
          }))
        : [];
    const checkoutProjectThreads: ReadonlyArray<ThreadNavigationItem> =
      allCheckoutNavigationThreads.filter((thread) => thread.projectConversation !== true);
    // Work rows rest the same way Code rows do; the host's runtime says when a
    // thread waits on the person, which the builder already turned into
    // "attention".
    const restingFolderThread = (thread: ThreadNavigationItem): ThreadNavigationItem => ({
      ...thread,
      ...threadRest(thread, {
        now: snoozeClockNow,
        awaitingInput: thread.activity === "attention",
      }),
    });
    const folderProjectThreads = listedFolderThreads.map(restingFolderThread);
    const folderPaneThreads = folderThreadNavigation.navigation.map(restingFolderThread);
    // Workers the person has not asked to see in the sidebar stay out of
    // routine rows but still count on their coordinator's row, consistently
    // across Code and Work. Bound permanent Project conversations flow into
    // the sidebar lists (controlled independently by the Project conversations
    // filter; untouched Projects never populate Activity), while
    // `checkoutProjectThreads` and `folderProjectThreads` stay ordinary-only
    // for Project Overview, Board, Search, Palette, and thread counts.
    // Hidden workers that currently need a decision are kept in
    // `hiddenAttentionWorkers` so Activity Needs you and hidden-owner views
    // retain one actionable route.
    const checkoutModeThreads: ReadonlyArray<ThreadNavigationItem> =
      allCheckoutNavigationThreads.map((thread) => ({
        ...thread,
        mode: THREAD_ROUTE.checkout,
      }));
    const folderModeThreads: ReadonlyArray<ThreadNavigationItem> = folderPaneThreads.map(
      (thread) => ({
        ...thread,
        mode: THREAD_ROUTE.folder,
      }),
    );
    const combinedProjectConversationKeys = [
      ...(checkoutThreadController.bootstrap?.projectConversationIds ?? []).map((id) =>
        sidebarThreadKey(THREAD_ROUTE.checkout, String(id)),
      ),
      ...folderModeThreads
        .filter((thread) => thread.projectConversation === true)
        .map((thread) => sidebarThreadKey(THREAD_ROUTE.folder, thread.threadId)),
    ];
    const {
      threads: combinedSidebarThreads,
      hiddenProjectWorkers,
      hiddenAttentionWorkers,
    } = sidebarThreadsWithWorkers(
      [...checkoutModeThreads, ...folderModeThreads],
      checkoutThreadController.bootstrap?.settings,
      combinedProjectConversationKeys,
    );
    const checkoutSidebarThreads = combinedSidebarThreads.filter(
      (thread) => thread.mode === THREAD_ROUTE.checkout,
    );
    const folderSidebarThreads = combinedSidebarThreads.filter(
      (thread) => thread.mode === THREAD_ROUTE.folder,
    );
    const sidebarFilterOptions = {
      onlyCoordinators: coordinatorFilter,
      showProjectConversations: coordinatorVisibility.projectConversations,
      showNamedCoordinators: coordinatorVisibility.namedCoordinators,
    };
    const sidebarThreadGroups = sidebarThreadGroupsForMode({
      activeMode,
      checkoutThreads: filterSidebarCoordinatorThreads(
        checkoutSidebarThreads,
        sidebarFilterOptions,
      ),
      folderThreads: filterSidebarCoordinatorThreads(folderSidebarThreads, sidebarFilterOptions),
    });

    // A row names its provider by mark, not by model, so the instance id every
    // thread already carries is resolved once here rather than by each list that
    // renders a row. A thread whose instance is gone keeps no mark rather than
    // borrowing another provider's.
    const providerIdentityById = new Map<string, ThreadProviderIdentity>(
      providerController.instances.map((instance) => [
        String(instance.id),
        { displayName: instance.displayName, driverKind: instance.driverKind },
      ]),
    );
    const withProviderMark = (thread: ThreadNavigationItem): ThreadNavigationItem => {
      const provider =
        thread.providerInstanceId === undefined
          ? undefined
          : providerIdentityById.get(thread.providerInstanceId);
      return provider === undefined ? thread : { ...thread, provider };
    };
    const providerByThreadId = new Map<string, ThreadProviderIdentity>();
    // An open pane keeps the title its thread had when it opened, so the live
    // title comes from the same rows the sidebar draws.
    const liveThreadTitles = new Map<string, string>();
    const rememberThreadProvider = (thread: ThreadNavigationItem): void => {
      liveThreadTitles.set(thread.threadId, thread.title);
      if (thread.provider === undefined) return;
      providerByThreadId.set(thread.threadId, thread.provider);
    };
    for (const thread of folderlessThreadController.navigation.map(withProviderMark)) {
      rememberThreadProvider(thread);
    }
    for (const thread of checkoutProjectThreads.map(withProviderMark)) {
      rememberThreadProvider(thread);
    }
    for (const thread of folderPaneThreads.map(withProviderMark)) {
      rememberThreadProvider(thread);
    }
    const markedThreadGroups =
      sidebarThreadGroups === undefined
        ? undefined
        : {
            recents: sidebarThreadGroups.recents.map(withProviderMark),
            all: sidebarThreadGroups.all.map(withProviderMark),
            unfiled: sidebarThreadGroups.unfiled.map(withProviderMark),
          };
    // Chat's durable follow-up is the person's own mark as often as the agent's
    // question, so it never wakes a snoozed row; only a running answer ending
    // after a mid-turn snooze does.
    const markedFolderlessThreadNavigation = folderlessThreadController.navigation.map(
      (thread) => ({
        ...withProviderMark(thread),
        // Chat's durable follow-up never wakes a row, but the agent's own
        // approval or the turn's question is the host's live signal that the
        // thread needs the person.
        ...threadRest(thread, {
          now: snoozeClockNow,
          awaitingInput: thread.awaitingKind !== undefined,
        }),
      }),
    );
    return {
      ...paneThreadStates([
        ...checkoutProjectThreads,
        ...folderPaneThreads,
        ...markedFolderlessThreadNavigation,
      ]),
      unreadProjects: new Set([
        ...checkoutThreadController.navigation
          .filter((t) => t.projectConversation === true && (t.unread || t.unreadProjectReports))
          .map((t) => String(t.projectId)),
        ...folderThreadNavigation.navigation
          .filter((t) => t.projectConversation === true && t.unread === true)
          .map((t) => String(t.projectId)),
      ]),
      checkoutProjectThreads,
      checkoutPaneThreads: allCheckoutNavigationThreads,
      checkoutSidebarThreads,
      hiddenProjectWorkers,
      hiddenAttentionWorkers,
      projectCoordinatorProgress: new Map([
        ...checkoutThreadController.navigation
          .filter(
            (
              t,
            ): t is typeof t & {
              readonly coordinatorProgress: NonNullable<typeof t.coordinatorProgress>;
            } => t.projectConversation === true && t.coordinatorProgress !== undefined,
          )
          .map((t) => [String(t.projectId), t.coordinatorProgress] as const),
        ...folderThreadNavigation.navigation
          .filter(
            (
              t,
            ): t is typeof t & {
              readonly coordinatorProgress: NonNullable<typeof t.coordinatorProgress>;
            } =>
              t.projectConversation === true &&
              t.projectId !== undefined &&
              t.coordinatorProgress !== undefined,
          )
          .map((t) => [String(t.projectId), t.coordinatorProgress] as const),
      ]),
      liveThreadTitles,
      markedFolderlessThreadNavigation,
      markedThreadGroups,
      providerByThreadId,
      withProviderMark,
      folderPaneThreads,
      folderProjectThreads,
      folderSidebarThreads,
    };
  }, [
    activeMode,
    folderlessThreadController.navigation,
    checkoutThreadController.bootstrap?.settings,
    checkoutThreadController.bootstrap?.projectConversationIds,
    checkoutThreadController.navigation,
    checkoutThreadController.status,
    listedCheckoutThreads,
    listedFolderThreads,
    checkoutProviderRequestsByThreadId,
    coordinatorFilter,
    coordinatorVisibility,
    snoozeClockNow,
    providerController.instances,
    folderThreadNavigation.navigation,
  ]);
  const chooseNavigatorModelRef = useRef((model: NavigatorAssistantModelRef) => {
    void model;
  });
  chooseNavigatorModelRef.current = (defaultProvider) => {
    void controller.updateSettings({
      navigatorAssistant: {
        ...controller.settings?.navigatorAssistant,
        defaultProvider,
      },
    });
  };
  const chooseNavigatorModel = useCallback(
    (defaultProvider: NavigatorAssistantModelRef) =>
      chooseNavigatorModelRef.current(defaultProvider),
    [],
  );
  const openNavigatorSettings = useCallback(
    (target: Parameters<typeof openSettings>[0]) => void openSettings(target),
    [openSettings],
  );
  const navigatorDock = useMemo<NavigatorDockContext | undefined>(
    () =>
      !navigatorAvailable
        ? undefined
        : {
            controller: navigatorAssistant,
            ...(navigatorConversation === undefined ? {} : { conversation: navigatorConversation }),
            onActivity: navigatorActivity.noteSecondView,
            onChooseModel: chooseNavigatorModel,
            onOpenSettings: openNavigatorSettings,
          },
    [
      chooseNavigatorModel,
      navigatorActivity.noteSecondView,
      navigatorAssistant,
      navigatorAvailable,
      navigatorConversation,
      openNavigatorSettings,
    ],
  );
  // The thread's own title, handed to thread-scoped dock bots such as Navigator.
  const dockThreadTitle =
    dockThread === undefined
      ? undefined
      : (navigationModel.liveThreadTitles.get(dockThread.threadId) ??
        (dockThread.mode === THREAD_ROUTE.checkout
          ? checkoutThreadController.bootstrap?.threads.find(
              (thread) => String(thread.id) === dockThread.threadId,
            )?.title
          : dockThread.mode === THREAD_ROUTE.folder
            ? folderThreadNavigation.bootstrap?.threads.find(
                (thread) => String(thread.id) === dockThread.threadId,
              )?.title
            : folderlessThreadController.bootstrap?.threads.find(
                (thread) => String(thread.id) === dockThread.threadId,
              )?.title));

  const threadReferences = useThreadReferenceLists({
    [THREAD_ROUTE.text]: navigationModel.markedFolderlessThreadNavigation,
    [THREAD_ROUTE.folder]: navigationModel.folderProjectThreads,
    [THREAD_ROUTE.checkout]: navigationModel.checkoutProjectThreads,
    withProviderMark: navigationModel.withProviderMark,
    projects: projectController.allProjects,
    onOpen: openCommandThread,
    elsewhere: pairedComputerThreads,
    onOpenElsewhere: openPairedComputerThreadLatest,
    // The pane is a Code tool; elsewhere a mentioned pull request opens on the web.
    onOpenPullRequest:
      activeMode === THREAD_ROUTE.checkout ? selectProjectPullRequestIdentity : undefined,
    externalHost: props.hostBridge,
  });

  // Home, shutdown, the status line and To review share one authorized list, regardless
  // of which thread was open underneath. A saved view never narrows these reads.
  const workingNowThreads = useMemo<ReadonlyArray<WorkingNowThread>>(
    () => [
      ...(folderlessSearchEnabled && folderlessThreadController.status === "ready"
        ? navigationModel.markedFolderlessThreadNavigation.map((thread) => ({
            mode: THREAD_ROUTE.text,
            thread,
          }))
        : []),
      ...(workSearchEnabled
        ? navigationModel.folderProjectThreads.map((thread) => ({
            mode: THREAD_ROUTE.folder,
            thread: navigationModel.withProviderMark(thread),
          }))
        : []),
      ...navigationModel.checkoutProjectThreads.map((thread) => ({
        mode: THREAD_ROUTE.checkout,
        thread: navigationModel.withProviderMark(thread),
      })),
    ],
    [
      folderlessThreadController.status,
      folderlessSearchEnabled,
      navigationModel,
      workSearchEnabled,
    ],
  );
  const runningThreadCount = useMemo(
    () => countRunningThreads(workingNowThreads.map(({ thread }) => thread)),
    [workingNowThreads],
  );
  const finishedThreads = useMemo(
    () => sidebarFinishedThreads(workingNowThreads, navigationModel.checkoutSidebarThreads),
    [navigationModel, workingNowThreads],
  );
  const failedThreads = useMemo(
    () => sidebarFailedThreads(workingNowThreads, navigationModel.checkoutSidebarThreads),
    [navigationModel, workingNowThreads],
  );
  const failedThreadIds = useMemo(
    () => new Set(failedThreads.map(({ thread }) => thread.threadId)),
    [failedThreads],
  );
  // Pinned Code rows have their own checkout details on Home.
  const pinnableThreads = useMemo(
    () =>
      workingNowThreads.filter(
        ({ mode, thread }) => mode !== THREAD_ROUTE.checkout && thread.pinned === true,
      ),
    [workingNowThreads],
  );
  // When each listed thread last moved: every page that ages a thread reads it.
  const listedThreadActivity = useMemo(
    () =>
      new Map(
        [
          ...navigationModel.markedFolderlessThreadNavigation,
          ...navigationModel.folderProjectThreads,
          ...navigationModel.checkoutProjectThreads,
        ].flatMap(({ threadId, updatedAt }) =>
          updatedAt === undefined ? [] : [[threadId, updatedAt] as const],
        ),
      ),
    [navigationModel],
  );
  // Every Project, archived ones too: a grant outlives the Project's listing.
  const projectNamesById = useMemo(
    () => projectNamesWithNoProject(projectController.allProjects),
    [projectController.allProjects],
  );
  const workingNowProjectNames = useMemo(
    () =>
      projectNamesWithNoProject(
        projectController.allProjects.filter(
          (project) => project.lifecycle === "active" && searchableModes.includes(project.type),
        ),
      ),
    [projectController.allProjects, searchableModes],
  );
  // The threads waiting for review, by the one predicate every count of them
  // reads, so the page and a number cannot disagree.
  const reviewEntries = useMemo(
    () =>
      buildReviewEntries({
        threads: workingNowThreads,
        projectNames: workingNowProjectNames,
        unfiledLabel: "No Project",
      }),
    [workingNowProjectNames, workingNowThreads],
  );
  const reviewSource = useMemo(
    () =>
      createReviewSource({
        [THREAD_ROUTE.checkout]: checkoutThreadClient,
        [THREAD_ROUTE.folder]: folderThreadClient,
        folderTurns: folderTurnClient,
        [THREAD_ROUTE.text]: folderlessThreadClient,
        finishedReceipts: finishedReceiptClient,
      }),
    [
      folderlessThreadClient,
      checkoutThreadClient,
      finishedReceiptClient,
      folderThreadClient,
      folderTurnClient,
    ],
  );
  const workingNowProviders = useMemo(
    () =>
      new Map(
        providerController.instances.map((instance) => [
          String(instance.id),
          { displayName: instance.displayName, driverKind: instance.driverKind },
        ]),
      ),
    [providerController.instances],
  );
  const { pinThreadInPane, selectThread } = threadPaneActions({
    controller,
    closeWorkspaceReaders,
    rows: {
      [THREAD_ROUTE.text]:
        folderlessThreadController.status === "ready" ? folderlessThreadController.navigation : [],
      [THREAD_ROUTE.checkout]: checkoutThreadController.navigation,
      [THREAD_ROUTE.folder]: folderThreadNavigation.navigation,
    },
    wakeIfDue: {
      [THREAD_ROUTE.text](threadId) {
        if (
          navigationModel.markedFolderlessThreadNavigation.find((row) => row.threadId === threadId)
            ?.woke
        )
          void folderlessThreadController.wakeThread(decodeThreadId(threadId));
      },
      [THREAD_ROUTE.checkout](threadId) {
        if (navigationModel.checkoutProjectThreads.find((row) => row.threadId === threadId)?.woke)
          void checkoutThreadController.wakeThread(decodeThreadId(threadId));
      },
      [THREAD_ROUTE.folder]: wakeFolderThreadIfDue,
    },
    readIfInFront: {
      [THREAD_ROUTE.text](threadId) {
        if (activeFolderlessThreadId !== undefined && String(activeFolderlessThreadId) === threadId)
          folderlessThreadController.markThreadRead(activeFolderlessThreadId);
      },
      [THREAD_ROUTE.checkout](threadId) {
        if (activeCheckoutThreadId !== undefined && String(activeCheckoutThreadId) === threadId)
          markCheckoutThreadRead(activeCheckoutThreadId);
      },
      [THREAD_ROUTE.folder](threadId) {
        if (activeFolderThreadId !== undefined && String(activeFolderThreadId) === threadId)
          folderThreadNavigation.markThreadRead(threadId);
      },
    },
  });
  function expandMenuBarNavigator() {
    navigatorWindow.close();
    void props.hostBridge?.showMenuBarWindow?.();
    if (document.documentElement.dataset["octantDialogOpen"] !== undefined) return;
    closeOpenMenus();
    setSidebarDrawerOpen(false);
    setUsageOpen(false);
    openNavigatorHere();
  }
  useMenuBarThread({
    bridge: props.hostBridge,
    ready: controller.status === "ready",
    navigatorStatus: navigatorAvailable ? botStatus(navigatorRail.activity) : "unsupported",
    open: readsWait ? undefined : replyDetailThread,
    recents: {
      focused: hostWindowActive,
      threads: workingNowThreads,
      projectNames: workingNowProjectNames,
    },
    loading: {
      [THREAD_ROUTE.text]:
        folderlessSearchEnabled &&
        (folderlessThreadController.status === "loading" ||
          folderlessThreadController.status === "disconnected"),
      [THREAD_ROUTE.checkout]:
        checkoutThreadController.status === "loading" ||
        checkoutThreadController.status === "disconnected",
      [THREAD_ROUTE.folder]: workSearchEnabled && folderThreadNavigation.status === "loading",
    },
    onSelect: (target) => {
      // A native menu pick counts as a launch choice even though no pointer
      // or key event reached this window. A later list must not open Home over it.
      launchDecided.current = true;
      if ("destination" in target) {
        if (target.destination === "quick-navigator" || target.destination === "navigator") {
          if (
            target.destination === "quick-navigator" &&
            document.documentElement.dataset["octantDialogOpen"] === undefined &&
            navigatorWindow.open()
          )
            return;
          expandMenuBarNavigator();
          return;
        }
        // As with the app's Settings shortcut, a dialog keeps the keyboard.
        if (document.documentElement.dataset["octantDialogOpen"] !== undefined) return;
        if (target.destination === "providers") {
          void openSettings({ section: "providers" });
          return;
        }
        closeOpenMenus();
        setSidebarDrawerOpen(false);
        if (target.destination === "search-threads") {
          openThreadSearch();
          return;
        }
      }
      if ("threadId" in target) {
        const listed =
          target.mode === THREAD_ROUTE.text
            ? folderlessThreadController.status === "ready" &&
              folderlessThreadController.navigation.some(
                (thread) => thread.threadId === target.threadId,
              )
            : windowListsThread(target.mode, target.threadId);
        if (!listed) {
          setWindowNotice(couldNot("open the thread", "This window no longer lists that thread."));
          return;
        }
      }
      // Zen and Usage cover both a thread and the Inbox.
      if (zen.active) zen.exitZen();
      setUsageOpen(false);
      if ("destination" in target) openInbox();
      else selectThread(target.mode, target.threadId);
    },
  });

  function mergeProjectPullRequest(
    method: CodeProjectPullRequestMergeMethod,
    headSha: string,
  ): Promise<CodeProjectPullRequestMergeOutcome> {
    const selected = selectedProjectPullRequest;
    const merge = checkoutThreadClient.mergeProjectPullRequest;
    if (selected === undefined || merge === undefined || headSha === "") {
      return Promise.resolve({ status: "unavailable", reason: "unavailable" });
    }
    // The confirming merge click is the person's confirmation of this head and of
    // the required checks; the host verifies both before it merges.
    return merge({ ...selected, method, headSha, confirmed: true });
  }

  const rootLinkActions = useMemo(
    () => ({ openExternal: (url: string) => openExternalUrl(props.hostBridge, url) }),
    [props.hostBridge],
  );
  const terminalApplications = controller.settings?.openInApplications;
  const terminalOpeners = useMemo<TerminalOpenerInputs>(
    () => ({
      hostBridge: props.hostBridge,
      applications:
        terminalApplications === undefined
          ? DEFAULT_OPEN_IN_APPLICATIONS
          : knownOpenInApplications(terminalApplications),
      serverUrl: props.launch.serverUrl,
      windowCapability: props.projectWindowCapability,
      openPreview: openShellPreview,
    }),
    [
      openShellPreview,
      props.hostBridge,
      props.launch.serverUrl,
      props.projectWindowCapability,
      terminalApplications,
    ],
  );

  // Choosing a thread or destination from the phone drawer is the reason it
  // was opened; the page it chose should be what the person sees next. The
  // surface is keyed by its id, not its title: two untitled threads share one.
  const drawerDestination = [
    activeMode,
    controller.workspace === undefined
      ? ""
      : String(
          findWorkspacePane(
            controller.workspace.layouts[activeMode],
            controller.workspace.activePaneIds[activeMode],
          )?.surface.id ?? "",
        ),
    searchOpen,
    pageKey,
    selectedProjectTabId ?? "",
    controller.settingsOpen,
  ].join(":");
  const lastDrawerDestination = useRef(drawerDestination);
  useEffect(() => {
    if (lastDrawerDestination.current === drawerDestination) return;
    lastDrawerDestination.current = drawerDestination;
    setSidebarDrawerOpen(false);
  }, [drawerDestination]);

  const appleProjectPath = simulatorPaneRequest?.projectPath ?? appleProjects[0]?.projectPath;

  // Every action a surface can ask of the shell, each with one identity for
  // the life of the shell; see `useStableActions`. An entry that names a
  // controller method hands that method over as it is.
  const threadDirection = threadDirectionActions({
    controller: checkoutThreadController,
    say: setWindowNotice,
  });
  const actions = useStableActions((): ShellActions => ({
    activateContentTab: controller.activateContentTab,
    activatePane: controller.activatePane,
    addDockTab,
    addZenBrowser,
    addZenProjectTerminal,
    addZenTerminal,
    aimDraftAtThisComputer,
    archiveFolderlessThread: folderlessThreadController.archiveThread,
    archiveCheckoutThread: checkoutThreadController.archiveThread,
    restoreFolderlessThread: folderlessThreadController.restoreThread,
    restoreCheckoutThread: checkoutThreadController.restoreThread,
    restoreArchivedThread: (entry, onUndone) => restoreArchivedThread(actions, entry, onUndone),
    clearFocus: controller.clearFocus,
    closeBottomPanel,
    closeBottomPanelTab,
    closeContentTab: controller.closeContentTab,
    keepThreadTab: controller.keepThreadTab,
    arrangeSideBySide: controller.arrangeSideBySide,
    closeDock,
    closeDockTab,
    closeToolTab,
    closePane: controller.closePane,
    closeWorkspaceReaders,
    commitSplitResize: controller.commitSplitResize,
    completeFolderlessThread: folderlessThreadController.completeThread,
    completeCodeFollowUp: checkoutThreadController.completeFollowUp,
    completeCheckoutThread: checkoutThreadController.completeThread,
    createFolderlessThread,
    createProject: projectController.create,
    dismissCrossContextOffer: controller.dismissCrossContextOffer,
    ensureDefaultProject: projectController.ensureDefault,
    enterZen: zen.enterZen,
    focusPane: controller.focusPane,
    handleCreateMemoryProjectThread,
    handleDraftCreateCheckoutThread,
    handleDraftCreateThread,
    handleSelectCreateHost: chooseDraftComputer,
    setCoordinatorFilter: (active) => {
      const next = reconcileCoordinatorFilterChange(
        { onlyCoordinators: coordinatorFilter, visibility: coordinatorVisibility },
        { kind: "only-coordinators", active },
      );
      setCoordinatorFilter(next.onlyCoordinators);
      writeCoordinatorFilter(next.onlyCoordinators, globalThis.sessionStorage);
      setCoordinatorVisibility(next.visibility);
      writeSidebarCoordinatorVisibility(next.visibility, globalThis.localStorage);
    },
    setShowProjectConversations: (shown) => {
      const next = reconcileCoordinatorFilterChange(
        { onlyCoordinators: coordinatorFilter, visibility: coordinatorVisibility },
        { kind: "project-conversations", shown },
      );
      setCoordinatorVisibility(next.visibility);
      writeSidebarCoordinatorVisibility(next.visibility, globalThis.localStorage);
    },
    setShowNamedCoordinators: (shown) => {
      const next = reconcileCoordinatorFilterChange(
        { onlyCoordinators: coordinatorFilter, visibility: coordinatorVisibility },
        { kind: "named-coordinators", shown },
      );
      setCoordinatorVisibility(next.visibility);
      writeSidebarCoordinatorVisibility(next.visibility, globalThis.localStorage);
    },
    setShowWorkersInSidebar: (sidebar) => {
      const existing = checkoutThreadController.bootstrap?.settings;
      if (existing === undefined) return;
      const current = existing.coordinatorWorkerListing ?? WORKERS_UNLISTED;
      void checkoutThreadController.updateSettings({
        defaultExecutionPolicy: existing.defaultExecutionPolicy,
        defaultPermissionPersistence: existing.defaultPermissionPersistence,
        coordinatorWorkerListing: { ...current, sidebar },
      });
    },
    resetCoordinatorFilters: () => {
      const next = reconcileCoordinatorFilterChange(
        { onlyCoordinators: coordinatorFilter, visibility: coordinatorVisibility },
        { kind: "reset" },
      );
      setCoordinatorFilter(next.onlyCoordinators);
      writeCoordinatorFilter(next.onlyCoordinators, globalThis.sessionStorage);
      setCoordinatorVisibility(next.visibility);
      writeSidebarCoordinatorVisibility(next.visibility, globalThis.localStorage);
    },
    loadCodeBoard,
    markFolderlessThreadRead: folderlessThreadController.markThreadRead,
    markCodeFollowUp: checkoutThreadController.markFollowUp,
    markCheckoutThreadRead: checkoutThreadController.markThreadRead,
    markFolderThreadRead: folderThreadNavigation.markThreadRead,
    markFolderThreadUnread: folderThreadNavigation.markThreadUnread,
    mergeProjectPullRequest,
    moveCheckoutThread: (threadId, projectId, options) => {
      // A follow-up started through the thread's own slot is scoped in
      // that slot's controller — only it names the exact running operation
      // a Stop and move may end. The window controller stays the route for
      // a first turn it owns; its own scoped-turn check refuses a stop it
      // cannot name, so a successor or an unscoped turn is never cancelled
      // by accident.
      const slot = checkoutThreadControllers.get(threadId);
      return (slot ?? checkoutThreadController).moveThread(threadId, projectId, options);
    },
    requestMoveToProject: setMoveRequest,
    requestPromoteScratchProject: setPromoteScratchRequest,
    moveProject: projectController.move,
    noteCanvasReferences,
    noteHandedOffDocument,
    onComputerUseSessionChange,
    openAgentsCenter,
    openArchive,
    openArchivedThread,
    openThreadRecord,
    openArtifactLibrary,
    startArtifact,
    openAutomationCenter,
    openRoutine,
    openBottomTool,
    openCanvas: controller.openCanvas,
    openCanvasInSidebar,
    openThread: controller.openThread,
    openCodeSurface: controller.openCodeSurface,
    openCodeWorkerBeside: controller.openCodeWorkerBeside,
    openCreatedFollowUp,
    openCrossContextInNewWindow: controller.openCrossContextInNewWindow,
    openDockTab,
    openDraftInActiveProject,
    openDraftInProject: async (projectId, options) => {
      await openDraftInProject(projectId, options);
    },
    openCoordinatorDraftInProject,
    coordinateDraft: (projectId) => {
      setPendingDraftCoordinator(projectId);
      // A draft can stand in the Project its pane was in without anyone having
      // chosen it. The draft is kept, listed and resumed by the choice.
      setDraftProjectSelection((current) => ({ ...current, code: projectId }));
    },
    cancelCoordinatorDraft: () => {
      setPendingDraftCoordinator(undefined);
      setPendingDraftCoordinatorChoices({});
    },
    setCoordinatorDraftChoices: setPendingDraftCoordinatorChoices,
    openDraftThread: controller.openDraftThread,
    openGithubIssues,
    openImageLibrary,
    openHome,
    openInbox,
    openDecisions,
    openTodos,
    openLinearIssues,
    openLinkInApp,
    openLinkedProjectPullRequestThread,
    openNavigator,
    openPreview: controller.openPreview,
    openProject: controller.openProject,
    openProjectContextHealth,
    openProjectCreate,
    openProjectPullRequestThread,
    openProjects,
    openPullRequests,
    openReview,
    openReviewForThread,
    openCitedFileForThread,
    openRunningService,
    moveDraftToProject,
    openSavedNewThreadDraft,
    startBlankDraft,
    openSelectedProject,
    openSettings,
    openSideChat: controller.openSideChat,
    openSidebarList,
    openSkillsSettings,
    openSubagent,
    openSubagentInAgents: openSubagentInDock,
    reviewSubagentChanges,
    openSubagentRequest,
    openSurface: controller.openSurface,
    openThreadBoard,
    openThreadSearch,
    openSearchResult: openSearchHit,
    openThreadBrowser: controller.openThreadBrowser,
    openThreadBrowserPage,
    openLocalDocument,
    persistBottomPanelPresentation,
    pinThreadInPane,
    pinCheckoutThread: (threadId, pinned) =>
      threadRestRowActions(actions)[THREAD_ROUTE.checkout].onPinThread?.(threadId, pinned),
    setCheckoutThreadPin: checkoutThreadController.setThreadPin,
    setFolderlessThreadPin: folderlessThreadController.setThreadPin,
    previewSplitResize: controller.previewSplitResize,
    recoverZen: zen.recoverZen,
    refuseUnlessCreatableDestination,
    addProjectExtraFolder: projectController.addExtraFolder,
    removeProjectExtraFolder: projectController.removeExtraFolder,
    relinkProject: projectController.relink,
    renameCheckoutThread,
    renameProject: projectController.rename,
    reopenFolderlessThread: folderlessThreadController.reopenThread,
    restoreCheckoutThreadDoneMark: checkoutThreadController.restoreThreadDoneMark,
    reopenCheckoutThread: checkoutThreadController.reopenThread,
    resetNewTaskDraft,
    retryFolderlessTurn: () => void folderlessThreadController.retry(),
    retryCode: () => void checkoutThreadController.retry(),
    retryProjects: () => projectController.retry(),
    retryWork: () => void folderThreadNavigation.refresh(),
    revealBrowserActivity: controller.revealBrowserActivity,
    runWorkRestCommand,
    searchEveryThread,
    searchThreads: searchSidebarThreads,
    selectThread,
    selectDockTab,
    moveDockTab,
    showDockPagesSideBySide,
    showDockTabAlone,
    showDockTabBeside,
    resizeDockSplit,
    chooseDockTool,
    selectProjectPullRequest,
    selectProjectPullRequestIdentity,
    unlinkThreadPullRequest: checkoutThreadController.unlinkPullRequest,
    sendBackFolderlessTurn: folderlessThreadController.sendBackTurn,
    sendBackCheckoutTurn: checkoutThreadController.sendBackTurn,
    sendPullRequestLineNotes: checkoutThreadController.sendPullRequestLineNotes,
    setAgentsCenterOpen,
    setArtifactLibraryOpen,
    setAutomationCenterOpen,
    setThreadBoardOpen,
    setNewThreadWorkspace: projectController.setNewThreadWorkspace,
    setCodePullRequestBackgroundRefresh: projectController.setCodePullRequestBackgroundRefresh,
    setCodeAgentMerge: projectController.setCodeAgentMerge,
    setCodeAgentPullRequestComments: projectController.setCodeAgentPullRequestComments,
    setCodeAgentDefaultBranchPush: projectController.setCodeAgentDefaultBranchPush,
    setCodeAgentOwnBranchReplace: projectController.setCodeAgentOwnBranchReplace,
    setCodeIssueUpdates: projectController.setCodeIssueUpdates,
    setCodePullRequestsOpen,
    setDockSidecarsByThread,
    setDockStatesByThread,
    setDraftError,
    setDraftModelId: setDraftModelIdForMode,
    setDraftPendingMessage,
    setDraftProjectSelection,
    setDraftProviderInstanceId: setDraftProviderInstanceIdForMode,
    setEnvironmentSelection,
    setFallbackDockState,
    setGithubIssuesOpen,
    setImageLibraryOpen,
    setInboxOpen,
    setTodosOpen,
    setLinearIssuesOpen,
    setPendingDraftBranch,
    setPendingDraftPrompt,
    setPendingIssue,
    setPendingCreateFrom,
    setPendingUsageFilter,
    setPreviewBottomPanelHeight,
    setPreviewContextWidth,
    setDockWidthChosen,
    setProjectArchived: projectController.setArchived,
    askToArchiveProject: setArchiveProjectId,
    setProjectColor: projectController.setColor,
    setProjectProviderPolicy: projectController.setProviderPolicy,
    setProjectCrossProjectThreadReads: projectController.setCrossProjectThreadReads,
    setProjectNativeProviders: projectController.setNativeProviders,
    setProjectPermissionMode: projectController.setCodePermissionMode,
    setProjectAccessLimit: projectController.setAccessLimit,
    setProjectAutoReviewer: projectController.setCodeAutoReviewer,
    setProjectAgentMemoryWrites: projectController.setAgentMemoryWrites,
    askAgainForProjectGeneration: projectController.askAgainForGeneration,
    setProjectBrandKit: projectController.setBrandKit,
    setProjectDesignSystem: projectController.setDesignSystem,
    setProjectGithubProfile: projectController.setGithubProfile,
    setProjectLinearTarget: projectController.setLinearTarget,
    setProjectDesktopRecipe: projectController.setDesktopRecipe,
    setProjectActions: projectController.setActions,
    setProjectHooks: projectController.setHooks,
    setProjectWorkStatusFile: projectController.setWorkStatusFile,
    setProjectOwnToolchain: projectController.setCodeOwnToolchain,
    setProjectWorkDeveloperTools: projectController.setWorkDeveloperTools,
    setRailPlaceholder,
    setRequestedAgentReview,
    setRequestedAgentView,
    setReviewOpen,
    setSelectedProjectPullRequest,
    setWindowNotice,
    setUsageOpen,
    setFolderComposerSelection,
    setCheckoutThreadCoordinator: checkoutThreadController.setThreadCoordinator,
    editCheckoutThreadCoordinatorBounds: setCoordinatorBoundsThreadId,
    editCheckoutThreadCoordinatorPlaces: setCoordinatorPlacesThreadId,
    reviewCheckoutThreadDirection: setThreadDirectionRequest,
    handBackCheckoutThreads: (threadIds) => threadDirection.handBack(threadIds),
    setCheckoutThreadCoordinatorWake: checkoutThreadController.setThreadCoordinatorWake,
    setCheckoutThreadMessageWake: checkoutThreadController.setThreadMessageWake,
    setCheckoutThreadAutoSettle: checkoutThreadController.setThreadAutoSettle,
    setFolderlessThreadAutoSettle: folderlessThreadController.setThreadAutoSettle,
    setCheckoutThreadRestartContinuation: checkoutThreadController.setThreadRestartContinuation,
    setFolderlessThreadRestartContinuation: folderlessThreadController.setThreadRestartContinuation,
    snoozeFolderlessThread: folderlessThreadController.snoozeThread,
    snoozeCheckoutThread: checkoutThreadController.snoozeThread,
    loadPendingChecks: checkoutThreadController.loadPendingChecks,
    spendRevealTurn,
    splitPane: controller.splitPane,
    startNewThread,
    startNewThreadDraft,
    toggleDock,
    toggleDockTool,
    toggleBottomPanel,
    runDockToolMenu,
    moveBottomToolToSide,
    minimizeBrowserToPictureInPicture,
    minimizeBottomBrowserToPictureInPicture,
    touchMemoryRevision: projectController.touchMemoryRevision,
    threadRestRow,
    threadInFront: () => replyDetailThread?.threadId,
    tryWorkRestCommand,
    updateSettings: controller.updateSettings,
    viewAllMemoryProjectThreads,
    wakeFolderlessThread: folderlessThreadController.wakeThread,
    wakeCheckoutThread: checkoutThreadController.wakeThread,
  }));
  const agentsProposeGroups =
    (presentedShellSettings ?? controller.settings)?.threadFoldersAgentProposalsEnabled !== false;
  const ownGroups = useMemo(
    () => ({
      controller: threadGroups,
      agentProposalsEnabled: agentsProposeGroups,
      ...(navigatorAvailable ? { onAskAgentToOrganize: () => actions.openNavigator() } : {}),
      onTurnOn: () => void actions.updateSettings({ threadFoldersEnabled: true }),
      onNewGroup: makeThreadGroup,
    }),
    [actions, agentsProposeGroups, makeThreadGroup, navigatorAvailable, threadGroups],
  );

  // The sidebar is memoized, so its Drafts keep one identity while the shell
  // renders again for a streamed event.
  // Welcome and a restored pane can already name a Project before the person
  // has used the picker. Keep it with their words when they leave.
  const inheritedProjectId =
    activePaneSurface?.kind === "draft-thread"
      ? activePaneSurface.projectId
      : activePaneSurface?.kind === "welcome" && activeMode !== THREAD_ROUTE.text
        ? (controller.workspace?.contextByMode[activeMode].projectId ?? undefined)
        : undefined;
  const inheritedProject =
    inheritedProjectId === undefined
      ? undefined
      : projectController.allProjects.find((project) => project.id === inheritedProjectId);
  const draftSelection = draftProjectSelection[activeMode];
  const openDraftProjectId =
    draftSelection ?? (isScratchProject(inheritedProject) ? undefined : inheritedProjectId);
  useEffect(() => {
    if (draftSelection !== undefined || openDraftProjectId === undefined) return;
    const remember = () => {
      if (!newThreadDraftHasContent(newTaskDrafts, activeMode)) return;
      setDraftProjectSelection((current) =>
        current[activeMode] !== undefined
          ? current
          : { ...current, [activeMode]: openDraftProjectId },
      );
    };
    remember();
    return newTaskDrafts.subscribe(remember);
  }, [activeMode, draftSelection, newTaskDrafts, openDraftProjectId]);
  const hasCoordinatorDraft =
    pendingDraftCoordinator !== undefined &&
    pendingDraftCoordinator === draftProjectSelection[THREAD_ROUTE.checkout];
  const allProjects = projectController.allProjects;
  const sidebarDrafts = useMemo(
    () => (
      <Suspense fallback={null}>
        <SidebarDrafts
          key={activeMode}
          drafts={newTaskDrafts}
          host={String(LOCAL_HOST_ID)}
          mode={activeMode}
          onDiscardOpen={() => void actions.resetNewTaskDraft(activeMode, undefined, "discarded")}
          onOpenDraft={() => actions.startNewThreadDraft(activeMode, hasCoordinatorDraft)}
          onOpenSaved={actions.openSavedNewThreadDraft}
          onNewDraft={() => actions.startBlankDraft(activeMode)}
          openProjectId={openDraftProjectId === undefined ? undefined : String(openDraftProjectId)}
          projectName={(projectId) =>
            allProjects.find((project) => String(project.id) === projectId)?.name
          }
        />
      </Suspense>
    ),
    [actions, activeMode, allProjects, hasCoordinatorDraft, newTaskDrafts, openDraftProjectId],
  );

  const dockReferences = useDockReferences({
    actions,
    pullRequests: dockPullRequests,
    projectId: dockThreadProjectId,
    repository: dockThreadRepository,
  });

  // Work and Code start screens share one shape: tiles, then the card area.
  // Code reads the host's activity line off the board; Work has no board card to
  // read, so its rows come from the navigation rows that already say a turn is
  // executing. Work counts its text and folder threads together, as its list does.
  const workingNowHost =
    props.hostBridge === undefined
      ? remoteHostLabel(props.launch.serverUrl, localHost?.displayName)
      : undefined;
  // What moves the pending-request read: a thread raising or clearing a
  // question journals on its own mode's navigation topic, and an ask a host
  // service holds (a tool approval, a proposal, a Browser ask) moves the
  // tool-approvals topic when it starts or stops waiting.
  const pendingRequestFeedRevision =
    machineChanges.navigation[THREAD_ROUTE.text] +
    machineChanges.navigation[THREAD_ROUTE.folder] +
    machineChanges.navigation[THREAD_ROUTE.checkout] +
    machineChanges.toolApprovals;
  const needsYouProjectClient = projectController.client;
  const needsYouAskClients = useMemo(
    () => ({
      extensionClient,
      projectClient: needsYouProjectClient,
    }),
    [extensionClient, needsYouProjectClient],
  );
  // The sidebar answers a waiting thread's approval through the same clients
  // the thread view and the Needs you card answer through; it adds no route,
  // and it lists from the window's read rather than a read of its own.
  const sidebarTextRevision = machineChanges.navigation[THREAD_ROUTE.text];
  const sidebarPendingRequests = useMemo(
    () =>
      pendingRequestClient === undefined
        ? undefined
        : {
            answerClients: {
              folderlessThreadClient,
              checkoutThreadClient,
              pendingRequestClient,
              workRequestClient,
              folderTurnClient,
            },
            textRevision: sidebarTextRevision,
            now: snoozeClockNow.getTime(),
            shared: windowPendingRequestRead,
          },
    [
      folderlessThreadClient,
      checkoutThreadClient,
      pendingRequestClient,
      sidebarTextRevision,
      snoozeClockNow,
      windowPendingRequestRead,
      workRequestClient,
      folderTurnClient,
    ],
  );
  // Held by identity, so the reader pages bail out of a window render that
  // changed nothing Home reads; Home builds its cards from it only while open.
  // Home's line of counts says the rail's own numbers, so the two never disagree.
  const threadCounts = useMemo(
    (): HomeThreadCounts => ({
      needYou: inboxCount,
      includesNonThreads: nonThreadInboxCount > 0,
      working: runningThreadCount,
      failed: failedThreads.length,
      finished: finishedThreads.length,
    }),
    [failedThreads, finishedThreads, runningThreadCount, inboxCount, nonThreadInboxCount],
  );
  const homeActiveCodeProjects = useMemo(
    () =>
      allProjects.filter(
        (
          project,
        ): project is Extract<ProjectSummary, { readonly type: typeof THREAD_ROUTE.checkout }> =>
          project.type === THREAD_ROUTE.checkout && project.lifecycle === "active",
      ),
    [allProjects],
  );
  const homeSources = useRetainedRecord<HomeSources>({
    routineClient: launchedClients.automationClient,
    onOpenRoutine: actions.openRoutine,
    actions,
    activeMode,
    allProjectNames: projectNamesById,
    threadBoardAvailable,
    activePaneId,
    agentRunClient,
    browserAutomationClient,
    canvasClient,
    folderlessThreadClient,
    codeCheckouts: checkoutThreadController.bootstrap?.checkouts ?? NO_CODE_CHECKOUTS,
    checkoutThreadClient,
    checkoutThreadNavigation: checkoutThreadController.navigation,
    checkoutThreadNavigationRevision: machineChanges.navigation[THREAD_ROUTE.checkout],
    folderThreadNavigationRevision: machineChanges.navigation[THREAD_ROUTE.folder],
    sidebarListsThreads: !presentedSidebarCollapsed,
    checkoutProjects: homeActiveCodeProjects,
    checkoutThreads: checkoutThreadController.bootstrap?.threads ?? NO_CHECKOUT_THREADS,
    counts: threadCounts,
    feedRevision: pendingRequestFeedRevision,
    computerSnapshots,
    ...(githubPluginEffective ? { githubClient } : {}),
    ...(projectCreateGithub?.cloneClient === undefined
      ? {}
      : { githubCloneClient: projectCreateGithub.cloneClient }),
    githubPullRequestCapability,
    githubRepositoryCatalogueCapability,
    githubPluginEffective: firstPartyPluginsEffective.get("github-integration") === true,
    hostFederationTransports,
    hostResourceClient,
    isDesktop: props.hostBridge !== undefined,
    windowCapability: props.projectWindowCapability,
    loadCodeBoard,
    loadWorkBoard: controller.settings?.folderThreadsEnabled === true ? loadWorkBoard : undefined,
    needsYouAskClients,
    otherComputerAsks,
    pairedWaiting,
    unlistedWaiting,
    pairedRequestsUnavailable: pairedFailures.length > 0,
    onOpenOtherComputerAsk: openPairedComputerThreadLatest,
    now: snoozeClockNow.getTime(),
    onOpenExternal: rootLinkActions.openExternal,
    openRunningServiceLive,
    forwardRunningServicePort,
    pendingRequestClient,
    pendingRequestRead: windowPendingRequestRead,
    remoteRunningServicesClient,
    runningServicesClient,
    runningServicesRemoteHost,
    serverUrl: props.launch.serverUrl,
    settings: controller.settings,
    usageClient,
    workingNowHost,
    workingNowProjectNames,
    workingNowProviders,
    workingNowThreads,
    failedThreads,
    finishedThreads,
    pinnableThreads,
    workRequestClient,
    folderTurnClient,
    workspace: controller.workspace,
  });

  const homePinning = useHomePinningPort({
    customization: controller.settings?.homeCards,
    onCustomizationChange: (next) => void actions.updateSettings({ homeCards: next }),
  });

  // Derived before the loading and recovery returns below: the window history
  // is a hook, and it must run on every render.
  // Readers hide unrelated thread tools. Selecting a pull request explicitly
  // opens its Review beside that list, so the detail must remain visible.
  const dockSplit = splitEnvironmentCard(displayedDockState);
  // While the panel is held back the dock is on screen only as Environment's
  // card: a thread with no card open shows nothing of it.
  const dockDrawn =
    dockOpen &&
    (!pageOpen || (codePullRequestsOpen && projectPullRequestReviewOpen)) &&
    !(panelHeld && dockSplit.environmentTabId === undefined);
  // Settings covers the panels as it covers the threads: they take no room and
  // are out of sight, and their tools and what was typed there stay.
  const dockPresentedOpen = dockDrawn && !controller.settingsOpen;
  const dockEnvironmentOpen = dockSplit.environmentTabId !== undefined;
  // Whether the panel's own column shows, not Environment's card alone. It
  // holds its thread's Browser as a tab whatever tool is in front, so the
  // thread floats a picture-in-picture only while this is false.
  const sidePanelShown =
    dockDrawn &&
    !panelHeld &&
    !(dockEnvironmentOpen && (isNarrow || (dockSplit.toolTabIds.length === 0 && !emptyPanelAsked)));
  // Each thread's Browser pages for its picture-in-picture cards, without the
  // thread whose panel is on screen. The list keeps its identity while no page
  // changes, so a tab choice or a split drag re-renders no thread pane.
  const keptThreadBrowserPages = useRef<ThreadBrowserPages>(undefined);
  const browserPagesShown = sidePanelShown ? dockThreadKey : undefined;
  const threadBrowserPages = useMemo(() => {
    const next = threadBrowserPagesOf(
      dockStatesByThread,
      browserPagesShown,
      keptThreadBrowserPages.current,
    );
    keptThreadBrowserPages.current = next;
    return next;
  }, [browserPagesShown, dockStatesByThread]);
  // An existing column can lend its space to inspection. A hidden panel
  // stays hidden, and inspection never opens a modal sheet.
  const dockColumnOpen = sidePanelShown && !controller.settingsOpen;
  // Maximize covers the thread column and the bottom panel with the side panel
  // (maintainer decision, 2026-12-10). It belongs to the thread it was asked on
  // and is never stored: hiding the panel, choosing another thread or a reader,
  // closing the last tool or a narrow window each end it, so the next time the
  // panel shows it is beside the thread as before.
  // Keyed like `emptyPanelAsked`: a panel with no thread (a standalone tab) is "".
  const [sidePanelMaximizedFor, setSidePanelMaximizedFor] = useState<string>();
  const maximizeKey = dockThreadKey ?? "";
  const sidePanelMaximizable =
    !isNarrow && !readerOpen && dockColumnOpen && dockSplit.toolTabIds.length > 0;
  const sidePanelMaximized =
    sidePanelMaximizable &&
    sidePanelMaximizedFor !== undefined &&
    sidePanelMaximizedFor === maximizeKey;
  const decisionCoordinators = useMemo(
    () => coordinatorTitleByWorker(checkoutThreadController.navigation),
    [checkoutThreadController.navigation],
  );
  const decisionAccess = useMemo(
    () =>
      pendingRequestClient === undefined
        ? undefined
        : createDecisionAccess(
            {
              answerClients: {
                folderlessThreadClient,
                checkoutThreadClient,
                workRequestClient,
                folderTurnClient,
              },
              askClients: needsYouAskClients,
              coordinatorTitles: decisionCoordinators,
              feedRevision: decisionRevision,
              now: snoozeClockNow.getTime(),
              pendingRequestClient,
              projectNames: workingNowProjectNames,
              settings: pendingRequestSettingsKey,
              workspace: pendingRequestWorkspaceKey,
              shared: decisionRead,
            },
            actions,
            isNarrow || sidePanelMaximized,
            {
              asks: otherComputerAsks,
              onOpen: openPairedComputerThreadLatest,
              failures: pairedFailures,
              retry: retryPaired,
              waiting: pairedWaiting,
            },
          ),
    [
      actions,
      folderlessThreadClient,
      checkoutThreadClient,
      decisionCoordinators,
      otherComputerAsks,
      pairedFailures,
      retryPaired,
      pairedWaiting,
      openPairedComputerThreadLatest,
      decisionRead,
      decisionRevision,
      isNarrow,
      needsYouAskClients,
      pendingRequestClient,
      pendingRequestSettingsKey,
      pendingRequestWorkspaceKey,
      sidePanelMaximized,
      snoozeClockNow,
      workingNowProjectNames,
      workRequestClient,
      folderTurnClient,
    ],
  );
  const decisionSubject =
    decisionAccess !== undefined &&
    dockThreadKey !== undefined &&
    dockThreadId !== undefined &&
    dockThreadHostId !== undefined &&
    dockToolSurfaces.some((surface) => surface.id === "decisions")
      ? { mode: activeMode, threadId: String(dockThreadId), hostId: dockThreadHostId }
      : undefined;
  useEffect(() => {
    // Under Settings the panel is only out of sight, and comes back as it was.
    if (controller.settingsOpen) return;
    if (sidePanelMaximizedFor !== undefined && !sidePanelMaximized) {
      setSidePanelMaximizedFor(undefined);
    }
  }, [controller.settingsOpen, sidePanelMaximized, sidePanelMaximizedFor]);
  // Cancel the handoff if the panel closes or becomes a sheet before its bar loads.
  useEffect(() => {
    if (!dockColumnOpen || isNarrow) dockToggleHeldFocus.current = false;
  }, [dockColumnOpen, isNarrow]);
  // The row of tool buttons at the sheet's corner. A tile resize rebuilds the dock
  // presentation but changes nothing a button shows, so the model is kept by
  // value: the memoised chrome re-renders only when a button's state changes.
  // Chat offers Decisions and any task list without forcing the dock open.
  const dockOffersFolderlessTools =
    activeMode === THREAD_ROUTE.text &&
    dockThreadId !== undefined &&
    (dockThreadShowsTasks || pendingRequestClient !== undefined) &&
    !startScreenActive;
  const dockToolButtonsKey = JSON.stringify(
    dockAvailable || dockOffersFolderlessTools
      ? buildDockToolButtons({
          surfaces: dockToolSurfaces,
          unavailable: Object.fromEntries(
            dockToolSurfaces.flatMap((surface) => {
              const reason = dockToolUnavailableReason(
                surface.id,
                { hasAppleSimulator: dockHasAppleSimulator },
                activeProjectId !== undefined,
              );
              return reason === undefined ? [] : [[surface.id, reason]];
            }),
          ),
          tabs: displayedDockState.tabs.map((tab) => ({ id: tab.id, surface: tab.surface })),
          shownTabIds: dockShownTabs.map((tab) => tab.id),
          activeTabId: displayedDockState.active,
          dockOpen,
          narrow: isNarrow,
          dockPresentedOpen,
          panelShown: dockColumnOpen,
          bottomHeld: bottomHeldSurfaces,
          ...(bottomPanelAvailable && !isNarrow
            ? { bottomAccepts: bottomPanelSurfaces.map((surface) => surface.id) }
            : {}),
          bottomPresentedOpen: bottomPanelPresentedOpen,
          bottomActive: activeBottomSurface?.id,
          environmentSection: true,
        })
      : NO_DOCK_TOOL_BUTTONS,
  );
  const dockToolButtons = useMemo(
    () => JSON.parse(dockToolButtonsKey) as DockToolButtonsModel,
    [dockToolButtonsKey],
  );
  // A Browser page's card in a pane that is not the focused one. Focusing a
  // pane is a host command, so the page waits for the pane to become the active
  // one.
  const pendingPanePage = useRef<{
    readonly expectedOwnerKey?: string;
    readonly committed: boolean;
    readonly page: Parameters<typeof openThreadBrowserPage>[0];
    readonly at: number;
  }>(undefined);
  const [pendingPanePageRevision, setPendingPanePageRevision] = useState(0);
  /**
   * Shows the bottom panel with the tabs this thread keeps there (an empty
   * panel draws a Terminal, so it is never blank), or hides it as the panel's
   * own Hide does.
   */
  function toggleBottomPanel() {
    // A reader steps the panel aside without hiding it: the press leaves the
    // reader, as the side panel's toggle does.
    if (readerOpen && !bottomPanelPresentedOpen) {
      closeWorkspaceReaders();
      if (bottomPanelOpen) return;
    }
    if (bottomPanelOpen) {
      closeBottomPanel(false);
      return;
    }
    if (dockThreadKey === undefined) {
      setFallbackBottomPanelState(renderedBottomPanelState);
    } else {
      setBottomPanelStatesByThread((current) =>
        new Map(current).set(dockThreadKey, renderedBottomPanelState),
      );
    }
    // Each tool the panel now holds leaves its own tab beside the thread, as
    // a move below does. Left there, the tab was only hidden while the panel
    // showed, and the next + stepped the panel aside and showed the thread's
    // one shell beside the thread while the panel still held it.
    for (const tab of renderedBottomPanelState.tabs) {
      if (dockState.tabs.some((candidate) => candidate.id === tab.surface)) {
        removeDockTab(tab.surface);
      }
    }
    persistBottomPanelPresentation({ ...bottomPanelPresentation, open: true });
  }
  function focusPaneThenShowPage(page: Parameters<typeof openThreadBrowserPage>[0]) {
    const surface =
      controller.workspace === undefined
        ? undefined
        : findWorkspacePane(controller.workspace.layouts[activeMode], page.paneId)?.surface;
    const expectedOwnerKey = resolvePaneDockOwner({
      mode: activeMode,
      surface,
      baseConnectionState: baseDockConnectionState,
    }).subjectKey;
    const pending = {
      ...(expectedOwnerKey === undefined ? {} : { expectedOwnerKey }),
      committed: false,
      page,
      at: performance.now(),
    };
    pendingPanePage.current = pending;
    // Wait for host commitment before showing it: an optimistic activePaneId
    // must not open a page when the host refuses activation, and a refusal
    // clears the pending page so focusing that pane later stays quiet.
    void Promise.resolve(controller.activatePane(page.paneId)).then(
      (activated) => {
        if (pendingPanePage.current !== pending) return;
        if (activated === false) {
          pendingPanePage.current = undefined;
          return;
        }
        pendingPanePage.current = { ...pending, committed: true };
        setPendingPanePageRevision((revision) => revision + 1);
      },
      () => {
        if (pendingPanePage.current === pending) pendingPanePage.current = undefined;
      },
    );
  }
  useEffect(() => {
    const pending = pendingPanePage.current;
    if (
      pending === undefined ||
      !pending.committed ||
      String(activePaneId) !== String(pending.page.paneId)
    ) {
      return;
    }
    pendingPanePage.current = undefined;
    // A pane that took seconds to focus, or whose owning host/mode/thread
    // changed in the meantime, must not attach the queued page to a different owner.
    if (performance.now() - pending.at > 2000) return;
    if (!matchesQueuedPaneDockOwner(pending.expectedOwnerKey, dockOwnerRef.current)) {
      return;
    }
    actions.openThreadBrowserPage(pending.page);
  }, [actions, activePaneId, dockToolButtonsKey, pendingPanePageRevision]);
  // Use the window's existing read. The live thread can signal a new request
  // before the next list arrives, or on a host without the list.
  const pendingCount = useMemo(() => {
    if (dockThreadId === undefined || !dockEnvironmentOpen) return 0;
    const id = String(dockThreadId);
    const listed =
      subagentWaitRead.status === "ready"
        ? [...subagentWaitRead.requests, ...subagentWaitRead.asks].filter(
            (item) => item.mode === activeMode && String(item.threadId) === id,
          ).length
        : 0;
    return Math.max(
      listed,
      navigationModel.needsPersonByThreadId.has(id) ? 1 : 0,
      activeMode === THREAD_ROUTE.checkout
        ? (checkoutProviderRequestsByThreadId[id]?.length ?? 0)
        : 0,
    );
  }, [
    activeMode,
    checkoutProviderRequestsByThreadId,
    dockEnvironmentOpen,
    dockThreadId,
    navigationModel.needsPersonByThreadId,
    subagentWaitRead,
  ]);
  const bottomPanelToggled = bottomPanelAvailable && !isNarrow;
  const {
    count: decisionsWaiting,
    asks: decisionsAsk,
    suggested: decisionsSuggested,
  } = decisionSubject === undefined
    ? { count: 0, asks: undefined, suggested: undefined }
    : waitingDecisions(
        answeredRead.read,
        snoozeClockNow.getTime(),
        decisionSubject,
        otherComputerAsks,
      );
  const paneDockTools = useMemo<PaneDockTools>(
    () => ({
      model: dockToolButtons,
      narrow: isNarrow,
      sidePanelShown: dockColumnOpen,
      pendingSidePanelFocus: dockToggleHeldFocus,
      pendingCount,
      ...(decisionsWaiting === 0
        ? {}
        : {
            decisions: {
              count: decisionsWaiting,
              asks: decisionsAsk,
              suggested: decisionsSuggested,
              onOpen: actions.openDecisions,
            },
          }),
      // Maximized, the bottom panel is covered, so its button offers to show it.
      ...(bottomPanelToggled
        ? { bottomPanelShown: bottomPanelPresentedOpen && !sidePanelMaximized }
        : {}),
      onPress: actions.toggleDockTool,
      onMenuAction: actions.runDockToolMenu,
      onTogglePanel: (panel: ThreadPanel, opener: HTMLElement) => {
        if (panel === "side") {
          actions.toggleDock(opener);
          return;
        }
        // Showing the bottom panel while the side panel covers it restores the
        // side panel; a panel already open then simply stands in view, so the
        // press never looks like it did nothing.
        if (sidePanelMaximized) {
          setSidePanelMaximizedFor(undefined);
          if (bottomPanelPresentedOpen) return;
        }
        actions.toggleBottomPanel();
      },
      ...(sidePanelMaximizable
        ? {
            sidePanelMaximized,
            onToggleSidePanelMaximized: () =>
              setSidePanelMaximizedFor(sidePanelMaximized ? undefined : maximizeKey),
          }
        : {}),
    }),
    [
      actions,
      bottomPanelPresentedOpen,
      bottomPanelToggled,
      dockColumnOpen,
      pendingCount,
      maximizeKey,
      dockToolButtons,
      isNarrow,
      sidePanelMaximizable,
      sidePanelMaximized,
      decisionsAsk,
      decisionsWaiting,
    ],
  );
  useSidePanelToggleShortcut(() => {
    // Only where a thread has a side panel: its toggle lives on the expanded
    // side panel bar or at the end of the focused thread header.
    if (allDockToolButtons(dockToolButtons).length === 0) return;
    const opener =
      document.querySelector<HTMLElement>(
        '.side-panel-bar [data-panel-toggle="side"], .workspace-pane[data-active="true"] [data-panel-toggle="side"]',
      ) ?? document.activeElement;
    if (opener instanceof HTMLElement) toggleDock(opener);
  });
  // Back and forward step through the pages and tabs this window opened.
  // A window still loading or recovering has no workspace yet, so no place.
  const historyPane =
    controller.workspace === undefined
      ? undefined
      : findWorkspacePane(
          controller.workspace.layouts[activeMode],
          controller.workspace.activePaneIds[activeMode],
        );
  const historyPaneId = historyPane?.paneId;
  const historyTabId = historyPane?.surface.id;
  useNoticeLeavesWithPage(windowNotice, noticeSurface ?? historyTabId, () =>
    setWindowNotice(undefined),
  );
  // A to-do's source belongs to the one draft its Start opened: the first
  // draft in front for the same mode and Project. That may be a draft that was
  // already open, which Start reuses with the same pane and surface, so the
  // check also runs when the source is set. Leaving that draft for anything
  // else drops the source, so a later send elsewhere is never linked.
  const frontSurface = historyPane?.surface;
  const frontDraft =
    frontSurface?.kind === "draft-thread"
      ? `${String(historyPane?.paneId ?? "")}:${String(frontSurface.id)}`
      : undefined;
  const frontDraftProjectId =
    frontSurface?.kind === "draft-thread" && frontSurface.projectId !== undefined
      ? String(frontSurface.projectId)
      : undefined;
  const frontPlace = `${activeMode}:${String(historyPaneId ?? "")}:${String(historyTabId ?? "")}`;
  useEffect(() => {
    const start = todoStartRef.current;
    if (start === undefined) return;
    if (start.draft === undefined) {
      if (
        frontDraft !== undefined &&
        activeMode === start.mode &&
        frontDraftProjectId === start.projectId
      ) {
        setTodoStart({ ...start, draft: frontDraft });
      }
      return;
    }
    if (frontDraft !== start.draft || activeMode !== start.mode) setTodoStart(undefined);
  }, [frontPlace, todoStart]);
  const currentWindowPlace = useMemo<WindowPlace | undefined>(
    () =>
      historyPage !== undefined
        ? { kind: "page", mode: activeMode, destination: historyPage }
        : historyPaneId === undefined || historyTabId === undefined
          ? undefined
          : { kind: "tab", mode: activeMode, paneId: historyPaneId, tabId: historyTabId },
    [activeMode, historyPage, historyPaneId, historyTabId],
  );
  const { history: windowHistory, navigation: inboxNavigation } = useInboxNavigation({
    current: currentWindowPlace,
    surface: readerOpen ? undefined : frontSurface,
    workspace: controller.workspace,
    paired: pairedThreadToOpenHere,
    refused: controller.crossContextOffer !== undefined || controller.errorMessage !== undefined,
    restore: restoreWindowPlace,
  });
  // Restore the exact underlying layout before running that render's openers.
  // In particular, the issue lists still depend on the active layout.
  const pendingHistoryRestore = useRef<
    { readonly place: WindowPlace; readonly resolve: (restored: boolean) => void } | undefined
  >(undefined);
  const restoreInActiveModeRef = useRef(restoreInActiveMode);
  restoreInActiveModeRef.current = restoreInActiveMode;
  useEffect(() => {
    const pending = pendingHistoryRestore.current;
    if (pending === undefined || pending.place.mode !== activeMode) return;
    pendingHistoryRestore.current = undefined;
    void restoreInActiveModeRef
      .current(pending.place)
      .then(pending.resolve, () => pending.resolve(false));
  }, [activeMode]);
  function restoreWindowPlace(place: WindowPlace): Promise<boolean> {
    if (place.mode === activeMode) return restoreInActiveMode(place);
    return new Promise<boolean>((resolve) => {
      pendingHistoryRestore.current?.resolve(false);
      pendingHistoryRestore.current = { place, resolve };
      // The bare mode switch: a person's mode switch also lands Code on its
      // home and opens a folder draft, which ran after the restored page opened
      // and closed it again. The step opens its own page or tab instead.
      controller.setMode(place.mode);
      // A mode the window refused to switch to (turned off since) never
      // arrives; the step then counts as gone rather than hanging.
      setTimeout(() => {
        if (pendingHistoryRestore.current?.place === place) {
          pendingHistoryRestore.current = undefined;
          resolve(false);
        }
      }, 2_000);
    });
  }

  async function restoreInActiveMode(place: WindowPlace): Promise<boolean> {
    if (place.kind === "page") {
      if (controller.settingsOpen && place.destination === workspacePage) {
        leaveSettings();
        return true;
      }
      // Settings opens over what is shown, so leaving it comes back here.
      if (place.destination === "settings") {
        void openSettings();
        return true;
      }
      const open = windowPageOpeners()[place.destination];
      if (open === undefined) return false;
      // Not every opener closes the page in front (the Board's and the issue
      // lists' do not), and a step back from Home to one of them left Home
      // drawn over it.
      closeWorkspaceReaders();
      open();
      return true;
    }
    // Going back from a page to the tab under it only has to close the page:
    // the pane still shows that tab, which is not among its other open tabs.
    const shown =
      controller.workspace === undefined
        ? undefined
        : findWorkspacePane(controller.workspace.layouts[place.mode], place.paneId)?.surface;
    const under = shown !== undefined && String(shown.id) === String(place.tabId);
    if (under && controller.settingsOpen && workspacePage === undefined) leaveSettings();
    else if (under && pageOpen) closeReaderToWorkspace();
    else closeWorkspaceReaders();
    if (under) return true;
    return controller.activateContentTab(place.paneId, place.tabId);
  }

  // The focused pane publishes its bar's controls here so the palette's tool
  // commands invoke the same registered callbacks the bar itself does.
  const focusedDockTool = useMemo(() => createFocusedDockTool(), []);
  const focusedToolSource = useSyncExternalStore(
    focusedDockTool.subscribe,
    focusedDockTool.get,
    focusedDockTool.get,
  );
  // Only a checkout Project's extra folders are listed by the Files tool; a Work
  // Project's own Files listing already walks them. Hooks live above the
  // status early returns, so this stays computed here and keeps a stable
  // reference while the Project list and selection are unchanged.
  const activeProjectExtraFolders = useMemo(() => {
    const project = projectController.projects.find(
      (candidate) =>
        candidate.type === THREAD_ROUTE.checkout &&
        candidate.lifecycle === "active" &&
        candidate.id === activeProjectId,
    );
    return project?.type === THREAD_ROUTE.checkout
      ? (project.extraFolders ?? []).map((folder) => folder.canonicalRoot)
      : NO_PROJECT_EXTRA_FOLDERS;
  }, [projectController.projects, activeProjectId]);
  // What Settings says about the model a thread's agents run on, read once
  // for every model picker in the window.
  const agentsModelSettings = useAgentsModelSettingsReading(launchedClients.nativeHarnessClient);

  // What the window opens on, decided once: Home when it puts back no thread
  // and the host has threads, New thread when it has none. Decided before
  // paint once the lists are read, so New thread is not drawn and then
  // covered; while a list still loads, a person who presses or types keeps
  // what they are using rather than having Home put over it.
  const launchDecided = useRef(false);
  useEffect(() => {
    if (launchDecided.current) return;
    const acted = () => {
      launchDecided.current = true;
    };
    window.addEventListener("pointerdown", acted, { capture: true, once: true });
    window.addEventListener("keydown", acted, { capture: true, once: true });
    return () => {
      window.removeEventListener("pointerdown", acted, { capture: true });
      window.removeEventListener("keydown", acted, { capture: true });
    };
  }, []);
  const launchSurface =
    controller.workspace === undefined || activePaneId === undefined
      ? undefined
      : findWorkspacePane(controller.workspace.layouts[activeMode], activePaneId)?.surface.kind;
  useLayoutEffect(() => {
    if (launchDecided.current) return;
    if (controller.status !== "ready" || launchSurface === undefined) return;
    const opens = homeAtLaunch({
      restored:
        launchSurface === "welcome" || launchSurface === "draft-thread" ? "new-thread" : "other",
      setupShown: firstRunController.visible,
      lists: [
        launchThreadList(
          folderlessThreadController.status,
          folderlessThreadController.navigation.length,
        ),
        launchThreadList(
          checkoutThreadController.status,
          checkoutThreadController.navigation.length,
        ),
        launchThreadList(folderThreadNavigation.status, folderThreadNavigation.navigation.length),
      ],
    });
    if (opens === "wait") return;
    launchDecided.current = true;
    if (opens === "home") openHome();
  });

  const promptLinkScope = useMemo(
    () => ({
      projects: projectController.allProjects,
      instances: providerController.instances,
    }),
    [projectController.allProjects, providerController.instances],
  );
  const canRestoreTodoSource = todoList.canRestore;
  const changeDraftTodoSource = useCallback(
    (source: ComposerStashTodo | undefined) =>
      setTodoStart(
        source === undefined
          ? undefined
          : {
              ...source,
              mode: activeMode,
              ...(frontDraft === undefined ? {} : { draft: frontDraft }),
              ...(frontDraftProjectId === undefined ? {} : { projectId: frontDraftProjectId }),
            },
      ),
    [activeMode, frontDraft, frontDraftProjectId],
  );
  const matchingTodoStart =
    frontDraft !== undefined && todoStart?.draft === frontDraft ? todoStart : undefined;
  const draftTodoSourceProp = useMemo(
    () =>
      frontDraft === undefined
        ? undefined
        : {
            draft: frontDraft,
            seed: matchingTodoStart?.seed,
            current:
              matchingTodoStart === undefined
                ? undefined
                : {
                    todoId: matchingTodoStart.todoId,
                    title: matchingTodoStart.title,
                    listHostId: matchingTodoStart.listHostId,
                  },
            canRestore: canRestoreTodoSource,
            change: changeDraftTodoSource,
          },
    [frontDraft, matchingTodoStart, canRestoreTodoSource, changeDraftTodoSource],
  );

  const coordinatorProgressPrivacy = useMemo(
    () => ({
      allowWorkerTitles:
        checkoutThreadController.bootstrap?.settings.coordinatorWorkerListing?.sidebar === true,
      allowWorkerTitlesForProject: (projectId: string | undefined) =>
        workerListingFor(checkoutThreadController.bootstrap?.settings, projectId).sidebar === true,
    }),
    [checkoutThreadController.bootstrap?.settings],
  );

  if (controller.status === "loading") {
    return (
      <main className="shell-boundary">
        <OctantEmpty
          layout="page"
          eyebrow="Workspace"
          state="loading"
          title="Loading Octant workspace"
        />
      </main>
    );
  }
  if (controller.status === "conflict-reload") {
    return (
      <main className="shell-boundary">
        <OctantEmpty
          layout="page"
          eyebrow="Workspace"
          state="loading"
          title="Reloading workspace"
        />
      </main>
    );
  }
  if (controller.status === "recovery-required") {
    return (
      <main className="shell-boundary">
        <OctantEmpty
          layout="page"
          action={{ label: "Retry after recovery", onClick: controller.retry }}
          eyebrow="Local storage"
          message={controller.errorMessage ?? "Octant storage needs recovery before continuing."}
          role="alert"
          state="warning"
          title="Storage recovery required"
        />
      </main>
    );
  }
  if (controller.status === "disconnected") {
    return (
      <main className="shell-boundary">
        <OctantEmpty
          layout="page"
          action={{ label: "Retry connection", onClick: controller.retry }}
          eyebrow="Connection"
          message={controller.errorMessage ?? "Octant on this computer is unavailable."}
          role="alert"
          state="disconnected"
          title="Octant is disconnected"
        />
      </main>
    );
  }
  if (
    controller.settings === undefined ||
    controller.workspace === undefined ||
    controller.presentedLayout === undefined
  ) {
    return (
      <main className="shell-boundary">
        <OctantEmpty
          layout="page"
          eyebrow="Workspace"
          state="loading"
          title="Loading Octant workspace"
        />
      </main>
    );
  }
  // A Project's own conversation belongs to its Project, not to the thread lists.
  const projectConversationIds = new Set(
    [
      ...(checkoutThreadController.bootstrap?.projectConversationIds ?? []),
      ...(folderThreadNavigation.bootstrap?.projectConversationIds ?? []),
    ].map(String),
  );
  const threadSearchThreads = !searchOpen
    ? []
    : [
        ...(folderlessSearchEnabled
          ? listedSearchThreads({
              mode: THREAD_ROUTE.text,
              current: folderlessThreadController.bootstrap?.threads ?? [],
              archived: archivedFolderlessSearch.threads,
            })
          : []),
        ...(workSearchEnabled
          ? listedSearchThreads({
              mode: THREAD_ROUTE.folder,
              current: folderThreadNavigation.bootstrap?.threads ?? [],
              archived: archivedWorkSearch.threads,
              projectConversationIds,
              lastTurns: workLastTurnTimes(folderThreadNavigation.bootstrap),
            })
          : []),
        ...listedSearchThreads({
          mode: THREAD_ROUTE.checkout,
          current: checkoutThreadController.bootstrap?.threads ?? [],
          archived: archivedCodeSearch.threads,
          projectConversationIds,
          lastTurns: lastTurnTimes(checkoutThreadController.bootstrap?.activity ?? []),
        }),
      ];
  const threadSearchListing = combinedThreadListing([
    threadSearchListingForStatus(checkoutThreadController.status),
    ...(folderlessSearchEnabled
      ? [threadSearchListingForStatus(folderlessThreadController.status)]
      : []),
    ...(workSearchEnabled ? [threadSearchListingForStatus(folderThreadNavigation.status)] : []),
  ]);
  const threadSearchArchivedListing = combinedThreadListing([
    threadSearchArchivedListingForStatus(archivedCodeSearch.status),
    ...(folderlessSearchEnabled
      ? [threadSearchArchivedListingForStatus(archivedFolderlessSearch.status)]
      : []),
    ...(workSearchEnabled ? [threadSearchArchivedListingForStatus(archivedWorkSearch.status)] : []),
  ]);
  const threadSearchContentListing = threadSearchContentListingForStatus(transcriptSearch.status);
  const threadSearchProjects = listedProjects(
    searchOpen
      ? projectController.allProjects.filter((project) => enabledProjectTypes.has(project.type))
      : [],
  ).map((project) => ({ id: String(project.id), name: project.name }));

  const activeSurface = searchOpen
    ? "Search threads"
    : navigatorWorkspaceOpen
      ? "Navigator"
      : activeSurfaceTitle(
          controller.workspace.layouts[activeMode],
          controller.workspace.activePaneIds[activeMode],
          navigationModel.liveThreadTitles,
        );
  const visibleComputerUseSessions = threadsCovered
    ? new Map<string, ReadonlySet<string>>()
    : representedComputerUseSessions;
  const contextSidebarWidth = previewContextWidth ?? controller.settings.contextSidebarWidth;
  const sidebarWidth = previewSidebarWidth ?? controller.settings.sidebarWidth;

  const {
    checkoutProjectThreads,
    markedFolderlessThreadNavigation,
    folderPaneThreads,
    folderProjectThreads,
  } = navigationModel;

  // Work has no controller of its own for thread metadata: a rest command
  // goes straight to the client with the version the sidebar last saw, and
  // the host's answer is folded back into the navigation list.
  async function tryWorkRestCommand(
    threadId: string,
    command: (
      expectedVersion: AggregateVersion,
      thread: ThreadWithFolderGrant,
    ) => FolderThreadCommand,
  ): Promise<ThreadRestOutcome> {
    // The thread as the list or this window's last answer holds it, whichever
    // is newer: a second command of one chain is sent before the first one's
    // answer has rendered. An archived thread is in neither; the host has it.
    const thread =
      folderThreadNavigation.threadNow(threadId) ??
      (await findThreadWithFolderGrant(folderThreadClient, threadId).catch(() => undefined));
    if (thread === undefined) {
      return { status: "refused", message: "This thread is no longer in the list." };
    }
    try {
      const result = await folderThreadClient.execute(command(thread.version, thread));
      if (!("kind" in result)) {
        void folderThreadNavigation.refresh();
        return { status: "refused", message: result.message };
      }
      if (result.kind === "thread-updated" || result.kind === "thread-completion-confirmed") {
        folderThreadNavigation.applyThread(result.thread);
        return {
          status: "ok",
          version: result.thread.version,
          ...(result.thread.pinned ? { pinned: true as const } : {}),
          wasPinned: thread.pinned === true,
        };
      }
      return { status: "ok" };
    } catch (error) {
      // The host refused (a running turn, a wake time already gone) or the
      // row was stale: read the list again so the row shows the thread as the
      // host has it, and hand the reason to whoever acted.
      void folderThreadNavigation.refresh();
      return {
        status: "refused",
        message:
          error instanceof Error && error.message.trim() !== ""
            ? error.message
            : "This computer could not change this thread.",
      };
    }
  }
  function threadRestRow(mode: ThreadRoute, threadId: string): ThreadNavigationItem | undefined {
    const rows =
      mode === THREAD_ROUTE.checkout
        ? (navigationModel.checkoutPaneThreads ?? navigationModel.checkoutProjectThreads)
        : mode === THREAD_ROUTE.folder
          ? navigationModel.folderPaneThreads
          : folderlessThreadController.status === "ready"
            ? navigationModel.markedFolderlessThreadNavigation
            : [];
    return rows.find(
      (row) => (row.navigationId ?? row.threadId) === threadId || row.threadId === threadId,
    );
  }
  // A sidebar row has nowhere of its own to report a refusal, so its answer
  // reads where thread notices already appear.
  async function runWorkRestCommand(
    threadId: string,
    act: string,
    command: (expectedVersion: AggregateVersion) => FolderThreadCommand,
  ): Promise<void> {
    const outcome = await tryWorkRestCommand(threadId, command);
    if (outcome.status === "refused") setWindowNotice(couldNot(act, outcome.message));
  }

  function wakeFolderThreadIfDue(navigationId: string) {
    if (folderPaneThreads.find((row) => row.threadId === navigationId)?.woke === true) {
      void runWorkRestCommand(navigationId, "wake the thread", (expectedVersion) => ({
        kind: THREAD_COMMAND.folder.wake,
        threadId: decodeThreadId(navigationId),
        expectedVersion,
      }));
    }
  }

  function openArchivedThread(entry: ArchivedThreadEntry) {
    setArchiveOpen(false);
    markInteraction("renderer", "thread-open-requested");
    markInteractionAfterPaint("thread-open");
    const projectId = entry.projectId === undefined ? undefined : decodeProjectId(entry.projectId);
    if (entry.mode === THREAD_ROUTE.checkout && projectId === undefined) return;
    void controller.openThread(entry.mode, {
      id: decodeThreadId(entry.threadId),
      title: entry.title,
      projectId,
    });
  }

  // A record row names a thread that may sit outside live navigation (an
  // activity record can outlast it): live navigation gets the select path,
  // anything else reopens through the archive path.
  function openThreadRecord(entry: ArchivedThreadEntry) {
    const navigation =
      entry.mode === THREAD_ROUTE.text
        ? folderlessThreadController.status === "ready"
          ? folderlessThreadController.navigation
          : []
        : entry.mode === THREAD_ROUTE.folder
          ? folderThreadNavigation.navigation
          : checkoutThreadController.navigation;
    if (navigation.some((candidate) => String(candidate.threadId) === entry.threadId)) {
      selectThread(entry.mode, entry.threadId);
      return;
    }
    openArchivedThread(entry);
  }

  // The Project Overview sits below surfaces this file does not own, so the
  // active mode's thread navigation reaches it through a provider rather than
  // through props. It carries the same list the sidebar nests, so neither can
  // claim a Project has threads the other cannot see. `errorMessage` is read
  // only from a disconnected bootstrap, never from a failed command.
  const projectThreadsAccess = projectThreadsAccessForMode({
    activeMode,
    [THREAD_ROUTE.text]: {
      status: folderlessThreadController.status,
      ...(folderlessThreadController.errorMessage === undefined
        ? {}
        : { errorMessage: folderlessThreadController.errorMessage }),
      onRetry: actions.retryFolderlessTurn,
      onSelectThread: (id) => selectThread(THREAD_ROUTE.text, id),
      threads: markedFolderlessThreadNavigation,
      // The same handler as the sidebar row, so the host decides and Undo is offered.
      onPinThread: (threadId, pinned) =>
        threadRestRowActions(actions)[THREAD_ROUTE.text].onPinThread?.(threadId, pinned),
    },
    [THREAD_ROUTE.checkout]: {
      status: checkoutThreadController.status,
      ...(checkoutThreadController.errorMessage === undefined
        ? {}
        : { errorMessage: checkoutThreadController.errorMessage }),
      onRetry: actions.retryCode,
      onSelectThread: (id) => selectThread(THREAD_ROUTE.checkout, id),
      threads: checkoutProjectThreads,
    },
    [THREAD_ROUTE.folder]: {
      status: folderThreadNavigation.status,
      ...(folderThreadNavigation.errorMessage === undefined
        ? {}
        : { errorMessage: folderThreadNavigation.errorMessage }),
      onRetry: actions.retryWork,
      onSelectThread: (id) => selectThread(THREAD_ROUTE.folder, id),
      threads: folderProjectThreads,
      // The same handler as the sidebar row, so the host decides and Undo is offered.
      onPinThread: (threadId, pinned) =>
        threadRestRowActions(actions)[THREAD_ROUTE.folder].onPinThread?.(threadId, pinned),
    },
  });

  async function openSelectedProject(
    project: ProjectSummary,
    destination?: CodeProjectDestination,
  ) {
    closeThreadSearch();
    closeWorkspaceReaders();
    const request = ++projectOpenRequest.current;
    const isCheckoutConversation =
      project.type === THREAD_ROUTE.checkout &&
      project.lifecycle === "active" &&
      (destination ?? rememberedProjectDestination(project.id)) === "conversation" &&
      (destination !== undefined || !failedProjectAutoOpens.current.has(project.id));
    const isFolderConversation =
      project.type === THREAD_ROUTE.folder &&
      project.lifecycle === "active" &&
      (destination ?? rememberedProjectDestination(project.id, "overview")) === "conversation" &&
      (destination !== undefined || !failedProjectAutoOpens.current.has(project.id));
    const conversation = isCheckoutConversation || isFolderConversation;
    const needsProjectSurface =
      !conversation || activeMode !== project.type || activeProjectId !== project.id;
    if (needsProjectSurface) await controller.openProject(project.id, project.type, project.name);
    if (!conversation || projectOpenRequest.current !== request) return;
    if (isFolderConversation) {
      const groups = providerGroupsForProject(project, folderProviderGroups);
      const model = firstSelectableProviderSelection(groups);
      try {
        const opened = await folderThreadClient.execute({
          kind: THREAD_COMMAND.folder.openProjectConversation,
          projectId: project.id,
          ...(model === undefined
            ? {}
            : { model: { providerInstanceId: model.providerInstanceId, modelId: model.modelId } }),
        });
        if (projectOpenRequest.current !== request) return;
        if (!("kind" in opened) || opened.kind !== "work-project-conversation-opened") {
          throw new Error("message" in opened ? opened.message : "");
        }
        failedProjectAutoOpens.current.delete(project.id);
        folderThreadNavigation.applyThread(opened.thread);
        void folderThreadNavigation.refresh();
        await controller.openThread(THREAD_ROUTE.folder, {
          id: opened.thread.id,
          title: project.name,
          projectId: project.id,
        });
      } catch (error) {
        if (projectOpenRequest.current !== request) return;
        failedProjectAutoOpens.current.add(project.id);
        if (!needsProjectSurface)
          await controller.openProject(project.id, project.type, project.name);
        setWindowNotice(
          couldNot(
            `open ${project.name}'s conversation`,
            failureMessage(error, "This computer did not answer."),
            {
              label: "Provider settings",
              onSelect: () => void controller.openSettings({ section: "providers" }),
            },
          ),
        );
      }
      return;
    }
    const groups = providerGroupsForProject(project, checkoutProviderGroups);
    const model =
      resolveDraftProviderSelection(groups, checkoutDraftPreferredSelection) ??
      firstSelectableProviderSelection(groups);
    const opened = await checkoutThreadController.execute({
      kind: THREAD_COMMAND.checkout.openProjectConversation,
      projectId: project.id,
      ...(model === undefined
        ? {}
        : { model: { providerInstanceId: model.providerInstanceId, modelId: model.modelId } }),
    });
    if (projectOpenRequest.current !== request) return;
    if (opened?.kind !== "project-conversation-opened") {
      failedProjectAutoOpens.current.add(project.id);
      if (!needsProjectSurface)
        await controller.openProject(project.id, project.type, project.name);
      setWindowNotice(
        couldNot(
          `open ${project.name}'s conversation`,
          checkoutThreadController.lastExecuteError.current?.message ??
            "This computer did not answer.",
          {
            label: "Provider settings",
            onSelect: () => void openSettings({ section: "providers" }),
          },
        ),
      );
      return;
    }
    failedProjectAutoOpens.current.delete(project.id);
    await controller.openThread(THREAD_ROUTE.checkout, {
      id: opened.thread.id,
      title: project.name,
      projectId: project.id,
    });
  }

  function openProjects() {
    setProjectsListOpen(true);
  }

  function viewAllMemoryProjectThreads(projectId: ProjectId) {
    setMemoryProjectThreadListRequest((current) => ({
      projectId,
      sequence: (current?.sequence ?? 0) + 1,
    }));
  }

  const dockToolColumns = dockTileColumns;
  const dockPresentationWidth = resolveDockPresentationWidth({
    storedWidth: contextSidebarWidth,
    widthChosen: dockWidthChosen || previewContextWidth !== undefined,
    tabSurfaces: dockTabs.map((tab) => tab.surface.id),
  });
  // A split asks for more only where the window has it; the stylesheet
  // chooses between the two widths, since it knows the room.
  const dockTwoColumnWidth =
    dockToolColumns >= 2
      ? resolveTwoColumnDockWidth({
          storedWidth: contextSidebarWidth,
          widthChosen: dockWidthChosen || previewContextWidth !== undefined,
        })
      : undefined;
  // The thread panes of a split keep 440px each beside the side panel; the
  // side panel gives first.
  const dockSplitPrimaryMinimum = isNarrow
    ? undefined
    : splitPrimaryMinimum(controller.presentedLayout);

  /** The pages back and forward can return to, by the destination that opens them. */
  function windowPageOpeners(): Partial<Record<Exclude<WindowPage, "settings">, () => void>> {
    return {
      home: openHome,
      review: openReview,
      archive: openArchive,
      inbox: openInbox,
      todos: openTodos,
      ...(threadBoardAvailable ? { "thread-board": openThreadBoard } : {}),
      "pull-requests": openPullRequests,
      ...(githubPluginEffective ? { "github-issues": openGithubIssues } : {}),
      "linear-issues": openLinearIssues,
      agents: openAgentsCenter,
      automations: openAutomationCenter,
      "artifact-library": openArtifactLibrary,
      "image-library": openImageLibrary,
      projects: openProjects,
    };
  }

  /** New coordinator: New thread's page in the Project, with its Coordinator option on. */
  async function openCoordinatorDraftInProject(projectId: ProjectId) {
    await openDraftInProject(projectId, { coordinator: true });
  }

  async function openDraftInProject(
    projectId: ProjectId,
    options?: {
      readonly coordinator?: boolean;
      readonly startFrom?: boolean | undefined;
      readonly takeIn?: SavedComposerDraft | undefined;
    },
  ): Promise<boolean> {
    const serverProject = serverCodeProjectFor(serverCheckoutProjects.projects, projectId);
    if (serverProject !== undefined) {
      return openDraftInKnownProject(
        serverProject.projectId,
        THREAD_ROUTE.checkout,
        serverProject.name,
        options,
      );
    }
    const serverFolderProject = serverCodeProjectFor(
      serverCheckoutProjects.folderProjects,
      projectId,
    );
    if (serverFolderProject !== undefined) {
      return openDraftInKnownProject(
        serverFolderProject.projectId,
        THREAD_ROUTE.folder,
        serverFolderProject.name,
        options,
      );
    }
    const project = projectController.allProjects.find((candidate) => candidate.id === projectId);
    if (project === undefined || project.lifecycle !== "active") return false;
    return openDraftInKnownProject(project.id, project.type, project.name, options);
  }

  // Used right after creation, when the Project is not yet in this render's
  // snapshot; the dialog already knows the mode and name.
  async function openDraftInKnownProject(
    projectId: ProjectId,
    mode: ThreadRoute,
    _name: string,
    options?: {
      readonly prompt?: string;
      readonly coordinator?: boolean;
      readonly startFrom?: boolean | undefined;
      readonly takeIn?: SavedComposerDraft | undefined;
    },
  ): Promise<boolean> {
    // Only ordinary new checkout drafts may move to a linked Project. Existing
    // drafts, coordinator starts and branch choices keep their original target.
    const placementEligible =
      mode === THREAD_ROUTE.checkout &&
      !options?.coordinator &&
      !options?.startFrom &&
      options?.takeIn === undefined;
    const choosePlacementNow = (manual: HostId | undefined) => {
      if (!placementEligible) return undefined;
      const live = placementContextRef.current;
      const liveProject = live.allProjects.find((item) => item.id === projectId);
      return liveProject?.type === THREAD_ROUTE.checkout
        ? live.choose(
            liveProject,
            manual,
            live.availabilityByProject.get(liveProject.id)?.status === "available",
          )
        : undefined;
    };
    const placementDecision = choosePlacementNow(
      createHostViewScope.kind === "host-filter"
        ? createHostViewScope.hostId
        : manualCreateHost.current,
    );
    if (placementDecision && !placementDecision.target) {
      setWindowNotice(couldNot("choose a computer", placementDecision.detail, openComputersAction));
      return false;
    }
    // The draft being left is kept under the Project it was in before this
    // one is named.
    const outcome = resetNewTaskDraft(mode, undefined, "keep", options?.takeIn);
    const token = currentDraftTransitionToken(mode);
    const kept = "then" in outcome ? await outcome : outcome;
    if (
      (kept.status !== "kept" && kept.status !== "nothing") ||
      !isDraftTransitionCurrent(mode, token)
    ) {
      return false;
    }
    if (placementDecision?.target) {
      const destination = placementDecision.target;
      const hostId = decodeHostId(destination.hostId);
      // Keeping an existing draft can take time. Revalidate against live
      // federation/project state so a vanished paired Project or disconnected
      // computer never silently redirects or falls through to another host.
      const rechecked = choosePlacementNow(hostId);
      if (
        rechecked?.target === undefined ||
        rechecked.target.hostId !== destination.hostId ||
        rechecked.target.projectId !== destination.projectId
      ) {
        setWindowNotice(
          couldNot(
            `start a draft on ${destination.name}`,
            "The computer or its linked Project is unavailable. Choose another computer.",
            openComputersAction,
          ),
        );
        return false;
      }
      setWindowNotice({
        title: `New draft on ${destination.name}`,
        detail: placementDecision.detail,
      });
      placedCreateHost.current = hostId;
      setCreateHostId(hostId);
      if (hostId !== LOCAL_HOST_ID) {
        closeWorkspaceReaders();
        setPairedThreadToOpen(undefined);
        setPairedProject((previous) => ({
          hostId,
          projectId: destination.projectId,
          sequence: (previous?.sequence ?? 0) + 1,
        }));
        await controller.openDraftThread(THREAD_ROUTE.checkout);
        return true;
      }
    } else {
      placedCreateHost.current = undefined;
    }
    if (mode === THREAD_ROUTE.checkout && options?.coordinator) {
      setPendingDraftCoordinator(projectId);
    }
    // The draft carries its Project itself. Opening the Project first put its
    // overview on screen for a frame before the draft replaced it, which read
    // as an old page flashing past every time a task was started from a row.
    closeWorkspaceReaders();
    // A draft opened from one of this computer's Projects (its row, New
    // coordinator, a just-created Project) is aimed at this computer. With a
    // paired computer left selected in the picker, the draft showed that
    // computer's start screen instead, and the coordinator intent was lost.
    if (
      !placementDecision &&
      String(placementContextRef.current.createHostId) !== String(LOCAL_HOST_ID)
    )
      handleSelectCreateHost(LOCAL_HOST_ID);
    // The branch-start intent belongs to exactly this draft: keyed to the
    // Project it was opened for and cleared for every other way a draft
    // opens, so a later same-Project draft does not inherit it.
    setDraftStartFrom(options?.startFrom === true ? { projectId: String(projectId) } : undefined);
    // A new draft starts clean: a prompt seeded by an earlier PR-review
    // handoff must not reappear as this draft's text.
    setDraftError(undefined, mode);
    setDraftPendingMessage(undefined, mode);
    // The selection is the open draft's Project for everything that outlives
    // the draft's surface: keeping it, its Drafts row and New thread's way
    // back. A draft opened from a Project's row named only its surface, so it
    // was kept and listed under the Project picked before it.
    setDraftProjectSelection((current) => ({ ...current, [mode]: projectId }));
    if (options?.prompt !== undefined) {
      newTaskDrafts.write(newThreadDraftScope(mode), options.prompt);
    }
    await controller.openDraftThread(mode, projectId);
    return true;
  }

  // The global New thread action starts a clean draft. Project-scoped actions
  // still call `openDraftInProject`, but a failed folder must never become the
  // sticky default for every later draft opened from the sidebar.
  // A thread listed from another computer opens in that computer's Code start
  // screen, the same surface the picker shows, so every act on it goes to that
  // computer over its session and none is aimed at this one.
  // It opens an existing thread, not a new task, so it leaves the unsent Code
  // draft as it is: resetting it here erased a typed prompt and attachments.
  function openPairedComputerThread(hostId: string, threadId: string) {
    handleSelectCreateHost(decodeHostId(hostId));
    setPairedThreadToOpen((previous) => ({
      hostId,
      threadId: decodeThreadId(threadId),
      request: (previous?.request ?? 0) + 1,
    }));
    closeWorkspaceReaders();
    void controller.openDraftThread(THREAD_ROUTE.checkout);
  }

  // Home's rows and the Issues page hand this computer's work to New thread.
  // With a paired computer left in the picker, that computer's start screen
  // took the draft's place, nothing took the handoff, and the next draft to
  // open on this computer took it instead.
  function aimDraftAtThisComputer() {
    if (String(createHostId) !== String(LOCAL_HOST_ID)) handleSelectCreateHost(LOCAL_HOST_ID);
    setDraftStartFrom(undefined);
  }

  function openDraftInActiveProject(mode: FolderBoundRoute): boolean | Promise<boolean> {
    return afterDraftKept(resetNewTaskDraft(mode), () => {
      closeWorkspaceReaders();
      setDraftStartFrom(undefined);
      setDraftError(undefined, mode);
      setDraftPendingMessage(undefined, mode);
      setDraftProjectSelection(({ [mode]: _previous, ...rest }) => rest);
      void controller.openDraftThread(mode);
    });
  }

  // A composer takes the keyboard by itself only as it is mounted. The draft
  // that stood under a page until now has been there since before it, so New
  // thread brought back its words and left the keyboard on the button.
  function focusDraftPrompt() {
    document
      .querySelector<HTMLElement>(
        'main.workspace:not([hidden]) .workspace-pane[data-active="true"] .welcome [role="textbox"]',
      )
      ?.focus({ preventScroll: true });
  }

  // Global entry points share one picker. A restored draft keeps its original
  // kind, Project and access. Choosing a folder routes by that folder's binding.
  function startNewThreadDraft(mode: ThreadRoute, coordinator = false) {
    const asksForCoordinator = coordinator && mode === THREAD_ROUTE.checkout;
    if (
      newThreadDraftHasContent(newTaskDrafts, mode) &&
      (mode !== THREAD_ROUTE.checkout || asksForCoordinator === hasCoordinatorDraft)
    ) {
      flushSync(closeWorkspaceReaders);
      focusDraftPrompt();
      void controller.openDraftThread(mode, draftProjectSelection[mode]);
      return;
    }
    if (!asksForCoordinator && newThreadProjectChoices(mode).length === 0) {
      openNewThreadIn(mode, undefined);
      return;
    }
    setNewThreadProjectList({ mode, coordinator: asksForCoordinator });
  }

  function startNewThread() {
    const resume = (
      [activeMode, THREAD_ROUTE.checkout, THREAD_ROUTE.folder, THREAD_ROUTE.text] as const
    ).find(
      (mode) => enabledProjectTypes.has(mode) && newThreadDraftHasContent(newTaskDrafts, mode),
    );
    startNewThreadDraft(
      resume ?? THREAD_ROUTE.checkout,
      resume === THREAD_ROUTE.checkout && hasCoordinatorDraft,
    );
  }

  // New thread resumes a draft. The explicit + in Drafts starts another
  // in its place, without rerunning Project placement or losing the first.
  function startBlankDraft(mode: ThreadRoute) {
    const scope = newThreadDraftScope(mode);
    if (newThreadDraftHasContent(newTaskDrafts, mode)) {
      if (newTaskDrafts.saveActive.current) {
        closeWorkspaceReaders();
        newTaskDrafts.saveActive.current();
        return;
      }
      // A hidden composer must verify its own attachments and provider
      // selections before it can be saved. Bring it back intact.
      if (
        newTaskDrafts.readImages(scope).length > 0 ||
        newTaskDrafts.readExtensionReceipts(scope).length > 0 ||
        todoStartRef.current !== undefined
      ) {
        startNewThreadDraft(mode, hasCoordinatorDraft);
        setWindowNotice({
          title: "Save this draft first",
          detail: "Choose Save draft in the composer to keep its attachments and selections.",
          leavesWithPage: true,
        });
        return;
      }
    }
    const projectId = draftProjectSelection[mode];
    void afterDraftKept(resetNewTaskDraft(mode), () => {
      closeWorkspaceReaders();
      setDraftStartFrom(undefined);
      setDraftError(undefined, mode);
      setDraftPendingMessage(undefined, mode);
      void controller.openDraftThread(
        mode,
        projectId,
        mode === THREAD_ROUTE.text && projectId === undefined ? { unfiled: true } : undefined,
      );
    });
  }

  function startNewCoordinator() {
    startNewThreadDraft(THREAD_ROUTE.checkout, true);
  }

  function newThreadProjectChoices(
    mode: ThreadRoute,
    coordinator = false,
  ): ReadonlyArray<NewThreadProjectChoice> {
    const accepts = (kind: ThreadRoute) =>
      enabledProjectTypes.has(kind) &&
      (kind === mode ||
        (mode === THREAD_ROUTE.checkout && !coordinator && kind === THREAD_ROUTE.folder));
    const local = projectController.allProjects.flatMap((project) =>
      !accepts(project.type) || project.lifecycle !== "active" || isScratchProject(project)
        ? []
        : [
            {
              id: project.id,
              name: project.name,
              location: "Local",
              folder: project.type === THREAD_ROUTE.text ? "" : project.binding.canonicalRoot,
            },
          ],
    );
    // Use the same creation-capable catalog as the composer. Work entries
    // without a binding revision are only available to Project-level tools.
    const servers = [
      ...(accepts(THREAD_ROUTE.checkout) ? serverCheckoutProjects.projects : []),
      ...(accepts(THREAD_ROUTE.folder) ? serverCheckoutProjects.folderProjects : []),
    ];
    return [
      ...local,
      ...servers.map((project) => ({
        id: project.projectId,
        name: project.name,
        location: project.serverName ?? "Server",
        folder: project.folder ?? project.location,
      })),
    ];
  }

  /** Opens a ready draft in the Project picked from New thread's list, or with none. */
  function openNewThreadIn(
    mode: ThreadRoute,
    projectId: ProjectId | undefined,
    start?: {
      readonly takeIn?: SavedComposerDraft;
      readonly coordinator?: boolean;
      /** Words written before the draft opened, for a draft with no Project. */
      readonly prompt?: string | undefined;
    },
  ) {
    const takeIn = start?.takeIn;
    setNewThreadProjectList(undefined);
    if (projectId !== undefined) {
      // New coordinator asked for the Project and opens its draft there.
      if (start?.coordinator === true) {
        void openCoordinatorDraftInProject(projectId);
        return;
      }
      void openDraftInProject(projectId, { takeIn });
      return;
    }
    void afterDraftKept(resetNewTaskDraft(mode, undefined, "keep", takeIn), () => {
      closeWorkspaceReaders();
      if (takeIn || mode === THREAD_ROUTE.checkout) aimDraftAtThisComputer();
      else setDraftStartFrom(undefined);
      setDraftError(undefined, mode);
      setDraftPendingMessage(undefined, mode);
      setDraftProjectSelection(({ [mode]: _previous, ...rest }) => rest);
      if (start?.prompt !== undefined) newTaskDrafts.write(newThreadDraftScope(mode), start.prompt);
      void controller.openDraftThread(
        mode,
        undefined,
        mode === THREAD_ROUTE.text ? { unfiled: true } : undefined,
      );
    });
  }

  /**
   * Takes the open draft to a Project of the other kind. Each kind has a draft
   * of its own, so the words and files are kept first and taken in there. What
   * the other kind cannot take stays under Drafts.
   */
  async function moveDraftToProject(mode: ThreadRoute, projectId: ProjectId): Promise<void> {
    const type = projectController.allProjects.find((project) => project.id === projectId)?.type;
    if (type === undefined) return;
    const kept = await resetNewTaskDraft(mode);
    if (kept.status === "nothing") {
      await openDraftInProject(projectId);
    } else if (kept.status === "kept") {
      const { entry } = kept;
      const takeIn = { ...entry, source: { ...entry.source, mode: type } };
      await openDraftInProject(projectId, { takeIn });
    }
  }

  /**
   * A Draft row opens its draft in New thread, in the Project it was kept
   * from. What the composer held is kept first, then the draft is taken in.
   */
  function openSavedNewThreadDraft(entry: SavedComposerDraft) {
    const mode = entry.source.mode;
    const projectId = entry.source.projectId;
    const project =
      projectId === null
        ? undefined
        : projectController.allProjects.find(
            (candidate) => String(candidate.id) === projectId && !isScratchProject(candidate),
          );
    if (project?.lifecycle === "archived") {
      // Selected context needs its original Project. Refuse before putting
      // away the open draft, and never strip the selection to move its text.
      if (entry.draft.context.length > 0) {
        setWindowNotice({
          title: "This draft needs its original project",
          detail: `Restore the archived project “${project.name}” to open this draft with its selections.`,
          tone: "warning",
          leavesWithPage: true,
          action: {
            label: "Restore Project",
            inPlace: true,
            onSelect: () =>
              void projectController.setArchived(project.id, false).then((restored) => {
                if (restored) setWindowNotice(undefined);
              }),
          },
        });
        return;
      }
      openNewThreadIn(mode, undefined, { takeIn: entry });
      return;
    }
    openNewThreadIn(mode, project?.id, { takeIn: entry });
  }

  function createFolderlessThread(
    prompt?: string,
    modelOptionValues?: import("@octant/contracts/providers").ProviderModelOptionValues,
    paneId?: PaneId,
    extensionSelections?: ReadonlyArray<import("@octant/contracts/extensions").ExtensionSelection>,
    attachments?: ReadonlyArray<File>,
    stay?: import("./composer/draftStartStay").DraftStartStay,
  ): Promise<boolean | void> | void {
    if (prompt === undefined || prompt.trim() === "") {
      const done = afterDraftKept(resetNewTaskDraft(THREAD_ROUTE.text, paneId), () => {
        closeWorkspaceReaders();
        setDraftError(undefined, THREAD_ROUTE.text);
        setDraftPendingMessage(undefined, THREAD_ROUTE.text);
        setDraftProjectSelection(({ [THREAD_ROUTE.text]: _previous, ...rest }) => rest);
        void controller.openDraftThread(THREAD_ROUTE.text);
      });
      return typeof done === "boolean" ? undefined : done;
    }
    return handleDraftCreateThread(
      TEXT_WELCOME_KEY,
      prompt,
      undefined,
      attachments,
      undefined,
      undefined,
      undefined,
      undefined,
      extensionSelections,
      undefined,
      undefined,
      modelOptionValues,
      paneId,
      undefined,
      undefined,
      stay,
    );
  }

  // Skills and plugins have a real Settings destination; the sidebar entry goes
  // there rather than to a placeholder that says the surface exists elsewhere.
  function openSkillsSettings() {
    void openSettings({ section: "skills" });
  }

  function openAutomationCenter() {
    closeWorkspaceReaders();
    setWorkflowRunFocus(undefined);
    setAutomationCenterOpen(true);
  }

  function openRoutine(automationId: string) {
    closeWorkspaceReaders();
    setWorkflowRunFocus(undefined);
    setAutomationCenterFocusId(automationId);
    setAutomationCenterOpen(true);
  }

  function openWorkflowRun(target: WorkflowRunTarget | "history") {
    if (zen.active) zen.exitZen();
    closeWorkspaceReaders();
    setWorkflowRunFocus(target);
    setAutomationCenterOpen(true);
  }

  // What Navigator shows before it is asked, in the popover and in Zen: the
  // work waiting and running on every computer the window reaches. Opening a
  // row or the whole overview leaves the surface that showed it; on Zen's desk
  // a row can also be pinned there.
  function navigatorActiveWork(leave: () => void, desk?: NavigatorActiveWorkProps["desk"]) {
    if (launchedClients === undefined) return null;
    return (
      <Suspense fallback={null}>
        <NavigatorActiveWork
          {...(desk === undefined ? {} : { desk })}
          hosts={{
            localName: environmentNames.get(String(LOCAL_HOST_ID)) ?? "This computer",
            local: launchedClients.accessActivityPort,
            localRevision: pendingRequestFeedRevision,
            snapshots: computerSnapshots,
            transports: hostFederationTransports,
            selection: environmentSelection,
          }}
          onOpened={leave}
          onShowAll={() => {
            leave();
            openAgentsCenter();
          }}
          openers={{
            selectThread,
            openPairedComputerThread: openPairedComputerThreadLatest,
          }}
          pairedRefreshTicks={pairedRefreshTicks}
          inbox={activeWorkInbox}
        />
      </Suspense>
    );
  }

  function openAgentsCenter() {
    setAgentsCenterOpen(true);
  }

  // The library gathers artifacts from every mode, so it is not dismissed when
  // the mode changes: a person who opened it in Work is looking for the same
  // artifacts in Code.
  function openArtifactLibrary() {
    setArtifactLibraryOpen(true);
  }

  // Makes a Canvas from a template the host keeps, beside an open Chat
  // thread; undefined when the host refuses or cannot make one.
  async function createCanvasFromTemplate(
    threadId: ThreadId,
    projectId: ProjectId | null,
    templateId: string,
    title: string,
    kept = false,
  ) {
    const createCanvas = canvasClient?.create;
    if (createCanvas === undefined) return undefined;
    const context = buildCanvasCreationContext({
      hostId: LOCAL_HOST_ID,
      mode: THREAD_ROUTE.text,
      originThreadId: threadId,
      projectId,
    });
    try {
      const created = await createCanvas(
        decodeCanvasCreateRequest({
          schemaVersion: 1,
          kind: "canvas-create",
          requestId: globalThis.crypto.randomUUID(),
          // The host reads a kept template from the person's library, or from
          // the skill that offers it.
          ...(kept
            ? { intent: "blank", libraryTemplateId: templateId }
            : { intent: "template", templateId }),
          hostId: context.hostId,
          mode: context.mode,
          workspace: context.workspace,
          originThreadId: context.originThreadId,
          title,
          sourceManifest: context.sourceManifest,
          requestedAuthority: context.requestedAuthority,
        }),
      );
      return created.kind === "accepted" ? created.card : undefined;
    } catch {
      // The thread is already open; the person can still ask its agent.
      return undefined;
    }
  }

  // Starts a text thread in the memory Project on screen, when one is active,
  // and opens it; undefined when the host would not start one.
  async function openNewFolderlessThread(title: string) {
    const candidateMemoryProjectId =
      controller.workspace === undefined
        ? undefined
        : activePaneContext(controller.workspace, THREAD_ROUTE.text).projectId;
    const activeMemoryProjectId =
      candidateMemoryProjectId !== undefined &&
      candidateMemoryProjectId !== null &&
      projectController.projects.some(
        (candidate) =>
          candidate.id === candidateMemoryProjectId &&
          candidate.type === THREAD_ROUTE.text &&
          candidate.lifecycle === "active",
      )
        ? candidateMemoryProjectId
        : undefined;
    const createdThread = await folderlessThreadController.execute({
      kind: THREAD_COMMAND.text.create,
      title,
      ...(activeMemoryProjectId === undefined ? {} : { projectId: activeMemoryProjectId }),
    });
    if (createdThread?.kind !== "thread-created") return undefined;
    const thread = createdThread.thread;
    const opened = await controller.openThread(THREAD_ROUTE.text, thread);
    return { id: thread.id, projectId: thread.projectId ?? null, opened };
  }

  // A start from the Artifacts page: a blank or templated artifact beside a new
  // thread, so it carries the thread it was made in.
  async function startArtifact(start: CanvasStart): Promise<void> {
    closeWorkspaceReaders();
    const thread =
      canvasClient?.create === undefined ? undefined : await openNewFolderlessThread(start.title);
    if (thread === undefined) {
      createFolderlessThread();
      return;
    }
    if (!thread.opened) return;
    const card = await createCanvasFromTemplate(
      thread.id,
      thread.projectId,
      start.templateId,
      start.untitled,
      start.kept,
    );
    if (card === undefined) return;
    // Design Studio in the palette returns to the design made last.
    if (start.templateId === "design-studio") {
      rememberDesignStudioVisit({
        threadId: String(thread.id),
        canvasId: String(card.canvasId),
        title: card.title,
      });
    }
    openCanvasInSidebar(card);
  }

  // Returns to the last Design Studio thread while it is open, else to the
  // studio's newest open thread; otherwise starts a fresh thread paired with a
  // blank Design Studio artboard (designStudioReturn.ts holds the order).
  async function openDesignStudio(): Promise<void> {
    closeWorkspaceReaders();
    // Draws a blank artboard beside a thread that is open and has none.
    const createDesign = async (threadId: ThreadId, projectId: ProjectId | null) => {
      const card = await createCanvasFromTemplate(
        threadId,
        projectId,
        "design-studio",
        "Untitled design",
      );
      if (card === undefined) return;
      rememberDesignStudioVisit({
        threadId: String(threadId),
        canvasId: String(card.canvasId),
        title: card.title,
      });
      openCanvasInSidebar(card);
    };
    await openDesignStudioFlow({
      visit: readDesignStudioVisit(),
      threads: folderlessThreadController.navigation,
      openThread: (thread) =>
        controller.openThread(THREAD_ROUTE.text, {
          id: decodeThreadId(thread.threadId),
          title: thread.title,
          projectId: thread.projectId === undefined ? undefined : decodeProjectId(thread.projectId),
        }),
      readDesign: async (thread) => {
        const card = await canvasClient
          ?.threadReferenceCards({
            mode: THREAD_ROUTE.text,
            threadId: thread.threadId,
            projectId: thread.projectId === undefined ? null : decodeProjectId(thread.projectId),
          })
          .then((outcome) => outcome.cards.find((candidate) => candidate.status === "ready"));
        return card === undefined
          ? undefined
          : { threadId: thread.threadId, canvasId: String(card.canvasId), title: card.title };
      },
      showDesign: (visit) => {
        rememberDesignStudioVisit(visit);
        showCanvasBesideThread(THREAD_ROUTE.text, visit.threadId, visit);
      },
      createDesign: (thread) =>
        createDesign(
          decodeThreadId(thread.threadId),
          thread.projectId === undefined ? null : decodeProjectId(thread.projectId),
        ),
      createThread: async () => {
        const thread =
          canvasClient?.create === undefined
            ? undefined
            : await openNewFolderlessThread("Design Studio");
        if (thread === undefined) {
          createFolderlessThread();
          return;
        }
        if (thread.opened) await createDesign(thread.id, thread.projectId);
      },
    });
  }

  /** The folder or checkout Project on screen, which the generator may start in. */
  function canvasGeneratorProject():
    | import("./canvas/CanvasGeneratorDialog").CanvasGeneratorProject
    | undefined {
    if (activeMode === THREAD_ROUTE.text) return undefined;
    const project = projectController.projects.find(
      (candidate) =>
        candidate.id === activeProjectId &&
        candidate.type === activeMode &&
        candidate.lifecycle === "active",
    );
    if (project === undefined) return undefined;
    return {
      mode: activeMode,
      projectId: project.id,
      name: project.name,
      groups:
        project.type === THREAD_ROUTE.checkout
          ? providerGroupsForProject(project, checkoutProviderGroups)
          : folderProviderGroups,
      ...(visibleDraftSelection === undefined ? {} : { preferred: visibleDraftSelection }),
    };
  }

  /**
   * The person's generated pictures, read when the generator lists them. A
   * plain function, not a hook: the shell can return before reaching here.
   */
  function canvasGeneratorPictureSource():
    | import("./canvas/CanvasGeneratorDialog").CanvasGeneratorPictures
    | undefined {
    const capability = props.projectWindowCapability;
    const images = imageGenerationClient;
    if (capability === undefined || images === undefined) return undefined;
    return {
      list: async () => {
        const { loadArtifactLibrary } =
          await import("@octant/client-runtime/artifact-library-client");
        const listing = await loadArtifactLibrary(
          {
            baseUrl: props.launch.serverUrl,
            fetch: globalThis.fetch,
            windowCapability: capability,
          },
          { tab: "all", source: "image" },
        );
        return listing.images ?? [];
      },
      read: (entry: import("@octant/contracts/artifact-library").ArtifactLibraryImageEntry) =>
        images.artifact(entry.jobId, entry.attachmentId),
    };
  }
  const canvasGeneratorPictures =
    canvasGeneratorKind === undefined ? undefined : canvasGeneratorPictureSource();
  const canvasGeneratorPlace =
    canvasGeneratorKind === undefined ? undefined : canvasGeneratorProject();

  /** Start the generator's thread; the code that does it loads on first use. */
  async function startCanvasGenerator(
    request: import("./canvas/CanvasGeneratorDialog").CanvasGeneratorRequest,
  ): Promise<string | undefined> {
    const candidate =
      controller.workspace === undefined
        ? undefined
        : activePaneContext(controller.workspace, THREAD_ROUTE.text).projectId;
    const { startCanvasGeneratorThread } = await import("./canvas/canvasGeneratorStart");
    return startCanvasGeneratorThread(request, {
      projectDraft: { actions, drafts: newTaskDrafts, setLinkedModels },
      textClient: folderlessThreadController,
      memoryProjectId: projectController.projects.some(
        (project) =>
          project.id === candidate &&
          project.type === THREAD_ROUTE.text &&
          project.lifecycle === "active",
      )
        ? (candidate ?? undefined)
        : undefined,
      openThread: openCreatedFolderlessThread,
      readThreadVersion: async (threadId) =>
        folderlessThreadClient === undefined
          ? undefined
          : (await folderlessThreadClient.thread(threadId)).thread.version,
      seedDraft: (threadId, prompt, picturesDropped) =>
        seedOpenedComposerDraft(THREAD_ROUTE.text, threadId, prompt, picturesDropped, false),
      closeDialog: () => setCanvasGeneratorKind(undefined),
    });
  }

  function openImageLibrary() {
    setImageLibraryOpen(true);
  }

  function openArchive() {
    setArchiveOpen(true);
  }

  // Home is one page over the workspace, the same in every mode and Project:
  // what waits, what works and what has finished.
  function openHome() {
    returnFocus.rememberWorkspaceReturn(pageOpen);
    readerActions.showHome();
  }

  // The window's Back from a reader page (including Home) to the workspace
  // under it restores what had focus there, else the active pane, while
  // letting a keyboard user keep Back focused so a second Enter sends nothing.
  function closeReaderToWorkspace() {
    returnFocus.returnToWorkspace(closeWorkspaceReaders);
  }

  /**
   * Leaves Settings for what it covers, on Escape or the window's Back. A
   * thread, a page or a shortcut closes it instead, and has its own place for
   * focus.
   */
  function leaveSettings() {
    returnFocus.returnFromSettings({
      closeSettings,
      zenEnabled: zen.enabled,
      onReturnToZen: () => {
        void zen.enterZen();
      },
      onReturnToUsage: () => setUsageOpen(true),
    });
  }

  // The destinations a plugin's sidebar row may open, and the readers the
  // start-screen cards reach for; each closes the other readers first.
  function openThreadBoard() {
    if (!threadBoardAvailable) return;
    setThreadBoardOpen(true);
  }
  function openPullRequests() {
    setCodePullRequestsOpen(true);
  }
  function openGithubIssues() {
    setGithubIssuesOpen(true);
  }
  function openLinearIssues() {
    setLinearIssuesOpen(true);
  }
  function openNavigator() {
    // Focus goes back to where the person was: the rail icon they pressed, or
    // the composer they used the chord in. A menu row is gone by the time
    // Navigator closes, so then it is Navigator's own icon where the rail
    // shows one.
    const active = document.activeElement;
    navigatorOpener.current =
      active instanceof HTMLElement &&
      active !== document.body &&
      active.closest('[role="menu"]') === null
        ? active
        : (document.querySelector<HTMLElement>('[data-rail-item="navigator"]') ??
          document.querySelector<HTMLElement>(".sidebar-profile .sidebar-item"));
    setNavigatorOpen(true);
  }
  function closeNavigator() {
    // Navigator stays mounted while hidden, so focus inside it is handed back
    // (above, after the commit) and never drops to document.body.
    navigatorReturnsFocus.current =
      document.activeElement?.closest(".navigator-workspace-layer") != null;
    setNavigatorOpen(false);
  }
  function renameCheckoutThread(threadId: string, title: string): void {
    void checkoutThreadController.renameThread(decodeThreadId(threadId), title);
  }

  function openDecisions() {
    if (decisionSubject === undefined) return;
    closeWorkspaceReaders();
    setSidebarDrawerOpen(false);
    if (isNarrow && dockSplit.environmentTabId !== undefined) {
      removeDockTab(dockSplit.environmentTabId);
    }
    setEmptyDockDismissed(false);
    openDockTab("decisions");
  }

  function openInbox() {
    setInboxOpen(true);
  }

  function openTodos() {
    setTodosOpen(true);
  }

  function openTodosView(view: TodosPageView, begin = false) {
    setTodosPageView(view);
    setNoteAsked(begin);
    openTodos();
  }

  /**
   * Start: the ordinary new-thread draft for the chosen Project (its type is
   * the mode) or Chat, with the to-do's title and notes as the prompt. Nothing
   * starts until the person sends; the host that owns the Project decides.
   */
  async function startTodo(todo: Todo, target: TodoStartTarget): Promise<void> {
    const listHostId = todoList.read.status === "loading" ? undefined : todoList.read.view?.hostId;
    if (listHostId === undefined) return;
    if (target.kind === "project" && target.hostId !== undefined) {
      const destination = remoteTodoProjects.find(
        (candidate) =>
          candidate.hostId === target.hostId && String(candidate.project.id) === target.projectId,
      );
      if (destination === undefined) return;
      setRemoteTodo({ hostId: destination.hostId, destination, todo, todoListHostId: listHostId });
      return;
    }
    const seed = todo.notes === "" ? todo.title : `${todo.title}\n\n${todo.notes}`;
    await openDraftWith(seed, target, {
      todoId: String(todo.id),
      title: todo.title,
      listHostId,
    });
  }

  /** The same draft from a note or a prompt, which a thread keeps no link to. */
  async function startNote(note: NoteToUse, target: TodoStartTarget): Promise<void> {
    if (target.kind === "project" && target.hostId !== undefined) {
      const destination = remoteTodoProjects.find(
        (candidate) =>
          candidate.hostId === target.hostId && String(candidate.project.id) === target.projectId,
      );
      if (destination !== undefined)
        setRemoteTodo({ hostId: destination.hostId, destination, note });
      return;
    }
    await openDraftWith(note.text, target);
  }

  async function openDraftWith(
    seed: string,
    target: TodoStartTarget,
    source?: Pick<TodoStartInProgress, "todoId" | "title" | "listHostId">,
  ): Promise<void> {
    const project =
      target.kind === THREAD_ROUTE.text
        ? undefined
        : projectController.allProjects.find(
            (candidate) => String(candidate.id) === target.projectId,
          );
    if (target.kind === "project" && project === undefined) return;
    const mode: ThreadRoute = project?.type ?? THREAD_ROUTE.text;
    const outcome = resetNewTaskDraft(mode);
    const token = currentDraftTransitionToken(mode);
    const kept = "then" in outcome ? await outcome : outcome;
    if (
      (kept.status !== "kept" && kept.status !== "nothing") ||
      !isDraftTransitionCurrent(mode, token)
    ) {
      return;
    }
    closeWorkspaceReaders();
    if (mode === THREAD_ROUTE.checkout) aimDraftAtThisComputer();
    setDraftError(undefined, mode);
    setDraftPendingMessage(undefined, mode);
    setPendingDraftPrompt(seed);
    setTodoStart(
      source === undefined
        ? undefined
        : {
            ...source,
            mode,
            seed,
            ...(project === undefined ? {} : { projectId: String(project.id) }),
          },
    );
    // A Chat start files the thread in no Project, so the draft must not keep
    // the Project the last folderless draft chose; any other start names its own.
    setDraftProjectSelection(({ [mode]: _previous, ...rest }) =>
      project === undefined ? rest : { ...rest, [mode]: project.id },
    );
    await controller.openDraftThread(mode, project?.id);
  }

  /**
   * Taken when a draft is sent: the to-do source of the draft in front, if
   * that draft is the one its Start opened. Read before the create awaits, so
   * a Start pressed while the create is in flight cannot take this thread.
   */
  function todoStartOfSentDraft(mode: string): TodoStartInProgress | undefined {
    const start = todoStartRef.current;
    if (start === undefined || start.mode !== mode || start.draft === undefined) return undefined;
    return start.draft === frontDraft ? start : undefined;
  }

  /** Called by each create path once the host answered with its thread. */
  async function linkStartedTodo(
    start: TodoStartInProgress | undefined,
    mode: ThreadRoute,
    threadId: string,
  ): Promise<void> {
    if (start === undefined || start.mode !== mode) return;
    if (todoStartRef.current === start) setTodoStart(undefined);
    await recordTodoLink(start.todoId, { threadId, mode });
  }

  async function recordTodoLink(todoId: string, started: TodoUnlinkedStart): Promise<void> {
    // The list as it is now, not as it was when the create started.
    // A thread is linked by the host that owns it: this one.
    const hostId = started.hostId ?? todoThisHostIdRef.current;
    let saved = false;
    if (hostId !== undefined) {
      try {
        const outcome = await todoList.change(
          decodeTodoCommand({
            kind: "link-todo-thread",
            todoId,
            thread: { hostId, threadId: started.threadId, mode: started.mode },
          }),
        );
        saved = outcome.status === "saved";
      } catch {
        saved = false;
      }
    }
    setUnlinkedTodoStarts((current) => {
      const next = new Map(current);
      if (saved) next.delete(todoId);
      else next.set(todoId, started);
      return next;
    });
  }

  async function openTodoThread(link: TodoThreadLink, title: string): Promise<void> {
    if (String(link.hostId) !== String(todoThisHostIdRef.current)) {
      setRemoteTodo({ hostId: String(link.hostId), thread: link });
      return;
    }
    closeWorkspaceReaders();
    await controller.openThread(link.mode, { id: decodeThreadId(link.threadId), title });
  }

  // The start screen's review card and the palette land on the one page that
  // lists the threads waiting for review.
  function openReview() {
    setReviewOpen(true);
  }
  async function readFirstSendHost() {
    const { firstSendHost } = await import("./composer/firstSendStore");
    return firstSendHost(launchedClients.todoListHostClient);
  }

  async function reserveFirstSend(
    source: FirstSendSource,
    identity: FirstSendIdentity,
    projectId: string | undefined,
    providerInstanceId: string | undefined,
    scratch = false,
    binding?: string,
    threadId?: string,
  ) {
    const { beginFirstSend, FIRST_SEND_STORAGE_ERROR, FirstSendPaused, newFirstSendThreadId } =
      await import("./composer/firstSendStore");
    try {
      const attempt = await beginFirstSend({
        source,
        identity,
        projectId,
        providerInstanceId,
        host: readFirstSendHost,
        onWriteFailure: () =>
          setWindowNotice(couldNot("send the first message", FIRST_SEND_STORAGE_ERROR)),
        scratch,
        threadId: threadId ?? source.queued?.threadId ?? newFirstSendThreadId(identity.mode),
        ...(binding === undefined ? {} : { binding }),
      });
      // Once the receipt owns this revision, a navigation or a second Send
      // must not turn it back into an ordinary, independently sendable draft.
      if (
        !source.background &&
        source.scope === newThreadDraftScope(identity.mode) &&
        source.generation === source.drafts.generation(source.scope)
      ) {
        discardNewThreadDraft(source.drafts, identity.mode, "replace");
        const cleared = source.drafts.generation(source.scope);
        return {
          ...attempt,
          finish: () => {
            attempt.finish();
            // The managed-worktree progress belongs to the mounted composer.
            // Reset its local controls only after that progress has moved.
            if (cleared === source.drafts.generation(source.scope)) resetComposer(source.scope);
          },
        };
      }
      return attempt;
    } catch (error) {
      // The draft's composer says it, as it says every send refused there.
      throw new Error(error instanceof FirstSendPaused ? error.message : FIRST_SEND_STORAGE_ERROR);
    }
  }

  async function stageWorkImages(
    threadId: ThreadId,
    images: ReadonlyArray<File>,
  ): Promise<ReadonlyArray<FolderAttachmentId>> {
    const attachmentIds: FolderAttachmentId[] = [];
    for (const file of images) {
      const attachmentId = decodeFolderAttachmentId(globalThis.crypto.randomUUID());
      const mediaType = decodeFolderAttachmentMediaType(attachmentMediaType(file));
      await folderTurnClient.putAttachment({
        threadId,
        attachmentId,
        displayName: pastedImageName(file),
        mediaType,
        bytes: new Uint8Array(await file.arrayBuffer()),
      });
      attachmentIds.push(attachmentId);
    }
    return attachmentIds;
  }

  async function handleCreateMemoryProjectThread(
    projectId: ProjectId,
    prompt: string,
    modelOptionValues?: import("@octant/contracts/providers").ProviderModelOptionValues,
    images?: ReadonlyArray<File>,
  ): Promise<boolean> {
    const project = projectController.allProjects.find(
      (candidate) =>
        candidate.type === THREAD_ROUTE.text &&
        candidate.lifecycle === "active" &&
        String(candidate.id) === String(projectId),
    );
    if (project === undefined) return false;
    return handleDraftCreateThread(
      { fromProject: THREAD_ROUTE.text, modelOptionValues },
      prompt,
      projectId,
      images,
    );
  }

  async function startToolsOffThread(
    prompt: string,
    selection: ModelPickerSelection,
  ): Promise<boolean> {
    const scope = newThreadDraftScope(THREAD_ROUTE.checkout);
    const generation = newTaskDrafts.generation(scope);
    if (
      !toolsOffStart ||
      !newTaskDrafts.readToolsOff(scope) ||
      !resolveDraftProviderSelection(textOnlyGroups, selection) ||
      draftProjectSelection[THREAD_ROUTE.checkout] !== undefined ||
      newTaskDrafts.readImages(scope).length > 0 ||
      newTaskDrafts.readMentionChips(scope).length > 0 ||
      newTaskDrafts.readExtensionReceipts(scope).length > 0 ||
      newTaskDrafts.readCreateFrom(scope)
    ) {
      setDraftError(
        "Tools off needs a text-only draft and a supported model on this computer.",
        THREAD_ROUTE.checkout,
      );
      return false;
    }
    return createToolsOffConversation(prompt, selection, {
      mode: THREAD_ROUTE.checkout,
      title: promptTitle(prompt),
      onRefuse: (message, owner) => setDraftError(message, owner ?? THREAD_ROUTE.checkout),
      onCreated: () => {
        if (generation === newTaskDrafts.generation(scope))
          discardNewThreadDraft(newTaskDrafts, THREAD_ROUTE.checkout);
      },
    });
  }

  // The troubleshooting dialog owns a separate text draft. Both starts use
  // the same local admission and first turn, and consume only their own draft.
  async function createToolsOffConversation(
    prompt: string,
    selection: ModelPickerSelection,
    draft: {
      readonly mode?: ThreadRoute;
      readonly title: string;
      readonly onRefuse: (
        message: string | undefined,
        owner?: ReturnType<typeof beginDraftCreate>,
      ) => void;
      readonly onCreated: () => void;
      readonly reviewed?: { readonly digest: string | undefined; readonly changed: () => void };
    },
  ): Promise<boolean> {
    if (!toolsOffStart || !resolveDraftProviderSelection(textOnlyGroups, selection)) return false;
    if (
      refuseUnlessCreatableDestination({
        action: THREAD_COMMAND.text.createToolsOff,
        onlyThisHost: true,
        onRefuse: (message) => draft.onRefuse(message),
      }) === undefined
    )
      return false;
    const submitOwner = beginDraftCreate(draft.mode ?? activeMode);
    setDraftCreating(true, submitOwner);
    draft.onRefuse(undefined, submitOwner);
    try {
      const created = await folderlessThreadController.execute(
        {
          kind: THREAD_COMMAND.text.createToolsOff,
          toolsOff: true,
          title: draft.title,
          providerInstanceId: selection.providerInstanceId,
          modelId: selection.modelId,
          ...(draft.reviewed ? { reviewedEndpointDigest: draft.reviewed.digest ?? null } : {}),
        },
        {
          silent: true,
          onFailure: (category) => {
            if (category === "stale" || category === "unsupported") draft.reviewed?.changed();
          },
        },
      );
      if (
        created?.kind !== "thread-created" ||
        created.thread.toolsOff !== true ||
        created.thread.providerInstanceId !== selection.providerInstanceId ||
        created.thread.modelId !== selection.modelId
      ) {
        if (isDraftCreateCurrent(submitOwner)) {
          draft.onRefuse(
            folderlessThreadController.lastExecuteError.current ??
              "This computer could not start a thread with tools off.",
            submitOwner,
          );
        }
        return false;
      }
      const { thread } = created;
      // The account can be reconfigured in another window during review. Do
      // not put the draft in a thread pinned to a different destination.
      if (draft.reviewed && thread.toolsOffEndpointDigest !== draft.reviewed.digest) {
        draft.reviewed.changed();
        return false;
      }
      draft.onCreated();
      // After durable creation a retry belongs to this thread. Never retry
      // through the ordinary turn, attachment or provider selection paths.
      seedOpenedComposerDraft(THREAD_ROUTE.text, String(thread.id), prompt);
      if (!(await openCreatedFolderlessThread(thread.id, thread.title, ""))) return true;
      if (!(await folderlessThreadController.sendFirstToolsOffTurn(thread, prompt))) {
        sayAboutThread.current(
          String(thread.id),
          couldNot(
            "send the first message",
            folderlessThreadController.lastExecuteError.current ??
              "Delivery could not be confirmed. Check the conversation before retrying.",
          ),
        );
      }
      return true;
    } finally {
      setDraftCreating(false, submitOwner);
    }
  }

  async function stageCodeImages(
    threadId: import("@octant/contracts").ThreadId,
    files: ReadonlyArray<File>,
  ) {
    const attachmentIds: import("@octant/contracts").CheckoutAttachmentId[] = [];
    for (const file of files) {
      const attachmentId = decodeCheckoutAttachmentId(globalThis.crypto.randomUUID());
      await checkoutThreadClient.putAttachment({
        threadId,
        attachmentId,
        displayName: pastedImageName(file),
        mediaType: decodeCheckoutAttachmentMediaType(attachmentMediaType(file)),
        bytes: new Uint8Array(await file.arrayBuffer()),
      });
      attachmentIds.push(attachmentId);
    }
    return attachmentIds;
  }

  async function handleDraftCreateCheckoutThread(
    input: CheckoutComposerSubmitInput,
    draftProjectId?: ProjectId,
    plannerReview?: PlannerProposalReview,
  ): Promise<boolean> {
    const sentFromTodo = todoStartOfSentDraft(THREAD_ROUTE.checkout);
    // A start the composer stays on (⌘↩, or one prompt on several models)
    // leaves the window on the draft: the thread is not opened, and a refusal
    // goes to that composer, which is already the next draft.
    const stay = input.stay;
    // An inline Project composer uses the stash's unscoped Code key. It
    // cannot consume a separate draft from the window’s New thread pane.
    const scope = input.draftScope ?? defaultDraftScope(THREAD_ROUTE.checkout);
    const source: FirstSendSource = {
      drafts: newTaskDrafts,
      scope,
      generation: input.draftGeneration ?? newTaskDrafts.generation(scope),
      queued: stay?.queued,
      prompt: input.prompt,
      images: input.images,
      background: stay !== undefined,
      ...(input.typedByPerson ? { typedByPerson: true } : {}),
    };
    const operationId = decodeCodeOperationId(
      stay?.queued?.mode === THREAD_ROUTE.checkout ? stay.queued.operationId : crypto.randomUUID(),
    );
    const identity = { mode: THREAD_ROUTE.checkout, operationId } as const;
    const submitOwner =
      stay === undefined
        ? beginDraftCreate(THREAD_ROUTE.checkout, scope, source.generation)
        : undefined;
    const backgroundOwner =
      stay === undefined
        ? undefined
        : captureBackgroundDraftCreate(
            THREAD_ROUTE.checkout,
            scope,
            newTaskDrafts.generation(scope),
          );
    const ownsDraftMetadata = (part: "branch" | "coordinator"): boolean =>
      submitOwner !== undefined
        ? isDraftCreateCurrent(submitOwner)
        : backgroundOwner !== undefined && isBackgroundDraftCreateCurrent(backgroundOwner, part);
    const capturedCoordinator = pendingDraftCoordinator;
    const capturedCoordinatorChoices = pendingDraftCoordinatorChoices;
    let attempt: FirstSendAttempt | undefined;
    let cancelLinks: CancelStorageLinks;
    let createdThreadId: string | undefined;
    const showDraftError = (message: string | undefined): void => {
      if (stay === undefined) {
        if (submitOwner !== undefined) setDraftError(message, submitOwner);
      } else if (message !== undefined)
        stay.report({
          status: "refused",
          reason: message,
          ...(createdThreadId === undefined ? {} : { threadId: createdThreadId }),
          ...(attempt === undefined ? {} : { pendingRecovery: true }),
        });
    };
    if (stay === undefined && submitOwner !== undefined) {
      setDraftCreating(true, submitOwner);
      setDraftError(undefined, submitOwner);
      setDraftPendingMessage(undefined, submitOwner);
    }
    setRailPlaceholder(undefined);
    let firstPromptAnnouncedFor: import("@octant/contracts").ThreadId | undefined;
    let worktreeLaunch: ReturnType<typeof trackWorktreeLaunch> | undefined;
    try {
      const destinationHostId = refuseUnlessCreatableDestination({
        action: THREAD_COMMAND.checkout.create,
        requiredCapability: THREAD_ROUTE.checkout,
        onlyThisHost: true,
        onRefuse: (reason) => showDraftError(reason),
      });
      if (destinationHostId === undefined) return false;
      // A server Project is not in the Project catalog. The host prepares its
      // checkout and creates its thread through the same Code commands, and
      // refuses whatever the composer should not have offered.
      const serverProject = serverCodeProjectFor(serverCheckoutProjects.projects, draftProjectId);
      const resolution =
        serverProject === undefined && input.scratch !== true
          ? resolveDraftProject({
              draftProjectId,
              candidates: projectController.projects,
              activeProject: projectController.activeProject,
            })
          : undefined;
      if (resolution?.kind === "unresolved-selection") {
        showDraftError(unresolvedDraftProjectMessage(projectController.status));
        return false;
      }
      const localProject = resolution?.project;
      let project =
        serverProject !== undefined
          ? { id: serverProject.projectId, name: serverProject.name }
          : localProject?.type === THREAD_ROUTE.checkout
            ? {
                id: localProject.id,
                name: localProject.name,
              }
            : undefined;
      if (project === undefined && input.scratch !== true) {
        showDraftError("Choose a Project before starting a thread.");
        return false;
      }
      if (
        plannerReview !== undefined &&
        (project === undefined ||
          String(plannerReview.proposal.projectId) !== String(project.id) ||
          plannerReview.proposal.status !== "pending" ||
          input.prompt !== plannerReview.proposal.intent)
      ) {
        showDraftError("The coordinator’s proposal changed. Refresh it before approving.");
        return false;
      }
      if (checkoutThreadController.bootstrap === undefined) {
        showDraftError(
          codeUnavailableMessage({
            status: checkoutThreadController.status,
            ...(checkoutThreadController.errorMessage === undefined
              ? {}
              : { errorMessage: checkoutThreadController.errorMessage }),
          }),
        );
        return false;
      }
      // Sent before the composer could name an access level. What it falls back
      // on may have arrived since, but the person has not seen it.
      if (input.executionPolicy === undefined) {
        showDraftError(codeUnavailableMessage({ status: "loading" }));
        return false;
      }
      // A send can outrun the Project the user just chose. Wait for that
      // binding before asking for a checkout, so the request carries the
      // authority the selection was meant to grant.
      try {
        await awaitDraftProjectBinding(THREAD_ROUTE.checkout);
      } catch {
        showDraftError("That Project could not be selected. Choose it again before starting.");
        return false;
      }
      // One prompt on several models names each thread's model; the host
      // still admits it like any other.
      const codeSelection =
        input.providerSelection ??
        resolveDraftProviderSelection(
          project !== undefined && project.id === draftModelProject
            ? scopedCodeGroups
            : checkoutProviderGroups,
          checkoutDraftPreferredSelection,
        );
      const providerInstanceId =
        codeSelection?.providerInstanceId ?? codeProviderChoices[0]?.instanceId;
      const modelId = codeSelection?.modelId ?? codeProviderChoices[0]?.modelId;
      if (providerInstanceId === undefined || modelId === undefined) {
        showDraftError("No provider is available. Configure a provider before starting a thread.");
        return false;
      }
      const timestamp = new Date().toISOString();
      const title = plannerReview?.proposal.title ?? promptTitle(input.prompt);
      if (input.scratch === true) {
        // No Project is explicit. Never fall back to the last bound folder, or
        // create a private folder for an unsupported start.
        if (
          draftProjectId !== undefined ||
          hostPlatform === "win32" ||
          checkoutThreadController.bootstrap.settings.requireGitRepository ||
          plannerReview !== undefined ||
          hasCoordinatorDraft ||
          input.workspace !== "current-checkout" ||
          input.workingFolder !== undefined ||
          input.repositories !== undefined ||
          input.worktreeSource.startFromOrigin
        ) {
          showDraftError("Choose a Project before starting this thread.");
          return false;
        }
        if (
          !resolveDraftProviderSelection(checkoutProviderGroups, { providerInstanceId, modelId })
        ) {
          showDraftError("Choose a model that can use tools or turn tools off.");
          return false;
        }
        attempt = await reserveFirstSend(source, identity, undefined, providerInstanceId, true);
        const scratch = await projectController.createCodeScratch(title, destinationHostId);
        if (scratch.status === "refused") {
          showDraftError(scratch.message);
          return false;
        }
        // The host checks the persisted window binding before preparing any
        // checkout. A private working folder is subject to that same check.
        await attempt.preparing(scratch.project.id);
        if (!(await controller.openDraftThread(THREAD_ROUTE.checkout, scratch.project.id))) {
          showDraftError("This window could not open the thread’s private folder.");
          return false;
        }
        project = scratch.project;
        if (scratch.warning !== undefined) {
          setWindowNotice({
            title: "Private folder in a Git repository",
            detail: scratch.warning,
            tone: "warning",
          });
        }
      }
      if (project === undefined) return false;
      const prepared = await checkoutThreadController.execute({
        kind: "prepare-code-project-checkout",
        projectId: project.id,
      });
      if (prepared?.kind !== "checkout-prepared") {
        showDraftError(
          checkoutThreadController.lastExecuteError.current?.message ??
            checkoutNotPreparedMessage(project.name),
        );
        return false;
      }
      // The Project's remembered habit — overridable for this one thread
      // in the composer — decides which journaled create command runs. Both
      // still go through the same server checkout and approval path.
      const threadId = attempt?.threadId ?? stay?.queued?.threadId ?? crypto.randomUUID();
      const plan = planCheckoutThreadCreate({
        composer: input,
        modelId,
        prepared,
        projectId: project.id,
        providerInstanceId,
        threadId,
        timestamp,
        title,
      });
      if (plan.kind === "rejected") {
        showDraftError(plan.message);
        return false;
      }
      const command = plan.command;
      const binding =
        command.kind === THREAD_COMMAND.checkout.create ? command.thread.checkoutId : undefined;
      if (attempt) await attempt.creating(project.id, binding);
      else if (plannerReview === undefined)
        attempt = await reserveFirstSend(
          source,
          identity,
          project.id,
          providerInstanceId,
          false,
          binding,
          threadId,
        );
      let created: Awaited<ReturnType<typeof checkoutThreadController.execute>>;
      if (
        serverProject === undefined &&
        command.kind === THREAD_COMMAND.checkout.createManaged &&
        input.presentation !== undefined
      ) {
        const { trackWorktreeLaunch } = await import("./checkout/WorktreeLaunchProgress");
        worktreeLaunch = trackWorktreeLaunch(
          {
            threadId: command.threadId,
            composerId: input.presentation.composerId,
            projectId: command.projectId,
            startFromOrigin: command.startFromOrigin,
          },
          setWorktreeLaunches,
        );
      }
      let creationRefused = false;
      let firstMessageSent = false;
      if (plannerReview === undefined)
        created = await checkoutThreadController.execute(
          command,
          undefined,
          worktreeLaunch?.update,
          () => {
            creationRefused = true;
          },
        );
      else {
        if (
          command.kind !== THREAD_COMMAND.checkout.create &&
          command.kind !== THREAD_COMMAND.checkout.createManaged
        ) {
          showDraftError("This proposal cannot use that creation command.");
          return false;
        }
        const outcome = await createPlannerProposalTask(
          checkoutThreadClient,
          plannerReview,
          command,
        );
        if (outcome.status !== "confirmed") {
          showDraftError(outcome.message);
          if (outcome.existingThread !== undefined) {
            const existing = outcome.existingThread;
            void checkoutThreadController.refreshNavigation();
            checkoutThreadControllers.restoreDraft(existing.id, "", outcome.message);
            await controller.openThread(THREAD_ROUTE.checkout, existing);
          }
          return false;
        }
        created = outcome.creation;
        firstMessageSent = outcome.firstMessageSent === true;
        // Planner confirmation used its own route; update navigation without
        // delaying the confirmed task's ordinary first-turn path on another read.
        void checkoutThreadController.refreshNavigation();
      }
      if (created?.kind !== "managed-thread-created" && created?.kind !== "thread-created") {
        if (attempt && creationRefused) await attempt.notCreated();
        showDraftError(
          checkoutThreadController.lastExecuteError.current?.message ??
            "The thread could not be created.",
        );
        return attempt !== undefined;
      }
      if (
        created.kind === "managed-thread-created" &&
        created.checkout.kind === "managed-worktree"
      ) {
        worktreeLaunch?.update({
          phase: "ready",
          target: {
            projectId: created.thread.projectId,
            thread: {
              threadId: created.thread.id,
              checkoutId: created.checkout.id,
            },
          },
        });
      }
      createdThreadId = String(created.thread.id);
      const checkoutId =
        created.kind === "managed-thread-created" ? created.checkout.id : created.thread.checkoutId;
      await attempt?.created(createdThreadId, checkoutId);
      await linkStartedTodo(sentFromTodo, THREAD_ROUTE.checkout, String(created.thread.id));
      // The branch Start a fix handed in now belongs to this thread; the next
      // draft must not open on it, unless a newer draft already superseded this send.
      if (ownsDraftMetadata("branch")) {
        setPendingDraftBranch(undefined);
      }
      // A draft whose Coordinator option is on makes its thread a coordinator
      // before the first message, so the opening turn already runs under the
      // coordinator's read-only gate. A refusal (a fifth coordinator, a window
      // that is not local) leaves an ordinary thread with the prompt unsent.
      if (
        capturedCoordinator !== undefined &&
        String(capturedCoordinator) === String(project.id) &&
        plannerReview === undefined
      ) {
        if (ownsDraftMetadata("coordinator")) {
          setPendingDraftCoordinator(undefined);
          setPendingDraftCoordinatorChoices({});
        }
        const { workerLevel, bounds, places } = capturedCoordinatorChoices;
        const made = await checkoutThreadController.execute(
          setCheckoutThreadCoordinator(created.thread, true, workerLevel),
        );
        // The bounds are a second journaled change on the coordinator; a
        // refusal leaves it coordinating under the defaults, prompt unsent.
        const bounded =
          made?.kind !== "thread-updated" || bounds === undefined
            ? made
            : await checkoutThreadController.execute(
                setCheckoutThreadCoordinatorBounds(made.thread, bounds),
              );
        // Nothing was given out yet, so the places reach no work and need no preview.
        const wanted = placesFrom(project.id, places ?? NO_PLACES);
        const placed =
          bounded?.kind !== "thread-updated" || samePlaces(wanted, NO_PLACES)
            ? bounded
            : await checkoutThreadController.execute(
                setCheckoutThreadCoordinatorScope(bounded.thread, wanted),
              );
        if (
          made?.kind !== "thread-updated" ||
          bounded?.kind !== "thread-updated" ||
          placed?.kind !== "thread-updated"
        ) {
          const refusal = `${
            made?.kind !== "thread-updated"
              ? "The thread was created, but it could not become a coordinator"
              : bounded?.kind === "thread-updated"
                ? "The coordinator was created for its home Project only"
                : samePlaces(wanted, NO_PLACES)
                  ? "The coordinator was created with the default bounds"
                  : "The coordinator was created with the default bounds, for its home Project only"
          }: ${checkoutThreadController.lastExecuteError.current?.message ?? "this computer refused the change."}`;
          // A start the composer stays on leaves the thread closed; its row
          // under the composer offers Open.
          if (stay === undefined) {
            setHomeOpen(false);
            await controller.openThread(THREAD_ROUTE.checkout, created.thread);
          }
          if (!attempt)
            checkoutThreadControllers.restoreDraft(
              created.thread.id,
              input.prompt,
              refusal,
              input.typedByPerson === true,
            );
          // The prompt then waits in first-message recovery, which does not
          // know why, so the open thread says it.
          else if (stay === undefined)
            sayAboutThread.current(
              String(created.thread.id),
              couldNot("start the coordinator", refusal),
            );
          showDraftError(refusal);
          return attempt !== undefined;
        }
      }
      // The thread opens before its first turn starts, so tell its own
      // controller which prompt is coming. Otherwise the transcript reads the
      // empty journal and calls the thread empty until the turn is durable.
      checkoutThreadControllers.announceFirstPrompt(created.thread.id, input.prompt);
      firstPromptAnnouncedFor = created.thread.id;
      // Open the durable thread before staging images so an upload failure
      // retries on this thread instead of creating another.
      if (stay === undefined) {
        setHomeOpen(false);
        const opened = await controller.openThread(THREAD_ROUTE.checkout, created.thread);
        if (!opened && hasStorageOriginal(input.images ?? []))
          throw new StorageSelectionError("Open the new thread and choose the original again.");
      }
      if (firstMessageSent) {
        worktreeLaunch?.update({ turn: "started" });
        checkoutThreadControllers.refreshConversation(created.thread.id);
        return true;
      }
      const attachmentIds = await stageCodeImages(created.thread.id, input.images ?? []);
      if (input.images?.length)
        cancelLinks = await bindStorageFiles(
          input.images,
          created.thread.id,
          attachmentIds,
          created.thread,
        );
      worktreeLaunch?.update({ turn: "starting" });
      const firstTurnStarted = await checkoutThreadController.startThreadTurn({
        ...(attempt === undefined
          ? {}
          : { firstSend: { operationId, dispatch: attempt.dispatch, refused: attempt.refused } }),
        threadId: created.thread.id,
        checkoutId,
        prompt: input.prompt,
        ...(input.typedByPerson === true ? { typedByPerson: true as const } : {}),
        ...(input.computerUseSelection === undefined
          ? {}
          : { computerUseSelection: input.computerUseSelection }),
        ...(input.extensionSelections === undefined || input.extensionSelections.length === 0
          ? {}
          : { extensionSelections: input.extensionSelections }),
        ...(input.threadMentionIds === undefined || input.threadMentionIds.length === 0
          ? {}
          : { threadMentionIds: input.threadMentionIds }),
        ...(attachmentIds.length === 0 ? {} : { attachmentIds }),
      });
      if (!firstTurnStarted) {
        const refusal = checkoutThreadController.lastStartRefusal.current;
        showDraftError(
          refusal ?? "The thread was created, but its first provider turn could not be started.",
        );
        // Withdraw the provisional prompt while the host outcome is checked.
        checkoutThreadControllers.announceFirstPrompt(created.thread.id, undefined);
        // Only planner confirmations still use the planner’s own retry flow.
        if (!attempt)
          checkoutThreadControllers.restoreDraft(
            created.thread.id,
            input.prompt,
            refusal,
            input.typedByPerson === true,
            checkoutThreadController.lastRefusedTurn.current,
          );
        return attempt !== undefined;
      }
      // The window-level create controller owns the command, while the open
      // thread's transcript belongs to its per-thread controller. Opening the
      // thread before the turn starts can make that controller hydrate an
      // honestly empty journal. Notify that exact controller after the
      // operation is durable; the registry queues the refresh if React has not
      // published the controller slot yet.
      cancelLinks = undefined;
      await attempt?.accept();
      worktreeLaunch?.update({ turn: "started" });
      checkoutThreadControllers.refreshConversation(created.thread.id);
      stay?.report({ status: "started", threadId: String(created.thread.id) });
      return true;
    } catch (error) {
      // A failed acknowledgement cannot establish that the prompt was unsent.
      if (firstPromptAnnouncedFor !== undefined) {
        checkoutThreadControllers.announceFirstPrompt(firstPromptAnnouncedFor, undefined);
        if (!attempt)
          checkoutThreadControllers.restoreDraft(
            firstPromptAnnouncedFor,
            input.prompt,
            undefined,
            input.typedByPerson === true,
          );
      }
      showDraftError(
        error instanceof Error && error.message !== ""
          ? error.message
          : "The thread could not be created.",
      );
      return attempt !== undefined;
    } finally {
      if (cancelLinks) await cancelLinks();
      input.images?.forEach(cancelStorageFile);
      attempt?.finish();
      worktreeLaunch?.finish();
      if (stay === undefined && submitOwner !== undefined) {
        setDraftCreating(false, submitOwner);
      }
    }
  }

  async function handleDraftCreateThread(
    start:
      | ThreadRoute
      | typeof TEXT_WELCOME_KEY
      | {
          readonly fromProject: typeof THREAD_ROUTE.text;
          readonly modelOptionValues:
            | import("@octant/contracts/providers").ProviderModelOptionValues
            | undefined;
        },
    prompt: string,
    draftProjectId?: ProjectId,
    images?: ReadonlyArray<File>,
    threadMentionIds?: ReadonlyArray<import("@octant/contracts").MentionableThreadId>,
    issueContext?: import("@octant/contracts").GithubIssueContextRequest,
    linearIssueContext?: import("@octant/contracts").LinearIssueContextRequest,
    computerUseSelection?: import("@octant/contracts/extensions").ExtensionSelection,
    extensionSelections?: ReadonlyArray<import("@octant/contracts/extensions").ExtensionSelection>,
    // The access posture the composer submitted with. Absent only on paths
    // that do not offer the choice; a Project default is not a substitute for
    // a posture the user explicitly changed.
    executionPolicy?: import("@octant/contracts/providers").ProviderExecutionPolicy,
    permissionPersistence?: import("@octant/contracts/providers").PermissionPersistence,
    draftModelOptions?: import("@octant/contracts/providers").ProviderModelOptionValues,
    initiatingPaneId?: PaneId,
    terminalSession?: import("@octant/contracts").TerminalSessionImportRequest,
    workingFolder?: import("@octant/contracts").ThreadWorkingFolderChoice,
    stay?: import("./composer/draftStartStay").DraftStartStay,
    draftGeneration?: number,
  ): Promise<boolean> {
    const overview = typeof start !== "string";
    // The welcome pane keeps its own draft alongside New thread.
    const welcome = start === TEXT_WELCOME_KEY;
    const mode = overview ? start.fromProject : welcome ? THREAD_ROUTE.text : start;
    const modelOptionValues = overview ? start.modelOptionValues : draftModelOptions;
    const typedClaim = typedSendClaim(prompt);
    const sentFromTodo = overview ? undefined : todoStartOfSentDraft(mode);
    const paneToReset =
      initiatingPaneId ??
      (mode === THREAD_ROUTE.text || mode === THREAD_ROUTE.folder || mode === THREAD_ROUTE.checkout
        ? controller.workspace?.activePaneIds[mode]
        : undefined);
    const fromWelcome = welcome && paneToReset !== undefined;
    const scope = overview
      ? overviewDraftScope(mode, draftProjectId)
      : fromWelcome
        ? welcomeDraftScope(paneToReset)
        : newThreadDraftScope(mode);
    // The start screen's choice of the new thread's agents' model. A Project
    // overview's form offers none, so its thread carries none.
    const agentsDraftKey =
      overview || (mode !== THREAD_ROUTE.text && mode !== THREAD_ROUTE.folder)
        ? undefined
        : fromWelcome
          ? TEXT_WELCOME_KEY
          : mode;
    const helperModel =
      agentsDraftKey === undefined
        ? undefined
        : draftAgentsModelToSend(agentsDraftKey, agentsModelSettings);
    // The level the composer shows, by its own rule. A start that stays brings
    // the one it was sent with: the next draft in the composer may have another.
    const shownWorkMode =
      overview || mode !== THREAD_ROUTE.folder || stay !== undefined
        ? undefined
        : draftFolderMode({
            picked: newTaskDrafts.readAccessMode(scope),
            defaults: guardrailDefaults,
            projectId: draftProjectId,
            onServer:
              serverCodeProjectFor(serverCheckoutProjects.folderProjects, draftProjectId) !==
              undefined,
          });
    const folderThreadAccess =
      stay !== undefined
        ? stay.folderThreadAccess
        : shownWorkMode === undefined
          ? undefined
          : folderThreadAccessOfMode(shownWorkMode);
    const source: FirstSendSource = {
      drafts: newTaskDrafts,
      scope,
      generation: draftGeneration ?? newTaskDrafts.generation(scope),
      queued: stay?.queued,
      prompt,
      images,
      ...typedClaim,
      background: stay !== undefined,
    };
    const submitOwner =
      stay === undefined ? beginDraftCreate(mode, scope, source.generation) : undefined;
    let attempt: FirstSendAttempt | undefined;
    let cancelLinks: CancelStorageLinks;
    // A start the composer stays on (⌘↩) leaves the window on the draft: the
    // thread is not opened, and a refusal goes to that composer, which is
    // already the next draft.
    let createdThreadId: string | undefined;
    const showDraftError = (message: string | undefined): void => {
      if (stay === undefined) {
        if (submitOwner !== undefined) setDraftError(message, submitOwner);
      } else if (message !== undefined)
        stay.report({
          status: "refused",
          reason: message,
          ...(createdThreadId === undefined ? {} : { threadId: createdThreadId }),
          ...(attempt === undefined ? {} : { pendingRecovery: true }),
        });
    };
    if (stay === undefined && submitOwner !== undefined) {
      setDraftCreating(true, submitOwner);
      setDraftError(undefined, submitOwner);
      setDraftPendingMessage(undefined, submitOwner);
      setRailPlaceholder(undefined);
    }
    let firstPromptAnnouncedFor: import("@octant/contracts").ThreadId | undefined;
    try {
      if (mode === THREAD_ROUTE.text) {
        const draftSelection = preferredFolderlessSelection;
        if (draftSelection === undefined && folderlessProviderGroups.length > 0) {
          showDraftError(
            folderlessProviderGroups.every((group) => group.keptBack === true)
              ? OCTANT_HARNESS_OFF_MESSAGE
              : "No model is visible for this thread. Re-enable a model in Settings first.",
          );
          return false;
        }
        const title = promptTitle(prompt);
        const folderlessThreadDraftProjectId =
          draftProjectId ??
          (controller.workspace === undefined || activePaneId === undefined
            ? undefined
            : activeDraftProjectId(controller.workspace.layouts[THREAD_ROUTE.text], activePaneId));
        const submissionId = decodeFolderlessSubmissionId(
          stay?.queued?.mode === THREAD_ROUTE.text ? stay.queued.submissionId : crypto.randomUUID(),
        );
        attempt = await reserveFirstSend(
          source,
          { mode: THREAD_ROUTE.text, submissionId },
          folderlessThreadDraftProjectId,
          draftSelection?.providerInstanceId,
        );
        // A welcome belongs to its pane. Move only the generation that issued
        // this command, including when the create response never arrives.
        if (
          fromWelcome &&
          stay === undefined &&
          source.generation === newTaskDrafts.generation(scope)
        ) {
          discardNewTaskDraftForPane(newTaskDrafts, THREAD_ROUTE.text, String(paneToReset));
        }
        let refused = false;
        const folderlessExecuteOptions = {
          silent: stay !== undefined,
          onFailure: (category: string) => {
            refused = ["invalid", "unsupported", "stale", "tools-changed"].includes(category);
          },
        };
        const result = await folderlessThreadController.execute(
          {
            kind: THREAD_COMMAND.text.create,
            threadId: decodeThreadId(attempt.threadId),
            title,
            ...(folderlessThreadDraftProjectId === undefined
              ? {}
              : { projectId: folderlessThreadDraftProjectId }),
            ...(issueContext === undefined ? {} : { issueContext }),
            ...(linearIssueContext === undefined ? {} : { linearIssueContext }),
            ...(helperModel === undefined ? {} : { helperModel }),
          },
          folderlessExecuteOptions,
        );
        if (result?.kind !== "thread-created") {
          if (refused) await attempt.notCreated();
          showDraftError(
            folderlessThreadController.lastExecuteError.current ??
              folderlessThreadController.errorMessage ??
              "The thread could not be created.",
          );
          return true;
        }
        createdThreadId = String(result.thread.id);
        // A new thread starts at Use Settings: the choice went with this one.
        if (agentsDraftKey !== undefined) setDraftAgentsModel(agentsDraftKey, undefined);
        await attempt.created(createdThreadId);
        await linkStartedTodo(sentFromTodo, THREAD_ROUTE.text, String(result.thread.id));
        let thread = result.thread;
        if (
          overview &&
          !(await openCreatedFolderlessThread(
            thread.id,
            thread.title,
            "",
            folderlessThreadDraftProjectId,
          ))
        )
          return true;
        if (
          draftSelection !== undefined &&
          (thread.providerInstanceId !== draftSelection.providerInstanceId ||
            thread.modelId !== draftSelection.modelId ||
            modelOptionValues !== undefined)
        ) {
          const changed = await folderlessThreadController.execute(
            {
              kind: THREAD_COMMAND.text.changeProvider,
              threadId: thread.id,
              expectedVersion: thread.version,
              providerInstanceId: draftSelection.providerInstanceId,
              modelId: draftSelection.modelId,
              ...(modelOptionValues === undefined ? {} : { modelOptionValues }),
            },
            folderlessExecuteOptions,
          );
          if (changed?.kind !== "thread-updated") {
            showDraftError(
              folderlessThreadController.lastExecuteError.current ??
                "The selected provider and model could not be applied.",
            );
            return true;
          }
          thread = changed.thread;
        }
        if (
          stay === undefined &&
          !overview &&
          !(await openCreatedFolderlessThread(
            thread.id,
            thread.title,
            "",
            folderlessThreadDraftProjectId,
          ))
        ) {
          return true;
        }
        const draftExtensionSelections =
          extensionSelections ?? (computerUseSelection === undefined ? [] : [computerUseSelection]);
        try {
          // Files staged on the welcome composer upload to the thread that now
          // exists, then leave with the first message, as a folder draft's images do.
          const attachmentIds: FolderlessAttachmentId[] = [];
          for (const file of images ?? []) {
            const attachmentId = decodeFolderlessAttachmentId(globalThis.crypto.randomUUID());
            await folderlessThreadController.upload({
              threadId: thread.id,
              attachmentId,
              displayName: pastedImageName(file),
              mediaType: file.type,
              bytes: new Uint8Array(await file.arrayBuffer()),
            });
            attachmentIds.push(attachmentId);
          }
          if (images?.length)
            cancelLinks = await bindStorageFiles(images, thread.id, attachmentIds, thread);
          // Each upload journals an attachment event on the thread and moves
          // its version on, so the send expects the version the host now
          // holds; the pre-upload version was refused as stale.
          const expectedVersion =
            attachmentIds.length === 0 || folderlessThreadClient === undefined
              ? thread.version
              : (await folderlessThreadClient.thread(thread.id)).thread.version;
          await attempt.dispatch();
          const sent = await folderlessThreadController.execute(
            {
              kind: THREAD_COMMAND.text.sendTurn,
              submissionId,
              ...(attachmentIds.length === 0 ? {} : { attachmentIds }),
              ...(draftExtensionSelections.length === 0
                ? {}
                : { extensionSelections: draftExtensionSelections }),
              threadId: thread.id,
              expectedVersion,
              prompt,
              ...typedClaim,
            },
            folderlessExecuteOptions,
          );
          if (
            sent?.kind !== "turn-created" ||
            sent.turn.threadId !== thread.id ||
            sent.turn.submissionId !== submissionId
          ) {
            if (refused) await attempt.refused();
            if (stay)
              showDraftError(
                folderlessThreadController.lastExecuteError.current ??
                  "Check the first message in its thread.",
              );
            return true;
          }
          cancelLinks = undefined;
          await attempt.accept();
        } catch (error) {
          if (error instanceof StorageSelectionError) throw error;
          if (stay) showDraftError("Check the first message in its thread.");
          return true;
        }
        stay?.report({ status: "started", threadId: String(thread.id) });
      } else if (mode === THREAD_ROUTE.checkout) {
        const destinationHostId = refuseUnlessCreatableDestination({
          action: THREAD_COMMAND.checkout.create,
          requiredCapability: THREAD_ROUTE.checkout,
          onlyThisHost: true,
          onRefuse: (reason) => showDraftError(reason),
        });
        if (destinationHostId === undefined) return false;
        const resolution = resolveDraftProject({
          draftProjectId,
          candidates: projectController.projects,
          activeProject: projectController.activeProject,
        });
        if (resolution.kind === "unresolved-selection") {
          showDraftError(unresolvedDraftProjectMessage(projectController.status));
          return false;
        }
        const project = resolution.project;
        // Two different problems wore one sentence. "No active checkout Project"
        // sent the user hunting for a Project they had already chosen when the
        // real answer was that Code had not finished loading on this host.
        if (project?.type !== THREAD_ROUTE.checkout) {
          showDraftError("Choose a Project before starting a thread.");
          return false;
        }
        if (checkoutThreadController.bootstrap === undefined) {
          showDraftError(
            codeUnavailableMessage({
              status: checkoutThreadController.status,
              ...(checkoutThreadController.errorMessage === undefined
                ? {}
                : { errorMessage: checkoutThreadController.errorMessage }),
            }),
          );
          return false;
        }
        // A send can outrun the Project the user just chose. Wait for that
        // binding before asking for a checkout, so the request carries the
        // authority the selection was meant to grant.
        try {
          await awaitDraftProjectBinding(THREAD_ROUTE.checkout);
        } catch {
          showDraftError("That Project could not be selected. Choose it again before starting.");
          return false;
        }

        const prepared = await checkoutThreadController.execute({
          kind: "prepare-code-project-checkout",
          projectId: project.id,
        });
        if (prepared?.kind !== "checkout-prepared") {
          showDraftError(
            checkoutThreadController.lastExecuteError.current?.message ??
              checkoutNotPreparedMessage(project.name),
          );
          return false;
        }
        if (prepared.checkout.head.kind !== "branch") {
          showDraftError("Create or select a branch before starting a thread.");
          return false;
        }
        const checkoutDraftSelection = resolveDraftProviderSelection(
          checkoutProviderGroups,
          checkoutDraftPreferredSelection,
        );
        const providerInstanceId =
          checkoutDraftSelection?.providerInstanceId ?? codeProviderChoices[0]?.instanceId;
        const modelId = checkoutDraftSelection?.modelId ?? codeProviderChoices[0]?.modelId;
        if (providerInstanceId === undefined || modelId === undefined) {
          showDraftError(
            "No provider is available. Configure a provider before starting a thread.",
          );
          return false;
        }
        const timestamp = new Date().toISOString();
        const title = promptTitle(prompt);
        const operationId = decodeCodeOperationId(crypto.randomUUID());
        attempt = await reserveFirstSend(
          source,
          { mode: THREAD_ROUTE.checkout, operationId },
          project.id,
          providerInstanceId,
          false,
          prepared.checkout.id,
        );
        const thread = decodeThreadWithCheckout({
          id: attempt.threadId,
          projectId: project.id,
          bindingRevisionId: prepared.bindingRevisionId,
          repositoryId: prepared.checkout.repositoryId,
          checkoutId: prepared.checkout.id,
          ...workingFolder,
          title,
          lifecycle: "active",
          providerInstanceId,
          modelId,
          ...(executionPolicy === undefined
            ? threadAccessOf(
                defaultPermissionModeFor({
                  project,
                  settings: checkoutThreadController.bootstrap.settings,
                }),
              )
            : { executionPolicy }),
          permissionPersistence:
            permissionPersistence ??
            checkoutThreadController.bootstrap.settings.defaultPermissionPersistence,
          deliveryTarget: {
            branchIntent: prepared.checkout.head.name,
            remoteName: "origin",
            proposedBaseRepository: `local/${project.name}`,
            proposedBaseBranch: "development",
            outcomeKind: "local-implementation",
            confirmedAt: timestamp,
          },
          version: 1,
          createdAt: timestamp,
          updatedAt: timestamp,
        });
        let creationRefused = false;
        const created = await checkoutThreadController.execute(
          {
            kind: THREAD_COMMAND.checkout.create,
            thread,
            ...(terminalSession === undefined ? {} : { terminalSession }),
          },
          undefined,
          undefined,
          () => {
            creationRefused = true;
          },
        );
        if (created?.kind !== "thread-created") {
          if (creationRefused) await attempt.notCreated();
          showDraftError("The thread could not be created.");
          return true;
        }
        await attempt.created(created.thread.id, created.thread.checkoutId);
        await linkStartedTodo(sentFromTodo, THREAD_ROUTE.checkout, String(created.thread.id));
        firstPromptAnnouncedFor = created.thread.id;
        checkoutThreadControllers.announceFirstPrompt(created.thread.id, prompt);
        setHomeOpen(false);
        const opened = await controller.openThread(THREAD_ROUTE.checkout, created.thread);
        if (!opened && hasStorageOriginal(images ?? []))
          throw new StorageSelectionError("Open the new thread and choose the original again.");
        const attachmentIds = await stageCodeImages(created.thread.id, images ?? []);
        if (images?.length)
          cancelLinks = await bindStorageFiles(
            images,
            created.thread.id,
            attachmentIds,
            created.thread,
          );
        const firstTurnStarted = await checkoutThreadController.startThreadTurn({
          ...(attachmentIds.length ? { attachmentIds } : {}),
          firstSend: { operationId, dispatch: attempt.dispatch, refused: attempt.refused },
          threadId: created.thread.id,
          checkoutId: created.thread.checkoutId,
          prompt,
          ...typedClaim,
          ...(computerUseSelection === undefined ? {} : { computerUseSelection }),
        });
        if (!firstTurnStarted) {
          checkoutThreadControllers.announceFirstPrompt(created.thread.id, undefined);
          const refusal = checkoutThreadController.lastStartRefusal.current;
          showDraftError(
            refusal ?? "The thread was created, but its first provider turn could not be started.",
          );
        }
        if (firstTurnStarted) {
          cancelLinks = undefined;
          await attempt.accept();
          checkoutThreadControllers.refreshConversation(created.thread.id);
        }
      } else if (mode === THREAD_ROUTE.folder) {
        const destinationHostId = refuseUnlessCreatableDestination({
          action: THREAD_COMMAND.folder.create,
          requiredCapability: THREAD_ROUTE.folder,
          onRefuse: (reason) => showDraftError(reason),
        });
        if (destinationHostId === undefined) return false;
        // Sent before the composer could name an access level. What it falls back
        // on may have arrived since, but the person has not seen it.
        if (folderThreadAccess === undefined && folderSettings.status === "loading") {
          showDraftError(codeUnavailableMessage({ status: "loading" }));
          return false;
        }
        const providerInstanceId = workProviderChoice?.instanceId;
        const modelId = workProviderChoice?.modelId;
        const title = promptTitle(prompt);
        const useScratchFolder =
          draftProjectId === undefined &&
          String(destinationHostId) === String(LOCAL_HOST_ID) &&
          hostPlatform !== "win32";
        let project:
          | { readonly id: ProjectId; readonly bindingRevisionId: BindingRevisionId }
          | undefined;
        let onServer = false;
        let scratchWarning: string | undefined;
        const queued = stay?.queued?.mode === THREAD_ROUTE.folder ? stay.queued : undefined;
        const requestId = decodeFolderTurnRequestId(queued?.requestId ?? crypto.randomUUID());
        const turnId = decodeFolderTurnId(queued?.turnId ?? crypto.randomUUID());
        const identity = {
          mode: THREAD_ROUTE.folder,
          requestId,
          turnId,
          authorityHostId: destinationHostId,
        } as const;
        if (useScratchFolder) {
          // Verify a provider is ready before making a folder on disk so a
          // refused start never leaves an empty scratch folder behind.
          if (providerInstanceId === undefined || modelId === undefined) {
            showDraftError(
              "No provider is available. Configure a provider before starting a thread.",
            );
            return false;
          }
          attempt = await reserveFirstSend(source, identity, undefined, providerInstanceId, true);
          const createdScratch = await projectController.createScratch(title, destinationHostId);
          if (createdScratch.status === "refused") {
            showDraftError(createdScratch.message);
            return false;
          }
          const latestRevision = createdScratch.project.bindingHistory.at(-1);
          if (latestRevision === undefined) {
            showDraftError("The thread's folder is not available.");
            return false;
          }
          project = {
            id: createdScratch.project.id,
            bindingRevisionId: latestRevision.revisionId,
          };
          scratchWarning = createdScratch.warning;
        } else {
          // A folder Project on a server is not in the Project catalog. Its thread
          // is made against the binding the host derives for it, in its folder,
          // with no issue, terminal session, or extension of this host.
          const resolution = resolveFolderDraftProject({
            draftProjectId,
            serverProjects: serverCheckoutProjects.folderProjects,
            candidates: projectController.projects.filter(
              (
                candidate,
              ): candidate is Extract<
                (typeof projectController.projects)[number],
                { type: typeof THREAD_ROUTE.folder }
              > => candidate.type === THREAD_ROUTE.folder && !isScratchProject(candidate),
            ),
            activeProject: activeWorkProject,
          });
          if (resolution.kind === "unresolved-selection") {
            showDraftError(unresolvedDraftProjectMessage(projectController.status));
            return false;
          }
          const serverFolderProject = resolution.kind === "server" ? resolution.project : undefined;
          onServer = serverFolderProject !== undefined;
          project =
            resolution.kind === "server"
              ? {
                  id: resolution.project.projectId,
                  bindingRevisionId: resolution.project.bindingRevisionId,
                }
              : resolution.project?.type === THREAD_ROUTE.folder
                ? {
                    id: resolution.project.id,
                    bindingRevisionId: resolution.project.bindingRevisionId,
                  }
                : undefined;
          if (project === undefined) {
            showDraftError("No active Project is available for this thread.");
            return false;
          }
          if (providerInstanceId === undefined || modelId === undefined) {
            showDraftError(
              "No provider is available. Configure a provider before starting a thread.",
            );
            return false;
          }
        }
        const bindingRevisionId = project.bindingRevisionId;
        if (attempt) await attempt.creating(project.id, bindingRevisionId);
        else
          attempt = await reserveFirstSend(
            source,
            identity,
            project.id,
            providerInstanceId,
            false,
            bindingRevisionId,
          );
        const created = await folderThreadClient.execute({
          kind: THREAD_COMMAND.folder.create,
          threadId: decodeThreadId(attempt.threadId),
          projectId: project.id,
          title,
          providerInstanceId,
          modelId,
          ...(modelOptionValues === undefined ? {} : { modelOptionValues }),
          hostId: destinationHostId,
          bindingRevisionId,
          ...(workingFolder ?? { workingDirectory: decodeThreadWorkingDirectory(".") }),
          ...(issueContext === undefined || onServer ? {} : { issueContext }),
          ...(linearIssueContext === undefined || onServer ? {} : { linearIssueContext }),
          ...(terminalSession === undefined || onServer ? {} : { terminalSession }),
          // A thread on another computer follows that computer's settings.
          ...(helperModel === undefined || onServer ? {} : { helperModel }),
          ...(folderThreadAccess === undefined ? {} : { access: folderThreadAccess }),
        });
        if (!("kind" in created) || created.kind !== "thread-created") {
          showDraftError("The thread could not be created.");
          return true;
        }
        createdThreadId = String(created.thread.id);
        if (agentsDraftKey !== undefined && !onServer)
          setDraftAgentsModel(agentsDraftKey, undefined);
        await attempt.created(created.thread.id, created.thread.bindingRevisionId);
        await linkStartedTodo(sentFromTodo, THREAD_ROUTE.folder, String(created.thread.id));
        if (stay === undefined) {
          setHomeOpen(false);
          const opened = await controller.openThread(THREAD_ROUTE.folder, created.thread);
          if (!opened && hasStorageOriginal(images ?? []))
            throw new StorageSelectionError("Open the new thread and choose the original again.");
        }
        if (scratchWarning !== undefined) {
          threadNotices.say(String(created.thread.id), {
            tone: "warning",
            text: scratchWarning,
          });
        }
        await folderThreadNavigation.refresh();

        try {
          const attachmentIds = await stageWorkImages(created.thread.id, images ?? []);
          if (images?.length)
            cancelLinks = await bindStorageFiles(
              images,
              created.thread.id,
              attachmentIds,
              created.thread,
            );
          await attempt.dispatch();
          const started = await folderTurnClient.startFirstTurn({
            kind: THREAD_COMMAND.folder.startTurn,
            ...(computerUseSelection === undefined || onServer ? {} : { computerUseSelection }),
            ...(extensionSelections === undefined || extensionSelections.length === 0
              ? {}
              : { extensionSelections }),
            requestId,
            threadId: created.thread.id,
            turnId,
            prompt,
            ...typedClaim,
            authority: {
              hostId: destinationHostId,
              projectId: project.id,
              bindingRevisionId,
              ...(created.thread.workingFolderId === undefined
                ? {}
                : { workingFolderId: created.thread.workingFolderId }),
              workingDirectory:
                created.thread.workingDirectory ?? decodeThreadWorkingDirectory("."),
              confinementPosture: "project-root-confined",
              providerInstanceId,
              modelId,
            },
            ...(attachmentIds.length === 0 ? {} : { attachmentIds }),
            ...(threadMentionIds === undefined || threadMentionIds.length === 0
              ? {}
              : { threadMentionIds }),
          });
          if (
            started.kind !== "accepted" ||
            started.turn.threadId !== created.thread.id ||
            started.turn.projectId !== created.thread.projectId ||
            started.turn.requestId !== requestId ||
            started.turn.turnId !== turnId
          ) {
            if (started.kind === "not-created" && started.requestId === requestId)
              await attempt.refused();
            if (stay)
              showDraftError(
                started.kind === "accepted"
                  ? "Check the first message in its thread."
                  : started.message,
              );
            return true;
          }
          cancelLinks = undefined;
          await attempt.accept();
        } catch (error) {
          if (error instanceof StorageSelectionError) throw error;
          if (
            error instanceof FolderTurnClientFailure &&
            error.category !== undefined &&
            ["invalid", "unsupported", "stale", "tools-changed"].includes(error.category)
          )
            await attempt.refused();
          if (stay) showDraftError("Check the first message in its thread.");
          return true;
        }
        if (stay !== undefined) {
          void folderThreadNavigation.refresh();
          stay.report({ status: "started", threadId: String(created.thread.id) });
        }
      }
      return true;
    } catch (error) {
      if (firstPromptAnnouncedFor !== undefined)
        checkoutThreadControllers.announceFirstPrompt(firstPromptAnnouncedFor, undefined);
      const detail =
        error instanceof Error && error.message.trim() !== ""
          ? error.message
          : "Review the provider and project status.";
      if (
        attempt &&
        !createdThreadId &&
        error instanceof FolderThreadClientFailure &&
        (error.status === 400 || error.status === 409)
      )
        await attempt.notCreated();
      showDraftError(
        attempt ? `${detail} Check the first message in recovery before trying again.` : detail,
      );
      return attempt !== undefined;
    } finally {
      if (cancelLinks) await cancelLinks();
      images?.forEach(cancelStorageFile);
      attempt?.finish();
      if (stay === undefined && submitOwner !== undefined) {
        setDraftCreating(false, submitOwner);
        setDraftPendingMessage(undefined, submitOwner);
      }
    }
  }

  function openCommandProject(target: CommandProject): void {
    const project = projectController.allProjects.find(
      (candidate) => String(candidate.id) === target.projectId,
    );
    if (project === undefined) return;
    void openSelectedProject(project);
  }

  async function addZenTerminal(
    sourceContext: import("@octant/contracts/zen").ZenSourceContext,
  ): Promise<void> {
    const target = resolveZenTerminalPinTarget(
      sourceContext,
      checkoutThreadController.bootstrap?.threads ?? [],
    );
    if (target === undefined) return;
    const terminalId = decodeCodeTerminalId(crypto.randomUUID());
    const started = await checkoutThreadController.client.executeOperation({
      kind: "start-terminal",
      operationId: decodeCodeOperationId(crypto.randomUUID()),
      threadId: target.threadId,
      checkoutId: target.checkoutId,
      terminalId,
      columns: 100,
      rows: 30,
      credentialRefs: [],
    });
    if (started.kind !== "terminal-state" || started.state !== "running") return;
    await zen.pinTerminal({ ...target, terminalId });
  }

  /**
   * Opens the person's own shell at the root of the checkout Project this window
   * holds, with no thread, and pins it. The host decides the root and whether
   * this window may open it; a refusal leaves the space as it was.
   */
  async function addZenProjectTerminal(
    projectId: ProjectId,
    folder?: string,
    program?: "provider",
  ): Promise<CodeTerminalId | undefined> {
    const terminalId = decodeCodeTerminalId(crypto.randomUUID());
    // No card means no way back to a shell: a Project terminal has no thread
    // or listing to reopen it from, so one without a card stops rather than
    // run unseen. Stopping a shell the host never started is refused harmlessly.
    const stop = () =>
      projectTerminalClient
        .execute({ kind: "stop", projectId, terminalId })
        .then(() => undefined)
        .catch(() => undefined);
    let started;
    try {
      started = await projectTerminalClient.execute({
        kind: "start",
        projectId,
        terminalId,
        columns: 100,
        rows: 30,
        ...(activeMode === THREAD_ROUTE.folder &&
        activeFolderThreadId !== undefined &&
        folderThreadNavigation.bootstrap?.threads.some(
          (thread) =>
            String(thread.id) === String(activeFolderThreadId) && thread.projectId === projectId,
        )
          ? { folderThreadId: decodeThreadId(String(activeFolderThreadId)) }
          : {}),
        ...(folder === undefined ? {} : { folder }),
        // The host refuses it without the Work task, so nothing is guessed.
        ...(program === undefined ? {} : { program }),
      });
    } catch {
      // The reply was lost, not necessarily the start.
      setWindowNotice(
        couldNot("start the Project terminal", "This computer did not confirm that it started."),
      );
      await stop();
      return undefined;
    }
    if (started.kind === "project-terminal-refused") {
      setWindowNotice(couldNot("start the Project terminal", started.message));
      return undefined;
    }
    if (started.kind !== "project-terminal" || started.terminal.state !== "running") {
      return undefined;
    }
    if (await zen.pinProjectTerminal({ projectId, terminalId })) return terminalId;
    await stop();
    return undefined;
  }

  async function runProjectAction(
    projectId: ProjectId,
    action: ProjectAction,
    folder?: string,
  ): Promise<void> {
    const view = activeCheckoutThreadView;
    if (
      action.preparesWorktrees === true &&
      folder === undefined &&
      activeMode === THREAD_ROUTE.checkout &&
      view?.checkout.kind === "managed-worktree" &&
      String(view.thread.projectId) === String(projectId)
    ) {
      setPreparationTarget({
        projectId,
        thread: {
          threadId: view.thread.id,
          checkoutId: view.checkout.id,
          ...(view.checkout.head.kind === "none" ? {} : { head: view.checkout.head.oid }),
        },
      });
      return;
    }
    setProjectActionRun({
      open: true,
      target: {
        projectId,
        actionId: action.id,
        ...(activeMode === THREAD_ROUTE.folder &&
        activeFolderThreadId !== undefined &&
        folderThreadNavigation.bootstrap?.threads.some(
          (thread) => thread.id === activeFolderThreadId && thread.projectId === projectId,
        )
          ? { folderThreadId: decodeThreadId(String(activeFolderThreadId)) }
          : {}),
        ...(folder === undefined ? {} : { folder }),
        ...(activeMode !== THREAD_ROUTE.checkout ||
        view === undefined ||
        String(view.thread.projectId) !== String(projectId)
          ? {}
          : {
              thread: {
                threadId: view.thread.id,
                checkoutId: view.checkout.id,
                ...(view.checkout.head.kind === "none" ? {} : { head: view.checkout.head.oid }),
              },
            }),
      },
    });
  }

  function addZenBrowser(sourceContext: import("@octant/contracts/zen").ZenSourceContext): void {
    if (sourceContext.threadKind === THREAD_ROUTE.text) return;
    void zen.dockResearch({
      thread: {
        mode: sourceContext.threadKind,
        threadId: decodeThreadId(sourceContext.threadId),
      },
    });
  }

  /**
   * The commands this window offers, rebuilt from the same authoritative state
   * the visible controls read. Each entry closes over the callback its ordinary
   * control already uses, so a command is a second route to an action, never a
   * second authority for it.
   */
  // Project action visibility leaves the host’s execution policy untouched.
  const actionsProject = projectController.projects.find(
    (project) =>
      ((project.type === THREAD_ROUTE.checkout && developerControls) ||
        (project.type === THREAD_ROUTE.folder && project.developerTools?.enabled === true)) &&
      project.lifecycle === "active" &&
      project.id === activeProjectId,
  );
  const serverActionsProject =
    activeMode === THREAD_ROUTE.checkout
      ? serverCodeProjectFor(serverCheckoutProjects.projects, activeProjectId)
      : activeMode === THREAD_ROUTE.folder
        ? serverCheckoutProjects.folderProjects.find(
            (project) =>
              project.projectId === activeProjectId && project.developerToolsEnabled === true,
          )
        : undefined;
  const activeProjectActions =
    actionsProject?.type === THREAD_ROUTE.checkout || actionsProject?.type === THREAD_ROUTE.folder
      ? (actionsProject.actions ?? NO_PROJECT_ACTIONS)
      : (serverActionsProject?.actions ?? NO_PROJECT_ACTIONS);
  const actionsRecipient =
    actionsProject === undefined
      ? serverActionsProject === undefined
        ? undefined
        : { id: serverActionsProject.projectId, name: serverActionsProject.name }
      : { id: actionsProject.id, name: actionsProject.name };
  // A worker opened from its Project keeps its commands when Show workers hides its sidebar row.
  // Read the same thread state that the command will use for Undo.
  const frontThreadRow =
    replyDetailThread === undefined
      ? undefined
      : threadRestRow(replyDetailThread.mode, replyDetailThread.threadId);
  terminalShell.current = {
    layout: controller.presentedLayout,
    narrow: isNarrow,
    dock: {
      threadId: dockThread?.mode === THREAD_ROUTE.checkout ? dockThread.threadId : undefined,
      open: dockPresentedOpen && !panelHeld,
      tabs: displayedDockState.tabs,
    },
    bottom: {
      open: bottomPanelPresentedOpen,
      tabs: renderedBottomPanelState.tabs,
      shown: activeBottomSurface?.id,
    },
    activatePane: controller.activatePane,
    selectDockTab,
    openBottomTool,
  };
  // A place a plugin contributes is offered here where the rail offers it, and
  // opens as it does from there: over whatever page was showing.
  const contributedPlaces = new Set(
    resolveSidebarDestinationContributions(THREAD_ROUTE.checkout, firstPartyPluginsEffective)
      .map((contribution) => contribution.destinationId)
      .filter(
        (id) =>
          (id !== "github-issues" || githubIssuesReadAvailable) &&
          (id !== "linear-issues" || linearIssuesRead),
      ),
  );
  const pluginPlaces = (
    places: ReadonlyArray<readonly [id: string, label: string, open: () => void]>,
  ) =>
    places
      .filter(([id]) => contributedPlaces.has(id))
      .map(([id, label, onOpen]) => ({ id, label, onOpen }));
  const paletteThreads: PaletteThreads = {
    read: () =>
      (
        [
          [
            THREAD_ROUTE.checkout,
            navigationModel.checkoutSidebarThreads.filter(
              (row) => row.projectConversation !== true,
            ),
          ],
          [THREAD_ROUTE.text, navigationModel.markedFolderlessThreadNavigation],
          [THREAD_ROUTE.folder, navigationModel.folderProjectThreads],
        ] as const
      )
        .filter(([mode]) => searchableModes.includes(mode))
        .flatMap(([mode, rows]) => rows.map((row) => ({ ...row, mode }))),
    frontThreadId: replyDetailThread?.threadId,
    projectNames: workingNowProjectNames,
    onOpenThread: openCommandThread,
  };
  const commonCommands = buildOctantCommands({
    projectNames: workingNowProjectNames,
    onNewCoordinator: startNewCoordinator,
    onNewThread: startNewThread,
    onOpenSearch: openThreadSearch,
    onSearchMessages: searchEveryThread,
    onOpenSettings: () => void openSettings(),
    ...(desktopWindow ? { onTroubleshoot: () => setTroubleshooting(true) } : {}),
    onToggleSidebar: () =>
      setSidebarCollapsedPersistent(!presentedSidebarCollapsed, { keepFocus: true }),
    destinations: [
      { id: "home", label: "Home", onOpen: openHome },
      { id: "inbox", label: "Inbox", onOpen: openInbox },
      { id: "todos", label: "Notebook", onOpen: openTodos },
      ...(
        [
          ["to-dos", "To-dos", "todos"],
          ["notes", "Notes", "note"],
          ["prompts", "Prompts", "prompt"],
        ] as const
      ).map(([id, label, view]) => ({
        id,
        label,
        within: "Notebook",
        onOpen: () => openTodosView(view),
      })),
      ...pluginPlaces([
        ["thread-board", "Board", openThreadBoard],
        ["pull-requests", "Pull requests", openPullRequests],
        ["github-issues", "Issues", openGithubIssues],
        ["linear-issues", "Linear", openLinearIssues],
      ]),
      ...(decisionSubject === undefined
        ? []
        : [{ id: "decisions", label: "Decisions", onOpen: openDecisions }]),
      { id: "automations", label: "Automations", onOpen: openAutomationCenter },
      { id: "agents", label: "Agents", onOpen: openAgentsCenter },
      { id: "artifact-library", label: "Artifacts", onOpen: openArtifactLibrary },
      // Not a sidebar place: Artifacts' header and this row open it.
      ...(imageGenerationClient === undefined
        ? []
        : [{ id: "image-library", label: "Image generator", onOpen: openImageLibrary }]),
      { id: "design-studio", label: "Design Studio", onOpen: () => void openDesignStudio() },
      { id: "projects", label: "Projects", onOpen: openProjects },
      // Named as the account menu names it.
      { id: "archive", label: "Archive", onOpen: openArchive },
    ],
    settingsPages: settingsCommandPages(
      (contributedSection) =>
        isSettingsSectionAvailable(contributedSection, firstPartyPluginsEffective),
      octantHarnessPageListed(controller.settings ?? {}, providerController.instances),
    )
      .filter(
        (section) =>
          section.nativeRequired === undefined ||
          (section.nativeRequired === "storageAvailable" &&
            localStorageAvailable(props.launch.serverUrl, props.hostBridge)),
      )
      .map((section) => ({
        sectionId: section.id,
        label: section.label,
        alsoFoundAs: section.alsoFoundAs,
        onOpen: () => void openSettings({ section: section.id }),
      })),
    dockTools: dockToolSurfaces.filter(
      (surface) =>
        dockToolUnavailableReason(
          surface.id,
          { hasAppleSimulator: dockHasAppleSimulator },
          true,
        ) === undefined,
    ),
    ...(focusedToolSource === undefined || controller.settingsOpen
      ? {}
      : { focusedToolCommands: focusedToolSource }),
    onOpenDockTool: (tool) => {
      const surface = RIGHT_UTILITY_DOCK_SURFACES.find((candidate) => candidate.id === tool.id);
      if (surface !== undefined) openDockTab(surface.id);
    },
    ...(controller.settings === undefined
      ? {}
      : {
          replyDetail: {
            defaultLevel: replyDetailSource.reading.defaultLevel,
            onSetDefault: (replyDetail: ReplyDetailLevel) =>
              void controller.updateSettings({ replyDetail }),
            ...(replyDetailThread === undefined
              ? {}
              : {
                  thread: {
                    level: effectiveReplyDetail(replyDetailSource.reading, replyDetailThread),
                    override: threadReplyDetailOverride(
                      replyDetailSource.reading.threads,
                      replyDetailThread,
                    ),
                    onSet: setCurrentThreadReplyDetail,
                  },
                }),
          },
        }),
    ...(replyDetailThread === undefined || frontThreadRow === undefined
      ? {}
      : {
          frontThread: {
            thread: frontThreadRow,
            onCustomSnooze: openSnooze,
            actions: threadRestRowActions(actions)[replyDetailThread.mode],
            ...(controller.workspace?.contextByMode[replyDetailThread.mode].host === "local" &&
            props.launch.serverUrl &&
            props.projectWindowCapability &&
            allDockToolButtons(dockToolButtons).some(
              (button) => button.id === "environment" && button.press.kind !== "refused",
            )
              ? {
                  onReviewMove: () => {
                    if (requestInlineMove(replyDetailThread.threadId)) return;
                    window.dispatchEvent(new Event(THREAD_MOVE_ASKED_EVENT));
                    if (readerOpen && !dockPresentedOpen) closeWorkspaceReaders();
                    openEnvironmentCard();
                  },
                }
              : {}),
          },
        }),
    onOpenReview: openReview,
    onNewTodo: openTodoQuickAdd,
    onNewNote: () => openTodosView("note", true),
    onNewPrompt: () => openTodosView("prompt", true),
    ...(projectCreateGithub === undefined
      ? {}
      : {
          onCloneRepositories: () =>
            openProjectCreate(THREAD_ROUTE.checkout, { source: "github", bulk: true }),
        }),
    ...(enabledModes(
      controller.settings ?? { textThreadsEnabled: true, folderThreadsEnabled: true },
    ).includes(THREAD_ROUTE.checkout)
      ? { onAddFolders: () => openProjectCreate(THREAD_ROUTE.checkout, { severalFolders: true }) }
      : {}),
    ...(nextWaiting === undefined ? {} : { onJumpToNextWaiting: jumpToNextWaiting }),
    ...(navigatorAvailable ? { onOpenNavigator: openNavigatorHere } : {}),
    ...(zen.enabled
      ? {
          onOpenZen: () => {
            if (zen.active) zen.exitZen();
            else void zen.enterZen();
          },
        }
      : {}),
    // The palette opens independently of Search. Its live rows already
    // carry their own Project, even when another Project is in front.
    threads: navigationThreads.filter(
      (thread) =>
        searchableModes.includes(thread.mode) && !projectConversationIds.has(thread.threadId),
    ),
    onOpenThread: openCommandThread,
    projects: projectController.projects
      .filter(
        (project) =>
          project.lifecycle === "active" &&
          enabledProjectTypes.has(project.type) &&
          !isScratchProject(project),
      )
      .map((project) => ({
        projectId: String(project.id),
        name: project.name,
        mode: project.type,
      })),
    onOpenProject: openCommandProject,
    skills: commandExtensions.skills,
    pluginServers: commandExtensions.pluginServers,
    appleProjects,
    ...(activeCheckoutThreadView === undefined || zen.active
      ? {}
      : { onOpenCodeSearch: requestCodeSearch }),
    ...(actionsRecipient === undefined || activeProjectActions.length === 0
      ? {}
      : {
          projectActions: activeProjectActions.map((action) => ({
            actionId: String(action.id),
            name: action.name,
            command: action.command,
            projectName: actionsRecipient.name,
          })),
          onRunProjectAction: (commandAction: { readonly actionId: string }) => {
            const action = activeProjectActions.find(
              (candidate) => String(candidate.id) === commandAction.actionId,
            );
            if (action !== undefined) void runProjectAction(actionsRecipient.id, action);
          },
        }),
    onOpenAppleProject: (project) => {
      // The thread's own controller, not the window's reader: the window's
      // reader binds to no thread and so knows no checkout to open against.
      const view = activeCheckoutThreadView;
      if (view === undefined) return;
      // The listing can name a Code-relative path longer than an Apple
      // project path. Refuse rather than throw on a branded decode.
      let projectPath;
      try {
        projectPath = decodeAppleProjectPath(project.projectPath);
      } catch {
        return;
      }
      void controller.openCodeSurface({
        kind: "apple-workbench",
        threadId: view.thread.id,
        title: "Apple workbench",
        projectPath,
      });
    },
  });

  const octantCommands: typeof commonCommands = prepareShutdown
    ? [
        ...commonCommands,
        {
          id: "prepare-shutdown",
          title: "Prepare to shut down",
          group: "Actions",
          keywords: ["move", "transfer", "shutdown", "quit", "computer"],
          action: { kind: "run", run: prepareShutdown },
        },
      ]
    : commonCommands;

  // The tools on screen: every tile the dock shows and the bottom panel's. The thread's own
  // controller and view reach the dock only while a tool that declares reading
  // them is open, so a tool that shows nothing of a streaming turn sits still.
  const presentedToolSurfaces: ReadonlyArray<RightUtilityDockSurfaceId> = [
    ...(dockDrawn
      ? [
          ...new Set(
            dockShownTabs
              .map((tab) => tab.surface)
              // Held back, only Environment's card is on screen.
              .filter((surface) => !panelHeld || surface === "environment"),
          ),
        ]
      : []),
    ...(bottomPanelDrawn && activeBottomSurface !== undefined ? [activeBottomSurface.id] : []),
  ];
  const toolsPresented = presentedToolSurfaces.length > 0;
  const toolsReadCheckoutThreadController = presentedToolSurfaces.some((surface) =>
    dockToolReads(surface, "checkoutThreadController"),
  );
  const toolsReadCheckoutThreadView = presentedToolSurfaces.some((surface) =>
    dockToolReads(surface, "checkoutThreadView"),
  );
  const codeDiffLayout = checkoutThreadController.bootstrap?.settings.defaultDiffLayout;
  const browserToolThreadId =
    dockThreadId === undefined ||
    !(sidePanelShown || (bottomPanelDrawn && sharedBrowserInBottomPanel))
      ? undefined
      : String(dockThreadId);

  // Read here, where the loaded settings are known to be present: a function
  // body does not keep that narrowing.
  const loadedSettings = controller.settings;
  const storageThread =
    activeMode === THREAD_ROUTE.text
      ? folderlessThreadController.bootstrap?.threads.find(
          (t) => t.id === dockThreadId && !t.toolsOff,
        )
      : documentThread;
  const storageThreadId =
    dockThreadHostId === LOCAL_HOST_ID &&
    storageThread?.lifecycle === "active" &&
    !storageThread.completedAt &&
    !documentThread?.markedDoneAt &&
    !dockFolderThread?.completionConfirmed &&
    (activeMode !== THREAD_ROUTE.checkout ||
      activeCheckoutThreadView?.checkout.kind !== "remote-root") &&
    !serverCodeProjectFor(serverCheckoutProjects.folderProjects, storageThread.projectId) &&
    !serverCodeProjectFor(serverCheckoutProjects.projects, storageThread.projectId)
      ? storageThread.id
      : undefined;
  // Settings' own boundary lives inside the lazy chunk, so it cannot catch
  // that chunk failing to load; this one keeps the workspace mounted. A new
  // visit to Settings clears a failure.
  const settingsContainer = (surface: "settings" | "usage", visit = 0) => (
    <DockModuleBoundary
      onClose={surface === "usage" ? () => setUsageOpen(false) : leaveSettings}
      resetKey={String(visit)}
    >
      <Suspense
        fallback={
          surface === "settings" ? <SettingsLoading /> : <SurfaceLoading label="Opening Usage" />
        }
      >
        <SettingsContainer
          {...(cloud.setup === undefined ? {} : { cloudDocumentSetupClient: cloud.setup })}
          accessActivityRevisions={{
            activity: machineChanges.accessActivity,
            notices: machineChanges.changeNotices,
          }}
          onLeaveSettings={leaveSettings}
          onOpenServerProject={(project) => {
            closeSettings();
            void openDraftInKnownProject(
              project.id,
              project.mode ?? THREAD_ROUTE.checkout,
              project.name,
            );
          }}
          onOpenWorkflowHistory={() => {
            closeSettings();
            openWorkflowRun("history");
          }}
          {...(openRelayedServerProjectPreview === undefined
            ? {}
            : { onOpenRelayedServerProjectPreview: openRelayedServerProjectPreview })}
          projectTerminalClient={projectTerminalClient}
          projectActionStoragePrefix={`octant.action-run:${props.launch.serverUrl}:${props.launch.windowId}:server-settings`}
          actions={actions}
          allProjects={projectController.allProjects}
          backgroundImageLibrary={backgroundImageLibrary}
          {...(browserAutomationClient === undefined ? {} : { browserAutomationClient })}
          folderlessThreadController={folderlessThreadController}
          clients={launchedClients}
          checkoutThreadController={checkoutThreadController}
          controller={controller}
          discoveryController={discoveryController}
          githubClient={githubClient}
          githubIssuesReadAvailable={githubIssuesReadAvailable}
          linearIssuesRead={linearIssuesRead}
          {...(props.hostBridge === undefined ? {} : { hostBridge: props.hostBridge })}
          {...(hostFederationLifecycle === undefined ? {} : { hostFederationLifecycle })}
          {...(hostFederationTransports === undefined ? {} : { hostFederationTransports })}
          isNarrow={isNarrow}
          linearClient={linearClient}
          nativeBoundsAvailable={nativeHost !== undefined}
          navigation={navigationModel}
          {...(pendingUsageFilter === undefined ? {} : { pendingUsageFilter })}
          projectNamesById={projectNamesById}
          providerController={providerController}
          settings={loadedSettings}
          settingsVisit={visit}
          surface={surface}
          glassOffNote={glassOffNote(glassRefusal, props.hostBridge !== undefined)}
          glassUnavailable={props.hostBridge === undefined || glassRefusal !== null}
          sidebarVibrancySupported={sidebarVibrancySupported}
          themeController={themeController}
          folderThreadNavigation={folderThreadNavigation}
          folderSettings={folderSettings}
        />
      </Suspense>
    </DockModuleBoundary>
  );

  const shell = (
    <ZenContainer
      actions={actions}
      allProjects={projectController.allProjects}
      appBackground={resolvedAppBackground}
      appBackgroundFetcher={sidebarBackgroundFetcher}
      clients={launchedClients}
      checkoutThreads={checkoutThreadController.bootstrap?.threads}
      createCodeOperationId={createCodeOperationId}
      {...(props.hostBridge === undefined ? {} : { hostBridge: props.hostBridge })}
      navigatorAssistant={navigatorAssistant}
      {...(navigatorConversation === undefined ? {} : { navigatorConversation })}
      navigatorLead={navigatorActiveWork(() => zen.exitZen(), {
        onPin: (catalogRef) => void zen.pinThread(catalogRef),
        pinnedThreadIds: zenPinnedThreadIds(zen.space),
      })}
      onChooseNavigatorModel={chooseNavigatorModel}
      onOpenThread={openCommandThread}
      serverUrl={props.launch.serverUrl}
      theme={themeController.draft}
      waitingThreadAsks={navigationModel.needsPersonByThreadId}
      windowCapability={props.projectWindowCapability}
      workspace={controller.workspace}
      {...(sidebarPendingRequests === undefined ? {} : { windowRequests: sidebarPendingRequests })}
      zen={zen}
      zenLiveThreadClients={zenLiveThreadClients}
      {...(zenWorkProviderTerminal === undefined
        ? {}
        : { workProviderTerminal: zenWorkProviderTerminal })}
    >
      {hostFederationLifecycle === undefined ||
      !computerSnapshots.some(
        (entry) => String(entry.hostId) !== String(LOCAL_HOST_ID) && entry.state !== "ready",
      ) ? null : (
        <Suspense fallback={null}>
          <FederatedHostsLifecycleStrip lifecycle={hostFederationLifecycle} />
        </Suspense>
      )}
      <AddRepositoryToComputerContext.Provider value={openBootstrap}>
        <CoordinatorProgressPrivacyContext.Provider value={coordinatorProgressPrivacy}>
          <ShellFrame
            onReady={props.hostBridge?.worktreeFrontendReady}
            standaloneSurface={usageOpen ? settingsContainer("usage") : undefined}
            {...(shellBackdrop === undefined ? {} : { backdrop: shellBackdrop })}
            {...(welcomeBackdrop === undefined ? {} : { welcomeGround: welcomeBackdrop })}
            {...(scenery === undefined ? {} : { scenery })}
            somethingWaits={inboxCount > 0}
            {...(readerOpen
              ? {
                  stage:
                    navigatorWorkspaceOpen && !controller.settingsOpen ? "conversation" : "page",
                }
              : {})}
            {...(props.availableFonts === undefined
              ? {}
              : { availableFonts: props.availableFonts })}
            {...(themeController.draft?.typography === undefined && props.typography === undefined
              ? {}
              : { typography: themeController.draft?.typography ?? props.typography })}
            {...(themeController.draft === undefined ? {} : { theme: themeController.draft })}
            chrome={<WindowChromeContainer activeSurface={activeSurface} material={material} />}
            windowControls={
              <WindowControlsContainer
                actions={actions}
                needsYou={presentedSidebarCollapsed && !sidebarRail && inboxCount > 0}
                presentedSidebarCollapsed={presentedSidebarCollapsed}
                setSidebarCollapsed={setSidebarCollapsedPersistent}
                sidePanelOpen={dockColumnOpen}
                windowHistory={windowHistory}
                zenRecoveryNeeded={zen.recoveryNeeded}
              />
            }
            contextSidebarWidth={dockPresentationWidth}
            bottomPanelHeight={bottomPanelHeight}
            bottomPanelOpen={bottomPanelPresentedOpen}
            sidebarDrawerOpen={sidebarIsDrawer && sidebarDrawerOpen}
            material={material}
            onCommitSidebarWidth={(width) => {
              setPreviewSidebarWidth(width);
              void controller.updateSettings({ sidebarWidth: width });
            }}
            onPreviewSidebarWidth={setPreviewSidebarWidth}
            // The phone drawer opens and shuts on its own terms, so it offers no
            // edge to drag. A drag leaves focus where it was.
            {...(sidebarIsDrawer
              ? {}
              : {
                  onSidebarCollapsedChange: (collapsed: boolean) =>
                    setSidebarCollapsedPersistent(collapsed, { keepFocus: true }),
                })}
            settingsBeside={controller.settingsOpen}
            sidebarCollapsed={presentedSidebarCollapsed}
            sidebarRail={sidebarRail}
            sidebarRailBeside={sidebarRailBeside}
            sidebarVibrancyMode={presentedShellSettings?.sidebarBackground.vibrancyMode ?? "off"}
            workspaceMaterial={presentedShellSettings?.workspaceMaterial ?? "opaque"}
            showThreadProviderIcons={controller.settings.showThreadProviderIcons}
            transcriptTextSize={controller.settings.transcriptTextSize}
            transcriptWidth={controller.settings.transcriptWidth}
            sidebar={
              <FollowUpLineageProvider client={launchedClients.followUpSuggestionClient}>
                <SidebarPendingRequestsProvider
                  shownThreadIds={shownSidebarThreadIds}
                  source={sidebarPendingRequests}
                >
                  <SidebarContainer
                    {...(archiveReaders === undefined ? {} : { archiveReaders })}
                    drafts={sidebarDrafts}
                    zenEnabled={zen.enabled}
                    threadSearchFocusRequest={threadSearchFocusRequest}
                    actions={actions}
                    {...(activeFolderlessThreadId === undefined
                      ? {}
                      : { activeFolderlessThreadId })}
                    {...(activeCheckoutThreadId === undefined ? {} : { activeCheckoutThreadId })}
                    activeMode={activeMode}
                    coordinatorFilter={coordinatorFilter}
                    coordinatorVisibility={coordinatorVisibility}
                    showWorkersInSidebar={
                      checkoutThreadController.bootstrap?.settings.coordinatorWorkerListing
                        ?.sidebar === true
                    }
                    {...(checkoutThreadController.bootstrap?.settings
                      .coordinatorWorkerListingByProject === undefined
                      ? {}
                      : {
                          workerListingByProject:
                            checkoutThreadController.bootstrap.settings
                              .coordinatorWorkerListingByProject,
                        })}
                    {...(activeProjectId === undefined ? {} : { activeProjectId })}
                    {...(activeSidebarDestination === undefined
                      ? {}
                      : { activeSidebarDestination })}
                    homeActive={homeActive}
                    pageOpen={readerOpen}
                    accountPageOpen={accountPageOpen}
                    {...(activeFolderThreadId === undefined ? {} : { activeFolderThreadId })}
                    allProjects={projectController.allProjects}
                    availabilityByProject={projectController.availabilityByProject}
                    {...(folderlessThreadController.errorMessage === undefined
                      ? {}
                      : { folderlessThreadErrorMessage: folderlessThreadController.errorMessage })}
                    {...(memoryProjectThreadListRequest === undefined
                      ? {}
                      : { memoryProjectThreadListRequest })}
                    folderlessThreadReadCursorStore={folderlessThreadReadCursorStore}
                    folderlessThreadStatus={folderlessThreadController.status}
                    checkoutThreadReadCursorStore={checkoutThreadReadCursorStore}
                    codeStatus={checkoutThreadController.status}
                    contextHealthByProject={contextHealthByProject}
                    environmentSelection={environmentSelection}
                    {...(hostFederationTransports === undefined
                      ? {}
                      : {
                          pairedComputerThreads,
                          onOpenPairedComputerThread: openPairedComputerThreadLatest,
                        })}
                    federatedHostStates={federatedHostStates}
                    githubIssuesReadAvailable={githubIssuesReadAvailable}
                    {...(props.hostBridge === undefined ? {} : { hostBridge: props.hostBridge })}
                    hosts={hosts}
                    imageLibraryAvailable={imageGenerationClient !== undefined}
                    inboxCount={inboxCount}
                    todosCount={todosCount}
                    linearIssuesRead={linearIssuesRead}
                    navigation={navigationModel}
                    navigatorAvailable={navigatorAvailable}
                    navigatorRail={navigatorRail}
                    {...(openSidebarThreadIds === undefined ? {} : { openSidebarThreadIds })}
                    {...(projectController.errorMessage === undefined
                      ? {}
                      : { projectErrorMessage: projectController.errorMessage })}
                    projectStatus={projectController.status}
                    railPins={railPins}
                    resolvedSidebarBackground={resolvedSidebarBackground}
                    setEnvironmentSelection={setEnvironmentSelection}
                    setSidebarFilterQuery={setSidebarFilterQuery}
                    settings={presentedShellSettings ?? controller.settings}
                    shellBackdropCoversSidebar={shellBackdropCoversSidebar}
                    sidebarBackgroundFetcher={sidebarBackgroundFetcher}
                    sidebarFilterQuery={sidebarFilterQuery}
                    {...(sidebarListRequest === undefined ? {} : { sidebarListRequest })}
                    settingsBeside={sidebarIsDrawer ? undefined : controller.settingsOpen}
                    sidebarRail={sidebarRail}
                    sidebarRailBeside={sidebarRailBeside}
                    whatsNew={whatsNew}
                    codeErrorMessage={checkoutThreadController.errorMessage}
                    workErrorMessage={folderThreadNavigation.errorMessage}
                    threadExportClient={threadExportClient}
                    threadHandOffClient={threadHandOffClient}
                    personMemoryClient={launchedClients.personMemoryClient}
                    ownGroups={ownGroups}
                    workStatus={folderThreadNavigation.status}
                  />
                </SidebarPendingRequestsProvider>
              </FollowUpLineageProvider>
            }
            sidebarResizable={!isNarrow}
            sidebarWidth={sidebarWidth}
            splitPrimaryMinimum={dockSplitPrimaryMinimum}
            wideContextOpen={!isNarrow && dockColumnOpen}
            sidePanelMaximized={sidePanelMaximized}
            dockTileColumns={dockColumnOpen ? dockToolColumns : 1}
            {...(dockColumnOpen && dockTwoColumnWidth !== undefined
              ? { contextSidebarTwoColumnWidth: dockTwoColumnWidth }
              : {})}
            workspace={
              <ThreadNativeSetupProvider services={threadNativeSetupServices}>
                <ThreadNotesProvider services={launchedClients.threadNotesClient}>
                  <HostConnectionNotice
                    lost={hostConnection.lost}
                    onRetry={hostConnection.retry}
                    onViewUpdate={updateReadyNotice ? viewUpdate : undefined}
                    recoveries={hostConnection.recoveries}
                  />
                  <div
                    className="primary-workspace-layer"
                    hidden={controller.settingsOpen}
                    inert={controller.settingsOpen || sidePanelMaximized || undefined}
                  >
                    <BehindSettings covered={controller.settingsOpen}>
                      {navigatorAvailable ? (
                        <NavigatorSidePanel
                          controller={navigatorAssistant}
                          {...(navigatorConversation === undefined
                            ? {}
                            : { conversation: navigatorConversation })}
                          onActivity={navigatorActivity.note}
                          onChooseModel={chooseNavigatorModel}
                          onClose={closeNavigator}
                          onOpenSettings={openNavigatorSettings}
                          open={navigatorWorkspaceOpen}
                          presentation="workspace"
                        >
                          {navigatorActiveWork(() => setNavigatorOpen(false))}
                        </NavigatorSidePanel>
                      ) : null}
                      {githubPluginEffective && (githubIssuesOpen || keepIssues) ? (
                        <div
                          className={
                            githubIssuesOpen && !navigatorWorkspaceOpen
                              ? "code-board-layer"
                              : undefined
                          }
                          hidden={!githubIssuesOpen || navigatorWorkspaceOpen}
                        >
                          <DockModuleBoundary resetKey={pageKey}>
                            <Suspense
                              fallback={
                                githubIssuesOpen ? (
                                  <SurfaceLoading label="Opening GitHub issues" />
                                ) : null
                              }
                            >
                              <GitHubIssueBrowser
                                key={issueScope}
                                client={githubClient}
                                open={githubIssuesOpen && !navigatorWorkspaceOpen}
                                {...(issueRemote === undefined
                                  ? {}
                                  : {
                                      projectRepository: {
                                        owner: issueRemote.owner,
                                        name: issueRemote.repository,
                                      },
                                    })}
                                onStartThread={(issue) => {
                                  void afterDraftKept(
                                    actions.resetNewTaskDraft(THREAD_ROUTE.checkout),
                                    () => {
                                      actions.closeWorkspaceReaders();
                                      actions.setGithubIssuesOpen(false);
                                      actions.setDraftError(undefined, THREAD_ROUTE.checkout);
                                      actions.setDraftPendingMessage(
                                        undefined,
                                        THREAD_ROUTE.checkout,
                                      );
                                      actions.aimDraftAtThisComputer();
                                      actions.setPendingIssue(issue);
                                      actions.setDraftProjectSelection(
                                        ({ code: _previous, ...rest }) => rest,
                                      );
                                      void actions.openDraftThread(THREAD_ROUTE.checkout);
                                    },
                                  );
                                }}
                              />
                            </Suspense>
                          </DockModuleBoundary>
                        </div>
                      ) : null}
                      {pageOpen && !githubIssuesOpen && !navigatorWorkspaceOpen ? (
                        <DockModuleBoundary resetKey={pageKey}>
                          <Suspense
                            fallback={
                              homeOpen ? (
                                <SurfaceLoading variant="home" {...homeOutline(homeSources)} />
                              ) : (
                                <SurfaceLoading label="Opening page" />
                              )
                            }
                          >
                            <ReaderPagesContainer
                              actions={actions}
                              activeWorkInbox={activeWorkInbox}
                              {...(activeProjectId === undefined ? {} : { activeProjectId })}
                              agentsCenterVisible={agentsCenterVisible}
                              allProjects={projectController.allProjects}
                              archiveOpen={archiveOpen}
                              artifactLibraryOpen={artifactLibraryOpen}
                              {...(artifactLibraryOpen ? { canvasRevisionsById } : {})}
                              automationCenterVisible={automationCenterOpen}
                              {...(automationCenterFocusId === undefined
                                ? {}
                                : { automationCenterFocusId })}
                              {...(workflowRunFocus === undefined ? {} : { workflowRunFocus })}
                              hostPlatform={hostPlatform}
                              windowPendingRequestRead={subagentWaitRead}
                              {...(automationCatalogSource === undefined
                                ? {}
                                : { automationCatalogSource })}
                              availabilityByProject={projectController.availabilityByProject}
                              {...(railAvailable ? { railPins } : {})}
                              boundCheckoutProjectId={controller.boundCheckoutProjectId}
                              clients={launchedClients}
                              threadBoardOpen={threadBoardOpen}
                              threadBoardAvailable={threadBoardAvailable}
                              boardProjects={boardProjects}
                              checkoutThreadNavigationRows={checkoutThreadController.navigation}
                              boardCheckouts={
                                threadBoardOpen
                                  ? checkoutThreadController.bootstrap?.checkouts
                                  : undefined
                              }
                              {...(checkoutThreadController.bootstrap?.settings === undefined
                                ? {}
                                : {
                                    codeWorkerListingSettings:
                                      checkoutThreadController.bootstrap.settings,
                                  })}
                              codePullRequestsOpen={codePullRequestsOpen}
                              checkoutProviderGroups={checkoutProviderGroups}
                              checkoutThreads={checkoutThreadController.bootstrap?.threads}
                              folderlessThreadRows={folderlessThreadController.navigation}
                              environmentNames={environmentNames}
                              githubClient={githubClient}
                              githubIssuesReadAvailable={githubIssuesReadAvailable}
                              githubPluginEffective={githubPluginEffective}
                              homeOpen={homeOpen}
                              homeSources={homeSources}
                              loadOpenLinearIssues={loadOpenLinearIssues}
                              linearPluginEffective={linearPluginEffective}
                              {...(githubPullRequestCapability?.login === undefined
                                ? {}
                                : { githubViewerLogin: githubPullRequestCapability.login })}
                              {...(props.hostBridge === undefined
                                ? {}
                                : { hostBridge: props.hostBridge })}
                              imageLibraryOpen={imageLibraryOpen}
                              imageProfiles={imageGenerationProfiles ?? NO_IMAGE_PROFILES}
                              inboxAttentionItems={inboxAttentionItems}
                              {...(inboxOpen && decisionAccess !== undefined
                                ? { decisionAccess }
                                : {})}
                              inboxOpen={inboxOpen}
                              {...(todosOpen ? { todosPage } : {})}
                              isNarrow={isNarrow}
                              computerSnapshots={computerSnapshots}
                              {...(hostFederationTransports === undefined
                                ? {}
                                : { hostFederationTransports })}
                              onOpenPairedComputerThread={openPairedComputerThreadLatest}
                              pairedRefreshTicks={pairedRefreshTicks}
                              environmentSelection={environmentSelection}
                              linearClient={linearClient}
                              linearAccounts={linearAccounts}
                              linearIssuesOpen={linearIssuesOpen}
                              linearIssuesRead={linearIssuesRead}
                              loadAssignedGithubWork={inboxAssignedWork.loadGithub}
                              loadAssignedLinearIssues={inboxAssignedWork.loadLinear}
                              navigationRevision={pendingRequestFeedRevision}
                              needsYouAskClients={needsYouAskClients}
                              projectNames={workingNowProjectNames}
                              projects={projectController.projects}
                              projectsListOpen={projectsListOpen}
                              githubCloneAvailable={projectCreateGithub !== undefined}
                              {...(railPlaceholder === undefined ? {} : { railPlaceholder })}
                              reviewEntries={reviewEntries}
                              reviewOpen={reviewOpen}
                              reviewSource={reviewSource}
                              {...(selectedProjectPullRequestKey === undefined
                                ? {}
                                : { selectedProjectPullRequestKey })}
                              serverUrl={props.launch.serverUrl}
                              settings={controller.settings}
                              windowCapability={props.projectWindowCapability}
                              folderThreadNavigationRows={folderThreadNavigation.navigation}
                              folderProviderGroups={folderProviderGroups}
                              folderThreads={folderThreadNavigation.bootstrap?.threads}
                              workspace={controller.workspace}
                            />
                          </Suspense>
                        </DockModuleBoundary>
                      ) : null}
                      <WorktreeLaunchContext.Provider value={worktreeLaunchContext}>
                        <ThreadPaneContainer
                          actions={actions}
                          onOpenWorktrees={setPreparationTarget}
                          activeCheckoutThreadUsageFallback={activeCheckoutThreadUsageFallback}
                          activeMode={activeMode}
                          {...(activeThreadProviderInstanceId === undefined
                            ? {}
                            : {
                                activeThreadProviderInstanceId: String(
                                  activeThreadProviderInstanceId,
                                ),
                              })}
                          {...(activeThreadUsageReporting === undefined
                            ? {}
                            : { activeThreadUsageReporting })}
                          agentProfiles={agentProfiles}
                          {...(browserToolThreadId === undefined ? {} : { browserToolThreadId })}
                          threadBrowserPages={threadBrowserPages}
                          canvasRevisionsById={canvasRevisionsById}
                          folderlessThreadController={folderlessThreadController}
                          folderlessProviderGroups={folderlessProviderGroups}
                          folderlessThreadReadCursorStore={folderlessThreadReadCursorStore}
                          clients={launchedClients}
                          {...(folderSettings.settings?.defaultStrict === true
                            ? { folderDefaultStrict: true }
                            : {})}
                          checkoutThreadController={checkoutThreadController}
                          codeProviderChoices={codeProviderChoices}
                          checkoutProviderGroups={checkoutProviderGroups}
                          checkoutThreadControllers={checkoutThreadControllers}
                          composerCompaction={composerCompaction}
                          contextController={contextController}
                          contextSubject={contextSubject}
                          canOpenCrossContextInNewWindow={controller.canOpenCrossContextInNewWindow}
                          contentTabs={controller.contentTabs}
                          crossContextOffer={controller.crossContextOffer}
                          createHostId={createHostId}
                          createHostViewScope={createHostViewScope}
                          {...(renderPairedComputerCodeStart === undefined
                            ? {}
                            : { renderPairedComputerCodeStart })}
                          dockOpen={dockOpen}
                          {...(dockSurface === undefined
                            ? {}
                            : {
                                // Environment is open in the dock while any tile shows it.
                                dockSurface: dockShownTabs.some(
                                  (tab) => tab.surface === "environment",
                                )
                                  ? "environment"
                                  : dockSurface,
                              })}
                          draftCreating={draftCreating}
                          {...(draftError === undefined ? {} : { draftError })}
                          {...(draftPendingMessage === undefined ? {} : { draftPendingMessage })}
                          bindDraftProject={bindDraftProject}
                          {...(enabledProjectTypes.has(THREAD_ROUTE.checkout) &&
                          enabledProjectTypes.has(THREAD_ROUTE.folder)
                            ? { moveDraftToProject: actions.moveDraftToProject }
                            : {})}
                          draftProjectSelection={draftProjectSelection}
                          draftProviderGroups={draftProviderGroups}
                          draftResetRevisions={draftResetRevisions}
                          {...(pendingSavedDraftProp === undefined
                            ? {}
                            : { pendingSavedDraft: pendingSavedDraftProp })}
                          {...(effectiveDraftModelId === undefined
                            ? {}
                            : { effectiveDraftModelId })}
                          {...(effectiveDraftProviderInstanceId === undefined
                            ? {}
                            : { effectiveDraftProviderInstanceId })}
                          environmentNames={environmentNames}
                          githubClient={githubClient}
                          hidden={readerOpen}
                          threadsCovered={threadsCovered}
                          settingsOpen={controller.settingsOpen}
                          {...(props.hostBridge === undefined
                            ? {}
                            : { hostBridge: props.hostBridge })}
                          hosts={hosts}
                          {...(imageGenerationProfiles === undefined
                            ? {}
                            : { imageGenerationProfiles })}
                          isNarrow={isNarrow}
                          {...(lastSelectedHealthyHostId === undefined
                            ? {}
                            : { lastSelectedHealthyHostId })}
                          linearClient={linearClient}
                          checkoutThreadNavigationRevision={
                            machineChanges.navigation[THREAD_ROUTE.checkout]
                          }
                          folderThreadNavigationRevision={
                            machineChanges.navigation[THREAD_ROUTE.folder]
                          }
                          activeModeNavigationRevision={machineChanges.navigation[activeMode]}
                          pendingRequestSettingsKey={pendingRequestSettingsKey}
                          pendingRequestWorkspaceKey={pendingRequestWorkspaceKey}
                          navigation={navigationModel}
                          {...(pendingDraftBranch === undefined ? {} : { pendingDraftBranch })}
                          {...(draftStartFrom === undefined ? {} : { draftStartFrom })}
                          {...(pendingDraftCoordinator === undefined
                            ? {}
                            : { pendingDraftCoordinator })}
                          pendingDraftCoordinatorChoices={pendingDraftCoordinatorChoices}
                          {...(pendingDraftPrompt === undefined ? {} : { pendingDraftPrompt })}
                          {...(draftTodoSourceProp === undefined
                            ? {}
                            : { draftTodoSource: draftTodoSourceProp })}
                          {...(pendingIssue === undefined ? {} : { pendingIssue })}
                          {...(pendingCreateFrom === undefined ? {} : { pendingCreateFrom })}
                          presentedLayout={controller.presentedLayout}
                          activeProject={projectController.activeProject}
                          allProjects={projectController.allProjects}
                          availabilityByProject={projectController.availabilityByProject}
                          memoryRevision={projectController.memoryRevision}
                          projectClient={projectController.client}
                          tabActivation={controller.tabActivation}
                          workspaceVersion={controller.workspaceVersion}
                          providerController={providerController}
                          {...(revealTurn === undefined ? {} : { revealTurn })}
                          onRevealThreadTurn={setRevealTurn}
                          {...(threadSearchClient === undefined ? {} : { threadSearchClient })}
                          serverUrl={props.launch.serverUrl}
                          settings={controller.settings}
                          threadStatsSummary={threadStatsSummary}
                          {...(welcomeBackdrop === undefined ? {} : { welcomeGround: true })}
                          windowCapability={props.projectWindowCapability}
                          folderThreadNavigation={folderThreadNavigation}
                          workPromotionController={workPromotionController}
                          folderProviderGroups={folderProviderGroups}
                          workspace={controller.workspace}
                          workspaceDrag={workspaceDrag}
                          zen={zen}
                        />
                      </WorktreeLaunchContext.Provider>
                    </BehindSettings>
                  </div>
                  {/* Beside the threads' layer and not in it, so the workspace, its
                    drafts and its native tools stay in place, out of reach. */}
                  <SettingsStage open={controller.settingsOpen}>
                    {(visit) => settingsContainer("settings", visit)}
                  </SettingsStage>
                  <BehindSettings covered={controller.settingsOpen}>
                    <TabActivationProvider registry={dockTabActivation}>
                      <DockContainer
                        {...(decisionAccess === undefined ? {} : { decisionAccess })}
                        focusedTool={focusedDockTool}
                        actions={actions}
                        splitPrimaryMinimum={dockSplitPrimaryMinimum}
                        {...(activeBottomSurface === undefined ? {} : { activeBottomSurface })}
                        activeMode={activeMode}
                        {...(activeProjectId === undefined ? {} : { activeProjectId })}
                        {...(appleProjectPath === undefined ? {} : { appleProjectPath })}
                        {...(activeProjectExtraFolders.length === 0
                          ? {}
                          : { projectExtraFolders: activeProjectExtraFolders })}
                        bottomPanelHeight={bottomPanelHeight}
                        bottomPanelOpen={bottomPanelOpen}
                        bottomPanelPresentation={bottomPanelPresentation}
                        bottomPanelDrawn={bottomPanelDrawn}
                        bottomPanelSurfaces={bottomPanelSurfaces}
                        launchableBottomPanelSurfaces={launchableBottomPanelSurfaces}
                        bottomPanelTabs={bottomPanelTabs}
                        canvasRevisionsByThread={canvasRevisionsByThread}
                        folderlessProviderGroups={folderlessProviderGroups}
                        folderlessThreadReadCursorStore={folderlessThreadReadCursorStore}
                        clients={launchedClients}
                        checkoutThreadNavigationRevision={
                          machineChanges.navigation[THREAD_ROUTE.checkout]
                        }
                        checkoutProviderGroups={checkoutProviderGroups}
                        folderProviderGroups={folderProviderGroups}
                        {...(toolsReadCheckoutThreadController &&
                        activeCheckoutThreadId !== undefined
                          ? { checkoutThreadControllers, checkoutThreadId: activeCheckoutThreadId }
                          : {})}
                        {...(toolsReadCheckoutThreadView && activeCheckoutThreadView !== undefined
                          ? { checkoutThreadView: activeCheckoutThreadView }
                          : {})}
                        {...(codeDiffLayout === undefined ? {} : { codeDiffLayout })}
                        displayedDockState={displayedDockState}
                        {...(storedDockTabs === undefined ? {} : { storedDockTabs })}
                        dockPresentationWidth={dockPresentationWidth}
                        dockDrawn={dockDrawn}
                        sidePanelShown={sidePanelShown}
                        dockReferences={dockReferences}
                        emptyPanelAsked={emptyPanelAsked}
                        panelHeld={panelHeld}
                        dockToolButtons={dockToolButtons}
                        dockResolution={dockResolution}
                        dockResolveSurface={dockResolveSurface}
                        dockSidecarsByThread={dockSidecarsByThread}
                        dockTabs={dockTabs}
                        {...(dockThread === undefined ? {} : { dockThread })}
                        {...(dockThreadHostId === undefined ? {} : { dockThreadHostId })}
                        dockThreadOnThisComputer={dockThreadHostId === String(LOCAL_HOST_ID)}
                        {...(dockThreadTitle === undefined ? {} : { dockThreadTitle })}
                        {...(dockThreadKey === undefined ? {} : { dockThreadKey })}
                        {...(props.hostBridge === undefined
                          ? {}
                          : { hostBridge: props.hostBridge })}
                        isNarrow={isNarrow}
                        navigation={navigationModel}
                        {...(presentedToolSurfaces.includes("navigator") &&
                        navigatorDock !== undefined
                          ? { navigatorDock }
                          : {})}
                        projectClient={projectController.client}
                        projectTerminalClient={projectTerminalClient}
                        projects={projectController.allProjects}
                        {...(toolsPresented ? { providerController } : {})}
                        {...(requestedAgentReview === undefined ? {} : { requestedAgentReview })}
                        {...(requestedCodeReviewFile === undefined
                          ? {}
                          : {
                              requestedCodeReviewFile,
                              onFullReview: () => setRequestedCodeReviewFile(undefined),
                            })}
                        {...(requestedCitedFile === undefined ? {} : { requestedCitedFile })}
                        {...(requestedAgentView === undefined ? {} : { requestedAgentView })}
                        {...(selectedProjectPullRequestKey === undefined
                          ? {}
                          : { selectedProjectPullRequestKey })}
                        serverUrl={props.launch.serverUrl}
                        windowCapability={props.projectWindowCapability}
                        writtenDocumentsByThread={writtenDocumentsByThread}
                        documentScope={documentScope}
                        {...(cloud.documents === undefined
                          ? {}
                          : { cloudDocuments: cloud.documents })}
                        {...(localDocuments === undefined ? {} : { localDocuments })}
                      />
                    </TabActivationProvider>
                  </BehindSettings>
                </ThreadNotesProvider>
              </ThreadNativeSetupProvider>
            }
          >
            {/* It leaves as every dialog does: the keyboard is handed back at once,
              so the prompt of the draft that opens can take it and keep it. */}
            <OctantDialogPresence>
              {newThreadProjectList === undefined
                ? null
                : (() => {
                    const choices = newThreadProjectChoices(
                      newThreadProjectList.mode,
                      newThreadProjectList.coordinator,
                    );
                    const currentProjectId = choices.find(
                      (item) => item.id === activeProjectId,
                    )?.id;
                    return (
                      <Suspense fallback={null}>
                        <NewThreadProjectList
                          coordinator={newThreadProjectList.coordinator}
                          currentProjectId={currentProjectId}
                          offersNoProject={
                            !newThreadProjectList.coordinator &&
                            (newThreadProjectList.mode !== THREAD_ROUTE.checkout ||
                              (hostPlatform !== "win32" &&
                                checkoutThreadController.bootstrap?.settings
                                  .requireGitRepository !== true))
                          }
                          onAddProject={() => {
                            const mode = newThreadProjectList.mode;
                            setNewThreadProjectList(undefined);
                            setCreatingForCoordinator(newThreadProjectList.coordinator);
                            setProjectCreateMode(mode);
                            setCreateOpen(true);
                          }}
                          onClose={() =>
                            newThreadProjectList.coordinator
                              ? setNewThreadProjectList(undefined)
                              : openNewThreadIn(newThreadProjectList.mode, currentProjectId)
                          }
                          onPick={(projectId) =>
                            openNewThreadIn(newThreadProjectList.mode, projectId, {
                              coordinator: newThreadProjectList.coordinator,
                            })
                          }
                          projects={choices}
                        />
                      </Suspense>
                    );
                  })()}
            </OctantDialogPresence>
            <ShellDialogHost
              createOpen={createOpen}
              {...(projectCreateSource === undefined
                ? {}
                : { createInitialSource: projectCreateSource })}
              {...(projectCreateBulk ? { createInitialGithubMode: "bulk" as const } : {})}
              {...(projectCreateSeveralFolders ? { createInitialSeveralFolders: true } : {})}
              {...(projectCreateInitialRepository === undefined
                ? {}
                : { createInitialGithubRepository: projectCreateInitialRepository })}
              folderBrowseClient={folderBrowseClient}
              {...(projectCreateGithub === undefined ? {} : { github: projectCreateGithub })}
              hostId={createHostId}
              {...(props.hostBridge === undefined ? {} : { hostBridge: props.hostBridge })}
              whatsNew={whatsNew}
              firstRunStatus={controller.settings?.firstRunOnboarding}
              tourBlocked={controller.settingsOpen}
              tourOfferBlocked={inboxCount > 0}
              onLeaveSettingsForTour={() => {
                // The tour shows the workspace, so Zen or Usage under Settings does not come back.
                returnFocus.clearSettingsReturn();
                controller.closeSettings();
              }}
              mode={projectCreateMode ?? controller.workspace.activeMode}
              onCloseCreate={() => {
                setCreateOpen(false);
                setCreatingForCoordinator(false);
                setProjectCreateMode(undefined);
                setProjectCreateSource(undefined);
                setProjectCreateBulk(false);
                setProjectCreateSeveralFolders(false);
                setProjectCreateInitialRepository(undefined);
              }}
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
                return projectController.create(
                  mode,
                  name,
                  receiptId,
                  destinationHostId,
                  initializeGit,
                );
              }}
              onAddCodeFolders={async (folders, initializeGit) => {
                let refusal = "This computer cannot add a folder here.";
                const destinationHostId = refuseUnlessCreatableDestination({
                  action: "create-project",
                  requiredCapability: THREAD_ROUTE.checkout,
                  onlyThisHost: true,
                  onRefuse: (reason) => {
                    refusal = reason;
                    setDraftError(reason, THREAD_ROUTE.checkout);
                  },
                });
                if (destinationHostId === undefined) {
                  return folders.map((folder) => ({
                    status: "failed" as const,
                    displayName: folder.displayName,
                    message: refusal,
                  }));
                }
                return projectController.addCodeFolders(folders, destinationHostId, initializeGit);
              }}
              onCreatedProject={(projectId, mode, name, options) => {
                // Bulk cloning adds multiple checkout Projects without stealing focus
                // or clearing an active draft thread; first-run also stays in place.
                if (options?.bulk === true) return;
                if (controller.settings?.firstRunOnboarding === "pending") return;
                void openDraftInKnownProject(projectId, mode, name, {
                  coordinator: creatingForCoordinator,
                });
              }}
              searchOpen={searchOpen}
              searchQuery={searchQuery}
              searchThreads={threadSearchThreads}
              searchProjects={threadSearchProjects}
              searchListing={threadSearchListing}
              searchArchivedListing={threadSearchArchivedListing}
              searchContentHits={transcriptSearch.hits}
              searchContentListing={threadSearchContentListing}
              searchContentTruncated={transcriptSearch.truncated}
              onSearchQueryChange={setSearchQuery}
              onCloseSearch={closeThreadSearch}
              onNewSearchThread={() => {
                closeThreadSearch();
                startNewThread();
              }}
              onNewSearchProject={() => {
                closeThreadSearch();
                openProjectCreate(activeMode);
              }}
              onOpenSearchSettings={() => {
                closeThreadSearch();
                void openSettings();
              }}
              onOpenSearchHit={(hit) => {
                closeThreadSearch();
                openSearchHit(
                  hit,
                  hit.field === "canvas" && hit.turnId !== undefined ? searchQuery : undefined,
                );
              }}
              zenActive={zen.active}
              {...(activeCheckoutThreadView === undefined ? {} : { activeCheckoutThreadView })}
              onOpenCodeSearchFile={(relativePath) => {
                if (activeCheckoutThreadView === undefined) return;
                void controller.openCodeSurface({
                  kind: "code-file",
                  threadId: activeCheckoutThreadView.thread.id,
                  title: relativePath,
                  relativePath,
                });
              }}
              {...(props.launch.serverUrl === undefined
                ? {}
                : { serverUrl: props.launch.serverUrl })}
              {...(props.projectWindowCapability === undefined
                ? {}
                : { windowCapability: props.projectWindowCapability })}
              firstRun={{
                scenery: firstRunScenery,
                appearance: {
                  theme: themeController,
                  onImport: () =>
                    void openSettings({
                      section: "appearance",
                      setting: "appearance.theme-import-export",
                    }),
                },
                checks: { projectTerminalClient, hostBridge: props.hostBridge },
                dataFolder: props.hostBridge,
                connect: {
                  bridge: props.hostBridge,
                  settings: controller.settings,
                  onSettingsChange: controller.updateSettings,
                },
                capabilities: {
                  helpers: launchedClients.agentRunSettingsClient,
                  memory: launchedClients.personMemoryClient,
                  computerUse: controller.settings?.computerUse,
                  onSettingsChange: controller.updateSettings,
                  ...(props.hostBridge === undefined ? {} : { bridge: props.hostBridge }),
                  onOpenSettings: (target) => void openSettings(target),
                },
                workModelGroups: folderProviderGroups,
                codeModelGroups: checkoutProviderGroups,
                controller: firstRunController,
                onSelectModel: selectFirstRunModel,
                autoSupportedFor: (providerInstanceId) =>
                  autoReviewFor({
                    providerInstanceId,
                    instances: providerController.instances,
                    observedByInstance: providerController.observedByInstance,
                    chosen: checkoutThreadController.bootstrap?.settings.autoReviewer,
                    shieldModel: checkoutThreadController.bootstrap?.settings.shieldModel,
                  })?.status === "reviewer",
                onSetDefaultMode: (mode) => {
                  const settings = checkoutThreadController.bootstrap?.settings;
                  if (settings === undefined) return Promise.resolve(false);
                  return recordFirstRunMode(mode, {
                    saveCode: (access) =>
                      checkoutThreadController.updateSettings({
                        defaultExecutionPolicy: access.executionPolicy,
                        defaultPermissionPersistence: settings.defaultPermissionPersistence,
                        defaultAutoApprove: access.autoApprove,
                      }),
                    saveWork:
                      folderSettings.status === "ready"
                        ? (defaultAccess) => folderSettings.update({ defaultAccess })
                        : undefined,
                  });
                },
                // Only the desktop app can check for its own updates. Where it
                // keeps the preference itself the answer goes straight to it;
                // otherwise the shell setting carries it and the sync above tells
                // the host.
                onSetUpdateChecks:
                  props.hostBridge?.setAutomaticAppUpdateChecks === undefined
                    ? undefined
                    : (allowed) =>
                        props.hostBridge?.appUpdatePreferenceScope === "local"
                          ? (props.hostBridge.setAutomaticAppUpdateChecks?.(allowed).then(
                              () => true,
                              () => false,
                            ) ?? Promise.resolve(false))
                          : controller.updateSettings({ automaticUpdateChecks: allowed }),
                folderThreadsEnabled: controller.settings?.folderThreadsEnabled ?? true,
                workModel:
                  folderSettings.status === "unsupported" ? rawDraftSelection : firstRunWorkModel,
                // Code's saved default, whatever mode the window shows: the
                // draft selection follows the active mode, so in Chat first run
                // read Chat's draft as the Code model.
                codeModel: checkoutThreadController.bootstrap?.settings.defaultModel,
                projects: firstRunProjects,
                // Wait for the host and Project list before offering a private
                // draft. A missing answer says nothing about folder support.
                allowNoProject:
                  hostPlatform !== undefined &&
                  hostPlatform !== "win32" &&
                  projectController.status === "ready" &&
                  checkoutThreadController.bootstrap?.settings.requireGitRepository === false,
                ...(firstRunProviderFolderScan === undefined
                  ? {}
                  : { providerFolderScan: firstRunProviderFolderScan }),
                sessionImport: firstRunSessionImport,
                onCreateProject: (mode) => openProjectCreate(mode),
                onStartThread: ({ mode, projectId, prompt }) => {
                  if (projectId === undefined) {
                    openNewThreadIn(mode, undefined, { prompt });
                    return;
                  }
                  const project = firstRunProjects.find(
                    (candidate) => String(candidate.id) === String(projectId),
                  );
                  void openDraftInKnownProject(
                    projectId,
                    mode,
                    project?.name ?? "",
                    prompt === undefined ? undefined : { prompt },
                  );
                },
                readiness: firstRunReadiness,
                ...(firstRunDiscoveryNotice === undefined
                  ? {}
                  : { discoveryNotice: firstRunDiscoveryNotice }),
                onOpenProviderSettings: () => void openSettings({ section: "providers" }),
                onRescan: discoveryController.scan,
                onSetProviderEnabled: providerController.setEnabled,
                providerClient: providerController.client,
                providerSetup:
                  providerController.client === undefined || providerController.status !== "ready"
                    ? undefined
                    : {
                        ...providerSetupProps(providerController, props.hostBridge),
                        discoverySnapshot: discoveryController.snapshot,
                      },
                scanning: discoveryController.scanning,
              }}
              announcement={controller.announcement}
              announcementSequence={controller.announcementSequence}
              projectAnnouncement={projectController.announcement}
              projectAnnouncementSequence={projectController.announcementSequence}
            />
            <MenuBarNavigator
              window={navigatorWindow}
              controller={navigatorAssistant}
              {...(navigatorConversation ? { conversation: navigatorConversation } : {})}
              asks={navigatorAsks}
              onActivity={navigatorActivity.noteQuickChat}
              onExpand={expandMenuBarNavigator}
              onOpenSettings={(target) => {
                navigatorWindow.close();
                void props.hostBridge?.showMenuBarWindow?.();
                openNavigatorSettings(target);
              }}
            />
          </ShellFrame>
        </CoordinatorProgressPrivacyContext.Provider>
      </AddRepositoryToComputerContext.Provider>
      <FilesClosePrompt />
      <WindowAskHost
        hostBridge={props.hostBridge}
        onNotice={(id, notice) =>
          setHostNotices((current) => addHostNotice(current, { id, notice }))
        }
        onNoticeDismissed={(id) => setHostNotices((current) => removeHostNotice(current, id))}
        onQuestionShown={() => setQuitHintVisible(false)}
      />
      <BusyTerminalCloseHost />
      <ThreadSnoozeHost />
      {hostFederationTransports === undefined ||
      !computerSnapshots.some((entry) => String(entry.hostId) !== String(LOCAL_HOST_ID)) ? null : (
        <LazyPartBoundary what="the repository setup">
          <Suspense fallback={null}>
            <RepositoryBootstrapHost
              allProjects={projectController.allProjects}
              hosts={hosts}
              onCompleted={(selection) => {
                handleSelectCreateHost(selection.hostId);
                setPairedThreadToOpen(undefined);
                setPairedProject((previous) => ({
                  ...selection,
                  sequence: (previous?.sequence ?? 0) + 1,
                }));
                closeWorkspaceReaders();
                void controller.openDraftThread(THREAD_ROUTE.checkout);
              }}
              onReady={setOpenBootstrap}
              sourceBootstrapPort={launchedClients.accessActivityPort}
              transports={hostFederationTransports}
            />
          </Suspense>
        </LazyPartBoundary>
      )}
      <OctantDialogPresence>
        {troubleshooting && desktopWindow ? (
          <Suspense fallback={null}>
            <TroubleshootDialog
              read={async () =>
                (await launchedClients.diagnosticsExportClient.readTriagePreview?.()) ?? {}
              }
              bridge={props.hostBridge}
              groups={toolsOffStart?.groups ?? []}
              onClose={() => setTroubleshooting(false)}
              onSend={(prompt, selection, reviewed) =>
                createToolsOffConversation(prompt, selection, {
                  reviewed,
                  title: "Troubleshoot Octant",
                  onRefuse: () => {},
                  onCreated: closeSettings,
                })
              }
            />
          </Suspense>
        ) : null}
        {preparingShutdown ? (
          <Suspense fallback={null}>
            <PrepareShutdown
              threads={workingNowThreads}
              projectNames={workingNowProjectNames}
              baseUrl={props.launch.serverUrl}
              windowCapability={props.projectWindowCapability}
              hold={moveInProgress}
              onOpen={openCommandThread}
              onClose={() => setPreparingShutdown(false)}
            />
          </Suspense>
        ) : null}
        {archiveProject === undefined ? null : (
          <Suspense fallback={null}>
            <ArchiveProjectDialog
              onClose={() => setArchiveProjectId(undefined)}
              project={archiveProject}
              setArchived={actions.setProjectArchived}
              threads={[
                ...navigationModel.markedFolderlessThreadNavigation,
                ...navigationModel.folderProjectThreads,
                ...navigationModel.checkoutProjectThreads,
              ]}
            />
          </Suspense>
        )}
        {moveRequest === undefined ? null : (
          // The one Move to Project dialog lives above the shell frame so it
          // stays mounted and reachable wherever the asking surface is —
          // including when the sidebar that used to host it is hidden.
          <DockModuleBoundary
            onClose={() => setMoveRequest(undefined)}
            resetKey={`${moveRequest.mode}:${moveRequest.threadId}`}
          >
            <Suspense fallback={null}>
              <MoveThreadToProjectDialog
                busy={
                  moveRequest.busy === true ||
                  (moveRequest.mode === THREAD_ROUTE.checkout &&
                    checkoutThreadController.navigation.some(
                      (thread) =>
                        String(thread.threadId) === moveRequest.threadId &&
                        (thread.executing === true || thread.awaitingInput === true),
                    ))
                }
                currentProjectId={moveRequest.projectId}
                mode={moveRequest.mode}
                onClose={() => setMoveRequest(undefined)}
                {...(() => {
                  const moveProvider = providerController.instances.find(
                    (instance) => String(instance.id) === moveRequest.providerInstanceId,
                  );
                  const moveModel =
                    moveProvider === undefined || moveRequest.modelId === undefined
                      ? undefined
                      : providerController.observedByInstance
                          .get(moveProvider.id)
                          ?.models.find((listed) => String(listed.id) === moveRequest.modelId);
                  return {
                    ...(moveProvider === undefined ? {} : { threadProvider: moveProvider }),
                    ...(moveModel === undefined ? {} : { threadModel: moveModel }),
                    ...(moveRequest.workingFolderId === undefined
                      ? {}
                      : { threadWorkingFolderId: moveRequest.workingFolderId }),
                    ...(moveRequest.checkoutKind === undefined
                      ? {}
                      : { threadCheckoutKind: moveRequest.checkoutKind }),
                    ...(moveRequest.checkoutAvailability === undefined
                      ? {}
                      : { threadCheckoutAvailability: moveRequest.checkoutAvailability }),
                  };
                })()}
                onMove={async (projectId: string, when?: "after-turn" | "stop-now") =>
                  moveRequest.mode === THREAD_ROUTE.checkout
                    ? actions.moveCheckoutThread(
                        decodeThreadId(moveRequest.threadId),
                        decodeProjectId(projectId),
                        { when },
                      )
                    : actions.tryWorkRestCommand(moveRequest.threadId, (expectedVersion) => ({
                        kind: THREAD_COMMAND.folder.move,
                        threadId: decodeThreadId(moveRequest.threadId),
                        expectedVersion,
                        projectId: decodeProjectId(projectId),
                      }))
                }
                onCreateProject={() => {
                  setMoveRequest(undefined);
                  openProjectCreate(moveRequest.mode);
                }}
                projects={projectController.allProjects}
                threadTitle={moveRequest.title}
              />
            </Suspense>
          </DockModuleBoundary>
        )}
        {promoteScratchRequest === undefined
          ? null
          : (() => {
              const targetProject = projectController.allProjects.find(
                (candidate) =>
                  String(candidate.id) === String(promoteScratchRequest.projectId) &&
                  candidate.lifecycle === "active" &&
                  enabledProjectTypes.has(candidate.type) &&
                  isScratchProject(candidate),
              );
              const folderPath =
                targetProject !== undefined && targetProject.type !== THREAD_ROUTE.text
                  ? targetProject.binding.canonicalRoot
                  : undefined;
              return (
                <DockModuleBoundary
                  onClose={() => setPromoteScratchRequest(undefined)}
                  resetKey={`promote:${String(promoteScratchRequest.projectId)}`}
                >
                  <Suspense fallback={null}>
                    <PromoteScratchProjectDialog
                      {...(targetProject !== undefined && targetProject.type !== THREAD_ROUTE.text
                        ? { projectType: targetProject.type }
                        : {})}
                      {...(folderPath === undefined ? {} : { folderPath })}
                      initialName={
                        promoteScratchRequest.threadTitle.trim() ||
                        targetProject?.name ||
                        "Untitled"
                      }
                      onClose={() => setPromoteScratchRequest(undefined)}
                      onPromote={async (name, initializeGit) => {
                        if (targetProject === undefined) {
                          return { status: "refused", message: "Project was not found." };
                        }
                        const outcome = await projectController.promoteScratch(
                          targetProject.id,
                          name,
                          initializeGit,
                        );
                        if (outcome.status === "refused") return outcome;
                        if (outcome.developerToolsWarning !== undefined) {
                          setWindowNotice({
                            title: "Project created, but Developer tools stayed off",
                            detail: outcome.developerToolsWarning,
                            tone: "warning",
                          });
                        }
                        return { status: "promoted" };
                      }}
                    />
                  </Suspense>
                </DockModuleBoundary>
              );
            })()}
      </OctantDialogPresence>
      {(() => {
        const coordinator = checkoutThreadController.bootstrap?.threads.find(
          (thread) => String(thread.id) === String(coordinatorBoundsThreadId),
        );
        // A thread that stopped coordinating, or left the list, has no limits to change.
        if (coordinator === undefined || coordinator.coordinator !== true) return null;
        const project = projectController.allProjects.find(
          (candidate) => String(candidate.id) === String(coordinator.projectId),
        );
        const defaultRepository =
          project?.type !== THREAD_ROUTE.checkout || project.connectedRepository === undefined
            ? undefined
            : `${project.connectedRepository.owner}/${project.connectedRepository.repository}`;
        const plannerThreadIds = new Set(
          (checkoutThreadController.bootstrap?.plannerThreadIds ?? []).map(String),
        );
        const doneWhenThreads = (checkoutThreadController.bootstrap?.threads ?? [])
          .filter(
            (candidate) =>
              String(candidate.projectId) === String(coordinator.projectId) &&
              candidate.lifecycle === "active" &&
              candidate.coordinator !== true &&
              !(
                candidate.coordinatorThreadId === undefined &&
                plannerThreadIds.has(String(candidate.id))
              ) &&
              String(candidate.id) !== String(coordinator.id),
          )
          .map((candidate) => ({ id: candidate.id, title: candidate.title }));
        return (
          <DockModuleBoundary
            onClose={() => setCoordinatorBoundsThreadId(undefined)}
            resetKey={String(coordinator.id)}
          >
            <Suspense fallback={null}>
              <CoordinatorBoundsDialog
                bounds={coordinator.coordinatorBounds}
                doneWhen={{
                  value: coordinator.coordinatorDoneWhen,
                  threads: doneWhenThreads,
                  defaultRepository,
                  onSave: (bounds, nextDoneWhen) => {
                    setCoordinatorBoundsThreadId(undefined);
                    const boundsChanged =
                      coordinator.coordinatorBounds?.wakesPerHour !== bounds.wakesPerHour ||
                      coordinator.coordinatorBounds?.rounds !== bounds.rounds ||
                      coordinator.coordinatorBounds?.startsPerHour !== bounds.startsPerHour;
                    const doneWhenChanged = !coordinatorDoneWhenEqual(
                      coordinator.coordinatorDoneWhen,
                      nextDoneWhen,
                    );
                    void (async () => {
                      if (boundsChanged) {
                        const outcome = await checkoutThreadController.setThreadCoordinatorBounds(
                          coordinator.id,
                          bounds,
                        );
                        if (outcome.status === "refused") {
                          sayAboutThread.current(
                            String(coordinator.id),
                            couldNot("change the coordinator's limits", outcome.message),
                          );
                          return;
                        }
                      }
                      if (doneWhenChanged) {
                        const outcome = await checkoutThreadController.setThreadCoordinatorDoneWhen(
                          coordinator.id,
                          nextDoneWhen,
                        );
                        if (outcome.status === "refused")
                          sayAboutThread.current(
                            String(coordinator.id),
                            couldNot("change when the coordinator is done", outcome.message),
                          );
                      }
                    })();
                  },
                }}
                key={String(coordinator.id)}
                onClose={() => setCoordinatorBoundsThreadId(undefined)}
                onSave={() => setCoordinatorBoundsThreadId(undefined)}
                title={coordinator.title}
              />
            </Suspense>
          </DockModuleBoundary>
        );
      })()}
      {coordinatorPlacesThreadId === undefined ? null : (
        <CoordinatorPlacesHost
          controller={checkoutThreadController}
          key={String(coordinatorPlacesThreadId)}
          onClose={() => setCoordinatorPlacesThreadId(undefined)}
          projects={projectController.allProjects}
          threadId={coordinatorPlacesThreadId}
        />
      )}
      {threadDirectionRequest === undefined ? null : (
        <ThreadDirectionHost
          controller={checkoutThreadController}
          onClose={() => setThreadDirectionRequest(undefined)}
          onCoordinate={threadDirection.coordinate}
          projects={projectController.allProjects}
          request={threadDirectionRequest}
        />
      )}
    </ZenContainer>
  );
  // Every model picker under the shell reads the same answer from Settings.
  const shellWithAgentsModel = (
    <AgentsModelSettingsContext value={agentsModelSettings}>{shell}</AgentsModelSettingsContext>
  );

  const rootNotices = (
    <>
      <div className="toast-stack" ref={setNoticeStack}>
        {linkHost ? (
          <LazyPartBoundary what="the shared link">
            <Suspense fallback={null}>
              <PromptLinkHost
                actions={actions}
                checkoutThreads={checkoutThreadController}
                draftProjects={draftProjectSelection}
                forProject={providerGroupsForProject}
                githubOn={githubPluginEffective}
                groups={{
                  [THREAD_ROUTE.text]: folderlessProviderGroups,
                  [THREAD_ROUTE.folder]: folderProviderGroups,
                  [THREAD_ROUTE.checkout]: checkoutProviderGroups,
                }}
                link={pendingDesktopDeepLink}
                onLinkedModels={setLinkedModels}
                onTaken={() => setPendingDesktopDeepLink(undefined)}
                projects={projectController.allProjects}
                ready={
                  controller.status === "ready" &&
                  projectController.status === "ready" &&
                  providerController.status !== "loading"
                }
                threads={navigationThreads}
              />
            </Suspense>
          </LazyPartBoundary>
        ) : null}
        {worktreePreview ? null : (
          <LazyPartBoundary what="the notices about this computer">
            <Suspense fallback={null}>
              <LazyHostNoticeToasts
                bridge={props.hostBridge}
                changeRevision={machineChanges.changeNotices}
                onContinueFromPhone={
                  props.hostBridge?.subscribeCodeDeepLinks === undefined
                    ? undefined
                    : continueFromPhone
                }
                host={launchedClients.hostControlClient}
                onOpenConnect={() =>
                  void openSettings({
                    section: "octant-connect",
                    setting: "connect-accept",
                  })
                }
                onOpenConnectRoom={() =>
                  void openSettings({
                    section: "remote-access",
                    setting: "sync-connect-space",
                  })
                }
                onOpenHost={() => void openSettings({ section: "host" })}
                onOpenThread={openCommandThread}
                onReview={() =>
                  void openSettings({
                    section: "remote-access",
                    setting: "access-activity",
                  })
                }
                port={launchedClients.accessActivityPort}
                restartThreads={navigationThreads}
              />
            </Suspense>
          </LazyPartBoundary>
        )}
        <AttentionNotices
          notices={attentionNotifications.notices}
          onDismiss={attentionNotifications.dismissNotice}
          onOpenThread={(item) =>
            openCommandThread({
              threadId: item.threadId,
              title: item.title,
              mode: item.source,
              ...(item.projectId === undefined ? {} : { projectId: item.projectId }),
            })
          }
        />
        {updateReadyNotice && !hostConnection.lost ? (
          <OctantToast
            action={{
              label: "View update",
              onSelect: viewUpdate,
            }}
            detail="Use Relaunch to update in Settings to install it."
            onDismiss={dismissUpdateReadyNotice}
            title="Update downloaded"
            tone="success"
          />
        ) : null}
        <LazyPartBoundary what="the Undo notice">
          <Suspense fallback={null}>
            <LazyThreadRestUndoHost hostKey={props.launch.serverUrl} />
          </Suspense>
        </LazyPartBoundary>
        <HostNotices
          notices={hostNotices}
          onDismiss={(id) => setHostNotices((current) => removeHostNotice(current, id))}
        />
        <LazyPartBoundary what="the interrupted first messages">
          <Suspense fallback={null}>
            <FirstSendNotices
              clients={{
                host: readFirstSendHost,
                [THREAD_ROUTE.text]: folderlessThreadClient,
                [THREAD_ROUTE.folder]: folderThreadClient,
                turns: folderTurnClient,
                [THREAD_ROUTE.checkout]: checkoutThreadClient,
              }}
              offline={hostConnection.lost}
              open={async ({ threadId, mode, projectId }, title) => {
                closeWorkspaceReaders();
                const project = projectId === null ? undefined : decodeProjectId(projectId);
                return controller.openThread(mode, {
                  id: decodeThreadId(threadId),
                  title,
                  projectId: project,
                });
              }}
            />
          </Suspense>
        </LazyPartBoundary>
        {windowNotice === undefined ? null : (
          <OctantToast
            {...(windowNotice.action === undefined ? {} : { action: windowNotice.action })}
            detail={windowNotice.detail}
            // A notice that confirms something done leaves on its own, after the
            // app's passing-notice time; a newer one starts its own timer.
            key={`${windowNotice.title}\n${windowNotice.detail}`}
            {...(windowNotice.tone === "success" ? { leavesAfterMs: 10_000 } : {})}
            onDismiss={() => setWindowNotice(undefined)}
            title={windowNotice.title}
            {...(windowNotice.tone === undefined ? {} : { tone: windowNotice.tone })}
          />
        )}
        <ReadAloudBarSlot />
        <VoiceCallPanelSlot />
        <ComputerUseActivitySurface
          changeRevision={machineChanges.computerUse}
          client={computerUseClient}
          excludedSessions={visibleComputerUseSessions}
        />
      </div>
      {quitHintVisible ? <QuitHint /> : null}
    </>
  );

  const windowContents = (
    <WindowNoticeContext.Provider value={setWindowNotice}>
      <WindowNoticeStackContext value={noticeStack}>
        <ThreadNoticeProvider value={threadNotices.slot}>
          <WindowConnectionContext value={hostConnection.reports}>
            <PromptLinkScopeContext value={promptLinkScope}>
              <AgentThreadAttributionProvider client={launchedClients.agentGrantClient}>
                <SubagentProvidersProvider
                  instances={providerController.instances}
                  observedByInstance={providerController.observedByInstance}
                  showMarks={controller.settings.showThreadProviderIcons}
                >
                  <GuardrailDefaultsContext.Provider value={guardrailDefaults}>
                    <FirstPartyPluginsEffectiveContext.Provider value={firstPartyPluginsEffective}>
                      <HomePinningContext.Provider value={homePinning}>
                        <CanvasGeneratorContext value={canvasGenerator}>
                          <ComposerArtifactHostContext value={composerArtifactHost}>
                            <ImageJobChangeRevisionContext.Provider
                              value={machineChanges.imageJobs}
                            >
                              <CanvasChoiceAnswersChangeRevisionContext.Provider
                                value={machineChanges.canvasChoiceAnswers}
                              >
                                <ThreadActivityRevisionsProvider value={threadActivityRevisions}>
                                  <SpeechCapabilityProvider
                                    client={speechClient}
                                    instances={
                                      providerController.snapshot?.instances ??
                                      NO_PROVIDER_INSTANCES
                                    }
                                    onInspectThread={(mode, threadId, label) => {
                                      const normalizedMode =
                                        mode === THREAD_ROUTE.folder || mode === "work"
                                          ? THREAD_ROUTE.folder
                                          : mode === THREAD_ROUTE.text ||
                                              mode === "chat" ||
                                              mode === "folderless"
                                            ? THREAD_ROUTE.text
                                            : THREAD_ROUTE.checkout;
                                      const match = navigationThreads.find(
                                        (entry) =>
                                          entry.threadId === threadId &&
                                          entry.mode === normalizedMode,
                                      );
                                      openCommandThread({
                                        threadId,
                                        title: match?.title ?? label ?? "Thread",
                                        mode: normalizedMode,
                                        ...(match?.projectId === undefined
                                          ? {}
                                          : { projectId: match.projectId }),
                                      });
                                    }}
                                    onOpenSettings={openNavigatorSettings}
                                    settings={controller.settings?.voice ?? NO_VOICE_SETTINGS}
                                  >
                                    <PersonalListProvider
                                      client={todoListSource.noteClient}
                                      place={savedNotesPlace}
                                      revision={todoListRevision}
                                      settings={todoListHostSettings}
                                    >
                                      <OctantCommandProvider
                                        threads={paletteThreads}
                                        commands={
                                          zen.active
                                            ? commandsInZen(octantCommands, zen.exitZen)
                                            : octantCommands
                                        }
                                      >
                                        <OctantDialogPresence>
                                          {remoteTodo === undefined ? null : (
                                            <OctantDialog
                                              label={
                                                remoteTodo.destination?.project.name ??
                                                "Thread on paired computer"
                                              }
                                              open
                                              onClose={() => setRemoteTodo(undefined)}
                                            >
                                              {remoteTodoSlot?.bridge === undefined ? (
                                                <p>Pair with this computer to open its thread.</p>
                                              ) : (
                                                <DockModuleBoundary
                                                  onClose={() => setRemoteTodo(undefined)}
                                                >
                                                  <Suspense
                                                    fallback={
                                                      <SurfaceLoading
                                                        label={
                                                          remoteTodo.note === undefined
                                                            ? "Opening to-do"
                                                            : "Opening thread"
                                                        }
                                                      />
                                                    }
                                                  >
                                                    <RemoteTodoDraft
                                                      key={`${remoteTodo.hostId}:${remoteTodo.todo?.id ?? remoteTodo.note?.id ?? remoteTodo.thread?.threadId}`}
                                                      bridge={remoteTodoSlot.bridge}
                                                      hostId={remoteTodo.hostId}
                                                      ownerWindowId={props.launch.windowId}
                                                      hostName={remoteTodoSlot.displayName}
                                                      connected={
                                                        remoteTodoSlot.state.kind === "ready"
                                                      }
                                                      {...(remoteTodo.destination === undefined
                                                        ? {}
                                                        : {
                                                            project: remoteTodo.destination.project,
                                                          })}
                                                      {...(remoteTodo.todo === undefined
                                                        ? {}
                                                        : { todo: remoteTodo.todo })}
                                                      {...(remoteTodo.note === undefined
                                                        ? {}
                                                        : { text: remoteTodo.note })}
                                                      {...(remoteTodo.todoListHostId === undefined
                                                        ? {}
                                                        : {
                                                            todoListHostId:
                                                              remoteTodo.todoListHostId,
                                                          })}
                                                      canRestoreTodo={canRestoreTodoSource}
                                                      {...(remoteTodo.thread === undefined
                                                        ? {}
                                                        : { thread: remoteTodo.thread })}
                                                      onCreated={async (link) => {
                                                        if (remoteTodo.todo !== undefined)
                                                          await recordTodoLink(
                                                            String(remoteTodo.todo.id),
                                                            link,
                                                          );
                                                      }}
                                                      onClose={() => setRemoteTodo(undefined)}
                                                    />
                                                  </Suspense>
                                                </DockModuleBoundary>
                                              )}
                                            </OctantDialog>
                                          )}
                                        </OctantDialogPresence>
                                        <OctantDialogPresence>
                                          {todoQuickAddOpen ? (
                                            <Suspense fallback={null}>
                                              <TodoQuickAddDialog
                                                list={todoList}
                                                listKey={todoListChoiceKey}
                                                {...(todoThisHostId === undefined
                                                  ? {}
                                                  : { thisHostId: todoThisHostId })}
                                                onClose={() => setTodoQuickAddOpen(false)}
                                                open
                                                projects={todoProjects}
                                                readOnly={todoListReadOnly}
                                              />
                                            </Suspense>
                                          ) : null}
                                        </OctantDialogPresence>
                                        <BehindSettings covered={controller.settingsOpen}>
                                          <OctantDialogPresence>
                                            {canvasGeneratorKind === undefined ? null : (
                                              <Suspense fallback={null}>
                                                <CanvasGeneratorDialog
                                                  groups={folderlessProviderGroups}
                                                  initialKind={canvasGeneratorKind}
                                                  {...(canvasGeneratorPictures === undefined
                                                    ? {}
                                                    : { pictures: canvasGeneratorPictures })}
                                                  {...(canvasGeneratorPlace === undefined
                                                    ? {}
                                                    : { project: canvasGeneratorPlace })}
                                                  onClose={() => setCanvasGeneratorKind(undefined)}
                                                  onOpenProviderSettings={() =>
                                                    void openSettings({
                                                      section: "providers",
                                                    })
                                                  }
                                                  onStart={startCanvasGenerator}
                                                  {...(preferredFolderlessSelection === undefined
                                                    ? {}
                                                    : { preferred: preferredFolderlessSelection })}
                                                />
                                              </Suspense>
                                            )}
                                          </OctantDialogPresence>
                                        </BehindSettings>
                                        <OctantDialogPresence>
                                          {projectActionRun === undefined ? null : (
                                            <DockModuleBoundary
                                              onClose={() => setProjectActionRun(undefined)}
                                              resetKey={`${projectActionRun.open ? "open" : "closed"}:${JSON.stringify(projectActionRun.target)}`}
                                            >
                                              <Suspense
                                                fallback={
                                                  <SurfaceLoading label="Opening Project action" />
                                                }
                                              >
                                                <ProjectActionRunDialog
                                                  key={JSON.stringify(projectActionRun.target)}
                                                  client={projectTerminalClient}
                                                  target={projectActionRun.target}
                                                  storageKey={`octant.action-run:${props.launch.serverUrl}:${props.launch.windowId}:${JSON.stringify(projectActionRun.target)}`}
                                                  open={projectActionRun.open}
                                                  onClose={() =>
                                                    setProjectActionRun((current) =>
                                                      current === undefined
                                                        ? undefined
                                                        : { ...current, open: false },
                                                    )
                                                  }
                                                  {...(zen.enabled &&
                                                  !serverCheckoutProjects.folderProjects.some(
                                                    (project) =>
                                                      project.projectId ===
                                                      projectActionRun.target.projectId,
                                                  )
                                                    ? {
                                                        onOpenTerminal: (
                                                          terminalId: ReturnType<
                                                            typeof decodeCodeTerminalId
                                                          >,
                                                        ) => {
                                                          void (async () => {
                                                            if (!zen.active) await zen.enterZen();
                                                            await zen.pinProjectTerminal({
                                                              projectId:
                                                                projectActionRun.target.projectId,
                                                              terminalId,
                                                            });
                                                          })();
                                                        },
                                                      }
                                                    : {})}
                                                />
                                              </Suspense>
                                            </DockModuleBoundary>
                                          )}
                                        </OctantDialogPresence>

                                        <OctantDialogPresence>
                                          {preparationTarget === undefined ? null : (
                                            <DockModuleBoundary
                                              onClose={() => setPreparationTarget(undefined)}
                                              resetKey={JSON.stringify(preparationTarget)}
                                            >
                                              <Suspense fallback={null}>
                                                <WorktreePreparationDialog
                                                  key={JSON.stringify(preparationTarget)}
                                                  client={projectTerminalClient}
                                                  runs={agentRunClient}
                                                  target={preparationTarget}
                                                  onClose={() => setPreparationTarget(undefined)}
                                                />
                                              </Suspense>
                                            </DockModuleBoundary>
                                          )}
                                        </OctantDialogPresence>
                                        {actionsProject === undefined ? null : (
                                          <ProjectActionButtons
                                            actions={activeProjectActions}
                                            {...(activeMode === THREAD_ROUTE.checkout &&
                                            activeCheckoutThreadView !== undefined &&
                                            activeCheckoutThreadView.checkout.kind !==
                                              "remote-root" &&
                                            String(activeCheckoutThreadView.thread.projectId) ===
                                              String(actionsProject.id)
                                              ? {
                                                  onSetup: () => {
                                                    const view = activeCheckoutThreadView;
                                                    setPreparationTarget({
                                                      projectId: actionsProject.id,
                                                      thread: {
                                                        threadId: view.thread.id,
                                                        checkoutId: view.checkout.id,
                                                        ...(view.checkout.head.kind === "none"
                                                          ? {}
                                                          : { head: view.checkout.head.oid }),
                                                      },
                                                    });
                                                  },
                                                }
                                              : {})}
                                            {...(activeMode === THREAD_ROUTE.checkout &&
                                            activeCheckoutThreadView !== undefined &&
                                            String(activeCheckoutThreadView.thread.projectId) ===
                                              String(actionsProject.id)
                                              ? { defaultFolderLabel: "Active checkout" }
                                              : {})}
                                            {...(actionsProject.type === THREAD_ROUTE.checkout
                                              ? {
                                                  mainFolder: actionsProject.binding.canonicalRoot,
                                                  extraFolders: (
                                                    actionsProject.extraFolders ?? []
                                                  ).map((folder) => folder.canonicalRoot),
                                                }
                                              : {})}
                                            onRun={(action, folder) =>
                                              void runProjectAction(
                                                actionsProject.id,
                                                action,
                                                folder,
                                              )
                                            }
                                          />
                                        )}
                                        {serverActionsProject === undefined ? null : (
                                          <ProjectActionButtons
                                            actions={
                                              serverActionsProject.actions ?? NO_PROJECT_ACTIONS
                                            }
                                            {...(serverActionsProject.folder === undefined
                                              ? {}
                                              : { mainFolder: serverActionsProject.folder })}
                                            defaultFolderLabel={
                                              activeMode === THREAD_ROUTE.folder
                                                ? "Thread folder"
                                                : "Active server checkout"
                                            }
                                            onRun={(action, folder) =>
                                              void runProjectAction(
                                                serverActionsProject.projectId,
                                                action,
                                                folder,
                                              )
                                            }
                                          />
                                        )}
                                        <WorkflowRunsContext.Provider value={workflowRunsAccess}>
                                          <NeedsYouProvider
                                            source={needsYouSource}
                                            projectNames={workingNowProjectNames}
                                          >
                                            {/* Held here rather than with any Code pane: a thread's controller has to
        outlive the surfaces reading it, so closing a diff tab never tears down
        the turn that thread is running. */}
                                            <CheckoutThreadControllerSlots
                                              client={checkoutThreadClient}
                                              navigationBootstrap={
                                                checkoutThreadController.bootstrap
                                              }
                                              readCursorStore={checkoutThreadReadCursorStore}
                                              registry={checkoutThreadControllers}
                                              threadIds={openCheckoutThreadIds}
                                            />
                                            <TrackerReferenceProvider ports={trackerReferencePorts}>
                                              <SidebarThreadDragContext.Provider
                                                value={sidebarThreadDrag}
                                              >
                                                <SidebarThreadTabsContext.Provider
                                                  value={sidebarThreadTabs}
                                                >
                                                  <ProjectMarksProvider
                                                    projects={projectController.allProjects}
                                                    serverUrl={props.launch.serverUrl}
                                                    windowCapability={props.projectWindowCapability}
                                                  >
                                                    <StableProjectThreadsProvider
                                                      value={projectThreadsAccess}
                                                    >
                                                      <ThreadReferencesContext.Provider
                                                        value={threadReferences}
                                                      >
                                                        <NewTaskDraftsContext.Provider
                                                          value={newTaskDrafts}
                                                        >
                                                          <StreamRepliesContext.Provider
                                                            value={
                                                              controller.settings?.streamReplies !==
                                                              false
                                                            }
                                                          >
                                                            <NextMessageSuggestionsContext.Provider
                                                              value={
                                                                controller.settings
                                                                  ?.nextMessageSuggestions
                                                              }
                                                            >
                                                              <ReplyDetailSourceContext.Provider
                                                                value={replyDetailSource}
                                                              >
                                                                <ReplyDetailContext.Provider
                                                                  value={
                                                                    replyDetailSource.reading
                                                                      .defaultLevel
                                                                  }
                                                                >
                                                                  {/* The floor for every rendered link: panes that can host a
                    Browser layer their in-app open over this, and surfaces that
                    never can — dock tools, dialogs, threads without folders — still get the
                    external open and copy rather than a dead anchor. */}
                                                                  <MarkdownLinkActionsContext.Provider
                                                                    value={rootLinkActions}
                                                                  >
                                                                    <PullRequestActionsContext.Provider
                                                                      value={pullRequestActions}
                                                                    >
                                                                      <PullRequestCatalogContext.Provider
                                                                        value={pullRequestCatalog}
                                                                      >
                                                                        <ToolsOffStartContext.Provider
                                                                          value={toolsOffStart}
                                                                        >
                                                                          <ModelToolVerificationContext.Provider
                                                                            value={
                                                                              providerController.verifyModelTools
                                                                            }
                                                                          >
                                                                            <HostFederationStackContext.Provider
                                                                              value={federation}
                                                                            >
                                                                              <PlanUsageProvider
                                                                                client={
                                                                                  launchedClients.providerUsageLimitsClient
                                                                                }
                                                                                instances={
                                                                                  providerController.instances
                                                                                }
                                                                                order={
                                                                                  providerController
                                                                                    .defaults
                                                                                    .providerOrder
                                                                                }
                                                                              >
                                                                                <HostPlatformContext.Provider
                                                                                  value={
                                                                                    hostPlatform
                                                                                  }
                                                                                >
                                                                                  <HostNetworkNameContext.Provider
                                                                                    value={
                                                                                      hostNetworkName
                                                                                    }
                                                                                  >
                                                                                    <ServerCodeProjectsContext.Provider
                                                                                      value={
                                                                                        serverCheckoutProjects
                                                                                      }
                                                                                    >
                                                                                      <CodeDebugWindowProvider
                                                                                        origin={
                                                                                          new URL(
                                                                                            props
                                                                                              .launch
                                                                                              .serverUrl,
                                                                                          ).origin
                                                                                        }
                                                                                        windowId={String(
                                                                                          props
                                                                                            .launch
                                                                                            .windowId,
                                                                                        )}
                                                                                      >
                                                                                        <QuestionnaireDraftsProvider
                                                                                          serverUrl={
                                                                                            props
                                                                                              .launch
                                                                                              .serverUrl
                                                                                          }
                                                                                          windowId={
                                                                                            props
                                                                                              .launch
                                                                                              .windowId
                                                                                          }
                                                                                        >
                                                                                          <PaneDockToolsContext.Provider
                                                                                            value={
                                                                                              paneDockTools
                                                                                            }
                                                                                          >
                                                                                            <TerminalShellContext.Provider
                                                                                              value={
                                                                                                terminalShell
                                                                                              }
                                                                                            >
                                                                                              <CheckoutTurnAttributionRevealContext.Provider
                                                                                                value={
                                                                                                  checkoutTurnAttributionReveal
                                                                                                }
                                                                                              >
                                                                                                <TerminalOpenerInputsContext
                                                                                                  value={
                                                                                                    terminalOpeners
                                                                                                  }
                                                                                                >
                                                                                                  <ThreadPlacementContext.Provider
                                                                                                    value={
                                                                                                      placement
                                                                                                    }
                                                                                                  >
                                                                                                    <PrepareShutdownContext.Provider
                                                                                                      value={
                                                                                                        prepareShutdown
                                                                                                      }
                                                                                                    >
                                                                                                      <CheckoutDraftComputerContext.Provider
                                                                                                        value={
                                                                                                          draftComputers
                                                                                                        }
                                                                                                      >
                                                                                                        <ListedThreadActivityContext
                                                                                                          value={
                                                                                                            listedThreadActivity
                                                                                                          }
                                                                                                        >
                                                                                                          <FailedThreadsContext
                                                                                                            value={
                                                                                                              failedThreadIds
                                                                                                            }
                                                                                                          >
                                                                                                            {
                                                                                                              shellWithAgentsModel
                                                                                                            }
                                                                                                          </FailedThreadsContext>
                                                                                                        </ListedThreadActivityContext>
                                                                                                      </CheckoutDraftComputerContext.Provider>
                                                                                                    </PrepareShutdownContext.Provider>
                                                                                                  </ThreadPlacementContext.Provider>
                                                                                                </TerminalOpenerInputsContext>
                                                                                              </CheckoutTurnAttributionRevealContext.Provider>
                                                                                              {
                                                                                                rootNotices
                                                                                              }
                                                                                            </TerminalShellContext.Provider>
                                                                                          </PaneDockToolsContext.Provider>
                                                                                        </QuestionnaireDraftsProvider>
                                                                                      </CodeDebugWindowProvider>
                                                                                    </ServerCodeProjectsContext.Provider>
                                                                                  </HostNetworkNameContext.Provider>
                                                                                </HostPlatformContext.Provider>
                                                                              </PlanUsageProvider>
                                                                            </HostFederationStackContext.Provider>
                                                                          </ModelToolVerificationContext.Provider>
                                                                        </ToolsOffStartContext.Provider>
                                                                      </PullRequestCatalogContext.Provider>
                                                                    </PullRequestActionsContext.Provider>
                                                                  </MarkdownLinkActionsContext.Provider>
                                                                </ReplyDetailContext.Provider>
                                                              </ReplyDetailSourceContext.Provider>
                                                            </NextMessageSuggestionsContext.Provider>
                                                          </StreamRepliesContext.Provider>
                                                        </NewTaskDraftsContext.Provider>
                                                      </ThreadReferencesContext.Provider>
                                                    </StableProjectThreadsProvider>
                                                  </ProjectMarksProvider>
                                                </SidebarThreadTabsContext.Provider>
                                              </SidebarThreadDragContext.Provider>
                                            </TrackerReferenceProvider>
                                          </NeedsYouProvider>
                                        </WorkflowRunsContext.Provider>
                                      </OctantCommandProvider>
                                    </PersonalListProvider>
                                  </SpeechCapabilityProvider>
                                </ThreadActivityRevisionsProvider>
                              </CanvasChoiceAnswersChangeRevisionContext.Provider>
                            </ImageJobChangeRevisionContext.Provider>
                          </ComposerArtifactHostContext>
                        </CanvasGeneratorContext>
                      </HomePinningContext.Provider>
                    </FirstPartyPluginsEffectiveContext.Provider>
                  </GuardrailDefaultsContext.Provider>
                </SubagentProvidersProvider>
              </AgentThreadAttributionProvider>
            </PromptLinkScopeContext>
          </WindowConnectionContext>
        </ThreadNoticeProvider>
      </WindowNoticeStackContext>
    </WindowNoticeContext.Provider>
  );
  return (
    <PhoneContinuationProvider
      message={revealTurn?.message}
      onResume={continueFromPhone}
      active={
        dockThreadId === undefined
          ? undefined
          : {
              mode: activeMode,
              threadId: String(dockThreadId),
              view:
                activeMode === THREAD_ROUTE.checkout && dockVisible && dockSurface === "review"
                  ? "review"
                  : "conversation",
            }
      }
      port={
        props.hostBridge?.subscribeCodeDeepLinks !== undefined &&
        dockThreadHostId === String(LOCAL_HOST_ID) &&
        controller.workspace?.contextByMode[activeMode].host === "local"
          ? launchedClients.accessActivityPort
          : undefined
      }
    >
      <InboxNavigationContext.Provider value={inboxNavigation}>
        <NavigatorAvatarContext value={controller.settings?.navigatorAssistant}>
          <OctantHarnessOffContext value={harnessOffReading}>
            <DocumentComposerProvider scope={documentScope}>
              <StorageHostProvider
                serverUrl={props.launch.serverUrl}
                windowCapability={props.projectWindowCapability}
                bridge={props.hostBridge}
                browse={folderBrowseClient}
              >
                <StorageThreadProvider
                  threadId={storageThreadId}
                  model={storageThread?.modelId}
                  provider={storageThread?.providerInstanceId}
                  onTurn={(turn) => {
                    if (!storageThreadId) return;
                    const threadId = decodeThreadId(storageThreadId);
                    if (activeMode === THREAD_ROUTE.text)
                      setRevealTurn({
                        mode: activeMode,
                        threadId,
                        turnId: decodeFolderlessTurnId(turn),
                      });
                    else if (activeMode === THREAD_ROUTE.folder)
                      setRevealTurn({
                        mode: activeMode,
                        threadId,
                        turnId: decodeFolderTurnId(turn),
                      });
                    else
                      setRevealTurn({
                        mode: activeMode,
                        threadId,
                        operationId: decodeCodeOperationId(turn),
                      });
                  }}
                >
                  {windowContents}
                </StorageThreadProvider>
              </StorageHostProvider>
            </DocumentComposerProvider>
          </OctantHarnessOffContext>
        </NavigatorAvatarContext>
      </InboxNavigationContext.Provider>
    </PhoneContinuationProvider>
  );
}

function focusLogicalOpener(opener: InspectorOpener): void {
  const current =
    opener.element.isConnected && opener.element.closest("[hidden]") === null
      ? opener.element
      : document.querySelector<HTMLElement>(`[data-${opener.logicalTarget}-opener="true"]`);
  current?.focus();
}

/**
 * The shell rebuilds `projectThreadsAccess` on every render, and the Project
 * Overview below it re-rendered with each new object. This keeps the provided
 * value's identity until the data it carries changes; callbacks are reached
 * through a ref because the shell recreates them every render. It lives in its
 * own component because the shell returns early while loading, so the hooks
 * cannot sit there.
 */
function StableProjectThreadsProvider(props: {
  readonly value: ProjectThreadsAccess;
  readonly children: ReactNode;
}) {
  const latest = useRef(props.value);
  latest.current = props.value;
  const { status, errorMessage, threads } = props.value;
  const value = useMemo<ProjectThreadsAccess>(
    () => ({
      ...latest.current,
      onRetry: () => latest.current.onRetry?.(),
      onSelectThread: (navigationId: string) => latest.current.onSelectThread(navigationId),
      ...(latest.current.onPinThread === undefined
        ? {}
        : {
            onPinThread: (threadId: string, pinned: boolean) =>
              latest.current.onPinThread?.(threadId, pinned),
          }),
    }),
    [status, errorMessage, threads],
  );
  return <ProjectThreadsProvider value={value}>{props.children}</ProjectThreadsProvider>;
}
