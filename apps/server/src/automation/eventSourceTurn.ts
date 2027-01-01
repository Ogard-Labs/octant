import type { WindowId } from "@octant/contracts";

/** The agent's turn an event source would be set up from. */
export interface EventSourceTurn {
  readonly windowId: WindowId;
  readonly threadId: string;
}

/**
 * Whether an agent's turn may set up what starts an automation from outside
 * (a webhook address, a connected account's events). Only the host's own
 * person may, so the turn's scope must be theirs, and nobody else may have
 * answered in the turn: their words could name the source. The person is at a
 * window here or on a device they paired at Full access; every other device,
 * and an answer whose device the host cannot place, bars the turn.
 */
export function turnMaySetUpEventSource(
  turn: EventSourceTurn,
  facts: {
    readonly actsAsHostPerson: (scopeId: WindowId) => boolean;
    readonly answeredByAnother: (threadId: string) => boolean;
  },
): boolean {
  return facts.actsAsHostPerson(turn.windowId) && !facts.answeredByAnother(turn.threadId);
}

export const EVENT_SOURCE_TURN_REFUSAL = {
  status: "refused",
  reason: "person-only",
  message:
    "Something outside Octant can start this automation, so only you can set it up. Ask again in a new message from a window on this computer or a device you paired at Full access, or do it in Automations.",
} as const;
