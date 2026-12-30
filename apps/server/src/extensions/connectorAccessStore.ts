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
  /**
   * Whether an installed server without a connection of its own, such as one
   * the person added by hand, may still carry the new-thread mark. Agent
   * access and earlier connector data stay refused for it.
   */
  readonly offerable?: (target: ConnectorAccessTarget) => boolean;
  readonly providerDestinations?: () => ReadonlyArray<{
    readonly id: ProviderInstanceId;
    readonly label: string;
  }>;
  /**
   * The person's mark to offer a server in every new thread. It sits
   * beside Agent access because the same people may change it, and it grants
   * nothing: Agent access still decides every call.
   */
  readonly newThreadOffers?: {
    readonly offered: (extensionId: string) => boolean;
    readonly set: (
      extensionId: string,
      offered: boolean,
      actor: EventActor,
    ) => "recorded" | "refused";
  };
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

  async modeFor(
    target: ConnectorAccessTarget,
    expectedBinding?: string,
  ): Promise<ConnectorAccessMode | undefined> {
    const choice = this.#choices.get(key(target));
    if (!choice?.mode || choice.mode === "off") return choice?.mode;
    // Selected documents bind even a single-use Ask approval to one specific account.
    if (choice.mode === "ask" && expectedBinding === undefined) return "ask";
    if (expectedBinding !== undefined && choice.binding !== expectedBinding) return "off";
    const connection = await this.#options.readConnection(target);
    // A stale Allow must never fall back to a Full access turn or an older
    // remembered Project approval on a newly connected account.
    if (this.#choices.get(key(target)) !== choice || connection?.binding === undefined)
      return "off";
    return choice.binding === connection.binding ? choice.mode : "off";
  }

  /**
   * Whether the person turned this connection's agent access Off. Read where
   * no wait is possible: an Allow kept for an account that changed since is
   * not counted here, as `modeFor` counts it.
   */
  turnedOff(target: ConnectorAccessTarget): boolean {
    return this.#choices.get(key(target))?.mode === "off";
  }

  admitsProviderHistory(binding: string, providerInstanceId: string): boolean {
    return this.providerModeForHistory(binding, providerInstanceId) === "allow";
  }

  providerModeForHistory(binding: string, providerInstanceId: string): ConnectorAccessMode {
    for (const choice of this.#choices.values()) {
      if (choice.binding === binding) return providerMode(choice, providerInstanceId);
    }
    return "off";
  }

  historyPolicyRevision(): number {
    return this.#revision;
  }

  async execute(
    request: ConnectorAccessRequest,
    actor: EventActor,
    retire: (target: ConnectorAccessTarget) => Promise<void>,
  ): Promise<ConnectorAccessView> {
    const found = await this.#options.readConnection(request);
    const marksOnly =
      found === undefined &&
      (request.kind === "read" || request.kind === "set-new-thread-offer") &&
      this.#options.offerable?.(request) === true;
    const connection = marksOnly ? {} : found;
    if (connection === undefined)
      return { kind: "refused", message: "This catalog connection is unavailable." };
    const { binding } = connection;
    const stored = this.#choices.get(key(request));
    if (request.kind === "read") return this.#view(request, stored, binding);
    if (request.kind === "set-new-thread-offer") {
      const offers = this.#options.newThreadOffers;
      if (offers === undefined)
        return { kind: "refused", message: "Offering a server in new threads is unavailable." };
      if (offers.set(request.extensionId, request.offered, actor) === "refused")
        return { kind: "refused", message: "This server cannot be offered in new threads." };
      return this.#view(request, stored, binding);
    }
    if (request.revision !== this.#revision || request.binding !== binding)
      return {
        kind: "refused",
        message: "This connection changed. Review its access and try again.",
      };
    if (request.kind === "set" && request.mode === "allow" && binding === undefined)
      return { kind: "refused", message: "Connect to an account or route before allowing access." };
    if (request.kind === "set" && stored?.mode === request.mode && stored.binding === binding)
      return this.#view(request, stored, binding);
    const previousChoice = stored?.binding === binding ? stored : undefined;
    let providerDestinations = previousChoice?.providerDestinations ?? [];
    let providerAskDestinations = previousChoice?.providerAskDestinations ?? [];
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
      const providerId = String(request.providerInstanceId);
      if (providerMode(previousChoice, providerId) === request.mode)
        return this.#view(request, stored, binding);
      const allowed = providerDestinations.filter((id) => String(id) !== providerId);
      const asked = providerAskDestinations.filter((id) => String(id) !== providerId);
      if (request.mode === "allow") allowed.push(request.providerInstanceId);
      if (request.mode === "ask") asked.push(request.providerInstanceId);
      providerDestinations = allowed;
      providerAskDestinations = asked;
      if (providerDestinations.length + providerAskDestinations.length > 128)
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
      ...(providerAskDestinations.length === 0 ? {} : { providerAskDestinations }),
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
    return this.#view(request, this.#choices.get(key(changed)), binding);
  }

  #view(
    target: ConnectorAccessTarget,
    stored: ConnectorAccessChanged | undefined,
    binding: string | undefined,
  ): ConnectorAccessView {
    const offers = this.#options.newThreadOffers;
    const destinations = binding === undefined ? undefined : this.#options.providerDestinations?.();
    return {
      kind: "access",
      ...(stored?.mode === undefined ? {} : { mode: stored.mode }),
      ...(binding === undefined ? {} : { binding }),
      revision: this.#revision,
      needsConfirmation:
        stored?.mode === "allow" && (binding === undefined || stored.binding !== binding),
      ...(offers === undefined ? {} : { offeredInNewThreads: offers.offered(target.extensionId) }),
      ...(destinations === undefined
        ? {}
        : {
            destinations: destinations.slice(0, 128).map(({ id, label }) => ({
              id,
              label,
              mode: providerMode(stored?.binding === binding ? stored : undefined, String(id)),
            })),
          }),
    };
  }
}

function providerMode(
  choice: ConnectorAccessChanged | undefined,
  providerId: string,
): ConnectorAccessMode {
  if (choice?.providerDestinations?.some((id) => String(id) === providerId)) return "allow";
  if (choice?.providerAskDestinations?.some((id) => String(id) === providerId)) return "ask";
  return "off";
}

function key(target: ConnectorAccessTarget): string {
  return JSON.stringify([target.extensionId, target.componentId]);
}
