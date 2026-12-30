import { threadCommandDecoder, threadCommandKind } from "./threadCommandSchema";
import { THREAD_COMMAND } from "./threadProtocol";
import {
  ThreadFields,
  ThreadWorkspaceFields,
  ThreadLifecycleWithoutCheckout,
} from "./threadFields";
import { ThreadId } from "./threadId";
import { Effect, Schema } from "effect";
import { NonEmptyTrimmedString, PositiveInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { AggregateVersion, GlobalSequence, UtcTimestamp } from "./events";
import { ThreadReadStateFields } from "./threadReadPositions";
import { ThreadReopenFields, ThreadLimitedFields, ThreadTurnFailedFields } from "./threadRest";
import { CoordinatorProgressFields, ThreadLiveTurnFields } from "./threadLiveTurn";
import { GithubIssueContextRequest } from "./githubIssueContext";
import { TerminalSessionImportRequest } from "./terminalSessions";
import { LinearIssueContextRequest } from "./linearIssueContext";
import { HostId } from "./host";
import { ThreadWorkingDirectory, ProjectWorkingFolderId } from "./workingDirectory";
import { ProjectId } from "./projects";
import { BindingRevisionId } from "./projects";
import { WorkStatusDatedItem } from "./workProjectStatus";
import {
  ProviderInstanceId,
  ProviderModelId,
  ProviderModelOptionValues,
  ProviderResumeCursor,
  ProviderSessionId,
} from "./providers";
import { ProviderNativeSessionId } from "./providerNativeSession";
import { ThreadHelperModel } from "./threadHelperModel";
import { BrowserProfileChoice } from "./projectBrowser";
import { ThreadDocumentDelivery } from "./threadToolSteps";
import { AutoReviewer } from "./shield";
import {
  CoordinatorOpenWorkerLimit,
  CoordinatorStartingByProject,
  CoordinatorStartingChoice,
} from "./coordinator";

const brandedUuid = <B extends string>(brand: Parameters<typeof Schema.brand<B>>[0]) =>
  Schema.String.pipe(Schema.check(Schema.isGUID()), Schema.brand<B>(brand));

/**
 * Where a forked folder thread came from: the source thread and the turn it was
 * forked through. Same brand as the turn request id, declared here because
 * the turn contracts build on this file.
 */
export const FolderForkOrigin = Schema.Struct({
  threadId: ThreadId,
  throughRequestId: Schema.String.pipe(
    Schema.check(Schema.isGUID()),
    Schema.brand("FolderTurnRequestId"),
  ),
  /** Source turns the fork carried, oldest first, through the fork point. */
  carriedTurnCount: PositiveInt,
});
export type FolderForkOrigin = typeof FolderForkOrigin.Type;

/**
 * A note a person recorded with their Done mark on a named Work delivery
 * target. Present only when they wrote one; the mark itself is
 * `completionConfirmed`.
 */
export const FolderThreadCompletionEvidence = Schema.Struct({
  deliveryTarget: NonEmptyTrimmedString,
  satisfactionEvidence: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(4096)),
});
export type FolderThreadCompletionEvidence = typeof FolderThreadCompletionEvidence.Type;

/**
 * The levels Work's defaults (Settings › Threads, and a folder Project's start
 * mode) offer: every Work level, Plan included (maintainer decision,
 * 2026-11-21), so a new thread may start read-only.
 */
export const FolderDefaultAccess = Schema.Literals([
  "ask-first",
  "auto-accept-edits",
  "auto",
  "full-access",
  "plan",
]);
export type FolderDefaultAccess = typeof FolderDefaultAccess.Type;

/**
 * The guardrail level a folder thread runs at, in the words a checkout thread's
 * mode picker uses: Work and Code share one capability set (shell, Git, file
 * writes, local tools) and differ only in what they show. At `ask-first` the
 * person answers for anything with effects, as the provider judges it: a
 * command it knows only reads, or one the person's own provider rules allow,
 * runs without asking. `auto-accept-edits` is the same with edits inside the
 * Project folder waived, `auto` lets the provider's own reviewer answer (a
 * provider without one asks first), `full-access` runs with no sandbox and no
 * prompts, and `plan` is Code's read-only Plan: the agent looks and proposes
 * and changes nothing. Plan may also be where a new thread starts. The first
 * two are what Work threads recorded before the levels were shared, so older
 * journals replay unchanged.
 */
export const FolderThreadAccess = Schema.Literals([
  "ask-first",
  "auto-accept-edits",
  "auto",
  "full-access",
  "plan",
]);
export type FolderThreadAccess = typeof FolderThreadAccess.Type;

