import { encodeCheckoutFailure } from "@octant/contracts/thread-responses";
import {
  THREAD_COMMAND_PATH,
  THREAD_ROUTE,
  THREAD_COMMAND,
  THREAD_HEADERS,
  THREAD_PROTOCOL,
} from "@octant/contracts/thread-protocol";
import { advertiseListChanges, listChangesQuery, ListChanges } from "./listChanges";
import { isThreadRepositoryCommand } from "./checkout/threadRepositorySelections";
import type { CheckWaitSession } from "./checkout/codeCheckWaits";
import type { ThreadRoute } from "@octant/contracts";
import { codeOperationEventEndsOperation } from "@octant/domain/code-operation-end-policy";
import type { ThreadReadState } from "@octant/domain/thread-read-policy";
import { THREAD_HELPER_MODEL_REFUSALS } from "@octant/domain/thread-helper-model-policy";
import { withReadStateForRequest } from "./threadReads/readStateRows";
import {
  decodeCodeBranchConflictQuery,
  decodeCodeBranchConflicts,
  type CodeBranchConflictQuery,
  type CodeBranchConflicts,
  decodeCodeBranchPreviewQuery,
  decodeCodeBranchPreview,
  type CodeBranchPreviewQuery,
  type CodeBranchPreview,
} from "@octant/contracts/code-branch-preview";
import {
  decodeCodeChangesSinceMessageQuery,
  decodeCodeChangesSinceMessageResult,
  type CodeChangesSinceMessageQuery,
} from "@octant/contracts/code-changes-since-message";
import type { CodeOperationRuntime } from "./checkout/codeOperationRuntime";
import {
  decodeCodeLineAttributionQuery,
  decodeCodeLineAttributionResult,
  type CodeLineAttributionQuery,
} from "@octant/contracts/code-operations";
import {
  decodeCoordinatorFallbackCommand,
  decodeCoordinatorFallbackOutcome,
  decodeCoordinatorWorkspaceGraphSnapshot,
  type CoordinatorFallbackCommand,
  type CoordinatorFallbackOutcome,
  type CoordinatorWorkspaceGraphSnapshot,
} from "@octant/contracts/coordinator-delegation-graph";
import type { EventActor } from "@octant/contracts";
import { requiresLiveCodeReviewAuthority } from "./checkout/codeReviewAuthority";
import {
  decodeActivityQuery,
  encodeActivityView,
  type ActivityQuery,
  type ActivityView,
} from "@octant/contracts/code-home-activity";
import { decodeCodeBranchesToPushView } from "@octant/contracts/code-branches-to-push";
import type { CodeBranchesToPushReadOutcome } from "./checkout/codeBranchesToPushService";
import {
  decodeCodeProviderFileReviewCall,
  decodeCodeProviderFileReviewResult,
  type CodeProviderFileReviewCall,
  type CodeProviderFileReviewResult,
} from "@octant/contracts/code-provider-file-review";
import type { CodeReviewFinding } from "@octant/contracts";
import type { CodeOperationExecuteOptions } from "./checkout/codeOperationService";
import {
  attachmentPictureResponse,
  decodeAttachmentPictureSize,
  type AttachmentPictures,
  type AttachmentPictureSize,
} from "./image/attachmentPicture";
import { DEFAULT_ARCHIVED_THREADS_PAGE, isArchivedThreadsLimit } from "./archivedThreadsPage";
import {
  refusesTerminalSessionImport,
  TERMINAL_SESSION_LOCAL_ONLY,
} from "./terminalSessions/terminalSessionAuthority";
import {
  NATIVE_ARTIFACTS_LOCAL_ONLY,
  refusesThreadDocumentDelivery,
} from "./threadDocumentDeliveryAuthority";
import type {
  CheckoutSubmodulesView,
  RetryCheckoutSubmodulesResult,
} from "@octant/contracts/project-repositories";
import {
  decodeGitHistoryQuery,
  decodeGitHistoryResult,
  type GitHistoryQuery,
  type GitHistoryResult,
} from "@octant/contracts/git-history";
import {
  CodeCheckoutId,
  CodeDigest,
  CodeEvidenceContentId,
  CodeFileId,
  GlobalSequence,
  MAX_CODE_OPERATION_EVIDENCE_BYTES,
  MAX_CODE_OPERATION_TEXT_BYTES,
  OWNER_UNLOCK_HEADER,
  MAX_CODE_EVIDENCE_BATCH_ITEMS,
  MAX_CHECKOUT_ATTACHMENT_BYTES,
  MAX_CHECKOUT_CONVERSATION_PAGE_SIZE,
  decodeCheckoutAttachmentId,
  decodeCheckoutAttachmentMediaType,
  decodeCheckoutAttachmentReference,
  decodeCodeCheckoutId,
  decodeCodeBoardQuery,
  decodeCodeBoardView,
  decodeCodeProjectPullRequestQuery,
  decodeCodeProjectPullRequestRefreshCommand,
  decodeCodeProjectPullRequestView,
  decodeCodeProjectPullRequestDetailQuery,
  decodeCodeProjectPullRequestDetailRefreshCommand,
  decodeCodeProjectPullRequestDetailView,
  decodeCodeProjectPullRequestAutoFixCommand,
  decodeCodeProjectPullRequestActionCommand,
  decodeCodeProjectPullRequestActionOutcome,
  decodeCodeProjectPullRequestActionContext,
  decodeCodeProjectPullRequestActionContextQuery,
  decodeCheckoutProjectPullRequestImplementationThreadCommand,
  decodeCheckoutProjectPullRequestImplementationThreadOutcome,
  decodeCodeProjectPullRequestMergeCommand,
  decodeCodeProjectPullRequestMergeOutcome,
  decodeCodeProjectPullRequestStackMergeCommand,
  decodeCodeProjectPullRequestStackMergeOutcome,
  decodeCodeProjectPullRequestStackRebaseCommand,
  decodeCodeProjectPullRequestStackRebaseOutcome,
  decodeCodeProjectPullRequestMergeWhenReadyCommand,
  decodeCodeProjectPullRequestSwitchOutcome,
  decodeCodeProjectPullRequestSwitchTarget,
  decodeCodeProjectPullRequestSwitchesView,
  CodeProjectPullRequestForgeTarget,
  decodeCheckoutThreadComposerActivity,
  decodeCheckoutThreadCommand,
  decodeCodeEvidenceReference,
  decodeCodeEvidenceBatchRequest,
  decodeCodeEvidenceBatchResponse,
  decodeCheckoutThreadEventFrame,
  decodeCheckoutThreadFailure,
  decodeCodeOperationCommand,
  decodeCodeOperationId,
  decodeCodeOperationResult,
  decodeCodeTerminalInspection,
  decodeCodeTerminalInspectionRequest,
  decodeCodeTerminalLiveFrame,
  decodeCodeTerminalLiveRequest,
  decodeProjectTerminalCommand,
  decodeProjectTerminalResult,
  decodeCodeConversationPage,
  decodeCodeConversationWindow,
  decodeCheckoutConversationTurnSteps,
  decodeCheckoutConversationTurnStepsRequest,
  decodeCodeConversationWindowRequest,
  MAX_CODE_SEARCH_QUERY_LENGTH,
  decodeCodeFileChangeNotice,
  decodeCodeFileListingResult,
  decodeCodeSearchResult,
  decodeCodeCitedFileResultEnvelope,
  decodeCodeFileOpenResultEnvelope,
  MAX_CODE_CITED_FILE_PATH_LENGTH,
  decodeCodeFileSaveResultEnvelope,
  decodeCodeFollowUpCommand,
  decodeCodePlannerCommand,
  decodeCodePlannerCommandOutcome,
  decodeCodePlannerProposalCommand,
  decodeCodePlannerProposalOutcome,
  decodeCodePlannerView,
  decodeCodeRepositoryTestListing,
  decodeCodeRepositoryTestStatus,
  decodeCodeProjectFilePath,
  decodeCheckoutThreadFollowUpUpdated,
  decodeCheckoutThreadFollowUpView,
  decodeThreadId,
  type ThreadId,
  type CodeBoardQuery,
  type CodeBoardView,
  type CodeProjectPullRequestQuery,
  type CodeProjectPullRequestRefreshCommand,
  type CodeProjectPullRequestView,
  type CodeProjectPullRequestDetailQuery,
  type CodeProjectPullRequestDetailRefreshCommand,
  type CodeProjectPullRequestDetailView,
  type CodeProjectPullRequestAutoFixCommand,
  type CodeProjectPullRequestActionCommand,
  type CodeProjectPullRequestActionOutcome,
  type CodeProjectPullRequestActionContext,
  type CodeProjectPullRequestActionContextQuery,
  type CheckoutProjectPullRequestImplementationThreadCommand,
  type CheckoutProjectPullRequestImplementationThreadOutcome,
  type CodeProjectPullRequestMergeCommand,
  type CodeProjectPullRequestStackMergeCommand,
  type CodeProjectPullRequestStackMergeOutcome,
  type CodeProjectPullRequestStackRebaseCommand,
  type CodeProjectPullRequestStackRebaseOutcome,
  type CodeProjectPullRequestMergeOutcome,
  type CodeProjectPullRequestMergeWhenReadyCommand,
  type CodeProjectPullRequestSwitchOutcome,
  type CodeProjectPullRequestSwitchTarget,
  type CodeProjectPullRequestSwitchesView,
  type CheckoutThreadComposerActivity,
  type CheckoutAttachmentId,
  type CheckoutAttachmentMediaType,
  type CheckoutAttachmentReference,
  type CheckoutThreadBootstrap,
  type CheckoutThreadNavigation,
  type CheckoutThreadCommand,
  type CheckoutThreadCommandResult,
  type CodeWorktreeCreationFrame,
  type CodeWorktreeCreationProgress,
  type CodeEvidenceReference,
  type CodeEvidenceBatchRequest,
  type CodeEvidenceBatchResponse,
  type CheckoutThreadEventFrame,
  type CheckoutThreadFailure,
  type CodeFollowUpCommand,
  type CodePlannerCommand,
  type CodePlannerCommandOutcome,
  type CodePlannerProposalCommand,
  type CodePlannerProposalOutcome,
  type CodePlannerView,
  type CodeOperationCommand,
  type CodeOperationEventFrame,
  type CodeOperationStreamFrame,
  type CodeOperationId,
  type CodeOperationResult,
  type CodeTerminalInspection,
  type CodeTerminalInspectionRequest,
  type CodeTerminalLiveFrame,
  type CodeTerminalLiveRequest,
  type ProjectTerminalCommand,
  type CheckoutConversationPage,
  type CheckoutConversationWindow,
  type CheckoutConversationTurnSteps,
  type CheckoutConversationTurnStepsRequest,
  type CheckoutConversationWindowRequest,
  type CodeFileChangeNotice,
  type CodeSearchResult,
  type CodeSearchScope,
  type CodeFileListingResult,
  type CodeCitedFileResultEnvelope,
  type CodeFileOpenResultEnvelope,
  type CodeFileSaveResultEnvelope,
  type CodeRelativePath,
  type CodeRepositoryTestListing,
  type CodeRepositoryTestStatus,
  type CheckoutThreadFollowUpUpdated,
  type CheckoutThreadFollowUpView,
  type CheckoutThreadView,
  type WindowId,
  decodeCheckoutArchivedThreads,
  decodeCodeToolchainInventory,
  decodeCheckoutTranscriptSearch,
  type ThreadWithCheckout,
  type CodeToolchainInventory,
  type CheckoutTranscriptSearch,
} from "@octant/contracts";
import {
  decodeCodeOperationEventFrame,
  decodeCodeOperationStreamFrame,
} from "@octant/contracts/code-operation-events";
import {
  decodeCodeLanguageApprovalRequest,
  decodeCodeLanguageApprovalResult,
  decodeCodeLanguageDocumentRequest,
  decodeCodeLanguageDocumentResult,
  decodeCodeLanguageReadRequest,
  decodeCodeLanguageReadResult,
  type CodeLanguageApprovalRequest,
  type CodeLanguageDocumentRequest,
  type CodeLanguageReadRequest,
} from "@octant/contracts/code-language";
import {
  decodeCodeDebugApprovalRequest,
  decodeCodeDebugApprovalResult,
  decodeCodeDebugAttachRequest,
  decodeCodeDebugAttachResult,
  decodeCodeDebugConfigurationsRequest,
  decodeCodeDebugConfigurationsResult,
  decodeCodeDebugSessionCall,
  decodeCodeDebugSessionResult,
  decodeCodeDebugStartRequest,
  decodeCodeDebugStartResult,
} from "@octant/contracts/code-debug";
import { Schema } from "effect";
import type { GitlabSwitchTarget } from "./checkout/codeProjectPullRequestSwitchService";
import {
  FORGE_ACCOUNTS_PATH,
  readForgeAccounts,
  type ForgeAccountSources,
} from "./forges/forgeAccounts";
import type { CodeDebugService } from "./checkout/codeDebugService";
import type { CodeLanguageService } from "./checkout/codeLanguageService";
import type {
  CheckoutThreadService,
  CheckoutThreadServiceExecutionContext,
} from "./checkout/checkoutThreadService";
import type { ThreadListBoardCard } from "./checkout/checkoutBoardService";
import type { FileIdentity } from "./checkout/fileOperationPort";
import type {
  ProjectTerminalService,
  ProjectTerminalDeviceBinding,
} from "./checkout/projectTerminalService";
import { MAX_EDITABLE_CODE_FILE_BYTES } from "./checkout/codeFileService";
import type { PairedMergeUnlockPort } from "./hub/pairedMergeUnlock";
import { hubActRefusal, type HubActScopePort } from "./hub/hubActScope";
import {
  isAgentGrantSession,
  principalActsAsHostPerson,
  principalIsDirectlyPaired,
  resolveLocalWindowPrincipal,
  WINDOW_CAPABILITY_HEADER,
} from "./clientPrincipal";
import {
  authenticateRoutePrincipal,
  boundMessageSender,
  retainRouteAdmissionCurrent,
} from "./principalRouteContext";
import { approvalAnswersRead, withoutApprovalAnswers } from "./approvalAnswersRead";
import { codeOperationLiveBody, type CodeOperationEventBatch } from "./codeOperationLiveStream";
import { heldStreamAccepted, HeldStreamReaders } from "./heldStream";
import { withoutMessageRecords } from "./messageSender/streamFrameRecords";
import { eventActorForPrincipal } from "./principalEventActor";
import { isLoopbackHostname } from "./shellRoutes";
import { WindowAuthorityError, type WindowAuthorityStore } from "./windowAuthorityStore";

export const MAX_CODE_JSON_BODY_SIZE = 1_048_576;
export const MAX_CODE_FILE_BODY_SIZE = MAX_EDITABLE_CODE_FILE_BYTES;
export const MAX_CODE_NDJSON_LINE_BYTES = 1_048_576;
export const MAX_CODE_REPLAY_FRAMES = 100;

// DELETE is here for taking a staged attachment back before it is sent.
const METHODS = "GET, POST, PUT, DELETE, OPTIONS";
const HEADERS = [
  "content-type",
  "x-octant-window-capability",
  THREAD_HEADERS.checkout.threadId,
  "x-octant-code-checkout-id",
  "x-octant-code-relative-path",
  "x-octant-code-file-device",
  "x-octant-code-file-inode",
  "x-octant-code-expected-digest",
  THREAD_HEADERS.checkout.attachmentId,
  THREAD_HEADERS.checkout.displayName,
].join(", ");
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const decodeGlobalSequence = Schema.decodeUnknownSync(GlobalSequence);
const decodeCheckoutId = Schema.decodeUnknownSync(CodeCheckoutId);
const decodeContentId = Schema.decodeUnknownSync(CodeEvidenceContentId);
const decodeDigest = Schema.decodeUnknownSync(CodeDigest);
const fatalUtf8 = new TextDecoder("utf-8", { fatal: true });

export interface CodeContentRead {
  readonly bytes: Uint8Array;
  readonly digest: string;
  readonly byteLength: number;
}

export interface CodeFileSaveInput {
  readonly threadId: ThreadId;
  readonly checkoutId: typeof CodeCheckoutId.Type;
  readonly relativePath: ReturnType<typeof decodeCodeProjectFilePath>;
  readonly expectedIdentity: FileIdentity;
  readonly expectedDigest: string;
  readonly text: string;
}

export interface CodeFileListingInput {
  readonly threadId: ThreadId;
  readonly checkoutId: typeof CodeCheckoutId.Type;
  /** Subdirectory relative to the checkout root. Absent lists the root. */
  readonly directory?: CodeRelativePath | undefined;
  /** Request only immediate children of the checkout root. */
  readonly rootOnly?: boolean | undefined;
  readonly signal?: AbortSignal | undefined;
}

export interface CodeSearchFilesInput {
  readonly threadId: ThreadId;
  readonly checkoutId: typeof CodeCheckoutId.Type;
  readonly scope: CodeSearchScope;
  readonly query: string;
  readonly signal?: AbortSignal | undefined;
}

export interface CodeFileWatchInput {
  readonly threadId: ThreadId;
  readonly checkoutId: typeof CodeCheckoutId.Type;
  /** An extra folder of the Project, by absolute path, in place of the checkout. */
  readonly folder?: CodeRelativePath | undefined;
  readonly rootOnly?: boolean | undefined;
  readonly folders?: ReadonlyArray<CodeRelativePath | ".">;
  readonly signal?: AbortSignal | undefined;
}

export interface CodeFileOpenInput {
  readonly threadId: ThreadId;
  readonly checkoutId: typeof CodeCheckoutId.Type;
  readonly relativePath: CodeRelativePath;
  readonly signal?: AbortSignal | undefined;
}

export interface CodeCitedFileInput {
  readonly threadId: ThreadId;
  readonly checkoutId: typeof CodeCheckoutId.Type;
  /** The path as the reply wrote it, without a line suffix. */
  readonly path: string;
  /** A local window or a device the host's own person paired at Full. */
  readonly actsAsHostPerson: boolean;
  readonly signal?: AbortSignal | undefined;
}

export interface CodeTestListingInput {
  readonly threadId: ThreadId;
  readonly checkoutId: typeof CodeCheckoutId.Type;
}

/** A window read's answer: the page, or the refusal of an anchor the thread does not hold. */
export type CheckoutConversationWindowAnswer =
  | { readonly status: "ok"; readonly window: CheckoutConversationWindow }
  | { readonly status: "anchor-not-found" };

/** A turn steps read's answer: the page, or the refusal of an operation that is not a turn of the thread. */
export type CheckoutTurnStepsAnswer =
  | { readonly status: "ok"; readonly steps: CheckoutConversationTurnSteps }
  | { readonly status: "not-found" };

export type PullRequestPairedSession = ProjectTerminalDeviceBinding & {
  readonly sessionNow?: () => number;
};

type BoardBranchRead<Query, Answer> = (
  windowId: WindowId,
  query: Query,
  signal: AbortSignal,
  current: () => boolean,
) => Promise<Answer>;

