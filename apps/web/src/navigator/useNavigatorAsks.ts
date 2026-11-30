import { useCallback, useState } from "react";
import {
  THREAD_ACTIVITY_RECOVERY_MS,
  useThreadActivityRevision,
} from "../polling/ThreadActivityRevisions";
import { useVisibleRefresh } from "../polling/useVisibleRefresh";
import type { NavigatorProposalClient } from "./NavigatorProposalPrompt";

const IDLE_ASKS_POLL_MS = 5_000;

/**
 * How many things Navigator is waiting on this window's person to answer.
 *
 * Navigator's tool call holds its turn until the card is answered, and the
 * card sits inside Navigator's own conversation, so with Navigator closed
 * nothing else would say that it is waiting.
 */
export function useNavigatorAsks(
  client: Pick<NavigatorProposalClient, "listProposals"> | undefined,
): number {
  const [asks, setAsks] = useState(0);
  const revision = useThreadActivityRevision("toolApprovals");
  const refresh = useCallback(
    async (signal: AbortSignal) => {
      if (client === undefined) return;
      try {
        const listed = await client.listProposals(signal);
        if (!signal.aborted) setAsks(listed.length);
      } catch {
        if (!signal.aborted) setAsks(0);
      }
    },
    [client],
  );
  useVisibleRefresh(
    refresh,
    revision,
    revision === undefined ? IDLE_ASKS_POLL_MS : THREAD_ACTIVITY_RECOVERY_MS,
  );
  return client === undefined ? 0 : asks;
}
