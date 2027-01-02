import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  LOCAL_HOST_ID,
  TOOLS_OFF_THREAD_REQUEST_SHAPE,
  TOOLS_OFF_THREAD_USAGE_AGGREGATE_TYPE,
  decodeAggregateVersion,
  decodeCapacityReservationId,
  decodeFolderlessAttempt,
  decodeFolderlessAttemptId,
  decodeThreadWithoutFolder,
  decodeFolderlessTurnId,
  decodeContextManifestId,
  decodeContextSubjectRef,
  decodeDiagnosticFailureCode,
  decodeProviderSessionId,
  decodeSpendCeilingReservationId,
  decodeThreadId,
  type ThreadId,
  decodeToolsOffThreadCreation,
  decodeToolsOffMessage,
  decodeUtcTimestamp,
  type ProviderInstanceId,
  type ProviderModelPrice,
  type TurnUsage,
  type FolderlessContentReference,
  type FolderlessThreadFailure,
  type ThreadWithoutFolder,
  type FolderlessThreadView,
  type FolderlessTurn,
} from "@octant/contracts";
import { OCTANT_HARNESS_OFF_FIXED_MODEL_MESSAGE } from "@octant/domain/octant-harness-policy";
import { createThread } from "@octant/domain/thread-lifecycle";
import {
  beginToolsOffThreadTurn,
  defaultShellSettings,
  transitionFolderlessAttempt,
} from "@octant/domain";
import { estimateTurnCostUsd } from "@octant/domain/turn-metrics-display";
import { makeUnobservedProviderCapacityFacts } from "../context/contextRuntime";
import type { ProviderCapacityScheduler } from "../context/providerCapacityScheduler";
import type { HostDrain } from "../hostDrain";
import {
  readAggregateVersion,
  writeFolderlessContent,
} from "../persistence/folderlessThreadProjection";
import type { PersistenceService } from "../persistence/persistenceService";
import { readSpendCeiling } from "../persistence/spendCeilingProjection";
import { threadMoveHeld } from "../persistence/threadMoveOwnership";
import {
  toolsOffThreadEndpoint,
  type ToolsOffMessage,
  type ToolsOffTransport,
} from "../providers/toolsOffThreadEndpoint";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import { recordOneShotUsage } from "../shield/shieldUsageLedger";
import type { SpendCeilingService } from "../spendCeilingService";
import { FolderlessThreadServiceError, prepareFolderlessContent } from "./folderlessThreadService";
import { harnessOffRefusal, readOctantHarness } from "../harness/octantHarnessSwitch";

const ACCOUNTING_FAILURE = decodeDiagnosticFailureCode("text-only-accounting-unavailable");

interface ToolsOffFolderlessOptions extends ToolsOffTransport {
  readonly persistence: PersistenceService;
  readonly clock: () => string;
  readonly uuid: () => string;
  readonly capacityScheduler: ProviderCapacityScheduler;
  readonly hostDrain: Pick<HostDrain, "accept">;
  readonly spendCeiling: Pick<SpendCeilingService, "admit" | "settle" | "abandon">;
  /** Only the local person's own create or send. No automation or delegation. */
  readonly localPersonAuthorized: (threadId: ThreadId | undefined) => boolean;
  /** Record even a request that supplied no usage, as unreported. */
  readonly recordUsage: (thread: ThreadWithoutFolder, usage: TurnUsage | undefined) => void;
}

/** Each request carries its own live window check. Never retain it on the shared Chat service. */
export function createToolsOffFolderlessHost(
  options: Omit<ToolsOffFolderlessOptions, "recordUsage" | "localPersonAuthorized"> & {
    readonly hiddenThreadIds: () => ReadonlySet<string>;
  },
) {
  const { persistence, clock, uuid, hiddenThreadIds } = options;
  const ledger = { connection: persistence.connection, journal: persistence.journal, clock, uuid };
  return (current: () => boolean) =>
    new ToolsOffThreadService({
      ...options,
      localPersonAuthorized: (threadId) =>
        current() && (threadId === undefined || !hiddenThreadIds().has(threadId)),
      recordUsage: (thread, usage) =>
        recordOneShotUsage(ledger, {
          aggregateType: TOOLS_OFF_THREAD_USAGE_AGGREGATE_TYPE,
          requestShape: TOOLS_OFF_THREAD_REQUEST_SHAPE,
          threadId: thread.id,
          providerInstanceId: thread.providerInstanceId,
          modelId: thread.modelId,
          usage,
        }),
    });
}

function refuse(category: FolderlessThreadFailure["category"], message: string): never {
  throw new FolderlessThreadServiceError({ category, message });
}

