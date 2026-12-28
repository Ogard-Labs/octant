import { threadCommandDecoder, threadCommandKind } from "./threadCommandSchema";
import { threadWireKind, THREAD_COMMAND } from "./threadProtocol";
import { AnyAttachmentMediaType, NATIVE_IMAGE_ATTACHMENT_MEDIA_TYPES } from "./attachmentMediaType";
import {
  NonEmptyTrimmedString,
  NonNegativeInt,
  PositiveInt,
  STRICT_DECODE_OPTIONS,
} from "./schemaPrimitives";
import {
  ConversationInputReceipt,
  ConversationInputPolicy,
  ConversationInputReference,
} from "./conversationInputs";
import { SideChatDraftReturnReferences } from "./sideChatReturn";
import { HarnessRetryEventFields } from "./harnessRetry";
import { ProviderChildObservationState } from "./providers";
import { Effect, Schema } from "effect";
import { AgentResultsSteeredIntoTurn, HelperQuestionsSteeredIntoTurn } from "./agentRun";
import { CanvasContextSelection, MAX_FOLDERLESS_TURN_CANVAS_SELECTIONS } from "./canvasContext";
import { ThreadDeliveryMark } from "./sideTasks";
import { ThreadMessagesSteeredIntoTurn } from "./threadMessageSteering";
import { ContextCompactionSettledRecord } from "./context";
import {
  ContextHandoffMessages,
  ContextHandoffOmissions,
  AccountMoveSessionHandoff,
  ProviderSwitchConversationHandoff,
  RewindConversationHandoff,
} from "./contextHandoff";
import { ExtensionSelection } from "./extensions";
import { ComputerUseDestinationSelection } from "./desktopLease";
import { AggregateVersion, UtcTimestamp } from "./events";
import { HostId } from "./host";
import { MessageSender } from "./messageSender";
import { BindingRevisionId, ProjectId } from "./projects";
import {
  GuardrailLevel,
  ProviderInstanceId,
  ProviderModelId,
  ProviderSessionId,
  ProviderResumeCursor,
  ProviderUsageLimit,
} from "./providers";
import { ThreadWorkingDirectory, ProjectWorkingFolderId } from "./workingDirectory";
import { FileMentionPathInput, MAX_FILE_MENTIONS_PER_TURN } from "./fileMention";
import { ThreadMentionIds } from "./threadMentionIdentity";
import { TrackerMentions } from "./trackerMention";
import { ThreadTaskProgressList } from "./threadTasks";
import { ThreadToolStep, ThreadToolStepList } from "./threadToolStepList";
import { ThreadWindowBoundsFields } from "./threadWindow";
import { DescribedTurnImages } from "./imageDescription";
import { ThreadId } from "./threadId";
import { FolderThreadAccess } from "./folderThreads";
import { StrictKeptProtections } from "./strictNotice";
import {
  TurnLoopNotice,
  TurnLoopNoticeCount,
  TurnLoopNoticeToolName,
  TurnStallNotice,
} from "./turnLoopNotice";

const brandedUuid = <B extends string>(brand: Parameters<typeof Schema.brand<B>>[0]) =>
  Schema.String.pipe(Schema.check(Schema.isGUID()), Schema.brand<B>(brand));
const encoder = new TextEncoder();
const boundedText = (maximumBytes: number) =>
  Schema.String.check(
    Schema.makeFilter((value) => encoder.encode(value).byteLength <= maximumBytes),
  );
const boundedNonEmptyText = (maximumBytes: number) =>
  Schema.Trimmed.check(
    Schema.isNonEmpty(),
    Schema.makeFilter((value) => encoder.encode(value).byteLength <= maximumBytes),
  );

/**
 * The most of a Work reply the turn keeps: the 32 MiB streamed-output budget
 * folderless and checkout turns have (maintainer decision, 2026-11-14), so a long Work
 * answer is no longer cut at 64 KiB. The reply is journaled once, when the
 * turn settles; a settled turn too heavy for one stream frame is read from
 * the transcript snapshot instead.
 */
export const MAX_FOLDER_TURN_RESPONSE_BYTES = 32 * 1024 * 1024;
/**
 * The most one live Work stream frame may weigh. A client refuses a heavier
 * line, so the host sends a view to the transcript snapshot instead of a
 * settled turn that would not fit.
 */
export const MAX_FOLDER_TURN_STREAM_FRAME_BYTES = 160 * 1024;
export const MAX_FOLDER_TURN_FAILURE_BYTES = 8 * 1024;

/**
 * Idempotent request identity for one Work provider turn start. Retries and
 * reconnects reuse the same id so the prompt is accepted at most once.
 */
export const FolderTurnRequestId = brandedUuid("FolderTurnRequestId");
export type FolderTurnRequestId = typeof FolderTurnRequestId.Type;

export const FolderTurnId = brandedUuid("FolderTurnId");
export type FolderTurnId = typeof FolderTurnId.Type;
export const FolderAttachmentId = brandedUuid("FolderAttachmentId");
export type FolderAttachmentId = typeof FolderAttachmentId.Type;

