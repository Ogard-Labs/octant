import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  AUTOMATION_WEBHOOK_INTEGRATION_ID,
  AutomationEventSourceObserved,
  type AutomationEventSourceCheckpoint,
  AutomationFileSourceObserved,
  AutomationFileSourceWindowChanged,
  AutomationFinishWaitChanged,
  automationFileActivityWindowLimit,
  type AutomationFileSourceCheckpoint,
  type AutomationFinishWaitRecord,
  AutomationBlocked,
  AutomationDefinitionCreated,
  AutomationDefinitionExhausted,
  AutomationDefinitionLifecycleChanged,
  AutomationDefinitionUpdated,
  AutomationDispatchIntentRecorded,
  AutomationFirstTurnAccepted,
  AutomationFirstTurnDispatchCancelled,
  AutomationFirstTurnRuntimeClaimed,
  AutomationOccurrenceClaimed,
  AutomationOccurrenceSkipped,
  AutomationRunCreated,
  AutomationRunStatusChanged,
  decodeAutomationRun,
  isAutomationThreadRun,
  AutomationNotificationRefRecorded,
  AutomationRunResultReported,
  MAX_AUTOMATION_HISTORY_ENTRIES,
  MAX_AUTOMATION_NOTIFICATION_REFERENCES,
  MAX_AUTOMATION_QUERY_LIMIT,
  type AutomationDefinition,
  type AutomationId,
  type AutomationOccurrenceKeyText,
  type AutomationRun,
  type AutomationRunId,
  type AutomationScheduledOccurrence,
  type AutomationSummary,
  type AutomationThreadDefinition,
  type AutomationThreadRun,
  type AutomationWeeklyResolution,
  type EventEnvelope,
  type HostId,
  type ProjectId,
  type UtcTimestamp,
} from "@octant/contracts";
import {
  buildAutomationWeeklyResolution,
  isAutomationRunLifecycleActive,
  resolveNextAutomationOccurrence,
} from "@octant/domain";
import { automationRunIsActive } from "@octant/domain/automation-center-model";
import { Schema } from "effect";
import {
  automationFileSourceAfterLook,
  automationFileSourceAtFullHistory,
  automationFileSourceAtPause,
  validateAutomationFileCheckpoint,
} from "./automationFileSourceState";
import {
  checkpointWithoutPendingData,
  restoredEventCheckpoint,
} from "./automationEventSourceState";
import { ReplayEventInvalid } from "../persistence/journalErrors";
import type { Projection } from "../persistence/projection";
import type { SqliteConnection } from "../persistence/sqlitePort";
import type { AutomationEventStore } from "./automationEventStore";
import {
  AUTOMATION_DEFINITION_AGGREGATE_TYPE,
  AUTOMATION_EVENT_SOURCE_OBSERVED,
  AUTOMATION_FILE_SOURCE_OBSERVED,
  AUTOMATION_FILE_SOURCE_WINDOW_CHANGED,
  AUTOMATION_FINISH_WAIT_CHANGED,
  AUTOMATION_BLOCKED,
  AUTOMATION_DEFINITION_CREATED,
  AUTOMATION_DEFINITION_EXHAUSTED,
  AUTOMATION_DEFINITION_LIFECYCLE_CHANGED,
  AUTOMATION_DEFINITION_UPDATED,
  AUTOMATION_DISPATCH_INTENT_RECORDED,
  AUTOMATION_FIRST_TURN_ACCEPTED,
  AUTOMATION_FIRST_TURN_DISPATCH_CANCELLED,
  AUTOMATION_FIRST_TURN_RUNTIME_CLAIMED,
  AUTOMATION_NOTIFICATION_REF_RECORDED,
  AUTOMATION_OCCURRENCE_CLAIMED,
  AUTOMATION_OCCURRENCE_SKIPPED,
  AUTOMATION_RUN_AGGREGATE_TYPE,
  AUTOMATION_RUN_CREATED,
  AUTOMATION_RUN_RESULT_REPORTED,
  AUTOMATION_RUN_STATUS_CHANGED,
} from "./automationEventStore";

const decodeFileSourceObserved = Schema.decodeUnknownSync(AutomationFileSourceObserved);
const decodeFileSourceWindowChanged = Schema.decodeUnknownSync(AutomationFileSourceWindowChanged);
const decodeFinishWaitChanged = Schema.decodeUnknownSync(AutomationFinishWaitChanged);
const decodeDefinitionCreated = Schema.decodeUnknownSync(AutomationDefinitionCreated);
const decodeDefinitionUpdated = Schema.decodeUnknownSync(AutomationDefinitionUpdated);
const decodeDefinitionLifecycleChanged = Schema.decodeUnknownSync(
  AutomationDefinitionLifecycleChanged,
);
const decodeDefinitionExhausted = Schema.decodeUnknownSync(AutomationDefinitionExhausted);
const decodeOccurrenceClaimed = Schema.decodeUnknownSync(AutomationOccurrenceClaimed);
const decodeOccurrenceSkipped = Schema.decodeUnknownSync(AutomationOccurrenceSkipped);
const decodeBlocked = Schema.decodeUnknownSync(AutomationBlocked);
const decodeRunCreated = Schema.decodeUnknownSync(AutomationRunCreated);
const decodeRunStatusChanged = Schema.decodeUnknownSync(AutomationRunStatusChanged);
const decodeDispatchCancelled = Schema.decodeUnknownSync(AutomationFirstTurnDispatchCancelled);
const decodeDispatchIntentRecorded = Schema.decodeUnknownSync(AutomationDispatchIntentRecorded);
const decodeFirstTurnRuntimeClaimed = Schema.decodeUnknownSync(AutomationFirstTurnRuntimeClaimed);
const decodeFirstTurnAccepted = Schema.decodeUnknownSync(AutomationFirstTurnAccepted);
const decodeNotificationRefRecorded = Schema.decodeUnknownSync(AutomationNotificationRefRecorded);
const decodeRunResultReported = Schema.decodeUnknownSync(AutomationRunResultReported);

/**
 * Bound on retained consumed-occurrence keys per Automation. The due ledger
 * advances past consumed occurrences, so old keys only matter for replayed
 * or raced frames near the current schedule head.
 */
const MAX_CONSUMED_OCCURRENCE_KEYS = 1_024;

export interface ListAutomationSummariesInput {
  readonly hostId: HostId;
  readonly mode: "all" | ThreadRoute;
  readonly projectId?: ProjectId | undefined;
  readonly search?: string | undefined;
  readonly limit: number;
  readonly cursor?: string | undefined;
  /** False for older clients that did not opt in with `?reads=thread-finished`. */
  readonly includeThreadFinished?: boolean;
}

export interface AutomationTotalsInput {
  readonly hostId: HostId;
  readonly mode: "all" | ThreadRoute;
  readonly projectId?: ProjectId | undefined;
  /** Project ids the caller may see, with their mode: the route's item filter. */
  readonly accessible: ReadonlyMap<string, ThreadRoute>;
  /** Runs created at or after this instant count toward `runs` and `succeeded`. */
  readonly since: UtcTimestamp;
  readonly includeThreadFinished?: boolean;
}

