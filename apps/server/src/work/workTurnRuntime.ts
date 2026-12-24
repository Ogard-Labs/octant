import type { NativePromptPrediction } from "../followUps/nativePromptPrediction";
import { beginSandboxTurn } from "../process/sandboxRuntimePolicy";
import { readConnectorAppNotes } from "../persistence/threadConnectorAppNoteStore";
import { DEFAULT_THREAD_TOOL_STEPS_PER_TURN, MAX_PROVIDER_ATTACHMENTS } from "@octant/contracts";
import type { StalledTurnScope } from "../providers/turnBudget";
import type {
  ProviderChildActivityEvent,
  ShieldWatcherLabel,
  TurnLoopNotice,
  TurnStallNotice,
  TurnStopReason,
} from "@octant/contracts";
import {
  appendRepeatToolWarning,
  decideTurnStallAction,
  INITIAL_TURN_LOOP_STATE,
  observeTurnMetrics,
  observeTurnRuntimeEvent,
  FULL_ACCESS_SANDBOX_UNSUPPORTED,
  isNativeHarnessDriverKind,
  projectExtraFolderRoots,
  markThreadToolStepCanvasPreview,
  markThreadToolStepConnectorApp,
  markThreadToolStepOutsideContent,
  markThreadToolStepRoutine,
  markThreadToolStepSentMessages,
  outsideContentRecordedOnly,
  refusesFullAccessSandbox,
  recordThreadAppToolStep,
  recordThreadShieldReview,
  recordThreadToolStep,
  createTurnActivityTiming,
  startTurnMetrics,
  workThreadAccessOf,
  type ThreadToolSteps,
  turnRuntimeEventBudget,
} from "@octant/domain";
import type { RuntimeForgeChangeObserver } from "../shield/runtimeForgeChanges";
import { boundedToolResultJson } from "../providers/toolResultJson";
import type { ThreadToolCallRecorder } from "../threadToolCallRecorder";
import {
  MAX_WORK_TURN_RESPONSE_BYTES,
  type ProviderAttachmentInput,
  type ProviderModelOptionValues,
  type ProviderNativeSetup,
  type ProviderContextBlock,
  type ProviderFailure,
  type ProviderRuntimeEvent,
  type ProviderSessionId,
  type ProviderResumeCursor,
  type StartWorkThreadTurnCommand,
  DEFAULT_WORK_ACCESS,
  type WorkAccess,
  type WorkTurnFailure,
  type Project,
  type WorkThread,
  type WorkThreadId,
  MAX_THREAD_TASKS_PER_TURN,
  restateThreadTaskList,
  upsertThreadTaskProgress,
  type ThreadCallTiming,
  type ThreadTaskProgress,
  type ThreadTaskProgressList,
  type UtcTimestamp,
  decodeUtcTimestamp,
} from "@octant/contracts";
import type {
  ProviderDriver,
  ProviderSessionHandle,
  ProviderWakeupSchedule,
  ProviderRuntimeScratch,
} from "@octant/provider-sdk/driver";
import { Deferred, Effect, Fiber, Scope, Stream } from "effect";
import { summarizeTurnEnd, type TurnEndSummary } from "../metrics/turnEnd";
import type { LiveTurnTracker } from "../liveTurn/liveTurnRegistry";
import { providerWebSearchAtSend, type AppManagedToolSet } from "../providers/appManagedToolSet";
import { recordedToolSet, type TurnToolEffects } from "../toolEffects/toolEffectLedger";
import { heldTurnContext } from "../providers/heldTurnContext";
import type { OutlivingSessions } from "../providers/outlivingSessions";
import { approvedWorkingFolderRoot } from "../approvedWorkingFolders";
import { subscribeThenSend } from "../providers/providerEventDelivery";
import { TurnCompactions, type AutomaticCompactionSighting } from "../context/automaticCompaction";
import {
  NO_RUNTIME_OUTSIDE_CONTENT_MARKS,
  RUNTIME_OUTSIDE_CONTENT_AUTO_REVIEW_STOP,
  RUNTIME_OUTSIDE_CONTENT_REFUSAL,
  type RuntimeOutsideContentMarking,
} from "../context/runtimeOutsideContentMark";
import { normalizedProviderCallbackId } from "./workRequestRuntime";
import {
  AnsweredRequests,
  countsTowardTurnEventBudget,
  endsHarnessRetryWait,
  DEFAULT_PROVIDER_TOOL_CALL_PAUSE_LIMIT_MS,
  DEFAULT_STALLED_TURN_LIMIT_MS,
  makeEventLoopShare,
  makeIdleTimeout,
  makeTurnTextParagraphs,
  sanitizeLoopNoticeToolName,
  type IdleTimeout,
} from "../providers/turnBudget";

// Discrete events only; streaming deltas are exempt (see turnBudget.ts).
// How long a finished turn waits for its provider session to interrupt or stop.
const decodeTimestamp = decodeUtcTimestamp;
const CLEANUP_TIMEOUT_MS = 1_000;
const RESPONSE_TRUNCATION_MARKER = "\n[Output truncated by Octant.]";
const textEncoder = new TextEncoder();

export type WorkTurnRuntimeOutcome =
  | {
      readonly kind: "completed";
      readonly response: string;
      readonly outputLimited?: true;
      readonly nativeNextMessages?: readonly string[] | undefined;
    }
  | { readonly kind: "cancelled" }
  | { readonly kind: "waiting"; readonly failure: WorkTurnFailure }
  | { readonly kind: "failed"; readonly failure: WorkTurnFailure };

