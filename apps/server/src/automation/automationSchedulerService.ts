import { THREAD_PROTOCOL, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  deriveAutomationOccurrenceKey,
  decodeAutomationDefinition,
  decodeThreadId,
  type ThreadId,
  decodeFolderTurnRequestId,
  type FolderTurnRequestId,
  type FolderTurnState,
  type AutomationDefinition,
  type AutomationId,
  type AutomationOccurrenceKeyText,
  type AutomationRun,
  isAutomationThreadRun,
  type AutomationThreadRun,
  type AutomationRunId,
  type AutomationScheduledOccurrence,
  type AutomationFileArrivalOccurrence,
  type AutomationIntegrationEventOccurrence,
  type FolderlessAttemptOutcome,
  type FolderlessSubmissionId,
  type CheckoutConversationTurn,
  type CheckoutRuntimeWork,
  type ThreadWithCheckout,
  type ProjectId,
  type ProviderUsageLimit,
  type UsageResumeThreadState,
  type UtcTimestamp,
} from "@octant/contracts";
import {
  AUTOMATION_DEFAULT_RECONCILIATION_CAP,
  buildAutomationWeeklyResolution,
  buildScheduledAutomationOccurrenceKey,
  canExhaustOnceAutomation,
  currentUsageLimitStop,
  isAutomationRunLifecycleActive,
  reconcileMissedAutomationOccurrences,
  turnStoppedAtUsageLimit,
  usageLimitStillHolds,
} from "@octant/domain";
import { Duration, Effect, Fiber } from "effect";
import type { AutomationDispatchPort } from "./automationDispatchPort";
import {
  AutomationEventStoreError,
  type AutomationEventStore,
  type AutomationOccurrenceLedgerEvent,
} from "./automationEventStore";
import { hydrateAutomationProjection, type AutomationProjection } from "./automationProjection";
import {
  automationRunIdForOccurrence,
  automationFolderTurnId,
  buildAutomationRunForOccurrence,
} from "./automationRunIdentity";
import type { AutomationFileObservationDecision } from "./automationFileSourceState";
import {
  checkpointWithPendingDigests,
  journaledEventCheckpoint,
  type AutomationEventObservation,
} from "./automationEventSourceState";
import {
  automationFolderlessSubmissionId,
  automationCodeOperationId,
} from "./automationRunIdentity";
import { automationDispatchPromptText, automationRunFileSource } from "./automationFileContext";
import {
  automationFollowUpTurnPrompt,
  automationRunsInThread,
  automationThreadFinishedTargetReference,
  automationThreadFinishedTurnPrompt,
  decodeAutomationFinishWaitRecord,
} from "@octant/contracts";
import { eventActorForPrincipal } from "../principalEventActor";

export interface AutomationSchedulerConfig {
  /**
   * How late an occurrence may be and still dispatch as "on time". Anything
   * older is a missed occurrence and follows the definition's missed-run
   * policy, so a laptop sleep or long process pause never turns into a burst.
   */
  readonly dueGraceMs: number;
  /**
   * How long a pre-thread `dispatching` transition owns its run before
   * startup/reconciliation moves it to journaled `recovering-dispatch`.
   */
  readonly leaseDurationMs: number;
  /** Safety cap on missed occurrences examined per reconciliation pass. */
  readonly missedRunCap: number;
  /** Upper bound between passes; also the wall-clock-change detection bound. */
  readonly pollIntervalMs: number;
}

export const AUTOMATION_SCHEDULER_DEFAULTS: AutomationSchedulerConfig = {
  dueGraceMs: 60_000,
  leaseDurationMs: 300_000,
  missedRunCap: AUTOMATION_DEFAULT_RECONCILIATION_CAP,
  pollIntervalMs: 60_000,
};

/**
 * How soon a follow-up waiting on a busy thread is checked again. Short
 * enough that it follows the turn it waited for, long enough that a check,
 * which reads one thread and writes nothing, stays cheap over a long turn.
 */
const FOLLOW_UP_BUSY_RECHECK_MS = 15_000;

export class AutomationSchedulerError extends Error {
  override readonly name = "AutomationSchedulerError";
  readonly category: "hydration-failed" | "journal-mismatch";

  constructor(category: AutomationSchedulerError["category"], message: string) {
    super(message);
    this.category = category;
  }
}

export interface AutomationSchedulerPassError {
  readonly automationId: AutomationId;
  readonly message: string;
}

export interface AutomationSchedulerPassSummary {
  readonly claimedRunIds: ReadonlyArray<AutomationRunId>;
  readonly skippedOccurrenceKeys: ReadonlyArray<AutomationOccurrenceKeyText>;
  readonly blockedAutomationIds: ReadonlyArray<AutomationId>;
  readonly exhaustedAutomationIds: ReadonlyArray<AutomationId>;
  /** Pre-thread runs whose expired dispatch lease moved to recovering-dispatch. */
  readonly recoveredRunIds: ReadonlyArray<AutomationRunId>;
  /** Existing runs whose crashed occurrence-claim ledger was completed. */
  readonly repairedRunIds: ReadonlyArray<AutomationRunId>;
  /** Definitions whose newest due occurrence waits for the active slot. */
  readonly deferredAutomationIds: ReadonlyArray<AutomationId>;
  readonly errors: ReadonlyArray<AutomationSchedulerPassError>;
  readonly nextWakeAt: UtcTimestamp | undefined;
}

export interface AutomationSchedulerServiceOptions {
  readonly canClaim?: (definition: AutomationDefinition) => boolean;
  readonly store: Pick<
    AutomationEventStore,
    | "appendOccurrenceLedger"
    | "appendRunCreated"
    | "appendRunStatusChanged"
    | "replayEach"
    | "transaction"
  >;
  readonly projection: AutomationProjection;
  readonly dispatch: AutomationDispatchPort;
  /** Wall clock: selects due occurrences and bounds persisted leases. */
  readonly now: () => UtcTimestamp;
  readonly config?: Partial<AutomationSchedulerConfig>;
  readonly reconcileFileSources?: () => number | undefined;
  readonly stopFileSources?: () => void;
  /** Only persisted first-turn truth; never starts or recovers a provider call. */
  readonly readFolderTurn?: (requestId: FolderTurnRequestId) => FolderTurnState | undefined;
  readonly readCheckoutTurn?: (run: AutomationRun) =>
    | {
        readonly thread: ThreadWithCheckout;
        readonly turn: CheckoutConversationTurn;
        /** The matching provider turn's runtime work outlives its final transcript frame. */
        readonly runtimeState?: CheckoutRuntimeWork["state"] | undefined;
        /** The same operation still owns the thread on this host. */
        readonly runtimeActive: boolean;
        readonly prompt: string;
      }
    | undefined;
  /** Only the persisted text thread; never starts or recovers a provider call. */
  readonly readThreadWithoutFolder?: (threadId: ThreadId) =>
    | {
        readonly thread: {
          readonly id: ThreadId;
          readonly projectId?: ProjectId | undefined;
          readonly usageResume?: UsageResumeThreadState | undefined;
        };
        readonly turns: ReadonlyArray<{
          readonly id: string;
          readonly threadId: ThreadId;
          readonly submissionId?: FolderlessSubmissionId | undefined;
          readonly attempts: ReadonlyArray<{
            readonly id: string;
            readonly outcome: FolderlessAttemptOutcome;
            readonly usageLimit?: ProviderUsageLimit | undefined;
          }>;
        }>;
      }
    | undefined;
  /** True only after the host has checked current requests and journaled settlement. */
  readonly settleQuietRun?: (run: AutomationThreadRun) => boolean;
  readonly onRunStatusChanged?: (input: {
    readonly run: AutomationRun;
    readonly previousLifecycle: AutomationRun["lifecycle"];
  }) => void;
  /**
   * Called when a live rehydration cannot finish. The projection is then
   * empty, so the host must report Automation history as unloaded and stop
   * scheduling instead of acting on it.
   */
  readonly onHistoryUnavailable?: () => void;
}