export interface CheckoutThreadRouteService {
  readonly checkWaitSession?: (
    windowId: WindowId,
    device?: PullRequestPairedSession,
  ) => CheckWaitSession | undefined;
  /** Starts a thread in a checkout Project on what New thread gives there; see `CheckoutThreadService`. */
  readonly startProjectThread?: CheckoutThreadService["startProjectThread"];
  readonly settings: CheckoutThreadService["settings"];
  /** Running checkout threads for lightweight fleet/status polling; see `CheckoutThreadService`. */
  readonly runningThreads?: CheckoutThreadService["runningThreads"];
  readonly providerFileReview?: (
    windowId: WindowId,
    request: CodeProviderFileReviewCall,
    current: () => boolean,
    signal?: AbortSignal,
  ) => Promise<CodeProviderFileReviewResult>;
  readonly readGitHistory?: (
    windowId: WindowId,
    query: GitHistoryQuery,
    signal?: AbortSignal,
  ) => Promise<GitHistoryResult>;
  readonly bootstrap: (
    authenticatedWindowId: WindowId,
  ) => Promise<CheckoutThreadBootstrap> | CheckoutThreadBootstrap;
  /** Message search over listed checkout threads; absent, the route answers unavailable. */
  readonly searchTranscript?: (
    authenticatedWindowId: WindowId,
    query: string,
  ) => Promise<CheckoutTranscriptSearch> | CheckoutTranscriptSearch;
  /** The threads search across modes may look in: what bootstrap lists. */
  readonly listSearchableThreads?: (
    authenticatedWindowId: WindowId,
  ) => Promise<ReadonlyArray<ThreadWithCheckout>>;
  readonly navigation: (
    authenticatedWindowId: WindowId,
  ) => Promise<CheckoutThreadNavigation> | CheckoutThreadNavigation;
  /** One page of archived threads, newest first; see `CheckoutThreadService`. */
  readonly archivedThreads?: CheckoutThreadService["archivedThreads"];
  readonly read: (
    authenticatedWindowId: WindowId,
    threadId: ThreadId,
    reads?: Readonly<{ worktreeCleanup?: boolean }>,
  ) => Promise<CheckoutThreadView> | CheckoutThreadView;
  readonly execute: (
    authenticatedWindowId: WindowId,
    command: CheckoutThreadCommand,
    signal?: AbortSignal,
    executionContext?: CheckoutThreadServiceExecutionContext,
  ) => Promise<CheckoutThreadCommandResult> | CheckoutThreadCommandResult;
  readonly executeOperation?: (
    authenticatedWindowId: WindowId,
    command: CodeOperationCommand,
    options?: CodeOperationExecuteOptions,
  ) => Promise<CodeOperationResult> | CodeOperationResult;
  readonly inspectTerminal?: (
    authenticatedWindowId: WindowId,
    input: CodeTerminalInspectionRequest,
  ) => Promise<CodeTerminalInspection> | CodeTerminalInspection;
  readonly subscribe: (
    authenticatedWindowId: WindowId,
    threadId: ThreadId,
    afterSequence: number,
    signal?: AbortSignal,
  ) => AsyncIterable<CheckoutThreadEventFrame>;
  readonly subscribeOperation?: (
    authenticatedWindowId: WindowId,
    threadId: ThreadId,
    operationId: CodeOperationId,
    afterCursor: number,
    signal?: AbortSignal,
  ) => AsyncIterable<CodeOperationEventFrame>;
  /**
   * Whether a read of this operation that finds nothing new waits for the next
   * frame, because a turn still runs under it. Without it an events read is
   * never answered as a live stream.
   */
  readonly holdsOperationRead?: (operationId: CodeOperationId) => boolean;
  readonly conversation?: (
    authenticatedWindowId: WindowId,
    threadId: ThreadId,
    afterCursor: number,
    limit: number,
  ) => Promise<CheckoutConversationPage> | CheckoutConversationPage;
  /**
   * One page of a thread's own turns for a client that opens on its newest
   * turns. An anchor the thread does not hold answers 409 `stale`.
   */
  readonly conversationWindow?: (
    authenticatedWindowId: WindowId,
    threadId: ThreadId,
    request: CheckoutConversationWindowRequest,
  ) => Promise<CheckoutConversationWindowAnswer> | CheckoutConversationWindowAnswer;
  /**
   * One page of a turn's kept steps past the conversation page's 64. An
   * operation the thread does not hold as a turn answers 409 `stale`.
   */
  readonly turnSteps?: (
    authenticatedWindowId: WindowId,
    threadId: ThreadId,
    operationId: CodeOperationId,
    request: CheckoutConversationTurnStepsRequest,
  ) => Promise<CheckoutTurnStepsAnswer> | CheckoutTurnStepsAnswer;
  readonly branchConflicts?: BoardBranchRead<CodeBranchConflictQuery, CodeBranchConflicts>;
  readonly previewBranches?: BoardBranchRead<CodeBranchPreviewQuery, CodeBranchPreview>;
  readonly queryBoard?: (
    authenticatedWindowId: WindowId,
    query: CodeBoardQuery,
  ) => Promise<CodeBoardView> | CodeBoardView;
  /** Internal current-list enrichment. No separate route. */
  readonly queryThreadListBoard?: (
    authenticatedWindowId: WindowId,
    navigation: CheckoutThreadNavigation,
  ) => Promise<ReadonlyArray<ThreadListBoardCard>>;
  readonly queryProjectPullRequests?: (
    authenticatedWindowId: WindowId,
    query: CodeProjectPullRequestQuery,
  ) => Promise<CodeProjectPullRequestView> | CodeProjectPullRequestView;
  readonly refreshProjectPullRequests?: (
    authenticatedWindowId: WindowId,
    command: CodeProjectPullRequestRefreshCommand,
    signal?: AbortSignal,
  ) => Promise<CodeProjectPullRequestView> | CodeProjectPullRequestView;
  readonly queryProjectPullRequestDetail?: (
    authenticatedWindowId: WindowId,
    query: CodeProjectPullRequestDetailQuery,
  ) => Promise<CodeProjectPullRequestDetailView> | CodeProjectPullRequestDetailView;
  readonly refreshProjectPullRequestDetail?: (
    authenticatedWindowId: WindowId,
    command: CodeProjectPullRequestDetailRefreshCommand,
    signal?: AbortSignal,
  ) => Promise<CodeProjectPullRequestDetailView> | CodeProjectPullRequestDetailView;
  readonly mergeProjectPullRequest?: (
    authenticatedWindowId: WindowId,
    command: CodeProjectPullRequestMergeCommand,
    signal: AbortSignal | undefined,
    caller: "local-window" | "remote-device",
    actor?: EventActor,
  ) => Promise<CodeProjectPullRequestMergeOutcome> | CodeProjectPullRequestMergeOutcome;
  /** Merge a whole stack in one step, from the bottom. */
  readonly mergeProjectPullRequestStack?: (
    authenticatedWindowId: WindowId,
    command: CodeProjectPullRequestStackMergeCommand,
    signal: AbortSignal,
    caller: "local-window" | "remote-device",
    actor?: EventActor,
  ) => Promise<CodeProjectPullRequestStackMergeOutcome>;
  /** Rebase a whole stack onto its base and push every layer, or none, under a lease. */
  readonly rebaseProjectPullRequestStack?: (
    authenticatedWindowId: WindowId,
    command: CodeProjectPullRequestStackRebaseCommand,
    signal: AbortSignal,
    caller: "local-window" | "remote-device",
    actor?: EventActor,
  ) => Promise<CodeProjectPullRequestStackRebaseOutcome>;
  /** The person's labels, comment, review reply, close, and reopen. */
  readonly actOnProjectPullRequest?: (
    authenticatedWindowId: WindowId,
    command: CodeProjectPullRequestActionCommand,
    signal: AbortSignal,
    caller: "local-window" | "remote-device",
    actor?: EventActor,
  ) => Promise<CodeProjectPullRequestActionOutcome>;
  /** The labels and review threads the person's pull-request controls name. */
  readonly readProjectPullRequestActionContext?: (
    authenticatedWindowId: WindowId,
    query: CodeProjectPullRequestActionContextQuery,
    signal: AbortSignal,
    caller: "local-window" | "remote-device",
  ) => Promise<CodeProjectPullRequestActionContext>;
  /** Starts a dedicated PR-branch worktree checkout thread and links the PR. */
  readonly startProjectPullRequestImplementationThread?: (
    authenticatedWindowId: WindowId,
    command: CheckoutProjectPullRequestImplementationThreadCommand,
    signal: AbortSignal,
    caller: "local-window" | "remote-device",
    actor?: EventActor,
  ) => Promise<CheckoutProjectPullRequestImplementationThreadOutcome>;
  /** A pull request's Merge when ready and Auto-fix switches. */
  readonly queryProjectPullRequestSwitches?: (
    authenticatedWindowId: WindowId,
    target: CodeProjectPullRequestSwitchTarget | GitlabSwitchTarget,
    device?: PullRequestPairedSession,
  ) => Promise<CodeProjectPullRequestSwitchesView>;
  readonly setProjectPullRequestMergeWhenReady?: (
    authenticatedWindowId: WindowId,
    command: CodeProjectPullRequestMergeWhenReadyCommand,
    signal: AbortSignal,
    caller: "local-window" | "remote-device",
    actor: EventActor,
  ) => Promise<CodeProjectPullRequestSwitchOutcome>;
  readonly setProjectPullRequestAutoFix?: (
    authenticatedWindowId: WindowId,
    command: CodeProjectPullRequestAutoFixCommand,
    initiator: "user" | "agent",
    actor: EventActor,
    device?: PullRequestPairedSession,
  ) => Promise<CodeProjectPullRequestSwitchOutcome>;
  /** A window's person is composing in a checkout thread; Auto-fix holds back. */
  readonly noteComposerActivity?: (
    authenticatedWindowId: WindowId,
    activity: CheckoutThreadComposerActivity,
  ) => Promise<void> | void;
  /**
   * The Project's planner designation and proposals. Optional like the board:
   * a host without the planner capability answers `unavailable`, not 404.
   */
  readonly readPlanner?: (
    authenticatedWindowId: WindowId,
    projectId: string,
  ) => Promise<CodePlannerView> | CodePlannerView;
  readonly executePlanner?: (
    authenticatedWindowId: WindowId,
    command: CodePlannerCommand,
    actor: EventActor,
  ) => Promise<CodePlannerCommandOutcome> | CodePlannerCommandOutcome;
  readonly executePlannerProposal?: (
    authenticatedWindowId: WindowId,
    command: CodePlannerProposalCommand,
    signal: AbortSignal,
    actor: EventActor,
  ) => Promise<CodePlannerProposalOutcome> | CodePlannerProposalOutcome;
  readonly readCoordinatorGraph?: (
    authenticatedWindowId: WindowId,
    coordinatorThreadId: ThreadId,
  ) =>
    | Promise<CoordinatorWorkspaceGraphSnapshot | undefined>
    | CoordinatorWorkspaceGraphSnapshot
    | undefined;
  readonly executeCoordinatorFallback?: (
    authenticatedWindowId: WindowId,
    command: CoordinatorFallbackCommand,
    actor: EventActor,
  ) => Promise<CoordinatorFallbackOutcome> | CoordinatorFallbackOutcome;
  readonly readFollowUp?: (
    authenticatedWindowId: WindowId,
    threadId: ThreadId,
  ) => Promise<CheckoutThreadFollowUpView> | CheckoutThreadFollowUpView;
  readonly executeFollowUp?: (
    authenticatedWindowId: WindowId,
    command: CodeFollowUpCommand,
  ) => Promise<CheckoutThreadFollowUpUpdated> | CheckoutThreadFollowUpUpdated;
  readonly readContent: (
    authenticatedWindowId: WindowId,
    contentId: string,
  ) => Promise<CodeContentRead> | CodeContentRead;
  readonly readOperationContent?: (
    authenticatedWindowId: WindowId,
    threadId: ThreadId,
    operationId: CodeOperationId,
    contentId: string,
    admissionCurrent?: () => boolean,
  ) => Promise<CodeContentRead> | CodeContentRead;
  readonly readOperationContents?: (
    authenticatedWindowId: WindowId,
    input: CodeEvidenceBatchRequest,
    admissionCurrent?: () => boolean,
  ) => Promise<CodeEvidenceBatchResponse> | CodeEvidenceBatchResponse;
  readonly saveFile: (
    authenticatedWindowId: WindowId,
    input: CodeFileSaveInput,
    actor: EventActor,
  ) => Promise<CodeFileSaveResultEnvelope> | CodeFileSaveResultEnvelope;
  /**
   * Open a confined file for the editor surface (#code-file tabs). Like
   * `saveFile`, the caller supplies only thread-relative identity; root
   * resolution and authority stay server-side.
   */
  readonly openFile: (
    authenticatedWindowId: WindowId,
    input: CodeFileOpenInput,
  ) => Promise<CodeFileOpenResultEnvelope> | CodeFileOpenResultEnvelope;
  /**
   * Opens a path a reply cited: checkout-relative when it lies in the
   * checkout, read-only when it lies elsewhere on the host.
   */
  readonly openCitedFile?: (
    authenticatedWindowId: WindowId,
    input: CodeCitedFileInput,
  ) => Promise<CodeCitedFileResultEnvelope>;
  /**
   * Resolves a Code file identity (journaled or opened via `openFile`) to its
   * authorized local root and path for desktop external-editor / default-app
   * handoff.
   */
  readonly resolveDesktopFileTarget?: (
    authenticatedWindowId: WindowId,
    input: {
      readonly threadId: typeof ThreadId.Type;
      readonly checkoutId: typeof CodeCheckoutId.Type;
      readonly fileId: typeof CodeFileId.Type;
    },
  ) => Promise<{ readonly rootPath: string; readonly relativePath: CodeRelativePath } | undefined>;
  /**
   * Confined listing of the checkout bound to a thread (#code-file-explorer).
   * Optional so a host without a listing capability answers `unavailable`
   * rather than 404, which is the honest distinction between "this host cannot
   * list" and "this route does not exist".
   */
  readonly listFiles?: (
    authenticatedWindowId: WindowId,
    input: CodeFileListingInput,
  ) => Promise<CodeFileListingResult> | CodeFileListingResult;
  /**
   * Read one checkout file without the file helper. Host-internal: no route
   * serves it; Side Chat's read tool calls it. Optional like `listFiles`.
   */
  readonly readFile?: CheckoutThreadService["readFile"];
  readonly readLineAttribution?: CheckoutThreadService["readLineAttribution"];
  readonly readChangesSinceMessage?: CodeOperationRuntime["readChangesSinceMessage"];
  /**
   * Bounded search of the thread's checkout by path or by content. Optional
   * for the same reason as `listFiles`.
   */
  readonly searchFiles?: (
    authenticatedWindowId: WindowId,
    input: CodeSearchFilesInput,
  ) => Promise<CodeSearchResult> | CodeSearchResult;
  /**
   * Live notices that files under the thread's checkout changed. Optional for
   * the same reason as `listFiles`: a host with no watcher answers
   * `unavailable` rather than 404, and the renderer keeps manual refresh.
   *
   * The stream may be promised so the host can authorize before handing one
   * back; a rejection then still has a status code to become.
   */
  /**
   * End the file watches a window left open, because its capability was
   * revoked. Optional: a host with no watching has nothing to end.
   */
  readonly revokeWindow?: (windowId: WindowId) => void;
  readonly watchFiles?: (
    authenticatedWindowId: WindowId,
    input: CodeFileWatchInput,
  ) => AsyncIterable<CodeFileChangeNotice> | Promise<AsyncIterable<CodeFileChangeNotice>>;
  /**
   * A terminal's output as it is printed, outside the journal. Authorized
   * before the stream exists, so a refusal is a status; optional so a host
   * without it answers `unavailable` and the window reads the journal instead.
   */
  readonly watchTerminal?: (
    authenticatedWindowId: WindowId,
    input: CodeTerminalLiveRequest & { readonly signal?: AbortSignal | undefined },
  ) => Promise<AsyncIterable<CodeTerminalLiveFrame>>;
  /**
   * The repository tests the thread's checkout offers. Optional for the same
   * reason as `listFiles`: a host with no discovery answers `unavailable`
   * rather than 404, so "this host cannot discover tests" stays distinct from
   * "this route does not exist".
   */
  readonly listTests?: (
    authenticatedWindowId: WindowId,
    input: CodeTestListingInput,
  ) => Promise<CodeRepositoryTestListing> | CodeRepositoryTestListing;
  /**
   * The newest repository test result the thread's checkout still holds, so a
   * reopened Tests surface shows the run that already happened instead of "Not
   * run". Optional for the same reason as `listTests`: a host without the
   * operation journal answers `unavailable` rather than claiming the thread
   * never ran a test.
   */
  readonly readRepositoryTestStatus?: (
    authenticatedWindowId: WindowId,
    input: CodeTestListingInput,
  ) => Promise<CodeRepositoryTestStatus> | CodeRepositoryTestStatus;
  readonly stageEvidence?: (
    authenticatedWindowId: WindowId,
    threadId: ThreadId,
    text: string,
  ) => Promise<CodeEvidenceReference> | CodeEvidenceReference;
  readonly stageAttachment?: (
    authenticatedWindowId: WindowId,
    input: {
      readonly threadId: ThreadId;
      readonly attachmentId: CheckoutAttachmentId;
      readonly displayName: string;
      readonly mediaType: CheckoutAttachmentMediaType;
      readonly bytes: Uint8Array;
      readonly signal?: AbortSignal;
    },
  ) => Promise<CheckoutAttachmentReference>;
  readonly readAttachment?: (
    authenticatedWindowId: WindowId,
    threadId: ThreadId,
    input: {
      readonly attachmentId: CheckoutAttachmentId;
      readonly byteLength: number;
      readonly digest: string;
    },
  ) => Promise<Uint8Array>;
  readonly discardAttachment?: (
    authenticatedWindowId: WindowId,
    threadId: ThreadId,
    attachmentId: CheckoutAttachmentId,
  ) => Promise<void>;
}

export interface CheckoutThreadRouteDependencies {
  /**
   * How far the host's own person has read each thread. Rows go out with it
   * only to that person's windows and devices.
   */
  readonly readPositions?: (mode: ThreadRoute) => ReadonlyMap<string, ThreadReadState>;
  /**
   * Marks the thread's running turn as answered from outside its window, when
   * a paired device answers its approval or question, before the turn takes it.
   */
  readonly answeredElsewhere?: (threadId: string) => void;
  readonly proposeFindingLesson?: (
    windowId: WindowId,
    finding: CodeReviewFinding,
    note: string,
    current: () => boolean,
    signal: AbortSignal,
  ) => Promise<string | undefined>;
  readonly service: CheckoutThreadRouteService;
  readonly forgeAccounts?: ForgeAccountSources;
  /** Makes the smaller pictures of image attachments; absent, the route answers unavailable. */
  readonly attachmentPictures?: AttachmentPictures;
  /**
   * The owner unlock a paired client's merge may need. Absent, or with its
   * switch off, a paired client's merge keeps its confirmation and checks gate.
   */
  readonly pairedMergeUnlock?: () => PairedMergeUnlockPort | undefined;
  /** The member's Act item for its hub, which bounds where a device only the hub introduced may start a thread. */
  readonly hubActScope?: () => HubActScopePort | undefined;
  /** Terminals a checkout Project owns without a thread; absent on a host without them. */
  readonly projectTerminals?: Pick<ProjectTerminalService, "execute">;
  /**
   * Language reads answered by confined language servers; absent on a host
   * without them, which then answers `unavailable` rather than 404.
   */
  readonly language?: Pick<CodeLanguageService, "syncDocument" | "read" | "approve">;
  /**
   * Debug sessions; absent on a host without them, which then answers
   * `unavailable` rather than 404.
   */
  readonly debug?: Pick<
    CodeDebugService,
    "configurations" | "approve" | "start" | "attach" | "session"
  >;
  /** Read-only host PATH & configured Code toolchain inventory for Settings › Editor & terminal. */
  readonly readCodeToolchains?: () => CodeToolchainInventory;
  /**
   * Authorized Code Home activity reads; absent on a host without the
   * journal-backed history, which then answers `unavailable` rather than 404.
   */
  readonly homeActivity?: {
    readonly read: (
      windowId: WindowId,
      query: ActivityQuery,
      admission: () => boolean,
      signal?: AbortSignal,
    ) => Promise<ActivityView>;
  };
  /**
   * Local-only host Git read for Home's "Branches with work to push" widget;
   * absent on hosts that do not support it, which answer `unavailable` (503).
   */
  readonly branchesToPush?: {
    readonly read: (
      windowId: WindowId,
      signal?: AbortSignal,
    ) => Promise<CodeBranchesToPushReadOutcome>;
  };
  /** Submodule status listing and on-demand retry init for a thread checkout. */
  readonly checkoutSubmodules?: {
    readonly list: (
      windowId: WindowId,
      threadId: ThreadId,
      checkoutId: CodeCheckoutId,
      signal: AbortSignal,
    ) => Promise<CheckoutSubmodulesView>;
    readonly retryInit: (
      windowId: WindowId,
      threadId: ThreadId,
      checkoutId: CodeCheckoutId,
      signal: AbortSignal,
    ) => Promise<RetryCheckoutSubmodulesResult>;
  };
  readonly windowAuthorityStore: WindowAuthorityStore;
  /**
   * Keeps the running request's admission for the reads of an answer that
   * outlives it; see `CodeProjectAccess`. Without it, or for a scope it keeps
   * nothing for, such a read is judged as whatever runs it.
   */
  readonly retainReads?: (
    windowId: WindowId,
  ) => (<T>(read: () => Promise<T>) => Promise<T>) | undefined;
  readonly maxJsonBodySize?: number;
  readonly maxFileBodySize?: number;
  readonly now?: () => number;
}

/**
 * Operations the host runs only, or on easier terms, for the person. An agent
 * grant's session never speaks as them, whatever else it carries.
 */
const PERSONS_OWN_OPERATIONS: ReadonlySet<CodeOperationCommand["kind"]> = new Set([
  "answer-provider-input",
  "switch-git-branch",
  "create-git-branch",
  "pull-git",
  "push-git",
]);

/**
 * Git work that goes on when the phone's connection drops, and that a device
 * revoked while it waited in the checkout's queue may no longer have done.
 */
const OUTLASTING_GIT_OPERATIONS: ReadonlySet<CodeOperationCommand["kind"]> = new Set([
  "stage-git",
  "unstage-git",
  "discard-git-changes",
  "commit-git",
  "push-git",
  "merge-run",
]);

