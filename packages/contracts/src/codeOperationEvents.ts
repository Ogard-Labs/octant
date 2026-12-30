// The Code operation event union, its frames and their decoders. Only a
// running operation's stream and the host read these, so they live apart
// from `codeOperations.ts`, which the renderer loads at startup.
import { ApprovalAnswerOffers } from "./approvalAnswers";
import { ThreadId } from "./threadId";
import {
  CodeApprovalId,
  CheckoutAttachmentId,
  CheckoutAttachmentReference,
  CodeCheckoutId,
  CodeRelativePath,
  CodeTerminalId,
  MAX_CHECKOUT_TURN_ATTACHMENTS,
} from "./checkoutThreads";
import {
  AccountMoveNativeSessionHandoff,
  CodeApprovalSummaryText,
  CodeCheckpoint,
  CodeEvidenceReference,
  CodeForkMergeBack,
  CodeNativeSessionId,
  CodeOperationFailure,
  CodeOperationId,
  CodeOperationResult,
  CodeQuestionOptionText,
  CodeQuestionPromptText,
  CodeReviewFindingReferences,
  CheckoutTurnChangedFiles,
  CheckoutTurnReviewPreview,
  ForkNativeSessionHandoff,
  ForkTextHandoff,
  MAX_CODE_OPERATION_SUMMARY_BYTES,
  MAX_CODE_OPERATION_TEXT_BYTES,
  MAX_CODE_QUESTION_OPTIONS,
  ProviderRequestId,
  ProviderSwitchHandoff,
  RewindNativeSessionHandoff,
  boundedNonEmptyText,
  boundedText,
} from "./codeOperations";
import { UsageCost } from "./context";
import { ConversationInputReceipt } from "./conversationInputs";
import { UtcTimestamp } from "./events";
import { ExtensionSelection } from "./extensions";
import { HarnessRetryEventFields } from "./harnessRetry";
import { personDecides } from "./hostAnswer";
import { OwnerUnlockPrincipal } from "./hubAndSpokes";
import { DescribedImageName, ImageDescribedBy } from "./imageDescription";
import { MessageSender, ThreadSentMessageReceipts } from "./messageSender";
import {
  ProviderChildActivityEvent,
  ProviderContextBreakdown,
  ProviderExecutionPolicy,
  ProviderInstanceId,
  ProviderModelId,
  ProviderNativeAnchor,
  ProviderResumeCursor,
  ProviderSessionId,
} from "./providers";
import { Questionnaire } from "./questionnaire";
import { GuidString, PositiveInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { ReviewDecision, ToolOutsideContentMark } from "./shield";
import { ThreadDeliveryMark } from "./sideTasks";
import { StrictKeptProtections } from "./strictNotice";
import { ThreadMentionIds } from "./threadMentionIdentity";
import { ThreadRoutineReceipt } from "./threadRoutineReceipt";
import { MAX_THREAD_TASKS_PER_TURN } from "./threadTasks";
import { ThreadCallTiming } from "./threadToolStepList";
import {
  ThreadCanvasPreviewReceipt,
  ThreadConnectorAppReceipt,
  ThreadForgeReferences,
  ThreadPublishedPage,
} from "./threadToolSteps";
import { TrackerMentions } from "./trackerMention";
import { TurnLoopNoticeCount, TurnLoopNoticeToolName } from "./turnLoopNotice";
import { Effect, Schema } from "effect";

const OperationStateEvent = Schema.Struct({
  kind: Schema.Literal("operation-state"),
  state: Schema.Literals(["running", "waiting", "completed", "interrupted", "failed"]),
  failure: Schema.optional(CodeOperationFailure),
  /**
   * On the provider's own completion: where the turn ends in the runtime's
   * session, which a native fork or rewind cuts at. Absent on every other
   * state, and on turns journaled before Octant recorded it.
   */
  nativeAnchor: Schema.optional(ProviderNativeAnchor),
});

/**
 * Where a turn of a coordinator or its worker came from, kept only when that
 * lets it act across the Projects a person joined for the coordinator: a local
 * window, the host's own wake for that work, or the paired device named here,
 * which must still be paired at Full. Absent, the turn does not hold the scope,
 * so a host that runs it again or releases it later gives it nothing more.
 */
export const CoordinatorScopeOrigin = Schema.Struct({ deviceId: Schema.optional(GuidString) });
export type CoordinatorScopeOrigin = typeof CoordinatorScopeOrigin.Type;

const ConversationTurnStartedEvent = Schema.Struct({
  toolCatalogHandoff: Schema.optional(Schema.Boolean),
  freshContext: Schema.optional(Schema.Boolean),
  kind: Schema.Literal("conversation-turn-started"),
  /** Never recover a one-time message from an interrupted move as a new provider launch. */
  moveContinuation: Schema.optional(Schema.Literal(true)),
  providerInstanceId: ProviderInstanceId,
  modelId: ProviderModelId,
  sessionId: ProviderSessionId,
  prompt: CodeEvidenceReference,
  /** The host's actual checkout binding; legacy turns did not record it. */
  checkoutId: Schema.optional(CodeCheckoutId),
  reviewFindingReferences: Schema.optional(CodeReviewFindingReferences),
  /** The threads this turn's message mentioned; absent when it mentioned none. */
  threadMentionIds: Schema.optional(ThreadMentionIds),
  /** The pull requests and issues this turn's message mentioned; absent when it mentioned none. */
  trackerMentions: Schema.optional(TrackerMentions),
  extensionSelections: Schema.optional(
    Schema.Array(ExtensionSelection).check(Schema.isMaxLength(32)),
  ),
  /** Images sent with this turn. Absent when the turn attached none. */
  attachments: Schema.optional(
    Schema.Array(CheckoutAttachmentReference).check(
      Schema.isMaxLength(MAX_CHECKOUT_TURN_ATTACHMENTS),
    ),
  ),
  /**
   * The attached images Sees images described because the thread's model
   * cannot read images, each with the model that described it and where the
   * description is kept. The model gets the description; the image stays
   * attached for the record. A restart sends the same descriptions again.
   */
  describedImages: Schema.optional(
    Schema.Array(
      Schema.Struct({
        attachmentId: CheckoutAttachmentId,
        name: DescribedImageName,
        describedBy: ImageDescribedBy,
        description: CodeEvidenceReference,
      }),
    ).check(Schema.isMinLength(1), Schema.isMaxLength(MAX_CHECKOUT_TURN_ATTACHMENTS)),
  ),
  /**
   * The checkout as it stood just before the provider was asked, so the user
   * can put the files back the way they were at any message. Absent when the
   * checkout could not be read, and on turns journaled before checkpoints
   * existed.
   */
  checkpoint: Schema.optional(CodeCheckpoint),
  /**
   * The posture this turn actually ran under, after the host clamped any
   * requested intent to the thread's grant. Absent on turns journaled before
   * the host recorded it.
   */
  executionPolicy: Schema.optional(ProviderExecutionPolicy),
  /**
   * Whether this turn ran with Auto, recorded only when the turn was held
   * apart from its thread (a level chosen for one message, a routine's own
   * level or Auto, or a continuation of such a turn). Absent when it
   * followed its thread.
   */
  autoApprove: Schema.optional(Schema.Boolean),
  /**
   * Set only on a turn the host started to deliver owed reports — a finished
   * subagent run's result or a side task's report — journaled with the
   * turn's start so replay keeps the mark and a re-delivered report can
   * never mint a second turn.
   */
  delivery: Schema.optional(ThreadDeliveryMark),
  /** Who sent the message, as the host knew it at the start; the person when absent. */
  sender: Schema.optional(MessageSender),
  coordinatorScopeOrigin: Schema.optional(CoordinatorScopeOrigin),
});

const ContentEvent = Schema.Struct({
  kind: Schema.Literal("provider-content"),
  channel: Schema.Literals(["reasoning", "message"]),
  content: CodeEvidenceReference,
});

const TerminalOutputEvent = Schema.Struct({
  kind: Schema.Literal("terminal-output"),
  terminalId: CodeTerminalId,
  content: CodeEvidenceReference,
  replace: Schema.Boolean.pipe(Schema.withDecodingDefaultType(Effect.succeed(false))),
});

const TerminalStateChangedEvent = Schema.Struct({
  kind: Schema.Literal("terminal-state-changed"),
  terminalId: CodeTerminalId,
  state: Schema.Literals(["running", "exited", "interrupted"]),
  exitCode: Schema.optional(Schema.NullOr(Schema.Int)),
});

const ToolEvent = Schema.Struct({
  kind: Schema.Literal("tool-activity"),
  toolCallId: ProviderRequestId,
  toolName: boundedNonEmptyText(255),
  state: Schema.Literals(["started", "running", "completed", "failed"]),
  summary: Schema.optional(boundedNonEmptyText(MAX_CODE_OPERATION_SUMMARY_BYTES)),
  /**
   * What the call was asked to do, as the runtime's start named it: one
   * redacted, bounded line (a command, a checkout-relative path). It is kept
   * apart from `summary`, which is progress or result text ("Tool is
   * running."), so an approval can show the call it gates. On the start, or
   * on the progress that named a streamed start's call once its input
   * arrived; absent when the runtime named none and in journals written
   * before it.
   */
  argument: Schema.optional(boundedNonEmptyText(MAX_CODE_OPERATION_SUMMARY_BYTES)),
  /** A page the call published outside this host; the transcript links to it. */
  published: Schema.optional(ThreadPublishedPage),
  /** The pull requests and issues the call wrote to; they link the thread. */
  forgeReferences: Schema.optional(ThreadForgeReferences),
  /** The call's result brought outside content into the thread; the row carries the mark. */
  outsideContent: Schema.optional(ToolOutsideContentMark),
  /** The routine the call set up; the transcript shows what was created. */
  routine: Schema.optional(ThreadRoutineReceipt),
  /** The messages the call sent to other threads, and what became of each. */
  sentMessages: Schema.optional(ThreadSentMessageReceipts),
  /** The Canvas version the call previewed; the row draws that version. */
  canvasPreview: Schema.optional(ThreadCanvasPreviewReceipt),
  /** The connector app the call's tool named; the row draws it under the call. */
  connectorApp: Schema.optional(ThreadConnectorAppReceipt),
  /** Present only on a terminal state of a call whose bounds were trusted. */
  timing: Schema.optional(ThreadCallTiming),
});

const OwnerApprovalSettledEvent = Schema.Struct({
  kind: Schema.Literal("owner-approval-settled"),
  approvalId: CodeApprovalId,
  outcome: Schema.Literals(["approved", "denied", "uncertain"]),
  actingPrincipal: OwnerUnlockPrincipal,
});

/**
 * A person's answer to one approval reached the provider or the tool that
 * asked. Without it a re-read of the turn's stream (a reopened thread, another
 * window) offered every ask again, and an Approve on one already answered was
 * refused because nothing was waiting for it any more.
 */
const ApprovalAnsweredEvent = Schema.Struct({
  kind: Schema.Literal("approval-answered"),
  approvalId: CodeApprovalId,
  decision: Schema.Literals(["approved", "denied"]),
  /**
   * On an approved `level-change`: whether the new level applied inside the
   * running turn (`in-place`, entering Plan on a provider that can hold its
   * session to it) or from the next turn, the asking turn ending
   * (`next-turn`). Absent on every other answer and in older journals.
   */
  levelChangeApplied: Schema.optional(Schema.Literals(["in-place", "next-turn"])),
  /** The allow was kept for the provider session. Absent on a one-call allow. */
  kept: Schema.optional(Schema.Literal("session")),
});

const ApprovalEvent = Schema.Struct({
  kind: Schema.Literal("approval-requested"),
  approvalId: CodeApprovalId,
  action: Schema.Literals([
    "file-mutation",
    "terminal",
    "test",
    "git-stage",
    "git-commit",
    "git-push",
    "pull-request-create",
    "provider-tool",
    "level-change",
  ]),
  summary: CodeApprovalSummaryText,
  /**
   * The provider's own identity for the call this ask gates, when the runtime
   * supplied one. It ties the person's wait to that call alone; absent when
   * the runtime gave none, so no wait is ever attributed by adjacency.
   */
  toolCallId: Schema.optional(ProviderRequestId),
  /**
   * With `level-change`: the level the agent asks the thread to move to, and
   * the plan it asks the person to approve when it asks to leave Plan. An
   * approval changes the thread's level, inside the running turn or from its
   * next turn (see `approval-answered`). Absent on every other approval.
   */
  levelChange: Schema.optional(
    Schema.Struct({
      to: ProviderExecutionPolicy,
      plan: Schema.optional(CodeEvidenceReference),
    }),
  ),
  /**
   * The ask may be answered with "Remember for this Project" as well as for
   * this once: an agent's file sent into a disposable desktop on this
   * machine. Absent on every other approval.
   */
  canRememberForProject: Schema.optional(Schema.Literal(true)),
  /**
   * What a provider runtime's tool-call ask can be answered with beyond Deny
   * and Approve. Set only on such an ask, and sent only to a reader that asks
   * for it (`APPROVAL_ANSWERS_READ`): an older client refuses an ask holding
   * a field it does not know.
   */
  answers: Schema.optional(ApprovalAnswerOffers),
  /**
   * Legacy mark from approvals for physical-device and distribution effects,
   * which no longer exist. Nothing sets or reads it now. It stays in the schema
   * because the event schema is strict and an older journal may hold it, and a
   * decode failure would quarantine that thread on replay.
   */
  localPersonOnly: Schema.optional(Schema.Literal(true)),
}).annotate(personDecides);

/**
 * A reviewer answered one approval: what the call was and its decision.
 * Octant Shield's allow or deny settles the call without asking anyone, and
 * its ask is followed by the ordinary `approval-requested` for the person. The
 * provider's own reviewer reports only allow or deny, after the fact. Each is
 * journaled under its own name, never as the other's or the person's.
 */
const ApprovalReviewedEvent = Schema.Struct({
  kind: Schema.Literal("approval-reviewed"),
  summary: CodeApprovalSummaryText,
  decision: ReviewDecision,
});

const QuestionEvent = Schema.Struct({
  kind: Schema.Literal("input-requested"),
  questionnaire: Schema.optional(Questionnaire),
  requestId: ProviderRequestId,
  prompt: CodeQuestionPromptText,
  options: Schema.Array(CodeQuestionOptionText).check(
    Schema.makeFilter((options) => options.length <= MAX_CODE_QUESTION_OPTIONS),
  ),
  /**
   * The provider asks for a secret: the person answers in a masked field,
   * through `answer-provider-input`'s `secretAnswer`, and only the fact that
   * it was answered is recorded.
   */
  secret: Schema.optional(Schema.Literal(true)),
  /**
   * Octant's own harness asked this, not the provider. Its questionnaire is
   * drawn from the harness session read, which also withdraws it when
   * another window answers, so a thread does not draw it from this event.
   */
  harness: Schema.optional(Schema.Literal(true)),
}).annotate(personDecides);

/**
 * A provider's question, or an approval its own answer row never settled,
 * stopped waiting. Without it nothing in the journal said a Code question was
 * settled, nor an approval the turn left open, so an outside client told of
 * the ask never heard it end. `requestId` is the question's request id or the
 * approval's id. `answered`: the answer reached the provider (questions only;
 * an approval's answer is `approval-answered`). `unanswered`: the turn ended,
 * or the ask was withdrawn, with no answer. `undelivered`: the person answered
 * but the answer could not be sent, and the ask cannot be answered again.
 * `interrupted`: the turn was interrupted, or a restart ended it. It carries
 * no answer text.
 */
const InputSettledEvent = Schema.Struct({
  kind: Schema.Literal("input-settled"),
  ask: Schema.Literals(["question", "approval"]),
  requestId: ProviderRequestId,
  resolution: Schema.Literals(["answered", "unanswered", "undelivered", "interrupted"]),
});

/**
 * Journaled once, just before a turn's terminal state, on every settled
 * outcome: a turn that failed or was interrupted may still have changed files,
 * and leaving that out would tell a person the checkout is untouched.
 */
const ConversationTurnChangedFilesEvent = Schema.Struct({
  kind: Schema.Literal("conversation-turn-changed-files"),
  changedFiles: CheckoutTurnChangedFiles,
});

const ConversationTurnReviewPreviewEvent = Schema.Struct({
  kind: Schema.Literal("conversation-turn-review-preview"),
  preview: CheckoutTurnReviewPreview,
});

const FileChangeEvent = Schema.Struct({
  kind: Schema.Literal("file-change"),
  path: CodeRelativePath,
  change: Schema.Literals(["created", "modified", "deleted"]),
  reconciled: Schema.Boolean,
});

const DiffEvent = Schema.Struct({
  kind: Schema.Literal("diff"),
  content: CodeEvidenceReference,
  reconciled: Schema.Boolean,
});

const TaskProgressEvent = Schema.Struct({
  kind: Schema.Literal("task-progress"),
  taskId: boundedNonEmptyText(255),
  state: Schema.Literals(["pending", "running", "waiting", "completed", "failed"]),
  summary: boundedNonEmptyText(MAX_CODE_OPERATION_SUMMARY_BYTES),
  /** The provider's wording while the task runs; absent in journals written before it existed. */
  runningSummary: Schema.optional(boundedNonEmptyText(MAX_CODE_OPERATION_SUMMARY_BYTES)),
});

/**
 * The provider restated its plan: the turn's tasks are now exactly these ids,
 * in this order. Journals written before it existed carry only
 * `task-progress`, and replay them as before.
 */
const TaskListEvent = Schema.Struct({
  kind: Schema.Literal("task-list"),
  taskIds: Schema.Array(boundedNonEmptyText(255)).check(
    Schema.isMaxLength(MAX_THREAD_TASKS_PER_TURN),
  ),
});

const UsageEvent = Schema.Struct({
  kind: Schema.Literal("usage"),
  inputTokens: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  outputTokens: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  /** Absent means the provider did not report cache usage. */
  cacheReadInputTokens: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  cacheWriteInputTokens: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  /** Absent means the provider did not report reasoning tokens, never that it spent none. */
  reasoningTokens: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),

  /**
   * What the provider says this turn cost, in US dollars. Absent whenever the
   * provider reports no cost: the host never derives one from a price list of
   * its own.
   */
  costUsd: Schema.optional(
    Schema.Number.check(Schema.isGreaterThanOrEqualTo(0), Schema.isFinite()),
  ),
  /**
   * The usage ledger's price for this turn, fixed when the report is
   * journaled: the provider's figure, or a standard-rate estimate for a model
   * the host's table prices. A ledger rebuild reads it rather than pricing
   * the turn again, so a later revision of the table never re-prices history.
   * Absent means unpriced, including every report journaled before checkout turns
   * were priced; a money ceiling refuses on it rather than counting it free.
   */
  cost: Schema.optional(UsageCost),
  /**
   * The model's context window and how much of it the last request occupied,
   * when the provider reports them alongside usage. A runtime the host does
   * not plan a context for (a CLI it drives) has no other account of the
   * window, so this is what its meter shows.
   */
  contextWindow: Schema.optional(PositiveInt),
  contextTokens: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  /**
   * Where the runtime compacts the conversation by itself, in tokens of the
   * window the last request filled. Present only when the runtime said
   * compaction is on and will fire at that point; absent means the runtime
   * said nothing, said it is off, or the host could not read the unit, and
   * no reader may infer a figure from the model's window.
   */
  autoCompactThreshold: Schema.optional(PositiveInt),
  /**
   * What the window held after this report: the runtime's own categories, or
   * the parts Octant counted when it reported none. Absent means neither.
   */
  contextBreakdown: Schema.optional(ProviderContextBreakdown),
});

