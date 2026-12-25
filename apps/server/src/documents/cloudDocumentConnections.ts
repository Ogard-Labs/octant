import { randomUUID } from "node:crypto";
import { CloudDocumentConnection } from "@octant/contracts/cloud-documents";
import { Option, Schema } from "effect";
import { deterministicUuid } from "../deterministicUuid";
import type { Journal } from "../persistence/journal";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import { scopeKey } from "./cloudDocumentAuthority";
import type { CloudDocumentScope } from "./cloudDocumentTypes";

const MAX_CONNECTIONS = 32;
const Binding = Schema.Struct({
  connectionId: CloudDocumentConnection.fields.connectionId.check(Schema.isPattern(/^[a-f0-9-]+$/)),
  generation: Schema.Int.check(Schema.isGreaterThan(0)),
  libraryId: CloudDocumentConnection.fields.libraryId,
});
export type ConnectionBinding = typeof Binding.Type;
const readBinding = Schema.decodeUnknownOption(Binding, { onExcessProperty: "error" });

export const CLOUD_DOCUMENT_CONNECTIONS_UPDATED = "cloud-document.connections-updated";
export const CloudDocumentConnectionsUpdated = Schema.Struct({
  bindings: Schema.Array(Binding).check(Schema.isMaxLength(MAX_CONNECTIONS)),
  cleanup: Schema.Array(Binding.fields.connectionId),
});
const decode = Schema.decodeUnknownSync(CloudDocumentConnectionsUpdated);

/** Store only scoped references. The broker proves the current grant on every use. */
export function createCloudDocumentConnections(journal: Journal) {
  function latest(scope: CloudDocumentScope) {
    const aggregate = {
      aggregateType: "cloud-document-connections",
      aggregateId: deterministicUuid("cloud-document-connections:" + scopeKey(scope)),
    };
    const event = journal.latestAggregateEvent(aggregate);
    return {
      aggregate,
      expectedVersion: event?.aggregateVersion ?? 0,
      ...(event === undefined ? { bindings: [], cleanup: [] } : decode(event.payload)),
    };
  }

  type Head = ReturnType<typeof latest>;
  function append(
    { aggregate, expectedVersion }: Head,
    payload: typeof CloudDocumentConnectionsUpdated.Type,
    eventId: string = randomUUID(),
  ) {
    journal.append({
      aggregate,
      expectedVersion,
      events: [
        {
          eventId,
          eventName: CLOUD_DOCUMENT_CONNECTIONS_UPDATED,
          eventVersion: 1,
          correlationId: randomUUID(),
          actor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
          occurredAt: new Date().toISOString(),
          payload,
        },
      ],
    });
  }
  function update(
    scope: CloudDocumentScope,
    previous: string | undefined,
    next: ConnectionBinding | undefined,
    expired = false,
  ) {
    return journal.transaction(() => {
      const head = latest(scope);
      const { bindings, cleanup } = head;
      const index =
        previous === undefined
          ? bindings.length
          : bindings.findIndex((b) => b.connectionId === previous);
      if (index < 0 || index >= MAX_CONNECTIONS || (!previous && !next)) return false;
      // A delayed consent cannot bring back a retired grant, including after restart.
      const eventId =
        next === undefined
          ? randomUUID()
          : deterministicUuid(
              `cloud-document-binding:${head.aggregate.aggregateId}:${next.connectionId}`,
            );
      if (next && (journal.hasEventIdentity(eventId) || cleanup.includes(next.connectionId)))
        return false;
      const updated = [...bindings];
      if (next) updated[index] = next;
      else updated.splice(index, 1);
      append(
        head,
        { bindings: updated, cleanup: previous && !expired ? [...cleanup, previous] : cleanup },
        eventId,
      );
      return true;
    });
  }
  return {
    pending: (scope: CloudDocumentScope) => latest(scope).cleanup,
    forget(scope: CloudDocumentScope, id: string) {
      const head = latest(scope);
      if (head.cleanup.includes(id))
        append(head, {
          bindings: head.bindings,
          cleanup: head.cleanup.filter((entry) => entry !== id),
        });
    },
    discard(scope: CloudDocumentScope, id: string) {
      const head = latest(scope);
      if (!head.cleanup.includes(id) && !head.bindings.some((b) => b.connectionId === id))
        append(head, { bindings: head.bindings, cleanup: [...head.cleanup, id] });
    },
    expire: (scope: CloudDocumentScope, id: string) => update(scope, id, undefined, true),
    list: (scope: CloudDocumentScope): ReadonlyArray<ConnectionBinding> => latest(scope).bindings,
    replace(scope: CloudDocumentScope, binding: ConnectionBinding, replaces?: string) {
      const parsed = readBinding(binding);
      return Option.isSome(parsed) && update(scope, replaces, parsed.value);
    },
    remove: (scope: CloudDocumentScope, connectionId: string) =>
      update(scope, connectionId, undefined),
  };
}
