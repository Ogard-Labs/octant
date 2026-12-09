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
  personalSignInRefusals,
  ProviderFailureCategory,
  type ProviderSignInFacts,
  type AgentRun,
  type AgentRunRole,
  type AgentRunControlRequest,
  type NativeHarnessRouteDecision,
  type OctantMode,
  type Project,
  type ProviderExecutionPolicy,
  type ProviderInstance,
  type ProviderModel,
  type Questionnaire,
} from "@octant/contracts";
import {
  AgentRunPolicyRejected,
  agentRunHelperCeiling,
  narrowAgentRunGrant,
  type AgentRunHelperLevel,
  clampAgentRunAuthority,
  effectiveAgentRunExecutionTarget,
  allowedAgentRunRolesForMode,
  modelCanTakeDelegatedWork,
  nativeHarnessJobForRole,
  redactDiagnosticText,
  subagentReasoningValues,
} from "@octant/domain";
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
  type AgentRunOrchestrationService,
} from "./agentRunOrchestrationService";
import type { AgentRunPersistenceService } from "./agentRunPersistenceService";

/** Host-filtered targets for this parent, including only supported reasoning values. */
export interface AgentsToolTarget {
  readonly providerInstanceId: string;
  readonly displayName: string;
  readonly driverKind: string;
  readonly modelIds: ReadonlyArray<string>;
  readonly reasoningByModel?: Readonly<Record<string, ReadonlyArray<string>>>;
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
  readonly reason: "not-ready" | "tools-unsupported" | "project-policy" | "helper-runs-refused";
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
  return `${acpAgentProfile(instance.driverKind).name} can't run as a helper on Agent Platform: helpers can't read your Application Default Credentials. Use a Gemini API key account for helper work.`;
}

export interface AgentRunDelegationInput {
  readonly role?: AgentRunRole;
  readonly task: string;
  readonly providerInstanceId?: string;
  readonly modelId?: string;
  readonly reasoning?: string;
  readonly includeParentContext?: boolean;
  readonly contextInputPolicy?: ConversationInputPolicy;
  readonly after?: ReadonlyArray<string>;
  /** Sibling children with the same label are shown side by side; the host ranks nothing. */
  readonly compareGroup?: string;
  /** A roster member that runs the child on its own host instead of this one. */
  readonly targetMemberId?: string;
  /** The member's own id for the Project to run in; required with a target member. */
  readonly targetProjectId?: string;
  /** The guardrail level this helper runs at, up to the parent's own; absent is the parent's. */
  readonly level?: AgentRunHelperLevel;
  /**
   * Invoked once the run is accepted with its assigned `runId`, before
   * `orchestration.start` builds child tools and launches the session.
   */
  readonly beforeStart?: (runId: string) => void;
}

/**
 * Starts a child on another member of the person's hub. The host behind it
 * applies its own rules to the parent thread and the member's peer grant; this
 * seam only carries the request and its answer.
 */
