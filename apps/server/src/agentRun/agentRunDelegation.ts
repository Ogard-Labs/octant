import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ConversationInputPolicy } from "@octant/contracts/conversation-inputs";
import {
  LOCAL_HOST_ID,
  MAX_PROVIDER_TOOL_RESULT_BYTES,
  decodeAgentRunControlRequest,
  decodeAgentRunParentThreadId,
  decodeAgentRunResumeRequest,
  decodeAgentRunSteerRequest,
  decodeProjectId,
  decodeProviderInstanceId,
  decodeProviderModelId,
  acpAgentProfile,
  isAcpAgentKind,
  nativeHarnessSlotCandidateKey,
  personalSignInRefusals,
  ProviderFailureCategory,
  type ProviderSignInFacts,
  type AgentRun,
  type AgentRunRole,
  type AgentRunControlRequest,
  type NativeHarnessCandidateRejectionReason,
  type NativeHarnessRejectedCandidate,
  type NativeHarnessRouteDecision,
  type ThreadRoute,
  type PeerCapabilityTarget,
  type Project,
  type ProviderExecutionPolicy,
  type ProviderInstance,
  type ProviderModel,
  type ProviderModelOption,
  type ProviderModelOptionValues,
} from "@octant/contracts";
import {
  AgentRunPolicyRejected,
  agentRunHelperCeiling,
  narrowAgentRunGrant,
  type AgentRunHelperLevel,
  clampAgentRunAuthority,
  effectiveAgentRunExecutionTarget,
  allowedAgentRunRolesForMode,
  formatOrchestrationModelOptions,
  modelCanTakeDelegatedWork,
  nativeHarnessJobForRole,
  type OrchestrationModelOptionSummary,
  redactDiagnosticText,
  resolveOrchestrationModelOptionValues,
  resolveProviderInstanceIdentifier,
  SUBAGENT_REASONING_OPTION_IDS,
  subagentReasoningValues,
} from "@octant/domain";
import type { HelperModelRole } from "@octant/domain/model-role-names";
import type { PickedHelperModel } from "@octant/domain/thread-helper-model-policy";
import type {
  ExternalContentIngestionResult,
  RecordExternalContentIngestionInput,
} from "../context/externalContentIngestionStore";
import type { NativeHarnessRouter } from "../harness/nativeHarnessRouter";
import {
  admitAgentRunControlRequest,
  type AgentRunControlAdmissionDependencies,
} from "./agentRunControlAdmission";
import {
  AgentRunControlRefused,
  resolveAgentRunControlFacts,
  type AgentRunControlParentFacts,
} from "./agentRunControlService";
import {
  AgentRunOrchestrationError,
  type AdmitAgentRunInput,
  type AgentRunOrchestrationService,
} from "./agentRunOrchestrationService";
import type { AgentRunPersistenceService } from "./agentRunPersistenceService";

export interface AgentsToolTargetModel {
  readonly id: string;
  readonly label: string;
  readonly options?: ReadonlyArray<OrchestrationModelOptionSummary>;
}

/** Host-filtered targets for this parent, including supported reasoning and model options. */
export interface AgentsToolTarget {
  readonly providerInstanceId: string;
  readonly displayName: string;
  readonly driverKind: string;
  readonly modelIds: ReadonlyArray<string>;
  readonly reasoningByModel?: Readonly<Record<string, ReadonlyArray<string>>>;
  readonly models?: ReadonlyArray<AgentsToolTargetModel>;
  readonly omittedModels?: number;
}

/**
 * A provider this parent may not target, with why. `capabilities` reports
 * these beside the targets so the model never guesses at a provider that is
 * missing from the list, and can tell the person what would make it eligible.
 */
export interface AgentsToolUnavailableTarget {
  readonly providerInstanceId: string;
  readonly displayName: string;
  readonly driverKind: string;
  readonly reason:
    | "disabled"
    | "not-ready"
    | "tools-unsupported"
    | "project-policy"
    | "helper-runs-refused";
  /** The sentence a refused helper run on it shows, when its sign-in names one. */
  readonly message?: string;
}

/**
 * Why a helper never runs on this provider instance, or undefined. A personal
 * sign-in keeps the runs its vendor does not cover. An Agent Platform sign-in
 * reads the host's Application Default Credentials, which only a launch
 * outside Strict may read (maintainer decision, 2026-11-22). A helper child
 * launches with no Strict override of its own — nothing hands it the parent's
 * setting — and admitting unsandboxed helpers would widen helper authority,
 * which needs its own decision; so Check connection's Ready does not mean a
 * child could sign in.
 */
export function helperRunRefusalOf(instance: ProviderSignInFacts | undefined): string | undefined {
  const personal = personalSignInRefusals(instance)?.refusesHelperRuns;
  if (personal !== undefined || instance === undefined) return personal;
  const configuration = instance.configuration;
  if (
    !isAcpAgentKind(instance.driverKind) ||
    configuration === undefined ||
    !("authentication" in configuration) ||
    configuration.authentication !== "agent-platform"
  )
    return undefined;
  return `${acpAgentProfile(instance.driverKind).name} can't run as another thread's agent when it signs in with Agent Platform: such an agent can't read your Application Default Credentials. Use a Gemini API key account for it.`;
}

export interface AgentRunDelegationInput {
  readonly role?: AgentRunRole;
  readonly task: string;
  readonly providerInstanceId?: string;
  readonly modelId?: string;
  /**
   * The id of a model role. The host walks that role's list and picks the
   * model, in any thread that can start a helper. It only picks the model:
   * `role` still decides what the helper may do.
   */
  readonly modelRole?: string;
  readonly reasoning?: string;
  readonly options?: Readonly<Record<string, string | boolean>>;
  readonly includeParentContext?: boolean;
  readonly contextInputPolicy?: ConversationInputPolicy;
  readonly after?: ReadonlyArray<string>;
  /** Sibling children with the same label are shown side by side; the host ranks nothing. */
  readonly compareGroup?: string;
  /** The guardrail level this helper runs at, up to the parent's own; absent is the parent's. */
  readonly level?: AgentRunHelperLevel;
  /**
   * Invoked once the run is accepted with its assigned `runId`, before
   * `orchestration.start` builds child tools and launches the session.
   */
  readonly beforeStart?: (runId: string) => void;
}

export interface AgentRunDelegationRouting {
  readonly router: Pick<NativeHarnessRouter, "resolve">;
  /**
   * Whether model roles route this thread's helper that names no model: the
   * thread reads as a coordinator, a coordinator started it, or the person
   * chose Model roles for the threads they start. Otherwise the helper
   * takes the thread's own provider, model and options. The host answers at
   * each helper start; no tool input or client value reaches it.
   */
  readonly modelRolesApply: () => boolean;
  /**
   * The one model the person picked for this thread's helpers, while that
   * choice is in force: a thread the person started, with Settings letting a
   * thread choose. It stands in for a model the agent did not name, is judged
   * as a named one is, and nothing replaces it when it cannot run the helper.
   * The host answers at each helper start from its own records; no tool input
   * or client value reaches it. Absent, or undefined, is no such choice.
   */
  readonly pickedModel?: () => PickedHelperModel | undefined;
  /**
   * The model roles a helper may name, with the names a person sees, read
   * from the host's own settings at each call.
   */
  readonly modelRoles: () => ReadonlyArray<HelperModelRole>;
  readonly recordDecision: (
    parent: AgentRunControlParentFacts,
    decision: NativeHarnessRouteDecision,
  ) => void;
}

export const LEAD_STEER_PREFIX = "[From parent lead]\n\n";
export const MAX_STEER_DELIVERED_LENGTH = 4096;
export const MAX_LEAD_STEER_MESSAGE_LENGTH = MAX_STEER_DELIVERED_LENGTH - LEAD_STEER_PREFIX.length;

export interface AgentRunDelegationOptions {
  readonly admission: AgentRunControlAdmissionDependencies;
  readonly orchestration: Pick<AgentRunOrchestrationService, "start"> &
    Partial<Pick<AgentRunOrchestrationService, "resume" | "steer" | "waitsForProviderSlot">>;
  readonly persistence: Pick<AgentRunPersistenceService, "getById"> &
    Partial<Pick<AgentRunPersistenceService, "lowerScopeOrigin">>;
  readonly mode: ThreadRoute;
  readonly parentThreadId: string;
  readonly windowId: string;
  readonly uuid: () => string;
  /** Where the calling turn, or the person who starts the agent, came from; read as it starts. */
  readonly coordinatorScopeOrigin?: () => AdmitAgentRunInput["coordinatorScopeOrigin"];
  /**
   * The targets a helper may run on, judged at `executionPolicy` when given
   * (never above the parent's own level), else at the parent's level.
   */
  readonly listTargets: (
    executionPolicy?: ProviderExecutionPolicy,
  ) => ReadonlyArray<AgentsToolTarget>;
  /**
   * Enabled providers this parent may not target, with why, judged at
   * `executionPolicy` as `listTargets` is; absent lists none.
   */
  readonly listUnavailableTargets?: (
    executionPolicy?: ProviderExecutionPolicy,
  ) => ReadonlyArray<AgentsToolUnavailableTarget>;
  readonly routing?: AgentRunDelegationRouting;
  /**
   * Outside content the thread read gates its helpers: never true at Full
   * access, nor once the person has answered for the thread.
   */
  readonly isTainted?: () => boolean;
  /**
   * Asks the person, once for the thread, whether it may start helpers after
   * reading outside content, and keeps a yes. Absent where the turn has no way
   * to ask its person, or runs in Plan; the delegation is then refused.
   */
  readonly askMarkedDelegation?: (signal?: AbortSignal) => Promise<boolean>;
  readonly isPaused?: () => boolean;
  readonly projectId?: string | undefined;
  /**
   * Whether the person's Auto reviewer (the Project's, else Settings') can
   * answer a helper's prompts on `target`, the runtime the helper runs on: a
   * Code helper, in its own worktree, where Shield can run on that runtime.
   * A helper's session has no reviewer of the provider's own, so that choice
   * means Shield for it. Absent, no helper records one, so Auto under a Full
   * access parent is refused.
   */
  readonly shieldReviewsHelpers?: (target: {
    readonly providerInstanceId: AgentRunControlParentFacts["parentRoute"]["providerInstanceId"];
    readonly modelId: AgentRunControlParentFacts["parentRoute"]["modelId"];
  }) => boolean;
}

