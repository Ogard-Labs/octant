import { THREAD_ROUTE, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import {
  AggregateVersion,
  MAX_CODE_OPERATION_SUMMARY_BYTES,
  MAX_FOLDER_ATTACHMENT_BYTES,
  ThreadMessageQueueRequestId,
  ThreadQueueMessageId,
  decodeMentionableThreadId,
  decodeUtcTimestamp,
  decodeThreadId,
  type ThreadId,
  type ForkFolderThreadCommand,
  type MessageSender,
  type ProviderModelOption,
  type ProviderModelOptionValues,
  type ThreadMessageQueueCommand,
  type ThreadMessageQueueResult,
  type ThreadMessageQueueScope,
  type ThreadMessageQueueSnapshot,
  type WindowId,
  type FolderThreadAccess,
  type ThreadWithFolderGrant,
  type FolderThreadCommand,
  type ProviderInstanceId,
  type ProviderModelId,
} from "@octant/contracts";
import {
  accessLevelName,
  parseSiblingThreadReference,
  resolveOrchestrationModelOptionValues,
  resolveProviderInstanceIdentifier,
  folderThreadAccessWithin,
  type OfferedProviderModels,
} from "@octant/domain";
import { Schema } from "effect";
import type {
  ExternalContentIngestionResult,
  RecordExternalContentIngestionInput,
} from "../context/externalContentIngestionStore";
import {
  agentAuthoredPrompt,
  agentMessageSender,
  pairLaunchModels,
} from "./threadLifecycleService";
import {
  CHECKOUT_REQUIRED_MESSAGE,
  type ThreadLifecycleToolOutcome,
  type ThreadLifecycleToolPort,
  type ThreadReadToolPort,
  type OutsideCaller,
} from "./threadLifecyclePort";

export { CHECKOUT_REQUIRED_MESSAGE };

const decodeQueueMessageId = Schema.decodeUnknownSync(ThreadQueueMessageId);
const decodeQueueRequestId = Schema.decodeUnknownSync(ThreadMessageQueueRequestId);
const decodeAggregateVersion = Schema.decodeUnknownSync(AggregateVersion);

/** A pending question on a folder thread, never an approval: agents answer questions only. */
export interface WorkPendingQuestion {
  readonly requestId: string;
  readonly text: string;
  readonly requestedAt: string;
  readonly secret: boolean;
  readonly questionnaire?: {
    readonly personOnly?: true | undefined;
    readonly questions: ReadonlyArray<{
      readonly id: string;
      readonly options: ReadonlyArray<{ readonly id: string; readonly label: string }>;
    }>;
  };
}

/** The host's Work records and commands the thread actions act through. */
export interface FolderThreadLifecycleDeps {
  /**
   * The calling turn's thread when it is not a folder thread: a checkout turn acting
   * on a folder thread in another Project. Absent, the caller is a folder thread.
   */
  readonly outsideCaller?: OutsideCaller;
  readonly uuid: () => string;
  readonly clock: () => string;
  /** Search and paged reads of folder threads, under the tool's admission. */
  readonly reads: ThreadReadToolPort;
  readonly readThread: (threadId: ThreadId) => ThreadWithFolderGrant | undefined;
  /** The level the thread's running turn holds now, or its own when none runs. */
  readonly accessOf: (thread: ThreadWithFolderGrant) => FolderThreadAccess;
  /** One folder thread command, as the window; throws when the host refuses it. */
  readonly executeThreadCommand: (
    windowId: WindowId,
    command: FolderThreadCommand,
    /** Host-only: who a Settle is recorded as, never read from the command. */
    context?: { readonly settledBy?: "agent" },
  ) => Promise<void>;
  /** Creates a folder thread in the caller's Project as the window; false when refused. */
  readonly createThread: (
    windowId: WindowId,
    input: {
      readonly threadId: ThreadId;
      readonly projectId: ThreadWithFolderGrant["projectId"];
      readonly title: string;
      readonly access: FolderThreadAccess;
      readonly providerInstanceId: ProviderInstanceId;
      readonly modelId: ProviderModelId;
      readonly modelOptionValues?: ProviderModelOptionValues;
    },
  ) => Promise<boolean>;
  readonly readModelOptions?: (
    providerInstanceId: ProviderInstanceId,
    modelId: ProviderModelId,
  ) => ReadonlyArray<ProviderModelOption> | undefined;
  /** Starts a turn on the thread; `busy` while one already runs. */
  readonly startTurn: (
    windowId: WindowId,
    input: {
      readonly threadId: ThreadId;
      readonly prompt: string;
      readonly attachmentIds?: ReadonlyArray<string>;
      /** Who wrote the message, for the turn's record. */
      readonly sender?: MessageSender;
    },
  ) => Promise<"started" | "busy" | "refused">;
  /** Stops the thread's running turn; `idle` when none runs. */
  readonly cancelRunningTurn: (
    windowId: WindowId,
    threadId: ThreadId,
  ) => Promise<"cancelled" | "idle">;
  /** The completed turn a fork carries through: the named one, or the newest. */
  readonly forkPoint: (
    threadId: ThreadId,
    requested: string | undefined,
  ) => ForkFolderThreadCommand["throughRequestId"] | undefined;
  readonly queue?: {
    readonly read: (scope: ThreadMessageQueueScope) => Promise<ThreadMessageQueueSnapshot>;
    readonly execute: (
      command: ThreadMessageQueueCommand,
      /** Who wrote the message; the queue keeps it and passes it to the turn. */
      sender?: MessageSender,
    ) => Promise<ThreadMessageQueueResult>;
  };
  readonly questions?: {
    readonly list: (threadId: ThreadId) => ReadonlyArray<WorkPendingQuestion>;
    readonly answer: (
      windowId: WindowId,
      input: {
        readonly callerThreadId: ThreadId;
        readonly threadId: ThreadId;
        readonly requestId: string;
        readonly answers: Readonly<Record<string, unknown>>;
      },
    ) => Promise<{ readonly status: "answered" | "refused"; readonly message?: string }>;
  };
  /** Asks the automatic title model for a new title; `undefined` when it gives none. */
  readonly regenerateTitle?: (
    windowId: WindowId,
    thread: ThreadWithFolderGrant,
  ) => Promise<string | undefined>;
  /** The thread's folder, where `attach` reads the files it names. */
  readonly readFolder: (thread: ThreadWithFolderGrant) => Promise<string | undefined>;
  /** Each provider instance and the models it lists now, to pair a half-named launch model. */
  readonly providerModels?: () => ReadonlyArray<OfferedProviderModels>;
  /** Stages one file for the thread's next turn, as the composer's upload does. */
  readonly stageAttachment?: (
    windowId: WindowId,
    input: {
      readonly threadId: ThreadId;
      readonly displayName: string;
      readonly mediaType: string;
      readonly bytes: Uint8Array;
    },
  ) => Promise<string>;
  /** Drops a file staged for a turn that did not start. */
  readonly discardAttachment?: (
    windowId: WindowId,
    threadId: ThreadId,
    attachmentId: string,
  ) => Promise<void>;
  readonly recordExternalContentIngestion?: (
    input: RecordExternalContentIngestionInput,
  ) => ExternalContentIngestionResult;
  readonly askApproval?: (
    callerThreadId: ThreadId,
    summary: string,
    signal?: AbortSignal,
  ) => Promise<"approved" | "denied" | "cancelled" | "expired" | "unavailable">;
}

/** The thread a call acts for: a folder thread, or a checkout thread in another Project. */
interface ActingCaller {
  readonly id: string;
  readonly projectId: string;
  readonly own: ThreadWithFolderGrant | undefined;
  readonly fromComputer?: string;
  /** The coordinator that started the caller, when it is a worker. */
  readonly coordinatorThreadId?: string;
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

const notInWork = (): ThreadLifecycleToolOutcome =>
  fail("not-available-in-work", CHECKOUT_REQUIRED_MESSAGE);

const referenceOf = (thread: ThreadWithFolderGrant) =>
  `${String(thread.id)}@${String(thread.projectId)}`;

/**
 * The media types a folder turn carries for files an agent attaches, by name:
 * pictures and PDFs as themselves, text and source as plain text.
 */
const ATTACHMENT_MEDIA_TYPES: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".pdf": "application/pdf",
  ".txt": "text/plain",
  ".md": "text/plain",
  ".log": "text/plain",
  ".json": "text/plain",
  ".csv": "text/plain",
  ".ts": "text/plain",
  ".tsx": "text/plain",
  ".js": "text/plain",
  ".py": "text/plain",
  ".css": "text/plain",
  ".html": "text/plain",
  ".yml": "text/plain",
  ".yaml": "text/plain",
  ".toml": "text/plain",
  ".sh": "text/plain",
};

/**
 * The thread actions for folder threads, on threads of the caller's own
 * Project, in the order the Code port uses: resolve the target, ask when the
 * rule says so, mark the target before any text reaches it, frame that text
 * as data, then act through Work's own command as the turn's window. Actions
 * a folder thread has no state for (mark-unread, merge-back, the
 * worktree reads) refuse with {@link CHECKOUT_REQUIRED_MESSAGE}.
 */
export function createFolderThreadLifecyclePort(
  deps: FolderThreadLifecycleDeps,
): ThreadLifecycleToolPort {
  const discardStaged = async (
    windowId: WindowId,
    threadId: ThreadId,
    attachmentIds: ReadonlyArray<string>,
  ) => {
    for (const attachmentId of attachmentIds) {
      await deps.discardAttachment?.(windowId, threadId, attachmentId).catch(() => undefined);
    }
  };
  const read = (id: string): ThreadWithFolderGrant | undefined => {
    try {
      return deps.readThread(decodeThreadId(id));
    } catch {
      return undefined;
    }
  };
  const resolveThread = (
    callerThreadId: string,
    reference: string | undefined,
  ): ThreadWithFolderGrant | undefined => {
    if (reference === undefined) return read(callerThreadId);
    const parsed = parseSiblingThreadReference(reference);
    if (parsed === undefined) return read(reference);
    const target = read(String(parsed.threadId));
    return target !== undefined && String(target.projectId) === String(parsed.projectId)
      ? target
      : undefined;
  };
  const callerOf = (callerThreadId: string): ActingCaller | undefined => {
    const outside = deps.outsideCaller;
    if (outside !== undefined && outside.threadId === callerThreadId) {
      return {
        id: outside.threadId,
        projectId: outside.projectId,
        own: undefined,
        ...(outside.fromComputer === undefined ? {} : { fromComputer: outside.fromComputer }),
      };
    }
    const own = read(callerThreadId);
    return own === undefined
      ? undefined
      : {
          id: String(own.id),
          projectId: String(own.projectId),
          own,
          ...(own.coordinatorThreadId === undefined
            ? {}
            : { coordinatorThreadId: String(own.coordinatorThreadId) }),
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
    | { readonly ok: true; readonly caller: ActingCaller; readonly target: ThreadWithFolderGrant }
    | { readonly ok: false; readonly response: ThreadLifecycleToolOutcome } => {
    const caller = callerOf(callerThreadId);
    if (caller === undefined) {
      return { ok: false, response: fail("thread-not-found", "Caller thread not found.") };
    }
    const target = resolveThread(callerThreadId, reference);
    if (target === undefined || target.lifecycle === "deleting" || target.lifecycle === "deleted") {
      return { ok: false, response: fail("thread-not-found", "Target thread not found.") };
    }
    return { ok: true, caller, target };
  };

  // Text an agent sends marks the target as holding outside content before
  // it arrives, and reaches the target framed as data, never as the person.
  const prepareAgentAuthoredPrompt = (input: {
    readonly caller: ActingCaller;
    readonly target: ThreadWithFolderGrant;
    readonly body: string;
    readonly referencePrefix: string;
    /** The person was shown this very text and approved it, as Strict asks. */
    readonly confirmed?: boolean;
  }):
    | { readonly ok: true; readonly text: string; readonly sender: MessageSender }
    | { readonly ok: false; readonly response: ThreadLifecycleToolOutcome } => {
    if (String(input.target.id) !== String(input.caller.id)) {
      if (deps.recordExternalContentIngestion === undefined) {
        return {
          ok: false,
          response: fail(
            "provenance-unavailable",
            "Agent-message provenance recording is unavailable on this host.",
          ),
        };
      }
      const ingestion = deps.recordExternalContentIngestion({
        threadId: String(input.target.id),
        provenance: { origin: "external-content", sourceLabel: "agent-message" },
        contentReference: `${input.referencePrefix}-${deps.uuid()}`,
        correlationId: deps.uuid(),
        authorized: true,
      });
      if (ingestion.kind !== "recorded" && ingestion.kind !== "already-recorded") {
        return {
          ok: false,
          response: fail(
            "provenance-refused",
            "Could not record outside-content provenance on the target thread before delivery.",
          ),
        };
      }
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

  // As in Code: Octant's own thread actions ask only under Strict, and a
  // launch above the caller's level asks at every level (see `launch`).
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

  const runCommand = async (
    windowId: WindowId,
    command: FolderThreadCommand,
    failure: string,
    context?: { readonly settledBy?: "agent" },
  ): Promise<ThreadLifecycleToolOutcome | undefined> => {
    try {
      await deps.executeThreadCommand(windowId, command, context);
      return undefined;
    } catch (error) {
      return fail(failure, error instanceof Error ? error.message : "The host refused the action.");
    }
  };

  // Work's turn service throws where a start is refused (the host draining,
  // a compaction running, a stale identity); the tool returns those as
  // refusals, never as an exception out of the call.
  const startTurn = async (
    windowId: WindowId,
    turn: Parameters<FolderThreadLifecycleDeps["startTurn"]>[1],
  ): Promise<"started" | "busy" | { readonly refused: string }> => {
    try {
      const started = await deps.startTurn(windowId, turn);
      return started === "refused" ? { refused: "The host refused the turn." } : started;
    } catch (error) {
      return { refused: error instanceof Error ? error.message : "The host refused the turn." };
    }
  };
  const turnRefusal = (
    started: "busy" | { readonly refused: string },
    busyMessage: string,
  ): ThreadLifecycleToolOutcome =>
    started === "busy" ? fail("thread-busy", busyMessage) : fail("send-refused", started.refused);
  const cancelRunningTurn = async (
    windowId: WindowId,
    threadId: ThreadId,
  ): Promise<"cancelled" | "idle" | { readonly refused: string }> => {
    try {
      return await deps.cancelRunningTurn(windowId, threadId);
    } catch (error) {
      return { refused: error instanceof Error ? error.message : "The host refused the stop." };
    }
  };
  const readQueue = async (
    queue: NonNullable<FolderThreadLifecycleDeps["queue"]>,
    scope: ThreadMessageQueueScope,
  ): Promise<ThreadMessageQueueSnapshot | { readonly refused: string }> => {
    try {
      return await queue.read(scope);
    } catch (error) {
      return {
        refused:
          error instanceof Error ? error.message : "The thread's message queue is unavailable.",
      };
    }
  };

  const queueScopeOf = (threadId: ThreadId): ThreadMessageQueueScope => ({
    mode: THREAD_ROUTE.folder,
    threadId: decodeMentionableThreadId(String(threadId)),
  });

  const enqueue = async (
    target: ThreadWithFolderGrant,
    prompt: string,
    timing: "next-turn" | undefined,
    sender: MessageSender,
  ): Promise<ThreadLifecycleToolOutcome> => {
    const queue = deps.queue;
    if (queue === undefined) return fail("queue-unavailable");
    const scope = queueScopeOf(target.id);
    const snapshot = await readQueue(queue, scope);
    if ("refused" in snapshot) return fail("queue-unavailable", snapshot.refused);
    const messageId = decodeQueueMessageId(deps.uuid());
    const queued = await queue.execute(
      {
        kind: "enqueue",
        scope,
        requestId: decodeQueueRequestId(deps.uuid()),
        expectedVersion: decodeAggregateVersion(snapshot.version),
        messageId,
        payload: { mode: THREAD_ROUTE.folder, prompt },
        ...(timing === undefined ? {} : { timing }),
      },
      sender,
    );
    if (queued.status === "refused") {
      return fail(queued.reason, queued.message ?? "The thread's message queue refused it.");
    }
    if (queued.status === "conflict") {
      return fail(
        "queue-conflict",
        "The thread message queue changed before this message could be added; try again.",
      );
    }
    return ok({
      status: timing === undefined ? "steered" : "queued",
      reference: referenceOf(target),
      messageId: String(messageId),
    });
  };

  return {
    search: deps.reads.search,
    readPaginated: deps.reads.readPaginated,

    launch: async (input, signal) => {
      const caller = read(input.callerThreadId);
      if (caller === undefined) return fail("thread-not-found");
      const paired = pairLaunchModels(input.threads, caller, deps.providerModels?.() ?? []);
      if (!paired.ok) return fail("invalid-input", paired.message);
      const threads = paired.threads;
      const callerAccess = deps.accessOf(caller);
      const levels: FolderThreadAccess[] = [];
      const resolvedSpecs: Array<{
        readonly targetProviderId: ProviderInstanceId;
        readonly targetModelId: ProviderModelId;
        readonly modelOptionValues: ThreadWithFolderGrant["modelOptionValues"];
      }> = [];
      for (const spec of threads) {
        if (spec.workspaceStrategy !== undefined || spec.outputSchema !== undefined) {
          return fail("invalid-input", "workspaceStrategy and outputSchema require a checkout.");
        }
        const level = spec.level ?? callerAccess;
        if (
          level !== "ask-first" &&
          level !== "auto-accept-edits" &&
          level !== "auto" &&
          level !== "full-access"
        ) {
          return fail(
            "invalid-input",
            "With a folder grant, level is ask-first, auto-accept-edits, auto, or full-access.",
          );
        }
        const targetProviderId = (spec.providerInstanceId ??
          String(caller.providerInstanceId)) as ProviderInstanceId;
        const targetModelId = (spec.modelId ?? String(caller.modelId)) as ProviderModelId;
        let modelOptionValues = spec.modelOptionValues;
        if (
          modelOptionValues === undefined &&
          (spec.reasoning !== undefined || spec.options !== undefined)
        ) {
          if (deps.readModelOptions === undefined) {
            return fail(
              "reasoning-unsupported",
              "Model option resolution is unavailable on this host.",
            );
          }
          const resolvedOpt = resolveOrchestrationModelOptionValues({
            declaredOptions: deps.readModelOptions(targetProviderId, targetModelId),
            modelId: String(targetModelId),
            reasoning: spec.reasoning,
            options: spec.options,
          });
          if (!resolvedOpt.ok) {
            return fail(resolvedOpt.reason, `"${spec.title}": ${resolvedOpt.message}`);
          }
          modelOptionValues = resolvedOpt.modelOptionValues;
        }
        levels.push(level);
        resolvedSpecs.push({ targetProviderId, targetModelId, modelOptionValues });
      }
      // A thread started above the caller's level lowers a guardrail, which
      // the journal records with who allowed it: that launch asks at every
      // level, and nothing starts on a decline.
      const raisesLevel = levels.some((level) => !folderThreadAccessWithin(level, callerAccess));
      const summary = [
        `Launch ${String(threads.length)} new thread(s)?`,
        ...threads.flatMap((spec, index) => [
          `- "${spec.title}" [access: ${accessLevelName(levels[index] ?? callerAccess)}${
            spec.modelId === undefined ? "" : `, model: ${spec.modelId}`
          }]`,
          ...(spec.message === undefined ? [] : [`  Message: ${spec.message}`]),
        ]),
      ].join("\n");
      const gate = await requireApproval(
        input.callerThreadId,
        input.strict || raisesLevel,
        summary,
        signal,
      );
      if (gate !== undefined) return gate;
      const launched: Array<Record<string, unknown>> = [];
      for (const [index, spec] of threads.entries()) {
        const threadId = decodeThreadId(deps.uuid());
        const resolvedSpec = resolvedSpecs[index];
        const targetProviderId =
          resolvedSpec?.targetProviderId ??
          ((spec.providerInstanceId ?? String(caller.providerInstanceId)) as ProviderInstanceId);
        const targetModelId =
          resolvedSpec?.targetModelId ??
          ((spec.modelId ?? String(caller.modelId)) as ProviderModelId);
        const modelOptionValues = resolvedSpec?.modelOptionValues;
        const created = await deps
          .createThread(input.windowId, {
            threadId,
            projectId: caller.projectId,
            title: spec.title,
            access: levels[index] ?? callerAccess,
            providerInstanceId: targetProviderId,
            modelId: targetModelId,
            ...(modelOptionValues === undefined ? {} : { modelOptionValues }),
          })
          .catch(() => false);
        const target = created ? deps.readThread(threadId) : undefined;
        if (target === undefined) {
          launched.push({ title: spec.title, status: "failed", error: "create-failed" });
          continue;
        }
        if (spec.message === undefined) {
          launched.push({ title: spec.title, status: "created", reference: referenceOf(target) });
          continue;
        }
        const prepared = prepareAgentAuthoredPrompt({
          caller: { id: String(caller.id), projectId: String(caller.projectId), own: caller },
          target,
          body: spec.message,
          referencePrefix: "agent-thread-launch",
          confirmed: input.strict || raisesLevel,
        });
        const started = prepared.ok
          ? await startTurn(input.windowId, {
              threadId,
              prompt: prepared.text,
              sender: prepared.sender,
            })
          : "refused";
        launched.push({
          title: spec.title,
          status: started === "started" ? "started" : "start-failed",
          reference: referenceOf(target),
        });
      }
      const failedCount = launched.filter(
        (entry) => entry.status === "failed" || entry.status === "start-failed",
      ).length;
      return ok({
        status:
          failedCount === 0 ? "launched" : failedCount === launched.length ? "failed" : "partial",
        threads: launched,
      });
    },

    sendDirect: async (input, signal) => {
      const resolved = resolveTarget(input.callerThreadId, input.reference);
      if (!resolved.ok) return resolved.response;
      const { caller, target } = resolved;
      if (input.freshContext === true || input.outputSchema !== undefined) {
        return fail(
          "not-available-in-work",
          "freshContext and outputSchema require a checkout. Send the message alone.",
        );
      }
      const gate = await requireApproval(
        input.callerThreadId,
        input.strict,
        `Send message (${input.mode}) to thread "${target.title}"?\n\n${input.message}`,
        signal,
      );
      if (gate !== undefined) return gate;
      const prepared = prepareAgentAuthoredPrompt({
        caller,
        target,
        body: input.message,
        referencePrefix: "agent-thread-send",
        confirmed: input.strict,
      });
      if (!prepared.ok) return prepared.response;
      if (input.mode === "queue") {
        return await enqueue(target, prepared.text, "next-turn", prepared.sender);
      }
      if (input.mode === "steer") {
        return await enqueue(target, prepared.text, undefined, prepared.sender);
      }
      if (input.mode === "restart") {
        const stopped = await cancelRunningTurn(input.windowId, target.id);
        if (typeof stopped !== "string") return fail("interrupt-refused", stopped.refused);
      }
      const started = await startTurn(input.windowId, {
        threadId: target.id,
        prompt: prepared.text,
        sender: prepared.sender,
      });
      // A stopped turn settles after the stop returns, so a restart that
      // still finds the thread busy waits for it in the queue, as auto does.
      if (started === "busy" && deps.queue !== undefined) {
        return await enqueue(target, prepared.text, "next-turn", prepared.sender);
      }
      if (started !== "started") {
        return turnRefusal(started, "The thread is running a turn; send with mode queue or steer.");
      }
      return ok({ status: "sent", mode: input.mode, reference: referenceOf(target) });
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
      const outcome = await cancelRunningTurn(input.windowId, target.id);
      if (typeof outcome !== "string") return fail("interrupt-refused", outcome.refused);
      return ok({
        status: outcome === "cancelled" ? "interrupted" : "idle",
        reference: referenceOf(target),
      });
    },

    organize: async (input, signal) => {
      if (input.action === "mark-unread") {
        return notInWork();
      }
      const resolved = resolveTarget(input.callerThreadId, input.reference);
      if (!resolved.ok) return resolved.response;
      const { target } = resolved;
      let until: ReturnType<typeof decodeUtcTimestamp> | undefined;
      if (input.action === "snooze") {
        try {
          until = decodeUtcTimestamp(input.snoozedUntil);
        } catch {
          return fail("invalid-input", "snoozedUntil must be an ISO timestamp.");
        }
      }
      const pin = input.action === "pin" || input.action === "unpin";
      if (pin && target.lifecycle !== "active")
        return fail("thread-not-found", "Target thread is not active.");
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
      const fields = { threadId: target.id, expectedVersion: target.version };
      const command: FolderThreadCommand = pin
        ? { kind: THREAD_COMMAND.folder.pin, ...fields, pinned: input.action === "pin" }
        : input.action === "snooze" && until !== undefined
          ? { kind: THREAD_COMMAND.folder.snooze, ...fields, until }
          : input.action === "unsnooze"
            ? { kind: THREAD_COMMAND.folder.wake, ...fields }
            : input.action === "settle"
              ? { kind: THREAD_COMMAND.folder.complete, ...fields }
              : input.action === "unsettle"
                ? { kind: THREAD_COMMAND.folder.reopen, ...fields }
                : {
                    kind: THREAD_COMMAND.folder.changeLifecycle,
                    ...fields,
                    lifecycle: input.action === "archive" ? "archived" : "active",
                  };
      const refused = await runCommand(
        input.windowId,
        command,
        "organize-failed",
        input.action === "settle" ? { settledBy: "agent" } : undefined,
      );
      if (refused !== undefined) return refused;
      return ok({
        status: "organized",
        action: input.action,
        reference: referenceOf(target),
        ...(input.action === "settle" && target.autoSettle === "never"
          ? { note: NEVER_SETTLE_NOTE }
          : {}),
      });
    },

    update: async (input, signal) => {
      const resolved = resolveTarget(input.callerThreadId, input.reference);
      if (!resolved.ok) return resolved.response;
      const { target } = resolved;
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
      const title =
        input.action === "regenerate-title"
          ? (await deps.regenerateTitle?.(input.windowId, target))?.trim()
          : input.title?.trim();
      if (title === undefined || title.length === 0) {
        return input.action === "regenerate-title"
          ? fail("regenerate-title-unavailable", "Could not regenerate a title for this thread.")
          : fail("invalid-input", "title is required for rename.");
      }
      const current = deps.readThread(target.id) ?? target;
      const refused = await runCommand(
        input.windowId,
        {
          kind: THREAD_COMMAND.folder.rename,
          threadId: current.id,
          expectedVersion: current.version,
          title,
        },
        "update-failed",
      );
      if (refused !== undefined) return refused;
      // A regenerated title is drawn from another thread's text, so only the
      // caller's own thread hears it back, as in Code.
      return ok({
        status: "updated",
        action: input.action,
        reference: referenceOf(target),
        ...(input.action === "rename" || String(target.id) === String(resolved.caller.id)
          ? { title }
          : {}),
      });
    },

    configure: async (input, signal) => {
      if (input.modelSelection === undefined) {
        const target = resolveThread(input.callerThreadId, input.reference);
        if (target === undefined) return fail("thread-not-found");
        return ok({
          status: "read",
          reference: referenceOf(target),
          providerInstanceId: String(target.providerInstanceId),
          modelId: String(target.modelId),
          ...(target.modelOptionValues === undefined
            ? {}
            : { modelOptionValues: target.modelOptionValues }),
          access: target.access,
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
      let nextModelOptionValues: ProviderModelOptionValues | undefined;
      let requestedReasoning: string | undefined;
      if (
        input.modelSelection.reasoning !== undefined ||
        input.modelSelection.options !== undefined
      ) {
        if (deps.readModelOptions === undefined) {
          return fail("reasoning-unsupported", "Only the person can set reasoning in this thread.");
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
      const gate = await requireApproval(
        input.callerThreadId,
        input.strict,
        `Change model on thread "${target.title}" to ${input.modelSelection.modelId}${
          requestedReasoning === undefined ? "" : ` (reasoning: ${requestedReasoning})`
        }?`,
        signal,
      );
      if (gate !== undefined) return gate;
      const refused = await runCommand(
        input.windowId,
        {
          kind: THREAD_COMMAND.folder.changeProvider,
          threadId: target.id,
          expectedVersion: target.version,
          providerInstanceId,
          modelId,
          ...(nextModelOptionValues === undefined
            ? {}
            : { modelOptionValues: nextModelOptionValues }),
        },
        "configure-failed",
      );
      if (refused !== undefined) return refused;
      return ok({
        status: "configured",
        reference: referenceOf(target),
        providerInstanceId: String(providerInstanceId),
        modelId: input.modelSelection.modelId,
        ...(requestedReasoning === undefined ? {} : { reasoning: requestedReasoning }),
        ...(nextModelOptionValues === undefined
          ? {}
          : { modelOptionValues: nextModelOptionValues }),
      });
    },

    transfer: async (input, signal) => {
      if (input.action === "merge-back") return notInWork();
      if (input.action === "status") {
        const target = resolveThread(input.callerThreadId, input.reference);
        if (target === undefined) return fail("thread-not-found");
        return ok({ status: "read", reference: referenceOf(target) });
      }
      const resolved = resolveTarget(input.callerThreadId, input.reference);
      if (!resolved.ok) return resolved.response;
      const { target } = resolved;
      const throughRequestId = deps.forkPoint(target.id, input.throughOperationId);
      if (throughRequestId === undefined) {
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
      const refused = await runCommand(
        input.windowId,
        {
          kind: THREAD_COMMAND.folder.fork,
          threadId: forkThreadId,
          sourceThreadId: target.id,
          throughRequestId,
          title: input.title?.trim() || `${target.title} (fork)`,
        },
        "fork-failed",
      );
      if (refused !== undefined) return refused;
      return ok({
        status: "forked",
        reference: `${String(forkThreadId)}@${String(target.projectId)}`,
        threadId: String(forkThreadId),
        throughOperationId: String(throughRequestId),
      });
    },

    queue: async (input, signal) => {
      const queue = deps.queue;
      if (queue === undefined) return fail("queue-unavailable");
      const isRead = input.action === "list" || input.action === "read";
      const scoped = isRead ? undefined : resolveTarget(input.callerThreadId, input.reference);
      if (scoped !== undefined && !scoped.ok) return scoped.response;
      const target =
        scoped?.ok === true ? scoped.target : resolveThread(input.callerThreadId, input.reference);
      if (target === undefined) return fail("thread-not-found");
      const scope = queueScopeOf(target.id);
      const snapshot = await readQueue(queue, scope);
      if ("refused" in snapshot) return fail("queue-unavailable", snapshot.refused);
      if (input.action === "list") {
        const offset = Math.max(0, input.cursor ?? 0);
        const limit = Math.min(50, Math.max(1, input.limit ?? 20));
        return ok({
          status: "listed",
          reference: referenceOf(target),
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
      const found = snapshot.items.find((item) => String(item.messageId) === input.queuedId);
      if (input.action === "read") {
        if (found === undefined) return fail("queued-item-not-found");
        return ok({
          status: "read",
          id: String(found.messageId),
          statusName: found.status,
          text: (found.payload?.prompt ?? "").slice(0, 16_000),
          createdAt: found.createdAt,
        });
      }
      if (input.queuedId === undefined || found === undefined) {
        return fail("queued-item-not-found");
      }
      const gate = await requireApproval(
        input.callerThreadId,
        input.strict,
        input.action === "edit"
          ? `Edit queued message ${input.queuedId} in "${target.title}"?\n\n${input.text ?? ""}`
          : `Queue action "${input.action}" on queued message ${input.queuedId} in "${target.title}"?`,
        signal,
      );
      if (gate !== undefined) return gate;
      const messageId = decodeQueueMessageId(input.queuedId);
      const base = {
        scope,
        requestId: decodeQueueRequestId(deps.uuid()),
        expectedVersion: decodeAggregateVersion(snapshot.version),
      };
      let command: ThreadMessageQueueCommand;
      let sender: MessageSender | undefined;
      if (input.action === "edit") {
        if (input.text === undefined || input.text.trim().length === 0 || scoped?.ok !== true) {
          return fail("invalid-input", "text is required for queue edit.");
        }
        const prepared = prepareAgentAuthoredPrompt({
          caller: scoped.caller,
          target,
          body: input.text,
          referencePrefix: "agent-queue-edit",
          confirmed: input.strict,
        });
        if (!prepared.ok) return prepared.response;
        command = { kind: "edit", ...base, messageId, prompt: prepared.text };
        sender = prepared.sender;
      } else if (input.action === "cancel") {
        command = { kind: "remove", ...base, messageId };
      } else if (input.action === "reorder") {
        const ids = snapshot.items
          .map((entry) => entry.messageId)
          .filter((id) => String(id) !== String(messageId));
        const index =
          input.beforeId === undefined || input.beforeId === null
            ? -1
            : ids.findIndex((id) => String(id) === input.beforeId);
        if (index < 0) ids.push(messageId);
        else ids.splice(index, 0, messageId);
        command = { kind: "reorder", ...base, messageIds: ids };
      } else {
        command = { kind: "send-now", ...base, messageId };
      }
      const outcome = await queue.execute(command, sender);
      if (outcome.status === "refused") {
        return fail(outcome.reason, outcome.message ?? "The thread's message queue refused it.");
      }
      if (outcome.status === "conflict") {
        return fail(
          "queue-conflict",
          "The thread message queue changed before this update could be applied; read the queue again and retry.",
        );
      }
      return ok({ status: outcome.status, queuedId: input.queuedId });
    },

    pendingRequests: async (input, signal) => {
      const questions = deps.questions;
      if (questions === undefined) return fail("pending-requests-unavailable");
      const isRead = input.action === "list" || input.action === "read";
      const scoped = isRead ? undefined : resolveTarget(input.callerThreadId, input.reference);
      if (scoped !== undefined && !scoped.ok) return scoped.response;
      const target =
        scoped?.ok === true ? scoped.target : resolveThread(input.callerThreadId, input.reference);
      if (target === undefined) return fail("thread-not-found");
      // Agents see and answer questions only, never an approval card.
      const pending = questions
        .list(target.id)
        .filter((request) => request.questionnaire?.personOnly !== true);
      if (input.action === "list") {
        return ok({
          status: "listed",
          reference: referenceOf(target),
          requests: pending.map((request) => ({
            requestId: request.requestId,
            kind: "question",
            text: request.text,
            requestedAt: request.requestedAt,
          })),
        });
      }
      const found = pending.find((request) => request.requestId === input.requestId);
      if (found === undefined) {
        return fail(
          "request-not-found",
          "No pending question with that requestId on this thread (approvals cannot be answered by agents).",
        );
      }
      if (input.action === "read") return ok({ status: "read", request: found });
      if (input.answers === undefined) return fail("invalid-input", "answers object is required.");
      if (found.secret) {
        return fail(
          "secret-question-forbidden",
          "Secret questions can only be answered by the person directly in the thread.",
        );
      }
      const gate = await requireApproval(
        input.callerThreadId,
        input.strict,
        `Respond to pending question ${found.requestId} on thread "${target.title}"?\nAnswers: ${JSON.stringify(input.answers)}`,
        signal,
      );
      if (gate !== undefined) return gate;
      if (scoped?.ok === true && String(scoped.caller.id) !== String(target.id)) {
        const marked = prepareAgentAuthoredPrompt({
          caller: scoped.caller,
          target,
          body: "",
          referencePrefix: "agent-question-answer",
        });
        if (!marked.ok) return marked.response;
      }
      const answered = await questions.answer(input.windowId, {
        callerThreadId: decodeThreadId(input.callerThreadId),
        threadId: target.id,
        requestId: found.requestId,
        answers: input.answers,
      });
      return answered.status === "answered"
        ? ok({ status: "responded", requestId: found.requestId })
        : fail("respond-refused", answered.message);
    },

    attach: async (input, signal) => {
      const stageAttachment = deps.stageAttachment;
      if (stageAttachment === undefined) return fail("attachments-unavailable");
      const resolved = resolveTarget(input.callerThreadId, input.reference);
      if (!resolved.ok) return resolved.response;
      const { caller, target } = resolved;
      const gate = await requireApproval(
        input.callerThreadId,
        input.strict,
        [
          `Attach ${String(input.paths.length)} file(s) and send a turn to "${target.title}"?`,
          ...input.paths.map((entry) => `- ${entry}`),
          ...(input.message === undefined ? [] : ["Message:", input.message]),
        ].join("\n"),
        signal,
      );
      if (gate !== undefined) return gate;
      // Files come from the caller's own folder: an agent attaches what its
      // own thread may read, never a path outside it. A Code caller has no
      // Work folder, so it attaches from the target's, as Code's attach does.
      const folder = await deps.readFolder(caller.own ?? target);
      if (folder === undefined) return fail("workspace-unavailable");
      let canonicalRoot: string;
      try {
        canonicalRoot = await realpath(path.resolve(folder));
      } catch {
        return fail("workspace-unavailable");
      }
      const files: Array<{
        readonly name: string;
        readonly mediaType: string;
        readonly bytes: Uint8Array;
      }> = [];
      for (const rawPath of input.paths) {
        const candidate = path.resolve(canonicalRoot, rawPath);
        let canonical: string;
        try {
          canonical = await realpath(candidate);
        } catch {
          return fail("file-not-found", `Could not read "${rawPath}".`);
        }
        if (canonical !== canonicalRoot && !canonical.startsWith(`${canonicalRoot}${path.sep}`)) {
          return fail(
            "path-outside-workspace",
            `Path "${rawPath}" is outside this thread's folder.`,
          );
        }
        const mediaType = ATTACHMENT_MEDIA_TYPES[path.extname(canonical).toLowerCase()];
        if (mediaType === undefined) {
          return fail("invalid-attachment", `"${rawPath}" is not a file type a thread can carry.`);
        }
        const info = await stat(canonical).catch(() => undefined);
        if (info === undefined || !info.isFile() || info.size > MAX_FOLDER_ATTACHMENT_BYTES) {
          return fail("invalid-attachment", `File "${rawPath}" is unreadable or exceeds 10 MiB.`);
        }
        files.push({
          name: path.basename(canonical),
          mediaType,
          bytes: new Uint8Array(await readFile(canonical)),
        });
      }
      const prepared = prepareAgentAuthoredPrompt({
        caller,
        target,
        body: input.message ?? "Attached files.",
        referencePrefix: "agent-thread-attach",
      });
      if (!prepared.ok) return prepared.response;
      const attachmentIds: string[] = [];
      for (const file of files) {
        try {
          attachmentIds.push(
            await stageAttachment(input.windowId, {
              threadId: target.id,
              displayName: file.name,
              mediaType: file.mediaType,
              bytes: file.bytes,
            }),
          );
        } catch (error) {
          // The files staged before this one were for this turn alone.
          await discardStaged(input.windowId, target.id, attachmentIds);
          return fail(
            "invalid-attachment",
            error instanceof Error ? error.message : "The file could not be attached.",
          );
        }
      }
      const started = await startTurn(input.windowId, {
        threadId: target.id,
        prompt: prepared.text,
        attachmentIds,
        sender: prepared.sender,
      });
      if (started !== "started") {
        // The files were staged for this turn alone; none is left behind.
        await discardStaged(input.windowId, target.id, attachmentIds);
        return turnRefusal(started, "The thread is running a turn; attach when it is idle.");
      }
      return ok({
        status: "attached",
        reference: referenceOf(target),
        files: files.map((file) => ({ name: file.name, bytes: file.bytes.byteLength })),
      });
    },
  };
}
