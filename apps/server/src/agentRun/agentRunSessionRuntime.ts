import { THREAD_WORKSPACE, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  acquireGithubLaunch,
  githubLaunchFailure,
  type PrepareGithubLaunch,
} from "../github/projectGithubLaunch";
import { DEFAULT_PROVIDER_OWN_CHANNELS } from "../providers/providerOwnChannels";
import {
  activeSandboxPolicy,
  beginSandboxTurn,
  outsideSandboxToolCall,
} from "../process/sandboxRuntimePolicy";
import { conversationInputReceiptBlock } from "../attachments/conversationInputs";
import type { ConversationInputManifest } from "@octant/contracts/conversation-inputs";
import type { ProviderAttachmentInput } from "@octant/contracts";
import { isAbsolute, relative } from "node:path";
import { createHash } from "node:crypto";
import { boundedToolResultJson } from "../providers/toolResultJson";
import type { AgentRunReviewCapture, AgentRunReviewCaptureLease } from "./agentRunReviewCapture";
import type { AppManagedToolSet } from "../providers/appManagedToolSet";
import { recordedToolSet, type TurnToolEffects } from "../toolEffects/toolEffectLedger";
import {
  decodeCapacityReservationId,
  decodeContextSubjectRef,
  decodeProviderSessionId,
  decodeProviderResumeCursor,
  decodeUtcTimestamp,
  MAX_AGENT_RUN_CONVERSATION_TOOL_SUMMARY_CHARACTERS,
  type AgentRun,
  type AgentRunConversationTool,
  type AgentRunWorkingTime,
  type AgentRunAuthority,
  type AgentRunResultEvidence,
  type AgentRunContextSnapshotId,
  type AgentRunId,
  type CapacityReservationId,
  type ContextSubjectRef,
  type ProviderContextBlock,
  type ProviderFailure,
  type ProviderInstanceId,
  type ProviderModelId,
  type ProviderModelOptionValues,
  type ProviderRuntimeEvent,
  type ProviderResumeCursor,
  type ProviderServiceLimits,
  type ProviderSessionId,
  type TurnUsage,
  type UtcTimestamp,
  type ProviderApprovalCall,
} from "@octant/contracts";
import {
  accumulateTurnUsage,
  defaultAgentRunAuthorityCeilingForMode,
  isNativeHarnessDriverKind,
} from "@octant/domain";
import {
  AgentRunPolicyRejected,
  clampAgentRunAuthority,
  effectiveAgentRunExecutionTarget,
} from "@octant/domain/agent-run-policy";
import { LEAD_STEER_PREFIX, MAX_STEER_DELIVERED_LENGTH } from "./agentRunDelegation";
import type {
  ProviderConnection,
  ProviderOwnChannels,
  ProviderDriver,
  ProviderRuntimeScratch,
} from "@octant/provider-sdk/driver";
import { Cause, Deferred, Effect, Exit, Fiber, Option, Scope, Stream } from "effect";
import {
  capacityWaitSentence,
  ProviderCapacitySchedulerRejected,
  type ProviderCapacityScheduler,
  type SchedulerCapacityEnforcement,
} from "../context/providerCapacityScheduler";
import {
  NO_RUNTIME_OUTSIDE_CONTENT_MARKS,
  RUNTIME_OUTSIDE_CONTENT_REFUSAL,
  type RuntimeOutsideContentMarking,
} from "../context/runtimeOutsideContentMark";
import type { ReadRepositoryInstructions } from "../harness/repositoryInstructionFiles";
import { appToolHostLines } from "../providers/appToolHostLines";
import { subscribeThenSend } from "../providers/providerEventDelivery";
import { usageFromRuntimeEvent } from "../providers/providerContextFacts";
import type { AgentRunSessionRecord, AgentRunSessionStatePort } from "./agentRunSessionStore";
import { AGENT_RUN_AGGREGATE_TYPE } from "./agentRunEventStore";
import { decodeSpendCeilingReservationId, type SpendCeilingService } from "../spendCeilingService";
import {
  AgentRunSessionError,
  type AgentRunSessionOutcome,
  type AgentRunSessionPort,
} from "./agentRunSessionPort";

/**
 * The default time one managed child turn may work, from acquiring the provider to
 * its terminal event.
 *
 * A child doing real work reads, edits, and runs checks for many minutes, and a
 * live Code child was cut off at the previous two-minute bound while still
 * calling tools. The bound still has to exist: a provider that wedges holds its
 * capacity reservation until it fires, and nothing else ends a silent turn.
 * Two hours is the default because children given a real implementation or
 * review task were cut off at the earlier thirty minutes while still working;
 * a stuck child still frees its slot within one working session. A person may
 * choose another bound, or none for a thread at Full access, in which case
 * only a cancel, the provider, or a host restart ends a silent turn.
 *
 * Time spent waiting for a person's approval or answer does not count: a child
 * cut off while its approval card sat unanswered loses its work through no
 * fault of its own, and the person, not the provider, is the one holding it.
 * There is no separate wall-time bound; a waiting child keeps its slot until
 * the person answers, someone cancels it, or the host restarts.
 */
export const MANAGED_AGENT_RUN_TURN_DEADLINE_MS = 120 * 60_000;
/**
 * How long teardown may wait for the provider to confirm it ended the session.
 *
 * Teardown is two local control-channel calls, not a turn, so it is bounded far
 * below the runtime deadline: a cancellation must stay responsive, and a
 * provider that has not answered in this long is not about to.
 */
const DEFAULT_SHUTDOWN_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_CHARACTERS = 65_536;
const MAX_REASON_CHARACTERS = 1_024;
const DEFAULT_CAPACITY_ENFORCEMENT: SchedulerCapacityEnforcement = {
  kind: "observable-api",
  maxObservableConcurrency: 2,
};
const AVERAGE_CHARACTERS_PER_TOKEN = 4;

/**
 * Resolves the immutable context selection a child was admitted with.
 *
 * The snapshot id is recorded on the routing receipt at creation time, so
 * execution reads the selection back rather than re-deriving it from the live
 * parent thread. A snapshot that cannot be resolved fails the start closed:
 * silently sending a child with less context than it was approved for would
 * change what the user consented to.
 */
export interface AgentRunContextSnapshotPort {
  readonly inputs?: (input: {
    readonly runId: AgentRunId;
    readonly contextSnapshotId: AgentRunContextSnapshotId;
  }) => ConversationInputManifest | undefined;
  readonly resolve: (input: {
    readonly runId: AgentRunId;
    readonly contextSnapshotId: AgentRunContextSnapshotId;
  }) => ReadonlyArray<ProviderContextBlock> | undefined;
}

/**
 * Resolves the recorded context snapshot from the run's own journaled
 * admission and the store that holds the blocks it admitted.
 *
 * The snapshot id and the block count live on the routing receipt inside the
 * `agent.run-requested@1` payload, so the projection behind `getById` is
 * rebuilt by journal replay. The blocks are the parent thread's conversation
 * and must stay purgeable, so they live in the AgentRun content store keyed by
 * that same snapshot id and run — the record execution reads is the one the
 * admission named, so the id is still verified against the very record that
 * holds the blocks. A child admitted with no parent context records none, and
 * runs with none.
 *
 * Resolution fails closed to undefined — reported as `context-unavailable` —
 * for an unknown run, a snapshot id the run never recorded, or an admission
 * whose blocks are gone because the parent thread was permanently deleted.
 * Running such a child on an empty selection would give it less context than
 * the user approved.
 */
export function createRecordedAgentRunContextSnapshotPort(options: {
  readonly getById: (runId: AgentRunId) => AgentRun | undefined;
  readonly readAdmittedInputs?: (input: {
    readonly runId: AgentRunId;
    readonly contextSnapshotId: AgentRunContextSnapshotId;
  }) => ConversationInputManifest | undefined;
  readonly readAdmittedContext: (input: {
    readonly runId: AgentRunId;
    readonly contextSnapshotId: AgentRunContextSnapshotId;
  }) => ReadonlyArray<ProviderContextBlock> | undefined;
  /** The reply a completed run left; absent when it was never recorded or was purged. */
  readonly readResultText?: (runId: AgentRunId) => string | undefined;
}): AgentRunContextSnapshotPort {
  const inputs: NonNullable<AgentRunContextSnapshotPort["inputs"]> = ({
    runId,
    contextSnapshotId,
  }) => {
    const run = options.getById(runId);
    if (
      run === undefined ||
      String(run.routingReceipt.contextSnapshotId) !== String(contextSnapshotId) ||
      run.routingReceipt.admittedInputCount === undefined
    )
      return undefined;
    const manifest = options.readAdmittedInputs?.({ runId, contextSnapshotId });
    if (
      manifest?.purpose !== "child-delegation" ||
      manifest.items.length + (manifest.omittedUnlistedInputs ?? 0) !==
        run.routingReceipt.admittedInputCount ||
      ((manifest.omittedUnlistedInputs !== undefined ||
        manifest.sourceMetadataUnavailable === true) &&
        run.routingReceipt.contextInputPolicy !== "text-only") ||
      manifest.items.some(
        (item) =>
          item.status !==
          ((run.routingReceipt.contextInputPolicy ?? "preserve") === "text-only"
            ? "omitted"
            : "included"),
      )
    )
      return undefined;
    return manifest;
  };
  return {
    inputs,
    resolve: ({ runId, contextSnapshotId }) => {
      const run = options.getById(runId);
      if (run === undefined) return undefined;
      if (String(run.routingReceipt.contextSnapshotId) !== String(contextSnapshotId)) {
        return undefined;
      }
      const admitted =
        run.routingReceipt.admittedContextBlocks === undefined
          ? []
          : options.readAdmittedContext({ runId: run.id, contextSnapshotId });
      if (
        admitted === undefined ||
        (run.routingReceipt.admittedInputCount !== undefined &&
          inputs({ runId, contextSnapshotId }) === undefined)
      )
        return undefined;
      const dependencies = dependencyResultBlocks(run, options);
      return dependencies === undefined ? undefined : [...admitted, ...dependencies];
    },
  };
}

/**
 * What a run's dependencies produced, one block each, so a run started by its
 * graph works from its predecessors' replies. A dependency whose reply is gone
 * fails the resolution closed: the run would otherwise start without the very
 * input it was told to wait for.
 */
function dependencyResultBlocks(
  run: AgentRun,
  options: {
    readonly getById: (runId: AgentRunId) => AgentRun | undefined;
    readonly readResultText?: (runId: AgentRunId) => string | undefined;
  },
): ReadonlyArray<ProviderContextBlock> | undefined {
  const blocks: ProviderContextBlock[] = [];
  for (const dependencyId of run.dependsOn ?? []) {
    const dependency = options.getById(dependencyId);
    const text = options.readResultText?.(dependencyId);
    if (dependency === undefined || text === undefined) return undefined;
    blocks.push({
      kind: "work-item",
      text: [
        `Result of ${dependency.role} run ${String(dependency.id)}, which this task waited for.`,
        `Its task: ${dependency.task.slice(0, 600)}`,
        "Its reply:",
        text,
      ].join("\n"),
    });
  }
  return blocks;
}

/**
 * How a child's approval was answered. A plain `true`, a person's or an
 * automatic reviewer's, covers the one action asked about. `for-session` is
 * the person's own choice to have the child's runtime keep it.
 * `only-for-session` means nobody was asked: the runtime offers no one-call
 * allow, and answers here cover one action at a time.
 */
export type AgentRunApprovalAnswer = boolean | "for-session" | "only-for-session";

/** On the call in the child's thread, when its ask was denied without a card, with the way out. */
const ONLY_FOR_SESSION_DENIED =
  "Denied: this agent can only be allowed for its whole session. To be asked, have Strict off and How long approvals last at Up to the whole session.";

export interface AgentRunSessionInteractions {
  /**
   * The host checks current child authority and asks the person; this port
   * never grants it.
   */
  readonly approve?: (input: {
    readonly run: AgentRun;
    readonly event: Extract<ProviderRuntimeEvent, { readonly kind: "approval-request" }>;
    /** The pending call, from the child's connection, for an automatic reviewer. */
    readonly call?: ProviderApprovalCall | undefined;
    /** Whether the child's own session runs under Strict, where no answer is kept. */
    readonly strict: boolean;
    readonly signal: AbortSignal;
  }) => Promise<AgentRunApprovalAnswer>;
  readonly askUser?: (input: {
    readonly run: AgentRun;
    readonly event: Extract<ProviderRuntimeEvent, { readonly kind: "user-input-request" }>;
    readonly signal: AbortSignal;
  }) => Promise<string | undefined>;
  /**
   * Whether the person lets a child outside Strict keep an answer for its
   * session, read when its session starts or resumes. Absent, the driver
   * follows the host's setting.
   */
  readonly keepsAnswers?: (run: AgentRun) => boolean;
}