export interface RemoteDelegationPort {
  readonly start: (input: {
    readonly parentThreadId: string;
    readonly windowId: string;
    readonly mode: OctantMode;
    readonly projectId: string | undefined;
    readonly targetMemberId: string;
    /**
     * The member's id for the Project; `projectId` is this host's, for the
     * parent check alone. Absent for Code, the member's one Code Project bound
     * to the parent's repository.
     */
    readonly targetProjectId?: string;
    readonly task: string;
    /** This host's provider; the member runs the helper on its own provider of the same kind. */
    readonly providerInstanceId?: string;
    readonly modelId?: string;
    readonly reasoning?: string;
    /** Absent, the parent's own level, lowered to what the member's grant allows. */
    readonly level?: AgentRunHelperLevel;
  }) => Promise<AgentRunDelegationResult>;
  /**
   * The members this host may delegate to and each one's Projects, as each
   * member lists them under the grant it gave this host: names and ids only.
   */
  readonly listTargets?: () => Promise<
    ReadonlyArray<{
      readonly memberId: string;
      readonly name: string;
      /** False when the member did not answer just now; it stays listed. */
      readonly reachable: boolean;
      readonly projects: ReadonlyArray<{
        readonly projectId: string;
        readonly name: string;
        readonly modes: ReadonlyArray<"work" | "code">;
      }>;
      /** False when that member stopped accepting delegated work. */
      readonly accepting?: boolean;
      /** How busy that member is: light, busy or heavy. */
      readonly load?: "light" | "busy" | "heavy";
    }>
  >;
  /**
   * The helpers this thread started on other members, from this host's own
   * records. A question one waits on is named without its words: listing
   * reads nothing from outside, so it marks nothing.
   */
  readonly list?: (parentThreadId: string) => ReadonlyArray<RemoteHelperEntry>;
  /**
   * The words of the question a helper this thread started waits on, as its
   * member last reported them. For this host to size an answer with; they
   * reach the model only after `markQuestionRead` marked the thread.
   */
  readonly questionOf?: (
    parentThreadId: string,
    requestId: string,
  ) => RemoteHelperQuestionWords | undefined;
  /**
   * Marks the thread as reading that question, once per question however
   * often it is handed on. False when the mark cannot be recorded, so the
   * words stay out.
   */
  readonly markQuestionRead?: (parentThreadId: string, requestId: string) => boolean;
  /**
   * Reads one helper this thread started on another member. Another thread's
   * request answers `not-found`. A completed helper's text is framed as outside
   * content, and only after the parent was marked as having read it. With
   * `piece`, a completed result is read from `piece.offset` only as far as
   * fits `piece.maxBytes` once framed, so a result larger than one tool
   * answer can still be read in full.
   */
  readonly read?: (
    parentThreadId: string,
    requestId: string,
    piece?: RemoteResultPiece,
  ) => Promise<RemoteHelperRead>;
  /**
   * Records that `wait` handed this helper's result back, so no delivery turn
   * carries it again. A result a delivery turn already carried stays as it is.
   */
  readonly collect?: (parentThreadId: string, requestId: string) => void;
  /**
   * Asks the member to stop a helper this thread started there. Another
   * thread's request answers `not-found` before anything is sent.
   */
  readonly cancel?: (parentThreadId: string, requestId: string) => Promise<RemoteHelperCancel>;
  /**
   * Sends a helper this thread started on another member a follow-up.
   * Another thread's request answers `not-found` before anything is sent.
   */
  readonly followUp?: (
    parentThreadId: string,
    requestId: string,
    message: string,
    /** The window the parent's turn runs for, judged as a new delegation's is. */
    windowId: string,
  ) => Promise<RemoteHelperFollowUp>;
  /**
   * Answers the pending question, not a secret, of a helper this thread
   * started on another member. Another thread's request answers `not-found`,
   * and an approval or a secret question is refused, before anything is sent.
   * `confirm` (the person's ask under Strict) runs only after those checks,
   * so nobody is asked for an answer that could never be sent.
   */
  readonly answer?: (
    parentThreadId: string,
    requestId: string,
    questionId: string,
    answer: string,
    confirm?: () => Promise<boolean>,
  ) => Promise<RemoteHelperAnswer>;
}

/** Why a follow-up or an answer did not reach a helper on another member. */
type RemoteHelperControlRefusal =
  | { readonly status: "not-found" }
  | {
      readonly status: "unreachable" | "remote-unsupported" | "refused-by-target";
      readonly memberId: string;
    };

export type RemoteHelperFollowUp =
  | RemoteHelperControlRefusal
  | { readonly status: "not-started"; readonly memberId: string }
  /** This host's count, or with `memberId` the member's, holds no room for a new turn. */
  | { readonly status: "too-many-open-delegations"; readonly memberId?: string }
  /** Refused here, before anything is sent, by the rules a new delegation meets. */
  | { readonly status: "refused"; readonly reason: string; readonly message?: string }
  | { readonly status: "steered"; readonly memberId: string }
  /** A new turn there; its result reports back under `requestId`, like any helper's. */
  | { readonly status: "started"; readonly memberId: string; readonly requestId: string };

export type RemoteHelperAnswer =
  | RemoteHelperControlRefusal
  | {
      readonly status:
        | "request-not-found"
        | "secret-question-forbidden"
        | "question-set-withheld"
        | "declined"
        /** The question id is not one the member's route could take. */
        | "invalid-question-id";
    }
  /** Set when the question is known to be a question set, which takes only its JSON shape. */
  | { readonly status: "invalid-answer"; readonly questionSet?: true }
  /** The member runs a build that takes shorter answers than this host does. */
  | {
      readonly status: "answer-too-long";
      readonly memberId: string;
      /** Absent when the member said only that the answer is too large to read. */
      readonly maxCharacters?: number;
    }
  | { readonly status: "answered"; readonly memberId: string };

