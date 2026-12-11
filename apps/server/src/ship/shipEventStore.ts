import {
  SHIP_AGGREGATE_TYPE,
  SHIP_EVENT_NAMES,
  ShipReceipt,
  ShipTarget,
  type EventEnvelope,
  type ShipReceipt as ShipReceiptValue,
  type ShipTarget as ShipTargetValue,
  type UtcTimestamp,
} from "@octant/contracts";
import { Schema } from "effect";
import type { EventRegistry } from "../persistence/eventRegistry";
import type { Journal } from "../persistence/journal";

/**
 * The journal frames a ship writes.
 *
 * Both outcomes are recorded. What was published, to which target, at which
 * revision, and on whose decision has to be answerable afterwards — and so does
 * what was refused, because "it did not publish and nobody knows why" is the
 * failure this record exists to prevent.
 */
export const ShipTargetChanged = Schema.Struct({ target: ShipTarget });
export const ShipRecorded = Schema.Struct({ receipt: ShipReceipt });

const decodeTargetChanged = Schema.decodeUnknownSync(ShipTargetChanged);
const decodeShipRecorded = Schema.decodeUnknownSync(ShipRecorded);

const REPLAY_BATCH_SIZE = 1_000;
const MAX_RETAINED_RECEIPTS = 500;

export function registerShipEvents(registry: EventRegistry): EventRegistry {
  return registry
    .register(SHIP_EVENT_NAMES.targetChanged, 1, ShipTargetChanged)
    .register(SHIP_EVENT_NAMES.shipped, 1, ShipRecorded);
}

export type ShipJournalPort = Pick<Journal, "append" | "replayAggregateType">;

export interface ShipEventStoreOptions {
  readonly journal: ShipJournalPort;
  readonly uuid: () => string;
  readonly clock: () => UtcTimestamp;
  readonly actor: { readonly kind: "system" | "local-user"; readonly actorId: string };
}

/**
 * Durable journaled projection for ship targets and receipts.
 *
 * Construction replays every `ship-target` aggregate event from the event
 * journal so configured targets, enablement, credential references, and ship
 * receipts survive host restarts idempotently. Each aggregate tracks its latest
 * committed journal version so sequential target updates and ship receipts on
 * the same target carry the exact `expectedVersion` the journal requires.
 * In-memory views advance only after `journal.append` commits.
 */
export class ShipEventStore {
  readonly #options: ShipEventStoreOptions;
  readonly #targets = new Map<string, ShipTargetValue>();
  readonly #receipts: Array<ShipReceiptValue> = [];
  readonly #receiptIds = new Set<string>();
  readonly #aggregateVersions = new Map<string, number>();

  constructor(options: ShipEventStoreOptions) {
    this.#options = options;
    this.#rebuild();
  }

  listTargets(): ReadonlyArray<ShipTargetValue> {
    return [...this.#targets.values()];
  }

  listReceipts(targetId?: string): ReadonlyArray<ShipReceiptValue> {
    if (targetId === undefined) return [...this.#receipts];
    return this.#receipts.filter((receipt) => String(receipt.targetId) === targetId);
  }

  /**
   * No-op before commit: durable state advances inside {@link append} once the
   * journal commits the `ship-target-changed@1` event.
   */
  writeTarget(_target: ShipTargetValue): void {
    // Intentionally empty: the in-memory map updates only after journal commit.
  }

  append(input: {
    readonly aggregateId: string;
    readonly eventName: string;
    readonly payload: unknown;
  }): void {
    const expectedVersion = this.#aggregateVersions.get(input.aggregateId) ?? 0;
    const eventId = this.#options.uuid();
    const committed = this.#options.journal.append({
      aggregate: { aggregateType: SHIP_AGGREGATE_TYPE, aggregateId: input.aggregateId },
      expectedVersion,
      events: [
        {
          eventId,
          eventName: input.eventName,
          eventVersion: 1,
          correlationId: eventId,
          actor: this.#options.actor,
          occurredAt: this.#options.clock(),
          payload: input.payload,
        },
      ],
    });
    for (const envelope of committed.events) {
      this.#apply(envelope);
    }
  }

  #rebuild(): void {
    let afterSequence = 0;
    for (;;) {
      const batch = this.#options.journal.replayAggregateType({
        aggregateType: SHIP_AGGREGATE_TYPE,
        afterSequence,
        limit: REPLAY_BATCH_SIZE,
      });
      if (batch.length === 0) return;
      for (const envelope of batch) {
        afterSequence = envelope.globalSequence;
        this.#apply(envelope);
      }
      if (batch.length < REPLAY_BATCH_SIZE) return;
    }
  }

  #apply(envelope: EventEnvelope): void {
    if (envelope.aggregateType !== SHIP_AGGREGATE_TYPE || envelope.eventVersion !== 1) return;
    const aggregateId = String(envelope.aggregateId);
    const knownVersion = this.#aggregateVersions.get(aggregateId) ?? 0;
    if (envelope.aggregateVersion > knownVersion) {
      this.#aggregateVersions.set(aggregateId, envelope.aggregateVersion);
    }

    if (envelope.eventName === SHIP_EVENT_NAMES.targetChanged) {
      const { target } = decodeTargetChanged(envelope.payload);
      const id = String(target.id);
      const retained = this.#targets.get(id);
      if (retained === undefined || target.version > retained.version) {
        this.#targets.set(id, target);
      }
      return;
    }

    if (envelope.eventName === SHIP_EVENT_NAMES.shipped) {
      const { receipt } = decodeShipRecorded(envelope.payload);
      const receiptId = String(receipt.receiptId);
      if (this.#receiptIds.has(receiptId)) return;
      this.#receiptIds.add(receiptId);
      this.#receipts.push(receipt);
      if (this.#receipts.length > MAX_RETAINED_RECEIPTS) {
        const evicted = this.#receipts.shift();
        if (evicted !== undefined) this.#receiptIds.delete(String(evicted.receiptId));
      }
    }
  }
}
