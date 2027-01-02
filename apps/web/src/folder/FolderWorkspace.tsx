import {
  bindStorageFiles,
  StorageSelectionError,
  type CancelStorageLinks,
} from "../storage/storageDraft";
import type { ThreadHandOffOutcome } from "@octant/contracts/thread-hand-off";
import { ThreadHeaderActionsContext } from "../shell/draftHeaderTools";
import { ThreadHeaderActionsMenu } from "../thread/ThreadHeaderActionsMenu";
import { useRegisterVoiceCallTarget, type VoiceCallThreadBridge } from "../voice/VoiceCallContext";
import { THREAD_ROUTE, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { ContinuedMessageContext } from "../continuity/PhoneContinuation";
import { openNextWaitingThread } from "../shell/nextWaitingNavigation";
import { PROJECT_COORDINATOR_INTRO } from "../agents/coordinatorWorkers";
import { replyBeatDelay } from "../transcript/replyBeat";
import {
  appendToResultQuoteDraft,
  rememberSentResultQuotes,
  resultQuotePlaces,
} from "../composer/resultQuoteDraft";
import { useArtifactCommandStep } from "../composer/artifactCommands";
import type { ComposerNoticeItem } from "../composer/ComposerNotice";
import { ComposerNoticePill } from "../composer/ComposerNoticePill";
import { draftKeepNotices } from "../composer/draftKeepNotices";
import { useThreadNotices } from "../shell/threadNotices";
import { threadDraftScope, typedClaimFor } from "@octant/client-runtime/typed-composer-text";
import type { ServiceOfferClient } from "@octant/client-runtime/service-offer-client";
import { settledThreadNotice } from "../composer/settledThreadNotice";
import {
  ARCHIVED_THREAD_SEND_REASON,
  archivedComposerInput,
  archivedThreadNotice,
  useArchivedThreadRestore,
} from "../composer/archivedThreadNotice";
import {
  ThreadConnectionLostContext,
  onAnotherComputer,
  useThreadConnectionNotice,
  useWindowSaysConnection,
} from "../transcript/ThreadConnectionNotice";
import { useTurnSenders } from "../agentAccess/agentThreadAttribution";
import {
  attachAllowingFiles,
  attachmentMediaType,
  isImageAttachment,
} from "../composer/attachmentMediaType";
import {
  ProjectMemoryProposalPrompt,
  type ProjectMemoryProposalClient,
} from "../projects/ProjectMemoryProposalPrompt";
import { useDroppedFolderMentions } from "../composer/useDroppedFolderMentions";
import { toolCatalogContinuationNotice } from "../providers/ToolCatalogContinuation";
import { ContinueElsewhere } from "../continuity/ContinueElsewhere";
import { useContinuationInputPolicy } from "../continuity/useContinuationInputPolicy";
import { ConversationInputs } from "../continuity/ConversationInputs";
import { sideChatDraftNotice } from "../composer/sideChatDraftNotice";
import { serverCheckoutThreadProviderGroups } from "../checkout/composer/serverCheckoutComposer";
import { serverCodeProjectFor, useServerCodeProjects } from "../projects/serverProjectEntries";
import { useCloudMachineProjectWake } from "../projects/useCloudMachineProjectWake";
import { threadCompactionSubject } from "../context/CompactionDivider";
import { useDocumentComposer } from "../preview/documentComposer";
import { useComposerCompactionSend } from "../context/composerContextMeterScope";
import { useComposerReturnCompaction } from "../context/returnCompaction";
import { ComposerAttachButton, type ComposerThreadAction } from "../composer/ComposerAttachButton";
import { ComposerServerPlace } from "../composer/ComposerPlace";
import {
  decodeFolderAttachmentId,
  decodeWorkQuestionnaireResponse,
  type WorkRequestResolution,
  type ApprovalDeclineReasonOutcome,
  decodeFolderAttachmentMediaType,
  decodeThreadWorkingDirectory,
  decodeWorkMutationRequestId,
  decodeFolderTurnId,
  decodeFolderTurnRequestId,
  decodeThreadId,
  type ThreadId,
  type ProviderModelOptionValues,
  type ThreadDocumentDelivery,
  type MessageSender,
  type UsageResumeThreadState,
  type FolderThreadAccess,
  type FolderAttachmentId,
  type FolderAttachmentReference,
  type WorkRequest,
  type ThreadWithFolderGrant,
  type FolderTurnRequestId,
  type FolderTurnId,
  type FolderTurnState,
  type FolderTurnStreamFrame,
  type HarnessRetryNotice,
  type StrictKeptProtections,
  type ProviderInstanceId,
  type ProviderModelId,
} from "@octant/contracts";
import type { ProjectSummary, ProjectId } from "@octant/contracts/projects";
import type { BrowserToolApproval } from "@octant/contracts/browser-automation-rpc";
import { folderThreadAccessOfMode, workModeOf } from "./workPermissionModes";
import { ThreadGuardrailLevel } from "../checkout/GuardrailLevelIndicator";
import {
  PermissionModePicker,
  threadKeepsFullAccessSandbox,
  threadProviderDriverKind,
} from "../checkout/PermissionModePicker";
import { ThreadNativeSetupControl } from "../providers/ThreadNativeSetupControl";
import { useProjectTrustNotice } from "../providers/ProjectTrustNotice";
import { browserApprovalDetail, browserApprovalSummary } from "../browser/browserProfileCopy";
import {
  parkedStopReleased,
  currentUsageLimitStop,
  prependEarlierTurns,
  refreshNewestTurns,
  startedConversationPickerGroups,
  type PickerGroup,
  resolveStrict,
  showsStrictNotice,
  strictKeptSentence,
  withModelOptionValue,
} from "@octant/domain";
import {
  NEEDS_YOU_PRESENTATION,
  THREAD_STATUS_PRESENTATION,
  type AskPresentationState,
  type StatusPresentation,
} from "@octant/theme/status-presentation";
import type { WorkMutationClient } from "@octant/client-runtime/work-mutation-client";
import {
  WorkRequestClientFailure,
  type WorkRequestClient,
} from "@octant/client-runtime/work-request-client";
import {
  findThreadWithFolderGrant,
  type FolderThreadClient,
} from "@octant/client-runtime/folder-thread-client";
import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import type { PairedCredentialRequestsPort } from "@octant/client-runtime/paired-credential-requests-client";
import type { PairedThreadSecretsPort } from "@octant/client-runtime/paired-thread-secrets-client";
import type { BrowserAutomationClient } from "@octant/client-runtime/browser-automation-client";
import {
  FolderTurnClientFailure,
  type FolderTurnClient,
} from "@octant/client-runtime/folder-turn-client";
import { applyFolderTurnStreamFrame } from "@octant/client-runtime/folder-turn-stream-frames";
import type {
  AutomationClient,
  FileMentionClient,
  ThreadMentionClient,
} from "@octant/client-runtime";
import { announceShellSettingsWritten } from "../shell/shellSettingsNotifications";
import { FileGlyph } from "../checkout/FileGlyph";
import { Layers, X } from "../ui/icons";
import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useContext,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactNode,
  type SetStateAction,
} from "react";
import {
  applyComposerCaret,
  type ComposerThreadDraftStore,
} from "../composer/composerThreadDraftStore";
import { useComposerThreadDraft } from "../composer/useComposerThreadDraft";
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
import {
  placeWorkerGroups,
  type CoordinatorWorkersSource,
} from "../checkout/CoordinatorWorkersPanel";
import { ThreadBackgroundWork } from "../checkout/ThreadBackgroundWork";
import {
  createUnifiedThreadWaitsClient,
  type UnifiedThreadWaitsClient,
} from "../checkout/threadWaitClient";
import { CodeNativeSession } from "../checkout/CodeNativeSession";
import type { ThreadSessionClient } from "../checkout/codeSessionClient";
import { createWorkSessionClient } from "./workSessionClient";
import type { ThreadMessageQueueClient } from "../messageQueue/threadMessageQueueClient";
import { ComposerModelPicker } from "../providers/ComposerModelPicker";
import { ThreadReplyDetailMenu } from "../transcript/ThreadReplyDetail";
import { ThreadTranscriptScope } from "../transcript/ThreadTranscriptScope";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import type { DesktopPaneClient } from "@octant/client-runtime/desktop-pane-client";
import {
  ComposerDesktopDestination,
  useThreadDesktopDestination,
} from "../composer/ComposerDesktopDestination";
import { ThreadComposer } from "../composer/ThreadComposer";
import { ComposerWorkPills } from "../composer/ComposerWorkPills";
import { ThreadInfo, ThreadInfoGroup } from "../composer/ThreadInfo";
import { ThreadAccountControl } from "../providers/ThreadAccountControl";
import { draftWithNote } from "../threadNotes/ThreadNotes";
import { useDelayedForceStop } from "../composer/useDelayedForceStop";
import { ComposerVoiceButton } from "../voice/ComposerVoiceButton";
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
import { LOCAL_HOST_ID, type HostId } from "@octant/contracts/host";
import {
  ThreadMentionTypeahead,
  useThreadMentionTypeahead,
} from "../folderless/ThreadMentionPicker";
import { useThreadMentions } from "../folderless/useThreadMentions";
import { useComposerThreadDropRegistration } from "../folderless/composerThreadDrop";
import { clipboardHasImage } from "../folderless/composerImagePaste";
import { PathMentionTypeahead } from "../checkout/CodePathMentionPicker";
import {
  selectedModelReadsImages,
  useFolderComposerImages,
  type CapturedFolderImage,
} from "./composer/useFolderComposerImages";
import { useSeesImages } from "../harness/useSeesImages";
import { DescribedImagesNote } from "../harness/DescribedImagesNote";
import { useThreadHarnessAsk, useThreadRestartOwner } from "../harness/ThreadHarnessCards";
import { SentAttachmentStrip } from "../composer/SentAttachmentStrip";
import { attachmentOpenKind } from "../composer/attachmentOpenKind";
import { threadImageOfferKey, type ThreadImageVerdict } from "../composer/threadImageOffers";
import { useThreadImageOffers } from "../composer/useThreadImageOffers";
import { WorkImageAttachmentChips } from "./composer/WorkImageAttachmentChips";
import {
  composerStashContextValues,
  recoveredComposerThreadDraft,
} from "../composer/composerStashDraft";
import type { ComposerStashBinding, ComposerStashSubmission } from "../composer/useComposerStash";
import { MAX_FOLDER_ATTACHMENT_BYTES, MAX_FOLDER_TURN_ATTACHMENTS } from "@octant/contracts";
import { useWorkFileMentions } from "./useWorkFileMentions";
import {
  THREAD_ACTIVITY_RECOVERY_MS,
  useRequestRereadMs,
  useThreadActivityRevision,
} from "../polling/ThreadActivityRevisions";
import { samePollingData } from "../polling/samePollingData";
import { useVisibleRefresh } from "../polling/useVisibleRefresh";
import { TrackerReferenceComposerHints } from "../tracker/TrackerReferenceComposerHints";
import { MessageArticle, SenderMessage } from "../transcript/SenderMessage";
import {
  CoordinatorQuietActivityGroup,
  CoordinatorTranscriptContext,
  UnansweredTurnNotice,
} from "../transcript/CoordinatorQuietActivityGroup";
import { ReplyDetailContext } from "../transcript/replyDetail";
import {
  classifyCoordinatorTurnVisibility,
  extractFolderTurnMaterialOutcome,
  groupCoordinatorTranscriptItems,
  isQuietCoordinatorReplyDetail,
  resolveCoordinatorTranscriptRevealKey,
  unansweredUserTurnNotice,
  type CoordinatorTranscriptEntry,
} from "@octant/domain/coordinator-quiet-policy";
import { SentMessageText } from "../transcript/SentMessageText";
import { ChildResultCards, SteeredChildResults } from "../agents/ChildResultCards";
import { SideTaskReportCards } from "../agents/SideTaskReportCards";
import { RemoteHelperResultCards } from "../agents/RemoteHelperResultCards";
import { HelperQuestionCards, SteeredHelperQuestions } from "../agents/HelperQuestionCards";
import { SteeredMessages } from "../messageQueue/SteeredMessages";
import { AssistantMessageBody } from "../transcript/AssistantMessageBody";
import type { CitedFile } from "../markdown/citedFile";
import { MarkdownFileActionsContext } from "../markdown/markdownLinkActions";
import {
  documentIsVisible,
  scheduleVisibleInterval,
  waitUntilDocumentVisible,
} from "../polling/documentVisibility";
import { SelectionThreadScope } from "../transcript/SelectionThread";
import {
  LEGACY_RESULT_REFERENCE_MARK,
  loadComposerQuoteTools,
  promptWithReadableResultSources,
  REPLY_QUOTE_SOURCE,
} from "../composer/composerQuoteMark";
import { useTurnSendPreference } from "../messageQueue/turnSendPreference";
import { promptsToRecall, sentPromptsNewestFirst } from "../composer/sentPrompts";
import {
  ActiveThreadSecrets,
  ThreadSecretResults,
  ThreadSecrets,
} from "../credentials/threadSecretSurfaces";
import {
  CredentialRequestResults,
  CredentialRequests,
} from "../credentials/CredentialRequests";
import { OnePasswordThreadAction } from "../credentials/OnePasswordThreadAction";
import { TranscriptWindow } from "../transcript/TranscriptWindow";
import type { TranscriptOutlinePreview } from "../transcript/TranscriptOutline";
import type { TerminalSessionClient } from "@octant/client-runtime/terminal-session-client";
import { PersonalMoveHistory } from "../environment/threadMove/PersonalMoveHistory";
import { ImportedTerminalHistory } from "../terminalSessions/ImportedTerminalHistory";
import {
  LoadEarlierMessages,
  type LoadEarlierMessagesState,
} from "../transcript/LoadEarlierMessages";
import { ThreadTasksPanel, type ThreadTaskRow } from "../transcript/ThreadTasksPanel";
import { usePublishThreadTaskList } from "../transcript/threadTaskLists";
import { ProjectHookResultsPanel } from "../transcript/ProjectHookResultsPanel";
import { TurnActivityRows, type TurnReply } from "../transcript/TurnActivityRows";
import { TeachRepoDialog } from "../offers/TeachRepoDialog";
import { TEACH_REPO_ACTION, TurnActionMenu, type TurnAction } from "../transcript/TurnActionMenu";
import { RewindDialog, composerAfterRewind } from "../transcript/RewindDialog";
import { runningStepTitle, NO_TURN_ACTIVITY, toolStepsActivity } from "../transcript/turnActivity";
import { useToolCallRecordsReader } from "../transcript/toolCallRecordsReader";
import { toolKind } from "@octant/domain/tool-kinds";
import { approvalAsk } from "../transcript/approvalAsk";
import { ProviderApprovalPrompt } from "../transcript/ProviderApprovalPrompt";
import { approvalReason } from "../transcript/approvalReason";
import { AskAnswer, OctantApprovalCard } from "../ui/base/OctantApprovalCard";
import { ExtensionToolApprovalPrompt } from "../extensions/ExtensionToolApprovalPrompt";
import { McpSignInNotice } from "../transcript/McpSignInNotice";
import { ConnectorOfferProposalPrompt } from "../extensions/ConnectorOfferProposalPrompt";
import { ThreadConnectorsPopover } from "../extensions/ThreadConnectorsPopover";
import { RoutineProposalPrompt } from "../automation/RoutineProposalPrompt";
import { SideTaskInline, sideTasksAfterTurn, useThreadSideTasks } from "../followUps/SideTaskCards";
import {
  FinishedReceiptInline,
  finishedReceiptsAfterTurn,
} from "../finishedReceipts/FinishedReceiptCard";
import { useThreadFinishedReceipts } from "../finishedReceipts/FinishedReceiptProvider";
import { PendingRequests } from "../transcript/PendingRequests";
import { ThreadFoot } from "../transcript/ThreadFoot";
import { LazyProviderQuestionCard as ProviderQuestionCard } from "../transcript/LazyProviderQuestionCard";
import { UsageLimitNotice } from "../transcript/UsageLimitNotice";
import { FINISHED_OUTCOMES, TurnActions } from "../transcript/TurnActions";
import {
  TurnHeader,
  TurnLiveLine,
  TurnResendAction,
  TurnTime,
  type TurnHeaderOutcome,
} from "../transcript/TurnHeader";
import { stoppedByAccount, turnWorkedFor } from "@octant/domain/turn-outcome-words";
import { TurnLoopStallNotice } from "../transcript/TurnLoopStallNotice";
import {
  TranscriptHandoff,
  handoffEndpointLabel,
  resolveTranscriptHandoff,
  type TranscriptHandoffEntry,
} from "../transcript/TranscriptHandoff";
import { useHostProviderAccounts } from "../providers/hostProviderAccounts";
import { HarnessRetryStatus, type HarnessRetryStreamEvent } from "../transcript/HarnessRetryStatus";
import {
  pendingThreadHandoff,
  threadHandoffDisclosure,
  undeliveredHandoff,
} from "../providers/conversationHandoff";
import { providerModelLabel } from "../providers/providerModelLabel";
import { providerInstanceLabel, usageLimitStripNotice } from "../transcript/usageLimitStrip";
import { useWorkflowRunsAccess } from "../automation/workflows/workflowRunsAccess";
import { useWorkflowTurnOwner } from "../automation/workflows/useWorkflowTurnOwner";
import { workflowRunNotice } from "../automation/workflows/workflowRunNotice";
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

/** A person's message opens a turn, which the turn rail marks. */
function opensFolderTurn(row: FolderTranscriptRow): boolean {
  return row.kind === "message" && row.entry.role === "user";
}

/** The turn's prompt, and the first reply text after it before the next prompt. */
function folderTurnPreview(
  rows: ReadonlyArray<FolderTranscriptRow>,
  index: number,
  turnSender: (turn: FolderTurnState) => MessageSender | undefined,
): TranscriptOutlinePreview {
  const opening = rows[index];
  const sender = opening?.kind === "message" ? turnSender(opening.turn) : undefined;
  const sent = {
    prompt: sender?.text ?? (opening?.kind === "message" ? opening.entry.text : ""),
    sender,
  };
  for (let next = index + 1; next < rows.length; next += 1) {
    const row = rows[next];
    if (row?.kind !== "message") continue;
    if (row.entry.role === "user") break;
    if (row.entry.text.trim() !== "") return { ...sent, reply: row.entry.text };
  }
  return sent;
}

function workRowKey(row: FolderTranscriptRow): string {
  return row.key;
}

/** Only the person's messages carry a time here; the rows after one share it. */
function workRowHappenedAt(row: FolderTranscriptRow): string | undefined {
  return row.kind === "message" ? row.at : undefined;
}

type FolderTranscriptRow =
  | { readonly kind: "empty"; readonly key: "empty" }
  | {
      readonly kind: "message";
      readonly key: string;
      readonly entry: FolderTurnState["transcript"][number];
      readonly streaming: boolean;
      /** When the person's message was accepted; assistant entries carry the time on their header. */
      readonly at?: string;
      /** The host wrote this user entry to carry a subagent's result into the thread. */
      readonly delivered?: true;
      /** The turn header, when this is the turn's first reply and so opens with it. */
      readonly head?: FolderTurnState;
      /** The context handoff or model switch opening this turn, kept on the turn's first row. */
      readonly handoff?: TranscriptHandoffEntry;
      /** The turn this entry belongs to, which a turn action names. */
      readonly turn: FolderTurnState;
    }
  | {
      readonly kind: "files";
      readonly key: string;
      readonly wrote: NonNullable<FolderTurnState["wroteFiles"]>;
    }
  | {
      readonly kind: "tasks";
      readonly key: string;
      readonly turn: FolderTurnState;
      readonly tasks: NonNullable<FolderTurnState["tasks"]>;
    }
  | {
      readonly kind: "live";
      readonly key: string;
      readonly turn: FolderTurnState;
    }
  | {
      readonly kind: "steered";
      readonly key: string;
      readonly steered: NonNullable<FolderTurnState["steeredResults"]>;
      readonly questions: NonNullable<FolderTurnState["steeredQuestions"]>;
    }
  | {
      readonly kind: "steered-messages";
      readonly key: string;
      readonly steered: NonNullable<FolderTurnState["steeredMessages"]>;
    }
  | {
      readonly kind: "side-tasks";
      readonly key: string;
      readonly turnId: string;
      readonly running: boolean;
      readonly last: boolean;
      readonly loadedTurnIds: ReadonlySet<string>;
    }
  | {
      readonly kind: "finished-receipt";
      readonly key: string;
      readonly turnId: string;
      readonly last: boolean;
      readonly loadedTurnIds: ReadonlySet<string>;
    }
  | { readonly kind: "status"; readonly key: "status"; readonly text: string }
  | { readonly kind: "pending-user"; readonly key: "pending-user"; readonly text: string }
  | {
      readonly kind: "head";
      readonly key: string;
      readonly turn: FolderTurnState;
      readonly handoff?: TranscriptHandoffEntry;
    };

const FOLDER_TRANSCRIPT_RECONNECTING_MESSAGE = "The thread is reconnecting.";
const MAX_RECENT_FOLDER_THREADS = 8;
const recentFolderThreadsByClient = new WeakMap<FolderTurnClient, Map<string, WorkLoadedTurns>>();

function readRecentThreadWithFolderGrant(
  client: FolderTurnClient | undefined,
  threadId: string,
): WorkLoadedTurns | undefined {
  if (client === undefined) return undefined;
  const bucket = recentFolderThreadsByClient.get(client);
  const entry = bucket?.get(threadId);
  if (bucket !== undefined && entry !== undefined) {
    bucket.delete(threadId);
    bucket.set(threadId, entry);
  }
  return entry === undefined || entry.cached ? entry : { ...entry, cached: true };
}

function rememberRecentFolderThread(
  client: FolderTurnClient | undefined,
  threadId: string,
  loaded: WorkLoadedTurns,
): void {
  if (client === undefined || loaded.threadKey !== threadId) return;
  let bucket = recentFolderThreadsByClient.get(client);
  if (bucket === undefined) {
    bucket = new Map();
    recentFolderThreadsByClient.set(client, bucket);
  }
  bucket.delete(threadId);
  bucket.set(threadId, loaded);
  while (bucket.size > MAX_RECENT_FOLDER_THREADS) {
    const oldest = bucket.keys().next().value;
    if (oldest === undefined) break;
    bucket.delete(oldest);
  }
}

/** How many turns a folder thread opens on, and how many each Load earlier adds. */
const FOLDER_TRANSCRIPT_PAGE_TURNS = 30;

/**
 * The newest page of a folder thread, read through the window route, or through
 * the whole-transcript route from a host that has no window route. That host
 * answers with everything it will send, so nothing earlier is offered.
 */
interface FolderNewestTurns {
  readonly turns: ReadonlyArray<FolderTurnState>;
  readonly liveCursor: number;
  readonly hasEarlier: boolean;
  /**
   * Whether the host says the thread was rewound and has accepted no turn
   * since. Absent from a read that does not say: a live snapshot, or a host
   * without the window route.
   */
  readonly rewound?: boolean;
}

/**
 * What this view holds of one thread: one run of turns that ends at the
 * newest. `offerEarlier` stays set once the thread has offered earlier
 * messages, so the Load earlier row keeps its place after the last page.
 */
interface WorkLoadedTurns {
  readonly threadKey: string | undefined;
  readonly cached?: true;
  readonly turns: ReadonlyArray<FolderTurnState>;
  readonly hasEarlier: boolean;
  readonly offerEarlier: boolean;
  /**
   * The newest turn (`newestFolderTurnKey`) when the host last said the thread
   * was rewound with nothing accepted since. A turn accepted later starts a
   * session of its own, so the mark counts only while the thread still ends
   * in that turn, without waiting for the next read to clear it.
   */
  readonly rewoundAfter?: string;
}

const NO_LOADED_TURNS: WorkLoadedTurns = {
  threadKey: undefined,
  turns: [],
  hasEarlier: false,
  offerEarlier: false,
};

const folderTurnKey = (turn: FolderTurnState) => String(turn.requestId);

/** The thread's newest turn, or the empty key of a thread that holds none. */
function newestFolderTurnKey(turns: ReadonlyArray<FolderTurnState>): string {
  const newest = turns.at(-1);
  return newest === undefined ? "" : folderTurnKey(newest);
}

/** The rewind mark after a newest read; a read that does not say keeps the one held. */
function rewoundAfterRead(
  held: string | undefined,
  newest: FolderNewestTurns,
): Pick<WorkLoadedTurns, "rewoundAfter"> {
  const mark =
    newest.rewound === undefined
      ? held
      : newest.rewound
        ? newestFolderTurnKey(newest.turns)
        : undefined;
  return mark === undefined ? {} : { rewoundAfter: mark };
}

/** Clients that already answered 404 for the window route; asked once per client. */
const clientsWithoutWorkWindow = new WeakSet<FolderTurnClient>();

async function readNewestFolderTurns(
  client: FolderTurnClient,
  threadId: ThreadId,
  signal: AbortSignal,
): Promise<FolderNewestTurns> {
  // A test double or an older client may not carry the window read at all.
  if (typeof client.transcriptWindow === "function" && !clientsWithoutWorkWindow.has(client)) {
    try {
      const window = await client.transcriptWindow(
        threadId,
        { limit: FOLDER_TRANSCRIPT_PAGE_TURNS },
        signal,
      );
      return {
        turns: window.turns,
        liveCursor: window.liveCursor,
        hasEarlier: window.hasEarlier,
        rewound: window.rewoundSinceLatestTurn === true,
      };
    } catch (error) {
      if (!(error instanceof FolderTurnClientFailure && error.status === 404)) throw error;
      clientsWithoutWorkWindow.add(client);
    }
  }
  const transcript = await client.transcript(threadId, signal);
  return { turns: transcript.turns, liveCursor: transcript.liveCursor, hasEarlier: false };
}

