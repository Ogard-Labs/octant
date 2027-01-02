import {
  bindStorageFiles,
  StorageSelectionError,
  type CancelStorageLinks,
} from "../storage/storageDraft";
import { THREAD_ROUTE, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { ContinuedMessageContext } from "../continuity/PhoneContinuation";
import { openNextWaitingThread } from "../shell/nextWaitingNavigation";
import { ThreadHeaderActionsContext } from "../shell/draftHeaderTools";
import { ThreadHeaderActionsMenu } from "../thread/ThreadHeaderActionsMenu";
import { useRegisterVoiceCallTarget } from "../voice/useRegisterVoiceCallTarget";
import type { VoiceCallThreadBridge } from "../voice/VoiceCallContext";
import { checkoutVoiceThread, useVoiceCallThread } from "../voice/voiceThreadTurns";
import type { ThreadHandOffOutcome } from "@octant/contracts/thread-hand-off";
import { rewindFileChanges, type RewindFileScope } from "@octant/client-runtime/rewind-files";
import type { DesktopPaneClient } from "@octant/client-runtime/desktop-pane-client";
import {
  ComposerDesktopDestination,
  useThreadDesktopDestination,
} from "../composer/ComposerDesktopDestination";
import { useArtifactCommandStep } from "../composer/artifactCommands";
import { appendToResultQuoteDraft, observeResultQuoteSend } from "../composer/resultQuoteDraft";
import type { ComposerNoticeItem } from "../composer/ComposerNotice";
import { ComposerNoticePill } from "../composer/ComposerNoticePill";
import { draftKeepNotices } from "../composer/draftKeepNotices";
import { useDismissibleMessage } from "../composer/useDismissibleMessage";
import { useThreadNotices } from "../shell/threadNotices";
import { threadDraftScope, typedClaimFor } from "@octant/client-runtime/typed-composer-text";
import "../styles/checkout-workspace.css";
import { settledThreadNotice } from "../composer/settledThreadNotice";
import {
  ARCHIVED_THREAD_SEND_REASON,
  archivedComposerInput,
  archivedThreadNotice,
  useArchivedThreadRestore,
} from "../composer/archivedThreadNotice";
import { cleanedUpWorktreeNotice } from "../composer/cleanedUpWorktreeNotice";
import { createArchivedWorktreesClient } from "@octant/client-runtime/archived-worktrees-client";
import type { RemoteProductPort } from "../remote/remoteProductClients";
import type { ServiceOfferClient } from "@octant/client-runtime/service-offer-client";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { useTurnSenders } from "../agentAccess/agentThreadAttribution";
import {
  ProjectMemoryProposalPrompt,
  type ProjectMemoryProposalClient,
} from "../projects/ProjectMemoryProposalPrompt";
import { ProviderCloudSessions } from "./ProviderCloudSessions";
import { WorktreeLaunchProgress } from "./WorktreeLaunchProgress";
import { WorktreeLaunchContext } from "./worktreeLaunchContext";
import type { CoordinatorAutoFixOffersProps } from "./CoordinatorAutoFixOffers";
import { placeWorkerGroups, type CoordinatorWorkersSource } from "./CoordinatorWorkersPanel";
import { useDroppedFolderMentions } from "../composer/useDroppedFolderMentions";
import { toolCatalogContinuationNotice } from "../providers/ToolCatalogContinuation";
import { ContinueElsewhere } from "../continuity/ContinueElsewhere";
import { useContinuationInputPolicy } from "../continuity/useContinuationInputPolicy";
import { ConversationInputs } from "../continuity/ConversationInputs";
import type { CodeReviewFileRequest } from "./codeReviewNavigation";
import { sideChatDraftNotice } from "../composer/sideChatDraftNotice";
import {
  ActiveThreadSecrets,
  ThreadSecretResults,
  ThreadSecrets,
} from "../credentials/threadSecretSurfaces";
import { CommandCredentialRequests } from "../credentials/CommandCredentialRequests";
import { CredentialRequestResults, CredentialRequests } from "../credentials/CredentialRequests";
import { threadCompactionSubject } from "../context/CompactionDivider";
import type { AutoReview } from "./autoReview";
import { sendFollowUpFromOutside } from "./followUpFromOutside";
import { useDocumentComposer } from "../preview/documentComposer";
import { useComposerCompactionSend } from "../context/composerContextMeterScope";
import { useComposerReturnCompaction } from "../context/returnCompaction";
import type {
  MessageSender,
  ProviderModelOptionValues,
  ThreadDocumentDelivery,
  AggregateVersion,
} from "@octant/contracts";
import { decodeMentionableThreadId } from "@octant/contracts";
import type { ThreadId } from "@octant/contracts/thread-id";
import {
  MAX_CHECKOUT_THREAD_TITLE_LENGTH,
  type CodeApprovalId,
  type CodeCheckoutId,
  type ThreadWithCheckout,
} from "@octant/contracts/checkout-threads";
import type {
  CodeCheckpoint,
  CodeOperationId,
  ThreadChangedFileState,
} from "@octant/contracts/code-operations";
import type { PermissionMode, CheckoutTurnReviewCapture } from "@octant/contracts";
import {
  parkedStopReleased,
  currentUsageLimitStop,
  decidesCodeEffectsByApproval,
  permissionModeOf,
  startedCheckoutThreadPickerGroups,
  threadAccessOf,
  showsStrictNotice,
  strictKeptSentence,
  withModelOptionValue,
  type PickerGroup,
} from "@octant/domain";
import {
  NEEDS_YOU_PRESENTATION,
  THREAD_STATUS_PRESENTATION,
} from "@octant/theme/status-presentation";
import { ChevronDown, X } from "../ui/icons";
import { StatusMark } from "../ui/StatusMark";
import { OctantMenu } from "../ui/base/OctantMenu";
import { ThreadAccountControl } from "../providers/ThreadAccountControl";
import { ThreadReplyDetailMenu } from "../transcript/ThreadReplyDetail";
import {
  ThreadConnectionLostContext,
  onAnotherComputer,
  useThreadConnectionNotice,
  useWindowSaysConnection,
} from "../transcript/ThreadConnectionNotice";
import { ThreadTranscriptScope } from "../transcript/ThreadTranscriptScope";
import {
  Fragment,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { ThreadComposer } from "../composer/ThreadComposer";
import { ComposerWorkPills } from "../composer/ComposerWorkPills";
import { ThreadInfo, ThreadInfoGroup } from "../composer/ThreadInfo";
import { draftWithNote } from "../threadNotes/ThreadNotes";
import { useDelayedForceStop } from "../composer/useDelayedForceStop";
import { ComposerAttachButton } from "../composer/ComposerAttachButton";
import { AttachmentStrip } from "../composer/AttachmentStrip";
import {
  composerStashContextValues,
  recoveredComposerThreadDraft,
} from "../composer/composerStashDraft";
import type { ComposerStashBinding, ComposerStashSubmission } from "../composer/useComposerStash";
import { MAX_CHECKOUT_ATTACHMENT_BYTES, MAX_CHECKOUT_TURN_ATTACHMENTS } from "@octant/contracts";
import { ComposerVoiceButton } from "../voice/ComposerVoiceButton";
import type { BrowserAutomationClient } from "@octant/client-runtime/browser-automation-client";
import type {
  ImageGenerationClient,
  ThreadImageResults,
} from "@octant/client-runtime/image-generation-client";
import type {
  ImageArtifactRecord,
  ImageGenerationProfileView,
  ImageJob,
  ThreadCanvasPreviewReceipt,
} from "@octant/contracts";
import { decodeBrowserThreadId, decodeImageGenerationScopeId } from "@octant/contracts";
import { BrowserCaptureList } from "../browser/BrowserCaptureList";
import { GeneratedImageJobs, useGeneratedImageJobs } from "../image/GeneratedImageList";
import { ImageGenerationAction } from "../image/ImageGenerationAction";
import { ServiceOfferPrompt } from "../offers/ServiceOfferPrompt";
import { ThreadVideoClips } from "../video/ThreadVideoClips";
import { useThreadMessageQueue } from "../messageQueue/useThreadMessageQueue";
import {
  canClearFollowUpDraft,
  canSubmitFollowUpState,
  createRecoveredRefusalCleanup,
  followUpOriginKey,
  followUpSendAriaLabel,
  resolveFollowUpSubmission,
  shouldQueueFollowUp,
  type FollowUpRouteInput,
} from "../messageQueue/followUpPolicy";
import { sendDeclineReasonAsMessage, withKeptText } from "../messageQueue/declineReasons";
import { ThreadMessageQueue } from "../messageQueue/ThreadMessageQueue";
import { ThreadBackgroundWork } from "./ThreadBackgroundWork";
import {
  createThreadWaitClient,
  createUnifiedThreadWaitsClient,
  type ThreadWaitClient,
  type UnifiedThreadWaitsClient,
} from "./threadWaitClient";
import { CodeNativeSession } from "./CodeNativeSession";
import { createCodeSessionClient, type CodeSessionClient } from "./codeSessionClient";
import type { ThreadMessageQueueClient } from "../messageQueue/threadMessageQueueClient";
import { applyComposerCaret } from "../composer/composerThreadDraftStore";
import { OctantButton, octantButtonClassName } from "../ui/base/OctantButton";
import { OctantSeparatorWithLabel } from "../ui/base/OctantSeparator";
import { ThreadWatchHandoff } from "./PullRequestHandoff";
import { PullRequestBabysitDialog } from "./PullRequestBabysitDialog";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { ComposerModelPicker } from "../providers/ComposerModelPicker";
import type {
  CheckoutConversationMessage,
  CheckoutThreadController,
} from "./useCheckoutThreadController";
import type { TurnSubagentWindow } from "../agents/threadSubagents";
import { AssistantMessageBody } from "../transcript/AssistantMessageBody";
import type { CitedFile } from "../markdown/citedFile";
import { MarkdownFileActionsContext } from "../markdown/markdownLinkActions";
import { ServerThreadPlace } from "./ServerThreadPlace";
import { serverCodeProjectFor, useServerCodeProjects } from "../projects/serverProjectEntries";
import { useCloudMachineProjectWake } from "../projects/useCloudMachineProjectWake";
import { serverCheckoutThreadProviderGroups } from "./composer/serverCheckoutComposer";
import { TrackerReferenceComposerHints } from "../tracker/TrackerReferenceComposerHints";
import { TrackerReferenceText } from "../tracker/TrackerReferenceText";
import { MessageArticle, SenderMessage } from "../transcript/SenderMessage";
import {
  CoordinatorQuietActivityGroup,
  CoordinatorTranscriptContext,
  UnansweredTurnNotice,
} from "../transcript/CoordinatorQuietActivityGroup";
import { ReplyDetailContext } from "../transcript/replyDetail";
import {
  classifyCoordinatorTurnVisibility,
  groupCoordinatorTranscriptItems,
  hasRefusedSentMessages,
  isCredentialToolName,
  isImageResultToolName,
  isPlanChangeToolName,
  isQuietCoordinatorReplyDetail,
  resolveCoordinatorTranscriptRevealKey,
  unansweredUserTurnNotice,
  type CoordinatorTranscriptEntry,
} from "@octant/domain/coordinator-quiet-policy";
import { parseTurnDecision } from "@octant/domain/turn-decision-policy";
import { SentMessageText } from "../transcript/SentMessageText";
import { ChildResultCards, SteeredChildResults } from "../agents/ChildResultCards";
import { SideTaskReportCards } from "../agents/SideTaskReportCards";
import { RemoteHelperResultCards } from "../agents/RemoteHelperResultCards";
import { HelperQuestionCards, SteeredHelperQuestions } from "../agents/HelperQuestionCards";
import { SteeredMessages } from "../messageQueue/SteeredMessages";
import { InlineThreadPlan } from "../plan/InlineThreadPlan";
import { ThreadPlanProposal } from "../plan/ThreadPlanProposal";
import { useThreadPlan } from "../plan/ThreadPlanContext";
import type { ThreadTaskChangedFiles } from "../plan/ThreadTaskViewer";
import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import type { CanvasThreadReferenceCard } from "@octant/contracts/canvas-cards";
import { CanvasThreadReferenceCardList } from "../canvas/CanvasThreadReferenceCardList";
import { ThreadCanvases } from "../canvas/InlineThreadCanvas";
import { CanvasPreviewMiniature } from "../canvas/CanvasPreviewMiniature";
import {
  ThreadArtifactsConfirm,
  ThreadArtifactsOffer,
  threadArtifactsOfferRow,
  threadMayChooseArtifacts,
} from "../canvas/ThreadArtifactsChoice";
import { publishedSnapshotRunRuntimeFor } from "../canvas/blocks/designRunningFrame";
import {
  canvasesByTurnRow,
  placeByTurn,
  placeThreadCanvases,
  threadTurnSpans,
} from "../canvas/threadCanvasPlacement";
import { useThreadCanvasCards } from "../canvas/useThreadCanvasCards";
import type { HostId } from "@octant/contracts/host";
import type {
  AutomationClient,
  CheckoutThreadClient,
  ThreadMentionClient,
} from "@octant/client-runtime";
import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import type { PairedThreadSecretsPort } from "@octant/client-runtime/paired-thread-secrets-client";
import type { PairedCredentialRequestsPort } from "@octant/client-runtime/paired-credential-requests-client";
import type { CommandCredentialsClient } from "@octant/client-runtime/command-credentials-client";
import { isImageAttachment, useCheckoutAttachments } from "./useCheckoutAttachments";
import { threadImageOfferKey, type ThreadImageVerdict } from "../composer/threadImageOffers";
import { useThreadImageOffers } from "../composer/useThreadImageOffers";
import type { CheckoutThreadControllers } from "./checkoutThreadControllers";
import {
  ThreadMentionTypeahead,
  useThreadMentionTypeahead,
} from "../folderless/ThreadMentionPicker";
import { useThreadMentions } from "../folderless/useThreadMentions";
import { useComposerThreadDropRegistration } from "../folderless/composerThreadDrop";
import { CheckoutAttachmentGallery } from "./CheckoutAttachmentGallery";
import { useSeesImages } from "../harness/useSeesImages";
import { DescribedImagesNote } from "../harness/DescribedImagesNote";
import { CheckoutTurnChangedFilesCard, matchingTurnProof } from "./CheckoutTurnChangedFilesCard";
import { CheckoutTurnReviewPreviewCard } from "./CheckoutTurnReviewPreviewCard";
import { HarnessRetryStatus } from "../transcript/HarnessRetryStatus";
import { ProjectHookResultsPanel } from "../transcript/ProjectHookResultsPanel";
import { TurnActivityRows } from "../transcript/TurnActivityRows";
import {
  fileEditsIn,
  NO_TURN_ACTIVITY,
  runningCommand,
  runningStepTitle,
} from "../transcript/turnActivity";
import { latestTurnTasks, splitTurnTasks } from "./transcriptActivity";
import { usePublishThreadTaskList } from "../transcript/threadTaskLists";
import { ThreadTasksPanel } from "../transcript/ThreadTasksPanel";
import { PendingRequests } from "../transcript/PendingRequests";
import { ThreadFoot } from "../transcript/ThreadFoot";
import { useThreadHarnessAsk, useThreadRestartOwner } from "../harness/ThreadHarnessCards";
import { providerInstanceLabel, usageLimitStripNotice } from "../transcript/usageLimitStrip";
import { resumeStoppedPromptNow, stoppedPromptOf } from "./resumeStoppedPrompt";
import {
  TranscriptHandoff,
  handoffEndpointLabel,
  pendingTranscriptHandoff,
  resolveTranscriptHandoff,
  type HandoffAccount,
  type TranscriptHandoffEntry,
} from "../transcript/TranscriptHandoff";
import { useHostProviderAccounts } from "../providers/hostProviderAccounts";
import { octantHarnessOffNotices } from "../providers/octantHarnessOffWords";
import { useThreadHarnessOff } from "../providers/useThreadHarnessOff";
import {
  conversationHandoffDisclosure,
  forkMergeBackDisclosure,
  forkMergeBackOutcomeMessage,
} from "./providerSwitchHandoff";
import { FINISHED_OUTCOMES, TurnActions } from "../transcript/TurnActions";
import {
  TurnHeader,
  TurnLiveLine,
  TurnResendAction,
  TurnTime,
  type TurnHeaderOutcome,
} from "../transcript/TurnHeader";
import {
  endedForLevelChange,
  stoppedByAccount,
  turnWorkedFor,
  withoutPersonStop,
} from "@octant/domain/turn-outcome-words";
import { TurnLoopStallNotice } from "../transcript/TurnLoopStallNotice";
import { SideTaskInline } from "../followUps/SideTaskCards";
import {
  FinishedReceiptCard,
  finishedReceiptsAfterTurn,
} from "../finishedReceipts/FinishedReceiptCard";
import { useThreadFinishedReceipts } from "../finishedReceipts/FinishedReceiptProvider";
import { LazyProviderQuestionCard as ProviderQuestionCard } from "../transcript/LazyProviderQuestionCard";
import { approvalAsk } from "../transcript/approvalAsk";
import { ProviderApprovalPrompt } from "../transcript/ProviderApprovalPrompt";
import { approvalReason } from "../transcript/approvalReason";
import {
  approvalCallKind,
  approvalCallPreview,
  readAllCheckoutTurnSteps,
} from "./checkoutThreadControllerState";
import type { ToolKind } from "@octant/domain/tool-kinds";
import { ExtensionToolApprovalPrompt } from "../extensions/ExtensionToolApprovalPrompt";
import { McpSignInNotice } from "../transcript/McpSignInNotice";
import { ConnectorOfferProposalPrompt } from "../extensions/ConnectorOfferProposalPrompt";
import { ThreadConnectorsPopover } from "../extensions/ThreadConnectorsPopover";
import { RoutineProposalPrompt } from "../automation/RoutineProposalPrompt";
import { TerminalBrowserApprovalPrompt } from "./TerminalBrowserApprovalPrompt";
import { UsageLimitNotice } from "../transcript/UsageLimitNotice";
import { useWorkflowTurnOwner } from "../automation/workflows/useWorkflowTurnOwner";
import { useWorkflowRunsAccess } from "../automation/workflows/workflowRunsAccess";
import { workflowRunNotice } from "../automation/workflows/workflowRunNotice";
import { SelectionThreadScope } from "../transcript/SelectionThread";
import {
  LEGACY_RESULT_REFERENCE_MARK,
  loadComposerQuoteTools,
  promptWithReadableResultSources,
  REPLY_QUOTE_SOURCE,
} from "../composer/composerQuoteMark";
import { useTurnSendPreference } from "../messageQueue/turnSendPreference";
import { promptsToRecall, sentPromptsNewestFirst } from "../composer/sentPrompts";
import { TranscriptWindow } from "../transcript/TranscriptWindow";
import type { TranscriptOutlinePreview } from "../transcript/TranscriptOutline";
import { LoadEarlierMessages } from "../transcript/LoadEarlierMessages";
import {
  composerAfterRewind,
  RewindDialog,
  type RewindFilesPreview,
  type RewindScope,
} from "../transcript/RewindDialog";
import type { TerminalSessionClient } from "@octant/client-runtime/terminal-session-client";
import { PersonalMoveHistory } from "../environment/threadMove/PersonalMoveHistory";
import { ImportedTerminalHistory } from "../terminalSessions/ImportedTerminalHistory";
import { TeachRepoDialog } from "../offers/TeachRepoDialog";
import {
  copyText,
  TEACH_REPO_ACTION,
  TurnActionMenu,
  type TurnAction,
} from "../transcript/TurnActionMenu";
import { ThreadCheckpointControls } from "../checkpoints/ThreadCheckpointControls";
import { boundsInsideViewport } from "../browser/useNativeBrowserSurface";
import { observeComposerPlacement } from "./codeWorkspaceApprovals";
import { useThreadCheckpoints } from "../checkpoints/useThreadCheckpoints";
import { EmptyThreadStart } from "./EmptyThreadStart";
import { WelcomeHeading } from "../composer/WelcomeHeading";
import { ScaffoldPicker } from "../scaffolds/ScaffoldPicker";
import { useScaffoldCatalog } from "../scaffolds/useScaffoldCatalog";
import { WorkspacePresetPicker } from "../workspacePresets/WorkspacePresetPicker";
import { useWorkspacePresets } from "../workspacePresets/useWorkspacePresets";
import { PathMentionTypeahead, useCodePathMentions } from "./CodePathMentionPicker";
import { lazyOr } from "../lib/lazyOr";
import {
  PermissionModePicker,
  runningTurnKeepsNarrowerMode,
  threadKeepsFullAccessSandbox,
  threadProviderDriverKind,
} from "./PermissionModePicker";
import { useRegisterComposerModeMenu } from "./composerModeMenu";
import { ThreadGuardrailLevel } from "./GuardrailLevelIndicator";
import { ThreadNativeSetupControl } from "../providers/ThreadNativeSetupControl";
import { useProjectTrustNotice } from "../providers/ProjectTrustNotice";
import type { CodeFileListingClient } from "@octant/client-runtime";
import { useAgentProfileName } from "../agentProfile/AgentProfileNames";
import type { ExtensionProviderFamily } from "@octant/contracts/extensions";
import { providerFamilyForThread } from "../providers/providerFamily";
import { useExtensionDraftSelections } from "../folderless/useExtensionDraftSelections";
import { useServerConnectorReach } from "../folderless/useServerConnectorReach";
import {
  ComposerSlashTypeahead,
  useComposerSlashCommands,
  composerProviderCommands,
} from "../composer/useComposerSlashCommands";
import {
  ComposerAtTypeahead,
  useComposerAtMenu,
  useThreadProviderMentions,
} from "../composer/useComposerAtMenu";
import { useComposerSuggestionInput } from "../composer/useComposerSuggestionInput";
import { ComposerInput, type ComposerInputElement } from "../composer/ComposerInput";
import { useComposerSendKeys } from "../composer/composerSendKey";
import { useQueueComposerKeys } from "../messageQueue/useQueueComposerKeys";

// Only a coordinator's pane has workers whose offers it gathers.
const CoordinatorAutoFixOffers = lazyOr<CoordinatorAutoFixOffersProps>(
  async () => (await import("./CoordinatorAutoFixOffers")).CoordinatorAutoFixOffers,
  () => null,
);

export type CheckoutAttachmentClient = Pick<
  CheckoutThreadClient,
  "putAttachment" | "discardAttachment" | "attachment"
>;

/**
 * Stands in when the host serves no attachment route. Its methods are never
 * called: the composer only offers attaching when a real client is present.
 */
const UNAVAILABLE_ATTACHMENT_CLIENT: CheckoutAttachmentClient = {
  putAttachment: () => Promise.reject(new Error("Attachments are unavailable.")),
  discardAttachment: () => Promise.reject(new Error("Attachments are unavailable.")),
  attachment: () => Promise.reject(new Error("Attachments are unavailable.")),
};

export interface CheckoutWorkspaceProps {
  readonly readOnly?: boolean;
  readonly transfer?:
    | import("../environment/threadMove/usePersonalMove").PersonalMoveControl
    | undefined;
  readonly onOpenReview?: (request?: CodeReviewFileRequest) => void;
  /**
   * Opens a file a reply cited in this thread's Files view. Without it a
   * cited path in a reply stays its text.
   */
  readonly onOpenCitedFile?: (file: CitedFile) => void;
  readonly controller: CheckoutThreadController;
  /**
   * A search hit's provider turn to bring into view once. Earlier pages load
   * until the turn is among them, so the reader lands on it with every newer
   * turn below.
   */
  readonly revealOperationId?: CodeOperationId;
  /** Called once `revealOperationId` is on screen or the thread proves not to hold it; the jump is spent. */
  readonly onTurnRevealed?: () => void;
  /**
   * Set where a paired device shows the thread: it has no window on the host
   * to take dropped files with. Provider cloud sessions are offered when the
   * paired device acts as the host's own person (`actsAsHostPerson`).
   */
  readonly pairedDevice?: boolean;
  /** Whether the paired device acts as the host's own person. */
  readonly actsAsHostPerson?: boolean;
  readonly holdAccessNotice?: CheckoutThreadControllers["holdAccessNotice"];
  readonly providerGroups?: ReadonlyArray<PickerGroup>;
  /**
   * Whether the thread's provider advertises native harness-delegated
   * approvals (Codex `auto_review`, Claude `permissionMode: "auto"`). When
   * false or absent Auto is shown disabled with the reason.
   */
  readonly harnessAutoReviewSupported?: boolean;
  /** Strict as the thread's Project and Settings set it, for a thread that did not choose. */
  readonly strictDefault?: boolean;
  /** Who answers the thread's prompts at Auto, or why nobody can. */
  readonly autoReview?: AutoReview;
  readonly threadId: ThreadId;
  readonly canvasClient?: CanvasClient;
  readonly imageGenerationClient?: ImageGenerationClient;
  readonly imageResults?: ThreadImageResults;
  readonly serviceOfferClient?: ServiceOfferClient;
  readonly imageGenerationProfiles?: ReadonlyArray<ImageGenerationProfileView>;
  /** Lists and reads the thread's kept Browser screenshots. */
  readonly browserAutomationClient?: BrowserAutomationClient;
  /** Lists this thread's ready disposable desktops for per-send Computer destination choice. */
  readonly desktopPaneClient?: Pick<DesktopPaneClient, "request">;
  /** Opens Settings at Providers, where the composer's Set up a provider leads. */
  readonly onOpenSettings?: () => void;
  /** Opens Settings at Connectors, where MCP servers and Project overrides live. */
  readonly onOpenConnectorSettings?: () => void;
  /** Opens Settings at Image generation, where an image profile is added. */
  readonly onOpenImageSettings?: () => void;
  /** Opens the pull-request surface from the checkout bar. Absent hides the control. */
  readonly onCreatePullRequest?: () => void;
  /** Opens this thread's Git tab. */
  readonly onOpenGit?: () => void;
  readonly hostId?: HostId;
  readonly onOpenCanvas?: (card: CanvasThreadReferenceCard) => void;
  /** Told what a hand-off wrote, so the shell can open it beside the transcript. */
  readonly onThreadHandedOff?: (threadId: string, outcome: ThreadHandOffOutcome) => void;
  /** Opens the dock's Canvas tool on this Canvas; a Canvas drawn in the thread offers it. */
  readonly onOpenCanvasInSidebar?: (card: CanvasThreadReferenceCard) => void;
  /** The remote reader opens the same Canvas without a local sidebar. */
  readonly canvasOpenLabel?: string;
  /** The Canvas cards the host lists for this thread, each time they are read. */
  readonly onCanvasReferencesObserved?: (
    threadId: string,
    cards: ReadonlyArray<CanvasThreadReferenceCard>,
  ) => void;
  /**
   * Reach for the host's `#thread` mention surface. Absent on a host that does
   * not serve it, which keeps the picker closed rather than offering threads
   * nothing can resolve.
   */
  readonly threadMentionClient?: ThreadMentionClient;
  /** Lists this checkout's files for `@path` mentions. */
  readonly fileListingClient?: CodeFileListingClient;
  /**
   * Stages pasted or dropped images with the host. Absent on a host that
   * serves no attachment route, which keeps the composer from offering an
   * attachment it could never send.
   */
  readonly attachmentClient?: CheckoutAttachmentClient;
  /** Positions the desktop-owned approval view beside this thread's composer. */
  readonly updateApprovalAnchor?: (bounds: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  }) => Promise<void>;
  readonly cancelApproval?: () => Promise<void>;
  /**
   * Runs the checkpoint restore. Absent on a host that serves no operation
   * route, which keeps the control off the transcript rather than offering an
   * undo nothing could carry out.
   */
  readonly operationClient?: Pick<CheckoutThreadClient, "executeOperation">;
  /** Mints the operation identities a restore needs. */
  readonly nextUuid?: () => string;
  /**
   * Raises the approval a destructive Code operation needs under an
   * approval-deciding posture. Absent when the host cannot raise one, which
   * keeps the restore control hidden on those threads.
   */
  readonly requestApproval?: (
    command: Parameters<CheckoutThreadClient["executeOperation"]>[0],
  ) => Promise<CodeApprovalId | undefined>;
  /**
   * Opens a thread this workspace started. Absent on a host with no tab
   * surface, which keeps the fork control off the transcript rather than
   * creating a thread the user would then have to go looking for.
   */
  readonly onOpenCheckoutThread?: (
    threadId: ThreadId,
    title: string,
    projectId: ThreadWithCheckout["projectId"],
  ) => void;
  /** Starts a new checkout thread in the same Project, such as when this one's provider session cannot be resumed. */
  readonly onNewThreadInProject?: (projectId: ThreadWithCheckout["projectId"]) => void;
  /**
   * A coordinator's proposed workers, shown above the composer with the other
   * prompts that wait for the person's decision. Absent on any other thread.
   */
  readonly projectReport?: ReactNode;
  readonly projectName?: string;
  readonly coordinatorProposals?: ReactNode;
  /**
   * A coordinator's workers' pending approvals and questions, drawn as rows at
   * the end of its transcript. Absent on any other thread.
   */
  readonly coordinatorWorkerAsks?: ReactNode;
  /**
   * A coordinator's workers, drawn at the end of the turn that started them and
   * as a pill above the composer. Absent on any other thread.
   */
  readonly coordinatorWorkers?: CoordinatorWorkersSource;
  readonly serverUrl?: string;
  readonly windowCapability?: string;
  /** The session's port to the host this device acts as the person on, for its secret cards. */
  readonly pairedThreadSecrets?: PairedThreadSecretsPort | undefined;
  /** Imported terminal session history over the paired session; absent builds one from serverUrl. */
  readonly terminalSessionClient?: TerminalSessionClient;
  /** The session's port for one-use credential cards on a paired host. */
  readonly pairedCredentialRequests?: PairedCredentialRequestsPort | undefined;
  /** Client for saved-command credential runs; absent falls back to `serverUrl` + `windowCapability`. */
  readonly commandCredentialsClient?: CommandCredentialsClient | undefined;
  /** Restores the thread's cleaned-up worktree where there is no window capability, over a device's session. */
  readonly worktreePort?: RemoteProductPort;
  readonly messageQueueClient?: ThreadMessageQueueClient;
  readonly codeSessionClient?: CodeSessionClient;
  /** The pull requests the thread waits on; absent builds one from the server address. */
  readonly threadWaitClient?: ThreadWaitClient;
  /** Unified host waits client; absent builds one from the server address. */
  readonly unifiedThreadWaitsClient?: UnifiedThreadWaitsClient;
  readonly extensionClient?: ExtensionClient;
  readonly automationClient?: AutomationClient;
  readonly memoryProposalClient?: ProjectMemoryProposalClient;
}

const NO_PROVIDER_GROUPS: ReadonlyArray<PickerGroup> = [];

/**
 * Conversation-first checkout thread center (design §6.3).
 * Overview/Git/Terminal remain secondary surfaces opened from the thread toolbar.
 */
export function CheckoutWorkspace(props: CheckoutWorkspaceProps) {
  const [lessonSource, setLessonSource] = useState<{
    readonly threadId: string;
    readonly excerpt: string;
  }>();
  const repoLesson = props.serviceOfferClient?.repoLesson;
  const readOnly = props.readOnly === true || props.transfer?.notice !== undefined;
  const archiveRestore = useArchivedThreadRestore();
  const turnSendPreference = useTurnSendPreference();
  const worktreeLaunch = useContext(WorktreeLaunchContext)?.launches.get(props.threadId);
  // The pane header's place for the thread's own menu, as a text thread has.
  const headerActionsPlace = useContext(ThreadHeaderActionsContext);
  const continuation = useContinuationInputPolicy(
    THREAD_ROUTE.checkout,
    String(props.threadId),
    props.serverUrl,
  );
  const view =
    props.controller.activeView?.thread.id === props.threadId
      ? props.controller.activeView
      : undefined;
  const profileName = useAgentProfileName(view?.thread.profileId);
  const forceStop = useDelayedForceStop(
    props.controller.turnStatus === "running" &&
      props.controller.latestProviderTurnOperationId !== undefined
      ? String(props.controller.latestProviderTurnOperationId)
      : undefined,
    (props.providerGroups ?? []).find(
      (group) => String(group.instance.id) === String(view?.thread.providerInstanceId),
    )?.forceStop === "supported",
  );
  // A thread whose checkout is a folder on a server. The host runs only its
  // Octant Harness turns; every control below that would act on a folder of
  // this host (checkpoints, rewind, forks, changed files, path mentions,
  // connectors) is left out, and the host refuses each anyway.
  const serverCheckout = view?.checkout.kind === "remote-root";
  const desktopDestination = useThreadDesktopDestination({
    client: props.desktopPaneClient,
    threadId: String(props.threadId),
    enabled: !readOnly && !serverCheckout,
  });
  const hostAccounts = useHostProviderAccounts();
  const replyDetailLevel = useContext(ReplyDetailContext);
  const serverCheckoutProjects = useServerCodeProjects().projects;
  const serverProject = serverCheckout
    ? serverCodeProjectFor(serverCheckoutProjects, view?.thread.projectId)
    : undefined;
  const displayReady = props.controller.conversationHistory === "loaded";
  // The host removed this thread's worktree folder: the thread keeps its
  // branch, takes no turn, and offers Restore to a window or a device the
  // host's own person paired. An unproved device, or a restricted
  // one, reads the sentence and nothing more.
  const hostWorktreeCleanup = view?.worktreeCleanup;
  const mayRestoreWorktree = props.pairedDevice !== true || props.actsAsHostPerson === true;
  const cloudMachineWakeNotice = useCloudMachineProjectWake({
    project: serverProject,
    autoWake: mayRestoreWorktree && !readOnly,
  });
  const { worktreePort: sessionWorktreePort } = props;
  const worktreeClient = useMemo(
    () =>
      sessionWorktreePort !== undefined
        ? createArchivedWorktreesClient(sessionWorktreePort)
        : props.serverUrl === undefined || props.windowCapability === undefined
          ? undefined
          : createArchivedWorktreesClient({
              baseUrl: props.serverUrl,
              fetch: globalThis.fetch,
              windowCapability: props.windowCapability,
            }),
    [sessionWorktreePort, props.serverUrl, props.windowCapability],
  );
  const [restoringWorktree, setRestoringWorktree] = useState(false);
  const [restoreProblem, setRestoreProblem] = useState<string>();
  // The host said the worktree is back. The notice goes with that answer, not
  // with the view read that follows, which may fail and is read again by the
  // next refresh. The answer belongs to the thread and to the cleanup it
  // answered: another thread never inherits it, a later cleanup of this one
  // shows its notice again, and it clears once the view no longer names one.
  const [restoredAnswer, setRestoredAnswer] = useState<{
    readonly threadId: string;
    readonly standing: typeof hostWorktreeCleanup;
  }>();
  const currentThreadId = useRef(String(props.threadId));
  currentThreadId.current = String(props.threadId);
  useEffect(() => {
    setRestoredAnswer((answer) =>
      answer?.threadId === String(props.threadId) ? answer : undefined,
    );
    setRestoreProblem(undefined);
  }, [props.threadId]);
  useEffect(() => {
    if (hostWorktreeCleanup === undefined) setRestoredAnswer(undefined);
  }, [hostWorktreeCleanup]);
  const worktreeRestored =
    restoredAnswer?.threadId === String(props.threadId) &&
    restoredAnswer.standing === hostWorktreeCleanup;
  const worktreeCleanup = worktreeRestored ? undefined : hostWorktreeCleanup;
  async function restoreWorktree(): Promise<void> {
    if (worktreeClient === undefined || restoringWorktree) return;
    const askedThread = String(props.threadId);
    const askedStanding = hostWorktreeCleanup;
    setRestoringWorktree(true);
    setRestoreProblem(undefined);
    try {
      const result = await worktreeClient.restore(props.threadId);
      // Another window may have restored it first: it is back all the same.
      if (result.kind === "cleaned-up-worktree-restored" || result.reason === "not-cleaned-up") {
        // Not if the person has moved to another thread meanwhile.
        if (currentThreadId.current === askedThread) {
          setRestoredAnswer({ threadId: askedThread, standing: askedStanding });
        }
      } else {
        setRestoreProblem(result.message);
      }
    } catch {
      setRestoreProblem("The worktree could not be restored.");
    } finally {
      setRestoringWorktree(false);
    }
    // A view that does not load now is read again by the next refresh; the
    // notice is already gone with the host's answer.
    await props.controller.reloadThreadView(props.threadId).catch(() => undefined);
  }
  const revealOperationId = props.revealOperationId;
  const continuedMessage = useContext(ContinuedMessageContext);
  // A message handoff distinguishes the prompt from its reply. A fork's
  // inherited rows belong to its source thread, which a hit never names.
  const revealKey =
    revealOperationId === undefined
      ? undefined
      : props.controller.conversation.find(
          (message) =>
            message.sourceThreadId === undefined &&
            (!continuedMessage || continuedMessage.role === message.role) &&
            message.operationId !== undefined &&
            String(message.operationId) === String(revealOperationId),
        )?.id;
  const earlierConversation = props.controller.earlierConversation;
  const loadEarlierConversation = props.controller.loadEarlierConversation;
  const onTurnRevealed = props.onTurnRevealed;
  const ownTurnsExhausted = props.controller.conversation.some(
    (message) => message.sourceThreadId !== undefined,
  );
  useEffect(() => {
    if (revealOperationId === undefined || !displayReady || revealKey !== undefined) return;
    // The hit is older than the loaded run: walk back a page at a time so the
    // run stays contiguous with the newest turns. Once nothing of the thread's
    // own is left (a fork's source turns start loading), the thread no longer
    // holds the turn; a failed page leaves the reader at the newest turns.
    if (
      earlierConversation === undefined ||
      earlierConversation === "none-left" ||
      earlierConversation === "failed" ||
      ownTurnsExhausted
    ) {
      onTurnRevealed?.();
      return;
    }
    if (earlierConversation === "idle") loadEarlierConversation();
  }, [
    displayReady,
    earlierConversation,
    loadEarlierConversation,
    onTurnRevealed,
    ownTurnsExhausted,
    revealKey,
    revealOperationId,
  ]);
  const firstPromptInFlight = props.controller.firstPromptInFlight;
  // A thread whose first prompt is on its way is not empty: asking the host
  // for scaffolds and workspace presets there fetched offers nobody could use.
  const emptyConversation =
    props.controller.conversationHistory === "loaded" &&
    props.controller.conversation.length === 0 &&
    firstPromptInFlight === undefined;
  const plan = useThreadPlan()?.plan;
  // The board observation is the host's changed-file evidence. Ask only when
  // the plan surface will render it: a thread with no plan has nowhere to put
  // the count, and querying every open conversation would rescan every worktree.
  const changedFiles = useObservedChangedFiles({
    client: props.controller.client,
    enabled:
      displayReady &&
      view !== undefined &&
      !serverCheckout &&
      plan != null &&
      plan.status !== "withdrawn",
    projectId: view?.thread.projectId,
    threadId: props.threadId,
  });
  const [draft, setDraft] = useState(props.controller.pendingDraft);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const suggestionInput = useComposerSuggestionInput(draft, (text) => {
    draftRevisionRef.current += 1;
    setDraft(text);
    props.controller.setPendingDraft?.(text, text.length);
  });
  // Auto-fix holds its wake back while the person composes here. The host
  // keeps a note for a minute, so one every fifteen seconds is enough.
  const composerActivityAtRef = useRef(0);
  const checkoutThreadClient = props.controller.client;
  useEffect(() => {
    if (draft.trim() === "" || checkoutThreadClient?.noteComposerActivity === undefined) return;
    const now = Date.now();
    if (now - composerActivityAtRef.current < 15_000) return;
    composerActivityAtRef.current = now;
    // A pause hint must never disturb typing, so even a synchronous throw is
    // kept out of the render.
    const threadId = props.threadId;
    void Promise.resolve()
      .then(() => checkoutThreadClient.noteComposerActivity?.(threadId))
      .catch(() => undefined);
  }, [checkoutThreadClient, draft, props.threadId]);
  // A compaction a person asked for holds Send; one a rule started takes the
  // message into the queue, which sends it when the compaction ends.
  const compactionSend = useComposerCompactionSend();
  const returnCompaction = useComposerReturnCompaction();
  // A checkout turn keeps the operation id its sender chose, which is how a turn
  // an outside agent sent is named for that agent. A fork's inherited turns,
  // however many forks back, are named under the thread that ran them.
  const senderOf = useTurnSenders();
  const messageSender = useCallback(
    (message: CheckoutConversationMessage): MessageSender | undefined =>
      message.role !== "user" || message.delivery !== undefined
        ? undefined
        : senderOf(
            message.sender,
            String(message.sourceThreadId ?? props.threadId),
            message.operationId === undefined ? undefined : String(message.operationId),
            message.text,
          ),
    [props.threadId, senderOf],
  );
  const outlinePreview = useCallback(
    (messages: ReadonlyArray<CheckoutConversationMessage>, index: number) =>
      checkoutTurnPreview(messages, index, messageSender),
    [messageSender],
  );
  // User edits are counted separately from the internal clear performed when
  // an acknowledged message leaves the composer, so an async mention lookup cannot
  // erase a newer draft typed while that lookup is pending.
  const draftRevisionRef = useRef(0);
  const providerFamily: ExtensionProviderFamily | undefined = providerFamilyForThread(
    props.providerGroups,
    view?.thread.providerInstanceId,
  );
  // A thread on a server is offered only connectors reached over an address.
  const serverReach = useServerConnectorReach(props.extensionClient, serverCheckout);
  const extensionDraft = useExtensionDraftSelections({
    ...(props.extensionClient === undefined ? {} : { client: props.extensionClient }),
    ...(serverReach === undefined ? {} : { serverReach }),
    mode: THREAD_ROUTE.checkout,
    projectId: view?.thread.projectId ?? null,
    threadId: view === undefined ? props.threadId : view.thread.id,
    ...(providerFamily === undefined ? {} : { providerFamily }),
  });
  const [babysitThread, setBabysitThread] = useState<ThreadId>();
  const pullRequestReceipts = useMemo(() => new Map<string, string>(), [props.threadId]);
  const [openedWorkers] = useState(() => new Set<string>());
  const canBabysit =
    view?.thread.lifecycle === "active" &&
    !serverCheckout &&
    checkoutThreadClient?.queryProjectPullRequestSwitches !== undefined &&
    checkoutThreadClient.setProjectPullRequestAutoFix !== undefined;
  const providerMentions = useThreadProviderMentions(props.providerGroups, {
    kind: "thread",
    mode: THREAD_ROUTE.checkout,
    threadId: String(props.threadId),
    projectId: view?.thread.projectId,
    providerInstanceId: view?.thread.providerInstanceId,
    executionPolicy: view?.thread.executionPolicy,
  });
  const slash = useComposerSlashCommands({
    threadCommands: canBabysit
      ? [
          {
            id: "babysit-pr",
            title: "Babysit a pull request…",
            rankedTitle: "babysit",
            detail: "Fix a linked pull or merge request until it meets your conditions",
            keywords: ["pr-babysit", "checks", "review", "merge"],
            group: "Actions",
            action: { kind: "run", run: () => setBabysitThread(props.threadId) },
          },
        ]
      : [],
    textarea: () => textareaRef.current,
    draft,
    onDraftChange: (next) => {
      draftRevisionRef.current += 1;
      setDraft(next);
      props.controller.setPendingDraft?.(next);
    },
    onResolveExtensionReference: extensionDraft.resolveReference,
    provider: composerProviderCommands(props.providerGroups, view?.thread.providerInstanceId),
    providerMentions,
    serverReach,
  });
  const activeThreadKeyRef = useRef(String(props.threadId));
  activeThreadKeyRef.current = String(props.threadId);
  const activeOriginRef = useRef(followUpOriginKey(props.hostId, String(props.threadId)));
  activeOriginRef.current = followUpOriginKey(props.hostId, String(props.threadId));
  const [providerChanging, setProviderChanging] = useState(false);
  const [deliveryChanging, setDeliveryChanging] = useState(false);
  const [confirmArtifacts, setConfirmArtifacts] = useState(false);
  const optionSave = useRef<{ saving: boolean; queued: ProviderModelOptionValues | undefined }>({
    saving: false,
    queued: undefined,
  });
  const threadVersionRef = useRef<AggregateVersion | undefined>(undefined);
  const [accessChanging, setAccessChanging] = useState(false);
  const textareaRef = useRef<ComposerInputElement>(null);
  const stashSubmission = useRef<ComposerStashSubmission>(undefined);
  const typedScope = threadDraftScope(THREAD_ROUTE.checkout, String(props.threadId));
  const artifactStep = useArtifactCommandStep(
    {
      mode: THREAD_ROUTE.checkout,
      threadId: props.threadId,
      projectId: view?.thread.projectId ?? null,
    },
    typedScope,
  );
  useEffect(() => {
    const update = props.updateApprovalAnchor;
    const activeView = view;
    if (update === undefined || activeView === undefined) return;
    let disposed = false;
    let frame: number | undefined;
    let lastBounds:
      | { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
      | undefined;
    const syncNow = () => {
      frame = undefined;
      if (disposed) return;
      const composer = textareaRef.current?.closest<HTMLElement>(".thread-composer");
      if (composer === undefined || composer === null) return;
      const bounds = boundsInsideViewport(
        composer.getBoundingClientRect(),
        window.innerWidth,
        window.innerHeight,
      );
      if (
        lastBounds !== undefined &&
        lastBounds.x === bounds.x &&
        lastBounds.y === bounds.y &&
        lastBounds.width === bounds.width &&
        lastBounds.height === bounds.height
      ) {
        return;
      }
      lastBounds = bounds;
      void update(bounds).catch(() => undefined);
    };
    const scheduleSync = () => {
      if (disposed || frame !== undefined) return;
      frame = requestAnimationFrame(syncNow);
    };
    const onScroll = (event: Event) => {
      const composer = textareaRef.current?.closest<HTMLElement>(".thread-composer");
      if (composer === undefined || composer === null) return;
      // Only scroll containers enclosing the composer can move its viewport bounds.
      if (event.target instanceof Node && !event.target.contains(composer)) return;
      scheduleSync();
    };
    const resize = new ResizeObserver(scheduleSync);
    const composer = textareaRef.current?.closest<HTMLElement>(".thread-composer");
    if (composer !== undefined && composer !== null) {
      observeComposerPlacement(composer, resize);
    }
    window.addEventListener("resize", scheduleSync);
    window.addEventListener("scroll", onScroll, true);
    syncNow();
    return () => {
      disposed = true;
      if (frame !== undefined) cancelAnimationFrame(frame);
      resize.disconnect();
      window.removeEventListener("resize", scheduleSync);
      window.removeEventListener("scroll", onScroll, true);
      const cancel = props.cancelApproval;
      if (cancel !== undefined) void cancel().catch(() => undefined);
    };
  }, [props.cancelApproval, props.updateApprovalAnchor, view?.thread.id, view?.thread.projectId]);
  const [confirmingRestore, setConfirmingRestore] = useState<{
    readonly messageId: string;
    readonly anchorId: string;
  }>();
  const [checkpointDraft, setCheckpointDraft] = useState<
    { readonly messageId: string; readonly kind: "mark" | "restore" } | undefined
  >();
  const checkpoints = useThreadCheckpoints({
    enabled: displayReady && !serverCheckout && props.controller.conversation.length > 0,
    threadId: String(props.threadId),
    ...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl }),
    ...(props.windowCapability === undefined ? {} : { windowCapability: props.windowCapability }),
  });
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const scaffolds = useScaffoldCatalog({
    enabled: emptyConversation && !serverCheckout,
    threadId: String(props.threadId),
    checkoutId: String(view?.checkout.id ?? ""),
    ...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl }),
    ...(props.windowCapability === undefined ? {} : { windowCapability: props.windowCapability }),
  });
  // The preset needs the checkout the thread is bound to. A thread without one
  // yet has nothing to arrange around, so the picker offers nothing.
  const presets = useWorkspacePresets({
    enabled: emptyConversation && !serverCheckout,
    threadId: props.threadId,
    ...(view === undefined ? {} : { checkoutId: view.checkout.id }),
    ...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl }),
    ...(props.windowCapability === undefined ? {} : { windowCapability: props.windowCapability }),
  });
  const [restoring, setRestoring] = useState(false);
  const [restoreMessage, setRestoreMessage] = useState<string>();
  // The way back from the last restore is the controller's, not this
  // component's: switching tabs unmounts this surface, and a handle held here
  // would take the only reachable copy of the overwritten state with it.
  const restoreUndo = props.controller.restoreUndo;
  const setRestoreUndo = props.controller.noteRestoreUndo;
  const [forking, setForking] = useState(false);
  const [forkMessage, setForkMessage] = useState<string>();
  // The rewind the person opened: the first turn it removes, that turn's own
  // message (which returns to the composer), and what the host previewed.
  const [rewind, setRewind] = useState<{
    readonly fromOperationId: NonNullable<CheckoutConversationMessage["operationId"]>;
    /** Absent when the person did not write the message, so nothing returns. */
    readonly prompt: string | undefined;
    readonly removedTurns?: number;
    readonly files: RewindFilesPreview;
    readonly rollback?: "native" | "handoff";
    readonly busy: boolean;
    readonly message?: string;
  }>();
  const [merging, setMerging] = useState(false);
  const [mergeMessage, setMergeMessage] = useState<string>();
  // A send refused before the host saw it explains itself beside the composer,
  // since no turn exists to carry a reason.
  const [sendNotice, setSendNotice] = useState<string>();
  // Save to Project answers beside the composer, as Work does in its thread:
  // the saved path on success, and the host's reason when it did not save.
  const [imageSaveMessage, setImageSaveMessage] = useState<string>();
  // A save that finishes after the person moved to another thread must not
  // print its path or failure under that thread.
  const imageSaveThreadKey = useRef(String(props.threadId));

  useEffect(() => {
    setDraft(props.controller.pendingDraft);
  }, [props.controller.pendingDraft, props.threadId]);
  // Pasting or dropping a picture uploads it now and keeps only its id. The
  // turn names ids, so the host sends the provider bytes it accepted itself.
  const attachments = useCheckoutAttachments({
    client: props.attachmentClient ?? UNAVAILABLE_ATTACHMENT_CLIENT,
    hostId: props.hostId,
    threadId: props.attachmentClient === undefined ? undefined : props.threadId,
  });
  const { serverUrl, windowCapability, codeSessionClient } = props;
  const sessionClient = useMemo(
    () =>
      codeSessionClient ??
      (serverUrl === undefined || windowCapability === undefined
        ? undefined
        : createCodeSessionClient({ serverUrl, windowCapability })),
    [codeSessionClient, serverUrl, windowCapability],
  );
  const { threadWaitClient, unifiedThreadWaitsClient: givenUnifiedWaitsClient } = props;
  const waitClient = useMemo(
    () =>
      threadWaitClient ??
      (serverUrl === undefined || windowCapability === undefined
        ? undefined
        : createThreadWaitClient({ serverUrl, windowCapability })),
    [threadWaitClient, serverUrl, windowCapability],
  );
  const unifiedWaitsClient = useMemo(
    () =>
      givenUnifiedWaitsClient ??
      (codeSessionClient === undefined &&
      threadWaitClient === undefined &&
      serverUrl !== undefined &&
      windowCapability !== undefined
        ? createUnifiedThreadWaitsClient({ serverUrl, windowCapability })
        : undefined),
    [givenUnifiedWaitsClient, codeSessionClient, threadWaitClient, serverUrl, windowCapability],
  );
  const sendKeys = useComposerSendKeys();
  const messageQueue = useThreadMessageQueue({
    mode: THREAD_ROUTE.checkout,
    hostId: props.hostId,
    draft: {
      text: draft,
      revision: props.controller.draftRevision ?? draftRevisionRef.current,
      clear: () => {
        setDraft("");
        props.controller.setPendingDraft?.("");
      },
    },
    onRecoveredRefused: createRecoveredRefusalCleanup({
      mode: THREAD_ROUTE.checkout,
      discardAttachment: (threadId, attachmentId) =>
        props.attachmentClient?.discardAttachment(threadId, attachmentId),
    }),
    threadId: String(props.threadId),
    serverUrl: props.serverUrl,
    windowCapability: props.windowCapability,
    client: props.messageQueueClient,
  });
  const queueKeys = useQueueComposerKeys(messageQueue);
  const declineWithReason = async (approvalId: CodeApprovalId, reason: string) => {
    const decline = props.controller.declineProviderApproval;
    if (decline === undefined) return false;
    const threadKey = String(props.threadId);
    const outcome = await decline(approvalId, reason);
    if (outcome === "not-delivered")
      await sendDeclineReasonAsMessage({
        queue: messageQueue,
        mode: THREAD_ROUTE.checkout,
        reason,
        keepInComposer: (text) => {
          if (!mountedRef.current || activeThreadKeyRef.current !== threadKey) return;
          const next = withKeptText(draftRef.current, text);
          draftRevisionRef.current += 1;
          setDraft(next);
          props.controller.setPendingDraft?.(next);
        },
      });
    return outcome !== false;
  };
  const [queuePreparing, setQueuePreparing] = useState(false);
  const queuePreparingRef = useRef(false);
  const [modeMenuOpener, setModeMenuOpener] = useState<(() => void) | undefined>();
  const registerModeMenuOpener = useCallback((open: (() => void) | undefined) => {
    setModeMenuOpener(() => open);
  }, []);
  useRegisterComposerModeMenu(String(props.threadId), modeMenuOpener);

  const composerReady = view !== undefined && props.controller.status !== "disconnected";
  useLayoutEffect(() => {
    if (!composerReady) return;
    applyComposerCaret(
      textareaRef.current,
      props.controller.pendingDraftCaret ?? draft.length,
      draft.length,
    );
  }, [composerReady, props.threadId]);
  useEffect(() => {
    imageSaveThreadKey.current = String(props.threadId);
    setImageSaveMessage(undefined);
  }, [props.threadId]);

  // §8.1: `#` must open the same cross-mode picker here as in Chat. The host
  // owns which threads are mentionable and how much of each transcript rides
  // along; this composer only names them.
  const threadMentions = useThreadMentions({
    ...(props.threadMentionClient === undefined ? {} : { client: props.threadMentionClient }),
    ...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl }),
    ...(props.windowCapability === undefined ? {} : { windowCapability: props.windowCapability }),
    draft,
    readerThreadId: decodeMentionableThreadId(String(props.threadId)),
    trackerThreadId: String(props.threadId),
  });
  const mention = useThreadMentionTypeahead({
    mentions: threadMentions.composer,
    draft,
    onDraftChange: (next, caretIndex) => {
      draftRevisionRef.current += 1;
      setDraft(next);
      props.controller.setPendingDraft?.(next, caretIndex);
    },
    textarea: () => textareaRef.current,
  });
  const threadNotices = useThreadNotices(String(props.threadId));
  const threadDropKey = useComposerThreadDropRegistration({
    enabled: threadMentions.composer !== undefined,
    currentThreadId: String(props.threadId),
    onDraftChange: (next, caretIndex) => {
      draftRevisionRef.current += 1;
      setDraft(next);
      props.controller.setPendingDraft?.(next, caretIndex);
    },
    attachDroppedThread: threadMentions.attachDroppedThread,
  });
  const mentionListId = `checkout-thread-mentions-${String(props.threadId)}`;

  // `@` names a file or folder in the checkout this thread is already bound to.
  // The path travels as ordinary prompt text; the host still decides what the
  // turn may read, so naming a file here reaches nothing on its own.
  const pathMentions = useCodePathMentions({
    ...(props.fileListingClient === undefined ? {} : { client: props.fileListingClient }),
    threadId: props.threadId,
    checkoutId: view?.checkout.id,
    draft,
    onDraftChange: (next, caretIndex) => {
      draftRevisionRef.current += 1;
      setDraft(next);
      props.controller.setPendingDraft?.(next, caretIndex);
    },
    textarea: () => textareaRef.current,
    ...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl }),
    ...(props.windowCapability === undefined ? {} : { windowCapability: props.windowCapability }),
  });
  const pathMentionListId = `code-path-mentions-${String(props.threadId)}`;
  const pathMentionOpen = pathMentions.open && !mention.open;
  const atMenu = useComposerAtMenu({
    agentScope: serverCheckout
      ? undefined
      : { mode: THREAD_ROUTE.checkout, threadId: String(props.threadId) },
    modelGroups: serverCheckout ? undefined : props.providerGroups,
    provider: providerMentions,
    textarea: () => textareaRef.current,
    draft,
    onDraftChange: (next) => {
      draftRevisionRef.current += 1;
      setDraft(next);
      props.controller.setPendingDraft?.(next);
    },
    onResolveExtensionReference: extensionDraft.resolveReference,
    serverReach,
    files: {
      open: pathMentionOpen,
      candidates: pathMentions.candidates,
      choose: pathMentions.choose,
    },
  });
  const peekAbandoned = attachments.peekAbandoned;
  const markDraftStagedDropped = props.controller.markDraftStagedDropped;
  useEffect(() => {
    const abandonedThreadId = String(props.threadId);
    return () => {
      if (peekAbandoned()) {
        markDraftStagedDropped?.(abandonedThreadId);
      }
    };
  }, [markDraftStagedDropped, peekAbandoned, props.threadId]);

  const settledReplyCount = props.controller.conversation.filter(
    (message) =>
      message.role === "assistant" &&
      (message.status === "completed" ||
        message.status === "interrupted" ||
        message.status === "failed"),
  ).length;
  // Read before the early returns below, which would otherwise change the hook
  // order. The transcript draws the inline Canvases and the card list the rest.
  const threadStrict =
    view?.thread.strict ??
    (view?.thread.fullAccessSandbox === true && view.thread.executionPolicy === "full-access"
      ? true
      : props.strictDefault === true);
  const projectTrustNotice = useProjectTrustNotice({
    mode: THREAD_ROUTE.checkout,
    threadId: String(props.threadId),
    projectId: view?.thread.projectId,
    providerInstanceId: view?.thread.providerInstanceId,
    strict: threadStrict,
  });
  const harnessOff = useThreadHarnessOff(
    view?.thread.providerInstanceId,
    !readOnly && view?.thread.lifecycle === "active",
  );
  const threadCanvases = useThreadCanvasCards({
    client: view === undefined ? undefined : props.canvasClient,
    mode: THREAD_ROUTE.checkout,
    threadId: props.threadId,
    projectId: view?.thread.projectId ?? null,
    // A settled reply may have authored a Canvas; re-read the cards so the
    // document appears without reopening the thread.
    refreshKey: settledReplyCount,
    ...(props.onCanvasReferencesObserved === undefined
      ? {}
      : {
          onCardsObserved: (cards: ReadonlyArray<CanvasThreadReferenceCard>) =>
            props.onCanvasReferencesObserved?.(String(props.threadId), cards),
        }),
  });

  // The transcript draws each image after the reply that made it; the list
  // below the transcript shows the rest.
  const threadImages = useGeneratedImageJobs({
    client: view === undefined ? undefined : (props.imageGenerationClient ?? props.imageResults),
    threadKind: "thread.checkout",
    scopeId: decodeImageGenerationScopeId(String(props.threadId)),
  });

  function syncMentions(value: string, caret: number | null) {
    slash.sync(value, caret);
    const choosingComputer = atMenu.sync(value, caret);
    mention.sync(value, caret);
    pathMentions.sync(value, choosingComputer ? null : caret);
  }

  // A model that cannot read images may still take one when Sees images can
  // describe it; the host decides again when the turn starts.
  const seesImages = useSeesImages({
    readsImages:
      view === undefined
        ? undefined
        : boundModelReadsImages(props.providerGroups ?? [], view.thread),
    serverUrl: props.serverUrl,
    windowCapability: props.windowCapability,
    projectId: view === undefined ? undefined : String(view.thread.projectId),
    providerInstanceId: view === undefined ? undefined : String(view.thread.providerInstanceId),
    modelId: view === undefined ? undefined : String(view.thread.modelId),
  });
  const folderDrops = useDroppedFolderMentions({
    scope:
      view === undefined
        ? undefined
        : { mode: THREAD_ROUTE.checkout, threadId: props.threadId, checkoutId: view.checkout.id },
    draft,
    onDraftChange: (text, caret) => {
      setDraft(text);
      props.controller.setPendingDraft?.(text, caret);
    },
    textarea: () => textareaRef.current,
    serverUrl: props.serverUrl,
    windowCapability: props.windowCapability,
    hostId: props.hostId,
    refused: serverCheckout || props.pairedDevice === true,
    onFiles: (files) => void attachFiles(files),
  });
  // A picture marked up in this thread's Browser, or a file dropped on the
  // thread's sidebar row, arrives here and meets the same checks as one
  // dropped on the composer. Offers wait until the thread is read: before
  // that its model is unknown, and a picture would skip the image check. They
  // also wait while the host is asked whether Sees images can describe one.
  useThreadImageOffers(
    view === undefined || seesImages.pending === true
      ? undefined
      : threadImageOfferKey(THREAD_ROUTE.checkout, String(props.threadId)),
    async (file, arrival): Promise<ThreadImageVerdict> => {
      let reason: string | undefined;
      if (props.attachmentClient === undefined) {
        reason = isImageAttachment(file)
          ? "Image attachments are unavailable on this computer."
          : "Attachments are unavailable on this computer.";
        attachments.refuse(reason);
      } else if (seesImages.takesImages === false && isImageAttachment(file)) {
        reason = seesImages.refusal ?? "Choose a vision model to attach images.";
        attachments.refuse(reason);
      } else {
        reason = await attachments.attach([file]);
      }
      if (reason !== undefined) return { status: "refused", reason };
      if (arrival === "live") textareaRef.current?.focus();
      return { status: "accepted" };
    },
  );
  const conversation = props.controller.conversation;
  const turnActivity = props.controller.turnActivity;
  const providerGroups = props.providerGroups ?? NO_PROVIDER_GROUPS;
  // Memoized before the loading/disconnected early returns so keystrokes in
  // the composer do not rescan the conversation or recompute handoff maps.
  const subagentWindows = useMemo(() => codeSubagentWindows(conversation), [conversation]);
  const handoffPlacements = useMemo(
    () => codeHandoffPlacements(conversation, providerGroups, hostAccounts),
    [conversation, providerGroups, hostAccounts],
  );
  const receipts = useThreadFinishedReceipts();
  const loadedOperationIds = useMemo(
    () =>
      new Set(
        conversation.flatMap((message) =>
          message.role === "assistant" && message.operationId !== undefined
            ? [String(message.operationId)]
            : [],
        ),
      ),
    [conversation],
  );
  const latestTasks = useMemo(
    () =>
      latestTurnTasks(
        conversation.flatMap((message) =>
          message.role !== "assistant" || message.operationId === undefined
            ? []
            : [
                {
                  activity: turnActivity.get(String(message.operationId)),
                  running: message.status === "incomplete",
                  startedAt: message.startedAt,
                },
              ],
        ),
      ),
    [conversation, turnActivity],
  );
  usePublishThreadTaskList(String(props.threadId), latestTasks);
  const onOpenCitedFile = props.onOpenCitedFile;
  const fileActions = useMemo(
    () => (onOpenCitedFile === undefined ? undefined : { openCitedFile: onOpenCitedFile }),
    [onOpenCitedFile],
  );
  const composerRecall = useMemo(
    () =>
      promptsToRecall(
        {
          attachments: attachments.staged.length,
          // An upload in progress joins the prompt once it lands.
          uploads: attachments.busy ? 1 : 0,
          receipts: extensionDraft.receipts.length,
        },
        () =>
          sentPromptsNewestFirst(conversation, (message) =>
            message.role === "user" &&
            message.delivery === undefined &&
            (message.sourceThreadId === undefined ||
              String(message.sourceThreadId) === String(props.threadId)) &&
            // Only what the person wrote comes back to their composer.
            messageSender(message) === undefined
              ? { id: String(message.operationId ?? message.id), text: message.text }
              : undefined,
          ),
      ),
    [
      conversation,
      messageSender,
      props.threadId,
      attachments.staged.length,
      attachments.busy,
      extensionDraft.receipts.length,
    ],
  );
  // A scripted workflow run may own a turn that stopped on a usage limit or
  // was cut off by a restart; the person continues it from the run, never with
  // a resume of their own. One read per stopped latest turn: the one this
  // window watched stop, or on reopen the tail turn the journal records as
  // cut off by a restart, which no window was open to watch end.
  const workflowRuns = useWorkflowRunsAccess();
  const latestOperationId = props.controller.latestProviderTurnOperationId;
  const watchedCutOff = props.controller.turnStatus === "interrupted";
  const stoppedOperationId =
    latestOperationId !== undefined &&
    (props.controller.turnUsageLimit !== undefined || watchedCutOff)
      ? latestOperationId
      : props.controller.restartCutOffTurnOperationId;
  const cutOff = watchedCutOff || props.controller.restartCutOffTurnOperationId !== undefined;
  const turnOwner = useWorkflowTurnOwner(
    stoppedOperationId === undefined
      ? undefined
      : {
          mode: THREAD_ROUTE.checkout,
          threadId: String(props.threadId),
          operationId: String(stoppedOperationId),
        },
  );
  const openOwnedRun =
    turnOwner.status === "owned" && workflowRuns !== undefined
      ? () => workflowRuns.openRun({ runId: turnOwner.runId, projectId: turnOwner.projectId })
      : undefined;
  const ownedWorkflow = turnOwner.status === "owned" ? turnOwner.workflow : undefined;
  useThreadRestartOwner(
    turnOwner.status === "loading"
      ? { status: "pending" }
      : openOwnedRun === undefined
        ? undefined
        : { status: "owned", onOpenRun: openOwnedRun },
    turnOwner.status === "owned" ? `owned:${turnOwner.runId}` : turnOwner.status,
  );
  const connectionLost = props.controller.status === "disconnected";
  const anotherComputer = onAnotherComputer(props.hostId) || props.pairedDevice === true;
  const windowSaysConnection = useWindowSaysConnection(anotherComputer);
  const connectionNotice = useThreadConnectionNotice({
    anotherComputer,
    connected: !connectionLost,
    onRetry: props.controller.retry,
  });
  const failure = useDismissibleMessage(props.controller.errorMessage);
  const turnFailure = useDismissibleMessage(props.controller.turnError);
  const access = useDismissibleMessage(props.controller.accessNotice);
  const [signInNotices, setSignInNotices] = useState<ReadonlyArray<ComposerNoticeItem>>([]);
  useDocumentComposer({
    mode: THREAD_ROUTE.checkout,
    threadId: String(props.threadId),
    typedScope,
    input: textareaRef,
    projectId: view?.thread.projectId,
    checkoutId: view?.checkout.id,
    ...(props.controller.officeOpen && { officeOpen: props.controller.officeOpen }),
    reconnecting:
      props.controller.status !== "ready" ||
      !displayReady ||
      props.controller.recoveringTranscript === true,
    canEditOffice:
      view?.checkout.availability === "available" &&
      view.thread.checkoutId === view.checkout.id &&
      view.thread.markedDoneAt === undefined &&
      view.thread.executionPolicy !== "plan" &&
      !(
        (props.controller.turnStatus === "running" || props.controller.turnStatus === "waiting") &&
        conversation.findLast((message) => message.role === "user")?.executionPolicy === "plan"
      ),
    enabled:
      !readOnly &&
      !anotherComputer &&
      !serverCheckout &&
      view?.thread.lifecycle === "active" &&
      view.thread.completedAt === undefined,
    setDraft: (next, caret) => {
      draftRevisionRef.current += 1;
      setDraft(next);
      props.controller.setPendingDraft?.(next, caret);
    },
  });
  const harnessAsk = useThreadHarnessAsk();
  const voiceQueueFollowUpRef = useRef(false);
  const voiceThread = view?.thread;
  // The host stated that this thread's saved provider session cannot be
  // resumed — the observed case is Mistral Vibe's "resume identity does not
  // match this Project" — and the refused turn's operation has already ended.
  // Keyed on the journaled failure category, not on the absence of a request
  // or a limit, which a future provider could park without refusing a resume.
  const parkedTurn =
    props.controller.turnStatus === "waiting" &&
    (props.controller.turnErrorCategory === "stale" ||
      props.controller.turnErrorCategory === "tools-changed");
  const voiceCallThread = useVoiceCallThread(
    useMemo(
      () =>
        checkoutVoiceThread(
          voiceThread,
          props.controller.conversation,
          messageQueue.snapshot,
          parkedTurn,
        ),
      [voiceThread, props.controller.conversation, messageQueue.snapshot, parkedTurn],
    ),
  );
  const voiceThreadOpen =
    !readOnly &&
    !serverCheckout &&
    voiceThread !== undefined &&
    voiceThread.lifecycle === "active" &&
    voiceThread.completedAt === undefined;
  // What holds Send over the message box holds a spoken message too.
  const voiceHeldReason = voiceThreadOpen ? harnessOff : undefined;
  const voiceCanSubmit = voiceThreadOpen && voiceHeldReason === undefined;
  const voiceAgentLabel =
    voiceThread === undefined
      ? "Code agent"
      : providerInstanceLabel(
          props.providerGroups ?? [],
          hostAccounts,
          voiceThread.providerInstanceId,
        ) || "Code agent";
  const voiceIsCoordinator =
    voiceThread?.coordinator === true || props.coordinatorWorkers !== undefined;
  const voiceCallBridge = useMemo<VoiceCallThreadBridge | undefined>(() => {
    if (voiceThread === undefined) return undefined;
    return {
      target: {
        mode: THREAD_ROUTE.checkout,
        threadId: String(props.threadId),
        projectId: String(voiceThread.projectId),
        title: voiceThread.title,
        agentLabel: voiceAgentLabel,
        hostLabel: onAnotherComputer(props.hostId) ? "Remote computer" : "This computer",
      },
      canSubmit: voiceCanSubmit,
      heldReason: voiceHeldReason,
      isCoordinator: voiceIsCoordinator,
      pendingDecisions: props.controller.providerRequests.length,
      thread: voiceCallThread,
      ...(props.onOpenCheckoutThread === undefined
        ? {}
        : {
            onInspectThread: (inspectMode: string, inspectThreadId: string) => {
              if (inspectMode === "code" || inspectMode === THREAD_ROUTE.checkout) {
                props.onOpenCheckoutThread?.(
                  inspectThreadId as typeof props.threadId,
                  "",
                  voiceThread.projectId,
                );
              }
            },
          }),
      submitUtterance: async (_utteranceId, text) => {
        if (!voiceCanSubmit) {
          return {
            ok: false,
            message: voiceHeldReason ?? "This thread cannot accept voice turns right now.",
          };
        }
        const trimmedText = text.trim();
        if (trimmedText.length === 0) {
          return { ok: false, message: "Nothing was heard in that turn." };
        }
        try {
          if (voiceQueueFollowUpRef.current) {
            let messageId: string | undefined;
            const outcome = await messageQueue.enqueue(
              {
                mode: THREAD_ROUTE.checkout,
                prompt: trimmedText,
                attachmentIds: [],
                threadMentionIds: [],
                fileMentionPaths: [],
                extensionSelections: [],
              },
              (queued) => {
                messageId = queued;
              },
              () => undefined,
            );
            return outcome === "accepted"
              ? { ok: true, messageId }
              : { ok: false, message: "Could not queue that spoken turn." };
          }
          const outcome = await sendFollowUpFromOutside(props.controller, trimmedText);
          return outcome.status === "sent"
            ? { ok: true, messageId: outcome.operationId }
            : {
                ok: false,
                message: outcome.message ?? "This thread did not accept that spoken turn.",
              };
        } catch (error) {
          return {
            ok: false,
            message: error instanceof Error ? error.message : "Could not send that spoken turn.",
          };
        }
      },
    };
  }, [
    props.threadId,
    voiceThread,
    voiceAgentLabel,
    props.hostId,
    voiceCanSubmit,
    voiceHeldReason,
    voiceIsCoordinator,
    props.controller,
    props.onOpenCheckoutThread,
    voiceCallThread,
    messageQueue,
  ]);
  useRegisterVoiceCallTarget(voiceCallBridge);

  if (connectionLost && view === undefined) {
    return (
      <section aria-label="Thread conversation" className="checkout-workspace">
        <OctantEmpty
          action={{ label: "Retry", onClick: props.controller.retry }}
          eyebrow="Workspace"
          message={props.controller.errorMessage ?? "The local thread service is unavailable."}
          role="alert"
          state="disconnected"
          title="Connection lost"
        />
      </section>
    );
  }

  if (view === undefined) {
    const unavailable = props.controller.errorCategory;
    return (
      <section aria-label="Thread conversation" className="checkout-workspace">
        <OctantEmpty
          {...(unavailable === undefined
            ? {}
            : { action: { label: "Retry", onClick: props.controller.retry } })}
          eyebrow="Workspace"
          {...(props.controller.errorMessage === undefined
            ? {}
            : { message: props.controller.errorMessage })}
          {...(unavailable === undefined ? {} : { role: "alert" as const })}
          state={unavailable === undefined ? "loading" : "warning"}
          title={
            unavailable !== undefined
              ? "Thread unavailable"
              : props.controller.status === "conflict-reload"
                ? "Reloading thread"
                : "Loading thread"
          }
        />
      </section>
    );
  }

  const { thread } = view;
  threadVersionRef.current = thread.version;
  const trimmed = draft.trim();
  // An archived thread is read here and takes no turn until it is restored.
  // Restore changes its lifecycle alone; a cleaned-up worktree keeps its own
  // Restore worktree, which shows once the thread is back. Restore goes to
  // this window's own host, so another computer's thread shows no button.
  const archived = thread.lifecycle === "archived";
  const restoreArchived = archiveRestore.restore;
  const restoreThread =
    readOnly || onAnotherComputer(props.hostId) || restoreArchived === undefined
      ? undefined
      : () =>
          restoreArchived({
            mode: THREAD_ROUTE.checkout,
            threadId: String(thread.id),
            title: thread.title,
          });
  // A turn parked on a usage limit stops holding the composer once the thread
  // has moved off that account: the host records the released stop on the
  // move, and the queue reads the same record.
  const releasedStop = parkedStopReleased(
    thread,
    props.controller.latestProviderTurnOperationId === undefined
      ? undefined
      : String(props.controller.latestProviderTurnOperationId),
  );
  const busy =
    props.controller.turnStatus === "sending" ||
    props.controller.turnStatus === "running" ||
    (props.controller.turnStatus === "waiting" && !parkedTurn && !releasedStop);
  // What the card above the composer asks, which holds the turn on the person.
  // Of several, the stack shows the first and a later one waits behind it.
  const shownRequest = props.controller.providerRequests.at(0);
  const openAsk =
    shownRequest === undefined
      ? harnessAsk
      : shownRequest.kind === "approval"
        ? "approval"
        : "user-input";
  // A turn whose provider would not go on is over, so it reads as failed; one
  // held by a usage limit waits on nothing the person can click.
  const waitingState =
    openAsk === undefined
      ? THREAD_STATUS_PRESENTATION[parkedTurn ? "failed" : "waiting"]
      : NEEDS_YOU_PRESENTATION;
  const newestMessage = props.controller.conversation.at(-1);
  const waitingLine =
    props.controller.providerRequests.length === 0 &&
    props.controller.turnError !== undefined &&
    // The parked turn's own row in the transcript already says why. Repeated
    // here, a thread with three parked turns read the same sentence four times.
    newestMessage?.text.includes(props.controller.turnError) !== true
      ? `${waitingState.label} · ${props.controller.turnError}`
      : props.controller.providerAnswerRefusal === undefined
        ? waitingState.label
        : `${waitingState.label} · ${props.controller.providerAnswerRefusal}`;
  const heldOn = busy ? openAsk : undefined;
  const followUpRoute: FollowUpRouteInput = {
    activeTurn: busy,
    compactionSend,
    queue: messageQueue,
    turnSendPreference,
  };
  const queueFollowUp = shouldQueueFollowUp(followUpRoute);
  voiceQueueFollowUpRef.current = queueFollowUp;
  const providerTurnOperationId = props.controller.latestProviderTurnOperationId;

  // A waiting turn tells its error in its own status row. A terminal turn is
  // already in the transcript with its reason, so a second notice said the
  // same thing louder; the composer says it for a history the host cannot
  // read, where the retry offer lives, and for a send the host refused before
  // any turn existed to carry the reason. Told there, it stays told, whatever
  // a turn started elsewhere does next.
  const turnErrorToldInTranscript =
    props.controller.turnStatus !== "waiting" &&
    props.controller.turnErrorInTranscript &&
    props.controller.conversationHistory !== "unavailable";
  const turnErrorUnsaid =
    props.controller.turnStatus !== "waiting" &&
    props.controller.turnError !== undefined &&
    !turnErrorToldInTranscript;
  // The resume opt-in rides the ordinary serialized command path; the host
  // re-checks the whole premise before it schedules, so a stale offer here is
  // refused honestly rather than firing on an older turn.
  const scheduleUsageResume =
    providerTurnOperationId === undefined
      ? undefined
      : () =>
          void props.controller.execute({
            kind: THREAD_COMMAND.checkout.scheduleUsageResume,
            threadId: thread.id,
            expectedVersion: thread.version,
            operationId: providerTurnOperationId,
          });
  const cancelUsageResume = () =>
    void props.controller.execute({
      kind: THREAD_COMMAND.checkout.cancelUsageResume,
      threadId: thread.id,
      expectedVersion: thread.version,
    });
  // Shelving until the limit's reset authorizes nothing; the host derives
  // the wake time from the journaled stop the same way the resume offer does.
  const snoozeAtUsageReset =
    providerTurnOperationId === undefined || thread.snooze !== undefined
      ? undefined
      : () =>
          void props.controller.execute({
            kind: THREAD_COMMAND.checkout.snoozeAtUsageReset,
            threadId: thread.id,
            expectedVersion: thread.version,
          });
  // Resume now sends the stopped turn's own prompt again as the person's next
  // turn, the continuation the host would send at the reset, through the
  // ordinary turn admission.
  const stoppedPrompt = stoppedPromptOf(
    props.controller.conversation,
    providerTurnOperationId === undefined ? undefined : String(providerTurnOperationId),
  );
  // A move to another account or model releases the stop, and Resume now
  // would resend the prompt there, so a released stop keeps the strip only
  // while a resume is still scheduled for it, offering Cancel alone: a
  // model-only change leaves that resume armed.
  const currentStop = currentUsageLimitStop(thread, {
    state: props.controller.turnStatus,
    limit: props.controller.turnUsageLimit,
    turnId: providerTurnOperationId === undefined ? undefined : String(providerTurnOperationId),
  });
  const usageLimitNotice =
    currentStop === undefined
      ? undefined
      : usageLimitStripNotice({
          limit: currentStop.limit,
          provider: providerInstanceLabel(
            props.providerGroups ?? [],
            hostAccounts,
            thread.providerInstanceId,
          ),
          usageResume: currentStop.resume,
          ...(turnOwner.status === "loading" ? { ownerPending: true } : {}),
          ...(openOwnedRun !== undefined
            ? {
                onOpenRun: openOwnedRun,
                ...(ownedWorkflow === undefined ? {} : { workflow: ownedWorkflow }),
                ...(readOnly || currentStop.released || thread.snooze !== undefined
                  ? {}
                  : { onSnoozeAtReset: snoozeAtUsageReset }),
              }
            : readOnly
              ? {}
              : currentStop.released
                ? { onCancelResume: cancelUsageResume }
                : {
                    ...(stoppedPrompt === undefined
                      ? {}
                      : {
                          onResumeNow: () =>
                            void resumeStoppedPromptNow(
                              props.controller,
                              stoppedPrompt,
                              thread.executionPolicy,
                            ),
                        }),
                    onScheduleResume: scheduleUsageResume,
                    onCancelResume: cancelUsageResume,
                    onSnoozeAtReset: snoozeAtUsageReset,
                  }),
        });
  // An approval the restart left behind says the same on its own card.
  const workflowCutOffNotice =
    cutOff && harnessAsk !== "approval" && openOwnedRun !== undefined && ownedWorkflow !== undefined
      ? workflowRunNotice({ workflow: ownedWorkflow, onOpenRun: openOwnedRun })
      : undefined;
  // Octant Harness is off, so no message reaches this thread's model. A message
  // that asks to move the thread goes to no model, and an archived thread says
  // only that it is archived.
  const harnessHoldsSend = archived || atMenu.askingToMove ? undefined : harnessOff;
  // The host owns follow-ups while a turn or queue is active, and refuses a
  // turn while the session compacts. Draft editing remains available while
  // the queue's acknowledgment is pending.
  const canSend =
    !archived &&
    harnessHoldsSend === undefined &&
    worktreeCleanup === undefined &&
    trimmed.length > 0 &&
    !attachments.busy &&
    !atMenu.resolving &&
    !slash.resolving &&
    !queuePreparing &&
    canSubmitFollowUpState(followUpRoute);
  // The account must allow Claude artifacts for the thread to choose them; a
  // thread that already chose them can always go back to Canvas.
  const artifactsChoosable =
    thread.lifecycle !== "archived" &&
    props.readOnly !== true &&
    (props.pairedDevice !== true || props.actsAsHostPerson === true) &&
    threadMayChooseArtifacts(providerGroups, thread.providerInstanceId, THREAD_ROUTE.checkout);
  const changeDocumentDelivery = async (documentDelivery: ThreadDocumentDelivery) => {
    if (deliveryChanging) return;
    setDeliveryChanging(true);
    try {
      await props.controller.execute({
        kind: THREAD_COMMAND.checkout.changeDocumentDelivery,
        threadId: thread.id,
        expectedVersion: thread.version,
        documentDelivery,
      });
    } catch {
      // The controller records ordinary command failures; keep this guard so a
      // rejected custom controller never leaves an unhandled rejection.
    } finally {
      setDeliveryChanging(false);
      setConfirmArtifacts(false);
    }
  };
  const messages = conversation;
  const newestReplyId = messages.findLast((message) => message.role === "assistant")?.id;
  // Only a coordinator's worker carries a host move's reason.
  const continuedOnFallback =
    view?.thread.coordinatorThreadId === undefined || view.thread.coordinatorChoice === undefined
      ? undefined
      : continuedOnFallbackPlacement(messages, view.thread.providerHandoff);
  const lastReply = messages.findLast((message) => message.role === "assistant");
  // It ends the turn it belongs to, inside the transcript.
  const pullRequestNotice =
    canBabysit && view ? (
      <ThreadWatchHandoff
        mayStartAutoFix={props.pairedDevice !== true || props.actsAsHostPerson === true}
        onDismissLine={(line) => props.controller.dismissPullRequestOffer(props.threadId, line)}
        key={String(props.threadId)}
        client={checkoutThreadClient}
        projectId={view.thread.projectId}
        receipts={pullRequestReceipts}
        threadId={props.threadId}
        followUp={props.controller.followUps?.get(String(props.threadId))?.followUp}
      />
    ) : null;
  // The host only binds a thread to its provider once a provider session
  // exists, and a completed reply is the renderer's proof of one. A thread
  // whose first turn failed before the provider started has nothing to carry
  // over, so it keeps every provider and can recover on another. Computed in
  // place rather than memoised: this runs after the early returns above,
  // where a hook would change the hook order between renders.
  const hasProviderSession = messages.some(
    (message) => message.role === "assistant" && message.status === "completed",
  );
  const sessionModelGroups = hasProviderSession
    ? startedCheckoutThreadPickerGroups(providerGroups, {
        providerInstanceId: thread.providerInstanceId,
        modelId: thread.modelId,
      })
    : providerGroups;
  const threadModelGroups = serverCheckout
    ? serverCheckoutThreadProviderGroups(sessionModelGroups)
    : sessionModelGroups;
  // The provider the conversation's session lives on is the one the last
  // finished reply came from, or the one a switching turn's journaled handoff
  // opened a session on even if that turn then stopped: the host records the
  // handoff only once the new session is ready. A thread now pointed
  // elsewhere starts a new session on its next message, and the person sees
  // that boundary above the composer before they send, not after.
  const sessionReply = messages.findLast(
    (message) =>
      message.role === "assistant" &&
      (message.status === "completed" || message.handoff !== undefined) &&
      message.providerInstanceId !== undefined,
  );
  const sessionModelGroup = providerGroups.find(
    (group) => String(group.instance.id) === String(sessionReply?.providerInstanceId),
  );
  const inheritedSession = sessionReply?.sourceThreadId !== undefined;
  // A thread moved into its own worktree left its session with the folder it
  // ran in: the host starts a new one from text there, on any account.
  const sessionOnAnotherCheckout =
    sessionReply?.checkoutId !== undefined &&
    String(sessionReply.checkoutId) !== String(thread.checkoutId);
  // The session the next message would take up where it is, on this computer
  // or a server: the thread's own, on this checkout, and not one it was
  // rewound under, which still holds the removed turns. A fork's inherited
  // reply ran in its source's session.
  const continuableSession =
    sessionReply === undefined ||
    inheritedSession ||
    sessionOnAnotherCheckout ||
    props.controller.rewoundAfterSession
      ? undefined
      : { providerInstanceId: sessionReply.providerInstanceId, modelId: sessionReply.modelId };
  // The account whose session a move could copy: that session's, unless it
  // is on a server and so not in this computer's account folders.
  const sessionAccountId = serverCheckout ? undefined : continuableSession?.providerInstanceId;
  const pendingSwitch =
    sessionReply !== undefined &&
    (String(sessionReply.providerInstanceId) !== String(thread.providerInstanceId) ||
      // Another model of the same provider that cannot carry the session on
      // also starts a fresh session with a handoff on the next message.
      (String(sessionReply.modelId) !== String(thread.modelId) &&
        sessionModelGroup?.modelSwitch !== "supported"))
      ? pendingTranscriptHandoff({
          // A fork that has run no turn of its own shows its source's replies:
          // the session they ran in stays with the source, and the fork's
          // first message on another provider or account starts from text.
          kind: inheritedSession ? "fork" : "context-handoff",
          from: {
            providerInstanceId: sessionReply.providerInstanceId,
            modelId: sessionReply.modelId,
          },
          to: thread,
          noSessionCopy: sessionAccountId === undefined,
        })
      : undefined;
  const canvasClient = props.canvasClient;
  const openInSidebar = props.onOpenCanvasInSidebar;
  // A turn's Canvases, drawn above its reply or, with no reply yet, after its last row.
  const turnCanvases = (cards: Parameters<typeof ThreadCanvases>[0]["cards"]) =>
    canvasClient === undefined ? null : (
      <ThreadCanvases
        cards={cards}
        client={canvasClient}
        {...(openInSidebar === undefined ? {} : { onOpen: openInSidebar })}
        {...(props.canvasOpenLabel === undefined ? {} : { openLabel: props.canvasOpenLabel })}
        {...(messageQueue.client === undefined
          ? {}
          : {
              thread: {
                mode: THREAD_ROUTE.checkout,
                threadId: String(props.threadId),
                queueClient: messageQueue.client,
              },
            })}
      />
    );
  const canvasPlacement = placeThreadCanvases(
    threadTurnSpans(
      messages,
      (message) => message.id,
      (message) => (message.role === "user" ? message.at : undefined),
      (message) => message.role === "assistant",
      (message) => message.operationId,
    ),
    threadCanvases.cards,
  );
  const turnSpans = threadTurnSpans(
    messages,
    (message) => message.id,
    (message) => (message.role === "user" ? message.at : undefined),
  );
  const workerGroups =
    props.coordinatorWorkers === undefined
      ? undefined
      : placeWorkerGroups(props.coordinatorWorkers, turnSpans, openedWorkers);
  const isCoordinatorConversation =
    view?.thread.coordinator === true ||
    props.coordinatorWorkers !== undefined ||
    props.projectReport !== undefined;
  const messageIndexById = new Map<string, number>();
  const userByOp = new Map<string, CheckoutConversationMessage>();
  const assistantByOp = new Map<string, CheckoutConversationMessage>();
  for (let i = 0; i < messages.length; i += 1) {
    const m = messages[i];
    if (m === undefined) continue;
    messageIndexById.set(m.id, i);
    if (m.operationId !== undefined) {
      const opKey = String(m.operationId);
      if (m.role === "user") userByOp.set(opKey, m);
      else assistantByOp.set(opKey, m);
    }
  }
  const imagePlacement = placeByTurn(
    turnSpans,
    threadImages.jobs,
    (job) => String(job.createdAt),
    (job) => String(job.id),
  );
  const groupedMessages = groupCoordinatorTranscriptItems(messages, {
    enabled: isCoordinatorConversation && isQuietCoordinatorReplyDetail(replyDetailLevel),
    keyOf: codeMessageKey,
    exchangeIdOf: (m) => (m.operationId === undefined ? undefined : String(m.operationId)),
    isRunning: (m) => m.role === "assistant" && m.status === "incomplete",
    classify: (m) => {
      const opKey = m.operationId === undefined ? undefined : String(m.operationId);
      const turnUser = opKey === undefined ? undefined : userByOp.get(opKey);
      const turnAssistant = opKey === undefined ? undefined : assistantByOp.get(opKey);
      const recorded = opKey === undefined ? undefined : props.controller.turnActivity.get(opKey);
      const isLastTurn = turnAssistant !== undefined && turnAssistant === lastReply;
      const rowIds = [m.id, turnUser?.id, turnAssistant?.id].filter(
        (id): id is string => id !== undefined,
      );
      const hasRefusedMessage =
        recorded?.rows.some((r) => r.kind === "tool" && hasRefusedSentMessages(r.sentMessages)) ??
        false;
      const hasFailure =
        turnAssistant?.status === "failed" ||
        hasRefusedMessage ||
        (recorded?.rows.some(
          (r) =>
            (r.kind === "tool" && r.state === "failed") ||
            (r.kind === "task" && r.state === "failed"),
        ) ??
          false);
      const hasPendingRequest =
        turnAssistant?.status === "waiting" ||
        (recorded?.rows.some((r) => r.kind === "task" && r.state === "waiting") ?? false) ||
        (isLastTurn && props.controller.providerRequests.length > 0);
      const hasSafetyDecision = recorded?.rows.some((r) => r.kind === "review") === true;
      const hasPlanChange =
        (recorded?.rows.some((r) => r.kind === "tool" && isPlanChangeToolName(r.toolName)) ??
          false) ||
        (isLastTurn &&
          props.controller.providerRequests.some(
            (req) => req.kind === "approval" && req.levelChange !== undefined,
          ));
      const hasCredential =
        (recorded?.rows.some((r) => r.kind === "tool" && isCredentialToolName(r.toolName)) ??
          false) ||
        (isLastTurn &&
          props.controller.providerRequests.some(
            (req) => req.kind === "input" && req.secret === true,
          ));
      const hasDeliverable =
        rowIds.some(
          (id) =>
            (canvasPlacement.byRow.get(id)?.length ?? 0) > 0 ||
            (canvasPlacement.beforeReply.get(id)?.length ?? 0) > 0 ||
            (workerGroups?.afterRow(id) !== null && workerGroups?.afterRow(id) !== undefined),
        ) ||
        (recorded?.rows.some(
          (r) =>
            r.kind === "tool" &&
            (r.published !== undefined ||
              r.routine !== undefined ||
              r.canvasPreview !== undefined ||
              r.connectorApp !== undefined),
        ) ??
          false);
      const hasImageResult =
        rowIds.some((id) => (imagePlacement.byRow.get(id)?.length ?? 0) > 0) ||
        (recorded?.rows.some((r) => r.kind === "tool" && isImageResultToolName(r.toolName)) ??
          false);
      const hasDecision =
        turnAssistant !== undefined &&
        turnAssistant.text.trim().length > 0 &&
        parseTurnDecision(turnAssistant.text) !== undefined;
      return classifyCoordinatorTurnVisibility({
        level: replyDetailLevel,
        sender: turnUser?.sender ?? m.sender,
        hasFailure,
        hasRefusedMessage,
        hasPendingRequest,
        hasSafetyDecision,
        hasPlanChange,
        hasCredential,
        hasDeliverable,
        hasImageResult,
        hasDecision,
      });
    },
  });
  const resolvedRevealKey = resolveCoordinatorTranscriptRevealKey(
    groupedMessages,
    codeMessageKey,
    revealKey,
  );
  const resolvedRestorePinKey =
    confirmingRestore === undefined
      ? undefined
      : resolveCoordinatorTranscriptRevealKey(
          groupedMessages,
          codeMessageKey,
          confirmingRestore.anchorId,
        );
  const imageClient = props.imageGenerationClient ?? props.imageResults;
  const imageProfiles = props.imageGenerationProfiles;
  const saveGeneratedImage = (job: ImageJob, artifact: ImageArtifactRecord) => {
    setImageSaveMessage(undefined);
    const startedOn = String(props.threadId);
    const report = (message: string) => {
      if (imageSaveThreadKey.current === startedOn) setImageSaveMessage(message);
    };
    void props.imageGenerationClient
      ?.save({
        jobId: job.id,
        attachmentId: artifact.attachmentId,
        relativePath: `generated/${String(artifact.attachmentId).slice(0, 8)}.png`,
      })
      .then((result) => {
        if (result === undefined) return;
        report(result.status === "saved" ? `Saved ${result.relativePath}.` : result.reason);
      })
      .catch(() => {
        report("The image could not be saved.");
      });
  };
  // Offered once: an answer either way is the thread's journaled choice.
  const artifactsOfferRow = threadArtifactsOfferRow({
    choosable: artifactsChoosable,
    documentDelivery: thread.documentDelivery,
    rowKeys: messages.map((message) => message.id),
    canvasesByRow: canvasesByTurnRow(canvasPlacement),
  });
  // The first prompt can be in flight before this surface reads its journal
  // entry. Keep it visible without adding queued messages to the transcript.
  const awaitedPrompt = messages.length === 0 ? firstPromptInFlight : undefined;
  const firstLoadedUserMessage =
    worktreeLaunch === undefined
      ? undefined
      : messages.find((message) => message.role === "user" && message.sourceThreadId === undefined);
  const firstUserMessage =
    earlierConversation === undefined || earlierConversation === "none-left" || ownTurnsExhausted
      ? firstLoadedUserMessage
      : undefined;
  const launchProgress =
    worktreeLaunch?.target === undefined ? null : (
      <WorktreeLaunchProgress
        key={`worktree:${worktreeLaunch.threadId}`}
        launch={worktreeLaunch}
        firstMessageSent={firstLoadedUserMessage !== undefined}
      />
    );
  const pendingMessage =
    awaitedPrompt === undefined ? null : (
      <article aria-label="Your message" className="checkout-workspace__message turn-user">
        <div className="bubble">
          <TrackerReferenceText asParagraph text={awaitedPrompt} />
        </div>
      </article>
    );
  // An unreachable history is not an empty thread. Treating it as one puts the
  // new-thread copy and the project scaffolds under a banner that says this
  // thread's own turns are missing, and offers to scaffold into a checkout that
  // may already hold work.
  const showEmptyConversation =
    messages.length === 0 && props.controller.conversationHistory === "loaded";
  // Restoring rewrites files on disk, so the control appears only where this
  // thread may change the checkout and the renderer can raise whatever
  // approval the posture demands.
  const mayRestore =
    thread.executionPolicy !== "plan" &&
    props.operationClient !== undefined &&
    props.nextUuid !== undefined &&
    (!decidesCodeEffectsByApproval(thread.executionPolicy) || props.requestApproval !== undefined);
  // A message's restore point is offered only on the checkout it was taken
  // in, which the host checks again before it touches a file. One that
  // recorded no checkout, from before messages named theirs, is not offered:
  // the host trusts it only on a thread whose every turn names this checkout.
  const restoresHere = (message: CheckoutConversationMessage) =>
    message.checkoutId !== undefined &&
    view !== undefined &&
    String(message.checkoutId) === String(view.checkout.id);
  // The question is asked only while the answer would still be taken.
  const restoreTarget =
    confirmingRestore === undefined || readOnly || serverCheckout || !mayRestore
      ? undefined
      : messages.find(
          (message) =>
            message.id === confirmingRestore.messageId &&
            message.checkpoint !== undefined &&
            restoresHere(message),
        );
  const stash: ComposerStashBinding = {
    typedScope,
    link: thread,
    submission: stashSubmission,
    target: {
      location: {
        host: props.hostId ?? "local",
        extensionScope: extensionDraft.scopeKey,
        mode: THREAD_ROUTE.checkout,
        projectId: thread.projectId ?? null,
        composerId: props.threadId,
        threadId: props.threadId,
        binding: view.checkout.id,
      },
      attachmentLimit: props.attachmentClient === undefined ? 0 : MAX_CHECKOUT_TURN_ATTACHMENTS,
      attachmentByteLimit: MAX_CHECKOUT_ATTACHMENT_BYTES,
      readsImages: seesImages.takesImages !== false,
      context: ["file", "thread", "extension", "side-chat", "review", "continuation"],
    },
    draft: {
      text: draft,
      caret:
        textareaRef.current?.selectionStart ?? props.controller.pendingDraftCaret ?? draft.length,
      files: attachments.staged.map((item) => item.file),
      context: [
        ...pathMentions.selectedPaths.map((value) => ({ kind: "file" as const, value })),
        ...threadMentions.chips.map((value) => ({ kind: "thread" as const, value })),
        ...extensionDraft.stagedReceipts.map((value) => ({ kind: "extension" as const, value })),
        ...(props.controller.draftSideChatReturns ?? []).map((value) => ({
          kind: "side-chat" as const,
          value,
        })),
        ...(props.controller.draftReviewFindingReferences ?? []).map((value) => ({
          kind: "review" as const,
          value,
        })),
        ...(props.controller.draftSideChatReturnsInvalid
          ? [{ kind: "side-chat" as const, value: null }]
          : []),
        ...(props.controller.draftReviewFindingReferencesInvalid
          ? [{ kind: "review" as const, value: null }]
          : []),
        ...(continuation.policy === "text-only"
          ? [{ kind: "continuation" as const, value: continuation.policy }]
          : []),
      ],
    },
    unavailable:
      attachments.busy ||
      queuePreparing ||
      messageQueue.busy ||
      messageQueue.uncertain ||
      props.controller.turnStatus === "sending"
        ? "Wait for the current attachment or send to finish."
        : undefined,
    prepare: async (next) => {
      const files = await attachments.prepareDraftFiles(next.files);
      if (files.kind === "refused") return files;
      return {
        ...files,
        apply: () => {
          files.apply();
          pathMentions.clear();
          pathMentions.restore(composerStashContextValues(next, "file"));
          threadMentions.restore(composerStashContextValues(next, "thread"));
          extensionDraft.restore(composerStashContextValues(next, "extension"));
          continuation.change(composerStashContextValues(next, "continuation")[0] ?? "preserve");
          setDraft(next.text);
          if (props.controller.restoreComposerDraft === undefined) {
            props.controller.setPendingDraft(next.text, next.caret);
          } else {
            props.controller.restoreComposerDraft(
              props.threadId,
              recoveredComposerThreadDraft(next),
            );
          }
        },
      };
    },
  };
  // ⌘↩ (Ctrl+↩) sends this one message the opposite way to this client's
  // choice for messages sent while a turn runs.
  /** Whether the host took the message, for a send that goes on to the next thread. */
  async function submitFollowUp(toolCatalogHandoff = false, opposite = false): Promise<boolean> {
    if (props.controller.draftReviewFindingReferencesInvalid) {
      setSendNotice(
        "A saved review reference is unreadable. Clear this draft and prepare the findings again from Review before sending.",
      );
      return false;
    }
    const reviewFindingReferences = props.controller.draftReviewFindingReferences ?? [];
    if (props.controller.draftSideChatReturnsInvalid) {
      setSendNotice(
        "The saved Side Chat reference is unreadable. Clear this draft and return the reply again before sending.",
      );
      return false;
    }
    const sideChatReturns = props.controller.draftSideChatReturns ?? [];
    if (!canSend || queuePreparingRef.current) return false;
    if (!pathMentions.selectedPaths.length && atMenu.reviewMove()) return false;
    const draftRevision = props.controller.draftRevision ?? draftRevisionRef.current;
    // Capture attachment membership and mentions before async preparation
    // (artifact command handling, result-source expansion, or return
    // compaction) so files added mid-preparation stay staged for the next send.
    const captured = attachments.claimForQueue();
    const fileMentionPaths = [...pathMentions.selectedPaths];
    const extensionSelections = extensionDraft.receipts.flatMap((receipt) =>
      receipt.selection === undefined ? [] : [receipt.selection],
    );
    let claimedOwned = true;
    const releaseCaptured = () => {
      if (!claimedOwned) return;
      claimedOwned = false;
      attachments.releaseQueueClaim(captured);
    };
    const acceptCaptured = () => {
      if (!claimedOwned) return;
      claimedOwned = false;
      attachments.acceptQueueClaim(captured);
    };
    // `/deck` and its kin open the thread's artifact, or become a plain
    // request, before anything else reads the draft.
    // A bare command empties the composer at once, and its draft comes back
    // when the thread's artifacts cannot be read.
    const holdOrigin = String(props.threadId);
    const revisionNow = () =>
      props.controller.readDraftRevision?.(holdOrigin) ?? draftRevisionRef.current;
    let cleared: number | undefined;
    let step: Awaited<ReturnType<typeof artifactStep>>;
    let written: string;
    let retireStashRecovery: (() => void) | undefined;
    let onQuoteSend: ReturnType<typeof observeResultQuoteSend>;
    let outgoing: string;
    const originThreadKey = String(props.threadId);
    const originKey = followUpOriginKey(props.hostId, originThreadKey);
    let plan: Awaited<ReturnType<typeof resolveFollowUpSubmission>>;
    try {
      step = await artifactStep(draft, {
        clear: () => {
          draftRevisionRef.current += 1;
          setDraft("");
          props.controller.setPendingDraft?.("");
          cleared = revisionNow();
        },
        restore: () => {
          if (revisionNow() !== cleared) return;
          draftRevisionRef.current += 1;
          setDraft(draft);
          props.controller.setPendingDraft?.(draft);
        },
      });
      if (step.kind === "opened") {
        releaseCaptured();
        return true;
      }
      if (step.kind === "refused") {
        releaseCaptured();
        setSendNotice(step.message);
        return false;
      }
      written = step.text;
      retireStashRecovery = stashSubmission.current?.();
      onQuoteSend = observeResultQuoteSend(typedScope, written);
      outgoing = written.includes(LEGACY_RESULT_REFERENCE_MARK)
        ? await promptWithReadableResultSources(written)
        : written;
      setSendNotice(undefined);
      setImageSaveMessage(undefined);
      // "Compact first" on a thread whose cache has expired: the message waits
      // in the queue, which the host holds until the compaction ends.
      plan = await resolveFollowUpSubmission(followUpRoute, {
        opposite,
        preflightCompaction: async () =>
          (await returnCompaction.beforeSend(messageQueue.available)) === "compacting",
      });
    } catch (error) {
      releaseCaptured();
      throw error;
    }
    if (plan.kind === "blocked") {
      releaseCaptured();
      return false;
    }
    let cancelLinks: CancelStorageLinks;
    const linkCaptured = () =>
      bindStorageFiles(
        captured.map((entry) => entry.file),
        originThreadKey,
        captured.map((entry) => entry.reference.attachmentId),
        thread,
      );
    if (plan.kind === "enqueue") {
      let accepted = false;
      queuePreparingRef.current = true;
      setQueuePreparing(true);
      try {
        const threadMentionIds = await threadMentions.resolveForSend();
        if (!mountedRef.current || activeOriginRef.current !== originKey) {
          releaseCaptured();
          return false;
        }
        const computerUseDestination = desktopDestination.selectionForSend;
        if (captured.length) cancelLinks = await linkCaptured();
        if (cancelLinks && (!mountedRef.current || activeOriginRef.current !== originKey)) {
          releaseCaptured();
          return false;
        }
        await messageQueue.enqueue(
          {
            mode: THREAD_ROUTE.checkout,
            ...(continuation.policy === "text-only"
              ? { contextInputPolicy: continuation.policy }
              : {}),
            prompt: outgoing,
            attachmentIds: captured.map((entry) => entry.reference.attachmentId),
            threadMentionIds,
            ...(sideChatReturns.length === 0 ? {} : { sideChatReturns }),
            ...(reviewFindingReferences.length === 0 ? {} : { reviewFindingReferences }),
            fileMentionPaths,
            extensionSelections,
            ...(computerUseDestination === undefined ? {} : { computerUseDestination }),
            ...typedClaimFor(typedScope, written),
          },
          () => {
            accepted = true;
            retireStashRecovery?.();
            acceptCaptured();
            continuation.reset();
            if (
              canClearFollowUpDraft({
                mounted: mountedRef.current,
                currentOrigin: activeOriginRef.current,
                sentOrigin: originKey,
                currentRevision:
                  props.controller.readDraftRevision?.(originThreadKey) ?? draftRevisionRef.current,
                sentRevision: draftRevision,
              })
            ) {
              setDraft("");
              props.controller.setPendingDraft?.("");
              threadMentions.clear();
              pathMentions.clear();
              extensionDraft.clear();
            }
          },
          () => releaseCaptured(),
          { text: written, revision: draftRevision },
          plan.timing,
        );
      } catch (error) {
        releaseCaptured();
        setSendNotice(
          error instanceof StorageSelectionError
            ? error.message
            : "This message could not be queued. Your draft is kept.",
        );
      } finally {
        if (!accepted && cancelLinks) await cancelLinks();
        queuePreparingRef.current = false;
        if (mountedRef.current) setQueuePreparing(false);
      }
      return accepted;
    }
    // The chips stay until the host accepts the turn: a refused or dropped send
    // must leave the message retryable with the same images, not just its text.
    let sent = false;
    try {
      const threadMentionIds = await threadMentions.resolveForSend();
      if (!mountedRef.current || activeOriginRef.current !== originKey) {
        releaseCaptured();
        return false;
      }
      const sendArguments: Parameters<typeof props.controller.sendFollowUp> = [
        outgoing.trim(),
        threadMentionIds,
        captured.map((entry) => entry.reference),
        fileMentionPaths,
        thread.executionPolicy,
      ];
      if (extensionSelections.length > 0) sendArguments[7] = extensionSelections;
      if (sideChatReturns.length > 0) sendArguments[8] = sideChatReturns;
      if (props.controller.draftRevision !== undefined)
        sendArguments[9] = props.controller.draftRevision;
      if (reviewFindingReferences.length > 0) sendArguments[10] = reviewFindingReferences;
      if (toolCatalogHandoff) sendArguments[11] = true;
      if (continuation.policy === "text-only") sendArguments[12] = continuation.policy;
      if (onQuoteSend !== undefined) sendArguments[14] = onQuoteSend;
      const computerUseDestination = desktopDestination.selectionForSend;
      if (computerUseDestination !== undefined) sendArguments[15] = computerUseDestination;
      if (captured.length) cancelLinks = await linkCaptured();
      if (cancelLinks && (!mountedRef.current || activeOriginRef.current !== originKey)) {
        releaseCaptured();
        return false;
      }
      sent = (await props.controller.sendFollowUp(...sendArguments)) === true;
      if (sent) {
        retireStashRecovery?.();
        continuation.reset();
        acceptCaptured();
        // Only the draft that was sent is cleared: typing during the awaited send
        // bumps the revision, and that newer draft stays. The host keeps the
        // draft per thread and hands it back whenever the composer re-syncs, so
        // the sent message came back into the box until the stored copy was
        // cleared as well.
        if (
          canClearFollowUpDraft({
            mounted: mountedRef.current,
            currentOrigin: activeOriginRef.current,
            sentOrigin: originKey,
            currentRevision:
              props.controller.readDraftRevision?.(originThreadKey) ?? draftRevisionRef.current,
            sentRevision: draftRevision,
          })
        ) {
          setDraft("");
          props.controller.setPendingDraft?.("");
          threadMentions.clear();
          pathMentions.clear();
          extensionDraft.clear();
        }
      } else {
        releaseCaptured();
      }
    } catch (error) {
      releaseCaptured();
      if (error instanceof StorageSelectionError) {
        setSendNotice(error.message);
        return false;
      }
      throw error;
    } finally {
      if (!sent && cancelLinks) await cancelLinks();
    }
    return sent;
  }
  /**
   * Attach dropped, pasted or chosen files. Any file may be attached; an
   * image needs a model that reads images, which the host would otherwise
   * refuse at send, so a picture for one that does not is refused here and
   * every other file still attaches.
   */
  function attachFiles(files: ReadonlyArray<File>): Promise<string | undefined> {
    if (seesImages.takesImages !== false) return attachments.attach(files);
    const others = files.filter((file) => !isImageAttachment(file));
    if (others.length < files.length) {
      attachments.refuse(
        seesImages.refusal ??
          `${handoffEndpointLabel(providerGroups, hostAccounts, thread)} does not support images. Choose a vision model to attach one.`,
      );
    }
    return others.length === 0 ? Promise.resolve(undefined) : attachments.attach(others);
  }
  function attachFromTransfer(items: DataTransfer | null): boolean {
    if (props.attachmentClient === undefined || items === null) return false;
    const files = [...items.files];
    if (files.length === 0) return false;
    void attachFiles(files);
    return true;
  }

  function onKeyDown(event: KeyboardEvent<ComposerInputElement>) {
    if (atMenu.handleKeyDown(event)) return;
    if (slash.handleKeyDown(event)) return;
    if (mention.handleKeyDown(event)) return;
    if (pathMentions.handleKeyDown(event)) return;
    if (suggestionInput.handleSuggestionKey(event)) return;
    if (queueKeys.takeKey(event, connectionLost)) return;
    if (sendKeys.sendsAndGoesNext(event)) {
      event.preventDefault();
      // Only once the host has accepted the message: a refusal keeps the
      // person here with the draft and the refusal shown.
      void submitFollowUp().then((accepted) => {
        if (accepted) openNextWaitingThread();
      });
      return;
    }
    const intent = sendKeys.intentOf(event, draft);
    if (intent === undefined) return;
    event.preventDefault();
    void submitFollowUp(false, intent === "send-other");
  }

  /**
   * Put the checkout's files back the way they were just before this message
   * was sent.
   *
   * The host records what it replaced, so this is reversible; it still asks
   * first, because the files on disk are what the user has been reading.
   */
  async function restoreCheckpoint(message: CheckoutConversationMessage) {
    setConfirmingRestore(undefined);
    await runRestore(message.checkpoint, "Files restored to this point.");
  }

  /**
   * Put the files back the way they were just before the last restore.
   *
   * The host returns what a restore replaced precisely so the overwrite is not
   * final. Undoing is itself a restore, so it runs the same authoritative
   * command and leaves its own undo point behind.
   */
  async function undoRestore() {
    await runRestore(restoreUndo, "The restore was undone.");
  }

  async function runRestore(
    checkpoint: CodeCheckpoint | undefined,
    completedMessage: string,
  ): Promise<void> {
    const client = props.operationClient;
    const nextUuid = props.nextUuid;
    if (checkpoint === undefined || client === undefined || nextUuid === undefined) return;
    if (view === undefined) return;
    const previousUndo = restoreUndo;
    setRestoreMessage(undefined);
    setRestoreUndo(undefined);
    setRestoring(true);
    try {
      const command = {
        kind: "restore-git-checkpoint",
        operationId: nextUuid() as never,
        gitOperationId: nextUuid() as never,
        threadId: view.thread.id,
        checkoutId: view.checkout.id,
        checkpoint,
      } as const;
      if (
        decidesCodeEffectsByApproval(thread.executionPolicy) &&
        (await props.requestApproval?.(command)) === undefined
      ) {
        setRestoreMessage("The files were not restored. Nothing changed.");
        // Nothing ran, so the way back from the last restore still holds.
        setRestoreUndo(previousUndo, command);
        return;
      }
      const result = await client.executeOperation(command);
      if (result.kind === "operation-failed") {
        setRestoreMessage(result.failure.message);
        // A conflict is the host refusing before Git runs, so the point a past
        // restore left behind is still the way back. Other failures include a
        // restore that threw part way, which may have moved files.
        if (result.failure.category === "conflict") setRestoreUndo(previousUndo, command);
      } else if (result.kind === "git-mutation-state" && result.state === "completed") {
        setRestoreMessage(completedMessage);
        // Keeping what the host replaced is what makes the overwrite reversible;
        // dropping it here would strand the only copy of the previous state.
        if (result.undo !== undefined) setRestoreUndo(result.undo, command);
      } else if (result.kind === "git-mutation-state" && result.undo !== undefined) {
        // A failed restore reports the state it replaced, which means it may
        // have moved files before it stopped. Saying "untouched" here would be
        // a guess, and it would bury the only way back.
        setRestoreMessage(`The restore ${result.state}. Some files may already have changed.`);
        setRestoreUndo(result.undo, command);
      } else if (result.kind === "git-mutation-state") {
        if (result.state === "rejected") setRestoreUndo(previousUndo, command);
        setRestoreMessage(
          result.reason === "stale-state"
            ? "The files changed since the restore. Your edits are untouched."
            : `The restore was ${result.state}. The checkout is untouched.`,
        );
      } else setRestoreMessage("The restore did not report a result.");
    } catch {
      // The request did not come back. The host may have applied the restore
      // anyway, so claiming the checkout is untouched would be a guess about
      // the user's files.
      setRestoreMessage("The restore did not report back. Refresh before assuming it did nothing.");
    } finally {
      setRestoring(false);
    }
  }

  /**
   * Start a second thread that continues this conversation from this answer.
   *
   * Nothing here changes: the fork is a new thread on its own worktree and
   * branch, and the original keeps every turn and file it already has. The
   * host decides which files and history the fork starts from, so this only
   * names the point.
   */
  /**
   * Hand this fork's conversation, through this reply, back to the thread it
   * was forked from. Only conversation moves, and only when asked: the
   * source's next message carries it, nothing runs now, and the fork's files
   * reach the source only through Git review.
   */
  async function mergeBackThrough(message: CheckoutConversationMessage) {
    const operationId = message.operationId;
    if (operationId === undefined || view === undefined) return;
    setMergeMessage(undefined);
    setMerging(true);
    try {
      const outcome = await props.controller.mergeForkContext({
        ...(continuation.policy === "text-only" ? { contextInputPolicy: continuation.policy } : {}),
        threadId: view.thread.id,
        throughOperationId: String(operationId),
      });
      setMergeMessage(
        outcome === undefined
          ? (props.controller.lastExecuteError.current?.message ??
              "The conversation could not be merged back.")
          : forkMergeBackOutcomeMessage(outcome),
      );
    } catch {
      setMergeMessage("The conversation could not be merged back.");
    } finally {
      setMerging(false);
    }
  }

  async function forkFrom(message: CheckoutConversationMessage) {
    const operationId = message.operationId;
    if (operationId === undefined || view === undefined) return;
    setForkMessage(undefined);
    setForking(true);
    try {
      const forked = await props.controller.forkThread({
        threadId: message.sourceThreadId ?? view.thread.id,
        throughOperationId: String(operationId),
        title: forkTitle(view.thread.title),
      });
      if (forked === undefined) {
        const reason = props.controller.lastExecuteError.current?.message;
        setForkMessage(`${reason ?? "The thread could not be forked."} This thread is unchanged.`);
        return;
      }
      props.onOpenCheckoutThread?.(forked.id, forked.title, forked.projectId);
    } catch {
      setForkMessage("The thread could not be forked. This thread is unchanged.");
    } finally {
      setForking(false);
    }
  }

  /**
   * Open the rewind question for the turn that starts at `from`, and ask the
   * host what it would change. Nothing changes until the person answers.
   */
  async function openRewind(from: CheckoutConversationMessage) {
    const client = props.operationClient;
    const nextUuid = props.nextUuid;
    const fromOperationId = from.operationId;
    if (client === undefined || nextUuid === undefined || fromOperationId === undefined) return;
    if (view === undefined) return;
    setRewind({
      fromOperationId,
      // Only what the person wrote comes back to their composer.
      prompt:
        from.delivery === undefined && messageSender(from) === undefined ? from.text : undefined,
      files: { kind: "loading" },
      busy: false,
    });
    try {
      const preview = await client.executeOperation({
        kind: "preview-code-rewind",
        operationId: nextUuid() as never,
        threadId: view.thread.id,
        checkoutId: view.checkout.id,
        fromOperationId,
      });
      setRewind((current) => {
        if (current === undefined || current.fromOperationId !== fromOperationId) return current;
        if (preview.kind !== "rewind-preview")
          return {
            ...current,
            files: { kind: "unavailable", reason: "The files could not be compared." },
            message:
              preview.kind === "operation-failed"
                ? preview.failure.message
                : "This thread could not be rewound here.",
          };
        return {
          ...current,
          removedTurns: preview.removedTurns,
          rollback: preview.rollback,
          files:
            preview.files.kind === "changes"
              ? rewindFileChanges(preview.operationId, preview.files)
              : preview.files.kind === "unchanged"
                ? { kind: "unchanged" }
                : {
                    kind: "unavailable",
                    reason:
                      preview.files.detail === "other-checkout"
                        ? REWIND_FILES_FROM_OTHER_CHECKOUT
                        : preview.files.detail === "worktree-set"
                          ? REWIND_FILES_WORKTREE_SET
                          : REWIND_FILES_UNAVAILABLE[preview.files.reason],
                  },
        };
      });
    } catch {
      setRewind((current) =>
        current === undefined
          ? current
          : {
              ...current,
              files: { kind: "unavailable", reason: "The files could not be compared." },
              message: "The rewind could not be previewed. Try again.",
            },
      );
    }
  }

  /**
   * Rewind this thread in place. The host puts files back first and removes
   * the turns only once that worked; the person's message from the first
   * removed turn returns to the composer, which is how a sent message is
   * edited here.
   */
  async function runRewind(scope: RewindScope, fileScope: RewindFileScope) {
    const client = props.operationClient;
    const nextUuid = props.nextUuid;
    const open = rewind;
    if (client === undefined || nextUuid === undefined || open === undefined) return;
    if (view === undefined) return;
    setRewind({ ...open, busy: true });
    const command = {
      kind: THREAD_COMMAND.checkout.rewind,
      operationId: nextUuid() as never,
      threadId: view.thread.id,
      checkoutId: view.checkout.id,
      fromOperationId: open.fromOperationId,
      scope,
      ...(scope !== "conversation" && open.files.kind === "changes"
        ? { previewOperationId: open.files.previewOperationId, fileScope }
        : {}),
      filesOperationId: nextUuid() as never,
      gitOperationId: nextUuid() as never,
    } as const;
    try {
      if (
        scope !== "conversation" &&
        decidesCodeEffectsByApproval(thread.executionPolicy) &&
        (await props.requestApproval?.(command)) === undefined
      ) {
        setRewind({ ...open, busy: false, message: "Nothing was rewound." });
        return;
      }
      const result = await client.executeOperation(command);
      if (result.kind !== "thread-rewound") {
        setRewind({
          ...open,
          busy: false,
          message:
            result.kind === "operation-failed"
              ? result.failure.message
              : "The rewind did not report a result. Refresh before assuming it did nothing.",
        });
        props.controller.refreshConversation();
        return;
      }
      setRewind(undefined);
      // Bound to the thread and checkout the rewind ran on, which the view may
      // have left by the time its result arrives.
      if (result.undo !== undefined) setRestoreUndo(result.undo, command);
      setRestoreMessage(
        result.scope === "files"
          ? "Files were put back to before that message."
          : result.files === "restored"
            ? "Rewound the conversation and put the files back."
            : open.prompt === undefined
              ? "Rewound the conversation."
              : "Rewound the conversation. Your message is back in the composer.",
      );
      if (result.scope !== "files" && open.prompt !== undefined) {
        const next = composerAfterRewind(open.prompt, draft);
        draftRevisionRef.current += 1;
        setDraft(next);
        props.controller.setPendingDraft?.(next, open.prompt.length);
      }
      props.controller.refreshConversation();
    } catch {
      setRewind({
        ...open,
        busy: false,
        message: "The rewind did not report back. Refresh before assuming it did nothing.",
      });
    }
  }

  async function changeMode(next: PermissionMode) {
    props.controller.setAccessNotice(undefined);
    setAccessChanging(true);
    try {
      const access = threadAccessOf(next);
      await props.controller.execute({
        kind: THREAD_COMMAND.checkout.changeAccess,
        threadId: thread.id,
        expectedVersion: thread.version,
        executionPolicy: access.executionPolicy,
        permissionPersistence: thread.permissionPersistence,
        autoApprove: access.autoApprove,
      });
    } finally {
      setAccessChanging(false);
    }
  }

  async function changeStrict(strict: boolean | "inherit") {
    props.controller.setAccessNotice(undefined);
    setAccessChanging(true);
    try {
      await props.controller.execute({
        kind: THREAD_COMMAND.checkout.changeAccess,
        threadId: thread.id,
        expectedVersion: thread.version,
        executionPolicy: thread.executionPolicy,
        permissionPersistence: thread.permissionPersistence,
        strict: strict === "inherit" ? null : strict,
      });
    } finally {
      setAccessChanging(false);
    }
  }

  async function changeProvider(selection: {
    readonly providerInstanceId: typeof thread.providerInstanceId;
    readonly modelId: typeof thread.modelId;
    readonly modelOptionValues?: ProviderModelOptionValues;
  }) {
    if (
      selection.providerInstanceId === thread.providerInstanceId &&
      selection.modelId === thread.modelId
    ) {
      return;
    }
    setProviderChanging(true);
    try {
      await props.controller.execute({
        kind: THREAD_COMMAND.checkout.changeProvider,
        threadId: thread.id,
        expectedVersion: thread.version,
        providerInstanceId: selection.providerInstanceId,
        modelId: selection.modelId,
        ...(selection.modelOptionValues === undefined
          ? {}
          : { modelOptionValues: selection.modelOptionValues }),
      });
    } finally {
      setProviderChanging(false);
    }
  }

  /** Save the thread's choice of its agents' model under the newest version seen. */
  async function changeHelperModel(helperModel: ThreadWithCheckout["helperModel"]) {
    await props.controller.execute({
      kind: THREAD_COMMAND.checkout.setHelperModel,
      threadId: thread.id,
      expectedVersion: threadVersionRef.current ?? thread.version,
      ...(helperModel === undefined ? {} : { helperModel }),
    });
  }
  // A coordinator and a worker keep no choice of their own: their agents
  // follow model roles. The window reads a designated planner as a
  // coordinator from the navigation, as its proposal cards do.
  const agentsChoice =
    thread.coordinator === true ||
    thread.coordinatorThreadId !== undefined ||
    props.coordinatorWorkers !== undefined ||
    props.controller.navigation?.some(
      (item) => String(item.threadId) === String(thread.id) && item.coordinator === true,
    ) === true
      ? undefined
      : { choice: thread.helperModel, onChange: changeHelperModel };

  // A reasoning change keeps the model, so it neither dims the picker nor
  // announces a provider check; the picker already shows the new level.
  // Clicks that land while one is saving collapse into the latest level, sent
  // against the version the previous save returned, so a quick run of clicks
  // never races itself into a stale-version refusal.
  async function changeModelOptions(modelOptionValues: ProviderModelOptionValues) {
    const save = optionSave.current;
    save.queued = modelOptionValues;
    if (save.saving) return;
    save.saving = true;
    let expectedVersion = thread.version;
    try {
      while (save.queued !== undefined) {
        const next = save.queued;
        save.queued = undefined;
        const result = await props.controller.execute({
          kind: THREAD_COMMAND.checkout.changeProvider,
          threadId: thread.id,
          expectedVersion,
          providerInstanceId: thread.providerInstanceId,
          modelId: thread.modelId,
          modelOptionValues: next,
        });
        // A refused or stale save comes back without a thread; a queued level
        // then goes out against the newest version this view has seen.
        expectedVersion =
          result?.kind === "thread-updated"
            ? result.thread.version
            : (threadVersionRef.current ?? expectedVersion);
      }
    } finally {
      save.saving = false;
    }
  }

  const historyUnreadable = props.controller.conversationHistory === "unavailable";
  // A refused send sets both messages from one failure, so it is said once.
  const paneNotices: ReadonlyArray<ComposerNoticeItem> = [
    ...(connectionNotice === undefined ? [] : [connectionNotice]),
    ...(turnErrorUnsaid && turnFailure.message !== undefined
      ? [
          {
            key: "turn-error",
            tone: "danger" as const,
            role: "alert" as const,
            text: turnFailure.message,
            ...(historyUnreadable
              ? {
                  action: (
                    <OctantButton
                      onClick={props.controller.retry}
                      size="sm"
                      type="button"
                      variant="secondary"
                    >
                      Retry
                    </OctantButton>
                  ),
                }
              : { onDismiss: turnFailure.dismiss }),
          },
        ]
      : []),
    ...(thread.lifecycle === "waiting" || thread.lifecycle === "interrupted"
      ? [
          {
            key: "lifecycle",
            tone: "warning" as const,
            text:
              thread.lifecycle === "waiting"
                ? "This thread is waiting for you, or for Octant to recover it."
                : "This thread was interrupted and requires an explicit retry.",
          },
        ]
      : []),
    ...(props.transfer?.forkNotice === undefined
      ? []
      : [{ key: "personal-move-fork", tone: "neutral" as const, text: props.transfer.forkNotice }]),
    ...(props.transfer?.notice === undefined
      ? []
      : [{ key: "personal-move", tone: "neutral" as const, text: props.transfer.notice }]),
    ...(connectionLost ||
    failure.message === undefined ||
    (turnErrorUnsaid && failure.message === props.controller.turnError)
      ? []
      : [
          {
            key: "error",
            tone: "danger" as const,
            role: "alert" as const,
            text: failure.message,
            onDismiss: failure.dismiss,
          },
        ]),
    ...(cloudMachineWakeNotice === undefined ? [] : [cloudMachineWakeNotice]),
    ...threadNotices,
  ];

  const sideChatNotice = sideChatDraftNotice({
    count: props.controller.draftSideChatReturns?.length ?? 0,
    invalid: props.controller.draftSideChatReturnsInvalid === true,
    onClear: () => {
      setDraft("");
      props.controller.setPendingDraft?.("");
    },
  });

  return (
    <ThreadTranscriptScope
      thread={{ mode: THREAD_ROUTE.checkout, threadId: String(props.threadId) }}
    >
      <ThreadConnectionLostContext value={connectionLost}>
        <section
          aria-label="Thread conversation"
          className="checkout-workspace"
          {...(connectionLost && windowSaysConnection ? { "data-connection-lost": "true" } : {})}
        >
          {/* In the pane's header where one is drawn; where none is (a Zen
              card), the button keeps this row above the transcript, as in a
              thread without a folder. */}
          {readOnly ? null : (
            <div className="conversation-workspace__thread-actions thread-column">
              <ThreadHeaderActionsMenu
                mode={THREAD_ROUTE.checkout}
                threadId={String(props.threadId)}
                title={view.thread.title}
                {...(headerActionsPlace === undefined ? {} : { triggerPlace: headerActionsPlace })}
                {...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl })}
                {...(props.windowCapability === undefined
                  ? {}
                  : { windowCapability: props.windowCapability })}
                {...(props.onOpenCanvas === undefined ? {} : { onOpenCanvas: props.onOpenCanvas })}
                {...(props.onThreadHandedOff === undefined
                  ? {}
                  : {
                      onHandedOff: (outcome: ThreadHandOffOutcome) =>
                        props.onThreadHandedOff?.(String(props.threadId), outcome),
                    })}
              />
            </div>
          )}
          {/* No identity header. The title repeated the pane's own grip, the
            lifecycle badge said "Active" on nearly every thread, the branch is
            the Environment summary's fact, and follow-up is the thread row's
            right-click menu. Live subagents sit in the composer's tray, and the
            guardrail level in force is the first row of the thread's info panel
            above the composer. */}

          {props.controller.turnStatus === "waiting" ? (
            props.controller.turnUsageLimit === undefined &&
            (readOnly || props.controller.turnErrorCategory !== "tools-changed") &&
            // The parked turn's own header says the same word; with nothing to
            // add here, "Waiting" stood twice.
            !(
              newestMessage?.role === "assistant" &&
              newestMessage.status === "waiting" &&
              waitingLine === waitingState.label &&
              !(parkedTurn && props.onNewThreadInProject !== undefined)
            ) ? (
              <div className="checkout-workspace__waiting thread-column" role="status">
                <StatusMark state={waitingState} />
                <span>{waitingLine}</span>
                {parkedTurn && props.onNewThreadInProject !== undefined ? (
                  <OctantButton
                    onClick={() => props.onNewThreadInProject?.(thread.projectId)}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    New thread in this Project
                  </OctantButton>
                ) : null}
              </div>
            ) : // A parked turn whose stop is a usage limit or a changed tool
            // catalogue is told once, by the record below and the composer's
            // own notice; the generic waiting row has nothing honest to add.
            null
          ) : null}

          {/* A turn that ended is static text in the transcript, which is not
              announced, and no pill says it: this says its reason aloud once. */}
          <div aria-live="polite" className="sr-only">
            {turnErrorToldInTranscript ? props.controller.turnError : null}
          </div>

          {/* The transcript row repeats the failure's own sentence; only this
          one-line record carries what the provider reported about the limit
          itself — its kind and any reset time. The ways on live in the
          composer's notice while the stop is current. */}
          {props.controller.turnUsageLimit === undefined ? null : (
            <div className="thread-column">
              <UsageLimitNotice
                limit={props.controller.turnUsageLimit}
                provider={handoffEndpointLabel(providerGroups, hostAccounts, thread)}
                {...(thread.usageResume === undefined ||
                String(thread.usageResume.record.turnId) !== String(providerTurnOperationId)
                  ? {}
                  : { usageResume: thread.usageResume })}
              />
            </div>
          )}

          {messages.length === 0 && pendingMessage === null && props.projectReport !== undefined ? (
            <TranscriptWindow
              ariaLabel="Project conversation"
              className="checkout-workspace__conversation transcript-scroll"
              items={[]}
              itemKey={String}
              renderItem={() => null}
              emptyContentKey={String(props.threadId)}
              restoreKey={String(props.threadId)}
              align="start"
              role="log"
              trail={
                <div className="checkout-workspace__transcript thread-column">
                  {props.controller.conversationHistory === "loading" ? (
                    <OctantEmpty state="loading" title="Loading conversation" />
                  ) : (
                    <div className="welcome__heading code-project-empty-hero">
                      <WelcomeHeading
                        {...(props.projectName === undefined
                          ? {}
                          : { projectName: props.projectName })}
                      />
                    </div>
                  )}
                  {props.projectReport}
                </div>
              }
            />
          ) : messages.length === 0 && pendingMessage === null ? (
            <div
              className="checkout-workspace__conversation transcript-scroll"
              role="log"
              aria-live="polite"
            >
              <div className="checkout-workspace__transcript checkout-workspace__transcript--empty thread-column">
                {props.controller.conversationHistory === "loading" ? (
                  <OctantEmpty state="loading" title="Loading conversation" />
                ) : readOnly ? (
                  <OctantEmpty state="neutral" title="No messages yet" />
                ) : showEmptyConversation ? (
                  <>
                    {/* A thread on an empty checkout has nothing to talk about yet.
                    Offering the curated scaffolds here, and only here, keeps the
                    choice next to the moment it matters. */}
                    <EmptyThreadStart title={thread.title}>
                      {presets.available ? (
                        <WorkspacePresetPicker
                          busy={presets.busy}
                          {...(presets.message === undefined ? {} : { message: presets.message })}
                          onApply={(preset) => void presets.apply(preset)}
                          presets={presets.presets}
                          skills={presets.skills}
                        />
                      ) : null}
                      {scaffolds.available ? (
                        <ScaffoldPicker
                          busy={scaffolds.busy}
                          entries={scaffolds.entries}
                          {...(scaffolds.lastRun === undefined
                            ? {}
                            : { lastRun: scaffolds.lastRun })}
                          {...(scaffolds.message === undefined
                            ? {}
                            : { message: scaffolds.message })}
                          onStart={(entry, directoryName) => {
                            void scaffolds.start(entry, directoryName);
                          }}
                          runnable={scaffolds.runnable}
                        />
                      ) : null}
                    </EmptyThreadStart>
                  </>
                ) : null}
                {launchProgress}
              </div>
            </div>
          ) : (
            <SelectionThreadScope
              mode={THREAD_ROUTE.checkout}
              {...(readOnly
                ? {}
                : {
                    onAddToThread: (text, source) => {
                      void loadComposerQuoteTools().then(({ appendComposerQuote }) => {
                        // The prompt as it stands once the quote code has loaded.
                        const next = appendComposerQuote(
                          textareaRef.current?.value ?? draft,
                          {
                            source: source?.label ?? REPLY_QUOTE_SOURCE,
                            text,
                            comment: "",
                          },
                          { threadId: typedScope, result: source },
                        );
                        draftRevisionRef.current += 1;
                        setDraft(next);
                        props.controller.setPendingDraft?.(next, next.length);
                        textareaRef.current?.focus();
                      });
                    },
                  })}
              projectId={view?.thread.projectId}
            >
              <CoordinatorTranscriptContext.Provider value={isCoordinatorConversation}>
                <TranscriptWindow
                  trail={
                    <>
                      {pendingMessage}
                      {firstUserMessage === undefined ? launchProgress : null}
                      <CredentialRequestResults
                        key={String(props.threadId)}
                        threadId={String(props.threadId)}
                        serverUrl={props.serverUrl}
                        windowCapability={props.windowCapability}
                        paired={props.pairedCredentialRequests}
                      />
                      {!serverCheckout ? (
                        <ProjectHookResultsPanel
                          key={`hooks-${String(props.threadId)}`}
                          mode={THREAD_ROUTE.checkout}
                          threadId={String(props.threadId)}
                          client={checkoutThreadClient}
                          readOnly={readOnly}
                        />
                      ) : null}
                      <ThreadSecretResults
                        key={`secrets-${String(props.threadId)}`}
                        threadId={String(props.threadId)}
                        serverUrl={props.serverUrl}
                        windowCapability={props.windowCapability}
                        paired={props.pairedThreadSecrets}
                      />
                      {workerGroups?.atEnd}
                      {props.coordinatorWorkerAsks}
                      {props.coordinatorWorkers === undefined || !canBabysit || readOnly ? null : (
                        <CoordinatorAutoFixOffers
                          client={checkoutThreadClient}
                          conversationAt={messages.at(-1)?.id}
                          key={`auto-fix-${String(props.threadId)}`}
                          mayStartAutoFix={
                            props.pairedDevice !== true || props.actsAsHostPerson === true
                          }
                          onDismissLine={props.controller.dismissPullRequestOffer}
                          onOpenWorker={props.coordinatorWorkers.onOpenWorker}
                          // Automatic fixes follow who started the thread.
                          workers={props.coordinatorWorkers.rows.filter(
                            (row) => row.directed !== true,
                          )}
                        />
                      )}
                      {props.projectReport}
                    </>
                  }
                  className="checkout-workspace__conversation transcript-scroll"
                  estimateSize={96}
                  gap={20}
                  compactionSubject={threadCompactionSubject(
                    "thread.checkout",
                    String(props.threadId),
                  )}
                  itemAt={(entry: CoordinatorTranscriptEntry<CheckoutConversationMessage>) => {
                    const target = entry.kind === "item" ? entry.item : entry.items[0];
                    return target === undefined ? undefined : messageHappenedAt(target);
                  }}
                  itemKey={(entry: CoordinatorTranscriptEntry<CheckoutConversationMessage>) =>
                    entry.kind === "item" ? codeMessageKey(entry.item) : entry.key
                  }
                  awaitingRefresh={props.controller.conversationHistory === "loading"}
                  items={groupedMessages}
                  outlineMarks={(entry: CoordinatorTranscriptEntry<CheckoutConversationMessage>) =>
                    entry.kind === "item" && opensCheckoutTurn(entry.item)
                  }
                  outlinePreview={(
                    entries: ReadonlyArray<CoordinatorTranscriptEntry<CheckoutConversationMessage>>,
                    index: number,
                  ) => {
                    const entry = entries[index];
                    if (entry?.kind === "item") {
                      return outlinePreview(messages, messageIndexById.get(entry.item.id) ?? 0);
                    }
                    return { prompt: entry?.label ?? "" };
                  }}
                  loadResultRow={() => {
                    if (earlierConversation === "idle") loadEarlierConversation();
                    return earlierConversation === "idle" || earlierConversation === "loading";
                  }}
                  key={String(props.threadId)}
                  {...(resolvedRevealKey === undefined ? {} : { revealKey: resolvedRevealKey })}
                  hostFind={{
                    mode: THREAD_ROUTE.checkout,
                    threadId: String(props.threadId),
                    loadedTurns: loadedOperationIds,
                  }}
                  {...(onTurnRevealed === undefined ? {} : { onRevealed: () => onTurnRevealed() })}
                  listClassName="checkout-workspace__transcript thread-column"
                  {...(resolvedRestorePinKey === undefined
                    ? {}
                    : { pinnedKeys: [resolvedRestorePinKey] })}
                  lead={
                    <>
                      <PersonalMoveHistory transfer={props.transfer} />
                      <ImportedTerminalHistory
                        threadId={String(props.threadId)}
                        {...(props.terminalSessionClient === undefined
                          ? {}
                          : { client: props.terminalSessionClient })}
                        {...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl })}
                        {...(props.windowCapability === undefined
                          ? {}
                          : { windowCapability: props.windowCapability })}
                      />
                      {props.controller.earlierConversation === undefined ? null : (
                        <LoadEarlierMessages
                          onLoad={props.controller.loadEarlierConversation}
                          state={props.controller.earlierConversation}
                        />
                      )}
                    </>
                  }
                  {...(canvasClient === undefined &&
                  (imageClient === undefined || imageProfiles === undefined) &&
                  workerGroups === undefined
                    ? {}
                    : {
                        afterItem: (
                          entry: CoordinatorTranscriptEntry<CheckoutConversationMessage>,
                        ) => {
                          const rowMessages = entry.kind === "item" ? [entry.item] : entry.items;
                          const workerAfter = rowMessages.flatMap((message) => {
                            const node = workerGroups?.afterRow(message.id);
                            return node === null || node === undefined
                              ? []
                              : [<Fragment key={message.id}>{node}</Fragment>];
                          });
                          const canvases = rowMessages.flatMap(
                            (message) => canvasPlacement.byRow.get(message.id) ?? [],
                          );
                          const placedImages = rowMessages.flatMap(
                            (message) => imagePlacement.byRow.get(message.id) ?? [],
                          );
                          const showArtifactsOffer = rowMessages.some(
                            (message) => message.id === artifactsOfferRow,
                          );
                          if (
                            entry.kind === "routine-group" &&
                            workerAfter.length === 0 &&
                            canvases.length === 0 &&
                            placedImages.length === 0 &&
                            !showArtifactsOffer
                          ) {
                            return null;
                          }
                          return (
                            <>
                              {workerAfter}
                              {turnCanvases(canvases.length > 0 ? canvases : undefined)}
                              {imageClient === undefined || imageProfiles === undefined ? null : (
                                <GeneratedImageJobs
                                  canSaveToProject
                                  client={imageClient}
                                  jobs={placedImages}
                                  label="Images from this turn"
                                  onAttach={(file) => attachments.attach([file])}
                                  onEnqueued={threadImages.refresh}
                                  onSaveToProject={saveGeneratedImage}
                                  profiles={imageProfiles}
                                  scopeId={decodeImageGenerationScopeId(String(props.threadId))}
                                  threadKind="thread.checkout"
                                />
                              )}
                              {showArtifactsOffer ? (
                                <ThreadArtifactsOffer
                                  onChoose={(choice) => void changeDocumentDelivery(choice)}
                                  pending={deliveryChanging}
                                />
                              ) : null}
                            </>
                          );
                        },
                      })}
                  renderItem={(entry, entryIndex) => {
                    const renderSingleMessage = (
                      message: CheckoutConversationMessage,
                      index: number,
                    ) => {
                      const previousAssistant = previousAssistantMessage(messages, index);
                      // Rewinding from a person's message removes its turn; from a
                      // reply, the turns after it. Inherited turns are the source's.
                      const rewindFrom =
                        message.sourceThreadId !== undefined || message.operationId === undefined
                          ? undefined
                          : message.role === "user"
                            ? message
                            : nextOwnUserMessage(messages, index);
                      const forkPoint = message.role === "assistant" ? message : previousAssistant;
                      const handoffEntry = handoffPlacements.get(message.id);
                      const recorded =
                        message.role === "assistant" && message.operationId !== undefined
                          ? props.controller.turnActivity.get(String(message.operationId))
                          : undefined;
                      const split = recorded === undefined ? undefined : splitTurnTasks(recorded);
                      const activity = split?.activity;
                      const liveCommand =
                        message.role === "assistant" && message.status === "incomplete"
                          ? runningCommand(activity, message.startedAt)
                          : undefined;
                      const stepsOperationId = message.operationId;
                      // An inherited turn's steps are journaled under the thread it came
                      // from; read through the fork, the host does not find the turn.
                      const stepsThreadId = message.sourceThreadId ?? thread.id;
                      const loadAllSteps =
                        activity?.truncated === true &&
                        stepsOperationId !== undefined &&
                        checkoutThreadClient?.turnSteps !== undefined
                          ? () =>
                              readAllCheckoutTurnSteps(
                                checkoutThreadClient,
                                stepsThreadId,
                                stepsOperationId,
                                activity,
                              )
                          : undefined;
                      const turnTasks = split?.tasks ?? [];
                      const markedCheckpoint =
                        message.operationId === undefined
                          ? undefined
                          : checkpoints.byAnchor.get(String(message.operationId));
                      const turnUserMessage =
                        message.role === "assistant" && message.operationId !== undefined
                          ? messages.find(
                              (candidate) =>
                                candidate.role === "user" &&
                                candidate.operationId !== undefined &&
                                String(candidate.operationId) === String(message.operationId),
                            )
                          : undefined;
                      const turnId =
                        message.role === "assistant" && message.operationId !== undefined
                          ? String(message.operationId)
                          : undefined;
                      const reports =
                        turnId === undefined
                          ? []
                          : finishedReceiptsAfterTurn(receipts, {
                              turnId,
                              last: message === lastReply,
                              loadedTurnIds: loadedOperationIds,
                            });
                      const proof =
                        turnId !== undefined && message.status === "completed" && reports.length > 0
                          ? matchingTurnProof(
                              reports,
                              turnId,
                              message.changedFiles,
                              message.reviewPreview,
                            )
                          : undefined;
                      const canUndoTurnFiles =
                        !readOnly &&
                        !serverCheckout &&
                        turnUserMessage !== undefined &&
                        turnUserMessage.sourceThreadId === undefined &&
                        turnUserMessage.checkpoint !== undefined &&
                        restoresHere(turnUserMessage) &&
                        mayRestore;
                      const gallery =
                        message.attachments === undefined &&
                        message.describedImages === undefined ? null : (
                          <>
                            {message.attachments === undefined ? null : (
                              <CheckoutAttachmentGallery
                                attachments={message.attachments}
                                {...(props.attachmentClient === undefined
                                  ? {}
                                  : { client: props.attachmentClient })}
                                threadId={message.sourceThreadId ?? props.threadId}
                              />
                            )}
                            <DescribedImagesNote
                              className="checkout-workspace__handoff"
                              images={message.describedImages}
                            />
                          </>
                        );
                      // The journaled delivery mark — not the prompt's wording — says
                      // this turn is the host's own delivery and not something the
                      // person typed.
                      const delivered =
                        message.role === "user" && message.delivery?.kind === "agent-result";
                      const reportDelivery =
                        message.role === "user" && message.delivery?.kind === "side-task-report";
                      const remoteDelivery =
                        message.role === "user" && message.delivery?.kind === "delegation-result";
                      const questionDelivery =
                        message.role === "user" && message.delivery?.kind === "helper-question";
                      const hostDelivered =
                        delivered || reportDelivery || remoteDelivery || questionDelivery;
                      const sentBy = messageSender(message);
                      const stopped = message.stoppedByPerson === true;
                      const levelChanged = endedForLevelChange({
                        status: message.status,
                        text: message.failureReason ?? message.text,
                      });
                      const replyText = stopped ? withoutPersonStop(message.text) : message.text;
                      // Only the newest turn can stand on the open card; an older
                      // one the host parked waits on nothing the person can answer.
                      const held =
                        message.status === "waiting"
                          ? message.id === newestReplyId
                            ? waitingState
                            : THREAD_STATUS_PRESENTATION.waiting
                          : message.status === "incomplete" && heldOn !== undefined
                            ? NEEDS_YOU_PRESENTATION
                            : undefined;
                      const workedFor =
                        message.role === "assistant" &&
                        message.status === "completed" &&
                        message.startedAt !== undefined &&
                        message.at !== undefined
                          ? turnWorkedFor("completed", message.startedAt, message.at)
                          : undefined;
                      return (
                        <div className="checkout-workspace__row">
                          {handoffEntry === undefined ? null : (
                            <TranscriptHandoff
                              entry={handoffEntry}
                              providerGroups={providerGroups}
                            />
                          )}
                          {message.role === "assistant" &&
                          message.operationId !== undefined &&
                          message.handoff !== undefined &&
                          "inputReceipt" in message.handoff &&
                          message.handoff.inputReceipt !== undefined ? (
                            <ConversationInputs
                              mode={THREAD_ROUTE.checkout}
                              threadId={String(message.sourceThreadId ?? props.threadId)}
                              admissionId={String(message.operationId)}
                              receipt={message.handoff.inputReceipt}
                              serverUrl={props.serverUrl}
                              windowCapability={props.windowCapability}
                            />
                          ) : null}
                          {message.role === "assistant" &&
                          message.strictKept !== undefined &&
                          showsStrictNotice(message.strictKept, previousAssistant?.strictKept) ? (
                            <p className="checkout-workspace__handoff" role="note">
                              {strictKeptSentence(message.strictKept)}
                            </p>
                          ) : null}
                          {message.role === "assistant"
                            ? (message.forkMergeBacks ?? []).map((mergeBack) => (
                                <div
                                  className="checkout-workspace__handoff"
                                  key={`${String(mergeBack.forkThreadId)}:${String(mergeBack.throughOperationId)}`}
                                  role="note"
                                >
                                  {forkMergeBackDisclosure(mergeBack)}
                                  {mergeBack.inputReceipt === undefined ||
                                  message.operationId === undefined ? null : (
                                    <ConversationInputs
                                      mode={THREAD_ROUTE.checkout}
                                      threadId={String(message.sourceThreadId ?? props.threadId)}
                                      admissionId={String(message.operationId)}
                                      receipt={mergeBack.inputReceipt}
                                      serverUrl={props.serverUrl}
                                      windowCapability={props.windowCapability}
                                    />
                                  )}
                                </div>
                              ))
                            : null}
                          <MessageArticle
                            label={
                              delivered
                                ? "Agent results"
                                : reportDelivery
                                  ? "Report from side task"
                                  : remoteDelivery
                                    ? "Results from agents on other members"
                                    : questionDelivery
                                      ? "Questions from agents"
                                      : message.role === "user"
                                        ? "Your message"
                                        : "Assistant message"
                            }
                            sender={sentBy}
                            className={`checkout-workspace__message ${hostDelivered ? "turn-child-result" : sentBy !== undefined ? "turn-sender" : message.role === "user" ? "turn-user" : "turn-agent"}`}
                          >
                            <TurnActionMenu
                              location={
                                message.operationId === undefined ||
                                message.sourceThreadId !== undefined
                                  ? undefined
                                  : {
                                      mode: THREAD_ROUTE.checkout,
                                      threadId: String(props.threadId),
                                      turnId: String(message.operationId),
                                      message: { role: message.role },
                                    }
                              }
                              actions={
                                readOnly
                                  ? []
                                  : checkoutTurnActions({
                                      // A person's message forks through the reply before it.
                                      canFork:
                                        !serverCheckout &&
                                        props.onOpenCheckoutThread !== undefined &&
                                        forkPoint?.operationId !== undefined &&
                                        forkPoint.status === "completed",
                                      canRewind:
                                        rewindFrom !== undefined &&
                                        !busy &&
                                        props.operationClient !== undefined &&
                                        props.nextUuid !== undefined,
                                      // A fork's own finished replies; inherited ones are the source's.
                                      canMergeBack:
                                        !serverCheckout &&
                                        view?.thread.forkedFrom !== undefined &&
                                        message.sourceThreadId === undefined &&
                                        message.role === "assistant" &&
                                        message.operationId !== undefined &&
                                        message.status === "completed",
                                      merging,
                                      canTeach:
                                        repoLesson !== undefined &&
                                        !serverCheckout &&
                                        message.role === "assistant" &&
                                        !hostDelivered &&
                                        message.text.trim().length > 0,
                                      canCheckpoint:
                                        !serverCheckout &&
                                        message.sourceThreadId === undefined &&
                                        message.role === "assistant" &&
                                        message.operationId !== undefined &&
                                        message.status === "completed" &&
                                        checkpoints.available,
                                      canReviewSince:
                                        props.onOpenReview !== undefined &&
                                        !serverCheckout &&
                                        !hostDelivered &&
                                        sentBy === undefined &&
                                        message.sourceThreadId === undefined &&
                                        message.role === "user" &&
                                        message.operationId !== undefined,
                                      canRestoreFiles:
                                        !serverCheckout &&
                                        message.sourceThreadId === undefined &&
                                        message.role === "user" &&
                                        message.checkpoint !== undefined &&
                                        restoresHere(message) &&
                                        mayRestore,
                                      checkpointBusy: checkpoints.busy,
                                      forking,
                                      marked: markedCheckpoint !== undefined,
                                      restoring,
                                    })
                              }
                              onAction={(value) => {
                                if (value === "fork" && forkPoint !== undefined)
                                  void forkFrom(forkPoint);
                                else if (value === "rewind" && rewindFrom !== undefined)
                                  void openRewind(rewindFrom);
                                else if (value === "teach-repo")
                                  setLessonSource({
                                    threadId: String(props.threadId),
                                    excerpt: message.text,
                                  });
                                else if (value === "merge-back") void mergeBackThrough(message);
                                else if (value === "checkpoint-mark") {
                                  setCheckpointDraft({ messageId: message.id, kind: "mark" });
                                } else if (value === "checkpoint-restore") {
                                  setCheckpointDraft({ messageId: message.id, kind: "restore" });
                                } else if (value === "checkpoint-forget") {
                                  if (markedCheckpoint !== undefined)
                                    void checkpoints.forget(markedCheckpoint);
                                } else if (
                                  value === "review-since" &&
                                  message.operationId !== undefined
                                ) {
                                  props.onOpenReview?.({
                                    checkoutId: message.checkoutId,
                                    sinceOperationId: message.operationId,
                                  });
                                } else if (value === "restore-files") {
                                  setRestoreMessage(undefined);
                                  setConfirmingRestore({
                                    messageId: message.id,
                                    anchorId: message.id,
                                  });
                                } else if (value === "copy-references") {
                                  void copyText(message.text);
                                }
                              }}
                              words={
                                message.role === "user"
                                  ? hostDelivered || sentBy !== undefined
                                    ? undefined
                                    : { kind: "prompt", text: message.text }
                                  : FINISHED_OUTCOMES.has(turnHeaderOutcome(message.status))
                                    ? { kind: "note", text: replyText, steps: activity?.rows }
                                    : undefined
                              }
                            >
                              {delivered ? (
                                <ChildResultCards
                                  providerGroups={providerGroups}
                                  rowKey={message.id}
                                  text={message.text}
                                />
                              ) : reportDelivery ? (
                                <SideTaskReportCards text={message.text} />
                              ) : remoteDelivery ? (
                                <RemoteHelperResultCards text={message.text} />
                              ) : questionDelivery ? (
                                <HelperQuestionCards text={message.text} />
                              ) : sentBy !== undefined ? (
                                <SenderMessage
                                  at={message.at}
                                  prompt={message.text}
                                  sender={sentBy}
                                >
                                  {gallery}
                                </SenderMessage>
                              ) : message.role === "user" ? (
                                <>
                                  {/* What the user typed stays exactly as they typed it,
                            in the shared bubble, with the time beneath it. */}
                                  <div className="bubble">
                                    {gallery}
                                    {message.text.length > 0 ? (
                                      <SentMessageText
                                        text={message.text}
                                        threadMentionIds={message.threadMentionIds}
                                        trackerMentions={message.trackerMentions}
                                      />
                                    ) : null}
                                  </div>
                                  {message.at === undefined ? null : (
                                    <TurnTime
                                      at={message.at}
                                      copyValue={message.text}
                                      linkMode={THREAD_ROUTE.checkout}
                                    />
                                  )}
                                </>
                              ) : (
                                <>
                                  <TurnHeader
                                    outcome={
                                      stopped
                                        ? "cancelled"
                                        : levelChanged
                                          ? "completed"
                                          : turnHeaderOutcome(message.status)
                                    }
                                    held={stopped ? undefined : held}
                                    askedByCard={!readOnly && held === NEEDS_YOU_PRESENTATION}
                                    {...(message.startedAt === undefined
                                      ? {}
                                      : { startedAt: message.startedAt })}
                                    step={runningStepTitle(activity)}
                                    {...(message.failureReason === undefined || levelChanged
                                      ? {}
                                      : { reason: message.failureReason })}
                                  />
                                  <TurnLoopStallNotice
                                    {...(message.loopNotice === undefined
                                      ? {}
                                      : { loopNotice: message.loopNotice })}
                                    {...(message.stallNotice === undefined
                                      ? {}
                                      : { stallNotice: message.stallNotice })}
                                    running={
                                      message.status === "incomplete" &&
                                      props.controller.turnStatus === "running"
                                    }
                                    {...(readOnly
                                      ? {}
                                      : {
                                          onStop: () => {
                                            forceStop.requestStop();
                                            void props.controller.cancelTurn();
                                          },
                                        })}
                                  />
                                  {activity?.retrying === undefined ? null : (
                                    <HarnessRetryStatus
                                      events={[
                                        {
                                          kind: "retrying",
                                          attempt: activity.retrying.attempt,
                                          maxAttempts: activity.retrying.maxAttempts,
                                          delayMs: activity.retrying.delayMs,
                                          reason: activity.retrying.reason,
                                          announcedAt: activity.retrying.announcedAt,
                                        },
                                      ]}
                                    />
                                  )}
                                  {gallery}
                                  <TurnActivityRows
                                    // A turn whose subagents left no tool row still
                                    // lists them, at its level.
                                    activity={activity ?? NO_TURN_ACTIVITY}
                                    // The turn's Canvases stand under the call that
                                    // made them, before the words that follow, so a
                                    // summary reads first and the reply adds to it.
                                    made={turnCanvases(canvasPlacement.beforeReply.get(message.id))}
                                    // An assistant reply is markdown: a plan arrives as
                                    // a heading and a numbered list, and rendering it as
                                    // one long line is what made plans unreadable here.
                                    reply={{
                                      text: replyText,
                                      draw: (text) => (
                                        <MarkdownFileActionsContext.Provider value={fileActions}>
                                          <AssistantMessageBody
                                            body={text}
                                            streaming={
                                              message.status === "incomplete" ||
                                              message.status === "waiting"
                                            }
                                          />
                                        </MarkdownFileActionsContext.Provider>
                                      ),
                                    }}
                                    liveCommand={liveCommand}
                                    publishedSnapshotRuntime={(toolCallId) =>
                                      publishedSnapshotRunRuntimeFor(props.canvasClient, {
                                        mode: THREAD_ROUTE.checkout,
                                        threadId: String(thread.id),
                                        toolCallId,
                                      })
                                    }
                                    running={message.status === "incomplete"}
                                    heldOn={heldOn}
                                    settled={
                                      message.status === "completed" ||
                                      message.status === "failed" ||
                                      message.status === "interrupted"
                                    }
                                    {...subagentWindowProp(subagentWindows.get(message.id))}
                                    {...(loadAllSteps === undefined ? {} : { loadAllSteps })}
                                    // A message with no operation has no recorded
                                    // activity, so no row asks under this turn id.
                                    connectorApps={{
                                      client: canvasClient,
                                      mode: THREAD_ROUTE.checkout,
                                      threadId: String(thread.id),
                                      turnId: String(message.operationId),
                                    }}
                                    {...(canvasClient === undefined
                                      ? {}
                                      : {
                                          canvasPreview: (preview: ThreadCanvasPreviewReceipt) => (
                                            <CanvasPreviewMiniature
                                              client={canvasClient}
                                              preview={preview}
                                            />
                                          ),
                                        })}
                                  />
                                  {replyText.length > 0
                                    ? null
                                    : (() => {
                                        const unanswered = unansweredUserTurnNotice({
                                          isCoordinator: isCoordinatorConversation,
                                          sender: turnUserMessage?.sender,
                                          status: message.status,
                                          stoppedByPerson: message.stoppedByPerson,
                                          answerText: replyText,
                                          hasPendingWork:
                                            busy ||
                                            heldOn !== undefined ||
                                            turnTasks.some((t) => t.state !== "completed"),
                                          hasDeliverables:
                                            (canvasPlacement.byRow.get(message.id)?.length ?? 0) >
                                              0 ||
                                            (canvasPlacement.beforeReply.get(message.id)?.length ??
                                              0) > 0 ||
                                            (activity?.rows.some(
                                              (r) =>
                                                r.kind === "tool" &&
                                                (r.published !== undefined ||
                                                  r.routine !== undefined),
                                            ) ??
                                              false),
                                        });
                                        if (unanswered !== undefined) {
                                          return <UnansweredTurnNotice notice={unanswered} />;
                                        }
                                        return (
                                          <p className="oct-activity-line">
                                            {/* The turn's header says what holds it; a second
                                      line here said it again. */}
                                            {busy && heldOn === undefined ? "Thinking…" : ""}
                                          </p>
                                        );
                                      })()}
                                  {message.assistantTruncated === true ? (
                                    <p className="turn-activity__truncated">
                                      This reply was cut short: only its first parts are kept.
                                    </p>
                                  ) : null}
                                  {/* The person's yes ended the turn, so its sentence
                            follows the plan it answers. */}
                                  {levelChanged && message.failureReason !== undefined ? (
                                    <p className="turn-header__reason turn-header__reason--after">
                                      {message.failureReason}
                                    </p>
                                  ) : null}
                                  {turnTasks.length === 0 ? null : (
                                    <ThreadTasksPanel
                                      tasks={{
                                        running: message.status === "incomplete",
                                        tasks: turnTasks,
                                      }}
                                    />
                                  )}
                                  {(message.status === "failed" ||
                                    message.status === "interrupted") &&
                                  !stopped &&
                                  !levelChanged &&
                                  !readOnly &&
                                  message.id === newestReplyId &&
                                  turnUserMessage !== undefined &&
                                  turnUserMessage.delivery === undefined &&
                                  turnUserMessage.promptUnavailable !== true &&
                                  messageSender(turnUserMessage) === undefined ? (
                                    <TurnResendAction
                                      onOpenProviders={
                                        !serverCheckout &&
                                        stoppedByAccount(message.failureReason ?? message.text)
                                          ? props.onOpenSettings
                                          : undefined
                                      }
                                      onResend={() => {
                                        const next = composerAfterRewind(
                                          turnUserMessage.text,
                                          draftRef.current,
                                        );
                                        draftRevisionRef.current += 1;
                                        setDraft(next);
                                        props.controller.setPendingDraft?.(next, next.length);
                                        textareaRef.current?.focus();
                                      }}
                                    />
                                  ) : null}
                                  {/* Only an incomplete turn is live; one held on the
                            person keeps its status in the header. */}
                                  <TurnLiveLine
                                    held={held}
                                    liveCommand={liveCommand}
                                    outcome={turnHeaderOutcome(message.status)}
                                    {...(message.startedAt === undefined
                                      ? {}
                                      : { startedAt: message.startedAt })}
                                    step={runningStepTitle(activity)}
                                  />
                                </>
                              )}
                              {/* After the reply, like Work's: the files are what the turn
                        left behind, read once the answer has been. */}
                              {message.role === "assistant" &&
                              message.reviewPreview !== undefined ? (
                                <CheckoutTurnReviewPreviewCard
                                  proof={proof}
                                  preview={message.reviewPreview}
                                  editedFiles={activity !== undefined && fileEditsIn(activity) > 0}
                                  settled={
                                    message.status !== "incomplete" && message.status !== "waiting"
                                  }
                                  {...(canUndoTurnFiles && turnUserMessage !== undefined
                                    ? {
                                        onUndo: () => {
                                          setRestoreMessage(undefined);
                                          setConfirmingRestore({
                                            messageId: turnUserMessage.id,
                                            anchorId: message.id,
                                          });
                                        },
                                        undoDisabled: restoring,
                                      }
                                    : {})}
                                  {...(props.onOpenReview !== undefined &&
                                  message.operationId !== undefined &&
                                  message.reviewPreview.capture?.checkoutId === view.checkout.id &&
                                  (message.sourceThreadId === undefined ||
                                    message.sourceThreadId === props.threadId)
                                    ? {
                                        onReviewFile: (
                                          path: string,
                                          capture: CheckoutTurnReviewCapture,
                                        ) => {
                                          if (
                                            message.operationId === undefined ||
                                            capture.checkoutId !== view.checkout.id
                                          )
                                            return;
                                          props.onOpenReview?.({
                                            checkoutId: capture.checkoutId,
                                            path,
                                            receiptOperationId: message.operationId,
                                            turnCapture: capture,
                                          });
                                        },
                                      }
                                    : {
                                        reviewUnavailable:
                                          "This captured comparison belongs to another thread or checkout binding. Open its original thread to review it.",
                                      })}
                                />
                              ) : message.role === "assistant" &&
                                message.changedFiles !== undefined ? (
                                <CheckoutTurnChangedFilesCard
                                  proof={proof}
                                  changedFiles={message.changedFiles}
                                  {...(canUndoTurnFiles && turnUserMessage !== undefined
                                    ? {
                                        onUndo: () => {
                                          setRestoreMessage(undefined);
                                          setConfirmingRestore({
                                            messageId: turnUserMessage.id,
                                            anchorId: message.id,
                                          });
                                        },
                                        undoDisabled: restoring,
                                      }
                                    : {})}
                                  {...(props.onOpenReview !== undefined &&
                                  message.operationId !== undefined &&
                                  message.checkoutId !== undefined &&
                                  message.checkoutId === view.checkout.id &&
                                  (message.sourceThreadId === undefined ||
                                    message.sourceThreadId === props.threadId) &&
                                  message.status !== "incomplete" &&
                                  message.status !== "waiting"
                                    ? {
                                        onReviewFile: (
                                          path: string,
                                          fileCheckoutId?: CodeCheckoutId,
                                        ) => {
                                          const targetCheckoutId =
                                            fileCheckoutId ?? message.checkoutId;
                                          if (
                                            targetCheckoutId === undefined ||
                                            message.operationId === undefined
                                          )
                                            return;
                                          props.onOpenReview?.({
                                            checkoutId: targetCheckoutId,
                                            path,
                                            receiptOperationId: message.operationId,
                                          });
                                        },
                                        ...(message.changedFiles.files[0] === undefined
                                          ? {}
                                          : {
                                              onReviewAll: () => {
                                                const firstFile = message.changedFiles?.files[0];
                                                const targetCheckoutId =
                                                  firstFile?.checkoutId ?? message.checkoutId;
                                                if (
                                                  firstFile === undefined ||
                                                  targetCheckoutId === undefined ||
                                                  message.operationId === undefined
                                                )
                                                  return;
                                                props.onOpenReview?.({
                                                  checkoutId: targetCheckoutId,
                                                  path: firstFile.path,
                                                  receiptOperationId: message.operationId,
                                                });
                                              },
                                            }),
                                      }
                                    : {
                                        reviewUnavailable:
                                          message.checkoutId === undefined
                                            ? "This older receipt did not record its checkout. Open the thread’s current Review separately."
                                            : message.sourceThreadId !== undefined &&
                                                message.sourceThreadId !== props.threadId
                                              ? "This receipt belongs to the original source thread. Open that thread to review its files."
                                              : message.checkoutId !== view.checkout.id
                                                ? "This receipt belongs to an earlier checkout, so its files cannot be reviewed here."
                                                : "Review these files after this turn finishes.",
                                      })}
                                />
                              ) : null}
                              {reports.map((report) =>
                                report === proof ? null : (
                                  <FinishedReceiptCard
                                    key={String(report.receipt.receiptId)}
                                    receipt={report}
                                  />
                                ),
                              )}
                              {!readOnly &&
                              (markedCheckpoint !== undefined ||
                                checkpointDraft?.messageId === message.id) &&
                              message.role === "assistant" &&
                              message.operationId !== undefined &&
                              message.status === "completed" &&
                              checkpoints.available ? (
                                <footer className="checkout-workspace__checkpoint">
                                  <ThreadCheckpointControls
                                    busy={checkpoints.busy}
                                    {...(markedCheckpoint === undefined
                                      ? {}
                                      : { checkpoint: markedCheckpoint })}
                                    defaultLabel="Checkpoint"
                                    {...(checkpointDraft?.messageId === message.id
                                      ? { draft: checkpointDraft.kind }
                                      : {})}
                                    onCancelDraft={() => setCheckpointDraft(undefined)}
                                    onMark={(label) => {
                                      const operationId = message.operationId;
                                      if (operationId === undefined || view === undefined) return;
                                      void checkpoints.mark(
                                        {
                                          mode: THREAD_ROUTE.checkout,
                                          threadId: view.thread.id,
                                          operationId,
                                        },
                                        label,
                                      );
                                      setCheckpointDraft(undefined);
                                    }}
                                    onRestore={(title) => {
                                      const activeView = view;
                                      if (
                                        markedCheckpoint === undefined ||
                                        activeView === undefined
                                      )
                                        return;
                                      setCheckpointDraft(undefined);
                                      void (async () => {
                                        const restored = await checkpoints.restore(
                                          markedCheckpoint,
                                          title,
                                        );
                                        // The new thread runs on its own worktree at the
                                        // marked revision; opening it is what makes that
                                        // visible, and this thread is untouched either way.
                                        if (restored?.mode === THREAD_ROUTE.checkout) {
                                          props.onOpenCheckoutThread?.(
                                            restored.threadId,
                                            title,
                                            activeView.thread.projectId,
                                          );
                                        }
                                      })();
                                    }}
                                  />
                                </footer>
                              ) : null}
                              {delivered || message.role !== "assistant" ? null : (
                                <TurnActions
                                  answeredBy={
                                    message.providerInstanceId === undefined ||
                                    message.modelId === undefined
                                      ? undefined
                                      : {
                                          providerInstanceId: message.providerInstanceId,
                                          modelId: message.modelId,
                                        }
                                  }
                                  providerGroups={providerGroups}
                                  workedFor={workedFor}
                                  // A reply that failed live has no journaled update
                                  // time yet; the turn's start is the time it has.
                                  at={message.at ?? message.startedAt}
                                  copyValue={message.text}
                                  forkDisabled={forking}
                                  latest={message === lastReply}
                                  readAloudOrigin={{
                                    id: `code:${String(message.id)}`,
                                    label: thread.title,
                                  }}
                                  onFork={
                                    !readOnly &&
                                    message.operationId !== undefined &&
                                    message.status === "completed" &&
                                    props.onOpenCheckoutThread !== undefined
                                      ? () => void forkFrom(message)
                                      : undefined
                                  }
                                  outcome={turnHeaderOutcome(message.status)}
                                />
                              )}
                            </TurnActionMenu>
                          </MessageArticle>
                          {message === firstUserMessage ? launchProgress : null}
                          <SteeredChildResults
                            rowKey={message.id}
                            providerGroups={providerGroups}
                            steered={message.steeredResults}
                          />
                          <SteeredHelperQuestions steered={message.steeredQuestions} />
                          <SteeredMessages
                            className="checkout-workspace__message"
                            steered={message.steeredMessages}
                          />
                          {message.role === "assistant" && message.operationId !== undefined ? (
                            <SideTaskInline
                              last={message === lastReply}
                              loadedTurnIds={loadedOperationIds}
                              // The host refuses a fork through an operation that is still
                              // incomplete or waiting, whichever reply it is.
                              running={
                                message.status === undefined ||
                                message.status === "incomplete" ||
                                message.status === "waiting"
                              }
                              turnId={String(message.operationId)}
                            />
                          ) : null}
                          {message === lastReply ? pullRequestNotice : null}
                          {continuedOnFallback?.afterId === message.id ? (
                            <OctantSeparatorWithLabel aria-label="Continued on the fallback">
                              Octant moved this thread: {continuedOnFallback.reason}
                            </OctantSeparatorWithLabel>
                          ) : null}
                        </div>
                      );
                    };
                    if (entry.kind === "item") {
                      return renderSingleMessage(
                        entry.item,
                        messageIndexById.get(entry.item.id) ?? entryIndex,
                      );
                    }
                    return (
                      <CoordinatorQuietActivityGroup
                        label={entry.label}
                        revealed={resolvedRevealKey === entry.key}
                        runningCount={entry.runningCount}
                      >
                        {entry.items.map((groupedItem) => (
                          <div key={codeMessageKey(groupedItem)}>
                            {renderSingleMessage(
                              groupedItem,
                              messageIndexById.get(groupedItem.id) ?? 0,
                            )}
                          </div>
                        ))}
                      </CoordinatorQuietActivityGroup>
                    );
                  }}
                  restoreKey={String(props.threadId)}
                  role="region"
                />
              </CoordinatorTranscriptContext.Provider>
            </SelectionThreadScope>
          )}
          {lastReply === undefined ? pullRequestNotice : null}
          <OctantDialogPresence>
            {canBabysit &&
            String(babysitThread) === String(props.threadId) &&
            view !== undefined ? (
              <PullRequestBabysitDialog
                key={props.threadId}
                client={checkoutThreadClient}
                projectId={view.thread.projectId}
                threadId={props.threadId}
                {...(props.onCreatePullRequest === undefined
                  ? {}
                  : { onCreatePullRequest: props.onCreatePullRequest })}
                onClose={() => setBabysitThread(undefined)}
              />
            ) : null}
          </OctantDialogPresence>
          <OctantDialogPresence>
            {restoreTarget === undefined ? null : (
              <OctantConfirmDialog
                confirmLabel="Restore files"
                onCancel={() => setConfirmingRestore(undefined)}
                onConfirm={() => void restoreCheckpoint(restoreTarget)}
                pending={restoring}
                title="Restore files to this point?"
              >
                Every file in this checkout goes back to how it was before this message. That
                replaces later edits, yours and other threads’ too. The conversation stays as it is,
                and you can undo the restore afterwards.
              </OctantConfirmDialog>
            )}
          </OctantDialogPresence>
          <OctantDialogPresence>
            {!readOnly && rewind !== undefined ? (
              <RewindDialog
                busy={rewind?.busy === true}
                files={rewind?.files ?? { kind: "loading" }}
                {...(rewind?.message === undefined ? {} : { message: rewind.message })}
                onClose={() => {
                  if (rewind?.busy !== true) setRewind(undefined);
                }}
                onRewind={(scope, fileScope) => void runRewind(scope, fileScope)}
                open
                returnsMessage={rewind?.prompt !== undefined}
                removedTurns={rewind?.removedTurns}
                {...(rewind?.rollback === undefined ? {} : { rollback: rewind.rollback })}
              />
            ) : null}
          </OctantDialogPresence>

          {props.canvasClient === undefined || view === undefined ? null : (
            <ThreadFoot>
              <CanvasThreadReferenceCardList
                cards={threadCanvases.cards.filter(
                  (card) => !canvasPlacement.placed.has(String(card.canvasId)),
                )}
                error={threadCanvases.error}
                {...(props.onOpenCanvas === undefined ? {} : { onOpen: props.onOpenCanvas })}
              />
            </ThreadFoot>
          )}

          <InlineThreadPlan
            {...(changedFiles === undefined ? {} : { changedFiles })}
            turnRunning={
              props.controller.turnStatus === "sending" || props.controller.turnStatus === "running"
            }
          />
          {!displayReady ||
          imageClient === undefined ||
          props.imageGenerationProfiles === undefined ? null : (
            <ThreadFoot images>
              <GeneratedImageJobs
                canSaveToProject
                client={imageClient}
                jobs={threadImages.jobs.filter((job) => !imagePlacement.placed.has(String(job.id)))}
                onAttach={(file) => attachments.attach([file])}
                onEnqueued={threadImages.refresh}
                onSaveToProject={saveGeneratedImage}
                profiles={props.imageGenerationProfiles}
                scopeId={decodeImageGenerationScopeId(String(thread.id))}
                threadKind="thread.checkout"
              />
            </ThreadFoot>
          )}
          <ThreadFoot>
            {!displayReady || props.browserAutomationClient === undefined ? null : (
              <BrowserCaptureList
                client={props.browserAutomationClient}
                threadId={decodeBrowserThreadId(String(thread.id))}
              />
            )}
            <ThreadVideoClips
              scopeId={decodeImageGenerationScopeId(String(props.threadId))}
              threadKind="thread.checkout"
            />
          </ThreadFoot>
          {/* A server's sign-in is a notice of the composer's, not a card in
              the stack: nothing waits on the answer, and dismissing it asks
              the host nothing. */}
          <McpSignInNotice
            client={readOnly ? undefined : props.extensionClient}
            mode={THREAD_ROUTE.checkout}
            onNotices={setSignInNotices}
            onResolveReference={extensionDraft.resolveReference}
            receipts={extensionDraft.receipts}
            queued={messageQueue.snapshot?.items}
            selections={[]}
            threadId={String(props.threadId)}
            turnActive={busy}
          />
          {/* Every card that asks stands in the one stack above the composer, in
              one order: the provider's own asks, then the tool, sign-in and
              proposal cards. It draws nothing while nothing asks. */}
          <PendingRequests>
            {readOnly || archived
              ? null
              : props.controller.providerRequests.map((request) =>
                  request.kind === "approval" ? (
                    <ProviderApprovalPrompt
                      key={String(request.approvalId)}
                      onAnswer={(decision) =>
                        void props.controller.answerProviderRequest({
                          kind: "approval",
                          approvalId: request.approvalId,
                          decision,
                        })
                      }
                      {...(request.answers?.reason === true &&
                      props.controller.declineProviderApproval !== undefined
                        ? {
                            declineWithReason: (reason: string) =>
                              declineWithReason(request.approvalId, reason),
                          }
                        : {})}
                      {...(request.answers?.session === undefined
                        ? {}
                        : {
                            onAllowForSession: () =>
                              props.controller.answerProviderRequest({
                                kind: "approval",
                                approvalId: request.approvalId,
                                decision: "approved",
                                keepForSession: true,
                              }),
                            sessionOnly: request.answers.session === "only",
                          })}
                      {...(request.canRememberForProject === true
                        ? {
                            onRememberForProject: () =>
                              void props.controller.answerProviderRequest({
                                kind: "approval",
                                approvalId: request.approvalId,
                                decision: "approved",
                                rememberForProject: true,
                              }),
                          }
                        : {})}
                      {...approvalAsk(
                        request.summary,
                        request.answers,
                        approvalCallPreview(props.controller.turnActivity, request.toolCallId),
                      )}
                      {...(request.levelChange === undefined
                        ? {}
                        : {
                            levelChange: {
                              ...request.levelChange,
                              reviewed: thread.autoApprove === true,
                              strict: threadStrict,
                            },
                          })}
                      reason={approvalReason(permissionModeOf(thread))}
                      {...gatedCallKind(
                        approvalCallKind(props.controller.turnActivity, request.toolCallId),
                      )}
                    />
                  ) : (
                    <ProviderQuestionCard
                      key={request.requestId}
                      className="checkout-workspace__provider-request"
                      draftIdentity={{
                        scope: threadDraftScope(THREAD_ROUTE.checkout, String(thread.id)),
                        requestId: request.requestId,
                      }}
                      questionnaire={request.questionnaire}
                      // A refused answer keeps a questionnaire's draft on screen.
                      onAnswer={(response) =>
                        props.controller.answerProviderRequest({
                          kind: "input",
                          requestId: request.requestId,
                          response,
                          ...(request.secret === true ? { secret: true } : {}),
                        })
                      }
                      options={request.options.map((label) => ({ label }))}
                      prompt={request.prompt}
                      secret={request.secret === true}
                    />
                  ),
                )}
            {props.browserAutomationClient === undefined ? null : (
              <TerminalBrowserApprovalPrompt
                client={props.browserAutomationClient}
                threadId={String(thread.id)}
                threadTitle={thread.title}
              />
            )}
            <ThreadSecrets
              key={`secrets-${String(props.threadId)}`}
              threadId={String(props.threadId)}
              serverUrl={props.serverUrl}
              windowCapability={props.windowCapability}
              paired={props.pairedThreadSecrets}
            />
            <CredentialRequests
              key={`credentials-${String(props.threadId)}`}
              threadId={String(props.threadId)}
              serverUrl={props.serverUrl}
              windowCapability={props.windowCapability}
              paired={props.pairedCredentialRequests}
            />
            <ExtensionToolApprovalPrompt
              client={readOnly ? undefined : props.extensionClient}
              threadId={String(props.threadId)}
              turnActive={busy}
            />
            <RoutineProposalPrompt
              client={props.automationClient}
              threadId={String(props.threadId)}
              turnActive={busy}
            />
            <ProjectMemoryProposalPrompt
              client={props.memoryProposalClient}
              threadId={String(props.threadId)}
              turnActive={busy}
            />
            <ConnectorOfferProposalPrompt
              client={readOnly ? undefined : props.extensionClient}
              threadId={String(props.threadId)}
              turnActive={busy}
            />
            {props.coordinatorProposals}
            <ServiceOfferPrompt
              client={props.serviceOfferClient}
              keptIn="project"
              profiles={props.imageGenerationProfiles ?? []}
              scopeId={decodeImageGenerationScopeId(String(props.threadId))}
              threadKind="thread.checkout"
              turnActive={busy}
            />
          </PendingRequests>
          {lessonSource?.threadId !== String(props.threadId) || repoLesson === undefined ? null : (
            <TeachRepoDialog
              client={repoLesson}
              threadKind="thread.checkout"
              scopeId={decodeImageGenerationScopeId(String(props.threadId))}
              excerpt={lessonSource.excerpt}
              onClose={() => setLessonSource(undefined)}
            />
          )}
          {readOnly ? (
            <ComposerNoticePill alone idPrefix="code-read-only" notices={paneNotices} />
          ) : null}
          <ThreadComposer
            readOnly={readOnly}
            stash={readOnly ? undefined : stash}
            {...(pendingSwitch === undefined || providerChanging || busy
              ? {}
              : { pendingHandoff: { entry: pendingSwitch, providerGroups } })}
            queue={
              <>
                <ComposerWorkPills
                  threadId={String(props.threadId)}
                  workers={props.coordinatorWorkers}
                  working={busy}
                />
                <ThreadBackgroundWork
                  threadId={props.threadId}
                  {...(unifiedWaitsClient === undefined
                    ? {
                        client: sessionClient,
                        pullRequests: {
                          threadId: props.threadId,
                          client: waitClient,
                          turnRunning: busy,
                          resting:
                            thread.lifecycle !== "active" || thread.completedAt !== undefined,
                        },
                      }
                    : {
                        unified: {
                          mode: THREAD_ROUTE.checkout,
                          client: unifiedWaitsClient,
                          turnRunning: busy,
                          resting:
                            thread.lifecycle !== "active" || thread.completedAt !== undefined,
                        },
                      })}
                />
                <CodeNativeSession
                  threadId={props.threadId}
                  client={sessionClient}
                  threadHasTurns={props.controller.conversation.length > 0}
                  onProjectFolder={
                    view?.checkout.kind === "existing-worktree" &&
                    view.thread.workingFolderId === undefined
                  }
                />
                <ThreadMessageQueue
                  interrupted={props.controller.turnStatus === "interrupted"}
                  // The host holds the queue before the turn's own end arrives.
                  stopped={
                    busy ||
                    messages.findLast((message) => message.role === "assistant")
                      ?.stoppedByPerson === true
                  }
                  connectionLost={connectionLost}
                  onRegisterEditLast={queueKeys.registerEditLast}
                  queue={messageQueue}
                  showUnavailable={queueFollowUp}
                />
              </>
            }
            threadBusy={busy || (messageQueue.snapshot?.items.length ?? 0) > 0}
            presentation="follow-up"
            {...(threadDropKey === undefined ? {} : { threadDropKey })}
            info={
              <ThreadInfo
                notes={{
                  threadId: String(thread.id),
                  onInsert: (note) => {
                    const next = appendToResultQuoteDraft(
                      typedScope,
                      draft,
                      draftWithNote(draft, note),
                    );
                    draftRevisionRef.current += 1;
                    setDraft(next);
                    props.controller.setPendingDraft?.(next, next.length);
                  },
                }}
              >
                <ThreadInfoGroup label="Access">
                  <ThreadGuardrailLevel
                    factsVersion={thread.version}
                    factsActivity={`${providerTurnOperationId ?? ""}:${props.controller.turnStatus}`}
                    autoSupported={
                      props.autoReview === undefined
                        ? props.harnessAutoReviewSupported === true
                        : props.autoReview.status === "reviewer"
                    }
                    mode={permissionModeOf(thread)}
                    projectId={String(thread.projectId)}
                    surface={THREAD_ROUTE.checkout}
                  />
                  <CommandCredentialRequests
                    threadId={String(props.threadId)}
                    projectId={String(thread.projectId)}
                    reviewed={thread.autoApprove === true}
                    serverUrl={props.serverUrl}
                    windowCapability={props.windowCapability}
                    {...(props.commandCredentialsClient === undefined
                      ? {}
                      : { client: props.commandCredentialsClient })}
                  />
                  <ActiveThreadSecrets
                    threadId={String(props.threadId)}
                    serverUrl={props.serverUrl}
                    windowCapability={props.windowCapability}
                  />
                </ThreadInfoGroup>
                <ThreadInfoGroup label="Replies and tools">
                  <ThreadReplyDetailMenu labelled />
                  {thread.documentDelivery === "native-artifacts" || artifactsChoosable ? (
                    <OctantMenu
                      items={
                        thread.documentDelivery === "native-artifacts"
                          ? [
                              {
                                value: "canvas",
                                label: "Use Octant artifacts instead of Claude artifacts",
                                disabled: deliveryChanging,
                              },
                            ]
                          : [
                              {
                                value: "native-artifacts",
                                label: "Use Claude artifacts instead of Octant artifacts",
                                disabled: deliveryChanging,
                              },
                            ]
                      }
                      onValueChange={(value) => {
                        if (value === "canvas") void changeDocumentDelivery("canvas");
                        else setConfirmArtifacts(true);
                      }}
                      selectionMode="action"
                      trigger={
                        <>
                          <span>Documents</span>
                          <span className="thread-info__value">
                            {thread.documentDelivery === "native-artifacts"
                              ? "Claude artifacts"
                              : "Artifact"}
                          </span>
                          <ChevronDown aria-hidden="true" size={12} />
                        </>
                      }
                      triggerClassName={octantButtonClassName({ variant: "ghost", size: "sm" })}
                      triggerLabel="How this thread delivers documents"
                      value=""
                    />
                  ) : null}
                  <ThreadNativeSetupControl
                    disabled={accessChanging}
                    providerInstanceId={thread.providerInstanceId}
                    threadId={String(thread.id)}
                  />
                  <ThreadConnectorsPopover
                    client={props.extensionClient}
                    mode={THREAD_ROUTE.checkout}
                    projectId={String(thread.projectId)}
                    receipts={extensionDraft.receipts}
                    threadId={String(thread.id)}
                    {...(props.onOpenConnectorSettings !== undefined ||
                    props.onOpenSettings !== undefined
                      ? {
                          onOpenConnectorSettings:
                            props.onOpenConnectorSettings ?? props.onOpenSettings,
                        }
                      : {})}
                  />
                  {!displayReady ||
                  (props.pairedDevice === true && props.actsAsHostPerson !== true) ||
                  checkoutThreadClient?.providerCloudSessions === undefined ? null : (
                    <ProviderCloudSessions
                      client={checkoutThreadClient.providerCloudSessions}
                      threadId={thread.id}
                    />
                  )}
                </ThreadInfoGroup>
                <ThreadInfoGroup label="Continue">
                  <ContinueElsewhere
                    mode={THREAD_ROUTE.checkout}
                    threadId={String(thread.id)}
                    groups={threadModelGroups}
                    selected={thread}
                    policy={continuation.policy}
                    onPolicyChange={continuation.change}
                    onProviderChange={changeProvider}
                    disabled={busy}
                  />
                  <ThreadAccountControl
                    groups={threadModelGroups}
                    providerInstanceId={thread.providerInstanceId}
                    modelId={thread.modelId}
                    usageLimitHandoff={thread.usageLimitHandoff}
                    continuableSession={continuableSession}
                    sessionAccountId={sessionAccountId}
                    onMove={async (providerInstanceId) => {
                      const result = await props.controller.execute({
                        kind: THREAD_COMMAND.checkout.moveAccount,
                        threadId: thread.id,
                        expectedVersion: thread.version,
                        providerInstanceId,
                      });
                      return result?.kind === "thread-updated"
                        ? undefined
                        : "The conversation could not be moved. Nothing changed.";
                    }}
                    onUsageLimitHandoffChange={async (providerInstanceId, continuesTurn) => {
                      const result = await props.controller.execute({
                        kind: THREAD_COMMAND.checkout.setUsageLimitHandoff,
                        threadId: thread.id,
                        expectedVersion: thread.version,
                        ...(providerInstanceId === undefined ? {} : { providerInstanceId }),
                        ...(continuesTurn === undefined ? {} : { continuesTurn }),
                      });
                      return result?.kind === "thread-updated"
                        ? undefined
                        : "The choice could not be saved. Nothing changed.";
                    }}
                  />
                </ThreadInfoGroup>
              </ThreadInfo>
            }
            {...(serverProject === undefined || props.pairedDevice !== true
              ? {}
              : {
                  context: (
                    <ServerThreadPlace
                      location={serverProject.location}
                      onCreatePullRequest={props.onCreatePullRequest}
                      onOpenGit={props.onOpenGit}
                    />
                  ),
                })}
            className="thread-composer checkout-workspace__composer thread-column"
            chips={
              <>
                {/*
                 * Side Chat has no surface in a Code tab, so the chip offers only
                 * removal here: rendering a control whose sidecar this workspace
                 * cannot open would mint a thread the user never sees.
                 */}
                {extensionDraft.receipts.length > 0 ? (
                  <ul aria-label="Selected extensions" className="composer-chips">
                    {extensionDraft.receipts.map((receipt) => (
                      <li className="chip" key={receipt.reference}>
                        <span>{receipt.label}</span>
                        {receipt.status.kind === "blocked" ? (
                          <span>{`Blocked: ${receipt.status.reason}`}</span>
                        ) : null}
                        <OctantButton
                          aria-label={`Remove ${receipt.label} extension`}
                          className="chip-x window-no-drag"
                          onClick={() => extensionDraft.remove(receipt.reference)}
                          type="button"
                          variant="bare"
                        >
                          <X aria-hidden="true" size={12} />
                        </OctantButton>
                      </li>
                    ))}
                  </ul>
                ) : null}
                <TrackerReferenceComposerHints draft={draft} />
                <AttachmentStrip
                  attachments={attachments.staged.map(({ file, previewUrl, reference }) => ({
                    id: String(reference.attachmentId),
                    stagedFile: file,
                    name: reference.displayName,
                    mediaType: reference.mediaType,
                    ...(previewUrl === "" ? {} : { url: previewUrl }),
                    bytes: reference.byteLength,
                    read: async () => file,
                  }))}
                  label="Attached files"
                  onRemove={(id) => {
                    const staged = attachments.staged.find(
                      ({ reference }) => String(reference.attachmentId) === id,
                    );
                    if (staged !== undefined) attachments.remove(staged.reference.attachmentId);
                  }}
                  placement="composer"
                  removeDisabled={queuePreparing || messageQueue.busy || messageQueue.uncertain}
                />
              </>
            }
            label={{
              className: "checkout-workspace__message-field",
              htmlFor: `checkout-thread-composer-${String(thread.id)}`,
              text: "Follow-up message",
              textClassName: "visually-hidden",
            }}
            input={
              <ComposerInput
                typedScope={typedScope}
                recall={composerRecall}
                {...(props.attachmentClient === undefined || readOnly
                  ? {}
                  : { onPasteAsFile: (file: File) => attachFiles([file]) })}
                inlineChips={mention.inlineChips}
                renderAgentChip={atMenu.renderAgentChip}
                aria-activedescendant={
                  atMenu.active !== undefined
                    ? `${atMenu.listId}-${atMenu.active.id}`
                    : slash.active !== undefined
                      ? `${slash.listId}-${slash.active.id}`
                      : mention.activeOptionId !== undefined
                        ? `${mentionListId}-${mention.activeOptionId}`
                        : pathMentionOpen && pathMentions.activeCandidate !== undefined
                          ? `${pathMentionListId}-${pathMentions.activeCandidate.path}`
                          : undefined
                }
                aria-autocomplete="list"
                aria-controls={
                  atMenu.open
                    ? atMenu.listId
                    : slash.open
                      ? slash.listId
                      : mention.listed
                        ? mentionListId
                        : pathMentionOpen
                          ? pathMentionListId
                          : undefined
                }
                autoFocus={!readOnly}
                aria-expanded={atMenu.open || slash.open || mention.listed || pathMentionOpen}
                className="composer-input window-no-drag"
                id={`checkout-thread-composer-${String(thread.id)}`}
                onChange={(event) => {
                  draftRevisionRef.current += 1;
                  setDraft(event.currentTarget.value);
                  props.controller.setPendingDraft?.(
                    event.currentTarget.value,
                    event.currentTarget.selectionStart ?? event.currentTarget.value.length,
                  );
                  syncMentions(event.currentTarget.value, event.currentTarget.selectionStart);
                }}
                onClick={(event) => {
                  const caret = event.currentTarget.selectionStart;
                  if (caret !== null) {
                    props.controller.setPendingDraftCaret?.(caret);
                  }
                  syncMentions(event.currentTarget.value, event.currentTarget.selectionStart);
                }}
                onDragOver={(event) => {
                  event.preventDefault();
                }}
                onDrop={(event) => {
                  if (folderDrops.onDrop(event) || attachFromTransfer(event.dataTransfer))
                    event.preventDefault();
                }}
                onKeyDown={onKeyDown}
                onKeyUp={(event) => {
                  if (event.key === "Escape") return;
                  const caret = event.currentTarget.selectionStart;
                  if (caret !== null) {
                    props.controller.setPendingDraftCaret?.(caret);
                  }
                  syncMentions(event.currentTarget.value, event.currentTarget.selectionStart);
                }}
                onPaste={(event) => {
                  if (attachFromTransfer(event.clipboardData)) event.preventDefault();
                }}
                aria-description={suggestionInput.hint}
                data-suggested={suggestionInput.suggested ? "true" : undefined}
                suggestion={suggestionInput.offer}
                placeholder={suggestionInput.placeholder}
                {...archivedComposerInput(archived)}
                ref={textareaRef}
                value={draft}
              />
            }
            typeahead={
              atMenu.open ? (
                <ComposerAtTypeahead controller={atMenu} />
              ) : slash.open ? (
                <ComposerSlashTypeahead controller={slash} />
              ) : (
                <>
                  {mention.open ? (
                    <ThreadMentionTypeahead
                      activeIndex={mention.activeIndex}
                      {...(threadMentions.composer?.busy === undefined
                        ? {}
                        : { busy: threadMentions.composer.busy })}
                      candidates={threadMentions.composer?.candidates ?? []}
                      listId={mentionListId}
                      onChoose={mention.choose}
                      onChooseTracker={mention.chooseTracker}
                      trackers={mention.trackers}
                      onHover={mention.setActiveIndex}
                    />
                  ) : null}
                  {pathMentionOpen ? (
                    <PathMentionTypeahead
                      activeIndex={pathMentions.activeIndex}
                      busy={pathMentions.busy}
                      candidates={pathMentions.candidates}
                      listId={pathMentionListId}
                      onChoose={pathMentions.choose}
                      onHover={pathMentions.setActiveIndex}
                    />
                  ) : null}
                </>
              )
            }
            row={{
              attach: (
                <ComposerAttachButton
                  storage={
                    anotherComputer || serverCheckout || readOnly
                      ? undefined
                      : {
                          threadId: thread.id,
                          groups: props.providerGroups,
                          projectId: thread.projectId,
                          model: thread.modelId,
                          provider: thread.providerInstanceId,
                        }
                  }
                  busy={attachments.busy}
                  refusedReason={
                    props.attachmentClient === undefined
                      ? "Attachments are unavailable on this computer."
                      : undefined
                  }
                  onRefused={attachments.refuse}
                  onFileSelected={(file) => void attachFiles([file])}
                />
              ),
              extras: (
                <>
                  {props.imageGenerationClient === undefined ||
                  props.imageGenerationProfiles === undefined ? null : (
                    <ImageGenerationAction
                      client={props.imageGenerationClient}
                      {...(props.onOpenImageSettings === undefined
                        ? {}
                        : { onOpenSettings: props.onOpenImageSettings })}
                      presentation="menu"
                      profiles={props.imageGenerationProfiles}
                      scopeId={decodeImageGenerationScopeId(String(thread.id))}
                      threadKind="thread.checkout"
                    />
                  )}
                  {plan == null || plan.status === "withdrawn" ? (
                    <ThreadPlanProposal key={String(thread.id)} />
                  ) : null}
                  <ComposerDesktopDestination state={desktopDestination} />
                  <OctantDialogPresence>
                    {confirmArtifacts ? (
                      <ThreadArtifactsConfirm
                        onCancel={() => setConfirmArtifacts(false)}
                        onConfirm={() => void changeDocumentDelivery("native-artifacts")}
                        pending={deliveryChanging}
                      />
                    ) : null}
                  </OctantDialogPresence>
                </>
              ),
              access: (
                <PermissionModePicker
                  autoSupported={props.harnessAutoReviewSupported === true}
                  autoReview={props.autoReview}
                  disabled={accessChanging}
                  onChange={(next) => void changeMode(next)}
                  onRegisterOpener={registerModeMenuOpener}
                  {...(profileName === undefined ? {} : { profileName })}
                  warningScope={{ projectId: String(thread.projectId) }}
                  value={permissionModeOf(thread)}
                  strict={
                    thread.strict ??
                    (thread.fullAccessSandbox === true && thread.executionPolicy === "full-access"
                      ? true
                      : props.strictDefault === true)
                  }
                  legacyStrict={thread.strict === undefined && thread.fullAccessSandbox === true}
                  fullAccessSandboxSupported={threadKeepsFullAccessSandbox(
                    providerGroups,
                    thread.providerInstanceId,
                  )}
                  driverKind={threadProviderDriverKind(providerGroups, thread.providerInstanceId)}
                  appliesFromNextMessage={runningTurnKeepsNarrowerMode({
                    turnRunning:
                      props.controller.turnStatus === "running" ||
                      props.controller.turnStatus === "waiting",
                    turnPolicy: messages.findLast((message) => message.role === "user")
                      ?.executionPolicy,
                    threadPolicy: thread.executionPolicy,
                  })}
                  onStrictChange={(strict) => void changeStrict(strict)}
                />
              ),
              model: (
                <ComposerModelPicker
                  threadId={String(thread.id)}
                  projectScope={{ mode: THREAD_ROUTE.checkout, projectId: thread.projectId }}
                  ariaLabel="Provider and model"
                  disabled={busy}
                  groups={threadModelGroups}
                  {...(thread.modelOptionValues === undefined
                    ? {}
                    : { modelOptionValues: thread.modelOptionValues })}
                  onModelOptionChange={(id, value) => {
                    const driverKind = threadModelGroups.find(
                      (group) => String(group.instance.id) === String(thread.providerInstanceId),
                    )?.instance.driverKind;
                    void changeModelOptions(
                      withModelOptionValue(thread.modelOptionValues, id, value, driverKind),
                    );
                  }}
                  onSelect={changeProvider}
                  // A server's providers are set up on the server.
                  onOpenSettings={serverCheckout ? undefined : props.onOpenSettings}
                  agentsChoice={agentsChoice}
                  selectedModelId={thread.modelId}
                  selectedProviderInstanceId={thread.providerInstanceId}
                />
              ),
              dictate: (
                <ComposerVoiceButton
                  onTranscript={(append) => {
                    const next = append(draft);
                    draftRevisionRef.current += 1;
                    setDraft(next);
                    props.controller.setPendingDraft?.(next, next.length);
                  }}
                  scope={typedScope}
                />
              ),
              actions: {
                kind: "send-or-stop",
                sending: busy,
                send: {
                  ariaLabel: followUpSendAriaLabel(followUpRoute),
                  disabled: !canSend,
                  empty: trimmed.length === 0,
                  ...(archived ? { disabledReason: ARCHIVED_THREAD_SEND_REASON } : {}),
                  onSend: () => void submitFollowUp(),
                },
                stop: {
                  ariaLabel: "Stop turn",
                  ...(props.controller.turnStatus === "sending"
                    ? { disabledReason: "Stopping is available once the turn has started." }
                    : {}),
                  onStop: () => {
                    forceStop.requestStop();
                    void props.controller.cancelTurn();
                  },
                  ...(forceStop.offered
                    ? { forceStop: { onForceStop: () => void props.controller.forceStopTurn() } }
                    : {}),
                },
              },
            }}
            progress={
              // A provider check passes by itself, so it is the quiet line.
              providerChanging ? { text: "Checking the selected provider…" } : undefined
            }
            notices={[
              ...paneNotices,
              ...octantHarnessOffNotices(readOnly ? undefined : harnessHoldsSend),
              ...(!readOnly && props.controller.turnErrorCategory === "tools-changed"
                ? [
                    toolCatalogContinuationNotice({
                      disabled: !canSend || queueFollowUp,
                      onContinue: () => void submitFollowUp(true),
                    }),
                  ]
                : []),
              ...(usageLimitNotice === undefined ? [] : [usageLimitNotice]),
              ...(workflowCutOffNotice === undefined ? [] : [workflowCutOffNotice]),
              // While archived its own notice stands alone, so the person never
              // sees two Restores at once; the others follow its Restore.
              ...[
                archivedThreadNotice({
                  archived,
                  awaitingAnswer: shownRequest !== undefined,
                  busy: archiveRestore.busy,
                  onRestore: restoreThread,
                }),
              ].filter((notice) => notice !== undefined),
              ...(archived
                ? []
                : [
                    settledThreadNotice({
                      settledAt: view?.thread.completedAt,
                      settledBy: view?.thread.settledBy,
                      onUnsettle: readOnly
                        ? undefined
                        : () => void props.controller.reopenThread(props.threadId),
                    }),
                  ].filter((notice) => notice !== undefined)),
              ...(archived
                ? []
                : [
                    cleanedUpWorktreeNotice({
                      standing: worktreeCleanup,
                      busy: restoringWorktree,
                      onRestore:
                        readOnly || !mayRestoreWorktree || worktreeClient === undefined
                          ? undefined
                          : () => void restoreWorktree(),
                    }),
                  ].filter((notice) => notice !== undefined)),
              // Kept after the host hands the folder back to the thread (files
              // it could not put back), until it is dismissed or the next restore.
              ...(restoreProblem === undefined
                ? []
                : [
                    {
                      key: "worktree-restore-problem",
                      tone: "danger" as const,
                      title: "Couldn't restore the worktree",
                      text: restoreProblem,
                      onDismiss: () => setRestoreProblem(undefined),
                    },
                  ]),
              ...(folderDrops.notice === undefined ? [] : [folderDrops.notice]),
              ...(projectTrustNotice === undefined ? [] : [projectTrustNotice]),
              ...(attachments.message === undefined
                ? []
                : [
                    {
                      key: "attachment",
                      tone: "warning" as const,
                      text: attachments.message,
                      onDismiss: () => attachments.refuse(undefined),
                    },
                  ]),
              ...(props.controller.draftReviewFindingReferencesInvalid ||
              (props.controller.draftReviewFindingReferences?.length ?? 0) > 0
                ? [
                    {
                      key: "review-findings",
                      ...(props.controller.draftReviewFindingReferencesInvalid
                        ? { tone: "warning" as const, holdsSend: true as const }
                        : { tone: "neutral" as const }),
                      text: props.controller.draftReviewFindingReferencesInvalid
                        ? "A saved review reference is unavailable. Clear the draft and select the findings again in Review."
                        : `This editable draft includes ${props.controller.draftReviewFindingReferences?.length ?? 0} local review finding references. Nothing is sent or approved until you send it.`,
                      ...(props.controller.draftReviewFindingReferencesInvalid
                        ? {
                            action: (
                              <OctantButton
                                type="button"
                                size="sm"
                                variant="secondary"
                                onClick={() => {
                                  setDraft("");
                                  props.controller.setPendingDraft?.("");
                                }}
                              >
                                Clear draft
                              </OctantButton>
                            ),
                          }
                        : {}),
                    },
                  ]
                : []),
              ...(sideChatNotice === undefined ? [] : [sideChatNotice]),
              ...draftKeepNotices({
                stagedDropped: props.controller.draftStagedDropped,
                persistError: props.controller.draftPersistError,
              }),
              ...(access.message === undefined
                ? []
                : [
                    {
                      key: "access",
                      tone: "neutral" as const,
                      text: access.message,
                      onDismiss: access.dismiss,
                    },
                  ]),
              // A restore point outlives the message that announced it, so the
              // offer stands on the undo point alone. Returning to the thread
              // after a tab switch finds the way back still here, described
              // plainly rather than as the sentence the last restore printed.
              ...(restoreMessage === undefined && restoreUndo === undefined
                ? []
                : [
                    {
                      key: "restore",
                      tone: "neutral" as const,
                      text: restoreMessage ?? "Files were restored to an earlier point.",
                      ...(restoreUndo === undefined
                        ? { onDismiss: () => setRestoreMessage(undefined) }
                        : {
                            action: (
                              <OctantButton
                                disabled={restoring}
                                onClick={() => {
                                  void undoRestore();
                                }}
                                size="sm"
                                type="button"
                                variant="secondary"
                              >
                                Undo restore
                              </OctantButton>
                            ),
                          }),
                    },
                  ]),
              ...(forkMessage === undefined
                ? []
                : [
                    {
                      key: "fork",
                      tone: "warning" as const,
                      role: "alert" as const,
                      text: forkMessage,
                      onDismiss: () => setForkMessage(undefined),
                    },
                  ]),
              ...(mergeMessage === undefined
                ? []
                : [
                    {
                      key: "merge",
                      tone: "neutral" as const,
                      text: mergeMessage,
                      onDismiss: () => setMergeMessage(undefined),
                    },
                  ]),
              ...(imageSaveMessage === undefined
                ? []
                : [
                    {
                      key: "image-save",
                      tone: "neutral" as const,
                      text: imageSaveMessage,
                      onDismiss: () => setImageSaveMessage(undefined),
                    },
                  ]),
              ...(sendNotice === undefined
                ? []
                : [
                    {
                      key: "send",
                      tone: "danger" as const,
                      role: "alert" as const,
                      text: sendNotice,
                      onDismiss: () => setSendNotice(undefined),
                    },
                  ]),
              ...signInNotices,
            ]}
          />
        </section>
      </ThreadConnectionLostContext>
    </ThreadTranscriptScope>
  );
}

