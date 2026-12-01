import type { EventActor, UtcTimestamp } from "@octant/contracts";
import {
  CONNECTOR_ACCESS_AGGREGATE,
  CONNECTOR_ACCESS_CHANGED,
  ConnectorAccessChanged,
  type ConnectorAccessMode,
} from "@octant/contracts/extension-events";
import type { ConnectorAccessRequest, ConnectorAccessView } from "@octant/contracts/extension-rpc";
import { Schema } from "effect";
import type { Journal } from "../persistence/journal";
import { ConcurrencyConflict } from "../persistence/journalErrors";
import { replayAggregateTypesInOrder } from "../persistence/journalHydration";

const CONNECTOR_ACCESS_AGGREGATE_ID = "e7700000-0000-4000-8000-000000000002";
const decodeChanged = Schema.decodeUnknownSync(ConnectorAccessChanged);

export interface ConnectorAccessTarget {
  readonly extensionId: string;
  readonly componentId: string;
}

interface ConnectorAccessStoreOptions {
  readonly journal: Pick<Journal, "append" | "replayAggregateType">;
  readonly now: () => UtcTimestamp;
  readonly uuid: () => string;
  /** Undefined for a route outside the catalog, or a missing installed component. */
  readonly readConnection: (
    target: ConnectorAccessTarget,
  ) => Promise<{ readonly binding?: string } | undefined>;
}

/** The only persisted facts are the choice and the digest of the connection the owner saw. */
export class ConnectorAccessStore {
  readonly #options: ConnectorAccessStoreOptions;
  readonly #choices = new Map<string, ConnectorAccessChanged>();
  #revision = 0;

  constructor(options: ConnectorAccessStoreOptions) {
    this.#options = options;
    for (const event of replayAggregateTypesInOrder(options.journal, [
      CONNECTOR_ACCESS_AGGREGATE,
    ])) {
      if (
        event.aggregateId !== CONNECTOR_ACCESS_AGGREGATE_ID ||
        event.eventName !== CONNECTOR_ACCESS_CHANGED
      )
        continue;
      const changed = decodeChanged(event.payload);
      this.#choices.set(key(changed), changed);
      this.#revision = event.aggregateVersion;
    }
  }

  async modeFor(target: ConnectorAccessTarget): Promise<ConnectorAccessMode | undefined> {
    const choice = this.#choices.get(key(target));
    if (choice?.mode !== "allow") return choice?.mode;
    const connection = await this.#options.readConnection(target);
    // A stale Allow must never fall back to a Full access turn or an older
    // remembered Project approval on a newly connected account.
    if (this.#choices.get(key(target)) !== choice || connection?.binding === undefined)
      return "off";
    return choice.binding === connection.binding ? "allow" : "off";
  }

  async execute(
    request: ConnectorAccessRequest,
    actor: EventActor,
    retire: (target: ConnectorAccessTarget) => Promise<void>,
  ): Promise<ConnectorAccessView> {
    const connection = await this.#options.readConnection(request);
    if (connection === undefined)
      return { kind: "refused", message: "This catalog connection is unavailable." };
    const { binding } = connection;
    const stored = this.#choices.get(key(request));
    if (request.kind === "read") return this.#view(stored, binding);
    if (request.revision !== this.#revision || request.binding !== binding)
      return {
        kind: "refused",
        message: "This connection changed. Review its access and try again.",
      };
    if (request.mode === "allow" && binding === undefined)
      return { kind: "refused", message: "Connect to an account or route before allowing access." };
    if (stored?.mode === request.mode && stored.binding === binding)
      return this.#view(stored, binding);

    const { extensionId, componentId, mode } = request;
    const changed: ConnectorAccessChanged = {
      extensionId,
      componentId,
      mode,
      ...(binding === undefined ? {} : { binding }),
    };
    try {
      this.#options.journal.append({
        aggregate: {
          aggregateType: CONNECTOR_ACCESS_AGGREGATE,
          aggregateId: CONNECTOR_ACCESS_AGGREGATE_ID,
        },
        expectedVersion: this.#revision,
        events: [
          {
            eventId: this.#options.uuid(),
            eventName: CONNECTOR_ACCESS_CHANGED,
            eventVersion: 1,
            correlationId: this.#options.uuid(),
            occurredAt: this.#options.now(),
            actor,
            payload: changed,
          },
        ],
      });
    } catch (error) {
      if (error instanceof ConcurrencyConflict)
        return {
          kind: "refused",
          message: "This connection changed. Review its access and try again.",
        };
      throw error;
    }
    this.#revision += 1;
    this.#choices.set(key(changed), changed);
    await retire(changed);
    return this.#view(this.#choices.get(key(changed)), binding);
  }

  #view(
    stored: ConnectorAccessChanged | undefined,
    binding: string | undefined,
  ): ConnectorAccessView {
    return {
      kind: "access",
      ...(stored === undefined ? {} : { mode: stored.mode }),
      ...(binding === undefined ? {} : { binding }),
      revision: this.#revision,
      needsConfirmation:
        stored?.mode === "allow" && (binding === undefined || stored.binding !== binding),
    };
  }
}

function key(target: ConnectorAccessTarget): string {
  return JSON.stringify([target.extensionId, target.componentId]);
}
