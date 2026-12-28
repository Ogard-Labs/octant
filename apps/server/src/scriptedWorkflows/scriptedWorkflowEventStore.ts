import {
  decodeEventActor,
  type EventActor,
  type EventEnvelope,
  type UtcTimestamp,
} from "@octant/contracts";
import {
  SCRIPTED_WORKFLOW_EVENT_NAMES,
  SCRIPTED_WORKFLOW_RECEIPT_AGGREGATE_TYPE,
  SCRIPTED_WORKFLOW_RUN_AGGREGATE_TYPE,
  SCRIPTED_WORKFLOW_RUN_EVENTS,
  SCRIPTED_WORKFLOW_THREAD_LINK_AGGREGATE_TYPE,
  ScriptedWorkflowDefinitionDisabled,
  ScriptedWorkflowTriggersChanged,
  ScriptedWorkflowDefinitionEnabled,
  ScriptedWorkflowReceiptRecorded,
  ScriptedWorkflowThreadLinkRecorded,
  ScriptedWorkflowTurnReleased,
  type ScriptedWorkflowReceiptRecorded as ReceiptPayload,
  type ScriptedWorkflowRunEvent,
  type ScriptedWorkflowThreadLinkRecorded as ThreadLinkPayload,
  decodeScriptedWorkflowAgentRequest,
  type ScriptedWorkflowAgentRequest,
} from "@octant/contracts/scripted-workflows";
import {
  readScriptedWorkflowThreadRef,
  type ScriptedWorkflowFoldedRun,
} from "@octant/domain/scripted-workflow-policy";
import { deterministicUuid } from "../deterministicUuid";
import type { EventRegistry } from "../persistence/eventRegistry";
import type { Journal } from "../persistence/journal";
import type { ScriptedWorkflowProjection } from "./scriptedWorkflowProjection";
import {
  redactScriptedWorkflowPayload,
  requireScriptedWorkflowPayloadWithoutSecrets,
} from "./scriptedWorkflowRedaction";

export function registerScriptedWorkflowEvents(registry: EventRegistry): EventRegistry {
  let next = registry
    .register(SCRIPTED_WORKFLOW_EVENT_NAMES.triggersChanged, 1, ScriptedWorkflowTriggersChanged)
    .register(SCRIPTED_WORKFLOW_EVENT_NAMES.definitionEnabled, 1, ScriptedWorkflowDefinitionEnabled)
    .register(
      SCRIPTED_WORKFLOW_EVENT_NAMES.definitionDisabled,
      1,
      ScriptedWorkflowDefinitionDisabled,
    )
    .register(
      SCRIPTED_WORKFLOW_EVENT_NAMES.threadLinkRecorded,
      1,
      ScriptedWorkflowThreadLinkRecorded,
    )
    .register(SCRIPTED_WORKFLOW_EVENT_NAMES.receiptRecorded, 1, ScriptedWorkflowReceiptRecorded)
    .register(SCRIPTED_WORKFLOW_EVENT_NAMES.turnReleased, 1, ScriptedWorkflowTurnReleased);
  for (const [eventName, schema] of Object.entries(SCRIPTED_WORKFLOW_RUN_EVENTS)) {
    next = next.register(eventName, 1, schema);
  }
  return next;
}

/** Engine events use the system actor; a person's command uses the person's own actor. */
export const SCRIPTED_WORKFLOW_SYSTEM_ACTOR: EventActor = decodeEventActor({
  kind: "system",
  actorId: "00000000-0000-4000-8000-000000000890",
});

/**
 * An event's id comes from the aggregate and version it lands at, so every
 * legal event (a second claim, a second pause) gets a new id, and a writer
 * that loses a race fails on the id or the version and decides again.
 */
export function scriptedWorkflowEventId(
  aggregateType: string,
  aggregateId: string,
  version: number,
): string {
  return deterministicUuid(`scripted-workflow-event:${aggregateType}:${aggregateId}:${version}`);
}

export function scriptedWorkflowReceiptId(scope: string, id: string): string {
  return deterministicUuid(`scripted-workflow-receipt:${scope}:${id}`);
}

export function scriptedWorkflowThreadLinkId(runId: string, seq: number, attempt: number): string {
  return deterministicUuid(`scripted-workflow-thread-link:${runId}:${seq}:${attempt}`);
}

/** The folder thread an agent attempt creates when its step names no thread to continue. */
export function scriptedWorkflowNewThreadId(runId: string, seq: number, attempt: number): string {
  return deterministicUuid(`scripted-workflow-thread:${runId}:${seq}:${attempt}`);
}

