import { THREAD_REFUSAL, THREAD_WORKSPACE, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  MAX_CONVERSATION_INPUTS,
  MAX_CONVERSATION_INPUT_SELECTIONS,
  MAX_CONVERSATION_INPUT_BYTES,
  type ConversationInputManifest,
  type ConversationInputReference,
} from "@octant/contracts/conversation-inputs";
import { createHash } from "node:crypto";
import {
  LOCAL_HOST_ID,
  MAX_AGENT_RUN_ADMITTED_CONTEXT_BLOCKS,
  UtcTimestamp,
  decodeAgentRunContextSnapshotId,
  decodeMultiModelRouteSelectionRequest,
  decodeMultiModelRoutingVendorId,
  decodeProjectId,
  type AgentRunCommand,
  type AgentRunCreationPosture,
  type AgentRunCreationRequest,
  type AgentRunParentThreadId,
  type AgentRunPoolRoute,
  type AgentRunRoutingReceipt,
  type AgentRunWorkspaceReceipt,
  type MultiModelPoolCandidate,
  type MultiModelRouteDecisionReceipt,
  type ThreadRoute,
  type ProviderContextBlock,
  type ProviderModelCapability,
  type WorktreeReceiptId,
  type ProviderExecutionPolicy,
} from "@octant/contracts";
import { assertAgentRunSandboxEqualOrNarrower } from "@octant/domain/agent-run-policy";
import {
  selectAgentRunExecutionKind,
  type AgentRunExecutionSelection,
  type AgentRunNativeCapabilityEvidence,
} from "@octant/domain/agent-run-control-policy";
import {
  resolveMultiModelRoute,
  type MultiModelCandidateRuntimeFacts,
} from "@octant/domain/multi-model-pool-policy";
import { Schema } from "effect";
import type { AgentRunParentContextUnavailableReason } from "./agentRunParentContext";

const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);

export type AgentRunCreationRejectionReason =
  | "code-worktree-unsupported"
  | typeof THREAD_REFUSAL.worktreeUnverified
  | typeof THREAD_REFUSAL.textRoleUnsupported
  | typeof THREAD_REFUSAL.checkoutRoleUnsupported
  | "provider-not-ready"
  | "pool-request-invalid"
  | "pool-routing-unavailable"
  | "parent-context-unavailable"
  | "workspace-unsupported"
  | "stale"
  | "expired"
  | "foreign-thread"
  | "foreign-project"
  | "parent-checkout"
  | "unavailable"
  | "wider-than-parent"
  | "unconfirmed"
  | "unauthorized"
  | "host-draining";

export class AgentRunCreationRejected extends Error {
  override readonly name = "AgentRunCreationRejected";
  constructor(
    readonly reason: AgentRunCreationRejectionReason,
    message: string,
  ) {
    super(message);
  }
}

export interface ProviderReadinessPort {
  readonly supportsInput?: (input: {
    readonly providerInstanceId: string;
    readonly modelId: string;
    readonly mediaType: string;
  }) => boolean;
  readonly isReady: (input: {
    readonly providerInstanceId: string;
    readonly modelId: string;
    /**
     * The level the child will run at, when known: a runtime whose Octant
     * tools are `mixed` carries them only at Full access.
     */
    readonly executionPolicy?: ProviderExecutionPolicy;
  }) => boolean;
}

/**
 * Server-side resolution of a managed worktree receipt into an immutable,
 * verified Code child workspace. Clients supply only the receipt id; this port
 * refuses missing, non-ready, parent-checkout, or foreign-thread receipts.
 */
export interface AgentRunWorktreeReceiptPort {
  readonly resolveVerifiedIsolation: (input: {
    readonly worktreeReceiptId: WorktreeReceiptId;
    readonly parentThreadId: string;
  }) =>
    | {
        readonly projectId: string;
        readonly checkoutRoot: string;
        readonly worktreeRoot: string;
      }
    | undefined;
}

/**
 * Resolves the parent thread's own recent conversation as the bounded
 * selection a child is admitted with.
 *
 * The caller has already authorized this creation against the parent thread,
 * so this reads exactly what that principal could read and nothing else:
 * authority is never re-derived here, and the client contributes no content.
 * `undefined` means this host cannot resolve the parent's conversation, which
 * fails the creation closed rather than admitting a child with nothing. An
 * `unavailable` answer says why, so the refusal can tell the caller what to do.
 */