/** What kind of call an approval gates, when the call drew a row to read it from. */
function gatedCallKind(kind: ToolKind | undefined): { readonly kind?: ToolKind } {
  return kind === undefined ? {} : { kind };
}

function checkoutTurnActions(input: {
  readonly canFork: boolean;
  readonly canRewind: boolean;
  readonly canMergeBack: boolean;
  readonly merging: boolean;
  readonly canTeach: boolean;
  readonly canCheckpoint: boolean;
  readonly canReviewSince: boolean;
  readonly canRestoreFiles: boolean;
  readonly checkpointBusy: boolean;
  readonly forking: boolean;
  readonly marked: boolean;
  readonly restoring: boolean;
}): ReadonlyArray<TurnAction> {
  const actions: TurnAction[] = [];
  if (input.canFork) {
    actions.push({
      label: input.forking ? "Forking…" : "Fork from here",
      value: "fork",
      ...(input.forking ? { disabled: true } : {}),
    });
  }
  if (input.canRewind) {
    actions.push({
      label: "Rewind to here…",
      value: "rewind",
      ...(input.canRestoreFiles ? { description: "Files go back too if you choose." } : {}),
    });
  }
  if (input.canMergeBack) {
    actions.push({
      label: input.merging ? "Merging back…" : "Merge back to source",
      value: "merge-back",
      ...(input.merging ? { disabled: true } : {}),
    });
  }
  if (input.canTeach) actions.push(TEACH_REPO_ACTION);
  if (input.canCheckpoint) {
    if (input.marked) {
      actions.push({
        label: "Restore from here",
        value: "checkpoint-restore",
        ...(input.checkpointBusy ? { disabled: true } : {}),
      });
      actions.push({
        destructive: true,
        label: "Forget",
        value: "checkpoint-forget",
        ...(input.checkpointBusy ? { disabled: true } : {}),
      });
    } else {
      actions.push({
        label: "Mark as checkpoint…",
        value: "checkpoint-mark",
        ...(input.checkpointBusy ? { disabled: true } : {}),
      });
    }
  }
  if (input.canReviewSince) {
    actions.push({ label: "Review changes since this message", value: "review-since" });
  }
  if (input.canRestoreFiles) {
    actions.push({
      description: "The conversation stays as it is.",
      label: "Restore files to this point…",
      value: "restore-files",
      ...(input.restoring ? { disabled: true } : {}),
    });
  }
  // The message is Markdown already, so one row copies it.
  actions.push({
    label: "Copy message",
    value: "copy-references",
    ...(actions.length === 0 ? {} : { startsGroup: true }),
  });
  return actions;
}

