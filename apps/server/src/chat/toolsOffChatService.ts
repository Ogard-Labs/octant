import {
  LOCAL_HOST_ID,
  decodeAggregateVersion,
  decodeCapacityReservationId,
  decodeChatAttempt,
  decodeChatAttemptId,
  decodeChatThread,
  decodeChatThreadId,
  decodeChatTurnId,
  decodeContextManifestId,
  decodeContextSubjectRef,
  decodeDiagnosticFailureCode,
  decodeProviderSessionId,
  decodeSpendCeilingReservationId,
  decodeToolsOffChatCreation,
  decodeToolsOffChatMessage,
  decodeUtcTimestamp,
  type ChatAttempt,
  type ChatContentReference,
  type ChatFailure,
  type ChatThread,
  type ChatThreadId,
  type ChatThreadView,
  type ChatTurn,
} from "@octant/contracts";
import { beginToolsOffChatTurn, defaultShellSettings, transitionChatAttempt } from "@octant/domain";
import { makeUnobservedProviderCapacityFacts } from "../context/contextRuntime";
import type { ProviderCapacityScheduler } from "../context/providerCapacityScheduler";
import { readAggregateVersion, writeChatContent } from "../persistence/chatProjection";
import type { PersistenceService } from "../persistence/persistenceService";
import { threadMoveHeld } from "../persistence/threadMoveOwnership";
import type { OllamaFetch } from "../providers/ollamaEndpoint";
import { toolsOffChatEndpoint, type ToolsOffMessage } from "../providers/toolsOffChatEndpoint";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import type { SpendCeilingService } from "../spendCeilingService";
import { ChatServiceError, prepareChatContent } from "./chatService";

interface ToolsOffChatOptions {
  readonly persistence: PersistenceService;
  readonly clock: () => string;
  readonly uuid: () => string;
  readonly capacityScheduler: ProviderCapacityScheduler;
  readonly spendCeiling: Pick<SpendCeilingService, "admit" | "settle" | "abandon">;
  /** Only the local person's own create or send. No automation or delegation. */
  readonly localPersonAuthorized: (threadId: ChatThreadId | undefined) => boolean;
  /** Record even a request that supplied no usage, as unreported. */
  readonly recordUsage: (thread: ChatThread, usage: ChatAttempt["usage"]) => void;
  readonly fetch?: OllamaFetch;
}

function refuse(category: ChatFailure["category"], message: string): never {
  throw new ChatServiceError({ category, message });
}

function decodeInput<T>(decode: (input: unknown) => T, input: unknown): T {
  try {
    return decode(input);
  } catch {
    return refuse("invalid", "Tools off accepts only a plain text conversation.");
  }
}

/**
 * Internal only. Ordinary Chat commands cannot enter this service, and the
 * host does not register a route until the other thread authorities enforce
 * the same restriction. The only provider dependency is a one-request HTTP
 * adapter. There is no root, session, tool catalogue or context resolver.
 */
export class ToolsOffChatService {
  readonly #options: ToolsOffChatOptions;

  constructor(options: ToolsOffChatOptions) {
    this.#options = options;
  }