export interface AgentRunSessionRuntimeOptions {
  readonly githubLaunch?: (run: AgentRun) => PrepareGithubLaunch;
  readonly githubProviderChannels?: (
    kind: ProviderDriver["kind"],
  ) => ProviderOwnChannels | undefined;
  /**
   * Strict for the child's session, resolved from its parent thread: a helper
   * of a thread outside Strict runs as that thread's own provider does, and a
   * helper of a Strict thread keeps every Strict protection. Absent, or
   * unreadable, the session is Strict.
   */
  readonly strict?: (run: AgentRun) => boolean;
  /**
   * Whether the child's provider may ask it a question that wants a secret:
   * only when its parent thread is outside Strict, read the way every other
   * child policy reads its parent's Strict. Its answer reaches the child in
   * memory and is kept nowhere. Absent, or unreadable, such a question is
   * refused.
   */
  readonly asksSecretQuestions?: (run: AgentRun) => boolean;
  readonly reviewCapture?: AgentRunReviewCapture;
  readonly canCaptureReview?: (run: AgentRun) => boolean;
  readonly interactions?: AgentRunSessionInteractions;
  readonly sessionStore?: AgentRunSessionStatePort;
  /** Live host ownership, independent of HEAD so a child can resume after committing. */
  readonly verifyCodeWorkspace?: (input: {
    readonly run: AgentRun;
    readonly signal: AbortSignal;
  }) => Promise<
    | { readonly status: "verified"; readonly identity: string }
    | { readonly status: "refused"; readonly reason: string }
  >;
  /** Current observed capability; absent is unsupported, never an optimistic probe. */
  readonly supportsResume?: (providerInstanceId: ProviderInstanceId) => boolean;
  /** Maps the admitted reasoning choice to the current model's declared option key. */
  readonly resolveModelOptionValues?: (run: AgentRun) => ProviderModelOptionValues | undefined;
  /**
   * Whether the Project the run recorded still allows its execution target.
   * Read when the child starts or resumes, not only at admission, because a
   * queued or saved child can outlive a policy change that drops its provider.
   */
  readonly isTargetAllowedByProjectPolicy?: (input: {
    readonly run: AgentRun;
    readonly providerInstanceId: ProviderInstanceId;
    readonly modelId: ProviderModelId;
  }) => boolean;
  /**
   * Why a provider runs no helper, as its profile declares for its personal
   * sign-in; read when the child starts or resumes, so a child admitted before
   * its provider declared it, or on a later retry, still never runs there.
   */
  readonly helperRunRefusal?: (providerInstanceId: ProviderInstanceId) => string | undefined;
  /**
   * Why a helper that recorded a reviewer cannot run now, because that
   * reviewer would not answer its prompts. Read in the resume preflight, so a
   * resume the host makes on its own (after a restart or a usage limit) is
   * refused before anything is journaled, as a person's Resume is.
   */
  readonly reviewerRefusal?: (run: AgentRun) => string | undefined;
  /** Resolves the configured driver for a provider instance, or undefined. */
  readonly resolveDriver: (
    providerInstanceId: ProviderInstanceId,
    run: AgentRun,
  ) => ProviderDriver | undefined;
  readonly capacityScheduler: ProviderCapacityScheduler;
  readonly spendCeiling?: {
    readonly admit: SpendCeilingService["admit"];
    readonly settle: SpendCeilingService["settle"];
    readonly abandon: SpendCeilingService["abandon"];
  };
  /**
   * Records one child turn in the usage ledger under the run's own subject.
   * Called once for every turn that reached the provider, however it ended;
   * `usage` is absent when the provider reported none.
   */
  readonly recordUsage?: (input: {
    readonly run: AgentRun;
    readonly providerInstanceId: ProviderInstanceId;
    readonly modelId: ProviderModelId;
    readonly usage?: TurnUsage;
  }) => void;
  readonly context: AgentRunContextSnapshotPort;
  /**
   * The lead thread's person-memory block, or `undefined` when the lead does
   * not take part or has nothing to say. Sent once on a fresh start and never
   * duplicated on a continuation that already holds it. `ownerWindowId` carries
   * the caller's verified scope during retry/resume before the execution map is
   * rebound.
   */
  readonly personMemoryBlock?: (run: AgentRun, ownerWindowId?: string) => string | undefined;
  /**
   * The instruction files of the repository a child on Octant Harness works
   * in, read for every turn it takes. Every other runtime reads them itself.
   */
  readonly repositoryInstructions?: ReadRepositoryInstructions;
  readonly inputsCurrent?: (manifest: ConversationInputManifest) => boolean;
  readonly prepareInputs?: (input: {
    readonly run: AgentRun;
    readonly manifest: ConversationInputManifest;
    readonly signal: AbortSignal;
  }) => Promise<ReadonlyArray<ProviderAttachmentInput> | undefined>;
  readonly uuid: () => string;
  /** Filesystem root for Chat children, which own no workspace of their own. */
  readonly scratchRoot?: (run: AgentRun) => string | undefined;
  /** Where the child's runtime keeps its own scratch: its parent thread's folder. */
  readonly runtimeScratch?: (run: AgentRun) => Promise<ProviderRuntimeScratch | undefined>;
  /**
   * Observed provider service limits. Supplied when this host has fresher facts
   * than the scheduler already holds; without either, capacity reservation
   * fails closed rather than guessing a provider's limits.
   */
  readonly serviceLimits?: (input: {
    readonly providerInstanceId: ProviderInstanceId;
    readonly modelId: ProviderModelId;
  }) => ProviderServiceLimits | undefined;
  readonly capacityEnforcement?: SchedulerCapacityEnforcement;
  readonly timeoutMs?: number;
  /**
   * Person-owned settings, read for each new attempt; agents cannot supply
   * this value. `none` runs the attempt with no working-time limit.
   */
  readonly workingTimeLimitMs?: (run: AgentRun) => number | "none";
  /** Bound on one teardown attempt; see {@link DEFAULT_SHUTDOWN_TIMEOUT_MS}. */
  readonly shutdownTimeoutMs?: number;
  /** Publishes ephemeral managed-child transcript facts to the host read model. */
  /**
   * Called once the child's workspace is verified and its provider session is
   * about to start, so the durable lifecycle can say Running instead of leaving
   * a child that is calling tools in Starting.
   */
  readonly onSessionRunning?: (input: { readonly runId: AgentRunId }) => void;
  readonly onSessionStarted?: (input: {
    readonly runId: AgentRunId;
    readonly resumed: boolean;
    readonly workingTimeLimitMs: number | "none";
  }) => void;
  /** Input attribution for the bounded display history; it never exposes private cursors. */
  readonly onUserMessage?: (input: {
    readonly runId: AgentRunId;
    readonly kind: "task" | "follow-up" | "resume" | "steering" | "lead-steering" | "answer";
    readonly text: string;
    readonly occurredAt: UtcTimestamp;
  }) => void;
  readonly onChildActivity?: (input: {
    readonly run: AgentRun;
    readonly event: Extract<ProviderRuntimeEvent, { kind: "child-agent-activity" }>;
  }) => void;
  /**
   * Records that the child's runtime ran its own web search, page fetch, or
   * hosted tool. A child's mark is kept under its run id, where its harness
   * tools read it. Without it such a call stops the child's turn.
   */
  readonly outsideContentMarks?: RuntimeOutsideContentMarking;
  readonly onTextDelta?: (input: {
    readonly runId: AgentRunId;
    readonly text: string;
    readonly occurredAt: UtcTimestamp;
  }) => void;
  /** Each tool step the child takes, for its conversation. A failing observer never stops the child. */
  readonly onToolActivity?: (input: {
    readonly run: AgentRun;
    readonly tool: AgentRunConversationTool;
    readonly occurredAt: UtcTimestamp;
  }) => void;
  /**
   * The app-managed tools a managed child may offer its provider, composed
   * from the run's own clamped authority. Absent means the child gets none
   * and every tool request is declined.
   * Preflight also calls the factory, so resource acquisition must be lazy.
   * The actual session's set is closed on completion, failure or cancellation.
   */
  readonly appManagedTools?: (input: {
    readonly run: AgentRun;
    readonly authority: AgentRunAuthority;
    readonly projectRoot: string;
    readonly ownerWindowId?: string;
  }) => AppManagedToolSet | undefined;
  /**
   * The run's record of tool calls about to take effect
   * (toolEffects/toolEffectLedger.ts), asked for once as the run starts
   * executing. A child runs its tools outside its parent's turn, so without
   * it a restart could not tell that it cut a child off inside a call.
   */
  readonly toolEffects?: (run: AgentRun) => TurnToolEffects;
  /**
   * Whether this child's provider transport can carry app-managed tools at
   * the level the child's session runs at: a runtime that cannot prove tool
   * exclusivity carries them at Full access and nowhere below it.
   * When tools are offered and the transport is not supported, start fails
   * closed instead of dropping them. `unavailable` means the host has no
   * reading of the provider now: a fresh start waits while it is read again.
   */
  readonly appManagedToolTransport?: (input: {
    readonly providerInstanceId: ProviderInstanceId;
    readonly modelId: ProviderModelId;
    readonly executionPolicy: AgentRunAuthority["executionPolicy"];
  }) => "supported" | "unsupported" | "unavailable";
  readonly onSessionSettled?: (input: {
    readonly runId: AgentRunId;
    readonly outcome: AgentRunSessionOutcome;
  }) => void;
  readonly reconcile?: () => Promise<void>;
}

/**
 * A provider shutdown this runtime could not confirm.
 *
 * `stop` is the call that ends the provider session, so a rejected `stop`
 * leaves execution possibly live and its cancellation unproven. A rejected
 * `interrupt` whose `stop` succeeded is not recorded here: the session it was
 * generating in no longer exists, so that shutdown genuinely terminated the
 * provider.
 */
interface UnconfirmedShutdown {
  readonly failure: ProviderFailure;
  /** Re-attempts the shutdown, clearing this record only once it succeeds. */
  readonly retry: () => Promise<void>;
}

/** Shutdown state shared between a managed session and the port that stops it. */
interface SessionShutdown {
  unconfirmed: UnconfirmedShutdown | undefined;
}

interface LiveSession {
  readonly controller: AbortController;
  steer:
    | ((message: string, source?: "person" | "lead") => Promise<"steered" | "unsupported">)
    | undefined;
  /** Resolves once the managed session ended, whether or not it settled. */
  readonly finished: Promise<void>;
  readonly shutdown: SessionShutdown;
  /** Publishes an outcome withheld while the shutdown stayed unconfirmed. */
  readonly publish: () => void;
}

/**
 * Executes an Octant-managed child as an in-process provider session driven
 * through the ordinary provider registry and drivers.
 *
 * The approved design defines a managed child as "an independent Octant-managed
 * provider session", and requires that core child semantics never depend on a
 * provider's native subagent facility. Running the child here — same drivers,
 * same capacity scheduler, same normalized events — is what keeps that promise
 * without inventing a second launch path or a second authority path.
 *
 * Durable execution prerequisites fail synchronously with AgentRunSessionError.
 * Live Code workspace ownership is checked asynchronously under the runtime
 * deadline, before acquiring the provider or publishing a new conversation.
 */