/** The thread's own next message from the person after `index`, if any. */
function nextOwnUserMessage(
  messages: ReadonlyArray<CheckoutThreadController["conversation"][number]>,
  index: number,
) {
  for (let candidateIndex = index + 1; candidateIndex < messages.length; candidateIndex += 1) {
    const candidate = messages[candidateIndex];
    if (
      candidate?.role === "user" &&
      candidate.sourceThreadId === undefined &&
      candidate.operationId !== undefined
    )
      return candidate;
  }
  return undefined;
}

/** Why a rewind's files cannot come back, as the dialog says it. */
const REWIND_FILES_UNAVAILABLE: Readonly<
  Record<"server-project" | "plan" | "unrecorded" | "unreadable", string>
> = {
  "server-project":
    "A thread in a Project on a server takes no checkpoints, so only the conversation can be rewound. Git on the server is the way back for files.",
  plan: "This thread has Plan access, which changes no files, so only the conversation can be rewound.",
  unrecorded:
    "A turn after this point changed files without a recorded checkpoint, so only the conversation can be rewound.",
  unreadable: "The checkout could not be read, so only the conversation can be rewound.",
};
const REWIND_FILES_FROM_OTHER_CHECKOUT =
  "This point was recorded in another checkout, so only the conversation can be rewound.";
