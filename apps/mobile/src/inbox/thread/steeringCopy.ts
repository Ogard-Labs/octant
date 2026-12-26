import type { ThreadMessageQueueHoldReason } from "@octant/contracts";

/** The words for steering a running turn and managing what waits behind it, as the computer has them. */
export const STEERING_COPY = {
  setting: "While a turn runs",
  settingFooter:
    "Steer offers your message to the running turn where its model can take it. Queue keeps it for the next turn. Hold Send to choose the other for one message.",
  steer: "Steer",
  queue: "Queue",
  sendSteers: "Send into the running turn",
  sendQueues: "Queue for the next turn",
  sendMenu: "While a turn runs",
  steersHint: "Offered to the running turn. Hold Send to queue it instead.",
  queuesHint: "Waits for the next turn. Hold Send to steer instead.",
  onlyQueuesHint: "Waits for the next turn.",
  commandHint: "A command waits for the next turn.",
  filesHint: "A message with files waits for the next turn.",
  heldHint: "Waits while the queue is held.",
  moreFor: "More for this message",
  moveUp: "Move up",
  moveDown: "Move down",
  pause: "Pause queue",
  resume: "Resume queue",
  waiting: (count: number): string => `${count} messages in queue`,
  summary: (count: number): string => `Queue · ${count}`,
  summaryHeld: (count: number): string => `Queue held · ${count}`,
  held: {
    paused: "The queue is paused.",
    "host-restart":
      "Octant restarted. The queue continues when it safely can, or choose Resume queue.",
    "delivery-unknown":
      "Octant is checking whether the message started. It will not be sent twice.",
    "binding-changed":
      "Settings changed since these were written. Change them back and choose Resume queue, or remove the messages and send them again.",
    "authority-revoked":
      "What sent these messages may no longer continue the queue. Check them, then choose Resume queue.",
    cancelled: "Nothing is sent until you resume.",
    failed: "The last turn failed. Check the messages, then choose Resume queue.",
    "thread-unavailable": "This thread is unavailable.",
    "content-unavailable": "A queued message cannot be read. Remove it and write it again.",
    "admission-refused":
      "This computer refused to start the message. Check the thread, then choose Resume queue.",
  } satisfies Readonly<Record<ThreadMessageQueueHoldReason, string>>,
  moveFailed: "The message could not be moved.",
  pauseFailed: "The queue could not be paused.",
  resumeFailed: "The queue could not be resumed.",
} as const;
