import { randomUUID } from "node:crypto";
import { Schema } from "effect";
import {
  ActorId,
  AggregateId,
  CorrelationId,
  EventId,
  LOCAL_HOST_ID,
  type EventActor,
} from "@octant/contracts";
import { DecisionResolved, PendingQuestionDeferral } from "@octant/contracts/pending-requests";
import { readAggregateVersion } from "./persistence/folderlessThreadProjection";
import type { Journal } from "./persistence/journal";
import type { SqliteConnection } from "./persistence/sqlitePort";
import { OCTANT_LOCAL_ACTOR_ID } from "./shellService";

const aggregateType = "pending-question-deferral";
const aggregateId = Schema.decodeUnknownSync(AggregateId)("00000000-0000-4000-8000-0000000000d9");

/** Rebuilt attention preferences only. Question bodies, drafts and answers stay with their owners. */
export function pendingQuestionDeferrals(journal: Journal, connection: SqliteConnection) {
  const resolved = new Set<string>();
  const untilByKey = new Map<string, string>();
  const apply = (change: PendingQuestionDeferral | DecisionResolved) => {
    if ("outcome" in change) {
      resolved.add(change.key);
      untilByKey.delete(change.key);
      return;
    }
    if (change.until === null || Date.parse(change.until) <= Date.now())
      untilByKey.delete(change.key);
    else untilByKey.set(change.key, change.until);
  };
  let afterVersion = 0;
  while (true) {
    const page = journal.replayAggregate({ aggregateType, aggregateId, afterVersion, limit: 1000 });
    for (const event of page) {
      apply(
        event.eventName === "decision.resolved@1"
          ? Schema.decodeUnknownSync(DecisionResolved)(event.payload)
          : Schema.decodeUnknownSync(PendingQuestionDeferral)(event.payload),
      );
      afterVersion = event.aggregateVersion;
    }
    if (page.length < 1000) break;
  }
  // `actor` is who deferred it, resolved from the authenticated principal;
  // absent means the person at this host.
  const record = (change: PendingQuestionDeferral | DecisionResolved, actor?: EventActor) => {
    const payload =
      "outcome" in change
        ? Schema.decodeUnknownSync(DecisionResolved)({ key: change.key, outcome: change.outcome })
        : Schema.decodeUnknownSync(PendingQuestionDeferral)({
            key: change.key,
            until: change.until,
          });
    journal.append({
      aggregate: { aggregateType, aggregateId },
      expectedVersion: readAggregateVersion(connection, aggregateType, String(aggregateId)),
      events: [
        {
          eventId: Schema.decodeUnknownSync(EventId)(randomUUID()),
          eventName: "outcome" in payload ? "decision.resolved@1" : "pending-question.deferred@1",
          eventVersion: 1,
          hostId: LOCAL_HOST_ID,
          correlationId: Schema.decodeUnknownSync(CorrelationId)(randomUUID()),
          actor: actor ?? {
            kind: "local-user",
            actorId: Schema.decodeUnknownSync(ActorId)(OCTANT_LOCAL_ACTOR_ID),
          },
          occurredAt: new Date().toISOString(),
          payload,
        },
      ],
    });
    apply(payload);
    for (const [key, until] of untilByKey)
      if (Date.parse(until) <= Date.now()) untilByKey.delete(key);
  };
  return {
    resolved: (key: string) => resolved.has(key),
    read: (key: string) => untilByKey.get(key),
    record,
    resolve: record,
  };
}
