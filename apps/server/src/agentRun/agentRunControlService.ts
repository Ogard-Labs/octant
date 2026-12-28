import { THREAD_WORKSPACE, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  decodeProjectId,
  decodeProviderInstanceId,
  decodeProviderModelId,
  type AgentRunAuthority,
  type AgentRunControlRequest,
  type AgentRunControlResolvedFacts,
  type AgentRunCreationRequest,
  type AgentRunCreationWorkspace,
  type AgentRunRole,
  type AgentRunWorkspaceHandle,
  type AgentRunWorkspaceReceipt,
  type AgentRunWorkspaceRefusalReason,
  type ThreadRoute,
  type ProviderInstanceId,
  type ProviderModelId,
  type ProviderModelOptionValues,
} from "@octant/contracts";
import {
  assertAgentRunRoleAllowedForMode,
  allowedAgentRunRolesForMode,
  deriveAgentRunRequestedAuthority,
  selectAgentRunExecutionKind,
  AgentRunPolicyRejected,
  type AgentRunExecutionSelection,
  type AgentRunNativeCapabilityEvidence,
} from "@octant/domain/agent-run-control-policy";
import type { AgentRunWorkspaceParentFacts } from "@octant/domain/agent-run-workspace-policy";
import {
  buildAgentRunRequestCommand,
  type AgentRunParentContextPort,
  type AgentRunPoolRoutingContext,
  type ProviderReadinessPort,
} from "./agentRunCreationService";
import type { AgentRunCodeWorkspaceContext } from "./agentRunWorkspaceService";

export interface AgentRunParentRouteFacts {
  readonly providerInstanceId: ProviderInstanceId;
  readonly modelId: ProviderModelId;
  readonly reasoning?: string;
  readonly modelOptionValues?: ProviderModelOptionValues;
  readonly projectId?: string;
}

export interface AgentRunControlParentFacts {
  readonly parentMode: ThreadRoute;
  readonly parentAuthority: AgentRunAuthority;
  readonly liveAuthority: AgentRunAuthority;
  /**
   * The parent runs at Auto: Ask first with its reviewer answering. A helper
   * reads that reviewer from its parent when it asks, so this only ranks the
   * parent's level for a helper started at a chosen one.
   */
  readonly parentReviewed?: boolean;
  readonly workspaceParent: AgentRunWorkspaceParentFacts;
  readonly parentRoute: AgentRunParentRouteFacts;
  readonly codeWorkspace?: AgentRunCodeWorkspaceContext;
  /**
   * Why the parent thread's provider starts no helper runs, as its profile
   * declares for its personal sign-in. Read from the thread's own provider,
   * so a route chosen for the child never replaces it.
   */
  readonly helperRunRefusal?: string;
  /** A profile can exclude new tool delegations without taking away control of an existing helper. */
  readonly newDelegationRefusal?: string;
}

export interface AgentRunControlWorkspacePort {
  readonly prepare: (input: {
    readonly requestId: string;
    readonly windowId: string;
    readonly parent: AgentRunWorkspaceParentFacts;
    readonly code?: AgentRunCodeWorkspaceContext;
  }) => Promise<
    | { readonly status: "prepared"; readonly workspace: AgentRunWorkspaceHandle }
    | { readonly status: "refused"; readonly reason: AgentRunWorkspaceRefusalReason }
  >;
  readonly confirm: (input: {
    readonly requestId: string;
    readonly windowId: string;
    readonly parent: AgentRunWorkspaceParentFacts;
    readonly worktreeReceiptId: string;
  }) => Promise<
    | { readonly status: "confirmed"; readonly workspace: AgentRunWorkspaceHandle }
    | { readonly status: "refused"; readonly reason: AgentRunWorkspaceRefusalReason }
  >;
  readonly admit: (input: {
    readonly requestId: string;
    readonly windowId: string;
    readonly requested: AgentRunCreationWorkspace;
    readonly role: AgentRunRole;
    readonly parent: AgentRunWorkspaceParentFacts;
  }) => Promise<
    | { readonly status: "admitted"; readonly workspace: AgentRunWorkspaceReceipt }
    | { readonly status: "refused"; readonly reason: AgentRunWorkspaceRefusalReason }
  >;
}

export class AgentRunControlRefused extends Error {
  override readonly name = "AgentRunControlRefused";
  constructor(
    readonly reason: AgentRunWorkspaceRefusalReason,
    message: string,
  ) {
    super(message);
  }
}