export type AgentRunDelegationResult =
  | {
      readonly status: "accepted";
      readonly runId: string;
      readonly lifecycleStatus: string;
      /** Why a helper that has not started is waiting: a full provider. */
      readonly reason?: string;
      readonly target: {
        readonly providerInstanceId: string;
        readonly modelId: string;
        readonly reasoning?: string;
        readonly options?: ProviderModelOptionValues;
      };
      readonly route?: NativeHarnessRouteDecision;
    }
  | {
      readonly status: "refused";
      readonly reason: string;
      readonly message?: string;
      /** With `delegate-model-role-unknown`: the ids of the roles a helper may name. */
      readonly modelRoles?: ReadonlyArray<string>;
    };

/**
 * Why `modelRole` cannot come with what it was given. A role picks the model,
 * so it cannot come beside one the agent names. A computer's model roles never
 * cross a link, so a helper on a linked computer is never given one of this
 * computer's.
 */
export const MODEL_ROLE_CONFLICT_MESSAGES = {
  target:
    "modelRole picks the model, so it cannot come with providerInstanceId or modelId. Pass modelRole alone, or name the model and leave modelRole out.",
  member:
    "A computer's model roles never cross a link, so modelRole cannot come with member. Leave modelRole out: the linked computer picks the model by its own settings, or name a model from its capabilities.",
} as const;

function unknownModelRoleRefusal(roles: ReadonlyArray<HelperModelRole>): AgentRunDelegationResult {
  const modelRoles = roles.map((role) => String(role.id));
  return {
    status: "refused",
    reason: "delegate-model-role-unknown",
    message: `No model role a helper may name has that id. Name one of: ${modelRoles.join(", ")}.`,
    modelRoles,
  };
}

/**
 * What the agent reads when the role it named has Ask before using. No card
 * asks the person here, so the thread tells them. `asking` is the role whose
 * choice it is: the named one, or Builder where the named role has no models
 * of its own.
 */
function modelRoleAsksFirstMessage(named: HelperModelRole, asking: HelperModelRole): string {
  const borrowed =
    String(asking.id) === String(named.id)
      ? ""
      : `${named.name} has no models of its own and uses ${asking.name}'s. `;
  return `${borrowed}${asking.name} has Ask before using turned on, so no helper starts on it unasked. Tell the person: they can turn that off where the role's models are chosen (Settings → Orchestration → Model roles, the Project's models, or a coordinator's Model routing), or tag a model for this helper.`;
}

/**
 * Below Full access a tainted parent starts helpers only once its person has
 * said it may, and a helper's own reply taints its parent, so a lead that
 * delegated once and took the result in meets this on its next delegation.
 * The bare reason code left the model and the person with nothing to act on.
 */
const TAINTED_DELEGATION_MESSAGE =
  "This thread has taken in outside content (a helper's reply counts), so it cannot start more helpers unless its person allows that for the thread. A person can review what it read and clear that from the Outside content row in Environment, or the work can continue in a new thread.";

/**
 * What a thread that has read outside content asks its person before it
 * starts a helper. One wording wherever it is put: in the thread's own
 * approval when its agent delegates, and on a side-task card when the person
 * starts an agent from an offer of that thread.
 */
export const MARKED_DELEGATION_QUESTION =
  "Let this thread start agents? It has read outside content (an agent's reply counts), which may be steering what it asks an agent to do. Approving covers the agents this thread starts later.";

/**
 * Whether outside content stops this delegation. A thread that can ask its
 * person does, once: their yes is kept for the thread, so the next call finds
 * the thread no longer gated and asks nobody.
 */
async function markedDelegationRefused(
  options: AgentRunDelegationOptions,
  signal: AbortSignal | undefined,
): Promise<boolean> {
  if (options.isTainted?.() !== true) return false;
  return options.askMarkedDelegation === undefined || !(await options.askMarkedDelegation(signal));
}

/**
 * Why this parent starts no helper at all: its own provider's declared
 * refusal, so capabilities report delegation blocked before the model tries.
 */
const DEFAULT_CAPABILITY_MODELS_PER_PROVIDER = 25;

function parentFactsOf(options: AgentRunDelegationOptions): AgentRunControlParentFacts | undefined {
  let parentThreadId: AgentRunControlRequest["parentThreadId"];
  try {
    parentThreadId = decodeAgentRunParentThreadId(options.parentThreadId);
  } catch {
    return undefined;
  }
  return options.admission.authorizeCreation({ parentThreadId, windowId: options.windowId });
}

function parentHelperRunRefusal(options: AgentRunDelegationOptions): string | undefined {
  return parentFactsOf(options)?.helperRunRefusal;
}

/** Filters and bounds advertised targets and unavailable providers for an optional `search` query. */
export function filterCapabilityTargets<
  TTarget extends PeerCapabilityTarget,
  TUnavailable extends {
    readonly providerInstanceId: string;
    readonly displayName: string;
    readonly driverKind: string;
  },
>(
  targets: ReadonlyArray<TTarget>,
  unavailableTargets: ReadonlyArray<TUnavailable>,
  search?: string,
): {
  readonly targets: ReadonlyArray<TTarget>;
  readonly unavailableTargets: ReadonlyArray<TUnavailable>;
} {
  const needle = search?.trim().toLowerCase();
  if (needle === undefined || needle.length === 0) {
    return {
      targets: targets.map((target) => {
        if (
          target.models === undefined ||
          target.models.length <= DEFAULT_CAPABILITY_MODELS_PER_PROVIDER
        ) {
          return target;
        }
        return {
          ...target,
          models: target.models.slice(0, DEFAULT_CAPABILITY_MODELS_PER_PROVIDER),
          omittedModels: target.models.length - DEFAULT_CAPABILITY_MODELS_PER_PROVIDER,
        };
      }),
      unavailableTargets,
    };
  }
  const matchesText = (value: string | undefined): boolean =>
    value !== undefined && value.toLowerCase().includes(needle);
  const filteredTargets: Array<TTarget> = [];
  for (const target of targets) {
    const providerMatches =
      matchesText(target.displayName) ||
      matchesText(target.providerInstanceId) ||
      matchesText(target.driverKind);
    if (providerMatches) {
      filteredTargets.push(target);
      continue;
    }
    const matchingIds = new Set<string>();
    for (const modelId of target.modelIds) {
      if (matchesText(modelId)) matchingIds.add(modelId);
    }
    for (const model of target.models ?? []) {
      if (matchesText(model.id) || matchesText(model.label)) {
        matchingIds.add(model.id);
      }
    }
    if (matchingIds.size === 0) continue;
    filteredTargets.push({
      ...target,
      modelIds: target.modelIds.filter((id) => matchingIds.has(id)),
      ...(target.reasoningByModel === undefined
        ? {}
        : {
            reasoningByModel: Object.fromEntries(
              Object.entries(target.reasoningByModel).filter(([id]) => matchingIds.has(id)),
            ),
          }),
      ...(target.models === undefined
        ? {}
        : { models: target.models.filter((model) => matchingIds.has(model.id)) }),
    });
  }
  const filteredUnavailable = unavailableTargets.filter(
    (entry) =>
      matchesText(entry.displayName) ||
      matchesText(entry.providerInstanceId) ||
      matchesText(entry.driverKind),
  );
  return {
    targets: filteredTargets,
    unavailableTargets: filteredUnavailable,
  };
}