/** A remote helper's question words as its member reported them, and its set if any. */
export interface RemoteHelperQuestionWords {
  readonly prompt: string;
  readonly options: ReadonlyArray<string>;
  /** A question set, answered only in its own JSON shape. */
  readonly questionnaire?: Questionnaire;
  /** A question set the member could not show; only its person answers it. */
  readonly questionSetWithheld?: true;
}

/**
 * What a helper on another member waits on its person for. Its member names
 * the request; a question's words are there only once the parent was marked
 * as reading them, and never for an approval or a secret question.
 */
export type RemoteHelperWait =
  | { readonly kind: "person-at-member" }
  | { readonly kind: "approval"; readonly requestId: string }
  | { readonly kind: "question"; readonly requestId: string; readonly secret: true }
  | {
      readonly kind: "question";
      readonly requestId: string;
      readonly prompt?: string;
      readonly options?: ReadonlyArray<string>;
      readonly questionnaire?: Questionnaire;
      readonly questionSetWithheld?: true;
      /** Its words pass a question's bound or this answer's room; the person answers on its card. */
      readonly wordsWithheld?: true;
      readonly message?: string;
    };

/**
 * What cancelling a helper on another member came to. `cancel-pending`: the
 * member could not be reached, so the cancel stays owed and the host's poll
 * sends it. A member's refusal carries none of its words.
 */
export type RemoteHelperCancel =
  | { readonly status: "not-found" }
  | { readonly status: "cancelled" | "already-finished"; readonly memberId: string }
  | { readonly status: "cancel-pending"; readonly memberId: string }
  | { readonly status: "refused-by-target"; readonly memberId: string };

/** A helper this thread started on another member, as `status` lists it. */
export interface RemoteHelperEntry {
  readonly requestId: string;
  readonly memberId: string;
  /** The state the member last reported, or `awaiting-acceptance` while its answer is lost. */
  readonly state: string;
  readonly resultAvailable: boolean;
  /** Set while the member reports its helper waiting on a person there. */
  readonly waitingOn?: RemoteHelperWait;
}

export type RemoteHelperRead =
  | { readonly status: "not-found" }
  | {
      readonly status: "in-progress";
      readonly memberId: string;
      readonly state: string;
      readonly waitingOn?: RemoteHelperWait;
    }
  | {
      readonly status: "ended";
      readonly memberId: string;
      /** `completed` only for a result this host no longer keeps. */
      readonly state: "failed" | "cancelled" | "completed";
    }
  /** The member did not answer, or the parent could not be marked before the text was handed on. */
  | { readonly status: "unreachable"; readonly memberId: string }
  | { readonly status: "refused-by-target"; readonly memberId: string }
  /** A piece was asked for from at or past the end of the kept result. */
  | { readonly status: "offset-past-end"; readonly memberId: string }
  | {
      readonly status: "completed";
      readonly memberId: string;
      readonly framedText: string;
      /** Where the next piece starts, when a piece was asked for and the result goes on. */
      readonly nextOffset?: number;
    };

/** Which part of a kept result to read: characters of its text from `offset`, framed within `maxBytes`. */
export interface RemoteResultPiece {
  readonly offset: number;
  readonly maxBytes: number;
}

export interface AgentRunDelegationRouting {
  readonly router: Pick<NativeHarnessRouter, "resolve">;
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
  readonly persistence: Pick<AgentRunPersistenceService, "getById">;
  readonly mode: OctantMode;
  readonly parentThreadId: string;
  readonly windowId: string;
  readonly uuid: () => string;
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
  /** Absent when this host cannot reach other members; a target member is then refused. */
  readonly remote?: RemoteDelegationPort;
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
  /**
   * A child another member runs. Its result is recorded on this host as outside
   * content, so no `runId` exists here to wait on.
   */
  | {
      readonly status: "delegated-remote";
      readonly requestId: string;
      readonly targetMemberId: string;
      readonly state: "accepted" | "pending-acceptance";
      readonly authority?: { readonly mode: string; readonly posture: string };
    }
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
      };
      readonly route?: NativeHarnessRouteDecision;
    }
  | { readonly status: "refused"; readonly reason: string; readonly message?: string };

/**
 * Below Full access a tainted parent starts helpers only once its person has
 * said it may, and a helper's own reply taints its parent, so a lead that
 * delegated once and took the result in meets this on its next delegation.
 * The bare reason code left the model and the person with nothing to act on.
 */
