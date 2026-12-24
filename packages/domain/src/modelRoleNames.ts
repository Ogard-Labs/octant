import type { NATIVE_HARNESS_BUILT_IN_SLOT_IDS } from "@octant/contracts";
import { WORKER_ROLE_NAMES } from "./coordinatorWorkerChoicePolicy";

/**
 * The names a person sees for the built-in model roles, by the id each is
 * stored under. Planner and Small jobs are roles Settings hides; they keep a
 * name for the places that still show a saved one.
 */
export const BUILT_IN_MODEL_ROLE_NAMES: Readonly<
  Record<(typeof NATIVE_HARNESS_BUILT_IN_SLOT_IDS)[number], string>
> = {
  ...WORKER_ROLE_NAMES,
  task: "Scout",
  vision: "Sees images",
  advisor: "Advisor",
  plan: "Planner",
  smol: "Small jobs",
};

const BUILT_IN_NAMES_BY_ID: ReadonlyMap<string, string> = new Map(
  Object.entries(BUILT_IN_MODEL_ROLE_NAMES),
);

/** A model role's name by its id, or undefined when no role has that id any more. */
export type ModelRoleNames = (modelRole: string) => string | undefined;

/** A built-in role's name, or undefined for any other id. */
export function builtInModelRoleName(modelRole: string): string | undefined {
  return BUILT_IN_NAMES_BY_ID.get(modelRole);
}
