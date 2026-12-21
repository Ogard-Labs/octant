import { ChildWorktreeSnapshotId, ChildWorktreeSourceReview } from "./childWorktreeSources";
import { NonNegativeInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { Schema } from "effect";
import { WorkThreadId } from "./workThreads";
import { CodeTerminalId, CodeThreadId, CodeCheckoutId, WorktreeReceiptId } from "./code";
import {
  CodeOperationId,
  MAX_CODE_OPERATION_TERMINAL_INPUT_BYTES,
  TerminalReplayLines,
  TerminalRunningProgram,
} from "./codeOperations";
import { UtcTimestamp, AggregateVersion, AggregateId } from "./events";
import { ShieldServerAlias, ShieldServerUser, ShieldServerProfile } from "./shieldServers";
import { ProviderExecutionPolicy } from "./providers";
import {
  BindingRevisionId,
  ProjectAction,
  ProjectActionId,
  ProjectActionDirectory,
  ProjectId,
} from "./projects";
import { ProjectRepositorySuggestion } from "./projectRepositoryConfig";
import { WindowId } from "./shell";
import { AgentRunRequestId } from "./agentRun";

const encoder = new TextEncoder();

/**
 * How much of a Project terminal's output one read hands back. It matches the
 * live window a Code thread's terminal is replayed with, so a reader that fell
 * behind is caught up with the same bounded tail rather than the whole
 * transcript the host keeps.
 */
export const MAX_PROJECT_TERMINAL_OUTPUT_CHARACTERS = 64 * 1024;

/**
 * How much one read may hand back to a reader that named the lines it keeps.
 * The host's transcript holds at most 8 MiB of UTF-8, and a character never
 * takes less than one byte, so the largest scrollback replay fits.
 */
export const MAX_PROJECT_TERMINAL_REPLAY_CHARACTERS = 8 * 1024 * 1024;

export const PROJECT_TERMINAL_EVENT_NAMES = {
  started: "code.project-terminal-started@1",
  ended: "code.project-terminal-ended@1",
} as const;

const TerminalGeometry = {
  columns: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 500 })),
  rows: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 500 })),
} as const;

/**
 * Which of the Project's folders a shell starts in or an action runs under:
 * the real path of one extra folder, exactly as the Project lists it. Absent
 * means the main folder. The host refuses any other path, so naming a folder
 * grants nothing the Project's own list does not.
 */
const Folder = {
  folder: Schema.optional(Schema.String.check(Schema.isMaxLength(4_096))),
} as const;

const Target = {
  projectId: ProjectId,
  terminalId: CodeTerminalId,
} as const;

/**
 * What a Project terminal runs under. It is the posture a new Code thread in
 * the same Project starts with, never Plan: nothing plans in a Project
 * terminal, and a shell a person opens is not read-only.
 */
export const ProjectTerminalPosture = Schema.Literals(["approval-gated", "full-access"]);
export type ProjectTerminalPosture = typeof ProjectTerminalPosture.Type;

/**
 * A person's command to a terminal that belongs to a Code Project rather than
 * to a thread.
 *
 * The command names the Project and the terminal and nothing else: the host
 * resolves the root, the posture, and who may reach the shell itself, so a
 * caller cannot describe its way to a folder, a credential, or someone else's
 * shell.
 */
const ActionThread = Schema.Struct({
  threadId: CodeThreadId,
  checkoutId: CodeCheckoutId,
  head: Schema.optional(Schema.String.check(Schema.isPattern(/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/))),
});
const ActionRun = Schema.Struct({
  actionId: ProjectActionId,
  name: Schema.String.check(Schema.isMaxLength(40)),
  folder: Schema.String.check(Schema.isMaxLength(4608)),
  branch: Schema.optional(Schema.String.check(Schema.isMaxLength(256))),
  thread: Schema.optional(ActionThread),
  workThreadId: Schema.optional(WorkThreadId),
  server: Schema.optional(
    Schema.Struct({
      serverId: AggregateId,
      alias: ShieldServerAlias,
      user: ShieldServerUser,
      profile: ShieldServerProfile,
      placementRevision: Schema.String.check(Schema.isPattern(/^sha256:[a-f0-9]{64}$/)),
      taskExecutionPolicy: Schema.optional(ProviderExecutionPolicy),
      confinement: Schema.Literal("none"),
    }),
  ),
});

