import { AGENT_STOPPED_REPLY } from "@octant/domain/turn-outcome-words";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { NativePromptPrediction } from "../followUps/nativePromptPrediction";
import { readConnectorAppNotes } from "../persistence/threadConnectorAppNoteStore";
import {
  MAX_QUESTION_OPTIONS,
  NativeHarnessAskUserArguments,
  OCTANT_ASK_USER_TOOL,
  type HarnessQuestionFile,
  type Questionnaire,
  type QuestionnaireResponse,
} from "@octant/contracts";
import { createHash, randomUUID } from "node:crypto";
import {
  prepareQuestionFiles,
  questionToolResult,
  type PreparedQuestionFiles,
} from "../harness/questionFiles";
import { recordShieldWatcherLabels, watchToolResult } from "../providers/appManagedToolTaint";
import type { RecordExternalContentIngestion } from "../context/inheritedExternalContentMark";
import type { StalledTurnScope } from "../providers/turnBudget";
import { validateQuestionnaireAnswer } from "@octant/domain";
import { recordProviderChildObservation } from "@octant/provider-sdk/child-observations";
import { boundedToolResultJson } from "../providers/toolResultJson";
import type { ThreadToolCallRecorder } from "../threadToolCallRecorder";
import {
  decodeFolderlessAttemptQuestion,
  decodeFolderlessThreadFailure,
  decodeDiagnosticFailureCode,
  decodeHarnessRetryNotice,
  UtcTimestamp,
  type FolderlessAttempt,
  type FolderlessAttemptFailure,
  type FolderlessAttemptOutcome,
  type FolderlessAttemptQuestion,
  type FolderlessCitationId,
  type FolderlessContentReference,
  type FolderlessThreadFailure,
  type HarnessRetryNotice,
  type ThreadWithoutFolder,
  type ProviderAttachmentInput,
  type CapacityReservationId,
  type ContextPlanId,
  type ContextSubjectRef,
  type ProviderFailure,
  type ProviderInstanceId,
  type ProviderNativeSetup,
  type ProviderContextBlock,
  type ProviderResumeCursor,
  type ProviderRuntimeEvent,
  type ProviderServiceLimits,
  type ShieldWatcherLabel,
  type TurnStopReason,
  type TurnUsage,
  type ThreadTaskProgress,
  type TurnLoopNotice,
  type TurnStallNotice,
  DEFAULT_THREAD_TOOL_STEPS_PER_TURN,
  MAX_THREAD_TASKS_PER_TURN,
  restateThreadTaskList,
  upsertThreadTaskProgress,
  type ThreadCallTiming,
  type ThreadToolStep,
} from "@octant/contracts";
import {
  accumulateTurnUsage,
  appendRepeatToolWarning,
  changedThreadToolStep,
  decideTurnStallAction,
  createTurnActivityTiming,
  INITIAL_TURN_LOOP_STATE,
  isNativeHarnessDriverKind,
  markThreadToolStepCanvasPreview,
  markThreadToolStepConnectorApp,
  markThreadToolStepOutsideContent,
  markThreadToolStepSentMessages,
  observeTurnMetrics,
  observeTurnRuntimeEvent,
  placeThreadToolSteps,
  recordThreadAppToolStep,
  recordThreadToolStep,
  startTurnMetrics,
  type ThreadToolSteps,
  type TurnLoopOutcome,
  turnRuntimeEventBudget,
} from "@octant/domain";
import {
  answerFolderlessTurnQuestion,
  transitionFolderlessAttempt,
} from "@octant/domain/folderless-thread-policy";
import type { ProviderDriver, ProviderRuntimeScratch } from "@octant/provider-sdk/driver";
import { Cause, Deferred, Effect, Fiber, Option, Schema, Scope, Stream } from "effect";
import type { ContextHarnessService } from "../context/contextHarnessService";
import { TurnCompactions } from "../context/automaticCompaction";
import {
  NO_RUNTIME_OUTSIDE_CONTENT_MARKS,
  RUNTIME_OUTSIDE_CONTENT_REFUSAL,
  type RuntimeOutsideContentMarking,
} from "../context/runtimeOutsideContentMark";
import { summarizeTurnEnd, type TurnEndSummary } from "../metrics/turnEnd";
import type { LiveTurnTracker } from "../liveTurn/liveTurnRegistry";
import {
  capacityWaitSentence,
  type CapacityTerminalSignal,
  type ProviderCapacityScheduler,
} from "../context/providerCapacityScheduler";
import { decodeSpendCeilingReservationId, type SpendCeilingService } from "../spendCeilingService";
import { usageFromRuntimeEvent } from "../providers/providerContextFacts";
import { providerWebSearchAtSend, type AppManagedToolSet } from "../providers/appManagedToolSet";
import { recordedToolSet, type TurnToolEffects } from "../toolEffects/toolEffectLedger";
import { heldTurnContext } from "../providers/heldTurnContext";
import {
  isTerminalTurnEvent,
  observeCompletedTurn,
  type TurnCompletionObserver,
} from "../providers/providerEventDelivery";
import { makeTurnInterrupt, TurnBoundary } from "../providers/turnBoundary";
import {
  AnsweredRequests,
  countsTowardTurnEventBudget,
  endsHarnessRetryWait,
  DEFAULT_PROVIDER_TOOL_CALL_PAUSE_LIMIT_MS,
  DEFAULT_STALLED_TURN_LIMIT_MS,
  makeEventLoopShare,
  makeIdleTimeout,
  makeStreamedOutputBudget,
  makeTurnTextParagraphs,
  MAX_TURN_STREAMED_OUTPUT_BYTES,
  sanitizeLoopNoticeToolName,
  STREAMED_OUTPUT_BUDGET_CODE,
  STREAMED_OUTPUT_TRUNCATION_MARKER,
} from "../providers/turnBudget";
import type { ResearchRouteDecision, ResearchRouter } from "./research/researchRouter";
import {
  backgroundSummarySpend,
  type RecordBackgroundSummaryUsage,
} from "../context/backgroundSummarySpend";

const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);

// Discrete events only; streaming deltas are exempt (see turnBudget.ts).
// How long one app-managed tool call may run before the turn fails. It is the
// call's own deadline, apart from the stalled-turn limit, which is paused
// while the call runs and may be turned off. Time the call spends waiting for
// a person's approval is not running time: an unanswered approval waits in
// Needs you and never turns into a refusal by timing out.
const APP_MANAGED_TOOL_DEADLINE_MS = 5 * 60_000;
// A question record holds at most this many options, matching the attempt
// contract. Providers are refused above it before they reach a turn; a list
// that still runs longer says in its prompt how many choices are not shown.
const MAX_ATTEMPT_QUESTION_OPTIONS = MAX_QUESTION_OPTIONS;

/** A prompt that says how many choices it could not show, so none goes missing unsaid. */
function withHiddenChoices(prompt: string, hidden: number): string {
  if (hidden <= 0) return prompt;
  const note = ` (${String(hidden)} more choices are not shown; write your answer instead.)`;
  return `${prompt.slice(0, 2_000 - note.length).trimEnd()}${note}`;
}

/**
 * Caps one line of a provider question at the attempt record's bound. The
 * provider already guarantees the text is non-empty; only the length can
 * overflow, and a truncated question still beats an unanswerable one.
 */
/**
 * One tool call's deadline, which stands still while any approval the call
 * asks is open and runs on from where it stood once the last is answered.
 * `expired` completes when the call has run for `limitMs` outside those
 * waits; interrupting it clears its timer.
 */
function toolCallDeadline(limitMs: number) {
  let remainingMs = limitMs;
  let runningSince: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let openWaits = 0;
  let expire: (() => void) | undefined;
  const run = () => {
    if (expire === undefined || openWaits > 0 || timer !== undefined) return;
    runningSince = Date.now();
    timer = setTimeout(expire, remainingMs);
  };
  const pause = () => {
    if (timer === undefined || runningSince === undefined) return;
    clearTimeout(timer);
    timer = undefined;
    remainingMs = Math.max(0, remainingMs - (Date.now() - runningSince));
    runningSince = undefined;
  };
  return {
    expired: Effect.callback<void>((resume) => {
      expire = () => resume(Effect.void);
      run();
      return Effect.sync(() => {
        pause();
        expire = undefined;
      });
    }),
    approvalWaitStarted: () => {
      openWaits += 1;
      pause();
    },
    approvalWaitEnded: () => {
      if (openWaits === 0) return;
      openWaits -= 1;
      run();
    },
  };
}

function boundedQuestionText(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length <= 2_000) return trimmed;
  return trimmed.slice(0, 2_000).trim();
}

/** The harness tool a direct-API provider calls to ask the person a question. */
const HARNESS_ASK_USER_TOOL_NAME = "ask-user";

function mapProviderFailure(failure: ProviderFailure): FolderlessThreadFailure {
  const category =
    failure.category === "interrupted"
      ? "interrupted"
      : failure.category === "rate-limited" || failure.category === "stale-resume"
        ? "waiting"
        : failure.category === "unauthorized" || failure.category === "unauthenticated"
          ? "unauthorized"
          : failure.category === "unsupported" || failure.category === "incompatible"
            ? "unsupported"
            : failure.category === "provider-failed"
              ? "failed"
              : "unavailable";
  return decodeFolderlessThreadFailure({
    category,
    message: failure.message,
    ...(failure.retryAfterMs === undefined ? {} : { retryAfterMs: failure.retryAfterMs }),
  });
}

/**
 * Whether a failure says the provider is out of capacity rather than that the
 * request was wrong: a rate limit, or an overloaded endpoint that named how
 * long to wait. A refused request (400), a rejected credential, or an endpoint
 * that is simply down says nothing about capacity, and backing off on one
 * would hide the real error behind a capacity refusal on the next turn. A
 * spent or billing usage limit is not one either: the attempt parks on it and
 * its own resume or the person's retry decides when to try again.
 */
function isCapacitySignal(failure: ProviderFailure): boolean {
  if (failure.usageLimit !== undefined && failure.usageLimit.kind !== "temporary") return false;
  return (
    failure.category === "rate-limited" ||
    (failure.category === "unavailable" && failure.retryAfterMs !== undefined)
  );
}

function isFolderlessThreadFailure(error: unknown): error is FolderlessThreadFailure {
  return (
    typeof error === "object" &&
    error !== null &&
    "category" in error &&
    typeof (error as FolderlessThreadFailure).message === "string" &&
    [
      "disconnected",
      "failed",
      "interrupted",
      "invalid",
      "stale",
      "unauthorized",
      "unavailable",
      "unsupported",
      "waiting",
    ].includes((error as FolderlessThreadFailure).category)
  );
}

function isProviderFailure(error: unknown): error is ProviderFailure {
  if (typeof error !== "object" || error === null || !("category" in error)) {
    return false;
  }
  const failure = error as ProviderFailure;
  return (
    typeof failure.message === "string" &&
    (failure.category === "incompatible" ||
      failure.category === "invalid-configuration" ||
      failure.category === "protocol" ||
      failure.category === "provider-failed" ||
      failure.category === "rate-limited" ||
      failure.category === "stale-resume" ||
      failure.category === "unauthenticated" ||
      failure.category === "interrupted" ||
      failure.category === "unauthorized" ||
      failure.category === "unavailable" ||
      failure.category === "unsupported")
  );
}