/**
 * The level a folder thread in Plan returns to when the person approves its
 * plan: a guarded level, never Full access, which only the person chooses.
 */
export const WorkPlanReturnAccess = Schema.Literals(["ask-first", "auto-accept-edits", "auto"]);
export type WorkPlanReturnAccess = typeof WorkPlanReturnAccess.Type;

/** The access a folder thread starts with when nothing else is set. */
export const DEFAULT_FOLDER_THREAD_ACCESS: FolderDefaultAccess = "ask-first";

/**
 * The provider session begun outside Octant that an empty folder thread was
 * started from, with what its first turn must still match to resume it: the
 * provider, model, Project binding and folder the host adopted it under. The
 * cursor is the host's own resume record, as a turn's is.
 */
export const FolderThreadAdoptedSession = Schema.Struct({
  nativeSessionId: ProviderNativeSessionId,
  providerSessionId: ProviderSessionId,
  resumeCursor: ProviderResumeCursor,
  providerInstanceId: ProviderInstanceId,
  modelId: ProviderModelId,
  bindingRevisionId: BindingRevisionId,
  workingDirectory: ThreadWorkingDirectory,
  workingFolderId: Schema.optional(ProjectWorkingFolderId),
});
export type FolderThreadAdoptedSession = typeof FolderThreadAdoptedSession.Type;

export const ThreadDocumentFields = {
  completionConfirmed: Schema.optional(Schema.Boolean),
  completionEvidence: Schema.optional(FolderThreadCompletionEvidence),
  /**
   * The level this thread runs at: taken from Work settings when it was
   * created, and changed from its composer since. A thread journaled before
   * access existed decodes as ask-first, which is what it had.
   */
  access: FolderThreadAccess.pipe(
    Schema.withDecodingDefaultType(Effect.succeed(DEFAULT_FOLDER_THREAD_ACCESS)),
  ),
  /**
   * The level the thread returns to when the person approves its plan,
   * recorded while the thread is in Plan and dropped when it leaves; never
   * Full access. Same meaning as `ThreadWithCheckout.planReturnPolicy`.
   */
  planReturnAccess: Schema.optional(WorkPlanReturnAccess),
  /**
   * Set when the person started this thread from a provider session begun
   * outside Octant: its first turn resumes that session. Journaled only on a
   * thread with no turn yet; absent on every other thread.
   */
  adoptedSession: Schema.optional(FolderThreadAdoptedSession),
} as const;

/** Compatibility codec for the existing Work API and journal. */
export const ThreadWithFolderGrant = Schema.Struct({
  ...ThreadFields,
  ...ThreadWorkspaceFields,
  projectId: ProjectId,
  lifecycle: ThreadLifecycleWithoutCheckout,
  bindingRevisionId: Schema.optional(BindingRevisionId),
  /** Present on a fork: the thread and turn its carried conversation came from. */
  forkedFrom: Schema.optional(FolderForkOrigin),
  ...ThreadDocumentFields,
});
export type ThreadWithFolderGrant = typeof ThreadWithFolderGrant.Type;

const FolderThreadCommandFields = {
  threadId: ThreadId,
  expectedVersion: AggregateVersion,
} as const;

export const CreateFolderThreadCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.folder.create),
  /** An explicit initial level, admitted and journaled with creation. */
  access: Schema.optional(FolderThreadAccess),
  threadId: ThreadId,
  projectId: ProjectId,
  title: NonEmptyTrimmedString,
  providerInstanceId: ProviderInstanceId,
  modelId: ProviderModelId,
  modelOptionValues: Schema.optional(ProviderModelOptionValues),
  hostId: HostId,
  /** Exact Project binding revision the renderer observed before create. */
  bindingRevisionId: BindingRevisionId,
  /** Confined working directory relative to the Project root; defaults to `.`. */
  workingDirectory: Schema.optional(ThreadWorkingDirectory),
  workingFolderId: Schema.optional(ProjectWorkingFolderId),
  issueContext: Schema.optional(GithubIssueContextRequest),
  linearIssueContext: Schema.optional(LinearIssueContextRequest),
  /** A terminal session in the Project's folder the thread starts from. */
  terminalSession: Schema.optional(TerminalSessionImportRequest),
  /**
   * Opt-in sandbox when the thread's access is Full access; the create route
   * clamps it off at every other level.
   */
  fullAccessSandbox: Schema.optional(Schema.Boolean),
  /** Strict for this thread; absent follows its Project and Settings. */
  strict: Schema.optional(Schema.Boolean),
  /** The person passed the per-run `octant agent --full-access` flag. */
  fullAccessRunFlag: Schema.optional(Schema.Literal(true)),
  /**
   * The person's choice for this thread's helpers, made on the start screen
   * beside its model. Only a person may send it, and the host checks it as a
   * later change.
   */
  helperModel: Schema.optional(ThreadHelperModel),
});
export type CreateFolderThreadCommand = typeof CreateFolderThreadCommand.Type;

