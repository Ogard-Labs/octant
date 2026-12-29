import { THREAD_REMOTE_ACTION, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { DeviceAccessLevel, ThreadRoute, ProjectId, WindowId } from "@octant/contracts";
import { authorizePrincipalAction } from "@octant/domain";
import { hubActRefusal, type HubActScopePort } from "../hub/hubActScope";
import type { ThreadMessageQueuePortDependencies } from "./threadMessageQueuePorts";

export interface ThreadMessageQueueAuthorityDependencies {
  readonly isLocalWindowLive: (scopeId: WindowId) => boolean;
  /** Whether a scope is a device still paired with this host. */
  readonly isPairedDevice: (scopeId: WindowId) => boolean;
  /** The current level of a person-paired device. Hub-introduced devices have no level. */
  readonly deviceAccessLevel: (scopeId: WindowId) => DeviceAccessLevel | undefined;
  readonly localWindowCanAccess: (
    scopeId: WindowId,
    mode: ThreadRoute,
    projectId: ProjectId | undefined,
  ) => boolean;
  readonly projectType: (projectId: ProjectId) => ThreadRoute | undefined;
  readonly hasActiveCheckoutProject: (projectId: ProjectId) => boolean;
  /**
   * Whether a paired device is the host's own person's (`PersonDevices`): one
   * the person paired here, or an owner device this host honors. The Act
   * item holds every other device. The queue asks the same rule as every
   * other area, so an owner device is not the person on a send and a guest
   * on its own queue.
   */
  readonly isPersonDevice: (deviceId: string) => boolean;
  /** The member's Act item, read at each check; undefined while this host is in no hub. */
  readonly hubActScope?: () => HubActScopePort | undefined;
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
      // A queued checkout turn is held to the Act item as a sent one is, at
      // enqueue and at every dispatch; otherwise queueing would carry a
      // hub-introduced device's turn into a Project the item does not name.
      return mode === THREAD_ROUTE.checkout
        ? deps.hasActiveCheckoutProject(projectId) &&
            (deps.isPersonDevice(String(scopeId)) ||
              hubActRefusal(deps.hubActScope?.(), String(projectId), "turn") === undefined)
        : deps.projectType(projectId) === THREAD_ROUTE.folder;
    },
  };
}