  create(input: unknown): ChatThread {
    const creation = decodeInput(decodeToolsOffChatCreation, input);
    this.#authorize(undefined);
    this.#endpoint(creation);
    const { persistence, clock, uuid } = this.#options;
    const now = decodeUtcTimestamp(clock());
    const thread = decodeChatThread({
      ...creation,
      id: decodeChatThreadId(uuid()),
      lifecycle: "active",
      researchEnabled: false,
      researchRouting: "automatic",
      restartContinuationOff: true,
      // Required by Chat's stored shape. No instructions are sent.
      personalityInstructions: "Be calm, direct, and useful.",
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
    persistence.journal.append({
      aggregate: { aggregateType: "chat-thread", aggregateId: thread.id },
      expectedVersion: 0,
      events: [this.#event("chat.thread-created@1", { kind: "thread-created", thread })],
    });
    return thread;
  }

  async send(input: unknown, signal: AbortSignal): Promise<ChatTurn> {
    const message = decodeInput(decodeToolsOffChatMessage, input);
    const { threadId, submissionId, expectedVersion, prompt } = message;
    const { persistence, clock, uuid } = this.#options;
    this.#authorize(threadId);
    const stored = this.#activeThread(threadId);
    // Only persisted account and model facts may be read before this point.
    // In particular never probe an unknown provider to find out if it works.
    const endpoint = this.#endpoint(stored);
    const version = readAggregateVersion(persistence.connection, "chat-thread", threadId);
    const thread = { ...stored, version };
    const view = persistence.readChatThreadView(threadId);
    if (
      view === undefined ||
      view.thread.toolsOff !== true ||
      view.thread.id !== threadId ||
      view.thread.providerInstanceId !== thread.providerInstanceId ||
      view.thread.modelId !== thread.modelId
    ) {
      return refuse("unavailable", "The conversation is unavailable.");
    }
    const existing = view.turns.find((turn) => turn.submissionId === submissionId);
    if (existing !== undefined) {
      if (readText(view, existing.userMessageRef, "user") !== prompt) {
        return refuse("invalid", "This submission was already used for another message.");
      }
      return existing;
    }
    if (expectedVersion !== version) return refuse("stale", "Reload this conversation.");
    if (signal.aborted) return refuse("interrupted", "The message was cancelled.");
    const send = endpoint.prepare([...history(view), { role: "user", text: prompt }]);
    if (send === undefined) return refuse("invalid", "This conversation exceeds the model limit.");
    const user = prepareChatContent(uuid(), threadId, "user", prompt);
    const createdAt = decodeUtcTimestamp(clock());
    const turn = beginToolsOffChatTurn(thread, {
      turnId: decodeChatTurnId(uuid()),
      attemptId: decodeChatAttemptId(uuid()),
      // Fresh, journal-local identifiers required by Chat. Neither leaves
      // the store or identifies a resumable session or shared context.
      providerSessionId: decodeProviderSessionId(uuid()),
      contextManifestId: decodeContextManifestId(uuid()),
      userMessageRef: user.reference,
      submissionId,
      sequence: view.turns.length + 1,
      expectedVersion,
      createdAt,
    });
    const first = turn.attempts[0];
    if (first === undefined) throw new Error("A new Chat turn requires an attempt.");
    const attempt = transitionChatAttempt(first, { outcome: "streaming", updatedAt: createdAt });
    const aggregate = { aggregateType: "chat-thread", aggregateId: threadId };
    const reservation = this.#reserve(thread, endpoint.contextWindow);
    let outcome: "cancelled" | "interrupted" | "completed" = "cancelled";
    let usage: ChatAttempt["usage"];
    try {
      persistence.journal.append(
        {
          aggregate,
          expectedVersion,
          events: [
            this.#event("chat.thread-updated@1", {
              kind: "thread-updated",
              thread: {
                ...thread,
                version: decodeAggregateVersion(version + 1),
                updatedAt: createdAt,
              },
            }),
            this.#event("chat.turn-created@1", {
              kind: "turn-created",
              turn: { ...turn, attempts: [attempt] },
            }),
          ],
        },
        { beforeEvents: (connection) => writeChatContent(connection, user.input) },
      );
      // Recheck at dispatch, after admission and the journal's listeners.
      let text: string | undefined;
      try {
        const response = await send(signal, () => {
          this.#authorize(threadId);
          const latest = this.#activeThread(threadId);
          const current = this.#endpoint(latest);
          if (
            signal.aborted ||
            outcome !== "cancelled" ||
            latest.providerInstanceId !== thread.providerInstanceId ||
            latest.modelId !== thread.modelId ||
            current.contextWindow !== endpoint.contextWindow ||
            current.maxOutputTokens !== endpoint.maxOutputTokens ||
            readAggregateVersion(persistence.connection, "chat-thread", threadId) !== version + 2
          ) {
            refuse("stale", "This conversation changed before sending.");
          }
          reservation.start();
          outcome = "interrupted";
        });
        usage = response.usage;
        if (!signal.aborted && response.text !== undefined) {
          text = response.text;
          outcome = "completed";
        }
      } catch {
        // An invalid frame may contain private data or a tool request. Never
        // publish it, retry it, or continue the response on a different path.
        text = undefined;
      }
      const assistant =
        signal.aborted || text === undefined
          ? undefined
          : prepareChatContent(uuid(), threadId, "assistant", text);
      const settled = decodeChatAttempt({
        ...transitionChatAttempt(attempt, {
          outcome: signal.aborted ? "cancelled" : assistant === undefined ? "failed" : "completed",
          updatedAt: decodeUtcTimestamp(clock()),
          ...(signal.aborted || assistant !== undefined
            ? {}
            : { failure: { code: decodeDiagnosticFailureCode("text-only-response-unavailable") } }),
        }),
        responseRefs: assistant === undefined ? [] : [assistant.reference],
        ...(usage === undefined ? {} : { usage }),
      });
      persistence.journal.append(
        {
          aggregate,
          expectedVersion: version + 2,
          events: [
            this.#event("chat.attempt-updated@1", { kind: "attempt-updated", attempt: settled }),
          ],
        },
        {
          beforeEvents: (connection) => {
            if (assistant !== undefined) writeChatContent(connection, assistant.input);
          },
        },
      );
      return { ...turn, attempts: [settled] };
    } finally {
      reservation.release(outcome, usage);
    }
  }

  #activeThread(threadId: ChatThreadId): ChatThread {
    const thread = this.#options.persistence.readChatThread(threadId);
    if (
      thread?.toolsOff !== true ||
      thread.id !== threadId ||
      thread.lifecycle !== "active" ||
      thread.completedAt !== undefined ||
      thread.snooze !== undefined ||
      thread.usageResume !== undefined
    ) {
      return refuse("unauthorized", "An active Tools off conversation is required.");
    }
    return thread;
  }

  #authorize(threadId: ChatThreadId | undefined): void {
    const { persistence, localPersonAuthorized } = this.#options;
    const status = persistence.status();
    if (
      status.state !== "current" ||
      status.integrity !== "ok" ||
      typeof this.#options.recordUsage !== "function"
    ) {
      refuse("unavailable", "Chat is unavailable.");
    }
    if (
      localPersonAuthorized(threadId) !== true ||
      !(persistence.readShellSettings()?.settings ?? defaultShellSettings()).chatEnabled ||
      (threadId !== undefined && threadMoveHeld(persistence.journal, threadId))
    ) {
      refuse("unauthorized", "This conversation is unavailable.");
    }
  }

  #endpoint(selection: Pick<ChatThread, "providerInstanceId" | "modelId">) {
    const { persistence, fetch } = this.#options;
    const { providerInstanceId, modelId } = selection;
    const endpoint = toolsOffChatEndpoint({
      providerInstanceId,
      modelId,
      instance: persistence.readProviderInstance(providerInstanceId),
      catalog: persistence.readProviderCatalog?.(providerInstanceId),
      fetch,
    });
    if (endpoint === undefined) {
      return refuse("unsupported", "Tools off requires a verified local text endpoint.");
    }
    return endpoint;
  }

  #reserve(thread: ChatThread, estimatedTokens: number) {
    const { capacityScheduler: scheduler, spendCeiling, uuid, clock, recordUsage } = this.#options;
    const limits = makeUnobservedProviderCapacityFacts({
      scheduler,
      now: () => decodeUtcTimestamp(clock()),
    })(thread);
    if (limits !== undefined) {
      scheduler.observeProviderFacts({
        limits,
        enforcement: { kind: "observable-api", maxObservableConcurrency: 2 },
      });
    }
    const reservationId = decodeCapacityReservationId(uuid());
    const spendId = decodeSpendCeilingReservationId(reservationId);
    const submission = scheduler.submit({
      reservationId,
      subject: decodeContextSubjectRef({ aggregateType: "chat-thread", aggregateId: thread.id }),
      providerInstanceId: thread.providerInstanceId,
      modelId: thread.modelId,
      estimatedTokens,
      requests: 1,
      origin: "thread",
    });
    if (submission.status !== "dispatched") {
      scheduler.recordTerminal({ reservationId, outcome: "timeout" });
      return refuse("waiting", "This provider is busy.");
    }
    try {
      const admission = spendCeiling.admit({
        reservationId: spendId,
        threadType: "chat-thread",
        threadId: thread.id,
        turnUpperBoundTokens: estimatedTokens,
        estimatedCostUsdMicros: "unknown",
      });
      if (admission.status === "refused") refuse("unavailable", admission.refusal.message);
    } catch (error) {
      scheduler.releaseUnstarted(reservationId);
      throw error;
    }
    const release = (
      outcome: "cancelled" | "interrupted" | "completed",
      usage: ChatAttempt["usage"],
    ) => {
      if (outcome === "cancelled") {
        try {
          spendCeiling.abandon({ reservationId: spendId });
        } finally {
          scheduler.releaseUnstarted(reservationId);
        }
        return;
      }
      const tokens = usage === undefined ? undefined : usage.inputTokens + usage.outputTokens;
      try {
        try {
          recordUsage(thread, usage);
        } finally {
          spendCeiling.settle({
            reservationId: spendId,
            ...(tokens === undefined ? {} : { observedTokens: tokens }),
          });
        }
      } finally {
        scheduler.recordTerminal({
          reservationId,
          outcome,
          ...(tokens === undefined ? {} : { actualTokens: tokens }),
        });
      }
    };
    return { start: () => scheduler.markRunning(reservationId), release };
  }

  #event(eventName: string, payload: unknown) {
    const { uuid, clock } = this.#options;
    return {
      eventId: uuid(),
      eventName,
      eventVersion: 1,
      hostId: LOCAL_HOST_ID,
      correlationId: uuid(),
      actor: {
        kind: eventName === "chat.attempt-updated@1" ? "system" : "local-user",
        actorId: OCTANT_LOCAL_ACTOR_ID,
      },
      occurredAt: clock(),
      payload,
    };
  }
}

