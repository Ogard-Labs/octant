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
import { OfferedExtensionIds } from "./extensionIdentity";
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
import { UsageResumeThreadState } from "./usageResume";
import { ThreadUsageLimitHandoff } from "./usageLimitHandoff";
import { ThreadHelperModel } from "./threadHelperModel";
import { DiagnosticFailureCode } from "./diagnostics";
import { PreviewContextSelection } from "./previews";
import { CanvasContextSelection, MAX_CHAT_TURN_CANVAS_SELECTIONS } from "./canvasContext";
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
} from "./code";
import { ThreadWindowBoundsFields } from "./threadWindow";

const brandedUuid = <B extends string>(brand: Parameters<typeof Schema.brand<B>>[0]) =>
  Schema.String.pipe(Schema.check(Schema.isGUID()), Schema.brand<B>(brand));
const NonNegativeInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const PositiveInt = Schema.Int.check(Schema.isGreaterThan(0));
const ContentDigest = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/));

export const ChatThreadId = brandedUuid("ChatThreadId");
export type ChatThreadId = typeof ChatThreadId.Type;
export const ChatTurnId = brandedUuid("ChatTurnId");
export type ChatTurnId = typeof ChatTurnId.Type;
export const ChatRewindId = brandedUuid("ChatRewindId");
export type ChatRewindId = typeof ChatRewindId.Type;
export const ChatSubmissionId = brandedUuid("ChatSubmissionId");
export type ChatSubmissionId = typeof ChatSubmissionId.Type;
export const ChatAttemptId = brandedUuid("ChatAttemptId");
export type ChatAttemptId = typeof ChatAttemptId.Type;
export const ChatContentId = brandedUuid("ChatContentId");
export type ChatContentId = typeof ChatContentId.Type;
export const ChatAttachmentId = brandedUuid("ChatAttachmentId");
export type ChatAttachmentId = typeof ChatAttachmentId.Type;
export const ChatCitationId = brandedUuid("ChatCitationId");
export type ChatCitationId = typeof ChatCitationId.Type;
export const ThreadWorkItemId = brandedUuid("ThreadWorkItemId");
export type ThreadWorkItemId = typeof ThreadWorkItemId.Type;

/**
 * The research route. `searxng` is Octant's own `web-search` over the host's
 * backend list, whatever backends it holds; the value keeps its name from when
 * SearXNG was the only backend so stored threads, settings, and older clients
 * read it unchanged, and the UI labels it "Octant web search".
 */
export const ChatResearchRouting = Schema.Literals(["automatic", "searxng", "provider-native"]);
export type ChatResearchRouting = typeof ChatResearchRouting.Type;

/**
 * The types a Chat model may take as a native attachment where its provider
 * says so. Chat takes a file of any type: one the model does not take natively
 * goes in as text when its bytes are text, and is otherwise refused at send,
 * since Chat has no folder for the model to read a file from.
 */
export const CHAT_ATTACHMENT_MEDIA_TYPES = [
  "text/plain",
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "application/pdf",
] as const;
export const ChatAttachmentMediaType = AnyAttachmentMediaType;
export type ChatAttachmentMediaType = typeof ChatAttachmentMediaType.Type;
/**
 * The most attachments one message carries, in Chat as in Work and Code
 * (maintainer decision, 2026-11-30). Every inline image stays in the thread's
 * context for the rest of the conversation, so the bound is on what one
 * message adds; the rest go in a follow-up message.
 */
export const MAX_CHAT_TURN_ATTACHMENTS = 20;
export const MAX_CHAT_TURN_PREVIEW_SELECTIONS = 16;

export const ChatAttemptOutcome = Schema.Literals([
  "queued",
  "streaming",
  "waiting",
  "interrupted",
  "failed",
  "cancelled",
  "completed",
]);
export type ChatAttemptOutcome = typeof ChatAttemptOutcome.Type;

export const ChatContentReference = Schema.Struct({
  contentId: ChatContentId,
  digest: ContentDigest,
  byteLength: NonNegativeInt,
});
export type ChatContentReference = typeof ChatContentReference.Type;

export const ChatContentRole = Schema.Literals(["user", "assistant", "research", "snippet"]);
export type ChatContentRole = typeof ChatContentRole.Type;

const ChatContentBodyText = Schema.String.check(Schema.isMaxLength(1_000_000));
const ChatMessagePartText = Schema.String.check(Schema.isMaxLength(1_000_000));

export const ChatToolPartStatus = Schema.Literals(["running", "done", "failed"]);
export type ChatToolPartStatus = typeof ChatToolPartStatus.Type;

const ChatQuestionText = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(2_000));

/** One answer a provider offered: what it is called and what choosing means. */
export const ChatQuestionOption = Schema.Struct({
  label: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(512)),
  description: Schema.optional(
    Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(2_000)),
  ),
});
export type ChatQuestionOption = typeof ChatQuestionOption.Type;

/**
 * A question a provider asked mid-turn. Journaled on the attempt so the
 * transcript can show it again after a reload, and so the answer rides the
 * same provider session the turn is parked on. A set the provider asked at
 * once arrives as one record per question under the same request identity,
 * each carrying its place in the set.
 */
export const ChatAttemptQuestion = Schema.Struct({
  ...QuestionFileOfferFields,
  questionnaire: Schema.optional(Questionnaire),
  requestId: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
  prompt: ChatQuestionText,
  options: Schema.Array(ChatQuestionOption).check(Schema.isMaxLength(MAX_QUESTION_OPTIONS)),
  questionIndex: Schema.optional(PositiveInt),
  questionCount: Schema.optional(PositiveInt),
  /**
   * The provider asks for a secret: the person answers in a masked field,
   * through `answer-chat-turn-question`'s `secretAnswer`, and the attempt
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
export type ChatAttemptQuestion = typeof ChatAttemptQuestion.Type;

/** A question the person answered, kept on the attempt that asked it. */
export const ChatAttemptAnsweredQuestion = Schema.Struct({
  answerAttachments: Schema.optional(HarnessQuestionFileReceipts),
  questionnaire: Schema.optional(Questionnaire),
  requestId: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
  prompt: ChatQuestionText,
  options: Schema.Array(ChatQuestionOption).check(Schema.isMaxLength(MAX_QUESTION_OPTIONS)),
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
export type ChatAttemptAnsweredQuestion = typeof ChatAttemptAnsweredQuestion.Type;

/** Octant structured message parts (optional on content). */
export const ChatMessagePart = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("reasoning"),
    text: ChatMessagePartText,
  }),
  Schema.Struct({
    kind: Schema.Literal("tool"),
    name: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
    status: ChatToolPartStatus,
    summary: ChatMessagePartText,
  }),
  Schema.Struct({
    kind: Schema.Literal("markdown"),
    text: ChatMessagePartText,
  }),
]);
export type ChatMessagePart = typeof ChatMessagePart.Type;

export const ChatContentBody = Schema.Struct({
  contentId: ChatContentId,
  role: ChatContentRole,
  body: ChatContentBodyText,
  digest: ContentDigest,
  byteLength: NonNegativeInt,
  /** Optional structured parts for Distilled clients; absent on legacy rows. */
  parts: Schema.optional(Schema.Array(ChatMessagePart).check(Schema.isMaxLength(64))),
});
export type ChatContentBody = typeof ChatContentBody.Type;

export const ChatAttachment = Schema.Struct({
  id: ChatAttachmentId,
  threadId: ChatThreadId,
  turnId: Schema.optional(ChatTurnId),
  displayName: NonEmptyTrimmedString,
  mediaType: ChatAttachmentMediaType,
  byteLength: NonNegativeInt,
  digest: ContentDigest,
  status: Schema.Literals(["pending", "finalized", "purged"]),
  createdAt: UtcTimestamp,
});
export type ChatAttachment = typeof ChatAttachment.Type;

export const ChatHandoffAttachmentOmission = Schema.Struct({
  attachmentId: ChatAttachmentId,
  displayName: NonEmptyTrimmedString,
  mediaType: NonEmptyTrimmedString,
  reason: Schema.Literals([
    "native-attachments-unsupported",
    "native-attachments-unavailable",
    "attachment-modality-unsupported",
  ]),
});
export type ChatHandoffAttachmentOmission = typeof ChatHandoffAttachmentOmission.Type;