export function createCheckoutThreadRouteHandler(dependencies: CheckoutThreadRouteDependencies) {
  const now = dependencies.now ?? Date.now;
  const heldStreams = new HeldStreamReaders();
  const changes = new ListChanges(now);
  const jsonLimit = dependencies.maxJsonBodySize ?? MAX_CODE_JSON_BODY_SIZE;
  const fileLimit = dependencies.maxFileBodySize ?? MAX_CODE_FILE_BODY_SIZE;

  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/code/")) return undefined;
    const origin = request.headers.get("origin");
    if (!isLoopbackHostname(url.hostname)) {
      return failureResponse(
        { category: "unsupported", message: "Thread API requests must use loopback." },
        400,
        null,
      );
    }
    if (origin !== null && !isAllowedOrigin(origin)) {
      return failureResponse(
        { category: "unsupported", message: "Renderer origin is not allowed." },
        400,
        null,
      );
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    const route = matchRoute(url.pathname);
    if (route === undefined) return undefined;

    let authenticatedWindowId: WindowId;
    // The host's own person speaks as `user`: at a local window, or on a
    // device they paired (maintainer decision, 2026-11-12). The same route
    // chain serves the authenticated remote gateway, so every other device
    // session (hub-introduced, an agent grant) stays gated as an agent and
    // cannot skip a Code approval by reaching the route directly.
    let operationInitiator: "user" | "agent";
    // The transport the request arrived on: only a local window holds a
    // capability to recheck.
    let principalContext: ReturnType<typeof authenticateRoutePrincipal>;
    let callerKind: "local-window" | "remote-device";
    // Whose rules the request is judged by. A device the person paired is
    // judged as a local window is; it stays the principal and the actor.
    let callerAuthority: "local-window" | "remote-device";
    let agentGrantSession: boolean;
    let directlyPaired: boolean;
    // A device only the hub introduced: it starts threads, answers approvals
    // and questions, and stops turns within the member's Act item.
    let hubIntroduced = false;
    // Who the journal names for what this request changes: the device, when a
    // device asked.
    let callerActor: EventActor;
    let sessionNow: (() => number) | undefined;
    let personPairedDeviceBinding: ProjectTerminalDeviceBinding | undefined;
    let liveAdmissionCurrent: () => boolean;
    let principalAbortSignal: AbortSignal | undefined;
    const originalWindowCapability = request.headers.get(WINDOW_CAPABILITY_HEADER);
    let admissionCurrent: () => boolean;
    try {
      if (url.searchParams.has("windowId")) {
        throw new CheckoutThreadRouteRejected(
          "Thread requests cannot supply window identity.",
          400,
        );
      }
      principalContext = authenticateRoutePrincipal({
        request,
        store: dependencies.windowAuthorityStore,
        now: now(),
      });
      authenticatedWindowId = principalContext.scopeId;
      callerKind = principalContext.principal.kind;
      principalAbortSignal = principalContext.abortSignal;
      callerAuthority = principalActsAsHostPerson(principalContext.principal)
        ? "local-window"
        : "remote-device";
      agentGrantSession = isAgentGrantSession(principalContext.principal);
      directlyPaired = principalIsDirectlyPaired(principalContext.principal);
      hubIntroduced =
        principalContext.principal.kind === "remote-device" &&
        callerAuthority === "remote-device" &&
        !agentGrantSession;
      callerActor = eventActorForPrincipal(principalContext.principal);
      sessionNow = principalContext.sessionNow;
      personPairedDeviceBinding =
        principalContext.principal.kind === "remote-device" &&
        principalActsAsHostPerson(principalContext.principal)
          ? {
              deviceId: String(principalContext.principal.deviceId),
              sessionId: String(principalContext.principal.sessionId),
              credentialGeneration: principalContext.principal.credentialGeneration,
            }
          : undefined;
      operationInitiator = callerAuthority === "local-window" ? "user" : "agent";
      const capability = request.headers.get(WINDOW_CAPABILITY_HEADER) ?? "";
      // Review and selected-hunk requests recheck that this same window still
      // holds the authority it presented, at each awaited step of the request.
      liveAdmissionCurrent = () => {
        if (request.signal.aborted || principalContext.abortSignal?.aborted === true) return false;
        if (principalContext.principal.kind === "remote-device") return true;
        try {
          return (
            String(dependencies.windowAuthorityStore.authenticate(capability, now())) ===
              String(principalContext.scopeId) &&
            String(principalContext.principal.windowId) === String(principalContext.scopeId)
          );
        } catch {
          return false;
        }
      };
      admissionCurrent = retainRouteAdmissionCurrent({
        request,
        context: principalContext,
        store: dependencies.windowAuthorityStore,
        now,
      });
    } catch (error) {
      if (error instanceof WindowAuthorityError) {
        return failureResponse(
          { category: "unauthorized", message: "Thread request is unauthorized." },
          401,
          origin,
        );
      }
      return failureResponse(
        { category: "invalid", message: publicMessage(error, "Thread request is invalid.") },
        error instanceof CheckoutThreadRouteRejected ? error.status : 400,
        origin,
      );
    }

    // A grant cannot supply the person's confirmation or vouch for waking a
    // linked thread, even if a pairing claim accompanies it.
    if (
      agentGrantSession &&
      (route.kind === "project-pull-requests-merge" ||
        route.kind === "project-pull-requests-merge-stack" ||
        route.kind === "project-pull-requests-merge-when-ready" ||
        route.kind === "project-pull-requests-auto-fix")
    ) {
      return failureResponse(
        {
          category: "unauthorized",
          message: "An agent grant cannot merge or change pull-request switches.",
        },
        403,
        origin,
      );
    }

    const pullRequestSession = personPairedDeviceBinding && {
      ...personPairedDeviceBinding,
      ...(sessionNow && { sessionNow }),
    };

    // A host may ask a hub-introduced client's merge for a fresh unlock on an
    // owner device first. A local window's click and a merge from a device the
    // host's own person paired need none, and the check runs before the
    // service is reached, so a refused merge changes nothing.
    const ownerUnlockRefusal = (body: Uint8Array) => {
      if (callerAuthority !== "remote-device") return undefined;
      const unlock = dependencies.pairedMergeUnlock?.();
      if (unlock === undefined || !unlock.required()) return undefined;
      const checked = unlock.verify({
        path: url.pathname,
        body: fatalUtf8.decode(body),
        proof: request.headers.get(OWNER_UNLOCK_HEADER),
      });
      return checked.status === "unlocked" ? undefined : checked;
    };

    // Where a hub-introduced device may start a thread: a Project the member's
    // Act item names, read at this start. Preparing the Project's checkout and
    // reading its remotes are the start's first steps, so they are held to the
    // same item; otherwise such a device could observe any Project's checkout.
    // A fork's Project is its source's, which this route does not read, so a
    // fork from such a device is refused while this host is in a hub.
    const hubActStartRefusal = (command: CheckoutThreadCommand | undefined): string | undefined => {
      const projectId =
        command?.kind === THREAD_COMMAND.checkout.create
          ? String(command.thread.projectId)
          : command?.kind === THREAD_COMMAND.checkout.createManaged ||
              command?.kind === "prepare-code-project-checkout" ||
              command?.kind === "get-worktree-remote-facts"
            ? String(command.projectId)
            : command?.kind === THREAD_COMMAND.checkout.fork
              ? ""
              : undefined;
      if (projectId === undefined) return undefined;
      return hubActRefusal(dependencies.hubActScope?.(), projectId, "start");
    };

    // Answering a thread's approval or question, sending a turn (a started
    // thread's first message included), and Stop, likewise: only in a
    // Project the member's Act item names, read at this request. The Project
    // is the thread's own, read under this caller's scope; a thread it cannot
    // read names no Project, so the request is refused while this host is in a
    // hub and keeps its own rules otherwise.
    const hubActOperationRefusal = async (
      operation: CodeOperationCommand,
    ): Promise<string | undefined> => {
      const action =
        operation.kind === "answer-provider-approval" || operation.kind === "answer-provider-input"
          ? "answer"
          : operation.kind === "cancel-provider-turn" ||
              operation.kind === "force-stop-provider-turn"
            ? "stop"
            : operation.kind === "start-provider-turn"
              ? "turn"
              : undefined;
      const scope = dependencies.hubActScope?.();
      if (action === undefined || scope === undefined) return undefined;
      let projectId: string | undefined;
      try {
        const view = await dependencies.service.read(authenticatedWindowId, operation.threadId);
        projectId = String(view.thread.projectId);
      } catch {
        projectId = undefined;
      }
      return hubActRefusal(scope, projectId, action);
    };

    const checkWaitSession = () =>
      callerAuthority === "local-window" &&
      !agentGrantSession &&
      liveAdmissionCurrent() &&
      admissionCurrent()
        ? dependencies.service.checkWaitSession?.(authenticatedWindowId, pullRequestSession)
        : undefined;
    const withCodeReadState = <T extends CheckoutThreadNavigation>(answer: T): T => ({
      ...(checkWaitSession()?.decorate(answer) ?? answer),
      activity: withReadStateForRequest(
        request,
        answer.activity,
        (entry) => String(entry.threadId),
        () => dependencies.readPositions?.(THREAD_ROUTE.checkout),
      ),
    });

    try {
      switch (route.kind) {
        case "settings":
          requireMethodAndEmptyQuery(request, url, "GET");
          return jsonResponse(dependencies.service.settings(), 200, origin);
        case "toolchains":
          requireMethodAndEmptyQuery(request, url, "GET");
          if (dependencies.readCodeToolchains === undefined) {
            return failureResponse(
              { category: "unavailable", message: "Toolchains are unavailable." },
              503,
              origin,
            );
          }
          return jsonResponse(
            decodeCodeToolchainInventory(dependencies.readCodeToolchains()),
            200,
            origin,
          );
        case "bootstrap":
          requireMethodAndEmptyQuery(request, url, "GET");
          return jsonResponse(
            withCodeReadState(await dependencies.service.bootstrap(authenticatedWindowId)),
            200,
            origin,
          );
        case "transcript-search":
          if (request.method !== "GET" || [...url.searchParams.keys()].some((key) => key !== "q")) {
            throw new CheckoutThreadRouteRejected("Thread request is invalid.", 400);
          }
          if (dependencies.service.searchTranscript === undefined) {
            return failureResponse(
              { category: "unavailable", message: "Message search is unavailable." },
              503,
              origin,
            );
          }
          return jsonResponse(
            decodeCheckoutTranscriptSearch(
              await dependencies.service.searchTranscript(
                authenticatedWindowId,
                url.searchParams.get("q") ?? "",
              ),
            ),
            200,
            origin,
          );
        case "navigation": {
          const query = listChangesQuery(url.searchParams);
          if (
            request.method !== "GET" ||
            query === "invalid" ||
            url.searchParams.size !== (query === undefined ? 0 : 1)
          ) {
            throw new CheckoutThreadRouteRejected("Thread request is invalid.", 400);
          }
          const value = withCodeReadState(
            await dependencies.service.navigation(authenticatedWindowId),
          );
          return advertiseListChanges(
            jsonResponse(changes.answer(query, principalContext.principal, value), 200, origin),
          );
        }
        case "archived": {
          const request_ = archivedPageRequest(request, url);
          if (dependencies.service.archivedThreads === undefined) {
            return failureResponse(
              { category: "unavailable", message: "Archived threads are unavailable." },
              503,
              origin,
            );
          }
          return jsonResponse(
            decodeCheckoutArchivedThreads(
              await dependencies.service.archivedThreads(authenticatedWindowId, request_),
            ),
            200,
            origin,
          );
        }
        case "thread": {
          // A client built before the thread view named a cleaned-up worktree
          // refuses a view with a key it does not know, so the field is sent
          // only to one that says it reads it. A query, not a header: a paired
          // device's forwarding refuses a header it does not list.
          const readsCleanup = url.search === "?reads=worktree-cleanup";
          if (!readsCleanup) requireMethodAndEmptyQuery(request, url, "GET");
          else if (request.method !== "GET") {
            throw new CheckoutThreadRouteRejected("Thread request is invalid.", 400);
          }
          const threadId = decodePathThreadId(route.threadId);
          return jsonResponse(
            await dependencies.service.read(authenticatedWindowId, threadId, {
              worktreeCleanup: readsCleanup,
            }),
            200,
            origin,
          );
        }
        case "commands": {
          requireMethodAndEmptyQuery(request, url, "POST");
          requireJsonContentType(request);
          const body = await readBoundedBytes(request, jsonLimit);
          const value = parseJson(body);
          if (isRecord(value) && Object.prototype.hasOwnProperty.call(value, "windowId")) {
            throw new CheckoutThreadRouteRejected(
              "Thread requests cannot supply window identity.",
              400,
            );
          }
          let command: CheckoutThreadCommand | undefined;
          try {
            command = decodeCheckoutThreadCommand(value);
          } catch {
            // The authenticated command endpoint also carries strict Code operations.
          }
          const actRefusal = hubIntroduced ? hubActStartRefusal(command) : undefined;
          if (actRefusal !== undefined) {
            return failureResponse({ category: "unauthorized", message: actRefusal }, 403, origin);
          }
          const owner = callerAuthority === "local-window" && !agentGrantSession;
          const repositoryRequest = command !== undefined && isThreadRepositoryCommand(command);
          const checkWait = command?.kind === THREAD_COMMAND.checkout.snoozeUntilChecks;
          if (checkWait && !owner) {
            return failureResponse(
              {
                category: "unauthorized",
                message: "Only a person can snooze until checks finish.",
              },
              403,
              origin,
            );
          }
          if (repositoryRequest && !owner) {
            return failureResponse(
              {
                category: "unauthorized",
                message: "Only the owner can select thread repositories.",
              },
              403,
              origin,
            );
          }
          if (
            command?.kind === THREAD_COMMAND.checkout.changeDocumentDelivery &&
            refusesThreadDocumentDelivery(request, command.documentDelivery)
          ) {
            return failureResponse(
              { category: "unauthorized", message: NATIVE_ARTIFACTS_LOCAL_ONLY },
              403,
              origin,
            );
          }
          if (
            command !== undefined &&
            callerAuthority !== "local-window" &&
            ((command.kind === THREAD_COMMAND.checkout.changeAccess &&
              ((command.strict !== undefined && (command.strict !== true || agentGrantSession)) ||
                command.fullAccessSandbox !== undefined)) ||
              (command.kind === THREAD_COMMAND.checkout.create &&
                ((command.thread.strict !== undefined &&
                  (command.thread.strict !== true || agentGrantSession)) ||
                  command.thread.fullAccessSandbox !== undefined)) ||
              (command.kind === THREAD_COMMAND.checkout.updateSettings &&
                ((command.defaultStrict !== undefined &&
                  (command.defaultStrict !== true || agentGrantSession)) ||
                  command.defaultFullAccessSandbox !== undefined)))
          )
            return failureResponse(
              {
                category: "unauthorized",
                message:
                  "Only you, from a window or a device you paired, can change Strict protections.",
              },
              403,
              origin,
            );
          // The coordinator role, its bounds and workers' level, the wake
          // switches, and how coordinators start workers are the person's
          // choices, at a window on this host or on a device they paired; any
          // agent-gated caller may watch, never set.
          if (
            command !== undefined &&
            (callerAuthority !== "local-window" || agentGrantSession) &&
            (command.kind === "read-code-project-report-page" ||
              command.kind === THREAD_COMMAND.checkout.openProjectConversation ||
              command.kind === THREAD_COMMAND.checkout.setCoordinator ||
              command.kind === THREAD_COMMAND.checkout.setCoordinatorBounds ||
              command.kind === THREAD_COMMAND.checkout.setCoordinatorChoices ||
              command.kind === THREAD_COMMAND.checkout.setCoordinatorDoneWhen ||
              command.kind === THREAD_COMMAND.checkout.setMessageWake ||
              command.kind === THREAD_COMMAND.checkout.setCoordinatorWake ||
              (command.kind === THREAD_COMMAND.checkout.updateSettings &&
                (command.coordinatorStarting !== undefined ||
                  command.coordinatorStartingByProject !== undefined ||
                  command.coordinatorAutoReview !== undefined ||
                  command.coordinatorAutoReviewByProject !== undefined ||
                  command.coordinatorWorkerListing !== undefined ||
                  command.coordinatorWorkerListingByProject !== undefined ||
                  command.coordinatorOpenWorkerLimit !== undefined ||
                  // A Project's Review flows choice is the person's, as its
                  // start setting is.
                  command.reviewFlowsByProject !== undefined)))
          ) {
            const action =
              command.kind === THREAD_COMMAND.checkout.openProjectConversation
                ? "open the Project conversation"
                : command.kind === "read-code-project-report-page"
                  ? "read Project reports"
                  : command.kind === THREAD_COMMAND.checkout.updateSettings &&
                      command.reviewFlowsByProject !== undefined
                    ? "change a Project's review flows choice"
                    : command.kind === THREAD_COMMAND.checkout.setCoordinatorChoices
                      ? "change a coordinator's model routing"
                      : "set coordinators and wake switches";
            return failureResponse(
              {
                category: "unauthorized",
                message: `Only you, from a window or a device you paired, can ${action}.`,
              },
              403,
              origin,
            );
          }
          // The model a thread's agents run on is the person's choice, set on
          // a thread or carried by its creation; an agent grant and a device
          // only the hub introduced never set it.
          const setsHelperModel =
            command !== undefined &&
            (command.kind === THREAD_COMMAND.checkout.setHelperModel ||
              (command.kind === THREAD_COMMAND.checkout.createManaged &&
                command.helperModel !== undefined) ||
              (command.kind === THREAD_COMMAND.checkout.create &&
                command.thread.helperModel !== undefined));
          if (setsHelperModel && !owner) {
            return failureResponse(
              {
                category: "unauthorized",
                message: THREAD_HELPER_MODEL_REFUSALS["not-a-person"],
              },
              403,
              origin,
            );
          }
          // Which pull requests a thread stands for is the person's choice, at a
          // window on this host or on a device they paired at Full. A device
          // only the hub introduced starts threads, answers them and stops
          // them, and nothing else (maintainer decision, 2026-11-20).
          if (
            command?.kind === THREAD_COMMAND.checkout.unlinkPullRequest &&
            (callerAuthority !== "local-window" || agentGrantSession)
          ) {
            return failureResponse(
              {
                category: "unauthorized",
                message:
                  "Only you, from a window or a device you paired, can unlink a pull request from a thread.",
              },
              403,
              origin,
            );
          }
          // A link decides which issues the host and the agent may write to
          // under the host's own tracker accounts, so it is the person's act;
          // a device only the hub introduced acts as an agent here.
          if (
            (command?.kind === THREAD_COMMAND.checkout.linkIssue ||
              command?.kind === THREAD_COMMAND.checkout.unlinkIssue) &&
            (callerAuthority !== "local-window" || agentGrantSession)
          ) {
            return failureResponse(
              {
                category: "unauthorized",
                message:
                  "Only you, from a window or a device you paired, can link or unlink a thread's issues.",
              },
              403,
              origin,
            );
          }
          // Whether the host may continue a turn by itself after a restart is
          // the person's choice about this computer's unattended work, at a
          // window on it or on a device they paired.
          if (
            command !== undefined &&
            callerAuthority !== "local-window" &&
            (command.kind === THREAD_COMMAND.checkout.setRestartContinuation ||
              (command.kind === THREAD_COMMAND.checkout.updateSettings &&
                command.restartContinuation !== undefined))
          ) {
            return failureResponse(
              {
                category: "unauthorized",
                message: "Continue after restart is set at a window on this computer.",
              },
              403,
              origin,
            );
          }
          // A paired device may choose the worktree policy, but only a
          // window on this computer can grant access to ignored .env files.
          if (
            command?.kind === THREAD_COMMAND.checkout.updateSettings &&
            command.cloneEnvFilesProjectIds !== undefined &&
            (callerKind !== "local-window" || agentGrantSession)
          ) {
            return failureResponse(
              {
                category: "unauthorized",
                message: "Also clone .env files is set at a window on this computer.",
              },
              403,
              origin,
            );
          }
          // Which host binaries run as Code language servers or debug adapters
          // is configured only from a window on this computer, never by a
          // paired device or an agent.
          if (
            command?.kind === THREAD_COMMAND.checkout.updateSettings &&
            command.codeToolchains !== undefined &&
            (callerKind !== "local-window" || agentGrantSession)
          ) {
            return failureResponse(
              {
                category: "unauthorized",
                message:
                  "Configure language servers and debug adapters from a window on this computer.",
              },
              403,
              origin,
            );
          }
          // How new worktrees are named is the person's choice, at a window on
          // this computer or on a device they paired; no agent-gated or
          // hub-introduced caller may set it.
          if (
            command?.kind === THREAD_COMMAND.checkout.updateSettings &&
            command.worktrees !== undefined &&
            (callerAuthority !== "local-window" || agentGrantSession)
          ) {
            return failureResponse(
              {
                category: "unauthorized",
                message:
                  "Only you, from a window or a device you paired, can change worktree naming and cleanup.",
              },
              403,
              origin,
            );
          }
          if (
            (command?.kind === "check-code-worktree-location" ||
              command?.kind === "run-code-worktree-cleanup-sweep") &&
            (callerAuthority !== "local-window" || agentGrantSession)
          ) {
            return failureResponse(
              {
                category: "unauthorized",
                message:
                  "Only you, from a window or a device you paired, can inspect worktree locations or run worktree cleanup.",
              },
              403,
              origin,
            );
          }
          // A branch-name suggestion is a request to a model on the person's
          // own account, made by the person asking for one.
          if (
            command?.kind === "suggest-code-worktree-branch" &&
            (callerAuthority !== "local-window" || agentGrantSession)
          ) {
            return failureResponse(
              {
                category: "unauthorized",
                message:
                  "Only you, from a window or a device you paired, can ask for a branch name.",
              },
              403,
              origin,
            );
          }
          // Which account a thread runs on, now or when its account hits its
          // usage limit, is the person's own choice; a device that acts on
          // this host without the person's powers may not make it.
          if (
            callerAuthority !== "local-window" &&
            (command?.kind === THREAD_COMMAND.checkout.moveAccount ||
              command?.kind === THREAD_COMMAND.checkout.setUsageLimitHandoff)
          ) {
            return failureResponse(
              { category: "unauthorized", message: ACCOUNT_MOVE_PERSON_ONLY },
              403,
              origin,
            );
          }
          // Moving a thread into a worktree ends its session and changes its
          // checkout, so from a route it is the person's act; an agent
          // schedules it through its own tool, which asks only under Strict.
          if (
            callerAuthority !== "local-window" &&
            command?.kind === THREAD_COMMAND.checkout.moveToWorktree
          ) {
            return failureResponse(
              {
                category: "unauthorized",
                message:
                  "Only you, from a window or a device you paired, can move a thread into a worktree.",
              },
              403,
              origin,
            );
          }
          if (command?.kind === THREAD_COMMAND.checkout.changeBrowserProfile) {
            return failureResponse(
              {
                category: "unauthorized",
                message:
                  "Choose the default Browser profile through this thread’s Browser control.",
              },
              403,
              origin,
            );
          }
          // Any device the host's own person paired raises a thread, a
          // Project, or the default to Full access exactly as a local window
          // does (maintainer decision, 2026-11-12). An agent grant's session
          // raises only what its own guard admitted before this route: a
          // thread, when the person chose Full access for that grant. A
          // hub-introduced device may lower a thread, never raise one.
          if (
            command !== undefined &&
            callerAuthority === "remote-device" &&
            !agentGrantSession &&
            (raisesToFullAccess(command) || loosensStrict(command))
          ) {
            return failureResponse(
              {
                category: "unauthorized",
                message: raisesToFullAccess(command) ? FULL_ACCESS_LOCAL_ONLY : STRICT_LOCAL_ONLY,
              },
              403,
              origin,
            );
          }
          // The model that judges is a choice about where work is sent, so it
          // is the person's, at a window on this host or on a device they paired.
          if (
            command !== undefined &&
            callerAuthority === "remote-device" &&
            command.kind === THREAD_COMMAND.checkout.updateSettings &&
            command.shieldModel !== undefined
          ) {
            return failureResponse(
              { category: "unauthorized", message: AUTOMATIC_MODEL_LOCAL_ONLY },
              403,
              origin,
            );
          }
          // The per-run Full access flag is typed by the person on `octant
          // agent` at this host. Another agent (an agent grant, or any
          // device) never sets it, whatever level its own grant allows.
          if (
            command?.kind === THREAD_COMMAND.checkout.create &&
            command.thread.fullAccessRunFlag === true &&
            (callerKind !== "local-window" || agentGrantSession)
          ) {
            return failureResponse(
              { category: "unauthorized", message: FULL_ACCESS_RUN_FLAG_PERSON_ONLY },
              403,
              origin,
            );
          }
          if (
            command !== undefined &&
            (command.kind === THREAD_COMMAND.checkout.create ||
              command.kind === THREAD_COMMAND.checkout.createManaged) &&
            refusesTerminalSessionImport(request, command)
          ) {
            return failureResponse(
              { category: "unauthorized", message: TERMINAL_SESSION_LOCAL_ONLY },
              403,
              origin,
            );
          }
          if (command !== undefined) {
            if (
              command.kind === THREAD_COMMAND.checkout.createManaged &&
              callerAuthority === "local-window" &&
              !agentGrantSession &&
              request.headers.get("accept") === "application/x-ndjson"
            ) {
              const creation = command;
              return worktreeCreationResponse(
                request.signal,
                origin,
                (signal, onWorktreeProgress) =>
                  dependencies.service.execute(authenticatedWindowId, creation, signal, {
                    actor: callerActor,
                    onWorktreeProgress,
                    ...(setsHelperModel ? { fromPerson: true as const } : {}),
                  }),
              );
            }
            return jsonResponse(
              await dependencies.service.execute(
                authenticatedWindowId,
                command,
                (repositoryRequest || checkWait) && principalAbortSignal !== undefined
                  ? AbortSignal.any([request.signal, principalAbortSignal])
                  : request.signal,
                {
                  actor: callerActor,
                  // A grant's tick lets an outside agent archive threads. It
                  // is not a person's answer about this one, so the archive
                  // may not drop work a person approved.
                  ...(agentGrantSession ? { agentUnasked: true as const } : {}),
                  ...(owner && setsHelperModel ? { fromPerson: true as const } : {}),
                  ...(checkWait && { checkWaits: checkWaitSession() }),
                  ...(owner &&
                  (repositoryRequest ||
                    checkWait ||
                    command.kind === THREAD_COMMAND.checkout.create ||
                    command.kind === "prepare-code-project-checkout")
                    ? { ownerAdmissionCurrent: () => liveAdmissionCurrent() && admissionCurrent() }
                    : {}),
                },
              ),
              200,
              origin,
            );
          }
          let operation: CodeOperationCommand;
          try {
            operation = decodeCodeOperationCommand(value);
          } catch {
            throw new CheckoutThreadRouteRejected("Thread command is invalid.", 400);
          }
          if (dependencies.service.executeOperation === undefined) {
            return failureResponse(
              { category: "unavailable", message: "Operations are unavailable for this thread." },
              503,
              origin,
            );
          }
          if (
            operation.kind === "revoke-terminal-browser-grant" &&
            (callerAuthority !== "local-window" || agentGrantSession)
          ) {
            return failureResponse(
              {
                category: "unauthorized",
                message:
                  "Switching a terminal Browser grant off requires a window on this computer or your own device.",
              },
              403,
              origin,
            );
          }
          // A merge is the person's: the merge routes admit no other device, and
          // sending the same merge as an operation is no way around them.
          if (
            operation.kind === "merge-pull-request" &&
            (callerAuthority !== "local-window" || agentGrantSession)
          ) {
            return failureResponse(
              {
                category: "unauthorized",
                message:
                  "Only you, from a window or a device paired at Full access, can merge a pull request.",
              },
              403,
              origin,
            );
          }
          const operationActRefusal = hubIntroduced
            ? await hubActOperationRefusal(operation)
            : undefined;
          if (operationActRefusal !== undefined) {
            return failureResponse(
              { category: "unauthorized", message: operationActRefusal },
              403,
              origin,
            );
          }
          if (
            callerKind === "remote-device" &&
            (operation.kind === "answer-provider-approval" ||
              operation.kind === "answer-provider-input")
          ) {
            dependencies.answeredElsewhere?.(String(operation.threadId));
          }
          const proposeFindingLesson = dependencies.proposeFindingLesson;
          const operationResult = decodeCodeOperationResult(
            await dependencies.service.executeOperation(authenticatedWindowId, operation, {
              initiator:
                agentGrantSession && PERSONS_OWN_OPERATIONS.has(operation.kind)
                  ? "agent"
                  : operationInitiator,
              actor: callerActor,
              ...(operation.kind === "start-provider-turn" ? boundMessageSender(request) : {}),
              // Believed only from the person's own window or paired device,
              // never from an outside agent's grant or a hub-introduced device.
              ...(operation.kind === "start-provider-turn" &&
              operation.typedByPerson === true &&
              operationInitiator === "user" &&
              !agentGrantSession
                ? { typedByPerson: true as const, connectorTransferSignal: request.signal }
                : {}),
              ...(operation.kind === "update-review-finding" &&
              operation.note !== undefined &&
              callerKind === "local-window" &&
              proposeFindingLesson !== undefined
                ? {
                    onFindingResolved: (finding: CodeReviewFinding, note: string) =>
                      proposeFindingLesson(
                        authenticatedWindowId,
                        finding,
                        note,
                        () => liveAdmissionCurrent() && admissionCurrent(),
                        request.signal,
                      ),
                  }
                : {}),
              ...(operation.kind === "start-provider-turn" ||
              // An answer is kept for the session or the Project only while the
              // device still holds the level it asked with.
              operation.kind === "answer-provider-approval" ||
              requiresLiveCodeReviewAuthority(operation) ||
              // A queued Git operation must still belong to the initiating
              // request when it reaches the checkout.
              operation.kind === "switch-git-branch" ||
              operation.kind === "create-git-branch" ||
              operation.kind === "pull-git" ||
              operation.kind === THREAD_COMMAND.checkout.rewind ||
              operation.kind === "restore-git-checkpoint" ||
              [
                "prepare-git-hunks",
                "stage-git-hunks",
                "unstage-git-hunks",
                "reverse-git-hunks",
              ].includes(operation.kind)
                ? { admissionCurrent: () => liveAdmissionCurrent() && admissionCurrent() }
                : {}),
              // These go on when the connection drops or the window closes,
              // and stop only once the device that asked may no longer ask.
              ...(callerKind === "remote-device" && OUTLASTING_GIT_OPERATIONS.has(operation.kind)
                ? { admissionCurrent: () => principalContext.authorityEnded?.aborted === false }
                : {}),
            }),
          );
          if (operationResult.operationId !== operation.operationId) {
            throw new CheckoutThreadRouteRejected("Operation response is unavailable.", 503);
          }
          return jsonResponse(
            operationResult.kind === "operation-failed"
              ? { ...operationResult, failure: encodeCheckoutFailure(operationResult.failure) }
              : operationResult,
            200,
            origin,
          );
        }
        case "project-terminals": {
          requireMethodAndEmptyQuery(request, url, "POST");
          requireJsonContentType(request);
          if (dependencies.projectTerminals === undefined) {
            return failureResponse(
              { category: "unavailable", message: "Project terminals are unavailable." },
              503,
              origin,
            );
          }
          const body = await readBoundedBytes(request, jsonLimit);
          const value = parseJson(body);
          if (isRecord(value) && Object.prototype.hasOwnProperty.call(value, "windowId")) {
            throw new CheckoutThreadRouteRejected(
              "Thread requests cannot supply window identity.",
              400,
            );
          }
          let command: ProjectTerminalCommand;
          try {
            command = decodeProjectTerminalCommand(value);
          } catch {
            throw new CheckoutThreadRouteRejected("Project terminal command is invalid.", 400);
          }
          return jsonResponse(
            decodeProjectTerminalResult(
              personPairedDeviceBinding === undefined
                ? await dependencies.projectTerminals.execute(
                    authenticatedWindowId,
                    callerAuthority,
                    command,
                    callerActor,
                  )
                : await dependencies.projectTerminals.execute(
                    authenticatedWindowId,
                    callerAuthority,
                    command,
                    callerActor,
                    personPairedDeviceBinding,
                  ),
            ),
            200,
            origin,
          );
        }
        case "language-approvals": {
          requireMethodAndEmptyQuery(request, url, "POST");
          requireJsonContentType(request);
          // Approving a server that runs the repository's tooling is the
          // person's act at the machine. The remote gate never forwards this
          // route; a paired device that reached it anyway is refused here
          // before its body is read, and the service refuses it again.
          if (callerAuthority !== "local-window") {
            return failureResponse(
              {
                category: "unauthorized",
                message: "Only this host's own windows can approve a language server.",
              },
              403,
              origin,
            );
          }
          if (dependencies.language === undefined) {
            return failureResponse(
              { category: "unavailable", message: "Language services are unavailable." },
              503,
              origin,
            );
          }
          const value = parseJson(await readBoundedBytes(request, jsonLimit));
          if (isRecord(value) && Object.prototype.hasOwnProperty.call(value, "windowId")) {
            throw new CheckoutThreadRouteRejected(
              "Thread requests cannot supply window identity.",
              400,
            );
          }
          let approval: CodeLanguageApprovalRequest;
          try {
            approval = decodeCodeLanguageApprovalRequest(value);
          } catch {
            throw new CheckoutThreadRouteRejected("Code language approval is invalid.", 400);
          }
          return jsonResponse(
            decodeCodeLanguageApprovalResult(
              await dependencies.language.approve(
                {
                  scopeId: authenticatedWindowId,
                  principal: callerAuthority,
                  actor: callerActor,
                },
                approval,
              ),
            ),
            200,
            origin,
          );
        }
        case "debug-configurations":
        case "debug-approvals":
        case "debug-start":
        case "debug-attach":
        case "debug-session": {
          requireMethodAndEmptyQuery(request, url, "POST");
          requireJsonContentType(request);
          // Starting, controlling, and reading a session, and confirming what
          // it runs, are the person's own acts: at the machine, or on a device
          // they paired (maintainer decision, 2026-11-13). The remote gate
          // forwards these routes for no other device session; one that
          // reached a route anyway is refused here before its body is read,
          // and the service refuses it again.
          if (callerAuthority !== "local-window") {
            return failureResponse(
              {
                category: "unauthorized",
                message: "Only this host's own person can debug a program.",
              },
              403,
              origin,
            );
          }
          if (dependencies.debug === undefined) {
            return failureResponse(
              { category: "unavailable", message: "Debugging is unavailable." },
              503,
              origin,
            );
          }
          const value = parseJson(await readBoundedBytes(request, jsonLimit));
          if (isRecord(value) && Object.prototype.hasOwnProperty.call(value, "windowId")) {
            throw new CheckoutThreadRouteRejected(
              "Thread requests cannot supply window identity.",
              400,
            );
          }
          const caller = {
            scopeId: authenticatedWindowId,
            principal: callerAuthority,
            actor: callerActor,
          };
          const decoded = <T>(decode: (input: unknown) => T): T => {
            try {
              return decode(value);
            } catch {
              throw new CheckoutThreadRouteRejected("Code debug request is invalid.", 400);
            }
          };
          switch (route.kind) {
            case "debug-configurations": {
              const listing = decoded(decodeCodeDebugConfigurationsRequest);
              return jsonResponse(
                decodeCodeDebugConfigurationsResult(
                  await dependencies.debug.configurations(caller, listing),
                ),
                200,
                origin,
              );
            }
            case "debug-approvals": {
              const approval = decoded(decodeCodeDebugApprovalRequest);
              return jsonResponse(
                decodeCodeDebugApprovalResult(await dependencies.debug.approve(caller, approval)),
                200,
                origin,
              );
            }
            case "debug-start": {
              const start = decoded(decodeCodeDebugStartRequest);
              return jsonResponse(
                decodeCodeDebugStartResult(await dependencies.debug.start(caller, start)),
                200,
                origin,
              );
            }
            case "debug-attach": {
              const attach = decoded(decodeCodeDebugAttachRequest);
              return jsonResponse(
                decodeCodeDebugAttachResult(await dependencies.debug.attach(caller, attach)),
                200,
                origin,
              );
            }
            case "debug-session": {
              const call = decoded(decodeCodeDebugSessionCall);
              return jsonResponse(
                decodeCodeDebugSessionResult(await dependencies.debug.session(caller, call)),
                200,
                origin,
              );
            }
          }
          break;
        }
        case "provider-file-review": {
          requireMethodAndEmptyQuery(request, url, "POST");
          requireJsonContentType(request);
          const value = parseJson(await readBoundedBytes(request, jsonLimit));
          let review: CodeProviderFileReviewCall;
          try {
            review = decodeCodeProviderFileReviewCall(value);
          } catch {
            throw new CheckoutThreadRouteRejected("Thread provider file review is invalid.", 400);
          }
          const canDecide = callerKind === "local-window" && !agentGrantSession;
          if (review.kind === "decide" && !canDecide)
            throw new CheckoutThreadRouteRejected(
              "Only a local window can decide a provider edit.",
              403,
            );
          let active = true;
          const current = () => {
            if (!active || request.signal.aborted || principalAbortSignal?.aborted) return false;
            if (callerKind !== "local-window") return true;
            try {
              if (request.headers.get(WINDOW_CAPABILITY_HEADER) !== originalWindowCapability)
                return false;
              const live = resolveLocalWindowPrincipal({
                request,
                store: dependencies.windowAuthorityStore,
                now: now(),
              });
              return live.windowId === String(authenticatedWindowId);
            } catch {
              return false;
            }
          };
          try {
            if (!current())
              throw new CheckoutThreadRouteRejected(
                "Thread provider file review is unauthorized.",
                401,
              );
            const answer =
              dependencies.service.providerFileReview === undefined
                ? ({ status: "refused", reason: "unsupported" } as const)
                : await dependencies.service.providerFileReview(
                    authenticatedWindowId,
                    review,
                    current,
                    request.signal,
                  );
            if (!current())
              throw new CheckoutThreadRouteRejected(
                "Thread provider file review is unauthorized.",
                401,
              );
            const result = decodeCodeProviderFileReviewResult(answer);
            return jsonResponse(
              result.status === "ready" && !canDecide
                ? { status: "ready", file: result.file }
                : result,
              200,
              origin,
            );
          } finally {
            active = false;
          }
        }
        case "language-documents":
        case "language-read": {
          requireMethodAndEmptyQuery(request, url, "POST");
          requireJsonContentType(request);
          if (dependencies.language === undefined) {
            return failureResponse(
              { category: "unavailable", message: "Language services are unavailable." },
              503,
              origin,
            );
          }
          // A document carries the editor's text, which may be as large as an
          // editable file and grows when escaped as JSON.
          const body = await readBoundedBytes(
            request,
            route.kind === "language-documents" ? 2 * fileLimit + jsonLimit : jsonLimit,
          );
          const value = parseJson(body);
          if (isRecord(value) && Object.prototype.hasOwnProperty.call(value, "windowId")) {
            throw new CheckoutThreadRouteRejected(
              "Thread requests cannot supply window identity.",
              400,
            );
          }
          const caller = { scopeId: authenticatedWindowId, principal: callerAuthority };
          let featureActive = true;
          const assertFeatureCaller = () => {
            if (!featureActive || request.signal.aborted || principalAbortSignal?.aborted)
              throw new CheckoutThreadRouteRejected("Code language read is unauthorized.", 401);
            // A cached transport principal identifies the original window; it
            // cannot authorize a new feature after body/read awaits.
            if (callerKind === "local-window") {
              try {
                if (request.headers.get(WINDOW_CAPABILITY_HEADER) !== originalWindowCapability)
                  throw new Error("Capability changed");
                const live = resolveLocalWindowPrincipal({
                  request,
                  store: dependencies.windowAuthorityStore,
                  now: now(),
                });
                if (live.windowId !== String(authenticatedWindowId))
                  throw new Error("Window changed");
              } catch {
                throw new CheckoutThreadRouteRejected("Code language read is unauthorized.", 401);
              }
            }
          };
          const featureCaller = {
            ...caller,
            isCurrent: () => {
              try {
                assertFeatureCaller();
                return true;
              } catch {
                return false;
              }
            },
          };
          if (route.kind === "language-documents") {
            let document: CodeLanguageDocumentRequest;
            try {
              document = decodeCodeLanguageDocumentRequest(value);
            } catch {
              throw new CheckoutThreadRouteRejected(
                "Code language document request is invalid.",
                400,
              );
            }
            if (document.kind === "change" && document.expectedRevision !== undefined) {
              try {
                assertFeatureCaller();
                const answer = await dependencies.language.syncDocument(featureCaller, document);
                assertFeatureCaller();
                return jsonResponse(decodeCodeLanguageDocumentResult(answer), 200, origin);
              } finally {
                featureActive = false;
              }
            }
            return jsonResponse(
              decodeCodeLanguageDocumentResult(
                await dependencies.language.syncDocument(caller, document),
              ),
              200,
              origin,
            );
          }
          let read: CodeLanguageReadRequest;
          try {
            read = decodeCodeLanguageReadRequest(value);
          } catch {
            throw new CheckoutThreadRouteRejected("Code language read is invalid.", 400);
          }

          if (read.kind === "references" || read.kind === "capabilities") {
            try {
              assertFeatureCaller();
              const answer = await dependencies.language.read(featureCaller, read);
              assertFeatureCaller();
              return jsonResponse(decodeCodeLanguageReadResult(answer), 200, origin);
            } finally {
              featureActive = false;
            }
          }
          return jsonResponse(
            decodeCodeLanguageReadResult(await dependencies.language.read(caller, read)),
            200,
            origin,
          );
        }
        case "terminal-inspection": {
          requireMethodAndEmptyQuery(request, url, "POST");
          requireJsonContentType(request);
          if (dependencies.service.inspectTerminal === undefined) {
            return failureResponse(
              { category: "unavailable", message: "Terminal inspection is unavailable." },
              503,
              origin,
            );
          }
          const body = await readBoundedBytes(request, jsonLimit);
          const value = parseJson(body);
          if (isRecord(value) && Object.prototype.hasOwnProperty.call(value, "windowId")) {
            throw new CheckoutThreadRouteRejected(
              "Thread requests cannot supply window identity.",
              400,
            );
          }
          let input: CodeTerminalInspectionRequest;
          try {
            input = decodeCodeTerminalInspectionRequest(value);
          } catch {
            throw new CheckoutThreadRouteRejected("Code terminal inspection is invalid.", 400);
          }
          return jsonResponse(
            decodeCodeTerminalInspection(
              await dependencies.service.inspectTerminal(authenticatedWindowId, input),
            ),
            200,
            origin,
          );
        }
        case "terminal-live": {
          if (request.method !== "GET") {
            throw new CheckoutThreadRouteRejected("Thread request is invalid.", 400);
          }
          if (dependencies.service.watchTerminal === undefined) {
            return failureResponse(
              { category: "unavailable", message: "Live terminal output is unavailable." },
              503,
              origin,
            );
          }
          // Awaited here, not inside the stream, for the same reason as a file
          // watch: a refusal has to reach the caller while it can still be a
          // status, or the window reads a closed stream as a dropped one.
          const frames = await dependencies.service.watchTerminal(authenticatedWindowId, {
            ...decodeTerminalLiveQuery(url),
            signal: request.signal,
          });
          return terminalLiveResponse(frames, request.signal, origin);
        }
        case "events": {
          if (request.method !== "GET") {
            throw new CheckoutThreadRouteRejected(
              "HTTP method is not supported for this route.",
              400,
            );
          }
          const threadId = decodePathThreadId(route.threadId);
          const { afterSequence, waits } = decodeThreadEventsQuery(url);
          const frames: CheckoutThreadEventFrame[] = [];
          // Without a signal the service stops once it has caught up instead of
          // parking on the next change. A paired computer's window reads through
          // a bounded request channel that cannot hold a request open, so it
          // asks with `wait=0` and reads again on a timer.
          for await (const frame of dependencies.service.subscribe(
            authenticatedWindowId,
            threadId,
            afterSequence,
            waits ? request.signal : undefined,
          )) {
            frames.push(decodeCheckoutThreadEventFrame(frame));
            if (frames.length === MAX_CODE_REPLAY_FRAMES) break;
          }
          return ndjsonResponse(frames, origin);
        }
        case "operation-events": {
          if (request.method !== "GET" || dependencies.service.subscribeOperation === undefined) {
            throw new CheckoutThreadRouteRejected("Code operation replay is unavailable.", 503);
          }
          const threadId = decodePathThreadId(route.threadId);
          const operationId = decodePathOperationId(route.operationId);
          const answersRead = approvalAnswersRead(url, request);
          const afterCursor = decodeOperationReplayCursor(answersRead.url);
          const readBatch = (cursor: number, signal: AbortSignal | undefined) =>
            readOperationEventBatch({
              service: dependencies.service,
              windowId: authenticatedWindowId,
              threadId,
              operationId,
              afterCursor: cursor,
              signal,
              readsNewerFields: answersRead.reads,
            });
          const { service } = dependencies;
          if (
            service.holdsOperationRead === undefined ||
            !heldStreamAccepted(request.headers.get("accept"))
          ) {
            // A read of a running turn with no frame yet waits on the host for
            // the next one until the request ends, so a reply's first words
            // reach the window as they are journaled;
            // `CODE_OPERATION_READ_WAIT_MS` bounds it.
            const { lines } = await readBatch(afterCursor, request.signal);
            return ndjsonLinesResponse(lines.join(""), origin);
          }
          // The first read waits for nothing, so whatever refuses the read is
          // still answered with its status and the stream opens at once.
          const opening = await readBatch(afterCursor, undefined);
          // Every later read runs after this request has returned, when its own
          // admission is over.
          const admitted = dependencies.retainReads?.(authenticatedWindowId);
          const place = heldStreams.join(`${authenticatedWindowId}:${operationId}`);
          return ndjsonLinesResponse(
            codeOperationLiveBody({
              opening,
              read: async (cursor, signal) => {
                const next = () => readBatch(cursor, signal);
                const batch = await (admitted === undefined ? next() : admitted(next));
                // The stream outlives the check the request was admitted by,
                // and the authority can end while a read waits.
                if (!liveAdmissionCurrent()) {
                  throw new CheckoutThreadRouteRejected("Thread request is unauthorized.", 401);
                }
                return batch;
              },
              holdsRead: () => service.holdsOperationRead?.(operationId) === true,
              signal: AbortSignal.any([
                request.signal,
                place.replaced,
                ...(principalAbortSignal === undefined ? [] : [principalAbortSignal]),
              ]),
              onEnd: place.leave,
            }),
            origin,
          );
        }
        case "conversation": {
          if (request.method !== "GET" || dependencies.service.conversation === undefined) {
            throw new CheckoutThreadRouteRejected("Conversation is unavailable.", 503);
          }
          const threadId = decodePathThreadId(route.threadId);
          const answersRead = approvalAnswersRead(url, request);
          const { afterCursor, limit } = decodeConversationPageQuery(answersRead.url);
          const page = decodeCodeConversationPage(
            await dependencies.service.conversation(
              authenticatedWindowId,
              threadId,
              afterCursor,
              limit,
            ),
          );
          return jsonResponse(
            answersRead.reads ? page : withoutApprovalAnswers(page),
            200,
            origin,
            { "cache-control": "no-store" },
          );
        }
        case "conversation-window": {
          if (request.method !== "GET" || dependencies.service.conversationWindow === undefined) {
            throw new CheckoutThreadRouteRejected("Conversation is unavailable.", 503);
          }
          const threadId = decodePathThreadId(route.threadId);
          const answersRead = approvalAnswersRead(url, request);
          const windowRequest = decodeConversationWindowQuery(answersRead.url);
          const read = await dependencies.service.conversationWindow(
            authenticatedWindowId,
            threadId,
            windowRequest,
          );
          if (read.status === "anchor-not-found") {
            // The client drops its earlier pages and reads the newest again.
            return failureResponse(
              { category: "stale", message: "That turn is no longer in this thread." },
              409,
              origin,
            );
          }
          const page = decodeCodeConversationWindow(read.window);
          return jsonResponse(
            answersRead.reads ? page : withoutApprovalAnswers(page),
            200,
            origin,
            { "cache-control": "no-store" },
          );
        }
        case "operation-steps": {
          if (request.method !== "GET" || dependencies.service.turnSteps === undefined) {
            throw new CheckoutThreadRouteRejected("Turn steps are unavailable.", 503);
          }
          const threadId = decodePathThreadId(route.threadId);
          const operationId = decodePathOperationId(route.operationId);
          const read = await dependencies.service.turnSteps(
            authenticatedWindowId,
            threadId,
            operationId,
            decodeTurnStepsQuery(url),
          );
          if (read.status === "not-found") {
            return failureResponse(
              { category: "stale", message: "That turn is no longer in this thread." },
              409,
              origin,
            );
          }
          return jsonResponse(decodeCheckoutConversationTurnSteps(read.steps), 200, origin, {
            "cache-control": "no-store",
          });
        }
        case "follow-up": {
          const threadId = decodePathThreadId(route.threadId);
          if (request.method === "GET") {
            requireMethodAndEmptyQuery(request, url, "GET");
            if (dependencies.service.readFollowUp === undefined) {
              return failureResponse(
                { category: "unavailable", message: "Follow-up is unavailable." },
                503,
                origin,
              );
            }
            return jsonResponse(
              decodeCheckoutThreadFollowUpView(
                await dependencies.service.readFollowUp(authenticatedWindowId, threadId),
              ),
              200,
              origin,
            );
          }
          requireMethodAndEmptyQuery(request, url, "POST");
          requireJsonContentType(request);
          if (dependencies.service.executeFollowUp === undefined) {
            return failureResponse(
              { category: "unavailable", message: "Follow-up is unavailable." },
              503,
              origin,
            );
          }
          const body = await readBoundedBytes(request, jsonLimit);
          const value = parseJson(body);
          if (isRecord(value) && Object.prototype.hasOwnProperty.call(value, "windowId")) {
            throw new CheckoutThreadRouteRejected(
              "Thread requests cannot supply window identity.",
              400,
            );
          }
          let command: CodeFollowUpCommand;
          try {
            command = decodeCodeFollowUpCommand(value);
          } catch {
            throw new CheckoutThreadRouteRejected("Thread follow-up command is invalid.", 400);
          }
          if (String(command.threadId) !== String(threadId)) {
            throw new CheckoutThreadRouteRejected("Thread follow-up thread mismatch.", 400);
          }
          return jsonResponse(
            decodeCheckoutThreadFollowUpUpdated(
              await dependencies.service.executeFollowUp(authenticatedWindowId, command),
            ),
            200,
            origin,
          );
        }
        case "branch-conflicts":
        case "branch-preview": {
          requireMethodAndEmptyQuery(request, url, "POST");
          requireJsonContentType(request);
          const current = () => liveAdmissionCurrent() && admissionCurrent();
          if (callerAuthority !== "local-window" || agentGrantSession || !current()) {
            throw new CheckoutThreadRouteRejected(
              "Preview branches in a local window or on your paired device with Full access.",
              403,
            );
          }
          const body = await readBoundedBytes(request, jsonLimit);
          const signal = AbortSignal.any([
            request.signal,
            AbortSignal.timeout(route.kind === "branch-conflicts" ? 15_000 : 60_000),
            ...(principalAbortSignal ? [principalAbortSignal] : []),
          ]);
          async function checkBranches<Query, Answer>(
            check: BoardBranchRead<Query, Answer> | undefined,
            decodeQuery: (body: unknown) => Query,
            decodeAnswer: (result: unknown) => Answer,
          ) {
            if (!check) {
              return failureResponse(
                { category: "unavailable", message: "Branch preview is unavailable." },
                503,
                origin,
              );
            }
            let query: Query;
            try {
              query = decodeQuery(parseJson(body));
            } catch {
              throw new CheckoutThreadRouteRejected("Branch selection is invalid.", 400);
            }
            if (!current())
              throw new CheckoutThreadRouteRejected("Branch preview access changed.", 403);
            const result = await check(authenticatedWindowId, query, signal, current);
            if (!current() || signal.aborted)
              throw new CheckoutThreadRouteRejected("Branch preview access changed.", 403);
            return jsonResponse(decodeAnswer(result), 200, origin);
          }
          return await (route.kind === "branch-conflicts"
            ? checkBranches(
                dependencies.service.branchConflicts,
                decodeCodeBranchConflictQuery,
                decodeCodeBranchConflicts,
              )
            : checkBranches(
                dependencies.service.previewBranches,
                decodeCodeBranchPreviewQuery,
                decodeCodeBranchPreview,
              ));
        }
        case "board": {
          requireMethodAndEmptyQuery(request, url, "POST");
          requireJsonContentType(request);
          if (dependencies.service.queryBoard === undefined) {
            return failureResponse(
              { category: "unavailable", message: "The Board is unavailable." },
              503,
              origin,
            );
          }
          const body = await readBoundedBytes(request, jsonLimit);
          const value = parseJson(body);
          if (isRecord(value) && Object.prototype.hasOwnProperty.call(value, "windowId")) {
            throw new CheckoutThreadRouteRejected(
              "Thread requests cannot supply window identity.",
              400,
            );
          }
          let query: CodeBoardQuery;
          try {
            query = decodeCodeBoardQuery(value);
          } catch {
            throw new CheckoutThreadRouteRejected("Board query is invalid.", 400);
          }
          return jsonResponse(
            decodeCodeBoardView(
              await dependencies.service.queryBoard(authenticatedWindowId, query),
            ),
            200,
            origin,
          );
        }
        case "planner": {
          requireMethodAndEmptyQuery(request, url, "GET");
          if (dependencies.service.readPlanner === undefined) {
            return failureResponse(
              {
                category: "unavailable",
                message: "Board surveys and coordinator proposals are unavailable.",
              },
              503,
              origin,
            );
          }
          return jsonResponse(
            decodeCodePlannerView(
              await dependencies.service.readPlanner(authenticatedWindowId, route.projectId),
            ),
            200,
            origin,
          );
        }
        case "planner-commands": {
          requireMethodAndEmptyQuery(request, url, "POST");
          requireJsonContentType(request);
          // Designating a board survey coordinator is the person's act, from a
          // local window or a device the host's own person paired.
          if (operationInitiator !== "user" || agentGrantSession) {
            return failureResponse(
              {
                category: "unauthorized",
                message:
                  "Only you, from a window or a device you paired, can choose which thread surveys the board.",
              },
              origin,
            );
          }
          if (dependencies.service.executePlanner === undefined) {
            return failureResponse(
              {
                category: "unavailable",
                message: "Board surveys and coordinator proposals are unavailable.",
              },
              503,
              origin,
            );
          }
          const body = await readBoundedBytes(request, jsonLimit);
          const value = parseJson(body);
          refuseRendererAuthoredIdentity(value);
          let command: CodePlannerCommand;
          try {
            command = decodeCodePlannerCommand(value);
          } catch {
            throw new CheckoutThreadRouteRejected("The board survey command is invalid.", 400);
          }
          return jsonResponse(
            decodeCodePlannerCommandOutcome(
              await dependencies.service.executePlanner(
                authenticatedWindowId,
                command,
                callerActor,
              ),
            ),
            200,
            origin,
          );
        }
        case "planner-proposal-commands": {
          requireMethodAndEmptyQuery(request, url, "POST");
          requireJsonContentType(request);
          // Confirming a proposal creates a thread; declining discards one.
          // Both require the host's own person (local window or paired device).
          if (operationInitiator !== "user" || agentGrantSession) {
            return failureResponse(
              {
                category: "unauthorized",
                message:
                  "Only you, from a window or a device you paired, can resolve this coordinator proposal.",
              },
              origin,
            );
          }
          if (dependencies.service.executePlannerProposal === undefined) {
            return failureResponse(
              {
                category: "unavailable",
                message: "Board surveys and coordinator proposals are unavailable.",
              },
              503,
              origin,
            );
          }
          const body = await readBoundedBytes(request, jsonLimit);
          const value = parseJson(body);
          refuseRendererAuthoredIdentity(value);
          let command: CodePlannerProposalCommand;
          try {
            command = decodeCodePlannerProposalCommand(value);
          } catch {
            throw new CheckoutThreadRouteRejected(
              "The coordinator proposal command is invalid.",
              400,
            );
          }
          return jsonResponse(
            decodeCodePlannerProposalOutcome(
              await dependencies.service.executePlannerProposal(
                authenticatedWindowId,
                command,
                request.signal,
                callerActor,
              ),
            ),
            200,
            origin,
          );
        }
        case "coordinator-graph": {
          if (request.method !== "GET") {
            throw new CheckoutThreadRouteRejected("Thread request is invalid.", 400);
          }
          const rawThreadId = url.searchParams.get("coordinatorThreadId") ?? "";
          let coordinatorThreadId: ThreadId;
          try {
            coordinatorThreadId = decodeThreadId(rawThreadId);
          } catch {
            throw new CheckoutThreadRouteRejected("Coordinator thread ID is invalid.", 400);
          }
          if (dependencies.service.readCoordinatorGraph === undefined) {
            return failureResponse(
              {
                category: "unavailable",
                message: "Coordinator dependency graph is unavailable.",
              },
              503,
              origin,
            );
          }
          const snapshot = await dependencies.service.readCoordinatorGraph(
            authenticatedWindowId,
            coordinatorThreadId,
          );
          if (snapshot === undefined) {
            return failureResponse(
              {
                category: "unauthorized",
                message: "The coordinator graph is not authorized for this thread.",
              },
              403,
              origin,
            );
          }
          return jsonResponse(decodeCoordinatorWorkspaceGraphSnapshot(snapshot), 200, origin, {
            "cache-control": "no-store",
          });
        }
        case "coordinator-fallback-commands": {
          requireMethodAndEmptyQuery(request, url, "POST");
          requireJsonContentType(request);
          if (operationInitiator !== "user" || agentGrantSession) {
            return failureResponse(
              {
                category: "unauthorized",
                message:
                  "Only you, from a window or a device you paired, can resolve a fallback review.",
              },
              origin,
            );
          }
          if (dependencies.service.executeCoordinatorFallback === undefined) {
            return failureResponse(
              {
                category: "unavailable",
                message: "Coordinator fallback reviews are unavailable.",
              },
              503,
              origin,
            );
          }
          const body = await readBoundedBytes(request, jsonLimit);
          const value = parseJson(body);
          refuseRendererAuthoredIdentity(value);
          let command: CoordinatorFallbackCommand;
          try {
            command = decodeCoordinatorFallbackCommand(value);
          } catch {
            throw new CheckoutThreadRouteRejected(
              "The coordinator fallback command is invalid.",
              400,
            );
          }
          return jsonResponse(
            decodeCoordinatorFallbackOutcome(
              await dependencies.service.executeCoordinatorFallback(
                authenticatedWindowId,
                command,
                callerActor,
              ),
            ),
            200,
            origin,
          );
        }
        case "forge-accounts": {
          requireMethodAndEmptyQuery(request, url, "GET");
          if (!directlyPaired || !personPairedDeviceBinding || !admissionCurrent()) {
            return failureResponse(
              { category: "unauthorized", message: "Forge accounts require a Full pairing." },
              403,
              origin,
            );
          }
          if (!dependencies.forgeAccounts)
            throw new CheckoutThreadRouteRejected("Forge accounts are unavailable.", 503);
          const accounts = await readForgeAccounts(dependencies.forgeAccounts, request.signal);
          if (!admissionCurrent()) throw new CheckoutThreadRouteRejected("The pairing ended.", 401);
          return jsonResponse(accounts, 200, origin, { "cache-control": "no-store" });
        }
        case "project-pull-requests": {
          requireMethodAndEmptyQuery(request, url, "POST");
          requireJsonContentType(request);
          if (dependencies.service.queryProjectPullRequests === undefined) {
            return failureResponse(
              { category: "unavailable", message: "The Project’s pull requests are unavailable." },
              503,
              origin,
            );
          }
          const body = await readBoundedBytes(request, jsonLimit);
          const value = parseJson(body);
          refuseRendererAuthoredIdentity(value);
          let query: CodeProjectPullRequestQuery;
          try {
            query = decodeCodeProjectPullRequestQuery(value);
          } catch {
            throw new CheckoutThreadRouteRejected("Project pull-request query is invalid.", 400);
          }
          return jsonResponse(
            decodeCodeProjectPullRequestView(
              await dependencies.service.queryProjectPullRequests(authenticatedWindowId, query),
            ),
            200,
            origin,
          );
        }
        case "project-pull-requests-refresh": {
          requireMethodAndEmptyQuery(request, url, "POST");
          requireJsonContentType(request);
          if (dependencies.service.refreshProjectPullRequests === undefined) {
            return failureResponse(
              { category: "unavailable", message: "The Project’s pull requests are unavailable." },
              503,
              origin,
            );
          }
          const body = await readBoundedBytes(request, jsonLimit);
          const value = parseJson(body);
          refuseRendererAuthoredIdentity(value);
          let command: CodeProjectPullRequestRefreshCommand;
          try {
            command = decodeCodeProjectPullRequestRefreshCommand(value);
          } catch {
            throw new CheckoutThreadRouteRejected("Project pull-request refresh is invalid.", 400);
          }
          return jsonResponse(
            decodeCodeProjectPullRequestView(
              await dependencies.service.refreshProjectPullRequests(
                authenticatedWindowId,
                command,
                request.signal,
              ),
            ),
            200,
            origin,
          );
        }
        case "project-pull-requests-detail": {
          requireMethodAndEmptyQuery(request, url, "POST");
          requireJsonContentType(request);
          if (dependencies.service.queryProjectPullRequestDetail === undefined) {
            return failureResponse(
              {
                category: "unavailable",
                message: "The Project’s pull request details are unavailable.",
              },
              503,
              origin,
            );
          }
          const body = await readBoundedBytes(request, jsonLimit);
          const value = parseJson(body);
          refuseRendererAuthoredIdentity(value);
          let query: CodeProjectPullRequestDetailQuery;
          try {
            query = decodeCodeProjectPullRequestDetailQuery(value);
          } catch {
            throw new CheckoutThreadRouteRejected(
              "Project pull-request detail query is invalid.",
              400,
            );
          }
          return jsonResponse(
            decodeCodeProjectPullRequestDetailView(
              await dependencies.service.queryProjectPullRequestDetail(
                authenticatedWindowId,
                query,
              ),
            ),
            200,
            origin,
          );
        }
        case "project-pull-requests-detail-refresh": {
          requireMethodAndEmptyQuery(request, url, "POST");
          requireJsonContentType(request);
          if (dependencies.service.refreshProjectPullRequestDetail === undefined) {
            return failureResponse(
              {
                category: "unavailable",
                message: "The Project’s pull request details could not be refreshed.",
              },
              503,
              origin,
            );
          }
          const body = await readBoundedBytes(request, jsonLimit);
          const value = parseJson(body);
          refuseRendererAuthoredIdentity(value);
          let command: CodeProjectPullRequestDetailRefreshCommand;
          try {
            command = decodeCodeProjectPullRequestDetailRefreshCommand(value);
          } catch {
            throw new CheckoutThreadRouteRejected(
              "Project pull-request detail refresh is invalid.",
              400,
            );
          }
          return jsonResponse(
            decodeCodeProjectPullRequestDetailView(
              await dependencies.service.refreshProjectPullRequestDetail(
                authenticatedWindowId,
                command,
                request.signal,
              ),
            ),
            200,
            origin,
          );
        }
        case "project-pull-requests-merge": {
          requireMethodAndEmptyQuery(request, url, "POST");
          requireJsonContentType(request);
          if (dependencies.service.mergeProjectPullRequest === undefined) {
            return failureResponse(
              { category: "unavailable", message: "Pull-request merge is unavailable." },
              503,
              origin,
            );
          }
          const body = await readBoundedBytes(request, jsonLimit);
          const value = parseJson(body);
          refuseRendererAuthoredIdentity(value);
          let command: CodeProjectPullRequestMergeCommand;
          try {
            command = decodeCodeProjectPullRequestMergeCommand(value);
          } catch {
            throw new CheckoutThreadRouteRejected("Project pull-request merge is invalid.", 400);
          }
          const unlockRefused = ownerUnlockRefusal(body);
          if (unlockRefused !== undefined) {
            return jsonResponse(
              decodeCodeProjectPullRequestMergeOutcome(unlockRefused),
              200,
              origin,
            );
          }
          // A paired phone or web client may merge, but only with the person's
          // explicit confirmation of the head they reviewed: the service
          // refuses an unconfirmed remote merge and one whose required checks
          // have not passed.
          return jsonResponse(
            decodeCodeProjectPullRequestMergeOutcome(
              await dependencies.service.mergeProjectPullRequest(
                authenticatedWindowId,
                command,
                request.signal,
                callerAuthority,
                callerActor,
              ),
            ),
            200,
            origin,
          );
        }
        case "project-pull-requests-merge-stack": {
          requireMethodAndEmptyQuery(request, url, "POST");
          requireJsonContentType(request);
          if (dependencies.service.mergeProjectPullRequestStack === undefined) {
            return failureResponse(
              { category: "unavailable", message: "Stack merge is unavailable." },
              503,
              origin,
            );
          }
          const body = await readBoundedBytes(request, jsonLimit);
          const value = parseJson(body);
          refuseRendererAuthoredIdentity(value);
          let command: CodeProjectPullRequestStackMergeCommand;
          try {
            command = decodeCodeProjectPullRequestStackMergeCommand(value);
          } catch {
            throw new CheckoutThreadRouteRejected(
              "Project pull-request stack merge is invalid.",
              400,
            );
          }
          const unlockRefused = ownerUnlockRefusal(body);
          if (unlockRefused !== undefined) {
            return jsonResponse(
              decodeCodeProjectPullRequestStackMergeOutcome(unlockRefused),
              200,
              origin,
            );
          }
          return jsonResponse(
            decodeCodeProjectPullRequestStackMergeOutcome(
              await dependencies.service.mergeProjectPullRequestStack(
                authenticatedWindowId,
                command,
                request.signal,
                callerAuthority,
                callerActor,
              ),
            ),
            200,
            origin,
          );
        }
        case "project-pull-requests-rebase-stack": {
          requireMethodAndEmptyQuery(request, url, "POST");
          requireJsonContentType(request);
          // Force-pushing every layer is the person's own act: the local
          // window, or a Full-access device paired by the host's own person
          // (mapped to "local-window" above, the device kept as
          // `callerActor`). Restricted, hub-introduced and agent-grant
          // devices are refused, and no agent tool sends this route.
          if (agentGrantSession || callerAuthority !== "local-window") {
            return failureResponse(
              {
                category: "unauthorized",
                message: "Rebasing a stack requires the local user.",
              },
              403,
              origin,
            );
          }
          if (dependencies.service.rebaseProjectPullRequestStack === undefined) {
            return failureResponse(
              { category: "unavailable", message: "Stack rebase is unavailable." },
              503,
              origin,
            );
          }
          const value = parseJson(await readBoundedBytes(request, jsonLimit));
          refuseRendererAuthoredIdentity(value);
          let command: CodeProjectPullRequestStackRebaseCommand;
          try {
            command = decodeCodeProjectPullRequestStackRebaseCommand(value);
          } catch {
            throw new CheckoutThreadRouteRejected(
              "Project pull-request stack rebase is invalid.",
              400,
            );
          }
          return jsonResponse(
            decodeCodeProjectPullRequestStackRebaseOutcome(
              await dependencies.service.rebaseProjectPullRequestStack(
                authenticatedWindowId,
                command,
                request.signal,
                callerAuthority,
                callerActor,
              ),
            ),
            200,
            origin,
          );
        }
        case "project-pull-requests-action-context": {
          requireMethodAndEmptyQuery(request, url, "POST");
          requireJsonContentType(request);
          // Requires host-person standing: a local window or a Full-access
          // device paired by the host's own person (mapped to "local-window"
          // above while preserving the device as `callerActor`). Restricted,
          // hub-introduced, and agent-grant devices are refused.
          if (agentGrantSession || callerAuthority !== "local-window") {
            return failureResponse(
              {
                category: "unauthorized",
                message: "Pull-request actions require the local user.",
              },
              403,
              origin,
            );
          }
          if (dependencies.service.readProjectPullRequestActionContext === undefined) {
            return failureResponse(
              { category: "unavailable", message: "Pull-request actions are unavailable." },
              503,
              origin,
            );
          }
          const value = parseJson(await readBoundedBytes(request, jsonLimit));
          refuseRendererAuthoredIdentity(value);
          let query: CodeProjectPullRequestActionContextQuery;
          try {
            query = decodeCodeProjectPullRequestActionContextQuery(value);
          } catch {
            throw new CheckoutThreadRouteRejected(
              "Project pull-request context query is invalid.",
              400,
            );
          }
          return jsonResponse(
            decodeCodeProjectPullRequestActionContext(
              await dependencies.service.readProjectPullRequestActionContext(
                authenticatedWindowId,
                query,
                request.signal,
                callerAuthority,
              ),
            ),
            200,
            origin,
          );
        }
        case "project-pull-requests-actions": {
          requireMethodAndEmptyQuery(request, url, "POST");
          requireJsonContentType(request);
          // Comments, reviews, close, and labels post under the person's name
          // and change their repository: require host-person standing (a local
          // window or a Full-access device paired by the host's own person,
          // journaled as that device) and refuse restricted, hub-introduced,
          // and agent-grant devices before anything decodes.
          if (agentGrantSession || callerAuthority !== "local-window") {
            return failureResponse(
              {
                category: "unauthorized",
                message: "Pull-request actions require the local user.",
              },
              403,
              origin,
            );
          }
          if (dependencies.service.actOnProjectPullRequest === undefined) {
            return failureResponse(
              { category: "unavailable", message: "Pull-request actions are unavailable." },
              503,
              origin,
            );
          }
          const value = parseJson(await readBoundedBytes(request, jsonLimit));
          refuseRendererAuthoredIdentity(value);
          let command: CodeProjectPullRequestActionCommand;
          try {
            command = decodeCodeProjectPullRequestActionCommand(value);
          } catch {
            throw new CheckoutThreadRouteRejected("Project pull-request action is invalid.", 400);
          }
          return jsonResponse(
            decodeCodeProjectPullRequestActionOutcome(
              await dependencies.service.actOnProjectPullRequest(
                authenticatedWindowId,
                command,
                request.signal,
                callerAuthority,
                callerActor,
              ),
            ),
            200,
            origin,
          );
        }
        case "project-pull-request-thread": {
          requireMethodAndEmptyQuery(request, url, "POST");
          requireJsonContentType(request);
          // Prepares a dedicated PR-branch worktree, creates a checkout thread, and
          // links the PR: requires host-person standing (local window or
          // Full-access host-person-paired device) and refuses restricted,
          // hub-introduced, and agent-grant devices before anything decodes.
          if (agentGrantSession || callerAuthority !== "local-window") {
            return failureResponse(
              {
                category: "unauthorized",
                message: "Working on a pull request requires the local user.",
              },
              403,
              origin,
            );
          }
          if (dependencies.service.startProjectPullRequestImplementationThread === undefined) {
            return failureResponse(
              { category: "unavailable", message: "Working on a pull request is unavailable." },
              503,
              origin,
            );
          }
          const value = parseJson(await readBoundedBytes(request, jsonLimit));
          refuseRendererAuthoredIdentity(value);
          let command: CheckoutProjectPullRequestImplementationThreadCommand;
          try {
            command = decodeCheckoutProjectPullRequestImplementationThreadCommand(value);
          } catch {
            throw new CheckoutThreadRouteRejected(
              "Project pull request thread command is invalid.",
              400,
            );
          }
          return jsonResponse(
            decodeCheckoutProjectPullRequestImplementationThreadOutcome(
              await dependencies.service.startProjectPullRequestImplementationThread(
                authenticatedWindowId,
                command,
                request.signal,
                callerAuthority,
                callerActor,
              ),
            ),
            200,
            origin,
          );
        }
        case "project-pull-requests-switches": {
          requireMethodAndEmptyQuery(request, url, "POST");
          requireJsonContentType(request);
          if (dependencies.service.queryProjectPullRequestSwitches === undefined) {
            return failureResponse(
              { category: "unavailable", message: "Pull-request switches are unavailable." },
              503,
              origin,
            );
          }
          const value = parseJson(await readBoundedBytes(request, jsonLimit));
          refuseRendererAuthoredIdentity(value);
          let target: CodeProjectPullRequestSwitchTarget | GitlabSwitchTarget;
          try {
            // A GitLab merge request names its forge and whole path; without
            // a forge the query is held to GitHub's owner and name as before.
            target =
              isRecord(value) && value.forge !== undefined
                ? decodeGitlabSwitchTarget(value)
                : decodeCodeProjectPullRequestSwitchTarget(value);
          } catch {
            throw new CheckoutThreadRouteRejected(
              "Project pull-request switch query is invalid.",
              400,
            );
          }
          return jsonResponse(
            decodeCodeProjectPullRequestSwitchesView(
              await dependencies.service.queryProjectPullRequestSwitches(
                authenticatedWindowId,
                target,
                ...(pullRequestSession ? ([pullRequestSession] as const) : []),
              ),
            ),
            200,
            origin,
          );
        }
        case "project-pull-requests-merge-when-ready":
        case "project-pull-requests-auto-fix": {
          requireMethodAndEmptyQuery(request, url, "POST");
          requireJsonContentType(request);
          // Auto-fix can wake a thread. Only the person at a local window or
          // on their Full pairing may enable it. Merge when ready goes through
          // the merge checks for its caller and forge.
          if (
            operationInitiator !== "user" &&
            route.kind !== "project-pull-requests-merge-when-ready"
          ) {
            return failureResponse(
              {
                category: "unauthorized",
                message: "Pull-request switches require the local user.",
              },
              403,
              origin,
            );
          }
          const body = await readBoundedBytes(request, jsonLimit);
          const value = parseJson(body);
          refuseRendererAuthoredIdentity(value);
          if (route.kind === "project-pull-requests-merge-when-ready") {
            if (dependencies.service.setProjectPullRequestMergeWhenReady === undefined) {
              return failureResponse(
                { category: "unavailable", message: "Merge when ready is unavailable." },
                503,
                origin,
              );
            }
            let command: CodeProjectPullRequestMergeWhenReadyCommand;
            try {
              command = decodeCodeProjectPullRequestMergeWhenReadyCommand(value);
            } catch {
              throw new CheckoutThreadRouteRejected("Merge when ready command is invalid.", 400);
            }
            // Turning Merge when ready on hands the merge to the forge, so it
            // asks what a merge asks; turning it off merges nothing.
            const unlockRefused = command.kind === "enable" ? ownerUnlockRefusal(body) : undefined;
            if (unlockRefused !== undefined) {
              return jsonResponse(
                decodeCodeProjectPullRequestSwitchOutcome(unlockRefused),
                200,
                origin,
              );
            }
            return jsonResponse(
              decodeCodeProjectPullRequestSwitchOutcome(
                await dependencies.service.setProjectPullRequestMergeWhenReady(
                  authenticatedWindowId,
                  command,
                  request.signal,
                  callerAuthority,
                  callerActor,
                ),
              ),
              200,
              origin,
            );
          }
          if (dependencies.service.setProjectPullRequestAutoFix === undefined) {
            return failureResponse(
              { category: "unavailable", message: "Auto-fix is unavailable." },
              503,
              origin,
            );
          }
          let command: CodeProjectPullRequestAutoFixCommand;
          try {
            command = decodeCodeProjectPullRequestAutoFixCommand(value);
          } catch {
            throw new CheckoutThreadRouteRejected("Auto-fix command is invalid.", 400);
          }
          return jsonResponse(
            decodeCodeProjectPullRequestSwitchOutcome(
              await dependencies.service.setProjectPullRequestAutoFix(
                authenticatedWindowId,
                command,
                operationInitiator,
                callerActor,
                ...(pullRequestSession ? ([pullRequestSession] as const) : []),
              ),
            ),
            200,
            origin,
          );
        }
        case "home-activity": {
          requireMethodAndEmptyQuery(request, url, "POST");
          requireJsonContentType(request);
          // The history is the person's own: no renderer-authored identity
          // and nothing reachable through an agent grant or a remote scope
          // that is not the paired host person.
          if (agentGrantSession || callerAuthority !== "local-window") {
            return failureResponse(
              {
                category: "unauthorized",
                message: "Only the owner can see this activity on Home.",
              },
              403,
              origin,
            );
          }
          if (dependencies.homeActivity === undefined) {
            return failureResponse(
              { category: "unavailable", message: "Home activity is unavailable." },
              503,
              origin,
            );
          }
          const value = parseJson(await readBoundedBytes(request, jsonLimit));
          refuseRendererAuthoredIdentity(value);
          let activityQuery: ActivityQuery;
          try {
            activityQuery = decodeActivityQuery(value);
          } catch {
            throw new CheckoutThreadRouteRejected(
              "The Code Home activity request is invalid.",
              400,
            );
          }
          const view = await dependencies.homeActivity.read(
            authenticatedWindowId,
            activityQuery,
            admissionCurrent,
            AbortSignal.any(
              principalAbortSignal === undefined
                ? [request.signal]
                : [request.signal, principalAbortSignal],
            ),
          );
          if (!admissionCurrent()) {
            throw new CheckoutThreadRouteRejected(
              "Access to Home activity ended during the read.",
              409,
            );
          }
          return jsonResponse(encodeActivityView(view), 200, origin);
        }
        case "branches-to-push": {
          requireMethodAndEmptyQuery(request, url, "GET");
          // Bounded local Git inspection belongs strictly to a local window on
          // this computer; remote, paired, and agent-grant callers are refused.
          if (agentGrantSession || callerKind !== "local-window") {
            return failureResponse(
              {
                category: "unauthorized",
                message: "Branches with work to push is only available on this computer.",
              },
              403,
              origin,
            );
          }
          if (dependencies.branchesToPush === undefined) {
            return failureResponse(
              { category: "unavailable", message: "Branches with work to push is unavailable." },
              503,
              origin,
            );
          }
          if (!admissionCurrent()) {
            throw new CheckoutThreadRouteRejected(
              "Branches-to-push admission ended before the read.",
              409,
            );
          }
          const outcome = await dependencies.branchesToPush.read(
            authenticatedWindowId,
            AbortSignal.any(
              principalAbortSignal === undefined
                ? [request.signal]
                : [request.signal, principalAbortSignal],
            ),
          );
          if (!admissionCurrent()) {
            throw new CheckoutThreadRouteRejected(
              "Branches-to-push admission ended during the read.",
              409,
            );
          }
          if (outcome.status === "failed") {
            return failureResponse(
              { category: "failed", message: outcome.message },
              outcome.reason === "timeout" ? 504 : 500,
              origin,
            );
          }
          return jsonResponse(decodeCodeBranchesToPushView(outcome.view), 200, origin);
        }
        case "composer-activity": {
          requireMethodAndEmptyQuery(request, url, "POST");
          requireJsonContentType(request);
          if (dependencies.service.noteComposerActivity === undefined) {
            return new Response(null, { status: 204, headers: corsHeaders(origin) });
          }
          const value = parseJson(await readBoundedBytes(request, jsonLimit));
          refuseRendererAuthoredIdentity(value);
          let activity: CheckoutThreadComposerActivity;
          try {
            activity = decodeCheckoutThreadComposerActivity(value);
          } catch {
            throw new CheckoutThreadRouteRejected("Composer activity is invalid.", 400);
          }
          await dependencies.service.noteComposerActivity(authenticatedWindowId, activity);
          return new Response(null, { status: 204, headers: corsHeaders(origin) });
        }
        case "operation-content": {
          requireMethodAndEmptyQuery(request, url, "GET");
          if (dependencies.service.readOperationContent === undefined) {
            throw new CheckoutThreadRouteRejected("Operation evidence is unavailable.", 503);
          }
          const threadId = decodePathThreadId(route.threadId);
          const operationId = decodePathOperationId(route.operationId);
          const contentId = decodePathContentId(route.contentId);
          return contentResponse(
            await dependencies.service.readOperationContent(
              authenticatedWindowId,
              threadId,
              operationId,
              contentId,
              liveAdmissionCurrent,
            ),
            origin,
          );
        }
        case "content": {
          requireMethodAndEmptyQuery(request, url, "GET");
          const contentId = decodePathContentId(route.contentId);
          const content = await dependencies.service.readContent(authenticatedWindowId, contentId);
          return contentResponse(content, origin);
        }
        case "file-save": {
          requireMethodAndEmptyQuery(request, url, "PUT");
          requireTextContentType(request);
          const metadata = decodeFileSaveHeaders(request.headers);
          const body = await readBoundedBytes(request, fileLimit);
          let text: string;
          try {
            text = fatalUtf8.decode(body);
          } catch {
            throw new CheckoutThreadRouteRejected("File content must be valid UTF-8.", 400);
          }
          const result = await dependencies.service.saveFile(
            authenticatedWindowId,
            { ...metadata, text },
            callerActor,
          );
          return jsonResponse(decodeCodeFileSaveResultEnvelope(result), 200, origin);
        }
        case "file-open": {
          if (request.method !== "GET") {
            throw new CheckoutThreadRouteRejected("Thread request is invalid.", 400);
          }
          const openInput = decodeFileOpenQuery(url);
          return jsonResponse(
            decodeCodeFileOpenResultEnvelope(
              await dependencies.service.openFile(authenticatedWindowId, {
                ...openInput,
                signal: request.signal,
              }),
            ),
            200,
            origin,
          );
        }
        case "file-cited": {
          if (request.method !== "GET") {
            throw new CheckoutThreadRouteRejected("Thread request is invalid.", 400);
          }
          if (dependencies.service.openCitedFile === undefined) {
            return failureResponse(
              { category: "unavailable", message: "Opening a cited file is unavailable." },
              503,
              origin,
            );
          }
          const citedInput = decodeCitedFileQuery(url);
          return jsonResponse(
            decodeCodeCitedFileResultEnvelope(
              await dependencies.service.openCitedFile(authenticatedWindowId, {
                ...citedInput,
                actsAsHostPerson: callerAuthority === "local-window",
                signal: request.signal,
              }),
            ),
            200,
            origin,
          );
        }
        case "line-attribution": {
          if (request.method !== "GET" || url.searchParams.size !== 1)
            throw new CheckoutThreadRouteRejected("Line attribution request is invalid.", 400);
          if ((callerKind !== "local-window" && !directlyPaired) || !admissionCurrent())
            return failureResponse(
              { category: "unauthorized", message: "Line attribution is unauthorized." },
              403,
              origin,
            );
          const raw = url.searchParams.get("query");
          let input: CodeLineAttributionQuery;
          try {
            if (raw === null || raw.length > 32_768) throw new Error();
            input = decodeCodeLineAttributionQuery(JSON.parse(raw));
          } catch {
            throw new CheckoutThreadRouteRejected("Line attribution request is invalid.", 400);
          }
          const result = (await dependencies.service.readLineAttribution?.(
            authenticatedWindowId,
            input,
            {
              signal:
                principalAbortSignal === undefined
                  ? request.signal
                  : AbortSignal.any([request.signal, principalAbortSignal]),
              admissionCurrent,
            },
          )) ?? { status: "unavailable", message: "Line attribution is unavailable on this host." };
          if (!admissionCurrent())
            return failureResponse(
              { category: "unauthorized", message: "Line attribution is unauthorized." },
              403,
              origin,
            );
          return jsonResponse(decodeCodeLineAttributionResult(result), 200, origin);
        }
        case "changes-since-message": {
          requireMethodAndEmptyQuery(request, url, "POST");
          requireJsonContentType(request);
          const current = () => liveAdmissionCurrent() && admissionCurrent();
          if (callerAuthority !== "local-window" || agentGrantSession || !current())
            throw new CheckoutThreadRouteRejected(
              "Compare changes in a local window or on your paired device with Full access.",
              403,
            );
          const body = await readBoundedBytes(request, jsonLimit);
          let query: CodeChangesSinceMessageQuery;
          try {
            query = decodeCodeChangesSinceMessageQuery(parseJson(body));
          } catch {
            throw new CheckoutThreadRouteRejected("The selected message is invalid.", 400);
          }
          const signal = AbortSignal.any([
            request.signal,
            AbortSignal.timeout(60_000),
            ...(principalAbortSignal ? [principalAbortSignal] : []),
          ]);
          if (!current()) throw new CheckoutThreadRouteRejected("Checkout access changed.", 403);
          const result = (await dependencies.service.readChangesSinceMessage?.(
            authenticatedWindowId,
            query,
            { signal, admissionCurrent: current },
          )) ?? {
            status: "unavailable",
            explanation: "This host cannot compare changes since a message.",
          };
          if (!current()) throw new CheckoutThreadRouteRejected("Checkout access changed.", 403);
          return jsonResponse(decodeCodeChangesSinceMessageResult(result), 200, origin);
        }
        case "git-history": {
          if (
            request.method !== "GET" ||
            url.searchParams.size !== 1 ||
            !url.searchParams.has("query")
          )
            throw new CheckoutThreadRouteRejected("Git history request is invalid.", 400);
          const raw = url.searchParams.get("query") ?? "";
          if (raw.length > 32768)
            throw new CheckoutThreadRouteRejected("Git history query is too large.", 400);
          let query: GitHistoryQuery;
          try {
            query = decodeGitHistoryQuery(JSON.parse(raw));
          } catch {
            throw new CheckoutThreadRouteRejected("Git history request is invalid.", 400);
          }
          if (dependencies.service.readGitHistory === undefined)
            return jsonResponse(
              { status: "unavailable", message: "Git history is unavailable." },
              503,
              origin,
            );
          const result = await dependencies.service.readGitHistory(
            authenticatedWindowId,
            query,
            request.signal,
          );
          return jsonResponse(decodeGitHistoryResult(result), 200, origin);
        }
        case "file-listing": {
          if (request.method !== "GET") {
            throw new CheckoutThreadRouteRejected("Thread request is invalid.", 400);
          }
          if (dependencies.service.listFiles === undefined) {
            return failureResponse(
              { category: "unavailable", message: "File listing is unavailable." },
              503,
              origin,
            );
          }
          const listingInput = decodeFileListingQuery(url);
          return jsonResponse(
            decodeCodeFileListingResult(
              await dependencies.service.listFiles(authenticatedWindowId, {
                ...listingInput,
                signal: request.signal,
              }),
            ),
            200,
            origin,
          );
        }
        case "file-search": {
          if (request.method !== "GET") {
            throw new CheckoutThreadRouteRejected("Thread request is invalid.", 400);
          }
          if (dependencies.service.searchFiles === undefined) {
            return failureResponse(
              { category: "unavailable", message: "Search is unavailable." },
              503,
              origin,
            );
          }
          const searchInput = decodeFileSearchQuery(url);
          return jsonResponse(
            decodeCodeSearchResult(
              await dependencies.service.searchFiles(authenticatedWindowId, {
                ...searchInput,
                signal: request.signal,
              }),
            ),
            200,
            origin,
          );
        }
        case "file-watch": {
          if (request.method !== "GET") {
            throw new CheckoutThreadRouteRejected("Thread request is invalid.", 400);
          }
          if (dependencies.service.watchFiles === undefined) {
            return failureResponse(
              { category: "unavailable", message: "File watching is unavailable." },
              503,
              origin,
            );
          }
          const watchInput = decodeFileWatchQuery(url);
          const closed = new AbortController();
          // Awaited here, not inside the stream: a watch the host refuses must
          // fail while this call can still answer with a status. Once the
          // response exists the only thing left to say is "the stream ended",
          // which the client cannot tell from a dropped connection.
          const notices = await dependencies.service.watchFiles(authenticatedWindowId, {
            ...watchInput,
            signal: AbortSignal.any([request.signal, closed.signal]),
          });
          return noticeStreamResponse(notices, request.signal, origin, () => closed.abort());
        }
        case "test-listing": {
          if (request.method !== "GET") {
            throw new CheckoutThreadRouteRejected("Thread request is invalid.", 400);
          }
          if (dependencies.service.listTests === undefined) {
            return failureResponse(
              { category: "unavailable", message: "Repository test listing is unavailable." },
              503,
              origin,
            );
          }
          return jsonResponse(
            decodeCodeRepositoryTestListing(
              await dependencies.service.listTests(
                authenticatedWindowId,
                decodeTestListingQuery(url),
              ),
            ),
            200,
            origin,
          );
        }
        case "test-status": {
          if (request.method !== "GET") {
            throw new CheckoutThreadRouteRejected("Thread request is invalid.", 400);
          }
          if (dependencies.service.readRepositoryTestStatus === undefined) {
            return failureResponse(
              { category: "unavailable", message: "Repository test status is unavailable." },
              503,
              origin,
            );
          }
          return jsonResponse(
            decodeCodeRepositoryTestStatus(
              await dependencies.service.readRepositoryTestStatus(
                authenticatedWindowId,
                decodeTestListingQuery(url),
              ),
            ),
            200,
            origin,
          );
        }
        case "stage-evidence": {
          requireMethodAndEmptyQuery(request, url, "PUT");
          requireTextContentType(request);
          if (dependencies.service.stageEvidence === undefined) {
            return failureResponse(
              { category: "unavailable", message: "Evidence staging is unavailable." },
              503,
              origin,
            );
          }
          const threadHeader = request.headers.get(THREAD_HEADERS.checkout.threadId);
          if (threadHeader === null || threadHeader.trim() === "") {
            throw new CheckoutThreadRouteRejected("Code evidence requires a thread identity.", 400);
          }
          const threadId = decodeThreadId(threadHeader);
          const body = await readBoundedBytes(request, MAX_CODE_OPERATION_TEXT_BYTES);
          let text: string;
          try {
            text = fatalUtf8.decode(body);
          } catch {
            throw new CheckoutThreadRouteRejected("Code evidence must be valid UTF-8.", 400);
          }
          if (text.trim() === "") {
            throw new CheckoutThreadRouteRejected("Code evidence cannot be empty.", 400);
          }
          return jsonResponse(
            decodeCodeEvidenceReference(
              await dependencies.service.stageEvidence(authenticatedWindowId, threadId, text),
            ),
            200,
            origin,
          );
        }
        case "evidence-batch": {
          requireMethodAndEmptyQuery(request, url, "POST");
          requireJsonContentType(request);
          if (dependencies.service.readOperationContents === undefined) {
            return failureResponse(
              { category: "unavailable", message: "Code evidence batch is unavailable." },
              503,
              origin,
            );
          }
          const body = await readBoundedBytes(request, jsonLimit);
          const value = parseJson(body);
          refuseRendererAuthoredIdentity(value);
          let input: CodeEvidenceBatchRequest;
          try {
            input = decodeCodeEvidenceBatchRequest(value);
          } catch {
            throw new CheckoutThreadRouteRejected("Code evidence batch is invalid.", 400);
          }
          return jsonResponse(
            decodeCodeEvidenceBatchResponse(
              await dependencies.service.readOperationContents(
                authenticatedWindowId,
                input,
                liveAdmissionCurrent,
              ),
            ),
            200,
            origin,
          );
        }
        case "attachment": {
          const service = dependencies.service;
          if (
            service.stageAttachment === undefined ||
            service.readAttachment === undefined ||
            service.discardAttachment === undefined
          ) {
            return failureResponse(
              { category: "unavailable", message: "Attachments are unavailable." },
              503,
              origin,
            );
          }
          if (request.method === "PUT") {
            const upload = readAttachmentUpload(request);
            const bytes = await readBoundedBytes(request, MAX_CHECKOUT_ATTACHMENT_BYTES);
            return jsonResponse(
              decodeCheckoutAttachmentReference(
                await service.stageAttachment(authenticatedWindowId, {
                  ...upload,
                  bytes,
                  signal: request.signal,
                }),
              ),
              200,
              origin,
            );
          }
          if (request.method === "DELETE") {
            // A discard names the pending attachment only; the digest, media
            // type, and length pin reads of journalled bytes, not staging.
            const target = readAttachmentTarget(url);
            await service.discardAttachment(
              authenticatedWindowId,
              target.threadId,
              target.attachmentId,
            );
            return jsonResponse({ status: "discarded" }, 200, origin);
          }
          if (request.method !== "GET") {
            throw new CheckoutThreadRouteRejected("Thread request is invalid.", 400);
          }
          const identity = readAttachmentIdentity(url);
          const bytes = await service.readAttachment(authenticatedWindowId, identity.threadId, {
            attachmentId: identity.attachmentId,
            byteLength: identity.byteLength,
            digest: identity.digest,
          });
          return new Response(Buffer.from(bytes), {
            status: 200,
            headers: {
              ...Object.fromEntries(corsHeaders(origin).entries()),
              ...attachmentReadHeaders(identity.mediaType),
              "content-length": String(bytes.byteLength),
            },
          });
        }
        case "attachment-picture": {
          const service = dependencies.service;
          if (
            service.readAttachment === undefined ||
            dependencies.attachmentPictures === undefined
          ) {
            return failureResponse(
              { category: "unavailable", message: "Attachments are unavailable." },
              503,
              origin,
            );
          }
          if (request.method !== "GET") {
            throw new CheckoutThreadRouteRejected("Thread request is invalid.", 400);
          }
          const identity = readAttachmentIdentity(url);
          const size = readAttachmentPictureSize(url);
          // The same read the whole attachment takes: the caller's access to
          // the thread's Project, then the stored bytes against the digest.
          const bytes = await service.readAttachment(authenticatedWindowId, identity.threadId, {
            attachmentId: identity.attachmentId,
            byteLength: identity.byteLength,
            digest: identity.digest,
          });
          return attachmentPictureResponse(
            await dependencies.attachmentPictures.read({
              bytes,
              digest: identity.digest,
              mediaType: identity.mediaType,
              size,
            }),
            Object.fromEntries(corsHeaders(origin).entries()),
          );
        }
        case "checkout-submodules": {
          if (request.method !== "GET") {
            throw new CheckoutThreadRouteRejected("Thread request is invalid.", 400);
          }
          if (dependencies.checkoutSubmodules === undefined) {
            throw new CheckoutThreadRouteRejected(
              "Checkout submodule inspection is unavailable.",
              503,
            );
          }
          const threadId = decodeThreadId(route.threadId);
          const checkoutId = decodeCodeCheckoutId(route.checkoutId);
          const view = await dependencies.checkoutSubmodules.list(
            authenticatedWindowId,
            threadId,
            checkoutId,
            request.signal,
          );
          return jsonResponse(view, 200, origin);
        }
        case "checkout-submodules-init": {
          if (request.method !== "POST") {
            throw new CheckoutThreadRouteRejected("Thread request is invalid.", 400);
          }
          if (callerAuthority !== "local-window") {
            throw new CheckoutThreadRouteRejected(
              "Submodules can be initialized only from a window on this computer or a device you paired.",
              403,
            );
          }
          if (dependencies.checkoutSubmodules === undefined) {
            throw new CheckoutThreadRouteRejected(
              "Checkout submodule initialization is unavailable.",
              503,
            );
          }
          const threadId = decodeThreadId(route.threadId);
          const checkoutId = decodeCodeCheckoutId(route.checkoutId);
          const outcome = await dependencies.checkoutSubmodules.retryInit(
            authenticatedWindowId,
            threadId,
            checkoutId,
            request.signal,
          );
          return jsonResponse(
            outcome,
            outcome.kind === "checkout-submodules-initialized" ? 200 : 409,
            origin,
          );
        }
      }
    } catch (error) {
      if (error instanceof CheckoutThreadRouteRejected) {
        return failureResponse(
          {
            category:
              error.status === 401
                ? "unauthorized"
                : error.status === 409
                  ? "stale"
                  : error.status === 503
                    ? "unavailable"
                    : "invalid",
            message: error.message,
          },
          error.status,
          origin,
        );
      }
      const serviceFailure = serviceFailureFrom(error);
      if (serviceFailure !== undefined) return failureResponse(serviceFailure, origin);
      return failureResponse(
        { category: "unavailable", message: "The thread service is unavailable." },
        503,
        origin,
      );
    }
  };
}