export interface AgentRunParentContextPort {
  readonly resolve: (input: {
    readonly parentThreadId: AgentRunParentThreadId;
    readonly mode: ThreadRoute;
  }) =>
    | ReadonlyArray<ProviderContextBlock>
    | AdmittedParentSelection
    | { readonly unavailable: AgentRunParentContextUnavailableReason }
    | undefined;
}

export interface AdmittedParentSelection {
  readonly blocks: ReadonlyArray<ProviderContextBlock>;
  readonly inputs?: ReadonlyArray<ConversationInputReference>;
  readonly inputUnavailable?: boolean;
}

export function assertParentInputAdmission(input: {
  readonly selection: AdmittedParentSelection | undefined;
  readonly policy: "preserve" | "text-only";
  readonly readiness: ProviderReadinessPort;
  readonly target?: { readonly providerInstanceId: string; readonly modelId: string };
}): void {
  const references = input.selection?.inputs ?? [];
  if (input.selection?.inputUnavailable === true && input.policy === "preserve")
    throw new AgentRunCreationRejected(
      "parent-context-unavailable",
      "A selected source input is unavailable. Restore it or explicitly choose text-only parent context.",
    );
  if (
    references.length > MAX_CONVERSATION_INPUT_SELECTIONS ||
    (input.policy === "preserve" && references.length > MAX_CONVERSATION_INPUTS) ||
    (input.policy === "preserve" &&
      references.reduce((sum, item) => sum + item.byteLength, 0) > MAX_CONVERSATION_INPUT_BYTES)
  )
    throw new AgentRunCreationRejected(
      "parent-context-unavailable",
      "The selected parent inputs exceed the transfer limit. Choose a smaller source selection or delegate without parent context.",
    );
  const target = input.target;
  if (
    target !== undefined &&
    input.policy === "preserve" &&
    references.some(
      (item) => input.readiness.supportsInput?.({ ...target, mediaType: item.mediaType }) !== true,
    )
  )
    throw new AgentRunCreationRejected(
      "parent-context-unavailable",
      "The selected provider/model cannot receive a source input. Choose a capable target or explicitly choose text-only parent context.",
    );
}

const PARENT_CONTEXT_REFUSALS: Record<AgentRunParentContextUnavailableReason, string> = {
  "thread-unavailable":
    "The parent thread is no longer available, so its conversation cannot be shared.",
  "foreign-thread":
    "The parent conversation does not belong to this thread, so it cannot be shared.",
  "foreign-project":
    "The parent conversation does not belong to this Project, so it cannot be shared.",
  "source-point-unavailable":
    "The parent thread has no recorded conversation yet. Delegate without parent context, or put what the child needs in the task.",
  "source-empty":
    "The parent thread has no readable messages to share yet. Delegate without parent context, or put what the child needs in the task.",
  "source-changed": "The parent conversation changed while it was being read. Delegate again.",
  "source-unavailable":
    "The parent conversation could not be read right now. Delegate again, or put what the child needs in the task.",
  "invalid-page":
    "The parent conversation could not be read consistently. Delegate again, or put what the child needs in the task.",
  "history-window-exceeded":
    "The parent history is too long to select a recent window from. Put what the child needs in the task.",
};

/**
 * Server-resolved facts required to derive one immutable pool route for a
 * child. The caller (route layer) gathers runtime facts per candidate
 * before the command is built; clients can never supply eligibility.
 */
export interface AgentRunPoolRoutingContext {
  /** The parent's current route; the mixed-vendor clamp binds children to it. */
  readonly parentCandidate: MultiModelPoolCandidate;
  readonly runtimeFacts: ReadonlyArray<MultiModelCandidateRuntimeFacts>;
  readonly requiredCapabilities?: ReadonlyArray<ProviderModelCapability>;
}