/**
 * Work attachments are files of any type (maintainer decision, 2026-11-16). An
 * image in {@link FOLDER_ATTACHMENT_MEDIA_TYPES} goes to a model that reads images
 * as a picture; any other file stays in the thread's attachments folder, which
 * the session reads at every level and never writes, and the turn names its
 * path for the agent to open with its own tools.
 */
export const FOLDER_ATTACHMENT_MEDIA_TYPES = NATIVE_IMAGE_ATTACHMENT_MEDIA_TYPES;
export const FolderAttachmentMediaType = AnyAttachmentMediaType;
export type FolderAttachmentMediaType = typeof FolderAttachmentMediaType.Type;
export const MAX_FOLDER_ATTACHMENT_BYTES = 10_485_760;
export const MAX_FOLDER_TURN_ATTACHMENTS = 20;
export const MAX_FOLDER_ATTACHMENT_DISPLAY_NAME_LENGTH = 255;
const FolderAttachmentDigest = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/));

/**
 * What the host kept for one image: the id the renderer chose, and the name,
 * media type, size, and digest this process measured from the bytes it wrote.
 */
export const FolderAttachmentReference = Schema.Struct({
  attachmentId: FolderAttachmentId,
  displayName: Schema.Trimmed.check(
    Schema.isNonEmpty(),
    Schema.isMaxLength(MAX_FOLDER_ATTACHMENT_DISPLAY_NAME_LENGTH),
  ),
  mediaType: FolderAttachmentMediaType,
  byteLength: Schema.Int.check(
    Schema.isBetween({ minimum: 1, maximum: MAX_FOLDER_ATTACHMENT_BYTES }),
  ),
  digest: FolderAttachmentDigest,
  source: Schema.optional(ConversationInputReference.fields.source),
});
export type FolderAttachmentReference = typeof FolderAttachmentReference.Type;

/**
 * Exact server-validated authority for a Project-backed folder turn. The
 * renderer must name the host, Project, binding revision, working directory,
 * and confinement posture; Code, shell, Git, worktree, and PR authority are
 * never part of this snapshot and are rejected by excess-property decoding.
 */
export const FolderTurnAuthority = Schema.Struct({
  hostId: HostId,
  projectId: ProjectId,
  bindingRevisionId: BindingRevisionId,
  workingDirectory: ThreadWorkingDirectory,
  workingFolderId: Schema.optional(ProjectWorkingFolderId),
  confinementPosture: Schema.Literal("project-root-confined"),
  providerInstanceId: ProviderInstanceId,
  modelId: ProviderModelId,
});
export type FolderTurnAuthority = typeof FolderTurnAuthority.Type;

/**
 * How a folder turn could run commands or Git: `denied` on a turn accepted
 * before Work shared Code's capability set, otherwise the guardrail level the
 * turn ran at, which decides who approved each command.
 */
export const FolderTurnShellAuthority = Schema.Union([Schema.Literal("denied"), GuardrailLevel]);
export type FolderTurnShellAuthority = typeof FolderTurnShellAuthority.Type;

/**
 * Honest capability facts retained with every accepted folder turn, so the
 * level a turn ran at survives reconnect and restart. `unconfined` is a turn
 * at Full access, which runs with no OS sandbox; worktrees, pull requests and
 * Code checkouts stay Code's.
 */
export const FolderTurnCapabilityFacts = Schema.Struct({
  workspace: Schema.Literal("project-backed"),
  confinement: Schema.Literals(["project-root-confined", "unconfined"]),
  shell: FolderTurnShellAuthority,
  git: FolderTurnShellAuthority,
  worktree: Schema.Literal("denied"),
  pullRequest: Schema.Literal("denied"),
  code: Schema.Literal("denied"),
});
export type FolderTurnCapabilityFacts = typeof FolderTurnCapabilityFacts.Type;

export const FolderTurnLifecycleStatus = Schema.Literals([
  "accepted",
  "running",
  "completed",
  "cancelled",
  "failed",
  "waiting",
]);
export type FolderTurnLifecycleStatus = typeof FolderTurnLifecycleStatus.Type;

export const FolderTurnFailure = Schema.Struct({
  category: Schema.Literals([
    "invalid",
    "unauthorized",
    "unavailable",
    "tools-changed",
    "unsupported",
    "interrupted",
    "failed",
    "stale",
    "rate-limited",
  ]),
  message: boundedNonEmptyText(MAX_FOLDER_TURN_FAILURE_BYTES),
  /**
   * The provider's own usage-limit signal, when stopping this turn was one.
   * Kept beside the message so a "temporary/exhausted/billing" truth survives
   * the category's coarse vocabulary.
   */
  usageLimit: Schema.optional(ProviderUsageLimit),
  /**
   * Why the host ended or refused the turn, where the category alone cannot
   * say: `restart` for a turn a host restart cut off, `restart-before-provider`
   * for one it cut off while the turn was still only accepted, so its message
   * never reached its provider, `admission-withdrawn` for an accepted turn its
   * host caller's admission check withdrew before the provider request, and
   * `spend-ceiling` for a turn the spend ceiling refused. A workflow reads a
   * cut-off only from the two restart causes, so no other interruption reads
   * as one, and reads on any later start whether the turn reached its provider.
   */
  cause: Schema.optional(
    Schema.Literals(["restart", "restart-before-provider", "admission-withdrawn", "spend-ceiling"]),
  ),
});
export type FolderTurnFailure = typeof FolderTurnFailure.Type;

