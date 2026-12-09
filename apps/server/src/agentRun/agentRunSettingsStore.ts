import {
  AggregateId,
  AggregateVersion,
  CorrelationId,
  EventActor,
  EventId,
  DEFAULT_AGENT_RUN_CREATION_POSTURE,
  decodeAgentRunPolicySettings,
  type AgentRunConcurrency,
  type PlaybookLimits,
  type HostResourcePolicy,
  type AgentRunPolicySettings,
  type AgentRunSelectableCreationPosture,
} from "@octant/contracts";
import { effectiveKeepAwakePolicy } from "@octant/domain";
import { Schema } from "effect";
import type { Journal } from "../persistence/journal";
import { ConcurrencyConflict } from "../persistence/journalErrors";

const decodeAggregateId = Schema.decodeUnknownSync(AggregateId);
const decodeAggregateVersion = Schema.decodeUnknownSync(AggregateVersion);
const decodeActor = Schema.decodeUnknownSync(EventActor);
const decodeCorrelationId = Schema.decodeUnknownSync(CorrelationId);
const decodeEventId = Schema.decodeUnknownSync(EventId);

export const AGENT_RUN_SETTINGS_AGGREGATE_TYPE = "agent-run-settings";
export const AGENT_RUN_SETTINGS_UPDATED = "agent-run-settings.updated@1";
export const AGENT_RUN_SETTINGS_AGGREGATE_ID = decodeAggregateId(
  "00000000-0000-4000-8000-0000000000a1",
);

const JOURNAL_REPLAY_BATCH_SIZE = 1_000;

type JournalPort = Pick<Journal, "append" | "replayAggregate">;

export class AgentRunSettingsStoreError extends Error {
  override readonly name = "AgentRunSettingsStoreError";
  readonly category: "invalid" | "conflict";

  constructor(category: AgentRunSettingsStoreError["category"], message: string) {
    super(message);
    this.category = category;
  }
}

export interface AgentRunSettingsStoreOptions {
  readonly journal: JournalPort;
  readonly uuid: () => string;
  readonly actor: typeof EventActor.Type;
  readonly clock: () => string;
}

export interface UpdateAgentRunSettingsInput {
  readonly workingTimeLimitMinutes?: number | undefined;
  /** Absent keeps the current choice. */
  readonly noWorkingTimeLimitAtFullAccess?: boolean | undefined;
  /** Absent keeps the current wait. */
  readonly providerSlotWaitMinutes?: number | undefined;
  readonly creationPosture: AgentRunSelectableCreationPosture;
  /** Absent keeps the current limits. */
  readonly concurrency?: AgentRunConcurrency | undefined;
  readonly resourcePolicy?: HostResourcePolicy | undefined;
  /** Absent keeps the current limits. */
  readonly playbookLimits?: PlaybookLimits | undefined;
  readonly expectedVersion: number;
}

/**
 * Server-authoritative Agents settings: a dedicated single-aggregate event
 * stream for the global creation posture (Off / Automatic within policy).
 * Mirrors `ThemeService`'s append-then-cache pattern so the effective posture
 * is durable, replay-rebuildable after restart, and never trusted from a raw
 * client value — delegation admission reads `current()` itself rather than
 * accepting a posture from the caller.
 */
export class AgentRunSettingsStore {
  readonly #journal: JournalPort;
  readonly #uuid: () => string;
  readonly #actor: typeof EventActor.Type;
  readonly #clock: () => string;
  #current: AgentRunPolicySettings;