// Chat failures share categories such as unavailable with provider failures.
// A structural check would record a journal error as a provider incident, so
// only a failure that left a provider call is stamped here.
const providerFailureProvenance: unique symbol = Symbol("octant.thread.providerFailure");

function markProviderFailure(failure: ProviderFailure): ProviderFailure {
  const marked: ProviderFailure = { ...failure };
  Object.defineProperty(marked, providerFailureProvenance, { value: true });
  return marked;
}

function hasProviderFailureProvenance(error: unknown): error is ProviderFailure {
  return isProviderFailure(error) && providerFailureProvenance in error;
}

function callProvider<A, R>(
  effect: Effect.Effect<A, ProviderFailure, R>,
): Effect.Effect<A, ProviderFailure, R> {
  return effect.pipe(Effect.mapError(markProviderFailure));
}

export interface FolderlessTurnRunnerOptions {
  readonly capacityScheduler: ProviderCapacityScheduler;
  readonly contextHarness: ContextHarnessService;
  readonly researchRouter: ResearchRouter;
  readonly maxEvents?: number;
  readonly maxStreamedOutputBytes?: number;
  /**
   * The host's stalled-turn limit in milliseconds, `null` when it is Off.
   * Read as each turn starts, so a changed setting applies to the next turn
   * and a running turn keeps the limit it started with.
   */
  readonly stalledTurnLimitMs?: (turn: StalledTurnScope) => number | null;
  /**
   * The longest one provider tool call pauses the stalled-turn clock, in
   * milliseconds, `null` when that bound is Off. Read as each turn starts,
   * like the limit. Absent uses the default bound.
   */
  readonly providerToolCallPauseLimitMs?: () => number | null;
  /**
   * A fixed stalled-turn limit and app-managed tool deadline, for a caller
   * with no host setting to read.
   */
  readonly timeoutMs?: number;
  readonly spendCeiling?: {
    readonly admit: SpendCeilingService["admit"];
    readonly settle: SpendCeilingService["settle"];
    readonly recordBackgroundSummaryUsage?: RecordBackgroundSummaryUsage;
  };
  /**
   * The notes connector apps left for the model in a thread, framed as
   * outside content, read as each turn's prompt is sent.
   */
  readonly connectorAppNotes?: (threadId: string) => ReadonlyArray<ProviderContextBlock>;
}

interface FolderlessQuestionReply {
  readonly answer: string;
  readonly files?: PreparedQuestionFiles;
}

/** Only a live app tool can consume file contents. A restored question can still take text. */
function prepareFolderlessQuestionFiles(
  input: FolderlessTurnRunnerInput,
  question: FolderlessAttemptQuestion,
  response: QuestionnaireResponse,
  attachments: readonly HarnessQuestionFile[],
): PreparedQuestionFiles | undefined {
  if (question.attachmentKinds === undefined || question.secret === true) return undefined;
  const support = input.appManagedTools?.questionFileSupport?.();
  if (support === undefined) return undefined;
  const imageMediaTypes =
    question.imageMediaTypes?.filter((type) => support.imageMediaTypes?.includes(type) !== false) ??
    support.imageMediaTypes;
  const files = prepareQuestionFiles(attachments, {
    threadId: String(input.thread.id),
    requestId: question.requestId,
    response,
    readsImages: () => question.attachmentKinds?.includes("image") === true && support.readsImages,
    ...(imageMediaTypes === undefined ? {} : { imageMediaTypes }),
    uuid: randomUUID,
  });
  if (files === undefined) return undefined;

  // Chat parks directly on its attempt, outside the managed tool executor.
  // Apply the same Watcher before resuming, while the person can still retry.
  const labels = watchToolResult(
    { inputJson: "{}" },
    [response, files.receipts, files.texts],
    undefined,
  );
  if (labels.length > 0) {
    if (
      input.recordExternalContentIngestion === undefined ||
      !recordShieldWatcherLabels({
        record: input.recordExternalContentIngestion,
        threadId: String(input.thread.id),
        uuid: randomUUID,
        labels,
        digest: createHash("sha256").update(JSON.stringify(files.receipts)).digest("hex"),
      })
    )
      return undefined;
  }
  return files;
}

/**
 * One question a live attempt asked and is parked on, keyed by attempt id.
 * The answer command reaches the turn through this channel; the runner is the
 * single writer of the attempt, so it journals the answered question itself.
 */
interface OpenFolderlessQuestion {
  readonly questionnaire?: Questionnaire;
  readonly requestId: string;
  /** The question asks for a secret; only a secret answer reaches it. */
  readonly secret?: true;
  readonly signal?: AbortSignal;
  readonly prepareFiles: (
    response: QuestionnaireResponse,
    files: readonly HarnessQuestionFile[],
  ) => PreparedQuestionFiles | undefined;
  readonly deliver: (reply: FolderlessQuestionReply) => void;
  readonly answered: Promise<FolderlessAttempt>;
}

export interface FolderlessTurnRunnerInput {
  readonly inputsCurrent?: () => boolean;
  readonly thread: ThreadWithoutFolder;
  readonly attempt: FolderlessAttempt;
  readonly prompt: string;
  readonly context?: ReadonlyArray<ProviderContextBlock>;
  readonly scratchRoot: string;
  /** Where the thread's runtime keeps its own scratch. */
  readonly runtimeScratch?: ProviderRuntimeScratch;
  readonly driver: ProviderDriver;
  readonly providerInstanceId: ProviderInstanceId;
  readonly serviceLimits: ProviderServiceLimits;
  readonly contextSubject: ContextSubjectRef;
  readonly contextPlanId: ContextPlanId;
  readonly requestShape: string;
  readonly varianceReserve: number;
  readonly reservationId: CapacityReservationId;
  readonly estimatedTokens: number;
  readonly attachments: ReadonlyArray<ProviderAttachmentInput>;
  /** What the session may load of the provider's own setup; absent keeps it all off. */
  readonly nativeSetup?: ProviderNativeSetup;
  readonly prediction?: NativePromptPrediction | undefined;
  /** Strict for this launch, as the host resolved it; absent is Strict. */
  readonly strict?: boolean;
  readonly researchRoute: ResearchRouteDecision;
  readonly appManagedTools?: AppManagedToolSet;
  readonly recordExternalContentIngestion?: RecordExternalContentIngestion;
  /**
   * The turn's record of tool calls about to take effect: each call the host
   * runs is journaled before it runs and settled after, and the runtime's own
   * tool reports are recorded as they are read. A restart reads it to tell
   * whether the turn it cut off left a call nobody saw finish.
   */
  readonly toolEffects?: TurnToolEffects;
  readonly mode?: "send" | "resume";
  readonly resumeCursor?: ProviderResumeCursor;
  readonly persistAttempt: (
    attempt: FolderlessAttempt,
  ) => Effect.Effect<void, FolderlessThreadFailure>;
  /**
   * Journals one streamed delta as only the reference it appended to the
   * attempt's reply. Journaling the whole attempt per token made the journal
   * quadratic in reply length — a 775-delta reply wrote 42 MB of repeated
   * references — while nothing about the attempt changed but the appended
   * reference and `updatedAt`.
   */
  readonly persistAppendedResponse: (
    attempt: FolderlessAttempt,
    responseRef: FolderlessContentReference,
  ) => Effect.Effect<void, FolderlessThreadFailure>;
  /**
   * Journals one tool event as only the step it changed (none when the list
   * only became truncated). The attempt was journaled whole at every tool
   * event, so the bytes grew with the square of the step limit. Absent, the
   * attempt is journaled whole, as a caller that keeps no step events does.
   */
  readonly persistToolStep?: (
    attempt: FolderlessAttempt,
    step: ThreadToolStep | undefined,
  ) => Effect.Effect<void, FolderlessThreadFailure>;
  /** Journals a repeated-tool loop notice or Strict stop on this attempt. */
  readonly persistLoopNotice?: (
    attempt: FolderlessAttempt,
    notice: TurnLoopNotice,
  ) => Effect.Effect<void, FolderlessThreadFailure>;
  /** Journals a silent-turn stall notice on this attempt outside Strict. */
  readonly persistStallNotice?: (
    attempt: FolderlessAttempt,
    notice: TurnStallNotice,
  ) => Effect.Effect<void, FolderlessThreadFailure>;
  /**
   * How many tool calls the attempt keeps: the person's setting. Chat has no
   * Full access, so there is always a number; absent reads as the default.
   */
  readonly toolStepLimit?: number;
  /**
   * Atomically persists a terminal provider failure and its support anchor.
   * The runner supplies the already-transitioned attempt so the caller never
   * has to commit the failure and diagnostics incident in separate writes.
   */
  readonly persistProviderFailure?: (
    attempt: FolderlessAttempt,
    failure: ProviderFailure,
  ) => Effect.Effect<void, FolderlessThreadFailure>;
  readonly persistResponse: (
    text: string,
  ) => Effect.Effect<FolderlessContentReference, FolderlessThreadFailure>;
  readonly persistCitation?: (
    event: Extract<ProviderRuntimeEvent, { readonly kind: "citation" }>,
    backend: "searxng" | "provider-native",
  ) => Effect.Effect<FolderlessCitationId, FolderlessThreadFailure>;
  readonly clock?: () => string;
  readonly ambiguousRecovery?: FolderlessAttemptOutcome;
  readonly signal?: AbortSignal;
  /** Runs after spend admission and the provider accepting the prompt. */
  readonly onPromptSent?: () => void;
  /** Observes a completed reply with its full text, the tool calls it made, and how the turn ran. */
  readonly onTurnCompleted?: TurnCompletionObserver;
  /** Told once when the attempt is over, whatever its outcome, with what it cost and how it ran. */
  readonly onTurnEnded?: (turn: TurnEndSummary) => void;
  /** The endpoint is sending the request again. The same event the stats line counts. */
  readonly onHarnessRetry?: (notice: HarnessRetryNotice) => void;
  readonly onHarnessRetryCleared?: () => void;
  /** Keeps each tool call's input and output outside the journal; absent keeps none. */
  readonly toolCallRecords?: ThreadToolCallRecorder;
  /** Tells the navigation read what the running turn is doing, from its start to its end. */
  readonly liveTurn?: LiveTurnTracker;
  /**
   * Records that the runtime's own web search, page fetch, or hosted tool put
   * outside content in front of the model. Without it such a call stops the
   * turn.
   */
  readonly outsideContentMarks?: RuntimeOutsideContentMarking;
}

export type { AppManagedToolSet } from "../providers/appManagedToolSet";

export class FolderlessTurnRunner {
  readonly #capacityScheduler: ProviderCapacityScheduler;
  readonly #contextHarness: ContextHarnessService;
  readonly #maxEvents: number | undefined;
  readonly #stalledTurnLimitMs: (turn: StalledTurnScope) => number | null;
  readonly #providerToolCallPauseLimitMs: () => number | null;
  readonly #appManagedToolDeadlineMs: number;
  readonly #maxStreamedOutputBytes: number;
  readonly #spendCeiling: FolderlessTurnRunnerOptions["spendCeiling"];
  readonly #connectorAppNotes: FolderlessTurnRunnerOptions["connectorAppNotes"];
  readonly #openQuestions = new Map<string, OpenFolderlessQuestion>();
  /** Kills one live attempt's own runtime process; present only for a connection that offers it. */
  readonly #forceStops = new Map<string, () => Promise<boolean>>();