/**
 * One durable transcript entry for a folder turn. User text is the accepted
 * prompt; assistant text accumulates provider deltas. Status is set only on
 * assistant entries when the turn is non-completed.
 */
export const FolderTranscriptEntry = Schema.Struct({
  role: Schema.Literals(["user", "assistant"]),
  text: boundedText(MAX_FOLDER_TURN_RESPONSE_BYTES),
  status: Schema.optional(
    Schema.Literals(["running", "waiting", "completed", "cancelled", "failed", "interrupted"]),
  ),
});
export type FolderTranscriptEntry = typeof FolderTranscriptEntry.Type;

/**
 * Bound on how many written paths one turn names. Past this the record says
 * `truncated` and the surface re-reads the folder, which is cheaper and more
 * honest than naming a thousand files in a transcript.
 */
export const MAX_FOLDER_TURN_WRITTEN_PATHS = 32;

/**
 * The files in the bound folder that changed while one turn ran.
 *
 * This is an observation, not a claim about authorship. Work runs the provider
 * inside the folder and the provider writes with its own tools, so the host
 * cannot be told what was written — it can only watch. Anything else changing
 * the folder during the turn is recorded here too, which is why the vocabulary
 * is "changed while this ran" and never "the assistant created".
 *
 * `truncated` is authoritative: a turn that touched more paths than the record
 * holds says so, and the surface refreshes wholesale rather than presenting a
 * partial list as everything that happened.
 */
export const FolderTurnWrittenFiles = Schema.Struct({
  paths: Schema.Array(NonEmptyTrimmedString).check(
    Schema.isMaxLength(MAX_FOLDER_TURN_WRITTEN_PATHS),
  ),
  truncated: Schema.Boolean,
});
export type FolderTurnWrittenFiles = typeof FolderTurnWrittenFiles.Type;

/**
 * A fork's first own turn on a provider that keeps its conversation in a
 * session of its own: the source's turns through the fork point, carried into
 * the fork, go to a new session as bounded, attributed text.
 */
export const FolderForkConversationHandoff = Schema.Struct({
  reason: Schema.Literal("fork"),
  messages: ContextHandoffMessages,
  omissions: ContextHandoffOmissions,
  /** Whether the fork had taken in outside content when the handoff was read. */
  externalContentIngested: Schema.Boolean,
  nativeSessionTransferred: Schema.Literal(false),
  hiddenReasoningTransferred: Schema.Literal(false),
  inputReceipt: Schema.optional(ConversationInputReceipt),
});
export type FolderForkConversationHandoff = typeof FolderForkConversationHandoff.Type;

/** What a folder turn started its session with that it did not write itself, by cause. */
export const FolderTurnHandoff = Schema.Union([
  ProviderSwitchConversationHandoff,
  AccountMoveSessionHandoff,
  RewindConversationHandoff,
  FolderForkConversationHandoff,
]);
export type FolderTurnHandoff = typeof FolderTurnHandoff.Type;

/**
 * The source turn a fork's carried copy came from. A carried turn ran in the
 * source, never in the fork, so no session it names is the fork's to resume.
 */
export const FolderTurnCarriedFrom = Schema.Struct({
  threadId: ThreadId,
  requestId: FolderTurnRequestId,
});
export type FolderTurnCarriedFrom = typeof FolderTurnCarriedFrom.Type;

/** Host-computed framed input accepted with this turn, never a public start-command claim. */
export const FolderExternalInputReceipt = Schema.Struct({
  referenceId: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(512)),
  digest: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
});
export type FolderExternalInputReceipt = typeof FolderExternalInputReceipt.Type;