/**
 * How much of a provider usage window this account has spent, as the provider
 * reported it during the turn. Recording it lets a thread show the window
 * closing in before a turn fails against it.
 */
const ProviderLimitEvent = Schema.Struct({
  kind: Schema.Literal("provider-limit"),
  window: boundedNonEmptyText(64),
  status: Schema.Literals(["allowed", "warning", "exhausted"]),
  utilization: Schema.optional(Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 1 }))),
  resetsAt: Schema.optional(UtcTimestamp),
});

const ChildActivityEvent = Schema.Struct({
  observation: Schema.optional(ProviderChildActivityEvent),
  kind: Schema.Literal("child-activity"),
  childId: boundedNonEmptyText(255),
  state: Schema.Literals(["starting", "running", "waiting", "completed", "failed"]),
  summary: boundedNonEmptyText(MAX_CODE_OPERATION_SUMMARY_BYTES),
});

const ProviderRetryEvent = Schema.Struct(HarnessRetryEventFields)

  .check(Schema.makeFilter((event) => event.attempt <= event.maxAttempts));

/**
 * The runtime started a turn by itself inside this one: background work the
 * turn started finished or reported, and the runtime woke the model to act on
 * it. What follows in the operation is the runtime's turn, not the person's;
 * it ran under the same gate and level. Absent from every turn journaled
 * before Octant held such turns.
 */
