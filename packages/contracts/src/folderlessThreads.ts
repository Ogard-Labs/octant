import { threadCommandDecoder, threadCommandKind } from "./threadCommandSchema";
import { THREAD_PROTOCOL, THREAD_COMMAND } from "./threadProtocol";
import { ThreadFields, ThreadLifecycleWithoutCheckout } from "./threadFields";
import { ThreadId } from "./threadId";
import {
  ConversationInputReceipt,
  ConversationInputPolicy,
  ConversationInputReference,
} from "./conversationInputs";
import { GuidString, NonEmptyTrimmedString, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { MAX_QUESTION_OPTIONS, Questionnaire, QuestionnaireAnswerText } from "./questionnaire";
import { SideChatSourceReceipt, SideChatDraftReturnReferences } from "./sideChatReturn";
import { personDecides } from "./hostAnswer";
import { HarnessRetryNotice } from "./harnessRetry";
import {
  TurnLoopNotice,
  TurnLoopNoticeCount,
  TurnLoopNoticeToolName,
  TurnStallNotice,
} from "./turnLoopNotice";
import {
  HarnessQuestionFile,
  HarnessQuestionFileReceipts,
  QuestionFileOfferFields,
} from "./questionFiles";
import { MAX_HARNESS_QUESTION_FILES, ProviderChildObservationState } from "./providers";
import { Effect, Schema } from "effect";
import { AnyAttachmentMediaType } from "./attachmentMediaType";
export { NATIVE_VIDEO_ATTACHMENT_MEDIA_TYPES } from "./attachmentMediaType";
import { DescribedImageName, ImageDescribedBy } from "./imageDescription";
import {
  AgentResultsSteeredIntoTurn,
  HelperQuestionsSteeredIntoTurn,
  AgentRunId,
  AgentRunResultDeliveryRunIds,
  AgentRunResultDeliveryGenerations,
} from "./agentRun";
import {
  HelperQuestionRequests,
  MAX_SIDE_TASK_REPORT_DELIVERY_BATCH_SIZE,
  ThreadDeliveryMark,
} from "./sideTasks";
import { ContextCompactionSettledRecord, ContextManifestId } from "./context";
import {
  ContextHandoffMessages,
  ContextHandoffOmissions,
  AccountMoveSessionHandoff,
  ProviderSwitchConversationHandoff,
  RewindConversationHandoff,
} from "./contextHandoff";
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
import { ExtensionSelection } from "./extensions";
import { HostId } from "./host";
import { MultiModelPool, MultiModelRouteDecisionReceipt } from "./multiModelPool";
import { ProjectId } from "./projects";
import {
  ProviderInstanceId,
  ProviderModelId,
  ProviderModelOptionValues,
  ProviderProcessDiagnostic,
  ProviderResumeCursor,
  ProviderSessionId,
  ProviderUsageLimit,
} from "./providers";
import { ThreadHelperModel } from "./threadHelperModel";
import { DiagnosticFailureCode } from "./diagnostics";
import { PreviewContextSelection } from "./previews";
import { CanvasContextSelection, MAX_FOLDERLESS_TURN_CANVAS_SELECTIONS } from "./canvasContext";
import { GithubIssueContextRequest } from "./githubIssueContext";
import { LinearIssueContextRequest } from "./linearIssueContext";
import { MessageSender } from "./messageSender";
import { ThreadMentionIds } from "./threadMentionIdentity";
import { ThreadMessagesSteeredIntoTurn } from "./threadMessageSteering";
import { TrackerMentions } from "./trackerMention";
import { ThreadTaskProgressList } from "./threadTasks";
import { ThreadToolStep, ThreadToolStepList } from "./threadToolStepList";
import {
  CodeEvidenceReference,
  MAX_ARCHIVED_THREADS_PAGE,
  MAX_CODE_CITED_FILE_PATH_LENGTH,
  PreviewableImageMediaType,
} from "./checkoutThreads";
import { ThreadWindowBoundsFields } from "./threadWindow";

const brandedUuid = <B extends string>(brand: Parameters<typeof Schema.brand<B>>[0]) =>
  Schema.String.pipe(Schema.check(Schema.isGUID()), Schema.brand<B>(brand));
const NonNegativeInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const PositiveInt = Schema.Int.check(Schema.isGreaterThan(0));
const ContentDigest = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/));

export const FolderlessTurnId = brandedUuid("FolderlessTurnId");
export type FolderlessTurnId = typeof FolderlessTurnId.Type;
export const FolderlessRewindId = brandedUuid("FolderlessRewindId");
export type FolderlessRewindId = typeof FolderlessRewindId.Type;
export const FolderlessSubmissionId = brandedUuid("FolderlessSubmissionId");
export type FolderlessSubmissionId = typeof FolderlessSubmissionId.Type;
export const FolderlessAttemptId = brandedUuid("FolderlessAttemptId");
export type FolderlessAttemptId = typeof FolderlessAttemptId.Type;
export const FolderlessContentId = brandedUuid("FolderlessContentId");
export type FolderlessContentId = typeof FolderlessContentId.Type;
export const FolderlessAttachmentId = brandedUuid("FolderlessAttachmentId");
export type FolderlessAttachmentId = typeof FolderlessAttachmentId.Type;
export const FolderlessCitationId = brandedUuid("FolderlessCitationId");
export type FolderlessCitationId = typeof FolderlessCitationId.Type;
export const ThreadWorkItemId = brandedUuid("ThreadWorkItemId");
export type ThreadWorkItemId = typeof ThreadWorkItemId.Type;

/**
 * The research route. `searxng` is Octant's own `web-search` over the host's
 * backend list, whatever backends it holds; the value keeps its name from when
 * SearXNG was the only backend so stored threads, settings, and older clients
 * read it unchanged, and the UI labels it "Octant web search".
 */
export const FolderlessResearchRouting = Schema.Literals([
  "automatic",
  "searxng",
  "provider-native",
]);
export type FolderlessResearchRouting = typeof FolderlessResearchRouting.Type;

/**
 * The types a Chat model may take as a native attachment where its provider
 * says so. Chat takes a file of any type: one the model does not take natively
 * goes in as text when its bytes are text, and is otherwise refused at send,
 * since Chat has no folder for the model to read a file from.
 */
export const FOLDERLESS_ATTACHMENT_MEDIA_TYPES = [
  "text/plain",
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "application/pdf",
] as const;
export const FolderlessAttachmentMediaType = AnyAttachmentMediaType;
export type FolderlessAttachmentMediaType = typeof FolderlessAttachmentMediaType.Type;
/**
 * The most attachments one message carries, in Chat as in Work and Code
 * (maintainer decision, 2026-11-30). Every inline image stays in the thread's
 * context for the rest of the conversation, so the bound is on what one
 * message adds; the rest go in a follow-up message.
 */
export const MAX_FOLDERLESS_TURN_ATTACHMENTS = 20;
export const MAX_FOLDERLESS_TURN_PREVIEW_SELECTIONS = 16;

export const FolderlessAttemptOutcome = Schema.Literals([
  "queued",
  "streaming",
  "waiting",
  "interrupted",
  "failed",
  "cancelled",
  "completed",
]);
export type FolderlessAttemptOutcome = typeof FolderlessAttemptOutcome.Type;

export const FolderlessContentReference = Schema.Struct({
  contentId: FolderlessContentId,
  digest: ContentDigest,
  byteLength: NonNegativeInt,
});
export type FolderlessContentReference = typeof FolderlessContentReference.Type;

export const FolderlessContentRole = Schema.Literals(["user", "assistant", "research", "snippet"]);
export type FolderlessContentRole = typeof FolderlessContentRole.Type;

const FolderlessContentBodyText = Schema.String.check(Schema.isMaxLength(1_000_000));
const FolderlessMessagePartText = Schema.String.check(Schema.isMaxLength(1_000_000));

export const FolderlessToolPartStatus = Schema.Literals(["running", "done", "failed"]);
export type FolderlessToolPartStatus = typeof FolderlessToolPartStatus.Type;

const FolderlessQuestionText = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(2_000));

/** One answer a provider offered: what it is called and what choosing means. */
export const FolderlessQuestionOption = Schema.Struct({
  label: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(512)),
  description: Schema.optional(
    Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(2_000)),
  ),
});
export type FolderlessQuestionOption = typeof FolderlessQuestionOption.Type;

/**
 * A question a provider asked mid-turn. Journaled on the attempt so the
 * transcript can show it again after a reload, and so the answer rides the
 * same provider session the turn is parked on. A set the provider asked at
 * once arrives as one record per question under the same request identity,
 * each carrying its place in the set.
 */
export const FolderlessAttemptQuestion = Schema.Struct({
  ...QuestionFileOfferFields,
  questionnaire: Schema.optional(Questionnaire),
  requestId: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
  prompt: FolderlessQuestionText,
  options: Schema.Array(FolderlessQuestionOption).check(Schema.isMaxLength(MAX_QUESTION_OPTIONS)),
  questionIndex: Schema.optional(PositiveInt),
  questionCount: Schema.optional(PositiveInt),
  /**
   * The provider asks for a secret: the person answers in a masked field,
   * through `thread.text.answerTurnQuestion`'s `secretAnswer`, and the attempt
   * records only that a secret answer was given.
   */
  secret: Schema.optional(Schema.Literal(true)),
})

  .check(
    Schema.makeFilter(
      (question) =>
        (question.questionIndex === undefined) === (question.questionCount === undefined) &&
        (question.attachmentKinds === undefined ||
          (question.questionnaire !== undefined && question.secret !== true)) &&
        (question.imageMediaTypes === undefined ||
          question.attachmentKinds?.includes("image") === true),
    ),
  )
  .annotate(personDecides);
export type FolderlessAttemptQuestion = typeof FolderlessAttemptQuestion.Type;

/** A question the person answered, kept on the attempt that asked it. */
export const FolderlessAttemptAnsweredQuestion = Schema.Struct({
  answerAttachments: Schema.optional(HarnessQuestionFileReceipts),
  questionnaire: Schema.optional(Questionnaire),
  requestId: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
  prompt: FolderlessQuestionText,
  options: Schema.Array(FolderlessQuestionOption).check(Schema.isMaxLength(MAX_QUESTION_OPTIONS)),
  questionIndex: Schema.optional(PositiveInt),
  questionCount: Schema.optional(PositiveInt),
  /** What the person answered; absent only on a secret question, whose value is kept nowhere. */
  answer: Schema.optional(QuestionnaireAnswerText),
  /** The question asked for a secret and the person gave one; its value went to the provider only. */
  secret: Schema.optional(Schema.Literal(true)),
  answeredAt: UtcTimestamp,
})

  .check(
    Schema.makeFilter(
      (question) =>
        (question.questionIndex === undefined) === (question.questionCount === undefined) &&
        (question.secret === true) === (question.answer === undefined) &&
        (question.answerAttachments === undefined ||
          (question.questionnaire !== undefined && question.secret !== true)),
    ),
  );