export interface BuildAgentRunRequestCommandInput {
  readonly request: AgentRunCreationRequest;
  /** Server-resolved from `AgentRunSettingsStore.current()`; never a client value. */
  readonly creationPosture: AgentRunCreationPosture;
  readonly providerReadiness: ProviderReadinessPort;
  readonly uuid: () => string;
  readonly clock?: () => string;
  readonly poolRouting?: AgentRunPoolRoutingContext;
  /**
   * Required for Code children. Absent means this host cannot verify managed
   * worktree receipts, so Code creation fails closed.
   */
  readonly worktreeReceipts?: AgentRunWorktreeReceiptPort;
  /**
   * Server-admitted journaled workspace, already checked against the live
   * parent. When present it is used as-is; Chat/Code tests may still resolve
   * a workspace through the dedicated ports below.
   */
  readonly admittedWorkspace?: AgentRunWorkspaceReceipt;
  /**
   * Required when the request asks for parent context. Absent means this host
   * cannot resolve a parent thread's conversation, so such a request fails
   * closed instead of being admitted with an empty selection.
   */
  readonly parentContext?: AgentRunParentContextPort;
  /**
   * Server-observed native-child evidence. Absent means native is ineligible
   * and the child is admitted as Octant-managed with an explicit reason.
   */
  readonly nativeEvidence?: AgentRunNativeCapabilityEvidence;
  readonly executionSelection?: AgentRunExecutionSelection;
  /** Returns the update-drain refusal while this host is draining; absent admits. */
  readonly drainRefusal?: () => string | undefined;
}

/**
 * Builds the immutable `AgentRunRoutingReceipt` and full `request-agent-run`
 * command for an explicit, one-off child creation request.
 *
 * Chat virtual children remain research-only. Work children stay inside the
 * current Project binding. Code children require a server-verified isolated
 * worktree receipt and equal-or-narrower sandbox relative to the parent
 * checkout.
 *
 * Execution kind is native only when the caller supplies capability evidence
 * for workspace, authority, observability, cancellation, steering, and
 * recovery. Otherwise the child is Octant-managed and the reason is recorded.
 */