const RuntimeTurnStartedEvent = Schema.Struct({
  kind: Schema.Literal("runtime-turn-started"),
  trigger: Schema.Literals(["background-task", "person-message"]),
});

const ResultEvent = Schema.Struct({
  kind: Schema.Literal("operation-result"),
  result: CodeOperationResult,
});

/**
 * The person started this thread from a provider session begun outside
 * Octant, on the same account and folder. Journaled ahead of the
 * `provider-session-ready` that records its resume cursor, in an operation
 * of its own that holds no turn. Only the runtime's own session id is kept
 * here, never its title; the session's earlier conversation is journaled in
 * the same unit as a `native-session.history-imported@1` record of its own.
 * Absent from every thread journaled before adoption existed.
 */
const NativeSessionAdoptedEvent = Schema.Struct({
  kind: Schema.Literal("native-session-adopted"),
  nativeSessionId: CodeNativeSessionId,
  providerInstanceId: ProviderInstanceId,
});

/**
 * Someone asked to stop this turn, journaled at the request so a later
 * `interrupted` reads as a cancellation rather than a cut-off. Its envelope's
 * actor says who: the person, or the host for an agent. Only an authorized
 * `cancel-provider-turn`/`force-stop-provider-turn` writes it — restart
 * reconciliation and runtime cleanup never do.
 */
