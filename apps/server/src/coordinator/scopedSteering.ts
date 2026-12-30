import type { CoordinatorScopeOrigin } from "@octant/contracts/code-operation-events";
import type { CoordinatorScope } from "@octant/contracts";
import { scopeOriginCovers } from "../turnScope";

export interface ScopedSteeringPorts {
  /** The turn running on a checkout thread now, with the origin it started with. */
  readonly runningTurn: (
    threadId: string,
  ) => { readonly coordinatorScopeOrigin?: CoordinatorScopeOrigin | undefined } | undefined;
  readonly readThread: (threadId: string) =>
    | {
        readonly coordinatorScope?: CoordinatorScope | undefined;
        readonly coordinatorThreadId?: string | undefined;
      }
    | undefined;
}

/**
 * Whether the running turn takes a message of this origin
 * (docs/design/coordinator-threads.md, Which turns hold the scope). A steered
 * message acts with all the turn has. In a coordinator that works across
 * Projects, and in its workers, only a message that holds as much as the turn
 * enters it. The turn is never lowered for a message, or any thread could take
 * the scope from a coordinator in the middle of its work. In other threads no
 * act depends on the origin, so nothing waits for it.
 */
export function createScopedSteering(
  ports: ScopedSteeringPorts,
): (threadId: string, origin: CoordinatorScopeOrigin | undefined) => boolean {
  return (threadId, origin) => {
    const turn = ports.runningTurn(threadId);
    if (turn === undefined || scopeOriginCovers(origin, turn.coordinatorScopeOrigin)) return true;
    const thread = ports.readThread(threadId);
    return !(
      thread?.coordinatorScope !== undefined ||
      (thread?.coordinatorThreadId !== undefined &&
        ports.readThread(String(thread.coordinatorThreadId))?.coordinatorScope !== undefined)
    );
  };
}
