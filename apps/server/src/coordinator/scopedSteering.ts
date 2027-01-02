import type { CoordinatorScopeOrigin } from "@octant/contracts/code-operation-events";
import type { CoordinatorDirection, CoordinatorScope } from "@octant/contracts";
import { directorOf } from "@octant/domain";

export interface ScopedSteeringPorts {
  /** The turn running on a checkout thread now. */
  readonly runningTurn: (threadId: string) => { readonly operationId: unknown } | undefined;
  /** The origin a turn holds now (`readCoordinatorScopeOrigin`). */
  readonly originOfTurn: (operationId: string) => CoordinatorScopeOrigin | undefined;
  /** Writes that a turn holds no origin any more; throws when it could not be written. */
  readonly loseOrigin: (operationId: string) => void;
  readonly readThread: (threadId: string) =>
    | {
        readonly coordinator?: boolean | undefined;
        readonly coordinatorScope?: CoordinatorScope | undefined;
        readonly coordinatorThreadId?: string | undefined;
        readonly coordinatorDirection?: CoordinatorDirection | undefined;
      }
    | undefined;
  /** Whether an origin still holds a coordinator's scope, asked for each message. */
  readonly originStands: (origin: CoordinatorScopeOrigin | undefined) => boolean;
}

/** Whether words of this origin may join a thread's running turn now. */
export type JoinsRunningTurn = (
  threadId: string,
  origin: CoordinatorScopeOrigin | undefined,
  /** Words the thread keeps until an agent reads them, so a later turn may be the one to do it. */
  kept?: boolean,
) => boolean;

/**
 * The one answer for every path that puts words into a running turn: a queued
 * message, a helper's result, its question and a note
 * (docs/design/coordinator-threads.md, Joining a running turn). Such words act
 * with all the turn has. Words whose own origin stands always join. Others wait
 * where a coordinator works across Projects and in the threads it directs, or
 * any thread could take the scope from a coordinator in the middle of its work.
 * With no scope they join and the turn loses its origin, so a scope the person
 * adds later is not theirs to use. Ask just before the words are handed over:
 * the loss is written first, and words that cannot be recorded wait. Kept words
 * name no turn to take an origin from, so a coordinator and the threads it
 * directs take them only when their own origin stands.
 */
export function createScopedSteering(ports: ScopedSteeringPorts): JoinsRunningTurn {
  return (threadId, origin, kept = false) => {
    if (ports.originStands(origin)) return true;
    if (kept) {
      const thread = ports.readThread(threadId);
      return (
        thread === undefined || (thread.coordinator !== true && directorOf(thread) === undefined)
      );
    }
    const turn = ports.runningTurn(threadId);
    if (turn === undefined) return true;
    const operationId = String(turn.operationId);
    if (ports.originOfTurn(operationId) === undefined) return true;
    const thread = ports.readThread(threadId);
    const directorId = thread === undefined ? undefined : directorOf(thread);
    if (
      thread?.coordinatorScope !== undefined ||
      (directorId !== undefined && ports.readThread(directorId)?.coordinatorScope !== undefined)
    )
      return false;
    try {
      ports.loseOrigin(operationId);
      return true;
    } catch {
      return false;
    }
  };
}
