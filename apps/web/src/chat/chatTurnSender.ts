import type { MessageSender } from "@octant/contracts";
import type { ChatThreadView } from "@octant/contracts/chat";
import { useCallback } from "react";
import { useTurnSenders } from "../agentAccess/agentThreadAttribution";

export type ChatTurnSender = (
  thread: ChatThreadView["thread"],
  turn: ChatThreadView["turns"][number],
) => MessageSender | undefined;

/**
 * Who sent a Chat turn when it was not the person. A Chat turn keeps the
 * submission id its sender chose, also once it is copied into a branch, which
 * is how a turn an outside agent sent is named for that agent.
 */
export function useChatTurnSender(): ChatTurnSender {
  const senderOf = useTurnSenders();
  return useCallback(
    (thread, turn) =>
      turn.delivery !== undefined
        ? undefined
        : senderOf(
            turn.sender,
            String(thread.id),
            turn.submissionId === undefined ? undefined : String(turn.submissionId),
            turn.sequence <= (thread.branchedFrom?.carriedTurnCount ?? 0),
          ),
    [senderOf],
  );
}
