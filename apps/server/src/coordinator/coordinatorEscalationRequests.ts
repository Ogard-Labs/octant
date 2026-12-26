import {
  decodeThreadMessageQueueCommand,
  decodeThreadMessageQueueScope,
  type CodeThread,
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
    readonly worker: CodeThread;
    readonly escalation: OpenCoordinatorEscalation;
  }>;
  /** The Code threads this window lists: rows and their titles reach no other. */
  readonly threads: (windowId: WindowId) => Promise<ReadonlyArray<CodeThread>>;
  /** Whether the window could start the worker's next turn, which an answer may do. */
  readonly admitsTurn: (windowId: WindowId, thread: CodeThread) => Promise<boolean>;
}

const requestIdOf = Schema.decodeUnknownSync(ProviderRequestId);

/** The requests this window may answer, each as the question row a turn's own question takes. */
export async function listEscalationsForWindow(
  ports: CoordinatorEscalationRequestPorts,
  windowId: WindowId,
): Promise<ReadonlyArray<PendingRequest>> {
  const waiting = ports.waiting();
  if (waiting.length === 0) return [];
  const listed = new Map(
    (await ports.threads(windowId)).map((thread) => [String(thread.id), thread]),
  );
  const rows: PendingRequest[] = [];
  for (const { escalation } of waiting) {
    const worker = listed.get(escalation.workerThreadId);
    if (worker === undefined || !(await ports.admitsTurn(windowId, worker))) continue;
    rows.push({
      mode: "code",
      kind: "question",
      projectId: worker.projectId,
      threadId: worker.id,
      threadTitle: worker.title,
      requestedAt: escalation.raisedAt,
      text: escalation.summary,
      options: (escalation.options ?? []).map((label) => ({ label })),
      answer: {
        threadId: worker.id,
        checkoutId: worker.checkoutId,
        requestId: requestIdOf(escalation.escalationId),
      },
    });
  }
  return rows;
}

export type EscalationAnswerOutcome =
  | { readonly status: "answered" }
  | { readonly status: "refused"; readonly message: string };

export interface EscalationAnswerPorts {
  readonly open: (workerThreadId: string) => ReadonlyArray<OpenCoordinatorEscalation>;
  readonly answered: (workerThreadId: string, escalationId: string) => void;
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

/**
 * Sends the person's answer into the worker's thread through its message
 * queue, under the window that gave it, so the queue's own rules decide what
 * that window may send: it joins a running turn or starts the next one, and
 * outlives a restart. The message takes the request's own id, so the same
 * answer is never sent twice and the turn it starts names what it answers.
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
  const open = ports.open(workerThreadId);
  const escalation = open.find((candidate) => candidate.escalationId === escalationId);
  if (escalation === undefined) return refused("This request is no longer waiting for an answer.");
  const answer = input.answer.trim();
  if (answer.length === 0) return refused("Write an answer first.");
  // With one request waiting the answer speaks for itself; with several the
  // worker is told which one it is for, in its own words.
  const prompt = open.length === 1 ? answer : `Regarding “${escalation.summary}”\n\n${answer}`;
  const scope = decodeThreadMessageQueueScope({ mode: "code", threadId: workerThreadId });
  // A queue another window changed in between is read again once.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const read = await ports.queue.read(windowId, scope);
    if (read.status !== "ready") return refused(refusalText(read.reason));
    const sent = await ports.queue.execute(
      windowId,
      decodeThreadMessageQueueCommand({
        kind: "enqueue",
        scope,
        requestId: ports.uuid(),
        expectedVersion: read.snapshot.version,
        messageId: escalationId,
        payload: { mode: "code", prompt },
      }),
    );
    if (sent.status === "conflict") continue;
    if (sent.status === "refused") return refused(sent.message ?? refusalText(sent.reason));
    ports.answered(workerThreadId, escalationId);
    return { status: "answered" };
  }
  return refused("This thread's messages changed meanwhile. Try again.");
}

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
