import type { NavigatorAssistantClient } from "@octant/client-runtime";
import type { NavigatorOpenRequest } from "@octant/contracts";
import { useCallback, useRef, useState } from "react";
import {
  THREAD_ACTIVITY_RECOVERY_MS,
  useThreadActivityRevision,
} from "../polling/ThreadActivityRevisions";
import { useVisibleRefresh } from "../polling/useVisibleRefresh";

const IDLE_ASKS_POLL_MS = 5_000;

/**
 * What the window shows for Navigator, without the host's number for the
 * request, so a thread chosen in Navigator's panel opens the same way.
 */
export type NavigatorShown =
  | Omit<Extract<NavigatorOpenRequest, { kind: "open-thread" }>, "requestId">
  | Omit<Extract<NavigatorOpenRequest, { kind: "open-settings" }>, "requestId">;

/**
 * What Navigator wants of this window: how many asks it is waiting on the
 * person to answer, and the threads and Settings pages it asked to be shown.
 *
 * Navigator's tool call holds its turn until a card is answered, and the card
 * sits inside Navigator's own conversation, so with Navigator closed nothing
 * else would say that it is waiting. A request to show something is handed
 * over once and opened through the window's own navigation.
 */
export function useNavigatorAsks(
  client: Pick<NavigatorAssistantClient, "listProposals" | "takeOpens"> | undefined,
  show: (open: NavigatorShown) => void,
): number {
  const [asks, setAsks] = useState(0);
  const showNow = useRef(show);
  showNow.current = show;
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
      try {
        // Taken requests are gone from the host, so each is shown even when
        // this refresh was superseded while the answer was on its way.
        for (const open of await client.takeOpens()) showNow.current(open);
      } catch {
        // Nothing was taken; the next refresh asks again.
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
