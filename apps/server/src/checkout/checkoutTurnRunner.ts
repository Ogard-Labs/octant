import { agentStoppedEarly } from "@octant/domain/turn-outcome-words";
import { THREAD_STOP_MESSAGES } from "@octant/contracts/thread-responses";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { NativePromptPrediction } from "../followUps/nativePromptPrediction";
import { beginSandboxTurn } from "../process/sandboxRuntimePolicy";
import { isStorageToolName } from "../storage/storageTools";
import type { ConnectorAppCapture } from "../persistence/threadConnectorAppStore";
import type { ProviderServerPlacement, ProviderRuntimeScratch } from "@octant/provider-sdk/driver";
import type { ProviderContextBlock, Questionnaire } from "@octant/contracts";
import { readConnectorAppNotes } from "../persistence/threadConnectorAppNoteStore";
import type { StalledTurnScope } from "../providers/turnBudget";
import { isAbsolute } from "node:path";
import {
  DEFAULT_THREAD_TOOL_STEPS_PER_TURN,
  decodeCodeRelativePath,
  type ThreadWithCheckout,
  type PermissionPersistence,
  type ProviderContextBreakdown,
  type ProviderDriverKind,
  type ProviderFailure,
  type ProviderInstanceId,
  type ProviderNativeSetup,
  type ProviderProposedPlan,
  type ProviderRuntimeEvent,
  type ProviderResumeCursor,
  type ProviderUsageLimit,
  type ThreadCallTiming,
  type ThreadForgeReference,
  type ThreadPublishedPage,
  type ThreadCanvasPreviewReceipt,
  type ThreadConnectorAppReceipt,
  type ThreadRoutineReceipt,
  type ThreadSentMessageReceipts,
  type ToolOutsideContentMark,
  type TurnLoopNotice,
  type TurnStallNotice,
  type TurnStopReason,
  type UsageCost,
  UtcTimestamp,
} from "@octant/contracts";
import {
  appendRepeatToolWarning,
  decideTurnStallAction,
  INITIAL_TURN_LOOP_STATE,
  ledgerUsageCost,
  observeTurnMetrics,
  observeTurnRuntimeEvent,
  providerAvailabilityFromFailure,
  startTurnMetrics,
  turnRuntimeEventBudget,
} from "@octant/domain";
import {
  FULL_ACCESS_SANDBOX_UNSUPPORTED,
  outsideContentRecordedOnly,
  refusesFullAccessSandbox,
} from "@octant/domain/guardrail-policy";
import { summarizeStepArgument } from "@octant/domain/live-turn-policy";
import type { RuntimeForgeChangeObserver } from "../shield/runtimeForgeChanges";
import { Duration, Effect, Fiber, Schema, Scope, Stream } from "effect";
import type {
  ProviderAcquireInput,
  ProviderConnection,
  ProviderSessionHandle,
  ProviderBackgroundSummarySpend,
  ProviderWakeupSchedule,
} from "@octant/provider-sdk/driver";
import { summarizeTurnEnd, type TurnEndSummary } from "../metrics/turnEnd";
import { octantWindowBreakdown, type CheckoutTurnContextAccount } from "./checkoutTurnContext";
import type { ProviderRequestWait } from "./providerRequestWait";
import { TurnCompactions, type AutomaticCompactionSighting } from "../context/automaticCompaction";
import {
  NO_RUNTIME_OUTSIDE_CONTENT_MARKS,
  RUNTIME_OUTSIDE_CONTENT_AUTO_REVIEW_STOP,
  RUNTIME_OUTSIDE_CONTENT_REFUSAL,
  type RuntimeOutsideContentMarking,
} from "../context/runtimeOutsideContentMark";
import type { LiveTurnTracker } from "../liveTurn/liveTurnRegistry";
import { providerWebSearchAtSend, type AppManagedToolSet } from "../providers/appManagedToolSet";
import { recordedToolSet, type TurnToolEffects } from "../toolEffects/toolEffectLedger";
import {
  isTerminalTurnEvent,
  observeCompletedTurn,
  type TurnCompletionObserver,
  waitForTurnStop,
} from "../providers/providerEventDelivery";
import { makeTurnInterrupt, TurnBoundary } from "../providers/turnBoundary";
import {
  AnsweredRequests,
  countsTowardTurnEventBudget,
  DEFAULT_PROVIDER_TOOL_CALL_PAUSE_LIMIT_MS,
  DEFAULT_STALLED_TURN_LIMIT_MS,
  makeEventLoopShare,
  makeIdleTimeout,
  makeStreamedOutputBudget,
  makeTurnTextParagraphs,
  MAX_REMEMBERED_ANSWERED_REQUESTS,
  MAX_TURN_STREAMED_OUTPUT_BYTES,
  sanitizeLoopNoticeToolName,
  STREAMED_OUTPUT_TRUNCATION_MARKER,
} from "../providers/turnBudget";
import type { CredentialLaunchPosture } from "../providers/providerOwnChannels";

export const MAX_CHECKOUT_TURN_EVENT_BYTES = 64 * 1024;
const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);
const MAX_CHECKOUT_TURN_INPUT_BYTES = MAX_CHECKOUT_TURN_EVENT_BYTES * 4;
const MAX_CHECKOUT_TURN_FIELD_BYTES = 8 * 1024;
const MAX_CHECKOUT_TURN_INPUT_ITEMS = 64;
// Discrete events only (tool calls, approvals, file changes); streaming
// deltas are exempt. Agentic turns routinely run hundreds of tool calls.
// Inactivity window, not a wall clock: a turn lives as long as the provider
// keeps producing events. Long-running tools (test suites, builds) can be
// silent for minutes.

export type CheckoutTurnOutcome = "completed" | "waiting" | "interrupted" | "failed";

/** What a provider's own failure says about the stop, carried onto the turn's failure. */
type ProviderStopFacts = Pick<
  ProviderFailure,
  "usageLimit" | "retryAfterMs" | "toolCatalogHandoffRequired"
> & { readonly providerCategory?: ProviderFailure["category"] };

export interface CheckoutTurnFailure {
  readonly category: Exclude<CheckoutTurnOutcome, "completed">;
  readonly message: string;
  /**
   * The provider could not take the work: its usage limit, or an outage
   * (refused connection, 5xx, overloaded, timeout). Read by a coordinator
   * worker's Continue on the fallback; a turn's own refusals never set it.
   */
  readonly availability?: "usage-limit" | "down";
  readonly retryAfterMs?: number;
  /** The provider's usage-limit signal, when stopping this turn was one. */
  readonly usageLimit?: ProviderUsageLimit;
  /**
   * The provider refused to resume this thread's saved session — the session
   * no longer belongs to this Project. The turn parks `waiting` on it, and
   * the recovery the transcript offers keys on this fact rather than on the
   * absence of a request or a limit.
   */
  readonly resumeRefused?: true;
  readonly toolCatalogHandoffRequired?: true;
}

export interface CodeProviderAcquireInput extends ProviderAcquireInput {
  readonly mode: typeof THREAD_ROUTE.checkout;
  readonly permissionPersistence: PermissionPersistence;
  /**
   * The posture the session will start on, from the same values as its start
   * options, for the host's kept-session credential check. Not a driver
   * input: the host strips it before acquiring.
   */
  readonly credentialPosture: CredentialLaunchPosture;
}

export interface CodeProviderPort {
  readonly acquire: (
    input: CodeProviderAcquireInput,
  ) => Effect.Effect<ProviderConnection, ProviderFailure, Scope.Scope>;
}

export interface CodeObservationReconciliation {
  readonly status: "confirmed" | "not-confirmed" | "waiting";
  readonly summary: string;
}

export interface CodeObservationInput {
  readonly checkoutRoot: string;
  readonly claim: ProviderRuntimeEvent;
  readonly authority: Pick<ThreadWithCheckout, "executionPolicy" | "permissionPersistence">;
}

export interface CodeProviderEventSanitizerInput {
  readonly checkoutRoot: string;
  readonly event: ProviderRuntimeEvent;
}

export type CheckoutTurnEventCategory =
  | "reasoning"
  | "message"
  | "tool"
  | "approval"
  | "review"
  | "question"
  | "observation"
  | "task-progress"
  | "task-list"
  | "usage"
  | "provider-limit"
  | "child-activity"
  | "citation"
  | "research"
  | "completion"
  | "retry"
  | "runtime-turn"
  | "waiting"
  | "interruption"
  | "failure";

