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
/** The newest actions read for labels; a thread started before them reads as the person's own. */
const STARTED_THREADS_LIMIT = 2_000;

export interface PeerThreadActionsJournalOptions {
  readonly journal: Pick<Journal, "append" | "replayAggregate">;
  readonly connection: SqliteConnection;
  readonly hostId: () => string;
  readonly localActorId: string;
  readonly uuid: () => string;
  readonly clock: () => string;
  /**
   * A thread that moved in from a member without an owner's unlock, below
   * Full access, and that no person here adopted: limited to that member as
   * a thread its agent started here is.
   */
  readonly limitedArrival?: (threadId: string) => { readonly memberId: string } | undefined;
}

/** Which member's agent started a thread here, and whether that thread is limited to it. */
export interface PeerThreadStart {
  readonly memberId: string;
  readonly fenced: boolean;
}

/** One action the calling thread asked another member for, before it is decoded. */
export interface MemberActionSent {
  readonly worker?: ThreadMemberActionSentPayload["worker"];
  readonly helper?: ThreadMemberActionSentPayload["helper"];
  readonly memberId: string;
  readonly projectId: string;
  readonly targetThreadId?: string;
  readonly action: ThreadMemberActionSentPayload["action"];
  readonly outcome: ThreadMemberActionSentPayload["outcome"];
}

export interface PeerThreadActionsJournal {
  readonly workers: (
    callerThreadId: string,
  ) => ReadonlyArray<ThreadMemberActionSentPayload & { readonly version: number }>;
  readonly helpers: (
    callerThreadId: string,
  ) => ReadonlyArray<ThreadMemberActionSentPayload & { readonly version: number }>;
  /** Receiving computer: one action another member's agent asked for. */
  readonly recordReceived: (entry: Omit<HubThreadActionPayload, "occurredAt">) => void;
  /** Receiving computer: the member whose agent started this thread here, if one did. */
  readonly startedBy: (threadId: string) => PeerThreadStart | undefined;
  /** Receiving computer: the newest threads members' agents started here, for "Started by" labels. */
  readonly startedThreads: (memberId?: string) => ReadonlyArray<{
    readonly threadId: string;
    readonly memberId: string;
  }>;
  /** Sending computer: one action the calling thread asked another member for. */
  readonly recordSent: (callerThreadId: string, entry: MemberActionSent) => void;
}

