import { THREAD_PROTOCOL } from "@octant/contracts/thread-protocol";
import type {
  CodeEvidenceReference,
  CodeOperationEventFrame,
  MessageSender,
} from "@octant/contracts";
import {
  decodeCodeOperationEventFrame,
  type CoordinatorScopeOrigin,
} from "@octant/contracts/code-operation-events";
import {
  hasImageJobInTurnSpan,
  hasRefusedSentMessages,
  isCredentialToolName,
  isImageResultToolName,
  isPlanChangeToolName,
  parseTurnDecision,
} from "@octant/domain";
import {
  recordedScopeOrigin,
  type CoordinatorScopeOrigins,
  type ScopedWork,
} from "../coordinator/coordinatorScopeOrigins";
import type { Journal } from "../persistence/journal";

type CodeProviderTurnResult = Extract<
  Extract<CodeOperationEventFrame["event"], { kind: "operation-result" }>["result"],
  { kind: "provider-turn-state" }
>;

export interface CodeProviderTurnQuietSignals {
  readonly hasFailure: boolean;
  readonly hasRefusedMessage: boolean;
  readonly hasPendingRequest: boolean;
  readonly hasSafetyDecision: boolean;
  readonly hasCredential: boolean;
  readonly hasPlanChange: boolean;
  readonly hasDeliverable: boolean;
  readonly hasImageResult: boolean;
  readonly hasDecision: boolean;
}

export interface CodeProviderTurnQuietScanOptions {
  /** Reads journaled message evidence text to detect closing structured turn decisions. */
  readonly readEvidence?: ((reference: CodeEvidenceReference) => string | undefined) | undefined;
  /** Thread-scoped image jobs checked against the turn's span for standalone image results. */
  readonly imageJobs?: ReadonlyArray<{ readonly createdAt: string }> | undefined;
  /** Start timestamp of the next provider turn on the thread, bounding standalone image placement. */
  readonly nextTurnStartedAt?: string | undefined;
}

/** A provider turn's last recorded state, and what a resume would send again. */
export type CodeProviderTurnRecordedState = Pick<
  CodeProviderTurnResult,
  "state" | "failure" | "evidence"
> & {
  /** Who sent the turn when it was not the person, so sending it again says the same. */
  readonly sender?: MessageSender;
  /** Highest journal sequence observed on this operation's recorded events. */
  readonly lastSequence?: number;
  /** Material outcomes observed in this turn's journaled events. */
  readonly quietSignals?: CodeProviderTurnQuietSignals;
};

/**
 * Lightweight recorded quiet-policy facts for a Code provider turn, including
 * in-flight turns that have only journaled `conversation-turn-started` so far.
 */
export interface CodeProviderTurnQuietFacts {
  readonly state?: CodeProviderTurnResult["state"];
  readonly sender?: MessageSender;
  readonly startedAt?: string;
  readonly lastSequence?: number;
  readonly quietSignals: CodeProviderTurnQuietSignals;
}