export const FolderTurnState = Schema.Struct({
  toolCatalogHandoff: Schema.optional(Schema.Boolean),
  /** The turn started a clean provider session, with nothing of the thread handed over. */
  freshContext: Schema.optional(Schema.Boolean),
  externalInput: Schema.optional(FolderExternalInputReceipt),
  inputReceipt: Schema.optional(ConversationInputReceipt),
  requestId: FolderTurnRequestId,
  threadId: ThreadId,
  turnId: FolderTurnId,
  projectId: ProjectId,
  authority: FolderTurnAuthority,
  providerSessionId: Schema.optional(ProviderSessionId),
  resumeCursor: Schema.optional(ProviderResumeCursor),
  /**
   * The conversation text this turn's new provider session was started with,
   * when the provider changed and the new one keeps its history in a session.
   * Journaled with the turn's acceptance, before the provider is sent anything.
   */
  handoff: Schema.optional(FolderTurnHandoff),
  /**
   * What Strict kept for the provider launch this turn ran on, as the host
   * decided it at launch. Absent when the launch was not Strict.
   */
  strictKept: Schema.optional(StrictKeptProtections),
  /** Repeated identical tool call notice or Strict stop recorded on this turn. */
  loopNotice: Schema.optional(TurnLoopNotice),
  /** Silent-turn notice recorded outside Strict when the stalled-turn limit elapsed. */
  stallNotice: Schema.optional(TurnStallNotice),
  /** Present on a fork's copy of one of its source's turns. */
  carriedFrom: Schema.optional(FolderTurnCarriedFrom),
  status: FolderTurnLifecycleStatus,
  prompt: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(200_000)),
  extensionSelections: Schema.optional(
    Schema.Array(ExtensionSelection).check(Schema.isMaxLength(32)),
  ),
  response: Schema.optional(boundedText(MAX_FOLDER_TURN_RESPONSE_BYTES)),
  transcript: Schema.Array(FolderTranscriptEntry).check(Schema.isMaxLength(8)),
  attachments: Schema.optional(
    Schema.Array(FolderAttachmentReference).check(Schema.isMaxLength(MAX_FOLDER_TURN_ATTACHMENTS)),
  ),
  /** The attached images a Sees images model described, and which model. */
  describedImages: Schema.optional(DescribedTurnImages),
  failure: Schema.optional(FolderTurnFailure),
  /** Files that changed in the bound folder while this turn ran. */
  wroteFiles: Schema.optional(FolderTurnWrittenFiles),
  /** The provider's own task list for this turn, restated whole as it moves. */
  tasks: Schema.optional(ThreadTaskProgressList),
  /**
   * The tool calls this turn made, in arrival order: name, state, and a
   * bounded progress or result message. A call's input and output are kept
   * apart from the turn, as its tool-call record.
   */
  toolSteps: Schema.optional(ThreadToolStepList),
  /** Whether the turn called more tools than `toolSteps` keeps. */
  toolStepsTruncated: Schema.optional(Schema.Boolean),
  /**
   * How many calls past the limit got no row, when the host counted them.
   * Absent on a host that does not count, which is not the same as zero.
   */
  toolStepsSkipped: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
  /**
   * The turn's cumulative time in private reasoning, measured from the
   * provider's own event stamps and restated as the running total. A re-read
   * never sees reasoning text — only the number.
   */
  reasoningMs: Schema.optional(NonNegativeInt),
  childObservations: Schema.optional(ProviderChildObservationState),
  /**
   * Set only on a turn the host started to deliver owed reports — a finished
   * subagent run's result or a side task's report; journaled with the turn's
   * acceptance so replay keeps the mark.
   */
  delivery: Schema.optional(ThreadDeliveryMark),
  /** Who sent this turn's message when it was not the person here. */
  sender: Schema.optional(MessageSender),
  /** Finished children's results steered into this turn while it ran, in arrival order. */
  steeredResults: Schema.optional(AgentResultsSteeredIntoTurn),
  /** Helpers' questions steered into this turn while it ran, in arrival order. */
  steeredQuestions: Schema.optional(HelperQuestionsSteeredIntoTurn),
  /** The person's messages steered into this turn while it ran, in arrival order. */
  steeredMessages: Schema.optional(ThreadMessagesSteeredIntoTurn),
  capabilities: FolderTurnCapabilityFacts,
  sideChatReturns: Schema.optional(SideChatDraftReturnReferences),
  /** The threads this turn's message mentioned; absent when it mentioned none. */
  threadMentionIds: Schema.optional(ThreadMentionIds),
  /** The pull requests and issues this turn's message mentioned; absent when it mentioned none. */
  trackerMentions: Schema.optional(TrackerMentions),
  version: AggregateVersion,
  acceptedAt: UtcTimestamp,
  updatedAt: UtcTimestamp,
});
export type FolderTurnState = typeof FolderTurnState.Type;

