import type { CoordinatorScopeOrigin } from "@octant/contracts/code-operation-events";
import type { CoordinatorDirection, CoordinatorScope } from "@octant/contracts";
import { directorOf } from "@octant/domain";

export interface ScopedSteeringPorts {
  /** The turn running on a checkout thread now, with the origin it started with. */
  readonly runningTurn: (
    threadId: string,
  ) => { readonly coordinatorScopeOrigin?: CoordinatorScopeOrigin | undefined } | undefined;
  readonly readThread: (threadId: string) =>
    | {
        readonly coordinatorScope?: CoordinatorScope | undefined;
        readonly coordinatorThreadId?: string | undefined;
        readonly coordinatorDirection?: CoordinatorDirection | undefined;
      }
    | undefined;
  /** Whether an origin still holds a coordinator's scope, asked for each message. */
  readonly originStands: (origin: CoordinatorScopeOrigin | undefined) => boolean;
}

/**
 * Whether the running turn takes a message of this origin
 * (docs/design/coordinator-threads.md, Which turns hold the scope). A steered
 * message acts with all the turn has. In a coordinator that works across
 * Projects, and in the threads it directs, only a message whose own origin stands enters
 * a turn that has one. The turn keeps the origin it started with, or any thread
 * could take the scope from a coordinator in the middle of its work. A turn
 * without an origin has nothing to lend, and in other threads no act depends on
 * the origin, so nothing waits there.
 */
export function createScopedSteering(
  ports: ScopedSteeringPorts,
): (threadId: string, origin: CoordinatorScopeOrigin | undefined) => boolean {
  return (threadId, origin) => {
    const turn = ports.runningTurn(threadId);
    if (turn?.coordinatorScopeOrigin === undefined || ports.originStands(origin)) return true;
    const thread = ports.readThread(threadId);
    const directorId = thread === undefined ? undefined : directorOf(thread);
    return !(
      thread?.coordinatorScope !== undefined ||
      (directorId !== undefined && ports.readThread(directorId)?.coordinatorScope !== undefined)
    );
  };
}