const REWIND_FILES_WORKTREE_SET =
  "This thread uses a multi-repository worktree set. Restoring only one repository would mix changes across repositories, so only the conversation can be rewound.";

function previousAssistantMessage(
  messages: ReadonlyArray<CheckoutThreadController["conversation"][number]>,
  index: number,
) {
  for (let candidateIndex = index - 1; candidateIndex >= 0; candidateIndex -= 1) {
    const candidate = messages[candidateIndex];
    if (candidate?.role === "assistant") return candidate;
  }
  return undefined;
}

/**
 * What this thread has spent, in the provider's own figures. A provider that
 * reports no tokens says so plainly rather than reading as a free thread, and
 * a cost appears only when the provider stated one.
 */
/**
 * Name a fork after the thread it came from, without stacking one suffix on
 * another when a fork is itself forked.
 */
function forkTitle(sourceTitle: string): string {
  const base = sourceTitle.replace(/ \(fork(?: \d+)?\)$/, "").trim();
  const title = `${base.length === 0 ? "Thread" : base} (fork)`;
  return title.length > MAX_CHECKOUT_THREAD_TITLE_LENGTH
    ? `${title.slice(0, MAX_CHECKOUT_THREAD_TITLE_LENGTH - 7).trimEnd()} (fork)`
    : title;
}