export interface AutomationTotals {
  readonly automations: number;
  readonly enabled: number;
  readonly runs: number;
  readonly succeeded: number;
  /** Runs no longer going, which is what the share that succeeded is of. */
  readonly ended: number;
}

export interface AutomationSummaryPage {
  readonly items: ReadonlyArray<AutomationSummary>;
  readonly nextCursor?: string;
}

export interface ListAutomationRunsInput {
  readonly automationId: AutomationId;
  readonly limit: number;
  readonly cursor?: string | undefined;
  /** Older clients omit `?reads=thread-finished` and cannot decode `thread-finished` occurrences. */
  readonly includeThreadFinished?: boolean | undefined;
}

/**
 * An event a routine's look saw that started no run. `why` is `rules` when
 * the source left it out under the routine's current filters, `first-check`
 * when it was already there at the routine's first look, and `other` when
 * neither is known to hold: a re-arm skipped it, or the filters were edited since.
 */
export interface AutomationUnstartedEvent {
  readonly id: string;
  readonly at: UtcTimestamp;
  readonly why: "rules" | "first-check" | "other";
}

/** The newest events kept per routine: as many as a webhook's log lists. */
const MAX_UNSTARTED_EVENTS = 50;

export interface AutomationRunPage {
  readonly runs: ReadonlyArray<AutomationRun>;
  readonly nextCursor?: string;
}

/**
 * Whether a look put every event it was offered among those it saw or those
 * that wait, so one in neither was left out by the filters. A routine that
 * was already stopped, or stopped because it could not take them all, did not.
 */
function lookJudgedEveryEvent(
  checkpoint: AutomationEventSourceCheckpoint,
  previous: AutomationEventSourceCheckpoint,
): boolean {
  if (previous.phase === "held" || previous.phase === "needs-rearm") return false;
  return (
    checkpoint.phase === "watching" ||
    checkpoint.phase === "held" ||
    (checkpoint.phase === "needs-rearm" && checkpoint.reason === "automatic-start-limit")
  );
}

/** Whether an edit changed which events of its source a routine takes. */
function eventFiltersDiffer(before: AutomationDefinition, after: AutomationDefinition): boolean {
  if (before.trigger.kind !== "integration-event" || after.trigger.kind !== "integration-event")
    return before.trigger.kind !== after.trigger.kind;
  const [was, is] = [before.trigger.filters, after.trigger.filters];
  return [...new Set([...Object.keys(was), ...Object.keys(is)])].some(
    (key) => was[key] !== is[key],
  );
}

/** A summary carries an event's data only up to the size every source but a webhook keeps. */
const SUMMARY_EVENT_DATA_MAX = 2_048;

/**
 * Rebuildable in-memory Automation projection. Replays journaled definition
 * and run events into bounded, sanitized query state: summaries never carry
 * prompts, bindings, execution/authority profiles, or delivery targets, and
 * run history is capped per Automation with newest-first cursor pagination.
 * Idempotent: a frame whose version is not strictly newer than the current
 * aggregate head is ignored, so duplicate or replayed frames never roll
 * state back. Archive keeps the definition and its history queryable.
 *
 * Scheduler frames extend the same aggregates: occurrence claims and skips
 * advance the recurring due ledger and record consumed occurrence keys,
 * blocked receipts pause the definition with a typed reason, and dispatch
 * intent/launch-claim/acceptance receipts attach to the run so recovery can
 * distinguish a committed thread receipt from an expired pre-thread claim.
 */
export class AutomationProjection implements Projection {
  readonly name = "automations";
  readonly dependencies: ReadonlyArray<string> = [];
  readonly holdsStateInMemory = true as const;
  readonly aggregateTypes: ReadonlyArray<string> = [
    AUTOMATION_DEFINITION_AGGREGATE_TYPE,
    AUTOMATION_RUN_AGGREGATE_TYPE,
  ];
  readonly #fileSources = new Map<AutomationId, AutomationFileSourceCheckpoint>();
  readonly #eventSources = new Map<AutomationId, AutomationEventSourceCheckpoint>();
  /** Per routine since it was last armed: events its source left out while it watched. */
  readonly #eventSourceNotRun = new Map<AutomationId, number>();
  /** Per routine, the newest events that started no run, across re-arms. */
  readonly #unstartedEvents = new Map<AutomationId, ReadonlyArray<AutomationUnstartedEvent>>();
  /** Routines whose event source was armed again, so their next first look is not their first. */
  readonly #rearmedEventSources = new Set<AutomationId>();
  readonly #finishWaits = new Map<AutomationId, AutomationFinishWaitRecord>();
  readonly #definitions = new Map<AutomationId, AutomationDefinition>();
  readonly #runs = new Map<AutomationRunId, AutomationRun>();
  readonly #runsByAutomation = new Map<AutomationId, Set<AutomationRunId>>();
  readonly #consumedOccurrences = new Map<AutomationId, Set<AutomationOccurrenceKeyText>>();

  reset(_connection: SqliteConnection): void {
    this.clear();
  }

  clear(): void {
    this.#fileSources.clear();
    this.#eventSources.clear();
    this.#eventSourceNotRun.clear();
    this.#unstartedEvents.clear();
    this.#rearmedEventSources.clear();
    this.#finishWaits.clear();
    this.#definitions.clear();
    this.#runs.clear();
    this.#runsByAutomation.clear();
    this.#consumedOccurrences.clear();
  }

  apply(_connection: SqliteConnection, event: EventEnvelope): void {
    this.applyEnvelope(event);
  }

