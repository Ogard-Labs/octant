import {
  decodeAutomationFinishWaitRecord,
  deriveAutomationOccurrenceKey,
  type AutomationDefinition,
  type AutomationFinishWaitRecord,
  type AutomationId,
  type AutomationMode,
  type AutomationRun,
  type AutomationThreadFinishedOccurrence,
  type UtcTimestamp,
} from "@octant/contracts";
import {
  evaluateThreadFinishWait,
  nextRemoteFinishWaitPoll,
  type RemoteFinishWaitPollState,
  type ThreadFinishTargetFacts,
} from "@octant/domain";
import type { CommittedFact } from "../remote/threadNotificationDeliveryService";
import { threadNotificationFactOf } from "../remote/threadNotificationDeliveryService";
import type { AutomationDispatchPort } from "./automationDispatchPort";
import {
  AutomationEventStoreError,
  type AutomationEventStore,
  type AutomationOccurrenceLedgerEvent,
} from "./automationEventStore";
import type { AutomationProjection } from "./automationProjection";
import {
  automationRunIdForOccurrence,
  buildAutomationRunForOccurrence,
} from "./automationRunIdentity";
import type { RemoteFinishWaitTargetRead } from "./automationThreadFinishRemote";

export type RemoteFinishWaitPollRead = RemoteFinishWaitTargetRead | { readonly kind: "not-ready" };

export interface AutomationThreadFinishWatcherOptions {
  readonly canObserve?: (definition: AutomationDefinition) => boolean;
  readonly store: Pick<
    AutomationEventStore,
    "appendOccurrenceLedger" | "appendRunCreated" | "replayEach"
  >;
  readonly projection: AutomationProjection;
  readonly dispatch: AutomationDispatchPort;
  /** Reads the host's authoritative state for one local target thread. */
  readonly readTarget: (input: {
    readonly threadId: string;
    readonly mode: AutomationMode;
    readonly projectId: string;
  }) => ThreadFinishTargetFacts;
  /**
   * Polls another directly linked computer via `POST /api/computers/threads/state`
   * for one cross-host watched thread. Returns `not-ready` while hub transport
   * is still starting so armed remote waits are never marked unavailable on boot.
   */
  readonly readRemoteTarget?: (input: {
    readonly memberId: string;
    readonly threadId: string;
    readonly mode: AutomationMode;
    readonly projectId: string;
    readonly signal?: AbortSignal;
  }) => Promise<RemoteFinishWaitPollRead>;
  readonly now: () => UtcTimestamp;
  /** Settings' `followUpLatenessLimitHours`; absent defaults to 24 hours. */
  readonly latenessLimitHours?: () => number;
  /** Wakes the scheduler loop after a wait fires or transitions. */
  readonly wake?: () => void;
  /** Injectable initial remote poll interval (defaults to 30 seconds). */
  readonly remotePollInitialDelayMs?: number;
  /** Injectable maximum remote poll interval (defaults to 15 minutes). */
  readonly remotePollMaxDelayMs?: number;
  /**
   * Consecutive remote `unavailable`/`unsupported` polls required before
   * committing terminal `unavailable`, preventing a transient roster or
   * auth glitch from permanently cancelling a live wait (defaults to 3).
   */
  readonly remoteUnavailableGracePolls?: number;
}

export interface ThreadFinishReconcileSummary {
  readonly firedRunIds: ReadonlyArray<AutomationRun["id"]>;
  readonly missedAutomationIds: ReadonlyArray<AutomationId>;
  readonly expiredAutomationIds: ReadonlyArray<AutomationId>;
  readonly unavailableAutomationIds: ReadonlyArray<AutomationId>;
}

const TARGET_STATE_EVENT_PREFIXES = [
  "code.thread-",
  "code.operation-",
  "code.runtime-work-",
  "work.thread-",
  "work.turn-",
  "work.request-",
  "chat.thread-",
  "chat.attempt-",
  "thread-message-queue",
  "turn-decision",
  "native-harness-",
] as const;