export interface CheckoutTurnEvent {
  readonly category: CheckoutTurnEventCategory;
  readonly requiresUser?: boolean;
  /** An approval that asks to change the thread's level rather than to run a tool. */
  readonly levelChange?: {
    readonly kind: "enter-plan" | "exit-plan";
    readonly plan?: string;
    readonly structuredPlan?: ProviderProposedPlan;
  };
  /** The driver can keep an allow of this approval for the provider session. */
  readonly sessionAnswer?: "offered" | "only";
  readonly childObservation?: Extract<ProviderRuntimeEvent, { kind: "child-agent-activity" }>;
  readonly providerKind: ProviderRuntimeEvent["kind"];
  readonly instanceId: ProviderInstanceId;
  readonly sessionId: ProviderRuntimeEvent["sessionId"];
  readonly sequence: number;
  readonly occurredAt: ProviderRuntimeEvent["occurredAt"];
  readonly text?: string;
  /** The provider's wording while a task runs; only on `task-progress`. */
  readonly runningText?: string;
  readonly requestId?: string;
  /** The labels a provider question offers; absent on every other category. */
  readonly options?: ReadonlyArray<string>;
  readonly questionnaire?: Questionnaire;
  /** The question asks for a secret, answered masked and never recorded; only on `question`. */
  readonly secret?: true;
  /** The ids a restated plan still lists, in order; only on `task-list`. */
  readonly taskIds?: ReadonlyArray<string>;
  readonly toolCallId?: string;
  readonly toolName?: string;
  /**
   * What a started tool was asked to do, as the runtime named it: on a `tool`
   * start, or on the progress that names a streamed start's call once its
   * input arrived. `text` is the call's progress or result wording.
   */
  readonly argument?: string;
  /**
   * Set when the adapter folded stored or replayed output into this event:
   * `occurredAt` names the batch, not the instant, so timing ignores it.
   */
  readonly synthesized?: true;
  /** The provider reviewer's verdict and reason; only on `review`. */
  readonly reason?: string;
  readonly verdict?: "allow" | "deny";
  readonly riskLevel?: "low" | "medium" | "high" | "critical";
  /** A page a finished tool call published outside this host. */
  readonly published?: ThreadPublishedPage;
  /** The pull requests and issues a finished tool call wrote to or read. */
  readonly forgeReferences?: ReadonlyArray<ThreadForgeReference>;
  /** The finished call's result brought outside content into the thread. */
  readonly outsideContent?: ToolOutsideContentMark;
  /** The routine the finished call created. */
  readonly routine?: ThreadRoutineReceipt;
  /** The messages the call sent to other threads, refused ones too. */
  readonly sentMessages?: ThreadSentMessageReceipts;
  /** The Canvas version the finished call previewed. */
  readonly canvasPreview?: ThreadCanvasPreviewReceipt;
  /** The connector app the finished call's tool named. */
  readonly connectorApp?: ThreadConnectorAppReceipt;
  /**
   * The host-measured execute interval for an app-managed call that ended.
   * Bounds come from the recorded call itself — the interval immediately
   * around `execute` — never from the provider request or answer stamps,
   * which sit outside the measured call.
   */
  readonly callTiming?: ThreadCallTiming;
  readonly status?: string;
  readonly path?: string;
  readonly change?: string;
  readonly inputTokens?: number;
  readonly cacheReadInputTokens?: number;
  readonly cacheWriteInputTokens?: number;
  readonly reasoningTokens?: number;

  readonly outputTokens?: number;
  readonly costUsd?: number;
  /** The ledger's price for the turn, fixed with the report it came from. */
  readonly cost?: UsageCost;
  readonly contextWindow?: number;
  readonly contextTokens?: number;
  readonly autoCompactThreshold?: number;
  readonly contextBreakdown?: ProviderContextBreakdown;
  readonly utilization?: number;
  readonly resetsAt?: string;
  readonly attempt?: number;
  readonly maxAttempts?: number;
  readonly delayMs?: number;
  readonly providerClaimIsMutationProof?: false;
  readonly reconciliation?: CodeObservationReconciliation;
  readonly executionPolicy?: ThreadWithCheckout["executionPolicy"];
  readonly permissionPersistence?: PermissionPersistence;
  /** Where the turn ends in the runtime's own session; only on `completion`. */
  readonly nativeAnchor?: string;
}

/** The live command, shutdown and runner share these calls for this turn only. */
export interface CheckoutTurnSession {
  readonly settling: boolean;
  readonly connection: ProviderConnection;
  readonly interrupt: Effect.Effect<void>;
  readonly stop: Effect.Effect<void, ProviderFailure>;
}

export interface CheckoutTurnRunnerInput {
  readonly onProviderAcquired?: (session: CheckoutTurnSession) => void;
  readonly thread: ThreadWithCheckout;
  readonly sessionId: ProviderRuntimeEvent["sessionId"];
  readonly checkoutRoot: string;
  readonly providerRoot?: string;
  /** The Project's extra folders, granted what the checkout is granted. */
  readonly extraFolders?: ReadonlyArray<string>;
  /** The thread's attachments folder, which the session reads and never writes. */
  readonly attachmentsFolder?: string;
  /** Where the thread's runtime keeps its own scratch. */
  readonly runtimeScratch?: ProviderRuntimeScratch;
  /** The server a server Project's runtime runs on, for a runtime that runs there. */
  readonly serverPlacement?: ProviderServerPlacement;
  readonly prompt: string;
  readonly resumeCursor?: ProviderResumeCursor;
  readonly onSessionReady?: (
    handle: ProviderSessionHandle,
  ) => Effect.Effect<void, CheckoutTurnFailure>;
  /** Journals a repeated-tool loop notice or Strict stop on this turn. */
  readonly onLoopNotice?: (notice: TurnLoopNotice) => Effect.Effect<void, CheckoutTurnFailure>;
  /** Journals a silent-turn stall notice on this turn outside Strict. */
  readonly onStallNotice?: (notice: TurnStallNotice) => Effect.Effect<void, CheckoutTurnFailure>;
  readonly provider: CodeProviderPort;
  /** The thread's runtime, for the sandbox-at-Full-access refusal; absent refuses a sandboxed thread. */
  readonly providerDriverKind?: ProviderDriverKind;
  readonly context?: Parameters<ProviderConnection["send"]>[0]["context"];
  readonly attachments?: Parameters<ProviderConnection["send"]>[0]["attachments"];
  readonly appManagedTools?: AppManagedToolSet;
  /**
   * The turn's record of tool calls about to take effect: each call the host
   * runs is journaled before it runs and settled after, and the runtime's own
   * tool reports are recorded as they are read. A restart reads it to tell
   * whether the turn it cut off left a call nobody saw finish.
   */
  readonly toolEffects?: TurnToolEffects;
  /** Keeps a connector call's app and answers the receipt its step carries. */
  readonly keepConnectorApp?: (call: {
    readonly toolCallId: string;
    readonly app: ConnectorAppCapture;
  }) => ThreadConnectorAppReceipt | undefined;
  /**
   * What this turn sends inside its prompt and what the session already held,
   * counted for the window of a runtime that reports no categories.
   */
  readonly contextAccount?: CheckoutTurnContextAccount;
  /**
   * Told of each compaction the runtime made by itself during this turn, so
   * the thread's context ledger can record it. A requested compaction never
   * runs inside a turn and is journaled by the command that asked for it.
   */
  readonly onAutomaticCompaction?: (sighting: AutomaticCompactionSighting) => void;
  /**
   * Whether the harness's native reviewer may answer approval prompts for
   * this turn. The caller computes this from the thread's `autoApprove` flag,
   * the provider's `harnessAutoReview` capability, and the thread's taint
   * status. When `false` or absent, the driver runs in its default
   * permission mode and Octant's own gate answers every prompt.
   */
  readonly harnessAutoReviewEnabled?: boolean;
  /** Strict for this launch, as the host resolved it; absent is Strict. */
  readonly strict?: boolean;
  /** What the session may load of the provider's own setup; absent keeps it all off. */
  readonly nativeSetup?: ProviderNativeSetup;
  readonly prediction?: NativePromptPrediction | undefined;
  /** The host's schedule for this thread's wake-ups; absent offers the runtime none. */
  readonly wakeups?: ProviderWakeupSchedule;
  /** The thread's spend ceiling for a summary the runtime prepares ahead of time. */
  readonly backgroundSummarySpend?: ProviderBackgroundSummarySpend;
  /**
   * The runtime started this turn by itself in the thread's kept session
   * (a background task ended or a watch reported). The turn attaches to what
   * the runtime is already running instead of sending the prompt, which
   * only records why the turn exists.
   */
  readonly runtimeTurn?: true;
  /**
   * Records that the runtime's own web search, page fetch, or hosted tool put
   * outside content in front of the model. Without it such a call stops the
   * turn.
   */
  readonly outsideContentMarks?: RuntimeOutsideContentMarking;
  /**
   * Journals each push or pull-request change the runtime's own shell starts,
   * flagging a hard line at Full access; the runtime reports a command only
   * as it starts, so this records and never stops one.
   */
  readonly forgeChanges?: RuntimeForgeChangeObserver;
  /** Told of every runtime event, for Octant Shield's record of remote commands. */
  readonly observeRemoteCommand?: (event: ProviderRuntimeEvent) => void;
  readonly sanitizeProviderEvent: (
    input: CodeProviderEventSanitizerInput,
  ) => Effect.Effect<ProviderRuntimeEvent, CheckoutTurnFailure>;
  readonly reconcileObservation: (
    input: CodeObservationInput,
  ) => Effect.Effect<CodeObservationReconciliation, CheckoutTurnFailure>;
  readonly persistEvent: (event: CheckoutTurnEvent) => Effect.Effect<void, CheckoutTurnFailure>;
  /**
   * A failed outcome travels with the reason that produced it. Observed: a
   * turn that failed before the provider said anything was journaled as
   * `failed` alone, and the transcript could only say "The provider turn
   * failed" for it.
   */
  readonly persistOutcome: (
    outcome: CheckoutTurnOutcome,
    failure?: CheckoutTurnFailure,
  ) => Effect.Effect<void, CheckoutTurnFailure>;
  readonly signal?: AbortSignal;
  /**
   * Told once the provider has accepted this turn's prompt and context. A
   * turn that is refused, cancelled, or fails before then never calls it, so
   * whatever the context carried is known not to have reached a provider.
   */
  readonly onPromptSent?: () => void;
  readonly inputsCurrent?: () => boolean;
  /** Observes a completed reply with its full text, the tool calls it made, and how the turn ran. */
  readonly onTurnCompleted?: TurnCompletionObserver;
  /** Told once when the turn is over, whatever its outcome, with what it cost and how it ran. */
  readonly onTurnEnded?: (turn: TurnEndSummary) => void;
  readonly onHostAsk?: () => void;
  /** The provider's requests the person has yet to answer; the turn is not silent while one waits. */
  readonly requestWait?: ProviderRequestWait;
  /** Tells the navigation read what the running turn is doing, from its start to its end. */
  readonly liveTurn?: LiveTurnTracker;
  /** The wall clock the turn is timed against. */
  readonly clock?: () => string;
}