/**
 * Start a second folder thread that carries this thread's conversation through
 * one turn. The source is untouched; the host picks the turns, provider and
 * model from its own records and starts the fork at Ask first.
 */
export const ForkFolderThreadCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.folder.fork),
  /** The new thread's id. */
  threadId: ThreadId,
  sourceThreadId: ThreadId,
  throughRequestId: Schema.String.pipe(
    Schema.check(Schema.isGUID()),
    Schema.brand("FolderTurnRequestId"),
  ),
  title: NonEmptyTrimmedString,
});
export type ForkFolderThreadCommand = typeof ForkFolderThreadCommand.Type;

export const RenameFolderThreadCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.folder.rename),
  ...FolderThreadCommandFields,
  title: NonEmptyTrimmedString,
});
export type RenameFolderThreadCommand = typeof RenameFolderThreadCommand.Type;

export const ChangeFolderThreadLifecycleCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.folder.changeLifecycle),
  ...FolderThreadCommandFields,
  lifecycle: Schema.Literals(["active", "archived"]),
});
export type ChangeFolderThreadLifecycleCommand = typeof ChangeFolderThreadLifecycleCommand.Type;

/** Pin the thread to the top of the sidebar, or unpin it. */
export const PinFolderThreadCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.folder.pin),
  ...FolderThreadCommandFields,
  pinned: Schema.Boolean,
});
export type PinFolderThreadCommand = typeof PinFolderThreadCommand.Type;

/**
 * Put a finished thread away without archiving it. The host refuses while a
 * turn is running or the thread waits on the person, so a thread never
 * disappears with work in flight.
 */
export const CompleteFolderThreadCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.folder.complete),
  ...FolderThreadCommandFields,
});
export type CompleteFolderThreadCommand = typeof CompleteFolderThreadCommand.Type;
/** Choose whether the host may settle this thread on its own. `default` lifts Never. */
export const SetFolderThreadAutoSettleCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.folder.setAutoSettle),
  ...FolderThreadCommandFields,
  autoSettle: Schema.Literals(["default", "never"]),
});
export type SetFolderThreadAutoSettleCommand = typeof SetFolderThreadAutoSettleCommand.Type;
export const ReopenFolderThreadCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.folder.reopen),
  ...FolderThreadCommandFields,
  /** An Undo of the Settle just made; see {@link ThreadReopenFields}. */
  ...ThreadReopenFields,
});
export type ReopenFolderThreadCommand = typeof ReopenFolderThreadCommand.Type;
/** Hide the thread until `until`; the host refuses a wake time that is not ahead. */
export const SnoozeFolderThreadCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.folder.snooze),
  ...FolderThreadCommandFields,
  until: UtcTimestamp,
});
export type SnoozeFolderThreadCommand = typeof SnoozeFolderThreadCommand.Type;
export const WakeFolderThreadCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.folder.wake),
  ...FolderThreadCommandFields,
});
export type WakeFolderThreadCommand = typeof WakeFolderThreadCommand.Type;
/**
 * Hide the thread until the current usage-limited stop's declared reset. The
 * host derives the wake time from the journaled limit fact rather than the
 * caller's clock and refuses when there is no current stop or its reset is
 * unknown or already past. Carries no `until`: the client never supplies it.
 */
export const SnoozeFolderThreadAtUsageResetCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.folder.snoozeAtUsageReset),
  ...FolderThreadCommandFields,
});
export type SnoozeFolderThreadAtUsageResetCommand =
  typeof SnoozeFolderThreadAtUsageResetCommand.Type;

/**
 * A person marks the folder thread Done. The mark is final; it needs no evidence
 * text. Only a person may send it: the host refuses it from a routine or
 * anything else acting as the host, and Code has no such command.
 */
export const ConfirmFolderThreadCompletionCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.folder.confirmCompletion),
  ...FolderThreadCommandFields,
  /** The thread title at the time of the legacy action. */
  deliveryTarget: NonEmptyTrimmedString,
  /**
   * An optional note on what was delivered. Clients before the mark became
   * final always sent one; the host records it when present.
   */
  satisfactionEvidence: Schema.optional(
    Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(4096)),
  ),
});
export type ConfirmFolderThreadCompletionCommand = typeof ConfirmFolderThreadCompletionCommand.Type;

