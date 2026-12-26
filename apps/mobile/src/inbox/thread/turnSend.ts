import {
  isQueueHeld,
  queueOffersNextMessage,
  type TurnSendPreference,
} from "@octant/client-runtime/thread-queue-rules";
import type { ThreadMessageQueueSnapshot } from "@octant/contracts";
import { STEERING_COPY } from "./steeringCopy";

export interface TurnSend {
  /** What Send is expected to do with this draft. */
  readonly does: TurnSendPreference;
  readonly label: string;
  readonly hint: string;
  /** The other way it can go for one message; absent where it can only wait. */
  readonly other?: { readonly label: string };
}

/**
 * What Send does with a draft while a turn runs. The computer takes only plain
 * words into a running turn, from someone who acts as its person, and offers it
 * nothing behind a message that turn did not take. Where one of those is plain
 * from here, Send says the message waits instead of promising to steer. Whether
 * the turn's own runtime takes messages is not known until one was offered.
 */
export function turnSend(input: {
  readonly preference: TurnSendPreference;
  readonly prompt: string;
  /** Files, or anything else that is more than words. */
  readonly carriesMore: boolean;
  readonly actsAsHostPerson: boolean;
  readonly queue: ThreadMessageQueueSnapshot;
}): TurnSend {
  const waits = (hint: string): TurnSend => ({
    does: "queue",
    label: STEERING_COPY.sendQueues,
    hint,
  });
  if (isQueueHeld(input.queue)) return waits(STEERING_COPY.heldHint);
  if (input.prompt.trimStart().startsWith("/")) return waits(STEERING_COPY.commandHint);
  if (input.carriesMore) return waits(STEERING_COPY.filesHint);
  if (!input.actsAsHostPerson || !queueOffersNextMessage(input.queue))
    return waits(STEERING_COPY.onlyQueuesHint);
  return input.preference === "queue"
    ? { ...waits(STEERING_COPY.queuesHint), other: { label: STEERING_COPY.sendSteers } }
    : {
        does: "steer",
        label: STEERING_COPY.sendSteers,
        hint: STEERING_COPY.steersHint,
        other: { label: STEERING_COPY.sendQueues },
      };
}

/** The queue in a few words while the keyboard hides it, saying first what goes into the turn now. */
export function queueSummaryWords(
  queue: ThreadMessageQueueSnapshot | undefined,
  steering: string,
): string | undefined {
  const count = queue?.items.length ?? 0;
  if (queue === undefined || count === 0) return undefined;
  if (isQueueHeld(queue)) return STEERING_COPY.summaryHeld(count);
  return queue.items.some((item) => item.steering === true)
    ? steering
    : STEERING_COPY.summary(count);
}