function decodeInput<T>(decode: (input: unknown) => T, input: unknown): T {
  try {
    return decode(input);
  } catch {
    return refuse("invalid", "Tools off accepts only a plain text conversation.");
  }
}

/**
 * Ordinary Chat commands cannot enter this service. The only provider
 * dependency is a one-request HTTP adapter. There is no root, session,
 * tool catalogue or context resolver.
 */
export class ToolsOffThreadService {
  readonly #options: ToolsOffFolderlessOptions;

  constructor(options: ToolsOffFolderlessOptions) {
    this.#options = options;
  }

  create(input: unknown): ThreadWithoutFolder {
    const { reviewedEndpointDigest, ...creation } = decodeInput(
      decodeToolsOffThreadCreation,
      input,
    );
    this.#authorize(undefined);
    this.#refuseWhileHarnessOff(creation.providerInstanceId);
    const endpoint = this.#endpoint(creation);
    if (
      reviewedEndpointDigest !== undefined &&
      reviewedEndpointDigest !== (endpoint.digest ?? null)
    ) {
      return refuse("stale", "The account destination changed. Review the model before sending.");
    }
    const { persistence, clock, uuid } = this.#options;
    const now = decodeUtcTimestamp(clock());
    const thread = decodeThreadWithoutFolder(
      createThread({
        ...creation,
        ...(endpoint.digest === undefined ? {} : { toolsOffEndpointDigest: endpoint.digest }),
        id: decodeThreadId(uuid()),
        researchEnabled: false,
        researchRouting: "automatic",
        restartContinuationOff: true,
        // The existing wire format requires this field. No instructions are sent.
        personalityInstructions: "Be calm, direct, and useful.",
        createdAt: now,
      }),
    );
    this.#authorize(thread.id);
    persistence.journal.append({
      aggregate: { aggregateType: "thread.text", aggregateId: thread.id },
      expectedVersion: 0,
      events: [this.#event("thread.created@1", { kind: "thread-created", thread })],
    });
    return thread;
  }

  async send(
    input: unknown,
    signal: AbortSignal,
    onDispatched?: () => void,
  ): Promise<FolderlessTurn> {
    const message = decodeInput(decodeToolsOffMessage, input);
    const { threadId, submissionId, expectedVersion, prompt } = message;
    const { persistence, clock, uuid } = this.#options;
    this.#authorize(threadId);
    const stored = this.#activeThread(threadId);
    // Only persisted account and model facts may be read before this point.
    // In particular never probe an unknown provider to find out if it works.
    const endpoint = this.#endpoint(stored);
    const version = readAggregateVersion(persistence.connection, "thread.text", threadId);
    const thread = { ...stored, version };
    const view = persistence.readFolderlessThreadView(threadId);
    if (
      view === undefined ||
      view.thread.toolsOff !== true ||
      view.thread.id !== threadId ||
      view.thread.toolsOffEndpointDigest !== thread.toolsOffEndpointDigest ||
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
    // Asked for a new message only, and once. An answer that is on its way when
    // the harness is turned off is finished and kept, as any running turn is.
    this.#refuseWhileHarnessOff(thread.providerInstanceId, OCTANT_HARNESS_OFF_FIXED_MODEL_MESSAGE);
    if (expectedVersion !== version) return refuse("stale", "Reload this conversation.");
    if (signal.aborted) return refuse("interrupted", "The message was cancelled.");
    const request = endpoint.prepare([...history(view), { role: "user", text: prompt }]);
    if (request === undefined)
      return refuse("invalid", "This conversation exceeds the model limit.");
    const user = prepareFolderlessContent(uuid(), threadId, "user", prompt);
    const createdAt = decodeUtcTimestamp(clock());
    const turn = beginToolsOffThreadTurn(thread, {
      turnId: decodeFolderlessTurnId(uuid()),
      attemptId: decodeFolderlessAttemptId(uuid()),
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
    if (first === undefined) throw new Error("A new turn requires an attempt.");
    const attempt = transitionFolderlessAttempt(first, {
      outcome: "streaming",
      updatedAt: createdAt,
    });
    const aggregate = { aggregateType: "thread.text", aggregateId: threadId };
    this.#authorize(threadId);
    const accepted = this.#options.hostDrain.accept({ mode: THREAD_ROUTE.text, threadId });
    if (accepted.status === "refused") return refuse("unavailable", accepted.message);
    try {
      const reservation = this.#reserve(thread, request.estimatedTokens);
      let outcome: "cancelled" | "interrupted" | "completed" = "cancelled";
      let usage: TurnUsage | undefined;
      let text: string | undefined;
      let accountingFailed = false;
      try {
        this.#authorize(threadId);
        if (signal.aborted) return refuse("interrupted", "The message was cancelled.");
        persistence.journal.append(
          {
            aggregate,
            expectedVersion,
            events: [
              this.#event("thread.updated@1", {
                kind: "thread-updated",
                thread: {
                  ...thread,
                  version: decodeAggregateVersion(version + 1),
                  updatedAt: createdAt,
                },
              }),
              this.#event("thread.text.turn-created@1", {
                kind: "turn-created",
                turn: { ...turn, attempts: [attempt] },
              }),
            ],
          },
          { beforeEvents: (connection) => writeFolderlessContent(connection, user.input) },
        );
        // Recheck at dispatch, after admission and the journal's listeners.
        try {
          // One changed while the answer is on its way counts from the next message.
          const price = this.#personsPrice(thread);
          const response = await request.send(signal, (step) => {
            this.#authorize(threadId);
            const latest = this.#activeThread(threadId);
            const current = this.#endpoint(latest);
            if (
              signal.aborted ||
              outcome !== "cancelled" ||
              latest.providerInstanceId !== thread.providerInstanceId ||
              current.digest !== endpoint.digest ||
              latest.modelId !== thread.modelId ||
              current.contextWindow !== endpoint.contextWindow ||
              current.maxOutputTokens !== endpoint.maxOutputTokens ||
              readAggregateVersion(persistence.connection, "thread.text", threadId) !== version + 2
            ) {
              refuse("stale", "This conversation changed before sending.");
            }
            if (step === "credential") return;
            reservation.start();
            outcome = "interrupted";
            onDispatched?.();
          });
          usage = atPersonsPrice(thread, response.usage, price);
          if (!signal.aborted && response.text !== undefined) {
            text = response.text;
            outcome = "completed";
          }
        } catch {
          // Never publish a partial response, retry or fall back to another driver.
          text = undefined;
        }
      } finally {
        // Commit usage before publishing an answer. A failed ledger must not
        // leave a successful turn visible on replay or a slot held forever.
        try {
          reservation.release(outcome, usage);
        } catch {
          accountingFailed = true;
          text = undefined;
        }
      }
      if (text !== undefined) {
        try {
          this.#authorize(threadId);
          this.#endpoint(this.#activeThread(threadId));
        } catch {
          text = undefined;
        }
      }
      const assistant =
        signal.aborted || text === undefined
          ? undefined
          : prepareFolderlessContent(uuid(), threadId, "assistant", text);
      const cancelled = signal.aborted && !accountingFailed;
      const settled = decodeFolderlessAttempt({
        ...transitionFolderlessAttempt(attempt, {
          outcome: cancelled ? "cancelled" : assistant === undefined ? "failed" : "completed",
          updatedAt: decodeUtcTimestamp(clock()),
          ...(cancelled || assistant !== undefined
            ? {}
            : {
                failure: {
                  code: accountingFailed
                    ? ACCOUNTING_FAILURE
                    : decodeDiagnosticFailureCode("text-only-response-unavailable"),
                },
              }),
        }),
        responseRefs: assistant === undefined ? [] : [assistant.reference],
        ...(usage === undefined
          ? {}
          : { usage: { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens } }),
      });
      persistence.journal.append(
        {
          aggregate,
          expectedVersion: version + 2,
          events: [
            this.#event("thread.text.attempt-updated@1", {
              kind: "attempt-updated",
              attempt: settled,
            }),
          ],
        },
        {
          beforeEvents: (connection) => {
            if (assistant !== undefined) writeFolderlessContent(connection, assistant.input);
          },
        },
      );
      if (accountingFailed) return refuse("unavailable", "Usage accounting is unavailable.");
      return { ...turn, attempts: [settled] };
    } finally {
      accepted.release();
    }
  }

  #activeThread(threadId: ThreadId): ThreadWithoutFolder {
    const thread = this.#options.persistence.readThreadWithoutFolder(threadId);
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

  #authorize(threadId: ThreadId | undefined): void {
    const { persistence, localPersonAuthorized } = this.#options;
    const status = persistence.status();
    if (
      status.state !== "current" ||
      status.integrity !== "ok" ||
      typeof this.#options.recordUsage !== "function"
    ) {
      refuse("unavailable", "Text conversations are unavailable.");
    }
    if (
      localPersonAuthorized(threadId) !== true ||
      !(persistence.readShellSettings()?.settings ?? defaultShellSettings()).textThreadsEnabled ||
      (threadId !== undefined && threadMoveHeld(persistence.journal, threadId))
    ) {
      refuse("unauthorized", "This conversation is unavailable.");
    }
  }

  /** `words` stand in for the usual ones where the model can no longer be changed. */
  #refuseWhileHarnessOff(providerInstanceId: ProviderInstanceId, words?: string): void {
    const { persistence } = this.#options;
    const refusal = harnessOffRefusal(
      persistence,
      persistence.readProviderInstance(providerInstanceId),
    );
    if (refusal !== undefined) refuse("unavailable", words ?? refusal);
  }

  #endpoint(selection: ThreadWithoutFolder | ReturnType<typeof decodeToolsOffThreadCreation>) {
    const { persistence, fetch, credentialResolver, admittedDriverKinds } = this.#options;
    const { providerInstanceId, modelId } = selection;
    const instance = persistence.readProviderInstance(providerInstanceId);
    const endpoint = toolsOffThreadEndpoint({
      providerInstanceId,
      modelId,
      instance,
      catalog: persistence.readProviderCatalog?.(providerInstanceId),
      fetch,
      credentialResolver,
      admittedDriverKinds,
      modelSilenceMs: () => readOctantHarness(persistence).modelSilenceSeconds * 1_000,
    });
    if (endpoint.status === "unsupported") return refuse("unsupported", endpoint.message);
    if ("id" in selection && selection.toolsOffEndpointDigest !== endpoint.digest) {
      return refuse(
        "unsupported",
        "The account destination changed. Start a new conversation to use it.",
      );
    }
    return endpoint;
  }

  /** The person's own price for the conversation's model, if they gave it one. */
  #personsPrice(thread: ThreadWithoutFolder): ProviderModelPrice | undefined {
    return this.#options.persistence
      .readProviderCatalog?.(thread.providerInstanceId)
      ?.models.find((model) => model.id === thread.modelId)?.priceOverride;
  }

  #reserve(thread: ThreadWithoutFolder, estimatedTokens: number) {
    const { capacityScheduler: scheduler, spendCeiling, uuid, clock, recordUsage } = this.#options;
    const ceilingVersion = () =>
      readSpendCeiling(this.#options.persistence.connection, {
        kind: "thread",
        threadType: "thread.text",
        threadId: thread.id,
      })?.version;
    const admittedVersion = ceilingVersion();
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
      subject: decodeContextSubjectRef({ aggregateType: "thread.text", aggregateId: thread.id }),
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
        threadType: "thread.text",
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
      usage: TurnUsage | undefined,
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
        // A ledger failure must not prevent settling a dispatched request.
        let recorded = false;
        try {
          recordUsage(thread, usage);
          recorded = true;
        } catch {
          // Withhold the answer after releasing both reservations below.
        }
        try {
          spendCeiling.settle({
            reservationId: spendId,
            ...(tokens === undefined ? {} : { observedTokens: tokens }),
          });
        } catch (error) {
          spendCeiling.abandon({ reservationId: spendId });
          throw error;
        }
        if (!recorded) refuse("unavailable", "Usage accounting is unavailable.");
      } finally {
        scheduler.recordTerminal({
          reservationId,
          outcome,
          ...(tokens === undefined ? {} : { actualTokens: tokens }),
        });
      }
    };
    const start = () => {
      if (ceilingVersion() !== admittedVersion) {
        refuse("stale", "The spend ceiling changed before sending.");
      }
      scheduler.markRunning(reservationId);
    };
    return { start, release };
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
        kind: eventName === "thread.text.attempt-updated@1" ? "system" : "local-user",
        actorId: OCTANT_LOCAL_ACTOR_ID,
      },
      occurredAt: clock(),
      payload,
    };
  }
}

function readText(
  view: FolderlessThreadView,
  reference: FolderlessContentReference,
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

/**
 * What a request used, with its estimate where the person gave the model a
 * price, as for a turn Octant Harness runs. Otherwise the ledger takes the
 * price from Octant's own list.
 */
function atPersonsPrice(
  thread: ThreadWithoutFolder,
  usage: TurnUsage | undefined,
  price: ProviderModelPrice | undefined,
): TurnUsage | undefined {
  if (usage === undefined || price === undefined) return usage;
  const estimatedCostUsd = estimateTurnCostUsd(String(thread.modelId), usage, price);
  return estimatedCostUsd === undefined ? usage : { ...usage, estimatedCostUsd };
}

function history(view: FolderlessThreadView): ReadonlyArray<ToolsOffMessage> {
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
    if (attempt.failure?.code === ACCOUNTING_FAILURE) {
      return refuse("unavailable", "Usage for a previous message could not be recorded.");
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