type EvaluationStepOutcome =
  | { readonly kind: "none" }
  | { readonly kind: "slot-busy" }
  | { readonly kind: "fired"; readonly runId: AutomationRun["id"] }
  | { readonly kind: "missed" }
  | { readonly kind: "expired" }
  | { readonly kind: "unavailable" };

/**
 * Watches local committed journal facts (reusing `threadNotificationFactOf`)
 * and polls cross-host `POST /api/computers/threads/state` on the done-when
 * backoff schedule (30 seconds backing off to 15 minutes). Evaluates armed
 * `thread-finished` waits against host-verified target records, firing each
 * wait at most once under a deterministic run-first occurrence claim, holding
 * stale finishes as `missed`, expiring past `expiresAt`, and marking missing,
 * deleted, moved, or ungranted targets `unavailable` without starting work.
 */
const DEFAULT_REMOTE_UNAVAILABLE_GRACE_POLLS = 3;

export class AutomationThreadFinishWatcher {
  readonly #canObserve: AutomationThreadFinishWatcherOptions["canObserve"];
  readonly #store: AutomationThreadFinishWatcherOptions["store"];
  readonly #projection: AutomationProjection;
  readonly #dispatch: AutomationDispatchPort;
  readonly #readTarget: AutomationThreadFinishWatcherOptions["readTarget"];
  readonly #readRemoteTarget: AutomationThreadFinishWatcherOptions["readRemoteTarget"];
  readonly #now: () => UtcTimestamp;
  readonly #latenessLimitHours: AutomationThreadFinishWatcherOptions["latenessLimitHours"];
  readonly #wake: AutomationThreadFinishWatcherOptions["wake"];
  readonly #remotePollInitialDelayMs: number | undefined;
  readonly #remotePollMaxDelayMs: number | undefined;
  readonly #remoteUnavailableGracePolls: number;
  readonly #remotePollStates = new Map<string, RemoteFinishWaitPollState>();
  readonly #remoteUnavailableStreak = new Map<string, number>();
  readonly #inFlightRemote = new Set<string>();
  readonly #closeController = new AbortController();
  #closed = false;