function codeHandoffPlacements(
  messages: ReadonlyArray<CheckoutConversationMessage>,
  providerGroups: ReadonlyArray<PickerGroup>,
  accounts: ReadonlyArray<HandoffAccount>,
): ReadonlyMap<string, TranscriptHandoffEntry> {
  const placements = new Map<string, TranscriptHandoffEntry>();
  let previousAssistant: CheckoutConversationMessage | undefined;
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];
    if (message === undefined || message.role !== "assistant") continue;
    const previous =
      previousAssistant !== undefined &&
      previousAssistant.providerInstanceId !== undefined &&
      previousAssistant.modelId !== undefined
        ? {
            providerInstanceId: previousAssistant.providerInstanceId,
            modelId: previousAssistant.modelId,
          }
        : undefined;
    const current =
      message.providerInstanceId !== undefined && message.modelId !== undefined
        ? {
            providerInstanceId: message.providerInstanceId,
            modelId: message.modelId,
          }
        : undefined;
    const disclosure =
      message.handoff === undefined
        ? undefined
        : conversationHandoffDisclosure(message.handoff, (selection) =>
            handoffEndpointLabel(providerGroups, accounts, selection),
          );
    const entry = resolveTranscriptHandoff({
      previous,
      current,
      handoff: message.handoff,
      disclosure,
    });
    if (entry !== undefined) {
      // Place the boundary ahead of this turn's prompt so it reads between the
      // previous reply and the message sent to the new provider or model.
      const prior = messages[index - 1];
      const belongsToTurn =
        prior?.role === "user" &&
        ((prior.operationId !== undefined &&
          message.operationId !== undefined &&
          String(prior.operationId) === String(message.operationId)) ||
          (prior.operationId === undefined && message.operationId === undefined));
      placements.set(belongsToTurn && prior !== undefined ? prior.id : message.id, entry);
    }
    if (current !== undefined) previousAssistant = message;
  }
  return placements;
}

