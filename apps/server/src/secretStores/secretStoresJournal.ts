import {
  decodeCommandCredentialJournalRecord,
  type CommandCredentialJournalRecord,
} from "@octant/contracts/command-credentials";
import { Schema } from "effect";
import {
  ActorId,
  AggregateId,
  CorrelationId,
  EventId,
  LOCAL_HOST_ID,
  type EventActor,
} from "@octant/contracts";
import {
  decodeSecretStoreJournalRecord,
  SECRET_STORE_AGGREGATE_TYPE,
  SECRET_STORE_EVENT_NAME,
  type SecretStoreJournalRecord,
} from "@octant/contracts/secret-stores";
import { readAggregateVersion } from "../persistence/folderlessThreadProjection";
import type { Journal } from "../persistence/journal";
import type { SqliteConnection } from "../persistence/sqlitePort";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";

const decodeEventId = Schema.decodeUnknownSync(EventId);
const decodeCorrelationId = Schema.decodeUnknownSync(CorrelationId);
const decodeActorId = Schema.decodeUnknownSync(ActorId);
const decodeAggregateId = Schema.decodeUnknownSync(AggregateId);

const LOCAL_PERSON: EventActor = {
  kind: "local-user",
  actorId: decodeActorId(OCTANT_LOCAL_ACTOR_ID),
};

/** One host-wide aggregate: links and reference changes read as one ordered history. */
const SECRET_STORES_AGGREGATE_ID = decodeAggregateId("00000000-0000-4000-8000-0000000000c8");

export interface SecretStoresJournal {
  /**
   * Appends a record, or several as one append that lands whole or not at all;
   * throws when it cannot, so the caller can undo its change. `actor` names a
   * paired device for its own act; without one the local person is named.
   */
  readonly record: (
    record: SecretStoreJournalRecord | ReadonlyArray<SecretStoreJournalRecord>,
    actor?: EventActor,
  ) => void;
}

/**
 * Journals when a secret store is linked or unlinked and each change to a
 * credential's reference. The payload is the decoded record, which has no
 * field for the value an item resolves to: it is not an input here at all.
 */
export function secretStoresJournal(options: {
  readonly journal: Journal;
  readonly connection: SqliteConnection;
  readonly uuid: () => string;
  readonly now: () => string;
}): SecretStoresJournal {
  return {
    record: (input, actor = LOCAL_PERSON) => {
      const records: ReadonlyArray<SecretStoreJournalRecord> = isRecordList(input)
        ? input
        : [input];
      const payloads = records.map((record) => decodeSecretStoreJournalRecord(record));
      options.journal.append({
        aggregate: {
          aggregateType: SECRET_STORE_AGGREGATE_TYPE,
          aggregateId: SECRET_STORES_AGGREGATE_ID,
        },
        expectedVersion: readAggregateVersion(
          options.connection,
          SECRET_STORE_AGGREGATE_TYPE,
          String(SECRET_STORES_AGGREGATE_ID),
        ),
        events: payloads.map((payload) => ({
          eventId: decodeEventId(options.uuid()),
          eventName: SECRET_STORE_EVENT_NAME,
          eventVersion: 1,
          hostId: LOCAL_HOST_ID,
          correlationId: decodeCorrelationId(options.uuid()),
          actor,
          occurredAt: options.now(),
          payload,
        })),
      });
    },
  };
}

function isRecordList(
  input: SecretStoreJournalRecord | ReadonlyArray<SecretStoreJournalRecord>,
): input is ReadonlyArray<SecretStoreJournalRecord> {
  return Array.isArray(input);
}

/** Rebuild only reference bindings; run output never enters the journal. */
export function readCommandCredentialHistory(
  journal: Journal,
): ReadonlyArray<CommandCredentialJournalRecord> {
  const records: CommandCredentialJournalRecord[] = [];
  let afterSequence = 0;
  while (true) {
    const page = journal.replayAggregateType({
      aggregateType: SECRET_STORE_AGGREGATE_TYPE,
      afterSequence,
      limit: 1000,
      payloadPrefix: { path: "name", prefix: "command-binding." },
    });
    if (page.length === 0) break;
    for (const event of page) {
      records.push(decodeCommandCredentialJournalRecord(event.payload));
      afterSequence = event.globalSequence;
    }
    if (page.length < 1000) break;
  }
  return records;
}
