import { THREAD_ROUTE } from "./threadProtocol";
import { Schema } from "effect";
import { STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { ConversationInputPolicy } from "./conversationInputs";
import {
  AgentRunCompareGroup,
  AgentRunDependencies,
  AgentRunAuthority,
  AgentRunCreationPosture,
  AgentRunExecutionKind,
  AgentRunId,
  AgentRunParentThreadId,
  AgentRunRequestId,
  AgentRunRole,
  AgentRunWorkspaceReceiptId,
  AgentRunWorkspaceRefusalReason,
} from "./agentRun";
import { WorktreeReceiptId } from "./checkoutThreads";
import { ThreadRoute } from "./threadRoute";
import { MultiModelPool } from "./multiModelPool";
import { BindingRevisionId, ProjectId } from "./projects";
import { ProviderInstanceId, ProviderModelId, ProviderModelOptionValues } from "./providers";

/**
 * Workspace target for an explicit one-off child creation request.
 *
 * Clients name a server-issued receipt only. They never supply absolute
 * paths or claim `verified: true`. Chat may omit a receipt when the host
 * synthesizes the research-only virtual workspace from the parent thread;
 * Work and Code always present the id returned by prepare (and, for Code,
 * confirm).
 */
export const AgentRunCreationWorkspace = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("chat-virtual"),
    mode: Schema.Literal(THREAD_ROUTE.text),
    receiptId: Schema.optional(AgentRunWorkspaceReceiptId),
  }),
  Schema.Struct({
    kind: Schema.Literal("work-root"),
    mode: Schema.Literal(THREAD_ROUTE.folder),
    receiptId: AgentRunWorkspaceReceiptId,
  }),
  Schema.Struct({
    kind: Schema.Literal("code-worktree"),
    mode: Schema.Literal(THREAD_ROUTE.checkout),
    worktreeReceiptId: WorktreeReceiptId,
  }),
]);
export type AgentRunCreationWorkspace = typeof AgentRunCreationWorkspace.Type;

/**
 * Renderer-facing handle for a prepared child workspace. Paths and
 * client-claimed verification are forbidden here; the server resolves them
 * at confirmation and admission.
 */
export const AgentRunWorkspaceHandle = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("chat-virtual"),
    mode: Schema.Literal(THREAD_ROUTE.text),
    receiptId: AgentRunWorkspaceReceiptId,
  }),
  Schema.Struct({
    kind: Schema.Literal("work-root"),
    mode: Schema.Literal(THREAD_ROUTE.folder),
    receiptId: AgentRunWorkspaceReceiptId,
    projectId: ProjectId,
    bindingRevisionId: BindingRevisionId,
  }),
  Schema.Struct({
    kind: Schema.Literal("code-worktree"),
    mode: Schema.Literal(THREAD_ROUTE.checkout),
    worktreeReceiptId: WorktreeReceiptId,
    confirmation: Schema.Literals(["prepared", "confirmed"]),
  }),
]);
export type AgentRunWorkspaceHandle = typeof AgentRunWorkspaceHandle.Type;

export const AgentRunWorkspaceRefused = Schema.Struct({
  status: Schema.Literal("refused"),
  reason: AgentRunWorkspaceRefusalReason,
});
export type AgentRunWorkspaceRefused = typeof AgentRunWorkspaceRefused.Type;

export const AgentRunWorkspacePreparationResult = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("prepared"),
    workspace: AgentRunWorkspaceHandle,
  }),
  AgentRunWorkspaceRefused,
]);
export type AgentRunWorkspacePreparationResult = typeof AgentRunWorkspacePreparationResult.Type;

export const AgentRunWorkspaceConfirmationResult = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("confirmed"),
    workspace: AgentRunWorkspaceHandle,
  }),
  AgentRunWorkspaceRefused,
]);
export type AgentRunWorkspaceConfirmationResult = typeof AgentRunWorkspaceConfirmationResult.Type;

/**
 * Client-supplied facts for proposing a bounded child run. The server never
 * trusts `creationPosture`, capacity, authority ceilings, or routing-receipt
 * fields from a client: it re-resolves the effective posture from
 * `AgentRunPolicySettings`, derives the mode authority ceiling and live parent
 * grant itself, verifies Code worktree receipts server-side, and builds the
 * immutable `AgentRunRoutingReceipt` from these explicit, bounded facts rather
 * than accepting one pre-built by the caller.
 */