export type FolderlessAttemptAnsweredQuestion = typeof FolderlessAttemptAnsweredQuestion.Type;

/** Octant structured message parts (optional on content). */
export const FolderlessMessagePart = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("reasoning"),
    text: FolderlessMessagePartText,
  }),
  Schema.Struct({
    kind: Schema.Literal("tool"),
    name: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
    status: FolderlessToolPartStatus,
    summary: FolderlessMessagePartText,
  }),
  Schema.Struct({
    kind: Schema.Literal("markdown"),
    text: FolderlessMessagePartText,
  }),
]);
export type FolderlessMessagePart = typeof FolderlessMessagePart.Type;

export const FolderlessContentBody = Schema.Struct({
  contentId: FolderlessContentId,
  role: FolderlessContentRole,
  body: FolderlessContentBodyText,
  digest: ContentDigest,
  byteLength: NonNegativeInt,
  /** Optional structured parts for Distilled clients; absent on legacy rows. */
  parts: Schema.optional(Schema.Array(FolderlessMessagePart).check(Schema.isMaxLength(64))),
});
export type FolderlessContentBody = typeof FolderlessContentBody.Type;

export const FolderlessAttachment = Schema.Struct({
  id: FolderlessAttachmentId,
  threadId: ThreadId,
  turnId: Schema.optional(FolderlessTurnId),
  displayName: NonEmptyTrimmedString,
  mediaType: FolderlessAttachmentMediaType,
  byteLength: NonNegativeInt,
  digest: ContentDigest,
  status: Schema.Literals(["pending", "finalized", "purged"]),
  createdAt: UtcTimestamp,
});
export type FolderlessAttachment = typeof FolderlessAttachment.Type;

export const FolderlessHandoffAttachmentOmission = Schema.Struct({
  attachmentId: FolderlessAttachmentId,
  displayName: NonEmptyTrimmedString,
  mediaType: NonEmptyTrimmedString,
  reason: Schema.Literals([
    "native-attachments-unsupported",
    "native-attachments-unavailable",
    "attachment-modality-unsupported",
  ]),
});
export type FolderlessHandoffAttachmentOmission = typeof FolderlessHandoffAttachmentOmission.Type;

export const FolderlessHandoffWarning = Schema.Struct({
  targetProviderInstanceId: ProviderInstanceId,
  targetModelId: ProviderModelId,
  omittedAttachments: Schema.NonEmptyArray(FolderlessHandoffAttachmentOmission),
  createdAt: UtcTimestamp,
});
export type FolderlessHandoffWarning = typeof FolderlessHandoffWarning.Type;

export const FolderlessCitation = Schema.Struct({
  citationId: FolderlessCitationId,
  threadId: ThreadId,
  turnId: FolderlessTurnId,
  attemptId: FolderlessAttemptId,
  sourceTitle: NonEmptyTrimmedString,
  sourceUrl: NonEmptyTrimmedString,
  /** `searxng` is Octant's own search, whichever of the host's backends answered. */
  backend: Schema.Literals(["searxng", "provider-native"]),
  snippetRef: Schema.optional(FolderlessContentReference),
  retrievedAt: UtcTimestamp,
});
export type FolderlessCitation = typeof FolderlessCitation.Type;

const Usage = Schema.Struct({
  inputTokens: NonNegativeInt,
  outputTokens: NonNegativeInt,
});

/**
 * Why a terminal attempt ended, in a shape a client can render. The code is
 * the bounded slug the diagnostics incident for the same attempt already
 * carries — a provider failure category when the provider drove the failure,
 * or the runner's own slug when the turn ended without the provider
 * answering. The free-form provider message stays off the wire: it can quote
 * provider output, so only the typed code and the already client-safe process
 * diagnostic cross. The one exception is `message`, which the journal only
 * ever fills from the host's own refusal text — Octant-authored and already
 * what the live path renders, so replay reads the same honest sentence.
 */
export const FolderlessAttemptFailure = Schema.Struct({
  code: DiagnosticFailureCode,
  diagnostic: Schema.optional(ProviderProcessDiagnostic),
  message: Schema.optional(NonEmptyTrimmedString),
});
export type FolderlessAttemptFailure = typeof FolderlessAttemptFailure.Type;

/**
 * A fresh Chat branch of a conversation whose provider keeps its history in a
 * session of its own. The branch carries message text only, so the session
 * that held the source's later turns cannot come with it: the branch's first
 * turn starts a new session with the carried conversation as bounded,
 * attributed text.
 */
export const FolderlessBranchConversationHandoff = Schema.Struct({
  reason: Schema.Literal("branch"),
  messages: ContextHandoffMessages,
  omissions: ContextHandoffOmissions,
  /** Whether the thread had taken in outside content when the handoff was read. */
  externalContentIngested: Schema.Boolean,
  nativeSessionTransferred: Schema.Literal(false),
  hiddenReasoningTransferred: Schema.Literal(false),
  inputReceipt: Schema.optional(ConversationInputReceipt),
});
export type FolderlessBranchConversationHandoff = typeof FolderlessBranchConversationHandoff.Type;

/**
 * What a folderless attempt started its provider session with that it did not write
 * itself. Journaled with the attempt, before the provider is sent anything.
 */
export const FolderlessAttemptHandoff = Schema.Union([
  ProviderSwitchConversationHandoff,
  AccountMoveSessionHandoff,
  FolderlessBranchConversationHandoff,
  RewindConversationHandoff,
]);
export type FolderlessAttemptHandoff = typeof FolderlessAttemptHandoff.Type;

export const FolderlessAttempt = Schema.Struct({
  id: FolderlessAttemptId,
  turnId: FolderlessTurnId,
  threadId: ThreadId,
  providerInstanceId: ProviderInstanceId,
  providerSessionId: ProviderSessionId,
  modelId: ProviderModelId,
  contextManifestId: ContextManifestId,
  inputReceipt: Schema.optional(ConversationInputReceipt),
  sideChatSourceReceipt: Schema.optional(SideChatSourceReceipt),
  /**
   * The turn's images Sees images described because the attempt's model
   * cannot read images: who described each, and the words in the thread's
   * content store, so a later turn's history and a compaction read them
   * and a purge erases them with the thread.
   */
  describedImages: Schema.optional(
    Schema.Array(
      Schema.Struct({
        attachmentId: FolderlessAttachmentId,
        name: DescribedImageName,
        describedBy: ImageDescribedBy,
        description: FolderlessContentReference,
      }),
    ).check(Schema.isMinLength(1), Schema.isMaxLength(MAX_FOLDERLESS_TURN_ATTACHMENTS)),
  ),
  outcome: FolderlessAttemptOutcome,
  responseRefs: Schema.Array(FolderlessContentReference),
  researchRef: Schema.optional(FolderlessContentReference),
  citationIds: Schema.Array(FolderlessCitationId),
  usage: Schema.optional(Usage),
  resumeCursor: Schema.optional(ProviderResumeCursor),
  /**
   * The conversation text this attempt's new provider session was started
   * with, when the provider changed or the thread is a branch whose provider
   * keeps its history in a session. Absent when the attempt continued a
   * session or the host rebuilt the history itself.
   */
  handoff: Schema.optional(FolderlessAttemptHandoff),
  /**
   * The provider's own task list for this attempt, restated whole as it moves.
   * Absent for providers that report no task progress, which the capability
   * matrix states instead of this field implying.
   */
  tasks: Schema.optional(ThreadTaskProgressList),
  /**
   * The tool calls this attempt made, in arrival order, keyed by the
   * provider's tool call id. Each is a name, a state, and a bounded progress
   * or result message; no tool input or output is kept. Absent on an attempt
   * that called no tool, and on one saved before the host recorded them.
   */
  toolSteps: Schema.optional(ThreadToolStepList),
  /** Whether the attempt called more tools than `toolSteps` keeps. */
  toolStepsTruncated: Schema.optional(Schema.Boolean),
  /**
   * How many calls past the limit got no row, when the host counted them.
   * Absent on a host that does not count, which is not the same as zero.
   */
  toolStepsSkipped: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
  childObservations: Schema.optional(ProviderChildObservationState),
  /**
   * The attempt's cumulative time in private reasoning, measured from the
   * provider's own event stamps and restated as the running total. A re-read
   * never sees reasoning text — only the number.
   */
  reasoningMs: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  /**
   * A question the provider asked mid-turn and is blocked on, journaled so the
   * transcript can show it again after a reload. Present only while the turn
   * waits for the person's answer; answering removes it.
   */
  pendingQuestion: Schema.optional(FolderlessAttemptQuestion),
  /**
   * Questions this attempt already asked and the person answered, kept so the
   * exchange the reply grew from stays readable in the transcript.
   */
  answeredQuestions: Schema.optional(
    Schema.Array(FolderlessAttemptAnsweredQuestion).check(Schema.isMaxLength(8)),
  ),
  /**
   * Set when the attempt failed or was interrupted, so the transcript can
   * state why. Absent on a completed, cancelled, or still-running attempt.
   */
  failure: Schema.optional(FolderlessAttemptFailure),
  /**
   * The provider's own usage-limit signal when it stopped this attempt's
   * turn. Carried on the attempt — not only the failure — because a limited
   * turn parks as `waiting` without recording a failure, and the surface
   * still owes the person the provider's reason and reset time.
   */
  usageLimit: Schema.optional(ProviderUsageLimit),
  /**
   * Set while a direct endpoint is sending the request again. Cleared by the
   * next content or by the attempt settling, so a finished, failed, or
   * cancelled attempt does not keep a stale wait.
   */
  harnessRetry: Schema.optional(HarnessRetryNotice),
  /** Repeated identical tool call notice or Strict stop recorded on this attempt. */
  loopNotice: Schema.optional(TurnLoopNotice),
  /** Silent-turn notice recorded outside Strict when the stalled-turn limit elapsed. */
  stallNotice: Schema.optional(TurnStallNotice),
  createdAt: UtcTimestamp,
  updatedAt: UtcTimestamp,
})

  .check(
    Schema.makeFilter(
      (attempt) =>
        attempt.failure === undefined ||
        attempt.outcome === "failed" ||
        attempt.outcome === "interrupted",
    ),
  );
