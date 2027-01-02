import type { EventActor, UtcTimestamp } from "@octant/contracts";
import {
  BLOCKED_TOOLS_AGGREGATE_TYPE,
  PROVIDER_SERVER_OFF_SET,
  PROVIDER_TOOL_BLOCKED_SET,
  ProviderServerOffSet,
  ProviderToolBlockedSet,
  decodeBlockedToolsResult,
  decodeBlockedToolsSettings,
  type BlockableToolProvider,
  type BlockedToolsCommand,
  type BlockedToolsResult,
  type BlockedToolsSettings,
  type ProviderServerOff,
  type SwitchableServerProvider,
} from "@octant/contracts/blocked-tools";
import { blockedToolRefusal } from "@octant/domain";
import { Schema } from "effect";
import type { EventRegistry } from "../persistence/eventRegistry";
import type { Journal } from "../persistence/journal";
import { ConcurrencyConflict } from "../persistence/journalErrors";
import { replayAggregateTypesInOrder } from "../persistence/journalHydration";

/** The one aggregate the host's blocked tools live in. */
const BLOCKED_TOOLS_AGGREGATE_ID = "00000000-0000-4000-8000-0000000000db";
const MAX_BLOCKED_TOOLS = 256;
const OCTANT_OWN_SERVER = "octant";

/** One blocked tool as the host keeps it, whichever part of an answer it is told in. */
type HeldBlockedTool = Pick<ProviderToolBlockedSet, "provider" | "tool">;

const decodeSet = Schema.decodeUnknownSync(ProviderToolBlockedSet);
const decodeServerSet = Schema.decodeUnknownSync(ProviderServerOffSet);

export function registerBlockedToolsEvents(registry: EventRegistry): EventRegistry {
  return registry
    .register(PROVIDER_TOOL_BLOCKED_SET, 1, ProviderToolBlockedSet)
    .register(PROVIDER_SERVER_OFF_SET, 1, ProviderServerOffSet);
}

export interface BlockedToolsServiceDependencies {
  readonly journal: Pick<Journal, "append" | "replayAggregateType">;
  readonly uuid: () => string;
  readonly clock: () => UtcTimestamp;
  readonly actor: EventActor;
}

/**
 * The provider tools a person blocked in Settings › Permissions › Blocked
 * tools, per provider and per host. Every session of that provider starts
 * with them blocked, at every level and with or without Strict; the list is
 * empty until the person adds to it. It also holds the provider's own MCP
 * servers the person turned off for Octant in Settings › MCP servers. Every
 * change is journaled with who made it.
 */
export class BlockedToolsService {
  readonly #dependencies: BlockedToolsServiceDependencies;
  #tools: ReadonlyArray<HeldBlockedTool> = [];
  #serversOff: ReadonlyArray<ProviderServerOff> = [];
  #version = 0;
  #updatedAt: UtcTimestamp | undefined;