type MatchedRoute =
  | Readonly<{
      kind:
        | "bootstrap"
        | "navigation"
        | "archived"
        | "settings"
        | "toolchains"
        | "transcript-search"
        | "commands"
        | "terminal-inspection"
        | "terminal-live"
        | "project-terminals"
        | "language-documents"
        | "language-read"
        | "language-approvals"
        | "debug-configurations"
        | "debug-approvals"
        | "debug-start"
        | "debug-attach"
        | "debug-session"
        | "file-save"
        | "file-open"
        | "file-cited"
        | "git-history"
        | "changes-since-message"
        | "line-attribution"
        | "file-listing"
        | "file-search"
        | "file-watch"
        | "test-listing"
        | "test-status"
        | "stage-evidence"
        | "evidence-batch"
        | "attachment"
        | "attachment-picture"
        | "branch-conflicts"
        | "branch-preview"
        | "board"
        | "planner-commands"
        | "planner-proposal-commands"
        | "coordinator-graph"
        | "coordinator-fallback-commands"
        | "forge-accounts"
        | "project-pull-requests"
        | "project-pull-requests-refresh"
        | "project-pull-requests-detail"
        | "project-pull-requests-detail-refresh"
        | "project-pull-requests-merge"
        | "project-pull-requests-merge-stack"
        | "project-pull-requests-rebase-stack"
        | "project-pull-requests-actions"
        | "project-pull-requests-action-context"
        | "project-pull-request-thread"
        | "project-pull-requests-switches"
        | "project-pull-requests-merge-when-ready"
        | "project-pull-requests-auto-fix"
        | "composer-activity"
        | "home-activity"
        | "branches-to-push"
        | "provider-file-review";
    }>
  | Readonly<{ kind: "planner"; projectId: string }>
  | Readonly<{
      kind: "thread" | "events" | "conversation" | "conversation-window" | "follow-up";
      threadId: string;
    }>
  | Readonly<{ kind: "operation-events"; threadId: string; operationId: string }>
  | Readonly<{ kind: "operation-steps"; threadId: string; operationId: string }>
  | Readonly<{
      kind: "checkout-submodules" | "checkout-submodules-init";
      threadId: string;
      checkoutId: string;
    }>
  | Readonly<{
      kind: "operation-content";
      threadId: string;
      operationId: string;
      contentId: string;
    }>
  | Readonly<{ kind: "content"; contentId: string }>;