export type FolderlessAttempt = typeof FolderlessAttempt.Type;

export const FolderlessTurnRewound = Schema.Struct({
  rewindId: FolderlessRewindId,
  rewoundAt: UtcTimestamp,
});
export type FolderlessTurnRewound = typeof FolderlessTurnRewound.Type;

export const FolderlessTurn = Schema.Struct({
  toolCatalogHandoff: Schema.optional(Schema.Boolean),
  /** The turn started a clean provider session, with nothing of the thread handed over. */
  freshContext: Schema.optional(Schema.Boolean),
  id: FolderlessTurnId,
  threadId: ThreadId,
  /** Stable client submission identity used to reconcile an unknown response. */
  submissionId: Schema.optional(FolderlessSubmissionId),
  sequence: PositiveInt,
  userMessageRef: FolderlessContentReference,
  sideChatReturns: Schema.optional(SideChatDraftReturnReferences),
  /** The threads this turn's message mentioned; absent when it mentioned none. */
  threadMentionIds: Schema.optional(ThreadMentionIds),
  /** The pull requests and issues this turn's message mentioned; absent when it mentioned none. */
  trackerMentions: Schema.optional(TrackerMentions),
  attachmentIds: Schema.Array(FolderlessAttachmentId),
  originalInputs: Schema.optional(
    Schema.Array(ConversationInputReference).check(
      Schema.isMaxLength(MAX_FOLDERLESS_TURN_ATTACHMENTS),
    ),
  ),
  extensionSelections: Schema.optional(
    Schema.Array(ExtensionSelection).check(Schema.isMaxLength(32)),
  ),
  attempts: Schema.Array(FolderlessAttempt),
  /**
   * Set on a turn that re-ran the thread from an edited earlier message, which
   * Chat no longer offers. Journals written while it did still hold such
   * turns, and they replay and display as they always did: the edit appended a
   * new turn that names the revised turn here, and the superseded turn and
   * everything that followed it stay journaled, but are no longer part of the
   * active conversation, which `activeFolderlessTurns` in `@octant/domain` derives
   * from this field.
   */
  supersedes: Schema.optional(FolderlessTurnId),
  /**
   * Set when the person rewound the thread to before this turn. The rewind's
   * journaled `thread-rewound` event is the record; this is its projection onto
   * the turn, so every reader of the turn list leaves the turn out of the
   * active conversation exactly as it does a superseded one. The turn and its
   * attempts stay journaled.
   */
  rewound: Schema.optional(FolderlessTurnRewound),
  /**
   * Set only on a turn the host itself started to carry owed reports into
   * this thread — a finished subagent run's result or a side task's report.
   * The marker is what makes the delivery idempotent: the server refuses to
   * begin a second turn for the same reports.
   */
  delivery: Schema.optional(ThreadDeliveryMark),
  /** Who sent this turn's message when it was not the person here. */
  sender: Schema.optional(MessageSender),
  /**
   * Finished children's results the host steered into this turn while it
   * ran, in arrival order. The journaled `agent-run.result-steered` record is
   * the source; this is its projection onto the turn.
   */
  steeredResults: Schema.optional(AgentResultsSteeredIntoTurn),
  /** Helpers' questions the host steered into this turn while it ran, in arrival order. */
  steeredQuestions: Schema.optional(HelperQuestionsSteeredIntoTurn),
  /**
   * Messages the person sent while this turn ran, which its runtime took into
   * it, in the order they were said. The journaled `thread.message-steered@1`
   * record is the source; this is its projection. Clients read answers with
   * decodeHostAnswer, which drops unknown fields, so older phones and browsers
   * keep decoding.
   */
  steeredMessages: Schema.optional(ThreadMessagesSteeredIntoTurn),
  createdAt: UtcTimestamp,
})

  .check(Schema.makeFilter((turn) => turn.supersedes === undefined || turn.supersedes !== turn.id));
export type FolderlessTurn = typeof FolderlessTurn.Type;

/**
 * Provenance for a text thread created by branching another text thread at one
 * turn. The branch is an ordinary, independent thread: it carries a copy of the
 * source conversation through `turnId` and then diverges. `sourceVersion` is
 * the source aggregate version the copy was taken at, so a reader can tell
 * exactly how much of the source the branch reflects.
 *
 * `carriedTurnCount` and `omittedAttachmentCount` are stated rather than
 * implied: a branch carries message text only, so attachments referenced by the
 * carried turns stay with the source thread and are counted here instead of
 * being silently dropped.
 */
export const ConversationBranchOrigin = Schema.Struct({
  threadId: ThreadId,
  turnId: FolderlessTurnId,
  sourceVersion: AggregateVersion,
  carriedTurnCount: NonNegativeInt,
  omittedAttachmentCount: NonNegativeInt,
  branchedAt: UtcTimestamp,
});
export type ConversationBranchOrigin = typeof ConversationBranchOrigin.Type;

export const ThreadConversationFields = {
  /** Creation-only. A missing field preserves ordinary Chat authority. */
  toolsOff: Schema.optional(Schema.Literal(true)),
  /** Host fingerprint of a direct text endpoint. Older restricted rows stay on local Ollama. */
  toolsOffEndpointDigest: Schema.optional(ContentDigest),
  researchEnabled: Schema.Boolean,
  researchRouting: FolderlessResearchRouting,
  personalityInstructions: NonEmptyTrimmedString,
  handoffWarning: Schema.optional(FolderlessHandoffWarning),
  /**
   * Server-authoritative opt-in multi-model pool for this thread's parent
   * turns. Absent means single-model routing via
   * providerInstanceId/modelId above, unchanged.
   */
  multiModelPool: Schema.optional(MultiModelPool),
  /** Present only on threads created by branching another text thread. */
  branchedFrom: Schema.optional(ConversationBranchOrigin),
  /**
   * The attempt the latest provider change released: it had stopped on the
   * old account's usage limit, and moving off that account means it no longer
   * holds the thread. It keeps its limit in history; the queue and the
   * composer read this to stop waiting on it.
   */
  releasedStopId: Schema.optional(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)),
  ),
} as const;

/** Compatibility codec for the existing Chat API and journal. */
export const ThreadWithoutFolder = Schema.Struct({
  ...ThreadFields,
  projectId: Schema.optional(ProjectId),
  lifecycle: ThreadLifecycleWithoutCheckout,
  ...ThreadConversationFields,
})

  .check(
    Schema.makeFilter((thread) => thread.branchedFrom?.threadId !== thread.id),
    Schema.makeFilter(
      (thread) => thread.toolsOffEndpointDigest === undefined || thread.toolsOff === true,
    ),
    Schema.makeFilter(
      (thread) =>
        thread.toolsOff === undefined ||
        (thread.projectId === undefined &&
          thread.branchedFrom === undefined &&
          thread.researchEnabled === false &&
          thread.researchRouting === "automatic" &&
          thread.offeredExtensionIds === undefined &&
          thread.modelOptionValues === undefined &&
          thread.multiModelPool === undefined &&
          thread.handoffWarning === undefined &&
          thread.usageResume === undefined &&
          thread.usageLimitHandoff === undefined &&
          thread.helperModel === undefined &&
          thread.releasedStopId === undefined &&
          thread.restartContinuationOff === true),
    ),
  );
export type ThreadWithoutFolder = typeof ThreadWithoutFolder.Type;

/**
 * The route a turn may take when its own provider cannot serve it.
 *
 * Opt-in: absent means a turn refuses on the thread's own provider instead of
 * moving the conversation to another one.
 */
export const FolderlessProviderFallback = Schema.Struct({
  providerInstanceId: ProviderInstanceId,
  modelId: ProviderModelId,
});
export type FolderlessProviderFallback = typeof FolderlessProviderFallback.Type;

export const FolderlessSettings = Schema.Struct({
  defaultProviderInstanceId: Schema.optional(ProviderInstanceId),
  defaultModelId: Schema.optional(ProviderModelId),
  defaultResearchEnabled: Schema.Boolean,
  defaultResearchRouting: FolderlessResearchRouting,
  searxngBaseUrl: Schema.optional(NonEmptyTrimmedString),
  defaultPersonalityInstructions: NonEmptyTrimmedString,
  providerFallback: Schema.optional(FolderlessProviderFallback),
  /**
   * Settings › Threads › Continue after restart: whether the host continues, by
   * itself, an answer a restart cut off. Absent is on, which is also what a
   * store persisted before the switch existed reads as.
   */
  restartContinuation: Schema.optional(Schema.Boolean),
  version: AggregateVersion,
  updatedAt: UtcTimestamp,
})

  .check(
    Schema.makeFilter(
      (settings) =>
        (settings.defaultProviderInstanceId === undefined) ===
        (settings.defaultModelId === undefined),
    ),
  );
export type FolderlessSettings = typeof FolderlessSettings.Type;

const FolderlessThreadCommandFields = {
  threadId: ThreadId,
  expectedVersion: AggregateVersion,
} as const;

const PromptText = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(1_000_000));

// Neither input extends an ordinary Chat command. An older host must reject
// the new kind even if it ignores unknown fields on familiar commands.
const ToolsOffThreadCreation = Schema.Struct({
  // Request precondition only. Null means the reviewed local Ollama route.
  reviewedEndpointDigest: Schema.optional(Schema.NullOr(ContentDigest)),
  toolsOff: Schema.Literal(true),
  title: NonEmptyTrimmedString,
  providerInstanceId: ProviderInstanceId,
  modelId: ProviderModelId,
});
const ToolsOffMessage = Schema.Struct({
  ...FolderlessThreadCommandFields,
  submissionId: FolderlessSubmissionId,
  prompt: PromptText,
});
export const decodeToolsOffThreadCreation = Schema.decodeUnknownSync(
  ToolsOffThreadCreation,
  STRICT_DECODE_OPTIONS,
);
export const decodeToolsOffMessage = Schema.decodeUnknownSync(
  ToolsOffMessage,
  STRICT_DECODE_OPTIONS,
);

export const CreateFolderlessThreadCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.text.create),
  threadId: Schema.optional(ThreadId),
  title: NonEmptyTrimmedString,
  // The authenticated transport owns host identity. Keep this optional for
  // internal callers while browser requests omit client-supplied identity.
  hostId: Schema.optional(HostId),
  projectId: Schema.optional(ProjectId),
  issueContext: Schema.optional(GithubIssueContextRequest),
  linearIssueContext: Schema.optional(LinearIssueContextRequest),
  /**
   * The person's choice for this thread's helpers, made on the start screen.
   * Only a person may send it, and the host checks it as a later change.
   */
  helperModel: Schema.optional(ThreadHelperModel),
});