const ConversationTurnStopRequestedEvent = Schema.Struct({
  kind: Schema.Literal("conversation-turn-stop-requested"),
});

/**
 * The turn called the same tool with the same canonical input repeatedly in a
 * row outside Strict. The turn is not stopped; the thread shows one quiet line
 * with a Stop button.
 */
const TurnLoopNoticedEvent = Schema.Struct({
  kind: Schema.Literal("turn-loop-noticed"),
  toolName: TurnLoopNoticeToolName,
  count: TurnLoopNoticeCount,
});

/**
 * The turn called the same tool with the same canonical input repeatedly in a
 * row under Strict and was stopped by Octant.
 */
const TurnLoopStoppedEvent = Schema.Struct({
  kind: Schema.Literal("turn-loop-stopped"),
  toolName: TurnLoopNoticeToolName,
  count: TurnLoopNoticeCount,
});

/**
 * The turn stayed silent past the stalled-turn limit outside Strict. The turn
 * is not stopped; the thread shows one quiet line with a Stop button.
 */
const TurnStallNoticedEvent = Schema.Struct({
  kind: Schema.Literal("turn-stall-noticed"),
  idleMs: PositiveInt,
});

const ProviderSessionReadyEvent = Schema.Struct({
  kind: Schema.Literal("provider-session-ready"),
  sessionId: ProviderSessionId,
  providerInstanceId: ProviderInstanceId,
  modelId: ProviderModelId,
  checkoutId: CodeCheckoutId,
  resumeCursor: Schema.optional(ProviderResumeCursor),
  /** A repository grant scoped this session to one turn. Only text may carry forward. */
  agentRepositoryRevision: Schema.optional(PositiveInt),
  /**
   * What Strict kept for this launch, as the host decided it when the session
   * started. Absent when the launch was not Strict, and on every launch
   * journaled before the host recorded it.
   */
  strictKept: Schema.optional(StrictKeptProtections),
});