/**
 * Clock time for a turn from today, and a date for anything older: a bare
 * "09:14" on a week-old message reads as if it just happened.
 */
/**
 * Whether the model a thread is bound to reads images.
 *
 * `undefined` when this renderer cannot tell — an unlisted provider, a model
 * the picker never described. The host decides in that case; the composer does
 * not refuse an attachment on a guess.
 */
function boundModelReadsImages(
  groups: ReadonlyArray<PickerGroup>,
  thread: { readonly providerInstanceId: unknown; readonly modelId: unknown },
): boolean | undefined {
  const model = groups
    .find((candidate) => String(candidate.instance.id) === String(thread.providerInstanceId))
    ?.sections.flatMap((section) => section.models)
    .find((candidate) => String(candidate.model.id) === String(thread.modelId));
  const modalities = model?.model.inputModalities;
  return modalities === undefined ? undefined : modalities.includes("image");
}

function turnHeaderOutcome(
  status: "waiting" | "completed" | "interrupted" | "failed" | "incomplete" | undefined,
): TurnHeaderOutcome {
  return status === undefined || status === "completed"
    ? "completed"
    : status === "incomplete"
      ? "running"
      : status;
}

function useObservedChangedFiles(options: {
  readonly client: CheckoutThreadClient | undefined;
  readonly enabled: boolean;
  readonly projectId: ThreadWithCheckout["projectId"] | undefined;
  readonly threadId: ThreadId;
}): ThreadTaskChangedFiles | undefined {
  const [changedFiles, setChangedFiles] = useState<ThreadTaskChangedFiles>();
  const { client, enabled, projectId, threadId } = options;

  useEffect(() => {
    if (!enabled || client === undefined) {
      setChangedFiles(undefined);
      return;
    }
    let active = true;
    setChangedFiles(undefined);
    void client
      .queryBoard({
        version: 1,
        ...(projectId === undefined ? {} : { projectIds: [projectId] }),
      })
      .then(
        (view) => {
          if (!active) return;
          const card = view.cards.find((entry) => String(entry.threadId) === String(threadId));
          setChangedFiles(observedTaskChangedFiles(card?.changedFiles));
        },
        () => {
          if (active) setChangedFiles(undefined);
        },
      );
    return () => {
      active = false;
    };
  }, [client, enabled, projectId, threadId]);

  return changedFiles;
}

