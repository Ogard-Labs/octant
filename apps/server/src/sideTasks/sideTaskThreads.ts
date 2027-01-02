import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  decodeThreadMessageQueueCommand,
  decodeThreadMessageQueueScope,
  decodeWindowId,
  type FolderlessNavigationRow,
  type ThreadWithCheckout,
  type ThreadRoute,
  type SideTaskChildState,
  type ThreadMessageQueueRefusalReason,
  type ThreadWithFolderGrant,
  type FolderTurnState,
} from "@octant/contracts";
import { folderTurnEnded } from "@octant/domain";
import type { ThreadMessageQueueService } from "../messageQueue/threadMessageQueueService";
import type { OfferingTurnStanding, SideTaskHereOutcome, SideTaskTurnInput } from "./sideTaskStart";

/** Each mode's turns, narrowed to what tells whether one has finished. */
export interface SideTaskTurnReaders {
  readonly folderlessTurns: (threadId: string) =>
    | ReadonlyArray<{
        readonly id: string;
        readonly attempts: ReadonlyArray<{ readonly outcome: string }>;
      }>
    | undefined;
  readonly folderTurns: (threadId: string) => ReadonlyArray<{
    readonly turnId: string;
    readonly status: FolderTurnState["status"];
    readonly failure?: FolderTurnState["failure"];
  }>;
  /** Undefined when the history is longer than this read covers. */
  readonly checkoutTurns: (
    threadId: string,
  ) => ReadonlyArray<{ readonly operationId: string; readonly status: string }> | undefined;
}

const FOLDERLESS_IN_FLIGHT = new Set(["queued", "streaming"]);
/** A checkout turn without a result reads as incomplete; one parked on an approval as waiting. */
const CODE_ACTIVE = new Set(["incomplete", "waiting"]);

/**
 * Whether the turn that made an offer has finished, in the mode's own turn
 * records. A start that includes the conversation waits for that one reply,
 * so the excerpt it reads holds it; a later turn running in the thread does
 * not hold a start back. A Code history too long to read cannot say, and
 * reads as finished rather than holding the offer for good.
 */
export function offeringTurnStanding(
  readers: SideTaskTurnReaders,
  input: { readonly mode: ThreadRoute; readonly threadId: string; readonly turnId: string },
): OfferingTurnStanding {
  if (input.mode === THREAD_ROUTE.text) {
    const offering = (readers.folderlessTurns(input.threadId) ?? []).find(
      (turn) => String(turn.id) === input.turnId,
    );
    if (offering === undefined) return "not-found";
    const inFlight = offering.attempts.some((attempt) => FOLDERLESS_IN_FLIGHT.has(attempt.outcome));
    const waiting = offering.attempts.at(-1)?.outcome === "waiting";
    return inFlight || waiting ? "running" : "settled";
  }
  if (input.mode === THREAD_ROUTE.folder) {
    const offering = readers
      .folderTurns(input.threadId)
      .find((turn) => String(turn.turnId) === input.turnId);
    if (offering === undefined) return "not-found";
    return folderTurnEnded(offering) ? "settled" : "running";
  }
  const turns = readers.checkoutTurns(input.threadId);
  if (turns === undefined) return "settled";
  const offering = turns.find((turn) => String(turn.operationId) === input.turnId);
  if (offering === undefined) return "not-found";
  return CODE_ACTIVE.has(offering.status) ? "running" : "settled";
}

function refused(message: string) {
  return { kind: "refused", message } as const;
}

export interface SideTaskHerePorts {
  readonly queue: Pick<ThreadMessageQueueService, "withTurnStanding" | "read" | "execute">;
  readonly sendTurn: (input: SideTaskTurnInput) => Promise<boolean>;
  readonly uuid: () => string;
}

/**
 * Gives an offer's prompt to the offering thread. The thread's message queue
 * says where it stands for this window and holds its ordering while an idle
 * thread is sent the prompt as its next turn, so no queued message or
 * dispatch lands in between. A running thread gets the prompt queued behind
 * its turn, under the queue's usual holds. A thread whose last message may
 * not have gone out, that takes no new message (archived, completed, marked
 * Done, or without its checkout), or that this window cannot reach, is sent
 * nothing.
 */