export const WorktreePreparation = Schema.Struct({
  recipe: ProjectAction,
  state: Schema.Literals([
    "pending",
    "running",
    "succeeded",
    "failed",
    "cancelled",
    "interrupted",
    "skipped",
    "cleanup-uncertain",
  ]),
  attemptId: Schema.optional(CodeOperationId),
  startedAt: Schema.optional(UtcTimestamp),
  completedAt: Schema.optional(UtcTimestamp),
  exitCode: Schema.optional(Schema.Int),
  reason: Schema.optional(Schema.String.check(Schema.isMaxLength(512))),
});
export type WorktreePreparation = typeof WorktreePreparation.Type;
export const decodeWorktreePreparation = Schema.decodeUnknownSync(
  WorktreePreparation,
  STRICT_DECODE_OPTIONS,
);
export const WORKTREE_PREPARATION_UPDATED = "code.worktree-preparation-updated@1";
export const WorktreePreparationUpdated = Schema.Struct({
  kind: Schema.Literal("worktree-preparation-updated"),
  receiptId: WorktreeReceiptId,
  threadId: CodeThreadId,
  checkoutId: CodeCheckoutId,
  preparation: WorktreePreparation,
  updatedAt: UtcTimestamp,
});
export const decodeWorktreePreparationUpdated = Schema.decodeUnknownSync(
  WorktreePreparationUpdated,
  STRICT_DECODE_OPTIONS,
);

export const ProjectTerminalCommand = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("child-worktree-source"),
    projectId: ProjectId,
    thread: ActionThread,
    action: Schema.Literals(["inspect", "capture", "use-committed", "use-snapshot"]),
    snapshotId: Schema.optional(ChildWorktreeSnapshotId),
  }),
  Schema.Struct({
    kind: Schema.Literal("worktree-preparation"),
    projectId: ProjectId,
    thread: ActionThread,
    childRequestId: Schema.optional(AgentRunRequestId),
    attemptId: Schema.optional(CodeOperationId),
    action: Schema.Literals(["inspect", "retry", "cancel", "skip"]),
  }).check(
    Schema.makeFilter((command) => command.action !== "retry" || command.attemptId !== undefined),
  ),
  Schema.Struct({
    kind: Schema.Literal("preview-action"),
    projectId: ProjectId,
    actionId: ProjectActionId,
    ...Folder,
    thread: Schema.optional(ActionThread),
    workThreadId: Schema.optional(WorkThreadId),
  }),
  Schema.Struct({
    kind: Schema.Literal("start-action"),
    ...Target,
    ...TerminalGeometry,
    ...Folder,
    actionId: ProjectActionId,
    thread: Schema.optional(ActionThread),
    workThreadId: Schema.optional(WorkThreadId),
    projectVersion: Schema.optional(AggregateVersion),
    placementRevision: Schema.optional(
      Schema.String.check(Schema.isPattern(/^sha256:[a-f0-9]{64}$/)),
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal("start"),
    workThreadId: Schema.optional(WorkThreadId),
    ...Target,
    ...TerminalGeometry,
    ...Folder,
    /**
     * Start the Work task's provider's own command-line program, interactively,
     * instead of a shell. It needs `workThreadId`; the host resolves the
     * program, its account folder and its environment from that task's
     * provider, and the command names none of them.
     */
    program: Schema.optional(Schema.Literal("provider")),
  }),
  Schema.Struct({
    kind: Schema.Literal("attach"),
    ...Target,
    /** The lines of output the window keeps, replayed on attach; absent, the 64 KiB tail. */
    replayLines: Schema.optional(TerminalReplayLines),
  }),
  Schema.Struct({
    kind: Schema.Literal("write"),
    ...Target,
    data: Schema.String.check(
      Schema.makeFilter(
        (value) =>
          !value.includes("\0") &&
          encoder.encode(value).byteLength <= MAX_CODE_OPERATION_TERMINAL_INPUT_BYTES,
      ),
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal("resize"),
    ...Target,
    ...TerminalGeometry,
  }),
  Schema.Struct({ kind: Schema.Literal("stop"), ...Target }),
  Schema.Struct({
    kind: Schema.Literal("run-action"),
    ...Target,
    actionId: ProjectActionId,
    ...Folder,
  }),
  Schema.Struct({
    kind: Schema.Literal("suggest-actions"),
    projectId: ProjectId,
  }),
  Schema.Struct({
    kind: Schema.Literal("read-output"),
    ...Target,
    afterCharacters: NonNegativeInt,
    /**
     * The lines of output the reader keeps. A reader the host cannot continue
     * is replayed this many of the last lines rather than a 64 KiB tail.
     */
    replayLines: Schema.optional(TerminalReplayLines),
  }),
  /**
   * Asks which of the Project's shells are running, so a window or device of
   * the person can pick one up that another of theirs opened.
   */
  Schema.Struct({
    kind: Schema.Literal("list-running"),
    projectId: ProjectId,
  }),
]);
export type ProjectTerminalCommand = typeof ProjectTerminalCommand.Type;