export const StartFolderThreadTurnCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.folder.startTurn),
  /** Send only as the first turn on the reviewed thread, Project and provider. */
  expectedFirstTurn: Schema.optional(
    Schema.Struct({
      threadVersion: PositiveInt,
      projectVersion: PositiveInt,
      providerVersion: PositiveInt,
    }),
  ),
  /** Explicit consent to a fresh native session with a bounded conversation handoff. */
  toolCatalogHandoff: Schema.optional(Schema.Boolean),
  /**
   * A clean provider session with no handoff: the turn sees none of the
   * thread's earlier conversation. A routine's run asks for it when its
   * routine starts each run fresh; later turns continue this turn's session.
   */
  freshContext: Schema.optional(Schema.Boolean),
  requestId: FolderTurnRequestId,
  threadId: ThreadId,
  turnId: FolderTurnId,
  prompt: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(200_000)),
  /**
   * The person typed (pasted, or dictated) this message into a composer. Only
   * a composer sets it; a button, template, routine, side task, delivery, or
   * outside agent does not. The host honours it on the person's own routes
   * alone and ignores it everywhere else.
   */
  typedByPerson: Schema.optional(Schema.Literal(true)),
  computerUseSelection: Schema.optional(ExtensionSelection),
  /** Where Computer acts for this turn: absent uses this host's screen or the thread's sole headless lease. */
  computerUseDestination: Schema.optional(ComputerUseDestinationSelection),
  extensionSelections: Schema.optional(
    Schema.Array(ExtensionSelection).check(Schema.isMaxLength(32)),
  ),
  authority: FolderTurnAuthority,
  /**
   * Images already staged for this thread. Ids only: the host reads the bytes
   * it staged itself, so a renderer cannot send the provider an image the host
   * never accepted, and the journal records the attachment by name and digest
   * rather than by content.
   */
  contextInputPolicy: Schema.optional(ConversationInputPolicy),
  attachmentIds: Schema.optional(
    Schema.Array(FolderAttachmentId).check(Schema.isMaxLength(MAX_FOLDER_TURN_ATTACHMENTS)),
  ),
  /**
   * `#thread` mentions this turn points at. Ids only: the host re-derives the
   * sender's Open authority over each thread and reads its bounded transcript
   * at turn time, so a mention contributes read-only context to this turn
   * alone and never enters the prompt the journal records as the user's
   * message.
   */
  sideChatReturns: Schema.optional(SideChatDraftReturnReferences),
  threadMentionIds: Schema.optional(ThreadMentionIds),
  /**
   * `@file` mentions this turn points at. Relative paths only: the host
   * classifies each path against the thread's bound Project root and reads
   * the file itself. A path that escapes is refused before any read.
   */
  fileMentionPaths: Schema.optional(
    Schema.Array(FileMentionPathInput).check(Schema.isMaxLength(MAX_FILE_MENTIONS_PER_TURN)),
  ),
  /** Opaque artifact/element references reauthorized under this thread's scope at turn time. */
  canvasSelections: Schema.optional(
    Schema.Array(CanvasContextSelection).check(
      Schema.isMaxLength(MAX_FOLDERLESS_TURN_CANVAS_SELECTIONS),
    ),
  ),
  /**
   * Set only by the host's own delivery of owed reports — a finished
   * subagent run's result or a side task's report: the turn carries them
   * into this thread and the mark is verified against the journaled records
   * before the turn is admitted, so a caller cannot claim a delivery the
   * journal does not record.
   */
  delivery: Schema.optional(ThreadDeliveryMark),
});
export type StartFolderThreadTurnCommand = typeof StartFolderThreadTurnCommand.Type;

export const CancelFolderTurnCommand = Schema.Struct({
  kind: Schema.Literals([
    threadWireKind(THREAD_COMMAND.folder.cancelTurn),
    threadWireKind(THREAD_COMMAND.folder.forceStopTurn),
  ]).transform([THREAD_COMMAND.folder.cancelTurn, THREAD_COMMAND.folder.forceStopTurn]),
  requestId: FolderTurnRequestId,
  threadId: ThreadId,
  turnId: FolderTurnId,
});
export type CancelFolderTurnCommand = typeof CancelFolderTurnCommand.Type;

export const FolderTurnLookupResult = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("accepted"),
    turn: FolderTurnState,
  }),
  Schema.Struct({
    kind: Schema.Literal("ambiguous"),
    requestId: FolderTurnRequestId,
    threadId: ThreadId,
    turnId: FolderTurnId,
    prompt: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(200_000)),
    capabilities: FolderTurnCapabilityFacts,
    message: NonEmptyTrimmedString,
    acceptedAt: UtcTimestamp,
    updatedAt: UtcTimestamp,
  }),
  Schema.Struct({
    kind: Schema.Literal("not-created"),
    requestId: FolderTurnRequestId,
    message: NonEmptyTrimmedString,
  }),
]);
export type FolderTurnLookupResult = typeof FolderTurnLookupResult.Type;

export const FolderTurnCancelResult = Schema.Struct({
  kind: Schema.Literals(["turn-cancelled", "turn-already-terminal", "stop-requested"]),
  requestId: FolderTurnRequestId,
  threadId: ThreadId,
  turnId: FolderTurnId,
  status: FolderTurnLifecycleStatus,
});
export type FolderTurnCancelResult = typeof FolderTurnCancelResult.Type;

/**
 * The most turns one transcript answer carries. A thread may hold more; the
 * answer then holds its newest turns, because a client that cannot decode the
 * answer cannot open the thread at all.
 */
export const MAX_FOLDER_TRANSCRIPT_TURNS = 64;

/**
 * Thread-scoped transcript bootstrap for reconnect. Returns the newest
 * `MAX_FOLDER_TRANSCRIPT_TURNS` turns, oldest first, of the exact folder thread
 * the window is authorized to read.
 */
export const FolderThreadTranscript = Schema.Struct({
  threadId: ThreadId,
  turns: Schema.Array(FolderTurnState).check(Schema.isMaxLength(MAX_FOLDER_TRANSCRIPT_TURNS)),
  liveCursor: Schema.Int.pipe(
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
    Schema.withDecodingDefaultType(Effect.succeed(0)),
  ),
});
export type FolderThreadTranscript = typeof FolderThreadTranscript.Type;

/**
 * One page of a folder thread: a contiguous run of at most
 * `MAX_FOLDER_TRANSCRIPT_TURNS` turns, oldest first, that may stop short of the
 * limit to keep the answer's text bounded. Without an anchor it is the newest
 * turns; with `before` it is the turns just before the named one, so a client
 * walks back by naming its oldest loaded turn. `liveCursor` is the stream
 * position this page was read at.
 */