  applyEnvelope(event: EventEnvelope): void {
    if (event.eventVersion !== 1) return;
    switch (event.eventName) {
      case AUTOMATION_EVENT_SOURCE_OBSERVED: {
        const payload = Schema.decodeUnknownSync(AutomationEventSourceObserved)(event.payload);
        const definition = this.#definitions.get(payload.automationId);
        if (definition === undefined || definition.version >= event.aggregateVersion) return;
        const previous = this.#eventSources.get(payload.automationId);
        if (
          definition.trigger.kind !== "integration-event" ||
          definition.definitionRevision !== payload.definitionRevision ||
          definition.trigger.sourceIdentity !== payload.checkpoint.sourceIdentity ||
          (previous !== undefined &&
            (payload.checkpoint.observationRevision !== previous.observationRevision + 1 ||
              payload.checkpoint.automaticStarts < previous.automaticStarts ||
              payload.checkpoint.automaticStarts > previous.automaticStarts + 1))
        )
          throw invalidAutomationFrame(event);
        this.#setEventSource(
          payload.automationId,
          restoredEventCheckpoint(payload.checkpoint, previous),
          previous,
        );
        this.#definitions.set(payload.automationId, {
          ...definition,
          version: event.aggregateVersion,
          updatedAt: payload.recordedAt,
        });
        return;
      }
      case AUTOMATION_DEFINITION_CREATED: {
        const payload = decodeDefinitionCreated(event.payload);
        if (!this.#definitions.has(payload.automation.id) && payload.eventSource !== undefined)
          this.#setEventSource(payload.automation.id, payload.eventSource, undefined);
        if (!this.#definitions.has(payload.automation.id) && payload.fileSource !== undefined) {
          validateFileSourceFrame(payload.fileSource, event);
          this.#fileSources.set(payload.automation.id, payload.fileSource);
        }
        if (!this.#definitions.has(payload.automation.id) && payload.finishWait !== undefined) {
          this.#finishWaits.set(payload.automation.id, payload.finishWait);
        }
        this.#upsertDefinition(payload.automation);
        return;
      }
      case AUTOMATION_FINISH_WAIT_CHANGED: {
        const payload = decodeFinishWaitChanged(event.payload);
        const definition = this.#definitions.get(payload.automationId);
        if (definition === undefined || definition.version >= event.aggregateVersion) return;
        this.#finishWaits.set(payload.automationId, payload.wait);
        this.#definitions.set(payload.automationId, {
          ...definition,
          version: event.aggregateVersion,
          updatedAt: payload.recordedAt,
        });
        return;
      }
      case AUTOMATION_FILE_SOURCE_OBSERVED:
        this.#applyFileSourceObserved(event);
        return;
      case AUTOMATION_FILE_SOURCE_WINDOW_CHANGED:
        this.#applyFileSourceWindowChanged(event);
        return;
      case AUTOMATION_DEFINITION_UPDATED: {
        const payload = decodeDefinitionUpdated(event.payload);
        const existing = this.#definitions.get(payload.automation.id);
        if (existing !== undefined && existing.version >= payload.automation.version) return;
        if (payload.eventSource !== undefined)
          this.#setEventSource(
            payload.automation.id,
            payload.eventSource,
            this.#eventSources.get(payload.automation.id),
          );
        if (existing !== undefined && eventFiltersDiffer(existing, payload.automation))
          this.#forgetUnstartedReasons(payload.automation.id);
        const previous = this.#fileSources.get(payload.automation.id);
        if (payload.fileSource !== undefined) {
          validateFileSourceFrame(payload.fileSource, event);
          if (
            previous !== undefined &&
            (payload.fileSource.observationRevision !== previous.observationRevision + 1 ||
              payload.fileSource.armGeneration !== previous.armGeneration ||
              payload.fileSource.automaticStarts !== previous.automaticStarts ||
              payload.fileSource.baselineDigest !== previous.baselineDigest)
          )
            throw invalidAutomationFrame(event);
        }
        this.#upsertDefinition(payload.automation);
        if (payload.fileSource !== undefined)
          this.#fileSources.set(payload.automation.id, payload.fileSource);
        return;
      }
      case AUTOMATION_DEFINITION_LIFECYCLE_CHANGED: {
        const payload = decodeDefinitionLifecycleChanged(event.payload);
        const existing = this.#definitions.get(payload.automation.id);
        if (existing !== undefined && existing.version >= payload.automation.version) return;
        const previous = this.#fileSources.get(payload.automation.id);
        if (payload.fileSource !== undefined && payload.fileSourceReview !== undefined) {
          const review = payload.fileSourceReview;
          if (
            existing === undefined ||
            previous === undefined ||
            existing.version !== review.expectedDefinitionVersion ||
            previous.sourceIdentity !== review.previousSourceIdentity ||
            previous.observationRevision !== review.previousObservationRevision ||
            (previous.held?.digest ?? previous.baselineDigest) !== review.previousBatchDigest ||
            payload.fileSource.armGeneration !== previous.armGeneration + 1 ||
            payload.fileSource.observationRevision !== previous.observationRevision + 1 ||
            payload.fileSource.automaticStarts !== (review.disposition === "run-once" ? 1 : 0)
          )
            throw invalidAutomationFrame(event);
          validateFileSourceFrame(payload.fileSource, event);
          this.#fileSources.set(payload.automation.id, payload.fileSource);
        }
        // An intentional pause is not an offline catch-up request. Keep its
        // baseline/budget, but require a fresh settled baseline on ordinary Resume.
        // Held or unknown activity ownership is never cleared by this transition.
        if (payload.automation.lifecycle === "paused" && previous !== undefined)
          this.#fileSources.set(payload.automation.id, automationFileSourceAtPause(previous));
        this.#upsertDefinition(payload.automation);
        return;
      }
      case AUTOMATION_DEFINITION_EXHAUSTED:
        this.#applyDefinitionExhausted(event);
        return;
      case AUTOMATION_OCCURRENCE_CLAIMED:
        this.#applyOccurrenceClaimed(event);
        return;
      case AUTOMATION_OCCURRENCE_SKIPPED:
        this.#applyOccurrenceSkipped(event);
        return;
      case AUTOMATION_BLOCKED:
        this.#applyBlocked(event);
        return;
      case AUTOMATION_RUN_CREATED:
        this.#applyRunCreated(decodeRunCreated(event.payload).run);
        return;
      case AUTOMATION_RUN_STATUS_CHANGED:
        this.#applyRunStatusChanged(event);
        return;
      case AUTOMATION_FIRST_TURN_DISPATCH_CANCELLED:
        this.#applyRunCancellationTombstone(event);
        return;
      case AUTOMATION_DISPATCH_INTENT_RECORDED:
        this.#applyDispatchIntentRecorded(event);
        return;
      case AUTOMATION_FIRST_TURN_RUNTIME_CLAIMED:
        this.#applyFirstTurnRuntimeClaimed(event);
        return;
      case AUTOMATION_FIRST_TURN_ACCEPTED:
        this.#applyFirstTurnAccepted(event);
        return;
      case AUTOMATION_NOTIFICATION_REF_RECORDED:
        this.#applyNotificationRefRecorded(event);
        return;
      case AUTOMATION_RUN_RESULT_REPORTED:
        this.#applyRunResultReported(event);
        return;
      default:
        // Unknown automation frames belong to newer sibling slices; this
        // projection tolerates them so replay never quarantines on them.
        return;
    }
  }

  getFileSourceSummary(automationId: AutomationId): AutomationSummary["fileSource"] {
    const definition = this.#definitions.get(automationId);
    return definition === undefined ? undefined : this.#summarize(definition).fileSource;
  }

  getFileSource(automationId: AutomationId): AutomationFileSourceCheckpoint | undefined {
    return this.#fileSources.get(automationId);
  }

  /**
   * How many events the routine's source covered and left out while it
   * watched (a webhook delivery that did not match, was too old, a replay, or
   * folded into a later one, or a waiting one its edited conditions no longer
   * take) since the routine was last armed.
   */
  getEventSourceNotRun(automationId: AutomationId): number | undefined {
    return this.#eventSourceNotRun.get(automationId);
  }

  #setEventSource(
    automationId: AutomationId,
    checkpoint: AutomationEventSourceCheckpoint,
    previous: AutomationEventSourceCheckpoint | undefined,
  ): void {
    this.#eventSources.set(automationId, checkpoint);
    if (!checkpoint.baselineReady) {
      this.#eventSourceNotRun.set(automationId, 0);
      if (previous?.baselineReady !== true) return;
      // A re-arm skips what waited, and what the routine stopped on.
      this.#rearmedEventSources.add(automationId);
      const seenBefore = new Set(previous.seen);
      this.#noteUnstarted(automationId, checkpoint.observedAt, "other", [
        ...previous.pending.map((event) => event.id),
        ...(previous.observedWindow ?? []).filter((id) => !seenBefore.has(id)),
      ]);
      return;
    }
    if (previous?.baselineReady !== true) {
      this.#noteUnstarted(
        automationId,
        checkpoint.observedAt,
        this.#rearmedEventSources.has(automationId) ? "other" : "first-check",
        [...(checkpoint.observedWindow ?? []), ...checkpoint.seen],
      );
      return;
    }
    const seen = new Set(checkpoint.seen);
    const before = new Set(previous.observedWindow ?? []);
    const window = new Set(checkpoint.observedWindow ?? []);
    const waiting = new Set(checkpoint.pending.map((event) => event.id));
    // A source that reads back holds a waiting event in pending alone, so a
    // new event waiting its turn is not one left out.
    const leftOut = [...window].filter(
      (id) => !seen.has(id) && !waiting.has(id) && !before.has(id),
    );
    // A waiting event the source still covers but no longer offered was
    // dropped because the routine's current filters no longer take it, on any
    // look, a held one included; one that was claimed is offered, so it is seen.
    const dropped = previous.pending
      .map((event) => event.id)
      .filter((id) => window.has(id) && !waiting.has(id) && !seen.has(id));
    const left = (checkpoint.phase === "watching" ? leftOut.length : 0) + dropped.length;
    if (left > 0)
      this.#eventSourceNotRun.set(
        automationId,
        (this.#eventSourceNotRun.get(automationId) ?? 0) + left,
      );
    this.#noteUnstarted(automationId, checkpoint.observedAt, "rules", [
      ...(lookJudgedEveryEvent(checkpoint, previous) ? leftOut : []),
      ...dropped,
    ]);
  }

  /** The newest events the routine saw that started no run, oldest first. */
  getUnstartedEvents(automationId: AutomationId): ReadonlyArray<AutomationUnstartedEvent> {
    return this.#unstartedEvents.get(automationId) ?? [];
  }

  #noteUnstarted(
    automationId: AutomationId,
    at: UtcTimestamp,
    why: AutomationUnstartedEvent["why"],
    ids: ReadonlyArray<string>,
  ): void {
    if (ids.length === 0) return;
    const held = this.getUnstartedEvents(automationId);
    const known = new Set(held.map((event) => event.id));
    // An event already noted keeps its reason, unless this look judged it again.
    const added = [...new Set(ids)].filter((id) => why === "rules" || !known.has(id));
    const again = new Set(added);
    this.#unstartedEvents.set(
      automationId,
      [
        ...held.filter((event) => !again.has(event.id)),
        ...added.map((id) => ({ id, at, why })),
      ].slice(-MAX_UNSTARTED_EVENTS),
    );
  }

  /** The rules that left these events out are gone, so they can no longer say why. */
  #forgetUnstartedReasons(automationId: AutomationId): void {
    const held = this.#unstartedEvents.get(automationId);
    if (held === undefined) return;
    this.#unstartedEvents.set(
      automationId,
      held.map((event) => (event.why === "rules" ? { ...event, why: "other" } : event)),
    );
  }

  getEventSource(automationId: AutomationId): AutomationEventSourceCheckpoint | undefined {
    return this.#eventSources.get(automationId);
  }

  getFinishWait(automationId: AutomationId): AutomationFinishWaitRecord | undefined {
    return this.#finishWaits.get(automationId);
  }

  /** All definitions that currently hold an `armed` finish wait (own trigger or attached). */
  listArmedFinishWaits(): ReadonlyArray<{
    readonly definition: AutomationDefinition;
    readonly wait: AutomationFinishWaitRecord;
  }> {
    const armed: Array<{
      readonly definition: AutomationDefinition;
      readonly wait: AutomationFinishWaitRecord;
    }> = [];
    for (const [automationId, wait] of this.#finishWaits.entries()) {
      if (wait.state !== "armed") continue;
      const definition = this.#definitions.get(automationId);
      if (definition === undefined || definition.lifecycle !== "enabled") continue;
      armed.push({ definition, wait });
    }
    return armed;
  }

  /** Active armed wait counts for host-wide (32) and per-thread (8) arming bounds. */
  countActiveFinishWaits(originThreadId?: string): {
    readonly host: number;
    readonly thread: number;
  } {
    let host = 0;
    let thread = 0;
    for (const entry of this.listArmedFinishWaits()) {
      host += 1;
      if (
        originThreadId !== undefined &&
        entry.definition.originThreadId !== undefined &&
        String(entry.definition.originThreadId) === originThreadId
      ) {
        thread += 1;
      }
    }
    return { host, thread };
  }

  getDefinition(automationId: AutomationId): AutomationDefinition | undefined {
    return this.#definitions.get(automationId);
  }

  getThreadDefinition(automationId: AutomationId): AutomationThreadDefinition | undefined {
    const definition = this.getDefinition(automationId);
    return definition?.targetPolicy === "workflow-run" ? undefined : definition;
  }

  /** Every projected definition, for scheduler passes over the whole host. */
  listDefinitions(): ReadonlyArray<AutomationDefinition> {
    return [...this.#definitions.values()];
  }

  getRun(runId: AutomationRunId): AutomationRun | undefined {
    return this.#runs.get(runId);
  }

  getThreadRun(runId: AutomationRunId): AutomationThreadRun | undefined {
    const run = this.getRun(runId);
    return run !== undefined && isAutomationThreadRun(run) ? run : undefined;
  }

  /**
   * The newest run that started this thread, if any. A run no longer in the
   * capped history is not found, which callers treat as no routine behind the
   * thread.
   */
  runForThread(
    threadId: string,
    matches?: (run: AutomationThreadRun) => boolean,
  ): AutomationThreadRun | undefined {
    let found: AutomationThreadRun | undefined;
    for (const run of this.#runs.values()) {
      if (
        !isAutomationThreadRun(run) ||
        run.threadId === undefined ||
        String(run.threadId) !== threadId ||
        matches?.(run) === false
      )
        continue;
      if (found === undefined || run.createdAt > found.createdAt) found = run;
    }
    return found;
  }

  /** Every run the capped history holds that started a turn in this thread. */
  runsForThread(threadId: string): ReadonlyArray<AutomationThreadRun> {
    return [...this.#runs.values()].filter(
      (run): run is AutomationThreadRun =>
        isAutomationThreadRun(run) &&
        run.threadId !== undefined &&
        String(run.threadId) === threadId,
    );
  }

  /** True when a claim or skip receipt already consumed the occurrence. */
  isOccurrenceConsumed(
    automationId: AutomationId,
    occurrenceKey: AutomationOccurrenceKeyText,
  ): boolean {
    return this.#consumedOccurrences.get(automationId)?.has(occurrenceKey) ?? false;
  }

  /** Newest run for the Automation, regardless of lifecycle. */
  latestRun(automationId: AutomationId): AutomationRun | undefined {
    return this.#runsNewestFirst(automationId)[0];
  }

  /** Newest run still occupying the Automation's single active slot. */
  activeRun(automationId: AutomationId): AutomationRun | undefined {
    return this.#runsNewestFirst(automationId).find((run) =>
      isAutomationRunLifecycleActive(run.lifecycle),
    );
  }

  listSummaries(input: ListAutomationSummariesInput): AutomationSummaryPage {
    const limit = clampLimit(input.limit, MAX_AUTOMATION_QUERY_LIMIT);
    const search = input.search?.toLowerCase();
    const includeThreadFinished = input.includeThreadFinished ?? true;
    const matches = [...this.#definitions.values()]
      .filter((definition) => {
        if (definition.targetPolicy === "workflow-run") return false;
        if (String(definition.hostId) !== String(input.hostId)) return false;
        if (!includeThreadFinished && definition.trigger.kind === "thread-finished") return false;
        if (input.mode !== "all" && definition.mode !== input.mode) return false;
        if (
          input.projectId !== undefined &&
          String(definition.projectId) !== String(input.projectId)
        ) {
          return false;
        }
        if (search !== undefined && !definition.displayName.toLowerCase().includes(search)) {
          return false;
        }
        return true;
      })
      .sort(byNewestFirst((definition) => cursorKey(definition.updatedAt, definition.id)));
    const page = paginate(
      matches,
      (definition) => cursorKey(definition.updatedAt, definition.id),
      limit,
      input.cursor,
    );
    return {
      items: page.items.map((definition) => this.#summarize(definition, includeThreadFinished)),
      ...(page.nextCursor === undefined ? {} : { nextCursor: page.nextCursor }),
    };
  }

  /**
   * Counts over every definition the caller may see, not one page, so a list
   * header stays true while the list pages. Applies the same host, mode,
   * Project and accessibility filters as the list route's items.
   */
  totals(input: AutomationTotalsInput): AutomationTotals {
    let automations = 0;
    let enabled = 0;
    let runs = 0;
    let succeeded = 0;
    let ended = 0;
    const includeThreadFinished = input.includeThreadFinished ?? true;
    for (const definition of this.#definitions.values()) {
      if (definition.targetPolicy === "workflow-run") continue;
      if (String(definition.hostId) !== String(input.hostId)) continue;
      if (!includeThreadFinished && definition.trigger.kind === "thread-finished") continue;
      if (input.mode !== "all" && definition.mode !== input.mode) continue;
      if (
        input.projectId !== undefined &&
        String(definition.projectId) !== String(input.projectId)
      ) {
        continue;
      }
      if (input.accessible.get(String(definition.projectId)) !== definition.mode) continue;
      automations += 1;
      if (definition.lifecycle === "enabled") enabled += 1;
      for (const run of this.#runsNewestFirst(definition.id)) {
        if (run.createdAt < input.since) continue;
        runs += 1;
        if (run.lifecycle === "completed") succeeded += 1;
        if (!automationRunIsActive(run.lifecycle)) ended += 1;
      }
    }
    return { automations, enabled, runs, succeeded, ended };
  }

  listRuns(input: ListAutomationRunsInput): AutomationRunPage {
    const limit = clampLimit(input.limit, MAX_AUTOMATION_HISTORY_ENTRIES);
    const includeThreadFinished = input.includeThreadFinished ?? true;
    const allRuns = this.#runsNewestFirst(input.automationId);
    const visibleRuns = includeThreadFinished
      ? allRuns
      : allRuns.filter((run) => run.occurrence.kind !== "thread-finished");
    const page = paginate(
      visibleRuns,
      (run) => cursorKey(run.createdAt, run.id),
      limit,
      input.cursor,
    );
    return {
      runs: page.items,
      ...(page.nextCursor === undefined ? {} : { nextCursor: page.nextCursor }),
    };
  }

  workflowBindingSummary(automationId: AutomationId): AutomationSummary | undefined {
    const definition = this.getDefinition(automationId);
    return definition?.targetPolicy === "workflow-run" ? this.#summarize(definition) : undefined;
  }

  #summarize(definition: AutomationDefinition, includeThreadFinished = true): AutomationSummary {
    const latest = this.latestRun(definition.id);
    const latestEventRun = this.#runsNewestFirst(definition.id).find(
      (run) =>
        run.occurrence.kind === "integration-event" ||
        (run.occurrence.kind === "manual" && run.occurrence.eventSource !== undefined),
    );
    const eventReceipt =
      latestEventRun?.occurrence.kind === "integration-event"
        ? latestEventRun.occurrence.source
        : latestEventRun?.occurrence.kind === "manual"
          ? latestEventRun.occurrence.eventSource
          : undefined;
    const source = this.#fileSources.get(definition.id);
    const eventSource = this.#eventSources.get(definition.id);
    const finishWait = includeThreadFinished ? this.#finishWaits.get(definition.id) : undefined;
    return {
      ...(finishWait === undefined ? {} : { finishWait }),
      ...(latestEventRun === undefined || eventReceipt === undefined
        ? {}
        : {
            latestEventRun: {
              // A webhook delivery's data, up to 120,000 characters, stays
              // with the run; another source's small data is what Home reads
              // to find the routine already at work on a failing branch.
              event:
                eventReceipt.event.data.length > SUMMARY_EVENT_DATA_MAX ||
                (definition.trigger.kind === "integration-event" &&
                  definition.trigger.integrationId === AUTOMATION_WEBHOOK_INTEGRATION_ID)
                  ? { ...eventReceipt.event, data: "" }
                  : eventReceipt.event,
              runId: latestEventRun.id,
              lifecycle: latestEventRun.lifecycle,
            },
          }),
      ...(definition.trigger.kind !== "integration-event" || eventSource === undefined
        ? {}
        : { eventSource: checkpointWithoutPendingData(eventSource) }),
      id: definition.id,
      displayName: definition.displayName,
      hostId: definition.hostId,
      mode: definition.mode,
      projectId: definition.projectId,
      lifecycle: definition.lifecycle,
      trigger: definition.trigger,
      ...(definition.blockedReason === undefined
        ? {}
        : { blockedReason: definition.blockedReason }),
      definitionRevision: definition.definitionRevision,
      nextDueAt: definition.nextDueAt,
      ...(definition.trigger.kind !== "file-arrival"
        ? {}
        : {
            fileSource: {
              phase: definition.lifecycle === "enabled" ? (source?.phase ?? "arming") : "paused",
              ...(source?.reason === undefined ? {} : { reason: source.reason }),
              observationRevision: source?.observationRevision ?? 0,
              remainingStarts: Math.max(
                0,
                definition.trigger.automaticStartLimit - (source?.automaticStarts ?? 0),
              ),
              ...(source === undefined ? {} : { observedAt: source.observedAt }),
              coverageGap: source?.coverageGap ?? false,
              ...(source === undefined
                ? {}
                : {
                    sourceIdentity: source.sourceIdentity,
                    reviewDigest: source.held?.digest ?? source.baselineDigest,
                  }),
              heldFiles: source?.held?.files ?? [],
              ...(source === undefined
                ? {}
                : {
                    activityWindowRuns: source.activityWindow.length,
                    activityWindowLimit: automationFileActivityWindowLimit(source),
                  }),
              // An edit behind a full history waits for its review with nothing held yet.
              ...(source?.held === undefined && source?.busyChangeObserved !== true
                ? {}
                : { heldDigest: source.held?.digest ?? source.baselineDigest }),
            },
          }),
      ...(latest === undefined ? {} : { latestRunLifecycle: latest.lifecycle }),
      recentRuns: this.#runsNewestFirst(definition.id)
        .slice(0, 7)
        .reverse()
        .map((run) => ({ lifecycle: run.lifecycle, at: run.createdAt })),
      ...(definition.originThreadId === undefined
        ? {}
        : { originThreadId: definition.originThreadId }),
      targetPolicy: definition.targetPolicy,
      version: definition.version,
      updatedAt: definition.updatedAt,
    } as AutomationSummary;
  }

  #upsertDefinition(definition: AutomationDefinition): void {
    const existing = this.#definitions.get(definition.id);
    if (existing !== undefined && existing.version >= definition.version) return;
    this.#definitions.set(definition.id, definition);
    const source = this.#fileSources.get(definition.id);
    if (
      existing !== undefined &&
      source !== undefined &&
      existing.definitionRevision !== definition.definitionRevision
    )
      this.#fileSources.set(definition.id, {
        ...source,
        phase: "needs-rearm",
        reason: "definition-changed",
      });
  }

  #applyFileSourceObserved(event: EventEnvelope): void {
    const payload = decodeFileSourceObserved(event.payload);
    const definition = this.#definitions.get(payload.automationId);
    if (definition === undefined || definition.version >= event.aggregateVersion) return;
    const previous = this.#fileSources.get(payload.automationId);
    validateFileSourceFrame(payload.checkpoint, event);
    if (
      definition.trigger.kind !== "file-arrival" ||
      definition.definitionRevision !== payload.definitionRevision ||
      (previous !== undefined &&
        (payload.checkpoint.observationRevision !== previous.observationRevision + 1 ||
          payload.checkpoint.armGeneration < previous.armGeneration ||
          payload.checkpoint.armGeneration > previous.armGeneration + 1 ||
          (payload.checkpoint.armGeneration === previous.armGeneration &&
            (payload.checkpoint.sourceIdentity !== previous.sourceIdentity ||
              payload.checkpoint.automaticStarts < previous.automaticStarts ||
              payload.checkpoint.automaticStarts > previous.automaticStarts + 1))))
    ) {
      throw invalidAutomationFrame(event);
    }
    // An older host's journal calls a folder unavailable that still owes its baseline.
    this.#fileSources.set(
      payload.automationId,
      automationFileSourceAfterLook(previous, payload.checkpoint),
    );
    this.#definitions.set(payload.automationId, {
      ...definition,
      version: event.aggregateVersion,
      updatedAt: payload.recordedAt,
    });
  }

  /**
   * A raise keeps every run the window holds and only moves its limit; a
   * clear empties it. Neither touches the baseline, the arm generation or the
   * automatic-start budget, so the frame must extend the previous checkpoint.
   */
  #applyFileSourceWindowChanged(event: EventEnvelope): void {
    const payload = decodeFileSourceWindowChanged(event.payload);
    const definition = this.#definitions.get(payload.automationId);
    if (definition === undefined || definition.version >= event.aggregateVersion) return;
    const previous = this.#fileSources.get(payload.automationId);
    validateFileSourceFrame(payload.checkpoint, event);
    const next = payload.checkpoint;
    if (
      previous === undefined ||
      definition.trigger.kind !== "file-arrival" ||
      definition.definitionRevision !== payload.definitionRevision ||
      next.observationRevision !== previous.observationRevision + 1 ||
      next.armGeneration !== previous.armGeneration ||
      next.sourceIdentity !== previous.sourceIdentity ||
      next.automaticStarts !== previous.automaticStarts ||
      next.baselineDigest !== previous.baselineDigest ||
      (payload.change === "raised" &&
        (automationFileActivityWindowLimit(next) < automationFileActivityWindowLimit(previous) ||
          next.activityWindow.join() !== previous.activityWindow.join()))
    )
      throw invalidAutomationFrame(event);
    this.#fileSources.set(payload.automationId, next);
    this.#definitions.set(payload.automationId, {
      ...definition,
      version: event.aggregateVersion,
      updatedAt: payload.recordedAt,
    });
  }

  #applyDefinitionExhausted(event: EventEnvelope): void {
    const payload = decodeDefinitionExhausted(event.payload);
    const existing = this.#definitions.get(payload.automationId);
    if (existing === undefined || existing.version >= payload.version) return;
    const { nextDueResolution: _resolution, ...rest } = existing;
    this.#definitions.set(payload.automationId, {
      ...rest,
      lifecycle: "exhausted",
      nextDueAt: null,
      version: payload.version,
      updatedAt: event.occurredAt as UtcTimestamp,
    } as AutomationDefinition);
  }

  #applyOccurrenceClaimed(event: EventEnvelope): void {
    const payload = decodeOccurrenceClaimed(event.payload);
    this.#markConsumed(payload.automationId, payload.occurrenceKey);
    this.#consumeScheduledOccurrence(
      payload.automationId,
      payload.occurrence.kind === "scheduled" ? payload.occurrence : undefined,
      event,
    );
    if (payload.occurrence.kind === "file-arrival") {
      const source = this.#fileSources.get(payload.automationId);
      if (source !== undefined && !source.activityWindow.includes(payload.runId))
        this.#fileSources.set(
          payload.automationId,
          source.activityWindow.length >= automationFileActivityWindowLimit(source)
            ? automationFileSourceAtFullHistory(source)
            : { ...source, activityWindow: [...source.activityWindow, payload.runId] },
        );
    }
  }

  #applyOccurrenceSkipped(event: EventEnvelope): void {
    const payload = decodeOccurrenceSkipped(event.payload);
    this.#markConsumed(payload.automationId, payload.occurrenceKey);
    this.#consumeScheduledOccurrence(payload.automationId, payload.occurrence, event);
  }

  /**
   * Advance the durable due ledger past one consumed scheduled occurrence.
   * A once trigger keeps its configured instant until exhaustion clears it,
   * and an occurrence from a superseded definition revision never mutates the
   * newer revision's schedule; both still advance the aggregate version so the
   * projection stays aligned with the journal head.
   */
  #consumeScheduledOccurrence(
    automationId: AutomationId,
    occurrence: AutomationScheduledOccurrence | undefined,
    event: EventEnvelope,
  ): void {
    const existing = this.#definitions.get(automationId);
    if (existing === undefined || existing.version >= event.aggregateVersion) return;
    const advance =
      occurrence !== undefined &&
      occurrence.definitionRevision === existing.definitionRevision &&
      existing.lifecycle === "enabled" &&
      existing.trigger.kind !== "once"
        ? nextDueStateAfter(existing.trigger, occurrence.scheduledAt)
        : undefined;
    const { nextDueResolution: _resolution, ...rest } = existing;
    this.#definitions.set(automationId, {
      ...rest,
      ...(advance === undefined
        ? existing.nextDueResolution === undefined
          ? {}
          : { nextDueResolution: existing.nextDueResolution }
        : advance),
      version: event.aggregateVersion,
      updatedAt: event.occurredAt as UtcTimestamp,
    } as AutomationDefinition);
  }

  #applyBlocked(event: EventEnvelope): void {
    const payload = decodeBlocked(event.payload);
    const existing = this.#definitions.get(payload.automationId);
    if (existing === undefined || existing.version >= event.aggregateVersion) return;
    const { nextDueResolution: _resolution, blockedRunId: _blockedRun, ...rest } = existing;
    const source = this.#fileSources.get(payload.automationId);
    if (source !== undefined)
      this.#fileSources.set(payload.automationId, automationFileSourceAtPause(source));
    this.#definitions.set(payload.automationId, {
      ...rest,
      lifecycle: "paused",
      blockedReason: payload.reason,
      ...(payload.runId === undefined ? {} : { blockedRunId: payload.runId }),
      nextDueAt: null,
      version: event.aggregateVersion,
      updatedAt: event.occurredAt as UtcTimestamp,
    } as AutomationDefinition);
  }

  #markConsumed(automationId: AutomationId, occurrenceKey: AutomationOccurrenceKeyText): void {
    const keys = this.#consumedOccurrences.get(automationId) ?? new Set();
    keys.add(occurrenceKey);
    while (keys.size > MAX_CONSUMED_OCCURRENCE_KEYS) {
      const oldest = keys.values().next().value;
      if (oldest === undefined) break;
      keys.delete(oldest);
    }
    this.#consumedOccurrences.set(automationId, keys);
  }

  #applyRunCreated(run: AutomationRun): void {
    const existing = this.#runs.get(run.id);
    if (existing !== undefined && existing.version >= run.version) return;
    this.#indexRun(run);
    const source = this.#fileSources.get(run.automationId);
    if (
      source !== undefined &&
      run.definitionSnapshot.trigger.kind === "file-arrival" &&
      !source.activityWindow.includes(run.id)
    ) {
      this.#fileSources.set(
        run.automationId,
        source.activityWindow.length >= automationFileActivityWindowLimit(source)
          ? automationFileSourceAtFullHistory(source)
          : { ...source, activityWindow: [...source.activityWindow, run.id] },
      );
    }
  }

  #applyRunStatusChanged(event: EventEnvelope): void {
    const payload = decodeRunStatusChanged(event.payload);
    const existing = this.#runs.get(payload.runId);
    if (existing === undefined || existing.version >= payload.version) return;
    const { failure: _failure, runtimeLaunchClaim, ...rest } = existing;
    const next = {
      ...rest,
      // A launch that sent nothing goes back to before it began, so the next
      // offer checks the run's thread again.
      ...(runtimeLaunchClaim === undefined || payload.lifecycle === "recovering-dispatch"
        ? {}
        : { runtimeLaunchClaim }),
      lifecycle: payload.lifecycle,
      ...(payload.failure === undefined ? {} : { failure: payload.failure }),
      version: payload.version,
      updatedAt: payload.updatedAt,
    };
    if (isAutomationThreadRun(existing)) {
      if (payload.workflowHandoff !== undefined) throw invalidAutomationFrame(event);
      this.#indexRun(next as AutomationRun);
      return;
    }
    if (
      !isAutomationRunLifecycleActive(existing.lifecycle) ||
      payload.automationId !== existing.automationId ||
      payload.previousLifecycle !== existing.lifecycle ||
      payload.version !== event.aggregateVersion ||
      payload.version !== existing.version + 1
    ) {
      throw invalidAutomationFrame(event);
    }
    try {
      this.#indexRun(
        decodeAutomationRun({
          ...next,
          ...(payload.workflowHandoff === undefined
            ? {}
            : { workflowHandoff: payload.workflowHandoff }),
        }),
      );
    } catch {
      throw invalidAutomationFrame(event);
    }
  }

  #applyRunCancellationTombstone(event: EventEnvelope): void {
    const payload = decodeDispatchCancelled(event.payload);
    const existing = this.#runs.get(payload.runId);
    if (existing === undefined || existing.version >= event.aggregateVersion) return;
    if (!isAutomationThreadRun(existing) && !isAutomationRunLifecycleActive(existing.lifecycle))
      throw invalidAutomationFrame(event);
    // The paired terminal status frame lands in the same committed append;
    // this intermediate state only records the receipt and version.
    this.#indexRun({
      ...existing,
      cancellationTombstone: payload.tombstone,
      version: event.aggregateVersion,
      updatedAt: event.occurredAt as UtcTimestamp,
    } as AutomationRun);
  }

  #applyDispatchIntentRecorded(event: EventEnvelope): void {
    const payload = decodeDispatchIntentRecorded(event.payload);
    const existing = this.#runs.get(payload.runId);
    if (existing === undefined || existing.version >= event.aggregateVersion) return;
    if (!isAutomationThreadRun(existing)) throw invalidAutomationFrame(event);
    this.#indexRun({
      ...existing,
      threadId: payload.intent.threadId,
      dispatchIntent: payload.intent,
      version: event.aggregateVersion,
      updatedAt: event.occurredAt as UtcTimestamp,
    } as AutomationRun);
  }

  #applyFirstTurnRuntimeClaimed(event: EventEnvelope): void {
    const payload = decodeFirstTurnRuntimeClaimed(event.payload);
    const existing = this.#runs.get(payload.runId);
    if (existing === undefined || existing.version >= event.aggregateVersion) return;
    if (!isAutomationThreadRun(existing)) throw invalidAutomationFrame(event);
    this.#indexRun({
      ...existing,
      runtimeLaunchClaim: payload.claim,
      version: event.aggregateVersion,
      updatedAt: event.occurredAt as UtcTimestamp,
    } as AutomationRun);
  }

  #applyFirstTurnAccepted(event: EventEnvelope): void {
    const payload = decodeFirstTurnAccepted(event.payload);
    const existing = this.#runs.get(payload.runId);
    if (existing === undefined || existing.version >= event.aggregateVersion) return;
    if (!isAutomationThreadRun(existing)) throw invalidAutomationFrame(event);
    this.#indexRun({
      ...existing,
      firstTurnAcceptance: payload.receipt,
      version: event.aggregateVersion,
      updatedAt: event.occurredAt as UtcTimestamp,
    } as AutomationRun);
  }

  #applyNotificationRefRecorded(event: EventEnvelope): void {
    const payload = decodeNotificationRefRecorded(event.payload);
    const existing = this.#runs.get(payload.runId);
    if (existing === undefined || existing.version >= payload.version) return;
    if (existing.notificationRefs.includes(payload.notificationRef)) {
      this.#indexRun({
        ...existing,
        version: payload.version,
        updatedAt: payload.recordedAt,
      } as AutomationRun);
      return;
    }
    const nextRefs = [...existing.notificationRefs, payload.notificationRef].slice(
      -MAX_AUTOMATION_NOTIFICATION_REFERENCES,
    );
    this.#indexRun({
      ...existing,
      notificationRefs: nextRefs,
      version: payload.version,
      updatedAt: payload.recordedAt,
    } as AutomationRun);
  }

  /**
   * The first reported result stands. A second frame for the same run (the
   * host refuses one, but a journal could still hold it) only advances the
   * version, so replay rebuilds the result a person first saw.
   */
  #applyRunResultReported(event: EventEnvelope): void {
    const payload = decodeRunResultReported(event.payload);
    const existing = this.#runs.get(payload.runId);
    if (existing === undefined || existing.version >= event.aggregateVersion) return;
    if (!isAutomationThreadRun(existing)) throw invalidAutomationFrame(event);
    this.#indexRun({
      ...existing,
      ...(existing.reportedResult === undefined ? { reportedResult: payload.result } : {}),
      version: event.aggregateVersion,
      updatedAt: event.occurredAt as UtcTimestamp,
    } as AutomationRun);
  }

  #indexRun(run: AutomationRun): void {
    this.#runs.set(run.id, run);
    const ids = this.#runsByAutomation.get(run.automationId) ?? new Set<AutomationRunId>();
    ids.add(run.id);
    this.#runsByAutomation.set(run.automationId, ids);
    this.#evictOverflow(run.automationId, ids);
  }

  /**
   * Cap retained history per Automation, dropping the oldest runs first. Scans
   * for the single oldest run instead of sorting the set: a rebuild evicts
   * once per applied frame, and sorting there took minutes on a long history.
   */
  #evictOverflow(automationId: AutomationId, ids: Set<AutomationRunId>): void {
    while (ids.size > MAX_AUTOMATION_HISTORY_ENTRIES) {
      let oldestId: AutomationRunId | undefined;
      let oldestKey = "";
      for (const id of ids) {
        const run = this.#runs.get(id);
        if (run === undefined) {
          ids.delete(id);
          continue;
        }
        const key = cursorKey(run.createdAt, run.id);
        if (oldestId === undefined || key < oldestKey) {
          oldestId = id;
          oldestKey = key;
        }
      }
      if (oldestId === undefined) return;
      ids.delete(oldestId);
      this.#runs.delete(oldestId);
    }
  }

  #runsNewestFirst(automationId: AutomationId): ReadonlyArray<AutomationRun> {
    const ids = this.#runsByAutomation.get(automationId);
    if (ids === undefined) return [];
    const runs: Array<AutomationRun> = [];
    for (const id of ids) {
      const run = this.#runs.get(id);
      if (run !== undefined) runs.push(run);
    }
    return runs.sort(byNewestFirst((run) => cursorKey(run.createdAt, run.id)));
  }
}