export function agentRunDelegationCapabilities(
  options: AgentRunDelegationOptions,
  query?: { readonly search?: string },
) {
  const posture = options.admission.settings.current().creationPosture;
  // A thread that can still ask its person is not blocked: the call asks.
  const tainted = options.isTainted?.() === true && options.askMarkedDelegation === undefined;
  const paused = options.isPaused?.() === true;
  const parent = parentFactsOf(options);
  const refused = (parent?.helperRunRefusal ?? parent?.newDelegationRefusal) !== undefined;
  const targets = options.listTargets();
  const unavailable = options.listUnavailableTargets?.() ?? [];
  const filtered = filterCapabilityTargets(targets, unavailable, query?.search);
  const modelRoles =
    options.routing === undefined
      ? undefined
      : helperModelRolesNow(options.routing, parent, targets, unavailable);
  const picked = options.routing?.pickedModel?.();
  const unnamed =
    options.routing === undefined
      ? undefined
      : picked !== undefined
        ? ("picked-model" as const)
        : options.routing.modelRolesApply()
          ? ("model-roles" as const)
          : ("thread-model" as const);
  return {
    posture,
    ...(parent === undefined
      ? {}
      : {
          inheritedProviderInstanceId: String(parent.parentRoute.providerInstanceId),
          inheritedModelId: String(parent.parentRoute.modelId),
          ...(parent.parentRoute.reasoning === undefined
            ? {}
            : { inheritedReasoning: parent.parentRoute.reasoning }),
          ...(parent.parentRoute.modelOptionValues === undefined
            ? {}
            : { inheritedOptions: parent.parentRoute.modelOptionValues }),
        }),
    delegationBlocked: posture !== "automatic" || tainted || paused || refused,
    ...(refused
      ? { reason: "helper-runs-refused" }
      : paused
        ? { reason: "session-paused" }
        : tainted
          ? { reason: "delegate-tainted" }
          : posture !== "automatic"
            ? { reason: "creation-posture-off" }
            : {}),
    roles: [...allowedAgentRunRolesForMode(options.mode)],
    // What `modelRole` may name. `roles` says what a helper may do; these say
    // which of the person's lists picks its model.
    ...(modelRoles === undefined ? {} : { modelRoles }),
    targetSelection: {
      explicit: true,
      // What a helper that names no model runs on: the model role for its
      // job, this thread's own model (`inherited*`), or the one model the
      // person picked for this thread's helpers (`pickedModel`). Said in
      // words so a false `roleSlots` is not read as "name a model".
      ...(unnamed === undefined ? {} : { unnamed }),
      ...(picked === undefined
        ? {}
        : {
            pickedModel: {
              providerInstanceId: String(picked.providerInstanceId),
              modelId: String(picked.modelId),
              ...(picked.reasoning === undefined ? {} : { reasoning: picked.reasoning }),
            },
          }),
      roleSlots: unnamed === "model-roles",
      reasoning: "advertised-values-only",
      options: "advertised-values-only",
    },
    dependencies: true,
    parentContext: options.admission.parentContext !== undefined,
    targets: filtered.targets,
    unavailableTargets: filtered.unavailableTargets,
  } as const;
}

/** The declared refusal of an explicit target its provider keeps from helper runs or disables. */
function targetHelperRunRefusal(
  options: AgentRunDelegationOptions,
  providerInstanceId: string | undefined,
  executionPolicy: ProviderExecutionPolicy | undefined,
): string | undefined {
  if (providerInstanceId === undefined) return undefined;
  const unavailable = options.listUnavailableTargets?.(executionPolicy) ?? [];
  const matched = resolveProviderInstanceIdentifier(providerInstanceId, unavailable);
  const target = matched === "ambiguous" ? undefined : matched;
  if (target === undefined) return undefined;
  if (target.reason === "disabled") {
    return target.message ?? `Provider "${target.displayName}" is disabled on this host.`;
  }
  if (target.reason !== "helper-runs-refused") return undefined;
  return (
    target.message ?? personalSignInRefusals({ driverKind: target.driverKind })?.refusesHelperRuns
  );
}

function declaredOptionsFromTarget(
  target: AgentsToolTarget,
  modelId: string,
): ReadonlyArray<ProviderModelOption> | undefined {
  const modelEntry = target.models?.find((entry) => entry.id === modelId);
  if (modelEntry !== undefined) {
    return (modelEntry.options ?? []).map((opt) =>
      opt.kind === "boolean"
        ? { id: opt.id, displayName: opt.label, kind: "boolean" as const }
        : {
            id: opt.id,
            displayName: opt.label,
            kind: "selection" as const,
            values: opt.values.filter((v): v is string => typeof v === "string") as [
              string,
              ...string[],
            ],
          },
    );
  }
  const reasoningValues = target.reasoningByModel?.[modelId];
  if (reasoningValues !== undefined && reasoningValues.length > 0) {
    return [
      {
        id: "reasoning",
        displayName: "Reasoning",
        kind: "selection",
        values: reasoningValues as [string, ...string[]],
      },
    ];
  }
  return undefined;
}

/** Why a model cannot run a helper: the journaled reason, and the failed check in plain words. */
interface HelperTargetRefusal {
  readonly reason: NativeHarnessCandidateRejectionReason;
  readonly words: string;
}

/** The check a whole provider failed, by why the targets list leaves it out. */
const UNAVAILABLE_PROVIDER_REFUSALS: Readonly<
  Record<AgentsToolUnavailableTarget["reason"], HelperTargetRefusal>
> = {
  disabled: { reason: "provider-not-ready", words: "its provider is turned off" },
  "not-ready": { reason: "provider-not-ready", words: "its provider is not ready" },
  "tools-unsupported": {
    reason: "capability-incompatible",
    words: "its runtime does not carry Octant's tools at this helper's level",
  },
  "project-policy": {
    reason: "project-incompatible",
    words: "this Project's provider policy does not allow it",
  },
  "helper-runs-refused": {
    reason: "authority-incompatible",
    words: "its provider's sign-in does not cover helper runs",
  },
};

/**
 * Why a model the agent did not name cannot run this helper, judged as a
 * named one is: its provider ready, allowed by the Project's policy and
 * carrying Octant's tools at the helper's level (the targets list), and the
 * model offering the reasoning level asked for. Undefined when it can.
 */
function helperTargetRefusal(input: {
  readonly targets: ReadonlyArray<AgentsToolTarget>;
  readonly unavailable: () => ReadonlyArray<AgentsToolUnavailableTarget>;
  readonly providerInstanceId: string;
  readonly modelId: string;
  readonly reasoning: string | undefined;
}): HelperTargetRefusal | undefined {
  const target = input.targets.find(
    (candidate) => candidate.providerInstanceId === input.providerInstanceId,
  );
  if (target === undefined) {
    const leftOut = input
      .unavailable()
      .find((candidate) => candidate.providerInstanceId === input.providerInstanceId);
    return UNAVAILABLE_PROVIDER_REFUSALS[leftOut?.reason ?? "not-ready"];
  }
  if (!target.modelIds.includes(input.modelId))
    return {
      reason: "model-unavailable",
      words: "its provider does not offer this model to a helper here",
    };
  if (
    input.reasoning !== undefined &&
    target.reasoningByModel?.[input.modelId]?.includes(input.reasoning) !== true
  )
    return {
      reason: "capability-incompatible",
      words: `it does not offer the reasoning level "${input.reasoning}"`,
    };
  return undefined;
}

/**
 * The model roles a helper may name, each with whether a model in it can run
 * a helper now. Readiness is the walk a `delegate` naming the role takes (the
 * Project's list, then Settings', Builder's for a role with none, then the
 * thread's own model, with the role's breaker and cooldowns), each model
 * judged as a named target is, at the default helper level. Ask before using
 * is left out of it: it says nothing about a model, and a `delegate` on such a
 * role is refused with its own code.
 */
function helperModelRolesNow(
  routing: AgentRunDelegationRouting,
  parent: AgentRunControlParentFacts | undefined,
  targets: ReadonlyArray<AgentsToolTarget>,
  unavailable: ReadonlyArray<AgentsToolUnavailableTarget>,
): ReadonlyArray<{ readonly id: string; readonly name: string; readonly ready: boolean }> {
  return routing.modelRoles().map((role) => {
    const decision = routing.router.resolve({
      // Which job the helper does has no bearing on a named role's walk.
      job: "custom",
      modelRole: role.id,
      approved: true,
      ...(parent === undefined
        ? {}
        : {
            inheritParent: {
              hostId: LOCAL_HOST_ID,
              providerInstanceId: parent.parentRoute.providerInstanceId,
              modelId: parent.parentRoute.modelId,
              ...(parent.parentRoute.reasoning === undefined
                ? {}
                : { reasoning: parent.parentRoute.reasoning }),
            },
            ...(parent.parentRoute.projectId === undefined
              ? {}
              : { projectId: decodeProjectId(parent.parentRoute.projectId) }),
          }),
      ownRuntime: {
        refusals: (candidate) => {
          const refused = helperTargetRefusal({
            targets,
            unavailable: () => unavailable,
            providerInstanceId: String(candidate.providerInstanceId),
            modelId: String(candidate.modelId),
            reasoning: candidate.reasoning,
          });
          return refused === undefined ? [] : [refused.reason];
        },
      },
    });
    return { id: String(role.id), name: role.name, ready: decision.kind !== "unroutable" };
  });
}

const MAX_UNROUTED_HELPER_MODELS_NAMED = 5;

/**
 * What the agent reads when no model could run its helper: each model stepped
 * past with the check it failed, and the way on. The journaled route decision
 * holds the same models with their reason codes.
 */
function unroutedHelperMessage(
  rejected: ReadonlyArray<NativeHarnessRejectedCandidate>,
  wordsFor: (candidate: NativeHarnessRejectedCandidate["candidate"]) => string | undefined,
  providerName: (providerInstanceId: string) => string,
): string {
  const named = rejected.slice(0, MAX_UNROUTED_HELPER_MODELS_NAMED).map(
    ({ candidate }) =>
      // A model the walk passed with no words of its own failed a moment ago.
      `${String(candidate.modelId)} on ${providerName(String(candidate.providerInstanceId))}: ${wordsFor(candidate) ?? "it failed a moment ago and is not tried again yet"}`,
  );
  const more = rejected.length - named.length;
  return `No model can run this helper. ${named.join("; ")}${more > 0 ? `; and ${String(more)} more` : ""}. Name a model from capabilities with providerInstanceId and modelId.`;
}