export function createAgentRunSessionRuntime(
  options: AgentRunSessionRuntimeOptions,
): AgentRunSessionPort {
  const sessions = new Map<AgentRunId, LiveSession>();
  const timeoutMs = options.timeoutMs ?? MANAGED_AGENT_RUN_TURN_DEADLINE_MS;
  const shutdownTimeoutMs = options.shutdownTimeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS;

  const modelOptionsFor = (run: AgentRun): ProviderModelOptionValues | undefined => {
    const reasoning = run.routingReceipt.rawReasoning;
    const stored = run.routingReceipt.modelOptionValues;
    const hasStored = stored !== undefined && Object.keys(stored).length > 0;
    if (reasoning === undefined && !hasStored) return undefined;
    const values = options.resolveModelOptionValues?.(run);
    if (
      reasoning !== undefined &&
      (values === undefined || !Object.values(values).includes(reasoning))
    ) {
      throw new AgentRunSessionError(
        "provider-unavailable",
        "This agent's selected reasoning is no longer supported by its current model.",
      );
    }
    if (hasStored && values === undefined) {
      throw new AgentRunSessionError(
        "provider-unavailable",
        "This agent's selected model options are no longer supported by its current model.",
      );
    }
    return values;
  };

  const refuseDisallowedTarget = (
    run: AgentRun,
    target: ReturnType<typeof effectiveAgentRunExecutionTarget>,
  ) => {
    if (
      options.isTargetAllowedByProjectPolicy?.({
        run,
        providerInstanceId: target.providerInstanceId,
        modelId: target.modelId,
      }) === false
    )
      throw new AgentRunSessionError(
        "provider-unavailable",
        "The Project's provider policy does not allow this agent's provider or model. Start a new agent on an allowed provider.",
      );
    const refusal = options.helperRunRefusal?.(target.providerInstanceId);
    if (refusal !== undefined) throw new AgentRunSessionError("provider-unavailable", refusal);
    const unreviewed = options.reviewerRefusal?.(run);
    if (unreviewed !== undefined)
      throw new AgentRunSessionError("provider-unavailable", unreviewed);
  };

  const savedConversation = (run: AgentRun): AgentRunSessionRecord => {
    const previous = options.sessionStore?.read(run);
    if (previous === undefined || previous.resumeCursor === undefined) {
      throw new AgentRunSessionError(
        "resume-unavailable",
        run.lifecycleStatus === "waiting"
          ? "This agent has no saved session to resume, so it keeps waiting."
          : run.lifecycleStatus === "completed"
            ? "This agent has no saved conversation it can continue. Start a new agent from its thread."
            : "This agent has no saved conversation it can continue. Use Retry to start a fresh session.",
      );
    }
    const target = effectiveAgentRunExecutionTarget(run.routingReceipt);
    refuseDisallowedTarget(run, target);
    const driver = options.resolveDriver(target.providerInstanceId, run);
    clampAgentRunSessionAuthority(run);
    const projectRoot = resolveProjectRoot(run, options.scratchRoot);
    if (
      sessions.has(run.id) ||
      run.lifecycleStatus === "cancelled" ||
      driver === undefined ||
      options.supportsResume?.(target.providerInstanceId) !== true ||
      previous.binding !== childSessionBinding(run, driver, projectRoot) ||
      (run.workspaceReceipt.kind === THREAD_WORKSPACE.checkout &&
        previous.workspaceIdentity === undefined) ||
      !validResumeCursor(previous.resumeCursor, {
        driver,
        run,
        projectRoot,
        sessionId: previous.sessionId,
      }) ||
      options.context.resolve({
        runId: run.id,
        contextSnapshotId: run.routingReceipt.contextSnapshotId,
      }) === undefined
    ) {
      throw new AgentRunSessionError(
        "resume-unavailable",
        run.lifecycleStatus === "completed"
          ? "This agent has no saved conversation it can continue. Start a new agent from its thread."
          : "This agent has no saved conversation it can continue. Use Retry to start a fresh session.",
      );
    }
    modelOptionsFor(run);
    if (
      run.lifecycleStatus !== "completed" &&
      previous.pendingContinuation?.generation === (run.generation ?? 1) &&
      previous.pendingContinuation.state === "delivery-unknown"
    )
      throw new AgentRunSessionError(
        "resume-unavailable",
        "The saved follow-up may already have reached the provider. Review this agent's conversation before starting a new one; it will not be silently resent.",
      );
    return previous;
  };

  // A session of the same provider that died takes the host's reading of the
  // provider with it. Not knowing is no refusal: the provider is read again, and
  // the agent waits meanwhile and starts by itself, never without its tools.
  const providerChecks = new Set<string>();
  const recheckProvider = (providerInstanceId: ProviderInstanceId, driver: ProviderDriver) => {
    const key = String(providerInstanceId);
    if (providerChecks.has(key)) return;
    providerChecks.add(key);
    void Effect.runPromise(Effect.scoped(driver.probe({ instanceId: providerInstanceId })))
      .catch(() => undefined)
      .finally(() => providerChecks.delete(key));
  };

  const prepareSession = (
    run: AgentRun,
    continuation?: { readonly message?: string },
    ownerWindowId?: string,
  ) => {
    if (sessions.has(run.id))
      throw new AgentRunSessionError(
        "provider-unavailable",
        "This agent already has a live session.",
      );
    // Authority is re-derived from the persisted run, never inherited from
    // the parent thread at execution time: the parent's live grant may have
    // widened since admission, and a child must never gain from that.
    const authority = clampAgentRunSessionAuthority(run);
    const target = effectiveAgentRunExecutionTarget(run.routingReceipt);
    refuseDisallowedTarget(run, target);
    const driver = options.resolveDriver(target.providerInstanceId, run);
    if (driver === undefined) {
      throw new AgentRunSessionError(
        "provider-unavailable",
        `Provider instance ${String(target.providerInstanceId)} is not configured on this host.`,
      );
    }
    const projectRoot = resolveProjectRoot(run, options.scratchRoot);
    const resolvedContext = options.context.resolve({
      runId: run.id,
      contextSnapshotId: run.routingReceipt.contextSnapshotId,
    });
    if (resolvedContext === undefined) {
      throw new AgentRunSessionError(
        "context-unavailable",
        "The AgentRun context snapshot could not be resolved for execution.",
      );
    }

    const personMemoryText =
      continuation !== undefined || resolvedContext.some((block) => block.kind === "person-memory")
        ? undefined
        : options.personMemoryBlock?.(run, ownerWindowId);
    const source =
      run.workspaceReceipt.kind === THREAD_WORKSPACE.checkout
        ? run.workspaceReceipt.source
        : undefined;
    const context: ReadonlyArray<ProviderContextBlock> = [
      ...(personMemoryText === undefined
        ? []
        : [{ kind: "person-memory" as const, text: personMemoryText }]),
      ...resolvedContext,
      ...(source === undefined
        ? []
        : [
            {
              kind: "instructions" as const,
              text: `Workspace source: current edits snapshot ${source.id}, committed base ${source.baseRevision}. Its ${source.files.length} changed files were copied into this isolated checkout with staging preserved. Later parent edits are separate.`,
            },
          ]),
    ];

    const appManagedTools = options.appManagedTools?.({
      run,
      authority,
      projectRoot,
      ...(ownerWindowId === undefined ? {} : { ownerWindowId }),
    });
    if (appManagedTools !== undefined && appManagedTools.definitions.length > 0) {
      const transport = options.appManagedToolTransport?.({
        providerInstanceId: target.providerInstanceId,
        modelId: target.modelId,
        executionPolicy: authority.executionPolicy,
      });
      if (transport === "unavailable") {
        recheckProvider(target.providerInstanceId, driver);
        throw new AgentRunSessionError(
          "provider-unavailable",
          "The provider is being checked again before this agent starts.",
          { waitsForCapacity: true },
        );
      }
      if (transport !== undefined && transport !== "supported") {
        throw new AgentRunSessionError(
          "tools-unsupported",
          "This provider cannot carry Octant's tools.",
        );
      }
    }

    const modelOptionValues = modelOptionsFor(run);
    const binding = childSessionBinding(run, driver, projectRoot);
    const previous = continuation === undefined ? undefined : savedConversation(run);
    const pendingInput =
      previous?.pendingContinuation?.generation === (run.generation ?? 1)
        ? previous.pendingContinuation
        : undefined;
    if (
      run.lifecycleStatus !== "completed" &&
      pendingInput !== undefined &&
      continuation?.message !== undefined &&
      continuation.message !== pendingInput.message
    )
      throw new AgentRunSessionError(
        "resume-unavailable",
        "Resume the saved unsent follow-up before replacing its message.",
      );
    const prompt =
      continuation === undefined
        ? run.task
        : (continuation.message ??
          pendingInput?.message ??
          "Continue the existing task from the saved conversation. Check what already completed before repeating work.");
    if (prompt.trim().length === 0 || (continuation !== undefined && prompt.length > 4096)) {
      throw new AgentRunSessionError(
        "resume-unavailable",
        "A follow-up to an agent must contain between 1 and 4096 characters.",
      );
    }

    const subject = decodeContextSubjectRef({
      aggregateType: AGENT_RUN_AGGREGATE_TYPE,
      aggregateId: String(run.id),
    });
    const estimatedTokens = estimateInputTokens(
      continuation === undefined ? run.task : `${run.task}\n${prompt}`,
      context,
    );
    const spendReservationId =
      options.spendCeiling === undefined
        ? undefined
        : decodeSpendCeilingReservationId(options.uuid());
    if (options.spendCeiling !== undefined && spendReservationId !== undefined) {
      const threadType =
        run.workspaceReceipt.kind === THREAD_WORKSPACE.folder
          ? ("thread.folder" as const)
          : run.workspaceReceipt.kind === THREAD_WORKSPACE.checkout
            ? ("thread.checkout" as const)
            : ("thread.text" as const);
      // A Chat child's workspace names no Project, but its route records the
      // parent thread's: without it a Project ceiling never gated a Chat child.
      const projectId =
        run.routingReceipt.projectId ??
        ("projectId" in run.workspaceReceipt ? run.workspaceReceipt.projectId : undefined);
      const spendAdmission = options.spendCeiling.admit({
        reservationId: spendReservationId,
        threadId: String(run.parentThreadId),
        threadType,
        ...(projectId === undefined ? {} : { projectId: String(projectId) }),
        turnUpperBoundTokens: estimatedTokens,
        childSubjectIds: [String(run.id)],
      });
      if (spendAdmission.status === "refused") {
        throw new AgentRunSessionError("spend-ceiling-exhausted", spendAdmission.refusal.message);
      }
    }
    const reservationId = (() => {
      try {
        return reserveCapacity({
          capacityScheduler: options.capacityScheduler,
          ...(options.serviceLimits === undefined ? {} : { serviceLimits: options.serviceLimits }),
          ...(options.capacityEnforcement === undefined
            ? {}
            : { capacityEnforcement: options.capacityEnforcement }),
          uuid: options.uuid,
          subject,
          providerInstanceId: target.providerInstanceId,
          modelId: target.modelId,
          estimatedTokens,
        });
      } catch (error) {
        // Capacity refusal happens before the managed session owns cleanup, and
        // the child never ran, so its admitted turn is dropped and not recorded.
        if (spendReservationId !== undefined) {
          options.spendCeiling?.abandon({ reservationId: spendReservationId });
        }
        throw error;
      }
    })();

    const providerSessionId = previous?.sessionId ?? decodeProviderSessionId(options.uuid());
    const retainedReview =
      run.workspaceReceipt.kind === THREAD_WORKSPACE.checkout
        ? options.sessionStore?.read(run)
        : undefined;
    const record: AgentRunSessionRecord = {
      ...(previous ?? { sessionId: providerSessionId, binding }),
      ...(retainedReview?.reviewBaseline === undefined
        ? retainedReview === undefined
          ? {}
          : {
              reviewBaseline: {
                generation: run.generation ?? 1,
                workspaceIdentity: retainedReview.workspaceIdentity ?? "unavailable",
              },
            }
        : { reviewBaseline: retainedReview.reviewBaseline }),
      ...(continuation !== undefined &&
      run.lifecycleStatus === "completed" &&
      continuation.message !== undefined
        ? {
            pendingContinuation: {
              generation: (run.generation ?? 1) + 1,
              message: continuation.message,
              state: "unsent" as const,
            },
          }
        : {}),
    };
    try {
      if (
        (run.workspaceReceipt.kind !== THREAD_WORKSPACE.checkout || continuation !== undefined) &&
        options.sessionStore !== undefined &&
        !options.sessionStore.write(run, record)
      ) {
        throw new AgentRunSessionError(
          "resume-unavailable",
          "This agent's session could not be saved with its thread.",
        );
      }
    } catch {
      options.capacityScheduler.releaseUnstarted(reservationId);
      if (spendReservationId !== undefined)
        options.spendCeiling?.abandon({ reservationId: spendReservationId });
      throw new AgentRunSessionError(
        "resume-unavailable",
        "This agent's session could not be saved with its thread.",
      );
    }
    let owned = false;
    return {
      authority,
      target,
      driver,
      projectRoot,
      context,
      modelOptionValues,
      previous,
      prompt,
      reservationId,
      spendReservationId,
      providerSessionId,
      record,
      ownerWindowId,
      claim: () => {
        if (owned)
          throw new AgentRunSessionError(
            "resume-unavailable",
            "This agent can no longer continue this way. Resume it again.",
          );
        owned = true;
      },
      release: () => {
        if (owned) return;
        owned = true;
        options.capacityScheduler.releaseUnstarted(reservationId);
        if (spendReservationId !== undefined)
          options.spendCeiling?.abandon({ reservationId: spendReservationId });
      },
    };
  };

  const startSession = (
    run: AgentRun,
    continuation?: { readonly message?: string },
    prepared = prepareSession(run, continuation),
  ) => {
    const {
      authority,
      target,
      driver,
      projectRoot,
      context,
      modelOptionValues,
      previous,
      prompt,
      reservationId,
      spendReservationId,
      providerSessionId,
      ownerWindowId,
    } = prepared;
    let record = prepared.record;
    let reviewCapture: AgentRunReviewCaptureLease | undefined;
    let appManagedTools: AppManagedToolSet | undefined;
    let toolEffects: TurnToolEffects | undefined;
    try {
      if (sessions.has(run.id))
        throw new AgentRunSessionError(
          "provider-unavailable",
          "This agent already has a live session.",
        );
      appManagedTools = options.appManagedTools?.({
        run,
        authority,
        projectRoot,
        ...(ownerWindowId === undefined ? {} : { ownerWindowId }),
      });
      toolEffects = options.toolEffects?.(run);
      options.capacityScheduler.markRunning(reservationId);
      prepared.claim();
    } catch (error) {
      prepared.release();
      throw error;
    }
    const verifyWorkspace = async (signal: AbortSignal): Promise<string | undefined> => {
      if (run.workspaceReceipt.kind !== THREAD_WORKSPACE.checkout) return undefined;
      const refusal =
        "workspace-unavailable: This agent's original workspace could not be verified. Restore it or start a new agent.";
      try {
        const observed = await options.verifyCodeWorkspace?.({ run, signal });
        signal.throwIfAborted();
        if (observed === undefined) return refusal;
        if (observed.status === "refused") return `workspace-unavailable: ${observed.reason}`;
        if (previous !== undefined && previous.workspaceIdentity !== observed.identity)
          return refusal;
        record = { ...record, workspaceIdentity: observed.identity };
        if (options.sessionStore !== undefined && !options.sessionStore.write(run, record))
          return refusal;
        const baseline =
          record.reviewBaseline?.generation === (run.generation ?? 1)
            ? record.reviewBaseline
            : undefined;
        const knowsBeginning =
          baseline === undefined
            ? previous === undefined || record.pendingContinuation?.state === "unsent"
            : baseline.tree !== undefined && baseline.workspaceIdentity === observed.identity;
        // Persist even a missing baseline: a retry cannot relabel its midpoint as
        // the beginning of a generation whose earlier capture was unavailable.
        record = {
          ...record,
          reviewBaseline: {
            generation: run.generation ?? 1,
            workspaceIdentity: observed.identity,
            ...(knowsBeginning && baseline?.tree !== undefined ? { tree: baseline.tree } : {}),
          },
        };
        const baselineWritable = options.sessionStore?.write(run, record) ?? true;
        if (
          knowsBeginning &&
          baselineWritable &&
          authority.filesystem &&
          authority.git &&
          authority.executionPolicy !== "plan" &&
          options.canCaptureReview?.(run) === true
        ) {
          try {
            reviewCapture = await options.reviewCapture?.begin(
              {
                checkoutRoot: run.workspaceReceipt.worktreeRoot,
                runId: String(run.id),
                executionPolicy: authority.executionPolicy,
                ...(baseline?.tree === undefined ? {} : { baseTree: baseline.tree }),
                authorize: async (captureSignal) => {
                  if (options.canCaptureReview?.(run) !== true) return false;
                  const current = await options.verifyCodeWorkspace?.({
                    run,
                    signal: captureSignal,
                  });
                  return current?.status === "verified" && current.identity === observed.identity;
                },
              },
              signal,
            );
            if (reviewCapture !== undefined) {
              record = {
                ...record,
                reviewBaseline: {
                  generation: run.generation ?? 1,
                  workspaceIdentity: observed.identity,
                  tree: reviewCapture.baseTree,
                },
              };
              if (options.sessionStore !== undefined && !options.sessionStore.write(run, record)) {
                reviewCapture = undefined;
              }
            }
          } catch {
            // Checkpoint availability must not turn a runnable child into a failure.
          }
        }
        return undefined;
      } catch {
        return refusal;
      }
    };
    const recordCursor = (cursor: ProviderResumeCursor | undefined): boolean => {
      if (cursor === undefined) return true;
      if (!validResumeCursor(cursor, { driver, run, projectRoot, sessionId: providerSessionId }))
        return false;
      // A completed turn restates the native id without the binding the start
      // recorded; keeping the bound cursor for that same session is what lets
      // a later resume refuse one carried to another task.
      const held = record.resumeCursor;
      const kept =
        cursor.binding === undefined &&
        held?.binding !== undefined &&
        held.driverKind === cursor.driverKind &&
        held.value === cursor.value
          ? held
          : cursor;
      record = { ...record, resumeCursor: kept };
      try {
        return options.sessionStore?.write(run, record) ?? true;
      } catch {
        return false;
      }
    };

    const recordContinuation = (state: "delivery-unknown" | "delivered"): boolean => {
      if (record.pendingContinuation?.generation !== (run.generation ?? 1)) return true;
      const { pendingContinuation, ...withoutPending } = record;
      const next =
        state === "delivery-unknown"
          ? { ...record, pendingContinuation: { ...pendingContinuation, state } }
          : withoutPending;
      try {
        if (options.sessionStore?.write(run, next) !== true) return false;
        record = next;
        return true;
      } catch {
        return false;
      }
    };

    const listeners = new Set<(outcome: AgentRunSessionOutcome) => void>();
    let settledOutcome: AgentRunSessionOutcome | undefined;
    let publishedStart = false;
    const settle = (outcome: AgentRunSessionOutcome): void => {
      if (settledOutcome !== undefined) return;
      settledOutcome = outcome;
      try {
        if (publishedStart) options.onSessionSettled?.({ runId: run.id, outcome });
      } catch {
        // A transient observer must never prevent lifecycle settlement.
      }
      sessions.delete(run.id);
      for (const listener of listeners) listener(outcome);
    };

    const shutdown: SessionShutdown = { unconfirmed: undefined };
    let endedOutcome: AgentRunSessionOutcome | undefined;
    let closingTools: Promise<string | undefined> | undefined;
    const closeTools = (): Promise<string | undefined> => {
      closingTools ??= (async () => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          return await Promise.race([
            Promise.resolve()
              .then(() => appManagedTools?.close?.())
              .then(
                () => undefined,
                () => "Closing this agent's tools failed.",
              ),
            new Promise<string>((resolve) => {
              timer = setTimeout(
                () => resolve("Closing this agent's tools did not finish within three seconds."),
                3_000,
              );
            }),
          ]);
        } finally {
          clearTimeout(timer);
        }
      })();
      return closingTools;
    };
    let markFinished: () => void = () => undefined;
    const finished = new Promise<void>((resolve) => {
      markFinished = resolve;
    });
    const end = async (outcome: AgentRunSessionOutcome): Promise<void> => {
      const cleanupFailure = await closeTools();
      if (cleanupFailure !== undefined)
        outcome = {
          kind: "interrupted",
          reason: cleanupFailure,
          ...(outcome.evidence === undefined ? {} : { evidence: outcome.evidence }),
        };
      if (
        outcome.kind === "failed" &&
        record.pendingContinuation?.generation === (run.generation ?? 1) &&
        record.pendingContinuation.state === "unsent"
      ) {
        // Acquisition or native resume can fail before send. The accepted
        // input is still durable and must remain reachable through Resume.
        outcome = {
          kind: "interrupted",
          ...(outcome.evidence === undefined ? {} : { evidence: outcome.evidence }),
          reason: boundedReason(
            `follow-up-not-sent: ${outcome.failure.category}: ${outcome.failure.message}`,
          ),
        };
      }
      endedOutcome = outcome;
      // A shutdown the provider never confirmed is not a terminal fact.
      // Withholding the outcome keeps the session owned here and at the
      // supervisor, so the cancellation stays pending and retryable instead
      // of being reported as a termination nobody observed.
      if (shutdown.unconfirmed === undefined) settle(outcome);
      markFinished();
    };

    const workingTimeLimitMs = options.workingTimeLimitMs?.(run) ?? timeoutMs;
    let workingTime: AgentRunWorkingTime | undefined;
    const controller = new AbortController();
    controller.signal.addEventListener(
      "abort",
      () => {
        void closeTools();
      },
      { once: true },
    );
    const inputController = new AbortController();
    const live: LiveSession = {
      controller,
      steer: undefined,
      finished,
      shutdown,
      publish: () => {
        if (endedOutcome !== undefined) settle(endedOutcome);
      },
    };
    sessions.set(run.id, live);

    void outsideSandboxToolCall(() =>
      Effect.runPromiseExit(
        Effect.scoped(
          runManagedSession({
            recordWorkingTime: (fact) => {
              workingTime = fact;
            },
            run,
            driver,
            authority,
            projectRoot,
            // A child without a folder works in a scratch folder, which holds none.
            // The harness composes its system prompt anew for a follow-up, so
            // that turn carries the files too.
            repositoryInstructions: async () =>
              isNativeHarnessDriverKind(driver.kind) &&
              (run.workspaceReceipt.kind === THREAD_WORKSPACE.checkout ||
                run.workspaceReceipt.kind === THREAD_WORKSPACE.folder)
                ? options
                    .repositoryInstructions?.({
                      providerInstanceId: target.providerInstanceId,
                      modelId: target.modelId,
                      from: { kind: "host", workingFolder: projectRoot },
                    })
                    .catch(() => undefined)
                : undefined,
            // A child is told when to use each Octant tool it is offered, as a
            // lead is; a follow-up continues a session that already has them.
            context:
              continuation === undefined
                ? [
                    ...context,
                    ...appToolHostLines(appManagedTools?.definitions).map((line) => ({
                      kind: "instructions" as const,
                      text: line.text,
                      tool: line.tool,
                    })),
                  ]
                : [],
            ...(continuation !== undefined || run.routingReceipt.admittedInputCount === undefined
              ? {}
              : {
                  inputManifest: options.context.inputs?.({
                    runId: run.id,
                    contextSnapshotId: run.routingReceipt.contextSnapshotId,
                  }),
                }),
            inputsCurrent: () => {
              if (run.routingReceipt.admittedInputCount === undefined) return true;
              const manifest = options.context.inputs?.({
                runId: run.id,
                contextSnapshotId: run.routingReceipt.contextSnapshotId,
              });
              return manifest !== undefined && options.inputsCurrent?.(manifest) === true;
            },
            prepareInputs: async (signal) => {
              if (run.routingReceipt.admittedInputCount === undefined) return [];
              const snapshot = {
                runId: run.id,
                contextSnapshotId: run.routingReceipt.contextSnapshotId,
              };
              const manifest = options.context.inputs?.(snapshot);
              if (manifest === undefined) return undefined;
              const attachments = await options.prepareInputs?.({ run, manifest, signal });
              if (signal.aborted || options.context.inputs?.(snapshot) === undefined)
                return undefined;
              // A native continuation already owns its original inputs; revalidate
              // source revocation without appending duplicates to the provider.
              return continuation === undefined
                ? attachments
                : attachments === undefined
                  ? undefined
                  : [];
            },
            runtimeScratch: async () => options.runtimeScratch?.(run),
            reservationId,
            ...(spendReservationId === undefined ? {} : { spendReservationId }),
            ...(options.spendCeiling === undefined ? {} : { spendCeiling: options.spendCeiling }),
            ...(options.recordUsage === undefined ? {} : { recordUsage: options.recordUsage }),
            capacityScheduler: options.capacityScheduler,
            providerInstanceId: target.providerInstanceId,
            modelId: target.modelId,
            ...(modelOptionValues === undefined ? {} : { modelOptionValues }),
            sessionId: providerSessionId,
            prompt,
            verifyWorkspace,
            onSessionReady: () => {
              publishedStart = true;
              try {
                options.onSessionRunning?.({ runId: run.id });
              } catch {
                // Recording Running is a lifecycle fact, not a precondition for the turn.
              }
              try {
                options.onSessionStarted?.({
                  runId: run.id,
                  resumed: continuation !== undefined,
                  workingTimeLimitMs,
                });
                options.onUserMessage?.({
                  runId: run.id,
                  kind:
                    continuation === undefined
                      ? "task"
                      : continuation.message === undefined &&
                          record.pendingContinuation?.generation !== (run.generation ?? 1)
                        ? "resume"
                        : "follow-up",
                  text: prompt,
                  occurredAt: decodeUtcTimestamp(new Date().toISOString()),
                });
              } catch {
                // A transient observer must never prevent provider startup.
              }
            },
            resumeCursor: previous?.resumeCursor,
            recordCursor,
            recordContinuation,
            requireResumeCursor: options.supportsResume?.(target.providerInstanceId) === true,
            timeoutMs: workingTimeLimitMs,
            strict: safeStrict(options, run),
            githubLaunch: options.githubLaunch,
            githubProviderChannels: options.githubProviderChannels,
            shutdownTimeoutMs,
            shutdown,
            onTextDelta: options.onTextDelta,
            onToolActivity: options.onToolActivity,
            onChildActivity: options.onChildActivity,
            outsideContentMarks: options.outsideContentMarks ?? NO_RUNTIME_OUTSIDE_CONTENT_MARKS,
            onUserMessage: options.onUserMessage,
            interactions: options.interactions,
            asksSecretQuestions: safeAsksSecretQuestions(options, run),
            onSessionEnding: () => {
              live.steer = undefined;
              inputController.abort();
            },
            onConnectionReady: (connection, providerSessionId) => {
              if (connection.steer === undefined) return;
              live.steer = async (message, source) => {
                if (
                  controller.signal.aborted ||
                  inputController.signal.aborted ||
                  sessions.get(run.id) !== live
                )
                  return "unsupported";
                const steer = connection.steer;
                if (steer === undefined) return "unsupported";
                // Frame lead-sent steering so the child distinguishes an update
                // from its parent agent from a direct note typed by the person.
                const deliveredText =
                  source === "lead" ? `${LEAD_STEER_PREFIX}${message}` : message;
                const result = await Effect.runPromiseExit(
                  steer({ sessionId: providerSessionId, message: deliveredText }).pipe(
                    Effect.tap((acknowledgement) =>
                      Effect.sync(() => {
                        if (acknowledgement !== "steered") return;
                        options.onUserMessage?.({
                          runId: run.id,
                          kind: source === "lead" ? "lead-steering" : "steering",
                          text: message,
                          occurredAt: decodeUtcTimestamp(new Date().toISOString()),
                        });
                      }),
                    ),
                  ),
                  { signal: AbortSignal.any([controller.signal, inputController.signal]) },
                );
                // An acknowledged delivery already happened. Completion/cancellation
                // before this Promise continuation cannot retract the provider's receipt.
                return Exit.isSuccess(result) && result.value === "steered"
                  ? "steered"
                  : "unsupported";
              };
            },
            ...(appManagedTools === undefined ? {} : { appManagedTools }),
            ...(toolEffects === undefined ? {} : { toolEffects }),
          }),
        ),
        { signal: controller.signal },
      ),
    ).then(
      async (exit) => {
        let outcome = outcomeFromExit(exit);
        if (workingTime !== undefined)
          outcome = {
            ...outcome,
            evidence: {
              ...(outcome.evidence ?? {
                files: { status: "unavailable", items: [] },
                checks: { status: "unavailable", items: [] },
              }),
              workingTime,
            },
          };
        try {
          // Teardown has completed before this promise resolves. An unconfirmed
          // provider shutdown cannot supply a final generation comparison.
          const review =
            shutdown.unconfirmed === undefined
              ? await reviewCapture?.finish(AbortSignal.timeout(10_000))
              : undefined;
          if (run.workspaceReceipt.kind === THREAD_WORKSPACE.checkout)
            outcome = {
              ...outcome,
              evidence: {
                ...(outcome.evidence ?? {
                  files: { status: "unavailable", items: [] },
                  checks: { status: "unavailable", items: [] },
                }),
                ...(review === undefined ? {} : { review }),
              },
            };
        } catch {
          // Missing capture is explicit in results and never changes execution success.
        } finally {
          await end(outcome);
        }
      },
      (error: unknown) => end({ kind: "interrupted", reason: boundedReason(error) }),
    );

    return {
      runId: run.id,
      onSettled: (listener: (outcome: AgentRunSessionOutcome) => void) => {
        if (settledOutcome !== undefined) {
          listener(settledOutcome);
          return;
        }
        listeners.add(listener);
      },
    };
  };

  return {
    checkResume: async (run) => {
      try {
        const previous = savedConversation(run);
        if (run.workspaceReceipt.kind === THREAD_WORKSPACE.checkout) {
          const controller = new AbortController();
          let timer: ReturnType<typeof setTimeout> | undefined;
          try {
            const observed = await Promise.race([
              options.verifyCodeWorkspace?.({ run, signal: controller.signal }),
              new Promise<undefined>((resolve) => {
                timer = setTimeout(() => {
                  controller.abort();
                  resolve(undefined);
                }, 10_000);
              }),
            ]);
            if (observed?.status !== "verified" || observed.identity !== previous.workspaceIdentity)
              return {
                status: "refused",
                message:
                  "This agent's original workspace could not be verified. Restore it or start a new agent.",
              };
          } finally {
            if (timer !== undefined) clearTimeout(timer);
            controller.abort();
          }
        }
        return { status: "ready" };
      } catch (error) {
        return {
          status: "refused",
          message:
            error instanceof AgentRunSessionError
              ? error.message
              : "This agent's saved conversation could not be verified.",
        };
      }
    },
    prepareStart: (run, input) => {
      const prepared = prepareSession(run, undefined, input?.ownerWindowId);
      return {
        start: (started) => startSession(started, undefined, prepared),
        release: prepared.release,
      };
    },
    prepareResume: (run, input) => {
      const prepared = prepareSession(run, input ?? {}, input?.ownerWindowId);
      return {
        start: (started) => startSession(started, input ?? {}, prepared),
        release: prepared.release,
      };
    },
    start: (run, input) =>
      startSession(run, undefined, prepareSession(run, undefined, input?.ownerWindowId)),
    resume: (run, input) =>
      startSession(run, input ?? {}, prepareSession(run, input ?? {}, input?.ownerWindowId)),
    steer: async ({ runId, message, source }) => {
      const live = sessions.get(runId);
      const deliveredLength =
        source === "lead" ? LEAD_STEER_PREFIX.length + message.length : message.length;
      if (
        live === undefined ||
        live.controller.signal.aborted ||
        message.trim().length === 0 ||
        deliveredLength > MAX_STEER_DELIVERED_LENGTH
      )
        return "unsupported";
      return live.steer?.(message, source) ?? "unsupported";
    },

    stop: async (runId) => {
      const live = sessions.get(runId);
      if (live === undefined) return;
      const pending = live.shutdown.unconfirmed;
      if (pending === undefined) {
        // Aborting interrupts the session fiber; its scope finalizers interrupt
        // and stop the provider session and release capacity. Awaiting is what
        // makes cancellation durable only after execution is confirmed stopped.
        live.controller.abort();
        await live.finished;
      } else {
        // An earlier stop could not confirm this shutdown, so the session is
        // still owned: re-attempt it rather than reporting a termination
        // nobody observed.
        await pending.retry();
      }
      const failure = live.shutdown.unconfirmed?.failure;
      if (failure !== undefined) {
        // Rejecting is what keeps the run supervised and its cancellation
        // pending. Resolving here would let the caller durably record a
        // cancellation while the provider execution may still be live.
        throw new Error(
          `Managed AgentRun session shutdown was not confirmed: ${boundedReason(failure.message)}`,
        );
      }
      live.publish();
    },

    ...(options.reconcile === undefined ? {} : { reconcile: options.reconcile }),
  };
}

