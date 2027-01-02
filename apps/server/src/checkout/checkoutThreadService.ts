import type { ScopedWork } from "../coordinator/coordinatorScopeOrigins";
import type { CoordinatorScopeOrigin } from "@octant/contracts/code-operation-events";
import { THREAD_PROTOCOL, THREAD_ROUTE, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { THREAD_RESPONSE_MESSAGES } from "@octant/contracts/thread-responses";
import {
  CHECK_WAIT_STREAM,
  CHECK_WAIT_EVENT,
  type CheckWaitSession,
  type CheckResult,
} from "./codeCheckWaits";
import { basename } from "node:path";
import type { RepositoryAgentAction } from "./threadRepositoryTools";
import { ThreadRepositoryActivity } from "./threadRepositoryActivity";
import { askedInWindow, type ThreadModelRule } from "../threadModelRule";
import type { ProjectModelSelection } from "../providers/threadProviderMentions";
import { projectConversationId } from "./projectConversationBinding";
import {
  executeThreadRepositoryCommand,
  isThreadRepositoryCommand,
  selectedThreadRepositories,
  REPOSITORIES_SELECTED,
  REPOSITORY_SELECTION_STREAM,
  type ThreadRepositoryPorts,
} from "./threadRepositorySelections";
import { isExternalLinkedWorktreeCheckout } from "./codeCheckoutRootResolver";
import type { ExternalLinkedWorktreeDiscoveryResult } from "./externalLinkedWorktreeDiscovery";
import type { ExternalLinkedWorktreeStore } from "./externalLinkedWorktreeStore";
import { sameHostPath } from "./hostPaths";
import { deriveExistingWorktreeCheckoutId } from "./repositoryIdentity";
import type { ProjectForgeHost } from "../github/projectForgeHost";
import type {
  CoordinatorChange,
  CoordinatorDirectionPreviewed,
  CoordinatorDirectionRefusal,
  CoordinatorScope,
} from "@octant/contracts";
import type { CoordinatorChangePlan } from "../coordinator/coordinatorService";
import { type CleanedUpWorktreeStanding } from "@octant/domain/code-worktree-cleanup-policy";
import {
  decodeImageGenerationScopeId,
  decodeThreadWorkingDirectory,
  GlobalSequence,
  MAX_FOLDERLESS_TRANSCRIPT_SEARCH_QUERY_LENGTH,
  type CheckoutTranscriptSearch,
  type ThreadFinishedReceipt,
  type ThreadTouchedIssue,
  type ThreadTouchedIssues,
  type ThreadIssueLinkRefusal,
  type ThreadIssueLinksResult,
  type LinkedIssueRef,
  type LinkedIssueSource,
  type ThreadLinkedIssue,
  type ThreadUsageLimited,
  type ProviderUsageLimit,
  MAX_CHECKOUT_THREAD_LINKED_PULL_REQUESTS,
  MAX_CHECKOUT_THREAD_UNLINKED_PULL_REQUESTS,
} from "@octant/contracts";
import { composeThreadTouchedIssues } from "@octant/domain/thread-board-pull-request-policy";
import { parseLinkedIssueReference } from "@octant/domain/tracker-issue-write-policy";
import type { LinkIssueOutcome, UnlinkIssueOutcome } from "../trackerIssues/threadLinkedIssueStore";
import type { ImageJobProjection } from "../image/imageJobProjection";
import { decodeCodeOperationEventFrame } from "@octant/contracts/code-operation-events";
import { latestProviderTurn } from "../turnDecisions/checkoutTurnDecisions";
import { approvedWorkingFolderRoot } from "../approvedWorkingFolders";
import {
  type ArchivedThreadsPosition,
  decodeArchivedThreadsCursor,
  isArchivedThreadsLimit,
  pageOfArchivedThreads,
} from "../archivedThreadsPage";
import type { ConversationInputPolicy } from "@octant/contracts/conversation-inputs";
import {
  checkCoordinatorChoices,
  COORDINATOR_CHOICES_UNAVAILABLE_MESSAGES,
  coordinatorChoicesUnavailable,
  coordinatorDoneWhenEqual,
  coordinatorDoneWhenKey,
  coordinatorScopeProjects,
  directorOf,
  endsDirection,
  mayDirectThreads,
  standingDirector,
  workerBelongsToCoordinator,
  deriveCoordinatorProgress,
  isSilentCoordinatorTurnCompletion,
  type CoordinatorProgressThreadFacts,
  decideCoordinatorRole,
  decideProviderAccountMove,
  decideUsageLimitHandoff,
  decideUsageLimitHandoffSetting,
  projectExtraFolderRoots,
  readsAsCoordinator,
  resolveStrict,
  storedCoordinatorChoices,
  STRICT_REFUSES_FULL_ACCESS_RUN_FLAG,
  unsupportedModelOptionValues,
  withUsageLimitHandoff,
  withUsageLimitContinuation,
  withUsageLimitHandoffOutcome,
  type UsageLimitHandedOff,
  currentUsageLimitStop,
  limitedThreadFact,
  threadShelf,
  threadWoke,
} from "@octant/domain";
import type { SidebarThreadStatusInput } from "@octant/domain/sidebar-thread-status-policy";
import {
  defaultFullAccessSandboxFor,
  defaultPermissionModeFor,
  threadAccessOf,
  fullAccessSandboxSupported,
  guardrailLowered,
  accessWithinProjectLimit,
  levelWithinProjectLimit,
  permissionModeOf,
  projectLimitRefusal,
  type ThreadAccess,
  threadAccessRaised,
} from "@octant/domain/guardrail-policy";
import { selectCompletionReceiptId } from "@octant/domain/finished-receipt-policy";
import {
  decodeGuardrailAccessRaised,
  decodeGuardrailLevelChange,
  decodeGuardrailLevelLowered,
  GUARDRAIL_ACCESS_RAISED,
  GUARDRAIL_LEVEL_CHANGED,
  GUARDRAIL_LEVEL_LOWERED,
} from "@octant/contracts/guardrail-lowering";
import type { PermissionMode } from "@octant/contracts/providers";
import {
  CODE_FORK_HANDOFF_REFUSALS,
  selectCodeForkHandoff,
  type CodeForkConversationReader,
} from "./codeForkHandoff";
import {
  decodeGitHistoryQuery,
  type GitHistoryQuery,
  type GitHistoryResult,
} from "@octant/contracts/git-history";
import type { GitHistoryPort } from "./gitHistoryPort";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  ActorId,
  AggregateId,
  CorrelationId,
  type NativeHarnessRoutingConfiguration,
  type CheckoutAttachmentId,
  type ThreadRoute,
  type CheckoutAttachmentMediaType,
  type CheckoutAttachmentReference,
  EventId,
  UtcTimestamp,
  decodeUtcTimestamp,
  decodeCheckoutThreadCommand,
  decodeEventActor,
  type ThreadRepositoryCommand,
  decodeCheckoutThreadActivity,
  decodeCodeCheckoutHead,
  decodeCodeCheckoutIdentity,
  decodeCodeWorktreeSourceProvenance,
  decodeCheckoutThreadEventFrame,
  decodeCodeEvidenceReference,
  decodeCheckoutThreadFailure,
  decodeCodeFileReference,
  decodeCodeRelativePath,
  decodeCheckoutSettings,
  CodeRelativePath as CodeRelativePathSchema,
  decodeCodeCitedFileResultEnvelope,
  decodeCodeFileOpenResultEnvelope,
  decodeCodeFileSaveResultEnvelope,
  decodeThreadWithCheckout,
  decodeCodeRepositoryTestListing,
  decodeCheckoutThreadCreated,
  decodeCheckoutThreadUpdated,
  type AggregateVersion,
  type BindingRevisionId,
  type CheckoutThreadBootstrap,
  type CheckoutArchivedThreads,
  type CheckoutThreadNavigation,
  type CheckoutThreadNavigationRuntime,
  type CodeCheckoutId,
  type CodeCheckoutHead,
  type CodeCheckoutIdentity,
  type CheckoutThreadCommand,
  type CodeCheckWaitRecorded,
  type ThreadWorktreeMoveRefusal,
  CHECKOUT_THREAD_MOVED_TO_WORKTREE,
  type CheckoutThreadCommandResult,
  type CodePreparedLinkedCheckout,
  type CodeWorktreeCreationProgress,
  type ForkCheckoutThreadCommand,
  type CodeForkMergeBackOutcome,
  type ThreadCheckoutRebindRefusal,
  type CodeRepositoryId,
  type CodeWorktreeSourcePreview,
  type CodeWorktreeRef,
  type CodeWorktreeRemoteFacts,
  type ManagedThreadRepositorySelection,
  type CodeEvidenceContentId,
  type CodeEvidenceReference,
  type CheckoutThreadEventFrame,
  type CheckoutThreadFailure,
  type CodeFileId,
  type CodeFileChangeNotice,
  type CodeSearchResult,
  type CodeSearchScope,
  type CodeFileListingResult,
  CodeCitedFileResult,
  type CodeCitedFileResultEnvelope,
  type CodeFileOpenResultEnvelope,
  type CodeFileReference,
  type CodeFileSaveResultEnvelope,
  type CodeRelativePath,
  type CodeRepositoryTestListing,
  type CheckoutSettings,
  type CodeWorktreeSettings,
  type ThreadWithCheckout,
  type CheckoutThreadActivity,
  type CheckoutForkOrigin,
  type ThreadId,
  decodeThreadId,
  type CoordinatorWorkerChoice,
  type CheckoutThreadView,
  type Project,
  type EventEnvelope,
  type EventActor,
  type PermissionPersistence,
  type ProjectAccessLimit,
  type ProjectId,
  type TerminalSessionImportRequest,
  type ProviderExecutionPolicy,
  type ProviderInstance,
  type ProviderInstanceId,
  type ProviderModelId,
  type ProviderModelOptionValues,
  type ProviderProbeResult,
  type WindowId,
  type ThreadWorkingDirectory,
  type GithubIssueContextRequest,
  type LinearIssueContextRequest,
  USAGE_RESUME_CANCELLED,
  USAGE_RESUME_SCHEDULED,
  type UsageResumeRecord,
  type WindowsTerminalShell,
  type CheckoutRuntimeWorkId,
  type ToolExtensionId,
  personalSignInRefusals,
  type ThreadUsageLimitContinuation,
} from "@octant/contracts";
import type {
  AgentProfile,
  AgentProfileId,
  AgentProfileScope,
} from "@octant/contracts/agent-profile";
import {
  applyProfileToThread,
  profileScopeApplies,
  snapshotProfileThreadContext,
  type ProfileThreadContextSnapshot,
} from "@octant/domain/agent-profile-policy";
import {
  ACCESS_POSTURE_RANK,
  authorizeCodeOperation,
  clampTurnAccessPosture,
} from "@octant/domain/checkout-thread-policy";
import { resolveWorktreeSettingsForProject } from "@octant/domain/code-worktree-cleanup-policy";
import { deriveDeliveryBranch } from "@octant/domain/code-worktree-naming";
import type { WorktreeBranchSuggestion } from "./worktreeBranchSuggestion";

import {
  completedThreadArchiveDue,
  inactiveSettleDue,
  maySettleQuietAutomation,
  decideCompleteThread,
  restAfterReport,
  restAfterReportFailure,
  unfinishedWorkRefusal,
  type ThreadUnfinishedWork,
  decideSnoozeThread,
  INDEFINITE_SNOOZE_UNTIL,
  snoozeRaisedHand,
} from "@octant/domain/thread-completion-policy";
import { snoozeActivity } from "../inactiveThreadActivity";
import {
  createThread,
  editThread,
  nextThreadRevision,
  withoutThreadRest,
} from "@octant/domain/thread-lifecycle";
import { type Thread } from "@octant/contracts/thread";
import type { InactiveSettleInput, InactiveSettleOutcome } from "../inactiveThreadSettleSweep";
import { THREAD_MOVE_REFUSALS, decideThreadMove } from "@octant/domain/thread-project-move-policy";
import {
  sameThreadHelperModel,
  THREAD_HELPER_MODEL_REFUSALS,
  threadHelperModelRefusal,
} from "@octant/domain/thread-helper-model-policy";
import { Schema } from "effect";
import type { Journal } from "../persistence/journal";
import {
  readCodeProviderTurnQuietFacts,
  readCodeProviderTurnRecordedState,
} from "./codeProviderTurnRecordedState";
import {
  ConcurrencyConflict,
  JournalWriteFailed,
  ThreadIdInUse,
  persistenceFailureMessage,
} from "../persistence/journalErrors";
import { ProjectionApplicationFailed } from "../persistence/projection";
import type { ProjectedCheckoutRuntimeWork } from "../persistence/checkoutThreadProjection";
import type { CheckoutTranscriptSearchRows } from "../persistence/checkoutTranscriptSearchProjection";
import { boardMembers, boardRuntimeActivityFromWorks } from "./checkoutBoardService";
import type { LiveTurnRegistry } from "../liveTurn/liveTurnRegistry";
import {
  joinCheckoutBoardPullRequests,
  joinCheckoutThreadNavigationPullRequests,
  type ThreadBoardPullRequestSnapshot,
} from "./threadBoardPullRequestJoin";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import type {
  CompletedThreadArchiveInput,
  CompletedThreadArchiveOutcome,
} from "../completedThreadArchiveSweep";
import {
  issueContextFailureCategory,
  prepareOptionalIssueContext,
  type GithubIssueContextResult,
  type GithubIssueContextService,
} from "../github/githubIssueContextService";
import {
  linearIssueContextFailureCategory,
  prepareOptionalLinearIssueContext,
  type LinearIssueContextResult,
  type LinearIssueContextService,
} from "../plugins/linear/linearIssueContextService";
type GithubIssueContextPort = Pick<
  GithubIssueContextService,
  | "prepare"
  | "bindCreatedThread"
  | "peekFramedForFirstTurn"
  | "consumeFramedForFirstTurn"
  | "takeFramedForFirstTurn"
>;

type LinearIssueContextPort = Pick<
  LinearIssueContextService,
  | "prepare"
  | "bindCreatedThread"
  | "peekFramedForFirstTurn"
  | "consumeFramedForFirstTurn"
  | "takeFramedForFirstTurn"
>;
import {
  CodeContentStore,
  CodeContentStoreError,
  type CodeContentReference,
} from "./codeContentStore";
import {
  CheckoutAttachmentInvalid,
  CheckoutAttachmentStore,
  CheckoutAttachmentTooLarge,
} from "./checkoutAttachmentStore";
import type { CodeFileService, CodeFileOpenResult, CodeFileSaveResult } from "./codeFileService";
import type {
  CodeLineAttributionQuery,
  CodeLineAttributionResult,
} from "@octant/contracts/code-operations";
import type { AttributionCapture, LineAttribution } from "./lineAttribution";
import { MAX_EDITABLE_CODE_FILE_BYTES } from "./codeFileService";
import { insideAnyFolder, locateCitedFile, readCitedHostFile } from "./citedFile";
import { secretGuardRefusal } from "../process/secretGuard";
import type { CodeFileWatchService } from "./codeFileWatchService";
import type { CodeSearchService } from "./codeSearchService";
import { liveCodeTestSourcePort, type CodeTestSourcePort } from "./codeDirectoryPort";
import { readConfinedCodeFile, type CodeConfinedFileRead } from "./codeConfinedFileRead";
import { deriveCodeFileId } from "./codeFileIdentity";
import { directoryInResolvedRoot, pathInResolvedRoot } from "./codeProjectFolderRoot";
import type { FileIdentity } from "./fileOperationPort";
import {} from "./codeOperationApprovalStore";
import { CodeSessionAuthorityStore } from "./codeSessionAuthorityStore";
import { managedWorktreeHostScope } from "./managedWorktreeHostScope";
import {
  recoverUnboundCreation,
  type CodeUnboundCreationRecovery,
  type CodeUnboundCreationRecoveryDeps,
} from "./managedCheckoutThreadCreation";
import {
  continuationBranchName,
  type ImportedCheckoutThreadProvenance,
  type ImportedCodeWorktreePort,
  type ImportedThreadContinuation,
  type ImportedThreadContinuationRefusal,
} from "./importedCodeWorktree";
import { isRoutineHostScope, ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import { projectDeliveryTarget } from "./projectDeliveryTarget";
import {
  INHERITED_MARK_REFUSAL,
  journalWithInheritedMark,
  type InheritedExternalContentMark,
  type RecordExternalContentIngestion,
} from "../context/inheritedExternalContentMark";
import type {
  PreparedTerminalSession,
  TerminalSessionImportPort,
} from "../terminalSessions/terminalSessionImports";
import { harnessOffRefusal, type OctantHarnessSwitchStore } from "../harness/octantHarnessSwitch";

const THREAD_ID_IN_USE_MESSAGE = "That thread ID is already in use.";
const GITLAB_UNLINK_REFUSAL = "Unlinking a GitLab merge request is not available in Octant yet.";
const GITLAB_LINK_REFUSAL = "Linking a GitLab merge request is not available in Octant yet.";
const GITLAB_DONE_WHEN_REFUSAL = "A done-when condition cannot wait on a GitLab merge request yet.";
const decodeEventId = Schema.decodeUnknownSync(EventId);
const decodeAggregateId = Schema.decodeUnknownSync(AggregateId);
const decodeCorrelationId = Schema.decodeUnknownSync(CorrelationId);
const decodeActorId = Schema.decodeUnknownSync(ActorId);
const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);
const decodeGlobalSequence = Schema.decodeUnknownSync(GlobalSequence);
const CHECKOUT_SETTINGS_AGGREGATE_ID = decodeAggregateId("00000000-0000-4000-8000-000000000020");
const CODE_CHECKOUT_RECOVERY_PROBE_PATH = decodeCodeRelativePath("package.json");

/**
 * Credential-safe, actionable user-facing messages for managed-worktree
 * creation refusals. Raw Git stderr is never surfaced.
 */
const MANAGED_CREATION_REFUSAL_MESSAGES: Record<string, string> = {
  "branch-collision":
    "That branch name was taken since it was shown: a branch, a remote branch or a tag now uses it, or sits above or below it. The name has been refreshed. Check it and send again.",
  "path-collision": "A managed worktree already exists for this thread.",
  "source-files-unavailable":
    "The forked files could not be laid down in the new worktree, so nothing was created.",
  "ref-ambiguous": "The source ref is ambiguous. Choose an exact source branch and retry.",
  "ref-unavailable": "The source branch does not exist. Choose another source branch and retry.",
  "remote-unavailable":
    "No usable remote is configured for this branch. Choose a local source or add a remote.",
  "fetch-rejected":
    "The remote fetch failed. Check connectivity, credentials, and the remote, then retry.",
  "repository-mismatch": "The bound repository is unavailable or stale.",
  "location-unavailable":
    "The configured worktree location is unavailable, unmounted, or inside this repository. Update Settings › Worktrees and retry.",
  "invalid-intent": "The request to create a managed worktree is invalid.",
  "invalid-grant": "The request to create a managed worktree is invalid.",
  "server-unreachable":
    "The connection to the server failed, so whether a worktree was made there is unknown. Nothing ran on this computer.",
  "server-not-registered":
    "This Project's server is no longer registered in Settings › Computers & devices › Your servers, so nothing can run there.",
  "not-repository-top":
    "A worktree on a server needs the Project's folder to be its repository's top folder.",
  "worktree-unavailable": "Git on the server could not make the worktree, so nothing was created.",
  "plan-on-server":
    "Plan access changes nothing on a server, so it cannot start a thread in a new worktree there. Choose another level or Current checkout.",
};

/**
 * What the host answers with: a `cleanup` object is always present, empty for
 * the defaults, whatever naming choices are stored, so a window can tell a host
 * that has cleanup from an earlier one that never answers with it. Storage
 * keeps an empty choice as none.
 */
function answeredSettings(settings: CheckoutSettings): CheckoutSettings {
  return {
    ...settings,
    worktrees: { ...settings.worktrees, cleanup: settings.worktrees?.cleanup ?? {} },
  };
}

function compactWorktreePolicy<
  T extends { readonly cleanup?: Record<string, unknown> | undefined },
>(policy: T): T {
  const { cleanup, ...rest } = policy;
  return (
    cleanup === undefined || Object.keys(cleanup).length === 0 ? rest : { ...rest, cleanup }
  ) as T;
}

/** An empty choice is the defaults, so it is stored as none. */
function worktreeSettingsField(worktrees: CodeWorktreeSettings | undefined): {
  readonly worktrees?: CodeWorktreeSettings;
} {
  if (worktrees === undefined) return {};
  const { byProject, ...globalPolicy } = worktrees;
  const keptGlobal = compactWorktreePolicy(globalPolicy);
  const keptByProject =
    byProject === undefined
      ? undefined
      : Object.fromEntries(
          Object.entries(byProject)
            .map(([projectId, override]) => [projectId, compactWorktreePolicy(override)] as const)
            .filter(([, override]) => Object.keys(override).length > 0),
        );
  const kept: CodeWorktreeSettings =
    keptByProject === undefined || Object.keys(keptByProject).length === 0
      ? keptGlobal
      : { ...keptGlobal, byProject: keptByProject };
  return Object.keys(kept).length === 0 ? {} : { worktrees: kept };
}

/** Absent reads as Windows PowerShell, so only another choice is stored. */
function windowsTerminalShellSetting(shell: WindowsTerminalShell | undefined): {
  readonly windowsTerminalShell?: WindowsTerminalShell;
} {
  return shell === undefined || shell === "powershell" ? {} : { windowsTerminalShell: shell };
}

/**
 * Map the file helper's open answer into the public envelope. Every variant
 * carries the server-resolved file identity and the helper's `too-large`
 * boundary becomes the public `oversized` reason.
 */
function publicOpenResult(fileId: CodeFileId, opened: CodeFileOpenResult) {
  switch (opened.status) {
    case "editable":
      return { status: "editable", fileId, metadata: opened.metadata, content: opened.content };
    case "image":
      return {
        status: "image",
        fileId,
        metadata: opened.metadata,
        mediaType: opened.mediaType,
        content: opened.content,
      };
    case "read-only":
      return {
        status: "read-only",
        fileId,
        metadata: opened.metadata,
        reason: opened.reason === "too-large" ? "oversized" : "binary",
      };
    case "interrupted":
      return { status: "interrupted", fileId, rescanRequired: true };
    case "failed":
      return { status: "failed", fileId, failure: opened.failure };
  }
}

function sameAvailableCheckout(
  current: CodeCheckoutIdentity | undefined,
  observed: CodeCheckoutIdentity,
): boolean {
  if (
    current === undefined ||
    current.availability !== "available" ||
    current.kind !== observed.kind ||
    current.repositoryId !== observed.repositoryId ||
    current.head.kind !== observed.head.kind
  ) {
    return false;
  }
  return sameHead(current.head, observed.head);
}

/**
 * Two heads name the same state. A plain folder's `none` head matches only
 * another `none`: with no revision there is nothing else to compare.
 */
function sameHead(current: CodeCheckoutHead, observed: CodeCheckoutHead): boolean {
  if (current.kind === "none" || observed.kind === "none") {
    return current.kind === observed.kind;
  }
  if (current.kind === "detached") {
    return observed.kind === "detached" && current.oid === observed.oid;
  }
  return (
    observed.kind === "branch" && current.name === observed.name && current.oid === observed.oid
  );
}

/**
 * True when an observation restates what the journal already recorded for this
 * checkout — every fact equal, only `observedAt` fresher. The journal records
 * changes of state, and observations arrive from paths that repeat freely
 * (bootstrap runs on every navigation refresh and stream reconnect, prepare on
 * every composer open and retry). Journaling each repeat grew one dogfooding
 * host's journal by ~21k identical "unavailable" observations of a single
 * checkout in days, enough to exhaust the bounded conversation replay scan.
 */
/** How long an unavailable checkout waits before bootstrap looks at its folder again. */
const UNAVAILABLE_CHECKOUT_RECHECK_MS = 45_000;

function repeatsJournaledCheckout(
  current: CodeCheckoutIdentity | undefined,
  observed: CodeCheckoutIdentity,
): boolean {
  if (
    current === undefined ||
    String(current.id) !== String(observed.id) ||
    current.kind !== observed.kind ||
    current.repositoryId !== observed.repositoryId ||
    current.availability !== observed.availability
  ) {
    return false;
  }
  if (
    current.kind === "managed-worktree" &&
    observed.kind === "managed-worktree" &&
    String(current.ownershipReceiptId) !== String(observed.ownershipReceiptId)
  ) {
    return false;
  }
  return sameHead(current.head, observed.head);
}

/**
 * Compact Git checkout chip for a Code sidebar row. Both existing and managed
 * worktrees name their persisted head; plain folders have no branch to show.
 * Reading navigation never probes Git.
 */
export function checkoutThreadNavigationCheckoutChip(
  checkout: CodeCheckoutIdentity | undefined,
): CheckoutThreadNavigationRuntime["checkoutChip"] {
  if (
    checkout === undefined ||
    checkout.kind === "plain-folder" ||
    checkout.kind === "remote-root"
  ) {
    return undefined;
  }
  const label = checkout.head.kind === "branch" ? checkout.head.name : "Detached HEAD";
  return {
    checkoutKind: checkout.kind,
    label,
    ...(checkout.head.kind === "none" ? {} : { headOid: checkout.head.oid }),
  };
}

/** The broader of two postures, by the authority each one carries. */
function highestPolicy(
  left: ProviderExecutionPolicy,
  right: ProviderExecutionPolicy,
): ProviderExecutionPolicy {
  return ACCESS_POSTURE_RANK[left] >= ACCESS_POSTURE_RANK[right] ? left : right;
}

type ProfiledThreadAuthority = {
  readonly executionPolicy: ProviderExecutionPolicy;
  readonly permissionPersistence: PermissionPersistence;
  readonly toolConstraints: ReadonlyArray<string>;
  readonly profileDisplayName?: string;
  readonly profileContext?: ProfileThreadContextSnapshot;
};

function profileToolSnapshot(profiled: ProfiledThreadAuthority): {
  readonly toolConstraints?: ReadonlyArray<string>;
  readonly profileDisplayName?: string;
} {
  if (profiled.profileDisplayName === undefined) return {};
  return {
    toolConstraints: profiled.toolConstraints,
    profileDisplayName: profiled.profileDisplayName,
  };
}

function profileContextSnapshot(profiled: ProfiledThreadAuthority): {
  readonly profileContext?: ProfileThreadContextSnapshot;
} {
  if (profiled.profileContext === undefined) return {};
  return { profileContext: profiled.profileContext };
}

export interface CheckoutThreadPersistencePort extends OctantHarnessSwitchStore {
  readonly journal: Pick<Journal, "append" | "replay" | "replayAggregate"> &
    Partial<
      Pick<
        Journal,
        "transaction" | "latestThreadResults" | "latestThreadEvents" | "firstAggregateEvent"
      >
    >;
  readonly imageJobProjection?: Pick<ImageJobProjection, "listByScope">;
  readonly readCheckoutSettings: () => { readonly settings: CheckoutSettings } | undefined;
  readonly readThreadWithCheckout: (threadId: ThreadId) => ThreadWithCheckout | undefined;
  /** The modes whose journaled thread answers to this id. */
  readonly readRoutesForThreadId: (threadId: string) => ReadonlyArray<ThreadRoute>;
  readonly readThreadsWithCheckout: () => ReadonlyArray<ThreadWithCheckout>;
  readonly readListedThreadsWithCheckout: (
    scope?: "navigation" | "listed",
  ) => ReadonlyArray<ThreadWithCheckout>;
  readonly readArchivedThreadsWithCheckout: (page: {
    readonly before?: ArchivedThreadsPosition;
    readonly limit: number;
  }) => ReadonlyArray<ThreadWithCheckout>;
  /** Message search over listed threads; absent where the host keeps no search projection. */
  readonly searchCheckoutTranscript?: (
    query: string,
    visibleThreadIds: ReadonlySet<string>,
  ) => CheckoutTranscriptSearchRows;
  /** The thread a checkout Project designated as its planner; absent where the host keeps none. */
  readonly readCheckoutPlannerThreadId?: (projectId: ProjectId) => ThreadId | undefined;
  /** The threads that proposed work as coordinators and still wait for the person. */
  readonly readOpenCoordinatorProposerIds?: () => ReadonlyArray<string>;
  readonly readCheckoutThreadActivity: () => ReadonlyArray<CheckoutThreadActivity>;
  readonly readCheckoutThreadActivityTime: (threadId: ThreadId) => UtcTimestamp | undefined;
  readonly readCheckoutRuntimeWorks: (
    threadId: ThreadId,
  ) => ReadonlyArray<ProjectedCheckoutRuntimeWork>;
  readonly readCheckoutRuntimeWorksForThreads: (
    threadIds: ReadonlyArray<ThreadId>,
  ) => ReadonlyMap<string, ReadonlyArray<ProjectedCheckoutRuntimeWork>>;
  readonly readCodeCheckout: (checkoutId: CodeCheckoutId) => CodeCheckoutIdentity | undefined;
  readonly readCodeCheckoutsById: (
    checkoutIds: ReadonlyArray<CodeCheckoutId>,
  ) => ReadonlyMap<string, CodeCheckoutIdentity>;
  readonly readCodeCheckoutAggregateVersion: (checkoutId: CodeCheckoutId) => number;
  readonly readCodeCheckouts: () => ReadonlyArray<CodeCheckoutIdentity>;
  readonly readCodeFileReference: (fileId: CodeFileId) => CodeFileReference | undefined;
  readonly readCodeFileReferences: (threadId: ThreadId) => ReadonlyArray<CodeFileReference>;
  readonly readCodeFileReferencesByContentId: (contentId: string) => ReadonlyArray<{
    readonly projectId: ProjectId;
    readonly reference: CodeFileReference;
  }>;
  readonly readCheckoutThreadView: (threadId: ThreadId) => CheckoutThreadView | undefined;
  readonly readProject?: (projectId: ProjectId) => Project | undefined;
  /** The account a thread runs on or would move to; absent refuses every account move. */
  readonly readProviderInstance?: (instanceId: ProviderInstanceId) => ProviderInstance | undefined;
  readonly readAgentProfileBinding?: (
    profileId: AgentProfileId,
  ) => { readonly profile: AgentProfile; readonly scope: AgentProfileScope } | undefined;
}

export interface CodeWindowAccessPort {
  /** Machine-owned navigation metadata; never grants checkout or operation authority. */
  readonly canBrowseProject: (projectId: ProjectId) => boolean;
  readonly canAccessProject: (
    authenticatedWindowId: WindowId,
    projectId: ProjectId,
  ) => boolean | Promise<boolean>;
}

export interface CodeCheckoutObservationPort {
  readonly observe: (
    authenticatedWindowId: WindowId,
    projectId: ProjectId,
  ) => Promise<{
    readonly bindingRevisionId: BindingRevisionId;
    readonly checkout: CodeCheckoutIdentity;
    readonly linkedCheckouts?: ReadonlyArray<CodePreparedLinkedCheckout>;
    readonly worktreeRemoteFacts?: CodeWorktreeRemoteFacts;
  }>;
}

export interface CodeWorktreeSourcePreviewInput {
  readonly authenticatedWindowId: WindowId;
  readonly projectId: ProjectId;
  readonly bindingRevisionId: BindingRevisionId;
  readonly repositoryId: CodeRepositoryId;
  readonly refIntent: string;
  readonly startFromOrigin: boolean;
  readonly remoteName?: string;
}

export interface CodeWorktreeSourcePreviewPort {
  readonly preview: (
    input: CodeWorktreeSourcePreviewInput,
    signal: AbortSignal,
  ) => Promise<CodeWorktreeSourcePreview>;
}

export interface CodeWorktreeRefsPort {
  readonly list: (
    input: { readonly projectId: ProjectId },
    signal: AbortSignal,
  ) => Promise<ReadonlyArray<CodeWorktreeRef>>;
}

/** Every name a new branch must not collide with, read apart from the display list. */
export interface CodeWorktreeBranchNamesPort {
  readonly list: (
    input: { readonly projectId: ProjectId },
    signal: AbortSignal,
  ) => Promise<Readonly<{ names: ReadonlyArray<string>; truncated: boolean }>>;
}

export interface CodeWorktreeBranchSuggestionPort {
  readonly suggest: (
    input: Readonly<{
      projectId: ProjectId;
      providerInstanceId: ProviderInstanceId;
      modelId: ProviderModelId;
      draft: string;
      semantic?: boolean;
      signal?: AbortSignal;
    }>,
  ) => Promise<WorktreeBranchSuggestion>;
}

export interface ManagedCheckoutThreadCreationInput {
  readonly inspectMovedCheckout?: (root: string) => Promise<"ready" | "clean" | "changed">;
  readonly authenticatedWindowId: WindowId;
  readonly projectId: ProjectId;
  readonly bindingRevisionId: BindingRevisionId;
  readonly threadId: ThreadId;
  readonly branchIntent: string;
  readonly sourceBranch: string;
  readonly startFromOrigin: boolean;
  readonly remoteName?: string;
  /** An exact revision to start from, in place of the tip of `sourceBranch`. */
  readonly sourceRevision?: string;
  /**
   * The files to lay over `sourceRevision` once the worktree exists: a fork's
   * work as it stood, including what was never committed. Host-resolved only;
   * no command carries it.
   */
  readonly sourceFiles?: CodeForkFiles;
  /**
   * Selected repositories when starting a multi-repository worktree set.
   * Omitted for single-repository Projects.
   */
  readonly repositories?: ReadonlyArray<ManagedThreadRepositorySelection>;
  /**
   * The new thread's level, so a creation that would change a server refuses
   * a Plan thread before anything runs there.
   */
  readonly executionPolicy?: ProviderExecutionPolicy;
}

/** The files a fork starts from, as Git trees the source's checkpoints already hold. */
export interface CodeForkFiles {
  readonly worktree: string;
  readonly index: string;
}

/**
 * Where a fork starts: the files as they stood when the named turn finished.
 * Refused rather than guessed when the host never recorded that state.
 */
export type CodeForkPoint =
  | {
      readonly status: "resolved";
      readonly head: string;
      readonly files: CodeForkFiles;
    }
  | {
      readonly status: "refused";
      readonly reason: "not-found" | "not-settled" | "unrecorded" | "no-commits" | "unavailable";
    };

export interface CodeForkPointPort {
  readonly resolve: (
    windowId: WindowId,
    source: ThreadWithCheckout,
    throughOperationId: string,
  ) => Promise<CodeForkPoint>;
  /** The thread's checkout as it stands now, for a move into a worktree. */
  readonly capture: (
    windowId: WindowId,
    source: ThreadWithCheckout,
  ) => Promise<CodeCheckoutCapture>;
}

/**
 * A capture for a move: a fork point, or a refusal naming the submodules and
 * nested repositories whose own changes laying it down elsewhere would lose.
 */
export type CodeCheckoutCapture =
  | CodeForkPoint
  | {
      readonly status: "refused";
      readonly reason: "nested-changes";
      readonly paths: ReadonlyArray<string>;
      readonly submodulePaths?: ReadonlyArray<string>;
      readonly nestedRepositoryPaths?: ReadonlyArray<string>;
    };

/**
 * The resolved source context for a managed creation, produced before any
 * worktree mutation so every decidable authorization can run first. The
 * checkout head binds the confirmed delivery branch to the exact resolved
 * object ID; the receipt id is only known after commit.
 */
export interface ManagedCheckoutThreadPreparation {
  readonly repositoryId: CodeRepositoryId;
  readonly checkoutId: CodeCheckoutId;
  readonly branchIntent: string;
  readonly resolvedHead: string;
  readonly mode: "origin" | "local";
  readonly sourceBranch: string;
  readonly remoteName?: string;
  readonly fetchedAt?: string;
  /**
   * Set for a worktree made on a server Project's server: the thread's
   * checkout is then a `remote-root`, which every host-side path refuses.
   */
  readonly checkoutKind?: "remote-root";
  /**
   * Present when preparing a multi-repository worktree set (omitted for
   * single-repository Projects).
   */
  readonly worktreeSet?: Readonly<{
    readonly projectMainRoot: string;
    readonly primaryRepositoryRoot: string;
    readonly primaryLabel: string;
    readonly linkedMembers: ReadonlyArray<{
      readonly repositoryId: CodeRepositoryId;
      readonly checkoutId: CodeCheckoutId;
      readonly repositoryRoot: string;
      readonly label: string;
      readonly resolvedHead: string;
      readonly mode: "origin" | "local";
      readonly sourceBranch: string;
      readonly remoteName?: string;
      readonly fetchedAt?: string;
    }>;
  }>;
}

export type ManagedCheckoutThreadPrepareOutcome =
  | Readonly<{ status: "prepared"; preparation: ManagedCheckoutThreadPreparation }>
  | Readonly<{ status: "refused"; reason: string }>
  | Readonly<{ status: "waiting" | "interrupted" }>;

export type ManagedCheckoutThreadCommitOutcome =
  | Readonly<{
      status: "created";
      receiptId: string;
      expectedHead: string;
      /** Best effort, only after the thread and checkout are durably bound. */
      cloneDependencies?: () => Promise<void>;
      readonly setId?: string;
      readonly linkedMembers?: ReadonlyArray<{
        readonly checkoutId: CodeCheckoutId;
        readonly repositoryId: CodeRepositoryId;
        readonly label: string;
        readonly receiptId: string;
        readonly expectedHead: string;
      }>;
    }>
  | Readonly<{ status: "refused"; reason: string }>
  | Readonly<{ status: "waiting" | "interrupted" }>;

export type ManagedCheckoutThreadCleanupOutcome =
  | Readonly<{ status: "removed" }>
  | Readonly<{ status: "waiting" | "interrupted" | "refused" }>;

export interface ManagedCheckoutThreadCreationPort {
  readonly prepare: (
    input: ManagedCheckoutThreadCreationInput,
    signal: AbortSignal,
  ) => Promise<ManagedCheckoutThreadPrepareOutcome>;
  readonly commit: (
    input: ManagedCheckoutThreadCreationInput,
    preparation: ManagedCheckoutThreadPreparation,
    signal: AbortSignal,
  ) => Promise<ManagedCheckoutThreadCommitOutcome>;
  readonly cleanup: (
    input: Readonly<{ receiptId: string; setId?: string }>,
    signal: AbortSignal,
  ) => Promise<ManagedCheckoutThreadCleanupOutcome>;
}

export interface CodeFileRootResolution {
  /** Host-only retained binding/physical proof; never a renderer assertion. */
  readonly current?: () => boolean;
  /** Late checks for guarded replacements in the thread's own Git checkout. */
  readonly publication?: {
    readonly confirm: () => Promise<boolean>;
    readonly withReceipt?: <T>(run: () => Promise<T>) => Promise<T | undefined>;
  };
  readonly fileId: CodeFileId;
  readonly rootPath: string;
  readonly rootIdentity: FileIdentity;
  readonly expectedFileVersion?: number;
  /** Set when the request named a file in an extra folder: the path inside `rootPath`. */
  readonly relativePath?: CodeRelativePath;
  /** Set when the request named an extra folder itself, which is then the listing's root. */
  readonly folderRoot?: true;
}

export interface CodeFileRootAuthorityPort {
  readonly resolve: (
    authenticatedWindowId: WindowId,
    thread: ThreadWithCheckout,
    checkout: CodeCheckoutIdentity,
    relativePath: CodeRelativePath,
    /** Stops the probe: its Git is killed and it resolves nothing once aborted. */
    signal?: AbortSignal,
  ) => CodeFileRootResolution | undefined | Promise<CodeFileRootResolution | undefined>;
}

/**
 * The file browser, editor, and test discovery of a server Project's thread,
 * every read and write of which is on its server. Canonical:
 * docs/design/server-projects.md § Panels.
 */
export interface CodeServerCheckoutPort {
  readonly list: (request: {
    readonly threadId: ThreadId;
    readonly checkoutId: CodeCheckoutId;
    readonly directory?: CodeRelativePath | undefined;
    readonly rootOnly?: boolean | undefined;
    readonly signal?: AbortSignal | undefined;
  }) => Promise<CodeFileListingResult>;
  readonly open: (input: {
    readonly path: CodeRelativePath;
    readonly signal?: AbortSignal | undefined;
  }) => Promise<CodeFileOpenResult>;
  readonly read: (input: {
    readonly path: CodeRelativePath;
    readonly maximumBytes: number;
  }) => Promise<CodeConfinedFileRead>;
  readonly save: (input: {
    readonly path: CodeRelativePath;
    readonly text: string;
    readonly expectedIdentity: FileIdentity;
    readonly expectedDigest: string;
  }) => Promise<CodeFileSaveResult>;
  readonly discoverTests: (input: {
    readonly checkoutId: string;
  }) => Promise<ReadonlyArray<CodeRepositoryTestListing["definitions"][number]>>;
}

export interface CodeRepositoryTestDiscoveryPort {
  readonly discover: (input: {
    readonly checkoutId: string;
    readonly rootPath: string;
    readonly projectId?: string;
  }) => Promise<ReadonlyArray<CodeRepositoryTestListing["definitions"][number]>>;
}

/**
 * What the host records on a worker it starts for a coordinator: whose it is,
 * how its model was chosen, its review flow and what it started after. Read
 * from the host's own context alone, for a worktree's start and for one in the
 * checkout the Project already has.
 */
function workerLineage(context: CheckoutThreadServiceExecutionContext | undefined) {
  if (context?.coordinatorThreadId === undefined) return {};
  const { coordinatorThreadId, coordinatorChoice, coordinatorFlow, coordinatorAfter } = context;
  return {
    coordinatorThreadId,
    ...(coordinatorChoice === undefined ? {} : { coordinatorChoice }),
    ...(coordinatorFlow === undefined ? {} : { coordinatorFlow }),
    ...(coordinatorAfter === undefined || coordinatorAfter.length === 0
      ? {}
      : { coordinatorAfter }),
  };
}

/**
 * Whether a new thread above its Project's highest level starts at Ask first
 * instead of being refused: a routine's, and a coordinator's worker, whose
 * level was fixed before and which nobody is at hand to choose again. The
 * thread is held to the limit as it is written.
 */
function heldRatherThanRefused(
  windowId: WindowId,
  executionContext: CheckoutThreadServiceExecutionContext | undefined,
): boolean {
  return isRoutineHostScope(windowId) || executionContext?.coordinatorThreadId !== undefined;
}

/** Host-only facts a caller adds to a command; the wire commands cannot carry them. */
export interface CheckoutThreadServiceExecutionContext {
  /** Recheck the owner's authenticated route after any asynchronous observation. */
  readonly ownerAdmissionCurrent?: () => boolean;
  readonly checkWaits?: CheckWaitSession | undefined;
  /** Final Browser CAS and journal write run without yielding; never decoded from HTTP. */
  readonly commitBrowserProfile?: (persist: () => void) => boolean;
  /**
   * The outside-content mark a thread this command creates starts with, set
   * by a host caller that makes it from a marked thread (a follow-up).
   */
  readonly inheritedMark?: InheritedExternalContentMark;
  /** Host observer, called before the first worktree or thread-creation mutation. */
  readonly onCreationBoundary?: () => void;
  /**
   * Why the host no longer wants the thread a managed creation is making, read
   * just before its worktree is made and again as the thread is recorded. A
   * reason stops the creation and takes back what it made.
   */
  readonly creationRefusal?: () => string | undefined;
  readonly onWorktreeProgress?: (progress: CodeWorktreeCreationProgress) => void;
  /**
   * The files a thread moved here from another computer starts from: the
   * index and working-tree snapshots its move carried, already fetched into
   * this clone. Host-resolved only, like a fork's files; no command carries it.
   */
  readonly movedFiles?: CodeForkFiles;
  readonly inspectMovedCheckout?: ManagedCheckoutThreadCreationInput["inspectMovedCheckout"];
  readonly commitPersonalMove?: (write: () => void) => void;
  /**
   * The coordinator a worker this command creates belongs to, set only by the
   * host's coordinator start and a confirmed coordinator proposal. No wire
   * command carries it, and a created thread's own record never may.
   */
  readonly coordinatorThreadId?: ThreadId;
  /**
   * How the host chose a coordinator worker's model, set only by the host's
   * coordinator start (on creation, and when a first request that failed
   * before any work moves the worker to its next model) and a confirmed
   * proposal. No wire command carries it.
   */
  readonly coordinatorChoice?: CoordinatorWorkerChoice;
  /**
   * The review flow a coordinator's `start` named for the worker this command
   * creates, by the name Settings held for it. Set only by the host's
   * coordinator start and a confirmed coordinator proposal, and journaled on
   * the worker with its lineage. No wire command carries it.
   */
  readonly coordinatorFlow?: string;
  /**
   * Recorded sibling worker prerequisites this worker started after or waited
   * on, set only by the host at creation. No wire command carries it.
   */
  readonly coordinatorAfter?: ReadonlyArray<ThreadId>;
  /**
   * Who asked, as the route resolved it from the authenticated principal: a
   * paired device's change is journaled as that device. Absent means the
   * person at this host.
   */
  readonly actor?: EventActor;
  /**
   * Set only by the host's usage-limit defaults when the person's "Resume at
   * reset by default" setting arms a resume: the record says so. No wire
   * command carries it.
   */
  readonly usageResumeOrigin?: "default";
  /**
   * Who a Complete is recorded as: set only by the host when an agent's
   * organize action runs it. No wire command carries it, so a window or phone
   * cannot record its own Settle as an agent's.
   */
  readonly settledBy?: "agent";
  /**
   * Set only by the host when an agent's turn does this: where that turn came
   * from, or nothing when it holds no coordinator's scope. No wire command
   * carries it.
   */
  readonly coordinatorScopeOrigin?: CoordinatorScopeOrigin | undefined;
  /**
   * Set only by the host when an agent settles or archives a thread and no
   * person was asked about that act: an agent's organize action with Strict
   * off, or a command from an outside agent on a grant. Under Strict the
   * person approved that very action, so it is theirs and this stays unset.
   * No wire command carries it.
   */
  readonly agentUnasked?: true;
  /**
   * Set only by the host when an agent archives a thread, with or without a
   * person's approval. The approval names no direction the archive would end,
   * so it does not stand for the person there. No wire command carries it.
   */
  readonly archivedBy?: "agent";
  /**
   * Set only by the host when it puts a worker back on the model a fallback
   * moved it from. A return is not a new choice of model, so the host does
   * not ask whether that provider is ready first, and a worker is not left on
   * the replacement because the model it failed on is still down. It holds
   * only for the exact reverse of the thread's last recorded model change.
   * The Project's provider policy is still checked. No wire command carries it.
   */
  readonly returnsToPreviousModel?: true;
  /**
   * Set only by the route, on a command that sets the model a thread's agents
   * run on, once it resolved the caller as the person: a window on this host
   * or a device they paired, never an agent grant. That choice is theirs, so a
   * caller without this is refused the field. No wire command carries it.
   */
  readonly fromPerson?: true;
}

export interface CheckoutThreadServiceOptions {
  readonly moveHeld?: (id: string) => boolean;
  /**
   * The workflow run that owns a Code operation, by its name, when one does.
   * The person's resume-at-reset command refuses such a turn: the workflow
   * continues its own turns, and a second continuation at reset would run
   * the step twice.
   */
  readonly workflowOwnerOfOperation?: (input: {
    readonly threadId: string;
    readonly operationId: string;
  }) => string | undefined;
  /**
   * The stores and services `recoverUnboundCreation` reads and rolls back
   * through. Absent, recovery answers `read-failed`, so a caller waits rather
   * than creating a thread over a checkout that may still be there.
   */
  readonly unboundCreationRecovery?: CodeUnboundCreationRecoveryDeps;
  /**
   * The connectors the person marked to be offered in every new thread. A new
   * thread or a fork copies them as they stand, whatever a command carries,
   * and its turns read only that copy, so a later change never alters a
   * thread that already started.
   */
  readonly newThreadOfferIds?: () => ReadonlyArray<ToolExtensionId>;
  /**
   * Whether Settings holds a model role an agent can be routed by, read when a
   * thread's own choice of its agents' model names model roles. Absent reads
   * as none, so that choice is refused.
   */
  readonly helperModelRolesSetUp?: () => boolean;
  /**
   * When each thread began waiting. The ids narrow only the provider child
   * history read. Live tasks, wake-ups and other waits always contribute.
   */
  readonly threadsWaitingSince?: (threadIds?: ReadonlyArray<string>) => ReadonlyMap<string, string>;
  /** The threads among these whose own agents still work or will start by themselves. */
  readonly threadsWithAgentsAtWork?: (threadIds: ReadonlyArray<string>) => ReadonlySet<string>;
  readonly withNavigationSummaries?: <T>(
    read: (withoutChildOrIssueEvents: ReadonlySet<ThreadId>) => T,
    activity: ReadonlyArray<CheckoutThreadActivity>,
  ) => T;
  /** Where a running turn's start time and latest step are kept for the navigation read. */
  readonly liveTurns?: LiveTurnRegistry;
  /** Running child subagent counts keyed by parent thread id, for sidebar rows. */
  readonly runningSubagentCounts?: () => ReadonlyMap<string, number>;
  /** Live running terminal counts keyed by checkout thread id, for sidebar rows. */
  readonly runningTerminalCounts?: () => ReadonlyMap<string, number>;
  /**
   * Whether the agent's own harness approval is waiting on a person in this
   * thread. Its turn is parked then, not executing, so the navigation row says
   * the thread needs the person.
   */
  readonly awaitsHarnessApproval?: (threadId: string) => boolean;
  /**
   * The approval or question the thread's running provider turn is parked on.
   * Its work record stays `running` while it waits, so without this the
   * navigation row would call a parked turn executing.
   */
  readonly turnAwaiting?: (threadId: string) => "approval" | "user-input" | undefined;
  /** Whether archiving the thread withdraws everything that turn asks. */
  readonly turnAsksEndOnArchive?: (threadId: string) => boolean;
  /**
   * What a coordinator's worker waits on after it escalated a request, and
   * since when. Its turn may have ended, so without this the worker would
   * read as finished while it needs an answer.
   */
  readonly workerRequestWait?: (
    threadId: string,
  ) => { readonly on: "person" | "coordinator"; readonly since: UtcTimestamp } | undefined;
  readonly projectReportPage?: import("./projectReports").ProjectReportReader["projectReportPage"];
  readonly projectReportActivity?: import("./projectReports").ProjectReportReader["projectReportActivity"];
  /** Cached host-fact diff statistics attached to Project report rows. */
  readonly readReportEvidence?: (workerIds: ReadonlyArray<ThreadId>) => ReadonlyMap<
    string,
    {
      readonly changedFiles?: number;
      readonly insertions?: number;
      readonly deletions?: number;
    }
  >;
  /** Reads the thread's latest finished receipt so Done attaches fresh proof. */
  readonly readLatestFinishedReceipt?: (threadId: string) => ThreadFinishedReceipt | undefined;
  /**
   * Keeps where an act that later wakes a coordinator came from: who settled
   * its worker, or set what it is woken for. Written with the act.
   */
  readonly recordScopedAct?: (act: {
    readonly threadId: string;
    readonly work: ScopedWork;
    readonly windowId: WindowId;
    /** The origin the host names for an agent's act; absent, it is the window's own. */
    readonly named: { readonly origin: CoordinatorScopeOrigin | undefined } | undefined;
  }) => void;
  /** The person's Settings choice to put a thread away once it is done; absent is off. */
  readonly putAwayWhenDone?: () => boolean;
  /** A side task or child run the thread started that is not done, which holds every settle. */
  readonly unfinishedWork?: (threadId: string) => ThreadUnfinishedWork | undefined;
  /**
   * Whether the thread holds an open follow-up suggestion, which keeps the host
   * from settling it by itself. A person's Settle and Mark done never ask.
   */
  readonly openFollowUps?: (threadId: string) => boolean;
  /**
   * What the thread has queued behind unfinished work, if anything. Settling
   * or archiving it cancels that queue, so the host never settles it by
   * itself. `approved` means at least one queued start is work a person
   * approved, which only a person's own act drops. `own` means the thread
   * queued every one of them by itself. A person's Mark done cancels those
   * and hands approved work back on hold.
   */
  readonly queuedCoordinatorStarts?: (threadId: string) => "approved" | "own" | undefined;
  /**
   * What a scope change or Stop coordinating does to work already given out.
   * Absent, no scope can be set and Stop touches the thread alone.
   */
  readonly coordinatorChangePlan?: (
    windowId: WindowId,
    coordinator: ThreadWithCheckout,
    change: CoordinatorChange,
  ) => CoordinatorChangePlan;
  /**
   * Why a person cannot put a thread under a coordinator now. Absent, no
   * existing thread can be coordinated on this host.
   */
  readonly coordinatorDirectionRefusal?: (
    coordinator: ThreadWithCheckout,
    thread: ThreadWithCheckout,
  ) => CoordinatorDirectionRefusal | undefined;
  /** Why a thread may not change to a model, which reads its text on the next turn. */
  readonly modelRule?: ThreadModelRule;
  readonly gitHistory?: Pick<GitHistoryPort, "read">;
  /**
   * The history of a thread in a server Project, read by Git on its server,
   * with the folder there; undefined for any other thread or a server that
   * left the registry.
   */
  readonly serverGitHistory?: (
    thread: ThreadWithCheckout,
  ) => { readonly root: string; readonly reader: Pick<GitHistoryPort, "read"> } | undefined;
  readonly lineAttribution?: {
    readonly history: (
      threadId: ThreadId,
      checkoutId: CodeCheckoutId,
    ) => ReadonlyArray<AttributionCapture>;
    readonly read: LineAttribution["read"];
  };
  readonly persistence: CheckoutThreadPersistencePort;
  /** How many coordinators a checkout Project may hold, read from Settings at each change; absent is 4. */
  readonly coordinatorsPerProject?: () => number;
  /**
   * The host's model roles as Settings has them, read at each change to a
   * coordinator's own choices. Absent, no model is listed, so a coordinator
   * may keep none.
   */
  readonly modelRolesInSettings?: () => Pick<NativeHarnessRoutingConfiguration, "slots">;
  readonly access: CodeWindowAccessPort;
  readonly checkouts: CodeCheckoutObservationPort;
  readonly threadRepositories?: ThreadRepositoryPorts;
  readonly hasThreadHistory?: (projectId: ProjectId) => boolean;
  readonly roots: CodeFileRootAuthorityPort;
  /**
   * Whether Strict holds for a thread now. Absent, the thread's own choice,
   * its Project's default and Code Settings are read directly.
   */
  readonly threadStrict?: (threadId: ThreadId) => boolean;
  /** Per-thread extra bound roots; falls back to the Project's extra folders when absent. */
  readonly resolveThreadExtraFolders?: (
    thread: ThreadWithCheckout,
  ) => ReadonlyArray<string> | Promise<ReadonlyArray<string>>;
  /**
   * `list` is optional so a host that never wired a listing capability keeps
   * compiling and answers `unavailable` rather than pretending the repository
   * is empty.
   */
  readonly files: Pick<CodeFileService, "open" | "save"> &
    Partial<Pick<CodeFileService, "list" | "inspect">>;
  /**
   * Discovery of the repository tests a thread's checkout offers. Optional for
   * the same reason as `files.list`: a host that wired no discovery answers an
   * empty list instead of pretending the repository has tests it cannot name.
   */
  readonly tests?: CodeRepositoryTestDiscoveryPort;
  /**
   * A server Project's thread's files and tests, or undefined when the thread
   * has none now. Absent, a server thread's file browser and tests refuse.
   * No local root ever resolves such a thread, so nothing here reads this
   * host's disk for it.
   */
  readonly serverCheckout?: (thread: ThreadWithCheckout) => CodeServerCheckoutPort | undefined;
  /**
   * Live observation of the bound checkout. Optional for the same reason as
   * `files.list`: a host that wired no watcher ends the stream immediately, so
   * the renderer keeps its manual refresh instead of waiting on notices that
   * will never come.
   */
  readonly watcher?: Pick<CodeFileWatchService, "watch">;
  /**
   * Bounded search of the bound checkout. Optional for the same reason as
   * `files.list`: a host that wired no searcher answers `unavailable` rather
   * than an empty result, which would read as "the repository has no match".
   */
  readonly searcher?: Pick<CodeSearchService, "search">;
  /**
   * Confined read-only file access for `readFile`, which needs no file helper.
   * Absent uses the live filesystem port the search and test discovery use.
   */
  readonly fileSource?: CodeTestSourcePort;
  readonly content: CodeContentStore;
  readonly evidence?: {
    readonly put: (
      content: string,
      metadata?: { readonly truncated?: boolean; readonly sentFor?: ThreadId },
    ) => CodeEvidenceReference;
    readonly read?: (reference: CodeEvidenceReference) => string | undefined;
  };
  /**
   * Where a thread's attached images live. Optional: a host that wired no
   * attachment store answers `unavailable` rather than pretending an upload
   * succeeded.
   */
  readonly attachments?: CheckoutAttachmentStore;
  readonly uuid: () => string;
  readonly clock: () => string;
  readonly sessionAuthority?: CodeSessionAuthorityStore;
  readonly worktreeSourcePreview?: CodeWorktreeSourcePreviewPort;
  readonly worktreeRefs?: CodeWorktreeRefsPort;
  readonly worktreeBranchSuggestion?: CodeWorktreeBranchSuggestionPort;
  readonly checkWorktreeLocation?: (location: string) => Promise<
    Readonly<{
      status: "ready" | "will-create" | "unmounted" | "invalid";
      resolvedPath?: string;
    }>
  >;
  readonly runWorktreeCleanupSweep?: () => Promise<
    Readonly<{ reclaimedCount: number; skippedCount: number; abandonedCount?: number }>
  >;
  readonly worktreeBranchNames?: CodeWorktreeBranchNamesPort;
  /** Where a managed worktree's cleanup stands, when the host removed its folder; the thread view names it. */
  readonly worktreeCleanup?: (
    checkout: CodeCheckoutIdentity,
  ) => Promise<CleanedUpWorktreeStanding | undefined>;
  readonly managedThreadCreation?: ManagedCheckoutThreadCreationPort;
  /**
   * Read-only host store for user-created linked Git worktrees bound solely by
   * importing an outside CLI session that ran there. Kept completely separate
   * from managed-worktree receipts and cleanup/reclaim services.
   */
  readonly externalLinkedWorktrees?: Pick<ExternalLinkedWorktreeStore, "loadSync" | "record">;
  /**
   * Discovers present, unlocked, non-prunable, non-managed linked Git worktrees
   * for a checkout Project's repository via `git worktree list --porcelain -z`.
   */
  readonly discoverExternalLinkedWorktrees?: (
    input: { readonly projectRoot: string; readonly expectedRepositoryId?: string },
    signal: AbortSignal,
  ) => Promise<ExternalLinkedWorktreeDiscoveryResult>;
  /**
   * Reads a worktree imported from Octant, so a thread on one gets a worktree
   * of this host's own before its first turn here. Without it every thread is
   * taken as this host's own.
   */
  readonly importedWorktrees?: ImportedCodeWorktreePort;
  /** Which checkout threads came from Octant, for those on a checkout with no receipt. */
  readonly importedThreads?: ImportedCheckoutThreadProvenance;
  /** Where a fork starts; without it a fork refuses as unavailable. */
  readonly forkPoints?: CodeForkPointPort;
  /**
   * Reads the conversation a fork would carry over as text. A fork whose
   * conversation cannot be read is refused before anything is created.
   */
  readonly forkConversation?: CodeForkConversationReader;
  /**
   * Copies the connector apps of the calls a fork carries (the source's turns
   * through the fork point) onto the fork, with the pages they use.
   */
  readonly forkConnectorApps?: (input: {
    readonly sourceThreadId: ThreadId;
    readonly forkThreadId: ThreadId;
    readonly throughOperationId: string;
  }) => void;
  /**
   * Journals the outside-content mark a thread made from a marked thread
   * starts with. Without it such a thread is refused; an unmarked source
   * needs nothing.
   */
  readonly recordExternalContentIngestion?: RecordExternalContentIngestion;
  /**
   * Merges a fork's conversation back into the thread it was forked from.
   * Without it a merge is refused as unsupported.
   */
  readonly forkMergeBack?: {
    readonly merge: (
      authenticatedWindowId: WindowId,
      forkThreadId: ThreadId,
      throughOperationId: string,
      contextInputPolicy?: ConversationInputPolicy,
    ) => Promise<CodeForkMergeBackOutcome>;
  };
  readonly probeProvider?: (
    providerInstanceId: ProviderInstanceId,
    selection?: ProjectModelSelection,
  ) => Promise<ProviderProbeResult>;
  /** Server-authoritative Project provider/model policy gate. */
  readonly isProviderModelAllowed?: (input: {
    readonly projectId: ProjectId;
    readonly providerInstanceId: ProviderInstanceId;
    readonly modelId: ProviderModelId;
  }) => boolean;
  readonly workingDirectories: {
    readonly validateChoice?: (
      windowId: WindowId,
      projectId: ProjectId,
      folderId: ThreadWithCheckout["workingFolderId"],
      directory: ThreadWorkingDirectory | undefined,
    ) => Promise<boolean>;
    readonly resolve: (
      authenticatedWindowId: WindowId,
      thread: ThreadWithCheckout,
      checkout: CodeCheckoutIdentity,
      workingDirectory: ThreadWorkingDirectory,
    ) => Promise<string | undefined>;
  };
  /**
   * Told once a checkout thread is archived, by a person or the host's timer,
   * after the journal records it. Archiving keeps the thread; this lets the
   * host reclaim the disk its managed worktree holds when that loses nothing.
   */
  readonly onThreadArchived?: (threadId: ThreadId) => void;
  /**
   * Told once a checkout thread has moved off a checkout, after the journal
   * records the move. A shell the thread started there is reachable only
   * under that checkout, which the thread no longer has, so nothing else
   * could ever end it.
   */
  readonly onThreadCheckoutLeft?: (left: {
    readonly threadId: ThreadId;
    readonly checkoutId: CodeCheckoutId;
  }) => void;
  readonly onWorkingDirectoryChanged: (scope: {
    readonly mode: typeof THREAD_ROUTE.checkout;
    readonly projectId: ProjectId;
    readonly threadId: ThreadId;
  }) => Promise<void>;
  readonly waitForThreadChange?: (
    signal: AbortSignal,
  ) => Promise<void | import("../machineChangeFeed").MachineChangeWaitOutcome>;
  readonly issueContext?: GithubIssueContextPort;
  readonly linearIssueContext?: LinearIssueContextPort;
  readonly terminalSessions?: TerminalSessionImportPort;
  /**
   * The cached pull-request snapshot the sidebar joins linked pull requests
   * from. Optional for the same reason as `files.list`: a host that wired no
   * snapshot leaves every row without pull-request facts rather than
   * pretending the thread has none.
   */
  readonly pullRequests?: CheckoutThreadNavigationPullRequestSource;
  /**
   * Whether a Project's pull requests live on GitLab, read without waiting on
   * glab. Unlinking and done-when conditions are refused there: neither has
   * a GitLab merge request to act on until GitLab merge requests are linked
   * to threads.
   */
  readonly projectForge?: (projectId: ProjectId) => Promise<"gitlab" | undefined>;
  /**
   * Why a person cannot link this pull request to a thread of the Project, in
   * a sentence for them, or nothing when they can. Only the Project's own
   * repository is read, so one elsewhere would be linked and never listed.
   */
  readonly pullRequestLinkRefusal?: (
    authenticatedWindowId: WindowId,
    target: {
      readonly projectId: ProjectId;
      readonly repositoryOwner: string;
      readonly repositoryName: string;
      readonly number: number;
    },
  ) => Promise<string | undefined>;
  /** A person linked or unlinked a pull request: the lists show it at the next read. */
  readonly onPullRequestLinksChanged?: () => void;
  /**
   * The issues each thread's tool calls wrote to, from its journal, and
   * whether Linear is connected on this host (read locally, never from
   * Linear). Absent, no row carries touched issues.
   */
  readonly touchedIssues?: CheckoutThreadNavigationTouchedIssueSource;
  /**
   * Operation ids of provider turns removed by a conversation rewind on a
   * thread. When supplied, coordinator progress and unread classification use
   * the same cached rewind set as the board; otherwise they fall back to the
   * journal directly.
   */
  readonly rewoundTurnIds?: (threadId: ThreadId) => ReadonlySet<string>;
  /**
   * The issues each thread is linked to, and the way to link and unlink them.
   * Absent, threads carry no links and the link commands are unavailable.
   */
  readonly linkedIssues?: CodeLinkedIssuesPort;
}

/** A thread's issue links, on their own journal aggregate. */
export interface CodeLinkedIssuesPort {
  list(threadId: string): ReadonlyArray<ThreadLinkedIssue>;
  /** `list` for a whole thread list, keyed by thread id; a thread left out is asked alone. */
  listForThreads?(
    threadIds: ReadonlyArray<string>,
  ): ReadonlyMap<string, ReadonlyArray<ThreadLinkedIssue>>;
  link(
    threadId: string,
    issue: LinkedIssueRef,
    source: LinkedIssueSource,
    actor?: EventActor,
  ): LinkIssueOutcome;
  unlink(threadId: string, issue: LinkedIssueRef, actor?: EventActor): UnlinkIssueOutcome;
  /**
   * The GitHub host a person's reference links on. A short reference names
   * none and is the thread's Project's host, resolved even before any window
   * has read the Project; a pasted link names its own, used while it is
   * connected. Signed out refuses the link. Absent: the named host, else
   * github.com.
   */
  githubHost?(threadId: string, named: string | undefined): Promise<ProjectForgeHost>;
  /** A Linear identifier's node id, read through the Linear plugin. */
  resolveLinear(
    identifier: string,
    signal: AbortSignal,
    accountRef?: string,
  ): Promise<
    | { readonly status: "found"; readonly issueId: string }
    | { readonly status: "not-found" | "unavailable" }
  >;
}

export interface CheckoutThreadNavigationTouchedIssueSource {
  issuesFor(threadId: ThreadId, thread?: ThreadWithCheckout): ReadonlyArray<ThreadTouchedIssue>;
  /**
   * `issuesFor` for a whole list, keyed by thread id, so a list read does not
   * ask per thread. A thread left out is asked alone.
   */
  issuesForThreads?(
    threads: ReadonlyArray<ThreadWithCheckout>,
  ): ReadonlyMap<string, ReadonlyArray<ThreadTouchedIssue>>;
  linearConnected(): boolean;
  /**
   * The host the Project's remotes last resolved, or undefined before they
   * have: an issue is then left out rather than linked on github.com.
   */
  repositoryHost?(projectId: ThreadWithCheckout["projectId"]): string | undefined;
}

export interface CheckoutThreadNavigationPullRequestSource {
  snapshot(
    authenticatedWindowId: WindowId,
  ): ThreadBoardPullRequestSnapshot | Promise<ThreadBoardPullRequestSnapshot>;
}

/**
 * Answers each Project once for the length of one list read. A list asks about
 * every thread's Project, and at 6,000 threads that was 2,800 statements for
 * 16 Projects. Kept only for the one read, so it never outlives a change.
 */
function oncePerProject<A>(read: (projectId: ProjectId) => A): (projectId: ProjectId) => A {
  const answers = new Map<string, { readonly answer: A }>();
  return (projectId) => {
    const key = String(projectId);
    const held = answers.get(key);
    if (held !== undefined) return held.answer;
    const answer = read(projectId);
    answers.set(key, { answer });
    return answer;
  };
}

/**
 * Path handed to the file root authority when a listing starts at the checkout
 * root. The authority derives a per-file id from it and otherwise ignores it;
 * listing never opens this file, it only needs the authority's root decision.
 */
const CODE_LISTING_ROOT_PROBE_PATH = decodeCodeRelativePath("package.json");
const isCodeRelativePath = Schema.is(CodeRelativePathSchema);

/**
 * The slice of the shared content store that opened-file staging may hold.
 *
 * Browsing stages bytes the editor reads once, while saving stages bytes the
 * checkout is about to receive. Both use the same store, so the browsing cache
 * is bounded well inside the store's own limits: at most this many opened
 * references and this many bytes stay staged, and one incoming open of at most
 * `MAX_EDITABLE_CODE_FILE_BYTES` is the only overshoot. The remainder of the
 * store's default 128 entries and 32 MiB therefore stays available to saves no
 * matter how many files a window opens.
 */
export const MAXIMUM_OPENED_CODE_FILE_ENTRIES = 16;
export const MAXIMUM_OPENED_CODE_FILE_BYTES = 8 * 1024 * 1024;
export const MAXIMUM_BROWSED_CODE_FILE_PATHS = 512;

export interface CodeListFilesInput {
  readonly threadId: ThreadId;
  readonly checkoutId: CodeCheckoutId;
  /** Subdirectory relative to the checkout root. Absent lists the root. */
  readonly directory?: CodeRelativePath | undefined;
  /** Request only immediate children of the checkout root. */
  readonly rootOnly?: boolean | undefined;
  readonly signal?: AbortSignal | undefined;
}

/** The `directory` field of a listing request, absent when the listing starts at the root. */
function listingDirectory(
  root: CodeFileRootResolution,
  named: CodeRelativePath | undefined,
): { readonly directory?: CodeRelativePath } {
  if (named === undefined) return {};
  const directory = directoryInResolvedRoot(root, named);
  return directory === undefined ? {} : { directory };
}

/** Drop the flag rather than storing `false`, so a pre-flag journal and an opt-out replay the same. */
/** A thread without the two choices a mode change states afresh. */
function withoutAccessChoices(
  thread: ThreadWithCheckout,
): Omit<ThreadWithCheckout, "autoApprove" | "fullAccessSandbox" | "planReturnPolicy" | "strict"> {
  // Strict is dropped too, so the change's own choice (or null, returning
  // the thread to its Project's and Settings' default) is all that stays.
  const {
    autoApprove: _autoApprove,
    fullAccessSandbox: _fullAccessSandbox,
    planReturnPolicy: _planReturnPolicy,
    strict: _strict,
    ...rest
  } = thread;
  return rest;
}

/**
 * The thread's own Strict choice after a mode change: the command's, else the
 * thread's; null clears it so the thread follows its Project and Settings.
 */
function threadStrictChoice(
  requested: boolean | null | undefined,
  current: boolean | undefined,
): { readonly strict?: boolean } {
  const chosen = requested === undefined ? current : requested;
  return chosen === null || chosen === undefined ? {} : { strict: chosen };
}

/**
 * A thread back in play carries neither rest: completion and snooze are
 * dropped rather than stored as "not any more", so a thread that was never
 * put away and one that came back are the same record.
 */
function readWaitingSince(
  waits: ReadonlyMap<string, string> | undefined,
  threadId: ThreadId,
): UtcTimestamp | undefined {
  const since = waits?.get(String(threadId));
  if (since === undefined) return undefined;
  try {
    return decodeUtcTimestamp(since);
  } catch {
    return undefined;
  }
}

/** A check snooze cannot follow a thread into a new Project, binding or lifecycle. */
function withoutCheckSnooze(thread: ThreadWithCheckout): ThreadWithCheckout {
  if (!thread.snooze?.checkWaitGeneration) return thread;
  const { snooze: _snooze, ...rest } = thread;
  return rest;
}

interface NamedPullRequest {
  readonly owner: string;
  readonly repository: string;
  readonly number: number;
}

function withoutPullRequest<Entry extends NamedPullRequest>(
  entries: ReadonlyArray<Entry> | undefined,
  named: NamedPullRequest,
): ReadonlyArray<Entry> {
  return (entries ?? []).filter(
    (entry) =>
      entry.number !== named.number ||
      entry.owner.toLowerCase() !== named.owner.toLowerCase() ||
      entry.repository.toLowerCase() !== named.repository.toLowerCase(),
  );
}

/**
 * The thread with one pull request linked or unlinked by a person: each list
 * holds one entry per pull request, the newest kept within the bound, and the
 * act takes the pull request off the other list.
 */
function withPullRequestLink(
  current: ThreadWithCheckout,
  command: NamedPullRequest,
  change: "link" | "unlink",
  at: UtcTimestamp,
): ThreadWithCheckout {
  const { linkedPullRequests, unlinkedPullRequests, ...thread } = current;
  const named = {
    owner: command.owner,
    repository: command.repository,
    number: command.number,
  };
  const linked = [
    ...withoutPullRequest(linkedPullRequests, named),
    ...(change === "link" ? [{ ...named, linkedAt: at }] : []),
  ].slice(-MAX_CHECKOUT_THREAD_LINKED_PULL_REQUESTS);
  const unlinked = [
    ...withoutPullRequest(unlinkedPullRequests, named),
    ...(change === "unlink" ? [{ ...named, unlinkedAt: at }] : []),
  ].slice(-MAX_CHECKOUT_THREAD_UNLINKED_PULL_REQUESTS);
  return {
    ...thread,
    ...(linked.length === 0 ? {} : { linkedPullRequests: linked }),
    ...(unlinked.length === 0 ? {} : { unlinkedPullRequests: unlinked }),
  };
}

const CODE_MOVE_REFUSALS = {
  "checkout-unreadable": "That Project's repository folder cannot be read right now.",
  "checkout-would-not-stay-valid":
    "This thread’s checkout would not stay valid in that Project. Choose one linked to the same repository folder.",
} as const;

/** A merged pull request as the put-away pass names it. */
export interface MergedPullRequest {
  readonly baseRepository: string;
  readonly number: number;
  /** `closed` for a pull request closed without merging; absent means merged. */
  readonly outcome?: "closed" | undefined;
}

/**
 * Whether a recorded entry already accounts for an observed one. A record made
 * because a pull request closed does not cover its later merge: the person
 * can reopen and merge it after taking the thread back.
 */
export function recordCoversPullRequest(
  known: MergedPullRequest,
  observed: MergedPullRequest,
  same: (left: MergedPullRequest, right: MergedPullRequest) => boolean,
): boolean {
  return same(known, observed) && (known.outcome !== "closed" || observed.outcome === "closed");
}

/** What putting a thread away for its merged pull request did. */
export type MergedThreadPutAwayOutcome =
  | { readonly status: "put-away" | "recorded" }
  | {
      readonly status: "skipped";
      readonly reason:
        | "not-found"
        | "not-active"
        | "already-put-away"
        | "busy"
        | "child-work"
        | "follow-ups-open"
        | "never";
    };

const COMPLETE_REFUSALS = {
  archived: "An archived thread cannot be settled.",
  executing: "Wait for the running turn to finish before settling this thread.",
  "awaiting-input": "This thread is waiting on you; answer it before settling it.",
} as const;

const SNOOZE_REFUSALS = {
  archived: "An archived thread cannot be snoozed.",
  "awaiting-input": "This thread is waiting on you; answer it before snoozing it.",
  "wake-time-not-in-future": "Pick a wake time that is still ahead.",
} as const;

export interface CodeSearchFilesInput {
  readonly threadId: ThreadId;
  readonly checkoutId: CodeCheckoutId;
  readonly scope: CodeSearchScope;
  readonly query: string;
  readonly signal?: AbortSignal | undefined;
}

export interface CodeWatchFilesInput {
  readonly threadId: ThreadId;
  readonly checkoutId: CodeCheckoutId;
  /**
   * One of the Project's extra folders, by absolute path, to watch instead of
   * the checkout. The root authority places it or the watch is refused.
   */
  readonly folder?: CodeRelativePath | undefined;
  readonly rootOnly?: boolean | undefined;
  readonly folders?: ReadonlyArray<CodeRelativePath | ".">;
  readonly signal?: AbortSignal | undefined;
}

export interface CodeListTestsInput {
  readonly threadId: ThreadId;
  readonly checkoutId: CodeCheckoutId;
}

export interface CodeReadFileInput {
  readonly threadId: ThreadId;
  readonly checkoutId: CodeCheckoutId;
  readonly relativePath: CodeRelativePath;
  readonly maximumBytes: number;
}

export interface CodeOpenFileInput {
  readonly threadId: ThreadId;
  readonly checkoutId: CodeCheckoutId;
  readonly relativePath: CodeRelativePath;
  readonly signal?: AbortSignal | undefined;
}

export interface CodeOpenCitedFileInput {
  readonly threadId: ThreadId;
  readonly checkoutId: CodeCheckoutId;
  /** The path as the reply wrote it, without a line suffix. */
  readonly path: string;
  /** A local window or a device the host's own person paired at Full. */
  readonly actsAsHostPerson: boolean;
  readonly signal?: AbortSignal | undefined;
}

export interface CodeSaveFileInput {
  readonly threadId: ThreadId;
  readonly checkoutId: CodeCheckoutId;
  readonly relativePath: CodeRelativePath;
  readonly expectedIdentity: FileIdentity;
  readonly expectedDigest: string;
  readonly text: string;
}

/** Why a managed worktree creation was refused, and the branch it asked for. */
export interface CodeManagedCreationRefusal {
  readonly reason: string;
  readonly branch: string;
}

type CommandOf<Kind extends CheckoutThreadCommand["kind"]> = Extract<
  CheckoutThreadCommand,
  { readonly kind: Kind }
>;

type CoordinatorEdit = CommandOf<
  | typeof THREAD_COMMAND.checkout.setCoordinator
  | typeof THREAD_COMMAND.checkout.setCoordinatorBounds
  | typeof THREAD_COMMAND.checkout.setCoordinatorChoices
  | typeof THREAD_COMMAND.checkout.setCoordinatorDoneWhen
  | typeof THREAD_COMMAND.checkout.setCoordinatorScope
  | typeof THREAD_COMMAND.checkout.setMessageWake
  | typeof THREAD_COMMAND.checkout.setCoordinatorWake
>;

/** The fields a coordinator edit may write; one named as undefined is dropped. */
type CoordinatorRoleChanges = {
  readonly [
    Field in
      | "coordinator"
      | "coordinatorBounds"
      | "coordinatorChoices"
      | "coordinatorDirection"
      | "coordinatorDoneWhen"
      | "coordinatorScope"
      | "coordinatorWorkerLevel"
      | "messageWake"
      | "coordinatorWakeOff"
  ]?: ThreadWithCheckout[Field] | undefined;
};

/** The thread with only the named role fields changed, at its next version. */
function threadWithRoleChanges(
  thread: ThreadWithCheckout,
  changes: CoordinatorRoleChanges,
  stamp: { readonly version: number; readonly updatedAt: UtcTimestamp },
): ThreadWithCheckout {
  const kept = Object.entries({ ...thread, ...changes }).filter(([, value]) => value !== undefined);
  return decodeThreadWithCheckout({ ...Object.fromEntries(kept), ...stamp });
}

// These edits share a single, versioned thread update. Commands with their own
// event streams or idempotency rules finish before this point.
type ThreadEdit = CommandOf<
  | typeof THREAD_COMMAND.checkout.rename
  | typeof THREAD_COMMAND.checkout.pin
  | typeof THREAD_COMMAND.checkout.changeLifecycle
  | typeof THREAD_COMMAND.checkout.complete
  | typeof THREAD_COMMAND.checkout.reopen
  | typeof THREAD_COMMAND.checkout.wake
  | typeof THREAD_COMMAND.checkout.snooze
  | typeof THREAD_COMMAND.checkout.snoozeUntilChecks
  | typeof THREAD_COMMAND.checkout.snoozeAtUsageReset
  | typeof THREAD_COMMAND.checkout.changeAccess
  | typeof THREAD_COMMAND.checkout.changeProvider
  | typeof THREAD_COMMAND.checkout.changeDocumentDelivery
  | typeof THREAD_COMMAND.checkout.changeBrowserProfile
  | typeof THREAD_COMMAND.checkout.linkPullRequest
  | typeof THREAD_COMMAND.checkout.unlinkPullRequest
  | typeof THREAD_COMMAND.checkout.markDone
  | typeof THREAD_COMMAND.checkout.setAutoSettle
  | typeof THREAD_COMMAND.checkout.changeWorkingDirectory
>;

// Activity pinning is permitted on permanent Project conversations independently
// of the icon rail; all lifecycle, placement, role, and naming mutations remain
// owned by the Project.
const PROJECT_OWNED_ACTIONS: ReadonlySet<CheckoutThreadCommand["kind"]> = new Set<
  CheckoutThreadCommand["kind"]
>([
  THREAD_COMMAND.checkout.markDone,
  THREAD_COMMAND.checkout.changeLifecycle,
  THREAD_COMMAND.checkout.complete,
  THREAD_COMMAND.checkout.setAutoSettle,
  THREAD_COMMAND.checkout.setCoordinator,
  THREAD_COMMAND.checkout.move,
  THREAD_COMMAND.checkout.moveToWorktree,
  THREAD_COMMAND.checkout.rename,
  THREAD_COMMAND.checkout.snooze,
  THREAD_COMMAND.checkout.snoozeUntilChecks,
  THREAD_COMMAND.checkout.snoozeAtUsageReset,
]);

export class CheckoutThreadServiceError extends Error {
  override readonly name = "CheckoutThreadServiceError";

  constructor(
    readonly failure: CheckoutThreadFailure,
    /**
     * Set when a managed worktree creation was refused. The failure's message
     * is worded for the person who chose the branch in a window; a caller that
     * chose it itself, such as a workflow step, words the refusal from this.
     */
    readonly creationRefusal?: CodeManagedCreationRefusal,
  ) {
    super(failure.message);
  }
}

export class CheckoutThreadService {
  /** Each limited thread's stop as last read from the journal, keyed by its work record. */
  readonly #limitStops = new Map<
    string,
    {
      readonly key: string;
      readonly state: string | undefined;
      readonly limit: ProviderUsageLimit | undefined;
    }
  >();
  /** Each coordinator's routine-only / notable sequence fact, cached by its latest work record. */
  readonly #coordinatorQuietActivity = new Map<
    string,
    {
      readonly key: string;
      readonly routineBackgroundOnly: boolean;
      readonly notableLastSequence: number | undefined;
    }
  >();
  readonly #moveHeld: ((id: string) => boolean) | undefined;
  readonly #persistence: CheckoutThreadPersistencePort;
  readonly #coordinatorsPerProject: (() => number) | undefined;
  readonly #modelRolesInSettings:
    | (() => Pick<NativeHarnessRoutingConfiguration, "slots">)
    | undefined;
  readonly #access: CodeWindowAccessPort;
  readonly #checkouts: CodeCheckoutObservationPort;
  readonly #repositoryActivity = new ThreadRepositoryActivity();
  readonly #threadRepositories: ThreadRepositoryPorts | undefined;
  readonly #hasThreadHistory: CheckoutThreadServiceOptions["hasThreadHistory"];
  readonly #roots: CodeFileRootAuthorityPort;
  readonly #gitHistory: CheckoutThreadServiceOptions["gitHistory"];
  readonly #lineAttribution: CheckoutThreadServiceOptions["lineAttribution"];
  readonly #serverGitHistory: CheckoutThreadServiceOptions["serverGitHistory"];
  readonly #files: CheckoutThreadServiceOptions["files"];
  readonly #tests: CodeRepositoryTestDiscoveryPort | undefined;
  readonly #serverCheckout: CheckoutThreadServiceOptions["serverCheckout"];
  readonly #watcher: Pick<CodeFileWatchService, "watch"> | undefined;
  /**
   * Open file watches, by the window that opened them. A watch is the one Code
   * read that outlives the request that authorized it, so revoking a window has
   * to reach the streams it left running rather than only the next reconnect.
   */
  readonly #openWatches = new Map<string, Set<AbortController>>();
  readonly #searcher: Pick<CodeSearchService, "search"> | undefined;
  readonly #fileSource: CodeTestSourcePort;
  readonly #content: CodeContentStore;
  readonly #evidence: CheckoutThreadServiceOptions["evidence"];
  readonly #attachments: CheckoutThreadServiceOptions["attachments"];
  readonly #uuid: () => string;
  readonly #clock: () => string;
  readonly #sessionAuthority: CodeSessionAuthorityStore;
  readonly #worktreeSourcePreview: CodeWorktreeSourcePreviewPort | undefined;
  readonly #worktreeRefs: CodeWorktreeRefsPort | undefined;
  readonly #worktreeBranchSuggestion: CodeWorktreeBranchSuggestionPort | undefined;
  readonly #checkWorktreeLocation: CheckoutThreadServiceOptions["checkWorktreeLocation"];
  readonly #runWorktreeCleanupSweep: CheckoutThreadServiceOptions["runWorktreeCleanupSweep"];
  readonly #worktreeBranchNames: CodeWorktreeBranchNamesPort | undefined;
  /** Windows with a branch-name suggestion in flight: a window has at most one. */
  readonly #suggestingWindows = new Set<string>();
  readonly #worktreeCleanup: CheckoutThreadServiceOptions["worktreeCleanup"];
  readonly #managedThreadCreation: ManagedCheckoutThreadCreationPort | undefined;
  /**
   * Checkouts journaled by a creation that has not yet bound its thread.
   * `bootstrap` is not serialised against commands, and without this another
   * window opening Code would remove the row as an orphan.
   */
  readonly #bindingCheckoutIds = new Set<string>();
  /**
   * Threads whose managed creation is under way in this process. Recovery
   * leaves such a thread alone: the creation rolls back its own checkout.
   */
  readonly #creatingThreadIds = new Set<string>();
  readonly #workflowOwnerOfOperation: CheckoutThreadServiceOptions["workflowOwnerOfOperation"];
  readonly #unboundCreationRecovery: CheckoutThreadServiceOptions["unboundCreationRecovery"];
  readonly #externalLinkedWorktrees: CheckoutThreadServiceOptions["externalLinkedWorktrees"];
  readonly #discoverExternalLinkedWorktrees: CheckoutThreadServiceOptions["discoverExternalLinkedWorktrees"];
  readonly #importedWorktrees: ImportedCodeWorktreePort | undefined;
  readonly #importedThreads: ImportedCheckoutThreadProvenance | undefined;
  readonly #forkPoints: CodeForkPointPort | undefined;
  readonly #forkMergeBack: CheckoutThreadServiceOptions["forkMergeBack"];
  readonly #forkConversation: CodeForkConversationReader | undefined;
  readonly #forkConnectorApps: CheckoutThreadServiceOptions["forkConnectorApps"];
  readonly #recordExternalContentIngestion: CheckoutThreadServiceOptions["recordExternalContentIngestion"];
  readonly #probeProvider: CheckoutThreadServiceOptions["probeProvider"];
  readonly #isProviderModelAllowed: CheckoutThreadServiceOptions["isProviderModelAllowed"];
  readonly #newThreadOfferIds: CheckoutThreadServiceOptions["newThreadOfferIds"];
  readonly #helperModelRolesSetUp: CheckoutThreadServiceOptions["helperModelRolesSetUp"];
  readonly #workingDirectories: CheckoutThreadServiceOptions["workingDirectories"];
  readonly #onWorkingDirectoryChanged: CheckoutThreadServiceOptions["onWorkingDirectoryChanged"];
  readonly #onThreadArchived: CheckoutThreadServiceOptions["onThreadArchived"];
  readonly #onThreadCheckoutLeft: CheckoutThreadServiceOptions["onThreadCheckoutLeft"];
  readonly #waitForThreadChange: CheckoutThreadServiceOptions["waitForThreadChange"];
  readonly #pullRequests: CheckoutThreadNavigationPullRequestSource | undefined;
  readonly #projectForge: CheckoutThreadServiceOptions["projectForge"];
  readonly #pullRequestLinkRefusal: CheckoutThreadServiceOptions["pullRequestLinkRefusal"];
  readonly #onPullRequestLinksChanged: CheckoutThreadServiceOptions["onPullRequestLinksChanged"];
  readonly #touchedIssues: CheckoutThreadNavigationTouchedIssueSource | undefined;
  readonly #linkedIssues: CodeLinkedIssuesPort | undefined;
  readonly #rewoundTurnIds: CheckoutThreadServiceOptions["rewoundTurnIds"];
  readonly #projectReportPage: CheckoutThreadServiceOptions["projectReportPage"];
  readonly #projectReportActivity: CheckoutThreadServiceOptions["projectReportActivity"];
  readonly #readReportEvidence: CheckoutThreadServiceOptions["readReportEvidence"];
  readonly #recordScopedAct: CheckoutThreadServiceOptions["recordScopedAct"];
  readonly #readLatestFinishedReceipt:
    | ((threadId: string) => ThreadFinishedReceipt | undefined)
    | undefined;
  readonly #putAwayWhenDone: () => boolean;
  readonly #unfinishedWork: ((threadId: string) => ThreadUnfinishedWork | undefined) | undefined;
  readonly #openFollowUps: CheckoutThreadServiceOptions["openFollowUps"];
  readonly #queuedCoordinatorStarts: CheckoutThreadServiceOptions["queuedCoordinatorStarts"];
  readonly #coordinatorChangePlan: CheckoutThreadServiceOptions["coordinatorChangePlan"];
  readonly #coordinatorDirectionRefusal: CheckoutThreadServiceOptions["coordinatorDirectionRefusal"];
  readonly #modelRule: CheckoutThreadServiceOptions["modelRule"];
  readonly #liveTurns: LiveTurnRegistry | undefined;
  readonly #runningSubagentCounts: (() => ReadonlyMap<string, number>) | undefined;
  readonly #runningTerminalCounts: (() => ReadonlyMap<string, number>) | undefined;
  readonly #withNavigationSummaries: NonNullable<
    CheckoutThreadServiceOptions["withNavigationSummaries"]
  >;
  readonly #threadsWithAgentsAtWork: CheckoutThreadServiceOptions["threadsWithAgentsAtWork"];
  readonly #threadsWaitingSince:
    | ((threadIds?: ReadonlyArray<string>) => ReadonlyMap<string, string>)
    | undefined;
  readonly #awaitsHarnessApproval: ((threadId: string) => boolean) | undefined;
  readonly #turnAwaiting: CheckoutThreadServiceOptions["turnAwaiting"];
  readonly #turnAsksEndOnArchive: CheckoutThreadServiceOptions["turnAsksEndOnArchive"];
  readonly #workerRequestWait: CheckoutThreadServiceOptions["workerRequestWait"];
  readonly #issueContext?: GithubIssueContextPort;
  readonly #terminalSessions: TerminalSessionImportPort | undefined;
  readonly #linearIssueContext?: LinearIssueContextPort;
  readonly #resolveThreadExtraFolders: CheckoutThreadServiceOptions["resolveThreadExtraFolders"];
  readonly #threadStrict: CheckoutThreadServiceOptions["threadStrict"];
  /**
   * Content staged by `openFile` for the editor, keyed by the staged content
   * id in least-recently-opened order. The reference, not the file, is the
   * unit: an editor holds the reference it was opened with and fetches the
   * bytes separately, so every open keeps its own record and two opens of one
   * file hold two. Process-local like the content store itself: opened bytes
   * are a rebuildable read, never journal state, and `readContent` authorizes
   * them through the owning thread's Project exactly like persisted
   * references.
   */
  readonly #openedFiles = new Map<
    string,
    { readonly threadId: ThreadId; readonly content: CodeContentReference }
  >();
  #openedFileBytes = 0;
  /**
   * Process-local map of opaque file ids opened through `openFile` to the path
   * named when they were opened, in least-recently-opened order. Browsing an
   * untouched file (including binary or oversized read-only files) appends no
   * journaled `CodeFileReference`, so desktop handoff uses this table and still
   * re-runs full window, thread, checkout, and root confinement checks on every
   * request.
   */
  readonly #browsedFiles = new Map<string, CodeRelativePath>();

  constructor(options: CheckoutThreadServiceOptions) {
    this.#moveHeld = options.moveHeld;
    this.#persistence = options.persistence;
    this.#coordinatorsPerProject = options.coordinatorsPerProject;
    this.#modelRolesInSettings = options.modelRolesInSettings;
    this.#access = options.access;
    this.#checkouts = options.checkouts;
    this.#threadRepositories = options.threadRepositories;
    this.#hasThreadHistory = options.hasThreadHistory;
    this.#roots = options.roots;
    this.#resolveThreadExtraFolders = options.resolveThreadExtraFolders;
    this.#threadStrict = options.threadStrict;
    this.#gitHistory = options.gitHistory;
    this.#lineAttribution = options.lineAttribution;
    this.#serverGitHistory = options.serverGitHistory;
    this.#files = options.files;
    this.#tests = options.tests;
    this.#serverCheckout = options.serverCheckout;
    this.#watcher = options.watcher;
    this.#searcher = options.searcher;
    this.#fileSource = options.fileSource ?? liveCodeTestSourcePort;
    this.#content = options.content;
    this.#evidence = options.evidence;
    this.#attachments = options.attachments;
    this.#uuid = options.uuid;
    this.#clock = options.clock;
    this.#sessionAuthority = options.sessionAuthority ?? new CodeSessionAuthorityStore();
    this.#worktreeSourcePreview = options.worktreeSourcePreview;
    this.#worktreeRefs = options.worktreeRefs;
    this.#worktreeBranchSuggestion = options.worktreeBranchSuggestion;
    this.#checkWorktreeLocation = options.checkWorktreeLocation;
    this.#runWorktreeCleanupSweep = options.runWorktreeCleanupSweep;
    this.#worktreeBranchNames = options.worktreeBranchNames;
    this.#worktreeCleanup = options.worktreeCleanup;
    this.#managedThreadCreation = options.managedThreadCreation;
    this.#workflowOwnerOfOperation = options.workflowOwnerOfOperation;
    this.#unboundCreationRecovery = options.unboundCreationRecovery;
    this.#externalLinkedWorktrees = options.externalLinkedWorktrees;
    this.#discoverExternalLinkedWorktrees = options.discoverExternalLinkedWorktrees;
    this.#importedWorktrees = options.importedWorktrees;
    this.#importedThreads = options.importedThreads;
    this.#forkPoints = options.forkPoints;
    this.#forkMergeBack = options.forkMergeBack;
    this.#forkConversation = options.forkConversation;
    this.#forkConnectorApps = options.forkConnectorApps;
    this.#recordExternalContentIngestion = options.recordExternalContentIngestion;
    this.#probeProvider = options.probeProvider;
    this.#isProviderModelAllowed = options.isProviderModelAllowed;
    this.#newThreadOfferIds = options.newThreadOfferIds;
    this.#helperModelRolesSetUp = options.helperModelRolesSetUp;
    this.#workingDirectories = options.workingDirectories;
    this.#onWorkingDirectoryChanged = options.onWorkingDirectoryChanged;
    this.#onThreadArchived = options.onThreadArchived;
    this.#onThreadCheckoutLeft = options.onThreadCheckoutLeft;
    this.#waitForThreadChange = options.waitForThreadChange;
    this.#pullRequests = options.pullRequests;
    this.#projectForge = options.projectForge;
    this.#pullRequestLinkRefusal = options.pullRequestLinkRefusal;
    this.#onPullRequestLinksChanged = options.onPullRequestLinksChanged;
    this.#touchedIssues = options.touchedIssues;
    this.#linkedIssues = options.linkedIssues;
    this.#rewoundTurnIds = options.rewoundTurnIds;
    this.#liveTurns = options.liveTurns;
    this.#runningSubagentCounts = options.runningSubagentCounts;
    this.#runningTerminalCounts = options.runningTerminalCounts;
    this.#threadsWaitingSince = options.threadsWaitingSince;
    this.#threadsWithAgentsAtWork = options.threadsWithAgentsAtWork;
    this.#withNavigationSummaries = options.withNavigationSummaries ?? ((read) => read(new Set()));
    this.#awaitsHarnessApproval = options.awaitsHarnessApproval;
    this.#turnAwaiting = options.turnAwaiting;
    this.#turnAsksEndOnArchive = options.turnAsksEndOnArchive;
    this.#workerRequestWait = options.workerRequestWait;
    this.#projectReportPage = options.projectReportPage;
    this.#projectReportActivity = options.projectReportActivity;
    this.#readReportEvidence = options.readReportEvidence;
    this.#readLatestFinishedReceipt = options.readLatestFinishedReceipt;
    this.#recordScopedAct = options.recordScopedAct;
    this.#putAwayWhenDone = options.putAwayWhenDone ?? (() => false);
    this.#unfinishedWork = options.unfinishedWork;
    this.#openFollowUps = options.openFollowUps;
    this.#queuedCoordinatorStarts = options.queuedCoordinatorStarts;
    this.#coordinatorChangePlan = options.coordinatorChangePlan;
    this.#coordinatorDirectionRefusal = options.coordinatorDirectionRefusal;
    this.#modelRule = options.modelRule;
    if (options.issueContext !== undefined) {
      this.#issueContext = options.issueContext;
    }
    this.#terminalSessions = options.terminalSessions;
    if (options.linearIssueContext !== undefined) {
      this.#linearIssueContext = options.linearIssueContext;
    }
  }

  async navigation(authenticatedWindowId: WindowId): Promise<CheckoutThreadNavigation> {
    const [threads, pullRequests] = await Promise.all([
      this.#visibleThreads(authenticatedWindowId, "navigation"),
      this.#pullRequestSnapshot(authenticatedWindowId),
    ]);
    const activity = this.#visibleActivity(threads);
    const planners = this.#visiblePlanners(threads);
    const conversations = this.#visibleConversations(threads);
    return {
      threads,
      activity,
      runtime: this.#visibleRuntime(
        threads,
        pullRequests,
        activity,
        planners.plannerThreadIds,
        conversations.projectConversationIds,
      ),
      ...planners,
      ...conversations,
      ...this.#leftProposals(threads),
    };
  }

  /** A conflict pass must not load the navigation snapshot, which observes other Projects. */
  async idleBoardBranches(
    windowId: WindowId,
    projectId: ProjectId,
    signal: AbortSignal,
  ): Promise<ReadonlyArray<ThreadWithCheckout>> {
    if (
      signal.aborted ||
      !this.#access.canBrowseProject(projectId) ||
      !(await this.#access.canAccessProject(windowId, projectId)) ||
      signal.aborted
    )
      return [];
    const threads = this.#persistence
      .readListedThreadsWithCheckout("navigation")
      .filter((thread) => thread.projectId === projectId);
    const works = this.#persistence.readCheckoutRuntimeWorksForThreads(
      threads.map((thread) => thread.id),
    );
    const subagents = this.#runningSubagentCounts?.();
    const terminals = this.#runningTerminalCounts?.();
    const busy = new Set<ThreadWithCheckout["checkoutId"]>();
    // A coordinator or another non-card thread can still use a card's checkout.
    for (const thread of threads) {
      const id = String(thread.id);
      const { executing, awaitingKind, runningTerminalCount, runningSubagentCount } =
        this.#boardActivity(thread.id, works.get(id) ?? [], subagents, terminals);
      if (executing || awaitingKind !== undefined || runningTerminalCount || runningSubagentCount) {
        busy.add(thread.checkoutId);
        for (const linked of thread.linkedCheckouts ?? []) busy.add(linked.checkoutId);
      }
    }
    return boardMembers({ threads, ...this.#visiblePlanners(threads) })
      .filter((thread) => !busy.has(thread.checkoutId))
      .map((thread) => this.#sessionAuthority.effectiveThread(windowId, thread));
  }

  /**
   * Running checkout threads for lightweight fleet/status polling without fetching
   * PR snapshots, linked/touched issues, checkouts, planners, or conversations.
   */
  async runningThreads(authenticatedWindowId: WindowId): Promise<
    ReadonlyArray<{
      readonly threadId: string;
      readonly title: string;
      readonly projectId: ProjectId;
      readonly turnStartedAt?: string;
    }>
  > {
    const threads = await this.#visibleThreads(authenticatedWindowId, "listed");
    const running: Array<{
      readonly threadId: string;
      readonly title: string;
      readonly projectId: ProjectId;
      readonly turnStartedAt?: string;
    }> = [];
    for (const thread of threads) {
      const { executing, awaitingKind } = this.#turnActivity(thread.id);
      if (!executing) continue;
      const live =
        awaitingKind !== undefined ? undefined : this.#liveTurns?.read(String(thread.id));
      running.push({
        threadId: String(thread.id),
        title: thread.title,
        projectId: thread.projectId,
        ...(live?.turnStartedAt === undefined ? {} : { turnStartedAt: live.turnStartedAt }),
      });
    }
    return running;
  }

  /**
   * Message search over the prompt and reply of each provider turn. It lists
   * exactly the threads bootstrap lists, by the same browse rule, and the
   * projection leaves out turns a rewind removed.
   */
  async searchTranscript(
    authenticatedWindowId: WindowId,
    query: string,
  ): Promise<CheckoutTranscriptSearch> {
    const trimmed = query.trim();
    if (trimmed.length === 0) return { query: "", hits: [], truncated: false };
    if (trimmed.length > MAX_FOLDERLESS_TRANSCRIPT_SEARCH_QUERY_LENGTH) {
      throw this.#failure("invalid", "Transcript search query is too long.");
    }
    const search = this.#persistence.searchCheckoutTranscript;
    if (search === undefined) throw this.#failure("unavailable", "Message search is unavailable.");
    const threads = new Map(
      (await this.#visibleThreads(authenticatedWindowId, "all")).map(
        (thread) => [String(thread.id), thread] as const,
      ),
    );
    const found = search(trimmed, new Set(threads.keys()));
    const hits: CheckoutTranscriptSearch["hits"][number][] = [];
    for (const match of found.matches) {
      const thread = threads.get(String(match.threadId));
      if (thread === undefined) continue;
      hits.push({
        threadId: thread.id,
        operationId: match.operationId,
        title: thread.title,
        lifecycle: thread.lifecycle === "archived" ? "archived" : "active",
        projectId: thread.projectId,
        snippet: match.snippet,
        ...(match.matchRanges.length === 0 ? {} : { matchRanges: match.matchRanges }),
      });
    }
    return { query: trimmed, hits, truncated: found.truncated };
  }

  /** Host clock time of each Project's last checkout observation from bootstrap. */
  readonly #lastCheckoutProbe = new Map<string, number>();

  #recheckDue(projectId: string): boolean {
    const last = this.#lastCheckoutProbe.get(projectId);
    return (
      last === undefined || Date.parse(this.#clock()) - last >= UNAVAILABLE_CHECKOUT_RECHECK_MS
    );
  }

  /**
   * Observes the thread's Project folder, undefined when it cannot be read. A
   * folder read again as the thread's own checkout is recorded available; the
   * thread never moves here.
   */
  async #observeOwnCheckout(
    scopeId: WindowId,
    thread: Pick<ThreadWithCheckout, "projectId" | "checkoutId">,
  ): Promise<Awaited<ReturnType<CodeCheckoutObservationPort["observe"]>> | undefined> {
    let prepared;
    try {
      prepared = await this.#checkouts.observe(scopeId, thread.projectId);
    } catch {
      return undefined;
    }
    if (prepared.checkout.availability !== "available") return undefined;
    const bound = this.#persistence.readCodeCheckout(thread.checkoutId);
    if (
      String(prepared.checkout.id) === String(thread.checkoutId) &&
      bound !== undefined &&
      bound.availability !== "available"
    )
      this.#append(
        "code-checkout",
        prepared.checkout.id,
        this.#persistence.readCodeCheckoutAggregateVersion(prepared.checkout.id),
        "checkout.observed@1",
        { kind: "checkout-observed", checkout: prepared.checkout },
      );
    return prepared;
  }

  #isExternalLinkedWorktree(
    thread: Pick<
      ThreadWithCheckout,
      "projectId" | "bindingRevisionId" | "repositoryId" | "checkoutId"
    >,
    checkout: CodeCheckoutIdentity | undefined,
    readProject: (projectId: ProjectId) => Project | undefined = (projectId) =>
      this.#persistence.readProject?.(projectId),
  ): boolean {
    if (this.#externalLinkedWorktrees === undefined) return false;
    return isExternalLinkedWorktreeCheckout({
      thread,
      checkout,
      project: readProject(thread.projectId),
      loadExternalLinkedWorktreeSync: (id) => this.#externalLinkedWorktrees?.loadSync(id),
    });
  }

  /**
   * Looks now at one thread's unreachable folder, before a routine is paused
   * or refused for it: bootstrap looks again only when a window loads the
   * Project's threads, at most once per bound. Restore and relinking stay the
   * person's.
   */
  async recheckUnavailableCheckout(scopeId: WindowId, threadId: ThreadId): Promise<void> {
    const thread = this.#persistence.readThreadWithCheckout(threadId);
    if (thread === undefined) return;
    const persisted = this.#persistence.readCodeCheckout(thread.checkoutId);
    if (persisted?.kind !== "existing-worktree" || persisted.availability !== "unavailable") return;
    if (!(await this.#access.canAccessProject(scopeId, thread.projectId))) return;
    if (this.#isExternalLinkedWorktree(thread, persisted)) {
      if (this.#roots === undefined) return;
      let resolved;
      try {
        resolved = await this.#roots.resolve(
          scopeId,
          thread,
          persisted,
          CODE_CHECKOUT_RECOVERY_PROBE_PATH,
        );
      } catch {
        resolved = undefined;
      }
      if (resolved !== undefined) {
        const recovered = decodeCodeCheckoutIdentity({
          ...persisted,
          availability: "available",
          observedAt: this.#clock(),
        });
        if (!repeatsJournaledCheckout(persisted, recovered)) {
          this.#append(
            "code-checkout",
            recovered.id,
            this.#persistence.readCodeCheckoutAggregateVersion(recovered.id),
            "checkout.observed@1",
            { kind: "checkout-observed", checkout: recovered },
          );
        }
      }
      return;
    }
    await this.#observeOwnCheckout(scopeId, thread);
  }

  /**
   * Looks now at the one checkout an automation is bound to, before the host
   * judges whether it still matches: a restart leaves every checkout Waiting
   * until something looks at it, and an automation runs with no window open.
   */
  async recheckBoundCheckout(
    scopeId: WindowId,
    bound: Pick<ThreadWithCheckout, "projectId" | "checkoutId">,
  ): Promise<void> {
    const persisted = this.#persistence.readCodeCheckout(bound.checkoutId);
    if (persisted === undefined || persisted.availability === "available") return;
    const thread = this.#persistence
      .readThreadsWithCheckout()
      .find(
        (candidate) =>
          String(candidate.checkoutId) === String(bound.checkoutId) &&
          String(candidate.projectId) === String(bound.projectId),
      );
    if (thread !== undefined) {
      if (persisted.availability === "waiting")
        await this.checkoutsForListedThreads(scopeId, [thread]);
      else await this.recheckUnavailableCheckout(scopeId, thread.id);
      return;
    }
    // A Project whose checkout no thread is on yet.
    if (persisted.kind !== "existing-worktree") return;
    if (!(await this.#access.canAccessProject(scopeId, bound.projectId))) return;
    await this.#observeOwnCheckout(scopeId, bound);
  }

  readonly #looksUnderWay = new Map<string, Promise<CodeCheckoutIdentity | undefined>>();

  /**
   * Looks at a checkout nothing has looked at since a restart, or that could not
   * be read, as the thread list does and no more often. A thread opened before the
   * window's own first read has come round asks for its files, their changes and
   * its history at once, so those share one look.
   */
  #lookAgain(
    scopeId: WindowId,
    thread: ThreadWithCheckout,
  ): Promise<CodeCheckoutIdentity | undefined> {
    const key = String(thread.checkoutId);
    const underWay = this.#looksUnderWay.get(key);
    if (underWay !== undefined) return underWay;
    const look = this.checkoutsForListedThreads(scopeId, [thread])
      .then((checkouts) => checkouts.find(({ id }) => String(id) === key))
      .finally(() => this.#looksUnderWay.delete(key));
    this.#looksUnderWay.set(key, look);
    return look;
  }

  /** Code settings alone, for a reader that needs no thread list. */
  settings(): CheckoutSettings {
    return answeredSettings(
      this.#persistence.readCheckoutSettings()?.settings ?? this.#defaultSettings(),
    );
  }

  async bootstrap(authenticatedWindowId: WindowId): Promise<CheckoutThreadBootstrap> {
    const [threads, pullRequests] = await Promise.all([
      this.#visibleThreads(authenticatedWindowId, "listed"),
      this.#pullRequestSnapshot(authenticatedWindowId),
    ]);
    const checkouts = await this.checkoutsForListedThreads(authenticatedWindowId, threads);
    const activity = this.#visibleActivity(threads);
    const planners = this.#visiblePlanners(threads);
    const conversations = this.#visibleConversations(threads);
    return {
      settings: this.settings(),
      threads,
      checkouts,
      activity,
      runtime: this.#visibleRuntime(
        threads,
        pullRequests,
        activity,
        planners.plannerThreadIds,
        conversations.projectConversationIds,
      ),
      ...planners,
      ...conversations,
      ...this.#leftProposals(threads),
    };
  }

  /**
   * Internal to the host. Pass this window's authorized list before filtering
   * out board non-members. The phone can be the first client after restart
   * or a failed worktree bind, so it must run the same recovery as bootstrap.
   */
  async checkoutsForListedThreads(
    authenticatedWindowId: WindowId,
    threads: ReadonlyArray<ThreadWithCheckout>,
  ): Promise<ReadonlyArray<CodeCheckoutIdentity>> {
    const recoveredCheckouts = new Map<string, CodeCheckoutIdentity>();
    const observedExistingCheckouts = new Map<string, CodeCheckoutIdentity | undefined>();
    const observedExistingLinked = new Map<string, ReadonlyMap<string, CodeCheckoutIdentity>>();
    const attemptedManagedCheckoutIds = new Set<string>();
    const observationFailedProjects = new Set<string>();
    // One read for every listed thread's checkout, not one per thread.
    const checkoutsById = this.#persistence.readCodeCheckoutsById(
      threads.map((thread) => thread.checkoutId),
    );
    const readProject = oncePerProject((projectId) => this.#persistence.readProject?.(projectId));
    for (const thread of threads) {
      const persisted = checkoutsById.get(String(thread.checkoutId));
      if (persisted === undefined) continue;
      const externalLinked = this.#isExternalLinkedWorktree(thread, persisted, readProject);
      if (persisted.kind === "managed-worktree" || externalLinked) {
        const checkoutId = String(persisted.id);
        if (attemptedManagedCheckoutIds.has(checkoutId)) continue;
        attemptedManagedCheckoutIds.add(checkoutId);
      }
      // Available and unavailable checkouts already have a recorded answer.
      // Re-probing them on every bootstrap — including the 2s sidebar refresh
      // that used to call this — walks the filesystem while the person is
      // switching threads. Waiting is the only state whose next fact is still
      // on disk.
      // An unavailable checkout of the Project's own folder is asked again
      // once per bound: the folder may have been unreadable only for a moment,
      // and nothing else would ever notice it came back. Every thread on the
      // Project shares the one look.
      if (
        persisted.availability !== "waiting" &&
        !(
          persisted.availability === "unavailable" &&
          persisted.kind === "existing-worktree" &&
          (observedExistingCheckouts.has(String(thread.projectId)) ||
            this.#recheckDue(String(thread.projectId)))
        )
      ) {
        recoveredCheckouts.set(String(persisted.id), persisted);
        continue;
      }
      // Browsing is navigation metadata only. The thread list is filtered by
      // `canBrowseProject`, but recovery walks the filesystem through
      // `#roots.resolve` / `#checkouts.observe` and journals what it observes,
      // which is checkout authority. A window that is not bound to the Project
      // leaves the persisted Waiting answer alone.
      if (!(await this.#access.canAccessProject(authenticatedWindowId, thread.projectId))) continue;
      try {
        let recovered: CodeCheckoutIdentity | undefined;
        if (persisted.kind === "managed-worktree" || externalLinked) {
          const resolved = await this.#roots.resolve(
            authenticatedWindowId,
            thread,
            persisted,
            CODE_CHECKOUT_RECOVERY_PROBE_PATH,
          );
          if (resolved !== undefined) {
            recovered = decodeCodeCheckoutIdentity({
              ...persisted,
              availability: "available",
              observedAt: this.#clock(),
            });
          } else if (externalLinked) {
            // An imported linked worktree whose folder is missing, moved, or
            // detached from the repository fails closed as unavailable rather
            // than spinning in Waiting or falling back to the Project folder.
            recovered = decodeCodeCheckoutIdentity({
              ...persisted,
              availability: "unavailable",
              observedAt: this.#clock(),
            });
          }
        } else {
          const projectId = String(thread.projectId);
          if (!observedExistingCheckouts.has(projectId)) {
            observedExistingCheckouts.set(projectId, undefined);
            this.#lastCheckoutProbe.set(projectId, Date.parse(this.#clock()));
            try {
              const prepared = await this.#checkouts.observe(
                authenticatedWindowId,
                thread.projectId,
              );
              observedExistingCheckouts.set(projectId, prepared.checkout);
              // A thread that was not asked for may be on what this look saw. The bound
              // holds its own look back, so this is its answer too. Its other
              // repositories have none of their own: one that waits has only this.
              const others = (prepared.linkedCheckouts ?? []).map((entry) => entry.checkout);
              for (const observed of [prepared.checkout, ...others]) {
                const known = this.#persistence.readCodeCheckout(observed.id);
                if (
                  known === undefined ||
                  checkoutsById.has(String(known.id)) ||
                  (observed !== prepared.checkout && known.availability !== "waiting") ||
                  repeatsJournaledCheckout(known, observed)
                ) {
                  continue;
                }
                this.#append(
                  "code-checkout",
                  known.id,
                  this.#persistence.readCodeCheckoutAggregateVersion(known.id),
                  "checkout.observed@1",
                  { kind: "checkout-observed", checkout: observed },
                );
              }
              if (prepared.linkedCheckouts !== undefined && prepared.linkedCheckouts.length > 0) {
                observedExistingLinked.set(
                  projectId,
                  new Map(
                    prepared.linkedCheckouts.map((entry) => [
                      String(entry.checkout.id),
                      entry.checkout,
                    ]),
                  ),
                );
              }
            } catch {
              // The Project's folder cannot be observed as a checkout now: the
              // binding is gone, the folder moved, or Git refuses it. Leaving
              // the thread Waiting would show a reconnection spinner nobody is
              // attempting; Unavailable offers the way back instead.
              observationFailedProjects.add(projectId);
            }
          }
          const observed = observedExistingCheckouts.get(projectId);
          if (
            observationFailedProjects.has(projectId) ||
            (observed !== undefined && String(observed.id) !== String(thread.checkoutId))
          ) {
            // Either the Project binds a checkout this thread is not on, or its
            // folder cannot be observed at all. A superseding id is derived
            // from the binding revision the thread was created against, so once
            // the Project is rebound no observation can produce the thread's
            // own id again and Waiting would never end. Say Unavailable, which
            // tells the reader to relink the Project or start a fresh thread,
            // rather than render a spinner for a reconnection nobody is
            // attempting.
            recovered = decodeCodeCheckoutIdentity({
              ...persisted,
              availability: "unavailable",
              observedAt: this.#clock(),
            });
          } else {
            recovered = observed;
          }
        }
        if (recovered === undefined) continue;
        if (!repeatsJournaledCheckout(persisted, recovered)) {
          this.#append(
            "code-checkout",
            recovered.id,
            this.#persistence.readCodeCheckoutAggregateVersion(recovered.id),
            "checkout.observed@1",
            { kind: "checkout-observed", checkout: recovered },
          );
        }
        recoveredCheckouts.set(String(recovered.id), recovered);
      } catch {
        // Restart recovery remains fail-closed at the persisted Waiting checkout.
      }
      // Recover waiting linked checkouts for multi-repository threads in the
      // same observation pass so Diff and Git work right after restart.
      if (thread.linkedCheckouts !== undefined && thread.linkedCheckouts.length > 0) {
        const projectId = String(thread.projectId);
        const linkedMap = observedExistingLinked.get(projectId);
        for (const linked of thread.linkedCheckouts) {
          const persistedLinked = this.#persistence.readCodeCheckout(linked.checkoutId);
          if (persistedLinked === undefined) continue;
          if (persistedLinked.availability !== "waiting") {
            recoveredCheckouts.set(String(persistedLinked.id), persistedLinked);
            continue;
          }
          const observedLinked = linkedMap?.get(String(linked.checkoutId));
          if (observedLinked === undefined) continue;
          try {
            if (!repeatsJournaledCheckout(persistedLinked, observedLinked)) {
              this.#append(
                "code-checkout",
                observedLinked.id,
                this.#persistence.readCodeCheckoutAggregateVersion(observedLinked.id),
                "checkout.observed@1",
                { kind: "checkout-observed", checkout: observedLinked },
              );
            }
            recoveredCheckouts.set(String(observedLinked.id), observedLinked);
          } catch {
            // Stay fail-closed at waiting.
          }
        }
      }
    }
    const checkoutIdsFor = (listed: ReadonlyArray<ThreadWithCheckout>) =>
      new Set(
        listed.flatMap((thread) => [
          String(thread.checkoutId),
          ...(thread.linkedCheckouts ?? []).map((entry) => String(entry.checkoutId)),
        ]),
      );
    const checkoutIds = checkoutIdsFor(threads);
    // D2: Orphan checkout recovery. If a managed thread creation failed after
    // journaling checkout-observed but the compensating checkout-removed append
    // also failed, the projection retains an available checkout with no
    // corresponding thread. On restart, detect these orphans and append
    // checkout-removed events so replay/projections stay clean.
    //
    // CRITICAL: The linkage set must be derived from ALL persisted threads, not
    // the authorization-filtered subset. A window lacking access to another
    // Project must never classify that Project's valid checkout as an orphan
    // and append a global checkout-removed event. Only managed-worktree
    // checkouts with ownership/receipt facts can be orphans from failed managed
    // binding; existing-worktree checkouts are ordinary observations from
    // prepare-code-project-checkout and must survive recovery.
    let allThreadCheckoutIds: ReadonlySet<string> | undefined;
    let attemptedRemoval = false;
    const allCheckouts = this.#persistence.readCodeCheckouts();
    for (const checkout of allCheckouts) {
      if (checkout.availability !== "available") continue;
      if (checkout.kind !== "managed-worktree") continue;
      if (this.#bindingCheckoutIds.has(String(checkout.id))) continue;
      allThreadCheckoutIds ??= checkoutIdsFor(this.#persistence.readThreadsWithCheckout());
      if (allThreadCheckoutIds.has(String(checkout.id))) continue;
      // This is a managed-worktree checkout that is available in the projection
      // but has no corresponding thread across ALL persisted threads — it is an
      // orphan from a failed managed thread binding whose compensation append
      // also failed. Append a checkout-removed event to compensate it.
      try {
        attemptedRemoval = true;
        this.#append(
          "code-checkout",
          checkout.id,
          this.#persistence.readCodeCheckoutAggregateVersion(checkout.id),
          "checkout.removed@1",
          { kind: "checkout-removed", checkoutId: checkout.id },
        );
      } catch {
        // If the recovery append fails (e.g. concurrency), the orphan remains
        // but is filtered out of the bootstrap response below. The next
        // restart will retry the compensation.
      }
    }
    const current = attemptedRemoval ? this.#persistence.readCodeCheckouts() : allCheckouts;
    return current
      .filter((checkout) => checkoutIds.has(String(checkout.id)))
      .map((checkout) => recoveredCheckouts.get(String(checkout.id)) ?? checkout);
  }

  /**
   * The threads search may look in for this window: the threads bootstrap
   * lists, by the same browse rule, and the archived ones it no longer lists.
   */
  async listSearchableThreads(
    authenticatedWindowId: WindowId,
  ): Promise<ReadonlyArray<ThreadWithCheckout>> {
    return this.#visibleThreads(authenticatedWindowId, "all");
  }

  /**
   * One page of archived threads this window may browse, newest first. Paging
   * cuts the stored rows before the browse rule runs, so a page can hold fewer
   * than `limit` threads and still carry a cursor.
   */
  async archivedThreads(
    authenticatedWindowId: WindowId,
    request: { readonly limit: number; readonly before?: string },
  ): Promise<CheckoutArchivedThreads> {
    if (!isArchivedThreadsLimit(request.limit)) {
      throw this.#failure("invalid", "Archive page size is invalid.");
    }
    const before =
      request.before === undefined ? undefined : decodeArchivedThreadsCursor(request.before);
    if (request.before !== undefined && before === undefined) {
      throw this.#failure("invalid", "Archive cursor is invalid.");
    }
    const page = pageOfArchivedThreads(
      this.#persistence.readArchivedThreadsWithCheckout({
        ...(before === undefined ? {} : { before }),
        limit: request.limit + 1,
      }),
      request.limit,
      before?.order,
    );
    const canBrowseProject = oncePerProject((projectId) =>
      this.#access.canBrowseProject(projectId),
    );
    return {
      threads: page.threads
        .filter((thread) => canBrowseProject(thread.projectId))
        .map((thread) => this.#sessionAuthority.effectiveThread(authenticatedWindowId, thread)),
      ...(page.nextCursor === undefined ? {} : { nextCursor: page.nextCursor }),
    };
  }

  async #visibleThreads(
    authenticatedWindowId: WindowId,
    scope: "navigation" | "listed" | "all",
  ): Promise<ThreadWithCheckout[]> {
    const threads: ThreadWithCheckout[] = [];
    const canBrowseProject = oncePerProject((projectId) =>
      this.#access.canBrowseProject(projectId),
    );
    const stored =
      scope === "all"
        ? this.#persistence.readThreadsWithCheckout()
        : this.#persistence.readListedThreadsWithCheckout(scope);
    for (const thread of stored) {
      if (canBrowseProject(thread.projectId)) {
        threads.push(this.#sessionAuthority.effectiveThread(authenticatedWindowId, thread));
      }
    }
    return threads;
  }

  #visibleActivity(
    threads: ReadonlyArray<ThreadWithCheckout>,
  ): ReadonlyArray<CheckoutThreadActivity> {
    // Filtered by the same authorization the thread list went through: a
    // window that cannot see a thread must not learn that it is running from
    // its activity sequence either.
    const threadIds = new Set(threads.map((thread) => String(thread.id)));
    const visible = this.#persistence
      .readCheckoutThreadActivity()
      .filter((row) => threadIds.has(String(row.threadId)));
    if (this.#projectReportActivity === undefined || !threads.some((thread) => thread.coordinator))
      return visible;
    const activity = new Map(visible.map((row) => [row.threadId, row]));
    for (const thread of threads) {
      if (
        thread.coordinator !== true ||
        projectConversationId(this.#persistence.journal, thread.projectId) !== thread.id
      )
        continue;
      const reports = this.#projectReportActivity(thread.projectId);
      if (reports && reports.projectReportSequence !== null) {
        // The reports are added to the row the thread already has, so what the
        // projection keeps for it, its last turn among it, is still listed.
        activity.set(
          thread.id,
          decodeCheckoutThreadActivity({
            lastSequence: 0,
            ...activity.get(thread.id),
            threadId: thread.id,
            projectReportCount: reports.projectReportCount,
            projectReportSequence: reports.projectReportSequence,
          }),
        );
      }
    }
    return [...activity.values()];
  }

  /**
   * Per-thread executing flag and optional checkout chip for the sidebar.
   * Uses the same runtime-work fold as the Code board, and only the persisted
   * checkout identity — never a filesystem probe — so a navigation tick stays
   * cheap. The chip appears only for a thread's own managed worktree. A running
   * turn also carries its start time and latest step, read from memory.
   */
  /**
   * The visible threads that are their Project's designated planner, which the
   * renderer shows as coordinators. Drawn from the authority-filtered list, so
   * a window learns nothing about a Project it cannot browse.
   */
  #visiblePlanners(threads: ReadonlyArray<ThreadWithCheckout>): {
    readonly plannerThreadIds?: ReadonlyArray<ThreadId>;
  } {
    const read = this.#persistence.readCheckoutPlannerThreadId;
    if (read === undefined) return {};
    const plannerByProject = new Map<string, ThreadId | undefined>();
    const plannerThreadIds = threads
      .filter((thread) => {
        const key = String(thread.projectId);
        let planner: ThreadId | undefined;
        if (plannerByProject.has(key)) {
          planner = plannerByProject.get(key);
        } else {
          planner = read(thread.projectId);
          plannerByProject.set(key, planner);
        }
        return planner !== undefined && String(planner) === String(thread.id);
      })
      .map((thread) => thread.id);
    return { plannerThreadIds };
  }

  /** The visible threads that stopped coordinating and left proposals behind. */
  #leftProposals(threads: ReadonlyArray<ThreadWithCheckout>): {
    readonly leftProposalThreadIds?: ReadonlyArray<ThreadId>;
  } {
    const proposers = new Set(this.#persistence.readOpenCoordinatorProposerIds?.() ?? []);
    if (proposers.size === 0) return {};
    const left = threads
      .filter(
        (thread) =>
          proposers.has(String(thread.id)) &&
          !readsAsCoordinator({
            lifecycle: thread.lifecycle,
            coordinator: thread.coordinator === true,
            startedByCoordinator: thread.coordinatorThreadId !== undefined,
            designatedPlanner: this.#isDesignatedPlanner(thread),
          }),
      )
      .map((thread) => thread.id);
    return left.length === 0 ? {} : { leftProposalThreadIds: left };
  }

  #boundConversation(projectId: ProjectId): ThreadWithCheckout | undefined {
    const id = projectConversationId(this.#persistence.journal, projectId);
    if (id === undefined) return undefined;
    const thread = this.#persistence.readThreadWithCheckout(id);
    if (thread?.projectId !== projectId)
      throw this.#failure("unavailable", "The Project conversation could not be recovered.");
    return thread;
  }

  #visibleConversations(threads: ReadonlyArray<ThreadWithCheckout>) {
    const conversationByProject = new Map<string, ThreadId | undefined>();
    const ids = threads
      .filter((thread) => {
        if (thread.coordinator !== true) return false;
        const key = String(thread.projectId);
        let conversationId: ThreadId | undefined;
        if (conversationByProject.has(key)) {
          conversationId = conversationByProject.get(key);
        } else {
          conversationId = projectConversationId(this.#persistence.journal, thread.projectId);
          conversationByProject.set(key, conversationId);
        }
        return conversationId === thread.id;
      })
      .map((thread) => thread.id);
    return ids.length === 0 ? {} : { projectConversationIds: ids };
  }

  /** Whether a thread is its Project's designated planner, which reads as a coordinator. */
  #isDesignatedPlanner(thread: ThreadWithCheckout): boolean {
    const planner = this.#persistence.readCheckoutPlannerThreadId?.(thread.projectId);
    return planner !== undefined && String(planner) === String(thread.id);
  }

  /** Whether a thread's turn runs or waits on the person, as its sidebar row says. */
  threadActivity(threadId: ThreadId): {
    readonly executing: boolean;
    readonly awaitingInput: boolean;
  } {
    const { executing, awaitingKind } = this.#turnActivity(threadId);
    return { executing, awaitingInput: awaitingKind !== undefined };
  }

  /** The host can only expire the exact snooze it observed, without starting a turn. */
  finishCheckWait(wait: CodeCheckWaitRecorded, outcome: CheckResult): void {
    const journal = this.#persistence.journal;
    if (!journal.transaction) return;
    journal.transaction(() => {
      const current = this.#persistence.readThreadWithCheckout(wait.threadId);
      if (
        !current ||
        current.projectId !== wait.target.projectId ||
        this.#moveHeld?.(current.id) ||
        current.completedAt ||
        current.markedDoneAt ||
        current.lifecycle !== "active" ||
        current.snooze?.checkWaitGeneration !== wait.generation ||
        current.snooze.until !== INDEFINITE_SNOOZE_UNTIL ||
        snoozeRaisedHand(current.snooze, this.threadActivity(current.id))
      )
        return;
      const updatedAt = decodeTimestamp(this.#clock());
      const thread = decodeThreadWithCheckout({
        ...current,
        snooze: { ...current.snooze, until: updatedAt },
        ...nextThreadRevision(current, updatedAt, "preserve"),
      });
      this.#append(
        CHECK_WAIT_STREAM,
        wait.generation,
        1,
        CHECK_WAIT_EVENT,
        { ...wait, outcome },
        "system",
      );
      this.#append(
        "thread.checkout",
        current.id,
        current.version,
        "thread.updated@1",
        { kind: "thread-updated", thread },
        "system",
      );
    });
  }

  /** Authoritative sidebar status facts for one checkout thread, used by folder rules. */
  threadStatusFacts(
    thread: ThreadWithCheckout,
    nowIso: string,
    waits?: ReadonlyMap<string, string>,
  ): Partial<SidebarThreadStatusInput> {
    const works = this.#persistence.readCheckoutRuntimeWorks(thread.id);
    const { executing, awaitingKind } = this.#turnActivity(thread.id, works);
    const parked = awaitingKind !== undefined;
    const live = parked ? undefined : this.#liveTurns?.read(String(thread.id));
    const limited = this.#limitedFact(thread, works).limited;
    const nowMs = Date.parse(nowIso);
    const shelf = threadShelf(thread, { now: nowIso, executing, awaitingInput: parked });
    const limitedActive =
      limited !== undefined &&
      shelf === "active" &&
      (limited.resetsAt === undefined || Date.parse(limited.resetsAt) > nowMs);
    const waitingSince =
      parked ||
      executing ||
      live !== undefined ||
      thread.lifecycle !== "active" ||
      thread.completedAt !== undefined
        ? undefined
        : this.#waitingSince(thread.id, waits);
    const attention =
      parked || thread.lifecycle === "waiting" || thread.lifecycle === "interrupted";
    const woke = threadWoke(thread, { now: nowIso, executing, awaitingInput: parked });
    return {
      working: executing,
      attention,
      limited: limitedActive,
      waiting: waitingSince !== undefined && !executing && !attention,
      woke,
    };
  }

  #turnActivity(
    threadId: ThreadId,
    works: ReadonlyArray<ProjectedCheckoutRuntimeWork> = this.#persistence.readCheckoutRuntimeWorks(
      threadId,
    ),
  ) {
    // A provider turn parked on a question keeps its `running` work record,
    // so the live read is what tells a waiting turn from an executing one.
    const asked = this.#turnAwaiting?.(String(threadId));
    const executing =
      works.length > 0 &&
      boardRuntimeActivityFromWorks(works, {
        turnParkedOnPerson: asked !== undefined,
      }).executing;
    // A turn parked on the agent's own approval is owed by the person, not
    // executing, the same as the board reads it. The thread keeps saying so
    // after a restart took the turn: the approval stays until it is resumed.
    const parkedOn =
      this.#awaitsHarnessApproval?.(String(threadId)) === true ? ("approval" as const) : asked;
    if (parkedOn !== undefined)
      return {
        executing: false,
        awaitingKind: parkedOn,
        askEndsOnArchive:
          asked === undefined || this.#turnAsksEndOnArchive?.(String(threadId)) === true,
      };
    // A worker still at work after it asked is working; its request waits in
    // Needs you either way. Once it stops, the request is what it waits on.
    const awaitingKind =
      !executing && this.#workerRequestWait?.(String(threadId))?.on === "person"
        ? ("user-input" as const)
        : undefined;
    return { executing, awaitingKind };
  }

  /** Since when a thread between turns waits on something other than the person. */
  #waitingSince(
    threadId: ThreadId,
    waits: ReadonlyMap<string, string> | undefined,
  ): UtcTimestamp | undefined {
    const request = this.#workerRequestWait?.(String(threadId));
    return (
      readWaitingSince(waits, threadId) ??
      (request?.on === "coordinator" ? request.since : undefined)
    );
  }

  #boardActivity(
    threadId: ThreadId,
    works: ReadonlyArray<ProjectedCheckoutRuntimeWork>,
    runningSubagents: ReadonlyMap<string, number> | undefined,
    liveTerminals: ReadonlyMap<string, number> | undefined,
  ) {
    const runningTerminalCount =
      liveTerminals !== undefined
        ? (liveTerminals.get(String(threadId)) ?? 0)
        : works.filter(({ work }) => work.kind === "terminal" && work.state === "running").length;
    const runningSubagentCount = runningSubagents?.get(String(threadId)) ?? 0;
    return { ...this.#turnActivity(threadId, works), runningTerminalCount, runningSubagentCount };
  }

  #visibleRuntime(
    threads: ReadonlyArray<ThreadWithCheckout>,
    pullRequests: ThreadBoardPullRequestSnapshot | undefined,
    activity: ReadonlyArray<CheckoutThreadActivity>,
    plannerThreadIds?: ReadonlyArray<ThreadId>,
    projectConversationIds?: ReadonlyArray<ThreadId>,
  ): ReadonlyArray<CheckoutThreadNavigationRuntime> {
    const { waits, touchedIssueContext, withoutChildOrIssueEvents } = this.#withNavigationSummaries(
      (withoutChildOrIssueEvents) => {
        const candidates = threads.filter((thread) => !withoutChildOrIssueEvents.has(thread.id));
        return {
          waits: this.#threadsWaitingSince?.(candidates.map((thread) => String(thread.id))),
          touchedIssueContext:
            candidates.length === 0
              ? undefined
              : this.#prepareTouchedIssueContext(pullRequests, candidates),
          withoutChildOrIssueEvents,
        };
      },
      activity,
    );
    // Only a thread that waits can wait on its agents.
    const agentsAtWork =
      waits === undefined ? undefined : this.#threadsWithAgentsAtWork?.([...waits.keys()]);
    const runningSubagents = this.#runningSubagentCounts?.();
    const liveTerminals = this.#runningTerminalCounts?.();
    // One read of each table for the whole list: a read per row took 85 ms
    // against 32 ms for the thread rows alone at 6,000 threads.
    const worksByThread = this.#persistence.readCheckoutRuntimeWorksForThreads(
      threads.map((thread) => thread.id),
    );
    const checkoutsById = this.#persistence.readCodeCheckoutsById(
      threads.map((thread) => thread.checkoutId),
    );
    const linkedIssuesByThread = this.#linkedIssuesForThreads(threads);
    const rows = threads.map((thread) => {
      const works = worksByThread.get(String(thread.id)) ?? [];
      const {
        executing,
        awaitingKind,
        askEndsOnArchive,
        runningTerminalCount,
        runningSubagentCount,
      } = this.#boardActivity(thread.id, works, runningSubagents, liveTerminals);
      const checkout = checkoutsById.get(String(thread.checkoutId));
      const checkoutChip = checkoutThreadNavigationCheckoutChip(checkout);
      // The board's three for clients that know only `pullRequestSummaries`,
      // and the whole list for those that read `threadPullRequests`.
      const pullRequestSummaries =
        pullRequests === undefined || pullRequests.rows.length === 0 || pullRequests.githubRevoked
          ? undefined
          : joinCheckoutBoardPullRequests({ threadId: thread.id, snapshot: pullRequests });
      const hasPullRequests =
        pullRequestSummaries !== undefined &&
        (pullRequestSummaries.items.length > 0 || pullRequestSummaries.hiddenCount > 0);
      const threadPullRequests =
        hasPullRequests && pullRequests !== undefined
          ? joinCheckoutThreadNavigationPullRequests({
              threadId: thread.id,
              snapshot: pullRequests,
            })
          : undefined;
      const parked = awaitingKind !== undefined;
      const live = parked ? undefined : this.#liveTurns?.read(String(thread.id));
      // A thread waits between turns only: a turn running or parked on the
      // person already says more. A settled or archived thread waits on
      // nothing even while its watch has not yet read it as gone, which an
      // unvouched watch after a restart may not do for days.
      const waitingSince =
        parked ||
        executing ||
        live !== undefined ||
        thread.lifecycle !== "active" ||
        thread.completedAt !== undefined
          ? undefined
          : this.#waitingSince(thread.id, waits);
      // Only add facts this authorized row carries. Most threads have no
      // live work, and constructing empty spreads for each fact dominated
      // the cost of joining those rows.
      const row: {
        -readonly [K in keyof CheckoutThreadNavigationRuntime]: CheckoutThreadNavigationRuntime[K];
      } = {
        threadId: thread.id,
        executing,
      };
      // Only the current ask ends a snooze, not a usage limit or a Git step.
      if (parked) {
        row.awaitingInput = true;
        row.awaitingKind = awaitingKind;
        if (askEndsOnArchive === true) row.askEndsOnArchive = true;
      }
      if (checkoutChip !== undefined) row.checkoutChip = checkoutChip;
      if (hasPullRequests) {
        row.pullRequestSummaries = pullRequestSummaries;
        row.threadPullRequests = threadPullRequests;
      }
      if (!withoutChildOrIssueEvents.has(thread.id))
        Object.assign(row, this.#touchedIssuesFor(thread, touchedIssueContext));
      const linked = this.#linkedIssuesFor(thread, linkedIssuesByThread);
      if (linked !== undefined) row.linkedIssues = linked;
      if (works.length > 0) {
        Object.assign(row, this.#limitedFact(thread, works), latestTurnFailedFact(works));
      } else {
        this.#limitStops.delete(thread.id);
      }
      if (live !== undefined) Object.assign(row, live);
      if (waitingSince !== undefined) {
        row.waitingSince = waitingSince;
        if (this.#workerRequestWait?.(String(thread.id))?.on === "coordinator")
          row.waitingForCoordinator = true;
        if (agentsAtWork?.has(String(thread.id)) === true) row.waitingForAgents = true;
      }
      if (runningTerminalCount > 0) row.runningTerminalCount = runningTerminalCount;
      if (runningSubagentCount > 0) row.runningSubagentCount = runningSubagentCount;
      return row;
    });
    const plannerSet = new Set((plannerThreadIds ?? []).map(String));
    const conversationSet = new Set((projectConversationIds ?? []).map(String));
    // Avoid reading checkout settings during list reads when no coordinator or
    // worker is present so large non-coordinator thread lists execute zero extra SQL.
    const hasCoordinatorOrWorker =
      plannerSet.size > 0 ||
      conversationSet.size > 0 ||
      threads.some((thread) => thread.coordinator === true || directorOf(thread) !== undefined);
    if (!hasCoordinatorOrWorker) {
      return rows;
    }
    const checkoutSettings = this.#persistence.readCheckoutSettings?.()?.settings;
    const workerTitlesAllowedFor = (projectId: string): boolean => {
      const own = (
        checkoutSettings?.coordinatorWorkerListingByProject as
          | Readonly<
              Record<string, { readonly sidebar?: boolean; readonly board?: boolean } | undefined>
            >
          | undefined
      )?.[projectId];
      const listing = own ?? checkoutSettings?.coordinatorWorkerListing;
      return listing?.sidebar === true;
    };
    const activeWorksByThread = new Map<string, ReadonlyArray<ProjectedCheckoutRuntimeWork>>();
    const progressFactsByThread = new Map<string, CoordinatorProgressThreadFacts>();
    const workersByCoordinator = new Map<string, CoordinatorProgressThreadFacts[]>();
    for (let index = 0; index < threads.length; index += 1) {
      const thread = threads[index];
      const runtimeRow = rows[index];
      if (thread === undefined || runtimeRow === undefined) continue;
      const id = String(thread.id);
      const isCoordinator =
        thread.coordinator === true || plannerSet.has(id) || conversationSet.has(id);
      const ownerId = directorOf(thread);
      const isWorker = ownerId !== undefined;
      if (!isCoordinator && !isWorker) continue;
      const rawWorks = worksByThread.get(id) ?? [];
      const activeWorks = this.#activeWorksForThread(thread.id, rawWorks);
      activeWorksByThread.set(id, activeWorks);
      const latestTurn = latestProviderTurn(activeWorks)?.work;
      const lastTurnCompletedAt =
        latestTurn !== undefined && latestTurn.state === "completed"
          ? latestTurn.updatedAt
          : undefined;
      const prs = (runtimeRow.threadPullRequests ?? runtimeRow.pullRequestSummaries)?.items ?? [];
      const openPrs = prs.filter((pr) => pr.state === "open" || pr.state === "draft");
      const hasObservedLiveState =
        runtimeRow.executing ||
        runtimeRow.awaitingKind !== undefined ||
        openPrs.length > 0 ||
        runtimeRow.limited !== undefined;
      const observedAt =
        latestTurn?.updatedAt ??
        runtimeRow.waitingSince ??
        runtimeRow.turnStartedAt ??
        (hasObservedLiveState ? thread.updatedAt : undefined);
      const allowTitlesForThread = workerTitlesAllowedFor(String(thread.projectId));
      const redactedLiveStep =
        !allowTitlesForThread && runtimeRow.liveStep?.kind === "tool"
          ? { kind: "tool" as const, tool: runtimeRow.liveStep.tool }
          : runtimeRow.liveStep;
      const facts: CoordinatorProgressThreadFacts = {
        threadId: id,
        title: allowTitlesForThread ? thread.title : undefined,
        executing: runtimeRow.executing,
        awaitingKind: runtimeRow.awaitingKind,
        liveStep: redactedLiveStep,
        latestTurnFailed: latestTurn?.state === "failed",
        limited: runtimeRow.limited !== undefined,
        waitingSince: runtimeRow.waitingSince,
        waitingForCoordinator: runtimeRow.waitingForCoordinator === true,
        completedAt: thread.completedAt,
        lastTurnCompletedAt,
        updatedAt: observedAt,
        hasFailingChecks: openPrs.some((pr) => pr.checks === "failing"),
        hasPendingChecks: openPrs.some((pr) => pr.checks === "pending"),
        openPullRequestCount: openPrs.length,
      };
      progressFactsByThread.set(id, facts);
      if (ownerId !== undefined) {
        const list = workersByCoordinator.get(ownerId);
        if (list === undefined) workersByCoordinator.set(ownerId, [facts]);
        else list.push(facts);
      }
    }
    for (let index = 0; index < threads.length; index += 1) {
      const thread = threads[index];
      const runtimeRow = rows[index];
      if (thread === undefined || runtimeRow === undefined) continue;
      const id = String(thread.id);
      const isCoordinator =
        thread.coordinator === true || plannerSet.has(id) || conversationSet.has(id);
      if (!isCoordinator) continue;
      const coordinatorFacts = progressFactsByThread.get(id);
      if (coordinatorFacts === undefined) continue;
      const workers = workersByCoordinator.get(id) ?? [];
      const allowWorkerTitles =
        workerTitlesAllowedFor(String(thread.projectId)) ||
        workers.some((worker) => worker.title !== undefined);
      const progress = deriveCoordinatorProgress({
        coordinator: coordinatorFacts,
        workers,
        allowWorkerTitles,
      });
      const mutableRuntime = runtimeRow as {
        -readonly [K in keyof CheckoutThreadNavigationRuntime]: CheckoutThreadNavigationRuntime[K];
      };
      if (progress !== undefined) {
        mutableRuntime.coordinatorProgress = progress;
      }
      const works = activeWorksByThread.get(id) ?? [];
      const quiet = this.#coordinatorQuietFact(thread.id, works, runtimeRow);
      if (quiet.routineBackgroundOnly) {
        mutableRuntime.routineBackgroundOnly = true;
        if (quiet.notableLastSequence !== undefined) {
          mutableRuntime.notableLastSequence = decodeGlobalSequence(quiet.notableLastSequence);
        }
      }
    }
    return rows;
  }

  #activeWorksForThread(
    threadId: ThreadId,
    works: ReadonlyArray<ProjectedCheckoutRuntimeWork>,
  ): ReadonlyArray<ProjectedCheckoutRuntimeWork> {
    if (!works.some(({ work }) => work.kind === "provider-turn")) return works;
    const removed = this.#rewoundTurnIdsFor(threadId);
    if (removed.size === 0) return works;
    return works.filter(
      ({ work }) => work.kind !== "provider-turn" || !removed.has(String(work.id)),
    );
  }

  #rewoundTurnIdsFor(threadId: ThreadId): ReadonlySet<string> {
    if (this.#rewoundTurnIds !== undefined) return this.#rewoundTurnIds(threadId);
    const journal = this.#persistence.journal;
    if (
      journal.latestThreadResults !== undefined &&
      journal.latestThreadEvents !== undefined &&
      journal.firstAggregateEvent !== undefined
    ) {
      const rewinds: Array<{ readonly sequence: number; readonly fromOperationId: string }> = [];
      let beforeSequence: number | undefined;
      for (;;) {
        const batch = journal.latestThreadResults({
          aggregateType: THREAD_PROTOCOL.checkoutOperation,
          threadId: String(threadId),
          resultKind: "thread-rewound",
          limit: 64,
          ...(beforeSequence === undefined ? {} : { beforeSequence }),
        });
        for (const envelope of batch) {
          beforeSequence = envelope.globalSequence;
          if (envelope.eventName !== "thread.checkout.operation-event-recorded@1") continue;
          const frame = decodeCodeOperationEventFrame(envelope.payload);
          if (
            String(frame.threadId) !== String(threadId) ||
            frame.event.kind !== "operation-result" ||
            frame.event.result.kind !== "thread-rewound" ||
            frame.event.result.scope === "files"
          ) {
            continue;
          }
          rewinds.push({
            sequence: envelope.globalSequence,
            fromOperationId: String(frame.event.result.fromOperationId),
          });
        }
        if (batch.length < 64) break;
      }
      if (rewinds.length === 0) return new Set();
      const ranges = rewinds.flatMap((rewind) => {
        const start = journal.firstAggregateEvent?.({
          aggregateType: THREAD_PROTOCOL.checkoutOperation,
          aggregateId: rewind.fromOperationId,
          kind: "conversation-turn-started",
        });
        return start === undefined ? [] : [{ from: start.globalSequence, to: rewind.sequence }];
      });
      if (ranges.length === 0) return new Set();
      const ids = new Set<string>();
      const latestRewind = rewinds[0];
      if (latestRewind === undefined) return ids;
      let startBefore = latestRewind.sequence;
      for (;;) {
        const starts = journal.latestThreadEvents({
          aggregateType: THREAD_PROTOCOL.checkoutOperation,
          threadId: String(threadId),
          kind: "conversation-turn-started",
          beforeSequence: startBefore,
          limit: 1_000,
        });
        for (const start of starts) {
          startBefore = start.globalSequence;
          if (
            ranges.some(
              (range) => start.globalSequence >= range.from && start.globalSequence < range.to,
            )
          ) {
            ids.add(String(start.aggregateId));
          }
        }
        if (starts.length < 1_000) break;
      }
      return ids;
    }
    const startsByOp = new Map<string, number>();
    const rewinds: Array<{ readonly sequence: number; readonly fromOperationId: string }> = [];
    let afterSequence = 0;
    for (;;) {
      const page = journal.replay({
        afterSequence: decodeGlobalSequence(afterSequence),
        limit: 1_000,
      });
      for (const envelope of page) {
        afterSequence = envelope.globalSequence;
        if (
          envelope.aggregateType !== THREAD_PROTOCOL.checkoutOperation ||
          envelope.eventName !== "thread.checkout.operation-event-recorded@1"
        ) {
          continue;
        }
        const frame = decodeCodeOperationEventFrame(envelope.payload);
        if (String(frame.threadId) !== String(threadId)) continue;
        if (frame.event.kind === "conversation-turn-started") {
          const opId = String(frame.operationId);
          if (!startsByOp.has(opId)) startsByOp.set(opId, envelope.globalSequence);
        } else if (
          frame.event.kind === "operation-result" &&
          frame.event.result.kind === "thread-rewound" &&
          frame.event.result.scope !== "files"
        ) {
          rewinds.push({
            sequence: envelope.globalSequence,
            fromOperationId: String(frame.event.result.fromOperationId),
          });
        }
      }
      if (page.length < 1_000) break;
    }
    if (rewinds.length === 0) return new Set();
    const ranges = rewinds.flatMap((rewind) => {
      const from = startsByOp.get(rewind.fromOperationId);
      return from === undefined ? [] : [{ from, to: rewind.sequence }];
    });
    const ids = new Set<string>();
    for (const [opId, seq] of startsByOp) {
      if (ranges.some((range) => seq >= range.from && seq < range.to)) {
        ids.add(opId);
      }
    }
    return ids;
  }

  #readTurnEvidence(reference: CodeEvidenceReference): string | undefined {
    if (this.#evidence?.read !== undefined) return this.#evidence.read(reference);
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(
        this.#content.get(String(reference.contentId)),
      );
    } catch {
      return undefined;
    }
  }

  #threadImageJobs(
    threadId: ThreadId,
  ): ReadonlyArray<{ readonly createdAt: string; readonly updatedAt: string }> {
    const projection = this.#persistence.imageJobProjection;
    if (projection === undefined) return [];
    try {
      return projection.listByScope(decodeImageGenerationScopeId(String(threadId)));
    } catch {
      return [];
    }
  }

  /**
   * Whether a coordinator thread's latest active (non-rewound) provider turn
   * (while in flight or completed) is a routine background worker exchange
   * alone, and — if so — the journal sequence of the latest active non-routine
   * turn before it so an earlier unread reply is never suppressed and an
   * in-flight routine turn never creates temporary unread activity. Any
   * failure, refused message delivery, pending ask, safety review, credential,
   * plan change, structured decision, image result, or deliverable promotes
   * immediately.
   */
  #coordinatorQuietFact(
    threadId: ThreadId,
    works: ReadonlyArray<ProjectedCheckoutRuntimeWork>,
    runtimeRow: CheckoutThreadNavigationRuntime,
  ): {
    readonly routineBackgroundOnly: boolean;
    readonly notableLastSequence: number | undefined;
  } {
    const threadKey = String(threadId);
    const providerTurns = works
      .filter(({ work }) => work.kind === "provider-turn")
      .toSorted((left, right) => left.firstSequence - right.firstSequence);
    const latestTurn = providerTurns.at(-1)?.work;
    const eligibleState =
      latestTurn !== undefined &&
      (latestTurn.state === "completed" || latestTurn.state === "running");
    if (!eligibleState || runtimeRow.awaitingInput === true) {
      this.#coordinatorQuietActivity.delete(threadKey);
      return { routineBackgroundOnly: false, notableLastSequence: undefined };
    }
    const imageJobs = this.#threadImageJobs(threadId);
    const newestImageAt = imageJobs[0]?.updatedAt ?? "";
    const isCompleted = latestTurn.state === "completed" && !runtimeRow.executing;
    const key = `${String(latestTurn.id)} ${String(latestTurn.updatedAt)} ${String(providerTurns.length)} ${String(imageJobs.length)} ${newestImageAt}`;
    if (isCompleted) {
      const cached = this.#coordinatorQuietActivity.get(threadKey);
      if (cached !== undefined && cached.key === key) {
        return {
          routineBackgroundOnly: cached.routineBackgroundOnly,
          notableLastSequence: cached.notableLastSequence,
        };
      }
    }
    const readEvidence = (ref: CodeEvidenceReference) => this.#readTurnEvidence(ref);
    const recorded = readCodeProviderTurnQuietFacts(this.#persistence.journal, latestTurn.id, {
      readEvidence,
      imageJobs,
    });
    const routineBackgroundOnly =
      recorded !== undefined &&
      recorded.state !== "failed" &&
      recorded.state !== "waiting" &&
      recorded.state !== "interrupted" &&
      isSilentCoordinatorTurnCompletion({
        isCoordinator: true,
        sender: recorded.sender,
        ...recorded.quietSignals,
      });
    let notableLastSequence: number | undefined;
    if (routineBackgroundOnly) {
      let nextTurnStartedAt = recorded.startedAt;
      for (let index = providerTurns.length - 2; index >= 0; index -= 1) {
        const priorWork = providerTurns[index]?.work;
        if (priorWork === undefined) continue;
        const priorRecorded = readCodeProviderTurnQuietFacts(
          this.#persistence.journal,
          priorWork.id,
          {
            readEvidence,
            imageJobs,
            nextTurnStartedAt,
          },
        );
        if (priorRecorded?.startedAt !== undefined) {
          nextTurnStartedAt = priorRecorded.startedAt;
        }
        const priorSilent =
          priorWork.state === "completed" &&
          priorRecorded !== undefined &&
          priorRecorded.state !== "failed" &&
          priorRecorded.state !== "waiting" &&
          priorRecorded.state !== "interrupted" &&
          isSilentCoordinatorTurnCompletion({
            isCoordinator: true,
            sender: priorRecorded.sender,
            ...priorRecorded.quietSignals,
          });
        if (!priorSilent && priorRecorded?.lastSequence !== undefined) {
          notableLastSequence = priorRecorded.lastSequence;
          break;
        }
      }
    }
    if (isCompleted) {
      this.#coordinatorQuietActivity.set(threadKey, {
        key,
        routineBackgroundOnly,
        notableLastSequence,
      });
    } else {
      this.#coordinatorQuietActivity.delete(threadKey);
    }
    return { routineBackgroundOnly, notableLastSequence };
  }

  /**
   * The current usage-limit stop for a thread's navigation row. Only a latest
   * provider turn still waiting reads the journal, and once per recorded state:
   * navigation is read on a timer and a long turn's stream is thousands of
   * frames.
   */
  #limitedFact(
    thread: ThreadWithCheckout,
    works: ReadonlyArray<ProjectedCheckoutRuntimeWork>,
  ): {
    readonly limited?: ThreadUsageLimited;
    readonly latestTurnFailed?: true;
    readonly stoppedTurnId?: CheckoutRuntimeWorkId;
  } {
    const read = this.#recordedWait(thread, works);
    if (read === undefined) return {};
    const stop = currentUsageLimitStop(thread, {
      state: read.state,
      limit: read.limit,
      turnId: String(read.turnId),
    });
    if (stop !== undefined)
      return { limited: limitedThreadFact(stop.limit), stoppedTurnId: read.turnId };
    // Parked without a limit, its provider refused to go on: the turn is over
    // and says why, so the thread is marked as any failed turn's is.
    return read.state === "waiting" && read.limit === undefined
      ? { latestTurnFailed: true, stoppedTurnId: read.turnId }
      : {};
  }

  /**
   * What the journal recorded of the latest turn, where its work reads
   * `waiting`. A recorded `waiting` has ended: a limit stopped it, or its
   * provider refused to go on. Read once for each stop.
   */
  #recordedWait(thread: ThreadWithCheckout, works: ReadonlyArray<ProjectedCheckoutRuntimeWork>) {
    const latest = works.findLast(({ work }) => work.kind === "provider-turn")?.work;
    if (latest === undefined || latest.state !== "waiting") {
      this.#limitStops.delete(String(thread.id));
      return undefined;
    }
    const key = `${String(latest.id)} ${String(latest.updatedAt)}`;
    let read = this.#limitStops.get(String(thread.id));
    if (read === undefined || read.key !== key) {
      const stopped = readCodeProviderTurnRecordedState(this.#persistence.journal, latest.id);
      read = { key, state: stopped?.state, limit: stopped?.failure?.usageLimit };
      this.#limitStops.set(String(thread.id), read);
    }
    return { state: read.state, limit: read.limit, turnId: latest.id };
  }

  #linkedIssuesForThreads(
    threads: ReadonlyArray<ThreadWithCheckout>,
  ): ReadonlyMap<string, ReadonlyArray<ThreadLinkedIssue>> | undefined {
    try {
      return this.#linkedIssues?.listForThreads?.(threads.map((thread) => String(thread.id)));
    } catch {
      return undefined;
    }
  }

  #linkedIssuesFor(
    thread: ThreadWithCheckout,
    listed?: ReadonlyMap<string, ReadonlyArray<ThreadLinkedIssue>>,
  ): ReadonlyArray<ThreadLinkedIssue> | undefined {
    try {
      const linkedIssues = listed?.get(thread.id) ?? this.#linkedIssues?.list(thread.id);
      return linkedIssues?.length ? linkedIssues : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * Links or unlinks one issue at the person's request. A typed `#12` is the
   * thread's delivery repository; a Linear identifier is resolved to its node
   * id through the Linear plugin, which also proves the issue exists.
   */
  async #changeIssueLinks(
    current: ThreadWithCheckout,
    command: Extract<
      CheckoutThreadCommand,
      {
        readonly kind:
          | typeof THREAD_COMMAND.checkout.linkIssue
          | typeof THREAD_COMMAND.checkout.unlinkIssue;
      }
    >,
    actor: EventActor | undefined,
  ): Promise<ThreadIssueLinksResult> {
    const links = this.#linkedIssues;
    const refused = (reason: ThreadIssueLinkRefusal, host?: string): ThreadIssueLinksResult => ({
      kind: "thread-issue-links",
      threadId: current.id,
      outcome: { status: "refused", reason, ...(host === undefined ? {} : { host }) },
    });
    if (links === undefined)
      throw this.#failure("unavailable", "Issue links are unavailable here.");
    const threadId = String(current.id);
    if (command.kind === THREAD_COMMAND.checkout.unlinkIssue) {
      const outcome = links.unlink(threadId, command.issue, actor);
      return outcome.status === "refused"
        ? refused(outcome.reason)
        : {
            kind: "thread-issue-links",
            threadId: current.id,
            outcome: { status: "unlinked", linkedIssues: outcome.linkedIssues },
          };
    }
    const parsed = parseLinkedIssueReference(
      command.reference,
      current.deliveryTarget.proposedBaseRepository,
    );
    if (parsed === undefined) return refused("invalid-reference");
    let issue: LinkedIssueRef;
    if (parsed.forge === "linear") {
      const project = this.#persistence.readProject?.(current.projectId);
      const accountRef =
        project?.type === THREAD_ROUTE.checkout ? project.linearTarget?.accountRef : undefined;
      const resolved =
        accountRef === undefined
          ? await links.resolveLinear(parsed.identifier, new AbortController().signal)
          : await links.resolveLinear(parsed.identifier, new AbortController().signal, accountRef);
      if (resolved.status !== "found") {
        return refused(resolved.status === "not-found" ? "not-found" : "linear-unavailable");
      }
      issue = { forge: "linear", identifier: parsed.identifier, issueId: resolved.issueId };
    } else {
      const placed = (await links.githubHost?.(threadId, parsed.host)) ?? {
        status: "host",
        host: parsed.host ?? "github.com",
      };
      if (placed.status === "signed-out") return refused("github-signed-out", placed.host);
      const { host: _named, ...reference } = parsed;
      issue = placed.host === "github.com" ? reference : { ...reference, host: placed.host };
    }
    const outcome = links.link(threadId, issue, "person", actor);
    return outcome.status === "refused"
      ? refused(outcome.reason)
      : {
          kind: "thread-issue-links",
          threadId: current.id,
          outcome: { status: outcome.status, linkedIssues: outcome.linkedIssues },
        };
  }

  /**
   * The issues a thread's tool calls wrote to, as far as this read may show
   * them: GitHub issues in the thread's own repository or one the window's
   * pull-request snapshot already reads, and Linear issues while Linear is
   * connected. A failing source leaves the row without them.
   */
  #prepareTouchedIssueContext(
    pullRequests: ThreadBoardPullRequestSnapshot | undefined,
    threads: ReadonlyArray<ThreadWithCheckout>,
  ):
    | {
        readonly source: CheckoutThreadNavigationTouchedIssueSource;
        readonly issuesByThread: ReadonlyMap<string, ReadonlyArray<ThreadTouchedIssue>> | undefined;
        readonly hostOf: (projectId: ThreadWithCheckout["projectId"]) => string | undefined;
        readonly pullRequestRepositories: ReadonlyArray<{
          readonly host: string;
          readonly owner: string;
          readonly name: string;
        }>;
        readonly githubRevoked: boolean;
        readonly linearConnected: boolean;
      }
    | undefined {
    const source = this.#touchedIssues;
    if (source === undefined) return undefined;
    try {
      const hostByProject = new Map<string, string | undefined>();
      const hostOf = (projectId: ThreadWithCheckout["projectId"]): string | undefined => {
        if (source.repositoryHost === undefined) return "github.com";
        const key = String(projectId);
        if (hostByProject.has(key)) return hostByProject.get(key);
        const host = source.repositoryHost(projectId);
        hostByProject.set(key, host);
        return host;
      };
      const pullRequestRepositories = (pullRequests?.rows ?? []).flatMap((row) => {
        const rowHost = hostOf(row.projectId);
        return rowHost === undefined
          ? []
          : [{ host: rowHost, owner: row.repositoryOwner, name: row.repositoryName }];
      });
      let issuesByThread: ReadonlyMap<string, ReadonlyArray<ThreadTouchedIssue>> | undefined;
      try {
        issuesByThread = source.issuesForThreads?.(threads);
      } catch {
        issuesByThread = undefined;
      }
      return {
        source,
        issuesByThread,
        hostOf,
        pullRequestRepositories,
        githubRevoked: pullRequests?.githubRevoked ?? false,
        linearConnected: source.linearConnected(),
      };
    } catch {
      return undefined;
    }
  }

  #touchedIssuesFor(
    thread: ThreadWithCheckout,
    context:
      | {
          readonly source: CheckoutThreadNavigationTouchedIssueSource;
          readonly issuesByThread:
            | ReadonlyMap<string, ReadonlyArray<ThreadTouchedIssue>>
            | undefined;
          readonly hostOf: (projectId: ThreadWithCheckout["projectId"]) => string | undefined;
          readonly pullRequestRepositories: ReadonlyArray<{
            readonly host: string;
            readonly owner: string;
            readonly name: string;
          }>;
          readonly githubRevoked: boolean;
          readonly linearConnected: boolean;
        }
      | undefined,
  ): { readonly touchedIssues?: ThreadTouchedIssues } {
    if (context === undefined) return {};
    try {
      const issues =
        context.issuesByThread?.get(String(thread.id)) ??
        context.source.issuesFor(thread.id, thread);
      if (issues.length === 0) return {};
      const host = context.hostOf(thread.projectId);
      const own = thread.deliveryTarget.proposedBaseRepository.split("/");
      const ownRepository =
        host !== undefined && own.length === 2 && own[0] !== undefined && own[1] !== undefined
          ? [{ host, owner: own[0], name: own[1] }]
          : [];
      const touchedIssues = composeThreadTouchedIssues({
        issues,
        readableRepositories: [...ownRepository, ...context.pullRequestRepositories],
        githubRevoked: context.githubRevoked,
        linearConnected: context.linearConnected,
      });
      return touchedIssues === undefined ? {} : { touchedIssues };
    } catch {
      return {};
    }
  }

  /**
   * The cached pull-request snapshot for a navigation read, or nothing when
   * the host wired no source or the source failed. A failed join must not
   * take the thread list down with it: the rows still render, only without
   * pull-request facts, and the next tick tries again.
   */
  async #pullRequestSnapshot(
    authenticatedWindowId: WindowId,
  ): Promise<ThreadBoardPullRequestSnapshot | undefined> {
    if (this.#pullRequests === undefined) return undefined;
    try {
      return await this.#pullRequests.snapshot(authenticatedWindowId);
    } catch {
      return undefined;
    }
  }

  async read(
    authenticatedWindowId: WindowId,
    threadId: ThreadId,
    reads: Readonly<{ worktreeCleanup?: boolean }> = {},
  ): Promise<CheckoutThreadView> {
    const thread = this.#persistence.readThreadWithCheckout(threadId);
    if (thread === undefined) throw this.#failure("invalid", "Thread was not found.");
    await this.#authorizeThread(authenticatedWindowId, thread);
    const view = this.#persistence.readCheckoutThreadView(threadId);
    if (view === undefined) throw this.#failure("unavailable", "Thread is unavailable.");
    const worktreeCleanup =
      reads.worktreeCleanup === true
        ? await this.#worktreeCleanup?.(view.checkout).catch(() => undefined)
        : undefined;
    return {
      ...view,
      thread: this.#sessionAuthority.effectiveThread(authenticatedWindowId, view.thread),
      ...(worktreeCleanup === undefined ? {} : { worktreeCleanup }),
    };
  }

  /**
   * Reads any projected checkout thread on this host without window-pane or
   * active-Project checks. Used only by local-owner host export; ordinary
   * window routes still call `read`.
   */
  readForHostExport(threadId: ThreadId): ThreadWithCheckout | undefined {
    return this.#persistence.readThreadWithCheckout(threadId);
  }

  /**
   * The command that creates a thread on a checkout Project's current checkout as
   * New thread does there: at the Project's own access level, falling back to
   * Settings, never a level a caller names.
   */
  async #projectThreadCommand(
    authenticatedWindowId: WindowId,
    input: {
      readonly project: Extract<Project, { readonly type: typeof THREAD_ROUTE.checkout }>;
      readonly title: string;
      readonly model: NonNullable<CheckoutSettings["defaultModel"]>;
      readonly modelOptionValues?: ProviderModelOptionValues;
      readonly settings: CheckoutSettings;
      readonly permissionMode?: PermissionMode;
    },
  ): Promise<{
    readonly kind: typeof THREAD_COMMAND.checkout.create;
    readonly thread: ThreadWithCheckout;
  }> {
    const { project, settings } = input;
    const prepared = await this.execute(authenticatedWindowId, {
      kind: "prepare-code-project-checkout",
      projectId: project.id,
    });
    if (prepared.kind !== "checkout-prepared")
      throw this.#failure("unavailable", "The Project checkout is unavailable.");
    const timestamp = decodeTimestamp(this.#clock());
    const posture = threadAccessOf(
      input.permissionMode ?? defaultPermissionModeFor({ project, settings }),
    );
    return {
      kind: THREAD_COMMAND.checkout.create,
      thread: decodeThreadWithCheckout(
        createThread({
          id: decodeThreadId(this.#uuid()),
          projectId: project.id,
          title: input.title,
          ...input.model,
          modelOptionValues: input.modelOptionValues,
          bindingRevisionId: prepared.bindingRevisionId,
          repositoryId: prepared.checkout.repositoryId,
          checkoutId: prepared.checkout.id,
          executionPolicy: posture.executionPolicy,
          ...(posture.autoApprove ? { autoApprove: true } : {}),
          permissionPersistence: settings.defaultPermissionPersistence,
          deliveryTarget: projectDeliveryTarget(project, prepared.checkout.head, timestamp),
          createdAt: timestamp,
        }),
      ),
    };
  }

  /**
   * Starts a thread in a checkout Project for a caller that names only the
   * Project and a title: it gets the default Code model and the level a new
   * thread there gets, on the Project's current checkout or a new worktree of
   * it. Refused for a window that cannot open the Project and when no default
   * Code model is set. A routine's window starts no thread here unless the
   * host decided the launch.
   */
  async startProjectThread(
    authenticatedWindowId: WindowId,
    input: {
      readonly projectId: ProjectId;
      readonly title: string;
      /**
       * The level the host decided for an agent's launch from another Project:
       * never above that agent's own without the person's approval, and with
       * none named the lower of the agent's and New thread's.
       */
      readonly permissionMode?: PermissionMode;
      /** A model the agent named; absent gives the default Code model. */
      readonly model?: NonNullable<CheckoutSettings["defaultModel"]>;
      readonly modelOptionValues?: ProviderModelOptionValues;
      /**
       * A new worktree for the thread, as Code's own launch makes one: on
       * `branch` (or a derived delivery branch) from `baseRef` (or the
       * checkout's branch). Absent starts it on the current checkout.
       */
      readonly worktree?: {
        readonly branch?: string;
        readonly baseRef?: string;
        readonly startFromOrigin?: boolean;
      };
      /**
       * Set only by the host's launch from another Project, which already
       * checked that Project's switch and decided the level, asking where it
       * had to. A routine's run launching there is let through on it; Code's
       * rule that a routine's window starts no thread holds for every other
       * caller under that scope.
       */
      readonly launchDecidedByHost?: true;
    },
  ): Promise<ThreadWithCheckout> {
    if (
      (isRoutineHostScope(authenticatedWindowId) && input.launchDecidedByHost !== true) ||
      !(await this.#access.canAccessProject(authenticatedWindowId, input.projectId))
    ) {
      throw this.#failure("unauthorized", "This window cannot start a thread in that Project.");
    }
    const project = this.#persistence.readProject?.(input.projectId);
    if (project?.type !== THREAD_ROUTE.checkout || project.lifecycle !== "active") {
      throw this.#failure("unavailable", "The Project is unavailable.");
    }
    const settings = this.#persistence.readCheckoutSettings()?.settings ?? this.#defaultSettings();
    const model = input.model ?? settings.defaultModel;
    if (model === undefined) {
      throw this.#failure(
        "unavailable",
        "Choose a default model for general threads in Settings › Threads first.",
      );
    }
    const rootCommand = await this.#projectThreadCommand(authenticatedWindowId, {
      project,
      title: input.title,
      model,
      ...(input.modelOptionValues === undefined
        ? {}
        : { modelOptionValues: input.modelOptionValues }),
      settings,
      ...(input.permissionMode === undefined ? {} : { permissionMode: input.permissionMode }),
    });
    const created = await this.execute(
      authenticatedWindowId,
      input.worktree === undefined
        ? rootCommand
        : this.#managedProjectThreadCommand(rootCommand.thread, input.worktree, settings),
    );
    if (created.kind !== "thread-created" && created.kind !== "managed-thread-created") {
      throw this.#failure("unavailable", "The thread could not be started.");
    }
    return created.thread;
  }

  /**
   * Narrow host-only creation path for importing an outside CLI session that
   * ran in a user-created linked Git worktree of the checkout Project's repository.
   * Never exposed as a general thread-creation command: non-imported Code
   * threads still cannot start in an existing linked worktree.
   *
   * Writes NO `ManagedWorktreeReceipt`; records only a read-only binding in
   * `ExternalLinkedWorktreeStore` so cleanup, archive reclamation, Restore,
   * and thread purge never touch the user's worktree.
   */
  async startImportedLinkedWorktreeThread(
    authenticatedWindowId: WindowId,
    input: {
      readonly projectId: ProjectId;
      readonly title: string;
      readonly model: NonNullable<CheckoutSettings["defaultModel"]>;
      readonly linkedWorktreePath: string;
    },
    actor?: EventActor,
  ): Promise<ThreadWithCheckout> {
    if (
      isRoutineHostScope(authenticatedWindowId) ||
      !(await this.#access.canAccessProject(authenticatedWindowId, input.projectId))
    ) {
      throw this.#failure("unauthorized", "This window cannot start a thread in that Project.");
    }
    if (
      this.#externalLinkedWorktrees === undefined ||
      this.#discoverExternalLinkedWorktrees === undefined
    ) {
      throw this.#failure(
        "unavailable",
        "This host cannot bind imported linked-worktree sessions.",
      );
    }
    const project = this.#persistence.readProject?.(input.projectId);
    const revision =
      project?.type === THREAD_ROUTE.checkout ? project.bindingHistory.at(-1) : undefined;
    if (
      project?.type !== THREAD_ROUTE.checkout ||
      project.origin === "scratch" ||
      project.lifecycle !== "active" ||
      revision === undefined ||
      revision.currentBinding.canonicalRoot !== project.binding.canonicalRoot
    ) {
      throw this.#failure("unavailable", "The Project is unavailable.");
    }
    this.#refuseWhileHarnessOff(input.model.providerInstanceId);
    if (
      this.#isProviderModelAllowed?.({
        projectId: project.id,
        providerInstanceId: input.model.providerInstanceId,
        modelId: input.model.modelId,
      }) === false
    ) {
      throw this.#failure(
        "unauthorized",
        "This provider or model is not allowed by this Project's provider policy.",
      );
    }
    const discovered = await this.#discoverExternalLinkedWorktrees(
      { projectRoot: project.binding.canonicalRoot },
      new AbortController().signal,
    );
    if (discovered.status !== "available") {
      throw this.#failure("unavailable", "The Project's linked worktrees are unavailable.");
    }
    const matched = discovered.worktrees.find((entry) =>
      sameHostPath(entry.canonicalPath, input.linkedWorktreePath),
    );
    if (matched === undefined) {
      throw this.#failure(
        "unavailable",
        "This session's linked worktree is no longer available in this repository.",
      );
    }
    const timestamp = decodeTimestamp(this.#clock());
    const checkoutId = deriveExistingWorktreeCheckoutId({
      projectId: project.id,
      bindingRevisionId: revision.revisionId,
      repositoryId: matched.repositoryId,
      canonicalRoot: matched.canonicalPath,
    });
    const checkout = decodeCodeCheckoutIdentity({
      id: checkoutId,
      repositoryId: matched.repositoryId,
      kind: "existing-worktree",
      availability: "available",
      head: matched.head,
      observedAt: timestamp,
    });
    await this.#externalLinkedWorktrees.record({
      checkoutId,
      projectId: project.id,
      bindingRevisionId: revision.revisionId,
      repositoryId: matched.repositoryId,
      canonicalRepositoryPath: project.binding.canonicalRoot,
      canonicalWorktreePath: matched.canonicalPath,
      createdAt: timestamp,
    });
    const settings = this.#persistence.readCheckoutSettings()?.settings ?? this.#defaultSettings();
    const posture = threadAccessOf(defaultPermissionModeFor({ project, settings }));
    const threadId = decodeThreadWithCheckout(
      createThread({
        id: decodeThreadId(this.#uuid()),
        projectId: project.id,
        title: input.title,
        ...input.model,
        bindingRevisionId: revision.revisionId,
        repositoryId: matched.repositoryId,
        checkoutId,
        executionPolicy: posture.executionPolicy,
        ...(posture.autoApprove ? { autoApprove: true } : {}),
        permissionPersistence: settings.defaultPermissionPersistence,
        deliveryTarget: projectDeliveryTarget(project, matched.head, timestamp),
        createdAt: timestamp,
      }),
    );
    const stamped = this.#withOfferedAtCreation(
      this.#withGuardrailStamp(this.#withDefaultFullAccessSandbox(threadId)),
    );
    this.#assertThreadIdFree(stamped.id);
    this.#inUnit(() => {
      if (!repeatsJournaledCheckout(this.#persistence.readCodeCheckout(checkout.id), checkout)) {
        this.#append(
          "code-checkout",
          checkout.id,
          this.#persistence.readCodeCheckoutAggregateVersion(checkout.id),
          "checkout.observed@1",
          { kind: "checkout-observed", checkout },
        );
      }
      this.#append(
        "thread.checkout",
        stamped.id,
        0,
        "thread.created@1",
        { kind: "thread-created", thread: stamped },
        actor,
      );
    });
    return this.#sessionAuthority.effectiveThread(authenticatedWindowId, stamped);
  }

  /**
   * The same thread on a new worktree of its Project, named and based as
   * Code's own launch names and bases one. `execute` decodes it as it decodes
   * every command.
   */
  #managedProjectThreadCommand(
    thread: ThreadWithCheckout,
    worktree: {
      readonly branch?: string;
      readonly baseRef?: string;
      readonly startFromOrigin?: boolean;
    },
    settings: CheckoutSettings,
  ) {
    const baseBranch = worktree.baseRef ?? thread.deliveryTarget.proposedBaseBranch;
    const projectWorktrees = resolveWorktreeSettingsForProject(
      settings.worktrees,
      thread.projectId,
    );
    const named = worktree.branch?.trim();
    const branch =
      named !== undefined && named.length > 0
        ? named
        : deriveDeliveryBranch({
            baseBranch,
            shortId: String(thread.id).replace(/-/g, "").slice(0, 12),
            prefix: projectWorktrees.branchPrefix,
            existingBranches: this.#persistence
              .readThreadsWithCheckout()
              .filter((candidate) => String(candidate.projectId) === String(thread.projectId))
              .map((candidate) => candidate.deliveryTarget.branchIntent),
          });
    return {
      kind: THREAD_COMMAND.checkout.createManaged,
      threadId: thread.id,
      projectId: thread.projectId,
      bindingRevisionId: thread.bindingRevisionId,
      title: thread.title,
      providerInstanceId: thread.providerInstanceId,
      modelId: thread.modelId,
      ...(thread.modelOptionValues === undefined
        ? {}
        : { modelOptionValues: thread.modelOptionValues }),
      executionPolicy: thread.executionPolicy,
      permissionPersistence: thread.permissionPersistence,
      ...(thread.autoApprove === true ? { autoApprove: true } : {}),
      deliveryTarget: { ...thread.deliveryTarget, branchIntent: branch },
      sourceBranch: baseBranch,
      startFromOrigin: worktree.startFromOrigin ?? projectWorktrees.startFromOrigin ?? true,
    } as const;
  }

  /** Only the runtime can supply an attended turn. No window command accepts this scope. */
  repositoryAgentScope(
    windowId: WindowId,
    turn: ThreadWithCheckout,
    revision: number,
    admitted: () => boolean,
  ) {
    const liveSelection = () => {
      const ports = this.#threadRepositories;
      const live = this.#persistence.readThreadWithCheckout(turn.id);
      if (
        !ports ||
        !live ||
        !admitted() ||
        !ports.canAccess(windowId, turn.projectId) ||
        live.lifecycle !== "active" ||
        live.completedAt ||
        live.markedDoneAt ||
        live.checkoutId !== turn.checkoutId ||
        live.projectId !== turn.projectId ||
        live.bindingRevisionId !== turn.bindingRevisionId ||
        this.#moveHeld?.(turn.id) ||
        this.#repositoryActivity.stopping(turn.id)
      )
        return undefined;
      const selection = selectedThreadRepositories(live, ports.latest);
      if (
        selection.version !== revision ||
        !selection.repositories.some(
          (entry) => entry.agentAccess === "read" || entry.agentAccess === "edit",
        )
      )
        return undefined;
      return { live, repositories: selection.repositories };
    };
    const current = () => liveSelection() !== undefined;
    return {
      current,
      list: () =>
        liveSelection()?.repositories.flatMap((entry) =>
          entry.agentAccess === "read" || entry.agentAccess === "edit"
            ? [
                {
                  checkoutId: entry.checkoutId,
                  name: basename(entry.canonicalRoot),
                  agentAccess: entry.agentAccess,
                  worktree: entry.worktreeOf !== undefined,
                  ...(entry.plainFolder ? { plainFolder: true as const } : {}),
                },
              ]
            : [],
        ) ?? [],
      execute: async (request: RepositoryAgentAction, signal: AbortSignal) => {
        const live = liveSelection()?.live;
        if (!live) throw this.#failure("unauthorized", "The agent's repository access changed.");
        await this.#authorizeThread(windowId, live);
        const command = decodeCheckoutThreadCommand({
          ...request,
          threadId: live.id,
          expectedVersion: live.version,
          expectedSelectionVersion: revision,
        });
        if (!isThreadRepositoryCommand(command))
          throw this.#failure("invalid", "Invalid repository action.");
        return this.#repositoryCommand(
          windowId,
          live,
          command,
          signal,
          decodeEventActor({
            kind: "agent",
            actorId: this.#uuid(),
            providerInstanceId: turn.providerInstanceId,
            threadId: turn.id,
          }),
          current,
          { revision, posture: turn.executionPolicy },
        );
      },
    };
  }

  async #repositoryCommand(
    authenticatedWindowId: WindowId,
    current: ThreadWithCheckout,
    command: ThreadRepositoryCommand,
    signal: AbortSignal | undefined,
    actor: EventActor | undefined,
    admitted: () => boolean,
    agent?: { readonly revision: number; readonly posture: ThreadWithCheckout["executionPolicy"] },
  ) {
    const ports = this.#threadRepositories;
    if (ports === undefined)
      throw this.#failure("unavailable", "This host cannot verify selected repositories.");
    const expectedVersion = command.expectedVersion;
    return await executeThreadRepositoryCommand({
      localOwner: actor?.kind === "local-user",
      ...(agent === undefined ? {} : { agentRevision: agent.revision }),
      activity: this.#repositoryActivity,
      save: (request, selected, files) =>
        this.#saveResolvedFile(
          current,
          request,
          {
            fileId: deriveCodeFileId(current.id, selected.checkoutId, request.relativePath),
            rootPath: selected.canonicalRoot,
            rootIdentity: { device: selected.device, inode: selected.inode },
          },
          undefined,
          actor,
          files,
        ),
      thread: current,
      windowId: authenticatedWindowId,
      command,
      ports,
      signal: signal ?? new AbortController().signal,
      now: () => Date.parse(this.#clock()),
      failure: (category, message) => this.#failure(category, message),
      current: () => {
        if (
          signal?.aborted ||
          isRoutineHostScope(authenticatedWindowId) ||
          !admitted() ||
          !ports.canAccess(authenticatedWindowId, current.projectId)
        )
          throw this.#failure("unauthorized", "Only the owner can select thread repositories.");
        const live = this.#persistence.readThreadWithCheckout(current.id);
        const project = this.#persistence.readProject?.(current.projectId);
        const checkout = this.#persistence.readCodeCheckout(current.checkoutId);
        if (
          live?.version !== expectedVersion ||
          live.version !== current.version ||
          live.projectId !== current.projectId ||
          live.bindingRevisionId !== current.bindingRevisionId ||
          live.checkoutId !== current.checkoutId ||
          this.#moveHeld?.(current.id) ||
          project?.type !== THREAD_ROUTE.checkout ||
          project.lifecycle !== "active" ||
          project.bindingHistory.at(-1)?.revisionId !== current.bindingRevisionId ||
          project.bindingHistory.at(-1)?.currentBinding.canonicalRoot !==
            project.binding.canonicalRoot
        )
          throw this.#failure("stale", "This thread or its folder changed. Reload the thread.");
        if (
          live.lifecycle !== "active" ||
          live.markedDoneAt !== undefined ||
          live.completedAt !== undefined ||
          checkout?.kind !== "plain-folder" ||
          checkout.availability !== "available" ||
          checkout.repositoryId !== live.repositoryId
        )
          throw this.#failure(
            "unavailable",
            "Select folders and repositories on an active plain-folder thread.",
          );
        const effective = this.#sessionAuthority.effectiveThread(authenticatedWindowId, live);
        return {
          project,
          strict: this.#isThreadStrict(live),
          posture:
            agent === undefined
              ? effective.executionPolicy
              : clampTurnAccessPosture({
                  thread: live.executionPolicy,
                  requested: clampTurnAccessPosture({
                    thread: effective.executionPolicy,
                    requested: agent.posture,
                  }),
                }),
        };
      },
      commit: (version, snapshot) =>
        this.#append(
          REPOSITORY_SELECTION_STREAM,
          current.id,
          version,
          REPOSITORIES_SELECTED,
          snapshot,
          actor,
        ),
    });
  }

  async execute(
    authenticatedWindowId: WindowId,
    input: unknown,
    signal?: AbortSignal,
    executionContext?: CheckoutThreadServiceExecutionContext,
  ): Promise<CheckoutThreadCommandResult> {
    const actor = executionContext?.actor;
    try {
      let command: CheckoutThreadCommand;
      try {
        command = decodeCheckoutThreadCommand(input);
      } catch {
        throw this.#failure("invalid", "Thread command is invalid.");
      }
      if (
        "threadId" in command &&
        typeof command.threadId === "string" &&
        this.#moveHeld?.(command.threadId)
      )
        throw this.#failure(
          "unavailable",
          "This thread is moving or has moved to another computer.",
        );
      switch (command.kind) {
        case THREAD_COMMAND.checkout.fork: {
          // A fork uses all managed creation gates, with the source resolved by the host.
          const fork = await this.#forkCreation(authenticatedWindowId, command);
          return await this.#createManagedThread(
            authenticatedWindowId,
            fork.command,
            fork.files,
            signal,
            executionContext,
          );
        }
        case THREAD_COMMAND.checkout.createManaged:
          return await this.#createManagedThread(
            authenticatedWindowId,
            command,
            executionContext?.movedFiles,
            signal,
            executionContext,
          );
        case THREAD_COMMAND.checkout.create:
          return await this.#createThread(authenticatedWindowId, command, false, executionContext);
        case THREAD_COMMAND.checkout.openProjectConversation:
          return await this.#openProjectConversation(
            authenticatedWindowId,
            command,
            executionContext,
          );
        case THREAD_COMMAND.checkout.mergeForkContext:
          return await this.#mergeForkContext(authenticatedWindowId, command);
        case "read-code-project-report-page":
          return await this.#readProjectReportPage(authenticatedWindowId, command);
        case "preview-code-worktree-source":
          return await this.#previewWorktreeSource(authenticatedWindowId, command, signal);
        case "prepare-code-project-checkout":
          return await this.#prepareCheckout(authenticatedWindowId, command, executionContext);
        case "get-worktree-remote-facts":
          return await this.#worktreeRemoteFacts(authenticatedWindowId, command);
        case "list-code-worktree-refs":
          return await this.#listWorktreeRefs(authenticatedWindowId, command, signal);
        case "list-code-worktree-branch-names":
          return await this.#listWorktreeBranchNames(authenticatedWindowId, command, signal);
        case "suggest-code-worktree-branch":
          return await this.#suggestWorktreeBranch(authenticatedWindowId, command, signal);
        case "check-code-worktree-location":
          return await this.#inspectWorktreeLocation(command);
        case "run-code-worktree-cleanup-sweep":
          return await this.#runWorktreeCleanup();
        case THREAD_COMMAND.checkout.updateSettings:
          return this.#updateSettings(authenticatedWindowId, command, actor);
      }

      // Only a person can restore a legacy mark. A
      // routine, a planner tool, or a child-run delivery acts as the host,
      // never as the person.
      if (
        command.kind === THREAD_COMMAND.checkout.markDone &&
        isRoutineHostScope(authenticatedWindowId)
      ) {
        throw this.#failure("unauthorized", "Only a person can mark a thread Done.");
      }
      if (
        command.kind === THREAD_COMMAND.checkout.linkIssue ||
        command.kind === THREAD_COMMAND.checkout.unlinkIssue
      ) {
        // A link decides which issues the host and the agent may write to, so
        // it is the person's act; a routine or the host's own timer cannot.
        if (isRoutineHostScope(authenticatedWindowId) || actor?.kind === "system") {
          throw this.#failure("unauthorized", "Only a person can link or unlink an issue.");
        }
        const linkedThread = this.#persistence.readThreadWithCheckout(command.threadId);
        if (linkedThread === undefined) {
          throw this.#failure("invalid", "Thread was not found.");
        }
        await this.#authorizeThread(authenticatedWindowId, linkedThread);
        return await this.#changeIssueLinks(linkedThread, command, actor);
      }
      if (
        (command.kind === THREAD_COMMAND.checkout.linkPullRequest ||
          command.kind === THREAD_COMMAND.checkout.unlinkPullRequest) &&
        (isRoutineHostScope(authenticatedWindowId) || actor?.kind === "system")
      ) {
        throw this.#failure(
          "unauthorized",
          command.kind === THREAD_COMMAND.checkout.linkPullRequest
            ? "Only a person can link a pull request to a thread."
            : "Only a person can unlink a pull request from a thread.",
        );
      }
      if (
        command.kind === THREAD_COMMAND.checkout.setCoordinatorDoneWhen &&
        (isRoutineHostScope(authenticatedWindowId) || actor?.kind === "system")
      ) {
        throw this.#failure(
          "unauthorized",
          "Only a person can set or clear a coordinator's done-when condition.",
        );
      }
      if (
        (command.kind === THREAD_COMMAND.checkout.setCoordinatorScope ||
          command.kind === THREAD_COMMAND.checkout.previewCoordinatorChange) &&
        (isRoutineHostScope(authenticatedWindowId) ||
          actor?.kind === "agent" ||
          actor?.kind === "system")
      ) {
        throw this.#failure("unauthorized", "Only a person can change where a coordinator works.");
      }
      if (
        (command.kind === THREAD_COMMAND.checkout.previewDirection ||
          command.kind === THREAD_COMMAND.checkout.directThreads ||
          command.kind === THREAD_COMMAND.checkout.handBack ||
          command.kind === THREAD_COMMAND.checkout.setCoordinatorWake) &&
        (isRoutineHostScope(authenticatedWindowId) ||
          actor?.kind === "agent" ||
          actor?.kind === "system")
      ) {
        throw this.#failure("unauthorized", "Only a person can choose who directs a thread.");
      }
      if (
        command.kind === THREAD_COMMAND.checkout.setCoordinatorChoices &&
        (isRoutineHostScope(authenticatedWindowId) ||
          actor?.kind === "agent" ||
          actor?.kind === "system")
      ) {
        throw this.#failure(
          "unauthorized",
          "Only a person can change a coordinator's model routing.",
        );
      }
      const current = this.#persistence.readThreadWithCheckout(command.threadId);
      if (current === undefined) throw this.#failure("invalid", "Thread was not found.");
      await this.#authorizeThread(authenticatedWindowId, current);
      if (isThreadRepositoryCommand(command)) {
        return await this.#repositoryCommand(
          authenticatedWindowId,
          current,
          command,
          signal,
          actor,
          () =>
            (actor?.kind === "local-user" || actor?.kind === "remote-device") &&
            executionContext?.ownerAdmissionCurrent?.() === true,
        );
      }
      const gitlabRefusal = await this.#gitlabPullRequestRefusal(current, command);
      if (gitlabRefusal !== undefined) throw this.#failure("invalid", gitlabRefusal);
      if (
        current.coordinator === true &&
        projectConversationId(this.#persistence.journal, current.projectId) === current.id &&
        PROJECT_OWNED_ACTIONS.has(command.kind)
      ) {
        throw this.#failure("invalid", "The Project owns this conversation and its lifecycle.");
      }
      if (current.version !== command.expectedVersion) {
        throw this.#failure("stale", "State changed. Reload and try again.");
      }
      // Restore takes back an Archive; a thread that is not archived has
      // nothing to restore, and its lifecycle stays the host's own.
      if (
        command.kind === THREAD_COMMAND.checkout.changeLifecycle &&
        command.lifecycle === "active" &&
        current.lifecycle !== "archived"
      ) {
        throw this.#failure("invalid", "This thread is not archived.");
      }
      if (command.kind === THREAD_COMMAND.checkout.markDone) {
        if (current.lifecycle === "archived") {
          throw this.#failure("invalid", "An archived thread cannot be marked Done.");
        }
        if (current.markedDoneAt !== undefined) {
          throw this.#failure("invalid", "This thread is already marked Done.");
        }
      }
      if (
        command.kind === THREAD_COMMAND.checkout.reopen &&
        current.markedDoneAt !== undefined &&
        isRoutineHostScope(authenticatedWindowId)
      ) {
        throw this.#failure("unauthorized", "Only a person can reopen a thread marked Done.");
      }

      switch (command.kind) {
        case THREAD_COMMAND.checkout.move:
          return await this.#moveThread(authenticatedWindowId, current, command, actor);
        case THREAD_COMMAND.checkout.moveToWorktree:
          return await this.#moveToWorktree(authenticatedWindowId, current, command, actor);
        case THREAD_COMMAND.checkout.moveAccount:
          return await this.#moveThreadAccount(
            authenticatedWindowId,
            current,
            command,
            signal,
            executionContext,
          );
        case THREAD_COMMAND.checkout.setUsageLimitHandoff:
          return this.#setUsageLimitHandoff(authenticatedWindowId, current, command, actor);
        case THREAD_COMMAND.checkout.setRestartContinuation:
          return this.#setRestartContinuation(authenticatedWindowId, current, command);
        case THREAD_COMMAND.checkout.setHelperModel:
          return this.#setHelperModel(authenticatedWindowId, current, command, executionContext);
        case THREAD_COMMAND.checkout.scheduleUsageResume:
          return this.#scheduleUsageResume(current, command, executionContext);
        case THREAD_COMMAND.checkout.cancelUsageResume:
          return this.#cancelUsageResume(current, command, actor);
        case THREAD_COMMAND.checkout.rebindCheckout:
          return await this.#rebindCheckout(authenticatedWindowId, current, command, actor);
        case THREAD_COMMAND.checkout.previewCoordinatorChange:
          return this.#planCoordinatorChange(authenticatedWindowId, current, command.change)
            .preview;
        case THREAD_COMMAND.checkout.previewDirection:
          return await this.#previewDirection(authenticatedWindowId, current, command.threadIds);
        case THREAD_COMMAND.checkout.directThreads:
          return this.#directThreads(authenticatedWindowId, command, actor);
        case THREAD_COMMAND.checkout.handBack:
          return this.#handBack(authenticatedWindowId, current, command, actor);
        case THREAD_COMMAND.checkout.setCoordinator:
        case THREAD_COMMAND.checkout.setCoordinatorBounds:
        case THREAD_COMMAND.checkout.setCoordinatorChoices:
        case THREAD_COMMAND.checkout.setCoordinatorDoneWhen:
        case THREAD_COMMAND.checkout.setCoordinatorScope:
        case THREAD_COMMAND.checkout.setMessageWake:
        case THREAD_COMMAND.checkout.setCoordinatorWake:
          return this.#updateCoordinator(authenticatedWindowId, current, command, actor);
        default:
          return await this.#editThread(
            authenticatedWindowId,
            current,
            command,
            signal,
            executionContext,
          );
      }
    } catch (error) {
      throw this.#mapFailure(error);
    }
  }

  // Check-wait admission includes a live forge read. Its last owner and version
  // checks must stay synchronous with the transaction that records both events.
  async #editThread(
    authenticatedWindowId: WindowId,
    current: ThreadWithCheckout,
    command: ThreadEdit,
    signal: AbortSignal | undefined,
    executionContext: CheckoutThreadServiceExecutionContext | undefined,
  ): Promise<CheckoutThreadCommandResult> {
    const actor = executionContext?.actor;
    // A return level only labels where an agent's approved plan takes the
    // thread back to; it never reaches Full access by that route.
    if (
      command.kind === THREAD_COMMAND.checkout.changeAccess &&
      command.planReturnPolicy !== undefined &&
      (command.executionPolicy !== "plan" ||
        command.planReturnPolicy === "full-access" ||
        command.planReturnPolicy === "plan")
    ) {
      throw this.#failure(
        "invalid",
        "A thread returns from Plan only to a level below Full access.",
      );
    }
    if (command.kind === THREAD_COMMAND.checkout.changeAccess) {
      // Only what the command itself asks for is refused. A reviewer the thread
      // kept through Plan is dropped with the change instead, so leaving Plan
      // still works.
      this.#requireWithinProjectLimit(current.projectId, {
        executionPolicy: command.executionPolicy,
        autoApprove: command.autoApprove,
      });
      if (command.planReturnPolicy !== undefined)
        this.#requireWithinProjectLimit(current.projectId, {
          executionPolicy: command.planReturnPolicy,
        });
    }
    let checkWait: CodeCheckWaitRecorded | undefined;
    if (command.kind === THREAD_COMMAND.checkout.snoozeUntilChecks) {
      if (
        !executionContext?.checkWaits ||
        !executionContext.ownerAdmissionCurrent?.() ||
        isRoutineHostScope(authenticatedWindowId) ||
        (actor?.kind !== "local-user" && actor?.kind !== "remote-device")
      )
        throw this.#failure("unauthorized", "Only a person can snooze until checks finish.");
      if (
        !this.#persistence.journal.transaction ||
        current.projectId !== command.target.projectId ||
        current.lifecycle !== "active" ||
        current.completedAt ||
        current.markedDoneAt ||
        this.#moveHeld?.(current.id) ||
        this.threadActivity(current.id).awaitingInput
      )
        throw this.#failure("invalid", "This thread cannot wait for checks.");
      checkWait = await executionContext.checkWaits
        .admit(current, command.target, signal ?? new AbortController().signal)
        .catch(() => undefined);
      if (
        !checkWait ||
        !executionContext.ownerAdmissionCurrent() ||
        this.#moveHeld?.(current.id) ||
        this.#persistence.readThreadWithCheckout(current.id)?.version !== current.version
      )
        throw this.#failure(
          "stale",
          "Could not confirm pending checks on this head. Refresh the request and try again.",
        );
    }
    if (command.kind === THREAD_COMMAND.checkout.linkPullRequest) {
      const refusal = await this.#pullRequestLinkRefusal?.(authenticatedWindowId, {
        projectId: current.projectId,
        repositoryOwner: command.owner,
        repositoryName: command.repository,
        number: command.number,
      });
      if (refusal !== undefined) throw this.#failure("invalid", refusal);
    }
    const updatedAt = decodeTimestamp(this.#clock());
    if (command.kind === THREAD_COMMAND.checkout.changeWorkingDirectory) {
      if (
        current.workingFolderId !== undefined &&
        String(command.workingDirectory) !== String(current.workingDirectory ?? ".")
      )
        throw this.#failure(
          "invalid",
          "Choose another working subfolder in a new thread; this conversation keeps its original provider session.",
        );
      if (
        command.workingFolderId !== undefined &&
        command.workingFolderId !== current.workingFolderId
      )
        throw this.#failure(
          "invalid",
          "Choose a different approved working folder in a new thread; this conversation keeps its original provider session.",
        );
      const checkout = this.#persistence.readCodeCheckout(current.checkoutId);
      if (
        checkout === undefined ||
        checkout.availability !== "available" ||
        checkout.repositoryId !== current.repositoryId
      ) {
        throw this.#failure("unavailable", "The checkout for this thread is unavailable.");
      }
      let resolved: string | undefined;
      try {
        resolved = await this.#workingDirectories.resolve(
          authenticatedWindowId,
          {
            ...current,
            ...(command.workingFolderId === undefined
              ? {}
              : { workingFolderId: command.workingFolderId }),
          },
          checkout,
          command.workingDirectory,
        );
      } catch {
        resolved = undefined;
      }
      if (resolved === undefined) {
        throw this.#failure("invalid", "Working directory is unavailable.");
      }
    }
    // A provider change while the latest provider turn is parked on its
    // account's usage limit releases that stop; see `parkedStopReleased`.
    const releasedStopId =
      command.kind === THREAD_COMMAND.checkout.changeProvider
        ? this.#limitParkedStopId(current.id)
        : undefined;
    if (command.kind === THREAD_COMMAND.checkout.changeProvider) {
      const handoff = current.providerHandoff;
      const returnsToPreviousModel =
        executionContext?.returnsToPreviousModel === true &&
        handoff !== undefined &&
        String(handoff.previousProviderInstanceId) === String(command.providerInstanceId) &&
        String(handoff.previousModelId) === String(command.modelId) &&
        String(handoff.nextProviderInstanceId) === String(current.providerInstanceId) &&
        String(handoff.nextModelId) === String(current.modelId);
      if (!returnsToPreviousModel) {
        this.#refuseWhileHarnessOff(command.providerInstanceId);
        await this.#requireProviderModel(
          command.providerInstanceId,
          command.modelId,
          command.modelOptionValues,
          {
            windowId: authenticatedWindowId,
            modelId: command.modelId,
            request: {
              kind: "mentions",
              mode: THREAD_ROUTE.checkout,
              threadId: String(current.id),
              modelsFor: command.providerInstanceId,
            },
          },
        );
      }
      const refusal = this.#modelRule?.(
        String(current.id),
        { providerInstanceId: command.providerInstanceId, modelId: command.modelId },
        askedInWindow(authenticatedWindowId, executionContext),
      );
      if (refusal !== undefined) throw this.#failure("unauthorized", refusal.message);
    }
    // The choice takes effect when the next turn launches its provider; a
    // running turn keeps the launch it started with.
    if (
      command.kind === THREAD_COMMAND.checkout.changeBrowserProfile &&
      current.lifecycle !== "active"
    ) {
      throw this.#failure(
        "invalid",
        "Only an active thread can choose its default Browser profile.",
      );
    }
    if (
      command.kind === THREAD_COMMAND.checkout.changeDocumentDelivery &&
      current.lifecycle === "archived"
    ) {
      throw this.#failure("invalid", "An archived thread cannot change how it delivers documents.");
    }

    const requestedNext = decodeThreadWithCheckout(
      this.#applyThreadEdit(current, command, {
        updatedAt,
        executionContext,
        checkWait,
        releasedStopId,
      }),
    );
    const next =
      command.kind === THREAD_COMMAND.checkout.changeAccess
        ? this.#withGuardrailStamp(requestedNext)
        : requestedNext;
    const persist = () =>
      this.#inUnit(() => {
        if (checkWait)
          this.#append(
            CHECK_WAIT_STREAM,
            checkWait.generation,
            0,
            CHECK_WAIT_EVENT,
            checkWait,
            actor,
          );
        this.#appendEnding(
          current,
          next,
          actor,
          executionContext?.agentUnasked !== true &&
            executionContext?.archivedBy !== "agent" &&
            executionContext?.settledBy !== "agent" &&
            !isRoutineHostScope(authenticatedWindowId),
        );
        if (
          next.completedAt !== undefined &&
          next.completedAt !== current.completedAt &&
          directorOf(next) !== undefined
        ) {
          this.#recordScopedAct?.({
            threadId: String(current.id),
            work: { subject: "settled", id: String(next.completedAt) },
            windowId: authenticatedWindowId,
            named:
              executionContext !== undefined && "coordinatorScopeOrigin" in executionContext
                ? { origin: executionContext.coordinatorScopeOrigin }
                : undefined,
          });
        }
        if (command.kind === THREAD_COMMAND.checkout.changeAccess) {
          this.#journalLevelChange(
            {
              scope: "thread",
              from: permissionModeOf(current),
              to: permissionModeOf(next),
              projectId: current.projectId,
              threadId: String(current.id),
            },
            actor,
          );
        }
      });
    if (
      command.kind === THREAD_COMMAND.checkout.changeBrowserProfile &&
      executionContext?.commitBrowserProfile !== undefined
    ) {
      if (!executionContext.commitBrowserProfile(persist))
        throw this.#failure(
          "stale",
          "The thread or Browser changed before its profile could be saved.",
        );
    } else persist();
    if (checkWait) executionContext?.checkWaits?.follow(checkWait);
    if (
      command.kind === THREAD_COMMAND.checkout.linkPullRequest ||
      command.kind === THREAD_COMMAND.checkout.unlinkPullRequest
    ) {
      this.#onPullRequestLinksChanged?.();
    }
    if (command.kind === THREAD_COMMAND.checkout.changeWorkingDirectory) {
      await this.#onWorkingDirectoryChanged({
        mode: THREAD_ROUTE.checkout,
        projectId: current.projectId,
        threadId: current.id,
      }).catch(() => undefined);
    }
    if (command.kind === THREAD_COMMAND.checkout.changeAccess) {
      // A session grant from before Full access was journaled must not
      // outlive the thread's new mode.
      this.#sessionAuthority.revokeThread(authenticatedWindowId, current.id);
    } else if (
      command.kind === THREAD_COMMAND.checkout.changeLifecycle &&
      command.lifecycle !== "active"
    ) {
      this.#sessionAuthority.revokeThread(authenticatedWindowId, current.id);
      if (current.lifecycle === "active") this.#onThreadArchived?.(current.id);
    }
    const publicNext = this.#sessionAuthority.effectiveThread(authenticatedWindowId, next);
    return command.kind === THREAD_COMMAND.checkout.changeLifecycle
      ? {
          kind: "thread-lifecycle-changed",
          threadId: current.id,
          lifecycle: command.lifecycle,
          version: publicNext.version,
        }
      : { kind: "thread-updated", thread: publicNext };
  }

  #applyThreadEdit(
    current: ThreadWithCheckout,
    command: ThreadEdit,
    {
      updatedAt,
      executionContext,
      checkWait,
      releasedStopId,
    }: {
      readonly updatedAt: UtcTimestamp;
      readonly executionContext: CheckoutThreadServiceExecutionContext | undefined;
      readonly checkWait: CodeCheckWaitRecorded | undefined;
      readonly releasedStopId: string | undefined;
    },
  ): Thread {
    switch (command.kind) {
      case THREAD_COMMAND.checkout.rename:
        return editThread(current, { kind: "rename", title: command.title }, updatedAt);
      case THREAD_COMMAND.checkout.pin:
        return editThread(current, { kind: "pin", pinned: command.pinned }, updatedAt);
      case THREAD_COMMAND.checkout.changeLifecycle:
        if (command.lifecycle === "archived") {
          this.#refuseUnaskedDropOfApprovedWork(current, executionContext, "archive");
        }
        return editThread(
          current,
          { kind: command.lifecycle === "archived" ? "archive" : "restore" },
          updatedAt,
        );
      case THREAD_COMMAND.checkout.setAutoSettle:
        return editThread(current, { kind: "auto-settle", choice: command.autoSettle }, updatedAt);
      case THREAD_COMMAND.checkout.complete: {
        this.#refuseUnaskedDropOfApprovedWork(current, executionContext, "settle");
        // Use host activity so settling cannot hide work still in progress.
        const restSignals = this.#restSignals(current);
        const decision = decideCompleteThread({
          lifecycle: current.lifecycle,
          executing: restSignals.executing,
          awaitingInput: restSignals.awaitingInput,
          unfinishedWork: this.#unfinishedWork?.(String(current.id)),
        });
        if (decision.status === "refused") {
          throw this.#failure(
            "invalid",
            decision.reason === "unfinished-work"
              ? unfinishedWorkRefusal(decision.work)
              : COMPLETE_REFUSALS[decision.reason],
          );
        }
        return editThread(
          current,
          { kind: "settle", by: executionContext?.settledBy ?? "person" },
          updatedAt,
        );
      }
      case THREAD_COMMAND.checkout.reopen:
        return editThread(
          current,
          { kind: "reopen", undoesSettle: command.undoesSettle },
          updatedAt,
        );
      case THREAD_COMMAND.checkout.wake:
        return editThread(current, { kind: "wake" }, updatedAt);
      case THREAD_COMMAND.checkout.snooze:
      case THREAD_COMMAND.checkout.snoozeUntilChecks:
      case THREAD_COMMAND.checkout.snoozeAtUsageReset: {
        const restSignals = checkWait
          ? this.threadActivity(current.id)
          : this.#restSignals(current);
        // A limit-owned wake time comes from the current journaled stop.
        const snoozeUntil =
          command.kind === THREAD_COMMAND.checkout.snooze
            ? command.until
            : command.kind === THREAD_COMMAND.checkout.snoozeUntilChecks
              ? decodeUtcTimestamp(INDEFINITE_SNOOZE_UNTIL)
              : this.#usageResetUntil(current.id);
        const decision = decideSnoozeThread({
          lifecycle: current.lifecycle,
          // A limit-owned snooze only exists once the tail stop is verified as
          // the provider's usage limit — that waiting is the provider's, never
          // the person's, so it cannot be awaiting input.
          awaitingInput:
            command.kind === THREAD_COMMAND.checkout.snoozeAtUsageReset
              ? false
              : restSignals.awaitingInput,
          until: snoozeUntil,
          now: updatedAt,
        });
        if (decision.status === "refused") {
          throw this.#failure("invalid", SNOOZE_REFUSALS[decision.reason]);
        }
        return editThread(
          current,
          {
            kind: "snooze",
            snooze: {
              until: snoozeUntil,
              ...(checkWait && { checkWaitGeneration: checkWait.generation }),
              ...snoozeActivity(this.#persistence.readCheckoutThreadActivityTime(current.id)),
              // A resume service can lift only a limit-owned snooze.
              ...(command.kind === THREAD_COMMAND.checkout.snoozeAtUsageReset
                ? { origin: "usage-limit" }
                : restSignals.executing
                  ? { duringTurn: true }
                  : {}),
            },
          },
          updatedAt,
        );
      }
    }
    const revision = { ...current, ...nextThreadRevision(current, updatedAt) };
    switch (command.kind) {
      case THREAD_COMMAND.checkout.changeAccess: {
        const planReturnPolicy =
          command.planReturnPolicy ??
          (current.executionPolicy === "plan" ? current.planReturnPolicy : undefined);
        return {
          ...withoutAccessChoices(revision),
          executionPolicy: command.executionPolicy,
          permissionPersistence: command.permissionPersistence,
          ...(command.executionPolicy === "plan" && planReturnPolicy !== undefined
            ? { planReturnPolicy }
            : {}),
          ...((command.autoApprove ?? current.autoApprove) === true ? { autoApprove: true } : {}),
          ...(command.strict === undefined &&
          (command.fullAccessSandbox ?? current.fullAccessSandbox) === true
            ? { fullAccessSandbox: true }
            : {}),
          ...threadStrictChoice(command.strict, current.strict),
        };
      }
      case THREAD_COMMAND.checkout.changeProvider: {
        const sameModel =
          String(current.providerInstanceId) === String(command.providerInstanceId) &&
          String(current.modelId) === String(command.modelId);
        const modelOptionValues =
          command.modelOptionValues ?? (sameModel ? current.modelOptionValues : undefined);
        const updated = {
          ...withoutModelOptionValues(revision),
          providerInstanceId: command.providerInstanceId,
          modelId: command.modelId,
          ...(modelOptionValues === undefined ? {} : { modelOptionValues }),
        };
        if (sameModel) return updated;
        const choice = executionContext?.coordinatorChoice;
        return {
          ...updated,
          // Only the host can declare a fallback. Other changes are personal choices.
          ...(current.coordinatorChoice === undefined
            ? {}
            : {
                coordinatorChoice: choice ?? {
                  role: current.coordinatorChoice.role,
                  rank: "person" as const,
                },
              }),
          providerHandoff: {
            previousProviderInstanceId: current.providerInstanceId,
            previousModelId: current.modelId,
            nextProviderInstanceId: command.providerInstanceId,
            nextModelId: command.modelId,
            changedAt: updatedAt,
            ...(releasedStopId === undefined ? {} : { releasedStopId }),
            ...(current.coordinatorChoice !== undefined &&
            choice?.move === "continued-on-fallback" &&
            choice.reason !== undefined
              ? { continuedOnFallback: choice.reason }
              : {}),
          },
        };
      }
      case THREAD_COMMAND.checkout.changeDocumentDelivery:
        return { ...revision, documentDelivery: command.documentDelivery };
      case THREAD_COMMAND.checkout.changeBrowserProfile:
        return { ...revision, browserTaskProfile: command.browserTaskProfile };
      case THREAD_COMMAND.checkout.linkPullRequest:
        return withPullRequestLink(revision, command, "link", updatedAt);
      case THREAD_COMMAND.checkout.unlinkPullRequest:
        return withPullRequestLink(revision, command, "unlink", updatedAt);
      case THREAD_COMMAND.checkout.markDone: {
        const completionReceiptId = selectCompletionReceiptId(
          this.#readLatestFinishedReceipt?.(String(current.id)),
        );
        // Marking Done also puts the thread away when Settings
        // says so, unless a turn is still running or waits on
        // the person: then the mark stands and the row stays.
        const putAway =
          this.#putAwayWhenDone() &&
          current.autoSettle !== "never" &&
          this.#holdsSettle(current) === undefined;
        return {
          ...(putAway
            ? editThread(current, { kind: "settle", by: "marked-done" }, updatedAt)
            : withoutCheckSnooze(revision)),
          markedDoneAt: updatedAt,
          ...(completionReceiptId === undefined ? {} : { completionReceiptId }),
        };
      }
      case THREAD_COMMAND.checkout.changeWorkingDirectory:
        return {
          ...revision,
          ...(command.workingFolderId === undefined
            ? {}
            : { workingFolderId: command.workingFolderId }),
          workingDirectory: command.workingDirectory,
        };
    }
  }

  async #openProjectConversation(
    authenticatedWindowId: WindowId,
    command: CommandOf<typeof THREAD_COMMAND.checkout.openProjectConversation>,
    executionContext: CheckoutThreadServiceExecutionContext | undefined,
  ): Promise<CheckoutThreadCommandResult> {
    const { projectId } = command;
    if (
      isRoutineHostScope(authenticatedWindowId) ||
      !(await this.#access.canAccessProject(authenticatedWindowId, projectId))
    ) {
      throw this.#failure("unauthorized", "This window cannot open the Project conversation.");
    }
    const project = this.#persistence.readProject?.(projectId);
    if (project?.type !== THREAD_ROUTE.checkout || project.lifecycle !== "active") {
      throw this.#failure("unavailable", "The Project is unavailable.");
    }
    const existing = this.#boundConversation(projectId);
    if (existing !== undefined)
      return {
        kind: "project-conversation-opened",
        thread: this.#sessionAuthority.effectiveThread(authenticatedWindowId, existing),
      };
    const settings = this.#persistence.readCheckoutSettings()?.settings ?? this.#defaultSettings();
    const model = command.model;
    if (model === undefined)
      throw this.#failure(
        "unavailable",
        "No ready model was selected for this Project. Check its provider access and configured models.",
      );
    const creation = await this.#projectThreadCommand(authenticatedWindowId, {
      project,
      title: project.name,
      model,
      settings,
    });
    return this.#createThread(authenticatedWindowId, creation, true, executionContext);
  }

  async #mergeForkContext(
    authenticatedWindowId: WindowId,
    command: CommandOf<typeof THREAD_COMMAND.checkout.mergeForkContext>,
  ): Promise<CheckoutThreadCommandResult> {
    const fork = this.#persistence.readThreadWithCheckout(command.threadId);
    if (fork === undefined) throw this.#failure("invalid", "Thread was not found.");
    await this.#authorizeThread(authenticatedWindowId, fork);
    const outcome =
      this.#forkMergeBack === undefined
        ? ({ status: "refused", reason: "unsupported" } as const)
        : await this.#forkMergeBack.merge(
            authenticatedWindowId,
            fork.id,
            command.throughOperationId,
            command.contextInputPolicy,
          );
    return { kind: "fork-context-merge", threadId: fork.id, outcome };
  }

  async #readProjectReportPage(
    authenticatedWindowId: WindowId,
    command: CommandOf<"read-code-project-report-page">,
  ): Promise<CheckoutThreadCommandResult> {
    if (
      isRoutineHostScope(authenticatedWindowId) ||
      !(await this.#access.canAccessProject(authenticatedWindowId, command.projectId))
    )
      throw this.#failure("unauthorized", "This window cannot read the Project conversation.");
    const project = this.#persistence.readProject?.(command.projectId);
    if (
      project?.type === THREAD_ROUTE.checkout &&
      project.lifecycle === "active" &&
      this.#projectReportPage !== undefined
    ) {
      const page = this.#projectReportPage(command.projectId, command.before);
      if (this.#readReportEvidence === undefined || page.reports.length === 0) return page;
      const evidenceByWorker = this.#readReportEvidence([
        ...new Set(page.reports.map((report) => report.workerId)),
      ]);
      if (evidenceByWorker.size === 0) return page;
      return {
        ...page,
        reports: page.reports.map((report) => {
          const evidence = evidenceByWorker.get(String(report.workerId));
          return evidence === undefined ? report : { ...report, evidence };
        }),
      };
    }
    throw this.#failure("unavailable", "Project reports are unavailable.");
  }

  async #previewWorktreeSource(
    authenticatedWindowId: WindowId,
    command: CommandOf<"preview-code-worktree-source">,
    signal: AbortSignal | undefined,
  ): Promise<CheckoutThreadCommandResult> {
    if (this.#worktreeSourcePreview === undefined) {
      throw this.#failure("unavailable", "Managed worktree source preview is unavailable.");
    }
    if (!(await this.#access.canAccessProject(authenticatedWindowId, command.projectId))) {
      throw this.#failure("unauthorized", "Worktree source preview is unauthorized.");
    }
    const preview = await this.#worktreeSourcePreview.preview(
      {
        authenticatedWindowId,
        projectId: command.projectId,
        bindingRevisionId: command.bindingRevisionId,
        repositoryId: command.repositoryId,
        refIntent: command.refIntent,
        startFromOrigin: command.startFromOrigin,
        ...(command.remoteName === undefined ? {} : { remoteName: command.remoteName }),
      },
      signal ?? new AbortController().signal,
    );
    return { kind: "worktree-source-previewed", preview };
  }

  async #prepareCheckout(
    authenticatedWindowId: WindowId,
    command: CommandOf<"prepare-code-project-checkout">,
    executionContext: CheckoutThreadServiceExecutionContext | undefined,
  ): Promise<CheckoutThreadCommandResult> {
    if (!(await this.#access.canAccessProject(authenticatedWindowId, command.projectId))) {
      throw this.#failure("unauthorized", "Project checkout is unauthorized.");
    }
    const checkScratch = this.#assertScratchStart(
      command.projectId,
      authenticatedWindowId,
      executionContext,
    );
    let prepared;
    try {
      prepared = await this.#checkouts.observe(authenticatedWindowId, command.projectId);
    } catch (error) {
      throw this.#failure(
        "unavailable",
        error instanceof Error && error.message !== ""
          ? error.message
          : "The bound repository is unavailable.",
      );
    }
    checkScratch?.();
    this.#recordCheckoutIfChanged(prepared.checkout);
    for (const linked of prepared.linkedCheckouts ?? []) {
      this.#recordCheckoutIfChanged(linked.checkout);
    }
    return {
      kind: "checkout-prepared",
      bindingRevisionId: prepared.bindingRevisionId,
      checkout: prepared.checkout,
      ...(prepared.linkedCheckouts === undefined || prepared.linkedCheckouts.length === 0
        ? {}
        : { linkedCheckouts: prepared.linkedCheckouts }),
    };
  }

  #recordCheckoutIfChanged(checkout: CodeCheckoutIdentity): void {
    if (repeatsJournaledCheckout(this.#persistence.readCodeCheckout(checkout.id), checkout)) return;
    this.#append(
      "code-checkout",
      checkout.id,
      this.#persistence.readCodeCheckoutAggregateVersion(checkout.id),
      "checkout.observed@1",
      { kind: "checkout-observed", checkout },
    );
  }

  async #worktreeRemoteFacts(
    authenticatedWindowId: WindowId,
    command: CommandOf<"get-worktree-remote-facts">,
  ): Promise<CheckoutThreadCommandResult> {
    // D3: server-authoritative remote facts. The composer uses these to
    // decide whether "Start from origin" is available and which remote to
    // default to. Fail closed with empty remotes when the repository is
    // unavailable or has no remotes, so the feature is never fabricated.
    if (!(await this.#access.canAccessProject(authenticatedWindowId, command.projectId))) {
      throw this.#failure("unauthorized", "Project remote facts are unauthorized.");
    }
    let prepared;
    try {
      prepared = await this.#checkouts.observe(authenticatedWindowId, command.projectId);
    } catch {
      // Fail closed with no remotes so Start from origin is disabled.
      return {
        kind: "worktree-remote-facts-retrieved",
        projectId: command.projectId,
        facts: { remotes: [] },
      };
    }
    return {
      kind: "worktree-remote-facts-retrieved",
      projectId: command.projectId,
      facts: prepared.worktreeRemoteFacts ?? { remotes: [] },
      ...(prepared.checkout.kind === "plain-folder" &&
      prepared.checkout.availability === "available" &&
      !prepared.linkedCheckouts?.length
        ? { plainFolder: true as const }
        : {}),
    };
  }

  async #listWorktreeRefs(
    authenticatedWindowId: WindowId,
    command: CommandOf<"list-code-worktree-refs">,
    signal: AbortSignal | undefined,
  ): Promise<CheckoutThreadCommandResult> {
    // Server-authoritative ref catalog for the composer's branch selector.
    // Fails closed with an empty list when the repository is unavailable.
    if (!(await this.#access.canAccessProject(authenticatedWindowId, command.projectId))) {
      throw this.#failure("unauthorized", "Project refs are unauthorized.");
    }
    if (this.#worktreeRefs === undefined) {
      return { kind: "worktree-refs-listed", projectId: command.projectId, refs: [] };
    }
    let refs: ReadonlyArray<CodeWorktreeRef>;
    try {
      refs = await this.#worktreeRefs.list(
        { projectId: command.projectId },
        signal ?? new AbortController().signal,
      );
    } catch {
      refs = [];
    }
    return { kind: "worktree-refs-listed", projectId: command.projectId, refs };
  }

  async #listWorktreeBranchNames(
    authenticatedWindowId: WindowId,
    command: CommandOf<"list-code-worktree-branch-names">,
    signal: AbortSignal | undefined,
  ): Promise<CheckoutThreadCommandResult> {
    if (!(await this.#access.canAccessProject(authenticatedWindowId, command.projectId))) {
      throw this.#failure("unauthorized", "Project branch names are unauthorized.");
    }
    // Nothing proves a name is free when the host cannot read them all.
    const unknown = {
      kind: "worktree-branch-names-listed" as const,
      projectId: command.projectId,
      names: [],
      truncated: true,
    };
    if (this.#worktreeBranchNames === undefined) return unknown;
    try {
      const listed = await this.#worktreeBranchNames.list(
        { projectId: command.projectId },
        signal ?? new AbortController().signal,
      );
      return {
        kind: "worktree-branch-names-listed",
        projectId: command.projectId,
        names: listed.names,
        truncated: listed.truncated,
      };
    } catch {
      return unknown;
    }
  }

  async #suggestWorktreeBranch(
    authenticatedWindowId: WindowId,
    command: CommandOf<"suggest-code-worktree-branch">,
    signal: AbortSignal | undefined,
  ): Promise<CheckoutThreadCommandResult> {
    // A model call is the person's explicit request, from a window that may
    // act on this Project; it never runs because a draft changed.
    if (!(await this.#access.canAccessProject(authenticatedWindowId, command.projectId))) {
      throw this.#failure("unauthorized", "Project branch suggestions are unauthorized.");
    }
    const declined = (
      reason: Extract<
        CheckoutThreadCommandResult,
        { kind: "worktree-branch-suggestion-declined" }
      >["reason"],
    ) => ({
      kind: "worktree-branch-suggestion-declined" as const,
      projectId: command.projectId,
      reason,
    });
    if (this.#worktreeBranchSuggestion === undefined) return declined("provider-unavailable");
    // One question at a time per window: a second one waits for the first to end.
    const windowKey = String(authenticatedWindowId);
    if (this.#suggestingWindows.has(windowKey)) return declined("busy");
    this.#suggestingWindows.add(windowKey);
    const projectWorktreeSettings = resolveWorktreeSettingsForProject(
      this.#persistence.readCheckoutSettings()?.settings.worktrees,
      command.projectId,
    );
    const semantic = command.semantic ?? projectWorktreeSettings.branchNaming === "semantic-model";
    let suggestion: WorktreeBranchSuggestion;
    try {
      suggestion = await this.#worktreeBranchSuggestion.suggest({
        projectId: command.projectId,
        providerInstanceId: command.providerInstanceId,
        modelId: command.modelId,
        draft: command.draft,
        ...(semantic ? { semantic: true } : {}),
        ...(signal === undefined ? {} : { signal }),
      });
    } catch {
      return declined("failed");
    } finally {
      this.#suggestingWindows.delete(windowKey);
    }
    if (suggestion.status === "suggested") {
      return {
        kind: "worktree-branch-suggested",
        projectId: command.projectId,
        words: suggestion.words,
        ...(suggestion.semanticPrefix === undefined
          ? {}
          : { semanticPrefix: suggestion.semanticPrefix }),
      };
    }
    return declined(suggestion.status === "refused" ? suggestion.reason : "failed");
  }

  async #inspectWorktreeLocation(
    command: CommandOf<"check-code-worktree-location">,
  ): Promise<CheckoutThreadCommandResult> {
    if (this.#checkWorktreeLocation === undefined) {
      return { kind: "worktree-location-checked", status: "invalid" };
    }
    const checked: Readonly<{
      status: "ready" | "will-create" | "unmounted" | "invalid";
      resolvedPath?: string;
    }> = await this.#checkWorktreeLocation(command.location).catch(() => ({
      status: "invalid" as const,
    }));
    return {
      kind: "worktree-location-checked",
      status: checked.status,
      ...(checked.resolvedPath === undefined ? {} : { resolvedPath: checked.resolvedPath }),
    };
  }

  async #runWorktreeCleanup(): Promise<CheckoutThreadCommandResult> {
    if (this.#runWorktreeCleanupSweep === undefined) {
      return { kind: "worktree-cleanup-sweep-ran", reclaimedCount: 0, skippedCount: 0 };
    }
    const summary = await this.#runWorktreeCleanupSweep();
    return {
      kind: "worktree-cleanup-sweep-ran",
      reclaimedCount: summary.reclaimedCount,
      skippedCount: summary.skippedCount,
      ...(summary.abandonedCount === undefined ? {} : { abandonedCount: summary.abandonedCount }),
    };
  }

  #updateSettings(
    authenticatedWindowId: WindowId,
    command: CommandOf<typeof THREAD_COMMAND.checkout.updateSettings>,
    actor: EventActor | undefined,
  ): CheckoutThreadCommandResult {
    const current = this.#persistence.readCheckoutSettings()?.settings ?? this.#defaultSettings();
    if (current.version !== command.expectedVersion) {
      throw this.#failure("stale", "Settings changed. Reload and try again.");
    }
    // A Project's Review flows choice is a person's. The commands route
    // refuses every caller that is not the host's person; a turn the host
    // runs for a routine, and anything journaled as an agent or the host
    // itself, is refused here too.
    if (
      command.reviewFlowsByProject !== undefined &&
      (isRoutineHostScope(authenticatedWindowId) ||
        actor?.kind === "agent" ||
        actor?.kind === "system")
    ) {
      throw this.#failure(
        "unauthorized",
        "Only you, from a window or a device you paired, can change a Project's review flows choice.",
      );
    }
    if (
      command.codeToolchains !== undefined &&
      (isRoutineHostScope(authenticatedWindowId) ||
        actor?.kind === "agent" ||
        actor?.kind === "system")
    ) {
      throw this.#failure(
        "unauthorized",
        "Configure language servers and debug adapters from a window on this computer.",
      );
    }
    const cloneEnvFilesProjectIds =
      command.cloneEnvFilesProjectIds ?? current.cloneEnvFilesProjectIds;
    const settings = decodeCheckoutSettings({
      ...((command.defaultModel === undefined ? current.defaultModel : command.defaultModel) == null
        ? {}
        : { defaultModel: command.defaultModel ?? current.defaultModel }),
      defaultExecutionPolicy: command.defaultExecutionPolicy,
      defaultPermissionPersistence: command.defaultPermissionPersistence,
      ...(command.externalEditor === undefined ? {} : { externalEditor: command.externalEditor }),
      requireGitRepository: command.requireGitRepository ?? current.requireGitRepository,
      defaultDiffLayout: command.defaultDiffLayout ?? current.defaultDiffLayout,
      ...((command.bundledLanguageServer ?? current.bundledLanguageServer) === undefined
        ? {}
        : {
            bundledLanguageServer: command.bundledLanguageServer ?? current.bundledLanguageServer,
          }),
      ...((command.codeToolchains ?? current.codeToolchains) === undefined
        ? {}
        : { codeToolchains: command.codeToolchains ?? current.codeToolchains }),
      // A change that leaves these out keeps what the person chose before.
      // Absent keeps the stored choice, as for the reviewer below.
      ...((command.defaultStrict ?? current.defaultStrict) === undefined
        ? {}
        : { defaultStrict: command.defaultStrict ?? current.defaultStrict }),
      ...((command.defaultStrict ??
        current.defaultStrict ??
        command.defaultFullAccessSandbox ??
        current.defaultFullAccessSandbox) === true
        ? { defaultFullAccessSandbox: true }
        : {}),
      ...((command.defaultStrict ?? current.defaultStrict) === true ? { defaultStrict: true } : {}),
      ...((command.androidEmulatorSnapshotBoot ?? current.androidEmulatorSnapshotBoot) === true
        ? { androidEmulatorSnapshotBoot: true }
        : {}),
      ...((command.defaultAutoApprove ?? current.defaultAutoApprove) === true
        ? { defaultAutoApprove: true }
        : {}),
      ...((command.autoReviewer ?? current.autoReviewer) === undefined
        ? {}
        : { autoReviewer: command.autoReviewer ?? current.autoReviewer }),
      // Null returns Shield to each thread's own provider.
      ...(command.shieldModel === null
        ? {}
        : (command.shieldModel ?? current.shieldModel) === undefined
          ? {}
          : { shieldModel: command.shieldModel ?? current.shieldModel }),
      ...((command.coordinatorStarting ?? current.coordinatorStarting) === undefined
        ? {}
        : { coordinatorStarting: command.coordinatorStarting ?? current.coordinatorStarting }),
      ...((command.coordinatorStartingByProject ?? current.coordinatorStartingByProject) ===
      undefined
        ? {}
        : {
            coordinatorStartingByProject:
              command.coordinatorStartingByProject ?? current.coordinatorStartingByProject,
          }),
      ...((command.coordinatorAutoReview ?? current.coordinatorAutoReview) === undefined
        ? {}
        : {
            coordinatorAutoReview: command.coordinatorAutoReview ?? current.coordinatorAutoReview,
          }),
      ...((command.coordinatorAutoReviewByProject ?? current.coordinatorAutoReviewByProject) ===
      undefined
        ? {}
        : {
            coordinatorAutoReviewByProject:
              command.coordinatorAutoReviewByProject ?? current.coordinatorAutoReviewByProject,
          }),
      ...((command.coordinatorWorkerListing ?? current.coordinatorWorkerListing) === undefined
        ? {}
        : {
            coordinatorWorkerListing:
              command.coordinatorWorkerListing ?? current.coordinatorWorkerListing,
          }),
      ...((command.coordinatorWorkerListingByProject ??
        current.coordinatorWorkerListingByProject) === undefined
        ? {}
        : {
            coordinatorWorkerListingByProject:
              command.coordinatorWorkerListingByProject ??
              current.coordinatorWorkerListingByProject,
          }),
      // An empty map is every Project on Use Settings, so it is not stored.
      ...(Object.keys(command.reviewFlowsByProject ?? current.reviewFlowsByProject ?? {}).length ===
      0
        ? {}
        : {
            reviewFlowsByProject: command.reviewFlowsByProject ?? current.reviewFlowsByProject,
          }),
      ...((command.coordinatorOpenWorkerLimit ?? current.coordinatorOpenWorkerLimit) === undefined
        ? {}
        : {
            coordinatorOpenWorkerLimit:
              command.coordinatorOpenWorkerLimit ?? current.coordinatorOpenWorkerLimit,
          }),
      // Absent reads as on, so only a stored off needs a value.
      ...((command.restartContinuation ?? current.restartContinuation) === false
        ? { restartContinuation: false }
        : {}),
      // Absent reads as Windows PowerShell, so only another choice needs a value.
      ...windowsTerminalShellSetting(command.windowsTerminalShell ?? current.windowsTerminalShell),
      ...worktreeSettingsField(command.worktrees ?? current.worktrees),
      ...(cloneEnvFilesProjectIds === undefined || cloneEnvFilesProjectIds.length === 0
        ? {}
        : { cloneEnvFilesProjectIds }),
      version: command.expectedVersion + 1,
      updatedAt: decodeTimestamp(this.#clock()),
    });
    this.#inUnit(() => {
      this.#append(
        "checkout-settings",
        CHECKOUT_SETTINGS_AGGREGATE_ID,
        command.expectedVersion,
        "checkout.settings-updated@1",
        { kind: "settings-updated", settings },
        actor,
      );
      this.#journalLevelChange(
        {
          scope: "global",
          from: permissionModeOf({
            executionPolicy: current.defaultExecutionPolicy,
            autoApprove: current.defaultAutoApprove,
          }),
          to: permissionModeOf({
            executionPolicy: settings.defaultExecutionPolicy,
            autoApprove: settings.defaultAutoApprove,
          }),
        },
        actor,
      );
    });
    return { kind: "settings-updated", settings: answeredSettings(settings) };
  }

  async #createManagedThread(
    authenticatedWindowId: WindowId,
    command: CommandOf<typeof THREAD_COMMAND.checkout.createManaged>,
    sourceFiles: CodeForkFiles | undefined,
    signal: AbortSignal | undefined,
    executionContext: CheckoutThreadServiceExecutionContext | undefined,
  ): Promise<CheckoutThreadCommandResult> {
    const actor = executionContext?.actor;
    const requireWanted = () => {
      const refusal = executionContext?.creationRefusal?.();
      if (refusal !== undefined) throw this.#failure("unauthorized", refusal);
    };
    if (this.#managedThreadCreation === undefined) {
      throw this.#failure("unavailable", "Managed worktree creation is unavailable.");
    }
    if (!(await this.#access.canAccessProject(authenticatedWindowId, command.projectId))) {
      throw this.#failure("unauthorized", "Managed thread creation is unauthorized.");
    }
    this.#assertScratchStart(command.projectId, authenticatedWindowId);
    if (!heldRatherThanRefused(authenticatedWindowId, executionContext))
      this.#requireWithinProjectLimit(command.projectId, command);
    if (this.#persistence.readThreadWithCheckout(command.threadId) !== undefined) {
      throw this.#failure("conflict", THREAD_RESPONSE_MESSAGES.alreadyExists);
    }
    this.#assertThreadIdFree(command.threadId);
    if (
      command.workingFolderId !== undefined &&
      (await this.#workingDirectories.validateChoice?.(
        authenticatedWindowId,
        command.projectId,
        command.workingFolderId,
        command.workingDirectory,
      )) !== true
    )
      throw this.#failure(
        "invalid",
        "The selected working folder is unavailable. Choose a current Project folder.",
      );
    this.#refuseWhileHarnessOff(command.providerInstanceId);
    const inheritedMark =
      this.#requireForkOrigin(command.projectId, command.threadId, command.forkedFrom) ??
      executionContext?.inheritedMark;
    if (Object.keys(command.modelOptionValues ?? {}).length > 0) {
      await this.#requireProviderModel(
        command.providerInstanceId,
        command.modelId,
        command.modelOptionValues,
      );
    }
    this.#requireHelperModel({
      authenticatedWindowId,
      executionContext,
      choice: command.helperModel,
    });
    const preparedIssueContexts = await this.#requireCreateIssueContexts(
      command,
      command.projectId,
    );
    const terminalSession = await this.#requireTerminalSession(
      command.terminalSession,
      command.projectId,
      inheritedMark,
    );
    // The profile narrows the posture before any gate reads it.
    const managedAuthority = this.#profiledAuthority({
      profileId: command.profileId,
      projectId: command.projectId,
      threadId: command.threadId,
      modelId: command.modelId,
      requestedExecutionPolicy: command.executionPolicy,
      requestedPermissionPersistence: command.permissionPersistence,
    });
    // Authorization that is decidable before any mutation runs first.
    if (
      this.#isProviderModelAllowed?.({
        projectId: command.projectId,
        providerInstanceId: command.providerInstanceId,
        modelId: command.modelId,
      }) === false
    ) {
      throw this.#failure(
        "unauthorized",
        "This provider or model is not allowed by this Project's provider policy.",
      );
    }
    // A detached checkout has no branch, so a launch from it carries the
    // checkout's commit as its base. `refs/heads/<commit>` does not exist and
    // `origin/<commit>` cannot be fetched, so such a base is the revision to
    // start from, which never goes to the remote.
    const baseIsCommit =
      command.sourceRevision === undefined &&
      /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(command.sourceBranch);
    const creationInput = {
      authenticatedWindowId,
      projectId: command.projectId,
      bindingRevisionId: command.bindingRevisionId,
      threadId: command.threadId,
      branchIntent: command.deliveryTarget.branchIntent,
      sourceBranch: command.sourceBranch,
      startFromOrigin: baseIsCommit ? false : command.startFromOrigin,
      ...(command.remoteName === undefined ? {} : { remoteName: command.remoteName }),
      ...(command.repositories === undefined ? {} : { repositories: command.repositories }),
      ...(baseIsCommit
        ? { sourceRevision: command.sourceBranch }
        : command.sourceRevision === undefined
          ? {}
          : { sourceRevision: command.sourceRevision }),
      ...(sourceFiles === undefined ? {} : { sourceFiles }),
      ...(executionContext?.inspectMovedCheckout
        ? { inspectMovedCheckout: executionContext.inspectMovedCheckout }
        : {}),
      executionPolicy: managedAuthority.executionPolicy,
    };
    const creationSignal = signal ?? new AbortController().signal;
    const creatingThreadId = String(command.threadId);
    // Another request may have started or finished during authorization. Only
    // the owner of this creation may release its hold against recovery.
    if (
      this.#creatingThreadIds.has(creatingThreadId) ||
      this.#persistence.readThreadWithCheckout(command.threadId) !== undefined
    ) {
      throw this.#failure("conflict", THREAD_RESPONSE_MESSAGES.alreadyExists);
    }
    this.#creatingThreadIds.add(creatingThreadId);
    try {
      const progress = executionContext?.onWorktreeProgress;
      const sourceStarted = performance.now();
      progress?.({ phase: "source" });
      // Prepare resolves the exact source without mutating the user's checkout.
      const prepared = await this.#managedThreadCreation.prepare(creationInput, creationSignal);
      if (prepared.status !== "prepared") {
        throw this.#managedCreationFailure(prepared, creationInput.branchIntent);
      }
      const preparation = prepared.preparation;
      const sourceMs = Math.round(performance.now() - sourceStarted);
      // Octant has no confinement on a server to hold Plan read-only, so a
      // worktree there, which is a Git change, is not made for a Plan thread.
      if (
        preparation.checkoutKind === "remote-root" &&
        managedAuthority.executionPolicy === "plan"
      ) {
        throw this.#managedCreationFailure(
          { status: "refused", reason: "plan-on-server" },
          creationInput.branchIntent,
        );
      }
      const checkoutHead = decodeCodeCheckoutHead({
        kind: "branch",
        name: preparation.branchIntent,
        oid: preparation.resolvedHead,
      });
      const timestamp = decodeTimestamp(this.#clock());
      const linkedCheckouts =
        preparation.worktreeSet !== undefined && preparation.worktreeSet.linkedMembers.length > 0
          ? preparation.worktreeSet.linkedMembers.map((member) => ({
              checkoutId: member.checkoutId,
              repositoryId: member.repositoryId,
              label: member.label,
            }))
          : undefined;
      const thread = this.#withOfferedAtCreation(
        this.#withGuardrailStamp(
          this.#withDefaultFullAccessSandbox(
            decodeThreadWithCheckout(
              createThread({
                id: command.threadId,
                projectId: command.projectId,
                bindingRevisionId: command.bindingRevisionId,
                repositoryId: preparation.repositoryId,
                checkoutId: preparation.checkoutId,
                ...(linkedCheckouts === undefined ? {} : { linkedCheckouts }),
                ...(command.workingFolderId === undefined
                  ? {}
                  : { workingFolderId: command.workingFolderId }),
                ...(command.workingDirectory === undefined
                  ? {}
                  : { workingDirectory: command.workingDirectory }),
                title: command.title,
                providerInstanceId: command.providerInstanceId,
                modelId: command.modelId,
                modelOptionValues: command.modelOptionValues,
                ...(executionContext?.commitPersonalMove ? { strict: true } : {}),
                executionPolicy: managedAuthority.executionPolicy,
                permissionPersistence: managedAuthority.permissionPersistence,
                ...(command.autoApprove === true ? { autoApprove: true } : {}),
                deliveryTarget: command.deliveryTarget,
                ...(command.forkedFrom === undefined ? {} : { forkedFrom: command.forkedFrom }),
                ...(command.profileId === undefined ? {} : { profileId: command.profileId }),
                helperModel: command.helperModel,
                ...profileToolSnapshot(managedAuthority),
                ...profileContextSnapshot(managedAuthority),
                ...workerLineage(executionContext),
                createdAt: timestamp,
              }),
            ),
          ),
        ),
      );
      // Commit creates the worktree (the only mutation) and confirms the HEAD.
      const checkoutStarted = performance.now();
      progress?.({ phase: "checkout", sourceMs });
      requireWanted();
      executionContext?.onCreationBoundary?.();
      const committed = await this.#managedThreadCreation.commit(
        creationInput,
        preparation,
        creationSignal,
      );
      if (committed.status !== "created") {
        throw this.#managedCreationFailure(committed, creationInput.branchIntent);
      }
      // The created HEAD must match the approved/resolved object ID; otherwise
      // the remote moved beneath us and we compensate rather than diverge.
      const cleanupInput = {
        receiptId: committed.receiptId,
        ...(committed.setId === undefined ? {} : { setId: committed.setId }),
      };
      if (committed.expectedHead !== preparation.resolvedHead) {
        await this.#managedThreadCreation.cleanup(cleanupInput, new AbortController().signal);
        throw this.#failure(
          "conflict",
          "The remote moved during creation; retry to start from the updated tip.",
        );
      }
      // Cancellation after creation compensates with a fresh context.
      if (creationSignal.aborted) {
        await this.#managedThreadCreation.cleanup(cleanupInput, new AbortController().signal);
        throw this.#failure("interrupted", "Managed worktree creation was cancelled.");
      }
      const observedAt = decodeTimestamp(this.#clock());
      const checkout = decodeCodeCheckoutIdentity(
        preparation.checkoutKind === "remote-root"
          ? {
              id: preparation.checkoutId,
              repositoryId: preparation.repositoryId,
              kind: "remote-root",
              availability: "available",
              head: { kind: "none" },
              observedAt,
            }
          : {
              id: preparation.checkoutId,
              repositoryId: preparation.repositoryId,
              kind: "managed-worktree",
              availability: "available",
              head: checkoutHead,
              ownershipReceiptId: committed.receiptId,
              observedAt,
            },
      );
      const linkedMemberCheckouts = (committed.linkedMembers ?? []).map((member) =>
        decodeCodeCheckoutIdentity({
          id: member.checkoutId,
          repositoryId: member.repositoryId,
          kind: "managed-worktree",
          availability: "available",
          head: {
            kind: "branch",
            name: preparation.branchIntent,
            oid: member.expectedHead,
          },
          ownershipReceiptId: member.receiptId,
          observedAt,
        }),
      );
      const provenance = decodeCodeWorktreeSourceProvenance({
        receiptId: committed.receiptId,
        mode: preparation.mode,
        branch: preparation.sourceBranch,
        resolvedHead: preparation.resolvedHead,
        ...(preparation.remoteName === undefined ? {} : { remoteName: preparation.remoteName }),
        ...(preparation.fetchedAt === undefined ? {} : { fetchedAt: preparation.fetchedAt }),
      });
      // Journal the binding: if the thread append fails after the checkout
      // append succeeds, append a compensating checkout-removed so replay
      // never exposes an orphan available checkout, then roll back the
      // worktree. If the compensation append also fails, the orphan
      // checkout-observed event remains in the journal and must be recovered
      // on restart; we report "waiting" (not "interrupted") so the caller
      // knows recovery is pending. A ready worktree is never orphaned silently.
      const journaledCheckouts: CodeCheckoutIdentity[] = [];
      let compensationFailed = false;
      const bindingCheckouts = [checkout, ...linkedMemberCheckouts];
      for (const binding of bindingCheckouts) this.#bindingCheckoutIds.add(String(binding.id));
      try {
        for (const observedCheckout of bindingCheckouts) {
          this.#append(
            "code-checkout",
            observedCheckout.id,
            this.#persistence.readCodeCheckoutAggregateVersion(observedCheckout.id),
            "checkout.observed@1",
            { kind: "checkout-observed", checkout: observedCheckout },
          );
          journaledCheckouts.push(observedCheckout);
        }
        if (
          thread.workingFolderId !== undefined &&
          (await this.#workingDirectories.resolve(
            authenticatedWindowId,
            thread,
            checkout,
            thread.workingDirectory ?? decodeThreadWorkingDirectory("."),
          )) === undefined
        )
          throw this.#failure(
            "invalid",
            "The selected working folder changed while the thread was being created.",
          );

        const bindThread = () =>
          this.#journalNewThread(
            thread.id,
            inheritedMark ?? terminalSession?.mark,
            () => {
              requireWanted();
              this.#append(
                "thread.checkout",
                thread.id,
                0,
                "thread.created@1",
                { kind: "thread-created", thread },
                isRoutineHostScope(authenticatedWindowId) ? "system" : actor,
              );
              if (terminalSession !== undefined) {
                this.#terminalSessions?.journalImported(String(thread.id), terminalSession, actor);
              }
            },
            thread.forkedFrom,
          );
        if (executionContext?.commitPersonalMove) executionContext.commitPersonalMove(bindThread);
        else bindThread();
      } catch (bindingError) {
        for (const orphan of journaledCheckouts) {
          // Compensate the orphan checkout so replay/projections stay clean.
          try {
            this.#append(
              "code-checkout",
              orphan.id,
              this.#persistence.readCodeCheckoutAggregateVersion(orphan.id),
              "checkout.removed@1",
              { kind: "checkout-removed", checkoutId: orphan.id },
            );
          } catch {
            // D2: compensation append failed; the orphan checkout-observed
            // event remains in the journal. We must not swallow this — the
            // restart recovery path will detect and compensate the orphan.
            compensationFailed = true;
          }
        }
        const rollback = await this.#managedThreadCreation.cleanup(
          cleanupInput,
          new AbortController().signal,
        );
        if (rollback.status !== "removed") {
          throw this.#failure(
            "waiting",
            "The managed worktree could not be linked after creation. Recovery is pending.",
          );
        }
        if (compensationFailed) {
          // D2: the worktree was rolled back but the durable checkout-observed
          // event is orphaned. Report "waiting" so the caller knows recovery
          // is pending; the restart recovery path will compensate the orphan.
          throw this.#failure(
            "waiting",
            "The managed worktree was rolled back. Its checkout record still needs recovery.",
          );
        }
        if (bindingError instanceof CheckoutThreadServiceError) throw bindingError;
        if (bindingError instanceof ThreadIdInUse) throw this.#mapFailure(bindingError);
        throw this.#failure(
          "interrupted",
          "Managed worktree creation was rolled back after a binding failure.",
        );
      } finally {
        for (const binding of bindingCheckouts) {
          this.#bindingCheckoutIds.delete(String(binding.id));
        }
      }
      this.#bindCreateIssueContexts(String(thread.id), preparedIssueContexts, command);
      await committed.cloneDependencies?.();
      progress?.({ phase: "ready", checkoutMs: Math.round(performance.now() - checkoutStarted) });
      return {
        kind: "managed-thread-created",
        thread,
        checkout,
        provenance,
      };
    } finally {
      this.#creatingThreadIds.delete(creatingThreadId);
    }
  }

  async #createThread(
    authenticatedWindowId: WindowId,
    command: CommandOf<typeof THREAD_COMMAND.checkout.create>,
    openingConversation: boolean,
    executionContext: CheckoutThreadServiceExecutionContext | undefined,
  ): Promise<CheckoutThreadCommandResult> {
    const actor = executionContext?.actor;
    await this.#authorizeThread(authenticatedWindowId, command.thread);
    if (!heldRatherThanRefused(authenticatedWindowId, executionContext))
      this.#requireWithinProjectLimit(command.thread.projectId, command.thread);
    const checkScratch = this.#assertScratchStart(
      command.thread.projectId,
      authenticatedWindowId,
      executionContext,
      command.thread,
    );
    // Choosing Claude artifacts turns on the runtime's telemetry, so only
    // the change command, which a paired device cannot send with it, may
    // make that choice; a create carrying it would skip that refusal.
    if (command.thread.browserTaskProfile !== undefined) {
      throw this.#failure(
        "unauthorized",
        "Choose a default Browser profile from this thread after creating it.",
      );
    }
    if (command.thread.documentDelivery === "native-artifacts") {
      throw this.#failure(
        "unauthorized",
        "New threads start with Octant artifacts. You can choose Claude artifacts afterwards.",
      );
    }
    if (this.#persistence.readThreadWithCheckout(command.thread.id) !== undefined) {
      throw this.#failure("conflict", THREAD_RESPONSE_MESSAGES.alreadyExists);
    }
    this.#requireHelperModel({
      authenticatedWindowId,
      executionContext,
      choice: command.thread.helperModel,
    });
    // The coordinator role and its switches are a person's later choice,
    // and a worker's lineage is the host's record; a new thread's own
    // record carries none of them.
    if (
      command.thread.coordinator !== undefined ||
      command.thread.coordinatorThreadId !== undefined ||
      command.thread.coordinatorMode !== undefined ||
      command.thread.coordinatorChoice !== undefined ||
      command.thread.coordinatorFlow !== undefined ||
      command.thread.coordinatorAfter !== undefined ||
      command.thread.coordinatorBounds !== undefined ||
      command.thread.coordinatorDoneWhen !== undefined ||
      command.thread.coordinatorWorkerLevel !== undefined ||
      command.thread.coordinatorChoices !== undefined ||
      command.thread.coordinatorScope !== undefined ||
      command.thread.coordinatorDirection !== undefined ||
      command.thread.messageWake !== undefined ||
      command.thread.coordinatorWakeOff !== undefined ||
      command.thread.snooze?.checkWaitGeneration !== undefined ||
      // Only the host's own move writes this reason, which the transcript shows as Octant's.
      command.thread.providerHandoff?.continuedOnFallback !== undefined
    ) {
      throw this.#failure(
        "unauthorized",
        "A new thread starts without a coordinator role or wake switches.",
      );
    }
    this.#assertThreadIdFree(command.thread.id);
    this.#refuseWhileHarnessOff(command.thread.providerInstanceId);
    const inheritedMark =
      this.#requireForkOrigin(
        command.thread.projectId,
        command.thread.id,
        command.thread.forkedFrom,
      ) ?? executionContext?.inheritedMark;
    if (Object.keys(command.thread.modelOptionValues ?? {}).length > 0) {
      await this.#requireProviderModel(
        command.thread.providerInstanceId,
        command.thread.modelId,
        command.thread.modelOptionValues,
      );
    }
    const preparedIssueContexts = await this.#requireCreateIssueContexts(
      command,
      command.thread.projectId,
    );
    const terminalSession = await this.#requireTerminalSession(
      command.terminalSession,
      command.thread.projectId,
      inheritedMark,
    );
    let prepared;
    try {
      prepared = await this.#checkouts.observe(authenticatedWindowId, command.thread.projectId);
    } catch (error) {
      throw this.#failure(
        "unavailable",
        error instanceof Error && error.message !== ""
          ? error.message
          : "The bound repository is unavailable.",
      );
    }
    const checkout = this.#persistence.readCodeCheckout(command.thread.checkoutId);
    if (
      checkout === undefined ||
      checkout.repositoryId !== command.thread.repositoryId ||
      checkout.availability !== "available" ||
      command.thread.version !== 1 ||
      prepared.bindingRevisionId !== command.thread.bindingRevisionId ||
      prepared.checkout.id !== command.thread.checkoutId ||
      !sameAvailableCheckout(checkout, prepared.checkout)
    ) {
      throw this.#failure("stale", "The thread’s checkout changed. Prepare it again.");
    }
    if (command.thread.linkedCheckouts !== undefined) {
      const preparedById = new Map(
        (prepared.linkedCheckouts ?? []).map((entry) => [String(entry.checkout.id), entry]),
      );
      const seenLinked = new Set<string>();
      for (const linked of command.thread.linkedCheckouts) {
        const key = String(linked.checkoutId);
        if (seenLinked.has(key) || key === String(command.thread.checkoutId)) {
          throw this.#failure("invalid", "This thread lists the same checkout twice.");
        }
        seenLinked.add(key);
        const expected = preparedById.get(key);
        const persistedLinked = this.#persistence.readCodeCheckout(linked.checkoutId);
        if (
          expected === undefined ||
          expected.label !== linked.label ||
          String(expected.checkout.repositoryId) !== String(linked.repositoryId) ||
          persistedLinked === undefined ||
          !sameAvailableCheckout(persistedLinked, expected.checkout)
        ) {
          throw this.#failure("stale", "The linked checkouts changed. Prepare them again.");
        }
      }
    }
    // The profile narrows the posture before any gate reads it; every check
    // below, and the thread that is journaled, sees the narrowed value.
    const profiled = this.#profiledAuthority({
      profileId: command.thread.profileId,
      projectId: command.thread.projectId,
      threadId: command.thread.id,
      modelId: command.thread.modelId,
      requestedExecutionPolicy: command.thread.executionPolicy,
      requestedPermissionPersistence: command.thread.permissionPersistence,
    });
    // The command's own list of offered connectors is never taken: the
    // thread starts with the marks as the host holds them.
    const thread = this.#withOfferedAtCreation(
      this.#withGuardrailStamp(
        this.#withDefaultFullAccessSandbox({
          ...this.#threadWithProfiledAuthority(command.thread, profiled),
          ...workerLineage(executionContext),
        }),
      ),
    );
    // The per-run flag is the person's own, typed on `octant agent` here:
    // a routine never carries it, and it starts a thread at Full access
    // only, which a profile narrowing the level would contradict.
    if (command.thread.fullAccessRunFlag === true) {
      if (isRoutineHostScope(authenticatedWindowId))
        throw this.#failure(
          "unauthorized",
          "Only the person starts a thread with the per-run Full access flag.",
        );
      if (thread.executionPolicy !== "full-access")
        throw this.#failure(
          "invalid",
          "The per-run Full access flag starts a thread at Full access only.",
        );
      // The flag is a lift Octant made; Strict refuses it, read as the
      // new thread would resolve it before anything is journaled.
      const project = this.#persistence.readProject?.(thread.projectId);
      if (
        resolveStrict({
          thread: command.thread,
          project: project?.type === THREAD_ROUTE.checkout ? project : undefined,
          settings: this.#persistence.readCheckoutSettings()?.settings,
        })
      )
        throw this.#failure("invalid", STRICT_REFUSES_FULL_ACCESS_RUN_FLAG);
    }
    if (
      this.#isProviderModelAllowed?.({
        projectId: thread.projectId,
        providerInstanceId: thread.providerInstanceId,
        modelId: thread.modelId,
      }) === false
    ) {
      throw this.#failure(
        "unauthorized",
        "This provider or model is not allowed by this Project's provider policy.",
      );
    }
    if (
      (thread.workingFolderId !== undefined || thread.workingDirectory !== undefined) &&
      (await this.#workingDirectories.resolve(
        authenticatedWindowId,
        thread,
        checkout,
        thread.workingDirectory ?? decodeThreadWorkingDirectory("."),
      )) === undefined
    )
      throw this.#failure("invalid", "The selected working folder is unavailable.");
    if (thread.executionPolicy === "full-access" && thread.fullAccessSandbox === true) {
      const provider = this.#persistence.readProviderInstance?.(thread.providerInstanceId);
      if (provider === undefined || !fullAccessSandboxSupported(provider.driverKind))
        throw this.#failure("unsupported", "This provider cannot keep the sandbox at Full access.");
    }
    checkScratch?.();
    // An approved worker takes the same last looks here as one in a worktree of
    // its own: before anything is made, and again as the thread is recorded.
    const requireWanted = () => {
      const refusal = executionContext?.creationRefusal?.();
      if (refusal !== undefined) throw this.#failure("unauthorized", refusal);
    };
    requireWanted();
    executionContext?.onCreationBoundary?.();
    if (openingConversation) {
      const { projectId } = thread;
      const project = this.#persistence.readProject?.(projectId);
      if (project?.lifecycle !== "active")
        throw this.#failure("unavailable", "The Project is unavailable.");
      const journal = this.#persistence.journal;
      if (journal.transaction === undefined)
        throw this.#failure("unavailable", "The Project conversation needs transactional storage.");
      const conversation = journal.transaction(() => {
        const winner = this.#boundConversation(projectId);
        if (winner !== undefined) return winner;
        const owned = decodeThreadWithCheckout({ ...thread, coordinator: true });
        this.#append(
          "code-project-conversation",
          projectId,
          0,
          "checkout.project-conversation-bound@1",
          { projectId, threadId: owned.id },
          "system",
        );
        this.#append(
          "thread.checkout",
          owned.id,
          0,
          "thread.created@1",
          { kind: "thread-created", thread: owned },
          actor,
        );
        return owned;
      });
      return {
        kind: "project-conversation-opened",
        thread: this.#sessionAuthority.effectiveThread(authenticatedWindowId, conversation),
      };
    }
    this.#journalNewThread(
      thread.id,
      inheritedMark ?? terminalSession?.mark,
      () => {
        requireWanted();
        // A routine's run is never the person, on the checkout as on a
        // worktree: its thread is journaled as the host's.
        this.#append(
          "thread.checkout",
          thread.id,
          0,
          "thread.created@1",
          {
            kind: "thread-created",
            thread,
          },
          isRoutineHostScope(authenticatedWindowId) ? "system" : actor,
        );
        if (terminalSession !== undefined) {
          this.#terminalSessions?.journalImported(String(thread.id), terminalSession, actor);
        }
      },
      thread.forkedFrom,
    );
    this.#bindCreateIssueContexts(String(thread.id), preparedIssueContexts, command);
    return { kind: "thread-created", thread };
  }

  async #moveThreadAccount(
    authenticatedWindowId: WindowId,
    current: ThreadWithCheckout,
    command: CommandOf<typeof THREAD_COMMAND.checkout.moveAccount>,
    signal: AbortSignal | undefined,
    executionContext: CheckoutThreadServiceExecutionContext | undefined,
  ): Promise<CheckoutThreadCommandResult> {
    const actor = executionContext?.actor;
    const decision = decideProviderAccountMove({
      actor: this.#personActor(authenticatedWindowId, actor),
      turnRunning: boardRuntimeActivityFromWorks(
        this.#persistence.readCheckoutRuntimeWorks(current.id),
      ).executing,
      modelPoolOn: false,
      from: this.#persistence.readProviderInstance?.(current.providerInstanceId),
      to: this.#persistence.readProviderInstance?.(command.providerInstanceId),
    });
    if (decision.kind === "refused") {
      throw this.#failure(
        decision.reason === "unattended" ? "unauthorized" : "unavailable",
        decision.message,
      );
    }
    // The move is the ordinary provider change with the model kept, so
    // the next turn carries the same disclosed handoff.
    return await this.execute(
      authenticatedWindowId,
      {
        kind: THREAD_COMMAND.checkout.changeProvider,
        threadId: current.id,
        expectedVersion: command.expectedVersion,
        providerInstanceId: command.providerInstanceId,
        modelId: current.modelId,
      },
      signal,
      executionContext,
    );
  }

  #setUsageLimitHandoff(
    authenticatedWindowId: WindowId,
    current: ThreadWithCheckout,
    command: CommandOf<typeof THREAD_COMMAND.checkout.setUsageLimitHandoff>,
    actor: EventActor | undefined,
  ): CheckoutThreadCommandResult {
    const target = command.providerInstanceId;
    const decision = decideUsageLimitHandoffSetting({
      actor: this.#personActor(authenticatedWindowId, actor),
      modelPoolOn: false,
      from: this.#persistence.readProviderInstance?.(current.providerInstanceId),
      to: target === undefined ? "off" : this.#persistence.readProviderInstance?.(target),
      namedByHandoff:
        target !== undefined &&
        current.usageLimitHandoff !== undefined &&
        String(current.usageLimitHandoff.providerInstanceId) === String(target),
      ...(command.continuesTurn === undefined ? {} : { continuesTurn: command.continuesTurn }),
      targetRefusesUnattendedRuns:
        target === undefined
          ? undefined
          : personalSignInRefusals(this.#persistence.readProviderInstance?.(target))
              ?.refusesUnattendedRuns,
    });
    if (decision.kind === "refused") {
      throw this.#failure(
        decision.reason === "unattended" ? "unauthorized" : "unavailable",
        decision.message,
      );
    }
    const next = decodeThreadWithCheckout({
      ...withUsageLimitHandoff(current, target, command.continuesTurn),
      version: command.expectedVersion + 1,
      updatedAt: decodeTimestamp(this.#clock()),
    });
    this.#append(
      "thread.checkout",
      current.id,
      command.expectedVersion,
      "thread.updated@1",
      { kind: "thread-updated", thread: next },
      actor,
    );
    return {
      kind: "thread-updated",
      thread: this.#sessionAuthority.effectiveThread(authenticatedWindowId, next),
    };
  }

  #setRestartContinuation(
    authenticatedWindowId: WindowId,
    current: ThreadWithCheckout,
    command: CommandOf<typeof THREAD_COMMAND.checkout.setRestartContinuation>,
  ): CheckoutThreadCommandResult {
    const updatedAt = decodeTimestamp(this.#clock());
    const off = !command.continueAfterRestart;
    if ((current.restartContinuationOff === true) === off) {
      return {
        kind: "thread-updated",
        thread: this.#sessionAuthority.effectiveThread(authenticatedWindowId, current),
      };
    }
    const { restartContinuationOff: _off, ...rest } = current;
    const next = decodeThreadWithCheckout({
      ...rest,
      ...(off ? { restartContinuationOff: true } : {}),
      version: command.expectedVersion + 1,
      updatedAt,
    });
    this.#inUnit(() => {
      this.#append("thread.checkout", current.id, command.expectedVersion, "thread.updated@1", {
        kind: "thread-updated",
        thread: next,
      });
    });
    return {
      kind: "thread-updated",
      thread: this.#sessionAuthority.effectiveThread(authenticatedWindowId, next),
    };
  }

  /** The model this thread's agents run on: the person's choice, kept on the thread. */
  #setHelperModel(
    authenticatedWindowId: WindowId,
    current: ThreadWithCheckout,
    command: CommandOf<typeof THREAD_COMMAND.checkout.setHelperModel>,
    executionContext: CheckoutThreadServiceExecutionContext | undefined,
  ): CheckoutThreadCommandResult {
    this.#requireHelperModel({
      authenticatedWindowId,
      executionContext,
      thread: current,
      choice: command.helperModel,
      changes: true,
    });
    if (sameThreadHelperModel(current.helperModel, command.helperModel)) {
      return {
        kind: "thread-updated",
        thread: this.#sessionAuthority.effectiveThread(authenticatedWindowId, current),
      };
    }
    const { helperModel: _helperModel, ...rest } = current;
    const next = decodeThreadWithCheckout({
      ...rest,
      ...(command.helperModel === undefined ? {} : { helperModel: command.helperModel }),
      version: command.expectedVersion + 1,
      updatedAt: decodeTimestamp(this.#clock()),
    });
    this.#inUnit(() => {
      this.#append(
        "thread.checkout",
        current.id,
        command.expectedVersion,
        "thread.updated@1",
        { kind: "thread-updated", thread: next },
        executionContext?.actor,
      );
    });
    return {
      kind: "thread-updated",
      thread: this.#sessionAuthority.effectiveThread(authenticatedWindowId, next),
    };
  }

  #scheduleUsageResume(
    current: ThreadWithCheckout,
    command: CommandOf<typeof THREAD_COMMAND.checkout.scheduleUsageResume>,
    executionContext: CheckoutThreadServiceExecutionContext | undefined,
  ): CheckoutThreadCommandResult {
    const updatedAt = decodeTimestamp(this.#clock());
    const actor = executionContext?.actor;
    if (current.lifecycle !== "active") {
      throw this.#failure("invalid", "Only an active thread can resume at reset.");
    }
    const workflow = this.#workflowOwnerOfOperation?.({
      threadId: String(current.id),
      operationId: String(command.operationId),
    });
    if (workflow !== undefined) {
      throw this.#failure(
        "unauthorized",
        `This turn belongs to the workflow run "${workflow}". Continue it from the run.`,
      );
    }
    const providerTurn = this.#persistence
      .readCheckoutRuntimeWorks(current.id)
      .filter(({ work }) => work.kind === "provider-turn")
      .at(-1);
    if (
      providerTurn === undefined ||
      String(providerTurn.work.id) !== String(command.operationId)
    ) {
      throw this.#failure(
        "invalid",
        "Only the thread's latest stopped provider turn can resume at reset.",
      );
    }
    const stopped = readCodeProviderTurnRecordedState(
      this.#persistence.journal,
      command.operationId,
    );
    if (
      stopped === undefined ||
      stopped.state !== "waiting" ||
      stopped.failure?.usageLimit === undefined
    ) {
      throw this.#failure("invalid", "The provider turn is not waiting on a usage limit.");
    }
    if (stopped.failure.usageLimit.resetsAt === undefined) {
      throw this.#failure("invalid", "The provider did not disclose when the limit resets.");
    }
    if (stopped.evidence === undefined) {
      throw this.#failure("invalid", "The turn preserved no provider resume state.");
    }
    const record: UsageResumeRecord = {
      threadId: String(current.id),
      turnId: String(command.operationId),
      providerInstanceId: current.providerInstanceId,
      usageLimit: stopped.failure.usageLimit,
      resetsAt: stopped.failure.usageLimit.resetsAt,
      scheduledAt: updatedAt,
      ...(executionContext?.usageResumeOrigin === undefined
        ? {}
        : { origin: executionContext.usageResumeOrigin }),
    };
    const next = decodeThreadWithCheckout({
      ...current,
      usageResume: { record, status: "scheduled" },
      version: command.expectedVersion + 2,
      updatedAt,
    });
    this.#appendBoth(
      "thread.checkout",
      current.id,
      command.expectedVersion,
      [
        [USAGE_RESUME_SCHEDULED, { resume: record }],
        ["thread.updated@1", { kind: "thread-updated", thread: next }],
      ],
      actor,
    );
    return { kind: "thread-updated", thread: next };
  }

  #cancelUsageResume(
    current: ThreadWithCheckout,
    command: CommandOf<typeof THREAD_COMMAND.checkout.cancelUsageResume>,
    actor: EventActor | undefined,
  ): CheckoutThreadCommandResult {
    const updatedAt = decodeTimestamp(this.#clock());
    const scheduled = current.usageResume;
    if (scheduled === undefined || scheduled.status !== "scheduled") {
      throw this.#failure("invalid", "The thread has no scheduled resume to cancel.");
    }
    // The cancel event already deleted the resume row; the emitted thread
    // must not keep reporting the opt-in it just withdrew.
    const { usageResume: _withdrawn, ...withdrawnThread } = current;
    const next = decodeThreadWithCheckout({
      ...withdrawnThread,
      version: command.expectedVersion + 2,
      updatedAt,
    });
    this.#appendBoth(
      "thread.checkout",
      current.id,
      command.expectedVersion,
      [
        [USAGE_RESUME_CANCELLED, { resume: scheduled.record }],
        ["thread.updated@1", { kind: "thread-updated", thread: next }],
      ],
      actor,
    );
    return { kind: "thread-updated", thread: next };
  }

  async #rebindCheckout(
    authenticatedWindowId: WindowId,
    current: ThreadWithCheckout,
    command: CommandOf<typeof THREAD_COMMAND.checkout.rebindCheckout>,
    actor: EventActor | undefined,
  ): Promise<CheckoutThreadCommandResult> {
    const updatedAt = decodeTimestamp(this.#clock());
    // Recovery from a superseded checkout. The thread's id was derived from
    // the binding revision it was created against, so once the Project is
    // rebound the recovery loop can only ever call it unavailable. This is
    // the way back out, and one must always exist: explicit, journaled,
    // and never inferred from a filesystem root that happens to match.
    const bound = this.#persistence.readCodeCheckout(current.checkoutId);
    if (bound?.kind === "managed-worktree" || this.#isExternalLinkedWorktree(current, bound)) {
      return this.#rebindRefused(current.id, "managed-worktree");
    }
    const prepared = await this.#observeOwnCheckout(authenticatedWindowId, current);
    if (prepared === undefined) {
      return this.#rebindRefused(current.id, "checkout-unavailable");
    }
    if (String(prepared.checkout.id) === String(current.checkoutId)) {
      if (bound === undefined || bound.availability === "available") {
        return this.#rebindRefused(current.id, "already-bound");
      }
      return {
        kind: "thread-checkout-rebind",
        threadId: current.id,
        outcome: {
          status: "rebound",
          thread: this.#sessionAuthority.effectiveThread(authenticatedWindowId, current),
          checkout: prepared.checkout,
        },
      };
    }
    this.#recordCheckoutIfChanged(prepared.checkout);
    const rebound = decodeThreadWithCheckout({
      ...withoutCheckSnooze(current),
      bindingRevisionId: prepared.bindingRevisionId,
      repositoryId: prepared.checkout.repositoryId,
      checkoutId: prepared.checkout.id,
      version: command.expectedVersion + 1,
      updatedAt,
    });
    this.#append(
      "thread.checkout",
      current.id,
      command.expectedVersion,
      "thread.updated@1",
      {
        kind: "thread-updated",
        thread: rebound,
      },
      actor,
    );
    // Recovery discards, never revalidates. A session grant of Full
    // access was minted against the checkout the thread just left, so it
    // does not carry onto the new one; the thread returns to its persisted
    // posture and the user re-grants if they still want it. Discard the
    // grant in every window that holds it, not only the acting window —
    // recovery invalidates every capability minted under the old checkout.
    this.#sessionAuthority.revokeThreadEverywhere(current.id);
    this.#onThreadCheckoutLeft?.({ threadId: current.id, checkoutId: current.checkoutId });
    return {
      kind: "thread-checkout-rebind",
      threadId: current.id,
      outcome: {
        status: "rebound",
        thread: this.#sessionAuthority.effectiveThread(authenticatedWindowId, rebound),
        checkout: prepared.checkout,
      },
    };
  }

  #updateCoordinator(
    authenticatedWindowId: WindowId,
    current: ThreadWithCheckout,
    command: CoordinatorEdit,
    actor: EventActor | undefined,
  ): CheckoutThreadCommandResult {
    const updatedAt = decodeTimestamp(this.#clock());
    const change: CoordinatorChange | undefined =
      command.kind === THREAD_COMMAND.checkout.setCoordinatorScope
        ? { kind: "scope", places: command.places }
        : command.kind === THREAD_COMMAND.checkout.setCoordinator &&
            !command.coordinator &&
            current.coordinator === true &&
            this.#coordinatorChangePlan !== undefined
          ? { kind: "stop" }
          : undefined;
    const plan =
      change === undefined
        ? undefined
        : this.#planCoordinatorChange(authenticatedWindowId, current, change);
    // A save acts only on what the person saw. A Stop from a client that shows
    // no preview works as it always did.
    const seen = "previewDigest" in command ? command.previewDigest : undefined;
    if (
      plan !== undefined &&
      seen !== plan.preview.digest &&
      (seen !== undefined || (change?.kind === "scope" && plan.preview.effects.length > 0))
    ) {
      throw this.#failure("stale", "What this change affects is different now. Review it again.");
    }
    const next = this.#coordinatorSwitches(current, command, updatedAt, plan?.scope);
    // Setting the role to what it already is changes nothing: appending
    // the unchanged record at the next version would disagree with its
    // own version and fail in the projection.
    if (next === current) {
      return {
        kind: "thread-updated",
        thread: this.#sessionAuthority.effectiveThread(authenticatedWindowId, current),
      };
    }
    this.#inUnit(() => {
      this.#appendEnding(current, next, actor, !isRoutineHostScope(authenticatedWindowId));
      plan?.apply(actor);
      if (
        next.coordinatorDoneWhen !== undefined &&
        next.coordinatorDoneWhen !== current.coordinatorDoneWhen
      ) {
        this.#recordScopedAct?.({
          threadId: String(current.id),
          work: { subject: "done-when", id: coordinatorDoneWhenKey(next.coordinatorDoneWhen) },
          windowId: authenticatedWindowId,
          named: undefined,
        });
      }
    });
    return {
      kind: "thread-updated",
      thread: this.#sessionAuthority.effectiveThread(authenticatedWindowId, next),
    };
  }

  #planCoordinatorChange(
    authenticatedWindowId: WindowId,
    current: ThreadWithCheckout,
    change: CoordinatorChange,
  ): Extract<CoordinatorChangePlan, { readonly status: "ready" }> {
    if (current.coordinator !== true) {
      throw this.#failure("invalid", "This thread is not a coordinator.");
    }
    if (change.kind === "scope") {
      const unavailable = coordinatorChoicesUnavailable({
        coordinator: true,
        projectConversation:
          projectConversationId(this.#persistence.journal, current.projectId) === current.id,
        designatedPlanner: this.#isDesignatedPlanner(current),
      });
      if (unavailable !== undefined) {
        throw this.#failure("invalid", "This coordinator stays with its own Project.");
      }
    }
    const plan = this.#coordinatorChangePlan?.(authenticatedWindowId, current, change);
    if (plan === undefined) {
      throw this.#failure("unavailable", "Coordinators cannot be changed on this host.");
    }
    if (plan.status === "refused") throw this.#failure("invalid", plan.message);
    return plan;
  }

  /** The coordinator a Coordinate names, at work and on record as one a person made. */
  #requireDirectingThread(thread: ThreadWithCheckout): void {
    if (thread.coordinator !== true) {
      throw this.#failure("invalid", "This thread is not a coordinator.");
    }
    if (!mayDirectThreads(thread)) {
      throw this.#failure(
        "invalid",
        "This coordinator is archived or marked Done, so it takes on no threads.",
      );
    }
  }

  /** Wake automatically covers both directions, so the coordinator's own switch must be on. */
  #requireWakeGrant(coordinator: ThreadWithCheckout | undefined): void {
    if (coordinator?.messageWake === true) return;
    throw this.#failure(
      "invalid",
      "This coordinator does not wake when a message arrives. Turn that on for it first.",
    );
  }

  #directionRefusal(
    coordinator: ThreadWithCheckout,
    thread: ThreadWithCheckout | undefined,
  ): CoordinatorDirectionRefusal | undefined {
    if (thread === undefined) return "unavailable";
    if (this.#coordinatorDirectionRefusal === undefined) {
      throw this.#failure("unavailable", "Threads cannot be coordinated on this host.");
    }
    return this.#coordinatorDirectionRefusal(coordinator, thread);
  }

  /** What Coordinate would do for each thread. A thread the window cannot read says only that. */
  async #previewDirection(
    authenticatedWindowId: WindowId,
    current: ThreadWithCheckout,
    threadIds: ReadonlyArray<ThreadId>,
  ): Promise<CoordinatorDirectionPreviewed> {
    this.#requireDirectingThread(current);
    const threads: Array<CoordinatorDirectionPreviewed["threads"][number]> = [];
    for (const threadId of threadIds) {
      const thread = this.#persistence.readThreadWithCheckout(threadId);
      const readable =
        thread !== undefined &&
        (await this.#access.canAccessProject(authenticatedWindowId, thread.projectId));
      const reason = readable ? this.#directionRefusal(current, thread) : "unavailable";
      if (reason !== undefined || thread === undefined) {
        threads.push({ status: "refused", threadId, reason: reason ?? "unavailable" });
        continue;
      }
      const { executing, awaitingInput } = this.threadActivity(threadId);
      threads.push({
        status: "eligible",
        threadId,
        version: thread.version,
        state: awaitingInput ? "waiting-for-person" : executing ? "working" : "idle",
      });
    }
    return {
      kind: "thread-direction-previewed",
      version: current.version,
      wake: current.messageWake === true ? "available" : "switched-off",
      threads,
    };
  }

  /**
   * Puts threads under a coordinator, all or none. Each is read and judged
   * again here, and nothing runs between that and the save. An Undo of Hand
   * back comes this way too, so it gets a new direction and the same checks.
   */
  #directThreads(
    authenticatedWindowId: WindowId,
    command: CommandOf<typeof THREAD_COMMAND.checkout.directThreads>,
    actor: EventActor | undefined,
  ): CheckoutThreadCommandResult {
    // Read again after the caller's awaits: a Stop, an archive or a change of
    // the scope that landed meanwhile is what the person has not seen.
    const current = this.#persistence.readThreadWithCheckout(command.threadId);
    if (current === undefined || current.version !== command.expectedVersion) {
      throw this.#failure("stale", "This coordinator changed. Review the threads again.");
    }
    this.#requireDirectingThread(current);
    if (command.wake) this.#requireWakeGrant(current);
    const updatedAt = decodeTimestamp(this.#clock());
    const changed: Array<ThreadId> = [];
    const reviewed = command.threads.flatMap(({ threadId, expectedVersion }) => {
      const thread = this.#persistence.readThreadWithCheckout(threadId);
      if (
        thread !== undefined &&
        thread.version === expectedVersion &&
        this.#directionRefusal(current, thread) === undefined
      )
        return [thread];
      changed.push(threadId);
      return [];
    });
    if (changed.length > 0) {
      throw this.#failure(
        "stale",
        changed.length === 1
          ? "One of these threads changed. Review them again."
          : `${String(changed.length)} of these threads changed. Review them again.`,
        changed,
      );
    }
    const directed = reviewed.map((thread) =>
      threadWithRoleChanges(
        thread,
        {
          coordinatorDirection: {
            directionId: decodeAggregateId(this.#uuid()),
            coordinatorThreadId: current.id,
            since: updatedAt,
            ...(command.wake ? { wake: true as const } : {}),
          },
        },
        { version: thread.version + 1, updatedAt },
      ),
    );
    this.#inUnit(() => {
      for (const thread of directed) {
        this.#append(
          "thread.checkout",
          thread.id,
          thread.version - 1,
          "thread.updated@1",
          { kind: "thread-updated", thread },
          actor,
        );
      }
    });
    return {
      kind: "threads-directed",
      threads: directed.map((thread) =>
        this.#sessionAuthority.effectiveThread(authenticatedWindowId, thread),
      ),
    };
  }

  /** Ends the direction and its wake with it. What the thread runs now goes on. */
  #handBack(
    authenticatedWindowId: WindowId,
    current: ThreadWithCheckout,
    command: CommandOf<typeof THREAD_COMMAND.checkout.handBack>,
    actor: EventActor | undefined,
  ): CheckoutThreadCommandResult {
    if (current.coordinatorDirection === undefined) {
      throw this.#failure("invalid", "No coordinator directs this thread.");
    }
    const next = threadWithRoleChanges(
      current,
      { coordinatorDirection: undefined },
      { version: command.expectedVersion + 1, updatedAt: decodeTimestamp(this.#clock()) },
    );
    this.#append(
      "thread.checkout",
      current.id,
      command.expectedVersion,
      "thread.updated@1",
      { kind: "thread-updated", thread: next },
      actor,
    );
    return {
      kind: "thread-updated",
      thread: this.#sessionAuthority.effectiveThread(authenticatedWindowId, next),
    };
  }

  /**
   * Saves a thread's record. A coordinator that ends with it, by Stop, Archive,
   * Done or a move, releases the threads it directs in the same write. Only the
   * person says who directs a thread, so an ending that is not their own act is
   * refused while it directs one, also when they approved an agent's.
   */
  #appendEnding(
    before: ThreadWithCheckout,
    after: ThreadWithCheckout,
    actor: "local-user" | "system" | EventActor = "local-user",
    /** False when an agent, a routine or the host acts. */
    personActs = true,
  ): void {
    this.#inUnit(() => {
      if (endsDirection(before, after)) {
        const byPerson =
          personActs &&
          actor !== "system" &&
          (actor === "local-user" || (actor.kind !== "agent" && actor.kind !== "system"));
        const refusal = byPerson ? undefined : this.agentEndingRefusal(before.id);
        if (refusal !== undefined) throw this.#failure("invalid", refusal);
        this.#releaseDirected(String(before.id), actor);
      }
      this.#append(
        "thread.checkout",
        before.id,
        before.version,
        "thread.updated@1",
        { kind: "thread-updated", thread: after },
        actor,
      );
    });
  }

  /** Why nobody but the person may end this coordinator now; nothing when it directs no thread. */
  agentEndingRefusal(threadId: ThreadId): string | undefined {
    return this.#directsThreads(String(threadId))
      ? "This thread coordinates threads a person put under it. Only a person can end this coordinator. Ask them to hand those threads back first."
      : undefined;
  }

  /** Whether a person put any thread under this coordinator and has not taken it back. */
  #directsThreads(coordinatorId: string): boolean {
    return this.#persistence
      .readThreadsWithCheckout()
      .some((thread) => String(thread.coordinatorDirection?.coordinatorThreadId) === coordinatorId);
  }

  /**
   * Releases every thread a coordinator held as its record stops being one, is
   * archived or marked Done, or leaves the Project. It joins the write that
   * ended the role, so no thread is left under a coordinator that is gone.
   */
  #releaseDirected(coordinatorId: string, actor: "local-user" | "system" | EventActor): void {
    const updatedAt = decodeTimestamp(this.#clock());
    for (const thread of this.#persistence.readThreadsWithCheckout()) {
      if (String(thread.coordinatorDirection?.coordinatorThreadId) !== coordinatorId) continue;
      this.#append(
        "thread.checkout",
        thread.id,
        thread.version,
        "thread.updated@1",
        {
          kind: "thread-updated",
          thread: threadWithRoleChanges(
            thread,
            { coordinatorDirection: undefined },
            { version: thread.version + 1, updatedAt },
          ),
        },
        actor,
      );
    }
  }

  /** Whether the coordinator a person put this thread under still directs it. */
  #isDirected(thread: ThreadWithCheckout): boolean {
    return this.#standingDirector(thread) !== undefined;
  }

  #standingDirector(thread: ThreadWithCheckout): ThreadWithCheckout | undefined {
    return standingDirector(thread, (threadId) =>
      this.#persistence.readThreadWithCheckout(decodeThreadId(threadId)),
    );
  }

  /**
   * Host-only: rolls back a managed creation of this thread that crashed or
   * failed partway and never bound the thread, so the thread can be created
   * again under the same id. Never a command and never on RPC. A creation
   * still under way in this process answers `read-failed`, so the caller
   * waits for it to finish instead of racing its own rollback.
   */
  async recoverUnboundCreation(threadId: string): Promise<CodeUnboundCreationRecovery> {
    if (this.#unboundCreationRecovery === undefined || this.#creatingThreadIds.has(threadId)) {
      return { status: "read-failed" };
    }
    return recoverUnboundCreation(this.#unboundCreationRecovery, threadId);
  }

  /**
   * A person sending a thread a message is re-engaging with it: a completed
   * thread comes back to the active list and a snoozed one wakes, the same
   * way an explicit Reopen or Wake would. Journals nothing for a thread that
   * was already in play. Decided here on the host so a renderer cannot forge
   * the neutral reset, and never on a turn the thread did not ask for.
   */
  noteProviderTurnRequested(threadId: ThreadId): void {
    this.#changeRest(threadId, withoutThreadRest);
  }

  /**
   * A side task's report is about to start a turn here. The thread is not
   * settled any more; a snooze the person set keeps holding.
   */
  noteReportAdmitted(threadId: ThreadId): void {
    this.#changeRest(threadId, restAfterReport, "system");
  }

  /** The turn a side task's report started here failed, so a person's snooze ends. */
  noteReportTurnFailed(threadId: ThreadId): void {
    this.#changeRest(threadId, (thread) => restAfterReportFailure(thread), "system");
  }

  #changeRest(
    threadId: ThreadId,
    rested: (
      thread: ThreadWithCheckout,
    ) => Omit<ThreadWithCheckout, "completedAt" | "snooze"> &
      Pick<Partial<ThreadWithCheckout>, "completedAt" | "snooze">,
    actorKind?: "system",
  ): void {
    // The person's own Complete or Snooze may land a moment before their
    // message does, so one version race is expected and re-read once; any
    // other failure propagates and refuses the turn.
    for (let attempt = 0; ; attempt += 1) {
      const current = this.#persistence.readThreadWithCheckout(threadId);
      if (current === undefined) return;
      const rest = rested(current);
      if (rest.completedAt === current.completedAt && rest.snooze === current.snooze) return;
      const next = decodeThreadWithCheckout({
        ...rest,
        version: current.version + 1,
        updatedAt: decodeTimestamp(this.#clock()),
      });
      try {
        this.#append(
          "thread.checkout",
          current.id,
          current.version,
          "thread.updated@1",
          { kind: "thread-updated", thread: next },
          actorKind,
        );
        return;
      } catch (error) {
        if (!(error instanceof ConcurrencyConflict) || attempt > 0) throw error;
      }
    }
  }

  /**
   * Journal a checkout's head the host just established itself: a branch
   * switch changes it without any observation event of its own, and thread
   * reads show the journaled head until one lands. The checkout's own
   * identity — kind, availability and, for a managed worktree, its ownership
   * receipt — is kept from the journaled record, never re-derived from the
   * Project's folder, which may point at a different checkout entirely.
   */
  noteCheckoutHead(checkoutId: CodeCheckoutId, head: CodeCheckoutIdentity["head"]): void {
    const held = this.#persistence.readCodeCheckout(checkoutId);
    if (held === undefined || held.availability !== "available") return;
    const observed = decodeCodeCheckoutIdentity({
      ...held,
      head,
      observedAt: decodeTimestamp(this.#clock()),
    });
    if (repeatsJournaledCheckout(held, observed)) return;
    this.#append(
      "code-checkout",
      observed.id,
      this.#persistence.readCodeCheckoutAggregateVersion(observed.id),
      "checkout.observed@1",
      { kind: "checkout-observed", checkout: observed },
    );
  }

  /**
   * Archive one completed thread on the host's own timer. Re-reads the thread
   * and re-decides from the authoritative record, so a thread reopened between
   * the sweep's read and this call is left alone rather than archived on stale
   * evidence. Archiving keeps everything; it only leaves the shelves.
   */
  archiveCompletedThread(
    threadId: ThreadId,
    input: CompletedThreadArchiveInput,
  ): CompletedThreadArchiveOutcome {
    const current = this.#persistence.readThreadWithCheckout(threadId);
    if (current === undefined) return { status: "skipped", reason: "not-found" };
    if (projectConversationId(this.#persistence.journal, current.projectId) === current.id) {
      return { status: "skipped", reason: "not-due" };
    }
    if (
      !completedThreadArchiveDue({
        lifecycle: current.lifecycle,
        completedAt: current.completedAt,
        afterDays: input.afterDays,
        now: input.now,
      })
    ) {
      return { status: "skipped", reason: "not-due" };
    }
    // Only the person says who directs a thread, so the timer ends no direction.
    if (current.coordinator === true && this.#directsThreads(String(current.id))) {
      return { status: "skipped", reason: "directs-threads" };
    }
    const updatedAt = decodeTimestamp(this.#clock());
    const next = decodeThreadWithCheckout(editThread(current, { kind: "archive" }, updatedAt));
    this.#appendEnding(current, next, "system");
    // The same door a person's Archive closes: no window keeps a session
    // grant on a thread that just left the lists.
    this.#sessionAuthority.revokeThreadEverywhere(current.id);
    this.#onThreadArchived?.(current.id);
    return { status: "archived" };
  }

  /**
   * Put a thread away on the host's behalf because a pull request linked to
   * it merged. Re-reads the thread and decides from the authoritative record:
   * when every merge named here is one the thread was already put away for,
   * it is left alone, so a thread a person took back out of the shelf stays
   * out until another pull request merges. A thread with a turn running or
   * waiting on the person is skipped and nothing is recorded, so the next
   * pass tries again. A thread the person already put away only records the
   * merges.
   */
  putAwayMergedThread(
    threadId: ThreadId,
    merges: ReadonlyArray<MergedPullRequest>,
    samePullRequest: (left: MergedPullRequest, right: MergedPullRequest) => boolean,
  ): MergedThreadPutAwayOutcome {
    const current = this.#persistence.readThreadWithCheckout(threadId);
    if (current === undefined) return { status: "skipped", reason: "not-found" };
    if (current.lifecycle !== "active") return { status: "skipped", reason: "not-active" };
    const recorded = current.putAwayForPullRequests ?? [];
    const unrecorded = merges.filter(
      (merge) => !recorded.some((known) => recordCoversPullRequest(known, merge, samePullRequest)),
    );
    if (unrecorded.length === 0) return { status: "skipped", reason: "already-put-away" };
    const alreadyPutAway = current.completedAt !== undefined;
    // Never keeps the thread in the list, and nothing is recorded so the
    // pull request settles it if the person lifts Never later.
    if (!alreadyPutAway && current.autoSettle === "never") {
      return { status: "skipped", reason: "never" };
    }
    const held = alreadyPutAway ? undefined : this.#holdsHostSettle(current);
    if (held !== undefined) return { status: "skipped", reason: held };
    const updatedAt = decodeTimestamp(this.#clock());
    const next = decodeThreadWithCheckout({
      ...(alreadyPutAway
        ? { ...current, ...nextThreadRevision(current, updatedAt) }
        : editThread(
            current,
            {
              kind: "settle",
              by: unrecorded.some((pullRequest) => pullRequest.outcome === undefined)
                ? "pull-request-merged"
                : "pull-request-closed",
            },
            updatedAt,
          )),
      // Merges still visible come first and are never the ones dropped at the
      // bound, so a full record does not evict a merge it would then read as
      // new on the next pass.
      putAwayForPullRequests: [
        ...merges,
        ...recorded.filter(
          (known) =>
            !merges.some((merge) => recordCoversPullRequest(known, merge, samePullRequest)),
        ),
      ]
        .slice(0, 32)
        .map((merge) => ({
          baseRepository: merge.baseRepository,
          number: merge.number,
          ...(merge.outcome === undefined ? {} : { outcome: merge.outcome }),
        })),
    });
    this.#append(
      "thread.checkout",
      current.id,
      current.version,
      "thread.updated@1",
      { kind: "thread-updated", thread: next },
      "system",
    );
    return alreadyPutAway ? { status: "recorded" } : { status: "put-away" };
  }

  /**
   * Settle a quiet thread on the host's behalf, for the inactivity rule.
   * Re-reads the thread and decides from the authoritative record, so a thread
   * the person pinned, snoozed, brought back or set to Never since the sweep
   * read its list is left alone, and so is one with a turn running or waiting
   * on the person, unfinished child work, an open follow-up, or a resume the
   * usage limit armed. A coordinator ends by its own condition, never by being
   * quiet.
   */
  settleInactiveThread(threadId: ThreadId, input: InactiveSettleInput): InactiveSettleOutcome {
    const current = this.#persistence.readThreadWithCheckout(threadId);
    if (current === undefined) return { status: "skipped", reason: "not-found" };
    if (current.coordinator === true) return { status: "skipped", reason: "coordinator" };
    if (
      !inactiveSettleDue({
        lifecycle: current.lifecycle,
        completedAt: current.completedAt,
        snooze: current.snooze,
        pinned: current.pinned === true,
        autoSettle: current.autoSettle,
        lastActivityAt: input.readLastActivityAt(),
        unsettledAt: current.unsettledAt,
        afterDays: input.afterDays,
        now: input.now,
      })
    ) {
      return { status: "skipped", reason: "not-due" };
    }
    if (current.usageResume !== undefined) return { status: "skipped", reason: "resume-armed" };
    const held = this.#holdsHostSettle(current);
    if (held !== undefined) return { status: "skipped", reason: held };
    this.#settleAsHost(current, "inactivity");
    return { status: "settled" };
  }

  /** Called synchronously after the scheduler rechecks the latest operation and its asks. */
  settleQuietRoutineThread(threadId: ThreadId, claimedAt: string): boolean {
    const current = this.#persistence.readThreadWithCheckout(threadId);
    if (
      current === undefined ||
      current.coordinator === true ||
      !maySettleQuietAutomation(current, claimedAt) ||
      this.#holdsHostSettle(current) !== undefined
    )
      return false;
    this.#settleAsHost(current, "quiet-automation");
    return true;
  }

  #settleAsHost(current: ThreadWithCheckout, settledBy: "inactivity" | "quiet-automation"): void {
    const updatedAt = decodeTimestamp(this.#clock());
    const next = decodeThreadWithCheckout(
      editThread(current, { kind: "settle", by: settledBy }, updatedAt),
    );
    this.#append(
      "thread.checkout",
      current.id,
      current.version,
      "thread.updated@1",
      { kind: "thread-updated", thread: next },
      "system",
    );
  }

  /**
   * Settling or archiving a thread cancels its queue. Work a person approved
   * and nobody declined is dropped only by a person's own act, so an agent
   * that asked nobody is refused while any waits. Starts the thread queued by
   * itself are its own to drop.
   */
  #refuseUnaskedDropOfApprovedWork(
    thread: ThreadWithCheckout,
    executionContext: CheckoutThreadServiceExecutionContext | undefined,
    act: "settle" | "archive",
  ): void {
    if (
      executionContext?.agentUnasked === true &&
      this.#queuedCoordinatorStarts?.(String(thread.id)) === "approved"
    ) {
      throw this.#failure(
        "invalid",
        `This thread has approved work waiting to start. Only a person can ${act} it.`,
      );
    }
  }

  /**
   * What keeps the host from settling a thread by itself: whatever would keep
   * it in view for anyone, a worker's unanswered request, a start queued
   * behind unfinished work, or an open follow-up suggestion.
   */
  #holdsHostSettle(
    thread: ThreadWithCheckout,
  ): "busy" | "child-work" | "follow-ups-open" | undefined {
    if (this.#moveHeld?.(thread.id)) return "busy";
    if (this.#workerRequestWait?.(String(thread.id)) !== undefined) return "busy";
    // A Project conversation that proposes work is not a marked coordinator,
    // so the inactivity rule reaches it. While approved work waits in its
    // queue it is not idle, and settling it would drop that work unasked.
    if (this.#queuedCoordinatorStarts?.(String(thread.id)) !== undefined) return "child-work";
    return (
      this.#holdsSettle(thread) ??
      (this.#openFollowUps?.(String(thread.id)) === true ? "follow-ups-open" : undefined)
    );
  }

  /**
   * What stops a person from putting the thread away or snoozing it. A turn
   * its provider would not go on with, or a usage limit stopped, still reads
   * `waiting`, but the thread says Failed or Limited and holds no question, so
   * telling the person to answer it first would leave them no way to let the
   * thread go.
   */
  #restSignals(thread: ThreadWithCheckout): {
    readonly executing: boolean;
    readonly awaitingInput: boolean;
  } {
    const works = this.#persistence.readCheckoutRuntimeWorks(thread.id);
    const { executing, awaitingInput, stoppedShort } = boardRuntimeActivityFromWorks(works);
    const ended =
      stoppedShort !== undefined && this.#recordedWait(thread, works)?.state === "waiting";
    return { executing, awaitingInput: awaitingInput && !ended };
  }

  /**
   * What keeps a thread that is done in view now, if anything. A turn's
   * runtime work alone misses two states: a live turn the work journal has not
   * caught up with, and an agent's harness approval that outlived a restart
   * which ended its turn. Either keeps the row in view, since it still needs
   * the person or is still working, and so does a side task or child run the
   * thread started that is not done.
   */
  #holdsSettle(thread: ThreadWithCheckout): "busy" | "child-work" | undefined {
    const signals = boardRuntimeActivityFromWorks(
      this.#persistence.readCheckoutRuntimeWorks(thread.id),
    );
    const decision = decideCompleteThread({
      lifecycle: thread.lifecycle,
      executing: signals.executing || this.#liveTurns?.read(String(thread.id)) !== undefined,
      awaitingInput:
        signals.awaitingInput || this.#awaitsHarnessApproval?.(String(thread.id)) === true,
      unfinishedWork: this.#unfinishedWork?.(String(thread.id)),
    });
    if (decision.status !== "refused") return undefined;
    return decision.reason === "unfinished-work" ? "child-work" : "busy";
  }

  async *subscribe(
    authenticatedWindowId: WindowId,
    threadId: ThreadId,
    afterSequence: number,
    signal?: AbortSignal,
  ): AsyncGenerator<CheckoutThreadEventFrame> {
    const view = await this.read(authenticatedWindowId, threadId);
    if (afterSequence > view.lastSequence || afterSequence > view.thread.version) {
      throw this.#failure("stale", "Thread replay requires a snapshot.");
    }
    if (afterSequence === view.thread.version && this.#waitForThreadChange === undefined) return;
    let threadCursor = afterSequence;
    while (!signal?.aborted) {
      const events = this.#persistence.journal.replayAggregate({
        aggregateType: "thread.checkout",
        aggregateId: threadId,
        afterVersion: threadCursor,
        limit: 100,
      });
      if (events.length === 0) {
        if (signal === undefined || this.#waitForThreadChange === undefined) break;
        if (!(await this.#awaitThreadChange(signal))) break;
        continue;
      }
      for (const event of events) {
        if (event.aggregateVersion !== threadCursor + 1) {
          throw this.#failure("stale", "Thread replay requires a snapshot.");
        }
        const frame = this.#publicFrame(authenticatedWindowId, threadId, event);
        if (frame !== undefined) {
          threadCursor = event.aggregateVersion;
          yield frame;
        }
      }
      if (events.length < 100) {
        if (signal === undefined || this.#waitForThreadChange === undefined) break;
        if (!(await this.#awaitThreadChange(signal))) break;
      }
    }
  }

  async #awaitThreadChange(signal: AbortSignal): Promise<boolean> {
    if (this.#waitForThreadChange === undefined || signal.aborted) return false;
    try {
      const outcome = await this.#waitForThreadChange(signal);
      if (outcome === "closed" || outcome === "aborted") return false;
      if (outcome === "capacity") {
        await new Promise<void>((resolve) => {
          if (signal.aborted) {
            resolve();
            return;
          }
          const finish = () => {
            clearTimeout(timer);
            signal.removeEventListener("abort", finish);
            resolve();
          };
          const timer = setTimeout(finish, 250);
          timer.unref?.();
          signal.addEventListener("abort", finish, { once: true });
        });
      }
      return !signal.aborted;
    } catch {
      return false;
    }
  }

  async readContent(
    authenticatedWindowId: WindowId,
    contentId: CodeEvidenceContentId | string,
  ): Promise<{ readonly bytes: Uint8Array; readonly digest: string; readonly byteLength: number }> {
    let owner: CodeFileReference | undefined;
    for (const candidate of this.#persistence.readCodeFileReferencesByContentId(
      String(contentId),
    )) {
      if (!(await this.#access.canAccessProject(authenticatedWindowId, candidate.projectId))) {
        continue;
      }
      owner = candidate.reference;
      break;
    }
    const expected =
      owner ?? (await this.#openedContentAuthority(authenticatedWindowId, String(contentId)));
    if (expected === undefined) {
      throw this.#failure("unauthorized", "Content is unauthorized.");
    }
    try {
      const bytes = this.#content.get(String(contentId));
      const digest = createHash("sha256").update(bytes).digest("hex");
      if (bytes.byteLength !== expected.byteLength || digest !== expected.digest) {
        throw this.#failure("unavailable", "Content verification failed.");
      }
      return { bytes, digest, byteLength: bytes.byteLength };
    } catch (error) {
      if (error instanceof CheckoutThreadServiceError) throw error;
      throw this.#failure(
        error instanceof CodeContentStoreError && error.code === "not-found"
          ? "unavailable"
          : "failed",
        "Content is unavailable.",
      );
    }
  }

  async stageEvidence(
    authenticatedWindowId: WindowId,
    threadId: ThreadId,
    text: string,
  ): Promise<CodeEvidenceReference> {
    const thread = this.#persistence.readThreadWithCheckout(threadId);
    if (thread === undefined) throw this.#failure("invalid", "Thread was not found.");
    await this.#authorizeThread(authenticatedWindowId, thread);
    const bytes = Buffer.from(text, "utf8");
    if (bytes.byteLength === 0) {
      throw this.#failure("invalid", "Code evidence cannot be empty.");
    }
    try {
      return (
        this.#evidence?.put(text, { sentFor: thread.id }) ??
        decodeCodeEvidenceReference(this.#content.put(bytes))
      );
    } catch (error) {
      throw this.#failure(
        error instanceof CodeContentStoreError && error.code === "capacity"
          ? "unavailable"
          : "failed",
        "Evidence could not be staged.",
      );
    }
  }

  /**
   * Accept one image for a thread's next turn.
   *
   * Authority is the thread's own: whoever may send this thread a turn may
   * attach a picture to it. Nothing the renderer claims about the bytes is
   * kept — the store re-derives the name, size, and digest the journal will
   * later record from what it actually wrote.
   */
  async stageAttachment(
    authenticatedWindowId: WindowId,
    input: {
      readonly threadId: ThreadId;
      readonly attachmentId: CheckoutAttachmentId;
      readonly displayName: string;
      readonly mediaType: CheckoutAttachmentMediaType;
      readonly bytes: Uint8Array;
      readonly signal?: AbortSignal;
    },
  ): Promise<CheckoutAttachmentReference> {
    const attachments = await this.#authorizeAttachment(authenticatedWindowId, input.threadId);
    try {
      return await attachments.stage(input);
    } catch (error) {
      throw this.#failure(
        error instanceof CheckoutAttachmentTooLarge || error instanceof CheckoutAttachmentInvalid
          ? "invalid"
          : "failed",
        error instanceof CheckoutAttachmentTooLarge || error instanceof CheckoutAttachmentInvalid
          ? error.message
          : "Attachment could not be staged.",
      );
    }
  }

  /**
   * Read one attached image back, verified against the size and digest the
   * journal recorded for it rather than trusted for being on disk.
   */
  async readAttachment(
    authenticatedWindowId: WindowId,
    threadId: ThreadId,
    input: {
      readonly attachmentId: CheckoutAttachmentId;
      readonly byteLength: number;
      readonly digest: string;
    },
  ): Promise<Uint8Array> {
    const attachments = await this.#authorizeAttachment(authenticatedWindowId, threadId);
    try {
      return await attachments.read(threadId, input);
    } catch {
      throw this.#failure("unavailable", "Attachment is unavailable.");
    }
  }

  async discardAttachment(
    authenticatedWindowId: WindowId,
    threadId: ThreadId,
    attachmentId: CheckoutAttachmentId,
  ): Promise<void> {
    const attachments = await this.#authorizeAttachment(authenticatedWindowId, threadId);
    try {
      await attachments.discard(threadId, attachmentId);
    } catch {
      throw this.#failure("failed", "Attachment could not be discarded.");
    }
  }

  async #authorizeAttachment(
    authenticatedWindowId: WindowId,
    threadId: ThreadId,
  ): Promise<CheckoutAttachmentStore> {
    const thread = this.#persistence.readThreadWithCheckout(threadId);
    if (thread === undefined) throw this.#failure("invalid", "Thread was not found.");
    await this.#authorizeThread(authenticatedWindowId, thread);
    const attachments = this.#attachments;
    if (attachments === undefined) {
      throw this.#failure("unavailable", "Attachments are unavailable.");
    }
    return attachments;
  }

  /**
   * The expectation for content staged by `openFile`, granted only when the
   * requesting window may access the owning thread's Project. Opened content
   * is process-local, so this is the read-side counterpart of the persisted
   * file-reference ownership check above it.
   */
  async #openedContentAuthority(
    authenticatedWindowId: WindowId,
    contentId: string,
  ): Promise<CodeContentReference | undefined> {
    const record = this.#openedFiles.get(contentId);
    if (record === undefined) return undefined;
    const thread = this.#persistence.readThreadWithCheckout(record.threadId);
    if (thread === undefined) return undefined;
    const allowed = await this.#access.canAccessProject(authenticatedWindowId, thread.projectId);
    return allowed ? record.content : undefined;
  }

  /** Reads local Git history under the same checkout authority as files. */
  async readGitHistory(
    windowId: WindowId,
    input: GitHistoryQuery,
    signal?: AbortSignal,
  ): Promise<GitHistoryResult> {
    const query = decodeGitHistoryQuery(input);
    const authorized = await this.#authorizeCheckoutRead(
      windowId,
      query.threadId,
      query.checkoutId,
      "Git history is unauthorized.",
    );
    if (authorized.checkout.kind === "remote-root") {
      return this.#readServerGitHistory(windowId, query, authorized, signal);
    }
    const root = await this.#roots.resolve(
      windowId,
      authorized.effectiveThread,
      authorized.checkout,
      CODE_LISTING_ROOT_PROBE_PATH,
    );
    if (root === undefined || this.#gitHistory === undefined)
      return { status: "unavailable", message: "Git history is unavailable for this checkout." };
    const target = authorized.effectiveThread.deliveryTarget;
    const result = await this.#gitHistory.read(
      root.rootPath,
      query,
      signal,
      query.kind === "local-commits"
        ? [
            `refs/remotes/${target.remoteName}/${target.proposedBaseBranch}`,
            `refs/heads/${target.proposedBaseBranch}`,
          ]
        : [],
    );
    // A read may outlive a checkout rebind or Project revocation. Recheck before releasing repository data.
    const current = await this.#authorizeCheckoutRead(
      windowId,
      query.threadId,
      query.checkoutId,
      "Git history is unauthorized.",
    );
    const currentRoot = await this.#roots.resolve(
      windowId,
      current.effectiveThread,
      current.checkout,
      CODE_LISTING_ROOT_PROBE_PATH,
    );
    if (currentRoot?.rootPath !== root.rootPath)
      return { status: "unavailable", message: "Checkout access changed. Refresh Git history." };
    return result;
  }

  /**
   * A server thread's history, read by Git on its server in the Project's
   * folder. Nothing is read on this host; a thread outside a server Project,
   * or one whose server left the registry, has none.
   */
  async #readServerGitHistory(
    windowId: WindowId,
    query: GitHistoryQuery,
    authorized: { readonly effectiveThread: ThreadWithCheckout },
    signal: AbortSignal | undefined,
  ): Promise<GitHistoryResult> {
    const server = this.#serverGitHistory?.(authorized.effectiveThread);
    if (server === undefined) {
      return { status: "unavailable", message: "Git history is unavailable for this checkout." };
    }
    const target = authorized.effectiveThread.deliveryTarget;
    const result = await server.reader.read(
      server.root,
      query,
      signal,
      query.kind === "local-commits"
        ? [
            `refs/remotes/${target.remoteName}/${target.proposedBaseBranch}`,
            `refs/heads/${target.proposedBaseBranch}`,
          ]
        : [],
    );
    const current = await this.#authorizeCheckoutRead(
      windowId,
      query.threadId,
      query.checkoutId,
      "Git history is unauthorized.",
    );
    if (this.#serverGitHistory?.(current.effectiveThread)?.root !== server.root)
      return { status: "unavailable", message: "Checkout access changed. Refresh Git history." };
    return result;
  }

  /**
   * List the checkout bound to a checkout thread.
   *
   * Listing is a read, so every posture including Plan may perform it; the
   * gate that matters is the same root authority the save path uses. Resolving
   * the root re-checks Project lifecycle, binding revision, checkout ownership,
   * and observed HEAD, so a listing can never enumerate a checkout the thread
   * is no longer bound to. Failures are typed rather than thrown because an
   * unavailable helper or a moved root is an ordinary answer for a read.
   */
  async listFiles(
    authenticatedWindowId: WindowId,
    input: CodeListFilesInput,
  ): Promise<CodeFileListingResult> {
    const authorized = await this.#authorizeCheckoutRead(
      authenticatedWindowId,
      input.threadId,
      input.checkoutId,
      "File listing is unauthorized.",
    );
    const thread = authorized.thread;
    const checkout = authorized.checkout;
    if (checkout.kind === "remote-root") {
      const server = this.#serverCheckout?.(authorized.effectiveThread);
      if (server === undefined) {
        return {
          status: "failed",
          failure: { category: "unavailable", message: "File authority is unavailable." },
        };
      }
      return await server.list({
        threadId: thread.id,
        checkoutId: checkout.id,
        directory: input.directory,
        ...(input.rootOnly ? { rootOnly: true } : {}),
        signal: input.signal,
      });
    }
    const list = this.#files.list?.bind(this.#files);
    if (list === undefined) {
      return {
        status: "failed",
        failure: { category: "unavailable", message: "File listing is unavailable." },
      };
    }
    const root = await this.#roots.resolve(
      authenticatedWindowId,
      authorized.effectiveThread,
      checkout,
      input.directory ?? CODE_LISTING_ROOT_PROBE_PATH,
    );
    if (root === undefined) {
      return {
        status: "failed",
        failure: { category: "unavailable", message: "File authority is unavailable." },
      };
    }
    return await list({
      threadId: thread.id,
      checkoutId: checkout.id,
      rootPath: root.rootPath,
      ...listingDirectory(root, input.directory),
      ...(input.rootOnly ? { rootOnly: true } : {}),
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    });
  }

  #isThreadStrict(thread: ThreadWithCheckout): boolean {
    if (this.#threadStrict !== undefined) return this.#threadStrict(thread.id);
    const project = this.#persistence.readProject?.(thread.projectId);
    return resolveStrict({
      thread,
      project: project?.type === THREAD_ROUTE.checkout ? project : undefined,
      settings: this.#persistence.readCheckoutSettings()?.settings,
    });
  }

  /** The thread's extra folders, for a read that spans them. */
  async #extraFolderRequest(thread: ThreadWithCheckout): Promise<{
    readonly extraFolders?: ReadonlyArray<string>;
  }> {
    if (this.#resolveThreadExtraFolders !== undefined) {
      const folders = await this.#resolveThreadExtraFolders(thread);
      return folders.length === 0 ? {} : { extraFolders: folders };
    }
    const project = this.#persistence.readProject?.(thread.projectId);
    const folders =
      project === undefined || project.type === THREAD_ROUTE.text
        ? []
        : projectExtraFolderRoots(project);
    return folders.length === 0 ? {} : { extraFolders: folders };
  }

  /**
   * Search the checkout bound to a checkout thread by path or by content.
   *
   * Search is a read under the same checkout authority the listing uses, so
   * every posture including Plan may run one. The searcher owns confinement
   * and every bound; this method owns only the authority and the root.
   */
  async searchFiles(
    authenticatedWindowId: WindowId,
    input: CodeSearchFilesInput,
  ): Promise<CodeSearchResult> {
    const authorized = await this.#authorizeCheckoutRead(
      authenticatedWindowId,
      input.threadId,
      input.checkoutId,
      "Search is unauthorized.",
    );
    const searcher = this.#searcher;
    if (searcher === undefined) {
      return {
        status: "failed",
        failure: { category: "unavailable", message: "Search is unavailable." },
      };
    }
    const root = await this.#roots.resolve(
      authenticatedWindowId,
      authorized.effectiveThread,
      authorized.checkout,
      CODE_LISTING_ROOT_PROBE_PATH,
    );
    if (root === undefined) {
      return {
        status: "failed",
        failure: { category: "unavailable", message: "File authority is unavailable." },
      };
    }
    return await searcher.search({
      threadId: authorized.thread.id,
      checkoutId: authorized.checkout.id,
      rootPath: root.rootPath,
      ...(await this.#extraFolderRequest(authorized.thread)),
      scope: input.scope,
      query: input.query,
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    });
  }

  /**
   * Read one file of the checkout bound to a checkout thread, without the file
   * helper the editor's open needs.
   *
   * Same checkout authority as the listing, so every posture including Plan may
   * read, and nothing is staged or journaled: the caller gets the bytes or the
   * reason they were refused. It exists because `openFile` answers
   * `helper-unavailable` on any host without the desktop file helper, which
   * left a reader able to list a file it could never read.
   */
  async readFile(
    authenticatedWindowId: WindowId,
    input: CodeReadFileInput,
  ): Promise<CodeConfinedFileRead | { readonly status: "unavailable" }> {
    const authorized = await this.#authorizeCheckoutRead(
      authenticatedWindowId,
      input.threadId,
      input.checkoutId,
      "File read is unauthorized.",
    );
    if (authorized.checkout.kind === "remote-root") {
      const server = this.#serverCheckout?.(authorized.effectiveThread);
      return server === undefined
        ? { status: "unavailable" }
        : await server.read({ path: input.relativePath, maximumBytes: input.maximumBytes });
    }
    const root = await this.#roots.resolve(
      authenticatedWindowId,
      authorized.effectiveThread,
      authorized.checkout,
      input.relativePath,
    );
    if (root === undefined) return { status: "unavailable" };
    return await readConfinedCodeFile({
      port: this.#fileSource,
      canonicalRoot: root.rootPath,
      relativePath: pathInResolvedRoot(root, input.relativePath),
      maximumBytes: input.maximumBytes,
    });
  }

  /** Place an explicit Files choice through the same read authority as the editor.
   * A document preview never falls through to a server checkout. */
  async resolvePreviewFile(
    windowId: WindowId,
    input: CodeOpenFileInput & { readonly projectId: ProjectId },
  ) {
    const authorized = await this.#authorizeCheckoutRead(
      windowId,
      input.threadId,
      input.checkoutId,
      "File preview is unauthorized.",
    ).catch(() => undefined);
    if (
      authorized === undefined ||
      authorized.checkout.kind === "remote-root" ||
      authorized.thread.projectId !== input.projectId ||
      authorized.effectiveThread.lifecycle !== "active"
    )
      return undefined;
    const root = await this.#roots.resolve(
      windowId,
      authorized.effectiveThread,
      authorized.checkout,
      input.relativePath,
    );
    if (root === undefined || root.folderRoot === true) return undefined;
    const current = () => {
      const thread = this.#persistence.readThreadWithCheckout(input.threadId);
      return (
        thread?.lifecycle === "active" &&
        thread.projectId === input.projectId &&
        thread.bindingRevisionId === authorized.thread.bindingRevisionId &&
        this.#sessionAuthority.effectiveThread(windowId, thread).checkoutId === input.checkoutId &&
        this.#persistence.readCodeCheckout(input.checkoutId)?.availability === "available" &&
        root.current?.() !== false
      );
    };
    if (!current()) return undefined;
    // A preview may also name an extra folder or run without the desktop
    // helper. Neither supplies a checkout file for manual Office editing.
    const inspect = this.#files.inspect?.bind(this.#files);
    const codeEdit =
      inspect &&
      root.current &&
      root.relativePath === undefined &&
      isCodeRelativePath(input.relativePath) &&
      !input.relativePath.split("/").some((part) => part.toLowerCase() === ".git")
        ? {
            checkout: authorized.checkout,
            ...(root.publication && { publication: root.publication }),
            inspect: () =>
              inspect({
                rootPath: root.rootPath,
                rootIdentity: root.rootIdentity,
                path: input.relativePath,
              }),
            current: () => {
              const file = this.#persistence.readCodeFileReference(root.fileId);
              return (
                !this.#moveHeld?.(input.threadId) &&
                repeatsJournaledCheckout(
                  this.#persistence.readCodeCheckout(input.checkoutId),
                  authorized.checkout,
                ) &&
                (!file ||
                  (file.threadId === input.threadId &&
                    file.checkoutId === input.checkoutId &&
                    file.state !== "saving"))
              );
            },
          }
        : undefined;
    return {
      port: this.#fileSource,
      folder: root.rootPath,
      relativePath: pathInResolvedRoot(root, input.relativePath),
      ...(codeEdit && { codeEdit }),
      identity: JSON.stringify([
        authorized.thread.bindingRevisionId,
        root.rootPath,
        root.rootIdentity.device,
        root.rootIdentity.inode,
      ]),
      current,
    };
  }

  async readLineAttribution(
    windowId: WindowId,
    input: CodeLineAttributionQuery,
    options: { readonly signal: AbortSignal; readonly admissionCurrent: () => boolean },
  ): Promise<CodeLineAttributionResult> {
    const { threadId, checkoutId, path } = input;
    const authorize = () =>
      this.#authorizeCheckoutRead(
        windowId,
        threadId,
        checkoutId,
        "Line attribution is unauthorized.",
      );
    const authorized = await authorize();
    if (authorized.checkout.kind === "remote-root")
      return { status: "unavailable", message: "Not available for server Projects." };
    const attribution = this.#lineAttribution;
    if (attribution === undefined || authorized.checkout.kind === "plain-folder")
      return { status: "unavailable", message: "Line attribution requires a Git checkout." };
    if (path.split("/").some((part) => part.toLowerCase() === ".git"))
      return {
        status: "unavailable",
        message: "Line attribution is only available for checkout files.",
      };

    const resolveRoot = (scope: Awaited<ReturnType<typeof authorize>>) =>
      this.#roots.resolve(windowId, scope.effectiveThread, scope.checkout, path, options.signal);
    const root = await resolveRoot(authorized);
    const current = () => {
      const thread = this.#persistence.readThreadWithCheckout(threadId);
      return (
        options.admissionCurrent() &&
        !options.signal.aborted &&
        root?.current?.() !== false &&
        thread?.checkoutId === checkoutId &&
        thread.bindingRevisionId === authorized.thread.bindingRevisionId
      );
    };
    if (root === undefined || root.relativePath !== undefined || !current())
      return { status: "unavailable", message: "Checkout access changed. Open the file again." };

    const file =
      input.capture === undefined
        ? await readConfinedCodeFile({
            port: this.#fileSource,
            canonicalRoot: root.rootPath,
            relativePath: path,
            maximumBytes: MAX_EDITABLE_CODE_FILE_BYTES,
          })
        : undefined;
    if (file?.status === "refused")
      return { status: "unavailable", message: "This file does not have readable text." };
    if (!current())
      return { status: "unavailable", message: "Checkout access changed. Open the file again." };
    const captures = attribution.history(threadId, checkoutId);
    const result = await attribution.read({
      checkoutRoot: root.rootPath,
      query: input,
      captures,
      signal: options.signal,
      current,
      ...(file === undefined ? {} : { bytes: file.bytes }),
    });
    const checked = await resolveRoot(await authorize());
    if (
      !current() ||
      checked?.rootPath !== root.rootPath ||
      checked.rootIdentity.device !== root.rootIdentity.device ||
      checked.rootIdentity.inode !== root.rootIdentity.inode
    )
      return { status: "unavailable", message: "Checkout access changed. Open the file again." };
    return result;
  }

  /**
   * Watch the checkout bound to a checkout thread for changes.
   *
   * Authority is resolved once, before the subscription exists, through the
   * same checkout read the listing uses, and the stream is then registered
   * against the window that opened it so `revokeWindow` ends it. A watch
   * therefore cannot outlive its grant, rather than only being refused on the
   * next reconnect. The notices carry paths only; every refetch they provoke is
   * authorized again.
   *
   * The authorization is awaited before the stream exists rather than inside a
   * generator body, which does not run until its first `next()`. A refusal or
   * missing capability has to reach the caller while it can still become a
   * status code; deferred, it would arrive as a stream that opened and
   * immediately closed, which reads as a dropped watch and gets retried
   * instead of shown.
   */
  async watchFiles(
    authenticatedWindowId: WindowId,
    input: CodeWatchFilesInput,
  ): Promise<AsyncIterable<CodeFileChangeNotice>> {
    if (input.rootOnly && (input.folder !== undefined || input.folders !== undefined)) {
      throw this.#failure("invalid", "Only the checkout root can use a root-only watch.");
    }
    if (input.folders !== undefined) {
      if (
        input.folder !== undefined ||
        input.folders.length < 1 ||
        input.folders.length > 17 ||
        new Set(input.folders).size !== input.folders.length
      )
        throw this.#failure("invalid", "File watch folders are invalid.");
      const abort = new AbortController();
      const signal =
        input.signal === undefined ? abort.signal : AbortSignal.any([input.signal, abort.signal]);
      const streams: Array<{
        readonly folder?: CodeRelativePath;
        readonly stream: AsyncIterable<CodeFileChangeNotice>;
      }> = [];
      try {
        for (const folder of input.folders) {
          if (folder !== "." && !folder.startsWith("/"))
            throw this.#failure("invalid", "File watch folders are invalid.");
          const stream = await this.watchFiles(authenticatedWindowId, {
            threadId: input.threadId,
            checkoutId: input.checkoutId,
            signal,
            ...(folder === "." ? {} : { folder }),
          });
          streams.push({ stream, ...(folder === "." ? {} : { folder }) });
        }
        return multiplexFileChanges(streams, signal, () => abort.abort());
      } catch (error) {
        abort.abort();
        throw error;
      }
    }
    const authorized = await this.#authorizeCheckoutRead(
      authenticatedWindowId,
      input.threadId,
      input.checkoutId,
      "File watching is unauthorized.",
    );
    const watcher = this.#watcher;
    if (watcher === undefined) {
      throw this.#failure("unavailable", "File watching is unavailable.");
    }
    const root = await this.#roots.resolve(
      authenticatedWindowId,
      authorized.effectiveThread,
      authorized.checkout,
      input.folder ?? CODE_LISTING_ROOT_PROBE_PATH,
    );
    // A named folder is watched only as a whole: a path inside one, or one the
    // authority placed in the checkout, is not a folder the Project lists.
    if (root === undefined || (input.folder !== undefined && root.folderRoot !== true)) {
      throw this.#failure("unavailable", "File authority is unavailable.");
    }
    const revocation = new AbortController();
    const abort = () => revocation.abort();
    input.signal?.addEventListener("abort", abort, { once: true });
    if (input.signal?.aborted === true) revocation.abort();
    const open = this.#openWatches.get(String(authenticatedWindowId)) ?? new Set();
    open.add(revocation);
    this.#openWatches.set(String(authenticatedWindowId), open);
    const notices = watcher.watch({
      threadId: authorized.thread.id,
      checkoutId: authorized.checkout.id,
      rootPath: root.rootPath,
      ...(input.rootOnly ? { rootOnly: true } : {}),
      signal: revocation.signal,
    });
    const openWatches = this.#openWatches;
    const windowKey = String(authenticatedWindowId);
    const current = () => {
      try {
        return root.current?.() !== false;
      } catch {
        return false;
      }
    };
    const release = () => {
      input.signal?.removeEventListener("abort", abort);
      const remaining = openWatches.get(windowKey);
      remaining?.delete(revocation);
      if (remaining?.size === 0) openWatches.delete(windowKey);
    };
    revocation.signal.addEventListener("abort", release, { once: true });
    if (revocation.signal.aborted) release();
    return (async function* () {
      const authority = setInterval(() => {
        if (!current()) revocation.abort();
      }, 250);
      try {
        for await (const notice of notices) {
          if (revocation.signal.aborted || !current()) return;
          yield { ...notice, ...(input.folder === undefined ? {} : { folder: input.folder }) };
        }
      } finally {
        clearInterval(authority);
        revocation.signal.removeEventListener("abort", release);
        release();
      }
    })();
  }

  /**
   * End every file watch a window left open. Called when its capability is
   * revoked, so a retained connection cannot keep reporting repository paths
   * after the authority that opened it is gone.
   */
  revokeWindow(windowId: WindowId): void {
    this.#repositoryActivity.revokeWindow(windowId);
    const open = this.#openWatches.get(String(windowId));
    if (open === undefined) return;
    this.#openWatches.delete(String(windowId));
    for (const controller of open) controller.abort();
  }

  /**
   * Open the confined file bound to a checkout thread for the editor surface.
   *
   * Opening is a read: every posture including Plan may perform it through the
   * same checkout authority as the file listing, and no journal event is
   * appended. The bytes are staged process-locally; the strict envelope hands
   * back only the resolved file identity, metadata, and a content reference
   * that `readContent` serves under the same thread authority.
   */
  async openFile(
    authenticatedWindowId: WindowId,
    input: CodeOpenFileInput,
  ): Promise<CodeFileOpenResultEnvelope> {
    const authorized = await this.#authorizeCheckoutRead(
      authenticatedWindowId,
      input.threadId,
      input.checkoutId,
      "File open is unauthorized.",
    );
    let fileId: CodeFileId;
    let opened: CodeFileOpenResult;
    if (authorized.checkout.kind === "remote-root") {
      const server = this.#serverCheckout?.(authorized.effectiveThread);
      if (server === undefined) {
        throw this.#failure("unavailable", "File authority is unavailable.");
      }
      fileId = deriveCodeFileId(
        String(authorized.thread.id),
        String(authorized.checkout.id),
        input.relativePath,
      );
      opened = await server.open({ path: input.relativePath, signal: input.signal });
    } else {
      const root = await this.#roots.resolve(
        authenticatedWindowId,
        authorized.effectiveThread,
        authorized.checkout,
        input.relativePath,
      );
      if (root === undefined) {
        throw this.#failure("unavailable", "File authority is unavailable.");
      }
      fileId = root.fileId;
      opened = await this.#files.open({
        rootPath: root.rootPath,
        rootIdentity: root.rootIdentity,
        path: pathInResolvedRoot(root, input.relativePath),
        ...(input.signal === undefined ? {} : { signal: input.signal }),
      });
    }
    if (opened.status === "editable" || opened.status === "image") {
      // An open never invalidates an earlier open's reference, not even for the
      // same file: the editor that opened first may not have fetched its bytes
      // yet, and releasing them under it would report an existing file as
      // unavailable. So the store does need room for two copies of one file,
      // and the entry and byte ceilings, not one entry per file, are what bound
      // it. The same holds when an open fails or answers read-only: the earlier
      // staging stays readable until the ceilings reclaim it, because the
      // server cannot tell a stale tab from one still fetching.
      this.#stageOpenedFile(authorized.thread.id, opened.content);
    }
    if (
      authorized.checkout.kind !== "remote-root" &&
      (opened.status === "editable" || opened.status === "image" || opened.status === "read-only")
    ) {
      this.#rememberBrowsedFile(
        authorized.thread.id,
        authorized.checkout.id,
        fileId,
        input.relativePath,
      );
    }
    return decodeCodeFileOpenResultEnvelope({
      kind: "code-file-open-result",
      result: publicOpenResult(fileId, opened),
    });
  }

  /**
   * Opens a path a reply cited, under the same checkout read authority as
   * `openFile`. A path inside the checkout is handed back checkout-relative so
   * the confined open and its editor take it from there. A file elsewhere on
   * this host is the person's own to read, as a terminal they open is
   * (maintainer request, 2026-11-30): a local window and a device the host's
   * person paired at Full get it read-only, any other caller is refused, and
   * the person's protected-files list refuses it for everyone. Under Strict
   * the file must sit inside the thread's checkout or one of its extra
   * folders, links followed: the Files tab is also where a path a terminal
   * printed opens, and Strict keeps that inside the folders the thread is
   * bound to. A caller cannot say where a path came from in a way the host
   * could check, so the rule holds for a reply's citation too.
   */
  async openCitedFile(
    authenticatedWindowId: WindowId,
    input: CodeOpenCitedFileInput,
  ): Promise<CodeCitedFileResultEnvelope> {
    const authorized = await this.#authorizeCheckoutRead(
      authenticatedWindowId,
      input.threadId,
      input.checkoutId,
      "File open is unauthorized.",
    );
    const answer = (result: typeof CodeCitedFileResult.Encoded) =>
      decodeCodeCitedFileResultEnvelope({ kind: THREAD_PROTOCOL.checkoutCitedFileResult, result });
    if (authorized.checkout.kind === "remote-root") {
      // A server checkout's root is a path on the server, so only a path
      // relative to it names a file there; an absolute one could name either
      // machine.
      const relativePath = input.path.replace(/^\.\//u, "");
      return answer(
        isCodeRelativePath(relativePath)
          ? { status: "checkout", relativePath: decodeCodeRelativePath(relativePath) }
          : {
              status: "refused",
              reason: "on-server",
              message:
                "This thread works on a server, so only a path inside its folder opens here.",
            },
      );
    }
    const root = await this.#roots.resolve(
      authenticatedWindowId,
      authorized.effectiveThread,
      authorized.checkout,
      CODE_LISTING_ROOT_PROBE_PATH,
      input.signal,
    );
    if (root === undefined) {
      throw this.#failure("unavailable", "File authority is unavailable.");
    }
    const located = await locateCitedFile(root.rootPath, input.path);
    if (located.kind === "missing") {
      return answer({
        status: "refused",
        reason: "not-found",
        message: "No file is at that path.",
      });
    }
    if (located.kind === "checkout") {
      return isCodeRelativePath(located.relativePath)
        ? answer({ status: "checkout", relativePath: decodeCodeRelativePath(located.relativePath) })
        : answer({ status: "refused", reason: "not-a-file", message: "That path is not a file." });
    }
    if (!input.actsAsHostPerson) {
      return answer({
        status: "refused",
        reason: "person-only",
        message: "Only this computer's own person can open a file outside the thread's folder.",
      });
    }
    if (
      this.#isThreadStrict(authorized.thread) &&
      !(await insideAnyFolder(
        located.path,
        (await this.#extraFolderRequest(authorized.thread)).extraFolders ?? [],
      ))
    ) {
      return answer({
        status: "refused",
        reason: "strict",
        message: "Strict is on, and this file is outside the thread's folders.",
      });
    }
    const read = await readCitedHostFile(located.path, {
      maximumBytes: MAX_EDITABLE_CODE_FILE_BYTES,
      protectedRefusal: (path) => secretGuardRefusal(path),
    });
    switch (read.status) {
      case "refused":
        return answer({ status: "refused", reason: read.reason, message: read.message });
      case "read-only":
        return answer({
          status: "host-read-only",
          path: located.path,
          byteLength: read.byteLength,
          reason: read.reason,
        });
      case "text": {
        let content: CodeContentReference;
        try {
          content = this.#content.put(read.bytes);
        } catch {
          throw this.#failure("unavailable", "Content is unavailable.");
        }
        this.#stageOpenedFile(authorized.thread.id, content);
        return answer({ status: "host-file", path: located.path, content });
      }
      case "image": {
        let content: CodeContentReference;
        try {
          content = this.#content.put(read.bytes);
        } catch {
          throw this.#failure("unavailable", "Content is unavailable.");
        }
        this.#stageOpenedFile(authorized.thread.id, content);
        return answer({
          status: "host-image",
          path: located.path,
          mediaType: read.mediaType,
          content,
        });
      }
    }
  }

  /**
   * Resolve a Code file identity — either a current journaled file reference or
   * an untouched file opened via `openFile` — to its authorized root and path
   * inside that root for desktop external-editor or default-app handoff.
   *
   * Re-checks window/Project/thread/checkout authority and root resolution on
   * every call; refuses archived threads, unavailable or remote-root checkouts,
   * stale journaled references, and files outside approved roots.
   */
  async resolveDesktopFileTarget(
    authenticatedWindowId: WindowId,
    input: {
      readonly threadId: ThreadId;
      readonly checkoutId: CodeCheckoutId;
      readonly fileId: CodeFileId;
    },
  ): Promise<{ readonly rootPath: string; readonly relativePath: CodeRelativePath } | undefined> {
    let authorized: {
      readonly thread: ThreadWithCheckout;
      readonly effectiveThread: ThreadWithCheckout;
      readonly checkout: CodeCheckoutIdentity;
    };
    try {
      authorized = await this.#authorizeCheckoutRead(
        authenticatedWindowId,
        input.threadId,
        input.checkoutId,
        "Desktop file handoff is unauthorized.",
      );
    } catch {
      return undefined;
    }
    if (
      authorized.effectiveThread.lifecycle !== "active" ||
      authorized.checkout.kind === "remote-root"
    ) {
      return undefined;
    }
    const reference = this.#persistence.readCodeFileReference(input.fileId);
    let namedPath: CodeRelativePath | undefined;
    if (reference !== undefined) {
      if (
        String(reference.threadId) !== String(authorized.thread.id) ||
        String(reference.checkoutId) !== String(authorized.checkout.id) ||
        reference.relativePath === undefined ||
        (reference.state !== "available" &&
          reference.state !== "read-only" &&
          reference.state !== "completed")
      ) {
        return undefined;
      }
      namedPath = reference.relativePath;
    } else {
      namedPath = this.#browsedFiles.get(
        browsedFileKey(authorized.thread.id, authorized.checkout.id, input.fileId),
      );
    }
    if (namedPath === undefined) return undefined;
    const root = await this.#roots.resolve(
      authenticatedWindowId,
      authorized.effectiveThread,
      authorized.checkout,
      namedPath,
    );
    if (root === undefined || String(root.fileId) !== String(input.fileId)) {
      return undefined;
    }
    return {
      rootPath: root.rootPath,
      relativePath: pathInResolvedRoot(root, namedPath),
    };
  }

  #rememberBrowsedFile(
    threadId: ThreadId,
    checkoutId: CodeCheckoutId,
    fileId: CodeFileId,
    relativePath: CodeRelativePath,
  ): void {
    const key = browsedFileKey(threadId, checkoutId, fileId);
    this.#browsedFiles.delete(key);
    this.#browsedFiles.set(key, relativePath);
    for (const oldest of this.#browsedFiles.keys()) {
      if (this.#browsedFiles.size <= MAXIMUM_BROWSED_CODE_FILE_PATHS) break;
      this.#browsedFiles.delete(oldest);
    }
  }

  /**
   * Stage an opened file's bytes and release the least recently opened ones
   * until the browsing cache is back inside its reserved slice.
   *
   * Closing an editor tab reaches no server, and a renderer that dies never
   * reports anything, so opened staging has to reclaim itself. These ceilings
   * are the whole bound, and every staged reference counts against them, so
   * repeatedly re-opening one file reclaims itself like browsing many files
   * does. Recency is the only signal the server has: the editor reads a file's
   * content right after opening it and re-opens whenever it needs the bytes
   * again, so releasing the oldest staging costs a re-open at worst. The
   * reference just staged is never released, which also terminates the loop
   * when one file exceeds the byte slice on its own. The store issues a fresh
   * id for every open and a staged reference stays stored until it is released,
   * so a staged key is never reused and the byte total stays exact.
   */
  #stageOpenedFile(threadId: ThreadId, content: CodeContentReference): void {
    this.#openedFiles.set(content.contentId, { threadId, content });
    this.#openedFileBytes += content.byteLength;
    for (const staged of this.#openedFiles.keys()) {
      if (
        staged === content.contentId ||
        (this.#openedFiles.size <= MAXIMUM_OPENED_CODE_FILE_ENTRIES &&
          this.#openedFileBytes <= MAXIMUM_OPENED_CODE_FILE_BYTES)
      ) {
        break;
      }
      this.#releaseOpenedFile(staged);
    }
  }

  /**
   * Release one staged reference and its bytes. The record goes with the bytes:
   * keeping it would leak a smaller unbounded map, and a reference the server
   * has no record of is refused by `readContent` as unauthorized rather than
   * served, which is exactly what the server then knows about it.
   */
  #releaseOpenedFile(contentId: string): void {
    const staged = this.#openedFiles.get(contentId);
    if (staged === undefined) return;
    this.#openedFiles.delete(contentId);
    this.#openedFileBytes -= staged.content.byteLength;
    this.#content.purge(staged.content.contentId);
  }

  /**
   * The repository tests the thread's bound checkout offers.
   *
   * Discovery is a read and runs the same checkout authority as the file
   * listing, so Plan may list what it may not run. The definitions are the
   * host's: a renderer selects one and submits it back, and the run path
   * re-derives this same list before it will execute anything.
   */
  async listTests(
    authenticatedWindowId: WindowId,
    input: CodeListTestsInput,
  ): Promise<CodeRepositoryTestListing> {
    const authorized = await this.#authorizeCheckoutRead(
      authenticatedWindowId,
      input.threadId,
      input.checkoutId,
      "Repository test listing is unauthorized.",
    );
    if (authorized.checkout.kind === "remote-root") {
      const server = this.#serverCheckout?.(authorized.effectiveThread);
      return decodeCodeRepositoryTestListing({
        kind: "code-repository-test-listing",
        threadId: authorized.thread.id,
        checkoutId: authorized.checkout.id,
        definitions:
          server === undefined
            ? []
            : await server.discoverTests({ checkoutId: String(authorized.checkout.id) }),
        observedAt: this.#clock(),
      });
    }
    const root =
      this.#tests === undefined
        ? undefined
        : await this.#roots.resolve(
            authenticatedWindowId,
            authorized.effectiveThread,
            authorized.checkout,
            CODE_LISTING_ROOT_PROBE_PATH,
          );
    // An unwired discovery or an unresolvable root offers nothing to run. That
    // is an empty list, not a failure that takes the Code workspace down.
    const definitions =
      this.#tests === undefined || root === undefined
        ? []
        : await this.#tests.discover({
            checkoutId: String(authorized.checkout.id),
            rootPath: root.rootPath,
            projectId: String(authorized.thread.projectId),
          });
    return decodeCodeRepositoryTestListing({
      kind: "code-repository-test-listing",
      threadId: authorized.thread.id,
      checkoutId: authorized.checkout.id,
      definitions,
      observedAt: this.#clock(),
    });
  }

  /**
   * The checkout authority every confined Code read shares.
   *
   * Reading is allowed in every posture including Plan; the gate that matters
   * is the thread's own binding. Re-reading the checkout here re-checks Project
   * lifecycle, binding revision, checkout ownership, and observed HEAD, so no
   * read can reach a checkout the thread is no longer bound to.
   */
  async #authorizeCheckoutRead(
    authenticatedWindowId: WindowId,
    threadId: ThreadId,
    checkoutId: CodeCheckoutId,
    unauthorizedMessage: string,
  ): Promise<{
    readonly thread: ThreadWithCheckout;
    readonly effectiveThread: ThreadWithCheckout;
    readonly checkout: CodeCheckoutIdentity;
  }> {
    const thread = this.#persistence.readThreadWithCheckout(threadId);
    if (thread === undefined) throw this.#failure("invalid", "Thread was not found.");
    await this.#authorizeThread(authenticatedWindowId, thread);
    const effectiveThread = this.#sessionAuthority.effectiveThread(authenticatedWindowId, thread);
    if (effectiveThread.checkoutId !== checkoutId) {
      throw this.#failure("invalid", "File checkout is invalid.");
    }
    const recorded = this.#persistence.readCodeCheckout(checkoutId);
    const checkout =
      recorded === undefined || recorded.availability === "available"
        ? recorded
        : await this.#lookAgain(authenticatedWindowId, effectiveThread);
    if (
      checkout === undefined ||
      checkout.repositoryId !== thread.repositoryId ||
      checkout.availability !== "available"
    ) {
      throw this.#failure("waiting", "Checkout is unavailable.");
    }
    const policy = authorizeCodeOperation({
      actor: "local-user",
      posture: effectiveThread.executionPolicy,
      operation: "read",
    });
    if (policy.decision !== "allow") {
      throw this.#failure("unauthorized", unauthorizedMessage);
    }
    return { thread, effectiveThread, checkout };
  }

  async saveFile(
    authenticatedWindowId: WindowId,
    input: CodeSaveFileInput,
    /** Who saved, as the route resolved them; absent means the person at this host. */
    actor?: EventActor,
  ): Promise<CodeFileSaveResultEnvelope> {
    const thread = this.#persistence.readThreadWithCheckout(input.threadId);
    if (thread === undefined) throw this.#failure("invalid", "Thread was not found.");
    await this.#authorizeThread(authenticatedWindowId, thread);
    const effectiveThread = this.#sessionAuthority.effectiveThread(authenticatedWindowId, thread);
    if (effectiveThread.lifecycle !== "active" || effectiveThread.checkoutId !== input.checkoutId) {
      throw this.#failure("invalid", "File checkout is invalid.");
    }
    const checkout = this.#persistence.readCodeCheckout(input.checkoutId);
    if (
      checkout === undefined ||
      checkout.repositoryId !== thread.repositoryId ||
      checkout.availability !== "available"
    ) {
      throw this.#failure("waiting", "Checkout is unavailable.");
    }
    // A manual editor save is the user's own action, not an agent mutation:
    // approval-gated does not prompt for it. Plan mode still denies.
    const policy = authorizeCodeOperation({
      actor: "local-user",
      posture: effectiveThread.executionPolicy,
      operation: "edit",
      initiator: "user",
    });
    if (policy.decision !== "allow") {
      throw this.#failure(
        policy.decision === "prompt" ? "waiting" : "unauthorized",
        policy.decision === "prompt"
          ? "File save requires approval."
          : "File save is unauthorized.",
      );
    }
    // A server thread's file is saved on its server; no local root resolves it.
    const server =
      checkout.kind === "remote-root" ? this.#serverCheckout?.(effectiveThread) : undefined;
    const root =
      checkout.kind === "remote-root"
        ? server === undefined
          ? undefined
          : {
              fileId: deriveCodeFileId(String(thread.id), String(checkout.id), input.relativePath),
            }
        : await this.#roots.resolve(
            authenticatedWindowId,
            effectiveThread,
            checkout,
            input.relativePath,
          );
    if (root === undefined) throw this.#failure("unavailable", "File authority is unavailable.");
    return this.#saveResolvedFile(thread, input, root, server, actor);
  }

  async #saveResolvedFile(
    thread: ThreadWithCheckout,
    input: CodeSaveFileInput,
    root: CodeFileRootResolution | { readonly fileId: CodeFileId },
    server: CodeServerCheckoutPort | undefined,
    actor: EventActor | undefined,
    selectedFiles?: Pick<CodeFileService, "save">,
  ): Promise<CodeFileSaveResultEnvelope> {
    const existingFile = this.#persistence.readCodeFileReference(root.fileId);
    if (
      existingFile !== undefined &&
      (existingFile.threadId !== thread.id || existingFile.checkoutId !== input.checkoutId)
    ) {
      throw this.#failure("invalid", "File identity is invalid.");
    }
    if (existingFile?.state === "saving") {
      throw this.#failure("waiting", "File save is already in progress.");
    }
    if (this.#moveHeld?.(thread.id))
      throw this.#failure("unavailable", "This thread is moving or has moved to another computer.");
    const expectedFileVersion =
      existingFile?.version ?? ("expectedFileVersion" in root ? root.expectedFileVersion : 0) ?? 0;
    const attemptedBytes = new TextEncoder().encode(input.text);
    const attemptedDigest = createHash("sha256").update(attemptedBytes).digest("hex");
    const saving = decodeCodeFileReference({
      id: root.fileId,
      threadId: thread.id,
      checkoutId: input.checkoutId,
      // A selected file never resolves relative to the primary checkout.
      ...(selectedFiles === undefined ? { relativePath: input.relativePath } : {}),
      digest: attemptedDigest,
      byteLength: attemptedBytes.byteLength,
      state: "saving",
      version: expectedFileVersion + 1,
      updatedAt: decodeTimestamp(this.#clock()),
    });
    try {
      this.#append(
        "code-file",
        root.fileId,
        expectedFileVersion,
        "thread.checkout.file-reference-updated@1",
        { kind: "file-reference-updated", file: saving },
        actor,
      );
    } catch (error) {
      throw this.#mapFailure(error);
    }

    let saved: CodeFileSaveResult;
    try {
      saved =
        server !== undefined
          ? await server.save({
              path: input.relativePath,
              text: input.text,
              expectedIdentity: input.expectedIdentity,
              expectedDigest: input.expectedDigest,
            })
          : "rootPath" in root
            ? await (selectedFiles ?? this.#files).save({
                rootPath: root.rootPath,
                rootIdentity: root.rootIdentity,
                path: pathInResolvedRoot(root, input.relativePath),
                expectedIdentity: input.expectedIdentity,
                expectedDigest: input.expectedDigest,
                text: input.text,
              })
            : { status: "interrupted", rescanRequired: true };
      decodeCodeFileSaveResultEnvelope({ kind: "code-file-save-result", result: saved });
    } catch {
      saved = { status: "interrupted", rescanRequired: true };
    }

    const terminal = decodeCodeFileReference({
      ...saving,
      ...(saved.status === "completed"
        ? { digest: saved.metadata.digest, byteLength: saved.metadata.byteLength }
        : existingFile === undefined
          ? {}
          : {
              ...(existingFile.contentId === undefined
                ? {}
                : { contentId: existingFile.contentId }),
              digest: existingFile.digest,
              byteLength: existingFile.byteLength,
            }),
      state:
        saved.status === "completed"
          ? "completed"
          : saved.status === "conflict"
            ? "conflict"
            : saved.status === "failed"
              ? "failed"
              : "interrupted",
      version: saving.version + 1,
      updatedAt: decodeTimestamp(this.#clock()),
    });
    try {
      this.#append(
        "code-file",
        root.fileId,
        saving.version,
        "thread.checkout.file-reference-updated@1",
        { kind: "file-reference-updated", file: terminal },
        actor,
      );
    } catch {
      return decodeCodeFileSaveResultEnvelope({
        kind: "code-file-save-result",
        result: { status: "interrupted", rescanRequired: true },
      });
    }
    return decodeCodeFileSaveResultEnvelope({ kind: "code-file-save-result", result: saved });
  }

  #defaultSettings(): CheckoutSettings {
    return {
      defaultExecutionPolicy: "approval-gated",
      defaultPermissionPersistence: "current-session",
      requireGitRepository: false,
      defaultDiffLayout: "unified",
      version: 0 as AggregateVersion,
      updatedAt: decodeTimestamp(this.#clock()),
    };
  }

  /**
   * Files a checkout thread into another checkout Project. The thread keeps its kind,
   * history and guardrail level and is moved only when its checkout stays valid
   * under the new Project: the same repository, at the same folder. A Project
   * whose folder merely contains the thread's is refused, because the thread's
   * checkout would then belong to a repository it never worked in.
   */
  async #moveThread(
    authenticatedWindowId: WindowId,
    current: ThreadWithCheckout,
    command: Extract<CheckoutThreadCommand, { readonly kind: typeof THREAD_COMMAND.checkout.move }>,
    actor: EventActor | undefined,
  ): Promise<CheckoutThreadCommandResult> {
    // A routine acts as the host, never as the person; filing a thread is the person's call.
    if (isRoutineHostScope(authenticatedWindowId)) {
      throw this.#failure("unauthorized", "Only a person can move a thread to another Project.");
    }
    const source = this.#persistence.readProject?.(current.projectId);
    const destination = (await this.#access.canAccessProject(
      authenticatedWindowId,
      command.projectId,
    ))
      ? this.#persistence.readProject?.(command.projectId)
      : undefined;
    if (source?.type !== THREAD_ROUTE.checkout || destination === undefined) {
      throw this.#failure("invalid", THREAD_MOVE_REFUSALS["destination-unavailable"]);
    }
    if (
      current.workingFolderId !== undefined &&
      String(destination.id) !== String(current.projectId)
    )
      throw this.#failure(
        "invalid",
        "This thread's working folder is bound to its current Project. Start a new thread in the destination Project.",
      );
    const signals = boardRuntimeActivityFromWorks(
      this.#persistence.readCheckoutRuntimeWorks(current.id),
    );
    const decision = decideThreadMove({
      thread: { lifecycle: current.lifecycle, ...signals },
      source: {
        id: String(source.id),
        mode: THREAD_ROUTE.checkout,
        folder: source.binding.canonicalRoot,
      },
      destination: {
        id: String(destination.id),
        mode: destination.type,
        lifecycle: destination.lifecycle,
        folder: destination.type === THREAD_ROUTE.text ? "" : destination.binding.canonicalRoot,
      },
    });
    if (decision.status === "refused") {
      throw this.#failure("invalid", THREAD_MOVE_REFUSALS[decision.reason]);
    }
    if (destination.type !== THREAD_ROUTE.checkout) {
      throw this.#failure("invalid", THREAD_MOVE_REFUSALS["different-mode"]);
    }
    if (source.origin === "scratch" || destination.origin === "scratch") {
      throw this.#failure(
        "invalid",
        "Turn the private folder into a Project before moving threads.",
      );
    }
    if (
      this.#isProviderModelAllowed?.({
        projectId: destination.id,
        providerInstanceId: current.providerInstanceId,
        modelId: current.modelId,
      }) === false
    ) {
      throw this.#failure(
        "unauthorized",
        "This provider or model is not allowed by that Project's provider policy.",
      );
    }
    const held = this.#persistence.readCodeCheckout(current.checkoutId);
    if (held === undefined || held.availability !== "available" || held.kind === "remote-root") {
      throw this.#failure("unavailable", "The checkout for this thread is unavailable.");
    }
    if (this.#isExternalLinkedWorktree(current, held)) {
      throw this.#failure("invalid", CODE_MOVE_REFUSALS["checkout-would-not-stay-valid"]);
    }
    let prepared;
    try {
      prepared = await this.#checkouts.observe(authenticatedWindowId, destination.id);
    } catch {
      throw this.#failure("unavailable", CODE_MOVE_REFUSALS["checkout-unreadable"]);
    }
    if (
      prepared.checkout.availability !== "available" ||
      String(prepared.checkout.repositoryId) !== String(current.repositoryId) ||
      destination.binding.canonicalRoot !== source.binding.canonicalRoot
    ) {
      throw this.#failure("invalid", CODE_MOVE_REFUSALS["checkout-would-not-stay-valid"]);
    }
    // A managed worktree is the thread's own tree and keeps its identity; a
    // checkout of the Project's folder is derived from the Project, so the
    // thread takes up the one the destination binds, in the same folder.
    const landed = held.kind === "managed-worktree" ? held : prepared.checkout;
    const updatedAt = decodeTimestamp(this.#clock());
    if (
      landed === prepared.checkout &&
      !repeatsJournaledCheckout(this.#persistence.readCodeCheckout(landed.id), landed)
    ) {
      this.#append(
        "code-checkout",
        landed.id,
        this.#persistence.readCodeCheckoutAggregateVersion(landed.id),
        "checkout.observed@1",
        { kind: "checkout-observed", checkout: landed },
      );
    }
    // The destination's highest level holds the thread from its first turn
    // there, so a level above it is lowered with the move and recorded.
    // A coordinator directs threads of its own Project only, so the thread
    // leaves its direction behind.
    const { coordinatorDirection: _direction, ...undirected } = withoutCheckSnooze(current);
    const moved = this.#heldToProjectLimit(
      decodeThreadWithCheckout({
        ...undirected,
        projectId: destination.id,
        bindingRevisionId: prepared.bindingRevisionId,
        repositoryId: landed.repositoryId,
        checkoutId: landed.id,
        version: command.expectedVersion + 1,
        updatedAt,
      }),
    );
    this.#inUnit(() => {
      this.#appendEnding(current, moved, actor, !isRoutineHostScope(authenticatedWindowId));
      this.#journalLevelChange(
        {
          scope: "thread",
          from: permissionModeOf(current),
          to: permissionModeOf(moved),
          projectId: moved.projectId,
          threadId: String(current.id),
        },
        actor,
      );
    });
    // A session grant of Full access was minted under the Project the thread
    // just left; authority is discarded on a move, never carried over.
    this.#sessionAuthority.revokeThreadEverywhere(current.id);
    // A checkout of the Project's folder is derived from the Project, so the
    // thread lands on a new one and its shells under the old one are out of
    // reach; a managed worktree keeps its id and its shells.
    if (String(landed.id) !== String(current.checkoutId)) {
      this.#onThreadCheckoutLeft?.({ threadId: current.id, checkoutId: current.checkoutId });
    }
    return {
      kind: "thread-updated",
      thread: this.#sessionAuthority.effectiveThread(authenticatedWindowId, moved),
    };
  }

  /**
   * A person's coordinator role, bounds and wake switches. Making a thread a
   * coordinator also turns its Wake when a message arrives switch on, so its
   * workers' messages and state reach it while it is idle; stopping it leaves
   * the switch as the person last set it, and drops the bounds and the
   * workers' level, which belong to the role.
   */
  #coordinatorSwitches(
    current: ThreadWithCheckout,
    command: CoordinatorEdit,
    updatedAt: UtcTimestamp,
    scope: CoordinatorScope | undefined,
  ): ThreadWithCheckout {
    // Every field of the role stays as it is unless a command names it, so a
    // field added to the role is never lost by a command that predates it.
    const edited = (changes: CoordinatorRoleChanges) =>
      threadWithRoleChanges(current, changes, {
        version: command.expectedVersion + 1,
        updatedAt,
      });
    if (command.kind === THREAD_COMMAND.checkout.setCoordinatorChoices) {
      // A coordinator a person made keeps choices of its own. The Project
      // conversation and a designated planner keep none.
      const unavailable = coordinatorChoicesUnavailable({
        coordinator: current.coordinator === true,
        projectConversation:
          projectConversationId(this.#persistence.journal, current.projectId) === current.id,
        designatedPlanner: this.#isDesignatedPlanner(current),
      });
      if (unavailable !== undefined) {
        throw this.#failure("invalid", COORDINATOR_CHOICES_UNAVAILABLE_MESSAGES[unavailable]);
      }
      // Settings' list for a role is the outer bound, as it is for a Project.
      const outside = checkCoordinatorChoices({
        choices: command.choices,
        settings: this.#modelRolesInSettings?.() ?? { slots: [] },
      });
      if (outside !== undefined) throw this.#failure("invalid", outside.message);
      const choices = storedCoordinatorChoices(command.choices);
      if (isDeepStrictEqual(current.coordinatorChoices, choices)) return current;
      return edited({ coordinatorChoices: choices });
    }
    if (command.kind === THREAD_COMMAND.checkout.setCoordinatorScope) {
      return isDeepStrictEqual(current.coordinatorScope, scope)
        ? current
        : edited({ coordinatorScope: scope });
    }
    if (command.kind === THREAD_COMMAND.checkout.setCoordinatorBounds) {
      if (current.coordinator !== true) {
        throw this.#failure("invalid", "Only a coordinator thread has bounds to set.");
      }
      const unchanged =
        current.coordinatorBounds?.wakesPerHour === command.bounds.wakesPerHour &&
        current.coordinatorBounds?.rounds === command.bounds.rounds &&
        current.coordinatorBounds?.startsPerHour === command.bounds.startsPerHour;
      if (unchanged) return current;
      return edited({
        coordinatorBounds: Object.keys(command.bounds).length === 0 ? undefined : command.bounds,
      });
    }
    if (command.kind === THREAD_COMMAND.checkout.setCoordinatorDoneWhen) {
      if (current.coordinator !== true) {
        throw this.#failure(
          "invalid",
          "Only a coordinator thread has a done-when condition to set.",
        );
      }
      if (command.doneWhen !== undefined) {
        for (const item of command.doneWhen.items) {
          if (item.kind !== "thread-done") continue;
          if (String(item.threadId) === String(current.id)) {
            throw this.#failure("invalid", "A coordinator cannot wait for itself to be Done.");
          }
          const target = this.#persistence.readThreadWithCheckout(item.threadId);
          if (target === undefined) {
            throw this.#failure("invalid", "A thread named in done-when was not found.");
          }
          if (
            String(target.projectId) !== String(current.projectId) &&
            !(
              workerBelongsToCoordinator(target, current) &&
              coordinatorScopeProjects(current).includes(String(target.projectId))
            )
          ) {
            throw this.#failure(
              "unauthorized",
              "A coordinator's done-when condition may only name threads in its own Project and its own workers in the Projects in its scope.",
            );
          }
          if (
            readsAsCoordinator({
              lifecycle: target.lifecycle,
              coordinator: target.coordinator === true,
              startedByCoordinator: target.coordinatorThreadId !== undefined,
              designatedPlanner: this.#isDesignatedPlanner(target),
            })
          ) {
            throw this.#failure("invalid", "A coordinator thread cannot be named as Done.");
          }
        }
      }
      if (coordinatorDoneWhenEqual(current.coordinatorDoneWhen, command.doneWhen)) return current;
      return edited({ coordinatorDoneWhen: command.doneWhen });
    }
    if (command.kind === THREAD_COMMAND.checkout.setMessageWake) {
      return edited({ messageWake: command.wake ? true : undefined });
    }
    if (command.kind === THREAD_COMMAND.checkout.setCoordinatorWake) {
      const direction = current.coordinatorDirection;
      if (direction !== undefined) {
        if (command.wake) {
          this.#requireWakeGrant(this.#standingDirector(current));
        }
        const { wake: _wake, ...asleep } = direction;
        return edited({
          coordinatorDirection: command.wake ? { ...asleep, wake: true } : asleep,
        });
      }
      if (current.coordinatorThreadId === undefined) {
        throw this.#failure("invalid", "Only a worker thread has a coordinator to wake for.");
      }
      return edited({ coordinatorWakeOff: command.wake ? undefined : true });
    }
    if (
      command.workerLevel !== undefined &&
      (!command.coordinator || current.coordinator === true)
    ) {
      throw this.#failure(
        "invalid",
        "The workers' level is fixed when a thread is made a coordinator.",
      );
    }
    const project = this.#persistence.readProject?.(current.projectId);
    // The designated planner reads as a coordinator, so it counts toward the
    // Project's limit. The thread itself is left out: the count matters only
    // when it is not yet a coordinator, and a planner made one adds nothing.
    const coordinatorsInProject = this.#persistence.readThreadsWithCheckout().filter(
      (thread) =>
        String(thread.projectId) === String(current.projectId) &&
        String(thread.id) !== String(current.id) &&
        projectConversationId(this.#persistence.journal, current.projectId) !== thread.id &&
        readsAsCoordinator({
          lifecycle: thread.lifecycle,
          coordinator: thread.coordinator === true,
          startedByCoordinator: thread.coordinatorThreadId !== undefined,
          designatedPlanner: this.#isDesignatedPlanner(thread),
        }),
    ).length;
    const decision = decideCoordinatorRole({
      thread: {
        lifecycle: current.lifecycle,
        coordinator: current.coordinator === true,
        startedByCoordinator: current.coordinatorThreadId !== undefined,
        directed: this.#isDirected(current),
        // The thread command was already authorized against its Project;
        // a host without a Project read (tests, a route service) relies on that.
        projectActive:
          this.#persistence.readProject === undefined ||
          (project?.type === THREAD_ROUTE.checkout && project.lifecycle === "active"),
      },
      make: command.coordinator,
      coordinatorsInProject,
      ...(this.#coordinatorsPerProject === undefined
        ? {}
        : { coordinatorLimit: this.#coordinatorsPerProject() }),
    });
    if (decision.status === "refused") throw this.#failure("invalid", decision.message);
    if (decision.status === "unchanged") return current;
    // Everything the person set for the role belongs to it: Stop coordinating
    // drops it, and a thread made a coordinator starts with none of it.
    return edited({
      coordinator: command.coordinator ? true : undefined,
      coordinatorBounds: undefined,
      coordinatorDoneWhen: undefined,
      coordinatorChoices: undefined,
      coordinatorScope: undefined,
      coordinatorWorkerLevel: command.coordinator ? command.workerLevel : undefined,
      ...(command.coordinator ? { messageWake: true as const } : {}),
    });
  }

  #rebindRefused(
    threadId: ThreadId,
    reason: ThreadCheckoutRebindRefusal,
  ): CheckoutThreadCommandResult {
    return { kind: "thread-checkout-rebind", threadId, outcome: { status: "refused", reason } };
  }

  async admitsMoveProject(
    projectId: ProjectId,
    providerInstanceId: ProviderInstanceId,
    modelId: ProviderModelId,
  ) {
    return (
      this.#managedThreadCreation !== undefined &&
      this.#isProviderModelAllowed?.({ projectId, providerInstanceId, modelId }) !== false &&
      (await this.#access.canAccessProject(ROUTINE_HOST_SCOPE_ID, projectId))
    );
  }

  async moveRoot(windowId: WindowId, thread: ThreadWithCheckout) {
    await this.#authorizeThread(windowId, thread);
    const checkout = this.#persistence.readCodeCheckout(thread.checkoutId);
    if (
      this.#isDesignatedPlanner(thread) ||
      projectConversationId(this.#persistence.journal, thread.projectId) === thread.id ||
      this.#importedThreads?.awaitsOwnWorktree(String(thread.id)) ||
      !checkout ||
      checkout.availability !== "available" ||
      (checkout.kind !== "managed-worktree" && checkout.kind !== "existing-worktree")
    )
      return;
    return (await this.#roots.resolve(windowId, thread, checkout, CODE_LISTING_ROOT_PROBE_PATH))
      ?.rootPath;
  }

  async #authorizeThread(
    authenticatedWindowId: WindowId,
    thread: ThreadWithCheckout,
  ): Promise<void> {
    if (!(await this.#access.canAccessProject(authenticatedWindowId, thread.projectId))) {
      throw this.#failure("unauthorized", "Thread is unauthorized.");
    }
  }

  /**
   * Whether this caller may give this thread a choice of the model its agents
   * run on. The choice is the person's, so a routine, an automation, an agent
   * tool and the host's own callers are refused it, and a coordinator and a
   * worker keep none. A creation that carries none passes.
   */
  #requireHelperModel(input: {
    readonly authenticatedWindowId: WindowId;
    readonly executionContext: CheckoutThreadServiceExecutionContext | undefined;
    /** The thread being changed; absent while it is being created. */
    readonly thread?: ThreadWithCheckout;
    readonly choice: ThreadWithCheckout["helperModel"];
    /** A change command, which is checked even when it clears the choice. */
    readonly changes?: true;
  }): void {
    if (input.choice === undefined && input.changes !== true) return;
    const refusal = threadHelperModelRefusal({
      fromPerson:
        input.executionContext?.fromPerson === true &&
        !isRoutineHostScope(input.authenticatedWindowId),
      // A Project's designated planner reads as a coordinator without the role.
      coordinator:
        input.thread !== undefined &&
        (input.thread.coordinator === true || this.#isDesignatedPlanner(input.thread)),
      worker:
        (input.thread?.coordinatorThreadId ?? input.executionContext?.coordinatorThreadId) !==
        undefined,
      choice: input.choice,
      rolesSetUp: this.#helperModelRolesSetUp?.() === true,
      providerKnown: (providerInstanceId) =>
        this.#persistence.readProviderInstance?.(providerInstanceId) !== undefined,
    });
    if (refusal !== undefined) {
      throw this.#failure(
        refusal === "not-a-person" ? "unauthorized" : "invalid",
        THREAD_HELPER_MODEL_REFUSALS[refusal],
      );
    }
  }

  #append(
    aggregateType: string,
    aggregateId: string,
    expectedVersion: number,
    eventName: string,
    payload: unknown,
    // Everything a person asks for is theirs; only the host's own timer
    // writes as the system, so a journal reader can tell the two apart.
    actorKind: "local-user" | "system" | EventActor = "local-user",
  ): void {
    this.#persistence.journal.append({
      aggregate: { aggregateType, aggregateId },
      expectedVersion,
      events: [
        {
          eventId: decodeEventId(this.#uuid()),
          eventName,
          eventVersion: 1,
          correlationId: decodeCorrelationId(this.#uuid()),
          actor:
            typeof actorKind === "string"
              ? { kind: actorKind, actorId: decodeActorId(OCTANT_LOCAL_ACTOR_ID) }
              : actorKind,
          occurredAt: decodeTimestamp(this.#clock()),
          payload,
        },
      ],
    });
  }

  /**
   * Moves a thread off the checkout it shares onto a managed worktree of its
   * own. The source checkout is captured as Git trees (objects only), a
   * worktree is made at the captured head on a new branch and the trees are
   * laid over it, so staged, unstaged and untracked work all arrive; the
   * source keeps every change. Only then is the move journaled, with the
   * thread's new checkout, and every grant minted under the old checkout is
   * revoked, as for a rebind. Anything that fails earlier removes the new
   * worktree and leaves the thread where it was.
   */
  /**
   * Threads with a move in flight. Two moves of one thread would make the
   * same worktree, and the loser's rollback would remove the one the winner
   * just bound the thread to.
   */
  readonly #movingToWorktree = new Set<string>();

  async #moveToWorktree(
    windowId: WindowId,
    current: ThreadWithCheckout,
    command: Extract<
      CheckoutThreadCommand,
      { readonly kind: typeof THREAD_COMMAND.checkout.moveToWorktree }
    >,
    actor: EventActor | undefined,
  ): Promise<CheckoutThreadCommandResult> {
    const key = String(current.id);
    if (this.#movingToWorktree.has(key)) {
      return {
        kind: "thread-moved-to-worktree",
        threadId: current.id,
        outcome: { status: "refused", reason: "turn-running" },
      };
    }
    this.#movingToWorktree.add(key);
    try {
      return await this.#moveToWorktreeOnce(windowId, current, command, actor);
    } finally {
      this.#movingToWorktree.delete(key);
    }
  }

  async #moveToWorktreeOnce(
    windowId: WindowId,
    current: ThreadWithCheckout,
    command: Extract<
      CheckoutThreadCommand,
      { readonly kind: typeof THREAD_COMMAND.checkout.moveToWorktree }
    >,
    actor: EventActor | undefined,
  ): Promise<CheckoutThreadCommandResult> {
    const refused = (
      reason: ThreadWorktreeMoveRefusal,
      nested?: {
        readonly paths?: ReadonlyArray<string>;
        readonly submodulePaths?: ReadonlyArray<string>;
        readonly nestedRepositoryPaths?: ReadonlyArray<string>;
        readonly workingThreadTitles?: ReadonlyArray<string>;
      },
    ): CheckoutThreadCommandResult => ({
      kind: "thread-moved-to-worktree",
      threadId: current.id,
      outcome: {
        status: "refused",
        reason,
        ...(nested?.paths === undefined ? {} : { paths: nested.paths.slice(0, 50) }),
        ...(nested?.submodulePaths === undefined || nested.submodulePaths.length === 0
          ? {}
          : { submodulePaths: nested.submodulePaths.slice(0, 50) }),
        ...(nested?.nestedRepositoryPaths === undefined || nested.nestedRepositoryPaths.length === 0
          ? {}
          : { nestedRepositoryPaths: nested.nestedRepositoryPaths.slice(0, 50) }),
        ...(nested?.workingThreadTitles === undefined
          ? {}
          : { workingThreadTitles: nested.workingThreadTitles.slice(0, 50) }),
      },
    });
    if (command.expectedVersion !== current.version) {
      throw this.#failure("conflict", "Thread version is stale.");
    }
    if (current.lifecycle !== "active" || current.completedAt !== undefined) {
      return refused("unavailable");
    }
    const checkout = this.#persistence.readCodeCheckout(current.checkoutId);
    if (checkout === undefined || checkout.availability !== "available") {
      return refused("unavailable");
    }
    if (checkout.kind === "managed-worktree" || this.#isExternalLinkedWorktree(current, checkout)) {
      return refused("already-own-worktree");
    }
    if (checkout.kind === "remote-root") return refused("server-project");
    if (checkout.kind === "plain-folder") return refused("not-a-repository");
    if (current.executionPolicy === "plan") return refused("plan");
    // A task working in another of the Project's folders edits files the
    // worktree, made from the main folder, never holds: after the move it
    // would keep editing that folder outside its worktree.
    if (current.workingFolderId !== undefined) {
      const project = this.#persistence.readProject?.(current.projectId);
      let root: string | undefined;
      try {
        root =
          project?.type === THREAD_ROUTE.checkout
            ? approvedWorkingFolderRoot(project, current.workingFolderId)
            : undefined;
      } catch {
        root = undefined;
      }
      if (project?.type !== THREAD_ROUTE.checkout || root !== project.binding.canonicalRoot) {
        return refused("working-folder");
      }
    }
    const executing = (threadId: ThreadId) =>
      boardRuntimeActivityFromWorks(this.#persistence.readCheckoutRuntimeWorks(threadId)).executing;
    // Read before the move starts and again just before it is journaled: a
    // turn a phone, a wake or a routine starts in between keeps writing to
    // the source, so its work would not be in the copy.
    // Another thread's turn that waits on the person writes nothing until it is
    // answered, so it does not hold the move back.
    const busy = (): CheckoutThreadCommandResult | undefined => {
      if (executing(current.id)) return refused("turn-running");
      const working = this.#persistence
        .readThreadsWithCheckout()
        .filter(
          (thread) =>
            String(thread.id) !== String(current.id) &&
            thread.lifecycle === "active" &&
            String(thread.checkoutId) === String(current.checkoutId) &&
            this.#turnActivity(thread.id, this.#persistence.readCheckoutRuntimeWorks(thread.id))
              .executing,
        );
      return working.length === 0
        ? undefined
        : refused("checkout-in-use", {
            workingThreadTitles: working.map((thread) => thread.title),
          });
    };
    const busyBefore = busy();
    if (busyBefore !== undefined) return busyBefore;
    const creation = this.#managedThreadCreation;
    if (this.#forkPoints === undefined || creation === undefined) return refused("unavailable");
    const point = await this.#forkPoints.capture(windowId, current);
    if (point.status === "refused" && point.reason === "nested-changes") {
      return refused("nested-changes", {
        paths: point.paths,
        ...(point.submodulePaths === undefined ? {} : { submodulePaths: point.submodulePaths }),
        ...(point.nestedRepositoryPaths === undefined
          ? {}
          : { nestedRepositoryPaths: point.nestedRepositoryPaths }),
      });
    }
    if (point.status !== "resolved") return refused("capture-failed");
    const branch =
      command.branchName ??
      deriveDeliveryBranch({
        baseBranch: current.deliveryTarget.branchIntent,
        shortId: String(current.id).replace(/-/g, "").slice(0, 12),
        prefix: resolveWorktreeSettingsForProject(
          this.#persistence.readCheckoutSettings()?.settings.worktrees,
          current.projectId,
        ).branchPrefix,
      });
    const input: ManagedCheckoutThreadCreationInput = {
      authenticatedWindowId: windowId,
      projectId: current.projectId,
      bindingRevisionId: current.bindingRevisionId,
      threadId: current.id,
      branchIntent: branch,
      sourceBranch: current.deliveryTarget.branchIntent,
      startFromOrigin: false,
      sourceRevision: point.head,
      sourceFiles: point.files,
      executionPolicy: current.executionPolicy,
    };
    const signal = new AbortController().signal;
    const prepared = await creation.prepare(input, signal);
    if (prepared.status !== "prepared") return refused("unavailable");
    const preparation = prepared.preparation;
    const committed = await creation.commit(input, preparation, signal);
    if (committed.status !== "created") {
      return refused(
        committed.status === "refused" && committed.reason === "source-files-unavailable"
          ? "apply-failed"
          : "unavailable",
      );
    }
    if (committed.expectedHead !== preparation.resolvedHead) {
      await creation.cleanup({ receiptId: committed.receiptId }, signal).catch(() => undefined);
      return refused("unavailable");
    }
    const observedAt = decodeTimestamp(this.#clock());
    const moved = decodeCodeCheckoutIdentity({
      id: preparation.checkoutId,
      repositoryId: preparation.repositoryId,
      kind: "managed-worktree",
      availability: "available",
      head: { kind: "branch", name: branch, oid: preparation.resolvedHead },
      ownershipReceiptId: committed.receiptId,
      observedAt,
    });
    const next = decodeThreadWithCheckout({
      ...current,
      repositoryId: preparation.repositoryId,
      checkoutId: moved.id,
      deliveryTarget: { ...current.deliveryTarget, branchIntent: branch },
      version: command.expectedVersion + 2,
      updatedAt: observedAt,
    });
    let busyAtCommit: CheckoutThreadCommandResult | undefined;
    try {
      this.#inUnit(() => {
        busyAtCommit = busy();
        if (busyAtCommit !== undefined) return;
        this.#append(
          "code-checkout",
          moved.id,
          this.#persistence.readCodeCheckoutAggregateVersion(moved.id),
          "checkout.observed@1",
          { kind: "checkout-observed", checkout: moved },
        );
        this.#appendBoth(
          "thread.checkout",
          current.id,
          command.expectedVersion,
          [
            [
              CHECKOUT_THREAD_MOVED_TO_WORKTREE,
              {
                kind: "thread-moved-to-worktree",
                threadId: current.id,
                fromCheckoutId: current.checkoutId,
                toCheckoutId: moved.id,
                branch,
                sourceHead: point.head,
                capturedTrees: point.files,
                movedAt: observedAt,
              },
            ],
            ["thread.updated@1", { kind: "thread-updated", thread: next }],
          ],
          actor ?? "local-user",
        );
      });
    } catch (error) {
      await creation.cleanup({ receiptId: committed.receiptId }, signal).catch(() => undefined);
      throw error;
    }
    if (busyAtCommit !== undefined) {
      await creation.cleanup({ receiptId: committed.receiptId }, signal).catch(() => undefined);
      return busyAtCommit;
    }
    // As for a rebind: every capability minted under the checkout the thread
    // left is discarded, in every window that holds one.
    this.#sessionAuthority.revokeThreadEverywhere(current.id);
    this.#onThreadCheckoutLeft?.({ threadId: current.id, checkoutId: current.checkoutId });
    await committed.cloneDependencies?.();
    return {
      kind: "thread-moved-to-worktree",
      threadId: current.id,
      outcome: {
        status: "moved",
        thread: this.#sessionAuthority.effectiveThread(windowId, next),
        checkout: moved,
        fromCheckoutId: current.checkoutId,
        branch,
      },
    };
  }

  /**
   * Gives a checkout thread imported from Octant a worktree of this host's own
   * before its first turn here, so the two apps never run turns in one
   * checkout (docs/design/nightly-app.md#importing-from-octant). The new
   * worktree is made on a new branch at the commit Octant's worktree is on,
   * or, when that folder is gone, at its branch. Nothing is read into it from
   * Octant's folder and nothing is written there: uncommitted changes stay in
   * Octant, and the move record says so. The thread is rebound as a move
   * rebinds it, so its next turn starts a new provider session with the text
   * handoff a move takes. It asks no more than a move: the person's access to
   * the thread's Project.
   */
  async continueImportedThread(
    windowId: WindowId,
    threadId: ThreadId,
  ): Promise<ImportedThreadContinuation> {
    const current = this.#persistence.readThreadWithCheckout(threadId);
    if (
      this.#importedWorktrees === undefined ||
      current === undefined ||
      !managedWorktreeHostScope().continuesImportedThreads
    ) {
      return { status: "own" };
    }
    const checkout = this.#persistence.readCodeCheckout(current.checkoutId);
    // Decided before the guard below, so a thread of this host's own is never
    // answered with the refusal an imported thread's move gives.
    // A managed worktree says by its receipt that it came from Octant; a
    // checkout both apps reach (the Project's own folder) has no receipt, so
    // the import's record says which of its threads came from Octant.
    // An imported outside session bound to a user-created linked Git worktree
    // is never managed by Octant and never moved onto a new managed worktree.
    if (this.#isExternalLinkedWorktree(current, checkout)) {
      return { status: "own" };
    }
    const imported =
      checkout === undefined
        ? false
        : checkout.kind === "managed-worktree"
          ? await this.#importedWorktrees.isImported(checkout)
          : (checkout.kind === "existing-worktree" || checkout.kind === "plain-folder") &&
            this.#importedThreads?.awaitsOwnWorktree(String(current.id)) === true;
    if (!imported) return { status: "own" };
    const key = String(current.id);
    if (this.#movingToWorktree.has(key)) return { status: "refused", reason: "turn-running" };
    this.#movingToWorktree.add(key);
    try {
      return await this.#continueImportedThreadOnce(windowId, current, this.#importedWorktrees);
    } finally {
      this.#movingToWorktree.delete(key);
    }
  }

  async #continueImportedThreadOnce(
    windowId: WindowId,
    current: ThreadWithCheckout,
    importedWorktrees: ImportedCodeWorktreePort,
  ): Promise<ImportedThreadContinuation> {
    const refused = (reason: ImportedThreadContinuationRefusal): ImportedThreadContinuation => ({
      status: "refused",
      reason,
    });
    // Anything the turn itself would refuse is left for it to refuse.
    if (current.lifecycle !== "active") return { status: "own" };
    if (!(await this.#access.canAccessProject(windowId, current.projectId))) {
      return { status: "own" };
    }
    const checkout = this.#persistence.readCodeCheckout(current.checkoutId);
    const project = this.#persistence.readProject?.(current.projectId);
    if (checkout === undefined || project?.type !== THREAD_ROUTE.checkout) return { status: "own" };
    // As for a move: a worktree is made from the Project's main folder, so a
    // task working in another of its folders would keep editing that one.
    if (current.workingFolderId !== undefined) {
      let root: string | undefined;
      try {
        root = approvedWorkingFolderRoot(project, current.workingFolderId);
      } catch {
        root = undefined;
      }
      if (root !== project.binding.canonicalRoot) return refused("working-folder");
    }
    const signal = new AbortController().signal;
    const reading = await importedWorktrees.read(
      checkout,
      project.binding.canonicalRoot,
      signal,
      current.deliveryTarget.branchIntent,
    );
    if (reading.status === "own") return reading;
    if (reading.status === "unavailable") return refused("unavailable");
    if (reading.status === "not-a-repository") return refused("not-a-repository");
    if (reading.head === undefined) return refused("branch-missing");
    const head = reading.head;
    const executing = () =>
      boardRuntimeActivityFromWorks(this.#persistence.readCheckoutRuntimeWorks(current.id))
        .executing;
    if (executing()) return refused("turn-running");
    const creation = this.#managedThreadCreation;
    if (creation === undefined) return refused("unavailable");
    // A branch list that failed or was cut short names nothing, so a name it
    // missed is found taken only when the worktree is made: the next is tried.
    const taken = [...reading.takenBranchNames];
    let made:
      | Readonly<{
          branch: string;
          preparation: ManagedCheckoutThreadPreparation;
          committed: Extract<ManagedCheckoutThreadCommitOutcome, { status: "created" }>;
        }>
      | undefined;
    for (let attempt = 0; attempt < 5 && made === undefined; attempt += 1) {
      const branch = continuationBranchName(reading.sourceBranch, taken);
      if (branch === undefined) return refused("unavailable");
      const input: ManagedCheckoutThreadCreationInput = {
        authenticatedWindowId: windowId,
        projectId: current.projectId,
        bindingRevisionId: current.bindingRevisionId,
        threadId: current.id,
        branchIntent: branch,
        sourceBranch: reading.sourceBranch,
        startFromOrigin: false,
        sourceRevision: head,
        executionPolicy: current.executionPolicy,
      };
      const prepared = await creation.prepare(input, signal);
      if (prepared.status !== "prepared") return refused("unavailable");
      // The new checkout's id derives under this host's own label, so it is
      // never the imported one: checkpoint refs are kept per checkout id in
      // the repository both apps share.
      if (String(prepared.preparation.checkoutId) === String(current.checkoutId)) {
        return refused("unavailable");
      }
      const committed = await creation.commit(input, prepared.preparation, signal);
      if (committed.status === "created") {
        made = { branch, preparation: prepared.preparation, committed };
      } else if (committed.status === "refused" && committed.reason === "branch-collision") {
        taken.push(branch);
      } else {
        return refused("unavailable");
      }
    }
    if (made === undefined) return refused("unavailable");
    const { branch, preparation, committed } = made;
    if (committed.expectedHead !== head) {
      await creation.cleanup({ receiptId: committed.receiptId }, signal).catch(() => undefined);
      return refused("unavailable");
    }
    const observedAt = decodeTimestamp(this.#clock());
    const continued = decodeCodeCheckoutIdentity({
      id: preparation.checkoutId,
      repositoryId: preparation.repositoryId,
      kind: "managed-worktree",
      availability: "available",
      head: { kind: "branch", name: branch, oid: head },
      ownershipReceiptId: committed.receiptId,
      observedAt,
    });
    const latest = this.#persistence.readThreadWithCheckout(current.id) ?? current;
    const next = decodeThreadWithCheckout({
      ...latest,
      repositoryId: preparation.repositoryId,
      checkoutId: continued.id,
      deliveryTarget: { ...latest.deliveryTarget, branchIntent: branch },
      version: latest.version + 2,
      updatedAt: observedAt,
    });
    let busyAtCommit = false;
    try {
      this.#inUnit(() => {
        busyAtCommit =
          executing() ||
          String(this.#persistence.readThreadWithCheckout(current.id)?.checkoutId) !==
            String(current.checkoutId);
        if (busyAtCommit) return;
        this.#append(
          "code-checkout",
          continued.id,
          this.#persistence.readCodeCheckoutAggregateVersion(continued.id),
          "checkout.observed@1",
          { kind: "checkout-observed", checkout: continued },
        );
        this.#appendBoth("thread.checkout", current.id, latest.version, [
          [
            CHECKOUT_THREAD_MOVED_TO_WORKTREE,
            {
              kind: "thread-moved-to-worktree",
              threadId: current.id,
              fromCheckoutId: current.checkoutId,
              toCheckoutId: continued.id,
              branch,
              sourceHead: head,
              fromOctant: { octantFolder: reading.octantFolder },
              movedAt: observedAt,
            },
          ],
          ["thread.updated@1", { kind: "thread-updated", thread: next }],
        ]);
      });
    } catch {
      await creation.cleanup({ receiptId: committed.receiptId }, signal).catch(() => undefined);
      return refused("unavailable");
    }
    if (busyAtCommit) {
      await creation.cleanup({ receiptId: committed.receiptId }, signal).catch(() => undefined);
      return refused("turn-running");
    }
    // As for a move: every capability minted under the checkout the thread
    // left is discarded, in every window that holds one.
    this.#sessionAuthority.revokeThreadEverywhere(current.id);
    this.#onThreadCheckoutLeft?.({ threadId: current.id, checkoutId: current.checkoutId });
    await committed.cloneDependencies?.();
    return { status: "continued", checkoutId: continued.id };
  }

  /** Runs `body` as one journal unit where the journal offers one. */
  #inUnit(body: () => void): void {
    const journal = this.#persistence.journal;
    if (journal.transaction === undefined) body();
    else journal.transaction(body);
  }

  /**
   * Records a guardrail change as its own single-event aggregate, so no
   * other writer's version waits on it. The envelope names the local user and
   * the time; the payload names the scope and both levels. Every change is
   * recorded under the event that means it — a lowering, an access raise
   * into a still-gated level, or any other change — because the access
   * notices read raised levels from this same journal.
   */
  #journalLevelChange(
    change: {
      readonly scope: "global" | "project" | "thread";
      readonly from: PermissionMode;
      readonly to: PermissionMode;
      readonly projectId?: ProjectId;
      readonly threadId?: string;
    },
    actor?: EventActor,
  ): void {
    if (change.from === change.to) return;
    const payload = { surface: THREAD_ROUTE.checkout, ...change };
    const [eventName, body] = guardrailLowered(change.from, change.to)
      ? ([GUARDRAIL_LEVEL_LOWERED, decodeGuardrailLevelLowered(payload)] as const)
      : threadAccessRaised(change.from, change.to)
        ? ([GUARDRAIL_ACCESS_RAISED, decodeGuardrailAccessRaised(payload)] as const)
        : ([GUARDRAIL_LEVEL_CHANGED, decodeGuardrailLevelChange(payload)] as const);
    this.#append("guardrail-change", this.#uuid(), 0, eventName, body, actor);
  }

  /**
   * A schedule or cancel is two facts about the same aggregate head: the
   * resume record itself and the thread row surfaces refresh through. They
   * land in one append so a replay can never see one without the other.
   */
  #appendBoth(
    aggregateType: string,
    aggregateId: string,
    expectedVersion: number,
    events: ReadonlyArray<readonly [string, unknown]>,
    actorKind: "local-user" | "system" | EventActor = "local-user",
  ): void {
    this.#persistence.journal.append({
      aggregate: { aggregateType, aggregateId },
      expectedVersion,
      events: events.map(([eventName, payload]) => ({
        eventId: decodeEventId(this.#uuid()),
        eventName,
        eventVersion: 1,
        correlationId: decodeCorrelationId(this.#uuid()),
        actor:
          typeof actorKind === "string"
            ? { kind: actorKind, actorId: decodeActorId(OCTANT_LOCAL_ACTOR_ID) }
            : actorKind,
        occurredAt: decodeTimestamp(this.#clock()),
        payload,
      })),
    });
  }

  /** The thread's latest provider turn, when it is parked on a usage limit. */
  #limitParkedStopId(threadId: ThreadId): string | undefined {
    const providerTurn = this.#persistence
      .readCheckoutRuntimeWorks(threadId)
      .filter(({ work }) => work.kind === "provider-turn")
      .at(-1);
    if (providerTurn === undefined || providerTurn.work.state !== "waiting") return undefined;
    const stopped = readCodeProviderTurnRecordedState(
      this.#persistence.journal,
      providerTurn.work.id,
    );
    return stopped?.state === "waiting" && stopped.failure?.usageLimit !== undefined
      ? String(providerTurn.work.id)
      : undefined;
  }

  /**
   * Who asked, when it is the person: a routine or other host scope never
   * is, and an absent actor is the person at this host.
   */
  #personActor(authenticatedWindowId: WindowId, actor: EventActor | undefined) {
    if (isRoutineHostScope(authenticatedWindowId)) return undefined;
    return actor ?? { kind: "local-user" as const, actorId: decodeActorId(OCTANT_LOCAL_ACTOR_ID) };
  }

  /**
   * Carries out the person's "on a usage limit, hand off to" opt-in once the
   * thread's latest provider turn has stopped. The move is the ordinary
   * provider change, made by the host under the person's standing choice, so
   * the next turn carries the disclosed handoff; what happened (or why
   * nothing could) is recorded on the thread naming both accounts.
   */
  async handOffAfterUsageLimit(threadId: ThreadId): Promise<UsageLimitHandedOff | undefined> {
    const current = this.#persistence.readThreadWithCheckout(threadId);
    const handoff = current?.usageLimitHandoff;
    if (current === undefined || handoff === undefined || current.lifecycle === "archived")
      return undefined;
    const providerTurn = this.#persistence
      .readCheckoutRuntimeWorks(threadId)
      .filter(({ work }) => work.kind === "provider-turn")
      .at(-1);
    const stopped =
      providerTurn === undefined
        ? undefined
        : readCodeProviderTurnRecordedState(this.#persistence.journal, providerTurn.work.id);
    const limitStopId =
      providerTurn !== undefined &&
      stopped !== undefined &&
      stopped.state !== "running" &&
      stopped.failure?.usageLimit !== undefined
        ? String(providerTurn.work.id)
        : undefined;
    const decision = decideUsageLimitHandoff({
      targetProviderInstanceId: String(handoff.providerInstanceId),
      lastStopId: handoff.last?.stopId,
      limitStopId,
      modelPoolOn: false,
      from: this.#persistence.readProviderInstance?.(current.providerInstanceId),
      to: this.#persistence.readProviderInstance?.(handoff.providerInstanceId),
    });
    if (decision.kind === "stays" || limitStopId === undefined) return undefined;
    let detail = decision.kind === "stopped" ? decision.message : undefined;
    if (decision.kind === "hands-off") {
      try {
        await this.execute(
          ROUTINE_HOST_SCOPE_ID,
          {
            kind: THREAD_COMMAND.checkout.changeProvider,
            threadId: current.id,
            expectedVersion: current.version,
            providerInstanceId: handoff.providerInstanceId,
            modelId: current.modelId,
          },
          undefined,
          { actor: { kind: "system", actorId: decodeActorId(OCTANT_LOCAL_ACTOR_ID) } },
        );
      } catch (error) {
        detail = error instanceof Error && error.message.trim() !== "" ? error.message : undefined;
        detail ??= "The account to hand off to could not take the thread.";
      }
    }
    const latest = this.#persistence.readThreadWithCheckout(threadId);
    if (latest === undefined) return undefined;
    const next = decodeThreadWithCheckout({
      ...withUsageLimitHandoffOutcome(latest, {
        kind: detail === undefined ? "handed-off" : "stopped",
        stopId: limitStopId,
        fromProviderInstanceId: current.providerInstanceId,
        toProviderInstanceId: handoff.providerInstanceId,
        at: decodeTimestamp(this.#clock()),
        ...(detail === undefined ? {} : { detail: detail.slice(0, 512) }),
      }),
      version: latest.version + 1,
      updatedAt: decodeTimestamp(this.#clock()),
    });
    this.#append(
      "thread.checkout",
      latest.id,
      latest.version,
      "thread.updated@1",
      { kind: "thread-updated", thread: next },
      "system",
    );
    // Continuing is the person's own opt-in, and only a handoff that moved
    // the thread has anywhere to continue on.
    return handoff.continuesTurn === true && detail === undefined
      ? { stopId: limitStopId, toProviderInstanceId: handoff.providerInstanceId }
      : undefined;
  }

  /**
   * Records what "and continue there" did for the stop a handoff acted on. A
   * thread that is gone, or whose handoff has moved on to another stop, is
   * left as it is.
   */
  recordUsageLimitContinuation(
    threadId: ThreadId,
    stopId: string,
    continuation: ThreadUsageLimitContinuation,
  ): void {
    const current = this.#persistence.readThreadWithCheckout(threadId);
    if (current === undefined) return;
    const recorded = withUsageLimitContinuation(current, stopId, continuation);
    if (recorded === current) return;
    const next = decodeThreadWithCheckout({
      ...recorded,
      version: current.version + 1,
      updatedAt: decodeTimestamp(this.#clock()),
    });
    this.#append(
      "thread.checkout",
      current.id,
      current.version,
      "thread.updated@1",
      { kind: "thread-updated", thread: next },
      "system",
    );
  }

  /**
   * The wake time a limit-owned snooze binds: the declared reset of the
   * thread's current usage-limited stop, read from the journaled provider-turn
   * state rather than the caller. Refuses when the latest provider turn is
   * not a waiting limited stop or the provider never disclosed a reset.
   */
  #usageResetUntil(threadId: ThreadId): UtcTimestamp {
    const providerTurn = this.#persistence
      .readCheckoutRuntimeWorks(threadId)
      .filter(({ work }) => work.kind === "provider-turn")
      .at(-1);
    const stopped =
      providerTurn === undefined
        ? undefined
        : readCodeProviderTurnRecordedState(this.#persistence.journal, providerTurn.work.id);
    if (
      stopped === undefined ||
      stopped.state !== "waiting" ||
      stopped.failure?.usageLimit === undefined
    ) {
      throw this.#failure("invalid", "The thread has no usage-limited stop to hide until.");
    }
    const resetsAt = stopped.failure.usageLimit.resetsAt;
    if (resetsAt === undefined) {
      throw this.#failure("invalid", "The provider did not disclose when the limit resets.");
    }
    return resetsAt;
  }

  #publicFrame(
    authenticatedWindowId: WindowId,
    threadId: ThreadId,
    event: EventEnvelope,
  ): CheckoutThreadEventFrame | undefined {
    if (
      event.aggregateType !== "thread.checkout" ||
      String(event.aggregateId) !== String(threadId)
    ) {
      return undefined;
    }
    // Session grants live outside the journal; frames must match reads.
    if (event.eventName === "thread.created@1") {
      const created = decodeCheckoutThreadCreated(event.payload);
      return decodeCheckoutThreadEventFrame({
        threadId,
        sequence: event.aggregateVersion,
        event: {
          ...created,
          thread: this.#sessionAuthority.effectiveThread(authenticatedWindowId, created.thread),
        },
      });
    }
    if (event.eventName === "thread.updated@1") {
      const updated = decodeCheckoutThreadUpdated(event.payload);
      return decodeCheckoutThreadEventFrame({
        threadId,
        sequence: event.aggregateVersion,
        event: {
          ...updated,
          thread: this.#sessionAuthority.effectiveThread(authenticatedWindowId, updated.thread),
        },
      });
    }
    return undefined;
  }

  #managedCreationFailure(
    outcome:
      | Readonly<{ status: "refused"; reason: string }>
      | Readonly<{ status: "waiting" | "interrupted" }>,
    branch: string,
  ): CheckoutThreadServiceError {
    if (outcome.status !== "refused") {
      return outcome.status === "interrupted"
        ? this.#failure("interrupted", "Managed worktree creation was interrupted.")
        : this.#failure("unavailable", "Worktree creation is still in progress. Try again.");
    }
    const message =
      MANAGED_CREATION_REFUSAL_MESSAGES[outcome.reason] ??
      `Managed worktree creation was refused. ${outcome.reason}.`;
    const category: CheckoutThreadFailure["category"] =
      outcome.reason === "branch-collision" ||
      outcome.reason === "path-collision" ||
      outcome.reason === "ref-ambiguous"
        ? "conflict"
        : "unavailable";
    return new CheckoutThreadServiceError(decodeCheckoutThreadFailure({ category, message }), {
      reason: outcome.reason,
      branch,
    });
  }

  /**
   * Refuses an id another mode's thread already holds before anything is
   * prepared, so a colliding id creates no worktree and journals no checkout.
   * The journal refuses the same append as the backstop for a race.
   */
  #assertThreadIdFree(threadId: ThreadId): void {
    if (this.#persistence.readRoutesForThreadId(String(threadId)).length > 0) {
      throw this.#failure("conflict", THREAD_ID_IN_USE_MESSAGE);
    }
  }

  /** An archived thread still owns its private folder. Recheck after preparation before writing. */
  #assertScratchStart(
    projectId: ProjectId,
    windowId: WindowId,
    context?: CheckoutThreadServiceExecutionContext,
    thread?: ThreadWithCheckout,
  ): (() => void) | undefined {
    const project = this.#persistence.readProject?.(projectId);
    if (project?.type !== THREAD_ROUTE.checkout || project.origin !== "scratch") return undefined;
    const check = () => {
      if (
        isRoutineHostScope(windowId) ||
        context?.ownerAdmissionCurrent?.() !== true ||
        (context.actor?.kind !== "local-user" && context.actor?.kind !== "remote-device") ||
        context.coordinatorThreadId !== undefined ||
        thread?.forkedFrom !== undefined ||
        thread?.linkedCheckouts !== undefined ||
        this.#access.canAccessProject(windowId, projectId) !== true
      ) {
        throw this.#failure(
          "unauthorized",
          "Only the owner can start a thread in a private folder.",
        );
      }
      const live = this.#persistence.readProject?.(projectId);
      if (
        live?.type !== THREAD_ROUTE.checkout ||
        live.origin !== "scratch" ||
        live.version !== project.version ||
        live.lifecycle !== "active" ||
        this.#persistence.readCheckoutSettings()?.settings.requireGitRepository ||
        (thread !== undefined &&
          (this.#persistence.readCodeCheckout(thread.checkoutId)?.kind !== "plain-folder" ||
            live.bindingHistory.at(-1)?.revisionId !== thread.bindingRevisionId))
      ) {
        throw this.#failure("stale", "The private folder changed. Choose No Project again.");
      }
      if (this.#hasThreadHistory?.(projectId) !== false)
        throw this.#failure("conflict", "This private folder already has a thread.");
    };
    check();
    return check;
  }

  #mapFailure(error: unknown): CheckoutThreadServiceError {
    if (error instanceof CheckoutThreadServiceError) return error;
    if (error instanceof ThreadIdInUse) {
      return this.#failure("conflict", THREAD_ID_IN_USE_MESSAGE);
    }
    if (error instanceof ConcurrencyConflict) {
      return this.#failure("stale", "State changed. Reload and try again.");
    }
    if (error instanceof JournalWriteFailed || error instanceof ProjectionApplicationFailed) {
      return this.#failure(
        "unavailable",
        persistenceFailureMessage(error, "Storage is unavailable."),
      );
    }
    return this.#failure("failed", "The thread service failed.");
  }

  /** Refuses a thread on an account Octant Harness keeps back, naming the harness's switch. */
  #refuseWhileHarnessOff(providerInstanceId: ProviderInstanceId): void {
    const refusal = harnessOffRefusal(
      this.#persistence,
      this.#persistence.readProviderInstance?.(providerInstanceId),
    );
    if (refusal !== undefined) throw this.#failure("unavailable", refusal);
  }

  async #requireProviderModel(
    providerInstanceId: ProviderInstanceId,
    modelId: ProviderModelId,
    modelOptionValues?: ProviderModelOptionValues,
    selection?: ProjectModelSelection,
  ): Promise<void> {
    if (this.#probeProvider === undefined) {
      if (Object.keys(modelOptionValues ?? {}).length > 0)
        throw this.#failure("unavailable", "Selected model options cannot be verified.");
      return;
    }
    let probe: ProviderProbeResult;
    try {
      probe = await this.#probeProvider(providerInstanceId, selection);
    } catch {
      throw this.#failure("unavailable", "Selected provider is unavailable.");
    }
    const selectedModel = probe.models.find((model) => String(model.id) === String(modelId));
    const modelAvailable = selectedModel !== undefined;
    if (probe.readiness !== "ready" && !(probe.readiness === "degraded" && modelAvailable)) {
      throw this.#failure(
        probe.readiness === "unauthenticated"
          ? "unauthorized"
          : probe.readiness === "incompatible"
            ? "unsupported"
            : "unavailable",
        "Selected provider is not ready.",
      );
    }
    if (selectedModel === undefined) {
      throw this.#failure("invalid", "Selected model is unavailable.");
    }
    if (
      unsupportedModelOptionValues(
        modelOptionValues,
        selectedModel.options,
        this.#persistence.readProviderInstance?.(providerInstanceId)?.driverKind,
      ).length > 0
    ) {
      throw this.#failure("invalid", "Selected model does not offer these options.");
    }
  }

  /**
   * The most authority a checkout Project hands out on its own. Full access above
   * this line is granted per thread by a native confirmation that a profile
   * cannot supply, so a profile asserting it is refused rather than quietly
   * reduced — the person picked a working mode they cannot actually have here,
   * and silently downgrading it would hide that.
   */
  #projectProfileCeiling(
    projectId: ProjectId,
    requestedExecutionPolicy: ProviderExecutionPolicy,
  ): ProviderExecutionPolicy {
    const project = this.#persistence.readProject?.(projectId);
    const standing: ProviderExecutionPolicy =
      project?.type === THREAD_ROUTE.checkout && project.codeAccessPersistence === "project-default"
        ? "full-access"
        : "auto-accept-edits";
    // A profile that only matches what the person already asked for is not
    // granting anything — the request is, and the request answers to its own
    // gate, including the native confirmation session-only Full access needs.
    // The check is here to stop a profile reaching past the request, not to
    // refuse one for agreeing with it.
    return highestPolicy(standing, requestedExecutionPolicy);
  }

  /**
   * Whether a Full-access request was already confirmed by the person on the
   * host. A remembered per-Project grant is the decision they already made
   * with `octant project access <name> full-access`; a per-thread native
   * prompt would re-ask it, and off-desktop hosts have no prompt to ask.
   * Session-only Full access still needs a per-thread receipt.
   */
  /**
   * The host's half of a thread's level. Full access is always journaled on
   * the thread (session-only Full access is gone) and drops the reviewer,
   * which has nothing left to answer.
   */
  /**
   * A new thread at Full access whose request did not say whether to keep the
   * sandbox takes its Project's choice, else Settings'. An explicit choice in
   * the request, on or off, always wins.
   */
  #withDefaultFullAccessSandbox(thread: ThreadWithCheckout): ThreadWithCheckout {
    if (
      thread.executionPolicy !== "full-access" ||
      thread.strict !== undefined ||
      thread.fullAccessSandbox !== undefined
    ) {
      return thread;
    }
    const project = this.#persistence.readProject?.(thread.projectId);
    const sandboxed = defaultFullAccessSandboxFor({
      project: project?.type === THREAD_ROUTE.checkout ? project : undefined,
      settings: this.#persistence.readCheckoutSettings()?.settings,
    });
    return sandboxed ? decodeThreadWithCheckout({ ...thread, fullAccessSandbox: true }) : thread;
  }

  #projectAccessLimit(projectId: ProjectId): ProjectAccessLimit | undefined {
    const project = this.#persistence.readProject?.(projectId);
    return project?.type === THREAD_ROUTE.checkout ? project.accessLimit : undefined;
  }

  /** Refuses a level asked for above the Project's highest, before anything changes. */
  #requireWithinProjectLimit(projectId: ProjectId, access: ThreadAccess): void {
    const refusal = projectLimitRefusal(
      permissionModeOf(access),
      this.#projectAccessLimit(projectId),
    );
    if (refusal !== undefined) throw this.#failure("unauthorized", refusal);
  }

  /** The thread as its Project's highest level leaves it: its level, and the one Plan returns to. */
  #heldToProjectLimit(thread: ThreadWithCheckout): ThreadWithCheckout {
    const limit = this.#projectAccessLimit(thread.projectId);
    const { planReturnPolicy } = thread;
    const returnsAbove =
      planReturnPolicy !== undefined &&
      !levelWithinProjectLimit(permissionModeOf({ executionPolicy: planReturnPolicy }), limit);
    if (levelWithinProjectLimit(permissionModeOf(thread), limit) && !returnsAbove) return thread;
    return this.#withGuardrailStamp(
      returnsAbove ? { ...thread, planReturnPolicy: "approval-gated" } : thread,
    );
  }

  /**
   * Brings the Project's threads down to a highest level the person just set,
   * each as a recorded change of its own, as the level menu would. A thread
   * that changed meanwhile is left: every turn is held to the limit as it
   * starts. Lifting a limit gives no thread its earlier level back. The
   * threads keep their place in every list: none of them moved.
   */
  lowerThreadsToProjectLimit(projectId: ProjectId, actor: EventActor | undefined): void {
    for (const current of this.#persistence.readThreadsWithCheckout()) {
      if (String(current.projectId) !== String(projectId)) continue;
      const held = this.#heldToProjectLimit(current);
      if (held === current) continue;
      const updatedAt = decodeTimestamp(this.#clock());
      const next = decodeThreadWithCheckout({
        ...held,
        ...nextThreadRevision(current, updatedAt, "preserve"),
      });
      try {
        this.#inUnit(() => {
          this.#append(
            "thread.checkout",
            current.id,
            current.version,
            "thread.updated@1",
            { kind: "thread-updated", thread: next },
            actor,
          );
          this.#journalLevelChange(
            {
              scope: "thread",
              from: permissionModeOf(current),
              to: permissionModeOf(next),
              projectId: current.projectId,
              threadId: String(current.id),
            },
            actor,
          );
        });
      } catch (error) {
        if (!(error instanceof ConcurrencyConflict)) throw error;
      }
      this.#sessionAuthority.revokeThreadEverywhere(current.id);
    }
  }

  /** The thread with the marks it copies at creation, replacing any it carried. */
  #withOfferedAtCreation(thread: ThreadWithCheckout): ThreadWithCheckout {
    const { offeredExtensionIds: _carried, ...rest } = thread;
    const offered = this.#newThreadOfferIds?.() ?? [];
    return decodeThreadWithCheckout(
      offered.length === 0 ? rest : { ...rest, offeredExtensionIds: offered },
    );
  }

  #withGuardrailStamp(stampedThread: ThreadWithCheckout): ThreadWithCheckout {
    // Read as the thread is written: a limit set while a worktree was being
    // made holds the new thread too, though the request came before it.
    const thread = accessWithinProjectLimit(
      stampedThread,
      this.#projectAccessLimit(stampedThread.projectId),
    );
    const { autoApprove, fullAccessSandbox, fullAccessRunFlag, ...rest } = thread;
    if (rest.executionPolicy !== "full-access") {
      // The sandbox flag and the run flag only mean something at Full
      // access; at any other level they are dropped rather than journaled.
      return decodeThreadWithCheckout({
        ...rest,
        ...(autoApprove === true ? { autoApprove } : {}),
      });
    }
    return decodeThreadWithCheckout({
      ...rest,
      permissionPersistence: "project-default",
      // Keep the Full-access-only compatibility bit for older journal readers.
      ...((rest.strict ?? fullAccessSandbox) === true ? { fullAccessSandbox: true } : {}),
      ...(fullAccessRunFlag === true ? { fullAccessRunFlag: true } : {}),
    });
  }

  /**
   * Narrow a starting thread to the profile it was started under. Runs before
   * every authority gate, and returns the permission duration too.
   */
  #profiledAuthority(input: {
    readonly profileId: AgentProfileId | undefined;
    readonly projectId: ProjectId;
    readonly threadId: ThreadId;
    readonly modelId: ProviderModelId;
    readonly requestedExecutionPolicy: ProviderExecutionPolicy;
    readonly requestedPermissionPersistence: PermissionPersistence;
  }): ProfiledThreadAuthority {
    if (input.profileId === undefined) {
      return {
        executionPolicy: input.requestedExecutionPolicy,
        permissionPersistence: input.requestedPermissionPersistence,
        toolConstraints: [],
      };
    }
    const binding = this.#persistence.readAgentProfileBinding?.(input.profileId);
    if (binding === undefined) {
      throw this.#failure("invalid", "The selected agent profile was not found.");
    }
    // An identifier alone says nothing about who owns the profile. A stale
    // multi-Project selection, or a crafted command, could otherwise attach
    // another Project's profile — or another thread's one-off — to this thread.
    if (
      !profileScopeApplies({
        scope: binding.scope,
        mode: THREAD_ROUTE.checkout,
        projectId: String(input.projectId),
        threadId: String(input.threadId),
      })
    ) {
      throw this.#failure(
        "unauthorized",
        `Profile "${binding.profile.displayName}" belongs to another Project, mode, or thread.`,
      );
    }
    const applied = applyProfileToThread({
      profile: binding.profile,
      mode: THREAD_ROUTE.checkout,
      modelId: input.modelId,
      requestedExecutionPolicy: input.requestedExecutionPolicy,
      requestedPermissionPersistence: input.requestedPermissionPersistence,
      projectExecutionPolicy: this.#projectProfileCeiling(
        input.projectId,
        input.requestedExecutionPolicy,
      ),
    });
    if (applied.status === "refused") {
      throw this.#failure(
        applied.code === "authority-escalation" ? "unauthorized" : "invalid",
        applied.reason,
      );
    }
    return {
      executionPolicy: applied.executionPolicy,
      permissionPersistence: applied.permissionPersistence,
      toolConstraints: applied.toolConstraints,
      profileDisplayName: applied.profileDisplayName,
      profileContext: snapshotProfileThreadContext(binding.profile),
    };
  }

  /**
   * Overlay the profile's snapshotted posture, tool allowlist, and context onto
   * a starting thread. Client-supplied snapshot fields are stripped: only the
   * profile the server loaded may write them.
   */
  #threadWithProfiledAuthority(
    thread: ThreadWithCheckout,
    profiled: ProfiledThreadAuthority,
  ): ThreadWithCheckout {
    const {
      toolConstraints: _clientTools,
      profileDisplayName: _clientName,
      profileContext: _clientContext,
      ...rest
    } = thread;
    return decodeThreadWithCheckout({
      ...rest,
      executionPolicy: profiled.executionPolicy,
      permissionPersistence: profiled.permissionPersistence,
      ...profileToolSnapshot(profiled),
      ...profileContextSnapshot(profiled),
    });
  }

  async #requireCreateIssueContexts(
    command: {
      readonly issueContext?: GithubIssueContextRequest | undefined;
      readonly linearIssueContext?: LinearIssueContextRequest | undefined;
      readonly terminalSession?: TerminalSessionImportRequest | undefined;
    },
    projectId: ProjectId,
  ): Promise<{
    readonly github: GithubIssueContextResult | { readonly status: "absent" };
    readonly linear: LinearIssueContextResult | { readonly status: "absent" };
  }> {
    if (command.issueContext !== undefined && command.linearIssueContext !== undefined) {
      throw this.#failure("invalid", "Choose either a GitHub issue or a Linear issue, not both.");
    }
    // The first turn carries one outside source, so a second one would be
    // shown as imported and never reach the model.
    if (
      command.terminalSession !== undefined &&
      (command.issueContext !== undefined || command.linearIssueContext !== undefined)
    ) {
      throw this.#failure(
        "invalid",
        "Choose either an issue or a terminal session to start from, not both.",
      );
    }
    const github = await prepareOptionalIssueContext(
      this.#issueContext,
      command.issueContext,
      new AbortController().signal,
      String(projectId),
    );
    if (github.status === "refused") {
      throw this.#failure(issueContextFailureCategory(github.reason), github.message);
    }
    const linear = await prepareOptionalLinearIssueContext(
      this.#linearIssueContext,
      command.linearIssueContext,
      new AbortController().signal,
    );
    if (linear.status === "refused") {
      throw this.#failure(linearIssueContextFailureCategory(linear.reason), linear.message);
    }
    return { github, linear };
  }

  /**
   * Reads the terminal session a new thread starts from, refusing one from
   * another folder than the Project's. A fork or follow-up already starts
   * from another thread's history, so it cannot also start from a session.
   */
  async #requireTerminalSession(
    request: TerminalSessionImportRequest | undefined,
    projectId: ProjectId,
    inheritedMark: InheritedExternalContentMark | undefined,
  ): Promise<PreparedTerminalSession | undefined> {
    if (request === undefined) return undefined;
    if (inheritedMark !== undefined) {
      throw this.#failure(
        "invalid",
        "A thread made from another thread cannot also start from a terminal session.",
      );
    }
    const project = this.#persistence.readProject?.(projectId);
    if (this.#terminalSessions === undefined || project?.type !== THREAD_ROUTE.checkout) {
      throw this.#failure("unavailable", "Terminal sessions are unavailable for this Project.");
    }
    const prepared = await this.#terminalSessions.prepare(
      request,
      project.binding.canonicalRoot,
      projectId,
    );
    if (prepared.status === "refused") throw this.#failure("invalid", prepared.message);
    return prepared.prepared;
  }

  #bindCreateIssueContexts(
    threadId: string,
    prepared: {
      readonly github: GithubIssueContextResult | { readonly status: "absent" };
      readonly linear: LinearIssueContextResult | { readonly status: "absent" };
    },
    command: {
      readonly issueContext?: GithubIssueContextRequest | undefined;
      readonly linearIssueContext?: LinearIssueContextRequest | undefined;
    },
  ): void {
    if (prepared.github.status === "ready" && command.issueContext !== undefined) {
      try {
        this.#issueContext?.bindCreatedThread({
          threadId,
          framed: prepared.github.framed,
          request: command.issueContext,
        });
      } catch {
        // The thread is already journaled; taint recording must not invert create.
      }
    }
    if (prepared.linear.status === "ready" && command.linearIssueContext !== undefined) {
      try {
        this.#linearIssueContext?.bindCreatedThread({
          threadId,
          framed: prepared.linear.framed,
          request: command.linearIssueContext,
        });
      } catch {
        // The thread is already journaled; taint recording must not invert create.
      }
    }
    // A thread made from an issue works on that issue: link the two, so the
    // host and the agent may keep it current. Like the mark above, a failed
    // link must not undo the thread it belongs to.
    try {
      if (prepared.github.status === "ready" && command.issueContext !== undefined) {
        this.#linkedIssues?.link(
          threadId,
          {
            forge: "github",
            owner: command.issueContext.owner,
            repository: command.issueContext.name,
            number: command.issueContext.number,
            ...(prepared.github.host === "github.com" ? {} : { host: prepared.github.host }),
          },
          "created-from",
        );
      }
      const identifier =
        prepared.linear.status === "ready" ? prepared.linear.identifier : undefined;
      if (identifier !== undefined && command.linearIssueContext !== undefined) {
        this.#linkedIssues?.link(
          threadId,
          { forge: "linear", identifier, issueId: command.linearIssueContext.id },
          "created-from",
        );
      }
    } catch {
      // The person can still link it by hand from the thread.
    }
  }

  /**
   * The managed creation a fork stands for. It carries the source's provider,
   * model, and delivery outcome on a branch of its own, starts approval-gated
   * whatever the source holds — a new thread has no approval receipt — and
   * inherits no profile, running turn, or pending outcome proposal.
   */
  async #forkCreation(
    authenticatedWindowId: WindowId,
    command: ForkCheckoutThreadCommand,
  ): Promise<{
    readonly command: Extract<
      CheckoutThreadCommand,
      { readonly kind: typeof THREAD_COMMAND.checkout.createManaged }
    >;
    readonly files: CodeForkFiles;
  }> {
    if (this.#forkPoints === undefined) {
      throw this.#failure("unavailable", "This thread cannot be forked.");
    }
    const source = this.#persistence.readThreadWithCheckout(command.sourceThreadId);
    if (source === undefined) throw this.#failure("invalid", "The thread to fork was not found.");
    await this.#authorizeThread(authenticatedWindowId, source);
    const sourceCheckout = this.#persistence.readCodeCheckout(source.checkoutId);
    if (
      sourceCheckout?.kind === "managed-worktree" &&
      source.linkedCheckouts !== undefined &&
      source.linkedCheckouts.length > 0
    ) {
      throw this.#failure(
        "conflict",
        "Forking a multi-repository worktree thread is not supported yet. Start a new worktree thread with the repositories you want instead.",
      );
    }
    const point = await this.#forkPoints.resolve(
      authenticatedWindowId,
      source,
      command.throughOperationId,
    );
    if (point.status === "refused") {
      throw this.#failure(
        point.reason === "unavailable" ? "unavailable" : "conflict",
        FORK_REFUSALS[point.reason],
      );
    }
    const { proposedOutcome: _pending, ...deliveryTarget } = source.deliveryTarget;
    let managed: CheckoutThreadCommand;
    try {
      managed = decodeCheckoutThreadCommand({
        kind: THREAD_COMMAND.checkout.createManaged,
        threadId: command.threadId,
        projectId: source.projectId,
        bindingRevisionId: source.bindingRevisionId,
        title: command.title,
        ...(source.workingFolderId === undefined
          ? {}
          : {
              workingFolderId: source.workingFolderId,
              workingDirectory: source.workingDirectory ?? decodeThreadWorkingDirectory("."),
            }),
        providerInstanceId: source.providerInstanceId,
        modelId: source.modelId,
        ...(source.modelOptionValues === undefined
          ? {}
          : { modelOptionValues: source.modelOptionValues }),
        executionPolicy: "approval-gated",
        permissionPersistence: "current-session",
        deliveryTarget: {
          ...deliveryTarget,
          branchIntent: deriveDeliveryBranch({
            baseBranch: deliveryTarget.branchIntent,
            shortId: String(command.threadId).replace(/-/g, "").slice(0, 12),
            prefix: resolveWorktreeSettingsForProject(
              this.#persistence.readCheckoutSettings()?.settings.worktrees,
              source.projectId,
            ).branchPrefix,
          }),
        },
        sourceBranch: deliveryTarget.branchIntent,
        startFromOrigin: false,
        sourceRevision: point.head,
        forkedFrom: {
          threadId: command.sourceThreadId,
          throughOperationId: command.throughOperationId,
        },
      });
    } catch {
      throw this.#failure("invalid", "This thread cannot be forked.");
    }
    if (managed.kind !== THREAD_COMMAND.checkout.createManaged) {
      throw this.#failure("invalid", "This thread cannot be forked.");
    }
    return { command: managed, files: point.files };
  }

  /**
   * A fork origin names a thread the host holds, in the same Project, other
   * than the new thread itself. The renderer supplies it; the host must not
   * take it on trust, because the first turn reads the named thread's history.
   *
   * The provider the new thread starts on may not be able to take up the
   * source's own session at the fork point, and which can is only known once
   * its first turn runs. The text handoff is what every fork can fall back to,
   * so a fork whose handoff cannot be built now is refused here, before a
   * worktree or thread exists, rather than created to answer from nothing.
   *
   * Returns the mark the new thread must start with when its source is
   * marked with outside content (`#journalNewThread`).
   */
  #requireForkOrigin(
    projectId: string,
    threadId: string,
    forkedFrom: CheckoutForkOrigin | undefined,
  ): InheritedExternalContentMark | undefined {
    if (forkedFrom === undefined) return undefined;
    if (String(forkedFrom.threadId) === String(threadId)) {
      throw this.#failure("invalid", "A thread cannot be forked from itself.");
    }
    const parent = this.#persistence.readThreadWithCheckout(forkedFrom.threadId);
    if (parent === undefined || String(parent.projectId) !== String(projectId)) {
      throw this.#failure("invalid", "A fork must come from a thread in the same Project.");
    }
    const handoff = selectCodeForkHandoff(this.#forkConversation, {
      source: parent,
      origin: forkedFrom,
      projectId: parent.projectId,
    });
    if (handoff.status === "refused") {
      throw this.#failure(
        handoff.reason === "unsupported" ? "unavailable" : "conflict",
        CODE_FORK_HANDOFF_REFUSALS[handoff.reason],
      );
    }
    if (!handoff.selection.source.externalContentIngested) return undefined;
    return {
      sourceLabel: "code-fork",
      contentReference: `code-fork-${String(forkedFrom.threadId)}-${String(forkedFrom.throughOperationId)}`,
    };
  }

  /**
   * A fork or a restore copies its source's conversation (a harness fork its
   * tool results too), and a follow-up carries text an agent wrote on its
   * source, so what the source read is in the new thread's context from its
   * first turn. The mark goes on before the thread, in one journal unit with
   * it (`journalWithInheritedMark`); a mark that cannot be journaled refuses
   * the creation.
   */
  #journalNewThread(
    threadId: ThreadId,
    inheritedMark: InheritedExternalContentMark | undefined,
    journalThread: () => void,
    forkedFrom?: CheckoutForkOrigin,
  ): void {
    const journaled = journalWithInheritedMark({
      journal: this.#persistence.journal,
      record: this.#recordExternalContentIngestion,
      threadId: String(threadId),
      mark: inheritedMark,
      correlationId: () => this.#uuid(),
      journalThread,
    });
    if (journaled.status === "refused") {
      throw this.#failure("unavailable", INHERITED_MARK_REFUSAL);
    }
    // The apps the carried calls drew follow the fork. They are evidence of
    // what the source showed, not the fork's own record, so a copy that
    // fails leaves the fork as it is.
    if (forkedFrom !== undefined) {
      try {
        this.#forkConnectorApps?.({
          sourceThreadId: forkedFrom.threadId,
          forkThreadId: threadId,
          throughOperationId: String(forkedFrom.throughOperationId),
        });
      } catch {
        // The fork stands without the source's apps.
      }
    }
  }

  /**
   * Why a command that names a pull request is refused on a GitLab Project.
   * A link or an unlink would record a GitHub identity for a GitLab one, and no
   * done-when check reads GitLab. Refuse both before recording a GitHub target.
   */
  async #gitlabPullRequestRefusal(
    thread: ThreadWithCheckout,
    command: CheckoutThreadCommand,
  ): Promise<string | undefined> {
    const reason =
      command.kind === THREAD_COMMAND.checkout.linkPullRequest
        ? GITLAB_LINK_REFUSAL
        : command.kind === THREAD_COMMAND.checkout.unlinkPullRequest
          ? GITLAB_UNLINK_REFUSAL
          : command.kind === THREAD_COMMAND.checkout.setCoordinatorDoneWhen &&
              command.doneWhen?.items.some((item) => item.kind !== "thread-done") === true
            ? GITLAB_DONE_WHEN_REFUSAL
            : undefined;
    if (reason === undefined || this.#projectForge === undefined) return undefined;
    const forge = await this.#projectForge(thread.projectId).catch(() => undefined);
    return forge === "gitlab" ? reason : undefined;
  }

  #failure(
    category: CheckoutThreadFailure["category"],
    message: string,
    threadIds?: ReadonlyArray<ThreadId>,
  ): CheckoutThreadServiceError {
    return new CheckoutThreadServiceError(
      decodeCheckoutThreadFailure({
        category,
        message,
        ...(threadIds === undefined ? {} : { threadIds }),
      }),
    );
  }
}

export type { CodeFileSaveResult };

/*
 * A thread record goes into the journal, which refuses any field holding
 * `undefined`. Switching to another model used to write `modelOptionValues:
 * undefined`, and every model switch in an existing thread then failed with a
 * generic service error. The options are left out instead.
 */
function withoutModelOptionValues(thread: ThreadWithCheckout): ThreadWithCheckout {
  const { modelOptionValues: _dropped, ...rest } = thread;
  return rest;
}

function browsedFileKey(
  threadId: ThreadId,
  checkoutId: CodeCheckoutId,
  fileId: CodeFileId,
): string {
  return `${String(threadId)}:${String(checkoutId)}:${String(fileId)}`;
}

const FORK_REFUSALS: Readonly<
  Record<Exclude<CodeForkPoint, { readonly status: "resolved" }>["reason"], string>
> = {
  "not-found": "That reply is not part of this thread.",
  "not-settled": "Fork from a reply that has finished.",
  unrecorded:
    "Octant did not record the files at that point, so it cannot fork there. Fork from a later reply.",
  "no-commits": "This repository has no commits yet, so a fork has nowhere to start.",
  unavailable: "The thread's checkout is unavailable right now, so it cannot be forked.",
};

/** One pending invalidation per root bounds slow readers without losing staleness. */
async function* multiplexFileChanges(
  sources: ReadonlyArray<{
    readonly folder?: CodeRelativePath;
    readonly stream: AsyncIterable<CodeFileChangeNotice>;
  }>,
  signal: AbortSignal,
  stop: () => void,
): AsyncGenerator<CodeFileChangeNotice> {
  const pending = new Map<string, CodeFileChangeNotice>();
  let ended = signal.aborted;
  let wake: (() => void) | undefined;
  const changed = () => {
    const resume = wake;
    wake = undefined;
    resume?.();
  };
  const end = () => {
    ended = true;
    if (signal.aborted) pending.clear();
    changed();
  };
  signal.addEventListener("abort", end, { once: true });
  const readers = sources.map(async ({ folder, stream }) => {
    try {
      for await (const notice of stream) {
        if (ended) break;
        const key = folder ?? ".";
        pending.set(key, pending.has(key) ? { ...notice, paths: [], truncated: true } : notice);
        changed();
      }
    } catch {
      // An ended constituent invalidates this connection; readers reconnect and reconcile.
    } finally {
      end();
      stop();
    }
  });
  try {
    while (!ended || pending.size > 0) {
      const first = pending.entries().next().value;
      if (signal.aborted) return;
      if (first !== undefined) {
        pending.delete(first[0]);
        yield first[1];
      } else
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
    }
  } finally {
    signal.removeEventListener("abort", end);
    stop();
    await Promise.allSettled(readers);
  }
}

/**
 * The thread's latest provider turn failed. A retry or the next message starts
 * a newer provider turn, which replaces it. A turn a restart cut off is
 * `interrupted`, and a fork copies the conversation, not its works, so neither
 * reads as failed.
 */
function latestTurnFailedFact(works: ReadonlyArray<ProjectedCheckoutRuntimeWork>): {
  readonly latestTurnFailed?: true;
  readonly stoppedTurnId?: CheckoutRuntimeWorkId;
} {
  const latest = works.findLast(({ work }) => work.kind === "provider-turn")?.work;
  return latest?.state === "failed" ? { latestTurnFailed: true, stoppedTurnId: latest.id } : {};
}