const TAINTED_DELEGATION_MESSAGE =
  "This thread has taken in outside content (a helper's reply counts), so it cannot start more helpers unless its person allows that for the thread. A person can review what it read and clear that from the Outside content row in Environment, or the work can continue in a new thread.";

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
function parentHelperRunRefusal(options: AgentRunDelegationOptions): string | undefined {
  let parentThreadId: AgentRunControlRequest["parentThreadId"];
  try {
    parentThreadId = decodeAgentRunParentThreadId(options.parentThreadId);
  } catch {
    // An id that does not decode names no parent to report on; delegating
    // from it is refused when the request decodes.
    return undefined;
  }
  return options.admission.authorizeCreation({ parentThreadId, windowId: options.windowId })
    ?.helperRunRefusal;
}

/** The declared refusal of an explicit target its provider keeps from helper runs. */
function targetHelperRunRefusal(
  options: AgentRunDelegationOptions,
  providerInstanceId: string | undefined,
  executionPolicy: ProviderExecutionPolicy | undefined,
): string | undefined {
  const target = options
    .listUnavailableTargets?.(executionPolicy)
    .find(
      (candidate) =>
        candidate.providerInstanceId === providerInstanceId &&
        candidate.reason === "helper-runs-refused",
    );
  // The target list already judged the instance by its sign-in and names
  // the sentence for an Agent Platform one; otherwise the kind declares it.
  return target === undefined
    ? undefined
    : (target.message ??
        personalSignInRefusals({ driverKind: target.driverKind })?.refusesHelperRuns);
}