function safeStrict(options: AgentRunSessionRuntimeOptions, run: AgentRun): boolean {
  try {
    return options.strict?.(run) !== false;
  } catch {
    return true;
  }
}

function safeAsksSecretQuestions(options: AgentRunSessionRuntimeOptions, run: AgentRun): boolean {
  try {
    return options.asksSecretQuestions?.(run) === true;
  } catch {
    return false;
  }
}

/**
 * Intersects the run's persisted authority with the mode ceiling and the
 * immutable authority its routing receipt recorded. Both inputs come from the
 * AgentRun itself, so this can only narrow: a run whose stored authority is
 * wider than either fails closed as drift rather than executing.
 */
export function clampAgentRunSessionAuthority(run: AgentRun): AgentRunAuthority {
  const resolution = run.routingReceipt.executionResolution;
  const receiptCeiling: AgentRunAuthority = {
    filesystem: resolution.effectivePermissions.filesystem,
    shell: resolution.effectivePermissions.shell,
    git: resolution.effectivePermissions.git,
    network: resolution.effectivePermissions.network,
    tools: resolution.effectivePermissions.tools,
    subagents: resolution.effectivePermissions.subagents,
    executionPolicy: resolution.executionPolicy,
    permissionPersistence: resolution.permissionPersistence,
    // The receipt records the policy, not who answers its prompts; a helper's
    // reviewer is held to its parent's live level at every check instead.
    ...(run.authority.reviewer === undefined ? {} : { reviewer: run.authority.reviewer }),
  };
  try {
    return clampAgentRunAuthority({
      parentAuthority: defaultAgentRunAuthorityCeilingForMode(run.routingReceipt.mode),
      projectCeiling: receiptCeiling,
      requestedAuthority: run.authority,
    });
  } catch (error) {
    if (error instanceof AgentRunPolicyRejected) {
      throw new AgentRunSessionError(
        "authority-drift",
        `AgentRun authority is wider than its recorded ceilings: ${error.message}`,
      );
    }
    throw error;
  }
}