/**
 * Why the model the person picked for this thread's helpers cannot run one,
 * said to the agent. It names no other model: the person named this one.
 */
function pickedModelRefusalMessage(modelId: string, providerName: string, words: string): string {
  return `The person picked ${modelId} on ${providerName} for this thread's helpers, and it cannot run this helper: ${words}. No other model is tried. Name a model from capabilities with providerInstanceId and modelId, or tell the person.`;
}

/** Both harness transports use the same authorized role route and admission. */
export async function startAgentRunDelegation(
  options: AgentRunDelegationOptions,
  input: AgentRunDelegationInput,
  /** The tool call's signal, so an ask for this call ends with its turn. */
  signal?: AbortSignal,
): Promise<AgentRunDelegationResult> {
  if (options.admission.settings.current().creationPosture !== "automatic")
    return {
      status: "refused",
      reason: "creation-posture-off",
      message: "Subagents are turned off in Settings → Orchestration → Agents.",
    };
  // A paused run starts nothing, so nobody is asked on its behalf.
  if (options.isPaused?.())
    return {
      status: "refused",
      reason: "session-paused",
      message: "This run is paused, so no new helper starts until it is resumed.",
    };
  const explicit = input.providerInstanceId !== undefined || input.modelId !== undefined;
  // A role that cannot be walked is refused before the person is asked about
  // outside content: nothing they answer would start this helper.
  let namedRole: HelperModelRole | undefined;
  if (input.modelRole !== undefined) {
    if (explicit)
      return {
        status: "refused",
        reason: "delegate-model-role-conflict",
        message: MODEL_ROLE_CONFLICT_MESSAGES.target,
      };
    if (options.routing === undefined)
      return { status: "refused", reason: "delegate-routing-unavailable" };
    const roles = options.routing.modelRoles();
    namedRole = roles.find((role) => String(role.id) === input.modelRole);
    if (namedRole === undefined) return unknownModelRoleRefusal(roles);
  }
  if (await markedDelegationRefused(options, signal))
    return { status: "refused", reason: "delegate-tainted", message: TAINTED_DELEGATION_MESSAGE };
  const role = input.role ?? allowedAgentRunRolesForMode(options.mode)[0];
  let controlRequest: AgentRunControlRequest;
  try {
    controlRequest = decodeAgentRunControlRequest({
      requestId: options.uuid(),
      parentThreadId: options.parentThreadId,
      role,
      task: input.task,
      ...(input.includeParentContext ? { includeParentContext: true } : {}),
      ...(input.contextInputPolicy === undefined
        ? {}
        : { contextInputPolicy: input.contextInputPolicy }),
      ...(input.after === undefined ? {} : { dependsOn: input.after }),
      ...(input.compareGroup === undefined ? {} : { compareGroup: input.compareGroup }),
    });
  } catch {
    return { status: "refused", reason: "invalid-delegation" };
  }
  if (
    input.reasoning !== undefined &&
    (input.reasoning.trim() !== input.reasoning ||
      input.reasoning.length === 0 ||
      input.reasoning.length > 128)
  )
    return { status: "refused", reason: "invalid-delegation" };
  // A helper at a chosen level is offered only the targets that carry
  // Octant's tools at that level.
  const helperPolicy: ProviderExecutionPolicy | undefined =
    input.level === undefined ? undefined : input.level === "auto" ? "approval-gated" : input.level;
  const availableTargets = options.listTargets(helperPolicy);
  const findTarget = (providerIdentifier: string): AgentsToolTarget | "ambiguous" | undefined =>
    resolveProviderInstanceIdentifier(providerIdentifier, availableTargets);
  const eligible = (providerId: string, modelId: string, reasoning?: string): boolean =>
    availableTargets.some(
      (target) =>
        target.providerInstanceId === providerId &&
        target.modelIds.includes(modelId) &&
        (reasoning === undefined ||
          target.reasoningByModel?.[modelId]?.includes(reasoning) === true),
    );
  // The model the person picked for this thread's helpers stands in for one
  // the agent did not name. It is judged as a named model is, and a helper it
  // cannot run is refused here with the reason: nothing falls back.
  const picked = explicit || namedRole !== undefined ? undefined : options.routing?.pickedModel?.();
  if (picked !== undefined) {
    let leftOut: ReadonlyArray<AgentsToolUnavailableTarget> | undefined;
    const unavailable = () => (leftOut ??= options.listUnavailableTargets?.(helperPolicy) ?? []);
    const refused = helperTargetRefusal({
      targets: availableTargets,
      unavailable,
      providerInstanceId: String(picked.providerInstanceId),
      modelId: String(picked.modelId),
      reasoning: input.reasoning ?? picked.reasoning,
    });
    if (refused !== undefined)
      return {
        status: "refused",
        reason: "delegate-picked-model-unavailable",
        message: pickedModelRefusalMessage(
          String(picked.modelId),
          [...availableTargets, ...unavailable()].find(
            (provider) => provider.providerInstanceId === String(picked.providerInstanceId),
          )?.displayName ?? String(picked.providerInstanceId),
          refused.words,
        ),
      };
  }
  const named =
    picked === undefined
      ? {
          providerInstanceId: input.providerInstanceId,
          modelId: input.modelId,
          reasoning: input.reasoning,
        }
      : {
          providerInstanceId: String(picked.providerInstanceId),
          modelId: String(picked.modelId),
          reasoning: input.reasoning ?? picked.reasoning,
        };
  let explicitTarget: AgentRunControlParentFacts["parentRoute"] | undefined;
  if (explicit || picked !== undefined) {
    const resolvedTarget =
      named.providerInstanceId === undefined ? undefined : findTarget(named.providerInstanceId);
    if (
      resolvedTarget === undefined ||
      resolvedTarget === "ambiguous" ||
      named.modelId === undefined ||
      !eligible(resolvedTarget.providerInstanceId, named.modelId, named.reasoning)
    ) {
      const refusal = targetHelperRunRefusal(options, named.providerInstanceId, helperPolicy);
      return {
        status: "refused",
        reason: "delegate-target-unavailable",
        ...(refusal === undefined
          ? resolvedTarget === "ambiguous"
            ? {
                message: `Multiple providers match "${String(named.providerInstanceId)}"; pass its exact providerInstanceId.`,
              }
            : {}
          : { message: refusal }),
      };
    }
    let resolvedOptions: ProviderModelOptionValues | undefined;
    let resolvedReasoning = named.reasoning;
    if (input.options !== undefined || named.reasoning !== undefined) {
      const declared = declaredOptionsFromTarget(resolvedTarget, named.modelId);
      if (declared !== undefined || input.options !== undefined) {
        const optionCheck = resolveOrchestrationModelOptionValues({
          declaredOptions: declared,
          modelId: named.modelId,
          reasoning: named.reasoning,
          options: input.options,
        });
        if (!optionCheck.ok) {
          return {
            status: "refused",
            reason: "delegate-target-unavailable",
            message: optionCheck.message,
          };
        }
        resolvedOptions = optionCheck.modelOptionValues;
        resolvedReasoning = optionCheck.reasoning ?? named.reasoning;
      }
    }
    try {
      explicitTarget = {
        providerInstanceId: decodeProviderInstanceId(resolvedTarget.providerInstanceId),
        modelId: decodeProviderModelId(named.modelId),
        ...(resolvedReasoning === undefined ? {} : { reasoning: resolvedReasoning }),
        ...(resolvedOptions === undefined || Object.keys(resolvedOptions).length === 0
          ? {}
          : { modelOptionValues: resolvedOptions }),
      };
    } catch {
      return { status: "refused", reason: "delegate-target-unavailable" };
    }
  }
  let refusal: string | undefined;
  let refusalMessage: string | undefined;
  let decision: NativeHarnessRouteDecision | undefined;
  let selected: AgentRunControlParentFacts["parentRoute"] | undefined;
  const admission = await admitAgentRunControlRequest(
    {
      ...options.admission,
      authorizeCreation: (request) => {
        const parent = options.admission.authorizeCreation(request);
        if (parent === undefined) return undefined;
        // Read before a route replaces the parent's own, so a thread on such
        // a provider starts no helper on any provider.
        const blocked = parent.helperRunRefusal ?? parent.newDelegationRefusal;
        if (blocked !== undefined) {
          refusal = "helper-runs-refused";
          refusalMessage = blocked;
          return undefined;
        }
        // Authority is checked on the host before any side effect: a level
        // above the parent's is refused here, before a worktree is made.
        // Auto is the level a reviewer answers for; the narrowing records it
        // only under a Full access parent, where it ranks the helper, and
        // whether the reviewer can answer is judged on the helper's own
        // runtime once that is chosen below.
        const narrowedTo = (reviewerAnswers: boolean) =>
          input.level === undefined
            ? undefined
            : narrowAgentRunGrant({
                grant: parent.liveAuthority,
                level: input.level,
                parentReviewed: parent.parentReviewed === true,
                ...(input.level === "auto" && reviewerAnswers ? { reviewer: "octant-shield" } : {}),
              });
        const refuseNarrowing = (narrowed: ReturnType<typeof narrowAgentRunGrant>): boolean => {
          if (narrowed.status !== "refused") return false;
          refusal = narrowed.reason;
          refusalMessage =
            narrowed.reason === "level-above-parent"
              ? "A helper cannot run above the level this thread gives its helpers: its own, or Accept edits for a Full access thread that keeps its sandbox, since a helper carries none."
              : REVIEWER_UNAVAILABLE_MESSAGE;
          return true;
        };
        const early = narrowedTo(true);
        if (early !== undefined && refuseNarrowing(early)) return undefined;
        if (!allowedAgentRunRolesForMode(parent.parentMode).includes(controlRequest.role)) {
          refusal = "unsupported";
          return undefined;
        }
        for (const id of controlRequest.dependsOn ?? []) {
          const dependency = options.persistence.getById(id);
          if (
            dependency === undefined ||
            String(dependency.parentThreadId) !== options.parentThreadId
          ) {
            refusal = "dependency-not-found";
            return undefined;
          }
        }
        const clearsInheritedOptions =
          input.options !== undefined &&
          Object.keys(input.options).length === 0 &&
          input.reasoning === undefined;
        if (explicitTarget === undefined) {
          if (options.routing === undefined) {
            refusal = "delegate-routing-unavailable";
            return undefined;
          }
          const parentReasoning =
            input.reasoning ?? (clearsInheritedOptions ? undefined : parent.parentRoute.reasoning);
          let leftOut: ReadonlyArray<AgentsToolUnavailableTarget> | undefined;
          const steppedPast = new Map<string, string>();
          decision = options.routing.router.resolve({
            job: nativeHarnessJobForRole(controlRequest.role),
            // A named role's list is walked in place of the job's own role.
            ...(namedRole === undefined ? {} : { modelRole: namedRole.id }),
            inheritParent: {
              hostId: LOCAL_HOST_ID,
              providerInstanceId: parent.parentRoute.providerInstanceId,
              modelId: parent.parentRoute.modelId,
              ...(parentReasoning === undefined ? {} : { reasoning: parentReasoning }),
            },
            ...(parent.parentRoute.projectId === undefined
              ? {}
              : { projectId: decodeProjectId(parent.parentRoute.projectId) }),
            // Where model roles do not apply to the thread, its helper takes
            // the thread's own model and no role is walked. Naming a role is
            // an explicit choice, as naming a model is, so it is walked in
            // every thread.
            ...(namedRole !== undefined || options.routing.modelRolesApply()
              ? {}
              : { parentOnly: true }),
            // A helper is a managed child run on its own provider's runtime,
            // so a role's model, and the thread's own, may be any provider's:
            // each is judged as a model the agent names is, never by what
            // Octant Harness can run itself.
            ownRuntime: {
              refusals: (candidate) => {
                const refused = helperTargetRefusal({
                  targets: availableTargets,
                  unavailable: () =>
                    (leftOut ??= options.listUnavailableTargets?.(helperPolicy) ?? []),
                  providerInstanceId: String(candidate.providerInstanceId),
                  modelId: String(candidate.modelId),
                  reasoning: clearsInheritedOptions
                    ? undefined
                    : (input.reasoning ?? candidate.reasoning),
                });
                if (refused === undefined) return [];
                steppedPast.set(nativeHarnessSlotCandidateKey(candidate), refused.words);
                return [refused.reason];
              },
            },
          });
          if (decision.kind !== "unroutable" && clearsInheritedOptions) {
            const { reasoning: _cleared, ...candidateWithoutReasoning } = decision.candidate;
            decision = { ...decision, candidate: candidateWithoutReasoning };
          } else if (decision.kind !== "unroutable" && input.reasoning !== undefined) {
            decision = {
              ...decision,
              candidate: { ...decision.candidate, reasoning: input.reasoning },
            };
          }
          if (decision.kind === "unroutable") {
            options.routing.recordDecision(parent, decision);
            if (namedRole !== undefined && decision.reason === "approval-required") {
              const askingId = String(decision.slotId);
              refusal = "delegate-model-role-asks-first";
              refusalMessage = modelRoleAsksFirstMessage(
                namedRole,
                options.routing.modelRoles().find((role) => String(role.id) === askingId) ??
                  namedRole,
              );
              return undefined;
            }
            refusal = `delegate-route-${decision.reason}`;
            if (decision.reason === "no-eligible-candidate")
              refusalMessage = unroutedHelperMessage(
                decision.rejected,
                (candidate) => steppedPast.get(nativeHarnessSlotCandidateKey(candidate)),
                (providerInstanceId) =>
                  [...availableTargets, ...(leftOut ?? [])].find(
                    (provider) => provider.providerInstanceId === providerInstanceId,
                  )?.displayName ?? providerInstanceId,
              );
            return undefined;
          }
          selected = {
            providerInstanceId: decision.candidate.providerInstanceId,
            modelId: decision.candidate.modelId,
            ...(decision.candidate.reasoning === undefined
              ? {}
              : { reasoning: decision.candidate.reasoning }),
          };
        } else selected = explicitTarget;
        // The resolver's readiness is not the parent's policy. Recheck the
        // host-filtered targets even when an injected router selects a candidate.
        if (
          !eligible(
            String(selected.providerInstanceId),
            String(selected.modelId),
            selected.reasoning,
          )
        ) {
          refusal = "delegate-target-unavailable";
          return undefined;
        }
        const inheritsSameModelOptions =
          String(selected.providerInstanceId) === String(parent.parentRoute.providerInstanceId) &&
          String(selected.modelId) === String(parent.parentRoute.modelId)
            ? parent.parentRoute.modelOptionValues
            : undefined;
        if (
          explicitTarget === undefined &&
          (input.options !== undefined ||
            selected.reasoning !== undefined ||
            inheritsSameModelOptions !== undefined)
        ) {
          const targetDef = availableTargets.find(
            (candidate) => candidate.providerInstanceId === String(selected?.providerInstanceId),
          );
          const declared =
            targetDef === undefined
              ? undefined
              : declaredOptionsFromTarget(targetDef, String(selected.modelId));
          if (declared !== undefined || input.options !== undefined) {
            const optionCheck = resolveOrchestrationModelOptionValues({
              declaredOptions: declared,
              modelId: String(selected.modelId),
              reasoning: clearsInheritedOptions ? undefined : selected.reasoning,
              options: input.options,
              baseOptions: inheritsSameModelOptions,
            });
            if (!optionCheck.ok) {
              refusal = "delegate-target-unavailable";
              refusalMessage = optionCheck.message;
              return undefined;
            }
            const {
              reasoning: _previousReasoning,
              modelOptionValues: _previousOptions,
              ...selectedBase
            } = selected;
            selected = {
              ...selectedBase,
              ...(optionCheck.reasoning === undefined ? {} : { reasoning: optionCheck.reasoning }),
              ...(optionCheck.modelOptionValues === undefined ||
              Object.keys(optionCheck.modelOptionValues).length === 0
                ? {}
                : { modelOptionValues: optionCheck.modelOptionValues }),
            };
          }
        }
        let liveAuthority = parent.liveAuthority;
        const narrowed = narrowedTo(
          input.level === "auto" &&
            options.shieldReviewsHelpers?.({
              providerInstanceId: selected.providerInstanceId,
              modelId: selected.modelId,
            }) === true,
        );
        if (narrowed !== undefined) {
          if (refuseNarrowing(narrowed)) return undefined;
          if (narrowed.status === "narrowed") liveAuthority = narrowed.authority;
        }
        // A chosen route is journaled only once the helper is admitted at its
        // level, so a refusal above journals nothing.
        if (decision !== undefined && decision.kind !== "unroutable")
          options.routing?.recordDecision(parent, decision);
        return {
          ...parent,
          liveAuthority,
          parentRoute: {
            providerInstanceId: selected.providerInstanceId,
            modelId: selected.modelId,
            ...(selected.reasoning === undefined ? {} : { reasoning: selected.reasoning }),
            ...(selected.modelOptionValues === undefined
              ? {}
              : { modelOptionValues: selected.modelOptionValues }),
            ...(parent.parentRoute.projectId === undefined
              ? {}
              : { projectId: parent.parentRoute.projectId }),
          },
        };
      },
    },
    {
      controlRequest,
      windowId: options.windowId,
      confirmed: false,
      coordinatorScopeOrigin: options.coordinatorScopeOrigin?.(),
    },
  );
  if (refusal !== undefined)
    return {
      status: "refused",
      reason: refusal,
      ...(refusalMessage === undefined ? {} : { message: refusalMessage }),
    };
  if (admission.kind === "refused")
    return {
      status: "refused",
      reason: admission.reason,
      ...(admission.message === undefined ? {} : { message: admission.message }),
    };
  if (admission.kind === "invalid")
    return { status: "refused", reason: "invalid-delegation", message: admission.message };
  const accepted =
    "kind" in admission.result
      ? admission.result
      : { kind: "run-accepted" as const, run: admission.result };
  if (accepted.kind === "run-command-failed")
    return { status: "refused", reason: accepted.reason, message: accepted.message };
  if (selected === undefined) return { status: "refused", reason: "delegate-routing-unavailable" };
  let run: AgentRun = accepted.run;
  input.beforeStart?.(String(run.id));
  if (run.lifecycleStatus === "queued" && run.recoveryReason === undefined) {
    const started = options.orchestration.start(run.id, run.version, admission.liveAuthority, {
      ownerWindowId: options.windowId,
    });
    if (started.kind === "run-command-failed")
      return { status: "refused", reason: started.reason, message: started.message };
    run = started.run;
  }
  return {
    status: "accepted",
    runId: String(run.id),
    lifecycleStatus: run.lifecycleStatus,
    ...(options.orchestration.waitsForProviderSlot?.(run) === true &&
    run.recoveryReason !== undefined
      ? { reason: run.recoveryReason }
      : {}),
    target: {
      providerInstanceId: String(selected.providerInstanceId),
      modelId: String(selected.modelId),
      ...(selected.reasoning === undefined ? {} : { reasoning: selected.reasoning }),
      ...(selected.modelOptionValues === undefined ? {} : { options: selected.modelOptionValues }),
    },
    ...(decision === undefined ? {} : { route: decision }),
  };
}