  constructor(options: FolderlessTurnRunnerOptions) {
    this.#capacityScheduler = options.capacityScheduler;
    this.#spendCeiling = options.spendCeiling;
    this.#connectorAppNotes = options.connectorAppNotes;
    this.#contextHarness = options.contextHarness;
    this.#maxEvents = options.maxEvents;
    const fixedLimitMs = options.timeoutMs ?? DEFAULT_STALLED_TURN_LIMIT_MS;
    this.#stalledTurnLimitMs = options.stalledTurnLimitMs ?? (() => fixedLimitMs);
    this.#providerToolCallPauseLimitMs =
      options.providerToolCallPauseLimitMs ?? (() => DEFAULT_PROVIDER_TOOL_CALL_PAUSE_LIMIT_MS);
    this.#appManagedToolDeadlineMs = options.timeoutMs ?? APP_MANAGED_TOOL_DEADLINE_MS;
    this.#maxStreamedOutputBytes = options.maxStreamedOutputBytes ?? MAX_TURN_STREAMED_OUTPUT_BYTES;
  }

  /** The answer channel closes before the provider acknowledges delivery. */
  hasOpenQuestion(attemptId: string, requestId: string): boolean {
    const question = this.#openQuestions.get(attemptId);
    return question?.requestId === requestId && !question.signal?.aborted;
  }

  /**
   * Hands a person's answer to a question a live turn asked, and resolves with
   * the attempt as the turn journalled it. `undefined` when this host is not
   * running that attempt — the provider session is gone, the question can no
   * longer be answered, and the turn must be interrupted instead.
   */
  async deliverQuestionAnswer(input: {
    readonly attemptId: string;
    readonly requestId: string;
    readonly answer: string;
    readonly attachments?: readonly HarnessQuestionFile[];
    /** The answer is a secret question's, held in memory only; see `FolderlessAttemptQuestion.secret`. */
    readonly secret?: true;
  }): Promise<FolderlessAttempt | undefined> {
    const question = this.#openQuestions.get(input.attemptId);
    if (question === undefined || question.requestId !== input.requestId) return undefined;
    if ((question.secret === true) !== (input.secret === true)) return undefined;
    if (question.signal?.aborted) return undefined;
    const validated =
      question.questionnaire === undefined
        ? undefined
        : validateQuestionnaireAnswer(question.questionnaire, input.answer);
    if (validated?.status === "invalid") return undefined;
    let files: PreparedQuestionFiles | undefined;
    if (input.attachments !== undefined) {
      if (validated === undefined) return undefined;
      files = question.prepareFiles(validated.response, input.attachments);
      if (files === undefined) return undefined;
    }
    this.#openQuestions.delete(input.attemptId);
    question.deliver({ answer: input.answer, ...(files === undefined ? {} : { files }) });
    return await question.answered;
  }

  /** Whether this host runs the attempt on a runtime process that can be killed on its own. */
  canForceStop(attemptId: string): boolean {
    return this.#forceStops.has(attemptId);
  }

  /**
   * Kills the attempt's own runtime process. `false` when this host is not
   * running the attempt on a killable process or the kill failed; the turn
   * then settles through the ordinary stop path and nothing else is touched.
   */
  async forceStop(attemptId: string): Promise<boolean> {
    const kill = this.#forceStops.get(attemptId);
    return kill === undefined ? false : await kill();
  }

