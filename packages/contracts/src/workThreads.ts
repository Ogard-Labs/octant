import { Effect, Schema } from "effect";
import { NonEmptyTrimmedString, PositiveInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { AggregateVersion, GlobalSequence, UtcTimestamp } from "./events";
import { ThreadReadStateFields } from "./threadReadPositions";
import {
  ThreadActivityFields,
  ThreadReopenFields,
  ThreadRestFields,
  ThreadLimitedFields,
  ThreadTurnFailedFields,
} from "./threadRest";
import { ThreadLiveTurnFields } from "./threadLiveTurn";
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
  ThreadProviderHandoff,
} from "./providers";
import { ProviderNativeSessionId } from "./providerNativeSession";
import { UsageResumeThreadState } from "./usageResume";
import { ThreadUsageLimitHandoff } from "./usageLimitHandoff";
import { ThreadHelperModel } from "./threadHelperModel";
import { BrowserProfileChoice } from "./projectBrowser";
import { OfferedExtensionIds } from "./extensionIdentity";
import { ThreadDocumentDelivery } from "./threadToolSteps";
import { FinishedReceiptId } from "./finishedReceipt";
import { AutoReviewer } from "./shield";
import {
  CoordinatorOpenWorkerLimit,
  CoordinatorStartingByProject,
  CoordinatorStartingChoice,
} from "./coordinator";

const brandedUuid = <B extends string>(brand: Parameters<typeof Schema.brand<B>>[0]) =>
  Schema.String.pipe(Schema.check(Schema.isGUID()), Schema.brand<B>(brand));

export const WorkThreadId = brandedUuid("WorkThreadId");
export type WorkThreadId = typeof WorkThreadId.Type;

/**
 * Where a forked Work thread came from: the source thread and the turn it was
 * forked through. Same brand as the turn request id, declared here because
 * the turn contracts build on this file.
 */
export const WorkThreadForkOrigin = Schema.Struct({
  threadId: WorkThreadId,
  throughRequestId: Schema.String.pipe(
    Schema.check(Schema.isGUID()),
    Schema.brand("WorkTurnRequestId"),
  ),
  /** Source turns the fork carried, oldest first, through the fork point. */
  carriedTurnCount: PositiveInt,
});
export type WorkThreadForkOrigin = typeof WorkThreadForkOrigin.Type;

/**
 * A note a person recorded with their Done mark on a named Work delivery
 * target. Present only when they wrote one; the mark itself is
 * `completionConfirmed`.
 */
export const WorkThreadCompletionEvidence = Schema.Struct({
  deliveryTarget: NonEmptyTrimmedString,
  satisfactionEvidence: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(4096)),
});
export type WorkThreadCompletionEvidence = typeof WorkThreadCompletionEvidence.Type;

/**
 * The levels Work's defaults (Settings › Chat & Work, and a Work Project's start
 * mode) offer: every Work level, Plan included (maintainer decision,
 * 2026-11-21), so a new thread may start read-only.
 */
export const WorkDefaultAccess = Schema.Literals([
  "ask-first",
  "auto-accept-edits",
  "auto",
  "full-access",
  "plan",
]);
export type WorkDefaultAccess = typeof WorkDefaultAccess.Type;

/**
 * The guardrail level a Work thread runs at, in the words a Code thread's
 * mode picker uses: Work and Code share one capability set (shell, Git, file
 * writes, local tools) and differ only in what they show. `ask-first` asks
 * the person for every command and edit, `auto-accept-edits` lets edits
 * inside the Project folder land without a prompt while commands still ask,
 * `auto` lets the provider's own reviewer answer (a provider without one asks
 * first), `full-access` runs with no sandbox and no prompts, and `plan` is
 * Code's read-only Plan: the agent looks and proposes and changes nothing.
 * Plan may also be where a new thread starts. The first two are what Work
 * threads recorded before the levels were shared, so older journals replay
 * unchanged.
 */
export const WorkAccess = Schema.Literals([
  "ask-first",
  "auto-accept-edits",
  "auto",
  "full-access",
  "plan",
]);
export type WorkAccess = typeof WorkAccess.Type;

/**
 * The level a Work thread in Plan returns to when the person approves its
 * plan: a guarded level, never Full access, which only the person chooses.
 */
export const WorkPlanReturnAccess = Schema.Literals(["ask-first", "auto-accept-edits", "auto"]);
export type WorkPlanReturnAccess = typeof WorkPlanReturnAccess.Type;

