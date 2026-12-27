import type {
  ThreadMessageQueueItem,
  ThreadMessageQueueSnapshot,
  ThreadQueueMessageId,
} from "@octant/contracts";

/*
 * What a client works out from a thread's message queue without asking the
 * computer, so the desktop and the phone offer the same choices. The computer
 * still decides each command.
 */

/**
 * What a Chat, Work or Code message sent while a turn runs does by default on
 * one client: steer that turn where its runtime steers, or wait for the next
 * turn (thread-view.md, Message queue and Stop).
 */
export type TurnSendPreference = "steer" | "queue";

/** A message's timing: the default, or its opposite when the person asked for the other one. */
export function messageTiming(
  preference: TurnSendPreference,
  opposite: boolean,
): "next-turn" | undefined {
  return (preference === "queue") !== opposite ? "next-turn" : undefined;
}

/**
 * Still waits and keeps its place only by order: a message on its way, or one
 * the running turn is considering, cannot be moved.
 */
export function isMovableQueueItem(item: ThreadMessageQueueItem): boolean {
  return item.status === "queued" && item.steering !== true;
}

export function isQueueHeld(
  queue: Pick<ThreadMessageQueueSnapshot, "holdReason" | "paused">,
): boolean {
  return queue.paused || queue.holdReason !== undefined;
}

/**
 * Every message in its new order once one has moved a step among those that can
 * move; the others keep their places. Undefined where it cannot move that way.
 */
export function queueOrderAfterMove(
  items: ReadonlyArray<ThreadMessageQueueItem>,
  messageId: string,
  step: -1 | 1,
): ReadonlyArray<ThreadQueueMessageId> | undefined {
  const movable = items.filter(isMovableQueueItem).map((item) => item.messageId);
  const from = movable.findIndex((id) => String(id) === messageId);
  const moved = movable[from];
  const other = movable[from + step];
  if (moved === undefined || other === undefined) return undefined;
  movable[from + step] = moved;
  movable[from] = other;
  let next = 0;
  return items.map((item) =>
    isMovableQueueItem(item) ? (movable[next++] ?? item.messageId) : item.messageId,
  );
}

/**
 * Whether the computer would offer the running turn a message that joined the
 * queue now. It offers the first one not kept for the next turn, so a message
 * the turn did not take holds back everything behind it, and a held queue
 * offers nothing.
 */
export function queueOffersNextMessage(queue: ThreadMessageQueueSnapshot): boolean {
  return (
    !isQueueHeld(queue) &&
    !queue.items.some((item) => isMovableQueueItem(item) && item.waitsForNextTurn !== true)
  );
}
