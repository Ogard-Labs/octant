import type { EventActor, ProviderInstanceId, UtcTimestamp } from "@octant/contracts";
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
  readonly providerDestinations?: () => ReadonlyArray<{
    readonly id: ProviderInstanceId;
    readonly label: string;
  }>;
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

  admitsProviderHistory(binding: string, providerInstanceId: string): boolean {
    for (const choice of this.#choices.values()) {
      if (
        choice.binding === binding &&
        choice.providerDestinations?.some((provider) => String(provider) === providerInstanceId)
      )
        return true;
    }
    return false;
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
    if (request.kind === "set" && request.mode === "allow" && binding === undefined)
      return { kind: "refused", message: "Connect to an account or route before allowing access." };
    if (request.kind === "set" && stored?.mode === request.mode && stored.binding === binding)
      return this.#view(stored, binding);
    const previousDestinations =
      stored?.binding === binding ? (stored?.providerDestinations ?? []) : [];
    let providerDestinations = previousDestinations;
    if (request.kind === "set-provider-destination") {
      if (stored?.mode === "allow" && stored.binding !== binding)
        return {
          kind: "refused",
          message: "Choose agent access for the changed connection first.",
        };
      if (
        this.#options
          .providerDestinations?.()
          .some(({ id }) => String(id) === String(request.providerInstanceId)) !== true
      )
        return { kind: "refused", message: "This provider is unavailable." };
      const existing = previousDestinations.some(
        (id) => String(id) === String(request.providerInstanceId),
      );
      if (existing === request.allowed) return this.#view(stored, binding);
      providerDestinations = request.allowed
        ? [...previousDestinations, request.providerInstanceId]
        : previousDestinations.filter((id) => String(id) !== String(request.providerInstanceId));
      if (providerDestinations.length > 128)
        return { kind: "refused", message: "Remove a provider destination before adding another." };
    }

    const { extensionId, componentId } = request;
    const mode = request.kind === "set" ? request.mode : stored?.mode;
    const changed: ConnectorAccessChanged = {
      extensionId,
      componentId,
      ...(mode === undefined ? {} : { mode }),
      ...(binding === undefined ? {} : { binding }),
      ...(providerDestinations.length === 0 ? {} : { providerDestinations }),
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
    if (request.kind === "set") await retire(changed);
    return this.#view(this.#choices.get(key(changed)), binding);
  }

  #view(
    stored: ConnectorAccessChanged | undefined,
    binding: string | undefined,
  ): ConnectorAccessView {
    const destinations = binding === undefined ? undefined : this.#options.providerDestinations?.();
    return {
      kind: "access",
      ...(stored?.mode === undefined ? {} : { mode: stored.mode }),
      ...(binding === undefined ? {} : { binding }),
      revision: this.#revision,
      needsConfirmation:
        stored?.mode === "allow" && (binding === undefined || stored.binding !== binding),
      ...(destinations === undefined
        ? {}
        : {
            destinations: destinations.slice(0, 128).map(({ id, label }) => ({
              id,
              label,
              allowed:
                stored?.binding === binding &&
                stored?.providerDestinations?.some(
                  (provider) => String(provider) === String(id),
                ) === true,
            })),
          }),
    };
  }
}

function key(target: ConnectorAccessTarget): string {
  return JSON.stringify([target.extensionId, target.componentId]);
}
