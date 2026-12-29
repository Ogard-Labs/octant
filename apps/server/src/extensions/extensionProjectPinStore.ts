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
  EXTENSION_PROJECT_PIN_AGGREGATE,
  EXTENSION_PROJECT_PIN_EVENT_NAMES,
  decodeExtensionProjectOfferChanged,
  type ExtensionProjectOfferMode,
} from "@octant/contracts/extension-events";
import { Schema } from "effect";
import { readAggregateVersion } from "../persistence/folderlessThreadProjection";
import {
  readExtensionProjectOfferMode,
  readExtensionProjectOverrides,
  readExtensionProjectPins,
  readRawExtensionProjectOverridesForExtension,
} from "../persistence/extensionProjectPinProjection";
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

export interface ExtensionProjectPinStoreOptions {
  readonly journal: Pick<Journal, "append">;
  readonly connection: SqliteConnection;
  readonly uuid: () => string;
  readonly clock: () => string;
  readonly actor: EventActorValue;
}

export interface ExtensionProjectOfferChange {
  readonly extensionId: string;
  readonly mode: ExtensionProjectOfferMode;
}

/**
 * Per-Project automatic offer choices (`inherit`, `pin`, `suppress`).
 * A standing choice decides whether an installed connector or plugin is
 * automatically offered on Work and Code turns in one Project; it grants
 * nothing, since every tool call still asks or uses a remembered approval, and
 * explicit `@` selection still works under normal permission checks.
 */
export class ExtensionProjectPinStore {
  readonly #journal: Pick<Journal, "append">;
  readonly #connection: SqliteConnection;
  readonly #uuid: () => string;
  readonly #clock: () => string;
  readonly #actor: EventActorValue;

  constructor(options: ExtensionProjectPinStoreOptions) {
    this.#journal = options.journal;
    this.#connection = options.connection;
    this.#uuid = options.uuid;
    this.#clock = options.clock;
    this.#actor = decodeActor(options.actor);
  }