/**
 * A turn moved the thread to a provider that cannot take up the previous
 * provider's session, so it starts a new session with a bounded, attributed
 * text handoff of the thread's own earlier conversation. Journaled on the
 * turn's operation before the provider is sent anything, so the handoff a
 * turn ran with is never re-chosen: a recovered start reads this record back.
 * The two `false` fields are fixed: Octant never carries a provider's native
 * session or hidden reasoning across providers, and says so in the record.
 */
const ProviderSwitchHandoffAttachedEvent = Schema.Struct({
  ...ProviderSwitchHandoff.fields,
  kind: Schema.Literal("context-handoff-attached"),
  previousSessionId: ProviderSessionId,
  providerInstanceId: ProviderInstanceId,
  modelId: ProviderModelId,
  /** The handed-over context blocks, as JSON, in the content store. */
  content: CodeEvidenceReference,
  nativeSessionTransferred: Schema.Literal(false),
  hiddenReasoningTransferred: Schema.Literal(false),
  inputReceipt: Schema.optional(ConversationInputReceipt),
});

/**
 * A fork's first turn started a new session with the source's conversation
 * through the fork point as text. Journaled like a provider switch's handoff,
 * before the prompt is sent, and read back by a recovered start.
 */
const ForkTextHandoffAttachedEvent = Schema.Struct({
  ...ForkTextHandoff.fields,
  kind: Schema.Literal("context-handoff-attached"),
  providerInstanceId: ProviderInstanceId,
  modelId: ProviderModelId,
  content: CodeEvidenceReference,
  nativeSessionTransferred: Schema.Literal(false),
  hiddenReasoningTransferred: Schema.Literal(false),
  inputReceipt: Schema.optional(ConversationInputReceipt),
});