export const ChangeFolderThreadWorkingDirectoryCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.folder.changeWorkingDirectory),
  ...FolderThreadCommandFields,
  workingDirectory: ThreadWorkingDirectory,
  workingFolderId: Schema.optional(ProjectWorkingFolderId),
});
export type ChangeFolderThreadWorkingDirectoryCommand =
  typeof ChangeFolderThreadWorkingDirectoryCommand.Type;

/**
 * Files a folder thread into another folder Project whose folder is the thread's
 * folder or contains it. The thread keeps its kind, history and access; the
 * host refuses any other Project and a thread with a turn in flight.
 */
export const MoveFolderThreadCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.folder.move),
  ...FolderThreadCommandFields,
  projectId: ProjectId,
});
export type MoveFolderThreadCommand = typeof MoveFolderThreadCommand.Type;

export const ChangeFolderThreadProviderCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.folder.changeProvider),
  ...FolderThreadCommandFields,
  providerInstanceId: ProviderInstanceId,
  modelId: ProviderModelId,
  modelOptionValues: Schema.optional(ProviderModelOptionValues),
});
export type ChangeFolderThreadProviderCommand = typeof ChangeFolderThreadProviderCommand.Type;

/**
 * The person moves the thread to another account (provider instance) of the
 * same provider, keeping its model. The host accepts it only from the person
 * and only while no turn runs; the next turn starts on the new account with
 * the disclosed conversation handoff.
 */
export const MoveFolderThreadAccountCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.folder.moveAccount),
  ...FolderThreadCommandFields,
  providerInstanceId: ProviderInstanceId,
});
export type MoveFolderThreadAccountCommand = typeof MoveFolderThreadAccountCommand.Type;

/**
 * The person's "when this account hits its usage limit, hand off to" choice
 * for the thread. Absent `providerInstanceId` turns it off.
 */
export const SetFolderThreadUsageLimitHandoffCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.folder.setUsageLimitHandoff),
  ...FolderThreadCommandFields,
  providerInstanceId: Schema.optional(ProviderInstanceId),
  /** "And continue there"; `false` clears it, absent keeps it for the same account. */
  continuesTurn: Schema.optional(Schema.Boolean),
});
export type SetFolderThreadUsageLimitHandoffCommand =
  typeof SetFolderThreadUsageLimitHandoffCommand.Type;

export const ChangeFolderThreadBrowserProfileCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.folder.changeBrowserProfile),
  ...FolderThreadCommandFields,
  browserTaskProfile: BrowserProfileChoice,
});
export type ChangeFolderThreadBrowserProfileCommand =
  typeof ChangeFolderThreadBrowserProfileCommand.Type;

/**
 * Chooses how this thread delivers documents. Turning on `native-artifacts`
 * enables the provider runtime's usage telemetry for the thread's turns, so
 * only a person at a window on this host may choose it; a paired device may
 * choose Canvas.
 */
export const ChangeFolderThreadDocumentDeliveryCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.folder.changeDocumentDelivery),
  ...FolderThreadCommandFields,
  documentDelivery: ThreadDocumentDelivery,
});
export type ChangeFolderThreadDocumentDeliveryCommand =
  typeof ChangeFolderThreadDocumentDeliveryCommand.Type;

/**
 * Moves a folder thread to another guardrail level from its composer, as a Code
 * thread switches mode. The next turn runs at the new level; a running turn
 * keeps the one it started with. Raising a thread to Full access is chosen at
 * a window on this host; a paired device may lower one. A separately verified
 * owner-device unlock can change the level through the owner posture route.
 */
export const ChangeFolderThreadAccessCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.folder.changeAccess),
  ...FolderThreadCommandFields,
  access: FolderThreadAccess,
  /**
   * Set only with `access: "plan"`: the level the thread returns to when the
   * person approves its plan. Absent, the host records the level the thread
   * leaves, or Ask first when it leaves Full access.
   */
  planReturnAccess: Schema.optional(WorkPlanReturnAccess),
  /**
   * The opt-in sandbox at Full access, chosen with the level. Absent keeps
   * the thread's current choice; the host drops it at any other level.
   */
  fullAccessSandbox: Schema.optional(Schema.Boolean),
  /**
   * The person passed `octant agent`'s per-run Full access flag; only with
   * `access: "full-access"`, and only from a window on this host.
   */
  fullAccessRunFlag: Schema.optional(Schema.Literal(true)),
  /**
   * Strict, chosen with the level at any level. Absent keeps the thread's
   * current choice; null returns it to its Project's and Settings' default.
   */
  strict: Schema.optional(Schema.NullOr(Schema.Boolean)),
});
export type ChangeFolderThreadAccessCommand = typeof ChangeFolderThreadAccessCommand.Type;

