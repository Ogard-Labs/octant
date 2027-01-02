import type { CoordinatorDirection, CoordinatorDirectionRefusal } from "@octant/contracts";
import { workerBelongsToCoordinator, type CoordinatorPlace } from "./coordinatorScopePolicy";

/**
 * Who directs a thread now (docs/design/coordinator-threads.md, Directing an
 * existing thread). A coordinator directs the workers it started and the
 * threads a person put under it. Who started a thread is history and is read
 * elsewhere: its model role, its review flow and what it counts for.
 */

/** The parts of a thread's record that say who directs it. */
export interface DirectedThread {
  readonly projectId: string;
  readonly coordinatorThreadId?: string | undefined;
  readonly coordinatorDirection?: CoordinatorDirection | undefined;
}

/** The parts of a record that say whether a thread may direct others now. */
export interface DirectingThread {
  readonly id: string;
  readonly projectId: string;
  readonly lifecycle: string;
  readonly coordinator?: true | undefined;
  readonly markedDoneAt?: string | undefined;
}

/** The thread that directs this one: its starter, or the coordinator a person put it under. */
export function directorOf(
  thread: Pick<DirectedThread, "coordinatorThreadId" | "coordinatorDirection">,
): string | undefined {
  const director = thread.coordinatorThreadId ?? thread.coordinatorDirection?.coordinatorThreadId;
  return director === undefined ? undefined : String(director);
}

/** Whether a person put this thread under the coordinator. Both stay in one Project. */
export function putUnderCoordinator(thread: DirectedThread, place: CoordinatorPlace): boolean {
  return (
    thread.coordinatorThreadId === undefined &&
    thread.coordinatorDirection !== undefined &&
    String(thread.coordinatorDirection.coordinatorThreadId) === String(place.id) &&
    String(thread.projectId) === String(place.projectId)
  );
}

/** Whether the coordinator directs this thread, as its starter or because a person chose it. */
export function directedByCoordinator(thread: DirectedThread, place: CoordinatorPlace): boolean {
  return workerBelongsToCoordinator(thread, place) || putUnderCoordinator(thread, place);
}

/** The parts of a thread's record that a direction joins it by. */
export interface DirectionEnd {
  readonly id: string;
  readonly coordinatorDirection?: CoordinatorDirection | undefined;
}

/**
 * The direction that joins two threads now, whichever of them directs the
 * other. What one sent the other under it counts only while it is the same.
 */
export function directionBetween(one: DirectionEnd, other: DirectionEnd): string | undefined {
  for (const [director, thread] of [
    [one, other],
    [other, one],
  ] as const) {
    const direction = thread.coordinatorDirection;
    if (direction !== undefined && String(direction.coordinatorThreadId) === String(director.id))
      return String(direction.directionId);
  }
  return undefined;
}

/** Whether a thread may hold existing threads: a coordinator a person made, at work. */
export function mayDirectThreads(thread: DirectingThread): boolean {
  return (
    thread.coordinator === true &&
    thread.lifecycle === "active" &&
    thread.markedDoneAt === undefined
  );
}

/** The coordinator a person put a thread under, while it still directs it. */
export function standingDirector<Director extends DirectingThread>(
  thread: DirectedThread,
  readThread: (threadId: string) => Director | undefined,
): Director | undefined {
  const { coordinatorDirection } = thread;
  if (coordinatorDirection === undefined) return undefined;
  const director = readThread(String(coordinatorDirection.coordinatorThreadId));
  return director !== undefined &&
    mayDirectThreads(director) &&
    putUnderCoordinator(thread, director)
    ? director
    : undefined;
}

/** Whether what a thread's record becomes ends the direction it had over other threads. */
export function endsDirection(before: DirectingThread, after: DirectingThread): boolean {
  return (
    before.coordinator === true &&
    (!mayDirectThreads(after) || String(before.projectId) !== String(after.projectId))
  );
}

/** Why a person cannot put a thread under a coordinator now; nothing when they can. */
export function coordinatorDirectionRefusal(input: {
  readonly coordinator: DirectingThread;
  readonly thread:
    | (DirectedThread & {
        readonly id: string;
        readonly lifecycle: string;
        readonly markedDoneAt?: string | undefined;
        readonly coordinator?: true | undefined;
      })
    | undefined;
  readonly projectConversation: boolean;
  readonly planner: boolean;
  /** The coordinator its record names still directs it. */
  readonly directed: boolean;
  /** Every Project the coordinator works in admits both models. */
  readonly modelsShared: boolean;
}): CoordinatorDirectionRefusal | undefined {
  const { coordinator, thread } = input;
  if (thread === undefined) return "unavailable";
  if (String(thread.projectId) !== String(coordinator.projectId)) return "other-project";
  if (input.projectConversation) return "project-conversation";
  if (thread.coordinator === true || String(thread.id) === String(coordinator.id))
    return "coordinator";
  if (input.planner) return "planner";
  if (thread.coordinatorThreadId !== undefined) return "worker";
  if (thread.lifecycle !== "active") return "archived";
  if (thread.markedDoneAt !== undefined) return "done";
  if (input.directed) return "directed";
  return input.modelsShared ? undefined : "provider-rule";
}