/**
 * The identity headers one attachment upload carries. The body is the image;
 * everything that names it travels beside the body so the request never has to
 * be parsed as a document before its bytes are bounded.
 */
function readAttachmentUpload(request: Request): {
  readonly threadId: ThreadId;
  readonly attachmentId: CheckoutAttachmentId;
  readonly displayName: string;
  readonly mediaType: CheckoutAttachmentMediaType;
} {
  const threadHeader = request.headers.get(THREAD_HEADERS.checkout.threadId);
  if (threadHeader === null || threadHeader.trim() === "") {
    throw new CheckoutThreadRouteRejected("Thread attachment requires a thread identity.", 400);
  }
  const attachmentHeader = request.headers.get(THREAD_HEADERS.checkout.attachmentId);
  if (attachmentHeader === null || attachmentHeader.trim() === "") {
    throw new CheckoutThreadRouteRejected(
      "Thread attachment requires an attachment identity.",
      400,
    );
  }
  const encodedDisplayName = request.headers.get(THREAD_HEADERS.checkout.displayName);
  if (encodedDisplayName === null || encodedDisplayName.trim() === "") {
    throw new CheckoutThreadRouteRejected("Thread attachment requires a display name.", 400);
  }
  const mediaType = request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  let displayName: string;
  try {
    displayName = decodeURIComponent(encodedDisplayName);
  } catch {
    throw new CheckoutThreadRouteRejected("Thread attachment display name is invalid.", 400);
  }
  try {
    return {
      threadId: decodeThreadId(threadHeader),
      attachmentId: decodeCheckoutAttachmentId(attachmentHeader),
      displayName,
      mediaType: decodeCheckoutAttachmentMediaType(mediaType),
    };
  } catch {
    throw new CheckoutThreadRouteRejected("Thread attachment metadata is invalid.", 400);
  }
}

