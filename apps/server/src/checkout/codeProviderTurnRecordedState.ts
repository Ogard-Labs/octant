import { THREAD_PROTOCOL } from "@octant/contracts/thread-protocol";
import type {
  CodeEvidenceReference,
  CodeOperationEventFrame,
  MessageSender,
} from "@octant/contracts";
import { decodeCodeOperationEventFrame } from "@octant/contracts/code-operation-events";
import { isCredentialToolName, isPlanChangeToolName } from "@octant/domain";
import type { Journal } from "../persistence/journal";

type CodeProviderTurnResult = Extract<
  Extract<CodeOperationEventFrame["event"], { kind: "operation-result" }>["result"],
  { kind: "provider-turn-state" }
>;

export interface CodeProviderTurnQuietSignals {
  readonly hasFailure: boolean;
  readonly hasPendingRequest: boolean;
  readonly hasSafetyDecision: boolean;
  readonly hasCredential: boolean;
  readonly hasPlanChange: boolean;
  readonly hasDeliverable: boolean;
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
  readonly lastSequence?: number;
  readonly quietSignals: CodeProviderTurnQuietSignals;
}

function scanCodeProviderTurnOperation(
  journal: Pick<Journal, "replayAggregate">,
  operationId: string,
): {
  readonly latest: CodeProviderTurnRecordedState | undefined;
  readonly prompt: CodeEvidenceReference | undefined;
  readonly sender: MessageSender | undefined;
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
  let lastSequence: number | undefined;
  let sawAnyEvent = false;
  let hasFailure = false;
  let hasPendingRequest = false;
  let hasSafetyDecision = false;
  let hasCredential = false;
  let hasPlanChange = false;
  let hasDeliverable = false;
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
      const { event } = decodeCodeOperationEventFrame(committed.payload);
      if (event.kind === "conversation-turn-started") {
        prompt = event.prompt;
        sender = event.sender;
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
      } else if (event.kind === "task-progress") {
        if (event.state === "failed") hasFailure = true;
        if (event.state === "waiting") hasPendingRequest = true;
      }
    }
    if (page.length < pageSize) break;
  }
  return {
    latest,
    prompt,
    sender,
    lastSequence,
    quietSignals: {
      hasFailure,
      hasPendingRequest,
      hasSafetyDecision,
      hasCredential,
      hasPlanChange,
      hasDeliverable,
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
): CodeProviderTurnQuietFacts | undefined {
  const scanned = scanCodeProviderTurnOperation(journal, operationId);
  if (!scanned.sawAnyEvent) return undefined;
  return {
    ...(scanned.latest === undefined ? {} : { state: scanned.latest.state }),
    ...(scanned.sender === undefined ? {} : { sender: scanned.sender }),
    ...(scanned.lastSequence === undefined ? {} : { lastSequence: scanned.lastSequence }),
    quietSignals: scanned.quietSignals,
  };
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