interface PassCollector {
  readonly now: UtcTimestamp;
  readonly nowMs: number;
  readonly claimedRunIds: Array<AutomationRunId>;
  readonly skippedOccurrenceKeys: Array<AutomationOccurrenceKeyText>;
  readonly blockedAutomationIds: Array<AutomationId>;
  readonly exhaustedAutomationIds: Array<AutomationId>;
  readonly recoveredRunIds: Array<AutomationRunId>;
  readonly repairedRunIds: Array<AutomationRunId>;
  readonly deferredAutomationIds: Array<AutomationId>;
  readonly errors: Array<AutomationSchedulerPassError>;
  wakeMs: number | undefined;
}

/**
 * The one host-local durable Automation scheduler (design §6–7). An
 * Effect-owned timer loop reconciles due and missed occurrences against the
 * authoritative journal: every claim commits the deterministic run aggregate
 * first and the definition-side occurrence ledger second, so a crash between
 * the two repairs forward to the same run instead of dispatching twice, and
 * optimistic concurrency resolves simultaneous claim attempts to one winner.
 * Thread creation stays behind the dispatch port (A4); this service only
 * journals ownership and re-offers queued or recovering runs.
 *
 * Clock rules: the injected wall clock selects due occurrences and bounds
 * persisted leases; Effect's clock owns in-process timers, so tests drive the
 * loop with TestClock and no renderer or browser timer ever gains authority.
 */
export class AutomationSchedulerService {
  readonly #canClaim: AutomationSchedulerServiceOptions["canClaim"];
  readonly #store: AutomationSchedulerServiceOptions["store"];
  readonly #projection: AutomationProjection;
  readonly #dispatch: AutomationDispatchPort;
  readonly #now: () => UtcTimestamp;
  readonly #onHistoryUnavailable: (() => void) | undefined;
  readonly #config: AutomationSchedulerConfig;
  readonly #reconcileFileSources: AutomationSchedulerServiceOptions["reconcileFileSources"];
  readonly #stopFileSources: AutomationSchedulerServiceOptions["stopFileSources"];
  readonly #readFolderTurn: AutomationSchedulerServiceOptions["readFolderTurn"];
  readonly #readCheckoutTurn: AutomationSchedulerServiceOptions["readCheckoutTurn"];
  readonly #readThreadWithoutFolder: AutomationSchedulerServiceOptions["readThreadWithoutFolder"];
  readonly #onRunStatusChanged: AutomationSchedulerServiceOptions["onRunStatusChanged"];
  readonly #settleQuietRun: AutomationSchedulerServiceOptions["settleQuietRun"];
  readonly #heldCompletions = new Map<AutomationRunId, { settled: boolean }>();
  readonly #offered = new Set<string>();
  #notify: (() => void) | undefined;
  #pokedWhileWorking = false;
  #fiber: Fiber.Fiber<never, never> | undefined;

  constructor(options: AutomationSchedulerServiceOptions) {
    this.#store = options.store;
    this.#canClaim = options.canClaim;
    this.#projection = options.projection;
    this.#dispatch = options.dispatch;
    this.#now = options.now;
    this.#onHistoryUnavailable = options.onHistoryUnavailable;
    this.#config = { ...AUTOMATION_SCHEDULER_DEFAULTS, ...options.config };
    this.#readFolderTurn = options.readFolderTurn;
    this.#readCheckoutTurn = options.readCheckoutTurn;
    this.#readThreadWithoutFolder = options.readThreadWithoutFolder;
    this.#reconcileFileSources = options.reconcileFileSources;
    this.#stopFileSources = options.stopFileSources;
    this.#onRunStatusChanged = options.onRunStatusChanged;
    this.#settleQuietRun = options.settleQuietRun;
  }

  /**
   * One idempotent reconciliation pass over every definition. Failures are
   * isolated per Automation: a poisoned definition reports a typed error in
   * the summary and never blocks its siblings or the timer loop.
   */
  runPass(): AutomationSchedulerPassSummary {
    const now = this.#now();
    const out: PassCollector = {
      now,
      nowMs: parseUtc(now),
      claimedRunIds: [],
      skippedOccurrenceKeys: [],
      blockedAutomationIds: [],
      exhaustedAutomationIds: [],
      recoveredRunIds: [],
      repairedRunIds: [],
      deferredAutomationIds: [],
      errors: [],
      wakeMs: undefined,
    };
    for (const definition of this.#projection.listDefinitions()) {
      try {
        this.#passOne(definition.id, out);
      } catch (error) {
        out.errors.push({
          automationId: definition.id,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return {
      claimedRunIds: out.claimedRunIds,
      skippedOccurrenceKeys: out.skippedOccurrenceKeys,
      blockedAutomationIds: out.blockedAutomationIds,
      exhaustedAutomationIds: out.exhaustedAutomationIds,
      recoveredRunIds: out.recoveredRunIds,
      repairedRunIds: out.repairedRunIds,
      deferredAutomationIds: out.deferredAutomationIds,
      errors: out.errors,
      nextWakeAt: out.wakeMs === undefined ? undefined : toUtc(out.wakeMs),
    };
  }

  commitEventObservation(input: {
    readonly automationId: AutomationId;
    readonly expectedVersion: number;
    readonly previousObservationRevision: number;
    readonly decision: AutomationEventObservation;
    readonly current: () => boolean;
  }): "committed" | "stale" {
    if (!input.current()) return "stale";
    const definition = this.#definition(input.automationId);
    const previous = this.#projection.getEventSource(input.automationId);
    const checkpoint =
      input.decision.kind === "claim"
        ? input.decision.receipt.checkpoint
        : input.decision.checkpoint;
    if (
      definition?.lifecycle !== "enabled" ||
      definition.version !== input.expectedVersion ||
      definition.trigger.kind !== "integration-event" ||
      definition.trigger.sourceIdentity !== checkpoint.sourceIdentity ||
      (previous?.observationRevision ?? 0) !== input.previousObservationRevision ||
      checkpoint.observationRevision !== input.previousObservationRevision + 1 ||
      checkpoint.automaticStarts !==
        (previous?.automaticStarts ?? 0) + (input.decision.kind === "claim" ? 1 : 0) ||
      // Only a claim spends the allowance. A look that stops for Review
      // after the person lowered the allowance below the starts already used
      // still commits, so the routine shows it needs Review.
      (input.decision.kind === "claim" &&
        definition.trigger.automaticStartLimit !== undefined &&
        checkpoint.automaticStarts > definition.trigger.automaticStartLimit)
    )
      return "stale";
    const at = this.#now();
    // A pending event's data is journaled on the look that first records it;
    // later looks, and the claimed run's copy of the checkpoint, carry its digest.
    const journaled = journaledEventCheckpoint(checkpoint, previous);
    const withDigests = checkpointWithPendingDigests(checkpoint);
    const events: AutomationOccurrenceLedgerEvent[] = [
      {
        kind: "event-source-observed",
        definitionRevision: definition.definitionRevision,
        checkpoint: journaled,
        at,
      },
    ];
    let run: AutomationRun | undefined;
    if (input.decision.kind === "claim") {
      if (this.#projection.activeRun(definition.id) !== undefined) return "stale";
      const occurrence: AutomationIntegrationEventOccurrence = {
        kind: "integration-event",
        automationId: definition.id,
        definitionRevision: definition.definitionRevision,
        source: { ...input.decision.receipt, checkpoint: withDigests },
      };
      run = buildAutomationRunForOccurrence({ definition, occurrence, now: at });
      events.push({ kind: "occurrence-claimed", occurrence, runId: run.id, at });
    }
    // The run's copy holds a delivery first seen on this look by digest only,
    // so a run journaled without its look would lose that delivery's data.
    // One unit: both records commit, or neither does and the source still
    // holds the delivery for the next look.
    const claimed = run;
    this.#store.transaction(() => {
      if (claimed !== undefined) this.#store.appendRunCreated({ run: claimed });
      this.#store.appendOccurrenceLedger({
        automationId: definition.id,
        expectedVersion: definition.version,
        events,
      });
    });
    if (run !== undefined)
      this.#offer(
        this.#definition(definition.id) ?? definition,
        this.#projection.getRun(run.id) ?? run,
      );
    return "committed";
  }