/** The access a Work thread starts with when nothing else is set. */
export const DEFAULT_WORK_ACCESS: WorkDefaultAccess = "ask-first";

/**
 * The provider session begun outside Octant that an empty Work thread was
 * started from, with what its first turn must still match to resume it: the
 * provider, model, Project binding and folder the host adopted it under. The
 * cursor is the host's own resume record, as a turn's is.
 */
export const WorkThreadAdoptedSession = Schema.Struct({
  nativeSessionId: ProviderNativeSessionId,
  providerSessionId: ProviderSessionId,
  resumeCursor: ProviderResumeCursor,
  providerInstanceId: ProviderInstanceId,
  modelId: ProviderModelId,
  bindingRevisionId: BindingRevisionId,
  workingDirectory: ThreadWorkingDirectory,
  workingFolderId: Schema.optional(ProjectWorkingFolderId),
});
export type WorkThreadAdoptedSession = typeof WorkThreadAdoptedSession.Type;

export const WorkThread = Schema.Struct({
  id: WorkThreadId,
  projectId: ProjectId,
  title: NonEmptyTrimmedString,
  lifecycle: Schema.Literals(["active", "archived", "deleting", "deleted"]),
  completionConfirmed: Schema.optional(Schema.Boolean),
  completionEvidence: Schema.optional(WorkThreadCompletionEvidence),
  /** Fresh finished receipt recorded as completion evidence when a person marked the thread Done. */
  completionReceiptId: Schema.optional(FinishedReceiptId),
  /**
   * When a person marked the thread Done, dropped with the mark. A mark that
   * does not put the thread away leaves `completedAt` unset, and a finish wait
   * still needs the time it was made. Absent on a mark journaled before this
   * field existed.
   */
  markedDoneAt: Schema.optional(UtcTimestamp),
  providerInstanceId: ProviderInstanceId,
  modelId: ProviderModelId,
  modelOptionValues: Schema.optional(ProviderModelOptionValues),
  providerHandoff: Schema.optional(ThreadProviderHandoff),
  bindingRevisionId: Schema.optional(BindingRevisionId),
  workingDirectory: Schema.optional(ThreadWorkingDirectory),
  workingFolderId: Schema.optional(ProjectWorkingFolderId),
  /**
   * The level this thread runs at: taken from Work settings when it was
   * created, and changed from its composer since. A thread journaled before
   * access existed decodes as ask-first, which is what it had.
   */
  access: WorkAccess.pipe(Schema.withDecodingDefaultType(Effect.succeed(DEFAULT_WORK_ACCESS))),
  /**
   * The level the thread returns to when the person approves its plan,
   * recorded while the thread is in Plan and dropped when it leaves; never
   * Full access. Same meaning as `CodeThread.planReturnPolicy`.
   */
  planReturnAccess: Schema.optional(WorkPlanReturnAccess),
  /**
   * Opt-in sandbox at Full access, same meaning as `CodeThread.fullAccessSandbox`:
   * confinement and proxied egress stay on, prompts stay off. Optional so an
   * older journal replays as off.
   */
  fullAccessSandbox: Schema.optional(Schema.Boolean),
  /** Strict, the thread's own choice; same meaning as `CodeThread.strict`. */
  strict: Schema.optional(Schema.Boolean),
  /**
   * This thread runs at Full access because the person passed the per-run
   * Full access flag to `octant agent` on this host; same meaning as
   * `CodeThread.fullAccessRunFlag`. Dropped once the thread leaves Full access.
   */
  fullAccessRunFlag: Schema.optional(Schema.Literal(true)),
  /**
   * The thread's pending usage-resume opt-in, when a person asked the host to
   * resume a usage-limited turn at the provider's declared reset. Journaled on
   * this thread's own stream; absent means no recovery is pending.
   */
  usageResume: Schema.optional(UsageResumeThreadState),
  /**
   * The person's opt-in to hand this thread to one named account when its
   * account hits its usage limit; see {@link ThreadUsageLimitHandoff}.
   */
  usageLimitHandoff: Schema.optional(ThreadUsageLimitHandoff),
  /**
   * The person's choice of which model this thread's helpers run on; see
   * {@link ThreadHelperModel}. Absent, the thread follows Settings. Never set
   * on a coordinator or a worker.
   */
  helperModel: Schema.optional(ThreadHelperModel),
  /**
   * How this thread delivers documents: absent until the person chooses (it
   * delivers Canvases meanwhile). `native-artifacts` is the person's choice to
   * publish with the provider's own artifact tool instead; see
   * {@link ThreadDocumentDelivery}.
   */
  documentDelivery: Schema.optional(ThreadDocumentDelivery),
  /** A person's default for this task's new Browser pages; a profile choice grants no access. */
  browserTaskProfile: Schema.optional(BrowserProfileChoice),
  /**
   * The connectors the person had marked to be offered in every new thread
   * when this thread was created. Each turn offers them, beside the turn's own
   * selections, while they stay effective and Agent access is not Off; a later
   * change to the marks leaves this thread alone. Absent means none.
   */
  offeredExtensionIds: Schema.optional(OfferedExtensionIds),
  /** Present on a fork: the thread and turn its carried conversation came from. */
  forkedFrom: Schema.optional(WorkThreadForkOrigin),
  /**
   * Set when a person turned off **Continue after restart** for this thread:
   * a turn a host restart cuts off waits for them instead of continuing by
   * itself. Absent, the Work setting decides.
   */
  restartContinuationOff: Schema.optional(Schema.Literal(true)),
  /**
   * Set when a person turned on **Wake when a message arrives** for this
   * thread: a message from a sibling Work thread starts a turn on it while it
   * is idle, under the wake bounds. Absent, the message waits for its next turn.
   */
  messageWake: Schema.optional(Schema.Literal(true)),
  /**
   * The Work coordinator thread that started this worker thread, recorded by
   * the host at creation and never changed. No wire command can set it.
   */
  coordinatorThreadId: Schema.optional(WorkThreadId),
  /**
   * Set when a person turned off **Wake for coordinator** on a Work worker;
   * absent, a worker wakes for its own coordinator's messages.
   */
  coordinatorWakeOff: Schema.optional(Schema.Literal(true)),
  /**
   * Set when the person started this thread from a provider session begun
   * outside Octant: its first turn resumes that session. Journaled only on a
   * thread with no turn yet; absent on every other thread.
   */
  adoptedSession: Schema.optional(WorkThreadAdoptedSession),
  /**
   * Whether the user has pinned this thread to the top of the sidebar, as
   * `CodeThread.pinned`. Optional so a journal written before Work threads
   * could be pinned replays as "not pinned"; absent and `false` mean the same.
   */
  pinned: Schema.optional(Schema.Boolean),
  /** Completed and snoozed rest, shared with Chat and Code; see {@link ThreadRestFields}. */
  ...ThreadRestFields,
  /** A pin, a rename or a snooze is not activity; see {@link ThreadActivityFields}. */
  ...ThreadActivityFields,
  version: AggregateVersion,
  createdAt: UtcTimestamp,
  updatedAt: UtcTimestamp,
});
export type WorkThread = typeof WorkThread.Type;

