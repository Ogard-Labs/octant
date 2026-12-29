import { randomUUID } from "node:crypto";
import {
  CoordinatorStartInput,
  MAX_COORDINATOR_START_AFTER,
  type CoordinatorStartInput as CoordinatorStartInputType,
} from "@octant/contracts";
import { Schema } from "effect";
import { readAggregateVersion } from "../persistence/folderlessThreadProjection";
import type { EventRegistry } from "../persistence/eventRegistry";
import type { Journal } from "../persistence/journal";
import type { SqliteConnection } from "../persistence/sqlitePort";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";

/**
 * Durable journal record of coordinator worker starts queued behind `after`
 * prerequisites (docs/design/coordinator-threads.md). One aggregate per
 * coordinator thread, so thread purge removes queued starts cleanly and host
 * restart recovers pending starts without losing their dependency graph.
 */
export const COORDINATOR_STAGED_START_AGGREGATE_TYPE = "coordinator-staged-start";

export const COORDINATOR_STAGED_START_EVENT_NAMES = {
  queued: "coordinator.staged-start-queued@1",
  settled: "coordinator.staged-start-settled@1",
} as const;

const Id = Schema.String.pipe(
  Schema.check(Schema.isMinLength(1)),
  Schema.check(Schema.isMaxLength(128)),
);

export const CoordinatorStagedStartQueued = Schema.Struct({
  stagedStartId: Schema.String.check(Schema.isGUID()),
  projectId: Id,
  windowId: Id,
  after: Schema.Array(Id).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(MAX_COORDINATOR_START_AFTER),
  ),
  baseFromDependency: Schema.optional(Schema.Literal(true)),
  profileAllowsStart: Schema.Boolean,
  assignmentId: Schema.optional(Id),
  call: CoordinatorStartInput,
  queuedAt: Schema.String.pipe(Schema.check(Schema.isMaxLength(64))),
});
export type CoordinatorStagedStartQueued = typeof CoordinatorStagedStartQueued.Type;

export const CoordinatorStagedStartSettled = Schema.Struct({
  stagedStartId: Schema.String.check(Schema.isGUID()),
  outcome: Schema.Literals(["dispatched", "blocked", "cancelled"]),
  workerThreadId: Schema.optional(Id),
  reason: Schema.optional(Schema.String.pipe(Schema.check(Schema.isMaxLength(400)))),
});
export type CoordinatorStagedStartSettled = typeof CoordinatorStagedStartSettled.Type;

export function registerCoordinatorStagedStartEvents(registry: EventRegistry): EventRegistry {
  return registry
    .register(COORDINATOR_STAGED_START_EVENT_NAMES.queued, 1, CoordinatorStagedStartQueued)
    .register(COORDINATOR_STAGED_START_EVENT_NAMES.settled, 1, CoordinatorStagedStartSettled);
}

export interface QueuedCoordinatorStart {
  readonly stagedStartId: string;
  readonly coordinatorThreadId: string;
  readonly projectId: string;
  readonly windowId: string;
  readonly after: ReadonlyArray<string>;
  readonly baseFromDependency?: true;
  readonly profileAllowsStart: boolean;
  readonly assignmentId?: string;
  readonly call: CoordinatorStartInputType;
  readonly queuedAt: string;
}

export interface CoordinatorStagedStartRecord extends QueuedCoordinatorStart {
  readonly status: "queued" | "dispatched" | "blocked" | "cancelled";
  readonly workerThreadId?: string;
  readonly reason?: string;
  readonly settledAt?: string;
}

export interface CoordinatorStagedStarts {
  readonly queued: (coordinatorThreadId: string, item: CoordinatorStagedStartQueued) => void;
  readonly settled: (coordinatorThreadId: string, settled: CoordinatorStagedStartSettled) => void;
  /** All currently queued (unsettled) staged starts across coordinators, oldest first. */
  readonly open: () => ReadonlyArray<QueuedCoordinatorStart>;
  /** Currently queued staged starts for one coordinator. */
  readonly openFor: (coordinatorThreadId: string) => ReadonlyArray<QueuedCoordinatorStart>;
  /** All recorded staged starts for one coordinator (queued, dispatched, blocked, cancelled). */
  readonly historyFor?: (
    coordinatorThreadId: string,
  ) => ReadonlyArray<CoordinatorStagedStartRecord>;
}

