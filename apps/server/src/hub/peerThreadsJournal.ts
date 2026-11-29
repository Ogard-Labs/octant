// Journals every answered cross-computer thread list, read, or state check on
// the asked host, without transcript text or thread titles.

import {
  ActorId,
  AggregateId,
  AggregateVersion,
  CorrelationId,
  EventId,
  EventName,
  HUB_THREADS_READ,
  HUB_THREADS_READ_AGGREGATE,
  UtcTimestamp,
  decodeHubThreadsReadPayload,
  type HubThreadsReadPayload,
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

export interface PeerThreadsJournalOptions {
  readonly journal: Pick<Journal, "append">;
  readonly connection: SqliteConnection;
  readonly hostId: () => string;
  readonly localActorId: string;
  readonly uuid: () => string;
  readonly clock: () => string;
}

export function createPeerThreadsJournal(
  options: PeerThreadsJournalOptions,
): (entry: HubThreadsReadPayload) => void {
  const selectHead = options.connection.prepare(
    `SELECT aggregate_version FROM aggregate_heads WHERE aggregate_type = ? AND aggregate_id = ?`,
  );
  const actor = { kind: "system" as const, actorId: decodeActorId(options.localActorId) };
  const eventName = decodeEventName(HUB_THREADS_READ);
  return (entry) => {
    const payload = decodeHubThreadsReadPayload(entry);
    const aggregateId = options.hostId();
    for (let attempt = 0; attempt < MAX_APPEND_ATTEMPTS; attempt += 1) {
      const head = selectHead.get(HUB_THREADS_READ_AGGREGATE, aggregateId) as
        | { readonly aggregate_version: number }
        | undefined;
      try {
        options.journal.append({
          aggregate: {
            aggregateType: HUB_THREADS_READ_AGGREGATE,
            aggregateId: decodeAggregateId(aggregateId),
          },
          expectedVersion: decodeAggregateVersion(head?.aggregate_version ?? 0),
          events: [
            {
              eventId: decodeEventId(options.uuid()),
              eventName,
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
    throw new Error(
      "The cross-computer thread read could not be journaled after repeated conflicts.",
    );
  };
}