export const ChatHandoffWarning = Schema.Struct({
  targetProviderInstanceId: ProviderInstanceId,
  targetModelId: ProviderModelId,
  omittedAttachments: Schema.NonEmptyArray(ChatHandoffAttachmentOmission),
  createdAt: UtcTimestamp,
});
export type ChatHandoffWarning = typeof ChatHandoffWarning.Type;

export const ChatCitation = Schema.Struct({
  citationId: ChatCitationId,
  threadId: ChatThreadId,
  turnId: ChatTurnId,
  attemptId: ChatAttemptId,
  sourceTitle: NonEmptyTrimmedString,
  sourceUrl: NonEmptyTrimmedString,
  /** `searxng` is Octant's own search, whichever of the host's backends answered. */
  backend: Schema.Literals(["searxng", "provider-native"]),
  snippetRef: Schema.optional(ChatContentReference),
  retrievedAt: UtcTimestamp,
});
export type ChatCitation = typeof ChatCitation.Type;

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
export const ChatAttemptFailure = Schema.Struct({
  code: DiagnosticFailureCode,
  diagnostic: Schema.optional(ProviderProcessDiagnostic),
  message: Schema.optional(NonEmptyTrimmedString),
});
export type ChatAttemptFailure = typeof ChatAttemptFailure.Type;

/**
 * A fresh Chat branch of a conversation whose provider keeps its history in a
 * session of its own. The branch carries message text only, so the session
 * that held the source's later turns cannot come with it: the branch's first
 * turn starts a new session with the carried conversation as bounded,
 * attributed text.
 */
export const ChatBranchConversationHandoff = Schema.Struct({
  reason: Schema.Literal("branch"),
  messages: ContextHandoffMessages,
  omissions: ContextHandoffOmissions,
  /** Whether the thread had taken in outside content when the handoff was read. */
  externalContentIngested: Schema.Boolean,
  nativeSessionTransferred: Schema.Literal(false),
  hiddenReasoningTransferred: Schema.Literal(false),
  inputReceipt: Schema.optional(ConversationInputReceipt),
});
export type ChatBranchConversationHandoff = typeof ChatBranchConversationHandoff.Type;

/**
 * What a Chat attempt started its provider session with that it did not write
 * itself. Journaled with the attempt, before the provider is sent anything.
 */
export const ChatAttemptHandoff = Schema.Union([
  ProviderSwitchConversationHandoff,
  AccountMoveSessionHandoff,
  ChatBranchConversationHandoff,
  RewindConversationHandoff,
]);
export type ChatAttemptHandoff = typeof ChatAttemptHandoff.Type;

export const ChatAttempt = Schema.Struct({
  id: ChatAttemptId,
  turnId: ChatTurnId,
  threadId: ChatThreadId,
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
        attachmentId: ChatAttachmentId,
        name: DescribedImageName,
        describedBy: ImageDescribedBy,
        description: ChatContentReference,
      }),
    ).check(Schema.isMinLength(1), Schema.isMaxLength(MAX_CHAT_TURN_ATTACHMENTS)),
  ),
  outcome: ChatAttemptOutcome,
  responseRefs: Schema.Array(ChatContentReference),
  researchRef: Schema.optional(ChatContentReference),
  citationIds: Schema.Array(ChatCitationId),
  usage: Schema.optional(Usage),
  resumeCursor: Schema.optional(ProviderResumeCursor),
  /**
   * The conversation text this attempt's new provider session was started
   * with, when the provider changed or the thread is a branch whose provider
   * keeps its history in a session. Absent when the attempt continued a
   * session or the host rebuilt the history itself.
   */
  handoff: Schema.optional(ChatAttemptHandoff),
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
  pendingQuestion: Schema.optional(ChatAttemptQuestion),
  /**
   * Questions this attempt already asked and the person answered, kept so the
   * exchange the reply grew from stays readable in the transcript.
   */
  answeredQuestions: Schema.optional(
    Schema.Array(ChatAttemptAnsweredQuestion).check(Schema.isMaxLength(8)),
  ),
  /**
   * Set when the attempt failed or was interrupted, so the transcript can
   * state why. Absent on a completed, cancelled, or still-running attempt.
   */
  failure: Schema.optional(ChatAttemptFailure),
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
export type ChatAttempt = typeof ChatAttempt.Type;

export const ChatTurnRewound = Schema.Struct({
  rewindId: ChatRewindId,
  rewoundAt: UtcTimestamp,
});
export type ChatTurnRewound = typeof ChatTurnRewound.Type;

export const ChatTurn = Schema.Struct({
  toolCatalogHandoff: Schema.optional(Schema.Boolean),
  /** The turn started a clean provider session, with nothing of the thread handed over. */
  freshContext: Schema.optional(Schema.Boolean),
  id: ChatTurnId,
  threadId: ChatThreadId,
  /** Stable client submission identity used to reconcile an unknown response. */
  submissionId: Schema.optional(ChatSubmissionId),
  sequence: PositiveInt,
  userMessageRef: ChatContentReference,
  sideChatReturns: Schema.optional(SideChatDraftReturnReferences),
  /** The threads this turn's message mentioned; absent when it mentioned none. */
  threadMentionIds: Schema.optional(ThreadMentionIds),
  /** The pull requests and issues this turn's message mentioned; absent when it mentioned none. */
  trackerMentions: Schema.optional(TrackerMentions),
  attachmentIds: Schema.Array(ChatAttachmentId),
  originalInputs: Schema.optional(
    Schema.Array(ConversationInputReference).check(Schema.isMaxLength(MAX_CHAT_TURN_ATTACHMENTS)),
  ),
  extensionSelections: Schema.optional(
    Schema.Array(ExtensionSelection).check(Schema.isMaxLength(32)),
  ),
  attempts: Schema.Array(ChatAttempt),
  /**
   * Set on a turn that re-ran the thread from an edited earlier message, which
   * Chat no longer offers. Journals written while it did still hold such
   * turns, and they replay and display as they always did: the edit appended a
   * new turn that names the revised turn here, and the superseded turn and
   * everything that followed it stay journaled, but are no longer part of the
   * active conversation, which `activeChatTurns` in `@octant/domain` derives
   * from this field.
   */
  supersedes: Schema.optional(ChatTurnId),
  /**
   * Set when the person rewound the thread to before this turn. The rewind's
   * journaled `thread-rewound` event is the record; this is its projection onto
   * the turn, so every reader of the turn list leaves the turn out of the
   * active conversation exactly as it does a superseded one. The turn and its
   * attempts stay journaled.
   */
  rewound: Schema.optional(ChatTurnRewound),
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
export type ChatTurn = typeof ChatTurn.Type;

/**
 * Provenance for a Chat thread created by branching another Chat thread at one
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
export const ChatThreadBranchOrigin = Schema.Struct({
  threadId: ChatThreadId,
  turnId: ChatTurnId,
  sourceVersion: AggregateVersion,
  carriedTurnCount: NonNegativeInt,
  omittedAttachmentCount: NonNegativeInt,
  branchedAt: UtcTimestamp,
});
export type ChatThreadBranchOrigin = typeof ChatThreadBranchOrigin.Type;

export const ChatThread = Schema.Struct({
  id: ChatThreadId,
  /** Creation-only. A missing field preserves ordinary Chat authority. */
  toolsOff: Schema.optional(Schema.Literal(true)),
  /** Host fingerprint of a direct text endpoint. Older restricted rows stay on local Ollama. */
  toolsOffEndpointDigest: Schema.optional(ContentDigest),
  projectId: Schema.optional(ProjectId),
  title: NonEmptyTrimmedString,
  lifecycle: Schema.Literals(["active", "archived", "deleting", "deleted"]),
  providerInstanceId: ProviderInstanceId,
  modelId: ProviderModelId,
  /**
   * Chosen values for options the selected model declares (effort, reasoning,
   * speed tier). Absent or empty means provider defaults. The server keeps only
   * values valid for the current model and hands them to the provider harness
   * on session start.
   */
  modelOptionValues: Schema.optional(ProviderModelOptionValues),
  researchEnabled: Schema.Boolean,
  researchRouting: ChatResearchRouting,
  personalityInstructions: NonEmptyTrimmedString,
  handoffWarning: Schema.optional(ChatHandoffWarning),
  /**
   * Server-authoritative opt-in multi-model pool for this thread's parent
   * turns. Absent means single-model routing via
   * providerInstanceId/modelId above, unchanged.
   */
  multiModelPool: Schema.optional(MultiModelPool),
  /** Present only on threads created by branching another Chat thread. */
  branchedFrom: Schema.optional(ChatThreadBranchOrigin),
  /**
   * The thread's pending usage-resume opt-in, when a person asked the host to
   * resume a usage-limited attempt at the provider's declared reset. Journaled
   * on this thread's own stream; absent means no recovery is pending.
   */
  usageResume: Schema.optional(UsageResumeThreadState),
  /**
   * The person's opt-in to hand this thread to one named account when its
   * account hits its usage limit; see {@link ThreadUsageLimitHandoff}.
   */
  usageLimitHandoff: Schema.optional(ThreadUsageLimitHandoff),
  /**
   * The person's choice of which model this thread's helpers run on; see
   * {@link ThreadHelperModel}. Absent, the thread follows Settings.
   */
  helperModel: Schema.optional(ThreadHelperModel),
  /**
   * The attempt the latest provider change released: it had stopped on the
   * old account's usage limit, and moving off that account means it no longer
   * holds the thread. It keeps its limit in history; the queue and the
   * composer read this to stop waiting on it.
   */
  releasedStopId: Schema.optional(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)),
  ),
  /**
   * Set when a person turned off **Continue after restart** for this thread:
   * an answer a host restart cuts off waits for them instead of continuing by
   * itself. Absent, the Chat setting decides.
   */
  restartContinuationOff: Schema.optional(Schema.Literal(true)),
  /**
   * The connectors the person had marked to be offered in every new thread
   * when this thread was created. Each turn offers them, beside the turn's own
   * selections, while they stay effective and Agent access is not Off; a later
   * change to the marks leaves this thread alone. Absent means none.
   */
  offeredExtensionIds: Schema.optional(OfferedExtensionIds),
  /**
   * Whether the user has pinned this thread to the top of the sidebar, as
   * `CodeThread.pinned`. Optional so a journal written before Chat threads
   * could be pinned replays as "not pinned"; absent and `false` mean the same.
   */
  pinned: Schema.optional(Schema.Boolean),
  /** Completed and snoozed rest, shared with Work and Code; see {@link ThreadRestFields}. */
  ...ThreadRestFields,
  /** A pin, a rename or a snooze is not activity; see {@link ThreadActivityFields}. */
  ...ThreadActivityFields,
  version: AggregateVersion,
  createdAt: UtcTimestamp,
  updatedAt: UtcTimestamp,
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
export type ChatThread = typeof ChatThread.Type;

