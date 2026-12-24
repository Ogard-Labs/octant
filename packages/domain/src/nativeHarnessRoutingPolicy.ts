import {
  DEFAULT_HELPERS_OF_STARTED_THREADS,
  DEFAULT_NATIVE_HARNESS_JOB_SLOTS,
  NATIVE_HARNESS_BUILT_IN_SLOTS,
  type AgentRunRole,
  type CoordinatorModelRoleChoice,
  type HelpersOfStartedThreads,
  type NativeHarnessCandidateRejectionReason,
  type NativeHarnessJob,
  type NativeHarnessRejectedCandidate,
  type NativeHarnessRouteDecision,
  type NativeHarnessRouteFailureReason,
  type NativeHarnessRoutingConfiguration,
  type NativeHarnessSlot,
  type NativeHarnessSlotCandidate,
  type NativeHarnessSlotId,
  type UtcTimestamp,
} from "@octant/contracts";

/** What the resolver may know about one candidate before it is chosen. */
export interface NativeHarnessCandidateFacts {
  readonly ready: boolean;
  /**
   * Whether the harness can run this candidate itself. A role may list any
   * connected provider's model; absent means runnable, and a candidate that
   * is not is skipped like an ineligible one, never run in the harness. A
   * caller that runs the candidate on its own provider's runtime, as a helper
   * does, leaves it absent and judges the candidate through `refusals`.
   */
  readonly harnessRunnable?: boolean;
  /**
   * Reasons this caller refuses the candidate for this one call, such as a
   * Project's data rules or an input the model cannot take. Each is
   * journaled with the candidate like the resolver's own.
   */
  readonly refusals?: ReadonlyArray<NativeHarnessCandidateRejectionReason>;
  /** A recent failure that keeps this candidate out of the chain until then. */
  readonly coolingDown?: {
    readonly reason: NativeHarnessRouteFailureReason;
    readonly until: UtcTimestamp;
  };
}

export interface ResolveNativeHarnessRouteInput {
  readonly job: NativeHarnessJob;
  /**
   * The model role a helper named. Its list is walked in place of the role the
   * job is bound to, and the decision names it. The job still says what the
   * call is for.
   */
  readonly modelRole?: NativeHarnessSlotId;
  readonly host: NativeHarnessRoutingConfiguration;
  /** A Project's own configuration, consulted before the host's. */
  readonly project?: NativeHarnessRoutingConfiguration;
  /**
   * The roles a coordinator chose its own models for, consulted before the
   * Project's. Passed for the coordinator's own calls and for those of the
   * workers it started, and absent for every other thread.
   */
  readonly coordinator?: ReadonlyArray<CoordinatorModelRoleChoice> | undefined;
  readonly facts: (candidate: NativeHarnessSlotCandidate) => NativeHarnessCandidateFacts;
  /** Whether a slot's circuit breaker is open, which refuses the whole slot. */
  readonly circuitOpen?: (slotId: NativeHarnessSlotId) => boolean;
  /**
   * Whether the person confirmed using a role whose `askBeforeUsing` flag is on.
   * Absent or false refuses automatic routing into such a role with `approval-required`.
   */
  readonly approved?: boolean;
  /**
   * True when routing is continuing a stopped model onto a fallback. Refuses
   * with `fallback-disabled` when the resolved role has `continueOnFallback: false`.
   */
  readonly fallbackOnly?: boolean;
  readonly now: UtcTimestamp;
}

/** The harness job a child of this role performs. */
export function nativeHarnessJobForRole(role: AgentRunRole): NativeHarnessJob {
  switch (role) {
    case "research":
      return "researcher";
    case "implementation":
      return "implementer";
    case "review":
      return "reviewer";
    case "custom":
      return "custom";
  }
}

/**
 * Built-in roles no helper may name, so a review flow's check is never offered
 * them either. Sees images and Advisor do other jobs, and Planner and Small
 * jobs are roles Settings itself hides. Every other role, the person's own
 * included, is one a helper may name. The list is here, apart from the roles'
 * names, so the window's start-up code can read it without them.
 */