export interface AgentRunFollowUpInput {
  readonly runId: string;
  readonly expectedVersion: number;
  readonly message: string;
  /** Runs synchronously when resume commits, before the resumed child turn starts. */
  readonly onAccepted?: (run: AgentRun) => void;
}

export type AgentRunFollowUpResult =
  | {
      readonly status: "accepted";
      readonly runId: string;
      readonly version: number;
      readonly generation: number;
      readonly lifecycleStatus: string;
    }
  | { readonly status: "refused"; readonly reason: string; readonly message?: string };

/**
 * The delegate targets a parent in this Project may name.
 *
 * A folder or checkout Project's provider policy binds delegate targets too: the
 * same list the tool advertises is the one explicit targets and resumes are
 * revalidated against, so filtering here guards all three. Memory Projects carry
 * no provider policy.
 */
export function agentRunEligibleTargets(
  input: AgentRunTargetAvailabilityInput,
): ReadonlyArray<AgentsToolTarget> {
  return agentRunTargetAvailability(input).targets;
}

export interface AgentRunTargetAvailabilityInput {
  readonly project: Project | undefined;
  /** The level the child would run at, when known; see `modelCanTakeDelegatedWork`. */
  readonly level?: Parameters<typeof modelCanTakeDelegatedWork>[3];
  readonly instances: ReadonlyArray<
    Pick<ProviderInstance, "id" | "enabled" | "displayName" | "driverKind"> &
      Partial<Pick<ProviderInstance, "configuration">>
  >;
  /** Why an account that is on runs no agents now, in words for the person; absent, none is kept back. */
  readonly refusal?: (instance: Pick<ProviderInstance, "driverKind">) => string | undefined;
  readonly observedState: (
    instanceId: ProviderInstance["id"],
  ) => Parameters<typeof modelCanTakeDelegatedWork>[1] | undefined;
  readonly isTargetAllowed: (
    project: Exclude<Project, { readonly type: typeof THREAD_ROUTE.text }>,
    providerInstanceId: ProviderInstance["id"],
    modelId: ProviderModel["id"],
  ) => boolean;
}

