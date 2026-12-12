// Journals an agent's computer-link request, the person's answer, and an
// agent's forgetting a linked computer. One aggregate per request (or forget),
// keeping the audit trail in the host journal without carrying addresses or
// free-form reasons.

import {
  type EventActor,
  ActorId,
  AggregateId,
  AggregateVersion,
  CorrelationId,
  EventId,
  EventName,
  UtcTimestamp,
} from "@octant/contracts";
import {
  ENVIRONMENT_LINK_EVENT_NAMES,
  EnvironmentComputerForgotten,
  EnvironmentLinkAnswered,
  EnvironmentLinkRequested,
} from "@octant/contracts/thread-move-requests";
import { Schema } from "effect";
import type { EventRegistry } from "../persistence/eventRegistry";
import type { Journal } from "../persistence/journal";
import type { SqliteConnection } from "../persistence/sqlitePort";
import type { ComputerLinkRecorder } from "./computerLinkRequests";

/** One aggregate per link card, and one per computer an agent forgot. */
export const COMPUTER_LINK_AGGREGATE = "computer-link";

export function registerComputerLinkEvents(registry: EventRegistry): EventRegistry {
  return registry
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

export interface ComputerLinkJournalOptions {
  readonly journal: Journal;
  readonly connection: SqliteConnection;
  readonly localActorId: string;
  readonly uuid: () => string;
  readonly clock: () => string;
}

export function createComputerLinkJournal(
  options: ComputerLinkJournalOptions,
): ComputerLinkRecorder {
  const selectHead = options.connection.prepare(
    `SELECT aggregate_version FROM aggregate_heads WHERE aggregate_type = ? AND aggregate_id = ?`,
  );
  const append = (
    aggregateId: string,
    eventName: string,
    payload: unknown,
    actor: EventActor = { kind: "system", actorId: decodeActorId(options.localActorId) },
  ) => {
    const head = selectHead.get(COMPUTER_LINK_AGGREGATE, aggregateId) as
      | { readonly aggregate_version: number }
      | undefined;
    try {
      options.journal.append({
        aggregate: {
          aggregateType: COMPUTER_LINK_AGGREGATE,
          aggregateId: decodeAggregateId(aggregateId),
        },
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
    } catch {
      console.warn("Octant could not record a computer link change.");
    }
  };
  const now = () => decodeTimestamp(options.clock());
  return {
    linkRequested: (input) =>
      append(String(input.requestId), ENVIRONMENT_LINK_EVENT_NAMES.linkRequested, {
        ...input,
        occurredAt: now(),
      }),
    linkAnswered: ({ actor, ...input }) =>
      append(
        String(input.requestId),
        ENVIRONMENT_LINK_EVENT_NAMES.linkAnswered,
        { ...input, occurredAt: now() },
        actor,
      ),
    computerForgotten: (input) =>
      append(options.uuid(), ENVIRONMENT_LINK_EVENT_NAMES.computerForgotten, {
        ...input,
        occurredAt: now(),
      }),
  };
}
