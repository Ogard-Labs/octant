// Journals each step of a thread move on the host where it happens, one
// aggregate per move. The journal is the record of who moved what and when;
// threadMoveStateStore holds what a restart resumes from. A step that already
// took effect is reported, never undone, when the journal cannot take it.

import {
  type EventActor,
  ActorId,
  AggregateId,
  AggregateVersion,
  CorrelationId,
  EventId,
  EventName,
  THREAD_MOVE_EVENT_NAMES,
  ThreadHandoverStarted,
  ThreadMoveCommittedEvent,
  ThreadMoveFailed,
  ThreadMoveStarted,
  ThreadMovedIn,
  ThreadMovedOut,
  ThreadMovedOutWorktreeRemoved,
  UtcTimestamp,
  type HandoverAgentSummary,
  type HandoverId,
  type MovedThreadReference,
  type ThreadMoveId,
  type WorkAccess,
} from "@octant/contracts";
import {
  ENVIRONMENT_LINK_EVENT_NAMES,
  EnvironmentComputerForgotten,
  EnvironmentLinkAnswered,
  EnvironmentLinkRequested,
  ThreadMoveArrivalAdopted,
  ThreadMoveContinued,
  ThreadMoveRequested,
  ThreadMovedInV2,
} from "@octant/contracts/thread-move-requests";
import { Schema } from "effect";
import type { EventRegistry } from "../persistence/eventRegistry";
import type { Journal } from "../persistence/journal";
import type { SqliteConnection } from "../persistence/sqlitePort";
import type { ComputerLinkRecorder } from "../environment/computerLinkRequests";
import type { ThreadMoveRequestRecorder } from "./threadMoveRequests";
import type { ThreadMoveRecorder } from "./threadMoveService";

export const THREAD_MOVE_AGGREGATE = "thread-move";
/** One aggregate per link card, and one per computer an agent forgot. */
export const COMPUTER_LINK_AGGREGATE = "computer-link";
/** The version of `thread.moved-in` that says how the move arrived and, when limited, at what level. */
const MOVED_IN_WITH_ARRIVAL = 2;

export function registerThreadMoveEvents(registry: EventRegistry): EventRegistry {
  return registry
    .register(THREAD_MOVE_EVENT_NAMES.moveStarted, 1, ThreadMoveStarted)
    .register(THREAD_MOVE_EVENT_NAMES.movedIn, 1, ThreadMovedIn)
    .register(THREAD_MOVE_EVENT_NAMES.movedIn, MOVED_IN_WITH_ARRIVAL, ThreadMovedInV2)
    .register(THREAD_MOVE_EVENT_NAMES.arrivalAdopted, 1, ThreadMoveArrivalAdopted)
    .register(THREAD_MOVE_EVENT_NAMES.moveRequested, 1, ThreadMoveRequested)
    .register(THREAD_MOVE_EVENT_NAMES.moveCommitted, 1, ThreadMoveCommittedEvent)
    .register(THREAD_MOVE_EVENT_NAMES.movedOut, 1, ThreadMovedOut)
    .register(THREAD_MOVE_EVENT_NAMES.moveFailed, 1, ThreadMoveFailed)
    .register(THREAD_MOVE_EVENT_NAMES.handoverStarted, 1, ThreadHandoverStarted)
    .register(THREAD_MOVE_EVENT_NAMES.keptWorktreeRemoved, 1, ThreadMovedOutWorktreeRemoved)
    .register(THREAD_MOVE_EVENT_NAMES.moveContinued, 1, ThreadMoveContinued)
    .register(ENVIRONMENT_LINK_EVENT_NAMES.linkRequested, 1, EnvironmentLinkRequested)
    .register(ENVIRONMENT_LINK_EVENT_NAMES.linkAnswered, 1, EnvironmentLinkAnswered)
    .register(ENVIRONMENT_LINK_EVENT_NAMES.computerForgotten, 1, EnvironmentComputerForgotten);
}

const decodeActorId = Schema.decodeUnknownSync(ActorId);
const decodeAggregateId = Schema.decodeUnknownSync(AggregateId);
const decodeAggregateVersion = Schema.decodeUnknownSync(AggregateVersion);
const decodeCorrelationId = Schema.decodeUnknownSync(CorrelationId);
const decodeEventId = Schema.decodeUnknownSync(EventId);
const decodeEventName = Schema.decodeUnknownSync(EventName);
const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);
const decodeMovedInV2 = Schema.decodeUnknownSync(ThreadMovedInV2);

