import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  decodeThreadGoalCommand,
  type EventActor,
  type ThreadGoal,
  type ThreadGoalCommand,
  type ThreadGoalHistoryEntry,
  type ThreadGoalUpdated,
  type UtcTimestamp,
} from "@octant/contracts";
import { applyThreadGoalCommand, GoalPolicyRejection, type GoalAggregate } from "@octant/domain";

export interface GoalStore {
  readonly read: (threadId: string) => GoalAggregate;
  /** `actor` is who asked for the change; without one it is the Goal service's own. */
  readonly write: (threadId: string, aggregate: GoalAggregate, actor?: EventActor) => void;
  /** A change during a check invalidates the result. Work goals have no Code sequence. */
  readonly codeFileChangeSequence: (threadId: string) => number | undefined;
}

/**
 * Failure a {@link GoalStore} raises instead of accepting a Goal it did not
 * durably retain. `conflict` means the store's head moved under the command
 * and the caller must reload; every other durable failure is `failed`, which
 * the service reports rather than treating the write as successful.
 */
export class GoalStoreError extends Error {
  override readonly name = "GoalStoreError";
  constructor(
    readonly category: "conflict" | "failed",
    message: string,
  ) {
    super(message);
  }
}

export class GoalServiceError extends Error {
  override readonly name = "GoalServiceError";
  constructor(
    readonly category: "invalid" | "stale" | "conflict" | "failed",
    message: string,
  ) {
    super(message);
  }
}

export interface GoalServiceOptions {
  readonly store: GoalStore;
  readonly clock?: () => string;
}

export class GoalService {
  readonly #store: GoalStore;
  readonly #clock: () => string;

  constructor(options: GoalServiceOptions) {
    this.#store = options.store;
    this.#clock = options.clock ?? (() => new Date().toISOString());
  }

  read(threadId: string): {
    readonly goal: ThreadGoal | null;
    readonly history: ReadonlyArray<ThreadGoalHistoryEntry>;
  } {
    return this.#store.read(threadId);
  }

  codeFileChangeSequence(threadId: string): number | undefined {
    return this.#store.codeFileChangeSequence(threadId);
  }

  async execute(
    input: unknown,
    source: "host" | "window" = "host",
    actor?: EventActor,
  ): Promise<ThreadGoalUpdated> {
    let command: ThreadGoalCommand;
    try {
      command = decodeThreadGoalCommand(input);
    } catch {
      throw new GoalServiceError("invalid", "Goal command is invalid.");
    }

    const current = this.#store.read(command.threadId);
    try {
      const mode =
        this.codeFileChangeSequence(command.threadId) === undefined
          ? THREAD_ROUTE.folder
          : THREAD_ROUTE.checkout;
      if (
        source === "window" &&
        mode === THREAD_ROUTE.checkout &&
        command.kind === "record-thread-goal-check"
      ) {
        const criterion = current.goal?.criteria?.find((item) => item.id === command.criterionId);
        if (criterion?.check !== undefined || command.evidence.kind !== "user-confirmation") {
          throw new GoalServiceError("conflict", "Only the host can record a check command.");
        }
      }
      const next = applyThreadGoalCommand(current, command, this.#clock() as UtcTimestamp, mode);
      if (next.goal === null) {
        throw new GoalServiceError("failed", "Goal command produced no goal.");
      }
      this.#store.write(command.threadId, next, actor);
      return { goal: next.goal, history: next.history };
    } catch (error) {
      if (error instanceof GoalServiceError) throw error;
      if (error instanceof GoalPolicyRejection) {
        if (error.code === "version-conflict") {
          throw new GoalServiceError("stale", error.message);
        }
        throw new GoalServiceError("conflict", error.message);
      }
      // A durable store rejects the write rather than losing it. A moved head
      // is the same stale-version outcome the policy reports; anything else
      // means the Goal was not saved and must not be reported as applied.
      if (error instanceof GoalStoreError) {
        if (error.category === "conflict") {
          throw new GoalServiceError("stale", error.message);
        }
        throw new GoalServiceError("failed", error.message);
      }
      throw new GoalServiceError("failed", "Goal command failed.");
    }
  }
}
