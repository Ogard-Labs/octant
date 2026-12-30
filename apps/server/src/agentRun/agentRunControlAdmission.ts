import { THREAD_WORKSPACE, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  type AgentRun,
  type AgentRunAuthority,
  type AgentRunControlRequest,
  type AgentRunCreationRequest,
  type AgentRunWorkspaceReceipt,
  type AgentRunWorkspaceRefusalReason,
  type MultiModelPool,
} from "@octant/contracts";
import {
  AgentRunControlRefused,
  buildControlCreationRequest,
  buildControlRequestCommand,
  prepareAdmittedControlWorkspace,
  requestWorkspaceFor,
  resolveAgentRunControlFacts,
  type AgentRunControlParentFacts,
  type AgentRunControlWorkspacePort,
  type AgentRunParentRouteFacts,
} from "./agentRunControlService";
import {
  AgentRunCreationRejected,
  type AgentRunParentContextPort,
  type AgentRunPoolRoutingContext,
  type ProviderReadinessPort,
  resolveParentContextSelection,
  assertParentInputAdmission,
} from "./agentRunCreationService";
import type { AgentRunNativeCapabilityEvidence } from "@octant/domain/agent-run-control-policy";
import { agentRunExecutionRank } from "@octant/domain/agent-run-policy";
import type {
  AdmitAgentRunInput,
  AgentRunOrchestrationService,
} from "./agentRunOrchestrationService";
import { AgentRunOrchestrationError } from "./agentRunOrchestrationService";
import type { AgentRunPersistenceService } from "./agentRunPersistenceService";

export interface AgentRunControlAdmissionDependencies {
  /** Binds this accepted execution to the exact authorized window; never called by reads. */
  readonly onExecutionAccepted?: (input: {
    readonly run: AgentRun;
    readonly windowId: string;
    readonly operation: "admission" | "resume" | "retry";
  }) => void;
  readonly persistence: Pick<AgentRunPersistenceService, "getByRequestId">;
  readonly orchestration: Pick<AgentRunOrchestrationService, "admit">;
  readonly settings: {
    readonly current: () => { readonly creationPosture: "off" | "ask" | "automatic" };
  };
  readonly providerReadiness: ProviderReadinessPort;
  readonly uuid: () => string;
  readonly authorizeCreation: (input: {
    readonly parentThreadId: AgentRunControlRequest["parentThreadId"];
    readonly windowId: string;
  }) => AgentRunControlParentFacts | undefined;
  readonly nativeEvidence: (input: {
    readonly parent: AgentRunControlParentFacts;
  }) => AgentRunNativeCapabilityEvidence;
  readonly workspace?: AgentRunControlWorkspacePort;
  readonly poolRouting?: (input: {
    readonly request: AgentRunCreationRequest;
  }) => AgentRunPoolRoutingContext | undefined | Promise<AgentRunPoolRoutingContext | undefined>;
  readonly parentContext?: AgentRunParentContextPort;
  /** Returns the update-drain refusal while this host is draining; absent admits. */
  readonly drainRefusal?: () => string | undefined;
}

export type AgentRunControlAdmission =
  | {
      readonly kind: "admitted";
      readonly result: ReturnType<AgentRunOrchestrationService["admit"]> | AgentRun;
      readonly liveAuthority: AgentRunAuthority;
    }
  | {
      readonly kind: "refused";
      readonly reason: AgentRunWorkspaceRefusalReason;
      readonly message?: string;
      readonly status: number;
    }
  | { readonly kind: "invalid"; readonly message: string; readonly status: number };

/**
 * The one path that turns a control request into an admitted child. Two
 * callers reach it: the thread's agent asking through `octant_agents`, and a
 * person starting one agent from an open side-task offer of the thread, with
 * the task that thread's agent wrote. A child a person started any other way
 * would have no agent to hand its result back to, so nothing else calls
 * this. Parent authority, workspace admission, routing, and posture are all
 * decided here from the server's own records; the request supplies a role, a
 * task, and an idempotency key.
 *
 * `routeOverride` lets slot routing choose the child's model in place of the
 * parent's when the request carries no one-off pool. It never widens: the
 * child's authority is derived from the parent exactly as before.
 */
