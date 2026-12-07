/**
 * The person's two usage-limit defaults: "Resume at reset by default" and
 * "Snooze until reset by default". When a provider's own usage-limit signal
 * stops a turn and the stop is journaled, the host arms the resume or the
 * snooze for that stop exactly as the person's own button would, through the
 * mode's ordinary command, with the resume record marked `origin: "default"`.
 * The resume itself still fires through the usage-resume scheduler and the
 * mode's ordinary turn admission.
 *
 * A default applies only to a stop that:
 * - names a reset that is still ahead (a billing stop never does);
 * - belongs to a turn a person sent from a window on this computer or a
 *   device they paired (`PersonSentTurns`, kept in the host's own table so a
 *   restart keeps it): sent directly, admitted from a message the person
 *   queued there, or the host's one continuation of such a turn a restart
 *   cut off; for Chat, whose retries reuse the turn, to the attempt the
 *   person started, so a default resume that stops again never arms another;
 *   a turn a routine, a wake-up, an agent, a delivery, a steered message or a
 *   message anyone else queued started is never covered;
 * - is on a provider account that does not refuse the host's continuations
 *   (the resume only; a snooze starts nothing);
 * - is not the thread's account handoff's to act on
 *   (`stopLeftToUsageLimitHandoff`): a default written while the handoff's
 *   provider change waits on validation would win the version race and keep
 *   the thread on the limited account.
 *
 * Each stopped turn (Chat: attempt) is armed at most once, whatever reset it
 * is journaled with later, so a default the person cancels stays cancelled.
 */
import {
  decodeChatAttemptUpdated,
  decodeCodeOperationEventFrame,
  decodeWorkTurnUpdated,
  type CommittedAppend,
  type EventEnvelope,
  type ProviderUsageLimit,
} from "@octant/contracts";
import type { SqliteConnection } from "../persistence/sqlitePort";

export type UsageLimitDefaultsMode = "chat" | "work" | "code";

/**
 * The stop a default would arm against: the thread, the stopped turn (Chat:
 * turn and attempt; Code: the provider-turn operation) and the limit fact.
 */
export interface UsageLimitStop {
  readonly mode: UsageLimitDefaultsMode;
  readonly threadId: string;
  readonly turnId: string;
  readonly attemptId?: string;
  readonly usageLimit: ProviderUsageLimit;
}

/** What the defaults remember: who sent a turn, who queued a message, and what was armed. */
export type UsageLimitDefaultRecordKind = "person-sent" | "queued-by-person" | "armed";

/**
 * The newest marks of each kind, bounded: a default is a convenience, so a
 * mark lost to the bound only means no default arms for that stop.
 */
export interface UsageLimitDefaultRecords {
  readonly note: (kind: UsageLimitDefaultRecordKind, key: string, threadId?: string) => void;
  readonly has: (kind: UsageLimitDefaultRecordKind, key: string) => boolean;
  readonly forget: (kind: UsageLimitDefaultRecordKind, key: string) => void;
}

/** How many marks of each kind are kept; the oldest go first. */
const REMEMBERED_RECORDS = 2_048;

/** Marks held only by this process, as a host without a store keeps them. */
export function inMemoryUsageLimitDefaultRecords(
  limit = REMEMBERED_RECORDS,
): UsageLimitDefaultRecords {
  const kinds = new Map<UsageLimitDefaultRecordKind, Set<string>>();
  return {
    note: (kind, key) => {
      const keys = kinds.get(kind) ?? new Set<string>();
      kinds.set(kind, keys);
      keys.delete(key);
      keys.add(key);
      if (keys.size <= limit) return;
      const oldest = keys.values().next();
      if (oldest.done !== true) keys.delete(oldest.value);
    },
    has: (kind, key) => kinds.get(kind)?.has(key) === true,
    forget: (kind, key) => {
      kinds.get(kind)?.delete(key);
    },
  };
}

/**
 * Marks in the host's own table (migration `create_usage_limit_default_store`),
 * so a turn the person sent before a restart, and a default they cancelled,
 * read the same after it. Ids only; not journaled; a purged thread's rows go
 * with its other `thread_id` rows.
 */