export const MAX_FOLDERLESS_NDJSON_LINE_BYTES = 1_048_576;

export const RenameFolderlessThreadCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.text.rename),
  ...FolderlessThreadCommandFields,
  title: NonEmptyTrimmedString,
});

export const MoveFolderlessThreadCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.text.move),
  ...FolderlessThreadCommandFields,
  projectId: Schema.optional(ProjectId),
});

export const ChangeFolderlessThreadLifecycleCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.text.changeLifecycle),
  ...FolderlessThreadCommandFields,
  lifecycle: Schema.Literals(["active", "archived"]),
});

/** Pin the thread to the top of the sidebar, or unpin it. */
export const PinFolderlessThreadCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.text.pin),
  ...FolderlessThreadCommandFields,
  pinned: Schema.Boolean,
});

/**
 * Put a finished thread away without archiving it. The host refuses while a
 * turn is running or the thread waits on the person, so a thread never
 * disappears with work in flight.
 */
export const CompleteFolderlessThreadCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.text.complete),
  ...FolderlessThreadCommandFields,
});
/** Choose whether the host may settle this thread on its own. `default` lifts Never. */
export const SetFolderlessThreadAutoSettleCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.text.setAutoSettle),
  ...FolderlessThreadCommandFields,
  autoSettle: Schema.Literals(["default", "never"]),
});
export const ReopenFolderlessThreadCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.text.reopen),
  ...FolderlessThreadCommandFields,
  /** An Undo of the Settle just made; see {@link ThreadReopenFields}. */
  ...ThreadReopenFields,
});
/** Hide the thread until `until`; the host refuses a wake time that is not ahead. */
export const SnoozeFolderlessThreadCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.text.snooze),
  ...FolderlessThreadCommandFields,
  until: UtcTimestamp,
});
export const WakeFolderlessThreadCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.text.wake),
  ...FolderlessThreadCommandFields,
});
/**
 * Hide the thread until the current usage-limited stop's declared reset. The
 * host derives the wake time from the journaled limit fact rather than the
 * caller's clock and refuses when there is no current stop or its reset is
 * unknown or already past. Carries no `until`: the client never supplies it.
 */
export const SnoozeFolderlessThreadAtUsageResetCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.text.snoozeAtUsageReset),
  ...FolderlessThreadCommandFields,
});

/**
 * Selects the thread's provider/model and, optionally, its model option values.
 * When `modelOptionValues` is present it replaces the thread's values and every
 * entry must name an option and value the selected model declares; when it is
 * absent the server carries over the current values that still apply to the
 * selected model and drops the rest.
 */
export const ChangeFolderlessProviderCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.text.changeProvider),
  ...FolderlessThreadCommandFields,
  providerInstanceId: ProviderInstanceId,
  modelId: ProviderModelId,
  modelOptionValues: Schema.optional(ProviderModelOptionValues),
});

/**
 * The person moves the thread to another account (provider instance) of the
 * same provider, keeping its model. The host accepts it only from the person,
 * at a window or on a device they paired, and only while no turn runs; the
 * next turn starts on the new account with the disclosed conversation handoff.
 */
export const MoveFolderlessThreadAccountCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.text.moveAccount),
  ...FolderlessThreadCommandFields,
  providerInstanceId: ProviderInstanceId,
});

/**
 * The person's "when this account hits its usage limit, hand off to" choice
 * for the thread. Absent `providerInstanceId` turns it off. Refused while the
 * thread's model pool is on, since the pool names the current account.
 */
export const SetFolderlessThreadUsageLimitHandoffCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.text.setUsageLimitHandoff),
  ...FolderlessThreadCommandFields,
  providerInstanceId: Schema.optional(ProviderInstanceId),
  /** "And continue there"; `false` clears it, absent keeps it for the same account. */
  continuesTurn: Schema.optional(Schema.Boolean),
});

/**
 * Server-authoritative selection/clearing of a thread's multi-model pool
 * This is a data-layer seam only: it adds no Composer/Settings UI.
 * Omitting `pool` clears pool mode and restores ordinary
 * single-model routing via the thread's providerInstanceId/modelId.
 */
export const SelectFolderlessMultiModelPoolCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.text.selectMultiModelPool),
  ...FolderlessThreadCommandFields,
  pool: Schema.optional(MultiModelPool),
});

export const ChangeFolderlessResearchCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.text.changeResearch),
  ...FolderlessThreadCommandFields,
  researchEnabled: Schema.Boolean,
  researchRouting: FolderlessResearchRouting,
});

export const ChangeFolderlessInstructionsCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.text.changeInstructions),
  ...FolderlessThreadCommandFields,
  personalityInstructions: NonEmptyTrimmedString,
});

/** The thread's Continue after restart switch; only a person at a local window. */
export const SetFolderlessThreadRestartContinuationCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.text.setRestartContinuation),
  ...FolderlessThreadCommandFields,
  continueAfterRestart: Schema.Boolean,
});

/**
 * The person's choice of which model this thread's helpers run on. Leaving
 * `helperModel` out returns the thread to Settings. Only a person sends it,
 * at a window or on a device they paired; no agent does.
 */
export const SetFolderlessThreadHelperModelCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.text.setHelperModel),
  ...FolderlessThreadCommandFields,
  helperModel: Schema.optional(ThreadHelperModel),
});

export const SendFolderlessTurnCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.text.sendTurn),
  /** Explicit consent to a fresh native session with a bounded conversation handoff. */
  toolCatalogHandoff: Schema.optional(Schema.Boolean),
  /**
   * A clean provider session with no handoff: the turn sees none of the
   * thread's earlier conversation. A routine's run asks for it when its
   * routine starts each run fresh; later turns continue this turn's session.
   */
  freshContext: Schema.optional(Schema.Boolean),
  contextInputPolicy: Schema.optional(ConversationInputPolicy),
  ...FolderlessThreadCommandFields,
  prompt: PromptText,
  /**
   * The person typed (pasted, or dictated) this message into a composer. Only
   * a composer sets it; a button, template, routine, side task, delivery, or
   * outside agent does not. The host honours it on the person's own routes
   * alone and ignores it everywhere else.
   */
  typedByPerson: Schema.optional(Schema.Literal(true)),
  /** Optional for older clients; new clients preserve it across retry after an unknown outcome. */
  submissionId: Schema.optional(FolderlessSubmissionId),
  attachmentIds: Schema.optional(
    Schema.Array(FolderlessAttachmentId).check(
      Schema.makeFilter((attachmentIds) => attachmentIds.length <= MAX_FOLDERLESS_TURN_ATTACHMENTS),
    ),
  ),
  previewSelections: Schema.optional(
    Schema.Array(PreviewContextSelection).check(
      Schema.makeFilter(
        (selections) => selections.length <= MAX_FOLDERLESS_TURN_PREVIEW_SELECTIONS,
      ),
    ),
  ),
  canvasSelections: Schema.optional(
    Schema.Array(CanvasContextSelection).check(
      Schema.makeFilter((selections) => selections.length <= MAX_FOLDERLESS_TURN_CANVAS_SELECTIONS),
    ),
  ),
  extensionSelections: Schema.optional(
    Schema.Array(ExtensionSelection).check(Schema.isMaxLength(32)),
  ),
  /**
   * `#thread` mentions this turn points at. Ids only: the server
   * re-derives the sender's Open authority over each thread and reads its
   * bounded transcript at turn time, so a mention contributes read-only
   * context to this turn alone and never becomes part of the user's message.
   * A transcript the browser resolved is never trusted, and never sent.
   */
  threadMentionIds: Schema.optional(ThreadMentionIds),
  sideChatReturns: Schema.optional(SideChatDraftReturnReferences),
});

/**
 * Rewind the thread in place to just before one of its turns, so that turn and
 * every later one leave the active conversation. Chat has no files, so only
 * the conversation goes back; the removed turns stay journaled. The person's
 * message is returned to the composer by the client, which already holds it.
 * `expectedVersion` is required, so a rewind computed against a stale view is
 * refused rather than applied.
 */
export const RewindFolderlessThreadCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.text.rewind),
  ...FolderlessThreadCommandFields,
  /** The first turn the rewind removes; every later turn goes with it. */
  turnId: FolderlessTurnId,
});

/**
 * Start a second text thread that carries this thread's conversation through
 * `turnId` and then diverges. The branch inherits the source thread's Project
 * scope, provider, and model verbatim from the server's copy of the thread;
 * this command cannot choose them. `expectedVersion` pins the exact source
 * revision the branch is taken from.
 */
export const BranchFolderlessThreadCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.text.branch),
  ...FolderlessThreadCommandFields,
  turnId: FolderlessTurnId,
  title: NonEmptyTrimmedString,
  /** Optional caller-chosen id for the created branch; the server allocates one otherwise. */
  branchThreadId: Schema.optional(ThreadId),
});

export const RetryFolderlessTurnCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.text.retryTurn),
  contextInputPolicy: Schema.optional(ConversationInputPolicy),
  ...FolderlessThreadCommandFields,
  turnId: FolderlessTurnId,
  attemptId: FolderlessAttemptId,
});

export const ResumeFolderlessTurnCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.text.resumeTurn),
  contextInputPolicy: Schema.optional(ConversationInputPolicy),
  ...FolderlessThreadCommandFields,
  turnId: FolderlessTurnId,
  attemptId: FolderlessAttemptId,
});

export const InterruptFolderlessTurnCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.text.interruptTurn),
  ...FolderlessThreadCommandFields,
  turnId: FolderlessTurnId,
  attemptId: FolderlessAttemptId,
});

/**
 * Kills the runtime process one running attempt is stuck in, after a normal
 * Stop did not end it. Only the attempt's own process is touched; the thread
 * stays usable and its session can be resumed.
 */
export const ForceStopFolderlessTurnCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.text.forceStopTurn),
  ...FolderlessThreadCommandFields,
  turnId: FolderlessTurnId,
  attemptId: FolderlessAttemptId,
});

/**
 * Opts this thread into resuming one usage-limited attempt when the provider's
 * declared reset arrives. The server reads the limit and reset from the
 * journaled attempt rather than trusting the command, and journals the opt-in
 * on the thread's stream so every client and the host scheduler see it.
 */
export const ScheduleFolderlessUsageResumeCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.text.scheduleUsageResume),
  ...FolderlessThreadCommandFields,
  turnId: FolderlessTurnId,
  attemptId: FolderlessAttemptId,
});

/**
 * Withdraws the thread's pending usage-resume opt-in before it fires.
 */
export const CancelFolderlessUsageResumeCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.text.cancelUsageResume),
  ...FolderlessThreadCommandFields,
});

/**
 * Answers a question a running attempt asked and is blocked on. The server
 * hands the answer to the live turn, which journals the answered question and
 * lets the provider continue; the attempt it returns reflects the moment the
 * answer was accepted, not the resumed turn that follows.
 */
export const AnswerFolderlessTurnQuestionCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.text.answerTurnQuestion),
  attachments: Schema.optional(
    Schema.Array(HarnessQuestionFile).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(MAX_HARNESS_QUESTION_FILES),
    ),
  ),
  ...FolderlessThreadCommandFields,
  turnId: FolderlessTurnId,
  attemptId: FolderlessAttemptId,
  requestId: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
  /** The answer to every question but a secret one. */
  answer: Schema.optional(QuestionnaireAnswerText),
  /**
   * A secret question's answer (see the question's `secret`), handed to the
   * provider in memory and never journaled. Exactly one of this and `answer`
   * is given; the host checks that, the bound and the question, so a decode
   * failure never prints the value.
   */
  secretAnswer: Schema.optional(Schema.String),
});

export const DeleteFolderlessThreadCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.text.delete),
  ...FolderlessThreadCommandFields,
});

/**
 * Host-owned: wakes the thread with a turn that carries a finished subagent
 * run's result into the conversation. The server composes the turn's input
 * from the journaled run — the command names the run, never the text — and
 * marks the turn so a delivery replayed after a crash cannot mint a second
 * one for the same run.
 */
export const DeliverFolderlessAgentResultCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.text.deliverAgentResult),
  ...FolderlessThreadCommandFields,
  runId: AgentRunId,
  runIds: Schema.optional(AgentRunResultDeliveryRunIds),
  runGenerations: Schema.optional(AgentRunResultDeliveryGenerations),
})

  .check(
    Schema.makeFilter((command) => {
      const ids = command.runIds ?? [command.runId];
      return (
        ids.some((id) => String(id) === String(command.runId)) &&
        (command.runGenerations === undefined ||
          (command.runGenerations.length === ids.length &&
            new Set(command.runGenerations.map((member) => String(member.runId))).size ===
              ids.length &&
            command.runGenerations.every((member) =>
              ids.some((id) => String(id) === String(member.runId)),
            )))
      );
    }),
  );

/**
 * Host-owned: wakes the thread with a turn that carries owed side-task
 * reports into the conversation. The server composes the turn's input from
 * the journaled reports — the command names them, never the text — and marks
 * the turn so a delivery replayed after a crash cannot mint a second one for
 * the same reports.
 */
export const DeliverFolderlessSideTaskReportCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.text.deliverSideTaskReport),
  ...FolderlessThreadCommandFields,
  reportIds: Schema.Array(GuidString).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(MAX_SIDE_TASK_REPORT_DELIVERY_BATCH_SIZE),
  ),
});

/**
 * Host-owned: wakes the thread with a turn that tells its agent which of its
 * helpers wait on a question. The server composes the turn's input from the
 * pending questions on the thread's session, never from caller text, and
 * marks the turn so no question wakes the thread twice.
 */
export const DeliverFolderlessHelperQuestionCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.text.deliverHelperQuestion),
  ...FolderlessThreadCommandFields,
  requests: HelperQuestionRequests,
});

export const UpdateFolderlessSettingsCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.text.updateSettings),
  expectedVersion: AggregateVersion,
  defaultProviderInstanceId: Schema.optional(ProviderInstanceId),
  defaultModelId: Schema.optional(ProviderModelId),
  defaultResearchEnabled: Schema.Boolean,
  defaultResearchRouting: FolderlessResearchRouting,
  searxngBaseUrl: Schema.optional(NonEmptyTrimmedString),
  defaultPersonalityInstructions: NonEmptyTrimmedString,
  providerFallback: Schema.optional(FolderlessProviderFallback),
  /** Absent keeps the stored choice. */
  restartContinuation: Schema.optional(Schema.Boolean),
})

  .check(
    Schema.makeFilter(
      (settings) =>
        (settings.defaultProviderInstanceId === undefined) ===
        (settings.defaultModelId === undefined),
    ),
  );

export const AddThreadWorkItemCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.text.addWorkItem),
  threadId: ThreadId,
  expectedVersion: AggregateVersion,
  itemId: ThreadWorkItemId,
  title: NonEmptyTrimmedString,
  detail: Schema.optional(NonEmptyTrimmedString),
  status: Schema.Literals(["pending", "in-progress", "blocked", "completed", "cancelled"]),
  position: NonNegativeInt,
  origin: Schema.Literals(["user", "agent", "provider"]),
});

export const EditThreadWorkItemCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.text.editWorkItem),
  threadId: ThreadId,
  expectedVersion: AggregateVersion,
  itemId: ThreadWorkItemId,
  title: Schema.optional(NonEmptyTrimmedString),
  detail: Schema.optional(NonEmptyTrimmedString),
  position: Schema.optional(NonNegativeInt),
});

export const CompleteThreadWorkItemCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.text.completeWorkItem),
  threadId: ThreadId,
  expectedVersion: AggregateVersion,
  itemId: ThreadWorkItemId,
});

export const CancelThreadWorkItemCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.text.cancelWorkItem),
  threadId: ThreadId,
  expectedVersion: AggregateVersion,
  itemId: ThreadWorkItemId,
});

export const ReopenThreadWorkItemCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.text.reopenWorkItem),
  threadId: ThreadId,
  expectedVersion: AggregateVersion,
  itemId: ThreadWorkItemId,
});

export const ReorderThreadWorkItemsCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.text.reorderWorkItems),
  threadId: ThreadId,
  expectedVersion: AggregateVersion,
  itemIds: Schema.Array(ThreadWorkItemId).check(
    Schema.makeFilter((ids) => new Set(ids).size === ids.length),
  ),
});

export const OpenFolderlessFollowUpCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.text.openFollowUp),
  threadId: ThreadId,
  expectedVersion: AggregateVersion,
  reason: NonEmptyTrimmedString,
  origin: Schema.Literals(["manual", "automatic"]),
  triggerSequence: NonNegativeInt,
});

export const CompleteFolderlessFollowUpCommand = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.text.completeFollowUp),
  threadId: ThreadId,
  expectedVersion: AggregateVersion,
  acknowledgedThroughSequence: NonNegativeInt,
});

export const ThreadWorkCommand = Schema.Union([
  AddThreadWorkItemCommand,
  EditThreadWorkItemCommand,
  CompleteThreadWorkItemCommand,
  CancelThreadWorkItemCommand,
  ReopenThreadWorkItemCommand,
  ReorderThreadWorkItemsCommand,
]);
export type ThreadWorkCommand = typeof ThreadWorkCommand.Type;

export const ThreadFollowUpCommand = Schema.Union([
  OpenFolderlessFollowUpCommand,
  CompleteFolderlessFollowUpCommand,
]);
export type ThreadFollowUpCommand = typeof ThreadFollowUpCommand.Type;

export const FolderlessThreadCommand = Schema.Union([
  CreateFolderlessThreadCommand,
  RenameFolderlessThreadCommand,
  MoveFolderlessThreadCommand,
  ChangeFolderlessThreadLifecycleCommand,
  PinFolderlessThreadCommand,
  CompleteFolderlessThreadCommand,
  SetFolderlessThreadAutoSettleCommand,
  ReopenFolderlessThreadCommand,
  SnoozeFolderlessThreadCommand,
  SnoozeFolderlessThreadAtUsageResetCommand,
  WakeFolderlessThreadCommand,
  ChangeFolderlessProviderCommand,
  MoveFolderlessThreadAccountCommand,
  SetFolderlessThreadUsageLimitHandoffCommand,
  SelectFolderlessMultiModelPoolCommand,
  ChangeFolderlessResearchCommand,
  ChangeFolderlessInstructionsCommand,
  SetFolderlessThreadRestartContinuationCommand,
  SetFolderlessThreadHelperModelCommand,
  SendFolderlessTurnCommand,
  RewindFolderlessThreadCommand,
  BranchFolderlessThreadCommand,
  RetryFolderlessTurnCommand,
  ResumeFolderlessTurnCommand,
  InterruptFolderlessTurnCommand,
  ForceStopFolderlessTurnCommand,
  ScheduleFolderlessUsageResumeCommand,
  CancelFolderlessUsageResumeCommand,
  AnswerFolderlessTurnQuestionCommand,
  DeliverFolderlessAgentResultCommand,
  DeliverFolderlessSideTaskReportCommand,
  DeliverFolderlessHelperQuestionCommand,
  DeleteFolderlessThreadCommand,
  UpdateFolderlessSettingsCommand,
  ThreadWorkCommand,
  ThreadFollowUpCommand,
]);
export type FolderlessThreadCommand = typeof FolderlessThreadCommand.Type;

// Only the authenticated route accepts the extra kinds. Internal senders
// (routines, agents, retries) keep the ordinary FolderlessThreadCommand decoder.
export const decodeFolderlessRouteCommand = threadCommandDecoder(
  Schema.Union([
    FolderlessThreadCommand,
    Schema.Struct({
      kind: threadCommandKind(THREAD_COMMAND.text.createToolsOff),
      ...ToolsOffThreadCreation.fields,
    }),
    Schema.Struct({
      kind: threadCommandKind(THREAD_COMMAND.text.sendToolsOffTurn),
      ...ToolsOffMessage.fields,
    }),
  ]),
);

export const FolderlessThreadFailureCategory = Schema.Literals([
  "unavailable",
  "tools-changed",
  "unauthorized",
  "unsupported",
  "waiting",
  "interrupted",
  "failed",
  "disconnected",
  "stale",
  "invalid",
]);
export type FolderlessThreadFailureCategory = typeof FolderlessThreadFailureCategory.Type;

export const FolderlessThreadFailure = Schema.Struct({
  category: FolderlessThreadFailureCategory,
  message: NonEmptyTrimmedString,
  retryAfterMs: Schema.optional(PositiveInt),
});
export type FolderlessThreadFailure = typeof FolderlessThreadFailure.Type;

export const ThreadWorkItemStatus = Schema.Literals([
  "pending",
  "in-progress",
  "blocked",
  "completed",
  "cancelled",
]);
export type ThreadWorkItemStatus = typeof ThreadWorkItemStatus.Type;