export interface CheckoutTurnRunnerOptions {
  /**
   * A fixed number of discrete (non-delta) provider events per turn, for a
   * caller with no host setting to read. Without it the budget follows the
   * person's tool-step limit for the level the turn runs at.
   */
  readonly maxEvents?: number;
  /**
   * The tool-step limit for a turn at the given level, `undefined` when it is
   * off. Read as each turn starts. Absent keeps the default limit below Full
   * access and no limit at Full access.
   */
  readonly toolStepLimit?: (fullAccess: boolean) => number | undefined;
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
  /** Most streamed text and reasoning bytes per turn. */
  readonly maxStreamedOutputBytes?: number;
  /** A fixed stalled-turn limit, for a caller with no host setting to read. */
  readonly timeoutMs?: number;
  /**
   * The notes connector apps left for the model in a thread, framed as
   * outside content, read as each turn's prompt is sent.
   */
  readonly connectorAppNotes?: (threadId: string) => ReadonlyArray<ProviderContextBlock>;
}

export class CheckoutTurnRunner {
  readonly #maxEvents: number | undefined;
  readonly #toolStepLimit: (fullAccess: boolean) => number | undefined;
  readonly #stalledTurnLimitMs: (turn: StalledTurnScope) => number | null;
  readonly #providerToolCallPauseLimitMs: () => number | null;
  readonly #maxStreamedOutputBytes: number;
  readonly #connectorAppNotes: CheckoutTurnRunnerOptions["connectorAppNotes"];

  constructor(options: CheckoutTurnRunnerOptions = {}) {
    this.#maxEvents = options.maxEvents;
    this.#connectorAppNotes = options.connectorAppNotes;
    this.#toolStepLimit =
      options.toolStepLimit ??
      ((fullAccess) => (fullAccess ? undefined : DEFAULT_THREAD_TOOL_STEPS_PER_TURN));
    this.#maxStreamedOutputBytes = options.maxStreamedOutputBytes ?? MAX_TURN_STREAMED_OUTPUT_BYTES;
    const fixedLimitMs = options.timeoutMs ?? DEFAULT_STALLED_TURN_LIMIT_MS;
    this.#stalledTurnLimitMs = options.stalledTurnLimitMs ?? (() => fixedLimitMs);
    this.#providerToolCallPauseLimitMs =
      options.providerToolCallPauseLimitMs ?? (() => DEFAULT_PROVIDER_TOOL_CALL_PAUSE_LIMIT_MS);
  }

