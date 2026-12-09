import { randomUUID } from "node:crypto";
import {
  decodeEventActor,
  type EventActor,
  type EventEnvelope,
  type UtcTimestamp,
} from "@octant/contracts";
import {
  DEFAULT_PLAYBOOK_LIMITS,
  decodePlaybookDeleted,
  decodePlaybookLimitsSet,
  decodePlaybookRunSettled,
  decodePlaybookRunStarted,
  decodePlaybookRunStepChanged,
  decodePlaybookSaved,
  PLAYBOOK_EVENT_NAMES,
  PLAYBOOK_LIMITS_AGGREGATE_ID,
  PLAYBOOK_LIMITS_AGGREGATE_TYPE,
  PLAYBOOK_RUN_AGGREGATE_TYPE,
  PROJECT_PLAYBOOKS_AGGREGATE_TYPE,
  type Playbook,
  type PlaybookId,
  type PlaybookLimits,
  type PlaybookRun,
} from "@octant/contracts/playbook";
import {
  isPlaybookRunLive,
  reducePlaybookRun,
  type PlaybookRunEvent,
} from "@octant/domain/playbook-policy";
import type { Journal } from "../persistence/journal";
import { ConcurrencyConflict } from "../persistence/journalErrors";

/**
 * A write from the coordinator's tool, a helper's output or the host's own
 * clock authenticates a turn rather than a journal principal, so it is
 * attributed to the playbook service itself. The person's route names the
 * window's person or the paired device that sent the command.
 */
const PLAYBOOK_SERVICE_ACTOR: EventActor = decodeEventActor({
  kind: "system",
  actorId: "00000000-0000-4000-8000-000000000880",
});

const REPLAY_BATCH_SIZE = 1_000;

type JournalPort = Pick<Journal, "append" | "replayAggregateType">;

export type PlaybookStoreWrite =
  | { readonly status: "stored" }
  | { readonly status: "conflict" | "failed"; readonly message: string };

export type PlaybookChange =
  | { readonly kind: "saved"; readonly playbook: Playbook }
  | { readonly kind: "deleted"; readonly playbookId: PlaybookId };

interface ProjectPlaybooks {
  readonly version: number;
  readonly byId: ReadonlyMap<string, Playbook>;
}

export interface PlaybookLimitsState {
  readonly limits: PlaybookLimits;
  /** The journal version a write must name; 0 until the person first sets them. */
  readonly version: number;
}

interface RunRecord {
  readonly version: number;
  readonly run: PlaybookRun;
}

/**
 * Durable playbooks and runs, backed by the event journal. Construction
 * replays both aggregate types, so a restarted host reads the same playbooks
 * and runs. The served view advances only after the journal commits, so a
 * failed write never shows a change that was not stored.
 */
export class JournalPlaybookStore {
  readonly #journal: JournalPort;
  readonly #uuid: () => string;
  readonly #projects = new Map<string, ProjectPlaybooks>();
  readonly #runs = new Map<string, RunRecord>();
  #limits: PlaybookLimitsState = { limits: DEFAULT_PLAYBOOK_LIMITS, version: 0 };

  constructor(options: { readonly journal: JournalPort; readonly uuid?: () => string }) {
    this.#journal = options.journal;
    this.#uuid = options.uuid ?? randomUUID;
    this.#rebuild();
  }