export function buildAgentRunRequestCommand(
  input: BuildAgentRunRequestCommandInput,
): Extract<AgentRunCommand, { kind: "request-agent-run" }> {
  const drainRefusal = input.drainRefusal?.();
  if (drainRefusal !== undefined) {
    throw new AgentRunCreationRejected("host-draining", drainRefusal);
  }
  const { request } = input;
  const workspaceReceipt = resolveWorkspaceReceipt(input);

  if (request.mode === THREAD_ROUTE.text) {
    if (request.role !== "research") {
      throw new AgentRunCreationRejected(
        THREAD_REFUSAL.textRoleUnsupported,
        "Subagents in this thread are limited to the research role.",
      );
    }
  } else if (request.mode === THREAD_ROUTE.checkout) {
    if (request.role !== "implementation" && request.role !== "review") {
      throw new AgentRunCreationRejected(
        THREAD_REFUSAL.checkoutRoleUnsupported,
        "Subagents in this thread are limited to implementation or review roles.",
      );
    }
  } else if (request.mode !== THREAD_ROUTE.folder) {
    throw new AgentRunCreationRejected(
      "workspace-unsupported",
      "Subagents require a conversation without a folder, a Project folder or a verified worktree.",
    );
  }

  const poolRoute = resolvePoolRoute(input);

  // A waiting pool route admits the child durably without any execution, so
  // provider readiness cannot gate it; every selected route (requested or
  // explicit fallback) must still pass the readiness gate on the candidate
  // that will actually execute.
  const executionCandidate =
    poolRoute?.decision.kind === "waiting"
      ? undefined
      : poolRoute?.decision.kind === "selected"
        ? {
            providerInstanceId: String(poolRoute.decision.selectedCandidate.providerInstanceId),
            modelId: String(poolRoute.decision.selectedCandidate.modelId),
          }
        : { providerInstanceId: request.providerInstanceId, modelId: request.modelId };
  if (
    executionCandidate !== undefined &&
    !input.providerReadiness.isReady({
      ...executionCandidate,
      executionPolicy: request.requestedAuthority.executionPolicy,
    })
  ) {
    throw new AgentRunCreationRejected(
      "provider-not-ready",
      "The selected provider/model is not configured and ready. Configure it before creating this child.",
    );
  }

  const effectivePermissions = {
    filesystem: request.requestedAuthority.filesystem,
    shell: request.requestedAuthority.shell,
    git: request.requestedAuthority.git,
    network: request.requestedAuthority.network,
    tools: request.requestedAuthority.tools,
    subagents: request.requestedAuthority.subagents,
  };

  const effectiveAuthorityDigest = agentRunRequestAuthorityDigest(request.requestedAuthority);
  const admittedSelection = resolveAdmittedContext(input);
  const admittedContext = admittedSelection?.blocks;
  const references = admittedSelection?.inputs ?? [];
  const inputPolicy = request.contextInputPolicy ?? "preserve";
  assertParentInputAdmission({
    selection: admittedSelection,
    policy: inputPolicy,
    readiness: input.providerReadiness,
    ...(executionCandidate === undefined ? {} : { target: executionCandidate }),
  });
  const admittedInputs: ConversationInputManifest | undefined =
    references.length === 0 && admittedSelection?.inputUnavailable !== true
      ? undefined
      : {
          version: 1,
          purpose: "child-delegation",
          ...(references.length > MAX_CONVERSATION_INPUTS
            ? { omittedUnlistedInputs: references.length - MAX_CONVERSATION_INPUTS }
            : {}),
          ...(admittedSelection?.inputUnavailable === true
            ? { sourceMetadataUnavailable: true as const }
            : {}),
          items: references
            .slice(0, MAX_CONVERSATION_INPUTS)
            .map((reference) =>
              inputPolicy === "text-only"
                ? { status: "omitted", input: reference, reason: "person-excluded" }
                : { status: "included", input: reference },
            ),
        };
  const executionSelection =
    input.executionSelection ??
    selectAgentRunExecutionKind(
      input.nativeEvidence ?? {
        claimedNativeSupport: "unsupported",
        workspace: false,
        authority: false,
        observability: false,
        cancellation: false,
        steering: false,
        recovery: false,
      },
    );

  const routingReceipt: AgentRunRoutingReceipt = {
    executionResolution: {
      providerInstanceId: request.providerInstanceId,
      modelId: request.modelId,
      hostId: LOCAL_HOST_ID,
      executionPolicy: request.requestedAuthority.executionPolicy,
      permissionPersistence: request.requestedAuthority.permissionPersistence,
      effectivePermissions,
      source: "one-off-override",
      fallbackChain: ["one-off-override"],
      downgradeReasons: [],
    },
    selectedExecutionKind: executionSelection.selectedExecutionKind,
    attemptedExecutionKind: executionSelection.attemptedExecutionKind,
    selectedProviderInstanceId: request.providerInstanceId,
    selectedModelId: request.modelId,
    ...(request.reasoning === undefined
      ? {}
      : {
          rawReasoning: request.reasoning,
          normalizedReasoning: normalizeReasoning(request.reasoning),
        }),
    ...(request.modelOptionValues === undefined
      ? {}
      : { modelOptionValues: request.modelOptionValues }),
    fallbackCandidates: [],
    ...(poolRoute?.decision.kind === "selected" && poolRoute.decision.selectionKind === "fallback"
      ? {
          selectedFallback: {
            providerInstanceId: poolRoute.decision.selectedCandidate.providerInstanceId,
            modelId: poolRoute.decision.selectedCandidate.modelId,
            reason: poolRoute.decision.reason,
          },
        }
      : {}),
    capabilityDegradations:
      executionSelection.nativeFallbackReason === undefined
        ? [...executionSelection.capabilityDegradations]
        : [...executionSelection.capabilityDegradations, executionSelection.nativeFallbackReason],
    contextSnapshotId: decodeAgentRunContextSnapshotId(input.uuid()),
    ...(admittedContext === undefined
      ? {}
      : { admittedContextBlocks: admittedContext.length, contextInputPolicy: inputPolicy }),
    ...(admittedInputs === undefined ? {} : { admittedInputCount: references.length }),
    effectiveAuthorityDigest,
    usageQuality: "unavailable",
    hostId: LOCAL_HOST_ID,
    mode: request.mode,
    ...(poolRoute === undefined ? {} : { poolRoute }),
  };

  return {
    kind: "request-agent-run",
    requestId: request.requestId,
    parentThreadId: request.parentThreadId,
    ...(request.parentRunId === undefined ? {} : { parentRunId: request.parentRunId }),
    ...(request.dependsOn === undefined ? {} : { dependsOn: request.dependsOn }),
    ...(request.compareGroup === undefined ? {} : { compareGroup: request.compareGroup }),
    role: request.role,
    task: request.task,
    creationPosture: input.creationPosture,
    requestedAuthority: request.requestedAuthority,
    routingReceipt,
    workspaceReceipt,
    // The selection travels beside the receipt, not inside it: admission
    // stores it under the receipt's snapshot id, where deleting the parent
    // thread can destroy the conversation it came from.
    ...(admittedContext === undefined ? {} : { admittedContext }),
    ...(admittedInputs === undefined ? {} : { admittedInputs }),
  };
}

