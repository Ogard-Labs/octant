import { MOBILE_COPY } from "../../copy";

export interface WorkingPillState {
  readonly label: string;
  /** Only a turn at work is timed; a clock beside a wait reads as progress. */
  readonly showsClock: boolean;
}

/**
 * What the pill over the composer says, in the same words for Chat, Work and
 * Code. A turn held at its usage limit or waiting to try its provider again
 * says so first. Then comes what the person must do, then a turn that waits by
 * itself, and only then the ordinary words.
 */
export function workingPill(input: {
  /** A turn is under way on the computer. */
  readonly live: boolean;
  /** A message is on its way there. */
  readonly sending: boolean;
  /** The turn waits its place and has not started. */
  readonly queued: boolean;
  /** An approval or a question is open for the person. */
  readonly needsPerson: boolean;
  /** The computer holds the turn itself, with nothing for the person to do. */
  readonly parked: boolean;
  readonly usageLimitLabel?: string | undefined;
  readonly retryLabel?: string | undefined;
}): WorkingPillState | undefined {
  if (!input.live)
    return input.sending ? { label: MOBILE_COPY.working, showsClock: false } : undefined;
  if (input.usageLimitLabel !== undefined)
    return { label: input.usageLimitLabel, showsClock: true };
  if (input.needsPerson) return { label: MOBILE_COPY.needsAttention, showsClock: false };
  if (input.retryLabel !== undefined) return { label: input.retryLabel, showsClock: false };
  if (input.parked) return { label: MOBILE_COPY.turnWaiting, showsClock: false };
  if (input.queued) return { label: MOBILE_COPY.queueWaiting, showsClock: true };
  return { label: MOBILE_COPY.working, showsClock: true };
}