  run(input: FolderlessTurnRunnerInput): Effect.Effect<void, FolderlessThreadFailure, Scope.Scope> {
    const clock = input.clock ?? (() => new Date().toISOString());
    const ambiguousRecovery = input.ambiguousRecovery ?? "interrupted";
    const capacityScheduler = this.#capacityScheduler;
    const contextHarness = this.#contextHarness;
    // The event budget follows the person's tool-step limit; Chat has no Full
    // access, so it is always a number there.
    const maxEvents =
      this.#maxEvents ??
      turnRuntimeEventBudget(input.toolStepLimit ?? DEFAULT_THREAD_TOOL_STEPS_PER_TURN) ??
      Number.POSITIVE_INFINITY;
    const stalledTurnLimitMs = this.#stalledTurnLimitMs;
    const providerToolCallPauseLimitMs = this.#providerToolCallPauseLimitMs;
    const appManagedToolDeadlineMs = this.#appManagedToolDeadlineMs;
    const connectorAppNotes = this.#connectorAppNotes;
    const streamedOutput = makeStreamedOutputBudget(this.#maxStreamedOutputBytes);
    const spendCeiling = this.#spendCeiling;
    const openQuestions = this.#openQuestions;
    const forceStops = this.#forceStops;

    return Effect.gen(function* () {
      yield* Effect.addFinalizer(() =>
        Effect.promise(async () => {
          await input.appManagedTools?.close?.();
        }).pipe(Effect.catchCause(() => Effect.logWarning("App-managed tool cleanup failed."))),
      );
      let currentAttempt = input.attempt;
      // New tasks a full plan turned away, kept until the restatement that
      // follows them can drop the tasks they replace.
      const turnedAwayTasks = new Map<string, ThreadTaskProgress>();
      let actualInputTokens = 0;
      let actualOutputTokens = 0;
      let contextTokens: number | undefined;
      let contextWindow: number | undefined;
      let reasoningTokens: number | undefined;
      // One tracker per attempt: reasoning spans and call bounds fold from
      // the same provider stamps the journal keeps, so live and rebuilt
      // views show identical measurements.
      const turnTiming = createTurnActivityTiming();
      let cacheReadInputTokens: number | undefined;
      let cacheWriteInputTokens: number | undefined;
      let providerExecutionDurationMs: number | undefined;
      // Per-request reports add up and a whole-turn report replaces them
      // (`accumulateTurnUsage`); cost stays a total only while every request
      // in it reported one.
      let costUsd: number | undefined;
      let estimatedCostUsd: number | null | undefined;
      let turnUsage: TurnUsage | undefined;
      let sawUsage = false;
      // Set once the prompt has gone to the provider: from then on the turn
      // may have been charged, so it leaves a ledger row however it ends.
      let promptSent = false;
      let sawVisibleResponse = false;
      const boundary = new TurnBoundary(input.signal);
      let terminalOutcome: FolderlessAttemptOutcome | undefined;
      // Set when the provider itself ended the turn (a reply, a refusal, a
      // stop of its own), as opposed to the runner abandoning a request that
      // may still be executing: a cancel, a timeout, a budget, a lost stream.
      let providerEndedTurn = false;
      let outputLimited = false;
      const turnStartedAt = clock();
      // Re-based when the prompt is sent, so the wait for a first token never
      // includes starting the provider's session.
      let timing = startTurnMetrics(turnStartedAt);
      input.liveTurn?.begin(turnStartedAt);
      yield* Effect.addFinalizer(() =>
        Effect.sync(() =>
          input.liveTurn?.end(terminalOutcome === "completed" ? "completed" : "stopped"),
        ),
      );
      const endOfTurn = (stopReason: TurnStopReason) =>
        summarizeTurnEnd({
          metrics: timing,
          stopReason,
          startedAt: turnStartedAt,
          endedAt: clock(),
        });
      const answeredToolRequests = new AnsweredRequests();
      const answeredApprovalRequests = new AnsweredRequests();
      const selectedResearchBackend: "searxng" | "provider-native" =
        input.researchRoute.kind === "ready" ? input.researchRoute.backend : "searxng";
      let handledEvents = 0;
      let responseText = "";
      let responseBytes = 0;
      let parkedQuestionRequestId: string | undefined;
      const updatedAt = () => decodeTimestamp(clock());
      const observeCompleted = (nativeNextMessages?: readonly string[]) =>
        observeCompletedTurn(input.onTurnCompleted, () => ({
          text: responseText,
          nativeNextMessages,
          toolCalls: answeredToolRequests.count,
          turn: endOfTurn(outputLimited ? "max-tokens" : "end-of-turn"),
        }));

      const persistOutcome = (
        outcome: FolderlessAttemptOutcome,
        failure?: FolderlessAttemptFailure,
      ) =>
        Effect.gen(function* () {
          if (outcome !== "streaming" && outcome !== "queued") boundary.beginSettlement();
          if (currentAttempt.outcome === outcome) return;
          currentAttempt = transitionFolderlessAttempt(currentAttempt, {
            outcome,
            updatedAt: updatedAt(),
            ...(failure === undefined ? {} : { failure }),
          });
          yield* input.persistAttempt(currentAttempt);
        });

      /**
       * Ends the turn on a cause the runner itself observed — a tool call
       * that failed or never returned, a reply that never arrived. The cause
       * rides on the attempt as a bounded code so the transcript can say what
       * happened; the thrown FolderlessThreadFailure keeps carrying the internal detail
       * for logs.
       */
      const failTurn = (failure: FolderlessAttemptFailure, error: FolderlessThreadFailure) =>
        Effect.gen(function* () {
          yield* persistOutcome("failed", failure);
          terminalOutcome = "failed";
          return yield* Effect.fail(error);
        });

      const outsideContentMarks = input.outsideContentMarks ?? NO_RUNTIME_OUTSIDE_CONTENT_MARKS;
      const unmarked = () =>
        failTurn(
          {
            code: decodeDiagnosticFailureCode("outside-content-unmarked"),
            message: RUNTIME_OUTSIDE_CONTENT_REFUSAL,
          },
          decodeFolderlessThreadFailure({
            category: "failed",
            message: RUNTIME_OUTSIDE_CONTENT_REFUSAL,
          }),
        );
      const stepLimit = input.toolStepLimit ?? DEFAULT_THREAD_TOOL_STEPS_PER_TURN;
      // An Octant Harness attempt's runtime announces no tool call of its
      // own: every tool it has is one Octant runs for it, so the request is
      // the only sign of the call and the host gives it its row.
      const announcesNoCall = isNativeHarnessDriverKind(input.driver.kind);
      // One step per tool call id on the attempt, journaled as the step that
      // changed. A name, a state, and a bounded message; never the tool's
      // input or output. Every whole attempt journaled later carries the list.
      const foldToolSteps = (
        fold: (before: ThreadToolSteps | undefined) => ThreadToolSteps | undefined,
      ) =>
        Effect.gen(function* () {
          const before: ThreadToolSteps | undefined =
            currentAttempt.toolSteps === undefined
              ? undefined
              : {
                  steps: currentAttempt.toolSteps,
                  truncated: currentAttempt.toolStepsTruncated === true,
                  ...(currentAttempt.toolStepsSkipped === undefined
                    ? {}
                    : { skipped: currentAttempt.toolStepsSkipped }),
                };
          const folded = fold(before);
          if (folded === undefined || folded === before) return;
          const after = placeThreadToolSteps(before, folded, responseBytes);
          currentAttempt = {
            ...currentAttempt,
            toolSteps: after.steps,
            ...(after.truncated ? { toolStepsTruncated: true } : {}),
            ...(after.skipped === undefined ? {} : { toolStepsSkipped: after.skipped }),
            updatedAt: updatedAt(),
          };
          const changed = changedThreadToolStep(before, after);
          // A call past the limit only raises the skipped count. Journaling each
          // one would write a record per call of a 300-call turn; the count rides
          // on the next whole attempt that is journaled, so it is still kept.
          if (changed === undefined && after.truncated === (before?.truncated === true)) return;
          if (input.persistToolStep === undefined) yield* input.persistAttempt(currentAttempt);
          else yield* input.persistToolStep(currentAttempt, changed);
        });
      // The row of a call whose result brought outside content carries the
      // Watcher's tag, with what it found, on the attempt's own tool steps.
      const markToolRow = (
        toolCallId: string,
        toolName: string,
        labels: ReadonlyArray<ShieldWatcherLabel>,
      ) =>
        foldToolSteps((before) =>
          markThreadToolStepOutsideContent(
            before,
            { toolCallId, toolName, mark: { labels } },
            stepLimit,
          ),
        );
      // Keyed by the request id, which the call's record is kept under, so
      // the row opens that record.
      const showAppTool = (
        call: { readonly requestId: string; readonly toolName: string },
        state: "started" | "completed" | "failed",
        timing?: ThreadCallTiming,
      ) =>
        announcesNoCall
          ? foldToolSteps((before) =>
              recordThreadAppToolStep(
                before,
                { toolCallId: call.requestId, toolName: call.toolName, state },
                stepLimit,
                timing,
              ),
            )
          : Effect.void;
      // A span-close restates the attempt's reasoning total: the small step
      // frame carries it when the host streams those, the whole attempt
      // otherwise. Never reasoning text — only the measured total.
      const noteReasoningTotal = (total: number) =>
        Effect.gen(function* () {
          if (total === currentAttempt.reasoningMs) return;
          currentAttempt = {
            ...currentAttempt,
            reasoningMs: total,
            updatedAt: updatedAt(),
          };
          if (input.persistToolStep === undefined) yield* input.persistAttempt(currentAttempt);
          else yield* input.persistToolStep(currentAttempt, undefined);
        });
      // An earlier attempt's read that could not be marked is still in the
      // session this attempt would resume.
      if (outsideContentMarks.settleOwed(String(input.thread.id)).status === "refused") {
        return yield* unmarked();
      }

      // Facts a scheduled usage reading took after this turn read its own stay:
      // the older ones are ignored rather than refused, which failed the turn.
      capacityScheduler.observeProviderFacts({
        limits: input.serviceLimits,
        enforcement: { kind: "observable-api", maxObservableConcurrency: 2 },
      });
      const submission = capacityScheduler.submit({
        reservationId: input.reservationId,
        subject: input.contextSubject,
        providerInstanceId: input.providerInstanceId,
        modelId: input.attempt.modelId,
        estimatedTokens: input.estimatedTokens,
        requests: 1,
        origin: "thread",
      });
      if (submission.status === "queued") {
        const message = capacityWaitSentence({
          reason: submission.reason,
          ...(submission.notBeforeMs === undefined ? {} : { notBeforeMs: submission.notBeforeMs }),
          nowMs: Date.parse(clock()),
        });
        yield* persistOutcome("interrupted", {
          code: decodeDiagnosticFailureCode("capacity-unavailable"),
          message,
        });
        terminalOutcome = "interrupted";
        capacityScheduler.recordTerminal({
          reservationId: input.reservationId,
          outcome: "timeout",
        });
        return yield* Effect.fail(
          decodeFolderlessThreadFailure({ category: "interrupted", message }),
        );
      }
      capacityScheduler.markRunning(input.reservationId);
      const spendReservationId = decodeSpendCeilingReservationId(String(input.reservationId));
      const spendAdmission = spendCeiling?.admit({
        reservationId: spendReservationId,
        threadId: String(input.thread.id),
        threadType: "thread.text",
        ...(input.thread.projectId === undefined
          ? {}
          : { projectId: String(input.thread.projectId) }),
        turnUpperBoundTokens: input.estimatedTokens,
      });
      if (spendAdmission?.status === "refused") {
        // The refusal names the ceiling and dimension that refused and what to
        // do; the bare code would leave the transcript a generic sentence.
        yield* persistOutcome("interrupted", {
          code: decodeDiagnosticFailureCode(spendAdmission.refusal.kind),
          message: spendAdmission.refusal.message,
        });
        terminalOutcome = "interrupted";
        capacityScheduler.recordTerminal({
          reservationId: input.reservationId,
          outcome: "cancelled",
        });
        return yield* Effect.fail(
          decodeFolderlessThreadFailure({
            category: "unavailable",
            message: spendAdmission.refusal.message,
          }),
        );
      }

      const persistProviderFailure = (error: unknown) => {
        if (!isProviderFailure(error)) {
          return Effect.fail(error as FolderlessThreadFailure);
        }
        const failure = mapProviderFailure(error);
        if (isCapacitySignal(error)) {
          capacityScheduler.recordCapacitySignal({
            providerInstanceId: input.providerInstanceId,
            ...(error.retryAfterMs === undefined ? {} : { retryAfterMs: error.retryAfterMs }),
          });
        }
        const outcome =
          failure.category === "waiting"
            ? "waiting"
            : failure.category === "interrupted"
              ? "interrupted"
              : "failed";
        return Effect.gen(function* () {
          boundary.beginSettlement();
          if (currentAttempt.outcome !== outcome) {
            currentAttempt = transitionFolderlessAttempt(currentAttempt, {
              outcome,
              updatedAt: updatedAt(),
              // A limited turn parks as waiting and records no failure, so the
              // provider's usage-limit signal rides beside the outcome instead
              // of inside one; a stop that is not a limit clears the fact.
              ...(error.usageLimit === undefined ? {} : { usageLimit: error.usageLimit }),
              // Waiting is resumable rather than failed, so the attempt only
              // records a cause once the outcome states one.
              ...(outcome === "waiting"
                ? {}
                : {
                    failure: {
                      code: decodeDiagnosticFailureCode(error.category),
                      ...(error.diagnostic === undefined ? {} : { diagnostic: error.diagnostic }),
                    },
                  }),
            });
            if (outcome === "failed" && input.persistProviderFailure !== undefined) {
              yield* input.persistProviderFailure(currentAttempt, error);
            } else {
              yield* input.persistAttempt(currentAttempt);
            }
          }
          terminalOutcome = outcome;
          providerEndedTurn = true;
          return yield* Effect.fail(failure);
        });
      };

      const connection = yield* input.driver
        .acquire({
          instanceId: input.providerInstanceId,
          projectRoot: input.scratchRoot,
          ...(input.runtimeScratch === undefined ? {} : { runtimeScratch: input.runtimeScratch }),
          mode: THREAD_ROUTE.text,
        })
        .pipe(
          // Acquisition can fail before the session finalizer owns the reservation.
          Effect.onExit((exit) =>
            exit._tag === "Failure"
              ? Effect.sync(() => spendCeiling?.settle({ reservationId: spendReservationId }))
              : Effect.void,
          ),
          Effect.tapError(() =>
            Effect.sync(() =>
              capacityScheduler.recordTerminal({
                reservationId: input.reservationId,
                outcome: "process-death",
              }),
            ),
          ),
          Effect.catch(persistProviderFailure),
        );
      input.liveTurn?.connect({
        connection,
        sessionId: input.attempt.providerSessionId,
        providerInstanceId: input.providerInstanceId,
        takesSteeredResults: true,
      });
      const cleanup = { released: false };
      const killSession = connection.forceStop;
      if (killSession !== undefined) {
        forceStops.set(String(input.attempt.id), () =>
          Effect.runPromise(
            killSession(input.attempt.providerSessionId).pipe(
              Effect.as(true),
              Effect.catch(() => Effect.succeed(false)),
            ),
          ),
        );
      }

      const interrupt = yield* makeTurnInterrupt(connection, input.attempt.providerSessionId);
      const recordCancellation = () =>
        Effect.gen(function* () {
          yield* persistOutcome("cancelled");
          terminalOutcome = "cancelled";
        });
      const cancelOwnedSession = () =>
        Effect.gen(function* () {
          if (terminalOutcome !== undefined) return;
          boundary.beginSettlement();
          yield* interrupt;
          yield* recordCancellation();
        });

      const persistAmbiguousRecovery = () =>
        Effect.gen(function* () {
          if (terminalOutcome !== undefined) return;
          if (input.signal?.aborted) {
            yield* cancelOwnedSession();
            return;
          }
          yield* persistOutcome(
            ambiguousRecovery,
            ambiguousRecovery === "waiting"
              ? undefined
              : { code: decodeDiagnosticFailureCode("incomplete") },
          );
          terminalOutcome = ambiguousRecovery;
        });

      /**
       * Parks the attempt on one question and resolves with the person's
       * answer. Shared by the two ways a provider turn asks a person a
       * question: a question event on the provider stream, and the harness's
       * own ask-user tool call. The attempt journals the question so the
       * transcript can show it again after a reload; the caller decides where
       * the answer goes (the provider session, or the tool result).
       */
      const parkOnQuestion = (
        question: FolderlessAttemptQuestion,
        signal?: AbortSignal,
      ): Effect.Effect<FolderlessQuestionReply, FolderlessThreadFailure> =>
        Effect.gen(function* () {
          currentAttempt = {
            ...transitionFolderlessAttempt(currentAttempt, {
              outcome: "waiting",
              updatedAt: updatedAt(),
            }),
            pendingQuestion: question,
          };
          yield* input.persistAttempt(currentAttempt);
          const answerDeferred = yield* Deferred.make<FolderlessQuestionReply>();
          let resolveAnswered!: (attempt: FolderlessAttempt) => void;
          let abandonAnswered!: (reason: string) => void;
          const answered = new Promise<FolderlessAttempt>((resolve, reject) => {
            resolveAnswered = resolve;
            abandonAnswered = reject;
          });
          // An interrupted turn rejects this with no answerer listening, and the
          // host process exits on an unhandled rejection. An answerer that is
          // awaiting it still gets the rejection.
          void answered.catch(() => undefined);
          openQuestions.set(String(input.attempt.id), {
            ...(question.questionnaire === undefined
              ? {}
              : { questionnaire: question.questionnaire }),
            requestId: question.requestId,
            ...(question.secret === true ? { secret: true } : {}),
            ...(signal === undefined ? {} : { signal }),
            prepareFiles: (response, files) =>
              prepareFolderlessQuestionFiles(input, question, response, files),
            deliver: (answer) => {
              void Effect.runPromise(Deferred.succeed(answerDeferred, answer)).catch(
                () => undefined,
              );
            },
            answered,
          });
          openAnswerSettle = resolveAnswered;
          openAnswerAbandon = abandonAnswered;
          parkedQuestionRequestId = question.requestId;
          // The turn parks on the person here, so the idle timeout is
          // suspended for the wait: a question is the provider doing its job,
          // not silence. Only abort ends it otherwise.
          const reply = Deferred.await(answerDeferred);
          // A runtime can withdraw its tool request independently of a turn abort.
          const answer = yield* idle.during(
            signal === undefined
              ? reply
              : Effect.raceFirst(
                  reply,
                  Effect.callback<void>((resume) => {
                    const withdrawn = () => {
                      if (!input.signal?.aborted) resume(Effect.void);
                    };
                    if (signal.aborted) withdrawn();
                    else signal.addEventListener("abort", withdrawn, { once: true });
                    return Effect.sync(() => signal.removeEventListener("abort", withdrawn));
                  }).pipe(
                    Effect.flatMap(() =>
                      failTurn(
                        { code: decodeDiagnosticFailureCode("unavailable") },
                        decodeFolderlessThreadFailure({
                          category: "unavailable",
                          message: "The provider withdrew its question.",
                        }),
                      ),
                    ),
                  ),
                ),
          );
          // One answer only: the channel closes the moment it is read, so a
          // late or duplicated answer is refused upstream. The settle hooks
          // stay with the answer's caller until the attempt is journalled.
          openQuestions.delete(String(input.attempt.id));
          parkedQuestionRequestId = undefined;
          return answer;
        });

      /** The attempt an open question resolves on, once its answer is journalled. */
      let openAnswerSettle: ((attempt: FolderlessAttempt) => void) | undefined;
      let openAnswerAbandon: ((reason: string) => void) | undefined;

      // A secret question's answer is never recorded: the attempt keeps only
      // that one was given.
      const settleAnsweredAttempt = (
        { answer, files }: FolderlessQuestionReply,
        requestId: string,
        secret?: true,
      ) =>
        Effect.gen(function* () {
          currentAttempt = answerFolderlessTurnQuestion(currentAttempt, {
            turnId: input.attempt.turnId,
            attemptId: input.attempt.id,
            requestId,
            answer: secret === true ? { secret } : answer,
            ...(files === undefined ? {} : { answerAttachments: files.receipts }),
            answeredAt: updatedAt(),
          });
          const persisted = yield* Effect.result(input.persistAttempt(currentAttempt));
          if (persisted._tag === "Failure") {
            // The journal did not take the answered state, so the answerer
            // must not be told it was accepted; the pending failure carries
            // what the turn now settles as.
            openAnswerAbandon?.("Turn ended before the answer was journalled.");
            openAnswerSettle = undefined;
            openAnswerAbandon = undefined;
            return yield* Effect.fail(persisted.failure);
          }
          openAnswerSettle?.(currentAttempt);
          openAnswerSettle = undefined;
          openAnswerAbandon = undefined;
          return;
        });

      yield* Effect.addFinalizer(() =>
        Effect.gen(function* () {
          if (cleanup.released) return;
          cleanup.released = true;
          try {
            // Reattaching a session sends no prompt, so there is no turn to measure.
            if (input.mode !== "resume") {
              input.onTurnEnded?.(
                endOfTurn(stopReasonOf(terminalOutcome, boundary.stopRequested, outputLimited)),
              );
            }
          } catch {
            // Measuring a turn never decides how it ends.
          }
          // A turn that ends without its question being answered — abort,
          // crash, interrupt — must not leave the answer channel reachable,
          // and an answerer already parked on the promise must be let go. That
          // includes one whose answer the turn took but never journalled: its
          // entry has left the map, so only the abandon hook still reaches it.
          openQuestions.delete(String(input.attempt.id));
          forceStops.delete(String(input.attempt.id));
          openAnswerAbandon?.("Turn ended before the answer was delivered.");
          const stopped = yield* connection.stop(input.attempt.providerSessionId).pipe(
            Effect.as(true),
            Effect.catch(() => Effect.succeed(false)),
          );
          // Telling the scheduler the turn ended frees its provider slot. That
          // is only true when the provider ended the turn or confirmed the
          // stop; a request the runner abandoned and could not stop may still
          // be executing, so it keeps its slot until the host restarts.
          const recordCapacityEnd = (signal: Omit<CapacityTerminalSignal, "reservationId">) => {
            if (!stopped && !providerEndedTurn) return;
            capacityScheduler.recordTerminal({ reservationId: input.reservationId, ...signal });
          };
          // Every turn that reached the provider leaves one ledger row. A turn
          // that failed or was cancelled used to leave none, so a money ceiling
          // counted it as free; one that reported nothing is recorded as
          // unreported and unpriced, and the ceiling refuses instead.
          const reconcileTurn = () => {
            try {
              contextHarness.reconcileUsage({
                subject: input.contextSubject,
                planId: input.contextPlanId,
                requestShape: input.requestShape,
                actualInputTokens,
                actualOutputTokens,
                ...(contextTokens === undefined ? {} : { contextTokens }),
                ...(contextWindow === undefined ? {} : { contextWindow }),
                ...(reasoningTokens === undefined ? {} : { reasoningTokens }),
                ...(cacheReadInputTokens === undefined ? {} : { cacheReadInputTokens }),
                ...(cacheWriteInputTokens === undefined ? {} : { cacheWriteInputTokens }),
                ...(providerExecutionDurationMs === undefined
                  ? {}
                  : { providerExecutionDurationMs }),
                ...(costUsd === undefined ? {} : { costUsd }),
                ...(estimatedCostUsd === undefined ? {} : { estimatedCostUsd }),
                ...(sawUsage ? {} : { providerReported: false }),
                currentVarianceReserve: input.varianceReserve,
                maxAdjustmentTokens: input.varianceReserve,
              });
            } catch {
              // Usage reconciliation is best-effort once a turn has ended.
            }
          };
          if (terminalOutcome === "completed") {
            if (sawUsage) {
              spendCeiling?.settle({
                reservationId: decodeSpendCeilingReservationId(String(input.reservationId)),
                observedTokens: actualInputTokens + actualOutputTokens,
              });
              recordCapacityEnd({
                outcome: "completed",
                actualTokens: actualInputTokens + actualOutputTokens,
              });
            } else {
              spendCeiling?.settle({
                reservationId: decodeSpendCeilingReservationId(String(input.reservationId)),
              });
              recordCapacityEnd({
                outcome: "completed",
              });
            }
            reconcileTurn();
          } else if (terminalOutcome !== undefined) {
            if (promptSent || sawUsage) reconcileTurn();
            spendCeiling?.settle({
              reservationId: decodeSpendCeilingReservationId(String(input.reservationId)),
            });
            recordCapacityEnd({
              outcome:
                terminalOutcome === "cancelled"
                  ? "cancelled"
                  : terminalOutcome === "waiting"
                    ? "timeout"
                    : "interrupted",
            });
          } else {
            if (promptSent || sawUsage) reconcileTurn();
            spendCeiling?.settle({
              reservationId: decodeSpendCeilingReservationId(String(input.reservationId)),
            });
            recordCapacityEnd({
              outcome: "interrupted",
            });
          }
        }).pipe(Effect.catch(() => Effect.void)),
      );

      // Option values belong to the thread's selected model; a pool candidate
      // running a different model gets provider defaults.
      const modelOptionValues =
        input.attempt.modelId === input.thread.modelId &&
        input.thread.modelOptionValues !== undefined &&
        Object.keys(input.thread.modelOptionValues).length > 0
          ? { modelOptionValues: input.thread.modelOptionValues }
          : {};
      const summarySpend = backgroundSummarySpend(
        spendCeiling,
        {
          threadId: String(input.thread.id),
          threadType: "thread.text",
          ...(input.thread.projectId === undefined
            ? {}
            : { projectId: String(input.thread.projectId) }),
          providerInstanceId: input.attempt.providerInstanceId,
        },
        randomUUID,
      );
      const nativeSetup = {
        ...(input.nativeSetup === undefined ? {} : { nativeSetup: input.nativeSetup }),
        ...(input.prediction === undefined ? {} : { nativePromptPrediction: true as const }),
        ...(summarySpend === undefined ? {} : { backgroundSummarySpend: summarySpend }),
      };
      const startHandle = yield* (
        input.resumeCursor !== undefined
          ? connection.resume({
              sessionId: input.attempt.providerSessionId,
              modelId: input.attempt.modelId,
              resumeCursor: input.resumeCursor,
              executionPolicy: "approval-gated",
              tools: [...(input.appManagedTools?.definitions ?? [])],
              ...modelOptionValues,
              ...nativeSetup,
              ...(input.strict === false ? { strict: false } : {}),
            })
          : connection.start({
              sessionId: input.attempt.providerSessionId,
              modelId: input.attempt.modelId,
              executionPolicy: "approval-gated",
              tools: [...(input.appManagedTools?.definitions ?? [])],
              ...modelOptionValues,
              ...nativeSetup,
              ...(input.strict === false ? { strict: false } : {}),
            })
      ).pipe(Effect.catch(persistProviderFailure));

      const resumeCursor = startHandle.resumeCursor ?? input.resumeCursor;
      if (
        input.driver.conversationOwnership === "provider" &&
        (String(startHandle.sessionId) !== String(input.attempt.providerSessionId) ||
          resumeCursor === undefined)
      ) {
        return yield* persistProviderFailure({
          category: "stale-resume",
          message: "Provider did not return the exact resumable session.",
        });
      }

      if (resumeCursor !== undefined) {
        currentAttempt = { ...currentAttempt, resumeCursor };
        yield* input.persistAttempt(currentAttempt);
      }

      if (input.mode === "resume") {
        // Session reattachment is complete. Real drivers (Codex/Claude) only
        // reattach provider history and return a handle; they emit no terminal
        // events from resume alone. We do NOT call connection.send() because
        // that would create a new provider turn, duplicating the original
        // prompt, context, attachments, and tools into a session that already
        // contains the interrupted turn. The attempt becomes Waiting — the
        // session is reattached and verified, but no generation is continued.
        yield* persistOutcome("waiting");
        terminalOutcome = "waiting";
        providerEndedTurn = true;
        return yield* Effect.fail(
          decodeFolderlessThreadFailure({
            category: "waiting",
            message: "Provider session reattached.",
          }),
        );
      }

      // Chat never runs at Full access.
      const strict = input.strict !== false;
      const idleLimitMs = stalledTurnLimitMs({ fullAccess: false, strict });
      const stallAction = decideTurnStallAction({ strict });
      const idle = yield* makeIdleTimeout(idleLimitMs, providerToolCallPauseLimitMs());
      const shareEventLoop = makeEventLoopShare();
      let loopState = INITIAL_TURN_LOOP_STATE;
      const recordLoopNotice = (loop: TurnLoopOutcome) =>
        Effect.gen(function* () {
          const occurredAt = updatedAt();
          const toolName = sanitizeLoopNoticeToolName(loop.toolName);
          const notice: TurnLoopNotice = {
            kind: loop.kind === "stop" ? "turn-loop-stopped" : "turn-loop-noticed",
            toolName,
            count: loop.count,
            occurredAt,
          };
          currentAttempt = { ...currentAttempt, loopNotice: notice, updatedAt: occurredAt };
          if (input.persistLoopNotice !== undefined) {
            yield* input.persistLoopNotice(currentAttempt, notice);
          } else {
            yield* input.persistAttempt(currentAttempt);
          }
          if (loop.kind === "stop") {
            yield* interrupt;
            yield* persistOutcome("interrupted", {
              code: decodeDiagnosticFailureCode("interrupted"),
              message: `Stopped under Strict after ${toolName} ran ${loop.count} times in a row with the same input.`,
            });
            terminalOutcome = "interrupted";
            return yield* Effect.fail(
              decodeFolderlessThreadFailure({
                category: "interrupted",
                message: `Stopped under Strict after ${toolName} ran ${loop.count} times in a row with the same input.`,
              }),
            );
          }
        });
      const recordStallNotice = (idleMs: number) =>
        Effect.gen(function* () {
          const occurredAt = updatedAt();
          const notice: TurnStallNotice = {
            kind: "turn-stall-noticed",
            idleMs,
            occurredAt,
          };
          currentAttempt = { ...currentAttempt, stallNotice: notice, updatedAt: occurredAt };
          if (input.persistStallNotice !== undefined) {
            yield* input.persistStallNotice(currentAttempt, notice);
          } else {
            yield* input.persistAttempt(currentAttempt);
          }
        });
      const compactions = new TurnCompactions();
      const collect = boundary.subscribeThenSend({
        connection,
        consume: (runtimeEvents) =>
          runtimeEvents.pipe(
            Stream.mapError(markProviderFailure),
            Stream.filter((event) => event.sessionId === input.attempt.providerSessionId),
            Stream.map(makeTurnTextParagraphs()),
            Stream.takeUntil(isTerminalTurnEvent),
            Stream.runForEach((event) =>
              Effect.gen(function* () {
                yield* shareEventLoop;
                // Drain late output without restarting the idle clock or
                // showing new work. Outside reads still need their marks.
                if (
                  boundary.stopRequested &&
                  !isTerminalTurnEvent(event) &&
                  event.kind !== "outside-content-read" &&
                  event.kind !== "outside-content-result"
                )
                  return;
                yield* idle.observe(event);
                // Liveness only restarts the idle clock; nothing else sees it.
                if (event.kind === "liveness") return;
                input.toolEffects?.observe(event, input.appManagedTools);
                timing = observeTurnMetrics(timing, event);
                const eventProvenance =
                  event.synthesized === true ? ("synthesized" as const) : undefined;
                const reasoningTotal = turnTiming.observeEvent({
                  isReasoning: event.kind === "reasoning-delta",
                  occurredAt: event.occurredAt,
                  ...(eventProvenance === undefined ? {} : { provenance: eventProvenance }),
                });
                if (reasoningTotal !== undefined) yield* noteReasoningTotal(reasoningTotal);
                if (event.kind === "tool-start") {
                  turnTiming.callStarted({
                    toolCallId: event.toolCallId,
                    occurredAt: event.occurredAt,
                    ...(eventProvenance === undefined ? {} : { provenance: eventProvenance }),
                  });
                }
                input.liveTurn?.observe(event);
                const sighting = compactions.observe(event);
                if (sighting !== undefined) {
                  // The receipt is accounting; failing to write it never
                  // fails the turn whose session it describes.
                  yield* Effect.try(() =>
                    contextHarness.recordAutomaticCompaction({
                      subject: input.contextSubject,
                      // Each attempt is its own provider turn: a retry's
                      // compactions are not the first attempt's.
                      turnKey: String(input.attempt.id),
                      sighting,
                      executor: {
                        kind: "runtime",
                        driverKind: input.driver.kind,
                        providerInstanceId: input.providerInstanceId,
                        modelId: input.attempt.modelId,
                      },
                    }),
                  ).pipe(
                    Effect.catch(() =>
                      Effect.logWarning("An automatic compaction could not be journaled."),
                    ),
                  );
                }
                if (event.kind === "retrying") {
                  const notice = decodeHarnessRetryNotice({
                    attempt: event.attempt,
                    maxAttempts: event.maxAttempts,
                    delayMs: event.delayMs,
                    reason: event.reason,
                    announcedAt: event.occurredAt,
                  });
                  currentAttempt = {
                    ...currentAttempt,
                    harnessRetry: notice,
                    updatedAt: updatedAt(),
                  };
                  yield* input.persistAttempt(currentAttempt);
                  input.onHarnessRetry?.(notice);
                } else if (
                  endsHarnessRetryWait(event) &&
                  currentAttempt.harnessRetry !== undefined
                ) {
                  const { harnessRetry: _cleared, ...withoutRetry } = currentAttempt;
                  currentAttempt = { ...withoutRetry, updatedAt: updatedAt() };
                  yield* input.persistAttempt(currentAttempt);
                  input.onHarnessRetryCleared?.();
                }
                if (countsTowardTurnEventBudget(event)) handledEvents += 1;
                if (event.kind === "outside-content-result") {
                  const watched = outsideContentMarks.watch(String(input.thread.id), event);
                  if (watched.status === "refused") {
                    yield* interrupt;
                    return yield* unmarked();
                  }
                  yield* markToolRow(event.toolCallId, event.toolName, watched.labels);
                  return;
                }
                if (event.kind === "outside-content-read") {
                  // Marked before the budget or a cancel is looked at: what
                  // the runtime read reached its model either way.
                  if (
                    outsideContentMarks.mark(String(input.thread.id), event).status === "refused"
                  ) {
                    yield* interrupt;
                    return yield* unmarked();
                  }
                  yield* markToolRow(event.toolCallId, event.toolName, []);
                  if (input.signal?.aborted !== true && handledEvents <= maxEvents) return;
                }
                if (handledEvents > maxEvents) {
                  yield* persistOutcome("interrupted", {
                    code: decodeDiagnosticFailureCode("event-budget-exceeded"),
                  });
                  terminalOutcome = "interrupted";
                  return yield* Effect.fail(
                    decodeFolderlessThreadFailure({
                      category: "interrupted",
                      message: "This turn exceeded the event limit.",
                    }),
                  );
                }
                if (isTerminalTurnEvent(event)) yield* boundary.acceptTerminal;
                if (boundary.stopRequested) {
                  // While Stop is pending, drain until the runtime itself
                  // confirms the end. A final event is sufficient even if
                  // the interrupt call never returns.
                  if (!isTerminalTurnEvent(event)) return;
                  yield* recordCancellation();
                  providerEndedTurn = true;
                  return yield* Effect.fail(
                    decodeFolderlessThreadFailure({
                      category: "interrupted",
                      message: "Turn was cancelled.",
                    }),
                  );
                }
                input.toolCallRecords?.observe(event);
                if (event.kind !== "tool-request") {
                  const loopCheck = observeTurnRuntimeEvent(loopState, event, { strict });
                  loopState = loopCheck.next;
                  if (loopCheck.loop !== undefined) {
                    yield* recordLoopNotice(loopCheck.loop);
                  }
                }
                // Kept in the record above; never a step or part of the attempt.
                if (event.kind === "tool-call-content") return;
                if (streamedOutput(event) === "exceeded") {
                  // The reply kept so far stays, and ends in words that say
                  // Octant stopped keeping it rather than looking finished.
                  const responseRef = yield* input.persistResponse(
                    STREAMED_OUTPUT_TRUNCATION_MARKER,
                  );
                  currentAttempt = {
                    ...currentAttempt,
                    responseRefs: [...currentAttempt.responseRefs, responseRef],
                    updatedAt: updatedAt(),
                  };
                  yield* input.persistAttempt(currentAttempt);
                  yield* interrupt;
                  yield* persistOutcome("interrupted", {
                    code: decodeDiagnosticFailureCode(STREAMED_OUTPUT_BUDGET_CODE),
                  });
                  terminalOutcome = "interrupted";
                  return yield* Effect.fail(
                    decodeFolderlessThreadFailure({
                      category: "interrupted",
                      message: "Turn exceeded its streamed output budget.",
                    }),
                  );
                }
                if (event.kind === "text-delta") {
                  if (event.text.trim().length > 0) sawVisibleResponse = true;
                  if (responseText.length < 262_144) responseText += event.text;
                  const firstDelta = currentAttempt.outcome === "queued";
                  if (firstDelta) {
                    currentAttempt = transitionFolderlessAttempt(currentAttempt, {
                      outcome: "streaming",
                      updatedAt: updatedAt(),
                    });
                  }
                  const responseRef = yield* input.persistResponse(event.text);
                  responseBytes += Buffer.byteLength(event.text, "utf8");
                  currentAttempt = {
                    ...currentAttempt,
                    responseRefs: [...currentAttempt.responseRefs, responseRef],
                    updatedAt: updatedAt(),
                  };
                  if (firstDelta) {
                    // The queued→streaming transition is journaled whole so a
                    // subscriber seeing no body for the appended reference
                    // re-reads a complete attempt.
                    yield* input.persistAttempt(currentAttempt);
                  } else {
                    yield* input.persistAppendedResponse(currentAttempt, responseRef);
                  }
                  return;
                }
                if (event.kind === "usage") {
                  sawUsage = true;
                  contextTokens = event.contextTokens ?? contextTokens;
                  contextWindow = event.contextWindow ?? contextWindow;
                  const observation = usageFromRuntimeEvent(event);
                  if (observation !== undefined) {
                    turnUsage = accumulateTurnUsage(turnUsage, event);
                    actualInputTokens = turnUsage.inputTokens;
                    actualOutputTokens = turnUsage.outputTokens;
                    reasoningTokens = turnUsage.reasoningTokens;
                    cacheReadInputTokens = turnUsage.cacheReadInputTokens;
                    cacheWriteInputTokens = turnUsage.cacheWriteInputTokens;
                    costUsd = turnUsage.costUsd;
                    estimatedCostUsd = turnUsage.estimatedCostUsd;
                    providerExecutionDurationMs =
                      observation.providerExecutionDurationMs ?? providerExecutionDurationMs;
                  }
                  return;
                }
                if (event.kind === "approval-request") {
                  if (!answeredApprovalRequests.answer(event.requestId)) return;
                  // Chat has no filesystem, shell, or network authority. Decline
                  // Codex-native approvals so the turn can finish instead of
                  // aborting the pending tool as a user interrupt.
                  yield* callProvider(
                    connection.answerApproval({
                      sessionId: input.attempt.providerSessionId,
                      requestId: event.requestId,
                      approved: false,
                    }),
                  );
                  return;
                }
                if (event.kind === "tool-request") {
                  if (!answeredToolRequests.answer(event.requestId)) return;
                  const loopCheck = observeTurnRuntimeEvent(loopState, event, { strict });
                  loopState = loopCheck.next;
                  if (loopCheck.loop !== undefined) {
                    yield* recordLoopNotice(loopCheck.loop);
                  }
                  const requestSignal = connection.toolRequestSignal?.({
                    sessionId: input.attempt.providerSessionId,
                    requestId: event.requestId,
                  });
                  const executionSignal =
                    requestSignal === undefined
                      ? input.signal
                      : input.signal === undefined
                        ? requestSignal
                        : AbortSignal.any([input.signal, requestSignal]);
                  if (executionSignal?.aborted) return;
                  if (
                    event.toolName === HARNESS_ASK_USER_TOOL_NAME ||
                    event.toolName === OCTANT_ASK_USER_TOOL
                  ) {
                    // Both versions of the managed question return a tool result.
                    // Never park through a tool the host did not offer.
                    const allowed =
                      input.appManagedTools?.definitions.some(
                        (definition) => definition.name === event.toolName,
                      ) === true;
                    if (
                      !allowed ||
                      (event.toolName === OCTANT_ASK_USER_TOOL &&
                        input.appManagedTools?.questionFileSupport?.() === undefined)
                    ) {
                      yield* callProvider(
                        connection.answerTool({
                          sessionId: input.attempt.providerSessionId,
                          requestId: event.requestId,
                          resultJson: JSON.stringify({ error: "tool-unavailable" }),
                          isError: true,
                        }),
                      );
                      return;
                    }
                    if (parkedQuestionRequestId !== undefined) {
                      yield* interrupt;
                      return;
                    }
                    let parsedInput: {
                      readonly prompt?: unknown;
                      readonly options?: unknown;
                      readonly questionnaire?: unknown;
                    };
                    try {
                      const decoded: unknown = JSON.parse(event.inputJson);
                      parsedInput =
                        decoded !== null && typeof decoded === "object" && !Array.isArray(decoded)
                          ? (decoded as {
                              readonly prompt?: unknown;
                              readonly options?: unknown;
                              readonly questionnaire?: unknown;
                            })
                          : {};
                    } catch {
                      parsedInput = {};
                    }
                    let questionnaire: Questionnaire | undefined;
                    try {
                      if (parsedInput.questionnaire !== undefined)
                        questionnaire = Schema.decodeUnknownSync(NativeHarnessAskUserArguments)(
                          parsedInput,
                        ).questionnaire;
                    } catch {
                      yield* callProvider(
                        connection.answerTool({
                          sessionId: input.attempt.providerSessionId,
                          requestId: event.requestId,
                          resultJson: JSON.stringify({ error: "question-invalid" }),
                          isError: true,
                        }),
                      );
                      return;
                    }
                    const prompt =
                      typeof parsedInput.prompt === "string"
                        ? boundedQuestionText(parsedInput.prompt)
                        : "";
                    const rawOptions = Array.isArray(parsedInput.options)
                      ? parsedInput.options
                      : [];
                    const options = (questionnaire === undefined ? rawOptions : [])
                      .filter((option): option is string => typeof option === "string")
                      .slice(0, MAX_ATTEMPT_QUESTION_OPTIONS)
                      .map(boundedQuestionText)
                      .filter((label) => label.length > 0)
                      .map((label) => ({ label }));
                    if (prompt.length === 0) {
                      yield* callProvider(
                        connection.answerTool({
                          sessionId: input.attempt.providerSessionId,
                          requestId: event.requestId,
                          resultJson: JSON.stringify({ error: "question-invalid" }),
                          isError: true,
                        }),
                      );
                      return;
                    }
                    const support = questionnaire?.questions.some(
                      (item) => item.allowCustom !== false,
                    )
                      ? input.appManagedTools?.questionFileSupport?.()
                      : undefined;
                    const reply = yield* parkOnQuestion(
                      decodeFolderlessAttemptQuestion({
                        requestId: event.requestId,
                        prompt,
                        options,
                        ...(questionnaire === undefined ? {} : { questionnaire }),
                        ...(support === undefined
                          ? {}
                          : {
                              attachmentKinds: support.readsImages ? ["text", "image"] : ["text"],
                              ...(support.readsImages && support.imageMediaTypes !== undefined
                                ? { imageMediaTypes: support.imageMediaTypes }
                                : {}),
                            }),
                      }),
                      requestSignal,
                    );
                    const result = questionToolResult(
                      questionnaire === undefined ? reply.answer : JSON.parse(reply.answer),
                      reply.files,
                    );
                    yield* callProvider(
                      connection.answerTool({
                        sessionId: input.attempt.providerSessionId,
                        requestId: event.requestId,
                        resultJson: JSON.stringify(result.result),
                        ...(result.images === undefined ? {} : { images: result.images }),
                        ...(result.questionFiles === undefined
                          ? {}
                          : { questionFiles: result.questionFiles }),
                        isError: false,
                      }),
                    );
                    yield* settleAnsweredAttempt(reply, event.requestId);
                    return;
                  }
                  const toolSet = recordedToolSet(input.toolEffects, input.appManagedTools);
                  const allowed = toolSet?.definitions.some(
                    (definition) => definition.name === event.toolName,
                  );
                  if (toolSet === undefined || allowed !== true) {
                    yield* callProvider(
                      connection.answerTool({
                        sessionId: input.attempt.providerSessionId,
                        requestId: event.requestId,
                        resultJson: JSON.stringify({ error: "tool-unavailable" }),
                        isError: true,
                      }),
                    );
                    return;
                  }
                  const toolAbort = new AbortController();
                  const toolSignal =
                    executionSignal === undefined
                      ? toolAbort.signal
                      : AbortSignal.any([executionSignal, toolAbort.signal]);
                  const appToolStartedAt = updatedAt();
                  yield* showAppTool(event, "started");
                  let appToolApprovalWaitMs = 0;
                  // App-owned work suspends the stalled-turn limit, so the call
                  // gets a deadline of its own: a tool that never returns ends
                  // the turn with a named cause instead of hanging it, whatever
                  // the limit is set to and when it is Off. An approval the call
                  // asks before it is dispatched pauses that deadline; Stop
                  // still ends the wait through the call's signal.
                  const deadline = toolCallDeadline(appManagedToolDeadlineMs);
                  const execution = yield* idle.during(
                    Effect.raceFirst(
                      Effect.tryPromise({
                        try: () =>
                          toolSet.execute({
                            name: event.toolName,
                            inputJson: event.inputJson,
                            signal: toolSignal,
                            toolCallId: event.requestId,
                            onApprovalWaitStarted: deadline.approvalWaitStarted,
                            onApprovalWait: (waitMs) => {
                              appToolApprovalWaitMs += waitMs;
                              deadline.approvalWaitEnded();
                            },
                          }),
                        catch: () =>
                          decodeFolderlessThreadFailure({
                            category: "failed",
                            message: "App-managed tool execution failed.",
                          }),
                      }).pipe(
                        Effect.catch((error) =>
                          Effect.gen(function* () {
                            if (executionSignal?.aborted) return;
                            if (toolAbort.signal.aborted) {
                              return yield* failTurn(
                                { code: decodeDiagnosticFailureCode("tool-timed-out") },
                                decodeFolderlessThreadFailure({
                                  category: "failed",
                                  message:
                                    "An app-managed tool call did not return before the turn deadline.",
                                }),
                              );
                            }
                            return yield* failTurn(
                              { code: decodeDiagnosticFailureCode("tool-failed") },
                              error,
                            );
                          }),
                        ),
                      ),
                      Effect.andThen(
                        deadline.expired,
                        Effect.gen(function* () {
                          toolAbort.abort();
                          return yield* failTurn(
                            { code: decodeDiagnosticFailureCode("tool-timed-out") },
                            decodeFolderlessThreadFailure({
                              category: "failed",
                              message:
                                "An app-managed tool call did not return before the turn deadline.",
                            }),
                          );
                        }),
                      ),
                    ),
                  );
                  if (executionSignal?.aborted || execution === undefined) return;
                  if (execution.outsideContent !== undefined) {
                    yield* markToolRow(
                      event.requestId,
                      event.toolName,
                      execution.outsideContent.labels,
                    );
                  }
                  // Only the digest reaches the step; the app itself is kept
                  // beside the call's record, under the same setting.
                  const connectorApp =
                    execution.isError === true || execution.connectorApp === undefined
                      ? undefined
                      : input.toolCallRecords?.connectorApp({
                          toolCallId: event.requestId,
                          app: execution.connectorApp,
                        });
                  if (connectorApp !== undefined) {
                    yield* foldToolSteps((before) =>
                      markThreadToolStepConnectorApp(
                        before,
                        { toolCallId: event.requestId, toolName: event.toolName, connectorApp },
                        stepLimit,
                      ),
                    );
                  }
                  const sentMessages = execution.sentMessages;
                  if (sentMessages !== undefined) {
                    yield* foldToolSteps((before) =>
                      markThreadToolStepSentMessages(
                        before,
                        { toolCallId: event.requestId, toolName: event.toolName, sentMessages },
                        stepLimit,
                      ),
                    );
                  }
                  const canvasPreview = execution.canvasPreview;
                  if (execution.isError !== true && canvasPreview !== undefined) {
                    yield* foldToolSteps((before) =>
                      markThreadToolStepCanvasPreview(
                        before,
                        {
                          toolCallId: event.requestId,
                          toolName: event.toolName,
                          canvasPreview,
                        },
                        stepLimit,
                      ),
                    );
                  }
                  // The run time is the actual execute interval minus any
                  // person wait the recorded call measured inside it. Without
                  // the recorded-call boundary a wait could sit inside the
                  // interval unseen, so no bounds are offered at all.
                  yield* showAppTool(
                    event,
                    execution.isError === true ? "failed" : "completed",
                    input.toolEffects === undefined
                      ? undefined
                      : {
                          startedAt: appToolStartedAt,
                          endedAt: updatedAt(),
                          ...(appToolApprovalWaitMs > 0
                            ? { approvalWaitMs: appToolApprovalWaitMs }
                            : {}),
                        },
                  );
                  const toolResult = loopCheck.earlyWarning
                    ? appendRepeatToolWarning(execution.result)
                    : execution.result;
                  const resultJson = boundedToolResultJson(toolResult);
                  input.toolCallRecords?.appTool({
                    toolCallId: event.requestId,
                    toolName: event.toolName,
                    inputJson: event.inputJson,
                    resultJson,
                  });
                  yield* callProvider(
                    connection.answerTool({
                      sessionId: input.attempt.providerSessionId,
                      requestId: event.requestId,
                      resultJson,
                      ...(execution.images === undefined ? {} : { images: execution.images }),
                      isError: execution.isError === true,
                    }),
                  );
                  return;
                }
                if (event.kind === "citation" && input.persistCitation !== undefined) {
                  const citationId = yield* input.persistCitation(event, selectedResearchBackend);
                  currentAttempt = {
                    ...currentAttempt,
                    citationIds: [...currentAttempt.citationIds, citationId],
                    updatedAt: updatedAt(),
                  };
                  yield* input.persistAttempt(currentAttempt);
                  return;
                }
                if (
                  event.kind === "child-agent-activity" &&
                  event.instanceId === input.providerInstanceId
                ) {
                  const childObservations = recordProviderChildObservation(
                    currentAttempt.childObservations,
                    event,
                  );
                  if (childObservations === currentAttempt.childObservations) return;
                  currentAttempt = { ...currentAttempt, childObservations, updatedAt: updatedAt() };
                  yield* input.persistAttempt(currentAttempt);
                  return;
                }
                if (event.kind === "task-progress") {
                  // Providers restate the whole plan as it moves; the attempt
                  // carries the latest list so a replayed attempt-updated is
                  // the full state, not a delta another event may never heal.
                  // The runtime vocabulary says "in-progress"; the persisted
                  // one says "running" — the transcript's own word.
                  const task: ThreadTaskProgress = {
                    taskId: event.taskId,
                    state: event.status === "in-progress" ? "running" : event.status,
                    summary: event.summary,
                    ...(event.runningSummary === undefined
                      ? {}
                      : { runningSummary: event.runningSummary }),
                  };
                  const nextTasks = upsertThreadTaskProgress(currentAttempt.tasks, task);
                  if (nextTasks === currentAttempt.tasks) {
                    if (turnedAwayTasks.size < MAX_THREAD_TASKS_PER_TURN)
                      turnedAwayTasks.set(task.taskId, task);
                    return;
                  }
                  currentAttempt = { ...currentAttempt, tasks: nextTasks, updatedAt: updatedAt() };
                  yield* input.persistAttempt(currentAttempt);
                  return;
                }
                if (event.kind === "task-list") {
                  const nextTasks = restateThreadTaskList(
                    currentAttempt.tasks,
                    event.taskIds,
                    turnedAwayTasks,
                  );
                  turnedAwayTasks.clear();
                  if (nextTasks === currentAttempt.tasks) return;
                  currentAttempt = { ...currentAttempt, tasks: nextTasks, updatedAt: updatedAt() };
                  yield* input.persistAttempt(currentAttempt);
                  return;
                }
                if (
                  event.kind === "tool-start" ||
                  event.kind === "tool-progress" ||
                  event.kind === "tool-success" ||
                  event.kind === "tool-failure"
                ) {
                  const callTiming =
                    event.kind === "tool-success" || event.kind === "tool-failure"
                      ? turnTiming.callEnded({
                          toolCallId: event.toolCallId,
                          occurredAt: event.occurredAt,
                          ...(eventProvenance === undefined ? {} : { provenance: eventProvenance }),
                        })
                      : undefined;
                  yield* foldToolSteps((before) =>
                    recordThreadToolStep(before, event, stepLimit, callTiming),
                  );
                  return;
                }
                if (event.kind === "waiting") {
                  const closed = turnTiming.closeReasoningAt(event.occurredAt);
                  if (closed !== undefined) yield* noteReasoningTotal(closed);
                  // A runtime that went away answers to nobody afterwards. Kept
                  // as waiting, the reply held the thread and its queue with
                  // nothing to answer, stop or try again.
                  providerEndedTurn = true;
                  return yield* failTurn(
                    {
                      code: decodeDiagnosticFailureCode("provider-failed"),
                      message: AGENT_STOPPED_REPLY,
                    },
                    decodeFolderlessThreadFailure({
                      category: "failed",
                      message: AGENT_STOPPED_REPLY,
                    }),
                  );
                }
                if (event.kind === "user-input-request") {
                  if (parkedQuestionRequestId !== undefined) {
                    // The turn parks on one question at a time; a second
                    // concurrent one cannot both be answered from one
                    // surface. A multi-question set queues behind the park and
                    // is asked right after its predecessor is answered, so
                    // this interrupt is only for genuinely concurrent asks.
                    yield* interrupt;
                    return;
                  }
                  const reply = yield* parkOnQuestion(
                    decodeFolderlessAttemptQuestion({
                      requestId: event.requestId,
                      prompt: withHiddenChoices(
                        boundedQuestionText(event.prompt),
                        event.options.length - MAX_ATTEMPT_QUESTION_OPTIONS,
                      ),
                      ...(event.questionnaire === undefined
                        ? {}
                        : { questionnaire: event.questionnaire }),
                      options: event.options
                        .slice(0, MAX_ATTEMPT_QUESTION_OPTIONS)
                        .map((option) => ({
                          label: boundedQuestionText(option.label),
                          ...(option.description === undefined
                            ? {}
                            : { description: boundedQuestionText(option.description) }),
                        })),
                      ...(event.questionIndex === undefined || event.questionCount === undefined
                        ? {}
                        : {
                            questionIndex: event.questionIndex,
                            questionCount: event.questionCount,
                          }),
                      ...(event.secret === true ? { secret: true } : {}),
                    }),
                  );
                  yield* callProvider(
                    connection.answerUserInput({
                      sessionId: input.attempt.providerSessionId,
                      requestId: event.requestId,
                      answer: reply.answer,
                    }),
                  );
                  yield* settleAnsweredAttempt(
                    reply,
                    event.requestId,
                    event.secret === true ? true : undefined,
                  );
                  return;
                }
                if (event.kind === "completed") {
                  const closed = turnTiming.closeReasoningAt(event.occurredAt);
                  if (closed !== undefined) yield* noteReasoningTotal(closed);
                  if (currentAttempt.outcome === "queued") {
                    yield* persistOutcome("streaming");
                  }
                  if (currentAttempt.responseRefs.length === 0 || !sawVisibleResponse) {
                    return yield* failTurn(
                      { code: decodeDiagnosticFailureCode("no-visible-reply") },
                      decodeFolderlessThreadFailure({
                        category: "failed",
                        message: "The provider completed without a visible reply.",
                      }),
                    );
                  }
                  currentAttempt = {
                    ...transitionFolderlessAttempt(currentAttempt, {
                      outcome: "completed",
                      updatedAt: updatedAt(),
                    }),
                    ...(sawUsage
                      ? {
                          usage: {
                            inputTokens: actualInputTokens,
                            outputTokens: actualOutputTokens,
                          },
                        }
                      : {}),
                  };
                  if (event.stopReason === "max-tokens") outputLimited = true;
                  const prediction = input.prediction;
                  const nativeNextMessages =
                    !outputLimited && prediction !== undefined
                      ? yield* Effect.promise(() =>
                          prediction.read(connection, input.attempt.providerSessionId),
                        )
                      : undefined;
                  yield* input.persistAttempt(currentAttempt);
                  terminalOutcome = "completed";
                  providerEndedTurn = true;
                  yield* observeCompleted(nativeNextMessages);
                  return;
                }
                if (event.kind === "interrupted") {
                  const closed = turnTiming.closeReasoningAt(event.occurredAt);
                  if (closed !== undefined) yield* noteReasoningTotal(closed);
                  if (
                    !boundary.stopRequested &&
                    terminalOutcome !== "cancelled" &&
                    answeredApprovalRequests.count > 0 &&
                    sawVisibleResponse &&
                    currentAttempt.responseRefs.length > 0
                  ) {
                    // Codex reports declined native tools as a user interrupt.
                    // Keep the already-visible Chat reply instead of a Retry card.
                    if (currentAttempt.outcome === "queued") {
                      yield* persistOutcome("streaming");
                    }
                    currentAttempt = {
                      ...transitionFolderlessAttempt(currentAttempt, {
                        outcome: "completed",
                        updatedAt: updatedAt(),
                      }),
                      ...(sawUsage
                        ? {
                            usage: {
                              inputTokens: actualInputTokens,
                              outputTokens: actualOutputTokens,
                            },
                          }
                        : {}),
                    };
                    yield* input.persistAttempt(currentAttempt);
                    terminalOutcome = "completed";
                    providerEndedTurn = true;
                    yield* observeCompleted();
                    return;
                  }
                  yield* persistOutcome("interrupted", {
                    code: decodeDiagnosticFailureCode("interrupted"),
                  });
                  terminalOutcome = "interrupted";
                  providerEndedTurn = true;
                  return yield* Effect.fail(
                    decodeFolderlessThreadFailure({
                      category: "interrupted",
                      message: event.message,
                    }),
                  );
                }
                if (event.kind === "failed") {
                  const closed = turnTiming.closeReasoningAt(event.occurredAt);
                  if (closed !== undefined) yield* noteReasoningTotal(closed);
                  return yield* persistProviderFailure(event.failure);
                }
              }),
            ),
          ),
        send: Effect.gen(function* () {
          if (input.signal?.aborted || terminalOutcome !== undefined) {
            yield* cancelOwnedSession();
            return yield* Effect.fail(
              decodeFolderlessThreadFailure({
                category: "interrupted",
                message: "Turn was cancelled.",
              }),
            );
          }
          if (input.inputsCurrent?.() === false) {
            yield* cancelOwnedSession();
            return yield* Effect.fail(
              decodeFolderlessThreadFailure({
                category: "unavailable",
                message:
                  "The original continuation inputs are no longer available. No prompt was sent.",
              }),
            );
          }
          timing = startTurnMetrics(clock());
          promptSent = true;
          // A runtime that keeps its own conversation already holds the
          // standing context an earlier completed turn of this session carried.
          const context =
            input.driver.conversationOwnership === "provider"
              ? heldTurnContext.forTurn({
                  sessionId: input.attempt.providerSessionId,
                  resumed: input.resumeCursor !== undefined,
                  context: input.context,
                }).context
              : (input.context ?? []);
          const notes = readConnectorAppNotes(connectorAppNotes, String(input.thread.id));
          yield* connection
            .send({
              sessionId: input.attempt.providerSessionId,
              prompt: input.prompt,
              context: [...context, ...notes],
              attachments: [...input.attachments],
              tools: [...(input.appManagedTools?.definitions ?? [])],
              ...providerWebSearchAtSend(input.appManagedTools, input.attempt.providerSessionId),
            })
            .pipe(Effect.catch(persistProviderFailure));
          input.onPromptSent?.();
        }),
      });

      const exit = yield* Effect.exit(
        boundary.run({
          execution: collect.pipe(Effect.flatMap(Fiber.join)),
          expired: idle.expired,
          stallAction,
          onStall: () =>
            idleLimitMs === null
              ? Effect.void
              : recordStallNotice(idleLimitMs).pipe(Effect.catch(() => Effect.void)),
          interrupt: () => interrupt,
        }),
      );
      if (exit._tag === "Success") {
        if (exit.value.kind === "cancelled") {
          yield* recordCancellation();
        } else if (exit.value.kind === "timeout") {
          yield* persistOutcome("interrupted", {
            code: decodeDiagnosticFailureCode("timed-out"),
          });
          terminalOutcome = "interrupted";
          return yield* Effect.fail(
            decodeFolderlessThreadFailure({
              category: "interrupted",
              message: "Turn timed out after provider inactivity.",
            }),
          );
        }
      }
      if (exit._tag === "Failure") {
        // A provider failure that left a connection call inside the event
        // loop still names its cause. The mark is what keeps a Chat failure
        // with the same category, such as a journal write, from being
        // recorded as a provider incident. An outcome the runner already
        // chose is left alone.
        const providerFailure = Option.getOrUndefined(Cause.findErrorOption(exit.cause));
        if (terminalOutcome === undefined && hasProviderFailureProvenance(providerFailure)) {
          return yield* persistProviderFailure(providerFailure);
        }
        if (terminalOutcome === undefined) {
          yield* persistAmbiguousRecovery();
        }
        // A refused continuation closes its unused session too. Keep the
        // refusal's explanation unless the person actually asked to stop.
        if (terminalOutcome === "cancelled" && boundary.stopRequested) {
          return yield* Effect.fail(
            decodeFolderlessThreadFailure({
              category: "interrupted",
              message: "Turn was cancelled.",
            }),
          );
        }
        return yield* Effect.failCause(exit.cause);
      }

      if (terminalOutcome === undefined) {
        yield* persistAmbiguousRecovery();
        return yield* Effect.fail(
          decodeFolderlessThreadFailure({
            category: ambiguousRecovery === "waiting" ? "waiting" : "interrupted",
            message: "Provider turn ended without a terminal outcome.",
          }),
        );
      }
      if (terminalOutcome === "cancelled") {
        return yield* Effect.fail(
          decodeFolderlessThreadFailure({
            category: "interrupted",
            message: "Turn was cancelled.",
          }),
        );
      }
      if (terminalOutcome === "waiting") {
        return yield* Effect.fail(
          decodeFolderlessThreadFailure({
            category: "waiting",
            message: "Provider is waiting.",
          }),
        );
      }
    }).pipe(
      Effect.mapError((error): FolderlessThreadFailure => {
        if (isFolderlessThreadFailure(error)) return error;
        if (isProviderFailure(error)) return mapProviderFailure(error);
        return decodeFolderlessThreadFailure({
          category: "unavailable",
          message: "Turn failed.",
        });
      }),
    );
  }
}

/**
 * How a turn stopped, from the outcome the attempt settled on. An interruption
 * the person asked for is a cancel; one the host or provider caused is a failure.
 */
function stopReasonOf(
  outcome: FolderlessAttemptOutcome | undefined,
  cancelRequested: boolean | undefined,
  outputLimited = false,
): TurnStopReason {
  switch (outcome) {
    case "completed":
      return outputLimited ? "max-tokens" : "end-of-turn";
    case "cancelled":
      return "cancelled";
    case "interrupted":
      return cancelRequested === true ? "cancelled" : "failed";
    case "waiting":
      return "waiting";
    default:
      return "failed";
  }
}