export async function continueInThread(
  ports: SideTaskHerePorts,
  input: SideTaskTurnInput,
): Promise<SideTaskHereOutcome> {
  const windowId = decodeWindowId(input.windowId);
  const scope = decodeThreadMessageQueueScope({ mode: input.mode, threadId: input.threadId });
  const now = await ports.queue.withTurnStanding(
    windowId,
    scope,
    async (standing): Promise<SideTaskHereOutcome | "queue"> => {
      if (standing === "active") return "queue";
      if (standing === "unconfirmed") {
        return refused(
          "This thread's last message may not have gone out. Check the thread, then try again.",
        );
      }
      if (standing === "unavailable") return refused("This thread cannot take a message now.");
      return (await ports.sendTurn(input).catch(() => false))
        ? { kind: "sent" }
        : { kind: "unconfirmed" };
    },
    "dispatch",
  );
  if (now !== "queue") return now;
  // A queue another window changed in between is read again once; a second
  // conflict is left for the person to retry.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const read = await ports.queue.read(windowId, scope);
    if (read.status !== "ready") return refused(queueRefusal(read.reason));
    const enqueued = await ports.queue.execute(
      windowId,
      decodeThreadMessageQueueCommand({
        kind: "enqueue",
        scope,
        requestId: ports.uuid(),
        expectedVersion: read.snapshot.version,
        messageId: ports.uuid(),
        payload: { mode: input.mode, prompt: input.prompt },
      }),
      input.sender,
    );
    if (enqueued.status === "refused") return refused(queueRefusal(enqueued.reason));
    if (enqueued.status !== "conflict") return { kind: "queued" };
  }
  return refused("This thread's message queue changed. Try again.");
}

function queueRefusal(reason: ThreadMessageQueueRefusalReason): string {
  if (reason === "queue-full") return "This thread's message queue is full.";
  if (reason === "unauthorized" || reason === "authority-revoked") {
    return "This window cannot queue a message on this thread.";
  }
  return "The prompt could not be queued on this thread.";
}

/**
 * What a started child thread is doing, from the same navigation-projection
 * facts the sidebar rows read: a thread parked on the person is attention,
 * one with a turn running is working, a follow-up obligation or a Code
 * lifecycle of waiting or interrupted is attention, and anything else is
 * quiet. A row the window cannot read — the thread is gone, or the
 * navigation does not list it for this window — answers nothing rather than
 * guessing.
 */
export function sideTaskChildState(
  row:
    | {
        readonly executing?: boolean | undefined;
        readonly awaitingInput?: boolean | undefined;
        readonly followUp?: boolean | undefined;
        readonly lifecycle?: string | undefined;
      }
    | undefined,
): SideTaskChildState | undefined {
  if (row === undefined) return undefined;
  if (row.awaitingInput === true) return "attention";
  if (row.executing === true) return "working";
  if (row.followUp === true || row.lifecycle === "waiting" || row.lifecycle === "interrupted") {
    return "attention";
  }
  return "quiet";
}

/** What the host reads of a started child for itself, whatever window asks. */
export interface SideTaskChildReaders {
  /** The child's sidebar row; absent once it is archived, deleted or gone. */
  readonly textThreadRow: (
    threadId: string,
  ) => Pick<FolderlessNavigationRow, "executing" | "awaitingInput" | "followUpOpen"> | undefined;
  readonly folderThread: (threadId: string) => Pick<ThreadWithFolderGrant, "lifecycle"> | undefined;
  readonly folderRuntime: (threadId: string) => {
    readonly executing: boolean;
    readonly awaitingInput?: boolean | undefined;
  };
  readonly checkoutThread: (threadId: string) => Pick<ThreadWithCheckout, "lifecycle"> | undefined;
  readonly checkoutActivity: (threadId: string) => {
    readonly executing?: boolean;
    readonly awaitingInput?: boolean;
  };
  readonly codeFollowUpOpen: (threadId: string) => boolean;
}

/**
 * What a started child is doing, in the receipt's words, or `closed` once it
 * is archived, deleted or purged and can do nothing more.
 */
export function createSideTaskChildStanding(
  readers: SideTaskChildReaders,
): (child: {
  readonly mode: ThreadRoute;
  readonly threadId: string;
}) => SideTaskChildState | "closed" {
  return ({ mode, threadId }) => {
    if (mode === THREAD_ROUTE.text) {
      const row = readers.textThreadRow(threadId);
      if (row === undefined) return "closed";
      return (
        sideTaskChildState({
          executing: row.executing,
          awaitingInput: row.awaitingInput === true,
          followUp: row.followUpOpen,
        }) ?? "closed"
      );
    }
    if (mode === THREAD_ROUTE.folder) {
      if (readers.folderThread(threadId)?.lifecycle !== "active") return "closed";
      const { executing, awaitingInput } = readers.folderRuntime(threadId);
      return sideTaskChildState({ executing, awaitingInput: awaitingInput === true }) ?? "closed";
    }
    const thread = readers.checkoutThread(threadId);
    if (thread === undefined || thread.lifecycle === "archived") return "closed";
    return (
      sideTaskChildState({
        ...readers.checkoutActivity(threadId),
        followUp: readers.codeFollowUpOpen(threadId),
        lifecycle: thread.lifecycle,
      }) ?? "closed"
    );
  };
}