/**
 * Opts this thread into resuming a usage-limited turn when the provider's
 * declared reset arrives. The server reads the limit and reset from the
 * journaled turn rather than trusting the command, and journals the opt-in on
 * the thread's stream so every client and the host scheduler see it.
 */
export const ScheduleFolderUsageResumeCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.folder.scheduleUsageResume),
  ...FolderThreadCommandFields,
  // Folder turns depend on the access schema here, so keep the turn brand inline.
  turnId: brandedUuid("FolderTurnId"),
});
export type ScheduleFolderUsageResumeCommand = typeof ScheduleFolderUsageResumeCommand.Type;

/**
 * Withdraws the thread's pending usage-resume opt-in before it fires.
 */
export const CancelFolderUsageResumeCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.folder.cancelUsageResume),
  ...FolderThreadCommandFields,
});
export type CancelFolderUsageResumeCommand = typeof CancelFolderUsageResumeCommand.Type;

/**
 * Defaults for new folder threads: the model a new thread starts on and the
 * access it starts with. A thread keeps what it started with; changing these
 * never changes a thread that already exists.
 */
export const FolderSettings = Schema.Struct({
  defaultProviderInstanceId: Schema.optional(ProviderInstanceId),
  defaultModelId: Schema.optional(ProviderModelId),
  defaultAccess: FolderDefaultAccess,
  /** New folder threads at Full access keep the sandbox. Absent is off. */
  defaultFullAccessSandbox: Schema.optional(Schema.Boolean),
  /** Strict for folder threads whose thread and Project did not choose. Absent is off. */
  defaultStrict: Schema.optional(Schema.Boolean),
  /**
   * Who answers a folder thread's prompts at Auto when no Project overrides it.
   * Absent uses the provider's own reviewer where it has one.
   */
  autoReviewer: Schema.optional(AutoReviewer),
  /**
   * Settings › Threads › Continue after restart: whether the host continues, by
   * itself, a folder turn a restart cut off. Absent is on, which is also what a
   * store persisted before the switch existed reads as.
   */
  restartContinuation: Schema.optional(Schema.Boolean),
  /**
   * Whether a Work coordinator at Full access starts workers without asking or
   * proposes them for approval. Absent defaults to starting without asking at
   * Full access; coordinators below Full access always propose.
   */
  coordinatorStarting: Schema.optional(CoordinatorStartingChoice),
  /** Per-Project overrides of {@link coordinatorStarting}, keyed by Project id. */
  coordinatorStartingByProject: Schema.optional(CoordinatorStartingByProject),
  /** Maximum open workers per Work coordinator. Absent uses the default (6). */
  coordinatorOpenWorkerLimit: Schema.optional(CoordinatorOpenWorkerLimit),
  version: AggregateVersion,
  updatedAt: UtcTimestamp,
}).check(
  Schema.makeFilter(
    (settings) =>
      (settings.defaultProviderInstanceId === undefined) ===
      (settings.defaultModelId === undefined),
  ),
);
export type FolderSettings = typeof FolderSettings.Type;

export const UpdateFolderSettingsCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.folder.updateSettings),
  expectedVersion: AggregateVersion,
  defaultProviderInstanceId: Schema.optional(ProviderInstanceId),
  defaultModelId: Schema.optional(ProviderModelId),
  defaultAccess: FolderDefaultAccess,
  /** Absent keeps the stored choice. */
  defaultFullAccessSandbox: Schema.optional(Schema.Boolean),
  /** Absent keeps the stored choice. */
  defaultStrict: Schema.optional(Schema.Boolean),
  /** Absent keeps the stored choice. */
  autoReviewer: Schema.optional(AutoReviewer),
  /** Absent keeps the stored choice. */
  restartContinuation: Schema.optional(Schema.Boolean),
  /** Absent keeps the stored choice. */
  coordinatorStarting: Schema.optional(CoordinatorStartingChoice),
  /** Absent keeps the stored choice. */
  coordinatorStartingByProject: Schema.optional(CoordinatorStartingByProject),
  /** Absent keeps the stored choice. */
  coordinatorOpenWorkerLimit: Schema.optional(CoordinatorOpenWorkerLimit),
}).check(
  Schema.makeFilter(
    (command) =>
      (command.defaultProviderInstanceId === undefined) === (command.defaultModelId === undefined),
  ),
);
export type UpdateFolderSettingsCommand = typeof UpdateFolderSettingsCommand.Type;

/** The thread's Continue after restart switch; only a person at a local window. */
export const SetFolderThreadRestartContinuationCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.folder.setRestartContinuation),
  ...FolderThreadCommandFields,
  continueAfterRestart: Schema.Boolean,
});
export type SetFolderThreadRestartContinuationCommand =
  typeof SetFolderThreadRestartContinuationCommand.Type;

