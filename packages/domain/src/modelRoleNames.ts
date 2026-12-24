import {
  MAX_NATIVE_HARNESS_SLOT_LABEL_LENGTH,
  NATIVE_HARNESS_BUILT_IN_SLOTS,
  type NATIVE_HARNESS_BUILT_IN_SLOT_IDS,
  type NativeHarnessRoutingConfiguration,
  type NativeHarnessSlotId,
} from "@octant/contracts";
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

/**
 * The names of the host's model roles: a built-in role's own name, the name
 * the person gave a role of theirs, or that role's id where it has no name.
 * A role that is neither built in nor among the host's roles has no name,
 * which is how a stage learns its role is gone.
 */
export function modelRoleNamesFor(
  configuration: Pick<NativeHarnessRoutingConfiguration, "slots">,
): ModelRoleNames {
  const own = new Map(configuration.slots.map((slot) => [String(slot.id), slot.label]));
  return (modelRole) =>
    builtInModelRoleName(modelRole) ??
    (own.has(modelRole) ? (own.get(modelRole) ?? modelRole) : undefined);
}

/**
 * Built-in roles no helper may name, so a review flow's check is never offered
 * them either. Sees images and Advisor do other jobs, and Planner and Small
 * jobs are roles Settings itself hides.
 */
export const MODEL_ROLES_NOT_FOR_HELPERS: ReadonlyArray<NativeHarnessSlotId> = [
  NATIVE_HARNESS_BUILT_IN_SLOTS.vision,
  NATIVE_HARNESS_BUILT_IN_SLOTS.advisor,
  NATIVE_HARNESS_BUILT_IN_SLOTS.plan,
  NATIVE_HARNESS_BUILT_IN_SLOTS.smol,
];

/** A model role a helper may name: the id it is stored under and the name a person sees. */
export interface HelperModelRole {
  readonly id: NativeHarnessSlotId;
  readonly name: string;
}

/**
 * The model roles a helper may name: every other built-in role (Builder,
 * Reviewer, Scout, Quick edit and Hard problems), whether or not it has
 * models, then the person's own in the order Settings keeps them. A role with
 * no models is still named, because it resolves as an unconfigured role does.
 */
export function modelRolesForHelpers(
  configuration: Pick<NativeHarnessRoutingConfiguration, "slots">,
): ReadonlyArray<HelperModelRole> {
  const builtIn = Object.values(NATIVE_HARNESS_BUILT_IN_SLOTS)
    .filter((id) => !MODEL_ROLES_NOT_FOR_HELPERS.includes(id))
    .map((id) => ({ id, name: builtInModelRoleName(id) ?? id }));
  const own = configuration.slots
    .filter((slot) => builtInModelRoleName(slot.id) === undefined)
    .map((slot) => ({ id: slot.id, name: slot.label ?? slot.id }));
  return [...builtIn, ...own];
}

/**
 * The id a new role gets from its name: lowercased, with every run of other
 * characters turned into one hyphen and hyphens trimmed from both ends.
 * Undefined when that leaves nothing that starts with a letter, which an id
 * must.
 */
export function modelRoleIdFromName(name: string): string | undefined {
  const id = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return /^[a-z][a-z0-9-]{0,63}$/.test(id) ? id : undefined;
}

/** Why a name cannot make a new role. Each is said under the name field. */
export type NewModelRoleProblem = "name-empty" | "name-too-long" | "no-id" | "id-taken";

export const NEW_MODEL_ROLE_PROBLEM_MESSAGES: Readonly<Record<NewModelRoleProblem, string>> = {
  "name-empty": "Give the role a name.",
  "name-too-long": `A role's name is at most ${String(MAX_NATIVE_HARNESS_SLOT_LABEL_LENGTH)} characters.`,
  "no-id": "Start the name with a letter.",
  "id-taken": "A role already has that name.",
};

/**
 * A new role from the name a person typed: its trimmed name and the id it is
 * stored under, or why the name will not do. An id a role already has, a
 * built-in one included, is refused, because the id is how a stage and a
 * helper name the role and it never changes afterwards.
 */
export function newModelRole(
  name: string,
  configuration: Pick<NativeHarnessRoutingConfiguration, "slots">,
):
  | { readonly status: "ok"; readonly id: string; readonly label: string }
  | { readonly status: "refused"; readonly reason: NewModelRoleProblem } {
  const label = name.trim();
  if (label.length === 0) return { status: "refused", reason: "name-empty" };
  if (label.length > MAX_NATIVE_HARNESS_SLOT_LABEL_LENGTH || /[\n\r]/.test(label))
    return { status: "refused", reason: "name-too-long" };
  const id = modelRoleIdFromName(label);
  if (id === undefined) return { status: "refused", reason: "no-id" };
  if (BUILT_IN_NAMES_BY_ID.has(id) || configuration.slots.some((slot) => String(slot.id) === id))
    return { status: "refused", reason: "id-taken" };
  return { status: "ok", id, label };
}