/**
 * The folder thread an agent attempt runs on: its link when one is recorded,
 * else the thread its ref continues, followed through the run's own steps,
 * else the thread it creates. It needs no link, so a run still knows the
 * step thread whose links a purge erased, and reads that purge's record.
 */
export function scriptedWorkflowAttemptThreadId(
  projection: Pick<ScriptedWorkflowProjection, "link" | "run">,
  runId: string,
  seq: number,
  attempt: number,
): string | undefined {
  let at = { runId, seq, attempt };
  // Each ref names an earlier step, so the walk ends within the run's steps.
  for (let hops = 0; hops <= MAX_ATTEMPT_THREAD_HOPS; hops += 1) {
    const link = projection.link(scriptedWorkflowThreadLinkId(at.runId, at.seq, at.attempt));
    if (link !== undefined) return link.workflowLinkedThreadId;
    const step = projection.run(at.runId)?.steps[at.seq - 1];
    if (step === undefined) return undefined;
    let request: ScriptedWorkflowAgentRequest;
    try {
      request = decodeScriptedWorkflowAgentRequest(step.request);
    } catch {
      return undefined;
    }
    if (request.thread === undefined) {
      return scriptedWorkflowNewThreadId(at.runId, at.seq, at.attempt);
    }
    const parts = readScriptedWorkflowThreadRef(request.thread);
    if (parts.seq === 0 || (parts.runId === at.runId && parts.seq >= at.seq)) return undefined;
    at = parts;
  }
  return undefined;
}

const MAX_ATTEMPT_THREAD_HOPS = 10_000;

const FULL_RUN_EVENT_NAME: Readonly<Record<ScriptedWorkflowRunEvent["name"], string>> = {
  "run-started": SCRIPTED_WORKFLOW_EVENT_NAMES.runStarted,
  "run-admitted": SCRIPTED_WORKFLOW_EVENT_NAMES.runAdmitted,
  "step-requested": SCRIPTED_WORKFLOW_EVENT_NAMES.stepRequested,
  "command-progress": SCRIPTED_WORKFLOW_EVENT_NAMES.commandProgress,
  "pull-request-wait-armed": SCRIPTED_WORKFLOW_EVENT_NAMES.pullRequestWaitArmed,
  "pull-request-wait-observed": SCRIPTED_WORKFLOW_EVENT_NAMES.pullRequestWaitObserved,
  "launch-claimed": SCRIPTED_WORKFLOW_EVENT_NAMES.launchClaimed,
  "launch-refused": SCRIPTED_WORKFLOW_EVENT_NAMES.launchRefused,
  "launch-accepted": SCRIPTED_WORKFLOW_EVENT_NAMES.launchAccepted,
  "launch-unsent": SCRIPTED_WORKFLOW_EVENT_NAMES.launchUnsent,
  "launch-uncertain": SCRIPTED_WORKFLOW_EVENT_NAMES.launchUncertain,
  "output-accepted": SCRIPTED_WORKFLOW_EVENT_NAMES.outputAccepted,
  "turn-ended": SCRIPTED_WORKFLOW_EVENT_NAMES.turnEnded,
  "step-settled": SCRIPTED_WORKFLOW_EVENT_NAMES.stepSettled,
  "outside-content": SCRIPTED_WORKFLOW_EVENT_NAMES.outsideContent,
  labelled: SCRIPTED_WORKFLOW_EVENT_NAMES.labelled,
  paused: SCRIPTED_WORKFLOW_EVENT_NAMES.paused,
  "continue-scheduled": SCRIPTED_WORKFLOW_EVENT_NAMES.continueScheduled,
  continued: SCRIPTED_WORKFLOW_EVENT_NAMES.continued,
  reauthorized: SCRIPTED_WORKFLOW_EVENT_NAMES.reauthorized,
  "attempt-authorized": SCRIPTED_WORKFLOW_EVENT_NAMES.attemptAuthorized,
  "cancel-requested": SCRIPTED_WORKFLOW_EVENT_NAMES.cancelRequested,
  "run-ended": SCRIPTED_WORKFLOW_EVENT_NAMES.runEnded,
};

/** A run event to append: its short name and payload without `runId`. */
export type ScriptedWorkflowRunEventDraft = {
  readonly [E in ScriptedWorkflowRunEvent as E["name"]]: {
    readonly name: E["name"];
    readonly payload: Omit<E["payload"], "runId">;
  };
}[ScriptedWorkflowRunEvent["name"]];

export interface ScriptedWorkflowEventStoreOptions {
  readonly journal: Pick<Journal, "append" | "transaction" | "replayAggregate">;
  readonly projection: ScriptedWorkflowProjection;
  readonly clock: () => string;
}

