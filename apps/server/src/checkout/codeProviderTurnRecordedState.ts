import { THREAD_PROTOCOL } from "@octant/contracts/thread-protocol";
import type {
  CodeEvidenceReference,
  CodeOperationEventFrame,
  MessageSender,
} from "@octant/contracts";
import { decodeCodeOperationEventFrame } from "@octant/contracts/code-operation-events";
import type { Journal } from "../persistence/journal";

type CodeProviderTurnResult = Extract<
  Extract<CodeOperationEventFrame["event"], { kind: "operation-result" }>["result"],
  { kind: "provider-turn-state" }
>;

/** A provider turn's last recorded state, and what a resume would send again. */
export type CodeProviderTurnRecordedState = Pick<
  CodeProviderTurnResult,
  "state" | "failure" | "evidence"
> & {
  /** Who sent the turn when it was not the person, so sending it again says the same. */
  readonly sender?: MessageSender;
  /** Highest journal sequence observed on this operation's recorded events. */
  readonly lastSequence?: number;
};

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
  // Provider turns journal an event per streamed frame, so a long turn can
  // outgrow one page; the recorded stop always sits at the stream's tail.
  const pageSize = 1_000;
  let latest: CodeProviderTurnRecordedState | undefined;
  let prompt: CodeEvidenceReference | undefined;
  let sender: MessageSender | undefined;
  let lastSequence: number | undefined;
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
      if (lastSequence === undefined || committed.globalSequence > lastSequence) {
        lastSequence = committed.globalSequence;
      }
      const { event } = decodeCodeOperationEventFrame(committed.payload);
      if (event.kind === "conversation-turn-started") {
        prompt = event.prompt;
        sender = event.sender;
      } else if (event.kind === "operation-state") latest = event;
      else if (event.kind === "operation-result" && event.result.kind === "provider-turn-state")
        latest = event.result;
    }
    if (page.length < pageSize) break;
  }
  if (latest === undefined) return undefined;
  const sent = sender === undefined ? {} : { sender };
  const seq = lastSequence === undefined ? {} : { lastSequence };
  if (
    latest.evidence !== undefined ||
    prompt === undefined ||
    latest.state !== "waiting" ||
    latest.failure?.usageLimit === undefined
  )
    return { ...latest, ...sent, ...seq };
  return { state: latest.state, failure: latest.failure, evidence: prompt, ...sent, ...seq };
}
