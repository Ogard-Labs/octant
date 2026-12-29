import {
  AggregateId,
  AggregateVersion,
  EventActor,
  EventId,
  EventName,
  UtcTimestamp,
  type EventActor as EventActorValue,
} from "@octant/contracts";
import {
  EXTENSION_NEW_THREAD_OFFER_AGGREGATE,
  EXTENSION_NEW_THREAD_OFFER_EVENT_NAMES,
  decodeExtensionNewThreadOfferChanged,
} from "@octant/contracts/extension-events";
import { Schema } from "effect";
import { readAggregateVersion } from "../persistence/folderlessThreadProjection";
import {
  readExtensionNewThreadOffers,
  readRawExtensionNewThreadOffers,
} from "../persistence/extensionNewThreadOfferProjection";
import type { Journal } from "../persistence/journal";
import {
  ConcurrencyConflict,
  EventPayloadInvalid,
  JournalInputInvalid,
} from "../persistence/journalErrors";
import type { SqliteConnection } from "../persistence/sqlitePort";

const decodeActor = Schema.decodeUnknownSync(EventActor);
const decodeAggregateId = Schema.decodeUnknownSync(AggregateId);
const decodeAggregateVersion = Schema.decodeUnknownSync(AggregateVersion);
const decodeEventId = Schema.decodeUnknownSync(EventId);
const decodeEventName = Schema.decodeUnknownSync(EventName);
const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);

const MAX_APPEND_ATTEMPTS = 3;

export interface ExtensionNewThreadOfferStoreOptions {
  readonly journal: Pick<Journal, "append">;
  readonly connection: SqliteConnection;
  readonly uuid: () => string;
  readonly clock: () => string;
  readonly actor: EventActorValue;
}

/**
 * Connectors the person marked to be offered in every new Chat, Work and Code
 * thread. A thread copies the marks when it is created, so a change reaches
 * only threads started after it. A mark grants nothing: Agent access and
 * approvals decide every call as they do for a connector named with @. The
 * journal is the record; the projection answers.
 */
export class ExtensionNewThreadOfferStore {
  readonly #journal: Pick<Journal, "append">;
  readonly #connection: SqliteConnection;
  readonly #uuid: () => string;
  readonly #clock: () => string;
  readonly #actor: EventActorValue;

  constructor(options: ExtensionNewThreadOfferStoreOptions) {
    this.#journal = options.journal;
    this.#connection = options.connection;
    this.#uuid = options.uuid;
    this.#clock = options.clock;
    this.#actor = decodeActor(options.actor);
  }

  /** The marked connectors, by extension id. */
  list(): ReadonlyArray<string> {
    return readExtensionNewThreadOffers(this.#connection);
  }

  /** `actor` is who changed the mark, resolved from the authenticated principal; absent means the person at this host. */
  set(extensionId: string, offered: boolean, actor?: EventActorValue): "recorded" | "refused" {
    let payload: ReturnType<typeof decodeExtensionNewThreadOfferChanged>;
    try {
      payload = decodeExtensionNewThreadOfferChanged({ extensionId, offered });
    } catch {
      return "refused";
    }
    return this.#append(extensionId, offered, payload, actor) ? "recorded" : "refused";
  }

  /** Takes the mark away once the connector is uninstalled, so a reinstall starts unmarked. */
  forgetExtension(extensionId: string): void {
    if (!readRawExtensionNewThreadOffers(this.#connection).includes(extensionId)) return;
    let payload: ReturnType<typeof decodeExtensionNewThreadOfferChanged>;
    try {
      payload = decodeExtensionNewThreadOfferChanged({ extensionId, offered: false });
    } catch {
      return;
    }
    this.#append(extensionId, false, payload, this.#actor, { skipIdempotencyCheck: true });
  }

  #append(
    extensionId: string,
    offered: boolean,
    payload: unknown,
    actor: EventActorValue = this.#actor,
    options?: { readonly skipIdempotencyCheck?: boolean },
  ): boolean {
    const aggregateId = decodeAggregateId(extensionId);
    for (let attempt = 0; attempt < MAX_APPEND_ATTEMPTS; attempt += 1) {
      if (options?.skipIdempotencyCheck !== true && this.list().includes(extensionId) === offered) {
        return true;
      }
      const expectedVersion = decodeAggregateVersion(
        readAggregateVersion(this.#connection, EXTENSION_NEW_THREAD_OFFER_AGGREGATE, aggregateId),
      );
      try {
        const eventId = decodeEventId(this.#uuid());
        this.#journal.append({
          aggregate: { aggregateType: EXTENSION_NEW_THREAD_OFFER_AGGREGATE, aggregateId },
          expectedVersion,
          events: [
            {
              eventId,
              eventName: decodeEventName(EXTENSION_NEW_THREAD_OFFER_EVENT_NAMES.changed),
              eventVersion: 1,
              correlationId: eventId,
              actor,
              occurredAt: decodeTimestamp(this.#clock()),
              payload,
            },
          ],
        });
        return true;
      } catch (error) {
        if (error instanceof ConcurrencyConflict) continue;
        if (error instanceof JournalInputInvalid || error instanceof EventPayloadInvalid) {
          return false;
        }
        throw error;
      }
    }
    return false;
  }
}