function resolveProjectRoot(
  run: AgentRun,
  scratchRoot: ((run: AgentRun) => string | undefined) | undefined,
): string {
  const workspace = run.workspaceReceipt;
  if (workspace.kind === THREAD_WORKSPACE.checkout) {
    if (!workspace.verified) {
      throw new AgentRunSessionError(
        "workspace-unavailable",
        "The agent needs a verified isolated worktree.",
      );
    }
    return workspace.worktreeRoot;
  }
  if (workspace.kind === THREAD_WORKSPACE.folder) return workspace.canonicalRoot;
  // Chat children are research-only and own no workspace, but a driver still
  // needs a root to run in. Without a scratch root there is nowhere isolated
  // to put one, and the parent checkout is never an acceptable substitute.
  const scratch = scratchRoot?.(run);
  if (scratch === undefined || scratch.length === 0) {
    throw new AgentRunSessionError(
      "workspace-unavailable",
      "An agent without a folder needs a scratch directory on this host.",
    );
  }
  return scratch;
}

function reserveCapacity(input: {
  readonly capacityScheduler: ProviderCapacityScheduler;
  readonly serviceLimits?: (facts: {
    readonly providerInstanceId: ProviderInstanceId;
    readonly modelId: ProviderModelId;
  }) => ProviderServiceLimits | undefined;
  readonly capacityEnforcement?: SchedulerCapacityEnforcement;
  readonly uuid: () => string;
  readonly subject: ContextSubjectRef;
  readonly providerInstanceId: ProviderInstanceId;
  readonly modelId: ProviderModelId;
  readonly estimatedTokens: number;
}): CapacityReservationId {
  const limits = input.serviceLimits?.({
    providerInstanceId: input.providerInstanceId,
    modelId: input.modelId,
  });
  const reservationId = decodeCapacityReservationId(input.uuid());
  try {
    if (limits !== undefined) {
      input.capacityScheduler.updateProviderFacts({
        limits,
        enforcement: input.capacityEnforcement ?? DEFAULT_CAPACITY_ENFORCEMENT,
      });
    }
    const submission = input.capacityScheduler.submit({
      reservationId,
      subject: input.subject,
      providerInstanceId: input.providerInstanceId,
      modelId: input.modelId,
      estimatedTokens: input.estimatedTokens,
      requests: 1,
      // Managed children are accounted as subagent work, never as parent-thread
      // work, so per-origin capacity policy stays meaningful.
      origin: "subagent",
    });
    if (submission.status === "queued") {
      input.capacityScheduler.recordTerminal({
        reservationId,
        outcome: "timeout",
      });
      throw new AgentRunSessionError(
        "capacity-unavailable",
        capacityWaitSentence({
          reason: submission.reason,
          ...(submission.notBeforeMs === undefined ? {} : { notBeforeMs: submission.notBeforeMs }),
          nowMs: Date.now(),
        }),
        { waitsForCapacity: submission.reason !== "quota-exhausted" },
      );
    }
    return reservationId;
  } catch (error) {
    if (error instanceof ProviderCapacitySchedulerRejected) {
      throw new AgentRunSessionError(
        "capacity-unavailable",
        `Provider capacity could not be reserved for this AgentRun: ${error.message}`,
      );
    }
    throw error;
  }
}

interface ManagedSessionInput {
  /** The instruction files of the child's repository, where Octant is the one to send them. */
  readonly repositoryInstructions: () => Promise<ProviderContextBlock | undefined>;
  /** The child's runtime scratch, asked for as the session is about to start. */
  readonly runtimeScratch: () => Promise<ProviderRuntimeScratch | undefined>;
  readonly recordWorkingTime: (fact: AgentRunWorkingTime) => void;
  readonly run: AgentRun;
  readonly driver: ProviderDriver;
  readonly authority: AgentRunAuthority;
  readonly projectRoot: string;
  readonly context: ReadonlyArray<ProviderContextBlock>;
  readonly inputManifest?: ConversationInputManifest | undefined;
  readonly inputsCurrent: () => boolean;
  readonly prepareInputs: (
    signal: AbortSignal,
  ) => Promise<ReadonlyArray<ProviderAttachmentInput> | undefined>;
  readonly reservationId: CapacityReservationId;
  readonly spendReservationId?: ReturnType<typeof decodeSpendCeilingReservationId>;
  readonly spendCeiling?: AgentRunSessionRuntimeOptions["spendCeiling"];
  readonly recordUsage?: AgentRunSessionRuntimeOptions["recordUsage"];
  readonly capacityScheduler: ProviderCapacityScheduler;
  readonly providerInstanceId: ProviderInstanceId;
  readonly modelId: ProviderModelId;
  readonly modelOptionValues?: ProviderModelOptionValues;
  readonly sessionId: ProviderSessionId;
  readonly prompt: string;
  readonly verifyWorkspace: (signal: AbortSignal) => Promise<string | undefined>;
  readonly onSessionReady: () => void;
  readonly resumeCursor: ProviderResumeCursor | undefined;
  readonly recordCursor: (cursor: ProviderResumeCursor | undefined) => boolean;
  readonly recordContinuation: (state: "delivery-unknown" | "delivered") => boolean;
  readonly requireResumeCursor: boolean;
  /** `none` runs the turn with no working-time limit. */
  readonly timeoutMs: number | "none";
  readonly shutdownTimeoutMs: number;
  readonly shutdown: SessionShutdown;
  readonly onTextDelta?: AgentRunSessionRuntimeOptions["onTextDelta"];
  readonly onToolActivity?: AgentRunSessionRuntimeOptions["onToolActivity"];
  readonly onChildActivity?: AgentRunSessionRuntimeOptions["onChildActivity"];
  readonly outsideContentMarks: RuntimeOutsideContentMarking;
  readonly onUserMessage?: AgentRunSessionRuntimeOptions["onUserMessage"];
  readonly interactions: AgentRunSessionRuntimeOptions["interactions"];
  /** See {@link AgentRunSessionRuntimeOptions.strict}. */
  readonly strict: boolean;
  readonly githubLaunch: AgentRunSessionRuntimeOptions["githubLaunch"];
  readonly githubProviderChannels: AgentRunSessionRuntimeOptions["githubProviderChannels"];
  /** See {@link AgentRunSessionRuntimeOptions.asksSecretQuestions}. */
  readonly asksSecretQuestions: boolean;
  readonly onConnectionReady: (
    connection: ProviderConnection,
    sessionId: ProviderSessionId,
  ) => void;
  readonly onSessionEnding: () => void;
  readonly appManagedTools?: AppManagedToolSet | undefined;
  readonly toolEffects?: TurnToolEffects | undefined;
}