/**
 * Reading or discarding names the attachment, and reading also states the size
 * and digest the journal recorded for it. Nothing about the file is trusted
 * from disk alone.
 */
function readAttachmentTarget(url: URL): {
  readonly threadId: ThreadId;
  readonly attachmentId: CheckoutAttachmentId;
} {
  try {
    return {
      threadId: decodeThreadId(url.searchParams.get("thread") ?? ""),
      attachmentId: decodeCheckoutAttachmentId(url.searchParams.get("attachment") ?? ""),
    };
  } catch {
    throw new CheckoutThreadRouteRejected("Thread attachment reference is invalid.", 400);
  }
}

function readAttachmentPictureSize(url: URL): AttachmentPictureSize {
  try {
    return decodeAttachmentPictureSize(url.searchParams.get("size"));
  } catch {
    throw new CheckoutThreadRouteRejected("Thread attachment reference is invalid.", 400);
  }
}

/**
 * Types a Code attachment's bytes are served as, because the renderer draws,
 * plays or reads them as themselves. The type is the caller's own query, so
 * echoing it served an attached `text/html` or `image/svg+xml` as an active
 * page; anything else is handed back as a download of bytes.
 */
const CHECKOUT_ATTACHMENT_SERVED_TYPES: ReadonlySet<string> = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "application/pdf",
  "text/plain",
]);