  run(input: CheckoutTurnRunnerInput): Effect.Effect<void, CheckoutTurnFailure, Scope.Scope> {
    const maxEvents =
      this.#maxEvents ??
      turnRuntimeEventBudget(this.#toolStepLimit(input.thread.executionPolicy === "full-access")) ??
      Number.POSITIVE_INFINITY;
    const stalledTurnLimitMs = this.#stalledTurnLimitMs;
    const providerToolCallPauseLimitMs = this.#providerToolCallPauseLimitMs;
    const streamedOutput = makeStreamedOutputBudget(this.#maxStreamedOutputBytes);
    const connectorAppNotes = this.#connectorAppNotes;

    return Effect.gen(function* () {
      yield* Effect.addFinalizer(() =>
        Effect.promise(async () => {
          await input.appManagedTools?.close?.();
        }).pipe(Effect.catchCause(() => Effect.logWarning("App-managed tool cleanup failed."))),
      );
      let outcome: CheckoutTurnOutcome | undefined;
      let outputLimited = false;
      const clock = input.clock ?? (() => new Date().toISOString());
      const turnStartedAt = clock();
      // Re-based when the prompt is sent, so the wait for a first token never
      // includes starting the provider's session.
      let timing = startTurnMetrics(turnStartedAt);
      input.liveTurn?.begin(turnStartedAt);
      const endOfTurn = (stopReason: TurnStopReason) =>
        summarizeTurnEnd({
          metrics: timing,
          stopReason,
          startedAt: turnStartedAt,
          endedAt: clock(),
        });
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          input.liveTurn?.end(outcome === "completed" ? "completed" : "stopped");
          try {
            input.onTurnEnded?.(
              endOfTurn(
                outcome === "completed" && outputLimited ? "max-tokens" : stopReasonOf(outcome),
              ),
            );
          } catch {
            // Measuring a turn never decides how it ends.
          }
        }),
      );
      let handledEvents = 0;
      let unresolvedReconciliation = false;
      const toolNames = new Map<string, string>();
      let providerCompleted = false;
      let responseText = "";
      const answeredToolRequests = new AnsweredRequests();

      const boundary = new TurnBoundary(input.signal);
      // Keep a claimed journal write intact through outer scope interruption.
      const persistOutcome = (next: CheckoutTurnOutcome, failure?: CheckoutTurnFailure) =>
        Effect.uninterruptible(
          Effect.gen(function* () {
            if (outcome !== undefined) return;
            boundary.beginSettlement();
            outcome = next;
            yield* input.persistOutcome(next, failure);
          }),
        );

      const fail = (
        next: Exclude<CheckoutTurnOutcome, "completed">,
        message: string,
        limit?: ProviderStopFacts,
        resumeRefused?: true,
      ) =>
        Effect.gen(function* () {
          const failure = checkoutTurnFailure(next, message, limit, resumeRefused);
          yield* persistOutcome(next, failure);
          return yield* Effect.fail(failure);
        });

      if (input.signal?.aborted) {
        return yield* fail("interrupted", THREAD_STOP_MESSAGES.beforeLaunch);
      }
      if (
        input.thread.lifecycle !== "active" ||
        !isAbsolute(input.checkoutRoot) ||
        input.checkoutRoot.includes("\0")
      ) {
        return yield* fail("failed", "Turn authority is invalid.");
      }
      // A thread that asked for the sandbox at Full access never runs open on a
      // runtime that cannot keep it.
      if (
        refusesFullAccessSandbox({
          access: input.thread,
          driverKind: input.providerDriverKind,
        })
      ) {
        return yield* fail("failed", FULL_ACCESS_SANDBOX_UNSUPPORTED);
      }
      const sandboxAdmission = beginSandboxTurn({
        threadId: String(input.thread.id),
        projectId: String(input.thread.projectId),
        mode: THREAD_ROUTE.checkout,
        root: input.checkoutRoot,
        provider: input.providerDriverKind ?? "unknown",
      });
      if (sandboxAdmission.status === "refused")
        return yield* fail("failed", sandboxAdmission.message);
      const sandboxTurn = sandboxAdmission.turn;
      yield* Effect.addFinalizer(() =>
        Effect.promise(async () => {
          await sandboxTurn.end();
        }),
      );
      const sandboxPolicy = sandboxTurn.selection;
      // The session start's Strict value and kept sandbox, read once so the
      // start below and the kept session's credential posture agree. The
      // sandbox turn decides them, not the thread's own Strict value; absent
      // `strict` on the start is Strict.
      const startStrict =
        sandboxTurn.strict === undefined
          ? undefined
          : sandboxTurn.legacy === true
            ? false
            : sandboxTurn.strict;
      const startFullAccessSandbox =
        (sandboxTurn.strict ?? input.thread.fullAccessSandbox) === true ||
        sandboxPolicy !== undefined;
      const outsideContentMarks = input.outsideContentMarks ?? NO_RUNTIME_OUTSIDE_CONTENT_MARKS;
      // An earlier turn's read that could not be marked is still in the
      // session this turn would resume.
      if (outsideContentMarks.settleOwed(String(input.thread.id)).status === "refused") {
        return yield* fail("failed", RUNTIME_OUTSIDE_CONTENT_REFUSAL);
      }

      const connection = yield* input.provider
        .acquire({
          instanceId: input.thread.providerInstanceId,
          ...(sandboxPolicy === undefined ? {} : { sandboxPolicy }),
          mode: THREAD_ROUTE.checkout,
          projectRoot: input.providerRoot ?? input.checkoutRoot,
          ...(input.extraFolders === undefined || input.extraFolders.length === 0
            ? {}
            : { extraFolders: input.extraFolders }),
          ...(input.attachmentsFolder === undefined
            ? {}
            : { attachmentsFolder: input.attachmentsFolder }),
          ...(input.runtimeScratch === undefined ? {} : { runtimeScratch: input.runtimeScratch }),
          ...(input.serverPlacement === undefined
            ? {}
            : { serverPlacement: input.serverPlacement }),
          permissionPersistence: input.thread.permissionPersistence,
          credentialPosture: {
            strict: startStrict !== false,
            executionPolicy: input.thread.executionPolicy,
            fullAccessSandbox: startFullAccessSandbox,
            sandboxPolicy: sandboxPolicy !== undefined,
          },
        })
        .pipe(Effect.catch((providerFailure) => failForProvider(providerFailure, fail)));
      input.liveTurn?.connect({
        connection,
        sessionId: input.sessionId,
        providerInstanceId: input.thread.providerInstanceId,
        takesSteeredResults: input.harnessAutoReviewEnabled !== true,
      });

      const interrupt = yield* makeTurnInterrupt(connection, input.sessionId);
      // Only confirmed cleanup is reusable. Leave a failed stop retryable by
      // the finalizer, even when a host shutdown attempted the first stop.
      const stop = yield* Effect.cachedWithTTL(
        Effect.suspend(() => connection.stop(input.sessionId)),
        (exit) => (exit._tag === "Success" ? Duration.infinity : Duration.zero),
      );
      yield* Effect.addFinalizer(() => stop.pipe(Effect.ignore));
      input.onProviderAcquired?.({
        connection,
        interrupt,
        stop,
        get settling() {
          return boundary.settling;
        },
      });

      if (input.signal?.aborted) {
        return yield* fail("interrupted", THREAD_STOP_MESSAGES.duringAcquisition);
      }

      const sessionOptions = {
        sessionId: input.sessionId,
        ...(input.thread.modelOptionValues === undefined
          ? {}
          : { modelOptionValues: input.thread.modelOptionValues }),
        executionPolicy: input.thread.executionPolicy,
        ...(startStrict === undefined ? {} : { strict: startStrict }),
        ...(input.harnessAutoReviewEnabled === true ? { autoApprove: true } : {}),
        ...(startFullAccessSandbox ? { fullAccessSandbox: true } : {}),
        ...(input.nativeSetup === undefined ? {} : { nativeSetup: input.nativeSetup }),
        ...(input.prediction === undefined ? {} : { nativePromptPrediction: true as const }),
        ...(input.wakeups === undefined ? {} : { wakeups: input.wakeups }),
        ...(input.backgroundSummarySpend === undefined
          ? {}
          : { backgroundSummarySpend: input.backgroundSummarySpend }),
        // The host answers the runtime's own asks to plan or to leave Plan.
        levelChanges: true,
        // The driver still offers its artifact tool only where it would name
        // it for this mode and posture.
        ...(input.thread.documentDelivery === "native-artifacts" ? { nativeArtifacts: true } : {}),
      };
      const handle = yield* (
        input.resumeCursor === undefined
          ? connection.start({
              ...sessionOptions,
              modelId: input.thread.modelId,
              tools: input.appManagedTools?.definitions ?? [],
            })
          : connection.resume({
              ...sessionOptions,
              modelId: input.thread.modelId,
              resumeCursor: input.resumeCursor,
              tools: input.appManagedTools?.definitions ?? [],
            })
      ).pipe(Effect.catch((providerFailure) => failForProvider(providerFailure, fail)));
      if (input.onSessionReady !== undefined) {
        yield* input
          .onSessionReady(handle)
          .pipe(Effect.catch((failure) => failForProvider(failure, fail)));
      }

      if (input.signal?.aborted) {
        yield* interrupt;
        return yield* fail("interrupted", THREAD_STOP_MESSAGES.beforeSend);
      }

      const strict = input.strict !== false;
      const idleLimitMs = stalledTurnLimitMs({
        fullAccess: input.thread.executionPolicy === "full-access",
        strict,
      });
      const stallAction = decideTurnStallAction({ strict });
      const idle = yield* makeIdleTimeout(idleLimitMs, providerToolCallPauseLimitMs());
      const requestWait = input.requestWait;
      if (requestWait !== undefined) {
        const pauses = Effect.forever(
          requestWait.begun.pipe(Effect.andThen(idle.during(requestWait.ended))),
        );
        // A stopped turn waits for nobody, whatever it still had open.
        yield* Effect.forkScoped(
          input.signal === undefined
            ? pauses
            : Effect.raceFirst(pauses, waitForTurnStop(input.signal)),
        );
      }
      const shareEventLoop = makeEventLoopShare();
      const compactions = new TurnCompactions();
      let loopState = INITIAL_TURN_LOOP_STATE;
      const handleLoopOutcome = (loop: {
        readonly kind: "notice" | "stop";
        readonly toolName: string;
        readonly count: number;
      }) =>
        Effect.gen(function* () {
          const toolName = sanitizeLoopNoticeToolName(loop.toolName);
          const notice: TurnLoopNotice = {
            kind: loop.kind === "stop" ? "turn-loop-stopped" : "turn-loop-noticed",
            toolName,
            count: loop.count,
            occurredAt: decodeTimestamp(clock()),
          };
          if (input.onLoopNotice !== undefined) {
            yield* input.onLoopNotice(notice).pipe(Effect.catch(() => Effect.void));
          }
          if (loop.kind === "stop") {
            yield* interrupt;
            return yield* fail(
              "interrupted",
              `Stopped under Strict after ${toolName} ran ${loop.count} times in a row with the same input.`,
            );
          }
        });
      const collect = boundary.subscribeThenSend({
        connection,
        consume: (runtimeEvents) =>
          runtimeEvents.pipe(
            Stream.filter(
              (event) =>
                event.sessionId === input.sessionId &&
                event.instanceId === input.thread.providerInstanceId,
            ),
            Stream.map(makeTurnTextParagraphs()),
            Stream.takeUntil(isTerminalTurnEvent),
            Stream.runForEach((event) =>
              Effect.gen(function* () {
                yield* shareEventLoop;
                yield* idle.observe(event);
                // Liveness only restarts the idle clock; nothing else sees it.
                if (event.kind === "liveness") return;
                if (isTerminalTurnEvent(event)) yield* boundary.acceptTerminal;
                if (event.kind !== "tool-request") {
                  const loopCheck = observeTurnRuntimeEvent(loopState, event, { strict });
                  loopState = loopCheck.next;
                  if (loopCheck.loop !== undefined) {
                    yield* handleLoopOutcome(loopCheck.loop);
                  }
                }
                // A tool call's content is for a text or folder thread's record.
                // Code keeps none, so it is dropped before it can be counted,
                // sanitized, or journaled.
                if (event.kind === "tool-call-content") return;
                input.observeRemoteCommand?.(event);
                input.toolEffects?.observe(event, input.appManagedTools);
                timing = observeTurnMetrics(timing, event);
                if (countsTowardTurnEventBudget(event)) handledEvents += 1;
                if (event.kind === "outside-content-result") {
                  // The Watcher reads what the adapter saw of the page. Like
                  // the read it follows, it runs before the budget is looked
                  // at.
                  if (
                    outsideContentMarks.watch(String(input.thread.id), event).status === "refused"
                  ) {
                    yield* interrupt;
                    return yield* fail("failed", RUNTIME_OUTSIDE_CONTENT_REFUSAL);
                  }
                  return;
                }
                if (event.kind === "outside-content-read") {
                  // Marked before the budget is looked at, and after a cancel
                  // too: what the runtime read reached its model either way. The tool
                  // start before it is the transcript's record of the call.
                  const marked = outsideContentMarks.mark(String(input.thread.id), event);
                  if (marked.status === "refused") {
                    yield* interrupt;
                    return yield* fail("failed", RUNTIME_OUTSIDE_CONTENT_REFUSAL);
                  }
                  // Under Strict the runtime's own reviewer, chosen for this
                  // session while the thread was unmarked, would keep
                  // answering approvals for the rest of it; the next turn
                  // starts without it. Outside Strict the read only marks the
                  // thread and the reviewer keeps answering, as it does in
                  // the provider's own app.
                  if (strict && input.harnessAutoReviewEnabled === true) {
                    yield* interrupt;
                    return yield* fail("interrupted", RUNTIME_OUTSIDE_CONTENT_AUTO_REVIEW_STOP);
                  }
                  return;
                }
                // A connector tool's start names no command; its name alone
                // says whether it merges.
                if (
                  event.kind === "tool-start" ||
                  (event.kind === "tool-progress" && event.argument !== undefined)
                ) {
                  const observation = input.forgeChanges?.observe({
                    threadId: String(input.thread.id),
                    ...(event.argument === undefined ? {} : { command: event.argument }),
                    ...(event.kind === "tool-start" ? { toolName: event.toolName } : {}),
                    toolCallId: event.toolCallId,
                    fullAccess: input.thread.executionPolicy === "full-access",
                  });
                  if (observation instanceof Promise) yield* Effect.promise(() => observation);
                }
                // The event budget is one of Octant's own limits, so it
                // stops a turn only under Strict; outside it a long turn
                // keeps running, as the tool-step limit it follows says.
                if (strict && handledEvents > maxEvents) {
                  yield* interrupt;
                  return yield* fail("failed", "Turn exceeded the bounded event budget.");
                }
                if (
                  (event.kind === "text-delta" || event.kind === "reasoning-delta") &&
                  streamedOutput(event) === "exceeded"
                ) {
                  // What was journaled stays, and the transcript ends in words
                  // that say Octant stopped keeping the output.
                  yield* input.persistEvent(
                    yield* normalizeProviderEvent(
                      input,
                      { ...event, kind: "text-delta", text: STREAMED_OUTPUT_TRUNCATION_MARKER },
                      compactions.compacted,
                    ),
                  );
                  yield* interrupt;
                  return yield* fail("failed", "Turn exceeded its streamed output budget.");
                }

                const boundedEvent = boundProviderEventInput(runtimeLost(event));
                const sanitizedEvent = boundProviderEventInput(
                  yield* input.sanitizeProviderEvent({
                    checkoutRoot: input.checkoutRoot,
                    event: boundedEvent,
                  }),
                );
                if (!isSanitizedEventValid(boundedEvent, sanitizedEvent, input.checkoutRoot)) {
                  return yield* fail("failed", "Provider event sanitization failed closed.");
                }
                // Marked above; never a turn event.
                if (
                  sanitizedEvent.kind === "outside-content-read" ||
                  sanitizedEvent.kind === "outside-content-result" ||
                  sanitizedEvent.kind === "tool-call-content"
                ) {
                  return;
                }
                const sighting = compactions.observe(sanitizedEvent);
                if (sighting !== undefined && input.onAutomaticCompaction !== undefined) {
                  const record = input.onAutomaticCompaction;
                  // The receipt is accounting; failing to write it never
                  // fails the turn whose session it describes.
                  yield* Effect.try(() => record(sighting)).pipe(
                    Effect.catch(() =>
                      Effect.logWarning("An automatic compaction could not be journaled."),
                    ),
                  );
                }
                // A compaction changes what the runtime's session holds, not
                // the checkout or the turn's step: its receipt belongs on the
                // thread's context ledger, not among the turn's events.
                if (
                  sanitizedEvent.kind === "context-compacted" ||
                  sanitizedEvent.kind === "liveness"
                )
                  return;
                // The sanitized copy: the checkout root and the turn's secrets
                // are already out of it, so the step line starts from what the
                // journal would be allowed to keep.
                input.liveTurn?.observe(sanitizedEvent);
                if (sanitizedEvent.kind === "user-input-offer") return;
                const named = withToolName(
                  toolNames,
                  yield* normalizeProviderEvent(input, sanitizedEvent, compactions.compacted),
                );
                // Both a bridge's reported arguments and the app request can
                // contain a proposed change. Keep only the step and its status.
                const normalized = isStorageToolName(named.toolName)
                  ? privateToolStep(named)
                  : named;
                if (serializedBytes(normalized) > MAX_CHECKOUT_TURN_EVENT_BYTES) {
                  return yield* fail("failed", "Normalized Code event exceeded its byte budget.");
                }
                // Only a claimed mutation has something the checkout can confirm.
                // A read or a shell claim is observational by nature, and its
                // "not-confirmed" status used to hold every tool-using turn in
                // "waiting" after the provider had completed, which also dropped
                // the resume cursor so the next turn started with no memory.
                // Of the claimed changes, only "waiting" is a check that should
                // have answered and did not. "not-confirmed" is a folder no Git
                // here can check, and a turn that finished there has not failed.
                if (
                  claimsMutation(sanitizedEvent) &&
                  normalized.reconciliation?.status === "waiting"
                ) {
                  unresolvedReconciliation = true;
                }

                if (sanitizedEvent.kind === "completed") {
                  if (unresolvedReconciliation) {
                    return yield* fail(
                      "failed",
                      "The agent finished, but Octant could not confirm the files it changed. Look them over, then send a message to go on.",
                    );
                  }
                  if (sanitizedEvent.stopReason === "max-tokens") outputLimited = true;
                  const prediction = input.prediction;
                  const nativeNextMessages =
                    !outputLimited && prediction !== undefined
                      ? yield* Effect.promise(() => prediction.read(connection, input.sessionId))
                      : undefined;
                  yield* input.persistEvent(normalized);
                  providerCompleted = true;
                  yield* observeCompletedTurn(input.onTurnCompleted, () => ({
                    text: responseText,
                    nativeNextMessages,
                    toolCalls: answeredToolRequests.count,
                    turn: endOfTurn(outputLimited ? "max-tokens" : "end-of-turn"),
                  }));
                } else {
                  yield* input.persistEvent(normalized);
                  if (sanitizedEvent.kind === "text-delta" && responseText.length < 262_144) {
                    responseText += sanitizedEvent.text;
                  }
                  if (
                    (sanitizedEvent.kind === "tool-success" ||
                      sanitizedEvent.kind === "tool-failure") &&
                    normalized.toolCallId !== undefined
                  ) {
                    requestWait?.callEnded(normalized.toolCallId);
                  }
                  if (sanitizedEvent.kind === "tool-request") {
                    if (boundedEvent.kind !== "tool-request") {
                      return yield* fail("failed", "Provider event sanitization failed closed.");
                    }
                    if (!answeredToolRequests.answer(sanitizedEvent.requestId)) return;
                    const loopCheck = observeTurnRuntimeEvent(
                      loopState,
                      {
                        kind: "tool-request",
                        requestId: sanitizedEvent.requestId,
                        toolName: sanitizedEvent.toolName,
                        inputJson: boundedEvent.inputJson,
                      },
                      { strict },
                    );
                    loopState = loopCheck.next;
                    if (loopCheck.loop !== undefined) {
                      yield* handleLoopOutcome(loopCheck.loop);
                    }
                    const toolSet = recordedToolSet(
                      input.toolEffects,
                      input.appManagedTools,
                      String(input.thread.id),
                    );
                    const allowed = toolSet?.definitions.some(
                      (definition) => definition.name === sanitizedEvent.toolName,
                    );
                    if (toolSet === undefined || allowed !== true) {
                      yield* connection.answerTool({
                        sessionId: input.sessionId,
                        requestId: sanitizedEvent.requestId,
                        resultJson: JSON.stringify({ error: "tool-unavailable" }),
                        isError: true,
                      });
                      return;
                    }
                    const requestSignal = connection.toolRequestSignal?.({
                      sessionId: input.sessionId,
                      requestId: sanitizedEvent.requestId,
                    });
                    const executionSignal =
                      requestSignal === undefined
                        ? input.signal
                        : input.signal === undefined
                          ? requestSignal
                          : AbortSignal.any([input.signal, requestSignal]);
                    if (executionSignal?.aborted) {
                      yield* input.persistEvent({
                        ...normalized,
                        occurredAt: clock() as ProviderRuntimeEvent["occurredAt"],
                        status: "interrupted",
                        text: "App-managed action was cancelled.",
                      });
                      return;
                    }
                    let appToolApprovalWaitMs = 0;
                    // The interval the host measured, bounded immediately
                    // around the execute call: the provider's request stamp
                    // and the answer's delivery both sit outside it, and a
                    // person wait inside is subtracted only because the
                    // recorded call measured it.
                    const appToolStartedAt = clock();
                    const execution = yield* idle.during(
                      Effect.promise(async () => {
                        try {
                          return await toolSet.execute({
                            name: sanitizedEvent.toolName,
                            inputJson: boundedEvent.inputJson,
                            toolCallId: sanitizedEvent.requestId,
                            ...(executionSignal === undefined ? {} : { signal: executionSignal }),
                            ...(input.toolEffects === undefined
                              ? {}
                              : {
                                  onApprovalWaitStarted: () => input.onHostAsk?.(),
                                  onApprovalWait: (waitMs: number) => {
                                    appToolApprovalWaitMs += waitMs;
                                  },
                                }),
                          });
                        } catch {
                          return {
                            result: { error: "tool-execution-failed" },
                            images: [],
                            isError: true,
                          } as const;
                        }
                      }),
                    );
                    const appToolEndedAt = clock();
                    // Bounds exist only for a recorded call: an unrecorded
                    // execute offers no interval at all rather than one a
                    // provider wait could be hiding inside.
                    const appToolCallTiming: ThreadCallTiming | undefined =
                      input.toolEffects === undefined
                        ? undefined
                        : {
                            startedAt: appToolStartedAt as ProviderRuntimeEvent["occurredAt"],
                            endedAt: appToolEndedAt as ProviderRuntimeEvent["occurredAt"],
                            ...(appToolApprovalWaitMs > 0
                              ? { approvalWaitMs: appToolApprovalWaitMs }
                              : {}),
                          };
                    if (executionSignal?.aborted) {
                      yield* input.persistEvent({
                        ...normalized,
                        occurredAt: clock() as ProviderRuntimeEvent["occurredAt"],
                        status: "interrupted",
                        text: "App-managed action was cancelled.",
                        ...(appToolCallTiming === undefined
                          ? {}
                          : { callTiming: appToolCallTiming }),
                      });
                      return;
                    }
                    const toolResult = loopCheck.earlyWarning
                      ? appendRepeatToolWarning(execution.result)
                      : execution.result;
                    const answer = boundedToolAnswer(toolResult, execution.isError === true);
                    yield* connection.answerTool({
                      sessionId: input.sessionId,
                      requestId: sanitizedEvent.requestId,
                      resultJson: answer.resultJson,
                      isError: answer.isError,
                      ...(execution.images === undefined ? {} : { images: execution.images }),
                      ...(execution.questionFiles === undefined
                        ? {}
                        : { questionFiles: execution.questionFiles }),
                    });
                    // Only the digest reaches the journal; the app itself is
                    // kept beside the call, under the records setting.
                    const connectorApp =
                      answer.isError || execution.connectorApp === undefined
                        ? undefined
                        : input.keepConnectorApp?.({
                            toolCallId: sanitizedEvent.requestId,
                            app: execution.connectorApp,
                          });
                    yield* input.persistEvent({
                      ...normalized,
                      occurredAt: clock() as ProviderRuntimeEvent["occurredAt"],
                      status: answer.isError ? "failed" : "completed",
                      text: answer.isError
                        ? appManagedActionFailureText(execution.result)
                        : "App-managed action completed.",
                      ...(answer.isError || execution.routine === undefined
                        ? {}
                        : { routine: execution.routine }),
                      ...(execution.sentMessages === undefined
                        ? {}
                        : { sentMessages: execution.sentMessages }),
                      ...(answer.isError || execution.canvasPreview === undefined
                        ? {}
                        : { canvasPreview: execution.canvasPreview }),
                      ...(answer.isError || connectorApp === undefined ? {} : { connectorApp }),
                      ...(appToolCallTiming === undefined ? {} : { callTiming: appToolCallTiming }),
                      // A refused call carries a mark only when it reached
                      // for a protected secret, which its row then shows.
                      ...(execution.outsideContent === undefined
                        ? {}
                        : {
                            outsideContent: {
                              labels: execution.outsideContent.labels,
                              // At Full access the mark is recorded only: a quiet tag.
                              ...(outsideContentRecordedOnly({
                                mode: THREAD_ROUTE.checkout,
                                executionPolicy: input.thread.executionPolicy,
                              })
                                ? { recordedOnly: true as const }
                                : {}),
                            },
                          }),
                    });
                    return;
                  }
                  if (sanitizedEvent.kind === "interrupted") {
                    return yield* fail("interrupted", sanitizedEvent.message);
                  } else if (sanitizedEvent.kind === "failed") {
                    return yield* failForProvider(sanitizedEvent.failure, fail);
                  }
                }
              }),
            ),
          ),
        send: Effect.gen(function* () {
          if (input.signal?.aborted) {
            yield* interrupt;
            return yield* fail("interrupted", THREAD_STOP_MESSAGES.beforeSend);
          }
          if (input.inputsCurrent?.() === false) {
            yield* interrupt;
            return yield* fail(
              "failed",
              "The original continuation inputs are no longer available. No prompt was sent.",
            );
          }
          timing = startTurnMetrics(clock());
          if (input.runtimeTurn === true) {
            if (connection.attachRuntimeTurn === undefined) {
              return yield* fail("failed", "This provider cannot open a turn it started itself.");
            }
            yield* connection
              .attachRuntimeTurn(input.sessionId)
              .pipe(Effect.catch((providerFailure) => failForProvider(providerFailure, fail)));
            return;
          }
          const notes = readConnectorAppNotes(connectorAppNotes, String(input.thread.id));
          yield* connection
            .send({
              sessionId: input.sessionId,
              prompt: input.prompt,
              ...(input.context === undefined && sandboxTurn.summary === "" && notes.length === 0
                ? {}
                : {
                    context: [
                      ...(sandboxTurn.summary === ""
                        ? []
                        : [{ kind: "instructions" as const, text: sandboxTurn.summary }]),
                      ...(input.context ?? []),
                      ...notes,
                    ],
                  }),
              attachments: input.attachments ?? [],
              tools: [...(input.appManagedTools?.definitions ?? [])],
              ...providerWebSearchAtSend(input.appManagedTools, input.sessionId),
            })
            .pipe(Effect.catch((providerFailure) => failForProvider(providerFailure, fail)));
          const promptSent = input.onPromptSent;
          if (promptSent !== undefined) {
            yield* Effect.sync(() => {
              try {
                promptSent();
              } catch {
                // An observer of the send cannot fail the turn it observed.
              }
            });
          }
        }),
      });
      const result = yield* boundary.run({
        execution: collect.pipe(
          Effect.tap(() => Effect.sync(() => input.liveTurn?.promptSent())),
          Effect.flatMap(Fiber.join),
          Effect.catch((error) =>
            isCheckoutTurnFailure(error) ? Effect.fail(error) : failForProvider(error, fail),
          ),
        ),
        expired: idle.expired,
        stallAction,
        onStall: () =>
          input.onStallNotice === undefined || idleLimitMs === null
            ? Effect.void
            : input
                .onStallNotice({
                  kind: "turn-stall-noticed",
                  idleMs: idleLimitMs,
                  occurredAt: decodeTimestamp(clock()),
                })
                .pipe(Effect.catch(() => Effect.void)),
        // The owning command records the Stop or level change and reports
        // it to the caller before the runner closes outstanding requests,
        // releases the thread or starts an approved plan.
        interrupt: (reason) =>
          reason === "cancelled" ? Effect.yieldNow.pipe(Effect.andThen(interrupt)) : interrupt,
      });
      if (result.kind !== "outcome") {
        return yield* fail(
          "interrupted",
          result.kind === "cancelled"
            ? THREAD_STOP_MESSAGES.cancelled
            : "The agent was silent for too long, so Octant stopped it. Send a message to go on.",
        );
      }
      if (!providerCompleted && outcome === undefined) {
        return yield* fail("failed", agentStoppedEarly());
      }
      yield* stop.pipe(
        Effect.catch(() =>
          fail(
            "failed",
            "The agent finished, but Octant could not confirm that its program closed. It may still be changing files, so look them over, then send a message to go on.",
          ),
        ),
      );
      if (providerCompleted) yield* persistOutcome("completed");
    });
  }
}