export async function admitAgentRunControlRequest(
  dependencies: AgentRunControlAdmissionDependencies,
  input: {
    readonly controlRequest: AgentRunControlRequest;
    readonly windowId: string;
    readonly confirmed: boolean;
    readonly coordinatorScopeOrigin?: AdmitAgentRunInput["coordinatorScopeOrigin"];
    readonly routeOverride?: (
      parent: AgentRunControlParentFacts,
    ) => AgentRunParentRouteFacts | undefined;
  },
): Promise<AgentRunControlAdmission> {
  const { controlRequest } = input;
  const posture = dependencies.settings.current().creationPosture;
  const authorized = dependencies.authorizeCreation({
    parentThreadId: controlRequest.parentThreadId,
    windowId: input.windowId,
  });
  if (authorized === undefined) return { kind: "refused", reason: "unauthorized", status: 403 };
  const override =
    controlRequest.pool === undefined ? input.routeOverride?.(authorized) : undefined;
  const creationAuthority: AgentRunControlParentFacts =
    override === undefined ? authorized : { ...authorized, parentRoute: override };
  const nativeEvidence = dependencies.nativeEvidence({ parent: creationAuthority });
  try {
    resolveAgentRunControlFacts({
      parent: creationAuthority,
      role: controlRequest.role,
      creationPosture: posture,
      nativeEvidence,
    });
  } catch (error) {
    if (error instanceof AgentRunControlRefused) {
      return { kind: "refused", reason: error.reason, status: 400 };
    }
    throw error;
  }
  // An idempotent receipt is only reusable for the exact authorized request;
  // an opaque request id cannot be used to read or start another thread's
  // child.
  const existing = dependencies.persistence.getByRequestId(controlRequest.requestId);
  if (existing !== undefined) {
    if (!matchesIdempotentControlRequest(existing, controlRequest, creationAuthority)) {
      return {
        kind: "invalid",
        message: "AgentRun request ID cannot be reused for a different authorized request.",
        status: 409,
      };
    }
    return { kind: "admitted", result: existing, liveAuthority: creationAuthority.liveAuthority };
  }
  const drainRefusal = dependencies.drainRefusal?.();
  if (drainRefusal !== undefined) {
    return { kind: "refused", reason: "unavailable", message: drainRefusal, status: 503 };
  }
  // The parent's conversation is read before any child workspace exists, so a
  // refusal never leaves an allocated worktree behind. The selection is read
  // once; the command below is built from this same selection.
  let parentContext = dependencies.parentContext;
  if (controlRequest.includeParentContext === true) {
    try {
      const selection = resolveParentContextSelection(dependencies.parentContext, {
        parentThreadId: controlRequest.parentThreadId,
        mode: creationAuthority.parentMode,
      });
      assertParentInputAdmission({
        selection,
        policy: controlRequest.contextInputPolicy ?? "preserve",
        readiness: dependencies.providerReadiness,
        ...(controlRequest.pool === undefined ? { target: creationAuthority.parentRoute } : {}),
      });
      parentContext = { resolve: () => selection };
    } catch (error) {
      if (error instanceof AgentRunCreationRejected) {
        return { kind: "invalid", message: error.message, status: 400 };
      }
      throw error;
    }
  }
  let admittedWorkspace: AgentRunWorkspaceReceipt | undefined;
  if (dependencies.workspace !== undefined) {
    const admitted = await prepareAdmittedControlWorkspace({
      requestId: String(controlRequest.requestId),
      windowId: input.windowId,
      parent: creationAuthority,
      role: controlRequest.role,
      workspace: dependencies.workspace,
    });
    if (admitted.status === "refused")
      return { kind: "refused", reason: admitted.reason, status: 400 };
    admittedWorkspace = admitted.workspace;
  } else if (creationAuthority.parentMode === THREAD_ROUTE.text) {
    admittedWorkspace = { kind: THREAD_WORKSPACE.text, mode: THREAD_ROUTE.text };
  } else {
    return { kind: "refused", reason: "unavailable", status: 400 };
  }
  let command: ReturnType<typeof buildControlRequestCommand>;
  try {
    const facts = resolveAgentRunControlFacts({
      parent: creationAuthority,
      role: controlRequest.role,
      creationPosture: posture,
      nativeEvidence,
    });
    const creationRequest = buildControlCreationRequest({
      control: controlRequest,
      facts,
      workspace: requestWorkspaceFor(admittedWorkspace),
    });
    const poolRoutingContext =
      controlRequest.pool === undefined
        ? undefined
        : await dependencies.poolRouting?.({ request: creationRequest });
    command = buildControlRequestCommand({
      control: controlRequest,
      parent: creationAuthority,
      creationPosture: posture,
      nativeEvidence,
      admittedWorkspace,
      providerReadiness: dependencies.providerReadiness,
      uuid: dependencies.uuid,
      ...(poolRoutingContext === undefined ? {} : { poolRouting: poolRoutingContext }),
      ...(parentContext === undefined ? {} : { parentContext }),
      ...(dependencies.drainRefusal === undefined
        ? {}
        : { drainRefusal: dependencies.drainRefusal }),
    });
  } catch (error) {
    if (error instanceof AgentRunControlRefused) {
      return { kind: "refused", reason: error.reason, status: 400 };
    }
    if (error instanceof AgentRunCreationRejected) {
      if (error.reason === "host-draining") {
        return { kind: "refused", reason: "unavailable", message: error.message, status: 503 };
      }
      if (isWorkspaceRefusal(error.reason)) {
        return { kind: "refused", reason: error.reason, status: 400 };
      }
      return { kind: "invalid", message: error.message, status: 400 };
    }
    throw error;
  }
  try {
    const result = dependencies.orchestration.admit({
      command,
      parentAuthority: creationAuthority.parentAuthority,
      liveAuthority: creationAuthority.liveAuthority,
      confirmed: input.confirmed,
      coordinatorScopeOrigin: input.coordinatorScopeOrigin,
    });
    if ("run" in result) {
      dependencies.onExecutionAccepted?.({
        run: result.run,
        windowId: input.windowId,
        operation: "admission",
      });
    }
    return { kind: "admitted", result, liveAuthority: creationAuthority.liveAuthority };
  } catch (error) {
    if (error instanceof AgentRunOrchestrationError) {
      if (error.reason === "workspace-denied") {
        return {
          kind: "refused",
          reason: error.message.includes("parent checkout")
            ? "parent-checkout"
            : error.message.includes("binding")
              ? "stale"
              : "unavailable",
          status: 400,
        };
      }
      return { kind: "invalid", message: error.message, status: 400 };
    }
    throw error;
  }
}