export const FolderThreadTranscriptWindow = Schema.Struct({
  version: Schema.Literal(1),
  threadId: ThreadId,
  turns: Schema.Array(FolderTurnState).check(Schema.isMaxLength(MAX_FOLDER_TRANSCRIPT_TURNS)),
  liveCursor: NonNegativeInt,
  ...ThreadWindowBoundsFields,
  /**
   * The person rewound the thread and it has accepted no turn since. The
   * session its last kept turn ran in still holds the removed turns, so the
   * next turn neither resumes it nor copies it to another account: a window
   * says so before the person sends. On the newest page only.
   */
  rewoundSinceLatestTurn: Schema.optional(Schema.Literal(true)),
});
export type FolderThreadTranscriptWindow = typeof FolderThreadTranscriptWindow.Type;

/** What a window read asks for: a page size and at most one anchor turn. */
export const FolderThreadTranscriptWindowRequest = Schema.Struct({
  limit: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_FOLDER_TRANSCRIPT_TURNS })),
  before: Schema.optional(FolderTurnRequestId),
});
export type FolderThreadTranscriptWindowRequest = typeof FolderThreadTranscriptWindowRequest.Type;

/** Process-local Work response updates after a durable transcript snapshot. */
export const FolderTurnStreamFrame = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("response-delta"),
    sequence: PositiveInt,
    threadId: ThreadId,
    requestId: FolderTurnRequestId,
    text: boundedText(MAX_FOLDER_TURN_RESPONSE_BYTES),
  }),
  Schema.Struct({
    kind: Schema.Literal("turn-tasks"),
    sequence: PositiveInt,
    threadId: ThreadId,
    requestId: FolderTurnRequestId,
    tasks: ThreadTaskProgressList,
  }),
  Schema.Struct({
    kind: Schema.Literal("turn-tools"),
    sequence: PositiveInt,
    threadId: ThreadId,
    requestId: FolderTurnRequestId,
    toolSteps: ThreadToolStepList,
    toolStepsTruncated: Schema.Boolean,
    toolStepsSkipped: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
  }),
  Schema.Struct({
    kind: Schema.Literal("turn-tool-step"),
    sequence: PositiveInt,
    threadId: ThreadId,
    requestId: FolderTurnRequestId,
    toolStep: Schema.optional(ThreadToolStep),
    toolStepsTruncated: Schema.Boolean,
    toolStepsSkipped: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
    /** The turn's cumulative reasoning total, restated; never reasoning text. */
    reasoningMs: Schema.optional(NonNegativeInt),
  }),
  Schema.Struct({
    kind: Schema.Literal("turn-settled"),
    sequence: PositiveInt,
    threadId: ThreadId,
    turn: FolderTurnState,
  }),
  Schema.Struct({
    ...HarnessRetryEventFields,
    sequence: PositiveInt,
    threadId: ThreadId,
    requestId: FolderTurnRequestId,
  }).check(Schema.makeFilter((frame) => frame.attempt <= frame.maxAttempts)),
  Schema.Struct({
    kind: Schema.Literal("provider-retry-cleared"),
    sequence: PositiveInt,
    threadId: ThreadId,
    requestId: FolderTurnRequestId,
  }),
  Schema.Struct({
    kind: Schema.Literal("compaction-settled"),
    sequence: PositiveInt,
    threadId: ThreadId,
    compaction: ContextCompactionSettledRecord,
  }),
  Schema.Struct({
    kind: Schema.Literal("turn-loop-noticed"),
    sequence: PositiveInt,
    threadId: ThreadId,
    requestId: FolderTurnRequestId,
    notice: TurnLoopNotice,
  }),
  Schema.Struct({
    kind: Schema.Literal("turn-loop-stopped"),
    sequence: PositiveInt,
    threadId: ThreadId,
    requestId: FolderTurnRequestId,
    notice: TurnLoopNotice,
  }),
  Schema.Struct({
    kind: Schema.Literal("turn-stall-noticed"),
    sequence: PositiveInt,
    threadId: ThreadId,
    requestId: FolderTurnRequestId,
    notice: TurnStallNotice,
  }),
  Schema.Struct({
    kind: Schema.Literal("snapshot-required"),
    sequence: NonNegativeInt,
    threadId: ThreadId,
  }),
]);
export type FolderTurnStreamFrame = typeof FolderTurnStreamFrame.Type;

