import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  decodeAgentRunParentThreadId,
  type NativeHarnessRouteDecision,
  type ThreadRoute,
  type ProjectId,
  type ProviderExecutionPolicy,
} from "@octant/contracts";
import { clampTurnAccessPosture } from "@octant/domain";
import type { HelperModelRole } from "@octant/domain/model-role-names";
import type { UnnamedHelperModel } from "@octant/domain/thread-helper-model-policy";
import type { ThreadStandingAnswerStore } from "../context/threadStandingAnswerStore";
import type { NativeHarnessRouter } from "../harness/nativeHarnessRouter";
import type { AgentRunControlParentFacts } from "./agentRunControlService";
import {
  MARKED_DELEGATION_QUESTION,
  type AgentRunDelegationOptions,
  type AgentsToolTarget,
  type AgentsToolUnavailableTarget,
} from "./agentRunDelegation";

type HelperRuntime = Parameters<NonNullable<AgentRunDelegationOptions["shieldReviewsHelpers"]>>[0];

/** What the host answers for any thread that starts an agent. */
export interface AgentRunDelegationHost {
  readonly admission: AgentRunDelegationOptions["admission"];
  /** The providers a helper of this Project may run on at a level, and those it may not. */
  readonly targetsFor: (
    projectId: ProjectId | undefined,
    executionPolicy: ProviderExecutionPolicy | undefined,
  ) => {
    readonly targets: ReadonlyArray<AgentsToolTarget>;
    readonly unavailable: ReadonlyArray<AgentsToolUnavailableTarget>;
  };
  /** Whether the person's Auto reviewer answers a helper of this thread on `runtime`. */
  readonly shieldReviewsAsAuto: (parentThreadId: string, runtime: HelperRuntime) => boolean;
  readonly router: Pick<NativeHarnessRouter, "resolve">;
  /**
   * The roles a coordinator chose its own models for, as they are in force for
   * this thread: a coordinator's own, or those of the coordinator that started
   * a worker. Read at each route, before the Project's choice.
   */
  readonly coordinatorModelRoles: (
    parentThreadId: string,
    mode: ThreadRoute,
  ) => Parameters<NativeHarnessRouter["resolve"]>[0]["coordinator"];
  /**
   * What picks the model of a helper of this thread that names neither a model
   * nor a role, from the host's own records, read now: the thread's role and
   * lineage, its own choice, and the person's saved choices.
   */
  readonly unnamedHelperModel: (parentThreadId: string, mode: ThreadRoute) => UnnamedHelperModel;
  /** The model roles a helper may name, with the names a person sees. */
  readonly modelRoles: () => ReadonlyArray<HelperModelRole>;
  readonly recordRouteDecision: (
    parentThreadId: string,
    parent: AgentRunControlParentFacts,
    decision: NativeHarnessRouteDecision,
  ) => void;
  readonly parentPaused: (parentThreadId: string) => boolean;
  /** Whether what the thread read from outside gates its helpers at the level it runs at. */
  readonly outsideContentGatesHelpers: (parentThreadId: string) => boolean;
  readonly standingAnswers: Pick<ThreadStandingAnswerStore, "covers" | "record">;
}

/** One thread starting an agent on one window. */
export interface AgentRunDelegationScope {
  readonly windowId: string;
  readonly parentThreadId: string;
  readonly mode: ThreadRoute;
  readonly projectId?: ProjectId | undefined;
  /**
   * How this caller puts the outside-content question to the thread's person
   * and whether they said yes. Absent where nobody can be asked; a gated
   * thread then starts nothing.
   */
  readonly askOutsideContent?:
    | ((question: string, signal?: AbortSignal) => Promise<boolean>)
    | undefined;
}

export type AgentRunDelegationGates = Pick<
  AgentRunDelegationOptions,
  | "admission"
  | "mode"
  | "windowId"
  | "parentThreadId"
  | "listTargets"
  | "projectId"
  | "askMarkedDelegation"