  constructor(dependencies: BlockedToolsServiceDependencies) {
    this.#dependencies = dependencies;
    for (const envelope of replayAggregateTypesInOrder(this.#dependencies.journal, [
      BLOCKED_TOOLS_AGGREGATE_TYPE,
    ])) {
      if (envelope.eventName === PROVIDER_TOOL_BLOCKED_SET) {
        this.#apply(decodeSet(envelope.payload));
      } else if (envelope.eventName === PROVIDER_SERVER_OFF_SET) {
        this.#applyServer(decodeServerSet(envelope.payload));
      }
      this.#version = envelope.aggregateVersion;
      this.#updatedAt = envelope.occurredAt;
    }
  }

  /** The names a session of this provider starts with blocked, read at each launch. */
  toolsFor(provider: BlockableToolProvider): ReadonlyArray<string> {
    return this.#tools.filter((entry) => entry.provider === provider).map((entry) => entry.tool);
  }

  /** The provider's own servers a session starts without, read at each launch. */
  serversOffFor(provider: BlockableToolProvider): ReadonlyArray<string> {
    return this.#serversOff
      .filter((entry) => entry.provider === provider)
      .map((entry) => entry.serverName);
  }

  settings(): BlockedToolsSettings {
    return decodeBlockedToolsSettings({
      kind: "blocked-tools-settings",
      tools: this.#tools.filter((entry) => entry.provider !== "octant-harness"),
      harnessTools: this.toolsFor("octant-harness"),
      serversOff: this.#serversOff,
      version: this.#version,
      ...(this.#updatedAt === undefined ? {} : { updatedAt: this.#updatedAt }),
    });
  }

  /** `actor` is the paired device that asked; absent, the change is the local person's. */
  change(command: BlockedToolsCommand, actor?: EventActor): BlockedToolsResult {
    if (command.expectedVersion !== this.#version) {
      return refused("stale-version", "The blocked tools changed since you read them.");
    }
    if (command.kind === "set-provider-server-off") return this.#changeServer(command, actor);
    const blocked = this.#tools.some(
      (entry) => entry.provider === command.provider && entry.tool === command.tool,
    );
    if (blocked === command.blocked) {
      return refused("no-change", "That tool is already set that way.");
    }
    if (command.blocked) {
      const refusal = blockedToolRefusal(command.provider, command.tool);
      if (refusal !== undefined) return refused("unsupported", refusal);
      if (this.#tools.length >= MAX_BLOCKED_TOOLS) {
        return refused("unsupported", `At most ${MAX_BLOCKED_TOOLS} tools can be blocked.`);
      }
    }
    const payload: ProviderToolBlockedSet = {
      provider: command.provider,
      tool: command.tool,
      blocked: command.blocked,
    };
    return this.#record(PROVIDER_TOOL_BLOCKED_SET, payload, () => this.#apply(payload), actor);
  }

  #changeServer(
    command: Extract<BlockedToolsCommand, { readonly kind: "set-provider-server-off" }>,
    actor: EventActor | undefined,
  ): BlockedToolsResult {
    const off = this.#serversOff.some(
      (entry) => entry.provider === command.provider && entry.serverName === command.serverName,
    );
    if (off === command.off) {
      return refused("no-change", "That server is already set that way.");
    }
    // Octant's own tools reach Claude Code as a server by this name, so a deny
    // entry for it would take them away from every thread.
    if (command.off && command.serverName === OCTANT_OWN_SERVER) {
      return refused("unsupported", "Octant's own tools use this name, so it stays on.");
    }
    if (command.off && this.#serversOff.length >= MAX_BLOCKED_TOOLS) {
      return refused("unsupported", `At most ${MAX_BLOCKED_TOOLS} servers can be turned off.`);
    }
    const payload: ProviderServerOffSet = {
      provider: command.provider,
      serverName: command.serverName,
      off: command.off,
    };
    return this.#record(PROVIDER_SERVER_OFF_SET, payload, () => this.#applyServer(payload), actor);
  }

  #record(
    eventName: string,
    payload: ProviderToolBlockedSet | ProviderServerOffSet,
    apply: () => void,
    actor: EventActor | undefined,
  ): BlockedToolsResult {
    const occurredAt = this.#dependencies.clock();
    try {
      this.#dependencies.journal.append({
        aggregate: {
          aggregateType: BLOCKED_TOOLS_AGGREGATE_TYPE,
          aggregateId: BLOCKED_TOOLS_AGGREGATE_ID,
        },
        expectedVersion: this.#version,
        events: [
          {
            eventId: this.#dependencies.uuid(),
            eventName,
            eventVersion: 1,
            correlationId: this.#dependencies.uuid(),
            actor: actor ?? this.#dependencies.actor,
            occurredAt,
            payload,
          },
        ],
      });
    } catch (error) {
      if (error instanceof ConcurrencyConflict) {
        return refused("stale-version", "The blocked tools changed since you read them.");
      }
      throw error;
    }
    apply();
    this.#version += 1;
    this.#updatedAt = occurredAt;
    return decodeBlockedToolsResult({ kind: "blocked-tools-settings", settings: this.settings() });
  }

  #apply(event: ProviderToolBlockedSet): void {
    const others = this.#tools.filter(
      (entry) => !(entry.provider === event.provider && entry.tool === event.tool),
    );
    this.#tools = event.blocked
      ? [...others, { provider: event.provider, tool: event.tool }]
      : others;
  }

  #applyServer(event: ProviderServerOffSet): void {
    const others = this.#serversOff.filter(
      (entry) => !(entry.provider === event.provider && entry.serverName === event.serverName),
    );
    this.#serversOff = event.off
      ? [...others, { provider: event.provider, serverName: event.serverName }]
      : others;
  }
}

function refused(
  reason: "malformed" | "stale-version" | "unauthorized" | "no-change" | "unsupported",
  message: string,
): BlockedToolsResult {
  return decodeBlockedToolsResult({ kind: "blocked-tools-refused", reason, message });
}
