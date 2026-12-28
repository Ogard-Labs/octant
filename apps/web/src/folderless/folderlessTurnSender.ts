import type { MessageSender } from "@octant/contracts";
import type { FolderlessThreadView } from "@octant/contracts/folderless-threads";
import { useCallback } from "react";
import { useTurnSenders } from "../agentAccess/agentThreadAttribution";

export type FolderlessTurnSender = (
  thread: FolderlessThreadView["thread"],
  turn: FolderlessThreadView["turns"][number],
  /** The text the turn stored, which names the sender of a turn that kept none. */
  prompt: string | undefined,
) => MessageSender | undefined;

/**
 * Who sent a folderless turn when it was not the person. A folderless turn keeps the
 * submission id its sender chose, also once it is copied into a branch, which
 * is how a turn an outside agent sent is named for that agent.
 */
export function useFolderlessTurnSender(): FolderlessTurnSender {
  const senderOf = useTurnSenders();
  return useCallback(
    (thread, turn, prompt) =>
      turn.delivery !== undefined
        ? undefined
        : senderOf(
            turn.sender,
            String(thread.id),
            turn.submissionId === undefined ? undefined : String(turn.submissionId),
            prompt,
            turn.sequence <= (thread.branchedFrom?.carriedTurnCount ?? 0),
          ),
    [senderOf],
  );
}
