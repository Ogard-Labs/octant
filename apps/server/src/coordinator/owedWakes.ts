import type { CoordinatorWorkerState } from "@octant/contracts";
import type { CoordinatorTurn } from "./workerOutcome";

/** What the host can tell of a worker: its state and its latest turn. */
interface WorkerActivity {
  readonly state: CoordinatorWorkerState | undefined;
  readonly turnId: string | undefined;
}

/**
 * The worker changes each coordinator is still to be woken for, one per
 * worker: the coordinator was working when the change came, or a wake bound
 * held it back. A change stops being owed when a wake is decided, when the
 * coordinator's next turn carries it, when the coordinator reads the worker or
 * waits for it and is told itself, or when the worker works again. In memory,
 * like the notices
 * (docs/design/coordinator-threads.md#talking-to-workers).
 */
export class OwedWakes<Wake> {
  readonly #owed = new Map<string, Map<string, Wake>>();
  /** What each worker was doing when its coordinator last looked at it. */
  readonly #seen = new Map<string, WorkerActivity>();
  /** The turn each coordinator was busy with when last followed. */
  readonly #busyWith = new Map<string, string>();

  /**
   * Whether the coordinator saw for itself what its worker does now. A look is
   * good until the worker does something else: a second request in the same
   * turn is news again. Ask on every sweep, so what lies between is noticed.
   */
  knows(workerId: string, activity: WorkerActivity): boolean {
    const seen = this.#seen.get(workerId);
    if (seen === undefined) return false;
    if (seen.state === activity.state && seen.turnId === activity.turnId) return true;
    this.#seen.delete(workerId);
    return false;
  }

  owe(coordinatorId: string, workerId: string, wake: Wake): void {
    const owed = this.#owed.get(coordinatorId) ?? new Map<string, Wake>();
    owed.set(workerId, wake);
    this.#owed.set(coordinatorId, owed);
  }

  /** The coordinator was told this worker's state by its own read or wait. */
  saw(coordinatorId: string, workerId: string, activity: WorkerActivity): void {
    this.#seen.set(workerId, activity);
    this.forget(coordinatorId, workerId);
  }

  owedTo(coordinatorId: string): ReadonlyArray<Wake> {
    return [...(this.#owed.get(coordinatorId)?.values() ?? [])];
  }

  forget(coordinatorId: string, workerId: string): void {
    this.#owed.get(coordinatorId)?.delete(workerId);
  }

  /**
   * What changed during a turn that was then stopped waits for the next one, as
   * the messages queued behind it do: a Stop is not answered with a wake. Tell
   * it on every sweep what the coordinator does, after what changed.
   */
  follow(
    coordinatorId: string,
    state: CoordinatorWorkerState | undefined,
    turn: CoordinatorTurn | undefined,
  ): void {
    if (state !== "idle") {
      if (turn !== undefined) this.#busyWith.set(coordinatorId, turn.id);
      return;
    }
    if (turn?.stopped === true && this.#busyWith.get(coordinatorId) === turn.id)
      this.settle(coordinatorId);
    this.#busyWith.delete(coordinatorId);
  }

  /** A turn that carries every waiting notice is starting. */
  settle(coordinatorId: string): void {
    this.#owed.delete(coordinatorId);
  }

  /** Forgets what is owed to a thread that no longer coordinates, or was put away. */
  keepOnly(coordinates: (coordinatorId: string) => boolean): void {
    for (const coordinatorId of this.#owed.keys()) {
      if (!coordinates(coordinatorId)) this.#owed.delete(coordinatorId);
    }
  }
}