/**
 * The targets this parent may delegate to, and every enabled provider it may
 * not, each with the first reason that excludes it. A disabled provider is left
 * out of both: the person turned it off, so it is not a choice to explain.
 */
export function agentRunTargetAvailability(input: AgentRunTargetAvailabilityInput): {
  readonly targets: ReadonlyArray<AgentsToolTarget>;
  readonly unavailable: ReadonlyArray<AgentsToolUnavailableTarget>;
} {
  const { project } = input;
  const targets: Array<AgentsToolTarget> = [];
  const unavailable: Array<AgentsToolUnavailableTarget> = [];
  for (const instance of input.instances) {
    const named = {
      providerInstanceId: String(instance.id),
      displayName: instance.displayName,
      driverKind: String(instance.driverKind),
    };
    if (!instance.enabled) {
      unavailable.push({
        ...named,
        reason: "disabled",
        message: "Provider instance is disabled.",
      });
      continue;
    }
    const refusal = input.refusal?.(instance);
    if (refusal !== undefined) {
      unavailable.push({ ...named, reason: "disabled", message: refusal });
      continue;
    }
    // A provider whose personal sign-in does not cover helper runs, or whose
    // sign-in a helper's Strict launch cannot read, is never a target,
    // however ready it is.
    if (personalSignInRefusals(instance)?.refusesHelperRuns !== undefined) {
      unavailable.push({ ...named, reason: "helper-runs-refused" });
      continue;
    }
    const helperRefusal = helperRunRefusalOf(instance);
    if (helperRefusal !== undefined) {
      unavailable.push({ ...named, reason: "helper-runs-refused", message: helperRefusal });
      continue;
    }
    const observed = input.observedState(instance.id);
    if (observed === undefined || observed.models.length === 0) {
      unavailable.push({ ...named, reason: "not-ready" });
      continue;
    }
    const serving = observed.models.filter((model) =>
      modelCanTakeDelegatedWork(instance.driverKind, observed, model.id, input.level),
    );
    if (serving.length === 0) {
      // It would serve a model if it carried Octant's tools, so that is what
      // excludes it; otherwise it is still starting or signed out.
      const servesWithTools = observed.models.some((model) =>
        modelCanTakeDelegatedWork(
          instance.driverKind,
          { ...observed, capabilities: { appManagedTools: "supported" } },
          model.id,
        ),
      );
      unavailable.push({ ...named, reason: servesWithTools ? "tools-unsupported" : "not-ready" });
      continue;
    }
    const models =
      project === undefined || project.type === THREAD_ROUTE.text
        ? serving
        : serving.filter((model) => input.isTargetAllowed(project, instance.id, model.id));
    if (models.length === 0) {
      unavailable.push({ ...named, reason: "project-policy" });
      continue;
    }
    targets.push({
      ...named,
      modelIds: models.map((model) => String(model.id)),
      reasoningByModel: Object.fromEntries(
        models.map((model) => [String(model.id), subagentReasoningValues(model)]),
      ),
      models: models.map((model) => {
        const formattedOptions = formatOrchestrationModelOptions(model.options);
        return {
          id: String(model.id),
          label: model.displayName,
          ...(formattedOptions.length === 0 ? {} : { options: formattedOptions }),
        };
      }),
    });
  }
  return { targets, unavailable };
}

export function isAgentRunTargetEligible(
  run: AgentRun,
  targets: ReadonlyArray<AgentsToolTarget>,
): boolean {
  const target = effectiveAgentRunExecutionTarget(run.routingReceipt);
  return targets.some(
    (candidate) =>
      candidate.providerInstanceId === String(target.providerInstanceId) &&
      candidate.modelIds.includes(String(target.modelId)) &&
      (run.routingReceipt.rawReasoning === undefined ||
        candidate.reasoningByModel?.[String(target.modelId)]?.includes(
          run.routingReceipt.rawReasoning,
        ) === true),
  );
}

/** A follow-up keeps the admitted route and workspace; it cannot create a new child. */
export const REVIEWER_UNAVAILABLE_MESSAGE =
  "No reviewer can answer this agent's prompts at Auto. Octant Shield can only review an agent in its own worktree on a runtime that supports Shield.";

/**
 * A helper that recorded Shield as its reviewer runs again only where Shield
 * would still review it, refused up front as a start is: otherwise the run is
 * journaled and then stopped, since the person never answers in its
 * reviewer's place.
 */
export function agentRunReviewerUnavailable(
  run: AgentRun,
  reviewsOn: AgentRunDelegationOptions["shieldReviewsHelpers"],
): boolean {
  return (
    run.authority.reviewer === "octant-shield" &&
    reviewsOn?.(effectiveAgentRunExecutionTarget(run.routingReceipt)) !== true
  );
}

/**
 * Marks the parent before it reads a helper's words, a reply or a question
 * alike. A child that read nothing from outside relays only what its
 * parent's own brief gave it, so under Strict its words leave the parent
 * unmarked and do not cost the parent its next helper. A child whose mark
 * cannot be read is treated as marked.
 */
export function recordHelperWordsIngestion(
  gate: {
    readonly strict?: () => boolean;
    readonly childMarked?: (run: AgentRun) => boolean;
    readonly record: (run: AgentRun) => boolean;
  },
  run: AgentRun,
): boolean {
  if (gate.strict?.() === true && gate.childMarked?.(run) === false) return true;
  return gate.record(run);
}

/**
 * What stops a parent's agent from steering its helper, here or on another
 * member: a follow-up and an answer alike. Only a follow-up that starts a turn
 * on this host waits out its draining before an update (a draining host lets
 * running turns end, and an answer ends one). Only a follow-up may ask the
 * person about outside content the thread read; an answer is refused where a
 * follow-up would ask, so the person answers on the question's own card
 * rather than on a second one.
 */
export async function helperSteerRefusal(
  options: Pick<
    AgentRunDelegationOptions,
    "admission" | "isPaused" | "isTainted" | "askMarkedDelegation"
  >,
  steer: { readonly startsTurnHere: boolean; readonly mayAsk: boolean },
  signal?: AbortSignal,
): Promise<{ readonly reason: string; readonly message?: string } | undefined> {
  if (options.admission.settings.current().creationPosture !== "automatic")
    return { reason: "creation-posture-off" };
  if (options.isPaused?.()) return { reason: "session-paused" };
  if (steer.startsTurnHere) {
    const drainRefusal = options.admission.drainRefusal?.();
    if (drainRefusal !== undefined) return { reason: "unavailable", message: drainRefusal };
  }
  if (options.isTainted?.() === true) {
    const allowed =
      steer.mayAsk &&
      options.askMarkedDelegation !== undefined &&
      (await options.askMarkedDelegation(signal));
    if (!allowed) return { reason: "delegate-tainted", message: TAINTED_DELEGATION_MESSAGE };
  }
  return undefined;
}