export function storedUsageLimitDefaultRecords(
  connection: SqliteConnection,
  clock: () => string,
  limit = REMEMBERED_RECORDS,
): UsageLimitDefaultRecords {
  return {
    note: (kind, key, threadId) => {
      connection.transaction(() => {
        // Deleted first, so the mark takes the newest row id, as a re-noted
        // key moved to the newest place in memory.
        connection
          .prepare("DELETE FROM usage_limit_default_store WHERE kind = ? AND key = ?")
          .run(kind, key);
        connection
          .prepare(
            "INSERT INTO usage_limit_default_store (kind, key, thread_id, recorded_at) VALUES (?, ?, ?, ?)",
          )
          .run(kind, key, threadId ?? null, clock());
        connection
          .prepare(
            `DELETE FROM usage_limit_default_store WHERE kind = ? AND rowid NOT IN (
               SELECT rowid FROM usage_limit_default_store WHERE kind = ? ORDER BY rowid DESC LIMIT ?
             )`,
          )
          .run(kind, kind, limit);
      })();
    },
    has: (kind, key) =>
      connection
        .prepare("SELECT 1 AS present FROM usage_limit_default_store WHERE kind = ? AND key = ?")
        .get(kind, key) !== undefined,
    forget: (kind, key) => {
      connection
        .prepare("DELETE FROM usage_limit_default_store WHERE kind = ? AND key = ?")
        .run(kind, key);
    },
  };
}

/**
 * Turns a person sent, as the routes that took them saw the sender, and the
 * messages a person queued, as the queue's route saw who queued them.
 */
export class PersonSentTurns {
  readonly #records: UsageLimitDefaultRecords;

  constructor(records: UsageLimitDefaultRecords = inMemoryUsageLimitDefaultRecords()) {
    this.#records = records;
  }

  note(mode: UsageLimitDefaultsMode, turnId: string, threadId?: string): void {
    this.#records.note("person-sent", `${mode}:${turnId}`, threadId);
  }

  sent(mode: UsageLimitDefaultsMode, turnId: string): boolean {
    return this.#records.has("person-sent", `${mode}:${turnId}`);
  }

  /** A message the person queued from a local window or a device they paired. */
  noteQueuedByPerson(messageId: string, threadId?: string): void {
    this.#records.note("queued-by-person", messageId, threadId);
  }

  queuedByPerson(messageId: string): boolean {
    return this.#records.has("queued-by-person", messageId);
  }

  /** A message someone other than the person changed is no longer theirs. */
  forgetQueuedByPerson(messageId: string): void {
    this.#records.forget("queued-by-person", messageId);
  }
}

export interface UsageLimitDefaultsOptions {
  readonly settings: () => {
    readonly resumeAtReset: boolean;
    readonly snoozeUntilReset: boolean;
  };
  /** Whether a person started the stopped turn; see `personSentKey`. */
  readonly personSent: (mode: UsageLimitDefaultsMode, key: string) => boolean;
  /** The provider account the thread runs on now, if the thread is still there. */
  readonly providerInstanceOf: (
    mode: UsageLimitDefaultsMode,
    threadId: string,
  ) => string | undefined;
  /** Whether the account's sign-in refuses turns the host starts by itself. */
  readonly refusesHostContinuations: (providerInstanceId: string) => boolean;
  /** Whether the thread's usage-limit account handoff owns this stop. */
  readonly leftToAccountHandoff: (stop: UsageLimitStop) => boolean;
  readonly clock: () => Date;
  /** The mode's ordinary commands, run as the host. Each throws when the mode refuses. */
  readonly scheduleResume: (stop: UsageLimitStop) => Promise<void>;
  readonly snoozeAtReset: (stop: UsageLimitStop) => Promise<void>;
  /**
   * Whether a refusal only says the thread moved on between the stop and the
   * command (a stale version). Such a command is tried once more.
   */
  readonly isStale?: (error: unknown) => boolean;
  /** Queues the arming after the committing append returns. */
  readonly defer?: (run: () => void) => void;
  readonly onError?: (message: string, error: unknown) => void;
  /** Where armed stops are remembered; absent, only in this process. */
  readonly records?: UsageLimitDefaultRecords;
}

/** The usage-limit stop an event journals, if it journals one. */
export function usageLimitStopOf(event: EventEnvelope): UsageLimitStop | undefined {
  switch (event.eventName) {
    case "chat.attempt-updated@1": {
      const { attempt } = decodeChatAttemptUpdated(event.payload);
      if (attempt.outcome !== "waiting" || attempt.usageLimit === undefined) return undefined;
      return {
        mode: "chat",
        threadId: String(attempt.threadId),
        turnId: String(attempt.turnId),
        attemptId: String(attempt.id),
        usageLimit: attempt.usageLimit,
      };
    }
    case "work.turn-updated@1": {
      const updated = decodeWorkTurnUpdated(event.payload);
      if (updated.status !== "waiting" || updated.failure?.usageLimit === undefined) {
        return undefined;
      }
      return {
        mode: "work",
        threadId: String(updated.threadId),
        turnId: String(updated.turnId),
        usageLimit: updated.failure.usageLimit,
      };
    }
    case "code.operation-event-recorded@1": {
      const frame = decodeCodeOperationEventFrame(event.payload);
      if (
        frame.event.kind !== "operation-result" ||
        frame.event.result.kind !== "provider-turn-state" ||
        frame.event.result.state !== "waiting" ||
        frame.event.result.failure?.usageLimit === undefined
      ) {
        return undefined;
      }
      return {
        mode: "code",
        threadId: String(frame.threadId),
        turnId: String(frame.operationId),
        usageLimit: frame.event.result.failure.usageLimit,
      };
    }
    default:
      return undefined;
  }
}