export const AgentRunCreationRequest = Schema.Struct({
  requestId: AgentRunRequestId,
  parentThreadId: AgentRunParentThreadId,
  parentRunId: Schema.optional(AgentRunId),
  dependsOn: Schema.optional(AgentRunDependencies),
  compareGroup: Schema.optional(AgentRunCompareGroup),
  role: AgentRunRole,
  task: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(8192)),
  mode: ThreadRoute,
  providerInstanceId: ProviderInstanceId,
  modelId: ProviderModelId,
  reasoning: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128))),
  modelOptionValues: Schema.optional(ProviderModelOptionValues),
  requestedAuthority: AgentRunAuthority,
  workspace: AgentRunCreationWorkspace,
  /**
   * Optional one-off multi-model pool selection for this child. The
   * server resolves exactly one immutable route from it before admission;
   * the request's provider/model above is the pool's requested candidate.
   */
  pool: Schema.optional(MultiModelPool),
  /**
   * Admit this child with the parent thread's own recent conversation.
   *
   * A child created from a thread usually continues that thread's question,
   * and without this it is admitted with nothing but its task. The client
   * asks; it never supplies the content. The server reads the parent thread it
   * already authorized for this creation, bounds the selection, and stores it
   * against that thread under the admission's snapshot id, so a child can never
   * be handed context its parent could not read, deleting the thread destroys
   * the selection taken from it, and a host that cannot resolve the selection
   * refuses the creation instead of admitting an empty one.
   */
  includeParentContext: Schema.optional(Schema.Boolean),
  contextInputPolicy: Schema.optional(ConversationInputPolicy),
}).check(
  Schema.makeFilter((request) => {
    if (request.mode === THREAD_ROUTE.text) {
      return (
        request.workspace.kind === "chat-virtual" && request.workspace.mode === THREAD_ROUTE.text
      );
    }
    if (request.mode === THREAD_ROUTE.folder) {
      return (
        request.workspace.kind === "work-root" && request.workspace.mode === THREAD_ROUTE.folder
      );
    }
    return (
      request.workspace.kind === "code-worktree" && request.workspace.mode === THREAD_ROUTE.checkout
    );
  }),
);
export type AgentRunCreationRequest = typeof AgentRunCreationRequest.Type;

/**
 * Renderer-facing child creation intent. The client names a parent thread,
 * a mode-valid role, and a bounded task. The server derives mode, Project,
 * provider, model, reasoning, workspace, and maximum authority — those facts
 * are never taken from this body.
 */
export const AgentRunControlRequest = Schema.Struct({
  requestId: AgentRunRequestId,
  parentThreadId: AgentRunParentThreadId,
  parentRunId: Schema.optional(AgentRunId),
  role: AgentRunRole,
  task: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(8192)),
  includeParentContext: Schema.optional(Schema.Boolean),
  contextInputPolicy: Schema.optional(ConversationInputPolicy),
  /** Sibling runs this one waits for; see `AgentRun.dependsOn`. */
  dependsOn: Schema.optional(AgentRunDependencies),
  /** Sibling runs sharing this label are shown side by side; see `AgentRun.compareGroup`. */
  compareGroup: Schema.optional(AgentRunCompareGroup),
  /**
   * Optional one-off multi-model pool. The server still resolves the route;
   * the primary candidate is the parent thread's provider/model, never a
   * renderer-supplied identity.
   */
  pool: Schema.optional(MultiModelPool),
});
export type AgentRunControlRequest = typeof AgentRunControlRequest.Type;

export const AgentRunControlResolvedFacts = Schema.Struct({
  mode: ThreadRoute,
  projectId: Schema.optional(ProjectId),
  allowedRoles: Schema.Array(AgentRunRole),
  providerInstanceId: ProviderInstanceId,
  modelId: ProviderModelId,
  reasoning: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128))),
  modelOptionValues: Schema.optional(ProviderModelOptionValues),
  workspaceKind: Schema.Literals(["chat-virtual", "work-root", "code-worktree"]),
  authority: AgentRunAuthority,
  executionKind: AgentRunExecutionKind,
  attemptedExecutionKind: AgentRunExecutionKind,
  nativeFallbackReason: Schema.optional(
    Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(1024)),
  ),
  capabilityDegradations: Schema.Array(
    Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(1024)),
  ),
  creationPosture: AgentRunCreationPosture,
});
export type AgentRunControlResolvedFacts = typeof AgentRunControlResolvedFacts.Type;

export const AgentRunSteerRequest = Schema.Struct({
  runId: AgentRunId,
  expectedVersion: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  message: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(8192)),
});
export type AgentRunSteerRequest = typeof AgentRunSteerRequest.Type;

export const AgentRunRetryRequest = Schema.Struct({
  runId: AgentRunId,
  expectedVersion: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
});
export type AgentRunRetryRequest = typeof AgentRunRetryRequest.Type;

export const AgentRunResumeRequest = Schema.Struct({
  runId: AgentRunId,
  message: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(4096))),
  expectedVersion: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
});
export type AgentRunResumeRequest = typeof AgentRunResumeRequest.Type;

export const decodeAgentRunCreationRequest = Schema.decodeUnknownSync(
  AgentRunCreationRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeAgentRunControlRequest = Schema.decodeUnknownSync(
  AgentRunControlRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeAgentRunSteerRequest = Schema.decodeUnknownSync(
  AgentRunSteerRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeAgentRunRetryRequest = Schema.decodeUnknownSync(
  AgentRunRetryRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeAgentRunResumeRequest = Schema.decodeUnknownSync(
  AgentRunResumeRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeAgentRunWorkspaceHandle = Schema.decodeUnknownSync(
  AgentRunWorkspaceHandle,
  STRICT_DECODE_OPTIONS,
);