const WorkThreadCommandFields = {
  threadId: WorkThreadId,
  expectedVersion: AggregateVersion,
} as const;

export const CreateWorkThreadCommand = Schema.Struct({
  kind: Schema.Literal("create-work-thread"),
  /** An explicit initial level, admitted and journaled with creation. */
  access: Schema.optional(WorkAccess),
  threadId: WorkThreadId,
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
export type CreateWorkThreadCommand = typeof CreateWorkThreadCommand.Type;

/**
 * Start a second Work thread that carries this thread's conversation through
 * one turn. The source is untouched; the host picks the turns, provider and
 * model from its own records and starts the fork at Ask first.
 */
export const ForkWorkThreadCommand = Schema.Struct({
  kind: Schema.Literal("fork-work-thread"),
  /** The new thread's id. */
  threadId: WorkThreadId,
  sourceThreadId: WorkThreadId,
  throughRequestId: Schema.String.pipe(
    Schema.check(Schema.isGUID()),
    Schema.brand("WorkTurnRequestId"),
  ),
  title: NonEmptyTrimmedString,
});
export type ForkWorkThreadCommand = typeof ForkWorkThreadCommand.Type;

export const RenameWorkThreadCommand = Schema.Struct({
  kind: Schema.Literal("rename-work-thread"),
  ...WorkThreadCommandFields,
  title: NonEmptyTrimmedString,
});
export type RenameWorkThreadCommand = typeof RenameWorkThreadCommand.Type;

export const ChangeWorkThreadLifecycleCommand = Schema.Struct({
  kind: Schema.Literal("change-work-thread-lifecycle"),
  ...WorkThreadCommandFields,
  lifecycle: Schema.Literals(["active", "archived"]),
});
export type ChangeWorkThreadLifecycleCommand = typeof ChangeWorkThreadLifecycleCommand.Type;

/** Pin the thread to the top of the sidebar, or unpin it; as `pin-code-thread`. */
export const PinWorkThreadCommand = Schema.Struct({
  kind: Schema.Literal("pin-work-thread"),
  ...WorkThreadCommandFields,
  pinned: Schema.Boolean,
});
export type PinWorkThreadCommand = typeof PinWorkThreadCommand.Type;

/**
 * Put a finished thread away without archiving it. The host refuses while a
 * turn is running or the thread waits on the person, so a thread never
 * disappears with work in flight.
 */
export const CompleteWorkThreadCommand = Schema.Struct({
  kind: Schema.Literal("complete-work-thread"),
  ...WorkThreadCommandFields,
});
export type CompleteWorkThreadCommand = typeof CompleteWorkThreadCommand.Type;
/** Choose whether the host may settle this thread on its own. `default` lifts Never. */
export const SetWorkThreadAutoSettleCommand = Schema.Struct({
  kind: Schema.Literal("set-work-thread-auto-settle"),
  ...WorkThreadCommandFields,
  autoSettle: Schema.Literals(["default", "never"]),
});
export type SetWorkThreadAutoSettleCommand = typeof SetWorkThreadAutoSettleCommand.Type;
export const ReopenWorkThreadCommand = Schema.Struct({
  kind: Schema.Literal("reopen-work-thread"),
  ...WorkThreadCommandFields,
  /** An Undo of the Settle just made; see {@link ThreadReopenFields}. */
  ...ThreadReopenFields,
});
export type ReopenWorkThreadCommand = typeof ReopenWorkThreadCommand.Type;
/** Hide the thread until `until`; the host refuses a wake time that is not ahead. */
export const SnoozeWorkThreadCommand = Schema.Struct({
  kind: Schema.Literal("snooze-work-thread"),
  ...WorkThreadCommandFields,
  until: UtcTimestamp,
});
export type SnoozeWorkThreadCommand = typeof SnoozeWorkThreadCommand.Type;
export const WakeWorkThreadCommand = Schema.Struct({
  kind: Schema.Literal("wake-work-thread"),
  ...WorkThreadCommandFields,
});
export type WakeWorkThreadCommand = typeof WakeWorkThreadCommand.Type;
/**
 * Hide the thread until the current usage-limited stop's declared reset. The
 * host derives the wake time from the journaled limit fact rather than the
 * caller's clock and refuses when there is no current stop or its reset is
 * unknown or already past. Carries no `until`: the client never supplies it.
 */
export const SnoozeWorkThreadAtUsageResetCommand = Schema.Struct({
  kind: Schema.Literal("snooze-work-thread-at-usage-reset"),
  ...WorkThreadCommandFields,
});
export type SnoozeWorkThreadAtUsageResetCommand = typeof SnoozeWorkThreadAtUsageResetCommand.Type;

/**
 * A person marks the Work thread Done. The mark is final; it needs no evidence
 * text. Only a person may send it: the host refuses it from a routine or
 * anything else acting as the host, and Code has no such command.
 */
export const ConfirmWorkThreadCompletionCommand = Schema.Struct({
  kind: Schema.Literal("confirm-work-thread-completion"),
  ...WorkThreadCommandFields,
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
export type ConfirmWorkThreadCompletionCommand = typeof ConfirmWorkThreadCompletionCommand.Type;

export const ChangeWorkThreadWorkingDirectoryCommand = Schema.Struct({
  kind: Schema.Literal("change-work-thread-working-directory"),
  ...WorkThreadCommandFields,
  workingDirectory: ThreadWorkingDirectory,
  workingFolderId: Schema.optional(ProjectWorkingFolderId),
});
export type ChangeWorkThreadWorkingDirectoryCommand =
  typeof ChangeWorkThreadWorkingDirectoryCommand.Type;

/**
 * Files a Work thread into another Work Project whose folder is the thread's
 * folder or contains it. The thread keeps its kind, history and access; the
 * host refuses any other Project and a thread with a turn in flight.
 */
export const MoveWorkThreadCommand = Schema.Struct({
  kind: Schema.Literal("move-work-thread"),
  ...WorkThreadCommandFields,
  projectId: ProjectId,
});
export type MoveWorkThreadCommand = typeof MoveWorkThreadCommand.Type;

export const ChangeWorkThreadProviderCommand = Schema.Struct({
  kind: Schema.Literal("change-work-thread-provider"),
  ...WorkThreadCommandFields,
  providerInstanceId: ProviderInstanceId,
  modelId: ProviderModelId,
  modelOptionValues: Schema.optional(ProviderModelOptionValues),
});
export type ChangeWorkThreadProviderCommand = typeof ChangeWorkThreadProviderCommand.Type;

/**
 * The person moves the thread to another account (provider instance) of the
 * same provider, keeping its model. The host accepts it only from the person
 * and only while no turn runs; the next turn starts on the new account with
 * the disclosed conversation handoff.
 */
export const MoveWorkThreadAccountCommand = Schema.Struct({
  kind: Schema.Literal("move-work-thread-account"),
  ...WorkThreadCommandFields,
  providerInstanceId: ProviderInstanceId,
});
export type MoveWorkThreadAccountCommand = typeof MoveWorkThreadAccountCommand.Type;

/**
 * The person's "when this account hits its usage limit, hand off to" choice
 * for the thread. Absent `providerInstanceId` turns it off.
 */
export const SetWorkThreadUsageLimitHandoffCommand = Schema.Struct({
  kind: Schema.Literal("set-work-thread-usage-limit-handoff"),
  ...WorkThreadCommandFields,
  providerInstanceId: Schema.optional(ProviderInstanceId),
  /** "And continue there"; `false` clears it, absent keeps it for the same account. */
  continuesTurn: Schema.optional(Schema.Boolean),
});
export type SetWorkThreadUsageLimitHandoffCommand =
  typeof SetWorkThreadUsageLimitHandoffCommand.Type;

export const ChangeWorkThreadBrowserProfileCommand = Schema.Struct({
  kind: Schema.Literal("change-work-thread-browser-profile"),
  ...WorkThreadCommandFields,
  browserTaskProfile: BrowserProfileChoice,
});
export type ChangeWorkThreadBrowserProfileCommand =
  typeof ChangeWorkThreadBrowserProfileCommand.Type;

/**
 * Chooses how this thread delivers documents. Turning on `native-artifacts`
 * enables the provider runtime's usage telemetry for the thread's turns, so
 * only a person at a window on this host may choose it; a paired device may
 * choose Canvas.
 */
export const ChangeWorkThreadDocumentDeliveryCommand = Schema.Struct({
  kind: Schema.Literal("change-work-thread-document-delivery"),
  ...WorkThreadCommandFields,
  documentDelivery: ThreadDocumentDelivery,
});
export type ChangeWorkThreadDocumentDeliveryCommand =
  typeof ChangeWorkThreadDocumentDeliveryCommand.Type;

/**
 * Moves a Work thread to another guardrail level from its composer, as a Code
 * thread switches mode. The next turn runs at the new level; a running turn
 * keeps the one it started with. Raising a thread to Full access is chosen at
 * a window on this host; a paired device may lower one. A separately verified
 * owner-device unlock can change the level through the owner posture route.
 */
export const ChangeWorkThreadAccessCommand = Schema.Struct({
  kind: Schema.Literal("change-work-thread-access"),
  ...WorkThreadCommandFields,
  access: WorkAccess,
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
export type ChangeWorkThreadAccessCommand = typeof ChangeWorkThreadAccessCommand.Type;

/**
 * Opts this thread into resuming a usage-limited turn when the provider's
 * declared reset arrives. The server reads the limit and reset from the
 * journaled turn rather than trusting the command, and journals the opt-in on
 * the thread's stream so every client and the host scheduler see it.
 */
export const ScheduleWorkUsageResumeCommand = Schema.Struct({
  kind: Schema.Literal("schedule-work-usage-resume"),
  ...WorkThreadCommandFields,
  // Branded inline: importing WorkTurnId would cycle with workTurns.ts, which
  // already reads WorkThreadId from this module.
  turnId: brandedUuid("WorkTurnId"),
});
export type ScheduleWorkUsageResumeCommand = typeof ScheduleWorkUsageResumeCommand.Type;

/**
 * Withdraws the thread's pending usage-resume opt-in before it fires.
 */
export const CancelWorkUsageResumeCommand = Schema.Struct({
  kind: Schema.Literal("cancel-work-usage-resume"),
  ...WorkThreadCommandFields,
});
export type CancelWorkUsageResumeCommand = typeof CancelWorkUsageResumeCommand.Type;

/**
 * Defaults for new Work threads: the model a new thread starts on and the
 * access it starts with. A thread keeps what it started with; changing these
 * never changes a thread that already exists.
 */
export const WorkSettings = Schema.Struct({
  defaultProviderInstanceId: Schema.optional(ProviderInstanceId),
  defaultModelId: Schema.optional(ProviderModelId),
  defaultAccess: WorkDefaultAccess,
  /** New Work threads at Full access keep the sandbox. Absent is off. */
  defaultFullAccessSandbox: Schema.optional(Schema.Boolean),
  /** Strict for Work threads whose thread and Project did not choose. Absent is off. */
  defaultStrict: Schema.optional(Schema.Boolean),
  /**
   * Who answers a Work thread's prompts at Auto when no Project overrides it.
   * Absent uses the provider's own reviewer where it has one.
   */
  autoReviewer: Schema.optional(AutoReviewer),
  /**
   * Settings › Chat & Work › Continue after restart: whether the host continues, by
   * itself, a Work turn a restart cut off. Absent is on, which is also what a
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
export type WorkSettings = typeof WorkSettings.Type;

export const UpdateWorkSettingsCommand = Schema.Struct({
  kind: Schema.Literal("update-work-settings"),
  expectedVersion: AggregateVersion,
  defaultProviderInstanceId: Schema.optional(ProviderInstanceId),
  defaultModelId: Schema.optional(ProviderModelId),
  defaultAccess: WorkDefaultAccess,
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
export type UpdateWorkSettingsCommand = typeof UpdateWorkSettingsCommand.Type;

/** The thread's Continue after restart switch; only a person at a local window. */
export const SetWorkThreadRestartContinuationCommand = Schema.Struct({
  kind: Schema.Literal("set-work-thread-restart-continuation"),
  ...WorkThreadCommandFields,
  continueAfterRestart: Schema.Boolean,
});
export type SetWorkThreadRestartContinuationCommand =
  typeof SetWorkThreadRestartContinuationCommand.Type;

/** The thread's Wake when a message arrives switch; only a person at a local window. */
export const SetWorkThreadMessageWakeCommand = Schema.Struct({
  kind: Schema.Literal("set-work-thread-message-wake"),
  ...WorkThreadCommandFields,
  wake: Schema.Boolean,
});
export type SetWorkThreadMessageWakeCommand = typeof SetWorkThreadMessageWakeCommand.Type;

/**
 * The person's choice of which model this thread's helpers run on. Leaving
 * `helperModel` out returns the thread to Settings. Only a person sends it,
 * at a window or on a device they paired; no agent does. Refused on a
 * coordinator and on a worker.
 */
export const SetWorkThreadHelperModelCommand = Schema.Struct({
  kind: Schema.Literal("set-work-thread-helper-model"),
  ...WorkThreadCommandFields,
  helperModel: Schema.optional(ThreadHelperModel),
});
export type SetWorkThreadHelperModelCommand = typeof SetWorkThreadHelperModelCommand.Type;

/** A worker thread's Wake for coordinator switch; only a person at a local window or paired device. */
export const SetWorkThreadCoordinatorWakeCommand = Schema.Struct({
  kind: Schema.Literal("set-work-thread-coordinator-wake"),
  ...WorkThreadCommandFields,
  wake: Schema.Boolean,
});
export type SetWorkThreadCoordinatorWakeCommand = typeof SetWorkThreadCoordinatorWakeCommand.Type;

/** Durable aggregate holding one active Work Project's lasting conversation binding. */
export const WORK_PROJECT_CONVERSATION_AGGREGATE_TYPE = "work-project-conversation";
export const WORK_PROJECT_CONVERSATION_BOUND_EVENT = "work.project-conversation-bound@1";

export const WorkProjectConversationBound = Schema.Struct({
  projectId: ProjectId,
  threadId: WorkThreadId,
  boundAt: UtcTimestamp,
});
export type WorkProjectConversationBound = typeof WorkProjectConversationBound.Type;
export const decodeWorkProjectConversationBound = Schema.decodeUnknownSync(
  WorkProjectConversationBound,
  STRICT_DECODE_OPTIONS,
);

/**
 * Opens or lazily binds an active Work Project's lasting conversation.
 * Binding happens at expected version 0 in the same journal transaction as
 * thread creation so concurrent opens resolve one conversation.
 */
export const OpenWorkProjectConversationCommand = Schema.Struct({
  kind: Schema.Literal("open-work-project-conversation"),
  projectId: ProjectId,
  model: Schema.optional(
    Schema.Struct({
      providerInstanceId: ProviderInstanceId,
      modelId: ProviderModelId,
    }),
  ),
});
export type OpenWorkProjectConversationCommand = typeof OpenWorkProjectConversationCommand.Type;

export const WorkThreadCommand = Schema.Union([
  CreateWorkThreadCommand,
  OpenWorkProjectConversationCommand,
  ForkWorkThreadCommand,
  RenameWorkThreadCommand,
  ChangeWorkThreadLifecycleCommand,
  PinWorkThreadCommand,
  CompleteWorkThreadCommand,
  SetWorkThreadAutoSettleCommand,
  ReopenWorkThreadCommand,
  SnoozeWorkThreadCommand,
  SnoozeWorkThreadAtUsageResetCommand,
  WakeWorkThreadCommand,
  ConfirmWorkThreadCompletionCommand,
  ChangeWorkThreadWorkingDirectoryCommand,
  MoveWorkThreadCommand,
  ChangeWorkThreadProviderCommand,
  MoveWorkThreadAccountCommand,
  SetWorkThreadUsageLimitHandoffCommand,
  ChangeWorkThreadDocumentDeliveryCommand,
  ChangeWorkThreadBrowserProfileCommand,
  ChangeWorkThreadAccessCommand,
  ScheduleWorkUsageResumeCommand,
  CancelWorkUsageResumeCommand,
  SetWorkThreadRestartContinuationCommand,
  SetWorkThreadMessageWakeCommand,
  SetWorkThreadHelperModelCommand,
  SetWorkThreadCoordinatorWakeCommand,
  UpdateWorkSettingsCommand,
]);
export type WorkThreadCommand = typeof WorkThreadCommand.Type;

export const WorkThreadFailureCategory = Schema.Literals([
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
export type WorkThreadFailureCategory = typeof WorkThreadFailureCategory.Type;

export const WorkThreadFailure = Schema.Struct({
  category: WorkThreadFailureCategory,
  message: NonEmptyTrimmedString,
});
export type WorkThreadFailure = typeof WorkThreadFailure.Type;

export const WorkThreadCreated = Schema.Struct({
  kind: Schema.Literal("thread-created"),
  thread: WorkThread,
});
export type WorkThreadCreated = typeof WorkThreadCreated.Type;

export const WorkThreadUpdated = Schema.Struct({
  kind: Schema.Literal("thread-updated"),
  thread: WorkThread,
});
export type WorkThreadUpdated = typeof WorkThreadUpdated.Type;

export const WorkThreadCompletionConfirmed = Schema.Struct({
  kind: Schema.Literal("thread-completion-confirmed"),
  thread: WorkThread,
});
export type WorkThreadCompletionConfirmed = typeof WorkThreadCompletionConfirmed.Type;

export const WorkSettingsUpdated = Schema.Struct({
  kind: Schema.Literal("settings-updated"),
  settings: WorkSettings,
});
export type WorkSettingsUpdated = typeof WorkSettingsUpdated.Type;

export const WorkProjectConversationOpened = Schema.Struct({
  kind: Schema.Literal("work-project-conversation-opened"),
  thread: WorkThread,
});
export type WorkProjectConversationOpened = typeof WorkProjectConversationOpened.Type;

export const WorkThreadCommandResult = Schema.Union([
  WorkThreadCreated,
  WorkProjectConversationOpened,
  WorkThreadUpdated,
  WorkThreadCompletionConfirmed,
  WorkSettingsUpdated,
  WorkThreadFailure,
]);
export type WorkThreadCommandResult = typeof WorkThreadCommandResult.Type;

/**
 * Live run state for one Work sidebar row. Kept off durable {@link WorkThread}:
 * executing is runtime-derived the same way board reasons are.
 */
export const WorkThreadNavigationRuntime = Schema.Struct({
  threadId: WorkThreadId,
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
   * neither. Branded inline: importing WorkTurnId
   * would cycle with workTurns.ts.
   */
  stoppedTurnId: Schema.optional(brandedUuid("WorkTurnId")),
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
export type WorkThreadNavigationRuntime = typeof WorkThreadNavigationRuntime.Type;

/** How far a Work thread's own turns have advanced, as a journal position. */
export const WorkThreadActivity = Schema.Struct({
  threadId: WorkThreadId,
  lastSequence: GlobalSequence,
  /**
   * Present only for the host's own person (a local window or a device they
   * paired); absent from an older host, and for a guest. 0 means the host has
   * no position for the thread.
   */
  ...ThreadReadStateFields,
});
export type WorkThreadActivity = typeof WorkThreadActivity.Type;

export const WorkThreadBootstrap = Schema.Struct({
  threads: Schema.Array(WorkThread),
  /**
   * Optional so a remote client talking to an older host still bootstraps; an
   * empty list means no thread is reported executing.
   */
  runtime: Schema.Array(WorkThreadNavigationRuntime).pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => [])),
  ),
  /** Optional so a remote client talking to an older host still bootstraps. */
  settings: Schema.optional(WorkSettings),
  /**
   * Active designated Work coordinator thread ids visible in this bootstrap.
   * Optional so older hosts and clients decode unchanged.
   */
  coordinatorThreadIds: Schema.optional(Schema.Array(WorkThreadId)),
  /** Lasting Work Project conversations visible in this bootstrap. */
  projectConversationIds: Schema.optional(Schema.Array(WorkThreadId)),
  /**
   * One entry per listed thread that has journaled turn activity, filtered by
   * the same access as `threads`. Optional so an older host's payload still
   * decodes; absent leaves Work threads without read state.
   */
  activity: Schema.optional(Schema.Array(WorkThreadActivity)),
});
export type WorkThreadBootstrap = typeof WorkThreadBootstrap.Type;

/**
 * Projection-only Work sidebar state. Unlike bootstrap, this read never
 * validates Project roots or observes repositories.
 */
export const WorkThreadNavigation = Schema.Struct({
  threads: Schema.Array(WorkThread),
  runtime: Schema.Array(WorkThreadNavigationRuntime),
  /** Active designated Work coordinator thread ids visible in this navigation. */
  coordinatorThreadIds: Schema.optional(Schema.Array(WorkThreadId)),
  /** Lasting Work Project conversations visible in this navigation. */
  projectConversationIds: Schema.optional(Schema.Array(WorkThreadId)),
});
export type WorkThreadNavigation = typeof WorkThreadNavigation.Type;

/** One page of archived Work threads, newest first; see `CodeArchivedThreads`. */
export const WorkArchivedThreads = Schema.Struct({
  threads: Schema.Array(WorkThread).check(Schema.isMaxLength(100)),
  nextCursor: Schema.optional(Schema.String.check(Schema.isMaxLength(300))),
});
export type WorkArchivedThreads = typeof WorkArchivedThreads.Type;

/** One Work thread by id, archived or not; a list read leaves archived threads out. */
export const WorkThreadView = Schema.Struct({ thread: WorkThread });
export type WorkThreadView = typeof WorkThreadView.Type;

export const decodeWorkSettingsUpdated = Schema.decodeUnknownSync(
  WorkSettingsUpdated,
  STRICT_DECODE_OPTIONS,
);

export const decodeWorkThreadView = Schema.decodeUnknownSync(WorkThreadView, STRICT_DECODE_OPTIONS);
export const decodeWorkArchivedThreads = Schema.decodeUnknownSync(
  WorkArchivedThreads,
  STRICT_DECODE_OPTIONS,
);
export const decodeWorkThreadId = Schema.decodeUnknownSync(WorkThreadId, STRICT_DECODE_OPTIONS);
export const decodeWorkThread = Schema.decodeUnknownSync(WorkThread, STRICT_DECODE_OPTIONS);
export const decodeWorkThreadCommand = Schema.decodeUnknownSync(
  WorkThreadCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeWorkThreadCommandResult = Schema.decodeUnknownSync(
  WorkThreadCommandResult,
  STRICT_DECODE_OPTIONS,
);
export const decodeWorkThreadBootstrap = Schema.decodeUnknownSync(
  WorkThreadBootstrap,
  STRICT_DECODE_OPTIONS,
);
export const decodeWorkThreadNavigation = Schema.decodeUnknownSync(
  WorkThreadNavigation,
  STRICT_DECODE_OPTIONS,
);
export const decodeWorkThreadNavigationRuntime = Schema.decodeUnknownSync(
  WorkThreadNavigationRuntime,
  STRICT_DECODE_OPTIONS,
);