export interface WorkTurnRuntimePort {
  canForceStop?(requestId: string): boolean;
  forceStop?(requestId: string): Promise<boolean>;
  run(input: {
    readonly command: StartWorkThreadTurnCommand;
    readonly providerSessionId: ProviderSessionId;
    readonly resumeCursor?: ProviderResumeCursor;
    readonly onSessionReady?: (handle: ProviderSessionHandle) => void;
    readonly projectRoot: string;
    /** The Project's extra folders, granted what `projectRoot` is granted. */
    readonly extraFolders?: ReadonlyArray<string>;
    /** The thread's attachments folder, which the session reads and never writes. */
    readonly attachmentsFolder?: string;
    /** Where the thread's runtime keeps its own scratch. */
    readonly runtimeScratch?: ProviderRuntimeScratch;
    readonly driver: ProviderDriver;
    readonly signal: AbortSignal;
    /** Host-owned retained admission proof, rechecked after session startup immediately before send. */
    readonly admissionCurrent?: () => boolean;
    readonly attachments?: ReadonlyArray<ProviderAttachmentInput>;
    readonly context?: ReadonlyArray<ProviderContextBlock>;
    /** Claims only the exact prepared notes after the final admission check. */
    readonly takeProductFeedback?: (maxAttachments?: number) => {
      readonly context?: string;
      readonly attachments: ReadonlyArray<ProviderAttachmentInput>;
    };
    readonly modelOptionValues?: ProviderModelOptionValues;
    /** The thread's access; absent reads as ask-first, which Work always was. */
    readonly access?: WorkAccess;
    /**
     * Whether the provider's own reviewer answers approvals for this turn.
     * Resolved by the host from Auto access, the chosen Auto reviewer,
     * provider capability, and Strict outside-content taint; absent keeps it off.
     */
    readonly harnessAutoReviewEnabled?: boolean;
    /** The thread's opt-in sandbox at Full access; dropped unless access is Full access. */
    readonly fullAccessSandbox?: boolean;
    /** Strict for this launch, as the host resolved it; absent is Strict. */
    readonly strict?: boolean;
    /** The thread chose the runtime's own artifact tool and this turn offers it. */
    readonly nativeArtifacts?: boolean;
    /** What the session may load of the provider's own setup; absent keeps it all off. */
    readonly nativeSetup?: ProviderNativeSetup;
    readonly prediction?: NativePromptPrediction | undefined;
    /** The host's schedule for this thread's wake-ups; absent offers the runtime none. */
    readonly wakeups?: ProviderWakeupSchedule;
    /**
     * The runtime started this turn by itself in the thread's kept session (a
     * background task ended or a watch reported). The turn attaches to what
     * the runtime already runs instead of sending the prompt, which only
     * records why the turn exists.
     */
    readonly runtimeTurn?: true;
    /**
     * The thread's terms when the turn was admitted (see
     * {@link workSessionTerms}); a kept session is stopped once the thread's
     * terms differ.
     */
    readonly sessionTerms?: string;
    readonly appManagedTools?: AppManagedToolSet;
    /**
     * The turn's record of tool calls about to take effect: each call the host
     * runs is journaled before it runs and settled after, and the runtime's own
     * tool reports are recorded as they are read. A restart reads it to tell
     * whether the turn it cut off left a call nobody saw finish.
     */
    readonly toolEffects?: TurnToolEffects;
    /**
     * Records that the runtime's own web search, page fetch, or hosted tool
     * put outside content in front of the model. Without it such a call stops
     * the turn.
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
    readonly onUsage?: (usage: Extract<ProviderRuntimeEvent, { readonly kind: "usage" }>) => void;
    /**
     * Told of each compaction the runtime made by itself during this turn, so
     * the thread's context ledger can record it.
     */
    readonly onAutomaticCompaction?: (sighting: AutomaticCompactionSighting) => void;
    /** The prompt is about to go to the provider, so the turn may now be charged. */
    readonly onPromptSent?: () => void;
    readonly onDelta?: (response: string) => void;
    /** The endpoint is sending the request again. */
    readonly onRetrying?: (
      notice: Extract<ProviderRuntimeEvent, { readonly kind: "retrying" }>,
    ) => void;
    /** Text, reasoning, or a tool call arrived, so the retry wait is over. */
    readonly onRetryCleared?: () => void;
    /** The provider's restated task list, whole, whenever it moves. */
    readonly onTasks?: (tasks: ThreadTaskProgressList) => void;
    /** The turn's tool calls, whole, whenever one starts, moves, or ends. */
    readonly onToolSteps?: (toolSteps: ThreadToolSteps) => void;
    /** Repeated identical tool call noticed outside Strict. */
    readonly onLoopNoticed?: (notice: TurnLoopNotice) => void;
    /** Repeated identical tool call stopped the turn under Strict. */
    readonly onLoopStopped?: (notice: TurnLoopNotice) => void;
    /** Stalled-turn limit elapsed outside Strict without stopping the turn. */
    readonly onStallNoticed?: (notice: TurnStallNotice) => void;
    /**
     * The turn's cumulative reasoning total in whole milliseconds, restated
     * when a span closes. Never reasoning text — only the measured total.
     */
    readonly onReasoningMs?: (reasoningMs: number) => void;
    /**
     * How many tool calls the turn keeps: the person's setting for the level
     * this turn runs at, or `"off"` for no limit. Absent reads as the default
     * below Full access.
     */
    readonly toolStepLimit?: number | "off";
    /** Keeps each call's input and output outside the journal; absent keeps none. */
    readonly toolCallRecords?: ThreadToolCallRecorder;
    readonly onChildActivity?: (event: ProviderChildActivityEvent) => void;
    readonly onRequestSettled?: (
      input: { readonly providerSessionId: ProviderSessionId; readonly providerCallbackId: string },
      release: (settled?: {
        readonly person: boolean;
        /** The request journal's own ask stamp; a person-facing wait starts there. */
        readonly requestedAt?: UtcTimestamp;
        /** The request journal's own settle stamp; the wait ends there, not at the callback. */
        readonly settledAt?: UtcTimestamp;
      }) => void,
    ) => () => void;
    /** Told once when the turn is over, whatever its outcome, with what it cost and how it ran. */
    readonly onTurnEnded?: (turn: TurnEndSummary) => void;
    /** Tells the navigation read what the running turn is doing, from its start to its end. */
    readonly liveTurn?: LiveTurnTracker;
    /** The wall clock the turn is timed against. */
    readonly clock?: () => string;
  }): Promise<WorkTurnRuntimeOutcome>;
  /** Shows an Octant Shield decision on the thread's running turn, if one runs. */
  recordShieldReview?(review: WorkShieldReview & { readonly threadId: string }): void;
}

type WorkTurnRunInput = Parameters<WorkTurnRuntimePort["run"]>[0];

/** One Octant Shield decision for a running Work turn's tool steps. */
type WorkShieldReview = Parameters<typeof recordThreadShieldReview>[1];

/** What a turn tells its meter as the provider's events arrive. */
interface WorkTurnMeter {
  readonly observe: (event: ProviderRuntimeEvent) => void;
  /** The prompt is about to be sent; the wait for a first token starts here. */
  readonly sent: () => void;
}

export interface WorkTurnRuntimeOptions {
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
  /** A fixed stalled-turn limit, for a caller with no host setting to read. */
  readonly timeoutMs?: number;
  /**
   * Keeps a thread's provider session past its turn while the runtime runs
   * background work, as a Code session is kept. Absent, every session stops
   * when its turn ends.
   */
  readonly outlivingSessions?: Pick<OutlivingSessions, "acquire">;
  /** The notes connector apps left for the model in a thread, sent with each turn. */
  readonly connectorAppNotes?: (threadId: string) => ReadonlyArray<ProviderContextBlock>;
}

/** The key a Work thread's kept provider session is held under. */
export function workSessionKey(threadId: WorkThreadId): string {
  return `work:${String(threadId)}`;
}

/**
 * The terms a Work thread's session is started on: its level, its provider
 * and model, and the folder authority its Project grants it (the Project's
 * current binding and root, the thread's approved working folder, and the
 * extra folders). A kept session started on other terms is stopped, so it
 * never goes on acting as the thread no longer is or reaching a folder the
 * Project no longer grants. Undefined when the thread can run no turn: it is
 * archived or Done, or its Project is gone, archived or no longer grants its
 * working folder.
 */
export function workSessionTerms(
  thread: WorkThread,
  project: Project | undefined,
): string | undefined {
  if (thread.lifecycle !== "active" || thread.completionConfirmed === true) return undefined;
  if (project?.type !== "work" || project.lifecycle !== "active") return undefined;
  let workingFolder: string | undefined;
  try {
    workingFolder = approvedWorkingFolderRoot(project, thread.workingFolderId);
  } catch {
    workingFolder = undefined;
  }
  if (workingFolder === undefined) return undefined;
  return JSON.stringify([
    String(project.bindingHistory.at(-1)?.revisionId ?? ""),
    project.binding.canonicalRoot,
    workingFolder,
    [...projectExtraFolderRoots(project)].sort(),
    thread.access,
    thread.fullAccessSandbox === true,
    thread.strict ?? null,
    project.defaultStrict ?? null,
    project.autoReviewer ?? null,
    String(thread.providerInstanceId),
    String(thread.modelId),
    thread.modelOptionValues ?? null,
    String(thread.projectId),
    thread.bindingRevisionId === undefined ? null : String(thread.bindingRevisionId),
    thread.workingFolderId === undefined ? null : String(thread.workingFolderId),
    thread.workingDirectory ?? null,
  ]);
}