/**
 * A fork's first turn started from a copy of the source's own provider session
 * through the fork point. No text was handed over, so there is no content.
 */
const ForkNativeSessionHandoffAttachedEvent = Schema.Struct({
  ...ForkNativeSessionHandoff.fields,
  kind: Schema.Literal("context-handoff-attached"),
  providerInstanceId: ProviderInstanceId,
  modelId: ProviderModelId,
  nativeSessionTransferred: Schema.Literal(true),
});

/**
 * A person merged a fork's conversation back into the thread it was forked
 * from. Journaled on that source thread, under an operation of its own, before
 * anything is sent: the source's next turn carries it, and records that with
 * `fork-context-delivered`. The handed-over text stays in the content store.
 */
const ForkContextMergedEvent = Schema.Struct({
  ...CodeForkMergeBack.fields,
  kind: Schema.Literal("fork-context-merged"),
  content: CodeEvidenceReference,
  nativeSessionTransferred: Schema.Literal(false),
  hiddenReasoningTransferred: Schema.Literal(false),
  inputReceipt: Schema.optional(ConversationInputReceipt),
});

/**
 * The source turn that carried a merged fork's conversation, journaled on that
 * turn's operation before the prompt is sent. A recovered start reads these
 * back rather than choosing pending merges again.
 */
