import { randomUUID } from "node:crypto";
import {
  CoordinatorEscalationKind,
  MAX_COORDINATOR_ESCALATION_OPTIONS,
  MAX_COORDINATOR_ESCALATION_OPTION_LENGTH,
  MAX_COORDINATOR_ESCALATION_SUMMARY_LENGTH,
  UtcTimestamp,
} from "@octant/contracts";
import { Schema } from "effect";
import { readAggregateVersion } from "../persistence/chatProjection";
import type { EventRegistry } from "../persistence/eventRegistry";
import type { Journal } from "../persistence/journal";
import type { SqliteConnection } from "../persistence/sqlitePort";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";

/**
 * The journal record of each request a worker escalated: one frame when the
 * worker asks, one when a request its coordinator was given first passes on to
 * the person, and one when it is answered or its thread closes. A request with
 * no last frame is still waiting, after a restart too
 * (docs/design/coordinator-threads.md#worker-escalation). One aggregate per
 * worker thread, so purging the worker takes its requests.
 */
export const COORDINATOR_ESCALATION_AGGREGATE_TYPE = "coordinator-escalation";

export const COORDINATOR_ESCALATION_EVENT_NAMES = {
  raised: "coordinator.escalation-raised@1",
  passedOn: "coordinator.escalation-passed-on@1",
  settled: "coordinator.escalation-settled@1",
} as const;

const Id = Schema.String.pipe(
  Schema.check(Schema.isMinLength(1)),
  Schema.check(Schema.isMaxLength(128)),
);
const EscalationId = Schema.String.check(Schema.isGUID());

export const CoordinatorEscalationRaised = Schema.Struct({
  escalationId: EscalationId,
  coordinatorThreadId: Id,
  projectId: Id,
  kind: CoordinatorEscalationKind,
  /** The worker's own words: outside content to everyone who reads them. */
  summary: Schema.String.check(
    Schema.isMinLength(1),
    Schema.isMaxLength(MAX_COORDINATOR_ESCALATION_SUMMARY_LENGTH),
  ),
  options: Schema.optional(
    Schema.Array(
      Schema.String.check(
        Schema.isMinLength(1),
        Schema.isMaxLength(MAX_COORDINATOR_ESCALATION_OPTION_LENGTH),
      ),
    ).check(Schema.isMinLength(1), Schema.isMaxLength(MAX_COORDINATOR_ESCALATION_OPTIONS)),
  ),
  /** Who is asked first. A request for the coordinator may pass on to the person. */
  asks: Schema.Literals(["person", "coordinator"]),
  raisedAt: UtcTimestamp,
});
export type CoordinatorEscalationRaised = typeof CoordinatorEscalationRaised.Type;

export const CoordinatorEscalationPassedOn = Schema.Struct({
  escalationId: EscalationId,
  reason: Schema.Literals(["coordinator-unavailable", "coordinator-did-not-answer"]),
});
export type CoordinatorEscalationPassedOn = typeof CoordinatorEscalationPassedOn.Type;

export const CoordinatorEscalationSettled = Schema.Struct({
  escalationId: EscalationId,
  outcome: Schema.Literals([
    "person-answered",
    "coordinator-answered",
    "worker-closed",
    "coordinator-closed",
  ]),
  /** Who it was asking by then: a request the person never saw is not news to them. */
  asked: Schema.Literals(["person", "coordinator"]),
});
export type CoordinatorEscalationSettled = typeof CoordinatorEscalationSettled.Type;

export function registerCoordinatorEscalationEvents(registry: EventRegistry): EventRegistry {
  return registry
    .register(COORDINATOR_ESCALATION_EVENT_NAMES.raised, 1, CoordinatorEscalationRaised)
    .register(COORDINATOR_ESCALATION_EVENT_NAMES.passedOn, 1, CoordinatorEscalationPassedOn)
    .register(COORDINATOR_ESCALATION_EVENT_NAMES.settled, 1, CoordinatorEscalationSettled);
}

/** A request nobody has answered yet. */
export interface OpenCoordinatorEscalation extends CoordinatorEscalationRaised {
  readonly workerThreadId: string;
  /** Where it stands in the journal, to tell which turns began after it. */
  readonly sequence: number;
}

/**
 * Writes the frames and answers from what they add up to. The open requests
 * are held in memory, since every thread list reads them, and are read back
 * from the journal when the host starts.
 */
export interface CoordinatorEscalations {
  readonly raise: (workerThreadId: string, escalation: CoordinatorEscalationRaised) => void;
  /** Answers false, and writes nothing, for a request that is not waiting on its coordinator. */
  readonly passOn: (workerThreadId: string, passedOn: CoordinatorEscalationPassedOn) => boolean;
  /** Answers false, and writes nothing, for a request that is no longer open. */
  readonly settle: (
    workerThreadId: string,
    settled: Omit<CoordinatorEscalationSettled, "asked">,
  ) => boolean;
  /** Every open request, oldest first. */
  readonly open: () => ReadonlyArray<OpenCoordinatorEscalation>;
  readonly openFor: (workerThreadId: string) => ReadonlyArray<OpenCoordinatorEscalation>;
  /** Whether this worker ever raised a request under this id, open or settled. */
  readonly raisedBy: (workerThreadId: string, escalationId: string) => boolean;
  /** Drops what is held for a purged worker, whose record is gone already. */
  readonly forget: (workerThreadId: string) => void;
}

/** What a worker's open requests make it wait on, and since when. */
export function escalationWait(
  open: ReadonlyArray<OpenCoordinatorEscalation>,
): { readonly on: "person" | "coordinator"; readonly since: UtcTimestamp } | undefined {
  const first = open.find((escalation) => escalation.asks === "person") ?? open[0];
  return first === undefined ? undefined : { on: first.asks, since: first.raisedAt };
}