function stopReasonOf(outcome: CheckoutTurnOutcome | undefined): TurnStopReason {
  switch (outcome) {
    case "completed":
      return "end-of-turn";
    case "interrupted":
      return "cancelled";
    case "waiting":
      return "waiting";
    case "failed":
    case undefined:
      return "failed";
  }
}

/**
 * Whether a description already says which tool it is about: the action as a
 * whole word, in any case, so "edit" counts for Edit and "Writer" does not
 * count for Write.
 */
export function namesAction(description: string, action: string): boolean {
  const escaped = action.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, "iu").test(description);
}

function claimsMutation(event: ProviderRuntimeEvent): boolean {
  return event.kind === "file-change" || event.kind === "diff";
}

/**
 * A tool's outcome arrives without its name, so the name is remembered from
 * the start of the same call and carried on the outcome; the journal then
 * closes the tool row it opened instead of leaving it forever "started".
 */
function withToolName(toolNames: Map<string, string>, event: CheckoutTurnEvent): CheckoutTurnEvent {
  // An app-managed request names its tool against a requestId; the frames it
  // leads to carry that same id as the call's.
  const callId = event.toolCallId ?? event.requestId;
  if (callId === undefined) return event;
  if (
    event.category === "tool" &&
    (event.status === "started" || event.status === "app-managed-request") &&
    event.toolName !== undefined
  ) {
    toolNames.set(callId, event.toolName);
    // A turn with no event budget has no end to its calls; the oldest
    // call's name is forgotten past the bound, and its outcome then goes
    // without one, as an outcome for an unseen call does.
    for (const oldest of toolNames.keys()) {
      if (toolNames.size <= MAX_REMEMBERED_ANSWERED_REQUESTS) break;
      toolNames.delete(oldest);
    }
    return event;
  }
  // Progress frames and outcomes arrive without the name the start carried:
  // without this they would each be re-displayed as a bare "provider-tool".
  if (event.toolName !== undefined) return event;
  if (event.category !== "observation" && event.category !== "tool") return event;
  const toolName = toolNames.get(callId);
  return toolName === undefined ? event : { ...event, toolName };
}