export const FolderTurnAccepted = Schema.Struct({
  externalInput: Schema.optional(FolderExternalInputReceipt),
  inputReceipt: Schema.optional(ConversationInputReceipt),
  kind: Schema.Literal("turn-accepted"),
  toolCatalogHandoff: Schema.optional(Schema.Boolean),
  freshContext: Schema.optional(Schema.Boolean),
  requestId: FolderTurnRequestId,
  threadId: ThreadId,
  turnId: FolderTurnId,
  projectId: ProjectId,
  authority: FolderTurnAuthority,
  providerSessionId: ProviderSessionId,
  resumeCursor: Schema.optional(ProviderResumeCursor),
  handoff: Schema.optional(FolderTurnHandoff),
  carriedFrom: Schema.optional(FolderTurnCarriedFrom),
  sideChatReturns: Schema.optional(SideChatDraftReturnReferences),
  /** The threads this turn's message mentioned; absent when it mentioned none. */
  threadMentionIds: Schema.optional(ThreadMentionIds),
  /** The pull requests and issues this turn's message mentioned; absent when it mentioned none. */
  trackerMentions: Schema.optional(TrackerMentions),
  prompt: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(200_000)),
  attachments: Schema.optional(
    Schema.Array(FolderAttachmentReference).check(Schema.isMaxLength(MAX_FOLDER_TURN_ATTACHMENTS)),
  ),
  /** The attached images a Sees images model described, and which model. */
  describedImages: Schema.optional(DescribedTurnImages),
  extensionSelections: Schema.optional(
    Schema.Array(ExtensionSelection).check(Schema.isMaxLength(32)),
  ),
  capabilities: FolderTurnCapabilityFacts,
  /**
   * The level this turn ran at, recorded only when a routine's level or a
   * caller's ceiling held it apart from its thread's (or it continues such a
   * turn after a usage limit). Absent when it followed its thread.
   */
  access: Schema.optional(FolderThreadAccess),
  /**
   * Present only on a turn the host itself accepted to deliver owed reports —
   * a finished subagent run's result or a side task's report — journaled so
   * the delivery's idempotency mark survives replay.
   */
  delivery: Schema.optional(ThreadDeliveryMark),
  /** Who sent the message, as the host knew it at acceptance; the person when absent. */
  sender: Schema.optional(MessageSender),
  acceptedAt: UtcTimestamp,
});
export type FolderTurnAccepted = typeof FolderTurnAccepted.Type;

export const FolderTurnUpdated = Schema.Struct({
  resumeCursor: Schema.optional(ProviderResumeCursor),
  /**
   * The settled state a fork copied from its source turn. Nothing ran in the
   * fork, so observers of finished turns (notifications, the message queue)
   * pass it by.
   */
  carried: Schema.optional(Schema.Literal(true)),
  kind: Schema.Literal("turn-updated"),
  requestId: FolderTurnRequestId,
  threadId: ThreadId,
  turnId: FolderTurnId,
  status: Schema.Literals(["running", "completed", "cancelled", "failed", "waiting"]),
  response: Schema.optional(boundedText(MAX_FOLDER_TURN_RESPONSE_BYTES)),
  transcript: Schema.optional(Schema.Array(FolderTranscriptEntry).check(Schema.isMaxLength(8))),
  wroteFiles: Schema.optional(FolderTurnWrittenFiles),
  failure: Schema.optional(FolderTurnFailure),
  tasks: Schema.optional(ThreadTaskProgressList),
  toolSteps: Schema.optional(ThreadToolStepList),
  toolStepsTruncated: Schema.optional(Schema.Boolean),
  toolStepsSkipped: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
  /** The turn's cumulative reasoning total, restated; never reasoning text. */
  reasoningMs: Schema.optional(NonNegativeInt),
  childObservations: Schema.optional(ProviderChildObservationState),
  /** What Strict kept for this turn's launch; journaled once, as the launch starts. */
  strictKept: Schema.optional(StrictKeptProtections),
  updatedAt: UtcTimestamp,
});
export type FolderTurnUpdated = typeof FolderTurnUpdated.Type;

/**
 * Rewind a folder thread in place to just before one of its turns. Work takes no
 * file checkpoints, so only the conversation is taken back; the files stay as
 * they are. `rewindId` names the journaled removal, so a retry answers from it.
 */
export const RewindFolderThreadCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.folder.rewind),
  rewindId: FolderTurnRequestId,
  threadId: ThreadId,
  /** The first turn the rewind removes; every later turn goes with it. */
  fromRequestId: FolderTurnRequestId,
});
export type RewindFolderThreadCommand = typeof RewindFolderThreadCommand.Type;

/** The most turns one rewind names; a longer tail is refused rather than half removed. */
export const MAX_FOLDER_REWOUND_TURNS = 10_000;

/**
 * The journaled removal: the turns a rewind took out of the thread, in thread
 * order. The removed turns stay in the journal under their own requests; this
 * record is what keeps them out of the thread and away from the model.
 */
export const FolderThreadRewound = Schema.Struct({
  kind: Schema.Literal("thread-rewound"),
  rewindId: FolderTurnRequestId,
  threadId: ThreadId,
  fromRequestId: FolderTurnRequestId,
  removedRequestIds: Schema.NonEmptyArray(FolderTurnRequestId).check(
    Schema.isMaxLength(MAX_FOLDER_REWOUND_TURNS),
  ),
  rewoundAt: UtcTimestamp,
});
export type FolderThreadRewound = typeof FolderThreadRewound.Type;

/** What a rewind did; the first removed turn's prompt goes back to the composer. */
export const FolderThreadRewindResult = Schema.Struct({
  kind: Schema.Literal("thread-rewound"),
  threadId: ThreadId,
  fromRequestId: FolderTurnRequestId,
  removedTurns: PositiveInt,
  prompt: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(200_000)),
});
export type FolderThreadRewindResult = typeof FolderThreadRewindResult.Type;