  constructor(options: AgentRunSettingsStoreOptions) {
    this.#journal = options.journal;
    this.#uuid = options.uuid;
    this.#clock = options.clock;
    try {
      this.#actor = decodeActor(options.actor);
    } catch {
      throw new AgentRunSettingsStoreError("invalid", "AgentRun settings actor is invalid.");
    }
    this.#current = decodeAgentRunPolicySettings({
      creationPosture: DEFAULT_AGENT_RUN_CREATION_POSTURE,
      version: 0,
      updatedAt: this.#clock(),
    });
    this.#hydrate();
  }

  current(): AgentRunPolicySettings {
    return this.#current;
  }

  /**
   * Journals the change as `actor` when a device the host's own person paired
   * made it, else as the host's own person.
   */
  update(
    input: UpdateAgentRunSettingsInput,
    actor: typeof EventActor.Type = this.#actor,
  ): AgentRunPolicySettings {
    if (input.expectedVersion !== this.#current.version) {
      throw new AgentRunSettingsStoreError(
        "conflict",
        `Expected version ${input.expectedVersion}, current is ${this.#current.version}.`,
      );
    }
    const updatedAt = this.#clock();
    const previousKeepAwake = effectiveKeepAwakePolicy(this.#current.resourcePolicy);
    let settings: AgentRunPolicySettings;
    let eventPayload: AgentRunPolicySettings;
    try {
      const resourcePolicy =
        input.resourcePolicy === undefined
          ? this.#current.resourcePolicy
          : input.resourcePolicy.keepAwake !== undefined ||
              this.#current.resourcePolicy?.keepAwake === undefined
            ? input.resourcePolicy
            : { ...input.resourcePolicy, keepAwake: this.#current.resourcePolicy.keepAwake };
      const concurrency = input.concurrency ?? this.#current.concurrency;
      const playbookLimits = input.playbookLimits ?? this.#current.playbookLimits;
      const noLimitAtFullAccess =
        input.noWorkingTimeLimitAtFullAccess ?? this.#current.noWorkingTimeLimitAtFullAccess;
      const providerSlotWaitMinutes =
        input.providerSlotWaitMinutes ?? this.#current.providerSlotWaitMinutes;
      settings = decodeAgentRunPolicySettings({
        creationPosture: input.creationPosture,
        ...((input.workingTimeLimitMinutes ?? this.#current.workingTimeLimitMinutes) === undefined
          ? {}
          : {
              workingTimeLimitMinutes:
                input.workingTimeLimitMinutes ?? this.#current.workingTimeLimitMinutes,
            }),
        ...(noLimitAtFullAccess === undefined
          ? {}
          : { noWorkingTimeLimitAtFullAccess: noLimitAtFullAccess }),
        ...(providerSlotWaitMinutes === undefined ? {} : { providerSlotWaitMinutes }),
        ...(resourcePolicy === undefined ? {} : { resourcePolicy }),
        ...(concurrency === undefined ? {} : { concurrency }),
        ...(playbookLimits === undefined ? {} : { playbookLimits }),
        version: decodeAggregateVersion(this.#current.version + 1),
        updatedAt,
      });
      const nextKeepAwake = effectiveKeepAwakePolicy(settings.resourcePolicy);
      eventPayload =
        nextKeepAwake === previousKeepAwake
          ? settings
          : decodeAgentRunPolicySettings({ ...settings, previousKeepAwake });
    } catch {
      throw new AgentRunSettingsStoreError("invalid", "AgentRun settings update is invalid.");
    }

    try {
      this.#journal.append({
        aggregate: {
          aggregateType: AGENT_RUN_SETTINGS_AGGREGATE_TYPE,
          aggregateId: AGENT_RUN_SETTINGS_AGGREGATE_ID,
        },
        expectedVersion: this.#current.version,
        events: [
          {
            eventId: decodeEventId(this.#uuid()),
            eventName: AGENT_RUN_SETTINGS_UPDATED,
            eventVersion: 1,
            correlationId: decodeCorrelationId(this.#uuid()),
            actor,
            occurredAt: updatedAt,
            payload: eventPayload,
          },
        ],
      });
    } catch (error) {
      if (error instanceof ConcurrencyConflict) {
        throw new AgentRunSettingsStoreError(
          "conflict",
          "AgentRun settings changed; reload before applying your update.",
        );
      }
      throw error;
    }

    this.#current = settings;
    return settings;
  }

  #hydrate(): void {
    let afterVersion = 0;
    let latest: AgentRunPolicySettings | undefined;
    for (;;) {
      const batch = this.#journal.replayAggregate({
        aggregateType: AGENT_RUN_SETTINGS_AGGREGATE_TYPE,
        aggregateId: AGENT_RUN_SETTINGS_AGGREGATE_ID,
        afterVersion,
        limit: JOURNAL_REPLAY_BATCH_SIZE,
      });
      if (batch.length === 0) break;
      for (const envelope of batch) {
        afterVersion = envelope.aggregateVersion;
        if (envelope.eventName === AGENT_RUN_SETTINGS_UPDATED) {
          const { previousKeepAwake: _previousKeepAwake, ...decoded } =
            decodeAgentRunPolicySettings(envelope.payload);
          latest = decoded;
        }
      }
      if (batch.length < JOURNAL_REPLAY_BATCH_SIZE) break;
    }
    if (latest === undefined) return;
    // A stored Ask meant "only when I start them". Nobody starts a subagent
    // by hand any more, so under Ask the agent was refused every delegation
    // and nothing else could start one: the effective choice was Off. Reading
    // it as Automatic would widen what a person explicitly held back.
    this.#current =
      latest.creationPosture === "ask" ? { ...latest, creationPosture: "off" } : latest;
  }
}