function workspaceKindFor(
  mode: ThreadRoute,
  role: AgentRunRole,
): AgentRunControlResolvedFacts["workspaceKind"] {
  if (mode === THREAD_ROUTE.text) return THREAD_WORKSPACE.text;
  if (mode === THREAD_ROUTE.folder) return THREAD_WORKSPACE.folder;
  if (role !== "implementation" && role !== "review") {
    throw new AgentRunControlRefused(
      "unsupported",
      "Subagents in this thread can only implement or review changes.",
    );
  }
  return THREAD_WORKSPACE.checkout;
}

function handleToRequestedWorkspace(handle: AgentRunWorkspaceHandle): AgentRunCreationWorkspace {
  if (handle.kind === THREAD_WORKSPACE.text) {
    return { kind: THREAD_WORKSPACE.text, mode: THREAD_ROUTE.text, receiptId: handle.receiptId };
  }
  if (handle.kind === THREAD_WORKSPACE.folder) {
    return {
      kind: THREAD_WORKSPACE.folder,
      mode: THREAD_ROUTE.folder,
      receiptId: handle.receiptId,
    };
  }
  return {
    kind: THREAD_WORKSPACE.checkout,
    mode: THREAD_ROUTE.checkout,
    worktreeReceiptId: handle.worktreeReceiptId,
  };
}

/**
 * Derive the read-only facts a creation surface may show. The client never
 * supplies provider, model, workspace, or authority.
 */
export function resolveAgentRunControlFacts(input: {
  readonly parent: AgentRunControlParentFacts;
  readonly role?: AgentRunRole;
  readonly creationPosture: AgentRunControlResolvedFacts["creationPosture"];
  readonly nativeEvidence: AgentRunNativeCapabilityEvidence;
}): AgentRunControlResolvedFacts {
  const mode = input.parent.parentMode;
  if (input.role !== undefined) {
    try {
      assertAgentRunRoleAllowedForMode(mode, input.role);
    } catch (error) {
      if (error instanceof AgentRunPolicyRejected) {
        throw new AgentRunControlRefused("unsupported", error.message);
      }
      throw error;
    }
  }
  const role = input.role ?? allowedAgentRunRolesForMode(mode)[0];
  if (role === undefined) {
    throw new AgentRunControlRefused("unsupported", "This parent mode has no valid child role.");
  }
  let authority: AgentRunAuthority;
  try {
    authority = deriveAgentRunRequestedAuthority({
      mode,
      liveParentGrant: input.parent.liveAuthority,
    });
  } catch (error) {
    if (error instanceof AgentRunPolicyRejected) {
      throw new AgentRunControlRefused("wider-than-parent", error.message);
    }
    throw error;
  }
  const execution = selectAgentRunExecutionKind(input.nativeEvidence);
  const route = input.parent.parentRoute;
  return {
    mode,
    ...(route.projectId === undefined ? {} : { projectId: decodeProjectId(route.projectId) }),
    allowedRoles: [...allowedAgentRunRolesForMode(mode)],
    providerInstanceId: route.providerInstanceId,
    modelId: route.modelId,
    ...(route.reasoning === undefined ? {} : { reasoning: route.reasoning }),
    workspaceKind: workspaceKindFor(mode, role),
    authority,
    executionKind: execution.selectedExecutionKind,
    attemptedExecutionKind: execution.attemptedExecutionKind,
    ...(execution.nativeFallbackReason === undefined
      ? {}
      : { nativeFallbackReason: execution.nativeFallbackReason }),
    capabilityDegradations: [...execution.capabilityDegradations],
    creationPosture: input.creationPosture,
  };
}

export async function prepareAdmittedControlWorkspace(input: {
  readonly requestId: string;
  readonly windowId: string;
  readonly parent: AgentRunControlParentFacts;
  readonly role: AgentRunRole;
  readonly workspace: AgentRunControlWorkspacePort;
}): Promise<
  | { readonly status: "admitted"; readonly workspace: AgentRunWorkspaceReceipt }
  | { readonly status: "refused"; readonly reason: AgentRunWorkspaceRefusalReason }
> {
  const prepared = await input.workspace.prepare({
    requestId: input.requestId,
    windowId: input.windowId,
    parent: input.parent.workspaceParent,
    ...(input.parent.codeWorkspace === undefined ? {} : { code: input.parent.codeWorkspace }),
  });
  if (prepared.status === "refused") return prepared;
  let handle = prepared.workspace;
  if (handle.kind === THREAD_WORKSPACE.checkout && handle.confirmation !== "confirmed") {
    const confirmed = await input.workspace.confirm({
      requestId: input.requestId,
      windowId: input.windowId,
      parent: input.parent.workspaceParent,
      worktreeReceiptId: String(handle.worktreeReceiptId),
    });
    if (confirmed.status === "refused") return confirmed;
    handle = confirmed.workspace;
  }
  return input.workspace.admit({
    requestId: input.requestId,
    windowId: input.windowId,
    requested: handleToRequestedWorkspace(handle),
    role: input.role,
    parent: input.parent.workspaceParent,
  });
}