export const MODEL_ROLES_NOT_FOR_HELPERS: ReadonlyArray<NativeHarnessSlotId> = [
  NATIVE_HARNESS_BUILT_IN_SLOTS.vision,
  NATIVE_HARNESS_BUILT_IN_SLOTS.advisor,
  NATIVE_HARNESS_BUILT_IN_SLOTS.plan,
  NATIVE_HARNESS_BUILT_IN_SLOTS.smol,
];

/**
 * Whether model roles route a thread's helper that names no model. They
 * always do for a thread that reads as a coordinator and for a worker a
 * coordinator started, since that is where the person asked for
 * orchestration. In any other thread the helper takes the thread's own model
 * unless the person chose Use model roles for the threads they start.
 */
export function modelRolesRouteHelpers(input: {
  /** The thread reads as a coordinator, or a coordinator started it. */
  readonly coordinatorSide: boolean;
  readonly helpersOfStartedThreads: HelpersOfStartedThreads | undefined;
}): boolean {
  return (
    input.coordinatorSide ||
    (input.helpersOfStartedThreads ?? DEFAULT_HELPERS_OF_STARTED_THREADS) === "model-roles"
  );
}

/**
 * The role slot a job is bound to: the Project's own binding, else the
 * host's, explicit or default.
 */
export function nativeHarnessSlotIdForJob(input: {
  readonly job: NativeHarnessJob;
  readonly host: NativeHarnessRoutingConfiguration;
  readonly project?: NativeHarnessRoutingConfiguration;
}): NativeHarnessSlotId {
  // A Project may rebind a job; a job it leaves alone keeps the host's own
  // binding, explicit or default, rather than the built-in default.
  return (
    explicitBindingFor(input.job, input.project) ??
    bindingFor(input.job, input.host) ??
    NATIVE_HARNESS_BUILT_IN_SLOTS.default
  );
}

/**
 * Where one job's model call goes, and why.
 *
 * Resolution is a pure function of configuration and observed facts: the
 * job's binding names a slot, the slot's primary is used when it is ready and
 * not cooling down, and otherwise the first ready fallback is used and the
 * decision says so. A binding to a slot nobody configured routes to `default`
 * with a visible warning, except the advisor's: it costs an extra request on
 * every turn and the guide promises it runs only once configured, so an
 * advisor with no model of its own is off. Reading images is off the same way:
 * the Builder may not read images at all, and an image goes to another model
 * only where the person chose one for Sees images. No decision ever falls back
 * to a vendor list the user did not write.
 */