/**
 * Before the calling turn's words reach a helper, its result is held to what
 * that turn holds. A mode that names no origin has none to lower.
 */
export function holdHelperToCallingTurn(
  options: Pick<AgentRunDelegationOptions, "coordinatorScopeOrigin"> & {
    readonly persistence: Partial<Pick<AgentRunPersistenceService, "lowerScopeOrigin">>;
  },
  runId: AgentRun["id"],
): void {
  if (options.coordinatorScopeOrigin === undefined) return;
  options.persistence.lowerScopeOrigin?.(runId, options.coordinatorScopeOrigin());
}

export async function followUpAgentRunDelegation(
  options: AgentRunDelegationOptions,
  input: AgentRunFollowUpInput,
  signal?: AbortSignal,
): Promise<AgentRunFollowUpResult> {
  let request: ReturnType<typeof decodeAgentRunResumeRequest>;
  try {
    request = decodeAgentRunResumeRequest({
      runId: input.runId,
      expectedVersion: input.expectedVersion,
      message: input.message,
    });
  } catch {
    return { status: "refused", reason: "invalid-follow-up" };
  }
  if (request.message === undefined) return { status: "refused", reason: "invalid-follow-up" };
  const refusal = await helperSteerRefusal(options, { startsTurnHere: true, mayAsk: true }, signal);
  if (refusal !== undefined) return { status: "refused", ...refusal };
  const run = options.persistence.getById(request.runId);
  if (run === undefined || String(run.parentThreadId) !== options.parentThreadId)
    return { status: "refused", reason: "run-not-found" };
  const parent = options.admission.authorizeCreation({
    parentThreadId: run.parentThreadId,
    windowId: options.windowId,
  });
  if (
    parent === undefined ||
    parent.parentMode !== options.mode ||
    parent.parentMode !== run.routingReceipt.mode ||
    String(parent.workspaceParent.threadId) !== options.parentThreadId ||
    parent.parentRoute.projectId !== run.routingReceipt.projectId ||
    !parent.parentAuthority.subagents ||
    !parent.liveAuthority.subagents
  )
    return { status: "refused", reason: "unauthorized" };
  if (parent.helperRunRefusal !== undefined)
    return { status: "refused", reason: "helper-runs-refused", message: parent.helperRunRefusal };
  if (run.version !== request.expectedVersion)
    return { status: "refused", reason: "stale-version" };
  if (run.executionKind !== "octant-managed" || run.lifecycleStatus !== "completed")
    return {
      status: "refused",
      reason: "unsupported-transition",
      message: "Only a completed managed child can receive a follow-up.",
    };
  if (options.orchestration.resume === undefined)
    return {
      status: "refused",
      reason: "follow-up-unavailable",
      message:
        "This host cannot continue saved child sessions. Start a new delegation from the parent.",
    };
  try {
    resolveAgentRunControlFacts({
      parent,
      role: run.role,
      creationPosture: "automatic",
      nativeEvidence: options.admission.nativeEvidence({ parent }),
    });
    const ceiling = agentRunHelperCeiling({
      grant: parent.liveAuthority,
      parentReviewed: parent.parentReviewed === true,
      helper: run.authority,
    });
    clampAgentRunAuthority({
      requestedAuthority: run.authority,
      parentAuthority: parent.parentAuthority,
      liveParentGrant: ceiling,
    });
    // Judged at the helper's own level, as delegate judged it.
    if (!isAgentRunTargetEligible(run, options.listTargets(run.authority.executionPolicy)))
      return { status: "refused", reason: "delegate-target-unavailable" };
    if (agentRunReviewerUnavailable(run, options.shieldReviewsHelpers))
      return {
        status: "refused",
        reason: "reviewer-unavailable",
        message: REVIEWER_UNAVAILABLE_MESSAGE,
      };
    holdHelperToCallingTurn(options, run.id);
    const result = await options.orchestration.resume(run.id, request.expectedVersion, ceiling, {
      message: request.message,
      ownerWindowId: options.windowId,
      resolveLiveAuthority: () => {
        if (
          options.admission.settings.current().creationPosture !== "automatic" ||
          options.isTainted?.() ||
          options.isPaused?.()
        )
          return undefined;
        const currentParent = options.admission.authorizeCreation({
          parentThreadId: run.parentThreadId,
          windowId: options.windowId,
        });
        if (
          currentParent === undefined ||
          currentParent.parentMode !== parent.parentMode ||
          currentParent.parentRoute.projectId !== parent.parentRoute.projectId ||
          !currentParent.parentAuthority.subagents ||
          !currentParent.liveAuthority.subagents
        )
          return undefined;
        const currentCeiling = agentRunHelperCeiling({
          grant: currentParent.liveAuthority,
          parentReviewed: currentParent.parentReviewed === true,
          helper: run.authority,
        });
        clampAgentRunAuthority({
          requestedAuthority: run.authority,
          parentAuthority: currentParent.parentAuthority,
          liveParentGrant: currentCeiling,
        });
        if (!isAgentRunTargetEligible(run, options.listTargets(run.authority.executionPolicy)))
          return undefined;
        return currentCeiling;
      },
      onExecutionAccepted: (accepted) => {
        input.onAccepted?.(accepted);
        options.admission.onExecutionAccepted?.({
          run: accepted,
          windowId: options.windowId,
          operation: "resume",
        });
      },
    });
    if (result.kind === "run-command-failed")
      return { status: "refused", reason: result.reason, message: result.message };
    if (result.kind !== "run-updated" || result.run.lifecycleStatus !== "starting")
      return {
        status: "refused",
        reason: "unsupported-transition",
        message: "The child did not accept the follow-up.",
      };
    return {
      status: "accepted",
      runId: String(result.run.id),
      version: result.run.version,
      generation: result.run.generation ?? 1,
      lifecycleStatus: result.run.lifecycleStatus,
    };
  } catch (error) {
    if (error instanceof AgentRunPolicyRejected)
      return { status: "refused", reason: error.code, message: error.message };
    if (error instanceof AgentRunControlRefused || error instanceof AgentRunOrchestrationError)
      return { status: "refused", reason: error.reason, message: error.message };
    throw error;
  }
}

export interface AgentRunSteerInput {
  readonly runId: string;
  readonly message: string;
}

export type AgentRunSteerResult =
  | {
      readonly status: "steered";
      readonly runId: string;
      readonly version: number;
    }
  | { readonly status: "refused"; readonly reason: string; readonly message?: string };

/**
 * Sends a live mid-turn steering update from a parent thread's agent to a
 * currently running managed child, so the child can adjust after new input
 * from the person without waiting to finish or restarting.
 */
export async function steerAgentRunDelegation(
  options: AgentRunDelegationOptions,
  input: AgentRunSteerInput,
  signal?: AbortSignal,
): Promise<AgentRunSteerResult> {
  const refusal = await helperSteerRefusal(
    options,
    { startsTurnHere: false, mayAsk: true },
    signal,
  );
  if (refusal !== undefined) return { status: "refused", ...refusal };
  let decoded: ReturnType<typeof decodeAgentRunSteerRequest>;
  try {
    decoded = decodeAgentRunSteerRequest({
      runId: input.runId,
      expectedVersion: 1,
      message: input.message,
    });
  } catch {
    return { status: "refused", reason: "invalid-steer" };
  }
  if (decoded.message.length > MAX_LEAD_STEER_MESSAGE_LENGTH) {
    return {
      status: "refused",
      reason: "invalid-steer",
      message: `Lead steering messages may be at most ${String(MAX_LEAD_STEER_MESSAGE_LENGTH)} characters.`,
    };
  }
  const run = options.persistence.getById(decoded.runId);
  if (run === undefined || String(run.parentThreadId) !== options.parentThreadId) {
    return { status: "refused", reason: "run-not-found" };
  }
  const parent = options.admission.authorizeCreation({
    parentThreadId: run.parentThreadId,
    windowId: options.windowId,
  });
  if (
    parent === undefined ||
    parent.parentMode !== options.mode ||
    parent.parentMode !== run.routingReceipt.mode ||
    String(parent.workspaceParent.threadId) !== options.parentThreadId ||
    parent.parentRoute.projectId !== run.routingReceipt.projectId ||
    !parent.parentAuthority.subagents ||
    !parent.liveAuthority.subagents
  ) {
    return { status: "refused", reason: "unauthorized" };
  }
  if (run.executionKind !== "octant-managed") {
    return {
      status: "refused",
      reason: "unsupported-transition",
      message: "Only an Octant-managed running child can be steered.",
    };
  }
  if (run.lifecycleStatus === "completed") {
    return {
      status: "refused",
      reason: "unsupported-transition",
      message: "This child has already completed; use follow-up to continue it.",
    };
  }
  if (run.lifecycleStatus !== "running") {
    return {
      status: "refused",
      reason: "unsupported-transition",
      message: `Cannot steer a child while its status is ${run.lifecycleStatus}.`,
    };
  }
  if (options.orchestration.steer === undefined) {
    return {
      status: "refused",
      reason: "steer-unavailable",
      message: "This host cannot steer live child runs.",
    };
  }
  holdHelperToCallingTurn(options, run.id);
  const result = await options.orchestration.steer({
    runId: run.id,
    expectedVersion: run.version,
    message: decoded.message,
    source: "lead",
  });
  if (result.kind === "run-command-failed") {
    return { status: "refused", reason: result.reason, message: result.message };
  }
  return { status: "steered", runId: String(run.id), version: result.run.version };
}

