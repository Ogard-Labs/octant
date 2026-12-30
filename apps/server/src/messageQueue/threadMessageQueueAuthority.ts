import { THREAD_REMOTE_ACTION, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { DeviceAccessLevel, ThreadRoute, ProjectId, WindowId } from "@octant/contracts";
import { authorizePrincipalAction } from "@octant/domain";
import type { ThreadMessageQueuePortDependencies } from "./threadMessageQueuePorts";

export interface ThreadMessageQueueAuthorityDependencies {
  readonly isLocalWindowLive: (scopeId: WindowId) => boolean;
  /** Whether a scope is a device still paired with this host. */
  readonly isPairedDevice: (scopeId: WindowId) => boolean;
  /** The current level of a person-paired device. A device no pairing proves has none. */
  readonly deviceAccessLevel: (scopeId: WindowId) => DeviceAccessLevel | undefined;
  readonly localWindowCanAccess: (
    scopeId: WindowId,
    mode: ThreadRoute,
    projectId: ProjectId | undefined,
  ) => boolean;
  readonly projectType: (projectId: ProjectId) => ThreadRoute | undefined;
  readonly hasActiveCheckoutProject: (projectId: ProjectId) => boolean;
}

/** The catalogued action a paired device sends a turn under, per mode. */
const DEVICE_SEND_ACTION: Readonly<Record<ThreadRoute, string>> = {
  [THREAD_ROUTE.text]: THREAD_REMOTE_ACTION.sendText,
  [THREAD_ROUTE.folder]: THREAD_REMOTE_ACTION.updateDocument,
  [THREAD_ROUTE.checkout]: THREAD_REMOTE_ACTION.planCheckoutTurn,
};

/**
 * Whose authority a queued message may wait under. A local window keeps its
 * own rule. A paired device has no window and no workspace, so it is judged
 * against its current level and the thread's Project. A snapshot uses the
 * route's read action. A change or dispatch requires the mode's send action.
 */
export function createThreadMessageQueueAuthority(
  deps: ThreadMessageQueueAuthorityDependencies,
): Pick<ThreadMessageQueuePortDependencies, "isWindowLive" | "canAccess"> {
  return {
    isWindowLive: (scopeId) => deps.isLocalWindowLive(scopeId) || deps.isPairedDevice(scopeId),
    canAccess: (scopeId, mode, projectId, intent) => {
      if (!deps.isPairedDevice(scopeId)) return deps.localWindowCanAccess(scopeId, mode, projectId);
      const accessLevel = deps.deviceAccessLevel(scopeId);
      const decision = authorizePrincipalAction({
        principalKind: "remote-device",
        action: intent === "read" ? "project.overview.read" : DEVICE_SEND_ACTION[mode],
        ...(accessLevel === undefined ? {} : { accessLevel }),
      });
      if (decision.kind !== "allow") return false;
      if (mode === THREAD_ROUTE.text)
        return projectId === undefined || deps.projectType(projectId) === THREAD_ROUTE.text;
      if (projectId === undefined) return false;
      return mode === THREAD_ROUTE.checkout
        ? deps.hasActiveCheckoutProject(projectId)
        : deps.projectType(projectId) === THREAD_ROUTE.folder;
    },
  };
}