export function resolveNativeHarnessRoute(
  input: ResolveNativeHarnessRouteInput,
): NativeHarnessRouteDecision {
  const requestedSlotId = input.modelRole ?? nativeHarnessSlotIdForJob(input);
  const base = { job: input.job, decidedAt: input.now } as const;
  let slot = modelRoleListInForce(requestedSlotId, input);
  let unconfigured = false;
  if (slot === undefined && (input.job === "advisor" || input.job === "image-understanding")) {
    return {
      ...base,
      kind: "unroutable",
      slotId: requestedSlotId,
      reason: "slot-empty",
      rejected: [],
    };
  }
  if (slot === undefined) {
    unconfigured = true;
    slot = modelRoleListInForce(NATIVE_HARNESS_BUILT_IN_SLOTS.default, input);
    if (slot === undefined) {
      return {
        ...base,
        kind: "unroutable",
        slotId: requestedSlotId,
        reason: "slot-empty",
        rejected: [],
      };
    }
  }
  if (input.circuitOpen?.(slot.id) === true) {
    return { ...base, kind: "unroutable", slotId: slot.id, reason: "circuit-open", rejected: [] };
  }
  if (slot.askBeforeUsing === true && input.approved !== true) {
    return {
      ...base,
      kind: "unroutable",
      slotId: slot.id,
      reason: "approval-required",
      rejected: [],
    };
  }
  if (input.fallbackOnly === true && slot.continueOnFallback === false) {
    return {
      ...base,
      kind: "unroutable",
      slotId: slot.id,
      reason: "fallback-disabled",
      rejected: [],
    };
  }
  const rejected: NativeHarnessRejectedCandidate[] = [];
  let primaryFailure: NativeHarnessCandidateFacts["coolingDown"] | undefined;
  for (const [index, candidate] of slot.candidates.entries()) {
    if (index > 0 && slot.continueOnFallback === false) {
      return {
        ...base,
        kind: "unroutable",
        slotId: slot.id,
        reason: "fallback-disabled",
        rejected,
      };
    }
    const facts = input.facts(candidate);
    const reasons: NativeHarnessCandidateRejectionReason[] = [];
    if (facts.harnessRunnable === false) reasons.push("not-harness-runnable");
    reasons.push(...(facts.refusals ?? []));
    if (!facts.ready) reasons.push("provider-not-ready");
    if (facts.coolingDown !== undefined && facts.coolingDown.until > input.now) {
      reasons.push("provider-not-ready");
      if (index === 0) primaryFailure = facts.coolingDown;
    }
    if (reasons.length > 0) {
      rejected.push({ candidate, reasons: [...new Set(reasons)] });
      continue;
    }
    if (unconfigured) {
      return {
        ...base,
        kind: "unconfigured-slot",
        requestedSlotId,
        slotId: slot.id,
        candidate,
        rejected,
      };
    }
    if (index === 0) {
      return { ...base, kind: "primary", slotId: slot.id, candidate, rejected };
    }
    const primary = slot.candidates[0]!;
    return {
      ...base,
      kind: "failure-fallback",
      slotId: slot.id,
      candidate,
      from: primary,
      reason: primaryFailure?.reason ?? "endpoint-unavailable",
      cooldownUntil: primaryFailure?.until ?? input.now,
      rejected,
    };
  }
  return {
    ...base,
    kind: "unroutable",
    slotId: slot.id,
    reason: "no-eligible-candidate",
    rejected,
  };
}

function explicitBindingFor(
  job: NativeHarnessJob,
  configuration: NativeHarnessRoutingConfiguration | undefined,
): NativeHarnessSlotId | undefined {
  return configuration?.jobSlots.find((binding) => binding.job === job)?.slotId;
}

function bindingFor(
  job: NativeHarnessJob,
  configuration: NativeHarnessRoutingConfiguration | undefined,
): NativeHarnessSlotId | undefined {
  const explicit = explicitBindingFor(job, configuration);
  if (explicit !== undefined) return explicit;
  if (configuration === undefined) return undefined;
  return DEFAULT_NATIVE_HARNESS_JOB_SLOTS.find((binding) => binding.job === job)?.slotId;
}

/** Whose choice a role's list in force is. */
export type ModelRoleListSource = "coordinator" | "project" | "settings";

/** The three places a role's list is kept, nearest the thread first. */
export interface ModelRoleLists {
  readonly host: NativeHarnessRoutingConfiguration;
  readonly project?: NativeHarnessRoutingConfiguration | undefined;
  readonly coordinator?: ReadonlyArray<CoordinatorModelRoleChoice> | undefined;
}

/**
 * A role's list in force: a coordinator's own choice for the role, then the
 * Project's, then Settings'. Every route reads the list through this one
 * function (a helper's route, a role a helper names, a worker's start), so
 * the order is decided in one place.
 */
export function modelRoleListInForce(
  slotId: NativeHarnessSlotId | string,
  input: ModelRoleLists,
): NativeHarnessSlot | undefined {
  return modelRoleListInForceWithSource(slotId, input)?.slot;
}

/** As `modelRoleListInForce`, saying whose choice the list is. */
export function modelRoleListInForceWithSource(
  slotId: NativeHarnessSlotId | string,
  input: ModelRoleLists,
): { readonly slot: NativeHarnessSlot; readonly source: ModelRoleListSource } | undefined {
  const id = String(slotId);
  const own = input.coordinator?.find((role) => String(role.id) === id);
  if (own !== undefined) return { slot: own, source: "coordinator" };
  const project = input.project?.slots.find((slot) => String(slot.id) === id);
  if (project !== undefined) return { slot: project, source: "project" };
  const settings = input.host.slots.find((slot) => String(slot.id) === id);
  return settings === undefined ? undefined : { slot: settings, source: "settings" };
}