/**
 * Appends this module's events and reads them back from the projection. Every
 * append names the version it expects, so a writer that lost a race fails
 * with `DuplicateEventIdentity` or `ConcurrencyConflict` and reads again.
 */
export class ScriptedWorkflowEventStore {
  readonly #journal: Pick<Journal, "append" | "transaction" | "replayAggregate">;
  readonly #projection: ScriptedWorkflowProjection;
  readonly #clock: () => string;

  constructor(options: ScriptedWorkflowEventStoreOptions) {
    this.#journal = options.journal;
    this.#projection = options.projection;
    this.#clock = options.clock;
  }

  get projection(): ScriptedWorkflowProjection {
    return this.#projection;
  }

  now(): UtcTimestamp {
    return this.#clock() as UtcTimestamp;
  }

  transaction<A>(body: () => A): A {
    return this.#journal.transaction(body);
  }

  readRun(runId: string): ScriptedWorkflowFoldedRun | undefined {
    return this.#projection.run(runId);
  }

  /** Reads one aggregate again from the journal, after losing a race to another writer. */
  reload(aggregateType: string, aggregateId: string): void {
    const events: EventEnvelope[] = [];
    for (let afterVersion = 0; ;) {
      const batch = this.#journal.replayAggregate({
        aggregateType,
        aggregateId,
        afterVersion,
        limit: 1_000,
      });
      events.push(...batch);
      const last = batch.at(-1);
      if (batch.length < 1_000 || last === undefined) break;
      afterVersion = last.aggregateVersion;
    }
    this.#projection.reloadAggregate(aggregateType, aggregateId, events);
  }

  reloadRun(runId: string): void {
    this.reload(SCRIPTED_WORKFLOW_RUN_AGGREGATE_TYPE, runId);
  }

  /** Appends run events at the folded run's version. Returns the version of the last one. */
  appendRun(
    run: Pick<ScriptedWorkflowFoldedRun, "runId" | "version">,
    drafts: ReadonlyArray<ScriptedWorkflowRunEventDraft>,
    actor: EventActor = SCRIPTED_WORKFLOW_SYSTEM_ACTOR,
  ): number {
    return this.append(
      SCRIPTED_WORKFLOW_RUN_AGGREGATE_TYPE,
      run.runId,
      run.version,
      drafts.map((draft) => ({
        eventName: FULL_RUN_EVENT_NAME[draft.name],
        payload: { runId: run.runId, ...draft.payload },
      })),
      actor,
    );
  }

  appendThreadLink(linkId: string, payload: ThreadLinkPayload): void {
    this.append(SCRIPTED_WORKFLOW_THREAD_LINK_AGGREGATE_TYPE, linkId, 0, [
      { eventName: SCRIPTED_WORKFLOW_EVENT_NAMES.threadLinkRecorded, payload },
    ]);
  }

  appendReceipt(receiptId: string, payload: ReceiptPayload, actor: EventActor): void {
    this.append(
      SCRIPTED_WORKFLOW_RECEIPT_AGGREGATE_TYPE,
      receiptId,
      0,
      [{ eventName: SCRIPTED_WORKFLOW_EVENT_NAMES.receiptRecorded, payload }],
      actor,
    );
  }

  /**
   * The one way this module reaches the journal, so no workflow event is
   * appended with a string that was not redacted.
   */
  append(
    aggregateType: string,
    aggregateId: string,
    expectedVersion: number,
    events: ReadonlyArray<{ readonly eventName: string; readonly payload: unknown }>,
    actor: EventActor = SCRIPTED_WORKFLOW_SYSTEM_ACTOR,
  ): number {
    const occurredAt = this.#clock();
    const firstId = scriptedWorkflowEventId(aggregateType, aggregateId, expectedVersion + 1);
    this.#journal.append({
      aggregate: { aggregateType, aggregateId },
      expectedVersion,
      events: events.map((event, index) => ({
        eventId: scriptedWorkflowEventId(aggregateType, aggregateId, expectedVersion + index + 1),
        eventName: event.eventName,
        eventVersion: 1,
        correlationId: firstId,
        actor,
        occurredAt,
        payload:
          event.eventName === SCRIPTED_WORKFLOW_EVENT_NAMES.definitionEnabled ||
          event.eventName === SCRIPTED_WORKFLOW_EVENT_NAMES.triggersChanged
            ? requireScriptedWorkflowPayloadWithoutSecrets(event.payload)
            : redactScriptedWorkflowPayload(event.payload),
      })),
    });
    return expectedVersion + events.length;
  }
}