interface ManagedSessionState {
  outcome: AgentRunSessionOutcome | undefined;
  responseText: string;
  fileReports: Array<AgentRunResultEvidence["files"]["items"][number]>;
  toolExecutions: Array<AgentRunResultEvidence["checks"]["items"][number]>;
  filesTruncated: boolean;
  toolsTruncated: boolean;
  /** The turn's usage so far, accumulated as `accumulateTurnUsage` defines. */
  usage: TurnUsage | undefined;
  /** Whether the prompt went to the provider, so the turn may have been charged. */
  promptSent: boolean;
  /** Whether a provider connection was acquired at all. */
  acquired: boolean;
  /** Whether the runtime deadline, rather than the provider, ended the turn. */
  timedOut: boolean;
  /** Stops the turn's deadline until the returned release is called. */
  readonly awaitPerson: () => () => void;
}

/**
 * A deadline that counts only the time a turn spends working.
 *
 * Each person wait — an approval or a question — stops the clock, and the clock
 * resumes with the working time that remained once every overlapping wait has
 * been answered.
 */
interface WorkingTimeDeadline {
  /** Resolves once the turn has worked for the whole bound. */
  readonly reached: Promise<void>;
  readonly awaitPerson: () => () => void;
  readonly elapsedMs: () => number;
  readonly dispose: () => void;
}

function startWorkingTimeDeadline(limitMs: number | "none"): WorkingTimeDeadline {
  let workedMs = 0;
  let workingSince: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let personWaits = 0;
  let settled = false;
  let reach = (): void => undefined;
  const reached = new Promise<void>((resolve) => {
    reach = resolve;
  });
  const work = (): void => {
    workingSince = Date.now();
    // With no limit the clock still runs, so the attempt's working time is
    // recorded; only the timer that would end the turn is never armed.
    if (limitMs === "none") return;
    timer = setTimeout(
      () => {
        settled = true;
        workedMs = limitMs;
        workingSince = undefined;
        timer = undefined;
        reach();
      },
      Math.max(0, limitMs - workedMs),
    );
  };
  const pause = (): void => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    if (workingSince === undefined) return;
    workedMs += Math.max(0, Date.now() - workingSince);
    workingSince = undefined;
  };
  work();
  return {
    reached,
    elapsedMs: () => {
      const worked =
        workedMs + (workingSince === undefined ? 0 : Math.max(0, Date.now() - workingSince));
      return limitMs === "none" ? worked : Math.min(limitMs, worked);
    },
    awaitPerson: () => {
      if (personWaits === 0) pause();
      personWaits += 1;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        personWaits -= 1;
        if (personWaits === 0 && !settled) work();
      };
    },
    dispose: () => {
      settled = true;
      pause();
    },
  };
}

/**
 * Runs one managed session under a single working-time deadline.
 *
 * The deadline covers acquisition, startup, the first send, and collection
 * together, pausing only while the turn waits for a person, because a provider that wedges before it ever emits an event is
 * exactly the case a collection-only deadline cannot see: the run would stay
 * active and hold its capacity reservation until a user cancels or the host
 * restarts. Expiry is reported as `interrupted` — the contract's honest state
 * for a turn that ended without a terminal provider event.
 */
function runManagedSession(
  input: ManagedSessionInput,
): Effect.Effect<AgentRunSessionOutcome, ProviderFailure, never> {
  return Effect.scoped(
    Effect.gen(function* () {
      const deadline = startWorkingTimeDeadline(input.timeoutMs);
      const limit = input.timeoutMs === "none" ? {} : { limitMs: input.timeoutMs };
      yield* Effect.addFinalizer(() => Effect.sync(deadline.dispose));
      const state: ManagedSessionState = {
        outcome: undefined,
        responseText: "",
        fileReports: [],
        toolExecutions: [],
        filesTruncated: false,
        toolsTruncated: false,
        usage: undefined,
        promptSent: false,
        acquired: false,
        timedOut: false,
        awaitPerson: deadline.awaitPerson,
      };

      let released = false;
      const releaseCapacity = (): void => {
        if (released) return;
        released = true;
        const observedTokens =
          state.outcome?.kind === "completed" && state.usage !== undefined
            ? state.usage.inputTokens + state.usage.outputTokens
            : undefined;
        if (input.spendReservationId !== undefined) {
          input.spendCeiling?.settle({
            reservationId: input.spendReservationId,
            ...(observedTokens === undefined ? {} : { observedTokens }),
          });
        }
        input.capacityScheduler.recordTerminal({
          reservationId: input.reservationId,
          outcome: capacityOutcomeFor(state),
          ...(observedTokens === undefined ? {} : { actualTokens: observedTokens }),
        });
      };

      // Registered before the provider is touched, so every exit releases the
      // reservation — including a deadline that fires while acquisition or
      // startup is still wedged, which registers no other finalizer at all.
      //
      // Registered first also means it runs last, after the teardown below has
      // recorded whether the provider confirmed it. That ordering is what lets
      // this ask the question at all.
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          // A shutdown the provider never confirmed is not a terminal fact
          // about the provider's own concurrency: the request may still be
          // executing. A terminal signal here would let the scheduler age the
          // reservation out after its ambiguous TTL and dispatch other turns
          // past the provider's boundary, so the unconfirmed session keeps
          // holding its slot instead. `shutdownProviderSession` releases it as
          // soon as a retry confirms; failing that, nothing local does — and
          // nothing local should, because nothing local knows the request
          // ended. The reservation cannot outlive the claim either way: the
          // scheduler is per-process in-memory state, and a managed session
          // never outlives its host, so host exit reclaims the slot at exactly
          // the moment it also reclaims the session.
          if (input.shutdown.unconfirmed !== undefined) return;
          releaseCapacity();
        }),
      );

      // Runs after provider teardown, so the usage is the turn's last word.
      // Every turn that reached the provider leaves one ledger row, whatever
      // its outcome: one that reported nothing is recorded as unreported, so a
      // spend ceiling refuses rather than counting it as free. Unlike capacity,
      // this does not wait for an unconfirmed shutdown: what was reported has
      // already been spent.
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          const reachedProvider =
            state.promptSent || state.usage !== undefined || state.outcome?.kind === "completed";
          if (!reachedProvider) return;
          try {
            input.recordUsage?.({
              run: input.run,
              providerInstanceId: input.providerInstanceId,
              modelId: input.modelId,
              ...(state.usage === undefined ? {} : { usage: state.usage }),
            });
          } catch {
            // Usage reconciliation is best-effort once a turn has ended.
          }
        }),
      );

      const finished = yield* Effect.raceFirst(
        runSessionTurn(input, state, releaseCapacity),
        Effect.promise(() => deadline.reached).pipe(Effect.as("timed-out" as const)),
      ).pipe(
        Effect.onExit(() =>
          Effect.sync(() => {
            const activeMs = deadline.elapsedMs();
            input.recordWorkingTime({
              attemptId: String(input.reservationId),
              activeMs,
              totalActiveMs: activeMs,
              attempts: 1,
              ...limit,
            });
          }),
        ),
      );
      const activeMs = deadline.elapsedMs();
      const evidence: AgentRunResultEvidence = {
        ...(sessionEvidence(state) ?? {
          files: { status: "unavailable", items: [] },
          checks: { status: "unavailable", items: [] },
        }),
        workingTime: {
          attemptId: String(input.reservationId),
          activeMs,
          totalActiveMs: activeMs,
          attempts: 1,
          ...limit,
        },
      };
      if (finished === "timed-out") {
        // Deliberately not recorded on `state.outcome`: the provider never
        // reported a terminal event, so the shutdown below must still interrupt
        // it rather than assume the turn ended on its own.
        state.timedOut = true;
        return {
          kind: "interrupted",
          reason: `Working-time limit reached${limit.limitMs === undefined ? "" : ` (${limit.limitMs / 60_000} minutes)`}. Retry or Resume starts a fresh working-time window; waiting for your input did not count.`,
          ...(evidence === undefined ? {} : { evidence }),
        };
      }
      return { ...finished, ...(evidence === undefined ? {} : { evidence }) };
    }),
  );
}

function sessionEvidence(state: ManagedSessionState): AgentRunResultEvidence | undefined {
  if (
    state.fileReports.length === 0 &&
    state.toolExecutions.length === 0 &&
    !state.filesTruncated &&
    !state.toolsTruncated
  )
    return undefined;
  return {
    files: {
      status: state.filesTruncated
        ? "truncated"
        : state.fileReports.length > 0
          ? "recorded"
          : "unavailable",
      items: state.fileReports,
      reviewStatus: "unavailable",
    },
    checks: {
      status: state.toolsTruncated
        ? "truncated"
        : state.toolExecutions.length > 0
          ? "recorded"
          : "unavailable",
      items: state.toolExecutions,
    },
  };
}

/**
 * Acquires the provider, runs the turn, and registers the shutdown that ends
 * it. Every resource lands on the caller's scope, so a deadline that interrupts
 * this effect still stops whatever it managed to acquire.
 */
function runSessionTurn(
  input: ManagedSessionInput,
  state: ManagedSessionState,
  releaseCapacity: () => void,
): Effect.Effect<AgentRunSessionOutcome, ProviderFailure, Scope.Scope> {
  return Effect.gen(function* () {
    const workspaceRefusal = yield* Effect.promise(input.verifyWorkspace);
    if (workspaceRefusal !== undefined) {
      return { kind: "interrupted", reason: boundedReason(workspaceRefusal) };
    }
    // An earlier turn's read that could not be marked is still in the
    // session this turn would resume.
    if (input.outsideContentMarks.settleOwed(String(input.run.id)).status === "refused") {
      return yield* Effect.fail({
        category: "provider-failed",
        message: RUNTIME_OUTSIDE_CONTENT_REFUSAL,
      } satisfies ProviderFailure);
    }
    const attachments = yield* Effect.promise(input.prepareInputs);
    if (attachments === undefined)
      return yield* Effect.fail({
        category: "provider-failed",
        message:
          "The admitted source inputs are unavailable or unsupported. Restore them or explicitly delegate with text-only context.",
      } satisfies ProviderFailure);
    const sandboxProjectId =
      input.run.routingReceipt.projectId ??
      ("projectId" in input.run.workspaceReceipt
        ? input.run.workspaceReceipt.projectId
        : undefined);
    const sandboxMode = input.run.routingReceipt.mode;
    if (
      (sandboxMode === THREAD_ROUTE.text || sandboxProjectId === undefined) &&
      activeSandboxPolicy(String(input.run.parentThreadId)) !== undefined
    )
      return yield* Effect.fail({
        category: "unsupported",
        message:
          "This agent cannot inherit its thread's sandbox. Start an agent with folder access in the same Project.",
      } satisfies ProviderFailure);
    const sandboxAdmission =
      sandboxProjectId === undefined || sandboxMode === THREAD_ROUTE.text
        ? undefined
        : beginSandboxTurn({
            threadId: String(input.run.id),
            parentThreadId: String(input.run.parentThreadId),
            projectId: String(sandboxProjectId),
            mode: sandboxMode,
            root: input.projectRoot,
            provider: input.driver.kind,
          });
    if (sandboxAdmission?.status === "refused")
      return yield* Effect.fail({
        category: "unsupported",
        message: sandboxAdmission.message,
      } satisfies ProviderFailure);
    const sandboxTurn = sandboxAdmission?.turn;
    if (sandboxTurn !== undefined)
      yield* Effect.addFinalizer(() =>
        Effect.promise(async () => {
          await sandboxTurn.end();
        }),
      );
    const sandboxPolicy = sandboxTurn?.selection;
    const runtimeScratch = yield* Effect.promise(input.runtimeScratch);
    const repositoryInstructions = yield* Effect.promise(input.repositoryInstructions);
    // Child runs have their own process scope, including on a continuation.
    // Native commands select at shell launch instead of widening the model's environment.
    const github =
      sandboxMode === THREAD_ROUTE.checkout &&
      input.run.workspaceReceipt.kind === THREAD_WORKSPACE.checkout &&
      !input.strict &&
      !sandboxPolicy &&
      input.driver.conversationOwnership === "provider" &&
      input.githubLaunch
        ? yield* acquireGithubLaunch(input.githubLaunch(input.run))
        : undefined;
    input.onSessionReady();
    const connection = yield* input.driver
      .acquire({
        instanceId: input.providerInstanceId,
        ...(sandboxPolicy === undefined ? {} : { sandboxPolicy }),
        projectRoot: input.projectRoot,
        ...(runtimeScratch === undefined ? {} : { runtimeScratch }),
        mode: input.run.routingReceipt.mode,
        // A child that keeps no answer never takes up a process that may still
        // hold one. A Strict session has its own process and keeps none.
        ...(input.strict || input.interactions?.keepsAnswers === undefined
          ? {}
          : {
              permissionPersistence: input.interactions.keepsAnswers(input.run)
                ? ("current-session" as const)
                : ("project-default" as const),
            }),
      })
      .pipe(
        Effect.timeoutOrElse({
          duration: "2 minutes",
          orElse: () =>
            Effect.fail({
              category: "provider-failed",
              message:
                "The agent's provider did not become ready within 2 minutes. Retry after checking the provider.",
            } satisfies ProviderFailure),
        }),
      );
    state.acquired = true;

    // A stopped run must also stop a tool call still working for it.
    const toolAbort = new AbortController();
    yield* Effect.addFinalizer(() =>
      shutdownProviderSession(connection, input, state, releaseCapacity),
    );
    // End authority-bearing input before provider teardown, which may need a retry.
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        toolAbort.abort();
        input.onSessionEnding();
      }),
    );

    if (github && !github.current()) return yield* Effect.fail(githubLaunchFailure);
    const ownChannels = github
      ? {
          ownChannels: {
            ...(input.githubProviderChannels?.(input.driver.kind) ?? DEFAULT_PROVIDER_OWN_CHANNELS),
            github: github.github,
          },
        }
      : {};
    const startup =
      input.resumeCursor === undefined
        ? connection.start({
            sessionId: input.sessionId,
            modelId: input.modelId,
            ...(input.modelOptionValues === undefined
              ? {}
              : { modelOptionValues: input.modelOptionValues }),
            // The clamped run authority is what reaches the provider. Nothing here
            // may widen it, and no parent-thread policy is consulted.
            executionPolicy: input.authority.executionPolicy,
            strict: input.strict,
            ...ownChannels,
            ...(sandboxPolicy === undefined ? {} : { fullAccessSandbox: true }),
            ...(input.asksSecretQuestions ? { asksSecretQuestions: true } : {}),
            tools: input.appManagedTools?.definitions ?? [],
          })
        : connection.resume({
            sessionId: input.sessionId,
            resumeCursor: input.resumeCursor,
            modelId: input.modelId,
            ...(input.modelOptionValues === undefined
              ? {}
              : { modelOptionValues: input.modelOptionValues }),
            executionPolicy: input.authority.executionPolicy,
            strict: input.strict,
            ...ownChannels,
            ...(sandboxPolicy === undefined ? {} : { fullAccessSandbox: true }),
            ...(input.asksSecretQuestions ? { asksSecretQuestions: true } : {}),
            tools: input.appManagedTools?.definitions ?? [],
          });
    const handle = yield* startup.pipe(
      Effect.timeoutOrElse({
        duration: "2 minutes",
        orElse: () =>
          Effect.fail({
            category: "provider-failed",
            message:
              "The agent's provider did not start within 2 minutes. Retry after checking the provider.",
          } satisfies ProviderFailure),
      }),
    );
    if (
      String(handle.sessionId) !== String(input.sessionId) ||
      (input.requireResumeCursor &&
        handle.resumeCursor === undefined &&
        input.resumeCursor === undefined) ||
      !input.recordCursor(handle.resumeCursor)
    ) {
      return yield* Effect.fail({
        category: "stale-resume",
        message: "The provider did not keep a session this agent can resume.",
      } satisfies ProviderFailure);
    }

    input.onConnectionReady(connection, input.sessionId);

    const collected = yield* subscribeThenSend({
      connection,
      consume: (events) => collectSessionEvents(connection, events, input, state, toolAbort),
      send: Effect.suspend(() => {
        if (!input.inputsCurrent())
          return Effect.fail({
            category: "provider-failed",
            message: "The source inputs were revoked before delivery.",
          } satisfies ProviderFailure);
        if (!input.recordContinuation("delivery-unknown"))
          return Effect.fail({
            category: "stale-resume",
            message: "The follow-up could not be recorded before provider delivery.",
          } satisfies ProviderFailure);
        state.promptSent = true;
        return connection.send({
          sessionId: input.sessionId,
          prompt: sandboxTurn?.summary ? `${sandboxTurn.summary}\n\n${input.prompt}` : input.prompt,
          context: [
            ...input.context,
            ...(repositoryInstructions === undefined ? [] : [repositoryInstructions]),
            ...(input.inputManifest === undefined
              ? []
              : [conversationInputReceiptBlock(input.inputManifest)]),
          ],
          attachments: [...attachments],
          tools: [...(input.appManagedTools?.definitions ?? [])],
        });
      }),
    });

    yield* Fiber.join(collected);
    input.onSessionEnding();

    return (
      state.outcome ?? {
        kind: "interrupted",
        reason: "Managed AgentRun turn ended without a terminal provider event.",
      }
    );
  });
}

