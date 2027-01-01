import type { ThreadMessageQueueScope, WindowId, FolderThreadAccess } from "@octant/contracts";
import { folderThreadAccessWithin } from "@octant/domain";
import { isRoutineHostScope } from "../routineHostScope";

/**
 * The running turn's level beside the one the sender's own turn would run at,
 * both in Work's words, which Code's levels map to.
 */
export interface SteeredTurnLevels {
  readonly running: FolderThreadAccess;
  readonly own: FolderThreadAccess;
}

export interface PersonSteeringOptions {
  readonly isLocalWindowLive: (scopeId: WindowId) => boolean;
  /** Whether a scope is a device still paired with this host. */
  readonly isPairedDevice: (scopeId: WindowId) => boolean;
  /** Whether that device is held to less than the host's own person. */
  readonly isRestrictedDevice: (scopeId: WindowId) => boolean;
  /** `none` in a mode without levels; undefined when either level cannot be read. */
  readonly levels: (
    scope: ThreadMessageQueueScope,
    scopeId: WindowId,
  ) => SteeredTurnLevels | "none" | undefined;
  /** Holds the running turn to a device's own limits; the answer lifts that hold. */
  readonly holdToDevice: (threadId: string) => (() => void) | undefined;
}

/** Permission to offer one message; `declined` is called if the runtime did not take it. */
export interface SteeringAdmission {
  readonly declined: () => void;
}

/**
 * Whether a message waiting under a scope may enter the running turn. The
 * host's own person steers, at a window or from a device they paired at Full;
 * every other device and the host's own scope wait for the next turn.
 *
 * A device's message keeps the limits of a turn the device sends itself. Two
 * of a window's turn go past those, and each is kept here:
 *
 * - The level. A window can hold Full access for its session alone, and a
 *   routine keeps the level it was given. A turn above the level the device's
 *   own turn would run at takes no message from it, so that one waits.
 * - The tools only a window's turn has (a folder or document the person let
 *   that turn use, and, below Full access, arming a wait with no card). The turn takes the
 *   message and loses those from then on, before its runtime is asked.
 */
export function createPersonSteering(
  options: PersonSteeringOptions,
): (scope: ThreadMessageQueueScope, scopeId: WindowId) => SteeringAdmission | undefined {
  return (scope, scopeId) => {
    if (!options.isPairedDevice(scopeId))
      return !isRoutineHostScope(scopeId) && options.isLocalWindowLive(scopeId)
        ? { declined: () => undefined }
        : undefined;
    if (options.isRestrictedDevice(scopeId)) return undefined;
    const levels = options.levels(scope, scopeId);
    if (levels === undefined) return undefined;
    if (levels !== "none" && !folderThreadAccessWithin(levels.running, levels.own))
      return undefined;
    const release = options.holdToDevice(String(scope.threadId));
    return release === undefined ? undefined : { declined: release };
  };
}