/**
 * The renderer reads these bytes with `fetch` and wraps them in a blob of the
 * recorded type, so the answer's own type never decides how they show. The
 * headers make opening this address directly safe as well: never sniffed,
 * sandboxed with no origin, and a download unless the type is one the
 * renderer shows. Pictures and videos stay cacheable, since the address names
 * their digest; other files are not kept.
 */
function attachmentReadHeaders(mediaType: string): Readonly<Record<string, string>> {
  const shown = CHECKOUT_ATTACHMENT_SERVED_TYPES.has(mediaType);
  const media = shown && (mediaType.startsWith("image/") || mediaType.startsWith("video/"));
  return {
    "content-type": shown ? mediaType : "application/octet-stream",
    "x-content-type-options": "nosniff",
    "content-security-policy": "default-src 'none'; sandbox",
    ...(shown ? {} : { "content-disposition": "attachment" }),
    "cache-control": media ? "private, max-age=31536000, immutable" : "private, no-store",
  };
}

function readAttachmentIdentity(url: URL): {
  readonly threadId: ThreadId;
  readonly attachmentId: CheckoutAttachmentId;
  readonly mediaType: CheckoutAttachmentMediaType;
  readonly byteLength: number;
  readonly digest: string;
} {
  const byteLength = Number(url.searchParams.get("byteLength") ?? "");
  const digest = url.searchParams.get("digest") ?? "";
  if (
    !Number.isSafeInteger(byteLength) ||
    byteLength <= 0 ||
    byteLength > MAX_CHECKOUT_ATTACHMENT_BYTES ||
    !/^[a-f0-9]{64}$/.test(digest)
  ) {
    throw new CheckoutThreadRouteRejected("Thread attachment reference is invalid.", 400);
  }
  const target = readAttachmentTarget(url);
  try {
    return {
      ...target,
      mediaType: decodeCheckoutAttachmentMediaType(url.searchParams.get("mediaType") ?? ""),
      byteLength,
      digest,
    };
  } catch {
    throw new CheckoutThreadRouteRejected("Thread attachment reference is invalid.", 400);
  }
}

function matchRoute(pathname: string): MatchedRoute | undefined {
  if (pathname === "/api/code/bootstrap") return { kind: "bootstrap" };
  if (pathname === "/api/code/navigation") return { kind: "navigation" };
  if (pathname === "/api/code/settings") return { kind: "settings" };
  if (pathname === "/api/code/toolchains") return { kind: "toolchains" };
  if (pathname === "/api/code/archived") return { kind: "archived" };
  if (pathname === "/api/code/transcript-search") return { kind: "transcript-search" };
  if (pathname === THREAD_COMMAND_PATH.checkout) return { kind: "commands" };
  if (pathname === "/api/code/terminals/inspect") return { kind: "terminal-inspection" };
  if (pathname === "/api/code/terminals/live") return { kind: "terminal-live" };
  if (pathname === "/api/code/project-terminals") return { kind: "project-terminals" };
  if (pathname === "/api/code/board/branch-conflicts") return { kind: "branch-conflicts" };
  if (pathname === "/api/code/board/branch-preview") return { kind: "branch-preview" };
  if (pathname === "/api/code/board") return { kind: "board" };
  if (pathname === "/api/code/planner/commands") return { kind: "planner-commands" };
  if (pathname === "/api/code/planner/proposals/commands") {
    return { kind: "planner-proposal-commands" };
  }
  if (pathname === "/api/code/coordinator/graph") {
    return { kind: "coordinator-graph" };
  }
  if (pathname === "/api/code/coordinator/fallback/commands") {
    return { kind: "coordinator-fallback-commands" };
  }
  const planner = /^\/api\/code\/planner\/([^/]+)$/.exec(pathname);
  if (planner !== null) return { kind: "planner", projectId: planner[1]! };
  if (pathname === FORGE_ACCOUNTS_PATH) return { kind: "forge-accounts" };
  if (pathname === "/api/code/project-pull-requests") return { kind: "project-pull-requests" };
  if (pathname === "/api/code/project-pull-requests/refresh") {
    return { kind: "project-pull-requests-refresh" };
  }
  if (pathname === "/api/code/project-pull-requests/detail") {
    return { kind: "project-pull-requests-detail" };
  }
  if (pathname === "/api/code/project-pull-requests/detail/refresh") {
    return { kind: "project-pull-requests-detail-refresh" };
  }
  if (pathname === "/api/code/project-pull-requests/merge") {
    return { kind: "project-pull-requests-merge" };
  }
  if (pathname === "/api/code/project-pull-requests/merge-stack") {
    return { kind: "project-pull-requests-merge-stack" };
  }
  if (pathname === "/api/code/project-pull-requests/rebase-stack") {
    return { kind: "project-pull-requests-rebase-stack" };
  }
  if (pathname === "/api/code/project-pull-requests/action-context") {
    return { kind: "project-pull-requests-action-context" };
  }
  if (pathname === "/api/code/project-pull-requests/actions") {
    return { kind: "project-pull-requests-actions" };
  }
  if (pathname === THREAD_PROTOCOL.pullRequestThread) {
    return { kind: "project-pull-request-thread" };
  }
  if (pathname === "/api/code/project-pull-requests/switches") {
    return { kind: "project-pull-requests-switches" };
  }
  if (pathname === "/api/code/project-pull-requests/merge-when-ready") {
    return { kind: "project-pull-requests-merge-when-ready" };
  }
  if (pathname === "/api/code/project-pull-requests/auto-fix") {
    return { kind: "project-pull-requests-auto-fix" };
  }
  if (pathname === "/api/code/composer-activity") return { kind: "composer-activity" };
  if (pathname === "/api/code/home-activity") return { kind: "home-activity" };
  if (pathname === "/api/code/branches-to-push") return { kind: "branches-to-push" };
  if (pathname === "/api/code/provider-file-review") return { kind: "provider-file-review" };
  if (pathname === "/api/code/language/documents") return { kind: "language-documents" };
  if (pathname === "/api/code/language/read") return { kind: "language-read" };
  if (pathname === "/api/code/language/approvals") return { kind: "language-approvals" };
  if (pathname === "/api/code/debug/configurations") return { kind: "debug-configurations" };
  if (pathname === "/api/code/debug/approvals") return { kind: "debug-approvals" };
  if (pathname === "/api/code/debug/start") return { kind: "debug-start" };
  if (pathname === "/api/code/debug/attach") return { kind: "debug-attach" };
  if (pathname === "/api/code/debug/session") return { kind: "debug-session" };
  if (pathname === "/api/code/files/content") return { kind: "file-save" };
  if (pathname === "/api/code/files/open") return { kind: "file-open" };
  if (pathname === "/api/code/files/cited") return { kind: "file-cited" };
  if (pathname === "/api/code/files/line-attribution") return { kind: "line-attribution" };
  if (pathname === "/api/code/git/history") return { kind: "git-history" };
  if (pathname === "/api/code/git/changes-since-message") return { kind: "changes-since-message" };
  if (pathname === "/api/code/files/listing") return { kind: "file-listing" };
  if (pathname === "/api/code/files/search") return { kind: "file-search" };
  if (pathname === "/api/code/files/watch") return { kind: "file-watch" };
  if (pathname === "/api/code/tests/listing") return { kind: "test-listing" };
  if (pathname === "/api/code/tests/status") return { kind: "test-status" };
  if (pathname === "/api/code/evidence") return { kind: "stage-evidence" };
  if (pathname === "/api/code/evidence/batch") return { kind: "evidence-batch" };
  if (pathname === "/api/code/attachments") return { kind: "attachment" };
  if (pathname === "/api/code/attachments/picture") return { kind: "attachment-picture" };
  const thread = /^\/api\/code\/threads\/([^/]+)$/.exec(pathname);
  if (thread !== null) return { kind: "thread", threadId: thread[1]! };
  const events = /^\/api\/code\/threads\/([^/]+)\/events$/.exec(pathname);
  if (events !== null) return { kind: "events", threadId: events[1]! };
  const conversation = /^\/api\/code\/threads\/([^/]+)\/conversation$/.exec(pathname);
  if (conversation !== null) return { kind: "conversation", threadId: conversation[1]! };
  const conversationWindow = /^\/api\/code\/threads\/([^/]+)\/conversation\/window$/.exec(pathname);
  if (conversationWindow?.[1] !== undefined) {
    return { kind: "conversation-window", threadId: conversationWindow[1] };
  }
  const followUp = /^\/api\/code\/threads\/([^/]+)\/follow-up$/.exec(pathname);
  if (followUp !== null) return { kind: "follow-up", threadId: followUp[1]! };
  const submodules = /^\/api\/code\/threads\/([^/]+)\/checkouts\/([^/]+)\/submodules$/.exec(
    pathname,
  );
  if (submodules?.[1] !== undefined && submodules[2] !== undefined) {
    return { kind: "checkout-submodules", threadId: submodules[1], checkoutId: submodules[2] };
  }
  const submodulesInit =
    /^\/api\/code\/threads\/([^/]+)\/checkouts\/([^/]+)\/submodules\/init$/.exec(pathname);
  if (submodulesInit?.[1] !== undefined && submodulesInit[2] !== undefined) {
    return {
      kind: "checkout-submodules-init",
      threadId: submodulesInit[1],
      checkoutId: submodulesInit[2],
    };
  }
  const operationEvents = /^\/api\/code\/threads\/([^/]+)\/operations\/([^/]+)\/events$/.exec(
    pathname,
  );
  if (operationEvents !== null) {
    return {
      kind: "operation-events",
      threadId: operationEvents[1]!,
      operationId: operationEvents[2]!,
    };
  }
  const operationSteps = /^\/api\/code\/threads\/([^/]+)\/operations\/([^/]+)\/steps$/.exec(
    pathname,
  );
  if (operationSteps?.[1] !== undefined && operationSteps[2] !== undefined) {
    return {
      kind: "operation-steps",
      threadId: operationSteps[1],
      operationId: operationSteps[2],
    };
  }
  const operationContent =
    /^\/api\/code\/threads\/([^/]+)\/operations\/([^/]+)\/evidence\/([^/]+)$/.exec(pathname);
  if (operationContent !== null) {
    return {
      kind: "operation-content",
      threadId: operationContent[1]!,
      operationId: operationContent[2]!,
      contentId: operationContent[3]!,
    };
  }
  const content = /^\/api\/code\/content\/([^/]+)$/.exec(pathname);
  return content === null ? undefined : { kind: "content", contentId: content[1]! };
}

function contentResponse(content: CodeContentRead, origin: string | null): Response {
  if (
    !(content.bytes instanceof Uint8Array) ||
    content.byteLength !== content.bytes.byteLength ||
    !Number.isSafeInteger(content.byteLength) ||
    content.byteLength < 0 ||
    content.byteLength > MAX_CODE_OPERATION_EVIDENCE_BYTES
  ) {
    throw new CheckoutThreadRouteRejected("Content is unavailable.", 503);
  }
  const contentDigest = decodeDigest(content.digest);
  return new Response(Buffer.from(content.bytes), {
    status: 200,
    headers: {
      ...Object.fromEntries(corsHeaders(origin).entries()),
      "content-type": "application/octet-stream",
      "content-length": String(content.byteLength),
      "x-octant-content-length": String(content.byteLength),
      "x-octant-content-digest": contentDigest,
      "access-control-expose-headers": "x-octant-content-length, x-octant-content-digest",
    },
  });
}

function decodePathThreadId(value: string): ThreadId {
  try {
    return decodeThreadId(decodeURIComponent(value));
  } catch {
    throw new CheckoutThreadRouteRejected("Thread ID is invalid.", 400);
  }
}

function decodePathOperationId(value: string): CodeOperationId {
  try {
    return decodeCodeOperationId(decodeURIComponent(value));
  } catch {
    throw new CheckoutThreadRouteRejected("Code operation ID is invalid.", 400);
  }
}

function decodePathContentId(value: string): string {
  try {
    const decoded = decodeURIComponent(value);
    if (!UUID_PATTERN.test(decoded)) throw new Error("invalid content id");
    return decodeContentId(decoded);
  } catch {
    throw new CheckoutThreadRouteRejected("Content ID is invalid.", 400);
  }
}

function decodeThreadEventsQuery(url: URL): {
  readonly afterSequence: number;
  readonly waits: boolean;
} {
  const wait = url.searchParams.get("wait");
  if (wait === null) return { afterSequence: decodeReplayCursor(url), waits: true };
  if (wait !== "0" || url.searchParams.size !== 2) {
    throw new CheckoutThreadRouteRejected("Replay cursor is invalid.", 400);
  }
  return {
    afterSequence: decodeReplayCursorValue(url.searchParams.get("afterSequence")),
    waits: false,
  };
}

function decodeReplayCursor(url: URL): number {
  if (url.searchParams.size !== 1) {
    throw new CheckoutThreadRouteRejected("Replay cursor is invalid.", 400);
  }
  return decodeReplayCursorValue(url.searchParams.get("afterSequence"));
}

function decodeReplayCursorValue(value: string | null): number {
  if (value === null || !/^(?:0|[1-9]\d*)$/.test(value)) {
    throw new CheckoutThreadRouteRejected("Replay cursor is invalid.", 400);
  }
  try {
    return decodeGlobalSequence(Number(value));
  } catch {
    throw new CheckoutThreadRouteRejected("Replay cursor is invalid.", 400);
  }
}

function decodeOperationReplayCursor(url: URL): number {
  const value = url.searchParams.get("afterCursor");
  if (value === null || url.searchParams.size !== 1 || !/^(?:0|[1-9]\d*)$/.test(value)) {
    throw new CheckoutThreadRouteRejected("Code operation replay cursor is invalid.", 400);
  }
  const cursor = Number(value);
  if (!Number.isSafeInteger(cursor)) {
    throw new CheckoutThreadRouteRejected("Code operation replay cursor is invalid.", 400);
  }
  return cursor;
}

function decodeConversationPageQuery(url: URL): {
  readonly afterCursor: number;
  readonly limit: number;
} {
  const after = url.searchParams.get("afterCursor");
  const requestedLimit = url.searchParams.get("limit");
  if (
    url.searchParams.size !== 2 ||
    after === null ||
    requestedLimit === null ||
    !/^(?:0|[1-9]\d*)$/.test(after) ||
    !/^[1-9]\d*$/.test(requestedLimit)
  ) {
    throw new CheckoutThreadRouteRejected("Conversation cursor is invalid.", 400);
  }
  const afterCursor = Number(after);
  const limit = Number(requestedLimit);
  if (
    !Number.isSafeInteger(afterCursor) ||
    !Number.isSafeInteger(limit) ||
    limit > MAX_CHECKOUT_CONVERSATION_PAGE_SIZE
  ) {
    throw new CheckoutThreadRouteRejected("Conversation cursor is invalid.", 400);
  }
  return { afterCursor, limit };
}

/**
 * `limit` once, and at most one of `before` or `through`, once; nothing else.
 * A malformed query is refused rather than read as the newest page, because a
 * client that asked for an earlier page must never be handed the newest one
 * in its place.
 */
function decodeTurnStepsQuery(url: URL): CheckoutConversationTurnStepsRequest {
  const after = url.searchParams.getAll("after");
  const limit = url.searchParams.getAll("limit");
  if (
    [...url.searchParams.keys()].some((key) => key !== "after" && key !== "limit") ||
    after.length > 1 ||
    limit.length > 1 ||
    !/^(0|[1-9][0-9]{0,3})$/.test(after[0] ?? "0") ||
    !/^[1-9][0-9]{0,2}$/.test(limit[0] ?? "256")
  ) {
    throw new CheckoutThreadRouteRejected("Turn steps query is invalid.", 400);
  }
  try {
    return decodeCheckoutConversationTurnStepsRequest({
      after: Number(after[0] ?? "0"),
      limit: Number(limit[0] ?? "256"),
    });
  } catch {
    throw new CheckoutThreadRouteRejected("Turn steps query is invalid.", 400);
  }
}

function decodeConversationWindowQuery(url: URL): CheckoutConversationWindowRequest {
  const anchors = ["before", "through"] as const;
  const limit = url.searchParams.getAll("limit");
  if (
    [...url.searchParams.keys()].some(
      (key) => key !== "limit" && !anchors.some((anchor) => anchor === key),
    ) ||
    limit.length !== 1 ||
    !/^[1-9][0-9]{0,2}$/.test(limit[0] ?? "") ||
    anchors.some((anchor) => url.searchParams.getAll(anchor).length > 1)
  ) {
    throw new CheckoutThreadRouteRejected("Conversation window query is invalid.", 400);
  }
  const before = url.searchParams.get("before");
  const through = url.searchParams.get("through");
  try {
    return decodeCodeConversationWindowRequest({
      limit: Number(limit[0]),
      ...(before === null ? {} : { before }),
      ...(through === null ? {} : { through }),
    });
  } catch {
    throw new CheckoutThreadRouteRejected("Conversation window query is invalid.", 400);
  }
}

/**
 * Decode a listing query. The directory is optional and, when present, must
 * round-trip its own percent-encoding: a non-canonical encoding is rejected
 * rather than normalized, so the path the authority confines is exactly the
 * path the caller asked for.
 */
function decodeFileListingQuery(url: URL): Omit<CodeFileListingInput, "signal"> {
  const threadId = url.searchParams.get("threadId");
  const checkoutId = url.searchParams.get("checkoutId");
  const directory = url.searchParams.get("directory");
  const rootOnly = url.searchParams.get("rootOnly");
  if (
    threadId === null ||
    checkoutId === null ||
    (rootOnly !== null && (rootOnly !== "1" || directory !== null)) ||
    url.searchParams.size > (directory === null && rootOnly === null ? 2 : 3)
  ) {
    throw new CheckoutThreadRouteRejected("Code file listing query is invalid.", 400);
  }
  try {
    return {
      threadId: decodeThreadId(threadId),
      checkoutId: decodeCheckoutId(checkoutId),
      ...(rootOnly === "1" ? { rootOnly: true } : {}),
      ...(directory === null ? {} : { directory: decodeCodeProjectFilePath(directory) }),
    };
  } catch {
    throw new CheckoutThreadRouteRejected("Code file listing query is invalid.", 400);
  }
}

/**
 * Decode a search query. The scope is explicit rather than inferred from the
 * text, so "look for a file called x" and "look for x inside files" can never
 * be confused for one another by a client that guessed.
 */
function decodeFileSearchQuery(url: URL): Omit<CodeSearchFilesInput, "signal"> {
  const threadId = url.searchParams.get("threadId");
  const checkoutId = url.searchParams.get("checkoutId");
  const scope = url.searchParams.get("scope");
  const query = url.searchParams.get("query");
  if (
    threadId === null ||
    checkoutId === null ||
    query === null ||
    (scope !== "path" && scope !== "content") ||
    query.length > MAX_CODE_SEARCH_QUERY_LENGTH ||
    url.searchParams.size > 4
  ) {
    throw new CheckoutThreadRouteRejected("Thread search query is invalid.", 400);
  }
  try {
    return {
      threadId: decodeThreadId(threadId),
      checkoutId: decodeCheckoutId(checkoutId),
      scope,
      query,
    };
  } catch {
    throw new CheckoutThreadRouteRejected("Thread search query is invalid.", 400);
  }
}

/** Decode a watch query. A watch is scoped to the whole checkout, or to one of
 * the Project's extra folders named by absolute path — there is no directory
 * to narrow. */
function decodeFileWatchQuery(url: URL): Omit<CodeFileWatchInput, "signal"> {
  const threadId = url.searchParams.get("threadId");
  const checkoutId = url.searchParams.get("checkoutId");
  const folder = url.searchParams.get("folder");
  const folders = url.searchParams.get("folders");
  const rootOnly = url.searchParams.get("rootOnly");
  const targets = [folder, folders, rootOnly].filter((value) => value !== null).length;
  if (
    threadId === null ||
    checkoutId === null ||
    targets > 1 ||
    (rootOnly !== null && rootOnly !== "1") ||
    url.searchParams.size !== 2 + targets
  ) {
    throw new CheckoutThreadRouteRejected("Code file watch query is invalid.", 400);
  }
  try {
    if (folder !== null && !folder.startsWith("/")) throw new Error("not absolute");
    const values: unknown = folders === null ? undefined : JSON.parse(folders);
    if (
      values !== undefined &&
      (!Array.isArray(values) ||
        values.length < 1 ||
        values.length > 17 ||
        new Set(values).size !== values.length ||
        values.some(
          (value) => typeof value !== "string" || (value !== "." && !value.startsWith("/")),
        ))
    )
      throw new Error("invalid folders");
    return {
      threadId: decodeThreadId(threadId),
      checkoutId: decodeCheckoutId(checkoutId),
      ...(rootOnly === "1" ? { rootOnly: true } : {}),
      ...(folder === null ? {} : { folder: decodeCodeProjectFilePath(folder) }),
      ...(Array.isArray(values)
        ? {
            folders: values.map((value) =>
              value === "." ? ("." as const) : decodeCodeProjectFilePath(value),
            ),
          }
        : {}),
    };
  } catch {
    throw new CheckoutThreadRouteRejected("Code file watch query is invalid.", 400);
  }
}