> &
  Required<
    Pick<
      AgentRunDelegationOptions,
      "listUnavailableTargets" | "shieldReviewsHelpers" | "routing" | "isPaused" | "isTainted"
    >
  >;

/**
 * The gates and routes every agent a thread starts passes, whoever asks: the
 * thread's own agent through `octant_agents`, or its person starting one from
 * a side-task offer of that thread. Both build their delegation from this, so
 * neither starts an agent the other would have been refused: the same pause,
 * the same outside-content gate and its one standing answer, the same targets
 * at the thread's level, the same route and the same Shield rule.
 */
export function agentRunDelegationGates(
  host: AgentRunDelegationHost,
  scope: AgentRunDelegationScope,
): AgentRunDelegationGates {
  const parentExecutionPolicy = (): ProviderExecutionPolicy | undefined => {
    try {
      return host.admission.authorizeCreation({
        parentThreadId: decodeAgentRunParentThreadId(scope.parentThreadId),
        windowId: scope.windowId,
      })?.liveAuthority.executionPolicy;
    } catch {
      return undefined;
    }
  };
  // A child runs at most at its parent's live level, so a runtime whose
  // Octant tools are `mixed` is offered to a Full access parent only. A helper
  // at a chosen level is judged at that level, never above the parent's; a
  // level above it is refused when the helper is admitted.
  const targetsAt = (executionPolicy: ProviderExecutionPolicy | undefined) => {
    const parent = parentExecutionPolicy();
    return host.targetsFor(
      scope.projectId,
      parent === undefined
        ? executionPolicy
        : clampTurnAccessPosture({
            ...(executionPolicy === undefined ? {} : { requested: executionPolicy }),
            thread: parent,
          }),
    );
  };
  const ask = scope.askOutsideContent;
  return {
    admission: host.admission,
    mode: scope.mode,
    windowId: scope.windowId,
    parentThreadId: scope.parentThreadId,
    listTargets: (executionPolicy) => targetsAt(executionPolicy).targets,
    listUnavailableTargets: (executionPolicy) => targetsAt(executionPolicy).unavailable,
    projectId: scope.projectId,
    // Shield reviews a Code helper's prompts in its own worktree; a Work
    // helper's prompts reach its person, so none keeps Shield.
    shieldReviewsHelpers: (target) =>
      scope.mode === THREAD_ROUTE.checkout &&
      host.shieldReviewsAsAuto(scope.parentThreadId, target),
    routing: {
      // A coordinator's own choice for a role is read before the Project's,
      // for its helpers and for those of the workers it started.
      router: {
        resolve: (request) =>
          host.router.resolve({
            ...request,
            coordinator: host.coordinatorModelRoles(scope.parentThreadId, scope.mode),
          }),
      },
      // The host's own records answer, read at each start. No tool input and
      // no client value reaches this.
      modelRolesApply: () =>
        host.unnamedHelperModel(scope.parentThreadId, scope.mode).kind === "model-roles",
      pickedModel: () => {
        const unnamed = host.unnamedHelperModel(scope.parentThreadId, scope.mode);
        return unnamed.kind === "picked-model" ? unnamed.model : undefined;
      },
      modelRoles: host.modelRoles,
      recordDecision: (parent, decision) =>
        host.recordRouteDecision(scope.parentThreadId, parent, decision),
    },
    isPaused: () => host.parentPaused(scope.parentThreadId),
    // The person's answer for the thread, journaled, lifts the gate for the
    // rest of the thread; Full access never has one to lift.
    isTainted: () =>
      host.outsideContentGatesHelpers(scope.parentThreadId) &&
      !host.standingAnswers.covers(scope.parentThreadId, "delegation", true),
    // Reached only while the gate applies, so a yes is kept only for a thread
    // that needed one.
    ...(ask === undefined
      ? {}
      : {
          askMarkedDelegation: async (signal?: AbortSignal): Promise<boolean> => {
            if (!(await ask(MARKED_DELEGATION_QUESTION, signal))) return false;
            host.standingAnswers.record(scope.parentThreadId, "delegation", true);
            return true;
          },
        }),
  };
}