/**
 * Provider-backed Work turn runner. Acquires the driver in Work mode with
 * project-backed workspace and optional request-projection context, then
 * streams text deltas into a bounded durable response. The session runs at the
 * thread's level with the shell and Git a Code session at that level has;
 * worktree, checkout and pull-request authority stay Code's.
 */
export class WorkTurnRuntime implements WorkTurnRuntimePort {
  readonly #stalledTurnLimitMs: (turn: StalledTurnScope) => number | null;
  readonly #providerToolCallPauseLimitMs: () => number | null;
  readonly #cleanupTimeoutMs: number;
  readonly #forceStops = new Map<
    string,
    {
      readonly kill: () => Promise<boolean>;
      readonly interrupt: () => Effect.Effect<void, ProviderFailure>;
    }
  >();

  canForceStop(requestId: string): boolean {
    return this.#forceStops.has(requestId);
  }
  async forceStop(requestId: string): Promise<boolean> {
    return (await this.#forceStops.get(requestId)?.kill()) ?? false;
  }
  /** Each running turn's review rows, by thread: one Work thread runs one turn at a time. */
  readonly #shieldReviews = new Map<string, (review: WorkShieldReview) => void>();
  /** Each running turn's stop, by thread, read by a kept session's request reviews. */
  readonly #turnSignals = new Map<string, AbortSignal>();
  readonly #outlivingSessions: Pick<OutlivingSessions, "acquire"> | undefined;
  readonly #connectorAppNotes: WorkTurnRuntimeOptions["connectorAppNotes"];

  constructor(options: WorkTurnRuntimeOptions = {}) {
    this.#outlivingSessions = options.outlivingSessions;
    this.#connectorAppNotes = options.connectorAppNotes;
    const fixedLimitMs = options.timeoutMs ?? DEFAULT_STALLED_TURN_LIMIT_MS;
    this.#stalledTurnLimitMs = options.stalledTurnLimitMs ?? (() => fixedLimitMs);
    this.#providerToolCallPauseLimitMs =
      options.providerToolCallPauseLimitMs ?? (() => DEFAULT_PROVIDER_TOOL_CALL_PAUSE_LIMIT_MS);
    this.#cleanupTimeoutMs = Math.max(1, Math.min(fixedLimitMs, CLEANUP_TIMEOUT_MS));
  }

  /**
   * Shows Octant Shield's decision on an approval the running turn's tools
   * asked for out of band (the Octant Harness's own approvals) as a review
   * row among the turn's tool steps. A thread with no running turn has no
   * row to add it to; the approval journal that asked still holds it.
   */
  recordShieldReview(review: WorkShieldReview & { readonly threadId: string }): void {
    this.#shieldReviews.get(review.threadId)?.(review);
  }

  async run(input: WorkTurnRunInput): Promise<WorkTurnRuntimeOutcome> {
    const clock = input.clock ?? (() => new Date().toISOString());
    const startedAt = clock();
    // Re-based when the prompt is sent, so the wait for a first token never
    // includes starting the provider's session.
    let timing = startTurnMetrics(startedAt);
    input.liveTurn?.begin(startedAt);
    let outcome: WorkTurnRuntimeOutcome | undefined;
    try {
      outcome = await this.#runTurn(input, {
        observe: (event) => {
          timing = observeTurnMetrics(timing, event);
          input.liveTurn?.observe(event);
        },
        sent: () => {
          timing = startTurnMetrics(clock());
        },
      });
    } finally {
      this.#forceStops.delete(String(input.command.requestId));
      input.liveTurn?.end(outcome?.kind === "completed" ? "completed" : "stopped");
    }
    try {
      input.onTurnEnded?.(
        summarizeTurnEnd({
          metrics: timing,
          stopReason: stopReasonOf(outcome),
          startedAt,
          endedAt: clock(),
        }),
      );
    } catch {
      // Measuring a turn never decides how it ends.
    }
    return outcome;
  }

  async #runTurn(input: WorkTurnRunInput, meter: WorkTurnMeter): Promise<WorkTurnRuntimeOutcome> {
    try {
      if (input.signal.aborted) return { kind: "cancelled" };
      const strict = input.strict !== false;
      const idleLimitMs = this.#stalledTurnLimitMs({
        fullAccess: input.access === "full-access",
        strict,
      });
      const stallAction = decideTurnStallAction({ strict });
      const idle = await Effect.runPromise(
        makeIdleTimeout(idleLimitMs, this.#providerToolCallPauseLimitMs()),
      );
      const execution = Effect.scoped(
        this.#execute(input, idle, meter, { strict, idleLimitMs, stallAction }).pipe(
          Effect.catch((error) => Effect.succeed<WorkTurnRuntimeOutcome>(failureOutcome(error))),
        ),
      ).pipe(Effect.map((outcome): LifecycleResult => ({ kind: "outcome", outcome })));
      const abortBoundary = abortEffect(input.signal).pipe(
        Effect.flatMap(() => {
          const owned = this.#forceStops.get(String(input.command.requestId));
          return owned === undefined
            ? Effect.void
            : owned.interrupt().pipe(Effect.catch(() => Effect.void));
        }),
        Effect.as<LifecycleResult>({ kind: "cancelled" }),
      );
      const boundary =
        stallAction === "stop"
          ? Effect.raceFirst(
              abortBoundary,
              idle.expired.pipe(Effect.as<LifecycleResult>({ kind: "timeout" })),
            )
          : abortBoundary;
      const result = await Effect.runPromise(Effect.raceFirst(execution, boundary));
      if (result.kind === "cancelled") return { kind: "cancelled" };
      if (result.kind === "timeout") {
        return {
          kind: "waiting",
          failure: {
            category: "interrupted",
            message: "Provider turn timed out with an ambiguous outcome.",
          },
        };
      }
      return result.outcome;
    } catch (error) {
      if (input.signal.aborted) return { kind: "cancelled" };
      return failureOutcome(error);
    }
  }

  #execute(
    input: WorkTurnRunInput,
    idle: IdleTimeout,
    meter: WorkTurnMeter,
    guard: {
      readonly strict: boolean;
      readonly idleLimitMs: number | null;
      readonly stallAction: "notice" | "stop";
    },
  ): Effect.Effect<WorkTurnRuntimeOutcome, ProviderFailure, Scope.Scope> {
    const cleanupTimeoutMs = this.#cleanupTimeoutMs;
    const shieldReviews = this.#shieldReviews;
    const turnSignals = this.#turnSignals;
    const keeper = this.#outlivingSessions;
    const forceStops = this.#forceStops;
    const connectorAppNotes = this.#connectorAppNotes;
    return Effect.gen(function* () {
      yield* Effect.addFinalizer(() =>
        Effect.promise(async () => {
          await input.appManagedTools?.close?.();
        }).pipe(Effect.catchCause(() => Effect.logWarning("App-managed tool cleanup failed."))),
      );
      const clock = input.clock ?? (() => new Date().toISOString());
      let reachedTerminalEvent = false;
      const shareEventLoop = makeEventLoopShare();
      let loopState = INITIAL_TURN_LOOP_STATE;
      const loopStopped = yield* Deferred.make<void>();
      if (guard.stallAction === "notice" && guard.idleLimitMs !== null) {
        const noticedIdleMs = guard.idleLimitMs;
        yield* Effect.forkScoped(
          idle.expired.pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                input.onStallNoticed?.({
                  kind: "turn-stall-noticed",
                  idleMs: noticedIdleMs,
                  occurredAt: decodeTimestamp(clock()),
                });
              }),
            ),
            Effect.catch(() => Effect.void),
          ),
        );
      }
      const outsideContentMarks = input.outsideContentMarks ?? NO_RUNTIME_OUTSIDE_CONTENT_MARKS;
      // An earlier turn's read that could not be marked is still in the
      // session this turn would resume.
      if (outsideContentMarks.settleOwed(String(input.command.threadId)).status === "refused") {
        return yield* Effect.fail<ProviderFailure>({
          category: "provider-failed",
          message: RUNTIME_OUTSIDE_CONTENT_REFUSAL,
        });
      }
      let toolSteps: ThreadToolSteps | undefined;
      // One tracker per turn: reasoning spans and tool-call bounds fold from
      // the same provider stamps the journal keeps, so live and rebuilt
      // views show identical measurements.
      const turnTiming = createTurnActivityTiming();
      const stepLimit =
        input.toolStepLimit === "off"
          ? undefined
          : (input.toolStepLimit ?? DEFAULT_THREAD_TOOL_STEPS_PER_TURN);
      // The event budget follows the same limit: off, no turn is stopped.
      // It is one of Octant's own limits, so it stops a turn only under
      // Strict; outside it a long turn keeps running.
      const maxEvents =
        (guard.strict ? turnRuntimeEventBudget(stepLimit) : undefined) ?? Number.POSITIVE_INFINITY;
      // An Octant Harness turn's runtime announces no tool call of its own:
      // every tool it has is one Octant runs for it, so the request is the
      // only sign of the call and the host gives it its row.
      const announcesNoCall = isNativeHarnessDriverKind(input.driver.kind);
      const recordedOnly = outsideContentRecordedOnly({
        mode: "work",
        executionPolicy: workThreadAccessOf(input.access ?? DEFAULT_WORK_ACCESS).executionPolicy,
      });
      // Octant Shield's answer to an approval shows on the transcript beside
      // the turn's tool rows, whether the runtime asked through its session
      // or the turn's own tools asked out of band.
      const showShieldReview = (review: WorkShieldReview) => {
        toolSteps = recordThreadShieldReview(toolSteps, review, stepLimit);
        input.onToolSteps?.(toolSteps);
      };
      const threadKey = String(input.command.threadId);
      shieldReviews.set(threadKey, showShieldReview);
      turnSignals.set(threadKey, input.signal);
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          if (shieldReviews.get(threadKey) === showShieldReview) shieldReviews.delete(threadKey);
          if (turnSignals.get(threadKey) === input.signal) turnSignals.delete(threadKey);
        }),
      );
      // A thread that asked for the sandbox at Full access never runs open on a
      // runtime that cannot keep it.
      if (
        refusesFullAccessSandbox({
          access: {
            ...workThreadAccessOf(input.access ?? DEFAULT_WORK_ACCESS),
            fullAccessSandbox: input.fullAccessSandbox,
          },
          driverKind: input.driver.kind,
        })
      ) {
        return yield* Effect.fail<ProviderFailure>({
          category: "unsupported",
          message: FULL_ACCESS_SANDBOX_UNSUPPORTED,
        });
      }
      const sandboxAdmission = beginSandboxTurn({
        threadId: String(input.command.threadId),
        projectId: String(input.command.authority.projectId),
        mode: "work",
        root: input.projectRoot,
        provider: input.driver.kind,
      });
      if (sandboxAdmission.status === "refused")
        return yield* Effect.fail<ProviderFailure>({
          category: "unsupported",
          message: sandboxAdmission.message,
        });
      const sandboxTurn = sandboxAdmission.turn;
      yield* Effect.addFinalizer(() =>
        Effect.promise(async () => {
          await sandboxTurn.end();
        }),
      );
      const sandboxPolicy = sandboxTurn.selection;
      // The session start's Strict value and kept sandbox, read once so the
      // start below and the kept session's credential posture agree. Absent
      // `strict` on the start is Strict.
      const startStrict =
        sandboxTurn.strict === undefined
          ? undefined
          : sandboxTurn.legacy === true
            ? false
            : sandboxTurn.strict;
      const startFullAccessSandbox =
        (sandboxTurn.strict ?? input.fullAccessSandbox) === true || sandboxPolicy !== undefined;
      const acquire = input.driver.acquire({
        ...(sandboxPolicy === undefined ? {} : { sandboxPolicy }),
        instanceId: input.command.authority.providerInstanceId,
        projectRoot: input.projectRoot,
        ...(input.extraFolders === undefined ? {} : { extraFolders: input.extraFolders }),
        ...(input.attachmentsFolder === undefined
          ? {}
          : { attachmentsFolder: input.attachmentsFolder }),
        ...(input.runtimeScratch === undefined ? {} : { runtimeScratch: input.runtimeScratch }),
        mode: "work",
        workRequest: {
          projectId: input.command.authority.projectId,
          threadId: input.command.threadId,
          sessionId: input.providerSessionId,
          get signal() {
            return turnSignals.get(threadKey);
          },
          onApprovalReviewed: (review) => shieldReviews.get(threadKey)?.(review),
        },
      });
      // A kept connection is one session's: another session, folder or
      // provider opens a new one and stops the kept one first.
      const connection = yield* keeper === undefined
        ? acquire
        : keeper.acquire(
            workSessionKey(input.command.threadId),
            JSON.stringify([
              String(input.command.authority.providerInstanceId),
              input.projectRoot,
              input.extraFolders ?? [],
              sandboxPolicy?.context.sessionId ?? null,
              sandboxTurn.strict ?? false,
              sandboxTurn.legacy ?? false,
              input.harnessAutoReviewEnabled === true,
              input.attachmentsFolder ?? "",
              // A kept runtime holds the folder it started with, so a change
              // (Leave no trace marked) starts a new one.
              input.runtimeScratch ?? null,
              String(input.providerSessionId),
            ]),
            acquire,
            input.sessionTerms,
            {
              strict: startStrict !== false,
              executionPolicy: workThreadAccessOf(input.access ?? DEFAULT_WORK_ACCESS)
                .executionPolicy,
              fullAccessSandbox: startFullAccessSandbox,
              sandboxPolicy: sandboxPolicy !== undefined,
            },
            input.runtimeTurn,
          );
      if (input.runtimeTurn === true && connection.attachRuntimeTurn === undefined) {
        return yield* Effect.fail<ProviderFailure>({
          category: "unsupported",
          message: "This provider cannot open a turn it started itself.",
        });
      }
      input.liveTurn?.connect({
        connection,
        sessionId: input.providerSessionId,
        providerInstanceId: input.command.authority.providerInstanceId,
        takesSteeredResults: input.harnessAutoReviewEnabled !== true,
      });
      yield* Effect.addFinalizer(() =>
        Effect.gen(function* () {
          if (!reachedTerminalEvent) {
            yield* boundedCleanup(connection.interrupt(input.providerSessionId), cleanupTimeoutMs);
          }
          yield* boundedCleanup(connection.stop(input.providerSessionId), cleanupTimeoutMs);
        }),
      );
      const options = {
        ...(startStrict === undefined ? {} : { strict: startStrict }),
        sessionId: input.providerSessionId,
        ...(input.modelOptionValues === undefined
          ? {}
          : { modelOptionValues: input.modelOptionValues }),
        // The session starts at the thread's level exactly as a Code session
        // at that level does: shell, Git and edits follow it. The provider's
        // own reviewer is enabled only when the host resolved it for this turn
        // (respecting Auto reviewer choice, capability, and Strict taint).
        executionPolicy: workThreadAccessOf(input.access ?? DEFAULT_WORK_ACCESS).executionPolicy,
        ...(input.harnessAutoReviewEnabled === true ? { autoApprove: true } : {}),
        ...(startFullAccessSandbox ? { fullAccessSandbox: true } : {}),
        tools: input.appManagedTools?.definitions ?? [],
        ...(input.nativeArtifacts === true ? { nativeArtifacts: true } : {}),
        ...(input.nativeSetup === undefined ? {} : { nativeSetup: input.nativeSetup }),
        ...(input.prediction === undefined ? {} : { nativePromptPrediction: true as const }),
        ...(input.wakeups === undefined ? {} : { wakeups: input.wakeups }),
        // The agent's own asks to plan first or to leave Plan reach the person
        // as level-change requests, which the Work request service carries out.
        levelChanges: true,
      };
      const handle = yield* input.resumeCursor === undefined
        ? connection.start({ ...options, modelId: input.command.authority.modelId })
        : connection.resume({
            ...options,
            modelId: input.command.authority.modelId,
            resumeCursor: input.resumeCursor,
          });
      const kill = connection.forceStop;
      if (kill !== undefined)
        forceStops.set(String(input.command.requestId), {
          kill: () =>
            Effect.runPromise(
              kill(input.providerSessionId).pipe(
                Effect.as(true),
                Effect.catch(() => Effect.succeed(false)),
              ),
            ),
          interrupt: () => connection.interrupt(input.providerSessionId),
        });
      if (input.onSessionReady !== undefined) {
        yield* Effect.try({
          try: () => input.onSessionReady?.(handle),
          catch: () => ({
            category: "provider-failed" as const,
            message: "Work session identity could not be saved.",
          }),
        });
      }

      if (input.signal.aborted) {
        yield* connection.interrupt(input.providerSessionId).pipe(Effect.catch(() => Effect.void));
        return { kind: "cancelled" };
      }
      let handledEvents = 0;
      let response = "";
      const appendResponse = makeBoundedResponse();
      let tasks: ThreadTaskProgressList | undefined;
      // New tasks a full plan turned away, kept until the restatement that
      // follows them can drop the tasks they replace.
      const turnedAwayTasks = new Map<string, ThreadTaskProgress>();
      let terminal: ProviderRuntimeEvent | undefined;
      const pendingRequestHolds = new Map<string, Deferred.Deferred<void>>();
      const pendingRequestCleanups = new Map<string, () => void>();
      const releaseRequestHold = (key: string) => {
        const hold = pendingRequestHolds.get(key);
        if (hold === undefined) return;
        pendingRequestHolds.delete(key);
        pendingRequestCleanups.get(key)?.();
        pendingRequestCleanups.delete(key);
        void Effect.runPromise(Deferred.succeed(hold, undefined));
      };
      const answeredToolRequests = new AnsweredRequests();
      const compactions = new TurnCompactions();
      const events = yield* subscribeThenSend({
        connection,
        consume: (runtimeEvents) =>
          runtimeEvents.pipe(
            Stream.filter((event) => event.sessionId === input.providerSessionId),
            Stream.map(makeTurnTextParagraphs()),
            Stream.takeUntil((event) => isTerminalEvent(event) || handledEvents > maxEvents),
            Stream.tap(() => shareEventLoop),
            Stream.tap((event) => idle.observe(event)),
            // Liveness only restarts the idle clock above; nothing else sees it.
            Stream.filter((event) => event.kind !== "liveness"),
            Stream.tap((event) => Effect.sync(() => meter.observe(event))),
            Stream.tap((event) => Effect.sync(() => input.observeRemoteCommand?.(event))),
            Stream.tap((event) =>
              Effect.sync(() => input.toolEffects?.observe(event, input.appManagedTools)),
            ),
            Stream.runForEach((event) =>
              Effect.gen(function* () {
                // Timed before any case may ignore the event: the same
                // provider stamps bound reasoning spans and call durations.
                const provenance =
                  event.synthesized === true ? ("synthesized" as const) : undefined;
                const reasoningTotal = turnTiming.observeEvent({
                  isReasoning: event.kind === "reasoning-delta",
                  occurredAt: event.occurredAt,
                  ...(provenance === undefined ? {} : { provenance }),
                });
                if (reasoningTotal !== undefined) input.onReasoningMs?.(reasoningTotal);
                if (event.kind === "tool-start") {
                  turnTiming.callStarted({
                    toolCallId: event.toolCallId,
                    occurredAt: event.occurredAt,
                    ...(provenance === undefined ? {} : { provenance }),
                  });
                }
                if (countsTowardTurnEventBudget(event)) handledEvents += 1;
                // Marked before the budget is looked at: what the runtime
                // read reached its model either way.
                const markToolRow = (
                  toolCallId: string,
                  toolName: string,
                  labels: ReadonlyArray<ShieldWatcherLabel>,
                ) => {
                  const next = markThreadToolStepOutsideContent(
                    toolSteps,
                    {
                      toolCallId,
                      toolName,
                      // At Full access the mark is recorded only: a quiet tag.
                      mark: recordedOnly ? { labels, recordedOnly: true } : { labels },
                    },
                    stepLimit,
                  );
                  if (next === undefined || next === toolSteps) return;
                  toolSteps = next;
                  input.onToolSteps?.(next);
                };
                if (event.kind === "outside-content-result") {
                  const watched = outsideContentMarks.watch(String(input.command.threadId), event);
                  if (watched.status === "refused") {
                    return yield* Effect.fail<ProviderFailure>({
                      category: "provider-failed",
                      message: RUNTIME_OUTSIDE_CONTENT_REFUSAL,
                    });
                  }
                  markToolRow(event.toolCallId, event.toolName, watched.labels);
                  return;
                }
                if (event.kind === "outside-content-read") {
                  const marked = outsideContentMarks.mark(String(input.command.threadId), event);
                  if (marked.status === "marked") {
                    markToolRow(event.toolCallId, event.toolName, []);
                    // Under Strict the runtime's own reviewer, chosen for this
                    // session while the thread was unmarked, would keep
                    // answering approvals for the rest of it; the next turn
                    // starts without it. Outside Strict the read only marks the
                    // thread and the reviewer keeps answering, as it does in
                    // the provider's own app.
                    if (guard.strict && input.harnessAutoReviewEnabled === true) {
                      return yield* Effect.fail<ProviderFailure>({
                        category: "interrupted",
                        message: RUNTIME_OUTSIDE_CONTENT_AUTO_REVIEW_STOP,
                      });
                    }
                    return;
                  }
                  // The scope's finalizer interrupts the session, as for any
                  // turn that ends before its terminal event.
                  return yield* Effect.fail<ProviderFailure>({
                    category: "provider-failed",
                    message: RUNTIME_OUTSIDE_CONTENT_REFUSAL,
                  });
                }
                // A connector tool's start names no command; its name alone
                // says whether it merges.
                if (
                  event.kind === "tool-start" ||
                  (event.kind === "tool-progress" && event.argument !== undefined)
                ) {
                  const observation = input.forgeChanges?.observe({
                    threadId: String(input.command.threadId),
                    ...(event.argument === undefined ? {} : { command: event.argument }),
                    ...(event.kind === "tool-start" ? { toolName: event.toolName } : {}),
                    toolCallId: event.toolCallId,
                    fullAccess:
                      workThreadAccessOf(input.access ?? DEFAULT_WORK_ACCESS).executionPolicy ===
                      "full-access",
                  });
                  if (observation instanceof Promise) yield* Effect.promise(() => observation);
                }
                if (handledEvents > maxEvents) return;
                input.toolCallRecords?.observe(event);
                if (event.kind !== "tool-request") {
                  const loopCheck = observeTurnRuntimeEvent(loopState, event, {
                    strict: guard.strict,
                  });
                  loopState = loopCheck.next;
                  if (loopCheck.loop !== undefined) {
                    const notice: TurnLoopNotice = {
                      kind:
                        loopCheck.loop.kind === "stop" ? "turn-loop-stopped" : "turn-loop-noticed",
                      toolName: sanitizeLoopNoticeToolName(loopCheck.loop.toolName),
                      count: loopCheck.loop.count,
                      occurredAt: decodeTimestamp(clock()),
                    };
                    if (loopCheck.loop.kind === "stop") {
                      input.onLoopStopped?.(notice);
                      yield* connection
                        .interrupt(input.providerSessionId)
                        .pipe(Effect.catch(() => Effect.void));
                      yield* Deferred.succeed(loopStopped, undefined);
                      return;
                    }
                    input.onLoopNoticed?.(notice);
                  }
                }
                // Kept in the record above; never a step or a turn event.
                if (event.kind === "tool-call-content") return;
                if (event.kind === "usage") input.onUsage?.(event);
                const sighting = compactions.observe(event);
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
                if (event.kind === "child-agent-activity") input.onChildActivity?.(event);
                if (event.kind === "text-delta") {
                  response = appendResponse(event.text);
                  input.onDelta?.(response);
                }
                if (endsHarnessRetryWait(event)) input.onRetryCleared?.();
                if (event.kind === "retrying") input.onRetrying?.(event);
                if (event.kind === "task-progress") {
                  const task: ThreadTaskProgress = {
                    taskId: event.taskId,
                    state: event.status === "in-progress" ? "running" : event.status,
                    summary: event.summary,
                    ...(event.runningSummary === undefined
                      ? {}
                      : { runningSummary: event.runningSummary }),
                  };
                  const next = upsertThreadTaskProgress(tasks, task);
                  if (next === tasks) {
                    if (turnedAwayTasks.size < MAX_THREAD_TASKS_PER_TURN)
                      turnedAwayTasks.set(task.taskId, task);
                    return;
                  }
                  tasks = next;
                  input.onTasks?.(next);
                }
                if (event.kind === "task-list") {
                  const next = restateThreadTaskList(tasks, event.taskIds, turnedAwayTasks);
                  turnedAwayTasks.clear();
                  if (next === tasks) return;
                  tasks = next;
                  input.onTasks?.(next);
                }
                const callTiming =
                  event.kind === "tool-success" || event.kind === "tool-failure"
                    ? turnTiming.callEnded({
                        toolCallId: event.toolCallId,
                        occurredAt: event.occurredAt,
                        ...(provenance === undefined ? {} : { provenance }),
                      })
                    : undefined;
                const nextToolSteps = recordThreadToolStep(toolSteps, event, stepLimit, callTiming);
                if (nextToolSteps !== toolSteps && nextToolSteps !== undefined) {
                  toolSteps = nextToolSteps;
                  input.onToolSteps?.(nextToolSteps);
                }
                if (event.kind === "tool-request") {
                  if (!answeredToolRequests.answer(event.requestId)) return;
                  const loopCheck = observeTurnRuntimeEvent(loopState, event, {
                    strict: guard.strict,
                  });
                  loopState = loopCheck.next;
                  if (loopCheck.loop !== undefined) {
                    const notice: TurnLoopNotice = {
                      kind:
                        loopCheck.loop.kind === "stop" ? "turn-loop-stopped" : "turn-loop-noticed",
                      toolName: sanitizeLoopNoticeToolName(loopCheck.loop.toolName),
                      count: loopCheck.loop.count,
                      occurredAt: decodeTimestamp(clock()),
                    };
                    if (loopCheck.loop.kind === "stop") {
                      input.onLoopStopped?.(notice);
                      yield* connection
                        .interrupt(input.providerSessionId)
                        .pipe(Effect.catch(() => Effect.void));
                      yield* Deferred.succeed(loopStopped, undefined);
                      return;
                    }
                    input.onLoopNoticed?.(notice);
                  }
                  const toolSet = recordedToolSet(
                    input.toolEffects,
                    input.appManagedTools,
                    String(input.command.threadId),
                  );
                  const offered = toolSet?.definitions.some(
                    (definition) => definition.name === event.toolName,
                  );
                  if (toolSet === undefined || offered !== true) {
                    yield* connection
                      .answerTool({
                        sessionId: input.providerSessionId,
                        requestId: event.requestId,
                        resultJson: JSON.stringify({ error: "tool-unavailable" }),
                        isError: true,
                      })
                      .pipe(Effect.catch(() => Effect.void));
                    return;
                  }
                  const requestSignal = connection.toolRequestSignal?.({
                    sessionId: input.providerSessionId,
                    requestId: event.requestId,
                  });
                  const executionSignal =
                    requestSignal === undefined
                      ? input.signal
                      : AbortSignal.any([input.signal, requestSignal]);
                  if (executionSignal.aborted) return;
                  // Keyed by the request id, which the call's record is kept
                  // under, so the row opens that record.
                  const showAppTool = (
                    state: "started" | "completed" | "failed",
                    timing?: ThreadCallTiming,
                  ) => {
                    if (!announcesNoCall) return;
                    const next = recordThreadAppToolStep(
                      toolSteps,
                      { toolCallId: event.requestId, toolName: event.toolName, state },
                      stepLimit,
                      timing,
                    );
                    if (next === undefined || next === toolSteps) return;
                    toolSteps = next;
                    input.onToolSteps?.(next);
                  };
                  const appToolStartedAt = clock();
                  showAppTool("started");
                  let appToolApprovalWaitMs = 0;
                  const execution = yield* idle.during(
                    Effect.promise(async () => {
                      try {
                        return await toolSet.execute({
                          name: event.toolName,
                          inputJson: event.inputJson,
                          signal: executionSignal,
                          toolCallId: event.requestId,
                          onApprovalWait: (waitMs) => {
                            appToolApprovalWaitMs += waitMs;
                          },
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
                  if (executionSignal.aborted) return;
                  // A refused call carries a mark only when it reached for a
                  // protected secret, which its row then shows.
                  if (execution.outsideContent !== undefined) {
                    markToolRow(event.requestId, event.toolName, execution.outsideContent.labels);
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
                    const next = markThreadToolStepConnectorApp(
                      toolSteps,
                      { toolCallId: event.requestId, toolName: event.toolName, connectorApp },
                      stepLimit,
                    );
                    if (next !== undefined && next !== toolSteps) {
                      toolSteps = next;
                      input.onToolSteps?.(next);
                    }
                  }
                  if (execution.isError !== true && execution.canvasPreview !== undefined) {
                    const next = markThreadToolStepCanvasPreview(
                      toolSteps,
                      {
                        toolCallId: event.requestId,
                        toolName: event.toolName,
                        canvasPreview: execution.canvasPreview,
                      },
                      stepLimit,
                    );
                    if (next !== undefined && next !== toolSteps) {
                      toolSteps = next;
                      input.onToolSteps?.(next);
                    }
                  }
                  if (execution.sentMessages !== undefined) {
                    const next = markThreadToolStepSentMessages(
                      toolSteps,
                      {
                        toolCallId: event.requestId,
                        toolName: event.toolName,
                        sentMessages: execution.sentMessages,
                      },
                      stepLimit,
                    );
                    if (next !== undefined && next !== toolSteps) {
                      toolSteps = next;
                      input.onToolSteps?.(next);
                    }
                  }
                  if (execution.isError !== true && execution.routine !== undefined) {
                    const next = markThreadToolStepRoutine(
                      toolSteps,
                      {
                        toolCallId: event.requestId,
                        toolName: event.toolName,
                        routine: execution.routine,
                      },
                      stepLimit,
                    );
                    if (next !== undefined && next !== toolSteps) {
                      toolSteps = next;
                      input.onToolSteps?.(next);
                    }
                  }
                  // The run time is the actual execute interval minus any
                  // person wait the recorded call measured inside it. Without
                  // the recorded-call boundary a wait could sit inside the
                  // interval unseen, so no bounds are offered at all.
                  const appToolTiming: ThreadCallTiming | undefined =
                    input.toolEffects === undefined
                      ? undefined
                      : {
                          startedAt: decodeUtcTimestamp(appToolStartedAt),
                          endedAt: decodeUtcTimestamp(clock()),
                          ...(appToolApprovalWaitMs > 0
                            ? { approvalWaitMs: appToolApprovalWaitMs }
                            : {}),
                        };
                  showAppTool(execution.isError === true ? "failed" : "completed", appToolTiming);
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
                  yield* connection
                    .answerTool({
                      sessionId: input.providerSessionId,
                      requestId: event.requestId,
                      resultJson,
                      ...(execution.images === undefined ? {} : { images: execution.images }),
                      ...(execution.questionFiles === undefined
                        ? {}
                        : { questionFiles: execution.questionFiles }),
                      isError: execution.isError === true,
                    })
                    .pipe(Effect.catch(() => Effect.void));
                  return;
                }
                if (event.kind === "approval-request" || event.kind === "user-input-request") {
                  const providerCallbackId = normalizedProviderCallbackId(event.requestId);
                  if (providerCallbackId === undefined) return;
                  // A provider stamp cannot bound a person-facing wait: an
                  // ask may sit in a provider's queue or a screening before
                  // the request journal can see it. The wait the person
                  // spent is learned at settlement, from the journal's own
                  // ask and settle stamps — the provider event's stamp keeps
                  // ordering reasoning only.
                  const requestKey = `${String(event.sessionId)}:${providerCallbackId}`;
                  const hold = yield* Deferred.make<void>();
                  pendingRequestHolds.set(requestKey, hold);
                  const cleanup = input.onRequestSettled?.(
                    {
                      providerSessionId: event.sessionId,
                      providerCallbackId,
                    },
                    (settled) => {
                      // The wait is the request journal's own interval — its
                      // ask stamp through its settle, prorated to any open
                      // call by the tracker. Without the journal's ask stamp
                      // there is no honest start, so nothing is billed; an
                      // automated reviewer's settle is unbilled either way
                      // and still closes the ask.
                      if (event.kind === "approval-request") {
                        if (settled?.person === true && settled.requestedAt !== undefined) {
                          turnTiming.approvalAsked({
                            approvalId: providerCallbackId,
                            occurredAt: settled.requestedAt,
                            ...(event.toolCallId === undefined
                              ? {}
                              : { toolCallId: event.toolCallId }),
                          });
                          turnTiming.approvalAnswered({
                            approvalId: providerCallbackId,
                            occurredAt: settled.settledAt ?? clock(),
                          });
                        } else {
                          turnTiming.approvalSettled({ approvalId: providerCallbackId });
                        }
                      }
                      releaseRequestHold(requestKey);
                    },
                  );
                  if (cleanup !== undefined) {
                    pendingRequestCleanups.set(requestKey, cleanup);
                  }
                  yield* Effect.forkScoped(idle.during(Deferred.await(hold)));
                  return;
                }
                if (isTerminalEvent(event)) {
                  terminal = event;
                  const closed = turnTiming.closeReasoningAt(event.occurredAt);
                  if (closed !== undefined) input.onReasoningMs?.(closed);
                }
              }),
            ),
          ),
        send: Effect.suspend(() => {
          if (input.signal.aborted || input.admissionCurrent?.() === false)
            return Effect.fail({
              category: "unauthorized" as const,
              message: "Work turn admission is no longer current.",
            });
          const attach = connection.attachRuntimeTurn;
          if (input.runtimeTurn === true && attach !== undefined) {
            // The runtime is already running this turn; its held events go
            // out on the subscription above, and nothing is sent.
            meter.sent();
            return attach(input.providerSessionId).pipe(
              Effect.tap(() => Effect.sync(() => input.onPromptSent?.())),
            );
          }
          let feedback: ReturnType<NonNullable<typeof input.takeProductFeedback>> | undefined;
          try {
            feedback = input.takeProductFeedback?.(
              MAX_PROVIDER_ATTACHMENTS - (input.attachments?.length ?? 0),
            );
          } catch {
            return Effect.fail({
              category: "provider-failed" as const,
              message:
                "Selected product notes or the attachment budget changed. Refresh notes or remove attachments before sending again.",
            });
          }
          if (input.signal.aborted || input.admissionCurrent?.() === false)
            return Effect.fail({
              category: "unauthorized" as const,
              message: "Work turn admission is no longer current.",
            });
          const context: ReadonlyArray<ProviderContextBlock> = [
            ...(sandboxTurn.summary === ""
              ? []
              : [{ kind: "instructions" as const, text: sandboxTurn.summary }]),
            ...(input.context ?? []),
            ...(feedback?.context === undefined
              ? []
              : [{ kind: "user-message" as const, text: feedback.context }]),
            ...readConnectorAppNotes(connectorAppNotes, String(input.command.threadId)),
          ];
          meter.sent();
          // Report the prompt sent only once the provider accepted it: the
          // service confirms carried messages delivered (deleting their
          // bodies) on this signal, and a send refused before anything left,
          // such as an inactive session, must leave them for the next turn.
          return connection
            .send({
              sessionId: input.providerSessionId,
              prompt: input.command.prompt,
              // Keep the existing standing-context hold. New note context remains
              // a user-message block and is carried only by this admitted turn.
              context:
                input.driver.conversationOwnership === "provider"
                  ? heldTurnContext.forTurn({
                      sessionId: input.providerSessionId,
                      resumed: input.resumeCursor !== undefined,
                      context,
                    }).context
                  : context,
              attachments: [...(input.attachments ?? []), ...(feedback?.attachments ?? [])],
              tools: [...(input.appManagedTools?.definitions ?? [])],
              ...providerWebSearchAtSend(input.appManagedTools, input.providerSessionId),
            })
            .pipe(Effect.tap(() => Effect.sync(() => input.onPromptSent?.())));
        }),
      });
      input.liveTurn?.promptSent();
      const stoppedByLoop = yield* Effect.raceFirst(
        Fiber.join(events).pipe(Effect.as(false)),
        Deferred.await(loopStopped).pipe(Effect.as(true)),
      );
      if (stoppedByLoop) {
        yield* Fiber.interrupt(events);
      }
      for (const requestId of pendingRequestHolds.keys()) {
        releaseRequestHold(requestId);
      }
      if (stoppedByLoop) {
        return { kind: "cancelled" };
      }

      if (handledEvents > maxEvents) {
        return {
          kind: "waiting",
          failure: {
            category: "interrupted",
            message: "Provider turn exceeded the bounded event budget.",
          },
        };
      }
      reachedTerminalEvent = terminal !== undefined;
      const outcome = outcomeFromEvents(terminal, response);
      const prediction = input.prediction;
      if (outcome.kind !== "completed" || outcome.outputLimited || prediction === undefined)
        return outcome;
      const nativeNextMessages = yield* Effect.promise(() =>
        prediction.read(connection, input.providerSessionId),
      );
      return { ...outcome, nativeNextMessages };
    });
  }
}

type LifecycleResult =
  | { readonly kind: "outcome"; readonly outcome: WorkTurnRuntimeOutcome }
  | { readonly kind: "cancelled" }
  | { readonly kind: "timeout" };

function abortEffect(signal: AbortSignal): Effect.Effect<"cancelled"> {
  return Effect.suspend(() => {
    if (signal.aborted) return Effect.succeed("cancelled" as const);
    return Effect.callback<"cancelled">((resume) => {
      const onAbort = () => resume(Effect.succeed("cancelled"));
      signal.addEventListener("abort", onAbort, { once: true });
      return Effect.sync(() => signal.removeEventListener("abort", onAbort));
    });
  });
}

function boundedCleanup<E, R>(
  effect: Effect.Effect<void, E, R>,
  timeoutMs: number,
): Effect.Effect<void, never, R> {
  // Finalizers are uninterruptible. Keep the raced children interruptible so
  // a completed cleanup cancels its timer instead of waiting out the budget.
  return Effect.raceFirst(
    effect.pipe(
      Effect.catch(() => Effect.void),
      Effect.interruptible,
    ),
    Effect.sleep(timeoutMs).pipe(Effect.interruptible),
  );
}

function stopReasonOf(outcome: WorkTurnRuntimeOutcome): TurnStopReason {
  switch (outcome.kind) {
    case "completed":
      return outcome.outputLimited === true ? "max-tokens" : "end-of-turn";
    case "cancelled":
      return "cancelled";
    case "waiting":
      return "waiting";
    case "failed":
      return "failed";
  }
}

/**
 * `waiting` ends the turn here as it already does in Chat and Code. Claude,
 * Codex, and OpenCode send it when their runtime went away under the turn, and
 * nothing follows it; not ending on it left the Work turn running until the
 * idle timeout and then replaced the provider's reason with a generic one.
 */
function isTerminalEvent(event: ProviderRuntimeEvent): boolean {
  return (
    event.kind === "completed" ||
    event.kind === "interrupted" ||
    event.kind === "failed" ||
    event.kind === "waiting"
  );
}

function outcomeFromEvents(
  terminal: ProviderRuntimeEvent | undefined,
  response: string,
): WorkTurnRuntimeOutcome {
  if (terminal?.kind === "completed") {
    return {
      kind: "completed",
      response,
      ...(terminal.stopReason === "max-tokens" ? { outputLimited: true as const } : {}),
    };
  }
  if (terminal?.kind === "waiting") {
    return {
      kind: "waiting",
      failure: { category: "interrupted", message: truncateMessage(terminal.message) },
    };
  }
  if (terminal?.kind === "interrupted") {
    return {
      kind: "waiting",
      failure: {
        category: "interrupted",
        message: "Provider turn was interrupted.",
      },
    };
  }
  if (terminal?.kind === "failed") {
    const usageLimit = terminal.failure.usageLimit;
    return {
      kind: "failed",
      failure: {
        category: terminal.failure.category === "rate-limited" ? "rate-limited" : "failed",
        message: truncateMessage(terminal.failure.message || "Provider turn failed."),
        ...(usageLimit === undefined ? {} : { usageLimit }),
      },
    };
  }
  return {
    kind: "waiting",
    failure: {
      category: "interrupted",
      message: "Provider turn ended without a terminal receipt.",
    },
  };
}

function failureOutcome(error: unknown): WorkTurnRuntimeOutcome {
  if (isProviderFailure(error)) {
    const category =
      error.category === "interrupted"
        ? "interrupted"
        : error.category === "unauthorized" || error.category === "unauthenticated"
          ? "unauthorized"
          : error.category === "unsupported" || error.category === "incompatible"
            ? "unsupported"
            : error.category === "rate-limited"
              ? "rate-limited"
              : error.category === "provider-failed"
                ? "failed"
                : "unavailable";
    return {
      kind: category === "interrupted" ? "waiting" : "failed",
      failure: {
        category,
        message: truncateMessage(error.message),
        ...(error.usageLimit === undefined ? {} : { usageLimit: error.usageLimit }),
      },
    };
  }
  return {
    kind: "failed",
    failure: {
      category: "unavailable",
      message: truncateMessage(
        error instanceof Error && error.message.trim() !== ""
          ? error.message
          : "Work provider turn is unavailable.",
      ),
    },
  };
}

function isProviderFailure(error: unknown): error is ProviderFailure {
  return (
    typeof error === "object" &&
    error !== null &&
    "category" in error &&
    typeof (error as ProviderFailure).message === "string"
  );
}

/**
 * A Work reply bounded to MAX_WORK_TURN_RESPONSE_BYTES. It counts bytes as
 * deltas arrive: re-encoding the whole reply on every delta made a long reply
 * quadratic. It stops at the first delta that does not fit, because truncating
 * again on every later delta shaved the kept text and its marker each time.
 */
function makeBoundedResponse(): (delta: string) => string {
  const markerBytes = Buffer.byteLength(RESPONSE_TRUNCATION_MARKER, "utf8");
  let text = "";
  let bytes = 0;
  let truncated = false;
  return (delta) => {
    if (truncated) return text;
    const deltaBytes = Buffer.byteLength(delta, "utf8");
    if (bytes + deltaBytes <= MAX_WORK_TURN_RESPONSE_BYTES) {
      text += delta;
      bytes += deltaBytes;
      return text;
    }
    truncated = true;
    const kept = Buffer.from(text + delta, "utf8");
    let end = MAX_WORK_TURN_RESPONSE_BYTES - markerBytes;
    // Back off to a character boundary rather than splitting a UTF-8 sequence.
    while (end > 0 && ((kept[end] ?? 0) & 0xc0) === 0x80) end -= 1;
    text = `${kept.subarray(0, end).toString("utf8")}${RESPONSE_TRUNCATION_MARKER}`;
    return text;
  };
}

function truncateMessage(message: string): string {
  const bytes = textEncoder.encode(message);
  if (bytes.byteLength <= 8_192) return message;
  return new TextDecoder().decode(bytes.slice(0, 8_192));
}