const REPLAY_BATCH_SIZE = 1_000;
const decodeQueued = Schema.decodeUnknownSync(CoordinatorStagedStartQueued, {
  onExcessProperty: "error",
});
const decodeSettled = Schema.decodeUnknownSync(CoordinatorStagedStartSettled, {
  onExcessProperty: "error",
});

export function createCoordinatorStagedStartJournal(options: {
  readonly journal: Pick<Journal, "append" | "replayAggregateType">;
  readonly connection: SqliteConnection;
  readonly clock: () => string;
  readonly uuid?: () => string;
  readonly redact?: (text: string) => string;
}): CoordinatorStagedStarts {
  const uuid = options.uuid ?? randomUUID;
  const redact = options.redact;
  const scrub = (item: CoordinatorStagedStartQueued): CoordinatorStagedStartQueued =>
    redact === undefined
      ? item
      : {
          ...item,
          call: {
            ...item.call,
            title: redact(item.call.title).trim() || item.call.title,
            prompt: redact(item.call.prompt).trim() || item.call.prompt,
            ...(item.call.why === undefined
              ? {}
              : { why: redact(item.call.why).trim() || item.call.why }),
          },
        };
  const append = (coordinatorThreadId: string, eventName: string, payload: unknown) => {
    options.journal.append({
      aggregate: {
        aggregateType: COORDINATOR_STAGED_START_AGGREGATE_TYPE,
        aggregateId: coordinatorThreadId,
      },
      expectedVersion: readAggregateVersion(
        options.connection,
        COORDINATOR_STAGED_START_AGGREGATE_TYPE,
        coordinatorThreadId,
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
  };
  const replayAll = (): ReadonlyArray<CoordinatorStagedStartRecord> => {
    const records = new Map<string, CoordinatorStagedStartRecord>();
    let afterSequence = 0;
    for (;;) {
      const batch = options.journal.replayAggregateType({
        aggregateType: COORDINATOR_STAGED_START_AGGREGATE_TYPE,
        afterSequence,
        limit: REPLAY_BATCH_SIZE,
      });
      for (const frame of batch) {
        if (frame.eventName === COORDINATOR_STAGED_START_EVENT_NAMES.queued) {
          const item = decodeQueued(frame.payload);
          records.set(item.stagedStartId, {
            stagedStartId: item.stagedStartId,
            coordinatorThreadId: frame.aggregateId,
            projectId: item.projectId,
            windowId: item.windowId,
            after: item.after,
            ...(item.baseFromDependency === undefined
              ? {}
              : { baseFromDependency: item.baseFromDependency }),
            profileAllowsStart: item.profileAllowsStart,
            ...(item.assignmentId === undefined ? {} : { assignmentId: item.assignmentId }),
            call: item.call,
            queuedAt: item.queuedAt,
            status: "queued",
          });
        } else if (frame.eventName === COORDINATOR_STAGED_START_EVENT_NAMES.settled) {
          const settled = decodeSettled(frame.payload);
          const existing = records.get(settled.stagedStartId);
          if (existing !== undefined) {
            records.set(settled.stagedStartId, {
              ...existing,
              status: settled.outcome,
              ...(settled.workerThreadId === undefined
                ? {}
                : { workerThreadId: settled.workerThreadId }),
              ...(settled.reason === undefined ? {} : { reason: settled.reason }),
              settledAt: String(frame.occurredAt),
            });
          }
        }
        afterSequence = frame.globalSequence;
      }
      if (batch.length < REPLAY_BATCH_SIZE) break;
    }
    return [...records.values()];
  };
  const replayOpen = (): ReadonlyArray<QueuedCoordinatorStart> =>
    replayAll().filter((item) => item.status === "queued");
  return {
    queued: (coordinatorThreadId, item) =>
      append(coordinatorThreadId, COORDINATOR_STAGED_START_EVENT_NAMES.queued, scrub(item)),
    settled: (coordinatorThreadId, settled) =>
      append(coordinatorThreadId, COORDINATOR_STAGED_START_EVENT_NAMES.settled, settled),
    open: () => replayOpen(),
    openFor: (coordinatorThreadId) =>
      replayOpen().filter((item) => item.coordinatorThreadId === coordinatorThreadId),
    historyFor: (coordinatorThreadId) =>
      replayAll().filter((item) => item.coordinatorThreadId === coordinatorThreadId),
  };
}