/**
 * What `PersonSentTurns` records for a stop: the turn, and for Chat the
 * attempt too, since a Chat retry continues the same turn.
 */
export const personSentKey = (stop: UsageLimitStop): string =>
  stop.attemptId === undefined ? stop.turnId : `${stop.turnId}:${stop.attemptId}`;

// The reset is left out on purpose: the same stopped turn journaled again with
// another reset must not arm a default the person already cancelled.
const stopKey = (stop: UsageLimitStop) =>
  `${stop.mode}:${stop.threadId}:${stop.turnId}:${stop.attemptId ?? ""}`;

export class UsageLimitDefaults {
  readonly #options: UsageLimitDefaultsOptions;
  /** Armed stops, so a replayed or repeated stop never re-arms. */
  readonly #armed: UsageLimitDefaultRecords;

  constructor(options: UsageLimitDefaultsOptions) {
    this.#options = options;
    this.#armed = options.records ?? inMemoryUsageLimitDefaultRecords();
  }

  /** The single entry point `journal.subscribeCommitted` feeds. */
  onCommittedAppend(append: CommittedAppend): void {
    for (const event of append.events) {
      let stop: UsageLimitStop | undefined;
      try {
        stop = usageLimitStopOf(event);
      } catch (error) {
        this.#options.onError?.("A usage-limit stop did not decode.", error);
        continue;
      }
      if (stop === undefined) continue;
      const found = stop;
      const defer = this.#options.defer ?? ((run: () => void) => void queueMicrotask(run));
      defer(() => void this.arm(found));
    }
  }

  /**
   * Arms what the person's defaults ask for on this stop, when it qualifies.
   * Answers what it armed, for the record and for tests.
   */
  async arm(
    stop: UsageLimitStop,
  ): Promise<{ readonly resumed: boolean; readonly snoozed: boolean }> {
    const none = { resumed: false, snoozed: false };
    const settings = this.#options.settings();
    if (!settings.resumeAtReset && !settings.snoozeUntilReset) return none;
    const key = stopKey(stop);
    if (this.#armed.has("armed", key)) return none;
    if (!this.#qualifies(stop)) return none;
    this.#armed.note("armed", key, stop.threadId);
    let resumed = false;
    let snoozed = false;
    if (settings.resumeAtReset && this.#mayResume(stop)) {
      resumed = await this.#run(
        () => this.#options.scheduleResume(stop),
        "The default resume at reset was refused.",
      );
    }
    if (settings.snoozeUntilReset) {
      snoozed = await this.#run(
        () => this.#options.snoozeAtReset(stop),
        "The default snooze until reset was refused.",
      );
    }
    return { resumed, snoozed };
  }

  /**
   * Runs one mode command, once more if the first lost a version race with
   * another write to the thread (the stop's own projection update, a title):
   * the stop is remembered before the command, so a lost race would
   * otherwise drop the default for good.
   */
  async #run(command: () => Promise<void>, refusal: string): Promise<boolean> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        await command();
        return true;
      } catch (error) {
        if (attempt === 0 && this.#options.isStale?.(error) === true) continue;
        this.#options.onError?.(refusal, error);
        return false;
      }
    }
    return false;
  }

  #qualifies(stop: UsageLimitStop): boolean {
    const limit = stop.usageLimit;
    if (limit.kind === "billing" || limit.resetsAt === undefined) return false;
    if (Date.parse(limit.resetsAt) <= this.#options.clock().getTime()) return false;
    if (!this.#options.personSent(stop.mode, personSentKey(stop))) return false;
    return !this.#options.leftToAccountHandoff(stop);
  }

  #mayResume(stop: UsageLimitStop): boolean {
    const providerInstanceId = this.#options.providerInstanceOf(stop.mode, stop.threadId);
    return (
      providerInstanceId !== undefined &&
      !this.#options.refusesHostContinuations(providerInstanceId)
    );
  }
}
