import type { WindowId } from "@octant/contracts";

/** The agent's turn an event source would be set up from. */
export interface EventSourceTurn {
  readonly windowId: WindowId;
  readonly threadId: string;
}

/**
 * Whether an agent's turn may set up what starts an automation from outside
 * (a webhook address, a connected account's events). Only the host's own
 * person may, so the turn's scope must be theirs, and nothing in the turn may
 * have come from a paired device: its words could name the source, and the
 * host cannot tell afterwards at which access level that device was paired.
 */
export function turnMaySetUpEventSource(
  turn: EventSourceTurn,
  facts: {
    readonly actsAsHostPerson: (scopeId: WindowId) => boolean;
    readonly fedByDevice: (threadId: string) => boolean;
  },
): boolean {
  return facts.actsAsHostPerson(turn.windowId) && !facts.fedByDevice(turn.threadId);
}

export const EVENT_SOURCE_TURN_REFUSAL = {
  status: "refused",
  reason: "person-only",
  message:
    "Something outside Octant can start this automation, so only you can set it up. Ask again in a new message from a window on this computer or a device you paired at Full access, or create it in Automations.",
} as const;