/** The thread's Wake when a message arrives switch; only a person at a local window. */
export const SetFolderThreadMessageWakeCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.folder.setMessageWake),
  ...FolderThreadCommandFields,
  wake: Schema.Boolean,
});
export type SetFolderThreadMessageWakeCommand = typeof SetFolderThreadMessageWakeCommand.Type;

/**
 * The person's choice of which model this thread's helpers run on. Leaving
 * `helperModel` out returns the thread to Settings. Only a person sends it,
 * at a window or on a device they paired; no agent does. Refused on a
 * coordinator and on a worker.
 */
export const SetFolderThreadHelperModelCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.folder.setHelperModel),
  ...FolderThreadCommandFields,
  helperModel: Schema.optional(ThreadHelperModel),
});
export type SetFolderThreadHelperModelCommand = typeof SetFolderThreadHelperModelCommand.Type;

/** A worker thread's Wake for coordinator switch; only a person at a local window or paired device. */
export const SetFolderThreadCoordinatorWakeCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.folder.setCoordinatorWake),
  ...FolderThreadCommandFields,
  wake: Schema.Boolean,
});
export type SetFolderThreadCoordinatorWakeCommand =
  typeof SetFolderThreadCoordinatorWakeCommand.Type;

/** Durable aggregate holding one active folder Project's lasting conversation binding. */
export const FOLDER_PROJECT_CONVERSATION_AGGREGATE_TYPE = "work-project-conversation";
export const FOLDER_PROJECT_CONVERSATION_BOUND_EVENT = "folder.project-conversation-bound@1";

export const FolderProjectConversationBound = Schema.Struct({
  projectId: ProjectId,
  threadId: ThreadId,
  boundAt: UtcTimestamp,
});
export type FolderProjectConversationBound = typeof FolderProjectConversationBound.Type;
export const decodeWorkProjectConversationBound = Schema.decodeUnknownSync(
  FolderProjectConversationBound,
  STRICT_DECODE_OPTIONS,
);

/**
 * Opens or lazily binds an active folder Project's lasting conversation.
 * Binding happens at expected version 0 in the same journal transaction as
 * thread creation so concurrent opens resolve one conversation.
 */
export const OpenFolderProjectConversationCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.folder.openProjectConversation),
  projectId: ProjectId,
  model: Schema.optional(
    Schema.Struct({
      providerInstanceId: ProviderInstanceId,
      modelId: ProviderModelId,
    }),
  ),
});
export type OpenFolderProjectConversationCommand = typeof OpenFolderProjectConversationCommand.Type;

export const FolderThreadCommand = Schema.Union([
  CreateFolderThreadCommand,
  OpenFolderProjectConversationCommand,
  ForkFolderThreadCommand,
  RenameFolderThreadCommand,
  ChangeFolderThreadLifecycleCommand,
  PinFolderThreadCommand,
  CompleteFolderThreadCommand,
  SetFolderThreadAutoSettleCommand,
  ReopenFolderThreadCommand,
  SnoozeFolderThreadCommand,
  SnoozeFolderThreadAtUsageResetCommand,
  WakeFolderThreadCommand,
  ConfirmFolderThreadCompletionCommand,
  ChangeFolderThreadWorkingDirectoryCommand,
  MoveFolderThreadCommand,
  ChangeFolderThreadProviderCommand,
  MoveFolderThreadAccountCommand,
  SetFolderThreadUsageLimitHandoffCommand,
  ChangeFolderThreadDocumentDeliveryCommand,
  ChangeFolderThreadBrowserProfileCommand,
  ChangeFolderThreadAccessCommand,
  ScheduleFolderUsageResumeCommand,
  CancelFolderUsageResumeCommand,
  SetFolderThreadRestartContinuationCommand,
  SetFolderThreadMessageWakeCommand,
  SetFolderThreadHelperModelCommand,
  SetFolderThreadCoordinatorWakeCommand,
  UpdateFolderSettingsCommand,
]);
export type FolderThreadCommand = typeof FolderThreadCommand.Type;

export const FolderThreadFailureCategory = Schema.Literals([
  "unavailable",
  "unauthorized",
  "unsupported",
  "waiting",
  "interrupted",
  "failed",
  "disconnected",
  "stale",
  "invalid",
]);
export type FolderThreadFailureCategory = typeof FolderThreadFailureCategory.Type;

export const FolderThreadFailure = Schema.Struct({
  category: FolderThreadFailureCategory,
  message: NonEmptyTrimmedString,
});
export type FolderThreadFailure = typeof FolderThreadFailure.Type;