export const ProjectTerminalView = Schema.Struct({
  action: Schema.optional(ActionRun),
  ...Target,
  state: Schema.Literals(["running", "exited", "interrupted"]),
  exitCode: Schema.optional(Schema.Int),
  posture: ProjectTerminalPosture,
  uncertainty: Schema.optional(
    Schema.Literals(["server-transport-lost", "server-stop-unconfirmed"]),
  ),
  /** The program running in place of the shell; absent at its prompt or where the host cannot say. */
  runningProgram: Schema.optional(TerminalRunningProgram),
});
export type ProjectTerminalView = typeof ProjectTerminalView.Type;

/**
 * Where a running shell was opened, as the asker sees it: `here` is the asking
 * window or device itself, `window` is a window on the computer (another one,
 * when a window asks), and `device` is a paired device, by the name the host
 * holds for it.
 */
export const ProjectShellOpenedFrom = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("here") }),
  Schema.Struct({ kind: Schema.Literal("window") }),
  Schema.Struct({
    kind: Schema.Literal("device"),
    name: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(120)),
  }),
]);
export type ProjectShellOpenedFrom = typeof ProjectShellOpenedFrom.Type;

/** A running shell of the Project that the asker may pick up. */
export const RunningProjectShell = Schema.Struct({
  terminalId: CodeTerminalId,
  openedFrom: ProjectShellOpenedFrom,
});
export type RunningProjectShell = typeof RunningProjectShell.Type;

/**
 * Output since the reader's offset. `replace` means the offset is no longer in
 * what the host keeps, so `text` is the bounded tail (or the lines the reader
 * asked to be replayed) and replaces what the reader shows; `characters` is
 * where the next read starts.
 */
export const ProjectTerminalOutput = Schema.Struct({
  text: Schema.String.check(Schema.isMaxLength(MAX_PROJECT_TERMINAL_REPLAY_CHARACTERS)),
  replace: Schema.Boolean,
  characters: NonNegativeInt,
});
export type ProjectTerminalOutput = typeof ProjectTerminalOutput.Type;

/**
 * Why the host would not act. Each reason is one the caller can do something
 * about: `unauthorized` is not this window's Project or shell, `unavailable`
 * is a Project or shell that is not there to act on, `authority-revoked` is a
 * shell the host ended because its Project was archived or rebound,
 * `host-restarted` is a shell the last run of the host left running and a
 * restart ended, which a new start may replace.
 */
export const ProjectTerminalRefusalReason = Schema.Literals([
  "unauthorized",
  "unavailable",
  "authority-revoked",
  "host-restarted",
]);
export type ProjectTerminalRefusalReason = typeof ProjectTerminalRefusalReason.Type;

/** Where a suggested action was found, shown beside it so the person can judge it. */
export const ProjectActionSuggestionSource = Schema.Literals(["package.json", "Makefile"]);
export type ProjectActionSuggestionSource = typeof ProjectActionSuggestionSource.Type;

export const ProjectActionSuggestion = Schema.Struct({
  name: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(40)),
  command: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(1_000)),
  directory: ProjectActionDirectory,
  source: ProjectActionSuggestionSource,
});
export type ProjectActionSuggestion = typeof ProjectActionSuggestion.Type;

export const WorktreeDependencyCloneSkipReason = Schema.Literals([
  "turned-off",
  "not-macos",
  "not-apfs",
  "other-volume",
  "nothing-to-clone",
]);
export type WorktreeDependencyCloneSkipReason = typeof WorktreeDependencyCloneSkipReason.Type;

const DependencyCloneNames = Schema.Array(Schema.String.check(Schema.isMaxLength(1024))).check(
  Schema.isMaxLength(64),
);