/**
 * Ends the provider session and records whether that shutdown was confirmed.
 *
 * `interrupt` only asks the provider to abandon the in-flight turn, and `stop`
 * ends the session outright — so a rejected `interrupt` followed by a
 * successful `stop` is a genuine termination and must not keep a cancellation
 * pending. A rejected `stop` is the state that may leave execution live, so it
 * is preserved for {@link AgentRunSessionPort.stop} to reject on and retry.
 *
 * The attempt is bounded because a provider that answers neither way is the
 * case a reject-or-resolve teardown cannot see: this runs as a scope finalizer,
 * so waiting forever would stall the whole release path — the reservation would
 * never be ended and no outcome would ever be published. The bound belongs here
 * rather than around the shutdown as a whole precisely so the finalizers behind
 * it, capacity release included, still run. Expiry is recorded exactly like a
 * rejection: unconfirmed, retryable, and never reported as a termination.
 *
 * What expiry cannot do is close the connection. Nothing on the driver seam
 * force-kills a provider session, so the provider-side session and whatever
 * process or channel backs it stay live and outside this host's control until
 * the provider ends them itself. Only the local ownership is reclaimed, at
 * host restart: managed sessions never outlive their host, so the next start
 * reconciles the run as dead and `reconcile` performs provider-side cleanup.
 *
 * Because an unconfirmed shutdown leaves the provider possibly executing, the
 * capacity finalizer withholds its terminal signal for exactly that state.
 * `releaseCapacity` is therefore called from here on success: a confirmed
 * shutdown is the fact that ends the reservation, whether it is confirmed on
 * the first attempt or on a later retry. It releases at most once, so this path
 * and the finalizer cannot end the same reservation twice.
 */
function shutdownProviderSession(
  connection: ProviderConnection,
  input: ManagedSessionInput,
  state: ManagedSessionState,
  releaseCapacity: () => void,
): Effect.Effect<void> {
  const attempt = Effect.gen(function* () {
    if (state.outcome === undefined) {
      yield* connection.interrupt(input.sessionId).pipe(Effect.catch(() => Effect.void));
    }
    yield* connection.stop(input.sessionId);
  }).pipe(
    // The bound only bites inside an interruptible region: a finalizer runs
    // uninterruptibly, and a race that inherits that waits on the very call it
    // exists to give up on. Cancellation reaches this finalizer only after the
    // turn was already interrupted, so re-opening the region here abandons the
    // wedged call rather than the teardown.
    Effect.interruptible,
    Effect.timeoutOrElse({
      duration: input.shutdownTimeoutMs,
      orElse: () =>
        Effect.fail<ProviderFailure>({
          category: "unavailable",
          message:
            "The provider did not confirm the session shutdown before the teardown deadline.",
        }),
    }),
  );
  const record = (): Effect.Effect<void> =>
    attempt.pipe(
      Effect.matchEffect({
        onSuccess: () =>
          Effect.sync(() => {
            input.shutdown.unconfirmed = undefined;
            releaseCapacity();
          }),
        onFailure: (failure) =>
          Effect.sync(() => {
            // A turn the provider itself ended is not made live again by a
            // failed teardown, and its outcome was observed: reporting it is
            // honest, while withholding it would strand a finished child.
            // Only a turn nobody saw end may still be executing.
            if (state.outcome !== undefined) return;
            input.shutdown.unconfirmed = {
              failure,
              retry: () => Effect.runPromise(record()),
            };
          }),
      }),
    );
  return record();
}