/**
 * The bounded parent-thread selection this child is admitted with, or
 * `undefined` when the parent selected none.
 *
 * A request that asked for parent context and cannot get it is rejected: a
 * child silently admitted with nothing would answer a question about a
 * conversation it never saw, which is the outcome the snapshot was meant to
 * prevent.
 */
function resolveAdmittedContext(
  input: BuildAgentRunRequestCommandInput,
): AdmittedParentSelection | undefined {
  if (input.request.includeParentContext !== true) return undefined;
  return resolveParentContextSelection(input.parentContext, {
    parentThreadId: input.request.parentThreadId,
    mode: input.request.mode,
  });
}

/**
 * Resolve the parent selection for a request that asked for it, throwing the
 * refusal that names why it is unavailable.
 *
 * Admission calls this before it allocates a child workspace: reading the
 * parent's conversation has no side effect, and a refusal found after the
 * worktree exists leaves that worktree behind for a child that never started.
 */
export function resolveParentContextSelection(
  port: AgentRunParentContextPort | undefined,
  input: { readonly parentThreadId: AgentRunParentThreadId; readonly mode: ThreadRoute },
): AdmittedParentSelection {
  const resolved = port?.resolve(input);
  if (resolved !== undefined && "unavailable" in resolved) {
    throw new AgentRunCreationRejected(
      "parent-context-unavailable",
      PARENT_CONTEXT_REFUSALS[resolved.unavailable],
    );
  }
  const selection =
    resolved === undefined ? undefined : "blocks" in resolved ? resolved : { blocks: resolved };
  if (selection === undefined || selection.blocks.length === 0) {
    throw new AgentRunCreationRejected(
      "parent-context-unavailable",
      "The parent thread's context could not be resolved for this child.",
    );
  }
  return { ...selection, blocks: selection.blocks.slice(0, MAX_AGENT_RUN_ADMITTED_CONTEXT_BLOCKS) };
}