export const FolderThreadCreated = Schema.Struct({
  kind: Schema.Literal("thread-created"),
  thread: ThreadWithFolderGrant,
});
export type FolderThreadCreated = typeof FolderThreadCreated.Type;

export const FolderThreadUpdated = Schema.Struct({
  kind: Schema.Literal("thread-updated"),
  thread: ThreadWithFolderGrant,
});
export type FolderThreadUpdated = typeof FolderThreadUpdated.Type;

export const FolderThreadCompletionConfirmed = Schema.Struct({
  kind: Schema.Literal("thread-completion-confirmed"),
  thread: ThreadWithFolderGrant,
});
export type FolderThreadCompletionConfirmed = typeof FolderThreadCompletionConfirmed.Type;

export const FolderSettingsUpdated = Schema.Struct({
  kind: Schema.Literal("settings-updated"),
  settings: FolderSettings,
});
export type FolderSettingsUpdated = typeof FolderSettingsUpdated.Type;

export const FolderProjectConversationOpened = Schema.Struct({
  kind: Schema.Literal("work-project-conversation-opened"),
  thread: ThreadWithFolderGrant,
});
export type FolderProjectConversationOpened = typeof FolderProjectConversationOpened.Type;

export const FolderThreadCommandResult = Schema.Union([
  FolderThreadCreated,
  FolderProjectConversationOpened,
  FolderThreadUpdated,
  FolderThreadCompletionConfirmed,
  FolderSettingsUpdated,
  FolderThreadFailure,
]);
export type FolderThreadCommandResult = typeof FolderThreadCommandResult.Type;

/**
 * Live run state for one Work sidebar row. Kept off durable {@link ThreadWithFolderGrant}:
 * executing is runtime-derived the same way board reasons are.
 */
export const FolderThreadNavigationRuntime = Schema.Struct({
  threadId: ThreadId,
  executing: Schema.Boolean,
  /**
   * The agent is waiting on the person: a pending approval or question. Lets
   * the sidebar wake a snoozed row early. Optional so an older host's payload
   * still decodes; absent reads as not waiting.
   */
  awaitingInput: Schema.optional(Schema.Boolean),
  /**
   * The kind of request currently waiting on the person. Optional so older
   * hosts decode; absent means the request kind is unknown.
   */
  awaitingKind: Schema.optional(Schema.Literals(["approval", "user-input"])),
  /**
   * Octant itself asked what waits here, so archiving the thread withdraws it
   * and Restore brings no card back. Absent when a provider's own request
   * waits, which Restore returns to, and from an older host.
   */
  askEndsOnArchive: Schema.optional(Schema.Literal(true)),
  /**
   * A dated line in the Project's `STATUS.md` that has passed or is near,
   * carried on the Project's newest open thread so the inbox can surface the
   * reminder. Optional so an older host's payload still
   * decodes; absent reads as nothing due.
   */
  followUpDue: Schema.optional(WorkStatusDatedItem),
  /** The latest turn's start and latest step while it runs; absent otherwise. */
  ...ThreadLiveTurnFields,
  /** The latest turn's current usage-limit stop; absent otherwise. */
  ...ThreadLimitedFields,
  /** The latest turn failed and nothing has replaced it; absent otherwise. */
  ...ThreadTurnFailedFields,
  /**
   * The turn the row's failure or usage-limit stop belongs to, so a client
   * tells a later turn that stopped again from the stop it already announced,
   * and announces each stop once rather than on every load. Absent with
   * neither. Branded inline: importing FolderTurnId
   * would cycle with folderTurns.ts.
   */
  stoppedTurnId: Schema.optional(brandedUuid("FolderTurnId")),
  /**
   * Earliest time the thread began waiting between turns (a live task, a
   * wake-up, or a working child). Absent while a turn runs or waits on the
   * person, and for a settled or archived thread.
   */
  waitingSince: Schema.optional(UtcTimestamp),
  /** Running child subagents owned by this thread; omitted when zero. */
  runningSubagentCount: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000 })),
  ),
  /** Starting or running terminals owned by this thread; omitted when zero. */
  runningTerminalCount: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000 })),
  ),
  /** Host-derived coordinator progress line; absent for ordinary threads and older hosts. */
  ...CoordinatorProgressFields,
  /**
   * The journal position of the thread's latest turn event, which a client
   * compares with how far it has read the thread. Optional so an older host's
   * payload still decodes; absent leaves the thread without read state, as it
   * was before the field.
   */
  lastSequence: Schema.optional(GlobalSequence),
  /**
   * When the thread's latest turn last moved. A turn leaves the thread's own
   * `updatedAt` where it was, so a reader ages and orders the row by the later
   * of the two. Listed here only, in a navigation read and in a bootstrap, so
   * a bootstrap does not carry it twice. Absent for a thread that never ran a
   * turn and from an older host.
   */
  lastTurnAt: Schema.optional(UtcTimestamp),
  /**
   * Present only for the host's own person (a local window or a device they
   * paired); absent from an older host, and for a guest. 0 means the host has
   * no position for the thread.
   */
  ...ThreadReadStateFields,
});
export type FolderThreadNavigationRuntime = typeof FolderThreadNavigationRuntime.Type;

