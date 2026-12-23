import { createHash, randomUUID } from "node:crypto";
import { Schema } from "effect";
import type { Journal } from "../persistence/journal";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import type { CloudDocumentJournal } from "./cloudDocumentTypes";

export const CLOUD_DOCUMENT_OPERATION_RECORDED = "cloud-document.operation-recorded";
const id = Schema.String.check(Schema.isGUID());
const digest = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/));
export const CloudDocumentOperationRecord = Schema.Struct({
  operationId: id,
  actor: Schema.Literals(["person", "agent"]),
  kind: Schema.Literals(["replace", "create", "copy"]),
  sourceKey: digest,
  scopeDigest: digest,
  originalKey: Schema.optional(digest),
  expectedRevision: Schema.optional(id),
  outcome: Schema.Literals([
    "dispatch",
    "unconfirmed",
    "conflict",
    "refused",
    "copy-only",
    "saved",
  ]),
  verifiedRevision: Schema.optional(id),
});
const decode = Schema.decodeUnknownSync(CloudDocumentOperationRecord);

function journalId(value: string) {
  const digest = createHash("sha256").update(value).digest("hex");
  return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-4${digest.slice(13, 16)}-8${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
}

/** A source's head is its write barrier. Losing the process after dispatch leaves it closed. */
export function createCloudDocumentJournal(journal: Journal): CloudDocumentJournal {
  function latest(sourceKey: string) {
    const aggregate = {
      aggregateType: "cloud-document-operation",
      aggregateId: journalId("cloud-source:" + sourceKey),
    };
    const event = journal.latestAggregateEvent(aggregate);
    const record = event && decode(event.payload);
    const pending =
      record?.outcome === "dispatch" || record?.outcome === "unconfirmed"
        ? record.operationId
        : undefined;
    return { record, aggregate, pending, expectedVersion: event?.aggregateVersion ?? 0 };
  }

  function append(
    head: ReturnType<typeof latest>,
    payload: typeof CloudDocumentOperationRecord.Type,
    eventId: string,
  ) {
    journal.append({
      aggregate: head.aggregate,
      expectedVersion: head.expectedVersion,
      events: [
        {
          eventId,
          eventVersion: 1,
          eventName: CLOUD_DOCUMENT_OPERATION_RECORDED,
          correlationId: payload.operationId,
          actor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
          occurredAt: new Date().toISOString(),
          payload,
        },
      ],
    });
  }
  return {
    pending(sourceKey, scopeDigest) {
      const head = latest(sourceKey);
      return scopeDigest === undefined || head.record?.scopeDigest === scopeDigest
        ? head.pending
        : undefined;
    },
    claim(input) {
      return journal.transaction(() => {
        const head = latest(input.sourceKey);
        // Event identity deduplicates an operation even when presented for another source.
        const eventId = journalId("cloud-operation:" + input.operationId.toLowerCase());
        if (head.pending !== undefined || journal.hasEventIdentity(eventId)) return false;
        append(head, { ...input, outcome: "dispatch" }, eventId);
        return true;
      });
    },
    finish(sourceKey, operationId, outcome, verifiedRevision) {
      journal.transaction(() => {
        const head = latest(sourceKey);
        if (
          head.pending !== operationId ||
          head.record?.sourceKey !== sourceKey ||
          (outcome === "saved") !== (verifiedRevision !== undefined)
        )
          throw new Error("Invalid cloud document operation transition.");
        if (head.record.outcome === outcome) return;
        append(
          head,
          {
            ...head.record,
            outcome,
            ...(verifiedRevision === undefined ? {} : { verifiedRevision }),
          },
          randomUUID(),
        );
      });
    },
  };
}