  /** The plugins pinned (`mode === "pin"`) to one Project, by extension id. */
  list(projectId: string): ReadonlyArray<string> {
    return readExtensionProjectPins(this.#connection, projectId).map((pin) => pin.extensionId);
  }

  /** The plugins suppressed (`mode === "suppress"`) from automatic offers in one Project. */
  listSuppressed(projectId: string): ReadonlyArray<string> {
    return readExtensionProjectOverrides(this.#connection, projectId)
      .filter((entry) => entry.mode === "suppress")
      .map((entry) => entry.extensionId);
  }

  listAll(): ReadonlyArray<{ readonly projectId: string; readonly extensionId: string }> {
    return readExtensionProjectPins(this.#connection);
  }

  listOverrides(projectId: string): ReadonlyArray<{
    readonly projectId: string;
    readonly extensionId: string;
    readonly mode: "pin" | "suppress";
  }> {
    return readExtensionProjectOverrides(this.#connection, projectId);
  }

  listAllOverrides(): ReadonlyArray<{
    readonly projectId: string;
    readonly extensionId: string;
    readonly mode: "pin" | "suppress";
  }> {
    return readExtensionProjectOverrides(this.#connection);
  }

  modeFor(projectId: string, extensionId: string): ExtensionProjectOfferMode {
    return readExtensionProjectOfferMode(this.#connection, projectId, extensionId);
  }

  aggregateVersion(projectId: string): number {
    try {
      const aggregateId = decodeAggregateId(projectId);
      return readAggregateVersion(this.#connection, EXTENSION_PROJECT_PIN_AGGREGATE, aggregateId);
    } catch {
      return 0;
    }
  }

  /**
   * Legacy boolean pin setter. `pinned: true` sets `"pin"`. `pinned: false`
   * unpins `"pin" -> "inherit"` and preserves `"suppress"` so older clients
   * never silently clear a suppression.
   */
  set(
    projectId: string,
    extensionId: string,
    pinned: boolean,
    actor?: EventActorValue,
  ): "recorded" | "refused" {
    if (pinned) return this.setMode(projectId, extensionId, "pin", actor);
    try {
      decodeExtensionProjectOfferChanged({ projectId, extensionId, mode: "inherit" });
    } catch {
      return "refused";
    }
    const current = this.modeFor(projectId, extensionId);
    if (current !== "pin") return "recorded";
    return this.setMode(projectId, extensionId, "inherit", actor);
  }

  /** `actor` is who made the change, resolved from the authenticated principal; absent means the person at this host. */
  setMode(
    projectId: string,
    extensionId: string,
    mode: ExtensionProjectOfferMode,
    actor?: EventActorValue,
  ): "recorded" | "refused" {
    let payload: ReturnType<typeof decodeExtensionProjectOfferChanged>;
    try {
      payload = decodeExtensionProjectOfferChanged({ projectId, extensionId, mode });
    } catch {
      return "refused";
    }
    return this.#appendSingleOffer(projectId, extensionId, mode, payload, actor)
      ? "recorded"
      : "refused";
  }

  /**
   * Conditionally commits 1–2 reviewed offer changes in a single atomic journal
   * append against the exact `expectedAggregateVersion` reviewed by the person.
   * Never retries conflicts: any intervening write (including change-away-and-back)
   * returns `"stale"` and writes zero events.
   */
  applyReviewedBatch(input: {
    readonly projectId: string;
    readonly expectedAggregateVersion: number;
    readonly changes: ReadonlyArray<ExtensionProjectOfferChange>;
    readonly actor?: EventActorValue;
  }): "recorded" | "stale" | "refused" {
    if (input.changes.length === 0 || input.changes.length > 2) return "refused";
    const seen = new Set<string>();
    const payloads: Array<ReturnType<typeof decodeExtensionProjectOfferChanged>> = [];
    let aggregateId: ReturnType<typeof decodeAggregateId>;
    let expectedVersion: ReturnType<typeof decodeAggregateVersion>;
    try {
      aggregateId = decodeAggregateId(input.projectId);
      expectedVersion = decodeAggregateVersion(input.expectedAggregateVersion);
      for (const change of input.changes) {
        if (seen.has(change.extensionId)) return "refused";
        seen.add(change.extensionId);
        payloads.push(
          decodeExtensionProjectOfferChanged({
            projectId: input.projectId,
            extensionId: change.extensionId,
            mode: change.mode,
          }),
        );
      }
    } catch {
      return "refused";
    }
    const currentVersion = readAggregateVersion(
      this.#connection,
      EXTENSION_PROJECT_PIN_AGGREGATE,
      aggregateId,
    );
    if (currentVersion !== input.expectedAggregateVersion) return "stale";
    const correlationId = decodeEventId(this.#uuid());
    const occurredAt = decodeTimestamp(this.#clock());
    const actor = input.actor ?? this.#actor;
    try {
      this.#journal.append({
        aggregate: { aggregateType: EXTENSION_PROJECT_PIN_AGGREGATE, aggregateId },
        expectedVersion,
        events: payloads.map((payload) => ({
          eventId: decodeEventId(this.#uuid()),
          eventName: decodeEventName(EXTENSION_PROJECT_PIN_EVENT_NAMES.offerChanged),
          eventVersion: 1,
          correlationId,
          actor,
          occurredAt,
          payload,
        })),
      });
      return "recorded";
    } catch (error) {
      if (error instanceof ConcurrencyConflict) return "stale";
      if (error instanceof JournalInputInvalid || error instanceof EventPayloadInvalid) {
        return "refused";
      }
      throw error;
    }
  }

  /** Clears both `pin` and `suppress` overrides for a plugin everywhere once it is uninstalled. */
  forgetExtension(extensionId: string): void {
    for (const override of readRawExtensionProjectOverridesForExtension(
      this.#connection,
      extensionId,
    )) {
      let payload: ReturnType<typeof decodeExtensionProjectOfferChanged>;
      try {
        payload = decodeExtensionProjectOfferChanged({
          projectId: override.projectId,
          extensionId,
          mode: "inherit",
        });
      } catch {
        continue;
      }
      this.#appendSingleOffer(override.projectId, extensionId, "inherit", payload, this.#actor, {
        skipIdempotencyCheck: true,
      });
    }
  }

  #appendSingleOffer(
    projectId: string,
    extensionId: string,
    mode: ExtensionProjectOfferMode,
    payload: unknown,
    actor: EventActorValue = this.#actor,
    options?: { readonly skipIdempotencyCheck?: boolean },
  ): boolean {
    const aggregateId = decodeAggregateId(projectId);
    for (let attempt = 0; attempt < MAX_APPEND_ATTEMPTS; attempt += 1) {
      if (options?.skipIdempotencyCheck !== true && this.modeFor(projectId, extensionId) === mode) {
        return true;
      }
      const expectedVersion = decodeAggregateVersion(
        readAggregateVersion(this.#connection, EXTENSION_PROJECT_PIN_AGGREGATE, aggregateId),
      );
      try {
        const eventId = decodeEventId(this.#uuid());
        this.#journal.append({
          aggregate: { aggregateType: EXTENSION_PROJECT_PIN_AGGREGATE, aggregateId },
          expectedVersion,
          events: [
            {
              eventId,
              eventName: decodeEventName(EXTENSION_PROJECT_PIN_EVENT_NAMES.offerChanged),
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