/** How far a folder thread's own turns have advanced, as a journal position. */
export const FolderThreadActivity = Schema.Struct({
  threadId: ThreadId,
  lastSequence: GlobalSequence,
  /**
   * Present only for the host's own person (a local window or a device they
   * paired); absent from an older host, and for a guest. 0 means the host has
   * no position for the thread.
   */
  ...ThreadReadStateFields,
});
export type FolderThreadActivity = typeof FolderThreadActivity.Type;

export const FolderThreadBootstrap = Schema.Struct({
  threads: Schema.Array(ThreadWithFolderGrant),
  /**
   * Optional so a remote client talking to an older host still bootstraps; an
   * empty list means no thread is reported executing.
   */
  runtime: Schema.Array(FolderThreadNavigationRuntime).pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => [])),
  ),
  /** Optional so a remote client talking to an older host still bootstraps. */
  settings: Schema.optional(FolderSettings),
  /**
   * Active designated Work coordinator thread ids visible in this bootstrap.
   * Optional so older hosts and clients decode unchanged.
   */
  coordinatorThreadIds: Schema.optional(Schema.Array(ThreadId)),
  /** Lasting folder Project conversations visible in this bootstrap. */
  projectConversationIds: Schema.optional(Schema.Array(ThreadId)),
  /**
   * One entry per listed thread that has journaled turn activity, filtered by
   * the same access as `threads`. Optional so an older host's payload still
   * decodes; absent leaves folder threads without read state.
   */
  activity: Schema.optional(Schema.Array(FolderThreadActivity)),
});
export type FolderThreadBootstrap = typeof FolderThreadBootstrap.Type;

/**
 * Projection-only Work sidebar state. Unlike bootstrap, this read never
 * validates Project roots or observes repositories.
 */
export const FolderThreadNavigation = Schema.Struct({
  threads: Schema.Array(ThreadWithFolderGrant),
  runtime: Schema.Array(FolderThreadNavigationRuntime),
  /** Active designated Work coordinator thread ids visible in this navigation. */
  coordinatorThreadIds: Schema.optional(Schema.Array(ThreadId)),
  /** Lasting folder Project conversations visible in this navigation. */
  projectConversationIds: Schema.optional(Schema.Array(ThreadId)),
});
export type FolderThreadNavigation = typeof FolderThreadNavigation.Type;

/** One page of archived folder threads, newest first; see `CheckoutArchivedThreads`. */
export const FolderArchivedThreads = Schema.Struct({
  threads: Schema.Array(ThreadWithFolderGrant).check(Schema.isMaxLength(100)),
  nextCursor: Schema.optional(Schema.String.check(Schema.isMaxLength(300))),
});
export type FolderArchivedThreads = typeof FolderArchivedThreads.Type;

/** One folder thread by id, archived or not; a list read leaves archived threads out. */
export const FolderThreadView = Schema.Struct({ thread: ThreadWithFolderGrant });
export type FolderThreadView = typeof FolderThreadView.Type;

export const decodeFolderSettingsUpdated = Schema.decodeUnknownSync(
  FolderSettingsUpdated,
  STRICT_DECODE_OPTIONS,
);

export const decodeFolderThreadView = Schema.decodeUnknownSync(
  FolderThreadView,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderArchivedThreads = Schema.decodeUnknownSync(
  FolderArchivedThreads,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadWithFolderGrant = Schema.decodeUnknownSync(
  ThreadWithFolderGrant,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderThreadCommand = threadCommandDecoder(FolderThreadCommand);
export const decodeFolderThreadCommandResult = Schema.decodeUnknownSync(
  FolderThreadCommandResult,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderThreadBootstrap = Schema.decodeUnknownSync(
  FolderThreadBootstrap,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderThreadNavigation = Schema.decodeUnknownSync(
  FolderThreadNavigation,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderThreadNavigationRuntime = Schema.decodeUnknownSync(
  FolderThreadNavigationRuntime,
  STRICT_DECODE_OPTIONS,
);