  constructor(options: AutomationThreadFinishWatcherOptions) {
    this.#store = options.store;
    this.#canObserve = options.canObserve;
    this.#projection = options.projection;
    this.#dispatch = options.dispatch;
    this.#readTarget = options.readTarget;
    this.#readRemoteTarget = options.readRemoteTarget;
    this.#now = options.now;
    this.#latenessLimitHours = options.latenessLimitHours;
    this.#wake = options.wake;
    this.#remotePollInitialDelayMs = options.remotePollInitialDelayMs;
    this.#remotePollMaxDelayMs = options.remotePollMaxDelayMs;
    this.#remoteUnavailableGracePolls = Math.max(
      1,
      options.remoteUnavailableGracePolls ?? DEFAULT_REMOTE_UNAVAILABLE_GRACE_POLLS,
    );
  }

  /** Aborts in-flight remote HTTP fetches and stops completions from writing after shutdown. */
  close(): void {
    this.#closed = true;
    this.#closeController.abort();
    this.#remotePollStates.clear();
    this.#remoteUnavailableStreak.clear();
  }

  /**
   * Clears any boot-time `not-ready` poll backoffs once hub remote transport
   * finishes binding and wakes the scheduler so armed cross-host waits check
   * immediately instead of waiting out the initial backoff.
   */
  notifyRemoteReady(): void {
    if (this.#closed) return;
    for (const [key, state] of this.#remotePollStates.entries()) {
      if (state.lastObservedKey === "not-ready") {
        this.#remotePollStates.delete(key);
      }
    }
    this.#wake?.();
  }

  /**
   * Entry point wired to `journal.subscribeCommitted`. Performs an O(1) lookup
   * against currently armed local target thread ids so commits with no
   * matching local wait do no work.
   */
  onCommittedAppend(append: { readonly events: ReadonlyArray<CommittedFact> }): void {
    if (this.#closed) return;
    const armedLocal = this.#armedWaits().filter(
      (entry) => entry.wait.targetMemberId === undefined,
    );
    if (armedLocal.length === 0) return;
    const watchedTargets = new Set(armedLocal.map((entry) => String(entry.wait.targetThreadId)));
    const touchedTargets = new Set<string>();
    for (const event of append.events) {
      const fact = threadNotificationFactOf(event);
      if (fact !== undefined && watchedTargets.has(fact.threadId)) {
        touchedTargets.add(fact.threadId);
        continue;
      }
      if (
        watchedTargets.has(event.aggregateId) &&
        TARGET_STATE_EVENT_PREFIXES.some((prefix) => event.eventName.startsWith(prefix))
      ) {
        touchedTargets.add(event.aggregateId);
        continue;
      }
      const payloadThreadId = readThreadIdFromPayload(event.payload);
      if (payloadThreadId !== undefined && watchedTargets.has(payloadThreadId)) {
        touchedTargets.add(payloadThreadId);
      }
    }
    if (touchedTargets.size === 0) return;
    for (const entry of armedLocal) {
      if (!touchedTargets.has(String(entry.wait.targetThreadId))) continue;
      this.#evaluateLocalOne(entry.definition.id);
    }
  }

  /**
   * Reconciles every armed local finish wait against current host records. Run
   * on startup/restart and periodically by the scheduler so finishes that
   * landed while offline, expiries, and removed local targets are processed
   * cleanly. Cross-host waits reconcile via {@link reconcileRemote}.
   */
  reconcile(): ThreadFinishReconcileSummary {
    const firedRunIds: Array<AutomationRun["id"]> = [];
    const missedAutomationIds: Array<AutomationId> = [];
    const expiredAutomationIds: Array<AutomationId> = [];
    const unavailableAutomationIds: Array<AutomationId> = [];
    if (this.#closed) {
      return { firedRunIds, missedAutomationIds, expiredAutomationIds, unavailableAutomationIds };
    }
    const armed = this.#armedWaits();
    this.#pruneRemotePollStates(armed);
    for (const entry of armed) {
      if (entry.wait.targetMemberId !== undefined) continue;
      const outcome = this.#evaluateLocalOne(entry.definition.id);
      recordOutcome(entry.definition.id, outcome, {
        firedRunIds,
        missedAutomationIds,
        expiredAutomationIds,
        unavailableAutomationIds,
      });
    }
    return {
      firedRunIds,
      missedAutomationIds,
      expiredAutomationIds,
      unavailableAutomationIds,
    };
  }

  /**
   * Polls due cross-host finish waits via `POST /api/computers/threads/state`
   * on the 30-second-to-15-minute backoff schedule. On startup/restart (no
   * prior in-memory poll entry) or when `force` is true, due remote waits poll
   * immediately so finishes that landed while offline are noticed right away.
   */
  async reconcileRemote(options?: {
    readonly force?: boolean;
  }): Promise<ThreadFinishReconcileSummary> {
    const firedRunIds: Array<AutomationRun["id"]> = [];
    const missedAutomationIds: Array<AutomationId> = [];
    const expiredAutomationIds: Array<AutomationId> = [];
    const unavailableAutomationIds: Array<AutomationId> = [];
    if (this.#closed) {
      return { firedRunIds, missedAutomationIds, expiredAutomationIds, unavailableAutomationIds };
    }
    const armed = this.#armedWaits();
    this.#pruneRemotePollStates(armed);
    const nowMs = Date.parse(this.#now());
    if (this.#readRemoteTarget === undefined) {
      // Even without a configured remote transport, expire cross-host waits
      // once their expiry arrives so `nextCheckDelayMs()` never spins.
      for (const entry of armed) {
        if (entry.wait.targetMemberId === undefined) continue;
        if (nowMs < Date.parse(entry.wait.expiresAt)) continue;
        const outcome = this.#applyEvaluation(entry.definition, entry.wait, { kind: "offline" });
        recordOutcome(entry.definition.id, outcome, {
          firedRunIds,
          missedAutomationIds,
          expiredAutomationIds,
          unavailableAutomationIds,
        });
      }
      return { firedRunIds, missedAutomationIds, expiredAutomationIds, unavailableAutomationIds };
    }
    const due = armed.filter((entry) => {
      if (entry.wait.targetMemberId === undefined) return false;
      const key = String(entry.definition.id);
      if (this.#inFlightRemote.has(key)) return false;
      if (options?.force === true) return true;
      if (nowMs >= Date.parse(entry.wait.expiresAt)) return true;
      const schedule = this.#remotePollStates.get(key);
      return schedule === undefined || nowMs >= schedule.nextPollAtMs;
    });
    await Promise.all(
      due.map(async (entry) => {
        const outcome = await this.#evaluateRemoteOne(entry.definition.id, entry.wait);
        recordOutcome(entry.definition.id, outcome, {
          firedRunIds,
          missedAutomationIds,
          expiredAutomationIds,
          unavailableAutomationIds,
        });
      }),
    );
    return {
      firedRunIds,
      missedAutomationIds,
      expiredAutomationIds,
      unavailableAutomationIds,
    };
  }

  /** Earliest delay until an armed local check/expiry or a due remote poll, if any exist. */
  nextCheckDelayMs(): number | undefined {
    const armed = this.#armedWaits();
    if (armed.length === 0) return undefined;
    const nowMs = Date.parse(this.#now());
    let delay: number | undefined;
    for (const entry of armed) {
      const untilExpiry = Math.max(1, Date.parse(entry.wait.expiresAt) - nowMs);
      if (entry.wait.targetMemberId === undefined) {
        const candidate = Math.min(15_000, untilExpiry);
        delay = delay === undefined ? candidate : Math.min(delay, candidate);
        continue;
      }
      const key = String(entry.definition.id);
      // An in-flight remote poll wakes the scheduler once it settles; keeping it
      // in this deadline while network I/O runs would cause a 1 ms busy loop.
      if (this.#inFlightRemote.has(key)) {
        continue;
      }
      if (this.#readRemoteTarget === undefined) {
        delay = delay === undefined ? untilExpiry : Math.min(delay, untilExpiry);
        continue;
      }
      const schedule = this.#remotePollStates.get(key);
      const untilPoll = schedule === undefined ? 1 : Math.max(1, schedule.nextPollAtMs - nowMs);
      const candidate = Math.min(untilPoll, untilExpiry);
      delay = delay === undefined ? candidate : Math.min(delay, candidate);
    }
    return delay;
  }

  #armedWaits() {
    return this.#projection
      .listArmedFinishWaits()
      .filter(({ definition }) => this.#canObserve?.(definition) !== false);
  }

  #evaluateLocalOne(automationId: AutomationId): EvaluationStepOutcome {
    const definition = this.#projection.getDefinition(automationId);
    const wait = this.#projection.getFinishWait(automationId);
    if (
      definition === undefined ||
      definition.lifecycle !== "enabled" ||
      this.#canObserve?.(definition) === false ||
      wait?.state !== "armed" ||
      wait.targetMemberId !== undefined
    ) {
      return { kind: "none" };
    }
    const target = this.#readTarget({
      threadId: String(wait.targetThreadId),
      mode: wait.targetMode,
      projectId: String(wait.targetProjectId),
    });
    return this.#applyEvaluation(definition, wait, target);
  }

  async #evaluateRemoteOne(
    automationId: AutomationId,
    capturedWait: AutomationFinishWaitRecord,
  ): Promise<EvaluationStepOutcome> {
    const memberId = capturedWait.targetMemberId;
    if (memberId === undefined || this.#readRemoteTarget === undefined) return { kind: "none" };
    const key = String(automationId);
    if (this.#inFlightRemote.has(key)) return { kind: "none" };
    this.#inFlightRemote.add(key);
    let shouldWake = false;
    try {
      let read: RemoteFinishWaitPollRead;
      try {
        read = await this.#readRemoteTarget({
          memberId: String(memberId),
          threadId: String(capturedWait.targetThreadId),
          mode: capturedWait.targetMode,
          projectId: String(capturedWait.targetProjectId),
          signal: this.#closeController.signal,
        });
      } catch {
        read = {
          kind: "offline",
          reason: "unreachable",
          message: "That computer is unreachable right now.",
        };
      }
      if (this.#closed) return { kind: "none" };
      // Re-read after awaiting network I/O so a cancel, archive, or concurrent
      // fire is never clobbered by a stale poll response.
      const definition = this.#projection.getDefinition(automationId);
      const wait = this.#projection.getFinishWait(automationId);
      if (
        definition === undefined ||
        definition.lifecycle !== "enabled" ||
        this.#canObserve?.(definition) === false ||
        wait?.state !== "armed" ||
        String(wait.waitId) !== String(capturedWait.waitId)
      ) {
        this.#remotePollStates.delete(key);
        this.#remoteUnavailableStreak.delete(key);
        return { kind: "none" };
      }
      if (read.kind === "not-ready") {
        const nowMs = Date.parse(this.#now());
        if (nowMs >= Date.parse(wait.expiresAt)) {
          const outcome = this.#applyEvaluation(definition, wait, { kind: "offline" });
          this.#remotePollStates.delete(key);
          this.#remoteUnavailableStreak.delete(key);
          shouldWake = true;
          return outcome;
        }
        this.#remotePollStates.set(
          key,
          nextRemoteFinishWaitPoll({
            nowMs,
            observedKey: "not-ready",
            previous: this.#remotePollStates.get(key),
            initialDelayMs: this.#remotePollInitialDelayMs,
            maxDelayMs: this.#remotePollMaxDelayMs,
          }),
        );
        shouldWake = true;
        return { kind: "none" };
      }
      if (read.kind === "unavailable" || read.kind === "unsupported") {
        const nowMs = Date.parse(this.#now());
        if (nowMs >= Date.parse(wait.expiresAt)) {
          const outcome = this.#applyEvaluation(definition, wait, { kind: "offline" });
          this.#remotePollStates.delete(key);
          this.#remoteUnavailableStreak.delete(key);
          shouldWake = true;
          return outcome;
        }
        const streak = (this.#remoteUnavailableStreak.get(key) ?? 0) + 1;
        if (streak < this.#remoteUnavailableGracePolls) {
          // Hold transient roster, key-sync, or unauthorized lookup glitches
          // in grace and retry before permanently marking the wait unavailable.
          this.#remoteUnavailableStreak.set(key, streak);
          this.#remotePollStates.set(
            key,
            nextRemoteFinishWaitPoll({
              nowMs,
              observedKey: `unavailable-grace:${read.kind}`,
              previous: this.#remotePollStates.get(key),
              initialDelayMs: this.#remotePollInitialDelayMs,
              maxDelayMs: this.#remotePollMaxDelayMs,
            }),
          );
          shouldWake = true;
          return { kind: "none" };
        }
        this.#remoteUnavailableStreak.delete(key);
      } else if (read.kind === "present") {
        this.#remoteUnavailableStreak.delete(key);
      }
      const target = remoteReadToTargetFacts(read);
      const outcome = this.#applyEvaluation(definition, wait, target);
      if (outcome.kind === "none" || outcome.kind === "slot-busy") {
        const nowMs = Date.parse(this.#now());
        const observedKey =
          outcome.kind === "slot-busy" ? "slot-busy" : observedKeyForRemoteRead(read);
        this.#remotePollStates.set(
          key,
          nextRemoteFinishWaitPoll({
            nowMs,
            observedKey,
            previous: this.#remotePollStates.get(key),
            initialDelayMs: this.#remotePollInitialDelayMs,
            maxDelayMs: this.#remotePollMaxDelayMs,
          }),
        );
        shouldWake = true;
      } else {
        this.#remotePollStates.delete(key);
        this.#remoteUnavailableStreak.delete(key);
        shouldWake = true;
      }
      return outcome;
    } finally {
      this.#inFlightRemote.delete(key);
      // Wake strictly after clearing `#inFlightRemote` so the scheduler computes
      // the next backoff/expiry timer using the newly settled state.
      if (shouldWake && !this.#closed) {
        this.#wake?.();
      }
    }
  }

  #applyEvaluation(
    definition: AutomationDefinition,
    wait: AutomationFinishWaitRecord,
    target: ThreadFinishTargetFacts,
  ): EvaluationStepOutcome {
    const now = this.#now();
    const latenessLimitHours = this.#latenessLimitHours?.();
    const evaluation = evaluateThreadFinishWait({
      wait,
      target,
      now,
      ...(latenessLimitHours === undefined ? {} : { latenessLimitHours }),
    });
    switch (evaluation.kind) {
      case "waiting":
        return { kind: "none" };
      case "unavailable":
        this.#recordStateChange(definition, wait, {
          ...wait,
          state: "unavailable",
          updatedAt: now,
          reason: evaluation.message,
        });
        return { kind: "unavailable" };
      case "expired":
        this.#recordStateChange(definition, wait, {
          ...wait,
          state: "expired",
          updatedAt: now,
          reason: evaluation.message,
        });
        return { kind: "expired" };
      case "missed":
        this.#recordStateChange(definition, wait, {
          ...wait,
          state: "missed",
          updatedAt: now,
          attestedTurnId: evaluation.attestedTurnId as never,
          finishedAt: evaluation.finishedAt,
          reason: evaluation.message,
        });
        return { kind: "missed" };
      case "fire":
        return this.#fireOnce(
          definition,
          wait,
          evaluation.attestedTurnId,
          evaluation.finishedAt,
          now,
        );
    }
  }

  #fireOnce(
    definition: AutomationDefinition,
    wait: AutomationFinishWaitRecord,
    attestedTurnId: string,
    finishedAt: UtcTimestamp,
    now: UtcTimestamp,
  ):
    | { readonly kind: "none" }
    | { readonly kind: "slot-busy" }
    | { readonly kind: "fired"; readonly runId: AutomationRun["id"] } {
    const occurrence: AutomationThreadFinishedOccurrence = {
      kind: "thread-finished",
      automationId: definition.id,
      definitionRevision: definition.definitionRevision,
      targetThreadId: wait.targetThreadId,
      ...(wait.targetMemberId === undefined
        ? {}
        : { targetMemberId: wait.targetMemberId, targetProjectId: wait.targetProjectId }),
      attestedTurnId: attestedTurnId as never,
      finishedAt,
      waitId: wait.waitId,
      ...(wait.armedBy === undefined ? {} : { armedBy: wait.armedBy }),
    };
    const occurrenceKey = deriveAutomationOccurrenceKey(occurrence);
    if (this.#projection.isOccurrenceConsumed(definition.id, occurrenceKey)) {
      return { kind: "none" };
    }
    if (this.#projection.activeRun(definition.id) !== undefined) {
      // One active run per routine: keep waiting until the active slot frees up.
      return { kind: "slot-busy" };
    }
    const runId = automationRunIdForOccurrence(occurrenceKey);
    let run = this.#projection.getRun(runId);
    if (run === undefined) {
      const candidate = buildAutomationRunForOccurrence({ definition, occurrence, now });
      try {
        this.#store.appendRunCreated({ run: candidate });
        run = candidate;
      } catch (error) {
        if (!isConflict(error)) throw error;
        run = this.#projection.getRun(runId);
        if (run === undefined) return { kind: "none" };
      }
    }
    const firedWait = decodeAutomationFinishWaitRecord({
      ...wait,
      state: "fired",
      updatedAt: now,
      attestedTurnId,
      finishedAt,
      runId: run.id,
    });
    const events: ReadonlyArray<AutomationOccurrenceLedgerEvent> = [
      {
        kind: "finish-wait-changed",
        definitionRevision: definition.definitionRevision,
        wait: firedWait,
        previousState: "armed",
        at: now,
      },
      { kind: "occurrence-claimed", occurrence, runId: run.id, at: now },
    ];
    try {
      this.#store.appendOccurrenceLedger({
        automationId: definition.id,
        expectedVersion: definition.version,
        events,
      });
    } catch (error) {
      if (isConflict(error)) return { kind: "none" };
      throw error;
    }
    const latestDefinition = this.#projection.getDefinition(definition.id) ?? definition;
    const latestRun = this.#projection.getRun(run.id) ?? run;
    try {
      this.#dispatch.offer({ definition: latestDefinition, run: latestRun });
    } catch {
      // The run is durably claimed; the scheduler offers it on the next pass.
    }
    this.#wake?.();
    return { kind: "fired", runId: run.id };
  }

  #recordStateChange(
    definition: AutomationDefinition,
    previous: AutomationFinishWaitRecord,
    next: AutomationFinishWaitRecord,
  ): void {
    const validated = decodeAutomationFinishWaitRecord(next);
    try {
      this.#store.appendOccurrenceLedger({
        automationId: definition.id,
        expectedVersion: definition.version,
        events: [
          {
            kind: "finish-wait-changed",
            definitionRevision: definition.definitionRevision,
            wait: validated,
            previousState: previous.state,
            at: validated.updatedAt,
          },
        ],
      });
      this.#wake?.();
    } catch (error) {
      if (!isConflict(error)) throw error;
    }
  }

  #pruneRemotePollStates(
    armed: ReadonlyArray<{
      readonly definition: AutomationDefinition;
      readonly wait: AutomationFinishWaitRecord;
    }>,
  ): void {
    const liveKeys = new Set(
      armed
        .filter((entry) => entry.wait.targetMemberId !== undefined)
        .map((entry) => String(entry.definition.id)),
    );
    for (const key of this.#remotePollStates.keys()) {
      if (!liveKeys.has(key)) this.#remotePollStates.delete(key);
    }
    for (const key of this.#remoteUnavailableStreak.keys()) {
      if (!liveKeys.has(key)) this.#remoteUnavailableStreak.delete(key);
    }
  }
}