export function agentRunDelegationCapabilities(options: AgentRunDelegationOptions) {
  const posture = options.admission.settings.current().creationPosture;
  // A thread that can still ask its person is not blocked: the call asks.
  const tainted = options.isTainted?.() === true && options.askMarkedDelegation === undefined;
  const paused = options.isPaused?.() === true;
  const refused = parentHelperRunRefusal(options) !== undefined;
  return {
    posture,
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
    targetSelection: {
      explicit: true,
      roleSlots: options.routing !== undefined,
      reasoning: "advertised-values-only",
    },
    dependencies: true,
    parentContext: options.admission.parentContext !== undefined,
    // Reported by what this thread can do: a Work thread sends Work and a Code
    // thread sends Code; a Chat thread never offers it.
    remoteDelegation:
      options.remote !== undefined && (options.mode === "work" || options.mode === "code")
        ? ("target-member" as const)
        : ("unavailable" as const),
    targets: options.listTargets(),
    unavailableTargets: options.listUnavailableTargets?.() ?? [],
  } as const;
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
      message: "Subagents are turned off in Settings → Octant Harness → Helper agents.",
    };
  // A paused run starts nothing, so nobody is asked on its behalf.
  if (options.isPaused?.())
    return {
      status: "refused",
      reason: "session-paused",
      message: "This run is paused, so no new helper starts until it is resumed.",
    };
  if (await markedDelegationRefused(options, signal))
    return { status: "refused", reason: "delegate-tainted", message: TAINTED_DELEGATION_MESSAGE };
  if (input.targetProjectId !== undefined && input.targetMemberId === undefined)
    return {
      status: "refused",
      reason: "remote-delegation-options-unsupported",
      message: "A target Project only means something together with a target member.",
    };
  if (input.targetMemberId !== undefined) {
    // The child runs with its own context on its own host, so choices that
    // only mean something on this host are refused, not dropped.
    if (
      input.after !== undefined ||
      input.compareGroup !== undefined ||
      input.includeParentContext === true ||
      input.contextInputPolicy !== undefined ||
      input.beforeStart !== undefined
    )
      return {
        status: "refused",
        reason: "remote-delegation-options-unsupported",
        message:
          "A helper on another member takes a task, a model and a level: it cannot wait on siblings, request structured output, or receive this thread's conversation.",
      };
    if (
      (input.modelId !== undefined || input.reasoning !== undefined) &&
      input.providerInstanceId === undefined
    )
      return {
        status: "refused",
        reason: "delegate-target-unavailable",
        message: "Name the provider (providerInstanceId) with a model or a reasoning level.",
      };
    if (
      input.reasoning !== undefined &&
      (input.reasoning.trim() !== input.reasoning ||
        input.reasoning.length === 0 ||
        input.reasoning.length > 128)
    )
      return { status: "refused", reason: "invalid-delegation" };
    if (options.remote === undefined)
      return {
        status: "refused",
        reason: "remote-delegation-unavailable",
        message: "This host cannot start helpers on other members.",
      };
    if (input.targetProjectId === undefined && options.mode !== "code")
      return {
        status: "refused",
        reason: "remote-delegation-project-required",
        message:
          "Name the Project to run in on that member (targetProjectId): Projects have their own ids on each host.",
      };
    return options.remote.start({
      parentThreadId: options.parentThreadId,
      windowId: options.windowId,
      mode: options.mode,
      projectId: options.projectId,
      targetMemberId: input.targetMemberId,
      ...(input.targetProjectId === undefined ? {} : { targetProjectId: input.targetProjectId }),
      task: input.task,
      ...(input.providerInstanceId === undefined
        ? {}
        : { providerInstanceId: input.providerInstanceId }),
      ...(input.modelId === undefined ? {} : { modelId: input.modelId }),
      ...(input.reasoning === undefined ? {} : { reasoning: input.reasoning }),
      ...(input.level === undefined ? {} : { level: input.level }),
    });
  }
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
  const explicit = input.providerInstanceId !== undefined || input.modelId !== undefined;
  // A helper at a chosen level is offered only the targets that carry
  // Octant's tools at that level.
  const helperPolicy: ProviderExecutionPolicy | undefined =
    input.level === undefined ? undefined : input.level === "auto" ? "approval-gated" : input.level;
  const eligible = (providerId: string, modelId: string, reasoning?: string): boolean =>
    options
      .listTargets(helperPolicy)
      .some(
        (target) =>
          target.providerInstanceId === providerId &&
          target.modelIds.includes(modelId) &&
          (reasoning === undefined ||
            target.reasoningByModel?.[modelId]?.includes(reasoning) === true),
      );
  let explicitTarget: AgentRunControlParentFacts["parentRoute"] | undefined;
  if (explicit) {
    if (
      input.providerInstanceId === undefined ||
      input.modelId === undefined ||
      !eligible(input.providerInstanceId, input.modelId, input.reasoning)
    ) {
      const refusal = targetHelperRunRefusal(options, input.providerInstanceId, helperPolicy);
      return {
        status: "refused",
        reason: "delegate-target-unavailable",
        ...(refusal === undefined ? {} : { message: refusal }),
      };
    }
    try {
      explicitTarget = {
        providerInstanceId: decodeProviderInstanceId(input.providerInstanceId),
        modelId: decodeProviderModelId(input.modelId),
        ...(input.reasoning === undefined ? {} : { reasoning: input.reasoning }),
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
        if (parent.helperRunRefusal !== undefined) {
          refusal = "helper-runs-refused";
          refusalMessage = parent.helperRunRefusal;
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
        if (explicitTarget === undefined) {
          if (options.routing === undefined) {
            refusal = "delegate-routing-unavailable";
            return undefined;
          }
          const parentReasoning = input.reasoning ?? parent.parentRoute.reasoning;
          decision = options.routing.router.resolve({
            job: nativeHarnessJobForRole(controlRequest.role),
            inheritParent: {
              hostId: LOCAL_HOST_ID,
              providerInstanceId: parent.parentRoute.providerInstanceId,
              modelId: parent.parentRoute.modelId,
              ...(parentReasoning === undefined ? {} : { reasoning: parentReasoning }),
            },
            ...(parent.parentRoute.projectId === undefined
              ? {}
              : { projectId: decodeProjectId(parent.parentRoute.projectId) }),
            isEligible: (candidate) =>
              eligible(
                String(candidate.providerInstanceId),
                String(candidate.modelId),
                input.reasoning ?? candidate.reasoning,
              ),
          });
          if (decision.kind !== "unroutable" && input.reasoning !== undefined)
            decision = {
              ...decision,
              candidate: { ...decision.candidate, reasoning: input.reasoning },
            };
          if (decision.kind === "unroutable") {
            options.routing.recordDecision(parent, decision);
            refusal = `delegate-route-${decision.reason}`;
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
            ...(parent.parentRoute.projectId === undefined
              ? {}
              : { projectId: parent.parentRoute.projectId }),
          },
        };
      },
    },
    { controlRequest, windowId: options.windowId, confirmed: false },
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
 * A Work or Code Project's provider policy binds delegate targets too: the
 * same list the tool advertises is the one explicit targets and resumes are
 * revalidated against, so filtering here guards all three. Chat Projects carry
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
  readonly observedState: (
    instanceId: ProviderInstance["id"],
  ) => Parameters<typeof modelCanTakeDelegatedWork>[1] | undefined;
  readonly isTargetAllowed: (
    project: Exclude<Project, { readonly type: "chat" }>,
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
    if (!instance.enabled) continue;
    const named = {
      providerInstanceId: String(instance.id),
      displayName: instance.displayName,
      driverKind: String(instance.driverKind),
    };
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
      project === undefined || project.type === "chat"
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

/**
 * A follow-up to a helper this thread started on another member. It passes
 * every gate a new delegation to a member passes, since a follow-up to a
 * finished helper starts a turn there as a delegation does: these here, then
 * the parent's own rules in the delegating service (mode, Subagents, the
 * personal sign-in refusal, a paused or `recovery-required` session, outside
 * content, and the parent's level as the ceiling). The member checks its own
 * grant and that the helper is this host's.
 */
export async function followUpRemoteHelper(
  options: AgentRunDelegationOptions,
  input: { readonly requestId: string; readonly message: string },
  signal?: AbortSignal,
): Promise<RemoteHelperFollowUp> {
  const followUp = options.remote?.followUp;
  if (followUp === undefined || (options.mode !== "work" && options.mode !== "code"))
    return { status: "not-found" };
  // The turn it starts or joins runs on the member, which holds its own drain.
  const refusal = await helperSteerRefusal(
    options,
    { startsTurnHere: false, mayAsk: true },
    signal,
  );
  if (refusal !== undefined) return { status: "refused", ...refusal };
  return followUp(options.parentThreadId, input.requestId, input.message, options.windowId);
}

/** A follow-up keeps the admitted route and workspace; it cannot create a new child. */
export const REVIEWER_UNAVAILABLE_MESSAGE =
  "No reviewer can answer this helper's prompts at Auto on the runtime it would run on: Octant Shield reviews a Code helper in its own worktree only, and only where Shield can run on that runtime.";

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
 * Bounds a `status` answer with one budget across its rows, this host's and
 * those of helpers on other members alike. Room for the least form of every
 * row waiting on its person (its task cut at a whole character, its run and
 * request ids kept) is set aside first, as a task may run to 8,192
 * three-byte characters. Waiting rows then take their task back, then the
 * other rows are added in listing order until one does not fit, then
 * question words in listing order while they fit. Five helpers each waiting
 * on a 14 KiB question set so all keep their request ids, and the later ones
 * are named without words rather than cut whole. Only when even the least
 * forms overflow, which takes hundreds of helpers on other members waiting
 * at once, are the newest waiting rows left out, and counted.
 */
export function budgetedAgentRunChildren<T, H extends object, R = never>(
  rows: ReadonlyArray<AgentRunStatusRow<T>>,
  header: Readonly<H>,
  remoteRows: ReadonlyArray<AgentRunStatusRow<R>> = [],
): Readonly<H> & {
  readonly children: ReadonlyArray<T>;
  readonly remoteChildren?: ReadonlyArray<R>;
  readonly bounds: {
    readonly truncated: boolean;
    readonly returnedChildren: number;
    readonly omittedChildren: number;
    readonly omittedRemoteChildren?: number;
  };
} {
  const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value), "utf8");
  // Undefined while a row is left out.
  const start = <F>(row: AgentRunStatusRow<F>): F | undefined =>
    row.waiting ? (row.least ?? row.bare) : undefined;
  const local = rows.map(start);
  const remote = remoteRows.map(start);
  const response = () => {
    const children = local.filter((form) => form !== undefined);
    const remoteChildren = remote.filter((form) => form !== undefined);
    return {
      ...header,
      children,
      ...(remoteRows.length === 0 ? {} : { remoteChildren }),
      bounds: {
        truncated: children.length + remoteChildren.length < rows.length + remoteRows.length,
        returnedChildren: children.length,
        omittedChildren: rows.length - children.length,
        ...(remoteRows.length === 0
          ? {}
          : { omittedRemoteChildren: remoteRows.length - remoteChildren.length }),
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
  const slots = [
    ...rows.map((row, index) => slot(row, local, index)),
    ...remoteRows.map((row, index) => slot(row, remote, index)),
  ];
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