const REPLAY_BATCH_SIZE = 1_000;
const NONE: ReadonlyArray<OpenCoordinatorEscalation> = [];
const decodeRaised = Schema.decodeUnknownSync(CoordinatorEscalationRaised, {
  onExcessProperty: "error",
});
const decodePassedOn = Schema.decodeUnknownSync(CoordinatorEscalationPassedOn, {
  onExcessProperty: "error",
});
const decodeSettled = Schema.decodeUnknownSync(CoordinatorEscalationSettled, {
  onExcessProperty: "error",
});

interface WorkerEscalations {
  readonly open: Map<string, OpenCoordinatorEscalation>;
  readonly raised: Set<string>;
}

export function createCoordinatorEscalationJournal(options: {
  readonly journal: Pick<Journal, "append" | "replayAggregateType">;
  readonly connection: SqliteConnection;
  readonly clock: () => string;
  readonly uuid?: () => string;
  readonly redact?: (text: string) => string;
}): CoordinatorEscalations {
  const uuid = options.uuid ?? randomUUID;
  const workers = new Map<string, WorkerEscalations>();

  const apply = (frame: {
    readonly eventName: string;
    readonly aggregateId: string;
    readonly globalSequence: number;
    readonly payload: unknown;
  }): void => {
    const workerThreadId = String(frame.aggregateId);
    if (frame.eventName === COORDINATOR_ESCALATION_EVENT_NAMES.raised) {
      const raised = decodeRaised(frame.payload);
      const worker = workers.get(workerThreadId) ?? { open: new Map(), raised: new Set() };
      workers.set(workerThreadId, worker);
      worker.raised.add(raised.escalationId);
      worker.open.set(raised.escalationId, {
        ...raised,
        workerThreadId,
        sequence: frame.globalSequence,
      });
    } else if (frame.eventName === COORDINATOR_ESCALATION_EVENT_NAMES.passedOn) {
      const { escalationId } = decodePassedOn(frame.payload);
      const open = workers.get(workerThreadId)?.open;
      const escalation = open?.get(escalationId);
      if (escalation !== undefined) open?.set(escalationId, { ...escalation, asks: "person" });
    } else if (frame.eventName === COORDINATOR_ESCALATION_EVENT_NAMES.settled) {
      workers.get(workerThreadId)?.open.delete(decodeSettled(frame.payload).escalationId);
    }
  };

  let afterSequence = 0;
  for (;;) {
    const batch = options.journal.replayAggregateType({
      aggregateType: COORDINATOR_ESCALATION_AGGREGATE_TYPE,
      afterSequence,
      limit: REPLAY_BATCH_SIZE,
    });
    for (const frame of batch) {
      afterSequence = frame.globalSequence;
      try {
        apply(frame);
      } catch {
        // A frame this host cannot read says nothing it can act on.
      }
    }
    if (batch.length < REPLAY_BATCH_SIZE) break;
  }

  // The state follows each append at once, so a journal subscriber that asks
  // during the commit is the only reader that can see it one frame behind.
  const append = (workerThreadId: string, eventName: string, payload: unknown): void => {
    const committed = options.journal.append({
      aggregate: {
        aggregateType: COORDINATOR_ESCALATION_AGGREGATE_TYPE,
        aggregateId: workerThreadId,
      },
      expectedVersion: readAggregateVersion(
        options.connection,
        COORDINATOR_ESCALATION_AGGREGATE_TYPE,
        workerThreadId,
      ),
      events: [
        {
          eventId: uuid(),
          eventName,
          eventVersion: 1,
          correlationId: uuid(),
          actor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
          occurredAt: options.clock() as never,
          payload,
        },
      ],
    });
    for (const frame of committed.events) apply(frame);
  };
  const scrub = (text: string, limit: number): string =>
    options.redact === undefined
      ? text
      : options.redact(text).trim().slice(0, limit) || "[redacted]";

  return {
    raise: (workerThreadId, escalation) =>
      append(workerThreadId, COORDINATOR_ESCALATION_EVENT_NAMES.raised, {
        ...escalation,
        summary: scrub(escalation.summary, MAX_COORDINATOR_ESCALATION_SUMMARY_LENGTH),
        ...(escalation.options === undefined
          ? {}
          : {
              options: escalation.options.map((option) =>
                scrub(option, MAX_COORDINATOR_ESCALATION_OPTION_LENGTH),
              ),
            }),
      }),
    passOn: (workerThreadId, passedOn) => {
      if (workers.get(workerThreadId)?.open.get(passedOn.escalationId)?.asks !== "coordinator")
        return false;
      append(workerThreadId, COORDINATOR_ESCALATION_EVENT_NAMES.passedOn, passedOn);
      return true;
    },
    settle: (workerThreadId, settled) => {
      const asked = workers.get(workerThreadId)?.open.get(settled.escalationId)?.asks;
      if (asked === undefined) return false;
      append(workerThreadId, COORDINATOR_ESCALATION_EVENT_NAMES.settled, { ...settled, asked });
      return true;
    },
    open: () =>
      [...workers.values()]
        .flatMap((worker) => [...worker.open.values()])
        .sort((left, right) => left.sequence - right.sequence),
    openFor: (workerThreadId) => {
      const open = workers.get(workerThreadId)?.open;
      return open === undefined || open.size === 0 ? NONE : [...open.values()];
    },
    raisedBy: (workerThreadId, escalationId) =>
      workers.get(workerThreadId)?.raised.has(escalationId) === true,
    forget: (workerThreadId) => {
      workers.delete(workerThreadId);
    },
  };
}