const ForkContextDeliveredEvent = Schema.Struct({
  ...CodeForkMergeBack.fields,
  kind: Schema.Literal("fork-context-delivered"),
  mergeOperationId: CodeOperationId,
});

/** A rewind's first turn resumed the thread's own session cut back at the last kept turn. */
const RewindNativeSessionHandoffAttachedEvent = Schema.Struct({
  ...RewindNativeSessionHandoff.fields,
  kind: Schema.Literal("context-handoff-attached"),
  providerInstanceId: ProviderInstanceId,
  modelId: ProviderModelId,
  nativeSessionTransferred: Schema.Literal(true),
});

/** A moved thread's first turn resumed its own session copied into the new account. */
const AccountMoveNativeSessionHandoffAttachedEvent = Schema.Struct({
  ...AccountMoveNativeSessionHandoff.fields,
  kind: Schema.Literal("context-handoff-attached"),
  providerInstanceId: ProviderInstanceId,
  modelId: ProviderModelId,
  nativeSessionTransferred: Schema.Literal(true),
});

const ContextHandoffAttachedEvent = Schema.Union([
  ProviderSwitchHandoffAttachedEvent,
  ForkTextHandoffAttachedEvent,
  ForkNativeSessionHandoffAttachedEvent,
  RewindNativeSessionHandoffAttachedEvent,
  AccountMoveNativeSessionHandoffAttachedEvent,
]);

