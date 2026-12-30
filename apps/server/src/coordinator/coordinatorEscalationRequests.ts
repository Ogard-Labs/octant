import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  decodeThreadMessageQueueCommand,
  decodeThreadMessageQueueScope,
  type ThreadWithCheckout,
  type PendingRequest,
  type ThreadMessageQueueCommand,
  type ThreadMessageQueueReadResult,
  type ThreadMessageQueueRefusalReason,
  type ThreadMessageQueueResult,
  type ThreadMessageQueueScope,
  type WindowId,
} from "@octant/contracts";
import { ProviderRequestId } from "@octant/contracts/code-operations";
import { Schema } from "effect";
import type { OpenCoordinatorEscalation } from "./coordinatorEscalationJournal";

/**
 * A worker's open request as the person meets it: an ordinary question row,
 * and an answer that reaches the worker as the person's own message
 * (docs/design/coordinator-threads.md#worker-escalation).
 */
export interface CoordinatorEscalationRequestPorts {
  /** Every open request that asks the person now, oldest first. */
  readonly waiting: () => ReadonlyArray<{
    readonly worker: ThreadWithCheckout;
    readonly escalation: OpenCoordinatorEscalation;
  }>;
  /** The checkout threads this window lists: rows and their titles reach no other. */
  readonly threads: (windowId: WindowId) => Promise<ReadonlyArray<ThreadWithCheckout>>;
  /** Whether the window could start the worker's next turn, which an answer may do. */
  readonly admitsTurn: (windowId: WindowId, thread: ThreadWithCheckout) => Promise<boolean>;
  /** Whether it could, once the window opens the worker's thread. */
  readonly admitsTurnOnceOpened?: (
    windowId: WindowId,
    thread: ThreadWithCheckout,
  ) => Promise<boolean>;
}

const requestIdOf = Schema.decodeUnknownSync(ProviderRequestId);

/** Cards return a label. Number the whole list if redaction left two choices alike. */
function choiceLabels(escalation: OpenCoordinatorEscalation): ReadonlyArray<string> {
  const labels = (escalation.options ?? []).map((option) => option.trim());
  return new Set(labels).size === labels.length
    ? labels
    : labels.map((label, index) => `${String(index + 1)}. ${label}`);
}

/**
 * The requests this window may answer, each as the question row a turn's own
 * question takes, and with `onUnopened` also those it may only find.
 */
export async function listEscalationsForWindow(
  ports: CoordinatorEscalationRequestPorts,
  windowId: WindowId,
  onUnopened?: (request: PendingRequest) => void,
): Promise<ReadonlyArray<PendingRequest>> {
  const waiting = ports.waiting();
  if (waiting.length === 0) return [];
  const listed = new Map(
    (await ports.threads(windowId)).map((thread) => [String(thread.id), thread]),
  );
  const rows: PendingRequest[] = [];
  for (const { escalation } of waiting) {
    const worker = listed.get(escalation.workerThreadId);
    if (worker === undefined) continue;
    const opened = await ports.admitsTurn(windowId, worker);
    if (
      !opened &&
      (onUnopened === undefined || (await ports.admitsTurnOnceOpened?.(windowId, worker)) !== true)
    )
      continue;
    const row: PendingRequest = {
      mode: THREAD_ROUTE.checkout,
      kind: "question",
      projectId: worker.projectId,
      threadId: worker.id,
      threadTitle: worker.title,
      requestedAt: escalation.raisedAt,
      text: escalation.summary,
      options: choiceLabels(escalation).map((label) => ({ label })),
      answer: {
        threadId: worker.id,
        checkoutId: worker.checkoutId,
        requestId: requestIdOf(escalation.escalationId),
      },
    };
    rows.push(row);
    if (!opened) onUnopened?.(row);
  }
  return rows;
}

export type EscalationAnswerOutcome =
  | { readonly status: "answered" }
  | { readonly status: "refused"; readonly message: string };

export interface EscalationAnswerPorts {
  readonly open: (workerThreadId: string) => ReadonlyArray<OpenCoordinatorEscalation>;
  /** Whether an answer is already on its way in the worker's queue. */
  readonly answerWaits: (workerThreadId: string, escalationId: string) => boolean;
  /** Whether a message to the worker would wait behind a turn that stopped halfway. */
  readonly workerParked: (workerThreadId: string) => boolean;
  /** Records which message carries the answer, before it is sent. */
  readonly answerSent: (
    workerThreadId: string,
    sent: { readonly escalationId: string; readonly messageId: string; readonly by: "person" },
  ) => boolean;
  /** The requests an answer is being sent for now, across every window. */
  readonly answering: Set<string>;
  readonly queue: {
    readonly read: (
      windowId: WindowId,
      scope: ThreadMessageQueueScope,
    ) => Promise<ThreadMessageQueueReadResult>;
    readonly execute: (
      windowId: WindowId,
      command: ThreadMessageQueueCommand,
    ) => Promise<ThreadMessageQueueResult>;
  };
  readonly uuid: () => string;
}