function observedTaskChangedFiles(
  state: ThreadChangedFileState | undefined,
): ThreadTaskChangedFiles | undefined {
  if (state?.kind !== "observed") return undefined;
  return {
    kind: "observed",
    changedPathCount: state.changedPathCount,
    freshness: state.freshness,
    insertions: state.insertions,
    deletions: state.deletions,
  };
}

/** A person's message opens a turn, which the turn rail marks. */
function opensCheckoutTurn(message: CheckoutConversationMessage): boolean {
  return message.role === "user";
}

/** The turn's prompt, and the first reply text after it before the next prompt. */
function checkoutTurnPreview(
  messages: ReadonlyArray<CheckoutConversationMessage>,
  index: number,
  messageSender: (message: CheckoutConversationMessage) => MessageSender | undefined,
): TranscriptOutlinePreview {
  const opening = messages[index];
  const sender = opening === undefined ? undefined : messageSender(opening);
  const sent = { prompt: sender?.text ?? opening?.text ?? "", sender };
  for (let next = index + 1; next < messages.length; next += 1) {
    const message = messages[next];
    if (message === undefined || message.role === "user") break;
    if (message.text.trim() !== "") return { ...sent, reply: message.text };
  }
  return sent;
}

function codeMessageKey(message: CheckoutConversationMessage): string {
  return message.id;
}