/** Join a newest read onto what the view holds, keeping earlier pages when they still touch. */
function withNewestFolderTurns(
  current: WorkLoadedTurns,
  threadKey: string,
  newest: FolderNewestTurns,
): WorkLoadedTurns {
  if (current.threadKey !== threadKey) {
    return {
      threadKey,
      turns: newest.turns,
      hasEarlier: newest.hasEarlier,
      offerEarlier: newest.hasEarlier,
      ...rewoundAfterRead(undefined, newest),
    };
  }
  const refreshed = refreshNewestTurns(current.turns, newest.turns, folderTurnKey);
  const turns = samePollingData(current.turns, refreshed.turns) ? current.turns : refreshed.turns;
  const hasEarlier = refreshed.kind === "spliced" ? current.hasEarlier : newest.hasEarlier;
  const rewound = rewoundAfterRead(current.rewoundAfter, newest);
  if (
    !current.cached &&
    turns === current.turns &&
    hasEarlier === current.hasEarlier &&
    rewound.rewoundAfter === current.rewoundAfter
  )
    return current;
  return {
    threadKey,
    turns,
    hasEarlier,
    offerEarlier: current.offerEarlier || hasEarlier,
    ...rewound,
  };
}

/**
 * A sent Work message's files, each a chip that opens what it names. A
 * picture opens in the viewer from the picture the host makes of it; any
 * other file is read as data through the thread's own check, so text and code
 * open in the text preview and the rest offer Download.
 */
function WorkSentAttachments(props: {
  readonly attachments: ReadonlyArray<FolderAttachmentReference> | undefined;
  readonly client: Pick<FolderTurnClient, "attachmentPicture" | "attachmentFile"> | undefined;
  readonly threadId: ThreadId;
}) {
  const { attachments, client, threadId } = props;
  const entries = useMemo(
    () =>
      (attachments ?? []).map((attachment) => {
        const picture =
          attachmentOpenKind(attachment.displayName, attachment.mediaType) === "picture";
        return {
          id: String(attachment.attachmentId),
          name: attachment.displayName,
          mediaType: attachment.mediaType,
          bytes: attachment.byteLength,
          read:
            client === undefined
              ? undefined
              : picture
                ? () => client.attachmentPicture(threadId, attachment, "large")
                : () => client.attachmentFile(threadId, attachment),
          thumbnail:
            client !== undefined && picture
              ? () => client.attachmentPicture(threadId, attachment, "small")
              : undefined,
        };
      }),
    [attachments, client, threadId],
  );
  return <SentAttachmentStrip attachments={entries} threadId={threadId} />;
}

/**
 * The turn header: it opens the turn's first reply, or stands alone when the
 * turn ended without one. A turn the provider stopped on its own usage-limit
 * signal also speaks in the notice beside it — the header's reason line is
 * the failure's words; the notice is the provider-reported fact about why.
 */
function FolderTurnHeader(props: {
  readonly serverUrl?: string | undefined;
  readonly windowCapability?: string | undefined;
  readonly turn: FolderTurnState;
  /** What Strict kept for the turn before this one, so the notice shows once per change. */
  readonly previousStrictKept?: StrictKeptProtections | undefined;
  readonly onStopTurn?: () => void;
  readonly providerGroups: ReadonlyArray<PickerGroup>;
  /** Puts the stopped turn's prompt back in the composer to send again. */
  readonly onRestorePrompt?: (prompt: string) => void;
  /** Where an account's billing problem is looked into. */
  readonly onOpenProviders?: (() => void) | undefined;
  /** The thread's resume record, when it names this turn's stop. */
  readonly usageResume?: UsageResumeThreadState;
  /** What the thread asks the person, which holds the running turn. */
  readonly heldOn?: AskPresentationState | undefined;
  /** A card above the composer says so already. */
  readonly askedByCard: boolean;
}) {
  const outcome = turnHeaderOutcome(props.turn);
  const usageLimit = props.turn.failure?.usageLimit;
  const activity = toolStepsActivity(
    props.turn.toolSteps,
    props.turn.toolStepsTruncated,
    props.turn.reasoningMs,
    props.turn.toolStepsSkipped,
  );
  return (
    <>
      <TurnHeader
        outcome={outcome}
        startedAt={props.turn.acceptedAt}
        step={runningStepTitle(activity)}
        held={folderTurnHeld(props.turn, props.heldOn)}
        askedByCard={props.askedByCard && props.heldOn !== undefined && outcome === "running"}
        {...(props.turn.failure === undefined ? {} : { reason: props.turn.failure.message })}
      />
      {props.turn.inputReceipt === undefined ? null : (
        <ConversationInputs
          mode={THREAD_ROUTE.folder}
          threadId={String(props.turn.threadId)}
          admissionId={String(props.turn.requestId)}
          receipt={props.turn.inputReceipt}
          serverUrl={props.serverUrl}
          windowCapability={props.windowCapability}
        />
      )}
      <DescribedImagesNote
        className="folder-workspace__handoff"
        images={props.turn.describedImages}
      />
      {props.turn.strictKept === undefined ||
      !showsStrictNotice(props.turn.strictKept, props.previousStrictKept) ? null : (
        <p className="folder-workspace__handoff" role="note">
          {strictKeptSentence(props.turn.strictKept)}
        </p>
      )}
      <TurnLoopStallNotice
        {...(props.turn.loopNotice === undefined ? {} : { loopNotice: props.turn.loopNotice })}
        {...(props.turn.stallNotice === undefined ? {} : { stallNotice: props.turn.stallNotice })}
        running={props.turn.status === "accepted" || props.turn.status === "running"}
        {...(props.onStopTurn === undefined ? {} : { onStop: props.onStopTurn })}
      />
      {usageLimit === undefined ? null : (
        <UsageLimitNotice
          limit={usageLimit}
          provider={providerModelLabel(props.providerGroups, props.turn.authority)}
          {...(props.usageResume === undefined ? {} : { usageResume: props.usageResume })}
          {...(props.onRestorePrompt === undefined
            ? {}
            : {
                action: (
                  <span className="folder-workspace__limit-actions">
                    {usageLimit.kind !== "billing" || props.onOpenProviders === undefined ? null : (
                      <OctantButton
                        onClick={props.onOpenProviders}
                        size="sm"
                        type="button"
                        variant="secondary"
                      >
                        Provider settings
                      </OctantButton>
                    )}
                    <OctantButton
                      onClick={() => props.onRestorePrompt?.(props.turn.prompt)}
                      size="sm"
                      type="button"
                      variant="secondary"
                    >
                      Edit and resend
                    </OctantButton>
                  </span>
                ),
              })}
        />
      )}
    </>
  );
}

/**
 * The turn's tool calls as the compact group Code uses. Open while the turn
 * runs; a settled turn folds behind a sentence and shows a tool it never saw
 * end as unfinished.
 */
/** The next turn's start, as an optional prop: the latest turn owns everything after it. */
function subagentsUntil(at: string | undefined): { readonly subagentsUntil?: string } {
  return at === undefined ? {} : { subagentsUntil: at };
}

function WorkToolGroup(props: {
  readonly turn: FolderTurnState;
  /** When the next turn started; the subagents this turn started fall before it. */
  readonly subagentsUntil?: string;
  readonly canvasClient?: CanvasClient;
  readonly serverUrl?: string | undefined;
  readonly windowCapability?: string | undefined;
  readonly heldOn?: AskPresentationState | undefined;
  readonly reply?: TurnReply;
  readonly made?: ReactNode;
}) {
  const activity = toolStepsActivity(
    props.turn.toolSteps,
    props.turn.toolStepsTruncated,
    props.turn.reasoningMs,
    props.turn.toolStepsSkipped,
  );
  const toolCallRecords = useToolCallRecordsReader({
    serverUrl: props.serverUrl,
    windowCapability: props.windowCapability,
    mode: THREAD_ROUTE.folder,
    threadId: String(props.turn.threadId),
    turnId: String(props.turn.requestId),
  });
  const subagents = {
    from: props.turn.acceptedAt,
    ...(props.subagentsUntil === undefined ? {} : { until: props.subagentsUntil }),
  };
  const status = props.turn.status;
  const canvasClient = props.canvasClient;
  const threadId = String(props.turn.threadId);
  return (
    <TurnActivityRows
      // A turn whose subagents left no tool row still lists them, at its level.
      activity={activity ?? NO_TURN_ACTIVITY}
      reply={props.reply}
      made={props.made}
      publishedSnapshotRuntime={(toolCallId) =>
        publishedSnapshotRunRuntimeFor(canvasClient, {
          mode: THREAD_ROUTE.folder,
          threadId,
          toolCallId,
        })
      }
      running={status === "accepted" || status === "running"}
      heldOn={props.heldOn}
      settled={status === "completed" || status === "failed" || status === "cancelled"}
      {...(toolCallRecords === undefined ? {} : { toolCallRecords })}
      connectorApps={{
        client: canvasClient,
        mode: THREAD_ROUTE.folder,
        threadId,
        turnId: String(props.turn.requestId),
      }}
      subagents={subagents}
      {...(canvasClient === undefined
        ? {}
        : {
            canvasPreview: (preview: ThreadCanvasPreviewReceipt) => (
              <CanvasPreviewMiniature client={canvasClient} preview={preview} />
            ),
          })}
    />
  );
}

/** A journaled Work task as the task list draws it. */
function threadTaskRow(task: NonNullable<FolderTurnState["tasks"]>[number]): ThreadTaskRow {
  return {
    id: task.taskId,
    state: task.state,
    summary: task.summary,
    ...(task.runningSummary === undefined ? {} : { runningSummary: task.runningSummary }),
  };
}

/** What holds a turn: the open ask while it runs, or the usage limit it is parked on. */
function folderTurnHeld(
  turn: FolderTurnState,
  heldOn: AskPresentationState | undefined,
): StatusPresentation | undefined {
  if (turn.status === "waiting" && turn.failure?.usageLimit !== undefined) {
    return THREAD_STATUS_PRESENTATION.limited;
  }
  return heldOn !== undefined && turnHeaderOutcome(turn) === "running"
    ? NEEDS_YOU_PRESENTATION
    : undefined;
}

/** The turn a failed start named, where the host answered; a lost connection speaks for no turn. */
function answeredTurn(error: unknown, turnId: FolderTurnId): FolderTurnId | undefined {
  return error instanceof FolderTurnClientFailure && error.status !== 0 ? turnId : undefined;
}

function turnHeaderOutcome(turn: FolderTurnState): TurnHeaderOutcome {
  switch (turn.status) {
    case "accepted":
    case "running":
      return "running";
    case "waiting":
      return "waiting";
    case "cancelled":
      return "cancelled";
    case "failed":
      // A turn the host ended because it restarted did not fail; it was cut off.
      return turn.failure?.category === "interrupted" ? "interrupted" : "failed";
    case "completed":
      return "completed";
  }
}

export interface FolderWorkspaceProps {
  readonly readOnly?: boolean;
  readonly transfer?:
    | import("../environment/threadMove/usePersonalMove").PersonalMoveControl
    | undefined;
  /** Set when this view runs in a paired browser rather than a local desktop window. */
  readonly pairedDevice?: boolean;
  /** True when the host says this paired browser acts as the host's own person (Full). */
  readonly actsAsHostPerson?: boolean;
  readonly title: string;
  readonly threadId: ThreadId;
  /**
   * A search hit's turn to bring into view once. Earlier pages load until the
   * turn is among them, so the reader lands on it with every newer turn below.
   */
  readonly revealTurnId?: FolderTurnId;
  /** Called once `revealTurnId` is on screen or the thread proves not to hold it; the jump is spent. */
  readonly onTurnRevealed?: () => void;
  /** Machine-owned navigation snapshot; avoids rescanning every Project before transcript read. */
  readonly initialThread?: ThreadWithFolderGrant;
  readonly projects?: ReadonlyArray<ProjectSummary>;
  /** Work's Strict default in Settings, which a thread and Project that did not choose follow. */
  readonly folderDefaultStrict?: boolean;
  readonly onDisplayReadyChange?: (ready: boolean) => void;
  readonly changeRevision?: number;
  readonly threadClient: FolderThreadClient;
  readonly turnClient?: FolderTurnClient;
  readonly requestClient?: WorkRequestClient;
  readonly browserAutomationClient?: BrowserAutomationClient;
  readonly desktopPaneClient?: Pick<DesktopPaneClient, "request">;
  readonly mutationClient?: WorkMutationClient;
  readonly providerGroups?: ReadonlyArray<PickerGroup>;
  readonly threadMentionClient?: ThreadMentionClient;
  readonly fileMentionClient?: FileMentionClient;
  readonly canvasClient?: CanvasClient;
  readonly imageGenerationClient?: ImageGenerationClient;
  readonly imageResults?: ThreadImageResults;
  readonly serviceOfferClient?: ServiceOfferClient;
  readonly imageGenerationProfiles?: ReadonlyArray<ImageGenerationProfileView>;
  readonly onOpenSettings?: () => void;
  /** Opens Settings at Connectors, where MCP servers and Project overrides live. */
  readonly onOpenConnectorSettings?: () => void;
  /** Opens Settings at Image generation, where an image profile is added. */
  readonly onOpenImageSettings?: () => void;
  readonly hostId?: HostId;
  readonly serverUrl?: string;
  readonly windowCapability?: string;
  /** The session's port to the host this device acts as the person on, for its secret cards. */
  readonly pairedThreadSecrets?: PairedThreadSecretsPort | undefined;
  /** The session's port to the host this device acts as the person on, for one-use credential cards. */
  readonly pairedCredentialRequests?: PairedCredentialRequestsPort | undefined;
  /** Imported terminal session history over the paired session; absent builds one from serverUrl. */
  readonly terminalSessionClient?: TerminalSessionClient;
  readonly messageQueueClient?: ThreadMessageQueueClient;
  /** The thread's live tasks and outside sessions; absent builds one from the server address. */
  readonly sessionClient?: ThreadSessionClient<ThreadId>;
  /** Unified host waits client; absent builds one from the server address. */
  readonly unifiedThreadWaitsClient?: UnifiedThreadWaitsClient;
  readonly extensionClient?: ExtensionClient;
  readonly automationClient?: AutomationClient;
  readonly memoryProposalClient?: ProjectMemoryProposalClient;
  readonly onOpenCanvas?: (card: CanvasThreadReferenceCard) => void;
  /** Its hand-off was written, from the thread's own menu. */
  readonly onThreadHandedOff?: (outcome: ThreadHandOffOutcome) => void;
  /** Opens the dock's Canvas tool on this Canvas; a Canvas drawn in the thread offers it. */
  readonly onOpenCanvasInSidebar?: (card: CanvasThreadReferenceCard) => void;
  /** The remote reader opens the same Canvas without a local sidebar. */
  readonly canvasOpenLabel?: string;
  /** The Canvas cards the host lists for this thread, each time they are read. */
  readonly onCanvasReferencesObserved?: (
    threadId: string,
    cards: ReadonlyArray<CanvasThreadReferenceCard>,
  ) => void;
  readonly onThreadUpdated?: (thread: ThreadWithFolderGrant) => void;
  /** Opens a thread this one made, such as a fork; absent, Fork from here is not offered. */
  readonly onOpenFolderThread?: (thread: ThreadWithFolderGrant) => void;
  /**
   * A coordinator's workers, drawn at the end of the turn that started them and
   * as a pill above the composer. Absent on any other thread.
   */
  readonly coordinatorWorkers?: CoordinatorWorkersSource;
  /** Its workers' pending requests, drawn as rows at the end of its transcript. */
  readonly coordinatorWorkerAsks?: ReactNode;
  /** The thread is its Project's conversation, so an empty one says what that is for. */
  readonly projectConversation?: boolean;
  /** Coordinator proposal cards and worker asks shown in the stack above the composer. */
  readonly coordinatorAsks?: ReactNode;
  /** Opens a file cited in a reply in this thread's Files tool. */
  readonly onOpenCitedFile?: (file: CitedFile) => void;
  readonly draftStore?: ComposerThreadDraftStore;
}

/**
 * Name a fork after the thread it came from, without stacking one suffix on
 * another when a fork is itself forked.
 */
function workForkTitle(sourceTitle: string): string {
  const base = sourceTitle.replace(/ \(fork(?: \d+)?\)$/, "").trim();
  return `${base.length === 0 ? "Thread" : base} (fork)`;
}

function artifactNameFromPrompt(prompt: string): string {
  const normalized = prompt.trim().replace(/\s+/g, " ");
  if (normalized.length === 0) return "notes.md";
  const slug = normalized
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return `${slug.length > 0 ? slug : "notes"}.md`;
}

function workRetryEvents(
  retries: ReadonlyMap<string, HarnessRetryNotice>,
  requestId: string,
): readonly HarnessRetryStreamEvent[] {
  const notice = retries.get(requestId);
  if (notice === undefined) return [];
  return [
    {
      kind: "retrying",
      attempt: notice.attempt,
      maxAttempts: notice.maxAttempts,
      delayMs: notice.delayMs,
      reason: notice.reason,
      announcedAt: notice.announcedAt,
    },
  ];
}

function applyWorkRetryFrame(
  current: ReadonlyMap<string, HarnessRetryNotice>,
  frame: FolderTurnStreamFrame,
): ReadonlyMap<string, HarnessRetryNotice> {
  if (frame.kind === "snapshot-required" || frame.kind === "turn-settled") {
    if (frame.kind === "turn-settled") {
      if (!current.has(String(frame.turn.requestId))) return current;
      const next = new Map(current);
      next.delete(String(frame.turn.requestId));
      return next;
    }
    return new Map();
  }
  if (frame.kind === "provider-retry") {
    const next = new Map(current);
    next.set(String(frame.requestId), {
      attempt: frame.attempt,
      maxAttempts: frame.maxAttempts,
      delayMs: frame.delayMs,
      reason: frame.reason,
      announcedAt: frame.announcedAt,
    });
    return next;
  }
  if (
    (frame.kind === "response-delta" || frame.kind === "provider-retry-cleared") &&
    current.has(String(frame.requestId))
  ) {
    const next = new Map(current);
    next.delete(String(frame.requestId));
    return next;
  }
  return current;
}

async function consumeFolderTurnStream(input: {
  readonly client: FolderTurnClient;
  readonly threadId: ThreadId;
  readonly afterSequence: number;
  readonly signal: AbortSignal;
  readonly active: () => boolean;
  readonly officeOpen: () => boolean;
  readonly recovering: (lost: boolean) => void;
  readonly apply: (frame: FolderTurnStreamFrame) => void;
  readonly replace: (snapshot: FolderNewestTurns) => void;
}): Promise<void> {
  let cursor = input.afterSequence;
  let retryMs = 250;
  // A streamed response commits on beats, not per delta: every apply
  // re-renders the workspace and re-flattens the transcript, and a reply's
  // deltas arrive far faster than a frame paints. Deltas of one request
  // combine into one apply; a frame that supersedes them drops what it makes
  // stale, and any other frame flushes them first so fields merge in order.
  // A request's first delta applies at once, so its words start to show as
  // soon as they arrive; only what follows waits for the beat.
  let streamedRequest: string | undefined;
  let lastCommit: number | undefined;
  let pending:
    | { readonly requestId: FolderTurnRequestId; readonly sequence: number; text: string }
    | undefined;
  let beat: ReturnType<typeof setTimeout> | undefined;
  const clearBeat = () => {
    if (beat !== undefined) {
      clearTimeout(beat);
      beat = undefined;
    }
  };
  const flushPending = () => {
    clearBeat();
    if (pending === undefined) return;
    const delta = pending;
    pending = undefined;
    lastCommit = performance.now();
    input.apply({
      kind: "response-delta",
      sequence: delta.sequence,
      threadId: input.threadId,
      requestId: delta.requestId,
      text: delta.text,
    });
  };
  let interrupted = false;
  const interrupt = () => {
    if (!input.officeOpen()) return;
    interrupted = true;
    input.recovering(true);
  };
  const resume = () => {
    if (!interrupted) return;
    interrupted = false;
    input.recovering(false);
  };
  const recover = async () => {
    const snapshot = await readNewestFolderTurns(input.client, input.threadId, input.signal);
    if (!input.active() || input.signal.aborted) return false;
    // The replaced snapshot is the authority. Pending deltas belong to the
    // stream it replaces.
    pending = undefined;
    clearBeat();
    input.replace(snapshot);
    cursor = snapshot.liveCursor;
    resume();
    return true;
  };
  try {
    while (input.active() && !input.signal.aborted) {
      let replaced = false;
      try {
        // Resuming at the current cursor on an idle thread yields no frame.
        // Only the local Office editor needs a snapshot after a dropped stream.
        // Other consumers can keep resuming from their last live cursor.
        if (interrupted && !input.officeOpen()) resume();
        if (interrupted && !(await recover())) return;
        let received = false;
        for await (const frame of input.client.subscribe(input.threadId, cursor, input.signal)) {
          if (!input.active() || input.signal.aborted) return;
          if (frame.kind === "snapshot-required") {
            interrupt();
            if (!(await recover())) return;
            replaced = true;
            received = true;
            break;
          }
          received = true;
          cursor = frame.sequence;
          if (frame.kind === "response-delta") {
            if (String(frame.requestId) !== streamedRequest) {
              streamedRequest = String(frame.requestId);
              flushPending();
              lastCommit = performance.now();
              input.apply(frame);
              continue;
            }
            if (pending !== undefined && String(pending.requestId) === String(frame.requestId)) {
              pending = { ...pending, text: pending.text + frame.text, sequence: frame.sequence };
            } else {
              flushPending();
              pending = {
                requestId: frame.requestId,
                sequence: frame.sequence,
                text: frame.text,
              };
            }
            if (beat === undefined) {
              beat = setTimeout(() => {
                beat = undefined;
                flushPending();
              }, replyBeatDelay(lastCommit));
            }
            continue;
          }
          if (frame.kind === "turn-settled") {
            // The settled turn carries the whole response; pending deltas of
            // the same request are what it supersedes.
            if (
              pending !== undefined &&
              String(pending.requestId) === String(frame.turn.requestId)
            ) {
              pending = undefined;
              clearBeat();
            } else {
              flushPending();
            }
          } else {
            flushPending();
          }
          input.apply(frame);
        }
        retryMs = received ? 50 : Math.min(retryMs * 2, 2_000);
      } catch {
        if (!input.active() || input.signal.aborted) return;
        retryMs = Math.min(retryMs * 2, 2_000);
      }
      if (!replaced && input.active() && !input.signal.aborted) interrupt();
      await waitForWorkStreamReconnect(input.signal, retryMs);
    }
  } finally {
    if (input.active() && !input.signal.aborted) flushPending();
    else clearBeat();
  }
}

async function waitForWorkStreamReconnect(signal: AbortSignal, delayMs: number): Promise<void> {
  if (signal.aborted) return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(done, delayMs);
    const abort = () => done();
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      resolve();
    }
    signal.addEventListener("abort", abort, { once: true });
  });
}

/**
 * A folder thread in a Project on a server runs on the Octant Harness with every
 * tool on the server, so the view offers nothing that acts on this host: no
 * Browser, extension, image generation, or file mention, and only the Octant
 * Harness among runtimes. The host refuses each of them for such a thread.
 */
function withoutHostTools(props: FolderWorkspaceProps): FolderWorkspaceProps {
  const {
    browserAutomationClient: _browser,
    desktopPaneClient: _desktop,
    fileMentionClient: _files,
    imageGenerationClient: _images,
    imageResults: _imageResults,
    imageGenerationProfiles: _imageProfiles,
    serviceOfferClient: _offers,
    mutationClient: _mutations,
    ...rest
  } = props;
  return {
    ...rest,
    providerGroups: serverCheckoutThreadProviderGroups(
      props.providerGroups ?? [],
      THREAD_ROUTE.folder,
    ),
  };
}