function scanCodeProviderTurnOperation(
  journal: Pick<Journal, "replayAggregate">,
  operationId: string,
  options?: CodeProviderTurnQuietScanOptions,
): {
  readonly latest: CodeProviderTurnRecordedState | undefined;
  readonly prompt: CodeEvidenceReference | undefined;
  readonly sender: MessageSender | undefined;
  readonly startedAt: string | undefined;
  readonly lastSequence: number | undefined;
  readonly quietSignals: CodeProviderTurnQuietSignals;
  readonly sawAnyEvent: boolean;
} {
  // Provider turns journal an event per streamed frame, so a long turn can
  // outgrow one page; the recorded stop always sits at the stream's tail.
  const pageSize = 1_000;
  let latest: CodeProviderTurnRecordedState | undefined;
  let prompt: CodeEvidenceReference | undefined;
  let sender: MessageSender | undefined;
  let startedAt: string | undefined;
  let firstOccurredAt: string | undefined;
  let lastSequence: number | undefined;
  let sawAnyEvent = false;
  let hasFailure = false;
  let hasRefusedMessage = false;
  let hasPendingRequest = false;
  let hasSafetyDecision = false;
  let hasCredential = false;
  let hasPlanChange = false;
  let hasDeliverable = false;
  let hasImageResult = false;
  const messageRefs: CodeEvidenceReference[] = [];
  let afterVersion = 0;
  for (;;) {
    const page = journal.replayAggregate({
      aggregateType: THREAD_PROTOCOL.checkoutOperation,
      aggregateId: operationId,
      afterVersion,
      limit: pageSize,
    });
    for (const committed of page) {
      afterVersion = committed.aggregateVersion;
      if (committed.eventName !== "thread.checkout.operation-event-recorded@1") continue;
      sawAnyEvent = true;
      if (lastSequence === undefined || committed.globalSequence > lastSequence) {
        lastSequence = committed.globalSequence;
      }
      const frame = decodeCodeOperationEventFrame(committed.payload);
      if (firstOccurredAt === undefined) firstOccurredAt = String(frame.occurredAt);
      const { event } = frame;
      if (event.kind === "conversation-turn-started") {
        prompt = event.prompt;
        sender = event.sender;
        startedAt ??= String(frame.occurredAt);
      } else if (event.kind === "provider-content" && event.channel === "message") {
        messageRefs.push(event.content);
      } else if (event.kind === "operation-state") {
        latest = event;
        if (event.state === "failed" || event.failure !== undefined) hasFailure = true;
        if (event.state === "waiting") hasPendingRequest = true;
      } else if (event.kind === "operation-result" && event.result.kind === "provider-turn-state") {
        latest = event.result;
        if (event.result.state === "failed" || event.result.failure !== undefined) {
          hasFailure = true;
        }
        if (event.result.state === "waiting") hasPendingRequest = true;
      } else if (event.kind === "approval-requested") {
        hasPendingRequest = true;
        if (event.action === "level-change" || event.levelChange !== undefined) {
          hasPlanChange = true;
        }
      } else if (event.kind === "approval-reviewed") {
        hasSafetyDecision = true;
      } else if (event.kind === "input-requested") {
        hasPendingRequest = true;
        if (event.secret === true) hasCredential = true;
      } else if (event.kind === "tool-activity") {
        if (event.state === "failed") hasFailure = true;
        if (hasRefusedSentMessages(event.sentMessages)) {
          hasFailure = true;
          hasRefusedMessage = true;
        }
        if (
          event.published !== undefined ||
          event.routine !== undefined ||
          event.canvasPreview !== undefined ||
          event.connectorApp !== undefined
        ) {
          hasDeliverable = true;
        }
        if (isPlanChangeToolName(event.toolName)) hasPlanChange = true;
        if (isCredentialToolName(event.toolName)) hasCredential = true;
        if (isImageResultToolName(event.toolName)) hasImageResult = true;
      } else if (event.kind === "task-progress") {
        if (event.state === "failed") hasFailure = true;
        if (event.state === "waiting") hasPendingRequest = true;
      }
    }
    if (page.length < pageSize) break;
  }
  const effectiveStartedAt = startedAt ?? firstOccurredAt;
  let hasDecision = false;
  if (options?.readEvidence !== undefined && messageRefs.length > 0) {
    const parts: string[] = [];
    for (const ref of messageRefs) {
      const text = options.readEvidence(ref);
      if (text !== undefined) parts.push(text);
    }
    const reply = parts.join("");
    if (reply.trim().length > 0 && parseTurnDecision(reply) !== undefined) {
      hasDecision = true;
    }
  }
  if (
    !hasImageResult &&
    hasImageJobInTurnSpan(options?.imageJobs, {
      startedAt: effectiveStartedAt,
      nextTurnStartedAt: options?.nextTurnStartedAt,
    })
  ) {
    hasImageResult = true;
  }
  return {
    latest,
    prompt,
    sender,
    startedAt: effectiveStartedAt,
    lastSequence,
    quietSignals: {
      hasFailure,
      hasRefusedMessage,
      hasPendingRequest,
      hasSafetyDecision,
      hasCredential,
      hasPlanChange,
      hasDeliverable,
      hasImageResult,
      hasDecision,
    },
    sawAnyEvent,
  };
}