function resolveWorkspaceReceipt(
  input: BuildAgentRunRequestCommandInput,
): AgentRunWorkspaceReceipt {
  if (input.admittedWorkspace !== undefined) {
    try {
      assertAgentRunSandboxEqualOrNarrower({ childWorkspace: input.admittedWorkspace });
    } catch {
      throw new AgentRunCreationRejected(
        input.admittedWorkspace.kind === THREAD_WORKSPACE.checkout
          ? THREAD_REFUSAL.worktreeUnverified
          : "wider-than-parent",
        "The admitted child workspace is not equal-or-narrower than its parent.",
      );
    }
    return input.admittedWorkspace;
  }
  const { request } = input;
  if (request.mode === THREAD_ROUTE.text && request.workspace.kind === THREAD_WORKSPACE.text) {
    return { kind: THREAD_WORKSPACE.text, mode: THREAD_ROUTE.text };
  }

  if (
    request.mode === THREAD_ROUTE.checkout &&
    request.workspace.kind === THREAD_WORKSPACE.checkout
  ) {
    if (input.worktreeReceipts === undefined) {
      throw new AgentRunCreationRejected(
        "code-worktree-unsupported",
        "This host cannot verify a subagent’s managed worktree.",
      );
    }
    const resolved = input.worktreeReceipts.resolveVerifiedIsolation({
      worktreeReceiptId: request.workspace.worktreeReceiptId,
      parentThreadId: String(request.parentThreadId),
    });
    if (resolved === undefined) {
      throw new AgentRunCreationRejected(
        THREAD_REFUSAL.worktreeUnverified,
        "Subagents in this thread require a verified isolated worktree.",
      );
    }
    const workspaceReceipt: AgentRunWorkspaceReceipt = {
      kind: THREAD_WORKSPACE.checkout,
      mode: THREAD_ROUTE.checkout,
      projectId: decodeProjectId(resolved.projectId),
      checkoutRoot: resolved.checkoutRoot,
      worktreeRoot: resolved.worktreeRoot,
      verified: true,
    };
    try {
      assertAgentRunSandboxEqualOrNarrower({ childWorkspace: workspaceReceipt });
    } catch {
      throw new AgentRunCreationRejected(
        THREAD_REFUSAL.worktreeUnverified,
        "A subagent’s isolated worktree cannot have broader permissions than its parent.",
      );
    }
    return workspaceReceipt;
  }

  throw new AgentRunCreationRejected(
    "workspace-unsupported",
    "Subagents require a conversation without a folder, a Project folder or a verified worktree.",
  );
}

/**
 * A receipt retains this digest so a retry can be matched to the immutable
 * authority proposal without rebuilding a provider-ready command first.
 */
export function agentRunRequestAuthorityDigest(
  authority: AgentRunCreationRequest["requestedAuthority"],
): string {
  return createHash("sha256").update(JSON.stringify(authority)).digest("hex");
}

/**
 * Resolves exactly one immutable pool-derived route for a child creation
 * request. The request's explicit provider/model is the pool's
 * requested candidate; eligibility comes only from server-gathered runtime
 * facts. Returns undefined when no pool was selected.
 */
function resolvePoolRoute(input: BuildAgentRunRequestCommandInput): AgentRunPoolRoute | undefined {
  const { request } = input;
  if (request.pool === undefined) return undefined;
  if (input.poolRouting === undefined) {
    throw new AgentRunCreationRejected(
      "pool-routing-unavailable",
      "A multi-model pool was selected but this host cannot resolve pool routing for children.",
    );
  }

  const requestedCandidate: MultiModelPoolCandidate = {
    hostId: LOCAL_HOST_ID,
    providerInstanceId: request.providerInstanceId,
    modelId: request.modelId,
  };
  let selectionRequest: ReturnType<typeof decodeMultiModelRouteSelectionRequest>;
  try {
    selectionRequest = decodeMultiModelRouteSelectionRequest({
      pool: request.pool,
      requestedCandidate,
      requiredCapabilities: input.poolRouting.requiredCapabilities ?? [],
    });
  } catch {
    throw new AgentRunCreationRejected(
      "pool-request-invalid",
      "The selected pool must contain the requested provider/model for this host.",
    );
  }

  const parentCandidate = input.poolRouting.parentCandidate;
  const parentFacts = input.poolRouting.runtimeFacts.find(
    (facts) =>
      String(facts.candidate.hostId) === String(parentCandidate.hostId) &&
      facts.candidate.providerInstanceId === parentCandidate.providerInstanceId &&
      facts.candidate.modelId === parentCandidate.modelId,
  );
  const decision: MultiModelRouteDecisionReceipt = resolveMultiModelRoute({
    request: selectionRequest,
    activeHostId: LOCAL_HOST_ID,
    mode: request.mode,
    parentRoutingVendorId:
      parentFacts?.routingVendorId ?? decodeMultiModelRoutingVendorId("unresolved-vendor"),
    parentCandidate,
    runtimeFacts: input.poolRouting.runtimeFacts,
  });
  const clock = input.clock ?? (() => new Date().toISOString());
  return { decision, decidedAt: decodeTimestamp(clock()) };
}

function normalizeReasoning(value: string): "off" | "low" | "medium" | "high" | "max" | "unknown" {
  switch (value) {
    case "off":
    case "low":
    case "medium":
    case "high":
    case "max":
      return value;
    default:
      return "unknown";
  }
}