export function FolderWorkspace(given: FolderWorkspaceProps) {
  const replyDetailLevel = useContext(ReplyDetailContext);
  // The pane header's place for the thread's own menu, as a text thread has.
  const headerActionsPlace = useContext(ThreadHeaderActionsContext);
  const [projectId, setProjectId] = useState<ProjectId | undefined>(given.initialThread?.projectId);
  const serverFolderProject = serverCodeProjectFor(
    useServerCodeProjects().folderProjects,
    projectId,
  );
  const props = serverFolderProject === undefined ? given : withoutHostTools(given);
  const readOnly = props.readOnly === true || props.transfer?.notice !== undefined;
  const archiveRestore = useArchivedThreadRestore();
  const onOpenCitedFile = props.onOpenCitedFile;
  const fileActions = useMemo(
    () => (onOpenCitedFile === undefined ? undefined : { openCitedFile: onOpenCitedFile }),
    [onOpenCitedFile],
  );
  const cloudMachineWakeNotice = useCloudMachineProjectWake({
    project: serverFolderProject,
    autoWake: !readOnly,
  });
  const [thread, setThread] = useState<ThreadWithFolderGrant | undefined>(props.initialThread);
  const [lessonSource, setLessonSource] = useState<{
    readonly threadId: string;
    readonly excerpt: string;
  }>();
  const repoLesson = props.serviceOfferClient?.repoLesson;
  const continuation = useContinuationInputPolicy(
    THREAD_ROUTE.folder,
    String(props.threadId),
    props.serverUrl,
  );
  const hostAccounts = useHostProviderAccounts();
  // A folder turn keeps the turn id its sender chose, which is how a turn an
  // outside agent sent is named for that agent.
  const senderOf = useTurnSenders();
  const turnSender = useCallback(
    (turn: FolderTurnState): MessageSender | undefined =>
      turn.delivery === undefined
        ? senderOf(turn.sender, String(props.threadId), String(turn.turnId), turn.prompt)
        : undefined,
    [props.threadId, senderOf],
  );
  const outlinePreview = useCallback(
    (rows: ReadonlyArray<FolderTranscriptRow>, index: number) =>
      folderTurnPreview(rows, index, turnSender),
    [turnSender],
  );
  const composerDraft = useComposerThreadDraft({
    mode: THREAD_ROUTE.folder,
    threadId: String(props.threadId),
    ...(props.draftStore === undefined ? {} : { store: props.draftStore }),
  });
  const prompt = composerDraft.text;
  const suggestionInput = useComposerSuggestionInput(prompt, (text) =>
    composerDraft.setDraft(text, text.length),
  );
  const providerFamily: ExtensionProviderFamily | undefined = providerFamilyForThread(
    props.providerGroups,
    thread?.providerInstanceId,
  );
  const trustNoticeProject = props.projects?.find(
    (entry) => entry.type === THREAD_ROUTE.folder && String(entry.id) === String(thread?.projectId),
  );
  const threadStrict =
    thread?.strict ??
    (thread?.fullAccessSandbox === true && thread.access === "full-access"
      ? true
      : resolveStrict({
          project:
            trustNoticeProject?.type === THREAD_ROUTE.folder ? trustNoticeProject : undefined,
          settings: { defaultStrict: props.folderDefaultStrict },
        }));
  const projectTrustNotice = useProjectTrustNotice({
    mode: THREAD_ROUTE.folder,
    threadId: String(props.threadId),
    projectId: thread?.projectId,
    providerInstanceId: thread?.providerInstanceId,
    strict: threadStrict,
  });
  // A thread on a server is offered only connectors reached over an address.
  const serverReach = useServerConnectorReach(
    props.extensionClient,
    serverFolderProject !== undefined,
  );
  const extensionDraft = useExtensionDraftSelections({
    ...(props.extensionClient === undefined ? {} : { client: props.extensionClient }),
    ...(serverReach === undefined ? {} : { serverReach }),
    mode: THREAD_ROUTE.folder,
    projectId: thread?.projectId ?? projectId ?? null,
    threadId: thread?.id ?? props.threadId,
    ...(providerFamily === undefined ? {} : { providerFamily }),
  });
  const providerMentions = useThreadProviderMentions(props.providerGroups, {
    kind: "thread",
    mode: THREAD_ROUTE.folder,
    threadId: String(props.threadId),
    projectId: thread?.projectId,
    providerInstanceId: thread?.providerInstanceId,
    executionPolicy:
      thread?.access === "auto-accept-edits" ? "auto-accept-edits" : "approval-gated",
  });
  const slash = useComposerSlashCommands({
    textarea: () => textareaRef.current,
    draft: composerDraft.text,
    onDraftChange: (next, caret) => composerDraft.setDraft(next, caret),
    onResolveExtensionReference: extensionDraft.resolveReference,
    provider: composerProviderCommands(props.providerGroups, thread?.providerInstanceId),
    providerMentions,
    serverReach,
  });
  const [loaded, setLoaded] = useState<WorkLoadedTurns>(
    () =>
      readRecentThreadWithFolderGrant(props.turnClient, String(props.threadId)) ?? NO_LOADED_TURNS,
  );
  useEffect(() => {
    rememberRecentFolderThread(props.turnClient, String(props.threadId), loaded);
  }, [loaded, props.threadId, props.turnClient]);
  const turns = loaded.turns;
  // The newest turn's task list, for the Tasks dock panel: the provider
  // restates its whole plan as a turn proceeds, so older lists are history,
  // and a list it cleared (an empty one) means there is no current list.
  const latestTasks = useMemo(() => {
    const turn = turns.findLast((candidate) => candidate.tasks !== undefined);
    if (turn?.tasks === undefined || turn.tasks.length === 0) return undefined;
    return {
      running: turn.status === "accepted" || turn.status === "running",
      startedAt: String(turn.acceptedAt),
      tasks: turn.tasks.map(threadTaskRow),
    };
  }, [turns]);
  usePublishThreadTaskList(String(props.threadId), latestTasks);
  // Each turn owns the subagents started between its start and the next
  // turn's: the host links a subagent to the thread, not to a turn.
  const nextTurnStart = useMemo(
    () => new Map(turns.map((turn, index) => [folderTurnKey(turn), turns[index + 1]?.acceptedAt])),
    [turns],
  );
  // Each turn's Strict notice is read against the turn before it.
  const previousStrictKept = useMemo(
    () => new Map(turns.map((turn, index) => [folderTurnKey(turn), turns[index - 1]?.strictKept])),
    [turns],
  );
  const previousStrictKeptOf = (turn: FolderTurnState) =>
    previousStrictKept.get(folderTurnKey(turn));
  const setTurns = useCallback(
    (update: (current: ReadonlyArray<FolderTurnState>) => ReadonlyArray<FolderTurnState>) =>
      setLoaded((current) => {
        const next = update(current.turns);
        return next === current.turns ? current : { ...current, turns: next };
      }),
    [],
  );
  const [earlierState, setEarlierState] = useState<"idle" | "loading" | "failed">("idle");
  const earlierAbort = useRef<AbortController | undefined>(undefined);
  const [retries, setRetries] = useState<ReadonlyMap<string, HarnessRetryNotice>>(() => new Map());
  const [pendingRequests, setPendingRequests] = useState<ReadonlyArray<WorkRequest>>([]);
  const [browserApprovals, setBrowserApprovals] = useState<ReadonlyArray<BrowserToolApproval>>([]);
  const [browserApprovalBusy, setBrowserApprovalBusy] = useState(false);
  const [browserApprovalMessage, setBrowserApprovalMessage] = useState<string | undefined>(
    undefined,
  );
  const [status, setStatus] = useState<string | undefined>(undefined);
  const [errorMessage, setErrorText] = useState<string | undefined>(undefined);
  // The turn a failed send named. A turn the host accepted and then could not
  // launch stands failed in the transcript, where its failure is told.
  const [errorTurnId, setErrorTurnId] = useState<FolderTurnId>();
  const setErrorMessage = useCallback(
    (next: SetStateAction<string | undefined>, turnId?: FolderTurnId) => {
      setErrorText(next);
      if (typeof next !== "function") setErrorTurnId(turnId);
    },
    [],
  );
  const errorToldInTranscript =
    errorTurnId !== undefined &&
    turns.some((turn) => String(turn.turnId) === String(errorTurnId) && turn.status === "failed");
  // Told there, it is not news again when that turn is later rewound away.
  useEffect(() => {
    if (errorToldInTranscript) setErrorMessage(undefined);
  }, [errorToldInTranscript, setErrorMessage]);
  const officeOpen = useRef(false);
  // Other reads share errorMessage. Only a fresh transcript snapshot can
  // establish recovery for an open local document.
  const [recoveringTranscript, setRecoveringTranscript] = useState<ThreadId>();
  // Retry now restarts the transcript read instead of waiting out its back-off.
  const [reloadToken, setReloadToken] = useState(0);
  const [toolCatalogHandoffRequired, setToolCatalogHandoffRequired] = useState(false);
  const [creating, setCreating] = useState(false);
  const [pendingUserTurn, setPendingUserTurn] = useState<{
    readonly threadId: string;
    readonly turnId: string;
    readonly text: string;
  }>();
  const harnessAsk = useThreadHarnessAsk();
  // What the card above the composer asks, which holds the running turn. Of
  // several, the stack shows the first and a later one waits behind it.
  const heldOn =
    pendingRequests.find((request) => request.status === "pending")?.detail.kind ?? harnessAsk;
  // A thread that is only read shows a provider's request, and no card of a lead's.
  const askedByCard = !readOnly || pendingRequests.some((request) => request.status === "pending");
  const [providerChanging, setProviderChanging] = useState(false);
  const [completing, setCompleting] = useState(false);
  const changeDriven = props.changeRevision !== undefined;
  const transcriptGeneration = useRef(0);
  const initialThread = useRef(props.initialThread);
  if (String(props.initialThread?.id) === String(props.threadId)) {
    initialThread.current = props.initialThread;
  } else if (String(initialThread.current?.id) !== String(props.threadId)) {
    initialThread.current = undefined;
  }
  const textareaRef = useRef<ComposerInputElement>(null);
  const stashSubmission = useRef<ComposerStashSubmission>(undefined);
  const typedScope = threadDraftScope(THREAD_ROUTE.folder, String(props.threadId));
  const artifactStep = useArtifactCommandStep(
    { mode: THREAD_ROUTE.folder, threadId: props.threadId, projectId: thread?.projectId ?? null },
    typedScope,
  );
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const currentThreadKeyRef = useRef(String(props.threadId));
  currentThreadKeyRef.current = String(props.threadId);
  const currentOriginRef = useRef(followUpOriginKey(props.hostId, String(props.threadId)));
  currentOriginRef.current = followUpOriginKey(props.hostId, String(props.threadId));
  const desktopDestination = useThreadDesktopDestination({
    client: props.desktopPaneClient,
    threadId: String(props.threadId),
    mode: THREAD_ROUTE.folder,
    enabled:
      props.desktopPaneClient !== undefined &&
      !readOnly &&
      thread !== undefined &&
      thread.lifecycle === "active" &&
      thread.completedAt === undefined,
  });
  const mentionListId = useId();
  const fileMentionListId = useId();
  const trimmed = prompt.trim();
  const completionLocked = thread?.completionConfirmed === true;
  // An archived thread is read here and takes no turn until it is restored;
  // the host clears a task's Done mark on Restore, and the Undo marks it again.
  // Restore goes to this window's own host, so another computer's thread
  // shows the notice without it.
  const archived = thread?.lifecycle === "archived";
  const restoreArchived = archiveRestore.restore;
  const restoreThread =
    readOnly ||
    onAnotherComputer(props.hostId) ||
    restoreArchived === undefined ||
    thread === undefined
      ? undefined
      : () =>
          restoreArchived({
            mode: THREAD_ROUTE.folder,
            threadId: String(thread.id),
            title: thread.title,
            ...(completionLocked ? { workDone: true } : {}),
          });
  const [deliveryChanging, setDeliveryChanging] = useState(false);
  const [confirmArtifacts, setConfirmArtifacts] = useState(false);
  // The account must allow Claude artifacts for the thread to choose them; a
  // thread that already chose them can always go back to Canvas. On a paired
  // browser, only a Full host-person session may choose hosted artifacts.
  const artifactsChoosable =
    thread !== undefined &&
    thread.lifecycle === "active" &&
    !readOnly &&
    (props.pairedDevice !== true || props.actsAsHostPerson === true) &&
    threadMayChooseArtifacts(
      props.providerGroups ?? [],
      thread.providerInstanceId,
      THREAD_ROUTE.folder,
    );
  const [accessChanging, setAccessChanging] = useState(false);
  // Work and Code share one set of levels; the composer moves this thread to
  // another one, and its next turn runs at it.
  const changeAccess = async (access: FolderThreadAccess, strict?: boolean | "inherit") => {
    if (thread === undefined || accessChanging) return;
    if (access === thread.access && strict === undefined) return;
    setAccessChanging(true);
    setErrorMessage(undefined);
    setToolCatalogHandoffRequired(false);
    try {
      const result = await props.threadClient.execute({
        kind: THREAD_COMMAND.folder.changeAccess,
        threadId: thread.id,
        expectedVersion: thread.version,
        access,
        ...(strict === undefined ? {} : { strict: strict === "inherit" ? null : strict }),
      });
      if (!("kind" in result) || result.kind !== "thread-updated") {
        setErrorMessage("This thread’s access could not be saved.");
        return;
      }
      setThread(result.thread);
      props.onThreadUpdated?.(result.thread);
    } catch {
      setErrorMessage("This thread’s access could not be saved.");
    } finally {
      setAccessChanging(false);
    }
  };
  const autoSupported =
    thread !== undefined &&
    (props.providerGroups ?? []).some(
      (group) =>
        String(group.instance.id) === String(thread.providerInstanceId) &&
        group.harnessAutoReview === "supported",
    );
  const changeDocumentDelivery = async (documentDelivery: ThreadDocumentDelivery) => {
    if (thread === undefined || deliveryChanging) return;
    setDeliveryChanging(true);
    setErrorMessage(undefined);
    setToolCatalogHandoffRequired(false);
    try {
      const result = await props.threadClient.execute({
        kind: THREAD_COMMAND.folder.changeDocumentDelivery,
        threadId: thread.id,
        expectedVersion: thread.version,
        documentDelivery,
      });
      if (!("kind" in result) || result.kind !== "thread-updated") {
        setErrorMessage("This thread’s document choice could not be saved.");
        return;
      }
      setThread(result.thread);
      props.onThreadUpdated?.(result.thread);
    } catch {
      setErrorMessage("This thread’s document choice could not be saved.");
    } finally {
      setDeliveryChanging(false);
      setConfirmArtifacts(false);
    }
  };
  // The next turn starts a new session with the conversation handed over as
  // text when the selected provider keeps its own session and the latest turn
  // ran on another provider, or is a fork's copy of a turn that ran in its
  // source; the person sees that boundary above the composer before sending.
  const latestTurn = turns.at(-1);
  const rewoundSinceLatestTurn =
    loaded.rewoundAfter !== undefined && loaded.rewoundAfter === newestFolderTurnKey(turns);
  const undelivered = undeliveredHandoff(
    latestTurn && { handoff: latestTurn.handoff, completed: latestTurn.status === "completed" },
  );
  // The session the next turn would take up, which is also the one a move to
  // another account could copy: the latest turn's own (not a fork's copy),
  // started, whole, not one a rewind left holding removed turns, and run in
  // the folder and binding the next turn will run in.
  const continuableSession =
    thread === undefined ||
    latestTurn === undefined ||
    latestTurn.carriedFrom !== undefined ||
    latestTurn.resumeCursor === undefined ||
    latestTurn.providerSessionId === undefined ||
    rewoundSinceLatestTurn ||
    undelivered !== undefined ||
    String(latestTurn.authority.bindingRevisionId) !== String(thread.bindingRevisionId) ||
    String(latestTurn.authority.workingDirectory) !== String(thread.workingDirectory ?? ".")
      ? undefined
      : latestTurn.authority;
  const latestStatus = latestTurn?.status;
  // A turn parked on a usage limit stops holding the thread once it has moved
  // off that account: the host records the released stop on the move, and the
  // queue reads the same record.
  const latestStopReleased =
    thread !== undefined &&
    latestTurn !== undefined &&
    parkedStopReleased(thread, String(latestTurn.turnId));
  const turnRunning =
    latestStatus === "accepted" ||
    latestStatus === "running" ||
    (latestStatus === "waiting" && !latestStopReleased);
  const pendingHandoff =
    thread === undefined
      ? undefined
      : pendingThreadHandoff({
          groups: props.providerGroups ?? [],
          selected: thread,
          latest: latestTurn?.authority,
          copyWithoutSession: latestTurn?.carriedFrom === undefined ? undefined : "fork",
          undelivered,
          turnGoing: turnRunning,
          noSessionToCopy: continuableSession === undefined,
        });
  const {
    serverUrl,
    windowCapability,
    sessionClient: givenSessionClient,
    unifiedThreadWaitsClient: givenUnifiedWaitsClient,
  } = props;
  const sessionClient = useMemo(
    () =>
      givenSessionClient ??
      (serverUrl === undefined || windowCapability === undefined
        ? undefined
        : createWorkSessionClient({ serverUrl, windowCapability })),
    [givenSessionClient, serverUrl, windowCapability],
  );
  const unifiedWaitsClient = useMemo(
    () =>
      givenUnifiedWaitsClient ??
      (givenSessionClient === undefined && serverUrl !== undefined && windowCapability !== undefined
        ? createUnifiedThreadWaitsClient({ serverUrl, windowCapability })
        : undefined),
    [givenUnifiedWaitsClient, givenSessionClient, serverUrl, windowCapability],
  );
  const sendKeys = useComposerSendKeys();
  const messageQueue = useThreadMessageQueue({
    mode: THREAD_ROUTE.folder,
    hostId: props.hostId,
    draft: {
      text: composerDraft.text,
      revision: composerDraft.revisionFor(String(props.threadId)),
      clear: composerDraft.clear,
    },
    onRecoveredRefused: createRecoveredRefusalCleanup({
      mode: THREAD_ROUTE.folder,
      discardAttachment: (threadId, attachmentId) =>
        props.turnClient?.discardAttachment(threadId, attachmentId),
    }),
    threadId: String(props.threadId),
    serverUrl: props.serverUrl,
    windowCapability: props.windowCapability,
    client: props.messageQueueClient,
  });
  const queueKeys = useQueueComposerKeys(messageQueue);
  // A rewind or fork acts on settled turns only, so either waits while any
  // turn of the thread is still going.
  const anyTurnActive = turns.some(
    (turn) => turn.status === "accepted" || turn.status === "running" || turn.status === "waiting",
  );
  const [rewind, setRewind] = useState<{
    readonly fromRequestId: FolderTurnRequestId;
    /** Absent when the person did not write the message, so nothing returns. */
    readonly prompt: string | undefined;
    readonly removedTurns: number;
    readonly busy: boolean;
    readonly message?: string;
  }>();
  const [forking, setForking] = useState(false);
  const [turnActionMessage, setTurnActionMessage] = useState<string>();

  /**
   * Rewind this thread in place to just before `from`. Work takes no file
   * checkpoints, so only the conversation goes back. The host journals the
   * removal; the removed message returns to the composer, which is how a sent
   * message is edited here, and the transcript is read again from the host.
   */
  async function runRewind() {
    const turnClient = props.turnClient;
    const open = rewind;
    if (turnClient?.rewindThread === undefined || open === undefined) return;
    setRewind({ ...open, busy: true });
    try {
      const result = await turnClient.rewindThread({
        kind: THREAD_COMMAND.folder.rewind,
        rewindId: decodeFolderTurnRequestId(globalThis.crypto.randomUUID()),
        threadId: props.threadId,
        fromRequestId: open.fromRequestId,
      });
      setRewind(undefined);
      if (open.prompt !== undefined) {
        composerDraft.setDraft(
          composerAfterRewind(result.prompt, composerDraft.text),
          result.prompt.length,
        );
      }
      setTurnActionMessage(
        open.prompt === undefined
          ? "Rewound the conversation."
          : "Rewound the conversation. Your message is back in the composer.",
      );
      const newest = await readNewestFolderTurns(
        turnClient,
        props.threadId,
        new AbortController().signal,
      );
      setLoaded({
        threadKey: String(props.threadId),
        turns: newest.turns,
        hasEarlier: newest.hasEarlier,
        offerEarlier: newest.hasEarlier,
        ...rewoundAfterRead(undefined, newest),
      });
    } catch (error) {
      setRewind({
        ...open,
        busy: false,
        message:
          error instanceof Error && error.message.length > 0
            ? error.message
            : "The rewind did not go through. Nothing changed.",
      });
    }
  }

  /**
   * Start a second thread carrying this one's conversation through `through`.
   * Nothing here changes; the host picks the turns, provider and model, and
   * the fork starts at Ask first.
   */
  async function forkThrough(through: FolderTurnState) {
    const open = props.onOpenFolderThread;
    if (open === undefined || thread === undefined) return;
    setTurnActionMessage(undefined);
    setForking(true);
    try {
      const result = await props.threadClient.execute({
        kind: THREAD_COMMAND.folder.fork,
        threadId: decodeThreadId(globalThis.crypto.randomUUID()),
        sourceThreadId: props.threadId,
        throughRequestId: through.requestId,
        title: workForkTitle(thread.title),
      });
      if ("kind" in result && result.kind === "thread-created") open(result.thread);
      else
        setTurnActionMessage(
          `${"message" in result ? result.message : "The thread could not be forked."} This thread is unchanged.`,
        );
    } catch {
      setTurnActionMessage("The thread could not be forked. This thread is unchanged.");
    } finally {
      setForking(false);
    }
  }

  /** Fork from here and Rewind to here, for one message of one turn. */
  function turnActionsFor(role: "user" | "assistant", turn: FolderTurnState) {
    const index = turns.findIndex((candidate) => candidate.requestId === turn.requestId);
    // From a person's message the fork runs through the reply before it and
    // the rewind removes this turn; from a reply, the fork runs through it and
    // the rewind removes the turns after it.
    const forkPoint = role === "assistant" ? turn : turns[index - 1];
    const rewindFrom = role === "user" ? turn : turns[index + 1];
    const actions: TurnAction[] = [];
    if (readOnly || anyTurnActive) return { actions, forkPoint: undefined, rewindFrom: undefined };
    if (forkPoint !== undefined && props.onOpenFolderThread !== undefined && thread !== undefined)
      actions.push({
        label: forking ? "Forking…" : "Fork from here",
        value: "fork",
        ...(forking ? { disabled: true } : {}),
      });
    if (rewindFrom !== undefined && props.turnClient?.rewindThread !== undefined)
      actions.push({ label: "Rewind to here…", value: "rewind" });
    return { actions, forkPoint, rewindFrom };
  }

  /** The foot line that ends a turn's reply, the same one Chat and Code draw. */
  /** Only what the person wrote comes back to their composer. */
  function mayResend(turn: FolderTurnState): boolean {
    return !readOnly && turn.delivery === undefined && turnSender(turn) === undefined;
  }

  /** Puts a turn's prompt back in the composer, before anything already written there. */
  function restorePrompt(prompt: string) {
    const next = composerAfterRewind(prompt, textareaRef.current?.value ?? composerDraft.text);
    composerDraft.setDraft(next, next.length);
    textareaRef.current?.focus();
  }

  /** Under the reply, where a thread opened at its end shows it. */
  function folderTurnResend(turn: FolderTurnState) {
    const outcome = turnHeaderOutcome(turn);
    return turn === latestTurn &&
      mayResend(turn) &&
      turn.failure?.usageLimit === undefined &&
      (outcome === "failed" || outcome === "interrupted") ? (
      <TurnResendAction
        onOpenProviders={
          stoppedByAccount(turn.failure?.message ?? "") ? props.onOpenSettings : undefined
        }
        onResend={() => restorePrompt(turn.prompt)}
      />
    ) : null;
  }

  function folderTurnActions(turn: FolderTurnState, copyValue: string | undefined) {
    const canFork = turnActionsFor("assistant", turn).actions.some(
      (action) => action.value === "fork",
    );
    return (
      <TurnActions
        answeredBy={turn.authority}
        providerGroups={props.providerGroups}
        at={turn.updatedAt}
        workedFor={turnWorkedFor(turnHeaderOutcome(turn), turn.acceptedAt, turn.updatedAt)}
        copyValue={copyValue}
        forkDisabled={forking}
        latest={String(turn.turnId) === String(turns.at(-1)?.turnId)}
        onFork={canFork ? () => onTurnAction("fork", "assistant", turn) : undefined}
        outcome={turnHeaderOutcome(turn)}
        readAloudOrigin={{ id: `work:${String(turn.turnId)}`, label: thread?.title ?? props.title }}
      />
    );
  }

  function onTurnAction(value: string, role: "user" | "assistant", turn: FolderTurnState) {
    const { forkPoint, rewindFrom } = turnActionsFor(role, turn);
    if (value === "fork" && forkPoint !== undefined) void forkThrough(forkPoint);
    else if (value === "rewind" && rewindFrom !== undefined) {
      const index = turns.findIndex((candidate) => candidate.requestId === rewindFrom.requestId);
      setTurnActionMessage(undefined);
      setRewind({
        fromRequestId: rewindFrom.requestId,
        // Only what the person wrote comes back to their composer.
        prompt:
          rewindFrom.delivery === undefined && turnSender(rewindFrom) === undefined
            ? rewindFrom.prompt
            : undefined,
        removedTurns: turns.length - index,
        busy: false,
      });
    }
  }
  const turnSendPreference = useTurnSendPreference();
  // A compaction a person asked for holds Send; one a rule started takes the
  // message into the queue, which sends it when the compaction ends.
  const compactionSend = useComposerCompactionSend();
  const followUpRoute: FollowUpRouteInput = {
    activeTurn: turnRunning,
    compactionSend,
    queue: messageQueue,
    turnSendPreference,
  };
  const queueFollowUp = shouldQueueFollowUp(followUpRoute);
  const preparingQueue = useRef(false);
  const runningTurn = turns.at(-1);
  const stoppableTurn =
    (runningTurn?.status === "accepted" || runningTurn?.status === "running") &&
    String(runningTurn.threadId) === String(props.threadId)
      ? runningTurn
      : undefined;
  const forceStop = useDelayedForceStop(
    stoppableTurn === undefined ? undefined : String(stoppableTurn.requestId),
    (props.providerGroups ?? []).find(
      (group) => String(group.instance.id) === String(stoppableTurn?.authority.providerInstanceId),
    )?.forceStop === "supported",
  );
  const onForceStop = async () => {
    if (props.turnClient === undefined || stoppableTurn === undefined) return;
    try {
      await props.turnClient.cancelFirstTurn({
        kind: THREAD_COMMAND.folder.forceStopTurn,
        requestId: stoppableTurn.requestId,
        threadId: stoppableTurn.threadId,
        turnId: stoppableTurn.turnId,
      });
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "The owned attempt could not be force-stopped.",
      );
    }
  };
  const onStop = useCallback(async () => {
    forceStop.requestStop();
    const turnClient = props.turnClient;
    const turn = stoppableTurn;
    if (turnClient === undefined || turn === undefined) return;
    const threadKey = String(props.threadId);
    try {
      await turnClient.cancelFirstTurn({
        kind: THREAD_COMMAND.folder.cancelTurn,
        requestId: turn.requestId,
        threadId: turn.threadId,
        turnId: turn.turnId,
      });
    } catch (error) {
      if (currentThreadKeyRef.current !== threadKey) return;
      setErrorMessage(
        error instanceof FolderTurnClientFailure
          ? error.message
          : "The turn could not be stopped. Try again.",
      );
    }
  }, [props.threadId, props.turnClient, stoppableTurn, forceStop.requestStop]);
  const resolveWorkRequest = useCallback(
    async (
      request: WorkRequest,
      resolution: WorkRequestResolution,
      beside: {
        readonly secretAnswer?: string;
        readonly declineReason?: string;
        readonly keepForSession?: true;
      } = {},
    ): Promise<false | { readonly declineReason?: ApprovalDeclineReasonOutcome }> => {
      const requestClient = props.requestClient;
      if (requestClient === undefined) return false;
      const threadKey = String(props.threadId);
      try {
        const result = await requestClient.execute({
          kind: "resolve-work-request",
          requestId: request.requestId,
          expectedVersion: request.version,
          resolution,
          // A secret question's answer and a decline reason ride beside the
          // resolution, never in it.
          ...(beside.secretAnswer === undefined ? {} : { secretAnswer: beside.secretAnswer }),
          ...(beside.declineReason === undefined ? {} : { declineReason: beside.declineReason }),
          ...(beside.keepForSession === true ? { keepForSession: true } : {}),
        });
        if (currentThreadKeyRef.current !== threadKey) return false;
        setStatus(undefined);
        setPendingRequests((current) =>
          current.filter((candidate) => String(candidate.requestId) !== String(request.requestId)),
        );
        const declineReason =
          result.kind === "work-request-resolved" ? result.declineReason : undefined;
        return declineReason === undefined ? {} : { declineReason };
      } catch (error) {
        if (currentThreadKeyRef.current !== threadKey) return false;
        // The host's refusal says why, as when the thread's permissions changed
        // since the request was asked and it asks again; a generic line would
        // make the next answer look like a retry of a lost delivery.
        setStatus(
          error instanceof WorkRequestClientFailure
            ? error.message
            : "The answer could not be delivered.",
        );
        return false;
      }
    },
    [props.requestClient, props.threadId],
  );
  const answerWorkRequest = useCallback(
    async (request: WorkRequest, resolution: WorkRequestResolution, secretAnswer?: string) =>
      (await resolveWorkRequest(
        request,
        resolution,
        secretAnswer === undefined ? {} : { secretAnswer },
      )) !== false,
    [resolveWorkRequest],
  );
  // A reason the runtime did not take with the denial follows as the next
  // message; one the queue refuses waits in the composer.
  const declineWorkApproval = async (request: WorkRequest, reason: string) => {
    const threadKey = String(props.threadId);
    const answered = await resolveWorkRequest(
      request,
      { kind: "approval", approved: false },
      { declineReason: reason },
    );
    if (answered === false) return false;
    if (answered.declineReason !== "delivered")
      await sendDeclineReasonAsMessage({
        queue: messageQueue,
        mode: THREAD_ROUTE.folder,
        reason,
        keepInComposer: (text) => {
          if (currentThreadKeyRef.current !== threadKey) return;
          // Read from the store: the person may have typed while the denial
          // and the queue answered, after this render captured its text.
          const next = withKeptText(composerDraft.readFor(threadKey)?.text ?? "", text);
          composerDraft.setDraft(next, next.length);
        },
      });
    return true;
  };

  const dismissWorkRequest = useCallback(
    async (request: WorkRequest) => {
      const requestClient = props.requestClient;
      if (requestClient === undefined) return;
      const threadKey = String(props.threadId);
      try {
        await requestClient.execute({
          kind: "cancel-work-request",
          requestId: request.requestId,
          expectedVersion: request.version,
        });
        if (currentThreadKeyRef.current !== threadKey) return;
        setStatus(undefined);
        setPendingRequests((current) =>
          current.filter((candidate) => String(candidate.requestId) !== String(request.requestId)),
        );
      } catch {
        if (currentThreadKeyRef.current === threadKey)
          setStatus("The question could not be dismissed.");
      }
    },
    [props.requestClient, props.threadId],
  );

  useEffect(() => {
    setPendingRequests([]);
    setErrorMessage(undefined);
    setToolCatalogHandoffRequired(false);
    setStatus(undefined);
    setEarlierState("idle");
    return () => earlierAbort.current?.abort();
  }, [props.threadId]);
  const loadEarlier = useCallback(async () => {
    const turnClient = props.turnClient;
    const oldest = loaded.turns[0];
    const threadKey = String(props.threadId);
    if (
      turnClient === undefined ||
      oldest === undefined ||
      !loaded.hasEarlier ||
      loaded.threadKey !== threadKey ||
      earlierState === "loading"
    ) {
      return;
    }
    earlierAbort.current?.abort();
    const abort = new AbortController();
    earlierAbort.current = abort;
    setEarlierState("loading");
    try {
      const page = await turnClient.transcriptWindow(
        props.threadId,
        { limit: FOLDER_TRANSCRIPT_PAGE_TURNS, before: oldest.requestId },
        abort.signal,
      );
      if (abort.signal.aborted) return;
      setLoaded((current) =>
        // A newest read that could not prove it touched this run replaced it
        // while the page loaded; the page belongs to a run that is gone.
        current.threadKey !== threadKey ||
        current.turns[0] === undefined ||
        folderTurnKey(current.turns[0]) !== folderTurnKey(oldest)
          ? current
          : {
              ...current,
              turns: prependEarlierTurns(current.turns, page.turns, folderTurnKey),
              hasEarlier: page.hasEarlier,
            },
      );
      setEarlierState("idle");
    } catch (error) {
      if (abort.signal.aborted) return;
      if (error instanceof FolderTurnClientFailure && error.status === 409) {
        // The turn this page was anchored on is no longer in the thread, so
        // the loaded run cannot be extended: start again from the newest page.
        try {
          const newest = await readNewestFolderTurns(turnClient, props.threadId, abort.signal);
          if (abort.signal.aborted) return;
          setLoaded((current) =>
            current.threadKey !== threadKey
              ? current
              : {
                  threadKey,
                  turns: newest.turns,
                  hasEarlier: newest.hasEarlier,
                  offerEarlier: current.offerEarlier || newest.hasEarlier,
                  ...rewoundAfterRead(current.rewoundAfter, newest),
                },
          );
          setEarlierState("idle");
          return;
        } catch {
          if (abort.signal.aborted) return;
        }
      }
      setEarlierState("failed");
    }
  }, [earlierState, loaded, props.threadId, props.turnClient]);
  const earlierRow: LoadEarlierMessagesState | undefined =
    !loaded.offerEarlier || loaded.threadKey !== String(props.threadId)
      ? undefined
      : earlierState === "loading" || earlierState === "failed"
        ? earlierState
        : loaded.hasEarlier
          ? "idle"
          : "none-left";
  const images = useFolderComposerImages();
  // A model that cannot read images may still take one when Sees images can
  // describe it; the host decides again when the turn starts.
  const seesImages = useSeesImages({
    readsImages: selectedModelReadsImages(props.providerGroups ?? [], {
      ...(thread === undefined ? {} : { providerInstanceId: thread.providerInstanceId }),
      ...(thread === undefined ? {} : { modelId: thread.modelId }),
    }),
    serverUrl: props.serverUrl,
    windowCapability: props.windowCapability,
    projectId: thread === undefined ? undefined : String(thread.projectId),
    providerInstanceId: thread === undefined ? undefined : String(thread.providerInstanceId),
    modelId: thread === undefined ? undefined : String(thread.modelId),
  });
  const imageSupport = seesImages.takesImages;
  const threadMentions = useThreadMentions({
    ...(props.threadMentionClient === undefined ? {} : { client: props.threadMentionClient }),
    ...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl }),
    ...(props.windowCapability === undefined ? {} : { windowCapability: props.windowCapability }),
    draft: prompt,
    trackerThreadId: String(props.threadId),
  });
  const mention = useThreadMentionTypeahead({
    mentions: threadMentions.composer,
    draft: prompt,
    onDraftChange: composerDraft.setDraft,
    textarea: () => textareaRef.current,
    disabled: creating || completionLocked,
  });
  const threadNotices = [
    ...(props.transfer?.forkNotice === undefined
      ? []
      : [{ key: "personal-move-fork", tone: "neutral" as const, text: props.transfer.forkNotice }]),
    ...(props.transfer?.notice === undefined
      ? []
      : [{ key: "personal-move", tone: "neutral" as const, text: props.transfer.notice }]),
    ...useThreadNotices(String(props.threadId)),
  ];
  const threadDropKey = useComposerThreadDropRegistration({
    enabled: threadMentions.composer !== undefined,
    currentThreadId: String(props.threadId),
    onDraftChange: composerDraft.setDraft,
    attachDroppedThread: threadMentions.attachDroppedThread,
  });
  const fileMentions = useWorkFileMentions({
    ...(props.fileMentionClient === undefined ? {} : { client: props.fileMentionClient }),
    threadId: props.threadId,
    draft: prompt,
    onDraftChange: composerDraft.setDraft,
    textarea: () => textareaRef.current,
    ...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl }),
    ...(props.windowCapability === undefined ? {} : { windowCapability: props.windowCapability }),
  });
  const fileMentionOpen = fileMentions.open && !mention.open;
  const stash: ComposerStashBinding = {
    typedScope,
    link: thread,
    submission: stashSubmission,
    target: {
      location: {
        host: props.hostId ?? "local",
        extensionScope: extensionDraft.scopeKey,
        mode: THREAD_ROUTE.folder,
        projectId: thread?.projectId ?? projectId ?? null,
        composerId: props.threadId,
        threadId: props.threadId,
        binding: thread?.bindingRevisionId ?? null,
      },
      attachmentLimit: MAX_FOLDER_TURN_ATTACHMENTS,
      attachmentByteLimit: MAX_FOLDER_ATTACHMENT_BYTES,
      readsImages: imageSupport !== false,
      context: ["file", "thread", "extension", "side-chat", "continuation"],
    },
    draft: {
      text: prompt,
      caret: textareaRef.current?.selectionStart ?? composerDraft.caretIndex,
      files: images.staged.map((attachment) => attachment.file),
      context: [
        ...fileMentions.selectedPaths.map((value) => ({ kind: "file" as const, value })),
        ...threadMentions.chips.map((value) => ({ kind: "thread" as const, value })),
        ...extensionDraft.stagedReceipts.map((value) => ({ kind: "extension" as const, value })),
        ...composerDraft.sideChatReturns.map((value) => ({ kind: "side-chat" as const, value })),
        ...(composerDraft.sideChatReturnsInvalid
          ? [{ kind: "side-chat" as const, value: null }]
          : []),
        ...(continuation.policy === "text-only"
          ? [{ kind: "continuation" as const, value: continuation.policy }]
          : []),
      ],
    },
    unavailable:
      creating ||
      thread === undefined ||
      completionLocked ||
      messageQueue.busy ||
      messageQueue.uncertain
        ? "Wait for this composer to be ready before moving the draft."
        : undefined,
    prepare: (next) => ({
      kind: "ready",
      apply: () => {
        images.replaceDraftFiles(next.files);
        fileMentions.restore(composerStashContextValues(next, "file"));
        threadMentions.restore(composerStashContextValues(next, "thread"));
        extensionDraft.restore(composerStashContextValues(next, "extension"));
        continuation.change(composerStashContextValues(next, "continuation")[0] ?? "preserve");
        composerDraft.restoreFor(props.threadId, recoveredComposerThreadDraft(next));
      },
    }),
  };
  const atMenu = useComposerAtMenu({
    agentScope:
      serverFolderProject !== undefined
        ? undefined
        : { mode: THREAD_ROUTE.folder, threadId: String(props.threadId) },
    modelGroups: serverFolderProject !== undefined ? undefined : props.providerGroups,
    provider: providerMentions,
    textarea: () => textareaRef.current,
    draft: composerDraft.text,
    onDraftChange: (next, caret) => composerDraft.setDraft(next, caret),
    onResolveExtensionReference: extensionDraft.resolveReference,
    serverReach,
    files: {
      open: fileMentionOpen,
      candidates: fileMentions.candidates,
      choose: fileMentions.choose,
    },
  });
  const returnCompaction = useComposerReturnCompaction();
  const canSubmit =
    !archived &&
    trimmed.length > 0 &&
    !creating &&
    !atMenu.resolving &&
    !slash.resolving &&
    !completionLocked &&
    canSubmitFollowUpState(followUpRoute) &&
    projectId !== undefined &&
    (props.turnClient !== undefined || props.mutationClient !== undefined);
  // Without a turn client there is no read to wait for.
  const firstPageSettled =
    props.turnClient === undefined || loaded.threadKey === String(props.threadId);
  const settledTurnCount = turns.filter(
    (turn) => turn.status !== "accepted" && turn.status !== "running" && turn.status !== "waiting",
  ).length;
  const revealTurnId = props.revealTurnId;
  const revealTurn =
    revealTurnId === undefined
      ? undefined
      : turns.find((turn) => String(turn.turnId) === String(revealTurnId));
  const onTurnRevealed = props.onTurnRevealed;
  useEffect(() => {
    if (revealTurnId === undefined || !firstPageSettled || revealTurn !== undefined) return;
    // The hit is older than the loaded run: walk back a page at a time so the
    // run stays contiguous with the newest turns. A thread with nothing
    // earlier no longer holds the turn (a rewind dropped it), and a failed
    // page leaves the reader at the newest turns with the Load earlier retry.
    if (!loaded.hasEarlier || earlierState === "failed") {
      onTurnRevealed?.();
      return;
    }
    if (earlierState === "idle") void loadEarlier();
  }, [
    earlierState,
    firstPageSettled,
    loadEarlier,
    loaded.hasEarlier,
    onTurnRevealed,
    revealTurn,
    revealTurnId,
  ]);
  const sideTasks = useThreadSideTasks();
  const finishedReceipts = useThreadFinishedReceipts();
  const loadedTurnIds = useMemo(() => new Set(turns.map((turn) => String(turn.turnId))), [turns]);
  const activePendingUserText =
    pendingUserTurn !== undefined &&
    pendingUserTurn.threadId === String(props.threadId) &&
    !loadedTurnIds.has(pendingUserTurn.turnId)
      ? pendingUserTurn.text
      : undefined;
  const transcriptRows = useMemo<ReadonlyArray<FolderTranscriptRow>>(() => {
    const rows: FolderTranscriptRow[] = [];
    // Only a settled first read can say the thread has no turns. Before it
    // arrives an existing thread looks the same as a new one, and the prompt
    // for a new thread would flash over the messages that are on their way.
    if (turns.length === 0 && firstPageSettled && activePendingUserText === undefined) {
      rows.push({ kind: "empty", key: "empty" });
    }
    // A key names the turn, never its position: earlier pages arrive above,
    // and the list keeps the reader's row in place by its key.
    const groups = props.providerGroups ?? [];
    for (const [turnIndex, turn] of turns.entries()) {
      const previousTurn = turnIndex > 0 ? turns[turnIndex - 1] : undefined;
      const handoffEntry = resolveTranscriptHandoff({
        previous: previousTurn?.authority,
        current: turn.authority,
        handoff: turn.handoff,
        disclosure:
          turn.handoff === undefined
            ? undefined
            : threadHandoffDisclosure(turn.handoff, (selection) =>
                handoffEndpointLabel(groups, hostAccounts, selection),
              ),
      });
      const head: FolderTranscriptRow = {
        kind: "head",
        key: `${String(turn.requestId)}-head`,
        turn,
        ...(handoffEntry !== undefined && turn.transcript.length === 0
          ? { handoff: handoffEntry }
          : {}),
      };
      let headPlaced = false;
      for (const [index, entry] of turn.transcript.entries()) {
        // The header opens the turn's first reply in the same row, as it does
        // in Chat and Code; a separate header row put a full row gap between
        // the header and the prose it introduces.
        const opensTurn = entry.role === "assistant" && !headPlaced;
        if (opensTurn) headPlaced = true;
        rows.push({
          kind: "message",
          key: `${String(turn.requestId)}-${entry.role}-${String(index)}`,
          entry,
          turn,
          streaming:
            turn.status === "running" || turn.status === "accepted" || turn.status === "waiting",
          ...(entry.role === "user" ? { at: turn.acceptedAt } : {}),
          ...(entry.role === "user" && turn.delivery !== undefined
            ? { delivered: true as const }
            : {}),
          ...(opensTurn ? { head: turn } : {}),
          // Keep the handoff on the turn's opening row so threadTurnSpans and
          // placeCompactions see the turn's real boundary and start timestamp.
          ...(index === 0 && handoffEntry !== undefined ? { handoff: handoffEntry } : {}),
        });
      }
      if (!headPlaced) rows.push(head);
      if (
        (turn.steeredResults !== undefined && turn.steeredResults.length > 0) ||
        (turn.steeredQuestions !== undefined && turn.steeredQuestions.length > 0)
      ) {
        rows.push({
          kind: "steered",
          key: `${String(turn.requestId)}-steered`,
          steered: turn.steeredResults ?? [],
          questions: turn.steeredQuestions ?? [],
        });
      }
      if (turn.steeredMessages !== undefined && turn.steeredMessages.length > 0) {
        rows.push({
          kind: "steered-messages",
          key: `${String(turn.requestId)}-steered-messages`,
          steered: turn.steeredMessages,
        });
      }
      // The provider's restated task list lands where the turn it belongs to
      // ends, so the transcript reads as what was said and then what it is
      // working through.
      if (turn.tasks !== undefined && turn.tasks.length > 0) {
        rows.push({
          kind: "tasks",
          key: `${String(turn.requestId)}-tasks`,
          turn,
          tasks: turn.tasks,
        });
      }
      // The running line closes the running turn, under its task list, so it
      // stays beside the newest content however long the turn grows.
      if (turnHeaderOutcome(turn) === "running") {
        rows.push({ kind: "live", key: `${String(turn.requestId)}-live`, turn });
      }
      // The files land after the turn that produced them, so the transcript
      // reads as what was said and then what came out of it.
      if (
        turn.wroteFiles !== undefined &&
        (turn.wroteFiles.truncated || turn.wroteFiles.paths.length > 0)
      ) {
        rows.push({
          kind: "files",
          key: `${String(turn.requestId)}-files`,
          wrote: turn.wroteFiles,
        });
      }
      // Offers sit after the reply that made them, the last one taking any
      // whose turn is not in what is loaded.
      const placement = {
        turnId: String(turn.turnId),
        last: turn === turns.at(-1),
        loadedTurnIds,
      };
      if (finishedReceiptsAfterTurn(finishedReceipts, placement).length > 0) {
        rows.push({
          kind: "finished-receipt",
          key: `${String(turn.requestId)}-finished-receipt`,
          ...placement,
        });
      }
      if (sideTasksAfterTurn(sideTasks, placement).length > 0) {
        rows.push({
          kind: "side-tasks",
          key: `${String(turn.requestId)}-side-tasks`,
          running:
            turn.status === "running" || turn.status === "accepted" || turn.status === "waiting",
          ...placement,
        });
      }
    }
    if (activePendingUserText !== undefined) {
      rows.push({ kind: "pending-user", key: "pending-user", text: activePendingUserText });
    }
    if (status !== undefined) rows.push({ kind: "status", key: "status", text: status });
    return rows;
  }, [
    activePendingUserText,
    finishedReceipts,
    firstPageSettled,
    hostAccounts,
    loadedTurnIds,
    props.providerGroups,
    sideTasks,
    status,
    turns,
  ]);
  // The turn's first row, whichever kind opens it (its prompt, or the header
  // a reply opens with), is where the reader lands.
  const continuedMessage = useContext(ContinuedMessageContext);
  const revealKey =
    revealTurn === undefined
      ? undefined
      : transcriptRows.find(
          (row) =>
            row.key.startsWith(`${String(revealTurn.requestId)}-`) &&
            (!continuedMessage ||
              (row.kind === "message" && row.entry.role === continuedMessage.role)),
        )?.key;

  useEffect(() => {
    const requestGeneration = ++transcriptGeneration.current;
    const streamAbort = new AbortController();
    let cancelled = false;
    const cached = readRecentThreadWithFolderGrant(props.turnClient, String(props.threadId));
    if (cached !== undefined) {
      setLoaded(cached);
      props.onDisplayReadyChange?.(true);
    } else {
      props.onDisplayReadyChange?.(false);
    }
    void (async () => {
      try {
        const thread =
          String(initialThread.current?.id) === String(props.threadId)
            ? initialThread.current
            : await findThreadWithFolderGrant(
                props.threadClient,
                String(props.threadId),
                streamAbort.signal,
              );
        if (cancelled || requestGeneration !== transcriptGeneration.current) return;
        if (thread === undefined) {
          composerDraft.purge(String(props.threadId));
          setErrorMessage("This thread is no longer available.");
          return;
        }
        setThread(thread);
        setProjectId(thread.projectId);
        const transcriptRead = async () => {
          const turnClient = props.turnClient;
          if (turnClient === undefined) {
            props.onDisplayReadyChange?.(true);
            return;
          }
          let retryMs = 250;
          let transcript: FolderNewestTurns;
          for (;;) {
            try {
              transcript = await readNewestFolderTurns(
                turnClient,
                props.threadId,
                streamAbort.signal,
              );
              break;
            } catch (error) {
              if (cancelled || streamAbort.signal.aborted) return;
              const permanentlyRefused =
                error instanceof FolderTurnClientFailure &&
                error.status >= 400 &&
                error.status < 500;
              if (!changeDriven || permanentlyRefused) throw error;
              setRecoveringTranscript(props.threadId);
              setErrorMessage(FOLDER_TRANSCRIPT_RECONNECTING_MESSAGE);
              await waitUntilDocumentVisible(streamAbort.signal);
              if (streamAbort.signal.aborted) return;
              await waitForWorkStreamReconnect(streamAbort.signal, retryMs);
              retryMs = Math.min(retryMs * 2, 2_000);
            }
          }
          if (cancelled || requestGeneration !== transcriptGeneration.current) return;
          setRecoveringTranscript(undefined);
          setErrorMessage((current) =>
            current === FOLDER_TRANSCRIPT_RECONNECTING_MESSAGE ? undefined : current,
          );
          setLoaded((current) =>
            withNewestFolderTurns(current, String(props.threadId), transcript),
          );
          props.onDisplayReadyChange?.(true);
          if (typeof turnClient.subscribe === "function") {
            void consumeFolderTurnStream({
              client: turnClient,
              threadId: props.threadId,
              afterSequence: transcript.liveCursor,
              signal: streamAbort.signal,
              active: () => !cancelled && requestGeneration === transcriptGeneration.current,
              officeOpen: () => officeOpen.current,
              recovering: (lost) => setRecoveringTranscript(lost ? props.threadId : undefined),
              apply: (frame) => {
                setTurns((current) => applyFolderTurnStreamFrame(current, frame));
                setRetries((current) => applyWorkRetryFrame(current, frame));
              },
              replace: (next) => {
                setLoaded((current) =>
                  withNewestFolderTurns(current, String(props.threadId), next),
                );
                setRetries(new Map());
              },
            });
          }
        };
        const requestRead = async () => {
          const requestClient = props.requestClient;
          if (requestClient === undefined) return;
          const requests = await requestClient.list(
            thread.projectId,
            props.threadId,
            streamAbort.signal,
          );
          if (cancelled || requestGeneration !== transcriptGeneration.current) return;
          const pending = requests.requests.filter((request) => request.status === "pending");
          setPendingRequests((current) => (samePollingData(current, pending) ? current : pending));
        };
        await Promise.all([transcriptRead(), requestRead()]);
      } catch {
        if (!cancelled) setErrorMessage("This thread could not be loaded.");
      }
    })();
    return () => {
      cancelled = true;
      streamAbort.abort();
      transcriptGeneration.current += 1;
    };
  }, [
    changeDriven,
    composerDraft.purge,
    props.onDisplayReadyChange,
    props.requestClient,
    props.threadClient,
    props.threadId,
    props.turnClient,
    reloadToken,
  ]);

  useEffect(() => {
    const next = props.initialThread;
    if (next === undefined || String(next.id) !== String(props.threadId)) return;
    setThread((current) => (samePollingData(current, next) ? current : next));
    setProjectId(next.projectId);
  }, [props.initialThread, props.threadId]);

  useEffect(() => {
    const turnClient = props.turnClient;
    const requestClient = props.requestClient;
    if (turnClient === undefined && requestClient === undefined) return;
    if (props.changeRevision !== undefined) return;
    let cancelled = false;
    const pollAbort = new AbortController();
    // A cycle that outlives the interval must finish before the next one
    // starts. Without this guard, a poll slower than the interval is always
    // superseded by the next tick's generation bump before its response
    // arrives, so a host that consistently takes longer than 1s to answer
    // would never see its transcript or pending requests update at all.
    let inFlight = false;
    const stop = scheduleVisibleInterval(() => {
      if (cancelled || inFlight || !documentIsVisible()) return;
      inFlight = true;
      const streamAvailable = typeof turnClient?.subscribe === "function";
      const requestGeneration = streamAvailable
        ? transcriptGeneration.current
        : ++transcriptGeneration.current;
      const transcript =
        turnClient === undefined || streamAvailable
          ? Promise.resolve()
          : readNewestFolderTurns(turnClient, props.threadId, pollAbort.signal).then((next) => {
              if (cancelled || requestGeneration !== transcriptGeneration.current) return;
              setLoaded((current) => withNewestFolderTurns(current, String(props.threadId), next));
            });
      const requests =
        requestClient === undefined || projectId === undefined
          ? Promise.resolve()
          : requestClient.list(projectId, props.threadId, pollAbort.signal).then((next) => {
              if (cancelled || requestGeneration !== transcriptGeneration.current) return;
              const pending = next.requests.filter((request) => request.status === "pending");
              setPendingRequests((current) =>
                samePollingData(current, pending) ? current : pending,
              );
            });
      void Promise.allSettled([transcript, requests]).finally(() => {
        inFlight = false;
      });
    }, 1_000);
    return () => {
      cancelled = true;
      pollAbort.abort();
      stop();
    };
  }, [projectId, props.changeRevision, props.requestClient, props.threadId, props.turnClient]);

  const schedulePendingRequestRefreshRef = useRef<(() => void) | undefined>(undefined);
  useEffect(() => {
    const requestClient = props.requestClient;
    if (requestClient === undefined || projectId === undefined) {
      schedulePendingRequestRefreshRef.current = undefined;
      return;
    }
    let active = true;
    let inFlight = false;
    let dirty = false;
    let lastStartedAt = Number.NEGATIVE_INFINITY;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refreshAbort = new AbortController();

    // Bounded throttle + dirty-rerun loop: continuous 200ms changeRevision ticks
    // from another streaming folder thread coalesce without aborting in-flight reads
    // or starving newly requested user input.
    const run = () => {
      if (!active) return;
      if (inFlight) {
        dirty = true;
        return;
      }
      const elapsed = Date.now() - lastStartedAt;
      if (elapsed < 250) {
        if (timer === undefined) {
          timer = setTimeout(() => {
            timer = undefined;
            run();
          }, 250 - elapsed);
        }
        return;
      }
      dirty = false;
      inFlight = true;
      lastStartedAt = Date.now();
      void requestClient
        .list(projectId, props.threadId, refreshAbort.signal)
        .then((next) => {
          if (!active) return;
          const pending = next.requests.filter((request) => request.status === "pending");
          setPendingRequests((current) => (samePollingData(current, pending) ? current : pending));
        })
        .catch(() => undefined)
        .finally(() => {
          inFlight = false;
          if (active && dirty) run();
        });
    };

    schedulePendingRequestRefreshRef.current = run;
    return () => {
      active = false;
      if (schedulePendingRequestRefreshRef.current === run) {
        schedulePendingRequestRefreshRef.current = undefined;
      }
      if (timer !== undefined) clearTimeout(timer);
      refreshAbort.abort();
    };
  }, [projectId, props.requestClient, props.threadId]);

  useEffect(() => {
    if (props.changeRevision === undefined || props.changeRevision <= 0) return;
    schedulePendingRequestRefreshRef.current?.();
  }, [projectId, props.changeRevision, props.requestClient, props.threadId]);

  const browserApprovalRevision = useThreadActivityRevision("toolApprovals");
  // A different thread or client starts clean; a notice never clears the list.
  useEffect(() => {
    setBrowserApprovals([]);
  }, [props.browserAutomationClient, props.threadId]);
  const refreshBrowserApprovals = useCallback(
    async (signal: AbortSignal) => {
      const client = props.browserAutomationClient;
      const listApprovals = client?.listApprovals;
      if (listApprovals === undefined) return;
      try {
        const approvals = await listApprovals.call(client, signal);
        if (signal.aborted) return;
        setBrowserApprovals((current) => {
          const next = approvals.filter(
            (approval) => String(approval.threadId) === String(props.threadId),
          );
          return samePollingData(current, next) ? current : next;
        });
      } catch {
        if (!signal.aborted) setBrowserApprovals([]);
      }
    },
    [props.browserAutomationClient, props.threadId],
  );
  useVisibleRefresh(
    refreshBrowserApprovals,
    browserApprovalRevision,
    useRequestRereadMs(
      browserApprovalRevision === undefined
        ? turnRunning
          ? 500
          : 5_000
        : THREAD_ACTIVITY_RECOVERY_MS,
    ),
  );

  const pendingBrowserApproval = browserApprovals[0];
  const decideBrowserApproval = async (
    decision: "approved" | "denied",
    remember?: "site" | "profile",
  ) => {
    if (
      pendingBrowserApproval === undefined ||
      props.browserAutomationClient?.decideApproval === undefined ||
      browserApprovalBusy
    ) {
      return;
    }
    setBrowserApprovalBusy(true);
    setBrowserApprovalMessage(undefined);
    try {
      await props.browserAutomationClient.decideApproval({
        approvalId: pendingBrowserApproval.approvalId,
        decision,
        ...(remember === "site" ? { remember: true } : {}),
        ...(remember === "profile" ? { rememberProfile: true } : {}),
      });
      setBrowserApprovals((current) =>
        current.filter((approval) => approval.approvalId !== pendingBrowserApproval.approvalId),
      );
      // An always-allow grant is journaled by the server, outside this
      // window's shell commands — the shell controller re-reads on the signal
      // so its next settings edit does not conflict on a stale version.
      if (decision === "approved" && remember !== undefined) announceShellSettingsWritten();
    } catch {
      setBrowserApprovalMessage(
        "Could not send the browser approval. Keep this open and try again.",
      );
    } finally {
      setBrowserApprovalBusy(false);
    }
  };

  /** Save the thread's choice of its agents' model under its current version. */
  const changeHelperModel = useCallback(
    async (helperModel: ThreadWithFolderGrant["helperModel"]) => {
      if (thread === undefined) return;
      setErrorMessage(undefined);
      try {
        const result = await props.threadClient.execute({
          kind: THREAD_COMMAND.folder.setHelperModel,
          threadId: thread.id,
          expectedVersion: thread.version,
          ...(helperModel === undefined ? {} : { helperModel }),
        });
        if (!("kind" in result) || result.kind !== "thread-updated") {
          setErrorMessage("The agents' model could not be saved.");
          return;
        }
        setThread(result.thread);
        props.onThreadUpdated?.(result.thread);
      } catch (error) {
        setErrorMessage(
          error instanceof Error ? error.message : "The agents' model could not be saved.",
        );
      }
    },
    [props.threadClient, thread],
  );

  const changeProvider = useCallback(
    async (selection: {
      readonly providerInstanceId: ProviderInstanceId;
      readonly modelId: ProviderModelId;
      readonly modelOptionValues?: ProviderModelOptionValues;
    }) => {
      if (
        thread === undefined ||
        thread.completionConfirmed === true ||
        providerChanging ||
        (selection.modelOptionValues === undefined &&
          selection.providerInstanceId === thread.providerInstanceId &&
          selection.modelId === thread.modelId)
      ) {
        return;
      }
      setProviderChanging(true);
      setErrorMessage(undefined);
      setToolCatalogHandoffRequired(false);
      setStatus(undefined);
      try {
        const result = await props.threadClient.execute({
          kind: THREAD_COMMAND.folder.changeProvider,
          threadId: thread.id,
          expectedVersion: thread.version,
          providerInstanceId: selection.providerInstanceId,
          modelId: selection.modelId,
          ...(selection.modelOptionValues === undefined
            ? {}
            : { modelOptionValues: selection.modelOptionValues }),
        });
        if (!("kind" in result) || result.kind !== "thread-updated") {
          setErrorMessage("The selected provider could not be applied.");
          return;
        }
        setThread(result.thread);
        props.onThreadUpdated?.(result.thread);
        setStatus(
          selection.modelOptionValues === undefined
            ? "Provider handoff ready for the next turn."
            : "Model options saved for the next turn.",
        );
      } catch {
        setErrorMessage("Could not use that provider. Pick a ready provider and model.");
      } finally {
        setProviderChanging(false);
      }
    },
    [props.threadClient, providerChanging, thread],
  );

  // The resume opt-in rides the ordinary serialized command path and answers
  // the updated thread, so the banner flips to its scheduled state only from
  // what the host journaled.
  const scheduleUsageResume = useCallback(
    (turnId: FolderTurnId) => {
      if (thread === undefined) return;
      const threadKey = currentThreadKeyRef.current;
      void props.threadClient
        .execute({
          kind: THREAD_COMMAND.folder.scheduleUsageResume,
          threadId: thread.id,
          expectedVersion: thread.version,
          turnId,
        })
        .then((result) => {
          // The workspace may have switched threads while the command was in
          // flight; only the initiating thread's answer is allowed to land.
          if (currentThreadKeyRef.current !== threadKey) return;
          if ("kind" in result && result.kind === "thread-updated") {
            setThread(result.thread);
            props.onThreadUpdated?.(result.thread);
            return;
          }
          setErrorMessage("The usage-limit resume could not be scheduled.");
        })
        .catch(() => {
          if (currentThreadKeyRef.current !== threadKey) return;
          setErrorMessage("The usage-limit resume could not be scheduled.");
        });
    },
    [props, thread],
  );

  const cancelUsageResume = useCallback(() => {
    if (thread === undefined) return;
    const threadKey = currentThreadKeyRef.current;
    void props.threadClient
      .execute({
        kind: THREAD_COMMAND.folder.cancelUsageResume,
        threadId: thread.id,
        expectedVersion: thread.version,
      })
      .then((result) => {
        if (currentThreadKeyRef.current !== threadKey) return;
        if ("kind" in result && result.kind === "thread-updated") {
          setThread(result.thread);
          props.onThreadUpdated?.(result.thread);
          return;
        }
        setErrorMessage("The scheduled resume could not be withdrawn.");
      })
      .catch(() => {
        if (currentThreadKeyRef.current !== threadKey) return;
        setErrorMessage("The scheduled resume could not be withdrawn.");
      });
  }, [props, thread]);

  // Shelving until the limit's reset rides the same serialized command path;
  // the host derives the wake time from the journaled stop, so a stale offer
  // is refused honestly rather than binding an old reset to a new run.
  const snoozeAtUsageReset = useCallback(() => {
    if (thread === undefined) return;
    const threadKey = currentThreadKeyRef.current;
    void props.threadClient
      .execute({
        kind: THREAD_COMMAND.folder.snoozeAtUsageReset,
        threadId: thread.id,
        expectedVersion: thread.version,
      })
      .then((result) => {
        if (currentThreadKeyRef.current !== threadKey) return;
        if ("kind" in result && result.kind === "thread-updated") {
          setThread(result.thread);
          props.onThreadUpdated?.(result.thread);
          return;
        }
        setErrorMessage("The thread could not be hidden until the limit resets.");
      })
      .catch(() => {
        if (currentThreadKeyRef.current !== threadKey) return;
        setErrorMessage("The thread could not be hidden until the limit resets.");
      });
  }, [props, thread]);

  // Resume now sends the stopped turn's own prompt again as the person's next
  // turn, the same continuation the host would send at the reset, through the
  // ordinary turn admission. The provider may still refuse it while the limit
  // holds; that answer is the provider's to give.
  const resumeFolderTurnNow = useCallback(
    async (stopped: FolderTurnState) => {
      if (
        thread === undefined ||
        props.turnClient === undefined ||
        thread.bindingRevisionId === undefined ||
        projectId === undefined ||
        creating
      ) {
        return;
      }
      const threadKey = currentThreadKeyRef.current;
      const turnId = decodeFolderTurnId(globalThis.crypto.randomUUID());
      setCreating(true);
      setErrorMessage(undefined);
      try {
        const started = await props.turnClient.startFirstTurn({
          kind: THREAD_COMMAND.folder.startTurn,
          ...(stopped.extensionSelections === undefined || stopped.extensionSelections.length === 0
            ? {}
            : { extensionSelections: stopped.extensionSelections }),
          requestId: decodeFolderTurnRequestId(globalThis.crypto.randomUUID()),
          threadId: props.threadId,
          turnId,
          prompt: stopped.prompt,
          authority: {
            hostId: props.hostId ?? LOCAL_HOST_ID,
            projectId,
            bindingRevisionId: thread.bindingRevisionId,
            workingDirectory: thread.workingDirectory ?? decodeThreadWorkingDirectory("."),
            ...(thread.workingFolderId === undefined
              ? {}
              : { workingFolderId: thread.workingFolderId }),
            confinementPosture: "project-root-confined",
            providerInstanceId: thread.providerInstanceId,
            modelId: thread.modelId,
          },
        });
        if (currentThreadKeyRef.current !== threadKey) return;
        if (started.kind !== "accepted") {
          setErrorMessage("The turn could not be started.");
          return;
        }
        setTurns((current) =>
          current.some((turn) => String(turn.requestId) === String(started.turn.requestId))
            ? current
            : [...current, started.turn],
        );
      } catch (error) {
        if (currentThreadKeyRef.current !== threadKey) return;
        setErrorMessage(
          error instanceof FolderTurnClientFailure
            ? error.message
            : "The turn could not be started.",
          answeredTurn(error, turnId),
        );
      } finally {
        setCreating(false);
      }
    },
    [creating, projectId, props.hostId, props.threadId, props.turnClient, thread],
  );

  const sendFolderTurn = useCallback(
    async (
      enqueue = false,
      toolCatalogHandoff = false,
      timing?: "next-turn",
      atSend?: {
        readonly text: string;
        readonly revision: number;
        readonly images?: ReadonlyArray<CapturedFolderImage>;
        readonly fileMentionPaths?: ReadonlyArray<string>;
      },
    ): Promise<boolean> => {
      if (
        thread !== undefined &&
        thread.bindingRevisionId === undefined &&
        props.turnClient !== undefined
      ) {
        setErrorMessage(
          "The Project folder is no longer approved. Rebind this thread before sending.",
        );
        return false;
      }
      if (
        thread === undefined ||
        thread.completionConfirmed === true ||
        providerChanging ||
        props.turnClient === undefined ||
        thread.bindingRevisionId === undefined ||
        projectId === undefined
      ) {
        return false;
      }
      const extensionSelections = extensionDraft.receipts.flatMap((receipt) =>
        receipt.selection === undefined ? [] : [receipt.selection],
      );
      if (composerDraft.sideChatReturnsInvalid) {
        setErrorMessage(
          "The Side Chat link is broken. Clear this draft and return the reply again before sending.",
        );
        return false;
      }
      const sideChatReturns = composerDraft.sideChatReturns;
      // Capture attachment membership before awaiting result-source lookup or
      // image scaling so files added mid-preparation stay staged for later.
      const capturedImages = atSend?.images ?? images.captureForSend();
      const capturedFileMentionPaths = atSend?.fileMentionPaths ?? [...fileMentions.selectedPaths];
      const draft = atSend?.text ?? composerDraft.text;
      const resultQuotes = resultQuotePlaces(typedScope, draft);
      const promptText = draft.includes(LEGACY_RESULT_REFERENCE_MARK)
        ? await promptWithReadableResultSources(draft)
        : draft;
      if (promptText.length === 0) return false;
      const retireStashRecovery = stashSubmission.current?.();
      const sendingThreadId = String(thread.id);
      const sendingOrigin = followUpOriginKey(props.hostId, sendingThreadId);
      const targetThreadId = props.threadId;
      const draftRevision = atSend?.revision ?? composerDraft.revisionFor(String(props.threadId));
      const attachmentIds: FolderAttachmentId[] = [];
      const turnClient = props.turnClient;
      let discarded = false;
      const discardUploadedAttachments = async (): Promise<void> => {
        if (discarded) return;
        discarded = true;
        await Promise.allSettled(
          attachmentIds.map((attachmentId) =>
            turnClient.discardAttachment(targetThreadId, attachmentId),
          ),
        );
      };
      let cancelLinks: CancelStorageLinks;
      const pendingTurnId = decodeFolderTurnId(globalThis.crypto.randomUUID());
      setCreating(true);
      setErrorMessage(undefined);
      setToolCatalogHandoffRequired(false);
      setStatus(undefined);
      if (!enqueue) {
        setPendingUserTurn({
          threadId: sendingThreadId,
          turnId: String(pendingTurnId),
          text: promptText,
        });
      }
      try {
        if (!mountedRef.current || currentOriginRef.current !== sendingOrigin) return false;
        await images.whenScaled(capturedImages);
        const staged = images.filesForSend(capturedImages);
        const fileMentionPaths = [...capturedFileMentionPaths];
        const threadMentionIds = await threadMentions.resolveForSend();
        const uploadResults = await Promise.allSettled(
          staged.map(async (file) => {
            const attachmentId = decodeFolderAttachmentId(globalThis.crypto.randomUUID());
            await turnClient.putAttachment({
              threadId: targetThreadId,
              attachmentId,
              displayName: file.name.trim() === "" ? "Pasted image" : file.name,
              mediaType: decodeFolderAttachmentMediaType(attachmentMediaType(file)),
              bytes: new Uint8Array(await file.arrayBuffer()),
            });
            attachmentIds.push(attachmentId);
            return attachmentId;
          }),
        );
        const orderedAttachmentIds: FolderAttachmentId[] = [];
        let firstUploadError: unknown = undefined;
        let hasUploadError = false;
        for (const result of uploadResults) {
          if (result.status === "fulfilled") {
            orderedAttachmentIds.push(result.value);
          } else if (!hasUploadError) {
            hasUploadError = true;
            firstUploadError = result.reason;
          }
        }
        if (hasUploadError) {
          throw firstUploadError;
        }
        if (!mountedRef.current || currentOriginRef.current !== sendingOrigin) {
          await discardUploadedAttachments();
          return false;
        }
        if (staged.length)
          cancelLinks = await bindStorageFiles(
            staged,
            targetThreadId,
            orderedAttachmentIds,
            thread,
          );
        if (cancelLinks && (!mountedRef.current || currentOriginRef.current !== sendingOrigin)) {
          await discardUploadedAttachments();
          return false;
        }
        if (enqueue) {
          const result = await messageQueue.enqueue(
            {
              mode: THREAD_ROUTE.folder,
              ...(continuation.policy === "text-only"
                ? { contextInputPolicy: continuation.policy }
                : {}),
              prompt: promptText,
              attachmentIds: orderedAttachmentIds,
              threadMentionIds,
              ...(sideChatReturns.length === 0 ? {} : { sideChatReturns }),
              fileMentionPaths,
              extensionSelections,
              ...(desktopDestination.selectionForSend === undefined
                ? {}
                : { computerUseDestination: desktopDestination.selectionForSend }),
              ...typedClaimFor(typedScope, promptText),
            },
            (messageId) => {
              rememberSentResultQuotes(typedScope, `${messageId}:0`, draft, resultQuotes);
              retireStashRecovery?.();
              continuation.reset();
              if (!mountedRef.current || currentOriginRef.current !== sendingOrigin) return;
              images.consume(staged, capturedImages);
              if (
                canClearFollowUpDraft({
                  mounted: mountedRef.current,
                  currentOrigin: currentOriginRef.current,
                  sentOrigin: sendingOrigin,
                  currentRevision: composerDraft.revisionFor(sendingThreadId),
                  sentRevision: draftRevision,
                })
              ) {
                composerDraft.clear();
                threadMentions.clear();
                fileMentions.clear();
                extensionDraft.clear();
              }
            },
            discardUploadedAttachments,
            { text: promptText, revision: draftRevision },
            timing,
          );
          if (result === "accepted") cancelLinks = undefined;
          return result === "accepted";
        }
        const started = await turnClient.startFirstTurn({
          kind: THREAD_COMMAND.folder.startTurn,
          ...(toolCatalogHandoff ? { toolCatalogHandoff: true } : {}),
          ...(continuation.policy === "text-only"
            ? { contextInputPolicy: continuation.policy }
            : {}),
          ...(extensionSelections.length === 0 ? {} : { extensionSelections }),
          ...(desktopDestination.selectionForSend === undefined
            ? {}
            : { computerUseDestination: desktopDestination.selectionForSend }),
          requestId: decodeFolderTurnRequestId(globalThis.crypto.randomUUID()),
          threadId: targetThreadId,
          turnId: pendingTurnId,
          prompt: promptText,
          ...typedClaimFor(typedScope, promptText),
          authority: {
            hostId: props.hostId ?? LOCAL_HOST_ID,
            projectId,
            bindingRevisionId: thread.bindingRevisionId,
            workingDirectory: thread.workingDirectory ?? decodeThreadWorkingDirectory("."),
            ...(thread.workingFolderId === undefined
              ? {}
              : { workingFolderId: thread.workingFolderId }),
            confinementPosture: "project-root-confined",
            providerInstanceId: thread.providerInstanceId,
            modelId: thread.modelId,
          },
          ...(orderedAttachmentIds.length === 0 ? {} : { attachmentIds: orderedAttachmentIds }),
          ...(threadMentionIds.length === 0 ? {} : { threadMentionIds }),
          ...(sideChatReturns.length === 0 ? {} : { sideChatReturns }),
          ...(fileMentionPaths.length === 0 ? {} : { fileMentionPaths: [...fileMentionPaths] }),
        });
        if (started.kind !== "accepted") {
          await discardUploadedAttachments();
          if (mountedRef.current && currentOriginRef.current === sendingOrigin) {
            setErrorMessage("The turn could not be started.");
          }
          return false;
        }
        cancelLinks = undefined;
        rememberSentResultQuotes(typedScope, `${started.turn.turnId}:0`, draft, resultQuotes);
        retireStashRecovery?.();
        continuation.reset();
        if (mountedRef.current && currentOriginRef.current === sendingOrigin) {
          images.consume(staged, capturedImages);
          // Do not clear text typed while this send was resolving, even when it
          // happens to be identical to the text this send carried.
          if (
            canClearFollowUpDraft({
              mounted: mountedRef.current,
              currentOrigin: currentOriginRef.current,
              sentOrigin: sendingOrigin,
              currentRevision: composerDraft.revisionFor(sendingThreadId),
              sentRevision: draftRevision,
            })
          ) {
            composerDraft.clear();
            threadMentions.clear();
            fileMentions.clear();
            extensionDraft.clear();
          }
          setTurns((current) =>
            current.some((turn) => String(turn.requestId) === String(started.turn.requestId))
              ? current
              : [...current, started.turn],
          );
          textareaRef.current?.focus();
        }
        return true;
      } catch (error) {
        await discardUploadedAttachments();
        if (mountedRef.current && currentOriginRef.current === sendingOrigin) {
          setToolCatalogHandoffRequired(
            error instanceof FolderTurnClientFailure && error.category === "tools-changed",
          );
          setErrorMessage(
            error instanceof FolderTurnClientFailure || error instanceof StorageSelectionError
              ? error.message
              : "The turn could not be started.",
            answeredTurn(error, pendingTurnId),
          );
        }
        return false;
      } finally {
        if (cancelLinks) await cancelLinks();
        setPendingUserTurn((current) =>
          current?.turnId === String(pendingTurnId) ? undefined : current,
        );
        setCreating(false);
      }
    },
    [
      continuation.policy,
      composerDraft,
      desktopDestination.selectionForSend,
      fileMentions,
      images,
      projectId,
      props.hostId,
      props.threadId,
      props.turnClient,
      providerChanging,
      thread,
      threadMentions,
      extensionDraft,
      messageQueue,
    ],
  );
  // ⌘↩ (Ctrl+↩) sends this one message the opposite way to this client's
  // choice for messages sent while a turn runs.
  const submit = useCallback(
    async (opposite = false): Promise<boolean> => {
      if (!canSubmit || preparingQueue.current) return false;
      if (!fileMentions.selectedPaths.length && atMenu.reviewMove()) return false;
      // The draft as it was at Send. The person can type while the host
      // answers the compaction request below; that edit stays in the
      // composer, and only this text is sent. `/deck` and its kin open the
      // thread's artifact, or become a plain request, first.
      const threadKey = String(props.threadId);
      const revision = composerDraft.revisionFor(threadKey);
      // Capture attachment membership and file mentions before async
      // preparation (artifact step or return compaction) so files added while
      // preparing stay staged for the next message.
      const capturedImages = images.captureForSend();
      const capturedFileMentionPaths = [...fileMentions.selectedPaths];
      // A bare command empties the composer at once, and its draft comes
      // back when the thread's artifacts cannot be read.
      const held = composerDraft.readFor(threadKey);
      let cleared: number | undefined;
      const step = await artifactStep(composerDraft.text, {
        clear: () => {
          composerDraft.clearFor(threadKey);
          cleared = composerDraft.revisionFor(threadKey);
        },
        restore: () => {
          if (held !== undefined && composerDraft.revisionFor(threadKey) === cleared)
            composerDraft.restoreFor(threadKey, held);
        },
      });
      if (step.kind === "opened") return true;
      if (step.kind === "refused") {
        setErrorMessage(step.message);
        return false;
      }
      const atSend = {
        text: step.text,
        revision,
        images: capturedImages,
        fileMentionPaths: capturedFileMentionPaths,
      };
      // "Compact first" on a thread whose cache has expired: the message waits
      // in the queue, which the host holds until the compaction ends.
      const plan = await resolveFollowUpSubmission(followUpRoute, {
        opposite,
        ...(props.turnClient === undefined
          ? {}
          : {
              preflightCompaction: async () =>
                (await returnCompaction.beforeSend(messageQueue.available)) === "compacting",
            }),
      });
      if (plan.kind === "blocked") return false;
      if (plan.kind === "enqueue") {
        preparingQueue.current = true;
        try {
          return await sendFolderTurn(true, false, plan.timing, atSend);
        } finally {
          preparingQueue.current = false;
        }
      }
      if (!canSubmit || projectId === undefined) {
        return false;
      }
      if (props.turnClient !== undefined)
        return await sendFolderTurn(false, false, undefined, atSend);
      if (props.mutationClient === undefined) return false;
      const retireStashRecovery = stashSubmission.current?.();
      setCreating(true);
      setErrorMessage(undefined);
      setToolCatalogHandoffRequired(false);
      setStatus(undefined);
      try {
        const reply = await props.mutationClient.mutate({
          kind: "create-artifact",
          requestId: decodeWorkMutationRequestId(globalThis.crypto.randomUUID()),
          projectId,
          format: "markdown",
          displayName: artifactNameFromPrompt(trimmed),
          content: trimmed,
          threadId: props.threadId,
        });
        if (reply.outcome.kind !== "created") {
          setErrorMessage("The artifact could not be created.");
          return false;
        }
        retireStashRecovery?.();
        composerDraft.clear();
        setStatus(`Created ${reply.outcome.artifact.displayName} in the bound folder.`);
        textareaRef.current?.focus();
      } catch {
        setErrorMessage("Could not create the artifact. Check the Project status.");
      } finally {
        setCreating(false);
      }
      // An artifact is not a message to the thread, so there is nothing to go on from.
      return false;
    },
    [
      artifactStep,
      atMenu,
      fileMentions.selectedPaths,
      images,
      extensionDraft,
      canSubmit,
      composerDraft,
      projectId,
      props.mutationClient,
      props.threadId,
      props.turnClient,
      sendFolderTurn,
      compactionSend,
      returnCompaction,
      messageQueue,
      trimmed,
      turnRunning,
      turnSendPreference,
    ],
  );

  const reopenCompleted = useCallback(async () => {
    if (thread === undefined || completing) return;
    if (thread.completionConfirmed !== true && thread.completedAt === undefined) return;
    setCompleting(true);
    setErrorMessage(undefined);
    setStatus(undefined);
    try {
      const result = await props.threadClient.execute({
        kind: THREAD_COMMAND.folder.reopen,
        threadId: thread.id,
        expectedVersion: thread.version,
      });
      if (!("kind" in result) || result.kind !== "thread-updated") {
        setErrorMessage("This thread could not be reopened.");
        return;
      }
      setThread(result.thread);
      props.onThreadUpdated?.(result.thread);
    } catch {
      setErrorMessage("This thread could not be reopened. Try again.");
    } finally {
      setCompleting(false);
    }
  }, [completing, props.threadClient, thread]);

  const folderDrops = useDroppedFolderMentions({
    scope: { mode: THREAD_ROUTE.folder, threadId: props.threadId },
    draft: prompt,
    onDraftChange: (text, caret) => rememberDraft(text, caret),
    textarea: () => textareaRef.current,
    serverUrl: props.serverUrl,
    windowCapability: props.windowCapability,
    hostId: props.hostId,
    refused: serverFolderProject !== undefined || creating || completionLocked,
    onFiles: (files) =>
      void attachAllowingFiles(
        files,
        imageSupport,
        images.attach,
        images.refuse,
        "Choose an image-capable model to attach images.",
      ),
  });
  // A picture marked up in this thread's Browser arrives here as a file and
  // meets the same checks as one dropped on the composer.
  // Offers wait until this thread is read, so its model's image check applies,
  // and while the host is asked whether Sees images can describe a picture.
  useThreadImageOffers(
    thread === undefined ||
      String(thread.id) !== String(props.threadId) ||
      seesImages.pending === true
      ? undefined
      : threadImageOfferKey(THREAD_ROUTE.folder, String(props.threadId)),
    (file, arrival): ThreadImageVerdict => {
      let reason: string | undefined;
      // A file dropped on the sidebar row arrives here too; only a picture
      // needs a model that reads images, as on a drop on the composer.
      if (imageSupport === false && isImageAttachment(file)) {
        reason = "Choose an image-capable model to attach images.";
        images.refuse(reason);
      } else {
        reason = images.attach([file]);
      }
      if (reason !== undefined) return { status: "refused", reason };
      if (arrival === "live") textareaRef.current?.focus();
      return { status: "accepted" };
    },
  );
  function attachFromTransfer(items: DataTransfer | null): boolean {
    if (items === null) return false;
    if (!clipboardHasImage(items)) return false;
    if (imageSupport === false) {
      images.refuse("This model cannot read images. Pick one that can.");
      return true;
    }
    return images.consumePaste(items);
  }

  const restoredCaret = composerDraft.caretIndex;
  const restoredLength = prompt.length;
  useLayoutEffect(() => {
    applyComposerCaret(textareaRef.current, restoredCaret, restoredLength);
    // Restore only when this thread's composer is shown, not on every keystroke.
  }, [props.threadId]);

  function handleKeyDown(event: KeyboardEvent<ComposerInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (atMenu.handleKeyDown(event)) return;
    if (slash.handleKeyDown(event)) return;
    if (mention.handleKeyDown(event)) return;
    if (fileMentions.handleKeyDown(event)) return;
    if (suggestionInput.handleSuggestionKey(event)) return;
    if (queueKeys.takeKey(event, connectionLost)) return;
    if (sendKeys.sendsAndGoesNext(event)) {
      event.preventDefault();
      // Only once the host has accepted the message: a refusal keeps the
      // person here with the draft and the refusal shown.
      void submit().then((accepted) => {
        if (accepted) openNextWaitingThread();
      });
      return;
    }
    const intent = sendKeys.intentOf(event, prompt);
    if (intent !== undefined) {
      event.preventDefault();
      void submit(intent === "send-other");
    }
  }

  function rememberDraft(text: string, caretIndex: number | null) {
    if (caretIndex === null) composerDraft.setDraft(text);
    else composerDraft.setDraft(text, caretIndex);
  }

  function syncMentions(value: string, caret: number | null) {
    slash.sync(value, caret);
    const choosingComputer = atMenu.sync(value, caret);
    mention.sync(value, caret);
    fileMentions.sync(value, choosingComputer ? null : caret);
  }

  const project = props.projects?.find(
    (entry) => entry.type === THREAD_ROUTE.folder && String(entry.id) === String(thread?.projectId),
  );
  const folderUnavailable =
    project?.type === THREAD_ROUTE.folder &&
    thread?.workingFolderId !== undefined &&
    !(project.workingFolders ?? []).some((folder) => folder.id === thread.workingFolderId);
  // A server thread's folder is named where it is: `alias:folder` on its server.
  const folder = thread?.workingDirectory;
  const serverPlace =
    thread === undefined || serverFolderProject === undefined ? undefined : (
      <ComposerServerPlace
        location={
          folder === undefined || folder === "."
            ? serverFolderProject.location
            : `${serverFolderProject.location.replace(/[/\\]+$/, "")}/${folder}`
        }
      />
    );
  // The transcript draws the inline Canvases and the card list the rest.
  const threadCanvases = useThreadCanvasCards({
    client: props.canvasClient,
    mode: THREAD_ROUTE.folder,
    threadId: props.threadId,
    projectId: projectId ?? null,
    // A settled turn may have authored a Canvas; re-read the cards so the
    // document appears without reopening the thread.
    refreshKey: settledTurnCount,
    ...(props.onCanvasReferencesObserved === undefined
      ? {}
      : {
          onCardsObserved: (cards: ReadonlyArray<CanvasThreadReferenceCard>) =>
            props.onCanvasReferencesObserved?.(String(props.threadId), cards),
        }),
  });
  // The transcript draws each image after the turn that made it; the trail
  // below the transcript shows the rest.
  const threadImages = useGeneratedImageJobs({
    client: props.imageGenerationClient ?? props.imageResults,
    threadKind: "thread.folder",
    scopeId: decodeImageGenerationScopeId(String(props.threadId)),
  });
  const canvasClient = props.canvasClient;
  const openInSidebar = props.onOpenCanvasInSidebar;
  const canvasPlacement = placeThreadCanvases(
    threadTurnSpans(
      transcriptRows,
      (row) => row.key,
      (row) => (row.kind === "message" && row.entry.role === "user" ? row.at : undefined),
      (row) => row.kind === "message" && row.entry.role === "assistant",
      (row) => (row.kind === "message" ? row.turn.turnId : undefined),
    ),
    threadCanvases.cards,
  );
  const turnSpans = threadTurnSpans(
    transcriptRows,
    (row) => row.key,
    (row) => (row.kind === "message" && row.entry.role === "user" ? row.at : undefined),
  );
  const [openedWorkers] = useState(() => new Set<string>());
  const workerGroups =
    props.coordinatorWorkers === undefined
      ? undefined
      : placeWorkerGroups(props.coordinatorWorkers, turnSpans, openedWorkers);
  const isCoordinatorConversation =
    props.coordinatorWorkers !== undefined || props.projectConversation === true;
  const imagePlacement = placeByTurn(
    turnSpans,
    threadImages.jobs,
    (job) => String(job.createdAt),
    (job) => String(job.id),
  );
  const turnsWithRowDeliverable = new Set<string>();
  const turnsWithImageResult = new Set<string>();
  for (const row of transcriptRows) {
    if (!("turn" in row) || row.turn === undefined) continue;
    const turnId = String(row.turn.turnId);
    if (
      (canvasPlacement.byRow.get(row.key)?.length ?? 0) > 0 ||
      (canvasPlacement.beforeReply.get(row.key)?.length ?? 0) > 0 ||
      (workerGroups?.afterRow(row.key) !== null && workerGroups?.afterRow(row.key) !== undefined)
    ) {
      turnsWithRowDeliverable.add(turnId);
    }
    if ((imagePlacement.byRow.get(row.key)?.length ?? 0) > 0) {
      turnsWithImageResult.add(turnId);
    }
  }
  const latestTurnId = latestTurn === undefined ? undefined : String(latestTurn.turnId);
  const groupedTranscriptRows = groupCoordinatorTranscriptItems(transcriptRows, {
    enabled: isCoordinatorConversation && isQuietCoordinatorReplyDetail(replyDetailLevel),
    keyOf: workRowKey,
    exchangeIdOf: (row) =>
      "turn" in row && row.turn !== undefined ? String(row.turn.turnId) : undefined,
    isRunning: (row) =>
      "turn" in row &&
      row.turn !== undefined &&
      (row.turn.status === "accepted" || row.turn.status === "running"),
    classify: (row) => {
      if (!("turn" in row) || row.turn === undefined) return "visible";
      const turn = row.turn;
      const turnId = String(turn.turnId);
      const sender = turnSender(turn);
      const turnOutcome = extractFolderTurnMaterialOutcome(turn);
      const turnPendingRequests =
        latestTurnId !== undefined && turnId === latestTurnId
          ? pendingRequests.filter((request) => request.status === "pending")
          : [];
      const hasPendingRequest =
        turnOutcome.hasPendingRequest === true || turnPendingRequests.length > 0;
      const hasPlanChange =
        turnOutcome.hasPlanChange === true ||
        turnPendingRequests.some(
          (request) =>
            request.detail.kind === "approval" && request.detail.levelChange !== undefined,
        );
      const hasCredential =
        turnOutcome.hasCredential === true ||
        turnPendingRequests.some(
          (request) => request.detail.kind === "user-input" && request.detail.secret === true,
        );
      const hasDeliverable =
        turnOutcome.hasDeliverable === true || turnsWithRowDeliverable.has(turnId);
      const hasImageResult =
        turnOutcome.hasImageResult === true || turnsWithImageResult.has(turnId);
      return classifyCoordinatorTurnVisibility({
        level: replyDetailLevel,
        sender,
        ...turnOutcome,
        hasPendingRequest,
        hasPlanChange,
        hasCredential,
        hasDeliverable,
        hasImageResult,
      });
    },
  });
  const resolvedRevealKey = resolveCoordinatorTranscriptRevealKey(
    groupedTranscriptRows,
    workRowKey,
    revealKey,
  );
  const imageClient = props.imageGenerationClient ?? props.imageResults;
  const imageProfiles = props.imageGenerationProfiles;
  const saveGeneratedImage = (job: ImageJob, artifact: ImageArtifactRecord) => {
    void props.imageGenerationClient
      ?.save({
        jobId: job.id,
        attachmentId: artifact.attachmentId,
        relativePath: `generated/${String(artifact.attachmentId).slice(0, 8)}.png`,
      })
      .then((result) => {
        if (result.status === "saved") setStatus(`Saved ${result.relativePath}.`);
        else setStatus(result.reason);
      })
      .catch(() => {
        setStatus("The image could not be saved.");
      });
  };

  // Offered once: an answer either way is the thread's journaled choice.
  const artifactsOfferRow = threadArtifactsOfferRow({
    choosable: artifactsChoosable && !completionLocked,
    documentDelivery: thread?.documentDelivery,
    rowKeys: transcriptRows.map((row) => row.key),
    canvasesByRow: canvasesByTurnRow(canvasPlacement),
  });

  const taskActions: ReadonlyArray<ComposerThreadAction> =
    thread?.lifecycle !== "active" || completionLocked
      ? []
      : thread.documentDelivery === "native-artifacts"
        ? [
            {
              about: "thread",
              icon: <Layers aria-hidden="true" size={16} />,
              label: "Use Octant artifacts instead of Claude artifacts",
              disabled: deliveryChanging,
              onSelect: () => void changeDocumentDelivery("canvas"),
            },
          ]
        : artifactsChoosable
          ? [
              {
                about: "thread",
                icon: <Layers aria-hidden="true" size={16} />,
                label: "Use Claude artifacts instead of Octant artifacts",
                disabled: deliveryChanging,
                onSelect: () => setConfirmArtifacts(true),
              },
            ]
          : [];

  const sideChatNotice = sideChatDraftNotice({
    count: composerDraft.sideChatReturns.length,
    invalid: composerDraft.sideChatReturnsInvalid,
    onClear: composerDraft.clear,
  });

  // A pending question or approval, docked above the composer where it is
  // answered, rather than a row that scrolls away with the transcript.
  function renderRequest(request: WorkRequest) {
    if (!readOnly && props.requestClient !== undefined && request.detail.kind === "approval") {
      const levelChange = request.detail.levelChange;
      return (
        <ProviderApprovalPrompt
          kind={toolKind(request.detail.action)}
          onAnswer={(decision) => {
            void answerWorkRequest(request, {
              kind: "approval",
              approved: decision === "approved",
            });
          }}
          {...(request.detail.answers?.reason === true
            ? { declineWithReason: (reason: string) => declineWorkApproval(request, reason) }
            : {})}
          {...(request.detail.answers?.session === undefined
            ? {}
            : {
                onAllowForSession: async () =>
                  (await resolveWorkRequest(
                    request,
                    { kind: "approval", approved: true },
                    { keepForSession: true },
                  )) !== false,
                sessionOnly: request.detail.answers.session === "only",
              })}
          {...approvalAsk(
            // A description that already names its tool is not headed with it again.
            request.detail.description
              .toLowerCase()
              .startsWith(`${request.detail.action.toLowerCase()} `)
              ? request.detail.description
              : `${request.detail.action}: ${request.detail.description}`,
            request.detail.answers,
          )}
          {...(thread === undefined ? {} : { reason: approvalReason(workModeOf(thread.access)) })}
          {...(levelChange === undefined
            ? {}
            : {
                levelChange: {
                  to: levelChange.to,
                  ...(levelChange.plan === undefined ? {} : { plan: levelChange.plan }),
                  strict: threadStrict,
                },
              })}
        />
      );
    }
    if (!readOnly && props.requestClient !== undefined && request.detail.kind === "user-input") {
      return (
        <ProviderQuestionCard
          onDismiss={
            request.detail.questionnaire === undefined
              ? undefined
              : () => {
                  void dismissWorkRequest(request);
                }
          }
          draftIdentity={{
            scope: threadDraftScope(THREAD_ROUTE.folder, String(props.threadId)),
            requestId: String(request.requestId),
          }}
          {...(request.detail.questionnaire === undefined
            ? {}
            : { questionnaire: request.detail.questionnaire })}
          onAnswer={(answer) => {
            if (request.detail.kind === "user-input" && request.detail.secret)
              return answerWorkRequest(request, { kind: "user-input", secret: true }, answer);
            try {
              const detail = request.detail;
              const value =
                detail.kind === "user-input" && detail.questionnaire !== undefined
                  ? decodeWorkQuestionnaireResponse(JSON.parse(answer))
                  : answer;
              return answerWorkRequest(request, {
                kind: "user-input",
                answer: value,
              });
            } catch {
              setStatus("The answer contains text this thread cannot send.");
              return false;
            }
          }}
          options={request.detail.options.map((label) => ({ label }))}
          prompt={request.detail.prompt}
          secret={request.detail.secret === true}
        />
      );
    }
    // A window that may read the ask but not answer it shows the card with no
    // answers, so it still says what the thread waits on and where it stands.
    // It is a status, so a person who is not looking at the stack still hears
    // that the thread has started waiting, as the read-only row it replaced
    // was heard.
    const detail = request.detail;
    return (
      <div role="status">
        {detail.kind === "approval" ? (
          <OctantApprovalCard
            kind="permission"
            label="Approval required"
            summary={`Approval required — ${detail.action}: ${detail.description}`}
          />
        ) : (
          <OctantApprovalCard
            kind={
              detail.secret === true
                ? "sign-in"
                : detail.options.length === 0 && detail.questionnaire === undefined
                  ? "input"
                  : "question"
            }
            label="Input required"
            summary={`Input required — ${detail.prompt}`}
          />
        )}
      </div>
    );
  }

  // The strip above the composer while the thread's latest turn is parked on a
  // provider's usage limit; the transcript keeps only a one-line record. A move
  // to another account or model releases the stop, and Resume now would resend
  // the prompt there, so a released stop keeps the strip only while a resume
  // is still scheduled for it, offering Cancel alone: a model-only change
  // leaves that resume armed.
  const stoppedTurn = turns.at(-1);
  const currentStop = currentUsageLimitStop(
    thread ?? {},
    stoppedTurn === undefined
      ? undefined
      : {
          state: stoppedTurn.status,
          limit: stoppedTurn.failure?.usageLimit,
          turnId: String(stoppedTurn.turnId),
        },
  );
  // A scripted workflow run may own a turn that stopped on a usage limit or
  // was cut off by a restart; the person continues it from the run, never with
  // a resume of their own. One read per stopped latest turn. Code's workspace
  // adds the same call with { mode: "code", operationId }.
  const workflowRuns = useWorkflowRunsAccess();
  const cutOff = stoppedTurn !== undefined && turnHeaderOutcome(stoppedTurn) === "interrupted";
  const turnOwner = useWorkflowTurnOwner(
    stoppedTurn !== undefined && (currentStop !== undefined || cutOff)
      ? {
          mode: THREAD_ROUTE.folder,
          threadId: String(props.threadId),
          turnId: String(stoppedTurn.turnId),
        }
      : undefined,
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
  const usageLimitNotice =
    stoppedTurn === undefined || currentStop === undefined
      ? undefined
      : usageLimitStripNotice({
          limit: currentStop.limit,
          provider: providerInstanceLabel(
            props.providerGroups ?? [],
            stoppedTurn.authority.providerInstanceId,
          ),
          usageResume: currentStop.resume,
          ...(turnOwner.status === "loading" ? { ownerPending: true } : {}),
          ...(openOwnedRun !== undefined
            ? {
                onOpenRun: openOwnedRun,
                ...(ownedWorkflow === undefined ? {} : { workflow: ownedWorkflow }),
                ...(readOnly || currentStop.released || thread?.snooze !== undefined
                  ? {}
                  : { onSnoozeAtReset: snoozeAtUsageReset }),
              }
            : readOnly
              ? {}
              : currentStop.released
                ? { onCancelResume: cancelUsageResume }
                : {
                    ...(props.turnClient === undefined
                      ? {}
                      : { onResumeNow: () => void resumeFolderTurnNow(stoppedTurn) }),
                    onScheduleResume: () => scheduleUsageResume(stoppedTurn.turnId),
                    onCancelResume: cancelUsageResume,
                    ...(thread?.snooze === undefined
                      ? { onSnoozeAtReset: snoozeAtUsageReset }
                      : {}),
                  }),
        });
  // An approval the restart left behind says the same on its own card.
  const workflowCutOffNotice =
    cutOff && harnessAsk !== "approval" && openOwnedRun !== undefined && ownedWorkflow !== undefined
      ? workflowRunNotice({ workflow: ownedWorkflow, onOpenRun: openOwnedRun })
      : undefined;

  const connectionLost = errorMessage === FOLDER_TRANSCRIPT_RECONNECTING_MESSAGE;
  const anotherComputer = onAnotherComputer(props.hostId);
  const windowSaysConnection = useWindowSaysConnection(anotherComputer);
  const connectionNotice = useThreadConnectionNotice({
    anotherComputer,
    connected: !connectionLost,
    onRetry: () => setReloadToken((token) => token + 1),
  });
  const paneNotices =
    connectionNotice === undefined ? threadNotices : [connectionNotice, ...threadNotices];
  const [signInNotices, setSignInNotices] = useState<ReadonlyArray<ComposerNoticeItem>>([]);
  useDocumentComposer({
    mode: THREAD_ROUTE.folder,
    threadId: String(props.threadId),
    typedScope,
    input: textareaRef,
    projectId: thread?.projectId,
    checkoutId: undefined,
    reconnecting: recoveringTranscript === props.threadId,
    // A running turn keeps its admitted level even when the next turn's
    // default changes. Plan records both shell and Git as denied.
    canEditOffice: thread?.access !== "plan" && stoppableTurn?.capabilities.shell !== "denied",
    officeOpen,
    enabled:
      !readOnly &&
      !completionLocked &&
      !anotherComputer &&
      !serverFolderProject &&
      thread?.id === props.threadId &&
      thread.lifecycle === "active" &&
      thread.completedAt === undefined,
    setDraft: composerDraft.setDraft,
  });

  const voiceLatestCommittedReply = useMemo(() => {
    for (let i = turns.length - 1; i >= 0; i -= 1) {
      const turn = turns[i];
      if (turn === undefined || turn.status !== "completed") continue;
      const body = (turn.response ?? turn.transcript.at(-1)?.text ?? "").trim();
      if (body.length > 0) return { key: String(turn.turnId), text: body };
    }
    return undefined;
  }, [turns]);
  const voiceCanSubmit =
    !readOnly &&
    !archived &&
    !completionLocked &&
    !anotherComputer &&
    !serverFolderProject &&
    thread !== undefined &&
    thread.lifecycle === "active" &&
    thread.completedAt === undefined &&
    props.turnClient !== undefined &&
    projectId !== undefined;
  const voiceCallBridge = useMemo<VoiceCallThreadBridge | undefined>(() => {
    if (thread === undefined) return undefined;
    return {
      target: {
        mode: THREAD_ROUTE.folder,
        threadId: String(props.threadId),
        projectId: String(thread.projectId),
        title: thread.title || props.title,
        agentLabel: "Work agent",
        hostLabel: anotherComputer ? "Remote computer" : "This computer",
      },
      canSubmit: voiceCanSubmit,
      isCoordinator: isCoordinatorConversation,
      pendingDecisions: pendingRequests.length + browserApprovals.length,
      ...(voiceLatestCommittedReply === undefined
        ? {}
        : { latestCommittedReply: voiceLatestCommittedReply }),
      submitUtterance: async (_utteranceId, text) => {
        if (
          !voiceCanSubmit ||
          props.turnClient === undefined ||
          projectId === undefined ||
          thread.bindingRevisionId === undefined
        ) {
          return { ok: false, message: "This thread cannot accept voice turns right now." };
        }
        const trimmedText = text.trim();
        if (trimmedText.length === 0) {
          return { ok: false, message: "Nothing was heard in that turn." };
        }
        try {
          if (stoppableTurn !== undefined) {
            const enqueued = await messageQueue.enqueue({
              mode: THREAD_ROUTE.folder,
              prompt: trimmedText,
              attachmentIds: [],
              threadMentionIds: [],
              fileMentionPaths: [],
              extensionSelections: [],
            });
            return enqueued === "accepted"
              ? { ok: true }
              : { ok: false, message: "Could not queue that spoken turn." };
          }
          const started = await props.turnClient.startFirstTurn({
            kind: THREAD_COMMAND.folder.startTurn,
            requestId: decodeFolderTurnRequestId(globalThis.crypto.randomUUID()),
            threadId: props.threadId,
            turnId: decodeFolderTurnId(globalThis.crypto.randomUUID()),
            prompt: trimmedText,
            authority: {
              hostId: props.hostId ?? LOCAL_HOST_ID,
              projectId,
              bindingRevisionId: thread.bindingRevisionId,
              workingDirectory: thread.workingDirectory ?? decodeThreadWorkingDirectory("."),
              ...(thread.workingFolderId === undefined
                ? {}
                : { workingFolderId: thread.workingFolderId }),
              confinementPosture: "project-root-confined",
              providerInstanceId: thread.providerInstanceId,
              modelId: thread.modelId,
            },
          });
          if (started.kind !== "accepted") {
            return { ok: false, message: "The turn could not be started." };
          }
          setTurns((current) =>
            current.some((t) => String(t.requestId) === String(started.turn.requestId))
              ? current
              : [...current, started.turn],
          );
          return { ok: true };
        } catch (error) {
          return {
            ok: false,
            message: error instanceof Error ? error.message : "Could not send that spoken turn.",
          };
        }
      },
    };
  }, [
    thread,
    props.threadId,
    props.title,
    anotherComputer,
    voiceCanSubmit,
    isCoordinatorConversation,
    pendingRequests.length,
    browserApprovals.length,
    voiceLatestCommittedReply,
    props.turnClient,
    projectId,
    stoppableTurn,
    messageQueue,
    props.hostId,
  ]);
  useRegisterVoiceCallTarget(voiceCallBridge);

  return (
    <ThreadTranscriptScope thread={{ mode: THREAD_ROUTE.folder, threadId: String(props.threadId) }}>
      <ThreadConnectionLostContext value={connectionLost}>
        <section
          aria-label="Thread workspace"
          className="folder-workspace"
          {...(connectionLost && windowSaysConnection ? { "data-connection-lost": "true" } : {})}
        >
          <h1 className="sr-only">{props.title}</h1>
          {/* In the pane's header where one is drawn, as in a text thread. */}
          {readOnly ? null : (
            <div className="conversation-workspace__thread-actions thread-column">
              <ThreadHeaderActionsMenu
                mode={THREAD_ROUTE.folder}
                threadId={String(props.threadId)}
                title={props.title}
                {...(headerActionsPlace === undefined ? {} : { triggerPlace: headerActionsPlace })}
                {...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl })}
                {...(props.windowCapability === undefined
                  ? {}
                  : { windowCapability: props.windowCapability })}
                {...(props.onOpenCanvas === undefined ? {} : { onOpenCanvas: props.onOpenCanvas })}
                {...(props.onThreadHandedOff === undefined
                  ? {}
                  : { onHandedOff: props.onThreadHandedOff })}
              />
            </div>
          )}
          <OctantDialogPresence>
            {!readOnly && confirmArtifacts ? (
              <ThreadArtifactsConfirm
                onCancel={() => setConfirmArtifacts(false)}
                onConfirm={() => void changeDocumentDelivery("native-artifacts")}
                pending={deliveryChanging}
              />
            ) : null}
          </OctantDialogPresence>

          <SelectionThreadScope
            mode={THREAD_ROUTE.folder}
            {...(readOnly
              ? {}
              : {
                  onAddToThread: (text, source) => {
                    void loadComposerQuoteTools().then(({ appendComposerQuote }) => {
                      // The prompt as it stands once the quote code has loaded.
                      const current = textareaRef.current?.value ?? composerDraft.text;
                      const next = appendComposerQuote(
                        current,
                        {
                          source: source?.label ?? REPLY_QUOTE_SOURCE,
                          text,
                          comment: "",
                        },
                        { threadId: typedScope, result: source },
                      );
                      composerDraft.setDraft(next, next.length);
                      textareaRef.current?.focus();
                    });
                  },
                })}
            projectId={thread?.projectId ?? projectId}
          >
            <CoordinatorTranscriptContext.Provider value={isCoordinatorConversation}>
              <TranscriptWindow
                ariaLabel="Thread transcript"
                className="folder-workspace__conversation transcript-scroll"
                estimateSize={92}
                gap={20}
                compactionSubject={threadCompactionSubject("thread.folder", String(props.threadId))}
                itemAt={(entry: CoordinatorTranscriptEntry<FolderTranscriptRow>) => {
                  const target = entry.kind === "item" ? entry.item : entry.items[0];
                  return target === undefined ? undefined : workRowHappenedAt(target);
                }}
                itemKey={(entry: CoordinatorTranscriptEntry<FolderTranscriptRow>) =>
                  entry.kind === "item" ? workRowKey(entry.item) : entry.key
                }
                isMessage={(entry: CoordinatorTranscriptEntry<FolderTranscriptRow>) =>
                  entry.kind === "item" && entry.item.kind === "message"
                }
                awaitingRefresh={loaded.cached === true}
                items={groupedTranscriptRows}
                outlineMarks={(entry: CoordinatorTranscriptEntry<FolderTranscriptRow>) =>
                  entry.kind === "item" && opensFolderTurn(entry.item)
                }
                outlinePreview={(
                  entries: ReadonlyArray<CoordinatorTranscriptEntry<FolderTranscriptRow>>,
                  index: number,
                ) => {
                  const entry = entries[index];
                  if (entry?.kind === "item") {
                    const originalIndex = transcriptRows.indexOf(entry.item);
                    return outlinePreview(transcriptRows, originalIndex < 0 ? 0 : originalIndex);
                  }
                  return { prompt: entry?.label ?? "" };
                }}
                loadResultRow={() => {
                  if (!firstPageSettled) return true;
                  if (!loaded.hasEarlier || earlierState === "failed") return false;
                  if (earlierState === "idle") void loadEarlier();
                  return true;
                }}
                {...(resolvedRevealKey === undefined ? {} : { revealKey: resolvedRevealKey })}
                hostFind={{
                  mode: THREAD_ROUTE.folder,
                  threadId: String(props.threadId),
                  loadedTurns: loadedTurnIds,
                }}
                {...(onTurnRevealed === undefined ? {} : { onRevealed: () => onTurnRevealed() })}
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
                    {earlierRow === undefined ? null : (
                      <LoadEarlierMessages onLoad={() => void loadEarlier()} state={earlierRow} />
                    )}
                  </>
                }
                listClassName="thread-column"
                {...(canvasClient === undefined &&
                (imageClient === undefined || imageProfiles === undefined) &&
                workerGroups === undefined
                  ? {}
                  : {
                      afterItem: (entry: CoordinatorTranscriptEntry<FolderTranscriptRow>) => {
                        const rows = entry.kind === "item" ? [entry.item] : entry.items;
                        const workerAfter = rows.flatMap((row) => {
                          const node = workerGroups?.afterRow(row.key);
                          return node === null || node === undefined
                            ? []
                            : [<Fragment key={row.key}>{node}</Fragment>];
                        });
                        const canvases = rows.flatMap(
                          (row) => canvasPlacement.byRow.get(row.key) ?? [],
                        );
                        const placedImages = rows.flatMap(
                          (row) => imagePlacement.byRow.get(row.key) ?? [],
                        );
                        const showArtifactsOffer = rows.some(
                          (row) => row.key === artifactsOfferRow,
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
                            {canvasClient === undefined ? null : (
                              <ThreadCanvases
                                cards={canvases.length > 0 ? canvases : undefined}
                                client={canvasClient}
                                {...(openInSidebar === undefined ? {} : { onOpen: openInSidebar })}
                                {...(props.canvasOpenLabel === undefined
                                  ? {}
                                  : { openLabel: props.canvasOpenLabel })}
                                {...(messageQueue.client === undefined
                                  ? {}
                                  : {
                                      thread: {
                                        mode: THREAD_ROUTE.folder,
                                        threadId: String(props.threadId),
                                        queueClient: messageQueue.client,
                                      },
                                    })}
                              />
                            )}
                            {imageClient === undefined || imageProfiles === undefined ? null : (
                              <GeneratedImageJobs
                                canSaveToProject
                                client={imageClient}
                                jobs={placedImages}
                                label="Images from this turn"
                                onAttach={(file) => images.attach([file])}
                                onEnqueued={threadImages.refresh}
                                onSaveToProject={saveGeneratedImage}
                                profiles={imageProfiles}
                                scopeId={decodeImageGenerationScopeId(String(props.threadId))}
                                threadKind="thread.folder"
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
                renderItem={(entry) => {
                  const renderSingleRow = (row: FolderTranscriptRow) => {
                    const withRowHandoff = (
                      handoff: TranscriptHandoffEntry | undefined,
                      content: ReactNode,
                    ) =>
                      handoff === undefined ? (
                        content
                      ) : (
                        <div className="checkout-workspace__row">
                          <TranscriptHandoff
                            entry={handoff}
                            providerGroups={props.providerGroups ?? []}
                          />
                          {content}
                        </div>
                      );
                    if (row.kind === "empty") {
                      return (
                        <p className="folder-workspace__opening">
                          {props.projectConversation === true
                            ? PROJECT_COORDINATOR_INTRO
                            : "Files stay in this thread’s folder."}
                        </p>
                      );
                    }
                    if (row.kind === "pending-user") {
                      return (
                        <article aria-label="Your message" className="turn-user">
                          <div className="bubble">
                            <p>{row.text}</p>
                          </div>
                        </article>
                      );
                    }
                    if (row.kind === "message") {
                      if (row.entry.role === "user") {
                        if (row.delivered === true) {
                          const reportDelivery = row.turn.delivery?.kind === "side-task-report";
                          const remoteDelivery = row.turn.delivery?.kind === "delegation-result";
                          const questionDelivery = row.turn.delivery?.kind === "helper-question";
                          return withRowHandoff(
                            row.handoff,
                            <article
                              aria-label={
                                reportDelivery
                                  ? "Report from side task"
                                  : remoteDelivery
                                    ? "Results from agents on other members"
                                    : questionDelivery
                                      ? "Questions from agents"
                                      : "Agent results"
                              }
                              className="turn-child-result"
                            >
                              {reportDelivery ? (
                                <SideTaskReportCards text={row.entry.text} />
                              ) : remoteDelivery ? (
                                <RemoteHelperResultCards text={row.entry.text} />
                              ) : questionDelivery ? (
                                <HelperQuestionCards text={row.entry.text} />
                              ) : (
                                <ChildResultCards
                                  rowKey={row.key}
                                  providerGroups={props.providerGroups}
                                  text={row.entry.text}
                                />
                              )}
                            </article>,
                          );
                        }
                        const sentBy = turnSender(row.turn);
                        const attachments = (
                          <WorkSentAttachments
                            attachments={row.turn.attachments}
                            client={props.turnClient}
                            threadId={props.threadId}
                          />
                        );
                        return withRowHandoff(
                          row.handoff,
                          <MessageArticle
                            className={sentBy === undefined ? "turn-user" : "turn-sender"}
                            label="Your message"
                            sender={sentBy}
                          >
                            <TurnActionMenu
                              location={{
                                mode: THREAD_ROUTE.folder,
                                threadId: String(props.threadId),
                                turnId: String(row.turn.turnId),
                                message: { role: "user" },
                              }}
                              actions={turnActionsFor("user", row.turn).actions}
                              onAction={(value) => onTurnAction(value, "user", row.turn)}
                              words={
                                sentBy === undefined
                                  ? { kind: "prompt", text: row.entry.text }
                                  : undefined
                              }
                            >
                              {sentBy === undefined ? (
                                <>
                                  <div className="bubble">
                                    <SentMessageText
                                      text={row.entry.text}
                                      threadMentionIds={row.turn.threadMentionIds}
                                      trackerMentions={row.turn.trackerMentions}
                                    />
                                    {attachments}
                                  </div>
                                  {row.at === undefined ? null : (
                                    <TurnTime
                                      at={row.at}
                                      copyValue={row.entry.text}
                                      linkMode={THREAD_ROUTE.folder}
                                    />
                                  )}
                                </>
                              ) : (
                                <SenderMessage at={row.at} prompt={row.entry.text} sender={sentBy}>
                                  {row.turn.attachments === undefined ? null : attachments}
                                </SenderMessage>
                              )}
                            </TurnActionMenu>
                          </MessageArticle>,
                        );
                      }
                      // The turn's Canvases stand under the call that made them, before
                      // the words that follow, so a summary reads first and the
                      // reply adds to it.
                      const made =
                        canvasClient === undefined ? null : (
                          <ThreadCanvases
                            cards={canvasPlacement.beforeReply.get(row.key)}
                            client={canvasClient}
                            {...(openInSidebar === undefined ? {} : { onOpen: openInSidebar })}
                            {...(props.canvasOpenLabel === undefined
                              ? {}
                              : { openLabel: props.canvasOpenLabel })}
                            {...(messageQueue.client === undefined
                              ? {}
                              : {
                                  thread: {
                                    mode: THREAD_ROUTE.folder,
                                    threadId: String(props.threadId),
                                    queueClient: messageQueue.client,
                                  },
                                })}
                          />
                        );
                      // A reply is markdown, as it is in Chat and Code: the same headings,
                      // lists, and code blocks render the same way here.
                      const drawReply = (text: string) => (
                        <MarkdownFileActionsContext.Provider value={fileActions}>
                          <AssistantMessageBody body={text} streaming={row.streaming} />
                        </MarkdownFileActionsContext.Provider>
                      );
                      return withRowHandoff(
                        row.handoff,
                        <article aria-label="Assistant message" className="turn-agent">
                          <TurnActionMenu
                            location={{
                              mode: THREAD_ROUTE.folder,
                              threadId: String(props.threadId),
                              turnId: String(row.turn.turnId),
                              message: { role: "assistant" },
                            }}
                            actions={[
                              ...turnActionsFor("assistant", row.turn).actions,
                              ...(!readOnly &&
                              repoLesson !== undefined &&
                              row.entry.text.trim() !== ""
                                ? [TEACH_REPO_ACTION]
                                : []),
                            ]}
                            onAction={(value) => {
                              if (value === "teach-repo")
                                setLessonSource({
                                  threadId: String(props.threadId),
                                  excerpt: row.entry.text,
                                });
                              else onTurnAction(value, "assistant", row.turn);
                            }}
                            words={
                              FINISHED_OUTCOMES.has(turnHeaderOutcome(row.turn))
                                ? { kind: "note", text: row.entry.text, steps: row.head?.toolSteps }
                                : undefined
                            }
                          >
                            {row.head === undefined ? null : (
                              <>
                                <FolderTurnHeader
                                  serverUrl={props.serverUrl}
                                  windowCapability={props.windowCapability}
                                  {...(mayResend(row.head)
                                    ? {
                                        onRestorePrompt: restorePrompt,
                                        onOpenProviders: props.onOpenSettings,
                                      }
                                    : {})}
                                  providerGroups={props.providerGroups ?? []}
                                  turn={row.head}
                                  heldOn={heldOn}
                                  askedByCard={askedByCard}
                                  previousStrictKept={previousStrictKeptOf(row.head)}
                                  {...(readOnly ||
                                  props.turnClient === undefined ||
                                  stoppableTurn === undefined ||
                                  String(stoppableTurn.requestId) !== String(row.head.requestId)
                                    ? {}
                                    : { onStopTurn: () => void onStop() })}
                                  {...(thread?.usageResume === undefined ||
                                  String(thread.usageResume.record.turnId) !==
                                    String(row.head.turnId)
                                    ? {}
                                    : { usageResume: thread.usageResume })}
                                />
                                <HarnessRetryStatus
                                  events={workRetryEvents(retries, String(row.head.requestId))}
                                />
                                <WorkToolGroup
                                  serverUrl={props.serverUrl}
                                  turn={row.head}
                                  made={made}
                                  reply={{ text: row.entry.text, draw: drawReply }}
                                  heldOn={heldOn}
                                  {...subagentsUntil(nextTurnStart.get(folderTurnKey(row.head)))}
                                  windowCapability={props.windowCapability}
                                  {...(props.canvasClient === undefined
                                    ? {}
                                    : { canvasClient: props.canvasClient })}
                                />
                              </>
                            )}
                            {row.head === undefined ? (
                              <>
                                {made}
                                {row.entry.text === "" ? null : drawReply(row.entry.text)}
                              </>
                            ) : null}
                            {row.entry.text === ""
                              ? (() => {
                                  const status =
                                    row.turn.status === "completed"
                                      ? "completed"
                                      : row.turn.status === "failed"
                                        ? "failed"
                                        : row.turn.status === "cancelled"
                                          ? "interrupted"
                                          : row.turn.status === "waiting"
                                            ? "waiting"
                                            : "incomplete";
                                  const unanswered = unansweredUserTurnNotice({
                                    isCoordinator: isCoordinatorConversation,
                                    sender: turnSender(row.turn),
                                    status,
                                    stoppedByPerson: row.turn.status === "cancelled",
                                    answerText: row.entry.text,
                                    hasPendingWork:
                                      status === "incomplete" ||
                                      status === "waiting" ||
                                      heldOn !== undefined ||
                                      (row.turn.tasks?.some((task) => task.state !== "completed") ??
                                        false),
                                    hasDeliverables:
                                      turnsWithRowDeliverable.has(String(row.turn.turnId)) ||
                                      extractFolderTurnMaterialOutcome(row.turn).hasDeliverable ===
                                        true,
                                  });
                                  return unanswered === undefined ? null : (
                                    <UnansweredTurnNotice notice={unanswered} />
                                  );
                                })()
                              : null}
                            {row.turn.transcript.findLast((entry) => entry.role === "assistant") ===
                            row.entry ? (
                              <>
                                {folderTurnResend(row.turn)}
                                {folderTurnActions(row.turn, row.entry.text)}
                              </>
                            ) : null}
                          </TurnActionMenu>
                        </article>,
                      );
                    }
                    if (row.kind === "head") {
                      return withRowHandoff(
                        row.handoff,
                        <div className="turn-agent">
                          <FolderTurnHeader
                            serverUrl={props.serverUrl}
                            windowCapability={props.windowCapability}
                            {...(mayResend(row.turn)
                              ? {
                                  onRestorePrompt: restorePrompt,
                                  onOpenProviders: props.onOpenSettings,
                                }
                              : {})}
                            providerGroups={props.providerGroups ?? []}
                            turn={row.turn}
                            heldOn={heldOn}
                            askedByCard={askedByCard}
                            previousStrictKept={previousStrictKeptOf(row.turn)}
                            {...(readOnly ||
                            props.turnClient === undefined ||
                            stoppableTurn === undefined ||
                            String(stoppableTurn.requestId) !== String(row.turn.requestId)
                              ? {}
                              : { onStopTurn: () => void onStop() })}
                            {...(thread?.usageResume === undefined ||
                            String(thread.usageResume.record.turnId) !== String(row.turn.turnId)
                              ? {}
                              : { usageResume: thread.usageResume })}
                          />
                          <HarnessRetryStatus
                            events={workRetryEvents(retries, String(row.turn.requestId))}
                          />
                          <WorkToolGroup
                            serverUrl={props.serverUrl}
                            turn={row.turn}
                            heldOn={heldOn}
                            {...subagentsUntil(nextTurnStart.get(folderTurnKey(row.turn)))}
                            windowCapability={props.windowCapability}
                            {...(props.canvasClient === undefined
                              ? {}
                              : { canvasClient: props.canvasClient })}
                          />
                          {(() => {
                            const status =
                              row.turn.status === "completed"
                                ? "completed"
                                : row.turn.status === "failed"
                                  ? "failed"
                                  : row.turn.status === "cancelled"
                                    ? "interrupted"
                                    : row.turn.status === "waiting"
                                      ? "waiting"
                                      : "incomplete";
                            const unanswered = unansweredUserTurnNotice({
                              isCoordinator: isCoordinatorConversation,
                              sender: turnSender(row.turn),
                              status,
                              stoppedByPerson: row.turn.status === "cancelled",
                              answerText: row.turn.response ?? "",
                              hasPendingWork:
                                status === "incomplete" ||
                                status === "waiting" ||
                                heldOn !== undefined ||
                                (row.turn.tasks?.some((task) => task.state !== "completed") ??
                                  false),
                              hasDeliverables:
                                turnsWithRowDeliverable.has(String(row.turn.turnId)) ||
                                extractFolderTurnMaterialOutcome(row.turn).hasDeliverable === true,
                            });
                            return unanswered === undefined ? null : (
                              <UnansweredTurnNotice notice={unanswered} />
                            );
                          })()}
                          {folderTurnResend(row.turn)}
                          {folderTurnActions(row.turn, undefined)}
                        </div>,
                      );
                    }
                    if (row.kind === "files") {
                      return (
                        <section
                          aria-label="Files this turn changed"
                          className="folder-workspace__files"
                        >
                          <h3 className="oct-section-label">
                            {/* A watcher that failed reports no paths and marks itself
                      truncated. Counting that as zero told the person nothing
                      changed, which is not what the host observed. An empty
                      list that is not truncated really is nothing. */}
                            {row.wrote.paths.length === 0 && row.wrote.truncated
                              ? "Changed files could not be observed while this ran"
                              : row.wrote.paths.length === 1
                                ? "1 file changed while this ran"
                                : `${String(row.wrote.paths.length)} files changed while this ran`}
                          </h3>
                          <ul className="folder-workspace__file-list">
                            {row.wrote.paths.map((path) => (
                              <li className="folder-workspace__file" key={path}>
                                <FileGlyph path={path} />
                                <span>{path}</span>
                              </li>
                            ))}
                          </ul>
                          {row.wrote.truncated ? (
                            <p className="oct-row-detail" role="status">
                              {/* "More changed" claims a file changed. A watcher that
                        failed establishes no such thing. */}
                              {row.wrote.paths.length === 0
                                ? "Octant could not watch the folder during this run. Open Files to see it."
                                : "More changed than Octant could record. Open Files to see it."}
                            </p>
                          ) : null}
                        </section>
                      );
                    }
                    if (row.kind === "finished-receipt") {
                      return (
                        <FinishedReceiptInline
                          last={row.last}
                          loadedTurnIds={row.loadedTurnIds}
                          turnId={row.turnId}
                        />
                      );
                    }
                    if (row.kind === "side-tasks") {
                      return (
                        <SideTaskInline
                          last={row.last}
                          loadedTurnIds={row.loadedTurnIds}
                          running={row.running}
                          turnId={row.turnId}
                        />
                      );
                    }
                    if (row.kind === "steered-messages") {
                      return <SteeredMessages steered={row.steered} />;
                    }
                    if (row.kind === "steered") {
                      return (
                        <>
                          <SteeredChildResults
                            rowKey={row.key}
                            providerGroups={props.providerGroups}
                            steered={row.steered}
                          />
                          <SteeredHelperQuestions steered={row.questions} />
                        </>
                      );
                    }
                    if (row.kind === "tasks") {
                      return (
                        <ThreadTasksPanel
                          tasks={{
                            running:
                              row.turn.status === "accepted" || row.turn.status === "running",
                            tasks: row.tasks.map(threadTaskRow),
                          }}
                        />
                      );
                    }
                    if (row.kind === "live") {
                      return (
                        <TurnLiveLine
                          outcome={turnHeaderOutcome(row.turn)}
                          held={folderTurnHeld(row.turn, heldOn)}
                          startedAt={row.turn.acceptedAt}
                          step={runningStepTitle(
                            toolStepsActivity(
                              row.turn.toolSteps,
                              row.turn.toolStepsTruncated,
                              row.turn.reasoningMs,
                            ),
                          )}
                        />
                      );
                    }
                    return (
                      // The surrounding list is already a live region; a nested status
                      // here would announce the same trail line twice.
                      <p className="oct-row-detail">{row.text}</p>
                    );
                  };
                  if (entry.kind === "item") return renderSingleRow(entry.item);
                  return (
                    <CoordinatorQuietActivityGroup
                      label={entry.label}
                      revealed={resolvedRevealKey === entry.key}
                      runningCount={entry.runningCount}
                    >
                      {entry.items.map((groupedRow) => (
                        <div key={workRowKey(groupedRow)}>{renderSingleRow(groupedRow)}</div>
                      ))}
                    </CoordinatorQuietActivityGroup>
                  );
                }}
                restoreKey={typedScope}
                role="log"
                trail={
                  <>
                    {serverFolderProject === undefined ? (
                      <ProjectHookResultsPanel
                        key={`hooks-${String(props.threadId)}`}
                        mode={THREAD_ROUTE.folder}
                        threadId={String(props.threadId)}
                        client={props.turnClient}
                        readOnly={readOnly}
                      />
                    ) : null}
                    <CredentialRequestResults
                      key={`credentials-${String(props.threadId)}`}
                      threadId={String(props.threadId)}
                      serverUrl={props.serverUrl}
                      windowCapability={props.windowCapability}
                      paired={props.pairedCredentialRequests}
                    />
                    {readOnly || archived ? null : (
                      <OnePasswordThreadAction
                        threadId={String(props.threadId)}
                        threadRoute={THREAD_ROUTE.folder}
                        serverUrl={props.serverUrl}
                        windowCapability={props.windowCapability}
                        paired={props.pairedCredentialRequests}
                      />
                    )}
                    <ThreadSecretResults
                      key={`secrets-${String(props.threadId)}`}
                      threadId={String(props.threadId)}
                      serverUrl={props.serverUrl}
                      windowCapability={props.windowCapability}
                      paired={props.pairedThreadSecrets}
                    />
                    {(imageClient === undefined || props.imageGenerationProfiles === undefined) &&
                    props.browserAutomationClient?.listCaptures === undefined ? null : (
                      <div className="folder-workspace__transcript-trail">
                        {imageClient === undefined ||
                        props.imageGenerationProfiles === undefined ? null : (
                          <GeneratedImageJobs
                            canSaveToProject
                            client={imageClient}
                            jobs={threadImages.jobs.filter(
                              (job) => !imagePlacement.placed.has(String(job.id)),
                            )}
                            onAttach={(file) => images.attach([file])}
                            onEnqueued={threadImages.refresh}
                            onSaveToProject={saveGeneratedImage}
                            profiles={props.imageGenerationProfiles}
                            scopeId={decodeImageGenerationScopeId(String(props.threadId))}
                            threadKind="thread.folder"
                          />
                        )}
                        {props.browserAutomationClient === undefined ? null : (
                          <BrowserCaptureList
                            client={props.browserAutomationClient}
                            threadId={decodeBrowserThreadId(String(props.threadId))}
                          />
                        )}
                      </div>
                    )}
                    {workerGroups?.atEnd}
                    {props.coordinatorWorkerAsks}
                  </>
                }
              />
            </CoordinatorTranscriptContext.Provider>
          </SelectionThreadScope>
          <OctantDialogPresence>
            {!readOnly && rewind !== undefined ? (
              <RewindDialog
                busy={rewind?.busy === true}
                files={{
                  kind: "unavailable",
                  reason:
                    "This thread keeps no file checkpoints. Rewind changes the conversation only.",
                }}
                {...(rewind?.message === undefined ? {} : { message: rewind.message })}
                onClose={() => {
                  if (rewind?.busy !== true) setRewind(undefined);
                }}
                onRewind={() => void runRewind()}
                open
                returnsMessage={rewind?.prompt !== undefined}
                removedTurns={rewind?.removedTurns}
              />
            ) : null}
          </OctantDialogPresence>

          {props.canvasClient === undefined ? null : (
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

          {lessonSource?.threadId !== String(props.threadId) || repoLesson === undefined ? null : (
            <TeachRepoDialog
              client={repoLesson}
              threadKind="thread.folder"
              scopeId={decodeImageGenerationScopeId(String(props.threadId))}
              excerpt={lessonSource.excerpt}
              onClose={() => setLessonSource(undefined)}
            />
          )}
          <ThreadFoot>
            <ThreadVideoClips
              scopeId={decodeImageGenerationScopeId(String(props.threadId))}
              threadKind="thread.folder"
            />
          </ThreadFoot>
          {/* A server's sign-in is a notice of the composer's, not a card in
              the stack: nothing waits on the answer, and dismissing it asks
              the host nothing. */}
          <McpSignInNotice
            client={readOnly ? undefined : props.extensionClient}
            mode={THREAD_ROUTE.folder}
            onNotices={setSignInNotices}
            onResolveReference={extensionDraft.resolveReference}
            receipts={extensionDraft.receipts}
            queued={messageQueue.snapshot?.items}
            // A resume scheduled at a usage limit sends its turn's selections again.
            selections={
              (thread?.usageResume?.status === "scheduled"
                ? turns.find(
                    (turn) => String(turn.turnId) === String(thread.usageResume?.record.turnId),
                  )?.extensionSelections
                : undefined) ?? []
            }
            threadId={String(props.threadId)}
            turnActive={turnRunning}
          />
          {/* Every card that asks stands in the one stack above the composer, in
              one order: the provider's own asks, then the tool, sign-in and
              proposal cards. It draws nothing while nothing asks. */}
          <PendingRequests>
            {archived
              ? null
              : pendingRequests.map((request) => (
                  <Fragment key={String(request.requestId)}>{renderRequest(request)}</Fragment>
                ))}
            {readOnly || pendingBrowserApproval === undefined ? null : (
              <OctantApprovalCard
                actions={
                  <>
                    <AskAnswer
                      disabled={browserApprovalBusy}
                      onClick={() => void decideBrowserApproval("denied")}
                      tone="way-out"
                    >
                      {pendingBrowserApproval.signIn === undefined ? "Deny" : "Cancel"}
                    </AskAnswer>
                    {/*
                    A sign-in's, a script's, or a page tool call's answer is never
                    remembered. An upload's
                    or a download's is remembered for that site and this thread's
                    workspace, never for a whole profile.
                  */}
                    {pendingBrowserApproval.signIn === undefined &&
                    pendingBrowserApproval.script === undefined &&
                    pendingBrowserApproval.pageTool === undefined &&
                    pendingBrowserApproval.secretInput === undefined ? (
                      <>
                        <AskAnswer
                          grantsAccess
                          disabled={browserApprovalBusy}
                          onClick={() => void decideBrowserApproval("approved", "site")}
                          tone="quiet"
                        >
                          Always allow
                        </AskAnswer>
                        {pendingBrowserApproval.profile === undefined ||
                        pendingBrowserApproval.upload !== undefined ||
                        pendingBrowserApproval.download !== undefined ? null : (
                          <AskAnswer
                            grantsAccess
                            disabled={browserApprovalBusy}
                            onClick={() => void decideBrowserApproval("approved", "profile")}
                            tone="quiet"
                          >
                            Allow all sites in this profile
                          </AskAnswer>
                        )}
                      </>
                    ) : null}
                    <AskAnswer
                      grantsAccess
                      disabled={browserApprovalBusy}
                      onClick={() => void decideBrowserApproval("approved")}
                      tone="proceed"
                    >
                      {pendingBrowserApproval.secretInput !== undefined
                        ? "Fill secret"
                        : pendingBrowserApproval.signIn !== undefined
                          ? "Continue"
                          : pendingBrowserApproval.pageTool !== undefined
                            ? "Call once"
                            : pendingBrowserApproval.download !== undefined
                              ? "Save once"
                              : pendingBrowserApproval.upload === undefined
                                ? "Approve once"
                                : "Upload once"}
                    </AskAnswer>
                  </>
                }
                detail={browserApprovalDetail(pendingBrowserApproval)}
                error={browserApprovalMessage}
                kind={
                  pendingBrowserApproval.signIn !== undefined ||
                  pendingBrowserApproval.secretInput !== undefined
                    ? "sign-in"
                    : "permission"
                }
                label={
                  pendingBrowserApproval.secretInput !== undefined
                    ? "Browser secret"
                    : pendingBrowserApproval.signIn !== undefined
                      ? "Browser sign-in"
                      : pendingBrowserApproval.pageTool !== undefined
                        ? "Browser page tool"
                        : pendingBrowserApproval.download !== undefined
                          ? "Browser download approval"
                          : pendingBrowserApproval.upload === undefined
                            ? "Browser origin approval"
                            : "Browser upload approval"
                }
                summary={browserApprovalSummary(pendingBrowserApproval)}
              />
            )}
            <ThreadSecrets
              key={`secrets-${String(props.threadId)}`}
              threadId={String(props.threadId)}
              serverUrl={props.serverUrl}
              windowCapability={props.windowCapability}
              paired={props.pairedThreadSecrets}
            />
            {readOnly ? null : (
              <CredentialRequests
                key={`credentials-${String(props.threadId)}`}
                threadId={String(props.threadId)}
                serverUrl={props.serverUrl}
                windowCapability={props.windowCapability}
                paired={props.pairedCredentialRequests}
              />
            )}
            <ExtensionToolApprovalPrompt
              client={readOnly ? undefined : props.extensionClient}
              threadId={String(props.threadId)}
              turnActive={turnRunning}
            />
            <RoutineProposalPrompt
              client={props.automationClient}
              threadId={String(props.threadId)}
              turnActive={turnRunning}
            />
            <ProjectMemoryProposalPrompt
              client={props.memoryProposalClient}
              threadId={String(props.threadId)}
              turnActive={turnRunning}
            />
            <ConnectorOfferProposalPrompt
              client={readOnly ? undefined : props.extensionClient}
              threadId={String(props.threadId)}
              turnActive={turnRunning}
            />
            <ServiceOfferPrompt
              client={props.serviceOfferClient}
              keptIn="project"
              profiles={props.imageGenerationProfiles ?? []}
              scopeId={decodeImageGenerationScopeId(String(props.threadId))}
              threadKind="thread.folder"
              turnActive={turnRunning}
            />
            {readOnly ? null : props.coordinatorAsks}
          </PendingRequests>
          {readOnly ? (
            <ComposerNoticePill alone idPrefix="work-read-only" notices={paneNotices} />
          ) : null}
          <ThreadComposer
            readOnly={readOnly}
            stash={readOnly ? undefined : stash}
            // A message already on its way is crossing the boundary: drawn
            // under it, the line still said "your next message".
            {...(pendingHandoff === undefined || completionLocked || turnRunning || creating
              ? {}
              : {
                  pendingHandoff: {
                    entry: pendingHandoff,
                    providerGroups: props.providerGroups ?? [],
                  },
                })}
            queue={
              <>
                <ComposerWorkPills
                  threadId={String(props.threadId)}
                  workers={props.coordinatorWorkers}
                  working={turnRunning}
                />
                <ThreadBackgroundWork
                  threadId={props.threadId}
                  {...(unifiedWaitsClient === undefined
                    ? { client: sessionClient }
                    : {
                        unified: {
                          mode: THREAD_ROUTE.folder,
                          client: unifiedWaitsClient,
                          turnRunning,
                          resting:
                            thread === undefined ||
                            thread.lifecycle !== "active" ||
                            thread.completedAt !== undefined,
                        },
                      })}
                />
                <CodeNativeSession
                  threadId={props.threadId}
                  client={sessionClient}
                  threadHasTurns={turns.length > 0}
                />
                <ThreadMessageQueue
                  interrupted={
                    latestTurn !== undefined && turnHeaderOutcome(latestTurn) === "interrupted"
                  }
                  connectionLost={connectionLost}
                  onRegisterEditLast={queueKeys.registerEditLast}
                  queue={messageQueue}
                  showUnavailable={queueFollowUp}
                />
              </>
            }
            threadBusy={turnRunning || (messageQueue.snapshot?.items.length ?? 0) > 0}
            presentation="follow-up"
            {...(threadDropKey === undefined ? {} : { threadDropKey })}
            {...(thread === undefined
              ? {}
              : {
                  info: (
                    <ThreadInfo
                      notes={{
                        threadId: String(thread.id),
                        onInsert: (note) => {
                          const next = appendToResultQuoteDraft(
                            typedScope,
                            prompt,
                            draftWithNote(prompt, note),
                          );
                          composerDraft.setDraft(next, next.length);
                        },
                      }}
                    >
                      <ThreadInfoGroup label="Access">
                        <ThreadGuardrailLevel
                          factsVersion={thread.version}
                          factsActivity={`${runningTurn?.requestId ?? ""}:${latestStatus ?? "idle"}`}
                          autoSupported={autoSupported}
                          mode={workModeOf(thread.access)}
                          projectId={String(thread.projectId)}
                          surface={THREAD_ROUTE.folder}
                        />
                        <ActiveThreadSecrets
                          threadId={String(props.threadId)}
                          serverUrl={props.serverUrl}
                          windowCapability={props.windowCapability}
                        />
                      </ThreadInfoGroup>
                      <ThreadInfoGroup label="Replies and tools">
                        <ThreadReplyDetailMenu labelled />
                        <ThreadNativeSetupControl
                          disabled={accessChanging || creating || completionLocked}
                          providerInstanceId={thread.providerInstanceId}
                          threadId={String(thread.id)}
                        />
                        <ThreadConnectorsPopover
                          client={props.extensionClient}
                          mode={THREAD_ROUTE.folder}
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
                      </ThreadInfoGroup>
                      <ThreadInfoGroup label="Continue">
                        <ContinueElsewhere
                          mode={THREAD_ROUTE.folder}
                          threadId={String(thread.id)}
                          groups={
                            turns.length > 0
                              ? startedConversationPickerGroups(props.providerGroups ?? [], {
                                  providerInstanceId: thread.providerInstanceId,
                                  modelId: thread.modelId,
                                })
                              : (props.providerGroups ?? [])
                          }
                          selected={thread}
                          policy={continuation.policy}
                          onPolicyChange={continuation.change}
                          onProviderChange={changeProvider}
                          disabled={providerChanging || creating || completionLocked || turnRunning}
                        />
                        <ThreadAccountControl
                          groups={props.providerGroups ?? []}
                          providerInstanceId={thread.providerInstanceId}
                          modelId={thread.modelId}
                          usageLimitHandoff={thread.usageLimitHandoff}
                          disabled={creating || completionLocked}
                          continuableSession={continuableSession}
                          sessionAccountId={continuableSession?.providerInstanceId}
                          onMove={async (providerInstanceId) => {
                            const result = await props.threadClient.execute({
                              kind: THREAD_COMMAND.folder.moveAccount,
                              threadId: thread.id,
                              expectedVersion: thread.version,
                              providerInstanceId,
                            });
                            if (!("kind" in result) || result.kind !== "thread-updated") {
                              return "The conversation could not be moved. Nothing changed.";
                            }
                            setThread(result.thread);
                            props.onThreadUpdated?.(result.thread);
                            return undefined;
                          }}
                          onUsageLimitHandoffChange={async (providerInstanceId, continuesTurn) => {
                            const result = await props.threadClient.execute({
                              kind: THREAD_COMMAND.folder.setUsageLimitHandoff,
                              threadId: thread.id,
                              expectedVersion: thread.version,
                              ...(providerInstanceId === undefined ? {} : { providerInstanceId }),
                              ...(continuesTurn === undefined ? {} : { continuesTurn }),
                            });
                            if (!("kind" in result) || result.kind !== "thread-updated") {
                              return "The choice could not be saved. Nothing changed.";
                            }
                            setThread(result.thread);
                            props.onThreadUpdated?.(result.thread);
                            return undefined;
                          }}
                        />
                      </ThreadInfoGroup>
                    </ThreadInfo>
                  ),
                })}
            {...(serverPlace === undefined || props.pairedDevice !== true
              ? {}
              : { context: serverPlace })}
            className="thread-composer thread-column"
            chips={
              <>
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
                <TrackerReferenceComposerHints draft={prompt} />
                <WorkImageAttachmentChips images={images} withMessage={false} />
              </>
            }
            input={
              <ComposerInput
                typedScope={typedScope}
                recall={promptsToRecall(
                  {
                    images: images.staged.length,
                    receipts: extensionDraft.receipts.length,
                    files: fileMentions.selectedPaths.length,
                  },
                  () =>
                    sentPromptsNewestFirst(
                      turns.flatMap((turn) =>
                        // Only what the person wrote comes back to their composer.
                        turn.delivery === undefined && turnSender(turn) === undefined
                          ? turn.transcript.flatMap((entry, index) =>
                              entry.role === "user"
                                ? [{ id: `${turn.turnId}:${index}`, text: entry.text }]
                                : [],
                            )
                          : [],
                      ),
                      (entry) => entry,
                    ),
                )}
                {...(readOnly || completionLocked
                  ? {}
                  : { onPasteAsFile: (file: File) => images.attach([file]) })}
                inlineChips={mention.inlineChips}
                renderAgentChip={atMenu.renderAgentChip}
                aria-label="Message"
                aria-autocomplete="list"
                aria-expanded={atMenu.open || slash.open || mention.listed}
                aria-controls={
                  atMenu.open
                    ? atMenu.listId
                    : slash.open
                      ? slash.listId
                      : mention.listed
                        ? mentionListId
                        : undefined
                }
                aria-activedescendant={
                  atMenu.active !== undefined
                    ? `${atMenu.listId}-${atMenu.active.id}`
                    : slash.active !== undefined
                      ? `${slash.listId}-${slash.active.id}`
                      : mention.activeOptionId === undefined
                        ? undefined
                        : `${mentionListId}-${mention.activeOptionId}`
                }
                autoFocus
                className="composer-input"
                disabled={
                  (creating && !preparingQueue.current) ||
                  completionLocked ||
                  (props.mutationClient === undefined && props.turnClient === undefined)
                }
                onChange={(event) => {
                  rememberDraft(event.currentTarget.value, event.currentTarget.selectionStart);
                  syncMentions(event.currentTarget.value, event.currentTarget.selectionStart);
                }}
                onClick={(event) => {
                  rememberDraft(event.currentTarget.value, event.currentTarget.selectionStart);
                  syncMentions(event.currentTarget.value, event.currentTarget.selectionStart);
                }}
                onKeyDown={handleKeyDown}
                onKeyUp={(event) => {
                  rememberDraft(event.currentTarget.value, event.currentTarget.selectionStart);
                  // Escape closed a menu on key down; re-reading the token on its
                  // release would open it again, as the checkout composer knows.
                  if (event.key === "Escape") return;
                  syncMentions(event.currentTarget.value, event.currentTarget.selectionStart);
                }}
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                  if (folderDrops.onDrop(event) || attachFromTransfer(event.dataTransfer))
                    event.preventDefault();
                }}
                onPaste={(event: ClipboardEvent<ComposerInputElement>) => {
                  if ((creating && !preparingQueue.current) || completionLocked) return;
                  if (attachFromTransfer(event.clipboardData)) event.preventDefault();
                }}
                aria-description={suggestionInput.hint}
                data-suggested={suggestionInput.suggested ? "true" : undefined}
                suggestion={suggestionInput.offer}
                placeholder={suggestionInput.placeholder}
                {...archivedComposerInput(archived)}
                ref={textareaRef}
                value={prompt}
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
                  {fileMentionOpen ? (
                    <PathMentionTypeahead
                      activeIndex={fileMentions.activeIndex}
                      busy={fileMentions.busy}
                      candidates={fileMentions.candidates}
                      listId={fileMentionListId}
                      onChoose={fileMentions.choose}
                      onHover={fileMentions.setActiveIndex}
                    />
                  ) : null}
                </>
              )
            }
            row={{
              attach:
                // Thread info registers its own menu action even without a file client.
                props.turnClient === undefined &&
                (thread?.lifecycle !== "active" || completionLocked) ? undefined : (
                  <ComposerAttachButton
                    storage={
                      !thread || anotherComputer || serverFolderProject || readOnly
                        ? undefined
                        : {
                            threadId: thread.id,
                            groups: props.providerGroups,
                            projectId: thread.projectId,
                            model: thread.modelId,
                            provider: thread.providerInstanceId,
                          }
                    }
                    busy={creating || completionLocked}
                    refusedReason={
                      props.turnClient === undefined
                        ? "Attachments need a connection to this computer."
                        : undefined
                    }
                    onRefused={images.refuse}
                    onFileSelected={(file) =>
                      attachAllowingFiles(
                        [file],
                        imageSupport,
                        images.attach,
                        images.refuse,
                        "This model cannot read images. Pick one that can.",
                      )
                    }
                    threadActions={taskActions}
                  />
                ),
              extras: (
                <>
                  <ComposerDesktopDestination
                    disabled={creating || completionLocked}
                    state={desktopDestination}
                  />
                  {props.imageGenerationClient === undefined ||
                  props.imageGenerationProfiles === undefined ? null : (
                    <ImageGenerationAction
                      client={props.imageGenerationClient}
                      disabled={completionLocked}
                      {...(props.onOpenImageSettings === undefined
                        ? {}
                        : { onOpenSettings: props.onOpenImageSettings })}
                      presentation="menu"
                      profiles={props.imageGenerationProfiles}
                      scopeId={decodeImageGenerationScopeId(String(props.threadId))}
                      threadKind="thread.folder"
                    />
                  )}
                </>
              ),
              access:
                thread === undefined ? null : (
                  <PermissionModePicker
                    autoSupported={autoSupported}
                    disabled={accessChanging || creating || completionLocked}
                    onChange={(mode) => void changeAccess(folderThreadAccessOfMode(mode))}
                    value={workModeOf(thread.access)}
                    warningScope={{ projectId: String(thread.projectId) }}
                    strict={
                      thread.strict ??
                      (thread.fullAccessSandbox === true && thread.access === "full-access"
                        ? true
                        : resolveStrict({
                            project: project?.type === THREAD_ROUTE.folder ? project : undefined,
                            settings: { defaultStrict: props.folderDefaultStrict },
                          }))
                    }
                    legacyStrict={thread.strict === undefined && thread.fullAccessSandbox === true}
                    fullAccessSandboxSupported={threadKeepsFullAccessSandbox(
                      props.providerGroups ?? [],
                      thread.providerInstanceId,
                    )}
                    driverKind={threadProviderDriverKind(
                      props.providerGroups ?? [],
                      thread.providerInstanceId,
                    )}
                    onStrictChange={(strict) => void changeAccess(thread.access, strict)}
                  />
                ),
              model:
                thread === undefined ? null : (
                  <ComposerModelPicker
                    threadId={String(thread.id)}
                    projectScope={{ mode: THREAD_ROUTE.folder, projectId: thread.projectId }}
                    ariaLabel="Provider and model"
                    disabled={providerChanging || creating}
                    locked={completionLocked}
                    // Once any turn ran, the host checks the latest one
                    // whatever its status, so the thread's history lives with
                    // its provider kind; offering a move the host refuses led
                    // straight to a stuck thread.
                    groups={
                      turns.length > 0
                        ? startedConversationPickerGroups(props.providerGroups ?? [], {
                            providerInstanceId: thread.providerInstanceId,
                            modelId: thread.modelId,
                          })
                        : (props.providerGroups ?? [])
                    }
                    {...(thread.modelOptionValues === undefined
                      ? {}
                      : { modelOptionValues: thread.modelOptionValues })}
                    onModelOptionChange={(optionId, value) => {
                      const driverKind = (props.providerGroups ?? []).find(
                        (group) => String(group.instance.id) === String(thread.providerInstanceId),
                      )?.instance.driverKind;
                      void changeProvider({
                        providerInstanceId: thread.providerInstanceId,
                        modelId: thread.modelId,
                        modelOptionValues: withModelOptionValue(
                          thread.modelOptionValues,
                          optionId,
                          value,
                          driverKind,
                        ),
                      });
                    }}
                    onSelect={changeProvider}
                    // A coordinator and a worker keep no choice of their
                    // own: their agents follow model roles. Worker cards
                    // are given only to a coordinator's thread.
                    agentsChoice={
                      thread.coordinatorThreadId !== undefined ||
                      props.coordinatorWorkers !== undefined
                        ? undefined
                        : { choice: thread.helperModel, onChange: changeHelperModel }
                    }
                    {...(props.onOpenSettings === undefined
                      ? {}
                      : { onOpenSettings: props.onOpenSettings })}
                    selectedModelId={thread.modelId}
                    selectedProviderInstanceId={thread.providerInstanceId}
                  />
                ),
              dictate: (
                <ComposerVoiceButton
                  disabled={creating || completionLocked}
                  onTranscript={(append) => rememberDraft(append(prompt), null)}
                  scope={typedScope}
                />
              ),
              actions: {
                kind: "send-or-stop",
                sending: turnRunning,
                send: {
                  ariaLabel: followUpSendAriaLabel(followUpRoute, {
                    directLabel:
                      props.turnClient === undefined && !turnRunning
                        ? "Create artifact"
                        : "Send follow-up",
                  }),
                  disabled: !canSubmit,
                  empty: trimmed.length === 0,
                  ...(archived ? { disabledReason: ARCHIVED_THREAD_SEND_REASON } : {}),
                  onSend: () => void submit(),
                },
                stop: {
                  ariaLabel: "Stop turn",
                  ...(props.turnClient === undefined || stoppableTurn === undefined
                    ? { disabledReason: "Stopping is available once the turn has started." }
                    : {}),
                  onStop: () => void onStop(),
                  ...(forceStop.offered
                    ? { forceStop: { onForceStop: () => void onForceStop() } }
                    : {}),
                },
              },
            }}
            progress={
              // A keyboard hint, or what Submit does while a turn runs: said in
              // the quiet line, never in a pill.
              completionLocked
                ? undefined
                : turnRunning
                  ? { text: "Submit adds this message to the queue" }
                  : props.turnClient === undefined
                    ? {
                        text: `${sendKeys.hintsFor(prompt).send} saves a Markdown artifact · ${sendKeys.hintsFor(prompt).newLine} for a new line`,
                      }
                    : undefined
            }
            notices={[
              ...paneNotices,
              ...(folderUnavailable && serverPlace === undefined
                ? [
                    {
                      key: "working-folder",
                      tone: "warning" as const,
                      text: "This thread's working folder is unavailable. Start a new thread in a folder its Project has now.",
                    },
                  ]
                : []),
              ...(folderDrops.notice === undefined ? [] : [folderDrops.notice]),
              ...(projectTrustNotice === undefined ? [] : [projectTrustNotice]),
              ...(images.message === undefined
                ? []
                : [
                    {
                      key: "image",
                      tone: "warning" as const,
                      text: images.message,
                      onDismiss: () => images.refuse(undefined),
                    },
                  ]),
              ...(turnActionMessage === undefined
                ? []
                : [
                    {
                      key: "turn-action",
                      tone: "neutral" as const,
                      text: turnActionMessage,
                      onDismiss: () => setTurnActionMessage(undefined),
                    },
                  ]),
              ...(sideChatNotice === undefined ? [] : [sideChatNotice]),
              ...draftKeepNotices({
                stagedDropped: composerDraft.stagedDropped,
                persistError: composerDraft.persistError,
              }),
              ...(cloudMachineWakeNotice === undefined ? [] : [cloudMachineWakeNotice]),
              ...(errorMessage === undefined ||
              errorToldInTranscript ||
              connectionLost ||
              (!readOnly && toolCatalogHandoffRequired)
                ? []
                : [
                    {
                      key: "error",
                      tone: "danger" as const,
                      role: "alert" as const,
                      text: errorMessage,
                      onDismiss: () => setErrorMessage(undefined),
                    },
                  ]),
              ...(!readOnly && toolCatalogHandoffRequired
                ? [
                    toolCatalogContinuationNotice({
                      disabled: !canSubmit || queueFollowUp || creating,
                      onContinue: () => void sendFolderTurn(false, true),
                    }),
                  ]
                : []),
              ...(usageLimitNotice === undefined ? [] : [usageLimitNotice]),
              ...(workflowCutOffNotice === undefined ? [] : [workflowCutOffNotice]),
              // While archived its own notice stands alone; the others follow
              // its Restore.
              ...[
                archivedThreadNotice({
                  archived,
                  awaitingAnswer: pendingRequests.some((request) => request.status === "pending"),
                  busy: archiveRestore.busy,
                  onRestore: restoreThread,
                }),
              ].filter((notice) => notice !== undefined),
              // A settled thread says when, with the way back; a task marked
              // Done says so below instead, and its Reopen also un-settles it.
              ...(completionLocked || archived
                ? []
                : [
                    settledThreadNotice({
                      settledAt: thread?.completedAt,
                      settledBy: thread?.settledBy,
                      busy: completing,
                      onUnsettle: readOnly ? undefined : () => void reopenCompleted(),
                    }),
                  ].filter((notice) => notice !== undefined)),
              // A locked task is a fact the person acts on: it stays until
              // they reopen it, which is one click from here.
              ...(completionLocked && !archived
                ? [
                    {
                      key: "locked",
                      tone: "neutral" as const,
                      holdsSend: true as const,
                      text: "This thread is marked Done.",
                      action: (
                        <OctantButton
                          disabled={completing}
                          onClick={() => void reopenCompleted()}
                          size="sm"
                          type="button"
                          variant="secondary"
                        >
                          Reopen
                        </OctantButton>
                      ),
                    },
                  ]
                : []),
              ...signInNotices,
            ]}
          />
        </section>
      </ThreadConnectionLostContext>
    </ThreadTranscriptScope>
  );
}
