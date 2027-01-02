import { askedInWindow } from "../threadModelRule";
import type { CoordinatorScopeOrigin } from "@octant/contracts/code-operation-events";
import { THREAD_STOP_MESSAGES } from "@octant/contracts/thread-responses";
import {
  THREAD_ROUTE,
  THREAD_NAVIGATION_TOPIC,
  THREAD_COMMAND,
  THREAD_PROTOCOL,
} from "@octant/contracts/thread-protocol";
import {
  acquireGithubLaunch,
  githubLaunchFailure,
  projectGithubLaunch,
} from "../github/projectGithubLaunch";
import { threadMoveHeld } from "../persistence/threadMoveOwnership";
import type { NativePromptPrediction } from "../followUps/nativePromptPrediction";
import type {
  ConnectorAppCapture,
  ConnectorAppKeeper,
} from "../persistence/threadConnectorAppStore";
import type { ProviderServerPlacement, ProviderRuntimeScratch } from "@octant/provider-sdk/driver";
import { strictKeptForLaunch } from "../strictResolution";
import { sanitizeLoopNoticeToolName, type StalledTurnScope } from "../providers/turnBudget";
import type { OctantInstructionsBlock } from "../octantInstructions/octantInstructionsStore";
import type { ReviewFlowsBlock } from "../reviewFlows/reviewFlowsBlock";
import type { DesignSystemTurnContext } from "../designSystems/designSystemContext";
import type {
  ReadRepositoryInstructions,
  ServerInstructionFiles,
} from "../harness/repositoryInstructionFiles";
import { isNativeHarnessDriverKind } from "@octant/domain/provider-policy";
import { approvalRequestText } from "../providers/approvalRequestText";
import type { RestartCutOffNotes } from "../providers/restartCutOffTasks";
import type {
  CodeCutOffOperationSettlement,
  CodeOperationObservation,
  CodeOperationOwnership,
} from "./codeOperationObservation";
import { withHandoverSummary } from "../agentRun/conversationHandoff";
import { projectExtraFolderRoots, validateQuestionnaireAnswer } from "@octant/domain";
import { approvedWorkingFolderRoot } from "../approvedWorkingFolders";
import {
  MAX_PROVIDER_ATTACHMENTS,
  personalSignInRefusals,
  type ProviderModelId,
} from "@octant/contracts";
import type { AccountSessionCarrier } from "../providers/accountSessionCarry";
import type {
  CodeProviderFileReviewCall,
  CodeProviderFileReviewResult,
} from "@octant/contracts/code-provider-file-review";
import type {
  CodeChangesSinceMessageQuery,
  CodeChangesSinceMessageResult,
} from "@octant/contracts/code-changes-since-message";
import { createCodeProviderFileReview } from "./codeProviderFileReview";
import type {
  ConversationInputReceipt,
  ConversationInputPurpose,
  ConversationInputPolicy,
} from "@octant/contracts/conversation-inputs";
import type { ConversationInputTransfer } from "../attachments/conversationInputTransfer";
import {
  CONNECTOR_HISTORY_HANDOFF_REFUSAL,
  CONNECTOR_MENTION_RETENTION_REFUSAL,
  prepareConnectorHistoryHandoff,
  retainMentionedConnectorHistory,
  type ConnectorHistoryHandoffSource,
  type ConnectorHistoryHandoffTarget,
  type ConnectorHistoryPolicy,
} from "../extensions/connectorHistoryHandoff";
import { conversationInputReceiptBlock } from "../attachments/conversationInputs";
import type { ProviderAttachmentInput, ProviderInstance } from "@octant/contracts";
import { type Questionnaire } from "@octant/contracts";
import { isBrowserUseSelection } from "@octant/plugin-host/browser-use";
import {
  checkoutWriters,
  CheckoutTurnOwnership,
  turnFoldersOverlap,
} from "./checkoutTurnOwnership";
import { CheckoutTurnReviewCaptureScheduler } from "./checkoutTurnReviewCaptureScheduler";
import { boundReviewText } from "./codeReviewComparison";
import type { ExternalLinkedWorktreeDiscoveryResult } from "./externalLinkedWorktreeDiscovery";
import type { ExternalLinkedWorktreeStore } from "./externalLinkedWorktreeStore";
import {
  findMergedListedSession,
  listMergedNativeSessionsPage,
  type MergedListedSessionMatch,
  type NativeSessionScanTarget,
  type NativeSessionTargetLister,
} from "./nativeSessionMerge";
import { DEFAULT_MAX_GIT_DIFF_BYTES } from "./gitObservationPort";
import { createHash } from "node:crypto";
import { basename, dirname, isAbsolute, relative, sep } from "node:path";
import {
  type AgentRun,
  type AgentRunId,
  CodeApprovalId,
  ToolApprovalId,
  MAX_CODE_OPERATION_FAILURE_MESSAGE_BYTES,
  MAX_CODE_OPERATION_SUMMARY_BYTES,
  MAX_CODE_OPERATION_TEXT_BYTES,
  DEFAULT_THREAD_TOOL_STEPS_PER_TURN,
  decodeCodeOperationApprovalRequest,
  decodeCodeOperationApprovalConfirmation,
  decodeCodeCheckoutId,
  decodeCodeCheckoutHead,
  decodeCodeOperationCommand,
  decodeCheckoutTurnReviewCapture,
  decodeCodeOperationId,
  decodeThreadId,
  type ThreadId,
  decodeCodeEvidenceBatchResponse,
  decodeCodeRelativePath,
  decodeHarnessRetryNotice,
  decodeCodeReviewFindingId,
  decodeProviderSessionId,
  decodeCodeNativeSessionId,
  type AdoptCodeNativeSessionResult,
  type CodeNativeSessionId,
  type CodeNativeSessions,
  type CodeNativeSessionsBefore,
  type FirstRunSession,
  type FirstRunSessionAccount,
  type FirstRunSessionList,
  type ImportCodeNativeSessionResult,
  type ImportFirstRunSessions,
  type ImportFirstRunSessionsResult,
  type ListFirstRunSessions,
  MAX_CHECKOUT_THREAD_TITLE_LENGTH,
  type CodeCheckoutId,
  type CodeCheckoutIdentity,
  type AppleActionRequest,
  type AppleSimulatorRequest,
  type AndroidEmulatorRequest,
  type CodeOperationCommand,
  type CodeOperationFailure,
  type CheckoutConversationPage,
  type CheckoutTurnReviewCapture,
  type CheckoutTurnChangedFiles,
  type CodeRelativePath,
  MAX_CHECKOUT_TURN_CHANGED_PATHS,
  type CheckoutTurnReviewPreview,
  type CheckoutConversationTurnStepsRequest,
  type CheckoutConversationWindowRequest,
  type CodeForkMergeBackOutcome,
  type ProviderSessionId,
  type ContextCompactionExecutor,
  type CodeEvidenceBatchRequest,
  type CodeEvidenceBatchResponse,
  type CodeOperationApprovalReceipt,
  type CodeOperationApprovalRequest,
  type CodeOperationApprovalChallenge,
  type CodeOperationApprovalConfirmation,
  type CodeEvidenceContentId,
  type CodeEvidenceReference,
  type CodeOperationEvent,
  type HarnessRetryNotice,
  type CodeOperationEventFrame,
  type CodeOperationId,
  type CheckoutRuntimeWork,
  type CheckoutRuntimeWorkId,
  type CodeOperationResult,
  type ThreadWithCheckout,
  type AutoReviewer,
  type ShieldDecision,
  type ComputerUseDestinationSelection,
  type CodeMergeStandingSource,
  type AutomationRunReference,
  type EventActor,
  type PendingRequest,
  type ProviderCapabilities,
  type ProviderNativeSetup,
  type ProviderRuntimeEvent,
  type ProviderInstanceId,
  type ProviderResumeCursor,
  type ProviderProbeResult,
  type WindowId,
  type ProviderExecutionPolicy,
  type Project,
  type LinkedIssueRef,
  decodeCheckoutThreadFailure,
  MAX_THREAD_TASKS_PER_TURN,
  MAX_QUESTION_OPTIONS,
} from "@octant/contracts";
import { shieldCallFromProviderRequest } from "@octant/domain/shield-judge-policy";
import type { ShieldReviewPort } from "../shield/octantShield";
import { Effect } from "effect";
import type { GithubProfileRef } from "@octant/contracts";
import type { ProjectGithubAccounts } from "../github/projectGithubAccounts";
import {
  DEFAULT_PROVIDER_OWN_CHANNELS,
  providerSwitchesApply,
  withProviderOwnChannels,
} from "../providers/providerOwnChannels";
import type {
  ProviderAcquireInput,
  ProviderConnection,
  ProviderDriver,
  ProviderSessionResume,
  ProviderWakeupSchedule,
} from "@octant/provider-sdk/driver";
import type { Journal } from "../persistence/journal";
import type { SideTaskReportAdmission } from "../sideTasks/sideTaskReports";
import type { HelperQuestionAdmission } from "../agentRun/hostOnlyDelivery";
import type { OutlivingSessions } from "../providers/outlivingSessions";
import { ProviderRequestWait } from "./providerRequestWait";
import type { PullRequestLinkReader, PullRequestLinkRecorder } from "./pullRequestLinkService";
import type { ContinuationWithheld, WorktreeMoveAnswer } from "./agentWorktreeMove";
import { createForgeRouter, type ForgeRouter } from "../forges/forgeRouter";
import { createGithubForgeBridge } from "../forges/githubForgeBridge";
import { GitMutationPort, type GitTreeSnapshot } from "./gitMutationPort";
import {
  GitObservationPort,
  type GitObservationResult,
  type GitScopedDiffResult,
} from "./gitObservationPort";
import { GitService } from "./gitService";
import {
  readPullRequestTemplate,
  templateBaseRefs,
  type PullRequestTemplateRead,
} from "./pullRequestTemplate";
import { withLinkedIssueReferences } from "@octant/domain/tracker-issue-write-policy";
import {
  agentStoppedEarly,
  STOPPED_BY_ANOTHER,
  TURN_ENDED_FOR_LEVEL,
} from "@octant/domain/turn-outcome-words";
import {
  CodeOperationEventStore,
  MAX_CODE_OPERATION_REPLAY_LIMIT,
  type CheckoutConversationWindowRead,
  type CheckoutTurnStepsRead,
  type CodeOperationEventAuthor,
  type CodeStopRequester,
} from "./codeOperationEventStore";
import { chooseCodeForkPoint, checkoutThreadTurns } from "./codeForkPoint";
import {
  forkMergeDelivery,
  mergeForkConversation,
  type CodeForkMergeBackReader,
  type ForkContextDelivered,
} from "./codeForkMergeBack";
import { createCodeCheckoutCommands } from "./codeCheckoutCommands";
import {
  CheckoutRuntimeWorkRecorder,
  type CheckoutRuntimeWorkRecordFailure,
  type CheckoutRuntimeWorkRecordOutcome,
} from "./checkoutRuntimeWorkRecorder";
import {
  APPROVAL_NOT_WAITING_MESSAGE,
  APPROVAL_POSTURE_CHANGED_MESSAGE,
  APPROVAL_REFUSED_IN_PLAN_MESSAGE,
  APPROVAL_SESSION_GONE_MESSAGE,
  QUESTION_NOT_WAITING_MESSAGE,
  approvalAnswerUnderPosture,
  approvalPostureOf,
  clampTurnAccessPosture,
  decidesCodeEffectsByApproval,
  deviceEffectIsSettled,
  isAppleSimulatorInputKind,
  isAppleSimulatorOpenInputKind,
  isAndroidEmulatorInputKind,
  isAndroidEmulatorOpenInputKind,
  harnessAutoReviewEffective,
  mayWriteToRepository,
  projectExtraFoldersInstructions,
  unsupportedModelOptionValues,
  createTurnActivityTiming,
  type TurnActivityTimingTracker,
} from "@octant/domain";
import { decodeSpendCeilingReservationId, type SpendCeilingService } from "../spendCeilingService";
import { FOLDER_TURN_SAFE_INPUT_TOKENS } from "../folder/folderTurnContext";
import {
  approvalContextDigest,
  CodeOperationApprovalStore,
  type CodeApprovalValidationPort,
} from "./codeOperationApprovalStore";
import {
  CodeOperationService,
  CodeOperationServiceError,
  type CodeOperationAuthorityPort,
  type CodeProjectReach,
  type CodeOperationEvidencePort,
  type CodeOperationExecuteOptions,
  type CodeOperationGitPort,
  type CodeOperationPullRequestPort,
  type CodeOperationScaffoldPort,
  type CodeOperationServiceOptions,
  type CodeOperationTurnPort,
  type CodeToolAskAnswer,
  type CheckoutTurnPendingRequest,
} from "./codeOperationService";
import type { olderFollowUpSenders } from "../automation/automationMessageSender";
import { readCodeProviderTurnRecordedState } from "./codeProviderTurnRecordedState";
import { turnsWithReadableSenders } from "./checkoutTurnSenders";
import type { CheckoutAttachmentStore } from "./checkoutAttachmentStore";
import type { PullRequestWatchPort } from "./pullRequestWatchPort";
import type { PullRequestCiPort, PullRequestCiRerunPlanSummary } from "./pullRequestCiPort";
import type { PullRequestGuidePort } from "./pullRequestGuidePort";
import type { CodePullRequestExtendedPort } from "./pullRequestExtendedPort";
import type { ProjectForgeChoices } from "./standingMergeAllowance";
import { RepositoryTestProcessPort } from "./repositoryTestProcessPort";
import type {
  NativeHarnessTurnAdmission,
  NativeHarnessTurnScope,
} from "../harness/nativeHarnessTurnObserver";
import type { TurnAcceptance } from "../hostDrain";
import type { TurnEndSummary } from "../metrics/turnEnd";
import type { ThreadTitleRequest } from "../automaticModels/threadTitle";
import {
  FolderTurnFileObserver,
  type FolderTurnObservation,
} from "../folder/folderTurnFileObserver";
import { codeCheckoutMetadata } from "../folder/workFileWatchPort";
import { threadWorkingDirectoryCurrent } from "../threadWorkingDirectoryAuthority";
import { isRoutineHostScope } from "../routineHostScope";
import { isCoordinatorHostTurn } from "../wiring/threadSecrets";
import type { AutomaticCompactionSighting } from "../context/automaticCompaction";
import type { RuntimeOutsideContentMarking } from "../context/runtimeOutsideContentMark";
import type { RuntimeForgeChangeObserver } from "../shield/runtimeForgeChanges";
import type { LiveTurnMcpServerAttachment, LiveTurnRegistry } from "../liveTurn/liveTurnRegistry";
import {
  decodeAgentRunAdmittedContext,
  MAX_SHIELD_REASON_LENGTH,
  type ProviderContextBlock,
  type ThreadGoal,
} from "@octant/contracts";
import type {
  AgentRunParentContextSelection,
  AgentRunParentContextUnavailableReason,
} from "../agentRun/agentRunParentContext";
import {
  CODE_FORK_HANDOFF_REFUSALS,
  selectCodeForkHandoff,
  worktreeHandoff,
  type CodeForkConversationReader,
  type CodeForkHandoffRefusal,
} from "./codeForkHandoff";
import {
  CheckoutThreadServiceError,
  type CodeForkPoint,
  type CodeCheckoutCapture,
  type ManagedCheckoutThreadCreationPort,
} from "./checkoutThreadService";
import { RepositoryTestRunner } from "./repositoryTestRunner";
import type { RepositoryTestPassedListener } from "./repositoryTestRuns";
import { RepositoryTestDiscoveryService } from "./repositoryTestDiscoveryService";
import { CURATED_SCAFFOLDS, curatedScaffoldTools } from "../scaffold/curatedScaffoldCatalog";
import {
  makeScaffoldDirectory,
  resolveAvailableTools,
  scaffoldEntryExists,
} from "../scaffold/scaffoldFilesystem";
import { ScaffoldRunner } from "../scaffold/scaffoldRunner";
import {
  ReviewFindingService,
  type ReviewFindingFilePort,
  type ReviewFindingPersistencePort,
} from "./reviewFindingService";
import { TerminalProcessPort } from "./terminalProcessPort";
import { liveCodeTestSourcePort, type CodeTestSourcePort } from "./codeDirectoryPort";
import { createCodeAcpClientTools, type CodeAcpTerminalConfinement } from "./codeAcpClientTools";
import { makeProcessConfinementLive } from "../process/seatbeltProfile";
import type { TerminalBrowserGrantService } from "./terminalBrowserGrantService";
import { TerminalService } from "./terminalService";
import { CodeSessionAuthorityStore } from "./codeSessionAuthorityStore";
import { boundedDiff, draftGitText, type CodeGitDraftResult } from "./codeGitDraftService";
import {
  turnChangedFiles,
  turnChangedFilesAcrossRepositories,
  type RepositoryTreeChanges,
} from "./checkoutTurnChangedFiles";
import {
  CheckoutTurnRunner,
  type CheckoutTurnEvent,
  type CheckoutTurnOutcome,
  type CheckoutTurnRunnerOptions,
  type CheckoutTurnSession,
} from "./checkoutTurnRunner";
import {
  carriedSentContext,
  estimateSentContextParts,
  type CarriedSentContext,
  type CheckoutTurnContextAccount,
  type CheckoutTurnSentContext,
} from "./checkoutTurnContext";
import {
  createCodeAppManagedTools,
  type CodeAppManagedToolsOptions,
  type CodeDeviceApprovalEffect,
  type PullRequestCreateCommands,
  type PullRequestToolCommand,
} from "./codeAppManagedTools";
import type { CodePlannerToolPort } from "./codePlannerTools";
import { combineAppManagedToolSets, type AppManagedToolSet } from "../providers/appManagedToolSet";
import {
  folderVerification,
  turnVerification,
  type VerificationScope,
} from "../finishedReceipts/turnVerification";
import {
  executingToolCallId,
  whileApprovalWaited,
  type TurnToolEffects,
} from "../toolEffects/toolEffectLedger";
import { heldTurnContext } from "../providers/heldTurnContext";
import {
  PROVIDER_CONTEXT_RESTATED,
  type ProviderTurnContextDelta,
} from "@octant/provider-sdk/thread-conformance";
import { CANVAS_TOOL_NAME } from "../canvas/canvasAgentTools";
import {
  documentDeliveryInstructions,
  offersCanvasTool,
} from "../canvas/canvasDeliveryInstructions";
import { CodeEvidenceCapacityExceeded } from "./codeEvidenceStore";
import { appToolHostLines } from "../providers/appToolHostLines";
import { redactHostSecrets } from "../process/secretRedaction";
import {
  ANSWERED_QUESTION_STEP,
  answeredQuestionStepId,
  answeredQuestionText,
} from "@octant/domain/answered-questions";
import {
  nativeSessionHistoryAppend,
  readImportedSessionHistory,
  readJournaledSessionHistory,
} from "../providers/nativeSessionHistory";
import { STOP_CONFIRMATION_MS } from "../stopConfirmation";
import type { ForgeDeliveryTarget } from "./forgePullRequestPorts";
import type { PlanService } from "../plan/planService";
import {
  approveRecordedThreadPlan,
  createPlanProposalTools,
  PROPOSE_PLAN_TOOL_NAME,
  formatProviderProposedPlan,
  isRecordedThreadPlanCurrent,
  recordProviderProposedThreadPlan,
  type PlanApprovalOutcome,
  type RecordedThreadPlanRef,
} from "../plan/planProposalTools";
import type { ThreadRuntimeScratch } from "../providers/providerRuntimeScratch";
import {
  backgroundSummarySpend,
  type RecordBackgroundSummaryUsage,
} from "../context/backgroundSummarySpend";
import { harnessOffRefusal, type OctantHarnessSwitchStore } from "../harness/octantHarnessSwitch";

type Awaitable<T> = T | Promise<T>;

/**
 * How many threads the start-up look at unconfirmed steps reads remotes for
 * at once. Each look is a `git ls-remote` or a GitHub read; a few together
 * finish a host's handful quickly without a burst of them at launch.
 */
export const UNCONFIRMED_STEP_SETTLEMENT_CONCURRENCY = 3;
/** How long one unconfirmed step's reads may take before it is left unconfirmed. */
const UNCONFIRMED_STEP_TIMEOUT_MS = 20_000;
/** One page of outside sessions, as every driver offers it. */
export interface FirstRunSessionSource {
  readonly instance: ProviderInstance;
  readonly nativeSessions: NonNullable<ProviderDriver["nativeSessions"]>;
  readonly modelId: ProviderModelId | undefined;
  /**
   * Whether an Octant thread holds the session now. Every driver's list leaves
   * held sessions out, so a session that has dropped out since the person's
   * listing is told apart here: brought in meanwhile is a skip, not a refusal.
   */
  readonly holdsSession: (nativeSessionId: string) => Promise<boolean>;
}
const MAX_LISTED_NATIVE_SESSIONS = 50;
/** Pages first run reads per Project and account, so a very large history cannot hold the step open. */
const FIRST_RUN_SESSION_PAGES = 4;
const FIRST_RUN_SESSIONS_PER_PROJECT = 200;

interface RuntimePersistence extends ReviewFindingPersistencePort, OctantHarnessSwitchStore {
  readonly readCheckoutRuntimeWorkAggregateVersion: (id: CheckoutRuntimeWorkId) => number;
  /**
   * A thread's runtime work records, from which a lost push or pull request
   * is settled. Required: while it was optional the host wiring left it out,
   * and no Git or pull request tab ever settled one outside tests.
   */
  readonly readCheckoutRuntimeWorks: (
    threadId: ThreadId,
  ) => ReadonlyArray<{ readonly work: CheckoutRuntimeWork }>;
  /** The threads holding a push or pull request step whose outcome is unknown. */
  readonly readCheckoutThreadsWithUnconfirmedRemoteSteps?: () => ReadonlyArray<ThreadId>;
  readonly journal: Journal;
  readonly readCodeCheckout: (
    checkoutId: CodeCheckoutIdentity["id"],
  ) => CodeCheckoutIdentity | undefined;
}

interface CredentialResolver {
  resolve(reference: string): Promise<string | undefined>;
}

interface ProcessTestPort {
  execute: RepositoryTestProcessPort["execute"];
  readArtifact: RepositoryTestProcessPort["readArtifact"];
  reconcile?: () => Promise<void>;
}

function defaultAcpTerminalConfinement(): CodeAcpTerminalConfinement {
  const environment = {
    PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
    HOME: process.env.HOME ?? "/tmp",
    TMPDIR: process.env.TMPDIR ?? process.env.TMP ?? "/tmp",
    ...(process.env.LANG === undefined ? {} : { LANG: process.env.LANG }),
  };
  const confinement = makeProcessConfinementLive({ platform: process.platform });
  return {
    environment,
    prepare: (input) =>
      confinement.prepare({
        executable: input.executable,
        args: input.args,
        ...(input.sandboxPolicy === undefined ? {} : { sandboxPolicy: input.sandboxPolicy }),
        boundRoot: input.boundRoot,
        ...(input.extraBoundRoots === undefined ? {} : { extraBoundRoots: input.extraBoundRoots }),
        temporaryDirectory: input.temporaryDirectory,
        networkEgress: "allow",
        allowProcessExec: true,
        allowProcessFork: true,
        allowFileReadStar: true,
        writeBoundRoot: true,
        readRoots: [
          input.boundRoot,
          ...(input.extraBoundRoots ?? []),
          input.temporaryDirectory,
          dirname(input.executable),
        ],
      }),
  };
}

/** What a turn lends the Linear and GitHub tools. */
export interface CodeTrackerToolInput {
  readonly windowId: WindowId;
  readonly thread: ThreadWithCheckout;
  readonly readThread: (windowId: WindowId, threadId: ThreadId) => ThreadWithCheckout | undefined;
  /** Asks the person in the thread, showing the whole summary. */
  readonly ask: (
    summary: string,
    signal?: AbortSignal,
  ) => Promise<"approved" | "denied" | "cancelled" | "expired" | "unavailable">;
  /** Whether the thread has read outside content under Strict. */
  readonly readOutsideContent: () => boolean;
}

export interface CodeOperationRuntimeOptions {
  /**
   * Whether a host caller owns an operation, so the restart sweep leaves an
   * owned one to its owner. A throw reads as `owned`.
   */
  readonly operationOwnership?: (input: {
    readonly threadId: string;
    readonly operationId: string;
  }) => CodeOperationOwnership;
  /** Who sent a follow-up turn journaled before a turn kept its sender. */
  readonly olderFollowUpSenders?: ReturnType<typeof olderFollowUpSenders>;
  readonly projectHooksBeforeCommit?: CodeOperationServiceOptions["projectHooksBeforeCommit"];
  readonly onProjectHookTurnSettled?: (input: {
    readonly windowId: WindowId;
    readonly thread: ThreadWithCheckout;
    readonly operationId: CodeOperationId;
    readonly root: string;
    readonly current: () => boolean;
    readonly changed: boolean;
  }) => Promise<void>;
  readonly connectorHistory?: ConnectorHistoryPolicy;
  readonly inspectMovedTurn?: CodeOperationServiceOptions["inspectMovedTurn"];
  readonly prepareWorktree?: CodeOperationServiceOptions["prepareWorktree"];
  readonly checkoutObserved?: CodeOperationServiceOptions["checkoutObserved"];
  /** How long a Stop waits for the runtime to confirm it; defaults to {@link STOP_CONFIRMATION_MS}. */
  readonly stopConfirmationMs?: number;
  /**
   * Runs Verify tools for a direct-endpoint model nobody has verified yet,
   * where a turn starts. Never rejects: a model it could not verify takes the
   * turn without tools.
   */
  readonly verifyModelToolsOnFirstUse?: (
    providerInstanceId: ProviderInstanceId,
    modelId: ProviderModelId,
  ) => Promise<void>;
  /** Where a running turn's start time and latest step are kept for the navigation read. */
  readonly liveTurns?: LiveTurnRegistry;
  /**
   * Where the runtime keeps its running turns. The host passes one it built
   * before its window authority, which reads a running turn's posture from it
   * with {@link threadWithActiveTurnPosture}; absent, the runtime keeps its own.
   */
  readonly activeTurns?: CodeActiveTurns;
  /**
   * Told when a pending request ends without a journal event: a browser-origin
   * approval that expires or whose tool call is abandoned leaves nothing in the
   * stream, so the change feed would otherwise never say it is gone.
   */
  readonly onPendingRequestWithdrawn?: () => void;
  /**
   * The turn's Computer tool, bound to the send's destination: this Mac, or
   * one of the thread's disposable desktops. `ask` asks the turn's person in
   * the thread, which is where a desktop's approvals are answered.
   */
  /**
   * The thread's own running desktop, for a send that names no destination on
   * a host with no screen of its own. Absent when there is none or more than
   * one, so the host never chooses between two.
   */
  readonly threadDesktopDestination?: (
    thread: ThreadWithCheckout,
  ) => ComputerUseDestinationSelection | undefined;
  readonly computerUseTools?: (input: {
    readonly windowId: WindowId;
    readonly thread: ThreadWithCheckout;
    readonly operationId?: string;
    readonly destination?: ComputerUseDestinationSelection;
    /**
     * Asks in the thread. `offer` adds "Remember for this Project" to the
     * card; only then can the answer be `remembered-for-project`.
     */
    readonly ask: (
      summary: string,
      signal?: AbortSignal,
      offer?: { readonly canRememberForProject: true },
    ) => Promise<Exclude<CodeToolAskAnswer, { readonly kind: "kept-for-session" }>>;
  }) => AppManagedToolSet | undefined;
  readonly persistence: RuntimePersistence;
  /**
   * The host's stalled-turn limit in milliseconds, `null` when it is Off,
   * read as each turn starts. Absent uses the default limit.
   */
  readonly stalledTurnLimitMs?: (turn: StalledTurnScope) => number | null;
  /**
   * The person's tool-step limit for a turn at the given level, `undefined`
   * when it is off; a turn's event budget follows it. Read as each turn starts.
   */
  readonly toolStepLimit?: (fullAccess: boolean) => number | undefined;
  /**
   * Keeps the app a connector call's tool named, beside the call, when the
   * person keeps tool-call records. A checkout turn's id is its operation id.
   */
  readonly keepConnectorApp?: ConnectorAppKeeper;
  /** The notes connector apps left for the model in a thread, sent with each turn. */
  readonly connectorAppNotes?: CheckoutTurnRunnerOptions["connectorAppNotes"];
  /**
   * The longest one provider tool call pauses the stalled-turn clock, in
   * milliseconds, `null` when that bound is Off, read as each turn starts.
   * Absent uses the default bound.
   */
  readonly providerToolCallPauseLimitMs?: () => number | null;
  /**
   * The extra folders of a checkout thread's Project, read at each turn start so
   * a folder added or removed applies from the next turn. Absent reads none.
   */
  readonly readProjectExtraFolders?: (
    projectId: ThreadWithCheckout["projectId"],
  ) => ReadonlyArray<string>;
  /**
   * Per-thread extra bound roots. For a multi-repository worktree-set thread,
   * returns the linked member worktrees instead of their original repository
   * folders, plus unlinked extra folders, and never the shared thread folder.
   * When omitted, falls back to `readProjectExtraFolders`.
   */
  readonly readThreadExtraFolders?: (
    thread: ThreadWithCheckout,
  ) => ReadonlyArray<string> | Promise<ReadonlyArray<string>>;
  /**
   * The thread's Project, read when a kept session is taken so the session
   * is held to the folder authority the Project grants (see
   * {@link checkoutSessionTerms}).
   */
  readonly readProject?: (projectId: ThreadWithCheckout["projectId"]) => Project | undefined;
  /** The live selection revision while this thread grants its agent repository tools. */
  readonly readAgentRepositoryRevision?: (thread: ThreadWithCheckout) => number | undefined;
  /**
   * Where a managed worktree's cleanup stands once the host removed its
   * folder. A turn for that thread is refused with the host's sentence about
   * it instead of a bare "unavailable checkout".
   */
  readonly cleanedUpWorktree?: CodeOperationAuthorityPort["cleanedUpWorktree"];
  /**
   * The paired device a lease confirmation names, as the host last saw it.
   * Absent on a host with no device layer, where no lease is ever confirmed.
   */
  readonly windowAccess: {
    readonly canAccessProject: CodeOperationAuthorityPort["canAccessProject"];
    /** What a list may name; absent, only what the window has open is listed. */
    readonly canBrowseProject?: CodeOperationAuthorityPort["canBrowseProject"];
    /** Existing host authority read synchronously at fresh capture publication; absent means unavailable. */
    readonly currentProjectAccess?: CodeOperationAuthorityPort["currentProjectAccess"];
    /**
     * Runs `run` on the window's standing authority: its persisted binding,
     * judged when each check inside runs, never a request's admission, and
     * reaching only the turn's own Project.
     */
    readonly standingAuthority: <T>(
      turnProjectId: ThreadWithCheckout["projectId"],
      run: () => T,
    ) => T;
    readonly retainProjectAccess?: CodeOperationAuthorityPort["retainProjectAccess"];
  };
  readonly resolveCheckoutRoot: CodeOperationAuthorityPort["resolveCheckoutRoot"];
  readonly resolveProviderDriver: (
    thread: ThreadWithCheckout,
  ) => Awaitable<ProviderDriver | undefined>;
  /**
   * The thread's provider instance, whose configured sign-in decides which
   * personal sign-in limits bind a turn the host starts. Absent, the driver's
   * kind alone is read, which keeps every limit the kind declares.
   */
  readonly readProviderInstance?: (id: ProviderInstanceId) => ProviderInstance | undefined;
  readonly credentialResolver: CredentialResolver;
  /**
   * Mints the Browser grant a thread terminal can be started with. Its two
   * variables reach the shell through the terminal's credential path, so the
   * grant is resolved here before the host's own credentials are asked.
   */
  readonly terminalBrowserGrants?: Pick<
    TerminalBrowserGrantService,
    "open" | "abandon" | "switchOff" | "terminalClosed" | "resolveCredential" | "liveGrant"
  >;
  /** The program a thread's provider terminal opens; see CodeOperationServiceOptions. */
  readonly providerTerminal?: CodeOperationServiceOptions["providerTerminal"];
  readonly resolvePullRequestTarget: (
    threadId: ThreadId,
    checkoutId?: CodeCheckoutId,
  ) => Promise<ForgeDeliveryTarget | undefined>;
  /** The standing merge permissions the person has stored for a thread; absent reads none. */
  readonly standingMergeAllowance?: (
    thread: ThreadWithCheckout,
  ) => ReadonlyArray<CodeMergeStandingSource>;
  /** The issues a thread is linked to; a pull request it opens names them as fixed. */
  readonly linkedIssues?: (threadId: ThreadId) => ReadonlyArray<LinkedIssueRef>;
  /** A thread's agent opened its pull request through the pull-request tool. */
  readonly onPullRequestCreated?: (threadId: ThreadId) => void;
  readonly onPullRequestOpened?: CodeOperationServiceOptions["onPullRequestOpened"];
  /** The Project's stored choices for comments and pushes; absent reads none. */
  readonly projectForgeChoices?: (thread: ThreadWithCheckout) => ProjectForgeChoices;
  /**
   * Where a thread was moved into its own worktree from, when it was. A turn
   * whose last session ran on that source checkout starts a new session on
   * the worktree with the conversation handed over as text, instead of being
   * refused for a session from another checkout.
   */
  /** See `CodeOperationServiceOptions.continueImportedThread`. */
  readonly continueImportedThread?: CodeOperationServiceOptions["continueImportedThread"];
  /** See `CodeOperationServiceOptions.admitPrompt`. */
  readonly admitPrompt?: CodeOperationServiceOptions["admitPrompt"];
  readonly readThreadMove?: (threadId: ThreadId) =>
    | {
        readonly fromCheckoutId: ThreadWithCheckout["checkoutId"];
        readonly toCheckoutId: ThreadWithCheckout["checkoutId"];
      }
    | undefined;
  /** A thread's watch on its own pull request; absent, the tool refuses watch and unwatch. */
  readonly pullRequestWatch?: PullRequestWatchPort;
  /** CI logs and reruns of a thread's own pull request; absent, the tool refuses both. */
  readonly pullRequestCi?: PullRequestCiPort;
  /** Review guides of a thread's own pull request; absent, the tool refuses guide and guide-write. */
  readonly pullRequestGuide?: PullRequestGuidePort;
  readonly pullRequestExtended?: CodePullRequestExtendedPort;
  readonly reviewFiles: ReviewFindingFilePort;
  readonly evidence: CodeOperationEvidencePort;
  /** The images checkout threads have staged for their next turn. */
  readonly attachments?: CheckoutAttachmentStore;
  /** Gives each local turn the thread's durable folder for runtime scratch. */
  readonly runtimeScratch?: Pick<ThreadRuntimeScratch, "forLaunch">;
  readonly conversationInputTransfer?: Pick<ConversationInputTransfer, "prepare">;
  readonly approvalValidator?: CodeApprovalValidationPort;
  readonly approvalStore?: CodeOperationApprovalStore;
  readonly managedThreadCreation?: ManagedCheckoutThreadCreationPort;
  readonly sessionAuthority?: CodeSessionAuthorityStore;
  readonly actor: EventActor;
  readonly clock: () => string;
  readonly uuid: () => string;
  /**
   * Journals a decline reason the runtime took with its denial as the
   * answerer's message on the asking turn, the way a steered message is.
   * Never marked as typed by the person. A failed write leaves the answer as
   * it was: the agent already has the reason.
   */
  readonly recordDeclineReason?: (input: {
    readonly threadId: string;
    readonly turnKey: string;
    readonly messageId: string;
    readonly body: string;
    readonly actor?: EventActor;
  }) => void;
  /** Reports a board-record failure without exposing journal or provider details. */
  readonly reportRuntimeFolderThreadFailure?: (failure: CheckoutRuntimeWorkRecordFailure) => void;
  /**
   * A person asked the thread for a turn. Fires once per new turn, after the
   * scope check and before any runtime work is recorded, so a completed or
   * snoozed thread comes back the moment it is spoken to. A throw refuses the
   * turn: a thread that stayed completed or snoozed while its turn ran would
   * be a half-applied state, so the host starts nothing on a record it could
   * not bring back.
   */
  readonly onProviderTurnRequested?: (threadId: ThreadId) => void;
  /**
   * The same turn request, when a person made it: the host's own turns (a
   * wake, an approved plan's continuation, a routine) start through its
   * routine scope and are left out, as linked issues move only for a person.
   */
  readonly onPersonTurnRequested?: (threadId: ThreadId) => void;
  /** A side task's report was admitted; its turn is about to be journaled. */
  readonly onSideTaskReportAdmitted?: CodeOperationServiceOptions["onSideTaskReportAdmitted"];
  readonly workerRequests?: CodeOperationServiceOptions["workerRequests"];
  /**
   * A stopped turn's message is being sent again after a usage limit, by the
   * host or on Resume now. It carries the person's words, and no sender,
   * though they said nothing new.
   */
  readonly onTurnResent?: (operationId: CodeOperationId) => void;
  /**
   * The thread's provider turn just stopped on its account's usage limit, as
   * the provider itself reported it. Fires once the turn has closed. A
   * rejection is ignored: the stop is journaled and stays.
   */
  readonly onUsageLimitStop?: (threadId: ThreadId, stopped: CodeStoppedTurn) => Promise<void>;
  /**
   * The thread's provider turn just stopped on a failure that was not a usage
   * limit the provider reported: `down` when the provider could not take the
   * work (refused connection, 5xx, overloaded, timeout), else undefined. A
   * cancelled turn never fires it. Fires once the turn has closed; a
   * rejection is ignored.
   */
  readonly onProviderStop?: (
    threadId: ThreadId,
    availability: "down" | undefined,
    stopped: CodeStoppedTurn,
  ) => Promise<void>;
  /**
   * The person approved the plan the thread's turn handed over, and the thread
   * left Plan. Fires once that turn has closed, so the host can start the turn
   * that carries the plan out, at the level the thread returned to: approving
   * a plan starts the work in the provider's own app, and here the person had
   * to send another message first. A rejection is ignored: the level change is
   * journaled and stays, and the person's next message carries the plan out.
   * Never fires for a Strict thread, or one whose Strict cannot be resolved.
   */
  readonly onPlanApproved?: (
    threadId: ThreadId,
    /** Where the approval came from, for the turn that carries the plan out. */
    origin?: CoordinatorScopeOrigin,
  ) => Promise<void>;
  /** Refuses every new checkout turn whose thread may no longer send its text to its model. */
  readonly modelRule?: CodeOperationServiceOptions["modelRule"];
  readonly projectAccessLimit?: CodeOperationServiceOptions["projectAccessLimit"];
  /**
   * Read access to journaled subagent runs, for verifying the delivery mark a
   * `start-provider-turn` claims. Absent means delivery claims are refused.
   */
  readonly agentRuns?: {
    readonly getById: (runId: AgentRunId) => AgentRun | undefined;
  };
  /**
   * Read access to journaled side-task reports, for verifying the report mark
   * a `start-provider-turn` claims. Absent means report claims are refused.
   */
  readonly sideTaskReports?: SideTaskReportAdmission;
  /** Checks a turn that claims to wake the thread for its helpers' questions. */
  readonly helperQuestions?: HelperQuestionAdmission;
  readonly probeProvider?: (
    instanceId: ProviderInstanceId,
  ) => Promise<Pick<ProviderProbeResult, "readiness" | "models">>;
  readonly githubProviderChannels?: (
    kind: string,
  ) => import("@octant/provider-sdk").ProviderOwnChannels;
  readonly githubAccounts?: Pick<ProjectGithubAccounts, "launch">;
  readonly ghExecutable?: string;
  /** Answers the thread's pull-request calls; built over `ghExecutable` when absent. */
  readonly forgeRouter?: ForgeRouter;
  readonly pullRequestPort?: CodeOperationPullRequestPort;
  readonly pullRequestLinks?: PullRequestLinkRecorder & Partial<PullRequestLinkReader>;
  readonly inheritedEnvironment?: Readonly<Record<string, string | undefined>>;
  readonly terminalProcessPort?: Pick<TerminalProcessPort, "start"> & {
    readonly reconcile?: () => Promise<void>;
  };
  readonly acpTerminalConfinement?: CodeAcpTerminalConfinement;
  readonly acpPathPort?: CodeTestSourcePort;
  readonly repositoryTestProcessPort?: ProcessTestPort;
  /**
   * Discovery of the definitions a checkout offers. A run is authorized against
   * it, so the runtime always has one; the option exists so a host can share
   * the instance it already built for the listing surface.
   */
  readonly repositoryTestDiscovery?: Pick<RepositoryTestDiscoveryService, "discover">;
  readonly checkoutMetadata?: typeof codeCheckoutMetadata;
  readonly gitObservationPort?: Pick<GitObservationPort, "observe"> &
    Partial<Pick<GitObservationPort, "readCapturedFile" | "readCommittedTextFile">> &
    Partial<
      Pick<
        GitObservationPort,
        "coveredByCheckout" | "observeRemotes" | "readDiff" | "readTreeChanges" | "readTreeDiff"
      >
    >;
  readonly gitMutationPort?: Pick<
    GitMutationPort,
    | "stage"
    | "unstage"
    | "discard"
    | "commit"
    | "push"
    | "revertCommit"
    | "snapshotWorkingTree"
    | "restoreWorkingTree"
    | "releaseCheckpoint"
  > &
    Partial<Pick<GitMutationPort, "applyHunks" | "remoteHead" | "uncopyableNestedChanges">>;
  readonly supportsAppManagedTools?: (thread: ThreadWithCheckout) => boolean;
  readonly supportsAcpClientCapabilities?: (thread: ThreadWithCheckout) => boolean;
  /**
   * Whether the thread's provider can carry its native session on to another
   * of its models. A host that cannot say so answers false, and a turn whose
   * model differs from its session's is refused as before.
   */
  readonly supportsModelSwitch?: (thread: ThreadWithCheckout) => boolean;
  /**
   * Carries a thread's session to another account of the same provider on the
   * first turn after a move; absent, every such move hands over as text.
   */
  readonly accountSessionCarrier?: AccountSessionCarrier;
  /**
   * Whether the thread's provider reports it can cut its own session back
   * (`sessionRollback`), which a rewind's preview names. A host that cannot
   * say so previews a rewind as continuing with a text handoff.
   */
  readonly supportsSessionRollback?: (thread: ThreadWithCheckout) => boolean;
  /**
   * Whether the thread's session is being compacted. A turn is refused
   * meanwhile: it would resume the session the runtime is rewriting.
   */
  readonly compactionRunning?: (threadId: ThreadId) => boolean;
  /**
   * The thread's context ledger, for compactions a turn's runtime makes by
   * itself: each one is journaled there, and any compaction journaled since
   * the previous turn's usage report leaves Octant's earlier per-turn context
   * uncounted in the next turn's window breakdown.
   */
  readonly sessionCompactions?: {
    readonly record: (input: {
      readonly threadId: ThreadId;
      readonly turnKey: string;
      readonly sighting: AutomaticCompactionSighting;
      readonly executor: Extract<ContextCompactionExecutor, { readonly kind: "runtime" }>;
      readonly priorOccupancy?: { readonly tokens: number; readonly observedAt: string };
    }) => void;
    /** Whether the ledger records a compaction after this journal position. */
    readonly compactedAfter: (threadId: ThreadId, globalSequence: number) => boolean;
  };
  /**
   * Reads the thread's own earlier conversation for a provider-switch handoff,
   * through the bounded selector a child's parent context uses. Absent means
   * this host cannot hand a conversation over, so a turn on a provider other
   * than its session's is refused, naming that reason.
   */
  /**
   * The summary the limit rule wrote with the thread's earlier provider, when
   * it still covers the thread's conversation; a provider switch leads with it.
   */
  readonly handoverSummary?: (
    thread: ThreadWithCheckout,
  ) => { readonly content: string; readonly completedAt: string } | undefined;
  readonly providerSwitchContext?: (input: {
    readonly thread: ThreadWithCheckout;
    readonly excludeOperationId: CodeOperationId;
    /** Why the previous session is left behind; the receiving model is told which. */
    readonly purpose?: "provider-switch" | "rewind";
    /**
     * For a forked thread, the source it inherited its conversation from,
     * already authorized for the window sending the turn, read through the
     * fork point ahead of the thread's own turns.
     */
    readonly inheritedFrom?: {
      readonly source: ThreadWithCheckout;
      readonly throughOperationId: string;
    };
  }) => AgentRunParentContextSelection;
  /**
   * Whether the thread's provider can take an image. A host that cannot say so
   * answers false: a turn that attached images then fails in words rather than
   * reaching the provider with the pictures silently dropped.
   */
  readonly supportsAttachments?: (thread: ThreadWithCheckout) => boolean;
  /** See `CodeOperationServiceOptions.takesFileNatively`. */
  readonly takesFileNatively?: (thread: ThreadWithCheckout, mediaType: string) => boolean;
  /** Sees images, for a thread whose model cannot read the images a turn attached. */
  readonly describeImages?: CodeOperationServiceOptions["describeImages"];
  readonly routineBrowserTools?: (input: {
    readonly thread: ThreadWithCheckout;
    readonly readThread: () => ThreadWithCheckout | undefined;
    readonly routineRun: AutomationRunReference;
  }) => AppManagedToolSet | undefined;
  readonly browserAutomation?: CodeAppManagedToolsOptions["browser"];
  readonly browserProfiles?: CodeAppManagedToolsOptions["browserProfiles"];
  /** The Project's Browser flows and the recorder; see the Code Browser tool. */
  readonly browserFlows?: CodeAppManagedToolsOptions["browserFlows"];
  /** The person's per-file Browser upload limit in bytes, read for each upload. */
  readonly browserUploadFileLimitBytes?: () => number;
  readonly browserUploadFileCountLimit?: () => number;
  /** The Browser approval card an upload or a download save asks on below Full access. */
  readonly browserTransferApprovals?: NonNullable<
    CodeAppManagedToolsOptions["browserUpload"]
  >["approvals"];
  /** The Browser approvals a sign-in handoff asks through; see the Code tools. */
  readonly browserSignIn?: CodeAppManagedToolsOptions["browserSignIn"];
  /** Thread-secret handle consumer wiring for `octant_browser` `type-secret` in Code. */
  readonly browserSecret?: {
    readonly service: NonNullable<CodeAppManagedToolsOptions["browserSecret"]>["service"];
    readonly windowCurrent: (windowId: WindowId) => boolean;
    readonly resolveStrict: (threadId: string) => boolean;
    readonly refusal?: (windowId: WindowId) => string | undefined;
    readonly requestApproval: NonNullable<
      CodeAppManagedToolsOptions["browserSecret"]
    >["requestApproval"];
  };
  /** Who may not be asked to save a download: a paired device. */
  readonly browserDownloadRefusal?: (windowId: WindowId) => string | undefined;
  /** The app-managed Apple capability, when this host has an Apple toolchain. */
  readonly appleToolchain?: CodeAppManagedToolsOptions["apple"];
  /** The app-managed Android emulator capability. */
  readonly androidToolchain?: CodeAppManagedToolsOptions["android"];
  /**
   * The planner capability: a Project-board read and an advisory work
   * proposal, both answered only for the Project's designated planner thread.
   * The runtime hands it to the threads tool (`board`) and the side-task tool
   * (target `board`) of each turn.
   */
  readonly planner?: CodePlannerToolPort;
  /**
   * Optional Project-fixed GitHub tools composed per active turn: reads, and
   * writes to its issues, which ask through `ask`.
   */
  readonly githubReadTools?: (input: CodeTrackerToolInput) => AppManagedToolSet | undefined;
  /** Optional Project-fixed Linear tools composed per active turn, as for GitHub. */
  readonly linearReadTools?: (input: CodeTrackerToolInput) => AppManagedToolSet | undefined;
  /**
   * The threads tool for one turn: a view of the other checkout threads of this
   * thread's Project, messaging them where the host admits it, and the
   * planner's board. Asked once per turn, so its read and wait bounds are the
   * turn's. `readPosture` is the turn's access posture at the moment it is
   * asked, so a turn in Plan is neither offered messaging nor able to send.
   */
  readonly threads?: (input: {
    readonly operationId: string;
    readonly windowId: WindowId;
    /** The origin the turn holds now, asked at each use: it can lose it while it runs. */
    readonly coordinatorScopeOrigin?: () => CoordinatorScopeOrigin | undefined;
    readonly thread: ThreadWithCheckout;
    readonly readPosture: () => ThreadWithCheckout["executionPolicy"];
    /**
     * Whether the turn may use Auto: a routine's turn keeps the Auto or Ask
     * first it was given, which share a posture, over its thread's.
     */
    readonly readAutoApprove: () => boolean;
    readonly planner?: CodePlannerToolPort;
    readonly askPerson?: (
      summary: string,
      signal?: AbortSignal,
    ) => Promise<"approved" | "denied" | "cancelled" | "expired">;
    /** Present only where this turn may ask to move its thread into a worktree. */
    readonly worktreeMove?: {
      readonly request: (
        branchName: string | undefined,
        signal?: AbortSignal,
        options?: {
          readonly baseRef?: string;
          readonly startFromOrigin?: boolean;
          readonly runSetupScript?: boolean;
          readonly continuationPrompt?: string;
        },
      ) => Promise<WorktreeMoveAnswer>;
    };
  }) => AppManagedToolSet | undefined;
  /**
   * Moves a thread into a worktree of its own, after a turn in which its
   * agent scheduled the move (and, under Strict below Full access, the person
   * allowed it). The host's own move command decides and journals it; absent,
   * the agent is never offered the move.
   */
  readonly moveThreadToWorktree?: (input: {
    readonly windowId: WindowId;
    readonly threadId: ThreadId;
    readonly branchName?: string;
    readonly baseRef?: string;
    readonly startFromOrigin?: boolean;
    readonly runSetupScript?: boolean;
    readonly continuationPrompt?: string;
    /** The level of the turn that scheduled the move; its follow-up runs no higher. */
    readonly continuationLevel?: ThreadWithCheckout["executionPolicy"];
    readonly continuationWithheld?: ContinuationWithheld;
    /** True when the scheduling turn was an admitted local coordinator host turn. */
    readonly coordinatorHostTurn?: true;
    /** Where the scheduling turn came from; its follow-up holds no more. */
    readonly coordinatorScopeOrigin?: CoordinatorScopeOrigin;
    /** False when the turn stopped, was interrupted or failed: then nothing moves. */
    readonly turnCompleted: boolean;
  }) => Promise<void>;
  /**
   * Whether a window acts as the host's own person: a local window or a device
   * the person paired, never a routine or an unproved device. Absent
   * reads as no, so what only the person may allow is never offered.
   */
  readonly actsAsPerson?: (windowId: WindowId) => boolean;
  /**
   * Durable thread plan service, wired into Plan-mode `octant_propose_plan`
   * and structured provider level-change approvals so approval covers the
   * exact proposed revision.
   */
  readonly planService?: Pick<PlanService, "read" | "execute">;
  /**
   * Lets the model offer out-of-scope work as a side task the person may
   * start, and the designated planner offer one to the Project board.
   */
  readonly sideTasks?: (input: {
    readonly windowId: WindowId;
    readonly thread: ThreadWithCheckout;
    /** The operation the tools serve; an offer names it as its turn. */
    readonly operationId: string;
    readonly planner?: CodePlannerToolPort;
  }) => AppManagedToolSet | undefined;
  /**
   * Tool sets that areas built after this runtime add to each turn, such as
   * the language server's reads. `readThread` is the thread as the turn's
   * window sees it when a call runs, the running turn's posture included.
   * `folders` are the turn's checkout root and extra folders, for a set that
   * is offered only where it can answer for their files.
   */
  readonly contributedTools?: (input: {
    /** Pinned for a person's turn only. This never adds a provider folder. */
    readonly agentRepositoryRevision?: number;
    readonly verificationScope: (signal?: AbortSignal) => Promise<VerificationScope>;
    readonly windowId: WindowId;
    readonly thread: ThreadWithCheckout;
    readonly readThread: () => ThreadWithCheckout | undefined;
    readonly folders: ReadonlyArray<string>;
    readonly operationId?: string;
    /** The routine run this turn was started for, from the dispatcher only. */
    readonly routineRun?: AutomationRunReference;
    /**
     * True when a local host-owned coordinator/worker start, wake, or
     * continuation started this turn (never routines or peer-member actions).
     */
    readonly coordinatorHostTurn?: true;
    /**
     * Asks the person, in the thread, to allow what `summary` names, as the
     * built-in tools ask. A set decides when to ask and what an answer covers.
     */
    readonly askPerson: (
      summary: string,
      signal?: AbortSignal,
      options?: { readonly personOnly?: true },
    ) => Promise<"approved" | "denied" | "cancelled" | "expired">;
    /**
     * Journals a mid-turn verbatim Markdown message straight into the active
     * turn's conversation stream so subscribers receive it before turn end.
     */
    readonly deliverMidTurnMessage?: (
      message: string,
    ) => { readonly delivered: true } | { readonly delivered: false; readonly reason: string };
  }) => AppManagedToolSet | undefined;
  /**
   * Tool sets a server Project's turn is offered beside its server tools.
   * Each acts only on this host's own records (a routine card, the routine
   * list), never on a folder or device of this host, which a server turn
   * must not reach.
   */
  readonly serverTurnTools?: (input: {
    readonly windowId: WindowId;
    readonly thread: ThreadWithCheckout;
    readonly readThread: () => ThreadWithCheckout | undefined;
    /** The routine run this turn was started for, from the dispatcher only. */
    readonly routineRun?: AutomationRunReference;
    /**
     * True when a local host-owned coordinator/worker start, wake, or
     * continuation started this turn (never routines or peer-member actions).
     */
    readonly coordinatorHostTurn?: true;
    readonly askPerson?: (
      summary: string,
      signal?: AbortSignal,
      options?: { readonly personOnly?: true },
    ) => Promise<"approved" | "denied" | "cancelled" | "expired">;
    readonly deliverMidTurnMessage?: (
      message: string,
    ) => { readonly delivered: true } | { readonly delivered: false; readonly reason: string };
  }) => AppManagedToolSet | undefined;
  /** Lets the model author a Canvas bound to this thread's checkout. */
  readonly canvas?: (input: {
    readonly windowId: WindowId;
    readonly thread: ThreadWithCheckout;
  }) => AppManagedToolSet | undefined;
  /** Host platform override for tests; defaults to `process.platform`. */
  readonly platform?: NodeJS.Platform;
  /**
   * The agent-run tool set for this thread: the model petitions the server's
   * own run admission for a child run, scoped to this thread as the parent.
   */
  readonly agents?: (input: {
    readonly windowId: WindowId;
    readonly thread: ThreadWithCheckout;
    /** The calling turn's operation. */
    readonly operationId: string;
    /** Asks the turn's person, in the thread; absent in Plan, which stays refused. */
    readonly ask?: (summary: string) => Promise<"approved" | "denied" | "cancelled" | "expired">;
  }) => AppManagedToolSet | undefined;
  /**
   * The native harness tool set for a direct-endpoint provider: reads, edits,
   * the sandboxed shell, and the harness's own reads, each authorized at the
   * server choke point. Absent for providers that bring their own tools.
   */
  readonly nativeHarnessTools?: (input: {
    readonly thread: ThreadWithCheckout;
    readonly checkoutRoot: string;
    /** The main checkout root when `checkoutRoot` is a selected subdirectory or extra folder. */
    readonly mainCheckoutRoot?: string;
    readonly extraFolders?: ReadonlyArray<string>;
    readonly windowId: WindowId;
    /** The turn's resolved credential values, which a journal read redacts. */
    readonly secrets: ReadonlyArray<string>;
  }) => AppManagedToolSet | undefined;
  /**
   * A turn of a thread in a server Project: the native harness's tools with
   * its file tools and shell on the server, or why the thread cannot run
   * there. Undefined means the thread is not a server Project's (a thread the
   * retired SSH target build left), which runs nothing.
   */
  /** Whether a thread runs in a server Project, on the checkout that Project derives. */
  readonly holdsServerThread?: (thread: ThreadWithCheckout) => boolean;
  /** Copies files a server thread's turn names by path to its attachments folder there. */
  readonly transferServerAttachments?: CodeOperationServiceOptions["transferServerAttachments"];
  /** The login a server thread's terminal opens on its server. */
  readonly serverTerminalLogin?: CodeOperationServiceOptions["serverTerminalLogin"];
  /** Git on a server thread's server, for its Git panel. */
  readonly serverGit?: (thread: ThreadWithCheckout) => GitService | undefined;
  /** The Tests panel on a server thread's server. */
  readonly serverRepositoryTests?: CodeOperationServiceOptions["serverRepositoryTests"];
  readonly serverCheckoutTurn?: (input: {
    readonly thread: ThreadWithCheckout;
    readonly windowId: WindowId;
    readonly secrets: ReadonlyArray<string>;
    readonly placesOnServer: boolean;
    readonly strict: boolean;
  }) =>
    | {
        readonly status: "bound";
        readonly tools: AppManagedToolSet;
        /** The folder there, for the instruction files it keeps for agents. */
        readonly instructionFiles?: ServerInstructionFiles;
      }
    | { readonly status: "placed"; readonly placement: ProviderServerPlacement }
    | { readonly status: "refused"; readonly message: string }
    | undefined;
  readonly spendCeiling?: {
    readonly admit: SpendCeilingService["admit"];
    readonly settle: SpendCeilingService["settle"];
    readonly recordBackgroundSummaryUsage?: RecordBackgroundSummaryUsage;
  };
  /** The harness around a turn: stable instructions in front, the reply observed after. */
  /**
   * The person-memory block for this thread's turn, or undefined when the
   * turn gets none (memory off, the thread or its Project kept out, or a
   * principal other than a window on this host).
   */
  readonly personMemoryBlock?: (input: {
    readonly thread: ThreadWithCheckout;
    readonly windowId: WindowId;
    /** The turn starts a provider session that does not resume an earlier one. */
    readonly startsFreshSession: boolean;
  }) => string | undefined;
  /**
   * The instructions the person wrote for Octant, as standing blocks in their
   * order. Every turn gets them, whoever started it: they grant nothing.
   */
  readonly octantInstructionBlocks?: (input: {
    readonly thread: ThreadWithCheckout;
    /** Whether the thread reads as a coordinator now, so it gets orchestration. */
    readonly orchestrates: boolean;
  }) => ReadonlyArray<OctantInstructionsBlock>;
  /**
   * The review flows this thread reads, as one standing block placed after
   * the person's texts, or undefined when it reads none. Every turn of such a
   * thread gets it, whoever started the turn: it grants nothing.
   */
  readonly reviewFlowsBlock?: (input: {
    readonly thread: ThreadWithCheckout;
    /** Whether the thread reads as a coordinator now. */
    readonly coordinates: boolean;
  }) => ReviewFlowsBlock | undefined;
  /**
   * The background tasks a restart cut off on a thread, named once in the
   * next turn that launches on it. Absent, no turn carries the note.
   */
  readonly restartCutOffNotes?: RestartCutOffNotes;
  /**
   * The active Project memory entries this thread's turn carries, as a Chat
   * or folder turn in the Project does. Absent gives none.
   */
  readonly projectMemoryEntries?: (thread: ThreadWithCheckout) => ReadonlyArray<string>;
  /**
   * The repository's own instruction files for a turn Octant Harness runs.
   * Asked only for such a turn: every other runtime reads them itself.
   */
  readonly repositoryInstructions?: ReadRepositoryInstructions;
  /**
   * The Project's design system as this turn should see it, read from the
   * folder the runtime works in (a worktree carries its own `DESIGN.md`).
   * Absent, or undefined, gives none.
   */
  readonly designSystemContext?: (input: {
    readonly thread: ThreadWithCheckout;
    readonly root: string;
    readonly extraFolders: ReadonlyArray<string>;
  }) => Promise<DesignSystemTurnContext | undefined>;
  readonly nativeHarness?: {
    readonly contextFor: (scope: NativeHarnessTurnScope) => ReadonlyArray<ProviderContextBlock>;
    /** The turn's record of tool calls about to take effect (toolEffects/toolEffectLedger.ts). */
    readonly toolEffects?: (turn: {
      readonly threadId: string;
      readonly turnId: string;
    }) => TurnToolEffects;
    /** Octant Shield's record of the remote commands a runtime runs with its own shell tool. */
    readonly observeRemoteCommand?: (
      threadId: string,
      projectId: string | undefined,
      event: ProviderRuntimeEvent,
    ) => void;
    /** Absent means every turn is admitted. */
    readonly admitTurn?: (scope: NativeHarnessTurnScope) => NativeHarnessTurnAdmission;
    /** Checked again right before a prepared turn is accepted; counts it until it starts or stops. */
    readonly acceptTurn?: (scope: NativeHarnessTurnScope) => TurnAcceptance;
    readonly turnStarted: (scope: NativeHarnessTurnScope) => void;
    readonly predictionFor?: (
      scope: NativeHarnessTurnScope,
      signal: AbortSignal,
    ) => NativePromptPrediction | undefined;
    readonly hostRequestedInput?: (threadId: string) => boolean | undefined;
    /** Every turn's end, whatever its outcome, with what the turn cost and how it ran. */
    readonly turnEnded?: (scope: NativeHarnessTurnScope, turn?: TurnEndSummary) => void;
    readonly titleFirstTurn?: ThreadTitleRequest;
    readonly turnCompleted: (
      input: NativeHarnessTurnScope & {
        readonly text: string;
        readonly nativeNextMessages?: readonly string[] | undefined;
        readonly toolCalls: number;
        readonly turn?: TurnEndSummary;
      },
    ) => Promise<void>;
    readonly noteRetry?: (scope: NativeHarnessTurnScope, notice: HarnessRetryNotice) => void;
    readonly clearRetry?: (scope: NativeHarnessTurnScope) => void;
    /** Settles a harness question the person answered through the Code question surface. */
    readonly answerQuestion?: (
      threadId: string,
      questionId: string,
      answer: string,
    ) => void | "answered" | "question-not-found" | "already-settled" | "invalid-answer";
  };
  readonly recordExternalContentIngestion?: CodeAppManagedToolsOptions["recordExternalContentIngestion"];
  /**
   * Starts a thread on a checkout Project's current checkout at the Project's own
   * level, as New thread does there, with the model named. An import of an
   * outside session makes its thread through it; absent, nothing imports.
   */
  readonly startProjectThread?: (
    windowId: WindowId,
    input: {
      readonly projectId: ThreadWithCheckout["projectId"];
      readonly title: string;
      readonly model: {
        readonly providerInstanceId: ProviderInstanceId;
        readonly modelId: ProviderModelId;
      };
    },
  ) => Promise<
    | { readonly status: "started"; readonly thread: ThreadWithCheckout }
    | { readonly status: "refused"; readonly message: string }
  >;
  /**
   * Starts a thread bound to a server-discovered non-managed user-created
   * linked Git worktree for importing an outside CLI session that ran there.
   * Never creates a managed worktree or writes a `ManagedWorktreeReceipt`.
   */
  readonly startLinkedWorktreeImportThread?: (
    windowId: WindowId,
    input: {
      readonly projectId: ThreadWithCheckout["projectId"];
      readonly title: string;
      readonly model: {
        readonly providerInstanceId: ProviderInstanceId;
        readonly modelId: ProviderModelId;
      };
      readonly linkedWorktreePath: string;
    },
    actor?: EventActor,
  ) => Promise<
    | { readonly status: "started"; readonly thread: ThreadWithCheckout }
    | { readonly status: "refused"; readonly message: string }
  >;
  /**
   * Discovers user-created linked Git worktrees of a checkout Project's repository
   * strictly via `git worktree list --porcelain -z`, excluding Octant-managed
   * worktrees and missing/prunable entries.
   */
  readonly discoverExternalLinkedWorktrees?: (
    input: { readonly projectRoot: string; readonly expectedRepositoryId?: string },
    signal: AbortSignal,
  ) => Promise<ExternalLinkedWorktreeDiscoveryResult>;
  /**
   * Read-only host bindings for imported threads on user-created linked
   * worktrees. Used to keep external linked worktrees distinct from the
   * Project's main folder.
   */
  readonly externalLinkedWorktrees?: Pick<ExternalLinkedWorktreeStore, "loadSync">;
  /**
   * Whether `thread`'s `existing-worktree` checkout is the Project's own main
   * folder (never a linked worktree).
   */
  readonly isMainProjectCheckout?: (
    thread: ThreadWithCheckout,
    checkout: CodeCheckoutIdentity,
  ) => boolean;
  /**
   * The provider accounts first run may bring outside sessions in from: each
   * enabled instance whose driver keeps sessions, with the model a thread
   * imported from it starts with (absent when the person has chosen none for
   * that provider). First run has no asking thread to take them from.
   */
  readonly firstRunSessionAccounts?: () => ReadonlyArray<FirstRunSessionSource>;
  /** Archives a thread an import made and could not complete. */
  readonly archiveThread?: (windowId: WindowId, thread: ThreadWithCheckout) => Promise<void>;
  /** Marks a thread whose runtime read outside content with its own tools. */
  readonly outsideContentMarks?: RuntimeOutsideContentMarking;
  /** Journals the pushes and pull-request changes a runtime's own shell starts. */
  readonly forgeChanges?: RuntimeForgeChangeObserver;
  /**
   * Reads whether a thread has ingested untrusted external content. Used to
   * clamp harness-delegated approvals back to user-answered prompts when taint
   * is present. Absent means no taint reader is available, so
   * delegation is never enabled.
   */
  readonly readThreadExternalContentTaint?: (threadId: ThreadId) => {
    readonly externalContentIngested: boolean;
  };
  /**
   * Whether Strict is on for this thread now (`createStrictResolver`), read
   * at each launch and each decision. Absent reads as Strict, so a runtime
   * built without the resolver keeps every protection.
   */
  readonly resolveStrict?: (threadId: ThreadId) => boolean;
  /** The GitHub host a Project's repository lives on; github.com when absent. */
  readonly repositoryHost?: (
    projectId: ThreadWithCheckout["projectId"],
  ) => Promise<string | undefined>;
  /** Enterprise hosts the person's `gh` is signed in to. */
  readonly admittedGithubHosts?: () => ReadonlySet<string>;
  /**
   * Octant Shield, which answers a provider's approval prompts before the
   * person is asked when it is the thread's reviewer at Auto. Absent, or
   * answering nothing for a thread, every prompt goes to the person.
   */
  readonly shield?: ShieldReviewPort;
  /**
   * The person's Auto reviewer for a thread (its Project's, else Settings').
   * Octant Shield chosen means the provider's own reviewer stays off, so its
   * prompts reach Octant.
   */
  readonly chosenAutoReviewer?: (thread: ThreadWithCheckout) => AutoReviewer | undefined;
  /**
   * Resolves the cached provider capabilities for a thread's provider, so the
   * runtime can check `harnessAutoReview` without re-probing on every turn.
   * Absent means capabilities are unknown, so delegation is never enabled.
   */
  readonly resolveProviderCapabilities?: (
    thread: ThreadWithCheckout,
  ) => ProviderCapabilities | undefined;
  /**
   * What the next session of this thread may load of the provider's own
   * setup, from the account's switch, the Project's trust, and the thread's
   * level. Absent keeps every native feature off.
   */
  readonly resolveProviderNativeSetup?: (
    thread: ThreadWithCheckout,
  ) => ProviderNativeSetup | undefined;
  /**
   * The host's schedule for a thread's wake-ups, read at each session start;
   * absent, or answering undefined, offers the runtime no wake-up tool.
   */
  readonly resolveThreadWakeups?: (
    thread: ThreadWithCheckout,
  ) => ProviderWakeupSchedule | undefined;
  /**
   * Changes a thread's level for the window that approved the agent's ask,
   * through the thread's ordinary access command, journaled as the person's.
   * Answers whether it changed; absent, an approval changes nothing.
   */
  readonly changeThreadLevel?: (input: {
    readonly windowId: WindowId;
    readonly threadId: ThreadId;
    readonly executionPolicy: ProviderExecutionPolicy;
    readonly planReturnPolicy?: ProviderExecutionPolicy;
  }) => Promise<boolean>;
  /**
   * Keeps a thread's provider session past its turn while the runtime runs
   * background work. Absent, every session stops when its turn ends.
   */
  readonly outlivingSessions?: Pick<OutlivingSessions, "acquire" | "stopThread">;
  /** Whether the host opened this turn for one the runtime started by itself. */
  readonly isRuntimeStartedTurn?: (operationId: string) => boolean;
  /** Reads the `#thread` mentions a turn names, on that turn's own principal. */
  readonly resolveThreadMentionContext?: CodeOperationServiceOptions["resolveThreadMentionContext"];
  readonly resolveSideChatReturns?: CodeOperationServiceOptions["resolveSideChatReturns"];
  readonly projectForge?: (
    projectId: ThreadWithCheckout["projectId"],
    lookup?: "local",
  ) => Promise<"gitlab" | undefined>;
  readonly gitlabMergeRequests?: CodeOperationServiceOptions["gitlabMergeRequests"];
  readonly resolvePullRequestLineNotesAuthorship?: CodeOperationServiceOptions["resolvePullRequestLineNotesAuthorship"];
  /** Reads the `@file` mentions a turn names against this thread's bound root. */
  readonly resolveFileMentionContext?: CodeOperationServiceOptions["resolveFileMentionContext"];
  /** Takes the notes the user pointed at the running product into the next turn. */
  readonly takeProductFeedbackForTurn?: CodeOperationServiceOptions["takeProductFeedbackForTurn"];
  readonly markTurnTyped?: CodeOperationServiceOptions["markTurnTyped"];
  readonly takeIssueContextFramed?: CodeOperationServiceOptions["takeIssueContextFramed"];
  readonly peekIssueContextFramed?: CodeOperationServiceOptions["peekIssueContextFramed"];
  readonly consumeIssueContextFramed?: CodeOperationServiceOptions["consumeIssueContextFramed"];
  /** Reads the agent messages waiting for a thread into its next turn. */
  readonly carryAgentMessages?: CodeOperationServiceOptions["carryAgentMessages"];
  readonly isCoordinatorThread?: CodeOperationServiceOptions["isCoordinatorThread"];
  readonly coordinatorContext?: CodeOperationServiceOptions["coordinatorContext"];
  readonly coordinatorScopeOriginOf?: CodeOperationServiceOptions["coordinatorScopeOriginOf"];
  /** The origin a turn holds now, less what it lost since it started. */
  readonly coordinatorScopeOriginOfTurn: CodeOperationServiceOptions["coordinatorScopeOriginOfTurn"];
  /** Records that a provider has accepted the turn carrying those messages. */
  readonly confirmAgentMessagesDelivered?: CodeOperationServiceOptions["confirmAgentMessagesDelivered"];
  /**
   * The Project checkout a run comes home to. The host resolves the path; this
   * runtime observes its branch and cleanliness itself, so the merge gate reads
   * the checkout as it stands rather than as the caller last saw it.
   */
  readonly resolveBaseCheckoutRoot?: (thread: ThreadWithCheckout) => Promise<string | undefined>;
  /**
   * Reads a fork's source conversation through the fork point for a text
   * handoff, through the selector a provider switch uses. Absent means this
   * host cannot carry a conversation into a fork, so a fork's first turn that
   * cannot take up the source's own session is refused, naming that reason.
   */
  readonly forkContext?: CodeForkConversationReader;
  readonly forkGoal?: (id: ThreadId) => ThreadGoal | undefined;
  /**
   * Reads a fork's own turns for a merge back into the thread it was forked
   * from, through the same selector. Absent means this host cannot merge a
   * fork's conversation back, so a merge is refused as unsupported.
   */
  readonly forkMergeBackContext?: CodeForkMergeBackReader;
  /**
   * Starts a fork's first provider session from the source's own
   * conversation through the fork point, returning the cursor that resumes
   * it. Undefined when the provider cannot take that up exactly, in which
   * case the fork reads the source's history as text instead.
   */
  readonly forkProviderSession?: (input: {
    readonly fork: ThreadWithCheckout;
    readonly origin: NonNullable<ThreadWithCheckout["forkedFrom"]>;
    readonly sessionId: ProviderSessionId;
    readonly checkoutRoot: string;
    readonly secrets: ReadonlyArray<string>;
  }) => Promise<ProviderResumeCursor | undefined>;
  /**
   * Where a completed turn ends in its runtime's own session, as the journal
   * recorded it, for a driver that copies its own session (`forkSession`).
   * Absent, or undefined for a turn, means that turn goes back as text.
   */
  readonly nativeTurnAnchor?: (
    threadId: ThreadId,
    operationId: string,
  ) =>
    | {
        readonly providerInstanceId: ProviderInstanceId;
        readonly resumeCursor: ProviderResumeCursor;
        readonly anchor: string;
      }
    | undefined;
  readonly resolveProfileSkills?: CodeOperationServiceOptions["resolveProfileSkills"];
  readonly resolveSelectedExtensions?: CodeOperationServiceOptions["resolveSelectedExtensions"];
  readonly pinnedExtensionIds?: CodeOperationServiceOptions["pinnedExtensionIds"];
  readonly suppressedExtensionIds?: CodeOperationServiceOptions["suppressedExtensionIds"];
  /**
   * Where a curated scaffold runs. Absent on a host that offers none, which
   * refuses the operation rather than running a generator nobody configured.
   */
  readonly scaffoldProcess?: {
    readonly execute: ProcessTestPort["execute"];
    /** Variables the generator needs, notably where to keep its package cache. */
    readonly environment: Readonly<Record<string, string>>;
  };
}

export interface CodeOperationRuntime {
  /** How many approvals running turns wait on. */
  readonly pendingApprovalCount?: () => number;
  readChangesSinceMessage?(
    windowId: WindowId,
    query: CodeChangesSinceMessageQuery,
    call: { readonly signal: AbortSignal; readonly admissionCurrent: () => boolean },
  ): Promise<CodeChangesSinceMessageResult>;
  providerFileReview?(
    windowId: WindowId,
    request: CodeProviderFileReviewCall,
    current: () => boolean,
    signal?: AbortSignal,
  ): Promise<CodeProviderFileReviewResult>;
  execute(
    windowId: WindowId,
    command: unknown,
    options?: CodeOperationExecuteOptions,
  ): Promise<CodeOperationResult>;
  /** Subscribe to repository test runs that exit 0 with verdict `passed`. */
  readonly onRepositoryTestPassed?: (listener: RepositoryTestPassedListener) => () => void;
  /** The host's automatic pull of a Project's own folder; see `CodeOperationService`. */
  pullProjectFolder?: CodeOperationService["pullProjectFolder"];
  readonly withOfficeSave?: CodeOperationService["withOfficeSave"];
  inspectTerminal(
    windowId: WindowId,
    input: import("@octant/contracts").CodeTerminalInspectionRequest,
  ): Promise<import("@octant/contracts").CodeTerminalInspection>;
  /**
   * Follow a terminal's output live, outside the journal. The authority check
   * runs before the stream exists, so a refusal still has a status to become.
   */
  watchTerminal(
    windowId: WindowId,
    input: import("@octant/contracts").CodeTerminalLiveRequest & {
      readonly signal?: AbortSignal | undefined;
    },
  ): Promise<AsyncIterable<import("@octant/contracts").CodeTerminalLiveFrame>>;
  /** End the live output streams a window holds, because its capability was revoked. */
  revokeTerminalStreams(windowId: WindowId): void;
  subscribe(
    windowId: WindowId,
    threadId: ThreadId,
    operationId: CodeOperationId,
    afterCursor: number,
    limit: number,
    signal?: AbortSignal,
  ): Promise<readonly import("@octant/contracts").CodeOperationEventFrame[]>;
  /** Whether a read of this operation waits for its next frame; see `CodeOperationService`. */
  readonly holdsRead?: CodeOperationService["holdsRead"];
  readRepositoryTestStatus(
    windowId: WindowId,
    threadId: ThreadId,
    checkoutId: import("@octant/contracts").CodeCheckoutId,
  ): Promise<import("@octant/contracts").CodeRepositoryTestStatus>;
  createReviewFinding?: ReviewFindingService["create"];
  resolveReviewTarget?: CodeOperationService["resolveReviewTarget"];
  retainPullRequestDiff?: CodeOperationService["retainPullRequestDiff"];
  conversation(
    windowId: WindowId,
    threadId: ThreadId,
    afterCursor: number,
    limit: number,
  ): Promise<CheckoutConversationPage>;
  /**
   * Host-wide checkout conversation page for local-owner host export only.
   * Ordinary routes must keep calling `conversation`.
   */
  conversationForHostExport?(
    threadId: ThreadId,
    afterCursor: number,
    limit: number,
  ): Promise<CheckoutConversationPage>;
  /**
   * One page of the thread's own turns, newest first in reading order, under
   * the same two checks as the forward read. A refused anchor is a value: the
   * client starts again from the newest page.
   */
  conversationWindow(
    windowId: WindowId,
    threadId: ThreadId,
    request: CheckoutConversationWindowRequest,
  ): Promise<CheckoutConversationWindowRead>;
  /**
   * One page of a turn's kept steps, past the 64 the conversation page
   * carries, under the same two checks as the conversation reads. An operation
   * that is not a turn of the thread is a value, not a failure.
   */
  turnSteps(
    windowId: WindowId,
    threadId: ThreadId,
    operationId: CodeOperationId,
    request: CheckoutConversationTurnStepsRequest,
  ): Promise<CheckoutTurnStepsRead>;
  /**
   * Merge a fork's conversation back into the thread it was forked from, for
   * that thread's next turn to carry. Refusals are values.
   */
  mergeForkContext?(
    windowId: WindowId,
    forkThreadId: ThreadId,
    throughOperationId: string,
    contextInputPolicy?: ConversationInputPolicy,
  ): Promise<CodeForkMergeBackOutcome>;
  /** The files a fork of `source` at `throughOperationId` starts from. */
  forkPoint(
    windowId: WindowId,
    source: ThreadWithCheckout,
    throughOperationId: string,
  ): Promise<CodeForkPoint>;
  /** The thread's checkout as it stands now, captured as Git trees; see `forkPoint`. */
  checkoutCapture(windowId: WindowId, source: ThreadWithCheckout): Promise<CodeCheckoutCapture>;
  readEvidence(
    windowId: WindowId,
    threadId: ThreadId,
    operationId: CodeOperationId,
    contentId: CodeEvidenceContentId,
    admissionCurrent?: () => boolean,
  ): Promise<{ readonly bytes: Uint8Array; readonly digest: string; readonly byteLength: number }>;
  /**
   * Host-wide Code evidence read for local-owner host export only.
   * Ordinary routes must keep calling `readEvidence`.
   */
  readEvidenceForHostExport?(
    threadId: ThreadId,
    operationId: CodeOperationId,
    contentId: CodeEvidenceContentId,
  ): Promise<{ readonly bytes: Uint8Array; readonly digest: string; readonly byteLength: number }>;
  readEvidenceBatch?(
    windowId: WindowId,
    input: CodeEvidenceBatchRequest,
    admissionCurrent?: () => boolean,
  ): Promise<CodeEvidenceBatchResponse>;
  prepareApproval(
    windowId: WindowId,
    request: CodeOperationApprovalRequest,
  ): Promise<CodeOperationApprovalChallenge | undefined>;
  confirmApproval(
    windowId: WindowId,
    confirmation: CodeOperationApprovalConfirmation,
  ): Promise<CodeOperationApprovalReceipt | undefined>;
  cancelApproval?(windowId: WindowId, confirmation: CodeOperationApprovalConfirmation): void;
  validateAppleApproval(windowId: WindowId, request: AppleActionRequest): Promise<boolean>;
  validateAndroidApproval(windowId: WindowId, request: AndroidEmulatorRequest): Promise<boolean>;
  /** Whether a person at this window confirmed exactly this device lease. */
  revokeApprovals(windowId: WindowId): void;
  /**
   * Shows a native-harness question on the thread's running turn so it is
   * answered through the same inline surface as a provider's own question.
   * False when the thread has no running turn.
   */
  raiseHarnessQuestion?(input: {
    readonly threadId: string;
    readonly questionId: string;
    readonly questionnaire?: Questionnaire;
    readonly prompt: string;
    readonly options: ReadonlyArray<string>;
  }): boolean;
  /**
   * Takes a native-harness question off the thread's inline surface once the
   * harness has settled it some other way (an answer from another surface,
   * expiry, or cancellation), so it is no longer listed or answerable here.
   */
  withdrawHarnessQuestion?(input: { readonly threadId: string; readonly questionId: string }): void;
  /**
   * Every approval and question a running turn is waiting on that this window
   * could answer through `execute`, under the same scope those answers pass.
   * With `onUnopened`, also those in Projects it may browse but has not opened,
   * each named to that callback, whose answers `execute` refuses.
   */
  pendingRequests?(
    windowId: WindowId,
    onUnopened?: (request: PendingRequest) => void,
  ): Promise<ReadonlyArray<PendingRequest>>;
  /**
   * Passive, synchronous, side-effect-free lookup of live pending approvals and
   * questions for one thread. Never triggers second-opinion model calls.
   */
  passivePendingRequestsForThread?(threadId: string): ReadonlyArray<CheckoutTurnPendingRequest>;
  /**
   * Gives up the app-managed tool asks (a Browser session, a device effect, a
   * terminal command, a pull-request change) a thread's turn is parked on,
   * when the thread is archived or deleted. They wait with no expiry, so the
   * archive is one of the ways they end.
   */
  withdrawThreadAsks?(threadId: string): void;
  /**
   * Whether this window's `start-provider-turn` would pass its scope on the
   * thread's checkout; with `browsed`, whether it would once the window opens it.
   */
  admitsTurn?(
    windowId: WindowId,
    thread: Pick<ThreadWithCheckout, "id" | "checkoutId">,
    projectReach?: CodeProjectReach,
  ): Promise<boolean>;
  /**
   * Whether the thread's running turn waits on an approval or a question that
   * `pendingRequests` would list. It ends the moment the answer is taken, so
   * the board moves the thread back to In progress on the same read that sees
   * the request gone.
   */
  turnAwaitsPerson?(threadId: string): boolean;
  /** Whether the turn that raised this request can still take its answer. */
  hasOpenTurnRequest?(input: {
    readonly threadId: string;
    readonly operationId: string;
    readonly ask: "approval" | "input";
    readonly requestId: string;
  }): boolean;
  /** What that turn asks: an approval stops it before any question it also asked. */
  turnAwaiting?(threadId: string): "approval" | "user-input" | undefined;
  /** Whether archiving the thread withdraws everything that turn asks. */
  turnAsksEndOnArchive?(threadId: string): boolean;
  /** Shows one Octant Shield decision on the thread's running turn. */
  recordShieldReview?(input: {
    readonly threadId: string;
    readonly summary: string;
    readonly decision: ShieldDecision;
  }): void;
  /**
   * Settles as interrupted every provider turn of the thread that a host
   * restart left reading running or waiting, when nothing is running it now.
   * The harness session lifts its recovery by settling the same cut-off turn
   * on its side; this is the transcript's half, so the turn shows how it ended
   * instead of waiting for a person who can no longer answer it.
   */
  settleCutOffTurns?(threadId: string): void;
  /**
   * Settles one operation a host restart cut off, by its id alone, for the
   * host caller that owns it. Every other operation on the thread, and its
   * open asks, are left as they are. Repeatable: a second call appends nothing.
   * With `agentGone` the turn's agent had ended before the restart, so the turn
   * reads as failed, not as cut off.
   */
  settleCutOffOperation?(
    threadId: string,
    operationId: string,
    options?: { readonly agentGone?: boolean },
  ): Promise<CodeCutOffOperationSettlement>;
  /** The operation is running or being prepared in this process. */
  operationLive?(operationId: string): boolean;
  /** One operation's records by its id alone; see `CodeOperationService.observeOperation`. */
  observeOperation?(operationId: string): CodeOperationObservation;
  /**
   * The host's own interrupt of one operation, which writes no stop marker;
   * see `CodeOperationService.interruptOperation`. Never a command or a route.
   */
  interruptOperation?(input: {
    readonly threadId: ThreadId;
    readonly operationId: CodeOperationId;
  }): Promise<"interrupted" | "not-found" | "ended">;
  /** The thread has a provider turn running or being prepared in this process. */
  turnUnderWay?(threadId: string): boolean;
  /**
   * Looks once, as `scopeId`, at the remote of every thread holding a push or
   * pull request step whose outcome a restart left unknown, and settles each
   * step the remote proves either way. At most
   * `UNCONFIRMED_STEP_SETTLEMENT_CONCURRENCY` threads are looked at together,
   * and each step's reads stop after `stepTimeoutMs`; a step whose remote
   * does not answer in time stays unconfirmed. Resolves when every thread was
   * looked at or `signal` aborted; never rejects.
   */
  settleUnconfirmedSteps?(
    scopeId: WindowId,
    options: { readonly signal: AbortSignal; readonly stepTimeoutMs?: number },
  ): Promise<void>;
  /**
   * The thread as its running turn may use it: a turn keeps the posture it
   * started under, so a later wider grant does not reach its tool calls.
   */
  threadWithActiveTurnPosture?(
    thread: import("@octant/contracts").ThreadWithCheckout,
  ): import("@octant/contracts").ThreadWithCheckout;
  /**
   * Whether the thread's agent, or a helper acting for it, may run a device
   * effect of this kind now with no card: the thread is on Auto, or a person
   * allowed its device actions for the session. Never under Strict.
   */
  deviceEffectSettled?(windowId: WindowId, threadId: ThreadId, kind: string): boolean;
  /**
   * Whether a turn on the thread is being prepared, runs, or waits on the
   * person. A compaction is refused meanwhile.
   */
  turnInProgress?(threadId: string): boolean;
  /**
   * True when the thread currently runs a host-scope turn that is NOT an
   * admitted local coordinator/worker turn (e.g. a routine or peer-member action), so Browser's service layer keeps it unattended.
   */
  hasUnattendedHostTurn?(threadId: string): boolean;
  /**
   * Whether a terminal of the thread is starting or running: a shell can hold
   * the thread's folder with no turn going.
   */
  terminalRunning?(threadId: string): boolean;
  /** Live running terminal counts keyed by checkout thread id, for sidebar rows. */
  runningTerminalCounts?(): ReadonlyMap<string, number>;
  /** Ends the shells a thread started under a checkout it has moved off. */
  endThreadTerminalsIn?(left: {
    readonly threadId: ThreadId;
    readonly checkoutId: CodeCheckoutId;
  }): Promise<void>;
  /**
   * The provider session a compaction of the thread resumes: the one its next
   * turn would resume, in the checkout that turn would run in.
   */
  readonly compactionSessions?: {
    /** Whether the thread has such a session. Reads stored facts only. */
    readonly exists: (threadId: string) => boolean;
    /** How full its window was at the thread's latest usage report, and when. */
    readonly occupancy: (
      threadId: string,
    ) =>
      | { readonly tokens: number; readonly observedAt: string; readonly contextWindow?: number }
      | undefined;
    /**
     * How to open it, under the asking window's authority over the thread's
     * checkout; undefined when that window may not, or the session is gone.
     */
    readonly open: (
      threadId: string,
      windowId: WindowId | undefined,
    ) => Promise<
      { readonly acquire: ProviderAcquireInput; readonly resume: ProviderSessionResume } | undefined
    >;
  };
  /**
   * Starting an empty thread from a session its provider keeps for the same
   * account and folder, begun outside Octant. Each answers under the asking
   * window's authority over the thread's Project and checkout.
   */
  readonly nativeSessions?: {
    readonly list: (
      windowId: WindowId,
      threadId: ThreadId,
      before?: CodeNativeSessionsBefore,
    ) => Promise<CodeNativeSessions>;
    readonly adopt: (
      windowId: WindowId,
      threadId: ThreadId,
      nativeSessionId: CodeNativeSessionId,
      /** Who asked: the local person or the paired device; absent, the host. */
      actor?: EventActor,
    ) => Promise<AdoptCodeNativeSessionResult>;
    /**
     * Makes one of the Project's outside sessions a new thread of its own,
     * asked from an empty thread on the Project's folder, on that thread's
     * provider and model. A session a thread already holds is skipped.
     */
    readonly import: (
      windowId: WindowId,
      threadId: ThreadId,
      nativeSessionId: CodeNativeSessionId,
      actor?: EventActor,
      /** The session the client listed just before it: where to look first. */
      before?: CodeNativeSessionsBefore,
    ) => Promise<ImportCodeNativeSessionResult>;
    /**
     * First run's import, with no asking thread: it lists a Project's own
     * folder through each account and imports only the ids named, each as a
     * thread of the Project on the account that holds it.
     */
    readonly firstRun?: {
      readonly list: (
        windowId: WindowId,
        request: ListFirstRunSessions,
      ) => Promise<FirstRunSessionList>;
      readonly import: (
        windowId: WindowId,
        request: ImportFirstRunSessions,
        actor?: EventActor,
      ) => Promise<ImportFirstRunSessionsResult>;
    };
  };
  close(): Promise<void>;
  reconcile?: () => Promise<void>;
  /**
   * The host's terminals, shared with Project terminals so one receipt store,
   * one reconcile, and one shutdown cover every shell the host started.
   */
  readonly terminals?: TerminalService;
}

/**
 * Starts the host's look at unconfirmed steps and returns at once, so a slow
 * or unreachable remote never holds start-up. `stop` ends the look and
 * resolves once it has let go; the steps it had not settled stay unconfirmed.
 */
export function beginUnconfirmedStepSettlement(
  runtime: Pick<CodeOperationRuntime, "settleUnconfirmedSteps"> | undefined,
  scopeId: WindowId,
): { readonly stop: () => Promise<void> } {
  const look = new AbortController();
  const settled =
    runtime?.settleUnconfirmedSteps?.(scopeId, { signal: look.signal }) ?? Promise.resolve();
  return {
    stop: async () => {
      look.abort();
      await settled;
    },
  };
}

export function createCodeOperationRuntime(
  options: CodeOperationRuntimeOptions,
): CodeOperationRuntime {
  /** Each start's spend reservation, under the start's own operation. */
  const spendReservations = new Map<string, ReturnType<typeof decodeSpendCeilingReservationId>>();
  const events = new CodeOperationEventStore({
    journal: options.persistence.journal,
    actor: options.actor,
    clock: options.clock,
    uuid: options.uuid,
  });
  const runtimeWork = new CheckoutRuntimeWorkRecorder({
    journal: options.persistence.journal,
    readVersion: options.persistence.readCheckoutRuntimeWorkAggregateVersion,
    actor: options.actor,
    clock: options.clock,
    uuid: options.uuid,
  });
  const reportRuntimeFolderThreadFailure =
    options.reportRuntimeFolderThreadFailure ??
    ((failure: CheckoutRuntimeWorkRecordFailure) => {
      console.warn(`Code runtime work record ${failure.kind}.`);
    });
  const observeRuntimeWorkOutcome = (outcome: CheckoutRuntimeWorkRecordOutcome): void => {
    if (outcome.status !== "failed") return;
    try {
      reportRuntimeFolderThreadFailure(outcome);
    } catch {
      // Diagnostics must never replace the operation result they describe.
    }
  };
  const roots = new Map<
    string,
    Awaited<ReturnType<CodeOperationAuthorityPort["resolveCheckoutRoot"]>>
  >();
  const authority: CodeOperationAuthorityPort = {
    readHistoryThread: (threadId) => options.persistence.readThreadWithCheckout(threadId),
    readThread: (threadId) =>
      threadMoveHeld(options.persistence.journal, threadId)
        ? undefined
        : options.persistence.readThreadWithCheckout(threadId),
    effectiveThread: (windowId, thread) =>
      options.sessionAuthority?.effectiveThread(windowId, thread) ?? thread,
    readCheckout: (checkoutId) => options.persistence.readCodeCheckout(checkoutId),
    canAccessProject: options.windowAccess.canAccessProject,
    ...(options.windowAccess.canBrowseProject === undefined
      ? {}
      : { canBrowseProject: options.windowAccess.canBrowseProject }),
    ...(options.cleanedUpWorktree === undefined
      ? {}
      : { cleanedUpWorktree: options.cleanedUpWorktree }),
    ...(options.windowAccess.currentProjectAccess === undefined
      ? {}
      : { currentProjectAccess: options.windowAccess.currentProjectAccess }),
    ...(options.windowAccess.retainProjectAccess === undefined
      ? {}
      : { retainProjectAccess: options.windowAccess.retainProjectAccess }),
    approvalContextDigest: async (_windowId, command, thread, checkout) => {
      const context = await approvalContext(options, command, thread, checkout);
      return context === undefined ? undefined : approvalContextDigest(context);
    },
    resolveCheckoutRoot: async (windowId, thread, checkout, signal) => {
      const resolved = await options.resolveCheckoutRoot(windowId, thread, checkout, signal);
      const folders = await extraFoldersForThread(thread);
      const root =
        resolved === undefined || folders.length === 0
          ? resolved
          : { ...resolved, extraFolders: folders };
      roots.set(String(thread.id), root);
      return root;
    },
  };
  const approvalStore =
    options.approvalValidator === undefined
      ? (options.approvalStore ??
        new CodeOperationApprovalStore({
          uuid: options.uuid,
          now: () => Date.parse(options.clock()),
        }))
      : undefined;
  const approvalValidator = options.approvalValidator ?? approvalStore;

  const terminalProcessPort = options.terminalProcessPort ?? new TerminalProcessPort();
  const terminal = new TerminalService({
    port: terminalProcessPort,
    githubLaunch: (projectId) =>
      projectGithubLaunch(() => {
        const project = options.readProject?.(projectId);
        return project?.type === THREAD_ROUTE.checkout ? project.githubProfile : undefined;
      }, options.githubAccounts)(new AbortController().signal),
    inheritedEnvironment: options.inheritedEnvironment ?? process.env,
    credentials: {
      resolve: async (reference) => {
        const hostCredential = async (hostReference: string) => {
          const value = await options.credentialResolver.resolve(hostReference);
          if (value === undefined) throw new Error("Credential is unavailable.");
          return value;
        };
        return options.terminalBrowserGrants === undefined
          ? hostCredential(reference)
          : options.terminalBrowserGrants.resolveCredential(reference, hostCredential);
      },
    },
  });
  const testProcess = options.repositoryTestProcessPort ?? new RepositoryTestProcessPort();
  const testRunner = new RepositoryTestRunner({
    execute: (input, signal) => testProcess.execute(input, signal),
    readArtifact: (input) => testProcess.readArtifact(input),
    now: options.clock,
    newId: options.uuid,
  });
  const testDiscovery = options.repositoryTestDiscovery ?? new RepositoryTestDiscoveryService();
  const extraFoldersOf = (projectId: string | undefined): ReadonlyArray<string> =>
    projectId === undefined
      ? []
      : (options.readProjectExtraFolders?.(projectId as ThreadWithCheckout["projectId"]) ?? []);
  const extraFoldersForThread = async (
    thread: ThreadWithCheckout,
  ): Promise<ReadonlyArray<string>> =>
    options.readThreadExtraFolders !== undefined
      ? await options.readThreadExtraFolders(thread)
      : extraFoldersOf(thread.projectId);
  const repositoryTests: CodeOperationServiceOptions["repositoryTests"] = {
    discover: (input) => testDiscovery.discover(input),
    run: async (input) => {
      const thread = options.persistence.readThreadWithCheckout(input.threadId);
      const extraFolders =
        thread === undefined
          ? extraFoldersOf(input.projectId)
          : await extraFoldersForThread(thread);
      return testRunner.run({ ...input, extraFolders });
    },
  };
  const scaffoldProcess = options.scaffoldProcess;
  const scaffolds =
    scaffoldProcess === undefined
      ? undefined
      : scaffoldRunnerPort(
          new ScaffoldRunner({
            entryExists: scaffoldEntryExists,
            makeDirectory: makeScaffoldDirectory,
            availableTools: () => resolveAvailableTools(curatedScaffoldTools()),
            execute: (input, signal) =>
              scaffoldProcess
                .execute(
                  { ...input, environment: scaffoldProcess.environment },
                  ...(signal === undefined ? [] : [signal]),
                )
                .then((result) => ({
                  termination: result.termination,
                  exitCode: result.exitCode,
                  // A generator narrates on both streams; the user reads one log.
                  output: concatenatedOutput(result.stdout, result.stderr),
                })),
            now: options.clock,
          }),
        );
  const observation = options.gitObservationPort ?? new GitObservationPort();
  const mutation = options.gitMutationPort ?? new GitMutationPort();
  const gitService = new GitService(observation, mutation);
  const git = {
    ...codeOperationGitPort(gitService),
    draft: (input) => draftDeliveryText(options, gitService, input),
  } satisfies CodeOperationGitPort;
  const pullRequests = options.pullRequestPort ?? createPullRequestPort(options);
  const reviewFindings = new ReviewFindingService({
    persistence: options.persistence,
    access: options.windowAccess,
    files: {
      ...options.reviewFiles,
      resolveDiff: async (windowId, input) => {
        if (input.anchor === undefined || input.location.kind !== "line") return undefined;
        try {
          return await service.resolveReviewTarget(windowId, {
            threadId: input.threadId,
            checkoutId: input.checkoutId,
            reviewOperationId: input.anchor.reviewOperationId,
            ...(input.anchor.revision.kind === "turn-capture"
              ? { captureCursor: input.anchor.revision.captureCursor }
              : {}),
            path: input.path,
            side: input.anchor.side,
            line: input.location.line,
          });
        } catch {
          return undefined;
        }
      },
    },
    uuid: options.uuid,
    clock: options.clock,
  });
  const ownership = new CheckoutTurnOwnership<ActiveTurn>(options.activeTurns);
  const turns = new RuntimeTurnController({
    ownership,
    options,
    events,
    roots,
    gitService,
    runtimeWork,
    observeRuntimeWorkOutcome,
    spendReservations,
    approvalStore,
  });
  const authorityForTurn: CodeOperationAuthorityPort = {
    ...authority,
    effectiveThread: (windowId, thread) => {
      const session = authority.effectiveThread?.(windowId, thread) ?? thread;
      return turns.threadWithActiveTurnPosture(session);
    },
  };
  const checkoutCommands = createCodeCheckoutCommands({
    platform: options.platform,
    readAccess: (windowId, threadId) => {
      const stored = options.persistence.readThreadWithCheckout(threadId);
      if (stored === undefined) return undefined;
      return {
        access: authorityForTurn.effectiveThread?.(windowId, stored) ?? stored,
        strict: options.resolveStrict?.(stored.id) ?? true,
      };
    },
    readRuntimeWorks: options.persistence.readCheckoutRuntimeWorks,
    runtimeWork,
    observeRuntimeWorkOutcome,
  });
  /**
   * Refuses to start a turn on an endpoint while Octant Harness is off. A
   * request whose turn was already taken goes on, and is answered with that
   * turn.
   */
  const requireAccountRunsThreads = (
    thread: ThreadWithCheckout,
    requested?: CodeOperationId,
  ): void => {
    const message = harnessOffRefusal(
      options.persistence,
      options.readProviderInstance?.(thread.providerInstanceId),
    );
    if (message === undefined) return;
    if (
      requested !== undefined &&
      (ownership.running(requested) !== undefined || service.answersStart(thread.id, requested))
    )
      return;
    throw new CheckoutThreadServiceError(
      decodeCheckoutThreadFailure({ category: "unavailable", message }),
    );
  };
  const service = new CodeOperationService({
    authority: authorityForTurn,
    requireAccountRunsThreads,
    stoppedTurn: (threadId) => {
      const latest = options.persistence
        .readCheckoutRuntimeWorks(threadId)
        .filter(({ work }) => work.kind === "provider-turn")
        .at(-1);
      return latest?.work.state === "waiting"
        ? readCodeProviderTurnRecordedState(options.persistence.journal, String(latest.work.id))
        : undefined;
    },
    ...(options.repositoryHost === undefined ? {} : { repositoryHost: options.repositoryHost }),
    ...(options.admittedGithubHosts === undefined
      ? {}
      : { admittedGithubHosts: options.admittedGithubHosts }),
    ...(options.projectHooksBeforeCommit === undefined
      ? {}
      : { projectHooksBeforeCommit: options.projectHooksBeforeCommit }),
    ...(options.continueImportedThread === undefined
      ? {}
      : { continueImportedThread: options.continueImportedThread }),
    ...(options.admitPrompt === undefined ? {} : { admitPrompt: options.admitPrompt }),
    ...(options.platform === undefined ? {} : { platform: options.platform }),
    threadStrict: (thread: ThreadWithCheckout) => options.resolveStrict?.(thread.id) ?? true,
    providerDriverKind: async (thread: ThreadWithCheckout) =>
      (await options.resolveProviderDriver(thread))?.kind,
    ...(options.readProviderInstance === undefined
      ? {}
      : {
          providerSignIn: (thread: ThreadWithCheckout) =>
            options.readProviderInstance?.(thread.providerInstanceId),
        }),
    ...(checkoutCommands.unconfirmedSteps === undefined
      ? {}
      : { unconfirmedSteps: checkoutCommands.unconfirmedSteps }),
    ...(options.holdsServerThread === undefined
      ? {}
      : { holdsServerThread: options.holdsServerThread }),
    ...(options.transferServerAttachments === undefined
      ? {}
      : { transferServerAttachments: options.transferServerAttachments }),
    ...(options.serverTerminalLogin === undefined
      ? {}
      : { serverTerminalLogin: options.serverTerminalLogin }),
    ...(options.serverGit === undefined
      ? {}
      : {
          serverGit: (thread: ThreadWithCheckout) => {
            const serverGit = options.serverGit?.(thread);
            return serverGit === undefined ? undefined : codeOperationGitPort(serverGit);
          },
        }),
    ...(options.serverRepositoryTests === undefined
      ? {}
      : { serverRepositoryTests: options.serverRepositoryTests }),
    ...(options.modelRule === undefined ? {} : { modelRule: options.modelRule }),
    ...(options.projectAccessLimit === undefined
      ? {}
      : { projectAccessLimit: options.projectAccessLimit }),
    ...(options.agentRuns === undefined ? {} : { agentRuns: options.agentRuns }),
    ...(options.sideTaskReports === undefined ? {} : { sideTaskReports: options.sideTaskReports }),
    ...(options.helperQuestions === undefined ? {} : { helperQuestions: options.helperQuestions }),
    ...(options.onSideTaskReportAdmitted === undefined
      ? {}
      : { onSideTaskReportAdmitted: options.onSideTaskReportAdmitted }),
    ...(options.workerRequests === undefined ? {} : { workerRequests: options.workerRequests }),
    onScopedOperation: ({ windowId, command, executeOptions, resent }) => {
      if (command.kind !== "start-provider-turn") {
        checkoutCommands.onScopedOperation(command, executeOptions);
        return;
      }
      // Bringing the thread back comes before any runtime-work record: a
      // reset that fails must leave no "running" record behind for a turn
      // that never starts.
      // The host's own limit-recovery dispatch is not the person re-engaging,
      // so it must not wake a snooze or reopen a completion the way their
      // turn would; the spent limit-owned snooze goes in the settle instead.
      // A side task's report, a remote helper's result or a helper's question
      // is not the person either, and one the thread cannot take yet is
      // retried, so it changes the rest only once admitted.
      if (resent === true) options.onTurnResent?.(command.operationId);
      if (
        executeOptions?.limitRecovery !== true &&
        command.delivery?.kind !== "side-task-report" &&
        command.delivery?.kind !== "delegation-result" &&
        command.delivery?.kind !== "helper-question"
      ) {
        options.onProviderTurnRequested?.(command.threadId);
        if (!isRoutineHostScope(windowId)) options.onPersonTurnRequested?.(command.threadId);
      }
    },
    ...(approvalValidator === undefined ? {} : { approvals: approvalValidator }),
    ...(options.inspectMovedTurn === undefined
      ? {}
      : { inspectMovedTurn: options.inspectMovedTurn }),
    ...(options.prepareWorktree === undefined ? {} : { prepareWorktree: options.prepareWorktree }),
    ...(options.checkoutObserved === undefined
      ? {}
      : { checkoutObserved: options.checkoutObserved }),
    terminals: terminal,
    ...(options.terminalBrowserGrants === undefined
      ? {}
      : { terminalBrowserGrants: options.terminalBrowserGrants }),
    ...(options.providerTerminal === undefined
      ? {}
      : { providerTerminal: options.providerTerminal }),
    repositoryTests,
    ...(scaffolds === undefined ? {} : { scaffolds }),
    git,
    pullRequests,
    ...(options.standingMergeAllowance === undefined
      ? {}
      : { standingMergeAllowance: options.standingMergeAllowance }),
    ...(options.projectForgeChoices === undefined
      ? {}
      : { projectForgeChoices: options.projectForgeChoices }),
    ...(options.readThreadExternalContentTaint === undefined
      ? {}
      : {
          // The mark adds the ask before a comment only under Strict; outside
          // it the Project's switch and the level decide as before the mark.
          threadReadOutsideContent: (thread: ThreadWithCheckout) =>
            options.readThreadExternalContentTaint?.(thread.id).externalContentIngested !== false &&
            (options.resolveStrict?.(thread.id) ?? true),
        }),
    ...(options.recordExternalContentIngestion === undefined
      ? {}
      : { recordReviewContent: options.recordExternalContentIngestion }),
    reviewFindings: {
      list: (windowId, threadId) => reviewFindings.list(windowId, threadId),
      create: (windowId, input, admissionCurrent, actor) =>
        reviewFindings.create(windowId, input, admissionCurrent, actor),
      changeState: (windowId, input, admissionCurrent, actor) =>
        reviewFindings.changeState(
          windowId,
          {
            ...input,
            findingId: decodeCodeReviewFindingId(input.findingId),
          },
          admissionCurrent,
          actor,
        ),
    },
    turns,
    evidence: options.evidence,
    ...(options.attachments === undefined ? {} : { attachments: options.attachments }),
    ...(options.runtimeScratch === undefined ? {} : { runtimeScratch: options.runtimeScratch }),
    ...(options.supportsAttachments === undefined
      ? {}
      : { supportsAttachments: options.supportsAttachments }),
    ...(options.takesFileNatively === undefined
      ? {}
      : { takesFileNatively: options.takesFileNatively }),
    ...(options.describeImages === undefined ? {} : { describeImages: options.describeImages }),
    conversationTurns: (threadId, read) =>
      checkoutThreadTurns((page) => events.conversation(page), threadId, read),
    restorePointRecorded: ({ threadId, checkoutId, checkpoint }) => {
      try {
        return events.restorePointRecorded(threadId, checkoutId, checkpoint)
          ? "recorded"
          : "unrecorded";
      } catch {
        return "unreadable";
      }
    },
    ...(options.supportsSessionRollback === undefined
      ? {}
      : {
          supportsSessionRollback: async (thread, lastKeptTurn, providerRoot) => {
            if (options.supportsSessionRollback?.(thread) !== true) return false;
            if (lastKeptTurn === undefined) return true;
            // A runtime that copies its own session cuts only at the anchor
            // the last kept turn journaled, and only for the same folder and
            // mode; otherwise the rewind sends the text handoff, so the
            // preview must not promise a copy. The harness's transcript copy
            // needs no anchor.
            const driver = await Promise.resolve(options.resolveProviderDriver(thread)).catch(
              () => undefined,
            );
            if (driver === undefined) return false;
            if (driver.forkSession === undefined) return true;
            const anchor = options.nativeTurnAnchor?.(thread.id, String(lastKeptTurn));
            if (
              anchor === undefined ||
              anchor.anchor.trim().length === 0 ||
              String(anchor.providerInstanceId) !== String(thread.providerInstanceId)
            )
              return false;
            const binding = anchor.resumeCursor.binding;
            if (driver.forkRequiresSameModel === true && binding?.modelId !== thread.modelId)
              return false;
            if (binding !== undefined) {
              if (
                String(binding.instanceId) !== String(thread.providerInstanceId) ||
                binding.mode !== THREAD_ROUTE.checkout ||
                (providerRoot !== undefined && binding.projectRoot !== providerRoot)
              )
                return false;
            }
            return true;
          },
        }),
    ...(options.pullRequestLinks === undefined
      ? {}
      : { pullRequestLinks: options.pullRequestLinks }),
    ...(options.onPullRequestOpened === undefined
      ? {}
      : { onPullRequestOpened: options.onPullRequestOpened }),
    events,
    ...(options.resolveSideChatReturns === undefined
      ? {}
      : { resolveSideChatReturns: options.resolveSideChatReturns }),
    ...(options.projectForge === undefined ? {} : { projectForge: options.projectForge }),
    ...(options.gitlabMergeRequests === undefined
      ? {}
      : { gitlabMergeRequests: options.gitlabMergeRequests }),
    ...(options.resolvePullRequestLineNotesAuthorship === undefined
      ? {}
      : { resolvePullRequestLineNotesAuthorship: options.resolvePullRequestLineNotesAuthorship }),
    ...(options.resolveThreadMentionContext === undefined
      ? {}
      : { resolveThreadMentionContext: options.resolveThreadMentionContext }),
    ...(options.resolveFileMentionContext === undefined
      ? {}
      : { resolveFileMentionContext: options.resolveFileMentionContext }),
    ...(options.takeProductFeedbackForTurn === undefined
      ? {}
      : { takeProductFeedbackForTurn: options.takeProductFeedbackForTurn }),
    ...(options.markTurnTyped === undefined ? {} : { markTurnTyped: options.markTurnTyped }),
    ...(options.takeIssueContextFramed === undefined
      ? {}
      : { takeIssueContextFramed: options.takeIssueContextFramed }),
    ...(options.peekIssueContextFramed === undefined
      ? {}
      : { peekIssueContextFramed: options.peekIssueContextFramed }),
    ...(options.consumeIssueContextFramed === undefined
      ? {}
      : { consumeIssueContextFramed: options.consumeIssueContextFramed }),
    ...(options.isCoordinatorThread === undefined
      ? {}
      : { isCoordinatorThread: options.isCoordinatorThread }),
    ...(options.coordinatorContext === undefined
      ? {}
      : { coordinatorContext: options.coordinatorContext }),
    ...(options.coordinatorScopeOriginOf === undefined
      ? {}
      : { coordinatorScopeOriginOf: options.coordinatorScopeOriginOf }),
    coordinatorScopeOriginOfTurn: options.coordinatorScopeOriginOfTurn,
    ...(options.carryAgentMessages === undefined
      ? {}
      : { carryAgentMessages: options.carryAgentMessages }),
    ...(options.confirmAgentMessagesDelivered === undefined
      ? {}
      : { confirmAgentMessagesDelivered: options.confirmAgentMessagesDelivered }),
    ...(options.resolveBaseCheckoutRoot === undefined
      ? {}
      : {
          resolveBaseCheckout: baseCheckoutResolver(gitService, options.resolveBaseCheckoutRoot),
        }),
    ...(options.resolveSelectedExtensions === undefined
      ? {}
      : { resolveSelectedExtensions: options.resolveSelectedExtensions }),
    ...(options.pinnedExtensionIds === undefined
      ? {}
      : { pinnedExtensionIds: options.pinnedExtensionIds }),
    ...(options.suppressedExtensionIds === undefined
      ? {}
      : { suppressedExtensionIds: options.suppressedExtensionIds }),
    ...(options.resolveProfileSkills === undefined
      ? {}
      : { resolveProfileSkills: options.resolveProfileSkills }),
  });
  turns.bindService(service, (windowId, command, executeOptions) =>
    checkoutCommands.executeForAgent(service, windowId, command, executeOptions),
  );
  /**
   * The session the thread's next turn would resume, with nothing a turn would
   * refuse: the same provider, checkout, and model (or one the provider can
   * carry the session on to), and a cursor to resume from.
   */
  const compactableSession = (threadId: ThreadId, allowRemoteRoot = false) => {
    const thread = options.persistence.readThreadWithCheckout(threadId);
    if (thread === undefined || thread.lifecycle !== "active") return undefined;
    const checkout = options.persistence.readCodeCheckout(thread.checkoutId);
    if (checkout?.kind === "remote-root") {
      // Only compaction opens a server Project thread's session (provider file
      // review stays local-only), and only when this host holds the thread as
      // a live server Project whose provider posture admits it.
      if (
        !allowRemoteRoot ||
        options.holdsServerThread?.(thread) !== true ||
        options.serverCheckoutTurn === undefined
      ) {
        return undefined;
      }
      const placesOnServer =
        options.resolveProviderCapabilities?.(thread)?.serverPlacement === "supported";
      if (placesOnServer && (options.resolveStrict?.(thread.id) ?? true)) {
        return undefined;
      }
    }
    const recovered = events.providerSessionForThread(thread.id, NO_OPERATION);
    if (recovered.status !== "ok") return undefined;
    const session = recovered.session;
    const resumeCursor = session?.resumeCursor;
    if (
      session === undefined ||
      recovered.rewoundAfterSession !== undefined ||
      resumeCursor === undefined ||
      String(session.providerInstanceId) !== String(thread.providerInstanceId) ||
      String(session.checkoutId) !== String(thread.checkoutId) ||
      (String(session.modelId) !== String(thread.modelId) &&
        options.supportsModelSwitch?.(thread) !== true)
    )
      return undefined;
    return { thread, sessionId: session.sessionId, resumeCursor };
  };

  const fileReviewLeases = new Set<string>();
  /**
   * Threads taking up a provider session. A turn admitted meanwhile would
   * journal its own session, and the adopted one appended after it would then
   * be the session the next turn resumes, dropping the conversation that just
   * ran; so turn admission refuses while a thread is here.
   */
  const adoptingThreads = new Set<string>();
  /**
   * Why the thread cannot be started from an outside session because it
   * already has a conversation, or a turn admitted or running. Read
   * synchronously so a caller can act on the answer before another turn is
   * admitted.
   */
  const adoptedWithHistory = (threadId: ThreadId, nativeSessionId: string) => {
    const history = readJournaledSessionHistory(
      options.persistence.journal,
      String(threadId),
      THREAD_ROUTE.checkout,
    );
    return {
      nativeSessionId: decodeCodeNativeSessionId(nativeSessionId),
      ...(history === undefined ? {} : { history }),
    };
  };
  const conversationRefusal = (
    thread: ThreadWithCheckout,
  ): { readonly message: string; readonly adopted?: string } | undefined => {
    const adopted = events.adoptedNativeSession(thread.id);
    const recovered = events.providerSessionForThread(thread.id, NO_OPERATION);
    if (recovered.status !== "ok") return { message: "This thread's history could not be read." };
    if (
      adopted !== undefined ||
      recovered.priorTurn ||
      recovered.session !== undefined ||
      ownership.turnUnderWay(thread.id)
    )
      return {
        message: "Only a thread with no messages yet can continue a session started elsewhere.",
        ...(adopted === undefined ? {} : { adopted: adopted.nativeSessionId }),
      };
    return undefined;
  };
  /**
   * What an adoption of a thread's provider session would act on, or why the
   * thread cannot be started from one: only an active, empty thread on this
   * host, read by a window that can open its Project, whose provider can take
   * up its own sessions.
   */
  const adoptionTarget = async (
    windowId: WindowId,
    threadId: ThreadId,
  ): Promise<
    | {
        readonly status: "ready";
        readonly thread: ThreadWithCheckout;
        readonly projectRoot: string;
        readonly nativeSessions: NonNullable<ProviderDriver["nativeSessions"]>;
      }
    | { readonly status: "refused"; readonly message: string; readonly adopted?: string }
  > => {
    const thread = options.persistence.readThreadWithCheckout(threadId);
    if (thread === undefined || String(thread.id) !== String(threadId))
      return { status: "refused", message: "This thread is unavailable." };
    if (!(await options.windowAccess.canAccessProject(windowId, thread.projectId)))
      return { status: "refused", message: "This thread is not open to this window." };
    const occupied = conversationRefusal(thread);
    if (occupied !== undefined) return { status: "refused", ...occupied };
    if (thread.lifecycle !== "active")
      return { status: "refused", message: "This thread is not active." };
    const checkout = options.persistence.readCodeCheckout(thread.checkoutId);
    if (checkout === undefined || checkout.kind === "remote-root")
      return {
        status: "refused",
        message: "Only a thread on this computer can continue a session started here.",
      };
    const root = await options.resolveCheckoutRoot(windowId, thread, checkout);
    if (root === undefined || root === null)
      return { status: "refused", message: "This thread's folder is unavailable." };
    const driver = await options.resolveProviderDriver(thread);
    if (driver?.nativeSessions === undefined)
      return {
        status: "refused",
        message: "This thread's provider cannot continue a session started outside Octant.",
      };
    return {
      status: "ready",
      thread,
      projectRoot:
        thread.workingFolderId === undefined
          ? root.checkoutRoot
          : (root.workingDirectory ?? root.checkoutRoot),
      nativeSessions: driver.nativeSessions,
    };
  };
  const providerFileReview = createCodeProviderFileReview({
    host: options,
    source: compactableSession,
    saved: { git: gitService, events },
    extraFoldersForThread,
    harnessAutoReview: (thread) => turns.resolveHarnessAutoReview(thread),
    busy: (threadId) =>
      ownership.turnUnderWay(threadId) || options.compactionRunning?.(threadId) === true,
    leases: fileReviewLeases,
  });

  // A fresh capture of a thread's checkout: Git objects only, nothing in the
  // checkout itself changes.
  const captureCheckoutNow = async (
    windowId: WindowId,
    source: ThreadWithCheckout,
  ): Promise<CodeForkPoint> => {
    const checkout = options.persistence.readCodeCheckout(source.checkoutId);
    if (checkout === undefined || checkout.availability !== "available") {
      return { status: "refused", reason: "unavailable" };
    }
    const capture = git.checkpoint;
    if (capture === undefined) return { status: "refused", reason: "unavailable" };
    const root = await authority.resolveCheckoutRoot(windowId, source, checkout);
    if (root === undefined) return { status: "refused", reason: "unavailable" };
    const captured = await capture({
      checkoutId: String(checkout.id),
      checkoutRoot: root.checkoutRoot,
      // Capturing writes only Git objects, which a Plan thread's own posture
      // would refuse; the person asking for the fork or move is what authorizes it.
      executionPolicy: mayWriteToRepository(source.executionPolicy)
        ? source.executionPolicy
        : "approval-gated",
    }).catch(() => undefined);
    return captured?.status === "captured"
      ? forkPointFrom(captured.snapshot)
      : { status: "refused", reason: "unavailable" };
  };
  const isMainProjectFolderThread = (
    thread: ThreadWithCheckout,
    checkout: CodeCheckoutIdentity | undefined,
  ): boolean => {
    if (thread.workingFolderId !== undefined || checkout?.kind !== "existing-worktree") {
      return false;
    }
    if (options.externalLinkedWorktrees?.loadSync(checkout.id) !== undefined) {
      return false;
    }
    if (
      options.isMainProjectCheckout !== undefined &&
      !options.isMainProjectCheckout(thread, checkout)
    ) {
      return false;
    }
    return true;
  };
  const linkedWorktreeScanTargets = async (
    projectRoot: string,
    expectedRepositoryId: string | undefined,
  ): Promise<ReadonlyArray<NativeSessionScanTarget>> => {
    const mainTarget: NativeSessionScanTarget = {
      kind: "project-main",
      canonicalPath: projectRoot,
    };
    if (options.discoverExternalLinkedWorktrees === undefined) return [mainTarget];
    const discovered = await options
      .discoverExternalLinkedWorktrees(
        {
          projectRoot,
          ...(expectedRepositoryId === undefined ? {} : { expectedRepositoryId }),
        },
        new AbortController().signal,
      )
      .catch(() => ({ status: "unavailable" as const }));
    if (discovered.status !== "available" || discovered.worktrees.length === 0) {
      return [mainTarget];
    }
    return [
      mainTarget,
      ...discovered.worktrees.map((worktree): NativeSessionScanTarget => ({
        kind: "linked-worktree",
        canonicalPath: worktree.canonicalPath,
        worktreeBranch: worktree.worktreeBranch,
      })),
    ];
  };
  const nativeSessionScanTargets = async (target: {
    readonly thread: ThreadWithCheckout;
    readonly projectRoot: string;
  }): Promise<ReadonlyArray<NativeSessionScanTarget>> => {
    const checkout = options.persistence.readCodeCheckout(target.thread.checkoutId);
    if (!isMainProjectFolderThread(target.thread, checkout)) {
      return [{ kind: "project-main", canonicalPath: target.projectRoot }];
    }
    return linkedWorktreeScanTargets(target.projectRoot, String(target.thread.repositoryId));
  };
  const instanceTargetLister =
    (
      instanceId: ProviderInstanceId,
      nativeSessions: NonNullable<ProviderDriver["nativeSessions"]>,
    ): NativeSessionTargetLister =>
    async (scanTarget, before) => {
      const listed = await Effect.runPromise(
        Effect.result(
          nativeSessions.list({
            instanceId,
            projectRoot: scanTarget.canonicalPath,
            ...(before === undefined ? {} : { before }),
          }),
        ),
      );
      return listed._tag === "Failure"
        ? { status: "failed", message: listed.failure.message }
        : { status: "ok", page: listed.success };
    };
  const nativeSessionTargetLister = (target: {
    readonly thread: ThreadWithCheckout;
    readonly nativeSessions: NonNullable<ProviderDriver["nativeSessions"]>;
  }): NativeSessionTargetLister =>
    instanceTargetLister(target.thread.providerInstanceId, target.nativeSessions);
  const importNativeSession = async (
    windowId: WindowId,
    threadId: ThreadId,
    nativeSessionId: CodeNativeSessionId,
    hint: CodeNativeSessionsBefore | undefined,
    importingActor?: EventActor,
  ): Promise<ImportCodeNativeSessionResult> => {
    const refused = (message: string): ImportCodeNativeSessionResult => ({
      kind: "code-native-session-refused",
      message,
    });
    const skipped: ImportCodeNativeSessionResult = {
      kind: "code-native-session-skipped",
      nativeSessionId,
    };
    const startProjectThread = options.startProjectThread;
    if (startProjectThread === undefined) return refused("This host cannot import sessions.");
    const target = await adoptionTarget(windowId, threadId);
    if (target.status === "refused") return refused(target.message);
    // Bulk and linked-worktree import start only from an empty thread on the
    // Project's own main folder; never from a managed worktree, working folder,
    // or another external linked worktree.
    const checkout = options.persistence.readCodeCheckout(target.thread.checkoutId);
    if (!isMainProjectFolderThread(target.thread, checkout))
      return refused("Import sessions from a thread on the Project's own folder.");
    const scanTargets = await nativeSessionScanTargets(target);
    const listTarget = nativeSessionTargetLister(target);
    const unreached =
      "Octant stopped before this session in the provider's list. Try importing it on its own.";
    const found = await findMergedListedSession({
      targets: scanTargets,
      nativeSessionId,
      hint,
      pageSize: MAX_LISTED_NATIVE_SESSIONS,
      listTarget,
    });
    if (found.status === "failed") return refused(found.message);
    if (found.status === "unreached") return refused(unreached);
    if (found.status === "absent") return skipped;
    return importFoundSession({
      windowId,
      found,
      nativeSessionId,
      hint,
      importingActor,
      startProjectThread,
      projectId: target.thread.projectId,
      model: {
        providerInstanceId: target.thread.providerInstanceId,
        modelId: target.thread.modelId,
      },
      // The asking thread sits on the Project's own folder, so a thread made there shares its checkout.
      isProjectFolderThread: (created) =>
        String(created.checkoutId) === String(target.thread.checkoutId),
    });
  };
  /**
   * Starts the thread for a session the host just listed and adopts the
   * session into it, from an asking thread (Import all) or from a Project
   * alone (first run). The thread is checked to sit where the listing found
   * the session, and archived if the adoption does not complete.
   */
  const importFoundSession = async (input: {
    readonly windowId: WindowId;
    readonly found: Extract<MergedListedSessionMatch, { readonly status: "listed" }>;
    readonly nativeSessionId: CodeNativeSessionId;
    readonly hint: CodeNativeSessionsBefore | undefined;
    readonly importingActor: EventActor | undefined;
    readonly startProjectThread: NonNullable<typeof options.startProjectThread>;
    readonly projectId: ThreadWithCheckout["projectId"];
    readonly model: {
      readonly providerInstanceId: ProviderInstanceId;
      readonly modelId: ProviderModelId;
    };
    /** Whether a thread the host just made sits on the Project's own folder. */
    readonly isProjectFolderThread: (created: ThreadWithCheckout) => boolean;
  }): Promise<ImportCodeNativeSessionResult> => {
    const { windowId, found, nativeSessionId, hint, importingActor, model } = input;
    const refused = (message: string): ImportCodeNativeSessionResult => ({
      kind: "code-native-session-refused",
      message,
    });
    const skipped: ImportCodeNativeSessionResult = {
      kind: "code-native-session-skipped",
      nativeSessionId,
    };
    const title = importedThreadTitle(found.title, nativeSessionId);
    const started =
      found.target.kind === "linked-worktree"
        ? options.startLinkedWorktreeImportThread === undefined
          ? {
              status: "refused" as const,
              message: "This host cannot import sessions from linked worktrees.",
            }
          : await options.startLinkedWorktreeImportThread(
              windowId,
              {
                projectId: input.projectId,
                title,
                model,
                linkedWorktreePath: found.target.canonicalPath,
              },
              importingActor,
            )
        : await input.startProjectThread(windowId, {
            projectId: input.projectId,
            title,
            model,
          });
    if (started.status === "refused") return refused(started.message);
    const created = started.thread;
    let kept = false;
    try {
      const changed =
        found.target.kind === "linked-worktree"
          ? "The linked worktree changed during the import. Try again."
          : "The Project's folder changed during the import. Try again.";
      if (found.target.kind === "project-main" && !input.isProjectFolderThread(created)) {
        return refused(changed);
      }
      if (found.target.kind === "linked-worktree" && input.isProjectFolderThread(created)) {
        return refused(changed);
      }
      const createdTarget = await adoptionTarget(windowId, created.id);
      if (createdTarget.status === "refused") return refused(createdTarget.message);
      if (createdTarget.projectRoot !== found.target.canonicalPath) return refused(changed);
      const adopted = await runtime.nativeSessions?.adopt(
        windowId,
        created.id,
        nativeSessionId,
        importingActor,
      );
      if (adopted === undefined) return refused("This host cannot import sessions.");
      if (adopted.kind === "code-native-session-refused") {
        // Another thread took the session meanwhile: that is a skip, not a failure.
        const again = await findMergedListedSession({
          targets: [found.target],
          nativeSessionId,
          hint,
          pageSize: MAX_LISTED_NATIVE_SESSIONS,
          listTarget: nativeSessionTargetLister(createdTarget),
        });
        return again.status === "absent" ? skipped : refused(adopted.message);
      }
      kept = true;
      return { kind: "code-native-session-imported", threadId: created.id, nativeSessionId };
    } finally {
      if (!kept)
        await (options.archiveThread?.(windowId, created) ?? Promise.resolve()).catch(
          () => undefined,
        );
    }
  };
  const firstRunProject = async (
    windowId: WindowId,
    projectId: ThreadWithCheckout["projectId"],
  ) => {
    if (!(await options.windowAccess.canAccessProject(windowId, projectId))) return undefined;
    const project = options.readProject?.(projectId);
    return project?.type === THREAD_ROUTE.checkout && project.lifecycle === "active"
      ? project
      : undefined;
  };
  const firstRunListed = async (
    windowId: WindowId,
    request: ListFirstRunSessions,
  ): Promise<FirstRunSessionList> => {
    const wanted = request.providerInstanceIds?.map(String);
    const accounts = (options.firstRunSessionAccounts?.() ?? []).filter(
      (account) => wanted === undefined || wanted.includes(String(account.instance.id)),
    );
    const since =
      request.withinDays === undefined
        ? undefined
        : Date.parse(options.clock()) - request.withinDays * 24 * 60 * 60 * 1_000;
    const unavailable = new Map<string, string>();
    for (const account of accounts) {
      if (account.modelId === undefined)
        unavailable.set(
          String(account.instance.id),
          "Choose a model for this provider before starting a session.",
        );
    }
    const projects: Array<{
      readonly projectId: ThreadWithCheckout["projectId"];
      readonly sessions: ReadonlyArray<FirstRunSession>;
      readonly more?: true;
    }> = [];
    for (const projectId of request.projectIds) {
      const project = await firstRunProject(windowId, projectId);
      if (project === undefined) continue;
      const targets = await linkedWorktreeScanTargets(project.binding.canonicalRoot, undefined);
      const sessions: FirstRunSession[] = [];
      let more = false;
      for (const account of accounts) {
        if (unavailable.has(String(account.instance.id))) continue;
        const listTarget = instanceTargetLister(account.instance.id, account.nativeSessions);
        let before: CodeNativeSessionsBefore | undefined;
        for (let pages = 0; ; pages += 1) {
          if (pages === FIRST_RUN_SESSION_PAGES) {
            more = true;
            break;
          }
          const page = await listMergedNativeSessionsPage({
            targets,
            before,
            pageSize: MAX_LISTED_NATIVE_SESSIONS,
            listTarget,
          });
          if (page.status === "failed") {
            unavailable.set(String(account.instance.id), page.message.slice(0, 512));
            break;
          }
          if (page.status === "unreached") break;
          // Newest first: the first session older than the range ends this account's list.
          const inRange =
            since === undefined
              ? page.sessions
              : page.sessions.filter((entry) => entry.session.lastModified >= since);
          for (const entry of inRange)
            sessions.push({
              providerInstanceId: account.instance.id,
              ...entry.session,
              ...(entry.target.kind === "linked-worktree"
                ? { worktreeBranch: entry.target.worktreeBranch }
                : {}),
            });
          const last = page.sessions.at(-1);
          if (!page.more || last === undefined || inRange.length < page.sessions.length) break;
          before = {
            lastModified: last.session.lastModified,
            nativeSessionId: last.session.nativeSessionId,
          };
        }
      }
      sessions.sort((left, right) => right.lastModified - left.lastModified);
      projects.push({
        projectId,
        sessions: sessions.slice(0, FIRST_RUN_SESSIONS_PER_PROJECT),
        ...(more || sessions.length > FIRST_RUN_SESSIONS_PER_PROJECT
          ? { more: true as const }
          : {}),
      });
    }
    return {
      kind: "first-run-sessions-listed",
      accounts: accounts.map((account): FirstRunSessionAccount => ({
        providerInstanceId: account.instance.id,
        displayName: account.instance.displayName.slice(0, 200),
        driverKind: account.instance.driverKind,
        ...(unavailable.has(String(account.instance.id))
          ? { unavailable: unavailable.get(String(account.instance.id)) ?? "" }
          : {}),
      })),
      projects,
    };
  };
  const firstRunImported = async (
    windowId: WindowId,
    request: ImportFirstRunSessions,
    importingActor?: EventActor,
  ): Promise<ImportFirstRunSessionsResult> => {
    const refusedAll = (message: string): ImportFirstRunSessionsResult => ({
      kind: "first-run-sessions-refused",
      message,
    });
    const startProjectThread = options.startProjectThread;
    if (startProjectThread === undefined) return refusedAll("This host cannot import sessions.");
    const project = await firstRunProject(windowId, request.projectId);
    if (project === undefined) return refusedAll("This Project is unavailable.");
    const account = options
      .firstRunSessionAccounts?.()
      .find((candidate) => String(candidate.instance.id) === String(request.providerInstanceId));
    if (account === undefined) return refusedAll("This provider account cannot bring in sessions.");
    if (account.modelId === undefined) return refusedAll("Choose a model for this provider first.");
    const model = { providerInstanceId: account.instance.id, modelId: account.modelId };
    const listTarget = instanceTargetLister(account.instance.id, account.nativeSessions);
    const results: ImportCodeNativeSessionResult[] = [];
    // One session at a time, as Import all does: each is listed again from the
    // Project's own folder, so an id the host did not list is refused and no
    // client-named path or session reaches a provider home.
    for (const nativeSessionId of request.nativeSessionIds) {
      const targets = await linkedWorktreeScanTargets(project.binding.canonicalRoot, undefined);
      const found = await findMergedListedSession({
        targets,
        nativeSessionId,
        pageSize: MAX_LISTED_NATIVE_SESSIONS,
        listTarget,
      });
      if (found.status === "failed") {
        results.push({ kind: "code-native-session-refused", message: found.message });
        continue;
      }
      if (found.status === "absent" && (await account.holdsSession(nativeSessionId))) {
        results.push({
          kind: "code-native-session-skipped",
          nativeSessionId: decodeCodeNativeSessionId(nativeSessionId),
        });
        continue;
      }
      if (found.status !== "listed") {
        results.push({
          kind: "code-native-session-refused",
          message:
            found.status === "unreached"
              ? "Octant stopped before this session in the provider's list."
              : "This session is not listed for this Project and account.",
        });
        continue;
      }
      results.push(
        await importFoundSession({
          windowId,
          found,
          nativeSessionId: decodeCodeNativeSessionId(nativeSessionId),
          hint: undefined,
          importingActor,
          startProjectThread,
          projectId: project.id,
          model,
          isProjectFolderThread: (created) => {
            const checkout = options.persistence.readCodeCheckout(created.checkoutId);
            return checkout !== undefined && isMainProjectFolderThread(created, checkout);
          },
        }),
      );
    }
    return { kind: "first-run-sessions-imported", results };
  };
  const runtime: CodeOperationRuntime = {
    pendingApprovalCount: () => turns.pendingApprovalCount(),
    onRepositoryTestPassed: (listener) => service.onRepositoryTestPassed(listener),
    terminals: terminal,
    providerFileReview,
    prepareApproval: async (windowId, rawRequest) => {
      if (approvalStore === undefined) return undefined;
      const request = decodeCodeOperationApprovalRequest(rawRequest);
      let approvalEffect = request.effect;
      let thread: ThreadWithCheckout | undefined;
      let checkout: CodeCheckoutIdentity | undefined;
      let directContext: ApprovalContext | undefined;
      let directPrompt: { readonly message: string; readonly detail: string } | undefined;
      let directThreadTitle: string | undefined;
      if (request.effect.kind === "operation") {
        const { command } = request.effect;
        thread = options.persistence.readThreadWithCheckout(command.threadId);
        checkout = options.persistence.readCodeCheckout(command.checkoutId);
        if (
          thread === undefined ||
          checkout === undefined ||
          thread.checkoutId !== checkout.id ||
          thread.repositoryId !== checkout.repositoryId ||
          thread.lifecycle !== "active" ||
          !decidesCodeEffectsByApproval(thread.executionPolicy) ||
          checkout.availability !== "available" ||
          !(await options.windowAccess.canAccessProject(windowId, thread.projectId))
        ) {
          return undefined;
        }
      } else if (request.effect.kind === "apple-action") {
        const resolved = await resolveAppleApprovalScope(options, windowId, request.effect.request);
        thread = resolved?.thread;
        checkout = resolved?.checkout;
      } else if (request.effect.kind === "android-action") {
        const resolved = await resolveAndroidApprovalScope(
          options,
          windowId,
          request.effect.request,
        );
        thread = resolved?.thread;
        checkout = resolved?.checkout;
      } else if (request.effect.kind === "create-thread-full-access") {
        thread = request.effect.thread;
        checkout = options.persistence.readCodeCheckout(thread.checkoutId);
        if (
          checkout === undefined ||
          checkout.repositoryId !== thread.repositoryId ||
          checkout.availability !== "available" ||
          thread.version !== 1 ||
          !(await options.windowAccess.canAccessProject(windowId, thread.projectId))
        ) {
          return undefined;
        }
      } else if (request.effect.kind === THREAD_PROTOCOL.managedFullAccess) {
        const creation = options.managedThreadCreation;
        const command = request.effect.command;
        if (
          creation === undefined ||
          command.approvalId !== undefined ||
          !(await options.windowAccess.canAccessProject(windowId, command.projectId))
        ) {
          return undefined;
        }
        const prepared = await creation.prepare(
          {
            authenticatedWindowId: windowId,
            projectId: command.projectId,
            bindingRevisionId: command.bindingRevisionId,
            threadId: command.threadId,
            branchIntent: command.deliveryTarget.branchIntent,
            sourceBranch: command.sourceBranch,
            startFromOrigin: command.startFromOrigin,
            ...(command.remoteName === undefined ? {} : { remoteName: command.remoteName }),
            ...(command.sourceRevision === undefined
              ? {}
              : { sourceRevision: command.sourceRevision }),
          },
          new AbortController().signal,
        );
        if (prepared.status !== "prepared") return undefined;
        const source = {
          bindingRevisionId: command.bindingRevisionId,
          repositoryId: prepared.preparation.repositoryId,
          checkoutId: prepared.preparation.checkoutId,
          checkoutHead: decodeCodeCheckoutHead({
            kind: "branch",
            name: prepared.preparation.branchIntent,
            oid: prepared.preparation.resolvedHead,
          }),
        };
        if (
          request.effect.source !== undefined &&
          JSON.stringify(request.effect.source) !== JSON.stringify(source)
        ) {
          return undefined;
        }
        approvalEffect = { ...request.effect, source };
        directThreadTitle = command.title;
        directContext = {
          projectId: command.projectId,
          threadId: command.threadId,
          checkoutId: prepared.preparation.checkoutId,
          repositoryId: prepared.preparation.repositoryId,
          checkoutHead: source.checkoutHead,
        };
        directPrompt = {
          message: "Allow full access for this new thread?",
          detail: `Create managed worktree from ${source.checkoutHead.kind === "branch" ? source.checkoutHead.name : "detached source"}`,
        };
      } else {
        thread = options.persistence.readThreadWithCheckout(request.effect.threadId);
        checkout =
          thread === undefined
            ? undefined
            : options.persistence.readCodeCheckout(thread.checkoutId);
        if (
          thread === undefined ||
          checkout === undefined ||
          checkout.repositoryId !== thread.repositoryId ||
          checkout.availability !== "available" ||
          thread.lifecycle !== "active" ||
          thread.version !== request.effect.expectedVersion ||
          !(await options.windowAccess.canAccessProject(windowId, thread.projectId))
        ) {
          return undefined;
        }
      }
      if (directContext !== undefined && directPrompt !== undefined) {
        return approvalStore.prepare({
          windowId,
          effect: approvalEffect,
          contextDigest: approvalContextDigest(directContext),
          projectId: directContext.projectId,
          threadId: directContext.threadId,
          threadTitle: directThreadTitle ?? "Thread",
          checkoutId: directContext.checkoutId,
          repositoryId: directContext.repositoryId,
          checkoutHead: directContext.checkoutHead,
          ...directPrompt,
        });
      }
      if (thread === undefined || checkout === undefined) return undefined;
      const command = approvalEffect.kind === "operation" ? approvalEffect.command : undefined;
      const context = await approvalContext(options, command, thread, checkout);
      if (context === undefined) return undefined;
      let hunkDetail: string | undefined;
      if (
        command?.kind === "stage-git-hunks" ||
        command?.kind === "unstage-git-hunks" ||
        command?.kind === "reverse-git-hunks"
      ) {
        const replay = events.replay({
          threadId: thread.id,
          operationId: command.comparisonOperationId,
          afterCursor: 0,
          limit: 16,
        });
        if (replay.status !== "ok") return undefined;
        const comparison = replay.frames
          .map((frame) =>
            frame.event.kind === "operation-result" ? frame.event.result : undefined,
          )
          .find((result) => result?.kind === "git-hunks");
        if (
          comparison?.kind !== "git-hunks" ||
          comparison.threadId !== thread.id ||
          comparison.checkoutId !== checkout.id ||
          comparison.scope !== (command.kind === "unstage-git-hunks" ? "staged" : "unstaged")
        )
          return undefined;
        const hunks = command.selected.map((id) => comparison.hunks.find((hunk) => hunk.id === id));
        if (hunks.some((hunk) => hunk === undefined)) return undefined;
        hunkDetail = [
          comparison.scope === "staged" ? "HEAD → Index" : "Index → Working tree",
          ...hunks.flatMap((hunk) =>
            hunk === undefined
              ? []
              : [
                  `${hunk.path}: −${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines}`,
                ],
          ),
        ].join("\n");
      }
      const prompt = approvalPrompt(
        approvalEffect,
        thread,
        checkout,
        context.pullRequestTarget,
        hunkDetail,
      );
      return approvalStore.prepare({
        windowId,
        effect: approvalEffect,
        contextDigest: approvalContextDigest(context),
        projectId: thread.projectId,
        threadId: thread.id,
        threadTitle: thread.title,
        checkoutId: checkout.id,
        repositoryId: checkout.repositoryId,
        checkoutHead: checkout.head,
        ...(context.pullRequestTarget === undefined
          ? {}
          : { pullRequestTarget: context.pullRequestTarget }),
        ...prompt,
      });
    },
    confirmApproval: async (windowId, rawConfirmation) => {
      if (approvalStore === undefined) return undefined;
      const confirmation = decodeCodeOperationApprovalConfirmation(rawConfirmation);
      return approvalStore.confirm({ windowId, challengeId: confirmation.challengeId });
    },
    cancelApproval: (windowId, rawConfirmation) => {
      if (approvalStore === undefined) return;
      const confirmation = decodeCodeOperationApprovalConfirmation(rawConfirmation);
      approvalStore.cancel({ windowId, challengeId: confirmation.challengeId });
    },
    validateAppleApproval: async (windowId, request) => {
      if (approvalValidator === undefined || request.approval.kind !== "approved") return false;
      const resolved = await resolveAppleApprovalScope(options, windowId, request);
      if (resolved === undefined) return false;
      const context = await approvalContext(options, undefined, resolved.thread, resolved.checkout);
      if (context === undefined) return false;
      return await approvalValidator.validate({
        windowId,
        effect: { kind: "apple-action", request },
        contextDigest: approvalContextDigest(context),
        approvalId: request.approval.approvalId,
      });
    },
    validateAndroidApproval: async (windowId, request) => {
      if (approvalValidator === undefined || request.approval.kind !== "approved") return false;
      const resolved = await resolveAndroidApprovalScope(options, windowId, request);
      if (resolved === undefined) return false;
      const context = await approvalContext(options, undefined, resolved.thread, resolved.checkout);
      if (context === undefined) return false;
      return await approvalValidator.validate({
        windowId,
        effect: { kind: "android-action", request },
        contextDigest: approvalContextDigest(context),
        approvalId: request.approval.approvalId,
      });
    },
    revokeApprovals: (windowId) => approvalStore?.revokeWindow(windowId),
    pullProjectFolder: (input, signal) => service.pullProjectFolder(input, signal),
    withOfficeSave: (root, save) => service.withOfficeSave(root, save),
    execute: async (windowId, rawCommand, executeOptions) => {
      const command = decodeCodeOperationCommand(rawCommand);
      if (command.kind !== "start-provider-turn") {
        return checkoutCommands.execute(service, windowId, command, executeOptions);
      }
      // A turn counts as running for a compaction from the moment it passes the
      // compaction check until it is launched or refused, because it reads the
      // session it resumes while it is prepared.
      let releaseAdmission: (() => void) | undefined;
      /** Whether this call took the operation's spend reservation, and so gives it back. */
      let ownsReservation = false;
      try {
        const thread = options.persistence.readThreadWithCheckout(command.threadId);
        // The pause state is the thread's own; a window without Open
        // authority over its Project learns nothing here, not even "paused".
        if (
          thread !== undefined &&
          !(await options.windowAccess.canAccessProject(windowId, thread.projectId))
        ) {
          throw new CheckoutThreadServiceError(
            decodeCheckoutThreadFailure({
              category: "unauthorized",
              message: "Operation is unauthorized.",
            }),
          );
        }
        // Refused rather than held: the adoption may wait on the provider for
        // a long time, and the message would otherwise run before the session
        // it was meant to continue exists. This check and the hold below run
        // in one synchronous step, so an adoption that starts later sees
        // this turn.
        if (thread !== undefined && adoptingThreads.has(String(thread.id))) {
          throw new CheckoutThreadServiceError(
            decodeCheckoutThreadFailure({
              category: "waiting",
              message:
                "This thread is taking up a session started elsewhere. Send again when it finishes.",
            }),
          );
        }
        if (
          thread !== undefined &&
          (options.compactionRunning?.(thread.id) === true ||
            fileReviewLeases.has(String(thread.id)))
        ) {
          throw new CheckoutThreadServiceError(
            decodeCheckoutThreadFailure({
              category: "waiting",
              message:
                options.compactionRunning?.(thread.id) === true
                  ? "This session is being compacted. Send again when it finishes."
                  : "This session's checkpoint is being read. Send again when it finishes.",
            }),
          );
        }
        if (thread !== undefined) releaseAdmission = ownership.holdAdmission(thread.id);
        const modelRefusal =
          thread === undefined
            ? undefined
            : options.modelRule?.(
                String(thread.id),
                thread,
                askedInWindow(windowId, executeOptions),
              )?.message;
        if (modelRefusal !== undefined) {
          throw new CheckoutThreadServiceError(
            decodeCheckoutThreadFailure({ category: "unauthorized", message: modelRefusal }),
          );
        }
        if (thread !== undefined) requireAccountRunsThreads(thread, command.operationId);
        if (thread !== undefined && Object.keys(thread.modelOptionValues ?? {}).length > 0) {
          const probe = await options
            .probeProvider?.(thread.providerInstanceId)
            .catch(() => undefined);
          const model = probe?.models.find(
            (candidate) => String(candidate.id) === String(thread.modelId),
          );
          if (
            probe === undefined ||
            (probe.readiness !== "ready" && probe.readiness !== "degraded")
          ) {
            throw new CheckoutThreadServiceError(
              decodeCheckoutThreadFailure({
                category: "unavailable",
                message:
                  "Selected model options cannot be verified. Check the provider before sending.",
              }),
            );
          }
          if (
            model === undefined ||
            unsupportedModelOptionValues(
              thread.modelOptionValues,
              model.options,
              options.readProviderInstance?.(thread.providerInstanceId)?.driverKind,
            ).length > 0
          ) {
            throw new CheckoutThreadServiceError(
              decodeCheckoutThreadFailure({
                category: "unsupported",
                message:
                  "Selected model no longer offers these options. Choose an available option before sending.",
              }),
            );
          }
        }
        const admission =
          thread === undefined
            ? undefined
            : options.nativeHarness?.admitTurn?.({
                threadId: String(thread.id),
                mode: THREAD_ROUTE.checkout,
                providerInstanceId: thread.providerInstanceId,
                modelId: thread.modelId,
                projectId: thread.projectId,
              });
        if (admission?.kind === "draining") {
          throw new CheckoutThreadServiceError(
            decodeCheckoutThreadFailure({ category: "unavailable", message: admission.detail }),
          );
        }
        if (admission?.kind === "paused") {
          throw new CheckoutThreadServiceError(
            decodeCheckoutThreadFailure({
              category: "waiting",
              message: `${admission.status === "paused-by-advisor" ? "The advisor paused this thread" : "This thread is paused"}: ${admission.detail} Resume the harness session to continue.`,
            }),
          );
        }
        // A retry of an operation that still holds its reservation (its first
        // call still preparing, or its turn still live) reserves nothing more;
        // a second reservation under the same operation would replace the
        // first, which then was never given back.
        if (
          thread !== undefined &&
          options.spendCeiling !== undefined &&
          !spendReservations.has(String(command.operationId))
        ) {
          const spendReservationId = decodeSpendCeilingReservationId(options.uuid());
          const spendAdmission = options.spendCeiling.admit({
            reservationId: spendReservationId,
            threadId: String(thread.id),
            threadType: "thread.checkout",
            projectId: String(thread.projectId),
            turnUpperBoundTokens: FOLDER_TURN_SAFE_INPUT_TOKENS,
          });
          if (spendAdmission.status === "refused") {
            // The caller journals the refusal before this call answers, so
            // a crash between the two still reads as a spend refusal.
            executeOptions?.recordSpendRefusal?.();
            throw new CheckoutThreadServiceError(
              decodeCheckoutThreadFailure({
                category: "unavailable",
                message: spendAdmission.refusal.message,
                cause: "spend-ceiling",
              }),
            );
          }
          spendReservations.set(String(command.operationId), spendReservationId);
          ownsReservation = true;
        }
        ownership.noteStart(command);
        try {
          const result = await service.execute(windowId, command, executeOptions);
          if (result.kind === "provider-turn-state" && result.state === "running") {
            ownership.takeUnlaunched(command.threadId, command.operationId)?.launch();
            // A `running` answered from the journal, for a turn that already
            // ended, leaves no live turn to give back what this call reserved.
            if (ownsReservation && ownership.running(command.operationId) === undefined)
              turns.settleSpendReservation(command.operationId);
          } else {
            turns.abandonUnlaunched(command.threadId, command.operationId);
            if (ownsReservation) turns.settleSpendReservation(command.operationId);
          }
          return result;
        } catch (error) {
          turns.abandonUnlaunched(command.threadId, command.operationId, "result-unrecorded");
          if (ownsReservation) turns.settleSpendReservation(command.operationId);
          throw error;
        } finally {
          ownership.clearStart(command);
        }
      } finally {
        releaseAdmission?.();
      }
    },
    inspectTerminal: async (windowId, input) => {
      const snapshot = await service.readTerminal(windowId, input);
      return { terminalId: input.terminalId, state: snapshot.status };
    },
    watchTerminal: async (windowId, input) => {
      try {
        return await service.watchTerminal(windowId, input);
      } catch (error) {
        throw terminalLiveFailure(error);
      }
    },
    revokeTerminalStreams: (windowId) => service.revokeTerminalStreams(windowId),
    raiseHarnessQuestion: (input) => turns.raiseHarnessQuestion(input),
    withdrawHarnessQuestion: (input) => turns.withdrawHarnessQuestion(input),
    pendingRequests: (windowId, onUnopened) => service.listPendingForWindow(windowId, onUnopened),
    passivePendingRequestsForThread: (threadId) =>
      turns.pendingRequests().filter((request) => String(request.threadId) === threadId),
    withdrawThreadAsks: (threadId) => turns.withdrawThreadAsks(threadId),
    admitsTurn: (windowId, thread, projectReach) =>
      service.admitsTurn(windowId, thread, projectReach),
    turnAwaitsPerson: (threadId) => turns.awaiting(threadId) !== undefined,
    hasOpenTurnRequest: ({ threadId, operationId, ask, requestId }) => {
      const active = ownership.active.get(threadId);
      if (
        active === undefined ||
        active.operationId !== operationId ||
        active.closed ||
        active.abort.signal.aborted ||
        (active.state !== "running" && active.state !== "waiting")
      )
        return false;
      if (ask === "input")
        return active.questions.has(requestId) && !active.harnessQuestions.has(requestId);
      return (
        active.approvals.has(requestId) ||
        active.toolApprovals.has(requestId) ||
        active.levelChanges.has(requestId)
      );
    },
    turnAwaiting: (threadId) => turns.awaiting(threadId),
    turnAsksEndOnArchive: (threadId) => turns.asksEndOnArchive(threadId),
    recordShieldReview: (input) => turns.recordShieldReview(input),
    settleCutOffTurns: (threadId) => turns.settleCutOffTurns(threadId),
    settleCutOffOperation: async (threadId, operationId, settle) =>
      turns.settleCutOffOperation(threadId, operationId, settle),
    operationLive: (operationId) => ownership.operationLive(operationId),
    observeOperation: (operationId) => service.observeOperation(operationId),
    interruptOperation: (input) => service.interruptOperation(input),
    turnUnderWay: (threadId) => ownership.turnUnderWay(threadId),
    settleUnconfirmedSteps: async (
      scopeId,
      { signal, stepTimeoutMs = UNCONFIRMED_STEP_TIMEOUT_MS },
    ) => {
      let waiting: Array<ThreadId>;
      try {
        waiting = [
          ...(options.persistence.readCheckoutThreadsWithUnconfirmedRemoteSteps?.() ?? []),
        ];
      } catch {
        return;
      }
      const stepSignal = () => AbortSignal.any([signal, AbortSignal.timeout(stepTimeoutMs)]);
      const lookInTurn = async () => {
        for (
          let next = waiting.shift();
          next !== undefined && !signal.aborted;
          next = waiting.shift()
        ) {
          try {
            await service.settleUnconfirmedSteps(scopeId, next, stepSignal);
          } catch {
            // A look that failed leaves that thread's steps unconfirmed, as an
            // unreachable remote does; the other threads are still looked at.
          }
        }
      };
      await Promise.all(
        Array.from({ length: UNCONFIRMED_STEP_SETTLEMENT_CONCURRENCY }, lookInTurn),
      );
    },
    threadWithActiveTurnPosture: (thread) => turns.threadWithActiveTurnPosture(thread),
    deviceEffectSettled: (windowId, threadId, kind) =>
      turns.deviceEffectSettled(windowId, threadId, kind),
    turnInProgress: (threadId) =>
      ownership.turnUnderWay(threadId) || fileReviewLeases.has(threadId),
    hasUnattendedHostTurn: (threadId) => turns.hasUnattendedHostTurn(threadId),
    terminalRunning: (threadId) => service.threadTerminalRunning(threadId),
    runningTerminalCounts: () => service.runningTerminalCounts(),
    endThreadTerminalsIn: (left) => service.endThreadTerminalsIn(left),
    compactionSessions: {
      exists: (threadId) => compactableSession(decodeThreadId(threadId), true) !== undefined,
      occupancy: (threadId) => {
        const found = compactableSession(decodeThreadId(threadId), true);
        return found === undefined
          ? undefined
          : events.latestWindowOccupancy(found.thread.id, found.sessionId);
      },
      open: async (threadId, windowId) => {
        if (fileReviewLeases.has(threadId)) return undefined;
        if (windowId === undefined) return undefined;
        const found = compactableSession(decodeThreadId(threadId), true);
        if (found === undefined) return undefined;
        const stored = found.thread;
        if (!(await options.windowAccess.canAccessProject(windowId, stored.projectId)))
          return undefined;
        const checkout = options.persistence.readCodeCheckout(stored.checkoutId);
        if (checkout === undefined) return undefined;
        const isRemoteRoot = checkout.kind === "remote-root";
        if (
          isRemoteRoot &&
          (options.holdsServerThread?.(stored) !== true || options.serverCheckoutTurn === undefined)
        ) {
          return undefined;
        }
        const root = await options.resolveCheckoutRoot(windowId, stored, checkout);
        if (root === undefined || root === null) return undefined;
        // The compaction resumes this native session on a connection of its
        // own. A session the host kept past its last turn (background tasks
        // still running) is stopped first, tasks and all: two processes must
        // never write the same native history, and the next turn must resume
        // what the compaction left rather than a handle from before it.
        const key = String(stored.id);
        if (ownership.turnUnderWay(key)) return undefined;
        const thread = options.sessionAuthority?.effectiveThread(windowId, stored) ?? stored;
        let serverPlacement: ProviderServerPlacement | undefined;
        if (isRemoteRoot) {
          const bound = options.serverCheckoutTurn?.({
            thread,
            windowId,
            secrets: [],
            placesOnServer:
              options.resolveProviderCapabilities?.(thread)?.serverPlacement === "supported",
            strict: options.resolveStrict?.(thread.id) ?? true,
          });
          if (bound === undefined || bound.status === "refused") return undefined;
          if (bound.status === "bound") {
            // Compaction offers no tools; release the server tool handles immediately
            // while keeping the local harness transcript root matched to the server folder.
            await bound.tools.close?.().catch(() => undefined);
          } else {
            serverPlacement = bound.placement;
          }
        }
        await options.outlivingSessions?.stopThread(checkoutSessionKey(stored.id));
        if (ownership.turnUnderWay(key)) return undefined;
        return {
          acquire: {
            instanceId: thread.providerInstanceId,
            mode: THREAD_ROUTE.checkout,
            projectRoot:
              stored.workingFolderId === undefined
                ? root.checkoutRoot
                : (root.workingDirectory ?? root.checkoutRoot),
            permissionPersistence: thread.permissionPersistence,
            ...(serverPlacement === undefined ? {} : { serverPlacement }),
          },
          resume: {
            sessionId: found.sessionId,
            resumeCursor: found.resumeCursor,
            // The compaction runs no tool, so it never needs more than the
            // gated posture; a Plan thread stays read-only.
            executionPolicy: thread.executionPolicy === "plan" ? "plan" : "approval-gated",
            modelId: thread.modelId,
            ...(thread.modelOptionValues === undefined ||
            Object.keys(thread.modelOptionValues).length === 0
              ? {}
              : { modelOptionValues: thread.modelOptionValues }),
            tools: [],
          },
        };
      },
    },
    nativeSessions: {
      list: async (windowId, threadId, before) => {
        const target = await adoptionTarget(windowId, threadId);
        if (target.status === "refused")
          return {
            threadId,
            sessions: [],
            unavailable: target.message,
            ...(target.adopted === undefined
              ? {}
              : { adopted: adoptedWithHistory(threadId, target.adopted) }),
          };
        const scanTargets = await nativeSessionScanTargets(target);
        const page = await listMergedNativeSessionsPage({
          targets: scanTargets,
          before,
          pageSize: MAX_LISTED_NATIVE_SESSIONS,
          listTarget: nativeSessionTargetLister(target),
        });
        if (page.status === "failed") return { threadId, sessions: [], unavailable: page.message };
        if (page.status === "unreached")
          return {
            threadId,
            sessions: [],
            unavailable:
              "Octant stopped reading this provider's sessions before reaching more of them.",
          };
        return {
          threadId,
          more: page.more,
          sessions: page.sessions.map((entry) => entry.session),
        };
      },
      adopt: async (windowId, threadId, nativeSessionId, adoptingActor) => {
        const key = String(threadId);
        if (adoptingThreads.has(key))
          return {
            kind: "code-native-session-refused",
            message: "This thread is already taking up a session.",
          };
        adoptingThreads.add(key);
        try {
          const target = await adoptionTarget(windowId, threadId);
          if (target.status === "refused")
            return { kind: "code-native-session-refused", message: target.message };
          const sessionId = decodeProviderSessionId(options.uuid());
          const adopted = await Effect.runPromise(
            Effect.result(
              target.nativeSessions.adopt({
                instanceId: target.thread.providerInstanceId,
                projectRoot: target.projectRoot,
                mode: THREAD_ROUTE.checkout,
                sessionId,
                nativeSessionId,
                modelId: target.thread.modelId,
              }),
            ),
          );
          if (adopted._tag === "Failure")
            return { kind: "code-native-session-refused", message: adopted.failure.message };
          // The provider claimed the session for this thread before the thread
          // could record it. An adoption that is not recorded gives the claim
          // back, or the session could never be offered or adopted again.
          let committed = false;
          try {
            // Read before the commit checks below, which must not yield. The
            // read never fails the adoption: a runtime without readable
            // history, or a read that fails, imports none and says why.
            const history = await readImportedSessionHistory(target.nativeSessions, {
              instanceId: target.thread.providerInstanceId,
              projectRoot: target.projectRoot,
              nativeSessionId,
            });
            // The thread must still be empty when the adoption commits. Nothing
            // yields from here to the journal appends, so no turn slips in.
            const occupied = conversationRefusal(target.thread);
            if (occupied !== undefined)
              return { kind: "code-native-session-refused", message: occupied.message };
            // The session was claimed for the thread as it stood before the
            // provider was asked. A thread rebound meanwhile (a relink that
            // moved its checkout, another provider or folder) would journal a
            // session for a checkout it no longer has, which neither a send
            // nor another adoption could then take up.
            const current = options.persistence.readThreadWithCheckout(target.thread.id);
            if (
              current === undefined ||
              adoptionBinding(current) !== adoptionBinding(target.thread)
            )
              return {
                kind: "code-native-session-refused",
                message: "This thread changed while it took up the session. Try again.",
              };
            // The session began outside Octant, so whatever it read there is
            // unseen here: the thread carries outside content from its start.
            const marked = options.recordExternalContentIngestion?.({
              threadId: String(target.thread.id),
              provenance: { origin: "external-content", sourceLabel: "adopted-provider-session" },
              contentReference: `adopted-session-${createHash("sha256")
                .update(`${String(target.thread.providerInstanceId)}\0${nativeSessionId}`)
                .digest("hex")}`,
              correlationId: options.uuid(),
              authorized: true,
              actor: adoptingActor ?? options.actor,
            });
            if (
              marked === undefined ||
              (marked.kind !== "recorded" && marked.kind !== "already-recorded")
            )
              return {
                kind: "code-native-session-refused",
                message: "The thread could not be marked as carrying outside content.",
              };
            const operationId = decodeCodeOperationId(options.uuid());
            const thread = target.thread;
            const cursor = adopted.success;
            // One journal unit: an adoption is recorded whole or not at all, so
            // a claim given back never leaves half an adoption behind.
            const releaseActor = events.actingFor(operationId, adoptingActor);
            try {
              options.persistence.journal.transaction(() => {
                events.append({
                  threadId: thread.id,
                  operationId,
                  expectedCursor: 0,
                  event: {
                    kind: "native-session-adopted",
                    nativeSessionId,
                    providerInstanceId: thread.providerInstanceId,
                  },
                });
                events.append({
                  threadId: thread.id,
                  operationId,
                  expectedCursor: 1,
                  event: {
                    kind: "provider-session-ready",
                    sessionId,
                    providerInstanceId: thread.providerInstanceId,
                    modelId: thread.modelId,
                    checkoutId: thread.checkoutId,
                    resumeCursor: cursor,
                  },
                });
                // The session's earlier conversation, as the thread's own record:
                // never prompt context, since the provider already holds it.
                options.persistence.journal.append(
                  nativeSessionHistoryAppend({
                    threadId: String(thread.id),
                    mode: THREAD_ROUTE.checkout,
                    providerInstanceId: thread.providerInstanceId,
                    nativeSessionId,
                    history,
                    eventId: options.uuid(),
                    correlationId: options.uuid(),
                    actor: adoptingActor ?? options.actor,
                    occurredAt: options.clock(),
                  }),
                );
              });
            } finally {
              releaseActor();
            }
            committed = true;
            return { kind: "code-native-session-adopted", threadId, nativeSessionId };
          } finally {
            if (!committed)
              await Effect.runPromise(
                (
                  target.nativeSessions.release?.({
                    instanceId: target.thread.providerInstanceId,
                    nativeSessionId,
                    sessionId,
                  }) ?? Effect.void
                ).pipe(Effect.catch(() => Effect.void)),
              );
          }
        } finally {
          adoptingThreads.delete(key);
        }
      },
      import: (windowId, threadId, nativeSessionId, actor, before) =>
        importNativeSession(windowId, threadId, nativeSessionId, before, actor),
      firstRun: { list: firstRunListed, import: firstRunImported },
    },
    subscribe: (windowId, threadId, operationId, afterCursor, limit, signal) =>
      service.subscribe(windowId, threadId, operationId, afterCursor, limit, signal),
    holdsRead: (operationId) => service.holdsRead(operationId),
    readRepositoryTestStatus: (windowId, threadId, checkoutId) =>
      service.readRepositoryTestStatus(windowId, threadId, checkoutId),
    createReviewFinding: (windowId, input, admissionCurrent, actor) =>
      reviewFindings.create(windowId, input, admissionCurrent, actor),
    resolveReviewTarget: (windowId, input, admissionCurrent) =>
      service.resolveReviewTarget(windowId, input, admissionCurrent),
    retainPullRequestDiff: (windowId, input) => service.retainPullRequestDiff(windowId, input),
    conversation: async (windowId, threadId, afterCursor, limit) => {
      const thread = options.persistence.readThreadWithCheckout(threadId);
      if (thread === undefined || thread.id !== threadId) {
        throw new CodeOperationServiceError("invalid");
      }
      if (!(await options.windowAccess.canAccessProject(windowId, thread.projectId))) {
        throw new CodeOperationServiceError("unauthorized");
      }
      const page = events.conversation({
        threadId,
        afterCursor,
        limit,
        providerInstanceId: thread.providerInstanceId,
        checkoutId: thread.checkoutId,
      });
      return {
        ...page,
        turns: turnsWithReadableSenders(
          page.turns,
          options.evidence,
          options.olderFollowUpSenders?.(String(threadId)),
        ),
      };
    },
    conversationForHostExport: async (threadId, afterCursor, limit) => {
      const thread = options.persistence.readThreadWithCheckout(threadId);
      if (thread === undefined || thread.id !== threadId) {
        throw new CodeOperationServiceError("invalid");
      }
      const page = events.conversation({
        threadId,
        afterCursor,
        limit,
        providerInstanceId: thread.providerInstanceId,
        checkoutId: thread.checkoutId,
      });
      return {
        ...page,
        turns: turnsWithReadableSenders(
          page.turns,
          options.evidence,
          options.olderFollowUpSenders?.(String(threadId)),
        ),
      };
    },
    conversationWindow: async (windowId, threadId, request) => {
      const thread = options.persistence.readThreadWithCheckout(threadId);
      if (thread === undefined || thread.id !== threadId) {
        throw new CodeOperationServiceError("invalid");
      }
      if (!(await options.windowAccess.canAccessProject(windowId, thread.projectId))) {
        throw new CodeOperationServiceError("unauthorized");
      }
      const read = events.conversationWindow({
        threadId,
        limit: request.limit,
        ...(request.before === undefined ? {} : { before: request.before }),
        ...(request.through === undefined ? {} : { through: request.through }),
        providerInstanceId: thread.providerInstanceId,
        checkoutId: thread.checkoutId,
      });
      return read.status !== "ok"
        ? read
        : {
            ...read,
            window: {
              ...read.window,
              turns: turnsWithReadableSenders(
                read.window.turns,
                options.evidence,
                options.olderFollowUpSenders?.(String(threadId)),
              ),
            },
          };
    },
    turnSteps: async (windowId, threadId, operationId, request) => {
      const thread = options.persistence.readThreadWithCheckout(threadId);
      if (thread === undefined || thread.id !== threadId) {
        throw new CodeOperationServiceError("invalid");
      }
      if (!(await options.windowAccess.canAccessProject(windowId, thread.projectId))) {
        throw new CodeOperationServiceError("unauthorized");
      }
      return events.turnSteps({
        threadId,
        operationId,
        after: request.after,
        limit: request.limit,
        // Where the host has no setting to read, a turn below Full access keeps
        // the default and Full access keeps every call.
        toolStepLimit:
          options.toolStepLimit ??
          ((fullAccess) => (fullAccess ? undefined : DEFAULT_THREAD_TOOL_STEPS_PER_TURN)),
      });
    },
    mergeForkContext: (windowId, forkThreadId, throughOperationId, contextInputPolicy) =>
      mergeForkConversation(
        {
          ...(options.conversationInputTransfer === undefined
            ? {}
            : { conversationInputTransfer: options.conversationInputTransfer }),
          read: options.forkMergeBackContext,
          readThread: (id) => options.persistence.readThreadWithCheckout(id),
          canAccessProject: (id, projectId) => options.windowAccess.canAccessProject(id, projectId),
          forkTurns: (id) => checkoutThreadTurns((page) => events.conversation(page), id),
          events,
          putEvidence: (content) => options.evidence.put(content),
          ...(options.recordExternalContentIngestion === undefined
            ? {}
            : { recordExternalContentIngestion: options.recordExternalContentIngestion }),
          uuid: options.uuid,
        },
        {
          windowId,
          forkThreadId,
          throughOperationId,
          ...(contextInputPolicy === undefined ? {} : { contextInputPolicy }),
        },
      ),
    forkPoint: async (windowId, source, throughOperationId) => {
      if (!(await options.windowAccess.canAccessProject(windowId, source.projectId))) {
        return { status: "refused", reason: "unavailable" };
      }
      // A fork starts from files this host's Git captured. A remote root's
      // path names a folder on another machine, and on this host either
      // nothing or an unrelated folder of the same name, so no capture runs.
      if (options.persistence.readCodeCheckout(source.checkoutId)?.kind === "remote-root") {
        return { status: "refused", reason: "unavailable" };
      }
      const turns = checkoutThreadTurns((page) => events.conversation(page), source.id, {
        includeRewound: true,
      });
      const shown = checkoutThreadTurns((page) => events.conversation(page), source.id);
      if (turns === undefined || shown === undefined)
        return { status: "refused", reason: "not-found" };
      const choice = chooseCodeForkPoint(
        turns,
        throughOperationId,
        new Set(shown.map((turn) => String(turn.operationId))),
      );
      if (choice.kind === "refused") return { status: "refused", reason: choice.reason };
      if (choice.kind === "checkpoint") return forkPointFrom(choice.checkpoint);
      // The named turn is the newest: the checkout as it stands now is its result.
      return captureCheckoutNow(windowId, source);
    },
    checkoutCapture: async (windowId, source) => {
      if (!(await options.windowAccess.canAccessProject(windowId, source.projectId))) {
        return { status: "refused", reason: "unavailable" };
      }
      const checkout = options.persistence.readCodeCheckout(source.checkoutId);
      if (checkout === undefined || checkout.kind === "remote-root") {
        return { status: "refused", reason: "unavailable" };
      }
      // A submodule's own changes and an untracked nested repository are
      // recorded by a capture only as commit pointers; a move that claimed
      // to copy them would lose them, so it names them and refuses instead.
      const root = await authority.resolveCheckoutRoot(windowId, source, checkout);
      if (root === undefined) return { status: "refused", reason: "unavailable" };
      // A port that cannot tell refuses rather than claim a complete copy.
      const nested = await mutation.uncopyableNestedChanges?.({ checkoutRoot: root.checkoutRoot });
      if (nested === undefined) return { status: "refused", reason: "unavailable" };
      const paths = [...new Set([...nested.submodules, ...nested.nestedRepositories])].sort();
      if (paths.length > 0) {
        return {
          status: "refused",
          reason: "nested-changes",
          paths,
          ...(nested.submodules.length > 0 ? { submodulePaths: nested.submodules } : {}),
          ...(nested.nestedRepositories.length > 0
            ? { nestedRepositoryPaths: nested.nestedRepositories }
            : {}),
        };
      }
      return captureCheckoutNow(windowId, source);
    },
    readChangesSinceMessage: async (windowId, query, call) => {
      try {
        return await service.readChangesSinceMessage(windowId, query, call, options.clock);
      } catch (error) {
        throw codeEvidenceReadFailure(error);
      }
    },
    readEvidence: async (windowId, threadId, operationId, contentId, admissionCurrent) => {
      try {
        const evidence = await service.readEvidence(
          windowId,
          threadId,
          operationId,
          contentId,
          admissionCurrent,
        );
        const bytes = new TextEncoder().encode(evidence.text);
        const digest = createHash("sha256").update(bytes).digest("hex");
        if (
          bytes.byteLength !== evidence.reference.byteLength ||
          digest !== evidence.reference.digest
        ) {
          throw new Error("verification failed");
        }
        return { bytes, digest, byteLength: bytes.byteLength };
      } catch (error) {
        throw codeEvidenceReadFailure(error);
      }
    },
    readEvidenceForHostExport: async (threadId, operationId, contentId) => {
      try {
        const evidence = await service.readEvidenceForHostExport(threadId, operationId, contentId);
        const bytes = new TextEncoder().encode(evidence.text);
        const digest = createHash("sha256").update(bytes).digest("hex");
        if (
          bytes.byteLength !== evidence.reference.byteLength ||
          digest !== evidence.reference.digest
        ) {
          throw new Error("verification failed");
        }
        return { bytes, digest, byteLength: bytes.byteLength };
      } catch (error) {
        throw codeEvidenceReadFailure(error);
      }
    },
    readEvidenceBatch: async (windowId, input, admissionCurrent) => {
      try {
        return decodeCodeEvidenceBatchResponse({
          threadId: input.threadId,
          items: await service.readEvidenceBatch(
            windowId,
            input.threadId,
            input.items,
            admissionCurrent,
          ),
        });
      } catch (error) {
        throw codeEvidenceReadFailure(error);
      }
    },
    close: async () => {
      await service.closeRepositoryTests();
      await turns.closeAll();
      await terminal.closeAll();
    },
    reconcile: async () => {
      await Promise.all([
        terminalProcessPort.reconcile?.() ?? Promise.resolve(),
        testProcess.reconcile?.() ?? Promise.resolve(),
      ]);
    },
  };
  return runtime;
}

function terminalLiveFailure(error: unknown): Error {
  const category =
    error instanceof CodeOperationServiceError ? error.category : ("unavailable" as const);
  return Object.assign(new Error("Terminal output is unavailable."), {
    failure: {
      category,
      message:
        category === "unauthorized"
          ? "Terminal output is unauthorized."
          : "Terminal output is unavailable.",
    },
  });
}

function codeEvidenceReadFailure(error: unknown): Error {
  const category =
    error instanceof CodeOperationServiceError ? error.category : ("unavailable" as const);
  return Object.assign(new Error("Operation evidence is unavailable."), {
    failure: {
      category,
      message:
        category === "unauthorized"
          ? "Operation evidence is unauthorized."
          : "Operation evidence is unavailable.",
    },
  });
}

interface ApprovalContext {
  readonly projectId: ThreadWithCheckout["projectId"];
  readonly threadId: ThreadId;
  readonly checkoutId: CodeCheckoutIdentity["id"];
  readonly repositoryId: CodeCheckoutIdentity["repositoryId"];
  readonly checkoutHead: CodeCheckoutIdentity["head"];
  readonly pullRequestTarget?: Readonly<{
    baseRepository: string;
    baseBranch: string;
    head: string;
  }>;
}

async function approvalContext(
  options: CodeOperationRuntimeOptions,
  command: CodeOperationCommand | undefined,
  thread: ThreadWithCheckout,
  checkout: CodeCheckoutIdentity,
): Promise<ApprovalContext | undefined> {
  const changesPullRequest =
    command?.kind === "create-pull-request" ||
    command?.kind === "update-pull-request" ||
    command?.kind === "comment-pull-request" ||
    command?.kind === "merge-pull-request";
  const pullRequestTarget = changesPullRequest
    ? await options.resolvePullRequestTarget(thread.id)
    : undefined;
  if (changesPullRequest && pullRequestTarget === undefined) return undefined;
  return {
    projectId: thread.projectId,
    threadId: thread.id,
    checkoutId: checkout.id,
    repositoryId: checkout.repositoryId,
    checkoutHead: checkout.head,
    ...(pullRequestTarget === undefined
      ? {}
      : {
          pullRequestTarget: {
            baseRepository: pullRequestTarget.baseRepository,
            baseBranch: pullRequestTarget.baseBranch,
            head: pullRequestTarget.head,
          },
        }),
  };
}

async function resolveAppleApprovalScope(
  options: CodeOperationRuntimeOptions,
  windowId: WindowId,
  request: AppleActionRequest,
): Promise<
  { readonly thread: ThreadWithCheckout; readonly checkout: CodeCheckoutIdentity } | undefined
> {
  return resolveDeviceApprovalScope(options, windowId, request);
}

async function resolveAndroidApprovalScope(
  options: CodeOperationRuntimeOptions,
  windowId: WindowId,
  request: AndroidEmulatorRequest,
): Promise<
  { readonly thread: ThreadWithCheckout; readonly checkout: CodeCheckoutIdentity } | undefined
> {
  return resolveDeviceApprovalScope(options, windowId, request);
}

async function resolveDeviceApprovalScope(
  options: CodeOperationRuntimeOptions,
  windowId: WindowId,
  request: {
    readonly threadId: ThreadId;
    readonly checkoutId: CodeCheckoutIdentity["id"];
    readonly authority: AppleActionRequest["authority"];
  },
  /** The posture that decides; a live turn may run narrower than the stored thread. */
  effectiveThread: (thread: ThreadWithCheckout) => ThreadWithCheckout = (thread) => thread,
): Promise<
  { readonly thread: ThreadWithCheckout; readonly checkout: CodeCheckoutIdentity } | undefined
> {
  const thread = options.persistence.readThreadWithCheckout(request.threadId);
  const checkout = options.persistence.readCodeCheckout(request.checkoutId);
  if (
    thread === undefined ||
    checkout === undefined ||
    thread.checkoutId !== checkout.id ||
    thread.repositoryId !== checkout.repositoryId ||
    thread.projectId !== request.authority.projectId ||
    thread.providerInstanceId !== request.authority.providerInstanceId ||
    thread.lifecycle !== "active" ||
    !decidesCodeEffectsByApproval(effectiveThread(thread).executionPolicy) ||
    checkout.availability !== "available" ||
    request.authority.mode !== THREAD_ROUTE.checkout ||
    request.authority.extension.kind !== "core" ||
    !(await options.windowAccess.canAccessProject(windowId, thread.projectId))
  ) {
    return undefined;
  }
  return { thread, checkout };
}

export function approvalPrompt(
  effect: CodeOperationApprovalRequest["effect"],
  thread: ThreadWithCheckout,
  checkout: CodeCheckoutIdentity,
  pullRequestTarget: ApprovalContext["pullRequestTarget"],
  hunkDetail?: string,
): { readonly message: string; readonly detail: string } {
  const wording = approvalWording(effect, thread, checkout, pullRequestTarget, hunkDetail);
  return {
    message: wording.message,
    detail: boundApprovalDetail(`${wording.effectDetail}\n\n${wording.scope}`),
  };
}

/** What one approval names: its question, the act in full, and the thread and branch it acts in. */
function approvalWording(
  effect: CodeOperationApprovalRequest["effect"],
  thread: ThreadWithCheckout,
  checkout: CodeCheckoutIdentity,
  pullRequestTarget: ApprovalContext["pullRequestTarget"],
  hunkDetail?: string,
): { readonly message: string; readonly effectDetail: string; readonly scope: string } {
  const head =
    checkout.head.kind === "branch"
      ? `Branch: ${checkout.head.name}`
      : checkout.head.kind === "detached"
        ? "Detached checkout"
        : "Folder without Git";
  const scope = [`Thread: ${thread.title}`, head].join("\n");
  let message: string;
  let effectDetail: string;
  if (effect.kind === "create-thread-full-access") {
    message = "Allow full access for this thread?";
    effectDetail = "Full repository and shell access";
  } else if (effect.kind === THREAD_PROTOCOL.managedFullAccess) {
    message = "Allow full access for this new thread?";
    const source = effect.source;
    effectDetail =
      source === undefined
        ? "Create managed worktree"
        : `Create managed worktree from ${source.checkoutHead.kind === "branch" ? source.checkoutHead.name : "detached source"}`;
  } else if (effect.kind === "change-thread-full-access") {
    message = "Elevate this thread to full access?";
    effectDetail = "Full repository and shell access";
  } else if (effect.kind === "apple-action") {
    // Allow input is approved once per Simulator, not once per tap, and the
    // dialog says what that approval covers. Clicks never raise it.
    const input =
      isAppleSimulatorInputKind(effect.request.kind) ||
      isAppleSimulatorOpenInputKind(effect.request.kind);
    const url = "url" in effect.request ? effect.request.url : undefined;
    message = input
      ? "Allow input to this Simulator?"
      : url !== undefined
        ? "Open this URL on the Simulator?"
        : effect.request.kind === "start-recording"
          ? "Record this Simulator's screen?"
          : `Allow Apple ${effect.request.kind}?`;
    effectDetail = [
      // The whole address, exactly as the device receives it: the approval
      // binds to it, and the evidence later keeps only its origin.
      ...(url === undefined ? [] : [`URL: ${url}`]),
      ...(input
        ? [
            "Covers taps, swipes, typing and keys on this Simulator for 15 minutes after each input.",
          ]
        : []),
      `Action: ${effect.request.kind}`,
      `Platform: ${"platform" in effect.request ? effect.request.platform : "Simulator"}`,
      ...(effect.request.simulatorId === undefined
        ? []
        : [`Simulator: ${effect.request.simulatorId}`]),
      ...("projectPath" in effect.request ? [`Project: ${effect.request.projectPath}`] : []),
      ...("scheme" in effect.request && effect.request.scheme !== undefined
        ? [`Scheme: ${effect.request.scheme}`]
        : []),
      ...("simulatorId" in effect.request && !("projectPath" in effect.request)
        ? appManagementDetail(effect.request)
        : []),
    ].join("\n");
  } else if (effect.kind === "android-action") {
    const input =
      isAndroidEmulatorInputKind(effect.request.kind) ||
      isAndroidEmulatorOpenInputKind(effect.request.kind);
    const url = effect.request.url;
    message = input
      ? "Allow input to this emulator?"
      : url !== undefined
        ? "Open this URL on the emulator?"
        : effect.request.kind === "start-recording"
          ? "Record this emulator's screen?"
          : `Allow Android ${effect.request.kind}?`;
    effectDetail = [
      ...(url === undefined ? [] : [`URL: ${url}`]),
      ...(input
        ? ["Covers taps, swipes, typing and keys on this emulator for 15 minutes after each input."]
        : []),
      `Action: ${effect.request.kind}`,
      `Emulator: ${effect.request.emulatorId}`,
      ...(effect.request.apkPath === undefined ? [] : [`APK: ${effect.request.apkPath}`]),
      ...(effect.request.packageName === undefined
        ? []
        : [`Package: ${effect.request.packageName}`]),
    ].join("\n");
  } else {
    const command = effect.command;
    switch (command.kind) {
      case "start-terminal":
        message = "Allow terminal access?";
        effectDetail = `Start repository terminal (${command.columns} × ${command.rows})${command.credentialRefs.length === 0 ? "" : ` with credentials: ${command.credentialRefs.join(", ")}`}`;
        break;
      case "run-repository-test":
        message = "Allow repository test execution?";
        effectDetail = `${command.definition.name}\n${command.definition.argv.join(" ")}\nWorking directory: ${command.definition.cwd}`;
        break;
      case "cancel-repository-test":
        message = "Allow repository test cancellation?";
        effectDetail = `Cancel test run ${command.testRunId}`;
        break;
      case "stage-git-hunks":
      case "unstage-git-hunks":
      case "reverse-git-hunks":
        if (hunkDetail === undefined)
          throw new TypeError("Selected Git comparison is unavailable.");
        message =
          command.kind === "reverse-git-hunks"
            ? "Reverse these uncommitted hunks?"
            : command.kind === "stage-git-hunks"
              ? "Stage these selected hunks?"
              : "Unstage these selected hunks?";
        effectDetail = `${command.kind === "reverse-git-hunks" ? "Selected uncommitted changes are lost. Other hunks and the index are kept.\n" : "Working files are kept.\n"}${hunkDetail}`;
        break;
      case "stage-git":
        message = "Allow staging these changes?";
        effectDetail = command.paths.join("\n");
        break;
      case "unstage-git":
        message = "Allow unstaging these changes?";
        effectDetail = `These files leave the index:\n${command.paths.join("\n")}`;
        break;
      case "restore-git-checkpoint":
        if (command.checkpoint.selection) {
          message = "Undo the restore for these files?";
          effectDetail = command.checkpoint.selection.paths.join("\n");
          break;
        }
        message = "Restore the checkout to this checkpoint?";
        // The one Git effect that destroys work the user never staged, so the
        // prompt names what is at risk before naming the point restored to.
        effectDetail = [
          "Uncommitted work not saved in this checkpoint is overwritten.",
          `Worktree: ${command.checkpoint.worktree}`,
          `Index: ${command.checkpoint.index}`,
          ...(command.checkpoint.head === undefined
            ? ["HEAD: no commits"]
            : [`HEAD: ${command.checkpoint.head}`]),
        ].join("\n");
        break;
      case THREAD_COMMAND.checkout.rewind:
        message =
          command.scope === "conversation"
            ? "Rewind this thread's conversation?"
            : "Rewind this thread and put the files back?";
        // The host picks the checkpoint from its own record, so the prompt
        // names what is at risk rather than a tree the command never carried.
        effectDetail = [
          command.scope === "files"
            ? "The files go back to how they were before the chosen message."
            : "The chosen message and every later one leave the conversation.",
          ...(command.scope === "conversation"
            ? []
            : [
                command.fileScope === "folder"
                  ? "The whole folder goes back, including your edits and other threads’ work. Undo restore puts it back."
                  : "Only files changed during this thread’s turns and still matching the preview go back. Undo restore puts them back.",
              ]),
        ].join("\n");
        break;
      case "discard-git-changes":
        message = "Discard uncommitted changes?";
        effectDetail = `These files lose their uncommitted changes:\n${command.paths.join("\n")}`;
        break;
      case "commit-git":
        message = "Allow committing these changes?";
        effectDetail = `${command.message}\n\n${command.stagedSummary.map(({ path }) => path).join("\n")}`;
        break;
      case "switch-git-branch":
        message = "Switch this checkout's branch?";
        effectDetail = [
          `Target branch: ${command.branch}`,
          command.dirty === "stash"
            ? "Uncommitted changes are stashed first."
            : "Refused if the checkout has uncommitted changes.",
        ].join("\n");
        break;
      case "create-git-branch":
        message = "Make a new branch in this checkout?";
        effectDetail = [
          `New branch: ${command.branch}`,
          "The checkout moves onto it. Uncommitted changes come along as they are.",
        ].join("\n");
        break;
      case "pull-git":
        message = "Pull this checkout's branch?";
        effectDetail = [
          "Fetches the branch from its remote and fast-forwards the checkout to it.",
          "Refused if the branch has diverged; nothing is merged or rebased.",
          `HEAD ${command.expectedHeadOid}`,
        ].join("\n");
        break;
      case "push-git":
        message =
          command.force === undefined
            ? "Allow pushing these changes?"
            : // A short form of this card shows its first line alone.
              `Force-push ${command.remoteRef.replace(/^refs\/heads\//, "")} to ${command.remote}?`;
        effectDetail = [
          `${command.remote}: ${command.localRef} → ${command.remoteRef}`,
          ...(command.force === undefined
            ? []
            : [
                command.force.mode === "with-lease"
                  ? `Replaces the remote branch only if it is still ${command.force.expectedRemoteOid}`
                  : "Overwrites the remote branch, whatever is there",
              ]),
          `HEAD ${command.expectedHeadOid}`,
        ].join("\n");
        break;
      case "create-pull-request":
        message =
          command.draft === true
            ? "Allow draft pull request creation?"
            : "Allow pull request creation?";
        effectDetail = [
          `Target: ${pullRequestTarget?.baseRepository}:${command.baseBranch ?? pullRequestTarget?.baseBranch}`,
          ...(command.baseBranch === undefined
            ? []
            : ["Stacked on the open pull request of that branch"]),
          `Head: ${pullRequestTarget?.head}`,
          `Title: ${command.title}`,
          "Body:",
          command.body,
        ].join("\n");
        break;
      case "update-pull-request":
        message = "Allow pull request change?";
        effectDetail = [
          `Pull request of ${pullRequestTarget?.head} in ${pullRequestTarget?.baseRepository}`,
          ...(command.draft === undefined
            ? []
            : [command.draft ? "Turn it back into a draft" : "Mark it ready for review"]),
          ...(command.state === undefined
            ? []
            : [command.state === "closed" ? "Close it (the branch stays)" : "Reopen it"]),
          ...((command.addLabels?.length ?? 0) === 0
            ? []
            : [`Add labels: ${command.addLabels?.join(", ")}`]),
          ...((command.removeLabels?.length ?? 0) === 0
            ? []
            : [`Remove labels: ${command.removeLabels?.join(", ")}`]),
          ...(command.title === undefined ? [] : [`Title: ${command.title}`]),
          ...(command.body === undefined ? [] : ["Body:", command.body]),
        ].join("\n");
        break;
      case "comment-pull-request":
        message = "Post this under your name?";
        effectDetail = [
          `Pull request of ${pullRequestTarget?.head} in ${pullRequestTarget?.baseRepository}`,
          command.reviewThreadId === undefined ? "Comment:" : "Reply in one review thread:",
          command.body,
        ].join("\n");
        break;
      case "merge-pull-request":
        message = "Allow merging this pull request?";
        effectDetail = [
          `Pull request of ${pullRequestTarget?.head} in ${pullRequestTarget?.baseRepository}`,
          `Method: ${command.method}`,
          `Only if its head is still ${command.headSha} and its required checks pass`,
        ].join("\n");
        break;
      case "create-review-finding":
        message = "Allow local review update?";
        effectDetail = `${command.path} · ${command.severity}\n${command.summary}`;
        break;
      case "update-review-finding":
        message = "Allow local review update?";
        effectDetail = `${command.state} finding ${command.findingId}`;
        break;
      default:
        throw new TypeError("Unsupported Code approval effect.");
    }
  }
  return { message, effectDetail, scope };
}

/**
 * Stands in for the operation a session read would otherwise exclude: a
 * compaction is no turn, so every recorded turn counts as an earlier one.
 */
const NO_OPERATION = decodeCodeOperationId("00000000-0000-4000-8000-000000000000");

const APPROVAL_DETAIL_SUFFIX =
  "\n[Additional approval detail omitted; the exact effect remains digest-bound.]";

/** What an app or settings action does to which app, as far as the card has room for it. */
function appManagementDetail(request: AppleSimulatorRequest): ReadonlyArray<string> {
  const { location } = request;
  return [
    ...(request.appPath === undefined ? [] : [`App: ${request.appPath}`]),
    ...(request.bundleIdentifier === undefined ? [] : [`App: ${request.bundleIdentifier}`]),
    ...(request.permission === undefined
      ? []
      : [`Permission: ${request.permissionChange ?? "grant"} ${request.permission}`]),
    ...(location === undefined
      ? []
      : [
          location === "none"
            ? "Location: no override"
            : `Location: ${location.latitude}, ${location.longitude}`,
        ]),
    ...(request.payload === undefined ? [] : [`Notification: ${request.payload}`]),
  ];
}

function boundApprovalDetail(detail: string): string {
  const maximumBytes = MAX_CODE_OPERATION_TEXT_BYTES + 4_096;
  const bytes = new TextEncoder().encode(detail);
  if (bytes.byteLength <= maximumBytes) return detail;
  const suffixBytes = new TextEncoder().encode(APPROVAL_DETAIL_SUFFIX).byteLength;
  const prefixBytes = Math.max(0, maximumBytes - suffixBytes);
  return `${new TextDecoder().decode(bytes.slice(0, prefixBytes))}${APPROVAL_DETAIL_SUFFIX}`;
}

type HandoffAttached = Extract<CodeOperationEvent, { readonly kind: "context-handoff-attached" }>;

/**
 * The handoff record a turn still has to journal, without the content
 * reference a text handoff gets when it is saved. A fork that took up the
 * source's own session carries no text, so its record has no content.
 */
type PendingHandoffRecord = HandoffAttached extends infer Record
  ? Record extends { readonly content: unknown }
    ? Omit<Record, "content">
    : Record
  : never;

/** The running checkout turns, by thread id. */
/** A provider turn that just stopped: its operation and the model it launched on. */
export interface CodeStoppedTurn {
  readonly operationId: string;
  readonly providerInstanceId: string;
  readonly modelId: string;
}

export type CodeActiveTurns = Map<string, ActiveTurn>;

/**
 * The durable thread as its running turn may use it. A one-shot overlay is
 * the requested ceiling and the current grant still clamps it, so app-managed
 * tools cannot exceed either the turn or a later lower grant.
 */
export function threadWithActiveTurnPosture(
  thread: ThreadWithCheckout,
  activeTurns: ReadonlyMap<string, Pick<ActiveTurn, "thread" | "routineLevel" | "withoutAuto">>,
): ThreadWithCheckout {
  const active = activeTurns.get(String(thread.id));
  if (active === undefined) return thread;
  const executionPolicy = activeTurnLevel(active, thread.executionPolicy);
  // A turn that started sandboxed stays sandboxed: turning the sandbox off
  // takes effect from the next turn, as a wider posture does.
  const keepsSandbox =
    active.thread.fullAccessSandbox === true && thread.fullAccessSandbox !== true;
  // A routine's turn keeps the Auto or Ask first it was given, which share a
  // posture, as it keeps its level; Plan still wins. A turn its start held
  // without Auto stays without it: that only ever narrows here.
  const autoApprove =
    active.routineLevel === true && thread.executionPolicy !== "plan"
      ? active.thread.autoApprove === true
      : active.withoutAuto === true
        ? false
        : undefined;
  const keepsAuto = autoApprove !== undefined && (thread.autoApprove === true) !== autoApprove;
  if (executionPolicy === thread.executionPolicy && !keepsSandbox && !keepsAuto) return thread;
  return {
    ...thread,
    executionPolicy,
    ...(keepsSandbox ? { fullAccessSandbox: true } : {}),
    ...(keepsAuto && autoApprove !== undefined ? { autoApprove } : {}),
  };
}

/**
 * The level a running turn holds against its thread's level now. A routine's
 * turn started at the level the routine was given keeps it, above or below
 * the thread's: the routine's level is the person's or the creating turn's
 * own grant, not a request the thread narrows. Plan is the exception: a
 * thread the person switches to Plan narrows the routine's turn too, as it
 * would a message they queued. Any other turn is clamped, so a later lower
 * grant takes effect at once.
 */
export function activeTurnLevel(
  active: Pick<ActiveTurn, "thread" | "routineLevel">,
  thread: ThreadWithCheckout["executionPolicy"],
): ThreadWithCheckout["executionPolicy"] {
  if (active.routineLevel === true && thread !== "plan") return active.thread.executionPolicy;
  return clampTurnAccessPosture({ requested: active.thread.executionPolicy, thread });
}

/** The checkout thread whose running turn holds this provider session, if any. */
export function threadOfActiveSession(
  activeTurns: ReadonlyMap<string, Pick<ActiveTurn, "thread" | "sessionId" | "requestedSessionId">>,
  sessionId: string,
): string | undefined {
  for (const active of activeTurns.values()) {
    if (active.sessionId === sessionId || active.requestedSessionId === sessionId) {
      return String(active.thread.id);
    }
  }
  return undefined;
}

function checkoutUnchanged(before: GitTreeSnapshot, after: GitTreeSnapshot | undefined): boolean {
  return (
    after !== undefined &&
    after.index === before.index &&
    after.worktree === before.worktree &&
    after.head === before.head
  );
}

interface ActiveTurn {
  /**
   * A move into a worktree this turn's agent scheduled. It runs when the turn
   * ends, never under it: the move ends the session the turn is in.
   */
  pendingWorktreeMove?: {
    readonly branchName?: string;
    readonly baseRef?: string;
    readonly startFromOrigin?: boolean;
    readonly runSetupScript?: boolean;
    readonly continuationPrompt?: string;
    readonly continuationLevel?: ThreadWithCheckout["executionPolicy"];
    readonly continuationWithheld?: ContinuationWithheld;
  };
  readonly inputsCurrent?: () => boolean;
  /**
   * A provider-switch or fork handoff this turn selected and has not
   * journaled yet. It is journaled when the new session is ready, before the
   * prompt is sent.
   */
  pendingHandoff?: {
    readonly blocks: ReadonlyArray<ProviderContextBlock>;
    readonly record: PendingHandoffRecord;
  };
  /**
   * Merged fork conversations this turn carries and has not journaled as
   * carried yet. Journaled with the handoff, before the prompt is sent.
   */
  pendingForkMerges?: ReadonlyArray<ForkContextDelivered>;
  readonly computerUseSelection?: import("@octant/contracts/extensions").ExtensionSelection;
  readonly computerUseDestination?: ComputerUseDestinationSelection;
  /** The selected MCP servers' tools, resolved when the turn was accepted. */
  readonly extensionTools?: AppManagedToolSet;
  /** Frozen MCP servers attached when this turn started. */
  readonly attachedMcpServers?: ReadonlyArray<LiveTurnMcpServerAttachment>;
  /**
   * A server Project's turn: the harness's tools on the server, bound when
   * the turn was taken on. They are the turn's whole tool set; nothing of
   * this host's checkout tools joins them.
   */
  readonly serverTools?: AppManagedToolSet;
  /**
   * A server Project's turn whose runtime runs on the server itself: its own
   * tools act there, and only the sets that touch this host's records join it.
   */
  readonly serverPlacement?: ProviderServerPlacement;
  readonly extensionSelections?: ReadonlyArray<
    import("@octant/contracts/extensions").ExtensionSelection
  >;
  readonly windowId: WindowId;
  /**
   * The thread as the turn started on it, and the ceiling of what the turn
   * may do. It narrows to Plan when the turn enters Plan in place, so a level
   * the person raises again meanwhile applies only from the next turn.
   */
  thread: ThreadWithCheckout;
  /** The routine run this turn was started for, from the dispatcher only. */
  readonly routineRun?: AutomationRunReference;
  /**
   * True only for local host-owned coordinator/worker turn starts, wakes, and
   * continuations (never routines, peer-member actions or PR review wakes).
   */
  readonly coordinatorHostTurn?: true;
  /** Where the turn came from, when that lets it hold its coordinator's scope. */
  readonly coordinatorScopeOrigin?: CoordinatorScopeOrigin;
  /**
   * Set when the dispatcher started this turn at the level its routine was
   * given; the thread's level does not narrow it (see {@link activeTurnLevel}).
   */
  readonly routineLevel?: true;
  /**
   * Set when what started this turn holds it without Auto (a held turn's
   * usage-limit continuation, or a recovered start, that ran without it); the
   * thread's Auto does not reach it while it runs.
   */
  readonly withoutAuto?: true;
  readonly operationId: CodeOperationId;
  readonly sessionId: string;
  readonly requestedSessionId: string;
  readonly isolatedSession: boolean;
  readonly providerRoot: string;
  readonly folderCurrent?: () => boolean;
  readonly agentRepository?: { readonly revision: number; readonly direct: boolean };
  readonly checkoutRoot: string;
  /** Read once as the turn starts, so `#launch` stays synchronous. */
  readonly designSystem?: DesignSystemTurnContext;
  /** Read once as the turn starts, as the design system is. */
  readonly repositoryInstructions?: ReadonlyArray<ProviderContextBlock>;
  readonly rootIdentity?: { readonly device: string; readonly inode: string };
  /** The Project's extra folders, granted what the checkout is granted. */
  readonly extraFolders: ReadonlyArray<string>;
  /** The thread's attachments folder, read at every level and written at none. */
  readonly attachmentsFolder?: string;
  /** Where the thread's runtime keeps its own scratch. */
  readonly runtimeScratch?: ProviderRuntimeScratch;
  /** A kept session's terms, from the Project as it stood when `extraFolders` was read. */
  readonly sessionTerms?: string;
  readonly githubProfile?: GithubProfileRef;
  /** The runtime started this turn by itself; it attaches to the kept session and sends nothing. */
  readonly runtimeTurn?: true;
  readonly driver: ProviderDriver;
  readonly resumeCursor?: ProviderResumeCursor;
  /** What the provider session held of Octant's per-turn context before this turn. */
  readonly carriedSentContext: CarriedSentContext;
  /**
   * Whether this is the thread's first turn on a context of its own: no earlier
   * turn, and no session, handoff or fork conversation carried in.
   */
  readonly firstTurn: boolean;
  /** Which of this turn's context blocks are Octant's instructions and skills. */
  readonly sentContext?: CheckoutTurnSentContext;
  readonly secrets: readonly string[];
  readonly abort: AbortController;
  readonly approvals: Map<string, string>;
  /**
   * What each pending level-change approval asks (to plan first, or to leave
   * Plan) and the level it showed the person it would move the thread to, by
   * approval id. The level it applies is worked out again when it is answered.
   */
  readonly levelChanges: Map<
    string,
    {
      readonly kind: "enter-plan" | "exit-plan";
      readonly to: ProviderExecutionPolicy;
      readonly planReturnPolicy?: ProviderExecutionPolicy;
      readonly planRef?: RecordedThreadPlanRef;
      readonly finishTool?: (outcome: PlanApprovalOutcome) => void;
    }
  >;
  /**
   * The thread's posture, as `#approvalPosture` reads it, when each pending
   * approval (provider or app-managed tool) was asked, by approval id. An
   * allow answered under a different posture is refused, and the approval
   * stays pending under the current one.
   */
  readonly approvalPostures: Map<string, string | undefined>;
  /** The provider's approvals and questions still open, for the turn's silence clock. */
  readonly requestWait: ProviderRequestWait;
  /** The pending provider approvals that offered Allow for this session, by approval id. */
  readonly sessionOffers: Set<string>;
  /**
   * Each app-managed tool ask's settle function: a Browser session, with the
   * site it waits to open, or a device effect, which has none.
   */
  readonly toolApprovals: Map<
    string,
    {
      readonly origin?: string;
      /** The ask offered "Remember for this Project". */
      readonly canRememberForProject?: true;
      /** The ask offered Allow for this session. */
      readonly canKeepForSession?: true;
      /**
       * Only a local window or a device the host's own person paired may
       * allow this ask; anyone else's allow is refused. A denial stands.
       */
      readonly personOnly?: true;
      readonly finish: (outcome: CodeToolAskAnswer) => void;
    }
  >;
  /**
   * This turn's reasoning spans, call bounds, and person waits, fed provider
   * stamps before deltas buffer so chunk flushes never become timestamps.
   */
  readonly turnTiming: TurnActivityTimingTracker;
  readonly browserGrantKeys: Set<string>;
  readonly browserProfileContexts: Set<string>;
  readonly questions: Set<string>;
  /** The provider questions on this turn that ask for a secret; see `answerInput`. */
  readonly secretQuestions: Set<string>;
  readonly providerQuestionnaires: Map<string, Questionnaire>;
  /** What each open provider question asks, for the line its answer leaves; none for a secret. */
  readonly questionPrompts: Map<string, string>;
  /** Questions the native harness asked on this turn; answered by the host, not the provider. */
  readonly harnessQuestions: Set<string>;
  providerSession?: CheckoutTurnSession;
  cursor: number;
  firstMessageJournaled?: boolean;
  /** Streamed text of one channel not yet journaled; see `#bufferDelta`. */
  deltaBurst?: {
    readonly channel: "message" | "reasoning";
    readonly parts: string[];
    bytes: number;
    readonly timer: ReturnType<typeof setTimeout>;
  };
  /** Set once the turn has settled; a late chunk is dropped instead of re-arming a timer. */
  closed?: boolean;
  /** The turn journaled a provider question or an approval, so its end reads which stayed open. */
  asked?: boolean;
  /** Includes completed and automatic asks that leave nothing to settle. */
  hostAsked?: boolean;
  /** A Stop command preceded shutdown, even if its best-effort journal marker failed. */
  stopRequested?: true;
  /** Set when the host's shutdown stopped the turn; it journals no outcome of its own. */
  shutDown?: boolean;
  /**
   * Set when the shutdown found the turn still running or waiting: no Stop,
   * plan change or failure had ended it first, so the provider's later
   * cancellation or failure answers the shutdown and is left out.
   */
  cutOffByShutdown?: boolean;
  /**
   * Reply text the turn streamed after the shutdown's flush, which was dropped:
   * a completion that follows it would read as Done with the reply's end missing.
   */
  droppedTextAfterShutdown?: boolean;
  /** A burst that could not be journaled; the turn may not report `completed` afterwards. */
  deltaFlushFailure?: { readonly error: unknown };
  /** Reason a forced stop journals instead of the runner's generic cancellation copy. */
  interruptMessage?: string;
  /** The turn ended because the person approved its plan and the thread left Plan. */
  planApproved?: true;
  /** Where that approval came from, else where the turn that proposed the plan did. */
  planApprovedFrom?: CoordinatorScopeOrigin | undefined;
  state: "running" | "waiting" | "completed" | "interrupted" | "failed";
  /** The `operation-state` value and reason last journaled, whichever path wrote the frame. */
  lastPersistedState?: "running" | "waiting" | "completed" | "interrupted" | "failed";
  lastPersistedFailure?: string | undefined;
  /** In-flight change-list recording, so a second terminal path waits instead of skipping. */
  changedFilesRecording?: Promise<void>;
  changedFilesObserved?: true;
  /** A claimed change conflicts with an empty final tree, even if later reverted. */
  providerClaimedChanges?: true;
  readonly quietBaseline?: string;
  readonly hookFileObservation?: FolderTurnObservation;
  readonly hookRootCurrent?: () => boolean;
  /**
   * Starting working-tree snapshots across all reachable Git repositories for
   * a multi-repository thread. Undefined on single-repository threads so their
   * changed-files path stays identical.
   */
  linkedCheckpoints?: ReadonlyArray<{
    readonly checkoutId: CodeCheckoutId;
    readonly label: string;
    readonly checkoutRoot: string;
    readonly start: GitTreeSnapshot;
  }>;
  reviewCapture?: CheckoutTurnReviewCaptureScheduler;
  reviewLatest?: CheckoutTurnReviewCapture;
  reviewFinalCaptured?: boolean;
  reviewTreesUnchanged?: boolean;
  exclusiveCheckpoint?: boolean;
  rewindReports?: number;
  rewindChanges?: Map<CodeRelativePath, { readonly worktree: string; readonly index: string }>;
  settledTrees?: { readonly index: string; readonly worktree: string };
  reviewCaptureGuard?: (() => boolean) | undefined;
  /** Current-attempt failure receipt; no new evidence or journal authority. */
  reviewCaptureFailure?: { readonly current: () => boolean; readonly explanation: string };
  launch?: () => void;
  /** Releases the HostDrain registration if the turn never reaches `turnStarted`. */
  releaseDrain?: () => void;
  /** Told once the provider has accepted this turn's prompt and context. */
  readonly onContextDelivered?: () => void;
}

/** Why a turn on a thread whose checkout is a folder on another machine did not start. */
const REMOTE_FOLDER_UNSUPPORTED =
  "This thread's checkout is a folder on a remote machine, which Octant no longer supports. Start a new thread in a local Project.";

/** Why a turn carrying conversation merged back from a fork did not start. */
const FORK_MERGE_UNREADABLE =
  "Conversation merged back from a fork of this thread could not be read, so the message was not sent. Send it again.";

class HandoffUnsaved extends Error {
  readonly fork: boolean;
  constructor(fork: boolean) {
    super();
    this.fork = fork;
  }
}

type ProviderSwitchHandoffRefusal =
  | AgentRunParentContextUnavailableReason
  | "unsupported"
  | "handoff-unreadable"
  | "handoff-unsaved";

/**
 * Why a turn that moved to another provider did not start. Each names what
 * the person can do; none starts the new provider without the handoff.
 */
const PROVIDER_SWITCH_HANDOFF_REFUSALS: Record<ProviderSwitchHandoffRefusal, string> = {
  unsupported:
    "This host cannot hand a thread's conversation to another provider. Restore the previous provider or start a new thread.",
  "thread-unavailable":
    "This thread is no longer available, so its conversation cannot be handed to the new provider.",
  "foreign-thread":
    "The conversation read for the handoff does not belong to this thread, so nothing was handed over. Restore the previous provider or start a new thread.",
  "foreign-project":
    "The conversation read for the handoff does not belong to this thread's Project, so nothing was handed over. Restore the previous provider or start a new thread.",
  "source-point-unavailable":
    "This thread has no recorded conversation to hand to the new provider. Restore the previous provider or start a new thread.",
  "source-empty":
    "This thread has no readable messages to hand to the new provider; earlier messages may have been removed. Restore the previous provider or start a new thread.",
  "source-changed":
    "This thread's conversation changed while it was being read for the handoff. Send the message again.",
  "source-unavailable":
    "This thread's conversation could not be read for the handoff. Send the message again, or restore the previous provider.",
  "invalid-page":
    "This thread's conversation could not be read consistently for the handoff. Send the message again, or restore the previous provider.",
  "history-window-exceeded":
    "This thread's history is too long to choose recent messages to hand over. Restore the previous provider or start a new thread.",
  "handoff-unreadable":
    "The handoff this message was prepared with can no longer be read. Send the message again.",
  "handoff-unsaved":
    "The handoff to the new provider could not be saved, so the message was not sent. Send it again.",
};

type InheritedHandoffRefusal = AgentRunParentContextUnavailableReason | "source-unauthorized";

/**
 * Why a forked thread that moved to another provider did not start because
 * the conversation it inherited could not be read. The new provider is never
 * started with only the fork's own turns while its transcript shows the
 * inherited ones.
 */
const INHERITED_HANDOFF_REFUSALS: Record<InheritedHandoffRefusal, string> = {
  "thread-unavailable":
    "The thread this was forked from is no longer available, so the conversation it carried cannot be handed to the new provider. Restore the previous provider or start a new thread.",
  "source-unauthorized":
    "This window cannot read the thread this was forked from, so nothing was handed to the new provider. Restore the previous provider or start a new thread.",
  "foreign-thread":
    "The conversation read for the handoff does not belong to the thread this was forked from, so nothing was handed over. Restore the previous provider or start a new thread.",
  "foreign-project":
    "The thread this was forked from is not in this thread's Project, so nothing was handed to the new provider. Restore the previous provider or start a new thread.",
  "source-point-unavailable":
    "The reply this was forked from is no longer in its thread's recorded conversation, so nothing was handed to the new provider. Restore the previous provider or start a new thread.",
  "source-empty":
    "The conversation this was forked from has no readable messages left to hand to the new provider; they may have been removed. Restore the previous provider or start a new thread.",
  "source-changed":
    "The thread this was forked from changed while it was being read for the handoff. Send the message again.",
  "source-unavailable":
    "The conversation this was forked from could not be read for the handoff. Send the message again, or restore the previous provider.",
  "invalid-page":
    "The conversation this was forked from could not be read consistently for the handoff. Send the message again, or restore the previous provider.",
  "history-window-exceeded":
    "The conversation up to the fork point is too long to choose recent messages to hand over. Restore the previous provider or start a new thread.",
};

/**
 * Why the first turn after a rewind did not start because the kept turns
 * could not be handed to a fresh session. Each names what the person can do;
 * none starts the session with less than the thread shows.
 */
const REWIND_HANDOFF_REFUSALS: Record<ProviderSwitchHandoffRefusal, string> = {
  unsupported:
    "This host cannot hand a rewound thread's kept turns to a fresh session. Rewind to the first message or start a new thread.",
  "thread-unavailable":
    "This thread is no longer available, so its kept turns cannot be handed to a fresh session.",
  "foreign-thread":
    "The conversation read for the handoff does not belong to this thread, so nothing was handed over. Send the message again.",
  "foreign-project":
    "The conversation read for the handoff does not belong to this thread's Project, so nothing was handed over. Send the message again.",
  "source-point-unavailable":
    "This thread has no recorded conversation left to hand to a fresh session. Rewind to the first message or start a new thread.",
  "source-empty":
    "The turns this thread kept have no readable messages to hand to a fresh session. Rewind to the first message or start a new thread.",
  "source-changed":
    "This thread's conversation changed while it was being read for the handoff. Send the message again.",
  "source-unavailable":
    "This thread's kept turns could not be read for the handoff. Send the message again.",
  "invalid-page":
    "This thread's kept turns could not be read consistently for the handoff. Send the message again.",
  "history-window-exceeded":
    "This thread's kept history is too long to choose recent messages to hand over. Rewind further back or start a new thread.",
  "handoff-unreadable":
    "The conversation this message was prepared with after the rewind can no longer be read. Send the message again.",
  "handoff-unsaved":
    "The kept turns could not be saved for the fresh session, so the message was not sent. Send it again.",
};

type HandoffRefusal =
  | { readonly subject: "switch"; readonly reason: ProviderSwitchHandoffRefusal }
  | { readonly subject: "rewind"; readonly reason: ProviderSwitchHandoffRefusal }
  | { readonly subject: "fork"; readonly reason: CodeForkHandoffRefusal }
  | { readonly subject: "inherited"; readonly reason: InheritedHandoffRefusal }
  | { readonly subject: "connector-history"; readonly message: string }
  | { readonly subject: "personal-sign-in"; readonly message: string };

function handoffRefusalMessage(refusal: HandoffRefusal): string {
  switch (refusal.subject) {
    case "switch":
      return PROVIDER_SWITCH_HANDOFF_REFUSALS[refusal.reason];
    case "rewind":
      return REWIND_HANDOFF_REFUSALS[refusal.reason];
    case "fork":
      return CODE_FORK_HANDOFF_REFUSALS[refusal.reason];
    case "inherited":
      return INHERITED_HANDOFF_REFUSALS[refusal.reason];
    case "connector-history":
    case "personal-sign-in":
      return refusal.message;
  }
}

/** Runs a command one of Octant's own tools sends for an agent. */
type ExecuteForAgent = (
  windowId: WindowId,
  command: CodeOperationCommand,
  options?: CodeOperationExecuteOptions,
) => Promise<CodeOperationResult>;

class RuntimeTurnController implements CodeOperationTurnPort {
  readonly #options: CodeOperationRuntimeOptions;
  readonly #events: CodeOperationEventStore;
  readonly #roots: Map<
    string,
    Awaited<ReturnType<CodeOperationAuthorityPort["resolveCheckoutRoot"]>>
  >;
  readonly #git: GitService;
  readonly #runtimeWork: CheckoutRuntimeWorkRecorder;
  readonly #observeRuntimeWorkOutcome: (outcome: CheckoutRuntimeWorkRecordOutcome) => void;
  #service: CodeOperationService | undefined;
  #executeForAgent: ExecuteForAgent | undefined;
  readonly #runner: CheckoutTurnRunner;
  readonly #ownership: CheckoutTurnOwnership<ActiveTurn>;
  // Full access may open without approval, but recovery still needs the
  // original controller identity. Keeping this separate never manufactures a grant.
  readonly #boundBrowserContexts = new Set<string>();
  /**
   * The device actions a person allowed for the session: who and which thread,
   * and the level it was answered at. In memory only, so a restarted host asks
   * again.
   */
  readonly #deviceSessionAnswers = new Map<string, string>();

  readonly #spendReservations: Map<string, ReturnType<typeof decodeSpendCeilingReservationId>>;
  /** Mints the one-use approval a device effect the person allowed in the thread carries. */
  readonly #approvalStore: CodeOperationApprovalStore | undefined;

  constructor(input: {
    options: CodeOperationRuntimeOptions;
    ownership: CheckoutTurnOwnership<ActiveTurn>;
    events: CodeOperationEventStore;
    roots: Map<string, Awaited<ReturnType<CodeOperationAuthorityPort["resolveCheckoutRoot"]>>>;
    gitService: GitService;
    runtimeWork: CheckoutRuntimeWorkRecorder;
    observeRuntimeWorkOutcome: (outcome: CheckoutRuntimeWorkRecordOutcome) => void;
    spendReservations: Map<string, ReturnType<typeof decodeSpendCeilingReservationId>>;
    approvalStore: CodeOperationApprovalStore | undefined;
  }) {
    this.#options = input.options;
    this.#runner = new CheckoutTurnRunner({
      ...(input.options.stalledTurnLimitMs === undefined
        ? {}
        : { stalledTurnLimitMs: input.options.stalledTurnLimitMs }),
      ...(input.options.toolStepLimit === undefined
        ? {}
        : { toolStepLimit: input.options.toolStepLimit }),
      ...(input.options.providerToolCallPauseLimitMs === undefined
        ? {}
        : { providerToolCallPauseLimitMs: input.options.providerToolCallPauseLimitMs }),
      ...(input.options.connectorAppNotes === undefined
        ? {}
        : { connectorAppNotes: input.options.connectorAppNotes }),
    });
    this.#ownership = input.ownership;
    this.#approvalStore = input.approvalStore;
    this.#spendReservations = input.spendReservations;
    this.#events = input.events;
    this.#roots = input.roots;
    this.#git = input.gitService;
    this.#runtimeWork = input.runtimeWork;
    this.#observeRuntimeWorkOutcome = input.observeRuntimeWorkOutcome;
  }

  bindService(service: CodeOperationService, executeForAgent: ExecuteForAgent): void {
    this.#service = service;
    this.#executeForAgent = executeForAgent;
  }

  holdsTurn(threadId: string): boolean {
    return this.#ownership.holdsTurn(threadId);
  }

  holdsOperation(operationId: CodeOperationId): boolean {
    return this.#ownership.holdsOperation(operationId);
  }

  liveTurnState(operationId: CodeOperationId): ActiveTurn["state"] | undefined {
    return this.#ownership.running(operationId)?.state;
  }

  hasUnattendedHostTurn(threadId: string): boolean {
    const active = this.#ownership.active.get(threadId);
    if (active === undefined) return false;
    return (
      isRoutineHostScope(active.windowId) &&
      !(active.coordinatorHostTurn === true && active.routineRun === undefined)
    );
  }

  /**
   * Releases an accepted turn that never reached `launch` (for example because
   * journaling its result threw or a concurrent Stop journaled `interrupted`).
   * Its runtime work record opened when the turn was taken on, so it is closed
   * here: left `running`, the thread read Working, and a restart sent the
   * host's continue prompt for a turn that never ran.
   *
   * A start that threw may have journaled no result at all. Its rows then get
   * the same end, since no restart or sweep will reach a turn whose record is
   * closed, and a turn with no end still reads as under way.
   */
  abandonUnlaunched(
    threadId: ThreadId,
    operationId: CodeOperationId,
    result?: "result-unrecorded",
  ): void {
    const active = this.#ownership.takeUnlaunched(threadId, operationId)?.turn;
    if (active === undefined) return;
    const ended = active.state === "interrupted" ? "interrupted" : "failed";
    this.#releaseUnstarted(active, ended);
    if (result === "result-unrecorded") this.#journalUnstartedEnd(threadId, operationId, ended);
  }

  #releaseUnstarted(active: ActiveTurn, ended: "interrupted" | "failed" | "waiting"): void {
    this.#ownership.release(active);
    const releaseDrain = active.releaseDrain;
    delete active.releaseDrain;
    releaseDrain?.();
    // The runner closes these when a turn ends, and no runner ever starts.
    void active.serverTools?.close?.().catch(() => undefined);
    void active.extensionTools?.close?.().catch(() => undefined);
    active.hookFileObservation?.finish();
    this.#persistRuntimeWork(active, ended);
  }

  #journalUnstartedEnd(
    threadId: ThreadId,
    operationId: CodeOperationId,
    state: "interrupted" | "failed",
  ): void {
    const turn = this.#operationAsks(threadId, operationId);
    if (turn === undefined || !turn.unsettled) return;
    try {
      this.#events.append({
        threadId,
        operationId,
        expectedCursor: turn.cursor,
        event: {
          kind: "operation-state",
          state,
          failure:
            state === "interrupted"
              ? { category: "interrupted", message: THREAD_STOP_MESSAGES.cancelled }
              : {
                  category: "failed",
                  message: "The turn could not be started. Send the message again.",
                },
        },
        journaledAs: "host",
      });
    } catch {
      // The journal that refused the result may refuse this too.
    }
  }

  settleSpendReservation(operationId: CodeOperationId): void {
    const reservationId = this.#spendReservations.get(String(operationId));
    if (reservationId === undefined) return;
    this.#spendReservations.delete(String(operationId));
    this.#options.spendCeiling?.settle({ reservationId });
  }

  async start(input: Parameters<CodeOperationTurnPort["start"]>[0]) {
    const key = String(input.thread.id);
    const existing = this.#ownership.active.get(key);
    if (
      existing !== undefined &&
      existing.operationId === input.operationId &&
      existing.requestedSessionId === input.sessionId &&
      existing.checkoutRoot === input.checkoutRoot
    ) {
      // Idempotent recovery: a prior start that returned `running` before
      // launch()/stream evidence may still own the in-memory controller.
      return turnState(existing.state);
    }
    /**
     * A refused start the person can act on carries its reason; the generic
     * state is for races they cannot (a start that lost its pending command, a
     * root that moved, a turn already active).
     */
    const failStart = (reason?: string) => {
      this.settleSpendReservation(input.operationId);
      return turnState(
        "failed",
        reason === undefined ? undefined : { category: "failed", message: reason },
      );
    };
    // Pin the grant before asynchronous preparation. Changes take effect on a
    // new turn, never by adding tools or provider roots to a running session.
    const readRevision = () => {
      try {
        return this.#options.readAgentRepositoryRevision?.(input.thread);
      } catch {
        return null;
      }
    };
    const revision = readRevision();
    if (
      revision === null ||
      (revision !== undefined && (!Number.isSafeInteger(revision) || revision < 1))
    ) {
      await input.extensionTools?.close?.().catch(() => undefined);
      return failStart("Repository access could not be verified. Reload the thread and try again.");
    }
    const folderCurrent =
      revision === undefined
        ? input.folderCurrent
        : () => input.folderCurrent?.() !== false && readRevision() === revision;
    // Before the turn's standing is read and its tools are chosen: one check
    // at most per start, and a check that fails leaves the turn without tools.
    await this.#options
      .verifyModelToolsOnFirstUse?.(input.thread.providerInstanceId, input.thread.modelId)
      .catch(() => undefined);
    const command = input.command;
    const root = this.#roots.get(key);
    if (
      !this.#ownership.pending(input.thread.id, input.operationId) ||
      root === undefined ||
      root === null ||
      root.checkoutRoot !== input.checkoutRoot ||
      this.#ownership.active.has(key)
    )
      return failStart();
    if (command.toolCatalogHandoff === true && input.routineRun !== undefined) {
      return failStart("Only a person can choose to replace a native session's tools.");
    }
    const resolvedDriver = await this.#options.resolveProviderDriver(input.thread);
    if (resolvedDriver === undefined) return failStart();
    const recovered = this.#events.providerSessionForThread(input.thread.id, command.operationId);
    if (recovered.status !== "ok")
      return failStart(
        "The thread's provider session could not be recovered. Retry after reloading the thread.",
      );
    // A rewind journaled after the thread's session leaves that session
    // holding turns the thread no longer has, so it is never resumed as it
    // stands. With turns kept, the turn starts a new session from them: a
    // copy of the session cut back at the last kept turn where the provider
    // can make one, otherwise the kept turns as a disclosed text handoff.
    // With none kept, the thread starts again as it did at first.
    // When `freshContext` is requested, start a clean provider session on this
    // thread without resuming or handing off the prior conversation.
    const freshContext = command.freshContext === true;
    const rewind = freshContext ? undefined : recovered.rewoundAfterSession;
    let lastKeptTurn: CodeOperationId | undefined;
    if (rewind !== undefined) {
      const shown = checkoutThreadTurns((page) => this.#events.conversation(page), input.thread.id);
      if (shown === undefined)
        return failStart(
          "This thread's conversation could not be read after its rewind. Send the message again.",
        );
      lastKeptTurn = shown.findLast(
        (turn) => String(turn.operationId) !== String(command.operationId),
      )?.operationId;
    }
    const previous =
      freshContext || (rewind !== undefined && lastKeptTurn === undefined)
        ? undefined
        : recovered.session;
    // Neither a granted turn nor the turn after it may pick up a native
    // session. Carry only the conversation the handoff can disclose.
    const isolateSession =
      revision !== undefined || recovered.session?.agentRepositoryRevision !== undefined;
    const priorTurn = freshContext ? false : recovered.priorTurn;
    const priorTurnSettled = freshContext ? true : recovered.priorTurnSettled;
    // The composer offers another model of the same provider in a started
    // thread. A provider that can resume onto the new model keeps the
    // conversation; one that cannot starts a fresh session with the same
    // disclosed handoff a provider switch takes, rather than wedging the
    // thread on a refusal it cannot act on. A rewind with turns kept takes
    // the same path: a session the turn will not resume.
    // A thread the person moved into its own worktree left its session on the
    // checkout it came from. Claude, Codex, Pi and OpenCode keep a session
    // under the folder it ran in and copy one only for that folder, so the
    // turn starts a new session in the worktree with the same disclosed text
    // handoff a switch takes. The Octant Harness takes that text handoff too
    // for now, though it could continue its own conversation natively.
    const move =
      previous?.kind === "provider-session-ready" &&
      String(previous.checkoutId) !== String(input.thread.checkoutId)
        ? this.#options.readThreadMove?.(input.thread.id)
        : undefined;
    const movedFromSession =
      previous?.kind === "provider-session-ready" &&
      move !== undefined &&
      String(move.fromCheckoutId) === String(previous.checkoutId) &&
      String(move.toCheckoutId) === String(input.thread.checkoutId);
    const providerSwitch =
      previous?.kind === "provider-session-ready" &&
      (isolateSession ||
        rewind !== undefined ||
        movedFromSession ||
        (command.toolCatalogHandoff === true &&
          resolvedDriver.toolCatalogContinuation !== undefined) ||
        String(previous.providerInstanceId) !== String(input.thread.providerInstanceId) ||
        (String(previous.modelId) !== String(input.thread.modelId) &&
          this.#options.supportsModelSwitch?.(input.thread) !== true))
        ? previous
        : undefined;
    if (
      previous?.kind === "provider-session-ready" &&
      String(previous.checkoutId) !== String(input.thread.checkoutId) &&
      !movedFromSession
    )
      return failStart(
        "This thread's provider session belongs to a different checkout. Restore that selection or start a new thread.",
      );
    // A turn the runtime started by itself attaches to the session the
    // thread's last turn left and sends nothing. It opens only on that
    // session as it stands: a switch, a rewind or a fork would journal a
    // handoff as delivered that this turn never sends. The mark is read once,
    // here, and carried on the turn.
    const runtimeTurn = this.#options.isRuntimeStartedTurn?.(String(command.operationId)) === true;
    if (
      runtimeTurn &&
      (!priorTurn || previous?.kind !== "provider-session-ready" || providerSwitch !== undefined)
    )
      return failStart("The runtime's own turn has no session of this thread to open in.");
    // Another provider, or another model this provider cannot carry the
    // session on to, cannot take up this session, so the turn starts a new
    // one with a disclosed text handoff of the thread's own conversation. The
    // handoff is chosen before anything else is prepared, so a refusal names
    // its reason and leaves nothing behind.
    const connectorTransferSignal = input.connectorTransferSignal;
    const connectorTarget: ConnectorHistoryHandoffTarget = {
      threadId: String(input.thread.id),
      projectId: String(input.thread.projectId),
      providerInstanceId: String(input.thread.providerInstanceId),
      windowId: connectorTransferSignal === undefined ? undefined : input.windowId,
      ...(connectorTransferSignal === undefined ? {} : { signal: connectorTransferSignal }),
      ...(revision === undefined && input.admissionCurrent === undefined
        ? {}
        : { current: () => input.admissionCurrent?.() !== false && folderCurrent?.() !== false }),
      ...(input.mentionedConnectorSources === undefined
        ? {}
        : { mentioned: input.mentionedConnectorSources }),
    };
    // Pick merge-back context before planning the handoff so a switch and
    // pending merges can be covered by the same destination decision.
    let forkMerges: Awaited<ReturnType<typeof forkMergeDelivery>>;
    let recoveredMergeInputs = false;
    if (runtimeTurn) forkMerges = { status: "ready", blocks: [], records: [], sources: [] };
    else
      try {
        const replay = this.#events.replay({
          threadId: input.thread.id,
          operationId: command.operationId,
          afterCursor: 0,
          limit: MAX_CODE_OPERATION_REPLAY_LIMIT,
        });
        recoveredMergeInputs =
          replay.status === "ok" &&
          replay.frames.some((frame) => frame.event.kind === "fork-context-delivered");
        forkMerges =
          replay.status === "ok"
            ? await forkMergeDelivery(
                { events: this.#events, readEvidence: this.#options.evidence.read },
                { threadId: input.thread.id, frames: replay.frames },
              )
            : { status: "refused" };
      } catch {
        forkMerges = { status: "refused" };
      }
    if (forkMerges.status === "refused") {
      await input.extensionTools?.close?.().catch(() => undefined);
      return failStart(FORK_MERGE_UNREADABLE);
    }
    const mergeConnectorSources: ReadonlyArray<ConnectorHistoryHandoffSource> =
      forkMerges.sources.map(({ forkThreadId, throughOperationId }) => ({
        threadId: String(forkThreadId),
        through: { mode: THREAD_ROUTE.checkout, id: String(throughOperationId) },
        previousProviderInstanceId: this.#recordedForkProvider({
          threadId: forkThreadId,
          throughOperationId,
        }),
      }));
    let switchHandoff = await this.#providerSwitchHandoff(
      input.thread,
      command.operationId,
      providerSwitch,
      input.windowId,
      connectorTarget,
      mergeConnectorSources,
      rewind === undefined ? "provider-switch" : "rewind",
    );
    if (switchHandoff?.status === "refused")
      return failStart(handoffRefusalMessage(switchHandoff.refusal));
    if (isolateSession && switchHandoff?.journaled === "native-session") {
      await input.extensionTools?.close?.().catch(() => undefined);
      return failStart("Repository access changed. Send a new message to start a new session.");
    }
    // A recorded session without a resume cursor wedges the thread rather than
    // silently discarding the conversation the provider still holds. A prior
    // turn that never reached its session left nothing to discard only once it
    // provably settled (a send refused before acquisition); one interrupted
    // between its `running` result and its launch still owns a journaled
    // prompt the provider never saw, and only that turn's own retry may
    // recover it.
    if (
      priorTurn &&
      previous?.kind === "provider-session-ready" &&
      providerSwitch === undefined &&
      previous.resumeCursor === undefined
    ) {
      return failStart(
        "This thread can't pick up where its provider left off. Start a new thread to go on. This conversation stays here.",
      );
    }
    if (priorTurn && !priorTurnSettled && previous === undefined)
      return failStart(
        "The thread's previous turn stopped before the provider started. Retry that message, or start a new thread.",
      );
    const driver = resolvedDriver;
    // A `remote-root` thread runs only as a server Project's, with the
    // server's tools; a thread the retired SSH target build left runs
    // nothing. Browser, Computer, and a fork's session seeding act on this
    // host, so a server thread is offered none of them.
    const remoteThread = this.#isRemoteThread(input.thread);
    if (remoteThread) {
      if (this.#options.serverCheckoutTurn === undefined)
        return failStart(REMOTE_FOLDER_UNSUPPORTED);
      if (
        command.computerUseSelection !== undefined ||
        command.extensionSelections?.some(isBrowserUseSelection) === true
      )
        return failStart(
          "Browser and Computer act on this computer, so a thread in a Project on a server does not offer them. Send the message without them.",
        );
      if (input.thread.forkedFrom !== undefined)
        return failStart("A thread in a Project on a server cannot start from a fork.");
    }
    // Computer is offered on every eligible turn, so a send names only where
    // it acts. A desktop destination the send cannot bind is refused rather
    // than quietly falling back to this Mac. A Computer selection from an
    // older draft or queued message is ignored.
    const admitsComputer = (destination: ComputerUseDestinationSelection) =>
      this.#options.supportsAppManagedTools?.(input.thread) === true &&
      this.#options.computerUseTools?.({
        windowId: input.windowId,
        thread: input.thread,
        destination,
        // Admission only checks that the send can bind its destination;
        // the turn's own tool set asks in its thread.
        ask: () => Promise.resolve("cancelled"),
      }) !== undefined;
    // The thread's running desktop is only a default: a turn that cannot carry
    // Computer (Plan, or an allowlist without it) proceeds without the tool
    // instead of being refused.
    const implicitDestination =
      command.computerUseDestination === undefined
        ? this.#options.threadDesktopDestination?.(input.thread)
        : undefined;
    const computerUseDestination =
      command.computerUseDestination ??
      (implicitDestination !== undefined && admitsComputer(implicitDestination)
        ? implicitDestination
        : undefined);
    if (
      command.computerUseDestination !== undefined &&
      !admitsComputer(command.computerUseDestination)
    )
      return failStart(
        "The selected desktop is not this thread's running desktop, or this provider cannot carry Octant's Computer tool. Choose a running desktop of this thread and retry.",
      );
    const secrets: string[] = [];
    for (const credential of root.credentialReferences) {
      const value = await this.#options.credentialResolver.resolve(credential.reference);
      if (value === undefined) return failStart();
      if (value.length > 0) secrets.push(value);
    }
    // A fork's first turn starts from the source's own provider conversation
    // when the provider can take it up exactly; otherwise it reads the
    // source's history as text. Never both.
    let resumeCursor =
      previous?.kind === "provider-session-ready" && providerSwitch === undefined
        ? previous.resumeCursor
        : undefined;
    let forkSeeded = false;
    const refuseRevokedAdmission = async () => {
      this.settleSpendReservation(input.operationId);
      await input.extensionTools?.close?.().catch(() => undefined);
      return {
        state: "failed" as const,
        admission: "refused" as const,
        failure: {
          category: "unauthorized" as const,
          message: "Turn admission is no longer current.",
        },
      };
    };
    // A fork's first session: no session of its own yet. One whose text
    // handoff is already journaled keeps that record rather than switching to
    // the source's session on a recovered start.
    const forkOrigin =
      !freshContext && previous === undefined ? input.thread.forkedFrom : undefined;
    if (!isolateSession && forkOrigin !== undefined && switchHandoff?.journaled !== "text") {
      // Seeding durably copies the source's session, so a turn whose admission
      // lapsed during driver and credential preparation copies nothing.
      if (folderCurrent?.() === false || input.admissionCurrent?.() === false)
        return refuseRevokedAdmission();
      const seeded = await this.#forkSession(driver, {
        fork: input.thread,
        origin: forkOrigin,
        worktreeAuthority: {
          windowId: input.windowId,
          current: () => folderCurrent?.() !== false && input.admissionCurrent?.() !== false,
        },
        sessionId: decodeProviderSessionId(input.sessionId),
        checkoutRoot: input.providerRoot ?? input.checkoutRoot,
        secrets,
      });
      if (seeded !== undefined) {
        resumeCursor = seeded;
        forkSeeded = true;
      }
    }
    // A rewound thread whose provider can copy its own session cut back at
    // the last kept turn continues that copy, so the provider keeps the kept
    // turns' tool activity and never sees the removed ones. Otherwise the text
    // handoff chosen above goes, and a recovered start that disclosed a copy
    // and can no longer make one refuses rather than send something else.
    if (
      !isolateSession &&
      rewind !== undefined &&
      !remoteThread &&
      providerSwitch !== undefined &&
      lastKeptTurn !== undefined &&
      switchHandoff?.status === "ready" &&
      switchHandoff.journaled !== "text"
    ) {
      if (folderCurrent?.() === false || input.admissionCurrent?.() === false)
        return refuseRevokedAdmission();
      const seeded = await this.#forkSession(driver, {
        fork: input.thread,
        origin: { threadId: input.thread.id, throughOperationId: lastKeptTurn },
        sessionId: decodeProviderSessionId(input.sessionId),
        checkoutRoot: input.providerRoot ?? input.checkoutRoot,
        secrets,
      });
      if (seeded !== undefined) {
        resumeCursor = seeded;
        // The copy's history is the kept turns', not the newest turn's (a
        // removed one), so the window counts it as a copied session.
        forkSeeded = true;
        switchHandoff = {
          status: "ready",
          blocks: [],
          connectorHistoryCurrent: switchHandoff.connectorHistoryCurrent,
          ...(switchHandoff.journaled === undefined
            ? {
                record: {
                  kind: "context-handoff-attached",
                  reason: "rewind-native-session",
                  previousSessionId: providerSwitch.sessionId,
                  throughOperationId: lastKeptTurn,
                  providerInstanceId: input.thread.providerInstanceId,
                  modelId: input.thread.modelId,
                  nativeSessionTransferred: true,
                },
              }
            : { journaled: switchHandoff.journaled }),
        };
      } else if (switchHandoff.journaled === "native-session") {
        await input.extensionTools?.close?.().catch(() => undefined);
        return failStart(REWIND_HANDOFF_REFUSALS["handoff-unreadable"]);
      }
    }
    // A thread the person moved to another account of the same provider takes
    // its own session along when the provider's session files can be copied
    // into the new account (maintainer decision, 2026-11-17): the new account
    // resumes it under this turn's session, and no text goes. A copy that is
    // not possible leaves the text handoff chosen above, with the reason on
    // its record, and a recovered start that disclosed a carried session and
    // can no longer carry it refuses rather than send something else.
    const carrier = this.#options.accountSessionCarrier;
    if (
      !isolateSession &&
      carrier !== undefined &&
      rewind === undefined &&
      forkOrigin === undefined &&
      !remoteThread &&
      !movedFromSession &&
      providerSwitch !== undefined &&
      providerSwitch.resumeCursor !== undefined &&
      command.toolCatalogHandoff !== true &&
      // A session goes on under another model only where the provider carries
      // it there, as a follow-up on the same account does.
      (String(providerSwitch.modelId) === String(input.thread.modelId) ||
        this.#options.supportsModelSwitch?.(input.thread) === true) &&
      switchHandoff?.status === "ready" &&
      switchHandoff.journaled !== "text" &&
      carrier.sameProvider(providerSwitch.providerInstanceId, input.thread.providerInstanceId)
    ) {
      if (folderCurrent?.() === false || input.admissionCurrent?.() === false)
        return refuseRevokedAdmission();
      if (!switchHandoff.connectorHistoryCurrent())
        return failStart(CONNECTOR_HISTORY_HANDOFF_REFUSAL);
      const carried = await carrier
        .carry({
          fromInstanceId: providerSwitch.providerInstanceId,
          toInstanceId: input.thread.providerInstanceId,
          resumeCursor: providerSwitch.resumeCursor,
          sessionId: decodeProviderSessionId(input.sessionId),
          projectRoot: input.providerRoot ?? input.checkoutRoot,
          mode: THREAD_ROUTE.checkout,
          modelId: input.thread.modelId,
        })
        .catch(() => ({ status: "text", cause: "session-not-copied" }) as const);
      if (carried.status === "carried") {
        resumeCursor = carried.resumeCursor;
        switchHandoff = {
          status: "ready",
          blocks: [],
          connectorHistoryCurrent: switchHandoff.connectorHistoryCurrent,
          ...(switchHandoff.journaled === undefined
            ? {
                record: {
                  kind: "context-handoff-attached",
                  reason: "account-move-native-session",
                  previousProviderInstanceId: providerSwitch.providerInstanceId,
                  previousModelId: providerSwitch.modelId,
                  previousSessionId: providerSwitch.sessionId,
                  providerInstanceId: input.thread.providerInstanceId,
                  modelId: input.thread.modelId,
                  nativeSessionTransferred: true,
                },
              }
            : { journaled: switchHandoff.journaled }),
        };
      } else if (switchHandoff.journaled === "native-session") {
        await input.extensionTools?.close?.().catch(() => undefined);
        return failStart(PROVIDER_SWITCH_HANDOFF_REFUSALS["handoff-unreadable"]);
      } else if (switchHandoff.record?.reason === "provider-switch") {
        switchHandoff = {
          ...switchHandoff,
          record: { ...switchHandoff.record, accountMoveTextCause: carried.cause },
        };
      }
    }
    // Otherwise the fork reads its source's conversation through the fork
    // point as text, journaled like a provider switch's handoff. A fork that
    // can do neither refuses rather than starting from nothing while its
    // transcript shows an inherited conversation.
    let forkHandoff:
      | {
          readonly blocks: ReadonlyArray<ProviderContextBlock>;
          readonly record?: PendingHandoffRecord;
          readonly connectorHistoryCurrent?: () => boolean;
          readonly inputSelection?: Extract<
            AgentRunParentContextSelection,
            { readonly status: "available" }
          >;
          readonly inputReceipt?: ConversationInputReceipt;
        }
      | undefined;
    if (forkOrigin !== undefined && switchHandoff === undefined) {
      if (forkSeeded) {
        forkHandoff = {
          blocks: [],
          record: {
            kind: "context-handoff-attached",
            reason: "fork-native-session",
            forkedFrom: forkOrigin,
            providerInstanceId: input.thread.providerInstanceId,
            modelId: input.thread.modelId,
            nativeSessionTransferred: true,
          },
        };
      } else {
        const selected = await this.#forkTextHandoff(
          input.thread,
          forkOrigin,
          command.operationId,
          input.windowId,
          connectorTarget,
          mergeConnectorSources,
        );
        if (selected.status === "refused") {
          await input.extensionTools?.close?.().catch(() => undefined);
          return failStart(
            "message" in selected ? selected.message : CODE_FORK_HANDOFF_REFUSALS[selected.reason],
          );
        }
        forkHandoff = selected;
      }
    } else if (
      forkOrigin !== undefined &&
      switchHandoff?.journaled === "native-session" &&
      !forkSeeded
    ) {
      // The record says this turn took up the source's session; sending it
      // anything else would contradict what was disclosed.
      await input.extensionTools?.close?.().catch(() => undefined);
      return failStart(CODE_FORK_HANDOFF_REFUSALS["handoff-unreadable"]);
    }
    const transferredAttachments: ProviderAttachmentInput[] = [];
    const inputGuards: Array<() => boolean> = [];
    const inputContext: ProviderContextBlock[] = [];
    const connectorHistoryCurrent =
      switchHandoff?.connectorHistoryCurrent ??
      forkHandoff?.connectorHistoryCurrent ??
      (await prepareConnectorHistoryHandoff(
        this.#options.connectorHistory,
        connectorTarget,
        mergeConnectorSources,
      ));
    if (connectorHistoryCurrent === undefined) {
      await input.extensionTools?.close?.().catch(() => undefined);
      return failStart(CONNECTOR_HISTORY_HANDOFF_REFUSAL);
    }
    inputGuards.push(connectorHistoryCurrent);
    for (const handoff of [switchHandoff, forkHandoff]) {
      if (
        handoff === undefined ||
        handoff.record?.reason === "fork-native-session" ||
        handoff.record?.reason === "rewind-native-session" ||
        handoff.record?.reason === "account-move-native-session" ||
        ("journaled" in handoff && handoff.journaled === "native-session")
      )
        continue;
      const selection = handoff.inputSelection;
      const receipt = handoff.inputReceipt;
      if (
        (selection?.inputs?.length ?? 0) === 0 &&
        selection?.inputUnavailable !== true &&
        receipt === undefined
      )
        continue;
      const transfer = this.#options.conversationInputTransfer;
      if (transfer === undefined) {
        await input.extensionTools?.close?.().catch(() => undefined);
        return failStart(
          "Original source inputs cannot be transferred on this host. Nothing was sent.",
        );
      }
      if (
        receipt !== undefined &&
        command.contextInputPolicy !== undefined &&
        command.contextInputPolicy !== receipt.policy
      ) {
        await input.extensionTools?.close?.().catch(() => undefined);
        return failStart(
          "This admitted turn keeps its original input choice. Start a new turn to choose different inputs.",
        );
      }
      const purpose: ConversationInputPurpose =
        receipt?.purpose ??
        (handoff.record?.reason === "fork"
          ? "fork"
          : handoff.record?.reason === "rewind"
            ? "rewind"
            : "provider-switch");
      const prepared = await transfer.prepare({
        owner: {
          mode: THREAD_ROUTE.checkout,
          threadId: String(input.thread.id),
          projectId: String(input.thread.projectId),
        },
        purpose,
        ...(selection === undefined ? {} : { selection }),
        ...(receipt === undefined ? {} : { previous: receipt }),
        ...(command.contextInputPolicy === undefined ? {} : { policy: command.contextInputPolicy }),
        target: {
          providerInstanceId: String(input.thread.providerInstanceId),
          modelId: String(input.thread.modelId),
        },
        current: () => input.admissionCurrent?.() !== false,
      });
      if (prepared.status === "refused") {
        await input.extensionTools?.close?.().catch(() => undefined);
        return failStart(prepared.message);
      }
      if (prepared.inputsCurrent !== undefined) inputGuards.push(prepared.inputsCurrent);
      transferredAttachments.push(...prepared.attachments);
      if (prepared.receipt !== undefined) {
        inputContext.push(conversationInputReceiptBlock(prepared.manifest));
        if (handoff.record !== undefined) {
          const record = {
            ...handoff.record,
            inputReceipt: prepared.receipt,
            ...("omissions" in handoff.record
              ? {
                  omissions: {
                    ...handoff.record.omissions,
                    attachments: Math.max(
                      0,
                      handoff.record.omissions.attachments - prepared.receipt.included,
                    ),
                  },
                }
              : {}),
          };
          if (handoff === switchHandoff) switchHandoff = { ...switchHandoff, record };
          else forkHandoff = { ...forkHandoff, blocks: handoff.blocks, record };
        }
      }
    }
    for (const entry of forkMerges.inputReceipts ?? []) {
      if (
        recoveredMergeInputs &&
        command.contextInputPolicy !== undefined &&
        command.contextInputPolicy !== entry.receipt.policy
      ) {
        await input.extensionTools?.close?.().catch(() => undefined);
        return failStart(
          "This admitted turn keeps its original merge-back input choice. Start a new turn to choose different inputs.",
        );
      }
      const transfer = this.#options.conversationInputTransfer;
      if (transfer === undefined) {
        await input.extensionTools?.close?.().catch(() => undefined);
        return failStart(
          "Merged original inputs are unavailable on this host. Pending feedback was retained.",
        );
      }
      const prepared = await transfer.prepare({
        owner: {
          mode: THREAD_ROUTE.checkout,
          threadId: String(input.thread.id),
          projectId: String(input.thread.projectId),
        },
        purpose: "fork-merge-back",
        previous: entry.receipt,
        ...(command.contextInputPolicy === undefined ? {} : { policy: command.contextInputPolicy }),
        target: {
          providerInstanceId: String(input.thread.providerInstanceId),
          modelId: String(input.thread.modelId),
        },
        current: () => input.admissionCurrent?.() !== false,
      });
      if (prepared.status === "refused") {
        await input.extensionTools?.close?.().catch(() => undefined);
        return failStart(prepared.message);
      }
      if (prepared.inputsCurrent !== undefined) inputGuards.push(prepared.inputsCurrent);
      transferredAttachments.push(...prepared.attachments);
      inputContext.push(conversationInputReceiptBlock(prepared.manifest));
      const deliveredReceipt = prepared.receipt;
      if (deliveredReceipt !== undefined)
        forkMerges = {
          ...forkMerges,
          records: forkMerges.records.map((record) =>
            record.mergeOperationId === entry.mergeOperationId
              ? {
                  ...record,
                  inputReceipt: deliveredReceipt,
                  omissions: {
                    ...record.omissions,
                    attachments:
                      record.omissions.attachments +
                      Math.max(
                        0,
                        (record.inputReceipt?.included ?? entry.receipt.included) -
                          deliveredReceipt.included,
                      ),
                  },
                }
              : record,
          ),
        };
    }
    const originalInputCount = (input.attachments?.length ?? 0) + transferredAttachments.length;
    if (originalInputCount > MAX_PROVIDER_ATTACHMENTS) {
      await input.extensionTools?.close?.().catch(() => undefined);
      return failStart(
        "Current and continuation inputs exceed the provider's attachment limit. Remove an input or explicitly choose text-only continuation. Pending feedback was retained.",
      );
    }
    // A server thread's tools are bound last, before anything launches, so
    // no refusal after this point leaves them behind. The provider is
    // checked here too: only the Octant Harness runs on a server.
    let serverTools: AppManagedToolSet | undefined;
    let serverPlacement: ProviderServerPlacement | undefined;
    let serverInstructionFiles: ServerInstructionFiles | undefined;
    if (remoteThread) {
      const bound = this.#options.serverCheckoutTurn?.({
        thread: input.thread,
        windowId: input.windowId,
        secrets,
        placesOnServer:
          this.#options.resolveProviderCapabilities?.(input.thread)?.serverPlacement ===
          "supported",
        strict: this.#options.resolveStrict?.(input.thread.id) ?? true,
      });
      if (bound === undefined || bound.status === "refused") {
        await input.extensionTools?.close?.().catch(() => undefined);
        return failStart(bound?.message ?? REMOTE_FOLDER_UNSUPPORTED);
      }
      if (bound.status === "bound") {
        serverTools = bound.tools;
        serverInstructionFiles = bound.instructionFiles;
      } else serverPlacement = bound.placement;
    }
    const providerRoot = input.providerRoot ?? input.checkoutRoot;
    const threadExtraFolders =
      this.#options.readThreadExtraFolders !== undefined
        ? await this.#options.readThreadExtraFolders(input.thread)
        : (this.#options.readProjectExtraFolders?.(input.thread.projectId) ?? []);
    const extraFolders = [
      ...new Set([
        ...threadExtraFolders,
        ...(input.providerRoot !== undefined && input.providerRoot !== input.checkoutRoot
          ? [input.checkoutRoot]
          : []),
      ]),
    ].filter((folder) => folder !== providerRoot);
    if (
      mayWriteToRepository(input.thread.executionPolicy) &&
      input.foldersHeld?.(extraFolders) === false
    ) {
      await input.extensionTools?.close?.().catch(() => undefined);
      await serverTools?.close?.().catch(() => undefined);
      return failStart(
        "This thread’s folders changed while the turn was starting. Send the message again.",
      );
    }
    // The terms a kept session is held to come from the Project as it stood
    // when the turn took its folders, in the same step: a folder removed
    // while the turn starts is still in the session, and terms read later
    // would match the narrower Project and keep that session past its turn.
    const projectAtStart = this.#options.readProject?.(input.thread.projectId);
    const sessionTerms = checkoutSessionTerms(input.thread, projectAtStart, threadExtraFolders);
    // Read before the final admission check, which must not yield before the
    // turn is owned. A server Project's folder is on another machine, so its
    // design system is the runtime's to read there.
    const designSystem = remoteThread
      ? undefined
      : await this.#options
          .designSystemContext?.({ thread: input.thread, root: providerRoot, extraFolders })
          .catch(() => undefined);
    const repositoryInstructions =
      !isNativeHarnessDriverKind(driver.kind) ||
      (remoteThread && serverInstructionFiles === undefined)
        ? undefined
        : await this.#options
            .repositoryInstructions?.({
              providerInstanceId: input.thread.providerInstanceId,
              modelId: input.thread.modelId,
              from:
                serverInstructionFiles === undefined
                  ? { kind: "host", workingFolder: providerRoot }
                  : { kind: "server", files: serverInstructionFiles },
            })
            .catch(() => undefined);
    // Best-effort multi-repo starting snapshots so changed files at settle are
    // grouped by repository across every reachable Git checkout. Captured
    // before the final admission check so nothing yields between acceptTurn
    // and owning the turn.
    let linkedCheckpoints: ActiveTurn["linkedCheckpoints"];
    if (
      !remoteThread &&
      input.thread.linkedCheckouts !== undefined &&
      input.thread.linkedCheckouts.length > 0 &&
      mayWriteToRepository(input.thread.executionPolicy)
    ) {
      linkedCheckpoints = await this.#captureMultiRepoStartingCheckpoints(
        input.windowId,
        input.thread,
        input.checkoutRoot,
      );
    }
    // Git excludes ignored files and does not capture edits inside a submodule.
    // Only opted-in local turns need an independent metadata comparison.
    const quietBaseline =
      input.routineRun?.quietWhenNothingToDo === true &&
      !remoteThread &&
      mayWriteToRepository(input.thread.executionPolicy) &&
      providerRoot === input.checkoutRoot &&
      extraFolders.length === 0 &&
      (linkedCheckpoints?.length ?? 1) === 1 + (input.thread.linkedCheckouts?.length ?? 0) &&
      folderCurrent?.() !== false &&
      input.admissionCurrent?.() !== false
        ? await (this.#options.checkoutMetadata ?? codeCheckoutMetadata)(
            linkedCheckpoints?.map((entry) => entry.checkoutRoot) ?? [input.checkoutRoot],
            AbortSignal.timeout(2_000),
          ).catch(() => undefined)
        : undefined;
    if (revision !== undefined && this.#options.outlivingSessions !== undefined) {
      // A cancelled start may settle after a later turn has already finished.
      // Do not stop that turn's session on the stale start's behalf.
      if (folderCurrent?.() === false || input.admissionCurrent?.() === false) {
        await serverTools?.close?.().catch(() => undefined);
        return refuseRevokedAdmission();
      }
      // An ordinary session may still be stopping after the grant changed.
      try {
        await this.#options.outlivingSessions.stopThread(checkoutSessionKey(input.thread.id));
      } catch {
        await serverTools?.close?.().catch(() => undefined);
        return refuseRevokedAdmission();
      }
    }
    // Driver, credentials, and fork preparation may outlive the host's admission.
    if (
      (input.recheckMovedCheckout && !(await input.recheckMovedCheckout())) ||
      folderCurrent?.() === false ||
      input.admissionCurrent?.() === false ||
      inputGuards.some((current) => !current())
    ) {
      await serverTools?.close?.().catch(() => undefined);
      return refuseRevokedAdmission();
    }
    if (this.#ownership.active.has(key)) {
      await serverTools?.close?.().catch(() => undefined);
      await input.extensionTools?.close?.().catch(() => undefined);
      return failStart();
    }
    // A drain that began while the turn was prepared refuses it here, before
    // connector history, feedback, or provenance is taken; from here the drain
    // counts it, before its provider reports a start.
    const acceptance = this.#options.nativeHarness?.acceptTurn?.({
      threadId: String(input.thread.id),
      mode: THREAD_ROUTE.checkout,
      providerInstanceId: input.thread.providerInstanceId,
      modelId: input.thread.modelId,
      projectId: input.thread.projectId,
    });
    if (acceptance?.status === "refused") {
      this.settleSpendReservation(input.operationId);
      await serverTools?.close?.().catch(() => undefined);
      await input.extensionTools?.close?.().catch(() => undefined);
      return {
        state: "failed" as const,
        admission: "refused" as const,
        failure: {
          category: "unavailable" as const,
          message: acceptance.message,
        },
      };
    }
    const releaseDrain = acceptance?.status === "accepted" ? acceptance.release : undefined;
    if (
      !runtimeTurn &&
      !retainMentionedConnectorHistory(
        this.#options.connectorHistory,
        String(input.thread.id),
        input.mentionedConnectorSources ?? [],
      )
    ) {
      releaseDrain?.();
      await serverTools?.close?.().catch(() => undefined);
      await input.extensionTools?.close?.().catch(() => undefined);
      return failStart(CONNECTOR_MENTION_RETENTION_REFUSAL);
    }
    // Feedback stays pending through every preparation refusal. Consuming it
    // here does not yield between the final admission check and owning the turn;
    // any pull-request outside-content mark returns a value inside the same
    // delivery transaction so a feedback refusal never taints the thread and a
    // provenance refusal rolls back pending feedback notes without throwing.
    const recordOutsideContent = input.recordOutsideContent;
    let outsideContentRecorded = false;
    let feedback:
      | Extract<
          ReturnType<NonNullable<typeof input.takeProductFeedback>>,
          { readonly status: "taken" }
        >["delivery"]
      | undefined;
    if (input.takeProductFeedback !== undefined) {
      const taken = input.takeProductFeedback(
        MAX_PROVIDER_ATTACHMENTS - originalInputCount,
        recordOutsideContent === undefined
          ? undefined
          : () => {
              if (!recordOutsideContent()) return { status: "refused" };
              outsideContentRecorded = true;
              return { status: "accepted" };
            },
      );
      if (taken.status === "claim-refused") {
        releaseDrain?.();
        await serverTools?.close?.().catch(() => undefined);
        await input.extensionTools?.close?.().catch(() => undefined);
        return {
          ...failStart(
            "Could not record outside-content provenance for pull-request line notes. Nothing was sent.",
          ),
          admission: "refused" as const,
        };
      }
      if (taken.status === "feedback-changed") {
        releaseDrain?.();
        await serverTools?.close?.().catch(() => undefined);
        await input.extensionTools?.close?.().catch(() => undefined);
        return {
          ...failStart(
            "Product-note delivery changed while preparing the message. Refresh notes before sending again.",
          ),
          admission: "refused" as const,
        };
      }
      feedback = taken.delivery;
    }
    if (recordOutsideContent !== undefined && !outsideContentRecorded && !recordOutsideContent()) {
      releaseDrain?.();
      await serverTools?.close?.().catch(() => undefined);
      await input.extensionTools?.close?.().catch(() => undefined);
      return {
        ...failStart(
          "Could not record outside-content provenance for pull-request line notes. Nothing was sent.",
        ),
        admission: "refused" as const,
      };
    }
    const context = [
      ...(switchHandoff?.blocks ?? []),
      ...(forkHandoff?.blocks ?? []),
      ...forkMerges.blocks,
      ...inputContext,
      ...(input.context ?? []),
      ...(feedback?.context === undefined || feedback.context.trim().length === 0
        ? []
        : [{ kind: "user-message", text: feedback.context } as const]),
    ];
    const attachments = [
      ...(input.attachments ?? []),
      ...transferredAttachments,
      ...(feedback?.attachments ?? []),
    ];
    const runProjectHooks =
      !remoteThread &&
      input.thread.executionPolicy !== "plan" &&
      this.#options.onProjectHookTurnSettled !== undefined &&
      projectAtStart?.type === THREAD_ROUTE.checkout &&
      projectAtStart.hooks?.some((hook) => hook.enabled && hook.event === "after-turn") === true;
    const hookRootCurrent = runProjectHooks
      ? threadWorkingDirectoryCurrent(input.checkoutRoot, input.checkoutRoot)
      : undefined;
    const hookFileObservation =
      runProjectHooks &&
      this.#options.persistence.readCodeCheckout(input.thread.checkoutId)?.kind === "plain-folder"
        ? new FolderTurnFileObserver().observe(input.checkoutRoot)
        : undefined;
    // Recheck immediately before the runner sends, even if the periodic
    // folder watcher has not fired since the provider was acquired.
    if (revision !== undefined && folderCurrent !== undefined) inputGuards.push(folderCurrent);
    const active: ActiveTurn = {
      ...(quietBaseline === undefined ? {} : { quietBaseline }),
      ...(hookRootCurrent === undefined ? {} : { hookRootCurrent }),
      ...(hookFileObservation === undefined ? {} : { hookFileObservation }),
      ...(releaseDrain === undefined ? {} : { releaseDrain }),
      ...(linkedCheckpoints === undefined || linkedCheckpoints.length === 0
        ? {}
        : { linkedCheckpoints }),
      ...(designSystem === undefined ? {} : { designSystem }),
      ...(repositoryInstructions === undefined ? {} : { repositoryInstructions }),
      ...(inputGuards.length === 0
        ? {}
        : { inputsCurrent: () => inputGuards.every((current) => current()) }),
      ...(switchHandoff?.record !== undefined
        ? { pendingHandoff: { blocks: switchHandoff.blocks, record: switchHandoff.record } }
        : forkHandoff?.record !== undefined
          ? { pendingHandoff: { blocks: forkHandoff.blocks, record: forkHandoff.record } }
          : {}),
      ...(forkMerges.records.length === 0 ? {} : { pendingForkMerges: forkMerges.records }),
      ...(computerUseDestination === undefined ? {} : { computerUseDestination }),
      ...(input.extensionTools === undefined ? {} : { extensionTools: input.extensionTools }),
      ...(input.attachedMcpServers === undefined
        ? {}
        : { attachedMcpServers: input.attachedMcpServers }),
      // A server thread's runtime runs on its server, where this host's
      // attachments folder is not.
      ...(input.attachmentsFolder === undefined || remoteThread
        ? {}
        : { attachmentsFolder: input.attachmentsFolder }),
      ...(input.runtimeScratch === undefined || remoteThread
        ? {}
        : { runtimeScratch: input.runtimeScratch }),
      ...(serverTools === undefined ? {} : { serverTools }),
      ...(serverPlacement === undefined ? {} : { serverPlacement }),
      ...(command.extensionSelections === undefined || command.extensionSelections.length === 0
        ? {}
        : { extensionSelections: command.extensionSelections }),
      windowId: input.windowId,
      thread: input.thread,
      ...(input.routineRun === undefined ? {} : { routineRun: input.routineRun }),
      ...(input.coordinatorHostTurn === true && input.routineRun === undefined
        ? { coordinatorHostTurn: true as const }
        : {}),
      ...(input.coordinatorScopeOrigin === undefined
        ? {}
        : { coordinatorScopeOrigin: input.coordinatorScopeOrigin }),
      ...(input.routineRun !== undefined && command.executionPolicy !== undefined
        ? { routineLevel: true as const }
        : {}),
      ...(input.withoutAuto === true ? { withoutAuto: true as const } : {}),
      operationId: command.operationId,
      sessionId:
        previous?.kind === "provider-session-ready" && providerSwitch === undefined
          ? previous.sessionId
          : isolateSession
            ? this.#options.uuid()
            : input.sessionId,
      requestedSessionId: input.sessionId,
      isolatedSession: isolateSession,
      providerRoot,
      ...(folderCurrent === undefined ? {} : { folderCurrent }),
      ...(revision === undefined
        ? {}
        : {
            agentRepository: {
              revision,
              direct:
                command.delivery === undefined &&
                input.routineRun === undefined &&
                input.coordinatorHostTurn !== true &&
                !isRoutineHostScope(input.windowId) &&
                !runtimeTurn,
            },
          }),
      ...(resumeCursor === undefined ? {} : { resumeCursor }),
      checkoutRoot: input.checkoutRoot,
      ...(input.rootIdentity === undefined ? {} : { rootIdentity: input.rootIdentity }),
      extraFolders,
      ...(sessionTerms === undefined ? {} : { sessionTerms }),
      ...(!remoteThread &&
      projectAtStart?.type === THREAD_ROUTE.checkout &&
      projectAtStart.githubProfile
        ? { githubProfile: projectAtStart.githubProfile }
        : {}),
      ...(runtimeTurn ? { runtimeTurn: true as const } : {}),
      driver,
      firstTurn:
        !priorTurn &&
        resumeCursor === undefined &&
        switchHandoff?.record === undefined &&
        forkHandoff?.record === undefined &&
        forkMerges.records.length === 0,
      carriedSentContext: carriedSentContext({
        freshSession: resumeCursor === undefined,
        forkSeeded,
        priorTurn,
        previousBreakdown: freshContext ? undefined : recovered.priorTurnBreakdown,
        compactedSinceReport:
          !freshContext &&
          recovered.priorTurnReportSequence !== undefined &&
          this.#options.sessionCompactions?.compactedAfter(
            input.thread.id,
            recovered.priorTurnReportSequence,
          ) === true,
      }),
      ...(input.sentContext === undefined ? {} : { sentContext: input.sentContext }),
      ...(input.onContextDelivered === undefined
        ? {}
        : { onContextDelivered: input.onContextDelivered }),
      secrets,
      abort: new AbortController(),
      approvals: new Map(),
      levelChanges: new Map(),
      approvalPostures: new Map(),
      requestWait: new ProviderRequestWait(),
      sessionOffers: new Set(),
      toolApprovals: new Map(),
      turnTiming: createTurnActivityTiming(),
      browserGrantKeys: new Set(),
      browserProfileContexts: new Set(),
      questions: new Set(),
      secretQuestions: new Set(),
      harnessQuestions: new Set(),
      providerQuestionnaires: new Map(),
      questionPrompts: new Map(),
      cursor: 0,
      state: "running",
    };
    active.exclusiveCheckpoint = input.exclusiveCheckpoint?.() === true;
    if (mayWriteToRepository(active.thread.executionPolicy)) {
      for (const other of this.#ownership.active.values()) {
        if (
          !turnFoldersOverlap(active, other) ||
          !mayWriteToRepository(other.thread.executionPolicy)
        )
          continue;
        active.exclusiveCheckpoint = false;
        other.exclusiveCheckpoint = false;
      }
    }
    this.#ownership.accept(active, () =>
      this.#launch(
        active,
        input.prompt,
        context.length === 0 ? undefined : context,
        attachments.length === 0 ? undefined : attachments,
      ),
    );
    // The turn is the unit of work, so the operation it runs under is the
    // record's identity. It opens here rather than in `#launch`, because a turn
    // that never reaches its launch still holds the thread until something
    // closes it.
    this.#observeRuntimeWorkOutcome(
      this.#runtimeWork.open({
        id: active.operationId,
        threadId: active.thread.id,
        kind: "provider-turn",
        remoteStep: undefined,
      }),
    );
    return turnState("running");
  }

  /**
   * The handoff a turn that moved to another provider starts with, or the one
   * a recovered turn already journaled.
   *
   * A turn's handoff is chosen once. If its operation already journaled one
   * (a start recovered after a restart), that record is read back rather than
   * the conversation selected again, so a recovery never sends context other
   * than what was disclosed. That includes a recovery whose new session was
   * already recorded: the provider may never have received the prompt the
   * handoff went with, so it is sent again with it. A fork's journaled record
   * is read back the same way. Otherwise, only for a turn that moved
   * providers, the thread's own conversation is selected and checked to be
   * this thread's in this Project; a forked thread also carries the source's
   * conversation through the fork point, read only after the sending window
   * is authorized against the source. The record is journaled when the new
   * session is ready.
   */
  async #providerSwitchHandoff(
    thread: ThreadWithCheckout,
    operationId: CodeOperationId,
    previous: Extract<CodeOperationEvent, { readonly kind: "provider-session-ready" }> | undefined,
    windowId: WindowId,
    connectorTarget: ConnectorHistoryHandoffTarget,
    mergeConnectorSources: ReadonlyArray<ConnectorHistoryHandoffSource>,
    /** Why the previous session is not resumed: another provider or model, or a rewind. */
    reason: "provider-switch" | "rewind" = "provider-switch",
  ): Promise<
    | {
        readonly status: "ready";
        readonly blocks: ReadonlyArray<ProviderContextBlock>;
        readonly record?: PendingHandoffRecord;
        readonly connectorHistoryCurrent: () => boolean;
        /** What an already journaled record carried, when this read it back. */
        readonly journaled?: "text" | "native-session";
        readonly inputSelection?: Extract<
          AgentRunParentContextSelection,
          { readonly status: "available" }
        >;
        readonly inputReceipt?: ConversationInputReceipt;
      }
    | { readonly status: "refused"; readonly refusal: HandoffRefusal }
    | undefined
  > {
    const refused = (refusal: HandoffRefusal) => ({ status: "refused", refusal }) as const;
    const replay = this.#events.replay({
      threadId: thread.id,
      operationId,
      afterCursor: 0,
      limit: MAX_CODE_OPERATION_REPLAY_LIMIT,
    });
    if (replay.status !== "ok")
      return previous === undefined
        ? thread.forkedFrom === undefined
          ? undefined
          : refused({ subject: "fork", reason: "source-unavailable" })
        : refused({ subject: "switch", reason: "source-unavailable" });
    const journaled = replay.frames.find(
      (frame) => frame.event.kind === "context-handoff-attached",
    )?.event;
    const earlierProvider =
      journaled !== undefined && "previousProviderInstanceId" in journaled
        ? journaled.previousProviderInstanceId
        : previous?.providerInstanceId;
    const sources = [...mergeConnectorSources];
    if (earlierProvider !== undefined)
      sources.push({
        threadId: String(thread.id),
        excludeCodeOperationId: String(operationId),
        previousProviderInstanceId: String(earlierProvider),
      });
    if (journaled !== undefined && "forkedFrom" in journaled) {
      const origin = await this.#readableForkSource(thread, journaled.forkedFrom, windowId);
      if (origin.status === "refused")
        return refused({ subject: "inherited", reason: origin.reason });
      sources.push({
        threadId: String(thread.id),
        excludeCodeOperationId: String(operationId),
        previousProviderInstanceId: this.#recordedForkProvider(journaled.forkedFrom),
      });
    }
    const prepareHistory = () =>
      prepareConnectorHistoryHandoff(this.#options.connectorHistory, connectorTarget, sources);
    const historyRefused = () =>
      refused({ subject: "connector-history", message: CONNECTOR_HISTORY_HANDOFF_REFUSAL });
    if (journaled?.kind === "context-handoff-attached") {
      const leftSession =
        journaled.reason === "provider-switch" ||
        journaled.reason === "rewind" ||
        journaled.reason === "rewind-native-session" ||
        journaled.reason === "account-move-native-session";
      const subject = leftSession
        ? journaled.reason === "provider-switch" ||
          journaled.reason === "account-move-native-session"
          ? "switch"
          : "rewind"
        : "fork";
      const sameOrigin = (origin: NonNullable<ThreadWithCheckout["forkedFrom"]>) =>
        thread.forkedFrom !== undefined &&
        String(thread.forkedFrom.threadId) === String(origin.threadId) &&
        String(thread.forkedFrom.throughOperationId) === String(origin.throughOperationId);
      // A selection changed since the record belongs to a different switch or
      // fork than the one the record disclosed.
      if (
        String(journaled.providerInstanceId) !== String(thread.providerInstanceId) ||
        String(journaled.modelId) !== String(thread.modelId) ||
        (leftSession &&
          previous !== undefined &&
          String(journaled.previousSessionId) !== String(previous.sessionId)) ||
        ((journaled.reason === "fork" || journaled.reason === "fork-native-session") &&
          !sameOrigin(journaled.forkedFrom))
      )
        return refused({ subject, reason: "source-changed" });
      if (
        (journaled.reason === "provider-switch" || journaled.reason === "rewind") &&
        journaled.inherited !== undefined &&
        !sameOrigin(journaled.inherited.forkedFrom)
      )
        return refused({ subject: "inherited", reason: "source-changed" });
      const connectorHistoryCurrent = await prepareHistory();
      if (connectorHistoryCurrent === undefined) return historyRefused();
      if (
        journaled.reason === "fork-native-session" ||
        journaled.reason === "rewind-native-session" ||
        journaled.reason === "account-move-native-session"
      )
        return {
          status: "ready",
          blocks: [],
          connectorHistoryCurrent,
          journaled: "native-session",
        };
      try {
        const text = await this.#options.evidence.read?.(journaled.content);
        if (text === undefined) return refused({ subject, reason: "handoff-unreadable" });
        return {
          status: "ready",
          blocks: decodeAgentRunAdmittedContext(JSON.parse(text)),
          connectorHistoryCurrent,
          ...(journaled.inputReceipt === undefined ? {} : { inputReceipt: journaled.inputReceipt }),
          journaled: "text",
        };
      } catch {
        return refused({ subject, reason: "handoff-unreadable" });
      }
    }
    if (previous === undefined) return undefined;
    if (
      reason === "provider-switch" &&
      String(previous.providerInstanceId) !== String(thread.providerInstanceId)
    ) {
      const target = this.#options.readProviderInstance?.(thread.providerInstanceId);
      const handoffRefusal = personalSignInRefusals(target)?.refusesManualCrossModelHandoff;
      if (handoffRefusal !== undefined)
        return refused({ subject: "personal-sign-in", message: handoffRefusal });
    }
    const own = reason === "rewind" ? "rewind" : "switch";
    const select = this.#options.providerSwitchContext;
    if (select === undefined) return refused({ subject: own, reason: "unsupported" });
    // A fork carries the conversation it inherited. The source is authorized
    // for this window before anything is read out of it; a source that can no
    // longer be read refuses the switch rather than handing the new provider
    // only the fork's own turns while its transcript shows the inherited ones.
    const origin = thread.forkedFrom;
    let inheritedFrom:
      | { readonly source: ThreadWithCheckout; readonly throughOperationId: string }
      | undefined;
    if (origin !== undefined) {
      const readable = await this.#readableForkSource(thread, origin, windowId);
      if (readable.status === "refused")
        return refused({ subject: "inherited", reason: readable.reason });
      inheritedFrom = {
        source: readable.source,
        throughOperationId: String(origin.throughOperationId),
      };
    }
    let selection: AgentRunParentContextSelection;
    try {
      selection = select({
        thread,
        excludeOperationId: operationId,
        purpose: reason,
        ...(inheritedFrom === undefined ? {} : { inheritedFrom }),
      });
    } catch {
      return refused({ subject: own, reason: "source-unavailable" });
    }
    if (selection.status === "unavailable")
      return refused(
        selection.part === "inherited"
          ? { subject: "inherited", reason: selection.reason }
          : { subject: own, reason: selection.reason },
      );
    // The selector is handed this thread, but what it read is checked here too:
    // a handoff is the thread's own conversation, never another thread's or
    // another Project's that a reader happened to return.
    if (
      selection.source.mode !== THREAD_ROUTE.checkout ||
      selection.source.threadId !== String(thread.id)
    )
      return refused({ subject: own, reason: "foreign-thread" });
    if (selection.source.projectId !== String(thread.projectId))
      return refused({ subject: own, reason: "foreign-project" });
    // The same holds for what a fork inherited: exactly the authorized source,
    // in this thread's Project, and present whenever it was asked for.
    const inherited = selection.inherited;
    if (origin !== undefined) {
      if (
        inherited === undefined ||
        inherited.source.mode !== THREAD_ROUTE.checkout ||
        inherited.source.threadId !== String(origin.threadId)
      )
        return refused({ subject: "inherited", reason: "foreign-thread" });
      if (inherited.source.projectId !== String(thread.projectId))
        return refused({ subject: "inherited", reason: "foreign-project" });
    }
    // A switch to another provider leads with the summary the limit rule
    // wrote, when one waits. A fork's handoff also carries its source's turns,
    // which that summary never read, so a fork hands over as before.
    const handover =
      reason === "provider-switch" && origin === undefined
        ? this.#handoverSummary(thread)
        : undefined;
    const carried = withHandoverSummary(selection, handover);
    const connectorHistoryCurrent = await prepareHistory();
    if (connectorHistoryCurrent === undefined) return historyRefused();
    return {
      status: "ready",
      blocks: carried.blocks,
      connectorHistoryCurrent,
      inputSelection: carried,
      record: {
        kind: "context-handoff-attached",
        reason,
        previousProviderInstanceId: previous.providerInstanceId,
        previousModelId: previous.modelId,
        previousSessionId: previous.sessionId,
        providerInstanceId: thread.providerInstanceId,
        modelId: thread.modelId,
        messages: carried.blocks.filter((block) => block.kind !== "conversation-summary").length,
        omissions: carried.omissions,
        externalContentIngested: carried.source.externalContentIngested,
        ...(carried === selection ? {} : { handoverSummary: true as const }),
        ...(origin === undefined || inherited === undefined
          ? {}
          : {
              inherited: {
                forkedFrom: origin,
                messages: inherited.messages,
                externalContentIngested: inherited.source.externalContentIngested,
              },
            }),
        nativeSessionTransferred: false,
        hiddenReasoningTransferred: false,
      },
    };
  }

  /** The limit rule's summary for the thread, if one waits; a read that fails hands over as before. */
  #handoverSummary(
    thread: ThreadWithCheckout,
  ): { readonly content: string; readonly completedAt: string } | undefined {
    try {
      return this.#options.handoverSummary?.(thread);
    } catch {
      return undefined;
    }
  }

  /**
   * The thread a fork was made from, once the window sending this turn may
   * read it. The origin is on the fork's own record and was checked when the
   * fork was created, but the window is authorized against the source here,
   * at the moment it is read: a window that may not observe the source reads
   * nothing out of it through the fork, on its first turn or a later switch.
   */
  async #readableForkSource(
    thread: ThreadWithCheckout,
    origin: NonNullable<ThreadWithCheckout["forkedFrom"]>,
    windowId: WindowId,
  ): Promise<
    | { readonly status: "readable"; readonly source: ThreadWithCheckout }
    | {
        readonly status: "refused";
        readonly reason: Extract<
          CodeForkHandoffRefusal,
          "source-unavailable" | "thread-unavailable" | "source-unauthorized" | "foreign-project"
        >;
      }
  > {
    let source: ThreadWithCheckout | undefined;
    try {
      source = this.#options.persistence.readThreadWithCheckout(origin.threadId);
    } catch {
      return { status: "refused", reason: "source-unavailable" };
    }
    if (source === undefined) return { status: "refused", reason: "thread-unavailable" };
    let authorized: boolean;
    try {
      authorized = await this.#options.windowAccess.canAccessProject(windowId, source.projectId);
    } catch {
      authorized = false;
    }
    if (!authorized) return { status: "refused", reason: "source-unauthorized" };
    if (String(source.projectId) !== String(thread.projectId))
      return { status: "refused", reason: "foreign-project" };
    return { status: "readable", source };
  }

  #recordedForkProvider(origin: NonNullable<ThreadWithCheckout["forkedFrom"]>): string | undefined {
    const turn = this.#events.replay({
      threadId: origin.threadId,
      operationId: decodeCodeOperationId(origin.throughOperationId),
      afterCursor: 0,
      limit: MAX_CODE_OPERATION_REPLAY_LIMIT,
    });
    const start =
      turn.status === "ok"
        ? turn.frames.find((frame) => frame.event.kind === "conversation-turn-started")?.event
        : undefined;
    return start?.kind === "conversation-turn-started"
      ? String(start.providerInstanceId)
      : undefined;
  }

  /** A different folder in a saved cursor is not permission to read it.
   * Resolve both current checkouts through the Project and carry the proof
   * only for a managed worktree made from that same repository. */
  async #forkWorktree(
    fork: ThreadWithCheckout,
    origin: NonNullable<ThreadWithCheckout["forkedFrom"]>,
    sourceRoot: string,
    targetRoot: string,
    windowId: WindowId,
    admitted: () => boolean,
  ) {
    const { persistence, windowAccess, resolveCheckoutRoot } = this.#options;
    const access = windowAccess.currentProjectAccess;
    if (!access || !admitted() || fork.workingFolderId !== undefined) return undefined;
    const readable = await this.#readableForkSource(fork, origin, windowId);
    if (readable.status !== "readable") return undefined;
    const { source } = readable;
    if (
      source.id !== origin.threadId ||
      source.workingFolderId !== undefined ||
      source.repositoryId !== fork.repositoryId ||
      source.checkoutId === fork.checkoutId ||
      source.bindingRevisionId !== fork.bindingRevisionId
    )
      return undefined;
    const from = persistence.readCodeCheckout(source.checkoutId);
    const to = persistence.readCodeCheckout(fork.checkoutId);
    if (
      !from ||
      (from.kind !== "managed-worktree" && from.kind !== "existing-worktree") ||
      to?.kind !== "managed-worktree" ||
      from.repositoryId !== source.repositoryId ||
      to.repositoryId !== fork.repositoryId ||
      from.availability !== "available" ||
      to.availability !== "available" ||
      !admitted()
    )
      return undefined;
    const original = await resolveCheckoutRoot(windowId, source, from);
    if (original?.checkoutRoot !== sourceRoot || !admitted()) return undefined;
    const target = await resolveCheckoutRoot(windowId, fork, to);
    if (target?.checkoutRoot !== targetRoot) return undefined;
    const current = () =>
      admitted() &&
      access(windowId, fork.projectId) &&
      original.rootCurrent?.() === true &&
      target.rootCurrent?.() === true &&
      persistence.readThreadWithCheckout(source.id)?.version === source.version &&
      persistence.readThreadWithCheckout(fork.id)?.version === fork.version &&
      JSON.stringify(persistence.readCodeCheckout(source.checkoutId)) === JSON.stringify(from) &&
      JSON.stringify(persistence.readCodeCheckout(fork.checkoutId)) === JSON.stringify(to);
    return current() ? { sourceRoot, current } : undefined;
  }

  /**
   * A copy of a session cut back at a kept turn, for a fork's first session
   * or a rewound thread's next one. A runtime that copies its own session
   * (`forkSession`) is asked first, at the turn's journaled anchor; the host's
   * own harness transcript copy is tried next. Undefined when neither can make
   * an exact copy, including a turn journaled before its anchor was recorded,
   * so the caller sends the text handoff instead.
   */
  async #forkSession(
    driver: ProviderDriver,
    input: {
      readonly fork: ThreadWithCheckout;
      readonly worktreeAuthority?: { readonly windowId: WindowId; readonly current: () => boolean };
      readonly origin: NonNullable<ThreadWithCheckout["forkedFrom"]>;
      readonly sessionId: ProviderSessionId;
      readonly checkoutRoot: string;
      readonly secrets: ReadonlyArray<string>;
    },
  ): Promise<ProviderResumeCursor | undefined> {
    const copySession = driver.forkSession;
    if (copySession !== undefined) {
      const anchor = this.#options.nativeTurnAnchor?.(
        input.origin.threadId,
        input.origin.throughOperationId,
      );
      if (
        anchor !== undefined &&
        String(anchor.providerInstanceId) === String(input.fork.providerInstanceId)
      ) {
        const sourceRoot = anchor.resumeCursor.binding?.projectRoot;
        const authority = input.worktreeAuthority;
        const worktree =
          authority && sourceRoot !== undefined && sourceRoot !== input.checkoutRoot
            ? await this.#forkWorktree(
                input.fork,
                input.origin,
                sourceRoot,
                input.checkoutRoot,
                authority.windowId,
                authority.current,
              ).catch(() => undefined)
            : undefined;
        if (authority?.current() === false) return undefined;
        const copied = await Effect.runPromise(
          copySession({
            instanceId: input.fork.providerInstanceId,
            ...(worktree === undefined ? {} : { worktree }),
            sessionId: input.sessionId,
            source: anchor.resumeCursor,
            anchor: anchor.anchor,
            projectRoot: input.checkoutRoot,
            mode: THREAD_ROUTE.checkout,
            modelId: input.fork.modelId,
          }),
        ).catch(() => undefined);
        if (copied !== undefined && worktree?.current() !== false) return copied;
      }
    }
    const { worktreeAuthority: _authority, ...fallback } = input;
    return this.#options.forkProviderSession?.(fallback).catch(() => undefined);
  }

  /** A fork's text handoff: the source's conversation through the fork point. */
  async #forkTextHandoff(
    thread: ThreadWithCheckout,
    origin: NonNullable<ThreadWithCheckout["forkedFrom"]>,
    operationId: CodeOperationId,
    windowId: WindowId,
    connectorTarget: ConnectorHistoryHandoffTarget,
    mergeConnectorSources: ReadonlyArray<ConnectorHistoryHandoffSource>,
  ): Promise<
    | {
        readonly status: "ready";
        readonly blocks: ReadonlyArray<ProviderContextBlock>;
        readonly record: PendingHandoffRecord;
        readonly connectorHistoryCurrent?: () => boolean;
        readonly inputSelection: Extract<
          AgentRunParentContextSelection,
          { readonly status: "available" }
        >;
      }
    | { readonly status: "refused"; readonly reason: CodeForkHandoffRefusal }
    | { readonly status: "refused"; readonly message: string }
  > {
    if (this.#options.forkContext === undefined)
      return { status: "refused", reason: "unsupported" };
    const readable = await this.#readableForkSource(thread, origin, windowId);
    if (readable.status === "refused") return readable;
    if (String(readable.source.providerInstanceId) !== String(thread.providerInstanceId)) {
      const target = this.#options.readProviderInstance?.(thread.providerInstanceId);
      const handoffRefusal = personalSignInRefusals(target)?.refusesManualCrossModelHandoff;
      if (handoffRefusal !== undefined) return { status: "refused", message: handoffRefusal };
    }
    // The fork's handoff is read by the fork's own model, so its bound comes
    // from that model's window when the probe reported it, exactly as a
    // provider switch's does.
    const targetProbe = await this.#options
      .probeProvider?.(thread.providerInstanceId)
      .catch(() => undefined);
    const targetContextLimitTokens = targetProbe?.models.find(
      (candidate) => String(candidate.id) === String(thread.modelId),
    )?.contextLimit;
    const selected = selectCodeForkHandoff(this.#options.forkContext, {
      source: readable.source,
      origin,
      projectId: thread.projectId,
      ...(targetContextLimitTokens === undefined ? {} : { targetContextLimitTokens }),
    });
    if (selected.status === "refused") return selected;
    let selection = selected.selection;
    if (readable.source.checkoutId !== thread.checkoutId) {
      const point = checkoutThreadTurns(
        (page) => this.#events.conversation(page),
        origin.threadId,
      )?.find(
        (turn) =>
          turn.operationId === origin.throughOperationId &&
          turn.checkoutId === readable.source.checkoutId,
      );
      selection = worktreeHandoff(selection, point, this.#options.forkGoal?.(origin.threadId));
    }

    const connectorHistoryCurrent = await prepareConnectorHistoryHandoff(
      this.#options.connectorHistory,
      connectorTarget,
      [
        ...mergeConnectorSources,
        {
          threadId: String(thread.id),
          excludeCodeOperationId: String(operationId),
          previousProviderInstanceId: this.#recordedForkProvider(origin),
        },
      ],
    );
    if (connectorHistoryCurrent === undefined)
      return { status: "refused", message: CONNECTOR_HISTORY_HANDOFF_REFUSAL };
    return {
      status: "ready",
      blocks: selection.blocks,
      connectorHistoryCurrent,
      inputSelection: selection,
      record: {
        kind: "context-handoff-attached",
        reason: "fork",
        forkedFrom: origin,
        providerInstanceId: thread.providerInstanceId,
        modelId: thread.modelId,
        messages: selection.blocks.length - 1,
        omissions: selection.omissions,
        externalContentIngested: selection.source.externalContentIngested,
        nativeSessionTransferred: false,
        hiddenReasoningTransferred: false,
      },
    };
  }

  async answerInput(
    input: Parameters<CodeOperationTurnPort["answerInput"]>[0],
  ): Promise<Awaited<ReturnType<CodeOperationTurnPort["answerInput"]>>> {
    const active = this.#owned(input.thread, input.checkoutRoot);
    if (active === undefined || !active.questions.has(input.requestId)) {
      return this.#settleDeadTurnRequest(input.thread, "input", String(input.requestId));
    }
    if (active.harnessQuestions.has(input.requestId)) {
      // A harness question is the host's own; the provider never saw it and
      // is waiting on the tool call that asked.
      const outcome = this.#options.nativeHarness?.answerQuestion?.(
        String(active.thread.id),
        input.requestId,
        input.response,
      );
      if (outcome === "invalid-answer")
        return {
          state: active.state,
          failure: {
            category: "invalid",
            message: "The questionnaire answer is incomplete or contains invalid choices.",
          },
        };
      if (outcome === "already-settled" || outcome === "question-not-found")
        return {
          state: active.state,
          failure: { category: "stale", message: "That question is no longer pending." },
        };
      active.questions.delete(input.requestId);
      active.harnessQuestions.delete(input.requestId);
      return answeredTurnState(active.state);
    }
    // A secret answer reaches the provider only for the question that asked
    // for one, and a secret question takes no answer that was put as
    // evidence, so the value is never stored either way.
    if ((input.secret === true) !== active.secretQuestions.has(input.requestId))
      return {
        state: active.state,
        failure: {
          category: "invalid",
          message:
            input.secret === true
              ? "That question does not ask for a secret."
              : "That question asks for a secret. Answer it in its thread.",
        },
      };
    if (active.providerSession === undefined) {
      return turnState("failed", { category: "failed", message: APPROVAL_SESSION_GONE_MESSAGE });
    }
    const questionnaire = active.providerQuestionnaires.get(input.requestId);
    if (questionnaire?.personOnly === true && input.byPerson !== true)
      return {
        state: active.state,
        failure: {
          category: "unauthorized",
          message: "Only you can answer this permission request.",
        },
      };
    if (
      questionnaire !== undefined &&
      validateQuestionnaireAnswer(questionnaire, input.response).status === "invalid"
    ) {
      return {
        state: active.state,
        failure: {
          category: "invalid",
          message: "The questionnaire answer is incomplete or contains invalid choices.",
        },
      };
    }
    active.questions.delete(input.requestId);
    active.requestWait.settle(input.requestId);
    active.secretQuestions.delete(input.requestId);
    active.providerQuestionnaires.delete(input.requestId);
    const prompt = active.questionPrompts.get(input.requestId);
    active.questionPrompts.delete(input.requestId);
    try {
      await Effect.runPromise(
        active.providerSession.connection.answerUserInput({
          sessionId: active.sessionId as never,
          requestId: input.requestId,
          answer: input.response,
        }),
      );
    } catch (error) {
      // The question already left the turn's open asks, so it cannot be
      // answered again; it is settled here rather than left waiting forever.
      this.#recordInputSettled(active, "question", String(input.requestId), "undelivered");
      throw error;
    }
    this.#recordInputSettled(active, "question", String(input.requestId), "answered");
    if (prompt !== undefined)
      this.#recordAnswer(active, {
        requestId: String(input.requestId),
        prompt,
        questionnaire,
        response: input.response,
      });
    return answeredTurnState(active.state);
  }

  /**
   * Leaves what was asked and what the person answered in the turn, since the
   * card is gone. The agent already has the answer, so a journal that refuses
   * the line leaves the result as it is.
   */
  #recordAnswer(
    active: ActiveTurn,
    answered: {
      readonly requestId: string;
      readonly prompt: string;
      readonly questionnaire: Questionnaire | undefined;
      readonly response: string;
    },
  ): void {
    if (active.closed) return;
    const text = answeredQuestionText(answered);
    const summary =
      text === undefined
        ? undefined
        : boundProviderSummary(
            redactHostSecrets(sanitizeProviderText(text, active.checkoutRoot, active.secrets)),
          );
    if (summary === undefined) return;
    try {
      const frame = this.#appendTurnEvent(active, {
        event: {
          kind: "tool-activity",
          toolCallId: answeredQuestionStepId(answered.requestId),
          toolName: ANSWERED_QUESTION_STEP,
          state: "completed",
          summary,
        },
      });
      active.cursor = frame.cursor;
    } catch {
      // The transcript misses one line; nothing else depends on this row.
    }
  }

  /**
   * Journals that a provider's question, or an approval no answer row
   * settled, stopped waiting. A harness question is settled by the harness's
   * own row, so it is not recorded here. The answer already reached the
   * provider or the turn already ended, so a journal that refuses the row
   * leaves the result as it is. Once the turn has closed, its end already
   * settled every ask it still held.
   */
  #recordInputSettled(
    active: ActiveTurn,
    ask: "question" | "approval",
    requestId: string,
    resolution: InputSettledResolution,
  ): void {
    if (active.closed) return;
    try {
      const frame = this.#appendTurnEvent(active, {
        event: { kind: "input-settled", ask, requestId, resolution },
      });
      active.cursor = frame.cursor;
    } catch {
      // The ask stays open in the journal; nothing else depends on this row.
    }
  }

  /**
   * Shows a native-harness question on this thread's own question surface,
   * so it is answered exactly where a provider's question would be. Nothing
   * happens for a thread without a running turn: the harness only asks from
   * inside one.
   */
  raiseHarnessQuestion(input: {
    readonly threadId: string;
    readonly questionId: string;
    readonly questionnaire?: Questionnaire;
    readonly prompt: string;
    readonly options: ReadonlyArray<string>;
  }): boolean {
    const active = this.#ownership.active.get(input.threadId);
    if (active === undefined || active.state !== "running") return false;
    active.questions.add(input.questionId);
    active.harnessQuestions.add(input.questionId);
    const frame = this.#appendTurnEvent(active, {
      event: {
        kind: "input-requested",
        ...(input.questionnaire === undefined ? {} : { questionnaire: input.questionnaire }),
        requestId: input.questionId,
        prompt: input.prompt,
        options: input.options,
        harness: true,
      } as never,
    });
    active.cursor = frame.cursor;
    return true;
  }

  /**
   * Forgets a native-harness question the harness has already settled. Only
   * a question this turn raised for the harness is removed; a provider's own
   * question with the same id is left alone.
   */
  withdrawHarnessQuestion(input: { readonly threadId: string; readonly questionId: string }): void {
    const active = this.#ownership.active.get(input.threadId);
    if (active === undefined || !active.harnessQuestions.has(input.questionId)) return;
    active.harnessQuestions.delete(input.questionId);
    active.questions.delete(input.questionId);
  }

  /**
   * Journals one Octant Shield decision on the thread's running turn, where
   * the transcript shows it beside the tool rows. A thread with no live turn
   * has no transcript row to add it to; the approval journal that asked still
   * holds the decision.
   */
  recordShieldReview(input: {
    readonly threadId: string;
    readonly summary: string;
    readonly decision: ShieldDecision;
  }): void {
    const active = this.#ownership.active.get(input.threadId);
    if (active === undefined || (active.state !== "running" && active.state !== "waiting")) return;
    const summary = boundProviderSummary(input.summary) ?? "Tool call";
    try {
      const frame = this.#appendTurnEvent(active, {
        event: { kind: "approval-reviewed", summary, decision: input.decision },
      });
      active.cursor = frame.cursor;
    } catch {
      // A journal that refuses the row leaves the decision where it was made.
    }
  }

  /**
   * A provider's pending approval prompt. It reaches Shield when Shield
   * reviews this thread, a push or pull-request change included. An allow or
   * deny goes back to the provider for this
   * one call and nobody is asked; an ask, or a thread Shield does not review,
   * becomes the ordinary approval for the person. Shield's decision is
   * journaled beside the tool rows either way. The pending call comes from the
   * connection, never from the event: the event's text had the checkout path
   * replaced with a placeholder, which is put back so its description reads
   * as the runtime wrote it.
   */
  async #reviewProviderApproval(active: ActiveTurn, event: CheckoutTurnEvent): Promise<void> {
    // The ask is a reasoning boundary at its own stamp however it ends —
    // Shield's review after this answers nothing the person waited on, but
    // must not stretch thinking into the wait it took.
    this.#observeTurnTiming(active, event);
    const shield = this.#options.shield;
    const requestId = event.requestId;
    if (requestId === undefined || active.providerSession === undefined) {
      if (
        event.levelChange?.kind === "exit-plan" &&
        event.levelChange.structuredPlan !== undefined
      ) {
        return;
      }
      this.#persistNormalized(active, event);
      return;
    }
    const connection = active.providerSession.connection;
    // A runtime that has not yet answered a Stop can keep working and ask for
    // more. The person asked for the turn to end, so nothing new is put to
    // them; the request is declined and the turn waits for the runtime.
    if (active.abort.signal.aborted) {
      await Effect.runPromise(
        connection
          .answerApproval({
            sessionId: active.sessionId as never,
            requestId,
            approved: false,
            scope: "once",
          })
          .pipe(Effect.catch(() => Effect.void)),
      );
      return;
    }
    let call: ReturnType<NonNullable<ProviderConnection["approvalCall"]>>;
    try {
      call = connection.approvalCall?.({
        sessionId: active.sessionId as never,
        requestId,
      });
    } catch {
      call = undefined;
    }
    const summary = event.text ?? "Provider approval requested.";
    const described = summary.replaceAll(CHECKOUT_PLACEHOLDER, active.checkoutRoot);
    // The journal never holds where the checkout is, and the placeholder is no
    // word of the person's, so the folder's name stands in for its path.
    const readable = (text: string) =>
      text.replaceAll(CHECKOUT_PLACEHOLDER, `…/${basename(active.checkoutRoot)}`);
    // What the person is asked names the whole call.
    const asked: CheckoutTurnEvent =
      event.levelChange === undefined
        ? {
            ...event,
            text: readable(
              sanitizeProviderText(
                approvalRequestText({
                  text: described,
                  call,
                  root: active.checkoutRoot,
                  files: "paths",
                }),
                active.checkoutRoot,
                active.secrets,
              ),
            ),
          }
        : event;
    // A level change is the person's alone: no reviewer answers it.
    if (event.levelChange !== undefined || event.requiresUser === true) {
      let planRef: RecordedThreadPlanRef | undefined;
      let formattedPlan: string | undefined;
      if (
        event.levelChange?.kind === "exit-plan" &&
        event.levelChange.structuredPlan !== undefined
      ) {
        const declineStructuredPlan = async (reason: string) => {
          await Effect.runPromise(
            connection
              .answerApproval({
                sessionId: active.sessionId as never,
                requestId,
                approved: false,
                scope: "once",
                reason,
              })
              .pipe(Effect.catch(() => Effect.void)),
          );
        };
        if (this.#options.planService === undefined) {
          await declineStructuredPlan(
            "Structured thread plan storage is unavailable; keep Plan access.",
          );
          return;
        }
        const recorded = await recordProviderProposedThreadPlan(this.#options.planService, {
          threadId: String(active.thread.id),
          plan: event.levelChange.structuredPlan,
          uuid: this.#options.uuid,
        });
        if (recorded.status !== "recorded") {
          await declineStructuredPlan(recorded.message);
          return;
        }
        if (
          active.abort.signal.aborted ||
          (active.state !== "running" && active.state !== "waiting")
        ) {
          await declineStructuredPlan("The turn stopped before the plan could be reviewed.");
          return;
        }
        planRef = recorded.planRef;
        formattedPlan = recorded.formattedPlan;
      }
      this.#persistNormalized(active, asked, planRef, formattedPlan);
      return;
    }
    const pendingCall = shieldCallFromProviderRequest({
      tool: call?.tool ?? "provider-action",
      input: call?.input,
      workingDirectory: call?.workingDirectory,
      description: described,
      boundRoot: active.checkoutRoot,
    });
    // A push or pull-request change from the runtime's own shell is an
    // ordinary ask below Full access: the person approves it, or Shield
    // decides it where Shield reviews this thread, with its forge hard lines.
    // Octant's structured Git and pull-request tools stay an option, not a
    // requirement; the runtime forge observer journals the change as it starts.
    if (shield === undefined) {
      this.#persistNormalized(active, asked);
      return;
    }
    let decision: ShieldDecision | undefined;
    try {
      decision = await shield.review({
        threadId: String(active.thread.id),
        call: pendingCall,
        boundRoot: active.checkoutRoot,
        signal: active.abort.signal,
      });
    } catch {
      decision = undefined;
    }
    if (active.state !== "running" && active.state !== "waiting") return;
    if (decision === undefined) {
      this.#persistNormalized(active, asked);
      return;
    }
    this.recordShieldReview({
      threadId: String(active.thread.id),
      summary: readable(summary),
      decision,
    });
    if (decision.verdict === "ask") {
      this.#persistNormalized(active, asked);
      return;
    }
    // Shield's answer covers this one call. Shield's own brake hands the next
    // call to the person after repeated denials.
    try {
      await Effect.runPromise(
        connection.answerApproval({
          sessionId: active.sessionId as never,
          requestId,
          approved: decision.verdict === "allow",
          // Shield's answer covers this one call; nothing is remembered.
          scope: "once",
        }),
      );
    } catch {
      // A provider that cannot take the answer is asked by the person instead,
      // through the ordinary approval, which cannot widen what Shield decided.
      this.#persistNormalized(active, asked);
    }
  }

  /** The approval or question this thread's running turn still waits on, if any. */
  awaiting(threadId: string): "approval" | "user-input" | undefined {
    const active = this.#ownership.active.get(threadId);
    if (active === undefined || (active.state !== "running" && active.state !== "waiting"))
      return undefined;
    if (active.approvals.size > 0 || active.toolApprovals.size > 0 || active.levelChanges.size > 0)
      return "approval";
    return active.questions.size > 0 ? "user-input" : undefined;
  }

  /**
   * Whether every ask the running turn waits on is Octant's own, which
   * archiving withdraws (`withdrawThreadAsks` and the harness's own stores). A
   * provider's approval or question outlives the archive and Restore returns to it.
   */
  asksEndOnArchive(threadId: string): boolean {
    if (this.awaiting(threadId) === undefined) return false;
    const active = this.#ownership.active.get(threadId);
    return (
      active !== undefined &&
      active.approvals.size === 0 &&
      [...active.levelChanges.values()].every((change) => change.finishTool !== undefined) &&
      [...active.questions].every((id) => active.harnessQuestions.has(id))
    );
  }

  /**
   * The approvals and questions running turns in this process are parked on,
   * with the text and time the journal recorded when each was asked. Only a
   * live turn can deliver an answer: a journaled request whose turn died with
   * the process is settled interrupted by its answer, so it is never offered.
   * A turn whose stream cannot be replayed whole offers nothing rather than a
   * request without its journaled text.
   */
  pendingRequests(): ReadonlyArray<CheckoutTurnPendingRequest> {
    const pending: CheckoutTurnPendingRequest[] = [];
    for (const active of this.#ownership.active.values()) {
      if (active.state !== "running" && active.state !== "waiting") continue;
      const approvals = new Set([
        ...active.approvals.keys(),
        ...active.toolApprovals.keys(),
        ...active.levelChanges.keys(),
      ]);
      if (approvals.size === 0 && active.questions.size === 0) continue;
      // A provider may ask again under an identity it used before; the latest
      // ask is the one still waiting.
      const asked = new Map<string, CheckoutTurnPendingRequest>();
      for (const frame of this.#operationFrames(active)) {
        const event = frame.event;
        const scope = {
          threadId: active.thread.id,
          checkoutId: active.thread.checkoutId,
          requestedAt: frame.occurredAt,
        };
        if (event.kind === "approval-requested" && approvals.has(String(event.approvalId))) {
          const browserOrigin = active.toolApprovals.get(String(event.approvalId))?.origin;
          asked.set(`approval:${String(event.approvalId)}`, {
            ...scope,
            kind: "approval",
            approvalId: event.approvalId,
            summary: event.summary,
            approves: event.action === "level-change" ? "level-change" : "tool-call",
            ...(browserOrigin === undefined ? {} : { browserOrigin }),
            ...(event.canRememberForProject === true ? { canRememberForProject: true } : {}),
            ...(event.answers === undefined ? {} : { answers: event.answers }),
          });
        } else if (event.kind === "input-requested" && active.questions.has(event.requestId)) {
          asked.set(`question:${event.requestId}`, {
            ...scope,
            kind: "question",
            requestId: event.requestId,
            prompt: event.prompt,
            options: event.options,
            ...(event.questionnaire === undefined ? {} : { questionnaire: event.questionnaire }),
            ...(event.secret === true ? { secret: true } : {}),
          });
        }
      }
      pending.push(...asked.values());
    }
    return pending;
  }

  /**
   * The other threads whose live turn would race an in-place restore of this
   * checkout root. `executionPolicy` on a live turn's thread is its clamped
   * posture, so a Plan turn is not reported.
   */
  /** Whether any turn, at any level, is running or waiting in this checkout root. */
  turnRunningIn(checkoutRoot: string): boolean {
    for (const active of this.#ownership.active.values()) {
      if (
        active.checkoutRoot === checkoutRoot &&
        (active.state === "running" || active.state === "waiting")
      )
        return true;
    }
    return false;
  }

  threadsWritingIn(
    checkoutRoot: string,
    exceptThreadId: ThreadId,
  ): ReadonlyArray<ThreadWithCheckout> {
    return checkoutWriters(this.#ownership.active.values(), checkoutRoot, exceptThreadId);
  }

  /** The origin the turn holds now: words that joined it can have taken the one it started with. */
  #scopeOriginNow(active: ActiveTurn): CoordinatorScopeOrigin | undefined {
    if (active.coordinatorScopeOrigin === undefined) return undefined;
    return this.#options.coordinatorScopeOriginOfTurn(String(active.operationId));
  }

  #operationFrames(active: ActiveTurn): ReadonlyArray<CodeOperationEventFrame> {
    const frames: CodeOperationEventFrame[] = [];
    let afterCursor = 0;
    for (;;) {
      const replay = this.#events.replay({
        threadId: active.thread.id,
        operationId: active.operationId,
        afterCursor,
        limit: MAX_CODE_OPERATION_REPLAY_LIMIT,
      });
      if (replay.status !== "ok") return [];
      frames.push(...replay.frames);
      const last = replay.frames.at(-1);
      if (last === undefined || replay.frames.length < MAX_CODE_OPERATION_REPLAY_LIMIT) {
        return frames;
      }
      afterCursor = last.cursor;
    }
  }

  #browserApprovalKey(active: ActiveTurn, contextId: string): string {
    return JSON.stringify([
      active.windowId,
      active.thread.id,
      active.thread.checkoutId,
      active.thread.providerInstanceId,
      active.thread.modelId,
      contextId,
    ]);
  }

  /**
   * One device effect the thread's agent asked for, asked of the person in the
   * thread like a Browser session. An approval becomes the host's one-use
   * approval for exactly that request, so the Apple or Android policy checks it
   * as it checks a workbench click's. Only an approved input goes on to open
   * the window's Allow input grant, exactly as a pane input does.
   */
  async #askDeviceApproval(
    active: ActiveTurn,
    effect: CodeDeviceApprovalEffect,
    signal?: AbortSignal,
  ): Promise<
    | { readonly status: "approved"; readonly approvalId: ToolApprovalId }
    | { readonly status: "denied" | "cancelled" | "expired" | "unavailable" }
  > {
    const store = this.#approvalStore;
    if (store === undefined) return { status: "unavailable" };
    const asked = await this.#deviceApprovalPrompt(active, effect);
    if (asked === undefined) return { status: "unavailable" };
    const { context, prompt } = asked;
    // Outside Strict one answer may cover the thread: an agent testing an app
    // builds, opens and taps dozens of times, and each is the same decision.
    // What that answer covers is written on the card, so it is offered only
    // where the card shows it whole.
    const whole = `${prompt.message}\n${prompt.detail}`;
    const withOffer = `${whole}\n${DEVICE_SESSION_OFFER}`;
    const offersSession =
      !this.#strict(active.thread.id) && boundProviderSummary(withOffer) === withOffer.trim();
    const summary = boundProviderSummary(offersSession ? withOffer : whole);
    if (summary === undefined) return { status: "unavailable" };
    const outcome = await this.#askInThread(
      active,
      summary,
      undefined,
      signal,
      offersSession ? { session: true } : undefined,
    );
    if (typeof outcome === "object" && outcome.kind === "kept-for-session") {
      const level = this.#deviceSessionLevel(active.thread.id);
      if (level !== undefined) {
        this.#deviceSessionAnswers.set(
          this.#deviceSessionKey(outcome.windowId ?? active.windowId, active.thread.id),
          level,
        );
      }
    } else if (outcome !== "approved") {
      return { status: typeof outcome === "object" ? "unavailable" : outcome };
    }
    try {
      const receipt = store.issue({
        windowId: active.windowId,
        effect,
        contextDigest: approvalContextDigest(context),
      });
      return receipt === undefined
        ? { status: "unavailable" }
        : { status: "approved", approvalId: ToolApprovalId.make(String(receipt.approvalId)) };
    } catch {
      // Host time recovery refuses to mint approvals; the effect stays refused.
      return { status: "unavailable" };
    }
  }

  /**
   * Whose device answer covers a turn. The person's windows, the devices they
   * paired at Full and the turns the host starts for them share one; a device
   * held to less keeps its own, as it does for Allow input, so what it allows
   * never reaches further than its own turns.
   */
  #deviceSessionKey(windowId: WindowId, threadId: ThreadId): string {
    const holder =
      isRoutineHostScope(windowId) || this.#options.actsAsPerson?.(windowId) === true
        ? "person"
        : String(windowId);
    return `${holder}:${String(threadId)}`;
  }

  /** The level a session answer is given at, as the running turn holds it. */
  #deviceSessionLevel(threadId: ThreadId): string | undefined {
    const stored = this.#options.persistence.readThreadWithCheckout(threadId);
    if (stored === undefined) return undefined;
    const thread = this.threadWithActiveTurnPosture(stored);
    return `${thread.executionPolicy}:${this.#runsAtAuto(thread)}`;
  }

  /**
   * Whether the thread really runs at Auto. One set to Auto with no reviewer to
   * answer its prompts runs as Ask first, and its composer says so, so its
   * device effects ask too (Architecture: "Octant never fakes one").
   */
  #runsAtAuto(thread: ThreadWithCheckout): boolean {
    return (
      thread.executionPolicy === "approval-gated" &&
      thread.autoApprove === true &&
      (this.resolveHarnessAutoReview(thread) ||
        this.#options.shield?.reviewsAsAuto?.(String(thread.id)) === true)
    );
  }

  /** See {@link CodeOperationRuntime.deviceEffectSettled}. */
  deviceEffectSettled(windowId: WindowId, threadId: ThreadId, kind: string): boolean {
    const stored = this.#options.persistence.readThreadWithCheckout(threadId);
    if (stored === undefined || stored.lifecycle !== "active") return false;
    const thread = this.threadWithActiveTurnPosture(stored);
    if (!decidesCodeEffectsByApproval(thread.executionPolicy)) return false;
    const answeredAt = this.#deviceSessionAnswers.get(this.#deviceSessionKey(windowId, threadId));
    return deviceEffectIsSettled({
      kind,
      strict: this.#strict(threadId),
      origin: "agent",
      autoApprove: this.#runsAtAuto(thread),
      // The answer counts at the level it was given at and at no other.
      allowedForSession:
        answeredAt !== undefined && answeredAt === this.#deviceSessionLevel(threadId),
    });
  }

  /**
   * One pull-request change the thread's agent asked for, asked of the person
   * in the thread like a device effect. An approval becomes the host's one-use
   * approval for exactly that command, bound to the thread's delivery target,
   * which the operation service validates before `gh` runs.
   */
  /**
   * One command the agent wants to type into its thread terminal, asked of the
   * person in the thread with the command shown. When the terminal must start
   * first, an approval mints the host's one-use approval for exactly that
   * start, which the operation gate checks as it checks any approved effect.
   */
  async #askTerminalApproval(
    active: ActiveTurn,
    input: { readonly text: string; readonly start?: CodeOperationCommand },
    signal?: AbortSignal,
  ): Promise<"approved" | "denied" | "cancelled" | "expired" | "unavailable"> {
    const shown = `Run this in the thread's terminal?\n${input.text}`;
    const summary = boundProviderSummary(shown);
    // The person must read the whole command they allow.
    if (summary === undefined || summary !== shown.trim()) return "unavailable";
    const outcome = await this.#askToolApproval(active, summary, undefined, signal);
    if (outcome !== "approved" || input.start === undefined) return outcome;
    const store = this.#approvalStore;
    if (store === undefined) return "unavailable";
    const thread = this.#options.persistence.readThreadWithCheckout(active.thread.id);
    const checkout = this.#options.persistence.readCodeCheckout(active.thread.checkoutId);
    if (thread === undefined || checkout === undefined) return "unavailable";
    const context = await approvalContext(this.#options, input.start, thread, checkout);
    if (context === undefined) return "unavailable";
    try {
      const receipt = store.issue({
        windowId: active.windowId,
        effect: { kind: "operation", command: input.start },
        contextDigest: approvalContextDigest(context),
      });
      return receipt === undefined ? "unavailable" : "approved";
    } catch {
      // Host time recovery refuses to mint approvals; the start stays refused.
      return "unavailable";
    }
  }

  /**
   * Asks the person to allow one CI rerun. The question names the pull
   * request, the head, and every check the host planned, so an approval
   * never covers a check the person did not see.
   */
  async #askCiRerunApproval(
    active: ActiveTurn,
    plan: PullRequestCiRerunPlanSummary,
    signal?: AbortSignal,
  ): Promise<"approved" | "denied" | "cancelled" | "expired" | "unavailable"> {
    if (
      plan.forge === "gitlab" &&
      plan.checks.some((name) => /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(name))
    )
      return "unavailable";
    const request = plan.forge === "gitlab" ? "GitLab merge request !" : "pull request #";
    const shown = `Rerun failed CI on ${request}${plan.number} at ${plan.headSha.slice(0, 12)}?\n${plan.checks.join("\n")}`;
    const summary = boundProviderSummary(shown);
    if (summary === undefined || summary !== shown.trim()) return "unavailable";
    return this.#askToolApproval(active, summary, undefined, signal);
  }

  /**
   * Whether this turn's agent may move its thread into a worktree: a turn on
   * the checkout the thread shares with its Project, started by the person
   * (a local window or a device the person paired at Full) or by the host on
   * its own (a routine, a usage-limit resume, a helper's result). A turn a
   * device held below the person's grant started (an unproved one, or
   * one paired below Full) takes no thread action at all
   * (`deviceRestricted`), so it is never offered the move either.
   */
  #worktreeMoveOffered(active: ActiveTurn): boolean {
    if (this.#options.moveThreadToWorktree === undefined) return false;
    if (
      !isRoutineHostScope(active.windowId) &&
      this.#options.actsAsPerson?.(active.windowId) !== true
    ) {
      return false;
    }
    const checkout = this.#options.persistence.readCodeCheckout(active.thread.checkoutId);
    if (checkout?.kind !== "existing-worktree") return false;
    if (this.#options.externalLinkedWorktrees?.loadSync(checkout.id) !== undefined) return false;
    if (
      this.#options.isMainProjectCheckout !== undefined &&
      !this.#options.isMainProjectCheckout(active.thread, checkout)
    ) {
      return false;
    }
    return true;
  }

  /**
   * Schedules the move of this thread into a worktree of its own for when the
   * turn ends. Octant's own tools ask only under Strict (maintainer decision,
   * 2026-12-07), so it asks the person only under Strict below Full access,
   * read when the agent calls; a Strict that cannot be read counts as Strict.
   * A turn the host started has nobody to ask, so there it is refused instead.
   * The move is decided at the call, as the other no-card tools' deferred
   * effects are: a Strict turned on before the turn ends does not undo a move
   * already scheduled, and a card that waits keeps waiting for the person's
   * answer if Strict turns off meanwhile.
   */
  async #requestWorktreeMove(
    active: ActiveTurn,
    branchName: string | undefined,
    signal?: AbortSignal,
    options?: {
      readonly baseRef?: string;
      readonly startFromOrigin?: boolean;
      readonly runSetupScript?: boolean;
      readonly continuationPrompt?: string;
    },
  ): Promise<WorktreeMoveAnswer> {
    if (!this.#worktreeMoveOffered(active)) return "unavailable";
    if (
      options?.baseRef !== undefined ||
      options?.startFromOrigin !== undefined ||
      options?.runSetupScript !== undefined
    ) {
      return "unavailable";
    }
    const requestedContinuation =
      options?.continuationPrompt !== undefined && options.continuationPrompt.trim().length > 0
        ? options.continuationPrompt.trim()
        : undefined;
    // An automation's run ends with this turn, so its instructions cannot
    // continue as that run; the move still happens, without them.
    const continuationWithheld: ContinuationWithheld | undefined =
      requestedContinuation !== undefined && active.routineRun !== undefined
        ? "automation-run"
        : undefined;
    const continuationPrompt =
      continuationWithheld === undefined ? requestedContinuation : undefined;
    const shown =
      continuationPrompt === undefined
        ? `Move this thread into a new worktree${
            branchName === undefined ? "" : ` on branch ${branchName}`
          } when this turn ends? Its uncommitted changes are copied there and the Project's folder keeps them; the session ends and the next turn continues in the worktree.`
        : `Move this thread into a new worktree${
            branchName === undefined ? "" : ` on branch ${branchName}`
          } when this turn ends, and automatically start a new turn in that worktree? Its uncommitted changes are copied there and the Project's folder keeps them; the session ends and the next turn starts automatically with these instructions:\n${continuationPrompt}`;
    const posture = activeTurnLevel(
      active,
      this.#effectiveThread(active.windowId, active.thread.id)?.executionPolicy ??
        active.thread.executionPolicy,
    );
    if (posture === "plan") return "unavailable";
    const asks = decidesCodeEffectsByApproval(posture) && this.#strict(active.thread.id);
    if (asks && isRoutineHostScope(active.windowId)) return "unattended";
    if (asks) {
      // The person allows only what the card shows them whole.
      const summary = boundProviderSummary(shown);
      if (summary === undefined || summary !== shown.trim()) return "too-large";
      const answer = await this.#askToolApproval(active, summary, undefined, signal, true);
      if (answer !== "approved") return answer;
    } else if (
      continuationPrompt !== undefined &&
      new TextEncoder().encode(continuationPrompt).byteLength > MAX_CODE_OPERATION_TEXT_BYTES
    ) {
      // With no card, only the bound a window's own prompt meets when it starts
      // a checkout turn (`stage-evidence`) applies, so the move never schedules a
      // follow-up turn the host would refuse.
      return "too-large";
    }
    active.pendingWorktreeMove = {
      ...(branchName === undefined ? {} : { branchName }),
      // The follow-up runs at no higher level than this turn: outside Strict
      // nobody reads its instructions, and a turn can run below its thread
      // (an automation given a lower level, a level the person narrowed for
      // one message), so the thread's own level is not this turn's to pass on.
      ...(continuationPrompt === undefined
        ? {}
        : { continuationPrompt, continuationLevel: posture }),
      ...(continuationWithheld === undefined ? {} : { continuationWithheld }),
    };
    if (continuationWithheld !== undefined) return "scheduled-without-continuation";
    return asks ? "allowed" : "scheduled";
  }

  async #askPullRequestApproval(
    active: ActiveTurn,
    command: PullRequestToolCommand,
    signal?: AbortSignal,
  ): Promise<
    | { readonly status: "approved"; readonly approvalId: CodeApprovalId }
    | { readonly status: "denied" | "cancelled" | "expired" | "unavailable" | "too-large" }
  > {
    const store = this.#approvalStore;
    if (store === undefined) return { status: "unavailable" };
    const thread = this.#options.persistence.readThreadWithCheckout(command.threadId);
    const checkout = this.#options.persistence.readCodeCheckout(command.checkoutId);
    if (
      thread === undefined ||
      checkout === undefined ||
      String(thread.id) !== String(active.thread.id) ||
      thread.checkoutId !== checkout.id ||
      thread.lifecycle !== "active" ||
      checkout.availability !== "available" ||
      !(await this.#options.windowAccess.canAccessProject(active.windowId, thread.projectId))
    ) {
      return { status: "unavailable" };
    }
    const context = await approvalContext(this.#options, command, thread, checkout);
    if (context === undefined) return { status: "unavailable" };
    const effect: CodeOperationApprovalRequest["effect"] = { kind: "operation", command };
    const prompt = approvalPrompt(effect, thread, checkout, context.pullRequestTarget);
    const shown = `${prompt.message}\n${prompt.detail}`;
    const summary = boundProviderSummary(shown);
    if (summary === undefined) return { status: "unavailable" };
    // The approval authorizes the full title and body, so the person must be
    // able to read all of it; a prompt cut at the summary bound would have
    // them allow text they never saw.
    if (summary !== shown.trim()) return { status: "too-large" };
    const outcome = await this.#askToolApproval(active, summary, undefined, signal);
    if (outcome !== "approved") return { status: outcome };
    try {
      const receipt = store.issue({
        windowId: active.windowId,
        effect,
        contextDigest: approvalContextDigest(context),
      });
      return receipt === undefined
        ? { status: "unavailable" }
        : { status: "approved", approvalId: receipt.approvalId };
    } catch {
      // Host time recovery refuses to mint approvals; the change stays refused.
      return { status: "unavailable" };
    }
  }

  /**
   * The approvals for one agent `create` below Full access. Octant's own tools
   * show no card outside Strict (maintainer decision, 2026-12-07): there the
   * host mints the push's and the pull request's one-use approvals without
   * asking, each bound exactly as `#askPullRequestApproval` binds one, so
   * `#authorize` still checks each command against its own receipt. That path
   * covers only a fast-forward push of the thread's own branch, never its
   * base. Under Strict, or where Strict cannot be read, one card names every
   * act, and the person's answer mints one approval per command.
   */
  async #askPullRequestCreateApproval(
    active: ActiveTurn,
    commands: PullRequestCreateCommands,
    signal?: AbortSignal,
  ): Promise<
    | {
        readonly status: "approved";
        readonly push?: CodeApprovalId;
        readonly create: CodeApprovalId;
        readonly labels?: CodeApprovalId;
      }
    | { readonly status: "denied" | "cancelled" | "expired" | "unavailable" | "too-large" }
  > {
    const store = this.#approvalStore;
    if (store === undefined) return { status: "unavailable" };
    const create = commands.create;
    const thread = this.#options.persistence.readThreadWithCheckout(create.threadId);
    const checkout = this.#options.persistence.readCodeCheckout(create.checkoutId);
    const sameScope = (command: { readonly threadId: unknown; readonly checkoutId: unknown }) =>
      String(command.threadId) === String(create.threadId) &&
      String(command.checkoutId) === String(create.checkoutId);
    if (
      thread === undefined ||
      checkout === undefined ||
      String(thread.id) !== String(active.thread.id) ||
      thread.checkoutId !== checkout.id ||
      thread.lifecycle !== "active" ||
      checkout.availability !== "available" ||
      (commands.push !== undefined && !sameScope(commands.push)) ||
      (commands.labels !== undefined && !sameScope(commands.labels)) ||
      !(await this.#options.windowAccess.canAccessProject(active.windowId, thread.projectId))
    ) {
      return { status: "unavailable" };
    }
    const push = commands.push;
    // A create from a named head pushes and opens that branch only when the
    // host finds it checked out in a worktree of this repository; its
    // worktree is named on the card.
    const head =
      create.headBranch === undefined || create.headBranch === thread.deliveryTarget.branchIntent
        ? thread.deliveryTarget.branchIntent
        : create.headBranch;
    let namedWorktree: string | undefined;
    let namedDefault = false;
    if (head !== thread.deliveryTarget.branchIntent) {
      if (
        active.serverTools !== undefined ||
        active.serverPlacement !== undefined ||
        this.#service === undefined
      )
        return { status: "unavailable" };
      const held = await this.#service.readNamedHead(
        thread,
        active.checkoutRoot,
        head,
        undefined,
        signal,
      );
      if (held.status !== "checked-out") return { status: "unavailable" };
      namedWorktree = held.worktreeRoot;
      namedDefault = held.defaultBranch;
    }
    if (head === thread.deliveryTarget.proposedBaseBranch || head === create.baseBranch)
      return { status: "unavailable" };
    if (push !== undefined) {
      const ref = `refs/heads/${head}`;
      if (push.force !== undefined || push.localRef !== ref || push.remoteRef !== ref) {
        return { status: "unavailable" };
      }
    }
    // A push of a named head that is the default branch follows the
    // default-branch rule: with the Project's switch off the person answers
    // for this one act at every level; with it on, it asks below Full access.
    const pushesDefault = push !== undefined && namedDefault;
    const switchOn = this.#options.projectForgeChoices?.(thread).defaultBranchPush === true;
    const fullAccess =
      activeTurnLevel(
        active,
        this.#effectiveThread(active.windowId, active.thread.id)?.executionPolicy ??
          active.thread.executionPolicy,
      ) === "full-access";
    const asks = this.#strict(active.thread.id) || (pushesDefault && (!switchOn || !fullAccess));
    const ordered = [
      ...(push === undefined ? [] : [push]),
      create,
      ...(asks && commands.labels !== undefined ? [commands.labels] : []),
    ];
    const bound: Array<{
      readonly effect: CodeOperationApprovalRequest["effect"];
      readonly contextDigest: string;
      readonly wording: ReturnType<typeof approvalWording>;
    }> = [];
    for (const command of ordered) {
      const context = await approvalContext(this.#options, command, thread, checkout);
      if (context === undefined) return { status: "unavailable" };
      const effect: CodeOperationApprovalRequest["effect"] = { kind: "operation", command };
      bound.push({
        effect,
        contextDigest: approvalContextDigest(context),
        wording: approvalWording(effect, thread, checkout, context.pullRequestTarget),
      });
    }
    if (asks) {
      const scope = bound[0]?.wording.scope ?? "";
      const shown = [
        push === undefined
          ? "Open this pull request?"
          : "Push this branch and open a pull request?",
        boundApprovalDetail(
          [
            ...(namedWorktree === undefined
              ? []
              : [
                  `Branch ${head}, checked out at ${namedWorktree}${pushesDefault ? ", is the repository's default branch" : ""}`,
                ]),
            ...bound.map((entry) => `${entry.wording.message}\n${entry.wording.effectDetail}`),
            scope,
          ].join("\n\n"),
        ),
      ].join("\n");
      const summary = boundProviderSummary(shown);
      if (summary === undefined) return { status: "unavailable" };
      // The approval authorizes the full title and body, so the person must be
      // able to read all of it.
      if (summary !== shown.trim()) return { status: "too-large" };
      const outcome = await this.#askToolApproval(active, summary, undefined, signal);
      if (outcome !== "approved") return { status: outcome };
    }
    try {
      const ids = bound.map(
        (entry) =>
          store.issue({
            windowId: active.windowId,
            effect: entry.effect,
            contextDigest: entry.contextDigest,
          })?.approvalId,
      );
      if (ids.some((id) => id === undefined)) return { status: "unavailable" };
      const [first, second, third] = ids;
      const pushId = push === undefined ? undefined : first;
      const createId = push === undefined ? first : second;
      const labelsId =
        asks && commands.labels !== undefined ? (push === undefined ? second : third) : undefined;
      if (createId === undefined) return { status: "unavailable" };
      return {
        status: "approved",
        create: createId,
        ...(pushId === undefined ? {} : { push: pushId }),
        ...(labelsId === undefined ? {} : { labels: labelsId }),
      };
    } catch {
      // Host time recovery refuses to mint approvals; the change stays refused.
      return { status: "unavailable" };
    }
  }

  /**
   * The wording and binding context of one device approval. A Simulator,
   * emulator, or device effect is asked only while the turn's posture decides
   * effects by approval; a device lease is asked under every posture, Full
   * access and Plan included, and names the device and the thread exactly as
   * the desktop's lease confirmation does.
   */
  async #deviceApprovalPrompt(
    active: ActiveTurn,
    effect: CodeDeviceApprovalEffect,
  ): Promise<
    | {
        readonly context: ApprovalContext;
        readonly prompt: { readonly message: string; readonly detail: string };
      }
    | undefined
  > {
    // The turn's posture, not the stored one: a Full-access thread running an
    // approval-gated turn asks here too, and its stored policy alone refused it.
    const turnPosture = (thread: ThreadWithCheckout) => this.threadWithActiveTurnPosture(thread);
    const scope = await resolveDeviceApprovalScope(
      this.#options,
      active.windowId,
      effect.request,
      turnPosture,
    );
    if (scope === undefined) return undefined;
    const context = await approvalContext(this.#options, undefined, scope.thread, scope.checkout);
    return context === undefined
      ? undefined
      : { context, prompt: approvalPrompt(effect, scope.thread, scope.checkout, undefined) };
  }

  #trackerToolInput(active: ActiveTurn): CodeTrackerToolInput {
    return {
      windowId: active.windowId,
      thread: active.thread,
      readThread: (windowId, threadId) => this.#effectiveThread(windowId, threadId),
      ask: (summary, signal) => {
        const bounded = boundProviderSummary(summary);
        // An approval never covers text the person cannot read whole, and an
        // unproved device cannot allow a write under the host's
        // tracker account: the ask stays open for the person.
        return bounded === undefined || bounded !== summary.trim()
          ? Promise.resolve("unavailable")
          : this.#askToolApproval(active, bounded, undefined, signal, true);
      },
      // Under Strict only, as for a pull-request comment.
      readOutsideContent: () =>
        this.#options.readThreadExternalContentTaint?.(active.thread.id).externalContentIngested !==
          false && this.#strict(active.thread.id),
    };
  }

  #askToolApproval(
    active: ActiveTurn,
    summary: string,
    origin: string | undefined,
    signal?: AbortSignal,
    personOnly?: true,
  ): Promise<"approved" | "denied" | "cancelled" | "expired"> {
    // Without an offer the person cannot answer for the Project.
    return this.#askInThread(active, summary, origin, signal, undefined, personOnly).then(
      (answer) => (typeof answer === "object" ? "approved" : answer),
    );
  }

  #askInThread(
    active: ActiveTurn,
    summary: string,
    origin: string | undefined,
    signal?: AbortSignal,
    offer?: { readonly canRememberForProject: true } | { readonly session: true },
    personOnly?: true,
  ): Promise<CodeToolAskAnswer> {
    if (signal?.aborted || active.abort.signal.aborted || active.toolApprovals.size >= 4)
      return Promise.resolve("cancelled");
    const approvalId = CodeApprovalId.make(this.#options.uuid());
    // A host ask raised inside a recorded call's execution bills the person's
    // wait to that call's measured interval — timing only, so no ask changes
    // what the call's record says ran. Outside a recorded call the journaled
    // approval events bound the wait on the turn tracker instead.
    return whileApprovalWaited(
      () =>
        new Promise((resolve) => {
          const finish = (outcome: CodeToolAskAnswer) => {
            if (!active.toolApprovals.delete(String(approvalId))) return;
            active.approvalPostures.delete(String(approvalId));
            signal?.removeEventListener("abort", abort);
            active.abort.signal.removeEventListener("abort", abort);
            // An answer journals its own operation result; abandonment journals
            // nothing.
            if (outcome === "cancelled" || outcome === "expired") {
              // The ask is gone without an answer: its wait ends here, at the
              // withdraw, so calls it overlapped subtract a bounded stretch.
              active.turnTiming.approvalAnswered({
                approvalId: String(approvalId),
                occurredAt: this.#options.clock(),
              });
              this.#recordInputSettled(active, "approval", String(approvalId), "unanswered");
              this.#options.onPendingRequestWithdrawn?.();
            }
            resolve(outcome);
          };
          // No timer: the ask is a question, holding no secret and no native
          // resource, so it waits until the person answers, the call or the turn
          // stops, or the thread is archived (`withdrawThreadAsks`).
          const abort = () => finish("cancelled");
          active.toolApprovals.set(String(approvalId), {
            ...(origin === undefined ? {} : { origin }),
            ...(offer === undefined
              ? {}
              : "session" in offer
                ? { canKeepForSession: true }
                : { canRememberForProject: true }),
            ...(personOnly === undefined ? {} : { personOnly }),
            finish,
          });
          active.approvalPostures.set(String(approvalId), this.#approvalPosture(active));
          signal?.addEventListener("abort", abort, { once: true });
          active.abort.signal.addEventListener("abort", abort, { once: true });
          try {
            // The recorded call asking, when the ask rose inside one's execution:
            // its wait is billed to that call alone.
            const callingTool = executingToolCallId();
            const frame = this.#appendTurnEvent(active, {
              event: {
                kind: "approval-requested",
                approvalId,
                action: "provider-tool",
                summary,
                ...(callingTool === undefined ? {} : { toolCallId: callingTool }),
                ...(offer === undefined
                  ? {}
                  : "session" in offer
                    ? { answers: { session: "offered" as const } }
                    : { canRememberForProject: true }),
              },
            });
            active.cursor = frame.cursor;
          } catch {
            finish("cancelled");
          }
        }),
    );
  }

  #askPlanExitApproval(
    active: ActiveTurn,
    input: {
      readonly title: string;
      readonly formattedPlan: string;
      readonly planRef: RecordedThreadPlanRef;
    },
    signal?: AbortSignal,
  ): Promise<PlanApprovalOutcome> {
    if (
      signal?.aborted ||
      active.abort.signal.aborted ||
      activeTurnLevel(active, active.thread.executionPolicy) !== "plan" ||
      active.levelChanges.size >= 4
    ) {
      return Promise.resolve({ status: "cancelled" });
    }
    const approvalId = CodeApprovalId.make(this.#options.uuid());
    const change = levelChangeTarget(active.thread, "exit-plan");
    const summary =
      boundProviderSummary(`Approve plan: ${input.title}`) ??
      "Approve the proposed plan before leaving Plan.";
    return whileApprovalWaited(
      () =>
        new Promise<PlanApprovalOutcome>((resolve) => {
          const finishTool = (outcome: PlanApprovalOutcome) => {
            if (!active.levelChanges.delete(String(approvalId))) return;
            active.approvalPostures.delete(String(approvalId));
            signal?.removeEventListener("abort", abort);
            active.abort.signal.removeEventListener("abort", abort);
            if (outcome.status === "cancelled") {
              active.turnTiming.approvalAnswered({
                approvalId: String(approvalId),
                occurredAt: this.#options.clock(),
              });
              this.#recordInputSettled(active, "approval", String(approvalId), "unanswered");
              this.#options.onPendingRequestWithdrawn?.();
            }
            resolve(outcome);
          };
          const abort = () => finishTool({ status: "cancelled" });
          active.levelChanges.set(String(approvalId), {
            kind: "exit-plan",
            ...change,
            planRef: input.planRef,
            finishTool,
          });
          active.approvalPostures.set(String(approvalId), this.#approvalPosture(active));
          signal?.addEventListener("abort", abort, { once: true });
          active.abort.signal.addEventListener("abort", abort, { once: true });
          try {
            const callingTool = executingToolCallId();
            const frame = this.#appendTurnEvent(active, {
              event: {
                kind: "approval-requested",
                approvalId,
                action: "level-change",
                summary,
                ...(callingTool === undefined ? {} : { toolCallId: callingTool }),
                levelChange: {
                  to: change.to,
                  plan: this.#options.evidence.put(input.formattedPlan),
                },
                answers: { reason: true },
              },
            });
            active.cursor = frame.cursor;
          } catch {
            finishTool({ status: "cancelled" });
          }
        }),
    );
  }

  withdrawThreadAsks(threadId: string): void {
    for (const key of this.#deviceSessionAnswers.keys())
      if (key.endsWith(`:${threadId}`)) this.#deviceSessionAnswers.delete(key);
    for (const active of this.#ownership.active.values()) {
      if (String(active.thread.id) !== threadId) continue;
      for (const ask of active.toolApprovals.values()) ask.finish("cancelled");
      for (const ask of active.levelChanges.values()) {
        ask.finishTool?.({ status: "cancelled" });
      }
    }
  }

  pendingApprovalCount(): number {
    let count = 0;
    for (const active of this.#ownership.active.values()) {
      if (active.abort.signal.aborted || (active.state !== "running" && active.state !== "waiting"))
        continue;
      count += active.toolApprovals.size + active.approvals.size;
    }
    return count;
  }

  async answerApproval(input: Parameters<CodeOperationTurnPort["answerApproval"]>[0]) {
    const active = this.#owned(input.thread, input.checkoutRoot);
    const providerRequestId = active?.approvals.get(input.approvalId);
    const turnPosture =
      active === undefined ? undefined : activeTurnLevel(active, input.thread.executionPolicy);
    const toolApproval = active?.toolApprovals.get(input.approvalId);
    const levelChange = active?.levelChanges.get(input.approvalId);

    if (
      active !== undefined &&
      levelChange !== undefined &&
      (providerRequestId !== undefined || levelChange.finishTool !== undefined)
    )
      return this.#answerLevelChange(active, input, providerRequestId, levelChange);
    if (
      active !== undefined &&
      (toolApproval !== undefined || providerRequestId !== undefined) &&
      input.decision === "approved"
    ) {
      // An allow given under a wider posture must not take effect after the
      // person narrowed it, so the ask stands again under the posture the
      // thread holds now. A denial never widens and is delivered as asked.
      const current = this.#approvalPosture(active);
      if (
        approvalAnswerUnderPosture({
          approved: true,
          askedUnder: active.approvalPostures.get(input.approvalId),
          current,
        }) === "ask-again"
      ) {
        active.approvalPostures.set(input.approvalId, current);
        return turnState("failed", {
          category: "failed",
          message: APPROVAL_POSTURE_CHANGED_MESSAGE,
        });
      }
    }
    // Plan never approves. A grant persistence changed mid-turn is no reason
    // to refuse: the running turn keeps the persistence it started with, and an
    // app-managed ask remembers nothing, so its allow covers this one call.
    const refusedInPlan = turnState("failed", {
      category: "failed",
      message: APPROVAL_REFUSED_IN_PLAN_MESSAGE,
    });
    if (active !== undefined && toolApproval !== undefined) {
      if (input.decision === "approved" && turnPosture === "plan") return refusedInPlan;
      // An unproved device acts as an agent, so it cannot allow what
      // only the person may; the ask stays open for the person.
      if (
        input.decision === "approved" &&
        toolApproval.personOnly === true &&
        (input.windowId === undefined || this.#options.actsAsPerson?.(input.windowId) !== true)
      ) {
        return turnState("failed", {
          category: "failed",
          message:
            "Only you, from the Octant window on this computer or a device you paired at Full access, can allow this.",
        });
      }
      // The person's wait ends at the accepted answer, before the call it
      // held is released to act on it. This tracker note is ephemeral; the
      // journaled row below is the delivery receipt.
      active.turnTiming.approvalAnswered({
        approvalId: input.approvalId,
        occurredAt: this.#options.clock(),
      });
      // "Remember for this Project" stands only on an ask that offered it.
      const rememberedBy =
        toolApproval.canRememberForProject === true ? input.rememberedForProjectBy : undefined;
      // So does Allow for this session. This ask is Octant's own, not the
      // provider's, so whether the provider keeps answers does not decide it.
      const kept =
        input.decision === "approved" &&
        input.keepForSession === true &&
        toolApproval.canKeepForSession === true;
      toolApproval.finish(
        input.decision !== "approved"
          ? "denied"
          : kept
            ? { kind: "kept-for-session", windowId: input.windowId }
            : rememberedBy === undefined
              ? "approved"
              : { kind: "remembered-for-project", approver: rememberedBy },
      );
      this.#recordApprovalAnswered(active, input, input.decision, undefined, kept);
      return answeredTurnState(active.state);
    }
    if (active === undefined || providerRequestId === undefined)
      return this.#settleDeadTurnRequest(input.thread, "approval", String(input.approvalId));
    if (active.providerSession === undefined)
      return turnState("failed", { category: "failed", message: APPROVAL_SESSION_GONE_MESSAGE });
    if (input.decision === "approved" && turnPosture === "plan") return refusedInPlan;
    const connection = active.providerSession.connection;
    // The provider session was opened with the persistence the turn started
    // with. After the person changed it, an allow is delivered for this one
    // call, so nothing is remembered beyond what either setting allows. An
    // allow is kept for the session only when the answerer chose Allow for
    // this session on an ask that offered it, while the thread keeps answers
    // for its session; every other allow names one call, so neither host
    // default makes the runtime remember what the person did not choose.
    const sessionChanged =
      active.thread.permissionPersistence !== "current-session" ||
      active.thread.permissionPersistence !== input.thread.permissionPersistence;
    const kept =
      input.decision === "approved" &&
      input.keepForSession === true &&
      active.sessionOffers.has(input.approvalId) &&
      !sessionChanged;
    const once = !kept && (input.decision === "approved" || sessionChanged);
    const askedUnder = active.approvalPostures.get(input.approvalId);
    // The person's reason goes with a denial of the runtime's own ask; an
    // allow carries none.
    const reason = input.decision === "denied" ? input.reason : undefined;
    active.approvals.delete(input.approvalId);
    active.approvalPostures.delete(input.approvalId);
    const reopenRequest = active.requestWait.settle(providerRequestId);
    const delivery = Effect.runPromise(
      Effect.suspend(() => {
        // The person's wait ends at the accepted answer, not whenever the
        // provider finishes taking it. This tracker note is ephemeral; the
        // `approval-answered` row journaled after delivery is the receipt.
        active.turnTiming.approvalAnswered({
          approvalId: input.approvalId,
          occurredAt: this.#options.clock(),
        });
        return connection.answerApproval({
          sessionId: active.sessionId as never,
          requestId: providerRequestId,
          approved: input.decision === "approved",
          ...(once
            ? { scope: "once" as const }
            : kept
              ? { persistence: "current-session" as const }
              : {}),
          ...(reason === undefined ? {} : { reason }),
        });
      }).pipe(
        Effect.map((answered) => ({
          refused: undefined,
          reasonDelivered: answered?.reasonDelivered === true,
        })),
        Effect.catchIf(
          (failure) => failure.category === "unsupported",
          (failure) => Effect.succeed({ refused: failure, reasonDelivered: false }),
        ),
      ),
    );
    let delivered: Awaited<typeof delivery>;
    try {
      delivered = await delivery;
    } catch (error) {
      // The approval already left the turn's open asks, so it cannot be
      // answered again; it is settled here rather than left waiting until the
      // turn ends.
      this.#recordInputSettled(active, "approval", input.approvalId, "undelivered");
      throw error;
    }
    const { refused } = delivered;
    // A runtime that cannot take the answer as asked (an agent offering only
    // an allow that would outlast a one-call approval) heard nothing and still
    // waits, so the ask stays open for a denial and nothing is journaled.
    if (refused !== undefined) {
      active.approvals.set(input.approvalId, providerRequestId);
      reopenRequest();
      if (askedUnder !== undefined) active.approvalPostures.set(input.approvalId, askedUnder);
      // The person is waiting again, so the time from their refused answer
      // until their next one is their wait, not the call's run time.
      active.turnTiming.approvalReopened({ approvalId: input.approvalId });
      return turnState("failed", { category: "failed", message: refused.message });
    }
    active.sessionOffers.delete(input.approvalId);
    this.#recordApprovalAnswered(active, input, input.decision, undefined, kept);
    if (reason !== undefined && delivered.reasonDelivered)
      this.#recordDeclineReason(active, input, reason);
    // A denial goes back to the model, which adjusts, as on the provider's
    // own: no count of denials ends the turn (Architecture: "Octant adds no
    // restrictions of its own unless Strict is on", in Strict too).
    return {
      ...answeredTurnState(active.state),
      ...(reason === undefined
        ? {}
        : { declineReason: delivered.reasonDelivered ? "delivered" : "not-delivered" }),
    };
  }

  /**
   * The runtime took the person's reason with its denial: it is shown as their
   * message on the asking turn, as a message steered into it is. The reason
   * travels with the answer, not through the queue, so it is never marked as
   * typed and a paired device's reason is shown too.
   */
  #recordDeclineReason(
    active: ActiveTurn,
    answer: Pick<Parameters<CodeOperationTurnPort["answerApproval"]>[0], "answeredAs">,
    reason: string,
  ): void {
    try {
      this.#options.recordDeclineReason?.({
        threadId: String(active.thread.id),
        turnKey: String(active.operationId),
        messageId: this.#options.uuid(),
        body: reason,
        ...(answer.answeredAs === undefined || answer.answeredAs === "host"
          ? {}
          : { actor: answer.answeredAs.actor }),
      });
    } catch {
      // The agent already has the reason; the transcript misses one line.
    }
  }

  /**
   * Journals that a person's answer reached the asker, on the turn that asked.
   * A re-read of the turn's stream otherwise offers the ask again, and its
   * Approve is refused because nothing waits for it. The answer was already
   * delivered, so a journal that refuses the row leaves the result as it is.
   * The row names whoever answered, which need not be whoever started the turn.
   */
  #recordApprovalAnswered(
    active: ActiveTurn,
    answer: Pick<
      Parameters<CodeOperationTurnPort["answerApproval"]>[0],
      "approvalId" | "answeredAs"
    >,
    decision: "approved" | "denied",
    levelChangeApplied?: "in-place" | "next-turn",
    kept?: boolean,
  ): void {
    // The turn's end already settled every ask it still held, so an answer
    // that lands after it would settle the same ask twice.
    if (active.closed) return;
    try {
      const frame = this.#appendTurnEvent(active, {
        event: {
          kind: "approval-answered",
          approvalId: CodeApprovalId.make(answer.approvalId),
          decision,
          ...(levelChangeApplied === undefined ? {} : { levelChangeApplied }),
          ...(kept === true ? { kept: "session" as const } : {}),
        },
        journaledAs: answer.answeredAs,
      });
      active.cursor = frame.cursor;
    } catch {
      // The provider already has the answer; the stream keeps the ask.
    }
  }

  /**
   * The person answered the agent's ask to plan first or to leave Plan. An
   * approval journals the level change as the person's own, through the
   * thread's ordinary access command. Entering Plan applies inside the turn
   * where the driver can hold its session to Plan; otherwise the turn ends,
   * because the session's tool set and sandbox are the old level's, and the
   * new level applies from the next turn's session. The runtime never
   * switches its own mode unasked.
   */
  async #answerLevelChange(
    active: ActiveTurn,
    input: Parameters<CodeOperationTurnPort["answerApproval"]>[0],
    providerRequestId: string | undefined,
    asked: {
      readonly kind: "enter-plan" | "exit-plan";
      readonly planRef?: RecordedThreadPlanRef;
      readonly finishTool?: (outcome: PlanApprovalOutcome) => void;
    },
  ) {
    const session = active.providerSession;
    const connection = session?.connection;
    if (
      asked.finishTool === undefined &&
      (connection === undefined || providerRequestId === undefined)
    )
      return turnState("failed");
    // Only the host's own person may approve a level change out of Plan; an
    // unproved device cannot widen the thread's access, so the card
    // stays open for the person.
    if (
      input.decision === "approved" &&
      this.#options.actsAsPerson !== undefined &&
      (input.windowId === undefined || this.#options.actsAsPerson(input.windowId) !== true)
    ) {
      return turnState("failed", {
        category: "failed",
        message:
          "Only you, from the Octant window on this computer or a device you paired at Full access, can allow this.",
      });
    }
    const answerProvider = (approved: boolean, reason?: string) => {
      if (connection === undefined || providerRequestId === undefined) {
        return Promise.resolve({ reasonDelivered: false });
      }
      active.requestWait.settle(providerRequestId);
      return Effect.runPromise(
        connection
          .answerApproval({
            sessionId: active.sessionId as never,
            requestId: providerRequestId,
            approved,
            scope: "once",
            ...(reason === undefined ? {} : { reason }),
          })
          .pipe(
            Effect.map((answered) => ({ reasonDelivered: answered?.reasonDelivered === true })),
            Effect.catch(() => Effect.succeed({ reasonDelivered: false })),
          ),
      );
    };
    const trimmedReason = input.reason?.trim();
    const reason =
      input.decision === "denied" && trimmedReason !== undefined && trimmedReason.length > 0
        ? trimmedReason
        : undefined;
    if (input.decision === "denied") {
      active.turnTiming.approvalAnswered({
        approvalId: input.approvalId,
        occurredAt: this.#options.clock(),
      });
      if (asked.finishTool !== undefined) {
        asked.finishTool(
          reason === undefined
            ? { status: "declined" }
            : { status: "changes-requested", feedback: reason },
        );
        this.#recordApprovalAnswered(active, input, "denied");
        if (reason !== undefined) {
          this.#recordDeclineReason(active, input, reason);
          return { ...answeredTurnState(active.state), declineReason: "delivered" as const };
        }
        return answeredTurnState(active.state);
      }
      active.approvals.delete(input.approvalId);
      active.approvalPostures.delete(input.approvalId);
      active.levelChanges.delete(input.approvalId);
      const delivered = await answerProvider(false, reason);
      this.#recordApprovalAnswered(active, input, "denied");
      if (reason !== undefined && delivered.reasonDelivered) {
        this.#recordDeclineReason(active, input, reason);
      }
      return {
        ...answeredTurnState(active.state),
        ...(reason === undefined
          ? {}
          : {
              declineReason: delivered.reasonDelivered
                ? ("delivered" as const)
                : ("not-delivered" as const),
            }),
      };
    }
    if (
      asked.kind === "exit-plan" &&
      asked.planRef !== undefined &&
      this.#options.planService !== undefined
    ) {
      const currentCheck = isRecordedThreadPlanCurrent(this.#options.planService, asked.planRef);
      if (currentCheck.status === "refused") {
        if (asked.finishTool !== undefined) {
          asked.finishTool({ status: "unavailable", message: currentCheck.message });
        } else {
          active.approvals.delete(input.approvalId);
          active.approvalPostures.delete(input.approvalId);
          active.levelChanges.delete(input.approvalId);
          await answerProvider(false);
        }
        this.#recordApprovalAnswered(active, input, "denied");
        return turnState("failed", { category: "failed", message: currentCheck.message });
      }
    }
    // Worked out from the thread as it is now, not as the turn found it: a
    // person who lowered the level while the ask was open gets the plan's
    // return at that lower level, never the wider one the turn started at.
    const change = levelChangeTarget(input.thread, asked.kind);
    const changed =
      input.windowId === undefined
        ? false
        : await (
            this.#options.changeThreadLevel?.({
              windowId: input.windowId,
              threadId: active.thread.id,
              executionPolicy: change.to,
              ...(change.planReturnPolicy === undefined
                ? {}
                : { planReturnPolicy: change.planReturnPolicy }),
            }) ?? Promise.resolve(false)
          ).catch(() => false);
    if (!changed) {
      if (asked.finishTool !== undefined) {
        asked.finishTool({ status: "declined" });
      } else {
        active.approvals.delete(input.approvalId);
        active.approvalPostures.delete(input.approvalId);
        active.levelChanges.delete(input.approvalId);
        await answerProvider(false);
      }
      // The agent heard a denial, so the ask is settled as one.
      this.#recordApprovalAnswered(active, input, "denied");
      return turnState("failed", {
        category: "failed",
        message: "The thread's level could not be changed. Change it from the level menu.",
      });
    }
    if (
      asked.kind === "exit-plan" &&
      asked.planRef !== undefined &&
      this.#options.planService !== undefined
    ) {
      await approveRecordedThreadPlan(this.#options.planService, asked.planRef);
    }
    // Entering Plan narrows what the session may do, so a driver whose gate
    // can hold the running session to Plan applies it there and the turn goes
    // on; before the agent hears the answer, so it never acts as approved at
    // the old level. Leaving Plan, or a driver without that change, ends the
    // turn and the next one launches at the new level. The turn's own
    // ceiling narrows to Plan first, so nothing the host runs for it, and no
    // level raised again while it runs, acts above Plan for the rest of it.
    if (change.to === "plan") active.thread = { ...active.thread, executionPolicy: "plan" };
    const inPlace =
      change.to === "plan" &&
      connection?.changeLevelInPlace !== undefined &&
      (active.state === "running" || active.state === "waiting") &&
      (
        await Effect.runPromise(
          connection.changeLevelInPlace({
            sessionId: active.sessionId as never,
            change: "enter-plan",
          }),
        )
      ).status === "applied";
    active.turnTiming.approvalAnswered({
      approvalId: input.approvalId,
      occurredAt: this.#options.clock(),
    });
    if (asked.finishTool !== undefined) {
      asked.finishTool({ status: "approved", nextLevel: change.to });
    } else {
      active.approvals.delete(input.approvalId);
      active.approvalPostures.delete(input.approvalId);
      active.levelChanges.delete(input.approvalId);
      await answerProvider(true);
    }
    this.#recordApprovalAnswered(active, input, "approved", inPlace ? "in-place" : "next-turn");
    if (inPlace) {
      this.#revokeBrowserGrants(active);
      return answeredTurnState(active.state);
    }
    if (active.state !== "running" && active.state !== "waiting")
      return answeredTurnState(active.state);
    const lostText = this.#flushBeforeStop(active);
    const ended =
      change.to === "plan" ? TURN_ENDED_FOR_LEVEL.enterPlan : TURN_ENDED_FOR_LEVEL.leavePlan;
    active.interruptMessage = lostText === undefined ? ended : `${ended} ${lostText}`;
    if (change.to !== "plan") {
      active.planApproved = true;
      active.planApprovedFrom =
        input.windowId === undefined || isRoutineHostScope(input.windowId)
          ? this.#scopeOriginNow(active)
          : this.#options.coordinatorScopeOriginOf?.(input.windowId);
    }
    active.state = "interrupted";
    this.#revokeBrowserGrants(active);
    this.#persistRuntimeWork(active, "interrupted");
    active.abort.abort();
    if (session !== undefined) await Effect.runPromise(session.interrupt);
    return turnState("interrupted");
  }

  /**
   * A restart leaves a journaled approval or question parked: the provider
   * session that would consume its answer died with the process, so the answer
   * can never be delivered. The attempt settles interrupted — naming the
   * outcome — instead of holding an undeliverable card forever, and the turn
   * stays retryable. The live turn's own stream is excluded so an answer that
   * misses the in-memory map cannot interrupt work that is actually running.
   */
  #settleDeadTurnRequest(
    thread: ThreadWithCheckout,
    kind: "approval" | "input",
    requestId: string,
  ): ReturnType<typeof turnState> {
    // Every refusal here names its reason: a bare failure reads in the
    // renderer as "the turn changed", which said nothing about why.
    const notWaiting = turnState("failed", {
      category: "failed",
      message: kind === "approval" ? APPROVAL_NOT_WAITING_MESSAGE : QUESTION_NOT_WAITING_MESSAGE,
    });
    const history = this.#events.historyForThread(thread.id);
    const liveOperationId = this.#ownership.active.get(String(thread.id))?.operationId;
    if (history.status !== "ok") {
      // Too long to read whole: only the newest turn can still be waiting.
      const latest = this.#latestCutOffTurn(thread.id, liveOperationId);
      const owns = latest?.asks.some(
        (open) =>
          open.ask === (kind === "approval" ? "approval" : "question") &&
          open.requestId === requestId,
      );
      if (latest === undefined || owns !== true) return notWaiting;
      return this.#interruptOwner(thread.id, latest, DEAD_TURN_FAILURE) !== "unrecorded"
        ? turnState("interrupted", DEAD_TURN_FAILURE)
        : notWaiting;
    }
    let owner:
      | {
          readonly operationId: CodeOperationId;
          cursor: number;
          unsettled: boolean;
        }
      | undefined;
    for (const frame of history.frames) {
      const event = frame.event;
      if (String(frame.operationId) === String(liveOperationId)) continue;
      const ownsRequest =
        (kind === "approval" &&
          event.kind === "approval-requested" &&
          String(event.approvalId) === requestId) ||
        (kind === "input" &&
          event.kind === "input-requested" &&
          String(event.requestId) === requestId);
      if (ownsRequest) {
        owner = { operationId: frame.operationId, cursor: frame.cursor, unsettled: true };
        continue;
      }
      if (owner === undefined || String(frame.operationId) !== String(owner.operationId)) continue;
      owner.cursor = frame.cursor;
      if (event.kind === "operation-state") {
        owner.unsettled = readsCutOff(event);
      } else if (event.kind === "operation-result" && event.result.kind === "provider-turn-state") {
        owner.unsettled = readsCutOff(event.result);
      }
    }
    if (owner === undefined || !owner.unsettled) return notWaiting;
    return this.#interruptOwner(thread.id, owner, DEAD_TURN_FAILURE) !== "unrecorded"
      ? turnState("interrupted", DEAD_TURN_FAILURE)
      : notWaiting;
  }

  /**
   * The thread's newest turn, when it is not live and its journal still
   * reads it running or waiting. Read from that turn's own rows, for a thread
   * too long for its whole history to be read.
   */
  #latestCutOffTurn(
    threadId: ThreadId,
    liveOperationId: CodeOperationId | undefined,
  ): (OperationAsks & { readonly operationId: CodeOperationId }) | undefined {
    const operationId = this.#events.latestTurnOperation?.(threadId);
    if (operationId === undefined || String(operationId) === String(liveOperationId)) {
      return undefined;
    }
    const turn = this.#operationAsks(threadId, operationId);
    return turn === undefined || !turn.unsettled ? undefined : { ...turn, operationId };
  }

  /**
   * A host restart ends the turn it cut off, but the journal keeps reading it
   * running or waiting: only a provider turn can outlive the process as a
   * wait, and nothing can resume this one. Once the harness has given up on
   * it, the transcript says so too. A turn that is live now is never touched,
   * one still preparing to start included. A turn stopped at a usage limit
   * already ended and keeps its wait, so a resume at reset can still find it.
   * A turn a host caller owns (a workflow step's) is left to that owner, which
   * settles it alone by its id, whoever sweeps the thread.
   */
  settleCutOffTurns(threadIdInput: string): void {
    const threadId = decodeThreadId(threadIdInput);
    const history = this.#events.historyForThread(threadId);
    const liveOperationId = this.#ownership.active.get(threadIdInput)?.operationId;
    if (history.status !== "ok") {
      const latest = this.#latestCutOffTurn(threadId, liveOperationId);
      if (
        latest !== undefined &&
        !this.#ownership.liveInThread(threadId, latest.operationId) &&
        !this.#ownedElsewhere(threadId, latest.operationId)
      )
        this.#interruptOwner(threadId, latest, RESTART_FAILURE);
      return;
    }
    const turns = new Map<
      string,
      { operationId: CodeOperationId; cursor: number; unsettled: boolean }
    >();
    for (const frame of history.frames) {
      const key = String(frame.operationId);
      if (this.#ownership.liveInThread(threadId, frame.operationId)) continue;
      const event = frame.event;
      if (event.kind === "conversation-turn-started") {
        turns.set(key, { operationId: frame.operationId, cursor: frame.cursor, unsettled: true });
        continue;
      }
      const turn = turns.get(key);
      if (turn === undefined) continue;
      turn.cursor = frame.cursor;
      if (event.kind === "operation-state") {
        turn.unsettled = readsCutOff(event);
      } else if (event.kind === "operation-result" && event.result.kind === "provider-turn-state") {
        turn.unsettled = readsCutOff(event.result);
      }
    }
    for (const turn of turns.values()) {
      if (!turn.unsettled || this.#ownedElsewhere(threadId, turn.operationId)) continue;
      this.#interruptOwner(threadId, turn, RESTART_FAILURE);
    }
  }

  /**
   * Whether a host caller owns the operation, so only it settles the turn. A
   * read that fails counts as owned: interrupting a turn its owner still
   * reads would end the owner's step under it, while a turn left alone is
   * settled by the owner or the next sweep.
   */
  #ownedElsewhere(threadId: ThreadId, operationId: CodeOperationId): boolean {
    try {
      return (
        this.#options.operationOwnership?.({
          threadId: String(threadId),
          operationId: String(operationId),
        }) === "owned"
      );
    } catch {
      return true;
    }
  }

  /**
   * Settles one operation a host restart cut off, for the host caller that
   * owns it, reading and writing that operation's rows alone: the thread's
   * other turns and their asks stay exactly as they are. What already reads
   * as ended (a terminal record, a usage-limit stop, a turn that ended asking
   * the person, an earlier settlement) is never written again, and a stop
   * marker or usage limit is never removed. A call repeated after a failed
   * append finishes the asks the first one left open.
   */
  settleCutOffOperation(
    threadIdInput: string,
    operationIdInput: string,
    options: { readonly agentGone?: boolean } = {},
  ): CodeCutOffOperationSettlement {
    let threadId: ThreadId;
    let operationId: CodeOperationId;
    try {
      threadId = decodeThreadId(threadIdInput);
      operationId = decodeCodeOperationId(operationIdInput);
    } catch {
      return { status: "read-failed" };
    }
    if (this.#ownership.operationLive(operationIdInput)) return { status: "live" };
    const turn = this.#operationAsks(threadId, operationId);
    if (turn === undefined) return { status: "read-failed" };
    const last = turn.last;
    if (last !== undefined && last.state !== "running" && last.state !== "waiting") {
      // An earlier settlement whose ask appends failed: only its asks remain.
      if (
        last.state === "interrupted" &&
        last.failure?.cause === "restart" &&
        turn.asks.length > 0
      ) {
        return this.#settleOpenAsks(threadId, operationId, turn.cursor, turn.asks) === undefined
          ? { status: "append-failed" }
          : { status: "settled" };
      }
      return { status: "ended" };
    }
    if (
      last?.state === "waiting" &&
      (last.failure?.usageLimit !== undefined || turn.asks.length > 0)
    )
      return { status: "ended" };
    const ownedElsewhere = this.#ownedElsewhere(threadId, operationId);
    if (!turn.launched) {
      // Never sent to its provider. A person's Stop that came first keeps
      // reading as theirs: the end is the one a stopped start records.
      try {
        this.#events.append({
          threadId,
          operationId,
          expectedCursor: turn.cursor,
          event: {
            kind: "operation-result",
            result: turn.stopMarked
              ? { kind: "provider-turn-state", operationId, state: "interrupted" }
              : {
                  kind: "provider-turn-state",
                  operationId,
                  state: "failed",
                  failure: ownedElsewhere
                    ? WORKFLOW_RESTART_UNLAUNCHED_FAILURE
                    : RESTART_UNLAUNCHED_FAILURE,
                },
          },
          journaledAs: "host",
        });
      } catch {
        return { status: "append-failed" };
      }
      this.#observeRuntimeWorkOutcome(
        this.#runtimeWork.settleOrphaned({
          id: operationId,
          threadId,
          kind: "provider-turn",
          state: turn.stopMarked ? "interrupted" : "failed",
        }),
      );
      return { status: "unlaunched" };
    }
    const owner = { operationId, cursor: turn.cursor };
    const settled =
      options.agentGone === true
        ? this.#interruptOwner(threadId, owner, AGENT_GONE_FAILURE, "failed")
        : this.#interruptOwner(
            threadId,
            owner,
            ownedElsewhere ? WORKFLOW_RESTART_FAILURE : RESTART_FAILURE,
          );
    return settled === "interrupted" ? { status: "settled" } : { status: "append-failed" };
  }

  /**
   * The asks an operation's own rows raised and nothing settled (provider
   * questions, as a harness question is settled by the harness's own row, and
   * approvals), its last cursor, and whether it still reads running or
   * waiting. Read from the operation alone, so a thread too long for its whole
   * history to be read still finds them. Undefined when the rows cannot be
   * read.
   */
  #operationAsks(threadId: ThreadId, operationId: CodeOperationId): OperationAsks | undefined {
    const questions = new Set<string>();
    const approvals = new Set<string>();
    let cursor = 0;
    let unsettled = true;
    let launched = false;
    let stopMarked = false;
    let last: OperationAsks["last"];
    let afterCursor = 0;
    for (;;) {
      let replay: ReturnType<CodeOperationEventStore["replay"]>;
      try {
        replay = this.#events.replay({
          threadId,
          operationId,
          afterCursor,
          limit: MAX_CODE_OPERATION_REPLAY_LIMIT,
        });
      } catch {
        // A journal that has already closed, as at shutdown, reads as
        // unreadable rows: the turn's end must still release the thread.
        return undefined;
      }
      if (replay.status !== "ok") return undefined;
      for (const frame of replay.frames) {
        cursor = frame.cursor;
        const event = frame.event;
        if (event.kind === "input-requested" && event.harness !== true) {
          questions.add(event.requestId);
        } else if (event.kind === "approval-requested") {
          approvals.add(String(event.approvalId));
        } else if (event.kind === "approval-answered" || event.kind === "owner-approval-settled") {
          approvals.delete(String(event.approvalId));
        } else if (event.kind === "input-settled") {
          (event.ask === "approval" ? approvals : questions).delete(event.requestId);
        } else if (event.kind === "operation-state") {
          unsettled = readsCutOff(event);
          last = { state: event.state, failure: event.failure };
          if (event.state === "running") launched = true;
        } else if (
          event.kind === "operation-result" &&
          event.result.kind === "provider-turn-state"
        ) {
          unsettled = readsCutOff(event.result);
          last = { state: event.result.state, failure: event.result.failure };
          if (event.result.state === "running") launched = true;
        } else if (event.kind === "operation-result" && event.result.kind === "operation-failed") {
          last = { state: "refused", failure: event.result.failure };
        } else if (event.kind === "conversation-turn-stop-requested") {
          stopMarked = true;
        }
      }
      const lastFrame = replay.frames.at(-1);
      if (lastFrame === undefined || replay.frames.length < MAX_CODE_OPERATION_REPLAY_LIMIT) break;
      afterCursor = lastFrame.cursor;
    }
    return {
      cursor,
      unsettled,
      launched,
      stopMarked,
      last,
      asks: [
        ...[...questions].map((requestId) => ({ ask: "question" as const, requestId })),
        ...[...approvals].map((requestId) => ({ ask: "approval" as const, requestId })),
      ],
    };
  }

  /**
   * Journals the turn interrupted (or failed, when its agent had already gone)
   * with the reason and closes its runtime work record. `unrecorded`: the
   * interruption itself was refused, so nothing changed. `asks-open`: the turn reads interrupted, but an ask it held could
   * not be settled.
   */
  #interruptOwner(
    threadId: ThreadId,
    owner: { readonly operationId: CodeOperationId; readonly cursor: number },
    failure: { readonly category: "failed"; readonly message: string },
    state: "interrupted" | "failed" = "interrupted",
  ): "interrupted" | "asks-open" | "unrecorded" {
    const open = this.#operationAsks(threadId, owner.operationId)?.asks ?? [];
    let cursor: number;
    try {
      cursor = this.#events.append({
        threadId,
        operationId: owner.operationId,
        expectedCursor: owner.cursor,
        event: { kind: "operation-state", state, failure },
        // The restart, not the turn's starter, ended it.
        journaledAs: "host",
      }).cursor;
    } catch {
      return "unrecorded";
    }
    const settled = this.#settleOpenAsks(threadId, owner.operationId, cursor, open);
    this.#observeRuntimeWorkOutcome(
      this.#runtimeWork.settleOrphaned({
        id: owner.operationId,
        threadId,
        kind: "provider-turn",
        state,
      }),
    );
    return settled === undefined ? "asks-open" : "interrupted";
  }

  /**
   * Settles the asks an ended turn still held, which can no longer be
   * answered. Answers the last cursor, or undefined at the first append the
   * journal refuses.
   */
  #settleOpenAsks(
    threadId: ThreadId,
    operationId: CodeOperationId,
    afterCursor: number,
    open: OperationAsks["asks"],
  ): number | undefined {
    let cursor = afterCursor;
    for (const { ask, requestId } of open) {
      try {
        cursor = this.#events.append({
          threadId,
          operationId,
          expectedCursor: cursor,
          event: { kind: "input-settled", ask, requestId, resolution: "interrupted" },
          journaledAs: "host",
        }).cursor;
      } catch {
        return undefined;
      }
    }
    return cursor;
  }

  /**
   * Journals that someone asked to stop this turn, so the `interrupted` that
   * follows reads as a cancellation and not a cut-off. A lost marker must never
   * hold back the Stop itself.
   */
  #journalTurnStopRequested(
    active: ActiveTurn,
    requestedBy: CodeStopRequester | undefined,
    requestedAs: CodeOperationEventAuthor | undefined,
  ): void {
    if (requestedBy === undefined) return;
    active.stopRequested = true;
    try {
      const frame = this.#appendTurnEvent(active, {
        event: { kind: "conversation-turn-stop-requested" },
        journaledAs: requestedAs,
      });
      active.cursor = frame.cursor;
    } catch {
      // Best effort only: the Stop still proceeds.
    }
  }

  async forceStop(input: {
    readonly thread: ThreadWithCheckout;
    readonly checkoutRoot: string;
    readonly turnOperationId: CodeOperationId;
    readonly stopRequestedBy?: CodeStopRequester;
    readonly stopRequestedAs?: CodeOperationEventAuthor;
  }) {
    const active = this.#owned(input.thread, input.checkoutRoot);
    if (
      active === undefined ||
      String(active.operationId) !== String(input.turnOperationId) ||
      !active.abort.signal.aborted ||
      active.providerSession?.settling === true ||
      active.providerSession?.connection.forceStop === undefined
    )
      return turnState("failed", {
        category: "failed",
        message:
          "Only this host's exact stopped attempt on a supported runtime can be force-stopped.",
      });
    this.#journalTurnStopRequested(active, input.stopRequestedBy, input.stopRequestedAs);
    const connection = active.providerSession.connection;
    const kill = connection.forceStop;
    if (kill === undefined) return turnState("failed");
    try {
      await Effect.runPromise(kill(decodeProviderSessionId(active.sessionId)));
    } catch {
      return turnState("failed", {
        category: "failed",
        message: "The owned runtime process could not be force-stopped.",
      });
    }
    if (this.#owned(input.thread, input.checkoutRoot) !== active) return turnState("interrupted");
    const lostText = this.#flushBeforeStop(active);
    const forcedMessage =
      input.stopRequestedBy === "person" ? THREAD_STOP_MESSAGES.forced : STOPPED_BY_ANOTHER;
    active.interruptMessage =
      lostText === undefined ? forcedMessage : `${forcedMessage} ${lostText}`;
    active.state = "interrupted";
    this.#persistRuntimeWork(active, "interrupted");
    return turnState("interrupted");
  }

  async cancel(input: Parameters<CodeOperationTurnPort["cancel"]>[0]) {
    const active = this.#owned(input.thread, input.checkoutRoot);
    if (active === undefined) {
      // No turn runs, but the session the last one left with background
      // work may: Stop ends it and every task in it.
      if (
        input.turnOperationId === undefined &&
        (await this.#options.outlivingSessions?.stopThread(checkoutSessionKey(input.thread.id))) ===
          true
      )
        return turnState("interrupted");
      return turnState("failed");
    }
    if (
      input.turnOperationId !== undefined &&
      String(active.operationId) !== String(input.turnOperationId)
    )
      return turnState("failed", {
        category: "failed",
        message: "That turn has already ended, so Stop left the turn running now alone.",
      });
    if (active.providerSession?.settling === true) {
      return turnState("failed", {
        category: "failed",
        message: "That turn has already ended.",
      });
    }
    this.#journalTurnStopRequested(active, input.stopRequestedBy, input.stopRequestedAs);
    // The runner's own sentence for a cancelled turn is the person's Stop.
    if (input.stopRequestedBy !== "person") active.interruptMessage ??= STOPPED_BY_ANOTHER;
    const lostText = this.#flushBeforeStop(active);
    if (lostText !== undefined) {
      active.interruptMessage =
        active.interruptMessage === undefined ? lostText : `${active.interruptMessage} ${lostText}`;
    }
    active.state = "interrupted";
    active.reviewCapture?.cancelPending();
    this.#revokeBrowserGrants(active);
    this.#persistRuntimeWork(active, "interrupted");
    active.abort.abort();
    const session = active.providerSession;
    if (session !== undefined) {
      const confirmed = await settlesWithin(
        Effect.runPromise(session.interrupt),
        this.#options.stopConfirmationMs ?? STOP_CONFIRMATION_MS,
      );
      // A Stop is only a request, and the caller hears back within the bound.
      // The turn stays live and holds the thread until the runtime itself
      // reports how it ended: recording it interrupted here while a runtime
      // that shares its process kept working let a late completion land on a
      // turn that already read as ended, and freed the thread under work
      // that was still running. A runtime that owns its process can also be
      // ended by Force stop.
      if (!confirmed) {
        return {
          ...turnState("interrupted", {
            category: "failed",
            message:
              session.connection.forceStop === undefined
                ? STOP_UNCONFIRMED_MESSAGE
                : `${STOP_UNCONFIRMED_MESSAGE} Force stop can end it.`,
          }),
          stoppedOperationId: active.operationId,
        };
      }
    }
    return { ...turnState("interrupted"), stoppedOperationId: active.operationId };
  }

  async closeAll(): Promise<void> {
    const activeTurns = this.#ownership.detachAll();
    await Promise.all(
      activeTurns.map(async (active) => {
        active.reviewCapture?.close();
        // Shutdown loses only the open burst, as a crash would. The turn's
        // record stays running, also as a crash leaves it, so the next start
        // finds it cut off by the restart and continues it: a reboot quits
        // Octant cleanly, and its turns are owed the same continuation.
        this.#flushBeforeStop(active);
        active.closed = true;
        active.shutDown = true;
        if (active.state === "running" || active.state === "waiting")
          active.cutOffByShutdown = true;
        active.state = "interrupted";
        // Settling the spend writes to the journal. A journal that refuses
        // that write at shutdown (one already closing, or a full disk) must
        // not leave this provider session or the terminals running: the
        // throw used to end the close before either was stopped.
        try {
          this.settleSpendReservation(active.operationId);
        } catch {
          // The turn's spend record is lost, as a crash would lose it; the
          // turn's operation record is left as a crash leaves it.
        }
        active.abort.abort();
        const session = active.providerSession;
        if (session === undefined) return;
        await Effect.runPromise(session.interrupt);
        await Effect.runPromise(session.stop.pipe(Effect.ignore));
      }),
    );
  }

  /** Whether the thread's checkout is a remote root, which no local path resolves. */
  #isRemoteThread(thread: ThreadWithCheckout): boolean {
    return this.#options.persistence.readCodeCheckout(thread.checkoutId)?.kind === "remote-root";
  }

  #appManagedTools(active: ActiveTurn): AppManagedToolSet | undefined {
    // Windows Strict phase 1 withholds Octant-operated host tools (file reads/
    // writes, thread terminals, checks, language/debug, browser/device/host
    // tools) from advertised capabilities so the confined runtime uses only its
    // own in-container tools.
    if (
      (this.#options.platform ?? process.platform) === "win32" &&
      this.#strict(active.thread.id)
    ) {
      return undefined;
    }
    const isAdmittedCoordinatorHostTurn = (thread: ThreadWithCheckout = active.thread) =>
      active.coordinatorHostTurn === true &&
      active.routineRun === undefined &&
      isCoordinatorHostTurn(active.windowId, thread);
    if (active.serverTools !== undefined || active.serverPlacement !== undefined) {
      // The server tools, the few sets that touch only this host's records,
      // and the connectors reached over an address the turn was resolved
      // with: every other set reads or acts on a folder or a device of this
      // host. The runner closes them when the turn ends. A runtime on the
      // server brings its own tools there, so only the latter two join it.
      const tools = combineAppManagedToolSets(
        active.serverTools,
        active.extensionTools,
        this.#options.serverTurnTools?.({
          windowId: active.windowId,
          thread: active.thread,
          readThread: () => this.#effectiveThread(active.windowId, active.thread.id),
          ...(active.routineRun === undefined ? {} : { routineRun: active.routineRun }),
          ...(isAdmittedCoordinatorHostTurn() ? { coordinatorHostTurn: true as const } : {}),
          askPerson: (summary, signal, options) => {
            const bounded = boundProviderSummary(summary);
            return bounded === undefined
              ? Promise.resolve("cancelled" as const)
              : this.#askToolApproval(active, bounded, undefined, signal, options?.personOnly);
          },
          deliverMidTurnMessage: (message) => this.#deliverMidTurnMessage(active, message),
        }),
      );
      const standing = this.#options.windowAccess.standingAuthority;
      return {
        ...tools,
        execute: (input) => standing(active.thread.projectId, () => tools.execute(input)),
      };
    }
    const supportsAppManagedTools = this.#options.supportsAppManagedTools?.(active.thread) === true;
    const supportsAcpClientCapabilities =
      this.#options.supportsAcpClientCapabilities?.(active.thread) === true;
    const sets: Array<AppManagedToolSet | undefined> = [];
    const service = this.#service;
    const executeForAgent = this.#executeForAgent;
    const folders = [active.providerRoot, ...active.extraFolders];
    const verification = turnVerification(async (purpose, signal) => {
      const working = await folderVerification(this.#git, folders, signal);
      if (purpose === "capture" || signal?.aborted) return working;
      const preview = await this.reviewPreview({
        windowId: active.windowId,
        thread: active.thread,
        operationId: active.operationId,
        refresh: true,
      });
      if (preview?.status !== "ready" || preview.capture === undefined)
        return { ...working, incomplete: true };
      const { changedFiles } = preview.capture;
      return {
        ...working,
        paths: [...working.paths, ...changedFiles.files.map((file) => file.path)],
        incomplete: working.incomplete === true || changedFiles.truncated,
      };
    });
    if (supportsAppManagedTools && service !== undefined && executeForAgent !== undefined) {
      const delegatedBrowserTools =
        active.routineRun === undefined
          ? undefined
          : this.#options.routineBrowserTools?.({
              thread: active.thread,
              readThread: () => this.#effectiveThread(active.windowId, active.thread.id),
              routineRun: active.routineRun,
            });
      const browserProfiles = this.#options.browserProfiles;
      const browserSecret = this.#options.browserSecret;
      const pullRequestWatch = this.#options.pullRequestWatch;
      const pullRequestCi = this.#options.pullRequestCi;
      const pullRequestGuide = this.#options.pullRequestGuide;
      const pullRequestExtended = this.#options.pullRequestExtended;
      sets.push(
        this.#options.computerUseTools?.({
          windowId: active.windowId,
          thread: active.thread,
          operationId: String(active.operationId),
          ...(active.computerUseDestination === undefined
            ? {}
            : { destination: active.computerUseDestination }),
          ask: (summary, signal, offer) => {
            const bounded = boundProviderSummary(summary);
            return bounded === undefined
              ? Promise.resolve("cancelled")
              : this.#askInThread(active, bounded, undefined, signal, offer).then((answer) =>
                  // Only an ask that offers a session answer can get one.
                  typeof answer === "object" && answer.kind === "kept-for-session"
                    ? "approved"
                    : answer,
                );
          },
        }),
        createCodeAppManagedTools({
          ...(delegatedBrowserTools === undefined ? {} : { delegatedBrowserTools }),
          windowId: active.windowId,
          thread: active.thread,
          readThread: (windowId, threadId) => this.#effectiveThread(windowId, threadId),
          uuid: this.#options.uuid,
          onCheckoutActivity: () => {
            if (this.#captureIdentityCurrent(active, false))
              this.#reviewScheduler(active).request();
          },
          deviceApproval: {
            request: (effect, signal) => this.#askDeviceApproval(active, effect, signal),
          },
          deviceEffectSettled: (kind) =>
            this.deviceEffectSettled(active.windowId, active.thread.id, kind),
          pullRequestApproval: {
            request: (command, signal) => this.#askPullRequestApproval(active, command, signal),
            requestCreate: (commands, signal) =>
              this.#askPullRequestCreateApproval(active, commands, signal),
          },
          pullRequestTemplate: async (signal) =>
            active.serverTools !== undefined || active.serverPlacement !== undefined
              ? { status: "unavailable", reason: "unreadable" }
              : threadPullRequestTemplate(this.#options, this.#git, active, signal),
          // A server thread's Git runs on its server, which this host's Git
          // cannot read; `create` then pushes and lets Git answer.
          remoteBranchHead: async (input, signal) =>
            active.serverTools !== undefined || active.serverPlacement !== undefined
              ? { status: "unavailable" }
              : this.#git.remoteHead(
                  {
                    checkoutRoot: active.checkoutRoot,
                    remote: input.remote,
                    remoteRef: input.remoteRef,
                    executionPolicy: active.thread.executionPolicy,
                  },
                  signal,
                ),
          // A server thread's repository is on its server; a named head is
          // not built there and fails closed.
          branchWorktree: async (branch, signal) =>
            active.serverTools !== undefined || active.serverPlacement !== undefined
              ? { status: "unavailable" }
              : service.readNamedHead(
                  active.thread,
                  active.checkoutRoot,
                  branch,
                  undefined,
                  signal,
                ),
          standingMerge: () => {
            const current = this.#effectiveThread(active.windowId, active.thread.id);
            return current === undefined
              ? undefined
              : this.#options.standingMergeAllowance?.(current)[0];
          },
          strict: () => this.#strict(active.thread.id),
          projectAllowsComments: () => {
            const current = this.#effectiveThread(active.windowId, active.thread.id);
            return (
              current !== undefined &&
              this.#options.projectForgeChoices?.(current).comments === true
            );
          },
          projectAllowsOwnBranchReplace: () => {
            const current = this.#effectiveThread(active.windowId, active.thread.id);
            return (
              current !== undefined &&
              this.#options.projectForgeChoices?.(current).ownBranchReplace === true
            );
          },
          ...(this.#options.linkedIssues === undefined
            ? {}
            : { linkedIssues: () => this.#options.linkedIssues?.(active.thread.id) ?? [] }),
          pullRequestHost: async () =>
            this.#options.repositoryHost === undefined
              ? "github.com"
              : await this.#options.repositoryHost(active.thread.projectId),
          onPullRequestCreated: () => this.#options.onPullRequestCreated?.(active.thread.id),
          projectForge: async () => this.#options.projectForge?.(active.thread.projectId),
          // Under Strict only, as for the operation service above.
          threadReadOutsideContent: () =>
            this.#options.readThreadExternalContentTaint?.(active.thread.id)
              .externalContentIngested !== false && this.#strict(active.thread.id),
          ...(pullRequestWatch === undefined
            ? {}
            : {
                pullRequestWatch: {
                  watch: (signal) =>
                    pullRequestWatch.watch({
                      windowId: active.windowId,
                      threadId: active.thread.id,
                      providerInstanceId: String(active.thread.providerInstanceId),
                      signal: signal ?? active.abort.signal,
                    }),
                  unwatch: () =>
                    pullRequestWatch.unwatch({
                      threadId: active.thread.id,
                      providerInstanceId: String(active.thread.providerInstanceId),
                    }),
                },
              }),
          ...(pullRequestCi === undefined
            ? {}
            : {
                pullRequestCi: {
                  logs: (input, signal) =>
                    pullRequestCi.logs({
                      ...input,
                      windowId: active.windowId,
                      threadId: active.thread.id,
                      signal: signal ?? active.abort.signal,
                    }),
                  rerun: (input, signal) =>
                    pullRequestCi.rerun({
                      ...input,
                      windowId: active.windowId,
                      threadId: active.thread.id,
                      signal: signal ?? active.abort.signal,
                    }),
                },
              }),
          pullRequestCiApproval: {
            request: (plan, signal) => this.#askCiRerunApproval(active, plan, signal),
          },
          ...(pullRequestGuide === undefined
            ? {}
            : {
                pullRequestGuide: {
                  read: (signal) =>
                    pullRequestGuide.read({
                      windowId: active.windowId,
                      threadId: active.thread.id,
                      signal: signal ?? active.abort.signal,
                    }),
                  write: (input, signal) =>
                    pullRequestGuide.write({
                      ...input,
                      windowId: active.windowId,
                      threadId: active.thread.id,
                      signal: signal ?? active.abort.signal,
                    }),
                },
              }),
          pullRequestGuideApproval: {
            // The run is billed on the person's guide model, so the ask says so.
            request: (pullRequest, signal) =>
              this.#askToolApproval(
                active,
                `Write a review guide for pull request #${pullRequest.number}? It runs on this Project's guide model and is billed.`,
                undefined,
                signal,
              ),
          },
          ...(pullRequestExtended === undefined
            ? {}
            : {
                pullRequestExtended,
                pullRequestExtendedApproval: {
                  request: (summary, signal) => {
                    const bounded = boundProviderSummary(summary);
                    if (bounded === undefined || bounded !== summary.trim()) {
                      return Promise.resolve("too-large" as const);
                    }
                    return this.#askToolApproval(active, bounded, undefined, signal);
                  },
                },
              }),
          terminalApproval: {
            request: (input, signal) => this.#askTerminalApproval(active, input, signal),
          },
          // An upload sends files from this thread's checkout only. The tool
          // asks on the Browser approval card below Full access and not at
          // all at it.
          browserUpload: {
            root: active.checkoutRoot,
            ...(this.#options.browserUploadFileLimitBytes === undefined
              ? {}
              : { fileLimitBytes: this.#options.browserUploadFileLimitBytes }),
            ...(this.#options.browserUploadFileCountLimit === undefined
              ? {}
              : { fileCountLimit: this.#options.browserUploadFileCountLimit }),
            ...(this.#options.browserTransferApprovals === undefined
              ? {}
              : { approvals: this.#options.browserTransferApprovals }),
          },
          // A saved download lands in this thread's checkout only, and the
          // person is asked below Full access, as for an upload.
          browserDownload: {
            root: active.checkoutRoot,
            ...(this.#options.browserDownloadRefusal === undefined
              ? {}
              : { refusal: this.#options.browserDownloadRefusal }),
            ...(this.#options.browserTransferApprovals === undefined
              ? {}
              : { approvals: this.#options.browserTransferApprovals }),
          },
          ...(browserProfiles === undefined
            ? {}
            : {
                browserProfiles: {
                  approvals: browserProfiles.approvals,
                  ...(isAdmittedCoordinatorHostTurn() ? { allowUnattendedProfiles: true } : {}),
                  readBinding: (contextId: string) =>
                    active.abort.signal.aborted
                      ? undefined
                      : browserProfiles.readBinding(contextId),
                  rememberBinding: (
                    contextId: string,
                    binding: Parameters<
                      NonNullable<CodeAppManagedToolsOptions["browserProfiles"]>["rememberBinding"]
                    >[1],
                  ) => {
                    if (active.abort.signal.aborted) return;
                    browserProfiles.rememberBinding(contextId, binding);
                    active.browserProfileContexts.add(contextId);
                  },
                  forgetBinding: (contextId: string) => {
                    active.browserProfileContexts.delete(contextId);
                    browserProfiles.forgetBinding(contextId);
                  },
                },
              }),
          browserApproval: {
            isBound: (contextId) => {
              const key = this.#browserApprovalKey(active, contextId);
              const bound = this.#boundBrowserContexts.has(key);
              if (bound) active.browserGrantKeys.add(key);
              return bound;
            },
            rememberBinding: (contextId) => {
              const key = this.#browserApprovalKey(active, contextId);
              if (!this.#boundBrowserContexts.has(key) && this.#boundBrowserContexts.size >= 256) {
                const oldest = this.#boundBrowserContexts.values().next().value;
                if (oldest !== undefined) this.#boundBrowserContexts.delete(oldest);
              }
              this.#boundBrowserContexts.add(key);
              active.browserGrantKeys.add(key);
            },
            forget: (contextId) => {
              this.#boundBrowserContexts.delete(this.#browserApprovalKey(active, contextId));
            },
          },
          ...(this.#options.browserSignIn === undefined
            ? {}
            : {
                browserSignIn: isAdmittedCoordinatorHostTurn()
                  ? {
                      ...this.#options.browserSignIn,
                      refusal: () => undefined,
                    }
                  : this.#options.browserSignIn,
              }),
          ...(browserSecret === undefined || active.routineRun !== undefined
            ? {}
            : {
                browserSecret: {
                  service: browserSecret.service,
                  strict: () => browserSecret.resolveStrict(String(active.thread.id)),
                  ...(browserSecret.refusal === undefined
                    ? {}
                    : {
                        refusal: isAdmittedCoordinatorHostTurn()
                          ? () => undefined
                          : browserSecret.refusal,
                      }),
                  requestApproval: browserSecret.requestApproval,
                  caller: {
                    windowId: String(active.windowId),
                    threadId: String(active.thread.id),
                    turnId: String(active.operationId),
                    authority: () => {
                      const current = this.#effectiveThread(active.windowId, active.thread.id);
                      const coordinatorHostTurn =
                        current !== undefined && isAdmittedCoordinatorHostTurn(current);
                      if (
                        current === undefined ||
                        active.abort.signal.aborted ||
                        !(browserSecret.windowCurrent(active.windowId) || coordinatorHostTurn) ||
                        current.lifecycle !== "active" ||
                        current.executionPolicy === "plan" ||
                        String(current.projectId) !== String(active.thread.projectId) ||
                        String(current.checkoutId) !== String(active.thread.checkoutId) ||
                        String(current.bindingRevisionId) !==
                          String(active.thread.bindingRevisionId) ||
                        String(current.providerInstanceId) !==
                          String(active.thread.providerInstanceId) ||
                        current.modelId !== active.thread.modelId
                      ) {
                        return undefined;
                      }
                      return {
                        mode: THREAD_ROUTE.checkout,
                        strict: browserSecret.resolveStrict(String(active.thread.id)),
                        commandsConfined: false,
                        fullAccess: current.executionPolicy === "full-access",
                      };
                    },
                    signal: active.abort.signal,
                  },
                },
              }),
          ...(this.#options.recordExternalContentIngestion === undefined
            ? {}
            : { recordExternalContentIngestion: this.#options.recordExternalContentIngestion }),
          executeOperation: (windowId, command, scope) =>
            executeForAgent(windowId, command, scope === undefined ? {} : scope),
          terminal: {
            read: (windowId, input) => service.readTerminal(windowId, input),
            interrupt: (windowId, input) => service.interruptTerminal(windowId, input),
            readAgentCommand: (windowId, input) => service.readAgentCommand(windowId, input),
            noteAgentCommand: (windowId, input, pending) =>
              service.noteAgentCommand(windowId, input, pending),
            noteAgentInterrupt: (windowId, input) => service.noteAgentInterrupt(windowId, input),
            terminate: (windowId, input) => service.terminateTerminal(windowId, input),
          },
          ...(this.#options.browserAutomation === undefined
            ? {}
            : { browser: this.#options.browserAutomation }),
          ...(this.#options.browserFlows === undefined
            ? {}
            : { browserFlows: this.#options.browserFlows }),
          ...(this.#options.appleToolchain === undefined
            ? {}
            : { apple: this.#options.appleToolchain }),
          ...(this.#options.androidToolchain === undefined
            ? {}
            : { android: this.#options.androidToolchain }),
        }),
        this.#options.githubReadTools?.(this.#trackerToolInput(active)),
        this.#options.linearReadTools?.(this.#trackerToolInput(active)),
        this.#options.threads?.({
          operationId: String(active.operationId),
          windowId: active.windowId,
          ...(active.coordinatorScopeOrigin === undefined
            ? {}
            : { coordinatorScopeOrigin: () => this.#scopeOriginNow(active) }),
          thread: active.thread,
          readPosture: () =>
            activeTurnLevel(
              active,
              this.#effectiveThread(active.windowId, active.thread.id)?.executionPolicy ??
                active.thread.executionPolicy,
            ),
          readAutoApprove: () =>
            (this.#effectiveThread(active.windowId, active.thread.id) ?? active.thread)
              .autoApprove === true,
          ...(this.#options.planner === undefined ? {} : { planner: this.#options.planner }),
          askPerson: (summary, signal) => {
            const bounded = boundProviderSummary(summary);
            return bounded === undefined
              ? Promise.resolve("cancelled" as const)
              : this.#askToolApproval(active, bounded, undefined, signal);
          },
          ...(this.#worktreeMoveOffered(active)
            ? {
                worktreeMove: {
                  request: (branchName, signal, options) =>
                    this.#requestWorktreeMove(active, branchName, signal, options),
                },
              }
            : {}),
        }),
        this.#options.contributedTools?.({
          ...(active.agentRepository?.direct === true &&
          this.#options.actsAsPerson?.(active.windowId) === true
            ? { agentRepositoryRevision: active.agentRepository.revision }
            : {}),
          verificationScope: verification.scope,
          windowId: active.windowId,
          thread: active.thread,
          readThread: () => this.#effectiveThread(active.windowId, active.thread.id),
          folders,
          operationId: String(active.operationId),
          ...(active.routineRun === undefined ? {} : { routineRun: active.routineRun }),
          ...(isAdmittedCoordinatorHostTurn() ? { coordinatorHostTurn: true as const } : {}),
          askPerson: (summary, signal, options) => {
            const bounded = boundProviderSummary(summary);
            return bounded === undefined
              ? Promise.resolve("cancelled" as const)
              : this.#askToolApproval(active, bounded, undefined, signal, options?.personOnly);
          },
          deliverMidTurnMessage: (message) => this.#deliverMidTurnMessage(active, message),
        }),
        this.#options.sideTasks?.({
          windowId: active.windowId,
          thread: active.thread,
          operationId: String(active.operationId),
          ...(this.#options.planner === undefined ? {} : { planner: this.#options.planner }),
        }),
        this.#options.canvas?.({ windowId: active.windowId, thread: active.thread }),
        this.#options.agents?.({
          windowId: active.windowId,
          thread: active.thread,
          operationId: String(active.operationId),
          // The level is the turn's: a Plan turn on a wider thread asks nobody.
          ...(active.thread.executionPolicy === "plan"
            ? {}
            : {
                ask: (summary: string) => {
                  const bounded = boundProviderSummary(summary);
                  return bounded === undefined
                    ? Promise.resolve("cancelled" as const)
                    : this.#askToolApproval(active, bounded, undefined);
                },
              }),
        }),
        this.#options.nativeHarnessTools?.({
          thread: active.thread,
          checkoutRoot: active.providerRoot,
          mainCheckoutRoot: active.checkoutRoot,
          ...(active.extraFolders.length === 0 ? {} : { extraFolders: active.extraFolders }),
          windowId: active.windowId,
          secrets: active.secrets,
        }),
        active.thread.executionPolicy === "plan" &&
          active.routineRun === undefined &&
          !isRoutineHostScope(active.windowId) &&
          this.#options.planService !== undefined
          ? createPlanProposalTools({
              mode: THREAD_ROUTE.checkout,
              threadId: String(active.thread.id),
              readPosture: () =>
                activeTurnLevel(
                  active,
                  this.#effectiveThread(active.windowId, active.thread.id)?.executionPolicy ??
                    active.thread.executionPolicy,
                ),
              isUnattended: () =>
                active.routineRun !== undefined || isRoutineHostScope(active.windowId),
              planService: this.#options.planService,
              askPlanApproval: (request, signal) =>
                this.#askPlanExitApproval(active, request, signal),
              uuid: this.#options.uuid,
            })
          : undefined,
      );
    }
    if (supportsAcpClientCapabilities) {
      sets.push(
        createCodeAcpClientTools({
          windowId: active.windowId,
          thread: active.thread,
          readExecutionPolicy: () =>
            this.#effectiveThread(active.windowId, active.thread.id)?.executionPolicy ??
            active.thread.executionPolicy,
          checkoutRoot: active.providerRoot,
          ...(active.extraFolders.length === 0 ? {} : { extraFolders: active.extraFolders }),
          uuid: this.#options.uuid,
          pathPort: this.#options.acpPathPort ?? liveCodeTestSourcePort,
          terminalConfinement:
            this.#options.acpTerminalConfinement ?? defaultAcpTerminalConfinement(),
          wait: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
        }),
      );
    }
    sets.push(active.extensionTools);
    if (sets.every((set) => set === undefined)) return undefined;
    // A provider's tool call reaches this set as an async descendant of the
    // request that started the turn (or the provider's process). Once that
    // request ended, every Project check inside the call refused; while it was
    // still open, a paired device's wider in-request reach applied. Each call
    // is judged instead on the turn's window as it stands when the call runs,
    // never on any request's admission.
    const tools = verification.track(combineAppManagedToolSets(...sets));
    const standing = this.#options.windowAccess.standingAuthority;
    return {
      ...tools,
      execute: (input) => standing(active.thread.projectId, () => tools.execute(input)),
    };
  }

  #owned(thread: ThreadWithCheckout, checkoutRoot: string): ActiveTurn | undefined {
    const active = this.#ownership.active.get(String(thread.id));
    return active !== undefined &&
      active.checkoutRoot === checkoutRoot &&
      active.thread.checkoutId === thread.checkoutId &&
      active.thread.projectId === thread.projectId
      ? active
      : undefined;
  }

  #launch(
    active: ActiveTurn,
    prompt: string,
    context: Parameters<CodeOperationTurnPort["start"]>[0]["context"],
    attachments: Parameters<CodeOperationTurnPort["start"]>[0]["attachments"],
  ): void {
    // The service has journaled its result, but until the rows are readable
    // no runner owns cleanup. Release the turn just as for a refused start.
    let replay: ReturnType<CodeOperationEventStore["replay"]>;
    try {
      replay = this.#events.replay({
        threadId: active.thread.id,
        operationId: active.operationId,
        afterCursor: 0,
        limit: 256,
      });
    } catch (error) {
      this.#releaseUnstarted(active, "failed");
      throw error;
    }
    if (replay.status !== "ok") {
      this.#releaseUnstarted(active, "waiting");
      return;
    }
    active.cursor = replay.nextCursor;
    const harnessScope: NativeHarnessTurnScope = {
      threadId: String(active.thread.id),
      mode: THREAD_ROUTE.checkout,
      providerInstanceId: active.thread.providerInstanceId,
      modelId: active.thread.modelId,
      projectId: active.thread.projectId,
      windowId: active.windowId,
    };
    const harnessContext = this.#options.nativeHarness?.contextFor(harnessScope) ?? [];
    this.#options.nativeHarness?.turnStarted({ ...harnessScope, sessionId: active.sessionId });
    const prediction =
      active.runtimeTurn !== true &&
      active.routineRun === undefined &&
      !isRoutineHostScope(active.windowId)
        ? this.#options.nativeHarness?.predictionFor?.(harnessScope, active.abort.signal)
        : undefined;
    delete active.releaseDrain;
    if (active.firstTurn && active.runtimeTurn !== true && !isRoutineHostScope(active.windowId)) {
      void this.#options.nativeHarness?.titleFirstTurn?.(
        THREAD_ROUTE.checkout,
        String(active.thread.id),
        prompt,
      );
    }
    let endedTurn: TurnEndSummary | undefined;
    const appManagedTools = this.#appManagedTools(active);
    const toolEffects = this.#options.nativeHarness?.toolEffects?.({
      threadId: String(active.thread.id),
      turnId: String(active.operationId),
    });
    // Only a thread whose person chose the runtime's artifact tool is told to
    // use it; the turn runner starts that thread's session with the same
    // choice, and every other thread keeps Canvas.
    const artifactToolName =
      active.thread.documentDelivery === "native-artifacts"
        ? active.driver.nativeArtifactTool?.({
            mode: THREAD_ROUTE.checkout,
            executionPolicy: active.thread.executionPolicy,
          })
        : undefined;
    const deliveryInstructions = documentDeliveryInstructions({
      artifactToolName,
      canvasOffered: offersCanvasTool(appManagedTools?.definitions),
    });
    const extraFolderInstructions = projectExtraFoldersInstructions(active.extraFolders);
    // The turn is admitted and launching, so the note is this turn's. A turn
    // the runtime started sends nothing and leaves it for the next one.
    const restartNote =
      active.runtimeTurn === true
        ? undefined
        : this.#options.restartCutOffNotes?.note(String(active.thread.id));
    if (restartNote !== undefined)
      this.#options.restartCutOffNotes?.delivered(String(active.thread.id));
    // This mode's rules before the tool notes, as in Work.
    const hostGuidance = [
      ...(deliveryInstructions === undefined
        ? []
        : [
            {
              kind: "instructions" as const,
              text: deliveryInstructions,
              ...(artifactToolName === undefined ? { tool: CANVAS_TOOL_NAME } : {}),
            },
          ]),
      ...(extraFolderInstructions === undefined
        ? []
        : [{ kind: "instructions" as const, text: extraFolderInstructions }]),
      ...(active.designSystem === undefined
        ? []
        : [{ kind: "instructions" as const, text: active.designSystem.instructions }]),
      ...appToolHostLines(appManagedTools?.definitions).map((line) => ({
        kind: "instructions" as const,
        text: line.text,
        tool: line.tool,
      })),
      ...(restartNote === undefined
        ? []
        : [{ kind: "turn-instructions" as const, text: restartNote }]),
    ];
    // After Octant's own instructions and before person memory, and counted
    // with Octant's instructions as person memory is.
    // The role is decided again on every turn, so Stop coordinating takes the
    // orchestration text away at the next turn.
    const coordinates = this.#options.isCoordinatorThread?.(String(active.thread.id)) === true;
    // Review flows follow everything the person wrote in words, and are
    // counted with Octant's instructions as those texts are.
    const reviewFlows = this.#options.reviewFlowsBlock?.({ thread: active.thread, coordinates });
    const instructionBlocks = [
      ...(this.#options.octantInstructionBlocks?.({
        thread: active.thread,
        orchestrates: coordinates,
      }) ?? []),
      ...(reviewFlows === undefined ? [] : [reviewFlows]),
    ];
    const personMemoryText = this.#options.personMemoryBlock?.({
      thread: active.thread,
      windowId: active.windowId,
      // A scoped session has a fresh host-generated id independent of the request.
      startsFreshSession: active.isolatedSession || active.sessionId === active.requestedSessionId,
    });
    // Counted with Octant's instructions: a Code window is reported by part,
    // and person memory is standing text Octant sends with them.
    const personMemory =
      personMemoryText === undefined
        ? []
        : [{ kind: "person-memory" as const, text: personMemoryText }];
    // After person memory, as in Chat and Work, and counted with it.
    const projectMemory = [
      ...(this.#options.projectMemoryEntries?.(active.thread) ?? []).map((text) => ({
        kind: "project-memory" as const,
        text,
      })),
      // Keyed, so a session that holds this file is sent it again only once it changed.
      ...(active.designSystem?.system === undefined
        ? []
        : [
            {
              kind: "project-memory" as const,
              key: active.designSystem.system.key,
              text: active.designSystem.system.text,
            },
          ]),
    ];
    const repositoryInstructions = active.repositoryInstructions ?? [];
    const fullContext = [
      ...harnessContext,
      ...hostGuidance,
      ...instructionBlocks,
      ...repositoryInstructions,
      ...personMemory,
      ...projectMemory,
      ...(context ?? []),
    ];
    // A runtime that keeps its own conversation already holds the standing
    // context an earlier completed turn of this session carried; only what is
    // new goes out, and only that is counted as this turn's copy.
    // A turn the runtime started by itself sends nothing. It leaves the
    // held-context record as the session's last sent turn left it, so a
    // block this turn would have carried is never counted as held, and
    // nothing is counted as this turn's copy.
    const delivery: ProviderTurnContextDelta =
      active.runtimeTurn === true
        ? { kind: "appended", context: [], held: fullContext }
        : active.driver.conversationOwnership === "provider"
          ? heldTurnContext.forTurn({
              sessionId: decodeProviderSessionId(active.sessionId),
              resumed: active.resumeCursor !== undefined,
              context: fullContext,
            })
          : { kind: "appended", context: fullContext, held: [] };
    const heldKeys = new Set(delivery.held.map((block) => `${block.kind}\u0000${block.text}`));
    const sentNow = (blocks: ReadonlyArray<ProviderContextBlock>) =>
      blocks.filter((block) => !heldKeys.has(`${block.kind}\u0000${block.text}`));
    const harnessAutoReviewEnabled = this.resolveHarnessAutoReview(active.thread);
    const nativeSetup = this.#options.resolveProviderNativeSetup?.(active.thread);
    const wakeups = this.#options.resolveThreadWakeups?.(active.thread);
    const spendCeiling = this.#options.spendCeiling;
    const summarySpend = backgroundSummarySpend(
      spendCeiling,
      {
        threadId: String(active.thread.id),
        threadType: "thread.checkout",
        projectId: String(active.thread.projectId),
        providerInstanceId: active.thread.providerInstanceId,
      },
      this.#options.uuid,
    );
    // Read once as the turn launches: the session starts with it, and the
    // journal records what it kept beside the session it opened.
    const launchStrict = this.#strict(active.thread.id);
    const strictKept = strictKeptForLaunch({
      strict: launchStrict,
      driverKind: active.driver.kind,
      executionPolicy: active.thread.executionPolicy,
      fullAccessSandbox: active.thread.fullAccessSandbox,
      platform: this.#options.platform ?? process.platform,
    });
    const contextAccount: CheckoutTurnContextAccount = {
      carried: active.carriedSentContext,
      instructionFiles: repositoryInstructions,
      // A turn the runtime started sends nothing, so it counts no copy.
      turn: estimateSentContextParts({
        sent:
          active.runtimeTurn === true
            ? { instructions: [], skills: [] }
            : {
                instructions: [
                  ...(delivery.kind === "restated"
                    ? [{ kind: "instructions" as const, text: PROVIDER_CONTEXT_RESTATED }]
                    : []),
                  ...sentNow([
                    ...hostGuidance,
                    ...instructionBlocks,
                    ...personMemory,
                    ...projectMemory,
                    ...(active.sentContext?.instructions ?? []),
                  ]),
                ],
                skills: sentNow(active.sentContext?.skills ?? []),
              },
        attachments,
      }),
    };
    let stoppedOnUsageLimit = false;
    let stoppedOnFailure: { readonly availability: "down" | undefined } | undefined;
    const folderWatch =
      active.folderCurrent === undefined
        ? undefined
        : setInterval(() => {
            let revoked: boolean;
            try {
              revoked = active.folderCurrent?.() === false;
            } catch {
              revoked = true;
            }
            if (revoked) {
              active.interruptMessage = active.agentRepository
                ? "Repository or folder access changed. Review access before continuing."
                : "The working folder became unavailable. Nothing was redirected.";
              active.abort.abort();
            }
          }, 250);
    void Effect.runPromise(
      Effect.scoped(
        this.#runner.run({
          thread: active.thread,
          providerDriverKind: active.driver.kind,
          ...(active.inputsCurrent === undefined ? {} : { inputsCurrent: active.inputsCurrent }),
          sessionId: active.sessionId as never,
          ...(active.resumeCursor === undefined ? {} : { resumeCursor: active.resumeCursor }),
          onSessionReady: (handle) =>
            Effect.try({
              try: () => {
                if (active.agentRepository !== undefined && active.folderCurrent?.() === false)
                  throw new Error("Repository access changed during provider startup.");
                // The handoff is recorded before the session it opened is, and
                // both before the prompt is sent, so nothing reaches the new
                // provider that the journal does not disclose.
                const pending = active.pendingHandoff;
                if (pending !== undefined) {
                  const record = pending.record;
                  let event: HandoffAttached;
                  if (
                    record.reason === "fork-native-session" ||
                    record.reason === "rewind-native-session" ||
                    record.reason === "account-move-native-session"
                  )
                    event = record;
                  else {
                    let content: CodeEvidenceReference;
                    try {
                      content = this.#options.evidence.put(JSON.stringify(pending.blocks));
                    } catch {
                      throw new HandoffUnsaved(record.reason === "fork");
                    }
                    event = { ...record, content };
                  }
                  const handoff = this.#appendTurnEvent(active, {
                    event,
                  });
                  active.cursor = handoff.cursor;
                  delete active.pendingHandoff;
                }
                for (const record of active.pendingForkMerges ?? []) {
                  const delivered = this.#appendTurnEvent(active, {
                    event: record,
                  });
                  active.cursor = delivered.cursor;
                }
                delete active.pendingForkMerges;
                const resumeCursor = handle.resumeCursor ?? active.resumeCursor;
                const frame = this.#appendTurnEvent(active, {
                  event: {
                    kind: "provider-session-ready",
                    sessionId: handle.sessionId,
                    providerInstanceId: active.thread.providerInstanceId,
                    modelId: active.thread.modelId,
                    checkoutId: active.thread.checkoutId,
                    ...(active.agentRepository !== undefined
                      ? { agentRepositoryRevision: active.agentRepository.revision }
                      : resumeCursor === undefined
                        ? {}
                        : { resumeCursor }),
                    ...(strictKept === undefined ? {} : { strictKept }),
                  },
                });
                active.cursor = frame.cursor;
              },
              catch: (error) => ({
                category: "failed" as const,
                message:
                  error instanceof HandoffUnsaved
                    ? error.fork
                      ? CODE_FORK_HANDOFF_REFUSALS["handoff-unsaved"]
                      : PROVIDER_SWITCH_HANDOFF_REFUSALS["handoff-unsaved"]
                    : "The provider session could not be saved. The message was not sent.",
              }),
            }),
          checkoutRoot: active.checkoutRoot,
          providerRoot: active.providerRoot,
          extraFolders: active.extraFolders,
          ...(active.attachmentsFolder === undefined
            ? {}
            : { attachmentsFolder: active.attachmentsFolder }),
          ...(active.runtimeScratch === undefined ? {} : { runtimeScratch: active.runtimeScratch }),
          ...(active.serverPlacement === undefined
            ? {}
            : { serverPlacement: active.serverPlacement }),
          prompt,
          ...(delivery.context.length === 0 ? {} : { context: delivery.context }),
          contextAccount,
          ...(this.#options.sessionCompactions === undefined
            ? {}
            : {
                onAutomaticCompaction: (sighting: AutomaticCompactionSighting) => {
                  const occupancy = this.#events.latestWindowOccupancy(
                    active.thread.id,
                    decodeProviderSessionId(active.sessionId),
                  );
                  this.#options.sessionCompactions?.record({
                    threadId: active.thread.id,
                    // A checkout turn is one operation; its id is the turn's.
                    turnKey: String(active.operationId),
                    sighting,
                    executor: {
                      kind: "runtime",
                      driverKind: active.driver.kind,
                      providerInstanceId: active.thread.providerInstanceId,
                      modelId: active.thread.modelId,
                    },
                    ...(occupancy === undefined ? {} : { priorOccupancy: occupancy }),
                  });
                },
              }),
          onHostAsk: () => {
            active.hostAsked = true;
          },
          requestWait: active.requestWait,
          onTurnEnded: (ended) => {
            endedTurn = ended;
          },
          ...(this.#options.liveTurns === undefined
            ? {}
            : {
                liveTurn: (() => {
                  const tracker = this.#options.liveTurns.tracker(
                    String(active.thread.id),
                    THREAD_NAVIGATION_TOPIC.checkout,
                  );
                  const snapshotServers = active.attachedMcpServers ?? [];
                  return {
                    ...tracker,
                    begin: (startedAt: string) => {
                      tracker.begin(startedAt);
                      tracker.setMcpSnapshot?.(snapshotServers);
                    },
                  };
                })(),
              }),
          ...(this.#options.nativeHarness === undefined
            ? {}
            : {
                prediction,
                onTurnCompleted: (completed) => {
                  this.settleSpendReservation(active.operationId);
                  // A native prediction arrives outside the event stream.
                  // If Code would redact it, keep the reply's own offer.
                  const safe = completed.nativeNextMessages?.filter(
                    (guess) =>
                      sanitizeProviderText(guess, active.checkoutRoot, active.secrets) === guess,
                  );
                  return this.#options.nativeHarness!.turnCompleted({
                    ...harnessScope,
                    ...completed,
                    nativeNextMessages: safe?.length ? safe : undefined,
                  });
                },
              }),
          ...(attachments === undefined ? {} : { attachments }),
          ...(harnessAutoReviewEnabled ? { harnessAutoReviewEnabled: true } : {}),
          strict: launchStrict,
          ...(nativeSetup === undefined ? {} : { nativeSetup }),
          ...(wakeups === undefined ? {} : { wakeups }),
          ...(summarySpend === undefined ? {} : { backgroundSummarySpend: summarySpend }),
          ...(active.runtimeTurn === true ? { runtimeTurn: true as const } : {}),
          signal: active.abort.signal,
          provider: {
            acquire: (acquireInput) => {
              if (
                (active.agentRepository !== undefined && active.folderCurrent?.() === false) ||
                acquireInput.projectRoot !== active.providerRoot ||
                JSON.stringify(acquireInput.extraFolders ?? []) !==
                  JSON.stringify(active.extraFolders) ||
                acquireInput.permissionPersistence !== active.thread.permissionPersistence
              )
                return Effect.fail({
                  category: "unauthorized",
                  message: "Provider authority mismatch.",
                });
              // A grant's tool set and provider connection end with its turn.
              const keeper =
                active.agentRepository === undefined ? this.#options.outlivingSessions : undefined;
              // The posture is the runner's, read from the values its session
              // start uses; it is the host's, never the driver's.
              const { credentialPosture, ...driverInput } = acquireInput;
              const profile = active.githubProfile;
              // Host-owned conversations choose their shell at command time.
              const prepare =
                profile &&
                providerSwitchesApply(active.driver.kind, credentialPosture) &&
                active.driver.conversationOwnership === "provider" &&
                driverInput.serverPlacement === undefined
                  ? projectGithubLaunch(
                      () => {
                        const project = this.#options.readProject?.(active.thread.projectId);
                        return project?.type === THREAD_ROUTE.checkout
                          ? project.githubProfile
                          : undefined;
                      },
                      this.#options.githubAccounts,
                      profile,
                    )
                  : undefined;
              const open =
                prepare === undefined
                  ? active.driver.acquire(driverInput)
                  : acquireGithubLaunch(prepare).pipe(
                      Effect.flatMap((launch): ReturnType<ProviderDriver["acquire"]> => {
                        if (!launch) return Effect.fail(githubLaunchFailure);
                        return withProviderOwnChannels(active.driver, () => ({
                          ...(this.#options.githubProviderChannels?.(active.driver.kind) ??
                            DEFAULT_PROVIDER_OWN_CHANNELS),
                          github: launch.github,
                        })).acquire(driverInput);
                      }),
                    );
              return keeper === undefined
                ? open
                : keeper.acquire(
                    checkoutSessionKey(active.thread.id),
                    JSON.stringify([
                      String(active.thread.providerInstanceId),
                      acquireInput.projectRoot,
                      acquireInput.extraFolders ?? [],
                      acquireInput.permissionPersistence,
                      // A kept runtime holds the folder it started with, so
                      // a change (Leave no trace marked) starts a new one.
                      acquireInput.runtimeScratch ?? null,
                      ...(profile ? [profile] : []),
                    ]),
                    open,
                    active.sessionTerms,
                    credentialPosture,
                    active.runtimeTurn,
                    prepare && Effect.scoped(Effect.asVoid(acquireGithubLaunch(prepare))),
                  );
            },
          },
          onProviderAcquired: (session) => {
            active.providerSession = session;
          },
          ...(this.#options.outsideContentMarks === undefined
            ? {}
            : { outsideContentMarks: this.#options.outsideContentMarks }),
          ...(this.#options.forgeChanges === undefined
            ? {}
            : { forgeChanges: this.#options.forgeChanges }),
          ...(this.#options.nativeHarness?.observeRemoteCommand === undefined
            ? {}
            : {
                observeRemoteCommand: (event: ProviderRuntimeEvent) =>
                  this.#options.nativeHarness?.observeRemoteCommand?.(
                    String(active.thread.id),
                    String(active.thread.projectId),
                    event,
                  ),
              }),
          sanitizeProviderEvent: ({ event }) =>
            Effect.try({
              try: () => sanitizeProviderEvent(event, active.checkoutRoot, active.secrets),
              catch: () => ({
                category: "failed" as const,
                message: "Provider event sanitization failed.",
              }),
            }),
          reconcileObservation: ({ claim }) =>
            Effect.promise(async () => {
              // A server folder is no folder of this host, so no local Git
              // process may observe a path that only names it.
              if (active.serverTools !== undefined || active.serverPlacement !== undefined) {
                return {
                  status: "not-confirmed" as const,
                  summary: "The checkout is on a server; this host does not observe it.",
                };
              }
              if (claim.kind === "file-change" || claim.kind === "diff") {
                active.providerClaimedChanges = true;
                if (this.#captureIdentityCurrent(active, false))
                  this.#reviewScheduler(active).request();
                // A folder without Git has no answer to wait for, so asking
                // would only read as Git failing to give one.
                if (
                  this.#options.persistence.readCodeCheckout(active.thread.checkoutId)?.kind ===
                  "plain-folder"
                ) {
                  return {
                    status: "not-confirmed" as const,
                    summary: "The folder has no Git to check the change against.",
                  };
                }
                const observation = await this.#git.observe(active.checkoutRoot);
                if (
                  claim.kind === "file-change" &&
                  !claim.synthesized &&
                  observation.status === "ready" &&
                  // Status can collapse a new directory. The checkpoint diff
                  // below still has to confirm the exact file and version.
                  (observation.changedPaths.includes(claim.path) ||
                    observation.statusEntries.some(
                      (entry) => entry.index === "?" && claim.path.startsWith(entry.path + "/"),
                    ))
                )
                  await this.#confirmRewindChange(active, decodeCodeRelativePath(claim.path)).catch(
                    () => {},
                  );
                return observation.status === "ready"
                  ? { status: "confirmed" as const, summary: "Checkout observation completed." }
                  : { status: "waiting" as const, summary: "Checkout observation unavailable." };
              }
              return {
                status: "not-confirmed" as const,
                summary: "Provider tool claim is observational.",
              };
            }),
          ...(appManagedTools === undefined ? {} : { appManagedTools }),
          ...(toolEffects === undefined ? {} : { toolEffects }),
          ...(this.#options.keepConnectorApp === undefined
            ? {}
            : {
                keepConnectorApp: (call: {
                  readonly toolCallId: string;
                  readonly app: ConnectorAppCapture;
                }) =>
                  this.#options.keepConnectorApp?.({
                    mode: THREAD_ROUTE.checkout,
                    threadId: String(active.thread.id),
                    turnId: String(active.operationId),
                    toolCallId: call.toolCallId,
                    app: call.app,
                  }),
              }),
          // The host's clock bounds any measured execute interval, never a
          // wall-clock default the runtime's own timestamps do not share.
          clock: this.#options.clock,
          ...(active.onContextDelivered === undefined
            ? {}
            : { onPromptSent: active.onContextDelivered }),
          onLoopNotice: (notice) =>
            Effect.sync(() => {
              const toolName = sanitizeLoopNoticeToolName(notice.toolName, (value) =>
                sanitizeProviderText(value, active.checkoutRoot, active.secrets),
              );
              const frame = this.#appendTurnEvent(active, {
                event:
                  notice.kind === "turn-loop-stopped"
                    ? {
                        kind: "turn-loop-stopped",
                        toolName,
                        count: notice.count,
                      }
                    : {
                        kind: "turn-loop-noticed",
                        toolName,
                        count: notice.count,
                      },
              });
              active.cursor = frame.cursor;
            }),
          onStallNotice: (notice) =>
            Effect.sync(() => {
              const frame = this.#appendTurnEvent(active, {
                event: {
                  kind: "turn-stall-noticed",
                  idleMs: notice.idleMs,
                },
              });
              active.cursor = frame.cursor;
            }),
          persistEvent: (event) => {
            // Whether the shutdown had already cut the turn off when the event
            // arrived, read before the change list's await: a failure the
            // provider reported first, still awaiting that read when the
            // person quit, is how the turn ended and is journaled.
            const cutOffByShutdown = active.cutOffByShutdown === true;
            // The provider's own completion, interruption, or failure is
            // journaled as the turn's terminal state, ahead of the outcome
            // below. The change list goes in before whichever comes first.
            return Effect.promise(() =>
              event.category === "completion" ||
              event.category === "interruption" ||
              event.category === "failure"
                ? this.#recordChangedFiles(active)
                : Promise.resolve(),
            ).pipe(
              Effect.andThen(
                event.category === "approval"
                  ? Effect.promise(() => this.#reviewProviderApproval(active, event))
                  : Effect.sync(() =>
                      this.#persistNormalized(
                        active,
                        event,
                        undefined,
                        undefined,
                        cutOffByShutdown,
                      ),
                    ),
              ),
            );
          },
          persistOutcome: (outcome, failure) =>
            // What changed is journaled before the terminal state, so a client
            // following the turn has it by the time the turn reads as settled.
            // A turn waiting on the person has not settled and records nothing.
            Effect.promise(() =>
              outcome === "waiting" ? Promise.resolve() : this.#recordChangedFiles(active),
            ).pipe(
              Effect.andThen(
                Effect.sync(() => {
                  // A forced stop can carry its own reason over the runner's
                  // generic cancellation copy; the text is still redacted
                  // before it is journaled like any provider-authored event's.
                  const stopReason =
                    outcome === "interrupted" && active.interruptMessage !== undefined
                      ? active.interruptMessage
                      : failure?.message;
                  const reason =
                    outcome === "completed" || outcome === "waiting"
                      ? stopReason
                      : withLostTextNote(active, stopReason);
                  const message =
                    reason === undefined
                      ? undefined
                      : boundProviderFailureMessage(
                          sanitizeProviderText(reason, active.checkoutRoot, active.secrets),
                        );
                  if (failure?.usageLimit !== undefined) stoppedOnUsageLimit = true;
                  else if (failure !== undefined && outcome !== "interrupted") {
                    stoppedOnFailure = {
                      availability: failure.availability === "down" ? "down" : undefined,
                    };
                  }
                  this.#persistOutcome(
                    active,
                    outcome,
                    message === undefined
                      ? undefined
                      : {
                          // A refused resume keeps its own category: the
                          // transcript's parked-turn recovery keys on it, and
                          // a plain "failed" would make it indistinguishable
                          // from every other provider failure.
                          category:
                            failure?.toolCatalogHandoffRequired === true
                              ? "tools-changed"
                              : failure?.resumeRefused === true
                                ? "stale"
                                : "failed",
                          message,
                          ...(failure?.usageLimit === undefined
                            ? {}
                            : { usageLimit: failure.usageLimit }),
                          ...(failure?.retryAfterMs === undefined
                            ? {}
                            : { retryAfterMs: failure.retryAfterMs }),
                        },
                  );
                }),
              ),
            ),
        }),
      ),
    )
      .catch(async (error: unknown) => {
        // A cancelled turn already reads `interrupted` here, but the runner
        // may still have died without journaling that: a turn with no
        // terminal frame stays Working in every client forever.
        // A turn the shutdown stopped journals nothing more here; the outcome
        // still settles its record when the provider's ending came first.
        if (active.shutDown === true) {
          this.#settleJournaledOutcome(active);
          return;
        }
        if (active.state !== "running" && active.lastPersistedState !== undefined) return;
        const outcome = active.state === "interrupted" ? "interrupted" : "failed";
        await this.#recordChangedFiles(active);
        try {
          this.#persistOutcome(
            active,
            outcome,
            outcome === "interrupted"
              ? {
                  category: "failed",
                  message:
                    withLostTextNote(
                      active,
                      active.interruptMessage ?? THREAD_STOP_MESSAGES.cancelled,
                    ) ?? THREAD_STOP_MESSAGES.cancelled,
                }
              : evidenceCapacityFailure(error),
          );
        } catch {
          active.state = outcome;
        }
      })
      .finally(() => {
        clearInterval(folderWatch);
        const observedFiles = active.hookFileObservation?.finish();
        active.reviewCapture?.close();
        // A flush failure here has already marked the turn; the terminal state
        // is journaled, so only the open burst is lost.
        this.#flushBeforeStop(active);
        // An ask the turn still held when it ended can no longer be answered:
        // every one an outside client was told of hears that it ended.
        // Read from the turn's own rows, an answer whose delivery failed after
        // it left the open asks is found too.
        const ended = active.state === "interrupted" ? "interrupted" : "unanswered";
        const open =
          active.asked === true
            ? (this.#operationAsks(active.thread.id, active.operationId)?.asks ?? [
                ...[...active.questions]
                  .filter((requestId) => !active.harnessQuestions.has(requestId))
                  .map((requestId) => ({ ask: "question" as const, requestId })),
                ...[
                  ...active.approvals.keys(),
                  ...active.toolApprovals.keys(),
                  ...active.levelChanges.keys(),
                ].map((requestId) => ({ ask: "approval" as const, requestId })),
              ])
            : [];
        for (const { ask, requestId } of open) {
          this.#recordInputSettled(active, ask, requestId, ended);
        }
        active.closed = true;
        // A positive observation is enough. Claim no ask only when both the
        // harness and host tool waits were measured for this turn.
        const harnessAsked = this.#options.nativeHarness?.hostRequestedInput?.(
          harnessScope.threadId,
        );
        const hostRequestedInput =
          active.hostAsked === true || harnessAsked === true
            ? true
            : toolEffects === undefined
              ? undefined
              : harnessAsked;
        if (hostRequestedInput !== undefined && endedTurn?.diagnostics !== undefined) {
          endedTurn = {
            ...endedTurn,
            diagnostics: { ...endedTurn.diagnostics, hostRequestedInput },
          };
        }
        // A turn the shutdown cut off before it journaled how it ended is left
        // as a crash leaves it, for the harness as for its own record: the
        // harness turn stays open, so the next start reads the session as
        // needing recovery. Reported here, its end settled that turn whenever
        // it reached the journal before the journal closed, and a restart read
        // the same cut-off session as idle or as needing recovery by timing.
        const leftForRestart =
          active.shutDown === true &&
          (active.lastPersistedState === undefined || active.lastPersistedState === "running");
        try {
          if (!leftForRestart) this.#options.nativeHarness?.turnEnded?.(harnessScope, endedTurn);
        } catch {
          // The harness's own record of the turn's end is its bookkeeping. A
          // turn still running when the host stops ends after the journal
          // closed, and that refused append surfaced as an unhandled
          // rejection while the rest of this settlement was left undone.
        }
        this.#ownership.release(active);
        if (this.#options.onProjectHookTurnSettled !== undefined && active.state !== "waiting") {
          const changed =
            (active.changedFilesObserved === true || (observedFiles?.paths.length ?? 0) > 0) &&
            active.shutDown !== true &&
            !active.abort.signal.aborted &&
            active.routineRun === undefined &&
            active.serverPlacement === undefined &&
            active.thread.executionPolicy !== "plan" &&
            this.#effectiveThread(active.windowId, active.thread.id)?.executionPolicy !== "plan";
          void this.#options
            .onProjectHookTurnSettled({
              windowId: active.windowId,
              thread: active.thread,
              operationId: active.operationId,
              root: active.checkoutRoot,
              current: () =>
                active.hookRootCurrent?.() === true && active.folderCurrent?.() !== false,
              changed,
            })
            .catch(() => undefined);
        }
        // The move scheduled during the turn runs now that its session is
        // over; the host's move command decides it afresh.
        const move = active.pendingWorktreeMove;
        if (move !== undefined) {
          const scopeOrigin = this.#scopeOriginNow(active);
          void this.#options
            .moveThreadToWorktree?.({
              windowId: active.windowId,
              threadId: active.thread.id,
              ...(move.branchName === undefined ? {} : { branchName: move.branchName }),
              ...(move.baseRef === undefined ? {} : { baseRef: move.baseRef }),
              ...(move.startFromOrigin === undefined
                ? {}
                : { startFromOrigin: move.startFromOrigin }),
              ...(move.runSetupScript === undefined ? {} : { runSetupScript: move.runSetupScript }),
              ...(move.continuationPrompt === undefined
                ? {}
                : { continuationPrompt: move.continuationPrompt }),
              ...(move.continuationLevel === undefined
                ? {}
                : { continuationLevel: move.continuationLevel }),
              ...(move.continuationWithheld === undefined
                ? {}
                : { continuationWithheld: move.continuationWithheld }),
              ...(active.coordinatorHostTurn === true && active.routineRun === undefined
                ? { coordinatorHostTurn: true as const }
                : {}),
              ...(scopeOrigin === undefined ? {} : { coordinatorScopeOrigin: scopeOrigin }),
              turnCompleted: active.state === "completed",
            })
            .catch(() => undefined);
        }
        // The turn that stopped, as it launched, so a reader acts on it and
        // not on whatever turn or model the thread has by then.
        const stopped: CodeStoppedTurn = {
          operationId: String(active.operationId),
          providerInstanceId: String(active.thread.providerInstanceId),
          modelId: String(active.thread.modelId),
        };
        if (stoppedOnUsageLimit) {
          void this.#options.onUsageLimitStop?.(active.thread.id, stopped).catch(() => undefined);
        } else if (stoppedOnFailure !== undefined) {
          void this.#options
            .onProviderStop?.(active.thread.id, stoppedOnFailure.availability, stopped)
            .catch(() => undefined);
        } else if (active.planApproved === true && !this.#strict(active.thread.id)) {
          // Under Strict the host starts no turn of its own here: the thread
          // waits for the person's next message, as before plans continued.
          const origin = active.planApprovedFrom;
          void this.#options
            .onPlanApproved?.(active.thread.id, ...(origin === undefined ? [] : [origin]))
            .catch(() => undefined);
        }
      });
  }

  /** The durable thread as its running turn may use it, from this runtime's own turns. */
  threadWithActiveTurnPosture(thread: ThreadWithCheckout): ThreadWithCheckout {
    return threadWithActiveTurnPosture(thread, this.#ownership.active);
  }

  /**
   * What a pending approval is asked under: the thread's posture as its
   * running turn holds it, after the window's session grant and the turn's own
   * narrowing. A thread that cannot be read has no posture an allow could match.
   */
  #approvalPosture(active: ActiveTurn): string | undefined {
    const thread = this.#effectiveThread(active.windowId, active.thread.id);
    // The running turn keeps the grant persistence it started with, and an
    // allow answered after a change is delivered once, so a persistence change
    // alone does not ask again.
    return thread === undefined
      ? undefined
      : approvalPostureOf({
          ...thread,
          permissionPersistence: active.thread.permissionPersistence,
        });
  }

  #effectiveThread(windowId: WindowId, threadId: ThreadId): ThreadWithCheckout | undefined {
    const stored = this.#options.persistence.readThreadWithCheckout(threadId);
    if (stored === undefined) return undefined;
    const session = this.#options.sessionAuthority?.effectiveThread(windowId, stored) ?? stored;
    return this.threadWithActiveTurnPosture(session);
  }

  /**
   * Computes whether the harness's native reviewer may answer approval prompts
   * for the next turn on this thread. Clamps to `false` when the thread has
   * ingested untrusted content, when the provider does not advertise the
   * capability, or when the posture produces no prompts.
   */
  resolveHarnessAutoReview(thread: ThreadWithCheckout): boolean {
    if (thread.autoApprove !== true) return false;
    if (this.#options.chosenAutoReviewer?.(thread) === "octant-shield") return false;
    const capabilities = this.#options.resolveProviderCapabilities?.(thread);
    if (capabilities === undefined) return false;
    const taint = this.#options.readThreadExternalContentTaint?.(thread.id);
    const externalContentIngested = taint?.externalContentIngested ?? true;
    return harnessAutoReviewEffective({
      autoApprove: true,
      posture: thread.executionPolicy,
      externalContentIngested,
      strict: this.#strict(thread.id),
      capabilitySupported: capabilities.harnessAutoReview === "supported",
    });
  }

  #strict(threadId: ThreadId): boolean {
    return this.#options.resolveStrict?.(threadId) ?? true;
  }

  #noteHarnessRetry(active: ActiveTurn, event: CodeOperationEvent): void {
    const harness = this.#options.nativeHarness;
    if (harness === undefined) return;
    const scope: NativeHarnessTurnScope = {
      threadId: String(active.thread.id),
      mode: THREAD_ROUTE.checkout,
      providerInstanceId: active.thread.providerInstanceId,
      modelId: active.thread.modelId,
      projectId: active.thread.projectId,
    };
    // A retried response that only calls a tool streams no content.
    if (event.kind === "provider-content" || event.kind === "tool-activity") {
      harness.clearRetry?.(scope);
      return;
    }
    if (event.kind !== "provider-retry") return;
    harness.noteRetry?.(
      scope,
      decodeHarnessRetryNotice({
        attempt: event.attempt,
        maxAttempts: event.maxAttempts,
        delayMs: event.delayMs,
        reason: event.reason,
        announcedAt: event.announcedAt,
      }),
    );
  }

  /**
   * Lets one provider event bound the turn's reasoning total, journaling the
   * new cumulative figure when a span just closed. Called once per event at
   * the earliest point the event is seen — ahead of any async review — so a
   * span ends at the event's own stamp, never at a later write.
   */
  #observeTurnTiming(active: ActiveTurn, event: CheckoutTurnEvent): void {
    const reasoningMs = active.turnTiming.observeEvent({
      isReasoning: event.category === "reasoning",
      occurredAt: event.occurredAt,
      provenance: event.synthesized === true ? "synthesized" : "live",
    });
    if (reasoningMs !== undefined) {
      const timingFrame = this.#appendTurnEvent(active, {
        event: { kind: "reasoning-time", reasoningMs },
      });
      active.cursor = timingFrame.cursor;
    }
  }

  #persistNormalized(
    active: ActiveTurn,
    event: CheckoutTurnEvent,
    planRef?: RecordedThreadPlanRef,
    formattedPlan?: string,
    cutOffByShutdown = active.cutOffByShutdown === true,
  ): void {
    this.#observeTurnTiming(active, event);
    if (event.category === "message" || event.category === "reasoning") {
      this.#bufferDelta(active, event.category, event.text ?? " ");
      return;
    }
    const normalized = normalizedOperationEvent(
      event,
      active,
      this.#options.evidence,
      this.#options.uuid,
      planRef,
      formattedPlan,
    );
    if (normalized === undefined) return;
    const operationEvent = approvedPlanCall(active, normalized);
    // The provider's cancellation or failure that answers the shutdown's own
    // interrupt is not how the turn ended: like the outcome, it is left out,
    // so the turn reads as a crash leaves it. Journaled, it read as a
    // person's Stop, and a workflow's Code step failed instead of pausing cut off.
    // A person's Stop that came first, or a failure reported before the
    // shutdown began, is still how the turn ended and is journaled.
    // A completion is left out too once reply text streamed after the
    // shutdown's flush was dropped: journaled, the turn read as Done with the
    // end of its reply missing, and nothing continued it.
    if (
      cutOffByShutdown &&
      operationEvent.kind === "operation-state" &&
      (operationEvent.state === "interrupted" ||
        operationEvent.state === "failed" ||
        (operationEvent.state === "completed" && active.droppedTextAfterShutdown === true))
    )
      return;
    const provenance = event.synthesized === true ? "synthesized" : "live";
    if (
      operationEvent.kind === "tool-activity" &&
      (event.status === "started" || event.status === "app-managed-request")
    ) {
      active.turnTiming.callStarted({
        toolCallId: operationEvent.toolCallId,
        occurredAt: event.occurredAt,
        provenance,
      });
    }
    if (operationEvent.kind === "approval-requested") {
      active.approvalPostures.set(String(operationEvent.approvalId), this.#approvalPosture(active));
      if (operationEvent.answers?.session !== undefined)
        active.sessionOffers.add(String(operationEvent.approvalId));
    }
    this.#noteHarnessRetry(active, operationEvent);
    // Text that could not be journaled must not sit under a completed turn.
    const lostText = active.deltaFlushFailure;
    const journaled: CodeOperationEvent =
      operationEvent.kind === "operation-state" &&
      operationEvent.state === "completed" &&
      lostText !== undefined
        ? {
            kind: "operation-state",
            state: "failed",
            ...optionalFailure(evidenceCapacityFailure(lostText.error)),
          }
        : operationEvent;
    const timed: CodeOperationEvent =
      journaled.kind === "tool-activity" &&
      (journaled.state === "completed" || journaled.state === "failed")
        ? (() => {
            const timing = active.turnTiming.callEnded({
              toolCallId: journaled.toolCallId,
              occurredAt: event.occurredAt,
              provenance,
            });
            // An app-managed call's honest interval is only the one the host
            // measured around `execute`: its request stamp predates the run
            // and the answer's delivery follows it, so a stamp-derived bound
            // would bill provider round-trip as the call's work. `callEnded`
            // still ran to release the call, so a duplicate provider
            // completion cannot measure it either.
            if (journaled.timing !== undefined || event.providerKind === "tool-request")
              return journaled;
            return timing === undefined ? journaled : { ...journaled, timing };
          })()
        : journaled;
    const frame = this.#appendTurnEvent(active, { event: timed });
    active.cursor = frame.cursor;
    if (journaled.kind === "operation-state") {
      active.lastPersistedState = journaled.state;
      active.lastPersistedFailure = journaled.failure?.message;
    }
  }

  /**
   * Holds streamed reply text so one burst commits once, not once per chunk.
   * Every journal commit is fully synced, and a long reply streams hundreds of
   * chunks a second. A buffer holds one channel; the other channel, any other
   * event, and the end of the turn flush it first, so nothing is journaled
   * ahead of text that arrived before it.
   */
  #bufferDelta(active: ActiveTurn, channel: "message" | "reasoning", text: string): void {
    // A chunk after the turn settled has no operation left to append to, and a
    // timer armed for it would outlive the turn.
    if (active.closed === true) {
      if (active.cutOffByShutdown === true && channel === "message")
        active.droppedTextAfterShutdown = true;
      return;
    }
    if (active.state !== "running" && active.state !== "waiting") return;
    if (
      active.lastPersistedState !== undefined &&
      active.lastPersistedState !== "running" &&
      active.lastPersistedState !== "waiting"
    )
      return;
    if (active.deltaBurst !== undefined && active.deltaBurst.channel !== channel)
      this.#flushDelta(active);
    if (active.deltaBurst === undefined) {
      const firstWords = channel === "message" && !active.firstMessageJournaled;
      const timer = setTimeout(
        () => {
          try {
            this.#flushDelta(active);
          } catch (error) {
            // No runner call is on the stack to receive the throw, so the turn
            // fails here, as it would have on the chunk that overflowed.
            void this.#failOnTimedFlush(active, error);
          }
        },
        firstWords ? FIRST_MESSAGE_BATCH_MS : STREAMED_DELTA_BATCH_WINDOW_MS,
      );
      timer.unref?.();
      active.deltaBurst = { channel, parts: [], bytes: 0, timer };
    }
    active.deltaBurst.parts.push(text);
    active.deltaBurst.bytes += text.length;
    if (active.deltaBurst.bytes >= STREAMED_DELTA_BATCH_MAX_CHARS) this.#flushDelta(active);
  }

  async #failOnTimedFlush(active: ActiveTurn, error: unknown): Promise<void> {
    const stillOpen = (): boolean =>
      (active.state === "running" || active.state === "waiting") &&
      (active.lastPersistedState === undefined ||
        active.lastPersistedState === "running" ||
        active.lastPersistedState === "waiting");
    if (!stillOpen()) return;
    // The change list goes in ahead of the terminal state, as for any outcome.
    await this.#recordChangedFiles(active);
    // A cancel or forced stop may have settled the turn while that await ran.
    if (!stillOpen()) return;
    try {
      this.#persistOutcome(active, "failed", evidenceCapacityFailure(error));
    } catch {
      active.state = "failed";
    }
    active.abort.abort();
  }

  #deliverMidTurnMessage(
    active: ActiveTurn,
    message: string,
  ): { readonly delivered: true } | { readonly delivered: false; readonly reason: string } {
    if (active.abort.signal.aborted) {
      return { delivered: false, reason: "The turn is no longer active." };
    }
    try {
      this.#flushDelta(active);
      const operationEvent: CodeOperationEvent = {
        kind: "provider-content",
        channel: "message",
        content: this.#options.evidence.put(`${message}\n\n`),
      };
      this.#noteHarnessRetry(active, operationEvent);
      const frame = this.#events.append({
        threadId: active.thread.id,
        operationId: active.operationId,
        expectedCursor: active.cursor,
        event: operationEvent,
      });
      active.cursor = frame.cursor;
      return { delivered: true };
    } catch {
      return {
        delivered: false,
        reason: "Could not record the mid-turn message in the thread journal.",
      };
    }
  }

  /**
   * Journals the open burst, if any, as one evidence row and one event. The
   * burst stays until both writes land; on failure it is abandoned and the
   * turn is marked so no caller, however it handles the throw, can let the
   * turn report `completed` with text missing.
   */
  #flushDelta(active: ActiveTurn): void {
    try {
      this.#writeBurst(active);
    } catch (error) {
      this.#abandonBurst(active);
      active.deltaFlushFailure ??= { error };
      throw error;
    }
  }

  #writeBurst(active: ActiveTurn): void {
    const burst = active.deltaBurst;
    if (burst === undefined) return;
    const operationEvent: CodeOperationEvent = {
      kind: "provider-content",
      channel: burst.channel,
      content: this.#options.evidence.put(burst.parts.join("")),
    };
    this.#noteHarnessRetry(active, operationEvent);
    const frame = this.#events.append({
      threadId: active.thread.id,
      operationId: active.operationId,
      expectedCursor: active.cursor,
      event: operationEvent,
    });
    active.cursor = frame.cursor;
    if (burst.channel === "message") active.firstMessageJournaled = true;
    this.#abandonBurst(active);
  }

  #abandonBurst(active: ActiveTurn): void {
    const burst = active.deltaBurst;
    if (burst === undefined) return;
    clearTimeout(burst.timer);
    delete active.deltaBurst;
  }

  /**
   * Flushes ahead of a stop. The stop still lands when the write fails, so the
   * loss is returned for the stop's own reason instead of thrown.
   */
  #flushBeforeStop(active: ActiveTurn): string | undefined {
    try {
      this.#writeBurst(active);
    } catch (error) {
      this.#abandonBurst(active);
      active.deltaFlushFailure ??= { error };
    }
    // An earlier timer flush may have failed already, leaving nothing to write
    // here; the stop still owes the person the note.
    return lostTextNote(active);
  }

  /** The one way a turn's events reach the journal, behind any open burst. */
  #appendTurnEvent(
    active: ActiveTurn,
    input: {
      readonly event: CodeOperationEvent;
      /** Set for a person's action on the turn; streamed events name the turn's starter. */
      readonly journaledAs?: CodeOperationEventAuthor | undefined;
    },
  ) {
    // Only an instant the host itself observed bounds a reasoning span at
    // write time: a person-facing ask or answer, and a terminal or forced
    // stop. Normalized provider events already closed it at their own stamp —
    // or poisoned it when the stamp could not be trusted, which a write here
    // must never resurrect.
    const observedBoundary =
      input.event.kind === "operation-state" ||
      input.event.kind === "approval-requested" ||
      input.event.kind === "approval-answered" ||
      input.event.kind === "owner-approval-settled" ||
      input.event.kind === "input-requested";
    if (observedBoundary) {
      const closed = active.turnTiming.closeReasoningAt(this.#options.clock());
      if (closed !== undefined) {
        const timingFrame = this.#appendTurnEvent(active, {
          event: { kind: "reasoning-time", reasoningMs: closed },
        });
        active.cursor = timingFrame.cursor;
      }
    }
    this.#flushDelta(active);
    const frame = this.#events.append({
      threadId: active.thread.id,
      operationId: active.operationId,
      expectedCursor: active.cursor,
      event: input.event,
      ...(input.journaledAs === undefined ? {} : { journaledAs: input.journaledAs }),
    });
    if (
      input.event.kind === "approval-requested" ||
      (input.event.kind === "input-requested" && input.event.harness !== true)
    ) {
      active.asked = true;
    }
    if (
      input.event.kind === "approval-requested" ||
      input.event.kind === "approval-reviewed" ||
      input.event.kind === "input-requested"
    )
      active.hostAsked = true;
    // Ask and answer are person-facing instants: their frame stamps are the
    // wait's bounds. An automated review journals neither kind, so it can
    // never land inside a call's subtracted interval.
    if (input.event.kind === "approval-requested") {
      active.turnTiming.approvalAsked({
        approvalId: String(input.event.approvalId),
        occurredAt: frame.occurredAt,
        ...(input.event.toolCallId === undefined ? {} : { toolCallId: input.event.toolCallId }),
      });
    } else if (
      input.event.kind === "approval-answered" ||
      // An owner's answer settles the same ask: the person's wait ends at
      // this frame whichever route it came by.
      input.event.kind === "owner-approval-settled"
    ) {
      active.turnTiming.approvalAnswered({
        approvalId: String(input.event.approvalId),
        occurredAt: frame.occurredAt,
      });
    }
    return frame;
  }

  /**
   * Journal what differs in the checkout between the capture this turn started
   * from and the checkout as it stands.
   *
   * The starting capture is read back from the journal rather than carried in
   * memory, so a turn recovered after a restart settles against the same point
   * as one that never stopped. A turn without one (a Plan turn, a checkout the
   * host could not read) records nothing: no record means "not observed", and a
   * guess would read as "nothing changed".
   *
   * Never throws and never fails a turn: the change list is evidence about the
   * turn, not part of it. The turn's own abort signal is deliberately not
   * passed on, because an interrupted turn is exactly one whose changes a
   * person needs to see.
   */
  #reviewSource(threadId: ThreadId, operationId: CodeOperationId) {
    return this.#events.reviewSource(threadId, operationId);
  }

  async reviewPreview(
    input: Parameters<NonNullable<CodeOperationTurnPort["reviewPreview"]>>[0],
  ): Promise<CheckoutTurnReviewPreview | undefined> {
    if (input.admissionCurrent?.() === false) return undefined;
    const source = this.#reviewSource(input.thread.id, input.operationId);
    if (source === undefined || source.checkoutId !== input.thread.checkoutId) return undefined;
    const active = this.#ownership.active.get(String(input.thread.id));
    if (input.refresh) {
      if (
        active === undefined ||
        active.operationId !== input.operationId ||
        active.thread.checkoutId !== input.thread.checkoutId ||
        active.windowId !== input.windowId
      )
        return source.reviewPreview;
      active.reviewCaptureGuard = input.admissionCurrent;
      try {
        await this.#reviewScheduler(active).flush();
      } finally {
        if (active.reviewCaptureGuard === input.admissionCurrent)
          active.reviewCaptureGuard = undefined;
      }
    }
    if (input.admissionCurrent?.() === false) return undefined;
    const recorded = this.#reviewSource(input.thread.id, input.operationId);
    if (recorded === undefined || recorded.checkoutId !== input.thread.checkoutId) return undefined;
    const settled = recorded.status !== "incomplete" && recorded.status !== "waiting";
    const retained: CheckoutTurnReviewPreview = recorded.reviewPreview ?? {
      status: "unavailable" as const,
      explanation:
        source.checkpoint === undefined
          ? "This turn did not record a readable starting capture. No current checkout comparison was substituted."
          : "No edit-triggered capture has finished yet. Refresh explicitly to inspect the current captured state.",
    };
    const failure =
      active?.operationId === input.operationId ? active.reviewCaptureFailure : undefined;
    const preview: CheckoutTurnReviewPreview =
      failure?.current() === true
        ? { ...retained, status: "unavailable", explanation: failure.explanation }
        : retained;
    return settled && preview.capture?.final !== true
      ? {
          ...preview,
          status: "unavailable",
          settled,
          explanation:
            "The final comparison was not captured. The last valid version is retained; later edits may be missing.",
        }
      : { ...preview, settled };
  }

  #captureIdentityCurrent(active: ActiveTurn, final: boolean): boolean {
    const thread = this.#effectiveThread(active.windowId, active.thread.id);
    const checkout = this.#options.persistence.readCodeCheckout(active.thread.checkoutId);
    return (
      this.#ownership.active.get(String(active.thread.id)) === active &&
      active.serverTools === undefined &&
      active.serverPlacement === undefined &&
      thread?.lifecycle === "active" &&
      thread.checkoutId === active.thread.checkoutId &&
      thread.projectId === active.thread.projectId &&
      thread.bindingRevisionId === active.thread.bindingRevisionId &&
      thread.repositoryId === active.thread.repositoryId &&
      thread.providerInstanceId === active.thread.providerInstanceId &&
      thread.modelId === active.thread.modelId &&
      thread.executionPolicy !== "plan" &&
      checkout?.availability === "available" &&
      checkout.repositoryId === active.thread.repositoryId &&
      (final ||
        (!active.abort.signal.aborted &&
          (active.state === "running" || active.state === "waiting")))
    );
  }

  #publishReview(active: ActiveTurn, preview: CheckoutTurnReviewPreview): void {
    const frame = this.#appendTurnEvent(active, {
      event: { kind: "conversation-turn-review-preview", preview },
    });
    active.cursor = frame.cursor;
    if (preview.capture !== undefined) active.reviewLatest = preview.capture;
  }

  async #captureRootCurrent(
    active: ActiveTurn,
    current: () => boolean,
  ): Promise<(() => boolean) | undefined> {
    const accessCurrent = this.#options.windowAccess.currentProjectAccess;
    if (!current() || accessCurrent === undefined) return undefined;
    return this.#options.windowAccess.standingAuthority(active.thread.projectId, async () => {
      if (
        !(await this.#options.windowAccess.canAccessProject(
          active.windowId,
          active.thread.projectId,
        )) ||
        !current()
      )
        return undefined;
      const thread = this.#effectiveThread(active.windowId, active.thread.id);
      const checkout = this.#options.persistence.readCodeCheckout(active.thread.checkoutId);
      if (thread === undefined || checkout === undefined) return undefined;
      const root = await this.#options.resolveCheckoutRoot(active.windowId, thread, checkout);
      const access = this.#options.windowAccess.canAccessProject(
        active.windowId,
        active.thread.projectId,
      );
      if (!(typeof access === "boolean" ? access : await access)) return undefined;
      const proof = () =>
        current() &&
        accessCurrent(active.windowId, active.thread.projectId) &&
        root?.rootCurrent?.() !== false &&
        root?.checkoutRoot === active.checkoutRoot &&
        (active.thread.workingFolderId === undefined ||
          root.workingDirectory === active.providerRoot) &&
        (active.rootIdentity === undefined ||
          (root.rootIdentity?.device === active.rootIdentity.device &&
            root.rootIdentity.inode === active.rootIdentity.inode)) &&
        current();
      return proof() ? proof : undefined;
    });
  }

  #reviewScheduler(active: ActiveTurn): CheckoutTurnReviewCaptureScheduler {
    active.reviewCapture ??= new CheckoutTurnReviewCaptureScheduler({
      now: () => performance.now(),
      capture: (final, signal, deadline) => this.#captureReview(active, final, signal, deadline),
      unavailable: (reason, attemptCurrent) => {
        const guard = active.reviewCaptureGuard;
        const current = () =>
          attemptCurrent() && this.#captureIdentityCurrent(active, true) && guard?.() !== false;
        if (!current()) return;
        const explanation =
          reason === "deadline"
            ? "The newer capture timed out. The last valid version is retained; later edits remain uncaptured."
            : "The newer comparison could not be retained. The last valid version is retained; later edits remain uncaptured.";
        active.reviewCaptureFailure = { current, explanation };
        void this.#captureRootCurrent(active, current)
          .then((proof) => {
            if (proof?.() === true && current())
              this.#publishReview(active, {
                status: "unavailable",
                explanation,
              });
          })
          .catch(() => {});
      },
    });
    return active.reviewCapture;
  }

  async #captureReview(
    active: ActiveTurn,
    final: boolean,
    signal: AbortSignal,
    deadline: number,
  ): Promise<void | "unavailable"> {
    const admissionCurrent = active.reviewCaptureGuard;
    const identityCurrent = () =>
      !signal.aborted &&
      performance.now() < deadline &&
      admissionCurrent?.() !== false &&
      this.#captureIdentityCurrent(active, final);
    let rootCurrent: (() => boolean) | undefined;
    const current = () => identityCurrent() && rootCurrent?.() !== false;
    const authorized = async () => {
      const proof = await this.#captureRootCurrent(active, identityCurrent);
      if (proof === undefined) return false;
      rootCurrent = proof;
      return current();
    };
    if (!(await authorized())) return identityCurrent() ? "unavailable" : undefined;
    const source = this.#reviewSource(active.thread.id, active.operationId);
    if (
      source?.checkoutId !== active.thread.checkoutId ||
      source.checkpoint === undefined ||
      !this.#git.supportsCapturedDiff
    ) {
      if (current())
        this.#publishReview(active, {
          status: "unavailable",
          explanation:
            "A readable starting capture or bounded tree comparison is unavailable for this turn. No working-tree substitute was captured.",
        });
      return;
    }
    if (source.reviewPreview?.capture !== undefined)
      active.reviewLatest ??= source.reviewPreview.capture;
    this.#publishReview(active, {
      status: "capturing",
      explanation:
        "Capturing a newer checkout comparison. The last valid version stays readable; later edits may be uncaptured.",
    });
    const result = await this.#git.changesSince(
      {
        checkoutId: String(active.thread.checkoutId),
        checkoutRoot: active.checkoutRoot,
        from: source.checkpoint.worktree,
        ...(source.checkpoint.head === undefined ? {} : { startHead: source.checkpoint.head }),
        includeDiff: true,
        includeSnapshot: final,
        captureCurrent: authorized,
        resolveExecutionPolicy: () =>
          this.#effectiveThread(active.windowId, active.thread.id)?.executionPolicy ?? "plan",
      },
      signal,
    );
    if (!(await authorized())) return identityCurrent() ? "unavailable" : undefined;
    if (result.status !== "ready" || result.capture === undefined) {
      this.#publishReview(active, {
        status: "unavailable",
        explanation:
          "The newer capture failed. The last valid version remains readable; later changes have not been captured.",
      });
      return;
    }
    const bounded = boundReviewText(result.capture.diff.text, DEFAULT_MAX_GIT_DIFF_BYTES);
    if (!current()) return identityCurrent() ? "unavailable" : undefined;
    const diff = this.#options.evidence.put(bounded.text, {
      truncated: bounded.truncated || result.capture.diff.truncated,
    });
    // The capture's cursor must equal its own event's cursor, so journal any
    // buffered reply text first; flushing later would advance the cursor past it.
    this.#flushDelta(active);
    const capture = decodeCheckoutTurnReviewCapture({
      checkoutId: active.thread.checkoutId,
      version: (active.reviewLatest?.version ?? 0) + 1,
      cursor: active.cursor + 1,
      baseline: source.checkpoint.worktree,
      tree: result.capture.to,
      diff,
      changedFiles: turnChangedFiles(result.changes) ?? { files: [], total: 0, truncated: false },
      capturedAt: this.#options.clock(),
      final,
      ...(result.incoming === undefined ? {} : { incoming: result.incoming }),
    });
    if (!current()) return identityCurrent() ? "unavailable" : undefined;
    const incomingNote =
      result.incoming === undefined
        ? ""
        : ` ${result.incoming.excluded ? "Leaves out" : "Includes"} ${result.incoming.commits} ${result.incoming.commits === 1 ? "commit" : "commits"} pulled in during this turn.`;
    this.#publishReview(active, {
      status: "ready",
      capture,
      explanation: `Checkout changes since this turn’s starting capture, possibly including other writers. Later edits may be uncaptured; viewing does not verify the changes.${incomingNote}`,
    });
    if (final) {
      active.reviewFinalCaptured = true;
      active.reviewTreesUnchanged = checkoutUnchanged(source.checkpoint, result.snapshot);
      if (result.snapshot && !result.incoming)
        active.settledTrees = { index: result.snapshot.index, worktree: result.snapshot.worktree };
    }
  }

  async #captureMultiRepoStartingCheckpoints(
    windowId: WindowId,
    thread: ThreadWithCheckout,
    primaryCheckoutRoot: string,
  ): Promise<NonNullable<ActiveTurn["linkedCheckpoints"]>> {
    const snapshots: NonNullable<ActiveTurn["linkedCheckpoints"]>[number][] = [];
    const primaryCheckout = this.#options.persistence.readCodeCheckout(thread.checkoutId);
    if (primaryCheckout !== undefined && primaryCheckout.kind !== "plain-folder") {
      try {
        const captured = await this.#git.checkpoint({
          checkoutId: String(primaryCheckout.id),
          checkoutRoot: primaryCheckoutRoot,
          executionPolicy: thread.executionPolicy,
        });
        if (captured.status === "captured") {
          snapshots.push({
            checkoutId: primaryCheckout.id,
            label: basename(primaryCheckoutRoot) || primaryCheckoutRoot,
            checkoutRoot: primaryCheckoutRoot,
            start: captured.snapshot,
          });
        }
      } catch {
        // Best-effort evidence capture.
      }
    }
    for (const linked of thread.linkedCheckouts ?? []) {
      const checkout = this.#options.persistence.readCodeCheckout(linked.checkoutId);
      if (checkout === undefined || checkout.availability !== "available") continue;
      try {
        const resolved = await this.#options.resolveCheckoutRoot(windowId, thread, checkout);
        if (resolved === undefined) continue;
        const captured = await this.#git.checkpoint({
          checkoutId: String(checkout.id),
          checkoutRoot: resolved.checkoutRoot,
          executionPolicy: thread.executionPolicy,
        });
        if (captured.status === "captured") {
          snapshots.push({
            checkoutId: checkout.id,
            label: linked.label,
            checkoutRoot: resolved.checkoutRoot,
            start: captured.snapshot,
          });
        }
      } catch {
        // Best-effort evidence capture.
      }
    }
    return snapshots;
  }

  /**
   * A reported path is a hint, not proof. Require an independent snapshot
   * since this turn started, while it still owns this checkout. Keep the
   * exact version so a later save during this same turn is protected.
   */
  async #confirmRewindChange(active: ActiveTurn, path: CodeRelativePath): Promise<void> {
    if (!active.exclusiveCheckpoint || active.providerRoot !== active.checkoutRoot) return;
    active.rewindChanges?.delete(path);
    if ((active.rewindReports ?? 0) >= MAX_CHECKOUT_TURN_CHANGED_PATHS) return;
    active.rewindReports = (active.rewindReports ?? 0) + 1;
    const source = this.#reviewSource(active.thread.id, active.operationId);
    if (source?.checkoutId !== active.thread.checkoutId || !source.checkpoint) return;
    const current = () =>
      active.exclusiveCheckpoint === true && this.#captureIdentityCurrent(active, false);
    const result = await this.#git.changesSince(
      {
        checkoutId: active.thread.checkoutId,
        checkoutRoot: active.checkoutRoot,
        from: source.checkpoint.worktree,
        includeSnapshot: true,
        captureCurrent: async () => (await this.#captureRootCurrent(active, current))?.() === true,
        resolveExecutionPolicy: () =>
          this.#effectiveThread(active.windowId, active.thread.id)?.executionPolicy ?? "plan",
      },
      active.abort.signal,
    );
    if (
      !current() ||
      result.status !== "ready" ||
      !result.snapshot ||
      !result.changes.some((change) => change.path === path)
    )
      return;
    const { worktree, index } = result.snapshot;
    active.rewindChanges ??= new Map();
    active.rewindChanges.set(path, { worktree, index });
  }

  #rewindEvidence(
    active: ActiveTurn,
    changedFiles: CheckoutTurnChangedFiles,
    settled: ActiveTurn["settledTrees"],
  ): CheckoutTurnChangedFiles {
    if (!active.exclusiveCheckpoint || !settled || changedFiles.truncated) return changedFiles;
    return {
      ...changedFiles,
      settled: { worktree: settled.worktree, index: settled.index },
      files: changedFiles.files.map((file) => {
        const confirmedAt = active.rewindChanges?.get(file.path);
        return confirmedAt ? { ...file, confirmedAt } : file;
      }),
    };
  }

  async #quietMetadataMatches(active: ActiveTurn): Promise<boolean> {
    if (active.quietBaseline === undefined || active.abort.signal.aborted) return false;
    const current = await this.#captureRootCurrent(active, () =>
      this.#captureIdentityCurrent(active, true),
    );
    if (!current?.()) return false;
    const after = await (this.#options.checkoutMetadata ?? codeCheckoutMetadata)(
      active.linkedCheckpoints?.map((entry) => entry.checkoutRoot) ?? [active.checkoutRoot],
      active.abort.signal,
    );
    return current() && after === active.quietBaseline;
  }

  async #recordChangedFiles(active: ActiveTurn): Promise<void> {
    if (active.changedFilesRecording !== undefined) return active.changedFilesRecording;
    active.changedFilesRecording = (async () => {
      try {
        // A quiet routine needs proof that every folder was covered. A
        // best-effort subset of repositories or an excluded pull cannot give it.
        const recordEmpty =
          active.routineRun?.quietWhenNothingToDo === true &&
          active.quietBaseline !== undefined &&
          active.providerClaimedChanges !== true &&
          active.serverPlacement === undefined &&
          active.serverTools === undefined &&
          active.providerRoot === active.checkoutRoot &&
          active.extraFolders.every((path) => path === active.checkoutRoot);
        if (active.linkedCheckpoints !== undefined && active.linkedCheckpoints.length > 0) {
          const resolveExecutionPolicy = () =>
            this.#effectiveThread(active.windowId, active.thread.id)?.executionPolicy ??
            active.thread.executionPolicy;
          const groups: RepositoryTreeChanges[] = [];
          for (const entry of active.linkedCheckpoints) {
            const resolveAuthorizedRoot = async (): Promise<string | undefined> => {
              const liveThread = this.#effectiveThread(active.windowId, active.thread.id);
              if (liveThread === undefined) return undefined;
              const liveCheckout = this.#options.persistence.readCodeCheckout(entry.checkoutId);
              if (liveCheckout === undefined || liveCheckout.availability !== "available")
                return undefined;
              const resolved = await this.#options.resolveCheckoutRoot(
                active.windowId,
                liveThread,
                liveCheckout,
              );
              return resolved?.checkoutRoot;
            };
            const currentRoot = await resolveAuthorizedRoot();
            if (currentRoot === undefined || currentRoot !== entry.checkoutRoot) continue;
            const result = await this.#git.changesSince({
              checkoutId: String(entry.checkoutId),
              checkoutRoot: currentRoot,
              from: entry.start.worktree,
              includeSnapshot: recordEmpty,
              executionPolicy: resolveExecutionPolicy(),
              resolveExecutionPolicy,
              captureCurrent: async () => (await resolveAuthorizedRoot()) === currentRoot,
            });
            if (
              result.status !== "ready" ||
              (result.changes.length === 0 &&
                (result.incoming !== undefined ||
                  (recordEmpty && !checkoutUnchanged(entry.start, result.snapshot))))
            )
              continue;
            groups.push({
              repository: entry.label,
              checkoutId: entry.checkoutId,
              changes: result.changes,
            });
          }
          const changedFiles =
            turnChangedFilesAcrossRepositories(groups) ??
            (recordEmpty &&
            groups.length === 1 + (active.thread.linkedCheckouts?.length ?? 0) &&
            (await this.#quietMetadataMatches(active))
              ? { files: [], total: 0, truncated: false }
              : undefined);
          if (changedFiles === undefined) return;
          const frame = this.#appendTurnEvent(active, {
            event: { kind: "conversation-turn-changed-files", changedFiles },
          });
          active.cursor = frame.cursor;
          if (changedFiles.files.length > 0) active.changedFilesObserved = true;
          return;
        }
        const completeRoot = recordEmpty && !active.thread.linkedCheckouts?.length;
        if (this.#git.supportsCapturedDiff) {
          await this.#reviewScheduler(active).flush(true);
          const changedFiles =
            active.reviewFinalCaptured === true ? active.reviewLatest?.changedFiles : undefined;
          if (
            changedFiles === undefined ||
            (changedFiles.total === 0 &&
              (!completeRoot ||
                active.reviewTreesUnchanged !== true ||
                active.reviewLatest?.incoming !== undefined ||
                !(await this.#quietMetadataMatches(active))))
          )
            return;
          const frame = this.#appendTurnEvent(active, {
            event: {
              kind: "conversation-turn-changed-files",
              changedFiles: this.#rewindEvidence(active, changedFiles, active.settledTrees),
            },
          });
          active.cursor = frame.cursor;
          if (changedFiles.files.length > 0) active.changedFilesObserved = true;
          return;
        }
        const replay = this.#events.replay({
          threadId: active.thread.id,
          operationId: active.operationId,
          afterCursor: 0,
          limit: 256,
        });
        if (replay.status !== "ok") return;
        const started = replay.frames.find(
          (frame) => frame.event.kind === "conversation-turn-started",
        );
        const startCheckpoint =
          started?.event.kind === "conversation-turn-started"
            ? started.event.checkpoint
            : undefined;
        if (startCheckpoint === undefined) return;
        const resolveExecutionPolicy = () =>
          this.#effectiveThread(active.windowId, active.thread.id)?.executionPolicy ??
          active.thread.executionPolicy;
        const result = await this.#git.changesSince({
          checkoutId: String(active.thread.checkoutId),
          checkoutRoot: active.checkoutRoot,
          from: startCheckpoint.worktree,
          includeSnapshot: true,
          ...(startCheckpoint.head === undefined ? {} : { startHead: startCheckpoint.head }),
          executionPolicy: resolveExecutionPolicy(),
          resolveExecutionPolicy,
        });
        if (result.status !== "ready") return;
        const changedFiles =
          turnChangedFiles(result.changes) ??
          (completeRoot &&
          result.incoming === undefined &&
          checkoutUnchanged(startCheckpoint, result.snapshot) &&
          (await this.#quietMetadataMatches(active))
            ? { files: [], total: 0, truncated: false }
            : undefined);
        if (changedFiles === undefined) return;
        const frame = this.#appendTurnEvent(active, {
          event: {
            kind: "conversation-turn-changed-files",
            changedFiles: this.#rewindEvidence(
              active,
              changedFiles,
              result.incoming ? undefined : result.snapshot,
            ),
          },
        });
        active.cursor = frame.cursor;
        if (changedFiles.files.length > 0) active.changedFilesObserved = true;
      } catch {
        // Evidence only; see above.
      }
    })();
    return active.changedFilesRecording;
  }

  /** A provider's journaled ending wins over any later answer to shutdown. */
  #settleJournaledOutcome(active: ActiveTurn): boolean {
    const state = active.lastPersistedState;
    if (state !== "completed" && state !== "failed" && state !== "interrupted") return false;
    this.#persistRuntimeWork(active, state);
    return true;
  }

  #persistOutcome(
    active: ActiveTurn,
    outcome: CheckoutTurnOutcome,
    failure?: CodeOperationFailure,
  ): void {
    if (active.shutDown === true) {
      if (this.#settleJournaledOutcome(active)) return;
      // The runner can confirm a Stop without a provider event, then
      // wait for changed files while the host quits. Keep that answer. An
      // interruption caused by shutdown alone must remain restartable.
      if (active.stopRequested !== true || outcome !== "interrupted") return;
    }
    if (outcome === "completed" && active.deltaFlushFailure !== undefined) {
      outcome = "failed";
      failure = evidenceCapacityFailure(active.deltaFlushFailure.error);
    }
    // Only a lost-text failure keeps its terminal state: the runner settles the
    // aborted turn after that failure was journaled, and its `interrupted` must
    // not stack on it. Every other turn journals a later, different outcome as
    // it always did.
    const journaledTerminal =
      active.deltaFlushFailure !== undefined &&
      (active.lastPersistedState === "completed" ||
        active.lastPersistedState === "failed" ||
        active.lastPersistedState === "interrupted")
        ? active.lastPersistedState
        : undefined;
    const supersededTerminal = journaledTerminal !== undefined && journaledTerminal !== outcome;
    if (journaledTerminal !== undefined) outcome = journaledTerminal;
    active.state = outcome;
    if (outcome === "failed" || outcome === "interrupted") this.#revokeBrowserGrants(active);
    // The provider's own terminal event already journaled this state, reason
    // and all; a second frame would only repeat it. The settle below is not
    // part of that dedupe: the board reads runtime work, not this journal.
    const alreadyJournaled =
      supersededTerminal ||
      (active.lastPersistedState === outcome && active.lastPersistedFailure === failure?.message);
    if (!alreadyJournaled) {
      const frame = this.#appendTurnEvent(active, {
        event: {
          kind: "operation-state",
          state: outcome,
          ...(failure === undefined ? {} : { failure }),
        },
      });
      active.cursor = frame.cursor;
      active.lastPersistedState = outcome;
      active.lastPersistedFailure = failure?.message;
    }
    this.#persistRuntimeWork(active, outcome);
  }

  #revokeBrowserGrants(active: ActiveTurn): void {
    for (const contextId of active.browserProfileContexts)
      this.#options.browserProfiles?.forgetBinding(contextId);
    active.browserProfileContexts.clear();
    for (const key of active.browserGrantKeys) this.#boundBrowserContexts.delete(key);
    active.browserGrantKeys.clear();
  }

  /**
   * Mirror the turn's live state into the thread's runtime work record.
   *
   * The Code board and the sidebar row both read runtime work, never the
   * operation journal, so a turn that writes no record is reported as idle for
   * its whole run: the card sits in Ready while the agent is working and the
   * row falls through to an unread dot instead of Working.
   *
   * The record is also what restart reconciliation looks for. A `running`
   * provider turn left behind by a killed host becomes `waiting` there, where
   * an operation frame frozen mid-turn would claim the thread was executing
   * forever.
   */
  #persistRuntimeWork(active: ActiveTurn, state: CheckoutTurnOutcome): void {
    this.settleSpendReservation(active.operationId);
    this.#observeRuntimeWorkOutcome(
      this.#runtimeWork.settle({
        id: active.operationId,
        threadId: active.thread.id,
        kind: "provider-turn",
        state,
      }),
    );
  }
}

const STOP_UNCONFIRMED_MESSAGE =
  "Stop was not confirmed. The provider may still be running this turn.";

/** Whether `work` settles, either way, before `ms` pass. */
async function settlesWithin(work: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), ms);
  });
  try {
    return await Promise.race([
      work.then(
        () => true,
        () => true,
      ),
      expired,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** Collect the opening words for one frame, then keep the usual write cadence. */
const FIRST_MESSAGE_BATCH_MS = 16;
const STREAMED_DELTA_BATCH_WINDOW_MS = 100;
/** A burst this long flushes early, well under the evidence bound. */
const STREAMED_DELTA_BATCH_MAX_CHARS = 256 * 1024;

function optionalFailure(failure: CodeOperationFailure | undefined) {
  return failure === undefined ? {} : { failure };
}

function evidenceCapacityFailure(error: unknown): CodeOperationFailure | undefined {
  const capacityExceeded =
    error instanceof CodeEvidenceCapacityExceeded ||
    (error instanceof Error &&
      (error.name.includes("CodeEvidenceCapacityExceeded") ||
        error.message.includes("Code evidence storage capacity is exhausted") ||
        error.stack?.includes("CodeEvidenceCapacityExceeded") === true));
  if (!capacityExceeded) return undefined;
  return {
    category: "unavailable",
    message:
      "Local evidence storage is full. Back up this Octant profile and clear its local application data before retrying.",
  };
}

/**
 * Where an agent's ask to change the level would take the thread. Entering
 * Plan remembers the level it left, never Full access, which only the person
 * chooses; leaving Plan returns there, or to approval-gated when the thread
 * was put in Plan by the person.
 */
function levelChangeTarget(
  thread: ThreadWithCheckout,
  kind: "enter-plan" | "exit-plan",
): { readonly to: ProviderExecutionPolicy; readonly planReturnPolicy?: ProviderExecutionPolicy } {
  if (kind === "enter-plan") {
    const leaving = thread.executionPolicy;
    return {
      to: "plan",
      planReturnPolicy:
        leaving === "full-access" || leaving === "plan" ? "approval-gated" : leaving,
    };
  }
  const back = thread.planReturnPolicy;
  return {
    to: back === undefined || back === "full-access" || back === "plan" ? "approval-gated" : back,
  };
}

/**
 * What an adopted session is bound to on a checkout thread: the session is
 * journaled for exactly this provider, model, Project binding, checkout and
 * folder, so an adoption that finishes after any of them changed is refused.
 */
function adoptionBinding(thread: ThreadWithCheckout): string {
  return JSON.stringify([
    thread.lifecycle,
    String(thread.projectId),
    String(thread.bindingRevisionId),
    String(thread.checkoutId),
    String(thread.providerInstanceId),
    String(thread.modelId),
    thread.workingFolderId === undefined ? null : String(thread.workingFolderId),
    thread.workingDirectory ?? null,
  ]);
}

/** The key a checkout thread's kept provider session is held under. */
export function checkoutSessionKey(threadId: ThreadId): string {
  return `${THREAD_PROTOCOL.checkoutSessionPrefix}${String(threadId)}`;
}

/**
 * What a checkout thread's kept provider session was started on: its level and
 * how its asks are answered, its provider and model, its checkout and
 * folder, and that it is active. A session kept past its turn on other terms
 * is stopped, so a person lowering the level, switching the model, moving
 * the checkout, or archiving, moving or deleting the thread never leaves it
 * acting as before. The folder authority the thread's Project grants (its
 * current binding and root, the thread's approved working folder, the extra
 * folders) is part of the terms too: a relink, an archive or a removed extra
 * folder touches no thread, and a session left running would keep reaching a
 * folder the Project no longer grants. A thread whose Project is not a local
 * active checkout Project can run no turn here.
 */
export function checkoutSessionTerms(
  thread: ThreadWithCheckout,
  project: Project | undefined,
  resolvedExtraFolders?: ReadonlyArray<string>,
): string | undefined {
  // `waiting` and `interrupted` are a turn's state after a restart; the
  // thread still runs turns.
  if (thread.lifecycle === "archived") return undefined;
  if (project?.type !== THREAD_ROUTE.checkout || project.lifecycle !== "active") return undefined;
  let workingFolder: string | undefined;
  try {
    workingFolder = approvedWorkingFolderRoot(project, thread.workingFolderId);
  } catch {
    workingFolder = undefined;
  }
  if (workingFolder === undefined) return undefined;
  return JSON.stringify([
    String(project.bindingHistory.at(-1)?.revisionId ?? ""),
    project.binding.canonicalRoot,
    ...(project.githubProfile ? [project.githubProfile] : []),
    workingFolder,
    [...(resolvedExtraFolders ?? projectExtraFolderRoots(project))].sort(),
    thread.executionPolicy,
    thread.autoApprove === true,
    thread.fullAccessSandbox === true,
    thread.permissionPersistence,
    thread.coordinator === true,
    thread.toolConstraints ?? [],
    String(thread.providerInstanceId),
    String(thread.modelId),
    thread.modelOptionValues ?? null,
    String(thread.projectId),
    String(thread.checkoutId),
    String(thread.bindingRevisionId),
    thread.workingFolderId === undefined ? null : String(thread.workingFolderId),
    thread.workingDirectory ?? null,
  ]);
}

type InputSettledResolution = Extract<
  CodeOperationEvent,
  { readonly kind: "input-settled" }
>["resolution"];

/** The asks an operation left open, where its rows end, and whether it still runs. */
interface OperationAsks {
  readonly cursor: number;
  readonly unsettled: boolean;
  readonly asks: ReadonlyArray<{
    readonly ask: "question" | "approval";
    readonly requestId: string;
  }>;
  /** Whether a `running` result or state is on record: the turn reached its provider. */
  readonly launched: boolean;
  /** Whether a person's Stop marker is on record. */
  readonly stopMarked: boolean;
  /**
   * The newest state on record, from a state change or a result; `refused`
   * for a start refused before it ran. Undefined when none is.
   */
  readonly last:
    | {
        readonly state: "running" | "waiting" | "completed" | "interrupted" | "failed" | "refused";
        readonly failure?: CodeOperationFailure | undefined;
      }
    | undefined;
}

const DEAD_TURN_FAILURE = {
  category: "failed",
  message:
    "The provider session that asked ended when Octant stopped. Send a new message to continue.",
} as const;

/** The end of an old turn that waited on an agent that had already gone. */
const AGENT_GONE_FAILURE = { category: "failed", message: agentStoppedEarly() } as const;

/** The end of a turn a restart cut off before it reached its provider. */
const RESTART_UNLAUNCHED_FAILURE = {
  category: "failed",
  message:
    "Octant restarted before this turn reached its provider, so its message was never sent. Send it again.",
  cause: "restart",
} as const;

const RESTART_FAILURE = {
  category: "failed",
  message:
    "Octant restarted while this turn was running, so it did not finish. Send a new message to continue.",
  // A workflow reads a cut-off only from this cause, so no other interruption
  // of its turn reads as one.
  cause: "restart",
} as const;

/** The same two ends for a workflow step's turn, which its run goes on with, not a new message. */
const WORKFLOW_RESTART_UNLAUNCHED_FAILURE = {
  ...RESTART_UNLAUNCHED_FAILURE,
  message:
    "Octant restarted before this turn reached its provider, so its message was never sent. Continue it from its workflow run.",
} as const;

const WORKFLOW_RESTART_FAILURE = {
  ...RESTART_FAILURE,
  message:
    "Octant restarted while this turn was running, so it did not finish. Continue it from its workflow run.",
} as const;

/**
 * The call that proposed a plan, once the person approved it. Approving closes
 * the session, so the call is cut off and reported as cancelled or failed, but
 * it did what it was for.
 */
function approvedPlanCall(active: ActiveTurn, event: CodeOperationEvent): CodeOperationEvent {
  return active.planApproved === true &&
    event.kind === "tool-activity" &&
    event.state === "failed" &&
    event.toolName.endsWith(PROPOSE_PLAN_TOOL_NAME)
    ? { ...event, state: "completed", summary: "The plan was approved." }
    : event;
}

function normalizedOperationEvent(
  event: CheckoutTurnEvent,
  active: ActiveTurn,
  evidence: CodeOperationEvidencePort,
  uuid: () => string,
  planRef?: RecordedThreadPlanRef,
  formattedPlan?: string,
): CodeOperationEvent | undefined {
  if (event.category === "message" || event.category === "reasoning") {
    return {
      kind: "provider-content",
      channel: event.category,
      content: evidence.put(event.text ?? " "),
    };
  }
  if (event.category === "approval" && event.requestId !== undefined) {
    const approvalId = CodeApprovalId.make(uuid());
    active.approvals.set(String(approvalId), event.requestId);
    active.requestWait.open(event.requestId, event.toolCallId);
    if (event.levelChange !== undefined) {
      const change = levelChangeTarget(active.thread, event.levelChange.kind);
      active.levelChanges.set(String(approvalId), {
        kind: event.levelChange.kind,
        ...change,
        ...(planRef === undefined ? {} : { planRef }),
      });
      const planText =
        event.levelChange.plan ??
        formattedPlan ??
        (event.levelChange.structuredPlan === undefined
          ? undefined
          : formatProviderProposedPlan(event.levelChange.structuredPlan));
      return {
        kind: "approval-requested",
        approvalId,
        action: "level-change",
        summary:
          boundProviderSummary(event.text ?? "The agent asks to change this thread's level.") ??
          "The agent asks to change this thread's level.",
        levelChange: {
          to: change.to,
          ...(planText === undefined ? {} : { plan: evidence.put(planText) }),
        },
        ...(event.levelChange.kind === "exit-plan" && event.levelChange.structuredPlan !== undefined
          ? { answers: { reason: true } }
          : {}),
      };
    }
    return {
      kind: "approval-requested",
      approvalId,
      action: "provider-tool",
      summary:
        boundProviderSummary(event.text ?? "Provider approval requested.") ??
        "Provider approval requested.",
      ...(event.toolCallId === undefined ? {} : { toolCallId: event.toolCallId }),
      // A provider runtime's own tool call: its denial may carry a reason, and
      // where the thread keeps answers for its session, an allow the driver
      // can keep may be kept.
      answers: {
        reason: true,
        ...(event.sessionAnswer !== undefined &&
        active.thread.permissionPersistence === "current-session"
          ? { session: event.sessionAnswer }
          : {}),
      },
    };
  }
  // The provider's own reviewer answered a call itself. It is journaled under
  // the provider's name beside the tool rows, and nobody was asked.
  if (event.category === "review" && event.verdict !== undefined) {
    return {
      kind: "approval-reviewed",
      summary: boundProviderSummary(event.text ?? "Tool call") ?? "Tool call",
      decision: {
        reviewer: "provider",
        verdict: event.verdict,
        ...(event.toolCallId === undefined ? {} : { toolCallId: event.toolCallId }),
        ...(event.riskLevel === undefined ? {} : { riskLevel: event.riskLevel }),
        // Sanitizing can lengthen the text (a path becomes a placeholder), and
        // the journal refuses a reason past its bound.
        ...(event.reason === undefined
          ? {}
          : { reason: Array.from(event.reason).slice(0, MAX_SHIELD_REASON_LENGTH).join("") }),
        decidedAt: event.occurredAt,
      },
    };
  }
  if (event.category === "question" && event.requestId !== undefined) {
    active.questions.add(event.requestId);
    active.requestWait.open(event.requestId);
    if (event.secret === true) active.secretQuestions.add(event.requestId);
    else active.questionPrompts.set(event.requestId, event.text ?? "");
    if (event.questionnaire !== undefined)
      active.providerQuestionnaires.set(event.requestId, event.questionnaire);
    const offered = boundProviderInputOptions(event.options ?? []);
    const hidden = offered.length - MAX_QUESTION_OPTIONS;
    // Said after the bounded text, so a long prompt never cuts the note away.
    const note =
      hidden > 0
        ? ` (${String(hidden)} more choices are not shown; write your answer instead.)`
        : "";
    const prompt =
      boundProviderText(
        event.text ?? "Provider input requested.",
        MAX_PROVIDER_INPUT_PROMPT_BYTES - new TextEncoder().encode(note).byteLength,
        "",
      ) ?? "Provider input requested.";
    return {
      kind: "input-requested",
      requestId: event.requestId,
      prompt: `${prompt}${note}`,
      options: offered.slice(0, MAX_QUESTION_OPTIONS),
      ...(event.questionnaire === undefined ? {} : { questionnaire: event.questionnaire }),
      ...(event.secret === true ? { secret: true } : {}),
    };
  }
  if (
    event.category === "observation" &&
    event.providerKind === "file-change" &&
    event.path !== undefined
  ) {
    return {
      kind: "file-change",
      path: decodeCodeRelativePath(event.path),
      change: (event.change ?? "modified") as "created" | "modified" | "deleted",
      reconciled: event.reconciliation?.status === "confirmed",
    };
  }
  if (event.category === "observation" && event.providerKind === "diff") {
    return {
      kind: "diff",
      content: evidence.put(event.text ?? " "),
      reconciled: event.reconciliation?.status === "confirmed",
    };
  }
  // The provider's word on how a tool ended is an observation, never proof,
  // but it is still the only thing that closes the tool row the start opened.
  if (
    event.category === "observation" &&
    (event.providerKind === "tool-success" || event.providerKind === "tool-failure") &&
    event.toolCallId !== undefined &&
    event.toolName !== undefined
  ) {
    const summary = event.text === undefined ? undefined : boundProviderSummary(event.text);
    return {
      kind: "tool-activity",
      toolCallId: event.toolCallId,
      toolName: event.toolName,
      state: event.providerKind === "tool-success" ? "completed" : "failed",
      ...(summary === undefined ? {} : { summary }),
      ...(event.providerKind === "tool-success" && event.published !== undefined
        ? { published: event.published }
        : {}),
      ...(event.forgeReferences === undefined ? {} : { forgeReferences: event.forgeReferences }),
    };
  }
  if (event.category === "usage")
    return {
      kind: "usage",
      inputTokens: event.inputTokens ?? 0,
      outputTokens: event.outputTokens ?? 0,
      ...(event.costUsd === undefined ? {} : { costUsd: event.costUsd }),
      ...(event.cost === undefined ? {} : { cost: event.cost }),
      ...(event.cacheReadInputTokens === undefined
        ? {}
        : { cacheReadInputTokens: event.cacheReadInputTokens }),
      ...(event.cacheWriteInputTokens === undefined
        ? {}
        : { cacheWriteInputTokens: event.cacheWriteInputTokens }),
      ...(event.reasoningTokens === undefined ? {} : { reasoningTokens: event.reasoningTokens }),

      ...(event.contextWindow === undefined ? {} : { contextWindow: event.contextWindow }),
      ...(event.contextTokens === undefined ? {} : { contextTokens: event.contextTokens }),
      ...(event.autoCompactThreshold === undefined
        ? {}
        : { autoCompactThreshold: event.autoCompactThreshold }),
      ...(event.contextBreakdown === undefined ? {} : { contextBreakdown: event.contextBreakdown }),
    };
  if (event.category === "provider-limit" && event.text !== undefined)
    return {
      kind: "provider-limit",
      window: event.text,
      status: (event.status ?? "allowed") as "allowed" | "warning" | "exhausted",
      ...(event.utilization === undefined ? {} : { utilization: event.utilization }),
      ...(event.resetsAt === undefined
        ? {}
        : { resetsAt: event.resetsAt as CodeOperationEventFrame["occurredAt"] }),
    };
  if (event.category === "task-progress")
    return {
      kind: "task-progress",
      taskId: event.requestId ?? "provider-task",
      state: event.status === "in-progress" ? "running" : ((event.status ?? "waiting") as never),
      summary:
        boundProviderSummary(event.text ?? "Provider task progress.") ?? "Provider task progress.",
      ...(event.runningText === undefined
        ? {}
        : { runningSummary: boundProviderSummary(event.runningText) }),
    };
  if (event.category === "task-list")
    return {
      kind: "task-list",
      // The panel keeps at most this many tasks, and the journal bounds the list to match.
      taskIds: (event.taskIds ?? []).slice(0, MAX_THREAD_TASKS_PER_TURN),
    };
  if (event.category === "child-activity")
    return {
      kind: "child-activity",
      ...(event.childObservation === undefined ? {} : { observation: event.childObservation }),
      childId: event.requestId ?? "provider-child",
      state: (event.status ?? "waiting") as never,
      summary:
        boundProviderSummary(event.text ?? "The provider reported agent activity.") ??
        "The provider reported agent activity.",
    };
  if (event.category === "tool") {
    const summary = event.text === undefined ? undefined : boundProviderSummary(event.text);
    // What the runtime named the call to do, kept apart from its progress
    // text so an approval for the call can show it. A start carries it, or
    // for a streamed start the progress that followed once its input arrived.
    const argument =
      (event.status === "started" || event.status === "in-progress") && event.argument !== undefined
        ? boundProviderSummary(event.argument)
        : undefined;
    return {
      kind: "tool-activity",
      toolCallId: event.toolCallId ?? event.requestId ?? "provider-tool",
      toolName: event.toolName ?? "provider-tool",
      state:
        event.status === "provider-claimed-failure" ||
        event.status === "failed" ||
        event.status === "interrupted"
          ? "failed"
          : event.status === "completed"
            ? "completed"
            : event.status === "started"
              ? "started"
              : "running",
      ...(summary === undefined ? {} : { summary }),
      ...(argument === undefined ? {} : { argument }),
      ...(event.status === "completed" && event.outsideContent !== undefined
        ? { outsideContent: event.outsideContent }
        : {}),
      ...(event.status === "completed" && event.routine !== undefined
        ? { routine: event.routine }
        : {}),
      ...(event.sentMessages === undefined ? {} : { sentMessages: event.sentMessages }),
      ...(event.status === "completed" && event.canvasPreview !== undefined
        ? { canvasPreview: event.canvasPreview }
        : {}),
      ...(event.status === "completed" && event.connectorApp !== undefined
        ? { connectorApp: event.connectorApp }
        : {}),
      // An app-managed call that ended carries the bounds the host measured
      // around its execute call; a provider-ended call has none and keeps
      // the stamp-derived interval.
      ...(event.callTiming === undefined ? {} : { timing: event.callTiming }),
    };
  }
  if (
    event.category === "retry" &&
    event.attempt !== undefined &&
    event.maxAttempts !== undefined &&
    event.delayMs !== undefined &&
    event.status !== undefined
  ) {
    const reason = event.status;
    if (
      reason === "rate-limited" ||
      reason === "unavailable" ||
      reason === "stream-interrupted" ||
      reason === "empty-completion"
    ) {
      return {
        kind: "provider-retry",
        attempt: event.attempt,
        maxAttempts: event.maxAttempts,
        delayMs: event.delayMs,
        reason,
        announcedAt: event.occurredAt,
      };
    }
  }
  if (
    event.category === "runtime-turn" &&
    (event.status === "background-task" || event.status === "person-message")
  ) {
    return { kind: "runtime-turn-started", trigger: event.status };
  }
  if (event.category === "completion")
    return {
      kind: "operation-state",
      state: "completed",
      ...(event.nativeAnchor === undefined ? {} : { nativeAnchor: event.nativeAnchor }),
    };
  if (event.category === "waiting") return { kind: "operation-state", state: "waiting" };
  if (event.category === "interruption") {
    // The provider's sentence is the only reason the person will ever see, so
    // the journaled frame carries it; a forced stop's own reason wins over the
    // provider's generic cancellation copy, exactly like the outcome path.
    const reason = withLostTextNote(active, active.interruptMessage ?? event.text);
    const message =
      reason === undefined
        ? undefined
        : boundProviderFailureMessage(
            sanitizeProviderText(reason, active.checkoutRoot, active.secrets),
          );
    return {
      kind: "operation-state",
      state: "interrupted",
      ...(message === undefined ? {} : { failure: { category: "failed", message } }),
    };
  }
  // The provider's sentence is the only reason the person will ever see:
  // without it the transcript said "The provider turn failed" and nothing
  // else, whatever the driver had refused with.
  if (event.category === "failure") {
    const failureText = withLostTextNote(active, event.text);
    const message =
      failureText === undefined ? undefined : boundProviderFailureMessage(failureText);
    return {
      kind: "operation-state",
      state: "failed",
      ...(message === undefined ? {} : { failure: { category: "failed", message } }),
    };
  }
  return undefined;
}

/** The stop's note that streamed reply text was lost, once any flush has failed. */
function lostTextNote(active: ActiveTurn): string | undefined {
  if (active.deltaFlushFailure === undefined) return undefined;
  return (
    evidenceCapacityFailure(active.deltaFlushFailure.error)?.message ??
    "Some streamed reply text could not be saved."
  );
}

/**
 * A stop's reason with the lost-text note appended once. Stops that settle
 * through the runner (the folder going away, a provider-reported failure)
 * never pass #flushBeforeStop, so the note is added where the terminal state
 * is built; a reason that already carries it is left alone.
 */
function withLostTextNote(active: ActiveTurn, reason: string | undefined): string | undefined {
  const note = lostTextNote(active);
  if (note === undefined) return reason;
  if (reason === undefined) return note;
  return reason.includes(note) ? reason : `${reason} ${note}`;
}

const FAILURE_MESSAGE_SUFFIX = "\n[Provider failure message truncated.]";
const SUMMARY_SUFFIX = " [truncated]";
const MAX_PROVIDER_INPUT_PROMPT_BYTES = 8 * 1024;
// `CodeOperationEvent`'s `input-requested` accepts choices of at most this many
// bytes each. The person is shown the first `MAX_QUESTION_OPTIONS`, the ceiling
// every question path shares, and the prompt says how many more there were.
const MAX_PROVIDER_INPUT_OPTION_BYTES = 1_024;

/**
 * What the person is offered to click on a provider's question. Blank labels
 * are dropped rather than invented into something, and a question left with
 * none stays a free-text question.
 */
function boundProviderInputOptions(options: ReadonlyArray<string>): ReadonlyArray<string> {
  return options.flatMap(
    (label) => boundProviderText(label, MAX_PROVIDER_INPUT_OPTION_BYTES, "") ?? [],
  );
}

/**
 * `CodeOperationFailure` accepts at most
 * `MAX_CODE_OPERATION_FAILURE_MESSAGE_BYTES` of trimmed, non-empty UTF-8. A
 * provider sentence that is longer, blank, or untrimmed would make the whole
 * `operation-state` frame invalid when the event store validates it, so the
 * reason it was carrying would never be journaled at all. Bounding it here
 * keeps the reason; only a message with nothing left to say is dropped.
 */
function boundProviderText(text: string, maxBytes: number, suffix: string): string | undefined {
  const trimmed = text.trim();
  if (trimmed === "") return undefined;
  const bytes = new TextEncoder().encode(trimmed);
  if (bytes.byteLength <= maxBytes) return trimmed;
  const suffixBytes = new TextEncoder().encode(suffix).byteLength;
  const head = new TextDecoder()
    .decode(bytes.slice(0, maxBytes - suffixBytes))
    // Slicing bytes can cut a multi-byte character in half; the decoder leaves
    // a replacement character behind that is wider than the bytes it replaced.
    .replace(/\uFFFD+$/, "")
    .trimEnd();
  return head === "" ? undefined : `${head}${suffix}`;
}

const boundProviderFailureMessage = (text: string): string | undefined =>
  boundProviderText(text, MAX_CODE_OPERATION_FAILURE_MESSAGE_BYTES, FAILURE_MESSAGE_SUFFIX);

// Tool inputs, approval descriptions, and task text are provider-sized (an
// ACP terminal command can carry a whole heredoc); the journal only keeps the
// head of one that will not fit, never the turn's failure.
/** What Allow for this session covers on a device card, said on the card itself. */
const DEVICE_SESSION_OFFER =
  "Allow for this session covers every Simulator and emulator action on this thread while it stays at this access level.";

function boundProviderSummary(text: string): string | undefined {
  return boundProviderText(text, MAX_CODE_OPERATION_SUMMARY_BYTES, SUMMARY_SUFFIX);
}

/** Stands where a provider's text named the folder the checkout is in. */
const CHECKOUT_PLACEHOLDER = "[CHECKOUT]";

/**
 * The one treatment every provider-authored string gets before it is journaled:
 * the checkout root and the turn's secrets are replaced. Event text and a
 * typed failure's message share it, so neither has a path the other lacks.
 */
function sanitizeProviderText(value: string, checkoutRoot: string, secrets: readonly string[]) {
  let sanitized = value.replaceAll(checkoutRoot, CHECKOUT_PLACEHOLDER);
  for (const secret of secrets) sanitized = sanitized.replaceAll(secret, "[REDACTED]");
  return sanitized;
}

function sanitizeProviderEvent(
  event: ProviderRuntimeEvent,
  checkoutRoot: string,
  secrets: readonly string[],
): ProviderRuntimeEvent {
  const sanitize = (value: unknown): unknown => {
    if (typeof value === "string") return sanitizeProviderText(value, checkoutRoot, secrets);
    if (Array.isArray(value)) return value.map(sanitize);
    if (typeof value !== "object" || value === null) return value;
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, sanitize(child)]));
  };
  if (event.kind === "file-change") {
    if (!isAbsolute(event.path)) return sanitize(event) as ProviderRuntimeEvent;
    const relativePath = relative(checkoutRoot, event.path);
    if (relativePath.startsWith("..") || relativePath === "" || relativePath.includes(`..${sep}`))
      throw new Error("Provider path is outside checkout.");
    return sanitize({ ...event, path: relativePath.split(sep).join("/") }) as ProviderRuntimeEvent;
  }
  return sanitize(event) as ProviderRuntimeEvent;
}

/**
 * What an answer the turn took reports. A turn a cancel or an earlier stop
 * already interrupted cannot act on the answer, so it is refused with that
 * reason.
 */
function answeredTurnState(state: ActiveTurn["state"]): ReturnType<typeof turnState> {
  return state === "interrupted"
    ? turnState("interrupted", {
        category: "failed",
        message: "The turn that asked has ended. Send a new message to continue.",
      })
    : turnState(state);
}

/**
 * Whether a turn's journaled state still reads as under way. A `waiting` that
 * names a usage limit is how that turn ended: nothing was cut off.
 */
function readsCutOff(recorded: {
  readonly state: string;
  readonly failure?: { readonly usageLimit?: unknown } | undefined;
}): boolean {
  if (recorded.state === "running") return true;
  return recorded.state === "waiting" && recorded.failure?.usageLimit === undefined;
}

function turnState(
  state: ActiveTurn["state"],
  failure?: { readonly category: "failed"; readonly message: string },
): {
  state: ActiveTurn["state"];
  failure?: { readonly category: "failed"; readonly message: string };
} {
  return failure === undefined ? { state } : { state, failure };
}

/**
 * The thread's pull-request calls, through the forge router. Without a router
 * (a test, or a caller with only `gh`), one is built over that `gh` with no
 * admitted Enterprise hosts.
 */
function createPullRequestPort(options: CodeOperationRuntimeOptions): CodeOperationPullRequestPort {
  const router =
    options.forgeRouter ??
    createForgeRouter({
      github: createGithubForgeBridge({
        ...(options.ghExecutable === undefined ? {} : { ghExecutable: options.ghExecutable }),
        admittedHosts: () => new Set(),
        ...(options.inheritedEnvironment === undefined
          ? {}
          : { inheritedEnvironment: options.inheritedEnvironment }),
      }),
    });
  return router.threadScoped(options.resolvePullRequestTarget);
}

/**
 * Read the Project checkout a run would come home to, as it stands now.
 *
 * The path comes from the host, which knows the Project binding; the branch and
 * cleanliness are observed here, immediately before the merge gate reads them.
 * A checkout that cannot be observed is reported unavailable, which the gate
 * treats as a refusal rather than as permission.
 */
function baseCheckoutResolver(
  git: GitService,
  resolveRoot: (thread: ThreadWithCheckout) => Promise<string | undefined>,
): NonNullable<CodeOperationServiceOptions["resolveBaseCheckout"]> {
  return async (thread) => {
    const checkoutRoot = await resolveRoot(thread).catch(() => undefined);
    if (checkoutRoot === undefined) return { status: "unavailable" };
    const observed = await git.observe(checkoutRoot);
    if (observed.status !== "ready") return { status: "unavailable" };
    return {
      status: "observed",
      checkoutRoot: observed.checkoutRoot,
      branch: observed.head.kind === "branch" ? observed.head.name : undefined,
      clean: observed.changedPaths.length === 0,
    };
  };
}

function codeOperationGitPort(git: GitService): CodeOperationGitPort {
  return {
    remoteHead: (input, signal) => git.remoteHead(input, signal),
    observe: async ({ checkoutRoot, maxDiffBytes, ...options }) =>
      mapGitObservation(
        await git.observe(
          checkoutRoot,
          undefined,
          Object.keys(options).length ? options : undefined,
        ),
        maxDiffBytes,
      ),
    observeRemotes: async ({ checkoutRoot }) => {
      const remotes = await git.observeRemotes(checkoutRoot);
      return remotes?.map((remote) => ({
        name: remote.name,
        fetch:
          remote.fetchUrl.length === 0
            ? { kind: "local" as const }
            : { kind: "network" as const, url: remote.fetchUrl },
        push:
          remote.pushUrl.length === 0
            ? { kind: "local" as const }
            : { kind: "network" as const, url: remote.pushUrl },
      }));
    },
    prepareHunks: (input) => git.prepareHunks(input),
    applyHunks: (input) => git.applyHunks(input),
    stage: (input) => git.stage(input),
    discard: (input) => git.discard(input),
    commit: (input) =>
      git.commit({
        ...input,
        stagedSummary: input.stagedSummary.map((entry) => ({
          path: entry.path,
          index: entry.index,
          worktree: entry.worktree,
          ...(entry.originalPath === undefined ? {} : { originalPath: entry.originalPath }),
        })),
      }),
    push: async (input) => {
      const result = await git.push(input);
      if (result.status !== "rejected") return result;
      // Only refusals the wire names can reach the person; the rest of Git's
      // reasons become the one that says the same thing.
      switch (result.reason) {
        case "branch-mismatch":
        case "detached-head":
        case "unborn-head":
          return { status: "rejected", reason: "unconfirmed-target" };
        case "remote-unavailable":
          return { status: "rejected", reason: "invalid-remote" };
        default:
          return result;
      }
    },
    branchWorktree: (input) =>
      git.branchWorktree(input.checkoutRoot, input.branch, undefined, input.remote),
    switchBranch: (input) => git.switchBranch(input),
    createBranch: (input) => git.createBranch(input),
    pull: async (input) => {
      const result = await git.pull(input);
      if (result.status !== "rejected") return result;
      // A pull names only refusals the pane can explain: a branch the remote
      // lacks, one that diverged, or a checkout that changed or holds no
      // branch since the person looked.
      switch (result.reason) {
        case "remote-unavailable":
        case "no-remote-branch":
          return { status: "rejected", reason: "no-remote-branch" };
        case "not-fast-forward":
        case "index-locked":
        case "invalid-remote":
          return { status: "rejected", reason: result.reason };
        case "detached-head":
        case "unborn-head":
        case "invalid-branch":
          return { status: "rejected", reason: "invalid-branch" };
        default:
          return { status: "rejected", reason: "stale-state" };
      }
    },
    unstage: (input) => git.unstage(input),
    checkpoint: (input) => git.checkpoint(input),
    restoreCheckpoint: (input) => git.restoreCheckpoint(input),
    changesSince: (input, signal) => git.changesSince(input, signal),
    readTreeChanges: (input) => git.readTreeChanges(input),
    compareBranch: (input) => git.compareBranch(input),
    readBranchDiff: async (input) => {
      const result = await git.readDiff({
        checkoutRoot: input.checkoutRoot,
        scope: { kind: "branch", baseRef: input.baseRef },
        ...(input.ignoreWhitespace === true ? { ignoreWhitespace: true } : {}),
      });
      return result.status === "ready"
        ? {
            status: "ready",
            paths: result.paths,
            diff: result.diff.text,
            diffTruncated: result.diff.truncated,
          }
        : { status: "unavailable" };
    },
    mergeRun: async (input) => {
      const result = await git.mergeBranch({
        checkoutId: input.checkoutRoot,
        checkoutRoot: input.checkoutRoot,
        branch: input.branch,
        executionPolicy: input.executionPolicy,
        ...(input.current === undefined ? {} : { current: input.current }),
      });
      return result.status === "applied"
        ? { status: "applied", ...(result.oid === undefined ? {} : { oid: result.oid }) }
        : result.status === "rejected"
          ? { status: "rejected", reason: result.reason }
          : { status: result.status };
    },
  } as CodeOperationGitPort;
}

/**
 * Draft delivery text from the change the checkout already shows.
 *
 * The diff is read here rather than trusted from the renderer, so the model
 * only ever sees what this host observed. A checkout with nothing to describe,
 * or a thread whose provider cannot be resolved, reports unavailable instead
 * of asking a model to invent a message.
 */
async function draftDeliveryText(
  options: CodeOperationRuntimeOptions,
  git: GitService,
  input: GitDraftInput,
): Promise<CodeGitDraftResult> {
  const observed = await git.observe(input.checkoutRoot);
  if (observed.status !== "ready") return { status: "unavailable" };
  const review = input.reviewedPullRequest;
  if (
    review !== undefined &&
    (observed.head.kind !== "branch" ||
      observed.head.name !== review.headBranch ||
      observed.head.oid !== review.headSha)
  )
    return { status: "unavailable" };
  // Each purpose gets the changes it is actually about. The working-tree diff
  // is neither: it would let a commit message describe unstaged work that the
  // commit will not carry, and it would call a branch whose changes are already
  // committed empty.
  const scoped = await readDraftDiff(
    git,
    observed,
    input,
    options.admittedGithubHosts?.() ?? new Set(),
  );
  if (scoped.status !== "ready" || scoped.paths.length === 0) return { status: "unavailable" };
  if (scoped.diff.text.trim().length === 0) return { status: "unavailable" };
  if (options.modelRule?.(String(input.thread.id), input.thread) !== undefined)
    return { status: "unavailable" };
  const instance = options.readProviderInstance?.(input.thread.providerInstanceId);
  if (personalSignInRefusals(instance)?.refusesBackgroundModelCalls !== undefined)
    return { status: "unavailable" };
  const driver = await options.resolveProviderDriver(input.thread);
  if (driver === undefined) return { status: "unavailable" };
  const diff = boundedDiff(scoped.diff.text);
  const paths = scoped.paths;
  const template =
    input.purpose === "pull-request"
      ? await threadPullRequestTemplate(options, git, input)
      : undefined;
  const draft = await draftGitText(
    {
      driver,
      instanceId: input.thread.providerInstanceId,
      modelId: input.thread.modelId,
      sessionId: options.uuid() as ReturnType<typeof decodeProviderSessionId>,
      projectRoot: input.checkoutRoot,
    },
    {
      purpose: input.purpose,
      ...(observed.head.kind === "branch" ? { branch: observed.head.name } : {}),
      diff: diff.text,
      diffTruncated: diff.truncated || scoped.diff.truncated,
      paths,
      ...(template?.status === "found" ? { template } : {}),
    },
  );
  if (input.purpose !== "pull-request" || draft.status !== "drafted") return draft;
  const issues = options.linkedIssues?.(input.thread.id) ?? [];
  if (issues.length === 0) return draft;
  const body = withLinkedIssueReferences({
    body: draft.body ?? "",
    issues,
    baseRepository: input.thread.deliveryTarget.proposedBaseRepository,
    baseHost: (await options.repositoryHost?.(input.thread.projectId)) ?? "github.com",
  });
  return body.length === 0 ? draft : { ...draft, body };
}

type GitDraftInput = Parameters<NonNullable<CodeOperationGitPort["draft"]>>[0];

function draftTarget({
  thread,
  reviewedPullRequest,
}: Pick<GitDraftInput, "thread" | "reviewedPullRequest">) {
  // A stack or a retarget can change the base after the thread was created.
  return reviewedPullRequest === undefined
    ? thread.deliveryTarget
    : { ...thread.deliveryTarget, proposedBaseBranch: reviewedPullRequest.baseBranch };
}

async function threadPullRequestTemplate(
  options: CodeOperationRuntimeOptions,
  git: GitService,
  input: Omit<GitDraftInput, "purpose">,
  signal?: AbortSignal,
): Promise<PullRequestTemplateRead> {
  // The usual tool lookup can contact GitLab. Template discovery stays local.
  const forge = await options
    .projectForge?.(input.thread.projectId, "local")
    .catch(() => "unknown");
  if (forge !== undefined) return { status: "unavailable", reason: "unreadable" };
  return readPullRequestTemplate(
    git,
    {
      checkoutRoot: input.checkoutRoot,
      target: draftTarget(input),
      admittedHosts: options.admittedGithubHosts?.() ?? new Set(),
    },
    signal,
  );
}

/**
 * The slice of the checkout each kind of draft describes.
 *
 * A commit describes the index. A pull request describes what the branch has
 * committed since it left its base, which is why the base is tried as a
 * remote-tracking ref first and as a local branch second: the remote's copy is
 * what the pull request will actually be opened against, and the local branch
 * is the honest fallback on a checkout that has never fetched.
 */
async function readDraftDiff(
  git: GitService,
  observed: Extract<GitObservationResult, { readonly status: "ready" }>,
  input: GitDraftInput,
  admittedHosts: ReadonlySet<string>,
): Promise<GitScopedDiffResult> {
  const checkoutRoot = observed.checkoutRoot;
  if (input.purpose === "commit-message")
    return await git.readDiff({ checkoutRoot, scope: { kind: "staged" } });
  const target = draftTarget(input);
  // A fork may push to origin but fetch the base only from upstream.
  // Use the same repository and remote precedence as template discovery.
  for (const baseRef of templateBaseRefs(target, observed.remotes, admittedHosts)) {
    // Keep both Git reads on the reviewed commit even if HEAD moves after observation.
    const result = await git.readDiff({
      checkoutRoot,
      scope: {
        kind: "branch",
        baseRef,
        ...(input.reviewedPullRequest === undefined
          ? {}
          : { headOid: input.reviewedPullRequest.headSha }),
      },
    });
    if (result.status === "ready") return result;
  }
  return { status: "unavailable" };
}

function mapGitObservation(
  result: GitObservationResult,
  maxDiffBytes: number,
): Awaited<ReturnType<CodeOperationGitPort["observe"]>> {
  if (result.status !== "ready") return result;
  const diff = Buffer.from(result.diff.text, "utf8").subarray(0, maxDiffBytes).toString("utf8");
  return {
    status: "ready",
    head: result.head,
    stateToken: result.stateToken,
    statusEntries: result.statusEntries,
    changedPaths: result.changedPaths,
    insertions: result.insertions,
    deletions: result.deletions,
    diff,
    diffTruncated: result.diff.truncated || diff !== result.diff.text,
    remotes: result.remotes.map((remote) => ({
      name: remote.name,
      fetch: mapRemoteEndpoint(remote.fetchUrl),
      push: mapRemoteEndpoint(remote.pushUrl),
    })),
    upstream: result.upstream,
    worktrees: result.worktrees.flatMap((worktree) => {
      if (worktree.head === null) return [];
      const branch = worktree.branch?.startsWith("refs/heads/")
        ? worktree.branch.slice("refs/heads/".length)
        : undefined;
      // Git reports an all-zero object for a worktree whose branch has no
      // commits yet; that is an unborn head, not an object anyone can resolve.
      const unborn = /^0+$/.test(worktree.head);
      if (unborn && branch === undefined) return [];
      return [
        {
          checkoutId: checkoutIdForPath(worktree.path),
          head: unborn
            ? { kind: "unborn" as const, name: branch! }
            : branch === undefined
              ? { kind: "detached" as const, oid: worktree.head }
              : { kind: "branch" as const, name: branch, oid: worktree.head },
          state: worktree.locked
            ? ("locked" as const)
            : worktree.prunable
              ? ("prunable" as const)
              : worktree.bare
                ? ("unavailable" as const)
                : ("active" as const),
        },
      ];
    }),
  };
}

function mapRemoteEndpoint(value: string) {
  if (isAbsolute(value) || value.startsWith("./") || value.startsWith("../"))
    return { kind: "local" as const };
  const scp = /^(?<authority>[^/:\s]+@[^/:\s]+):(?<path>\S+)$/.exec(value);
  const authority = scp?.groups?.authority;
  const path = scp?.groups?.path;
  if (authority !== undefined && path !== undefined)
    return {
      kind: "network" as const,
      url: `ssh://${authority}/${path.replace(/^\/+/, "")}`,
    };
  try {
    const url = new URL(value);
    if (url.protocol === "ssh:" || url.protocol === "https:")
      return { kind: "network" as const, url: url.toString() };
  } catch {
    // Git accepts relative filesystem remotes as well as URLs.
  }
  return { kind: "local" as const };
}

function checkoutIdForPath(path: string) {
  const digest = createHash("sha256").update("octant-code-checkout\0").update(path).digest("hex");
  return decodeCodeCheckoutId(
    `${digest.slice(0, 8)}-${digest.slice(8, 12)}-5${digest.slice(13, 16)}-a${digest.slice(17, 20)}-${digest.slice(20, 32)}`,
  );
}

/**
 * The curated catalog and one runner, as the operation service asks for them.
 *
 * Resolving the entry here — not in the service, and never from the command —
 * is what keeps the published catalog the only set of generators a thread can
 * reach.
 */
function scaffoldRunnerPort(runner: ScaffoldRunner): CodeOperationScaffoldPort {
  return {
    entry: (scaffoldId) =>
      CURATED_SCAFFOLDS.find((candidate) => String(candidate.id) === scaffoldId),
    run: (input) => runner.run(input),
  };
}

function concatenatedOutput(stdout: Uint8Array, stderr: Uint8Array): Uint8Array {
  const combined = new Uint8Array(stdout.byteLength + stderr.byteLength);
  combined.set(stdout, 0);
  combined.set(stderr, stdout.byteLength);
  return combined;
}

function forkPointFrom(checkpoint: {
  readonly worktree: string;
  readonly index: string;
  readonly head?: string | undefined;
}): CodeForkPoint {
  // A worktree starts from a commit; a repository with none has nowhere to start.
  if (checkpoint.head === undefined) return { status: "refused", reason: "no-commits" };
  return {
    status: "resolved",
    head: checkpoint.head,
    files: { worktree: checkpoint.worktree, index: checkpoint.index },
  };
}

/**
 * An imported thread's title: the runtime's own title for the session, or,
 * when it has none, one that names the session.
 */
export function importedThreadTitle(title: string | undefined, nativeSessionId: string): string {
  const own = Array.from(title?.trim() ?? "")
    .slice(0, MAX_CHECKOUT_THREAD_TITLE_LENGTH)
    .join("")
    .trim();
  return own.length > 0 ? own : `Imported session ${nativeSessionId.slice(0, 8)}`;
}