export function createPeerThreadActionsJournal(
  options: PeerThreadActionsJournalOptions,
): PeerThreadActionsJournal {
  const selectHead = options.connection.prepare(
    `SELECT aggregate_version FROM aggregate_heads WHERE aggregate_type = ? AND aggregate_id = ?`,
  );
  const selectStarted = options.connection.prepare(
    `SELECT payload_json FROM event_journal
     WHERE aggregate_type = ? AND event_name = ?
     ORDER BY global_sequence DESC LIMIT ?`,
  );
  // Labels are bounded. A permission change must reach every launch, even
  // after a long run has pushed the launch outside that recent window.
  const selectMemberLaunches = options.connection.prepare(
    `SELECT payload_json FROM event_journal
     WHERE aggregate_type=? AND event_name=?
     AND json_extract(payload_json,'$.memberId')=?
     AND json_extract(payload_json,'$.action')='launch'
     AND json_extract(payload_json,'$.outcome')='done'
     ORDER BY global_sequence DESC`,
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
  // A single MAX on SQLite returns the payload from the row with that version.
  // Versions are unique on a caller's stream, even when timestamps coincide.
  const latestWorkers = options.connection.prepare(
    `SELECT payload_json, MAX(aggregate_version) AS version FROM event_journal
     WHERE aggregate_type = ? AND aggregate_id = ? AND event_name = ?
       AND json_extract(payload_json,'$.worker.assignmentId') IS NOT NULL
     GROUP BY json_extract(payload_json,'$.worker.assignmentId')
     ORDER BY version DESC`,
  );
  const latestHelpers = options.connection.prepare(
    `SELECT payload_json, MAX(aggregate_version) AS version FROM event_journal
     WHERE aggregate_type = ? AND aggregate_id = ? AND event_name = ?
       AND json_extract(payload_json,'$.helper.runId') IS NOT NULL
     GROUP BY json_extract(payload_json,'$.helper.runId')
     ORDER BY version DESC`,
  );
  const workers: PeerThreadActionsJournal["workers"] = (callerThreadId) => {
    const rows = latestWorkers.all(
      THREAD_MEMBER_ACTIONS_AGGREGATE,
      callerThreadId,
      THREAD_MEMBER_ACTION_SENT,
    ) as ReadonlyArray<{ readonly payload_json: string; readonly version: number }>;
    return rows.map((row) => ({
      ...decodeThreadMemberActionSentPayload(JSON.parse(row.payload_json)),
      version: row.version,
    }));
  };
  const helpers: PeerThreadActionsJournal["helpers"] = (callerThreadId) => {
    const rows = latestHelpers.all(
      THREAD_MEMBER_ACTIONS_AGGREGATE,
      callerThreadId,
      THREAD_MEMBER_ACTION_SENT,
    ) as ReadonlyArray<{ readonly payload_json: string; readonly version: number }>;
    return rows.map((row) => ({
      ...decodeThreadMemberActionSentPayload(JSON.parse(row.payload_json)),
      version: row.version,
    }));
  };
  return {
    workers,
    helpers,
    recordReceived: (entry) => {
      const payload = decodeHubThreadActionPayload({ ...entry, occurredAt: options.clock() });
      // A refusal changes no thread, and the thread it names may not exist:
      // it goes on the asking member's own stream, so a caller cannot make
      // a stream for any id it chooses.
      append(
        HUB_THREAD_ACTION_AGGREGATE,
        payload.outcome === "refused"
          ? String(payload.memberId)
          : payload.targetThreadId === undefined
            ? options.hostId()
            : String(payload.targetThreadId),
        HUB_THREAD_ACTION,
        payload,
      );
    },
    startedBy: (threadId) => {
      let events: ReturnType<typeof options.journal.replayAggregate> = [];
      try {
        events = options.journal.replayAggregate({
          aggregateType: HUB_THREAD_ACTION_AGGREGATE,
          aggregateId: decodeAggregateId(threadId),
          afterVersion: 0,
          limit: STARTED_BY_SCAN_LIMIT,
        });
      } catch {
        // An id the journal cannot name was started by no member here.
      }
      for (const event of events) {
        if (String(event.eventName) !== HUB_THREAD_ACTION) continue;
        const payload = decodeHubThreadActionPayload(event.payload);
        if (payload.action === "launch" && payload.outcome === "done") {
          return { memberId: String(payload.memberId), fenced: payload.fenced === true };
        }
      }
      const arrival = options.limitedArrival?.(threadId);
      return arrival === undefined ? undefined : { memberId: arrival.memberId, fenced: true };
    },
    startedThreads: (memberId) => {
      const rows = (
        memberId === undefined
          ? selectStarted.all(HUB_THREAD_ACTION_AGGREGATE, HUB_THREAD_ACTION, STARTED_THREADS_LIMIT)
          : selectMemberLaunches.all(HUB_THREAD_ACTION_AGGREGATE, HUB_THREAD_ACTION, memberId)
      ) as ReadonlyArray<{ readonly payload_json: string }>;
      const seen = new Set<string>();
      return rows.flatMap((row) => {
        let payload: HubThreadActionPayload;
        try {
          payload = decodeHubThreadActionPayload(JSON.parse(row.payload_json));
        } catch {
          return [];
        }
        const threadId = payload.targetThreadId;
        if (payload.action !== "launch" || payload.outcome !== "done" || threadId === undefined) {
          return [];
        }
        if (seen.has(String(threadId))) return [];
        seen.add(String(threadId));
        return [{ threadId: String(threadId), memberId: String(payload.memberId) }];
      });
    },
    recordSent: (callerThreadId, entry) => {
      // A follow-up can finish between polls. Re-arm the original worker on the
      // successful send, including a send to a worker whose first turn failed.
      const resumed =
        entry.action === "send" && entry.outcome === "done" && entry.targetThreadId !== undefined
          ? workers(callerThreadId).find(
              (row) =>
                String(row.targetThreadId) === entry.targetThreadId &&
                String(row.memberId) === entry.memberId &&
                String(row.projectId) === entry.projectId,
            )?.worker
          : undefined;
      const payload = decodeThreadMemberActionSentPayload({
        ...entry,
        occurredAt: options.clock(),
        ...(resumed === undefined
          ? {}
          : { worker: { assignmentId: resumed.assignmentId, state: "working" } }),
      });
      append(THREAD_MEMBER_ACTIONS_AGGREGATE, callerThreadId, THREAD_MEMBER_ACTION_SENT, payload);
    },
  };
}
