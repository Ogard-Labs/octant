import type { ThreadMessageQueueItem, ThreadMessageQueueSnapshot } from "@octant/contracts";
import {
  isMovableQueueItem,
  isQueueHeld,
  queueOrderAfterMove,
} from "@octant/client-runtime/thread-queue-rules";
import { MOBILE_COPY } from "../../copy";

export type QueuedMessageRowAction = "edit" | "send-now" | "remove";

export interface QueuedMessageRow {
  readonly messageId: string;
  readonly text: string;
  /** What this row offers; nothing on a read-only phone or for a message on its way. */
  readonly actions: ReadonlyArray<QueuedMessageRowAction>;
  /** The ways it can move among the messages that still wait. */
  readonly moves: { readonly up: boolean; readonly down: boolean };
}

/** A thread's queued messages as the phone lists them above its composer. */
export function queuedMessageRows(
  queue: Pick<ThreadMessageQueueSnapshot, "holdReason" | "items" | "paused">,
  allowChanges: boolean,
): ReadonlyArray<QueuedMessageRow> {
  const held = isQueueHeld(queue);
  const actionsOf = (item: ThreadMessageQueueItem): ReadonlyArray<QueuedMessageRowAction> => {
    if (!allowChanges || !isMovableQueueItem(item)) return [];
    // One that cannot be read holds the queue until it is removed.
    if (item.payload === undefined) return ["remove"];
    // The computer sends nothing now from a held queue.
    return held ? ["edit", "remove"] : ["edit", "send-now", "remove"];
  };
  return queue.items.map((item) => {
    const messageId = String(item.messageId);
    const canMove = (step: -1 | 1) =>
      allowChanges && queueOrderAfterMove(queue.items, messageId, step) !== undefined;
    return {
      messageId,
      text: item.payload?.prompt ?? MOBILE_COPY.queueUnreadable,
      actions: actionsOf(item),
      moves: { up: canMove(-1), down: canMove(1) },
    };
  });
}

/** What the queue as a whole offers someone who may manage it. */
export function queueControl(
  queue: Pick<ThreadMessageQueueSnapshot, "holdReason" | "items" | "paused">,
): "pause" | "resume" | undefined {
  // One waiting message has nothing behind it to hold back.
  if (!isQueueHeld(queue))
    return queue.items.filter(isMovableQueueItem).length > 1 ? "pause" : undefined;
  // The computer resumes nothing while it checks a start, or past words it cannot read.
  return queue.items.some((item) => item.status === "dispatching" || item.payload === undefined)
    ? undefined
    : "resume";
}

/**
 * Exposes queue mutation callbacks only when the phone may change this thread
 * right now; a read-only pairing, offline demo, or stale host omits them so
 * the queue renders read-only.
 */
export function threadQueueActions<T>(
  input: {
    readonly offlineDemo: boolean;
    readonly composerEditable: boolean;
    readonly allowProductMutations: boolean;
  },
  callbacks: T,
): T | undefined {
  return !input.offlineDemo && input.composerEditable && input.allowProductMutations
    ? callbacks
    : undefined;
}