export const ThreadWorkItem = Schema.Struct({
  id: ThreadWorkItemId,
  threadId: ThreadId,
  title: NonEmptyTrimmedString,
  detail: Schema.optional(NonEmptyTrimmedString),
  status: ThreadWorkItemStatus,
  position: NonNegativeInt,
  origin: Schema.Literals(["user", "agent", "provider"]),
  version: AggregateVersion,
  createdAt: UtcTimestamp,
  updatedAt: UtcTimestamp,
});
export type ThreadWorkItem = typeof ThreadWorkItem.Type;

export const ThreadFollowUp = Schema.Struct({
  threadId: ThreadId,
  state: Schema.Literals(["open", "completed"]),
  origin: Schema.Literals(["manual", "automatic"]),
  reason: NonEmptyTrimmedString,
  triggerSequence: NonNegativeInt,
  acknowledgedThroughSequence: NonNegativeInt,
  createdAt: UtcTimestamp,
  completedAt: Schema.optional(UtcTimestamp),
});
export type ThreadFollowUp = typeof ThreadFollowUp.Type;

/**
 * Immutable, durably persisted multi-model route decision for one parent
 * chat turn. Recorded once per turnId before provider execution
 * starts (or in place of it, for a Waiting decision); retry/resume of that
 * turn's attempts never re-derives or overwrites this receipt.
 */
export const FolderlessTurnRouteDecision = Schema.Struct({
  threadId: ThreadId,
  turnId: FolderlessTurnId,
  decision: MultiModelRouteDecisionReceipt,
  decidedAt: UtcTimestamp,
});
export type FolderlessTurnRouteDecision = typeof FolderlessTurnRouteDecision.Type;

export const FolderlessThreadView = Schema.Struct({
  thread: ThreadWithoutFolder,
  turns: Schema.Array(FolderlessTurn),
  lastSequence: GlobalSequence,
  contents: Schema.Array(FolderlessContentBody),
  attachments: Schema.Array(FolderlessAttachment),
  citations: Schema.Array(FolderlessCitation),
  workItems: Schema.Array(ThreadWorkItem),
  workListVersion: AggregateVersion,
  followUpVersion: AggregateVersion,
  followUp: Schema.optional(ThreadFollowUp),
  /** Present only for threads that have decided at least one turn route. */
  routeDecisions: Schema.optional(Schema.Array(FolderlessTurnRouteDecision)),
});
export type FolderlessThreadView = typeof FolderlessThreadView.Type;

/** The most active turns one Chat window read answers; the client asks for fewer. */
export const MAX_FOLDERLESS_THREAD_WINDOW_TURNS = 50;

/**
 * One page of a text thread for a client that opens on its newest turns: a
 * contiguous run of the thread's active turns, oldest first, inside the same
 * view shape the whole-thread read answers. Superseded turns are never paged;
 * `supersededTurnCount` says how many the thread holds, so the revised-message
 * notice stays exact while earlier pages are not loaded. The view's
 * attachments, sources, contents, and route receipts are the page's own, plus,
 * on the newest page, what belongs to no turn yet.
 */
export const FolderlessThreadWindow = Schema.Struct({
  version: Schema.Literal(1),
  view: FolderlessThreadView,
  ...ThreadWindowBoundsFields,
  supersededTurnCount: NonNegativeInt,
})

  .check(
    Schema.makeFilter((window) => window.view.turns.length <= MAX_FOLDERLESS_THREAD_WINDOW_TURNS),
  );
export type FolderlessThreadWindow = typeof FolderlessThreadWindow.Type;

/**
 * What a window read asks for: a page size and at most one anchor, an active
 * turn of the thread. Without one it is the newest turns; `before` is the page
 * just before the anchor, `after` the page just after it, and `through` the
 * page that ends with it.
 */
export const FolderlessThreadWindowRequest = Schema.Struct({
  limit: Schema.Int.check(
    Schema.isBetween({ minimum: 1, maximum: MAX_FOLDERLESS_THREAD_WINDOW_TURNS }),
  ),
  before: Schema.optional(FolderlessTurnId),
  after: Schema.optional(FolderlessTurnId),
  through: Schema.optional(FolderlessTurnId),
})

  .check(
    Schema.makeFilter(
      (request) =>
        [request.before, request.after, request.through].filter((anchor) => anchor !== undefined)
          .length <= 1,
    ),
  );
export type FolderlessThreadWindowRequest = typeof FolderlessThreadWindowRequest.Type;

export const FolderlessThreadBootstrap = Schema.Struct({
  settings: FolderlessSettings,
  threads: Schema.Array(ThreadWithoutFolder),
  /**
   * Whether the host's data policy leaves one of its web search backends
   * eligible, so the `searxng` research route can be ready. Absent from a host
   * that predates the backend list, where Chat's SearXNG address decides.
   */
  webSearchReady: Schema.optional(Schema.Boolean),
});
export type FolderlessThreadBootstrap = typeof FolderlessThreadBootstrap.Type;

/**
 * Bound on a transcript-search query so a pathological needle never reaches
 * the projection scan. Mirrors the Code content-search query bound.
 */
export const MAX_FOLDERLESS_TRANSCRIPT_SEARCH_QUERY_LENGTH = 200;

/** Bound on how many message-body hits one transcript search reports. */
export const MAX_FOLDERLESS_TRANSCRIPT_SEARCH_HITS = 50;

/** Bound on the clipped body snippet returned with each hit. */
export const MAX_FOLDERLESS_TRANSCRIPT_SEARCH_SNIPPET_LENGTH = 160;

/**
 * Inclusive start and exclusive end of a match inside `snippet`, so the
 * renderer can highlight without re-scanning the original body.
 */
export const FolderlessTranscriptSearchMatchRange = Schema.Struct({
  start: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  end: Schema.Int.check(Schema.isGreaterThan(0)),
})

  .check(Schema.makeFilter((range) => range.end > range.start));
export type FolderlessTranscriptSearchMatchRange = typeof FolderlessTranscriptSearchMatchRange.Type;

/**
 * One Chat message-body match. `turnId` deep-links into the transcript;
 * `snippet` is a bounded clip of the matched body with optional ranges
 * relative to that clip. Title-only search stays on `/api/chat/search`.
 */
export const FolderlessTranscriptSearchHit = Schema.Struct({
  threadId: ThreadId,
  title: NonEmptyTrimmedString,
  lifecycle: Schema.Literals(["active", "archived"]),
  projectId: Schema.optional(ProjectId),
  turnId: FolderlessTurnId,
  snippet: Schema.String.check(Schema.isMaxLength(MAX_FOLDERLESS_TRANSCRIPT_SEARCH_SNIPPET_LENGTH)),
  matchRanges: Schema.optional(
    Schema.Array(FolderlessTranscriptSearchMatchRange).check(Schema.isMaxLength(8)),
  ),
});
export type FolderlessTranscriptSearchHit = typeof FolderlessTranscriptSearchHit.Type;

export const FolderlessTranscriptSearch = Schema.Struct({
  query: Schema.String.check(Schema.isMaxLength(MAX_FOLDERLESS_TRANSCRIPT_SEARCH_QUERY_LENGTH)),
  hits: Schema.Array(FolderlessTranscriptSearchHit).check(
    Schema.isMaxLength(MAX_FOLDERLESS_TRANSCRIPT_SEARCH_HITS),
  ),
  truncated: Schema.Boolean,
});
export type FolderlessTranscriptSearch = typeof FolderlessTranscriptSearch.Type;

/**
 * The bounded read used to keep the Chat sidebar current. It deliberately
 * carries only row metadata and aggregate activity; transcript turns,
 * attachments, citations, and work items belong to the thread read.
 *
 * `executing` is the same run-state signal the thread board reasons from: a
 * turn attempt is queued or streaming. Optional with a false default so a
 * remote client that sees an older host still paints an idle row rather than
 * refusing the whole navigation payload.
 */
export const FolderlessNavigationRow = Schema.Struct({
  id: ThreadId,
  /** Sidebar actions and lineage, without the thread's model or instructions. */
  toolsOff: Schema.optional(Schema.Literal(true)),
  restartContinuationOff: Schema.optional(Schema.Literal(true)),
  branchedFrom: Schema.optional(Schema.Struct({ threadId: ThreadId })),
  projectId: Schema.optional(ProjectId),
  title: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(512)),
  providerInstanceId: ProviderInstanceId,
  updatedAt: UtcTimestamp,
  lastSequence: GlobalSequence,
  followUpOpen: Schema.Boolean,
  executing: Schema.Boolean.pipe(Schema.withDecodingDefaultType(Effect.succeed(false))),
  /**
   * The thread's running turn is parked on the person: the agent's own harness
   * approval, or a question the turn asked, is waiting. Carried only when
   * true, with `executing` false, so the sidebar says the thread needs the
   * person rather than that it is working. Absent reads as not waiting, so an
   * older host's payload still decodes.
   */
  awaitingInput: Schema.optional(Schema.Literal(true)),
  /**
   * What the person is asked, carried with `awaitingInput`. Absent from an
   * older host, which only ever reported an approval.
   */
  awaitingKind: Schema.optional(Schema.Literals(["approval", "user-input"])),
  /**
   * Octant itself asked what waits here, so archiving the thread withdraws it
   * and Restore brings no card back. Absent when a provider's own request
   * waits, which Restore returns to, and from an older host.
   */
  askEndsOnArchive: Schema.optional(Schema.Literal(true)),
  /** The latest turn's start and latest step while it runs; absent otherwise. */
  ...ThreadLiveTurnFields,
  /** The latest attempt's current usage-limit stop; absent otherwise. */
  ...ThreadLimitedFields,
  /** The latest turn failed and nothing has replaced it; absent otherwise. */
  ...ThreadTurnFailedFields,
  /**
   * Present only for the host's own person (a local window or a device they
   * paired); absent from an older host, and for a guest. 0 means the host has
   * no position for the thread.
   */
  ...ThreadReadStateFields,
  /**
   * The attempt the row's failure or usage-limit stop belongs to, so a client
   * tells a retry that stopped again from the stop it already announced.
   * Absent with neither.
   */
  stoppedAttemptId: Schema.optional(FolderlessAttemptId),
  /** Completed and snoozed rest, so the sidebar can file the row; absent on an older host. */
  ...ThreadRestFields,
  /** So the sidebar orders and ages the row by its activity; absent on an older host. */
  ...ThreadActivityFields,
  /**
   * The person pinned the thread to the top of the sidebar. Carried only when
   * true; absent reads as not pinned, which is also what an older host sends.
   */
  pinned: Schema.optional(Schema.Literal(true)),
  /** Running child subagents owned by this thread; omitted when zero. */
  runningSubagentCount: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000 })),
  ),
});
export type FolderlessNavigationRow = typeof FolderlessNavigationRow.Type;

