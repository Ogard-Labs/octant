import type {
  HelpersOfStartedThreads,
  NativeHarnessRoutingConfiguration,
  ThreadHelperModel,
} from "@octant/contracts";
import { MODEL_ROLES_NOT_FOR_HELPERS, modelRolesRouteHelpers } from "./nativeHarnessRoutingPolicy";

/** The one model a person picked for a thread's helpers. */
export type PickedHelperModel = Extract<ThreadHelperModel, { readonly kind: "model" }>;

/**
 * What the host reads about a thread and its Settings at a helper's start.
 * None of it comes from a tool input or a client value.
 */
export interface HelperModelFacts {
  /** The thread reads as a coordinator, or a coordinator started it. */
  readonly coordinatorSide: boolean;
  /** Settings' Agents in threads you start. */
  readonly helpersOfStartedThreads: HelpersOfStartedThreads | undefined;
  /** Settings' Choose agent models per thread; absent is off. */
  readonly helperModelsPerThread: boolean | undefined;
  /** The choice kept on the thread's own record; absent is Use Settings. */
  readonly threadChoice: ThreadHelperModel | undefined;
}

/** What picks the model of a helper that names neither a model nor a role. */
export type UnnamedHelperModel =
  | { readonly kind: "model-roles" }
  | { readonly kind: "thread-model" }
  | { readonly kind: "picked-model"; readonly model: PickedHelperModel };

/** What picks the model of one helper start. */
export type HelperModelSource =
  | { readonly kind: "named-model" }
  | { readonly kind: "named-role" }
  | UnnamedHelperModel;

/**
 * The thread's own choice as far as it is read: only while the switch is on,
 * and never on the coordinator side. A choice kept on a thread while the
 * switch is off stays stored and is not read, so no thread behaves by a
 * choice the person cannot see.
 */
export function threadHelperModelInForce(facts: HelperModelFacts): ThreadHelperModel | undefined {
  if (facts.coordinatorSide || facts.helperModelsPerThread !== true) return undefined;
  return facts.threadChoice;
}

/**
 * What a helper that names neither a model nor a role runs on. A coordinator
 * and a worker always follow model roles. In a thread a person starts, the
 * thread's own choice applies while the switch is on, and otherwise Settings'
 * Agents in threads you start.
 */
export function unnamedHelperModel(facts: HelperModelFacts): UnnamedHelperModel {
  const own = threadHelperModelInForce(facts);
  if (own !== undefined) {
    return own.kind === "model" ? { kind: "picked-model", model: own } : { kind: own.kind };
  }
  return modelRolesRouteHelpers(facts) ? { kind: "model-roles" } : { kind: "thread-model" };
}

/**
 * What wins at a helper's start, in order: a model the agent names, then a
 * role the agent names, then the thread's own choice while the switch is on,
 * then Settings. This is the one place that states the order.
 */
export function helperModelSource(
  facts: HelperModelFacts & {
    /** What the agent named in its call, if anything. A model wins over a role. */
    readonly named?: "model" | "role" | undefined;
  },
): HelperModelSource {
  if (facts.named === "model") return { kind: "named-model" };
  if (facts.named === "role") return { kind: "named-role" };
  return unnamedHelperModel(facts);
}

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

/** One choice the Agents row offers. `settings` is Use Settings: no choice on the thread. */
export type ThreadHelperModelOption = "settings" | ThreadHelperModel["kind"];

/**
 * The choices the Agents row offers, in order. Model roles is offered only
 * once roles are set up, since it would otherwise pick nothing.
 */
export function threadHelperModelOptions(input: {
  readonly rolesSetUp: boolean;
}): ReadonlyArray<ThreadHelperModelOption> {
  return [
    "settings",
    "thread-model",
    ...(input.rolesSetUp ? (["model-roles"] as const) : []),
    "model",
  ];
}

/** Why a thread cannot keep a choice for its helpers. */
export type ThreadHelperModelRefusal =
  | "not-a-person"
  | "coordinator"
  | "worker"
  | "roles-not-set-up"
  | "provider-unknown";

/** What each refusal says. */
export const THREAD_HELPER_MODEL_REFUSALS: Readonly<Record<ThreadHelperModelRefusal, string>> = {
  "not-a-person":
    "Only you, from a window or a device you paired, can choose the model a thread's agents run on.",
  coordinator: "A coordinator's agents follow model roles, so it keeps no choice of its own.",
  worker: "A worker's agents follow model roles, so it keeps no choice of its own.",
  "roles-not-set-up": "Set up model roles in Settings before a thread's agents use them.",
  "provider-unknown": "That model's provider account is not on this computer.",
};

/**
 * Whether a thread may keep `choice` for its helpers, checked the same way
 * when the thread is created and at a later change. Returning to Use Settings
 * (no choice) is refused only where the field itself is: only a person sets
 * it, and a coordinator and a worker never carry one. Whether a picked model
 * can run a helper is judged at each helper start, not here, as a role's
 * model is.
 */
export function threadHelperModelRefusal(input: {
  /** The change comes from a person: a window on the host or a device they paired. */
  readonly fromPerson: boolean;
  /** The thread reads as a coordinator now. */
  readonly coordinator: boolean;
  /** A coordinator started the thread. */
  readonly worker: boolean;
  readonly choice: ThreadHelperModel | undefined;
  readonly rolesSetUp: boolean;
  /** Whether the host holds the provider account a picked model names. */
  readonly providerKnown: (providerInstanceId: PickedHelperModel["providerInstanceId"]) => boolean;
}): ThreadHelperModelRefusal | undefined {
  if (!input.fromPerson) return "not-a-person";
  if (input.coordinator) return "coordinator";
  if (input.worker) return "worker";
  if (input.choice?.kind === "model-roles" && !input.rolesSetUp) return "roles-not-set-up";
  if (input.choice?.kind === "model" && !input.providerKnown(input.choice.providerInstanceId)) {
    return "provider-unknown";
  }
  return undefined;
}

/** Whether two choices are the same choice, absent meaning Use Settings in both. */
export function sameThreadHelperModel(
  a: ThreadHelperModel | undefined,
  b: ThreadHelperModel | undefined,
): boolean {
  if (a === undefined || b === undefined) return a === b;
  if (a.kind !== "model" || b.kind !== "model") return a.kind === b.kind;
  return (
    String(a.providerInstanceId) === String(b.providerInstanceId) &&
    String(a.modelId) === String(b.modelId) &&
    a.reasoning === b.reasoning
  );
}