/**
 * One operation's cumulative reasoning total, journaled when a span closes —
 * at the next non-reasoning event or the terminal. Replayed by assignment:
 * each event carries the latest whole-millisecond total, not a delta, so a
 * repeated or re-read frame never double-counts.
 */
const ReasoningTimeEvent = Schema.Struct({
  kind: Schema.Literal("reasoning-time"),
  reasoningMs: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});

export const CodeOperationEvent = Schema.Union([
  ReasoningTimeEvent,
  ProviderSessionReadyEvent,
  ContextHandoffAttachedEvent,
  ForkContextMergedEvent,
  ForkContextDeliveredEvent,
  ConversationTurnStartedEvent,
  ConversationTurnChangedFilesEvent,
  ConversationTurnReviewPreviewEvent,
  Schema.Struct({
    kind: Schema.Literal("conversation-turn-file-reviewed"),
    path: CodeRelativePath,
  }),
  OperationStateEvent,
  ContentEvent,
  TerminalOutputEvent,
  TerminalStateChangedEvent,
  ToolEvent,
  ApprovalEvent,
  OwnerApprovalSettledEvent,
  ApprovalAnsweredEvent,
  ApprovalReviewedEvent,
  QuestionEvent,
  InputSettledEvent,
  FileChangeEvent,
  DiffEvent,
  TaskProgressEvent,
  TaskListEvent,
  UsageEvent,
  ProviderLimitEvent,
  ChildActivityEvent,
  ProviderRetryEvent,
  RuntimeTurnStartedEvent,
  NativeSessionAdoptedEvent,
  ConversationTurnStopRequestedEvent,
  TurnLoopNoticedEvent,
  TurnLoopStoppedEvent,
  TurnStallNoticedEvent,
  ResultEvent,
]);
export type CodeOperationEvent = typeof CodeOperationEvent.Type;

export const CodeOperationEventFrame = Schema.Struct({
  threadId: ThreadId,
  operationId: CodeOperationId,
  cursor: PositiveInt,
  occurredAt: UtcTimestamp,
  event: CodeOperationEvent,
});
export type CodeOperationEventFrame = typeof CodeOperationEventFrame.Type;

/**
 * Authorized operation replay can carry display-ready text beside its durable
 * evidence reference. The journal frame remains reference-only; this wire
 * shape removes one follow-up HTTP read per provider text delta.
 */
export const CodeOperationStreamFrame = Schema.Struct({
  ...CodeOperationEventFrame.fields,
  displayText: Schema.optional(boundedText(MAX_CODE_OPERATION_TEXT_BYTES)),
});
export type CodeOperationStreamFrame = typeof CodeOperationStreamFrame.Type;

export const decodeCodeOperationEvent = Schema.decodeUnknownSync(
  CodeOperationEvent,
  STRICT_DECODE_OPTIONS,
);

export const decodeCodeOperationEventFrame = Schema.decodeUnknownSync(
  CodeOperationEventFrame,
  STRICT_DECODE_OPTIONS,
);

export const decodeCodeOperationStreamFrame = Schema.decodeUnknownSync(
  CodeOperationStreamFrame,
  STRICT_DECODE_OPTIONS,
);