/** Keep a pathological number of archived/recent rows from becoming a hot read payload. */
export const MAX_FOLDERLESS_NAVIGATION_THREADS = 1_000;
export const FolderlessThreadNavigation = Schema.Struct({
  threads: Schema.Array(FolderlessNavigationRow).check(
    Schema.isMaxLength(MAX_FOLDERLESS_NAVIGATION_THREADS),
  ),
  /** Sent only to a reader that asks for pages, when older Chats were left out. */
  truncated: Schema.optional(Schema.Literal(true)),
  nextCursor: Schema.optional(Schema.String),
});
export type FolderlessThreadNavigation = typeof FolderlessThreadNavigation.Type;

/**
 * One page of archived text threads, newest first; see `CheckoutArchivedThreads`.
 * Navigation and bootstrap list active threads only, and the title search
 * answers nothing for an empty query, so the Archive page reads them here.
 */
export const FolderlessArchivedThreads = Schema.Struct({
  threads: Schema.Array(ThreadWithoutFolder).check(Schema.isMaxLength(MAX_ARCHIVED_THREADS_PAGE)),
  nextCursor: Schema.optional(Schema.String.check(Schema.isMaxLength(300))),
});
export type FolderlessArchivedThreads = typeof FolderlessArchivedThreads.Type;

export const FolderlessSettingsUpdated = Schema.Struct({
  kind: Schema.Literal("settings-updated"),
  settings: FolderlessSettings,
});
export type FolderlessSettingsUpdated = typeof FolderlessSettingsUpdated.Type;

export const FolderlessThreadCreated = Schema.Struct({
  kind: Schema.Literal("thread-created"),
  thread: ThreadWithoutFolder,
});
export type FolderlessThreadCreated = typeof FolderlessThreadCreated.Type;

export const FolderlessThreadUpdated = Schema.Struct({
  kind: Schema.Literal("thread-updated"),
  thread: ThreadWithoutFolder,
});
export type FolderlessThreadUpdated = typeof FolderlessThreadUpdated.Type;

export const FolderlessTurnCreated = Schema.Struct({
  kind: Schema.Literal("turn-created"),
  turn: FolderlessTurn,
});
export type FolderlessTurnCreated = typeof FolderlessTurnCreated.Type;

/** The most turns one rewind names; a longer tail is refused rather than half removed. */
export const MAX_FOLDERLESS_REWOUND_TURNS = 10_000;

/**
 * The journaled removal: the turns a rewind took out of the active
 * conversation, oldest first, with the thread's settled version. The removed
 * turns stay in the journal; this record is what keeps them out of the thread
 * and away from the model.
 */
export const FolderlessThreadRewound = Schema.Struct({
  kind: Schema.Literal("thread-rewound"),
  thread: ThreadWithoutFolder,
  rewindId: FolderlessRewindId,
  fromTurnId: FolderlessTurnId,
  removedTurnIds: Schema.NonEmptyArray(FolderlessTurnId).check(
    Schema.isMaxLength(MAX_FOLDERLESS_REWOUND_TURNS),
  ),
  rewoundAt: UtcTimestamp,
});
export type FolderlessThreadRewound = typeof FolderlessThreadRewound.Type;

export const FolderlessAttemptUpdated = Schema.Struct({
  kind: Schema.Literal("attempt-updated"),
  attempt: FolderlessAttempt,
});
export type FolderlessAttemptUpdated = typeof FolderlessAttemptUpdated.Type;

/**
 * One streamed delta of an attempt's reply. `attempt-updated` carries the
 * whole attempt and grew with every token; a reply of 775 deltas journaled
 * 42 MB of repeated references. This event carries only the reference the
 * delta appended and the attempt's new `updatedAt`; everything else about
 * the attempt is unchanged since its last `attempt-updated`.
 */
export const FolderlessAttemptResponseAppended = Schema.Struct({
  kind: Schema.Literal("attempt-response-appended"),
  threadId: ThreadId,
  turnId: FolderlessTurnId,
  attemptId: FolderlessAttemptId,
  responseRef: FolderlessContentReference,
  updatedAt: UtcTimestamp,
});
export type FolderlessAttemptResponseAppended = typeof FolderlessAttemptResponseAppended.Type;

/**
 * One tool step of an attempt that started, moved or ended, to put in the
 * attempt's `toolSteps` by its tool call id. `attempt-updated` carries the
 * whole attempt, so journaling it at every tool event wrote the step list
 * again each time, bytes that grew with the square of the step limit. This
 * event carries the one step and the attempt's new `updatedAt`. `toolStep` is
 * absent when the list only became truncated; `toolStepsTruncated` says the
 * attempt called more tools than it keeps. Everything else about the attempt
 * is unchanged since its last `attempt-updated`.
 */
export const FolderlessAttemptToolStepChanged = Schema.Struct({
  kind: Schema.Literal("attempt-tool-step"),
  threadId: ThreadId,
  turnId: FolderlessTurnId,
  attemptId: FolderlessAttemptId,
  toolStep: Schema.optional(ThreadToolStep),
  toolStepsTruncated: Schema.optional(Schema.Literal(true)),
  /** The calls past the limit counted so far, restated whole; see `FolderlessAttempt`. */
  toolStepsSkipped: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
  /**
   * The attempt's cumulative reasoning total, restated; absent when the
   * frame carries a step change only. Never reasoning text.
   */
  reasoningMs: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  updatedAt: UtcTimestamp,
});
export type FolderlessAttemptToolStepChanged = typeof FolderlessAttemptToolStepChanged.Type;

export const FolderlessTurnLoopNoticed = Schema.Struct({
  kind: Schema.Literal("turn-loop-noticed"),
  threadId: ThreadId,
  turnId: FolderlessTurnId,
  attemptId: FolderlessAttemptId,
  toolName: TurnLoopNoticeToolName,
  count: TurnLoopNoticeCount,
  occurredAt: UtcTimestamp,
});
export type FolderlessTurnLoopNoticed = typeof FolderlessTurnLoopNoticed.Type;

export const FolderlessTurnLoopStopped = Schema.Struct({
  kind: Schema.Literal("turn-loop-stopped"),
  threadId: ThreadId,
  turnId: FolderlessTurnId,
  attemptId: FolderlessAttemptId,
  toolName: TurnLoopNoticeToolName,
  count: TurnLoopNoticeCount,
  occurredAt: UtcTimestamp,
});
export type FolderlessTurnLoopStopped = typeof FolderlessTurnLoopStopped.Type;

export const FolderlessTurnStallNoticed = Schema.Struct({
  kind: Schema.Literal("turn-stall-noticed"),
  threadId: ThreadId,
  turnId: FolderlessTurnId,
  attemptId: FolderlessAttemptId,
  idleMs: Schema.Int.check(Schema.isGreaterThan(0)),
  occurredAt: UtcTimestamp,
});
export type FolderlessTurnStallNoticed = typeof FolderlessTurnStallNoticed.Type;

export const FolderlessTurnRouteDecided = Schema.Struct({
  kind: Schema.Literal("turn-route-decided"),
  decision: FolderlessTurnRouteDecision,
});
export type FolderlessTurnRouteDecided = typeof FolderlessTurnRouteDecided.Type;

export const FolderlessAttachmentUpdated = Schema.Struct({
  kind: Schema.Literal("attachment-updated"),
  attachment: FolderlessAttachment,
});
export type FolderlessAttachmentUpdated = typeof FolderlessAttachmentUpdated.Type;

export const FolderlessCitationRecorded = Schema.Struct({
  kind: Schema.Literal("citation-recorded"),
  citation: FolderlessCitation,
});
export type FolderlessCitationRecorded = typeof FolderlessCitationRecorded.Type;

export const ThreadWorkUpdated = Schema.Struct({
  kind: Schema.Literal("work-updated"),
  workItem: ThreadWorkItem,
});
export type ThreadWorkUpdated = typeof ThreadWorkUpdated.Type;

export const ThreadFollowUpUpdated = Schema.Struct({
  kind: Schema.Literal("follow-up-updated"),
  followUp: ThreadFollowUp,
});
export type ThreadFollowUpUpdated = typeof ThreadFollowUpUpdated.Type;

export const FolderlessThreadDeletionRequested = Schema.Struct({
  kind: Schema.Literal("deletion-requested"),
  threadId: ThreadId,
  requestedAt: UtcTimestamp,
});
export type FolderlessThreadDeletionRequested = typeof FolderlessThreadDeletionRequested.Type;

export const FolderlessThreadDeleted = Schema.Struct({
  kind: Schema.Literal("deleted"),
  threadId: ThreadId,
  deletedAt: UtcTimestamp,
});
export type FolderlessThreadDeleted = typeof FolderlessThreadDeleted.Type;

const folderlessThreadEvents = [
  FolderlessThreadCreated,
  FolderlessThreadUpdated,
  FolderlessThreadRewound,
  FolderlessTurnCreated,
  FolderlessAttemptUpdated,
  FolderlessAttemptResponseAppended,
  FolderlessAttemptToolStepChanged,
  FolderlessTurnLoopNoticed,
  FolderlessTurnLoopStopped,
  FolderlessTurnStallNoticed,
  FolderlessTurnRouteDecided,
  FolderlessAttachmentUpdated,
  FolderlessCitationRecorded,
  ThreadWorkUpdated,
  ThreadFollowUpUpdated,
  FolderlessThreadDeletionRequested,
  FolderlessThreadDeleted,
] as const;

export const FolderlessThreadPublicEvent = Schema.Union([
  FolderlessSettingsUpdated,
  ...folderlessThreadEvents,
]);
export type FolderlessThreadPublicEvent = typeof FolderlessThreadPublicEvent.Type;

export const FolderlessThreadCommandResult = Schema.Union([
  Schema.Struct({
    ...FolderlessSettingsUpdated.fields,
    /** Current host policy, absent on older hosts and never journaled. */
    webSearchReady: Schema.optional(Schema.Boolean),
  }),
  ...folderlessThreadEvents,
]);
export type FolderlessThreadCommandResult = typeof FolderlessThreadCommandResult.Type;