export interface ThreadMoveJournalOptions {
  readonly journal: Journal;
  readonly connection: SqliteConnection;
  readonly localActorId: string;
  readonly uuid: () => string;
  readonly clock: () => string;
}

/** A thread here that moved in limited and that no person here has adopted yet. */
export interface LimitedArrival {
  readonly moveId: ThreadMoveId;
  /** The member whose Move in it came on; only that member's agents act on it. */
  readonly memberId: string;
  /** That member's grant level here when it arrived. */
  readonly level: WorkAccess;
}

/** Limited arrivals: the fence they carry and a person's adoption that lifts it. */
export interface ThreadMoveArrivals {
  readonly limitedArrival: (threadId: string) => LimitedArrival | undefined;
  readonly arrivalAdopted: (input: {
    readonly moveId: ThreadMoveId;
    readonly thread: MovedThreadReference;
    /** Who adopted it; absent, this host. */
    readonly actor?: EventActor;
  }) => void;
}

/**
 * The recorder the move service writes through. Each step is carried out by
 * this host, on the person's own act or on the sender's Move in, so each is
 * journaled as this host's system actor.
 */
export function createThreadMoveJournal(
  options: ThreadMoveJournalOptions,
): ThreadMoveRecorder &
  ThreadHandoverRecorder &
  KeptWorktreeRecorder &
  ThreadMoveArrivals &
  ThreadMoveRequestRecorder &
  ComputerLinkRecorder {
  const selectHead = options.connection.prepare(
    `SELECT aggregate_version FROM aggregate_heads WHERE aggregate_type = ? AND aggregate_id = ?`,
  );
  // The newest limited arrival or adoption of one thread. A moved thread gets
  // a new id here, so its own arrival and any adoption are all there is.
  const selectArrival = options.connection.prepare(
    `SELECT event_name, event_version, payload_json FROM event_journal
     WHERE aggregate_type = ? AND aggregate_version > 0 AND event_name IN (?, ?)
       AND json_extract(payload_json, '$.thread.threadId') = ?
     ORDER BY global_sequence DESC LIMIT 1`,
  );
  // A limited arrival's record is its fence, so it is never left unrecorded:
  // its failure stops the arrival, and the source asks again.
  const append = (
    moveId: string,
    eventName: string,
    payload: unknown,
    required = false,
    eventVersion = 1,
    // The person's own act names who allowed it: a paired device by its id.
    // Every other step is this host's own.
    actor: EventActor = { kind: "system", actorId: decodeActorId(options.localActorId) },
    aggregateType = THREAD_MOVE_AGGREGATE,
  ) => {
    const head = selectHead.get(aggregateType, moveId) as
      | { readonly aggregate_version: number }
      | undefined;
    try {
      options.journal.append({
        aggregate: { aggregateType, aggregateId: decodeAggregateId(moveId) },
        expectedVersion: decodeAggregateVersion(head?.aggregate_version ?? 0),
        events: [
          {
            eventId: decodeEventId(options.uuid()),
            eventName: decodeEventName(eventName),
            eventVersion,
            correlationId: decodeCorrelationId(options.uuid()),
            actor,
            occurredAt: decodeTimestamp(options.clock()),
            payload,
          },
        ],
      });
    } catch (error) {
      if (required) throw error;
      console.warn("Octant could not record a step of a thread move.");
    }
  };
  const now = () => decodeTimestamp(options.clock());
  return {
    moveStarted: (input) =>
      append(String(input.moveId), THREAD_MOVE_EVENT_NAMES.moveStarted, {
        ...input,
        startedAt: now(),
      }),
    movedIn: ({ limitedTo, ...input }) =>
      append(
        String(input.moveId),
        THREAD_MOVE_EVENT_NAMES.movedIn,
        {
          ...input,
          arrival: input.ownerMemberId === undefined ? "member" : "own",
          ...(limitedTo === undefined ? {} : { level: limitedTo }),
          arrivedAt: now(),
        },
        limitedTo !== undefined,
        MOVED_IN_WITH_ARRIVAL,
      ),
    limitedArrival: (threadId) => {
      const row = selectArrival.get(
        THREAD_MOVE_AGGREGATE,
        THREAD_MOVE_EVENT_NAMES.movedIn,
        THREAD_MOVE_EVENT_NAMES.arrivalAdopted,
        threadId,
      ) as
        | {
            readonly event_name: string;
            readonly event_version: number;
            readonly payload_json: string;
          }
        | undefined;
      if (
        row === undefined ||
        row.event_name !== THREAD_MOVE_EVENT_NAMES.movedIn ||
        row.event_version !== MOVED_IN_WITH_ARRIVAL
      ) {
        return undefined;
      }
      try {
        const arrival = decodeMovedInV2(JSON.parse(row.payload_json));
        return arrival.level === undefined
          ? undefined
          : {
              moveId: arrival.moveId,
              memberId: String(arrival.origin.memberId),
              level: arrival.level,
            };
      } catch {
        return undefined;
      }
    },
    arrivalAdopted: ({ actor, ...input }) =>
      append(
        String(input.moveId),
        THREAD_MOVE_EVENT_NAMES.arrivalAdopted,
        { ...input, adoptedAt: now() },
        true,
        1,
        actor,
      ),
    moveCommitted: (input) =>
      append(String(input.moveId), THREAD_MOVE_EVENT_NAMES.moveCommitted, {
        ...input,
        committedAt: now(),
      }),
    movedOut: (input) =>
      append(String(input.moveId), THREAD_MOVE_EVENT_NAMES.movedOut, {
        ...input,
        movedOutAt: now(),
      }),
    moveContinued: (input) =>
      append(String(input.moveId), THREAD_MOVE_EVENT_NAMES.moveContinued, {
        ...input,
        continuedAt: now(),
      }),
    moveFailed: (input) =>
      append(String(input.moveId), THREAD_MOVE_EVENT_NAMES.moveFailed, {
        ...input,
        failedAt: now(),
      }),
    handoverStarted: (input) =>
      append(String(input.handoverId), THREAD_MOVE_EVENT_NAMES.handoverStarted, {
        ...input,
        startedAt: now(),
      }),
    linkRequested: (input) =>
      append(
        String(input.requestId),
        ENVIRONMENT_LINK_EVENT_NAMES.linkRequested,
        { ...input, occurredAt: now() },
        false,
        1,
        undefined,
        COMPUTER_LINK_AGGREGATE,
      ),
    linkAnswered: ({ actor, ...input }) =>
      append(
        String(input.requestId),
        ENVIRONMENT_LINK_EVENT_NAMES.linkAnswered,
        { ...input, occurredAt: now() },
        false,
        1,
        actor,
        COMPUTER_LINK_AGGREGATE,
      ),
    computerForgotten: (input) =>
      append(
        options.uuid(),
        ENVIRONMENT_LINK_EVENT_NAMES.computerForgotten,
        { ...input, occurredAt: now() },
        false,
        1,
        undefined,
        COMPUTER_LINK_AGGREGATE,
      ),
    moveRequested: ({ actor, ...input }) =>
      append(
        String(input.requestId),
        THREAD_MOVE_EVENT_NAMES.moveRequested,
        { ...input, occurredAt: now() },
        false,
        1,
        actor,
      ),
    keptWorktreeRemoved: (input) =>
      append(String(input.moveId), THREAD_MOVE_EVENT_NAMES.keptWorktreeRemoved, {
        ...input,
        removedAt: now(),
      }),
  };
}

/** The handover's freeze, recorded before anything is committed. */
export interface ThreadHandoverRecorder {
  readonly handoverStarted: (input: {
    readonly handoverId: HandoverId;
    readonly thread: MovedThreadReference;
    readonly branch: string;
    readonly agentSummary?: HandoverAgentSummary;
  }) => void;
}

/** A person removed the worktree a moved-out thread left behind. */
export interface KeptWorktreeRecorder {
  readonly keptWorktreeRemoved: (input: {
    readonly moveId: ThreadMoveId;
    readonly thread: MovedThreadReference;
    readonly worktree: string;
  }) => void;
}
