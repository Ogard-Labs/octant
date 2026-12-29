import {
  NATIVE_HARNESS_BUILT_IN_SLOTS,
  type NativeHarnessRoutingConfiguration,
  type NativeHarnessSlotId,
} from "@octant/contracts";

/**
 * Built-in roles no helper may name, so a review flow's check is never offered
 * them either. Sees images and Advisor do other jobs, and Planner and Small
 * jobs are roles Settings itself hides. Every other role, the person's own
 * included, is one a helper may name. The list is here, apart from the roles'
 * names and the routing rules, so the window's start-up code reads it without
 * them.
 */
export const MODEL_ROLES_NOT_FOR_HELPERS: ReadonlyArray<NativeHarnessSlotId> = [
  NATIVE_HARNESS_BUILT_IN_SLOTS.vision,
  NATIVE_HARNESS_BUILT_IN_SLOTS.advisor,
  NATIVE_HARNESS_BUILT_IN_SLOTS.plan,
  NATIVE_HARNESS_BUILT_IN_SLOTS.smol,
];

/**
 * Whether model roles are set up for helpers: a role a helper is routed by
 * holds a model. With none, no helper is routed by a role, and each takes its
 * thread's model. A helper is routed by every role but the few no helper may
 * name, which are the roles `modelRolesForHelpers` lists; this reads them
 * without their names, since the window asks at start-up.
 */
export function helperModelRolesSetUp(
  configuration: Pick<NativeHarnessRoutingConfiguration, "slots">,
): boolean {
  return configuration.slots.some(
    (slot) => !MODEL_ROLES_NOT_FOR_HELPERS.includes(slot.id) && slot.candidates.length > 0,
  );
}

/**
 * Whether Builder holds a model in Settings. Every empty worker role falls
 * back to Builder, so without one the host picks no worker's model from the
 * roles and starts no automatic worker review. It answers for Settings' roles
 * as `workerRolesConfigured` does for the lists in force, apart from it since
 * the window asks at start-up.
 */
export function builderRoleSetUp(
  configuration: Pick<NativeHarnessRoutingConfiguration, "slots">,
): boolean {
  return configuration.slots.some(
    (slot) => slot.id === NATIVE_HARNESS_BUILT_IN_SLOTS.default && slot.candidates.length > 0,
  );
}
