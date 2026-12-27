import type { ThreadMessageQueueHoldReason } from "@octant/contracts";
import { t } from "../../language/translate";

/** The words for steering a running turn and managing what waits behind it, as the computer has them. */
export const STEERING_COPY = {
  setting: t("While a turn runs"),
  settingFooter: t(
    "Steer offers your message to the running turn where its model can take it. Queue keeps it for the next turn. Hold Send to choose the other for one message.",
  ),
  steer: t("Steer"),
  queue: t("Queue"),
  sendSteers: t("Send into the running turn"),
  sendQueues: t("Queue for the next turn"),
  sendMenu: t("While a turn runs"),
  steersHint: t("Offered to the running turn. Hold Send to queue it instead."),
  queuesHint: t("Waits for the next turn. Hold Send to steer instead."),
  onlyQueuesHint: t("Waits for the next turn."),
  commandHint: t("A command waits for the next turn."),
  filesHint: t("A message with files waits for the next turn."),
  heldHint: t("Waits while the queue is held."),
  moreFor: t("More for this message"),
  moveUp: t("Move up"),
  moveDown: t("Move down"),
  pause: t("Pause queue"),
  resume: t("Resume queue"),
  waiting: (count: number): string => t`${count} messages in queue`,
  summary: (count: number): string => t`Queue · ${count}`,
  summaryHeld: (count: number): string => t`Queue held · ${count}`,
  held: {
    paused: t("The queue is paused."),
    "host-restart": t(
      "Octant restarted. The queue continues when it safely can, or choose Resume queue.",
    ),
    "delivery-unknown": t(
      "Octant is checking whether the message started. It will not be sent twice.",
    ),
    "binding-changed": t(
      "Settings changed since these were written. Change them back and choose Resume queue, or remove the messages and send them again.",
    ),
    "authority-revoked": t(
      "What sent these messages may no longer continue the queue. Check them, then choose Resume queue.",
    ),
    cancelled: t("Nothing is sent until you resume."),
    failed: t("The last turn failed. Check the messages, then choose Resume queue."),
    "thread-unavailable": t("This thread is unavailable."),
    "content-unavailable": t("A queued message cannot be read. Remove it and write it again."),
    "admission-refused": t(
      "This computer refused to start the message. Check the thread, then choose Resume queue.",
    ),
  } satisfies Readonly<Record<ThreadMessageQueueHoldReason, string>>,
  moveFailed: t("The message could not be moved."),
  pauseFailed: t("The queue could not be paused."),
  resumeFailed: t("The queue could not be resumed."),
} as const;