function readText(
  view: ChatThreadView,
  reference: ChatContentReference,
  role: ToolsOffMessage["role"],
): string {
  const content = view.contents.find((body) => body.contentId === reference.contentId);
  if (content?.role !== role || content.digest !== reference.digest) {
    return refuse("unavailable", "Conversation text is unavailable.");
  }
  return content.body;
}

// A newly introduced source of context must opt in explicitly.
const TEXT_TURN_FIELDS = new Set([
  "id",
  "threadId",
  "submissionId",
  "sequence",
  "userMessageRef",
  "attachmentIds",
  "attempts",
  "createdAt",
]);
const TEXT_ATTEMPT_FIELDS = new Set([
  "id",
  "threadId",
  "turnId",
  "providerInstanceId",
  "providerSessionId",
  "modelId",
  "contextManifestId",
  "outcome",
  "responseRefs",
  "citationIds",
  "usage",
  "failure",
  "createdAt",
  "updatedAt",
]);

function history(view: ChatThreadView): ReadonlyArray<ToolsOffMessage> {
  if (
    view.attachments.length > 0 ||
    view.citations.length > 0 ||
    view.workItems.length > 0 ||
    view.followUp !== undefined ||
    view.routeDecisions !== undefined
  ) {
    return refuse("invalid", "Only plain text history is available with Tools off.");
  }
  const messages: ToolsOffMessage[] = [];
  for (const turn of view.turns) {
    const attempt = turn.attempts[0];
    if (
      turn.threadId !== view.thread.id ||
      turn.submissionId === undefined ||
      turn.attempts.length !== 1 ||
      attempt === undefined ||
      attempt.threadId !== view.thread.id ||
      attempt.turnId !== turn.id ||
      attempt.providerInstanceId !== view.thread.providerInstanceId ||
      attempt.modelId !== view.thread.modelId ||
      turn.attachmentIds.length > 0 ||
      attempt.citationIds.length > 0 ||
      Object.keys(turn).some((key) => !TEXT_TURN_FIELDS.has(key)) ||
      Object.keys(attempt).some((key) => !TEXT_ATTEMPT_FIELDS.has(key))
    ) {
      return refuse("invalid", "Only plain text turns can be continued with Tools off.");
    }
    if (
      attempt.outcome === "failed" ||
      attempt.outcome === "cancelled" ||
      attempt.outcome === "interrupted"
    ) {
      continue;
    }
    if (attempt.outcome !== "completed") return refuse("waiting", "A reply is still in progress.");
    const answer = attempt.responseRefs[0];
    if (answer === undefined || attempt.responseRefs.length !== 1) {
      return refuse("invalid", "A plain text answer is required.");
    }
    messages.push(
      { role: "user", text: readText(view, turn.userMessageRef, "user") },
      { role: "assistant", text: readText(view, answer, "assistant") },
    );
  }
  return messages;
}
