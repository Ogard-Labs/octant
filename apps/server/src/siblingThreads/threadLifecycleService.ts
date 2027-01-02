import { THREAD_ROUTE, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import {
  isThreadPendingRequest,
  AggregateVersion,
  MAX_CODE_OPERATION_SUMMARY_BYTES,
  MAX_THREAD_MENTION_TRANSCRIPT_ENTRIES,
  ThreadMessageQueueRequestId,
  ThreadQueueMessageId,
  decodeCodeOperationId,
  decodeThreadId,
  type ThreadId,
  decodeMentionableThreadId,
  decodeProviderSessionId,
  type CheckoutThreadCommand,
  type CheckoutThreadCommandResult,
  type CodeOperationCommand,
  type CodeOperationResult,
  type CoordinatorDirection,
  type ThreadWithCheckout,
  type MessageSender,
  type MessageSenderTextRange,
  type PendingRequest,
  type ProviderExecutionPolicy,
  type ProviderModelOption,
  type ThreadMessageQueueCommand,
  type ThreadMessageQueueResult,
  type ThreadMessageQueueScope,
  type ThreadMessageQueueSnapshot,
  type WindowId,
  type ProviderInstanceId,
  type ProviderModelId,
  type UtcTimestamp,
} from "@octant/contracts";
import {
  accessLevelName,
  accessPosturesAbove,
  deriveDeliveryBranch,
  directionBetween,
  directorOf,
  launchModelPair,
  parseSiblingThreadReference,
  resolveOrchestrationModelOptionValues,
  resolveProviderInstanceIdentifier,
  type CoordinatorReach,
  type OfferedProviderModels,
} from "@octant/domain";
import { agentThreadMessageHeader } from "@octant/domain/agent-thread-message";
import { Schema } from "effect";
import type { ThreadModelRule } from "../threadModelRule";
import { frameExternalContentForModel } from "../context/externalContentFraming";
import type {
  ExternalContentIngestionResult,
  RecordExternalContentIngestionInput,
} from "../context/externalContentIngestionStore";
import { senderComputer } from "../messageSender/messageSender";
import type { StructuredOutputStore } from "../structuredOutput/structuredOutputService";
import { THREAD_HANDED_BACK, WORKER_MODEL_REFUSED } from "./threadLifecyclePort";
import type {
  ThreadLaunchSpec,
  ThreadLifecycleToolOutcome,
  ThreadLifecycleToolPort,
  ThreadReadToolPort,
  OutsideCaller,
} from "./threadLifecyclePort";
import {
  fitTextToFramedBudget,
  pageTranscript,
  transcriptEntries,
  type TranscriptPageEntry,
} from "./transcriptPages";

const decodeQueueMessageId = Schema.decodeUnknownSync(ThreadQueueMessageId);
const decodeQueueRequestId = Schema.decodeUnknownSync(ThreadMessageQueueRequestId);
const decodeAggregateVersion = Schema.decodeUnknownSync(AggregateVersion);

const execFileAsync = promisify(execFile);

const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export interface CheckoutThreadLifecycleDeps {
  /**
   * The calling turn's thread when it is not a checkout thread: a folder turn acting
   * on a checkout thread in another Project. Absent, the caller is a checkout thread.
   */
  readonly outsideCaller?: OutsideCaller;
  readonly uuid: () => string;
  readonly clock: () => string;
  readonly readThread: (threadId: ThreadId) => ThreadWithCheckout | undefined;
  readonly listThreads: () => ReadonlyArray<ThreadWithCheckout>;
  readonly readProjectRoot: (projectId: ThreadWithCheckout["projectId"]) => string | undefined;
  readonly readCheckoutPath: (
    checkoutId: ThreadWithCheckout["checkoutId"],
    context?: {
      readonly windowId: WindowId;
      readonly thread: ThreadWithCheckout;
      readonly signal?: AbortSignal;
    },
  ) =>
    | { readonly path: string; readonly branch?: string; readonly kind?: string }
    | undefined
    | Promise<
        { readonly path: string; readonly branch?: string; readonly kind?: string } | undefined
      >;
  readonly readCompletedOperations?: (
    threadId: ThreadId,
  ) => ReadonlyArray<{ readonly operationId: string; readonly status: string }>;
  /** Whether a new worktree in that Project starts from origin, its own setting over the global one. */
  readonly readStartFromOriginDefault?: (projectId: ThreadWithCheckout["projectId"]) => boolean;
  readonly readWorktreeBranchPrefix?: (
    projectId: ThreadWithCheckout["projectId"],
  ) => string | undefined;
  readonly readModelOptions?: (
    providerInstanceId: ProviderInstanceId,
    modelId: ProviderModelId,
  ) => ReadonlyArray<ProviderModelOption> | undefined;
  /** Each provider instance and the models it lists now, to pair a half-named launch model. */
  readonly providerModels?: () => ReadonlyArray<OfferedProviderModels>;
  readonly executeCheckoutThreadCommand: (
    windowId: WindowId,
    command: CheckoutThreadCommand,
    signal?: AbortSignal,
    /**
     * Host-only, never read from the command. `settledBy` is who a Settle is
     * recorded as. `agentUnasked` says no person was asked about a settle or
     * an archive, so it may not drop work a person approved. `archivedBy` says
     * an agent archives, whoever was asked.
     */
    context?: {
      readonly settledBy?: "agent";
      readonly archivedBy?: "agent";
      readonly agentUnasked?: true;
    },
  ) => Promise<CheckoutThreadCommandResult>;
  /** Why an agent may not end this coordinator, read before a person is asked about it. */
  readonly agentEndingRefusal?: (threadId: ThreadId) => string | undefined;
  readonly executeCodeOperation: (
    windowId: WindowId,
    command: CodeOperationCommand,
    /** Host-only: who wrote the message a started turn carries. */
    context?: { readonly sender: MessageSender },
  ) => Promise<CodeOperationResult>;
  readonly stagePrompt: (
    windowId: WindowId,
    threadId: ThreadId,
    text: string,
  ) => Promise<Extract<CodeOperationCommand, { readonly kind: "start-provider-turn" }>["prompt"]>;
  /**
   * The thread's transcript for one view, every turn from the first, or only
   * the newest `newestTurns`. `undefined` when the thread is too long to walk.
   */
  readonly readTranscript: (
    threadId: ThreadId,
    view: "messages" | "activity",
    newestTurns?: number,
  ) =>
    | ReadonlyArray<{
        readonly id: string;
        readonly role: string;
        readonly text: string;
        readonly kind?: string;
      }>
    | undefined;
  readonly queue?: {
    readonly read: (scope: ThreadMessageQueueScope) => Promise<ThreadMessageQueueSnapshot>;
    readonly execute: (
      command: ThreadMessageQueueCommand,
      /** Who wrote the message; the queue keeps it and passes it to the turn. */
      sender?: MessageSender,
    ) => Promise<ThreadMessageQueueResult>;
  };
  readonly pendingRequests?: {
    readonly listForWindow: (windowId: WindowId) => Promise<ReadonlyArray<PendingRequest>>;
    readonly answerQuestion?: (
      windowId: WindowId,
      threadId: ThreadId,
      requestId: string,
      answers: Readonly<Record<string, unknown>>,
    ) => Promise<{ readonly status: "answered" | "refused"; readonly message?: string }>;
  };
  readonly structuredOutputs?: StructuredOutputStore;
  readonly recordExternalContentIngestion?: (
    input: RecordExternalContentIngestionInput,
  ) => ExternalContentIngestionResult;
  readonly askApproval?: (
    callerThreadId: ThreadId,
    summary: string,
    signal?: AbortSignal,
  ) => Promise<"approved" | "denied" | "cancelled" | "expired" | "unavailable">;
  /** How a coordinator and its own worker stand to each other now; see `CoordinatorReach`. */
  readonly coordinatorReach?: (callerId: string, targetId: string) => CoordinatorReach | undefined;
  /** Why a thread may not change to a model, which reads its text on the next turn. */
  readonly modelRule?: ThreadModelRule;
  readonly onUnreadMarked?: (threadId: ThreadId) => Promise<void> | void;
  readonly regenerateTitle?: (
    windowId: WindowId,
    threadId: ThreadId,
  ) => Promise<string | undefined>;
}

/** The thread a call acts for: a checkout thread, or a folder thread in another Project. */
interface ActingCaller {
  readonly id: string;
  readonly projectId: string;
  readonly fromComputer?: string;
  /** The coordinator that directs the caller, when one does. */
  readonly coordinatorThreadId?: string;
  readonly coordinatorDirection?: CoordinatorDirection | undefined;
}

/**
 * Never guards against the host's own rules, not against a deliberate organize
 * action, so the settle goes through and the agent is told whose choice it
 * overrode. A refusal would be a new one with Strict off that protects no hard line.
 */
const NEVER_SETTLE_NOTE =
  "This thread is set to never settle automatically. Your settle went through because settling it was an explicit action; the person can lift that choice.";

function ok(result: unknown): ThreadLifecycleToolOutcome {
  return { result, isError: false };
}

function fail(error: string, message?: string): ThreadLifecycleToolOutcome {
  return {
    result: { status: "refused", error, ...(message === undefined ? {} : { message }) },
    isError: true,
  };
}

function refuseFailedQueueOutcome(
  outcome: ThreadMessageQueueResult,
): ThreadLifecycleToolOutcome | undefined {
  if (outcome.status === "refused") {
    return fail(
      outcome.reason,
      outcome.message ?? `Thread message queue refused the request (${outcome.reason}).`,
    );
  }
  if (outcome.status === "conflict") {
    return fail(
      "queue-conflict",
      "The thread message queue changed before this update could be applied; read the queue again and retry.",
    );
  }
  return undefined;
}

/**
 * Returns a content-free receipt for queue mutations so mutation responses never
 * expose sibling-authored queued prompts without content-read admission, framing,
 * and outside-content ingestion recording.
 */
function queueMutationReceipt(outcome: ThreadMessageQueueResult): {
  readonly status: ThreadMessageQueueResult["status"];
  readonly version?: number;
  readonly paused?: boolean;
  readonly itemCount?: number;
} {
  return {
    status: outcome.status,
    ...(outcome.status !== "refused" && outcome.snapshot !== undefined
      ? {
          version: Number(outcome.snapshot.version),
          paused: outcome.snapshot.paused,
          itemCount: outcome.snapshot.items.length,
        }
      : {}),
  };
}

/** The thread a reference names, or the caller's own when it names none. */
function resolveCheckoutThread(
  readThread: CheckoutThreadLifecycleDeps["readThread"],
  callerThreadId: string,
  reference: string | undefined,
): ThreadWithCheckout | undefined {
  try {
    if (reference === undefined) return readThread(decodeThreadId(callerThreadId));
    const parsed = parseSiblingThreadReference(reference);
    if (parsed === undefined) return readThread(decodeThreadId(reference));
    const target = readThread(decodeThreadId(String(parsed.threadId)));
    return target !== undefined && String(target.projectId) === String(parsed.projectId)
      ? target
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Search and paged reads of checkout threads, the part of the Code port a Work
 * turn uses: a folder turn that may read a checkout thread whole pages it the same
 * way. Admission is the tool's; this only reads.
 */
export function createCheckoutThreadReadPort(
  deps: Pick<CheckoutThreadLifecycleDeps, "readThread" | "listThreads" | "readTranscript">,
): ThreadReadToolPort {
  const resolveThread = (callerThreadId: string, reference: string | undefined) =>
    resolveCheckoutThread(deps.readThread, callerThreadId, reference);
  return {
    search: async (input) => {
      const needle = input.query.toLowerCase();
      const limit = Math.min(50, Math.max(1, input.limit ?? 20));
      const caller = resolveThread(input.callerThreadId, undefined);
      const candidates = deps.listThreads().filter((thread) => {
        if (thread.lifecycle !== "active") return false;
        if (input.projectId !== undefined && String(thread.projectId) !== input.projectId) {
          return false;
        }
        if (
          input.projectId === undefined &&
          caller !== undefined &&
          String(thread.projectId) !== String(caller.projectId)
        ) {
          return false;
        }
        return true;
      });
      // Newest first, so the limit keeps the most recent matches: the merged
      // search with Work's threads sorts this way, and a cut taken in stored
      // order could drop a newer match for an older one.
      candidates.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
      const matches: Array<Record<string, unknown>> = [];
      for (const thread of candidates) {
        const reference = `${String(thread.id)}@${String(thread.projectId)}`;
        const isSelf = caller !== undefined && String(thread.id) === String(caller.id);
        if (!isSelf && input.admitCandidate !== undefined && !input.admitCandidate(reference)) {
          continue;
        }
        const meta =
          `${thread.title} ${thread.deliveryTarget.branchIntent} ${thread.deliveryTarget.proposedBaseRepository}`.toLowerCase();
        let matchedBy = meta.includes(needle) ? "metadata" : undefined;
        let excerpt: string | undefined;
        if (matchedBy === undefined) {
          const mayReadText =
            isSelf ||
            input.canReadTranscript === undefined ||
            (await input.canReadTranscript(reference));
          if (!mayReadText) continue;
          // Search reads the turns a `#thread` mention quotes, not the whole
          // history: every stored part is a database read, and a search walks
          // every candidate thread.
          const transcript = deps.readTranscript(
            thread.id,
            "messages",
            MAX_THREAD_MENTION_TRANSCRIPT_ENTRIES,
          );
          const hit = transcript?.find(
            (entry) => entry.kind !== "withheld" && entry.text.toLowerCase().includes(needle),
          );
          if (hit !== undefined) {
            matchedBy = "message";
            excerpt = hit.text.slice(0, 240);
          }
        }
        if (matchedBy === undefined) continue;
        matches.push({
          reference,
          title: thread.title,
          branch: thread.deliveryTarget.branchIntent,
          matchedBy,
          ...(excerpt === undefined ? {} : { excerpt }),
          updatedAt: thread.updatedAt,
        });
        if (matches.length >= limit) break;
      }
      return ok({
        status: "searched",
        query: input.query,
        total: matches.length,
        threads: matches,
      });
    },

    readPaginated: async (input) => {
      const thread = resolveThread(input.callerThreadId, input.reference);
      if (thread === undefined) return fail("thread-not-found", "Target thread not found.");
      const reference = `${String(thread.id)}@${String(thread.projectId)}`;
      const view = input.view ?? "messages";
      const all = deps.readTranscript(thread.id, view);
      if (all === undefined) {
        return fail("thread-unreadable", "That thread is too long to page.");
      }
      return pageTranscript({
        reference,
        title: thread.title,
        entries:
          view === "activity"
            ? all
            : all.filter(
                (entry) =>
                  entry.role === "user" || entry.role === "assistant" || entry.kind === "withheld",
              ),
        input,
      });
    },
  };
}

/**
 * Implements `ThreadLifecycleToolPort` for checkout threads by delegating directly
 * to Octant's authoritative Code commands, queue service, pending-request
 * reader, worktree metadata, and structured output store.
 */
export function createCheckoutThreadLifecyclePort(
  deps: CheckoutThreadLifecycleDeps,
): ThreadLifecycleToolPort {
  const resolveThread = (callerThreadId: string, reference: string | undefined) =>
    resolveCheckoutThread(deps.readThread, callerThreadId, reference);
  const reads = createCheckoutThreadReadPort(deps);

  const callerOf = (callerThreadId: string): ActingCaller | undefined => {
    const outside = deps.outsideCaller;
    if (outside !== undefined && outside.threadId === callerThreadId) {
      return {
        id: outside.threadId,
        projectId: outside.projectId,
        ...(outside.fromComputer === undefined ? {} : { fromComputer: outside.fromComputer }),
      };
    }
    const own = resolveThread(callerThreadId, undefined);
    if (own === undefined) return undefined;
    const coordinatorThreadId = directorOf(own);
    return {
      id: String(own.id),
      projectId: String(own.projectId),
      ...(coordinatorThreadId === undefined ? {} : { coordinatorThreadId }),
      ...(own.coordinatorDirection === undefined
        ? {}
        : { coordinatorDirection: own.coordinatorDirection }),
    };
  };

  // A target in another Project reaches here only after the tool admitted it
  // with `siblingThreadActionable`: the window reaches that Project, its
  // provider rule admits the caller, and its person left agents from other
  // Projects on.
  const resolveTarget = (
    callerThreadId: string,
    reference: string | undefined,
  ):
    | { readonly ok: true; readonly caller: ActingCaller; readonly target: ThreadWithCheckout }
    | { readonly ok: false; readonly response: ThreadLifecycleToolOutcome } => {
    const caller = callerOf(callerThreadId);
    if (caller === undefined) {
      return { ok: false, response: fail("thread-not-found", "Caller thread not found.") };
    }
    const target = resolveThread(callerThreadId, reference);
    if (target === undefined) {
      return { ok: false, response: fail("thread-not-found", "Target thread not found.") };
    }
    return { ok: true, caller, target };
  };

  /**
   * Why a coordinator may not send this worker anything now. Reads the pair
   * once here and again at each call, since the person can change the scope or
   * hand the thread back while an approval is open or a file is read.
   */
  const contentCheck = (caller: ActingCaller, target: ThreadWithCheckout) => {
    const read = () => deps.coordinatorReach?.(caller.id, String(target.id));
    const before = read();
    const direction = () => {
      const [from, to] = [caller.id, String(target.id)].map((id) =>
        deps.readThread(decodeThreadId(id)),
      );
      return from === undefined || to === undefined ? undefined : directionBetween(from, to);
    };
    const under = direction();
    return (): ThreadLifecycleToolOutcome | undefined => {
      const now = read();
      if (under !== undefined && direction() !== under)
        return fail("worker-closed", THREAD_HANDED_BACK);
      return now === "closed" || (before === "directs" && now !== "directs")
        ? fail("worker-closed", WORKER_MODEL_REFUSED)
        : undefined;
    };
  };

  const recordTargetProvenance = (
    caller: ActingCaller,
    target: ThreadWithCheckout,
    referencePrefix: string,
  ): ThreadLifecycleToolOutcome | undefined => {
    if (String(target.id) === String(caller.id)) return undefined;
    if (deps.recordExternalContentIngestion === undefined) {
      return fail(
        "provenance-unavailable",
        "Agent-message provenance recording is unavailable on this host.",
      );
    }
    const ingestion = deps.recordExternalContentIngestion({
      threadId: String(target.id),
      provenance: { origin: "external-content", sourceLabel: "agent-message" },
      contentReference: `${referencePrefix}-${deps.uuid()}`,
      correlationId: deps.uuid(),
      authorized: true,
    });
    if (ingestion.kind !== "recorded" && ingestion.kind !== "already-recorded") {
      return fail(
        "provenance-refused",
        "Could not record outside-content provenance on the target thread before delivery.",
      );
    }
    return undefined;
  };

  const prepareAgentAuthoredPrompt = (input: {
    readonly caller: ActingCaller;
    readonly target: ThreadWithCheckout;
    readonly body: string;
    readonly referencePrefix: string;
    /** The person was shown this very text and approved it, as Strict asks. */
    readonly confirmed?: boolean;
    readonly suffix?: string;
  }):
    | { readonly ok: true; readonly text: string; readonly sender: MessageSender }
    | { readonly ok: false; readonly response: ThreadLifecycleToolOutcome } => {
    const provenanceError = recordTargetProvenance(
      input.caller,
      input.target,
      input.referencePrefix,
    );
    if (provenanceError !== undefined) {
      return { ok: false, response: provenanceError };
    }
    const prompt = agentAuthoredPrompt({
      callerThreadId: input.caller.id,
      callerProjectId: input.caller.projectId,
      ...(input.caller.fromComputer === undefined
        ? {}
        : { fromComputer: input.caller.fromComputer }),
      targetProjectId: String(input.target.projectId),
      sentAt: deps.clock(),
      body: input.body,
      ...(input.suffix === undefined ? {} : { suffix: input.suffix }),
    });
    return {
      ok: true,
      text: prompt.text,
      sender: {
        ...agentMessageSender(input.caller, input.target, prompt.textAt),
        ...(input.confirmed === true ? { confirmedByPerson: true as const } : {}),
      },
    };
  };

  // Octant's own thread actions ask only under Strict; outside it the turn's
  // level already holds what the agent may do. A launch that names a level
  // above the caller's asks at every level instead (see `launch`).
  const requireApproval = async (
    callerThreadId: string,
    ask: boolean,
    summary: string,
    signal?: AbortSignal,
  ): Promise<ThreadLifecycleToolOutcome | undefined> => {
    if (!ask) return undefined;
    if (deps.askApproval === undefined) {
      return fail("approval-unavailable", "Human confirmation is required for this action.");
    }
    const trimmed = summary.trim();
    if (
      trimmed === "" ||
      new TextEncoder().encode(trimmed).byteLength > MAX_CODE_OPERATION_SUMMARY_BYTES
    ) {
      return fail(
        "approval-too-large",
        "This action's details are too long to show whole in the approval, and an approval never covers text the person cannot read. Shorten the text (about 1.5 KB together) and ask again.",
      );
    }
    const answer = await deps.askApproval(decodeThreadId(callerThreadId), trimmed, signal);
    if (answer !== "approved") {
      return fail(
        `action-${answer}`,
        answer === "denied" ? "The person declined this action." : "The action was not approved.",
      );
    }
    return undefined;
  };

  const queueScopeOf = (threadId: ThreadId): ThreadMessageQueueScope => ({
    mode: THREAD_ROUTE.checkout,
    threadId: decodeMentionableThreadId(String(threadId)),
  });

  return {
    search: reads.search,
    readPaginated: reads.readPaginated,

    launch: async (input, signal) => {
      const caller = resolveThread(input.callerThreadId, undefined);
      if (caller === undefined) return fail("thread-not-found");
      const paired = pairLaunchModels(input.threads, caller, deps.providerModels?.() ?? []);
      if (!paired.ok) return fail("invalid-input", paired.message);
      const threads: Array<ThreadLaunchSpec> = [];
      for (const spec of paired.threads) {
        if (spec.reasoning !== undefined || spec.options !== undefined) {
          const targetProviderId = (spec.providerInstanceId ??
            String(caller.providerInstanceId)) as ProviderInstanceId;
          const targetModelId = (spec.modelId ?? String(caller.modelId)) as ProviderModelId;
          const declaredOptions = deps.readModelOptions?.(targetProviderId, targetModelId);
          const resolvedOpt = resolveOrchestrationModelOptionValues({
            declaredOptions,
            modelId: String(targetModelId),
            reasoning: spec.reasoning,
            options: spec.options,
          });
          if (!resolvedOpt.ok) {
            return fail(resolvedOpt.reason, `"${spec.title}": ${resolvedOpt.message}`);
          }
          threads.push({
            ...spec,
            ...(resolvedOpt.modelOptionValues === undefined
              ? {}
              : { modelOptionValues: resolvedOpt.modelOptionValues }),
          });
        } else {
          threads.push(spec);
        }
      }
      // A thread with no level named starts at the level the caller's turn
      // runs at now, never the wider one its thread may store.
      const callerLevel = input.posture === "plan" ? caller.executionPolicy : input.posture;
      const levels: Array<ThreadWithCheckout["executionPolicy"]> = [];
      for (const spec of threads) {
        const level = spec.level ?? callerLevel;
        if (
          level !== "approval-gated" &&
          level !== "auto-accept-edits" &&
          level !== "full-access"
        ) {
          return fail(
            "invalid-input",
            "With a checkout, level is approval-gated, auto-accept-edits, or full-access.",
          );
        }
        levels.push(level);
      }
      // Starting a thread above the caller's level lowers a guardrail, which
      // the journal records with who allowed it: that launch asks at every
      // level, and nothing starts on a decline.
      const raisesLevel = levels.some((level) => accessPosturesAbove(callerLevel).includes(level));
      const summaryLines: string[] = [`Launch ${threads.length} new thread(s)?`];
      for (const [index, spec] of threads.entries()) {
        const effectiveLevel = levels[index] ?? callerLevel;
        const levelLabel = `${accessLevelName(effectiveLevel)}${effectiveLevel === "full-access" ? " (unattended)" : ""}`;
        const parts = [`- "${spec.title}" [access: ${levelLabel}`];
        if (spec.workspaceStrategy !== undefined) {
          const ws = spec.workspaceStrategy;
          const wsDetail =
            ws.type === "worktree" && ws.branch !== undefined
              ? `worktree:${ws.branch}`
              : ws.type === "existing_worktree" && ws.worktreePath !== undefined
                ? `existing_worktree:${ws.worktreePath}`
                : ws.type;
          parts.push(`workspace: ${wsDetail}`);
        }
        if (spec.modelId !== undefined) parts.push(`model: ${spec.modelId}`);
        if (spec.outputSchema !== undefined) parts.push("structured output");
        summaryLines.push(`${parts.join(", ")}]`);
        if (spec.message !== undefined && spec.message.trim().length > 0) {
          summaryLines.push(`  Message: ${spec.message}`);
        }
      }
      const gate = await requireApproval(
        input.callerThreadId,
        input.strict || raisesLevel,
        summaryLines.join("\n"),
        signal,
      );
      if (gate !== undefined) return gate;
      const launched: Array<Record<string, unknown>> = [];
      for (const [index, spec] of threads.entries()) {
        const created = await launchOneCheckoutThread({
          deps,
          windowId: input.windowId,
          caller,
          spec,
          executionPolicy: levels[index] ?? callerLevel,
          confirmed: input.strict || raisesLevel,
          signal,
        });
        launched.push(created);
      }
      const failedCount = launched.filter(
        (entry) => entry.status === "failed" || entry.status === "start-failed",
      ).length;
      const status =
        failedCount === 0 ? "launched" : failedCount === launched.length ? "failed" : "partial";
      return ok({ status, threads: launched });
    },

    sendDirect: async (input, signal) => {
      const resolved = resolveTarget(input.callerThreadId, input.reference);
      if (!resolved.ok) return resolved.response;
      const { caller, target } = resolved;
      const closed = contentCheck(caller, target);
      if (input.freshContext === true && (input.mode === "queue" || input.mode === "steer")) {
        return fail(
          "fresh-context-requires-direct-turn",
          "freshContext cannot be queued or steered; use mode: 'auto' on an idle thread or mode: 'restart'.",
        );
      }
      if (input.outputSchema !== undefined) {
        if (deps.structuredOutputs === undefined) {
          return fail(
            "structured-output-unavailable",
            "Structured output submission is unavailable on this host.",
          );
        }
        if (input.mode === "queue" || input.mode === "steer") {
          return fail(
            "output-schema-requires-direct-turn",
            "outputSchema cannot be queued or steered; send directly to an idle thread or pass mode: 'restart'.",
          );
        }
        // A workflow step's turn holds this thread's output until its end is recorded.
        if (deps.structuredOutputs.isHeld(String(target.id))) {
          return fail(
            "output-busy",
            "A workflow step is waiting for this thread's output. Send again once the step ends.",
          );
        }
      }
      const modeParts: string[] = [input.mode];
      if (input.freshContext === true) modeParts.push("fresh context");
      if (input.outputSchema !== undefined) {
        modeParts.push(
          input.freshContext === true
            ? "structured output"
            : "structured output; may hand off session tools",
        );
      }
      const gate = await requireApproval(
        input.callerThreadId,
        input.strict,
        `Send message (${modeParts.join(", ")}) to thread "${target.title}"?\n\n${input.message}`,
        signal,
      );
      if (gate !== undefined) return gate;
      const refused = closed();
      if (refused !== undefined) return refused;

      const prepared = prepareAgentAuthoredPrompt({
        caller,
        target,
        body: input.message,
        referencePrefix: "agent-thread-send",
        confirmed: input.strict,
        ...(input.outputSchema === undefined
          ? {}
          : {
              suffix: `Submit your final structured result using octant_submit_output matching this JSON Schema:\n${JSON.stringify(input.outputSchema)}`,
            }),
      });
      if (!prepared.ok) return prepared.response;
      const promptText = prepared.text;

      if (input.mode === "restart") {
        await deps
          .executeCodeOperation(input.windowId, {
            kind: "cancel-provider-turn",
            operationId: decodeCodeOperationId(deps.uuid()),
            threadId: target.id,
            checkoutId: target.checkoutId,
          })
          .catch(() => undefined);
      }

      if (
        (input.mode === "queue" || input.mode === "steer") &&
        deps.queue !== undefined &&
        input.freshContext !== true &&
        input.outputSchema === undefined
      ) {
        const scope = queueScopeOf(target.id);
        const snap = await deps.queue.read(scope);
        const refusedNow = closed();
        if (refusedNow !== undefined) return refusedNow;
        const messageId = decodeQueueMessageId(deps.uuid());
        const queued = await deps.queue.execute(
          {
            kind: "enqueue",
            scope,
            requestId: decodeQueueRequestId(deps.uuid()),
            expectedVersion: decodeAggregateVersion(snap.version),
            messageId,
            payload: { mode: THREAD_ROUTE.checkout, prompt: promptText },
            ...(input.mode === "queue" ? { timing: "next-turn" as const } : {}),
          },
          prepared.sender,
        );
        const queueFailure = refuseFailedQueueOutcome(queued);
        if (queueFailure !== undefined) return queueFailure;
        return ok({
          status: input.mode === "steer" ? "steered" : "queued",
          reference: `${String(target.id)}@${String(target.projectId)}`,
          messageId: String(messageId),
          queue: queueMutationReceipt(queued),
        });
      }

      const prompt = await deps.stagePrompt(input.windowId, target.id, promptText);
      const refusedNow = closed();
      if (refusedNow !== undefined) return refusedNow;
      // Again after the awaits above: a step may have claimed the thread meanwhile.
      if (input.outputSchema !== undefined && deps.structuredOutputs?.isHeld(String(target.id))) {
        return fail(
          "output-busy",
          "A workflow step is waiting for this thread's output. Send again once the step ends.",
        );
      }
      const previousStructuredOutput =
        input.outputSchema !== undefined
          ? deps.structuredOutputs?.read(String(target.id))
          : undefined;
      if (input.outputSchema !== undefined) {
        deps.structuredOutputs?.expect(String(target.id), input.outputSchema);
      }
      let started: CodeOperationResult;
      try {
        // Requesting structured output adds `octant_submit_output` to the target
        // thread's tool catalog. Pass `toolCatalogHandoff: true` when reusing
        // prior context so immutable-catalog providers (e.g. Codex) perform an
        // authorized journaled context handoff instead of parking on `tools-changed`.
        started = await deps.executeCodeOperation(
          input.windowId,
          {
            kind: "start-provider-turn",
            operationId: decodeCodeOperationId(deps.uuid()),
            threadId: target.id,
            checkoutId: target.checkoutId,
            sessionId: decodeProviderSessionId(deps.uuid()),
            prompt,
            ...(input.freshContext === true
              ? { freshContext: true }
              : input.outputSchema !== undefined
                ? { toolCatalogHandoff: true }
                : {}),
          },
          { sender: prepared.sender },
        );
      } catch (error) {
        if (input.outputSchema !== undefined) {
          deps.structuredOutputs?.restore(String(target.id), previousStructuredOutput);
        }
        throw error;
      }
      if (started.kind === "operation-failed") {
        if (input.outputSchema !== undefined) {
          deps.structuredOutputs?.restore(String(target.id), previousStructuredOutput);
        }
        // When mode is auto and a turn is already active, fall back to enqueueing
        // unless freshContext or outputSchema was requested (queued messages do not
        // carry fresh-session resets or tool-catalog handoffs).
        if (
          input.mode === "auto" &&
          deps.queue !== undefined &&
          input.freshContext !== true &&
          input.outputSchema === undefined
        ) {
          const scope = queueScopeOf(target.id);
          const snap = await deps.queue.read(scope);
          const refusedLate = closed();
          if (refusedLate !== undefined) return refusedLate;
          const messageId = decodeQueueMessageId(deps.uuid());
          const queued = await deps.queue.execute(
            {
              kind: "enqueue",
              scope,
              requestId: decodeQueueRequestId(deps.uuid()),
              expectedVersion: decodeAggregateVersion(snap.version),
              messageId,
              payload: { mode: THREAD_ROUTE.checkout, prompt: promptText },
              timing: "next-turn",
            },
            prepared.sender,
          );
          const queueFailure = refuseFailedQueueOutcome(queued);
          if (queueFailure !== undefined) return queueFailure;
          return ok({
            status: "queued",
            reference: `${String(target.id)}@${String(target.projectId)}`,
            messageId: String(messageId),
            queue: queueMutationReceipt(queued),
          });
        }
        return fail(started.failure.category, started.failure.message);
      }
      return ok({
        status: "sent",
        mode: input.mode,
        reference: `${String(target.id)}@${String(target.projectId)}`,
        ...(input.freshContext === true ? { freshContext: true } : {}),
        ...(input.outputSchema !== undefined && input.freshContext !== true
          ? { toolCatalogHandoff: true }
          : {}),
      });
    },

    interrupt: async (input, signal) => {
      const resolved = resolveTarget(input.callerThreadId, input.reference);
      if (!resolved.ok) return resolved.response;
      const { target } = resolved;
      const gate = await requireApproval(
        input.callerThreadId,
        input.strict,
        `Interrupt active turn on thread "${target.title}"?`,
        signal,
      );
      if (gate !== undefined) return gate;
      const result = await deps.executeCodeOperation(input.windowId, {
        kind: "cancel-provider-turn",
        operationId: decodeCodeOperationId(deps.uuid()),
        threadId: target.id,
        checkoutId: target.checkoutId,
      });
      if (result.kind === "operation-failed") {
        return fail(result.failure.category, result.failure.message);
      }
      return ok({
        status: "interrupted",
        reference: `${String(target.id)}@${String(target.projectId)}`,
        resultKind: result.kind,
      });
    },

    organize: async (input, signal) => {
      const resolved = resolveTarget(input.callerThreadId, input.reference);
      if (!resolved.ok) return resolved.response;
      const { target } = resolved;
      const pin = input.action === "pin" || input.action === "unpin";
      if (pin && target.lifecycle !== "active")
        return fail("thread-not-found", "Target thread is not active.");
      // Nobody is asked to approve what the host then refuses.
      const refusal = input.action === "archive" ? deps.agentEndingRefusal?.(target.id) : undefined;
      if (refusal !== undefined) return fail("organize-failed", refusal);
      const gate = await requireApproval(
        input.callerThreadId,
        input.strict,
        `Run "${input.action}" on thread "${target.title}"?`,
        signal,
      );
      if (gate !== undefined) return gate;
      if (pin && (signal?.aborted || input.mayPin?.() === false)) {
        return fail("unauthorized", "This action is no longer available.");
      }

      if (input.action === "mark-unread") {
        await deps.onUnreadMarked?.(target.id);
        return ok({
          status: "organized",
          action: "mark-unread",
          reference: `${String(target.id)}@${String(target.projectId)}`,
        });
      }

      const command: CheckoutThreadCommand | undefined = pin
        ? {
            kind: THREAD_COMMAND.checkout.pin,
            threadId: target.id,
            expectedVersion: target.version,
            pinned: input.action === "pin",
          }
        : input.action === "snooze"
          ? ({
              kind: THREAD_COMMAND.checkout.snooze,
              threadId: target.id,
              expectedVersion: target.version,
              until: input.snoozedUntil,
            } as CheckoutThreadCommand)
          : input.action === "unsnooze"
            ? {
                kind: THREAD_COMMAND.checkout.wake,
                threadId: target.id,
                expectedVersion: target.version,
              }
            : input.action === "settle"
              ? {
                  kind: THREAD_COMMAND.checkout.complete,
                  threadId: target.id,
                  expectedVersion: target.version,
                }
              : input.action === "unsettle"
                ? {
                    kind: THREAD_COMMAND.checkout.reopen,
                    threadId: target.id,
                    expectedVersion: target.version,
                  }
                : input.action === "archive" || input.action === "unarchive"
                  ? {
                      kind: THREAD_COMMAND.checkout.changeLifecycle,
                      threadId: target.id,
                      expectedVersion: target.version,
                      lifecycle: input.action === "archive" ? "archived" : "active",
                    }
                  : undefined;
      if (command === undefined) return fail("invalid-organize-action");
      try {
        // Under Strict the person just approved this very action, so it is
        // theirs. Without it nobody was asked.
        const unasked = input.strict ? undefined : ({ agentUnasked: true } as const);
        await deps.executeCheckoutThreadCommand(
          input.windowId,
          command,
          signal,
          input.action === "settle"
            ? { settledBy: "agent", ...unasked }
            : input.action === "archive"
              ? { archivedBy: "agent", ...unasked }
              : undefined,
        );
      } catch (error) {
        return fail("organize-failed", error instanceof Error ? error.message : "Failed.");
      }
      return ok({
        status: "organized",
        action: input.action,
        reference: `${String(target.id)}@${String(target.projectId)}`,
        ...(input.action === "settle" && target.autoSettle === "never"
          ? { note: NEVER_SETTLE_NOTE }
          : {}),
      });
    },

    update: async (input, signal) => {
      const resolved = resolveTarget(input.callerThreadId, input.reference);
      if (!resolved.ok) return resolved.response;
      const { target } = resolved;
      if (input.action === "rename" && input.title === undefined) {
        return fail("invalid-input", "title is required for rename.");
      }
      if (input.action === "regenerate-title" && deps.regenerateTitle === undefined) {
        return fail(
          "regenerate-title-unavailable",
          "Automatic title regeneration is unavailable on this host.",
        );
      }
      const gate = await requireApproval(
        input.callerThreadId,
        input.strict,
        input.action === "regenerate-title"
          ? `Regenerate title for thread "${target.title}"?`
          : `Rename thread "${target.title}" to "${input.title ?? ""}"?`,
        signal,
      );
      if (gate !== undefined) return gate;
      if (input.action === "regenerate-title") {
        // The generator calls a provider and the rename can meet a newer
        // version; either failure comes back as a refusal, as Work's does.
        let nextTitle: string | undefined;
        try {
          nextTitle = await deps.regenerateTitle?.(input.windowId, target.id);
        } catch (error) {
          return fail(
            "update-failed",
            error instanceof Error ? error.message : "The title could not be regenerated.",
          );
        }
        if (nextTitle === undefined || nextTitle.trim().length === 0) {
          return fail(
            "regenerate-title-unavailable",
            "Could not regenerate a title for this thread.",
          );
        }
        // The generator returns the title and renames nothing, so the thread
        // takes it through the same command a person's rename uses.
        const current = deps.readThread(target.id) ?? target;
        try {
          await deps.executeCheckoutThreadCommand(
            input.windowId,
            {
              kind: THREAD_COMMAND.checkout.rename,
              threadId: current.id,
              expectedVersion: current.version,
              title: nextTitle.trim(),
            },
            signal,
          );
        } catch (error) {
          return fail(
            "update-failed",
            error instanceof Error ? error.message : "The thread could not be renamed.",
          );
        }
        return ok({
          status: "updated",
          action: "regenerate-title",
          reference: `${String(target.id)}@${String(target.projectId)}`,
          ...(String(target.id) === String(resolved.caller.id) ? { title: nextTitle } : {}),
        });
      }
      if (input.title === undefined) return fail("invalid-input", "title is required for rename.");
      await deps.executeCheckoutThreadCommand(
        input.windowId,
        {
          kind: THREAD_COMMAND.checkout.rename,
          threadId: target.id,
          expectedVersion: target.version,
          title: input.title,
        },
        signal,
      );
      return ok({
        status: "updated",
        action: "rename",
        reference: `${String(target.id)}@${String(target.projectId)}`,
        title: input.title,
      });
    },

    configure: async (input, signal) => {
      if (input.modelSelection === undefined) {
        const target = resolveThread(input.callerThreadId, input.reference);
        if (target === undefined) return fail("thread-not-found");
        return ok({
          status: "read",
          reference: `${String(target.id)}@${String(target.projectId)}`,
          providerInstanceId: String(target.providerInstanceId),
          modelId: String(target.modelId),
          ...(target.modelOptionValues === undefined
            ? {}
            : { modelOptionValues: target.modelOptionValues }),
          executionPolicy: target.executionPolicy,
          permissionPersistence: target.permissionPersistence,
        });
      }
      const resolved = resolveTarget(input.callerThreadId, input.reference);
      if (!resolved.ok) return resolved.response;
      const { target } = resolved;
      let rawProviderId = input.modelSelection.providerInstanceId;
      if (rawProviderId !== undefined && deps.providerModels !== undefined) {
        const matched = resolveProviderInstanceIdentifier(rawProviderId, deps.providerModels());
        if (matched === "ambiguous") {
          return fail(
            "invalid-input",
            `Multiple providers match "${rawProviderId}"; pass its exact providerInstanceId.`,
          );
        }
        if (matched !== undefined) rawProviderId = matched.providerInstanceId;
      }
      const providerInstanceId = (rawProviderId ??
        String(target.providerInstanceId)) as ProviderInstanceId;
      const modelId = input.modelSelection.modelId as ProviderModelId;
      let requestedReasoning: string | undefined;
      let nextModelOptionValues: ThreadWithCheckout["modelOptionValues"] | undefined;
      if (
        input.modelSelection.reasoning !== undefined ||
        input.modelSelection.options !== undefined
      ) {
        if (
          input.modelSelection.reasoning !== undefined &&
          input.modelSelection.reasoning.trim().length === 0
        ) {
          return fail("invalid-input", "modelSelection.reasoning must be non-empty.");
        }
        if (deps.readModelOptions === undefined) {
          return fail(
            "reasoning-unsupported",
            "Model option resolution is unavailable on this host.",
          );
        }
        const sameModel =
          String(providerInstanceId) === String(target.providerInstanceId) &&
          String(modelId) === String(target.modelId);
        const resolvedOption = resolveOrchestrationModelOptionValues({
          declaredOptions: deps.readModelOptions(providerInstanceId, modelId),
          modelId: String(modelId),
          reasoning: input.modelSelection.reasoning,
          options: input.modelSelection.options,
          baseOptions: sameModel ? target.modelOptionValues : undefined,
        });
        if (!resolvedOption.ok) {
          return fail(resolvedOption.reason, resolvedOption.message);
        }
        requestedReasoning = resolvedOption.reasoning;
        nextModelOptionValues = resolvedOption.modelOptionValues;
      }
      const modelRefusal = deps.modelRule?.(String(target.id), { providerInstanceId, modelId });
      if (modelRefusal !== undefined) return fail("model-not-allowed", modelRefusal.message);
      const gate = await requireApproval(
        input.callerThreadId,
        input.strict,
        `Change model on thread "${target.title}" to ${input.modelSelection.modelId}${
          requestedReasoning === undefined ? "" : ` (reasoning: ${requestedReasoning})`
        }?`,
        signal,
      );
      if (gate !== undefined) return gate;
      try {
        await deps.executeCheckoutThreadCommand(
          input.windowId,
          {
            kind: THREAD_COMMAND.checkout.changeProvider,
            threadId: target.id,
            expectedVersion: target.version,
            providerInstanceId,
            modelId,
            ...(nextModelOptionValues === undefined
              ? {}
              : { modelOptionValues: nextModelOptionValues }),
          },
          signal,
        );
      } catch (error) {
        return fail(
          "configure-failed",
          error instanceof Error ? error.message : "Could not configure thread model.",
        );
      }
      return ok({
        status: "configured",
        reference: `${String(target.id)}@${String(target.projectId)}`,
        modelId: input.modelSelection.modelId,
        providerInstanceId: String(providerInstanceId),
        ...(requestedReasoning === undefined ? {} : { reasoning: requestedReasoning }),
        ...(nextModelOptionValues === undefined
          ? {}
          : { modelOptionValues: nextModelOptionValues }),
      });
    },

    transfer: async (input, signal) => {
      if (input.action === "status") {
        const target = resolveThread(input.callerThreadId, input.reference);
        if (target === undefined) return fail("thread-not-found");
        return ok({
          status: "read",
          reference: `${String(target.id)}@${String(target.projectId)}`,
          ...(target.forkedFrom === undefined
            ? {}
            : { forkedFromThreadId: String(target.forkedFrom.threadId) }),
        });
      }
      const resolved = resolveTarget(input.callerThreadId, input.reference);
      if (!resolved.ok) return resolved.response;
      const { caller, target } = resolved;
      if (deps.coordinatorReach?.(caller.id, String(target.id)) === "directs") {
        return fail(
          "cross-project-refused",
          "A worker in another Project cannot be forked or merged back from here. Start new work there with operation start.",
        );
      }
      const resolveCompletedOperationId = (
        threadId: ThreadId,
        requestedId: string | undefined,
      ): string | undefined => {
        const turns = deps.readCompletedOperations?.(threadId) ?? [];
        const completed = turns.filter((turn) => turn.status === "completed");
        if (requestedId !== undefined) {
          const exact = completed.find((turn) => turn.operationId === requestedId);
          return exact?.operationId;
        }
        return completed.at(-1)?.operationId;
      };
      if (input.action === "fork") {
        const throughOperationId = resolveCompletedOperationId(target.id, input.throughOperationId);
        if (throughOperationId === undefined) {
          return fail(
            "point-unavailable",
            "No completed turn is available on the source thread to fork from.",
          );
        }
        const gate = await requireApproval(
          input.callerThreadId,
          input.strict,
          `Fork thread "${target.title}" into a new thread?`,
          signal,
        );
        if (gate !== undefined) return gate;
        const forkThreadId = decodeThreadId(deps.uuid());
        const forkCommand: Extract<
          CheckoutThreadCommand,
          { readonly kind: typeof THREAD_COMMAND.checkout.fork }
        > = {
          kind: THREAD_COMMAND.checkout.fork,
          threadId: forkThreadId,
          sourceThreadId: target.id,
          throughOperationId,
          title: (input.title?.trim() || `${target.title} (fork)`) as Extract<
            CheckoutThreadCommand,
            { readonly kind: typeof THREAD_COMMAND.checkout.fork }
          >["title"],
        };
        const result = await deps.executeCheckoutThreadCommand(input.windowId, forkCommand, signal);
        return ok({
          status: "forked",
          reference: `${String(forkThreadId)}@${String(target.projectId)}`,
          threadId: String(forkThreadId),
          throughOperationId,
          resultKind: result.kind,
        });
      }
      // merge-back
      if (target.forkedFrom === undefined) {
        return fail(
          "not-a-fork",
          "Only a forked thread can merge context back into its source thread.",
        );
      }
      const sourceThread = deps.readThread(target.forkedFrom.threadId);
      if (sourceThread === undefined) {
        return fail(
          "source-thread-not-found",
          "The source thread this fork originated from is unavailable.",
        );
      }
      // A fork's source stands in the fork's own Project, which may be
      // another Project than the caller's.
      if (String(sourceThread.projectId) !== String(target.projectId)) {
        return fail(
          "cross-project-refused",
          "A thread can only merge context back inside its own Project.",
        );
      }
      if (input.targetReference !== undefined) {
        const requestedDest = resolveThread(input.callerThreadId, input.targetReference);
        if (requestedDest === undefined) {
          return fail(
            "target-thread-not-found",
            "targetReference must name a valid target thread.",
          );
        }
        if (String(requestedDest.id) !== String(target.forkedFrom.threadId)) {
          return fail(
            "invalid-merge-destination",
            `This forked thread can only merge back into its source thread ${String(sourceThread.id)}@${String(sourceThread.projectId)}.`,
          );
        }
      }
      const throughOperationId = resolveCompletedOperationId(target.id, input.throughOperationId);
      if (throughOperationId === undefined) {
        return fail("point-unavailable", "No completed fork turn is available to merge back.");
      }
      const gate = await requireApproval(
        input.callerThreadId,
        input.strict,
        `Merge context from "${target.title}" back into "${sourceThread.title}"?`,
        signal,
      );
      if (gate !== undefined) return gate;
      const merged = await deps.executeCheckoutThreadCommand(
        input.windowId,
        {
          kind: THREAD_COMMAND.checkout.mergeForkContext,
          threadId: target.id,
          throughOperationId,
        },
        signal,
      );
      if (merged.kind === "fork-context-merge" && merged.outcome.status === "refused") {
        return fail(
          merged.outcome.reason,
          merged.outcome.message ?? "Fork merge-back was refused.",
        );
      }
      return ok({
        status: "merged-back",
        targetReference: `${String(sourceThread.id)}@${String(sourceThread.projectId)}`,
        throughOperationId,
        resultKind: merged.kind,
      });
    },

    queue: async (input, signal) => {
      if (deps.queue === undefined) return fail("queue-unavailable");
      const isRead = input.action === "list" || input.action === "read";
      const scoped = isRead ? undefined : resolveTarget(input.callerThreadId, input.reference);
      if (scoped !== undefined && !scoped.ok) return scoped.response;
      const target =
        scoped !== undefined && scoped.ok
          ? scoped.target
          : resolveThread(input.callerThreadId, input.reference);
      if (target === undefined) return fail("thread-not-found");
      const caller = scoped !== undefined && scoped.ok ? scoped.caller : undefined;
      const closed = caller === undefined ? undefined : contentCheck(caller, target);
      const scope = queueScopeOf(target.id);
      const snapshot = await deps.queue.read(scope);
      if (input.action === "list") {
        const offset = Math.max(0, input.cursor ?? 0);
        const limit = Math.min(50, Math.max(1, input.limit ?? 20));
        return ok({
          status: "listed",
          reference: `${String(target.id)}@${String(target.projectId)}`,
          version: snapshot.version,
          paused: snapshot.paused,
          items: snapshot.items.slice(offset, offset + limit).map((item) => ({
            id: String(item.messageId),
            status: item.status,
            waitsForNextTurn: item.waitsForNextTurn === true,
            steering: item.steering === true,
            textPreview: (item.payload?.prompt ?? "").slice(0, 200),
            createdAt: item.createdAt,
          })),
        });
      }
      if (input.action === "read") {
        const found = snapshot.items.find((item) => String(item.messageId) === input.queuedId);
        if (found === undefined) return fail("queued-item-not-found");
        const fullPrompt = found.payload?.prompt ?? "";
        const buildQueueRead = (text: string) => ({
          status: "read",
          id: String(found.messageId),
          statusName: found.status,
          text,
          ...(text.length < fullPrompt.length ? { truncated: true } : {}),
          createdAt: found.createdAt,
        });
        const fitted = fitTextToFramedBudget(fullPrompt, 16_000, buildQueueRead);
        return ok(buildQueueRead(fitted.text));
      }
      if (input.queuedId === undefined) return fail("invalid-input", "queuedId is required.");
      if (input.action === "edit" && (input.text === undefined || input.text.trim().length === 0)) {
        return fail("invalid-input", "text is required for queue edit.");
      }
      const queueSummary =
        input.action === "edit"
          ? `Edit queued message ${input.queuedId} in "${target.title}"?\n\n${input.text ?? ""}`
          : input.action === "reorder"
            ? `Reorder queued message ${input.queuedId} in "${target.title}"${
                input.beforeId === undefined || input.beforeId === null
                  ? " to end"
                  : ` before ${input.beforeId}`
              }?`
            : `Queue action "${input.action}" on queued message ${input.queuedId} in "${target.title}"?`;
      const gate = await requireApproval(input.callerThreadId, input.strict, queueSummary, signal);
      if (gate !== undefined) return gate;
      const messageId = decodeQueueMessageId(input.queuedId);
      const base = {
        scope,
        requestId: decodeQueueRequestId(deps.uuid()),
        expectedVersion: decodeAggregateVersion(snapshot.version),
      };
      if (input.action === "edit") {
        if (input.text === undefined || input.text.trim().length === 0) {
          return fail("invalid-input", "text is required for queue edit.");
        }
        const refused = closed?.();
        if (refused !== undefined) return refused;
        const editedPrompt =
          caller === undefined
            ? input.text
            : prepareAgentAuthoredPrompt({
                caller,
                target,
                body: input.text,
                referencePrefix: "agent-queue-edit",
                confirmed: input.strict,
              });
        if (typeof editedPrompt !== "string" && !editedPrompt.ok) {
          return editedPrompt.response;
        }
        const edited = await deps.queue.execute(
          {
            kind: "edit",
            ...base,
            messageId,
            prompt: typeof editedPrompt === "string" ? editedPrompt : editedPrompt.text,
          },
          typeof editedPrompt === "string" ? undefined : editedPrompt.sender,
        );
        const queueFailure = refuseFailedQueueOutcome(edited);
        if (queueFailure !== undefined) return queueFailure;
        return ok({
          status: "edited",
          queuedId: input.queuedId,
          queue: queueMutationReceipt(edited),
        });
      }
      if (input.action === "cancel") {
        const removed = await deps.queue.execute({
          kind: "remove",
          ...base,
          messageId,
        });
        const queueFailure = refuseFailedQueueOutcome(removed);
        if (queueFailure !== undefined) return queueFailure;
        return ok({
          status: "cancelled",
          queuedId: input.queuedId,
          queue: queueMutationReceipt(removed),
        });
      }
      if (input.action === "reorder") {
        const ids = snapshot.items
          .map((entry) => entry.messageId)
          .filter((id) => String(id) !== String(messageId));
        if (input.beforeId === null || input.beforeId === undefined) {
          ids.push(messageId);
        } else {
          const idx = ids.findIndex((id) => String(id) === input.beforeId);
          if (idx < 0) ids.push(messageId);
          else ids.splice(idx, 0, messageId);
        }
        const reordered = await deps.queue.execute({
          kind: "reorder",
          ...base,
          messageIds: ids,
        });
        const queueFailure = refuseFailedQueueOutcome(reordered);
        if (queueFailure !== undefined) return queueFailure;
        return ok({
          status: "reordered",
          order: ids.map(String),
          queue: queueMutationReceipt(reordered),
        });
      }
      // promote-to-steer
      const promoted = await deps.queue.execute({
        kind: "send-now",
        ...base,
        messageId,
      });
      const queueFailure = refuseFailedQueueOutcome(promoted);
      if (queueFailure !== undefined) return queueFailure;
      return ok({
        status: "promoted",
        queuedId: input.queuedId,
        queue: queueMutationReceipt(promoted),
      });
    },

    pendingRequests: async (input, signal) => {
      if (deps.pendingRequests === undefined) return fail("pending-requests-unavailable");
      const isRead = input.action === "list" || input.action === "read";
      const scoped = isRead ? undefined : resolveTarget(input.callerThreadId, input.reference);
      if (scoped !== undefined && !scoped.ok) return scoped.response;
      const target =
        scoped !== undefined && scoped.ok
          ? scoped.target
          : resolveThread(input.callerThreadId, input.reference);
      if (target === undefined) return fail("thread-not-found");
      const caller = scoped !== undefined && scoped.ok ? scoped.caller : undefined;
      const closed = caller === undefined ? undefined : contentCheck(caller, target);
      const all = await deps.pendingRequests.listForWindow(input.windowId);
      // Security hard line: agents NEVER see or approve permission/approval cards here — ONLY user questions ("question" / "decision").
      const questions = all
        .filter(isThreadPendingRequest)
        .filter(
          (req) =>
            "threadId" in req &&
            String(req.threadId) === String(target.id) &&
            (req.kind === "question" || req.kind === "decision") &&
            !("questionnaire" in req && req.questionnaire?.personOnly === true),
        );
      const requestIdOf = (req: (typeof questions)[number]): string => {
        if ("answer" in req) {
          if ("requestId" in req.answer) return String(req.answer.requestId);
          if ("operationId" in req.answer) return String(req.answer.operationId);
        }
        return String(req.threadId);
      };
      if (input.action === "list") {
        return ok({
          status: "listed",
          reference: `${String(target.id)}@${String(target.projectId)}`,
          requests: questions.map((req) => ({
            requestId: requestIdOf(req),
            kind: req.kind,
            text: req.text,
            requestedAt: req.requestedAt,
          })),
        });
      }
      if (input.requestId === undefined) return fail("invalid-input", "requestId is required.");
      const found = questions.find((req) => requestIdOf(req) === input.requestId);
      if (found === undefined) {
        return fail(
          "request-not-found",
          "No pending user-question request with that requestId on this thread (approvals cannot be answered by agents).",
        );
      }
      if (input.action === "read") {
        return ok({ status: "read", request: found });
      }
      if (input.answers === undefined) return fail("invalid-input", "answers object is required.");
      if ("secret" in found && found.secret === true) {
        return fail(
          "secret-question-forbidden",
          "Secret questions can only be answered by the person directly in the thread.",
        );
      }
      if (deps.pendingRequests.answerQuestion === undefined) {
        return fail("pending-requests-unavailable");
      }
      const gate = await requireApproval(
        input.callerThreadId,
        input.strict,
        `Respond to pending question ${input.requestId} on thread "${target.title}"?\nAnswers: ${JSON.stringify(input.answers)}`,
        signal,
      );
      if (gate !== undefined) return gate;
      const refused = closed?.();
      if (refused !== undefined) return refused;
      if (caller !== undefined) {
        const provenanceError = recordTargetProvenance(caller, target, "agent-question-answer");
        if (provenanceError !== undefined) return provenanceError;
      }
      const res = await deps.pendingRequests.answerQuestion(
        input.windowId,
        target.id,
        input.requestId,
        input.answers,
      );
      return res.status === "answered"
        ? ok({ status: "responded", requestId: input.requestId })
        : fail("respond-refused", res.message);
    },

    attach: async (input, signal) => {
      const resolved = resolveTarget(input.callerThreadId, input.reference);
      if (!resolved.ok) return resolved.response;
      const { caller, target } = resolved;
      const closed = contentCheck(caller, target);
      const attachLines = [
        `Attach ${input.paths.length} file(s) and send a turn to "${target.title}"?`,
        ...input.paths.map((entry) => `- ${entry}`),
      ];
      if (input.message !== undefined && input.message.trim().length > 0) {
        attachLines.push("Message:", input.message);
      }
      const gate = await requireApproval(
        input.callerThreadId,
        input.strict,
        attachLines.join("\n"),
        signal,
      );
      if (gate !== undefined) return gate;
      const refused = closed();
      if (refused !== undefined) return refused;
      const checkout = await deps.readCheckoutPath(target.checkoutId, {
        windowId: input.windowId,
        thread: target,
        ...(signal === undefined ? {} : { signal }),
      });
      const root = checkout?.path ?? deps.readProjectRoot(target.projectId);
      if (root === undefined) return fail("workspace-unavailable");
      const resolvedRoot = path.resolve(root);
      let canonicalRoot: string;
      try {
        canonicalRoot = await realpath(resolvedRoot);
      } catch {
        return fail("workspace-unavailable");
      }
      const attached: Array<{
        readonly path: string;
        readonly bytes: number;
        readonly preview?: string;
      }> = [];
      for (const rawPath of input.paths) {
        const candidate = path.isAbsolute(rawPath)
          ? path.resolve(rawPath)
          : path.resolve(resolvedRoot, rawPath);
        if (candidate !== resolvedRoot && !candidate.startsWith(`${resolvedRoot}${path.sep}`)) {
          return fail(
            "path-outside-workspace",
            `Path "${rawPath}" is outside this thread's workspace.`,
          );
        }
        try {
          const canonicalCandidate = await realpath(candidate);
          if (
            canonicalCandidate !== canonicalRoot &&
            !canonicalCandidate.startsWith(`${canonicalRoot}${path.sep}`)
          ) {
            return fail(
              "path-outside-workspace",
              `Path "${rawPath}" is outside this thread's workspace.`,
            );
          }
          const info = await stat(canonicalCandidate);
          if (!info.isFile() || info.size > MAX_ATTACHMENT_BYTES) {
            return fail("invalid-attachment", `File "${rawPath}" is unreadable or exceeds 10 MiB.`);
          }
          const bytes = await readFile(canonicalCandidate);
          attached.push({
            path: path.relative(canonicalRoot, canonicalCandidate),
            bytes: bytes.byteLength,
          });
        } catch {
          return fail("file-not-found", `Could not read "${rawPath}".`);
        }
      }
      const note = [
        input.message ?? "Attached workspace files:",
        ...attached.map((entry) => `- ${entry.path} (${entry.bytes} bytes)`),
      ].join("\n");
      const prepared = prepareAgentAuthoredPrompt({
        caller,
        target,
        body: note,
        referencePrefix: "agent-thread-attach",
      });
      if (!prepared.ok) return prepared.response;
      const prompt = await deps.stagePrompt(input.windowId, target.id, prepared.text);
      const refusedNow = closed();
      if (refusedNow !== undefined) return refusedNow;
      const started = await deps.executeCodeOperation(
        input.windowId,
        {
          kind: "start-provider-turn",
          operationId: decodeCodeOperationId(deps.uuid()),
          threadId: target.id,
          checkoutId: target.checkoutId,
          sessionId: decodeProviderSessionId(deps.uuid()),
          prompt,
        },
        { sender: prepared.sender },
      );
      if (started.kind === "operation-failed") {
        return fail(started.failure.category, started.failure.message);
      }
      void signal;
      return ok({
        status: "attached",
        reference: `${String(target.id)}@${String(target.projectId)}`,
        files: attached,
      });
    },

    worktreeStatus: async (input, signal) => {
      const thread = resolveThread(input.callerThreadId, undefined);
      if (thread === undefined) return fail("thread-not-found");
      const checkout = await deps.readCheckoutPath(thread.checkoutId, {
        windowId: input.windowId,
        thread,
        ...(signal === undefined ? {} : { signal }),
      });
      const projectRoot = deps.readProjectRoot(thread.projectId);
      const attached =
        checkout !== undefined &&
        projectRoot !== undefined &&
        path.resolve(checkout.path) !== path.resolve(projectRoot);
      return ok({
        status: "read",
        attached,
        path: checkout?.path,
        branch: checkout?.branch ?? thread.deliveryTarget.branchIntent,
        projectRoot,
        startFromOriginDefault: deps.readStartFromOriginDefault?.(thread.projectId) ?? true,
      });
    },

    worktreeList: async (input, signal) => {
      const thread = resolveThread(input.callerThreadId, input.reference);
      if (thread === undefined) return fail("thread-not-found");
      const root =
        deps.readProjectRoot(thread.projectId) ??
        (
          await deps.readCheckoutPath(thread.checkoutId, {
            windowId: input.windowId,
            thread,
            ...(signal === undefined ? {} : { signal }),
          })
        )?.path;
      if (root === undefined) return fail("workspace-unavailable");
      const limit = Math.min(100, Math.max(1, input.limit ?? 50));
      const offset = Math.max(0, input.cursor ?? 0);
      const query = input.query?.trim().toLowerCase();
      const refKind = input.refKind ?? "all";
      try {
        const [wtOut, refsOut] = await Promise.all([
          execFileAsync("git", ["worktree", "list", "--porcelain"], { cwd: root }),
          execFileAsync(
            "git",
            [
              "for-each-ref",
              "--format=%(refname)\t%(refname:short)\t%(objectname:short)",
              ...(refKind === "local"
                ? ["refs/heads"]
                : refKind === "remote"
                  ? ["refs/remotes"]
                  : ["refs/heads", "refs/remotes"]),
            ],
            { cwd: root },
          ),
        ]);
        const worktreesByBranch = new Map<string, string>();
        let currentPath: string | undefined;
        for (const line of wtOut.stdout.split("\n")) {
          if (line.startsWith("worktree ")) {
            currentPath = line.slice("worktree ".length).trim();
          } else if (line.startsWith("branch ") && currentPath !== undefined) {
            const branchRef = line.slice("branch ".length).trim();
            worktreesByBranch.set(branchRef, currentPath);
          } else if (line.trim() === "") {
            currentPath = undefined;
          }
        }
        const rows = refsOut.stdout
          .split("\n")
          .filter((line) => line.trim().length > 0)
          .map((line) => {
            const [fullRef = "", shortName = "", sha = ""] = line.split("\t");
            const kind = fullRef.startsWith("refs/remotes/") ? "remote" : "local";
            const worktreePath = worktreesByBranch.get(fullRef);
            return {
              ref: shortName,
              kind,
              sha,
              ...(worktreePath === undefined ? {} : { worktreePath }),
            };
          })
          .filter(
            (row) =>
              query === undefined || query.length === 0 || row.ref.toLowerCase().includes(query),
          );
        const page = rows.slice(offset, offset + limit);
        return ok({
          status: "listed",
          total: rows.length,
          refs: page,
          ...(offset + page.length < rows.length ? { nextCursor: offset + page.length } : {}),
        });
      } catch {
        return fail("git-unavailable", "Could not read git worktrees and branch refs.");
      }
    },

    waitForOutput: async (input, signal) => {
      if (deps.structuredOutputs === undefined) return { submitted: false };
      const parsed = parseSiblingThreadReference(input.reference);
      const id = parsed === undefined ? input.reference : String(parsed.threadId);
      return deps.structuredOutputs.waitForOutput(id, input.timeoutMs, signal);
    },
  };
}

/**
 * Every provider instance set up on this host, with the readiness and models
 * it was last observed with. One not observed yet lists nothing and is not
 * ready: an outside endpoint is probed only on a check or a turn, one just
 * turned on loses its observation, and the startup probe reaches each in
 * turn, so a pair naming it is kept and its start says what it finds.
 */
export function offeredProviderModels<
  Instance extends {
    readonly id: unknown;
    readonly displayName?: string;
    readonly driverKind?: string;
    readonly enabled?: boolean;
  },
>(
  instances: ReadonlyArray<Instance>,
  observed: (
    instanceId: Instance["id"],
  ) =>
    | { readonly readiness: string; readonly models: ReadonlyArray<{ readonly id: unknown }> }
    | undefined,
  /** Why an account that is on runs no threads now, in words for whoever named it. */
  refusal?: (instance: Instance) => string | undefined,
): ReadonlyArray<OfferedProviderModels> {
  return instances.map((instance) => {
    const state = observed(instance.id);
    const threadsRefused = refusal?.(instance);
    return {
      providerInstanceId: String(instance.id),
      ...(instance.displayName === undefined ? {} : { displayName: instance.displayName }),
      ...(instance.driverKind === undefined ? {} : { driverKind: instance.driverKind }),
      ...(instance.enabled === undefined ? {} : { enabled: instance.enabled }),
      ...(threadsRefused === undefined ? {} : { threadsRefused }),
      ready: state?.readiness === "ready",
      modelIds: state?.models.map((model) => String(model.id)) ?? [],
    };
  });
}

/**
 * A launch's entries with each half-named provider and model paired as
 * `launchModelPair` decides, the caller's own pair standing in for the
 * launch's default; or the first entry's refusal, so nothing asks or starts.
 */
export function pairLaunchModels<Spec extends ThreadLaunchSpec>(
  specs: ReadonlyArray<Spec>,
  caller: { readonly providerInstanceId: string; readonly modelId: string },
  offered: ReadonlyArray<OfferedProviderModels>,
):
  | { readonly ok: true; readonly threads: ReadonlyArray<Spec> }
  | { readonly ok: false; readonly message: string } {
  const threads: Spec[] = [];
  for (const spec of specs) {
    const pair = launchModelPair({
      providerInstanceId: spec.providerInstanceId,
      modelId: spec.modelId,
      fallback: {
        providerInstanceId: String(caller.providerInstanceId),
        modelId: String(caller.modelId),
      },
      offered,
    });
    if (pair.status === "refused") {
      return { ok: false, message: `"${spec.title}": ${pair.message}` };
    }
    threads.push(
      pair.status === "unnamed"
        ? spec
        : { ...spec, providerInstanceId: pair.providerInstanceId, modelId: pair.modelId },
    );
  }
  return { ok: true, threads };
}

/**
 * A member's roster name as one plain phrase. The name is another computer's
 * text, and it sits outside the data frame in the host's own sentence, so a
 * quote, slash or line break in it could otherwise end that sentence and
 * start one that reads as the host's.
 */
export function plainComputerName(name: string): string {
  return name
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Pi}\p{Pf}"'`/\\]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

interface AgentAuthoredPromptInput {
  readonly callerThreadId: string;
  readonly callerProjectId: string;
  /** Set when the sender is an agent on another of the person's computers. */
  readonly fromComputer?: string;
  readonly targetProjectId: string;
  readonly sentAt: string;
  readonly body: string;
  readonly suffix?: string;
}

/**
 * An agent's message to another thread, in the same data-frame contract as
 * `AgentMessageService.carryIntoTurn`: everything outside the frame is the
 * host's own. With it, where the agent's own words stand in it, so the record
 * of who sent it can hand them out apart from the frame. The words are the ones
 * inside the frame: a frame delimiter written in the body is already made
 * harmless there.
 */
export function agentAuthoredPrompt(input: AgentAuthoredPromptInput): {
  readonly text: string;
  readonly textAt?: MessageSenderTextRange;
} {
  const framed = frameExternalContentForModel({
    origin: "external-content",
    sourceLabel: "agent-message",
    body: input.body,
    section: "workspace-context",
  });
  // The words live beside the parser the transcript reads this message with.
  const header = agentThreadMessageHeader({
    senderThreadId: input.callerThreadId,
    senderProjectId: input.callerProjectId,
    targetProjectId: input.targetProjectId,
    fromComputer:
      input.fromComputer === undefined ? undefined : plainComputerName(input.fromComputer),
    sentAt: input.sentAt,
  });
  const text = [header, framed.text, ...(input.suffix === undefined ? [] : [input.suffix])].join(
    "\n",
  );
  const start = header.length + 1 + framed.text.indexOf("\n") + 1;
  const end = header.length + 1 + framed.text.lastIndexOf("\n");
  return end > start ? { text, textAt: { start, end } } : { text };
}

/**
 * Who a thread action's message is from: a thread here, by what it is to the
 * thread it writes to, or one on another computer.
 */
export function agentMessageSender(
  caller: {
    readonly id: string;
    readonly projectId: string;
    readonly fromComputer?: string | undefined;
    readonly coordinatorThreadId?: string | undefined;
    readonly coordinatorDirection?: CoordinatorDirection | undefined;
  },
  target: {
    readonly id: unknown;
    readonly coordinatorThreadId?: string | undefined;
    readonly coordinatorDirection?: CoordinatorDirection | undefined;
  },
  textAt: MessageSenderTextRange | undefined,
): MessageSender {
  const directionId = directionBetween(caller, { ...target, id: String(target.id) });
  const kind =
    directorOf(target) === caller.id
      ? "coordinator"
      : caller.coordinatorThreadId === String(target.id)
        ? "worker"
        : "thread";
  return {
    ...(caller.fromComputer === undefined
      ? {
          kind,
          threadId: caller.id,
          projectId: caller.projectId,
          ...(directionId === undefined ? {} : { directionId }),
        }
      : {
          kind: "computer" as const,
          threadId: caller.id,
          ...senderComputer(caller.fromComputer),
        }),
    ...(textAt === undefined ? {} : { textAt }),
  };
}

/**
 * A checkout thread's transcript as paged-read items (see {@link transcriptEntries}),
 * every turn from the first. A Code `#thread` mention quotes only the newest
 * `MAX_THREAD_MENTION_TRANSCRIPT_ENTRIES` turns, so admission's connector check
 * saw only their answers' providers, and the guard counts those turns alone.
 * A tool call carries what the turn kept of it: its argument and its latest
 * progress or result message.
 */
export function checkoutTranscriptEntries<TPart>(
  turns: ReadonlyArray<{
    readonly operationId: unknown;
    readonly providerInstanceId: unknown;
    readonly status: string;
    readonly prompt: TPart;
    readonly assistant: ReadonlyArray<TPart>;
    readonly steeredMessages?:
      | ReadonlyArray<{ readonly messageId: unknown; readonly body: string }>
      | undefined;
    readonly steps?:
      | ReadonlyArray<
          | {
              readonly kind: "tool";
              readonly toolCallId: unknown;
              readonly toolName: string;
              readonly state: string;
              readonly summary?: string | undefined;
              readonly argument?: string | undefined;
            }
          | { readonly kind: "reasoning" | "review" }
        >
      | undefined;
    readonly failure?: { readonly category: string; readonly message: string } | undefined;
  }>,
  view: "messages" | "activity",
  readPart: (part: TPart) => string | undefined,
  newestTurns?: number,
): ReadonlyArray<TranscriptPageEntry> {
  return transcriptEntries(
    (newestTurns === undefined ? turns : turns.slice(-newestTurns)).map((turn) => {
      const prompt = readPart(turn.prompt)?.trim();
      // The messages view never shows an unfinished answer, so its stored
      // parts are not read. Parts are pieces of one stream, joined as written.
      const answer =
        view === "messages" && turn.status !== "completed"
          ? ""
          : turn.assistant
              .map((part) => readPart(part) ?? "")
              .join("")
              .trim();
      return {
        key: String(turn.operationId),
        provider: String(turn.providerInstanceId),
        completed: turn.status === "completed",
        personTexts: prompt === undefined || prompt === "" ? [] : [prompt],
        steered: (turn.steeredMessages ?? []).flatMap((message) =>
          message.body.trim().length === 0
            ? []
            : [{ id: String(message.messageId), text: message.body.trim() }],
        ),
        answerTexts: answer === "" ? [] : [answer],
        toolCalls: (turn.steps ?? []).flatMap((step) =>
          step.kind !== "tool"
            ? []
            : [
                {
                  id: String(step.toolCallId),
                  text: [
                    `${step.toolName} (${step.state})`,
                    ...(step.summary === undefined ? [] : [step.summary]),
                    ...(step.argument === undefined ? [] : [`Input: ${step.argument}`]),
                  ].join("\n"),
                },
              ],
        ),
        ...(turn.failure === undefined
          ? {}
          : { failure: `${turn.failure.category}: ${turn.failure.message}` }),
      };
    }),
    view,
    MAX_THREAD_MENTION_TRANSCRIPT_ENTRIES,
  );
}

/**
 * Formats an agent's `answers` object into the authoritative response text
 * expected by `answer-provider-input` (JSON `QuestionnaireResponse` for
 * structured questionnaires, or plain text for single-prompt questions).
 */
export function formatPendingQuestionResponse(
  request: {
    readonly questionnaire?:
      | {
          readonly questions: ReadonlyArray<{
            readonly id: string;
            readonly options: ReadonlyArray<{ readonly id: string; readonly label: string }>;
          }>;
        }
      | undefined;
  },
  answers: Readonly<Record<string, unknown>>,
): string {
  if ("questionnaire" in request && request.questionnaire !== undefined) {
    if (Array.isArray(answers.answers)) {
      return JSON.stringify({
        version: typeof answers.version === "number" ? answers.version : 1,
        ...answers,
      });
    }
    const mapped = request.questionnaire.questions.map((question) => {
      const raw = answers[question.id];
      const matchOptionId = (value: string): string | undefined =>
        question.options.find((opt) => opt.id === value || opt.label === value)?.id;
      if (Array.isArray(raw)) {
        const selectedOptionIds = raw
          .filter((entry): entry is string => typeof entry === "string")
          .map((entry) => matchOptionId(entry) ?? entry);
        return { questionId: question.id, selectedOptionIds };
      }
      if (typeof raw === "string") {
        const optionId = matchOptionId(raw);
        return optionId !== undefined
          ? { questionId: question.id, selectedOptionIds: [optionId] }
          : { questionId: question.id, selectedOptionIds: [], customAnswer: raw };
      }
      return { questionId: question.id, selectedOptionIds: [] };
    });
    const comment =
      typeof answers.comment === "string" && answers.comment.length > 0
        ? answers.comment
        : undefined;
    return JSON.stringify({
      version: 1,
      answers: mapped,
      ...(comment === undefined ? {} : { comment }),
    });
  }
  for (const key of ["answer", "response", "text", "value"] as const) {
    const candidate = answers[key];
    if (typeof candidate === "string") return candidate;
  }
  const entries = Object.entries(answers);
  if (entries.length === 1 && typeof entries[0]?.[1] === "string") {
    return entries[0][1];
  }
  return JSON.stringify(answers);
}

async function launchOneCheckoutThread(input: {
  readonly deps: CheckoutThreadLifecycleDeps;
  readonly windowId: WindowId;
  readonly caller: ThreadWithCheckout;
  readonly spec: ThreadLaunchSpec;
  readonly executionPolicy: ThreadWithCheckout["executionPolicy"];
  /** The person approved the launch with its first message shown. */
  readonly confirmed: boolean;
  readonly signal: AbortSignal | undefined;
}): Promise<Record<string, unknown>> {
  const { deps, windowId, caller, spec, executionPolicy, confirmed, signal } = input;
  if (spec.outputSchema !== undefined && deps.structuredOutputs === undefined) {
    return {
      title: spec.title,
      status: "failed",
      error: "structured-output-unavailable",
      message: "Structured output submission is unavailable on this host.",
    };
  }
  const hasInitialMessage = spec.message !== undefined && spec.message.trim().length > 0;
  if (hasInitialMessage && deps.recordExternalContentIngestion === undefined) {
    return {
      title: spec.title,
      status: "failed",
      error: "provenance-unavailable",
      message: "Agent-message provenance recording is unavailable on this host.",
    };
  }
  const ws = spec.workspaceStrategy;
  if (ws?.type === "existing_worktree") {
    const requestedPath = ws.worktreePath?.trim();
    if (requestedPath === undefined || requestedPath.length === 0) {
      return {
        title: spec.title,
        status: "failed",
        error: "invalid-workspace-strategy",
        message: "workspaceStrategy.worktreePath is required when type is existing_worktree.",
      };
    }
    const projectRoot = deps.readProjectRoot(caller.projectId);
    if (projectRoot === undefined || path.resolve(requestedPath) !== path.resolve(projectRoot)) {
      return {
        title: spec.title,
        status: "failed",
        error: "existing-worktree-unsupported",
        message:
          'Launching a thread on a secondary existing worktree path is unsupported. Use workspaceStrategy.type "root" for the Project checkout or "worktree" to create a managed worktree.',
      };
    }
  }
  const newThreadId = decodeThreadId(deps.uuid());
  const now = deps.clock();
  const providerInstanceId = (spec.providerInstanceId ??
    String(caller.providerInstanceId)) as ProviderInstanceId;
  const modelId = (spec.modelId ?? String(caller.modelId)) as ProviderModelId;
  try {
    const prepared = await deps.executeCheckoutThreadCommand(
      windowId,
      { kind: "prepare-code-project-checkout", projectId: caller.projectId },
      signal,
    );
    if (prepared.kind !== "checkout-prepared") {
      return { title: spec.title, status: "failed", error: "checkout-prepare-failed" };
    }
    const linkedCheckouts =
      prepared.linkedCheckouts !== undefined && prepared.linkedCheckouts.length > 0
        ? prepared.linkedCheckouts.map((entry) => ({
            checkoutId: entry.checkout.id,
            repositoryId: entry.checkout.repositoryId,
            label: entry.label,
          }))
        : undefined;
    const rootDeliveryTarget = {
      ...caller.deliveryTarget,
      ...(prepared.checkout.head.kind === "branch"
        ? { branchIntent: prepared.checkout.head.name }
        : {}),
    };
    // A caller on a detached checkout bases the new worktree on the commit
    // that checkout stands at now, not the one recorded when the caller was
    // made; Code starts a commit base without asking the remote for it. The
    // prepared checkout is the Project's own, so it says nothing about a
    // caller on a worktree of its own.
    const baseBranch =
      ws?.baseRef ??
      (prepared.checkout.head.kind === "detached" &&
      String(prepared.checkout.id) === String(caller.checkoutId)
        ? prepared.checkout.head.oid
        : caller.deliveryTarget.proposedBaseBranch);
    const branchPrefix = deps.readWorktreeBranchPrefix?.(caller.projectId);
    const worktreeBranch =
      ws?.type === "worktree"
        ? ws.branch !== undefined && ws.branch.trim().length > 0
          ? ws.branch.trim()
          : deriveDeliveryBranch({
              baseBranch,
              shortId: String(newThreadId).replace(/-/g, "").slice(0, 12),
              ...(branchPrefix === undefined ? {} : { prefix: branchPrefix }),
              existingBranches: [
                caller.deliveryTarget.branchIntent,
                ...deps
                  .listThreads()
                  .filter((candidate) => String(candidate.projectId) === String(caller.projectId))
                  .map((candidate) => candidate.deliveryTarget.branchIntent),
              ],
            })
        : undefined;
    const createCmd: CheckoutThreadCommand =
      ws?.type === "worktree"
        ? ({
            kind: THREAD_COMMAND.checkout.createManaged,
            threadId: newThreadId,
            projectId: caller.projectId,
            bindingRevisionId: prepared.bindingRevisionId,
            title: spec.title,
            providerInstanceId,
            modelId,
            ...(spec.modelOptionValues === undefined
              ? {}
              : { modelOptionValues: spec.modelOptionValues }),
            executionPolicy,
            permissionPersistence: caller.permissionPersistence,
            deliveryTarget: {
              ...caller.deliveryTarget,
              ...(worktreeBranch === undefined ? {} : { branchIntent: worktreeBranch }),
            },
            sourceBranch: baseBranch,
            startFromOrigin:
              ws.startFromOrigin ?? deps.readStartFromOriginDefault?.(caller.projectId) ?? true,
          } as CheckoutThreadCommand)
        : ({
            kind: THREAD_COMMAND.checkout.create,
            thread: {
              id: newThreadId,
              projectId: caller.projectId,
              bindingRevisionId: prepared.bindingRevisionId,
              repositoryId: prepared.checkout.repositoryId,
              checkoutId: prepared.checkout.id,
              ...(linkedCheckouts === undefined ? {} : { linkedCheckouts }),
              title: spec.title,
              lifecycle: "active",
              providerInstanceId,
              modelId,
              ...(spec.modelOptionValues === undefined
                ? {}
                : { modelOptionValues: spec.modelOptionValues }),
              executionPolicy,
              permissionPersistence: caller.permissionPersistence,
              deliveryTarget: rootDeliveryTarget,
              createdAt: now as UtcTimestamp,
              updatedAt: now as UtcTimestamp,
              version: decodeAggregateVersion(1),
            },
          } as CheckoutThreadCommand);
    const result = await deps.executeCheckoutThreadCommand(windowId, createCmd, signal);
    if (result.kind !== "thread-created" && result.kind !== "managed-thread-created") {
      return { title: spec.title, status: "failed", error: "thread-create-failed" };
    }
    const createdThread = result.thread;
    const reference = `${String(createdThread.id)}@${String(createdThread.projectId)}`;
    if (spec.outputSchema !== undefined) {
      deps.structuredOutputs?.expect(String(createdThread.id), spec.outputSchema);
    }
    if (hasInitialMessage && spec.message !== undefined) {
      const ingestion = deps.recordExternalContentIngestion?.({
        threadId: String(createdThread.id),
        provenance: { origin: "external-content", sourceLabel: "agent-message" },
        contentReference: `agent-thread-launch-${deps.uuid()}`,
        correlationId: deps.uuid(),
        authorized: true,
      });
      if (
        ingestion === undefined ||
        (ingestion.kind !== "recorded" && ingestion.kind !== "already-recorded")
      ) {
        if (spec.outputSchema !== undefined) {
          deps.structuredOutputs?.clear(String(createdThread.id));
        }
        return {
          title: createdThread.title,
          status: "start-failed",
          reference,
          threadId: String(createdThread.id),
          error: "provenance-refused",
          message:
            "Created the thread, but could not record outside-content provenance before starting its initial turn.",
        };
      }
      const authored = agentAuthoredPrompt({
        callerThreadId: String(caller.id),
        callerProjectId: String(caller.projectId),
        targetProjectId: String(caller.projectId),
        sentAt: deps.clock(),
        body: spec.message,
        ...(spec.outputSchema === undefined
          ? {}
          : {
              suffix: `Submit your final structured result using octant_submit_output matching this JSON Schema:\n${JSON.stringify(spec.outputSchema)}`,
            }),
      });
      let started: CodeOperationResult;
      try {
        const prompt = await deps.stagePrompt(windowId, createdThread.id, authored.text);
        started = await deps.executeCodeOperation(
          windowId,
          {
            kind: "start-provider-turn",
            operationId: decodeCodeOperationId(deps.uuid()),
            threadId: createdThread.id,
            checkoutId: createdThread.checkoutId,
            sessionId: decodeProviderSessionId(deps.uuid()),
            prompt,
          },
          {
            sender: {
              ...agentMessageSender(
                { id: String(caller.id), projectId: String(caller.projectId) },
                createdThread,
                authored.textAt,
              ),
              ...(confirmed ? { confirmedByPerson: true as const } : {}),
            },
          },
        );
      } catch (error) {
        if (spec.outputSchema !== undefined) {
          deps.structuredOutputs?.clear(String(createdThread.id));
        }
        return {
          title: createdThread.title,
          status: "start-failed",
          reference,
          threadId: String(createdThread.id),
          error: "start-turn-failed",
          message:
            error instanceof Error
              ? error.message
              : "Created the thread, but could not start its initial turn.",
        };
      }
      if (started.kind === "operation-failed") {
        if (spec.outputSchema !== undefined) {
          deps.structuredOutputs?.clear(String(createdThread.id));
        }
        return {
          title: createdThread.title,
          status: "start-failed",
          reference,
          threadId: String(createdThread.id),
          error: started.failure.category,
          message: started.failure.message,
        };
      }
      return {
        title: createdThread.title,
        status: "started",
        reference,
        threadId: String(createdThread.id),
      };
    }
    return {
      title: createdThread.title,
      status: "idle",
      reference,
      threadId: String(createdThread.id),
    };
  } catch (error) {
    return {
      title: spec.title,
      status: "failed",
      error: error instanceof Error ? error.message : "Could not create thread.",
    };
  }
}

const REASONING_OPTION_IDS = new Set([
  "reasoning",
  "effort",
  "reasoning_effort",
  "reasoning-effort",
  "thought_level",
]);

function resolveReasoningOptionValues(input: {
  readonly target: ThreadWithCheckout;
  readonly providerInstanceId: ProviderInstanceId;
  readonly modelId: ProviderModelId;
  readonly reasoning: string;
  readonly readModelOptions: CheckoutThreadLifecycleDeps["readModelOptions"];
}):
  | {
      readonly ok: true;
      readonly modelOptionValues: NonNullable<ThreadWithCheckout["modelOptionValues"]>;
    }
  | { readonly ok: false; readonly message: string } {
  if (input.readModelOptions === undefined) {
    return {
      ok: false,
      message: "Reasoning option resolution is unavailable on this host.",
    };
  }
  const options = input.readModelOptions(input.providerInstanceId, input.modelId);
  if (options === undefined) {
    return {
      ok: false,
      message: `Model "${String(input.modelId)}" options could not be resolved to apply reasoning "${input.reasoning}".`,
    };
  }
  const reasoningOptions = options.filter(
    (option): option is Extract<ProviderModelOption, { readonly kind: "selection" }> =>
      option.kind === "selection" && REASONING_OPTION_IDS.has(option.id),
  );
  const matching = reasoningOptions.filter((option) => option.values.includes(input.reasoning));
  const selectedOption = matching.length === 1 ? matching[0] : undefined;
  if (selectedOption === undefined) {
    const supportedValues = [...new Set(reasoningOptions.flatMap((option) => option.values))];
    return {
      ok: false,
      message:
        supportedValues.length > 0
          ? `Model "${String(input.modelId)}" does not support reasoning "${input.reasoning}". Supported values: ${supportedValues.join(", ")}.`
          : `Model "${String(input.modelId)}" does not advertise a selectable reasoning option.`,
    };
  }
  const sameModel =
    String(input.providerInstanceId) === String(input.target.providerInstanceId) &&
    String(input.modelId) === String(input.target.modelId);
  const baseOptions = sameModel ? (input.target.modelOptionValues ?? {}) : {};
  return {
    ok: true,
    modelOptionValues: {
      ...baseOptions,
      [selectedOption.id]: input.reasoning,
    },
  };
}