function remoteReadToTargetFacts(read: RemoteFinishWaitTargetRead): ThreadFinishTargetFacts {
  switch (read.kind) {
    case "present":
      return read.facts;
    case "offline":
      return { kind: "offline" };
    case "unsupported":
      return { kind: "unavailable", reason: "grant-removed" };
    case "unavailable":
      return { kind: "unavailable", reason: read.reason };
  }
}

function observedKeyForRemoteRead(read: RemoteFinishWaitTargetRead): string {
  if (read.kind === "offline") return `offline:${read.reason}`;
  if (read.kind !== "present") return read.kind;
  const { working, hasOpenRequest, done, latestCompletedTurn } = read.facts;
  return `present:${working ? "1" : "0"}:${hasOpenRequest ? "1" : "0"}:${done ? "1" : "0"}:${latestCompletedTurn?.turnId ?? ""}`;
}

function recordOutcome(
  automationId: AutomationId,
  outcome: EvaluationStepOutcome,
  summary: {
    readonly firedRunIds: Array<AutomationRun["id"]>;
    readonly missedAutomationIds: Array<AutomationId>;
    readonly expiredAutomationIds: Array<AutomationId>;
    readonly unavailableAutomationIds: Array<AutomationId>;
  },
): void {
  if (outcome.kind === "fired") summary.firedRunIds.push(outcome.runId);
  else if (outcome.kind === "missed") summary.missedAutomationIds.push(automationId);
  else if (outcome.kind === "expired") summary.expiredAutomationIds.push(automationId);
  else if (outcome.kind === "unavailable") summary.unavailableAutomationIds.push(automationId);
}

function readThreadIdFromPayload(payload: unknown): string | undefined {
  if (typeof payload !== "object" || payload === null) return undefined;
  if (
    "threadId" in payload &&
    typeof (payload as { readonly threadId?: unknown }).threadId === "string"
  ) {
    return (payload as { readonly threadId: string }).threadId;
  }
  return undefined;
}

function isConflict(error: unknown): boolean {
  return error instanceof AutomationEventStoreError && error.category === "conflict";
}