/**
 * Reads recorded quiet-classification facts for a Code provider turn, even
 * while the turn is still in flight and has not yet emitted a terminal state.
 */
export function readCodeProviderTurnQuietFacts(
  journal: Pick<Journal, "replayAggregate">,
  operationId: string,
  options?: CodeProviderTurnQuietScanOptions,
): CodeProviderTurnQuietFacts | undefined {
  const scanned = scanCodeProviderTurnOperation(journal, operationId, options);
  if (!scanned.sawAnyEvent) return undefined;
  return {
    ...(scanned.latest === undefined ? {} : { state: scanned.latest.state }),
    ...(scanned.sender === undefined ? {} : { sender: scanned.sender }),
    ...(scanned.startedAt === undefined ? {} : { startedAt: scanned.startedAt }),
    ...(scanned.lastSequence === undefined ? {} : { lastSequence: scanned.lastSequence }),
    quietSignals: scanned.quietSignals,
  };
}

/**
 * The origin a turn holds now: the one its start recorded, less what it lost
 * when words with no standing origin joined it. Every reader asks here, so a
 * turn the host runs again, a wake, a helper and a message all copy the lesser
 * one. A start that recorded nothing, or cannot be read, held none.
 */
export function readCoordinatorScopeOrigin(
  journal: Pick<Journal, "replayAggregate">,
  operationId: string,
): CoordinatorScopeOrigin | undefined {
  const start = startOfTurn(journal, operationId);
  if (start?.origin === undefined) return undefined;
  const lowered = recordedScopeOrigin(journal, start.threadId, turnWork(operationId));
  return lowered === undefined ? start.origin : lowered.origin;
}

/** Takes the origin from a turn for good. It writes once, and nothing for a turn that holds none. */
export function loseCoordinatorScopeOrigin(
  journal: Pick<Journal, "replayAggregate">,
  origins: Pick<CoordinatorScopeOrigins, "lower">,
  operationId: string,
): void {
  const start = startOfTurn(journal, operationId);
  if (start?.origin === undefined) return;
  origins.lower(start.threadId, turnWork(operationId), undefined, start.origin);
}

const turnWork = (id: string): ScopedWork => ({ subject: "turn", id });

function startOfTurn(
  journal: Pick<Journal, "replayAggregate">,
  operationId: string,
): { readonly threadId: string; readonly origin: CoordinatorScopeOrigin | undefined } | undefined {
  const first = journal.replayAggregate({
    aggregateType: THREAD_PROTOCOL.checkoutOperation,
    aggregateId: operationId,
    afterVersion: 0,
    limit: 256,
  });
  for (const committed of first) {
    if (committed.eventName !== "thread.checkout.operation-event-recorded@1") continue;
    const { event, threadId } = decodeCodeOperationEventFrame(committed.payload);
    if (event.kind === "conversation-turn-started")
      return { threadId: String(threadId), origin: event.coordinatorScopeOrigin };
  }
  return undefined;
}

/**
 * Reads how a provider turn last stood from its operation aggregate. A running
 * turn that stops at a usage limit journals the stop as an `operation-state`
 * frame, after the `running` result its start answered with, so reading results
 * alone never sees it. That frame carries no evidence: what the turn preserved
 * to resume from is the prompt it started with.
 */
export function readCodeProviderTurnRecordedState(
  journal: Pick<Journal, "replayAggregate">,
  operationId: string,
): CodeProviderTurnRecordedState | undefined {
  const { latest, prompt, sender, lastSequence, quietSignals } = scanCodeProviderTurnOperation(
    journal,
    operationId,
  );
  if (latest === undefined) return undefined;
  const sent = sender === undefined ? {} : { sender };
  const seq = lastSequence === undefined ? {} : { lastSequence };
  if (
    latest.evidence !== undefined ||
    prompt === undefined ||
    latest.state !== "waiting" ||
    latest.failure?.usageLimit === undefined
  )
    return { ...latest, ...sent, ...seq, quietSignals };
  return {
    state: latest.state,
    failure: latest.failure,
    evidence: prompt,
    ...sent,
    ...seq,
    quietSignals,
  };
}