/** Host-lifetime launch details, separate from the journaled preparation record. */
export const WorktreeDependencyClone = Schema.Struct({
  state: Schema.Literals(["cloned", "skipped", "failed"]),
  reason: Schema.optional(WorktreeDependencyCloneSkipReason),
  folders: DependencyCloneNames,
  envFiles: DependencyCloneNames,
  omitted: Schema.optional(NonNegativeInt),
  failed: Schema.optional(NonNegativeInt),
  startedAt: UtcTimestamp,
  completedAt: UtcTimestamp,
});
export type WorktreeDependencyClone = typeof WorktreeDependencyClone.Type;

export const ProjectTerminalResult = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("child-worktree-source"),
    review: ChildWorktreeSourceReview,
  }),
  Schema.Struct({
    kind: Schema.Literal("worktree-preparation"),
    receiptId: WorktreeReceiptId,
    preparation: Schema.optional(WorktreePreparation),
    dependencyClone: Schema.optional(WorktreeDependencyClone),
    output: Schema.String.check(Schema.isMaxLength(MAX_PROJECT_TERMINAL_OUTPUT_CHARACTERS)),
    outputTruncated: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("project-action-preview"),
    projectId: ProjectId,
    projectVersion: AggregateVersion,
    action: ActionRun,
  }),
  Schema.Struct({
    kind: Schema.Literal("project-terminal"),
    terminal: ProjectTerminalView,
    output: Schema.optional(ProjectTerminalOutput),
  }),
  Schema.Struct({
    kind: Schema.Literal("project-action-suggestions"),
    projectId: ProjectId,
    suggestions: Schema.Array(ProjectActionSuggestion).check(Schema.isMaxLength(24)),
    /** What the repository's own `.octant/project.json` suggests; absent when it has none or the host does not read it. */
    repository: Schema.optional(ProjectRepositorySuggestion),
  }),
  Schema.Struct({
    kind: Schema.Literal("project-shells-running"),
    projectId: ProjectId,
    shells: Schema.Array(RunningProjectShell),
  }),
  Schema.Struct({
    kind: Schema.Literal("project-terminal-refused"),
    reason: ProjectTerminalRefusalReason,
    message: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(512)),
  }),
]);
export type ProjectTerminalResult = typeof ProjectTerminalResult.Type;

/**
 * Journaled when a Project terminal's shell is running. It records who owns
 * the shell and which binding it was opened against; the output is not part
 * of any record.
 */
export const ProjectTerminalStarted = Schema.Struct({
  action: Schema.optional(ActionRun),
  kind: Schema.Literal("project-terminal-started"),
  ...Target,
  windowId: WindowId,
  bindingRevisionId: BindingRevisionId,
  posture: ProjectTerminalPosture,
  startedAt: UtcTimestamp,
  /**
   * The terminal ran its Work task's provider program rather than a shell.
   * Absent is a shell, which every start recorded before the field existed was.
   */
  program: Schema.optional(Schema.Literal("provider")),
});
export type ProjectTerminalStarted = typeof ProjectTerminalStarted.Type;

export const ProjectTerminalEndReason = Schema.Literals([
  "stopped",
  "exited",
  "authority-revoked",
  "host-restarted",
  "transport-lost",
  "start-unconfirmed",
  "server-stop-unconfirmed",
]);
export type ProjectTerminalEndReason = typeof ProjectTerminalEndReason.Type;

export const ProjectTerminalEnded = Schema.Struct({
  kind: Schema.Literal("project-terminal-ended"),
  ...Target,
  reason: ProjectTerminalEndReason,
  exitCode: Schema.optional(Schema.Int),
  endedAt: UtcTimestamp,
});
export type ProjectTerminalEnded = typeof ProjectTerminalEnded.Type;

export const decodeProjectTerminalCommand = Schema.decodeUnknownSync(
  ProjectTerminalCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeProjectTerminalResult = Schema.decodeUnknownSync(
  ProjectTerminalResult,
  STRICT_DECODE_OPTIONS,
);
export const decodeProjectTerminalStarted = Schema.decodeUnknownSync(
  ProjectTerminalStarted,
  STRICT_DECODE_OPTIONS,
);
export const decodeProjectTerminalEnded = Schema.decodeUnknownSync(
  ProjectTerminalEnded,
  STRICT_DECODE_OPTIONS,
);