function messageHappenedAt(message: CheckoutConversationMessage): string | undefined {
  return message.at;
}

/**
 * Where the transcript says the host moved a coordinator's running worker
 * on to its role's next model: after the last message journaled before the
 * move, so it reads between the turn that stopped and the one that
 * continues, and stands even when that turn was never admitted. Only the
 * thread's latest move carries its reason.
 */
function continuedOnFallbackPlacement(
  messages: ReadonlyArray<{
    readonly id: string;
    readonly role: string;
    readonly at?: string;
    readonly operationId?: unknown;
  }>,
  handoff: ThreadWithCheckout["providerHandoff"],
): { readonly afterId: string; readonly reason: string } | undefined {
  const reason = handoff?.continuedOnFallback;
  if (handoff === undefined || reason === undefined) return undefined;
  const movedAt = Date.parse(String(handoff.changedAt));
  // A prompt's time is its turn's start, which never moves; a reply's is its
  // turn's last update, which may come after the move. So the stopped turn
  // is found by its prompt, and the marker goes after that turn's reply.
  const promptIndex = messages.findLastIndex(
    (message) =>
      message.role === "user" && message.at !== undefined && Date.parse(message.at) <= movedAt,
  );
  const prompt = messages[promptIndex];
  if (prompt === undefined) return undefined;
  const reply = messages
    .slice(promptIndex + 1)
    .find(
      (message) =>
        message.role === "assistant" &&
        prompt.operationId !== undefined &&
        String(message.operationId) === String(prompt.operationId),
    );
  return { afterId: (reply ?? prompt).id, reason };
}

/**
 * The span each reply's turn owns: from its prompt's start until the next
 * prompt's. A subagent belongs to the turn that was running when it started,
 * because the host links a subagent to the thread, not to a turn. A reply
 * whose turn has no recorded start owns none.
 */
function codeSubagentWindows(
  messages: ReadonlyArray<CheckoutConversationMessage>,
): ReadonlyMap<string, TurnSubagentWindow> {
  const windows = new Map<string, TurnSubagentWindow>();
  let from: string | undefined;
  const replies: Array<{ readonly id: string; readonly from: string }> = [];
  const close = (until: string | undefined) => {
    for (const reply of replies.splice(0)) {
      windows.set(
        reply.id,
        until === undefined ? { from: reply.from } : { from: reply.from, until },
      );
    }
  };
  for (const message of messages) {
    if (message.role === "user") {
      // A prompt still being composed here has no start yet, so it ends no span.
      if (message.at !== undefined) close(message.at);
      from = message.at;
      continue;
    }
    const start = from ?? message.startedAt;
    if (start === undefined) continue;
    // A reply after a prompt with no recorded start begins its own span, which
    // ends the earlier replies' so no subagent is listed under two turns.
    if (from === undefined) close(start);
    replies.push({ id: message.id, from: start });
  }
  close(undefined);
  return windows;
}

function subagentWindowProp(window: TurnSubagentWindow | undefined): {
  readonly subagents?: TurnSubagentWindow;
} {
  return window === undefined ? {} : { subagents: window };
}