function privateToolStep({
  text: _text,
  argument: _argument,
  ...step
}: CheckoutTurnEvent): CheckoutTurnEvent {
  return step;
}

function normalizeProviderEvent(
  input: CheckoutTurnRunnerInput,
  event: Exclude<
    ProviderRuntimeEvent,
    {
      readonly kind:
        | "context-compacted"
        | "user-input-offer"
        | "liveness"
        | "outside-content-read"
        | "outside-content-result"
        | "tool-call-content";
    }
  >,
  /** Whether the runtime compacted the session earlier in this turn. */
  compacted: boolean,
): Effect.Effect<CheckoutTurnEvent, CheckoutTurnFailure> {
  const base = {
    providerKind: event.kind,
    instanceId: event.instanceId,
    sessionId: event.sessionId,
    sequence: event.sequence,
    occurredAt: event.occurredAt,
    ...(event.synthesized === true ? { synthesized: true as const } : {}),
  } as const;
  const text = (value: string) => boundedUtf8(value, MAX_CHECKOUT_TURN_FIELD_BYTES);
  const observation = (claimText?: string) =>
    input
      .reconcileObservation({
        checkoutRoot: input.checkoutRoot,
        claim: event,
        authority: {
          executionPolicy: input.thread.executionPolicy,
          permissionPersistence: input.thread.permissionPersistence,
        },
      })
      .pipe(
        Effect.map((reconciliation) => ({
          ...base,
          category: "observation" as const,
          ...(claimText === undefined ? {} : { text: text(claimText) }),
          providerClaimIsMutationProof: false as const,
          reconciliation: {
            ...reconciliation,
            summary: text(reconciliation.summary),
          },
        })),
      );

  switch (event.kind) {
    case "text-delta":
      return Effect.succeed({ ...base, category: "message", text: text(event.text) });
    case "reasoning-delta":
      return Effect.succeed({ ...base, category: "reasoning", text: text(event.text) });
    case "tool-start": {
      // The adapter already reduced it to one line; the host redacts again
      // before it is journaled, as every consumer of a start's argument does.
      const argument =
        event.argument === undefined ? undefined : summarizeStepArgument(event.argument);
      return Effect.succeed({
        ...base,
        category: "tool",
        toolCallId: text(event.toolCallId),
        toolName: text(event.toolName),
        status: "started",
        ...(argument === undefined ? {} : { argument }),
      });
    }
    case "tool-progress": {
      // A streamed start's call, named once its input arrived; redacted again
      // as a start's argument is.
      const argument =
        event.argument === undefined ? undefined : summarizeStepArgument(event.argument);
      return Effect.succeed({
        ...base,
        category: "tool",
        toolCallId: text(event.toolCallId),
        text: text(event.message),
        status: "in-progress",
        ...(argument === undefined ? {} : { argument }),
      });
    }
    case "tool-success":
      return observation(event.summary).pipe(
        Effect.map((normalized) => ({
          ...normalized,
          toolCallId: text(event.toolCallId),
          status: "provider-claimed-success",
          ...(event.published === undefined ? {} : { published: event.published }),
          ...(event.forgeReferences === undefined
            ? {}
            : { forgeReferences: event.forgeReferences }),
        })),
      );
    case "tool-failure":
      return observation(event.message).pipe(
        Effect.map((normalized) => ({
          ...normalized,
          toolCallId: text(event.toolCallId),
          status: "provider-claimed-failure",
          ...(event.forgeReferences === undefined
            ? {}
            : { forgeReferences: event.forgeReferences }),
        })),
      );
    case "file-change":
      return observation().pipe(
        Effect.map((normalized) => ({
          ...normalized,
          path: text(event.path),
          change: event.change,
        })),
      );
    case "diff":
      return observation(event.diff);
    case "task-progress":
      return Effect.succeed({
        ...base,
        category: "task-progress",
        requestId: text(event.taskId),
        status: event.status,
        text: text(event.summary),
        ...(event.runningSummary === undefined ? {} : { runningText: text(event.runningSummary) }),
      });
    case "task-list":
      return Effect.succeed({
        ...base,
        category: "task-list",
        taskIds: event.taskIds.map(text),
      });
    case "child-agent-activity":
      return Effect.succeed({
        ...base,
        category: "child-activity",
        childObservation: { ...event, summary: text(event.summary) },
        requestId: text(event.childAgentId),
        status: event.status,
        text: text(event.summary),
      });
    case "approval-request": {
      const description =
        event.sessionDescription !== undefined &&
        input.thread.permissionPersistence === "current-session"
          ? event.sessionDescription
          : event.description;
      return Effect.succeed({
        ...base,
        category: "approval",
        ...(event.requiresUser === undefined ? {} : { requiresUser: event.requiresUser }),
        requestId: text(event.requestId),
        ...(event.toolCallId === undefined ? {} : { toolCallId: text(event.toolCallId) }),
        ...(event.sessionAnswer === undefined ? {} : { sessionAnswer: event.sessionAnswer }),
        // A description that already names the tool is not prefixed with it
        // again; "Edit: Claude requests permission to use Edit." said the same
        // word twice on every prompt. An ask to change the level is a sentence
        // of its own, under a card that names it.
        text: text(
          event.levelChange !== undefined || namesAction(description, event.action)
            ? description
            : `${event.action}: ${description}`,
        ),
        executionPolicy: input.thread.executionPolicy,
        permissionPersistence: input.thread.permissionPersistence,
        ...(event.levelChange === undefined
          ? {}
          : {
              levelChange: {
                kind: event.levelChange.kind,
                ...(event.levelChange.plan === undefined ? {} : { plan: event.levelChange.plan }),
                ...(event.levelChange.structuredPlan === undefined
                  ? {}
                  : { structuredPlan: event.levelChange.structuredPlan }),
              },
            }),
      });
    }
    case "review-verdict":
      return Effect.succeed({
        ...base,
        category: "review",
        verdict: event.verdict,
        ...(event.toolCallId === undefined ? {} : { toolCallId: text(event.toolCallId) }),
        ...(event.argument === undefined ? {} : { text: text(event.argument) }),
        ...(event.riskLevel === undefined ? {} : { riskLevel: event.riskLevel }),
        ...(event.reason === undefined ? {} : { reason: text(event.reason) }),
      });
    case "user-input-request":
      return Effect.succeed({
        ...base,
        category: "question",
        requestId: text(event.requestId),
        text: text(event.prompt),
        options: event.options.map((option) => text(option.label)),
        ...(event.questionnaire === undefined ? {} : { questionnaire: event.questionnaire }),
        ...(event.secret === true ? { secret: true } : {}),
      });
    case "tool-request":
      return Effect.succeed({
        ...base,
        category: "tool",
        requestId: text(event.requestId),
        toolName: text(event.toolName),
        text: text(event.inputJson),
        status: "app-managed-request",
      });
    case "usage": {
      // The runtime's own categories win. Octant counts what it adds only for
      // a runtime that reported none, so a part is never counted twice.
      // A runtime-owned breakdown has no sent-context field, so a compaction the
      // turn saw is recorded on it here; the next turn then carries it.
      const contextBreakdown =
        (event.contextBreakdown !== undefined &&
        compacted &&
        event.contextBreakdown.sentContext === undefined
          ? {
              ...event.contextBreakdown,
              sentContext: { status: "uncounted", reason: "compacted" } as const,
            }
          : event.contextBreakdown) ??
        octantWindowBreakdown({
          tools: input.appManagedTools?.definitions ?? [],
          account: input.contextAccount,
          // The compaction the turn saw, not a flag the adapter keeps, says
          // the window no longer holds every prompt Octant sent.
          promptRetention: compacted ? "compacted" : event.promptRetention,
        });
      // Priced here, once, and journaled with the report. A ledger that priced
      // the turn on rebuild would re-price Code history after any revision of
      // the standard-rate table, and could change what a money ceiling saw.
      const cost = ledgerUsageCost(String(input.thread.modelId), {
        inputTokens: event.inputTokens,
        outputTokens: event.outputTokens,
        ...(event.cacheReadInputTokens === undefined
          ? {}
          : { cacheReadInputTokens: event.cacheReadInputTokens }),
        ...(event.cacheWriteInputTokens === undefined
          ? {}
          : { cacheWriteInputTokens: event.cacheWriteInputTokens }),
        ...(event.costUsd === undefined ? {} : { costUsd: event.costUsd }),
        ...(event.estimatedCostUsd === undefined
          ? {}
          : { estimatedCostUsd: event.estimatedCostUsd }),
      });
      return Effect.succeed({
        ...base,
        category: "usage",
        inputTokens: event.inputTokens,
        outputTokens: event.outputTokens,
        ...(event.costUsd === undefined ? {} : { costUsd: event.costUsd }),
        ...(cost === undefined ? {} : { cost }),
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
        ...(contextBreakdown === undefined ? {} : { contextBreakdown }),
      });
    }
    case "rate-limit-window":
      return Effect.succeed({
        ...base,
        category: "provider-limit",
        text: text(event.window),
        status: event.status,
        ...(event.utilization === undefined ? {} : { utilization: event.utilization }),
        ...(event.resetsAt === undefined ? {} : { resetsAt: event.resetsAt }),
      });
    case "rate-limit-bucket":
      // A header bucket is exact, so its share spent is arithmetic rather
      // than a guess; the provider gave no warning threshold, so only an
      // empty bucket counts as exhausted and nothing is ever "warning".
      return Effect.succeed({
        ...base,
        category: "provider-limit",
        text: text(event.bucket),
        status: event.remaining === 0 ? "exhausted" : "allowed",
        utilization: (event.limit - event.remaining) / event.limit,
        ...(event.resetsAt === undefined ? {} : { resetsAt: event.resetsAt }),
      });
    case "citation":
      return Effect.succeed({
        ...base,
        category: "citation",
        requestId: text(event.citationId),
        text: text(`${event.sourceTitle}: ${event.sourceUrl}`),
      });
    case "research-started":
      return Effect.succeed({
        ...base,
        category: "research",
        requestId: text(event.researchId),
        status: "started",
        text: text(event.query),
      });
    case "research-completed":
      return Effect.succeed({
        ...base,
        category: "research",
        requestId: text(event.researchId),
        status: "completed",
        text: String(event.sourceCount),
      });
    case "retrying":
      return Effect.succeed({
        ...base,
        category: "retry",
        status: event.reason,
        attempt: event.attempt,
        maxAttempts: event.maxAttempts,
        delayMs: event.delayMs,
        text: text(
          `Retrying ${event.attempt}/${event.maxAttempts} in ${Math.max(1, Math.round(event.delayMs / 1000))} s.`,
        ),
      });
    case "runtime-turn-started":
      return Effect.succeed({ ...base, category: "runtime-turn", status: event.trigger });
    case "waiting":
      return Effect.succeed({ ...base, category: "waiting", text: text(event.message) });
    case "interrupted":
      return Effect.succeed({ ...base, category: "interruption", text: text(event.message) });
    case "failed":
      return Effect.succeed({ ...base, category: "failure", text: text(event.failure.message) });
    case "completed":
      return Effect.succeed({
        ...base,
        category: "completion",
        ...(event.nativeAnchor === undefined ? {} : { nativeAnchor: event.nativeAnchor }),
      });
  }
}