export interface HydrateAutomationProjectionInput {
  readonly store: Pick<AutomationEventStore, "replayEach">;
  readonly projection: AutomationProjection;
}

/**
 * Rebuild the in-memory Automation projection from the authoritative journal
 * at startup or reconnect, one journal batch at a time. Fails closed: a
 * malformed, misattributed, or undecodable frame, or history past the scan
 * cap, leaves the projection empty and reports `snapshot-required` instead of
 * trusting a partial stream. The caller must surface that state; an empty
 * projection alone looks like a host with no Automations.
 */
export function hydrateAutomationProjection(
  input: HydrateAutomationProjectionInput,
): "ok" | "snapshot-required" {
  input.projection.clear();
  try {
    const outcome = input.store.replayEach((envelope) => input.projection.applyEnvelope(envelope));
    if (outcome.status !== "ok") {
      input.projection.clear();
      return "snapshot-required";
    }
  } catch (error) {
    input.projection.clear();
    if (error instanceof ReplayEventInvalid) return "snapshot-required";
    throw error;
  }
  return "ok";
}

interface DueLedgerState {
  readonly nextDueAt: UtcTimestamp | null;
  readonly nextDueResolution?: AutomationWeeklyResolution;
}

/**
 * Recompute the recurring due ledger strictly after one consumed occurrence.
 * The consumed occurrence's own instant is the persisted evidence; the next
 * due value is rebuildable projection state. Fails soft: a policy rejection
 * (for example malformed timezone data) leaves the ledger unchanged instead
 * of quarantining the projection.
 */
