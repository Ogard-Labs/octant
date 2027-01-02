import { randomUUID } from "node:crypto";
import { CoordinatorScopeOrigin } from "@octant/contracts/code-operation-events";
import { Schema } from "effect";
import type { EventRegistry } from "../persistence/eventRegistry";
import { readAggregateVersion } from "../persistence/folderlessThreadProjection";
import type { Journal } from "../persistence/journal";
import type { SqliteConnection } from "../persistence/sqlitePort";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import { sharedScopeOrigin } from "../turnScope";

/**
 * Where work that later wakes a coordinator came from. A turn keeps its own
 * origin; this keeps it for what has no turn of its own to read: a queued
 * start, a worker's request, a playbook run, a helper that a lesser turn sent
 * words to, what a person settled or asked to be woken for, and a running turn
 * that took words with no standing origin. The turn the
 * host starts for it copies the origin from here
 * (docs/design/coordinator-threads.md). One aggregate per thread that owns the
 * work, so purging the thread takes its records.
 */
export const COORDINATOR_SCOPE_ORIGIN_AGGREGATE_TYPE = "coordinator-scope-origin";
export const COORDINATOR_SCOPE_ORIGIN_RECORDED = "coordinator.scope-origin-recorded@1";

export const CoordinatorScopeOriginRecorded = Schema.Struct({
  subject: Schema.Literals([
    "agent-run",
    "done-when",
    "escalation",
    "playbook-run",
    "settled",
    "staged-start",
    "turn",
  ]),
  id: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4_096)),
  /** Absent when the work came from no turn or person that holds the scope. */
  origin: Schema.optional(CoordinatorScopeOrigin),
});
type CoordinatorScopeOriginRecorded = typeof CoordinatorScopeOriginRecorded.Type;
export type ScopedWork = Pick<CoordinatorScopeOriginRecorded, "subject" | "id">;

export function registerCoordinatorScopeOriginEvents(registry: EventRegistry): EventRegistry {
  return registry.register(COORDINATOR_SCOPE_ORIGIN_RECORDED, 1, CoordinatorScopeOriginRecorded);
}

export interface CoordinatorScopeOrigins {
  /** The origin on record, or nothing when it holds none or none was recorded. */
  readonly read: (threadId: string, work: ScopedWork) => CoordinatorScopeOrigin | undefined;
  readonly record: (
    threadId: string,
    work: ScopedWork,
    origin: CoordinatorScopeOrigin | undefined,
  ) => void;
  /** Holds the work to no more than this origin as well; it never gains by it. */
  readonly lower: (
    threadId: string,
    work: ScopedWork,
    origin: CoordinatorScopeOrigin | undefined,
    /** What it holds when nothing was recorded for it here. */
    unrecorded?: CoordinatorScopeOrigin,
  ) => void;
  /** As `read`, telling a record that holds nothing from no record. */
  readonly recorded: (
    threadId: string,
    work: ScopedWork,
  ) => { readonly origin: CoordinatorScopeOrigin | undefined } | undefined;
}

const REPLAY_BATCH_SIZE = 1_000;
const decodeRecorded = Schema.decodeUnknownSync(CoordinatorScopeOriginRecorded, {
  onExcessProperty: "error",
});

function sameOrigin(
  one: CoordinatorScopeOrigin | undefined,
  other: CoordinatorScopeOrigin | undefined,
): boolean {
  return one === undefined || other === undefined ? one === other : one.deviceId === other.deviceId;
}

/** What is on record for one piece of a thread's work, the latest of several. */
export function recordedScopeOrigin(
  journal: Pick<Journal, "replayAggregate">,
  threadId: string,
  work: ScopedWork,
): { readonly origin: CoordinatorScopeOrigin | undefined } | undefined {
  let found: { readonly origin: CoordinatorScopeOrigin | undefined } | undefined;
  let afterVersion = 0;
  for (;;) {
    const batch = journal.replayAggregate({
      aggregateType: COORDINATOR_SCOPE_ORIGIN_AGGREGATE_TYPE,
      aggregateId: threadId,
      afterVersion,
      limit: REPLAY_BATCH_SIZE,
    });
    for (const { aggregateVersion, payload } of batch) {
      afterVersion = aggregateVersion;
      try {
        const entry = decodeRecorded(payload);
        if (entry.subject === work.subject && entry.id === work.id)
          found = { origin: entry.origin };
      } catch {
        // A record this host cannot read may be about this work.
        found = { origin: undefined };
      }
    }
    if (batch.length < REPLAY_BATCH_SIZE) return found;
  }
}

export function createCoordinatorScopeOrigins(options: {
  readonly journal: Pick<Journal, "append" | "replayAggregate">;
  readonly connection: SqliteConnection;
  readonly clock?: () => string;
  readonly uuid?: () => string;
}): CoordinatorScopeOrigins {
  const uuid = options.uuid ?? randomUUID;
  const clock = options.clock ?? (() => new Date().toISOString());
  const recorded: CoordinatorScopeOrigins["recorded"] = (threadId, work) =>
    recordedScopeOrigin(options.journal, threadId, work);
  const append = (
    threadId: string,
    { subject, id }: ScopedWork,
    origin: CoordinatorScopeOrigin | undefined,
  ) => {
    options.journal.append({
      aggregate: {
        aggregateType: COORDINATOR_SCOPE_ORIGIN_AGGREGATE_TYPE,
        aggregateId: threadId as never,
      },
      expectedVersion: readAggregateVersion(
        options.connection,
        COORDINATOR_SCOPE_ORIGIN_AGGREGATE_TYPE,
        threadId,
      ),
      events: [
        {
          eventId: uuid() as never,
          eventName: COORDINATOR_SCOPE_ORIGIN_RECORDED,
          eventVersion: 1,
          correlationId: uuid() as never,
          actor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID as never },
          occurredAt: clock() as never,
          payload: { subject, id, ...(origin === undefined ? {} : { origin }) },
        },
      ],
    });
  };
  return {
    recorded,
    // No record and one that holds nothing give the same: nothing.
    record: (threadId, work, origin) => {
      if (!sameOrigin(recorded(threadId, work)?.origin, origin)) append(threadId, work, origin);
    },
    read: (threadId, work) => recorded(threadId, work)?.origin,
    lower: (threadId, work, origin, unrecorded) => {
      const current = recorded(threadId, work) ?? { origin: unrecorded };
      const next = sharedScopeOrigin([current.origin, origin]);
      if (!sameOrigin(current.origin, next)) append(threadId, work, next);
    },
  };
}
