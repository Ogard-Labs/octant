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
 * - is on a provider account that does not refuse the host's continuations
 *   (the resume only; a snooze starts nothing);
 * - is not the thread's account handoff's to act on
 *   (`stopLeftToUsageLimitHandoff`): a default written while the handoff's
 *   provider change waits on validation would win the version race and keep
 *   the thread on the limited account.
 *
 * Who started the stopped turn does not matter. A turn a routine, a wake-up,
 * an agent or a queued message started is covered like one the person sent,
 * and so is the turn a default resume starts: when that turn stops at the
 * limit again, the defaults arm once more at its own reset.
 *
 * Each stopped turn (Chat: attempt) is armed at most once, whatever reset it
 * is journaled with later, so a default the person cancels stays cancelled.
 * The armed stops are kept in the host's own table, so that also holds after
 * a restart.
 */
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  decodeFolderlessAttemptUpdated,
  decodeFolderTurnUpdated,
  type CommittedAppend,
  type EventEnvelope,
  type ProviderUsageLimit,
} from "@octant/contracts";
import { decodeCodeOperationEventFrame } from "@octant/contracts/code-operation-events";
import type { SqliteConnection } from "../persistence/sqlitePort";

export type UsageLimitDefaultsMode = ThreadRoute;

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

/**
 * The stops the defaults already armed, newest kept, bounded: a default is a
 * convenience, so a stop lost to the bound can at worst be armed once more if
 * it is journaled again.
 */
export interface UsageLimitDefaultRecords {
  readonly note: (key: string, threadId?: string) => void;
  readonly has: (key: string) => boolean;
}

/** How many armed stops are kept; the oldest go first. */
const REMEMBERED_RECORDS = 2_048;

/** Armed stops held only by this process, as a host without a store keeps them. */
export function inMemoryUsageLimitDefaultRecords(
  limit = REMEMBERED_RECORDS,
): UsageLimitDefaultRecords {
  const keys = new Set<string>();
  return {
    note: (key) => {
      keys.delete(key);
      keys.add(key);
      if (keys.size <= limit) return;
      const oldest = keys.values().next();
      if (oldest.done !== true) keys.delete(oldest.value);
    },
    has: (key) => keys.has(key),
  };
}

/**
 * Armed stops in the host's own table (migration
 * `create_usage_limit_default_store`), so a default the person cancelled
 * before a restart stays cancelled after it. Ids only; not journaled; a
 * purged thread's rows go with its other `thread_id` rows.
 */
export function storedUsageLimitDefaultRecords(
  connection: SqliteConnection,
  clock: () => string,
  limit = REMEMBERED_RECORDS,
): UsageLimitDefaultRecords {
  return {
    note: (key, threadId) => {
      connection.transaction(() => {
        // Deleted first, so the stop takes the newest row id, as a re-noted
        // key moved to the newest place in memory.
        connection.prepare("DELETE FROM usage_limit_default_store WHERE key = ?").run(key);
        connection
          .prepare(
            "INSERT INTO usage_limit_default_store (key, thread_id, recorded_at) VALUES (?, ?, ?)",
          )
          .run(key, threadId ?? null, clock());
        connection
          .prepare(
            `DELETE FROM usage_limit_default_store WHERE rowid NOT IN (
               SELECT rowid FROM usage_limit_default_store ORDER BY rowid DESC LIMIT ?
             )`,
          )
          .run(limit);
      })();
    },
    has: (key) =>
      connection
        .prepare("SELECT 1 AS present FROM usage_limit_default_store WHERE key = ?")
        .get(key) !== undefined,
  };
}

export interface UsageLimitDefaultsOptions {
  /** A workflow claimed the stopped turn; its run decides what follows. */
  readonly ownedTurn?: (stop: UsageLimitStop) => boolean;
  readonly settings: () => {
    readonly resumeAtReset: boolean;
    readonly snoozeUntilReset: boolean;
  };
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
    case "thread.text.attempt-updated@1": {
      const { attempt } = decodeFolderlessAttemptUpdated(event.payload);
      if (attempt.outcome !== "waiting" || attempt.usageLimit === undefined) return undefined;
      return {
        mode: THREAD_ROUTE.text,
        threadId: String(attempt.threadId),
        turnId: String(attempt.turnId),
        attemptId: String(attempt.id),
        usageLimit: attempt.usageLimit,
      };
    }
    case "thread.folder.turn-updated@1": {
      const updated = decodeFolderTurnUpdated(event.payload);
      if (updated.status !== "waiting" || updated.failure?.usageLimit === undefined) {
        return undefined;
      }
      return {
        mode: THREAD_ROUTE.folder,
        threadId: String(updated.threadId),
        turnId: String(updated.turnId),
        usageLimit: updated.failure.usageLimit,
      };
    }
    case "thread.checkout.operation-event-recorded@1": {
      const frame = decodeCodeOperationEventFrame(event.payload);
      // A running turn that stops journals an `operation-state`; a start that
      // stopped before running answers with a result.
      const stopped =
        frame.event.kind === "operation-state"
          ? frame.event
          : frame.event.kind === "operation-result" &&
              frame.event.result.kind === "provider-turn-state"
            ? frame.event.result
            : undefined;
      if (stopped?.state !== "waiting" || stopped.failure?.usageLimit === undefined) {
        return undefined;
      }
      return {
        mode: THREAD_ROUTE.checkout,
        threadId: String(frame.threadId),
        turnId: String(frame.operationId),
        usageLimit: stopped.failure.usageLimit,
      };
    }
    default:
      return undefined;
  }
}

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
   * Arms what the person's defaults ask for on this stop, when it qualifies,
   * whoever started the stopped turn.
   * Answers what it armed, for the record and for tests.
   */
  async arm(
    stop: UsageLimitStop,
  ): Promise<{ readonly resumed: boolean; readonly snoozed: boolean }> {
    const none = { resumed: false, snoozed: false };
    const settings = this.#options.settings();
    if (!settings.resumeAtReset && !settings.snoozeUntilReset) return none;
    const key = stopKey(stop);
    if (this.#armed.has(key)) return none;
    // A workflow's turn is continued by its run alone: no record, no timer.
    if (this.#options.ownedTurn?.(stop) === true) return none;
    if (!this.#qualifies(stop)) return none;
    this.#armed.note(key, stop.threadId);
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

  /**
   * Whether this stop's reset is one a continuation may wait for: not a
   * billing limit, a known reset still ahead, not left to an account
   * handoff, and a provider that takes host continuations. A workflow offers
   * Continue at reset by this same rule.
   */
  resetValid(stop: UsageLimitStop): boolean {
    return this.#qualifies(stop) && this.#mayResume(stop);
  }

  #qualifies(stop: UsageLimitStop): boolean {
    const limit = stop.usageLimit;
    if (limit.kind === "billing" || limit.resetsAt === undefined) return false;
    if (Date.parse(limit.resetsAt) <= this.#options.clock().getTime()) return false;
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
