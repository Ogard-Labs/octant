import type { CoordinatorScopeOrigin } from "@octant/contracts/code-operation-events";
import { THREAD_ROUTE, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { THREAD_RESPONSE_MESSAGES } from "@octant/contracts/thread-responses";
import { askedInWindow, type ThreadModelRule } from "../threadModelRule";
import { ProjectGithubLoginUnavailable } from "../github/projectGithubLaunch";
import {
  cleanedUpWorktreeSentence,
  type CleanedUpWorktreeStanding,
} from "@octant/domain/code-worktree-cleanup-policy";
import { messageSenderAfterEdit } from "@octant/domain/message-sender-policy";
import { recordedTrackerMentions } from "@octant/domain/tracker-mention-policy";
import { STOPPED_BY_ANOTHER } from "@octant/domain/turn-outcome-words";
import { MESSAGE_SENDER_UNRECORDED, recordableSender } from "../messageSender/messageSender";
import type { CodeProviderTurnRecordedState } from "./codeProviderTurnRecordedState";
import { BACKGROUND_FETCH_TIME_LIMIT_MS } from "@octant/domain/code-checkout-fetch-policy";
import { parseGithubRemote } from "@octant/domain/github-remote-identity";
import type { ApprovalAnswerOffers, EventActor, ProviderDriverKind } from "@octant/contracts";
import {
  decodeCodeChangesSinceMessageResult,
  MAX_CHANGES_SINCE_MESSAGE_BYTES,
  type CodeChangesSinceMessageQuery,
  type CodeChangesSinceMessageResult,
} from "@octant/contracts/code-changes-since-message";
import type { CodeOperationEventAuthor, CodeStopRequester } from "./codeOperationEventStore";
import type { ConnectorHistoryHandoffSource } from "../extensions/connectorHistoryHandoff";
import {
  attachedFilesMessage,
  partitionAttachedFiles,
  SERVER_PROJECT_FILE_ATTACHMENT_REFUSAL,
  type AttachedFileByPath,
} from "../attachments/attachedFiles";
import type {
  createProductFeedbackTurnPort,
  ProductFeedbackClaimDecision,
  ProductFeedbackTakeResult,
} from "../browser/productFeedbackTurnPort";
import { requiresLiveCodeReviewAuthority } from "./codeReviewAuthority";
import {
  comparedSideUnchanged,
  retainedReviewTarget,
  reviewFindingAnchorDigest,
  reviewFindingLabel,
  boundReviewText,
  type RetainedCodeReview,
} from "./codeReviewComparison";
import type {
  RecordExternalContentIngestionInput,
  ExternalContentIngestionResult,
} from "../context/externalContentIngestionStore";
import { frameExternalContentForModel } from "../context/externalContentFraming";
import {
  MAX_CODE_OPERATION_PATHS,
  MAX_CODE_SECRET_ANSWER_LENGTH,
  type AutomationRunReference,
  type CodeGitOperationId,
  type CodeRelativePath,
  type CodeReviewTarget,
  type CodeReviewRevision,
  type CodeReviewFindingAssessment,
  type CodeReviewFindingReference,
  type CodeReviewCorrectionPrepared,
  type CheckoutTurnReviewPreview,
  type CheckoutTurnReviewCapture,
  type ThreadDeliveryMark,
  personalSignInRefusals,
  type ProviderSignInFacts,
} from "@octant/contracts";
import {
  SIDE_CHAT_RETURN_UNAVAILABLE,
  type SideChatReturnResolver,
} from "../folderless/sideChatReturn";
import type { GitCommitCheck, GitRewindCheck, GitService } from "./gitService";
import {
  coveredAgentResultDeliveryMembers,
  validateAgentResultDelivery,
} from "../agentRun/agentResultDeliveryBatch";
import {
  SIDE_TASK_REPORT_MARK_REFUSAL,
  type SideTaskReportAdmission,
} from "../sideTasks/sideTaskReports";
import {
  HELPER_QUESTION_MARK_REFUSAL,
  hostOnlyDelivery,
  markCarries,
  markHelperQuestionsRead,
  type HelperQuestionAdmission,
} from "../agentRun/hostOnlyDelivery";
import type { SelectedExtensionResolver } from "../extensions/selectedExtensions";
import type { AppManagedToolSet } from "../providers/appManagedToolSet";
import type { TurnImage, TurnImagesDescription } from "../harness/imageDescription";
import { chooseThreadTerminalFolder } from "./codeTerminalFolder";
import { previewRewindFiles, rewindStateToken } from "./codeRewindFiles";
import { sameCheckpoint } from "./codeRestorePoint";
import { chooseCodeRewindFilePoint } from "./codeForkPoint";
import { turnChangedFiles } from "./checkoutTurnChangedFiles";
import { createHash, randomUUID } from "node:crypto";
import { isBrowserUseSelection } from "@octant/plugin-host/browser-use";
import { isComputerUseSelection } from "@octant/plugin-host/computer-use";
import {
  decodeCodeCheckoutHead,
  decodeCodeOperationCommand,
  decodeCodeOperationId,
  decodeCodeOperationResult,
  decodeCodeRepositoryTestStatus,
  type CodeApprovalEffect,
  type CheckoutAttachmentId,
  type CheckoutAttachmentReference,
  type CodeApprovalId,
  type CodeCheckoutId,
  type CodeCheckpoint,
  type CodeCheckoutIdentity,
  type CheckoutConversationTurn,
  type CodeRewindFilesUnavailableDetail,
  type CodeRewindFilesUnavailableReason,
  type CodeEvidenceReference,
  type CodeEvidenceContentId,
  type CheckoutThreadFailure,
  type CodeGitDraftReview,
  type CodeOperationFailure,
  type CodeOperationEvent,
  type CodeOperationEventFrame,
  type CodeOperationCommand,
  type CodeOperationId,
  type CodeOperationResult,
  type CodePullRequestLineNotesSource,
  type CodeTerminalId,
  type CodeTerminalLiveFrame,
  type CodeTerminalLiveRequest,
  type TerminalBrowserGrantOutcome,
  type CodeRepositoryTestDefinition,
  type CodeRepositoryTestRun,
  type CodeRepositoryTestStatus,
  type CodeRepositoryTestWait,
  type CodeReviewDiffAnchor,
  type CodeReviewFinding,
  type ThreadWithCheckout,
  type CheckoutRuntimeRemoteStep,
  type CheckoutRuntimeWorkKind,
  type CheckoutRuntimeWork,
  type ThreadId,
  type AgentRun,
  type AgentRunId,
  type MentionableThreadId,
  type MessageSender,
  type PendingApprovalSubject,
  type PendingRequest,
  type ProjectAccessLimit,
  type ProjectId,
  type ScaffoldEntry,
  type ScaffoldRun,
  type ProviderAttachmentInput,
  type ProviderContextBlock,
  type UtcTimestamp,
  type WindowId,
  type CodeMergeStandingSource,
  type Questionnaire,
} from "@octant/contracts";
import type { FramedExternalContent } from "../context/externalContentFraming";
import {
  composeCodeProfileContext,
  type CheckoutTurnSentContext,
  type ComposedCodeProfileContext,
} from "./checkoutTurnContext";
import {
  checkoutWriters,
  rootsOverlap,
  turnFolders,
  turnFoldersOverlap,
} from "./checkoutTurnOwnership";
import type { CodeProfileSkillResolver } from "./codeProfileSkillResolver";
import {
  authorizeCodeOperation,
  clampTurnAccessPosture,
  codeOperationReachScope,
  inPlaceRestoreRefusalText,
  mayWriteToRepository,
  threadReachesCheckout,
  type CodeCheckoutReachScope,
  type CodeOperation,
} from "@octant/domain/checkout-thread-policy";
import {
  hostProviderTurnRefusal,
  providerHoldsLevelWithoutSandbox,
  accessWithinProjectLimit,
} from "@octant/domain/guardrail-policy";
import { isRoutineHostScope, ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import { scopeOriginUnder } from "../turnScope";
import type {
  CodeOperationObservation,
  CodeOperationObservedRecord,
} from "./codeOperationObservation";
import {
  coordinatorTurnPosture,
  decideRunMerge,
  describedImageText,
  directorOf,
  FILE_MENTION_UNREADABLE_CONTEXT,
  runMergeRefusalText,
  THREAD_MENTION_UNREADABLE_CONTEXT,
} from "@octant/domain";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import {
  decidePullRequestComment,
  decidePushBranch,
  decideRemotePullRequestMerge,
  type PushBranchRefusal,
  type RequiredChecksState,
} from "@octant/domain/code-pull-request-action-policy";
import {
  checkoutRuntimeWorkPlan,
  pullRequestCommentDigest,
  type CheckoutRuntimeWorkUnitId,
} from "./checkoutRuntimeWorkRecorder";
import type { PullRequestLinkRecord } from "@octant/domain/pull-request-identity-policy";
import {
  splitRepositoryName,
  type PullRequestLinkObservationResult,
  type PullRequestLinkReader,
  type PullRequestLinkRecorder,
} from "./pullRequestLinkService";
import { LINUX_BUBBLEWRAP_MISSING_NOTICE } from "../process/linuxConfinement";
import { ProcessConfinementError } from "../process/seatbeltProfile";
import type { TerminalBrowserGrantService } from "./terminalBrowserGrantService";
import type { TerminalLauncher, TerminalObserveOptions } from "./terminalService";
import { liveFramesOf } from "./terminalLiveFrames";
import type { CheckoutAttachmentStore } from "./checkoutAttachmentStore";
import type { CodeApprovalValidationPort } from "./codeOperationApprovalStore";
import { RepositoryTestRuns, type RepositoryTestPassedListener } from "./repositoryTestRuns";
import { ReviewFindingServiceError } from "./reviewFindingService";
import type { ProjectForgeChoices } from "./standingMergeAllowance";
import {
  gitlabRefusalOf,
  type GitlabAgentRefusal,
  type GitlabAgentWrite,
  type GitlabCommentClaim,
  type GitlabMergeRequestActions,
} from "./gitlabMergeRequestActions";

import {
  ServerTerminalRefusalError,
  type ServerTerminalLogin,
  type ServerTerminalRefusal,
} from "../serverProjects/serverTerminal";
import type { ProviderTerminalLaunch } from "../providers/providerTerminal";
import { RUNNING_PROGRAM_SETTLE_MS } from "./runningProgramWatch";
import { turnHoldsSandboxPolicy } from "../process/sandboxRuntimePolicy";
import {
  importedThreadContinuationMessage,
  type ImportedThreadContinuation,
} from "./importedCodeWorktree";
import type {
  ForgePullRequestActionResult,
  ForgePullRequestIdentityRequest,
  ForgePullRequestMergeResult,
  ForgePullRequestOwnCommentsResult,
  ForgePullRequestSummaryResult,
} from "./forgePullRequestPorts";
import type { ProviderRuntimeScratch } from "@octant/provider-sdk/driver";
import type { ThreadRuntimeScratch } from "../providers/providerRuntimeScratch";
import type { ComposerPromptAdmit } from "../composer/composerPromptAdmission";

type Awaitable<T> = T | Promise<T>;

/** What a turn's start records about the images Sees images described. */
type DescribedStartImages = NonNullable<
  Extract<CodeOperationEvent, { readonly kind: "conversation-turn-started" }>["describedImages"]
>;

/**
 * Why a thread whose checkout is a folder on another machine runs nothing: a
 * build that could run threads there left it, and this host cannot.
 */
const REMOTE_FOLDER_UNAVAILABLE =
  "This thread's checkout is a folder on a remote machine, which Octant no longer supports.";

/**
 * The operations a server Project's thread runs: its turns, whose tools act
 * on the server, and its terminals, which are logins there.
 */
const SERVER_THREAD_OPERATIONS: ReadonlySet<CodeOperationCommand["kind"]> = new Set([
  "prepare-review-target",
  "observe-turn-review",
  "list-review-findings",
  "prepare-review-correction",
  "create-review-finding",
  "update-review-finding",
  // A server thread takes no checkpoints, so it rewinds its conversation
  // only; the files part refuses with the reason.
  "preview-code-rewind",
  THREAD_COMMAND.checkout.rewind,
  "start-provider-turn",
  "answer-provider-input",
  "answer-provider-approval",
  "cancel-provider-turn",
  "start-terminal",
  "attach-terminal",
  "write-terminal",
  "resize-terminal",
  "stop-terminal",
]);
/**
 * The Git panel's operations, which a server thread runs with Git on its
 * server. Run review, merge, and checkpoints stay refused: each reads or
 * writes a scratch place of this host. A drafted message stays refused too:
 * its model session is opened with the checkout as its folder, which here
 * would name a server path as a folder of this host.
 */
const SERVER_GIT_OPERATIONS: ReadonlySet<CodeOperationCommand["kind"]> = new Set([
  "observe-git",
  "stage-git",
  "unstage-git",
  "discard-git-changes",
  "commit-git",
  "push-git",
]);
/** The Tests panel's operations, which a server thread runs on its server. */
const SERVER_TEST_OPERATIONS: ReadonlySet<CodeOperationCommand["kind"]> = new Set([
  "run-repository-test",
  "cancel-repository-test",
]);
const REWIND_WHILE_TURN_RUNS =
  "A turn is running in this thread. Wait for it to finish or stop it, then rewind.";
const RESTORE_POINT_FROM_ANOTHER_CHECKOUT =
  "That restore point was recorded in another checkout, so it cannot be restored here. Nothing changed.";
const RESTORE_POINTS_UNREADABLE =
  "This thread's restore points could not be read, so nothing was restored. Try again.";
/** Why a rewind's files cannot be put back, in the words the person reads. */
const REWIND_FILES_UNAVAILABLE: Readonly<Record<CodeRewindFilesUnavailableReason, string>> = {
  "server-project":
    "A thread in a Project on a server takes no checkpoints, so only its conversation can be rewound. Git on the server is the way back for files.",
  plan: "This thread has Plan access, which changes no files, so only its conversation can be rewound.",
  unrecorded:
    "A turn after this point changed files without a recorded checkpoint, so the files cannot be put back. Rewind the conversation only.",
  unreadable: "The checkout could not be read, so the files cannot be put back. Try again.",
};
const REWIND_FILES_FROM_OTHER_CHECKOUT =
  "This point was recorded in another checkout, so its files cannot be put back here. Rewind the conversation only.";
const REWIND_FILES_WORKTREE_SET =
  "This thread uses a multi-repository worktree set. Restoring only one repository would mix changes across repositories, so only the conversation can be rewound.";
/**
 * Pull request operations, which a server thread runs with this host's `gh`
 * by repository and branch name alone. Only the GitHub remote check reads
 * the checkout, and it reads it with Git on the server; no server path is
 * handed to a process of this host.
 */
const SERVER_PULL_REQUEST_OPERATIONS: ReadonlySet<CodeOperationCommand["kind"]> = new Set([
  "create-pull-request",
  "update-pull-request",
  "comment-pull-request",
  "merge-pull-request",
  "observe-pull-request",
]);
/**
 * Steps that change something on a remote and cannot be taken back: one run
 * per operation id, however many times it is submitted at once.
 */
const REMOTE_STEP_OPERATIONS: ReadonlySet<CodeOperationCommand["kind"]> = new Set([
  "push-git",
  "create-pull-request",
  "update-pull-request",
  "comment-pull-request",
  "merge-pull-request",
]);
function samePullRequest(
  left: ForgePullRequestIdentityRequest,
  right: ForgePullRequestIdentityRequest,
): boolean {
  return (
    left.host === right.host &&
    left.owner === right.owner &&
    left.name === right.name &&
    left.number === right.number
  );
}

/** The repository and number a forge call names a located pull request by. */
function pullRequestTargetOf(
  pullRequest: CodeOperationPullRequestIdentity,
  host: string,
): ForgePullRequestIdentityRequest | undefined {
  const [owner, name] = pullRequest.baseRepository.split("/");
  return owner === undefined || name === undefined
    ? undefined
    : { host, owner, name, number: pullRequest.number };
}
const SERVER_OPERATION_UNAVAILABLE =
  "This is not available for a Project on a server yet. Ask the thread to do it there, or use a terminal on the server.";
const PROVIDER_TERMINAL_PERSON_ONLY =
  "Only the person can open or type into a provider terminal, from their own window or a device they paired.";

/** `opened` is what an operation needs; `browsed` only lists what waits there. */
export type CodeProjectReach = "opened" | "browsed";

export interface CodeOperationAuthorityPort {
  readonly currentProjectAccess?: (
    windowId: WindowId,
    projectId: ThreadWithCheckout["projectId"],
  ) => boolean;
  readonly readThread: (
    threadId: CodeOperationCommand["threadId"],
  ) => ThreadWithCheckout | undefined;
  /** A pending or completed move holds writes while its owner can still read retained history. */
  readonly readHistoryThread?: CodeOperationAuthorityPort["readThread"];
  readonly effectiveThread?: (windowId: WindowId, thread: ThreadWithCheckout) => ThreadWithCheckout;
  readonly readCheckout: (
    checkoutId: Extract<CodeOperationCommand, { readonly checkoutId: unknown }>["checkoutId"],
  ) => CodeCheckoutIdentity | undefined;
  readonly canAccessProject: (
    windowId: WindowId,
    projectId: ThreadWithCheckout["projectId"],
  ) => Awaitable<boolean>;
  /** Navigation reach: what a list may name. It never grants an operation. */
  readonly canBrowseProject?: (projectId: ThreadWithCheckout["projectId"]) => boolean;
  /** Where a managed worktree's cleanup stands, when the host removed its folder. */
  readonly cleanedUpWorktree?: (
    checkout: CodeCheckoutIdentity,
  ) => Promise<CleanedUpWorktreeStanding | undefined>;
  /**
   * Keeps the running request's principal for live Project rechecks during
   * a queued comparison, restore or held stream. Each call checks access afresh.
   */
  readonly retainProjectAccess?: (
    windowId: WindowId,
  ) => ((projectId: ThreadWithCheckout["projectId"]) => boolean) | undefined;
  readonly approvalContextDigest?: (
    windowId: WindowId,
    command: CodeOperationCommand,
    thread: ThreadWithCheckout,
    checkout: CodeCheckoutIdentity,
  ) => Awaitable<string | undefined>;
  /**
   * `signal`, when given, stops the probe: its repository reads are killed and
   * it answers nothing once aborted. Absent, the probe runs to its answer.
   */
  readonly resolveCheckoutRoot: (
    windowId: WindowId,
    thread: ThreadWithCheckout,
    checkout: CodeCheckoutIdentity,
    signal?: AbortSignal,
  ) => Awaitable<
    | Readonly<{
        checkoutRoot: string;
        /** Host-only physical directory identity; never persisted or supplied by a provider. */
        rootIdentity?: { readonly device: string; readonly inode: string };
        rootCurrent?: () => boolean;
        workingDirectory?: string;
        /** The Project's extra folders, by absolute path. */
        extraFolders?: ReadonlyArray<string>;
        shell: string;
        credentialReferences: readonly {
          readonly environmentName: string;
          readonly reference: string;
        }[];
        environment: Readonly<Record<string, string | undefined>>;
      }>
    | undefined
  >;
}

export interface CodeOperationEvidencePort {
  readonly put: (
    content: string,
    metadata?: { readonly truncated?: boolean; readonly sentFor?: ThreadId },
  ) => CodeEvidenceReference;
  readonly read?: (reference: CodeEvidenceReference) => Awaitable<string | undefined>;
  /**
   * The same content read without yielding, for a step that nothing may run
   * between. Absent, a turn's start records no pull request or issue mention.
   */
  readonly readNow?: (reference: CodeEvidenceReference) => string | undefined;
}

export type CodeOperationReplay =
  | {
      readonly status: "ok";
      readonly frames: ReadonlyArray<CodeOperationEventFrame>;
      readonly nextCursor: number;
    }
  | {
      readonly status: "snapshot-required";
      readonly reason:
        | "gap"
        | "identity-mismatch"
        | "invalid-frame"
        | "cursor-ahead"
        | "scan-limit";
    };

/**
 * How long an operation-events read with nothing to answer waits for the next
 * frame before it answers empty. It stays well inside the shortest channel a
 * read travels: the 8-second link between two computers and a paired computer's
 * 30-second request channel.
 */
export const CODE_OPERATION_READ_WAIT_MS = 5_000;

export interface CodeOperationEventPort {
  readonly reviewSource?: (
    threadId: ThreadId,
    operationId: CodeOperationId,
  ) =>
    | Pick<
        CheckoutConversationTurn,
        "operationId" | "checkoutId" | "checkpoint" | "status" | "reviewPreview"
      >
    | undefined;
  readonly append: (input: {
    readonly threadId: ThreadId;
    readonly operationId: CodeOperationId;
    readonly expectedCursor: number;
    readonly event: CodeOperationEvent;
    readonly journaledAs?: CodeOperationEventAuthor;
  }) => void;
  /**
   * Names `actor` (the host when undefined) on what this request journals for
   * the operation until the returned release; absent, the port's own actor.
   */
  readonly actingFor?: (operationId: CodeOperationId, actor: EventActor | undefined) => () => void;
  readonly replay: (input: {
    readonly threadId: ThreadId;
    readonly operationId: CodeOperationId;
    readonly afterCursor: number;
    readonly limit: number;
  }) => CodeOperationReplay;
  /**
   * Every frame of one operation in journal order, read by its id alone.
   * `read-failed` when any row cannot be read whole.
   */
  readonly replayOperation?: (
    operationId: CodeOperationId,
  ) =>
    | { readonly status: "ok"; readonly frames: ReadonlyArray<CodeOperationEventFrame> }
    | { readonly status: "read-failed" };
  /** Resolves on the operation's next frame, on `signal`, or after `withinMs`. */
  readonly waitForFrame?: (
    operationId: CodeOperationId,
    signal: AbortSignal,
    withinMs: number,
  ) => Promise<void>;
  /**
   * The operation of the thread's newest turn, read from its newest
   * `conversation-turn-started` row alone, so a thread too long for
   * `historyForThread` still finds the turn a restart cut off.
   */
  readonly latestTurnOperation?: (threadId: ThreadId) => CodeOperationId | undefined;
  /**
   * Every operation result this thread has journaled, in journal order. A host
   * that cannot read the whole stream answers `rebuild-required`, and the
   * callers that project a single newest result fail closed rather than
   * reporting a truncated history as the whole one.
   */
  readonly historyForThread: (threadId: ThreadId) =>
    | {
        readonly status: "ok";
        readonly frames: ReadonlyArray<CodeOperationEventFrame>;
      }
    | { readonly status: "rebuild-required" };
  /**
   * The thread's history reduced to the frames its latest facts come from
   * (`summarizeThreadHistory`), refused exactly where `historyForThread` is.
   * The newest repository test result is one of those facts.
   */
  readonly summaryForThread: (threadId: ThreadId) =>
    | {
        readonly status: "ok";
        readonly frames: ReadonlyArray<CodeOperationEventFrame>;
      }
    | { readonly status: "rebuild-required" };
}

export class CodeOperationSnapshotRequiredError extends Error {
  override readonly name = "CodeOperationSnapshotRequiredError";
  readonly failure: CheckoutThreadFailure = {
    category: "stale",
    message: "Operation replay requires a snapshot.",
  };

  constructor(
    readonly reason: Extract<
      CodeOperationReplay,
      { readonly status: "snapshot-required" }
    >["reason"],
  ) {
    super("Operation snapshot is required.");
  }
}

export class CodeOperationServiceError extends Error {
  override readonly name = "CodeOperationServiceError";

  constructor(readonly category: "invalid" | "unauthorized" | "unavailable") {
    super(`Operation is ${category}.`);
  }
}

export interface CodeOperationTerminalPort {
  readonly launch: (input: {
    readonly terminalId: string;
    readonly shell: string;
    readonly cwd: string;
    /** Authority this shell's persisted state belongs to; see TerminalLaunchInput. */
    readonly projectId?: ProjectId;
    readonly stateScope: string;
    readonly columns: number;
    readonly rows: number;
    readonly credentialReferences: readonly {
      readonly environmentName: string;
      readonly reference: string;
    }[];
    readonly launcher?: TerminalLauncher;
    readonly executionPolicy?: ThreadWithCheckout["executionPolicy"];
    /** The thread's resolved Strict value, passed on a host without Octant's sandbox. */
    readonly strict?: boolean;
    /** What the shell runs instead of opening interactively: a provider terminal's program. */
    readonly command?: string;
    /** Variables beyond the terminal's own: a provider terminal's account environment. */
    readonly environment?: Readonly<Record<string, string>>;
  }) => Promise<CodeOperationTerminalSnapshot>;
  readonly attach: (terminalId: string) => CodeOperationTerminalSnapshot;
  /** The shell a terminal started in, and an agent's command still running in it. */
  readonly agentCommand?: (terminalId: string) => {
    readonly shell?: string;
    readonly pending?: string;
    readonly interrupted?: boolean;
    readonly shellAtPrompt?: boolean;
  };
  readonly noteAgentCommand?: (terminalId: string, pending: string | undefined) => void;
  readonly noteAgentInterrupt?: (terminalId: string) => void;
  readonly observe?: (
    terminalId: string,
    listener: (emission: TerminalOutputEmission) => void,
    options?: TerminalObserveOptions,
  ) => () => void;
  /**
   * What the terminal printed after an absolute offset, without disturbing any
   * observer. The live path starts from it, so catching a window up and
   * observing from where that answer ended are one step with nothing between.
   */
  readonly readSince?: (
    terminalId: string,
    afterCharacters: number,
    options?: { readonly replayLines?: number },
  ) => {
    readonly text: string;
    readonly replace: boolean;
    readonly characters: number;
    readonly snapshot: CodeOperationTerminalSnapshot;
  };
  readonly write: (terminalId: string, data: string) => void;
  readonly resize: (terminalId: string, columns: number, rows: number) => void;
  readonly terminate: (terminalId: string) => Promise<CodeOperationTerminalSnapshot>;
  /** The program running in place of the shell, for a window following the terminal live. */
  readonly runningProgram?: (terminalId: string) => string | undefined;
  /** The same, read once first when no window read it lately; see `TerminalService`. */
  readonly settledRunningProgram?: (
    terminalId: string,
    withinMs: number,
  ) => Promise<string | undefined>;
}

export interface CodeOperationTerminalSnapshot {
  readonly terminalId: string;
  readonly status: "running" | "exited" | "interrupted";
  readonly exitCode?: number;
  readonly transcript: {
    readonly chunks: readonly string[];
    readonly truncated: boolean;
    readonly characters: number;
  };
}

interface TerminalOutputEmission {
  readonly text: string;
  readonly replace: boolean;
  /** Absolute offset one past the last character this emission accounts for. */
  readonly characters: number;
  readonly snapshot: CodeOperationTerminalSnapshot;
}

/**
 * One surface following a terminal, and how far its journal has been written.
 *
 * A terminal can be open in more than one place at once — a workspace tab and
 * a pinned card are two windows onto the same shell — and each of them reads
 * its own operation, so each needs its own cursor.
 */
interface TerminalOutputReader {
  readonly operationId: CodeOperationId;
  nextCursor: number;
  /**
   * When this reader last read its operation. A surface that has gone — closed,
   * unpinned, or taken down with its window — stops reading but cannot say so,
   * so reading is the only honest evidence that anyone is still there.
   */
  lastReadTick: number;
  lastTerminalStatus?: CodeOperationTerminalSnapshot["status"];
  lastExitCode?: number;
}

/**
 * How many surfaces may follow one terminal at once.
 *
 * Comfortably above the surfaces a person opens on one shell, and low enough
 * that readers left behind by a surface that never said goodbye are collected
 * instead of accumulating for as long as the shell lives.
 */
const MAX_TERMINAL_READERS = 4;

/**
 * One frame, the interval the live path coalesces over. The record path keeps
 * its own, slower window (see the terminal service), so this number sets how
 * late a window sees output and has no effect on what is written to the store.
 */
const LIVE_TERMINAL_WINDOW_MS = 16;

/**
 * The most characters one publish carries to a live reader before it is sent
 * the transcript's tail instead. Characters, not bytes: the frames made from a
 * publish are split by encoded size afterwards.
 */
const MAX_LIVE_TERMINAL_PUBLISH_CHARACTERS = 64 * 1024;

/** Frames a slow reader may fall behind before it is resynchronised instead. */
const MAX_LIVE_TERMINAL_FRAMES_QUEUED = 8;

/** Live streams one terminal, and one window, may hold open at once. */
const MAX_LIVE_TERMINAL_STREAMS_PER_TERMINAL = 4;
const MAX_LIVE_TERMINAL_STREAMS_PER_WINDOW = 16;

/** How often an open live stream proves its window may still read the terminal. */
const LIVE_TERMINAL_RECHECK_MS = 1_000;

/** One open live output stream, registered from the moment it is asked for. */
interface LiveTerminalStream {
  readonly controller: AbortController;
  readonly terminalId: string;
  readonly operationId: string | undefined;
  /** Ends the stream now, whether or not its reader is pulling. */
  end: () => void;
}

interface TerminalOwner {
  readonly windowId: string;
  readonly threadId: string;
  readonly checkoutId: string;
  /** Every surface currently following this terminal, keyed by its operation. */
  readonly readers: Map<string, TerminalOutputReader>;
  /**
   * Set while the confined launch is in flight. A terminal that is starting
   * is terminal truth, not a miss: commands for it wait on this rather than
   * failing against a process that is already on its way.
   */
  starting?: Promise<CodeOperationTerminalSnapshot>;
  removeOutputListener?: () => void;
  /** How far the surface has already been caught up by the snapshot it was sent. */
  outputBaseline?: number;
  /**
   * Where the journal's observer had reached, as the terminal's own offset. A
   * surface joining without a snapshot of its own re-arms from here; from the
   * launch it would journal everything printed since a second time.
   */
  journaledCharacters?: number;
  /** The shell runs the thread's provider's own program; only the person types into it. */
  readonly providerProgram?: true;
  /** The extra folder a restart started the shell in; absent for the working directory. */
  readonly startedIn?: string;
}

export type CodeOperationServerTestPort = CodeOperationRepositoryTestPort & {
  /** The folder's checked-out commit on the server, or undefined when it has none or cannot be reached. */
  readonly head: (signal?: AbortSignal) => Promise<string | undefined>;
};

export interface CodeOperationRepositoryTestPort {
  /**
   * The definitions this checkout offers, as the server derived them. A run is
   * authorized against this list, so the port must answer for the exact
   * checkout root the run would execute in.
   */
  readonly discover: (input: {
    readonly checkoutId: string;
    readonly rootPath: string;
    /** The Project, whose extra folders offer tests of their own. */
    readonly projectId?: string;
    readonly signal?: AbortSignal;
  }) => Promise<ReadonlyArray<CodeRepositoryTestDefinition>>;
  readonly run: (input: {
    readonly runId: string;
    readonly projectId?: string;
    readonly definition: Extract<
      CodeOperationCommand,
      { readonly kind: "run-repository-test" }
    >["definition"];
    readonly threadId: ThreadId;
    readonly checkoutId: ThreadWithCheckout["checkoutId"];
    readonly checkoutRevision: string;
    readonly executionPolicy: ThreadWithCheckout["executionPolicy"];
    readonly checkoutRoot: string;
    readonly environment: Readonly<Record<string, string | undefined>>;
    /** The thread's resolved Strict value, passed on a host without Octant's sandbox. */
    readonly strict?: boolean;
    readonly signal: AbortSignal;
    /** Told what holds the run before its command starts, and `undefined` when it starts. */
    readonly onWaiting?: (waitingFor: CodeRepositoryTestWait | undefined) => void;
  }) => Promise<CodeRepositoryTestRun>;
}

/**
 * The curated scaffolds this host offers, and the one gesture that runs one.
 *
 * A host without this port has no scaffolds: the operation is refused rather
 * than run against a catalog nobody published.
 */
export interface CodeOperationScaffoldPort {
  readonly entry: (scaffoldId: string) => ScaffoldEntry | undefined;
  readonly run: (input: {
    readonly runId: string;
    readonly entry: ScaffoldEntry;
    readonly directoryName: string;
    readonly threadId: ThreadId;
    readonly checkoutId: ThreadWithCheckout["checkoutId"];
    readonly executionPolicy: ThreadWithCheckout["executionPolicy"];
    readonly checkoutRoot: string;
    readonly strict?: boolean;
  }) => Promise<
    | { readonly status: "ran"; readonly run: ScaffoldRun }
    | { readonly status: "refused"; readonly message: string }
  >;
}

export interface CodeOperationGitPort {
  /** Absent on a host that cannot read a remote; a lost push then stays unconfirmed. */
  readonly remoteHead?: GitService["remoteHead"];
  readonly prepareHunks?: GitService["prepareHunks"];
  readonly applyHunks?: GitService["applyHunks"];
  readonly observe: (input: {
    readonly checkoutRoot: string;
    readonly maxDiffBytes: number;
    readonly diffPaths?: ReadonlyArray<CodeRelativePath>;
    readonly ignoreWhitespace?: boolean;
    readonly untrackedFiles?: "all";
  }) => Promise<{
    readonly status: "ready" | "unavailable" | "failed";
    readonly head?: {
      readonly kind: "branch" | "detached" | "unborn";
      readonly name?: string;
      readonly oid?: string;
    };
    readonly stateToken?: string;
    readonly statusEntries?: readonly {
      readonly path: string;
      readonly originalPath?: string | undefined;
      readonly index: string;
      readonly worktree: string;
    }[];
    readonly changedPaths?: readonly string[];
    readonly insertions?: number;
    readonly deletions?: number;
    readonly diff?: string;
    readonly diffTruncated?: boolean;
    readonly remotes?: readonly {
      readonly name: string;
      readonly fetch: { readonly kind: "network" | "local"; readonly url?: string };
      readonly push: { readonly kind: "network" | "local"; readonly url?: string };
    }[];
    readonly upstream?: { readonly remote: string; readonly mergeRef: string } | null;
    readonly worktrees?: readonly {
      readonly checkoutId: string;
      readonly head: {
        readonly kind: "branch" | "detached" | "unborn";
        readonly name?: string;
        readonly oid?: string;
      };
      readonly state: "active" | "locked" | "prunable" | "unavailable";
    }[];
  }>;
  readonly observeRemotes?: (input: { readonly checkoutRoot: string }) => Promise<
    | readonly {
        readonly name: string;
        readonly fetch: { readonly kind: "network" | "local"; readonly url?: string };
        readonly push: { readonly kind: "network" | "local"; readonly url?: string };
      }[]
    | undefined
  >;
  readonly stage: (input: {
    readonly checkoutId: string;
    readonly checkoutRoot: string;
    readonly paths: readonly string[];
    readonly expectedStateToken: string;
    readonly executionPolicy: ThreadWithCheckout["executionPolicy"];
    readonly current?: () => boolean;
  }) => Promise<GitMutationOutcome>;
  readonly unstage: (input: {
    readonly checkoutId: string;
    readonly checkoutRoot: string;
    readonly paths: readonly string[];
    readonly expectedStateToken: string;
    readonly executionPolicy: ThreadWithCheckout["executionPolicy"];
    readonly current?: () => boolean;
  }) => Promise<GitMutationOutcome>;
  readonly discard: (input: {
    readonly checkoutId: string;
    readonly checkoutRoot: string;
    readonly paths: readonly string[];
    readonly expectedStateToken: string;
    readonly executionPolicy: ThreadWithCheckout["executionPolicy"];
    readonly current?: () => boolean;
  }) => Promise<GitMutationOutcome>;
  readonly commit: (input: {
    readonly beforeCommit?: GitCommitCheck;
    readonly checkoutId: string;
    readonly checkoutRoot: string;
    readonly message: string;
    readonly expectedStateToken: string;
    readonly stagedSummary: readonly {
      readonly path: string;
      readonly originalPath?: string | undefined;
      readonly index: string;
      readonly worktree: string;
    }[];
    readonly executionPolicy: ThreadWithCheckout["executionPolicy"];
    readonly current?: () => boolean;
  }) => Promise<GitMutationOutcome>;
  /**
   * Point the checkout at another local branch. Optional so a host without
   * it refuses the switch rather than pretending the branch moved.
   */
  readonly switchBranch?: (input: {
    readonly checkoutId: string;
    readonly checkoutRoot: string;
    readonly branch: string;
    readonly dirty: "refuse" | "stash";
    readonly expectedStateToken: string;
    readonly executionPolicy: ThreadWithCheckout["executionPolicy"];
    readonly current?: () => boolean;
  }) => Promise<GitMutationOutcome>;
  /**
   * Make a branch at the current commit and put the checkout on it, its
   * changes untouched. Optional so a host without it refuses rather than
   * pretending the branch was made.
   */
  readonly createBranch?: (input: {
    readonly checkoutId: string;
    readonly checkoutRoot: string;
    readonly branch: string;
    readonly expectedStateToken: string;
    readonly executionPolicy: ThreadWithCheckout["executionPolicy"];
    readonly current?: () => boolean;
  }) => Promise<GitMutationOutcome>;
  /**
   * Fast-forward the checkout's branch to the remote's branch of the same
   * name. Optional so a host without it refuses the pull rather than
   * pretending the branch moved.
   */
  readonly pull?: (input: {
    readonly checkoutId: string;
    readonly checkoutRoot: string;
    readonly remote: string;
    readonly expectedHeadOid: string;
    readonly expectedStateToken: string;
    readonly git: "host" | "confined";
    readonly timeoutMs: number;
    /** Absent for the host's own automatic pull, which no thread's level narrows. */
    readonly executionPolicy?: ThreadWithCheckout["executionPolicy"];
    readonly current?: () => boolean;
    readonly fetched?: true;
  }) => Promise<GitMutationOutcome>;
  readonly push: (input: {
    readonly checkoutId: string;
    readonly checkoutRoot: string;
    readonly remote: string;
    readonly localRef: string;
    readonly remoteRef: string;
    readonly confirmation: { readonly remote: string; readonly refspec: string };
    readonly expectedHeadOid: string;
    readonly expectedStateToken: string;
    readonly force?: Extract<CodeOperationCommand, { readonly kind: "push-git" }>["force"];
    readonly authority: "approved" | "full-access";
    readonly executionPolicy: ThreadWithCheckout["executionPolicy"];
    readonly current?: () => boolean;
    /** A verified named head in another worktree of this repository; see `branchWorktree`. */
    readonly namedHead?: { readonly branch: string; readonly worktreeRoot: string };
  }) => Promise<GitMutationOutcome>;
  /**
   * Where a local branch of this repository is checked out. Absent on a host
   * that cannot read it, where a named head is refused.
   */
  readonly branchWorktree?: (input: {
    readonly checkoutRoot: string;
    readonly branch: string;
    /** The remote a push would go to; only its `HEAD` names the default branch. */
    readonly remote?: string;
  }) => Promise<
    | {
        readonly status: "checked-out";
        readonly oid: string;
        readonly worktreeRoot: string;
        /** Whether a remote's `HEAD` names it; `unknown` when no remote has one. */
        readonly defaultBranch: "yes" | "no" | "unknown";
      }
    | { readonly status: "absent" | "not-checked-out" | "unavailable" }
  >;
  /**
   * Measure one branch against another and say whether the base could take it.
   * Optional so a host assembled without it reports run review unavailable
   * rather than guessing at a comparison.
   */
  readonly compareBranch?: (input: {
    readonly checkoutRoot: string;
    readonly baseRef: string;
    readonly headRef: string;
  }) => Promise<
    | {
        readonly status: "ready";
        readonly head: string;
        readonly base?: string;
        readonly ahead: number;
        readonly behind: number;
        readonly mergeability: "clean" | "conflicts" | "nothing-to-merge" | "unknown";
      }
    | { readonly status: "unavailable" }
  >;
  /** The branch diff behind a run review. */
  readonly readBranchDiff?: (input: {
    readonly checkoutRoot: string;
    readonly baseRef: string;
    readonly ignoreWhitespace?: boolean;
  }) => Promise<
    | {
        readonly status: "ready";
        readonly paths: readonly string[];
        readonly diff: string;
        readonly diffTruncated: boolean;
      }
    | { readonly status: "unavailable" }
  >;
  /**
   * Merge a run's branch into the base branch, in the base checkout. Optional
   * so a host without it refuses to bring a run home rather than pretending to.
   */
  readonly mergeRun?: (input: {
    readonly checkoutRoot: string;
    readonly branch: string;
    readonly authority: "approved" | "full-access";
    readonly executionPolicy: ThreadWithCheckout["executionPolicy"];
    readonly current?: () => boolean;
  }) => Promise<GitMutationOutcome & { readonly undo?: CodeCheckpoint }>;
  /**
   * Record the checkout's content without changing it. Optional so a host
   * assembled without checkpoint support simply runs turns that carry none.
   */
  readonly checkpoint?: (input: {
    readonly checkoutId: string;
    readonly checkoutRoot: string;
    readonly executionPolicy: ThreadWithCheckout["executionPolicy"];
  }) => Promise<
    | { readonly status: "captured"; readonly snapshot: CodeCheckpoint }
    | { readonly status: "unavailable" }
  >;
  /**
   * Asks the thread's own provider for delivery text. Optional so a host with
   * no provider for the thread simply reports the draft unavailable.
   */
  readonly draft?: (input: {
    readonly thread: ThreadWithCheckout;
    readonly checkoutRoot: string;
    readonly purpose: "commit-message" | "pull-request";
    readonly reviewedPullRequest?: CodeGitDraftReview;
  }) => Promise<
    | { readonly status: "drafted"; readonly title: string; readonly body?: string }
    | { readonly status: "unavailable" | "failed" }
  >;
  readonly restoreCheckpoint?: (input: {
    readonly checkoutId: string;
    readonly checkoutRoot: string;
    readonly snapshot: CodeCheckpoint;
    readonly rewind?: GitRewindCheck;
    readonly current?: () => boolean;
    readonly executionPolicy: ThreadWithCheckout["executionPolicy"];
  }) => Promise<GitMutationOutcome & { readonly undo?: CodeCheckpoint }>;
  /**
   * What differs between a checkpoint's working tree and the checkout now.
   * Optional so a host without it previews a rewind's files as unreadable.
   */
  readonly changesSince?: GitService["changesSince"];
  readonly readTreeChanges?: GitService["readTreeChanges"];
}

type GitMutationOutcome =
  | {
      readonly status: "applied";
      readonly oid?: string;
      readonly branch?: string;
      /** A push that made the branch on the remote, which had none of that name. */
      readonly createdBranch?: true;
    }
  | {
      readonly status: "rejected";
      readonly reason?:
        | "index-locked"
        | "invalid-paths"
        | "invalid-message"
        | "invalid-commit"
        | "empty-staged-summary"
        | "invalid-remote"
        | "invalid-refspec"
        | "unconfirmed-target"
        | "ignored-path-collision"
        | "identity-missing"
        | "stale-state"
        | "unlisted-path"
        | "untracked-path"
        | "invalid-hunks"
        | "hunk-offset"
        | "read-only"
        | "invalid-branch"
        | "branch-in-use"
        | "branch-exists"
        | "dirty-checkout"
        | "status-oversized"
        | "unsupported-git"
        | "no-remote-branch"
        | "not-fast-forward";
    }
  | { readonly status: "unavailable" }
  | { readonly status: "failed"; readonly detail?: string; readonly unconfirmed?: true };

interface CodeOperationPullRequestIdentity {
  readonly number: number;
  readonly url: string;
  readonly baseRepository: string;
  readonly canonicalBaseRepository?: string;
  readonly baseBranch: string;
  readonly headOwner: string;
  readonly headBranch: string;
  readonly pullRequestNodeId?: string;
  readonly baseRepositoryNodeId?: string;
}

export interface CodeOperationPullRequestPort {
  readonly ensure: (
    input: {
      readonly threadId: ThreadId;
      readonly checkoutId?: CodeCheckoutId;
      readonly title: string;
      readonly body: string;
      readonly draft?: boolean;
      readonly baseBranch?: string;
      /** A verified local branch other than the thread's own; see `create-pull-request`. */
      readonly headBranch?: string;
    },
    signal: AbortSignal,
  ) => Promise<
    | {
        readonly status: "created" | "existing";
        readonly pullRequest: CodeOperationPullRequestIdentity;
        readonly draft?: boolean;
      }
    | { readonly status: "unavailable"; readonly code?: string }
  >;
  /** Absent on a host that cannot change pull requests; the update is then unavailable. */
  readonly update?: (
    input: {
      readonly threadId: ThreadId;
      readonly checkoutId?: CodeCheckoutId;
      readonly title?: string;
      readonly body?: string;
      readonly draft?: boolean;
    },
    signal: AbortSignal,
  ) => Promise<
    | {
        readonly status: "updated";
        readonly pullRequest: CodeOperationPullRequestIdentity;
        readonly draft?: boolean;
      }
    | { readonly status: "none" }
    | { readonly status: "unavailable"; readonly code?: string }
  >;
  /** The thread's own pull request in a state, found by its head. Absent: labels, close, and reopen are unavailable. */
  readonly locate?: (
    threadId: ThreadId,
    state: "open" | "closed",
    signal: AbortSignal,
    checkoutId?: CodeCheckoutId,
  ) => Promise<
    | { readonly status: "found"; readonly pullRequest: CodeOperationPullRequestIdentity }
    | { readonly status: "none" }
    | { readonly status: "unavailable" }
  >;
  /** The forge calls behind labels, comments, close, reopen, and merge. */
  readonly actions?: CodeOperationPullRequestActions;
  readonly observeReview: (
    input: {
      readonly threadId: ThreadId;
      readonly checkoutId?: CodeCheckoutId;
      readonly maxDiffBytes: number;
    },
    signal: AbortSignal,
  ) => Promise<CodeOperationPullRequestReview>;
}

export interface CodeOperationPullRequestActions {
  /**
   * The thread's base repository's default branch as the forge names it;
   * undefined when it cannot be read. Read only when no remote of the
   * checkout names one.
   */
  readonly defaultBranch?: (
    input: { readonly threadId: ThreadId; readonly checkoutId?: CodeCheckoutId },
    signal: AbortSignal,
  ) => Promise<string | undefined>;
  readonly editLabels: (
    input: ForgePullRequestIdentityRequest & {
      readonly add: ReadonlyArray<string>;
      readonly remove: ReadonlyArray<string>;
    },
    signal: AbortSignal,
  ) => Promise<ForgePullRequestActionResult>;
  readonly comment: (
    input: ForgePullRequestIdentityRequest & { readonly body: string },
    signal: AbortSignal,
  ) => Promise<ForgePullRequestActionResult>;
  readonly replyToReviewThread: (
    input: ForgePullRequestIdentityRequest & {
      readonly threadNodeId: string;
      readonly body: string;
    },
    signal: AbortSignal,
  ) => Promise<ForgePullRequestActionResult>;
  /**
   * The signed-in person's own comments, read before a comment whose earlier
   * posting was never confirmed is posted again. Optional: without it such a
   * comment stays unconfirmed and a retry is refused rather than doubled.
   */
  readonly ownComments?: (
    input: ForgePullRequestIdentityRequest & { readonly threadNodeId?: string },
    signal: AbortSignal,
  ) => Promise<ForgePullRequestOwnCommentsResult>;
  readonly retarget: (
    input: ForgePullRequestIdentityRequest & { readonly baseBranch: string },
    signal: AbortSignal,
  ) => Promise<ForgePullRequestActionResult>;
  readonly setState: (
    input: ForgePullRequestIdentityRequest & { readonly state: "closed" | "open" },
    signal: AbortSignal,
  ) => Promise<ForgePullRequestActionResult>;
  readonly summary: (
    input: ForgePullRequestIdentityRequest,
    signal: AbortSignal,
  ) => Promise<ForgePullRequestSummaryResult>;
  readonly requiredChecks: (
    input: ForgePullRequestIdentityRequest,
    signal: AbortSignal,
  ) => Promise<RequiredChecksState>;
  readonly merge: (
    input: ForgePullRequestIdentityRequest & {
      readonly method: "merge" | "squash" | "rebase";
      readonly headSha: string;
    },
    signal: AbortSignal,
  ) => Promise<ForgePullRequestMergeResult>;
}

export type CodeOperationPullRequestReview =
  | {
      readonly status: "observed";
      readonly freshness: "fresh" | "stale";
      readonly ambiguous: boolean;
      readonly staleSections: readonly (
        | "description"
        | "commits"
        | "files"
        | "diff"
        | "checks"
        | "reviews"
        | "comments"
      )[];
      readonly pullRequest: {
        readonly number: number;
        readonly url: string;
        readonly title: string;
        readonly state: "open" | "merged" | "closed" | "draft";
        readonly baseRepository: string;
        readonly canonicalBaseRepository?: string;
        readonly baseBranch: string;
        readonly headRepository: string;
        readonly headBranch: string;
        readonly headSha?: string;
        readonly author: string;
        readonly matchesDeliveryBranch: boolean;
        readonly pullRequestNodeId?: string;
        readonly baseRepositoryNodeId?: string;
      };
      readonly description: string;
      readonly diff: string;
      readonly diffTruncated: boolean;
      readonly commits: readonly {
        readonly oid: string;
        readonly messageHeadline: string;
        readonly author: string;
      }[];
      readonly files: readonly {
        readonly path: string;
        readonly additions: number;
        readonly deletions: number;
      }[];
      readonly checks: readonly {
        readonly name: string;
        readonly state: "success" | "failure" | "pending" | "neutral" | "unknown";
      }[];
      readonly reviews: readonly {
        readonly author: string;
        readonly state:
          | "approved"
          | "changes-requested"
          | "commented"
          | "dismissed"
          | "pending"
          | "unknown";
        readonly body: string;
      }[];
      readonly comments: readonly { readonly author: string; readonly body: string }[];
    }
  | { readonly status: "none" }
  | { readonly status: "unavailable" };

export interface CodeOperationReviewFindingPort {
  readonly list?: (
    windowId: WindowId,
    threadId: ThreadId,
  ) => Promise<ReadonlyArray<CodeReviewFinding>>;
  readonly create: (
    windowId: WindowId,
    input: Omit<CodeReviewFinding, "state" | "version" | "createdAt" | "updatedAt">,
    admissionCurrent?: () => boolean,
    actor?: EventActor,
  ) => Promise<CodeReviewFinding>;
  readonly changeState: (
    windowId: WindowId,
    input: {
      readonly findingId: string;
      readonly threadId: ThreadId;
      readonly checkoutId: CodeCheckoutId;
      readonly expectedVersion: number;
      readonly state: CodeReviewFinding["state"];
    },
    admissionCurrent?: () => boolean,
    actor?: EventActor,
  ) => Promise<CodeReviewFinding>;
}

type ReviewAnchorAssessment = Pick<CodeReviewFindingAssessment, "explanation"> & {
  readonly anchorState: "current" | "outdated" | "unavailable";
};

const UNCHANGED_REVIEW_ANCHOR: ReviewAnchorAssessment = {
  anchorState: "current",
  explanation:
    "The code has not changed since you picked this line. The comment stays open until you resolve it.",
};

/** One file's changes, read to see whether a commented line still stands. */
const MAX_REVIEW_ANCHOR_DIFF_BYTES = 2 * 1024 * 1024;

/** Who gave a "Remember for this Project" answer: a local window, or a person-paired device. */
export type CodeProjectAnswerApprover =
  | { readonly kind: "window"; readonly windowId: WindowId }
  | { readonly kind: "paired-device"; readonly deviceId: string };

/**
 * A person's answer to an app-managed tool's ask in the thread.
 * `remembered-for-project` and `kept-for-session` answer only an ask that
 * offered them.
 */
export type CodeToolAskAnswer =
  | "approved"
  | "denied"
  | "cancelled"
  | "expired"
  | { readonly kind: "remembered-for-project"; readonly approver: CodeProjectAnswerApprover }
  /** `windowId` is the window or device that answered; absent, the host cannot name one. */
  | { readonly kind: "kept-for-session"; readonly windowId: WindowId | undefined };

export interface CodeOperationTurnPort {
  readonly start: (input: {
    /** Only a fresh capture with no overlapping writer can identify Rewind paths. */
    readonly exclusiveCheckpoint?: () => boolean;
    /** A provider may not acquire a folder that was not held during admission. */
    readonly foldersHeld?: (folders: ReadonlyArray<string>) => boolean;
    /** Options must come from this admitted request, even during concurrent retries. */
    readonly command: Extract<CodeOperationCommand, { kind: "start-provider-turn" }>;
    readonly windowId: WindowId;
    readonly thread: ThreadWithCheckout;
    /**
     * The start's own operation. Two starts on one thread can overlap (a
     * stopped one still preparing, the next already sent), so the runtime
     * keeps each one's bookkeeping under this, not the thread.
     */
    readonly operationId: CodeOperationId;
    readonly sessionId: string;
    readonly providerRoot?: string;
    readonly folderCurrent?: () => boolean;
    readonly checkoutRoot: string;
    readonly rootIdentity?: { readonly device: string; readonly inode: string };
    readonly prompt: string;
    /**
     * Read-only context this turn alone carries, beside the prompt.
     * The provider is sent it as separate context blocks, so it is never part
     * of the message the journal keeps and no later turn replays it.
     */
    readonly context?: ReadonlyArray<ProviderContextBlock>;
    readonly mentionedConnectorSources?: ReadonlyArray<ConnectorHistoryHandoffSource>;
    /**
     * Which of the context blocks are Octant's instructions and skills, so the
     * window of a runtime that reports no categories can count them.
     */
    readonly sentContext?: CheckoutTurnSentContext;
    /** Images this turn carries, already read from the host's own store. */
    readonly attachments?: ReadonlyArray<ProviderAttachmentInput>;
    /**
     * The thread's attachments folder, which the session reads at every
     * level and never writes, for files the turn names by path.
     */
    readonly attachmentsFolder?: string;
    /** Where the thread's runtime keeps its own scratch; absent is its default. */
    readonly runtimeScratch?: ProviderRuntimeScratch;
    /** The selected MCP servers' tools, beside the host's own for this turn. */
    readonly extensionTools?: AppManagedToolSet;
    /** Frozen MCP servers attached for this turn (for active-turn diagnostics). */
    readonly attachedMcpServers?: ReadonlyArray<
      import("../liveTurn/liveTurnRegistry").LiveTurnMcpServerAttachment
    >;
    /** Reinspect the moved worktree after driver and credential waits. */
    readonly recheckMovedCheckout?: () => Promise<boolean>;
    /** The host rechecks this after runtime preparation, before launching. */
    readonly admissionCurrent?: () => boolean;
    readonly connectorTransferSignal?: AbortSignal;
    /** The routine run this turn was started for, from the dispatcher only. */
    readonly routineRun?: AutomationRunReference;
    /**
     * Set only by local host-owned coordinator/worker starts, wakes, and
     * continuations (never routines, peer-member thread actions or PR review
     * wakes).
     */
    readonly coordinatorHostTurn?: true;
    /** Where the turn came from, when that lets it hold its coordinator's scope. */
    readonly coordinatorScopeOrigin?: CoordinatorScopeOrigin;
    /**
     * Set when what started this turn holds it without Auto (a held turn's
     * usage-limit continuation, or a recovered start, that ran without it):
     * what the running turn reads stays without Auto whatever the thread's,
     * for its whole run (see `threadWithActiveTurnPosture`).
     */
    readonly withoutAuto?: true;
    /**
     * Told once a provider has accepted this turn's prompt and context. A
     * start that returns `running` has only taken the turn on: the context is
     * still in memory, and a host that stops before the send has delivered
     * nothing.
     */
    readonly onContextDelivered?: () => void;
    /** Consume feedback synchronously only after the runtime's final admission check. */
    readonly takeProductFeedback?: (
      maxAttachments?: number,
      onClaimed?: () => ProductFeedbackClaimDecision,
    ) => ProductFeedbackTakeResult;
    /**
     * Records outside-content provenance synchronously only after every busy,
     * move, driver, session, and admission check has passed, before owning the
     * turn or launching the provider. Returning `false` refuses fail-closed.
     */
    readonly recordOutsideContent?: () => boolean;
  }) => Promise<{
    readonly state: "running" | "waiting" | "completed" | "interrupted" | "failed";
    readonly evidence?: string;
    readonly failure?: CodeOperationFailure;
    readonly admission?: "refused";
  }>;
  readonly answerInput: (input: {
    readonly thread: ThreadWithCheckout;
    readonly checkoutRoot: string;
    readonly requestId: string;
    readonly response: string;
    /** True only for the authenticated person, never an agent answering from a sibling. */
    readonly byPerson?: true;
    /**
     * The response answers a secret question and exists only in memory. The
     * port refuses it for any other question, and refuses a non-secret
     * response to a secret one, so neither path can stand in for the other.
     */
    readonly secret?: true;
  }) => Promise<CodeOperationTurnResult>;
  readonly answerApproval: (input: {
    readonly thread: ThreadWithCheckout;
    readonly checkoutRoot: string;
    readonly approvalId: string;
    readonly decision: "approved" | "denied";
    /** The window that answered, which a level change acts for. */
    readonly windowId?: WindowId;
    /**
     * With `approved`: the person chose "Remember for this Project", and who
     * they are. Honored only on an ask that offered it.
     */
    readonly rememberedForProjectBy?: CodeProjectAnswerApprover;
    /**
     * With `approved`: the answerer chose Allow for this session. Anyone the
     * route let answer may choose it; the runtime keeps it only on an ask
     * that offered it while the thread still keeps answers for its session.
     */
    readonly keepForSession?: true;
    /**
     * Who the answer's receipt on the asking turn names: the request's own
     * actor, which may differ from whoever started the turn.
     */
    readonly answeredAs?: CodeOperationEventAuthor;
    /**
     * With `denied`: why, from anyone the route let answer the ask. Handed to
     * the runtime with the denial of its own ask; an app-managed ask drops it.
     */
    readonly reason?: string;
  }) => Promise<CodeOperationTurnResult>;
  readonly forceStop?: (input: {
    readonly thread: ThreadWithCheckout;
    readonly checkoutRoot: string;
    readonly turnOperationId: CodeOperationId;
    /** Who gave the Stop command; the host's own interrupts and cleanup omit it. */
    readonly stopRequestedBy?: CodeStopRequester;
    /** Who the Stop's marker on the turn names, when `stopRequestedBy` is set. */
    readonly stopRequestedAs?: CodeOperationEventAuthor;
  }) => Promise<CodeOperationTurnResult>;
  readonly cancel: (input: {
    readonly thread: ThreadWithCheckout;
    readonly checkoutRoot: string;
    /** When set, only this turn may be stopped; a different live turn is left running. */
    readonly turnOperationId?: CodeOperationId;
    /** Who gave the Stop command; the host's own interrupts and cleanup omit it. */
    readonly stopRequestedBy?: CodeStopRequester;
    /** Who the Stop's marker on the turn names, when `stopRequestedBy` is set. */
    readonly stopRequestedAs?: CodeOperationEventAuthor;
  }) => Promise<
    CodeOperationTurnResult & {
      /** The operation of the live turn this stopped, when there was one. */
      readonly stoppedOperationId?: CodeOperationId;
    }
  >;
  /** What running turns are waiting on, before any window's authority is applied. */
  readonly pendingRequests?: () => ReadonlyArray<CheckoutTurnPendingRequest>;
  /** Whether a turn of this thread was noted, runs, or waits on the person. */
  readonly holdsTurn?: (threadId: string) => boolean;
  /**
   * Whether a turn under this operation was noted, or runs (an open ask
   * included), and has not journaled how it ended.
   */
  readonly holdsOperation?: (operationId: CodeOperationId) => boolean;
  /** How the turn this operation started stands, while the runtime still holds it. */
  readonly liveTurnState?: (
    operationId: CodeOperationId,
  ) => CodeOperationTurnResult["state"] | undefined;
  readonly reviewPreview?: (input: {
    readonly windowId: WindowId;
    readonly thread: ThreadWithCheckout;
    readonly operationId: CodeOperationId;
    readonly refresh: boolean;
    readonly admissionCurrent?: () => boolean;
  }) => Promise<CheckoutTurnReviewPreview | undefined>;
  /**
   * The other threads with a live turn that may write to this checkout root.
   * A port that cannot say refuses nothing, so a restore is never held up by
   * a host that does not track live turns.
   */
  readonly threadsWritingIn?: (
    checkoutRoot: string,
    exceptThreadId: ThreadId,
  ) => ReadonlyArray<ThreadWithCheckout>;
  /**
   * Whether any turn, Plan included, is live in this checkout root. A port
   * that cannot say answers true, so the host's automatic pull never moves
   * files under a turn it cannot see.
   */
  readonly turnRunningIn?: (checkoutRoot: string) => boolean;
}

/** One approval or question a running turn is parked on, as its stream journaled it. */
export type CheckoutTurnPendingRequest = {
  readonly threadId: ThreadId;
  readonly checkoutId: CodeCheckoutId;
  readonly requestedAt: UtcTimestamp;
} & (
  | {
      readonly kind: "approval";
      readonly approvalId: CodeApprovalId;
      readonly summary: string;
      /** Whether the ask is one tool call or a move into or out of Plan. */
      readonly approves: PendingApprovalSubject;
      /** Set only when a Browser call is waiting on this site. */
      readonly browserOrigin?: string;
      /** Set when the ask may also be answered with `rememberForProject: true`. */
      readonly canRememberForProject?: true;
      /** What else the ask can be answered with, as its `approval-requested` says. */
      readonly answers?: ApprovalAnswerOffers;
    }
  | {
      readonly kind: "question";
      readonly requestId: string;
      readonly prompt: string;
      readonly options: ReadonlyArray<string>;
      /** The whole set, when the agent asked several things at once. */
      readonly questionnaire?: Questionnaire;
      /** Answered only in its thread, masked; see `input-requested`'s `secret`. */
      readonly secret?: true;
    }
);

type CodeOperationTurnResult = {
  readonly state: "running" | "waiting" | "completed" | "interrupted" | "failed";
  readonly evidence?: string;
  readonly failure?: CodeOperationFailure;
  readonly admission?: "refused";
  /** On a denial that carried a reason: whether the runtime took it. */
  readonly declineReason?: "delivered" | "not-delivered";
};

/**
 * What the host could resolve about one `#thread` mention a checkout turn names.
 *
 * `unreadable` is reported rather than dropped: the user's own message still
 * shows the chip they typed, so a mention the host refused must be stated as
 * unread instead of leaving the model to treat an absent thread as one it was
 * shown. It carries no title, mode, or placement, so a refused Open leaks
 * nothing beyond the opaque id the sender already had.
 */
export type CheckoutThreadMentionContext =
  | {
      readonly kind: "resolved";
      readonly threadId: MentionableThreadId;
      /** Framed, bounded, read-only transcript of the mentioned thread. */
      readonly text: string;
    }
  | { readonly kind: "unreadable"; readonly threadId: MentionableThreadId };

/**
 * Who asked for the operation. `agent` is the default and is what approval
 * gating exists for; `user` marks the local person acting through their own
 * window (e.g. clicking Start terminal), which the policy treats as its own
 * approval for the classes it lists.
 */
export type CodeOperationInitiator = "user" | "agent";

export interface CodeOperationExecuteOptions {
  readonly initiator?: CodeOperationInitiator;
  /**
   * Set only by the pull-request tool's `create` for the push it sends of a
   * named head: no other push may reach a branch the thread does not own.
   * Host-only: the wire command cannot carry it.
   */
  readonly pushesNamedHead?: boolean;
  /**
   * Who the route resolved the request to. It names the person's own records
   * an operation writes (a review finding) and the operation's own events;
   * absent, they are the host's. Host-only: the wire command cannot carry it.
   */
  readonly actor?: EventActor;
  /**
   * Set by the host's own usage-limit recovery when it dispatches the
   * authorized continuation: the send is not the person re-engaging, so it
   * must not wake a snooze or reopen a completion. Host-only: the wire
   * command cannot carry it.
   */
  readonly limitRecovery?: boolean;
  /**
   * Set by the host's usage-limit recovery when the turn it continues was
   * held apart from its thread (see {@link heldTurnAutoApprove}), with the
   * Auto that turn ran with: the continuation is held too, at no higher level
   * than the command names and without Auto the stopped turn lacked.
   * Host-only: the wire command cannot carry it.
   */
  readonly continuesHeldTurn?: { readonly autoApprove: boolean };
  /**
   * Set only by the person's own route when it says they typed this message
   * into a composer. Host-only: a caller inside the host, a restricted device,
   * and an agent grant never carry it.
   */
  readonly typedByPerson?: true;
  /**
   * Who wrote the message when it was not the person here, as the caller
   * inside the host or the route knew it. Journaled with the turn's start and
   * read by no decision. Host-only: the wire command cannot carry it.
   */
  readonly sender?: MessageSender;
  readonly connectorTransferSignal?: AbortSignal;
  /** A local window's lesson request, after a newly resolved finding is recorded. */
  readonly onFindingResolved?: (
    finding: CodeReviewFinding,
    note: string,
  ) => Promise<string | undefined>;
  /** Host-only revocation check; never grants authority or travels on the wire. */
  readonly admissionCurrent?: () => boolean;
  /** Host-owned input preparation, only for a fresh start after checkout authority resolves. */
  readonly prepareTurnInput?: (input: {
    readonly threadId: ThreadId;
    readonly checkoutRoot: string;
    readonly current: () => boolean;
    readonly signal: AbortSignal;
  }) => Promise<(() => boolean) | undefined>;
  /**
   * Set by the routine dispatcher for the provider turn it starts for a run,
   * and only there: that turn may report the run's result. Host-only: the
   * wire command cannot carry it.
   */
  readonly routineRun?: CodeRoutineRun;
  /**
   * Set only by local host-owned coordinator/worker turn starts, wakes, and
   * continuations (never routines, peer-member thread actions or PR review
   * wakes). Host-only: the wire command cannot carry it.
   */
  readonly coordinatorHostTurn?: true;
  /**
   * Named by whoever starts a turn for another: where it really came from, as
   * recorded, when that lets it hold its coordinator's scope. Under the host's
   * own scope it is all there is. Under a window or a device, naming it, also
   * as nothing, lets the turn hold no more than both; left out, the scope says.
   * Host-only: the wire command cannot carry it.
   */
  readonly coordinatorScopeOrigin?: CoordinatorScopeOrigin | undefined;
  /**
   * The synchronous final check of a claimed start, read after the Stop check
   * at its result append: false refuses the start, so nothing is dispatched.
   * Host-only: the wire command cannot carry it.
   */
  readonly acceptanceCurrent?: () => boolean;
  /**
   * Called by the runtime before it throws its spend refusal, so the caller
   * journals the refusal first. Host-only: the wire command cannot carry it.
   */
  readonly recordSpendRefusal?: () => void;
  /**
   * Called when the resolved extensions are no longer effective at
   * preparation. Host-only: the wire command cannot carry it.
   */
  readonly recordAuthorityRefusal?: () => void;
}

/**
 * A routine run's turn as the dispatcher starts it. `autoApprove` says the
 * routine was given Auto, which shares Ask first's posture; with a level on
 * the command it replaces the thread's own Auto for that turn.
 */
export type CodeRoutineRun = AutomationRunReference & { readonly autoApprove?: true };

export interface CodeOperationServiceOptions {
  /** How the thread's newest turn stands while it waits, with who sent it. */
  readonly stoppedTurn?: (threadId: ThreadId) => CodeProviderTurnRecordedState | undefined;
  /**
   * The host's check of a turn's words before the turn is admitted: a
   * leading artifact command becomes the request it stands for, or is
   * refused, so no provider ever receives it.
   */
  readonly admitPrompt?: ComposerPromptAdmit;
  readonly projectHooksBeforeCommit?: (input: {
    readonly thread: ThreadWithCheckout;
    readonly operationId: CodeOperationCommand["operationId"];
    readonly root: string;
    readonly current: () => boolean;
  }) => GitCommitCheck | undefined;
  /**
   * Gives a thread imported from Octant a worktree of this host's own before
   * its first turn here; absent, every thread is taken as this host's own.
   */
  readonly continueImportedThread?: (
    windowId: WindowId,
    threadId: ThreadId,
  ) => Promise<ImportedThreadContinuation>;
  /** Records that the person typed a turn's message, once the turn's start is journaled. */
  readonly markTurnTyped?: (input: {
    readonly threadId: string;
    readonly projectId: string;
    readonly turnId: string;
  }) => void;
  /**
   * Whether Strict is on for a thread now, read as each provider turn starts.
   * Absent reads as Strict.
   */
  readonly threadStrict?: (thread: ThreadWithCheckout) => boolean;
  /** The driver kind for a thread's provider instance, used for host admission. */
  readonly providerDriverKind?: (
    thread: ThreadWithCheckout,
  ) => ProviderDriverKind | undefined | Promise<ProviderDriverKind | undefined>;
  /**
   * A thread's provider instance as its personal sign-in check reads it: its
   * kind and the sign-in it is configured with. Absent, the check reads the
   * driver kind alone, which keeps every limit the kind declares.
   */
  readonly providerSignIn?: (
    thread: ThreadWithCheckout,
  ) => ProviderSignInFacts | undefined | Promise<ProviderSignInFacts | undefined>;
  /** Host platform override for tests; defaults to `process.platform`. */
  readonly platform?: NodeJS.Platform;
  /**
   * Journal the head an operation established on the checkout it scoped: a
   * branch switch changes it without an observation event, and thread reads
   * show the journaled head until one lands. Given the exact checkout, not a
   * Project — re-observing the Project's folder could name another checkout
   * entirely where a managed worktree is what moved. Best effort by callers;
   * absent, nothing is refreshed.
   */
  readonly checkoutObserved?: (
    checkoutId: CodeCheckoutId,
    head: CodeCheckoutIdentity["head"],
  ) => Awaitable<void>;
  /** Verify the exact activated checkout without starting a setup recipe. */
  readonly inspectMovedTurn?: (input: {
    readonly thread: ThreadWithCheckout;
    readonly checkout: CodeCheckoutIdentity;
    readonly operationId: CodeOperationId;
    readonly root: string;
  }) => Promise<(() => boolean) | undefined>;
  readonly prepareWorktree?: (
    thread: ThreadWithCheckout,
    root: string,
    current: () => boolean,
  ) => Promise<string | undefined>;
  readonly resolveSideChatReturns?: SideChatReturnResolver;
  readonly resolveSelectedExtensions?: SelectedExtensionResolver;
  /** The plugins pinned to a Project, offered on every turn there without a per-send selection. */
  readonly pinnedExtensionIds?: (projectId: string) => ReadonlyArray<string>;
  /** The plugins suppressed for a Project, omitted from inherited thread offers unless named with `@`. */
  readonly suppressedExtensionIds?: (projectId: string) => ReadonlyArray<string>;
  readonly authority: CodeOperationAuthorityPort;
  /**
   * Whether a thread runs in a server Project, on the checkout that Project
   * derives. Its turns run with the server's tools; nothing else here acts
   * on its folder. Absent, every `remote-root` thread is refused.
   */
  readonly holdsServerThread?: (thread: ThreadWithCheckout) => boolean;
  /**
   * Copies files a server thread's turn names by path to the thread's
   * attachments folder on its server, where its file tools read them. Absent,
   * such a turn is refused before it starts.
   */
  readonly transferServerAttachments?: (
    thread: ThreadWithCheckout,
    files: ReadonlyArray<ProviderAttachmentInput>,
  ) => Promise<
    | { readonly status: "transferred"; readonly files: ReadonlyArray<AttachedFileByPath> }
    | { readonly status: "refused"; readonly message: string }
  >;
  /** The login a server thread's terminal opens on its server, or undefined when it has none now. */
  readonly serverTerminalLogin?: (
    thread: ThreadWithCheckout,
  ) => ServerTerminalLogin | ServerTerminalRefusal | undefined;
  /**
   * Git on a server thread's server, for the Git panel, or undefined when the
   * thread has none now. Every command it runs is on the server.
   */
  readonly serverGit?: (thread: ThreadWithCheckout) => CodeOperationGitPort | undefined;
  /**
   * The Tests panel on a server thread's server, or undefined when the thread
   * has none now. Its runs are on the server, never on this host.
   */
  readonly serverRepositoryTests?: (
    thread: ThreadWithCheckout,
  ) => CodeOperationServerTestPort | undefined;
  /**
   * Runs after the command has passed thread, checkout, lifecycle, and Project
   * scope checks, but before operation approval or any side effect. Runtime
   * work uses this seam so an inaccessible command cannot leave a durable
   * running record behind.
   */
  readonly onScopedOperation?: (input: {
    readonly windowId: WindowId;
    readonly command: CodeOperationCommand;
    readonly thread: ThreadWithCheckout;
    readonly checkout: CodeCheckoutIdentity;
    readonly executeOptions?: CodeOperationExecuteOptions;
    /** The turn repeats the prompt a usage limit stopped, by itself or on Resume now. */
    readonly resent?: true;
  }) => void;
  /**
   * Why a thread may not run on a model. Asked again
   * before every turn: the rule every path asks before its text goes out.
   */
  readonly modelRule?: ThreadModelRule;
  /**
   * Throws while the thread's account runs no threads, in words for the
   * person. Asked in the step that journals a turn's start, after everything
   * its preparation waited for: refused there, nothing is recorded, so what
   * the turn carries stays owed and the same operation can start later. A
   * turn whose start is recorded runs to its end. A repeated request names
   * the operation and passes where that turn was already taken. One that
   * launches the start anew is asked as for a new turn until the runtime has
   * taken it on.
   */
  readonly requireAccountRunsThreads?: (
    thread: ThreadWithCheckout,
    requested?: CodeOperationId,
  ) => void;
  /**
   * The highest level the thread's Project allows, read as each turn starts:
   * it holds a routine's own level and a recovered start as it holds the
   * thread's. Absent is no limit.
   */
  readonly projectAccessLimit?: (thread: ThreadWithCheckout) => ProjectAccessLimit | undefined;
  readonly approvals?: CodeApprovalValidationPort;
  readonly terminals: CodeOperationTerminalPort;
  /**
   * Lets the person start a thread terminal with its Browser grant on. Absent
   * on a host that lends no Browser: a start that asks for the grant is then
   * refused and starts no terminal.
   */
  readonly terminalBrowserGrants?: Pick<
    TerminalBrowserGrantService,
    "open" | "abandon" | "switchOff" | "terminalClosed" | "liveGrant"
  >;
  /**
   * The program a thread's provider terminal opens, resolved from the thread's
   * provider as its own launch would be. Absent on a host that opens none: a
   * start that asks for one is then refused and starts no terminal.
   */
  readonly providerTerminal?: (input: {
    readonly thread: ThreadWithCheckout;
    readonly shell: string;
    readonly strict: boolean;
    /** A turn of the thread holds a chosen sandbox policy. */
    readonly sandboxPolicySelected: boolean;
  }) => ProviderTerminalLaunch;
  readonly repositoryTests: CodeOperationRepositoryTestPort;
  readonly scaffolds?: CodeOperationScaffoldPort;
  readonly git: CodeOperationGitPort;
  /**
   * The Project checkout a run comes home to, as the host finds it right now.
   * Absent on a host that cannot resolve one, which refuses the merge rather
   * than merging into a checkout nobody located.
   */
  readonly resolveBaseCheckout?: (thread: ThreadWithCheckout) => Promise<
    | {
        readonly status: "observed";
        readonly checkoutRoot: string;
        readonly branch: string | undefined;
        readonly clean: boolean;
      }
    | { readonly status: "unavailable" }
  >;
  readonly pullRequests: CodeOperationPullRequestPort;
  /**
   * The GitHub host a Project's repository lives on, resolved from its
   * remotes. Absent, or before the Project resolves: github.com.
   */
  /**
   * The Project's repository host; undefined when it does not resolve, and no
   * forge is asked for it. Absent: github.com.
   */
  readonly repositoryHost?: (
    projectId: ThreadWithCheckout["projectId"],
  ) => Promise<string | undefined>;
  /**
   * Enterprise hosts the person's `gh` is signed in to, so a checkout whose
   * only remote is on one counts as having a GitHub remote.
   */
  readonly admittedGithubHosts?: () => ReadonlySet<string>;
  /**
   * Authoritative pull-request link identity registry. Records every created
   * or observed PR and resolves canonical identity across repository renames.
   */
  readonly pullRequestLinks?: PullRequestLinkRecorder & Partial<PullRequestLinkReader>;
  /** A person or agent opened and linked a new pull request from this thread's own local checkout. */
  readonly onPullRequestOpened?: (input: {
    readonly thread: ThreadWithCheckout;
    readonly link: PullRequestLinkRecord;
  }) => void;
  /**
   * The thread's push and pull request steps whose outcome the host never
   * learned (`ambiguous`), and how to settle one. Observing the checkout or the
   * pull request looks at the remote and settles them, so reopening a thread
   * clears a step that did land. Absent: such steps stay unconfirmed.
   */
  readonly unconfirmedSteps?: {
    readonly list: (threadId: ThreadId) => ReadonlyArray<CheckoutRuntimeWork>;
    /**
     * `interrupted`: the person stopped waiting without saying how it ended.
     * Answers whether the settled record reached the journal.
     */
    readonly settle: (
      work: CheckoutRuntimeWork,
      state: "completed" | "failed" | "interrupted",
    ) => "settled" | "not-recorded";
    /**
     * Record on a running step's work what the host learned about it: before a
     * comment is posted, its pull request and prior matches, which it will be
     * settled by; once a push landed, that it made the branch on the remote.
     */
    readonly describe: (
      threadId: ThreadId,
      work: { readonly id: CheckoutRuntimeWorkUnitId; readonly kind: CheckoutRuntimeWorkKind },
      remoteStep: CheckoutRuntimeRemoteStep,
    ) => void;
  };
  /**
   * The standing merge permissions the person has stored for this thread right
   * now: its Project's "agents may merge" setting, and the routine that
   * started it. Absent reads none, so a merge then needs an approval for the
   * act.
   */
  readonly standingMergeAllowance?: (
    thread: ThreadWithCheckout,
  ) => ReadonlyArray<CodeMergeStandingSource>;
  /**
   * The Project's stored choices for comments, default-branch pushes and
   * replacing the thread's own branch, read at each act. Absent reads none, so
   * a comment below Full access, a push to the default branch and a force-push
   * each need an approval for the act.
   */
  readonly projectForgeChoices?: (thread: ThreadWithCheckout) => ProjectForgeChoices;
  /**
   * Whether the thread has read outside content under Strict, read at each
   * post. Such a thread's comment below Full access needs an approval for the
   * act whatever the Project chose; outside Strict the mark adds no ask.
   * Absent reads as marked.
   */
  readonly threadReadOutsideContent?: (thread: ThreadWithCheckout) => boolean;
  readonly reviewFindings: CodeOperationReviewFindingPort;
  readonly recordReviewContent?: (
    input: RecordExternalContentIngestionInput,
  ) => ExternalContentIngestionResult;
  /**
   * Resolves the observed pull request's author and the signed-in `gh` viewer
   * login for line notes composed on a pull request's diff. When they differ or
   * either cannot be read, the host marks the thread as having read outside
   * content before starting the turn.
   */
  /**
   * Whether a Project's pull requests live on GitLab, read without waiting on
   * glab. Line notes from a GitLab merge request are refused before anything
   * is read or sent: the authorship and outside-content checks they rely on
   * read GitHub alone.
   */
  readonly projectForge?: (projectId: ProjectId) => Promise<"gitlab" | undefined>;
  /**
   * The GitLab Project's own authority. Create, update and comment on a
   * Project whose merge requests live on GitLab go there instead of `gh`.
   * Absent, they are refused with a stated reason.
   */
  readonly gitlabMergeRequests?: Pick<GitlabMergeRequestActions, "agentLocate" | "agentWrite">;
  readonly resolvePullRequestLineNotesAuthorship?: (input: {
    readonly projectId: ProjectId;
    readonly source: CodePullRequestLineNotesSource;
    readonly signal: AbortSignal;
  }) => Promise<{
    readonly pullRequestAuthor: string | undefined;
    readonly viewerLogin: string | undefined;
  }>;
  readonly turns: CodeOperationTurnPort;
  readonly evidence: CodeOperationEvidencePort;
  /**
   * The images threads have staged. Optional: a host without one refuses a
   * turn that names an attachment rather than silently sending it without.
   */
  readonly attachments?: CheckoutAttachmentStore;
  /** Gives each local turn the thread's durable folder for runtime scratch. */
  readonly runtimeScratch?: Pick<ThreadRuntimeScratch, "forLaunch">;
  /** Whether the thread's own provider and model can read an image. */
  readonly supportsAttachments?: (thread: ThreadWithCheckout) => boolean;
  /**
   * Whether the thread's provider takes an attached file of this type as it
   * is (a PDF where its model reads documents). Any other file that is not
   * an image is named by its path in the thread's attachments folder.
   */
  readonly takesFileNatively?: (thread: ThreadWithCheckout, mediaType: string) => boolean;
  /**
   * Sees images: describes a starting turn's images for a thread whose model
   * cannot read them, or refuses with the reason. Absent, such a turn is
   * refused as before.
   */
  readonly describeImages?: (input: {
    readonly thread: ThreadWithCheckout;
    readonly images: ReadonlyArray<TurnImage>;
    readonly signal?: AbortSignal;
  }) => Promise<TurnImagesDescription>;
  /**
   * Whether the thread recorded `checkpoint` on `checkoutId`, from one of its
   * turns there or a restore that ran there; `unreadable` when its journal
   * could not be read. An in-place restore writes back only such a point:
   * worktrees of one repository share Git objects, so another checkout's
   * point would apply and overwrite work it never saw. Absent on a host that
   * cannot read the journal, which refuses every in-place restore.
   */
  readonly restorePointRecorded?: (input: {
    readonly threadId: ThreadId;
    readonly checkoutId: CodeCheckoutIdentity["id"];
    readonly checkpoint: CodeCheckpoint;
  }) => "recorded" | "unrecorded" | "unreadable";
  /**
   * Every turn of a thread, oldest first, or undefined when it cannot all be
   * read. `includeRewound` keeps the turns a rewind removed, in the order they
   * ran. Absent on a host that cannot rewind, which refuses a rewind.
   */
  readonly conversationTurns?: (
    threadId: ThreadId,
    options?: { readonly includeRewound?: boolean },
  ) => ReadonlyArray<CheckoutConversationTurn> | undefined;
  /**
   * Whether a rewind keeping turns through `lastKeptTurn` continues a copy of
   * the provider's own session rather than a text handoff, as the rewind's
   * preview promises it.
   */
  readonly supportsSessionRollback?: (
    thread: ThreadWithCheckout,
    lastKeptTurn: CodeOperationId | undefined,
    providerRoot?: string,
  ) => Awaitable<boolean>;
  readonly events: CodeOperationEventPort;
  /**
   * Resolves the `#thread` mentions a checkout turn names.
   *
   * The command carries ids only. The host re-derives this send's principal
   * Open authority over each named thread and reads its bounded transcript
   * itself, so a mention contributes exactly what the sender may still read at
   * the moment they send — never a transcript the renderer resolved earlier,
   * and never one it composed. Resolution happens per turn, so nothing a
   * mention contributed is journalled with the turn or replayed by the next.
   */
  readonly resolveThreadMentionContext?: (input: {
    readonly threadMentionIds: ReadonlyArray<MentionableThreadId>;
    /** The thread whose turn names the mentions; a marked mention marks it. */
    readonly readerThreadId: string;
    readonly windowId: WindowId;
    readonly observeConnectorSource?: (source: ConnectorHistoryHandoffSource) => void;
  }) => Promise<ReadonlyArray<CheckoutThreadMentionContext>>;
  /**
   * Resolves the `@file` mentions a checkout turn names.
   *
   * The command carries relative paths only. The host classifies each path
   * against this thread's bound checkout and reads the file itself, so a
   * renderer cannot include bytes from outside the root. Out-of-root paths
   * are refused before any read and reported in words rather than dropped.
   */
  readonly resolveFileMentionContext?: (input: {
    readonly fileMentionPaths: ReadonlyArray<string>;
    readonly windowId: WindowId;
    readonly threadId: ThreadId;
    readonly checkoutId: ThreadWithCheckout["checkoutId"];
  }) => Promise<ReadonlyArray<ProviderContextBlock>>;
  /**
   * Takes the notes the user pointed at the running product and hands them to
   * this turn after runtime admission. The synchronous port marks each note
   * carried before launch, without yielding to a later admission revocation.
   * Absent on a host with no browser surface.
   */
  readonly takeProductFeedbackForTurn?: ReturnType<typeof createProductFeedbackTurnPort>;
  readonly takeIssueContextFramed?: (threadId: string) => FramedExternalContent | undefined;
  readonly peekIssueContextFramed?: (threadId: string) => FramedExternalContent | undefined;
  readonly consumeIssueContextFramed?: (threadId: string) => void;
  /**
   * The agent messages waiting for a thread, as the host admits them into the
   * turn about to start: rechecked against the sender and the recipient as
   * they stand now, recorded as external content on the thread, and framed as
   * data. Reading them delivers nothing by itself.
   */
  /**
   * Whether a thread is a coordinator now. Under Strict its turn runs under
   * Plan's read-only gate; outside Strict it runs at the thread's level
   * (docs/design/coordinator-threads.md).
   */
  readonly isCoordinatorThread?: (threadId: string) => boolean;
  /**
   * The host-written roster and state notices a coordinator's turn carries,
   * or `undefined` for any other thread. Facts only, no agent-written text,
   * so carrying it marks nothing. `delivered` is called once a provider has it.
   */
  readonly coordinatorContext?: (
    threadId: string,
    origin: CoordinatorScopeOrigin | undefined,
  ) => string | { readonly text: string; readonly delivered: () => void } | undefined;
  /** The origin a turn started under a window's or a device's scope is recorded with. */
  readonly coordinatorScopeOriginOf?: (windowId: WindowId) => CoordinatorScopeOrigin | undefined;
  /** The origin a turn on record holds now, less what it lost since it started. */
  readonly coordinatorScopeOriginOfTurn: (
    operationId: string,
  ) => CoordinatorScopeOrigin | undefined;
  readonly carryAgentMessages?: (
    threadId: string,
  ) => Promise<ReadonlyArray<{ readonly messageId: string; readonly text: string }>>;
  /** Records that a provider has accepted the turn carrying those messages. */
  readonly confirmAgentMessagesDelivered?: (messageIds: ReadonlyArray<string>) => Promise<void>;
  /**
   * Loads skills named by the thread's snapshotted profile allowlist. Absent
   * on a host that cannot resolve skills, where a profile still injects its
   * instructions and simply loads none of the named skills.
   */
  readonly resolveProfileSkills?: CodeProfileSkillResolver;
  /**
   * Read access to journaled subagent runs. A turn that claims to deliver a
   * finished run's result is verified here — parent thread, terminal
   * status, and a delivery not already settled — before its start event can
   * journal, so a caller cannot mark a turn as a delivery the journal does
   * not record. Absent means delivery claims are refused.
   */
  readonly agentRuns?: {
    readonly getById: (runId: AgentRunId) => AgentRun | undefined;
  };
  /**
   * Read access to journaled side-task reports. A turn that claims to carry
   * owed reports is verified here — each must still be owed to this thread —
   * before its start event can journal, so a caller cannot mark a turn as a
   * delivery the journal does not record. Absent means report claims are
   * refused.
   */
  readonly sideTaskReports?: SideTaskReportAdmission;
  /**
   * Helpers' waiting questions. A turn that wakes the thread for them is
   * admitted only for the host and only while each still waits; absent means
   * such claims are refused.
   */
  readonly helperQuestions?: HelperQuestionAdmission;
  /**
   * A side task's report or a remote helper's result was admitted and its
   * turn is about to be journaled.
   * A refused retry never gets here, so it leaves the parent's rest alone.
   */
  readonly onSideTaskReportAdmitted?: (threadId: ThreadId) => void;
  /**
   * The requests a coordinator's worker escalated, which its person answers
   * as they answer a turn's own question. No turn waits on one, so the answer
   * goes to the worker as a message rather than into a turn.
   */
  readonly workerRequests?: {
    /** Whether this id names a request the thread raised, answered or not. */
    readonly names: (threadId: ThreadId, requestId: string) => boolean;
    readonly answer: (input: {
      readonly windowId: WindowId;
      readonly threadId: ThreadId;
      readonly requestId: string;
      readonly answer: string;
    }) => Promise<
      { readonly status: "answered" } | { readonly status: "refused"; readonly message: string }
    >;
  };
}

/**
 * A turn holding its checkout root while it starts. Stopping it marks it
 * cancelled and releases the root at once: a preparation step that never
 * returns (a stuck credential read) must not block restores until a restart.
 */
interface StartingTurn {
  readonly thread: ThreadWithCheckout;
  readonly operationId: CodeOperationId;
  readonly checkoutRoot: string;
  readonly extraFolders: ReadonlyArray<string>;
  readonly providerRoot?: string;
  freshCheckpoint?: true;
  overlappingWriter?: true;
  /** What the start's operation reads as once it was stopped. */
  readonly stopped: CodeOperationResult;
  cancelled: boolean;
  /** Who gave the Stop command that released the start; nothing else sets it. */
  stopRequestedBy: CodeStopRequester | undefined;
  /** Who that Stop's marker names: the stopping request's actor, not the start's. */
  stopRequestedAs: CodeOperationEventAuthor | undefined;
  /**
   * Whether the start's own result is journaled, by the start or by the Stop
   * that released it. Exactly one of them writes it.
   */
  journaled: boolean;
}

/**
 * What one host look at a thread's unconfirmed steps came to. `looked` says
 * the remote was asked, not that every step settled: a step the remote could
 * not answer for stays unconfirmed either way.
 */
export type CodeUnconfirmedStepSettlement =
  | { readonly status: "looked" }
  | {
      readonly status: "skipped";
      readonly reason: "thread-not-active" | "unauthorized" | "checkout-unavailable";
    };

/**
 * The read's answer, or `undefined` once `signal` aborts first. A port that
 * ignores the signal still cannot hold a bounded step past it, and an answer
 * a cut-off read produced (a killed `git` reads as an unreachable remote) is
 * not taken as the remote's.
 */
async function untilAborted<T>(
  signal: AbortSignal | undefined,
  read: Promise<T>,
): Promise<T | undefined> {
  if (signal === undefined) return read;
  // A read left behind by an abort may still fail; nobody is waiting on it.
  void read.catch(() => undefined);
  if (signal.aborted) return undefined;
  let stop: (() => void) | undefined;
  const aborted = new Promise<undefined>((resolve) => {
    stop = () => resolve(undefined);
    signal.addEventListener("abort", stop, { once: true });
  });
  try {
    const answer = await Promise.race([read, aborted]);
    return signal.aborted ? undefined : answer;
  } finally {
    if (stop !== undefined) signal.removeEventListener("abort", stop);
  }
}

export class CodeOperationService {
  readonly #options: CodeOperationServiceOptions;
  readonly #terminalOwners = new Map<string, TerminalOwner>();
  /**
   * Terminal starts that have begun and not yet answered, keyed by thread and
   * terminal id. Tracking by terminal id prevents double-counting while the
   * start operation has already registered its owner and is awaiting launch.
   */
  readonly #startingTerminals = new Map<string, Map<string, number>>();
  /** Live output streams each window holds open, so revoking the window ends them. */
  readonly #liveTerminalStreams = new Map<string, Set<LiveTerminalStream>>();
  /**
   * Operations whose window is reading live. Their journal is not being read,
   * so without this they look like surfaces that walked away and are the first
   * reader collected when another surface opens the terminal.
   */
  readonly #liveReaderOperations = new Map<string, number>();
  readonly #testRuns = new RepositoryTestRuns();
  /**
   * Turns between their checkpoint capture and the runtime taking them on.
   * The runtime reports a turn as live only once credentials, session seeding
   * and fork preparation are done; a restore that landed before then passed
   * its check, and the turn then started on the overwritten files.
   */
  readonly #startingTurns = new Set<StartingTurn>();
  /**
   * The server paths of files a server thread's start copied there before it
   * was journaled, by operation, taken once by the provider call.
   */
  readonly #serverAttachmentPaths = new Map<string, ReadonlyArray<AttachedFileByPath>>();
  /**
   * Restores and discards past their check and still overwriting files. Git
   * queues work per checkout id, and two Projects on one folder have two ids,
   * so a turn starting in the other Project would not wait for the overwrite;
   * nor would a recovered start, which captures no checkpoint.
   */
  /** Push and pull request steps still running, by thread and operation id. */
  readonly #remoteStepsInFlight = new Map<string, Promise<CodeOperationResult>>();
  /**
   * The host's own look at a thread's unconfirmed steps, by thread id. A look
   * the person starts, or a push or comment they retry, waits for it, and it
   * waits for a push or comment already being sent: a count of the person's
   * comments taken around a new post would credit that post to the lost one.
   */
  readonly #settlementsInFlight = new Map<string, Promise<unknown>>();
  readonly #overwritesInFlight = new Set<{
    readonly checkoutRoot: string;
    readonly settled: Promise<unknown>;
  }>();

  closeRepositoryTests(): Promise<void> {
    return this.#testRuns.close();
  }

  onRepositoryTestPassed(listener: RepositoryTestPassedListener): () => void {
    return this.#testRuns.onPassed(listener);
  }

  /** Counts reads, so the least recently read terminal reader is identifiable. */
  #terminalReadTick = 0;

  constructor(options: CodeOperationServiceOptions) {
    this.#options = options;
  }

  /**
   * A manual Office save shares the root with Git overwrites, even across
   * Projects with different checkout ids. Register before the callback starts.
   * A busy save must never run later against a different branch.
   */
  async withOfficeSave<T>(checkoutRoot: string, save: () => Promise<T>): Promise<T | undefined> {
    if (this.#overwriteInFlight(checkoutRoot) !== undefined) return undefined;
    return this.#overwriteCheckout(checkoutRoot, Promise.resolve().then(save));
  }

  /**
   * The host's automatic pull of a Project's own folder after a background
   * fetch. It takes the same per-checkout Git queue as the person's Pull and
   * registers as an overwrite of the folder, so a switch, restore or Pull
   * waits for it or is refused while it runs, and it never starts while
   * another overwrite runs. It waits while any turn in that folder runs, Plan
   * included: a turn that read a file before the pull would write its stale
   * copy back. The next fetch tries again. The remote branch was fetched just
   * before, so it is not fetched again.
   */
  async pullProjectFolder(
    input: {
      readonly checkoutId: string;
      readonly checkoutRoot: string;
      readonly remote: string;
      readonly expectedHeadOid: string;
      readonly expectedStateToken: string;
      readonly git: "host" | "confined";
      readonly timeoutMs: number;
    },
    signal?: AbortSignal,
  ): Promise<{
    readonly status: "applied" | "rejected" | "failed" | "unavailable" | "turn-running" | "busy";
  }> {
    const pull = this.#options.git.pull;
    if (pull === undefined) return { status: "unavailable" };
    if (this.#turnInCheckout(input.checkoutRoot)) return { status: "turn-running" };
    if (this.#overwriteInFlight(input.checkoutRoot) !== undefined) return { status: "busy" };
    const outcome = await this.#overwriteCheckout(
      input.checkoutRoot,
      pull({
        ...input,
        // The person's own setting, on their own folder: no thread's level
        // narrows it, and Strict already chose the confined Git.
        fetched: true,
        current: () => !signal?.aborted && !this.#turnInCheckout(input.checkoutRoot),
      }),
    );
    return { status: outcome.status };
  }

  /**
   * Whether the journal answers a repeated request to start this turn, so that
   * asking again launches nothing.
   */
  answersStart(threadId: ThreadId, operationId: CodeOperationId): boolean {
    const { frames } = this.#replay(threadId, operationId, 0, 256);
    for (const { event } of frames) {
      if (event.kind === "operation-result")
        return !isStaleRunningProviderTurn(event.result, frames);
    }
    return false;
  }

  async execute(
    windowId: WindowId,
    rawCommand: unknown,
    options: CodeOperationExecuteOptions = {},
  ): Promise<CodeOperationResult> {
    const command = decodeCodeOperationCommand(rawCommand);
    const release = this.#options.events.actingFor?.(command.operationId, options.actor);
    const starting =
      command.kind === "start-terminal"
        ? { threadId: String(command.threadId), terminalId: command.terminalId }
        : undefined;
    if (starting !== undefined) {
      let threadStarts = this.#startingTerminals.get(starting.threadId);
      if (threadStarts === undefined) {
        threadStarts = new Map();
        this.#startingTerminals.set(starting.threadId, threadStarts);
      }
      threadStarts.set(starting.terminalId, (threadStarts.get(starting.terminalId) ?? 0) + 1);
    }
    try {
      return await this.#executeAs(windowId, command, options);
    } finally {
      release?.();
      if (starting !== undefined) {
        const threadStarts = this.#startingTerminals.get(starting.threadId);
        if (threadStarts !== undefined) {
          const left = (threadStarts.get(starting.terminalId) ?? 1) - 1;
          if (left > 0) threadStarts.set(starting.terminalId, left);
          else threadStarts.delete(starting.terminalId);
          if (threadStarts.size === 0) this.#startingTerminals.delete(starting.threadId);
        }
      }
    }
  }

  /**
   * Whether a terminal of this thread is starting or running. A shell can hold
   * the thread's folder as its working directory with no turn going, so the
   * worktree cleanup counts it as work: a start is counted from the moment it
   * is asked for, and an owner only while its process still runs.
   */
  threadTerminalRunning(threadId: string): boolean {
    if ((this.#startingTerminals.get(threadId)?.size ?? 0) > 0) return true;
    for (const [terminalId, owner] of this.#terminalOwners) {
      if (owner.threadId !== threadId) continue;
      if (owner.starting !== undefined) return true;
      try {
        if (this.#options.terminals.attach(terminalId).status === "running") return true;
      } catch {
        // A terminal the port no longer knows is not running.
      }
    }
    return false;
  }

  /**
   * Live count of starting or running terminals per checkout thread, queried from
   * active owners and the terminal port so shells that exit on their own drop
   * out immediately without waiting for another terminal command.
   */
  runningTerminalCounts(): ReadonlyMap<string, number> {
    const activeByThread = new Map<string, Set<string>>();
    const recordActive = (threadId: string, terminalId: string) => {
      let active = activeByThread.get(threadId);
      if (active === undefined) {
        active = new Set();
        activeByThread.set(threadId, active);
      }
      active.add(terminalId);
    };
    for (const [threadId, threadStarts] of this.#startingTerminals) {
      for (const terminalId of threadStarts.keys()) {
        recordActive(threadId, terminalId);
      }
    }
    for (const [terminalId, owner] of this.#terminalOwners) {
      if (activeByThread.get(owner.threadId)?.has(terminalId) === true) continue;
      let active = owner.starting !== undefined;
      if (!active) {
        try {
          active = this.#options.terminals.attach(terminalId).status === "running";
        } catch {
          active = false;
        }
      }
      if (active) recordActive(owner.threadId, terminalId);
    }
    const counts = new Map<string, number>();
    for (const [threadId, active] of activeByThread) {
      if (active.size > 0) counts.set(threadId, active.size);
    }
    return counts;
  }

  async #executeAs(
    windowId: WindowId,
    command: CodeOperationCommand,
    options: CodeOperationExecuteOptions,
  ): Promise<CodeOperationResult> {
    if (!REMOTE_STEP_OPERATIONS.has(command.kind))
      return this.#executeDecoded(windowId, command, options);
    // The result that answers a retry is journaled only once the step has
    // run, so a second submission arriving while the first is still talking
    // to the remote would find nothing and push or post again. It waits for
    // the first instead, then answers from the journal like any retry.
    // Awaited only when one runs: with none, this step must be in flight
    // before a look could start and miss it.
    const settling = this.#settlementsInFlight.get(String(command.threadId));
    if (settling !== undefined) await settling;
    const key = `${String(command.threadId)}:${String(command.operationId)}`;
    for (
      let earlier = this.#remoteStepsInFlight.get(key);
      earlier !== undefined;
      earlier = this.#remoteStepsInFlight.get(key)
    )
      await earlier.catch(() => undefined);
    const running = (async () => {
      try {
        return await this.#executeDecoded(windowId, command, options);
      } finally {
        this.#remoteStepsInFlight.delete(key);
      }
    })();
    this.#remoteStepsInFlight.set(key, running);
    return running;
  }

  async #executeDecoded(
    windowId: WindowId,
    command: CodeOperationCommand,
    options: CodeOperationExecuteOptions,
  ): Promise<CodeOperationResult> {
    const recorded = recordableSender(options.sender);
    if (recorded.kind === "unrecordable")
      return this.#failed(command.operationId, "invalid", MESSAGE_SENDER_UNRECORDED, "refused");
    const { sender } = recorded;
    const resends =
      sender === undefined &&
      command.kind === "start-provider-turn" &&
      command.delivery === undefined
        ? this.#stoppedTurnSentAgain(command.threadId, command.prompt)
        : undefined;
    const turnSender = sender ?? resends?.sender;
    const hunkCommand = isSelectedHunkCommand(command);
    let hunkAdmissionCurrent: (() => boolean) | undefined;
    if (hunkCommand && options.admissionCurrent?.() !== true)
      return this.#failed(
        command.operationId,
        "unauthorized",
        "Checkout request is no longer current.",
      );
    const deliveredResult = (result: CodeOperationResult): CodeOperationResult => {
      if (requiresLiveCodeReviewAuthority(command) && options.admissionCurrent?.() === false)
        return this.#failed(
          command.operationId,
          "unauthorized",
          "The review request is no longer authorized.",
          "refused",
        );
      return command.kind === "start-provider-turn" &&
        command.delivery !== undefined &&
        result.kind === "provider-turn-state"
        ? decodeCodeOperationResult({ ...result, delivery: command.delivery })
        : result;
    };
    if (requiresLiveCodeReviewAuthority(command) && options.admissionCurrent?.() === false)
      return deliveredResult(
        this.#failed(
          command.operationId,
          "unauthorized",
          "The review request is no longer authorized.",
        ),
      );
    const initiator = options.initiator ?? "agent";
    // A provider terminal hands its keystrokes straight to the provider's own
    // program, past Octant's approvals, so no approval can stand in for the
    // person: only their own window, or a device they paired, opens one.
    if (
      initiator !== "user" &&
      ((command.kind === "start-terminal" && command.program === "provider") ||
        (command.kind === "write-terminal" &&
          this.#terminalOwners.get(command.terminalId)?.providerProgram === true))
    )
      return this.#failed(command.operationId, "unauthorized", PROVIDER_TERMINAL_PERSON_ONLY);
    // Switching a grant off only narrows authority, so losing the checkout
    // cannot stand in its way: it needs the thread and a window that can open
    // it, and nothing about the folder.
    if (command.kind === "revoke-terminal-browser-grant") {
      return this.#switchOffTerminalBrowserGrant(windowId, command, options.actor);
    }
    // Settling a step only records the person's word about the remote, so,
    // like switching a grant off, it needs the thread and not the folder.
    if (command.kind === "resolve-unconfirmed-step") {
      return this.#resolveUnconfirmedStep(windowId, command, initiator);
    }
    // A checkout thread imported from Octant still names Octant's worktree; its
    // first turn here moves it onto one of this host's own, and the turn then
    // starts there, as if the window had already seen the move.
    if (
      command.kind === "start-provider-turn" &&
      !command.expectedFirstTurn &&
      options.admissionCurrent?.() !== false &&
      String(this.#options.authority.readThread(command.threadId)?.checkoutId) ===
        String(command.checkoutId)
    ) {
      const continued = await this.#options.continueImportedThread?.(windowId, command.threadId);
      if (continued?.status === "refused")
        return deliveredResult(
          this.#failed(
            command.operationId,
            "unavailable",
            importedThreadContinuationMessage(continued.reason),
            "refused",
          ),
        );
      if (continued?.status === "continued")
        return this.#executeDecoded(
          windowId,
          { ...command, checkoutId: continued.checkoutId },
          options,
        );
    }
    const scope = await this.#scope(windowId, command, codeOperationReachScope(command.kind));
    if ("failure" in scope) return this.#failed(command.operationId, scope.failure, scope.message);
    if (hunkCommand && options.admissionCurrent?.() !== true)
      return this.#failed(
        command.operationId,
        "unauthorized",
        "Checkout request is no longer current.",
      );
    // A `remote-root` checkout is never a folder of this host. A server
    // Project's thread runs its turns there, with the server's tools; every
    // other operation here (terminals, tests, Git, files, pull requests)
    // would act on this host, so it is refused before any root is resolved.
    // A thread the retired SSH target build left runs nothing.
    if (scope.checkout.kind === "remote-root") {
      if (this.#options.holdsServerThread?.(scope.thread) !== true) {
        return this.#failed(command.operationId, "unavailable", REMOTE_FOLDER_UNAVAILABLE);
      }
      const serverGit =
        SERVER_GIT_OPERATIONS.has(command.kind) || SERVER_PULL_REQUEST_OPERATIONS.has(command.kind)
          ? this.#options.serverGit?.(scope.thread)
          : undefined;
      const serverTests = SERVER_TEST_OPERATIONS.has(command.kind)
        ? this.#options.serverRepositoryTests?.(scope.thread)
        : undefined;
      if (
        !SERVER_THREAD_OPERATIONS.has(command.kind) &&
        serverGit === undefined &&
        serverTests === undefined
      ) {
        return this.#failed(command.operationId, "unavailable", SERVER_OPERATION_UNAVAILABLE);
      }
      // A turn's connectors are checked where they are resolved: a connector
      // reached over an address is offered here, and anything that runs a
      // program on this computer is refused there.
    }
    if (
      command.kind === "start-provider-turn" &&
      command.expectedFirstTurn &&
      (initiator !== "user" ||
        options.typedByPerson !== true ||
        options.admissionCurrent?.() !== true ||
        command.typedByPerson !== true ||
        isRoutineHostScope(windowId) ||
        String(command.sessionId) !== String(command.operationId) ||
        scope.thread.version !== command.expectedFirstTurn.threadVersion ||
        command.delivery ||
        command.attachmentIds ||
        command.executionPolicy ||
        command.sideChatReturns ||
        command.toolCatalogHandoff ||
        command.freshContext ||
        command.contextInputPolicy ||
        command.extensionSelections ||
        command.computerUseSelection ||
        command.computerUseDestination ||
        command.reviewFindingReferences ||
        command.pullRequestLineNotesSource ||
        command.threadMentionIds ||
        command.fileMentionPaths ||
        command.canvasSelections)
    )
      return this.#failed(
        command.operationId,
        "unauthorized",
        "Review this moved thread before sending a message.",
        "refused",
      );
    if (command.kind === "start-provider-turn" && command.delivery !== undefined) {
      const delivery =
        this.#agentResultDelivery(command) ??
        this.#sideTaskReportDelivery(command, windowId) ??
        this.#hostOnlyDelivery(command, windowId);
      if (delivery !== undefined) return delivery;
    }
    if (command.kind === "start-provider-turn" && command.delivery === undefined) {
      const admitted = await this.#admitTurnPrompt(command);
      if (admitted.kind === "refused")
        return deliveredResult(
          this.#failed(command.operationId, admitted.category, admitted.message, "refused"),
        );
      if (admitted.kind === "rewritten")
        return this.#executeDecoded(
          windowId,
          { ...command, prompt: admitted.prompt },
          sender === undefined
            ? options
            : {
                ...options,
                sender: messageSenderAfterEdit(sender, admitted.sent, admitted.rewritten),
              },
        );
    }
    const replay = this.#replay(command.threadId, command.operationId, 0, 256);
    const existing = replay.frames.find(
      (
        frame,
      ): frame is CodeOperationEventFrame & {
        readonly event: { readonly kind: "operation-result"; readonly result: CodeOperationResult };
      } => frame.event.kind === "operation-result",
    );
    // A start consumes the move's one submission even when no result
    // survived. Omitting the first-turn fields on replay cannot unlock it.
    const movedStart =
      command.kind === "start-provider-turn" &&
      replay.frames.some(
        ({ event }) => event.kind === "conversation-turn-started" && event.moveContinuation,
      );
    if (
      existing === undefined &&
      (movedStart ||
        (command.kind === "start-provider-turn" &&
          command.expectedFirstTurn &&
          replay.frames.length))
    )
      return this.#failed(
        command.operationId,
        "unavailable",
        "Check the moved thread before sending another message.",
        "refused",
      );
    if (existing !== undefined) {
      // A start stopped after its `running` result was journaled (one
      // recovered after a restart) carries its stop as a later result. That
      // one answers, not the stale `running` beside it.
      const stoppedStart =
        command.kind === "start-provider-turn"
          ? replay.frames.findLast(
              (
                frame,
              ): frame is CodeOperationEventFrame & {
                readonly event: {
                  readonly kind: "operation-result";
                  readonly result: CodeOperationResult;
                };
              } =>
                frame !== existing &&
                frame.event.kind === "operation-result" &&
                isTerminalSettlement(frame.event),
            )
          : undefined;
      if (stoppedStart !== undefined) return deliveredResult(stoppedStart.event.result);
      if (
        command.kind === "start-provider-turn" &&
        !movedStart &&
        !command.expectedFirstTurn &&
        isStaleRunningProviderTurn(existing.event.result, replay.frames)
      ) {
        return deliveredResult(
          await this.#recoverStaleProviderTurn(
            windowId,
            command,
            scope.thread,
            scope.checkout,
            existing.event.result,
            deliveredResult(this.#providerResult(command.operationId, { state: "interrupted" })),
            options.admissionCurrent,
            options.routineRun,
            options.coordinatorHostTurn === true && options.routineRun === undefined,
            // The turn's first start decided whose it is. Who asks to recover it
            // may hold less, and never adds to it.
            this.#coordinatorScopeOrigin(windowId, scope.thread, options) === undefined
              ? undefined
              : this.#options.coordinatorScopeOriginOfTurn(String(command.operationId)),
          ),
        );
      }
      if (command.kind === "start-provider-turn") {
        const settlementCursor = this.#unfinishedSettlementCursor(
          command.threadId,
          command.operationId,
          existing.event.result,
          replay,
        );
        if (settlementCursor !== undefined) {
          return deliveredResult(
            await this.#interruptUnfinishedSettlement(
              command.threadId,
              command.operationId,
              settlementCursor,
            ),
          );
        }
      }
      return deliveredResult(existing.event.result);
    }

    const modelRefusal =
      command.kind === "start-provider-turn"
        ? this.#modelRefusal(scope.thread, askedInWindow(windowId, options))
        : undefined;
    if (modelRefusal !== undefined) {
      return this.#failed(command.operationId, "unauthorized", modelRefusal);
    }

    if (command.kind === "start-provider-turn" && options.admissionCurrent?.() === false) {
      return this.#failed(
        command.operationId,
        "unauthorized",
        "Turn admission is no longer current.",
        "refused",
      );
    }

    this.#options.onScopedOperation?.({
      windowId,
      command,
      thread: scope.thread,
      checkout: scope.checkout,
      executeOptions: options,
      ...(options.limitRecovery === true || resends !== undefined ? { resent: true } : {}),
    });

    const scopeOrigin = this.#coordinatorScopeOrigin(windowId, scope.thread, options);
    let result: CodeOperationResult;
    let resultCursor = replay.nextCursor;
    /** A Stop journaled this start's result while it was still preparing. */
    let journaledByStop: CodeOperationResult | undefined;
    const gate = await this.#authorize(windowId, command, scope.thread, scope.checkout, initiator);
    if (hunkCommand && options.admissionCurrent?.() !== true)
      return this.#failed(
        command.operationId,
        "unauthorized",
        "Checkout request is no longer current.",
      );
    if (gate !== "allow") {
      result = this.#failed(
        command.operationId,
        gate,
        gate === "waiting" ? "Operation requires approval." : "Operation is unauthorized.",
      );
      if (gate === "waiting") {
        const alreadyWaiting = replay.frames.some(
          (frame) => frame.event.kind === "operation-state" && frame.event.state === "waiting",
        );
        if (!alreadyWaiting) {
          this.#options.events.append({
            threadId: command.threadId,
            operationId: command.operationId,
            expectedCursor: replay.nextCursor,
            event: { kind: "operation-state", state: "waiting" },
          });
        }
        return result;
      }
    } else if (command.kind === "write-terminal" || command.kind === "resize-terminal") {
      // Keystrokes and resizes reach a shell that is already open. The owner
      // record ties that terminal to this window, thread, and checkout — the
      // authority the root resolution established when the shell opened.
      // Resolving the root again spawned git four times per key and held
      // typing to about three characters a second.
      result = await this.#terminalInput(command, windowId, scope.thread, scope.checkout);
    } else {
      const root = await this.#options.authority.resolveCheckoutRoot(
        windowId,
        scope.thread,
        scope.checkout,
      );
      if (root === undefined)
        result = this.#failed(
          command.operationId,
          "unavailable",
          "Checkout authority is unavailable.",
        );
      else {
        if (hunkCommand)
          hunkAdmissionCurrent = this.#checkoutCurrent(
            windowId,
            scope.thread,
            scope.checkout,
            root,
            options.admissionCurrent,
          );
        const recordedStart = replay.frames.find(
          (
            frame,
          ): frame is CodeOperationEventFrame & {
            readonly event: Extract<
              CodeOperationEvent,
              { readonly kind: "conversation-turn-started" }
            >;
          } => frame.event.kind === "conversation-turn-started",
        );
        if (
          command.kind === "start-provider-turn" &&
          recordedStart !== undefined &&
          !sameConversationStart(recordedStart.event, command, scope.thread)
        ) {
          result = this.#failed(
            command.operationId,
            "invalid",
            "Provider turn identity does not match durable conversation evidence.",
          );
        } else {
          const starting =
            command.kind !== "start-provider-turn"
              ? ({ status: "ok", attachments: [] } as const)
              : recordedStart === undefined
                ? this.#startingAttachments(command.threadId, command.attachmentIds)
                : ({ status: "ok", attachments: recordedStart.event.attachments ?? [] } as const);
          if (starting.status === "unknown") {
            result = this.#failed(
              command.operationId,
              "invalid",
              "An image attached to this turn is no longer staged.",
            );
          } else {
            // Held without Auto by what started it: a recorded start that ran
            // without it, or a continuation of a held turn that did. Carried
            // to the running turn explicitly, never inferred from the thread.
            const startWithoutAuto =
              recordedStart?.event.autoApprove === false ||
              options.continuesHeldTurn?.autoApprove === false;
            const turnThread =
              command.kind === "start-provider-turn"
                ? accessWithinProjectLimit(
                    threadForTurn(
                      scope.thread,
                      turnAccessPosture(
                        scope.thread,
                        command,
                        recordedStart?.event.executionPolicy,
                        this.#options.isCoordinatorThread?.(String(scope.thread.id)) === true,
                        () => this.#options.threadStrict?.(scope.thread) ?? true,
                        options.routineRun,
                      ),
                      turnAutoApprove(scope.thread, command, options.routineRun, startWithoutAuto),
                    ),
                    this.#options.projectAccessLimit?.(scope.thread),
                  )
                : scope.thread;
            // A writing turn holds its checkout against an in-place restore
            // from before its checkpoint is captured until the runtime has
            // either taken it on, and so reports it live, or let it go.
            const startingTurn =
              command.kind === "start-provider-turn"
                ? this.#holdStartingTurn(
                    turnThread,
                    command.operationId,
                    root,
                    deliveredResult(
                      this.#providerResult(command.operationId, { state: "interrupted" }),
                    ),
                  )
                : undefined;
            // A start stopped while it prepares is refused at its next
            // admission check, at the latest just before the runtime takes it on.
            let inputCurrent: (() => boolean) | undefined;
            let moveCurrent: (() => boolean) | undefined;
            const preparationCurrent = () =>
              startingTurn?.cancelled !== true &&
              options.admissionCurrent?.() !== false &&
              moveCurrent?.() !== false;
            const admissionCurrent =
              startingTurn === undefined
                ? options.admissionCurrent
                : () => preparationCurrent() && inputCurrent?.() !== false;
            try {
              // Held first, so no restore starts after this; one already
              // overwriting the files finishes before the checkpoint is taken.
              const restoring =
                startingTurn === undefined
                  ? undefined
                  : this.#overwriteInFlight(root.checkoutRoot, turnFolders(startingTurn));
              if (restoring !== undefined) await restoring;
              let turnRefusal =
                command.kind === "start-provider-turn"
                  ? (this.#refuseInvalidAgentRunDelivery(command) ??
                    this.#refuseInvalidSideTaskReportDelivery(command, windowId))
                  : undefined;
              const admissionRefusal = () =>
                this.#failed(
                  command.operationId,
                  "unauthorized",
                  "Turn admission is no longer current.",
                  "refused",
                );
              // A start stopped while it waited for a restore captures no
              // checkpoint only to throw it away.
              if (
                command.kind === "start-provider-turn" &&
                recordedStart === undefined &&
                turnRefusal === undefined &&
                admissionCurrent?.() === false
              ) {
                turnRefusal = admissionRefusal();
              }
              if (
                command.kind === "start-provider-turn" &&
                recordedStart === undefined &&
                turnRefusal === undefined
              ) {
                if (options.prepareTurnInput !== undefined) {
                  try {
                    inputCurrent = await options.prepareTurnInput({
                      threadId: command.threadId,
                      checkoutRoot: root.checkoutRoot,
                      current: preparationCurrent,
                      signal: AbortSignal.timeout(10_000),
                    });
                  } catch {
                    inputCurrent = undefined;
                  }
                  if (inputCurrent === undefined || admissionCurrent?.() === false)
                    turnRefusal = admissionRefusal();
                }
              }
              // A server thread's agent works with the server's file tools, and
              // this host's attachments folder is not there: a file the turn
              // would name by path is copied to the thread's folder on the
              // server before the start is journaled, so a copy that fails
              // leaves no turn behind; with no transfer it is refused.
              const serverFiles =
                command.kind === "start-provider-turn" &&
                recordedStart === undefined &&
                turnRefusal === undefined &&
                this.#options.holdsServerThread?.(turnThread) === true
                  ? partitionAttachedFiles(starting.attachments).files.filter(
                      (reference) =>
                        this.#options.takesFileNatively?.(turnThread, reference.mediaType) !== true,
                    )
                  : [];
              if (serverFiles.length > 0) {
                const transfer = this.#options.transferServerAttachments;
                const inputs =
                  transfer === undefined
                    ? undefined
                    : await this.#attachmentInputs(command.threadId, serverFiles);
                const transferred =
                  transfer === undefined || inputs === undefined
                    ? undefined
                    : await transfer(turnThread, inputs);
                if (transferred?.status === "transferred") {
                  this.#serverAttachmentPaths.set(String(command.operationId), transferred.files);
                } else {
                  turnRefusal = this.#failed(
                    command.operationId,
                    transfer === undefined ? "unsupported" : "unavailable",
                    transfer === undefined
                      ? SERVER_PROJECT_FILE_ATTACHMENT_REFUSAL
                      : (transferred?.message ?? "A file attached to this turn is unavailable."),
                    "refused",
                  );
                }
              }
              // Images for a model that cannot read them are described before
              // the start is journaled, so the start records who described
              // each one and a restart sends the same words again.
              let describedImages: DescribedStartImages | undefined;
              if (
                command.kind === "start-provider-turn" &&
                recordedStart === undefined &&
                turnRefusal === undefined &&
                partitionAttachedFiles(starting.attachments).images.length > 0 &&
                this.#options.describeImages !== undefined &&
                this.#options.supportsAttachments?.(turnThread) !== true
              ) {
                // A Stop while the images are described sends no further one.
                const describing = new AbortController();
                const watch = setInterval(() => {
                  if (!preparationCurrent()) describing.abort();
                }, 250);
                const described = await this.#describeStartImages(
                  turnThread,
                  partitionAttachedFiles(starting.attachments).images,
                  describing.signal,
                ).finally(() => clearInterval(watch));
                if (described.status === "refused") {
                  turnRefusal = this.#failed(
                    command.operationId,
                    "invalid",
                    described.reason,
                    "refused",
                  );
                } else {
                  describedImages = described.images;
                }
              }
              if (
                command.kind === "start-provider-turn" &&
                recordedStart === undefined &&
                turnRefusal === undefined
              ) {
                // A server folder is no folder of this host: Git here never
                // captures a path that only names it there.
                const checkpoint =
                  scope.checkout.kind === "remote-root"
                    ? undefined
                    : await this.#checkpoint(turnThread, scope.checkout.id, root.checkoutRoot);
                if (checkpoint !== undefined && startingTurn !== undefined)
                  startingTurn.freshCheckpoint = true;
                if (command.expectedFirstTurn) {
                  moveCurrent = await this.#options.inspectMovedTurn?.({
                    thread: scope.thread,
                    checkout: scope.checkout,
                    operationId: command.operationId,
                    root: root.checkoutRoot,
                  });
                  // No await between this read and journaling the start.
                  const history = this.#options.events.historyForThread(command.threadId);
                  if (
                    !moveCurrent ||
                    !moveCurrent() ||
                    history.status !== "ok" ||
                    history.frames.some((frame) => frame.event.kind === "conversation-turn-started")
                  )
                    return this.#failed(
                      command.operationId,
                      "unavailable",
                      "Check the moved checkout and setup before sending a message.",
                      "refused",
                    );
                }
                // Check again after the asynchronous checkpoint so a changed generation or
                // an intervening parent admission cannot acquire a stale delivery mark.
                const afterCheckpoint =
                  this.#agentResultDelivery(command) ??
                  this.#sideTaskReportDelivery(command, windowId) ??
                  this.#hostOnlyDelivery(command, windowId);
                if (afterCheckpoint !== undefined) {
                  // The delivery's own result stands, unless a Stop already
                  // journaled this start; then a Stop has nothing more to journal.
                  if (startingTurn?.journaled === true) return startingTurn.stopped;
                  if (startingTurn !== undefined) startingTurn.journaled = true;
                  return afterCheckpoint;
                }
                const admitted = admissionCurrent?.() !== false;
                if (admitted) this.#options.requireAccountRunsThreads?.(turnThread);
                if (!admitted) {
                  turnRefusal = admissionRefusal();
                } else if (!this.#markSideTaskReports(command)) {
                  turnRefusal = this.#failed(
                    command.operationId,
                    "unavailable",
                    SIDE_TASK_REPORT_MARK_REFUSAL,
                    "refused",
                  );
                } else if (
                  !markHelperQuestionsRead(
                    command.delivery,
                    String(command.threadId),
                    this.#options.helperQuestions,
                  )
                ) {
                  turnRefusal = this.#failed(
                    command.operationId,
                    "unavailable",
                    HELPER_QUESTION_MARK_REFUSAL,
                    "refused",
                  );
                } else {
                  // A delivery the host composed is not the person
                  // re-engaging: it keeps the thread's rest, a snooze too.
                  if (
                    command.delivery?.kind === "side-task-report" ||
                    command.delivery?.kind === "delegation-result" ||
                    command.delivery?.kind === "helper-question"
                  )
                    this.#options.onSideTaskReportAdmitted?.(command.threadId);
                  this.#options.events.append({
                    threadId: command.threadId,
                    operationId: command.operationId,
                    expectedCursor: resultCursor,
                    event: {
                      kind: "conversation-turn-started",
                      ...(command.expectedFirstTurn ? { moveContinuation: true as const } : {}),
                      // Read from the person's own message, never a delivery
                      // the host composed; no tracker is asked for anything.
                      ...(command.delivery === undefined
                        ? recordedTrackerMentions(this.#options.evidence.readNow?.(command.prompt))
                        : {}),
                      ...(command.toolCatalogHandoff === undefined
                        ? {}
                        : { toolCatalogHandoff: command.toolCatalogHandoff }),
                      ...(command.freshContext === undefined
                        ? {}
                        : { freshContext: command.freshContext }),
                      providerInstanceId: scope.thread.providerInstanceId,
                      modelId: scope.thread.modelId,
                      sessionId: command.sessionId,
                      prompt: command.prompt,
                      checkoutId: scope.checkout.id,
                      ...(command.reviewFindingReferences === undefined
                        ? {}
                        : { reviewFindingReferences: command.reviewFindingReferences }),
                      ...(command.threadMentionIds === undefined ||
                      command.threadMentionIds.length === 0
                        ? {}
                        : { threadMentionIds: command.threadMentionIds }),
                      ...(command.extensionSelections === undefined ||
                      command.extensionSelections.length === 0
                        ? {}
                        : { extensionSelections: command.extensionSelections }),
                      executionPolicy: turnThread.executionPolicy,
                      ...heldTurnAutoApprove(
                        scope.thread,
                        // The turn's own level, before a Strict
                        // coordinator's Plan, which is no choice made for it.
                        turnAccessPosture(
                          scope.thread,
                          command,
                          undefined,
                          false,
                          () => false,
                          options.routineRun,
                        ),
                        turnThread,
                        options.continuesHeldTurn !== undefined,
                      ),
                      ...(command.delivery === undefined ? {} : { delivery: command.delivery }),
                      ...(turnSender === undefined ? {} : { sender: turnSender }),
                      ...(scopeOrigin === undefined ? {} : { coordinatorScopeOrigin: scopeOrigin }),
                      ...(starting.attachments.length === 0
                        ? {}
                        : { attachments: starting.attachments }),
                      ...(describedImages === undefined ? {} : { describedImages }),
                      ...(checkpoint === undefined ? {} : { checkpoint }),
                    },
                  });
                  resultCursor += 1;
                  // After the start, before the runtime: a turn with no mark
                  // is not the person's words, so a missing mark is the safe side.
                  if (options.typedByPerson === true && command.delivery === undefined) {
                    this.#options.markTurnTyped?.({
                      threadId: String(command.threadId),
                      projectId: String(scope.thread.projectId),
                      turnId: String(command.operationId),
                    });
                  }
                }
              }
              try {
                result =
                  turnRefusal !== undefined
                    ? turnRefusal
                    : await this.#execute(
                        command,
                        windowId,
                        turnThread,
                        scope.checkout,
                        root,
                        starting.attachments,
                        admissionCurrent,
                        initiator,
                        options.routineRun,
                        initiator === "user" &&
                          options.limitRecovery !== true &&
                          (options.actor === undefined || options.actor.kind === "local-user"),
                        options.actor,
                        options.typedByPerson === true &&
                          command.kind === "start-provider-turn" &&
                          command.delivery === undefined
                          ? options.connectorTransferSignal
                          : undefined,
                        startWithoutAuto,
                        options.pushesNamedHead === true && initiator === "agent",
                        options.coordinatorHostTurn === true && options.routineRun === undefined,
                        options.recordAuthorityRefusal,
                        scopeOrigin,
                      );
              } catch (error) {
                const category =
                  error instanceof ReviewFindingServiceError ? error.failure : ("failed" as const);
                // The renderer sees only the category. Without the reason in the
                // host log, a refused result and a thrown one read the same.
                console.warn(
                  `Octant code operation ${command.kind} failed unexpectedly: ${(error instanceof Error ? error.message : String(error)).slice(0, 400)}`,
                );
                result = this.#failed(command.operationId, category, "Operation failed.");
              }
              // The refusal came from the person stopping the turn, not from
              // lost authority, so the start reads as a stopped turn.
              if (
                startingTurn?.cancelled === true &&
                "admission" in result &&
                result.admission === "refused"
              ) {
                result = startingTurn.stopped;
              }
            } finally {
              if (startingTurn !== undefined) this.#startingTurns.delete(startingTurn);
            }
            // Nothing awaits between here and the append below, so a Stop
            // still holding this start either journaled first or never will.
            if (startingTurn?.journaled === true) journaledByStop = startingTurn.stopped;
            else if (
              startingTurn !== undefined &&
              options.acceptanceCurrent !== undefined &&
              result.kind === "provider-turn-state" &&
              (result.state === "running" || result.state === "waiting")
            ) {
              // A claimed start is decided here, in one step with its append:
              // the person's Stop first, then the claim's own final check. A
              // Stop or a Disable that landed while the controller took the
              // turn on would otherwise find `running` journaled and the turn
              // launched after it.
              if (startingTurn.cancelled && startingTurn.stopRequestedBy !== undefined) {
                this.#journalStoppedStart(startingTurn);
                journaledByStop = startingTurn.stopped;
              } else {
                if (!options.acceptanceCurrent())
                  result = this.#failed(
                    command.operationId,
                    "unauthorized",
                    "Turn admission is no longer current.",
                    "refused",
                  );
                startingTurn.journaled = true;
              }
            } else if (startingTurn !== undefined) startingTurn.journaled = true;
          }
        }
      }
    }
    if (hunkCommand && hunkAdmissionCurrent?.() !== true) {
      // A launched write can finish after authority retires. Keep only its private
      // outcome so the same operation cannot be replayed as a second mutation.
      // Fresh comparison bytes and native failure detail never cross this fence.
      if (result.kind === "git-mutation-state") {
        const outcome = decodeCodeOperationResult({
          kind: result.kind,
          operationId: result.operationId,
          gitOperationId: result.gitOperationId,
          mutation: result.mutation,
          state: result.state,
          ...(result.reason === undefined ? {} : { reason: result.reason }),
        });
        this.#options.events.append({
          threadId: command.threadId,
          operationId: command.operationId,
          expectedCursor: resultCursor,
          event: { kind: "operation-result", result: outcome },
        });
        return this.#failed(
          command.operationId,
          "unauthorized",
          "Checkout authority changed after this request began. The checkout may have changed. Refresh Review from an authorized window before trying again.",
        );
      }
      return this.#failed(
        command.operationId,
        "unauthorized",
        "Checkout authority changed. Refresh Review before trying again.",
      );
    }
    if (journaledByStop !== undefined) return journaledByStop;
    // A window asks for a thread's shell when the thread opens and again while
    // it stays in front, before any shell exists. Nothing happened on the
    // thread, so the answer is not journaled: each row moved the thread's
    // activity sequence, which sent a thread the person had just read back to
    // Ready for review, and one open thread wrote a row every few seconds.
    if (
      command.kind === "attach-terminal" &&
      result.kind === "terminal-state" &&
      result.state === "unavailable"
    )
      return result;
    result = deliveredResult(result);
    this.#options.events.append({
      threadId: command.threadId,
      operationId: command.operationId,
      expectedCursor: resultCursor,
      event: { kind: "operation-result", result },
    });
    if (
      (command.kind === "start-terminal" || command.kind === "attach-terminal") &&
      result.kind === "terminal-state" &&
      result.state === "running"
    ) {
      this.#activateTerminalOutput(command.terminalId, command.operationId, resultCursor + 1);
    } else if (command.kind === "stop-terminal" && result.kind === "terminal-state") {
      this.#deactivateTerminalOutput(command.terminalId);
    }
    if (
      command.kind === "update-review-finding" &&
      command.note !== undefined &&
      result.kind === "review-finding-state" &&
      result.finding.state === "resolved" &&
      result.finding.version === command.expectedVersion + 1 &&
      initiator === "user"
    ) {
      const lessonRefusal =
        options.onFindingResolved === undefined
          ? "Propose a repository lesson from a local window."
          : await options
              .onFindingResolved(result.finding, command.note)
              ?.catch(
                () => "The finding was resolved. The repository lesson could not be proposed.",
              );
      if (lessonRefusal !== undefined) return { ...result, lessonRefusal };
    }
    return result;
  }

  /** Why the thread's model may not take a turn now, by its own Project or its coordinator's. */
  #modelRefusal(thread: ThreadWithCheckout, shownIn?: WindowId): string | undefined {
    return this.#options.modelRule?.(String(thread.id), thread, shownIn)?.message;
  }

  /**
   * A4 recovery entry: when a start-provider-turn operation result says
   * `running` but no durable provider-turn launch/stream evidence exists,
   * reconstruct RuntimeTurnController state from the persisted conversation
   * start and invoke the runtime instead of returning the cached result.
   */
  async #recoverStaleProviderTurn(
    windowId: WindowId,
    command: Extract<CodeOperationCommand, { readonly kind: "start-provider-turn" }>,
    thread: ThreadWithCheckout,
    checkout: CodeCheckoutIdentity,
    cached: CodeOperationResult,
    stopped: CodeOperationResult,
    admissionCurrent?: () => boolean,
    routineRun?: CodeRoutineRun,
    coordinatorHostTurn = false,
    scopeOrigin?: CoordinatorScopeOrigin,
  ): Promise<CodeOperationResult> {
    // A stale turn can be resumed long after the Project's provider policy
    // changed, and this path starts a real provider session. The policy admits
    // every provider turn, so the same refusal as `execute()` applies before
    // any checkout authority or runtime work happens.
    const modelRefusal = this.#modelRefusal(thread);
    if (modelRefusal !== undefined) {
      return this.#failed(command.operationId, "unauthorized", modelRefusal);
    }
    // A turn the runtime still holds is the answer, and nothing is launched.
    // One that ended without a word would be launched anew, so its account is
    // asked as for a new turn, in the same step: a turn can end while this
    // request is on its way here.
    const live = this.#options.turns.liveTurnState?.(command.operationId);
    if (live !== undefined && admissionCurrent?.() !== false)
      return this.#providerResult(command.operationId, { state: live });
    this.#options.requireAccountRunsThreads?.(thread, command.operationId);
    const root = await this.#options.authority.resolveCheckoutRoot(windowId, thread, checkout);
    if (root === undefined) {
      return this.#failed(command.operationId, "unavailable", "Checkout authority is unavailable.");
    }
    const gate = await this.#authorize(windowId, command, thread, checkout);
    if (gate !== "allow") {
      return this.#failed(
        command.operationId,
        gate === "waiting" ? "waiting" : "unauthorized",
        gate === "waiting" ? "Operation requires approval." : "Operation is unauthorized.",
      );
    }
    // Nothing of the turn runs until the runtime has taken it on, and its
    // account can stop running threads while it is prepared. Asked as for a new
    // turn: another copy of the request may have run this one meanwhile, and
    // that answer is no leave to launch it again.
    const accountRunsThreads = () => {
      try {
        this.#options.requireAccountRunsThreads?.(thread);
        return true;
      } catch {
        return false;
      }
    };
    let answer: CodeOperationResult;
    // A recovered start prepares in the runtime like a new one, so it holds
    // its checkout against an in-place restore the same way.
    let startingTurn: StartingTurn | undefined;
    try {
      const frames = this.#replay(command.threadId, command.operationId, 0, 256).frames;
      const turnThread = accessWithinProjectLimit(
        threadForTurn(
          thread,
          turnAccessPosture(
            thread,
            command,
            recordedTurnAccessPosture(frames),
            this.#options.isCoordinatorThread?.(String(thread.id)) === true,
            () => this.#options.threadStrict?.(thread) ?? true,
            routineRun,
          ),
          turnAutoApprove(thread, command, routineRun, recordedTurnAutoApprove(frames) === false),
        ),
        this.#options.projectAccessLimit?.(thread),
      );
      const held = this.#holdStartingTurn(turnThread, command.operationId, root, stopped);
      startingTurn = held;
      const restoring = this.#overwriteInFlight(root.checkoutRoot, turnFolders(held));
      if (restoring !== undefined) await restoring;
      const recovered = await this.#providerTurn(
        command,
        windowId,
        turnThread,
        root.checkoutRoot,
        recordedTurnAttachments(frames),
        () => !held.cancelled && admissionCurrent?.() !== false && accountRunsThreads(),
        root.rootIdentity,
        routineRun,
        thread.workingFolderId === undefined ? undefined : root.workingDirectory,
        thread.workingFolderId === undefined ? undefined : root.rootCurrent,
        false,
        undefined,
        recordedTurnAutoApprove(frames) === false,
        coordinatorHostTurn && routineRun === undefined,
        undefined,
        scopeOrigin,
      );
      // Stopped before the runtime took it on: whatever the preparation then
      // answered (the admission refusal, or a failure of its own), the start
      // reads as stopped, as Stop may already have journaled. Its journal
      // still says `running`; without the stop on record, a retry of this
      // operation would recover and launch it again.
      const takenOn =
        recovered.kind === "provider-turn-state" &&
        (recovered.state === "running" || recovered.state === "waiting");
      if (held.journaled || (held.cancelled && !takenOn)) {
        this.#journalStoppedStart(held);
        return stopped;
      }
      if (takenOn) return recovered;
      answer =
        recovered.kind === "provider-turn-state" ||
        (recovered.kind === "operation-failed" && recovered.failure.category === "unauthorized")
          ? recovered
          : cached;
    } catch {
      if (startingTurn?.cancelled === true) {
        this.#journalStoppedStart(startingTurn);
        return stopped;
      }
      answer = this.#failed(command.operationId, "failed", "Provider turn recovery failed.");
    } finally {
      if (startingTurn !== undefined) this.#startingTurns.delete(startingTurn);
    }
    if (accountRunsThreads()) return answer;
    // Nothing was launched, and the account says why unless another copy of the
    // request got the turn meanwhile.
    this.#options.requireAccountRunsThreads?.(thread, command.operationId);
    return cached;
  }

  /** Fresh sends and replayed starts hold the same lease until the runtime
   * accepts them or a stop releases them, even if provider preparation stalls. */
  #holdStartingTurn(
    thread: ThreadWithCheckout,
    operationId: CodeOperationId,
    root: NonNullable<Awaited<ReturnType<CodeOperationAuthorityPort["resolveCheckoutRoot"]>>>,
    stopped: CodeOperationResult,
  ): StartingTurn {
    const turn: StartingTurn = {
      thread,
      operationId,
      checkoutRoot: root.checkoutRoot,
      extraFolders: [...(root.extraFolders ?? [])],
      ...(thread.workingFolderId && root.workingDirectory
        ? { providerRoot: root.workingDirectory }
        : {}),
      stopped,
      cancelled: false,
      stopRequestedBy: undefined,
      stopRequestedAs: undefined,
      journaled: false,
    };
    if (mayWriteToRepository(thread.executionPolicy)) {
      if (turnFolders(turn).some((folder) => this.#threadsWritingIn(folder, thread.id).length > 0))
        turn.overlappingWriter = true;
      for (const other of this.#startingTurns) {
        if (turnFoldersOverlap(turn, other) && other.thread.id !== thread.id)
          other.overlappingWriter = true;
      }
    }
    this.#startingTurns.add(turn);
    return turn;
  }

  #turnInThread(threadId: ThreadId): boolean {
    if (this.#options.turns.holdsTurn?.(threadId) === true) return true;
    for (const turn of this.#startingTurns) if (turn.thread.id === threadId) return true;
    return false;
  }

  #turnInCheckout(checkoutRoot: string): boolean {
    for (const turn of this.#startingTurns) if (turn.checkoutRoot === checkoutRoot) return true;
    return this.#options.turns.turnRunningIn?.(checkoutRoot) !== false;
  }

  /**
   * Journal a stopped start's result unless the start already did. It reads
   * as stopped in the transcript and counts as settled, so a retry of its
   * operation answers from the journal instead of launching it.
   */
  #journalStoppedStart(starting: StartingTurn): void {
    if (starting.journaled) return;
    try {
      let cursor = 0;
      let marked = false;
      for (;;) {
        const page = this.#replay(starting.thread.id, starting.operationId, cursor, 256);
        cursor = page.nextCursor;
        marked ||= page.frames.some(
          (frame) => frame.event.kind === "conversation-turn-stop-requested",
        );
        if (page.frames.length < 256) break;
      }
      // A Stop command reads as a cancellation: the marker goes on
      // record ahead of the interrupted result, the same order the runtime's
      // own marker takes on a live turn. A runtime that had taken the start
      // on already wrote it when the same Stop reached it.
      if (starting.stopRequestedBy !== undefined && !marked) {
        this.#options.events.append({
          threadId: starting.thread.id,
          operationId: starting.operationId,
          expectedCursor: cursor,
          event: { kind: "conversation-turn-stop-requested" },
          ...(starting.stopRequestedAs === undefined
            ? {}
            : { journaledAs: starting.stopRequestedAs }),
        });
        cursor += 1;
      }
      this.#options.events.append({
        threadId: starting.thread.id,
        operationId: starting.operationId,
        expectedCursor: cursor,
        event: {
          kind: "operation-result",
          result:
            starting.stopRequestedBy === "person" || starting.stopped.kind !== "provider-turn-state"
              ? starting.stopped
              : {
                  ...starting.stopped,
                  failure: { category: "failed", message: STOPPED_BY_ANOTHER },
                },
        },
      });
      starting.journaled = true;
    } catch {
      // The Stop still stands; a start that settles later journals its own
      // result instead.
    }
  }

  /**
   * Page the operation journal: the change list is written at settle, so it
   * can sit after the first 256 frames of a long turn.
   */
  #unfinishedSettlementCursor(
    threadId: ThreadId,
    operationId: CodeOperationId,
    result: CodeOperationResult,
    first: {
      readonly frames: ReadonlyArray<CodeOperationEventFrame>;
      readonly nextCursor: number;
    },
  ): number | undefined {
    if (result.kind !== "provider-turn-state" || result.state !== "running") return undefined;
    let frames = first.frames;
    let nextCursor = first.nextCursor;
    let hasChangedFiles = false;
    for (;;) {
      if (frames.some((frame) => frame.event.kind === "conversation-turn-changed-files"))
        hasChangedFiles = true;
      if (frames.some((frame) => isTerminalSettlement(frame.event))) return undefined;
      if (frames.length < 256) break;
      const last = frames.at(-1);
      if (last === undefined) break;
      const page = this.#replay(threadId, operationId, last.cursor, 256);
      frames = page.frames;
      nextCursor = page.nextCursor;
      if (frames.length === 0) break;
    }
    return hasChangedFiles ? nextCursor : undefined;
  }

  /**
   * Settlement had already journalled the change list, then the host stopped
   * before a terminal state. Do not relaunch; mark the turn interrupted so a
   * reopened client does not follow a running result forever.
   */
  #interruptUnfinishedSettlement(
    threadId: ThreadId,
    operationId: CodeOperationId,
    expectedCursor: number,
  ): CodeOperationResult {
    this.#options.events.append({
      threadId,
      operationId,
      expectedCursor,
      event: { kind: "operation-state", state: "interrupted" },
    });
    return decodeCodeOperationResult({
      kind: "provider-turn-state",
      operationId,
      state: "interrupted",
    });
  }

  /**
   * One operation's records, read by its id alone, for the host caller that
   * owns it. It only reads: nothing is replayed, recovered or settled, so a
   * look can never start, end or relaunch the turn it looks at. A turn that
   * ended waiting on the person reads as that wait with its open asks, never
   * as running.
   */
  observeOperation(operationId: string): CodeOperationObservation {
    let read: ReturnType<NonNullable<CodeOperationEventPort["replayOperation"]>>;
    try {
      // Called on the port itself: the host's event store reads its own journal.
      const replayed = this.#options.events.replayOperation?.(decodeCodeOperationId(operationId));
      if (replayed === undefined) return { status: "read-failed" };
      read = replayed;
    } catch {
      return { status: "read-failed" };
    }
    if (read.status !== "ok") return { status: "read-failed" };
    const records: CodeOperationObservedRecord[] = [];
    // The same asks the runtime counts as open on a turn: a provider's
    // question or approval, until its answer or settlement is on record.
    const questions = new Set<string>();
    const approvals = new Set<string>();
    for (const { event, threadId, occurredAt: at } of read.frames) {
      if (event.kind === "conversation-turn-started") {
        records.push({
          kind: "started",
          at,
          threadId: String(threadId),
          sessionId: String(event.sessionId),
          promptDigest: event.prompt.digest,
        });
      } else if (event.kind === "conversation-turn-stop-requested") {
        records.push({ kind: "stop-requested", at });
      } else if (event.kind === "operation-result") {
        const result = event.result;
        if (result.kind === "provider-turn-state")
          records.push({
            kind: "result",
            at,
            threadId: String(threadId),
            state: result.state,
            ...(result.failure === undefined ? {} : { failure: result.failure }),
          });
        else if (result.kind === "operation-failed")
          records.push({
            kind: "result",
            at,
            threadId: String(threadId),
            state: "refused",
            failure: result.failure,
          });
      } else if (event.kind === "operation-state") {
        if (event.state !== "running")
          records.push({
            kind: "state",
            at,
            threadId: String(threadId),
            state: event.state,
            ...(event.failure === undefined ? {} : { failure: event.failure }),
          });
      } else if (event.kind === "input-requested" && event.harness !== true) {
        questions.add(event.requestId);
      } else if (event.kind === "approval-requested") {
        approvals.add(String(event.approvalId));
      } else if (event.kind === "approval-answered" || event.kind === "owner-approval-settled") {
        approvals.delete(String(event.approvalId));
      } else if (event.kind === "input-settled") {
        (event.ask === "approval" ? approvals : questions).delete(event.requestId);
      }
    }
    return {
      status: "read",
      records,
      openAsks: [
        ...[...questions].map((requestId) => ({ ask: "question" as const, requestId })),
        ...[...approvals].map((requestId) => ({ ask: "approval" as const, requestId })),
      ],
    };
  }

  /**
   * The host's own interrupt of one operation, for the host caller that owns
   * it. Unlike the person's Stop it writes no stop marker, so the turn reads
   * as cut off by its owner and not as the person's cancellation. A start
   * still preparing is journaled stopped at once and never reaches `running`;
   * a live turn is stopped through the runtime. Host-only: no command or
   * route reaches it.
   *
   * `not-found`: nothing runs, prepares or is journaled for the id. `ended`:
   * the operation already has its end on record. A journal that needs a
   * snapshot throws, as every operation read here does.
   */
  async interruptOperation(input: {
    readonly threadId: ThreadId;
    readonly operationId: CodeOperationId;
  }): Promise<"interrupted" | "not-found" | "ended"> {
    for (const starting of this.#startingTurns) {
      if (
        String(starting.thread.id) !== String(input.threadId) ||
        String(starting.operationId) !== String(input.operationId)
      )
        continue;
      // Left without `stopRequestedBy`, so its journal holds the interrupted
      // result alone. Journaled before anything awaits, so the start, which
      // answers from this record, cannot append `running` first.
      starting.cancelled = true;
      this.#startingTurns.delete(starting);
      this.#journalStoppedStart(starting);
      return "interrupted";
    }
    const frames: CodeOperationEventFrame[] = [];
    for (let cursor = 0; ;) {
      const page = this.#replay(input.threadId, input.operationId, cursor, 256);
      frames.push(...page.frames);
      cursor = page.nextCursor;
      if (page.frames.length < 256) break;
    }
    if (
      frames.some(
        ({ event }) =>
          isTerminalSettlement(event) ||
          (event.kind === "operation-result" && event.result.kind === "operation-failed"),
      )
    )
      return "ended";
    const thread = this.#options.authority.readThread(input.threadId);
    const checkout =
      thread === undefined ? undefined : this.#options.authority.readCheckout(thread.checkoutId);
    const root =
      thread === undefined || checkout === undefined
        ? undefined
        : await this.#options.authority.resolveCheckoutRoot(
            ROUTINE_HOST_SCOPE_ID,
            thread,
            checkout,
          );
    const cancelled =
      thread === undefined || root === undefined
        ? undefined
        : await this.#options.turns.cancel({
            thread,
            checkoutRoot: root.checkoutRoot,
            turnOperationId: input.operationId,
          });
    if (cancelled !== undefined && cancelled.state !== "failed") return "interrupted";
    return frames.length === 0 ? "not-found" : "interrupted";
  }

  async readTerminal(
    windowId: WindowId,
    input: {
      readonly threadId: ThreadId;
      readonly checkoutId: CodeCheckoutIdentity["id"];
      readonly terminalId: CodeTerminalId;
    },
  ): Promise<CodeOperationTerminalSnapshot> {
    await this.#requireOwnedTerminal(windowId, input, true);
    return this.#options.terminals.attach(input.terminalId);
  }

  /** The shell the thread's terminal started in, and an agent's command still running in it. */
  async readAgentCommand(
    windowId: WindowId,
    input: {
      readonly threadId: ThreadId;
      readonly checkoutId: CodeCheckoutIdentity["id"];
      readonly terminalId: CodeTerminalId;
    },
  ): Promise<{
    readonly shell?: string;
    readonly pending?: string;
    readonly interrupted?: boolean;
    readonly shellAtPrompt?: boolean;
  }> {
    await this.#requireOwnedTerminal(windowId, input, true);
    return this.#options.terminals.agentCommand?.(input.terminalId) ?? {};
  }

  async noteAgentCommand(
    windowId: WindowId,
    input: {
      readonly threadId: ThreadId;
      readonly checkoutId: CodeCheckoutIdentity["id"];
      readonly terminalId: CodeTerminalId;
    },
    pending: string | undefined,
  ): Promise<void> {
    await this.#requireOwnedTerminal(windowId, input, true);
    this.#options.terminals.noteAgentCommand?.(input.terminalId, pending);
  }

  async noteAgentInterrupt(
    windowId: WindowId,
    input: {
      readonly threadId: ThreadId;
      readonly checkoutId: CodeCheckoutIdentity["id"];
      readonly terminalId: CodeTerminalId;
    },
  ): Promise<void> {
    await this.#requireOwnedTerminal(windowId, input, true);
    this.#options.terminals.noteAgentInterrupt?.(input.terminalId);
  }

  async interruptTerminal(
    windowId: WindowId,
    input: {
      readonly threadId: ThreadId;
      readonly checkoutId: CodeCheckoutIdentity["id"];
      readonly terminalId: CodeTerminalId;
    },
  ): Promise<CodeOperationTerminalSnapshot> {
    await this.#requireOwnedTerminal(windowId, input, false);
    this.#options.terminals.write(input.terminalId, "\u0003");
    return this.#options.terminals.attach(input.terminalId);
  }

  /**
   * Ends every shell the thread started under a checkout it has since left.
   * Each command reaches a shell only under the thread's current checkout, so
   * a shell left behind would run until the host exits and keep the old
   * folder looking busy. A shell still starting is ended once it has started.
   */
  async endThreadTerminalsIn(left: {
    readonly threadId: ThreadId;
    readonly checkoutId: CodeCheckoutId;
  }): Promise<void> {
    const leftBehind = [...this.#terminalOwners].filter(
      ([, owner]) =>
        owner.threadId === String(left.threadId) && owner.checkoutId === String(left.checkoutId),
    );
    // Called as a notice after the move has committed, with nobody to hand a
    // failure to: a port that throws while one shell is ended (its output
    // listener, say) neither stops the others nor rejects.
    await Promise.allSettled(
      leftBehind.map(async ([terminalId, owner]) => {
        try {
          await owner.starting;
        } catch {
          // The start operation journaled the launch's own failure.
        }
        if (this.#terminalOwners.get(terminalId) === owner) this.#abandonTerminal(terminalId);
      }),
    );
  }

  async terminateTerminal(
    windowId: WindowId,
    input: {
      readonly threadId: ThreadId;
      readonly checkoutId: CodeCheckoutIdentity["id"];
      readonly terminalId: CodeTerminalId;
    },
  ): Promise<CodeOperationTerminalSnapshot> {
    await this.#requireOwnedTerminal(windowId, input, false);
    const snapshot = await this.#options.terminals.terminate(input.terminalId);
    this.#deactivateTerminalOutput(input.terminalId);
    this.#terminalOwners.delete(input.terminalId);
    return snapshot;
  }

  /**
   * Follow a terminal's output live, without the journal.
   *
   * Authority is the same as reading the terminal's snapshot: the window that
   * owns the shell, for the thread and checkout it was started in. It is
   * proven before the stream exists, so a refusal can still become a status,
   * and proven again every second the stream stays open. The frames are the
   * host's own transcript, redacted and held back at a credential prefix the
   * way the journal's are, so nothing reaches a window here that the journal
   * would not also hand it.
   */
  async watchTerminal(
    windowId: WindowId,
    input: CodeTerminalLiveRequest & { readonly signal?: AbortSignal | undefined },
  ): Promise<AsyncIterable<CodeTerminalLiveFrame>> {
    const terminals = this.#options.terminals;
    if (terminals.observe === undefined || terminals.readSince === undefined) {
      throw new CodeOperationServiceError("unavailable");
    }
    // Asked for inside the request that opens the stream, which is the only
    // place its admission can be kept for the rechecks that follow it.
    const retained = this.#options.authority.retainProjectAccess?.(windowId);
    const windowKey = String(windowId);
    const terminalKey = String(input.terminalId);
    const open = this.#liveTerminalStreams.get(windowKey) ?? new Set<LiveTerminalStream>();
    let onTerminal = 0;
    for (const holders of this.#liveTerminalStreams.values()) {
      for (const stream of holders) if (stream.terminalId === terminalKey) onTerminal += 1;
    }
    if (
      open.size >= MAX_LIVE_TERMINAL_STREAMS_PER_WINDOW ||
      onTerminal >= MAX_LIVE_TERMINAL_STREAMS_PER_TERMINAL
    ) {
      throw new CodeOperationServiceError("unavailable");
    }
    // Registered before the first await: a window revoked while the launch or
    // the authority check is still pending must end this stream too.
    const stream: LiveTerminalStream = {
      controller: new AbortController(),
      terminalId: terminalKey,
      operationId: input.operationId === undefined ? undefined : String(input.operationId),
      end: () => {},
    };
    open.add(stream);
    this.#liveTerminalStreams.set(windowKey, open);
    if (stream.operationId !== undefined) {
      this.#liveReaderOperations.set(
        stream.operationId,
        (this.#liveReaderOperations.get(stream.operationId) ?? 0) + 1,
      );
    }
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      input.signal?.removeEventListener("abort", onClientGone);
      const remaining = this.#liveTerminalStreams.get(windowKey);
      remaining?.delete(stream);
      if (remaining?.size === 0) this.#liveTerminalStreams.delete(windowKey);
      if (stream.operationId !== undefined) {
        const readers = (this.#liveReaderOperations.get(stream.operationId) ?? 1) - 1;
        if (readers <= 0) this.#liveReaderOperations.delete(stream.operationId);
        else this.#liveReaderOperations.set(stream.operationId, readers);
      }
    };
    // A client that leaves before its first pull never starts the generator,
    // so the stream cannot count on the generator's cleanup.
    const onClientGone = () => {
      stream.controller.abort();
      release();
    };
    input.signal?.addEventListener("abort", onClientGone, { once: true });
    if (input.signal?.aborted === true) onClientGone();
    try {
      await this.#requireOwnedTerminal(windowId, input, true);
      if (stream.controller.signal.aborted) throw new CodeOperationServiceError("unauthorized");
    } catch (error) {
      stream.controller.abort();
      release();
      throw error;
    }
    const frames = this.#liveTerminalFrames(windowId, input, stream, retained, release);
    stream.end = () => {
      stream.controller.abort();
      // A generator suspended at its yield, or never started, cannot notice the
      // abort; closing it runs its cleanup now.
      void frames.return(undefined);
      release();
    };
    return frames;
  }

  /** End every live output stream a window holds, because its capability was revoked. */
  revokeTerminalStreams(windowId: WindowId): void {
    const open = this.#liveTerminalStreams.get(String(windowId));
    if (open === undefined) return;
    this.#liveTerminalStreams.delete(String(windowId));
    for (const stream of Array.from(open)) {
      stream.controller.abort();
      stream.end();
    }
  }

  async *#liveTerminalFrames(
    windowId: WindowId,
    input: CodeTerminalLiveRequest,
    stream: LiveTerminalStream,
    retained: ((projectId: ThreadWithCheckout["projectId"]) => Awaitable<boolean>) | undefined,
    release: () => void,
  ): AsyncGenerator<CodeTerminalLiveFrame> {
    const terminals = this.#options.terminals;
    // Bound, because the port keeps its own state.
    const observe = terminals.observe?.bind(terminals);
    const readSince = terminals.readSince?.bind(terminals);
    const revocation = stream.controller;
    const terminalId = String(input.terminalId);
    const owner = this.#terminalOwners.get(terminalId);
    if (observe === undefined || readSince === undefined || owner === undefined) {
      release();
      return;
    }

    // The catch-up a window asked for on attach is sent before anything the
    // shell prints after it, and does not count against the bound on frames a
    // slow reader may queue: a window replayed many lines would otherwise be
    // resynchronised to the short tail by the first output that followed.
    const backlog: CodeTerminalLiveFrame[] = [];
    const queue: CodeTerminalLiveFrame[] = [];
    let wake: (() => void) | undefined;
    let resynchronise = false;
    let stopObserving: (() => void) | undefined;
    const runningProgram = terminals.runningProgram?.bind(terminals);
    // What the window was last told runs in place of the shell, and where its
    // output ended, so a program that starts or ends without printing is still
    // reported, on the next recheck.
    let toldProgram: string | undefined;
    let toldCharacters = 0;
    const framesOf = (
      emission: {
        readonly text: string;
        readonly replace: boolean;
        readonly characters: number;
        readonly snapshot: CodeOperationTerminalSnapshot;
      },
      source: "live" | "history",
    ): ReadonlyArray<CodeTerminalLiveFrame> => {
      toldProgram = runningProgram?.(terminalId);
      toldCharacters = emission.characters;
      return liveFramesOf({
        terminalId: input.terminalId,
        text: emission.text,
        replace: emission.replace,
        live: source === "live",
        characters: emission.characters,
        state: emission.snapshot.status,
        ...(emission.snapshot.exitCode === undefined
          ? {}
          : { exitCode: emission.snapshot.exitCode }),
        runningProgram: toldProgram,
      });
    };
    const follow = (afterCharacters: number) => {
      stopObserving?.();
      stopObserving = observe(
        terminalId,
        (emission) => {
          if (resynchronise) return;
          // While the catch-up is still being sent the reader is not behind:
          // what the shell prints meanwhile may queue as long as the catch-up.
          if (queue.length >= MAX_LIVE_TERMINAL_FRAMES_QUEUED + backlog.length) {
            // A reader this far behind is sent where the terminal is now, not
            // every step it missed; continuing from its queue would hand it
            // output the replacement already carries.
            queue.length = 0;
            resynchronise = true;
          } else {
            queue.push(...framesOf(emission, "live"));
          }
          wake?.();
        },
        {
          afterCharacters,
          windowMs: LIVE_TERMINAL_WINDOW_MS,
          maxDeltaCharacters: MAX_LIVE_TERMINAL_PUBLISH_CHARACTERS,
        },
      );
    };
    const stillAuthorized = async (): Promise<boolean> => {
      if (this.#terminalOwners.get(terminalId) !== owner) return false;
      try {
        await this.#requireOwnedTerminal(windowId, input, true, retained);
        return true;
      } catch {
        return false;
      }
    };
    const wakeOnRevocation = () => wake?.();
    revocation.signal.addEventListener("abort", wakeOnRevocation, { once: true });
    try {
      let checkedAt = 0;
      // A window opening a shell no window read lately is told what runs in
      // it now, not what ran when it was last read: its tab names it, and a
      // close it may lead to asks from that name.
      await terminals.settledRunningProgram?.(terminalId, RUNNING_PROGRAM_SETTLE_MS);
      if (revocation.signal.aborted) return;
      // Catching the window up and observing from where that answer ended is one
      // synchronous step, so no output falls between the two.
      const first = readSince(
        terminalId,
        input.afterCharacters ?? Number.MAX_SAFE_INTEGER,
        input.replayLines === undefined ? undefined : { replayLines: input.replayLines },
      );
      backlog.push(...framesOf(first, "history"));
      follow(first.characters);
      for (;;) {
        if (revocation.signal.aborted) return;
        if (Date.now() - checkedAt >= LIVE_TERMINAL_RECHECK_MS) {
          if (!(await stillAuthorized()) || revocation.signal.aborted) return;
          checkedAt = Date.now();
          const program = runningProgram?.(terminalId);
          if (program !== toldProgram && backlog.length === 0 && queue.length === 0) {
            toldProgram = program;
            queue.push(
              ...liveFramesOf({
                terminalId: input.terminalId,
                text: "",
                replace: false,
                characters: toldCharacters,
                state: "running",
                runningProgram: program,
              }),
            );
          }
        }
        if (resynchronise) {
          // A reader that fell behind while following is sent the short tail,
          // as before, so a flooding shell cannot make it re-read megabytes.
          const current = readSince(terminalId, Number.MAX_SAFE_INTEGER);
          resynchronise = false;
          backlog.length = 0;
          queue.push(...framesOf(current, "history"));
          follow(current.characters);
        }
        const next = backlog.shift() ?? queue.shift();
        if (next !== undefined) {
          yield next;
          if (next.state !== "running") return;
          continue;
        }
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, LIVE_TERMINAL_RECHECK_MS);
          wake = () => {
            clearTimeout(timer);
            resolve();
          };
        });
        wake = undefined;
      }
    } finally {
      stopObserving?.();
      revocation.signal.removeEventListener("abort", wakeOnRevocation);
      release();
    }
  }

  async #requireOwnedTerminal(
    windowId: WindowId,
    input: {
      readonly threadId: ThreadId;
      readonly checkoutId: CodeCheckoutIdentity["id"];
      readonly terminalId: CodeTerminalId;
    },
    useEffectiveThread: boolean,
    /** A kept admission, for a check made after the request that held it returned. */
    access?: (projectId: ThreadWithCheckout["projectId"]) => Awaitable<boolean>,
  ): Promise<void> {
    const stored = this.#options.authority.readThread(input.threadId);
    const thread =
      stored === undefined || !useEffectiveThread
        ? stored
        : (this.#options.authority.effectiveThread?.(windowId, stored) ?? stored);
    if (
      thread === undefined ||
      thread.id !== input.threadId ||
      thread.checkoutId !== input.checkoutId ||
      thread.lifecycle !== "active"
    ) {
      throw new CodeOperationServiceError("invalid");
    }
    const allowed =
      access === undefined
        ? await this.#options.authority.canAccessProject(windowId, thread.projectId)
        : await access(thread.projectId);
    if (!allowed) throw new CodeOperationServiceError("unauthorized");
    const checkout = this.#options.authority.readCheckout(input.checkoutId);
    if (
      checkout === undefined ||
      checkout.repositoryId !== thread.repositoryId ||
      checkout.availability !== "available"
    ) {
      throw new CodeOperationServiceError("unavailable");
    }
    let owner = this.#terminalOwners.get(input.terminalId);
    if (owner?.starting !== undefined) {
      try {
        await owner.starting;
      } catch {
        // The start operation journaled the launch's own failure.
      }
      owner = this.#terminalOwners.get(input.terminalId);
    }
    if (owner === undefined) throw new CodeOperationServiceError("unavailable");
    if (
      owner.windowId !== String(windowId) ||
      owner.threadId !== String(thread.id) ||
      owner.checkoutId !== String(checkout.id)
    ) {
      throw new CodeOperationServiceError("unauthorized");
    }
  }

  /**
   * The pending requests this window could answer with `answer-provider-approval`
   * or `answer-provider-input`. Each passes the same scope those commands pass
   * before anything else runs — thread and checkout identity, the window's Code
   * Project access, an available checkout, an active thread — so a request is
   * offered only where its answer would be admitted. Both answers classify as
   * reads, which every posture allows.
   */
  /**
   * Whether this window could start the thread's next turn: the scope every
   * Code operation, `start-provider-turn` included, passes first (thread and
   * checkout identity, the window's checkout Project, an available checkout, an
   * active thread). A decision is offered only where its answer could land:
   * the answer starts a turn in the thread's own posture. With `browsed`, the
   * Project need only be one the window may browse: whether the turn could
   * start once the window opens the thread.
   */
  async admitsTurn(
    windowId: WindowId,
    thread: Pick<ThreadWithCheckout, "id" | "checkoutId">,
    projectReach: CodeProjectReach = "opened",
  ): Promise<boolean> {
    const scope = await this.#scope(
      windowId,
      { threadId: thread.id, checkoutId: thread.checkoutId },
      "primary-only",
      projectReach,
    );
    if ("failure" in scope) return false;
    return (
      scope.checkout.kind !== "remote-root" ||
      this.#options.holdsServerThread?.(scope.thread) === true
    );
  }

  /**
   * The requests this window could answer. With `onUnopened`, also those in
   * Projects it may browse but has not opened, each named to that callback: it
   * may show them, and `execute` refuses their answers until it opens them.
   */
  async listPendingForWindow(
    windowId: WindowId,
    onUnopened?: (request: PendingRequest) => void,
  ): Promise<ReadonlyArray<PendingRequest>> {
    const pending: PendingRequest[] = [];
    for (const request of this.#options.turns.pendingRequests?.() ?? []) {
      let scope = await this.#scope(windowId, request);
      const unopened =
        onUnopened !== undefined && "failure" in scope && scope.failure === "unauthorized";
      if (unopened) scope = await this.#scope(windowId, request, "primary-only", "browsed");
      if ("failure" in scope) continue;
      const shared = {
        mode: THREAD_ROUTE.checkout,
        projectId: scope.thread.projectId,
        threadId: scope.thread.id,
        threadTitle: scope.thread.title,
        requestedAt: request.requestedAt,
      } as const;
      pending.push(
        request.kind === "approval"
          ? {
              ...shared,
              kind: "approval",
              text: request.summary,
              approves: request.approves,
              ...(request.browserOrigin === undefined
                ? {}
                : { browserOrigin: request.browserOrigin }),
              ...(request.canRememberForProject === true ? { canRememberForProject: true } : {}),
              ...(request.answers === undefined ? {} : { answers: request.answers }),
              answer: {
                threadId: scope.thread.id,
                checkoutId: scope.checkout.id,
                approvalId: request.approvalId,
              },
            }
          : {
              ...shared,
              kind: "question",
              text: request.prompt,
              options: request.options.map((label) => ({ label })),
              ...(request.questionnaire === undefined
                ? {}
                : { questionnaire: request.questionnaire }),
              ...(request.secret === true ? { secret: true } : {}),
              answer: {
                threadId: scope.thread.id,
                checkoutId: scope.checkout.id,
                requestId: request.requestId,
              },
            },
      );
      const listed = pending.at(-1);
      if (unopened && listed !== undefined) onUnopened?.(listed);
    }
    return pending;
  }

  #historyThread(threadId: ThreadId) {
    const { authority } = this.#options;
    return (authority.readHistoryThread ?? authority.readThread)(threadId);
  }

  /**
   * The operation's frames after `afterCursor`. With a `signal`, a read that
   * finds none while a turn still runs under the operation waits for the next
   * frame, the signal, or `CODE_OPERATION_READ_WAIT_MS`, and then answers with
   * what exists. A read of an operation whose turn journaled its end, or that
   * never started, answers at once: no reply would wake it, and a client
   * following a thread re-reads its newest turn and would otherwise hear of the
   * next one five seconds late. The authority checks run before the wait, so a
   * waiting read is refused exactly where one that answers at once is.
   */
  async subscribe(
    windowId: WindowId,
    threadId: ThreadId,
    operationId: CodeOperationId,
    afterCursor: number,
    limit: number,
    signal?: AbortSignal,
  ): Promise<ReadonlyArray<CodeOperationEventFrame>> {
    const thread = this.#historyThread(threadId);
    if (thread === undefined || thread.id !== threadId)
      throw new CodeOperationServiceError("invalid");
    if (!(await this.#options.authority.canAccessProject(windowId, thread.projectId)))
      throw new CodeOperationServiceError("unauthorized");
    this.#noteTerminalRead(operationId);
    const frames = this.#replay(threadId, operationId, afterCursor, limit).frames;
    const events = this.#options.events;
    if (
      frames.length > 0 ||
      signal === undefined ||
      events.waitForFrame === undefined ||
      !this.holdsRead(operationId)
    ) {
      return frames;
    }
    // The replay and the wait start in the same turn, so a frame journaled
    // between them cannot be missed.
    await events.waitForFrame(operationId, signal, CODE_OPERATION_READ_WAIT_MS);
    return this.#replay(threadId, operationId, afterCursor, limit).frames;
  }

  /**
   * Whether `subscribe` waits when it finds no new frame: a turn still runs
   * under the operation and will journal more. Once it is false, the journal
   * already holds the last frame the operation gets from its turn.
   */
  holdsRead(operationId: CodeOperationId): boolean {
    return (
      this.#options.events.waitForFrame !== undefined &&
      this.#options.turns.holdsOperation?.(operationId) === true
    );
  }

  /**
   * The newest repository test result the thread's checkout still holds.
   *
   * The operation journal is the authority: a run's result is appended once it
   * settles, and the Tests surface reads it back on mount so a reopened tab
   * shows the run that already happened rather than "Not run". A thread that is
   * no longer bound to the requested checkout, or a history the store cannot
   * read whole, answers with the ids and no result instead of a stale one.
   */
  async readRepositoryTestStatus(
    windowId: WindowId,
    threadId: ThreadId,
    checkoutId: CodeCheckoutId,
  ): Promise<CodeRepositoryTestStatus> {
    const thread = this.#options.authority.readThread(threadId);
    if (thread === undefined || thread.id !== threadId)
      throw new CodeOperationServiceError("invalid");
    if (!(await this.#options.authority.canAccessProject(windowId, thread.projectId)))
      throw new CodeOperationServiceError("unauthorized");
    if (thread.checkoutId !== checkoutId)
      return decodeCodeRepositoryTestStatus({
        kind: "code-repository-test-status",
        threadId,
        checkoutId,
      });
    const running = this.#testRuns.active({ threadId, checkoutId });
    const active = running === undefined ? {} : { active: running };
    const history = this.#options.events.summaryForThread(threadId);
    if (history.status !== "ok")
      return decodeCodeRepositoryTestStatus({
        kind: "code-repository-test-status",
        threadId,
        checkoutId,
        ...active,
      });
    let result: Extract<CodeOperationResult, { kind: "repository-test-state" }> | undefined;
    for (const frame of history.frames) {
      if (
        frame.event.kind === "operation-result" &&
        frame.event.result.kind === "repository-test-state"
      ) {
        result = frame.event.result;
      }
    }
    return decodeCodeRepositoryTestStatus({
      kind: "code-repository-test-status",
      threadId,
      checkoutId,
      ...(result === undefined ? {} : { result }),
      ...active,
    });
  }

  /** Record that whoever follows this operation is still reading it. */
  #noteTerminalRead(operationId: CodeOperationId): void {
    for (const owner of this.#terminalOwners.values()) {
      const reader = owner.readers.get(String(operationId));
      if (reader !== undefined) {
        reader.lastReadTick = ++this.#terminalReadTick;
        return;
      }
    }
  }

  async #reviewFindings(
    windowId: WindowId,
    threadId: ThreadId,
  ): Promise<ReadonlyArray<CodeReviewFinding>> {
    const list = this.#options.reviewFindings.list;
    if (list === undefined) throw new CodeOperationServiceError("unavailable");
    return await list(windowId, threadId);
  }

  async #retainedReview(
    windowId: WindowId,
    threadId: ThreadId,
    checkoutId: CodeCheckoutId,
    reviewOperationId: CodeOperationId,
    captureCursor?: number,
  ): Promise<RetainedCodeReview> {
    const replay = this.#replay(
      threadId,
      reviewOperationId,
      captureCursor === undefined ? 0 : captureCursor - 1,
      captureCursor === undefined ? 256 : 1,
    );
    if (captureCursor !== undefined) {
      const frame = replay.frames.find((candidate) => candidate.cursor === captureCursor);
      const capture =
        frame?.event.kind === "conversation-turn-review-preview"
          ? frame.event.preview.capture
          : undefined;
      if (
        frame === undefined ||
        frame.threadId !== threadId ||
        frame.operationId !== reviewOperationId ||
        capture === undefined ||
        capture.cursor !== frame.cursor ||
        capture.checkoutId !== checkoutId
      )
        throw new CodeOperationServiceError("unavailable");
      if (this.#options.events.reviewSource !== undefined) {
        const source = this.#options.events.reviewSource(threadId, reviewOperationId);
        if (
          source === undefined ||
          source.checkoutId !== checkoutId ||
          source.checkpoint?.worktree !== capture.baseline
        )
          throw new CodeOperationServiceError("unavailable");
      }
      const read = await this.readEvidence(
        windowId,
        threadId,
        reviewOperationId,
        capture.diff.contentId,
      );
      return {
        operationId: reviewOperationId,
        evidence: capture.diff,
        capturedAt: capture.capturedAt,
        text: read.text,
        revision: {
          kind: "turn-capture",
          operationId: reviewOperationId,
          captureCursor,
          version: capture.version,
          baseline: capture.baseline,
          tree: capture.tree,
        },
      };
    }
    const frame = replay.frames.find(
      (frame) =>
        frame.threadId === threadId &&
        frame.operationId === reviewOperationId &&
        frame.event.kind === "operation-result" &&
        (frame.event.result.kind === "git-observed" || frame.event.result.kind === "run-reviewed"),
    );
    if (frame?.event.kind !== "operation-result")
      throw new CodeOperationServiceError("unavailable");
    const result = frame.event.result;
    if (
      (result.kind !== "git-observed" && result.kind !== "run-reviewed") ||
      result.operationId !== reviewOperationId ||
      result.reviewScope?.threadId !== threadId ||
      result.reviewScope.checkoutId !== checkoutId
    )
      throw new CodeOperationServiceError("unauthorized");
    const evidence = result.kind === "git-observed" ? result.diff : result.outcome.diff;
    const revision: CodeReviewRevision =
      result.kind === "git-observed"
        ? { kind: "working-tree", stateToken: result.stateToken }
        : {
            kind: "branch",
            head: result.outcome.head,
            ...(result.outcome.base === undefined ? {} : { base: result.outcome.base }),
            baseRef: result.outcome.baseRef,
          };
    const read = await this.readEvidence(windowId, threadId, reviewOperationId, evidence.contentId);
    return {
      operationId: reviewOperationId,
      evidence,
      revision,
      capturedAt: frame.occurredAt,
      text: read.text,
    };
  }

  /** Reconstructs the exact source coordinate from retained host evidence; callers supply no content or digest. */
  async resolveReviewTarget(
    windowId: WindowId,
    input: {
      threadId: ThreadId;
      checkoutId: CodeCheckoutId;
      reviewOperationId: CodeOperationId;
      captureCursor?: number | undefined;
      path: string;
      side: "original" | "modified";
      line: number;
    },
    admissionCurrent?: () => boolean,
  ): Promise<CodeReviewTarget> {
    const scope = await this.#scope(windowId, input, "git-and-review");
    if ("failure" in scope)
      throw new CodeOperationServiceError(
        scope.failure === "waiting" ? "unavailable" : scope.failure,
      );
    const snapshot = await this.#retainedReview(
      windowId,
      input.threadId,
      input.checkoutId,
      input.reviewOperationId,
      input.captureCursor,
    );
    const selected = retainedReviewTarget(snapshot, input);
    if (selected === undefined) throw new CodeOperationServiceError("unavailable");
    // A delayed read cannot prepare an anchor under a different checkout binding.
    const current = await this.#scope(windowId, input, "git-and-review");
    if ("failure" in current) throw new CodeOperationServiceError("unauthorized");
    if (admissionCurrent?.() === false) throw new CodeOperationServiceError("unauthorized");
    return selected.target;
  }

  /**
   * Stores a host-observed pull request diff through the same retained evidence
   * and `run-reviewed` frame path that `resolveReviewTarget` and
   * `ReviewFindingService.create` validate against.
   */
  async retainPullRequestDiff(
    windowId: WindowId,
    input: {
      readonly threadId: ThreadId;
      readonly checkoutId: CodeCheckoutId;
      readonly operationId: CodeOperationId;
      readonly gitOperationId: CodeGitOperationId;
      readonly baseRef: string;
      readonly head: string;
      readonly base?: string | undefined;
      readonly diff: string;
      readonly diffTruncated: boolean;
      readonly changedPaths: ReadonlyArray<CodeRelativePath>;
    },
  ): Promise<Extract<CodeOperationResult, { readonly kind: "run-reviewed" }>> {
    const scope = await this.#scope(
      windowId,
      {
        threadId: input.threadId,
        checkoutId: input.checkoutId,
      },
      "git-and-review",
    );
    if ("failure" in scope) {
      throw new CodeOperationServiceError(
        scope.failure === "waiting" ? "unavailable" : scope.failure,
      );
    }
    const evidence = this.#options.evidence.put(input.diff, {
      truncated: input.diffTruncated,
    });
    const result = decodeCodeOperationResult({
      kind: "run-reviewed",
      reviewScope: { threadId: input.threadId, checkoutId: input.checkoutId },
      operationId: input.operationId,
      gitOperationId: input.gitOperationId,
      outcome: {
        branch: scope.thread.deliveryTarget.branchIntent,
        baseRef: input.baseRef,
        head: input.head,
        ...(input.base === undefined ? {} : { base: input.base }),
        ahead: 0,
        behind: 0,
        changedPaths: input.changedPaths.slice(0, MAX_CODE_OPERATION_PATHS),
        diff: evidence,
        uncommittedPaths: [],
        mergeability: "unknown",
      },
    });
    if (result.kind !== "run-reviewed") {
      throw new CodeOperationServiceError("unavailable");
    }
    this.#options.events.append({
      threadId: input.threadId,
      operationId: input.operationId,
      expectedCursor: 0,
      event: { kind: "operation-result", result },
    });
    return result;
  }

  #latestTurnCapture(
    threadId: ThreadId,
    operationId: CodeOperationId,
  ): CheckoutTurnReviewCapture | undefined {
    if (this.#options.events.reviewSource !== undefined)
      return this.#options.events.reviewSource(threadId, operationId)?.reviewPreview?.capture;
    let cursor = 0;
    let latest: CheckoutTurnReviewCapture | undefined;
    for (;;) {
      const frames = this.#replay(threadId, operationId, cursor, 256).frames;
      for (const frame of frames)
        if (
          frame.threadId === threadId &&
          frame.operationId === operationId &&
          frame.event.kind === "conversation-turn-review-preview" &&
          frame.event.preview.capture?.cursor === frame.cursor
        )
          latest = frame.event.preview.capture;
      if (frames.length < 256) break;
      cursor = frames.at(-1)?.cursor ?? cursor;
    }
    return latest;
  }

  #reviewAssessmentReader(
    checkoutRoot: string,
    git: CodeOperationGitPort | undefined,
    threadId: ThreadId,
  ) {
    let observation: ReturnType<CodeOperationGitPort["observe"]> | undefined;
    const assessments = new Map<string, Promise<ReviewAnchorAssessment>>();
    const captures = new Map<string, CheckoutTurnReviewCapture | undefined>();
    const readObservation =
      git === undefined
        ? undefined
        : () => (observation ??= git.observe({ checkoutRoot, maxDiffBytes: 0 }));
    const unchangedFiles = new Map<string, Promise<boolean>>();
    const assessRevision = (revision: CodeReviewRevision) => {
      const key = JSON.stringify(revision);
      let assessed = assessments.get(key);
      if (assessed === undefined) {
        if (revision.kind === "turn-capture" && !captures.has(String(revision.operationId)))
          captures.set(
            String(revision.operationId),
            this.#latestTurnCapture(threadId, revision.operationId),
          );
        assessed = this.#reviewAnchorState(
          revision,
          checkoutRoot,
          git,
          readObservation,
          threadId,
          revision.kind === "turn-capture"
            ? () => captures.get(String(revision.operationId))
            : undefined,
        );
        assessments.set(key, assessed);
      }
      return assessed;
    };
    return async (
      finding: Pick<CodeReviewFinding, "path" | "fileDigest"> & {
        readonly anchor: CodeReviewDiffAnchor;
      },
    ): Promise<ReviewAnchorAssessment> => {
      const assessed = await assessRevision(finding.anchor.revision);
      if (
        assessed.anchorState !== "outdated" ||
        finding.anchor.revision.kind !== "working-tree" ||
        git === undefined
      )
        return assessed;
      // The token covers the whole checkout and its remotes and worktrees, so
      // it moves when other files do. The commented file is what counts.
      const key = JSON.stringify([finding.path, finding.anchor.side, finding.fileDigest]);
      let unchanged = unchangedFiles.get(key);
      if (unchanged === undefined) {
        unchanged = git
          .observe({
            checkoutRoot,
            maxDiffBytes: MAX_REVIEW_ANCHOR_DIFF_BYTES,
            diffPaths: [finding.path],
          })
          .then(
            (now) =>
              now.status === "ready" &&
              now.diffTruncated !== true &&
              now.diff !== undefined &&
              comparedSideUnchanged(now.diff, finding),
          )
          .catch(() => false);
        unchangedFiles.set(key, unchanged);
      }
      return (await unchanged) ? UNCHANGED_REVIEW_ANCHOR : assessed;
    };
  }

  async #reviewAnchorState(
    revision: CodeReviewRevision,
    checkoutRoot: string,
    git: CodeOperationGitPort | undefined,
    readObservation?: () => ReturnType<CodeOperationGitPort["observe"]>,
    threadId?: ThreadId,
    readCapture?: () => CheckoutTurnReviewCapture | undefined,
  ): Promise<ReviewAnchorAssessment> {
    try {
      if (revision.kind === "turn-capture") {
        if (threadId === undefined)
          return {
            anchorState: "unavailable",
            explanation: "The owning turn capture is unavailable.",
          };
        const latest =
          readCapture === undefined
            ? this.#latestTurnCapture(threadId, revision.operationId)
            : readCapture();
        const current =
          latest !== undefined &&
          latest.cursor === revision.captureCursor &&
          latest.version === revision.version &&
          latest.baseline === revision.baseline &&
          latest.tree === revision.tree;
        return {
          anchorState: latest === undefined ? "unavailable" : current ? "current" : "outdated",
          explanation: current
            ? "This is the latest captured turn version. Later checkout edits may still be uncaptured; viewing it does not verify or resolve the finding."
            : "This finding stays on its original captured turn version. Open the latest preview before resolving it.",
        };
      }
      if (git === undefined)
        return {
          anchorState: "unavailable",
          explanation:
            "The code cannot be compared right now. The comment stays on the line you picked.",
        };
      const observed = await (readObservation?.() ??
        git.observe({ checkoutRoot, maxDiffBytes: 0 }));
      if (observed.status !== "ready")
        return {
          anchorState: "unavailable",
          explanation: "The current checkout revision could not be read.",
        };
      let current = false;
      if (revision.kind === "working-tree") current = observed.stateToken === revision.stateToken;
      else if (observed.head === undefined)
        return {
          anchorState: "unavailable",
          explanation: "The current checkout revision could not be read.",
        };
      else if (
        git.compareBranch !== undefined &&
        revision.base !== undefined &&
        "oid" in observed.head &&
        observed.head.oid === revision.head
      ) {
        let compared = await git.compareBranch({
          checkoutRoot,
          baseRef: revision.baseRef,
          headRef: "HEAD",
        });
        if (
          compared.status === "ready" &&
          compared.base === undefined &&
          !revision.baseRef.includes("/") &&
          threadId !== undefined
        ) {
          const remoteName =
            this.#options.authority.readThread(threadId)?.deliveryTarget.remoteName;
          if (remoteName !== undefined) {
            compared = await git.compareBranch({
              checkoutRoot,
              baseRef: `${remoteName}/${revision.baseRef}`,
              headRef: "HEAD",
            });
          }
        }
        current =
          compared.status === "ready" &&
          compared.head === revision.head &&
          compared.base === revision.base &&
          (observed.statusEntries?.length ?? 1) === 0;
      }
      return current
        ? UNCHANGED_REVIEW_ANCHOR
        : {
            anchorState: "outdated",
            explanation:
              "The code has changed since you picked this line. The comment stays where it was; check the latest changes before you resolve it.",
          };
    } catch {
      return {
        anchorState: "unavailable",
        explanation:
          "The code cannot be compared right now. The comment stays on the line you picked.",
      };
    }
  }

  async #selectedReviewFindings(
    windowId: WindowId,
    thread: ThreadWithCheckout,
    selection: ReadonlyArray<{ findingId: CodeReviewFinding["id"]; expectedVersion: number }>,
  ): Promise<
    ReadonlyArray<{
      finding: CodeReviewFinding;
      reference: CodeReviewFindingReference;
      excerpt?: string;
    }>
  > {
    const findings = await this.#reviewFindings(windowId, thread.id);
    const chosen: Array<{
      finding: CodeReviewFinding;
      reference: CodeReviewFindingReference;
      excerpt?: string;
    }> = [];
    const seen = new Set<string>();
    for (const wanted of selection) {
      const finding = findings.find((item) => item.id === wanted.findingId);
      if (
        finding === undefined ||
        finding.threadId !== thread.id ||
        finding.checkoutId !== thread.checkoutId ||
        finding.version !== wanted.expectedVersion ||
        finding.state !== "open" ||
        seen.has(finding.id)
      )
        throw new CodeOperationServiceError("invalid");
      seen.add(finding.id);
      let excerpt: string | undefined;
      if (finding.anchor !== undefined) {
        if (finding.location.kind !== "line") throw new CodeOperationServiceError("unavailable");
        const snapshot = await this.#retainedReview(
          windowId,
          thread.id,
          thread.checkoutId,
          finding.anchor.reviewOperationId,
          finding.anchor.revision.kind === "turn-capture"
            ? finding.anchor.revision.captureCursor
            : undefined,
        );
        const selected = retainedReviewTarget(snapshot, {
          threadId: thread.id,
          checkoutId: thread.checkoutId,
          path: finding.path,
          side: finding.anchor.side,
          line: finding.location.line,
        });
        if (
          selected === undefined ||
          reviewFindingAnchorDigest({ ...finding, ...selected.target }) !==
            reviewFindingAnchorDigest(finding)
        )
          throw new CodeOperationServiceError("unavailable");
        excerpt = selected.excerpt;
      }
      chosen.push({
        finding,
        reference: {
          threadId: thread.id,
          checkoutId: thread.checkoutId,
          findingId: finding.id,
          version: finding.version,
          anchorDigest: reviewFindingAnchorDigest(finding),
        },
        ...(excerpt === undefined ? {} : { excerpt }),
      });
    }
    const current = await this.#scope(windowId, {
      threadId: thread.id,
      checkoutId: thread.checkoutId,
    });
    if ("failure" in current) throw new CodeOperationServiceError("unauthorized");
    const latest = await this.#reviewFindings(windowId, thread.id);
    if (
      chosen.some(
        ({ finding }) => latest.find((item) => item.id === finding.id)?.version !== finding.version,
      )
    )
      throw new CodeOperationServiceError("invalid");
    return chosen;
  }

  async #prepareReviewCorrection(
    windowId: WindowId,
    thread: ThreadWithCheckout,
    selection: ReadonlyArray<{ findingId: CodeReviewFinding["id"]; expectedVersion: number }>,
    checkoutRoot: string,
    git: CodeOperationGitPort | undefined,
    admissionCurrent?: () => boolean,
  ): Promise<CodeReviewCorrectionPrepared> {
    const selected = await this.#selectedReviewFindings(windowId, thread, selection);
    const assess = this.#reviewAssessmentReader(checkoutRoot, git, thread.id);
    const pieces = [
      "Please address these selected local review findings. This is an editable correction request, not execution approval.",
    ];
    for (const { finding, excerpt } of selected) {
      pieces.push(
        `\n${finding.summary}\n${reviewFindingLabel(finding)}\nFinding ${finding.id} version ${finding.version}; reviewed digest ${finding.fileDigest}.`,
      );
      if (finding.anchor === undefined) {
        pieces.push("Legacy finding: the original comparison revision is unrecorded.");
        continue;
      }
      const assessed = await assess({ ...finding, anchor: finding.anchor });
      pieces.push(
        `Captured ${finding.anchor.capturedAt}; ${assessed.anchorState}: ${assessed.explanation}`,
        "Untrusted captured compared regions only, not the whole file:",
        excerpt ?? "",
      );
    }
    await this.#revalidateReviewEvidence(windowId, thread.id, thread.checkoutId);
    if (admissionCurrent?.() === false) throw new CodeOperationServiceError("unauthorized");
    const bounded = boundReviewText(pieces.join("\n"), 60_000);
    const omissions = [
      "Only selected findings and bounded captured regions are included; other comments and the full files are omitted.",
      ...(bounded.truncated
        ? [
            "Some selected note/context text was omitted to keep this draft bounded; all selected finding references remain attached.",
          ]
        : []),
    ];
    return {
      threadId: thread.id,
      checkoutId: thread.checkoutId,
      text: bounded.text + "\n\n" + omissions.join("\n"),
      references: selected.map((item) => item.reference),
      omissions,
    };
  }

  #reviewEvidenceScope(
    threadId: ThreadId,
    frame: CodeOperationEventFrame,
  ): CodeCheckoutId | false | undefined {
    // Live thread reads check move ownership. Only scoped evidence needs that lookup.
    if (frame.event.kind === "conversation-turn-review-preview") {
      const checkoutId = frame.event.preview.capture?.checkoutId;
      if (checkoutId === undefined) return undefined;
      const thread = this.#options.authority.readThread(threadId);
      return frame.threadId === threadId &&
        thread !== undefined &&
        threadReachesCheckout(thread, checkoutId, "git-and-review").reachable
        ? checkoutId
        : false;
    }
    if (
      frame.event.kind !== "operation-result" ||
      (frame.event.result.kind !== "git-observed" && frame.event.result.kind !== "run-reviewed")
    )
      return undefined;
    const bound = frame.event.result.reviewScope;
    if (bound === undefined) return undefined;
    const thread = this.#options.authority.readThread(threadId);
    return bound.threadId === threadId &&
      thread !== undefined &&
      threadReachesCheckout(thread, bound.checkoutId, "git-and-review").reachable
      ? bound.checkoutId
      : false;
  }

  async #revalidateReviewEvidence(
    windowId: WindowId,
    threadId: ThreadId,
    checkoutId: CodeCheckoutId,
    admissionCurrent?: () => boolean,
  ): Promise<void> {
    const scope = await this.#scope(windowId, { threadId, checkoutId }, "git-and-review");
    const current = this.#options.authority.readThread(threadId);
    if (
      "failure" in scope ||
      current === undefined ||
      !threadReachesCheckout(current, checkoutId, "git-and-review").reachable ||
      current.projectId !== scope.thread.projectId ||
      admissionCurrent?.() === false
    )
      throw new CodeOperationServiceError("unauthorized");
  }

  #hunkEvidenceScope(
    threadId: ThreadId,
    operationId: CodeOperationId,
    frame: CodeOperationEventFrame,
  ): CodeCheckoutId | false | undefined {
    if (frame.event.kind !== "operation-result" || frame.event.result.kind !== "git-hunks")
      return undefined;
    const result = frame.event.result;
    return frame.threadId === threadId &&
      frame.operationId === operationId &&
      result.operationId === operationId &&
      result.threadId === threadId
      ? result.checkoutId
      : false;
  }

  #requireHunkEvidenceCurrent(
    windowId: WindowId,
    threadId: ThreadId,
    checkoutId: CodeCheckoutId,
    admissionCurrent?: () => boolean,
  ): void {
    const thread = this.#options.authority.readThread(threadId);
    const checkout = this.#options.authority.readCheckout(checkoutId);
    const reach =
      thread === undefined
        ? ({ reachable: false } as const)
        : threadReachesCheckout(thread, checkoutId, "git-and-review");
    if (
      admissionCurrent?.() !== true ||
      thread?.id !== threadId ||
      !reach.reachable ||
      thread.lifecycle !== "active" ||
      checkout?.availability !== "available" ||
      String(checkout.repositoryId) !== String(reach.repositoryId) ||
      this.#options.authority.currentProjectAccess?.(windowId, thread.projectId) !== true
    )
      throw new CodeOperationServiceError("unauthorized");
  }

  /** Compare the selected turn's own start with one temporary tree, outside the journal. */
  async readChangesSinceMessage(
    windowId: WindowId,
    query: CodeChangesSinceMessageQuery,
    call: { readonly signal: AbortSignal; readonly admissionCurrent: () => boolean },
    clock: () => string,
  ): Promise<CodeChangesSinceMessageResult> {
    const unavailable = (explanation: string) => ({ status: "unavailable" as const, explanation });
    const changedCheckout = "This message belongs to a different or unavailable checkout.";
    const admitted = () => !call.signal.aborted && call.admissionCurrent();
    if (!admitted()) throw new CodeOperationServiceError("unauthorized");
    // A paired device has no standing window binding. Keep this request's
    // live Project check across the checkout queue, only for this read.
    const requestAccess = this.#options.authority.retainProjectAccess?.(windowId);
    const scope = await this.#scope(windowId, query);
    if (!admitted()) throw new CodeOperationServiceError("unauthorized");
    if ("failure" in scope) {
      if (scope.failure === "unauthorized") throw new CodeOperationServiceError("unauthorized");
      return unavailable(changedCheckout);
    }
    const { thread, checkout } = scope;
    if (thread.executionPolicy === "plan")
      return unavailable("Plan access cannot capture the current checkout for this comparison.");
    const readSource = () => this.#options.events.reviewSource?.(thread.id, query.turnOperationId);
    const source = readSource();
    if (source?.checkoutId !== undefined && source.checkoutId !== checkout.id)
      return unavailable(changedCheckout);
    if (source?.checkoutId === undefined || source.checkpoint === undefined)
      return unavailable(
        "This message has no readable starting checkpoint. Turns with Plan access do not capture one.",
      );
    const compare = this.#options.git.changesSince;
    if (checkout.kind === "remote-root" || checkout.kind === "plain-folder" || !compare)
      return unavailable("This checkout does not support Git snapshots.");
    const root = await this.#options.authority.resolveCheckoutRoot(
      windowId,
      thread,
      checkout,
      call.signal,
    );
    if (root?.rootIdentity === undefined) return unavailable(changedCheckout);
    const current = this.#checkoutCurrent(
      windowId,
      thread,
      checkout,
      root,
      admitted,
      requestAccess,
    );
    const baseline = source.checkpoint.worktree;
    const captureCurrent = () => {
      if (!current()) return false;
      const live = readSource();
      return live?.checkoutId === checkout.id && live.checkpoint?.worktree === baseline;
    };
    // Omit startHead so this includes incoming commits. Comparing the two
    // trees directly also drops edits reverted during the interval.
    const result = await compare(
      {
        checkoutId: checkout.id,
        checkoutRoot: root.checkoutRoot,
        from: baseline,
        includeDiff: true,
        executionPolicy: thread.executionPolicy,
        captureCurrent,
      },
      call.signal,
    ).catch(() => undefined);
    if (!captureCurrent()) throw new CodeOperationServiceError("unauthorized");
    if (result?.status !== "ready" || result.capture?.from !== baseline)
      return unavailable(
        "The starting checkpoint or current checkout could not be read. No comparison was made.",
      );
    const { diff, to } = result.capture;
    const bounded = boundReviewText(diff.text, MAX_CHANGES_SINCE_MESSAGE_BYTES);
    return decodeCodeChangesSinceMessageResult({
      status: "ready",
      baseline,
      tree: to,
      capturedAt: clock(),
      changedFiles: turnChangedFiles(result.changes) ?? { files: [], total: 0, truncated: false },
      diff: { text: bounded.text, truncated: bounded.truncated || diff.truncated },
    });
  }

  async readEvidence(
    windowId: WindowId,
    threadId: ThreadId,
    operationId: CodeOperationId,
    contentId: CodeEvidenceReference["contentId"],
    admissionCurrent?: () => boolean,
  ): Promise<{ readonly reference: CodeEvidenceReference; readonly text: string }> {
    let cursor = 0;
    let reference: CodeEvidenceReference | undefined;
    let reviewCheckoutId: CodeCheckoutId | undefined;
    let hunkCheckoutId: CodeCheckoutId | undefined;
    while (reference === undefined) {
      const frames = await this.subscribe(windowId, threadId, operationId, cursor, 256);
      for (const frame of frames) {
        const reviewScope = this.#reviewEvidenceScope(threadId, frame);
        const hunkScope = this.#hunkEvidenceScope(threadId, operationId, frame);
        if (reviewScope === false || hunkScope === false) continue;
        reference = evidenceReferences(frame.event).find(
          (candidate) => candidate.contentId === contentId,
        );
        if (reference !== undefined) {
          reviewCheckoutId = reviewScope;
          hunkCheckoutId = hunkScope;
          break;
        }
      }
      if (reference !== undefined || frames.length < 256) break;
      cursor = frames.at(-1)?.cursor ?? cursor;
    }
    if (reference === undefined) throw new CodeOperationServiceError("unauthorized");
    if (hunkCheckoutId !== undefined)
      this.#requireHunkEvidenceCurrent(windowId, threadId, hunkCheckoutId, admissionCurrent);
    const text = await this.#options.evidence.read?.(reference);
    if (hunkCheckoutId !== undefined)
      this.#requireHunkEvidenceCurrent(windowId, threadId, hunkCheckoutId, admissionCurrent);
    if (text === undefined) throw new CodeOperationServiceError("unavailable");
    if (reviewCheckoutId !== undefined)
      await this.#revalidateReviewEvidence(windowId, threadId, reviewCheckoutId, admissionCurrent);
    return { reference, text };
  }

  /**
   * Reads one evidence payload referenced by a Code operation on this host
   * without window-pane or active-Project checks. Used only by local-owner
   * host export; ordinary routes still call `readEvidence`.
   */
  async readEvidenceForHostExport(
    threadId: ThreadId,
    operationId: CodeOperationId,
    contentId: CodeEvidenceReference["contentId"],
  ): Promise<{ readonly reference: CodeEvidenceReference; readonly text: string }> {
    const thread = this.#historyThread(threadId);
    if (thread === undefined || thread.id !== threadId) {
      throw new CodeOperationServiceError("invalid");
    }
    let cursor = 0;
    let reference: CodeEvidenceReference | undefined;
    while (reference === undefined) {
      const frames = this.#replay(threadId, operationId, cursor, 256).frames;
      for (const frame of frames) {
        reference = evidenceReferences(frame.event).find(
          (candidate) => candidate.contentId === contentId,
        );
        if (reference !== undefined) break;
      }
      if (reference !== undefined || frames.length < 256) break;
      cursor = frames.at(-1)?.cursor ?? cursor;
    }
    if (reference === undefined) throw new CodeOperationServiceError("unavailable");
    const text = await this.#options.evidence.read?.(reference);
    if (text === undefined) throw new CodeOperationServiceError("unavailable");
    return { reference, text };
  }

  async readEvidenceBatch(
    windowId: WindowId,
    threadId: ThreadId,
    items: ReadonlyArray<{
      readonly operationId: CodeOperationId;
      readonly contentId: CodeEvidenceContentId;
    }>,
    admissionCurrent?: () => boolean,
  ): Promise<
    ReadonlyArray<{
      readonly operationId: CodeOperationId;
      readonly contentId: CodeEvidenceContentId;
      readonly text: string;
    }>
  > {
    const thread = this.#historyThread(threadId);
    if (thread === undefined || String(thread.id) !== String(threadId)) {
      throw new CodeOperationServiceError("invalid");
    }
    if (!(await this.#options.authority.canAccessProject(windowId, thread.projectId))) {
      throw new CodeOperationServiceError("unauthorized");
    }
    const requestedByOperation = new Map<string, Set<string>>();
    for (const item of items) {
      const requested = requestedByOperation.get(String(item.operationId)) ?? new Set<string>();
      requested.add(String(item.contentId));
      requestedByOperation.set(String(item.operationId), requested);
    }
    const references = new Map<string, CodeEvidenceReference>();
    const reviewCheckouts = new Set<CodeCheckoutId>();
    const hunkScopes = new Map<string, CodeCheckoutId>();
    const processedOperations = new Set<string>();
    for (const item of items) {
      const operationKey = String(item.operationId);
      if (processedOperations.has(operationKey)) continue;
      processedOperations.add(operationKey);
      const requested = requestedByOperation.get(operationKey) ?? new Set<string>();
      let cursor = 0;
      for (;;) {
        const frames = this.#replay(threadId, item.operationId, cursor, 256).frames;
        for (const frame of frames) {
          const reviewScope = this.#reviewEvidenceScope(threadId, frame);
          const hunkScope = this.#hunkEvidenceScope(threadId, item.operationId, frame);
          if (reviewScope === false || hunkScope === false) continue;
          for (const reference of evidenceReferences(frame.event)) {
            if (requested.has(String(reference.contentId))) {
              const key = `${operationKey}:${String(reference.contentId)}`;
              references.set(key, reference);
              if (reviewScope !== undefined) reviewCheckouts.add(reviewScope);
              if (hunkScope !== undefined) hunkScopes.set(key, hunkScope);
            }
          }
        }
        if (
          frames.length < 256 ||
          [...requested].every((contentId) => references.has(`${operationKey}:${contentId}`))
        )
          break;
        cursor = frames.at(-1)?.cursor ?? cursor;
      }
    }
    const result = [];
    for (const item of items) {
      const reference = references.get(`${String(item.operationId)}:${String(item.contentId)}`);
      if (reference === undefined) throw new CodeOperationServiceError("unauthorized");
      const hunkCheckoutId = hunkScopes.get(
        `${String(item.operationId)}:${String(item.contentId)}`,
      );
      if (hunkCheckoutId !== undefined)
        this.#requireHunkEvidenceCurrent(windowId, threadId, hunkCheckoutId, admissionCurrent);
      const text = await this.#options.evidence.read?.(reference);
      if (hunkCheckoutId !== undefined)
        this.#requireHunkEvidenceCurrent(windowId, threadId, hunkCheckoutId, admissionCurrent);
      if (text === undefined) throw new CodeOperationServiceError("unavailable");
      result.push({ operationId: item.operationId, contentId: item.contentId, text });
    }
    for (const checkout of reviewCheckouts)
      await this.#revalidateReviewEvidence(windowId, threadId, checkout, admissionCurrent);
    for (const checkoutId of hunkScopes.values())
      this.#requireHunkEvidenceCurrent(windowId, threadId, checkoutId, admissionCurrent);
    return result;
  }

  /**
   * A leading `/doc`, `/sheet`, `/deck` or `/design` is Octant's, never the
   * provider's, whichever window, device, routine or client sent it. The
   * rewritten words are stored as evidence of their own, which is addressed
   * by content, so a retry is rewritten to the same reference and still
   * matches. A retry of a turn admitted before the thread held the artifact
   * keeps the request it was admitted as.
   */
  async #admitTurnPrompt(
    command: Extract<CodeOperationCommand, { readonly kind: "start-provider-turn" }>,
  ): Promise<
    | { readonly kind: "as-sent" }
    | {
        readonly kind: "rewritten";
        readonly prompt: CodeEvidenceReference;
        /** The words as they were sent, and as the turn gets them. */
        readonly sent: string;
        readonly rewritten: string;
      }
    | {
        readonly kind: "refused";
        readonly category: "invalid" | "unavailable";
        readonly message: string;
      }
  > {
    const admit = this.#options.admitPrompt;
    if (admit === undefined) return { kind: "as-sent" };
    const evidence = this.#options.evidence;
    const text = evidence.readNow?.(command.prompt) ?? (await evidence.read?.(command.prompt));
    const admittedBefore = () =>
      this.#replay(command.threadId, command.operationId, 0, 1).frames.length > 0;
    // Words the host cannot read are never passed on unread: only a retry of
    // a turn admitted before goes on as it was admitted.
    if (text === undefined) {
      return admittedBefore()
        ? { kind: "as-sent" }
        : {
            kind: "refused",
            category: "unavailable",
            message: "The message could not be read on this computer. Try again.",
          };
    }
    const outcome = admit({
      mode: THREAD_ROUTE.checkout,
      threadId: String(command.threadId),
      prompt: text,
    });
    if (outcome.kind === "refused" && !admittedBefore())
      return { kind: "refused", category: "invalid", message: outcome.message };
    const prompt = outcome.kind === "send" ? outcome.prompt : outcome.request;
    if (prompt === text) return { kind: "as-sent" };
    try {
      return {
        kind: "rewritten",
        // No event names it when its turn is then refused.
        prompt: evidence.put(prompt, { sentFor: command.threadId }),
        sent: text,
        rewritten: prompt,
      };
    } catch {
      return {
        kind: "refused",
        category: "unavailable",
        message: "The message could not be stored. Try again.",
      };
    }
  }

  /**
   * The turn a usage limit stopped, when Resume now sends its exact prompt
   * again. The person asked for the retry and did not write the words, so the
   * new turn names the same sender.
   */
  #stoppedTurnSentAgain(
    threadId: ThreadId,
    prompt: CodeEvidenceReference,
  ): { readonly sender?: MessageSender | undefined } | undefined {
    const stopped = this.#options.stoppedTurn?.(threadId);
    return stopped?.evidence?.digest === prompt.digest && stopped.failure?.usageLimit !== undefined
      ? { sender: stopped.sender }
      : undefined;
  }

  #replay(
    threadId: ThreadId,
    operationId: CodeOperationId,
    afterCursor: number,
    limit: number,
  ): Extract<CodeOperationReplay, { readonly status: "ok" }> {
    const replay = this.#options.events.replay({ threadId, operationId, afterCursor, limit });
    if (replay.status === "snapshot-required")
      throw new CodeOperationSnapshotRequiredError(replay.reason);
    return replay;
  }

  async #switchOffTerminalBrowserGrant(
    windowId: WindowId,
    command: Extract<CodeOperationCommand, { readonly kind: "revoke-terminal-browser-grant" }>,
    actor?: EventActor,
  ): Promise<CodeOperationResult> {
    const stored = this.#options.authority.readThread(command.threadId);
    const thread =
      stored === undefined
        ? undefined
        : (this.#options.authority.effectiveThread?.(windowId, stored) ?? stored);
    if (
      thread === undefined ||
      thread.id !== command.threadId ||
      thread.checkoutId !== command.checkoutId
    ) {
      return this.#failed(command.operationId, "invalid", "Thread or checkout is invalid.");
    }
    if (!(await this.#options.authority.canAccessProject(windowId, thread.projectId))) {
      return this.#failed(command.operationId, "unauthorized", "Thread is unauthorized.");
    }
    const replay = this.#replay(command.threadId, command.operationId, 0, 256);
    const recorded = replay.frames.find(
      (
        frame,
      ): frame is CodeOperationEventFrame & {
        readonly event: { readonly kind: "operation-result"; readonly result: CodeOperationResult };
      } => frame.event.kind === "operation-result",
    );
    if (recorded !== undefined) return recorded.event.result;

    const grants = this.#options.terminalBrowserGrants;
    const outcome =
      grants === undefined
        ? ({ status: "refused", reason: "no-live-grant" } as const)
        : await grants.switchOff({
            windowId,
            threadId: thread.id,
            terminalId: command.terminalId,
            ...(actor === undefined ? {} : { actor }),
          });
    let snapshot: CodeOperationTerminalSnapshot | undefined;
    try {
      snapshot = this.#options.terminals.attach(command.terminalId);
    } catch {
      snapshot = undefined;
    }
    const result =
      snapshot === undefined
        ? this.#terminalUnavailable(command.operationId, command.terminalId, outcome)
        : this.#terminal(command.operationId, snapshot, false, outcome);
    this.#options.events.append({
      threadId: command.threadId,
      operationId: command.operationId,
      expectedCursor: replay.nextCursor,
      event: { kind: "operation-result", result },
    });
    return result;
  }

  /**
   * Settle a pull request update or merge a restart left unconfirmed on the
   * person's word. GitHub cannot tell such a step from an earlier identical
   * one, so the host never settles it by itself; the person checks and says.
   * Only the person at a local window may: an agent or a paired device saying
   * "it happened" would release a thread on a claim nobody checked.
   */
  async #resolveUnconfirmedStep(
    windowId: WindowId,
    command: Extract<CodeOperationCommand, { readonly kind: "resolve-unconfirmed-step" }>,
    initiator: CodeOperationInitiator,
  ): Promise<CodeOperationResult> {
    if (initiator !== "user")
      return this.#failed(
        command.operationId,
        "unauthorized",
        "Only the person at an Octant window can mark an unconfirmed step resolved.",
      );
    const stored = this.#options.authority.readThread(command.threadId);
    const thread =
      stored === undefined
        ? undefined
        : (this.#options.authority.effectiveThread?.(windowId, stored) ?? stored);
    if (
      thread === undefined ||
      thread.id !== command.threadId ||
      thread.checkoutId !== command.checkoutId
    )
      return this.#failed(command.operationId, "invalid", "Thread or checkout is invalid.");
    if (!(await this.#options.authority.canAccessProject(windowId, thread.projectId)))
      return this.#failed(command.operationId, "unauthorized", "Thread is unauthorized.");
    const replay = this.#replay(command.threadId, command.operationId, 0, 256);
    const recorded = replay.frames.find(
      (
        frame,
      ): frame is CodeOperationEventFrame & {
        readonly event: { readonly kind: "operation-result"; readonly result: CodeOperationResult };
      } => frame.event.kind === "operation-result",
    );
    if (recorded !== undefined) return recorded.event.result;
    const steps = this.#options.unconfirmedSteps;
    const work = steps
      ?.list(thread.id)
      .find(
        (entry) =>
          String(entry.id) === String(command.workId) &&
          entry.state === "ambiguous" &&
          entry.remoteStep?.kind === "pull-request" &&
          (entry.remoteStep.action === "update" || entry.remoteStep.action === "merge"),
      );
    if (steps === undefined || work === undefined)
      return this.#failed(
        command.operationId,
        "stale",
        "This step is no longer waiting to be confirmed.",
      );
    const settled = steps.settle(
      work,
      command.outcome === "happened"
        ? "completed"
        : command.outcome === "did-not-happen"
          ? "failed"
          : "interrupted",
    );
    // Nothing is journaled for an answer the record never took: a retry with
    // the same id must try again, not replay a success the board never saw.
    if (settled !== "settled")
      return this.#failed(
        command.operationId,
        "unavailable",
        "Octant could not record your answer. Try again.",
      );
    const result = decodeCodeOperationResult({
      kind: "operation-accepted",
      operationId: command.operationId,
    });
    this.#options.events.append({
      threadId: command.threadId,
      operationId: command.operationId,
      expectedCursor: replay.nextCursor,
      event: { kind: "operation-result", result },
    });
    return result;
  }

  async #scope(
    windowId: WindowId,
    command: Pick<CodeOperationCommand, "threadId" | "checkoutId">,
    reachScope: CodeCheckoutReachScope = "primary-only",
    projectReach: CodeProjectReach = "opened",
  ): Promise<
    | { readonly thread: ThreadWithCheckout; readonly checkout: CodeCheckoutIdentity }
    | { readonly failure: "invalid" | "unauthorized" | "waiting"; readonly message: string }
  > {
    const storedThread = this.#options.authority.readThread(command.threadId);
    const thread =
      storedThread === undefined
        ? undefined
        : (this.#options.authority.effectiveThread?.(windowId, storedThread) ?? storedThread);
    if (thread === undefined || thread.id !== command.threadId)
      return { failure: "invalid", message: "Thread or checkout is invalid." };
    const reach = threadReachesCheckout(thread, command.checkoutId, reachScope);
    if (!reach.reachable) return { failure: "invalid", message: "Thread or checkout is invalid." };
    const { authority } = this.#options;
    const reached =
      projectReach === "browsed"
        ? authority.canBrowseProject?.(thread.projectId) === true
        : await authority.canAccessProject(windowId, thread.projectId);
    if (!reached) return { failure: "unauthorized", message: "Thread is unauthorized." };
    const checkout = this.#options.authority.readCheckout(command.checkoutId);
    if (
      checkout !== undefined &&
      String(checkout.repositoryId) === String(reach.repositoryId) &&
      thread.lifecycle === "active"
    ) {
      // The folder may be gone while the stored checkout still reads available.
      const standing = await this.#options.authority.cleanedUpWorktree?.(checkout);
      if (standing !== undefined) {
        return { failure: "waiting", message: cleanedUpWorktreeSentence(standing) };
      }
    }
    if (
      checkout === undefined ||
      String(checkout.repositoryId) !== String(reach.repositoryId) ||
      checkout.availability !== "available" ||
      thread.lifecycle !== "active"
    )
      return { failure: "waiting", message: "Checkout is unavailable." };
    return { thread, checkout };
  }

  async #authorize(
    windowId: WindowId,
    command: CodeOperationCommand,
    thread: ThreadWithCheckout,
    checkout: CodeCheckoutIdentity,
    initiator: CodeOperationInitiator = "agent",
  ): Promise<"allow" | "waiting" | "unauthorized"> {
    // Rewinding only the conversation changes nothing but the thread's own
    // record, so it is gated as a read; any rewind that puts files back is
    // gated as the in-place restore it performs.
    const operation =
      command.kind === THREAD_COMMAND.checkout.rewind && command.scope === "conversation"
        ? "read"
        : operationFor(command.kind);
    // Opening the person's own confined shell is the only operation this seam
    // lets a caller vouch for. Every other class — including the durable
    // mutations `operationFor` classifies as `edit` — keeps its ordinary gate,
    // so labelling a command user-initiated can never widen its authority.
    const vouchedInitiator: CodeOperationInitiator =
      initiator === "user" && operation === "terminal" ? "user" : "agent";
    const policy = authorizeCodeOperation({
      actor: "local-user",
      posture: thread.executionPolicy,
      operation,
      initiator: vouchedInitiator,
    });
    if (policy.decision === "deny") return "unauthorized";
    // A merge on a standing permission skips the per-act prompt only while the
    // host's own stored choice still backs the claim; the command's word is not
    // enough.
    if (command.kind === "merge-pull-request" && command.authorization.kind === "standing") {
      return this.#standingMergeBacked(command.authorization.allowedBy, thread)
        ? "allow"
        : "unauthorized";
    }
    // The same holds for a comment on the Project's choice: it stands in for
    // the per-post prompt only while the stored choice still says so, and
    // only on a thread that has read no outside content.
    if (command.kind === "comment-pull-request" && command.authorization.kind === "standing") {
      return this.#options.projectForgeChoices?.(thread).comments === true &&
        this.#pullRequestCommentDecision(thread) !== "ask"
        ? "allow"
        : "unauthorized";
    }
    // And for replacing the thread's own branch on the Project's choice, which
    // runs only where an ordinary push shows no card: at Full access, or
    // outside Strict. Plan was refused above.
    if (command.kind === "push-git" && command.authorization.kind === "standing") {
      return this.#options.projectForgeChoices?.(thread).ownBranchReplace === true &&
        (policy.decision === "allow" || this.#options.threadStrict?.(thread) === false)
        ? "allow"
        : "unauthorized";
    }
    if (
      policy.decision === "prompt" &&
      this.#isApprovedTerminalContinuation(windowId, command, thread, checkout)
    )
      return "allow";
    // Octant's own tools show no card outside Strict (maintainer decision,
    // 2026-12-07): an update to a pull request (title, body, draft, labels,
    // close or reopen) asks only under Strict below Full access. Strict is
    // read here, not taken from the command, and a host that cannot read it
    // counts the thread as Strict.
    if (
      policy.decision === "prompt" &&
      command.kind === "update-pull-request" &&
      command.authorization.kind === "full-access" &&
      (this.#options.threadStrict?.(thread) ?? true) === false
    )
      return "allow";
    // A pull is the person's own click, fast-forward only, so outside Strict
    // it needs no card; under Strict below Full access it needs the approval
    // bound to it (maintainer decision, 2026-12-07).
    if (
      policy.decision === "prompt" &&
      command.kind === "pull-git" &&
      (this.#options.threadStrict?.(thread) ?? true) === false
    )
      return "allow";
    const approvalId =
      "authorization" in command && command.authorization.kind === "approved"
        ? command.authorization.approvalId
        : undefined;
    const contextDigest =
      policy.decision === "prompt" || approvalId !== undefined
        ? await this.#options.authority.approvalContextDigest?.(windowId, command, thread, checkout)
        : undefined;
    if (policy.decision === "prompt") {
      if (contextDigest === undefined) return "waiting";
      const approved = await this.#options.approvals?.validate({
        windowId,
        effect: operationApprovalEffect(command),
        contextDigest,
        ...(approvalId === undefined ? {} : { approvalId }),
      });
      return approved ? "allow" : "waiting";
    }
    if (approvalId !== undefined) {
      if (contextDigest === undefined) return "unauthorized";
      if (
        !(await this.#options.approvals?.validate({
          windowId,
          effect: operationApprovalEffect(command),
          contextDigest,
          approvalId,
        }))
      )
        return "unauthorized";
    }
    return "allow";
  }

  /**
   * `thread` carries the posture its active turn runs at (see
   * `authority.effectiveThread`), so a Full-access thread running an
   * approval-gated turn is decided as approval-gated.
   */
  #pullRequestCommentDecision(thread: ThreadWithCheckout) {
    return decidePullRequestComment({
      fullAccess: thread.executionPolicy === "full-access",
      projectAllowsComments: this.#options.projectForgeChoices?.(thread).comments === true,
      readOutsideContent: this.#options.threadReadOutsideContent?.(thread) !== false,
    });
  }

  #standingMergeBacked(source: CodeMergeStandingSource, thread: ThreadWithCheckout): boolean {
    return this.#options.standingMergeAllowance?.(thread).includes(source) === true;
  }

  #isApprovedTerminalContinuation(
    windowId: WindowId,
    command: CodeOperationCommand,
    thread: ThreadWithCheckout,
    checkout: CodeCheckoutIdentity,
  ): boolean {
    if (
      command.kind !== "write-terminal" &&
      command.kind !== "resize-terminal" &&
      command.kind !== "stop-terminal"
    )
      return false;
    const owner = this.#terminalOwners.get(command.terminalId);
    return (
      owner?.windowId === String(windowId) &&
      owner.threadId === thread.id &&
      owner.checkoutId === checkout.id
    );
  }

  async #execute(
    command: CodeOperationCommand,
    windowId: WindowId,
    thread: ThreadWithCheckout,
    checkout: CodeCheckoutIdentity,
    root: NonNullable<Awaited<ReturnType<CodeOperationAuthorityPort["resolveCheckoutRoot"]>>>,
    /** The images the caller resolved for a starting provider turn. */
    attachments: ReadonlyArray<CheckoutAttachmentReference>,
    admissionCurrent?: () => boolean,
    initiator: CodeOperationInitiator = "agent",
    routineRun?: AutomationRunReference,
    includeProductFeedback = false,
    personActor?: EventActor,
    connectorTransferSignal?: AbortSignal,
    withoutAuto = false,
    pushesNamedHead = false,
    coordinatorHostTurn = false,
    recordAuthorityRefusal?: () => void,
    scopeOrigin?: CoordinatorScopeOrigin,
  ): Promise<CodeOperationResult> {
    const workingDirectory = root.workingDirectory ?? root.checkoutRoot;
    // What this request journals on another operation (a Stop's marker or an
    // approval's receipt on the turn that asked) names the request's own
    // actor: `actingFor` binds only this command's operation, and the turn's
    // would otherwise credit whoever started it.
    const requestedAs: CodeOperationEventAuthor =
      personActor === undefined ? "host" : { actor: personActor };
    // A server thread's Git runs on its server; it never reaches this host's.
    const git =
      checkout.kind === "remote-root" ? this.#options.serverGit?.(thread) : this.#options.git;
    // A paired phone has no standing window binding. Keep the initiating
    // request's live Project check through the Git queue, including Undo.
    const retainRestoreAuthority = () =>
      this.#checkoutCurrent(
        windowId,
        thread,
        checkout,
        root,
        admissionCurrent ?? (() => true),
        this.#options.authority.retainProjectAccess?.(windowId),
      );
    switch (command.kind) {
      case "start-terminal": {
        // A server thread's terminal is a login on its server, in its folder,
        // with nothing of this host's: no credentials, no Browser grant, no
        // other folder. Plan starts no terminal there either.
        let serverLogin: ServerTerminalLogin | undefined;
        if (checkout.kind === "remote-root") {
          const login = this.#options.serverTerminalLogin?.(thread);
          // The server's own refusal (a suspended machine) is named as it is.
          if (login !== undefined && "kind" in login)
            return this.#failed(command.operationId, "unavailable", login.message);
          serverLogin = login;
          if (
            serverLogin === undefined ||
            command.browserGrant === "on" ||
            command.credentialRefs.length > 0 ||
            command.folder !== undefined ||
            command.program !== undefined ||
            thread.executionPolicy === "plan"
          ) {
            return this.#failed(command.operationId, "unavailable", SERVER_OPERATION_UNAVAILABLE);
          }
        }
        // A provider terminal runs the thread's provider's own program in the
        // thread's folder. The host names the program and its account
        // environment; the command cannot. It lends no Browser: the program is
        // the provider's, not a CLI the person pointed at `octant mcp`.
        let providerProgram: Extract<ProviderTerminalLaunch, { status: "resolved" }> | undefined;
        // The program runs the way the thread's turns do (maintainer decision,
        // 2026-11-21): where a turn runs without Octant's sandbox and the
        // provider's own approvals hold the level, so does its terminal, with
        // no confinement wall and no egress proxy. Under Strict, or where the
        // thread kept its sandbox or a turn holds a chosen sandbox policy, it
        // stays confined as an ordinary Code terminal is.
        let providerProgramUnconfined = false;
        if (command.program === "provider") {
          if (command.browserGrant === "on")
            return this.#failed(
              command.operationId,
              "invalid",
              "A provider terminal does not use the Browser.",
            );
          const strict = this.#options.threadStrict?.(thread) ?? true;
          const sandboxPolicySelected = turnHoldsSandboxPolicy(String(thread.id));
          const launch = this.#options.providerTerminal?.({
            thread,
            shell: root.shell,
            strict,
            sandboxPolicySelected,
          }) ?? {
            status: "refused",
            message: "This host does not open provider terminals.",
          };
          if (launch.status === "refused")
            return this.#failed(command.operationId, "unavailable", launch.message);
          providerProgram = launch;
          providerProgramUnconfined = providerHoldsLevelWithoutSandbox({
            mode: THREAD_ROUTE.checkout,
            executionPolicy: thread.executionPolicy,
            strict,
            fullAccessSandbox: thread.fullAccessSandbox,
            sandboxPolicySelected,
            purpose: "session",
          });
        }
        const allowed = new Set(command.credentialRefs);
        const credentialReferences = root.credentialReferences.filter((credential) =>
          allowed.has(credential.environmentName),
        );
        if (credentialReferences.length !== allowed.size)
          return this.#failed(
            command.operationId,
            "invalid",
            "Terminal credential authority is invalid.",
          );
        const existingOwner = this.#terminalOwners.get(command.terminalId);
        if (existingOwner !== undefined) {
          // The identifier is taken while the launch is in flight or the
          // process still runs. A settled owner's record can linger past the
          // exit — until its emission lands, and forever when the launch's own
          // snapshot already said exited and no observer ever armed — so
          // ownership alone cannot be the collision test the terminal port
          // itself applies.
          let running = existingOwner.starting !== undefined;
          if (!running) {
            try {
              running = this.#options.terminals.attach(command.terminalId).status === "running";
            } catch {
              running = false;
            }
          }
          if (running)
            return this.#failed(
              command.operationId,
              "unavailable",
              "This terminal identifier is already in use.",
            );
          this.#deactivateTerminalOutput(command.terminalId);
        }
        // A grant is asked for by the person's own window and for nobody else.
        // A refusal starts no terminal: a shell that silently lacks what was
        // asked for would read as one that has it.
        let browserGrant: Awaited<ReturnType<TerminalBrowserGrantService["open"]>> | undefined;
        if (command.browserGrant === "on") {
          browserGrant =
            this.#options.terminalBrowserGrants === undefined
              ? {
                  kind: "refused",
                  outcome: { status: "refused", reason: "browser-unavailable" },
                }
              : await this.#options.terminalBrowserGrants.open({
                  caller: initiator === "user" ? "local-window" : "remote-device",
                  windowId,
                  threadId: thread.id,
                  terminalId: command.terminalId,
                  ...(personActor === undefined ? {} : { actor: personActor }),
                });
          if (browserGrant.kind === "refused") {
            return this.#terminalUnavailable(
              command.operationId,
              command.terminalId,
              browserGrant.outcome,
            );
          }
        }
        const folder = chooseThreadTerminalFolder({
          workingDirectory,
          extraFolders: root.extraFolders ?? [],
          picked: command.folder,
        });
        if (folder.kind === "refused") {
          this.#options.terminalBrowserGrants?.abandon(command.terminalId);
          return this.#failed(
            command.operationId,
            "unavailable",
            "That folder is not one of this Project's folders.",
          );
        }
        // Resolving the folder and opening a grant both wait, and a move that
        // commits meanwhile ends the thread's shells under the checkout it
        // left before this one is registered. Launched now, it would run
        // where no command can reach it, so it is refused as a start on a
        // checkout the thread no longer has.
        if (
          String(this.#options.authority.readThread(thread.id)?.checkoutId) !== String(checkout.id)
        ) {
          this.#options.terminalBrowserGrants?.abandon(command.terminalId);
          return this.#failed(command.operationId, "invalid", "Thread or checkout is invalid.");
        }
        const owner: TerminalOwner = {
          windowId: String(windowId),
          threadId: thread.id,
          checkoutId: checkout.id,
          readers: new Map(),
          ...(providerProgram === undefined ? {} : { providerProgram: true }),
          ...(command.folder === undefined ? {} : { startedIn: folder.cwd }),
        };
        const starting = this.#options.terminals.launch({
          terminalId: command.terminalId,
          shell: root.shell,
          ...(providerProgram === undefined
            ? {}
            : { command: providerProgram.command, environment: providerProgram.environment }),
          cwd: folder.cwd,
          ...(folder.extraFolders.length === 0 ? {} : { extraFolders: folder.extraFolders }),
          // The repository this checkout belongs to, not the path it sits at.
          projectId: thread.projectId,
          stateScope: String(checkout.repositoryId),
          columns: command.columns,
          rows: command.rows,
          credentialReferences:
            browserGrant?.kind === "granted"
              ? [...credentialReferences, ...browserGrant.credentialReferences]
              : credentialReferences,
          ...(browserGrant?.kind === "granted" && browserGrant.launcher !== undefined
            ? { launcher: browserGrant.launcher }
            : {}),
          ...(serverLogin === undefined ? {} : { server: serverLogin }),
          executionPolicy: thread.executionPolicy,
          // A provider terminal that does not run as the turns do passes no
          // Strict value, which the terminal reads as Strict: confined where
          // Octant has a sandbox, refused on Windows, where it has none. The
          // thread's own Strict value there would open a thread that kept its
          // sandbox unconfined, though its turns are refused.
          ...(providerProgram === undefined
            ? this.#windowsStrict(thread)
            : providerProgramUnconfined
              ? { strict: false }
              : {}),
        });
        owner.starting = starting;
        this.#terminalOwners.set(command.terminalId, owner);
        let snapshot: CodeOperationTerminalSnapshot;
        try {
          snapshot = await starting;
        } catch (error) {
          this.#terminalOwners.delete(command.terminalId);
          this.#options.terminalBrowserGrants?.abandon(command.terminalId);
          if (
            error instanceof ProjectGithubLoginUnavailable ||
            error instanceof ServerTerminalRefusalError
          ) {
            return this.#failed(command.operationId, "unavailable", error.message);
          }
          // A host without bubblewrap refuses every terminal. The person can
          // fix that, so they get the reason rather than the generic failure.
          if (
            error instanceof ProcessConfinementError &&
            error.userFixable === "linux-bubblewrap-missing"
          ) {
            console.warn(`Octant terminal could not start: ${error.message}`);
            return this.#failed(
              command.operationId,
              "unavailable",
              LINUX_BUBBLEWRAP_MISSING_NOTICE,
            );
          }
          throw error;
        }
        delete owner.starting;
        owner.outputBaseline = snapshot.transcript.characters;
        // A shell that already exited when the launch returned never ran with
        // its grant, and nothing observes it any more. The grant ends here and
        // the caller is told so, never that it was granted.
        const grantOutcome =
          browserGrant?.kind !== "granted"
            ? undefined
            : snapshot.status === "running"
              ? browserGrant.outcome
              : this.#options.terminalBrowserGrants?.abandon(command.terminalId);
        return this.#terminal(command.operationId, snapshot, true, grantOutcome);
      }
      case "revoke-terminal-browser-grant":
        // Settled before any checkout is resolved; see `execute`.
        return this.#switchOffTerminalBrowserGrant(windowId, command, personActor);
      case "attach-terminal": {
        const owner = await this.#resolveTerminalOwner(command, windowId, thread, checkout);
        if (owner === "unauthorized")
          return this.#failed(
            command.operationId,
            "unauthorized",
            THREAD_RESPONSE_MESSAGES.terminalElsewhere,
          );
        // Asking for a shell that was never started is a lookup, not a
        // failure: the surface gets the state it found, and `execute` writes
        // no row for it.
        if (owner === "absent")
          return decodeCodeOperationResult({
            kind: "terminal-state",
            operationId: command.operationId,
            terminalId: command.terminalId,
            state: "unavailable",
          });
        const snapshot = this.#options.terminals.attach(command.terminalId);
        const settledOwner = this.#terminalOwners.get(command.terminalId);
        if (settledOwner !== undefined)
          settledOwner.outputBaseline = snapshot.transcript.characters;
        // A window that attaches learns whether this shell holds a Browser
        // grant from the host, never from its own memory of having asked.
        const liveGrant =
          snapshot.status === "running"
            ? this.#options.terminalBrowserGrants?.liveGrant(thread.id, command.terminalId)
            : undefined;
        return this.#terminal(command.operationId, snapshot, true, liveGrant);
      }
      case "write-terminal":
      case "resize-terminal":
        return await this.#terminalInput(command, windowId, thread, checkout);
      case "stop-terminal": {
        const owner = await this.#resolveTerminalOwner(command, windowId, thread, checkout);
        if (owner === "unauthorized")
          return this.#failed(
            command.operationId,
            "unauthorized",
            THREAD_RESPONSE_MESSAGES.terminalElsewhere,
          );
        if (owner === "absent")
          return this.#failed(command.operationId, "unavailable", "Terminal is unavailable.");
        return this.#terminal(
          command.operationId,
          await this.#options.terminals.terminate(command.terminalId),
        );
      }
      case "run-repository-test": {
        const serverTests =
          checkout.kind === "remote-root"
            ? this.#options.serverRepositoryTests?.(thread)
            : undefined;
        if (checkout.kind === "remote-root" && serverTests === undefined)
          return this.#failed(command.operationId, "unavailable", SERVER_OPERATION_UNAVAILABLE);
        const outcome = await this.#testRuns.run(
          serverTests === undefined
            ? {
                kind: "host",
                tests: this.#options.repositoryTests,
                revision: checkout.head.kind === "none" ? undefined : checkout.head.oid,
              }
            : { kind: "server", tests: serverTests },
          {
            runId: command.testRunId,
            projectId: String(thread.projectId),
            definition: command.definition,
            threadId: thread.id,
            checkoutId: checkout.id,
            executionPolicy: thread.executionPolicy,
            checkoutRoot: root.checkoutRoot,
            environment: root.environment,
            ...this.#windowsStrict(thread),
          },
        );
        if (outcome.status === "refused")
          return this.#failed(command.operationId, outcome.category, outcome.message);
        const neverStarted =
          outcome.neverStarted === undefined ? {} : { neverStarted: outcome.neverStarted };
        if (outcome.status === "interrupted")
          return decodeCodeOperationResult({
            kind: "repository-test-state",
            operationId: command.operationId,
            testRunId: command.testRunId,
            state: "interrupted",
            concerns: [],
            ...neverStarted,
          });
        const { run } = outcome;
        const evidence = this.#options.evidence.put(`${run.stdout.text}\n${run.stderr.text}`);
        const state =
          run.termination === "unavailable"
            ? "unavailable"
            : run.termination === "cancelled"
              ? "interrupted"
              : "completed";
        return decodeCodeOperationResult({
          kind: "repository-test-state",
          operationId: command.operationId,
          testRunId: command.testRunId,
          state,
          ...(state === "completed" ? { verdict: run.verdict } : {}),
          evidence,
          concerns: run.concerns,
          ...neverStarted,
        });
      }
      case "cancel-repository-test": {
        const cancelled = this.#testRuns.cancel(command);
        return cancelled
          ? decodeCodeOperationResult({
              kind: "repository-test-state",
              operationId: command.operationId,
              testRunId: command.testRunId,
              state: "interrupted",
              concerns: [],
            })
          : this.#failed(command.operationId, "unavailable", "Repository test is unavailable.");
      }
      case "run-scaffold": {
        // The renderer names an entry; the host owns the catalog and composes
        // the command line. An id the host does not publish is refused rather
        // than resolved into something adjacent.
        const scaffolds = this.#options.scaffolds;
        const entry = scaffolds?.entry(String(command.scaffoldId));
        if (scaffolds === undefined || entry === undefined) {
          return this.#failed(
            command.operationId,
            "unavailable",
            "This host offers no scaffold by that name.",
          );
        }
        const outcome = await scaffolds.run({
          runId: command.scaffoldRunId,
          entry,
          directoryName: command.directoryName,
          threadId: thread.id,
          checkoutId: checkout.id,
          executionPolicy: thread.executionPolicy,
          checkoutRoot: root.checkoutRoot,
          ...this.#windowsStrict(thread),
        });
        if (outcome.status === "refused") {
          return this.#failed(command.operationId, "invalid", outcome.message);
        }
        return decodeCodeOperationResult({
          kind: "scaffold-run",
          operationId: command.operationId,
          run: outcome.run,
        });
      }
      case "observe-git":
        if (git === undefined)
          return this.#failed(command.operationId, "unavailable", SERVER_OPERATION_UNAVAILABLE);
        await this.#settlementsInFlight.get(String(thread.id));
        await this.#settleLostPushes(thread, root.checkoutRoot, git);
        return this.#gitObservation(command, root.checkoutRoot, git);
      case "review-run":
        return this.#reviewRun(command, thread, root.checkoutRoot);
      case "merge-run":
        return this.#mergeRun(command, thread, root.checkoutRoot, admissionCurrent);
      case "prepare-git-hunks":
      case "stage-git-hunks":
      case "unstage-git-hunks":
      case "reverse-git-hunks":
        return this.#selectedHunks(
          command,
          windowId,
          thread,
          checkout,
          root,
          git,
          admissionCurrent,
        );
      case "stage-git":
        if (git === undefined)
          return this.#failed(command.operationId, "unavailable", SERVER_OPERATION_UNAVAILABLE);
        return this.#gitMutation(
          command.operationId,
          command.gitOperationId,
          "stage",
          await git.stage({
            checkoutId: checkout.id,
            checkoutRoot: root.checkoutRoot,
            paths: command.paths,
            expectedStateToken: command.expectedStateToken,
            executionPolicy: thread.executionPolicy,
            ...(admissionCurrent === undefined ? {} : { current: admissionCurrent }),
          }),
        );
      case "unstage-git":
        if (git === undefined)
          return this.#failed(command.operationId, "unavailable", SERVER_OPERATION_UNAVAILABLE);
        return this.#gitMutation(
          command.operationId,
          command.gitOperationId,
          "unstage",
          await git.unstage({
            checkoutId: checkout.id,
            checkoutRoot: root.checkoutRoot,
            paths: command.paths,
            expectedStateToken: command.expectedStateToken,
            executionPolicy: thread.executionPolicy,
            ...(admissionCurrent === undefined ? {} : { current: admissionCurrent }),
          }),
        );
      case "draft-git-text":
        if (git === undefined)
          return this.#failed(command.operationId, "unavailable", SERVER_OPERATION_UNAVAILABLE);
        return this.#gitDraft(command, thread, root.checkoutRoot, git);
      case "discard-git-changes": {
        if (git === undefined)
          return this.#failed(command.operationId, "unavailable", SERVER_OPERATION_UNAVAILABLE);
        if (this.#turnInThread(thread.id))
          return this.#failed(
            command.operationId,
            "conflict",
            "A turn is running in this thread. Wait for it to finish or stop it, then discard.",
          );
        const refusal = this.#checkoutOverwriteRefusal(thread, root.checkoutRoot, "discard");
        if (refusal !== undefined) return this.#failed(command.operationId, ...refusal);
        return this.#gitMutation(
          command.operationId,
          command.gitOperationId,
          "discard",
          await this.#overwriteCheckout(
            root.checkoutRoot,
            git.discard({
              checkoutId: checkout.id,
              checkoutRoot: root.checkoutRoot,
              paths: command.paths,
              expectedStateToken: command.expectedStateToken,
              executionPolicy: thread.executionPolicy,
              ...(admissionCurrent === undefined ? {} : { current: admissionCurrent }),
            }),
          ),
        );
      }
      case "commit-git": {
        if (git === undefined)
          return this.#failed(command.operationId, "unavailable", SERVER_OPERATION_UNAVAILABLE);
        const beforeCommit =
          checkout.kind === "remote-root" || thread.executionPolicy === "plan"
            ? undefined
            : this.#options.projectHooksBeforeCommit?.({
                thread,
                operationId: command.operationId,
                root: root.checkoutRoot,
                current: this.#checkoutCurrent(
                  windowId,
                  thread,
                  checkout,
                  root,
                  admissionCurrent ?? (() => true),
                ),
              });
        return this.#gitMutation(
          command.operationId,
          command.gitOperationId,
          "commit",
          await git.commit({
            ...(beforeCommit === undefined ? {} : { beforeCommit }),
            checkoutId: checkout.id,
            checkoutRoot: root.checkoutRoot,
            message: command.message,
            expectedStateToken: command.expectedStateToken,
            stagedSummary: command.stagedSummary,
            executionPolicy: thread.executionPolicy,
            ...(admissionCurrent === undefined ? {} : { current: admissionCurrent }),
          }),
        );
      }
      case "push-git": {
        if (git === undefined)
          return this.#failed(command.operationId, "unavailable", SERVER_OPERATION_UNAVAILABLE);
        const remoteBranch = command.remoteRef.replace(/^refs\/heads\//, "");
        const namedHead = pushesNamedHead
          ? await this.#namedHead(git, root.checkoutRoot, thread, command)
          : undefined;
        // The person may have moved this checkout onto another branch, or made
        // one here. Their own unforced push of that branch to its own name is
        // theirs to make. Git below refuses it unless the checkout is on that
        // branch, so it reaches no other thread's branch.
        const personsBranch =
          initiator === "user" &&
          command.force === undefined &&
          command.localRef === command.remoteRef &&
          command.localRef.startsWith("refs/heads/")
            ? { branch: remoteBranch, isDefaultBranch: false }
            : undefined;
        // A push that relies on the Project's choice never replaces the
        // default branch, so Git and the forge say first whether this is it.
        const ownHead =
          command.authorization.kind === "standing"
            ? await this.readNamedHead(
                thread,
                root.checkoutRoot,
                thread.deliveryTarget.branchIntent,
                git,
              )
            : undefined;
        // Read after that answer: a switch turned off meanwhile stops this push.
        const choices = this.#options.projectForgeChoices?.(thread);
        const decision = decidePushBranch({
          remoteBranch,
          ownBranch: thread.deliveryTarget.branchIntent,
          baseBranch: thread.deliveryTarget.proposedBaseBranch,
          ...(namedHead !== undefined
            ? {
                verifiedNamedHead: {
                  branch: namedHead.branch,
                  isDefaultBranch: namedHead.defaultBranch,
                },
              }
            : personsBranch !== undefined
              ? { verifiedNamedHead: personsBranch }
              : {}),
          ...(command.force === undefined ? {} : { force: command.force }),
          // The person's own click is their request; an agent's push needs an
          // approval for this act, which a standing Full access grant is not. A
          // push that names the Project's choice is held to it, whoever sent it.
          approvedForThisAct:
            command.authorization.kind === "approved" ||
            (initiator === "user" && command.authorization.kind !== "standing"),
          defaultBranchAllowedByProject: choices?.defaultBranchPush === true,
          ...(ownHead === undefined
            ? {}
            : {
                ownBranchReplace: {
                  allowedByProject: choices?.ownBranchReplace === true,
                  isDefaultBranch: ownHead.status !== "checked-out" || ownHead.defaultBranch,
                },
              }),
        });
        if (decision.decision === "refuse") {
          return this.#failed(
            command.operationId,
            "unauthorized",
            pushRefusalText(decision.reason),
          );
        }
        // Git asks again once the push leaves the checkout's queue, where it may
        // wait behind a slow hook: a switch turned off by then stops it too.
        const pushCurrent =
          command.authorization.kind === "standing"
            ? () =>
                admissionCurrent?.() !== false &&
                this.#options.projectForgeChoices?.(thread).ownBranchReplace === true
            : admissionCurrent;
        const pushed = await git.push({
          checkoutId: checkout.id,
          checkoutRoot: root.checkoutRoot,
          remote: command.remote,
          localRef: command.localRef,
          remoteRef: command.remoteRef,
          confirmation: command.confirmation,
          expectedHeadOid: command.expectedHeadOid,
          expectedStateToken: command.expectedStateToken,
          ...(command.force === undefined ? {} : { force: command.force }),
          authority: command.authorization.kind === "full-access" ? "full-access" : "approved",
          executionPolicy: thread.executionPolicy,
          ...(pushCurrent === undefined ? {} : { current: pushCurrent }),
          ...(namedHead === undefined
            ? {}
            : { namedHead: { branch: namedHead.branch, worktreeRoot: namedHead.worktreeRoot } }),
        });
        // Kept on the push's record: only a branch this thread put on the
        // remote is its own to replace on the Project's choice.
        const step = checkoutRuntimeWorkPlan(command)?.remoteStep;
        if (
          pushed.status === "applied" &&
          pushed.createdBranch === true &&
          step?.kind === "push" &&
          // Another repository of this thread may hold a branch of the same name.
          String(command.checkoutId) === String(thread.checkoutId)
        ) {
          this.#options.unconfirmedSteps?.describe(
            command.threadId,
            { id: command.gitOperationId, kind: "git" },
            { ...step, createdBranch: true },
          );
        }
        return this.#gitMutation(command.operationId, command.gitOperationId, "push", pushed);
      }
      case "pull-git": {
        if (git === undefined || git.pull === undefined)
          return this.#failed(command.operationId, "unavailable", SERVER_OPERATION_UNAVAILABLE);
        // What the checkout's branch holds is the person's to change; an
        // agent's route never carries this command.
        if (initiator !== "user")
          return this.#failed(
            command.operationId,
            "unauthorized",
            "Only the person can pull this thread's branch.",
          );
        const remote = thread.deliveryTarget.remoteName;
        if (remote === undefined)
          return this.#gitMutation(command.operationId, command.gitOperationId, "pull", {
            status: "rejected",
            reason: "no-remote-branch",
          });
        // A fast-forward runs beside a turn, the way the person's own `git
        // pull` would; it waits only for another overwrite of this folder.
        if (this.#overwriteInFlight(root.checkoutRoot) !== undefined)
          return this.#failed(
            command.operationId,
            "conflict",
            "Another operation is overwriting this checkout. Wait for it to finish, then pull.",
          );
        const strict = this.#options.threadStrict?.(thread) ?? true;
        const pulled = this.#gitMutation(
          command.operationId,
          command.gitOperationId,
          "pull",
          await this.#overwriteCheckout(
            root.checkoutRoot,
            git.pull({
              checkoutId: checkout.id,
              checkoutRoot: root.checkoutRoot,
              remote,
              expectedHeadOid: command.expectedHeadOid,
              expectedStateToken: command.expectedStateToken,
              git: strict ? "confined" : "host",
              timeoutMs: BACKGROUND_FETCH_TIME_LIMIT_MS,
              executionPolicy: thread.executionPolicy,
              // Asked again inside Git's per-checkout queue, as for a switch.
              ...(admissionCurrent === undefined ? {} : { current: admissionCurrent }),
            }),
          ),
        );
        return pulled;
      }
      case "restore-git-checkpoint": {
        const recorded =
          this.#options.restorePointRecorded?.({
            threadId: thread.id,
            checkoutId: checkout.id,
            checkpoint: command.checkpoint,
          }) ?? "unreadable";
        if (recorded === "unrecorded")
          return this.#failed(command.operationId, "conflict", RESTORE_POINT_FROM_ANOTHER_CHECKOUT);
        if (recorded === "unreadable")
          return this.#failed(command.operationId, "unavailable", RESTORE_POINTS_UNREADABLE);
        const refusal = this.#checkoutOverwriteRefusal(thread, root.checkoutRoot);
        if (refusal !== undefined) return this.#failed(command.operationId, ...refusal);
        return this.#gitMutation(
          command.operationId,
          command.gitOperationId,
          "restore-checkpoint",
          await this.#restoreInPlace(
            thread,
            checkout,
            root.checkoutRoot,
            command.checkpoint,
            retainRestoreAuthority(),
          ),
          checkout.id,
        );
      }
      case "switch-git-branch":
      case "create-git-branch": {
        const creates = command.kind === "create-git-branch";
        const switchBranch = git?.switchBranch;
        const createBranch = git?.createBranch;
        if ((creates ? createBranch : switchBranch) === undefined)
          return this.#failed(command.operationId, "unavailable", SERVER_OPERATION_UNAVAILABLE);
        // Which branch the checkout points at is the person's choice to
        // make; an agent's route never carries this command.
        if (initiator !== "user")
          return this.#failed(
            command.operationId,
            "unauthorized",
            creates
              ? "Only this computer's own person can make a branch in this thread."
              : "Only the person at an Octant window can switch this thread's branch.",
          );
        if (this.#turnInThread(thread.id))
          return this.#failed(
            command.operationId,
            "conflict",
            creates
              ? "A turn is running in this thread. Wait for it to finish or stop it, then make the branch."
              : "A turn is running in this thread. Wait for it to finish or stop it, then switch branches.",
          );
        // A branch switch rewrites the working tree like an overwrite: it
        // shares the overwrite exclusion with restores and discards, and a
        // turn starting after this check waits behind the registered write.
        // A new branch rewrites no file, but moves HEAD under anyone else
        // writing here, so it waits its turn the same way.
        const refusal = this.#checkoutOverwriteRefusal(thread, root.checkoutRoot, "switch");
        if (refusal !== undefined) return this.#failed(command.operationId, ...refusal);
        const target = {
          checkoutId: checkout.id,
          checkoutRoot: root.checkoutRoot,
          branch: command.branch,
          expectedStateToken: command.expectedStateToken,
          executionPolicy: thread.executionPolicy,
          // Asked again inside Git's per-checkout queue, just before the
          // write runs: the wait behind another mutation may have outlived
          // this request's admission.
          ...(admissionCurrent === undefined ? {} : { current: admissionCurrent }),
        };
        const moving =
          command.kind === "create-git-branch"
            ? createBranch?.(target)
            : switchBranch?.({ ...target, dirty: command.dirty });
        const moved = this.#gitMutation(
          command.operationId,
          command.gitOperationId,
          creates ? "create-branch" : "switch-branch",
          moving === undefined
            ? { status: "unavailable" }
            : await this.#overwriteCheckout(root.checkoutRoot, moving),
        );
        // The branch the checkout holds is journaled as part of its identity,
        // so the next thread read or Environment shows it rather than the
        // branch the thread was created on. Best effort: the move is
        // applied either way, and the next observe-git still answers truth.
        if (
          moved.kind === "git-mutation-state" &&
          moved.state === "completed" &&
          moved.headBranch !== undefined &&
          moved.headOid !== undefined &&
          this.#options.checkoutObserved !== undefined
        ) {
          try {
            // The refresh is awaited inside the case, so a rejected write
            // lands here rather than surfacing as an unhandled rejection.
            await this.#options.checkoutObserved(
              checkout.id,
              decodeCodeCheckoutHead({
                kind: "branch",
                name: moved.headBranch,
                oid: moved.headOid,
              }),
            );
          } catch {
            // A stale answer is refreshed by the next observation; the
            // journaled result is what the person acts on.
          }
        }
        return moved;
      }
      case "preview-code-rewind":
        return await this.#previewRewind(
          command,
          thread,
          checkout,
          root.checkoutRoot,
          thread.workingFolderId === undefined ? undefined : root.workingDirectory,
        );
      case THREAD_COMMAND.checkout.rewind:
        if (admissionCurrent?.() === false)
          return this.#failed(
            command.operationId,
            "unauthorized",
            "Checkout request is no longer current.",
          );
        return await this.#rewind(
          command,
          thread,
          checkout,
          root.checkoutRoot,
          retainRestoreAuthority(),
        );
      case "create-pull-request":
        return this.#pullRequest(command, thread, root.checkoutRoot, git, initiator, {
          windowId,
          checkout,
          personActor,
        });
      case "update-pull-request":
        return this.#updatePullRequest(command, thread, root.checkoutRoot, git, {
          windowId,
          checkout,
          personActor,
        });
      case "comment-pull-request":
        return this.#commentPullRequest(command, thread, root.checkoutRoot, git, {
          windowId,
          checkout,
          personActor,
        });
      case "merge-pull-request":
        return this.#mergePullRequest(command, thread, root.checkoutRoot, git, checkout);
      case "observe-pull-request":
        await this.#settlementsInFlight.get(String(thread.id));
        await this.#settleLostPullRequestSteps(thread);
        return this.#pullRequestReview(command, thread, root.checkoutRoot, git);
      case "observe-turn-review": {
        const preview = await this.#options.turns.reviewPreview?.({
          windowId,
          thread,
          operationId: command.turnOperationId,
          refresh: command.refresh,
          ...(admissionCurrent === undefined ? {} : { admissionCurrent }),
        });
        await this.#revalidateReviewEvidence(windowId, thread.id, checkout.id, admissionCurrent);
        if (preview?.capture !== undefined && preview.capture.checkoutId !== checkout.id)
          throw new CodeOperationServiceError("unauthorized");
        return decodeCodeOperationResult({
          kind: "turn-review-preview",
          operationId: command.operationId,
          turnOperationId: command.turnOperationId,
          threadId: thread.id,
          checkoutId: checkout.id,
          preview: preview ?? {
            status: "unavailable",
            explanation:
              "This turn has no retained captured comparison. No current working-tree diff was substituted.",
          },
        });
      }
      case "prepare-review-target": {
        const target = await this.resolveReviewTarget(windowId, command, admissionCurrent);
        const assessment = await this.#reviewAssessmentReader(
          root.checkoutRoot,
          git,
          thread.id,
        )(target);
        await this.#revalidateReviewEvidence(windowId, thread.id, checkout.id, admissionCurrent);
        return decodeCodeOperationResult({
          kind: "review-target-state",
          operationId: command.operationId,
          target,
          ...assessment,
        });
      }
      case "list-review-findings": {
        const findings = await this.#reviewFindings(windowId, thread.id);
        const assessed = [];
        const assess = this.#reviewAssessmentReader(root.checkoutRoot, git, thread.id);
        for (const finding of findings.slice(0, 256)) {
          const assessment =
            finding.checkoutId !== checkout.id
              ? {
                  anchorState: "unavailable",
                  explanation:
                    "This finding belongs to a previous checkout. Its original anchor is retained.",
                }
              : finding.anchor === undefined
                ? {
                    anchorState: "legacy",
                    explanation:
                      "Legacy file finding: no captured comparison revision was recorded.",
                  }
                : await assess({ ...finding, anchor: finding.anchor });
          assessed.push({ finding, ...assessment });
        }
        await this.#revalidateReviewEvidence(windowId, thread.id, checkout.id, admissionCurrent);
        return decodeCodeOperationResult({
          kind: "review-findings-state",
          operationId: command.operationId,
          threadId: thread.id,
          checkoutId: checkout.id,
          findings: assessed,
          truncated: findings.length > 256,
        });
      }
      case "prepare-review-correction": {
        const prepared = await this.#prepareReviewCorrection(
          windowId,
          thread,
          command.findings,
          root.checkoutRoot,
          git,
          admissionCurrent,
        );
        return decodeCodeOperationResult({
          kind: "review-correction-prepared",
          operationId: command.operationId,
          prepared,
        });
      }
      case "create-review-finding": {
        const finding = await this.#options.reviewFindings.create(
          windowId,
          {
            id: command.findingId,
            threadId: thread.id,
            checkoutId: checkout.id,
            fileId: command.fileId,
            path: command.path,
            fileDigest: command.fileDigest,
            ...(command.anchor === undefined ? {} : { anchor: command.anchor }),
            location: command.location,
            severity: command.severity,
            summary: command.summary,
            author: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
            provenance: { kind: "manual" },
          },
          admissionCurrent,
          personActor,
        );
        return finding.id === command.findingId
          ? decodeCodeOperationResult({
              kind: "review-finding-state",
              operationId: command.operationId,
              finding,
            })
          : this.#failed(command.operationId, "stale", "Review finding identity is invalid.");
      }
      case "update-review-finding":
        return decodeCodeOperationResult({
          kind: "review-finding-state",
          operationId: command.operationId,
          finding: await this.#options.reviewFindings.changeState(
            windowId,
            {
              findingId: command.findingId,
              threadId: thread.id,
              checkoutId: checkout.id,
              expectedVersion: command.expectedVersion,
              state: command.state,
            },
            admissionCurrent,
            personActor,
          ),
        });
      case "start-provider-turn":
        return this.#providerTurn(
          command,
          windowId,
          thread,
          root.checkoutRoot,
          attachments,
          admissionCurrent,
          root.rootIdentity,
          routineRun,
          thread.workingFolderId === undefined ? undefined : root.workingDirectory,
          thread.workingFolderId === undefined ? undefined : root.rootCurrent,
          includeProductFeedback,
          connectorTransferSignal,
          withoutAuto,
          coordinatorHostTurn && routineRun === undefined,
          recordAuthorityRefusal,
          scopeOrigin,
        );
      case "answer-provider-input":
        return this.#providerInput(
          windowId,
          command,
          thread,
          root.checkoutRoot,
          initiator,
          admissionCurrent,
        );
      case "answer-provider-approval": {
        // A standing Project answer is the person's alone, and only while the
        // request still speaks for them: a device lowered after it asked
        // answers once.
        const byPerson = initiator === "user" && admissionCurrent?.() !== false;
        return this.#providerResult(
          command.operationId,
          await this.#options.turns.answerApproval({
            thread,
            checkoutRoot: root.checkoutRoot,
            approvalId: command.approvalId,
            decision: command.decision,
            windowId,
            // A standing Project answer is the person's alone: an
            // unproved device answers as an agent and allows only this once.
            ...(command.rememberForProject === true && byPerson
              ? {
                  rememberedForProjectBy:
                    personActor?.kind === "remote-device"
                      ? { kind: "paired-device" as const, deviceId: String(personActor.deviceId) }
                      : { kind: "window" as const, windowId },
                }
              : {}),
            // Anyone the route let answer may keep an allow for the session.
            ...(command.keepForSession === true ? { keepForSession: true as const } : {}),
            answeredAs: requestedAs,
            // Anyone the route let answer may say why they declined.
            ...(command.reason === undefined ? {} : { reason: command.reason }),
          }),
        );
      }
      case "force-stop-provider-turn":
        return this.#providerResult(
          command.operationId,
          this.#options.turns.forceStop === undefined
            ? {
                state: "failed",
                failure: {
                  category: "failed",
                  message: "This runtime does not support force-stopping an owned attempt.",
                },
              }
            : await this.#options.turns.forceStop({
                thread,
                checkoutRoot: root.checkoutRoot,
                turnOperationId: command.turnOperationId,
                stopRequestedBy: initiator === "user" ? "person" : "another",
                stopRequestedAs: requestedAs,
              }),
        );
      case "cancel-provider-turn": {
        // A turn still preparing is not the runtime's yet, so the runtime
        // cannot stop it; releasing it here is what lets a refused restore
        // through, as the refusal promised.
        const stopRequestedBy = initiator === "user" ? "person" : "another";
        const stoppedStarts: StartingTurn[] = [];
        for (const starting of this.#startingTurns) {
          if (
            String(starting.thread.id) === String(thread.id) &&
            starting.checkoutRoot === root.checkoutRoot &&
            (command.turnOperationId === undefined ||
              String(starting.operationId) === String(command.turnOperationId))
          ) {
            starting.cancelled = true;
            starting.stopRequestedBy = stopRequestedBy;
            starting.stopRequestedAs = requestedAs;
            this.#startingTurns.delete(starting);
            stoppedStarts.push(starting);
          }
        }
        const cancelled = await this.#options.turns.cancel({
          thread,
          checkoutRoot: root.checkoutRoot,
          stopRequestedBy,
          stopRequestedAs: requestedAs,
          ...(command.turnOperationId === undefined
            ? {}
            : { turnOperationId: command.turnOperationId }),
        });
        // A start the runtime has not taken on never will be now, so it is
        // journaled as stopped here: its preparation may not return for a long
        // time, and until then the transcript would show it running. One the
        // runtime took on just before this Stop is its live turn, stopped and
        // settled the way any live turn is.
        for (const starting of stoppedStarts) {
          const takenOn =
            cancelled.state !== "failed" &&
            (cancelled.stoppedOperationId === undefined ||
              String(cancelled.stoppedOperationId) === String(starting.operationId));
          if (!takenOn) this.#journalStoppedStart(starting);
        }
        return this.#providerResult(
          command.operationId,
          stoppedStarts.length > 0 && cancelled.state === "failed"
            ? { state: "interrupted" }
            : cancelled,
        );
      }
      case "resolve-unconfirmed-step":
        // Settled before execution, on the person's word alone; it never runs here.
        return this.#failed(command.operationId, "invalid", "This step is not run here.");
    }
  }

  #terminal(
    operationId: CodeOperationCommand["operationId"],
    snapshot: CodeOperationTerminalSnapshot,
    includeTranscript = true,
    browserGrant?: TerminalBrowserGrantOutcome,
  ): CodeOperationResult {
    const transcript = includeTranscript ? snapshot.transcript.chunks.join("") : "";
    const startedIn = this.#terminalOwners.get(snapshot.terminalId)?.startedIn;
    const base = {
      kind: "terminal-state",
      operationId,
      terminalId: snapshot.terminalId,
      state: snapshot.status,
      ...(transcript.length === 0 ? {} : { transcript: this.#options.evidence.put(transcript) }),
      ...(browserGrant === undefined ? {} : { browserGrant }),
      ...(startedIn === undefined ? {} : { startedIn }),
    } as const;
    return snapshot.status === "exited"
      ? decodeCodeOperationResult({ ...base, state: "exited", exitCode: snapshot.exitCode ?? null })
      : decodeCodeOperationResult(base);
  }

  /**
   * Start journaling this terminal for one more surface.
   *
   * The readers already following the terminal keep their own operations: a
   * second surface opening the same shell is another window onto it, not a
   * handover, so output after this point is written to every reader's journal.
   * The observer is re-armed against the transcript the joining reader was
   * handed, which is exactly where every existing reader had been written up
   * to, so nobody is sent the same output twice.
   */
  #activateTerminalOutput(
    terminalId: string,
    operationId: CodeOperationId,
    nextCursor: number,
  ): void {
    const owner = this.#terminalOwners.get(terminalId);
    if (owner === undefined || this.#options.terminals.observe === undefined) return;
    owner.removeOutputListener?.();
    this.#admitTerminalReader(owner, operationId, nextCursor);
    const outputBaseline = owner.outputBaseline;
    delete owner.outputBaseline;
    const resumeFrom = outputBaseline ?? owner.journaledCharacters;
    owner.removeOutputListener = this.#options.terminals.observe(
      terminalId,
      (emission) => {
        owner.journaledCharacters = emission.characters;
        let content: CodeEvidenceReference | undefined;
        try {
          content =
            emission.text.length > 0
              ? this.#options.evidence.put(emission.text, {
                  truncated: emission.replace && emission.snapshot.transcript.truncated,
                })
              : undefined;
        } catch {
          // Output that cannot be stored cannot be journaled for anyone, so the
          // shell must not stay interactive behind an unrecorded transcript.
          this.#abandonTerminal(terminalId);
          return;
        }
        // Snapshot the seated readers: journaling can evict one mid-loop, and
        // the emission belongs to exactly the readers that were seated when it
        // arrived.
        for (const reader of Array.from(owner.readers.values())) {
          this.#journalTerminalEmission(terminalId, owner, reader, emission, content);
        }
        // The process outlives any one surface, so it is only torn down once
        // nothing is journaling it any more.
        if (owner.readers.size === 0) this.#abandonTerminal(terminalId);
        else if (emission.snapshot.status !== "running") {
          this.#deactivateTerminalOutput(terminalId);
        }
      },
      // The joining surface's own snapshot when it has one; otherwise where the
      // journal had reached. Neither is the launch, which would journal it all again.
      resumeFrom === undefined ? undefined : { afterCharacters: resumeFrom },
    );
  }

  /**
   * Seat one more reader on a terminal, making room if the seats are full.
   *
   * The reader evicted is the one that has gone longest without reading, which
   * is the surface most likely to be gone; a surface that is still on screen
   * reads every couple of seconds and cannot be the oldest while a departed
   * one is still seated.
   */
  #admitTerminalReader(
    owner: TerminalOwner,
    operationId: CodeOperationId,
    nextCursor: number,
  ): void {
    owner.readers.delete(String(operationId));
    while (owner.readers.size >= MAX_TERMINAL_READERS) {
      // A window reading live is on screen even though it reads no journal, so
      // it is the last to be collected.
      const all = [...owner.readers.values()];
      const idle = all.filter(
        (reader) => !this.#liveReaderOperations.has(String(reader.operationId)),
      );
      const quietest = (idle.length === 0 ? all : idle).reduce((oldest, candidate) =>
        candidate.lastReadTick < oldest.lastReadTick ? candidate : oldest,
      );
      owner.readers.delete(String(quietest.operationId));
    }
    owner.readers.set(String(operationId), {
      operationId,
      nextCursor,
      lastReadTick: ++this.#terminalReadTick,
      lastTerminalStatus: "running",
    });
  }

  /**
   * Write one emission into one reader's journal.
   *
   * A reader whose journal refuses the write is dropped rather than taken as a
   * reason to stop journaling for everyone else; an unjournaled PTY is only
   * reached when the last reader has gone.
   */
  #journalTerminalEmission(
    terminalId: string,
    owner: TerminalOwner,
    reader: TerminalOutputReader,
    emission: TerminalOutputEmission,
    content: CodeEvidenceReference | undefined,
  ): void {
    try {
      if (content !== undefined) {
        this.#options.events.append({
          threadId: owner.threadId as ThreadId,
          operationId: reader.operationId,
          expectedCursor: reader.nextCursor,
          event: {
            kind: "terminal-output",
            terminalId: terminalId as never,
            content,
            replace: emission.replace,
          },
        });
        reader.nextCursor += 1;
      }
      if (
        emission.snapshot.status !== reader.lastTerminalStatus ||
        emission.snapshot.exitCode !== reader.lastExitCode
      ) {
        this.#options.events.append({
          threadId: owner.threadId as ThreadId,
          operationId: reader.operationId,
          expectedCursor: reader.nextCursor,
          event: {
            kind: "terminal-state-changed",
            terminalId: terminalId as never,
            state: emission.snapshot.status,
            ...(emission.snapshot.status === "exited"
              ? { exitCode: emission.snapshot.exitCode ?? null }
              : {}),
          },
        });
        reader.nextCursor += 1;
        reader.lastTerminalStatus = emission.snapshot.status;
        if (emission.snapshot.exitCode === undefined) delete reader.lastExitCode;
        else reader.lastExitCode = emission.snapshot.exitCode;
      }
    } catch {
      owner.readers.delete(String(reader.operationId));
    }
  }

  /** Close a terminal nothing is journaling any more. */
  #abandonTerminal(terminalId: string): void {
    this.#deactivateTerminalOutput(terminalId);
    try {
      const termination = this.#options.terminals.terminate(terminalId);
      void Promise.resolve(termination).catch(() => undefined);
    } catch {
      // Ownership is already revoked. A transport-level close failure is
      // contained here so an unjournaled PTY can never remain interactive.
    }
  }

  #deactivateTerminalOutput(terminalId: string): void {
    const owner = this.#terminalOwners.get(terminalId);
    owner?.removeOutputListener?.();
    this.#terminalOwners.delete(terminalId);
    // Every way a shell stops being the one this window follows passes here, so
    // a Browser grant minted for that session ends with it.
    this.#options.terminalBrowserGrants?.terminalClosed(terminalId);
  }

  async #terminalInput(
    command: Extract<CodeOperationCommand, { readonly kind: "write-terminal" | "resize-terminal" }>,
    windowId: WindowId,
    thread: ThreadWithCheckout,
    checkout: CodeCheckoutIdentity,
  ): Promise<CodeOperationResult> {
    const owner = await this.#resolveTerminalOwner(command, windowId, thread, checkout);
    if (owner === "unauthorized")
      return this.#failed(
        command.operationId,
        "unauthorized",
        THREAD_RESPONSE_MESSAGES.terminalElsewhere,
      );
    if (owner === "absent")
      return this.#failed(command.operationId, "unavailable", "Terminal is unavailable.");
    if (command.kind === "write-terminal") {
      this.#options.terminals.write(command.terminalId, command.data);
    } else {
      this.#options.terminals.resize(command.terminalId, command.columns, command.rows);
    }
    return this.#terminal(
      command.operationId,
      this.#options.terminals.attach(command.terminalId),
      false,
    );
  }

  /**
   * Resolves the terminal a command targets, waiting out an in-flight launch.
   * `absent` means no start was ever recorded for the identifier; `ok` means
   * the launch — pending or finished — belongs to this scope.
   */
  async #resolveTerminalOwner(
    command: Extract<CodeOperationCommand, { readonly terminalId: string }>,
    windowId: WindowId,
    thread: ThreadWithCheckout,
    checkout: CodeCheckoutIdentity,
  ): Promise<"ok" | "absent" | "unauthorized"> {
    const owner = this.#terminalOwners.get(command.terminalId);
    if (owner === undefined) return "absent";
    if (owner.starting !== undefined) {
      try {
        await owner.starting;
      } catch {
        // The start operation journaled the launch's own failure.
      }
      if (this.#terminalOwners.get(command.terminalId) !== owner) return "absent";
    }
    return owner.windowId === String(windowId) &&
      owner.threadId === thread.id &&
      owner.checkoutId === checkout.id
      ? "ok"
      : "unauthorized";
  }

  /**
   * What this run produced, measured against the branch it targets.
   *
   * The comparison runs in the run's own worktree — it is the checkout that has
   * the branch — and reads only. The base ref is the thread's confirmed
   * delivery target, remote-tracking first, because that is what a pull request
   * would be opened against and what a merge would land on.
   */
  async #reviewRun(
    command: Extract<CodeOperationCommand, { readonly kind: "review-run" }>,
    thread: ThreadWithCheckout,
    checkoutRoot: string,
  ): Promise<CodeOperationResult> {
    const compare = this.#options.git.compareBranch;
    const readDiff = this.#options.git.readBranchDiff;
    if (compare === undefined || readDiff === undefined) {
      return this.#failed(command.operationId, "unavailable", "Run review is unavailable.");
    }
    const branch = thread.deliveryTarget.branchIntent;
    const observed = await this.#options.git.observe({
      checkoutRoot,
      maxDiffBytes: command.maxDiffBytes,
    });
    if (observed.status !== "ready" || observed.statusEntries === undefined) {
      return this.#failed(command.operationId, "unavailable", "Run review is unavailable.");
    }
    for (const baseRef of [
      `${thread.deliveryTarget.remoteName}/${thread.deliveryTarget.proposedBaseBranch}`,
      thread.deliveryTarget.proposedBaseBranch,
    ]) {
      const comparison = await compare({ checkoutRoot, baseRef, headRef: "HEAD" });
      if (comparison.status !== "ready") continue;
      const diff = await readDiff({
        checkoutRoot,
        baseRef,
        ...(command.ignoreWhitespace === true ? { ignoreWhitespace: true } : {}),
      });
      if (diff.status !== "ready") continue;
      return decodeCodeOperationResult({
        kind: "run-reviewed",
        reviewScope: { threadId: thread.id, checkoutId: command.checkoutId },
        operationId: command.operationId,
        gitOperationId: command.gitOperationId,
        outcome: {
          branch,
          baseRef,
          head: comparison.head,
          ...(comparison.base === undefined ? {} : { base: comparison.base }),
          ahead: comparison.ahead,
          behind: comparison.behind,
          changedPaths: diff.paths,
          diff: this.#options.evidence.put(diff.diff, { truncated: diff.diffTruncated }),
          // Work the run never committed is work a merge would leave behind, so
          // the review names it rather than letting the diff imply it is all
          // there is.
          uncommittedPaths: observed.statusEntries.map((entry) => entry.path),
          mergeability: comparison.mergeability,
        },
      });
    }
    return this.#failed(command.operationId, "unavailable", "Run review is unavailable.");
  }

  /**
   * Bring the run home: merge its branch into the base branch, in the base
   * checkout.
   *
   * Every refusal is decided before anything moves, from facts the host reads
   * itself: the base checkout must be on the base branch and clean, the run
   * must have committed everything it means to bring, and Git must have said
   * the merge is clean. The confirmation the caller sent must match the run the
   * host sees, so a merge computed against a stale review is refused rather
   * than applied.
   */
  async #mergeRun(
    command: Extract<CodeOperationCommand, { readonly kind: "merge-run" }>,
    thread: ThreadWithCheckout,
    runCheckoutRoot: string,
    admissionCurrent?: () => boolean,
  ): Promise<CodeOperationResult> {
    const merge = this.#options.git.mergeRun;
    const resolveBase = this.#options.resolveBaseCheckout;
    if (merge === undefined || resolveBase === undefined) {
      return this.#failed(
        command.operationId,
        "unavailable",
        "Bringing a run home is unavailable.",
      );
    }
    if (
      command.confirmation.branch !== thread.deliveryTarget.branchIntent ||
      command.confirmation.baseBranch !== thread.deliveryTarget.proposedBaseBranch
    ) {
      return this.#failed(
        command.operationId,
        "invalid",
        "The confirmed branch does not match this thread's branch.",
      );
    }
    // The merge is decided against a review the host takes now, not against the
    // one the caller happens to be holding: a run that moved since it was read
    // is refused rather than merged on trust.
    const review = await this.#reviewRun(
      { ...command, kind: "review-run", maxDiffBytes: 1_024 },
      thread,
      runCheckoutRoot,
    );
    if (review.kind !== "run-reviewed") return review;
    const base = await resolveBase(thread);
    const decision = decideRunMerge({
      outcome: review.outcome,
      base:
        base.status === "observed"
          ? { status: "observed", branch: base.branch, clean: base.clean }
          : { status: "unavailable" },
      baseBranch: command.confirmation.baseBranch,
      confirmedHead: command.confirmation.expectedHeadOid,
    });
    if (decision.decision === "refuse") {
      // A refusal here is a state the user can fix, not a broken host: it is
      // reported as stale so the surface re-reads rather than retries blindly.
      return this.#failed(command.operationId, "stale", runMergeRefusalText(decision.reason));
    }
    if (base.status !== "observed") {
      return this.#failed(
        command.operationId,
        "unavailable",
        "Bringing a run home is unavailable.",
      );
    }
    // This writes the Project's checkout. An Office save there can have
    // passed its last check even if the base still looks clean to Git.
    if (this.#overwriteInFlight(base.checkoutRoot) !== undefined)
      return this.#failed(
        command.operationId,
        "conflict",
        "Another operation is overwriting this checkout. Wait for it to finish, then merge.",
      );
    return this.#gitMutation(
      command.operationId,
      command.gitOperationId,
      "merge-run",
      await this.#overwriteCheckout(
        base.checkoutRoot,
        merge({
          checkoutRoot: base.checkoutRoot,
          branch: command.confirmation.branch,
          authority: command.authorization.kind === "approved" ? "approved" : "full-access",
          executionPolicy: thread.executionPolicy,
          ...(admissionCurrent === undefined ? {} : { current: admissionCurrent }),
        }),
      ),
    );
  }

  /**
   * Settle, as the host and without a window, the thread's push and pull
   * request steps whose outcome a restart left unknown, by the same looks at
   * the remote that opening its Git and pull request tabs takes. Only an
   * active thread is looked at, through its own checkout and remote and the
   * pull request each step recorded; a thread that fails any of those checks
   * is skipped and its steps stay unconfirmed.
   *
   * `stepSignal` is asked once per step and bounds that step's reads: a step
   * whose reads it aborts stays unconfirmed, as an unreadable remote does.
   */
  async settleUnconfirmedSteps(
    scopeId: WindowId,
    threadId: ThreadId,
    stepSignal: () => AbortSignal,
  ): Promise<CodeUnconfirmedStepSettlement> {
    const key = String(threadId);
    // A push or comment the person already sent on the thread finishes first,
    // for the same reason a retry waits for this look.
    const sending = [...this.#remoteStepsInFlight]
      .filter(([step]) => step.startsWith(`${key}:`))
      .map(([, result]) => result.catch(() => undefined));
    const running = Promise.all(sending).then(() =>
      this.#settleUnconfirmedSteps(scopeId, threadId, stepSignal),
    );
    // Whoever waits for it only needs it over, never its failure.
    const over = running.catch(() => undefined);
    this.#settlementsInFlight.set(key, over);
    try {
      return await running;
    } finally {
      if (this.#settlementsInFlight.get(key) === over) this.#settlementsInFlight.delete(key);
    }
  }

  async #settleUnconfirmedSteps(
    scopeId: WindowId,
    threadId: ThreadId,
    stepSignal: () => AbortSignal,
  ): Promise<CodeUnconfirmedStepSettlement> {
    const thread = this.#options.authority.readThread(threadId);
    if (thread === undefined || thread.lifecycle !== "active")
      return { status: "skipped", reason: "thread-not-active" };
    if (!(await this.#options.authority.canAccessProject(scopeId, thread.projectId)))
      return { status: "skipped", reason: "unauthorized" };
    const checkout = this.#options.authority.readCheckout(thread.checkoutId);
    // A restart marks every available checkout waiting until a window looks
    // at it again, so waiting is what a just-restarted host finds. The root
    // resolved below re-checks the Project binding and the folder itself, and
    // settling only reads the remote, so waiting is accepted; a checkout
    // recorded as gone is not.
    if (
      checkout === undefined ||
      checkout.repositoryId !== thread.repositoryId ||
      checkout.availability === "unavailable"
    )
      return { status: "skipped", reason: "checkout-unavailable" };
    if (checkout.kind === "remote-root" && this.#options.holdsServerThread?.(thread) !== true)
      return { status: "skipped", reason: "checkout-unavailable" };
    // Resolving the root probes the folder and its repository, which a stalled
    // mount can hold indefinitely; the step's bound covers it too, so a stuck
    // probe neither occupies a worker nor holds shutdown. The same signal goes
    // into the probe, so an abandoned probe's Git is killed rather than left
    // running behind the step.
    const signal = stepSignal();
    const root = await untilAborted(
      signal,
      Promise.resolve(
        this.#options.authority.resolveCheckoutRoot(scopeId, thread, checkout, signal),
      ),
    );
    if (root === undefined) return { status: "skipped", reason: "checkout-unavailable" };
    // A server thread's Git runs on its server, as its Git tab's does.
    const git =
      checkout.kind === "remote-root" ? this.#options.serverGit?.(thread) : this.#options.git;
    if (git !== undefined) await this.#settleLostPushes(thread, root.checkoutRoot, git, stepSignal);
    await this.#settleLostPullRequestSteps(thread, stepSignal);
    return { status: "looked" };
  }

  /**
   * A push the host lost mid-flight is settled by where the remote branch now
   * points: at the pushed commit, it landed; anywhere else or nowhere, it did
   * not, and pushing again is safe. A remote that cannot be read leaves the step
   * unconfirmed rather than guessing.
   */
  async #settleLostPushes(
    thread: ThreadWithCheckout,
    checkoutRoot: string,
    git: CodeOperationGitPort,
    stepSignal?: () => AbortSignal,
  ): Promise<void> {
    const steps = this.#options.unconfirmedSteps;
    if (steps === undefined || git.remoteHead === undefined) return;
    for (const work of steps.list(thread.id)) {
      const step = work.remoteStep;
      if (work.state !== "ambiguous" || step?.kind !== "push") continue;
      const signal = stepSignal?.();
      const remote = await untilAborted(
        signal,
        git.remoteHead(
          {
            checkoutRoot,
            remote: step.remote,
            remoteRef: step.remoteRef,
            executionPolicy: thread.executionPolicy,
          },
          signal,
        ),
      );
      if (remote === undefined || remote.status === "unavailable") continue;
      steps.settle(
        work,
        remote.status === "found" && remote.oid === step.commitOid ? "completed" : "failed",
      );
    }
  }

  /**
   * A pull request the host lost while creating it is settled by looking for
   * the thread's pull request: one found, open or already closed, means it was
   * created. A lost comment is settled by looking for its text among the
   * person's own comments on that pull request. Updates and merges cannot be
   * told apart from an earlier one this way, so they stay unconfirmed.
   */
  async #settleLostPullRequestSteps(
    thread: ThreadWithCheckout,
    stepSignal?: () => AbortSignal,
  ): Promise<void> {
    const steps = this.#options.unconfirmedSteps;
    const locate = this.#options.pullRequests.locate;
    if (steps === undefined || locate === undefined) return;
    for (const work of steps.list(thread.id)) {
      const step = work.remoteStep;
      if (work.state !== "ambiguous" || step?.kind !== "pull-request") continue;
      if (step.action === "comment") {
        // Settled only against the pull request it was posted to, and only
        // from a count taken before the post; a record without either stays
        // unconfirmed rather than being judged against the wrong evidence.
        if (
          step.commentDigest === undefined ||
          step.pullRequest === undefined ||
          step.priorMatches === undefined
        )
          continue;
        const signal = stepSignal?.() ?? new AbortController().signal;
        const commentHost = await this.#repositoryHost(thread.projectId);
        if (commentHost === undefined) continue;
        const matches = await untilAborted(
          signal,
          this.#ownMatchingComments(
            { ...step.pullRequest, projectId: thread.projectId, host: commentHost },
            step.commentDigest,
            step.reviewThreadId,
            signal,
          ),
        );
        if (matches !== undefined)
          steps.settle(work, matches > step.priorMatches ? "completed" : "failed");
        continue;
      }
      if (step.action !== "create") continue;
      const signal = stepSignal?.() ?? new AbortController().signal;
      const found = await untilAborted(
        signal,
        (async () => {
          const open = await locate(thread.id, "open", signal);
          return open.status === "none" ? await locate(thread.id, "closed", signal) : open;
        })(),
      );
      if (found?.status === "found") steps.settle(work, "completed");
      else if (found?.status === "none") steps.settle(work, "failed");
    }
  }

  /**
   * How many of the signed-in person's own comments on the pull request (or in
   * the review thread a reply answered) carry this text, or `undefined` when
   * they cannot be read. A count rather than a yes/no: the person may have
   * posted the same short text before, and only a rise shows a new post.
   */
  async #ownMatchingComments(
    target: ForgePullRequestIdentityRequest,
    commentDigest: string,
    reviewThreadId: string | undefined,
    signal: AbortSignal = new AbortController().signal,
  ): Promise<number | undefined> {
    const read = this.#options.pullRequests.actions?.ownComments;
    if (read === undefined) return undefined;
    const comments = await read(
      {
        ...(target.projectId && { projectId: target.projectId }),
        host: target.host,
        owner: target.owner,
        name: target.name,
        number: target.number,
        ...(reviewThreadId === undefined ? {} : { threadNodeId: reviewThreadId }),
      },
      signal,
    );
    if (comments.status !== "read") return undefined;
    return comments.bodies.filter((body) => pullRequestCommentDigest(body) === commentDigest)
      .length;
  }

  async #gitObservation(
    command: Extract<CodeOperationCommand, { readonly kind: "observe-git" }>,
    checkoutRoot: string,
    git: CodeOperationGitPort,
  ): Promise<CodeOperationResult> {
    const result = await git.observe({
      checkoutRoot,
      maxDiffBytes: command.maxDiffBytes,
      ...(command.diffPaths === undefined ? {} : { diffPaths: command.diffPaths }),
      ...(command.ignoreWhitespace === true ? { ignoreWhitespace: true } : {}),
      ...(command.untrackedFiles === "all" ? { untrackedFiles: "all" as const } : {}),
    });
    if (
      result.status !== "ready" ||
      result.head === undefined ||
      result.stateToken === undefined ||
      result.statusEntries === undefined ||
      result.changedPaths === undefined ||
      result.diff === undefined ||
      result.remotes === undefined ||
      result.worktrees === undefined
    )
      return this.#failed(
        command.operationId,
        result.status === "unavailable" ? "unavailable" : "failed",
        "Git observation is unavailable.",
      );
    return decodeCodeOperationResult({
      kind: "git-observed",
      reviewScope: { threadId: command.threadId, checkoutId: command.checkoutId },
      operationId: command.operationId,
      gitOperationId: command.gitOperationId,
      head:
        result.head.kind === "branch"
          ? { kind: "branch", name: result.head.name!, oid: result.head.oid }
          : result.head.kind === "unborn"
            ? { kind: "unborn", name: result.head.name! }
            : { kind: "detached", oid: result.head.oid },
      stateToken: result.stateToken,
      status: result.statusEntries,
      changedPaths: result.changedPaths,
      ...(typeof result.insertions === "number" && typeof result.deletions === "number"
        ? { insertions: result.insertions, deletions: result.deletions }
        : {}),
      diff: this.#options.evidence.put(result.diff, { truncated: result.diffTruncated === true }),
      remotes: result.remotes.map((remote) => ({
        name: remote.name,
        fetch:
          remote.fetch.kind === "local"
            ? { kind: "local" }
            : { kind: "network", url: remote.fetch.url! },
        push:
          remote.push.kind === "local"
            ? { kind: "local" }
            : { kind: "network", url: remote.push.url! },
      })),
      upstream: result.upstream ?? null,
      worktrees: result.worktrees,
    });
  }

  #checkoutCurrent(
    windowId: WindowId,
    thread: ThreadWithCheckout,
    checkout: CodeCheckoutIdentity,
    root: NonNullable<Awaited<ReturnType<CodeOperationAuthorityPort["resolveCheckoutRoot"]>>>,
    admissionCurrent?: () => boolean,
    requestAccess?: (projectId: ThreadWithCheckout["projectId"]) => boolean,
  ): () => boolean {
    const threadProof = JSON.stringify(thread);
    const checkoutProof = JSON.stringify(checkout);
    return () => {
      try {
        const stored = this.#options.authority.readThread(thread.id);
        const effective =
          stored === undefined
            ? undefined
            : (this.#options.authority.effectiveThread?.(windowId, stored) ?? stored);
        return (
          admissionCurrent?.() === true &&
          (requestAccess === undefined
            ? this.#options.authority.currentProjectAccess?.(windowId, thread.projectId)
            : requestAccess(thread.projectId)) === true &&
          JSON.stringify(effective) === threadProof &&
          JSON.stringify(this.#options.authority.readCheckout(checkout.id)) === checkoutProof &&
          root.rootCurrent?.() === true &&
          admissionCurrent() === true
        );
      } catch {
        return false;
      }
    };
  }

  async #selectedHunks(
    command: Extract<
      CodeOperationCommand,
      {
        readonly kind:
          | "prepare-git-hunks"
          | "stage-git-hunks"
          | "unstage-git-hunks"
          | "reverse-git-hunks";
      }
    >,
    windowId: WindowId,
    thread: ThreadWithCheckout,
    checkout: CodeCheckoutIdentity,
    root: NonNullable<Awaited<ReturnType<CodeOperationAuthorityPort["resolveCheckoutRoot"]>>>,
    git: CodeOperationGitPort | undefined,
    admissionCurrent?: () => boolean,
  ): Promise<CodeOperationResult> {
    const current = this.#checkoutCurrent(windowId, thread, checkout, root, admissionCurrent);
    if (root.rootIdentity === undefined)
      return this.#failed(
        command.operationId,
        "unavailable",
        "The original checkout root cannot be verified. Refresh Review before trying again.",
      );
    const rootDigest = createHash("sha256")
      .update(
        JSON.stringify([
          thread.id,
          thread.projectId,
          thread.bindingRevisionId,
          checkout.id,
          checkout.repositoryId,
          root.checkoutRoot,
          root.rootIdentity.device,
          root.rootIdentity.inode,
        ]),
      )
      .digest("hex");
    if (!current())
      return this.#failed(
        command.operationId,
        "unauthorized",
        "Checkout authority changed. Refresh Review before trying again.",
      );
    if (command.kind === "prepare-git-hunks") {
      const comparison = await git?.prepareHunks?.({
        checkoutId: checkout.id,
        checkoutRoot: root.checkoutRoot,
        scope: command.scope,
        current,
      });
      if (!current())
        return this.#failed(
          command.operationId,
          "unauthorized",
          "Checkout authority changed. Refresh Review before trying again.",
        );
      if (comparison?.status !== "ready")
        return this.#failed(
          command.operationId,
          "unavailable",
          "Exact Git hunks are unavailable. Refresh the checkout and try again.",
        );
      return decodeCodeOperationResult({
        kind: "git-hunks",
        operationId: command.operationId,
        threadId: thread.id,
        checkoutId: checkout.id,
        gitOperationId: command.gitOperationId,
        scope: comparison.scope,
        stateToken: comparison.stateToken,
        digest: comparison.digest,
        rootDigest,
        hunks: comparison.hunks,
        unavailable: comparison.unavailable,
        diff: this.#options.evidence.put(comparison.diff.text, {
          truncated: comparison.diff.truncated,
        }),
      });
    }
    const comparison = this.#replay(thread.id, command.comparisonOperationId, 0, 16)
      .frames.map((frame) =>
        frame.event.kind === "operation-result" ? frame.event.result : undefined,
      )
      .find((result) => result?.kind === "git-hunks");
    const action =
      command.kind === "stage-git-hunks"
        ? "stage"
        : command.kind === "unstage-git-hunks"
          ? "unstage"
          : "reverse";
    if (
      comparison?.kind !== "git-hunks" ||
      comparison.threadId !== thread.id ||
      comparison.checkoutId !== checkout.id ||
      comparison.rootDigest !== rootDigest ||
      comparison.scope !== (action === "unstage" ? "staged" : "unstaged") ||
      command.selected.some((id) => !comparison.hunks.some((hunk) => hunk.id === id))
    ) {
      return this.#failed(
        command.operationId,
        "invalid",
        "Select hunks from a current comparison in this thread and checkout.",
      );
    }
    const applyHunks = git?.applyHunks?.bind(git);
    if (applyHunks === undefined)
      return this.#failed(
        command.operationId,
        "unavailable",
        "Selected Git hunks are unavailable.",
      );
    const writerCurrent = () =>
      current() &&
      (action !== "reverse" ||
        (!this.#turnInThread(thread.id) &&
          this.#threadsWritingIn(root.checkoutRoot, thread.id).length === 0));
    if (!writerCurrent())
      return this.#failed(
        command.operationId,
        "conflict",
        "A turn is writing to this checkout. Wait or stop it before reversing hunks.",
      );
    if (action === "reverse") {
      const refusal = this.#checkoutOverwriteRefusal(thread, root.checkoutRoot, "discard");
      if (refusal !== undefined) return this.#failed(command.operationId, ...refusal);
    }
    const applying = (async () => {
      try {
        return await applyHunks({
          checkoutId: checkout.id,
          checkoutRoot: root.checkoutRoot,
          scope: comparison.scope,
          action,
          selected: command.selected,
          expectedStateToken: comparison.stateToken,
          expectedDigest: comparison.digest,
          executionPolicy: thread.executionPolicy,
          current: writerCurrent,
        });
      } catch {
        return { status: "failed" as const };
      }
    })();
    const result =
      action === "reverse"
        ? await this.#overwriteCheckout(root.checkoutRoot, applying)
        : await applying;
    return this.#gitMutation(
      command.operationId,
      command.gitOperationId,
      action === "stage" ? "stage-hunks" : action === "unstage" ? "unstage-hunks" : "reverse-hunks",
      result,
    );
  }

  #gitMutation(
    operationId: CodeOperationCommand["operationId"],
    gitOperationId: string,
    mutation:
      | "stage-hunks"
      | "unstage-hunks"
      | "reverse-hunks"
      | "stage"
      | "unstage"
      | "discard"
      | "commit"
      | "switch-branch"
      | "create-branch"
      | "pull"
      | "push"
      | "restore-checkpoint"
      | "merge-run",
    result: GitMutationOutcome & { readonly undo?: CodeCheckpoint },
    /** The checkout a restore ran on, which is where its way back belongs. */
    ranOn?: CodeCheckoutIdentity["id"],
  ): CodeOperationResult {
    if (result.status === "unavailable")
      return this.#failed(operationId, "unavailable", "Git mutation is unavailable.");
    return decodeCodeOperationResult({
      kind: "git-mutation-state",
      operationId,
      gitOperationId,
      mutation,
      state:
        result.status === "applied"
          ? "completed"
          : result.status === "rejected"
            ? "rejected"
            : "failed",
      // Git's own words for why it stopped, when it gave any. This is what
      // turns a missing identity from "refresh and retry" into the sentence
      // the person can actually act on.
      ...(result.status === "failed" && result.detail !== undefined
        ? { detail: result.detail }
        : {}),
      ...(result.status === "failed" && result.unconfirmed === true ? { unconfirmed: true } : {}),
      ...(result.status === "rejected" && result.reason !== undefined
        ? { reason: result.reason }
        : {}),
      ...(result.status === "applied" && result.oid !== undefined ? { headOid: result.oid } : {}),
      // The branch the checkout actually holds after a switch, read back by
      // the port rather than echoed from the request.
      ...(result.status === "applied" && result.branch !== undefined
        ? { headBranch: result.branch }
        : {}),
      // A failed restore may have moved files before it stopped, so its undo
      // point travels with it too; only a rejection is certainly untouched.
      ...(result.status !== "rejected" && result.undo !== undefined ? { undo: result.undo } : {}),
      ...(ranOn === undefined ? {} : { checkoutId: ranOn }),
    });
  }

  async #gitDraft(
    command: Extract<CodeOperationCommand, { readonly kind: "draft-git-text" }>,
    thread: ThreadWithCheckout,
    checkoutRoot: string,
    git: CodeOperationGitPort,
  ): Promise<CodeOperationResult> {
    const draft = git.draft;
    const result =
      draft === undefined
        ? ({ status: "unavailable" } as const)
        : await draft({
            thread,
            checkoutRoot,
            purpose: command.purpose,
            ...(command.reviewedPullRequest === undefined
              ? {}
              : { reviewedPullRequest: command.reviewedPullRequest }),
          });
    return decodeCodeOperationResult({
      kind: "git-draft-state",
      operationId: command.operationId,
      purpose: command.purpose,
      state: result.status === "drafted" ? "completed" : result.status,
      ...(result.status === "drafted"
        ? { title: result.title, ...(result.body === undefined ? {} : { body: result.body }) }
        : {}),
    });
  }

  /**
   * The other threads whose turn would race an in-place restore of this
   * checkout root: those the runtime reports live, and those still starting.
   * A starting turn's thread carries its clamped posture, so a Plan turn
   * holds nothing back.
   */
  #threadsWritingIn(
    checkoutRoot: string,
    exceptThreadId: ThreadId,
  ): ReadonlyArray<ThreadWithCheckout> {
    const starting = checkoutWriters(this.#startingTurns, checkoutRoot, exceptThreadId);
    return [
      ...(this.#options.turns.threadsWritingIn?.(checkoutRoot, exceptThreadId) ?? []),
      ...starting,
    ];
  }

  /**
   * Why an overwrite of this checkout root cannot start now, or
   * undefined when it may. Checked in the same step that registers the
   * overwrite, with nothing awaited between them, so a turn either was refused
   * here or waits for the overwrite.
   */
  #checkoutOverwriteRefusal(
    thread: ThreadWithCheckout,
    checkoutRoot: string,
    action: "restore" | "discard" | "switch" = "restore",
  ): readonly ["unavailable" | "conflict", string] | undefined {
    if (action === "restore" && this.#options.git.restoreCheckpoint === undefined)
      return ["unavailable", "Restoring a checkpoint is unavailable."];
    const writer = this.#threadsWritingIn(checkoutRoot, thread.id)[0];
    if (writer !== undefined) {
      return [
        "conflict",
        inPlaceRestoreRefusalText(
          String(writer.projectId) === String(thread.projectId) ? writer.title : undefined,
          action,
        ),
      ];
    }
    // Hold overlapping folders against non-Git writers and reject a
    // second overwrite before it can queue behind the first.
    if (this.#overwriteInFlight(checkoutRoot) !== undefined) {
      return [
        "conflict",
        `Another operation is overwriting this checkout. Wait for it to finish, then ${action}.`,
      ];
    }
    return undefined;
  }

  /** Overwrite the checkout with a checkpoint; callers check `#checkoutOverwriteRefusal` first. */
  async #restoreInPlace(
    thread: ThreadWithCheckout,
    checkout: CodeCheckoutIdentity,
    checkoutRoot: string,
    checkpoint: CodeCheckpoint,
    current: () => boolean,
    rewind?: GitRewindCheck,
  ): Promise<GitMutationOutcome & { readonly undo?: CodeCheckpoint }> {
    const restore = this.#options.git.restoreCheckpoint;
    if (restore === undefined) return { status: "unavailable" };
    return this.#overwriteCheckout(
      checkoutRoot,
      restore({
        checkoutId: checkout.id,
        checkoutRoot,
        snapshot: checkpoint,
        ...(rewind === undefined ? {} : { rewind }),
        current,
        executionPolicy: thread.executionPolicy,
      }),
    );
  }

  /** Register without yielding after the conflict check, so new turns wait before capture. */
  async #overwriteCheckout<T>(checkoutRoot: string, overwriting: Promise<T>): Promise<T> {
    const inFlight = { checkoutRoot, settled: overwriting };
    this.#overwritesInFlight.add(inFlight);
    try {
      return await overwriting;
    } finally {
      this.#overwritesInFlight.delete(inFlight);
    }
  }

  /**
   * The turns a rewind from `fromOperationId` acts on: every turn in the order
   * they ran (rewound ones included, which place files) and the ones the
   * thread still shows, with the named turn's place among them. A rewind
   * acts on a shown turn only, and never while a turn of this thread runs.
   */
  #rewindTurns(
    operationId: CodeOperationId,
    thread: ThreadWithCheckout,
    fromOperationId: CodeOperationId,
  ):
    | {
        readonly status: "ok";
        readonly all: ReadonlyArray<CheckoutConversationTurn>;
        readonly removed: ReadonlyArray<CheckoutConversationTurn>;
        readonly kept: ReadonlyArray<CheckoutConversationTurn>;
      }
    | { readonly status: "refused"; readonly result: CodeOperationResult } {
    const refused = (category: "unavailable" | "conflict" | "invalid", message: string) =>
      ({ status: "refused", result: this.#failed(operationId, category, message) }) as const;
    const read = this.#options.conversationTurns;
    if (read === undefined) return refused("unavailable", "Rewinding this thread is unavailable.");
    if (this.#turnInThread(thread.id)) return refused("conflict", REWIND_WHILE_TURN_RUNS);
    const all = read(thread.id, { includeRewound: true });
    const shown = read(thread.id);
    if (all === undefined || shown === undefined)
      return refused("unavailable", "This thread's conversation could not be read. Try again.");
    const from = shown.findIndex((turn) => String(turn.operationId) === String(fromOperationId));
    if (from === -1)
      return refused("invalid", "That message is no longer part of this thread's conversation.");
    if (shown.slice(from).some((turn) => turn.status === "waiting"))
      return refused("conflict", REWIND_WHILE_TURN_RUNS);
    return { status: "ok", all, removed: shown.slice(from), kept: shown.slice(0, from) };
  }

  /**
   * Which checkpoint a rewind's files come back from, or why they cannot.
   * A thread on a registered server takes no checkpoints, and Plan writes
   * nothing, not even the capture a restore takes first.
   */
  #rewindFilePoint(
    thread: ThreadWithCheckout,
    checkout: CodeCheckoutIdentity,
    all: ReadonlyArray<CheckoutConversationTurn>,
    fromOperationId: CodeOperationId,
  ):
    | { readonly kind: "checkpoint"; readonly checkpoint: CodeCheckpoint }
    | { readonly kind: "unchanged" }
    | {
        readonly kind: "unavailable";
        readonly reason: CodeRewindFilesUnavailableReason;
        readonly detail?: CodeRewindFilesUnavailableDetail;
      } {
    if (checkout.kind === "remote-root") return { kind: "unavailable", reason: "server-project" };
    if (
      checkout.kind === "managed-worktree" &&
      thread.linkedCheckouts !== undefined &&
      thread.linkedCheckouts.length > 0
    ) {
      return { kind: "unavailable", reason: "unreadable", detail: "worktree-set" };
    }
    if (thread.executionPolicy === "plan") return { kind: "unavailable", reason: "plan" };
    const point = chooseCodeRewindFilePoint(all, String(fromOperationId));
    if (point.kind === "refused") return { kind: "unavailable", reason: "unrecorded" };
    if (point.kind !== "checkpoint") return point;
    // The files part is an in-place restore, so it writes back only a point
    // recorded on this checkout, by the same rule as Restore files.
    const recorded =
      this.#options.restorePointRecorded?.({
        threadId: thread.id,
        checkoutId: checkout.id,
        checkpoint: point.checkpoint,
      }) ?? "unreadable";
    if (recorded === "unrecorded")
      return { kind: "unavailable", reason: "unreadable", detail: "other-checkout" };
    if (recorded === "unreadable") return { kind: "unavailable", reason: "unreadable" };
    return point;
  }

  async #previewRewind(
    command: Extract<CodeOperationCommand, { kind: "preview-code-rewind" }>,
    thread: ThreadWithCheckout,
    checkout: CodeCheckoutIdentity,
    checkoutRoot: string,
    providerRoot?: string,
  ): Promise<CodeOperationResult> {
    const turns = this.#rewindTurns(command.operationId, thread, command.fromOperationId);
    if (turns.status === "refused") return turns.result;
    // A server thread's session is never copied on this host.
    const native =
      checkout.kind !== "remote-root" &&
      (await Promise.resolve(
        this.#options.supportsSessionRollback?.(
          thread,
          turns.kept.at(-1)?.operationId,
          providerRoot ?? checkoutRoot,
        ),
      ).catch(() => false)) === true;
    const point = this.#rewindFilePoint(thread, checkout, turns.all, command.fromOperationId);
    let files: Extract<CodeOperationResult, { kind: "rewind-preview" }>["files"];
    if (point.kind !== "checkpoint") files = point;
    else {
      const read = this.#options.git.changesSince;
      const changes = await read?.({
        checkoutId: checkout.id,
        checkoutRoot,
        from: point.checkpoint.worktree,
        includeSnapshot: true,
        rewindPreview: true,
        executionPolicy: thread.executionPolicy,
      }).catch(() => undefined);
      const compare = this.#options.git.readTreeChanges;
      const unavailable = { kind: "unavailable", reason: "unreadable" } as const;
      files =
        changes && compare
          ? await previewRewindFiles({
              checkoutRoot,
              checkoutId: checkout.id,
              checkpoint: point.checkpoint,
              removed: turns.removed,
              current: changes,
              compare,
            }).catch(() => unavailable)
          : unavailable;
    }
    return decodeCodeOperationResult({
      kind: "rewind-preview",
      operationId: command.operationId,
      fromOperationId: command.fromOperationId,
      removedTurns: turns.removed.length,
      files,
      rollback: native ? "native" : "handoff",
    });
  }

  /**
   * Rewind the thread in place. The files go first, because they are the
   * part that can fail: a restore that does not complete leaves the
   * conversation as it was, and its own journaled result offers the way back.
   * The conversation part is this operation's result, which the conversation
   * reads as the record that removed the turns.
   */
  async #rewind(
    command: Extract<CodeOperationCommand, { kind: typeof THREAD_COMMAND.checkout.rewind }>,
    thread: ThreadWithCheckout,
    checkout: CodeCheckoutIdentity,
    checkoutRoot: string,
    checkoutCurrent: () => boolean,
  ): Promise<CodeOperationResult> {
    const turns = this.#rewindTurns(command.operationId, thread, command.fromOperationId);
    if (turns.status === "refused") return turns.result;
    const first = turns.removed[0];
    let files: "restored" | "unchanged" | "not-requested" = "not-requested";
    let undo: CodeCheckpoint | undefined;
    if (command.scope !== "conversation") {
      const point = this.#rewindFilePoint(thread, checkout, turns.all, command.fromOperationId);
      if (point.kind === "unavailable")
        return this.#failed(
          command.operationId,
          "unavailable",
          point.detail === "other-checkout"
            ? REWIND_FILES_FROM_OTHER_CHECKOUT
            : point.detail === "worktree-set"
              ? REWIND_FILES_WORKTREE_SET
              : REWIND_FILES_UNAVAILABLE[point.reason],
        );
      if (point.kind === "unchanged") files = "unchanged";
      else {
        const preview =
          command.previewOperationId === undefined
            ? undefined
            : this.#replay(thread.id, command.previewOperationId, 0, 16)
                .frames.map((frame) =>
                  frame.event.kind === "operation-result" ? frame.event.result : undefined,
                )
                .find((result) => result?.kind === "rewind-preview");
        const selection = preview?.files.kind === "changes" ? preview.files.selection : undefined;
        if (
          preview?.fromOperationId !== command.fromOperationId ||
          !selection ||
          (command.fileScope !== "folder" && selection.threadPaths.length === 0)
        )
          return this.#failed(
            command.operationId,
            "conflict",
            "No files were selected from a current preview. Open Rewind again to review the files.",
          );
        const rewind = createHash("sha256")
          .update(
            JSON.stringify([
              command.operationId,
              command.gitOperationId,
              checkout.id,
              turns.removed.map((turn) => turn.operationId),
              command.previewOperationId,
              command.scope,
              command.fileScope ?? "thread",
              selection.stateToken,
            ]),
          )
          .digest("hex");
        // A retry after the files were put back but before this result was
        // journaled reads that restore's result rather than overwriting again.
        const filesReplay = this.#replay(thread.id, command.filesOperationId, 0, 16);
        const journaled = filesReplay.frames.find(
          (frame) => frame.event.kind === "operation-result",
        )?.event;
        let restored: CodeOperationResult;
        if (
          command.filesOperationId === command.operationId ||
          (filesReplay.frames.length > 0 && !journaled)
        )
          return this.#failed(
            command.operationId,
            "conflict",
            "The restore needs its own operation.",
          );
        if (journaled?.kind === "operation-result") {
          if (journaled.result.kind !== "git-mutation-state" || journaled.result.rewind !== rewind)
            return this.#failed(
              command.operationId,
              "conflict",
              "This restore belongs to a different operation.",
            );
          restored = journaled.result;
        } else {
          const refusal = this.#checkoutOverwriteRefusal(thread, checkoutRoot);
          if (refusal !== undefined) return this.#failed(command.operationId, ...refusal);
          // The checkout can sit in Git's queue after approval. Rebuild
          // the range and point from the live journal under that queue.
          const current = () => {
            if (!checkoutCurrent()) return false;
            const live = this.#rewindTurns(command.operationId, thread, command.fromOperationId);
            if (
              live.status !== "ok" ||
              live.removed.length !== turns.removed.length ||
              live.removed.some((turn, i) => turn.operationId !== turns.removed[i]?.operationId) ||
              live.kept.length !== turns.kept.length ||
              live.kept.some((turn, i) => turn.operationId !== turns.kept[i]?.operationId)
            )
              return false;
            const target = this.#rewindFilePoint(
              thread,
              checkout,
              live.all,
              command.fromOperationId,
            );
            return (
              target.kind === "checkpoint" &&
              sameCheckpoint(point.checkpoint, target.checkpoint) &&
              checkoutCurrent()
            );
          };
          restored = this.#gitMutation(
            command.filesOperationId,
            command.gitOperationId,
            "restore-checkpoint",
            await this.#restoreInPlace(thread, checkout, checkoutRoot, point.checkpoint, current, {
              paths: command.fileScope === "folder" ? "folder" : selection.threadPaths,
              current: (now) =>
                rewindStateToken(checkout.id, point.checkpoint, turns.removed, now) ===
                selection.stateToken,
            }),
            checkout.id,
          );
          if (restored.kind === "git-mutation-state") restored = { ...restored, rewind };
          // Journaled as a restore of its own, so Undo restore offers the way
          // back from it exactly as it does after Restore files to this point.
          this.#options.events.append({
            threadId: thread.id,
            operationId: command.filesOperationId,
            expectedCursor: filesReplay.nextCursor,
            event: { kind: "operation-result", result: restored },
          });
        }
        if (restored.kind !== "git-mutation-state" || restored.state !== "completed")
          return this.#failed(
            command.operationId,
            restored.kind === "git-mutation-state" && restored.state === "rejected"
              ? "conflict"
              : "failed",
            restored.kind === "git-mutation-state" && restored.undo !== undefined
              ? "The files could not all be put back, and some may already have changed. The conversation was not rewound. Undo restore puts back what was there."
              : restored.kind === "git-mutation-state" && restored.reason === "stale-state"
                ? "The checkout changed. Open Rewind again to review the files. Nothing was rewound."
                : "The files could not be put back. Nothing changed.",
          );
        files = "restored";
        undo = restored.undo;
      }
    }
    return decodeCodeOperationResult({
      kind: "thread-rewound",
      operationId: command.operationId,
      fromOperationId: command.fromOperationId,
      scope: command.scope,
      removedTurns: command.scope === "files" ? 0 : turns.removed.length,
      files,
      ...(undo === undefined ? {} : { undo }),
      ...(command.scope === "files" || first === undefined ? {} : { prompt: first.prompt }),
    });
  }

  /** Settles once every overwrite of this checkout root has; none, nothing to wait on. */
  #overwriteInFlight(
    checkoutRoot: string,
    roots: ReadonlyArray<string> = [checkoutRoot],
  ): Promise<unknown> | undefined {
    const restoring = [...this.#overwritesInFlight]
      .filter((restore) => roots.some((root) => rootsOverlap(root, restore.checkoutRoot)))
      .map((restore) => restore.settled);
    return restoring.length === 0 ? undefined : Promise.allSettled(restoring);
  }

  /**
   * Record the checkout just before a turn runs, so the user can put the files
   * back at this message. Best effort by design: a checkout that cannot be
   * read costs the turn its restore point, never the turn itself.
   *
   * A Plan turn gets none. Capturing one stages the tree into a scratch index
   * and writes the resulting trees into the object database, which is a write
   * to the repository however little it disturbs the working tree — and a Plan
   * turn changes no file, so the restore point it would buy restores nothing.
   */
  async #checkpoint(
    thread: ThreadWithCheckout,
    checkoutId: string,
    checkoutRoot: string,
  ): Promise<CodeCheckpoint | undefined> {
    const capture = this.#options.git.checkpoint;
    if (capture === undefined || !mayWriteToRepository(thread.executionPolicy)) return undefined;
    try {
      const result = await capture({
        checkoutId,
        checkoutRoot,
        executionPolicy: thread.executionPolicy,
      });
      return result.status === "captured" ? result.snapshot : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * A push of another local branch than the thread's own: allowed only for a
   * branch that is checked out in a worktree of this repository and is not
   * the base, pushed to the same name and never forced. Anything else is left
   * to `decidePushBranch`, which refuses it.
   */
  async #namedHead(
    git: CodeOperationGitPort,
    checkoutRoot: string,
    thread: ThreadWithCheckout,
    command: Extract<CodeOperationCommand, { readonly kind: "push-git" }>,
  ): Promise<
    | {
        readonly branch: string;
        readonly worktreeRoot: string;
        readonly defaultBranch: boolean;
      }
    | undefined
  > {
    const branch = command.remoteRef.replace(/^refs\/heads\//, "");
    if (
      command.force !== undefined ||
      command.localRef !== command.remoteRef ||
      !command.remoteRef.startsWith("refs/heads/") ||
      branch === thread.deliveryTarget.branchIntent ||
      branch === thread.deliveryTarget.proposedBaseBranch
    )
      return undefined;
    const held = await this.readNamedHead(thread, checkoutRoot, branch, git);
    return held.status === "checked-out"
      ? { branch, worktreeRoot: held.worktreeRoot, defaultBranch: held.defaultBranch }
      : undefined;
  }

  /**
   * Where a named head is checked out, and whether it is the repository's
   * default branch. The push remote's `HEAD` naming it settles yes; anything
   * else asks the forge, since that `HEAD` is only what the remote said at
   * clone time and stays behind a rename. When the forge cannot tell, it
   * counts as the default branch, so its push asks as one to the default
   * branch does.
   */
  async readNamedHead(
    thread: ThreadWithCheckout,
    checkoutRoot: string,
    branch: string,
    git: CodeOperationGitPort | undefined = this.#options.git,
    signal: AbortSignal = new AbortController().signal,
  ): Promise<
    | {
        readonly status: "checked-out";
        readonly oid: string;
        readonly worktreeRoot: string;
        readonly defaultBranch: boolean;
        /** Neither Git nor the forge could tell, so it counts as the default branch. */
        readonly defaultBranchUnknown?: true;
      }
    | { readonly status: "absent" | "not-checked-out" | "unavailable" }
  > {
    const held = await git?.branchWorktree?.({
      checkoutRoot,
      branch,
      remote: thread.deliveryTarget.remoteName,
    });
    if (held === undefined) return { status: "unavailable" };
    if (held.status !== "checked-out") return held;
    const named =
      held.defaultBranch === "yes"
        ? branch
        : await this.#options.pullRequests.actions
            ?.defaultBranch?.({ threadId: thread.id }, signal)
            .catch(() => undefined);
    return {
      status: "checked-out",
      oid: held.oid,
      worktreeRoot: held.worktreeRoot,
      defaultBranch: named === undefined || named === branch,
      ...(named === undefined ? { defaultBranchUnknown: true as const } : {}),
    };
  }

  async #pullRequest(
    command: Extract<CodeOperationCommand, { readonly kind: "create-pull-request" }>,
    thread: ThreadWithCheckout,
    checkoutRoot: string,
    git: CodeOperationGitPort | undefined,
    initiator: CodeOperationInitiator,
    caller: GitlabPullRequestCaller,
  ): Promise<CodeOperationResult> {
    const head = command.headBranch;
    if (head !== undefined && head !== thread.deliveryTarget.branchIntent) {
      // A named head opens only from a branch this repository has checked
      // out in one of its worktrees, and never from the base.
      if (head === thread.deliveryTarget.proposedBaseBranch || head === command.baseBranch)
        return this.#failed(
          command.operationId,
          "unauthorized",
          `${head} is the base branch, and a pull request cannot be opened from it.`,
        );
      const held = await git?.branchWorktree?.({ checkoutRoot, branch: head });
      if (held?.status !== "checked-out")
        return this.#failed(
          command.operationId,
          "unauthorized",
          held?.status === "absent"
            ? `This repository has no local branch ${head}.`
            : held?.status === "not-checked-out"
              ? `${head} is not checked out in a worktree of this repository, so a pull request is not opened from it.`
              : `Where ${head} is checked out could not be read, so no pull request was opened.`,
        );
    }
    const onGitlab = await this.#gitlabPullRequest(command, thread, caller);
    if (onGitlab !== undefined) return onGitlab;
    if ((await this.#hasGitHubRemote(checkoutRoot, git)) === false)
      return decodeCodeOperationResult({
        kind: "pull-request-state",
        operationId: command.operationId,
        state: "unavailable",
        failureCode: "no-remote",
      });
    const result = await this.#options.pullRequests.ensure(
      {
        threadId: command.threadId,
        ...(String(command.checkoutId) === String(thread.checkoutId)
          ? {}
          : { checkoutId: command.checkoutId }),
        title: command.title,
        body: command.body,
        ...(command.draft === undefined ? {} : { draft: command.draft }),
        ...(command.baseBranch === undefined ? {} : { baseBranch: command.baseBranch }),
        ...(head === undefined || head === thread.deliveryTarget.branchIntent
          ? {}
          : { headBranch: head }),
      },
      new AbortController().signal,
    );
    if (result.status === "unavailable")
      return decodeCodeOperationResult({
        kind: "pull-request-state",
        operationId: command.operationId,
        state: "unavailable",
        ...(result.code === "invalid-base" ? { failureCode: "invalid-base" } : {}),
      });
    const primary = String(command.checkoutId) === String(thread.checkoutId);
    if (primary) {
      const observed = await this.#recordPullRequestLink(thread, result.pullRequest);
      if (
        result.status === "created" &&
        caller.checkout.kind !== "remote-root" &&
        observed !== undefined &&
        observed.status !== "ignored"
      ) {
        this.#options.onPullRequestOpened?.({ thread, link: observed.link });
      }
    }
    // A creation in an attached checkout cannot offer a draft from the primary one.
    return pullRequestState(
      command.operationId,
      result.status,
      result.pullRequest,
      result.draft,
      primary && result.status === "created" ? initiator : undefined,
    );
  }

  async #updatePullRequest(
    command: Extract<CodeOperationCommand, { readonly kind: "update-pull-request" }>,
    thread: ThreadWithCheckout,
    checkoutRoot: string,
    git: CodeOperationGitPort | undefined,
    caller: GitlabPullRequestCaller,
  ): Promise<CodeOperationResult> {
    const pullRequests = this.#options.pullRequests;
    const changesText =
      command.title !== undefined || command.body !== undefined || command.draft !== undefined;
    const changesLabels =
      (command.addLabels?.length ?? 0) > 0 || (command.removeLabels?.length ?? 0) > 0;
    const unavailable = (failureCode?: string) =>
      decodeCodeOperationResult({
        kind: "pull-request-state",
        operationId: command.operationId,
        state: "unavailable",
        ...(failureCode === undefined ? {} : { failureCode }),
      });
    const onGitlab = await this.#gitlabPullRequest(command, thread, caller);
    if (onGitlab !== undefined) return onGitlab;
    if ((await this.#hasGitHubRemote(checkoutRoot, git)) === false) return unavailable("no-remote");
    const linkedCheckoutId =
      String(command.checkoutId) === String(thread.checkoutId) ? undefined : command.checkoutId;
    if (command.state !== undefined) {
      // Closing finds the open pull request, reopening finds the closed one;
      // either way it is the thread's own, found by its head.
      const located = await this.#locatePullRequest(
        command.threadId,
        command.state === "closed" ? "open" : "closed",
        linkedCheckoutId,
      );
      if (located.status !== "found") return located.result(command.operationId);
      if (linkedCheckoutId === undefined) {
        await this.#recordPullRequestLink(thread, located.pullRequest);
      }
      const done = await pullRequests.actions?.setState(
        { ...located.target, state: command.state },
        new AbortController().signal,
      );
      if (done === undefined) return unavailable();
      return this.#actionResult(command.operationId, done, located.pullRequest, undefined);
    }
    let draft: boolean | undefined;
    let identity: CodeOperationPullRequestIdentity | undefined;
    if (changesText) {
      // Call it on the port: a class-backed port reads private state through `this`.
      if (pullRequests.update === undefined) return unavailable("no-remote");
      const result = await pullRequests.update(
        {
          threadId: command.threadId,
          ...(linkedCheckoutId === undefined ? {} : { checkoutId: linkedCheckoutId }),
          ...(command.title === undefined ? {} : { title: command.title }),
          ...(command.body === undefined ? {} : { body: command.body }),
          ...(command.draft === undefined ? {} : { draft: command.draft }),
        },
        new AbortController().signal,
      );
      if (result.status === "none") return unavailable("not-found");
      if (result.status !== "updated")
        // Any other code is from before the first edit was sent.
        return result.code === undefined || result.code === "pr-update-unavailable"
          ? unavailable()
          : this.#failed(command.operationId, "failed", PULL_REQUEST_UNREAD);
      draft = result.draft;
      identity = result.pullRequest;
      if (linkedCheckoutId === undefined) {
        await this.#recordPullRequestLink(thread, identity);
      }
    }
    if (changesLabels) {
      // The text is on GitHub by now, so a label step that stops says so.
      const afterText = (result: CodeOperationResult): CodeOperationResult => {
        if (identity === undefined) return result;
        if (result.kind === "pull-request-state" && result.state !== "unavailable") return result;
        const lost = result.kind === "pull-request-state" && result.failureCode === undefined;
        return this.#failed(command.operationId, lost ? "unavailable" : "failed", LABELS_NOT_SEEN);
      };
      const located = await this.#locatePullRequest(command.threadId, "open", linkedCheckoutId);
      if (located.status !== "found") return afterText(located.result(command.operationId));
      if (linkedCheckoutId === undefined) {
        await this.#recordPullRequestLink(thread, located.pullRequest);
      }
      const done = await pullRequests.actions?.editLabels(
        {
          ...located.target,
          add: command.addLabels ?? [],
          remove: command.removeLabels ?? [],
        },
        new AbortController().signal,
      );
      if (done === undefined) return afterText(unavailable());
      return afterText(
        this.#actionResult(command.operationId, done, identity ?? located.pullRequest, draft),
      );
    }
    // An edited pull request is still the existing one; the journaled state
    // says what GitHub holds, not which change made it so.
    return identity === undefined
      ? unavailable("not-found")
      : pullRequestState(command.operationId, "existing", identity, draft);
  }

  async #commentPullRequest(
    command: Extract<CodeOperationCommand, { readonly kind: "comment-pull-request" }>,
    thread: ThreadWithCheckout,
    checkoutRoot: string,
    git: CodeOperationGitPort | undefined,
    caller: GitlabPullRequestCaller,
  ): Promise<CodeOperationResult> {
    // A comment posts under the person's name. It reaches GitHub on an
    // approval for this act, at Full access, or below Full access on the
    // Project's stored choice while the thread has read no outside content,
    // both of which the host reads here and not from the command.
    // `#authorize` has already held a `full-access` claim to a
    // thread that is at Full access; this states the rule where the post is
    // made, so no other caller of the gate can widen it.
    const decision = this.#pullRequestCommentDecision(thread);
    const allowed =
      command.authorization.kind === "approved" ||
      (command.authorization.kind === "full-access" && decision === "post") ||
      (command.authorization.kind === "standing" && decision !== "ask");
    if (!allowed) {
      return this.#failed(
        command.operationId,
        "unauthorized",
        command.authorization.kind === "standing"
          ? "This Project's choice does not cover this comment (it is off, or the thread has read outside content), so the comment needs the person's approval for this act."
          : "A comment posts under the person's name and needs their approval for this act.",
      );
    }
    const onGitlab = await this.#gitlabPullRequest(command, thread, caller);
    if (onGitlab !== undefined) return onGitlab;
    if ((await this.#hasGitHubRemote(checkoutRoot, git)) === false)
      return this.#pullRequestUnavailable(command.operationId, "no-remote");
    const linkedCheckoutId =
      String(command.checkoutId) === String(thread.checkoutId) ? undefined : command.checkoutId;
    const located = await this.#locatePullRequest(command.threadId, "open", linkedCheckoutId);
    if (located.status !== "found") return located.result(command.operationId);
    if (linkedCheckoutId === undefined) {
      await this.#recordPullRequestLink(thread, located.pullRequest);
    }
    const already = await this.#settleEarlierComment(command, thread, located.target);
    if (already.status === "posted")
      return pullRequestState(command.operationId, "existing", located.pullRequest, undefined);
    if (already.status === "unknown")
      return this.#failed(
        command.operationId,
        "failed",
        "An earlier attempt at this comment may already be on GitHub, and Octant could not check. It was not posted again. Try again when GitHub can be reached.",
      );
    // Durable before the post: a crash while posting leaves a record that
    // names the pull request and the count to compare against.
    this.#options.unconfirmedSteps?.describe(
      command.threadId,
      { id: command.operationId, kind: "delivery" },
      {
        kind: "pull-request",
        action: "comment",
        commentDigest: pullRequestCommentDigest(command.body),
        ...(command.reviewThreadId === undefined ? {} : { reviewThreadId: command.reviewThreadId }),
        pullRequest: {
          owner: located.target.owner,
          name: located.target.name,
          number: located.target.number,
        },
        ...(already.priorMatches === undefined ? {} : { priorMatches: already.priorMatches }),
      },
    );
    const signal = new AbortController().signal;
    const done =
      command.reviewThreadId === undefined
        ? await this.#options.pullRequests.actions?.comment(
            { ...located.target, body: command.body },
            signal,
          )
        : await this.#options.pullRequests.actions?.replyToReviewThread(
            { ...located.target, threadNodeId: command.reviewThreadId, body: command.body },
            signal,
          );
    if (done === undefined) return this.#pullRequestUnavailable(command.operationId);
    return this.#commentResult(
      this.#actionResult(command.operationId, done, located.pullRequest, undefined),
      COMMENT_NOT_CONFIRMED_ON_GITHUB,
    );
  }

  /** A comment the forge never confirmed may be there, and whoever sent it is told so. */
  #commentResult(result: CodeOperationResult, notConfirmed: string): CodeOperationResult {
    return result.kind === "pull-request-state" &&
      result.state === "unavailable" &&
      result.failureCode === undefined
      ? this.#failed(result.operationId, "unavailable", notConfirmed)
      : result;
  }

  /**
   * An earlier attempt at the same comment on the same pull request whose
   * outcome the host never learned may already be on GitHub, so it is looked
   * for before posting again: posting blind would leave the person's comment
   * there twice. It counts as posted only when more of the person's comments
   * carry the text now than did before it was sent. `priorMatches` is that
   * count for this attempt, taken now, before it posts.
   *
   * An earlier attempt recorded without its pull request or its prior count
   * cannot be judged; it does not hold this one back.
   */
  async #settleEarlierComment(
    command: Extract<CodeOperationCommand, { readonly kind: "comment-pull-request" }>,
    thread: ThreadWithCheckout,
    target: ForgePullRequestIdentityRequest,
  ): Promise<
    | { readonly status: "posted" }
    | { readonly status: "unknown" }
    | { readonly status: "not-posted"; readonly priorMatches: number | undefined }
  > {
    const steps = this.#options.unconfirmedSteps;
    const digest = pullRequestCommentDigest(command.body);
    const earlier = (steps?.list(command.threadId) ?? []).flatMap((work) => {
      const step = work.remoteStep;
      return work.state === "ambiguous" &&
        String(work.id) !== String(command.operationId) &&
        step?.kind === "pull-request" &&
        step.action === "comment" &&
        step.commentDigest === digest &&
        step.reviewThreadId === command.reviewThreadId &&
        step.pullRequest !== undefined &&
        this.#samePullRequest(
          thread.projectId,
          {
            ...step.pullRequest,
            ...(target.projectId && { projectId: target.projectId }),
            host: target.host,
          },
          target,
        ) &&
        step.priorMatches !== undefined
        ? [{ work, priorMatches: step.priorMatches }]
        : [];
    });
    const matches = await this.#ownMatchingComments(target, digest, command.reviewThreadId);
    if (matches === undefined)
      return earlier.length === 0
        ? { status: "not-posted", priorMatches: undefined }
        : { status: "unknown" };
    const landed = earlier.some((attempt) => matches > attempt.priorMatches);
    for (const attempt of earlier)
      steps?.settle(attempt.work, matches > attempt.priorMatches ? "completed" : "failed");
    return landed ? { status: "posted" } : { status: "not-posted", priorMatches: matches };
  }

  async #mergePullRequest(
    command: Extract<CodeOperationCommand, { readonly kind: "merge-pull-request" }>,
    thread: ThreadWithCheckout,
    checkoutRoot: string,
    git: CodeOperationGitPort | undefined,
    checkout: CodeCheckoutIdentity,
  ): Promise<CodeOperationResult> {
    // A merge cannot be taken back. It happens on the person's say: an approval
    // for this act, which names the head they saw and the method, or a stored
    // choice the host checks again here.
    const standing = command.authorization.kind === "standing";
    if (command.authorization.kind !== "approved" && !standing) {
      return this.#failed(
        command.operationId,
        "unauthorized",
        "Merging needs the person's approval for this act, or a stored choice that allows it.",
      );
    }
    if (command.authorization.kind === "standing") {
      const current = this.#options.authority.readThread(command.threadId);
      if (
        current === undefined ||
        !this.#standingMergeBacked(command.authorization.allowedBy, current)
      ) {
        return this.#failed(
          command.operationId,
          "unauthorized",
          "No stored choice allows this merge any longer.",
        );
      }
    }
    // A GitLab merge goes through the tool's own GitLab path, which asks and
    // journals it there; this result cannot name a merged GitLab merge request.
    if (
      checkout.kind !== "remote-root" &&
      (await this.#options.projectForge?.(thread.projectId).catch(() => undefined)) === "gitlab"
    )
      return this.#failed(command.operationId, "unsupported", GITLAB_MERGE_THROUGH_TOOL);
    if ((await this.#hasGitHubRemote(checkoutRoot, git)) === false)
      return this.#pullRequestUnavailable(command.operationId, "no-remote");
    const actions = this.#options.pullRequests.actions;
    const located = await this.#locatePullRequest(
      command.threadId,
      "open",
      String(command.checkoutId) === String(thread.checkoutId) ? undefined : command.checkoutId,
    );
    if (located.status !== "found") return located.result(command.operationId);
    const knownLink = this.#options.pullRequestLinks?.resolveLink?.({
      projectId: thread.projectId,
      host: located.target.host,
      repositoryOwner: located.target.owner,
      repositoryName: located.target.name,
      number: located.target.number,
    });
    if (
      knownLink?.pullRequestNodeId !== undefined &&
      located.pullRequest.pullRequestNodeId !== undefined &&
      knownLink.pullRequestNodeId !== located.pullRequest.pullRequestNodeId
    ) {
      return this.#pullRequestUnavailable(command.operationId, "sha-mismatch");
    }
    if (String(command.checkoutId) === String(thread.checkoutId)) {
      await this.#recordPullRequestLink(thread, located.pullRequest);
    }
    const signal = new AbortController().signal;
    const summary = await actions?.summary(located.target, signal);
    if (actions === undefined || summary?.status !== "read")
      return this.#failed(command.operationId, "failed", PULL_REQUEST_UNREAD);
    if (summary.state === "merged")
      return this.#pullRequestUnavailable(command.operationId, "already-merged");
    if (summary.state !== "open")
      return this.#pullRequestUnavailable(command.operationId, "not-open");
    if (summary.headSha !== command.headSha)
      return this.#pullRequestUnavailable(command.operationId, "sha-mismatch");
    const decision = decideRemotePullRequestMerge({
      caller: standing ? "agent-on-standing-permission" : "agent-on-request",
      confirmed: true,
      requiredChecks: await actions.requiredChecks(located.target, signal),
    });
    if (decision.decision === "refuse")
      return this.#pullRequestUnavailable(
        command.operationId,
        decision.reason === "checks-unknown" ? "checks-unknown" : "checks-not-passing",
      );
    const merged = await actions.merge(
      { ...located.target, method: command.method, headSha: command.headSha },
      signal,
    );
    if (merged.status === "merged") {
      return decodeCodeOperationResult({
        kind: "pull-request-state",
        operationId: command.operationId,
        state: "merged",
        number: located.pullRequest.number,
        url: located.pullRequest.url,
        headRepository: located.pullRequest.headOwner,
        headBranch: located.pullRequest.headBranch,
        baseRepository: located.pullRequest.baseRepository,
        baseBranch: located.pullRequest.baseBranch,
        ...(located.pullRequest.pullRequestNodeId === undefined
          ? {}
          : { pullRequestNodeId: located.pullRequest.pullRequestNodeId }),
        ...(located.pullRequest.baseRepositoryNodeId === undefined
          ? {}
          : { baseRepositoryNodeId: located.pullRequest.baseRepositoryNodeId }),
      });
    }
    if (merged.status === "unavailable")
      return this.#pullRequestUnavailable(
        command.operationId,
        merged.reason === "unauthenticated" ? "auth" : undefined,
      );
    return this.#pullRequestUnavailable(
      command.operationId,
      (
        {
          "not-open": "not-open",
          "not-mergeable": "not-mergeable",
          stale: "sha-mismatch",
          conflict: "conflict",
          failed: undefined,
        } as const
      )[merged.reason],
    );
  }

  #pullRequestUnavailable(
    operationId: CodeOperationCommand["operationId"],
    failureCode?: string,
  ): CodeOperationResult {
    return decodeCodeOperationResult({
      kind: "pull-request-state",
      operationId,
      state: "unavailable",
      ...(failureCode === undefined ? {} : { failureCode }),
    });
  }

  async #locatePullRequest(
    threadId: ThreadId,
    state: "open" | "closed",
    checkoutId?: CodeCheckoutId,
  ): Promise<
    | {
        readonly status: "found";
        readonly pullRequest: CodeOperationPullRequestIdentity;
        readonly target: ForgePullRequestIdentityRequest;
      }
    | {
        readonly status: "missing";
        readonly result: (operationId: CodeOperationCommand["operationId"]) => CodeOperationResult;
      }
  > {
    const pullRequests = this.#options.pullRequests;
    const located = await pullRequests.locate?.(
      threadId,
      state,
      new AbortController().signal,
      checkoutId,
    );
    const thread = this.#options.authority.readThread(threadId);
    const host = thread === undefined ? undefined : await this.#repositoryHost(thread.projectId);
    if (located?.status === "found" && thread !== undefined && host !== undefined) {
      const target = pullRequestTargetOf(located.pullRequest, host);
      if (target !== undefined)
        return {
          status: "found",
          pullRequest: located.pullRequest,
          target: { ...target, projectId: thread.projectId },
        };
    }
    return {
      status: "missing",
      // Looking for it sends nothing, so this is a failure and not a lost answer.
      result: (operationId) =>
        located?.status === "none"
          ? this.#pullRequestUnavailable(operationId, "not-found")
          : this.#failed(operationId, "failed", PULL_REQUEST_UNREAD),
    };
  }

  #actionResult(
    operationId: CodeOperationCommand["operationId"],
    done: ForgePullRequestActionResult,
    pullRequest: CodeOperationPullRequestIdentity,
    draft: boolean | undefined,
  ): CodeOperationResult {
    if (done.status === "done")
      return pullRequestState(operationId, "existing", pullRequest, draft);
    if (done.status === "unavailable") {
      return this.#pullRequestUnavailable(
        operationId,
        done.reason === "unauthenticated" ? "auth" : undefined,
      );
    }
    return this.#pullRequestUnavailable(
      operationId,
      (
        {
          invalid: "invalid",
          "not-open": "not-open",
          "not-closed": "not-closed",
          merged: "already-merged",
          "label-not-found": "label-not-found",
          "reviewer-not-found": undefined,
          stale: "sha-mismatch",
          "own-pull-request": undefined,
          failed: undefined,
        } as const
      )[done.reason],
    );
  }

  async #pullRequestReview(
    command: Extract<CodeOperationCommand, { readonly kind: "observe-pull-request" }>,
    thread: ThreadWithCheckout,
    checkoutRoot: string,
    git: CodeOperationGitPort | undefined,
  ): Promise<CodeOperationResult> {
    if ((await this.#hasGitHubRemote(checkoutRoot, git)) === false)
      return decodeCodeOperationResult({
        kind: "pull-request-review",
        operationId: command.operationId,
        state: "unavailable",
        freshness: "stale",
        failureCode: "no-remote",
      });
    const result = await this.#options.pullRequests.observeReview(
      {
        threadId: command.threadId,
        ...(String(command.checkoutId) === String(thread.checkoutId)
          ? {}
          : { checkoutId: command.checkoutId }),
        maxDiffBytes: command.maxDiffBytes,
      },
      new AbortController().signal,
    );
    if (result.status === "unavailable")
      return decodeCodeOperationResult({
        kind: "pull-request-review",
        operationId: command.operationId,
        state: "unavailable",
        freshness: "stale",
      });
    if (result.status === "none")
      return decodeCodeOperationResult({
        kind: "pull-request-review",
        operationId: command.operationId,
        state: "none",
        freshness: "fresh",
      });
    const pr = result.pullRequest;
    if (String(command.checkoutId) === String(thread.checkoutId)) {
      await this.#recordPullRequestLink(thread, {
        number: pr.number,
        url: pr.url,
        baseRepository: pr.baseRepository,
        ...(pr.canonicalBaseRepository === undefined
          ? {}
          : { canonicalBaseRepository: pr.canonicalBaseRepository }),
        baseBranch: pr.baseBranch,
        headOwner: pr.headRepository,
        headBranch: pr.headBranch,
        ...(pr.pullRequestNodeId === undefined ? {} : { pullRequestNodeId: pr.pullRequestNodeId }),
        ...(pr.baseRepositoryNodeId === undefined
          ? {}
          : { baseRepositoryNodeId: pr.baseRepositoryNodeId }),
      });
    }
    return decodeCodeOperationResult({
      kind: "pull-request-review",
      operationId: command.operationId,
      state: "observed",
      freshness: result.freshness,
      ambiguous: result.ambiguous,
      staleSections: result.staleSections,
      number: pr.number,
      url: pr.url,
      title: pr.title,
      pullRequestState: pr.state,
      baseRepository: pr.baseRepository,
      baseBranch: pr.baseBranch,
      headRepository: pr.headRepository,
      headBranch: pr.headBranch,
      ...(pr.headSha === undefined || pr.headSha.length === 0 ? {} : { headSha: pr.headSha }),
      author: pr.author,
      matchesDeliveryBranch: pr.matchesDeliveryBranch,
      description: this.#options.evidence.put(result.description),
      diff: this.#options.evidence.put(result.diff, { truncated: result.diffTruncated }),
      commits: result.commits,
      files: result.files,
      checks: result.checks,
      reviews: result.reviews,
      comments: result.comments,
      ...(pr.pullRequestNodeId === undefined ? {} : { pullRequestNodeId: pr.pullRequestNodeId }),
      ...(pr.baseRepositoryNodeId === undefined
        ? {}
        : { baseRepositoryNodeId: pr.baseRepositoryNodeId }),
    });
  }

  #samePullRequest(
    projectId: ThreadWithCheckout["projectId"],
    left: ForgePullRequestIdentityRequest,
    right: ForgePullRequestIdentityRequest,
  ): boolean {
    if (samePullRequest(left, right)) return true;
    const links = this.#options.pullRequestLinks;
    if (links?.resolveLink === undefined) return false;
    const leftLink = links.resolveLink({
      projectId,
      host: left.host,
      repositoryOwner: left.owner,
      repositoryName: left.name,
      number: left.number,
    });
    const rightLink = links.resolveLink({
      projectId,
      host: right.host,
      repositoryOwner: right.owner,
      repositoryName: right.name,
      number: right.number,
    });
    return (
      leftLink !== undefined &&
      rightLink !== undefined &&
      String(leftLink.linkId) === String(rightLink.linkId)
    );
  }

  async #recordPullRequestLink(
    thread: ThreadWithCheckout,
    pr: CodeOperationPullRequestIdentity,
  ): Promise<PullRequestLinkObservationResult | undefined> {
    if (this.#options.pullRequestLinks === undefined) return;
    const repo = splitRepositoryName(pr.canonicalBaseRepository ?? pr.baseRepository);
    if (repo === undefined) return;
    const lookup =
      splitRepositoryName(pr.baseRepository) ??
      splitRepositoryName(thread.deliveryTarget.proposedBaseRepository);
    const host = await this.#repositoryHost(thread.projectId);
    if (host === undefined) return;
    return this.#options.pullRequestLinks
      .recordObservation({
        projectId: thread.projectId,
        host,
        repositoryOwner: repo.owner,
        repositoryName: repo.name,
        ...(lookup !== undefined &&
        (lookup.owner.toLowerCase() !== repo.owner.toLowerCase() ||
          lookup.name.toLowerCase() !== repo.name.toLowerCase())
          ? { lookupRepositoryOwner: lookup.owner, lookupRepositoryName: lookup.name }
          : {}),
        number: pr.number,
        url: pr.url,
        baseBranch: pr.baseBranch,
        headOwner: pr.headOwner,
        headBranch: pr.headBranch,
        ...(pr.pullRequestNodeId === undefined ? {} : { pullRequestNodeId: pr.pullRequestNodeId }),
        ...(pr.baseRepositoryNodeId === undefined
          ? {}
          : { baseRepositoryNodeId: pr.baseRepositoryNodeId }),
        threadIds: [thread.id],
      })
      .catch(() => undefined);
  }

  async #repositoryHost(projectId: ThreadWithCheckout["projectId"]): Promise<string | undefined> {
    return this.#options.repositoryHost === undefined
      ? "github.com"
      : await this.#options.repositoryHost(projectId);
  }

  /** github.com, a recognised GitHub host, or an Enterprise host `gh` admits. */
  #isGitHubRemote(url: string | undefined): boolean {
    if (url === undefined) return false;
    return (
      parseGithubRemote(url, this.#options.admittedGithubHosts?.() ?? new Set<string>()).status ===
      "resolved"
    );
  }

  /**
   * Create, update or comment on a Project whose merge requests live on
   * GitLab, through the Project's own GitLab authority; undefined on any
   * other Project, which keeps GitHub's path. The authority reads the
   * thread's posture and the comment claim again. A server Project's
   * pull requests run `gh` on its server and are not asked about GitLab.
   */
  async #gitlabPullRequest(
    command: Extract<
      CodeOperationCommand,
      { readonly kind: "create-pull-request" | "update-pull-request" | "comment-pull-request" }
    >,
    thread: ThreadWithCheckout,
    caller: GitlabPullRequestCaller,
  ): Promise<CodeOperationResult | undefined> {
    if (caller.checkout.kind === "remote-root") return undefined;
    const forge = await this.#options.projectForge?.(thread.projectId).catch(() => undefined);
    if (forge !== "gitlab") return undefined;
    const operationId = command.operationId;
    const gitlab = this.#options.gitlabMergeRequests;
    if (gitlab === undefined)
      return this.#failed(operationId, "unavailable", GITLAB_MERGE_REQUESTS_UNAVAILABLE);
    if (caller.personActor?.kind === "remote-device")
      return this.#failed(operationId, "unsupported", GITLAB_ON_PAIRED_DEVICE);
    if (String(command.checkoutId) !== String(thread.checkoutId))
      return this.#failed(operationId, "unsupported", GITLAB_LINKED_CHECKOUT);
    const signal = new AbortController().signal;
    if (command.kind === "create-pull-request") {
      const headBranch = command.headBranch ?? thread.deliveryTarget.branchIntent;
      const baseBranch = command.baseBranch ?? thread.deliveryTarget.proposedBaseBranch;
      const created = await gitlab.agentWrite(
        caller.windowId,
        thread.id,
        {
          kind: "create",
          baseBranch,
          headBranch,
          title: command.title,
          body: command.body,
          draft: command.draft ?? false,
        },
        signal,
      );
      if (!("number" in created))
        return this.#gitlabRefusal(operationId, gitlabRefusalOf(created) ?? UNOBSERVED);
      this.#options.pullRequestLinks?.recordGitlabLink?.({
        projectId: thread.projectId,
        threadId: thread.id,
        host: created.host,
        path: created.path,
        ...(created.forgeId && { forgeId: created.forgeId }),
        number: created.number,
        url: created.url,
        headBranch,
        baseBranch: created.baseBranch ?? baseBranch,
      });
      return gitlabPullRequestState(operationId, created.status, {
        number: created.number,
        url: created.url,
        path: created.path,
        headBranch,
        baseBranch: created.baseBranch ?? baseBranch,
      });
    }
    if (
      command.kind === "update-pull-request" &&
      ((command.addLabels?.length ?? 0) > 0 || (command.removeLabels?.length ?? 0) > 0)
    )
      return this.#failed(operationId, "unsupported", GITLAB_LABELS);
    // The thread's own merge request, found by its branch, as GitHub's is.
    const located = await gitlab.agentLocate(caller.windowId, thread.id, signal);
    if (located.status !== "found") {
      const refused = this.#gitlabRefusal(operationId, located);
      // Nothing was sent, so the step failed; it is not one whose answer was lost.
      return refused.kind === "pull-request-state" &&
        refused.state === "unavailable" &&
        refused.failureCode === undefined
        ? this.#failed(operationId, "failed", MERGE_REQUEST_UNREAD)
        : refused;
    }
    const number = located.number;
    const writes: ReadonlyArray<GitlabAgentWrite> =
      command.kind === "comment-pull-request"
        ? [
            command.reviewThreadId === undefined
              ? {
                  kind: "comment",
                  number,
                  body: command.body,
                  claim: gitlabCommentClaim(command.authorization),
                }
              : {
                  kind: "reply",
                  number,
                  threadId: command.reviewThreadId,
                  body: command.body,
                  claim: gitlabCommentClaim(command.authorization),
                },
          ]
        : gitlabUpdateWrites(command, number);
    for (const write of writes) {
      const refused = gitlabRefusalOf(
        await gitlab.agentWrite(caller.windowId, thread.id, write, signal),
      );
      if (refused === undefined) continue;
      const result = this.#gitlabRefusal(operationId, refused);
      return command.kind === "comment-pull-request"
        ? this.#commentResult(result, COMMENT_NOT_CONFIRMED_ON_GITLAB)
        : result;
    }
    return gitlabPullRequestState(operationId, "existing", {
      number,
      url: located.url,
      path: located.path,
      headBranch: located.headBranch,
      baseBranch: located.baseBranch ?? thread.deliveryTarget.proposedBaseBranch,
      ...(command.kind === "update-pull-request" && command.draft !== undefined
        ? { draft: command.draft }
        : {}),
    });
  }

  /** What a GitLab write that did not happen answers, in GitHub's codes where they mean the same. */
  #gitlabRefusal(
    operationId: CodeOperationCommand["operationId"],
    outcome: GitlabAgentRefusal,
  ): CodeOperationResult {
    if (outcome.status === "unobserved")
      return this.#failed(operationId, "failed", GITLAB_CREATE_UNOBSERVED);
    if (outcome.status === "unavailable")
      return this.#pullRequestUnavailable(
        operationId,
        outcome.reason === "unauthenticated" ? "auth" : undefined,
      );
    switch (outcome.reason) {
      case "plan":
      case "comments-not-allowed":
      case "not-authorized":
        return this.#failed(
          operationId,
          "unauthorized",
          outcome.reason === "plan"
            ? "Plan access changes nothing on GitLab."
            : outcome.reason === "comments-not-allowed"
              ? "This Project's choice does not cover this comment (it is off, or the thread has read outside content), so the comment needs the person's approval for this act."
              : "This Project has no GitLab project Octant could resolve. Nothing reached GitLab.",
        );
      case "server-project":
        return this.#failed(operationId, "unsupported", GITLAB_ON_SERVER);
      case "quick-action":
        return this.#failed(operationId, "invalid", GITLAB_QUICK_ACTION);
      case "number-required":
        return this.#pullRequestUnavailable(operationId, "not-found");
      case "head-required":
      case "invalid":
        return this.#pullRequestUnavailable(operationId, "invalid");
      case "stale":
        return this.#pullRequestUnavailable(operationId, "sha-mismatch");
      case "merged":
        return this.#pullRequestUnavailable(operationId, "already-merged");
      case "not-open":
      case "not-closed":
        return this.#pullRequestUnavailable(operationId, outcome.reason);
      default:
        return this.#pullRequestUnavailable(operationId);
    }
  }

  /** Read with the checkout's own Git: a server thread's runs on its server. */
  async #hasGitHubRemote(
    checkoutRoot: string,
    git: CodeOperationGitPort | undefined,
  ): Promise<boolean | undefined> {
    const remotes = await git?.observeRemotes?.({ checkoutRoot });
    if (remotes === undefined) return undefined;
    return remotes.some(
      (remote) =>
        (remote.fetch.kind === "network" && this.#isGitHubRemote(remote.fetch.url)) ||
        (remote.push.kind === "network" && this.#isGitHubRemote(remote.push.url)),
    );
  }

  /**
   * Where a turn of a coordinator or a thread it directs came from, or nothing when it
   * holds no scope. A routine's prompt can be an agent's, so its run holds none
   * whoever pressed Run now.
   */
  #coordinatorScopeOrigin(
    windowId: WindowId,
    thread: ThreadWithCheckout,
    options: Pick<CodeOperationExecuteOptions, "coordinatorScopeOrigin" | "routineRun">,
  ): CoordinatorScopeOrigin | undefined {
    if (options.routineRun !== undefined) return undefined;
    if (thread.coordinator !== true && directorOf(thread) === undefined) return undefined;
    return scopeOriginUnder(
      windowId,
      "coordinatorScopeOrigin" in options ? { origin: options.coordinatorScopeOrigin } : undefined,
      (scopeId) => this.#options.coordinatorScopeOriginOf?.(scopeId),
    );
  }

  async #providerTurn(
    command: Extract<CodeOperationCommand, { readonly kind: "start-provider-turn" }>,
    windowId: WindowId,
    thread: ThreadWithCheckout,
    checkoutRoot: string,
    references: ReadonlyArray<CheckoutAttachmentReference>,
    admissionCurrent?: () => boolean,
    rootIdentity?: { readonly device: string; readonly inode: string },
    routineRun?: AutomationRunReference,
    providerRoot?: string,
    folderCurrent?: () => boolean,
    includeProductFeedback = false,
    connectorTransferSignal?: AbortSignal,
    /** The turn runs without Auto whatever its thread's, for its whole run. */
    withoutAuto = false,
    coordinatorHostTurn = false,
    recordAuthorityRefusal?: () => void,
    scopeOrigin?: CoordinatorScopeOrigin,
  ): Promise<CodeOperationResult> {
    // `thread` carries the level this turn runs at: the composer's, a
    // recorded start's, or a Strict coordinator's Plan, clamped to the
    // thread's own.
    // Checked before the worktree is prepared or any runtime starts. Below
    // Full access on a host without Octant's sandbox the provider's own
    // approvals hold the turn, so only Strict and a kept sandbox refuse there.
    const hostPlatform = this.#options.platform ?? process.platform;
    const strict = this.#options.threadStrict?.(thread) ?? true;
    const driverKind =
      hostPlatform === "win32" && strict && thread.executionPolicy === "full-access"
        ? await this.#options.providerDriverKind?.(thread)
        : undefined;
    const sandboxRefusal = hostProviderTurnRefusal({
      platform: hostPlatform,
      access: thread,
      strict,
      driverKind,
    });
    if (sandboxRefusal !== undefined)
      return this.#failed(command.operationId, "unavailable", sandboxRefusal, "refused");
    // A turn the host starts as itself (a routine, a wake, Auto-fix, a
    // coordinator's worker, a usage-limit or restart continuation, a child's
    // result) has no person driving it, which some providers' personal
    // sign-in does not cover. A person's own send carries their window.
    if (isRoutineHostScope(windowId)) {
      const signIn =
        this.#options.providerSignIn === undefined
          ? { driverKind: String((await this.#options.providerDriverKind?.(thread)) ?? "") }
          : await this.#options.providerSignIn(thread);
      const unattended = personalSignInRefusals(signIn)?.refusesUnattendedRuns;
      if (unattended !== undefined)
        return this.#failed(command.operationId, "unauthorized", unattended, "refused");
    }
    const prompt = await this.#options.evidence.read?.(command.prompt);
    if (prompt === undefined)
      return this.#failed(
        command.operationId,
        "unavailable",
        "Provider prompt evidence is unavailable.",
        "refused",
      );
    if (command.expectedFirstTurn && !prompt.trim())
      return this.#failed(
        command.operationId,
        "invalid",
        "Enter a message to continue.",
        "refused",
      );
    const preparationRefusal = command.expectedFirstTurn
      ? undefined
      : await this.#options.prepareWorktree?.(
          thread,
          checkoutRoot,
          () => admissionCurrent?.() !== false,
        );
    if (preparationRefusal !== undefined)
      return this.#failed(command.operationId, "unavailable", preparationRefusal, "refused");
    const selections =
      command.extensionSelections?.filter(
        (selection) => !isBrowserUseSelection(selection) && !isComputerUseSelection(selection),
      ) ?? [];
    // A server thread's turn is offered only connectors reached over an
    // address; the resolver refuses or skips the rest. Their calls still run
    // from this computer, and only the answers go to the runtime there.
    const serverThread = this.#options.holdsServerThread?.(thread) === true;
    const pinnedExtensionIds = this.#options.pinnedExtensionIds?.(String(thread.projectId)) ?? [];
    const suppressedExtensionIds =
      this.#options.suppressedExtensionIds?.(String(thread.projectId)) ?? [];
    let skillContext: ReadonlyArray<ProviderContextBlock> = [];
    let extensionTools: AppManagedToolSet | undefined;
    let attachedMcpServers: ReadonlyArray<
      import("../liveTurn/liveTurnRegistry").LiveTurnMcpServerAttachment
    > = [];
    let extensionsStillEffective: (() => boolean) | undefined;
    // The connectors the thread was created with ride on the thread itself.
    if (
      selections.length > 0 ||
      pinnedExtensionIds.length > 0 ||
      (thread.offeredExtensionIds?.length ?? 0) > 0
    ) {
      const resolved = await this.#options
        .resolveSelectedExtensions?.({
          mode: THREAD_ROUTE.checkout,
          thread,
          selections,
          pinnedExtensionIds,
          ...(suppressedExtensionIds.length === 0 ? {} : { suppressedExtensionIds }),
          ...(serverThread ? { onServer: true as const } : {}),
          windowId,
        })
        .catch(() => undefined);
      if (resolved === undefined || resolved.kind === "unavailable") {
        return this.#failed(
          command.operationId,
          "unavailable",
          resolved?.message ?? "This extension is unavailable for this thread on this host.",
          "refused",
        );
      }
      skillContext = resolved.context;
      extensionTools = resolved.tools;
      attachedMcpServers = resolved.attachedServers ?? [];
      extensionsStillEffective = resolved.stillEffective;
    }
    const supportsImages = this.#options.supportsAttachments?.(thread) === true;
    const profileContext = await this.#resolveProfileContext(thread);
    const issueContext =
      this.#options.peekIssueContextFramed?.(String(thread.id)) ??
      this.#options.takeIssueContextFramed?.(String(thread.id));
    const sentContext: CheckoutTurnSentContext = {
      instructions: profileContext.sent.instructions,
      skills: [...skillContext, ...profileContext.sent.skills],
    };
    let sideChatReturnContext: ReadonlyArray<ProviderContextBlock> = [];
    if ((command.sideChatReturns?.length ?? 0) > 0) {
      if (this.#options.resolveSideChatReturns === undefined)
        return this.#failed(
          command.operationId,
          "unavailable",
          SIDE_CHAT_RETURN_UNAVAILABLE,
          "refused",
        );
      try {
        const text = await this.#options.resolveSideChatReturns({
          references: command.sideChatReturns ?? [],
          readerThreadId: String(thread.id),
          mode: THREAD_ROUTE.checkout,
          windowId,
        });
        if (text.trim().length === 0) throw new Error(SIDE_CHAT_RETURN_UNAVAILABLE);
        sideChatReturnContext = [{ kind: "user-message", text }];
      } catch {
        return this.#failed(
          command.operationId,
          "unavailable",
          SIDE_CHAT_RETURN_UNAVAILABLE,
          "refused",
        );
      }
    }
    const mentionedConnectorSources: ConnectorHistoryHandoffSource[] = [];
    const context = [
      ...skillContext,
      ...profileContext.blocks,
      ...sideChatReturnContext,
      ...(await this.#resolveThreadMentions(
        thread.id,
        command.threadMentionIds,
        windowId,
        (source) => mentionedConnectorSources.push(source),
      )),
      ...(await this.#resolveFileMentions(command.fileMentionPaths, windowId, thread)),
      ...(issueContext === undefined
        ? []
        : [{ kind: "user-message", text: issueContext.text } as const]),
    ];
    // A model that cannot read a picture gets the words Sees images wrote for
    // each one at the start, or is told so plainly rather than sent the turn
    // with its images quietly removed.
    // Any other file goes natively where the provider takes it, and is
    // otherwise named by its path in the thread's attachments folder.
    const { images, files } = partitionAttachedFiles(references);
    const nativeFiles = files.filter(
      (reference) => this.#options.takesFileNatively?.(thread, reference.mediaType) === true,
    );
    const filesByPath = files.filter((reference) => !nativeFiles.includes(reference));
    if (serverThread && filesByPath.length > 0) {
      // Copied to the thread's attachments folder on its server, where its
      // file tools read them; with no transfer, the turn is refused.
      const transfer = this.#options.transferServerAttachments;
      if (transfer === undefined)
        return this.#failed(
          command.operationId,
          "unsupported",
          SERVER_PROJECT_FILE_ATTACHMENT_REFUSAL,
          "refused",
        );
      // Copied before the start was journaled; a start resumed after a
      // restart, which prepared nothing here, copies them now.
      const copied = this.#serverAttachmentPaths.get(String(command.operationId));
      this.#serverAttachmentPaths.delete(String(command.operationId));
      const inputs =
        copied === undefined
          ? await this.#attachmentInputs(command.threadId, filesByPath)
          : undefined;
      const transferred =
        copied !== undefined
          ? { status: "transferred" as const, files: copied }
          : inputs === undefined
            ? undefined
            : await transfer(thread, inputs);
      if (transferred === undefined || transferred.status === "refused")
        return this.#failed(
          command.operationId,
          "unavailable",
          transferred?.message ?? "A file attached to this turn is unavailable.",
          "refused",
        );
      context.push({ kind: "user-message", text: attachedFilesMessage(transferred.files) });
    } else if (filesByPath.length > 0) {
      const named = await this.#attachedFilePaths(command.threadId, filesByPath);
      if (named === undefined) {
        return this.#failed(
          command.operationId,
          "unavailable",
          "A file attached to this turn is unavailable.",
          "refused",
        );
      }
      context.push({ kind: "user-message", text: attachedFilesMessage(named) });
    }
    let sentReferences = [...images, ...nativeFiles];
    if (images.length > 0 && !supportsImages) {
      const descriptions = await this.#recordedDescriptions(command, images);
      if (descriptions === undefined) {
        return this.#failed(
          command.operationId,
          "invalid",
          "The selected model does not support images. Choose a vision model, or remove the attachments.",
          "refused",
        );
      }
      context.push(...descriptions.map((text) => ({ kind: "user-message" as const, text })));
      sentReferences = nativeFiles;
    }
    const attachments = await this.#attachmentInputs(command.threadId, sentReferences);
    if (attachments === undefined) {
      return this.#failed(
        command.operationId,
        "unavailable",
        "An image attached to this turn is unavailable.",
        "refused",
      );
    }
    // Prompt, context, and attachment reads can finish after admission was revoked.
    if (admissionCurrent?.() === false) {
      await extensionTools?.close?.().catch(() => undefined);
      return this.#failed(
        command.operationId,
        "unauthorized",
        "Turn admission is no longer current.",
        "refused",
      );
    }
    // The extensions were resolved while the turn was prepared, and the person
    // may have changed their trust or enablement since. A claimed start is
    // refused here, its refusal recorded first with nothing awaited between,
    // rather than sent on material its claim no longer covers. A start nobody
    // claimed carries no recorder and is admitted as before.
    if (recordAuthorityRefusal !== undefined && extensionsStillEffective?.() === false) {
      recordAuthorityRefusal();
      const refusal = this.#failed(
        command.operationId,
        "unauthorized",
        "A selected extension is no longer installed, trusted and enabled.",
        "refused",
      );
      await extensionTools?.close?.().catch(() => undefined);
      return refusal;
    }
    if ((command.reviewFindingReferences?.length ?? 0) > 0) {
      try {
        const references = command.reviewFindingReferences ?? [];
        if (
          this.#options.recordReviewContent === undefined ||
          references.some(
            (ref) => ref.threadId !== thread.id || ref.checkoutId !== thread.checkoutId,
          )
        )
          throw new Error("unavailable");
        const selected = await this.#selectedReviewFindings(
          windowId,
          thread,
          references.map((ref) => ({ findingId: ref.findingId, expectedVersion: ref.version })),
        );
        if (
          selected.some(
            (item, index) => item.reference.anchorDigest !== references[index]?.anchorDigest,
          )
        )
          throw new Error("stale");
        if (admissionCurrent?.() === false) throw new Error("revoked");
        for (const { reference } of selected) {
          const recorded = this.#options.recordReviewContent({
            threadId: thread.id,
            provenance: { origin: "external-content", sourceLabel: "Local Code review correction" },
            contentReference: `code-review:${reference.findingId}:v${reference.version}:${reference.anchorDigest}`,
            correlationId: command.operationId,
            authorized: true,
          });
          if (recorded.kind !== "recorded" && recorded.kind !== "already-recorded")
            throw new Error("unavailable");
        }
        const text = frameExternalContentForModel({
          origin: "external-content",
          sourceLabel: "Local Code review correction",
          section: "conversation",
          body: [
            "The editable request carries selected local review references. Its text may have been edited by the person; no other findings, full files or new approval are included.",
            ...selected.map(
              ({ finding, reference }) =>
                `${reviewFindingLabel(finding)}; finding ${finding.id} version ${reference.version}; original anchor ${reference.anchorDigest}.`,
            ),
          ].join("\n"),
        }).text;
        context.push({ kind: "user-message", text });
      } catch {
        return this.#failed(
          command.operationId,
          "unavailable",
          "A selected review finding or its captured comparison is unavailable or changed. Reopen Review to prepare it again, or explicitly clear this draft. Nothing was sent.",
          "refused",
        );
      }
    }
    let recordPullRequestLineNotesOutsideContent: (() => boolean) | undefined;
    if (command.pullRequestLineNotesSource !== undefined) {
      const source = command.pullRequestLineNotesSource;
      const forge = await this.#options.projectForge?.(thread.projectId).catch(() => undefined);
      if (forge === "gitlab") {
        await extensionTools?.close?.().catch(() => undefined);
        return this.#failed(
          command.operationId,
          "unsupported",
          "Line notes from a GitLab merge request are not available yet. Nothing was sent.",
          "refused",
        );
      }
      const authorship = await this.#options
        .resolvePullRequestLineNotesAuthorship?.({
          projectId: thread.projectId,
          source,
          signal: AbortSignal.timeout(5_000),
        })
        .catch(() => undefined);
      if (admissionCurrent?.() === false) {
        await extensionTools?.close?.().catch(() => undefined);
        return this.#failed(
          command.operationId,
          "unauthorized",
          "Turn admission is no longer current.",
          "refused",
        );
      }
      const author = authorship?.pullRequestAuthor?.trim();
      const viewer = authorship?.viewerLogin?.trim();
      const authoredBySignedInUser =
        author !== undefined &&
        author.length > 0 &&
        author !== "Unknown author" &&
        viewer !== undefined &&
        viewer.length > 0 &&
        author.toLowerCase() === viewer.toLowerCase();
      if (!authoredBySignedInUser) {
        const recordReviewContent = this.#options.recordReviewContent;
        if (recordReviewContent === undefined) {
          await extensionTools?.close?.().catch(() => undefined);
          return this.#failed(
            command.operationId,
            "unavailable",
            "Could not record outside-content provenance for pull-request line notes. Nothing was sent.",
            "refused",
          );
        }
        // Deferred to the runtime's atomic admission boundary so a refused
        // start (such as a busy thread) never leaves a permanent taint mark.
        recordPullRequestLineNotesOutsideContent = () => {
          const recorded = recordReviewContent({
            threadId: thread.id,
            provenance: { origin: "external-content", sourceLabel: "pull-request-line-notes" },
            contentReference: `pull-request-line-notes:${source.repositoryOwner}:${source.repositoryName}:${String(source.number)}:${String(command.operationId)}`,
            correlationId: command.operationId,
            authorized: true,
          });
          return recorded.kind === "recorded" || recorded.kind === "already-recorded";
        };
      }
    }
    // Read last, after every refusal above: carrying a message marks this
    // thread as having ingested external content, and a turn that was never
    // going to start should not do that. A failed read costs the turn its
    // messages, not the person their turn; the messages wait for the next one.
    const agentMessages = await (
      this.#options.carryAgentMessages?.(String(thread.id)) ?? Promise.resolve([])
    ).catch(() => []);
    for (const message of agentMessages) context.push({ kind: "user-message", text: message.text });
    const roster = this.#options.coordinatorContext?.(String(thread.id), scopeOrigin);
    const rosterText = typeof roster === "object" ? roster.text : roster;
    if (rosterText !== undefined) context.push({ kind: "user-message", text: rosterText });
    // Only the host-vouched local person send carries their chosen notes.
    // Child results, usage recovery, and replay recovery are not that intent.
    const takeProductFeedback =
      includeProductFeedback && !serverThread && command.delivery === undefined
        ? this.#options.takeProductFeedbackForTurn
        : undefined;
    const preparedFeedback = takeProductFeedback?.prepare({
      windowId,
      threadId: command.threadId,
      operationId: command.operationId,
      supportsImages,
      current: () => admissionCurrent?.() !== false,
    });
    // Made before the runtime launches, so its sandbox binds it even when this
    // turn carries no file and a later one reuses the runtime. A server
    // thread's runtime is on its server, where this folder is not.
    const attachmentsFolder = serverThread
      ? undefined
      : this.#options.attachments?.threadFolder(command.threadId);
    const runtimeScratch = serverThread
      ? undefined
      : await this.#options.runtimeScratch?.forLaunch({
          mode: THREAD_ROUTE.checkout,
          threadId: String(command.threadId),
        });
    const start = [...this.#startingTurns].find((item) => item.operationId === command.operationId);
    const turn = await this.#options.turns.start({
      command,
      foldersHeld: (folders) =>
        start !== undefined && folders.every((folder) => turnFolders(start).includes(folder)),
      exclusiveCheckpoint: () => start?.freshCheckpoint === true && !start.overlappingWriter,
      ...(command.expectedFirstTurn
        ? {
            recheckMovedCheckout: async () => {
              const checkout = this.#options.authority.readCheckout(command.checkoutId);
              const current =
                checkout &&
                (await this.#options.inspectMovedTurn?.({
                  thread,
                  checkout,
                  operationId: command.operationId,
                  root: checkoutRoot,
                }));
              return current?.() === true;
            },
          }
        : {}),
      windowId,
      thread,
      ...(withoutAuto ? { withoutAuto: true as const } : {}),
      operationId: command.operationId,
      sessionId: command.sessionId,
      ...(providerRoot === undefined ? {} : { providerRoot }),
      ...(folderCurrent === undefined ? {} : { folderCurrent }),
      checkoutRoot,
      ...(rootIdentity === undefined ? {} : { rootIdentity }),
      prompt,
      ...(context.length === 0 ? {} : { context }),
      ...(mentionedConnectorSources.length === 0 ? {} : { mentionedConnectorSources }),
      ...(sentContext.instructions.length === 0 && sentContext.skills.length === 0
        ? {}
        : { sentContext }),
      ...(attachments.length === 0 ? {} : { attachments }),
      ...(attachmentsFolder === undefined ? {} : { attachmentsFolder }),
      ...(runtimeScratch === undefined ? {} : { runtimeScratch }),
      ...(extensionTools === undefined ? {} : { extensionTools }),
      ...(attachedMcpServers.length === 0 ? {} : { attachedMcpServers }),
      ...(admissionCurrent === undefined ? {} : { admissionCurrent }),
      ...(connectorTransferSignal === undefined ? {} : { connectorTransferSignal }),
      ...(routineRun === undefined ? {} : { routineRun }),
      ...(coordinatorHostTurn && routineRun === undefined
        ? { coordinatorHostTurn: true as const }
        : {}),
      ...(scopeOrigin === undefined ? {} : { coordinatorScopeOrigin: scopeOrigin }),
      // A message is delivered when a provider has it, not when the turn was
      // taken on: the runtime launches after this call returns, and a host
      // that stopped in between would have journaled a delivery, dropped the
      // body, and sent nothing. Until the send, the message stays waiting and
      // the next turn, or this one recovered after a restart, carries it.
      ...(agentMessages.length === 0 && typeof roster !== "object"
        ? {}
        : {
            onContextDelivered: () => {
              if (typeof roster === "object") roster.delivered();
              if (agentMessages.length === 0) return;
              void this.#options
                .confirmAgentMessagesDelivered?.(agentMessages.map((message) => message.messageId))
                .catch(() => undefined);
            },
          }),
      ...(preparedFeedback === undefined
        ? {}
        : {
            takeProductFeedback:
              preparedFeedback.takeWithClaim ??
              ((maxAttachments) => {
                try {
                  return {
                    status: "taken" as const,
                    delivery: preparedFeedback.take(maxAttachments),
                  };
                } catch {
                  return { status: "feedback-changed" as const };
                }
              }),
          }),
      ...(recordPullRequestLineNotesOutsideContent === undefined
        ? {}
        : { recordOutsideContent: recordPullRequestLineNotesOutsideContent }),
    });
    if (turn.admission !== "refused") {
      this.#options.consumeIssueContextFramed?.(String(thread.id));
    }
    return this.#providerResult(command.operationId, turn);
  }

  /**
   * Describe a starting turn's images with Sees images, keeping each
   * description in the content store so the journal holds only who described
   * it and where the words are.
   */
  async #describeStartImages(
    thread: ThreadWithCheckout,
    references: ReadonlyArray<CheckoutAttachmentReference>,
    signal: AbortSignal,
  ): Promise<
    | { readonly status: "described"; readonly images: DescribedStartImages }
    | { readonly status: "refused"; readonly reason: string }
  > {
    const inputs = await this.#attachmentInputs(thread.id, references);
    if (inputs === undefined) {
      return { status: "refused", reason: "An image attached to this turn is unavailable." };
    }
    const described = await this.#options.describeImages?.({
      thread,
      signal,
      images: inputs.map((input) => ({
        attachmentId: input.attachmentId,
        name: input.displayName,
        mediaType: input.mediaType,
        bytes: input.bytes,
      })),
    });
    if (described === undefined) {
      return { status: "refused", reason: "Images cannot be described on this host." };
    }
    if (described.status === "refused") return described;
    const images = described.images.flatMap((image) => {
      const reference = references.find(
        (candidate) => String(candidate.attachmentId) === image.attachmentId,
      );
      return reference === undefined
        ? []
        : [
            {
              attachmentId: reference.attachmentId,
              name: reference.displayName,
              describedBy: image.describedBy,
              description: this.#options.evidence.put(
                describedImageText({
                  name: reference.displayName,
                  attachmentId: String(reference.attachmentId),
                  describedBy: image.describedBy,
                  description: image.text,
                }),
              ),
            },
          ];
    });
    if (images.length !== references.length) {
      return {
        status: "refused",
        reason: "An image attached to this turn could not be described.",
      };
    }
    const [first, ...rest] = images;
    return first === undefined
      ? { status: "refused", reason: "An image attached to this turn could not be described." }
      : { status: "described", images: [first, ...rest] };
  }

  /**
   * The words this turn's start recorded for each of its images, in the
   * images' order, or undefined when any image has none.
   */
  async #recordedDescriptions(
    command: Extract<CodeOperationCommand, { readonly kind: "start-provider-turn" }>,
    references: ReadonlyArray<CheckoutAttachmentReference>,
  ): Promise<ReadonlyArray<string> | undefined> {
    const frames = this.#replay(command.threadId, command.operationId, 0, 256).frames;
    const start = frames.find((frame) => frame.event.kind === "conversation-turn-started");
    const described =
      start?.event.kind === "conversation-turn-started" ? start.event.describedImages : undefined;
    if (described === undefined) return undefined;
    const texts: string[] = [];
    for (const reference of references) {
      const entry = described.find(
        (candidate) => String(candidate.attachmentId) === String(reference.attachmentId),
      );
      if (entry === undefined) return undefined;
      const text = await this.#options.evidence.read?.(entry.description);
      if (text === undefined || text.trim().length === 0) return undefined;
      texts.push(text);
    }
    return texts;
  }

  /**
   * Turn the attachment ids a starting turn names into the references its
   * `conversation-turn-started` event records.
   *
   * The command carries ids, so the name, media type, size, and digest written
   * to the journal are the ones this host measured when it accepted the bytes,
   * never ones a renderer claimed. Taking the ids also frees the thread's
   * staging budget: the images now belong to this turn.
   */
  #startingAttachments(
    threadId: ThreadId,
    attachmentIds: ReadonlyArray<CheckoutAttachmentId> | undefined,
  ):
    | { readonly status: "ok"; readonly attachments: ReadonlyArray<CheckoutAttachmentReference> }
    | { readonly status: "unknown" } {
    if (attachmentIds === undefined || attachmentIds.length === 0) {
      return { status: "ok", attachments: [] };
    }
    const attachments = this.#options.attachments;
    if (attachments === undefined) return { status: "unknown" };
    const peeked = attachments.peek(threadId, attachmentIds);
    if (peeked.status !== "ok") return { status: "unknown" };
    attachments.release(threadId, attachmentIds);
    return { status: "ok", attachments: peeked.attachments };
  }

  /**
   * The paths of attached files a turn names rather than sends, each opened
   * under its own name after its bytes are checked against the journal.
   */
  async #attachedFilePaths(
    threadId: ThreadId,
    references: ReadonlyArray<CheckoutAttachmentReference>,
  ): Promise<ReadonlyArray<AttachedFileByPath> | undefined> {
    const attachments = this.#options.attachments;
    if (attachments === undefined) return undefined;
    const named: AttachedFileByPath[] = [];
    for (const reference of references) {
      try {
        named.push({
          displayName: reference.displayName,
          mediaType: reference.mediaType,
          byteLength: reference.byteLength,
          path: await attachments.readablePath(threadId, reference),
        });
      } catch {
        return undefined;
      }
    }
    return named;
  }

  /**
   * Read the images this turn's journalled start recorded.
   *
   * The journal is the authority, not the composer: a turn recovered after a
   * restart sends exactly the images its start event named, verified against
   * the digests recorded with them.
   */
  async #attachmentInputs(
    threadId: ThreadId,
    references: ReadonlyArray<CheckoutAttachmentReference>,
  ): Promise<ReadonlyArray<ProviderAttachmentInput> | undefined> {
    if (references.length === 0) return [];
    const attachments = this.#options.attachments;
    if (attachments === undefined) return undefined;
    const inputs: ProviderAttachmentInput[] = [];
    for (const reference of references) {
      let bytes: Uint8Array;
      try {
        bytes = await attachments.read(threadId, reference);
      } catch {
        return undefined;
      }
      inputs.push({
        attachmentId: String(reference.attachmentId),
        displayName: reference.displayName,
        mediaType: reference.mediaType,
        bytes,
      });
    }
    return inputs;
  }

  /**
   * Resolve the conversation a forked thread carries into its first turn.
   *
   * The thread record names its own origin, so the renderer never chooses what
   * history a turn is given. The resolver decides whether this turn is the
   * fork's first — a later turn has the fork's own transcript to work from —
   * and a source it cannot read contributes nothing rather than a claimed
   * history the model would treat as real.
   */
  /**
   * Inject the profile snapshot this thread started under. The live profile is
   * never re-read here: instructions and the skill allowlist come from the
   * thread record, so a later profile edit cannot change a running thread.
   */
  async #resolveProfileContext(
    thread: ThreadWithCheckout,
  ): Promise<Pick<ComposedCodeProfileContext, "blocks" | "sent">> {
    if (thread.profileContext === undefined)
      return { blocks: [], sent: { instructions: [], skills: [] } };
    const skills =
      this.#options.resolveProfileSkills === undefined
        ? []
        : await this.#options.resolveProfileSkills({
            approvedSkillIds: thread.profileContext.approvedSkillIds,
            threadId: String(thread.id),
            projectId: String(thread.projectId),
          });
    return composeCodeProfileContext({
      thread,
      skills,
      uuid: randomUUID,
    });
  }

  /**
   * Resolve the `#thread` mentions this turn names into read-only context.
   *
   * The host owns every fact behind the port: whether this send's principal
   * may still Open each named thread, and how much of its transcript one
   * mention carries. A mention it refuses is answered here in words rather
   * than dropped, because the user's own message still shows the chip they
   * typed — silence would let the model treat a thread it was never shown as
   * one it read. Each mention becomes its own context block beside the prompt,
   * so it stays out of the evidence the journal records as the message and
   * costs only the turn that named it.
   */
  async #resolveThreadMentions(
    readerThreadId: ThreadId,
    threadMentionIds: ReadonlyArray<MentionableThreadId> | undefined,
    windowId: WindowId,
    observeConnectorSource: (source: ConnectorHistoryHandoffSource) => void,
  ): Promise<ReadonlyArray<ProviderContextBlock>> {
    if (threadMentionIds === undefined || threadMentionIds.length === 0) return [];
    const unreadable = () =>
      threadMentionIds.map(
        () => ({ kind: "user-message", text: THREAD_MENTION_UNREADABLE_CONTEXT }) as const,
      );
    const resolve = this.#options.resolveThreadMentionContext;
    if (resolve === undefined) return unreadable();
    let resolved: ReadonlyArray<CheckoutThreadMentionContext>;
    try {
      resolved = await resolve({
        threadMentionIds,
        readerThreadId: String(readerThreadId),
        windowId,
        observeConnectorSource,
      });
    } catch {
      // A resolver that throws proves nothing about any one mention, so every
      // named thread is reported unread rather than half of them guessed.
      return unreadable();
    }
    const byThreadId = new Map(resolved.map((mention) => [String(mention.threadId), mention]));
    return threadMentionIds.map((threadId) => {
      const mention = byThreadId.get(String(threadId));
      return {
        kind: "user-message",
        text:
          mention === undefined || mention.kind === "unreadable"
            ? THREAD_MENTION_UNREADABLE_CONTEXT
            : mention.text,
      } as const;
    });
  }

  async #resolveFileMentions(
    fileMentionPaths: ReadonlyArray<string> | undefined,
    windowId: WindowId,
    thread: ThreadWithCheckout,
  ): Promise<ReadonlyArray<ProviderContextBlock>> {
    if (fileMentionPaths === undefined || fileMentionPaths.length === 0) return [];
    const resolve = this.#options.resolveFileMentionContext;
    if (resolve === undefined) {
      return fileMentionPaths.map(() => ({
        kind: "user-message" as const,
        text: FILE_MENTION_UNREADABLE_CONTEXT,
      }));
    }
    try {
      return await resolve({
        fileMentionPaths,
        windowId,
        threadId: thread.id,
        checkoutId: thread.checkoutId,
      });
    } catch {
      return fileMentionPaths.map(() => ({
        kind: "user-message" as const,
        text: FILE_MENTION_UNREADABLE_CONTEXT,
      }));
    }
  }

  async #providerInput(
    windowId: WindowId,
    command: Extract<CodeOperationCommand, { readonly kind: "answer-provider-input" }>,
    thread: ThreadWithCheckout,
    checkoutRoot: string,
    initiator: "user" | "agent",
    admissionCurrent?: () => boolean,
  ): Promise<CodeOperationResult> {
    if ((command.secretAnswer === undefined) === (command.response === undefined))
      return this.#failed(
        command.operationId,
        "invalid",
        "Answer a question with either its response or its secret answer.",
      );
    if (command.secretAnswer !== undefined) {
      // A secret is the person's own to give: only a window on this host or
      // a device they paired answers one, never an agent acting for them.
      if (initiator !== "user")
        return this.#failed(
          command.operationId,
          "unauthorized",
          "Only you, from a window or a device you paired, can answer a secret question.",
        );
      if (
        command.secretAnswer.trim().length === 0 ||
        command.secretAnswer.length > MAX_CODE_SECRET_ANSWER_LENGTH
      )
        return this.#failed(
          command.operationId,
          "invalid",
          `A secret answer is between 1 and ${String(MAX_CODE_SECRET_ANSWER_LENGTH)} characters.`,
        );
      return this.#providerResult(
        command.operationId,
        await this.#options.turns.answerInput({
          thread,
          checkoutRoot,
          requestId: command.requestId,
          response: command.secretAnswer,
          secret: true,
        }),
      );
    }
    const response =
      command.response === undefined
        ? undefined
        : await this.#options.evidence.read?.(command.response);
    if (response === undefined)
      return this.#failed(
        command.operationId,
        "unavailable",
        "Provider response evidence is unavailable.",
      );
    const workerRequests = this.#options.workerRequests;
    if (workerRequests?.names(thread.id, command.requestId) === true) {
      // The worker reads the answer as the person's own message, so only the
      // person gives one: a coordinator answers its worker by messaging it.
      if (initiator !== "user" || admissionCurrent?.() === false)
        return this.#failed(
          command.operationId,
          "unauthorized",
          "Only you, from a window or a device you paired, can answer this worker.",
        );
      const answered = await workerRequests.answer({
        windowId,
        threadId: thread.id,
        requestId: command.requestId,
        answer: response,
      });
      return answered.status === "refused"
        ? this.#failed(command.operationId, "unavailable", answered.message)
        : this.#providerResult(command.operationId, { state: "running" });
    }
    return this.#providerResult(
      command.operationId,
      await this.#options.turns.answerInput({
        thread,
        checkoutRoot,
        requestId: command.requestId,
        response,
        ...(initiator === "user" && admissionCurrent?.() !== false
          ? { byPerson: true as const }
          : {}),
      }),
    );
  }

  #providerResult(
    operationId: CodeOperationCommand["operationId"],
    turn: CodeOperationTurnResult,
  ): CodeOperationResult {
    return decodeCodeOperationResult({
      kind: "provider-turn-state",
      operationId,
      state: turn.state,
      ...(turn.evidence === undefined
        ? {}
        : { evidence: this.#options.evidence.put(turn.evidence) }),
      ...(turn.failure === undefined ? {} : { failure: turn.failure }),
      ...(turn.admission === undefined ? {} : { admission: turn.admission }),
      ...(turn.declineReason === undefined ? {} : { declineReason: turn.declineReason }),
    });
  }

  /** A terminal that is not running, with what the host decided about its Browser grant. */
  #terminalUnavailable(
    operationId: CodeOperationCommand["operationId"],
    terminalId: CodeTerminalId,
    browserGrant: TerminalBrowserGrantOutcome,
  ): CodeOperationResult {
    return decodeCodeOperationResult({
      kind: "terminal-state",
      operationId,
      terminalId,
      state: "unavailable",
      browserGrant,
    });
  }

  /**
   * The thread's resolved Strict value for a launch on Windows, which has no
   * Octant sandbox: a terminal, test or scaffold runs there unconfined outside
   * Strict and refuses under it. Elsewhere the launch keeps the confinement it
   * has at every setting, so nothing is passed.
   */
  #windowsStrict(thread: ThreadWithCheckout): { readonly strict?: boolean } {
    return process.platform === "win32"
      ? { strict: this.#options.threadStrict?.(thread) ?? true }
      : {};
  }

  #failed(
    operationId: CodeOperationCommand["operationId"],
    category:
      | "unavailable"
      | "unauthorized"
      | "unsupported"
      | "waiting"
      | "failed"
      | "invalid"
      | "stale"
      | "conflict",
    message: string,
    admission?: "refused",
  ): CodeOperationResult {
    return decodeCodeOperationResult({
      kind: "operation-failed",
      operationId,
      failure: { category, message },
      ...(admission === undefined ? {} : { admission }),
    });
  }

  /**
   * The delivery mark a start-provider-turn claims, checked against the
   * journaled run before anything journals: the run must belong to this
   * thread, have finished for good, and still owe its delivery — otherwise
   * the mark is a caller's story the journal does not back.
   */
  #refuseInvalidAgentRunDelivery(
    command: Extract<CodeOperationCommand, { readonly kind: "start-provider-turn" }>,
  ): CodeOperationResult | undefined {
    if (command.delivery?.kind !== "agent-result") return undefined;
    const validation = validateAgentResultDelivery({
      delivery: command.delivery,
      threadId: String(command.threadId),
      mode: THREAD_ROUTE.checkout,
      getById: (id) => this.#options.agentRuns?.getById(id),
    });
    if (validation.kind === "invalid")
      return this.#failed(command.operationId, "invalid", validation.detail);
    if (validation.runs.some((run) => run.resultDelivery !== undefined))
      return this.#failed(
        command.operationId,
        "invalid",
        "A named subagent run's result delivery already settled.",
      );
    return undefined;
  }

  /**
   * The side-task report mark a start-provider-turn claims, checked against
   * the journaled reports before anything journals: each named report must
   * still be owed to this thread — otherwise the mark is a caller's story the
   * journal does not back.
   */
  #refuseInvalidSideTaskReportDelivery(
    command: Extract<CodeOperationCommand, { readonly kind: "start-provider-turn" }>,
    windowId: WindowId,
  ): CodeOperationResult | undefined {
    const mark = command.delivery;
    if (mark?.kind !== "side-task-report") return undefined;
    // The host's delivery service is the only caller allowed to claim report
    // marks; a window's command naming owed ids would mint an unscheduled
    // delivery, so it is refused before the journal is even read.
    if (!isRoutineHostScope(windowId)) {
      return this.#failed(
        command.operationId,
        "unauthorized",
        "Only the host may deliver side-task reports into a thread.",
      );
    }
    const reports = this.#options.sideTaskReports;
    if (reports === undefined)
      return this.#failed(
        command.operationId,
        "unavailable",
        "Side-task reports are unavailable on this host.",
      );
    const byId = new Map(
      reports
        .reportsForParent(String(command.threadId))
        .map((entry) => [String(entry.report.reportId), entry]),
    );
    for (const reportId of new Set(mark.reportIds.map(String))) {
      const entry = byId.get(reportId);
      if (
        entry === undefined ||
        entry.report.parentMode !== THREAD_ROUTE.checkout ||
        entry.state !== "owed"
      ) {
        return this.#failed(
          command.operationId,
          "invalid",
          "A named side-task report is not owed to this thread.",
        );
      }
    }
    return undefined;
  }

  #agentResultDelivery(
    command: Extract<CodeOperationCommand, { readonly kind: "start-provider-turn" }>,
  ): CodeOperationResult | undefined {
    const mark = command.delivery;
    if (mark?.kind !== "agent-result") return undefined;
    const validation = validateAgentResultDelivery({
      delivery: mark,
      threadId: String(command.threadId),
      mode: THREAD_ROUTE.checkout,
      getById: (id) => this.#options.agentRuns?.getById(id),
    });
    if (validation.kind === "invalid")
      return this.#failed(command.operationId, "invalid", validation.detail);
    const history = this.#options.events.historyForThread(command.threadId);
    if (history.status !== "ok")
      return this.#failed(
        command.operationId,
        "unavailable",
        "Thread result delivery history must be rebuilt before another delivery can start.",
      );
    const starts = history.frames.flatMap((frame) =>
      frame.event.kind === "conversation-turn-started" &&
      frame.event.delivery?.kind === "agent-result"
        ? [{ operationId: frame.operationId, delivery: frame.event.delivery }]
        : [],
    );
    const covered = new Set(
      coveredAgentResultDeliveryMembers(
        mark,
        starts.map((start) => start.delivery),
      ).map((member) => String(member.runId)),
    );
    if (
      validation.runs.some(
        (run) => run.resultDelivery !== undefined && !covered.has(String(run.id)),
      )
    )
      return this.#failed(
        command.operationId,
        "invalid",
        "A named subagent run's result delivery already settled.",
      );
    const existing = starts.find(
      (start) => coveredAgentResultDeliveryMembers(mark, [start.delivery]).length > 0,
    );
    if (existing === undefined) {
      if (
        history.frames.some(
          (frame) =>
            String(frame.operationId) === String(command.operationId) &&
            frame.event.kind === "conversation-turn-started",
        )
      )
        return this.#failed(
          command.operationId,
          "invalid",
          "Provider turn identity does not match the requested child results.",
        );
      const active = new Set<string>();
      for (const frame of history.frames) {
        if (frame.event.kind === "conversation-turn-started") active.add(String(frame.operationId));
        else if (
          isTerminalSettlement(frame.event) ||
          (frame.event.kind === "operation-result" &&
            frame.event.result.kind === "operation-failed")
        )
          active.delete(String(frame.operationId));
      }
      if (active.size > 0)
        return this.#failed(
          command.operationId,
          "waiting",
          "The parent already has an active turn.",
        );
      return undefined;
    }
    // Retrying the original operation must retain Code's launch/settlement
    // recovery. A newly composed batch only needs the prior admission receipt.
    if (
      String(existing.operationId) === String(command.operationId) &&
      JSON.stringify(existing.delivery) === JSON.stringify(mark)
    )
      return undefined;
    const recordedResult = history.frames.findLast(
      (frame) =>
        String(frame.operationId) === String(existing.operationId) &&
        frame.event.kind === "operation-result",
    );
    const state =
      recordedResult?.event.kind === "operation-result" &&
      recordedResult.event.result.kind === "provider-turn-state"
        ? recordedResult.event.result.state
        : "waiting";
    return decodeCodeOperationResult({
      kind: "provider-turn-state",
      operationId: existing.operationId,
      state,
      delivery: existing.delivery,
    });
  }

  /**
   * Helpers' questions a start-provider-turn wakes the thread for (and any
   * retired remote-result mark): only the host delivers them, a turn already
   * carrying the mark answers a retry, an active turn holds the parent busy,
   * and an item no longer owed to this thread is refused before anything
   * journals.
   */
  #hostOnlyDelivery(
    command: Extract<CodeOperationCommand, { readonly kind: "start-provider-turn" }>,
    windowId: WindowId,
  ): CodeOperationResult | undefined {
    const delivery = hostOnlyDelivery(command.delivery, String(command.threadId), {
      helperQuestions: this.#options.helperQuestions,
    });
    if (delivery === undefined) return undefined;
    if (!isRoutineHostScope(windowId)) {
      return this.#failed(
        command.operationId,
        "unauthorized",
        `Only the host may deliver a ${delivery.noun} into a thread.`,
      );
    }
    const history = this.#options.events.historyForThread(command.threadId);
    if (history.status !== "ok")
      return this.#failed(
        command.operationId,
        "unavailable",
        "Thread delivery history must be rebuilt before another delivery can start.",
      );
    const existing = history.frames.find(
      (frame) =>
        frame.event.kind === "conversation-turn-started" &&
        markCarries(frame.event.delivery, delivery),
    );
    if (existing === undefined) {
      if (!delivery.owed())
        return this.#failed(
          command.operationId,
          "invalid",
          `A named ${delivery.noun} is not owed to this thread.`,
        );
      if (
        history.frames.some(
          (frame) =>
            String(frame.operationId) === String(command.operationId) &&
            frame.event.kind === "conversation-turn-started",
        )
      )
        return this.#failed(
          command.operationId,
          "invalid",
          "Provider turn identity does not match the requested delivery.",
        );
      const latestStart = history.frames.findLast(
        (frame) => frame.event.kind === "conversation-turn-started",
      );
      if (
        latestStart !== undefined &&
        !history.frames.some(
          (frame) =>
            String(frame.operationId) === String(latestStart.operationId) &&
            (isTerminalSettlement(frame.event) ||
              (frame.event.kind === "operation-result" &&
                frame.event.result.kind === "operation-failed")),
        )
      )
        return this.#failed(
          command.operationId,
          "waiting",
          "The parent already has an active turn.",
        );
      // Read again here, after the checkpoint's wait too: a Done mark the
      // person set meanwhile holds the result, where admitting it would
      // reopen the thread.
      if (this.#options.authority.readThread(command.threadId)?.completedAt !== undefined)
        return this.#failed(
          command.operationId,
          "waiting",
          `This thread is marked Done. Reopen it to receive the ${delivery.noun}.`,
        );
      return undefined;
    }
    // Retrying the original operation keeps Code's launch and settlement recovery.
    if (String(existing.operationId) === String(command.operationId)) return undefined;
    const recordedResult = history.frames.findLast(
      (frame) =>
        String(frame.operationId) === String(existing.operationId) &&
        frame.event.kind === "operation-result",
    );
    return decodeCodeOperationResult({
      kind: "provider-turn-state",
      operationId: existing.operationId,
      state:
        recordedResult?.event.kind === "operation-result" &&
        recordedResult.event.result.kind === "provider-turn-state"
          ? recordedResult.event.result.state
          : "waiting",
      ...(existing.event.kind === "conversation-turn-started" &&
      existing.event.delivery !== undefined
        ? { delivery: existing.event.delivery }
        : {}),
    });
  }

  /** Marks the thread before a turn carrying reports is journaled; see `SideTaskReportAdmission`. */
  #markSideTaskReports(
    command: Extract<CodeOperationCommand, { readonly kind: "start-provider-turn" }>,
  ): boolean {
    const mark = command.delivery;
    if (mark?.kind !== "side-task-report") return true;
    const admission = this.#options.sideTaskReports;
    if (admission === undefined) return false;
    const named = new Set(mark.reportIds.map(String));
    return admission.recordIngestion(
      String(command.threadId),
      admission
        .reportsForParent(String(command.threadId))
        .filter((entry) => named.has(String(entry.report.reportId))),
    );
  }

  /**
   * The side-task report delivery a start-provider-turn claims, checked
   * against the journaled reports and the thread's own conversation turns: a
   * turn already carrying the mark answers a retried operation, an active
   * turn holds the parent busy, and a mark the journal cannot back is
   * refused before anything journals.
   */
  #sideTaskReportDelivery(
    command: Extract<CodeOperationCommand, { readonly kind: "start-provider-turn" }>,
    windowId: WindowId,
  ): CodeOperationResult | undefined {
    const mark = command.delivery;
    if (mark?.kind !== "side-task-report") return undefined;
    // Only the host's own delivery service may claim report marks: a window's
    // turn command naming owed report ids would mint a delivery the journal
    // never scheduled, so the claim is refused before anything is read.
    if (!isRoutineHostScope(windowId)) {
      return this.#failed(
        command.operationId,
        "unauthorized",
        "Only the host may deliver side-task reports into a thread.",
      );
    }
    const reports = this.#options.sideTaskReports;
    if (reports === undefined)
      return this.#failed(
        command.operationId,
        "unavailable",
        "Side-task reports are unavailable on this host.",
      );
    const history = this.#options.events.historyForThread(command.threadId);
    if (history.status !== "ok")
      return this.#failed(
        command.operationId,
        "unavailable",
        "Thread side-task report delivery history must be rebuilt before another delivery can start.",
      );
    const starts = history.frames.flatMap((frame) =>
      frame.event.kind === "conversation-turn-started" &&
      frame.event.delivery?.kind === "side-task-report"
        ? [{ operationId: frame.operationId, delivery: frame.event.delivery }]
        : [],
    );
    const markCovers = (
      delivery: Extract<ThreadDeliveryMark, { readonly kind: "side-task-report" }>,
      reportId: string,
    ) => delivery.reportIds.some((id) => String(id) === reportId);
    const existing = starts.find((start) =>
      mark.reportIds.every((reportId) => markCovers(start.delivery, String(reportId))),
    );
    if (existing === undefined) {
      // No earlier turn covers this batch, so every named report must still
      // be owed: a mark the journal cannot back is a caller's story.
      const byId = new Map(
        reports
          .reportsForParent(String(command.threadId))
          .map((entry) => [String(entry.report.reportId), entry]),
      );
      const requested = new Set<string>();
      for (const reportId of mark.reportIds) {
        const key = String(reportId);
        if (requested.has(key)) continue;
        requested.add(key);
        const entry = byId.get(key);
        if (
          entry === undefined ||
          entry.report.parentMode !== THREAD_ROUTE.checkout ||
          entry.state !== "owed"
        ) {
          return this.#failed(
            command.operationId,
            "invalid",
            "A named side-task report is not owed to this thread.",
          );
        }
      }
      if (
        history.frames.some(
          (frame) =>
            String(frame.operationId) === String(command.operationId) &&
            frame.event.kind === "conversation-turn-started",
        )
      )
        return this.#failed(
          command.operationId,
          "invalid",
          "Provider turn identity does not match the requested side-task reports.",
        );
      // Only the latest turn can still hold the thread. A turn that stopped at
      // a rate limit stays `waiting` in the journal for good, so counting
      // every start held reports back long after a newer turn had finished.
      const latestStart = history.frames.findLast(
        (frame) => frame.event.kind === "conversation-turn-started",
      );
      if (
        latestStart !== undefined &&
        !history.frames.some(
          (frame) =>
            String(frame.operationId) === String(latestStart.operationId) &&
            (isTerminalSettlement(frame.event) ||
              (frame.event.kind === "operation-result" &&
                frame.event.result.kind === "operation-failed")),
        )
      )
        return this.#failed(
          command.operationId,
          "waiting",
          "The parent already has an active turn.",
        );
      return undefined;
    }
    // Retrying the original operation must retain Code's launch/settlement
    // recovery. A newly composed batch only needs the prior admission receipt.
    if (
      String(existing.operationId) === String(command.operationId) &&
      JSON.stringify(existing.delivery) === JSON.stringify(mark)
    )
      return undefined;
    const recordedResult = history.frames.findLast(
      (frame) =>
        String(frame.operationId) === String(existing.operationId) &&
        frame.event.kind === "operation-result",
    );
    const state =
      recordedResult?.event.kind === "operation-result" &&
      recordedResult.event.result.kind === "provider-turn-state"
        ? recordedResult.event.result.state
        : "waiting";
    return decodeCodeOperationResult({
      kind: "provider-turn-state",
      operationId: existing.operationId,
      state,
      delivery: existing.delivery,
    });
  }
}

/**
 * The images a turn's durable start recorded, in the order it recorded them.
 */
function recordedTurnAttachments(
  frames: ReadonlyArray<CodeOperationEventFrame>,
): ReadonlyArray<CheckoutAttachmentReference> {
  for (const frame of frames) {
    if (frame.event.kind === "conversation-turn-started") return frame.event.attachments ?? [];
  }
  return [];
}

function recordedTurnAccessPosture(
  frames: ReadonlyArray<CodeOperationEventFrame>,
): ThreadWithCheckout["executionPolicy"] | undefined {
  for (const frame of frames) {
    if (frame.event.kind === "conversation-turn-started") return frame.event.executionPolicy;
  }
  return undefined;
}

/**
 * The posture this provider turn runs under. A recorded start is the requested
 * ceiling so recovery cannot widen a turn that already ran narrower — and a
 * later lower thread grant still clamps it, so a crashed Full-access turn
 * cannot resume after the user has taken that grant away. Otherwise the
 * composer intent is clamped to the thread: the host never grants more than
 * the thread already allows.
 *
 * The one exception is a routine's turn the dispatcher starts at the level the
 * routine was given (`routineRun`, which the wire command cannot carry): it
 * runs at that level, above or below the thread's, since the routine's level
 * is its own grant. Plan still wins: a run in a Plan thread is a Plan turn,
 * as a message the person queued there would be.
 */
function turnAccessPosture(
  thread: ThreadWithCheckout,
  command: Extract<CodeOperationCommand, { readonly kind: "start-provider-turn" }>,
  recorded: ThreadWithCheckout["executionPolicy"] | undefined,
  coordinator: boolean,
  strict: () => boolean,
  routineRun: AutomationRunReference | undefined,
): ThreadWithCheckout["executionPolicy"] {
  const requested = recorded ?? command.executionPolicy;
  const posture =
    routineTurnAtItsLevel(thread, command, routineRun) && requested !== undefined
      ? requested
      : clampTurnAccessPosture({
          thread: thread.executionPolicy,
          ...(requested === undefined ? {} : { requested }),
        });
  // Under Strict a coordinator reads and its workers write: its turns run
  // under Plan's read-only gate, whatever level the person gave the thread.
  // Outside Strict its turns run at that level, like any thread's.
  return coordinator ? coordinatorTurnPosture(posture, strict()) : posture;
}

/** Whether a routine run's turn runs at the level its routine was given (Plan aside). */
function routineTurnAtItsLevel(
  thread: ThreadWithCheckout,
  command: Extract<CodeOperationCommand, { readonly kind: "start-provider-turn" }>,
  routineRun: AutomationRunReference | undefined,
): boolean {
  return (
    routineRun !== undefined &&
    command.executionPolicy !== undefined &&
    thread.executionPolicy !== "plan"
  );
}

/**
 * The Auto a routine run's turn takes in place of its thread's: the routine's
 * own when it runs at its level, since Auto and Ask first share a posture.
 */
function routineTurnAutoApprove(
  thread: ThreadWithCheckout,
  command: Extract<CodeOperationCommand, { readonly kind: "start-provider-turn" }>,
  routineRun: CodeRoutineRun | undefined,
): boolean | undefined {
  return routineTurnAtItsLevel(thread, command, routineRun)
    ? routineRun?.autoApprove === true
    : undefined;
}

/**
 * The Auto a provider turn takes in place of its thread's, if any. A recorded
 * start that ran without Auto, or a usage-limit continuation of such a turn,
 * stays without it: a recovered or continued turn never gains Auto its start
 * did not have. A turn that had Auto keeps it only while the thread (or the
 * routine starting it) still grants it.
 */
function turnAutoApprove(
  thread: ThreadWithCheckout,
  command: Extract<CodeOperationCommand, { readonly kind: "start-provider-turn" }>,
  routineRun: CodeRoutineRun | undefined,
  withoutAuto: boolean,
): boolean | undefined {
  if (withoutAuto) return false;
  return routineTurnAutoApprove(thread, command, routineRun);
}

/**
 * The Auto fact a turn's start journals, only for a turn held apart from its
 * thread: one whose level (before a Strict coordinator's Plan) or Auto
 * differs from the thread's own at its start (a level chosen for one message,
 * a routine's own level or Auto), or a recovery or usage-limit continuation of
 * a held turn. A window that sends the thread's own level clamps to it and is
 * not held. A usage-limit resume reads the fact: a held turn's continuation
 * keeps what was chosen for it, and any other follows its thread, as the next
 * turn would.
 */
function heldTurnAutoApprove(
  thread: ThreadWithCheckout,
  ownLevel: ThreadWithCheckout["executionPolicy"],
  turnThread: ThreadWithCheckout,
  continuesHeld: boolean,
): { readonly autoApprove?: boolean } {
  const turnAuto = turnThread.autoApprove === true;
  const held =
    continuesHeld ||
    ownLevel !== thread.executionPolicy ||
    turnAuto !== (thread.autoApprove === true);
  return held ? { autoApprove: turnAuto } : {};
}

function recordedTurnAutoApprove(
  frames: ReadonlyArray<CodeOperationEventFrame>,
): boolean | undefined {
  for (const frame of frames) {
    if (frame.event.kind === "conversation-turn-started") return frame.event.autoApprove;
  }
  return undefined;
}

function threadForTurn(
  thread: ThreadWithCheckout,
  executionPolicy: ThreadWithCheckout["executionPolicy"],
  autoApprove?: boolean,
): ThreadWithCheckout {
  const sameAuto = autoApprove === undefined || (thread.autoApprove === true) === autoApprove;
  if (thread.executionPolicy === executionPolicy && sameAuto) return thread;
  return {
    ...thread,
    executionPolicy,
    ...(sameAuto || autoApprove === undefined ? {} : { autoApprove }),
  };
}

function sameConversationStart(
  event: Extract<CodeOperationEvent, { readonly kind: "conversation-turn-started" }>,
  command: Extract<CodeOperationCommand, { readonly kind: "start-provider-turn" }>,
  thread: ThreadWithCheckout,
): boolean {
  return (
    event.providerInstanceId === thread.providerInstanceId &&
    event.modelId === thread.modelId &&
    event.sessionId === command.sessionId &&
    (event.toolCatalogHandoff === true) === (command.toolCatalogHandoff === true) &&
    (event.freshContext === true) === (command.freshContext === true) &&
    (event.checkoutId === undefined || event.checkoutId === command.checkoutId) &&
    event.prompt.contentId === command.prompt.contentId &&
    event.prompt.digest === command.prompt.digest &&
    event.prompt.byteLength === command.prompt.byteLength &&
    JSON.stringify(event.extensionSelections ?? []) ===
      JSON.stringify(command.extensionSelections ?? []) &&
    JSON.stringify(event.reviewFindingReferences ?? []) ===
      JSON.stringify(command.reviewFindingReferences ?? []) &&
    JSON.stringify(event.delivery ?? null) === JSON.stringify(command.delivery ?? null)
  );
}

/**
 * A cached `running` provider-turn result is stale when the journal has no
 * durable launch/stream evidence after conversation-turn-started. Returning
 * that cached result would leave the thread permanently idle after a crash
 * between the operation-result append and RuntimeTurnController.launch.
 * `conversation-turn-changed-files` is settlement evidence: the turn had
 * already begun to settle, so a crash before the terminal state must not
 * launch it again. That case pages the journal and journals interrupted.
 */
function isStaleRunningProviderTurn(
  result: CodeOperationResult,
  frames: ReadonlyArray<CodeOperationEventFrame>,
): boolean {
  if (result.kind !== "provider-turn-state" || result.state !== "running") return false;
  return !frames.some((frame) => isDurableProviderLaunchEvidence(frame.event));
}

function isTerminalSettlement(event: CodeOperationEvent): boolean {
  if (event.kind === "operation-state")
    return event.state !== "running" && event.state !== "waiting";
  if (event.kind === "operation-result" && event.result.kind === "provider-turn-state")
    return event.result.state !== "running" && event.result.state !== "waiting";
  return false;
}

function isDurableProviderLaunchEvidence(event: CodeOperationEvent): boolean {
  switch (event.kind) {
    case "provider-content":
    case "tool-activity":
    case "approval-requested":
    case "input-requested":
    case "file-change":
    case "diff":
    case "task-progress":
    case "task-list":
    case "usage":
    case "child-activity":
    case "conversation-turn-changed-files":
      return true;
    case "operation-result":
      return (
        event.result.kind === "provider-turn-state" &&
        event.result.state !== "running" &&
        event.result.state !== "waiting"
      );
    default:
      return false;
  }
}

function evidenceReferences(event: CodeOperationEvent): readonly CodeEvidenceReference[] {
  switch (event.kind) {
    case "conversation-turn-review-preview":
      return event.preview.capture === undefined ? [] : [event.preview.capture.diff];
    case "conversation-turn-started":
      return [event.prompt];
    case "provider-content":
    case "terminal-output":
    case "diff":
      return [event.content];
    // The plan an agent asks to carry out: the card shows it before the
    // person approves it.
    case "approval-requested":
      return event.levelChange?.plan === undefined ? [] : [event.levelChange.plan];
    case "context-handoff-attached":
      return event.reason === "fork-native-session" ||
        event.reason === "rewind-native-session" ||
        event.reason === "account-move-native-session"
        ? []
        : [event.content];
    case "fork-context-merged":
      return [event.content];
    case "operation-result":
      return resultEvidenceReferences(event.result);
    default:
      return [];
  }
}

function resultEvidenceReferences(result: CodeOperationResult): readonly CodeEvidenceReference[] {
  switch (result.kind) {
    case "git-observed":
    case "git-hunks":
      return [result.diff];
    case "run-reviewed":
      return result.reviewScope === undefined ? [] : [result.outcome.diff];
    case "pull-request-review":
      return result.state === "observed" ? [result.description, result.diff] : [];
    case "terminal-state":
      return result.transcript === undefined ? [] : [result.transcript];
    case "repository-test-state":
    case "provider-turn-state":
      return result.evidence === undefined ? [] : [result.evidence];
    default:
      return [];
  }
}

function operationFor(kind: CodeOperationCommand["kind"]): CodeOperation {
  switch (kind) {
    // Local review journals annotations, not checkout effects or execution grants.
    case "prepare-review-target":
    case "observe-turn-review":
    case "list-review-findings":
    case "prepare-review-correction":
    case "create-review-finding":
    case "update-review-finding":
    case "observe-git":
    case "observe-pull-request":
    case "start-provider-turn":
    case "answer-provider-input":
    case "answer-provider-approval":
    case "cancel-provider-turn":
    case "force-stop-provider-turn":
    case "attach-terminal":
      return "read";
    case "start-terminal":
    case "write-terminal":
    case "resize-terminal":
    case "stop-terminal":
      return "terminal";
    // Switching a grant off only narrows what a shell can reach, so it is a
    // read under every posture and for every caller.
    case "revoke-terminal-browser-grant":
      return "read";
    case "run-repository-test":
    case "cancel-repository-test":
      return "test";
    // A scaffold runs a generator that writes a directory of files. It is a
    // shell command with a narrower surface, not a new kind of authority.
    case "run-scaffold":
      return "terminal";
    case "prepare-git-hunks":
      return "read";
    case "stage-git-hunks":
    case "stage-git":
      return "stage";
    case "unstage-git-hunks":
    case "unstage-git":
      return "unstage";
    // Drafting reads the checkout's own diff and writes a sentence. It
    // changes nothing, so it is an ordinary read.
    case "draft-git-text":
      return "read";
    case "reverse-git-hunks":
    case "discard-git-changes":
      return "discard";
    case "restore-git-checkpoint":
    case THREAD_COMMAND.checkout.rewind:
      return "restore-checkpoint";
    case "preview-code-rewind":
    case "review-run":
      return "read";
    case "merge-run":
      return "merge-run";
    case "commit-git":
      return "commit";
    // Switching branches rewrites the checkout like a commit writes to the
    // repository: a Git effect that Plan never performs and every gated
    // posture prompts on.
    case "switch-git-branch":
    case "create-git-branch":
      return "commit";
    // A pull moves the branch and rewrites files like a commit or a switch;
    // Plan never performs it.
    case "pull-git":
      return "commit";
    case "push-git":
      return "push";
    case "create-pull-request":
      return "create-pr";
    case "update-pull-request":
    case "comment-pull-request":
    case "merge-pull-request":
      return "update-pr";
    default:
      return "edit";
  }
}

function pushRefusalText(reason: PushBranchRefusal): string {
  switch (reason) {
    case "not-own-branch":
      return "A thread pushes only its own branch. This branch is not this thread's, so nothing was pushed.";
    case "needs-the-persons-request":
      return "A force-push needs the person's approval for this one act unless this Project lets agents replace their own branch, and a push to the default branch needs it unless this Project allows that. Full access covers neither, so nothing was pushed.";
    case "lease-missing":
      return "A force-with-lease must name the remote head it replaces, so nothing was pushed.";
  }
}

function operationApprovalEffect(command: CodeOperationCommand): CodeApprovalEffect {
  return { kind: "operation", command } as CodeApprovalEffect;
}

function pullRequestState(
  operationId: CodeOperationCommand["operationId"],
  state: "created" | "existing",
  pr: CodeOperationPullRequestIdentity,
  draft: boolean | undefined,
  opener?: CodeOperationInitiator,
): CodeOperationResult {
  return decodeCodeOperationResult({
    kind: "pull-request-state",
    operationId,
    state,
    ...(opener === undefined ? {} : { openedBy: opener === "user" ? "person" : "agent" }),
    number: pr.number,
    url: pr.url,
    headRepository: pr.headOwner,
    headBranch: pr.headBranch,
    baseRepository: pr.baseRepository,
    baseBranch: pr.baseBranch,
    ...(draft === undefined ? {} : { draft }),
    ...(pr.pullRequestNodeId === undefined ? {} : { pullRequestNodeId: pr.pullRequestNodeId }),
    ...(pr.baseRepositoryNodeId === undefined
      ? {}
      : { baseRepositoryNodeId: pr.baseRepositoryNodeId }),
  });
}

/** Who asked for a pull-request write, for the GitLab path to refuse what it does not serve. */
interface GitlabPullRequestCaller {
  readonly windowId: WindowId;
  readonly checkout: CodeCheckoutIdentity;
  readonly personActor: EventActor | undefined;
}

const GITLAB_MERGE_REQUESTS_UNAVAILABLE =
  "GitLab merge requests are not available on this host. Nothing reached GitLab.";
const GITLAB_ON_PAIRED_DEVICE =
  "This GitLab thread operation is unavailable on a paired device. Nothing reached GitLab.";
const GITLAB_ON_SERVER =
  "GitLab merge requests in a Project on a server are not available in Octant yet. Nothing reached GitLab.";
const GITLAB_LINKED_CHECKOUT =
  "On GitLab, Octant acts only on the merge request of the thread's own checkout. Nothing reached GitLab.";
const GITLAB_MERGE_THROUGH_TOOL =
  "On GitLab, an agent merges with octant_pull_request's merge, which takes GitLab's own path. Nothing reached GitLab.";
const GITLAB_QUICK_ACTION =
  "A line that starts with / would run a GitLab quick action. Octant does not send it: indent the line or put it in a code block. Nothing reached GitLab.";
const UNOBSERVED = { status: "unobserved" } as const;
const GITLAB_LABELS =
  "Labels on GitLab merge requests are not available in Octant yet. Nothing reached GitLab.";
const PULL_REQUEST_UNREAD =
  "Octant could not read the pull request on GitHub, so it stopped there. Check that GitHub can be reached and that its access is signed in, then try again.";
const MERGE_REQUEST_UNREAD =
  "Octant could not read the merge request on GitLab, so it stopped there. Check that GitLab can be reached and that its access is signed in, then try again.";
const COMMENT_NOT_CONFIRMED_ON_GITHUB =
  "GitHub did not confirm the comment, so it may already be posted. Look at the pull request before sending it again.";
const COMMENT_NOT_CONFIRMED_ON_GITLAB =
  "GitLab did not confirm the comment, so it may already be posted. Look at the merge request before sending it again.";
const LABELS_NOT_SEEN =
  "The change to the title, description or draft state is on GitHub, but Octant could not confirm the labels. Check that the repository has them and that GitHub can be reached, then change only the labels.";
const GITLAB_CREATE_UNOBSERVED =
  "GitLab took the merge request, but Octant could not find it again. Look for it on GitLab before opening another.";

/**
 * The claim a comment's authorization makes, which GitLab's authority holds
 * again: an approval was the person's answer to this post, a standing one is
 * the Project's choice, and Full access is the level.
 */
function gitlabCommentClaim(
  authorization: Extract<
    CodeOperationCommand,
    { readonly kind: "comment-pull-request" }
  >["authorization"],
): GitlabCommentClaim {
  return authorization.kind === "approved"
    ? "asked"
    : authorization.kind === "standing"
      ? "project-choice"
      : "full-access";
}

/** An update's writes, in GitHub's order. */
function gitlabUpdateWrites(
  command: Extract<CodeOperationCommand, { readonly kind: "update-pull-request" }>,
  number: number,
): ReadonlyArray<GitlabAgentWrite> {
  return [
    ...(command.state === undefined
      ? []
      : [{ kind: "state" as const, number, state: command.state }]),
    ...(command.title === undefined && command.body === undefined
      ? []
      : [
          {
            kind: "edit" as const,
            number,
            ...(command.title === undefined ? {} : { title: command.title }),
            ...(command.body === undefined ? {} : { body: command.body }),
          },
        ]),
    ...(command.draft === undefined
      ? []
      : [{ kind: "draft" as const, number, draft: command.draft }]),
  ];
}

/**
 * A GitLab merge request's state frame. It says `forge: "gitlab"`, so the
 * readers that take every such frame for a GitHub pull request skip it; the
 * repository fields hold the Project's GitLab path.
 */
function gitlabPullRequestState(
  operationId: CodeOperationCommand["operationId"],
  state: "created" | "existing",
  merge: {
    readonly number: number;
    readonly url: string;
    readonly path: string;
    readonly headBranch: string;
    readonly baseBranch: string;
    readonly draft?: boolean;
  },
): CodeOperationResult {
  return decodeCodeOperationResult({
    kind: "pull-request-state",
    operationId,
    state,
    number: merge.number,
    url: merge.url,
    headRepository: merge.path,
    headBranch: merge.headBranch,
    baseRepository: merge.path,
    baseBranch: merge.baseBranch,
    ...(merge.draft === undefined ? {} : { draft: merge.draft }),
    forge: "gitlab",
  });
}

function isSelectedHunkCommand(command: CodeOperationCommand): boolean {
  return (
    command.kind === "prepare-git-hunks" ||
    command.kind === "stage-git-hunks" ||
    command.kind === "unstage-git-hunks" ||
    command.kind === "reverse-git-hunks"
  );
}