const PLACEHOLDER_RECEIPT_ID = "00000000-0000-4000-8000-000000000000";

export function requestWorkspaceFor(admitted: AgentRunWorkspaceReceipt): AgentRunCreationWorkspace {
  if (admitted.kind === THREAD_WORKSPACE.text) {
    return { kind: THREAD_WORKSPACE.text, mode: THREAD_ROUTE.text };
  }
  if (admitted.kind === THREAD_WORKSPACE.folder) {
    return {
      kind: THREAD_WORKSPACE.folder,
      mode: THREAD_ROUTE.folder,
      receiptId: PLACEHOLDER_RECEIPT_ID as never,
    };
  }
  return {
    kind: THREAD_WORKSPACE.checkout,
    mode: THREAD_ROUTE.checkout,
    worktreeReceiptId: PLACEHOLDER_RECEIPT_ID as never,
  };
}

export function buildControlCreationRequest(input: {
  readonly control: AgentRunControlRequest;
  readonly facts: AgentRunControlResolvedFacts;
  readonly workspace: AgentRunCreationWorkspace;
  readonly modelOptionValues?: ProviderModelOptionValues;
}): AgentRunCreationRequest {
  return {
    requestId: input.control.requestId,
    parentThreadId: input.control.parentThreadId,
    ...(input.control.parentRunId === undefined ? {} : { parentRunId: input.control.parentRunId }),
    ...(input.control.dependsOn === undefined ? {} : { dependsOn: input.control.dependsOn }),
    ...(input.control.compareGroup === undefined
      ? {}
      : { compareGroup: input.control.compareGroup }),
    role: input.control.role,
    task: input.control.task,
    mode: input.facts.mode,
    providerInstanceId: decodeProviderInstanceId(String(input.facts.providerInstanceId)),
    modelId: decodeProviderModelId(String(input.facts.modelId)),
    ...(input.facts.reasoning === undefined ? {} : { reasoning: input.facts.reasoning }),
    ...(input.modelOptionValues === undefined
      ? {}
      : { modelOptionValues: input.modelOptionValues }),
    requestedAuthority: input.facts.authority,
    workspace: input.workspace,
    ...(input.control.pool === undefined ? {} : { pool: input.control.pool }),
    ...(input.control.includeParentContext === true ? { includeParentContext: true } : {}),
    ...(input.control.contextInputPolicy === undefined
      ? {}
      : { contextInputPolicy: input.control.contextInputPolicy }),
  };
}

export function buildControlRequestCommand(input: {
  readonly control: AgentRunControlRequest;
  readonly parent: AgentRunControlParentFacts;
  readonly creationPosture: AgentRunControlResolvedFacts["creationPosture"];
  readonly nativeEvidence: AgentRunNativeCapabilityEvidence;
  readonly admittedWorkspace: AgentRunWorkspaceReceipt;
  readonly providerReadiness: ProviderReadinessPort;
  readonly uuid: () => string;
  readonly parentContext?: AgentRunParentContextPort;
  readonly poolRouting?: AgentRunPoolRoutingContext;
  readonly drainRefusal?: () => string | undefined;
}): ReturnType<typeof buildAgentRunRequestCommand> {
  const facts = resolveAgentRunControlFacts({
    parent: input.parent,
    role: input.control.role,
    creationPosture: input.creationPosture,
    nativeEvidence: input.nativeEvidence,
  });
  const execution: AgentRunExecutionSelection = selectAgentRunExecutionKind(input.nativeEvidence);
  const request = buildControlCreationRequest({
    control: input.control,
    facts,
    workspace: requestWorkspaceFor(input.admittedWorkspace),
    ...(input.parent.parentRoute.modelOptionValues === undefined
      ? {}
      : { modelOptionValues: input.parent.parentRoute.modelOptionValues }),
  });
  const command = buildAgentRunRequestCommand({
    request,
    creationPosture: input.creationPosture,
    providerReadiness: input.providerReadiness,
    uuid: input.uuid,
    admittedWorkspace: input.admittedWorkspace,
    executionSelection: execution,
    nativeEvidence: input.nativeEvidence,
    ...(input.parentContext === undefined ? {} : { parentContext: input.parentContext }),
    ...(input.poolRouting === undefined ? {} : { poolRouting: input.poolRouting }),
    ...(input.drainRefusal === undefined ? {} : { drainRefusal: input.drainRefusal }),
  });
  return {
    ...command,
    routingReceipt: {
      ...command.routingReceipt,
      ...(facts.projectId === undefined ? {} : { projectId: facts.projectId }),
    },
  };
}