export function isWorkspaceRefusal(reason: string): reason is AgentRunWorkspaceRefusalReason {
  return (
    reason === "unauthorized" ||
    reason === "unavailable" ||
    reason === "stale" ||
    reason === "expired" ||
    reason === "foreign-thread" ||
    reason === "foreign-project" ||
    reason === "parent-checkout" ||
    reason === "wider-than-parent" ||
    reason === "unconfirmed" ||
    reason === "unsupported"
  );
}

function matchesIdempotentControlRequest(
  existing: AgentRun,
  request: AgentRunControlRequest,
  parent: AgentRunControlParentFacts,
): boolean {
  return (
    existing.parentThreadId === request.parentThreadId &&
    existing.parentRunId === request.parentRunId &&
    (existing.dependsOn ?? []).map(String).join(",") ===
      (request.dependsOn ?? []).map(String).join(",") &&
    existing.compareGroup === request.compareGroup &&
    existing.role === request.role &&
    existing.task === request.task &&
    existing.routingReceipt.mode === parent.parentMode &&
    existing.routingReceipt.selectedProviderInstanceId === parent.parentRoute.providerInstanceId &&
    existing.routingReceipt.selectedModelId === parent.parentRoute.modelId &&
    existing.routingReceipt.rawReasoning === parent.parentRoute.reasoning &&
    matchesIdempotentPool(existing.routingReceipt.poolRoute?.decision.request.pool, request.pool) &&
    (existing.routingReceipt.admittedContextBlocks !== undefined) ===
      (request.includeParentContext === true) &&
    (existing.routingReceipt.contextInputPolicy ?? "preserve") ===
      (request.contextInputPolicy ?? "preserve") &&
    authorityIsWithin(existing.authority, parent.parentAuthority) &&
    authorityIsWithin(existing.authority, parent.liveAuthority)
  );
}

function matchesIdempotentPool(
  decided: MultiModelPool | undefined,
  requested: MultiModelPool | undefined,
): boolean {
  if (decided === undefined || requested === undefined) {
    return decided === undefined && requested === undefined;
  }
  return (
    decided.mixedVendorEnabled === requested.mixedVendorEnabled &&
    decided.fallbackAllowed === requested.fallbackAllowed &&
    decided.higherCostFallbackAllowed === requested.higherCostFallbackAllowed &&
    decided.candidates.length === requested.candidates.length &&
    decided.candidates.every((candidate, index) => {
      const requestedCandidate = requested.candidates[index];
      return (
        requestedCandidate !== undefined &&
        String(candidate.hostId) === String(requestedCandidate.hostId) &&
        candidate.providerInstanceId === requestedCandidate.providerInstanceId &&
        candidate.modelId === requestedCandidate.modelId
      );
    })
  );
}

function authorityIsWithin(effective: AgentRunAuthority, ceiling: AgentRunAuthority): boolean {
  const booleanKeys = ["filesystem", "shell", "git", "network", "tools", "subagents"] as const;
  if (booleanKeys.some((key) => effective[key] && !ceiling[key])) return false;
  return (
    agentRunExecutionRank(effective) <= agentRunExecutionRank(ceiling) &&
    (effective.permissionPersistence !== "project-default" ||
      ceiling.permissionPersistence === "project-default")
  );
}