/**
 * The route a turn may take when its own provider cannot serve it.
 *
 * Opt-in: absent means a turn refuses on the thread's own provider instead of
 * moving the conversation to another one.
 */
export const ChatProviderFallback = Schema.Struct({
  providerInstanceId: ProviderInstanceId,
  modelId: ProviderModelId,
});
export type ChatProviderFallback = typeof ChatProviderFallback.Type;

export const ChatSettings = Schema.Struct({
  defaultProviderInstanceId: Schema.optional(ProviderInstanceId),
  defaultModelId: Schema.optional(ProviderModelId),
  defaultResearchEnabled: Schema.Boolean,
  defaultResearchRouting: ChatResearchRouting,
  searxngBaseUrl: Schema.optional(NonEmptyTrimmedString),
  defaultPersonalityInstructions: NonEmptyTrimmedString,
  providerFallback: Schema.optional(ChatProviderFallback),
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
export type ChatSettings = typeof ChatSettings.Type;

const ChatThreadCommandFields = {
  threadId: ChatThreadId,
  expectedVersion: AggregateVersion,
} as const;

const PromptText = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(1_000_000));

// Neither input extends an ordinary Chat command. An older host must reject
// the new kind even if it ignores unknown fields on familiar commands.
const ToolsOffChatCreation = Schema.Struct({
  // Request precondition only. Null means the reviewed local Ollama route.
  reviewedEndpointDigest: Schema.optional(Schema.NullOr(ContentDigest)),
  toolsOff: Schema.Literal(true),
  title: NonEmptyTrimmedString,
  providerInstanceId: ProviderInstanceId,
  modelId: ProviderModelId,
});
const ToolsOffChatMessage = Schema.Struct({
  ...ChatThreadCommandFields,
  submissionId: ChatSubmissionId,
  prompt: PromptText,
});
export const decodeToolsOffChatCreation = Schema.decodeUnknownSync(
  ToolsOffChatCreation,
  STRICT_DECODE_OPTIONS,
);
export const decodeToolsOffChatMessage = Schema.decodeUnknownSync(
  ToolsOffChatMessage,
  STRICT_DECODE_OPTIONS,
);

export const CreateChatThreadCommand = Schema.Struct({
  kind: Schema.Literal("create-chat-thread"),
  threadId: Schema.optional(ChatThreadId),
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

export const MAX_CHAT_NDJSON_LINE_BYTES = 1_048_576;

export const RenameChatThreadCommand = Schema.Struct({
  kind: Schema.Literal("rename-chat-thread"),
  ...ChatThreadCommandFields,
  title: NonEmptyTrimmedString,
});

export const MoveChatThreadCommand = Schema.Struct({
  kind: Schema.Literal("move-chat-thread"),
  ...ChatThreadCommandFields,
  projectId: Schema.optional(ProjectId),
});

export const ChangeChatThreadLifecycleCommand = Schema.Struct({
  kind: Schema.Literal("change-chat-thread-lifecycle"),
  ...ChatThreadCommandFields,
  lifecycle: Schema.Literals(["active", "archived"]),
});

/** Pin the thread to the top of the sidebar, or unpin it; as `pin-code-thread`. */
export const PinChatThreadCommand = Schema.Struct({
  kind: Schema.Literal("pin-chat-thread"),
  ...ChatThreadCommandFields,
  pinned: Schema.Boolean,
});

/**
 * Put a finished thread away without archiving it. The host refuses while a
 * turn is running or the thread waits on the person, so a thread never
 * disappears with work in flight.
 */
export const CompleteChatThreadCommand = Schema.Struct({
  kind: Schema.Literal("complete-chat-thread"),
  ...ChatThreadCommandFields,
});
/** Choose whether the host may settle this thread on its own. `default` lifts Never. */
export const SetChatThreadAutoSettleCommand = Schema.Struct({
  kind: Schema.Literal("set-chat-thread-auto-settle"),
  ...ChatThreadCommandFields,
  autoSettle: Schema.Literals(["default", "never"]),
});
export const ReopenChatThreadCommand = Schema.Struct({
  kind: Schema.Literal("reopen-chat-thread"),
  ...ChatThreadCommandFields,
  /** An Undo of the Settle just made; see {@link ThreadReopenFields}. */
  ...ThreadReopenFields,
});
/** Hide the thread until `until`; the host refuses a wake time that is not ahead. */
export const SnoozeChatThreadCommand = Schema.Struct({
  kind: Schema.Literal("snooze-chat-thread"),
  ...ChatThreadCommandFields,
  until: UtcTimestamp,
});
export const WakeChatThreadCommand = Schema.Struct({
  kind: Schema.Literal("wake-chat-thread"),
  ...ChatThreadCommandFields,
});
/**
 * Hide the thread until the current usage-limited stop's declared reset. The
 * host derives the wake time from the journaled limit fact rather than the
 * caller's clock and refuses when there is no current stop or its reset is
 * unknown or already past. Carries no `until`: the client never supplies it.
 */
export const SnoozeChatThreadAtUsageResetCommand = Schema.Struct({
  kind: Schema.Literal("snooze-chat-thread-at-usage-reset"),
  ...ChatThreadCommandFields,
});

/**
 * Selects the thread's provider/model and, optionally, its model option values.
 * When `modelOptionValues` is present it replaces the thread's values and every
 * entry must name an option and value the selected model declares; when it is
 * absent the server carries over the current values that still apply to the
 * selected model and drops the rest.
 */
export const ChangeChatProviderCommand = Schema.Struct({
  kind: Schema.Literal("change-chat-provider"),
  ...ChatThreadCommandFields,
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
export const MoveChatThreadAccountCommand = Schema.Struct({
  kind: Schema.Literal("move-chat-thread-account"),
  ...ChatThreadCommandFields,
  providerInstanceId: ProviderInstanceId,
});

/**
 * The person's "when this account hits its usage limit, hand off to" choice
 * for the thread. Absent `providerInstanceId` turns it off. Refused while the
 * thread's model pool is on, since the pool names the current account.
 */
export const SetChatThreadUsageLimitHandoffCommand = Schema.Struct({
  kind: Schema.Literal("set-chat-thread-usage-limit-handoff"),
  ...ChatThreadCommandFields,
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
export const SelectChatMultiModelPoolCommand = Schema.Struct({
  kind: Schema.Literal("select-chat-multi-model-pool"),
  ...ChatThreadCommandFields,
  pool: Schema.optional(MultiModelPool),
});

export const ChangeChatResearchCommand = Schema.Struct({
  kind: Schema.Literal("change-chat-research"),
  ...ChatThreadCommandFields,
  researchEnabled: Schema.Boolean,
  researchRouting: ChatResearchRouting,
});

export const ChangeChatInstructionsCommand = Schema.Struct({
  kind: Schema.Literal("change-chat-instructions"),
  ...ChatThreadCommandFields,
  personalityInstructions: NonEmptyTrimmedString,
});

/** The thread's Continue after restart switch; only a person at a local window. */
export const SetChatThreadRestartContinuationCommand = Schema.Struct({
  kind: Schema.Literal("set-chat-thread-restart-continuation"),
  ...ChatThreadCommandFields,
  continueAfterRestart: Schema.Boolean,
});

/**
 * The person's choice of which model this thread's helpers run on. Leaving
 * `helperModel` out returns the thread to Settings. Only a person sends it,
 * at a window or on a device they paired; no agent does.
 */
export const SetChatThreadHelperModelCommand = Schema.Struct({
  kind: Schema.Literal("set-chat-thread-helper-model"),
  ...ChatThreadCommandFields,
  helperModel: Schema.optional(ThreadHelperModel),
});

export const SendChatTurnCommand = Schema.Struct({
  kind: Schema.Literal("send-chat-turn"),
  /** Explicit consent to a fresh native session with a bounded conversation handoff. */
  toolCatalogHandoff: Schema.optional(Schema.Boolean),
  /**
   * A clean provider session with no handoff: the turn sees none of the
   * thread's earlier conversation. A routine's run asks for it when its
   * routine starts each run fresh; later turns continue this turn's session.
   */
  freshContext: Schema.optional(Schema.Boolean),
  contextInputPolicy: Schema.optional(ConversationInputPolicy),
  ...ChatThreadCommandFields,
  prompt: PromptText,
  /**
   * The person typed (pasted, or dictated) this message into a composer. Only
   * a composer sets it; a button, template, routine, side task, delivery, or
   * outside agent does not. The host honours it on the person's own routes
   * alone and ignores it everywhere else.
   */
  typedByPerson: Schema.optional(Schema.Literal(true)),
  /** Optional for older clients; new clients preserve it across retry after an unknown outcome. */
  submissionId: Schema.optional(ChatSubmissionId),
  attachmentIds: Schema.optional(
    Schema.Array(ChatAttachmentId).check(
      Schema.makeFilter((attachmentIds) => attachmentIds.length <= MAX_CHAT_TURN_ATTACHMENTS),
    ),
  ),
  previewSelections: Schema.optional(
    Schema.Array(PreviewContextSelection).check(
      Schema.makeFilter((selections) => selections.length <= MAX_CHAT_TURN_PREVIEW_SELECTIONS),
    ),
  ),
  canvasSelections: Schema.optional(
    Schema.Array(CanvasContextSelection).check(
      Schema.makeFilter((selections) => selections.length <= MAX_CHAT_TURN_CANVAS_SELECTIONS),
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
export const RewindChatThreadCommand = Schema.Struct({
  kind: Schema.Literal("rewind-chat-thread"),
  ...ChatThreadCommandFields,
  /** The first turn the rewind removes; every later turn goes with it. */
  turnId: ChatTurnId,
});

/**
 * Start a second Chat thread that carries this thread's conversation through
 * `turnId` and then diverges. The branch inherits the source thread's Project
 * scope, provider, and model verbatim from the server's copy of the thread;
 * this command cannot choose them. `expectedVersion` pins the exact source
 * revision the branch is taken from.
 */
export const BranchChatThreadCommand = Schema.Struct({
  kind: Schema.Literal("branch-chat-thread"),
  ...ChatThreadCommandFields,
  turnId: ChatTurnId,
  title: NonEmptyTrimmedString,
  /** Optional caller-chosen id for the created branch; the server allocates one otherwise. */
  branchThreadId: Schema.optional(ChatThreadId),
});

export const RetryChatTurnCommand = Schema.Struct({
  kind: Schema.Literal("retry-chat-turn"),
  contextInputPolicy: Schema.optional(ConversationInputPolicy),
  ...ChatThreadCommandFields,
  turnId: ChatTurnId,
  attemptId: ChatAttemptId,
});

export const ResumeChatTurnCommand = Schema.Struct({
  kind: Schema.Literal("resume-chat-turn"),
  contextInputPolicy: Schema.optional(ConversationInputPolicy),
  ...ChatThreadCommandFields,
  turnId: ChatTurnId,
  attemptId: ChatAttemptId,
});

export const InterruptChatTurnCommand = Schema.Struct({
  kind: Schema.Literal("interrupt-chat-turn"),
  ...ChatThreadCommandFields,
  turnId: ChatTurnId,
  attemptId: ChatAttemptId,
});

/**
 * Kills the runtime process one running attempt is stuck in, after a normal
 * Stop did not end it. Only the attempt's own process is touched; the thread
 * stays usable and its session can be resumed.
 */
export const ForceStopChatTurnCommand = Schema.Struct({
  kind: Schema.Literal("force-stop-chat-turn"),
  ...ChatThreadCommandFields,
  turnId: ChatTurnId,
  attemptId: ChatAttemptId,
});

/**
 * Opts this thread into resuming one usage-limited attempt when the provider's
 * declared reset arrives. The server reads the limit and reset from the
 * journaled attempt rather than trusting the command, and journals the opt-in
 * on the thread's stream so every client and the host scheduler see it.
 */
export const ScheduleChatUsageResumeCommand = Schema.Struct({
  kind: Schema.Literal("schedule-chat-usage-resume"),
  ...ChatThreadCommandFields,
  turnId: ChatTurnId,
  attemptId: ChatAttemptId,
});

/**
 * Withdraws the thread's pending usage-resume opt-in before it fires.
 */
export const CancelChatUsageResumeCommand = Schema.Struct({
  kind: Schema.Literal("cancel-chat-usage-resume"),
  ...ChatThreadCommandFields,
});

/**
 * Answers a question a running attempt asked and is blocked on. The server
 * hands the answer to the live turn, which journals the answered question and
 * lets the provider continue; the attempt it returns reflects the moment the
 * answer was accepted, not the resumed turn that follows.
 */
export const AnswerChatTurnQuestionCommand = Schema.Struct({
  kind: Schema.Literal("answer-chat-turn-question"),
  attachments: Schema.optional(
    Schema.Array(HarnessQuestionFile).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(MAX_HARNESS_QUESTION_FILES),
    ),
  ),
  ...ChatThreadCommandFields,
  turnId: ChatTurnId,
  attemptId: ChatAttemptId,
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

export const DeleteChatThreadCommand = Schema.Struct({
  kind: Schema.Literal("delete-chat-thread"),
  ...ChatThreadCommandFields,
});

/**
 * Host-owned: wakes the thread with a turn that carries a finished subagent
 * run's result into the conversation. The server composes the turn's input
 * from the journaled run — the command names the run, never the text — and
 * marks the turn so a delivery replayed after a crash cannot mint a second
 * one for the same run.
 */
export const DeliverChatAgentResultCommand = Schema.Struct({
  kind: Schema.Literal("deliver-chat-agent-result"),
  ...ChatThreadCommandFields,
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
export const DeliverChatSideTaskReportCommand = Schema.Struct({
  kind: Schema.Literal("deliver-chat-side-task-report"),
  ...ChatThreadCommandFields,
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
export const DeliverChatHelperQuestionCommand = Schema.Struct({
  kind: Schema.Literal("deliver-chat-helper-question"),
  ...ChatThreadCommandFields,
  requests: HelperQuestionRequests,
});

export const UpdateChatSettingsCommand = Schema.Struct({
  kind: Schema.Literal("update-chat-settings"),
  expectedVersion: AggregateVersion,
  defaultProviderInstanceId: Schema.optional(ProviderInstanceId),
  defaultModelId: Schema.optional(ProviderModelId),
  defaultResearchEnabled: Schema.Boolean,
  defaultResearchRouting: ChatResearchRouting,
  searxngBaseUrl: Schema.optional(NonEmptyTrimmedString),
  defaultPersonalityInstructions: NonEmptyTrimmedString,
  providerFallback: Schema.optional(ChatProviderFallback),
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

export const AddChatWorkItemCommand = Schema.Struct({
  kind: Schema.Literal("add-chat-work-item"),
  threadId: ChatThreadId,
  expectedVersion: AggregateVersion,
  itemId: ThreadWorkItemId,
  title: NonEmptyTrimmedString,
  detail: Schema.optional(NonEmptyTrimmedString),
  status: Schema.Literals(["pending", "in-progress", "blocked", "completed", "cancelled"]),
  position: NonNegativeInt,
  origin: Schema.Literals(["user", "agent", "provider"]),
});

export const EditChatWorkItemCommand = Schema.Struct({
  kind: Schema.Literal("edit-chat-work-item"),
  threadId: ChatThreadId,
  expectedVersion: AggregateVersion,
  itemId: ThreadWorkItemId,
  title: Schema.optional(NonEmptyTrimmedString),
  detail: Schema.optional(NonEmptyTrimmedString),
  position: Schema.optional(NonNegativeInt),
});

export const CompleteChatWorkItemCommand = Schema.Struct({
  kind: Schema.Literal("complete-chat-work-item"),
  threadId: ChatThreadId,
  expectedVersion: AggregateVersion,
  itemId: ThreadWorkItemId,
});

export const CancelChatWorkItemCommand = Schema.Struct({
  kind: Schema.Literal("cancel-chat-work-item"),
  threadId: ChatThreadId,
  expectedVersion: AggregateVersion,
  itemId: ThreadWorkItemId,
});

export const ReopenChatWorkItemCommand = Schema.Struct({
  kind: Schema.Literal("reopen-chat-work-item"),
  threadId: ChatThreadId,
  expectedVersion: AggregateVersion,
  itemId: ThreadWorkItemId,
});

export const ReorderChatWorkItemsCommand = Schema.Struct({
  kind: Schema.Literal("reorder-chat-work-items"),
  threadId: ChatThreadId,
  expectedVersion: AggregateVersion,
  itemIds: Schema.Array(ThreadWorkItemId).check(
    Schema.makeFilter((ids) => new Set(ids).size === ids.length),
  ),
});

export const OpenChatFollowUpCommand = Schema.Struct({
  kind: Schema.Literal("open-chat-follow-up"),
  threadId: ChatThreadId,
  expectedVersion: AggregateVersion,
  reason: NonEmptyTrimmedString,
  origin: Schema.Literals(["manual", "automatic"]),
  triggerSequence: NonNegativeInt,
});

export const CompleteChatFollowUpCommand = Schema.Struct({
  kind: Schema.Literal("complete-chat-follow-up"),
  threadId: ChatThreadId,
  expectedVersion: AggregateVersion,
  acknowledgedThroughSequence: NonNegativeInt,
});

export const ThreadWorkCommand = Schema.Union([
  AddChatWorkItemCommand,
  EditChatWorkItemCommand,
  CompleteChatWorkItemCommand,
  CancelChatWorkItemCommand,
  ReopenChatWorkItemCommand,
  ReorderChatWorkItemsCommand,
]);
export type ThreadWorkCommand = typeof ThreadWorkCommand.Type;

export const ThreadFollowUpCommand = Schema.Union([
  OpenChatFollowUpCommand,
  CompleteChatFollowUpCommand,
]);
export type ThreadFollowUpCommand = typeof ThreadFollowUpCommand.Type;

export const ChatCommand = Schema.Union([
  CreateChatThreadCommand,
  RenameChatThreadCommand,
  MoveChatThreadCommand,
  ChangeChatThreadLifecycleCommand,
  PinChatThreadCommand,
  CompleteChatThreadCommand,
  SetChatThreadAutoSettleCommand,
  ReopenChatThreadCommand,
  SnoozeChatThreadCommand,
  SnoozeChatThreadAtUsageResetCommand,
  WakeChatThreadCommand,
  ChangeChatProviderCommand,
  MoveChatThreadAccountCommand,
  SetChatThreadUsageLimitHandoffCommand,
  SelectChatMultiModelPoolCommand,
  ChangeChatResearchCommand,
  ChangeChatInstructionsCommand,
  SetChatThreadRestartContinuationCommand,
  SetChatThreadHelperModelCommand,
  SendChatTurnCommand,
  RewindChatThreadCommand,
  BranchChatThreadCommand,
  RetryChatTurnCommand,
  ResumeChatTurnCommand,
  InterruptChatTurnCommand,
  ForceStopChatTurnCommand,
  ScheduleChatUsageResumeCommand,
  CancelChatUsageResumeCommand,
  AnswerChatTurnQuestionCommand,
  DeliverChatAgentResultCommand,
  DeliverChatSideTaskReportCommand,
  DeliverChatHelperQuestionCommand,
  DeleteChatThreadCommand,
  UpdateChatSettingsCommand,
  ThreadWorkCommand,
  ThreadFollowUpCommand,
]);
export type ChatCommand = typeof ChatCommand.Type;

// Only the authenticated route accepts the extra kinds. Internal senders
// (routines, agents, retries) keep the ordinary ChatCommand decoder.
export const decodeChatRouteCommand = Schema.decodeUnknownSync(
  Schema.Union([
    ChatCommand,
    Schema.Struct({
      kind: Schema.Literal("create-tools-off-chat-thread"),
      ...ToolsOffChatCreation.fields,
    }),
    Schema.Struct({
      kind: Schema.Literal("send-tools-off-chat-turn"),
      ...ToolsOffChatMessage.fields,
    }),
  ]),
  STRICT_DECODE_OPTIONS,
);

export const ChatFailureCategory = Schema.Literals([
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
export type ChatFailureCategory = typeof ChatFailureCategory.Type;

export const ChatFailure = Schema.Struct({
  category: ChatFailureCategory,
  message: NonEmptyTrimmedString,
  retryAfterMs: Schema.optional(PositiveInt),
});
export type ChatFailure = typeof ChatFailure.Type;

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
  threadId: ChatThreadId,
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
  threadId: ChatThreadId,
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
export const ChatTurnRouteDecision = Schema.Struct({
  threadId: ChatThreadId,
  turnId: ChatTurnId,
  decision: MultiModelRouteDecisionReceipt,
  decidedAt: UtcTimestamp,
});
export type ChatTurnRouteDecision = typeof ChatTurnRouteDecision.Type;

export const ChatThreadView = Schema.Struct({
  thread: ChatThread,
  turns: Schema.Array(ChatTurn),
  lastSequence: GlobalSequence,
  contents: Schema.Array(ChatContentBody),
  attachments: Schema.Array(ChatAttachment),
  citations: Schema.Array(ChatCitation),
  workItems: Schema.Array(ThreadWorkItem),
  workListVersion: AggregateVersion,
  followUpVersion: AggregateVersion,
  followUp: Schema.optional(ThreadFollowUp),
  /** Present only for threads that have decided at least one turn route. */
  routeDecisions: Schema.optional(Schema.Array(ChatTurnRouteDecision)),
});
export type ChatThreadView = typeof ChatThreadView.Type;

/** The most active turns one Chat window read answers; the client asks for fewer. */
export const MAX_CHAT_THREAD_WINDOW_TURNS = 50;

/**
 * One page of a Chat thread for a client that opens on its newest turns: a
 * contiguous run of the thread's active turns, oldest first, inside the same
 * view shape the whole-thread read answers. Superseded turns are never paged;
 * `supersededTurnCount` says how many the thread holds, so the revised-message
 * notice stays exact while earlier pages are not loaded. The view's
 * attachments, sources, contents, and route receipts are the page's own, plus,
 * on the newest page, what belongs to no turn yet.
 */
export const ChatThreadWindow = Schema.Struct({
  version: Schema.Literal(1),
  view: ChatThreadView,
  ...ThreadWindowBoundsFields,
  supersededTurnCount: NonNegativeInt,
})

  .check(Schema.makeFilter((window) => window.view.turns.length <= MAX_CHAT_THREAD_WINDOW_TURNS));
export type ChatThreadWindow = typeof ChatThreadWindow.Type;

/**
 * What a window read asks for: a page size and at most one anchor, an active
 * turn of the thread. Without one it is the newest turns; `before` is the page
 * just before the anchor, `after` the page just after it, and `through` the
 * page that ends with it.
 */
export const ChatThreadWindowRequest = Schema.Struct({
  limit: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_CHAT_THREAD_WINDOW_TURNS })),
  before: Schema.optional(ChatTurnId),
  after: Schema.optional(ChatTurnId),
  through: Schema.optional(ChatTurnId),
})

  .check(
    Schema.makeFilter(
      (request) =>
        [request.before, request.after, request.through].filter((anchor) => anchor !== undefined)
          .length <= 1,
    ),
  );
export type ChatThreadWindowRequest = typeof ChatThreadWindowRequest.Type;

export const ChatBootstrap = Schema.Struct({
  settings: ChatSettings,
  threads: Schema.Array(ChatThread),
  /**
   * Whether the host's data policy leaves one of its web search backends
   * eligible, so the `searxng` research route can be ready. Absent from a host
   * that predates the backend list, where Chat's SearXNG address decides.
   */
  webSearchReady: Schema.optional(Schema.Boolean),
});
export type ChatBootstrap = typeof ChatBootstrap.Type;

/**
 * Bound on a transcript-search query so a pathological needle never reaches
 * the projection scan. Mirrors the Code content-search query bound.
 */
export const MAX_CHAT_TRANSCRIPT_SEARCH_QUERY_LENGTH = 200;

/** Bound on how many message-body hits one transcript search reports. */
export const MAX_CHAT_TRANSCRIPT_SEARCH_HITS = 50;

/** Bound on the clipped body snippet returned with each hit. */
export const MAX_CHAT_TRANSCRIPT_SEARCH_SNIPPET_LENGTH = 160;

/**
 * Inclusive start and exclusive end of a match inside `snippet`, so the
 * renderer can highlight without re-scanning the original body.
 */
export const ChatTranscriptSearchMatchRange = Schema.Struct({
  start: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  end: Schema.Int.check(Schema.isGreaterThan(0)),
})

  .check(Schema.makeFilter((range) => range.end > range.start));
export type ChatTranscriptSearchMatchRange = typeof ChatTranscriptSearchMatchRange.Type;

/**
 * One Chat message-body match. `turnId` deep-links into the transcript;
 * `snippet` is a bounded clip of the matched body with optional ranges
 * relative to that clip. Title-only search stays on `/api/chat/search`.
 */
export const ChatTranscriptSearchHit = Schema.Struct({
  threadId: ChatThreadId,
  title: NonEmptyTrimmedString,
  lifecycle: Schema.Literals(["active", "archived"]),
  projectId: Schema.optional(ProjectId),
  turnId: ChatTurnId,
  snippet: Schema.String.check(Schema.isMaxLength(MAX_CHAT_TRANSCRIPT_SEARCH_SNIPPET_LENGTH)),
  matchRanges: Schema.optional(
    Schema.Array(ChatTranscriptSearchMatchRange).check(Schema.isMaxLength(8)),
  ),
});
export type ChatTranscriptSearchHit = typeof ChatTranscriptSearchHit.Type;

export const ChatTranscriptSearch = Schema.Struct({
  query: Schema.String.check(Schema.isMaxLength(MAX_CHAT_TRANSCRIPT_SEARCH_QUERY_LENGTH)),
  hits: Schema.Array(ChatTranscriptSearchHit).check(
    Schema.isMaxLength(MAX_CHAT_TRANSCRIPT_SEARCH_HITS),
  ),
  truncated: Schema.Boolean,
});
export type ChatTranscriptSearch = typeof ChatTranscriptSearch.Type;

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
export const ChatNavigationThread = Schema.Struct({
  id: ChatThreadId,
  /** Sidebar actions and lineage, without the thread's model or instructions. */
  toolsOff: Schema.optional(Schema.Literal(true)),
  restartContinuationOff: Schema.optional(Schema.Literal(true)),
  branchedFrom: Schema.optional(Schema.Struct({ threadId: ChatThreadId })),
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
  stoppedAttemptId: Schema.optional(ChatAttemptId),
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
export type ChatNavigationThread = typeof ChatNavigationThread.Type;

/** Keep a pathological number of archived/recent rows from becoming a hot read payload. */
export const MAX_CHAT_NAVIGATION_THREADS = 1_000;
export const ChatNavigation = Schema.Struct({
  threads: Schema.Array(ChatNavigationThread).check(
    Schema.isMaxLength(MAX_CHAT_NAVIGATION_THREADS),
  ),
  /** Sent only to a reader that asks for pages, when older Chats were left out. */
  truncated: Schema.optional(Schema.Literal(true)),
  nextCursor: Schema.optional(Schema.String),
});
export type ChatNavigation = typeof ChatNavigation.Type;

/**
 * One page of archived Chat threads, newest first; see `CodeArchivedThreads`.
 * Navigation and bootstrap list active threads only, and the title search
 * answers nothing for an empty query, so the Archive page reads them here.
 */
export const ChatArchivedThreads = Schema.Struct({
  threads: Schema.Array(ChatThread).check(Schema.isMaxLength(MAX_ARCHIVED_THREADS_PAGE)),
  nextCursor: Schema.optional(Schema.String.check(Schema.isMaxLength(300))),
});
export type ChatArchivedThreads = typeof ChatArchivedThreads.Type;

export const ChatSettingsUpdated = Schema.Struct({
  kind: Schema.Literal("settings-updated"),
  settings: ChatSettings,
});
export type ChatSettingsUpdated = typeof ChatSettingsUpdated.Type;

export const ChatThreadCreated = Schema.Struct({
  kind: Schema.Literal("thread-created"),
  thread: ChatThread,
});
export type ChatThreadCreated = typeof ChatThreadCreated.Type;

export const ChatThreadUpdated = Schema.Struct({
  kind: Schema.Literal("thread-updated"),
  thread: ChatThread,
});
export type ChatThreadUpdated = typeof ChatThreadUpdated.Type;

export const ChatTurnCreated = Schema.Struct({
  kind: Schema.Literal("turn-created"),
  turn: ChatTurn,
});
export type ChatTurnCreated = typeof ChatTurnCreated.Type;

/** The most turns one rewind names; a longer tail is refused rather than half removed. */
export const MAX_CHAT_REWOUND_TURNS = 10_000;

/**
 * The journaled removal: the turns a rewind took out of the active
 * conversation, oldest first, with the thread's settled version. The removed
 * turns stay in the journal; this record is what keeps them out of the thread
 * and away from the model.
 */
export const ChatThreadRewound = Schema.Struct({
  kind: Schema.Literal("thread-rewound"),
  thread: ChatThread,
  rewindId: ChatRewindId,
  fromTurnId: ChatTurnId,
  removedTurnIds: Schema.NonEmptyArray(ChatTurnId).check(
    Schema.isMaxLength(MAX_CHAT_REWOUND_TURNS),
  ),
  rewoundAt: UtcTimestamp,
});
export type ChatThreadRewound = typeof ChatThreadRewound.Type;

export const ChatAttemptUpdated = Schema.Struct({
  kind: Schema.Literal("attempt-updated"),
  attempt: ChatAttempt,
});
export type ChatAttemptUpdated = typeof ChatAttemptUpdated.Type;

/**
 * One streamed delta of an attempt's reply. `attempt-updated` carries the
 * whole attempt and grew with every token; a reply of 775 deltas journaled
 * 42 MB of repeated references. This event carries only the reference the
 * delta appended and the attempt's new `updatedAt`; everything else about
 * the attempt is unchanged since its last `attempt-updated`.
 */
export const ChatAttemptResponseAppended = Schema.Struct({
  kind: Schema.Literal("attempt-response-appended"),
  threadId: ChatThreadId,
  turnId: ChatTurnId,
  attemptId: ChatAttemptId,
  responseRef: ChatContentReference,
  updatedAt: UtcTimestamp,
});
export type ChatAttemptResponseAppended = typeof ChatAttemptResponseAppended.Type;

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
export const ChatAttemptToolStepChanged = Schema.Struct({
  kind: Schema.Literal("attempt-tool-step"),
  threadId: ChatThreadId,
  turnId: ChatTurnId,
  attemptId: ChatAttemptId,
  toolStep: Schema.optional(ThreadToolStep),
  toolStepsTruncated: Schema.optional(Schema.Literal(true)),
  /** The calls past the limit counted so far, restated whole; see `ChatAttempt`. */
  toolStepsSkipped: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
  /**
   * The attempt's cumulative reasoning total, restated; absent when the
   * frame carries a step change only. Never reasoning text.
   */
  reasoningMs: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  updatedAt: UtcTimestamp,
});
export type ChatAttemptToolStepChanged = typeof ChatAttemptToolStepChanged.Type;

export const ChatTurnLoopNoticed = Schema.Struct({
  kind: Schema.Literal("turn-loop-noticed"),
  threadId: ChatThreadId,
  turnId: ChatTurnId,
  attemptId: ChatAttemptId,
  toolName: TurnLoopNoticeToolName,
  count: TurnLoopNoticeCount,
  occurredAt: UtcTimestamp,
});
export type ChatTurnLoopNoticed = typeof ChatTurnLoopNoticed.Type;

export const ChatTurnLoopStopped = Schema.Struct({
  kind: Schema.Literal("turn-loop-stopped"),
  threadId: ChatThreadId,
  turnId: ChatTurnId,
  attemptId: ChatAttemptId,
  toolName: TurnLoopNoticeToolName,
  count: TurnLoopNoticeCount,
  occurredAt: UtcTimestamp,
});
export type ChatTurnLoopStopped = typeof ChatTurnLoopStopped.Type;

export const ChatTurnStallNoticed = Schema.Struct({
  kind: Schema.Literal("turn-stall-noticed"),
  threadId: ChatThreadId,
  turnId: ChatTurnId,
  attemptId: ChatAttemptId,
  idleMs: Schema.Int.check(Schema.isGreaterThan(0)),
  occurredAt: UtcTimestamp,
});
export type ChatTurnStallNoticed = typeof ChatTurnStallNoticed.Type;

export const ChatTurnRouteDecided = Schema.Struct({
  kind: Schema.Literal("turn-route-decided"),
  decision: ChatTurnRouteDecision,
});
export type ChatTurnRouteDecided = typeof ChatTurnRouteDecided.Type;

export const ChatAttachmentUpdated = Schema.Struct({
  kind: Schema.Literal("attachment-updated"),
  attachment: ChatAttachment,
});
export type ChatAttachmentUpdated = typeof ChatAttachmentUpdated.Type;

export const ChatCitationRecorded = Schema.Struct({
  kind: Schema.Literal("citation-recorded"),
  citation: ChatCitation,
});
export type ChatCitationRecorded = typeof ChatCitationRecorded.Type;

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

export const ChatDeletionRequested = Schema.Struct({
  kind: Schema.Literal("deletion-requested"),
  threadId: ChatThreadId,
  requestedAt: UtcTimestamp,
});
export type ChatDeletionRequested = typeof ChatDeletionRequested.Type;

export const ChatDeleted = Schema.Struct({
  kind: Schema.Literal("deleted"),
  threadId: ChatThreadId,
  deletedAt: UtcTimestamp,
});
export type ChatDeleted = typeof ChatDeleted.Type;

const chatThreadEvents = [
  ChatThreadCreated,
  ChatThreadUpdated,
  ChatThreadRewound,
  ChatTurnCreated,
  ChatAttemptUpdated,
  ChatAttemptResponseAppended,
  ChatAttemptToolStepChanged,
  ChatTurnLoopNoticed,
  ChatTurnLoopStopped,
  ChatTurnStallNoticed,
  ChatTurnRouteDecided,
  ChatAttachmentUpdated,
  ChatCitationRecorded,
  ThreadWorkUpdated,
  ThreadFollowUpUpdated,
  ChatDeletionRequested,
  ChatDeleted,
] as const;

export const ChatPublicEvent = Schema.Union([ChatSettingsUpdated, ...chatThreadEvents]);
export type ChatPublicEvent = typeof ChatPublicEvent.Type;

export const ChatCommandResult = Schema.Union([
  Schema.Struct({
    ...ChatSettingsUpdated.fields,
    /** Current host policy, absent on older hosts and never journaled. */
    webSearchReady: Schema.optional(Schema.Boolean),
  }),
  ...chatThreadEvents,
]);
export type ChatCommandResult = typeof ChatCommandResult.Type;

/**
 * A compaction of the thread's session ended. It is journaled on the thread's
 * context ledger, not on the thread, so it is a stream event only and never a
 * command result.
 */
export const ChatCompactionSettled = Schema.Struct({
  kind: Schema.Literal("compaction-settled"),
  threadId: ChatThreadId,
  compaction: ContextCompactionSettledRecord,
});
export type ChatCompactionSettled = typeof ChatCompactionSettled.Type;

export const ChatEventFrame = Schema.Struct({
  threadId: ChatThreadId,
  sequence: GlobalSequence.check(Schema.isGreaterThan(0)),
  /**
   * `compaction-settled` is sent only to subscribers that asked for it,
   * because a client decoding frames strictly would refuse an event it does
   * not know. `attempt-response-appended` is opt-in the same way; subscribers
   * without `appended` receive the attempt as a full `attempt-updated` frame
   * instead. So is `attempt-tool-step`, for subscribers without `toolSteps`.
   */
  event: Schema.Union([ChatPublicEvent, ChatCompactionSettled]),
  /**
   * The body of the reference an `attempt-updated` or
   * `attempt-response-appended` event just appended, so a subscriber can grow
   * the reply it already shows without re-reading the whole thread once per
   * text delta. Sent only to subscribers that asked for it, because a client
   * decoding frames strictly would refuse the field.
   */
  contents: Schema.optional(Schema.Array(ChatContentBody).check(Schema.isMaxLength(1))),
});
export type ChatEventFrame = typeof ChatEventFrame.Type;

export const CHAT_EVENT_NAMES = [
  "chat.settings-updated@1",
  "chat.thread-created@1",
  "chat.thread-updated@1",
  "chat.thread-rewound@1",
  "chat.turn-created@1",
  "chat.attempt-updated@1",
  "chat.attempt-response-appended@1",
  "chat.attempt-tool-step@1",
  "chat.turn-loop-noticed@1",
  "chat.turn-loop-stopped@1",
  "chat.turn-stall-noticed@1",
  "chat.turn-route-decided@1",
  "chat.attachment-updated@1",
  "chat.citation-recorded@1",
  "thread.work-updated@1",
  "thread.follow-up-updated@1",
  "chat.deletion-requested@1",
  "chat.deleted@1",
] as const;

export const decodeChatThreadId = Schema.decodeUnknownSync(ChatThreadId, STRICT_DECODE_OPTIONS);
export const decodeChatSubmissionId = Schema.decodeUnknownSync(
  ChatSubmissionId,
  STRICT_DECODE_OPTIONS,
);
export const decodeChatTurnId = Schema.decodeUnknownSync(ChatTurnId, STRICT_DECODE_OPTIONS);
export const decodeChatRewindId = Schema.decodeUnknownSync(ChatRewindId, STRICT_DECODE_OPTIONS);
export const decodeChatAttemptId = Schema.decodeUnknownSync(ChatAttemptId, STRICT_DECODE_OPTIONS);
export const decodeChatContentId = Schema.decodeUnknownSync(ChatContentId, STRICT_DECODE_OPTIONS);
export const decodeChatAttachmentId = Schema.decodeUnknownSync(
  ChatAttachmentId,
  STRICT_DECODE_OPTIONS,
);
export const decodeChatCitationId = Schema.decodeUnknownSync(ChatCitationId, STRICT_DECODE_OPTIONS);
export const decodeThreadWorkItemId = Schema.decodeUnknownSync(
  ThreadWorkItemId,
  STRICT_DECODE_OPTIONS,
);

export const decodeChatResearchRouting = Schema.decodeUnknownSync(
  ChatResearchRouting,
  STRICT_DECODE_OPTIONS,
);
export const decodeChatAttemptOutcome = Schema.decodeUnknownSync(
  ChatAttemptOutcome,
  STRICT_DECODE_OPTIONS,
);
export const decodeChatContentReference = Schema.decodeUnknownSync(
  ChatContentReference,
  STRICT_DECODE_OPTIONS,
);
export const decodeChatContentBody = Schema.decodeUnknownSync(
  ChatContentBody,
  STRICT_DECODE_OPTIONS,
);
export const decodeChatMessagePart = Schema.decodeUnknownSync(
  ChatMessagePart,
  STRICT_DECODE_OPTIONS,
);
export const decodeChatToolPartStatus = Schema.decodeUnknownSync(
  ChatToolPartStatus,
  STRICT_DECODE_OPTIONS,
);
export const decodeChatAttachmentMediaType = Schema.decodeUnknownSync(
  ChatAttachmentMediaType,
  STRICT_DECODE_OPTIONS,
);
export const decodeChatContentRole = Schema.decodeUnknownSync(
  ChatContentRole,
  STRICT_DECODE_OPTIONS,
);
export const decodeChatAttachment = Schema.decodeUnknownSync(ChatAttachment, STRICT_DECODE_OPTIONS);
export const decodeChatCitation = Schema.decodeUnknownSync(ChatCitation, STRICT_DECODE_OPTIONS);
export const decodeChatAttemptQuestion = Schema.decodeUnknownSync(
  ChatAttemptQuestion,
  STRICT_DECODE_OPTIONS,
);
export const decodeChatAttempt = Schema.decodeUnknownSync(ChatAttempt, STRICT_DECODE_OPTIONS);
export const decodeChatTurn = Schema.decodeUnknownSync(ChatTurn, STRICT_DECODE_OPTIONS);
export const decodeChatThread = Schema.decodeUnknownSync(ChatThread, STRICT_DECODE_OPTIONS);
export const decodeChatThreadBranchOrigin = Schema.decodeUnknownSync(
  ChatThreadBranchOrigin,
  STRICT_DECODE_OPTIONS,
);
export const decodeChatThreadView = Schema.decodeUnknownSync(ChatThreadView, STRICT_DECODE_OPTIONS);
export const decodeChatThreadWindow = Schema.decodeUnknownSync(
  ChatThreadWindow,
  STRICT_DECODE_OPTIONS,
);
export const decodeChatThreadWindowRequest = Schema.decodeUnknownSync(
  ChatThreadWindowRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeChatBootstrap = Schema.decodeUnknownSync(ChatBootstrap, STRICT_DECODE_OPTIONS);
export const decodeChatTranscriptSearchMatchRange = Schema.decodeUnknownSync(
  ChatTranscriptSearchMatchRange,
  STRICT_DECODE_OPTIONS,
);
export const decodeChatTranscriptSearchHit = Schema.decodeUnknownSync(
  ChatTranscriptSearchHit,
  STRICT_DECODE_OPTIONS,
);
export const decodeChatTranscriptSearch = Schema.decodeUnknownSync(
  ChatTranscriptSearch,
  STRICT_DECODE_OPTIONS,
);
export const decodeChatNavigationThread = Schema.decodeUnknownSync(
  ChatNavigationThread,
  STRICT_DECODE_OPTIONS,
);
export const decodeChatNavigation = Schema.decodeUnknownSync(ChatNavigation, STRICT_DECODE_OPTIONS);
export const decodeChatArchivedThreads = Schema.decodeUnknownSync(
  ChatArchivedThreads,
  STRICT_DECODE_OPTIONS,
);
export const decodeChatSettings = Schema.decodeUnknownSync(ChatSettings, STRICT_DECODE_OPTIONS);
export const decodeChatCommand = Schema.decodeUnknownSync(ChatCommand, STRICT_DECODE_OPTIONS);
export const decodeChatFailure = Schema.decodeUnknownSync(ChatFailure, STRICT_DECODE_OPTIONS);
export const decodeChatPublicEvent = Schema.decodeUnknownSync(
  ChatPublicEvent,
  STRICT_DECODE_OPTIONS,
);
export const decodeChatCommandResult = Schema.decodeUnknownSync(
  ChatCommandResult,
  STRICT_DECODE_OPTIONS,
);
export const decodeChatEventFrame = Schema.decodeUnknownSync(ChatEventFrame, STRICT_DECODE_OPTIONS);

export const decodeChatSettingsUpdated = Schema.decodeUnknownSync(
  ChatSettingsUpdated,
  STRICT_DECODE_OPTIONS,
);
export const decodeChatThreadCreated = Schema.decodeUnknownSync(
  ChatThreadCreated,
  STRICT_DECODE_OPTIONS,
);
export const decodeChatThreadUpdated = Schema.decodeUnknownSync(
  ChatThreadUpdated,
  STRICT_DECODE_OPTIONS,
);
export const decodeChatTurnCreated = Schema.decodeUnknownSync(
  ChatTurnCreated,
  STRICT_DECODE_OPTIONS,
);
export const decodeChatThreadRewound = Schema.decodeUnknownSync(
  ChatThreadRewound,
  STRICT_DECODE_OPTIONS,
);
export const decodeChatAttemptUpdated = Schema.decodeUnknownSync(
  ChatAttemptUpdated,
  STRICT_DECODE_OPTIONS,
);
export const decodeChatAttemptToolStepChanged = Schema.decodeUnknownSync(
  ChatAttemptToolStepChanged,
  STRICT_DECODE_OPTIONS,
);
export const decodeChatTurnLoopNoticed = Schema.decodeUnknownSync(
  ChatTurnLoopNoticed,
  STRICT_DECODE_OPTIONS,
);
export const decodeChatTurnLoopStopped = Schema.decodeUnknownSync(
  ChatTurnLoopStopped,
  STRICT_DECODE_OPTIONS,
);
export const decodeChatTurnStallNoticed = Schema.decodeUnknownSync(
  ChatTurnStallNoticed,
  STRICT_DECODE_OPTIONS,
);
export const decodeChatAttemptResponseAppended = Schema.decodeUnknownSync(
  ChatAttemptResponseAppended,
  STRICT_DECODE_OPTIONS,
);
export const decodeChatTurnRouteDecision = Schema.decodeUnknownSync(
  ChatTurnRouteDecision,
  STRICT_DECODE_OPTIONS,
);
export const decodeChatTurnRouteDecided = Schema.decodeUnknownSync(
  ChatTurnRouteDecided,
  STRICT_DECODE_OPTIONS,
);
export const decodeChatAttachmentUpdated = Schema.decodeUnknownSync(
  ChatAttachmentUpdated,
  STRICT_DECODE_OPTIONS,
);
export const decodeChatCitationRecorded = Schema.decodeUnknownSync(
  ChatCitationRecorded,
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
export const decodeChatDeletionRequested = Schema.decodeUnknownSync(
  ChatDeletionRequested,
  STRICT_DECODE_OPTIONS,
);
export const decodeChatDeleted = Schema.decodeUnknownSync(ChatDeleted, STRICT_DECODE_OPTIONS);

/**
 * Request to open a file path cited in a Chat reply. Chat has no bound folder,
 * so the host resolves only absolute or `~/` paths read-only for the host's
 * own person when Strict is off and the file is not protected.
 */
export const ChatCitedFileRequest = Schema.Struct({
  threadId: ChatThreadId,
  path: Schema.String.check(
    Schema.isMinLength(1),
    Schema.isMaxLength(MAX_CODE_CITED_FILE_PATH_LENGTH),
    Schema.makeFilter((value) => !value.includes("\u0000") && value.trim().length > 0),
  ),
});
export type ChatCitedFileRequest = typeof ChatCitedFileRequest.Type;

export const ChatCitedFileResult = Schema.Union([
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
export type ChatCitedFileResult = typeof ChatCitedFileResult.Type;

export const ChatCitedFileResultEnvelope = Schema.Struct({
  kind: Schema.Literal("chat-cited-file-result"),
  result: ChatCitedFileResult,
});
export type ChatCitedFileResultEnvelope = typeof ChatCitedFileResultEnvelope.Type;

export const decodeChatCitedFileRequest = Schema.decodeUnknownSync(
  ChatCitedFileRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeChatCitedFileResultEnvelope = Schema.decodeUnknownSync(
  ChatCitedFileResultEnvelope,
  STRICT_DECODE_OPTIONS,
);
