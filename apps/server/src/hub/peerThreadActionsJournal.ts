// Journals thread actions between members: on the receiving computer, each
// action another member's agent asked for (aggregate: the target thread, so a
// thread's own record says which member started it and whether under a
// fence); on the sending computer, each action its thread asked for. Neither
// carries a message, title or any other text.

import {
  ActorId,
  AggregateId,
  AggregateVersion,
  CorrelationId,
  EventId,
  EventName,
  HUB_THREAD_ACTION,
  HUB_THREAD_ACTION_AGGREGATE,
  THREAD_MEMBER_ACTION_SENT,
  THREAD_MEMBER_ACTIONS_AGGREGATE,
  UtcTimestamp,
  decodeHubThreadActionPayload,
  decodeThreadMemberActionSentPayload,
  type HubThreadActionPayload,
  type ThreadMemberActionSentPayload,
} from "@octant/contracts";
import { Schema } from "effect";
import type { Journal } from "../persistence/journal";
import { ConcurrencyConflict } from "../persistence/journalErrors";
import type { SqliteConnection } from "../persistence/sqlitePort";

const decodeActorId = Schema.decodeUnknownSync(ActorId);
const decodeAggregateId = Schema.decodeUnknownSync(AggregateId);
const decodeAggregateVersion = Schema.decodeUnknownSync(AggregateVersion);
const decodeCorrelationId = Schema.decodeUnknownSync(CorrelationId);
const decodeEventId = Schema.decodeUnknownSync(EventId);
const decodeEventName = Schema.decodeUnknownSync(EventName);
const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);

const MAX_APPEND_ATTEMPTS = 3;
/** A thread's own record holds one event per action on it; its start is among the first. */
const STARTED_BY_SCAN_LIMIT = 1_000;

export interface PeerThreadActionsJournalOptions {
  readonly journal: Pick<Journal, "append" | "replayAggregate">;
  readonly connection: SqliteConnection;
  readonly hostId: () => string;
  readonly localActorId: string;
  readonly uuid: () => string;
  readonly clock: () => string;
}

/** Which member's agent started a thread here, and whether that thread is limited to it. */
export interface PeerThreadStart {
  readonly memberId: string;
  readonly fenced: boolean;
}

/** One action the calling thread asked another member for, before it is decoded. */
export interface MemberActionSent {
  readonly memberId: string;
  readonly projectId: string;
  readonly targetThreadId?: string;
  readonly action: ThreadMemberActionSentPayload["action"];
  readonly outcome: ThreadMemberActionSentPayload["outcome"];
}

export interface PeerThreadActionsJournal {
  /** Receiving computer: one action another member's agent asked for. */
  readonly recordReceived: (entry: Omit<HubThreadActionPayload, "occurredAt">) => void;
  /** Receiving computer: the member whose agent started this thread here, if one did. */
  readonly startedBy: (threadId: string) => PeerThreadStart | undefined;
  /** Sending computer: one action the calling thread asked another member for. */
  readonly recordSent: (callerThreadId: string, entry: MemberActionSent) => void;
}

export function createPeerThreadActionsJournal(
  options: PeerThreadActionsJournalOptions,
): PeerThreadActionsJournal {
  const selectHead = options.connection.prepare(
    `SELECT aggregate_version FROM aggregate_heads WHERE aggregate_type = ? AND aggregate_id = ?`,
  );
  const actor = { kind: "system" as const, actorId: decodeActorId(options.localActorId) };
  const append = (
    aggregateType: string,
    aggregateId: string,
    eventName: string,
    payload: unknown,
  ) => {
    for (let attempt = 0; attempt < MAX_APPEND_ATTEMPTS; attempt += 1) {
      const head = selectHead.get(aggregateType, aggregateId) as
        | { readonly aggregate_version: number }
        | undefined;
      try {
        options.journal.append({
          aggregate: { aggregateType, aggregateId: decodeAggregateId(aggregateId) },
          expectedVersion: decodeAggregateVersion(head?.aggregate_version ?? 0),
          events: [
            {
              eventId: decodeEventId(options.uuid()),
              eventName: decodeEventName(eventName),
              eventVersion: 1,
              correlationId: decodeCorrelationId(options.uuid()),
              actor,
              occurredAt: decodeTimestamp(options.clock()),
              payload,
            },
          ],
        });
        return;
      } catch (error) {
        if (error instanceof ConcurrencyConflict) continue;
        throw error;
      }
    }
    throw new Error("The thread action could not be journaled after repeated conflicts.");
  };
  return {
    recordReceived: (entry) => {
      const payload = decodeHubThreadActionPayload({ ...entry, occurredAt: options.clock() });
      append(
        HUB_THREAD_ACTION_AGGREGATE,
        payload.targetThreadId === undefined ? options.hostId() : String(payload.targetThreadId),
        HUB_THREAD_ACTION,
        payload,
      );
    },
    startedBy: (threadId) => {
      let events;
      try {
        events = options.journal.replayAggregate({
          aggregateType: HUB_THREAD_ACTION_AGGREGATE,
          aggregateId: decodeAggregateId(threadId),
          afterVersion: 0,
          limit: STARTED_BY_SCAN_LIMIT,
        });
      } catch {
        return undefined;
      }
      for (const event of events) {
        if (String(event.eventName) !== HUB_THREAD_ACTION) continue;
        const payload = decodeHubThreadActionPayload(event.payload);
        if (payload.action === "launch" && payload.outcome === "done") {
          return { memberId: String(payload.memberId), fenced: payload.fenced === true };
        }
      }
      return undefined;
    },
    recordSent: (callerThreadId, entry) => {
      const payload = decodeThreadMemberActionSentPayload({
        ...entry,
        occurredAt: options.clock(),
      });
      append(THREAD_MEMBER_ACTIONS_AGGREGATE, callerThreadId, THREAD_MEMBER_ACTION_SENT, payload);
    },
  };
}