/** A card sends the label as text. Only the person's own words can go back as instructions. */
function answerPrompt(
  escalation: OpenCoordinatorEscalation,
  answer: string,
  several: boolean,
): string {
  const request = `your request ${String(escalation.number)} (${escalation.kind})`;
  const option = choiceLabels(escalation).indexOf(answer);
  if (option >= 0) return `I chose option ${String(option + 1)} for ${request}.`;
  return several ? `Answer to ${request}:\n\n${answer}` : answer;
}

/**
 * Sends the person's answer into the worker's thread through its message
 * queue, under the window that gave it, so the queue's own rules decide what
 * that window may send: it joins a running turn or starts the next one, and
 * outlives a restart. The request closes when the worker gets the message, so
 * an answer removed from the queue leaves it open. A queue on hold, or a turn
 * that stopped halfway, would leave the answer waiting unseen, so neither
 * takes one.
 */
export async function answerEscalation(
  ports: EscalationAnswerPorts,
  input: {
    readonly windowId: WindowId;
    readonly workerThreadId: string;
    readonly escalationId: string;
    readonly answer: string;
  },
): Promise<EscalationAnswerOutcome> {
  const { windowId, workerThreadId, escalationId } = input;
  const answer = input.answer.trim();
  if (answer.length === 0) return refused("Write an answer first.");
  if (ports.answering.has(escalationId)) return refused(ON_THE_WAY);
  const scope = decodeThreadMessageQueueScope({
    mode: THREAD_ROUTE.checkout,
    threadId: workerThreadId,
  });
  const execute = (fields: Record<string, unknown>) =>
    ports.queue.execute(
      windowId,
      decodeThreadMessageQueueCommand({ ...fields, scope, requestId: ports.uuid() }),
    );
  ports.answering.add(escalationId);
  try {
    let messageId: string | undefined;
    // A queue another window changed in between is read again.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const read = await ports.queue.read(windowId, scope);
      if (read.status !== "ready") return refused(refusalText(read.reason));
      // A coordinator can answer while we read, or win a queue conflict.
      // Check the request against each fresh version before changing the queue.
      const open = ports.open(workerThreadId);
      const escalation = open.find((candidate) => candidate.escalationId === escalationId);
      if (escalation === undefined) return refused(CLOSED);
      if (ports.answerWaits(workerThreadId, escalationId)) return refused(ON_THE_WAY);
      if (ports.workerParked(workerThreadId)) return refused(PARKED);
      const { version: expectedVersion, items, paused, holdReason } = read.snapshot;
      if (paused || holdReason !== undefined) {
        // A hold protects the messages behind a stopped turn. With none
        // waiting, the person's answer is what the worker goes on with.
        if (paused || items.length > 0) return refused(ON_HOLD);
        const resumed = await execute({ kind: "resume", expectedVersion });
        if (resumed.status === "refused") return refused(ON_HOLD);
        continue;
      }
      if (messageId === undefined) {
        messageId = ports.uuid();
        if (!ports.answerSent(workerThreadId, { escalationId, messageId, by: "person" }))
          return refused(CLOSED);
      }
      const sent = await execute({
        kind: "enqueue",
        expectedVersion,
        messageId,
        payload: {
          mode: THREAD_ROUTE.checkout,
          prompt: answerPrompt(escalation, answer, open.length > 1),
        },
      });
      if (sent.status === "conflict") continue;
      if (sent.status === "refused") return refused(sent.message ?? refusalText(sent.reason));
      return { status: "answered" };
    }
    return refused("This thread's messages changed meanwhile. Try again.");
  } finally {
    ports.answering.delete(escalationId);
  }
}

const CLOSED = "This request is no longer waiting for an answer.";
const ON_THE_WAY = "This request has an answer on its way already.";
const PARKED =
  "This thread stopped halfway through its turn. Open it and set it going again, then answer.";
const ON_HOLD = "This thread's messages are on hold. Open it and resume them, then answer.";

function refused(message: string): EscalationAnswerOutcome {
  return { status: "refused", message };
}

function refusalText(reason: ThreadMessageQueueRefusalReason): string {
  if (reason === "queue-full")
    return "This thread already has all the waiting messages it can hold.";
  if (reason === "unauthorized" || reason === "authority-revoked")
    return "This device cannot send messages to this thread.";
  return "The answer could not be sent to this thread. Open it to see why.";
}
