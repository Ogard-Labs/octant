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
  bindingDigest: digest,
  originalKey: Schema.optional(digest),
  originalBindingDigest: Schema.optional(digest),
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

/** A capture can outlive a crash between the receipt and private cleanup. */
export function cloudOperationSettled(journal: Journal, operationId: string) {
  const receipt = journal.latestAggregateEvent({
    aggregateType: "cloud-document-operation",
    aggregateId: journalId("cloud-receipt:" + operationId),
  });
  if (!receipt) return false;
  const record = decode(receipt.payload);
  return (
    record.operationId === operationId &&
    (record.outcome === "conflict" || record.outcome === "refused" || record.outcome === "saved")
  );
}

/** Both sides of a copy point to one operation. Only its receipt releases the barriers. */
export function createCloudDocumentJournal(journal: Journal): CloudDocumentJournal {
  function latest(key: string) {
    const aggregate = {
      aggregateType: "cloud-document-operation",
      aggregateId: journalId(key),
    };
    const event = journal.latestAggregateEvent(aggregate);
    const record = event && decode(event.payload);
    return { record, aggregate, expectedVersion: event?.aggregateVersion ?? 0 };
  }

  function sourceHead(sourceKey: string) {
    const head = latest("cloud-source:" + sourceKey);
    const receipt = head.record && latest("cloud-receipt:" + head.record.operationId);
    const state = receipt?.record ?? head.record;
    const pending =
      state?.outcome === "dispatch" || state?.outcome === "unconfirmed"
        ? state.operationId
        : undefined;
    return { ...head, receipt, pending };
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
    pending(sourceKey, scopeDigest, target) {
      const head = sourceHead(sourceKey);
      if (scopeDigest !== undefined && head.record?.scopeDigest !== scopeDigest) return;
      if (target) {
        const { record } = head;
        if (!record || (target.kind !== undefined && record.kind !== target.kind)) return;
        const binding =
          sourceKey === record.originalKey ? record.originalBindingDigest : record.bindingDigest;
        if (binding !== target.bindingDigest) return;
      }
      return head.pending;
    },
    recorded(operationId, scopeDigest, bindingDigest, sourceKey) {
      // A restart may leave only dispatch. A receipt, when present, owns
      // the bindings that verified this operation after any reconnect.
      const receipt = latest("cloud-receipt:" + operationId).record;
      const record =
        receipt ?? (sourceKey ? latest("cloud-source:" + sourceKey).record : undefined);
      if (
        record?.operationId !== operationId ||
        record.scopeDigest !== scopeDigest ||
        (record.bindingDigest !== bindingDigest && record.originalBindingDigest !== bindingDigest)
      )
        return undefined;
      // Creation has no original selection to retain. Its destination receipt
      // can resolve a lost conflict reply without keeping the proposed content.
      if (record.kind === "create" && record.outcome === "conflict")
        return { kind: "create", outcome: "conflict" };
      const peer =
        record.bindingDigest === bindingDigest
          ? record.originalBindingDigest
          : record.bindingDigest;
      const target =
        record.kind === "copy"
          ? peer && { kind: record.kind, peerBindingDigest: peer }
          : { kind: record.kind };
      if (!target) return undefined;
      if (target.kind === "copy" && record.outcome === "conflict")
        return { ...target, outcome: "conflict" };
      if (record.outcome === "dispatch" || record.outcome === "unconfirmed")
        return { ...target, outcome: "unconfirmed" };
      if (record.outcome === "refused") return { ...target, outcome: "refused" };
      if (record.outcome !== "saved" || !record.verifiedRevision) return undefined;
      return { ...target, outcome: "saved", verifiedRevision: record.verifiedRevision };
    },
    claim(input) {
      return journal.transaction(() => {
        if (
          (input.kind === "copy") !== (input.originalKey !== undefined) ||
          (input.kind === "copy") !== (input.originalBindingDigest !== undefined) ||
          input.originalKey === input.sourceKey
        )
          return false;
        const head = sourceHead(input.sourceKey);
        const original = input.originalKey && sourceHead(input.originalKey);
        // Event identity deduplicates an operation even when presented for another source.
        const eventId = journalId("cloud-operation:" + input.operationId.toLowerCase());
        if (
          head.pending !== undefined ||
          (original && original.pending !== undefined) ||
          journal.hasEventIdentity(eventId)
        )
          return false;
        append(head, { ...input, outcome: "dispatch" }, eventId);
        if (original) append(original, { ...input, outcome: "dispatch" }, randomUUID());
        return true;
      });
    },
    finish(sourceKey, operationId, outcome, verifiedRevision, verifiedBindings) {
      journal.transaction(() => {
        const head = sourceHead(sourceKey);
        if (
          !head.receipt ||
          head.pending !== operationId ||
          head.record?.sourceKey !== sourceKey ||
          (outcome === "saved") !== (verifiedRevision !== undefined) ||
          (verifiedBindings &&
            (outcome !== "saved" ||
              (head.record.kind === "copy") !==
                (verifiedBindings.originalBindingDigest !== undefined)))
        )
          throw new Error("Invalid cloud document operation transition.");
        if (head.receipt.record?.outcome === outcome) return;
        append(
          head.receipt,
          {
            ...head.record,
            // Dispatch retains the initial bindings. Replay must match the live
            // grants that verified the result, including after reconnect.
            ...verifiedBindings,
            outcome,
            ...(verifiedRevision === undefined ? {} : { verifiedRevision }),
          },
          randomUUID(),
        );
      });
    },
  };
}
