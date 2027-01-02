import type { CoordinatorScopeOrigin } from "@octant/contracts/code-operation-events";
import { THREAD_PROTOCOL, THREAD_ROUTE, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import {
  readToolEnabledThreadWithoutFolder,
  readToolEnabledTextView,
} from "../folderless/folderlessToolAuthority";
import { createHash } from "node:crypto";
import {
  decodeThreadId,
  type ThreadId,
  decodeCodeOperationCommand,
  type CodeOperationEventFrame,
  type CodeCheckoutIdentity,
  type ThreadWithCheckout,
  type MessageSender,
  type ThreadRoute,
  type ProjectId,
  type ThreadMessageQueuePayload,
  type ThreadMessageQueueScope,
  type ThreadQueueMessageId,
  type WindowId,
  type ThreadWithFolderGrant,
  type FolderTurnLookupResult,
  type FolderTurnState,
} from "@octant/contracts";
import { decodeCodeOperationEventFrame } from "@octant/contracts/code-operation-events";
import {
  activeFolderlessTurns,
  cleanedUpWorktreeSentence,
  parkedStopReleased,
  type CleanedUpWorktreeStanding,
  standingAttemptOutcome,
} from "@octant/domain";
import { isOctantHarnessOffRefusal } from "@octant/domain/octant-harness-policy";
import { Effect } from "effect";
import type {
  FolderlessThreadService,
  FolderlessThreadServiceExecutionContext,
} from "../folderless/folderlessThreadService";
import type { CheckoutThreadRouteService } from "../checkoutThreadRoutes";
import type { LiveTurnConnection } from "../liveTurn/liveTurnRegistry";
import type { Journal } from "../persistence/journal";
import type { PersistenceService } from "../persistence/persistenceService";
import type { SteeringAdmission } from "./deviceSteering";
import { queueHoldReason } from "./threadMessageQueuePort";
import type {
  ThreadMessageQueueInspection,
  ThreadMessageQueueInspectionInput,
  ThreadMessageQueueModePort,
  ThreadMessageQueueResource,
  ThreadMessageQueueTail,
} from "./threadMessageQueuePort";

export interface ThreadMessageQueuePortDependencies {
  /**
   * Whether the agent that wrote a waiting message may still reach this thread.
   * Asked as the message is about to go out, since a person may have changed a
   * coordinator's scope, or stopped it, while the message waited.
   */
  readonly senderStands?: (sender: MessageSender, threadId: string) => boolean;
  readonly persistence: Pick<
    PersistenceService,
    | "readThreadWithoutFolder"
    | "readFolderlessThreadView"
    | "readThreadWithCheckout"
    | "readCheckoutRuntimeWorks"
    | "readCodeCheckout"
    | "readProject"
    | "readProviderInstance"
  >;
  readonly journal: Pick<Journal, "replayAggregate">;
  readonly [THREAD_ROUTE.text]: {
    readonly read: FolderlessThreadService["read"];
    readonly execute: (
      command: unknown,
      context?: FolderlessThreadServiceExecutionContext,
    ) => Promise<unknown>;
  };
  readonly [THREAD_ROUTE.folder]: {
    readonly readThread: (id: ThreadId) => ThreadWithFolderGrant | undefined;
    readonly listTurns: (id: ThreadId) => ReadonlyArray<FolderTurnState>;
    readonly startFirstTurn: (
      windowId: WindowId,
      command: unknown,
      options?: { readonly admissionCurrent?: () => boolean; readonly sender?: MessageSender },
    ) => Promise<FolderTurnLookupResult>;
  };
  readonly [THREAD_ROUTE.checkout]: Pick<
    CheckoutThreadRouteService,
    "stageEvidence" | "executeOperation"
  >;
  /** A send can be preparing before its journal entry, or cleaning up after
   * its final one. Neither interval is free for another send. */
  readonly turnUnderWay: (scope: ThreadMessageQueueScope) => boolean;
  readonly isModeEnabled: (mode: ThreadRoute) => boolean;
  readonly isWindowLive: (windowId: WindowId) => boolean;
  readonly canAccess: (
    windowId: WindowId,
    mode: ThreadRoute,
    projectId: ProjectId | undefined,
    intent: ThreadMessageQueueInspectionInput["intent"],
  ) => boolean;
  readonly effectiveCheckoutThread?: (
    windowId: WindowId,
    thread: ThreadWithCheckout,
  ) => ThreadWithCheckout;
  /**
   * Where a checkout thread's managed worktree stands when the host removed its
   * folder. A message for such a thread is refused with the host's sentence
   * about it, not a bare "unavailable".
   */
  readonly cleanedUpWorktree?: (
    checkout: CodeCheckoutIdentity,
  ) => Promise<CleanedUpWorktreeStanding | undefined>;
  /**
   * Whether the thread's session is being compacted. Every turn is refused
   * meanwhile, so a queued message waits it out as it waits out a running turn.
   */
  readonly compacting?: (scope: ThreadMessageQueueScope) => boolean;
  /** An enqueued recovery cannot dispatch until the dead session has been settled. */
  readonly recoveryRequired?: (threadId: string) => boolean;
  readonly attachments: Pick<ThreadMessageQueueModePort, "retain" | "commit" | "release"> & {
    readonly prepare: (input: ThreadMessageQueueResource) => Promise<boolean>;
  };
  /**
   * Steering a Chat, Work or Code message into the turn already running. Without
   * it every message waits for a turn of its own.
   */
  readonly steering?: {
    /**
     * The running turn's connection once its runtime is answering the prompt;
     * nothing while the turn is still starting, so a message offered then is
     * `unavailable` and offered again, not refused for good.
     */
    readonly liveTurn: (threadId: string) => LiveTurnConnection | undefined;
    /**
     * Whether a message waiting under this scope may enter the running turn
     * (`createPersonSteering`). Undefined leaves it for the next turn.
     */
    readonly admit: (
      scope: ThreadMessageQueueScope,
      windowId: WindowId,
    ) => SteeringAdmission | undefined;
    /**
     * Whether the running turn takes a message of this origin
     * (`createScopedSteering`). One it does not take waits for its own turn.
     */
    readonly takesOrigin?: (
      threadId: string,
      origin: CoordinatorScopeOrigin | undefined,
    ) => boolean;
    /** Records the message on the running turn once the runtime took it. */
    readonly recordSteered: (input: {
      readonly scope: ThreadMessageQueueScope;
      readonly messageId: ThreadQueueMessageId;
      /** The window or paired device the message waited under. */
      readonly windowId: WindowId;
      readonly body: string;
      /** The person typed it, as the queue entry kept it. */
      readonly typedByPerson: boolean;
      /** Who wrote it when it was not the person here. */
      readonly sender?: MessageSender;
    }) => void;
  };
}

/**
 * Whether a queued message is text alone. Anything else it carries
 * (attachments, mentions, selections, a returned Side Chat draft, a review
 * finding, an execution policy) is resolved by turn admission, which a steered
 * note skips. A prompt that opens with `/` names a command only admission
 * reviews.
 */
function steerableText(payload: ThreadMessageQueuePayload): string | undefined {
  const {
    mode: _mode,
    prompt,
    contextInputPolicy: _policy,
    typedByPerson: _typed,
    ...rest
  } = payload;
  if (prompt.trim().length === 0 || prompt.trimStart().startsWith("/")) return undefined;
  const carriesMore = Object.values(rest).some(
    (value) => value !== undefined && !(Array.isArray(value) && value.length === 0),
  );
  return carriesMore ? undefined : prompt;
}

function tailStatus(status: string): ThreadMessageQueueTail["status"] {
  if (status === "completed") return "completed";
  if (status === "cancelled") return "cancelled";
  if (status === "failed" || status === "interrupted" || status === "ambiguous") return "failed";
  return "active";
}

function tailOf(id: string, status: string): ThreadMessageQueueTail {
  return {
    id,
    status: tailStatus(status),
    ...(status === "ambiguous" ? { unconfirmed: true as const } : {}),
    ...ordinaryFailure(status),
  };
}

/**
 * A turn parked on its account's usage limit that the thread has since moved
 * off: it no longer holds the thread, and reads as the provider's ordinary
 * refusal it was, so the queue goes on as it does after one ordinary failure.
 */
function releasedTail(id: string): ThreadMessageQueueTail {
  return { id, status: "failed", ordinaryFailure: true };
}

/**
 * The queue passes one ordinary failure by itself, so the boundary is the
 * mode's own word: only an outcome of exactly `failed` qualifies. `interrupted`
 * covers a person's stop and a turn a restart cut off, `ambiguous` an end the
 * host never learned, and `cancelled` the person's own cancel; each may leave
 * a delivery or an effect unsettled, and the queue holds on them.
 */
function ordinaryFailure(status: string): { readonly ordinaryFailure?: true } {
  return status === "failed" ? { ordinaryFailure: true } : {};
}

/**
 * Work has no `interrupted` status: a turn a restart cut off, or one the
 * runtime interrupted, is `failed` with that failure category.
 */
function workOutcome(turn: FolderTurnState): string {
  return turn.status === "failed" && turn.failure?.category === "interrupted"
    ? "interrupted"
    : turn.status;
}

function settledAs(source: string): {
  readonly status: "accepted" | "completed" | "failed" | "cancelled";
  readonly ordinaryFailure?: true;
} {
  const status = tailStatus(source);
  return status === "active" ? { status: "accepted" } : { status, ...ordinaryFailure(source) };
}

/** A Code operation's journaled frames, as far as the queue reads them. */
function codeOperationFrames(
  deps: Pick<ThreadMessageQueuePortDependencies, "journal">,
  operationId: string,
): ReadonlyArray<CodeOperationEventFrame> {
  return deps.journal
    .replayAggregate({
      aggregateType: THREAD_PROTOCOL.checkoutOperation,
      aggregateId: operationId,
      afterVersion: 0,
      limit: 256,
    })
    .map((event) => decodeCodeOperationEventFrame(event.payload));
}

/**
 * Whether a checkout turn was parked because the provider refused to resume the
 * thread's saved session. Its runtime work stays `waiting` for the person to
 * choose how to go on, but the operation has ended and the thread takes a new
 * turn, as the composer already reads it. Read as a running turn, it kept the
 * queue behind it for good: every later message was queued and none was sent
 * (observed after "Codex thread is no longer available for resume.").
 */
function resumeRefused(frames: ReadonlyArray<CodeOperationEventFrame>): boolean {
  const state = frames.findLast((frame) => frame.event.kind === "operation-state")?.event;
  return (
    state?.kind === "operation-state" &&
    state.state === "waiting" &&
    (state.failure?.category === "stale" || state.failure?.category === "tools-changed")
  );
}

/**
 * Whether a checkout turn stopped halfway and still keeps its thread's queue
 * waiting behind it, as `readFacts` reads the same turn.
 */
export function checkoutTurnParked(
  deps: Pick<ThreadMessageQueuePortDependencies, "journal">,
  thread: Parameters<typeof parkedStopReleased>[0],
  turn: { readonly id: string; readonly state: string },
): boolean {
  return (
    turn.state === "waiting" &&
    !parkedStopReleased(thread, turn.id) &&
    !resumeRefused(codeOperationFrames(deps, turn.id))
  );
}

function readFacts(
  deps: ThreadMessageQueuePortDependencies,
  scope: ThreadMessageQueueScope,
  windowId: WindowId,
) {
  if (scope.mode === THREAD_ROUTE.text) {
    const id = decodeThreadId(scope.threadId);
    const thread = readToolEnabledThreadWithoutFolder(deps.persistence, id);
    if (thread === undefined) return undefined;
    const turn = activeFolderlessTurns(
      deps.persistence.readFolderlessThreadView(id)?.turns ?? [],
    ).at(-1);
    const attempt = turn?.attempts.at(-1);
    return {
      thread,
      binding: {
        providerInstanceId: thread.providerInstanceId,
        modelId: thread.modelId,
        modelOptionValues: thread.modelOptionValues,
        projectId: thread.projectId,
        researchEnabled: thread.researchEnabled,
        researchRouting: thread.researchRouting,
        personalityInstructions: thread.personalityInstructions,
        multiModelPool: thread.multiModelPool,
      },
      ...(attempt === undefined
        ? {}
        : {
            tail: parkedStopReleased(thread, String(attempt.id))
              ? releasedTail(String(attempt.id))
              : tailOf(String(attempt.id), standingAttemptOutcome(attempt)),
          }),
    };
  }
  if (scope.mode === THREAD_ROUTE.folder) {
    const id = decodeThreadId(scope.threadId);
    const thread = deps[THREAD_ROUTE.folder].readThread(id);
    if (thread === undefined) return undefined;
    const turn = deps[THREAD_ROUTE.folder].listTurns(id).at(-1);
    return {
      thread,
      binding: {
        providerInstanceId: thread.providerInstanceId,
        modelId: thread.modelId,
        modelOptionValues: thread.modelOptionValues,
        projectId: thread.projectId,
        bindingRevisionId: thread.bindingRevisionId,
        workingDirectory: thread.workingDirectory,
        access: thread.access,
      },
      ...(turn === undefined
        ? {}
        : {
            tail: parkedStopReleased(thread, String(turn.turnId))
              ? releasedTail(String(turn.turnId))
              : tailOf(String(turn.turnId), workOutcome(turn)),
          }),
      markedDone: thread.completionConfirmed === true,
    };
  }
  const id = decodeThreadId(scope.threadId);
  const stored = deps.persistence.readThreadWithCheckout(id);
  if (stored === undefined) return undefined;
  const thread = deps.effectiveCheckoutThread?.(windowId, stored) ?? stored;
  const latest = deps.persistence
    .readCheckoutRuntimeWorks(id)
    .filter(({ work }) => work.kind === "provider-turn")
    .at(-1)?.work;
  const checkout = deps.persistence.readCodeCheckout(thread.checkoutId);
  return {
    thread,
    binding: {
      providerInstanceId: thread.providerInstanceId,
      modelId: thread.modelId,
      modelOptionValues: thread.modelOptionValues,
      projectId: thread.projectId,
      bindingRevisionId: thread.bindingRevisionId,
      checkoutId: thread.checkoutId,
      executionPolicy: thread.executionPolicy,
      permissionPersistence: thread.permissionPersistence,
      checkoutKind: checkout?.kind,
      ownershipReceiptId:
        checkout?.kind === "managed-worktree" ? checkout.ownershipReceiptId : undefined,
    },
    ...(latest === undefined
      ? {}
      : {
          tail: parkedStopReleased(thread, String(latest.id))
            ? releasedTail(String(latest.id))
            : latest.state === "waiting" &&
                resumeRefused(codeOperationFrames(deps, String(latest.id)))
              ? // Not an ordinary failure: the next message would be refused
                // the same way, so the queue holds for the person to look.
                { id: String(latest.id), status: "failed" as const }
              : tailOf(String(latest.id), latest.state),
        }),
    checkoutAvailable: checkout?.availability === "available",
  };
}

/**
 * What a send that threw tells the queue. While Octant Harness is off a mode
 * refuses before it records anything, so the queue holds for the person to
 * resume. After any other error only the mode's own record can say whether the
 * message started.
 */
function thrownAdmission(error: unknown): Awaited<ReturnType<ThreadMessageQueueModePort["admit"]>> {
  return error instanceof Error && isOctantHarnessOffRefusal(error.message)
    ? { status: "refused", reason: "admission-refused" }
    : { status: "unknown" };
}

export function createThreadMessageQueuePort(
  deps: ThreadMessageQueuePortDependencies,
): ThreadMessageQueueModePort {
  const inspect = (input: ThreadMessageQueueInspectionInput): ThreadMessageQueueInspection => {
    if (!deps.isWindowLive(input.windowId)) return { status: "held", reason: "authority-revoked" };
    if (!deps.isModeEnabled(input.scope.mode))
      return { status: "held", reason: "thread-unavailable" };
    const facts = readFacts(deps, input.scope, input.windowId);
    if (facts === undefined) return { status: "held", reason: "not-found" };
    if (!deps.canAccess(input.windowId, input.scope.mode, facts.thread.projectId, input.intent))
      return { status: "held", reason: "unauthorized" };
    const project =
      facts.thread.projectId === undefined
        ? undefined
        : deps.persistence.readProject(facts.thread.projectId);
    const readOnly =
      input.intent === "read" || input.intent === "pause" || input.intent === "remove";
    if (
      !readOnly &&
      (facts.thread.lifecycle !== "active" ||
        facts.thread.completedAt !== undefined ||
        (facts.thread.projectId !== undefined && project?.lifecycle !== "active") ||
        ("checkoutAvailable" in facts && !facts.checkoutAvailable) ||
        // A folder thread a person marked Done takes no new message: the queue
        // keeps what it holds, shown as held, until the thread is reopened.
        ("markedDone" in facts && facts.markedDone))
    )
      return { status: "held", reason: "thread-unavailable" };
    const provider = deps.persistence.readProviderInstance(facts.thread.providerInstanceId);
    const binding = createHash("sha256")
      .update(
        JSON.stringify({
          ...facts.binding,
          provider:
            provider === undefined
              ? undefined
              : {
                  id: provider.id,
                  driverKind: provider.driverKind,
                  configuration: provider.configuration,
                  enabled: provider.enabled,
                  environmentPolicy: provider.environmentPolicy,
                  dataTags: provider.dataTags,
                },
          providerPolicy:
            project !== undefined && "providerPolicy" in project
              ? project.providerPolicy
              : undefined,
        }),
      )
      .digest("hex");
    return {
      status:
        facts.tail?.status === "active" ||
        deps.turnUnderWay(input.scope) ||
        deps.recoveryRequired?.(String(input.scope.threadId)) === true ||
        deps.compacting?.(input.scope) === true
          ? "busy"
          : "ready",
      binding,
      providerInstanceId: String(facts.thread.providerInstanceId),
      ...(facts.tail === undefined ? {} : { tail: facts.tail }),
    };
  };

  const reconcile: ThreadMessageQueueModePort["reconcile"] = async ({
    scope,
    messageId,
    codeOperationId,
  }) => {
    if (scope.mode === THREAD_ROUTE.text) {
      const view = readToolEnabledTextView(deps.persistence, decodeThreadId(scope.threadId));
      if (view === undefined) return { status: "unknown" };
      const turn = view.turns.find(
        (candidate) => String(candidate.submissionId) === String(messageId),
      );
      if (turn === undefined) return { status: "not-admitted" };
      const attempt = turn.attempts.at(-1);
      if (attempt !== undefined && parkedStopReleased(view.thread, String(attempt.id)))
        return { status: "failed", ordinaryFailure: true };
      return settledAs(attempt === undefined ? "queued" : standingAttemptOutcome(attempt));
    }
    if (scope.mode === THREAD_ROUTE.folder) {
      const id = decodeThreadId(scope.threadId);
      const folderThread = deps[THREAD_ROUTE.folder].readThread(id);
      if (folderThread === undefined) return { status: "unknown" };
      const turns = deps[THREAD_ROUTE.folder].listTurns(id);
      const turn = turns.find((candidate) => String(candidate.requestId) === String(messageId));
      if (turn === undefined) return { status: "not-admitted" };
      // Resuming after a usage reset starts a new folder turn. The original
      // refusal stays waiting in history. Release that head and let inspect
      // decide whether the current turn permits dispatch of the next message.
      const supersededLimit =
        turn.status === "waiting" &&
        turn.failure?.usageLimit !== undefined &&
        turn !== turns.at(-1);
      if (supersededLimit || parkedStopReleased(folderThread, String(turn.turnId)))
        return { status: "failed", ordinaryFailure: true };
      return settledAs(workOutcome(turn));
    }
    const id = decodeThreadId(scope.threadId);
    const operationId = codeOperationId ?? messageId;
    const checkoutThread = deps.persistence.readThreadWithCheckout(id);
    if (checkoutThread === undefined) return { status: "unknown" };
    const frames = codeOperationFrames(deps, String(operationId));
    if (frames.some((frame) => String(frame.threadId) !== String(scope.threadId)))
      return { status: "unknown" };
    const result = frames.findLast((frame) => frame.event.kind === "operation-result")?.event;
    if (
      result?.kind === "operation-result" &&
      (result.result.kind === "operation-failed" || result.result.kind === "provider-turn-state") &&
      result.result.admission === "refused"
    )
      return { status: "not-admitted" };
    if (!frames.some((frame) => frame.event.kind === "conversation-turn-started")) {
      return {
        status:
          frames.length === 0 ||
          (result?.kind === "operation-result" && result.result.kind === "operation-failed")
            ? "not-admitted"
            : "unknown",
      };
    }
    const work = deps.persistence
      .readCheckoutRuntimeWorks(id)
      .find(({ work }) => String(work.id) === String(operationId))?.work;
    if (work !== undefined && parkedStopReleased(checkoutThread, String(work.id)))
      return { status: "failed", ordinaryFailure: true };
    if (work?.state === "waiting" && resumeRefused(frames)) return { status: "failed" };
    if (work !== undefined) return settledAs(work.state);
    if (result?.kind === "operation-result") {
      if (result.result.kind === "operation-failed") return { status: "failed" };
      if (result.result.kind === "provider-turn-state") {
        const status = tailStatus(result.result.state);
        if (status !== "active") return { status };
      }
    }
    return { status: "unknown" };
  };

  const senderStands = (sender: MessageSender | undefined, threadId: unknown): boolean =>
    sender === undefined || deps.senderStands?.(sender, String(threadId)) !== false;

  const steering = deps.steering;
  const steer: ThreadMessageQueueModePort["steer"] =
    steering === undefined
      ? undefined
      : async ({ scope, messageId, payload, sender, windowId, coordinatorScopeOrigin, asking }) => {
          // Every mode steers under the same checks (maintainer decision, 2026-12-13).
          if (scope.mode !== payload.mode) return "unavailable";
          if (!senderStands(sender, scope.threadId)) return "unavailable";
          const text = steerableText(payload);
          if (text === undefined) return "unavailable";
          if (
            deps.compacting?.(scope) === true ||
            deps.recoveryRequired?.(String(scope.threadId)) === true
          )
            return "unavailable";
          const facts = readFacts(deps, scope, windowId);
          if (facts === undefined) return "unavailable";
          const live = steering.liveTurn(String(scope.threadId));
          const steerTurn = live?.connection.steer;
          // The turn must be running on the thread's own provider: a message
          // queued under the current binding never reaches a turn admitted
          // under an earlier one.
          if (
            live === undefined ||
            steerTurn === undefined ||
            String(live.providerInstanceId) !== String(facts.thread.providerInstanceId)
          )
            return "unavailable";
          // Late, since it may hold the running turn to a device's limits.
          const admission = steering.admit(scope, windowId);
          if (admission === undefined) return "unavailable";
          // Last, since the turn may lose its origin to words that join it.
          if (steering.takesOrigin?.(String(scope.threadId), coordinatorScopeOrigin) === false) {
            admission.declined();
            return "unavailable";
          }
          asking?.();
          const outcome = await Effect.runPromise(
            steerTurn({ sessionId: live.sessionId, message: text, source: "person" }).pipe(
              Effect.catch(() => Effect.succeed("unsupported" as const)),
            ),
          );
          if (outcome !== "steered") {
            admission.declined();
            return "refused";
          }
          try {
            steering.recordSteered({
              scope,
              messageId,
              windowId,
              body: text,
              typedByPerson: payload.typedByPerson === true,
              ...(sender === undefined ? {} : { sender }),
            });
          } catch {
            // The runtime already took the message; reporting it unsteered
            // now would send it a second time as a turn of its own.
          }
          return "steered";
        };

  return {
    inspect: async (input) => {
      const inspected = inspect(input);
      if (
        inspected.status === "held" ||
        input.scope.mode !== THREAD_ROUTE.checkout ||
        input.intent === "read" ||
        input.intent === "pause" ||
        input.intent === "remove" ||
        deps.cleanedUpWorktree === undefined
      ) {
        return inspected;
      }
      const thread = deps.persistence.readThreadWithCheckout(decodeThreadId(input.scope.threadId));
      const checkout =
        thread === undefined ? undefined : deps.persistence.readCodeCheckout(thread.checkoutId);
      const standing = checkout === undefined ? undefined : await deps.cleanedUpWorktree(checkout);
      return standing === undefined
        ? inspected
        : {
            status: "held",
            reason: "thread-unavailable",
            message: cleanedUpWorktreeSentence(standing),
          };
    },
    reconcile,
    ...(steer === undefined ? {} : { steer }),
    retain: (input) => {
      if (
        input.scope.mode === THREAD_ROUTE.text &&
        readToolEnabledThreadWithoutFolder(
          deps.persistence,
          decodeThreadId(input.scope.threadId),
        ) === undefined
      )
        return { status: "refused", reason: "not-found" };
      return deps.attachments.retain(input);
    },
    commit: deps.attachments.commit,
    release: deps.attachments.release,
    admit: async (input) => {
      const inspection = await inspect({
        scope: input.scope,
        windowId: input.windowId,
        intent: "dispatch",
      });
      if (inspection.status === "held")
        return { status: "refused", reason: queueHoldReason(inspection.reason) };
      if (inspection.binding !== input.binding)
        return { status: "refused", reason: "binding-changed" };
      if (inspection.status === "busy" || input.signal.aborted)
        return { status: "refused", reason: "admission-refused" };
      if (input.scope.mode !== input.payload.mode)
        return { status: "refused", reason: "admission-refused" };
      if (!senderStands(input.sender, input.scope.threadId))
        return { status: "refused", reason: "authority-revoked" };
      if (!(await deps.attachments.prepare(input)))
        return { status: "refused", reason: "content-unavailable" };
      // Restoring attachment metadata can await disk reads. Recheck authority
      // after those reads rather than treating enqueue as a lasting grant.
      const current = await inspect({
        scope: input.scope,
        windowId: input.windowId,
        intent: "dispatch",
      });
      if (current.status === "held")
        return { status: "refused", reason: queueHoldReason(current.reason) };
      if (input.signal.aborted) return { status: "refused", reason: "authority-revoked" };
      if (current.binding !== input.binding)
        return { status: "refused", reason: "binding-changed" };
      if (current.status === "busy") return { status: "refused", reason: "admission-refused" };
      const admissionCurrent = (): boolean => {
        if (input.signal.aborted || !senderStands(input.sender, input.scope.threadId)) return false;
        const latest = inspect({
          scope: input.scope,
          windowId: input.windowId,
          intent: "dispatch",
        });
        if (latest.status === "held" || latest.binding !== input.binding) return false;
        const ownTail =
          input.scope.mode === THREAD_ROUTE.text
            ? deps.persistence
                .readFolderlessThreadView(decodeThreadId(input.scope.threadId))
                ?.turns.find((turn) => String(turn.submissionId) === String(input.messageId))
                ?.attempts.at(-1)?.id
            : input.scope.mode === THREAD_ROUTE.checkout
              ? (input.codeOperationId ?? input.messageId)
              : input.messageId;
        if (latest.tail !== undefined && String(latest.tail.id) === String(ownTail))
          return latest.tail.status === "active";
        return latest.tail?.id === current.tail?.id && latest.tail?.status === current.tail?.status;
      };
      try {
        const { mode: _mode, typedByPerson: _typed, ...message } = input.payload;
        // Kept on the entry by the person's own route, which strips the claim
        // from every other caller, and by an edit that only a person made.
        const typed = input.payload.typedByPerson === true ? { typedByPerson: true as const } : {};
        const sentBy = input.sender === undefined ? {} : { sender: input.sender };
        if (input.scope.mode === THREAD_ROUTE.text) {
          const { thread } = deps[THREAD_ROUTE.text].read(decodeThreadId(input.scope.threadId));
          return await new Promise((resolve) => {
            deps[THREAD_ROUTE.text]
              .execute(
                {
                  kind: THREAD_COMMAND.text.sendTurn,
                  threadId: thread.id,
                  expectedVersion: thread.version,
                  submissionId: input.messageId,
                  ...message,
                },
                {
                  windowId: input.windowId,
                  admissionCurrent,
                  onTurnAccepted: () => resolve({ status: "accepted" }),
                  ...typed,
                  ...sentBy,
                },
              )
              .then(
                async () => {
                  try {
                    const state = await reconcile(input);
                    resolve(
                      state.status === "not-admitted"
                        ? { status: "refused", reason: "admission-refused" }
                        : state.status === "unknown"
                          ? { status: "unknown" }
                          : { status: "accepted" },
                    );
                  } catch {
                    resolve({ status: "unknown" });
                  }
                },
                (error: unknown) => resolve(thrownAdmission(error)),
              );
          });
        }
        if (input.scope.mode === THREAD_ROUTE.folder) {
          const thread = deps[THREAD_ROUTE.folder].readThread(decodeThreadId(input.scope.threadId));
          if (thread?.bindingRevisionId === undefined)
            return { status: "refused", reason: "thread-unavailable" };
          const result = await deps[THREAD_ROUTE.folder].startFirstTurn(
            input.windowId,
            {
              kind: THREAD_COMMAND.folder.startTurn,
              requestId: input.messageId,
              turnId: input.messageId,
              threadId: thread.id,
              ...message,
              authority: {
                hostId: "local",
                projectId: thread.projectId,
                bindingRevisionId: thread.bindingRevisionId,
                workingDirectory: thread.workingDirectory ?? ".",
                ...(thread.workingFolderId === undefined
                  ? {}
                  : { workingFolderId: thread.workingFolderId }),
                confinementPosture: "project-root-confined",
                providerInstanceId: thread.providerInstanceId,
                modelId: thread.modelId,
              },
            },
            { admissionCurrent, ...typed, ...sentBy },
          );
          return result.kind === "accepted"
            ? { status: "accepted" }
            : { status: "refused", reason: "admission-refused" };
        }
        const thread = deps.persistence.readThreadWithCheckout(
          decodeThreadId(input.scope.threadId),
        );
        const checkoutPort = deps[THREAD_ROUTE.checkout];
        if (
          thread === undefined ||
          checkoutPort.stageEvidence === undefined ||
          checkoutPort.executeOperation === undefined
        )
          return { status: "refused", reason: "thread-unavailable" };
        const prompt = await checkoutPort.stageEvidence(input.windowId, thread.id, message.prompt);
        const finalInspection = await inspect({
          scope: input.scope,
          windowId: input.windowId,
          intent: "dispatch",
        });
        if (finalInspection.status === "held")
          return { status: "refused", reason: queueHoldReason(finalInspection.reason) };
        if (input.signal.aborted || !senderStands(input.sender, input.scope.threadId))
          return { status: "refused", reason: "authority-revoked" };
        if (finalInspection.binding !== input.binding)
          return { status: "refused", reason: "binding-changed" };
        if (finalInspection.status === "busy")
          return { status: "refused", reason: "admission-refused" };
        const result = await checkoutPort.executeOperation(
          input.windowId,
          decodeCodeOperationCommand({
            ...message,
            kind: "start-provider-turn",
            operationId: input.codeOperationId ?? input.messageId,
            sessionId: input.codeOperationId ?? input.messageId,
            threadId: thread.id,
            checkoutId: thread.checkoutId,
            prompt,
          }),
          {
            admissionCurrent,
            ...typed,
            ...sentBy,
            coordinatorScopeOrigin: input.coordinatorScopeOrigin,
          },
        );
        if (
          (result.kind === "provider-turn-state" || result.kind === "operation-failed") &&
          result.admission === "refused"
        )
          return {
            status: "refused",
            reason:
              result.failure?.category === "unauthorized"
                ? "authority-revoked"
                : "admission-refused",
          };
        return result.kind === "provider-turn-state"
          ? { status: "accepted" }
          : { status: "refused", reason: "admission-refused" };
      } catch (error) {
        return thrownAdmission(error);
      }
    },
  };
}