function collectSessionEvents(
  connection: ProviderConnection,
  events: Stream.Stream<ProviderRuntimeEvent, ProviderFailure>,
  input: ManagedSessionInput,
  state: ManagedSessionState,
  toolAbort: AbortController,
): Effect.Effect<void, ProviderFailure> {
  const answeredToolRequestIds = new Set<string>();
  const answeredApprovalRequestIds = new Set<string>();
  const answeredQuestionRequestIds = new Set<string>();

  return Effect.scoped(
    Effect.gen(function* () {
      const interactionFailure = yield* Deferred.make<never, ProviderFailure>();
      const forkInteraction = (effect: Effect.Effect<void, ProviderFailure>) =>
        Effect.forkScoped(
          effect.pipe(Effect.catch((failure) => Deferred.fail(interactionFailure, failure))),
          { startImmediately: true },
        );
      // A step's finish names only its call, so the name its start gave is kept.
      const toolNames = new Map<string, string>();
      const reportToolStep = (
        event: Extract<
          ProviderRuntimeEvent,
          { kind: "tool-start" | "tool-success" | "tool-failure" }
        >,
      ): void => {
        const tool = conversationTool(event, toolNames);
        if (tool === undefined) return;
        try {
          input.onToolActivity?.({ run: input.run, tool, occurredAt: event.occurredAt });
        } catch {
          // A transient observer must never interrupt provider collection.
        }
      };
      // The person was not asked, so the call says why it stopped. Its name is
      // spent here, so the runtime's own failure for the same call adds no
      // second end. An ask for a call nobody saw start, as one a runtime's own
      // subagent makes, is a step of its own, named by what it asked.
      const reportDeniedUnasked = (
        event: Extract<ProviderRuntimeEvent, { kind: "approval-request" }>,
      ): void => {
        const { instanceId, sessionId, sequence, correlationId, occurredAt } = event;
        const facts = { instanceId, sessionId, sequence, correlationId, occurredAt };
        const seen = event.toolCallId?.slice(0, 255).trim();
        const known = seen !== undefined && toolNames.has(seen);
        const toolCallId = known ? seen : event.requestId;
        if (!known)
          reportToolStep({
            ...facts,
            kind: "tool-start",
            toolCallId,
            toolName: event.description,
          });
        reportToolStep({
          ...facts,
          kind: "tool-failure",
          toolCallId,
          message: ONLY_FOR_SESSION_DENIED,
        });
      };
      const collection = events.pipe(
        Stream.filter((event) => event.sessionId === input.sessionId),
        Stream.takeUntil(
          (event) =>
            event.kind === "waiting" ||
            event.kind === "completed" ||
            event.kind === "interrupted" ||
            event.kind === "failed",
        ),
        Stream.runForEach((event) =>
          Effect.gen(function* () {
            // For a text or folder thread's tool-call record; a helper keeps none.
            if (event.kind === "tool-call-content") return;
            input.toolEffects?.observe(event, input.appManagedTools);
            if (event.kind === "outside-content-result") {
              const watched = input.outsideContentMarks.watch(String(input.run.id), event);
              if (watched.status === "refused") {
                return yield* Effect.fail({
                  category: "provider-failed",
                  message: RUNTIME_OUTSIDE_CONTENT_REFUSAL,
                } satisfies ProviderFailure);
              }
              return;
            }
            if (event.kind === "outside-content-read") {
              const marked = input.outsideContentMarks.mark(String(input.run.id), event);
              if (marked.status === "refused") {
                return yield* Effect.fail({
                  category: "provider-failed",
                  message: RUNTIME_OUTSIDE_CONTENT_REFUSAL,
                } satisfies ProviderFailure);
              }
              return;
            }
            if (event.kind === "file-change" && event.instanceId === input.providerInstanceId) {
              const path = isAbsolute(event.path)
                ? relative(input.projectRoot, event.path)
                : event.path;
              if (
                path.length === 0 ||
                path.length > 2048 ||
                path.includes("\\") ||
                path.includes("\0") ||
                path.split("/").includes("..") ||
                isAbsolute(path)
              ) {
                state.filesTruncated = true;
                return;
              }
              const reference = `octant://agent-run/${String(input.run.id)}/generation/${input.run.generation ?? 1}/provider/${event.sessionId}/${event.sequence}`;
              if (state.fileReports.some((report) => report.reference === reference)) return;
              if (state.fileReports.length >= 32) {
                state.filesTruncated = true;
                return;
              }
              state.fileReports.push({
                path,
                change: event.change,
                reference,
                source: "provider-reported",
                verified: false,
              });
              return;
            }
            if (
              event.kind === "tool-start" ||
              event.kind === "tool-success" ||
              event.kind === "tool-failure"
            ) {
              reportToolStep(event);
            }
            if (
              event.kind === "child-agent-activity" &&
              event.instanceId === input.providerInstanceId
            ) {
              input.onChildActivity?.({ run: input.run, event });
              return;
            }
            if (event.kind === "text-delta") {
              const delta = publishableTextDelta(event);
              if (delta === undefined) return;
              state.responseText = (state.responseText + delta.text).slice(
                0,
                MAX_RESPONSE_CHARACTERS,
              );
              try {
                input.onTextDelta?.({
                  runId: input.run.id,
                  text: delta.text,
                  occurredAt: delta.occurredAt,
                });
              } catch {
                // A transient observer must never interrupt provider collection.
              }
              return;
            }
            if (event.kind === "usage") {
              if (usageFromRuntimeEvent(event) !== undefined) {
                state.usage = accumulateTurnUsage(state.usage, event);
              }
              return;
            }
            if (event.kind === "approval-request") {
              if (answeredApprovalRequestIds.has(event.requestId)) return;
              answeredApprovalRequestIds.add(event.requestId);
              if (input.interactions?.approve === undefined) {
                yield* connection.answerApproval({
                  sessionId: input.sessionId,
                  requestId: event.requestId,
                  approved: false,
                  scope: "once",
                });
                return;
              }
              const approve = input.interactions.approve;
              yield* forkInteraction(
                Effect.gen(function* () {
                  let interactionSignal: AbortSignal | undefined;
                  const answer = yield* Effect.tryPromise({
                    try: async (signal) => {
                      interactionSignal = AbortSignal.any([signal, toolAbort.signal]);
                      const resumeDeadline = state.awaitPerson();
                      try {
                        return (
                          (await approve({
                            run: input.run,
                            event,
                            call: connection.approvalCall?.({
                              sessionId: input.sessionId,
                              requestId: event.requestId,
                            }),
                            strict: input.strict,
                            signal: interactionSignal,
                          })) ?? false
                        );
                      } finally {
                        resumeDeadline();
                      }
                    },
                    catch: (): ProviderFailure => ({
                      category: "unavailable",
                      message: "The agent's permission request could not be answered.",
                    }),
                  });
                  if (interactionSignal?.aborted) return;
                  if (answer === "only-for-session") reportDeniedUnasked(event);
                  const keeps = answer === "for-session" && !input.strict;
                  yield* connection.answerApproval({
                    sessionId: input.sessionId,
                    requestId: event.requestId,
                    approved: answer === true || keeps,
                    // Every allow covers this one call, a person's as a
                    // reviewer's, unless the person chose to keep it for this
                    // child's session, which Strict never does.
                    ...(keeps
                      ? { persistence: "current-session" as const }
                      : { scope: "once" as const }),
                  });
                }),
              );
              return;
            }
            if (event.kind === "user-input-request") {
              if (answeredQuestionRequestIds.has(event.requestId)) return;
              answeredQuestionRequestIds.add(event.requestId);
              yield* forkInteraction(
                Effect.gen(function* () {
                  let interactionSignal: AbortSignal | undefined;
                  const answer = yield* Effect.tryPromise({
                    try: async (signal) => {
                      interactionSignal = AbortSignal.any([signal, toolAbort.signal]);
                      const resumeDeadline = state.awaitPerson();
                      try {
                        return await input.interactions?.askUser?.({
                          run: input.run,
                          event,
                          signal: interactionSignal,
                        });
                      } finally {
                        resumeDeadline();
                      }
                    },
                    catch: (): ProviderFailure => ({
                      category: "unavailable",
                      message: "The agent's question could not be answered.",
                    }),
                  });
                  if (interactionSignal?.aborted) return;
                  if (answer === undefined || answer.trim().length === 0) {
                    yield* Effect.fail({
                      category: "unsupported",
                      message:
                        "The agent's question was not answered. Resume after providing input or retry explicitly.",
                    } satisfies ProviderFailure);
                    return;
                  }
                  yield* connection.answerUserInput({
                    sessionId: input.sessionId,
                    requestId: event.requestId,
                    answer,
                  });
                  try {
                    input.onUserMessage?.({
                      runId: input.run.id,
                      kind: "answer",
                      // A secret answer is never shown or kept, only that it was given.
                      text: `Question: ${event.prompt}\nAnswer: ${
                        event.secret === true ? "(a secret, not kept)" : answer
                      }`,
                      occurredAt: decodeUtcTimestamp(new Date().toISOString()),
                    });
                  } catch {
                    /* A display observer does not undo a delivered answer. */
                  }
                }),
              );
              return;
            }
            if (event.kind === "tool-request") {
              if (answeredToolRequestIds.has(event.requestId)) return;
              answeredToolRequestIds.add(event.requestId);
              const requestSignal = connection.toolRequestSignal?.({
                sessionId: input.sessionId,
                requestId: event.requestId,
              });
              const executionSignal =
                requestSignal === undefined
                  ? toolAbort.signal
                  : AbortSignal.any([toolAbort.signal, requestSignal]);
              if (executionSignal.aborted) return;
              const toolSet = recordedToolSet(
                input.toolEffects,
                input.appManagedTools,
                String(input.run.id),
              );
              const offered = toolSet?.definitions.some(
                (definition) => definition.name === event.toolName,
              );
              if (toolSet === undefined || offered !== true) {
                yield* connection.answerTool({
                  sessionId: input.sessionId,
                  requestId: event.requestId,
                  resultJson: JSON.stringify({ error: "tool-unavailable" }),
                  isError: true,
                });
                return;
              }
              const execution = yield* Effect.promise(async () => {
                const waits: Array<() => void> = [];
                try {
                  return await toolSet.execute({
                    onApprovalWaitStarted: () => {
                      waits.push(state.awaitPerson());
                    },
                    onApprovalWait: () => waits.pop()?.(),
                    name: event.toolName,
                    inputJson: event.inputJson,
                    signal: executionSignal,
                    toolCallId: event.requestId,
                  });
                } catch {
                  return { result: { error: "tool-execution-failed" }, isError: true } as const;
                } finally {
                  for (const resume of waits) resume();
                }
              });
              if (executionSignal.aborted) return;
              const output = boundedToolResultJson(execution.result);
              if (state.toolExecutions.length >= 32) state.toolsTruncated = true;
              else
                state.toolExecutions.push({
                  label: `Tool execution: ${event.toolName.slice(0, 255)}`,
                  outcome: "unknown",
                  source: "host-recorded",
                  reference: `octant://agent-run/${String(input.run.id)}/generation/${input.run.generation ?? 1}/tool/${event.sessionId}/${event.sequence}`,
                  toolExecution: {
                    toolName: event.toolName.slice(0, 255),
                    requestId: event.requestId.slice(0, 255),
                    isError: execution.isError === true,
                    output: output.slice(0, 2048),
                    truncated: output.length > 2048,
                  },
                });
              yield* connection.answerTool({
                sessionId: input.sessionId,
                requestId: event.requestId,
                resultJson: boundedToolResultJson(execution.result),
                isError: execution.isError === true,
              });
              return;
            }
            if (event.kind === "waiting") {
              state.outcome = {
                kind: "waiting",
                reason: boundedReason(event.message),
              };
              return;
            }
            if (event.kind === "interrupted") {
              state.outcome = {
                kind: "interrupted",
                reason: boundedReason(event.message),
              };
              return;
            }
            if (event.kind === "failed") {
              state.outcome = { kind: "failed", failure: event.failure };
              return;
            }
            if (event.kind === "completed") {
              if (!input.recordCursor(event.resumeCursor)) {
                return yield* Effect.fail({
                  category: "stale-resume",
                  message: "The provider returned a session this agent cannot continue.",
                } satisfies ProviderFailure);
              }
              // A provider that completes without a visible reply produced no
              // result to return to the parent; reporting completion would be a
              // fabricated success.
              // Some adapters acknowledge a local input queue before native
              // history is durable. Completion proves this turn was received.
              input.recordContinuation("delivered");
              state.outcome =
                state.responseText.trim().length === 0
                  ? {
                      kind: "failed",
                      failure: {
                        category: "provider-failed",
                        message: "The provider completed without a visible reply.",
                      },
                    }
                  : {
                      kind: "completed",
                      responseText: state.responseText,
                      ...(state.usage === undefined
                        ? {}
                        : {
                            usage: {
                              inputTokens: state.usage.inputTokens,
                              outputTokens: state.usage.outputTokens,
                            },
                          }),
                    };
            }
          }),
        ),
      );
      yield* Effect.raceFirst(collection, Deferred.await(interactionFailure));
    }),
  );
}

function publishableTextDelta(event: {
  readonly kind: string;
  readonly text?: unknown;
  readonly occurredAt?: unknown;
}): { readonly text: string; readonly occurredAt: UtcTimestamp } | undefined {
  if (event.kind !== "text-delta") return undefined;
  if (typeof event.text !== "string" || event.text.length === 0) return undefined;
  let occurredAt: UtcTimestamp;
  try {
    occurredAt = decodeUtcTimestamp(event.occurredAt);
  } catch {
    occurredAt = decodeUtcTimestamp(new Date().toISOString());
  }
  return {
    text: event.text,
    occurredAt,
  };
}

function capacityOutcomeFor(
  state: ManagedSessionState,
): "completed" | "cancelled" | "interrupted" | "timeout" | "process-death" {
  // A deadline is a timeout whichever phase it fired in, and a session that
  // never acquired a connection reached no provider to interrupt.
  if (state.timedOut) return "timeout";
  if (!state.acquired) return "process-death";
  const outcome = state.outcome;
  if (outcome === undefined) return "cancelled";
  switch (outcome.kind) {
    case "completed":
      return "completed";
    case "cancelled":
      return "cancelled";
    case "waiting":
      return "timeout";
    default:
      return "interrupted";
  }
}

function outcomeFromExit(
  exit: Exit.Exit<AgentRunSessionOutcome, ProviderFailure>,
): AgentRunSessionOutcome {
  if (Exit.isSuccess(exit)) return exit.value;
  const failure = Cause.findErrorOption(exit.cause);
  if (Option.isSome(failure)) return { kind: "failed", failure: failure.value };
  if (Cause.hasInterruptsOnly(exit.cause)) return { kind: "cancelled" };
  return {
    kind: "interrupted",
    reason: boundedReason(Cause.pretty(exit.cause)),
  };
}

/**
 * Conservative planner-free estimate. The context planner is not on the child
 * path in this slice, and the routing receipt already records usage quality as
 * unavailable, so this reserves capacity without claiming measured accuracy.
 */
function estimateInputTokens(task: string, context: ReadonlyArray<ProviderContextBlock>): number {
  const characters = context.reduce((total, block) => total + block.text.length, task.length);
  return Math.max(1, Math.ceil(characters / AVERAGE_CHARACTERS_PER_TOKEN));
}

function boundedReason(reason: unknown): string {
  const text =
    typeof reason === "string"
      ? reason
      : reason instanceof Error
        ? reason.message
        : "Managed AgentRun session ended unexpectedly.";
  const trimmed = text.trim();
  return trimmed.length === 0
    ? "Managed AgentRun session ended unexpectedly."
    : trimmed.slice(0, MAX_REASON_CHARACTERS);
}

function childSessionBinding(run: AgentRun, driver: ProviderDriver, projectRoot: string): string {
  const target = effectiveAgentRunExecutionTarget(run.routingReceipt);
  return createHash("sha256")
    .update(
      JSON.stringify([
        run.id,
        run.requestId,
        run.parentThreadId,
        run.routingReceipt.hostId,
        run.routingReceipt.mode,
        run.routingReceipt.contextSnapshotId,
        target.providerInstanceId,
        target.modelId,
        driver.kind,
        projectRoot,
        run.workspaceReceipt,
        run.authority,
        ...(run.routingReceipt.rawReasoning === undefined ? [] : [run.routingReceipt.rawReasoning]),
      ]),
    )
    .digest("hex");
}

function validResumeCursor(
  cursor: ProviderResumeCursor,
  input: {
    readonly driver: ProviderDriver;
    readonly run: AgentRun;
    readonly projectRoot: string;
    readonly sessionId: ProviderSessionId;
  },
): boolean {
  try {
    const decoded = decodeProviderResumeCursor(cursor);
    if (
      decoded.driverKind !== input.driver.kind ||
      new TextEncoder().encode(JSON.stringify(decoded)).byteLength > 60 * 1024
    )
      return false;
    const binding = decoded.binding;
    if (binding === undefined) return true;
    const target = effectiveAgentRunExecutionTarget(input.run.routingReceipt);
    return (
      String(binding.instanceId) === String(target.providerInstanceId) &&
      String(binding.sessionId) === String(input.sessionId) &&
      binding.projectRoot === input.projectRoot &&
      binding.mode === input.run.routingReceipt.mode &&
      String(binding.modelId) === String(target.modelId)
    );
  } catch {
    return false;
  }
}

/**
 * One tool step as a subagent's conversation keeps it: the runtime's name for
 * the tool, its state, and one bounded line. A finish whose start was never
 * seen has no name to show and is left out.
 */
function conversationTool(
  event: Extract<ProviderRuntimeEvent, { kind: "tool-start" | "tool-success" | "tool-failure" }>,
  toolNames: Map<string, string>,
): AgentRunConversationTool | undefined {
  const toolCallId = event.toolCallId.slice(0, 255).trim();
  if (toolCallId.length === 0) return undefined;
  if (event.kind === "tool-start") toolNames.set(toolCallId, event.toolName);
  const toolName = toolNames.get(toolCallId)?.slice(0, 256).trim();
  if (toolName === undefined || toolName.length === 0) return undefined;
  const line =
    event.kind === "tool-start"
      ? event.argument
      : event.kind === "tool-success"
        ? event.summary
        : event.message;
  const summary = line
    ?.split("\n")[0]
    ?.slice(0, MAX_AGENT_RUN_CONVERSATION_TOOL_SUMMARY_CHARACTERS)
    .trim();
  if (event.kind !== "tool-start") toolNames.delete(toolCallId);
  return {
    toolCallId,
    toolName,
    state:
      event.kind === "tool-start"
        ? "started"
        : event.kind === "tool-success"
          ? "completed"
          : "failed",
    ...(summary === undefined || summary.length === 0 ? {} : { summary }),
  };
}