function nextDueStateAfter(
  trigger: AutomationDefinition["trigger"],
  after: UtcTimestamp,
): DueLedgerState | undefined {
  if (
    trigger.kind === "file-arrival" ||
    trigger.kind === "integration-event" ||
    trigger.kind === "thread-finished"
  )
    return { nextDueAt: null };
  try {
    const nextDueAt = resolveNextAutomationOccurrence({ trigger, after });
    if (nextDueAt === undefined) return { nextDueAt: null };
    if (trigger.kind === "weekly-local") {
      return {
        nextDueAt,
        nextDueResolution: buildAutomationWeeklyResolution({ trigger, scheduledAt: nextDueAt }),
      };
    }
    return { nextDueAt };
  } catch {
    return undefined;
  }
}

/**
 * Opaque descending cursor position: an ISO-8601 UTC timestamp orders
 * lexicographically, and the stable id breaks same-instant ties
 * deterministically across rebuilds.
 */
function cursorKey(timestamp: UtcTimestamp, id: string): string {
  return `${timestamp}~${id}`;
}

function byNewestFirst<T>(key: (value: T) => string): (left: T, right: T) => number {
  return (left, right) => key(right).localeCompare(key(left));
}

function paginate<T>(
  ordered: ReadonlyArray<T>,
  key: (value: T) => string,
  limit: number,
  cursor: string | undefined,
): { readonly items: ReadonlyArray<T>; readonly nextCursor?: string } {
  const window = cursor === undefined ? ordered : ordered.filter((value) => key(value) < cursor);
  const items = window.slice(0, limit);
  const last = items[items.length - 1];
  if (window.length <= items.length || last === undefined) return { items };
  return { items, nextCursor: key(last) };
}

function clampLimit(limit: number, max: number): number {
  if (!Number.isSafeInteger(limit) || limit < 1) return 1;
  return Math.min(limit, max);
}

function invalidAutomationFrame(event: EventEnvelope): ReplayEventInvalid {
  return new ReplayEventInvalid({
    eventId: event.eventId,
    globalSequence: event.globalSequence,
    eventName: event.eventName,
    eventVersion: event.eventVersion,
    reason: "event-payload-invalid",
  });
}
function validateFileSourceFrame(
  checkpoint: AutomationFileSourceCheckpoint,
  event: EventEnvelope,
): void {
  try {
    validateAutomationFileCheckpoint(checkpoint);
  } catch {
    throw invalidAutomationFrame(event);
  }
}