/** Record exactly the reply generation returned by a parent tool, before disclosing it. */
export function recordAgentRunResultConsumption(
  persistence: Pick<AgentRunPersistenceService, "getById"> &
    Partial<Pick<AgentRunPersistenceService, "applyCommand">>,
  run: AgentRun,
): { readonly status: "settled"; readonly run: AgentRun } | { readonly status: "refused" } {
  if (run.resultDelivery?.outcome === "delivered" || run.resultDelivery?.outcome === "consumed")
    return { status: "settled", run };
  const result = persistence.applyCommand?.({
    kind: "settle-agent-run-result-delivery",
    runId: run.id,
    expectedVersion: run.version,
    generation: run.generation ?? 1,
    outcome: "consumed",
  });
  const current = result?.kind === "run-updated" ? result.run : persistence.getById(run.id);
  if (
    current !== undefined &&
    (current.generation ?? 1) === (run.generation ?? 1) &&
    (current.resultDelivery?.outcome === "delivered" ||
      current.resultDelivery?.outcome === "consumed")
  )
    return { status: "settled", run: current };
  return { status: "refused" };
}

/**
 * At most this many bytes of one helper question's words (prompt, options and
 * question set) go into a tool answer, local or remote. A questionnaire within
 * its own limits can pass 64 KiB, which would turn the whole answer into a cut
 * preview and lose the other helpers' request ids; past this bound the
 * question is named without its words. A quarter of the provider's
 * tool-result limit, so it bounds one answer, not the helper: the person's
 * card shows every word.
 */
export const HELPER_QUESTION_WORDS_BYTES = MAX_PROVIDER_TOOL_RESULT_BYTES / 4;
export const QUESTION_WORDS_WITHHELD_MESSAGE =
  "This question is too long to hand on in a tool answer. The person answers it on its card.";

/** One `status` row in two forms: with a waiting question's words, and without. */
export interface AgentRunStatusRow<T> {
  readonly full: T;
  readonly bare: T;
  /** A helper waiting on its person: its row, and so its request id, is never dropped. */
  readonly waiting: boolean;
  /**
   * A waiting row's last resort when even the bare rows overflow: its task cut
   * at a whole character, its run and request ids kept.
   */
  readonly least?: T;
}

/**
 * Bounds a `status` answer with one budget across its rows. Room for the least
 * form of every row waiting on its person (its task cut at a whole character,
 * its run and request ids kept) is set aside first, as a task may run to 8,192
 * three-byte characters. Waiting rows then take their task back, then the
 * other rows are added in listing order until one does not fit, then
 * question words in listing order while they fit. Five helpers each waiting
 * on a 14 KiB question set so all keep their request ids, and the later ones
 * are named without words rather than cut whole. Only when even the least
 * forms overflow are the newest waiting rows left out, and counted.
 */
export function budgetedAgentRunChildren<T, H extends object>(
  rows: ReadonlyArray<AgentRunStatusRow<T>>,
  header: Readonly<H>,
): Readonly<H> & {
  readonly children: ReadonlyArray<T>;
  readonly bounds: {
    readonly truncated: boolean;
    readonly returnedChildren: number;
    readonly omittedChildren: number;
  };
} {
  const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value), "utf8");
  // Undefined while a row is left out.
  const start = <F>(row: AgentRunStatusRow<F>): F | undefined =>
    row.waiting ? (row.least ?? row.bare) : undefined;
  const local = rows.map(start);
  const response = () => {
    const children = local.filter((form) => form !== undefined);
    return {
      ...header,
      children,
      bounds: {
        truncated: children.length < rows.length,
        returnedChildren: children.length,
        omittedChildren: rows.length - children.length,
      },
    };
  };
  const fits = () => bytes(response()) <= MAX_PROVIDER_TOOL_RESULT_BYTES;
  type Form = "least" | "bare" | "full";
  /** A row in listing order: whether it waits, its form now, and a form kept only if the answer still fits. */
  const slot = <F>(row: AgentRunStatusRow<F>, forms: Array<F | undefined>, index: number) => {
    const of = (form: Form) => (form === "least" ? (row.least ?? row.bare) : row[form]);
    return {
      waiting: row.waiting,
      hasWords: row.full !== row.bare,
      is: (form: Form) => forms[index] !== undefined && forms[index] === of(form),
      leaveOut: () => {
        forms[index] = undefined;
      },
      tryForm: (form: Form) => {
        const before = forms[index];
        forms[index] = of(form);
        if (fits()) return true;
        forms[index] = before;
        return false;
      },
    };
  };
  const slots = rows.map((row, index) => slot(row, local, index));
  for (let index = slots.length - 1; index >= 0 && !fits(); index -= 1) slots[index]?.leaveOut();
  for (const each of slots) if (each.waiting && each.is("least")) each.tryForm("bare");
  for (const each of slots) if (!each.waiting && !each.tryForm("bare")) break;
  for (const each of slots) if (each.hasWords && each.is("bare")) each.tryForm("full");
  return response();
}

const MAX_AGENT_RUN_STOP_REASON_CHARACTERS = 512;

/**
 * Why a child ended without a reply, in the words the parent model may see.
 *
 * A parent whose `wait` answered only `{"status":"failed"}` could not tell the
 * person that the child was signed out. The journaled reason can carry a
 * provider message or a host path, so it is redacted the way diagnostics are
 * and cut short before it reaches a model.
 */
export function agentRunStopReason(run: AgentRun): string | undefined {
  if (
    run.lifecycleStatus !== "failed" &&
    run.lifecycleStatus !== "interrupted" &&
    run.lifecycleStatus !== "cancelled"
  )
    return undefined;
  if (run.recoveryReason === undefined) return undefined;
  // Orchestration journals a provider failure as `category: message`. The
  // category is for the host; the parent's agent relays the message, which
  // already says what to do, such as signing in from the account directory.
  const separator = run.recoveryReason.indexOf(": ");
  const spoken =
    separator > 0 &&
    (ProviderFailureCategory.literals as ReadonlyArray<string>).includes(
      run.recoveryReason.slice(0, separator),
    )
      ? run.recoveryReason.slice(separator + 2)
      : run.recoveryReason;
  const redacted = redactDiagnosticText(spoken).text.trim();
  if (redacted.length === 0) return undefined;
  return redacted.length <= MAX_AGENT_RUN_STOP_REASON_CHARACTERS
    ? redacted
    : `${redacted.slice(0, MAX_AGENT_RUN_STOP_REASON_CHARACTERS - 1).trimEnd()}…`;
}

/**
 * Journals that a child's reply is about to enter its parent, which marks the
 * parent as having read outside content. The reference names the result
 * generation, so a reply that reaches the parent both as a delivered turn and
 * through its agent's `wait` is recorded once. False when nothing was recorded.
 */
export function recordAgentRunResultIngestion(
  record: (input: RecordExternalContentIngestionInput) => ExternalContentIngestionResult,
  run: AgentRun,
  uuid: () => string,
): boolean {
  try {
    return (
      record({
        threadId: String(run.parentThreadId),
        provenance: { origin: "tool-result", sourceLabel: "subagent-result" },
        contentReference: `agent-run-result-${String(run.id)}-${run.generation ?? 1}`,
        correlationId: uuid(),
        authorized: true,
      }).kind !== "refused"
    );
  } catch {
    return false;
  }
}

/**
 * Hands a finished child's reply to its parent's agent. A reply a provider
 * would replace with a lossy preview is not settled. One that fits passes
 * `recordResultIngestion` first, which marks the parent where the child may
 * relay what it fetched; a mark that cannot be recorded keeps the reply owed.
 */
export function collectAgentRunResult(
  persistence: Pick<AgentRunPersistenceService, "getById"> &
    Partial<Pick<AgentRunPersistenceService, "applyCommand">>,
  run: AgentRun,
  text: string,
  recordResultIngestion: (run: AgentRun) => boolean,
):
  | {
      readonly status: "completed";
      readonly runId: string;
      readonly version: number;
      readonly generation: number;
      readonly text: string;
      readonly truncated: boolean;
    }
  | {
      readonly status: "refused";
      readonly reason: "result-too-large" | "result-delivery-unavailable";
      readonly message: string;
    } {
  const reply = {
    status: "completed" as const,
    runId: String(run.id),
    version: run.version,
    generation: run.generation ?? 1,
    text,
    truncated: run.result?.truncated === true,
  };
  // Settlement increments the version. Budget the largest safe version before
  // journaling so metadata cannot push a carried reply past the encoder limit.
  if (
    Buffer.byteLength(JSON.stringify({ ...reply, version: Number.MAX_SAFE_INTEGER }), "utf8") >
    MAX_PROVIDER_TOOL_RESULT_BYTES
  )
    return {
      status: "refused",
      reason: "result-too-large",
      message:
        "This result exceeds the tool response budget. It remains owed; wait for delivery to the parent before following up.",
    };
  if (!recordResultIngestion(run))
    return {
      status: "refused",
      reason: "result-delivery-unavailable",
      message: "The result could not be recorded as received by the parent.",
    };
  const consumed = recordAgentRunResultConsumption(persistence, run);
  if (consumed.status === "refused")
    return {
      status: "refused",
      reason: "result-delivery-unavailable",
      message: "The result could not be recorded as received by the parent.",
    };
  return { ...reply, version: consumed.run.version };
}