  playbooks(projectId: string): ReadonlyArray<Playbook> {
    return [...(this.#projects.get(projectId)?.byId.values() ?? [])];
  }

  run(playbookRunId: string): PlaybookRun | undefined {
    return this.#runs.get(playbookRunId)?.run;
  }

  limits(): PlaybookLimitsState {
    return this.#limits;
  }

  writeLimits(
    limits: PlaybookLimits,
    at: UtcTimestamp,
    expectedVersion: number,
    actor: EventActor,
  ): PlaybookStoreWrite {
    const written = this.#append(
      PLAYBOOK_LIMITS_AGGREGATE_TYPE,
      PLAYBOOK_LIMITS_AGGREGATE_ID,
      expectedVersion,
      [{ eventName: PLAYBOOK_EVENT_NAMES.limitsSet, payload: { limits, at }, occurredAt: at }],
      actor,
    );
    if (written.status === "stored") this.#limits = { limits, version: expectedVersion + 1 };
    return written;
  }

  runsOfThread(threadId: string): ReadonlyArray<PlaybookRun> {
    return [...this.#runs.values()]
      .map((record) => record.run)
      .filter((run) => run.threadId === threadId);
  }

  liveRuns(): ReadonlyArray<PlaybookRun> {
    return [...this.#runs.values()].map((record) => record.run).filter(isPlaybookRunLive);
  }

  /** Drops what a thread purge erased from the journal, so the served view matches it. */
  forgetThread(threadId: string): void {
    for (const [id, record] of this.#runs) {
      if (record.run.threadId === threadId) this.#runs.delete(id);
    }
  }

  forgetProject(projectId: string): void {
    this.#projects.delete(projectId);
  }

  writePlaybook(
    projectId: string,
    change: PlaybookChange,
    at: UtcTimestamp,
    actor: EventActor = PLAYBOOK_SERVICE_ACTOR,
  ): PlaybookStoreWrite {
    const current = this.#projects.get(projectId) ?? { version: 0, byId: new Map() };
    const event =
      change.kind === "saved"
        ? { eventName: PLAYBOOK_EVENT_NAMES.saved, payload: { playbook: change.playbook } }
        : { eventName: PLAYBOOK_EVENT_NAMES.deleted, payload: { playbookId: change.playbookId } };
    const written = this.#append(
      PROJECT_PLAYBOOKS_AGGREGATE_TYPE,
      projectId,
      current.version,
      [{ ...event, occurredAt: at }],
      actor,
    );
    if (written.status !== "stored") return written;
    this.#applyPlaybook(projectId, current.version + 1, change);
    return written;
  }

  writeRun(
    playbookRunId: string,
    events: ReadonlyArray<PlaybookRunEvent>,
    actor: EventActor = PLAYBOOK_SERVICE_ACTOR,
  ): PlaybookStoreWrite {
    const current = this.#runs.get(playbookRunId);
    const version = current?.version ?? 0;
    const written = this.#append(
      PLAYBOOK_RUN_AGGREGATE_TYPE,
      playbookRunId,
      version,
      events.map((event) => ({
        eventName: runEventName(event),
        payload: event.payload,
        occurredAt: runEventTime(event),
      })),
      actor,
    );
    if (written.status !== "stored") return written;
    let run = current?.run;
    for (const event of events) run = reducePlaybookRun(run, event);
    if (run !== undefined) {
      this.#runs.set(playbookRunId, { version: version + events.length, run });
    }
    return written;
  }

  #append(
    aggregateType: string,
    aggregateId: string,
    expectedVersion: number,
    events: ReadonlyArray<{
      readonly eventName: string;
      readonly payload: unknown;
      readonly occurredAt: string;
    }>,
    actor: EventActor,
  ): PlaybookStoreWrite {
    const correlationId = this.#uuid();
    try {
      this.#journal.append({
        aggregate: { aggregateType, aggregateId },
        expectedVersion,
        events: events.map((event) => ({
          eventId: this.#uuid(),
          eventName: event.eventName,
          eventVersion: 1,
          correlationId,
          actor,
          occurredAt: event.occurredAt,
          payload: event.payload,
        })),
      });
    } catch (error) {
      if (error instanceof ConcurrencyConflict) {
        return { status: "conflict", message: "The playbook changed meanwhile; read it again." };
      }
      return { status: "failed", message: "The playbook change could not be saved." };
    }
    return { status: "stored" };
  }

  #rebuild(): void {
    this.#replay(PLAYBOOK_LIMITS_AGGREGATE_TYPE, (envelope) => {
      if (envelope.eventName !== PLAYBOOK_EVENT_NAMES.limitsSet) return;
      const { limits } = decodePlaybookLimitsSet(envelope.payload);
      this.#limits = { limits, version: envelope.aggregateVersion };
    });
    this.#replay(PROJECT_PLAYBOOKS_AGGREGATE_TYPE, (envelope) => {
      const projectId = String(envelope.aggregateId);
      if (envelope.eventName === PLAYBOOK_EVENT_NAMES.saved) {
        const { playbook } = decodePlaybookSaved(envelope.payload);
        this.#applyPlaybook(projectId, envelope.aggregateVersion, { kind: "saved", playbook });
      } else if (envelope.eventName === PLAYBOOK_EVENT_NAMES.deleted) {
        const { playbookId } = decodePlaybookDeleted(envelope.payload);
        this.#applyPlaybook(projectId, envelope.aggregateVersion, { kind: "deleted", playbookId });
      }
    });
    this.#replay(PLAYBOOK_RUN_AGGREGATE_TYPE, (envelope) => {
      const event = decodeRunEvent(envelope);
      if (event === undefined) return;
      const id = String(envelope.aggregateId);
      const current = this.#runs.get(id);
      // Replaying a version the view already holds changes nothing.
      if (current !== undefined && envelope.aggregateVersion <= current.version) return;
      const run = reducePlaybookRun(current?.run, event);
      if (run !== undefined) this.#runs.set(id, { version: envelope.aggregateVersion, run });
    });
  }

  #replay(aggregateType: string, apply: (envelope: EventEnvelope) => void): void {
    let afterSequence = 0;
    for (;;) {
      const batch = this.#journal.replayAggregateType({
        aggregateType,
        afterSequence,
        limit: REPLAY_BATCH_SIZE,
      });
      for (const envelope of batch) {
        afterSequence = envelope.globalSequence;
        apply(envelope);
      }
      if (batch.length < REPLAY_BATCH_SIZE) return;
    }
  }

  #applyPlaybook(projectId: string, version: number, change: PlaybookChange): void {
    const current = this.#projects.get(projectId);
    if (current !== undefined && version <= current.version) return;
    const byId = new Map(current?.byId ?? []);
    if (change.kind === "saved") byId.set(change.playbook.id, change.playbook);
    else byId.delete(change.playbookId);
    this.#projects.set(projectId, { version, byId });
  }
}

function runEventName(event: PlaybookRunEvent): string {
  switch (event.name) {
    case "run-started":
      return PLAYBOOK_EVENT_NAMES.runStarted;
    case "run-step-changed":
      return PLAYBOOK_EVENT_NAMES.runStepChanged;
    case "run-settled":
      return PLAYBOOK_EVENT_NAMES.runSettled;
  }
}

function runEventTime(event: PlaybookRunEvent): string {
  return event.name === "run-started" ? event.payload.startedAt : event.payload.at;
}

function decodeRunEvent(envelope: EventEnvelope): PlaybookRunEvent | undefined {
  switch (envelope.eventName) {
    case PLAYBOOK_EVENT_NAMES.runStarted:
      return { name: "run-started", payload: decodePlaybookRunStarted(envelope.payload) };
    case PLAYBOOK_EVENT_NAMES.runStepChanged:
      return { name: "run-step-changed", payload: decodePlaybookRunStepChanged(envelope.payload) };
    case PLAYBOOK_EVENT_NAMES.runSettled:
      return { name: "run-settled", payload: decodePlaybookRunSettled(envelope.payload) };
    default:
      return undefined;
  }
}
