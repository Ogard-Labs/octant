import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { WindowId } from "@octant/contracts";
import type { ClientPrincipal } from "../clientPrincipal";
import type { ThreadPlanAccessLookup } from "../plan/planRoutes";

export type GoalThreadLookup = Pick<
  ThreadPlanAccessLookup,
  "projectIsActive" | "readThreadWithCheckout" | "readThreadWithFolderGrant"
>;

export interface GoalThreadRequest {
  readonly threadId: string;
  readonly windowId: WindowId;
  readonly principal: ClientPrincipal;
}

/**
 * Which threads a Goal or loop request may act on.
 *
 * A window keeps its own rule, `windowReaches`: it must show the Project that
 * owns the thread. A paired device has no workspace on this computer, so, as
 * with thread plans, it reaches the active threads of active Projects. The
 * route has already refused every device that is not the host's own person.
 */
export function authorizeGoalThread(
  input: GoalThreadRequest,
  options: {
    readonly lookup: GoalThreadLookup;
    /** Work and Code hold goals; only Work runs a loop. */
    readonly modes: ReadonlyArray<FolderBoundRoute>;
    readonly windowReaches: (input: {
      readonly threadId: string;
      readonly windowId: WindowId;
    }) => boolean;
  },
): boolean {
  const { threadId, windowId, principal } = input;
  if (principal.kind !== "remote-device") return options.windowReaches({ threadId, windowId });
  return options.modes.some((mode) => {
    const thread =
      mode === THREAD_ROUTE.folder
        ? options.lookup.readThreadWithFolderGrant(threadId)
        : options.lookup.readThreadWithCheckout(threadId);
    return (
      thread !== undefined &&
      thread.lifecycle === "active" &&
      options.lookup.projectIsActive(thread.projectId)
    );
  });
}