  /** Same run-first ledger as timed claims, after the source's last async authority fence. */
  commitFileObservation(input: {
    readonly automationId: AutomationId;
    readonly expectedVersion: number;
    readonly previousObservationRevision: number;
    readonly decision: AutomationFileObservationDecision;
    readonly current: () => boolean;
  }): "committed" | "stale" {
    if (!input.current()) return "stale";
    const definition = this.#definition(input.automationId);
    const previous = this.#projection.getFileSource(input.automationId);
    if (
      definition === undefined ||
      definition.version !== input.expectedVersion ||
      definition.lifecycle !== "enabled" ||
      definition.trigger.kind !== "file-arrival" ||
      previous?.observationRevision !== input.previousObservationRevision
    )
      return "stale";
    const decision = input.decision;
    if (decision.kind === "unchanged") return "committed";
    const checkpoint =
      decision.kind === "claim" ? decision.receipt.checkpoint : decision.checkpoint;
    if (
      checkpoint.sourceIdentity !== previous.sourceIdentity ||
      checkpoint.observationRevision !== previous.observationRevision + 1 ||
      checkpoint.armGeneration !== previous.armGeneration ||
      checkpoint.automaticStarts !== previous.automaticStarts + (decision.kind === "claim" ? 1 : 0)
    )
      return "stale";
    const at = this.#now();
    const events: Array<AutomationOccurrenceLedgerEvent> = [
      {
        kind: "file-source-observed",
        definitionRevision: definition.definitionRevision,
        checkpoint,
        at,
      },
    ];
    let run: AutomationRun | undefined;
    if (decision.kind === "claim") {
      if (
        this.#projection.activeRun(definition.id) !== undefined ||
        checkpoint.automaticStarts > definition.trigger.automaticStartLimit
      )
        return "stale";
      const occurrence: AutomationFileArrivalOccurrence = {
        kind: "file-arrival",
        automationId: definition.id,
        definitionRevision: definition.definitionRevision,
        source: decision.receipt,
      };
      run = buildAutomationRunForOccurrence({ definition, occurrence, now: at });
      this.#store.appendRunCreated({ run });
      events.push({ kind: "occurrence-claimed", occurrence, runId: run.id, at });
    }
    // No await: captured authority, run ownership and the optimistic ledger commit are one admission.
    this.#store.appendOccurrenceLedger({
      automationId: definition.id,
      expectedVersion: definition.version,
      events,
    });
    if (run !== undefined)
      this.#offer(
        this.#definition(definition.id) ?? definition,
        this.#projection.getRun(run.id) ?? run,
      );
    return "committed";
  }

  /**
   * The Effect-owned scheduler loop: run one pass, then sleep until the next
   * due instant, lease expiry, or poll bound — whichever comes first — or
   * until a poke. Interruption is the shutdown path and is always safe: a
   * pass is one synchronous section, so no partial claim can be interrupted.
   */
  loop(): Effect.Effect<never> {
    const tick: Effect.Effect<void> = Effect.suspend(() => {
      let summary: AutomationSchedulerPassSummary | undefined;
      try {
        summary = this.runPass();
      } catch {
        // A pass-level defect (for example failed hydration) must not kill
        // the timer fiber; the next tick retries against the journal.
        summary = undefined;
      }
      let sourceDelay: number | undefined;
      try {
        sourceDelay = this.#reconcileFileSources?.();
      } catch {
        /* Source failure cannot stop timed routines. */
      }
      return this.#awaitWake(
        Math.min(this.#delayMsFor(summary), sourceDelay ?? Number.POSITIVE_INFINITY),
      );
    });
    return Effect.forever(tick);
  }

  /** Fork the loop on the host runtime. Idempotent. */
  start(): void {
    if (this.#fiber !== undefined) return;
    this.#fiber = Effect.runFork(this.loop());
  }

  /** Interrupt the loop and wait for the fiber to settle. Idempotent. */
  async stop(): Promise<void> {
    this.#stopFileSources?.();
    const fiber = this.#fiber;
    if (fiber === undefined) return;
    this.#fiber = undefined;
    await Effect.runPromise(Fiber.interrupt(fiber));
  }

  /**
   * Wake the loop immediately, for example after an Automation command
   * committed. Never lost: a poke during a running pass marks the next wait
   * as already elapsed.
   */
  poke(): void {
    const notify = this.#notify;
    this.#notify = undefined;
    if (notify !== undefined) {
      notify();
    } else {
      this.#pokedWhileWorking = true;
    }
  }

  #passOne(automationId: AutomationId, out: PassCollector): void {
    let definition = this.#definition(automationId);
    if (definition === undefined) return;

    // 1. Complete a half-committed claim: the run aggregate committed but the
    //    crash landed before the occurrence ledger. The deterministic run id
    //    makes this the same claim, never a second dispatch.
    const latest = this.#projection.latestRun(definition.id);
    if (
      latest !== undefined &&
      latest.occurrence.kind !== "manual" &&
      !this.#projection.isOccurrenceConsumed(definition.id, latest.occurrenceKey)
    ) {
      this.#repairClaim(definition, latest, out);
      definition = this.#definition(automationId);
      if (definition === undefined) return;
    }

    // 2. Interrupted-lease recovery and dispatch re-offers for the active run.
    const previousActive = this.#projection.activeRun(definition.id);
    if (previousActive !== undefined) this.#observeFolderTurn(previousActive, out.now);
    if (previousActive !== undefined) this.#observeCheckoutTurn(previousActive, out.now);
    if (previousActive !== undefined) this.#observeFolderlessTurn(previousActive, out.now);
    const active = this.#projection.activeRun(definition.id);
    if (active !== undefined) this.#recoverAndOffer(definition, active, out);

    // 3. A consumed once occurrence exhausts its definition after the run is
    //    terminal; a committed receipt is never recreated.
    definition = this.#definition(automationId);
    if (definition === undefined) return;
    this.#exhaustConsumedOnce(definition, out);
    definition = this.#definition(automationId);
    if (definition === undefined) return;

    // 4. Due/missed reconciliation only schedules enabled definitions.
    if (
      definition.lifecycle !== "enabled" ||
      definition.nextDueAt === null ||
      this.#canClaim?.(definition) === false
    )
      return;
    this.#reconcileDue(definition, out);
  }

  /**
   * A turn's own completion alert arrives before the next scheduler pass.
   * Let the journal subscriber return and the runner release its live state,
   * then observe just this run. A regular pass can win the race. Both paths
   * release the alert unless the exact turn settled its thread.
   */
  holdThreadCompletion(threadId: string, turnId: string, deliver: () => void): boolean {
    if (this.#settleQuietRun === undefined) return false;
    // Claims in the same pass share createdAt, even for different routines
    // continuing one thread. Match the dispatched turn before choosing a run.
    const run = this.#projection.runForThread(threadId, (candidate) => {
      if (!isAutomationRunLifecycleActive(candidate.lifecycle) || !quietResult(candidate))
        return false;
      const expected =
        candidate.definitionSnapshot.mode === THREAD_ROUTE.folder
          ? automationFolderTurnId(candidate)
          : automationCodeOperationId(candidate);
      return turnId === String(expected);
    });
    if (run === undefined) return false;
    if (this.#heldCompletions.has(run.id)) return true;
    const hold = { settled: false };
    this.#heldCompletions.set(run.id, hold);
    setImmediate(() => {
      try {
        const current = this.#projection.getThreadRun(run.id);
        if (current !== undefined && !hold.settled) {
          const now = this.#now();
          this.#observeFolderTurn(current, now);
          this.#observeCheckoutTurn(current, now);
        }
      } catch {
        // A failed observation still owes the ordinary alert. The next pass retries.
      } finally {
        this.#heldCompletions.delete(run.id);
        if (!hold.settled) deliver();
      }
    });
    return true;
  }

  #observeFolderTurn(run: AutomationRun, now: UtcTimestamp): void {
    if (!isAutomationThreadRun(run)) return;
    const snapshot = run.definitionSnapshot;
    if (
      snapshot.mode !== THREAD_ROUTE.folder ||
      snapshot.binding.kind !== THREAD_ROUTE.folder ||
      (run.lifecycle !== "running" && run.lifecycle !== "waiting") ||
      run.threadId === undefined ||
      run.firstTurnAcceptance === undefined ||
      run.firstTurnAcceptance.runtimeReceipt !==
        `${THREAD_PROTOCOL.folderTurn}:${run.firstTurnRequestId}`
    )
      return;
    const turn = this.#readFolderTurn?.(decodeFolderTurnRequestId(String(run.firstTurnRequestId)));
    if (
      turn === undefined ||
      String(turn.requestId) !== String(run.firstTurnRequestId) ||
      String(turn.threadId) !== String(run.threadId) ||
      String(turn.projectId) !== String(snapshot.projectId) ||
      String(turn.authority.projectId) !== String(snapshot.projectId) ||
      String(turn.authority.hostId) !== String(snapshot.hostId) ||
      String(turn.authority.bindingRevisionId) !== String(snapshot.binding.bindingRevisionId) ||
      // An in-thread run follows its thread's provider and model, which the
      // person may have changed since the routine was saved.
      (!automationRunsInThread(snapshot) &&
        (String(turn.authority.providerInstanceId) !==
          String(snapshot.executionProfile.providerInstanceId) ||
          String(turn.authority.modelId) !== String(snapshot.executionProfile.modelId)))
    )
      return;
    // A usage limit ends the run. What continues its thread later is another
    // turn, so a run that waited for this one would hold the routine for good.
    const lifecycle =
      turn.status === "completed"
        ? "completed"
        : turn.status === "cancelled" ||
            (turn.status === "failed" && turn.failure?.category === "interrupted")
          ? "interrupted"
          : turn.status === "failed" || turnStoppedAtUsageLimit(turn)
            ? "failed"
            : turn.status === "waiting"
              ? "waiting"
              : "running";
    const unchanged =
      turn.failure === undefined &&
      turn.wroteFiles?.truncated === false &&
      turn.wroteFiles.paths.length === 0 &&
      turn.turnId === automationFolderTurnId(run);
    this.#recordTurnLifecycle(run, lifecycle, now, unchanged);
  }

  #observeCheckoutTurn(run: AutomationRun, now: UtcTimestamp): void {
    if (!isAutomationThreadRun(run)) return;
    const snapshot = run.definitionSnapshot;
    if (
      snapshot.mode !== THREAD_ROUTE.checkout ||
      snapshot.binding.kind !== THREAD_ROUTE.checkout ||
      (run.lifecycle !== "running" && run.lifecycle !== "waiting") ||
      run.threadId === undefined ||
      run.firstTurnAcceptance?.runtimeReceipt !==
        `${THREAD_PROTOCOL.checkoutOperation}:${automationCodeOperationId(run)}`
    )
      return;
    const observed = this.#readCheckoutTurn?.(run);
    if (observed === undefined) return;
    const { thread, turn } = observed;
    const prompt =
      run.occurrence.kind === "thread-finished"
        ? automationThreadFinishedTurnPrompt(
            snapshot.taskPrompt,
            automationThreadFinishedTargetReference(run.occurrence),
          )
        : snapshot.targetPolicy === "same-thread"
          ? automationFollowUpTurnPrompt(automationDispatchPromptText(run))
          : automationDispatchPromptText(run);
    if (
      String(thread.id) !== String(run.threadId) ||
      String(thread.projectId) !== String(snapshot.projectId) ||
      String(thread.bindingRevisionId) !== String(snapshot.binding.bindingRevisionId) ||
      String(thread.repositoryId) !== String(snapshot.binding.repositoryId) ||
      String(turn.checkoutId) !== String(thread.checkoutId) ||
      String(turn.operationId) !== String(automationCodeOperationId(run)) ||
      String(turn.sessionId) !== String(run.firstTurnRequestId) ||
      (!automationRunsInThread(snapshot) &&
        (String(turn.providerInstanceId) !== String(snapshot.executionProfile.providerInstanceId) ||
          String(turn.modelId) !== String(snapshot.executionProfile.modelId))) ||
      observed.prompt !== prompt
    )
      return;
    // A usage limit ends this run too, for the same reason as in a folder thread.
    const lifecycle =
      turn.status === "incomplete"
        ? "running"
        : turnStoppedAtUsageLimit(turn)
          ? "failed"
          : turn.status;
    // Code journals provider completion before cleanup. A cleanup failure
    // can still replace it with waiting. After ownership ends, a stale
    // running record means the terminal write was lost. Complete loudly.
    if (
      lifecycle === "completed" &&
      quietResult(run) &&
      observed.runtimeState === "running" &&
      observed.runtimeActive
    )
      return;
    const unchanged =
      observed.runtimeState === "completed" &&
      turn.failure === undefined &&
      turn.changedFiles?.truncated === false &&
      turn.changedFiles.total === 0 &&
      turn.changedFiles.files.length === 0 &&
      // File-triggered inputs are copied before Code takes the opening checkpoint.
      automationRunFileSource(run) === undefined;
    this.#recordTurnLifecycle(run, lifecycle, now, unchanged);
  }

  /**
   * A Chat run's task turn is the thread's turn sent under the run's own
   * submission identity, so a turn the person sends into the thread later
   * never finishes the run. The newest attempt is the turn's outcome: a
   * retried turn settles on its retry.
   */
  #observeFolderlessTurn(run: AutomationRun, now: UtcTimestamp): void {
    if (!isAutomationThreadRun(run)) return;
    const snapshot = run.definitionSnapshot;
    if (
      snapshot.mode !== THREAD_ROUTE.text ||
      snapshot.binding.kind !== THREAD_ROUTE.text ||
      (run.lifecycle !== "running" && run.lifecycle !== "waiting") ||
      run.threadId === undefined ||
      run.firstTurnAcceptance?.runtimeReceipt !==
        `${THREAD_PROTOCOL.textTurn}:${String(run.firstTurnRequestId)}`
    )
      return;
    const threadId = String(run.threadId);
    const view = this.#readThreadWithoutFolder?.(decodeThreadId(threadId));
    if (
      view === undefined ||
      String(view.thread.id) !== threadId ||
      String(view.thread.projectId) !== String(snapshot.projectId)
    )
      return;
    const submissionId = String(automationFolderlessSubmissionId(run));
    const turn = view.turns.find(
      (entry) => String(entry.submissionId) === submissionId && String(entry.threadId) === threadId,
    );
    const attempt = turn?.attempts.at(-1);
    if (turn === undefined || attempt === undefined) return;
    const { outcome } = attempt;
    // Here a resume sends this same turn again, so the run waits while the
    // limit's reset lies ahead or a resume is scheduled. After that nothing may
    // ever continue the turn, and the run would hold the routine for good.
    const stop = currentUsageLimitStop(
      { usageResume: view.thread.usageResume },
      { state: outcome, limit: attempt.usageLimit, turnId: turn.id, attemptId: attempt.id },
    );
    const leftAtLimit = stop !== undefined && !usageLimitStillHolds(stop, parseUtc(now));
    const lifecycle =
      outcome === "failed" || leftAtLimit
        ? "failed"
        : outcome === "completed" || outcome === "waiting"
          ? outcome
          : outcome === "cancelled" || outcome === "interrupted"
            ? "interrupted"
            : "running";
    this.#recordTurnLifecycle(run, lifecycle, now);
  }

  #recordTurnLifecycle(
    run: AutomationRun,
    lifecycle: "running" | "waiting" | "completed" | "failed" | "interrupted",
    now: UtcTimestamp,
    unchanged = false,
  ): void {
    if (lifecycle === run.lifecycle) return;
    try {
      this.#store.appendRunStatusChanged({
        automationId: run.automationId,
        runId: run.id,
        previousLifecycle: run.lifecycle,
        lifecycle,
        version: run.version + 1,
        expectedVersion: run.version,
        ...(lifecycle === "failed"
          ? {
              failure: {
                reason: "runtime-failed",
                message: "The automation's turn failed. Open its thread for details.",
              },
            }
          : {}),
        updatedAt: now,
      });
    } catch (error) {
      if (!isConflict(error)) throw error;
      this.#rehydrate();
      return;
    }
    const current = this.#projection.getRun(run.id);
    if (current !== undefined) {
      // A retry or a restart cannot take back a thread alert already released.
      // Suppress both completions only while we still hold this turn's alert.
      const hold = this.#heldCompletions.get(current.id);
      if (
        hold !== undefined &&
        unchanged &&
        current.lifecycle === "completed" &&
        isAutomationThreadRun(current) &&
        quietResult(current)
      ) {
        try {
          if (this.#settleQuietRun?.(current) === true) {
            hold.settled = true;
            return;
          }
        } catch {
          // Any uncertainty or a failed settlement keeps both completion alerts.
        }
      }
      try {
        this.#onRunStatusChanged?.({ run: current, previousLifecycle: run.lifecycle });
      } catch {
        /* Notification failure never changes the persisted run outcome. */
      }
    }
  }

  #repairClaim(definition: AutomationDefinition, run: AutomationRun, out: PassCollector): void {
    const events: Array<AutomationOccurrenceLedgerEvent> = [];
    if (
      run.occurrence.kind === "integration-event" &&
      run.occurrence.definitionRevision === definition.definitionRevision
    ) {
      const previous = this.#projection.getEventSource(definition.id);
      // A claim and its look commit as one unit, so a run without its look
      // comes from a journal written before digests: its copy still carries
      // each pending event's data. A digest no earlier look matches is a lost
      // window that waits for Review, as on any look.
      const checkpoint = run.occurrence.source.checkpoint;
      if (
        (previous?.observationRevision ?? 0) === checkpoint.observationRevision - 1 &&
        (previous?.automaticStarts ?? 0) === checkpoint.automaticStarts - 1
      )
        events.push({
          kind: "event-source-observed",
          definitionRevision: definition.definitionRevision,
          checkpoint: journaledEventCheckpoint(checkpoint, previous),
          at: out.now,
        });
      else if (
        previous === undefined ||
        previous.sourceIdentity !== checkpoint.sourceIdentity ||
        previous.observationRevision < checkpoint.observationRevision ||
        previous.automaticStarts < checkpoint.automaticStarts
      )
        throw new Error("Integration event recovery requires its retained source cursor.");
    }
    if (run.occurrence.kind === "file-arrival" && run.occurrence.source.rearm !== undefined) {
      const review = run.occurrence.source.rearm;
      const previous = this.#projection.getFileSource(definition.id);
      if (
        definition.lifecycle !== "archived" &&
        definition.definitionRevision === run.occurrence.definitionRevision &&
        definition.version === review.expectedDefinitionVersion &&
        previous?.sourceIdentity === review.previousSourceIdentity &&
        previous.observationRevision === review.previousObservationRevision &&
        (previous.held?.digest ?? previous.baselineDigest) === review.previousBatchDigest
      ) {
        const {
          blockedReason: _blocked,
          blockedRunId: _blockedRun,
          nextDueResolution: _resolution,
          ...base
        } = definition;
        const rearmed = decodeAutomationDefinition({
          ...base,
          lifecycle: "enabled",
          nextDueAt: null,
          version: definition.version + 1,
          updatedAt: review.reviewedAt,
          updatedBy:
            "reviewedDevice" in review
              ? review.reviewedDevice
              : {
                  kind: "local-window",
                  windowId: review.reviewedWindowId,
                  capabilityGeneration: review.reviewedCapabilityGeneration,
                },
        });
        this.#store.appendOccurrenceLedger({
          ...("reviewedDevice" in review
            ? { actor: eventActorForPrincipal(review.reviewedDevice) }
            : {}),
          automationId: definition.id,
          expectedVersion: definition.version,
          events: [
            {
              kind: "file-source-rearmed",
              automation: rearmed,
              previousLifecycle: definition.lifecycle,
              checkpoint: run.occurrence.source.checkpoint,
              review,
              at: out.now,
            },
            { kind: "occurrence-claimed", occurrence: run.occurrence, runId: run.id, at: out.now },
          ],
        });
      } else {
        if (isAutomationRunLifecycleActive(run.lifecycle))
          this.#store.appendRunStatusChanged({
            automationId: definition.id,
            runId: run.id,
            previousLifecycle: run.lifecycle,
            lifecycle: "failed",
            version: run.version + 1,
            expectedVersion: run.version,
            failure: {
              reason: "recovery-failed",
              message:
                "The automation changed before this run could start, so no task was sent. Review its files again.",
            },
            updatedAt: out.now,
          });
        this.#appendLedger(definition.id, [
          { kind: "occurrence-claimed", occurrence: run.occurrence, runId: run.id, at: out.now },
        ]);
      }
      out.repairedRunIds.push(run.id);
      return;
    }
    if (
      run.occurrence.kind === "file-arrival" &&
      run.occurrence.definitionRevision === definition.definitionRevision
    ) {
      const previous = this.#projection.getFileSource(definition.id);
      const checkpoint = run.occurrence.source.checkpoint;
      if (
        previous === undefined ||
        previous.sourceIdentity !== checkpoint.sourceIdentity ||
        previous.armGeneration !== checkpoint.armGeneration
      )
        throw new Error("File occurrence recovery requires its retained source identity.");
      if (
        previous.observationRevision === checkpoint.observationRevision - 1 &&
        previous.automaticStarts === checkpoint.automaticStarts - 1
      )
        events.push({
          kind: "file-source-observed",
          definitionRevision: definition.definitionRevision,
          checkpoint,
          at: out.now,
        });
      else if (
        previous.observationRevision !== checkpoint.observationRevision ||
        previous.automaticStarts !== checkpoint.automaticStarts
      )
        throw new Error("File occurrence recovery cannot replace a newer observation.");
    }
    if (
      run.scheduledAt !== null &&
      run.occurrence.kind === "scheduled" &&
      run.occurrence.definitionRevision === definition.definitionRevision &&
      definition.nextDueAt !== null &&
      parseUtc(definition.nextDueAt) <= parseUtc(run.scheduledAt)
    ) {
      // Recompute the skipped receipts the crashed pass would have journaled:
      // unconsumed occurrences strictly before the claimed instant.
      for (const scheduledAt of this.#dueInstantsThrough(definition, run.scheduledAt)) {
        if (parseUtc(scheduledAt) >= parseUtc(run.scheduledAt)) break;
        if (this.#isConsumed(definition, scheduledAt)) continue;
        events.push({
          kind: "occurrence-skipped",
          occurrence: this.#scheduledOccurrence(definition, scheduledAt),
          reason: "missed-run-policy",
          at: out.now,
        });
      }
    }
    if (
      run.occurrence.kind === "thread-finished" &&
      run.occurrence.definitionRevision === definition.definitionRevision
    ) {
      const wait = this.#projection.getFinishWait(definition.id);
      if (wait !== undefined && (wait.state === "armed" || wait.state === "missed")) {
        events.push({
          kind: "finish-wait-changed",
          definitionRevision: definition.definitionRevision,
          wait: decodeAutomationFinishWaitRecord({
            ...wait,
            state: "fired",
            updatedAt: out.now,
            attestedTurnId: run.occurrence.attestedTurnId,
            finishedAt: run.occurrence.finishedAt,
            runId: run.id,
          }),
          previousState: wait.state,
          at: out.now,
        });
      }
    }
    events.push({
      kind: "occurrence-claimed",
      occurrence: run.occurrence,
      runId: run.id,
      at: out.now,
    });
    this.#appendLedger(definition.id, events);
    out.repairedRunIds.push(run.id);
  }

  #recoverAndOffer(definition: AutomationDefinition, run: AutomationRun, out: PassCollector): void {
    if (
      run.lifecycle === "dispatching" &&
      run.dispatchIntent === undefined &&
      run.definitionSnapshot.targetPolicy === "same-thread" &&
      run.cancellationTombstone === undefined
    ) {
      // A follow-up whose thread is busy waits here. Its dispatch from the move
      // to dispatching up to the intent is synchronous, so a pass never sees
      // one midway; only a look at its thread's folder comes before the move.
      // It is offered again on every pass rather than through the lease: a
      // turn can run for hours, and a lease recovery would journal two rows
      // every few minutes for a run that has not changed.
      try {
        this.#dispatch.offer({ definition, run });
      } catch {
        // The waiting run is durable; the next pass offers it again.
      }
      this.#addWake(out, out.nowMs + FOLLOW_UP_BUSY_RECHECK_MS);
      return;
    }
    if (run.lifecycle === "dispatching" && run.dispatchIntent === undefined) {
      // A pre-thread dispatch lease is bounded by the persisted transition
      // instant, so it survives restart. A run with a committed thread
      // receipt stays `dispatching`; launch claims serialize its recovery.
      const leaseExpiresMs = parseUtc(run.updatedAt) + this.#config.leaseDurationMs;
      if (out.nowMs >= leaseExpiresMs) {
        try {
          this.#store.appendRunStatusChanged({
            automationId: definition.id,
            runId: run.id,
            previousLifecycle: run.lifecycle,
            lifecycle: "recovering-dispatch",
            version: run.version + 1,
            expectedVersion: run.version,
            updatedAt: out.now,
          });
          out.recoveredRunIds.push(run.id);
        } catch (error) {
          if (!isConflict(error)) throw error;
          this.#rehydrate();
        }
      } else {
        this.#addWake(out, leaseExpiresMs);
      }
    }
    const current = this.#projection.getRun(run.id) ?? run;
    if (current.cancellationTombstone !== undefined) return;
    if (current.lifecycle === "queued" || current.lifecycle === "recovering-dispatch") {
      this.#offer(definition, current);
      return;
    }
    // Post-thread launch recovery: an unexpired claim is observed; an absent
    // or expired claim is re-offered so A4 can acquire the next generation.
    if (
      current.lifecycle === "dispatching" &&
      current.dispatchIntent !== undefined &&
      current.firstTurnAcceptance === undefined
    ) {
      const claim = current.runtimeLaunchClaim;
      if (claim !== undefined && out.nowMs < parseUtc(claim.leaseExpiresAt)) {
        this.#addWake(out, parseUtc(claim.leaseExpiresAt));
        return;
      }
      if (claim === undefined && current.definitionSnapshot.targetPolicy === "same-thread") {
        // An in-thread run that recorded its thread but has not begun its
        // launch waits for that thread or for capacity and journals nothing
        // while it waits, so it is offered on every pass, as the wait before
        // its thread is recorded is.
        try {
          this.#dispatch.offer({ definition, run: current });
        } catch {
          // The waiting run is durable; the next pass offers it again.
        }
        this.#addWake(out, out.nowMs + FOLLOW_UP_BUSY_RECHECK_MS);
        return;
      }
      this.#offer(definition, current);
    }
  }

  #exhaustConsumedOnce(definition: AutomationDefinition, out: PassCollector): void {
    if (definition.lifecycle !== "enabled") return;
    if (definition.trigger.kind === "thread-finished") {
      const wait = this.#projection.getFinishWait(definition.id);
      if (wait === undefined || wait.state !== "fired" || wait.runId === undefined) return;
      const run = this.#projection.getRun(wait.runId);
      if (run === undefined || isAutomationRunLifecycleActive(run.lifecycle)) return;
      this.#appendLedger(definition.id, [
        {
          kind: "exhausted",
          definitionRevision: definition.definitionRevision,
          consumedScheduledAt: wait.finishedAt ?? out.now,
          at: out.now,
        },
      ]);
      out.exhaustedAutomationIds.push(definition.id);
      return;
    }
    if (definition.trigger.kind !== "once") return;
    const scheduledAt = definition.trigger.scheduledAt;
    if (!this.#isConsumed(definition, scheduledAt)) return;
    const run = this.#projection.getRun(
      automationRunIdForOccurrence(this.#occurrenceKey(definition, scheduledAt)),
    );
    if (run === undefined || run.scheduledAt === null) return;
    if (
      !canExhaustOnceAutomation({
        trigger: definition.trigger,
        currentDefinitionRevision: definition.definitionRevision,
        occurrenceDefinitionRevision: run.occurrence.definitionRevision,
        currentOnceAt: scheduledAt,
        occurrenceScheduledAt: run.scheduledAt,
        terminal: !isAutomationRunLifecycleActive(run.lifecycle),
      })
    ) {
      return;
    }
    this.#appendLedger(definition.id, [
      {
        kind: "exhausted",
        definitionRevision: definition.definitionRevision,
        consumedScheduledAt: scheduledAt,
        at: out.now,
      },
    ]);
    out.exhaustedAutomationIds.push(definition.id);
  }

  #reconcileDue(definition: AutomationDefinition, out: PassCollector): void {
    if (definition.nextDueAt === null) return;
    if (
      definition.trigger.kind === "once" &&
      this.#isConsumed(definition, definition.trigger.scheduledAt)
    ) {
      // Claimed but not yet terminal: exhaustion clears the ledger later.
      return;
    }
    if (parseUtc(definition.nextDueAt) > out.nowMs) {
      this.#addWake(out, parseUtc(definition.nextDueAt));
      return;
    }

    const result = reconcileMissedAutomationOccurrences({
      trigger: definition.trigger,
      nextDueAt: definition.nextDueAt,
      now: out.now,
      policy: definition.missedRunPolicy,
      cap: this.#config.missedRunCap,
    });
    if (result.kind === "cap-exceeded") {
      this.#appendLedger(definition.id, [
        {
          kind: "blocked",
          reason: "missed-run-cap-exceeded",
          examinedFrom: result.examinedFrom,
          examinedThrough: result.examinedThrough,
          ...(result.nextDueAt === null ? {} : { nextFutureOccurrence: result.nextDueAt }),
          at: out.now,
        },
      ]);
      out.blockedAutomationIds.push(definition.id);
      return;
    }

    const dues = [
      ...result.skipped,
      ...(result.claimed === undefined ? [] : [result.claimed]),
    ].filter((instant) => !this.#isConsumed(definition, instant));
    if (dues.length === 0) {
      if (result.nextDueAt !== null) this.#addWake(out, parseUtc(result.nextDueAt));
      return;
    }
    const newest = dues[dues.length - 1] as UtcTimestamp;

    const active = this.#projection.activeRun(definition.id);
    if (active !== undefined) {
      // One active occurrence per Automation: a newly due occurrence follows
      // the missed-run policy and never silently overlaps (design §7.3).
      if (definition.missedRunPolicy === "skip") {
        this.#skipAll(definition, dues, out);
      } else {
        if (dues.length > 1) this.#skipAll(definition, dues.slice(0, -1), out, false);
        out.deferredAutomationIds.push(definition.id);
      }
      return;
    }

    const newestIsOnTime = out.nowMs - parseUtc(newest) <= this.#config.dueGraceMs;
    if (definition.missedRunPolicy === "skip" && !newestIsOnTime) {
      this.#skipAll(definition, dues, out);
      if (result.nextDueAt !== null) this.#addWake(out, parseUtc(result.nextDueAt));
      return;
    }

    this.#claim(definition, dues, out);
  }

  /**
   * Journal skipped receipts for every given occurrence; a once trigger with
   * no future occurrence exhausts atomically in the same batch.
   */
  #skipAll(
    definition: AutomationDefinition,
    instants: ReadonlyArray<UtcTimestamp>,
    out: PassCollector,
    exhaustOnce = true,
  ): void {
    const events: Array<AutomationOccurrenceLedgerEvent> = instants.map((scheduledAt) => ({
      kind: "occurrence-skipped",
      occurrence: this.#scheduledOccurrence(definition, scheduledAt),
      reason: "missed-run-policy",
      at: out.now,
    }));
    if (exhaustOnce && definition.trigger.kind === "once") {
      events.push({
        kind: "exhausted",
        definitionRevision: definition.definitionRevision,
        consumedScheduledAt: definition.trigger.scheduledAt,
        at: out.now,
      });
      out.exhaustedAutomationIds.push(definition.id);
    }
    this.#appendLedger(definition.id, events);
    for (const scheduledAt of instants) {
      out.skippedOccurrenceKeys.push(this.#occurrenceKey(definition, scheduledAt));
    }
  }

  /**
   * Claim the newest due occurrence: commit the deterministic run aggregate
   * first, then the occurrence ledger (older receipts skipped plus the claim)
   * in one atomic definition-side batch. A run-create conflict means another
   * writer owns the same claim; the journal decides the single winner.
   */
  #claim(
    definition: AutomationDefinition,
    dues: ReadonlyArray<UtcTimestamp>,
    out: PassCollector,
  ): void {
    const newest = dues[dues.length - 1] as UtcTimestamp;
    const occurrence = this.#scheduledOccurrence(definition, newest);
    const occurrenceKey = deriveAutomationOccurrenceKey(occurrence);
    const runId = automationRunIdForOccurrence(occurrenceKey);

    let run = this.#projection.getRun(runId);
    if (run === undefined) {
      const candidate = buildAutomationRunForOccurrence({
        definition,
        occurrence,
        now: out.now,
      });
      try {
        this.#store.appendRunCreated({ run: candidate });
        run = candidate;
      } catch (error) {
        if (!isConflict(error)) throw error;
        this.#rehydrate();
        if (this.#projection.isOccurrenceConsumed(definition.id, occurrenceKey)) {
          // A rival scheduler committed the full claim; nothing to do.
          return;
        }
        run = this.#projection.getRun(runId);
        if (run === undefined) {
          throw new AutomationSchedulerError(
            "journal-mismatch",
            "Automation claim conflicted but the committed run is not replayable.",
          );
        }
      }
    }

    const skipped = dues.slice(0, -1);
    const events: Array<AutomationOccurrenceLedgerEvent> = [
      ...skipped.map((scheduledAt): AutomationOccurrenceLedgerEvent => ({
        kind: "occurrence-skipped",
        occurrence: this.#scheduledOccurrence(definition, scheduledAt),
        reason: "missed-run-policy",
        at: out.now,
      })),
      { kind: "occurrence-claimed", occurrence, runId: run.id, at: out.now },
    ];
    this.#appendLedger(definition.id, events);
    for (const scheduledAt of skipped) {
      out.skippedOccurrenceKeys.push(this.#occurrenceKey(definition, scheduledAt));
    }
    out.claimedRunIds.push(run.id);
    const refreshed = this.#definition(definition.id);
    this.#offer(refreshed ?? definition, this.#projection.getRun(run.id) ?? run);
  }

  /**
   * Append one atomic occurrence-ledger batch against the projected head. On
   * a concurrency conflict the projection rehydrates from the journal and the
   * batch retries once with already-consumed frames dropped, so a lost race
   * converges instead of double-journaling.
   */
  #appendLedger(
    automationId: AutomationId,
    events: ReadonlyArray<AutomationOccurrenceLedgerEvent>,
  ): void {
    if (events.length === 0) return;
    const current = this.#definition(automationId);
    if (current === undefined) {
      throw new AutomationSchedulerError(
        "journal-mismatch",
        "Automation definition disappeared from the projection during a pass.",
      );
    }
    try {
      this.#store.appendOccurrenceLedger({
        automationId,
        expectedVersion: current.version,
        events,
      });
      return;
    } catch (error) {
      if (!isConflict(error)) throw error;
    }
    this.#rehydrate();
    const refreshed = this.#definition(automationId);
    if (refreshed === undefined) return;
    const remaining = events.filter((event) => {
      switch (event.kind) {
        case "file-source-rearmed":
          return refreshed.version === event.review.expectedDefinitionVersion;
        case "file-source-observed":
          return (
            (this.#projection.getFileSource(automationId)?.observationRevision ?? 0) <
            event.checkpoint.observationRevision
          );
        case "occurrence-skipped":
        case "occurrence-claimed":
          return !this.#projection.isOccurrenceConsumed(
            automationId,
            deriveAutomationOccurrenceKey(event.occurrence),
          );
        case "finish-wait-changed":
          return this.#projection.getFinishWait(automationId)?.state !== event.wait.state;
        case "blocked":
          return refreshed.blockedReason === undefined;
        case "exhausted":
          return refreshed.lifecycle !== "exhausted";
      }
    });
    if (remaining.length === 0) return;
    this.#store.appendOccurrenceLedger({
      automationId,
      expectedVersion: refreshed.version,
      events: remaining,
    });
  }

  #offer(definition: AutomationDefinition, run: AutomationRun): void {
    const key = `${String(run.id)}:${run.lifecycle}:${run.version}`;
    // A run that recorded its thread and holds no live launch claim (recovery
    // offers it only then) is offered on every pass: one that waits for
    // provider capacity journals nothing while it waits, so its version never
    // changes, and offering each version once left it waiting until a restart.
    const awaitsLaunch =
      run.lifecycle === "dispatching" &&
      run.dispatchIntent !== undefined &&
      run.firstTurnAcceptance === undefined;
    if (this.#offered.has(key) && !awaitsLaunch) return;
    this.#offered.add(key);
    try {
      this.#dispatch.offer({ definition, run, dispatchThrew: () => this.#offered.delete(key) });
    } catch {
      // The claim is durable; a lost notification re-offers after restart.
      this.#offered.delete(key);
    }
  }

  /** Every scheduled occurrence from the due ledger through `through`. */
  #dueInstantsThrough(
    definition: AutomationDefinition,
    through: UtcTimestamp,
  ): ReadonlyArray<UtcTimestamp> {
    if (definition.nextDueAt === null) return [];
    const result = reconcileMissedAutomationOccurrences({
      trigger: definition.trigger,
      nextDueAt: definition.nextDueAt,
      now: through,
      policy: "skip",
      cap: this.#config.missedRunCap,
    });
    return result.kind === "reconciled" ? result.skipped : [];
  }

  #scheduledOccurrence(
    definition: AutomationDefinition,
    scheduledAt: UtcTimestamp,
  ): AutomationScheduledOccurrence {
    return {
      kind: "scheduled",
      automationId: definition.id,
      definitionRevision: definition.definitionRevision,
      triggerKind: definition.trigger.kind,
      scheduledAt,
      ...(definition.trigger.kind === "weekly-local"
        ? {
            resolutionEvidence: buildAutomationWeeklyResolution({
              trigger: definition.trigger,
              scheduledAt,
            }),
          }
        : {}),
    } as AutomationScheduledOccurrence;
  }

  #occurrenceKey(
    definition: AutomationDefinition,
    scheduledAt: UtcTimestamp,
  ): AutomationOccurrenceKeyText {
    return buildScheduledAutomationOccurrenceKey({
      automationId: definition.id,
      definitionRevision: definition.definitionRevision,
      triggerKind: definition.trigger.kind,
      scheduledAt,
    });
  }

  #isConsumed(definition: AutomationDefinition, scheduledAt: UtcTimestamp): boolean {
    return this.#projection.isOccurrenceConsumed(
      definition.id,
      this.#occurrenceKey(definition, scheduledAt),
    );
  }

  #definition(automationId: AutomationId): AutomationDefinition | undefined {
    return this.#projection.getDefinition(automationId);
  }

  /** Fail closed: a journal that requires a snapshot must never re-claim. */
  #rehydrate(): void {
    const status = hydrateAutomationProjection({
      store: this.#store,
      projection: this.#projection,
    });
    if (status !== "ok") {
      this.#onHistoryUnavailable?.();
      throw new AutomationSchedulerError(
        "hydration-failed",
        "Automation journal requires a snapshot; the scheduler fails closed.",
      );
    }
  }

  #addWake(out: PassCollector, wakeMs: number): void {
    out.wakeMs = out.wakeMs === undefined ? wakeMs : Math.min(out.wakeMs, wakeMs);
  }

  #delayMsFor(summary: AutomationSchedulerPassSummary | undefined): number {
    const poll = this.#config.pollIntervalMs;
    if (summary?.nextWakeAt === undefined) return poll;
    const untilWake = parseUtc(summary.nextWakeAt) - parseUtc(this.#now());
    return Math.min(poll, Math.max(1, untilWake));
  }

  #awaitWake(delayMs: number): Effect.Effect<void> {
    return Effect.suspend(() => {
      if (this.#pokedWhileWorking) {
        this.#pokedWhileWorking = false;
        return Effect.void;
      }
      return Effect.race(
        Effect.sleep(Duration.millis(delayMs)),
        Effect.callback<void>((resume) => {
          this.#notify = () => resume(Effect.void);
          return Effect.sync(() => {
            this.#notify = undefined;
          });
        }),
      );
    });
  }
}

function isConflict(error: unknown): boolean {
  return error instanceof AutomationEventStoreError && error.category === "conflict";
}

function parseUtc(timestamp: UtcTimestamp | string): number {
  return Date.parse(timestamp);
}

function toUtc(ms: number): UtcTimestamp {
  return new Date(ms).toISOString() as UtcTimestamp;
}

function quietResult(run: AutomationThreadRun): boolean {
  return (
    run.definitionSnapshot.quietWhenNothingToDo === true &&
    run.reportedResult?.outcome === "nothing-to-do" &&
    run.failure === undefined &&
    run.cancellationTombstone === undefined
  );
}