/**
 * A compaction of the thread's session ended. It is journaled on the thread's
 * context ledger, not on the thread, so it is a stream event only and never a
 * command result.
 */
export const FolderlessCompactionSettled = Schema.Struct({
  kind: Schema.Literal("compaction-settled"),
  threadId: ThreadId,
  compaction: ContextCompactionSettledRecord,
});
export type FolderlessCompactionSettled = typeof FolderlessCompactionSettled.Type;

export const FolderlessThreadEventFrame = Schema.Struct({
  threadId: ThreadId,
  sequence: GlobalSequence.check(Schema.isGreaterThan(0)),
  /**
   * `compaction-settled` is sent only to subscribers that asked for it,
   * because a client decoding frames strictly would refuse an event it does
   * not know. `attempt-response-appended` is opt-in the same way; subscribers
   * without `appended` receive the attempt as a full `attempt-updated` frame
   * instead. So is `attempt-tool-step`, for subscribers without `toolSteps`.
   */
  event: Schema.Union([FolderlessThreadPublicEvent, FolderlessCompactionSettled]),
  /**
   * The body of the reference an `attempt-updated` or
   * `attempt-response-appended` event just appended, so a subscriber can grow
   * the reply it already shows without re-reading the whole thread once per
   * text delta. Sent only to subscribers that asked for it, because a client
   * decoding frames strictly would refuse the field.
   */
  contents: Schema.optional(Schema.Array(FolderlessContentBody).check(Schema.isMaxLength(1))),
});
export type FolderlessThreadEventFrame = typeof FolderlessThreadEventFrame.Type;

export const FOLDERLESS_EVENT_NAMES = [
  "text.settings-updated@1",
  "thread.created@1",
  "thread.updated@1",
  "thread.transcript-rewound@1",
  "thread.text.turn-created@1",
  "thread.text.attempt-updated@1",
  "thread.text.attempt-response-appended@1",
  "thread.text.attempt-tool-step@1",
  "thread.text.turn-loop-noticed@1",
  "thread.text.turn-loop-stopped@1",
  "thread.text.turn-stall-noticed@1",
  "thread.text.turn-route-decided@1",
  "thread.text.attachment-updated@1",
  "thread.text.citation-recorded@1",
  "thread.work-updated@1",
  "thread.follow-up-updated@1",
  "thread.text.deletion-requested@1",
  "thread.text.deleted@1",
] as const;

export const decodeFolderlessSubmissionId = Schema.decodeUnknownSync(
  FolderlessSubmissionId,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessTurnId = Schema.decodeUnknownSync(
  FolderlessTurnId,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessRewindId = Schema.decodeUnknownSync(
  FolderlessRewindId,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessAttemptId = Schema.decodeUnknownSync(
  FolderlessAttemptId,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessContentId = Schema.decodeUnknownSync(
  FolderlessContentId,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessAttachmentId = Schema.decodeUnknownSync(
  FolderlessAttachmentId,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessCitationId = Schema.decodeUnknownSync(
  FolderlessCitationId,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadWorkItemId = Schema.decodeUnknownSync(
  ThreadWorkItemId,
  STRICT_DECODE_OPTIONS,
);

export const decodeFolderlessResearchRouting = Schema.decodeUnknownSync(
  FolderlessResearchRouting,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessAttemptOutcome = Schema.decodeUnknownSync(
  FolderlessAttemptOutcome,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessContentReference = Schema.decodeUnknownSync(
  FolderlessContentReference,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessContentBody = Schema.decodeUnknownSync(
  FolderlessContentBody,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessMessagePart = Schema.decodeUnknownSync(
  FolderlessMessagePart,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessToolPartStatus = Schema.decodeUnknownSync(
  FolderlessToolPartStatus,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessAttachmentMediaType = Schema.decodeUnknownSync(
  FolderlessAttachmentMediaType,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessContentRole = Schema.decodeUnknownSync(
  FolderlessContentRole,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessAttachment = Schema.decodeUnknownSync(
  FolderlessAttachment,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessCitation = Schema.decodeUnknownSync(
  FolderlessCitation,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessAttemptQuestion = Schema.decodeUnknownSync(
  FolderlessAttemptQuestion,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessAttempt = Schema.decodeUnknownSync(
  FolderlessAttempt,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessTurn = Schema.decodeUnknownSync(FolderlessTurn, STRICT_DECODE_OPTIONS);
export const decodeThreadWithoutFolder = Schema.decodeUnknownSync(
  ThreadWithoutFolder,
  STRICT_DECODE_OPTIONS,
);
export const decodeConversationBranchOrigin = Schema.decodeUnknownSync(
  ConversationBranchOrigin,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessThreadView = Schema.decodeUnknownSync(
  FolderlessThreadView,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessThreadWindow = Schema.decodeUnknownSync(
  FolderlessThreadWindow,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessThreadWindowRequest = Schema.decodeUnknownSync(
  FolderlessThreadWindowRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessThreadBootstrap = Schema.decodeUnknownSync(
  FolderlessThreadBootstrap,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessTranscriptSearchMatchRange = Schema.decodeUnknownSync(
  FolderlessTranscriptSearchMatchRange,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessTranscriptSearchHit = Schema.decodeUnknownSync(
  FolderlessTranscriptSearchHit,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessTranscriptSearch = Schema.decodeUnknownSync(
  FolderlessTranscriptSearch,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessNavigationRow = Schema.decodeUnknownSync(
  FolderlessNavigationRow,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessThreadNavigation = Schema.decodeUnknownSync(
  FolderlessThreadNavigation,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessArchivedThreads = Schema.decodeUnknownSync(
  FolderlessArchivedThreads,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessSettings = Schema.decodeUnknownSync(
  FolderlessSettings,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadWorkRequest = threadCommandDecoder(
  Schema.Union([ThreadWorkCommand, ThreadFollowUpCommand]),
);
export const decodeFolderlessThreadCommand = threadCommandDecoder(FolderlessThreadCommand);
export const decodeFolderlessThreadFailure = Schema.decodeUnknownSync(
  FolderlessThreadFailure,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessThreadPublicEvent = Schema.decodeUnknownSync(
  FolderlessThreadPublicEvent,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessThreadCommandResult = Schema.decodeUnknownSync(
  FolderlessThreadCommandResult,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessThreadEventFrame = Schema.decodeUnknownSync(
  FolderlessThreadEventFrame,
  STRICT_DECODE_OPTIONS,
);

export const decodeFolderlessSettingsUpdated = Schema.decodeUnknownSync(
  FolderlessSettingsUpdated,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessThreadCreated = Schema.decodeUnknownSync(
  FolderlessThreadCreated,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessThreadUpdated = Schema.decodeUnknownSync(
  FolderlessThreadUpdated,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessTurnCreated = Schema.decodeUnknownSync(
  FolderlessTurnCreated,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessThreadRewound = Schema.decodeUnknownSync(
  FolderlessThreadRewound,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessAttemptUpdated = Schema.decodeUnknownSync(
  FolderlessAttemptUpdated,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessAttemptToolStepChanged = Schema.decodeUnknownSync(
  FolderlessAttemptToolStepChanged,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessTurnLoopNoticed = Schema.decodeUnknownSync(
  FolderlessTurnLoopNoticed,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessTurnLoopStopped = Schema.decodeUnknownSync(
  FolderlessTurnLoopStopped,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessTurnStallNoticed = Schema.decodeUnknownSync(
  FolderlessTurnStallNoticed,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessAttemptResponseAppended = Schema.decodeUnknownSync(
  FolderlessAttemptResponseAppended,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessTurnRouteDecision = Schema.decodeUnknownSync(
  FolderlessTurnRouteDecision,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessTurnRouteDecided = Schema.decodeUnknownSync(
  FolderlessTurnRouteDecided,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessAttachmentUpdated = Schema.decodeUnknownSync(
  FolderlessAttachmentUpdated,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessCitationRecorded = Schema.decodeUnknownSync(
  FolderlessCitationRecorded,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadWorkUpdated = Schema.decodeUnknownSync(
  ThreadWorkUpdated,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadFollowUpUpdated = Schema.decodeUnknownSync(
  ThreadFollowUpUpdated,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessThreadDeletionRequested = Schema.decodeUnknownSync(
  FolderlessThreadDeletionRequested,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessThreadDeleted = Schema.decodeUnknownSync(
  FolderlessThreadDeleted,
  STRICT_DECODE_OPTIONS,
);

/**
 * Request to open a file path cited in a Chat reply. Chat has no bound folder,
 * so the host resolves only absolute or `~/` paths read-only for the host's
 * own person when Strict is off and the file is not protected.
 */
export const FolderlessCitedFileRequest = Schema.Struct({
  threadId: ThreadId,
  path: Schema.String.check(
    Schema.isMinLength(1),
    Schema.isMaxLength(MAX_CODE_CITED_FILE_PATH_LENGTH),
    Schema.makeFilter((value) => !value.includes("\u0000") && value.trim().length > 0),
  ),
});
export type FolderlessCitedFileRequest = typeof FolderlessCitedFileRequest.Type;

export const FolderlessCitedFileResult = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("host-file"),
    path: Schema.String,
    content: CodeEvidenceReference,
  }),
  Schema.Struct({
    status: Schema.Literal("host-image"),
    path: Schema.String,
    mediaType: PreviewableImageMediaType,
    content: CodeEvidenceReference,
  }),
  Schema.Struct({
    status: Schema.Literal("host-read-only"),
    path: Schema.String,
    byteLength: NonNegativeInt,
    reason: Schema.Literals(["binary", "oversized"]),
  }),
  Schema.Struct({
    status: Schema.Literal("refused"),
    reason: Schema.Literals([
      "not-found",
      "not-a-file",
      "no-folder",
      "protected",
      "person-only",
      "unreadable",
      "strict",
    ]),
    message: Schema.String,
  }),
]);
export type FolderlessCitedFileResult = typeof FolderlessCitedFileResult.Type;

export const FolderlessCitedFileResultEnvelope = Schema.Struct({
  kind: Schema.Literal(THREAD_PROTOCOL.textCitedFileResult),
  result: FolderlessCitedFileResult,
});
export type FolderlessCitedFileResultEnvelope = typeof FolderlessCitedFileResultEnvelope.Type;

export const decodeFolderlessCitedFileRequest = Schema.decodeUnknownSync(
  FolderlessCitedFileRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeFolderlessCitedFileResultEnvelope = Schema.decodeUnknownSync(
  FolderlessCitedFileResultEnvelope,
  STRICT_DECODE_OPTIONS,
);