export const FolderTurnLoopNoticed = Schema.Struct({
  kind: Schema.Literal("turn-loop-noticed"),
  requestId: FolderTurnRequestId,
  threadId: ThreadId,
  turnId: FolderTurnId,
  toolName: TurnLoopNoticeToolName,
  count: TurnLoopNoticeCount,
  occurredAt: UtcTimestamp,
});
export type FolderTurnLoopNoticed = typeof FolderTurnLoopNoticed.Type;

export const FolderTurnLoopStopped = Schema.Struct({
  kind: Schema.Literal("turn-loop-stopped"),
  requestId: FolderTurnRequestId,
  threadId: ThreadId,
  turnId: FolderTurnId,
  toolName: TurnLoopNoticeToolName,
  count: TurnLoopNoticeCount,
  occurredAt: UtcTimestamp,
});
export type FolderTurnLoopStopped = typeof FolderTurnLoopStopped.Type;

export const FolderTurnStallNoticed = Schema.Struct({
  kind: Schema.Literal("turn-stall-noticed"),
  requestId: FolderTurnRequestId,
  threadId: ThreadId,
  turnId: FolderTurnId,
  idleMs: PositiveInt,
  occurredAt: UtcTimestamp,
});
export type FolderTurnStallNoticed = typeof FolderTurnStallNoticed.Type;

export const FOLDER_TURN_EVENT_NAMES = [
  "thread.folder.turn-accepted@1",
  "thread.folder.turn-updated@1",
  "thread.folder.turn-loop-noticed@1",
  "thread.folder.turn-loop-stopped@1",
  "thread.folder.turn-stall-noticed@1",
  "thread.folder-rewound@1",
] as const;
export type FolderTurnEventName = (typeof FOLDER_TURN_EVENT_NAMES)[number];

/**
 * What a folder turn accepted before Work shared Code's capability set ran
 * with; a turn journaled without facts replays as these.
 */
export const FOLDER_TURN_CAPABILITIES: FolderTurnCapabilityFacts = {
  workspace: "project-backed",
  confinement: "project-root-confined",
  shell: "denied",
  git: "denied",
  worktree: "denied",
  pullRequest: "denied",
  code: "denied",
};

export const decodeFolderTurnRequestId = Schema.decodeUnknownSync(
  FolderTurnRequestId,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderTurnId = Schema.decodeUnknownSync(FolderTurnId, STRICT_DECODE_OPTIONS);
export const decodeFolderAttachmentId = Schema.decodeUnknownSync(
  FolderAttachmentId,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderAttachmentMediaType = Schema.decodeUnknownSync(
  FolderAttachmentMediaType,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderAttachmentReference = Schema.decodeUnknownSync(
  FolderAttachmentReference,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderTurnAuthority = Schema.decodeUnknownSync(
  FolderTurnAuthority,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderTurnCapabilityFacts = Schema.decodeUnknownSync(
  FolderTurnCapabilityFacts,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderTurnFailure = Schema.decodeUnknownSync(
  FolderTurnFailure,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderTranscriptEntry = Schema.decodeUnknownSync(
  FolderTranscriptEntry,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderTurnState = Schema.decodeUnknownSync(
  FolderTurnState,
  STRICT_DECODE_OPTIONS,
);
export const decodeStartFolderThreadTurnCommand = threadCommandDecoder(
  StartFolderThreadTurnCommand,
);
export const decodeCancelFolderTurnCommand = threadCommandDecoder(CancelFolderTurnCommand);
export const decodeFolderTurnLookupResult = Schema.decodeUnknownSync(
  FolderTurnLookupResult,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderTurnCancelResult = Schema.decodeUnknownSync(
  FolderTurnCancelResult,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderThreadTranscript = Schema.decodeUnknownSync(
  FolderThreadTranscript,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderThreadTranscriptWindow = Schema.decodeUnknownSync(
  FolderThreadTranscriptWindow,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderThreadTranscriptWindowRequest = Schema.decodeUnknownSync(
  FolderThreadTranscriptWindowRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderTurnStreamFrame = Schema.decodeUnknownSync(
  FolderTurnStreamFrame,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderTurnAccepted = Schema.decodeUnknownSync(
  FolderTurnAccepted,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderTurnUpdated = Schema.decodeUnknownSync(
  FolderTurnUpdated,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderTurnLoopNoticed = Schema.decodeUnknownSync(
  FolderTurnLoopNoticed,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderTurnLoopStopped = Schema.decodeUnknownSync(
  FolderTurnLoopStopped,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderTurnStallNoticed = Schema.decodeUnknownSync(
  FolderTurnStallNoticed,
  STRICT_DECODE_OPTIONS,
);
export const decodeRewindFolderThreadCommand = threadCommandDecoder(RewindFolderThreadCommand);
export const decodeFolderThreadRewound = Schema.decodeUnknownSync(
  FolderThreadRewound,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderThreadRewindResult = Schema.decodeUnknownSync(
  FolderThreadRewindResult,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderTurnWrittenFiles = Schema.decodeUnknownSync(
  FolderTurnWrittenFiles,
  STRICT_DECODE_OPTIONS,
);

export const decodeFolderExternalInputReceipt = Schema.decodeUnknownSync(
  FolderExternalInputReceipt,
  STRICT_DECODE_OPTIONS,
);