/** Decode a live terminal query: the terminal's scope and, to resume, how far the window has read. */
function decodeTerminalLiveQuery(url: URL): CodeTerminalLiveRequest {
  const afterCharacters = url.searchParams.get("afterCharacters");
  const operationId = url.searchParams.get("operationId");
  const replayLines = url.searchParams.get("replayLines");
  const allowed =
    3 +
    (afterCharacters === null ? 0 : 1) +
    (operationId === null ? 0 : 1) +
    (replayLines === null ? 0 : 1);
  if (url.searchParams.size !== allowed) {
    throw new CheckoutThreadRouteRejected("Code terminal live query is invalid.", 400);
  }
  try {
    return decodeCodeTerminalLiveRequest({
      threadId: url.searchParams.get("threadId"),
      checkoutId: url.searchParams.get("checkoutId"),
      terminalId: url.searchParams.get("terminalId"),
      ...(afterCharacters === null ? {} : { afterCharacters: Number(afterCharacters) }),
      ...(operationId === null ? {} : { operationId }),
      ...(replayLines === null ? {} : { replayLines: Number(replayLines) }),
    });
  } catch {
    throw new CheckoutThreadRouteRejected("Code terminal live query is invalid.", 400);
  }
}

/**
 * Decode an open query. The path is required and, exactly like the listing's
 * directory, must survive the strict relative-path contract: the path the
 * authority confines is exactly the path the caller asked for.
 */
function decodeFileOpenQuery(url: URL): Omit<CodeFileOpenInput, "signal"> {
  const threadId = url.searchParams.get("threadId");
  const checkoutId = url.searchParams.get("checkoutId");
  const path = url.searchParams.get("path");
  if (threadId === null || checkoutId === null || path === null || url.searchParams.size !== 3) {
    throw new CheckoutThreadRouteRejected("Code file open query is invalid.", 400);
  }
  try {
    return {
      threadId: decodeThreadId(threadId),
      checkoutId: decodeCheckoutId(checkoutId),
      relativePath: decodeCodeProjectFilePath(path),
    };
  } catch {
    throw new CheckoutThreadRouteRejected("Code file open query is invalid.", 400);
  }
}

/**
 * Decode a cited-file query: the thread, its checkout, and the path as the
 * reply wrote it. The host places the path; the query only bounds it.
 */
function decodeCitedFileQuery(url: URL): Omit<CodeCitedFileInput, "signal" | "actsAsHostPerson"> {
  const threadId = url.searchParams.get("threadId");
  const checkoutId = url.searchParams.get("checkoutId");
  const path = url.searchParams.get("path");
  if (
    threadId === null ||
    checkoutId === null ||
    path === null ||
    url.searchParams.size !== 3 ||
    path.trim() === "" ||
    path.length > MAX_CODE_CITED_FILE_PATH_LENGTH ||
    path.includes("\0")
  ) {
    throw new CheckoutThreadRouteRejected("Thread cited file query is invalid.", 400);
  }
  try {
    return {
      threadId: decodeThreadId(threadId),
      checkoutId: decodeCheckoutId(checkoutId),
      path,
    };
  } catch {
    throw new CheckoutThreadRouteRejected("Thread cited file query is invalid.", 400);
  }
}

/**
 * Decode a test listing query. Discovery is scoped to the whole checkout, so
 * the query carries thread and checkout identity and nothing else; an extra
 * parameter is rejected rather than ignored.
 */
function decodeTestListingQuery(url: URL): CodeTestListingInput {
  const threadId = url.searchParams.get("threadId");
  const checkoutId = url.searchParams.get("checkoutId");
  if (threadId === null || checkoutId === null || url.searchParams.size !== 2) {
    throw new CheckoutThreadRouteRejected("Code repository test listing query is invalid.", 400);
  }
  try {
    return { threadId: decodeThreadId(threadId), checkoutId: decodeCheckoutId(checkoutId) };
  } catch {
    throw new CheckoutThreadRouteRejected("Code repository test listing query is invalid.", 400);
  }
}

function decodeFileSaveHeaders(headers: Headers): Omit<CodeFileSaveInput, "text"> {
  try {
    const encodedPath = requiredHeader(headers, "x-octant-code-relative-path");
    const relativePath = decodeURIComponent(encodedPath);
    if (encodeURIComponent(relativePath) !== encodedPath) throw new Error("non-canonical path");
    return {
      threadId: decodeThreadId(requiredHeader(headers, THREAD_HEADERS.checkout.threadId)),
      checkoutId: decodeCheckoutId(requiredHeader(headers, "x-octant-code-checkout-id")),
      relativePath: decodeCodeProjectFilePath(relativePath),
      expectedIdentity: {
        device: boundedIdentity(requiredHeader(headers, "x-octant-code-file-device")),
        inode: boundedIdentity(requiredHeader(headers, "x-octant-code-file-inode")),
      },
      expectedDigest: decodeDigest(requiredHeader(headers, "x-octant-code-expected-digest")),
    };
  } catch {
    throw new CheckoutThreadRouteRejected("Code file metadata is invalid.", 400);
  }
}

function requiredHeader(headers: Headers, name: string): string {
  const value = headers.get(name);
  if (value === null || value === "") throw new Error("missing header");
  return value;
}

function boundedIdentity(value: string): string {
  if (value.length > 128 || value.trim() !== value || value.includes("\0")) {
    throw new Error("invalid identity");
  }
  return value;
}

/** The archive read's `limit` (default 50, at most 100) and opaque `before` cursor. */
function archivedPageRequest(
  request: Request,
  url: URL,
): { readonly limit: number; readonly before?: string } {
  if (
    request.method !== "GET" ||
    [...url.searchParams.keys()].some((key) => key !== "limit" && key !== "before")
  ) {
    throw new CheckoutThreadRouteRejected("Thread request is invalid.", 400);
  }
  const rawLimit = url.searchParams.get("limit");
  const limit = rawLimit === null ? DEFAULT_ARCHIVED_THREADS_PAGE : Number(rawLimit);
  if (!/^\d*$/.test(rawLimit ?? "") || !isArchivedThreadsLimit(limit)) {
    throw new CheckoutThreadRouteRejected("Thread request is invalid.", 400);
  }
  const before = url.searchParams.get("before");
  return before === null || before === "" ? { limit } : { limit, before };
}

function requireMethodAndEmptyQuery(request: Request, url: URL, method: string): void {
  if (request.method !== method || url.search !== "") {
    throw new CheckoutThreadRouteRejected("Thread request is invalid.", 400);
  }
}

function requireJsonContentType(request: Request): void {
  if (request.headers.get("content-type")?.trim().toLowerCase() !== "application/json") {
    throw new CheckoutThreadRouteRejected("Thread command content type is invalid.", 400);
  }
}

function requireTextContentType(request: Request): void {
  const value = request.headers.get("content-type")?.trim().toLowerCase() ?? "";
  if (!/^text\/plain;\s*charset=utf-8$/.test(value)) {
    throw new CheckoutThreadRouteRejected("Code file content type is invalid.", 400);
  }
}

async function readBoundedBytes(request: Request, maximumBytes: number): Promise<Uint8Array> {
  const declared = request.headers.get("content-length");
  if (declared !== null) {
    if (!/^\d+$/.test(declared))
      throw new CheckoutThreadRouteRejected("Content length is invalid.", 400);
    if (BigInt(declared) > BigInt(maximumBytes)) {
      throw new CheckoutThreadRouteRejected("Request body is too large.", 413);
    }
  }
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > maximumBytes) {
    throw new CheckoutThreadRouteRejected("Request body is too large.", 413);
  }
  return bytes;
}

function parseJson(bytes: Uint8Array): unknown {
  let text: string;
  try {
    text = fatalUtf8.decode(bytes);
  } catch {
    throw new CheckoutThreadRouteRejected("Command body must be valid UTF-8 JSON.", 400);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new CheckoutThreadRouteRejected("Command body must be valid JSON.", 400);
  }
}

function worktreeCreationResponse(
  signal: AbortSignal,
  origin: string | null,
  execute: (
    signal: AbortSignal,
    progress: (progress: CodeWorktreeCreationProgress) => void,
  ) => CheckoutThreadCommandResult | Promise<CheckoutThreadCommandResult>,
): Response {
  const cancellation = new AbortController();
  const executionSignal = AbortSignal.any([signal, cancellation.signal]);
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (frame: typeof CodeWorktreeCreationFrame.Type) => {
        if (!cancellation.signal.aborted) {
          controller.enqueue(encoder.encode(`${JSON.stringify(frame)}\n`));
        }
      };
      try {
        const result = await execute(executionSignal, (progress) =>
          send({ kind: "progress", progress }),
        );
        if (result.kind !== "managed-thread-created") throw new Error("Unexpected creation result");
        send({ kind: "result", result });
      } catch (error) {
        send({
          kind: "failure",
          failure: serviceFailureFrom(error) ?? {
            category: "unavailable",
            message: "The thread service is unavailable.",
          },
        });
      } finally {
        if (!cancellation.signal.aborted) controller.close();
      }
    },
    cancel: () => cancellation.abort(),
  });
  return new Response(body, {
    headers: {
      ...Object.fromEntries(corsHeaders(origin).entries()),
      "content-type": "application/x-ndjson",
      "cache-control": "no-store",
    },
  });
}

function ndjsonResponse(
  frames: ReadonlyArray<CheckoutThreadEventFrame>,
  origin: string | null,
): Response {
  return ndjsonLinesResponse(frames.map(serializeNdjsonFrame).join(""), origin);
}

function ndjsonLinesResponse(
  body: string | ReadableStream<Uint8Array>,
  origin: string | null,
): Response {
  return new Response(body, {
    status: 200,
    headers: {
      ...Object.fromEntries(corsHeaders(origin).entries()),
      "content-type": "application/x-ndjson",
      ...(typeof body === "string" ? {} : { "cache-control": "no-store" }),
    },
  });
}

/**
 * One read of an operation's frames after a cursor, as its caller may see
 * them: at most `MAX_CODE_REPLAY_FRAMES`, with their text beside them. A frame
 * that does not follow the one before it refuses the read, because the caller
 * would grow a reply with a hole in it.
 */
async function readOperationEventBatch(input: {
  readonly service: CheckoutThreadRouteService;
  readonly windowId: WindowId;
  readonly threadId: ThreadId;
  readonly operationId: CodeOperationId;
  readonly afterCursor: number;
  readonly signal: AbortSignal | undefined;
  /** Whether the reader asked for approval answers and sent messages, which older ones refuse. */
  readonly readsNewerFields: boolean;
}): Promise<CodeOperationEventBatch> {
  const { service, windowId, threadId, operationId } = input;
  const frames: CodeOperationEventFrame[] = [];
  let cursor = input.afterCursor;
  const source = service.subscribeOperation?.(
    windowId,
    threadId,
    operationId,
    input.afterCursor,
    input.signal,
  );
  if (source === undefined) {
    throw new CheckoutThreadRouteRejected("Code operation replay is unavailable.", 503);
  }
  for await (const value of source) {
    const frame = decodeCodeOperationEventFrame(value);
    if (
      frame.threadId !== threadId ||
      frame.operationId !== operationId ||
      frame.cursor !== cursor + 1
    ) {
      throw new CheckoutThreadRouteRejected("Operation replay requires a snapshot.", 409);
    }
    cursor = frame.cursor;
    frames.push(frame);
    if (frames.length === MAX_CODE_REPLAY_FRAMES) break;
  }
  const enriched = (await withOperationText(service, windowId, threadId, frames)).map((frame) =>
    withoutMessageRecords(frame, { sentMessages: input.readsNewerFields }),
  );
  const visible = input.readsNewerFields ? enriched : withoutApprovalAnswers(enriched);
  return {
    lines: visible.map(serializeNdjsonFrame),
    cursor,
    ended: frames.some((frame) => codeOperationEventEndsOperation(frame.event)),
  };
}

/** The frames with the text their content references stand for, where it can be read. */
async function withOperationText(
  service: CheckoutThreadRouteService,
  windowId: WindowId,
  threadId: ThreadId,
  frames: ReadonlyArray<CodeOperationEventFrame>,
): Promise<ReadonlyArray<CodeOperationStreamFrame>> {
  const plain = () => frames.map((frame) => decodeCodeOperationStreamFrame(frame));
  if (service.readOperationContents === undefined) return plain();
  const references = new Map<
    string,
    { readonly operationId: CodeOperationId; readonly contentId: CodeEvidenceContentId }
  >();
  for (const frame of frames) {
    // Terminal output rides along the same way: a frame per chunk that each
    // cost the renderer a second round trip made typing feel a beat behind the
    // shell.
    if (frame.event.kind !== "provider-content" && frame.event.kind !== "terminal-output") {
      continue;
    }
    references.set(`${frame.operationId}:${frame.event.content.contentId}`, {
      operationId: frame.operationId,
      contentId: frame.event.content.contentId,
    });
  }
  if (references.size === 0) return plain();
  try {
    const items = [...references.values()];
    const batches = await Promise.all(
      Array.from({ length: Math.ceil(items.length / MAX_CODE_EVIDENCE_BATCH_ITEMS) }, (_, index) =>
        service.readOperationContents?.(windowId, {
          threadId,
          items: items.slice(
            index * MAX_CODE_EVIDENCE_BATCH_ITEMS,
            (index + 1) * MAX_CODE_EVIDENCE_BATCH_ITEMS,
          ),
        }),
      ),
    );
    const text = new Map(
      batches.flatMap((contents) =>
        (contents?.items ?? []).map((item) => [`${item.operationId}:${item.contentId}`, item.text]),
      ),
    );
    return frames.map((frame) => {
      const displayText =
        frame.event.kind === "provider-content" || frame.event.kind === "terminal-output"
          ? text.get(`${frame.operationId}:${frame.event.content.contentId}`)
          : undefined;
      return decodeCodeOperationStreamFrame({
        ...frame,
        ...(displayText === undefined ? {} : { displayText }),
      });
    });
  } catch {
    // The durable reference still lets older clients recover the text through
    // the evidence route when enrichment is unavailable.
    return plain();
  }
}

/**
 * Stream change notices as NDJSON for as long as the client stays connected.
 *
 * Unlike replay, a watch has no last frame, so the body is produced lazily
 * rather than collected first. That also means a failure after the first byte
 * can no longer become a status code: the stream simply ends, and the client
 * reconnects into a fresh authorization rather than being told a half-truth.
 */
function noticeStreamResponse(
  notices: AsyncIterable<CodeFileChangeNotice>,
  signal: AbortSignal,
  origin: string | null,
  onCancel?: () => void,
): Response {
  const encoder = new TextEncoder();
  const iterator = notices[Symbol.asyncIterator]();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        for (;;) {
          if (signal.aborted) {
            controller.close();
            return;
          }
          const next = await iterator.next();
          if (next.done === true) {
            controller.close();
            return;
          }
          const line = serializeNoticeLine(next.value);
          if (line === undefined) continue;
          controller.enqueue(encoder.encode(line));
          return;
        }
      } catch {
        controller.close();
      }
    },
    async cancel() {
      onCancel?.();
      await iterator.return?.(undefined);
    },
  });
  return new Response(body, {
    status: 200,
    headers: {
      ...Object.fromEntries(corsHeaders(origin).entries()),
      "content-type": "application/x-ndjson",
      "cache-control": "no-store",
    },
  });
}

/**
 * One notice as a line, or the same notice reduced to "everything changed"
 * when naming the paths would exceed the line budget. A notice is never
 * dropped for being large: losing it would leave the surface silently stale.
 */
function serializeNoticeLine(notice: CodeFileChangeNotice): string | undefined {
  try {
    const line = `${JSON.stringify(decodeCodeFileChangeNotice(notice))}\n`;
    if (Buffer.byteLength(line, "utf8") <= MAX_CODE_NDJSON_LINE_BYTES) return line;
    const reduced = decodeCodeFileChangeNotice({ ...notice, paths: [], truncated: true });
    return `${JSON.stringify(reduced)}\n`;
  } catch {
    return undefined;
  }
}

/**
 * Stream a terminal's output as NDJSON for as long as the shell runs and the
 * client stays. A frame that cannot be encoded ends the stream rather than
 * being skipped: the client reconnects from the offset of the last frame it
 * got, and a frame skipped here would leave a hole it could not see.
 */
function terminalLiveResponse(
  frames: AsyncIterable<CodeTerminalLiveFrame>,
  signal: AbortSignal,
  origin: string | null,
): Response {
  const encoder = new TextEncoder();
  const iterator = frames[Symbol.asyncIterator]();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        if (signal.aborted) {
          controller.close();
          await iterator.return?.(undefined);
          return;
        }
        const next = await iterator.next();
        if (next.done === true) {
          controller.close();
          return;
        }
        const line = `${JSON.stringify(decodeCodeTerminalLiveFrame(next.value))}\n`;
        if (Buffer.byteLength(line, "utf8") > MAX_CODE_NDJSON_LINE_BYTES) {
          controller.close();
          await iterator.return?.(undefined);
          return;
        }
        controller.enqueue(encoder.encode(line));
      } catch {
        controller.close();
        // The source may be the thing that failed, so letting go of it cannot
        // be allowed to fail the close.
        await Promise.resolve(iterator.return?.(undefined)).catch(() => undefined);
      }
    },
    async cancel() {
      await iterator.return?.(undefined);
    },
  });
  return new Response(body, {
    status: 200,
    headers: {
      ...Object.fromEntries(corsHeaders(origin).entries()),
      "content-type": "application/x-ndjson",
      "cache-control": "no-store",
    },
  });
}

function serializeNdjsonFrame(frame: CheckoutThreadEventFrame | CodeOperationStreamFrame): string {
  const decoded =
    "operationId" in frame
      ? decodeCodeOperationStreamFrame(frame)
      : decodeCheckoutThreadEventFrame(frame);
  const line = `${JSON.stringify(decoded)}\n`;
  if (Buffer.byteLength(line, "utf8") > MAX_CODE_NDJSON_LINE_BYTES) {
    throw new CheckoutThreadRouteRejected("Thread replay frame is too large.", 400);
  }
  return line;
}

function serviceFailureFrom(error: unknown): CheckoutThreadFailure | undefined {
  if (!isRecord(error) || !("failure" in error)) return undefined;
  try {
    return decodeCheckoutThreadFailure(error.failure);
  } catch {
    return undefined;
  }
}

function failureResponse(failure: CheckoutThreadFailure, origin: string | null): Response;
function failureResponse(
  failure: CheckoutThreadFailure,
  status: number,
  origin: string | null,
): Response;
function failureResponse(
  failure: CheckoutThreadFailure,
  statusOrOrigin: number | string | null,
  maybeOrigin?: string | null,
): Response {
  const status =
    typeof statusOrOrigin === "number"
      ? statusOrOrigin
      : failure.category === "unauthorized"
        ? 401
        : failure.category === "stale" || failure.category === "conflict"
          ? 409
          : failure.category === "unavailable" || failure.category === "waiting"
            ? 503
            : failure.category === "disconnected"
              ? 502
              : 400;
  const origin = typeof statusOrOrigin === "number" ? (maybeOrigin ?? null) : statusOrOrigin;
  return jsonResponse(encodeCheckoutFailure(decodeCheckoutThreadFailure(failure)), status, origin);
}

function jsonResponse(
  body: unknown,
  status: number,
  origin: string | null,
  extraHeaders: Record<string, string> = {},
): Response {
  const headers = corsHeaders(origin);
  for (const [name, value] of Object.entries(extraHeaders)) headers.set(name, value);
  return Response.json(body, { status, headers });
}

function isAllowedOrigin(origin: string): boolean {
  if (origin === "file://") return true;
  try {
    const url = new URL(origin);
    return (
      origin === url.origin &&
      url.protocol === "http:" &&
      (url.hostname === "127.0.0.1" || url.hostname === "localhost") &&
      url.username === "" &&
      url.password === "" &&
      url.pathname === "/" &&
      url.search === "" &&
      url.hash === ""
    );
  } catch {
    return false;
  }
}

function corsHeaders(origin: string | null): Headers {
  const headers = new Headers({
    "access-control-allow-methods": METHODS,
    "access-control-allow-headers": HEADERS,
    vary: "Origin",
  });
  if (origin !== null && isAllowedOrigin(origin)) {
    headers.set("access-control-allow-origin", origin);
  }
  return headers;
}

function publicMessage(error: unknown, fallback: string): string {
  return error instanceof CheckoutThreadRouteRejected ? error.message : fallback;
}

const decodeForgeTarget = Schema.decodeUnknownSync(CodeProjectPullRequestForgeTarget, {
  onExcessProperty: "error",
});

/** A switches query that names GitLab, checked as the GitLab merge commands are. */
function decodeGitlabSwitchTarget(value: unknown): GitlabSwitchTarget {
  const target = decodeForgeTarget(value);
  if (target.forge !== "gitlab") throw new Error("Not a GitLab switch target.");
  return { ...target, forge: target.forge };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function refuseRendererAuthoredIdentity(value: unknown): void {
  if (!isRecord(value)) return;
  if (Object.prototype.hasOwnProperty.call(value, "windowId")) {
    throw new CheckoutThreadRouteRejected("Thread requests cannot supply window identity.", 400);
  }
  if (
    Object.prototype.hasOwnProperty.call(value, "owner") ||
    Object.prototype.hasOwnProperty.call(value, "name") ||
    Object.prototype.hasOwnProperty.call(value, "root") ||
    Object.prototype.hasOwnProperty.call(value, "credentials")
  ) {
    throw new CheckoutThreadRouteRejected(
      "Thread requests cannot supply repository identity.",
      400,
    );
  }
}

class CheckoutThreadRouteRejected extends Error {
  override readonly name = "CheckoutThreadRouteRejected";

  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

const AUTOMATIC_MODEL_LOCAL_ONLY =
  "The model for automatic calls is chosen in the Octant window on this host.";
const FULL_ACCESS_LOCAL_ONLY = "Full access is chosen in the Octant window on this host.";
const FULL_ACCESS_RUN_FLAG_PERSON_ONLY =
  "The per-run Full access flag is set by the person on `octant agent` on this host.";

function raisesToFullAccess(command: CheckoutThreadCommand): boolean {
  switch (command.kind) {
    case THREAD_COMMAND.checkout.changeAccess:
    case THREAD_COMMAND.checkout.createManaged:
      return command.executionPolicy === "full-access";
    case THREAD_COMMAND.checkout.create:
      return command.thread.executionPolicy === "full-access";
    case THREAD_COMMAND.checkout.updateSettings:
      return command.defaultExecutionPolicy === "full-access";
    default:
      return false;
  }
}

const STRICT_LOCAL_ONLY =
  "Strict is turned off in the Octant window on this host or on a device you paired.";

/**
 * Whether a command could turn Strict off for a thread or as the default:
 * an explicit off, or a thread returned to defaults that may be off. A
 * hub-introduced device may turn Strict on, never off, as it may lower a
 * thread's level but never raise it.
 */
function loosensStrict(command: CheckoutThreadCommand): boolean {
  switch (command.kind) {
    case THREAD_COMMAND.checkout.changeAccess:
      return command.strict === false || command.strict === null;
    case THREAD_COMMAND.checkout.create:
      return command.thread.strict === false;
    case THREAD_COMMAND.checkout.updateSettings:
      return command.defaultStrict === false;
    default:
      return false;
  }
}

const ACCOUNT_MOVE_PERSON_ONLY =
  "Move a thread to another account at a window or on a device you paired.";