/**
 * A runtime that went away under its turn answers to nobody afterwards, so the
 * turn fails with the runtime's reason. Recorded as waiting, it held the
 * thread and its queue with nothing to answer.
 */
function runtimeLost(event: ProviderRuntimeEvent): ProviderRuntimeEvent {
  if (event.kind !== "waiting") return event;
  const { kind: _kind, message, ...envelope } = event;
  return { ...envelope, kind: "failed", failure: { category: "provider-failed", message } };
}

function failForProvider(
  failure: unknown,
  fail: (
    outcome: Exclude<CheckoutTurnOutcome, "completed">,
    message: string,
    limit?: ProviderStopFacts,
    resumeRefused?: true,
  ) => Effect.Effect<never, CheckoutTurnFailure>,
): Effect.Effect<never, CheckoutTurnFailure> {
  if (!isProviderFailure(failure)) return fail("failed", "Provider execution failed.");
  const limit: ProviderStopFacts = {
    providerCategory: failure.category,
    ...(failure.toolCatalogHandoffRequired === undefined
      ? {}
      : { toolCatalogHandoffRequired: failure.toolCatalogHandoffRequired }),
    ...(failure.usageLimit === undefined ? {} : { usageLimit: failure.usageLimit }),
    ...(failure.retryAfterMs === undefined ? {} : { retryAfterMs: failure.retryAfterMs }),
  };
  if (failure.category === "rate-limited") return fail("waiting", failure.message, limit);
  // A refused resume parks the turn `waiting` with the provider's sentence,
  // but the fact that no answer can ever restart this session must survive
  // the boundary too, or the transcript can only guess at it.
  if (failure.category === "stale-resume") return fail("waiting", failure.message, limit, true);
  if (failure.category === "interrupted") return fail("interrupted", failure.message);
  return fail("failed", failure.message, limit);
}

function isProviderFailure(value: unknown): value is ProviderFailure {
  return (
    typeof value === "object" &&
    value !== null &&
    "category" in value &&
    "message" in value &&
    typeof value.message === "string"
  );
}

function isCheckoutTurnFailure(value: unknown): value is CheckoutTurnFailure {
  return (
    typeof value === "object" &&
    value !== null &&
    "category" in value &&
    "message" in value &&
    (value.category === "waiting" ||
      value.category === "interrupted" ||
      value.category === "failed") &&
    typeof value.message === "string"
  );
}

function checkoutTurnFailure(
  category: Exclude<CheckoutTurnOutcome, "completed">,
  message: string,
  limit?: ProviderStopFacts,
  resumeRefused?: true,
): CheckoutTurnFailure {
  const availability =
    limit?.providerCategory === undefined
      ? undefined
      : providerAvailabilityFromFailure({
          category: limit.providerCategory,
          ...(limit.usageLimit === undefined ? {} : { usageLimit: limit.usageLimit }),
        });
  return {
    category,
    message,
    ...(availability === undefined
      ? {}
      : { availability: availability.kind === "down" ? "down" : "usage-limit" }),
    ...(limit?.usageLimit === undefined ? {} : { usageLimit: limit.usageLimit }),
    ...(limit?.retryAfterMs === undefined ? {} : { retryAfterMs: limit.retryAfterMs }),
    ...(resumeRefused === undefined ? {} : { resumeRefused }),
    ...(limit?.toolCatalogHandoffRequired === true
      ? { toolCatalogHandoffRequired: true as const }
      : {}),
  };
}

function boundedUtf8(value: string, maximumBytes: number): string {
  if (value.length <= Math.floor(maximumBytes / 3)) return value;
  let low = 0;
  let high = Math.min(value.length, maximumBytes);
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (Buffer.byteLength(value.slice(0, middle), "utf8") <= maximumBytes) low = middle;
    else high = middle - 1;
  }
  if (low > 0 && isHighSurrogate(value.charCodeAt(low - 1))) low -= 1;
  return value.slice(0, low);
}

function boundProviderEventInput(event: ProviderRuntimeEvent): ProviderRuntimeEvent {
  return boundProviderValue(event) as ProviderRuntimeEvent;
}

function boundProviderValue(value: unknown): unknown {
  if (typeof value === "string") return boundedUtf8(value, MAX_CHECKOUT_TURN_INPUT_BYTES);
  if (Array.isArray(value)) {
    return value.slice(0, MAX_CHECKOUT_TURN_INPUT_ITEMS).map(boundProviderValue);
  }
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [key, boundProviderValue(child)]),
  );
}

function serializedBytes(event: CheckoutTurnEvent): number {
  return Buffer.byteLength(JSON.stringify(event), "utf8");
}

function boundedToolAnswer(
  result: unknown,
  isError: boolean,
): {
  readonly resultJson: string;
  readonly isError: boolean;
} {
  try {
    const resultJson = JSON.stringify(result);
    if (
      resultJson === undefined ||
      Buffer.byteLength(resultJson, "utf8") > MAX_CHECKOUT_TURN_EVENT_BYTES
    ) {
      return {
        resultJson: JSON.stringify({ error: "tool-result-too-large" }),
        isError: true,
      };
    }
    return { resultJson, isError };
  } catch {
    return { resultJson: JSON.stringify({ error: "tool-result-invalid" }), isError: true };
  }
}

function appManagedActionFailureText(result: unknown): string {
  if (
    typeof result === "object" &&
    result !== null &&
    "error" in result &&
    typeof result.error === "string" &&
    result.error.length > 0 &&
    result.error.length <= 80 &&
    /^[a-z0-9-]+$/.test(result.error)
  ) {
    return `App-managed action failed: ${result.error}.`;
  }
  return "App-managed action failed.";
}

function isSanitizedEventValid(
  original: ProviderRuntimeEvent,
  sanitized: ProviderRuntimeEvent,
  checkoutRoot: string,
): boolean {
  if (
    sanitized.kind !== original.kind ||
    sanitized.instanceId !== original.instanceId ||
    sanitized.sessionId !== original.sessionId ||
    sanitized.sequence !== original.sequence ||
    sanitized.correlationId !== original.correlationId ||
    sanitized.occurredAt !== original.occurredAt ||
    JSON.stringify(sanitized).includes(checkoutRoot)
  ) {
    return false;
  }
  if (sanitized.kind !== "file-change") return true;
  try {
    decodeCodeRelativePath(sanitized.path);
    return true;
  } catch {
    return false;
  }
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}
